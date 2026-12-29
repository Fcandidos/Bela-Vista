"""Ponte WebSocket entre o site (navegador) e o Gemini Multimodal Live — motor de voz do Elo.

Fluxo:  navegador  <-- WSS -->  este servidor  <-- WSS -->  Gemini Live (chave fica SÓ aqui)

Protocolo JSON com o navegador (mesmo vocabulário do ws_server.py do Elo):
  cliente -> servidor
    {"type":"auth","idToken":"<Firebase ID token>"}      (obrigatório, 1ª mensagem)
    {"type":"audio","data":"<PCM16 mono 16 kHz em base64>"}
    {"type":"audio_end"}                                  (microfone silenciado)
    {"type":"text","text":"..."}                          (pergunta digitada)
    {"type":"tool_result","id":"...","result":{...}}      (resposta de uma ferramenta)
  servidor -> cliente
    {"type":"ready"}
    {"type":"audio","data":"<PCM16 mono 24 kHz em base64>"}
    {"type":"user_transcription","text":"..."} / {"type":"text","text":"..."}
    {"type":"interrupted"} / {"type":"turn_complete"}
    {"type":"tool_call","id":"...","name":"...","args":{...}}
    {"type":"error","code":"...","message":"..."}
"""
from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import time
from typing import Any

import urllib.request
import uvicorn
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route, WebSocketRoute
from starlette.websockets import WebSocket, WebSocketDisconnect, WebSocketState

from elo_prompt import build_system_prompt, sanitize_prefs
from tools import build_tool_declarations, TOOL_NAMES

logging.basicConfig(level=os.environ.get("ELO_LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("elo")


def _load_env_file() -> None:
    """Lê elo-server/.env (sem depender de python-dotenv). Variáveis já definidas no ambiente têm prioridade."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    if not os.path.isfile(path):
        return
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_env_file()

GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or ""
LIVE_MODEL = os.environ.get("ELO_GEMINI_MODEL", "gemini-3.8-live").strip()
FALLBACK_MODELS = [m.strip() for m in os.environ.get("ELO_GEMINI_FALLBACK", "gemini-3.1-flash-live-preview").split(",") if m.strip()]
VOICE = os.environ.get("ELO_VOICE", "Enceladus").strip()  # voz oficial do Elo
# A chave web do Firebase é pública por natureza (já vai no index.html); ela só serve para validar o token de login.
FIREBASE_API_KEY = os.environ.get("FIREBASE_API_KEY", "AIzaSyCKFQweycGq799qFsHS4IDkY2TeVr91cxo")
FIREBASE_PROJECT_ID = os.environ.get("FIREBASE_PROJECT_ID", "bela-vista-35500")
ALLOWED_ORIGINS = {o.strip().rstrip("/") for o in os.environ.get(
    "ELO_ALLOWED_ORIGINS", "https://belavista.api.br,https://www.belavista.api.br,https://fcandidos.github.io").split(",") if o.strip()}
ALLOWED_EMAILS = {e.strip().lower() for e in os.environ.get("ELO_ALLOWED_EMAILS", "").split(",") if e.strip()}
MAX_SESSION_SECONDS = int(os.environ.get("ELO_MAX_SESSION_SECONDS", "900"))
MAX_SESSIONS_PER_USER = int(os.environ.get("ELO_MAX_SESSIONS_PER_USER", "1"))
MAX_SESSIONS_TOTAL = int(os.environ.get("ELO_MAX_SESSIONS_TOTAL", "5"))
TOOL_TIMEOUT = float(os.environ.get("ELO_TOOL_TIMEOUT", "60"))
MAX_AUDIO_B64 = 64 * 1024
MAX_FRAME_B64 = 400 * 1024  # um quadro 640x480 JPEG tem ~30-80 KB  # um chunk de áudio do navegador tem ~2-8 KB; acima disso é abuso

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "voices.json"), encoding="utf-8") as _fh:
    VOICES = {x["id"] for x in json.load(_fh)}  # as 32 vozes do Elo; só estas são aceitas do navegador

_active: dict[str, int] = {}  # uid -> sessões abertas


# --------------------------------------------------------------------------- autenticação
async def verify_firebase_token(id_token: str) -> dict[str, Any] | None:
    """Valida o ID token do Firebase Auth no próprio Google (accounts:lookup). Devolve {uid,email} ou None."""
    if not id_token or len(id_token) > 4096:
        return None
    url = f"https://identitytoolkit.googleapis.com/v1/accounts:lookup?key={FIREBASE_API_KEY}"

    def _lookup() -> dict[str, Any] | None:
        req = urllib.request.Request(url, data=json.dumps({"idToken": id_token}).encode(), headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                return json.loads(resp.read())
        except Exception:
            return None

    try:
        data = await asyncio.to_thread(_lookup)
        if not data:
            return None
        users = data.get("users") or []
        if not users:
            return None
        u = users[0]
        if u.get("disabled"):
            return None
        # confere que o token é mesmo deste projeto (payload do JWT; a assinatura já foi validada pelo Google acima)
        payload = json.loads(base64.urlsafe_b64decode(id_token.split(".")[1] + "=="))
        if payload.get("aud") != FIREBASE_PROJECT_ID:
            return None
        return {"uid": u["localId"], "email": (u.get("email") or "").lower()}
    except Exception as exc:  # rede, JSON, formato do token
        log.warning("falha ao validar token: %s", exc)
        return None


async def usuario_liberado(uid: str, id_token: str) -> bool:
    """Só atende quem tem ficha ativa em equipe/{uid}, lida com o próprio login da pessoa. Na dúvida, nega."""
    url = f"https://firestore.googleapis.com/v1/projects/{FIREBASE_PROJECT_ID}/databases/(default)/documents/equipe/{uid}"

    def _ler() -> bool:
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {id_token}"})
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                return json.loads(resp.read()).get("fields", {}).get("ativo", {}).get("booleanValue") is True
        except Exception:
            return False

    return await asyncio.to_thread(_ler)


def origin_ok(ws: WebSocket) -> bool:
    origin = (ws.headers.get("origin") or "").rstrip("/")
    if origin in ALLOWED_ORIGINS:
        return True
    # permite testes locais (http://localhost:PORT) só quando ELO_ALLOW_LOCALHOST=1
    return os.environ.get("ELO_ALLOW_LOCALHOST") == "1" and (origin.startswith("http://localhost") or origin.startswith("http://127.0.0.1"))


# --------------------------------------------------------------------------- Gemini
def build_live_config(types: Any, prefs: dict[str, Any]) -> Any:
    """Mesma configuração de voz do Elo (ws_server._build_live_connect_config), sem as ferramentas de PC."""
    return types.LiveConnectConfig(
        response_modalities=["AUDIO"],
        system_instruction=build_system_prompt(prefs),
        tools=[types.Tool(function_declarations=build_tool_declarations(types))],
        # sem transcrição: o app não mostra mais o texto da conversa por voz (as respostas aparecem em cards)
        speech_config=types.SpeechConfig(
            language_code="pt-BR",
            voice_config=types.VoiceConfig(prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=prefs["voice"])),
        ),
        realtime_input_config=types.RealtimeInputConfig(
            automatic_activity_detection=types.AutomaticActivityDetection(
                disabled=False,
                start_of_speech_sensitivity=types.StartSensitivity.START_SENSITIVITY_HIGH,
                end_of_speech_sensitivity=types.EndSensitivity.END_SENSITIVITY_LOW,
                prefix_padding_ms=360,
                silence_duration_ms=750,
            )
        ),
        context_window_compression=types.ContextWindowCompressionConfig(
            trigger_tokens=100_000, sliding_window=types.SlidingWindow(target_tokens=80_000)
        ),
    )


async def safe_send(ws: WebSocket, payload: dict[str, Any]) -> bool:
    if ws.application_state != WebSocketState.CONNECTED:
        return False
    try:
        await ws.send_text(json.dumps(payload, ensure_ascii=False))
        return True
    except Exception:
        return False


async def live_endpoint(ws: WebSocket) -> None:
    if not origin_ok(ws):
        await ws.close(code=1008)
        return
    await ws.accept()

    # 1) autenticação: primeira mensagem tem de ser {"type":"auth","idToken":...} em até 10 s
    try:
        first = json.loads(await asyncio.wait_for(ws.receive_text(), timeout=10))
    except Exception:
        await safe_send(ws, {"type": "error", "code": "auth_required", "message": "Autenticação ausente."})
        await ws.close(code=1008)
        return
    user = await verify_firebase_token(first.get("idToken", "")) if first.get("type") == "auth" else None
    if not user or (ALLOWED_EMAILS and user["email"] not in ALLOWED_EMAILS):
        await safe_send(ws, {"type": "error", "code": "unauthorized", "message": "Sessão inválida ou sem permissão. Entre de novo no aplicativo."})
        await ws.close(code=1008)
        return
    if not await usuario_liberado(user["uid"], first.get("idToken", "")):
        await safe_send(ws, {"type": "error", "code": "unauthorized", "message": "Usuário sem acesso. Fale com o administrador."})
        await ws.close(code=1008)
        return
    if not GEMINI_API_KEY:
        await safe_send(ws, {"type": "error", "code": "server_not_configured", "message": "O servidor do Elo está sem chave do Gemini."})
        await ws.close(code=1011)
        return
    if sum(_active.values()) >= MAX_SESSIONS_TOTAL or _active.get(user["uid"], 0) >= MAX_SESSIONS_PER_USER:
        await safe_send(ws, {"type": "error", "code": "busy", "message": "Já existe uma conversa com o Elo aberta. Feche a outra e tente de novo."})
        await ws.close(code=1008)
        return

    _active[user["uid"]] = _active.get(user["uid"], 0) + 1
    try:
        await run_session(ws, user, sanitize_prefs(first.get("prefs"), VOICES))
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        log.exception("sessão encerrou com erro")
        await safe_send(ws, {"type": "error", "code": "session_error", "message": classify_error(exc)})
    finally:
        _active[user["uid"]] = max(0, _active.get(user["uid"], 1) - 1)
        if not _active[user["uid"]]:
            _active.pop(user["uid"], None)
        if ws.application_state == WebSocketState.CONNECTED:
            await ws.close()


def classify_error(exc: Exception) -> str:
    low = str(exc).lower()
    if "429" in low or "quota" in low or "resource_exhausted" in low:
        return "O limite de uso do Gemini foi atingido. Tente novamente em alguns minutos."
    if "api key" in low or "api_key" in low or "permission_denied" in low or "401" in low or "403" in low:
        return "A chave do Gemini no servidor é inválida ou sem permissão."
    return "A conversa com o Elo foi interrompida. Toque no microfone para tentar de novo."


async def run_session(ws: WebSocket, user: dict[str, Any], prefs: dict[str, Any]) -> None:
    from google import genai
    from google.genai import types

    client = genai.Client(http_options={"api_version": "v1beta"}, api_key=GEMINI_API_KEY)
    config = build_live_config(types, prefs)
    chain = [LIVE_MODEL] + [m for m in FALLBACK_MODELS if m != LIVE_MODEL]

    last_exc: Exception | None = None
    for model in chain:
        try:
            async with client.aio.live.connect(model=model if model.startswith("models/") else f"models/{model}", config=config) as session:
                log.info("sessão aberta: %s (modelo %s, %s, voz %s)", user["email"], model, prefs["persona"], prefs["voice"])
                await safe_send(ws, {"type": "ready", "model": model, "voice": prefs["voice"], "persona": prefs["persona"]})
                await pump(ws, session, types)
                return
        except WebSocketDisconnect:
            raise
        except Exception as exc:
            last_exc = exc
            low = str(exc).lower()
            # só tenta o próximo modelo se este não existe / não suporta Live; outros erros (chave, cota) param aqui
            if not any(t in low for t in ("not found", "404", "not supported", "unsupported", "1007")):
                raise
            log.warning("modelo %s indisponível (%s); tentando o próximo", model, exc)
    if last_exc:
        raise last_exc


async def pump(ws: WebSocket, session: Any, types: Any) -> None:
    pending: dict[str, asyncio.Future] = {}
    send_lock = asyncio.Lock()
    deadline = time.monotonic() + MAX_SESSION_SECONDS
    last_frame_at = 0.0

    async def browser_to_gemini() -> None:
        nonlocal last_frame_at
        while True:
            try:
                msg = json.loads(await ws.receive_text())
            except WebSocketDisconnect:
                return
            kind = msg.get("type")
            if kind == "audio":
                b64 = msg.get("data", "")
                if not b64 or len(b64) > MAX_AUDIO_B64:
                    continue
                async with send_lock:
                    await session.send_realtime_input(audio=types.Blob(data=base64.b64decode(b64), mime_type="audio/pcm;rate=16000"))
            elif kind == "camera_frame":
                # Visão do Elo: um quadro JPEG (~1 por segundo) da câmera da pessoa, enviado como vídeo em tempo real
                b64 = msg.get("data", "")
                now = time.monotonic()
                if not b64 or len(b64) > MAX_FRAME_B64 or now - last_frame_at < 0.45:
                    continue
                try:
                    data = base64.b64decode(b64)
                except Exception:
                    continue
                if not data.startswith(bytes((0xFF, 0xD8))):  # só JPEG
                    continue
                last_frame_at = now  # só quadros válidos contam para o limite de ~2 por segundo
                async with send_lock:
                    await session.send_realtime_input(video=types.Blob(data=data, mime_type="image/jpeg"))
            elif kind == "audio_end":
                async with send_lock:
                    await session.send_realtime_input(audio_stream_end=True)
            elif kind == "text":
                text = str(msg.get("text", "")).strip()[:500]
                if text:
                    async with send_lock:
                        await session.send_realtime_input(text=text)
            elif kind == "tool_result":
                fut = pending.pop(str(msg.get("id", "")), None)
                if fut and not fut.done():
                    fut.set_result(msg.get("result"))

    async def run_tool(fc: Any) -> None:
        """Pede ao navegador para executar a ferramenta (os dados do negócio ficam lá) e devolve o resultado ao Gemini."""
        loop = asyncio.get_running_loop()
        fut: asyncio.Future = loop.create_future()
        call_id = fc.id or f"call-{time.monotonic_ns()}"
        pending[call_id] = fut
        try:
            if fc.name not in TOOL_NAMES:
                result: Any = {"erro": "ferramenta desconhecida"}
            else:
                await safe_send(ws, {"type": "tool_call", "id": call_id, "name": fc.name, "args": dict(fc.args or {})})
                try:
                    result = await asyncio.wait_for(fut, timeout=TOOL_TIMEOUT)
                except asyncio.TimeoutError:
                    result = {"erro": "o aplicativo não respondeu a tempo"}
        finally:
            pending.pop(call_id, None)
        if not isinstance(result, dict):
            result = {"resultado": result}
        async with send_lock:
            await session.send_tool_response(function_responses=[types.FunctionResponse(id=fc.id, name=fc.name, response=result)])

    tool_tasks: set[asyncio.Task] = set()
    usage: dict[str, int] = {}

    async def gemini_to_browser() -> None:
        while True:  # session.receive() termina a cada turno; reabre até a sessão acabar
            got_any = False
            async for msg in session.receive():
                got_any = True
                if getattr(msg, "go_away", None):
                    await safe_send(ws, {"type": "error", "code": "go_away", "message": "A sessão com o Elo está acabando. Toque no microfone para reconectar."})
                    return
                if getattr(msg, "tool_call", None):
                    for fc in msg.tool_call.function_calls:
                        t = asyncio.create_task(run_tool(fc))
                        tool_tasks.add(t)
                        t.add_done_callback(tool_tasks.discard)
                if getattr(msg, "tool_call_cancellation", None):
                    for cid in msg.tool_call_cancellation.ids or []:
                        fut = pending.pop(cid, None)
                        if fut and not fut.done():
                            fut.set_result({"erro": "cancelada"})
                um = getattr(msg, "usage_metadata", None)
                if um:  # contadores acumulados da sessão; o navegador faz a diferença por turno
                    usage = {"in": int(getattr(um, "prompt_token_count", 0) or 0), "out": int(getattr(um, "response_token_count", 0) or 0)}
                sc = getattr(msg, "server_content", None)
                if not sc:
                    continue
                if sc.interrupted:
                    await safe_send(ws, {"type": "interrupted"})
                if getattr(sc, "input_transcription", None) and sc.input_transcription.text:
                    await safe_send(ws, {"type": "user_transcription", "text": sc.input_transcription.text})
                if getattr(sc, "output_transcription", None) and sc.output_transcription.text:
                    await safe_send(ws, {"type": "text", "text": sc.output_transcription.text})
                if sc.model_turn:
                    for part in sc.model_turn.parts or []:
                        if part.inline_data and part.inline_data.data:
                            await safe_send(ws, {"type": "audio", "data": base64.b64encode(part.inline_data.data).decode("ascii")})
                if sc.turn_complete:
                    await safe_send(ws, {"type": "turn_complete", "usage": usage})
            if not got_any:
                return  # stream do Gemini fechou

    async def watchdog() -> None:
        await asyncio.sleep(max(1, deadline - time.monotonic()))
        await safe_send(ws, {"type": "error", "code": "time_limit", "message": "Conversa encerrada pelo limite de tempo. Toque no microfone para começar outra."})

    tasks = [asyncio.create_task(browser_to_gemini()), asyncio.create_task(gemini_to_browser()), asyncio.create_task(watchdog())]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for t in tasks + list(tool_tasks):
            t.cancel()
        await asyncio.gather(*tasks, *tool_tasks, return_exceptions=True)


async def health(_request) -> JSONResponse:
    return JSONResponse({"ok": True, "model": LIVE_MODEL, "voice": VOICE, "configured": bool(GEMINI_API_KEY)})


app = Starlette(routes=[Route("/health", health), WebSocketRoute("/live", live_endpoint)])

if __name__ == "__main__":
    uvicorn.run(app, host=os.environ.get("HOST", "0.0.0.0"), port=int(os.environ.get("PORT", "8787")),
                ws_max_size=256 * 1024, proxy_headers=True, forwarded_allow_ips="*")
