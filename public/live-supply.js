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

const SUPPLY = {"generatedAt":"2026-12-11 04:09:05","basisDate":"20261210","basisLabel":"2026-12-10(목)","confirmed":true,"candidates":241,"source":"네이버 종목별 투자자별 매매동향(거래소 확정)","groups":{"foreignBuy":[{"code":"006400","name":"삼성SDI","market":"코스피","price":473000,"pct":2.6,"foreignEok":1681.4,"organEok":-1555.1,"individualEok":-123.0,"streakForeign":1,"streakOrgan":2,"valueText":"4,489억","capText":"38.1조","desc":"외국인 +1,681억 · 기관 -1,555억 · 개인 -123억 (확정 12/10 종가 기준)"},{"code":"066570","name":"LG전자","market":"코스피","price":153100,"pct":3.03,"foreignEok":884.9,"organEok":-859.5,"individualEok":-29.2,"streakForeign":1,"streakOrgan":3,"valueText":"2,577억","capText":"24.9조","desc":"외국인 +885억 · 기관 -860억 · 개인 -29억 (확정 12/10 종가 기준)"},{"code":"180640","name":"한진칼","market":"코스피","price":199500,"pct":0.4,"foreignEok":811.2,"organEok":-848.7,"individualEok":37.0,"streakForeign":1,"streakOrgan":1,"valueText":"1,405억","capText":"13.3조","desc":"외국인 +811억 · 기관 -849억 · 개인 +37억 (확정 12/10 종가 기준)"},{"code":"005930","name":"삼성전자","market":"코스피","price":186700,"pct":2.36,"foreignEok":479.6,"organEok":59.0,"individualEok":-525.1,"streakForeign":1,"streakOrgan":1,"valueText":"46,877억","capText":"1,091.5조","desc":"외국인 +480억 · 기관 +59억 · 개인 -525억 (확정 12/10 종가 기준)"},{"code":"196170","name":"알테오젠","market":"코스닥","price":180200,"pct":0.61,"foreignEok":362.2,"organEok":-438.2,"individualEok":77.7,"streakForeign":1,"streakOrgan":1,"valueText":"1,310억","capText":"12.6조","desc":"외국인 +362억 · 기관 -438억 · 개인 +78억 (확정 12/10 종가 기준)"},{"code":"105560","name":"KB금융","market":"코스피","price":153600,"pct":-0.78,"foreignEok":334.2,"organEok":-398.7,"individualEok":62.7,"streakForeign":3,"streakOrgan":2,"valueText":"1,548억","capText":"54.5조","desc":"외국인 +334억 · 기관 -399억 · 개인 +63억 (확정 12/10 종가 기준)"}],"organBuy":[{"code":"010170","name":"대한광통신","market":"코스닥","price":16770,"pct":9.11,"foreignEok":-868.1,"organEok":1353.5,"individualEok":-465.6,"streakForeign":3,"streakOrgan":5,"valueText":"5,363억","capText":"2.6조","desc":"외국인 -868억 · 기관 +1,354억 · 개인 -466억 (확정 12/10 종가 기준)"},{"code":"353200","name":"대덕전자","market":"코스피","price":90100,"pct":3.68,"foreignEok":-1128.2,"organEok":1161.8,"individualEok":-31.6,"streakForeign":4,"streakOrgan":9,"valueText":"2,186억","capText":"4.5조","desc":"외국인 -1,128억 · 기관 +1,162억 · 개인 -32억 (확정 12/10 종가 기준)"},{"code":"009150","name":"삼성전기","market":"코스피","price":965000,"pct":2.12,"foreignEok":-980.3,"organEok":1092.2,"individualEok":-173.5,"streakForeign":1,"streakOrgan":1,"valueText":"7,200억","capText":"72.1조","desc":"외국인 -980억 · 기관 +1,092억 · 개인 -174억 (확정 12/10 종가 기준)"},{"code":"000660","name":"SK하이닉스","market":"코스피","price":1253000,"pct":1.7,"foreignEok":-5144.2,"organEok":1054.0,"individualEok":-4378.2,"streakForeign":6,"streakOrgan":1,"valueText":"41,879억","capText":"885.6조","desc":"외국인 -5,144억 · 기관 +1,054억 · 개인 -4,378억 (확정 12/10 종가 기준)"},{"code":"047050","name":"포스코인터내셔널","market":"코스피","price":55000,"pct":-1.26,"foreignEok":-450.1,"organEok":510.7,"individualEok":-59.8,"streakForeign":1,"streakOrgan":5,"valueText":"858억","capText":"9.7조","desc":"외국인 -450억 · 기관 +511억 · 개인 -60억 (확정 12/10 종가 기준)"},{"code":"058470","name":"리노공업","market":"코스닥","price":54300,"pct":4.42,"foreignEok":-396.6,"organEok":505.8,"individualEok":-107.4,"streakForeign":1,"streakOrgan":1,"valueText":"880억","capText":"4.1조","desc":"외국인 -397억 · 기관 +506억 · 개인 -107억 (확정 12/10 종가 기준)"}],"foreignSell":[{"code":"000660","name":"SK하이닉스","market":"코스피","price":1253000,"pct":1.7,"foreignEok":-5144.2,"organEok":1054.0,"individualEok":-4378.2,"streakForeign":6,"streakOrgan":1,"valueText":"41,879억","capText":"885.6조","desc":"외국인 -5,144억 · 기관 +1,054억 · 개인 -4,378억 (확정 12/10 종가 기준)"},{"code":"353200","name":"대덕전자","market":"코스피","price":90100,"pct":3.68,"foreignEok":-1128.2,"organEok":1161.8,"individualEok":-31.6,"streakForeign":4,"streakOrgan":9,"valueText":"2,186억","capText":"4.5조","desc":"외국인 -1,128억 · 기관 +1,162억 · 개인 -32억 (확정 12/10 종가 기준)"},{"code":"009150","name":"삼성전기","market":"코스피","price":965000,"pct":2.12,"foreignEok":-980.3,"organEok":1092.2,"individualEok":-173.5,"streakForeign":1,"streakOrgan":1,"valueText":"7,200억","capText":"72.1조","desc":"외국인 -980억 · 기관 +1,092억 · 개인 -174억 (확정 12/10 종가 기준)"},{"code":"010170","name":"대한광통신","market":"코스닥","price":16770,"pct":9.11,"foreignEok":-868.1,"organEok":1353.5,"individualEok":-465.6,"streakForeign":3,"streakOrgan":5,"valueText":"5,363억","capText":"2.6조","desc":"외국인 -868억 · 기관 +1,354억 · 개인 -466억 (확정 12/10 종가 기준)"},{"code":"042700","name":"한미반도체","market":"코스피","price":169300,"pct":-0.76,"foreignEok":-544.9,"organEok":12.8,"individualEok":522.9,"streakForeign":1,"streakOrgan":1,"valueText":"1,942억","capText":"16.1조","desc":"외국인 -545억 · 기관 +13억 · 개인 +523억 (확정 12/10 종가 기준)"}],"dualBuy":[{"code":"005930","name":"삼성전자","market":"코스피","price":186700,"pct":2.36,"foreignEok":479.6,"organEok":59.0,"individualEok":-525.1,"streakForeign":1,"streakOrgan":1,"valueText":"46,877억","capText":"1,091.5조","desc":"외국인 +480억 · 기관 +59억 · 개인 -525억 (확정 12/10 종가 기준)"},{"code":"064400","name":"LG씨엔에스","market":"코스피","price":96200,"pct":5.48,"foreignEok":71.3,"organEok":336.4,"individualEok":-412.8,"streakForeign":1,"streakOrgan":6,"valueText":"2,797억","capText":"9.3조","desc":"외국인 +71억 · 기관 +336억 · 개인 -413억 (확정 12/10 종가 기준)"},{"code":"950160","name":"코오롱티슈진","market":"코스닥","price":13260,"pct":30.13,"foreignEok":130.7,"organEok":3.9,"individualEok":-130.4,"streakForeign":1,"streakOrgan":3,"valueText":"1,484억","capText":"1.1조","desc":"외국인 +131억 · 기관 +4억 · 개인 -130억 (확정 12/10 종가 기준)"},{"code":"373220","name":"LG에너지솔루션","market":"코스피","price":338000,"pct":1.96,"foreignEok":61.4,"organEok":59.6,"individualEok":-120.8,"streakForeign":1,"streakOrgan":3,"valueText":"1,119억","capText":"79.1조","desc":"외국인 +61억 · 기관 +60억 · 개인 -121억 (확정 12/10 종가 기준)"},{"code":"356680","name":"엑스게이트","market":"코스닥","price":30050,"pct":5.62,"foreignEok":76.0,"organEok":33.6,"individualEok":-109.4,"streakForeign":1,"streakOrgan":1,"valueText":"901억","capText":"8,577억","desc":"외국인 +76억 · 기관 +34억 · 개인 -109억 (확정 12/10 종가 기준)"},{"code":"437730","name":"삼현","market":"코스닥","price":83000,"pct":24.07,"foreignEok":10.5,"organEok":91.9,"individualEok":-100.2,"streakForeign":2,"streakOrgan":4,"valueText":"3,753억","capText":"2.7조","desc":"외국인 +10억 · 기관 +92억 · 개인 -100억 (확정 12/10 종가 기준)"}]}};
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
