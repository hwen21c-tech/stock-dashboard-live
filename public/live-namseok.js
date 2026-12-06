/* ============================================================================
   🎯 남석관(5일선·N형) 전략 탭 — live-namseok.js   (2026-12-07 신설)
   ----------------------------------------------------------------------------
   사용자 요청: "남석관탭 만들어서 적용해줘, 원칙 적용·차트 등 형식은 다른 탭과 동일한 구조로"
   원전: 부자회사원 × 남석관 6편 — 횡보 후 첫 장대양봉 → 5일선/10일선 1차 눌림(직장인 자동매수)

   · 후보   : 120일선 부근 횡보/돌파 + 3~6개월(60~120거래일) 대비 최대 거래량 + 최근 5거래일 첫
              장대양봉(+15%↑ · 거래대금 300억↑), 직전 60일 급등 반복 고점주 제외
   · 패턴   : `5일선 1차 눌림` · `N형(5·10일선 지지)` · `양음양`  (scripts/scan_namseok.py 실측 일봉)
              N형 = +20% 이상 상승 후 3~7거래일 조정(이격 축소) → 5일선 또는 10일선 부근 지지
   · 카드   : 현재가·등락률·대금 · 5일선 · 10일선 · 손절 −3% / −5%(타점 기준)
   · 데이터 : data/namseok-latest.json  + /api/stock-live?codes=… 20초
              + /api/stock-chart 일봉 500봉(차트) · 카드 클릭 = StratDetail(kind='nam') 모달
   · 양식   : 다른 전략 탭과 같은 [원칙 박스 → 2분할(좌 차트 / 우 종목 리스트) → 원칙·도해]
   ========================================================================== */
(function () {
  'use strict';
  if (window.NamseokTab && window.NamseokTab.version) return;

  var VERSION = '1.0.0';
  var DATA_URL = (function () {
    try { return new URL('data/namseok-latest.json', document.baseURI).toString(); }
    catch (e) { return 'data/namseok-latest.json'; }
  })();
  var LIVE_URL = '/api/stock-live';
  var CHART_URL = '/api/stock-chart';
  var LIVE_MS = 20000;
  var LS_FOLD = 'nam.tab.fold.v1';

  var COL = {
    ma5: '#22c55e',
    ma10: '#38bdf8',
    ma20: '#a78bfa',
    ma120: '#fb923c',
    stop: '#ef4444',
    stop5: '#b91c1c',
    buy: '#facc15',
    muted: '#94a3b8'
  };

  var S = {
    data: null, on: false, mounted: false,
    sel: null, prices: {}, extra: {},
    filter: 'all', fold: {}, liveAt: 0, lastLoad: 0,
    msg: '', loading: false, liveBusy: false, timer: null,
    chart: null, chartSeq: 0, chartCode: null
  };

  function $(id) { return document.getElementById(id); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : null; }
  function nf(v) { var n = num(v); return n === null ? '—' : Math.round(n).toLocaleString('ko-KR'); }
  function pct(v, d) {
    var n = num(v);
    if (n === null) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(d == null ? 2 : d) + '%';
  }
  function eok(v) {
    var n = num(v);
    if (n === null) return '—';
    if (Math.abs(n) >= 10000) return (n / 10000).toFixed(2) + '조';
    return Math.round(n).toLocaleString('ko-KR') + '억';
  }
  function eokOrDash(v) { var n = num(v); return (n === null || n <= 0) ? '—' : eok(n); }
  function upDown(v) { var n = num(v); return n === null ? '#94a3b8' : (n > 0 ? '#f43f5e' : (n < 0 ? '#38bdf8' : '#94a3b8')); }
  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* */ } }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hhmmss(ts) {
    try { return new Date(ts).toLocaleTimeString('ko-KR', { hour12: false }); } catch (e) { return ''; }
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function lastCompletedTradingDay() {
    var n = new Date(Date.now() + 9 * 3600 * 1000);
    var d = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
    var h = n.getUTCHours(), mi = n.getUTCMinutes();
    if (h < 15 || (h === 15 && mi < 30)) d.setUTCDate(d.getUTCDate() - 1);
    while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate());
  }

  /* ---------------------------------------------------------------- CSS */
  function injectCss() {
    if ($('namTabCss')) return;
    var st = document.createElement('style');
    st.id = 'namTabCss';
    st.textContent = [
      '#tabNamseok{padding-top:10px}',
      '#tabNamseok *{box-sizing:border-box}',
      /* 상단 원칙 박스 (brief: 원칙 요약은 맨 위) */
      '#tabNamseok .nam-rule{background:linear-gradient(135deg,rgba(22,101,52,0.30) 0%,rgba(15,23,42,0.96) 68%);',
      ' border:1px solid rgba(34,197,94,0.45);border-radius:12px;padding:10px 12px;margin-bottom:10px}',
      '#tabNamseok .nam-rule-h{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:13px;font-weight:900;color:#dcfce7}',
      '#tabNamseok .nam-rule-h .tag{font-size:10px;font-weight:800;color:#86efac}',
      '#tabNamseok .nam-rule-chips{display:flex;flex-wrap:wrap;gap:5px;margin-top:7px}',
      '#tabNamseok .nam-rule-chip{background:#0b1220;border:1px solid #1e293b;border-radius:6px;padding:3px 7px;',
      ' font-size:10.5px;font-weight:800;color:#e2e8f0;white-space:nowrap}',
      '#tabNamseok .nam-rule-chip b{color:#4ade80}',
      '#tabNamseok .nam-rule-chip.no b{color:#f87171}',
      /* 헤더 */
      '#tabNamseok .nam-hero{background:linear-gradient(135deg,rgba(6,78,59,0.35) 0%,rgba(15,23,42,0.96) 70%);',
      ' border:1px solid rgba(34,197,94,0.38);border-radius:12px;padding:11px 12px;margin-bottom:10px}',
      '#tabNamseok .nam-h1{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:14.5px;font-weight:900;color:#e0f2fe}',
      '#tabNamseok .nam-tag{font-size:10px;font-weight:700;color:#86efac}',
      '#tabNamseok .nam-sub{margin-top:4px;font-size:10.5px;color:#94a3b8;line-height:1.5}',
      '#tabNamseok .nam-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-top:8px}',
      '#tabNamseok .nam-kpi{background:#0b1220;border:1px solid #1e293b;border-radius:9px;padding:6px 8px;min-width:0}',
      '#tabNamseok .nam-kpi .l{font-size:9.5px;color:#94a3b8;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '#tabNamseok .nam-kpi .v{font-size:15px;font-weight:900;color:#e2e8f0;margin-top:1px;white-space:nowrap}',
      '#tabNamseok .nam-kpi .s{font-size:9px;color:#64748b;margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '#tabNamseok .nam-bar{display:flex;gap:7px;align-items:center;flex-wrap:wrap;margin-top:8px;font-size:10.5px;color:#cbd5e1}',
      '#tabNamseok .nam-btn{background:#0c2a1e;border:1px solid rgba(34,197,94,0.5);color:#86efac;border-radius:7px;',
      ' padding:4px 9px;font-size:11px;font-weight:800;cursor:pointer}',
      '#tabNamseok .nam-btn:active{transform:scale(.97)}',
      '#tabNamseok .nam-bar .stamp{margin-left:auto;font-size:9.5px;color:#64748b}',
      /* 조회 */
      '#tabNamseok .nam-search{background:#0b1120;border:1px solid rgba(34,197,94,0.30);border-radius:10px;padding:8px 9px;margin-bottom:10px}',
      '#tabNamseok .nam-search .row{display:flex;gap:6px;flex-wrap:wrap}',
      '#tabNamseok .nam-search input{flex:1;min-width:150px;background:#0f172a;color:#e2e8f0;border:1px solid rgba(148,163,184,0.4);',
      ' border-radius:7px;padding:7px 9px;font-size:12.5px;font-family:inherit}',
      '#tabNamseok .nam-search .st{font-size:10.5px;color:#94a3b8;margin-top:5px;line-height:1.45}',
      /* 2단 그리드 — 다른 전략 탭과 같은 규격 */
      '#tabNamseok .dashboard-grid{display:flex;flex-direction:column;gap:12px}',
      '#tabNamseok .dashboard-grid>.stocks-section{order:1}',
      '#tabNamseok .dashboard-grid>.chart-section{order:2}',
      '@media (min-width:1000px){#tabNamseok .dashboard-grid{display:grid;grid-template-columns:1.35fr 1fr;align-items:start}',
      ' #tabNamseok .dashboard-grid>.stocks-section{order:2}#tabNamseok .dashboard-grid>.chart-section{order:1}}',
      '#tabNamseok .chart-section{background:#0d1420;border:1px solid #223047;border-radius:12px;padding:12px;display:flex;flex-direction:column;min-width:0}',
      '#tabNamseok .stocks-section{background:#0d1420;border:1px solid #223047;border-radius:12px;padding:12px;min-width:0}',
      '#tabNamseok .chart-header{display:flex;justify-content:space-between;align-items:flex-start;gap:6px;flex-wrap:wrap;margin-bottom:7px}',
      '#tabNamseok .stock-info-main{display:flex;align-items:baseline;gap:7px;flex-wrap:wrap;min-width:0}',
      '#tabNamseok .stock-name-large{font-size:18px;font-weight:900;color:#fff}',
      '#tabNamseok .stock-code{font-size:11px;color:#94a3b8;font-weight:700}',
      '#tabNamseok .stock-price-box{font-size:15px;font-weight:900}',
      '#tabNamseok .price-up{color:#f43f5e}#tabNamseok .price-down{color:#38bdf8}#tabNamseok .price-flat{color:#94a3b8}',
      '#tabNamseok .badge-nam{font-size:10px;padding:2px 6px;border-radius:4px;font-weight:800;white-space:nowrap}',
      '#tabNamseok .badge-ma5{background:rgba(34,197,94,0.16);color:#4ade80;border:1px solid rgba(34,197,94,0.45)}',
      '#tabNamseok .badge-n{background:rgba(56,189,248,0.15);color:#7dd3fc;border:1px solid rgba(56,189,248,0.45)}',
      '#tabNamseok .badge-yyy{background:rgba(250,204,21,0.14);color:#facc15;border:1px solid rgba(250,204,21,0.42)}',
      '#tabNamseok .badge-wait{background:rgba(244,63,94,0.13);color:#fda4af;border:1px solid rgba(244,63,94,0.4)}',
      '#tabNamseok .badge-far{background:rgba(148,163,184,0.14);color:#cbd5e1;border:1px solid rgba(148,163,184,0.4)}',
      /* 상태칩 바 */
      '#tabNamseok .rn-status-bar{display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px}',
      '#tabNamseok .status-chip{background:#0b0f17;border:1px solid #1a2336;border-radius:6px;padding:3px 7px;font-size:10.5px;color:#94a3b8;font-weight:700;white-space:nowrap}',
      '#tabNamseok .status-chip span:last-child{font-weight:800;color:#f1f5f9}',
      '#tabNamseok .nam-why{font-size:10.5px;color:#cbd5e1;line-height:1.5;background:#0b0f17;border:1px solid #1a2336;border-radius:6px;padding:4px 7px;margin-top:2px;word-break:keep-all;overflow-wrap:anywhere}',
      '#tabNamseok .su-sec-h{display:flex;justify-content:space-between;align-items:baseline;gap:6px;flex-wrap:wrap;margin:2px 0 4px}',
      '#tabNamseok .su-sec-t{font-size:12px;font-weight:900;color:#e2e8f0}',
      '#tabNamseok .su-sec-s{font-size:10px;color:#94a3b8}',
      '#tabNamseok .su-chart-legend{display:flex;flex-wrap:wrap;gap:7px;font-size:9.5px;font-weight:700;margin-bottom:6px}',
      '#tabNamseok .su-chart-legend .dash{display:inline-block;width:11px;height:0;border-top:2px dashed currentColor;vertical-align:middle;margin-right:3px}',
      '#tabNamseok .nam-chart-host{width:100%;min-height:300px}',
      /* 목록 */
      '#tabNamseok .section-title{display:flex;justify-content:space-between;align-items:baseline;gap:6px;flex-wrap:wrap;font-size:13px;font-weight:900;color:#e2e8f0;margin-bottom:7px}',
      '#tabNamseok .cat-tabs{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px;border-bottom:1px solid #1f293d;padding-bottom:6px}',
      '#tabNamseok .cat-tab-btn{padding:5px 9px;font-size:11.5px;font-weight:800;border-radius:6px;border:1px solid transparent;background:transparent;color:#94a3b8;cursor:pointer;white-space:nowrap}',
      '#tabNamseok .cat-tab-btn.active{background:#1e293b;color:#4ade80;border-color:#22c55e}',
      '#tabNamseok .nam-note{font-size:10.5px;color:#94a3b8;line-height:1.5;margin-bottom:8px}',
      '#tabNamseok .stock-list-grid{display:grid;grid-template-columns:1fr;gap:8px}',
      '@media (min-width:560px){#tabNamseok .stock-list-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}',
      '#tabNamseok .stock-card{background:#0b0f17;border:1px solid #1a2336;border-radius:10px;padding:9px 10px;cursor:pointer;position:relative;transition:background .2s,border-color .2s}',
      '#tabNamseok .stock-card:hover{border-color:#22c55e;background:#131a29}',
      '#tabNamseok .stock-card.active{border-color:#22c55e;background:#162033;box-shadow:0 0 0 1px #22c55e}',
      '#tabNamseok .card-top{display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:3px;flex-wrap:wrap}',
      '#tabNamseok .card-name{font-weight:900;font-size:13.5px;color:#fff;display:flex;align-items:center;gap:5px;min-width:0}',
      '#tabNamseok .card-name .cd{font-size:10px;color:#64748b;font-weight:700}',
      '#tabNamseok .card-price-row{display:flex;justify-content:space-between;align-items:baseline;gap:6px;margin-bottom:5px;flex-wrap:wrap}',
      '#tabNamseok .card-price{font-size:14px;font-weight:900;color:#f1f5f9}',
      '#tabNamseok .card-chg{font-size:11.5px;font-weight:800;margin-left:4px}',
      '#tabNamseok .card-val{font-size:10.5px;color:#94a3b8;font-weight:700}',
      '#tabNamseok .card-tags{display:flex;flex-wrap:wrap;gap:3px;margin-bottom:4px}',
      '#tabNamseok .c-tag{font-size:9px;font-weight:800;border-radius:4px;padding:1px 5px;border:1px solid #334155;color:#cbd5e1;background:rgba(148,163,184,0.1)}',
      '#tabNamseok .c-tag.ma5{color:#4ade80;border-color:rgba(34,197,94,0.45);background:rgba(34,197,94,0.12)}',
      '#tabNamseok .c-tag.n{color:#7dd3fc;border-color:rgba(56,189,248,0.45);background:rgba(56,189,248,0.12)}',
      '#tabNamseok .c-tag.yyy{color:#facc15;border-color:rgba(250,204,21,0.42);background:rgba(250,204,21,0.1)}',
      '#tabNamseok .card-metrics{display:grid;grid-template-columns:1fr 1fr 1fr;gap:3px 6px;font-size:10.5px;padding-top:5px;border-top:1px dashed #1a2336}',
      '#tabNamseok .metric-row{display:flex;justify-content:space-between;gap:4px;min-width:0}',
      '#tabNamseok .metric-lbl{color:#94a3b8;white-space:nowrap}',
      '#tabNamseok .metric-val{font-weight:800;color:#e2e8f0;white-space:nowrap}',
      '#tabNamseok .card-guide{margin-top:5px;font-size:10px;line-height:1.5;color:#cbd5e1;background:rgba(34,197,94,0.06);border:1px dashed rgba(34,197,94,0.25);border-radius:6px;padding:4px 6px}',
      '#tabNamseok .card-guide b{color:#e2e8f0}',
      '#tabNamseok .nam-empty{background:rgba(30,41,59,0.6);border:1px dashed #475569;border-radius:10px;padding:13px 12px;font-size:11.5px;color:#cbd5e1;line-height:1.7}',
      '#tabNamseok .nam-empty b{color:#fde68a}',
      /* 원칙·도해 */
      '#tabNamseok .principles-box{background:#0d1420;border:1px solid #223047;border-radius:12px;padding:11px 12px;margin-top:12px}',
      '#tabNamseok .nam-fold-h{display:flex;justify-content:space-between;align-items:center;gap:8px;cursor:pointer;font-size:12px;font-weight:900;color:#86efac;padding:2px 0}',
      '#tabNamseok .nam-fold-h .hint{font-size:9.5px;color:#64748b;font-weight:700}',
      '#tabNamseok .nam-fold-b{margin-top:8px}',
      '#tabNamseok .nam-fold-b[hidden]{display:none}',
      '#tabNamseok .principles-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(168px,1fr));gap:7px}',
      '#tabNamseok .principle-item{background:#0b0f17;border:1px solid #1a2336;border-radius:8px;padding:7px 9px}',
      '#tabNamseok .principle-tag{font-size:11px;font-weight:900;color:#86efac;margin-bottom:3px}',
      '#tabNamseok .principle-desc{font-size:10.5px;color:#cbd5e1;line-height:1.55}',
      '#tabNamseok .highlight{color:#f8fafc;font-weight:800}',
      '#tabNamseok .nam-tier-table{width:100%;border-collapse:collapse;font-size:10.5px;margin-top:4px}',
      '#tabNamseok .nam-tier-table th,#tabNamseok .nam-tier-table td{border-bottom:1px dashed rgba(148,163,184,0.2);padding:4px 5px;text-align:left;color:#cbd5e1}',
      '#tabNamseok .nam-tier-table th{color:#94a3b8;font-weight:800;white-space:nowrap}',
      '@media (max-width:430px){#tabNamseok .nam-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}',
      ' #tabNamseok .card-metrics{grid-template-columns:1fr 1fr}}'
    ].join('\n');
    document.head.appendChild(st);
  }

  /* ------------------------------------------------------------- 데이터 */
  function loadUi() {
    try { S.fold = JSON.parse(lsGet(LS_FOLD, '{}') || '{}'); } catch (e) { S.fold = {}; }
  }
  function saveUi() { lsSet(LS_FOLD, JSON.stringify(S.fold || {})); }

  function fetchData() {
    if (!window.fetch) return Promise.resolve(null);
    S.loading = true;
    return fetch(DATA_URL + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        S.loading = false;
        if (!j || !Array.isArray(j.stocks)) {
          S.msg = '남석관 스캔 데이터를 받지 못했습니다 — 잠시 뒤 새로고침해 주세요.';
          return null;
        }
        S.data = j;
        S.lastLoad = Date.now();
        if (j.watch && j.watch.length) pollPrices(true);
        return j;
      })
      .catch(function () {
        S.loading = false;
        S.msg = '남석관 스캔 데이터를 받지 못했습니다(네트워크). 이전 값을 유지합니다.';
        return null;
      });
  }

  function pollPrices(force) {
    if (!S.data || !S.data.watch || !S.data.watch.length) return Promise.resolve(null);
    if (S.liveBusy) return Promise.resolve(null);
    S.liveBusy = true;
    var codes = S.data.watch.slice(0, 40).join(',');
    var url = LIVE_URL + '?codes=' + encodeURIComponent(codes) + (force ? '&fresh=1' : '');
    return fetch(url, { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        S.liveBusy = false;
        if (!j || !j.ok || !Array.isArray(j.stocks)) return null;
        j.stocks.forEach(function (s) { if (s && s.code) S.prices[s.code] = s; });
        S.liveAt = Date.now();
        renderLiveParts();
        return j;
      })
      .catch(function () { S.liveBusy = false; return null; });
  }

  function rows() {
    var out = [];
    if (!S.data) return out;
    var all = (S.data.stocks || []).slice();
    Object.keys(S.extra).forEach(function (k) { all.push(S.extra[k]); });
    all.forEach(function (r) {
      var live = S.prices[r.code];
      var price = live && isNum(live.price) ? live.price : r.price;
      var pctv = live && isNum(live.changePct) ? live.changePct : r.changePct;
      var value = live && isNum(live.valueTotal) ? Math.round(live.valueTotal / 1e8 * 10) / 10 : r.valueEok;
      var d5 = (isNum(price) && isNum(r.ma5) && r.ma5 > 0) ? (price / r.ma5 - 1) * 100 : r.distMa5;
      var d10 = (isNum(price) && isNum(r.ma10) && r.ma10 > 0) ? (price / r.ma10 - 1) * 100 : r.distMa10;
      var d20 = (isNum(price) && isNum(r.ma20) && r.ma20 > 0) ? (price / r.ma20 - 1) * 100 : r.distMa20;
      var d120 = (isNum(price) && isNum(r.ma120) && r.ma120 > 0) ? (price / r.ma120 - 1) * 100 : r.distMa120;
      var state = r.state;
      /* 실시간 가격이 5일선에서 +5% 넘게 벌어지면 '추격 금지(대기)'로만 내린다.
         5일선 ±2.5% 안이라고 새로 '눌림'으로 올리지 않는다 — 스캔의 '첫 터치' 판정을 덮지 않기 위해서다. */
      if (live && isNum(d5) && state === 'ma5' && d5 > 5) state = 'wait';
      out.push({
        code: r.code, name: r.name, market: r.market,
        price: price, changePct: pctv, valueEok: value,
        ma5: r.ma5, ma10: r.ma10, ma20: r.ma20,
        ma120: r.ma120, distMa120: d120, distMa120Scan: r.distMa120, break120: !!r.break120, near120: !!r.near120,
        distMa120Prev: r.distMa120Prev, ma120BandDays: r.ma120BandDays, ma120BandTotal: r.ma120BandTotal,
        volRatio: r.volRatio, volMaxEok: r.volMaxEok,
        distMa5: d5, distMa10: d10, distMa20: d20,
        entry: r.entry, entryLabel: r.entryLabel, stop3: r.stop3, stop5: r.stop5,
        explodeDate: r.explodeDate, explodePct: r.explodePct, explodeValueEok: r.explodeValueEok,
        explodeDays: r.explodeDays, boxRangePct: r.boxRangePct, firstBox: r.firstBox, secondTouch: r.secondTouch,
        patterns: r.patterns || [], patternLabels: r.patternLabels || [],
        theme: r.theme, reason: r.reason, basisDate: r.basisDate,
        state: state, scanState: r.state, live: !!live, extra: !!S.extra[r.code]
      });
    });
    return out;
  }

  function byCode(code) {
    var list = rows();
    for (var i = 0; i < list.length; i++) if (list[i].code === code) return list[i];
    return null;
  }

  function catOf(r) { return r.state; }
  function listOf(cat) { return rows().filter(function (r) { return catOf(r) === cat; }); }

  /* 손절·타점 계획 — 손절은 '타점(5일선/10일선) −3% / −5%' */
  function planOf(code) {
    var r = typeof code === 'object' ? code : byCode(code);
    if (!r) return null;
    var entry = num(r.entry) || num(r.ma5);
    if (!entry) return null;
    return {
      code: r.code, name: r.name, price: r.price, changePct: r.changePct, valueEok: r.valueEok,
      ma5: r.ma5, ma10: r.ma10, ma20: r.ma20, ma120: r.ma120,
      distMa5: r.distMa5, distMa10: r.distMa10, distMa20: r.distMa20, distMa120: r.distMa120,
      entry: entry, entryLabel: r.entryLabel || '5일선',
      stop3: num(r.stop3) || Math.round(entry * 0.97),
      stop5: num(r.stop5) || Math.round(entry * 0.95),
      state: r.state, basisDate: r.basisDate
    };
  }

  /* ------------------------------------------------------------- HTML */
  function ruleChips() {
    return [
      '<span class="nam-rule-chip">📈 <b>120일선</b> 부근·돌파</span>',
      '<span class="nam-rule-chip">💥 <b>3~6개월</b> 대비 최대 거래량</span>',
      '<span class="nam-rule-chip no">🚫 <b>추격 매수 금지</b></span>',
      '<span class="nam-rule-chip">✅ <b>5일선</b> 1차 눌림</span>',
      '<span class="nam-rule-chip">✅ <b>N형</b> +20%↑ 후 <b>3~7일</b> 조정 · 5·10일선 지지</span>',
      '<span class="nam-rule-chip no">🚫 <b>오후장</b> 매수 금지</span>',
      '<span class="nam-rule-chip">💰 시초 <b>갭상승 50%</b> 익절</span>',
      '<span class="nam-rule-chip no">⏱ 3~4일 지지부진 <b>타임컷</b></span>',
      '<span class="nam-rule-chip no">✂️ <b>10일선 이탈</b> / <b>−3~5%</b> 손절</span>'
    ].join('');
  }

  function shellHtml() {
    return [
      '<div class="nam-rule">',
      '  <div class="nam-rule-h"><span>🎯 남석관 원칙 — 직장인 자동매수는 이 9줄만 지킨다</span>',
      '    <span class="tag">남석관 매매법 요약표(120일선·3~6개월 최대 거래량·N형 3~7일) 반영</span></div>',
      '  <div class="nam-rule-chips">' + ruleChips() + '</div>',
      '</div>',
      '<div class="nam-hero">',
      '  <div class="nam-h1"><span>🎯 남석관 (5일선 · N형) 전략</span>',
      '    <span class="nam-tag">120일선 부근·돌파 + 3~6개월 최대 거래량 + 첫 장대양봉 → 5일선/10일선 1차 눌림</span></div>',
      '  <div class="nam-sub" id="namBasisLine">기준일 스캔 대기 — scripts/scan_namseok.py 가 실측 일봉으로 갱신합니다.</div>',
      '  <div class="nam-kpis">',
      '    <div class="nam-kpi"><div class="l">후보</div><div class="v" id="namKpiTotal">—</div><div class="s" id="namKpiTotalS">전 종목 스캔</div></div>',
      '    <div class="nam-kpi"><div class="l">5일선 1차 눌림</div><div class="v" id="namKpiMa5" style="color:#4ade80">—</div><div class="s">핵심 타점</div></div>',
      '    <div class="nam-kpi"><div class="l">N형·양음양</div><div class="v" id="namKpiN" style="color:#7dd3fc">—</div><div class="s">5·10일선 지지</div></div>',
      '    <div class="nam-kpi"><div class="l">눌림 대기</div><div class="v" id="namKpiWait" style="color:#fda4af">—</div><div class="s">추격 금지</div></div>',
      '  </div>',
      '  <div class="nam-bar"><span id="namLiveStat">⚡ 실시간 연결 대기</span>',
      '    <button type="button" class="nam-btn" id="namRefreshBtn">🔄 새로고침</button>',
      '    <span class="stamp" id="namStamp">—</span></div>',
      '</div>',
      '<div class="nam-search">',
      '  <div class="row"><input type="text" id="namQuery" placeholder="종목명 또는 6자리 코드 (예: 대한전선 / 001440)" autocomplete="off" enterkeyhint="search">',
      '  <button type="button" class="nam-btn" id="namQueryBtn" style="padding:7px 12px">🔍 조회</button></div>',
      '  <div class="st" id="namQuerySt">목록 밖 종목도 조회하면 실측 일봉으로 5·10·20일선과 장대양봉·눌림 상태를 계산해 차트에 올립니다.</div>',
      '</div>',
      '<div class="dashboard-grid">',
      '  <div class="chart-section">',
      '    <div class="chart-header"><div class="stock-info-main">',
      '      <span class="stock-name-large" id="namSelName">—</span><span class="stock-code" id="namSelCode">—</span>',
      '      <span class="stock-price-box" id="namSelPrice">—</span></div>',
      '      <div id="namSelBadge"></div></div>',
      '    <div class="rn-status-bar" id="namStatusBar"></div>',
      '    <div class="su-sec-h"><span class="su-sec-t">📈 선택 종목 실전 차트</span>',
      '      <span class="su-sec-s">카드를 누르면 이 차트가 그 종목으로 바뀌고, 한 번 더 누르면 확대 모달이 열립니다</span></div>',
      '    <div class="su-chart-legend">',
      '      <span class="it" style="color:' + COL.ma5 + '">■ 5일선(1차 타점)</span>',
      '      <span class="it" style="color:' + COL.ma10 + '">■ 10일선(N형 지지)</span>',
      '      <span class="it" style="color:' + COL.ma20 + '">■ 20일선</span>',
      '      <span class="it" style="color:' + COL.ma120 + '"><span class="dash"></span>120일선</span>',
      '      <span class="it" style="color:' + COL.buy + '"><span class="dash"></span>매수 타점</span>',
      '      <span class="it" style="color:' + COL.stop + '"><span class="dash"></span>손절 −3%</span>',
      '      <span class="it" style="color:' + COL.stop5 + '"><span class="dash"></span>손절 −5%</span>',
      '    </div>',
      '    <div class="chart-wrapper nam-chart-host" id="namChartHost"></div>',
      '    <div id="namChartMsg" style="font-size:10px;color:#94a3b8;line-height:1.5;margin-top:4px">종목을 선택하면 일봉 500봉을 받아 차트를 그립니다.</div>',
      '  </div>',
      '  <div class="stocks-section">',
      '    <div class="section-title"><span>📋 남석관 포착 종목</span><span id="namListCount" style="font-size:11px;color:#86efac">—</span></div>',
      '    <div class="cat-tabs" id="namCatTabs">',
      '      <button type="button" class="cat-tab-btn active" data-f="all">전체</button>',
      '      <button type="button" class="cat-tab-btn" data-f="ma5">🟢 5일선 눌림</button>',
      '      <button type="button" class="cat-tab-btn" data-f="n">🔵 N형</button>',
      '      <button type="button" class="cat-tab-btn" data-f="yyy">🟡 양음양</button>',
      '      <button type="button" class="cat-tab-btn" data-f="wait">👀 눌림 대기</button>',
      '      <button type="button" class="cat-tab-btn" data-f="far">⚪ 미충족</button>',
      '    </div>',
      '    <div class="nam-note" id="namListNote">120일선 부근·돌파 · 3~6개월 최대 거래량 · 첫 장대양봉(+15%↑·300억↑) · 고점주 제외 · 5일선 ±2.5% / 5·10일선 지지</div>',
      '    <div class="nam-empty" id="namEmpty" hidden></div>',
      '    <div class="stock-list-grid" id="namListGrid"></div>',
      '  </div>',
      '</div>',
      '<div class="principles-box">',
      '  <div class="nam-fold-h" data-namfold="rule"><span>📋 남석관 실전 원칙 · 120일선·최대거래량·N형(3~7일) · 3타점 · 청산 · 이 화면의 한계</span><span class="hint">기본 접힘 · 눌러서 펼치기</span></div>',
      '  <div class="nam-fold-b" id="namRuleBody" hidden>',
      '    <div class="principles-grid">',
      '      <div class="principle-item"><div class="principle-tag">1️⃣ 종목 선별 ① 120일선 부근·돌파</div><div class="principle-desc">주가가 <span class="highlight">120일선 부근에서 횡보하다 120일선을 돌파</span>하는 자리만. 장대양봉 당일 종가가 120일선을 상향 돌파했거나 당일·직전 20일 종가가 120일선 ±15% 안에 있어야 합니다(상장 120일 미만은 제외).</div></div>',
      '      <div class="principle-item"><div class="principle-tag">2️⃣ 선별 ② 3~6개월 대비 최대 거래량</div><div class="principle-desc">장대양봉 당일 거래량이 <span class="highlight">직전 60~120거래일 중 최대</span>여야 합니다. 그 구간 고점 거래량을 넘는 물량이 붙어야 진짜 수급입니다.</div></div>',
      '      <div class="principle-item"><div class="principle-tag">3️⃣ 선별 ③ 횡보 후 첫 장대양봉</div><div class="principle-desc">이미 2~3번 시세 낸 고점주 제외 · <span class="highlight">긴 횡보 뒤 첫 급등(+15~30%·대금 300억↑)</span>만. 직전 60일 +12% 급등 2회 이상은 자동 제외합니다.</div></div>',
      '      <div class="principle-item"><div class="principle-tag">4️⃣ 선별 ④ 테마 단체 상승</div><div class="principle-desc">단독 급등이 아니라 <span class="highlight">같은 섹터가 여럿 같이 뜬</span> 시장 중심주만. 카드의 <b>테마 동반 N종목↑</b>가 그 표시입니다.</div></div>',
      '      <div class="principle-item"><div class="principle-tag">5️⃣ 타점 ① 5일선 첫 터치 (핵심)</div><div class="principle-desc">첫 장대양봉 뒤 <span class="highlight">3~5일 내 5일선에 처음 닿을 때</span>만 진입. 1차 눌림만, 오후장 매수 금지 — 직장인은 전날 밤 5일선 가격에 자동매수.</div></div>',
      '      <div class="principle-item"><div class="principle-tag">6️⃣ 타점 ② N형 (3~7거래일)</div><div class="principle-desc"><span class="highlight">장기 횡보 중 +20% 이상 상승</span>이 나온 뒤 <span class="highlight">3~7거래일 하락하며 이격을 줄이고 5일선 또는 10일선에서 지지</span>할 때 매수. 10일선을 이탈하면 N형이 아닙니다.</div></div>',
      '      <div class="principle-item"><div class="principle-tag">7️⃣ 타점 ③ 양음양</div><div class="principle-desc">5·10일선 위에서 <span class="highlight">양봉 → 음봉(매수) → 양봉(매도)</span> 흐름.</div></div>',
      '      <div class="principle-item"><div class="principle-tag">8️⃣ 청산 · 익절</div><div class="principle-desc">다음날 <span class="highlight">갭상승 시 시초가 50% 익절</span> · 이격이 크게 벌어지면 전량 매도.</div></div>',
      '      <div class="principle-item"><div class="principle-tag">9️⃣ 청산 · 손절·타임컷</div><div class="principle-desc">5일선 위에서 <span class="highlight">3~4일 지지부진하면 타임컷</span> · 이탈 기준은 <span class="highlight">10일선 이탈 또는 −3~−5%</span>.</div></div>',
      '    </div>',
      '    <table class="nam-tier-table" id="namTierTable"></table>',
      '    <div style="font-size:10px;color:#94a3b8;line-height:1.6;margin-top:7px">',
      '      <b style="color:#fbbf24">한계(정직하게)</b>: 후보·패턴은 <b>직전 확정 일봉</b>으로 계산하고(장중에는 오늘 봉 제외), 현재가·등락률·거래대금만 20초 실시간입니다. ',
      '      120일선·최대 거래량은 장대양봉 당일 기준이며, 비교 구간(60~120거래일)·120봉이 모자란 종목은 후보에서 뺍니다. ',
      '      손절 −3%/−5%는 <b>매수 타점(5·10일선) 기준</b>입니다. 조건에 맞는 종목이 없으면 <b>없다고 표시</b>하며 가짜 종목을 만들지 않습니다. ',
      '      테마 동반 상승은 네이버 테마 구성종목의 급등일 등락률로만 판정합니다.',
      '    </div>',
      '  </div>',
      '</div>'
    ].join('\n');
  }

  function ensureShell() {
    var root = $('tabNamseok');
    if (!root) return false;
    injectCss();
    if (!S.mounted || !$('namListGrid')) {
      root.innerHTML = shellHtml();
      S.mounted = true;
      bindEvents(root);
    }
    return true;
  }

  function bindEvents(root) {
    var btn = $('namRefreshBtn');
    if (btn) btn.addEventListener('click', function () { refresh(true); });
    var tabs = $('namCatTabs');
    if (tabs) tabs.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-f]');
      if (!b) return;
      S.filter = b.getAttribute('data-f');
      Array.prototype.forEach.call(tabs.querySelectorAll('button[data-f]'), function (x) {
        x.classList.toggle('active', x === b);
      });
      renderList();
    });
    var qBtn = $('namQueryBtn');
    var qIn = $('namQuery');
    if (qBtn) qBtn.addEventListener('click', search);
    if (qIn) qIn.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); search(); }
    });
    root.addEventListener('click', function (e) {
      var fh = e.target.closest('[data-namfold]');
      if (fh) {
        S.fold.rule = !S.fold.rule;
        saveUi();
        applyFold();
        return;
      }
      var card = e.target.closest('.stock-card[data-code]');
      if (!card) return;
      if (e.target.closest('button, a, input, .sp-tools, .sp-pin')) return;
      var code = card.getAttribute('data-code');
      select(code, false);
      /* 카드 1탭 = 확대 모달 (capture 단계의 StratDetail 이 먼저 열었으면 다시 열지 않는다) */
      try {
        if (window.StratDetail && typeof window.StratDetail.open === 'function') {
          var st = window.StratDetail.state ? window.StratDetail.state() : null;
          if (!(st && st.open && st.code === code)) window.StratDetail.open('nam', code);
        }
      } catch (e2) { /* 모달이 없어도 탭 차트는 바뀐다 */ }
    });
  }

  function applyFold() {
    var body = $('namRuleBody');
    if (!body) return;
    body.hidden = !S.fold.rule;
    var h = document.querySelector('#tabNamseok [data-namfold="rule"] .hint');
    if (h) h.textContent = S.fold.rule ? '눌러서 접기' : '기본 접힘 · 눌러서 펼치기';
  }

  /* ------------------------------------------------------------- 렌더 */
  function renderAll() {
    renderHead();
    renderStatus();
    renderList();
    renderRule();
    renderChart();
    applyFold();
  }

  function renderHead() {
    var d = S.data;
    if (!d) {
      var b0 = $('namBasisLine');
      if (b0) b0.textContent = '기준일 스캔 대기 — 데이터를 불러오는 중입니다.';
      return;
    }
    var basis = $('namBasisLine');
    if (basis) {
      var u = d.universe || {};
      var stale = '';
      try {
        var bd = String(d.basisDate || '');
        var lastDone = lastCompletedTradingDay();
        if (bd.length === 8 && bd < lastDone) {
          stale = ' · ⚠️ 기준일이 마지막 거래일(' + lastDone + ')보다 이전입니다 — 스캔 갱신을 확인하세요';
        }
      } catch (e) { /* */ }
      basis.innerHTML = '기준일 <b style="color:#e2e8f0">' + esc(d.basisLabel || d.basisDate || '—') + '</b> · ' +
        '실측 일봉 ' + nf(u.scanned) + '종목 스캔 · 스캔 ' + esc(d.generatedAtLabel || d.generatedAt || '—') + esc(stale);
    }
    var c = d.counts || {};
    var t = $('namKpiTotal'); if (t) t.textContent = String(c.total || 0);
    var ts = $('namKpiTotalS'); if (ts) ts.textContent = '전 종목 ' + nf((d.universe || {}).scanned) + ' 스캔';
    var m5 = $('namKpiMa5');
    if (m5) m5.textContent = String(listOf('ma5').length);
    var nn = $('namKpiN');
    if (nn) nn.textContent = String(listOf('n').length + listOf('yyy').length);
    var wt = $('namKpiWait');
    if (wt) wt.textContent = String(listOf('wait').length);
    var stamp = $('namStamp');
    if (stamp) stamp.textContent = (d.generatedAtLabel || '') + ' 기준';
    var live = $('namLiveStat');
    if (live) {
      live.textContent = S.liveAt
        ? ('⚡ 실시간 ' + hhmmss(S.liveAt) + ' · 감시 ' + ((d.watch || []).length) + '종목 · 20초')
        : (S.loading ? '⏳ 데이터 불러오는 중…' : '⚡ 실시간 연결 대기');
    }
    var qst = $('namQuerySt');
    if (qst && S.msg) qst.textContent = S.msg;
  }

  function stateBadge(st) {
    if (st === 'ma5') return '<span class="badge-nam badge-ma5">🟢 5일선 1차 눌림</span>';
    if (st === 'n') return '<span class="badge-nam badge-n">🔵 N형(5·10일선 지지)</span>';
    if (st === 'yyy') return '<span class="badge-nam badge-yyy">🟡 양음양</span>';
    if (st === 'wait') return '<span class="badge-nam badge-wait">⏸ 눌림 대기 · 추격 금지</span>';
    return '<span class="badge-nam badge-far">⚪ 눌림 미충족</span>';
  }

  function statusChip(label, value, color, bg) {
    return '<div class="status-chip"' + (bg ? ' style="background:' + bg + ';border-color:' + (color || '#334155') + '"' : '') + '>' +
      '<span>' + esc(label) + '</span> <span style="color:' + (color || '#f1f5f9') + '">' + value + '</span></div>';
  }

  function renderStatus() {
    var bar = $('namStatusBar');
    if (!bar) return;
    var p = S.sel ? planOf(codeOfSel()) : null;
    if (!p) {
      bar.innerHTML = statusChip('5일선', '—', COL.ma5) + statusChip('10일선', '—', COL.ma10) +
        statusChip('매수 타점', '종목을 선택하세요', '#94a3b8');
      return;
    }
    var r = byCode(S.sel) || {};
    var d120Txt = pct(p.distMa120);
    var nameEl = $('namSelName'), codeEl = $('namSelCode'), priceEl = $('namSelPrice'), badgeEl = $('namSelBadge');
    if (nameEl) nameEl.textContent = p.name;
    if (codeEl) codeEl.textContent = p.code;
    if (priceEl) {
      var cls = num(p.changePct) > 0 ? 'price-up' : (num(p.changePct) < 0 ? 'price-down' : 'price-flat');
      priceEl.className = 'stock-price-box ' + cls;
      priceEl.textContent = nf(p.price) + '원 (' + pct(p.changePct) + ')';
    }
    if (badgeEl) badgeEl.innerHTML = stateBadge(r.state || p.state);
    bar.innerHTML = [
      statusChip('5일선', nf(p.ma5) + '원', COL.ma5, 'rgba(34,197,94,0.10)'),
      statusChip('10일선', nf(p.ma10) + '원', COL.ma10),
      statusChip('20일선', nf(p.ma20) + '원', COL.ma20),
      statusChip('120일선', nf(p.ma120) + '원', COL.ma120),
      statusChip('현재가 vs 120일선', d120Txt, num(p.distMa120) >= 0 ? '#4ade80' : '#cbd5e1'),
      statusChip('5일선 대비', pct(p.distMa5), num(p.distMa5) <= 2.5 && num(p.distMa5) >= -2.5 ? '#4ade80' : '#cbd5e1'),
      statusChip('매수 타점(' + esc(p.entryLabel) + ')', nf(p.entry) + '원', COL.buy, 'rgba(250,204,21,0.10)'),
      statusChip('손절 −3%', nf(p.stop3) + '원', COL.stop),
      statusChip('손절 −5%', nf(p.stop5) + '원', COL.stop5),
      statusChip('당일 대금', eokOrDash(p.valueEok), '#6ee7b7', 'rgba(16,185,129,0.10)')
    ].join('') + (r.reason ? ('<div class="nam-why">📌 근거 — ' + esc(r.reason) + '</div>') : '');
  }

  function codeOfSel() { return S.sel; }

  function cardHtml(r) {
    var p = planOf(r);
    var tags = (r.patterns || []).map(function (k) {
      var label = k === 'ma5' ? '5일선 1차 눌림' : (k === 'n' ? 'N형' : '양음양');
      return '<span class="c-tag ' + k + '">' + label + '</span>';
    });
    if (r.theme && r.theme.up >= 2) {
      tags.push('<span class="c-tag" title="장대양봉 당일 같은 테마에서 +5% 이상">🧩 ' + esc(r.theme.name) + ' 동반 ' + r.theme.up + '↑</span>');
    }
    if (r.firstBox) tags.push('<span class="c-tag">📦 횡보 후 첫 분출</span>');
    if (r.break120) tags.push('<span class="c-tag" title="장대양봉 당일 120일선을 상향 돌파">📈 120일선 돌파</span>');
    else if (r.near120) tags.push('<span class="c-tag" title="' + esc('장대양봉 직전 120일선 ' + pct(r.distMa120Prev) + (num(r.ma120BandTotal) ? ' · 직전 ' + r.ma120BandTotal + '일 중 ' + r.ma120BandDays + '일이 ±15% 안' : '')) + '">📈 120일선 부근 횡보</span>');
    if (num(r.volRatio) !== null) tags.push('<span class="c-tag" title="직전 60~120거래일 최대 거래량 대비 배수">💥 3~6개월 최대 거래량 ×' + Number(r.volRatio).toFixed(1) + '</span>');
    if (r.secondTouch) tags.push('<span class="c-tag" title="첫 장대양봉 뒤 이미 5일선에 한 번 닿았던 종목 — 원칙상 1차 눌림만 매수">🔁 5일선 재접근(원칙 제외)</span>');
    if (r.state === 'ma5' && num(r.distMa5) !== null && Math.abs(num(r.distMa5)) > 2.5) {
      tags.push('<span class="c-tag" title="장중 저가가 5일선에 닿은 뒤 종가/현재가가 위로 올라온 상태">🕯 장중 5일선 터치 후 반등</span>');
    }
    if (!tags.length && r.state === 'wait') tags.push('<span class="c-tag">⏸ 눌림 대기</span>');
    var d5c = num(r.distMa5);
    return [
      '<div class="stock-card" data-code="' + esc(r.code) + '" data-name="' + esc(r.name) + '">',
      '  <div class="card-top"><div class="card-name">' + esc(r.name) + ' <span class="cd">' + esc(r.code) + '</span>' +
        (r.extra ? ' <span class="cd" style="color:#a78bfa">조회</span>' : '') + '</div>' + stateBadge(r.state) + '</div>',
      '  <div class="card-price-row"><div><span class="card-price">' + nf(r.price) + '원</span>' +
        '<span class="card-chg" style="color:' + upDown(r.changePct) + '">' + pct(r.changePct) + '</span></div>' +
        '<div class="card-val">대금 ' + eokOrDash(r.valueEok) + '</div></div>',
      '  <div class="card-tags">' + tags.join('') + '</div>',
      '  <div class="card-metrics">',
      '    <div class="metric-row"><span class="metric-lbl">5일선</span><span class="metric-val" style="color:' + COL.ma5 + '">' + nf(r.ma5) + '</span></div>',
      '    <div class="metric-row"><span class="metric-lbl">10일선</span><span class="metric-val" style="color:' + COL.ma10 + '">' + nf(r.ma10) + '</span></div>',
      '    <div class="metric-row"><span class="metric-lbl">5일선 대비</span><span class="metric-val" style="color:' + (d5c == null ? '#94a3b8' : (Math.abs(d5c) <= 2.5 ? '#4ade80' : (d5c > 0 ? '#f87171' : '#7dd3fc'))) + '">' + pct(d5c) + '</span></div>',
      '    <div class="metric-row"><span class="metric-lbl">120일선</span><span class="metric-val" style="color:' + COL.ma120 + '">' + nf(r.ma120) + '</span></div>',
      '  </div>',
      p ? ('  <div class="card-guide">손절 <b style="color:' + COL.stop + '">' + nf(p.stop3) + '(−3%)</b> · <b style="color:' + COL.stop5 + '">' + nf(p.stop5) + '(−5%)</b>' +
        (r.explodeDays === 0 ? '<br>오늘 장대양봉 — <b>추격 금지</b>, 5일선 눌림을 기다립니다' : '') + '</div>') : '',
      '  <div style="margin-top:4px;font-size:9px;color:#64748b">' +
        (r.explodeDate ? '장대양봉 ' + esc(String(r.explodeDate).slice(4, 6)) + '/' + esc(String(r.explodeDate).slice(6, 8)) + ' +' + nf(r.explodePct) + '% · ' + nf(r.explodeValueEok) + '억 · ' + (r.explodeDays === 0 ? '당일' : r.explodeDays + '일 전') : '') +
        (r.live ? ' · 실시간 현재가' : '') + '</div>',
      '</div>'
    ].join('');
  }

  function renderList() {
    var grid = $('namListGrid');
    if (!grid) return;
    var note = $('namListNote');
    var count = $('namListCount');
    var empty = $('namEmpty');
    if (!S.data) {
      grid.innerHTML = '';
      if (empty) { empty.hidden = false; empty.innerHTML = '⏳ 남석관 스캔 데이터를 불러오는 중입니다…'; }
      return;
    }
    var list = rows();
    var show = S.filter === 'all'
      ? list.filter(function (r) { return r.state === 'ma5' || r.state === 'n' || r.state === 'yyy' || r.state === 'wait' || r.state === 'far'; })
      : list.filter(function (r) { return r.state === S.filter; });
    var selRow = S.sel ? byCode(S.sel) : null;
    if (selRow && selRow.extra && !show.some(function (x) { return x.code === selRow.code; })) {
      show = [selRow].concat(show);
    }

    if (count) {
      count.textContent = '5일선 ' + listOf('ma5').length + ' · N형 ' + listOf('n').length +
        ' · 양음양 ' + listOf('yyy').length + ' · 대기 ' + listOf('wait').length + ' · 미충족 ' + listOf('far').length;
    }
    if (note) {
      note.innerHTML = '120일선 부근·돌파 · <b style="color:#e2e8f0">3~6개월 대비 최대 거래량</b> · 첫 장대양봉(+15%↑·300억↑) · 고점주 제외 · ' +
        '5일선 <b style="color:#4ade80">±2.5%</b> / N형 <b style="color:#7dd3fc">5·10일선 지지</b> · 손절은 <b style="color:#f87171">타점 −3~5%</b>';
    }
    grid.innerHTML = show.map(cardHtml).join('');

    if (empty) {
      if (!show.length) {
        empty.hidden = false;
        empty.innerHTML = S.filter === 'all'
          ? ('✅ <b>오늘 조건 충족 종목이 없습니다</b> — 기준일 ' + esc((S.data || {}).basisLabel || '') +
             ' 확정 일봉 기준으로 5일선 1차 눌림/N형/양음양에 해당하는 종목이 없습니다. ' +
             '가짜 후보를 만들지 않고 <b>없다고 그대로 표시</b>합니다.')
          : ('이 조건에 맞는 종목이 없습니다 — 다른 분류를 눌러 보세요.');
      } else { empty.hidden = true; empty.innerHTML = ''; }
    }
    if (S.sel) {
      Array.prototype.forEach.call(grid.querySelectorAll('.stock-card'), function (el) {
        el.classList.toggle('active', el.getAttribute('data-code') === S.sel);
      });
    }
    try { if (window.StrategyPins && window.StrategyPins.annotateTab) window.StrategyPins.annotateTab('nam'); } catch (e) { /* */ }
  }

  function renderLiveParts() {
    renderHead();
    renderStatus();
    if (S.filter === 'all' || S.filter === 'ma5' || S.filter === 'wait' || S.filter === 'n' || S.filter === 'yyy') renderList();
  }

  function renderRule() {
    var tbl = $('namTierTable');
    if (!tbl) return;
    var p = S.sel ? planOf(codeOfSel()) : null;
    var head = '<tr><th>단계</th><th>가격</th><th>기준</th></tr>';
    if (!p) {
      tbl.innerHTML = head + '<tr><td colspan="3" style="color:#94a3b8">종목을 선택하면 이 종목의 타점·손절 가격표가 나옵니다.</td></tr>';
      return;
    }
    tbl.innerHTML = head +
      '<tr><td>매수 타점</td><td style="color:' + COL.buy + ';font-weight:800">' + nf(p.entry) + '</td><td>' + esc(p.entryLabel) + ' (1차 눌림만)</td></tr>' +
      '<tr><td>5일선</td><td style="color:' + COL.ma5 + ';font-weight:800">' + nf(p.ma5) + '</td><td>1차 눌림 기준선</td></tr>' +
      '<tr><td>10일선</td><td style="color:' + COL.ma10 + ';font-weight:800">' + nf(p.ma10) + '</td><td>N형 지지 · 이탈 시 손절</td></tr>' +
      '<tr><td>손절 −3%</td><td style="color:' + COL.stop + ';font-weight:800">' + nf(p.stop3) + '</td><td>타점 대비 −3%</td></tr>' +
      '<tr><td>손절 −5%</td><td style="color:' + COL.stop5 + ';font-weight:800">' + nf(p.stop5) + '</td><td>타점 대비 −5%</td></tr>' +
      '<tr><td>익절</td><td style="color:#c4b5fd;font-weight:800">시초 갭상승 50%</td><td>이격 크면 전량</td></tr>' +
      '<tr><td>타임컷</td><td style="color:#fda4af;font-weight:800">3~4일</td><td>5일선 위 지지부진 시</td></tr>';
  }

  /* ------------------------------------------------------------- 차트 */
  function chartLevels() {
    var p = S.sel ? planOf(codeOfSel()) : null;
    if (!p) return [];
    var out = [];
    function add(v, label, short, color, opt) {
      if (!isNum(v) || v <= 0) return;
      var o = { v: v, label: label, short: short, color: color };
      if (opt) { if (opt.dash) o.dash = opt.dash; if (opt.line === false) o.line = false; if (opt.alpha != null) o.alpha = opt.alpha; }
      out.push(o);
    }
    add(p.ma5, '5일선 (1차 타점)', 'MA5', COL.ma5, { line: false });
    add(p.ma10, '10일선 (N형 지지)', 'MA10', COL.ma10, { line: false });
    add(p.ma20, '20일선', 'MA20', COL.ma20, { line: false, alpha: 0.85 });
    add(p.ma120, '120일선 (부근·돌파 기준)', 'MA120', COL.ma120, { dash: [7, 4], alpha: 0.9 });
    /* 타점이 5일선/10일선과 같은 값이면 같은 자리에 선을 겹쳐 그리지 않는다 */
    if (p.entry !== p.ma5 && p.entry !== p.ma10) add(p.entry, '매수 타점(' + p.entryLabel + ')', '타점', COL.buy, { dash: [5, 3] });
    add(p.stop3, '손절 −3%', '−3%', COL.stop, { dash: [3, 2] });
    add(p.stop5, '손절 −5%', '−5%', COL.stop5, { dash: [2, 2], alpha: 0.85 });
    return out;
  }

  function renderChart(force) {
    var host = $('namChartHost');
    if (!host) return;
    var msg = $('namChartMsg');
    if (!window.UCX || typeof window.UCX.mount !== 'function') {
      host.innerHTML = '<div style="font-size:11px;color:#fbbf24;padding:10px 2px">차트 엔진(UCX)을 불러오지 못했습니다 — 페이지를 새로고침해 주세요.</div>';
      return;
    }
    var code = S.sel;
    if (!code) {
      host.innerHTML = '<div style="font-size:11.5px;color:#94a3b8;padding:16px 4px;line-height:1.7">' +
        '종목 카드를 누르면 5·10·20일선과 매수 타점·손절선이 표시된 확대 차트가 열립니다.</div>';
      if (msg) msg.textContent = '종목을 선택하면 일봉 500봉을 받아 차트를 그립니다.';
      S.chart = null;
      S.chartCode = null;
      return;
    }
    if (!S.chart || S.chartCode !== code || force) {
      host.innerHTML = '';
      S.chart = window.UCX.mount(host, {
        id: 'namtab',
        title: '📊 실시간 캔들 & 남석관 타점',
        sub: '(5·10·20일선 · 5일선 눌림 · 손절 −3/−5%)',
        height: 320,
        def: 120,
        mas: [5, 10, 20],
        fibSide: 'left',
        hideHandles: true,
        levels: function () { return chartLevels(); },
        key: function () { return code; },
        getCandles: function () { return []; }
      });
      S.chartCode = code;
      S.chartSeq += 1;
      var my = S.chartSeq;
      if (msg) msg.textContent = '일봉 불러오는 중… (실측 /api/stock-chart)';
      if (window.UCX.fetchDaily) {
        window.UCX.fetchDaily(code, 500).then(function (arr) {
          if (my !== S.chartSeq || !S.chart || S.sel !== code) return;
          if (!arr || !arr.length) {
            if (msg) msg.textContent = '일봉을 불러오지 못했습니다 — 종목을 다시 누르거나 잠시 뒤 새로고침해 주세요(위 수치 기준).';
            return;
          }
          try {
            S.chart.setData(arr);
            S.chart.setPeriod(120);
            if (msg) msg.textContent = '일봉 ' + arr.length + '봉 · 마지막 봉 ' + (arr[arr.length - 1].d || '') + ' · 실선 = 5·10·20일선 / 점선 = 타점·손절';
          } catch (e) { /* 내장 봉 유지 */ }
        });
      }
    } else {
      try { S.chart.setLevels(function () { return chartLevels(); }); } catch (e) { /* */ }
    }
  }

  /* ------------------------------------------------------------- 선택 */
  function select(code, openModal) {
    if (!code) return false;
    S.sel = String(code);
    var r = byCode(S.sel);
    if (r) S.sel = r.code;
    S.chartSeq += 1;
    renderStatus();
    renderChart(true);
    renderRule();
    renderList();
    if (openModal) {
      try {
        if (window.StratDetail && typeof window.StratDetail.open === 'function') window.StratDetail.open('nam', S.sel);
      } catch (e) { /* 모달 실패해도 탭 차트는 보인다 */ }
    }
    return true;
  }

  /* 종목 조회 — 목록 밖이면 실측 일봉으로 5·10·20일선·장대양봉을 계산해 임시 행으로 추가 */
  function search() {
    var q = $('namQuery');
    var st = $('namQuerySt');
    var v = q ? String(q.value || '').trim() : '';
    if (!v) { if (st) st.textContent = '종목명 또는 6자리 코드를 입력하세요.'; return; }
    if (st) st.textContent = '🔎 ' + v + ' — 실측 일봉으로 5·10·20일선과 눌림 상태를 계산하는 중…';
    var hitRow = null;
    var list = rows();
    for (var i = 0; i < list.length; i++) {
      if (list[i].code === v || list[i].name === v || (v.length >= 2 && list[i].name && list[i].name.indexOf(v) >= 0)) { hitRow = list[i]; break; }
    }
    if (hitRow) {
      select(hitRow.code, false);
      if (st) st.textContent = '✅ ' + hitRow.name + ' — 남석관 목록에서 찾았습니다.';
      return;
    }
    if (!window.fetch) return;
    fetch(CHART_URL + '?q=' + encodeURIComponent(v) + '&count=120', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || j.ok !== true || !j.candles || j.candles.length < 40) {
          if (st) st.textContent = '❌ ' + v + ' — 종목을 찾지 못했거나 일봉이 40봉 미만입니다(가짜 값은 만들지 않습니다).';
          return;
        }
        var cs = j.candles;
        var bars = cs.map(function (c) {
          return { date: String(c.d || c.date || '').replace(/-/g, ''), o: Number(c.o), h: Number(c.h), l: Number(c.l), c: Number(c.c), v: Number(c.v) };
        }).filter(function (b) { return isFinite(b.c) && b.c > 0; });
        var closes = bars.map(function (b) { return b.c; });
        var n = closes.length;
        var ma5 = closes.slice(-5).reduce(function (a, b) { return a + b; }, 0) / 5;
        var ma10 = closes.slice(-10).reduce(function (a, b) { return a + b; }, 0) / 10;
        var ma20 = closes.slice(-20).reduce(function (a, b) { return a + b; }, 0) / 20;
        var ma120 = n >= 120 ? closes.slice(-120).reduce(function (a, b) { return a + b; }, 0) / 120 : null;
        var price = j.current && isNum(j.current.price) ? j.current.price : closes[n - 1];
        var dist5 = (price / ma5 - 1) * 100, dist10 = (price / ma10 - 1) * 100, dist20 = (price / ma20 - 1) * 100;
        var state = Math.abs(dist5) <= 2.5 ? 'ma5' : (Math.abs(dist10) <= 3 ? 'n' : (dist5 > 5 ? 'wait' : 'far'));
        var row = {
          code: j.code, name: j.name || j.code, market: null,
          price: price,
          changePct: j.current && isNum(j.current.changePct) ? j.current.changePct : null,
          valueEok: null, marketCapEok: null,
          ma5: Math.round(ma5), ma10: Math.round(ma10), ma20: Math.round(ma20),
          ma120: ma120 ? Math.round(ma120) : null,
          distMa120: ma120 ? Math.round((price / ma120 - 1) * 10000) / 100 : null,
          distMa5: Math.round(dist5 * 100) / 100, distMa10: Math.round(dist10 * 100) / 100, distMa20: Math.round(dist20 * 100) / 100,
          entry: Math.round(state === 'n' ? ma10 : ma5), entryLabel: state === 'n' ? '10일선' : '5일선',
          stop3: Math.round((state === 'n' ? ma10 : ma5) * 0.97), stop5: Math.round((state === 'n' ? ma10 : ma5) * 0.95),
          explodeDate: null, explodePct: null, explodeValueEok: null, explodeDays: null,
          boxRangePct: null, firstBox: false,
          patterns: state === 'ma5' ? ['ma5'] : (state === 'n' ? ['n'] : []),
          patternLabels: [], theme: null,
          reason: '실시간 조회 — 확정 일봉 120봉으로 5·10·20일선만 계산(장대양봉·패턴은 자동 스캔 대상만 판정)',
          basisDate: bars[n - 1].date, state: state
        };
        S.extra[j.code] = row;
        select(j.code, false);
        if (st) st.textContent = '✅ ' + row.name + ' — 일봉 ' + n + '봉으로 계산했습니다. 자동 스캔 목록 밖 종목이라 장대양봉·패턴 태그는 표시하지 않습니다.';
      })
      .catch(function () {
        if (st) st.textContent = '❌ 조회 실패 — 네트워크를 확인하고 다시 시도해 주세요.';
      });
  }

  /* ------------------------------------------------------------- 수명주기 */
  function refresh(force) {
    return fetchData().then(function () {
      renderAll();
      if (force) pollPrices(true);
      return S.data;
    });
  }

  function onShow() {
    S.on = true;
    if (!ensureShell()) return;
    S.chart = null;
    S.chartCode = null;
    if (!S.data) {
      refresh(false);
    } else {
      renderAll();
      pollPrices(false);
    }
    if (S.timer) clearInterval(S.timer);
    S.timer = setInterval(function () {
      if (document.visibilityState !== 'visible') return;
      pollPrices(false);
      if (Date.now() - S.lastLoad > 600000) refresh(false);
    }, LIVE_MS);
  }

  function onHide() {
    S.on = false;
    if (S.timer) { clearInterval(S.timer); S.timer = null; }
  }

  function boot() {
    loadUi();
    if ($('tabNamseok')) {
      ensureShell();
      if (document.visibilityState === 'visible') {
        fetchData().then(function () {
          if (!S.sel) {
            var cand = listOf('ma5')[0] || listOf('n')[0] || listOf('yyy')[0] || listOf('wait')[0];
            if (cand) S.sel = cand.code;
          }
          renderAll();
        });
      }
    }
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && S.on) { renderAll(); pollPrices(false); }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
  window.addEventListener('load', function () { if (!S.mounted && $('tabNamseok')) { ensureShell(); renderAll(); } });

  window.NamseokTab = {
    version: VERSION,
    onShow: onShow,
    onHide: onHide,
    refresh: refresh,
    render: renderAll,
    selectStock: select,
    getStocks: rows,
    planOf: planOf,
    state: function () {
      return {
        on: S.on, loaded: !!S.data, sel: S.sel, filter: S.filter,
        rows: rows().length, counts: S.data ? S.data.counts : null,
        liveAt: S.liveAt, basis: S.data ? S.data.basisLabel : null, msg: S.msg
      };
    }
  };
})();
