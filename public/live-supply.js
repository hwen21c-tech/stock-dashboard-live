/* ============================================================
   💰 2번 수급주도주 탭 — 매일 장마감 확정 수급으로 자동 교체 (live-supply.js)
   ─ 데이터: scripts/rescan_strategies.py 가 네이버 종목별 투자자별 매매동향
            (거래소 확정치: bizdate · 외국인/기관 순매수 주수 × 그날 종가)으로 매일 새로 만든다.
   ─ 아래 const SUPPLY 한 줄을 재스캔이 교체한다(public/data/supply-latest.json 과 같은 값).
   ─ 카드에는 data-code / data-name 을 달아 📌 핀 고정(strategy-pins.js)이 그대로 동작한다.
   ─ 핀 고정 종목은 다음 날 목록에서 빠져도 이 탭에 남는다(고정 카드 영역).
   ============================================================ */
(function () {
'use strict';
if (window.SupplyTab) return;
/* 5번 탭의 「장중 가집계 상위(KIS)」 패널은 live-kis-supply.js 가 그린다 — 이 파일은 확정 수급 카드만 담당. */
function hasMarkup() { return !!document.getElementById('supForeignBuy'); }

const SUPPLY = {"generatedAt":"2026-11-30 16:19:27","basisDate":"20261127","basisLabel":"2026-11-27(금)","confirmed":true,"candidates":235,"source":"네이버 종목별 투자자별 매매동향(거래소 확정)","groups":{"foreignBuy":[{"code":"005930","name":"삼성전자","market":"코스피","price":179500,"pct":4.66,"foreignEok":4586.1,"organEok":889.3,"individualEok":-5441.7,"streakForeign":1,"streakOrgan":2,"valueText":"41,460억","capText":"1,114.9조","desc":"외국인 +4,586억 · 기관 +889억 · 개인 -5,442억 (확정 11/27 종가 기준)"},{"code":"000660","name":"SK하이닉스","market":"코스피","price":1111000,"pct":5.31,"foreignEok":4087.0,"organEok":-2677.2,"individualEok":-5174.9,"streakForeign":2,"streakOrgan":7,"valueText":"73,934억","capText":"875.0조","desc":"외국인 +4,087억 · 기관 -2,677억 · 개인 -5,175억 (확정 11/27 종가 기준)"},{"code":"036930","name":"주성엔지니어링","market":"코스닥","price":156600,"pct":13.07,"foreignEok":503.2,"organEok":215.0,"individualEok":-722.7,"streakForeign":2,"streakOrgan":2,"valueText":"2,838억","capText":"7.7조","desc":"외국인 +503억 · 기관 +215억 · 개인 -723억 (확정 11/27 종가 기준)"},{"code":"009150","name":"삼성전기","market":"코스피","price":823000,"pct":4.84,"foreignEok":412.7,"organEok":158.5,"individualEok":-571.5,"streakForeign":2,"streakOrgan":2,"valueText":"10,582억","capText":"68.4조","desc":"외국인 +413억 · 기관 +158억 · 개인 -572억 (확정 11/27 종가 기준)"},{"code":"402340","name":"SK스퀘어","market":"코스피","price":687000,"pct":5.86,"foreignEok":274.2,"organEok":-16.0,"individualEok":-277.5,"streakForeign":3,"streakOrgan":1,"valueText":"6,147억","capText":"101.8조","desc":"외국인 +274억 · 기관 -16억 · 개인 -278억 (확정 11/27 종가 기준)"},{"code":"042700","name":"한미반도체","market":"코스피","price":160800,"pct":8.36,"foreignEok":262.0,"organEok":17.0,"individualEok":-279.6,"streakForeign":1,"streakOrgan":2,"valueText":"1,400억","capText":"16.0조","desc":"외국인 +262억 · 기관 +17억 · 개인 -280억 (확정 11/27 종가 기준)"}],"organBuy":[{"code":"005930","name":"삼성전자","market":"코스피","price":179500,"pct":4.66,"foreignEok":4586.1,"organEok":889.3,"individualEok":-5441.7,"streakForeign":1,"streakOrgan":2,"valueText":"41,460억","capText":"1,114.9조","desc":"외국인 +4,586억 · 기관 +889억 · 개인 -5,442억 (확정 11/27 종가 기준)"},{"code":"006400","name":"삼성SDI","market":"코스피","price":452500,"pct":7.48,"foreignEok":226.8,"organEok":731.4,"individualEok":-971.1,"streakForeign":1,"streakOrgan":2,"valueText":"2,677억","capText":"38.1조","desc":"외국인 +227억 · 기관 +731억 · 개인 -971억 (확정 11/27 종가 기준)"},{"code":"326030","name":"SK바이오팜","market":"코스피","price":97600,"pct":6.9,"foreignEok":-115.0,"organEok":375.6,"individualEok":-292.3,"streakForeign":10,"streakOrgan":10,"valueText":"293억","capText":"7.6조","desc":"외국인 -115억 · 기관 +376억 · 개인 -292억 (확정 11/27 종가 기준)"},{"code":"277810","name":"레인보우로보틱스","market":"코스닥","price":532000,"pct":10.6,"foreignEok":56.1,"organEok":353.4,"individualEok":-418.7,"streakForeign":1,"streakOrgan":10,"valueText":"2,215억","capText":"11.2조","desc":"외국인 +56억 · 기관 +353억 · 개인 -419억 (확정 11/27 종가 기준)"},{"code":"196170","name":"알테오젠","market":"코스닥","price":188100,"pct":9.74,"foreignEok":-19.4,"organEok":340.6,"individualEok":-336.8,"streakForeign":1,"streakOrgan":3,"valueText":"945억","capText":"13.5조","desc":"외국인 -19억 · 기관 +341억 · 개인 -337억 (확정 11/27 종가 기준)"},{"code":"066570","name":"LG전자","market":"코스피","price":146100,"pct":7.98,"foreignEok":-31.9,"organEok":315.4,"individualEok":-284.9,"streakForeign":7,"streakOrgan":6,"valueText":"1,957억","capText":"25.1조","desc":"외국인 -32억 · 기관 +315억 · 개인 -285억 (확정 11/27 종가 기준)"}],"foreignSell":[{"code":"278470","name":"에이피알","market":"코스피","price":299500,"pct":-7.56,"foreignEok":-771.2,"organEok":178.6,"individualEok":567.6,"streakForeign":5,"streakOrgan":5,"valueText":"1,204억","capText":"11.4조","desc":"외국인 -771억 · 기관 +179억 · 개인 +568억 (확정 11/27 종가 기준)"},{"code":"039490","name":"키움증권","market":"코스피","price":238500,"pct":16.06,"foreignEok":-312.9,"organEok":307.6,"individualEok":-9.6,"streakForeign":4,"streakOrgan":5,"valueText":"1,117억","capText":"6.7조","desc":"외국인 -313억 · 기관 +308억 · 개인 -10억 (확정 11/27 종가 기준)"},{"code":"298380","name":"에이비엘바이오","market":"코스닥","price":47900,"pct":27.56,"foreignEok":-146.1,"organEok":192.6,"individualEok":-56.9,"streakForeign":2,"streakOrgan":5,"valueText":"393억","capText":"2.8조","desc":"외국인 -146억 · 기관 +193억 · 개인 -57억 (확정 11/27 종가 기준)"},{"code":"141080","name":"리가켐바이오","market":"코스닥","price":69200,"pct":20.35,"foreignEok":-143.2,"organEok":170.4,"individualEok":-45.8,"streakForeign":3,"streakOrgan":5,"valueText":"228억","capText":"2.6조","desc":"외국인 -143억 · 기관 +170억 · 개인 -46억 (확정 11/27 종가 기준)"},{"code":"006800","name":"미래에셋증권","market":"코스피","price":23350,"pct":15.02,"foreignEok":-141.9,"organEok":158.4,"individualEok":-18.1,"streakForeign":3,"streakOrgan":5,"valueText":"1,012억","capText":"13.7조","desc":"외국인 -142억 · 기관 +158억 · 개인 -18억 (확정 11/27 종가 기준)"}],"dualBuy":[{"code":"005930","name":"삼성전자","market":"코스피","price":179500,"pct":4.66,"foreignEok":4586.1,"organEok":889.3,"individualEok":-5441.7,"streakForeign":1,"streakOrgan":2,"valueText":"41,460억","capText":"1,114.9조","desc":"외국인 +4,586억 · 기관 +889억 · 개인 -5,442억 (확정 11/27 종가 기준)"},{"code":"006400","name":"삼성SDI","market":"코스피","price":452500,"pct":7.48,"foreignEok":226.8,"organEok":731.4,"individualEok":-971.1,"streakForeign":1,"streakOrgan":2,"valueText":"2,677억","capText":"38.1조","desc":"외국인 +227억 · 기관 +731억 · 개인 -971억 (확정 11/27 종가 기준)"},{"code":"036930","name":"주성엔지니어링","market":"코스닥","price":156600,"pct":13.07,"foreignEok":503.2,"organEok":215.0,"individualEok":-722.7,"streakForeign":2,"streakOrgan":2,"valueText":"2,838억","capText":"7.7조","desc":"외국인 +503억 · 기관 +215억 · 개인 -723억 (확정 11/27 종가 기준)"},{"code":"009150","name":"삼성전기","market":"코스피","price":823000,"pct":4.84,"foreignEok":412.7,"organEok":158.5,"individualEok":-571.5,"streakForeign":2,"streakOrgan":2,"valueText":"10,582억","capText":"68.4조","desc":"외국인 +413억 · 기관 +158억 · 개인 -572억 (확정 11/27 종가 기준)"},{"code":"086520","name":"에코프로","market":"코스닥","price":73400,"pct":13.1,"foreignEok":165.2,"organEok":263.5,"individualEok":-427.4,"streakForeign":1,"streakOrgan":5,"valueText":"684억","capText":"10.3조","desc":"외국인 +165억 · 기관 +264억 · 개인 -427억 (확정 11/27 종가 기준)"},{"code":"277810","name":"레인보우로보틱스","market":"코스닥","price":532000,"pct":10.6,"foreignEok":56.1,"organEok":353.4,"individualEok":-418.7,"streakForeign":1,"streakOrgan":10,"valueText":"2,215억","capText":"11.2조","desc":"외국인 +56억 · 기관 +353억 · 개인 -419억 (확정 11/27 종가 기준)"}]}};
/* ▲ 이 한 줄(`const SUPPLY = {`)은 scripts/rescan_strategies.py 가 새 스캔으로 교체한다. */

var HAS_API = (function () {
  try { return !!document.querySelector('script[src*="live-api.js"]'); } catch (e) { return false; }
})();

function $(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function nf(n) {
  if (n === null || n === undefined || isNaN(n)) return '—';
  return Math.round(Number(n)).toLocaleString('ko-KR');
}
function eok(v) {
  if (v === null || v === undefined || isNaN(v)) return '—';
  var n = Number(v);
  return (n > 0 ? '+' : '') + Math.round(n).toLocaleString('ko-KR') + '억';
}
function signPct(v, d) {
  var n = Number(v);
  if (!isFinite(n)) return '—';
  return (n > 0 ? '+' : '') + n.toFixed(d == null ? 2 : d) + '%';
}
function colOf(v) { return v > 0 ? 'up' : (v < 0 ? 'down' : 'flat'); }

var S = { live: {}, liveAt: null, timer: null, booted: false };

function injectCss() {
  if (document.getElementById('sup-css')) return;
  var el = document.createElement('style');
  el.id = 'sup-css';
  el.textContent = [
    '#tabSupply .ssc-top{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:nowrap}',
    '#tabSupply .ssc-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '#tabSupply .ssc-price{flex:0 0 auto;white-space:nowrap}',
    '#tabSupply .supply-stock-card{width:100%}',
    '#tabSupply #supPinnedWrap:empty{display:none}'
  ].join('\n');
  document.head.appendChild(el);
}

function stamp() {
  var txt = SUPPLY.confirmed
    ? ('거래소 확정 수급 기준일 ' + SUPPLY.basisLabel + ' — 외인·기관 순매수 금액은 그날 종가 × 순매수 주수입니다(장중 실시간 아님).')
    : '확정 수급 데이터 없음 — 재스캔(scripts/rescan_strategies.py) 후 자동으로 채워집니다.';
  var el = $('supBasisLine');
  if (!el) {
    var host = $('supplyLiveStamp');
    if (host && host.parentNode) {
      el = document.createElement('div');
      el.id = 'supBasisLine';
      el.style.cssText = 'font-size:10.5px;font-weight:800;color:#fbbf24;background:rgba(251,191,36,0.08);border:1px solid rgba(251,191,36,0.3);border-radius:6px;padding:6px 10px;margin-bottom:10px;line-height:1.5';
      host.parentNode.insertBefore(el, host.nextSibling);
    }
  }
  if (el) el.innerHTML = '📋 ' + esc(txt) + (SUPPLY.generatedAt ? ' · 생성 ' + esc(SUPPLY.generatedAt) : '');
}

function cardHtml(g, it, kindLabel, idx) {
  var badge = '';
  if (kindLabel === 'foreign') badge = '외인 ' + eok(it.foreignEok);
  else if (kindLabel === 'organ') badge = '기관 ' + eok(it.organEok);
  else if (kindLabel === 'sell') badge = '외인 ' + eok(it.foreignEok);
  else badge = '외인 ' + eok(it.foreignEok) + ' · 기관 ' + eok(it.organEok);
  var sub = [];
  if (it.streakForeign && it.streakForeign >= 2) sub.push('외인 ' + it.streakForeign + '일 연속');
  if (it.streakOrgan && it.streakOrgan >= 2) sub.push('기관 ' + it.streakOrgan + '일 연속');
  var reason = '【거래소 확정 ' + esc(SUPPLY.basisLabel || '') + '】 외국인 ' + eok(it.foreignEok) +
    ' · 기관 ' + eok(it.organEok) + ' · 개인 ' + eok(it.individualEok) +
    '<br>【종가】 ' + nf(it.price) + '원 (' + signPct(it.pct, 2) + ') · 당일 거래대금 ' + esc(it.valueText || '—') +
    '<br>【계산】 순매수 주수 × 그날 종가 ÷ 1억 = 억원 (네이버 종목별 투자자별 매매동향)';
  var oc = "openDetail('" + esc(it.name) + " [" + esc(kindLabel === 'sell' ? '외인 순매도' : (kindLabel === 'organ' ? '기관 순매수' : '수급')) + " " + (idx + 1) + "위]', '" +
    esc(signPct(it.pct, 2)) + "', '" + esc(badge) + "', '" + reason.replace(/'/g, "\\'") + "', '" +
    esc('확정 종가 등락률(' + (SUPPLY.basisLabel || '기준일') + ')') + "', '" + esc('당일 순매수(확정)') + "')";
  return '<div class="supply-stock-card" data-code="' + esc(it.code) + '" data-name="' + esc(it.name) + '" onclick="' + oc + '">' +
    '<div class="ssc-top"><span class="ssc-name">' + esc(it.name) + '</span>' +
      '<span class="ssc-price ' + colOf(it.pct) + '" data-sup-px="' + esc(it.code) + '">' + nf(it.price) + '원 (' + signPct(it.pct, 2) + ')</span></div>' +
    '<div class="ssc-badges">' +
      '<span class="s-badge net" style="background:' + (kindLabel === 'sell' ? '#7f1d1d' : '#065f46') + ';color:' + (kindLabel === 'sell' ? '#fecaca' : '#6ee7b7') + ';">' + esc(badge) + '</span>' +
      (it.market ? '<span class="s-badge streak">' + esc(it.market) + '</span>' : '') +
      (it.capText ? '<span class="s-badge gold">' + esc(it.capText) + '</span>' : '') +
      sub.map(function (t) { return '<span class="s-badge streak">' + esc(t) + '</span>'; }).join('') +
    '</div>' +
    '<div class="ssc-desc">' + esc(it.desc || '') + '</div>' +
    '</div>';
}

function renderGroup(id, list, kindLabel) {
  var el = $(id);
  if (!el) return 0;
  if (!list || !list.length) {
    el.innerHTML = '<div style="font-size:10.5px;color:#94a3b8;border:1px dashed #334155;border-radius:6px;padding:8px;line-height:1.5">' +
      '확정 수급 상위 종목이 없습니다 — 다음 장마감 재스캔에서 채워집니다.</div>';
    return 0;
  }
  el.innerHTML = list.map(function (it, i) { return cardHtml(id, it, kindLabel, i); }).join('');
  return list.length;
}

function render() {
  /* 동적 본체는 카드 그룹을 스크립트로 채우고, 정적 미러는 확정 카드가 HTML 에 박혀 있다
     (supForeignBuy 등 id 가 없으면 이 파일은 확정 카드에 손대지 않는다). */
  if (!hasMarkup()) return;
  var g = SUPPLY.groups || {};
  var n1 = renderGroup('supForeignBuy', g.foreignBuy, 'foreign');
  var n2 = renderGroup('supOrganBuy', g.organBuy, 'organ');
  var n3 = renderGroup('supForeignSell', g.foreignSell, 'sell');
  var n4 = renderGroup('supDualBuy', g.dualBuy, 'dual');
  var set = function (id, t) { var e = $(id); if (e) e.textContent = t; };
  set('supForeignCount', n1 + '종목');
  set('supOrganCount', n2 + '종목');
  set('supSellCount', n3 + '종목');
  set('supDualCount', n4 + '종목');
  var head = function (id, pat, rep) {
    var e = $(id);
    if (!e) return;
    e.innerHTML = e.innerHTML.replace(pat, rep);
  };
  head('supForeignHead', /\(\d{1,2}\/\d{1,2}[^)]*\)/, '(' + (SUPPLY.basisLabel || '—') + ' 확정)');
  head('supOrganHead', /\(\d{1,2}\/\d{1,2}[^)]*\)/, '(' + (SUPPLY.basisLabel || '—') + ' 확정)');
  head('supSellHead', /\(\d{1,2}\/\d{1,2}[^)]*\)/, '(' + (SUPPLY.basisLabel || '—') + ' 확정)');
  head('supDualHead', /\(\d{1,2}\/\d{1,2}[^)]*\)/, '(' + (SUPPLY.basisLabel || '—') + ' 확정)');
  stamp();
  try { if (window.StrategyPins) window.StrategyPins.annotate('sup'); } catch (e) { /* */ }
  window.__SUPPLY = { rendered: n1 + n2 + n3 + n4, basis: SUPPLY.basisLabel, groups: { foreignBuy: n1, organBuy: n2, foreignSell: n3, dualBuy: n4 } };
}

function codes() {
  var g = SUPPLY.groups || {};
  var out = [];
  ['foreignBuy', 'organBuy', 'foreignSell', 'dualBuy'].forEach(function (k) {
    (g[k] || []).forEach(function (it) { if (it.code && out.indexOf(it.code) === -1) out.push(it.code); });
  });
  return out.slice(0, 40);
}

/* 장전(PREOPEN) 미체결 가드 — 0.00%로 전일 확정 등락률을 덮지 않는다 */
function preopenHeld(d, s) {
  if (String((d && d.marketStatus) || '').toUpperCase() !== 'PREOPEN') return false;
  var vol = typeof s.volume === 'number' && isFinite(s.volume) ? s.volume : null;
  if (vol !== null && vol > 0) return false;
  if (typeof s.change === 'number' && s.change !== 0) return false;
  if (typeof s.changePct === 'number' && s.changePct !== 0) return false;
  return true;
}

function applyLive() {
  var list = codes();
  if (!list.length || !HAS_API) return Promise.resolve(false);
  return fetch('/api/stock-live?codes=' + list.join(','), { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) {
      if (!d || d.ok !== true) return false;
      S.liveAt = new Date().toLocaleTimeString('ko-KR', { hour12: false });
      (d.stocks || []).forEach(function (s) {
        if (!s || !s.code) return;
        if (preopenHeld(d, s)) return;   // 장전 미체결 → 카드의 11/18 확정 종가·등락률 유지
        var el = document.querySelector('[data-sup-px="' + s.code + '"]');
        if (!el) return;
        el.textContent = nf(s.price) + '원 (' + signPct(s.changePct, 2) + ')';
        el.className = 'ssc-price ' + colOf(s.changePct);
      });
      var st = $('supplyLiveStamp');
      if (st) {
        st.innerHTML = '⚡ 현재가·등락률 실시간 ' + S.liveAt + ' (/api/stock-live) — 바깥 외인·기관 순매수 금액은 <b>' +
          esc(SUPPLY.basisLabel || '—') + '</b> 거래소 확정치이며 실시간이 아닙니다.';
      }
      return true;
    })
    .catch(function () { return false; });
}

/* 💰 수급 탭이 화면에 떠 있을 때만 30초 폴링한다 — 다른 탭을 보는 동안에도
   /api/stock-live 를 계속 부르면 Vercel Fluid CPU 만 쌓인다(2026-11-26).
   탭을 누르면 즉시 한 번 새로 받아 값이 늦지 않게 한다. */
function supplyTabActive() {
  try {
    var btn = document.querySelector('.tab-btn.active');
    return !btn || btn.getAttribute('data-view') === 'supply';
  } catch (e) { return true; }
}

function boot() {
  if (S.booted) return;
  S.booted = true;
  injectCss();
  render();
  applyLive();
  S.timer = setInterval(function () {
    if (document.visibilityState !== 'visible') return;
    if (!supplyTabActive()) return;
    applyLive();
  }, 30000);
  try {
    document.querySelectorAll('.tab-btn[data-view="supply"], [data-view="supply"]').forEach(function (b) {
      b.addEventListener('click', function () { setTimeout(applyLive, 350); });
    });
  } catch (e) { /* noop */ }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

window.SupplyTab = {
  version: '1.0.0',
  reload: function () { render(); applyLive(); try { if (window.KisSupplyPanel) window.KisSupplyPanel.refresh(); } catch (e) { /* */ } },
  data: function () { return SUPPLY; },
  state: function () { return window.__SUPPLY || { rendered: 0 }; }
};
})();
