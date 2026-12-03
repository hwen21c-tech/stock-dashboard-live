/* ============================================================================
   📉 엔벨로프(20, 20) 하단선 스윙 탭 — live-envelope.js   (2026-12-04 신설)
   ----------------------------------------------------------------------------
   사용자 요청: "RN존 바로 옆에 성경호 엔벨로프(20,20) 하단선 스윙 기법 탭을 신설"
   + "RN존 탭 참고해서 양식·차트 형태·1차 매수 같은 것 다 똑같이 맞춰줘"

   · 유니버스 : 코스피200 실제 구성종목 (관리·투자경고/위험·거래정지·거래불가 제외)
   · 지표     : MA20(20일 단순이동평균) × 0.80 = 엔벨로프 하단선
   · 진입     : 현재가가 하단선 +3% 이내 근접 또는 하단선 이하 이탈
   · 분할매수 : 1차 40% @ 하단선 → 2차·3차 각 −7~−10% → 손절 3차 −5%
                → 익절 +7% 절반, 잔여는 20일선 도달/돌파
   · 데이터   : public/data/envelope-latest.json  (scripts/scan_envelope.py 가 실측 일봉으로 생성)
                + /api/stock-live?codes=… 20초 실시간 (현재가·등락률·통합 대금)
                + /api/stock-chart          일봉 260~500봉 (차트·종목 조회)
   · 차트     : UCX 공통 차트 (MA20 · 엔벨로프 ±20% 밴드 · 1·2·3차/손절/익절 타점선)
   · 카드 클릭: StratDetail 모달(kind='env') — RN존과 같은 확대 차트 + 근거 화면
   · 양식     : RN존 탭과 같은 [상태칩 바 → 차트 → 종목 카드 → 원칙] 흐름, 기본 접힘 패널
   ========================================================================== */
(function () {
  'use strict';
  if (window.EnvelopeTab && window.EnvelopeTab.version) return;

  var VERSION = '1.0.0';
  /* 데이터 경로는 페이지 기준 상대 경로로 만든다 — GitHub Pages 는 /stock-dashboard/ 하위 경로에서 서빙되고,
     Vercel 은 루트라 고정 '/data/...' 를 쓰면 Pages 에서 404 가 난다. */
  var DATA_URL = (function () {
    try { return new URL('data/envelope-latest.json', document.baseURI).toString(); }
    catch (e) { return 'data/envelope-latest.json'; }
  })();
  var LIVE_URL = '/api/stock-live';
  var CHART_URL = '/api/stock-chart';
  var LIVE_MS = 20000;
  var LS_UI = 'env.tab.ui.v1';
  var LS_FOLD = 'env.tab.fold.v1';

  var COL = {
    ma: '#f59e0b',
    band: '#38bdf8',
    b1: '#22c55e',
    b2: '#16a34a',
    b3: '#0d9488',
    stop: '#ef4444',
    tp: '#a855f7',
    muted: '#94a3b8'
  };

  var S = {
    data: null,
    on: false,
    mounted: false,
    sel: null,          /* 선택 종목 code */
    prices: {},         /* code -> /api/stock-live 응답 종목 */
    extra: {},          /* 조회로 추가한 종목(유니버스 밖) */
    step: -8,           /* 2·3차 간격 % (기본 −8, −7~−10 조절) */
    cap: 30000000,
    filter: 'all',      /* all | hit | near | watch */
    liveAt: 0,
    lastLoad: 0,
    msg: '',
    loading: false,
    timer: null,
    chart: null,
    chartSeq: 0,
    chartCode: null,
    fold: {},
    calcOpen: false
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
  function todayKst() {
    var d = new Date(Date.now() + 9 * 3600 * 1000);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }
  /* 마지막으로 '끝난' 거래일(평일 기준) — 장중 15:30 전이면 전일이 마지막 확정 세션이다.
     이보다 스캔 기준일이 더 과거일 때만 '오래된 데이터' 경고를 낸다. */
  function lastCompletedTradingDay() {
    var n = new Date(Date.now() + 9 * 3600 * 1000);
    var d = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
    var h = n.getUTCHours(), mi = n.getUTCMinutes();
    if (h < 15 || (h === 15 && mi < 30)) d.setUTCDate(d.getUTCDate() - 1);
    while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate());
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hhmmss(ts) {
    try { return new Date(ts).toLocaleTimeString('ko-KR', { hour12: false }); } catch (e) { return ''; }
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  /* ---------------------------------------------------------------- CSS */
  function injectCss() {
    if ($('envTabCss')) return;
    var st = document.createElement('style');
    st.id = 'envTabCss';
    st.textContent = [
      '#tabEnvelope{padding-top:10px}',
      '#tabEnvelope *{box-sizing:border-box}',
      /* 헤더 (RN존 상단과 같은 톤) */
      '#tabEnvelope .env-hero{background:linear-gradient(135deg,rgba(12,74,110,0.45) 0%,rgba(15,23,42,0.96) 70%);',
      ' border:1px solid rgba(56,189,248,0.42);border-radius:12px;padding:11px 12px;margin-bottom:10px}',
      '#tabEnvelope .env-h1{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:14.5px;font-weight:900;color:#e0f2fe}',
      '#tabEnvelope .env-tag{font-size:10px;font-weight:700;color:#7dd3fc}',
      '#tabEnvelope .env-sub{margin-top:4px;font-size:10.5px;color:#94a3b8;line-height:1.5}',
      '#tabEnvelope .env-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-top:8px}',
      '#tabEnvelope .env-kpi{background:#0b1220;border:1px solid #1e293b;border-radius:9px;padding:6px 8px;min-width:0}',
      '#tabEnvelope .env-kpi .l{font-size:9.5px;color:#94a3b8;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '#tabEnvelope .env-kpi .v{font-size:15px;font-weight:900;color:#e2e8f0;margin-top:1px;white-space:nowrap}',
      '#tabEnvelope .env-kpi .s{font-size:9px;color:#64748b;margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '#tabEnvelope .env-bar{display:flex;gap:7px;align-items:center;flex-wrap:wrap;margin-top:8px;font-size:10.5px;color:#cbd5e1}',
      '#tabEnvelope .env-btn{background:#0c2a3a;border:1px solid rgba(56,189,248,0.5);color:#7dd3fc;border-radius:7px;',
      ' padding:4px 9px;font-size:11px;font-weight:800;cursor:pointer}',
      '#tabEnvelope .env-btn:active{transform:scale(.97)}',
      '#tabEnvelope .env-bar .stamp{margin-left:auto;font-size:9.5px;color:#64748b}',
      /* 지수 필터 배너 */
      '#tabEnvelope .env-idx{border-radius:10px;padding:9px 11px;margin-bottom:10px;font-size:11.5px;line-height:1.55;font-weight:700}',
      '#tabEnvelope .env-idx.warn{background:rgba(180,83,9,0.16);border:1px solid rgba(251,191,36,0.55);color:#fde68a}',
      '#tabEnvelope .env-idx.ok{background:rgba(6,78,59,0.28);border:1px solid rgba(16,185,129,0.5);color:#a7f3d0}',
      '#tabEnvelope .env-idx.na{background:rgba(30,41,59,0.7);border:1px solid #334155;color:#cbd5e1}',
      '#tabEnvelope .env-idx b{color:#fff}',
      /* 조회 */
      '#tabEnvelope .env-search{background:#0b1120;border:1px solid rgba(56,189,248,0.32);border-radius:10px;padding:8px 9px;margin-bottom:10px}',
      '#tabEnvelope .env-search .row{display:flex;gap:6px;flex-wrap:wrap}',
      '#tabEnvelope .env-search input{flex:1;min-width:150px;background:#0f172a;color:#e2e8f0;border:1px solid rgba(148,163,184,0.4);',
      ' border-radius:7px;padding:7px 9px;font-size:12.5px;font-family:inherit}',
      '#tabEnvelope .env-search .st{font-size:10.5px;color:#94a3b8;margin-top:5px;line-height:1.45}',
      /* 2단 그리드 — 모바일은 목록 먼저, 데스크톱은 차트·목록 2열 (RN존과 같은 순서) */
      '#tabEnvelope .dashboard-grid{display:flex;flex-direction:column;gap:12px}',
      '#tabEnvelope .dashboard-grid>.stocks-section{order:1}',
      '#tabEnvelope .dashboard-grid>.chart-section{order:2}',
      '@media (min-width:1000px){#tabEnvelope .dashboard-grid{display:grid;grid-template-columns:1.35fr 1fr;align-items:start}',
      ' #tabEnvelope .dashboard-grid>.stocks-section{order:2}#tabEnvelope .dashboard-grid>.chart-section{order:1}}',
      '#tabEnvelope .chart-section{background:#0d1420;border:1px solid #223047;border-radius:12px;padding:12px;display:flex;flex-direction:column;min-width:0}',
      '#tabEnvelope .stocks-section{background:#0d1420;border:1px solid #223047;border-radius:12px;padding:12px;min-width:0}',
      '#tabEnvelope .chart-header{display:flex;justify-content:space-between;align-items:flex-start;gap:6px;flex-wrap:wrap;margin-bottom:7px}',
      '#tabEnvelope .stock-info-main{display:flex;align-items:baseline;gap:7px;flex-wrap:wrap;min-width:0}',
      '#tabEnvelope .stock-name-large{font-size:18px;font-weight:900;color:#fff}',
      '#tabEnvelope .stock-code{font-size:11px;color:#94a3b8;font-weight:700}',
      '#tabEnvelope .stock-price-box{font-size:15px;font-weight:900}',
      '#tabEnvelope .price-up{color:#f43f5e}#tabEnvelope .price-down{color:#38bdf8}#tabEnvelope .price-flat{color:#94a3b8}',
      '#tabEnvelope .badge-env{font-size:10px;padding:2px 6px;border-radius:4px;font-weight:800;white-space:nowrap}',
      '#tabEnvelope .badge-hit{background:rgba(34,197,94,0.15);color:#4ade80;border:1px solid rgba(34,197,94,0.45)}',
      '#tabEnvelope .badge-near{background:rgba(234,179,8,0.15);color:#facc15;border:1px solid rgba(234,179,8,0.42)}',
      '#tabEnvelope .badge-far{background:rgba(148,163,184,0.14);color:#cbd5e1;border:1px solid rgba(148,163,184,0.4)}',
      /* 상태칩 바 — RN존 .rn-status-bar 와 같은 규격 */
      '#tabEnvelope .rn-status-bar{display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px}',
      '#tabEnvelope .status-chip{background:#0b0f17;border:1px solid #1a2336;border-radius:6px;padding:3px 7px;font-size:10.5px;color:#94a3b8;font-weight:700;white-space:nowrap}',
      '#tabEnvelope .status-chip span:last-child{font-weight:800;color:#f1f5f9}',
      '#tabEnvelope .su-sec-h{display:flex;justify-content:space-between;align-items:baseline;gap:6px;flex-wrap:wrap;margin:2px 0 4px}',
      '#tabEnvelope .su-sec-t{font-size:12px;font-weight:900;color:#e2e8f0}',
      '#tabEnvelope .su-sec-s{font-size:10px;color:#94a3b8}',
      '#tabEnvelope .su-chart-legend{display:flex;flex-wrap:wrap;gap:7px;font-size:9.5px;font-weight:700;margin-bottom:6px}',
      '#tabEnvelope .su-chart-legend .dash{display:inline-block;width:11px;height:0;border-top:2px dashed currentColor;vertical-align:middle;margin-right:3px}',
      '#tabEnvelope .env-chart-host{width:100%;min-height:300px}',
      '#tabEnvelope .env-steps{display:flex;gap:5px;align-items:center;flex-wrap:wrap;margin-top:8px;font-size:10.5px;color:#94a3b8}',
      '#tabEnvelope .env-seg{display:inline-flex;border:1px solid #28354f;border-radius:7px;overflow:hidden}',
      '#tabEnvelope .env-seg button{background:#0b0f17;color:#94a3b8;border:0;padding:4px 9px;font-size:11px;font-weight:800;cursor:pointer}',
      '#tabEnvelope .env-seg button.on{background:rgba(56,189,248,0.18);color:#7dd3fc}',
      /* 목록 */
      '#tabEnvelope .section-title{display:flex;justify-content:space-between;align-items:baseline;gap:6px;flex-wrap:wrap;font-size:13px;font-weight:900;color:#e2e8f0;margin-bottom:7px}',
      '#tabEnvelope .cat-tabs{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px;border-bottom:1px solid #1f293d;padding-bottom:6px}',
      '#tabEnvelope .cat-tab-btn{padding:5px 9px;font-size:11.5px;font-weight:800;border-radius:6px;border:1px solid transparent;background:transparent;color:#94a3b8;cursor:pointer;white-space:nowrap}',
      '#tabEnvelope .cat-tab-btn.active{background:#1e293b;color:#38bdf8;border-color:#38bdf8}',
      '#tabEnvelope .env-note{font-size:10.5px;color:#94a3b8;line-height:1.5;margin-bottom:8px}',
      '#tabEnvelope .stock-list-grid{display:grid;grid-template-columns:1fr;gap:8px}',
      '@media (min-width:560px){#tabEnvelope .stock-list-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}',
      '#tabEnvelope .stock-card{background:#0b0f17;border:1px solid #1a2336;border-radius:10px;padding:9px 10px;cursor:pointer;position:relative;transition:background .2s,border-color .2s}',
      '#tabEnvelope .stock-card:hover{border-color:#38bdf8;background:#131a29}',
      '#tabEnvelope .stock-card.active{border-color:#38bdf8;background:#162033;box-shadow:0 0 0 1px #38bdf8}',
      '#tabEnvelope .card-top{display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:3px}',
      '#tabEnvelope .card-name{font-weight:900;font-size:13.5px;color:#fff;display:flex;align-items:center;gap:5px;min-width:0}',
      '#tabEnvelope .card-name .cd{font-size:10px;color:#64748b;font-weight:700}',
      '#tabEnvelope .card-price-row{display:flex;justify-content:space-between;align-items:baseline;gap:6px;margin-bottom:5px;flex-wrap:wrap}',
      '#tabEnvelope .card-price{font-size:14px;font-weight:900;color:#f1f5f9}',
      '#tabEnvelope .card-chg{font-size:11.5px;font-weight:800;margin-left:4px}',
      '#tabEnvelope .card-val{font-size:10.5px;color:#94a3b8;font-weight:700}',
      '#tabEnvelope .card-metrics{display:grid;grid-template-columns:1fr 1fr 1fr;gap:3px 6px;font-size:10.5px;padding-top:5px;border-top:1px dashed #1a2336}',
      '#tabEnvelope .metric-row{display:flex;justify-content:space-between;gap:4px;min-width:0}',
      '#tabEnvelope .metric-lbl{color:#94a3b8;white-space:nowrap}',
      '#tabEnvelope .metric-val{font-weight:800;color:#e2e8f0;white-space:nowrap}',
      '#tabEnvelope .card-guide{margin-top:5px;font-size:10px;line-height:1.5;color:#cbd5e1;background:rgba(56,189,248,0.06);border:1px dashed rgba(56,189,248,0.25);border-radius:6px;padding:4px 6px}',
      '#tabEnvelope .card-guide b{color:#e2e8f0}',
      '#tabEnvelope .env-empty{background:rgba(30,41,59,0.6);border:1px dashed #475569;border-radius:10px;padding:13px 12px;font-size:11.5px;color:#cbd5e1;line-height:1.7}',
      '#tabEnvelope .env-empty b{color:#fde68a}',
      '#tabEnvelope .env-subhead{display:flex;justify-content:space-between;align-items:baseline;gap:6px;margin:10px 0 6px;font-size:11.5px;font-weight:900;color:#c7d2fe}',
      /* 접이식 (기본 접힘) */
      '#tabEnvelope .env-fold-h{display:flex;justify-content:space-between;align-items:center;gap:8px;cursor:pointer;font-size:12px;font-weight:900;color:#7dd3fc;padding:2px 0}',
      '#tabEnvelope .env-fold-h .hint{font-size:9.5px;color:#64748b;font-weight:700}',
      '#tabEnvelope .env-fold-b{margin-top:8px}',
      '#tabEnvelope .env-fold-b[hidden]{display:none}',
      /* 계산기 (RN존 calc-box 양식) */
      '#tabEnvelope .calc-box{background:#0b0f17;border:1px solid #1a2336;border-radius:10px;padding:10px 11px;margin-top:10px}',
      '#tabEnvelope .calc-input-group{display:flex;gap:7px;align-items:center;margin-bottom:7px;flex-wrap:wrap;font-size:11.5px;color:#cbd5e1}',
      '#tabEnvelope .calc-input{background:#162033;border:1px solid #28354f;color:#fff;padding:6px 9px;border-radius:6px;font-size:13px;width:150px;font-weight:800;font-family:inherit}',
      '#tabEnvelope .calc-results{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:6px}',
      '#tabEnvelope .calc-res-item{background:#111622;padding:7px 8px;border-radius:6px;border:1px solid #1a2336}',
      '#tabEnvelope .calc-res-title{color:#94a3b8;font-size:9.5px;font-weight:700}',
      '#tabEnvelope .calc-res-val{font-size:12.5px;font-weight:900;color:#38bdf8;margin-top:2px}',
      '#tabEnvelope .calc-res-sub{font-size:9.5px;color:#64748b;margin-top:1px}',
      /* 원칙 박스 */
      '#tabEnvelope .principles-box{background:#0d1420;border:1px solid #223047;border-radius:12px;padding:11px 12px;margin-top:12px}',
      '#tabEnvelope .principles-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(168px,1fr));gap:7px}',
      '#tabEnvelope .principle-item{background:#0b0f17;border:1px solid #1a2336;border-radius:8px;padding:7px 9px}',
      '#tabEnvelope .principle-tag{font-size:11px;font-weight:900;color:#7dd3fc;margin-bottom:3px}',
      '#tabEnvelope .principle-desc{font-size:10.5px;color:#cbd5e1;line-height:1.5}',
      '#tabEnvelope .highlight{color:#f8fafc;font-weight:800}',
      '#tabEnvelope .env-tier-table{width:100%;border-collapse:collapse;font-size:10.5px;margin-top:4px}',
      '#tabEnvelope .env-tier-table th,#tabEnvelope .env-tier-table td{border-bottom:1px dashed rgba(148,163,184,0.2);padding:4px 5px;text-align:left;color:#cbd5e1}',
      '#tabEnvelope .env-tier-table th{color:#94a3b8;font-weight:800;white-space:nowrap}',
      '@media (max-width:430px){#tabEnvelope .env-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}',
      ' #tabEnvelope .card-metrics{grid-template-columns:1fr 1fr}}'
    ].join('\n');
    document.head.appendChild(st);
  }

  /* ------------------------------------------------------------- 데이터 */
  function loadUi() {
    try {
      var ui = JSON.parse(lsGet(LS_UI, '{}') || '{}');
      if (isNum(ui.step) && ui.step <= -7 && ui.step >= -10) S.step = ui.step;
      if (isNum(ui.cap) && ui.cap > 0) S.cap = ui.cap;
    } catch (e) { /* */ }
    try { S.fold = JSON.parse(lsGet(LS_FOLD, '{}') || '{}'); } catch (e) { S.fold = {}; }
  }
  function saveUi() {
    lsSet(LS_UI, JSON.stringify({ step: S.step, cap: S.cap }));
    lsSet(LS_FOLD, JSON.stringify(S.fold || {}));
  }

  function fetchData() {
    if (!window.fetch) return Promise.resolve(null);
    S.loading = true;
    return fetch(DATA_URL + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        S.loading = false;
        if (!j || !Array.isArray(j.stocks)) {
          S.msg = '엔벨로프 스캔 데이터를 받지 못했습니다 — 잠시 뒤 새로고침해 주세요.';
          return null;
        }
        S.data = j;
        S.lastLoad = Date.now();
        if (j.watch && j.watch.length) pollPrices(true);
        return j;
      })
      .catch(function () {
        S.loading = false;
        S.msg = '엔벨로프 스캔 데이터를 받지 못했습니다(네트워크). 이전 값을 유지합니다.';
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
        j.stocks.forEach(function (s) {
          if (s && s.code) S.prices[s.code] = s;
        });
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
      var gap = (isNum(price) && isNum(r.band) && r.band > 0) ? (price / r.band - 1) * 100 : r.gapPct;
      out.push({
        code: r.code, name: r.name,
        price: price, changePct: pctv, valueEok: value,
        ma20: r.ma20, band: r.band, gapPct: gap,
        marketCapEok: r.marketCapEok,
        basisDate: r.basisDate,
        live: !!live,
        extra: !!S.extra[r.code]
      });
    });
    out.sort(function (a, b) {
      var ga = isNum(a.gapPct) ? a.gapPct : 1e9;
      var gb = isNum(b.gapPct) ? b.gapPct : 1e9;
      return ga - gb;
    });
    return out;
  }

  function byCode(code) {
    var list = rows();
    for (var i = 0; i < list.length; i++) if (list[i].code === code) return list[i];
    return null;
  }

  function hits() { return rows().filter(function (r) { return isNum(r.gapPct) && r.gapPct <= (S.data && S.data.rule ? S.data.rule.nearPct : 3); }); }
  function nearList(n) {
    var hitCodes = {};
    hits().forEach(function (r) { hitCodes[r.code] = 1; });
    return rows().filter(function (r) { return !hitCodes[r.code] && isNum(r.gapPct); }).slice(0, n || 5);
  }

  /* 분할매수 계획 — 1차 하단선 40%, 2·3차 각 step% 하락(기본 −8, −7~−10 조절), 손절 3차 −5% */
  function planOf(r, code) {
    var row = r || byCode(code);
    if (!row) return null;
    var b1 = num(row.band);
    if (!b1) return null;
    var s = S.step / 100;
    var b2 = b1 * (1 + s);
    var b3 = b2 * (1 + s);
    var stop = b3 * 0.95;
    var tp1 = b1 * 1.07;
    return {
      code: row.code, name: row.name, price: row.price, changePct: row.changePct, valueEok: row.valueEok,
      ma20: row.ma20, band: b1, gapPct: row.gapPct,
      b1: b1, b2: b2, b3: b3, stop: stop, tp1: tp1, ma20Exit: row.ma20,
      step: S.step,
      avg: b1 * 0.4 + b2 * 0.3 + b3 * 0.3,
      basisDate: row.basisDate
    };
  }

  /* ------------------------------------------------------------- HTML */
  function shellHtml() {
    return [
      '<div class="env-hero">',
      '  <div class="env-h1"><span>📉 엔벨로프(20, 20) 하단선 스윙</span>',
      '    <span class="env-tag">성경호 기법 · MA20 −20% · 1차 40% · 2·3차 −7~−10% · 손절 3차 −5% · 익절 +7%</span></div>',
      '  <div class="env-sub" id="envBasisLine">기준일 스캔 대기 — scripts/scan_envelope.py 가 코스피200 실측 일봉으로 갱신합니다.</div>',
      '  <div class="env-kpis">',
      '    <div class="env-kpi"><div class="l">유니버스</div><div class="v" id="envKpiUni">—</div><div class="s" id="envKpiUniS">코스피200</div></div>',
      '    <div class="env-kpi"><div class="l">조건 충족</div><div class="v" id="envKpiHit" style="color:#4ade80">—</div><div class="s">하단선 +3% 이내/이탈</div></div>',
      '    <div class="env-kpi"><div class="l">근접 1위</div><div class="v" id="envKpiNear" style="color:#facc15">—</div><div class="s" id="envKpiNearS">참고용</div></div>',
      '    <div class="env-kpi"><div class="l">코스피 60일선</div><div class="v" id="envKpiIdx">—</div><div class="s" id="envKpiIdxS">지수 필터</div></div>',
      '  </div>',
      '  <div class="env-bar"><span id="envLiveStat">⚡ 실시간 연결 대기</span>',
      '    <button type="button" class="env-btn" id="envRefreshBtn">🔄 새로고침</button>',
      '    <button type="button" class="env-btn" id="envCalcBtn">🧮 분할매수 계산기</button>',
      '    <span class="stamp" id="envStamp">—</span></div>',
      '</div>',
      '<div id="envIndexBanner" class="env-idx na">지수 필터 확인 중…</div>',
      '<div class="env-search">',
      '  <div class="row"><input type="text" id="envQuery" placeholder="종목명 또는 6자리 코드 (예: 삼성전자 / 005930)" autocomplete="off" enterkeyhint="search">',
      '  <button type="button" class="env-btn" id="envQueryBtn" style="padding:7px 12px">🔍 조회</button></div>',
      '  <div class="st" id="envQuerySt">코스피200 밖 종목도 조회하면 실측 일봉으로 MA20·하단선·분할 타점을 계산해 차트에 올립니다.</div>',
      '</div>',
      '<div class="dashboard-grid">',
      '  <div class="chart-section">',
      '    <div class="chart-header"><div class="stock-info-main">',
      '      <span class="stock-name-large" id="envSelName">—</span><span class="stock-code" id="envSelCode">—</span>',
      '      <span class="stock-price-box" id="envSelPrice">—</span></div>',
      '      <div id="envSelBadge"></div></div>',
      '    <div class="rn-status-bar" id="envStatusBar"></div>',
      '    <div class="su-sec-h"><span class="su-sec-t">📈 선택 종목 엔벨로프 차트</span>',
      '      <span class="su-sec-s">카드를 누르면 이 차트가 그 종목으로 바뀝니다</span></div>',
      '    <div class="su-chart-legend">',
      '      <span class="it" style="color:' + COL.ma + '"><span class="dash"></span>20일선(MA20)</span>',
      '      <span class="it" style="color:' + COL.band + '">■ 엔벨로프 −20% 하단</span>',
      '      <span class="it" style="color:' + COL.b1 + '"><span class="dash"></span>1차 하단선 40%</span>',
      '      <span class="it" style="color:' + COL.b2 + '"><span class="dash"></span>2차</span>',
      '      <span class="it" style="color:' + COL.b3 + '"><span class="dash"></span>3차</span>',
      '      <span class="it" style="color:' + COL.stop + '"><span class="dash"></span>손절(3차 −5%)</span>',
      '      <span class="it" style="color:' + COL.tp + '"><span class="dash"></span>익절 +7%</span>',
      '    </div>',
      '    <div class="chart-wrapper env-chart-host" id="envChartHost"></div>',
      '    <div id="envChartMsg" style="font-size:10px;color:#94a3b8;line-height:1.5;margin-top:4px">종목을 선택하면 일봉 500봉을 받아 차트를 그립니다.</div>',
      '    <div class="env-steps"><span>2·3차 간격</span><span class="env-seg" id="envStepSeg">',
      '      <button type="button" data-step="-7">−7%</button><button type="button" data-step="-8">−8%</button><button type="button" data-step="-10">−10%</button></span>',
      '      <span id="envStepNote">원칙 범위 −7~−10% · 기본 −8%</span></div>',
      '    <div class="calc-box" id="envCalcBox" hidden>',
      '      <div style="font-size:12px;font-weight:900;color:#e2e8f0;margin-bottom:6px">🧮 선택 종목 3분할 매수 계산기 <span style="font-size:10px;color:#94a3b8;font-weight:700">1차 40% · 2·3차 각 30%</span></div>',
      '      <div class="calc-input-group"><span>내 총 투자금:</span>',
      '        <input type="text" inputmode="numeric" class="calc-input" id="envCap" value="30,000,000">',
      '        <span>원</span><button type="button" class="env-btn" id="envCalcGo">계산</button></div>',
      '      <div class="calc-results" id="envCalcOut"></div>',
      '      <div style="font-size:9.5px;color:#64748b;margin-top:6px;line-height:1.5">비중은 1차 40%만 원칙이고, 2·3차는 남은 60%를 절반씩(각 30%) 나눈 이 화면의 계산 기준입니다.</div>',
      '    </div>',
      '  </div>',
      '  <div class="stocks-section">',
      '    <div class="section-title"><span>📋 엔벨로프 포착 종목</span><span id="envListCount" style="font-size:11px;color:#7dd3fc">—</span></div>',
      '    <div class="cat-tabs" id="envCatTabs">',
      '      <button type="button" class="cat-tab-btn active" data-f="all">전체</button>',
      '      <button type="button" class="cat-tab-btn" data-f="hit">🟢 조건 충족</button>',
      '      <button type="button" class="cat-tab-btn" data-f="near">🟡 근접 후보</button>',
      '      <button type="button" class="cat-tab-btn" data-f="watch">👀 관찰 목록</button>',
      '    </div>',
      '    <div class="env-note" id="envListNote">코스피200 · 관리/투자경고/거래정지 제외 · 하단선 = MA20 × 0.8</div>',
      '    <div class="env-empty" id="envEmpty" hidden></div>',
      '    <div class="stock-list-grid" id="envListGrid"></div>',
      '    <div id="envWatchWrap" hidden><div class="env-subhead"><span>👀 관찰 목록 (하단선 +20% 이내)</span><span id="envWatchCount" style="color:#94a3b8;font-weight:700">—</span></div>',
      '      <div class="stock-list-grid" id="envWatchGrid"></div></div>',
      '  </div>',
      '</div>',
      '<div class="principles-box">',
      '  <div class="env-fold-h" data-envfold="rule"><span>📋 엔벨로프 실전 원칙 · 분할매수 가이드 · 이 화면의 한계</span><span class="hint">기본 접힘 · 눌러서 펼치기</span></div>',
      '  <div class="env-fold-b" id="envRuleBody" hidden>',
      '    <div class="principles-grid">',
      '      <div class="principle-item"><div class="principle-tag">1️⃣ 대상</div><div class="principle-desc">코스피200 <span class="highlight">우량 종목</span> · 관리종목·투자경고/위험·거래정지·상품(ETF/ETN) 제외</div></div>',
      '      <div class="principle-item"><div class="principle-tag">2️⃣ 지표</div><div class="principle-desc">20일 단순이동평균(MA20) 기준 <span class="highlight">하단선 = MA20 × 0.80</span> (−20%)</div></div>',
      '      <div class="principle-item"><div class="principle-tag">3️⃣ 진입</div><div class="principle-desc">현재가가 하단선 <span class="highlight">+3% 이내 근접 또는 하단선 이하 이탈</span>일 때만 후보</div></div>',
      '      <div class="principle-item"><div class="principle-tag">4️⃣ 분할</div><div class="principle-desc"><span class="highlight">1차 40% @ 하단선</span> → 2차 −7~−10% → 3차 −7~−10% (손절은 3차 −5%)</div></div>',
      '      <div class="principle-item"><div class="principle-tag">5️⃣ 청산</div><div class="principle-desc"><span class="highlight">+7%에서 절반 익절</span> · 잔여는 20일선 돌파까지 보유</div></div>',
      '      <div class="principle-item"><div class="principle-tag">6️⃣ 지수 필터</div><div class="principle-desc">코스피가 60일선 위 상승장일 때 유리 · 급락장에서는 유증·적자·어닝쇼크 확인 필수</div></div>',
      '    </div>',
      '    <table class="env-tier-table" id="envTierTable"></table>',
      '    <div style="font-size:10px;color:#94a3b8;line-height:1.6;margin-top:7px">',
      '      <b style="color:#fbbf24">한계(정직하게)</b>: 20일선은 <b>직전 확정 종가 20개</b>로 계산하고(장중에는 오늘 봉 제외), 등락률·거래대금만 20초 실시간입니다.',
      '      유상증자·적자·어닝쇼크 같은 개별 악재는 이 화면이 판정하지 않으니 DART 레이더로 함께 확인하세요. 조건 충족 종목이 없으면 <b>없다고 표시</b>하며 가짜 종목을 만들지 않습니다.',
      '      원전에 없는 수치(2·3차 비중 30/30, −8% 기본 간격)는 화면에 그 사실을 적고 조절 가능하게 두었습니다.',
      '    </div>',
      '  </div>',
      '</div>'
    ].join('\n');
  }

  function ensureShell() {
    var root = $('tabEnvelope');
    if (!root) return false;
    injectCss();
    if (!S.mounted || !$('envListGrid')) {
      root.innerHTML = shellHtml();
      S.mounted = true;
      bindEvents(root);
    }
    return true;
  }

  function bindEvents(root) {
    var btn = $('envRefreshBtn');
    if (btn) btn.addEventListener('click', function () { refresh(true); });
    var calcBtn = $('envCalcBtn');
    if (calcBtn) calcBtn.addEventListener('click', function () {
      S.calcOpen = !S.calcOpen;
      var box = $('envCalcBox');
      if (box) box.hidden = !S.calcOpen;
      if (S.calcOpen) renderCalc();
    });
    var tabs = $('envCatTabs');
    if (tabs) tabs.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-f]');
      if (!b) return;
      S.filter = b.getAttribute('data-f');
      Array.prototype.forEach.call(tabs.querySelectorAll('button[data-f]'), function (x) {
        x.classList.toggle('active', x === b);
      });
      renderList();
    });
    var seg = $('envStepSeg');
    if (seg) seg.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-step]');
      if (!b) return;
      S.step = Number(b.getAttribute('data-step')) || -8;
      saveUi();
      renderAll();
    });
    var qBtn = $('envQueryBtn');
    var qIn = $('envQuery');
    if (qBtn) qBtn.addEventListener('click', search);
    if (qIn) qIn.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); search(); }
    });
    var cap = $('envCap');
    if (cap) {
      cap.addEventListener('input', function () {
        var v = String(cap.value || '').replace(/[^0-9]/g, '');
        cap.value = v ? Number(v).toLocaleString('ko-KR') : '';
        S.cap = Number(v) || 0;
        saveUi();
        renderCalc();
      });
    }
    var go = $('envCalcGo');
    if (go) go.addEventListener('click', renderCalc);
    root.addEventListener('click', function (e) {
      var fh = e.target.closest('[data-envfold]');
      if (fh) {
        var key = fh.getAttribute('data-envfold');
        S.fold[key] = !S.fold[key];
        saveUi();
        applyFold();
        return;
      }
      var card = e.target.closest('.stock-card[data-code]');
      if (!card) return;
      if (e.target.closest('button, a, input, .sp-tools, .sp-pin')) return;
      var code = card.getAttribute('data-code');
      select(code, false);
      /* RN존처럼 카드 1탭 = 확대 모달. capture 단계(StratDetail)가 먼저 열었으면 다시 열지 않는다. */
      try {
        if (window.StratDetail && typeof window.StratDetail.open === 'function') {
          var st = window.StratDetail.state ? window.StratDetail.state() : null;
          if (!(st && st.open && st.code === code)) window.StratDetail.open('env', code);
        }
      } catch (e2) { /* 모달이 없어도 탭 차트는 바뀐다 */ }
    });
  }

  function applyFold() {
    var body = $('envRuleBody');
    if (!body) return;
    body.hidden = !S.fold.rule;
    var h = document.querySelector('#tabEnvelope [data-envfold="rule"] .hint');
    if (h) h.textContent = S.fold.rule ? '눌러서 접기' : '기본 접힘 · 눌러서 펼치기';
  }

  /* ------------------------------------------------------------- 렌더 */
  function renderAll() {
    renderHead();
    renderIndex();
    renderStatus();
    renderList();
    renderRule();
    renderCalc();
    renderChart();
    applyFold();
  }

  function renderHead() {
    var d = S.data;
    if (!d) {
      var b = $('envBasisLine');
      if (b) b.textContent = '기준일 스캔 대기 — 데이터를 불러오는 중입니다.';
      return;
    }
    var basis = $('envBasisLine');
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
        esc(u.source || '코스피200 구성종목') + ' ' + nf(u.total) + '종목(제외 ' + nf(u.excluded) + ' · 계산 ' + nf(u.scanned) + ') · ' +
        '스캔 ' + esc(d.generatedAtLabel || d.generatedAt || '—') + esc(stale);
    }
    var uni = $('envKpiUni');
    if (uni) uni.textContent = nf((d.universe || {}).scanned);
    var uniS = $('envKpiUniS');
    if (uniS) uniS.textContent = '코스피200 ' + nf((d.universe || {}).total) + ' 중 제외 ' + nf((d.universe || {}).excluded);
    var hit = hits();
    var hitEl = $('envKpiHit');
    if (hitEl) hitEl.textContent = String(hit.length);
    var near = nearList(5);
    var nearEl = $('envKpiNear');
    if (nearEl) nearEl.textContent = near.length ? (near[0].name + ' ' + pct(near[0].gapPct)) : '—';
    var nearS = $('envKpiNearS');
    if (nearS) nearS.textContent = near.length ? '하단선까지 가장 가까운 종목' : '참고용 근접 후보 없음';
    var stamp = $('envStamp');
    if (stamp) stamp.textContent = (d.generatedAtLabel || '') + ' 기준';
    var live = $('envLiveStat');
    if (live) {
      live.textContent = S.liveAt
        ? ('⚡ 실시간 ' + hhmmss(S.liveAt) + ' · 감시 ' + ((d.watch || []).length) + '종목 · 20초')
        : (S.loading ? '⏳ 데이터 불러오는 중…' : '⚡ 실시간 연결 대기');
    }
    var qst = $('envQuerySt');
    if (qst && S.msg) qst.textContent = S.msg;
    var seg = $('envStepSeg');
    if (seg) Array.prototype.forEach.call(seg.querySelectorAll('button[data-step]'), function (b) {
      b.classList.toggle('on', Number(b.getAttribute('data-step')) === S.step);
    });
    var stepNote = $('envStepNote');
    if (stepNote) stepNote.textContent = '원칙 범위 −7~−10% · 현재 ' + S.step + '%';
  }

  function renderIndex() {
    var el = $('envIndexBanner');
    if (!el) return;
    var d = S.data || {};
    var idx = d.index;
    var kpi = $('envKpiIdx'), kpiS = $('envKpiIdxS');
    if (!idx || !isNum(idx.ma60)) {
      el.className = 'env-idx na';
      el.innerHTML = '🌐 <b>지수 필터 확인 불가</b> — 코스피 60일선 데이터를 받지 못했습니다. 후보는 그대로 보여 주되, 시장 방향은 직접 확인하세요.';
      if (kpi) { kpi.textContent = '—'; kpi.style.color = '#94a3b8'; }
      if (kpiS) kpiS.textContent = '지수 데이터 없음';
      return;
    }
    var above = !!idx.above60;
    var gap = isNum(idx.gapTo60Pct) ? idx.gapTo60Pct : null;
    if (above) {
      el.className = 'env-idx ok';
      el.innerHTML = '🟢 <b>코스피 ' + nf(idx.close) + 'pt</b> (' + pct(idx.gapTo60Pct) + ' 60일선 대비) · ' +
        '<b>60일선(' + nf(idx.ma60) + ') 위 상승장</b> — 스윙 진입에 유리한 구간입니다. · ' + esc(idx.dateLabel || '');
      if (kpi) { kpi.textContent = '위'; kpi.style.color = '#4ade80'; }
      if (kpiS) kpiS.textContent = '60일선 ' + nf(idx.ma60) + ' · ' + pct(gap);
    } else {
      el.className = 'env-idx warn';
      el.innerHTML = '⚠️ <b>코스피 ' + nf(idx.close) + 'pt</b> (' + pct(idx.gapTo60Pct) + ' 60일선 대비) · ' +
        '<b>60일선(' + nf(idx.ma60) + ') 아래 약세/조정 구간</b> — 60일선 위 상승장이 유리하고, 급락장에서는 <b>유증/적자/어닝쇼크</b> 확인이 필수입니다. · ' + esc(idx.dateLabel || '');
      if (kpi) { kpi.textContent = '아래'; kpi.style.color = '#fbbf24'; }
      if (kpiS) kpiS.textContent = '60일선 ' + nf(idx.ma60) + ' · ' + pct(gap);
    }
  }

  function statusChip(label, value, color, bg) {
    return '<div class="status-chip"' + (bg ? ' style="background:' + bg + ';border-color:' + (color || '#334155') + '"' : '') + '>' +
      '<span>' + esc(label) + '</span> <span style="color:' + (color || '#f1f5f9') + '">' + value + '</span></div>';
  }

  function renderStatus() {
    var bar = $('envStatusBar');
    if (!bar) return;
    var p = S.sel ? planOf(null, S.sel) : null;
    if (!p) {
      bar.innerHTML = statusChip('20일선', '—', COL.ma) + statusChip('엔벨로프 하단', '—', COL.band) +
        statusChip('하단선 대비', '종목을 선택하세요', '#94a3b8');
      return;
    }
    var nameEl = $('envSelName'), codeEl = $('envSelCode'), priceEl = $('envSelPrice'), badgeEl = $('envSelBadge');
    if (nameEl) nameEl.textContent = p.name;
    if (codeEl) codeEl.textContent = p.code;
    if (priceEl) {
      var cls = num(p.changePct) > 0 ? 'price-up' : (num(p.changePct) < 0 ? 'price-down' : 'price-flat');
      priceEl.className = 'stock-price-box ' + cls;
      priceEl.textContent = nf(p.price) + '원 (' + pct(p.changePct) + ')';
    }
    if (badgeEl) badgeEl.innerHTML = gapBadge(p.gapPct);
    bar.innerHTML = [
      statusChip('20일선', nf(p.ma20) + '원', COL.ma),
      statusChip('하단선(−20%)', nf(p.band) + '원', COL.band),
      statusChip('하단선 대비', pct(p.gapPct), num(p.gapPct) <= 0 ? '#4ade80' : (num(p.gapPct) <= 3 ? '#facc15' : '#cbd5e1'),
        'rgba(56,189,248,0.10)', COL.band),
      statusChip('1차(40%)', nf(p.b1) + '원', COL.b1),
      statusChip('2차(' + p.step + '%)', nf(p.b2) + '원', COL.b2),
      statusChip('3차(' + (p.step * 2) + '%)', nf(p.b3) + '원', COL.b3),
      statusChip('손절(3차 −5%)', nf(p.stop) + '원', COL.stop),
      statusChip('익절 +7% 절반', nf(p.tp1) + '원', COL.tp),
      statusChip('잔여 익절 20일선', nf(p.ma20Exit) + '원', '#c4b5fd'),
      statusChip('계획 평단', nf(p.avg) + '원', '#7dd3fc', 'rgba(56,189,248,0.12)', '#38bdf8'),
      statusChip('당일 대금', eokOrDash(p.valueEok), '#6ee7b7', 'rgba(16,185,129,0.10)', '#059669')
    ].join('');
  }

  function gapBadge(g) {
    var n = num(g);
    if (n === null) return '<span class="badge-env badge-far">이격 미확인</span>';
    if (n <= 0) return '<span class="badge-env badge-hit">🟢 하단선 이탈 ' + pct(n) + '</span>';
    if (n <= 3) return '<span class="badge-env badge-hit">🟢 +3% 이내 근접 ' + pct(n) + '</span>';
    return '<span class="badge-env badge-far">하단선 ' + pct(n) + ' 위</span>';
  }

  function cardHtml(r) {
    var p = planOf(r);
    var g = num(r.gapPct);
    var chgColor = upDown(r.changePct);
    return [
      '<div class="stock-card" data-code="' + esc(r.code) + '" data-name="' + esc(r.name) + '">',
      '  <div class="card-top"><div class="card-name">' + esc(r.name) + ' <span class="cd">' + esc(r.code) + '</span>' +
        (r.extra ? ' <span class="cd" style="color:#a78bfa">조회</span>' : '') + '</div>' + gapBadge(g) + '</div>',
      '  <div class="card-price-row"><div><span class="card-price">' + nf(r.price) + '원</span>' +
        '<span class="card-chg" style="color:' + chgColor + '">' + pct(r.changePct) + '</span></div>' +
        '<div class="card-val">대금 ' + eokOrDash(r.valueEok) + '</div></div>',
      '  <div class="card-metrics">',
      '    <div class="metric-row"><span class="metric-lbl">20일선</span><span class="metric-val" style="color:' + COL.ma + '">' + nf(r.ma20) + '</span></div>',
      '    <div class="metric-row"><span class="metric-lbl">하단선</span><span class="metric-val" style="color:' + COL.band + '">' + nf(r.band) + '</span></div>',
      '    <div class="metric-row"><span class="metric-lbl">이격</span><span class="metric-val" style="color:' + (g == null ? '#94a3b8' : (g <= 0 ? '#4ade80' : (g <= 3 ? '#facc15' : '#cbd5e1'))) + '">' + pct(g) + '</span></div>',
      '  </div>',
      p ? ('  <div class="card-guide">1차 <b>' + nf(p.b1) + '</b> · 2차 <b>' + nf(p.b2) + '</b> · 3차 <b>' + nf(p.b3) + '</b> · 손절 <b>' + nf(p.stop) + '</b><br>' +
        '익절 <b>' + nf(p.tp1) + '(+7%)</b> 절반 · 잔여는 20일선 <b>' + nf(p.ma20Exit) + '</b> 돌파까지</div>') : '',
      '  <div style="margin-top:4px;font-size:9px;color:#64748b">기준 ' + esc(r.basisDate || '—') + ' 종가 20개' + (r.live ? ' · 실시간 현재가' : '') + '</div>',
      '</div>'
    ].join('');
  }

  function renderList() {
    var grid = $('envListGrid');
    if (!grid) return;
    var note = $('envListNote');
    var count = $('envListCount');
    var empty = $('envEmpty');
    var wrap = $('envWatchWrap');
    if (!S.data) {
      grid.innerHTML = '';
      if (empty) { empty.hidden = false; empty.innerHTML = '⏳ 엔벨로프 스캔 데이터를 불러오는 중입니다…'; }
      return;
    }
    var list = rows();
    var hit = hits();
    var near = nearList(5);
    var watch = list.filter(function (r) { return isNum(r.gapPct) && r.gapPct <= 20; }).slice(0, 24);
    var show = [];
    var filter = S.filter;
    if (filter === 'hit') show = hit;
    else if (filter === 'near') show = near;
    else if (filter === 'watch') show = watch;
    else show = hit.concat(near);
    /* 조회로 올린 종목(유니버스 밖)은 조건과 무관하게 카드로 보여 준다 — 핀 고정도 여기서 가능 */
    var selRow = S.sel ? byCode(S.sel) : null;
    if (selRow && selRow.extra && !show.some(function (x) { return x.code === selRow.code; })) {
      show = [selRow].concat(show);
    }

    if (count) count.textContent = '조건 충족 ' + hit.length + ' · 근접 ' + near.length + ' · 관찰 ' + watch.length;
    if (note) {
      note.innerHTML = '코스피200 · 관리/투자경고/거래정지 제외 · 하단선 = MA20 × 0.8 · ' +
        '진입 = 현재가가 하단선 <b style="color:#e2e8f0">+3% 이내 또는 이하</b>';
    }
    grid.innerHTML = show.map(cardHtml).join('');

    /* 조건 충족 0건 정직 표기 (가짜 종목 금지) */
    if (empty) {
      if (filter === 'hit' && !hit.length) {
        empty.hidden = false;
        empty.innerHTML = '✅ <b>현재 조건 충족 종목 없음</b><br>' +
          '오늘 기준 코스피200 ' + nf((S.data.universe || {}).scanned) + '종목 중 현재가가 엔벨로프 하단선 +' +
          (S.data.rule ? S.data.rule.nearPct : 3) + '% 이내로 내려온 종목이 없습니다. ' +
          '가짜 후보를 만들지 않고 <b>없다고 그대로 표시</b>합니다 — 아래 근접 후보/관찰 목록에서 가까운 순서로 확인하세요.';
      } else if (!show.length) {
        empty.hidden = false;
        empty.innerHTML = '표시할 종목이 없습니다 — 새로고침해 주세요.';
      } else {
        empty.hidden = true;
        empty.innerHTML = '';
      }
    }
    /* 전체 탭에서 후보 0이면 안내를 목록 위에 남긴다 */
    if (filter === 'all' && !hit.length && empty && show.length) {
      empty.hidden = false;
      empty.innerHTML = '✅ <b>조건 충족 종목 없음</b> — 아래는 하단선에 가장 가까운 <b>근접 관심 후보(참고용)</b>입니다. ' +
        '이 후보는 진입 조건을 충족한 것이 아닙니다.';
    }
    if (wrap) {
      var showWatch = (filter === 'watch');
      wrap.hidden = !showWatch;
      var wg = $('envWatchGrid');
      if (showWatch && wg) wg.innerHTML = watch.map(cardHtml).join('');
      var wc = $('envWatchCount');
      if (wc) wc.textContent = watch.length + '종목 · 하단선 +20% 이내';
    }
    /* 선택 카드 강조 */
    if (S.sel) {
      Array.prototype.forEach.call(grid.querySelectorAll('.stock-card'), function (el) {
        el.classList.toggle('active', el.getAttribute('data-code') === S.sel);
      });
    }
    /* 핀 데코레이션 새로고침 */
    try { if (window.StrategyPins && window.StrategyPins.annotateTab) window.StrategyPins.annotateTab('env'); } catch (e) { /* */ }
  }

  function renderLiveParts() {
    renderHead();
    renderStatus();
    if (S.filter === 'hit' || S.filter === 'near' || S.filter === 'all') renderList();
  }

  function renderRule() {
    var tbl = $('envTierTable');
    if (!tbl) return;
    var p = S.sel ? planOf(null, S.sel) : null;
    var head = '<tr><th>단계</th><th>가격</th><th>비중</th><th>기준</th></tr>';
    if (!p) {
      tbl.innerHTML = head + '<tr><td colspan="4" style="color:#94a3b8">종목을 선택하면 이 종목의 3분할 가격표가 나옵니다.</td></tr>';
      return;
    }
    tbl.innerHTML = head +
      '<tr><td>1차</td><td style="color:' + COL.b1 + ';font-weight:800">' + nf(p.b1) + '</td><td>40%</td><td>엔벨로프 하단선</td></tr>' +
      '<tr><td>2차</td><td style="color:' + COL.b2 + ';font-weight:800">' + nf(p.b2) + '</td><td>30%</td><td>1차 대비 ' + p.step + '% (원칙 −7~−10%)</td></tr>' +
      '<tr><td>3차</td><td style="color:' + COL.b3 + ';font-weight:800">' + nf(p.b3) + '</td><td>30%</td><td>2차 대비 ' + p.step + '% (원칙 −7~−10%)</td></tr>' +
      '<tr><td>손절</td><td style="color:' + COL.stop + ';font-weight:800">' + nf(p.stop) + '</td><td>전량</td><td>3차 대비 −5%</td></tr>' +
      '<tr><td>익절 1</td><td style="color:' + COL.tp + ';font-weight:800">' + nf(p.tp1) + '</td><td>절반</td><td>1차 +7%</td></tr>' +
      '<tr><td>익절 2</td><td style="color:#c4b5fd;font-weight:800">' + nf(p.ma20Exit) + '</td><td>잔여</td><td>20일선 도달/돌파</td></tr>' +
      '<tr><td>계획 평단</td><td style="color:#7dd3fc;font-weight:800">' + nf(p.avg) + '</td><td>100%</td><td>40/30/30 가중</td></tr>';
  }

  function renderCalc() {
    var out = $('envCalcOut');
    if (!out) return;
    var p = S.sel ? planOf(null, S.sel) : null;
    if (!p) { out.innerHTML = '<div class="calc-res-item"><div class="calc-res-title">종목을 먼저 선택하세요</div><div class="calc-res-val">—</div></div>'; return; }
    var cap = num(S.cap) || 0;
    var a1 = cap * 0.4, a2 = cap * 0.3, a3 = cap * 0.3;
    var q1 = p.b1 ? Math.floor(a1 / p.b1) : 0;
    var q2 = p.b2 ? Math.floor(a2 / p.b2) : 0;
    var q3 = p.b3 ? Math.floor(a3 / p.b3) : 0;
    var qt = q1 + q2 + q3;
    var cost = q1 * p.b1 + q2 * p.b2 + q3 * p.b3;
    var avg = qt ? cost / qt : 0;
    var stopLoss = qt ? (p.stop - avg) * qt : 0;
    var tpGain = qt ? (p.tp1 - avg) * Math.floor(qt / 2) : 0;
    out.innerHTML = [
      '<div class="calc-res-item"><div class="calc-res-title">1차 40% (' + nf(p.b1) + '원)</div><div class="calc-res-val">' + nf(a1) + '원</div><div class="calc-res-sub">' + nf(q1) + '주</div></div>',
      '<div class="calc-res-item"><div class="calc-res-title">2차 30% (' + nf(p.b2) + '원)</div><div class="calc-res-val" style="color:#22c55e">' + nf(a2) + '원</div><div class="calc-res-sub">' + nf(q2) + '주</div></div>',
      '<div class="calc-res-item"><div class="calc-res-title">3차 30% (' + nf(p.b3) + '원)</div><div class="calc-res-val" style="color:#14b8a6">' + nf(a3) + '원</div><div class="calc-res-sub">' + nf(q3) + '주</div></div>',
      '<div class="calc-res-item"><div class="calc-res-title">3차까지 체결 평단</div><div class="calc-res-val" style="color:#7dd3fc">' + nf(avg) + '원</div><div class="calc-res-sub">' + nf(qt) + '주 · ' + nf(cost) + '원</div></div>',
      '<div class="calc-res-item"><div class="calc-res-title">손절(3차 −5%) 시 손실</div><div class="calc-res-val" style="color:#fda4af">' + nf(stopLoss) + '원</div><div class="calc-res-sub">' + pct(avg ? (p.stop / avg - 1) * 100 : null) + '</div></div>',
      '<div class="calc-res-item"><div class="calc-res-title">+7% 절반 익절 시</div><div class="calc-res-val" style="color:#c4b5fd">+' + nf(tpGain) + '원</div><div class="calc-res-sub">' + nf(p.tp1) + '원 × ' + nf(Math.floor(qt / 2)) + '주</div></div>'
    ].join('');
  }

  /* ------------------------------------------------------------- 차트 */
  function chartLevels() {
    var p = S.sel ? planOf(null, S.sel) : null;
    if (!p) return [];
    var out = [];
    function add(v, label, short, color, opt) {
      if (!isNum(v) || v <= 0) return;
      var o = { v: v, label: label, short: short, color: color };
      if (opt) { if (opt.dash) o.dash = opt.dash; if (opt.line === false) o.line = false; if (opt.alpha != null) o.alpha = opt.alpha; }
      out.push(o);
    }
    add(p.ma20, '20일선', 'MA20', COL.ma, { line: false });
    add(p.b1, '1차 하단선(40%)', '1차', COL.b1);
    add(p.b2, '2차 −' + Math.abs(p.step) + '%', '2차', COL.b2, { dash: [4, 3] });
    add(p.b3, '3차', '3차', COL.b3, { dash: [3, 3], alpha: 0.8 });
    add(p.stop, '손절(3차 −5%)', '손절', COL.stop, { dash: [2, 2] });
    add(p.tp1, '익절 +7%', '+7%', COL.tp, { dash: [5, 3] });
    return out;
  }

  function renderChart(force) {
    var host = $('envChartHost');
    if (!host) return;
    var msg = $('envChartMsg');
    if (!window.UCX || typeof window.UCX.mount !== 'function') {
      host.innerHTML = '<div style="font-size:11px;color:#fbbf24;padding:10px 2px">차트 엔진(UCX)을 불러오지 못했습니다 — 페이지를 새로고침해 주세요.</div>';
      return;
    }
    var code = S.sel;
    if (!code) {
      host.innerHTML = '<div style="font-size:11.5px;color:#94a3b8;padding:16px 4px;line-height:1.7">' +
        '종목 카드를 누르면 20일선·엔벨로프 하단선과 1·2·3차 매수선이 표시된 확대 차트가 열립니다.</div>';
      if (msg) msg.textContent = '종목을 선택하면 일봉 500봉을 받아 차트를 그립니다.';
      S.chart = null;
      S.chartCode = null;
      return;
    }
    /* 일봉은 /api/stock-chart 실측 500봉만 그린다 — 종가 20개만 아는 상태에서 평평한 봉을 그리지 않는다 */
    if (!S.chart || S.chartCode !== code || force) {
      host.innerHTML = '';
      S.chart = window.UCX.mount(host, {
        id: 'envtab',
        title: '📊 실시간 캔들 & 엔벨로프',
        sub: '(MA20 · 하단선 −20% · 1·2·3차 타점)',
        height: 320,
        def: 120,
        mas: [20],
        fibSide: 'left',
        hideHandles: true,
        levels: function () { return chartLevels(); },
        /* 엔벨로프 ±20% 밴드 — 2026-12-04 "선 좀 진하게": 굵기 1.9px·거의 불투명한 하늘색·옅은 채움.
           종가베팅(±10%)은 cfg.band 를 주지 않아 기존(1px·보라 0.55) 그대로다. */
        band: { period: 20, pct: 0.2, color: 'rgba(56,189,248,0.92)', fill: 'rgba(56,189,248,0.055)', lineWidth: 1.9, dash: [5, 3] },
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
            if (msg) msg.textContent = '일봉을 불러오지 못했습니다 — 종목을 다시 누르거나 잠시 뒤 새로고침해 주세요(차트·타점은 위 수치 기준).';
            return;
          }
          try {
            S.chart.setData(arr);
            S.chart.setPeriod(120);
            if (msg) msg.textContent = '일봉 ' + arr.length + '봉 · 마지막 봉 ' + (arr[arr.length - 1].d || '') + ' · 점선 = 엔벨로프 ±20% / 실선 = 1·2·3차·손절·익절';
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
    renderCalc();
    renderList();
    try { if (window.EnvelopeTab) window.EnvelopeTab.sel = S.sel; } catch (e) { /* */ }
    if (openModal) {
      try {
        if (window.StratDetail && typeof window.StratDetail.open === 'function') window.StratDetail.open('env', S.sel);
      } catch (e) { /* 모달 실패해도 탭 차트는 보인다 */ }
    }
    return true;
  }

  /* 종목 조회 — 유니버스 밖이면 실측 일봉으로 MA20·하단선을 계산해 임시 행으로 추가 */
  function search() {
    var q = $('envQuery');
    var st = $('envQuerySt');
    var v = q ? String(q.value || '').trim() : '';
    if (!v) { if (st) st.textContent = '종목명 또는 6자리 코드를 입력하세요.'; return; }
    if (st) st.textContent = '🔎 ' + v + ' — 실측 일봉으로 20일선·하단선을 계산하는 중…';
    var hitRow = null;
    var list = rows();
    for (var i = 0; i < list.length; i++) {
      if (list[i].code === v || list[i].name === v || (v.length >= 2 && list[i].name && list[i].name.indexOf(v) >= 0)) { hitRow = list[i]; break; }
    }
    if (hitRow) {
      S.sel = hitRow.code;
      if (st) st.textContent = '✅ ' + hitRow.name + ' — 코스피200 유니버스에서 찾았습니다.';
      select(hitRow.code, false);
      return;
    }
    if (!window.fetch) return;
    fetch(CHART_URL + '?q=' + encodeURIComponent(v) + '&count=120', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || j.ok !== true || !j.candles || j.candles.length < 20) {
          if (st) st.textContent = '❌ ' + v + ' — 종목을 찾지 못했거나 일봉이 20봉 미만입니다(가짜 값은 만들지 않습니다).';
          return;
        }
        var cs = j.candles;
        var closes = cs.map(function (c) { return Number(c.c != null ? c.c : c.close); }).filter(function (n) { return isFinite(n); });
        var last20 = closes.slice(-20);
        var ma20 = last20.reduce(function (a, b) { return a + b; }, 0) / last20.length;
        var band = ma20 * 0.8;
        var price = j.current && isNum(j.current.price) ? j.current.price : last20[last20.length - 1];
        var row = {
          code: j.code, name: j.name || j.code,
          price: price,
          changePct: j.current && isNum(j.current.changePct) ? j.current.changePct : null,
          valueEok: null, ma20: Math.round(ma20 * 10) / 10, band: Math.round(band * 10) / 10,
          gapPct: Math.round((price / band - 1) * 10000) / 100,
          basisDate: cs[cs.length - 1].date || null,
          marketCapEok: null,
          candles20: last20.map(function (c, idx) { return [String(cs[cs.length - 20 + idx].date || ''), c]; })
        };
        S.extra[j.code] = row;
        if (st) st.textContent = '✅ ' + row.name + ' — 실측 일봉 20개(MA20 ' + nf(row.ma20) + '원)로 계산했습니다. 코스피200 밖 종목입니다.';
        select(j.code, false);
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
    /* 숨은 상태에서 만든 캔버스는 폭이 0이라 다시 붙인다 */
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
      if (Date.now() - S.lastLoad > 600000) refresh(false);   /* 스캔 파일은 10분에 한 번만 다시 확인 */
    }, LIVE_MS);
  }

  function onHide() {
    S.on = false;
    if (S.timer) { clearInterval(S.timer); S.timer = null; }
  }

  function boot() {
    loadUi();
    if ($('tabEnvelope')) {
      ensureShell();
      /* 탭을 열기 전이라도 데이터·실시간을 미리 받아 첫 화면이 빈손이 아니게 */
      if (document.visibilityState === 'visible') {
        fetchData().then(function () {
          if (S.sel) return;
          var hit = hits();
          var first = hit.length ? hit[0] : nearList(1)[0];
          if (first) { S.sel = first.code; }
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
  window.addEventListener('load', function () { if (!S.mounted && $('tabEnvelope')) { ensureShell(); renderAll(); } });

  window.EnvelopeTab = {
    version: VERSION,
    onShow: onShow,
    onHide: onHide,
    refresh: refresh,
    render: renderAll,
    selectStock: select,
    getStocks: rows,
    planOf: function (code) { return planOf(null, code); },
    indexInfo: function () { return S.data ? S.data.index : null; },
    step: function () { return S.step; },
    state: function () {
      return {
        on: S.on, loaded: !!S.data, sel: S.sel, step: S.step, filter: S.filter,
        rows: rows().length, hits: hits().length, liveAt: S.liveAt,
        basis: S.data ? S.data.basisLabel : null, msg: S.msg
      };
    }
  };
})();
