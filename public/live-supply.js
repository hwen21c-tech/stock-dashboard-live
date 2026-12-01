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

const SUPPLY = {"generatedAt":"2026-12-01 16:24:47","basisDate":"20261130","basisLabel":"2026-11-30(월)","confirmed":true,"candidates":238,"source":"네이버 종목별 투자자별 매매동향(거래소 확정)","groups":{"foreignBuy":[{"code":"000660","name":"SK하이닉스","market":"코스피","price":1249000,"pct":12.42,"foreignEok":14919.3,"organEok":-9208.6,"individualEok":-14167.6,"streakForeign":3,"streakOrgan":8,"valueText":"61,656억","capText":"883.5조","desc":"외국인 +14,919억 · 기관 -9,209억 · 개인 -14,168억 (확정 11/30 종가 기준)"},{"code":"005930","name":"삼성전자","market":"코스피","price":191100,"pct":6.46,"foreignEok":9823.0,"organEok":-2039.5,"individualEok":-7647.1,"streakForeign":2,"streakOrgan":1,"valueText":"33,340억","capText":"1,121.3조","desc":"외국인 +9,823억 · 기관 -2,040억 · 개인 -7,647억 (확정 11/30 종가 기준)"},{"code":"009150","name":"삼성전기","market":"코스피","price":914000,"pct":11.06,"foreignEok":2442.5,"organEok":923.5,"individualEok":-3350.3,"streakForeign":3,"streakOrgan":3,"valueText":"9,735억","capText":"69.5조","desc":"외국인 +2,442억 · 기관 +924억 · 개인 -3,350억 (확정 11/30 종가 기준)"},{"code":"298040","name":"효성중공업","market":"코스피","price":1884000,"pct":10.18,"foreignEok":268.9,"organEok":108.1,"individualEok":-374.8,"streakForeign":3,"streakOrgan":3,"valueText":"1,216억","capText":"18.3조","desc":"외국인 +269억 · 기관 +108억 · 개인 -375억 (확정 11/30 종가 기준)"},{"code":"000270","name":"기아","market":"코스피","price":97900,"pct":2.94,"foreignEok":215.3,"organEok":-130.1,"individualEok":-84.2,"streakForeign":1,"streakOrgan":1,"valueText":"857억","capText":"38.3조","desc":"외국인 +215억 · 기관 -130억 · 개인 -84억 (확정 11/30 종가 기준)"},{"code":"068270","name":"셀트리온","market":"코스피","price":222000,"pct":0.45,"foreignEok":214.2,"organEok":-205.0,"individualEok":-11.6,"streakForeign":2,"streakOrgan":1,"valueText":"1,179억","capText":"51.3조","desc":"외국인 +214억 · 기관 -205억 · 개인 -12억 (확정 11/30 종가 기준)"}],"organBuy":[{"code":"402340","name":"SK스퀘어","market":"코스피","price":778000,"pct":13.25,"foreignEok":95.2,"organEok":927.6,"individualEok":-1000.6,"streakForeign":4,"streakOrgan":1,"valueText":"5,107억","capText":"104.4조","desc":"외국인 +95억 · 기관 +928억 · 개인 -1,001억 (확정 11/30 종가 기준)"},{"code":"009150","name":"삼성전기","market":"코스피","price":914000,"pct":11.06,"foreignEok":2442.5,"organEok":923.5,"individualEok":-3350.3,"streakForeign":3,"streakOrgan":3,"valueText":"9,735억","capText":"69.5조","desc":"외국인 +2,442억 · 기관 +924억 · 개인 -3,350억 (확정 11/30 종가 기준)"},{"code":"039490","name":"키움증권","market":"코스피","price":256500,"pct":7.55,"foreignEok":-494.3,"organEok":535.6,"individualEok":-38.5,"streakForeign":5,"streakOrgan":6,"valueText":"499억","capText":"6.5조","desc":"외국인 -494억 · 기관 +536억 · 개인 -38억 (확정 11/30 종가 기준)"},{"code":"000150","name":"두산","market":"코스피","price":637000,"pct":11.95,"foreignEok":-90.0,"organEok":271.4,"individualEok":-206.1,"streakForeign":1,"streakOrgan":3,"valueText":"748억","capText":"9.0조","desc":"외국인 -90억 · 기관 +271억 · 개인 -206억 (확정 11/30 종가 기준)"},{"code":"016360","name":"삼성증권","market":"코스피","price":82500,"pct":9.42,"foreignEok":-152.8,"organEok":249.1,"individualEok":-97.3,"streakForeign":10,"streakOrgan":5,"valueText":"601억","capText":"7.5조","desc":"외국인 -153억 · 기관 +249억 · 개인 -97억 (확정 11/30 종가 기준)"},{"code":"277810","name":"레인보우로보틱스","market":"코스닥","price":577000,"pct":8.46,"foreignEok":147.2,"organEok":191.4,"individualEok":-314.0,"streakForeign":2,"streakOrgan":10,"valueText":"1,607억","capText":"11.2조","desc":"외국인 +147억 · 기관 +191억 · 개인 -314억 (확정 11/30 종가 기준)"}],"foreignSell":[{"code":"039490","name":"키움증권","market":"코스피","price":256500,"pct":7.55,"foreignEok":-494.3,"organEok":535.6,"individualEok":-38.5,"streakForeign":5,"streakOrgan":6,"valueText":"499억","capText":"6.5조","desc":"외국인 -494억 · 기관 +536억 · 개인 -38억 (확정 11/30 종가 기준)"},{"code":"006800","name":"미래에셋증권","market":"코스피","price":25300,"pct":8.35,"foreignEok":-277.0,"organEok":171.8,"individualEok":103.1,"streakForeign":4,"streakOrgan":6,"valueText":"455억","capText":"13.7조","desc":"외국인 -277억 · 기관 +172억 · 개인 +103억 (확정 11/30 종가 기준)"},{"code":"036930","name":"주성엔지니어링","market":"코스닥","price":166900,"pct":6.58,"foreignEok":-185.8,"organEok":135.4,"individualEok":47.9,"streakForeign":1,"streakOrgan":3,"valueText":"2,403억","capText":"7.5조","desc":"외국인 -186억 · 기관 +135억 · 개인 +48억 (확정 11/30 종가 기준)"},{"code":"028300","name":"HLB","market":"코스닥","price":30550,"pct":-3.17,"foreignEok":-171.5,"organEok":25.3,"individualEok":145.5,"streakForeign":1,"streakOrgan":6,"valueText":"132억","capText":"4.0조","desc":"외국인 -172억 · 기관 +25억 · 개인 +146억 (확정 11/30 종가 기준)"},{"code":"016360","name":"삼성증권","market":"코스피","price":82500,"pct":9.42,"foreignEok":-152.8,"organEok":249.1,"individualEok":-97.3,"streakForeign":10,"streakOrgan":5,"valueText":"601억","capText":"7.5조","desc":"외국인 -153억 · 기관 +249억 · 개인 -97억 (확정 11/30 종가 기준)"}],"dualBuy":[{"code":"009150","name":"삼성전기","market":"코스피","price":914000,"pct":11.06,"foreignEok":2442.5,"organEok":923.5,"individualEok":-3350.3,"streakForeign":3,"streakOrgan":3,"valueText":"9,735억","capText":"69.5조","desc":"외국인 +2,442억 · 기관 +924억 · 개인 -3,350억 (확정 11/30 종가 기준)"},{"code":"402340","name":"SK스퀘어","market":"코스피","price":778000,"pct":13.25,"foreignEok":95.2,"organEok":927.6,"individualEok":-1000.6,"streakForeign":4,"streakOrgan":1,"valueText":"5,107억","capText":"104.4조","desc":"외국인 +95억 · 기관 +928억 · 개인 -1,001억 (확정 11/30 종가 기준)"},{"code":"298040","name":"효성중공업","market":"코스피","price":1884000,"pct":10.18,"foreignEok":268.9,"organEok":108.1,"individualEok":-374.8,"streakForeign":3,"streakOrgan":3,"valueText":"1,216억","capText":"18.3조","desc":"외국인 +269억 · 기관 +108억 · 개인 -375억 (확정 11/30 종가 기준)"},{"code":"277810","name":"레인보우로보틱스","market":"코스닥","price":577000,"pct":8.46,"foreignEok":147.2,"organEok":191.4,"individualEok":-314.0,"streakForeign":2,"streakOrgan":10,"valueText":"1,607억","capText":"11.2조","desc":"외국인 +147억 · 기관 +191억 · 개인 -314억 (확정 11/30 종가 기준)"},{"code":"007660","name":"이수페타시스","market":"코스피","price":75900,"pct":10.48,"foreignEok":181.9,"organEok":84.4,"individualEok":-268.8,"streakForeign":4,"streakOrgan":1,"valueText":"944억","capText":"5.7조","desc":"외국인 +182억 · 기관 +84억 · 개인 -269억 (확정 11/30 종가 기준)"},{"code":"034730","name":"SK","market":"코스피","price":523000,"pct":10.57,"foreignEok":191.9,"organEok":60.6,"individualEok":-241.7,"streakForeign":2,"streakOrgan":3,"valueText":"1,120억","capText":"39.4조","desc":"외국인 +192억 · 기관 +61억 · 개인 -242억 (확정 11/30 종가 기준)"}]}};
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
