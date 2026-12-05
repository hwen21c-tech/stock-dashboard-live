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

const SUPPLY = {"generatedAt":"2026-12-06 04:05:50","basisDate":"20261204","basisLabel":"2026-12-04(금)","confirmed":true,"candidates":245,"source":"네이버 종목별 투자자별 매매동향(거래소 확정)","groups":{"foreignBuy":[{"code":"068270","name":"셀트리온","market":"코스피","price":217500,"pct":-0.23,"foreignEok":525.9,"organEok":-292.5,"individualEok":-234.3,"streakForeign":6,"streakOrgan":3,"valueText":"1,369억","capText":"50.5조","desc":"외국인 +526억 · 기관 -292억 · 개인 -234억 (확정 12/04 종가 기준)"},{"code":"006400","name":"삼성SDI","market":"코스피","price":455000,"pct":-4.61,"foreignEok":365.5,"organEok":-195.4,"individualEok":-163.8,"streakForeign":3,"streakOrgan":3,"valueText":"2,793억","capText":"36.7조","desc":"외국인 +366억 · 기관 -195억 · 개인 -164억 (확정 12/04 종가 기준)"},{"code":"028050","name":"삼성E&A","market":"코스피","price":67100,"pct":2.29,"foreignEok":278.5,"organEok":-81.8,"individualEok":-348.8,"streakForeign":1,"streakOrgan":1,"valueText":"2,055억","capText":"13.2조","desc":"외국인 +278억 · 기관 -82억 · 개인 -349억 (확정 12/04 종가 기준)"},{"code":"000270","name":"기아","market":"코스피","price":98600,"pct":-0.1,"foreignEok":245.6,"organEok":-104.2,"individualEok":-142.2,"streakForeign":1,"streakOrgan":1,"valueText":"1,443억","capText":"38.5조","desc":"외국인 +246억 · 기관 -104억 · 개인 -142억 (확정 12/04 종가 기준)"},{"code":"356680","name":"엑스게이트","market":"코스닥","price":31650,"pct":22.44,"foreignEok":228.6,"organEok":65.6,"individualEok":-240.2,"streakForeign":4,"streakOrgan":5,"valueText":"5,934억","capText":"9,034억","desc":"외국인 +229억 · 기관 +66억 · 개인 -240억 (확정 12/04 종가 기준)"},{"code":"086790","name":"하나금융지주","market":"코스피","price":124100,"pct":2.31,"foreignEok":225.5,"organEok":-78.5,"individualEok":-146.0,"streakForeign":2,"streakOrgan":6,"valueText":"1,176억","capText":"33.4조","desc":"외국인 +226억 · 기관 -78억 · 개인 -146억 (확정 12/04 종가 기준)"}],"organBuy":[{"code":"005930","name":"삼성전자","market":"코스피","price":190900,"pct":-4.55,"foreignEok":-2758.6,"organEok":3573.3,"individualEok":-684.3,"streakForeign":1,"streakOrgan":3,"valueText":"51,671억","capText":"1,116.1조","desc":"외국인 -2,759억 · 기관 +3,573억 · 개인 -684억 (확정 12/04 종가 기준)"},{"code":"079550","name":"LIG디펜스앤에어로스페이스","market":"코스피","price":455000,"pct":-6.86,"foreignEok":69.4,"organEok":789.4,"individualEok":-865.4,"streakForeign":7,"streakOrgan":1,"valueText":"496억","capText":"10.0조","desc":"외국인 +69억 · 기관 +789억 · 개인 -865억 (확정 12/04 종가 기준)"},{"code":"000660","name":"SK하이닉스","market":"코스피","price":1268000,"pct":-4.8,"foreignEok":-7873.4,"organEok":724.9,"individualEok":-1656.4,"streakForeign":2,"streakOrgan":1,"valueText":"76,046억","capText":"896.2조","desc":"외국인 -7,873억 · 기관 +725억 · 개인 -1,656억 (확정 12/04 종가 기준)"},{"code":"402340","name":"SK스퀘어","market":"코스피","price":802000,"pct":-6.09,"foreignEok":-413.6,"organEok":676.3,"individualEok":-246.9,"streakForeign":2,"streakOrgan":2,"valueText":"6,342억","capText":"105.8조","desc":"외국인 -414억 · 기관 +676억 · 개인 -247억 (확정 12/04 종가 기준)"},{"code":"017670","name":"SK텔레콤","market":"코스피","price":70600,"pct":-0.56,"foreignEok":-294.3,"organEok":253.2,"individualEok":36.3,"streakForeign":2,"streakOrgan":1,"valueText":"1,712억","capText":"15.2조","desc":"외국인 -294억 · 기관 +253억 · 개인 +36억 (확정 12/04 종가 기준)"},{"code":"032830","name":"삼성생명","market":"코스피","price":272000,"pct":-2.33,"foreignEok":-162.5,"organEok":240.7,"individualEok":-68.8,"streakForeign":7,"streakOrgan":7,"valueText":"815억","capText":"54.4조","desc":"외국인 -162억 · 기관 +241억 · 개인 -69억 (확정 12/04 종가 기준)"}],"foreignSell":[{"code":"000660","name":"SK하이닉스","market":"코스피","price":1268000,"pct":-4.8,"foreignEok":-7873.4,"organEok":724.9,"individualEok":-1656.4,"streakForeign":2,"streakOrgan":1,"valueText":"76,046억","capText":"896.2조","desc":"외국인 -7,873억 · 기관 +725억 · 개인 -1,656억 (확정 12/04 종가 기준)"},{"code":"005930","name":"삼성전자","market":"코스피","price":190900,"pct":-4.55,"foreignEok":-2758.6,"organEok":3573.3,"individualEok":-684.3,"streakForeign":1,"streakOrgan":3,"valueText":"51,671억","capText":"1,116.1조","desc":"외국인 -2,759억 · 기관 +3,573억 · 개인 -684억 (확정 12/04 종가 기준)"},{"code":"009150","name":"삼성전기","market":"코스피","price":981000,"pct":-8.23,"foreignEok":-1029.9,"organEok":-475.2,"individualEok":1517.5,"streakForeign":1,"streakOrgan":1,"valueText":"16,041억","capText":"73.3조","desc":"외국인 -1,030억 · 기관 -475억 · 개인 +1,518억 (확정 12/04 종가 기준)"},{"code":"034020","name":"두산에너빌리티","market":"코스피","price":50500,"pct":-8.35,"foreignEok":-706.1,"organEok":-44.3,"individualEok":748.2,"streakForeign":1,"streakOrgan":1,"valueText":"2,528억","capText":"32.3조","desc":"외국인 -706억 · 기관 -44억 · 개인 +748억 (확정 12/04 종가 기준)"},{"code":"005380","name":"현대차","market":"코스피","price":271000,"pct":-2.87,"foreignEok":-446.6,"organEok":71.6,"individualEok":389.4,"streakForeign":1,"streakOrgan":1,"valueText":"2,384억","capText":"55.1조","desc":"외국인 -447억 · 기관 +72억 · 개인 +389억 (확정 12/04 종가 기준)"}],"dualBuy":[{"code":"079550","name":"LIG디펜스앤에어로스페이스","market":"코스피","price":455000,"pct":-6.86,"foreignEok":69.4,"organEok":789.4,"individualEok":-865.4,"streakForeign":7,"streakOrgan":1,"valueText":"496억","capText":"10.0조","desc":"외국인 +69억 · 기관 +789억 · 개인 -865억 (확정 12/04 종가 기준)"},{"code":"356680","name":"엑스게이트","market":"코스닥","price":31650,"pct":22.44,"foreignEok":228.6,"organEok":65.6,"individualEok":-240.2,"streakForeign":4,"streakOrgan":5,"valueText":"5,934억","capText":"9,034억","desc":"외국인 +229억 · 기관 +66억 · 개인 -240억 (확정 12/04 종가 기준)"},{"code":"018260","name":"삼성에스디에스","market":"코스피","price":239500,"pct":2.79,"foreignEok":106.4,"organEok":151.3,"individualEok":-251.2,"streakForeign":10,"streakOrgan":4,"valueText":"2,527억","capText":"18.5조","desc":"외국인 +106억 · 기관 +151억 · 개인 -251억 (확정 12/04 종가 기준)"},{"code":"066570","name":"LG전자","market":"코스피","price":154000,"pct":-5.29,"foreignEok":68.3,"organEok":100.4,"individualEok":-145.3,"streakForeign":2,"streakOrgan":2,"valueText":"1,484억","capText":"25.1조","desc":"외국인 +68억 · 기관 +100억 · 개인 -145억 (확정 12/04 종가 기준)"},{"code":"006360","name":"GS건설","market":"코스피","price":31400,"pct":-1.41,"foreignEok":118.2,"organEok":50.5,"individualEok":-164.4,"streakForeign":3,"streakOrgan":2,"valueText":"677억","capText":"2.7조","desc":"외국인 +118억 · 기관 +50억 · 개인 -164억 (확정 12/04 종가 기준)"},{"code":"034730","name":"SK","market":"코스피","price":561000,"pct":-0.36,"foreignEok":9.7,"organEok":152.5,"individualEok":-158.8,"streakForeign":2,"streakOrgan":7,"valueText":"1,416억","capText":"40.7조","desc":"외국인 +10억 · 기관 +152억 · 개인 -159억 (확정 12/04 종가 기준)"}]}};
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
