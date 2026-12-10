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

const SUPPLY = {"generatedAt":"2026-12-10 15:49:07","basisDate":"20261209","basisLabel":"2026-12-09(수)","confirmed":true,"candidates":241,"source":"네이버 종목별 투자자별 매매동향(거래소 확정)","groups":{"foreignBuy":[{"code":"010120","name":"LS ELECTRIC","market":"코스피","price":152700,"pct":-0.13,"foreignEok":248.8,"organEok":-126.5,"individualEok":-121.0,"streakForeign":2,"streakOrgan":2,"valueText":"895억","capText":"23.0조","desc":"외국인 +249억 · 기관 -126억 · 개인 -121억 (확정 12/09 종가 기준)"},{"code":"402340","name":"SK스퀘어","market":"코스피","price":735000,"pct":-4.05,"foreignEok":244.5,"organEok":-569.9,"individualEok":311.1,"streakForeign":1,"streakOrgan":3,"valueText":"4,583억","capText":"98.2조","desc":"외국인 +244억 · 기관 -570억 · 개인 +311억 (확정 12/09 종가 기준)"},{"code":"009150","name":"삼성전기","market":"코스피","price":945000,"pct":-1.97,"foreignEok":197.6,"organEok":-397.8,"individualEok":176.0,"streakForeign":1,"streakOrgan":4,"valueText":"6,993억","capText":"72.8조","desc":"외국인 +198억 · 기관 -398억 · 개인 +176억 (확정 12/09 종가 기준)"},{"code":"068270","name":"셀트리온","market":"코스피","price":222000,"pct":1.14,"foreignEok":189.3,"organEok":24.0,"individualEok":-211.2,"streakForeign":9,"streakOrgan":2,"valueText":"1,149억","capText":"51.2조","desc":"외국인 +189억 · 기관 +24억 · 개인 -211억 (확정 12/09 종가 기준)"},{"code":"031210","name":"서울보증보험","market":"코스피","price":39900,"pct":-0.25,"foreignEok":179.8,"organEok":-187.5,"individualEok":7.6,"streakForeign":4,"streakOrgan":1,"valueText":"239억","capText":"2.7조","desc":"외국인 +180억 · 기관 -188억 · 개인 +8억 (확정 12/09 종가 기준)"},{"code":"011200","name":"HMM","market":"코스피","price":24750,"pct":3.34,"foreignEok":176.2,"organEok":44.3,"individualEok":-219.3,"streakForeign":1,"streakOrgan":4,"valueText":"522억","capText":"23.3조","desc":"외국인 +176억 · 기관 +44억 · 개인 -219억 (확정 12/09 종가 기준)"}],"organBuy":[{"code":"012330","name":"현대모비스","market":"코스피","price":378000,"pct":9.57,"foreignEok":-52.8,"organEok":356.4,"individualEok":-294.7,"streakForeign":1,"streakOrgan":1,"valueText":"2,239억","capText":"34.3조","desc":"외국인 -53억 · 기관 +356억 · 개인 -295억 (확정 12/09 종가 기준)"},{"code":"018260","name":"삼성에스디에스","market":"코스피","price":276500,"pct":-1.43,"foreignEok":-49.9,"organEok":283.0,"individualEok":-253.4,"streakForeign":1,"streakOrgan":7,"valueText":"2,734억","capText":"22.7조","desc":"외국인 -50억 · 기관 +283억 · 개인 -253억 (확정 12/09 종가 기준)"},{"code":"373220","name":"LG에너지솔루션","market":"코스피","price":331500,"pct":2.16,"foreignEok":-97.6,"organEok":276.1,"individualEok":-172.0,"streakForeign":2,"streakOrgan":2,"valueText":"1,083억","capText":"79.6조","desc":"외국인 -98억 · 기관 +276억 · 개인 -172억 (확정 12/09 종가 기준)"},{"code":"064400","name":"LG씨엔에스","market":"코스피","price":91200,"pct":1.56,"foreignEok":-12.4,"organEok":275.4,"individualEok":-254.9,"streakForeign":4,"streakOrgan":5,"valueText":"2,527억","capText":"9.2조","desc":"외국인 -12억 · 기관 +275억 · 개인 -255억 (확정 12/09 종가 기준)"},{"code":"051910","name":"LG화학","market":"코스피","price":256000,"pct":4.07,"foreignEok":-79.0,"organEok":229.2,"individualEok":-146.7,"streakForeign":2,"streakOrgan":2,"valueText":"648억","capText":"18.4조","desc":"외국인 -79억 · 기관 +229억 · 개인 -147억 (확정 12/09 종가 기준)"},{"code":"267250","name":"HD현대","market":"코스피","price":160000,"pct":1.01,"foreignEok":-258.6,"organEok":217.3,"individualEok":20.9,"streakForeign":7,"streakOrgan":8,"valueText":"708억","capText":"12.5조","desc":"외국인 -259억 · 기관 +217억 · 개인 +21억 (확정 12/09 종가 기준)"}],"foreignSell":[{"code":"000660","name":"SK하이닉스","market":"코스피","price":1232000,"pct":-2.3,"foreignEok":-6496.1,"organEok":-2889.3,"individualEok":763.0,"streakForeign":5,"streakOrgan":3,"valueText":"39,998억","capText":"896.2조","desc":"외국인 -6,496억 · 기관 -2,889억 · 개인 +763억 (확정 12/09 종가 기준)"},{"code":"005930","name":"삼성전자","market":"코스피","price":182400,"pct":-2.04,"foreignEok":-1254.5,"organEok":-3160.1,"individualEok":4171.8,"streakForeign":4,"streakOrgan":3,"valueText":"46,099억","capText":"1,092.7조","desc":"외국인 -1,254억 · 기관 -3,160억 · 개인 +4,172억 (확정 12/09 종가 기준)"},{"code":"267250","name":"HD현대","market":"코스피","price":160000,"pct":1.01,"foreignEok":-258.6,"organEok":217.3,"individualEok":20.9,"streakForeign":7,"streakOrgan":8,"valueText":"708억","capText":"12.5조","desc":"외국인 -259억 · 기관 +217억 · 개인 +21억 (확정 12/09 종가 기준)"},{"code":"006400","name":"삼성SDI","market":"코스피","price":461000,"pct":-2.43,"foreignEok":-254.4,"organEok":-22.6,"individualEok":265.5,"streakForeign":1,"streakOrgan":1,"valueText":"4,412억","capText":"38.1조","desc":"외국인 -254억 · 기관 -23억 · 개인 +266억 (확정 12/09 종가 기준)"},{"code":"267260","name":"HD현대일렉트릭","market":"코스피","price":507000,"pct":-6.8,"foreignEok":-249.9,"organEok":33.7,"individualEok":213.4,"streakForeign":4,"streakOrgan":1,"valueText":"1,175억","capText":"19.2조","desc":"외국인 -250억 · 기관 +34억 · 개인 +213억 (확정 12/09 종가 기준)"}],"dualBuy":[{"code":"207940","name":"삼성바이오로직스","market":"코스피","price":1425000,"pct":5.01,"foreignEok":163.7,"organEok":198.9,"individualEok":-358.0,"streakForeign":3,"streakOrgan":2,"valueText":"1,374억","capText":"70.9조","desc":"외국인 +164억 · 기관 +199억 · 개인 -358억 (확정 12/09 종가 기준)"},{"code":"011200","name":"HMM","market":"코스피","price":24750,"pct":3.34,"foreignEok":176.2,"organEok":44.3,"individualEok":-219.3,"streakForeign":1,"streakOrgan":4,"valueText":"522억","capText":"23.3조","desc":"외국인 +176억 · 기관 +44억 · 개인 -219억 (확정 12/09 종가 기준)"},{"code":"068270","name":"셀트리온","market":"코스피","price":222000,"pct":1.14,"foreignEok":189.3,"organEok":24.0,"individualEok":-211.2,"streakForeign":9,"streakOrgan":2,"valueText":"1,149억","capText":"51.2조","desc":"외국인 +189억 · 기관 +24억 · 개인 -211억 (확정 12/09 종가 기준)"},{"code":"086280","name":"현대글로비스","market":"코스피","price":220000,"pct":2.8,"foreignEok":59.0,"organEok":122.8,"individualEok":-182.5,"streakForeign":6,"streakOrgan":2,"valueText":"300억","capText":"16.6조","desc":"외국인 +59억 · 기관 +123억 · 개인 -182억 (확정 12/09 종가 기준)"},{"code":"277810","name":"레인보우로보틱스","market":"코스닥","price":529000,"pct":1.93,"foreignEok":54.9,"organEok":86.7,"individualEok":-146.4,"streakForeign":1,"streakOrgan":1,"valueText":"1,921억","capText":"10.7조","desc":"외국인 +55억 · 기관 +87억 · 개인 -146억 (확정 12/09 종가 기준)"},{"code":"437730","name":"삼현","market":"코스닥","price":66900,"pct":10.21,"foreignEok":8.6,"organEok":121.4,"individualEok":-129.8,"streakForeign":1,"streakOrgan":3,"valueText":"3,606억","capText":"2.7조","desc":"외국인 +9억 · 기관 +121억 · 개인 -130억 (확정 12/09 종가 기준)"}]}};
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
