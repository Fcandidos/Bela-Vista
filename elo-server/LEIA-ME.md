# Voz do Elo no Recanto Bela Vista

O site (GitHub Pages) não pode guardar a chave do Gemini. Por isso a voz funciona em duas peças:

```
Celular/navegador (elo-voice.js)  ──WSS──►  elo-server (este servidor)  ──WSS──►  Gemini Live
  microfone 16 kHz  /  voz 24 kHz            guarda a chave, valida o login        gemini-3.8-live, voz Enceladus
  executa as ferramentas (reservas, $)       repassa áudio, texto e tool_calls
```

## Fluxo de autenticação (passo a passo)

1. A pessoa entra no aplicativo com e-mail e senha (Firebase Auth, como já é hoje).
2. Ao tocar no microfone, o navegador pede o **ID token** do Firebase (`currentUser.getIdToken()`, vale ~1 h).
3. O navegador abre `wss://SEU-SERVIDOR/live`. O servidor só aceita se o cabeçalho `Origin` for um dos sites em `ELO_ALLOWED_ORIGINS`.
4. A **primeira mensagem** tem de ser `{"type":"auth","idToken":"..."}` (em até 10 s; o token não vai na URL, para não cair em log).
5. O servidor valida o token no Google (`accounts:lookup`), confere que é do projeto `bela-vista-35500` e, se `ELO_ALLOWED_EMAILS` estiver preenchido, que o e-mail está na lista.
6. Só então abre a sessão com o Gemini usando `GEMINI_API_KEY` (que existe apenas no servidor) e responde `{"type":"ready"}`.
7. O navegador passa a enviar áudio PCM16 16 kHz (`audio`) e recebe voz PCM16 24 kHz (`audio`), legendas (`user_transcription`, `text`) e pedidos de ferramenta (`tool_call`).
8. Ferramentas (`consultar_negocio`, `verificar_disponibilidade`, `listar_reservas`, `preparar_reserva`) rodam **no navegador**, com os dados que a pessoa já tem permissão de ver; o resultado volta como `tool_result`. O Elo não salva reservas sozinho: `preparar_reserva` só abre a ficha preenchida e a pessoa toca em Salvar.
9. Limites: 1 conversa por usuário, 5 no total, 15 min por conversa (`ELO_MAX_SESSION_SECONDS`).

## Colocar no ar

1. Chave do Gemini: https://aistudio.google.com/apikey
2. Hospede a pasta `elo-server/` em qualquer lugar que rode Python/Docker com HTTPS (Render, Fly.io, Google Cloud Run…). Variáveis de ambiente: veja `.env.example` (`GEMINI_API_KEY` é a única obrigatória).
   - Docker: `docker build -t elo-server . && docker run -p 8080:8080 -e GEMINI_API_KEY=... elo-server`
   - Sem Docker: `pip install -r requirements.txt && python server.py` (porta `PORT`, padrão 8787).
3. Aponte o domínio (ex.: `elo.belavista.api.br`) para o servidor. O site já usa `wss://elo.belavista.api.br/live`; para outro endereço, defina `window.ELO_WS_URL` antes de carregar `elo-voice.js` ou, só para teste, `localStorage.elo_ws_url`.
4. Teste: `https://SEU-SERVIDOR/health` deve responder `{"ok":true,"configured":true,...}`.
5. Recomendado: preencha `ELO_ALLOWED_EMAILS` com os e-mails que podem usar a voz e mantenha o cadastro público do Firebase Auth desligado.

## Teste local

`ELO_ALLOW_LOCALHOST=1 GEMINI_API_KEY=... python server.py`, abra o site em `http://localhost:PORTA` e rode `localStorage.elo_ws_url='ws://localhost:8787/live'` no console.

## Voz e modelo

Voz `Enceladus` (a do Elo) e modelo `gemini-3.8-live` (v1beta), como no projeto do Elo; se o modelo não existir na sua conta, o servidor tenta `gemini-3.1-flash-live-preview`. Troque por `ELO_VOICE` / `ELO_GEMINI_MODEL`. A personalidade está em `elo_prompt.py`.

## Instalação no servidor próprio (Windows, feita em 28/11/2026)

- Programa em `C:\elo-server` (Python 3.14, venv em `.venv`), chave em `C:\elo-server\.env` (só Administrators/SYSTEM leem). Escuta apenas em `127.0.0.1:8787`.
- Tarefa agendada **"Elo Voz (Recanto Bela Vista)"**: sobe com o Windows, roda como SYSTEM e reinicia sozinha se cair. Log em `C:\elo-server\elo.log`.
- HTTPS pelo Caddy já existente (`C:\Caddy\Caddyfile`, bloco `elo.belavista.api.br` → `127.0.0.1:8787`). Backup do Caddyfile original: `C:\Caddy\Caddyfile.bak-elo-*`. O certificado é emitido sozinho quando o DNS existir.
- **DNS (Registro.br):** registro tipo **A**, nome **elo**, valor **130.250.189.170**.
- Atualizar o servidor: copie os arquivos novos para `C:\elo-server`, depois `Stop-ScheduledTask` e `Start-ScheduledTask` na tarefa acima.
- Trocar a chave: edite `C:\elo-server\.env` e reinicie a tarefa.
