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

const SUPPLY = {"generatedAt":"2026-12-09 04:12:29","basisDate":"20261208","basisLabel":"2026-12-08(화)","confirmed":true,"candidates":235,"source":"네이버 종목별 투자자별 매매동향(거래소 확정)","groups":{"foreignBuy":[{"code":"192820","name":"코스맥스","market":"코스피","price":319000,"pct":-3.19,"foreignEok":158.6,"organEok":-140.5,"individualEok":-12.1,"streakForeign":7,"streakOrgan":8,"valueText":"344억","capText":"3.6조","desc":"외국인 +159억 · 기관 -140억 · 개인 -12억 (확정 12/08 종가 기준)"},{"code":"207940","name":"삼성바이오로직스","market":"코스피","price":1357000,"pct":1.57,"foreignEok":134.2,"organEok":48.5,"individualEok":-183.0,"streakForeign":2,"streakOrgan":1,"valueText":"841억","capText":"65.9조","desc":"외국인 +134억 · 기관 +48억 · 개인 -183억 (확정 12/08 종가 기준)"},{"code":"035420","name":"NAVER","market":"코스피","price":162900,"pct":0.68,"foreignEok":125.7,"organEok":-137.3,"individualEok":25.7,"streakForeign":5,"streakOrgan":3,"valueText":"660억","capText":"25.8조","desc":"외국인 +126억 · 기관 -137억 · 개인 +26억 (확정 12/08 종가 기준)"},{"code":"278470","name":"에이피알","market":"코스피","price":293000,"pct":-2.98,"foreignEok":121.0,"organEok":-191.2,"individualEok":69.5,"streakForeign":1,"streakOrgan":4,"valueText":"696억","capText":"11.0조","desc":"외국인 +121억 · 기관 -191억 · 개인 +70억 (확정 12/08 종가 기준)"},{"code":"042700","name":"한미반도체","market":"코스피","price":170200,"pct":1.61,"foreignEok":109.9,"organEok":-127.2,"individualEok":20.9,"streakForeign":3,"streakOrgan":3,"valueText":"817억","capText":"16.2조","desc":"외국인 +110억 · 기관 -127억 · 개인 +21억 (확정 12/08 종가 기준)"},{"code":"316140","name":"우리금융지주","market":"코스피","price":33150,"pct":3.92,"foreignEok":109.0,"organEok":111.3,"individualEok":-215.3,"streakForeign":1,"streakOrgan":5,"valueText":"903억","capText":"24.4조","desc":"외국인 +109억 · 기관 +111억 · 개인 -215억 (확정 12/08 종가 기준)"}],"organBuy":[{"code":"006400","name":"삼성SDI","market":"코스피","price":472500,"pct":6.42,"foreignEok":8.9,"organEok":484.1,"individualEok":-496.2,"streakForeign":5,"streakOrgan":1,"valueText":"2,260억","capText":"38.1조","desc":"외국인 +9억 · 기관 +484억 · 개인 -496억 (확정 12/08 종가 기준)"},{"code":"018260","name":"삼성에스디에스","market":"코스피","price":280500,"pct":5.25,"foreignEok":38.8,"organEok":460.8,"individualEok":-454.8,"streakForeign":1,"streakOrgan":6,"valueText":"2,629억","capText":"21.7조","desc":"외국인 +39억 · 기관 +461억 · 개인 -455억 (확정 12/08 종가 기준)"},{"code":"034730","name":"SK","market":"코스피","price":598000,"pct":0.84,"foreignEok":-597.7,"organEok":446.9,"individualEok":156.8,"streakForeign":2,"streakOrgan":9,"valueText":"1,733억","capText":"43.4조","desc":"외국인 -598억 · 기관 +447억 · 개인 +157억 (확정 12/08 종가 기준)"},{"code":"005490","name":"POSCO홀딩스","market":"코스피","price":290500,"pct":7.99,"foreignEok":-102.7,"organEok":442.8,"individualEok":-496.8,"streakForeign":1,"streakOrgan":1,"valueText":"1,476억","capText":"23.0조","desc":"외국인 -103억 · 기관 +443억 · 개인 -497억 (확정 12/08 종가 기준)"},{"code":"267250","name":"HD현대","market":"코스피","price":158400,"pct":7.68,"foreignEok":-403.8,"organEok":399.2,"individualEok":8.2,"streakForeign":6,"streakOrgan":7,"valueText":"946억","capText":"12.5조","desc":"외국인 -404억 · 기관 +399억 · 개인 +8억 (확정 12/08 종가 기준)"},{"code":"051910","name":"LG화학","market":"코스피","price":246000,"pct":9.09,"foreignEok":-114.0,"organEok":290.4,"individualEok":-174.2,"streakForeign":1,"streakOrgan":1,"valueText":"700억","capText":"17.4조","desc":"외국인 -114억 · 기관 +290억 · 개인 -174억 (확정 12/08 종가 기준)"}],"foreignSell":[{"code":"000660","name":"SK하이닉스","market":"코스피","price":1261000,"pct":2.77,"foreignEok":-5267.8,"organEok":-961.7,"individualEok":-2530.4,"streakForeign":4,"streakOrgan":2,"valueText":"39,800억","capText":"891.3조","desc":"외국인 -5,268억 · 기관 -962억 · 개인 -2,530억 (확정 12/08 종가 기준)"},{"code":"005930","name":"삼성전자","market":"코스피","price":186200,"pct":0.05,"foreignEok":-2052.5,"organEok":-105.7,"individualEok":2085.4,"streakForeign":3,"streakOrgan":2,"valueText":"21,164억","capText":"1,088.6조","desc":"외국인 -2,052억 · 기관 -106억 · 개인 +2,085억 (확정 12/08 종가 기준)"},{"code":"009150","name":"삼성전기","market":"코스피","price":964000,"pct":0.63,"foreignEok":-685.8,"organEok":-224.7,"individualEok":910.2,"streakForeign":3,"streakOrgan":3,"valueText":"6,806억","capText":"72.0조","desc":"외국인 -686억 · 기관 -225억 · 개인 +910억 (확정 12/08 종가 기준)"},{"code":"034730","name":"SK","market":"코스피","price":598000,"pct":0.84,"foreignEok":-597.7,"organEok":446.9,"individualEok":156.8,"streakForeign":2,"streakOrgan":9,"valueText":"1,733억","capText":"43.4조","desc":"외국인 -598억 · 기관 +447억 · 개인 +157억 (확정 12/08 종가 기준)"},{"code":"028260","name":"삼성물산","market":"코스피","price":313500,"pct":4.15,"foreignEok":-533.4,"organEok":239.0,"individualEok":250.2,"streakForeign":3,"streakOrgan":6,"valueText":"1,465억","capText":"50.8조","desc":"외국인 -533억 · 기관 +239억 · 개인 +250억 (확정 12/08 종가 기준)"}],"dualBuy":[{"code":"018260","name":"삼성에스디에스","market":"코스피","price":280500,"pct":5.25,"foreignEok":38.8,"organEok":460.8,"individualEok":-454.8,"streakForeign":1,"streakOrgan":6,"valueText":"2,629억","capText":"21.7조","desc":"외국인 +39억 · 기관 +461억 · 개인 -455억 (확정 12/08 종가 기준)"},{"code":"006400","name":"삼성SDI","market":"코스피","price":472500,"pct":6.42,"foreignEok":8.9,"organEok":484.1,"individualEok":-496.2,"streakForeign":5,"streakOrgan":1,"valueText":"2,260억","capText":"38.1조","desc":"외국인 +9억 · 기관 +484억 · 개인 -496억 (확정 12/08 종가 기준)"},{"code":"003670","name":"포스코퓨처엠","market":"코스피","price":187500,"pct":7.45,"foreignEok":104.7,"organEok":117.0,"individualEok":-218.1,"streakForeign":1,"streakOrgan":1,"valueText":"698억","capText":"16.7조","desc":"외국인 +105억 · 기관 +117억 · 개인 -218억 (확정 12/08 종가 기준)"},{"code":"316140","name":"우리금융지주","market":"코스피","price":33150,"pct":3.92,"foreignEok":109.0,"organEok":111.3,"individualEok":-215.3,"streakForeign":1,"streakOrgan":5,"valueText":"903억","capText":"24.4조","desc":"외국인 +109억 · 기관 +111억 · 개인 -215억 (확정 12/08 종가 기준)"},{"code":"004020","name":"현대제철","market":"코스피","price":32200,"pct":13.78,"foreignEok":22.1,"organEok":191.5,"individualEok":-213.6,"streakForeign":4,"streakOrgan":2,"valueText":"531억","capText":"4.3조","desc":"외국인 +22억 · 기관 +192억 · 개인 -214억 (확정 12/08 종가 기준)"},{"code":"247540","name":"에코프로비엠","market":"코스닥","price":97000,"pct":10.48,"foreignEok":71.3,"organEok":134.4,"individualEok":-204.7,"streakForeign":1,"streakOrgan":1,"valueText":"504억","capText":"10.4조","desc":"외국인 +71억 · 기관 +134억 · 개인 -205억 (확정 12/08 종가 기준)"}]}};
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
