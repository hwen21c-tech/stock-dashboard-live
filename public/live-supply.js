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

const SUPPLY = {"generatedAt":"2026-12-02 16:43:48","basisDate":"20261201","basisLabel":"2026-12-01(화)","confirmed":true,"candidates":239,"source":"네이버 종목별 투자자별 매매동향(거래소 확정)","groups":{"foreignBuy":[{"code":"005930","name":"삼성전자","market":"코스피","price":194800,"pct":1.94,"foreignEok":5976.9,"organEok":-401.3,"individualEok":-5254.6,"streakForeign":3,"streakOrgan":2,"valueText":"31,150억","capText":"1,138.3조","desc":"외국인 +5,977억 · 기관 -401억 · 개인 -5,255억 (확정 12/01 종가 기준)"},{"code":"000660","name":"SK하이닉스","market":"코스피","price":1286000,"pct":2.96,"foreignEok":1488.3,"organEok":-5910.9,"individualEok":-4241.6,"streakForeign":4,"streakOrgan":9,"valueText":"47,222억","capText":"908.2조","desc":"외국인 +1,488억 · 기관 -5,911억 · 개인 -4,242억 (확정 12/01 종가 기준)"},{"code":"009150","name":"삼성전기","market":"코스피","price":958000,"pct":4.81,"foreignEok":1026.5,"organEok":902.5,"individualEok":-1882.7,"streakForeign":4,"streakOrgan":4,"valueText":"9,777억","capText":"73.9조","desc":"외국인 +1,026억 · 기관 +902억 · 개인 -1,883억 (확정 12/01 종가 기준)"},{"code":"105560","name":"KB금융","market":"코스피","price":151000,"pct":3.5,"foreignEok":272.0,"organEok":-176.9,"individualEok":-96.7,"streakForeign":3,"streakOrgan":3,"valueText":"977억","capText":"52.6조","desc":"외국인 +272억 · 기관 -177억 · 개인 -97억 (확정 12/01 종가 기준)"},{"code":"108490","name":"로보티즈","market":"코스닥","price":304500,"pct":0.16,"foreignEok":252.0,"organEok":-211.3,"individualEok":-27.9,"streakForeign":1,"streakOrgan":2,"valueText":"992억","capText":"4.3조","desc":"외국인 +252억 · 기관 -211억 · 개인 -28억 (확정 12/01 종가 기준)"},{"code":"277810","name":"레인보우로보틱스","market":"코스닥","price":589000,"pct":2.08,"foreignEok":232.8,"organEok":-0.3,"individualEok":-223.6,"streakForeign":3,"streakOrgan":1,"valueText":"1,309억","capText":"10.9조","desc":"외국인 +233억 · 기관 -0억 · 개인 -224억 (확정 12/01 종가 기준)"}],"organBuy":[{"code":"402340","name":"SK스퀘어","market":"코스피","price":812000,"pct":4.37,"foreignEok":-293.1,"organEok":1022.7,"individualEok":-713.4,"streakForeign":1,"streakOrgan":2,"valueText":"6,074억","capText":"109.8조","desc":"외국인 -293억 · 기관 +1,023억 · 개인 -713억 (확정 12/01 종가 기준)"},{"code":"009150","name":"삼성전기","market":"코스피","price":958000,"pct":4.81,"foreignEok":1026.5,"organEok":902.5,"individualEok":-1882.7,"streakForeign":4,"streakOrgan":4,"valueText":"9,777억","capText":"73.9조","desc":"외국인 +1,026억 · 기관 +902억 · 개인 -1,883억 (확정 12/01 종가 기준)"},{"code":"006400","name":"삼성SDI","market":"코스피","price":480000,"pct":1.8,"foreignEok":-7.0,"organEok":411.6,"individualEok":-389.6,"streakForeign":1,"streakOrgan":4,"valueText":"2,117억","capText":"37.4조","desc":"외국인 -7억 · 기관 +412억 · 개인 -390억 (확정 12/01 종가 기준)"},{"code":"010120","name":"LS ELECTRIC","market":"코스피","price":143700,"pct":9.03,"foreignEok":-62.9,"organEok":272.2,"individualEok":-218.0,"streakForeign":1,"streakOrgan":2,"valueText":"1,812억","capText":"22.6조","desc":"외국인 -63억 · 기관 +272억 · 개인 -218억 (확정 12/01 종가 기준)"},{"code":"007660","name":"이수페타시스","market":"코스피","price":79700,"pct":5.01,"foreignEok":-10.0,"organEok":258.9,"individualEok":-249.7,"streakForeign":1,"streakOrgan":2,"valueText":"726억","capText":"5.8조","desc":"외국인 -10억 · 기관 +259억 · 개인 -250억 (확정 12/01 종가 기준)"},{"code":"298040","name":"효성중공업","market":"코스피","price":2007000,"pct":6.53,"foreignEok":97.7,"organEok":258.4,"individualEok":-355.8,"streakForeign":4,"streakOrgan":4,"valueText":"1,809억","capText":"19.6조","desc":"외국인 +98억 · 기관 +258억 · 개인 -356억 (확정 12/01 종가 기준)"}],"foreignSell":[{"code":"402340","name":"SK스퀘어","market":"코스피","price":812000,"pct":4.37,"foreignEok":-293.1,"organEok":1022.7,"individualEok":-713.4,"streakForeign":1,"streakOrgan":2,"valueText":"6,074억","capText":"109.8조","desc":"외국인 -293억 · 기관 +1,023억 · 개인 -713억 (확정 12/01 종가 기준)"},{"code":"012330","name":"현대모비스","market":"코스피","price":344500,"pct":-3.5,"foreignEok":-163.0,"organEok":-140.6,"individualEok":296.1,"streakForeign":10,"streakOrgan":1,"valueText":"720억","capText":"30.1조","desc":"외국인 -163억 · 기관 -141억 · 개인 +296억 (확정 12/01 종가 기준)"},{"code":"039490","name":"키움증권","market":"코스피","price":250500,"pct":-2.34,"foreignEok":-153.4,"organEok":127.5,"individualEok":21.1,"streakForeign":6,"streakOrgan":7,"valueText":"327억","capText":"6.2조","desc":"외국인 -153억 · 기관 +128억 · 개인 +21억 (확정 12/01 종가 기준)"},{"code":"178320","name":"서진시스템","market":"코스닥","price":35750,"pct":1.27,"foreignEok":-124.4,"organEok":-12.5,"individualEok":131.3,"streakForeign":1,"streakOrgan":1,"valueText":"726억","capText":"2.2조","desc":"외국인 -124억 · 기관 -12억 · 개인 +131억 (확정 12/01 종가 기준)"},{"code":"078930","name":"GS","market":"코스피","price":76300,"pct":-1.68,"foreignEok":-117.0,"organEok":34.5,"individualEok":81.7,"streakForeign":1,"streakOrgan":1,"valueText":"284억","capText":"7.1조","desc":"외국인 -117억 · 기관 +34억 · 개인 +82억 (확정 12/01 종가 기준)"}],"dualBuy":[{"code":"009150","name":"삼성전기","market":"코스피","price":958000,"pct":4.81,"foreignEok":1026.5,"organEok":902.5,"individualEok":-1882.7,"streakForeign":4,"streakOrgan":4,"valueText":"9,777억","capText":"73.9조","desc":"외국인 +1,026억 · 기관 +902억 · 개인 -1,883억 (확정 12/01 종가 기준)"},{"code":"298040","name":"효성중공업","market":"코스피","price":2007000,"pct":6.53,"foreignEok":97.7,"organEok":258.4,"individualEok":-355.8,"streakForeign":4,"streakOrgan":4,"valueText":"1,809억","capText":"19.6조","desc":"외국인 +98억 · 기관 +258억 · 개인 -356억 (확정 12/01 종가 기준)"},{"code":"042700","name":"한미반도체","market":"코스피","price":175800,"pct":4.39,"foreignEok":116.9,"organEok":140.5,"individualEok":-257.8,"streakForeign":1,"streakOrgan":1,"valueText":"1,050억","capText":"16.7조","desc":"외국인 +117억 · 기관 +140억 · 개인 -258억 (확정 12/01 종가 기준)"},{"code":"034730","name":"SK","market":"코스피","price":553000,"pct":5.74,"foreignEok":111.6,"organEok":136.4,"individualEok":-228.8,"streakForeign":3,"streakOrgan":4,"valueText":"1,149억","capText":"39.9조","desc":"외국인 +112억 · 기관 +136억 · 개인 -229억 (확정 12/01 종가 기준)"},{"code":"222800","name":"심텍","market":"코스닥","price":115400,"pct":2.85,"foreignEok":207.6,"organEok":39.7,"individualEok":-246.9,"streakForeign":5,"streakOrgan":2,"valueText":"1,305억","capText":"4.7조","desc":"외국인 +208억 · 기관 +40억 · 개인 -247억 (확정 12/01 종가 기준)"},{"code":"278470","name":"에이피알","market":"코스피","price":328500,"pct":7.0,"foreignEok":4.6,"organEok":226.7,"individualEok":-227.1,"streakForeign":2,"streakOrgan":1,"valueText":"739억","capText":"12.2조","desc":"외국인 +5억 · 기관 +227억 · 개인 -227억 (확정 12/01 종가 기준)"}]}};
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
