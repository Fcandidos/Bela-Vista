/* elo-voice.js — cliente de voz do Elo (Gemini Multimodal Live) para o Recanto Bela Vista.
 *
 * Captura o microfone (PCM16 mono 16 kHz), envia por WebSocket ao servidor do Elo (elo-server/),
 * toca a voz que volta (PCM16 mono 24 kHz) e executa as ferramentas que o Elo pedir.
 * Não conhece o aplicativo: tudo que depende dele entra por EloVoice.init({ getIdToken, tools, ui }).
 *
 * Endereço do servidor (ordem de prioridade):
 *   localStorage 'elo_ws_url' (para testes)  >  window.ELO_WS_URL  >  DEFAULT_URL
 */
(function () {
  'use strict';

  var DEFAULT_URL = 'wss://elo.belavista.api.br/live';
  var IN_RATE = 16000, OUT_RATE = 24000, CHUNK = 640; /* 40 ms de áudio por mensagem */

  /* ---- reduz o microfone (44,1/48 kHz) para 16 kHz PCM16; também roda dentro do AudioWorklet ---- */
  function Downsampler(inRate) {
    var ratio = inRate / 16000, acc = 0, n = 0, pos = 0, out = new Int16Array(640), k = 0;
    this.push = function (ch, emit) {
      for (var i = 0; i < ch.length; i++) {
        acc += ch[i]; n++; pos += 1;
        if (pos >= ratio) {
          var v = acc / n; acc = 0; n = 0; pos -= ratio;
          v = v > 1 ? 1 : v < -1 ? -1 : v;
          out[k++] = v < 0 ? v * 32768 : v * 32767;
          if (k === 640) { emit(out.slice(0)); k = 0; }
        }
      }
    };
  }
  var WORKLET_SRC = Downsampler.toString() +
    ';class EloCap extends AudioWorkletProcessor{constructor(){super();this.d=new Downsampler(sampleRate);}' +
    'process(i){var c=i[0]&&i[0][0];if(c){var p=this.port;this.d.push(c,function(a){p.postMessage(a.buffer,[a.buffer]);});}return true;}}' +
    'registerProcessor("elo-cap",EloCap);';

  function b64FromBytes(u8) {
    var s = '', step = 0x8000;
    for (var i = 0; i < u8.length; i += step) s += String.fromCharCode.apply(null, u8.subarray(i, i + step));
    return btoa(s);
  }
  function bytesFromB64(b64) {
    var bin = atob(b64), u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  var cfg = null;          /* { getIdToken, tools, ui } */
  var analyser = null, ws = null, ctx = null, stream = null, srcNode = null, capNode = null, sink = null, outGain = null;
  var state = 'off';       /* off | connecting | listening | thinking | speaking */
  var seq = 0;             /* invalida conexões antigas se o usuário tocar duas vezes */
  var micOpen = false, ready = false, speakerOn = true;
  var nextT = 0, sources = [], turnDone = true, idleTimer = null, pendingGreet = '';

  function setState(s, txt) {
    state = s;
    if (cfg && cfg.ui && cfg.ui.state) cfg.ui.state(s, txt || '');
  }
  function url() {
    var u = ''; try { u = localStorage.getItem('elo_ws_url') || ''; } catch (e) {}
    return u || window.ELO_WS_URL || DEFAULT_URL;
  }

  /* ---------------- reprodução (voz do Elo, 24 kHz) ---------------- */
  function playPcm(i16) {
    if (!ctx || !i16.length) return;
    var f = new Float32Array(i16.length);
    for (var i = 0; i < i16.length; i++) f[i] = i16[i] / 32768;
    var buf = ctx.createBuffer(1, f.length, OUT_RATE); buf.copyToChannel(f, 0);
    var src = ctx.createBufferSource(); src.buffer = buf; src.connect(analyser || outGain);
    var t = Math.max(ctx.currentTime + 0.04, nextT); src.start(t); nextT = t + buf.duration;
    sources.push(src);
    src.onended = function () {
      var ix = sources.indexOf(src); if (ix > -1) sources.splice(ix, 1);
      try { src.disconnect(); } catch (e) {}
      if (!sources.length) { clearTimeout(idleTimer); idleTimer = setTimeout(function () { if (!sources.length && state === 'speaking') setState('listening', 'Ouvindo…'); }, turnDone ? 120 : 900); }
    };
    clearTimeout(idleTimer);
    if (state !== 'speaking') setState('speaking', 'Falando…');
  }
  function stopPlayback() {
    clearTimeout(idleTimer);
    sources.slice().forEach(function (s) { s.onended = null; try { s.stop(); } catch (e) {} try { s.disconnect(); } catch (e) {} });
    sources = []; nextT = 0;
  }

  /* ---------------- tool_call: o Elo pede, o aplicativo executa ---------------- */
  function runTool(m) {
    var fn = cfg.tools && cfg.tools[m.name];
    setState('thinking', 'Consultando…');
    if (cfg.ui && cfg.ui.toolStart) { try { cfg.ui.toolStart(m.name); } catch (e) {} }
    var done = function (res) {
      if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'tool_result', id: m.id, result: res }));
      if (state === 'thinking') setState('listening', 'Ouvindo…');
    };
    if (!fn) { done({ erro: 'ferramenta indisponível' }); return; }
    var p; try { p = Promise.resolve(fn(m.args || {})); } catch (e) { p = Promise.reject(e); }
    p.then(function (res) {
      if (cfg.ui && cfg.ui.tool) { try { cfg.ui.tool(m.name, m.args || {}, res); } catch (e) {} }
      done(res && typeof res === 'object' ? res : { resultado: res });
    }, function (e) { done({ erro: String(e && e.message || e || 'falhou') }); });
  }

  function onMessage(ev) {
    var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    var ui = cfg.ui || {};
    switch (m.type) {
      case 'ready': ready = true; setState('listening', 'Ouvindo…'); if (pendingGreet) { var g = pendingGreet; pendingGreet = ''; window.EloVoice.sendText(g); } break;
      case 'audio': turnDone = false; playPcm(new Int16Array(bytesFromB64(m.data).buffer)); break;
      case 'user_transcription': if (ui.user) ui.user(m.text || ''); break;
      case 'text': if (ui.bot) ui.bot(m.text || ''); break;
      case 'interrupted': stopPlayback(); turnDone = true; if (ui.endTurn) ui.endTurn(true); setState('listening', 'Ouvindo…'); break;
      case 'turn_complete': turnDone = true; if (m.usage && ui.usage) ui.usage(m.usage); if (ui.endTurn) ui.endTurn(false); if (!sources.length && state !== 'off') setState('listening', 'Ouvindo…'); break;
      case 'tool_call': runTool(m); break;
      case 'error': if (ui.error) ui.error(m.message || 'Erro na conversa com o Elo.', m.code); stop(); break;
    }
  }

  /* ---------------- microfone ---------------- */
  /* Anti retorno do mic: motor adaptativo do Elo (audio-capture-guard) — corta o mic enquanto o Elo fala (caixa de som),
     filtra ruído de fundo com portão de voz + pré-gravação e permite falar por cima do Elo no modo aberto (fones). */
  var guard = null, micProtected = false, rmsBuf = null;
  try { micProtected = localStorage.getItem('elo_mic_mode') === 'protected'; } catch (e) {}
  function outRms() {
    if (!analyser) return 0;
    if (!rmsBuf || rmsBuf.length !== analyser.fftSize) rmsBuf = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(rmsBuf);
    var s = 0; for (var i = 0; i < rmsBuf.length; i++) s += rmsBuf[i] * rmsBuf[i];
    return Math.sqrt(s / rmsBuf.length);
  }
  function i16ToF32(a) { var f = new Float32Array(a.length); for (var i = 0; i < a.length; i++) f[i] = a[i] / 32768; return f; }
  function f32ToI16(f) { var o = new Int16Array(f.length); for (var i = 0; i < f.length; i++) { var v = f[i] > 1 ? 1 : f[i] < -1 ? -1 : f[i]; o[i] = v < 0 ? v * 32768 : v * 32767; } return o; }
  function sendPcm(i16) { ws.send(JSON.stringify({ type: 'audio', data: b64FromBytes(new Uint8Array(i16.buffer)) })); }
  function sendFrame(i16) {
    if (!micOpen || !ready || !ws || ws.readyState !== 1) return;
    if (!guard && window.EloMicGuard && stream) {
      try { guard = window.EloMicGuard.create({ deviceLabel: (stream.getAudioTracks()[0] || {}).label || '', sampleRate: IN_RATE, strictSpeechMute: micProtected }); } catch (e) { guard = null; }
    }
    if (!guard) { sendPcm(i16); return; }
    var speaking = sources.length > 0, d;
    try { d = guard.processFrame({ samples: i16ToF32(i16), assistantSpeaking: speaking, assistantOutputRms: speaking ? outRms() : 0, nowMs: performance.now() }); }
    catch (e) { sendPcm(i16); return; }
    if (speaking && d.bargeInActive) { stopPlayback(); turnDone = true; setState('listening', 'Ouvindo…'); if (cfg.ui && cfg.ui.endTurn) cfg.ui.endTurn(true); }
    if (ws.bufferedAmount > 256000) return;
    (d.preRollFrames || []).forEach(function (f) { sendPcm(f32ToI16(f)); });
    sendPcm(f32ToI16(d.samples));
  }
  function startCapture() {
    srcNode = ctx.createMediaStreamSource(stream);
    sink = ctx.createGain(); sink.gain.value = 0; sink.connect(ctx.destination); /* mantém o nó de captura "puxado" sem tocar o microfone */
    var useWorklet = ctx.audioWorklet && typeof AudioWorkletNode === 'function';
    if (useWorklet) {
      var blob = new Blob([WORKLET_SRC], { type: 'application/javascript' }), burl = URL.createObjectURL(blob);
      return ctx.audioWorklet.addModule(burl).then(function () {
        URL.revokeObjectURL(burl);
        capNode = new AudioWorkletNode(ctx, 'elo-cap');
        capNode.port.onmessage = function (e) { sendFrame(new Int16Array(e.data)); };
        srcNode.connect(capNode); capNode.connect(sink);
      }).catch(function () { return captureSimples(); }); /* navegador recusou o módulo: usa o modo antigo */
    }
    return captureSimples();
  }
  function captureSimples() {
    var d = new Downsampler(ctx.sampleRate);
    capNode = ctx.createScriptProcessor(2048, 1, 1);
    capNode.onaudioprocess = function (e) { d.push(e.inputBuffer.getChannelData(0), sendFrame); };
    srcNode.connect(capNode); capNode.connect(sink);
    return Promise.resolve();
  }

  /* diz o motivo real: quem recusou foi o site/navegador ou o sistema do celular */
  function micError(e, etapa) {
    var n = e && e.name, cod = ' (código: ' + etapa + ' ' + n + ')';
    if (etapa === 'mic' && (n === 'NotAllowedError' || n === 'SecurityError')) {
      var app = /; wv\)|FBAN|FBAV|Instagram|WhatsApp/i.test(navigator.userAgent), q;
      try { q = navigator.permissions.query({ name: 'microphone' }); } catch (x) { q = Promise.resolve({}); }
      return q.catch(function () { return {}; }).then(function (p) {
        if (app) return 'Este navegador interno não libera o microfone. Abra o site direto no Chrome ou no Safari.' + cod;
        if (p.state === 'granted' || /system/i.test(e.message || '')) return 'O site está liberado, mas o celular não deixa o navegador usar o microfone. Nas configurações do celular, libere o microfone para o navegador.' + cod;
        return 'Microfone bloqueado. Libere o acesso ao microfone nas configurações do navegador.' + cod;
      });
    }
    var m = n === 'NotFoundError' || n === 'OverconstrainedError' ? 'Não encontrei um microfone disponível.' : n === 'NotReadableError' ? 'O microfone está em uso por outro aplicativo. Feche ligações e gravadores e tente de novo.' : 'Não consegui iniciar o áudio. Toque de novo para tentar.';
    return Promise.resolve(m + cod);
  }

  /* ---------------- ciclo de vida ---------------- */
  /* abre (ou reabre) só o WebSocket; microfone e áudio ficam como estão — usado também ao trocar Elo/Maya/voz */
  function connectSocket(my) {
    var ui = cfg.ui || {};
    return Promise.resolve(cfg.getIdToken()).then(function (token) {
      if (my !== seq) return false;
      return new Promise(function (resolve) {
        var sock = ws = new WebSocket(url()), opened = false;
        sock.onopen = function () { opened = true; sock.send(JSON.stringify({ type: 'auth', idToken: token, prefs: cfg.getPrefs ? cfg.getPrefs() : undefined })); micOpen = true; resolve(true); };
        sock.onmessage = function (ev) { if (my === seq && sock === ws) onMessage(ev); };
        sock.onerror = function () { if (!opened && my === seq && sock === ws) { if (ui.error) ui.error('Não consegui falar com o servidor do Elo. Tente de novo em instantes.', 'offline'); stop(); resolve(false); } };
        sock.onclose = function () { if (my === seq && sock === ws && state !== 'off') { if (!ready && ui.error) ui.error('Conexão com o Elo encerrada.', 'closed'); stop(); } };
      });
    });
  }

  function reconnect(greet) {
    if (state === 'off') return start(greet);
    var my = seq, ui = cfg.ui || {};
    ready = false; micOpen = false; turnDone = true; stopPlayback();
    try { if (ws) { ws.onmessage = ws.onerror = ws.onclose = null; if (ws.readyState <= 1) ws.close(); } } catch (e) {}
    ws = null; pendingGreet = greet || ''; setState('connecting', 'Trocando…');
    return connectSocket(my).catch(function (e) { if (my === seq) { if (ui.error) ui.error((e && e.message) || 'Não foi possível trocar.', 'start'); stop(); } return false; });
  }

  function start(greet) {
    if (state !== 'off') return Promise.resolve(false);
    var my = ++seq, ui = cfg.ui || {}; pendingGreet = typeof greet === 'string' ? greet : '';
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.WebSocket) {
      if (ui.error) ui.error('Este navegador não suporta conversa por voz.', 'unsupported'); return Promise.resolve(false);
    }
    setState('connecting', 'Conectando…');
    /* tudo que exige "gesto do usuário" (AudioContext, microfone) acontece antes do primeiro await de rede */
    var AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC(); outGain = ctx.createGain(); outGain.gain.value = speakerOn ? 1 : 0; outGain.connect(ctx.destination);
    /* analisador na saída da voz: alimenta as partículas do orbe (mesmo ajuste do Elo) */
    analyser = ctx.createAnalyser(); analyser.fftSize = 128; analyser.smoothingTimeConstant = 0.78; analyser.connect(outGain);
    var etapa = 'mic', wake = function () { try { var r = ctx.resume && ctx.resume(); return r && r.catch ? r.catch(function () {}) : null; } catch (e) { return null; } };
    wake(); /* se o celular segurar o áudio agora, tenta de novo depois da permissão */
    var mic = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }).catch(function (e) {
      if (e && e.name === 'OverconstrainedError') return navigator.mediaDevices.getUserMedia({ audio: true });
      throw e;
    });

    return mic.then(function (s) {
      if (my !== seq) { s.getTracks().forEach(function (t) { t.stop(); }); return false; }
      stream = s; etapa = 'audio'; wake();
      return startCapture();
    }).then(function () {
      if (my !== seq) return false;
      etapa = 'conexao'; return connectSocket(my);
    }).catch(function (e) {
      if (my !== seq) return false;
      stop();
      return (e && e.name && /Error$/.test(e.name) ? micError(e, etapa) : Promise.resolve((e && e.message) || 'Não foi possível iniciar o Elo.')).then(function (m) { if (ui.error) ui.error(m, 'start'); return false; });
    });
  }

  function stop() {
    seq++; /* invalida callbacks pendentes */
    micOpen = false; ready = false; turnDone = true;
    stopPlayback();
    try { if (ws) { ws.onmessage = ws.onerror = ws.onclose = null; if (ws.readyState <= 1) ws.close(); } } catch (e) {}
    ws = null;
    try { if (capNode) { capNode.onaudioprocess = null; if (capNode.port) capNode.port.onmessage = null; capNode.disconnect(); } } catch (e) {}
    try { if (srcNode) srcNode.disconnect(); } catch (e) {}
    try { if (sink) sink.disconnect(); } catch (e) {}
    try { if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
    try { if (ctx && ctx.state !== 'closed') ctx.close(); } catch (e) {}
    capNode = srcNode = sink = stream = ctx = outGain = analyser = guard = null;
    if (state !== 'off') { state = 'off'; if (cfg && cfg.ui && cfg.ui.state) cfg.ui.state('off', ''); }
    if (cfg && cfg.ui && cfg.ui.stopped) cfg.ui.stopped();
  }

  window.EloVoice = {
    init: function (c) { cfg = c; return this; },
    start: function (g) { return start(g); },
    reconnect: reconnect,
    stop: function () { stop(); },
    isActive: function () { return state !== 'off'; },
    isReady: function () { return ready; },
    isPlaying: function () { return sources.length > 0; },
    getAnalyser: function () { return analyser; },
    sendCamera: function (b64) { if (!ready || !ws || ws.readyState !== 1 || ws.bufferedAmount > 512000) return false; ws.send(JSON.stringify({ type: 'camera_frame', data: b64 })); return true; },
    getMicProtected: function () { return micProtected; },
    setMicProtected: function (on) { micProtected = !!on; try { localStorage.setItem('elo_mic_mode', micProtected ? 'protected' : 'open'); } catch (e) {} if (guard) guard.strictSpeechMute = micProtected; },
    sendText: function (t) {
      t = String(t || '').trim(); if (!t || !ws || ws.readyState !== 1 || !ready) return false;
      ws.send(JSON.stringify({ type: 'text', text: t })); setState('thinking', 'Pensando…'); return true;
    },
    setSpeaker: function (on) { speakerOn = !!on; if (outGain) outGain.gain.value = on ? 1 : 0; },
    getSpeaker: function () { return speakerOn; }
  };
  window.addEventListener('pagehide', function () { if (state !== 'off') stop(); });
})();
