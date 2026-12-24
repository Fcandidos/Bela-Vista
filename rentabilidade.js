/* Aba Rentabilidade: o lucro do salão compensa frente à poupança e ao CDB?
   Usado por index.html (celular) e site.html (computador). Só lê dados; nunca grava no Firestore. */
(function (root) {
  'use strict';
  var PADRAO = { valor: 750000, valoriz: 4 };
  /* última taxa conhecida, usada só se o Banco Central não responder e não houver taxa guardada */
  var TAXA_RESERVA = { poup: 0.6694, cdi: 13.65, data: '23/12/2026' };
  var IR = 0.15, MESES_MAX = 12;
  var MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

  /* ---------- conta (sem tela) ---------- */
  function num(v) { v = Number(v); return isFinite(v) ? v : 0; }
  function mesDe(v) {
    if (v && typeof v.toDate === 'function') v = v.toDate().toISOString();
    var m = String(v || '').match(/^\d{4}-\d{2}/); return m ? m[0] : '';
  }
  function mesReserva(r) {
    return (Array.isArray(r.datas) && r.datas.length ? r.datas : [r.data]).map(function (d) { return d && d.toDate ? d.toDate().toISOString() : String(d || ''); }).filter(function (d) { return mesDe(d); }).sort().map(mesDe)[0] || '';
  }
  function recebidoDe(r) {
    var t = num(r.total); if (r.pagamento === 'pago') return t;
    var soma = (r.pags || r.pagamentos || []).reduce(function (s, p) { return s + num(p && p.valor); }, 0);
    return Math.min(t, Math.max(num(r.sinal), soma));
  }
  function mesMenos(ym, n) {
    var a = +ym.slice(0, 4) * 12 + (+ym.slice(5, 7) - 1) - n, m = a % 12 + 1;
    return Math.floor(a / 12) + '-' + (m < 10 ? '0' : '') + m;
  }
  function calcular(reservas, despesas, cfg, taxa, mesAtual) {
    var M = {}, g = function (k) { return M[k] = M[k] || { n: 0, prev: 0, rec: 0, desp: 0 }; };
    reservas.forEach(function (r) {
      if (r.status === 'cancelada') return;
      var k = mesReserva(r); if (!k) return;
      var o = g(k); o.n++; o.prev += num(r.total); o.rec += recebidoDe(r);
    });
    despesas.forEach(function (d) { var k = mesDe(d.data); if (k) g(k).desp += num(d.valor); });
    var fim = mesMenos(mesAtual, 1), ini = mesMenos(mesAtual, MESES_MAX);
    var ks = Object.keys(M).filter(function (k) { return k >= ini && k <= fim; }).sort();
    var out = { meses: 0, valor: cfg.valor };
    if (ks.length) {
      out.de = ks[0]; out.ate = fim;
      for (var k = fim; k >= ks[0]; k = mesMenos(k, 1)) out.meses++;
    }
    var T = ks.reduce(function (s, k) { var o = M[k]; s.n += o.n; s.prev += o.prev; s.rec += o.rec; s.desp += o.desp; return s; }, { n: 0, prev: 0, rec: 0, desp: 0 });
    var q = out.meses || 1;
    out.rec = T.rec / q; out.desp = T.desp / q; out.lucro = out.rec - out.desp;
    out.eventos = T.n / q; out.ticket = T.n ? T.prev / T.n : 0;
    out.poup = cfg.valor * taxa.poup / 100;
    out.cdb = cfg.valor * (Math.pow(1 + taxa.cdi / 100, 1 / 12) - 1) * (1 - IR);
    out.valoriz = cfg.valor * cfg.valoriz / 100 / 12;
    out.taxa = cfg.valor ? out.lucro / cfg.valor * 100 : 0;
    out.dif = out.lucro - out.poup;
    out.eventosEmpate = out.ticket ? Math.ceil((out.poup + out.desp) / out.ticket) : 0;
    out.nivel = !out.meses ? 'vazio' : out.lucro < out.poup ? 'nao' : out.lucro < out.cdb ? 'meio' : 'sim';
    return out;
  }
  var api = { calcular: calcular };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root || !root.document) return;

  /* ---------- preferências e taxas ---------- */
  function ler(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function guardar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  var salvo = ler('rent_cfg') || {}, cfg = {
    valor: salvo.valor > 0 ? +salvo.valor : PADRAO.valor,
    valoriz: typeof salvo.valoriz === 'number' ? salvo.valoriz : PADRAO.valoriz
  };
  var tx = ler('rent_taxa'), taxa = tx && tx.poup > 0 && tx.cdi > 0 ? tx : TAXA_RESERVA, aoVivo = false, buscou = 0;
  function serie(n) {
    return fetch('https://api.bcb.gov.br/dados/serie/bcdata.sgs.' + n + '/dados/ultimos/1?formato=json').then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) { var v = +j[0].valor; if (!(v > 0)) throw 0; return { v: v, d: String(j[0].data) }; });
  }
  function buscarTaxas() {
    if (Date.now() - buscou < 3600000) return; buscou = Date.now();
    Promise.all([serie(195), serie(4389)]).then(function (a) {
      taxa = { poup: a[0].v, cdi: a[1].v, data: a[0].d.replace(/[^\d/]/g, '') }; aoVivo = true; guardar('rent_taxa', taxa); pintar();
    }, function () { buscou = Date.now() - 3540000; /* tenta de novo em 1 minuto */ });
  }

  /* ---------- tela ---------- */
  var CSS = '.rentab{--f:var(--fg,var(--text));--m:var(--muted,var(--text-l));--l:var(--line,var(--border));--c:var(--card,var(--surface2));--ok:var(--green-ink,var(--green));--no:var(--red-ink,var(--err));color:var(--f);display:grid;gap:16px;text-align:left;font-variant-numeric:tabular-nums}' +
    '[data-theme="light"] .rentab{--ok:#0f7a37;--no:#c21f35}' +
    '.rentab *{box-sizing:border-box}.rentab-top{display:flex;justify-content:space-between;align-items:center;gap:12px}.rentab-top h2{font-size:22px;font-weight:800;margin:0;color:var(--f)}.rentab-top p{margin:2px 0 0;font-size:13.5px;color:var(--m)}' +
    '.rentab-per{display:flex;flex:none;background:var(--c);border:1px solid var(--l);border-radius:99px;padding:3px}.rentab-per button{border:0;background:none;color:var(--m);font:inherit;font-size:13px;font-weight:700;padding:0 16px;min-height:38px;border-radius:99px;cursor:pointer}.rentab-per button[aria-pressed=true]{background:#0b3d27;color:#fff}' +
    '.rentab-out{display:grid;gap:16px}.rentab-hero{border-radius:24px;padding:26px 24px;color:#fff;background:radial-gradient(120% 140% at 100% 0,#17704a 0,#0b3d27 48%,#072719 100%);box-shadow:0 14px 34px rgba(7,39,25,.28)}' +
    '.rentab-hero small{display:block;font-size:13.5px;color:#c4d9cd}.rentab-hero .rentab-num{font-size:clamp(38px,11vw,58px);line-height:1.08;font-weight:800;letter-spacing:-.03em;margin:4px 0 16px}.rentab-hero .rentab-num span{font-size:.36em;font-weight:600;letter-spacing:0;color:#c4d9cd;margin-left:8px}' +
    '.rentab-ver{display:inline-block;border-radius:99px;padding:7px 15px;font-weight:800;font-size:15px;background:#ffd9d6;color:#8a1420}.rentab-ver.rentab-sim{background:#d4f23a;color:#12300b}.rentab-ver.rentab-meio{background:#ffe2a3;color:#5c3a00}.rentab-ver.rentab-vazio{background:#dfe9e3;color:#20382b}.rentab-hero p{margin:12px 0 0;font-size:15px;line-height:1.5;color:#eef6f1;max-width:60ch}' +
    '.rentab-cols{display:grid;gap:16px}@media(min-width:860px){.rentab-cols{grid-template-columns:1.25fr 1fr;align-items:start}}.rentab-col{display:grid;gap:16px;min-width:0}' +
    '.rentab-card{background:var(--c);border:1px solid var(--l);border-radius:22px;padding:20px;min-width:0}.rentab-card h3{margin:0 0 14px;font-size:16px;font-weight:700;color:var(--f)}' +
    '.rentab-bar+.rentab-bar{margin-top:16px}.rentab-bar .rentab-cab{display:flex;justify-content:space-between;gap:12px;font-size:14.5px}.rentab-bar .rentab-cab b{white-space:nowrap}.rentab-bar .rentab-trilho{height:10px;border-radius:99px;background:var(--l);margin-top:7px;overflow:hidden}.rentab-bar i{display:block;height:100%;border-radius:99px;background:#8b9a91}.rentab-bar.rentab-eu i{background:#1fb255}.rentab-bar.rentab-ruim i{background:#e5484d}' +
    '.rentab-ln{display:flex;justify-content:space-between;align-items:baseline;gap:14px;padding:11px 0;border-top:1px solid var(--l);font-size:14.5px}.rentab-ln:first-of-type{border-top:0;padding-top:0}.rentab-ln:last-child{padding-bottom:0}.rentab-ln span{color:var(--m)}.rentab-ln b{white-space:nowrap}.rentab-ln.rentab-soma span{color:var(--f);font-weight:700}.rentab .rentab-pos{color:var(--ok)}.rentab .rentab-neg{color:var(--no)}' +
    '.rentab-card>p{margin:0;font-size:14.5px;line-height:1.55;color:var(--f)}.rentab-card>p+p{margin-top:10px}.rentab-form{display:grid;grid-template-columns:1.5fr 1fr;gap:12px}.rentab-form label{font-size:13px;font-weight:600;color:var(--m);display:flex;flex-direction:column;justify-content:space-between;gap:6px}' +
    '.rentab-form input{width:100%;font:inherit;font-size:16px;font-weight:700;color:var(--f);background:var(--bg);border:1px solid var(--l);border-radius:14px;padding:0 14px;height:48px}.rentab-form input:focus-visible,.rentab-per button:focus-visible{outline:2px solid #1fb255;outline-offset:2px}.rentab-note{font-size:12.5px;line-height:1.5;color:var(--m);margin:0}';
  var brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
  function din(v) { return (v < 0 ? '− ' : '') + brl.format(Math.abs(Math.round(v))); }
  function pct(v, c) { return v.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c }) + '%'; }
  function nomeMes(k) { return MES[+k.slice(5, 7) - 1] + '/' + k.slice(0, 4); }
  function hojeMes() { var d = new Date(), m = d.getMonth() + 1; return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m; }
  var alvo = null, dados = { reservas: [], despesas: [] }, per = 'mes';

  function montar(el) {
    if (!document.getElementById('rentab-css')) { var s = document.createElement('style'); s.id = 'rentab-css'; s.textContent = CSS; document.head.appendChild(s); }
    el.innerHTML = '<div class="rentab"><div class="rentab-top"><div><h2>Rentabilidade</h2><p>Vale a pena manter o salão?</p></div>' +
      '<div class="rentab-per" role="group" aria-label="Ver valores por"><button type="button" data-rb="mes" aria-pressed="true">Mês</button><button type="button" data-rb="ano" aria-pressed="false">Ano</button></div></div>' +
      '<div class="rentab-out" aria-live="polite"></div>' +
      '<div class="rentab-card"><h3>Ajuste os números</h3><div class="rentab-form"><label>Valor do salão<input id="rbValor" inputmode="numeric" autocomplete="off"></label><label>Valorização ao ano (%)<input id="rbValoriz" inputmode="decimal" autocomplete="off"></label></div></div>' +
      '<p class="rentab-note" id="rbNota"></p></div>';
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-rb]'); if (!b) return; per = b.dataset.rb;
      el.querySelectorAll('[data-rb]').forEach(function (x) { x.setAttribute('aria-pressed', x === b); }); pintar();
    });
    var iv = el.querySelector('#rbValor'), iz = el.querySelector('#rbValoriz');
    var mostra = function () { iv.value = brl.format(cfg.valor); iz.value = String(cfg.valoriz).replace('.', ','); };
    mostra();
    iv.addEventListener('input', function () { var n = +iv.value.replace(/\D/g, '').slice(0, 11); iv.value = n ? brl.format(n) : ''; if (n > 0) { cfg.valor = n; guardar('rent_cfg', cfg); pintar(); } });
    iz.addEventListener('input', function () { var t = iz.value.replace(',', '.').trim(), n = Number(t); if (t && isFinite(n) && n >= -50 && n <= 100) { cfg.valoriz = n; guardar('rent_cfg', cfg); pintar(); } });
    [iv, iz].forEach(function (i) { i.addEventListener('blur', mostra); });
  }
  function pintar() {
    if (!alvo) return;
    var c = calcular(dados.reservas, dados.despesas, cfg, taxa, hojeMes()), f = per === 'ano' ? 12 : 1, un = per === 'ano' ? 'por ano' : 'por mês';
    var v = {
      nao: ['Hoje não compensa', 'Só pelo lucro, você deixa de ganhar <b>' + din(-c.dif * f) + ' ' + un + '</b> em relação à poupança.'],
      meio: ['Compensa em parte', 'Rende <b>' + din(c.dif * f) + ' ' + un + '</b> a mais que a poupança, mas <b>' + din((c.cdb - c.lucro) * f) + '</b> a menos que um CDB.'],
      sim: ['Compensa', 'Rende <b>' + din(c.dif * f) + ' ' + un + '</b> a mais que a poupança e também ganha do CDB.'],
      vazio: ['Sem dados ainda', 'O resultado aparece quando houver pelo menos um mês fechado com reservas ou despesas.']
    }[c.nivel];
    var max = Math.max(Math.abs(c.lucro), c.poup, c.cdb, 1);
    var bar = function (nome, val, cls) { return '<div class="rentab-bar ' + cls + '"><div class="rentab-cab"><span>' + nome + '</span><b>' + din(val * f) + '</b></div><div class="rentab-trilho"><i style="width:' + Math.max(1, Math.abs(val) / max * 100).toFixed(1) + '%"></i></div></div>'; };
    var ln = function (a, b, cls, tot) { return '<div class="rentab-ln' + (tot ? ' rentab-soma' : '') + '"><span>' + a + '</span><b class="' + (cls || '') + '">' + b + '</b></div>'; };
    var h = '<div class="rentab-hero"><small>Seu salão rende</small><div class="rentab-num">' + (c.meses ? pct(c.taxa * f, 2) : '—') + '<span>' + (per === 'ano' ? 'ao ano' : 'ao mês') + '</span></div><span class="rentab-ver rentab-' + c.nivel + '">' + v[0] + '</span><p>' + v[1] + '</p></div>';
    if (c.meses) {
      var total = c.lucro + c.valoriz;
      h += '<div class="rentab-cols"><div class="rentab-col"><div class="rentab-card"><h3>Quanto ' + din(c.valor) + ' rendem ' + un + '</h3>' + bar('Seu salão', c.lucro, c.lucro < 0 ? 'rentab-ruim' : 'rentab-eu') + bar('Poupança', c.poup, '') + bar('CDB 100% do CDI, já sem imposto', c.cdb, '') + '</div>' +
        '<div class="rentab-card"><h3>' + (c.dif < 0 ? 'Para empatar com a poupança' : 'Seu ponto de equilíbrio') + '</h3><p>O salão precisa deixar <b>' + din(c.poup * f) + ' ' + un + '</b> de lucro.</p>' +
        (c.eventosEmpate ? '<p>No preço médio de ' + din(c.ticket) + ', são cerca de <b>' + c.eventosEmpate + ' eventos por mês</b>. Hoje a média é ' + c.eventos.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '. O gasto extra de cada evento não está incluído.</p>' : '') + '</div></div>' +
        '<div class="rentab-col"><div class="rentab-card"><h3>De onde vem o resultado</h3>' + ln('Recebido', din(c.rec * f)) + ln('Despesas', din(-c.desp * f)) + ln('Sobra', din(c.lucro * f), c.lucro < 0 ? 'rentab-neg' : 'rentab-pos', 1) + '</div>' +
        '<div class="rentab-card"><h3>Contando a valorização do imóvel</h3>' + ln('Valorização de ' + cfg.valoriz.toLocaleString('pt-BR') + '% ao ano', din(c.valoriz * f)) + ln('Sobra + valorização', din(total * f), total < 0 ? 'rentab-neg' : '', 1) + ln('Diferença para a poupança', din((total - c.poup) * f), total < c.poup ? 'rentab-neg' : 'rentab-pos') + '</div></div></div>';
    }
    alvo.querySelector('.rentab-out').innerHTML = h;
    alvo.querySelector('#rbNota').textContent = (c.meses ? 'Média de ' + (c.meses === 1 ? '1 mês fechado' : c.meses + ' meses fechados') + ' (' + (c.meses === 1 ? nomeMes(c.ate) : nomeMes(c.de) + ' a ' + nomeMes(c.ate)) + '). O mês atual não entra. ' : '') +
      'Poupança: ' + pct(taxa.poup, 4) + ' ao mês. CDI: ' + pct(taxa.cdi, 2) + ' ao ano. ' + (aoVivo ? 'Taxas do Banco Central de ' : 'Últimas taxas guardadas, de ') + taxa.data + '. CDB com 15% de imposto (mais de 2 anos). A valorização é uma estimativa sua. Custos que não estão em Despesas, como IPTU e seguro, não entram na conta. Os ajustes ficam salvos só neste aparelho.';
  }
  api.render = function (el, reservas, despesas) {
    if (!el) return; dados = { reservas: reservas || [], despesas: despesas || [] };
    if (alvo !== el) { alvo = el; montar(el); }
    pintar();
    if (el.offsetParent) buscarTaxas();
  };
  root.Rentabilidade = api;
})(typeof window !== 'undefined' ? window : null);
