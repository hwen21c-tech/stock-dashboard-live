/* ============================================================================
   🎯 RN존 · 신정재 — 카드 클릭 → 확대 차트 + 재료·설명 모달 (strat-detail-modal.js)
   ----------------------------------------------------------------------------
   · 사용자 요청(2026-11-26): "만쥬·비중법사·홍인기는 차트 누르면 확대되면서
     차트와 맞는 재료 등 설명이 나오는데, 신정재와 RN존은 달라 유사하게 수정."
   · 만쥬(ManjuDetail)·비중법사(#chartModal)·홍인기(#hiChartModal)와 같은 흐름으로,
     카드를 누르면 그 자리에서 [확대 차트 + 이 종목의 판정 근거·재료·뉴스]가 한 화면에 열린다.
   · 각 탭이 이미 들고 있는 차트 DOM(#tabRnzone .chart-section / #tabJongbe main.chart-panel)을
     이 모달 안으로 '옮겨서' 그대로 쓴다 — 줌·팬·타점·6대 팁·KRX 안전도 로직을 다시 만들지 않는다.
     (탭 본문에서는 빠지므로 화면은 [실시간 박스] → [종목 카드] → [원칙·도해] 로 정리된다)
   · 뉴스는 /api/stock-live?code=…&news=1 (네이버 증권 종목뉴스) 실측만 표시하고,
     없거나 실패하면 '미확인'이라고 적는다 — 추정·생성 금지.
   · 정적 Pages에서는 live-static-api.js 가 /api/* 를 동적 오리진으로 넘겨 준다(같은 경로 사용).
   ========================================================================== */
(function () {
  'use strict';
  if (window.StratDetail) return;

  var PANEL_SEL = {
    rn: '#tabRnzone .chart-section',
    jb: '#tabJongbe main.chart-panel'
  };
  var TAB_SEL = { rn: '#tabRnzone', jb: '#tabJongbe', env: '#tabEnvelope' };
  var LAYOUT_SEL = { rn: '#tabRnzone .dashboard-grid', jb: '#tabJongbe .main-layout' };

  var box = null, els = {}, cur = { kind: null, code: null }, seq = 0, suppress = false;
  var nodes = {}, holds = {};
  var ucx = null, ucxSeq = 0;      /* ③ 확대 차트 — 만쥬·비중법사·홍인기와 같은 UCX 공용 차트 */

  /* ---------------------------------------------------------------- 유틸 */
  function esc(v) {
    return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { return (typeof v === 'number' && isFinite(v)) ? v : null; }
  function nf(v) {
    var n = num(v);
    return n === null ? '—' : Math.round(n).toLocaleString('ko-KR');
  }
  function pct(v, d) {
    var n = num(v);
    if (n === null) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(d === undefined ? 2 : d) + '%';
  }
  function won(v) { var n = num(v); return n === null ? '—' : Math.round(n).toLocaleString('ko-KR') + '원'; }
  function eok(v) {
    var n = num(v);
    if (n === null) return '—';
    if (Math.abs(n) >= 10000) return (n / 10000).toFixed(2) + '조';
    return Math.round(n).toLocaleString('ko-KR') + '억';
  }
  function colorOf(v) { var n = num(v); return n === null ? '#94a3b8' : (n > 0 ? '#f43f5e' : (n < 0 ? '#38bdf8' : '#94a3b8')); }
  function isOpen() { return !!(box && box.style.display === 'block'); }

  /* ---------------------------------------------------------------- CSS */
  function css() {
    if (document.getElementById('sdmCss')) return;
    var st = document.createElement('style');
    st.id = 'sdmCss';
    st.textContent = [
      '#stratDetailModal{position:fixed;inset:0;z-index:22000;display:none;background:rgba(2,6,23,0.86);',
      '  -webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px);overflow-y:auto;-webkit-overflow-scrolling:touch;padding:8px}',
      '#stratDetailModal .sdm-panel{max-width:780px;margin:8px auto 28px;background:#0b1220;border:1px solid #334155;',
      '  border-radius:12px;box-shadow:0 14px 44px rgba(0,0,0,0.6);overflow:hidden}',
      '#stratDetailModal .sdm-head{display:flex;justify-content:space-between;align-items:flex-start;gap:8px;',
      '  padding:10px 12px;background:linear-gradient(135deg,#0f172a,#1e293b);border-bottom:1px solid #334155;position:sticky;top:0;z-index:3}',
      '#stratDetailModal .sdm-title{font-size:14px;font-weight:900;color:#fff;word-break:keep-all;line-height:1.35}',
      '#stratDetailModal .sdm-sub{font-size:10.5px;color:#94a3b8;margin-top:2px;line-height:1.45}',
      '#stratDetailModal .sdm-x{flex:0 0 auto;background:rgba(148,163,184,0.15);border:1px solid #475569;color:#e2e8f0;',
      '  border-radius:8px;padding:5px 10px;font-size:11.5px;font-weight:800;cursor:pointer}',
      '#stratDetailModal .sdm-body{padding:10px 10px 12px;display:flex;flex-direction:column;gap:9px}',
      '#stratDetailModal .sdm-sec{background:#0f172a;border:1px solid #1e293b;border-radius:9px;padding:8px 10px}',
      '#stratDetailModal .sdm-h{font-size:11.5px;font-weight:900;color:#a5b4fc;margin-bottom:5px;display:flex;',
      '  justify-content:space-between;align-items:baseline;gap:6px;flex-wrap:wrap}',
      '#stratDetailModal .sdm-h .s{font-size:9.5px;color:#64748b;font-weight:700}',
      '#stratDetailModal .sdm-t{font-size:11px;color:#cbd5e1;line-height:1.6;word-break:keep-all}',
      '#stratDetailModal .sdm-r{display:flex;justify-content:space-between;align-items:baseline;gap:8px;',
      '  padding:2px 0;border-bottom:1px dashed rgba(148,163,184,0.12);font-size:10.5px;line-height:1.5}',
      '#stratDetailModal .sdm-r .k{color:#94a3b8;white-space:nowrap}',
      '#stratDetailModal .sdm-r .v{color:#e2e8f0;font-weight:800;text-align:right;min-width:0;word-break:keep-all}',
      /* ②·④ 만쥬식 둥근 다크 카드 — 좌측 회색 라벨 · 우측 강조값 */
      '#stratDetailModal .sdm-rows{border:1px solid rgba(148,163,184,0.18);background:rgba(15,23,42,0.65);',
      '  border-radius:12px;padding:8px 12px}',
      '#stratDetailModal .sdm-rows .sdm-r:last-child{border-bottom:0}',
      '#stratDetailModal .sdm-tagrow{display:flex;flex-wrap:wrap;gap:5px;margin-top:7px}',
      '#stratDetailModal .sdm-tag{background:rgba(99,102,241,0.2);color:#c7d2fe;border:1px solid rgba(99,102,241,0.45);',
      '  border-radius:4px;padding:1px 6px;font-size:10px;font-weight:800}',
      '#stratDetailModal .sdm-note{font-size:9.5px;color:#64748b;line-height:1.5;margin-top:5px}',
      '#stratDetailModal .sdm-tip{background:rgba(15,23,42,0.65);border:1px solid rgba(148,163,184,0.18);',
      '  border-radius:8px;padding:6px 9px;margin-top:5px}',
      '#stratDetailModal .sdm-news a{color:#e2e8f0;text-decoration:none}',
      '#stratDetailModal .sdm-news .it{display:flex;gap:6px;align-items:flex-start;padding:2px 0;font-size:11px;line-height:1.55}',
      '#stratDetailModal .sdm-news .n{color:#64748b;font-weight:800;flex:0 0 auto}',
      '#stratDetailModal .sdm-news .m{color:#64748b;font-size:9.5px;font-weight:700}',
      '#stratDetailModal .sdm-foot{display:flex;gap:6px;flex-wrap:wrap;padding:9px 10px;border-top:1px solid #1e293b;background:#0b1120}',
      '#stratDetailModal .sdm-btn{background:#1e293b;border:1px solid #475569;color:#e2e8f0;border-radius:7px;',
      '  padding:6px 10px;font-size:11px;font-weight:800;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}',
      '#stratDetailModal .sdm-btn.pri{background:#0284c7;border-color:#38bdf8;color:#fff}',
      '#stratDetailModal .sdm-btn.warn{background:rgba(251,191,36,0.14);border-color:rgba(251,191,36,0.5);color:#fcd34d}',
      /* 옮겨 온 차트 패널 — 모달 폭에 맞춰 여백만 정리한다(차트 코드는 손대지 않음) */
      '#stratDetailModal .chart-section{padding:8px;background:#0b1220;border:0;border-radius:0}',
      '#stratDetailModal main.chart-panel{padding:8px;background:transparent;border:0;border-radius:0;backdrop-filter:none}',
      /* ── 차트 박스 ────────────────────────────────────────────────────────────
         탭 안에서만 유효하던 #tabRnzone .chart-wrapper / #tabJongbe .canvas-container 의
         position·overflow·배경까지 모달로 가져온다(옮겨 오면 그 서식이 사라진다). */
      '#stratDetailModal .chart-wrapper{position:relative;width:100%;height:300px;background:#05070a;',
      '  border-radius:8px;border:1px solid #1a2336;overflow:hidden}',
      '#stratDetailModal .canvas-container{position:relative;width:100%;height:300px;border-radius:10px;',
      '  background:#060910;overflow:hidden;cursor:crosshair}',
      /* 🔧 2026-11-26 수리 — 캔버스는 반드시 박스를 꽉 채운다.
         탭 스코프 서식(#tabRnzone canvas / #tabJongbe canvas)이 모달 안에서는 사라져,
         캔버스가 내부 해상도(px×dpr) 그대로 깔려 2~3배 확대되고 왼쪽 라벨이 거대해지고
         캔들이 아래로 잘렸다. 여기서 100%를 못 박아 어떤 경로로 옮겨 와도 같게 만든다. */
      '#stratDetailModal .chart-wrapper>canvas,#stratDetailModal .canvas-container>canvas,',
      '#stratDetailModal canvas#candlestickCanvas,#stratDetailModal canvas#candleChart{',
      '  width:100%!important;height:100%!important;display:block}',
      /* 탭 안에서만 유효하던 #tabJongbe 스코프 서식 — 패널이 모달로 옮겨져도 같은 모양이 되게 이식 */
      '#stratDetailModal .chart-toolbar{display:flex;justify-content:space-between;align-items:center;gap:8px;',
      '  flex-wrap:wrap;background:rgba(0,0,0,0.25);padding:6px 10px;border-radius:10px;',
      '  border:1px solid rgba(255,255,255,0.04);margin-bottom:6px}',
      '#stratDetailModal .chart-legend{display:flex;flex-wrap:wrap;gap:5px 12px;align-items:center;',
      '  font-size:10.5px;font-weight:700;color:#cbd5e1;line-height:1.4}',
      '#stratDetailModal .chart-legend .legend-item{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}',
      '#stratDetailModal .chart-legend .dot{width:8px;height:8px;border-radius:50%;display:inline-block;flex:0 0 auto}',
      '#stratDetailModal .ctrl-btns{display:flex;gap:4px;flex-wrap:wrap}',
      '#stratDetailModal .cbtn{width:30px;height:30px;border-radius:6px;border:1px solid rgba(255,255,255,0.1);',
      '  background:rgba(255,255,255,0.08);color:#f1f5f9;font-size:12px;font-weight:700;cursor:pointer;',
      '  display:flex;align-items:center;justify-content:center}',
      '#stratDetailModal .cbtn:hover{background:rgba(255,255,255,0.18)}',
      /* RN존 차트 툴바 버튼(.tool-btn)도 같은 다크 톤으로 — 흰 기본 버튼이 나오지 않게 */
      '#stratDetailModal .chart-tools{display:flex;gap:4px;flex-wrap:wrap;align-items:center}',
      '#stratDetailModal .tool-btn,#stratDetailModal .chart-toolbar button{background:#1e293b;color:#e2e8f0;',
      '  border:1px solid #334155;border-radius:8px;padding:5px 10px;font-size:12px;font-weight:800;cursor:pointer;',
      '  line-height:1.2;min-width:30px}',
      '#stratDetailModal .tool-btn:hover,#stratDetailModal .chart-toolbar button:hover{background:#3b82f6;color:#fff}',
      '#stratDetailModal .chart-tooltip{display:none}',
      /* 탭 안에서 중복되던 헤더·상태칩은 모달 머리·②가 대신한다 */
      '#stratDetailModal .chart-section>.chart-header{display:none}',
      '#stratDetailModal .rn-status-bar{display:none}',
      '#stratDetailModal .su-sec-h{display:none}',
      '#stratDetailModal .stock-info-bar{display:none}',
      '#stratDetailModal #jongbeDateBadge{display:none}',
      '#stratDetailModal .su-chart-legend{display:flex;flex-wrap:wrap;gap:5px 10px;align-items:center;',
      '  font-size:10.5px;font-weight:700;color:#94a3b8;margin:0 0 6px}',
      '#stratDetailModal .su-chart-legend .it{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}',
      '#stratDetailModal .su-chart-legend .dash{width:12px;height:0;border-top:2px dashed currentColor;display:inline-block}',
      '#stratDetailModal .tactical-box{display:none}',
      '#stratDetailModal .tactical-header{display:flex;justify-content:space-between;align-items:center;gap:6px;',
      '  flex-wrap:wrap;font-size:11.5px;font-weight:800;color:#38bdf8}',
      '#stratDetailModal .tactical-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));',
      '  gap:8px;align-items:start}',
      '#stratDetailModal .t-item{background:rgba(0,0,0,0.3);padding:8px 10px;border-radius:8px;',
      '  border-left:3px solid rgba(255,255,255,0.2);min-width:0}',
      '#stratDetailModal .t-label{font-size:10px;color:#94a3b8;font-weight:700;margin-bottom:3px}',
      '#stratDetailModal .t-val{font-size:11px;color:#f1f5f9;line-height:1.45;font-weight:500;word-break:keep-all}',
      '@media (max-width:430px){',
      '  #stratDetailModal{padding:6px}',
      '  #stratDetailModal .sdm-panel{margin:4px auto 18px}',
      '  #stratDetailModal .chart-wrapper{height:280px}',
      '  #stratDetailModal .canvas-container{height:280px}',
      '  #stratDetailModal .chart-legend{font-size:10px;gap:4px 10px}',
      '  #stratDetailModal .sdm-title{font-size:13px}',
      '  #stratDetailModal .tactical-grid{grid-template-columns:minmax(0,1fr)}',
      '  #stratDetailModal .t-item{grid-column:auto !important}',
      '}',
      /* 차트 패널이 모달로 빠진 뒤 남은 탭 레이아웃 — 목록이 폭을 다 쓴다 */
      '#tabJongbe .main-layout.sdm-solo{grid-template-columns:minmax(0,1fr)}',
      '#tabRnzone .dashboard-grid.sdm-solo{display:flex;flex-direction:column}',
      '#stratDetailModal #sdmNamTf .ucx-p{background:#1e293b;color:#cbd5e1;border:1px solid #334155;border-radius:6px;padding:3px 9px;font-size:11px;font-weight:800;cursor:pointer}',
      '#stratDetailModal #sdmNamTf .ucx-p.on{background:rgba(34,197,94,0.18);color:#86efac;border-color:#22c55e}'
    ].join('\n');
    document.head.appendChild(st);
  }

  /* --------------------------------------------------------------- DOM */
  function ensure() {
    if (box) return;
    css();
    box = document.createElement('div');
    box.id = 'stratDetailModal';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', '전략 종목 상세');
    box.innerHTML =
      '<div class="sdm-panel">' +
        '<div class="sdm-head">' +
          '<div style="min-width:0"><div class="sdm-title" id="sdmTitle">—</div>' +
          '<div class="sdm-sub" id="sdmSub">—</div></div>' +
          '<button type="button" class="sdm-x" id="sdmClose" aria-label="닫기">✕ 닫기</button>' +
        '</div>' +
        '<div class="sdm-body">' +
          /* ① 오늘 상승 이유 → ② 핵심 지표 → ③ 확대 차트 → ④ 추가 상세·계산기 (만쥬 모달 순서) */
          '<div id="sdmNews" class="sdm-sec sdm-news"></div>' +
          '<div id="sdmFacts"></div>' +
          '<section class="sdm-sec sdm-chart">' +
            '<div class="sdm-h"><span>③. 확대 실전 차트</span>' +
            '<span class="s" id="sdmChartNote">기간·줌·피보나치 · 전략선</span></div>' +
            '<div id="sdmUcx"></div>' +
            '<div id="sdmHost"></div>' +
          '</section>' +
          '<div id="sdmRule"></div>' +
          '<div id="sdmExtra"></div>' +
        '</div>' +
        '<div class="sdm-foot" id="sdmFoot"></div>' +
      '</div>';
    document.body.appendChild(box);
    els.title = box.querySelector('#sdmTitle');
    els.sub = box.querySelector('#sdmSub');
    els.host = box.querySelector('#sdmHost');
    els.facts = box.querySelector('#sdmFacts');
    els.news = box.querySelector('#sdmNews');
    els.rule = box.querySelector('#sdmRule');
    els.extra = box.querySelector('#sdmExtra');
    els.chartNote = box.querySelector('#sdmChartNote');
    els.foot = box.querySelector('#sdmFoot');
    els.ucx = box.querySelector('#sdmUcx');
    box.querySelector('#sdmClose').addEventListener('click', close);
    box.addEventListener('click', function (e) { if (e.target === box) close(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && isOpen()) close();
    });
    window.addEventListener('resize', function () { if (isOpen()) redraw(); });
  }

  /* --------------------------------------------------------- 패널 이동 */
  function holdOf(kind) {
    if (!holds[kind]) {
      var d = document.createElement('div');
      d.id = 'sdmHold-' + kind;
      d.style.display = 'none';
      document.body.appendChild(d);
      holds[kind] = d;
    }
    return holds[kind];
  }
  function panelOf(kind, cacheOnly) {
    if (nodes[kind] && document.body.contains(nodes[kind])) return nodes[kind];
    if (cacheOnly) return null;
    var el = document.querySelector(PANEL_SEL[kind]);
    if (el) nodes[kind] = el;
    return nodes[kind] || null;
  }

  /* 탭 본문에서 차트 패널을 떼어 숨은 보관함으로 — 메인 화면은 목록만 남는다 */
  function detach(kind) {
    var el = panelOf(kind);
    if (!el) return false;
    holdOf(kind).appendChild(el);
    var lay = LAYOUT_SEL[kind] ? document.querySelector(LAYOUT_SEL[kind]) : null;
    if (lay) lay.classList.add('sdm-solo');
    return true;
  }

  /* ------------------------------------------------------------- 그리기 */
  /* 한 번 그리기 — 두 엔진 모두 '지금 컨테이너의 CSS 박스'를 실측해 캔버스 해상도를 다시 맞춘다 */
  function drawNow() {
    var kind = cur.kind;
    /* 🆕 통합 차트(UCX)로 그리는 중이면 그 차트만 다시 그린다 */
    if (ucx) { try { ucx.redraw(); return; } catch (eU) { /* 아래 레거시 경로 */ } }
    try {
      if (kind === 'rn' && window.RnZone) { if (window.RnZone.resize) window.RnZone.resize(); if (window.RnZone.draw) window.RnZone.draw(); }
      if (kind === 'jb' && window.Jongbe) { if (window.Jongbe.resize) window.Jongbe.resize(); if (window.Jongbe.render) window.Jongbe.render(); }
    } catch (e) { /* 차트 엔진 미준비 — 다음 틱에 다시 */ }
  }
  /* 패널을 막 옮겨 온 직후에는 레이아웃이 아직 확정되지 않아 clientWidth/Height 가 0이거나
     이전 크기로 남는다. rAF(레이아웃 확정 직후) + 몇 차례 재시도로 그린다(2026-11-26 수리). */
  function redraw() {
    var run = function () { if (isOpen()) drawNow(); };
    if (window.requestAnimationFrame) requestAnimationFrame(function () { run(); setTimeout(run, 60); });
    setTimeout(run, 40);
    setTimeout(run, 260);
    observeHost();
  }
  /* 모달 폭·높이가 바뀌면(회전·분할 화면·뉴스 로딩으로 높이 변동) 같은 비율로 다시 그린다 */
  var ro = null;
  function observeHost() {
    if (ro || !window.ResizeObserver || !els.host) return;
    try {
      ro = new ResizeObserver(function () {
        if (!isOpen()) return;
        if (window.requestAnimationFrame) requestAnimationFrame(function () { if (isOpen()) drawNow(); });
        else drawNow();
      });
      ro.observe(els.host);
    } catch (e) { ro = null; }
  }

  function stockOf(kind, code) {
    var list = null;
    try {
      if (kind === 'rn' && window.RnZone && window.RnZone.getStocks) list = window.RnZone.getStocks();
      if (kind === 'jb' && window.Jongbe && window.Jongbe.getStocks) list = window.Jongbe.getStocks();
      if (kind === 'env' && window.EnvelopeTab && window.EnvelopeTab.getStocks) list = window.EnvelopeTab.getStocks();
      if (kind === 'nam' && window.NamseokTab && window.NamseokTab.getStocks) list = window.NamseokTab.getStocks();
    } catch (e) { list = null; }
    var arr = list || [];
    for (var i = 0; i < arr.length; i++) if (arr[i] && arr[i].code === code) return arr[i];
    return null;
  }

  /* 만쥬 모달과 같은 ① ② ③ ④ 번호 머리 — no 를 넘기면 '①.' 형태로 붙는다 */
  function sec(no, title, inner, note) {
    var head = no ? no + '. ' + title : title;
    return '<section class="sdm-sec"><div class="sdm-h"><span>' + head + '</span>' +
      (note ? '<span class="s">' + note + '</span>' : '') + '</div>' + inner + '</section>';
  }
  function row(k, v) {
    return '<div class="sdm-r"><span class="k">' + k + '</span><span class="v">' + v + '</span></div>';
  }
  /* ② 핵심 지표는 만쥬 '캔들 상태'처럼 둥근 다크 카드 한 장에 담는다 */
  function rowcard(inner) {
    return '<div class="sdm-rows">' + inner + '</div>';
  }

  /* ------------------------------------------------------------- 뉴스 */
  /* ① 오늘 상승 이유(재료·뉴스) — 만쥬 모달처럼 최상단. 테마·재료 근거는
     이미 있는 값(신정재 6대 팁의 재료 항목 / RN존 자동선정 사유)만 쓰고 새로 만들지 않는다. */
  function materialBlock(kind, s) {
    if (!s) return '';
    if (kind === 'jb') {
      var m = null;
      (s.tips || []).forEach(function (t) { if (t && t.key === 'material') m = t; });
      if (!m) return '';
      return '<div class="sdm-r" style="border-bottom:0;"><span class="k">테마·재료 근거</span>' +
        '<span class="v" style="color:' + (m.pass ? '#6ee7b7' : '#fca5a5') + ';">' +
        (m.pass ? '✅ 충족' : '⬜ 미충족') + '</span></div>' +
        '<div class="sdm-note">' + esc(m.evidence || '') + '</div>';
    }
    var parts = [];
    if (s.pickReason) parts.push(s.pickReason);
    if (s.zoneText) parts.push(s.zoneText);
    if (!parts.length) return '';
    return '<div class="sdm-r" style="border-bottom:0;"><span class="k">자동선정 사유</span>' +
      '<span class="v">' + esc(s.category ? (({ touch_lower: '하단 RN 터치', near_lower: '하단 RN 근접',
        touch_upper: '상단 RN 터치', upper: '상단 RN 근접', search: '실시간 조회', above_top: '최상단 위' })[s.category] || '') : '') + '</span></div>' +
      '<div class="sdm-note">' + esc(parts.join(' · ')) + '</div>';
  }

  function renderNews(kind, code, s) {
    var my = ++seq;
    els.news.style.display = 'block';
    var head = '<div class="sdm-h"><span>①. 오늘 상승 이유 (재료 · 뉴스)</span>' +
      '<span class="s">네이버 증권 종목뉴스 (실측)</span></div>';
    els.news.innerHTML = head + '<div class="sdm-t" style="color:#64748b;">조회 중…</div>';
    var mat = materialBlock(kind, s);
    fetch('/api/stock-live?code=' + encodeURIComponent(code) + '&news=1', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (my !== seq) return;
        if (!j || j.ok !== true) throw new Error('bad');
        var items = j.news || [];
        if (!items.length) {
          els.news.innerHTML = head +
            '<div class="sdm-t" style="color:#94a3b8;">오늘 종목 뉴스가 확인되지 않았습니다 — <b style="color:#fbbf24;">재료 미확인</b>' +
            ' (차트·수급만으로 판단)</div>' + (mat ? rowcard(mat) : '');
          return;
        }
        var html = items.slice(0, 3).map(function (n, i) {
          var when = n.isToday ? (n.time || '') : ((n.date || '') + ' ' + (n.time || '')).trim();
          var meta = [when, n.press].filter(Boolean).join(' · ');
          var title = esc(n.title);
          var body = n.url
            ? '<a href="' + esc(n.url) + '" target="_blank" rel="noopener">' + title + '</a>'
            : title;
          return '<div class="it"><span class="n">' + (i + 1) + '</span><span>' + body +
            (meta ? ' <span class="m">— ' + esc(meta) + '</span>' : '') + '</span></div>';
        }).join('');
        els.news.innerHTML = '<div class="sdm-h"><span>①. 오늘 상승 이유 (재료 · 뉴스)</span>' +
          '<span class="s">네이버 증권 · ' + items.length + '건</span></div>' +
          '<div>' + html + '</div>' + (mat ? '<div style="margin-top:7px;">' + rowcard(mat) + '</div>' : '');
      })
      .catch(function () {
        if (my !== seq) return;
        els.news.innerHTML = head +
          '<div class="sdm-t" style="color:#94a3b8;">뉴스 조회 실패 — <b style="color:#fbbf24;">미확인</b>' +
          ' (서버 응답 없음 · 차트·수급만으로 판단)</div>' + (mat ? rowcard(mat) : '');
      });
  }

  /* --------------------------------------------------------- 📉 엔벨로프 본문 */
  function renderEnv(s) {
    var p = envPlan(s);
    var price = num(s.price);
    var band = num(s.band), ma = num(s.ma20);
    var g = num(s.gapPct);
    var state = g === null ? '—' : (g <= 0 ? '🟢 하단선 이탈 (진입 후보)' : (g <= 3 ? '🟢 +3% 이내 근접 (진입 후보)' : '⚪ 하단선 위 — 대기'));
    var idx = null;
    try { if (window.EnvelopeTab && window.EnvelopeTab.indexInfo) idx = window.EnvelopeTab.indexInfo(); } catch (e) { idx = null; }

    var f = '';
    f += row('현재가', '<b style="color:' + colorOf(s.changePct) + ';">' + won(price) + ' ' + pct(s.changePct) + '</b>');
    f += row('상태', '<b>' + state + '</b>');
    f += row('20일선 (MA20)', '<b style="color:' + (ma ? '#f59e0b' : '#94a3b8') + ';">' + won(ma) + '</b>');
    f += row('엔벨로프 하단 (MA20 × 0.8)', '<b style="color:#38bdf8;">' + won(band) + '</b>');
    f += row('하단선 대비 이격', '<b style="color:' + (g === null ? '#94a3b8' : (g <= 0 ? '#4ade80' : (g <= 3 ? '#facc15' : '#cbd5e1'))) + ';">' + pct(g) + '</b>' +
      (price && band ? ' <span style="color:#94a3b8;">(' + nf(price - band) + '원)</span>' : ''));
    f += row('당일 거래대금', (num(s.valueEok) ? eok(s.valueEok) : '—'));
    if (num(s.marketCapEok) !== null) f += row('시가총액', eok(s.marketCapEok));
    f += row('20일선 산출', esc(s.basisDate || '—') + ' <span style="color:#94a3b8;">확정 종가 20개</span>');
    if (idx && num(idx.close) !== null) {
      f += row('지수 필터', '<b style="color:' + (idx.above60 ? '#6ee7b7' : '#fbbf24') + ';">코스피 ' + nf(idx.close) + 'pt · 60일선 ' + (idx.above60 ? '위' : '아래') + '</b>' +
        ' <span style="color:#94a3b8;">' + pct(idx.gapTo60Pct) + '</span>');
    }
    els.facts.innerHTML = sec('②', '핵심 지표 · 엔벨로프 상태', rowcard(f), '하단선 = MA20 × 0.80');

    var t = '';
    if (p) {
      t += row('1차 매수 (40%)', '<b style="color:#22c55e;">' + won(p.b1) + '</b> <span style="color:#94a3b8;">엔벨로프 하단선</span>');
      t += row('2차 매수 (30%)', '<b style="color:#16a34a;">' + won(p.b2) + '</b> <span style="color:#94a3b8;">1차 대비 ' + p.step + '% (원칙 −7~−10%)</span>');
      t += row('3차 매수 (30%)', '<b style="color:#0d9488;">' + won(p.b3) + '</b> <span style="color:#94a3b8;">2차 대비 ' + p.step + '%</span>');
      t += row('손절', '<b style="color:#ef4444;">' + won(p.stop) + '</b> <span style="color:#94a3b8;">3차 −5%</span>');
      t += row('익절 1 (절반)', '<b style="color:#a855f7;">' + won(p.tp1) + '</b> <span style="color:#94a3b8;">1차 +7%</span>');
      t += row('익절 2 (잔여)', '<b style="color:#c4b5fd;">' + won(p.ma20) + '</b> <span style="color:#94a3b8;">20일선 도달/돌파</span>');
      t += row('계획 평단 (40/30/30)', '<b style="color:#7dd3fc;">' + won(p.avg) + '</b>');
    }
    var r = '<div class="sdm-t">' +
      '① 코스피200 우량주를 20일선 기준 <b>하단선(−20%)</b>까지 기다립니다. 현재 이 종목은 하단선 ' + pct(g) + ' 지점입니다.<br>' +
      '② <b style="color:#22c55e;">하단선 +3% 이내 또는 이탈</b>일 때만 진입 후보 — 1차 40%를 하단선에 넣고, 2·3차는 −7~−10%씩 아래에 둡니다.<br>' +
      '③ 손절은 <b style="color:#ef4444;">3차 −5%</b>, 익절은 <b style="color:#a855f7;">+7%에서 절반</b> · 잔여는 20일선 돌파까지.<br>' +
      '④ 코스피가 60일선 아래인 약세/급락장에서는 <b>유증·적자·어닝쇼크</b> 공시를 먼저 확인하세요(이 화면은 개별 악재를 판정하지 않습니다).' +
      '</div>' +
      '<div class="sdm-t" style="margin-top:6px;color:#64748b;font-size:9.8px;">※ 20일선은 직전 확정 종가 20개로 계산하며 장중에는 오늘 봉을 빼고, 현재가·등락률·거래대금만 실시간입니다. ' +
      '2·3차 비중(각 30%)과 기본 간격(−8%)은 원전에 숫자가 없어 화면에서 조정 가능하게 둔 값입니다.</div>';
    els.rule.innerHTML = sec('④', '추가 상세 — 엔벨로프 3분할 타점', t + r, '성경호 엔벨로프(20, 20)');

    var foot = els.foot;
    foot.innerHTML = '<button type="button" class="sdm-btn pri" id="sdmFootClose">닫기</button>' +
      '<button type="button" class="sdm-btn" id="sdmFootTab">📉 엔벨로프 탭에서 보기</button>';
    var ft = foot.querySelector('#sdmFootTab');
    if (ft) ft.addEventListener('click', function () {
      try { if (window.EnvelopeTab && window.EnvelopeTab.selectStock) window.EnvelopeTab.selectStock(s.code); } catch (e) { /* */ }
      close();
    });
  }

  /* --------------------------------------------------------- RN존 본문 */
  function renderRn(s) {
    var price = num(s.price);
    var up = num(s.upperRN), lo = num(s.lowerRN), aux = num(s.auxRN);
    var dUp = (price && up) ? (up / price - 1) * 100 : null;
    var dLo = (price && lo) ? (1 - lo / price) * 100 : null;
    var catLabel = ({
      touch_lower: '🟢 하단 RN 터치 (1차 타점)',
      near_lower: '🟡 하단 RN 근접 (진입 대기)',
      touch_upper: '🚀 상단 RN 터치 (돌파 임박 · 추격 금지)',
      upper: '🔥 상단 RN 근접',
      search: '🔎 실시간 조회 종목',
      above_top: '⬆️ 공식 최상단 RN 위'
    })[s.category] || '—';

    var f = '';
    f += row('현재가', '<b style="color:' + colorOf(s.changeRatio) + ';">' + won(price) + ' ' + pct(s.changeRatio) + '</b>');
    f += row('상태', '<b>' + catLabel + '</b>');
    f += row('상단 RN (' + (s.upperColorKo || '공식선') + ')',
      '<b style="color:' + (s.upperColorHex || '#f59e0b') + ';">' + won(up) + '</b> ' +
      '<span style="color:#94a3b8;">현재가 대비 ' + pct(dUp) + '</span>');
    f += row('하단 RN (' + (s.lowerColorKo || '공식선') + ')',
      '<b style="color:' + (s.lowerColorHex || '#38bdf8') + ';">' + won(lo) + '</b> ' +
      '<span style="color:#94a3b8;">현재가 아래 ' + pct(dLo) + '</span>');
    if (aux) f += row('중간 보조 (비공식)', won(aux) + ' <span style="color:#94a3b8;">표기용 눈금 · 매매 기준선 아님</span>');
    f += row('구간 폭', up && lo ? (up - lo).toLocaleString('ko-KR') + '원' : '—');
    f += row('1차 매수 (하단 RN +4%)', '<b style="color:#22c55e;">' + won(s.buy1) + ' 이하</b>');
    f += row('2차 분할 (1차 −20%)', '<b style="color:#ef4444;">' + won(s.buy2) + '</b>');
    f += row('목표 (+7~20%)', '<b style="color:#a855f7;">' + nf(s.targetMin) + ' ~ ' + nf(s.targetMax) + '원</b>');
    f += row('당일 거래대금', (s.valueText || '—') + (s.valueBasis ? ' <span style="color:#94a3b8;">(' + esc(s.valueBasis) + ')</span>' : ''));
    if (s.capText) f += row('시가총액', esc(s.capText));

    els.facts.innerHTML = sec('②', '핵심 지표 · 구간 상태 (RN존 타점)', rowcard(f),
      '차트박사 공식 21선 기준');

    var r = '';
    r += '<div class="sdm-t">① 상단 RN <b style="color:#f59e0b;">' + won(up) + '</b>을 <b>실제로 터치</b>한 종목만 매수 대상입니다(터치 없으면 진입 금지).<br>' +
      '② 상단 RN 터치 뒤 <b style="color:#38bdf8;">하단 RN ' + won(lo) + '</b>까지 내려올 때가 진입 자리 — 지금은 하단 RN 위 ' + pct(dLo) + ' 지점입니다.<br>' +
      '③ 1차 매수가 = 하단 RN +4% 이내 → <b style="color:#22c55e;">' + won(s.buy1) + ' 이하</b>, ④ 2차 = 1차 −20% → <b style="color:#ef4444;">' + won(s.buy2) + '</b><br>' +
      '⑤ 목표 +7~20% → <b style="color:#a855f7;">' + nf(s.targetMin) + '~' + nf(s.targetMax) + '원</b> 분할 매도, ⑥ 보유 2개월~최장 3개월(90일) 기계적 정리<br>' +
      '⑦ 익절 후 같은 사이클 재진입 금지 — 상단 RN을 다시 터치해야 새 사이클입니다.</div>' +
      '<div class="sdm-t" style="margin-top:6px;color:#64748b;font-size:9.8px;">※ 1차·2차·목표는 하단 RN에서 계산한 값이고, ' +
      '중간 보조선은 공식 21선이 아니라 표기용 눈금이라 타점에 쓰지 않습니다.</div>';
    els.rule.innerHTML = sec('④', '추가 상세 — RN존 원칙 대입', r, '성경호 차트박사');

    els.foot.innerHTML =
      '<button type="button" class="sdm-btn warn" id="sdmCalc">🧮 1:2 분할 매수 계산기</button>' +
      '<a class="sdm-btn" href="https://m.stock.naver.com/domestic/stock/' + encodeURIComponent(s.code) + '/total" target="_blank" rel="noopener">📊 네이버 증권</a>' +
      '<button type="button" class="sdm-btn pri" id="sdmFootClose">닫기</button>';
    var cb = els.foot.querySelector('#sdmCalc');
    if (cb) cb.addEventListener('click', function () {
      try { if (window.RnZone && window.RnZone.toggleCalc) window.RnZone.toggleCalc(); } catch (e) { /* */ }
    });
  }

  /* -------------------------------------------------------- 신정재 본문 */
  function renderJb(s) {
    var price = num(s.price);
    var tips = Array.isArray(s.tips) ? s.tips : [];
    var tipScore = num(s.tipScore), tipTotal = num(s.tipTotal) || 6;
    var f = '';
    f += row('현재가', '<b style="color:' + colorOf(s.changeRatio) + ';">' + won(price) + ' ' + pct(s.changeRatio) + '</b>');
    f += row('패턴', '<b style="color:#fbbf24;">' + esc(s.patternLabel || '—') + '</b>' + (s.patternNote ? ' <span style="color:#94a3b8;">' + esc(s.patternNote) + '</span>' : ''));
    f += row('6대 팁', '<b style="color:' + (tipScore >= 4 ? '#6ee7b7' : tipScore >= 2 ? '#fbbf24' : '#fca5a5') + ';">' + (tipScore === null ? '—' : tipScore + '/' + tipTotal) + '</b>');
    f += row('기준가 (전일 종가)', '<b style="color:#fbbf24;">' + won(s.basePrice || s.price) + '</b>');
    f += row('5일선 / 20일선', won(s.ma5) + ' / ' + won(s.ma20));
    f += row('120일 전고점', won(s.hi120) + (num(s.gap120) !== null ? ' <span style="color:' + (Math.abs(s.gap120) <= 3 ? '#6ee7b7' : '#cbd5e1') + ';">이격 ' + pct(s.gap120) + '</span>' : ''));
    f += row('당일 거래대금', esc(s.valueText || '—'));
    if (s.capText) f += row('시가총액', esc(s.capText));
    f += row('매수 타점', '<span style="color:#6ee7b7;">' + esc(s.entry || '—') + '</span>');
    f += row('익절 / 손절', '<span style="color:#a855f7;">' + esc(s.target || '—') + '</span><br><span style="color:#fca5a5;">' + esc(s.stop || '—') + '</span>');

    /* 캔들 상태 — 재스캔이 남긴 마지막 확정 일봉 그대로. 없으면 —(추정 금지) */
    var cs = (s.candles && s.candles.length) ? s.candles[s.candles.length - 1] : null;
    if (cs) {
      f += row('시 / 고 / 저 / 종', nf(cs.open) + ' / ' + nf(cs.high) + ' / ' + nf(cs.low) + ' / <b>' + nf(cs.close) + '</b>');
    }
    if (num(s.bodyPct) !== null || num(s.upperPct) !== null) {
      f += row('캔들 모양', (num(s.bodyPct) !== null ? '몸통 ' + pct(s.bodyPct) : '몸통 —') + ' · ' +
        (num(s.upperPct) !== null ? '윗꼬리 ' + pct(s.upperPct) : '윗꼬리 —') +
        (num(s.lowerPct) !== null ? ' · 아래꼬리 ' + pct(s.lowerPct) : ''));
    }
    if (num(s.volRatio) !== null) {
      f += row('거래량', '20일 평균 대비 <b>' + Math.round(s.volRatio * 100) + '%</b>');
    }

    /* 수급(확정) — 외인·기관은 6대 팁과 별개로 지표 카드에 같이 둔다(재료는 ①로 이동) */
    if (num(s.foreignEok) !== null || num(s.organEok) !== null) {
      var sd = String(s.supplyDate || '');
      var sdTxt = sd.length === 8 ? sd.slice(0, 4) + '/' + sd.slice(4, 6) + '/' + sd.slice(6, 8) : sd;
      f += row('수급 (확정)', '<span style="color:' + colorOf(s.foreignEok) + ';">외인 ' + eok(s.foreignEok) + '</span> · ' +
        '<span style="color:' + colorOf(s.organEok) + ';">기관 ' + eok(s.organEok) + '</span>' +
        (sdTxt ? ' <span style="color:#94a3b8;">(' + sdTxt + ')</span>' : ''));
    }

    els.facts.innerHTML = sec('②', '핵심 지표 · 캔들 상태 (4패턴 · 6대 팁)', rowcard(f),
      esc(s.basisLabel || '') + ' 기준') +
      (s.reason ? '<div class="sdm-note" style="margin-top:6px;">' + esc(s.reason) + '</div>' : '');

    /* 6대 팁 X/6 상세 — 모달 안에서 한 번에 보이게 */
    var tipHtml = tips.length
      ? tips.map(function (t) {
          return '<div class="sdm-tip"><div style="font-size:11px;font-weight:800;color:' + (t.pass ? '#6ee7b7' : '#94a3b8') + ';">' +
            (t.pass ? '✅' : '⬜') + ' ' + esc(t.label) + '</div>' +
            '<div style="font-size:10.5px;color:#94a3b8;line-height:1.55;">' + esc(t.evidence || '') + '</div></div>';
        }).join('')
      : '<div class="sdm-t" style="color:#fbbf24;">6대 팁 데이터가 없습니다 — 재스캔이 필요합니다(추정으로 채우지 않음).</div>';
    els.rule.innerHTML = sec('④', '추가 상세 — 6대 팁 체크', tipHtml,
      (tipScore === null ? '—' : tipScore + '/' + tipTotal) + ' 충족');

    els.foot.innerHTML =
      '<button type="button" class="sdm-btn warn" id="sdmTips">✅ 6대 팁 체크</button>' +
      '<button type="button" class="sdm-btn warn" id="sdmCalc">🧮 익절·손절 계산기</button>' +
      '<a class="sdm-btn" href="https://m.stock.naver.com/domestic/stock/' + encodeURIComponent(s.code) + '/total" target="_blank" rel="noopener">📊 네이버 증권</a>' +
      '<button type="button" class="sdm-btn pri" id="sdmFootClose">닫기</button>';

    /* #checklistModal · #calcModal 은 탭 CSS(z-index:999) 안에 있어 이 모달(22000) 뒤로 숨는다 */
    function raise(id) {
      var el = document.getElementById(id);
      if (el) el.style.zIndex = '23100';
      return el;
    }
    var tipsBtn = els.foot.querySelector('#sdmTips');
    if (tipsBtn) tipsBtn.addEventListener('click', function () {
      raise('checklistModal');
      try { window.Jongbe.openChecklistModal(); } catch (e) { /* */ }
    });
    var calcBtn = els.foot.querySelector('#sdmCalc');
    if (calcBtn) calcBtn.addEventListener('click', function () {
      raise('calcModal');
      try { window.Jongbe.openCalcModal(); } catch (e) { /* */ }
    });
  }

  /* ==========================================================================
   * ③ 확대 차트 — 만쥬·비중법사·홍인기와 같은 UCX 공용 차트 (2026-11-26 통일)
   *   · 기간 [15일~2년] · 줌/이동/초기화 · 피보나치(수치 입력·드래그)·추세채널·20선
   *   · 그 위에 각 전략의 기준선을 그대로 덧그린다(오른쪽 가격 여백에 라벨, 겹침 없음)
   *   · 일봉은 /api/stock-chart?count=500(약 2년) 실측을 먼저 쓰고, 실패하면 카드 내장 봉으로 폴백
   * ========================================================================== */
  function normCandles(list) {
    var out = [];
    (list || []).forEach(function (c) {
      if (!c) return;
      var o = num(c.open) !== null ? c.open : c.o;
      var h = num(c.high) !== null ? c.high : c.h;
      var l = num(c.low) !== null ? c.low : c.l;
      var cl = num(c.close) !== null ? c.close : c.c;
      if (num(cl) === null || num(h) === null || num(l) === null) return;
      out.push({ d: String(c.date || c.d || ''), o: (num(o) === null ? cl : o), h: h, l: l, c: cl, v: (c.vol != null ? c.vol : (c.v || 0)) });
    });
    return out;
  }
  function lv(v, label, short, color, opt) {
    var n = num(v);
    if (n === null) return null;
    var o = { v: n, label: label, short: short || label, color: color };
    if (opt) { if (opt.dash) o.dash = opt.dash; if (opt.line === false) o.line = false; if (opt.alpha != null) o.alpha = opt.alpha; }
    return o;
  }
  function compact(arr) { return arr.filter(function (x) { return !!x; }); }

  /* RN존 — 상단 RN · 하단 RN · 중간 보조 · 1차(+4%) · 2차(-20%) · 목표 */
  function rnLevels(s) {
    if (!s) return [];
    return compact([
      lv(s.upperRN, '상단 RN', '상단RN', s.upperColorHex || '#f59e0b'),
      lv(s.lowerRN, '하단 RN', '하단RN', s.lowerColorHex || '#38bdf8'),
      lv(s.auxRN, '중간 보조(비공식)', '중간보조', '#94a3b8', { dash: [2, 4], alpha: 0.55 }),
      lv(s.buy1, '1차 매수(하단 RN +4%)', '1차+4%', '#22c55e'),
      lv(s.buy2, '2차 분할(1차 -20%)', '2차-20%', '#ef4444'),
      lv(s.targetMin, '목표(+7%)', '목표', '#a855f7'),
      lv(s.targetMax, '목표 상단(+20%)', '목표상단', '#c084fc', { dash: [2, 4], alpha: 0.6 })
    ]);
  }
  /* 신정재 — 5·20·60일선(라벨 전용) · 120일 전고점 · 손절 · 1차/2차 목표
     일봉 500봉을 받아오면 그 실측 종가로 이동평균을 다시 계산해 선과 라벨을 맞춘다. */
  function maOf(candles, per) {
    if (!candles || candles.length < per) return null;
    var sum = 0;
    for (var i = candles.length - per; i < candles.length; i += 1) sum += candles[i].c;
    return sum / per;
  }
  function jbLevels(s, candles) {
    if (!s) return [];
    var hi120 = num(s.hi120);
    if (candles && candles.length) {
      var win = candles.slice(Math.max(0, candles.length - 120));
      var hi = 0;
      win.forEach(function (c) { if (c.h > hi) hi = c.h; });
      if (hi > 0) hi120 = hi;
    }
    return compact([
      lv(num(maOf(candles, 5)) !== null ? maOf(candles, 5) : s.ma5, '5일선', '5일선', '#f59e0b', { line: false }),
      lv(num(maOf(candles, 20)) !== null ? maOf(candles, 20) : s.ma20, '20일선', '20일선', '#ef4444', { line: false }),
      lv(num(maOf(candles, 60)) !== null ? maOf(candles, 60) : s.ma60, '60일선', '60일선', '#22c55e', { line: false }),
      lv(hi120, '120일 전고점', '120고점', '#a855f7', { dash: [5, 3] }),
      lv(s.stopPrice, '손절선', '손절', '#ef4444', { dash: [3, 3] }),
      lv(s.target1, '1차 목표', '1차목표', '#34d399'),
      lv(s.target2, '2차 목표', '2차목표', '#6ee7b7', { dash: [2, 3], alpha: 0.65 })
    ]);
  }

  /* 📉 엔벨로프(20,20) — 1·2·3차 · 손절 · 익절선 (live-envelope.js 의 planOf 와 같은 계산) */
  function envPlan(s) {
    if (!s) return null;
    try {
      if (window.EnvelopeTab && typeof window.EnvelopeTab.planOf === 'function') {
        var p = window.EnvelopeTab.planOf(s.code);
        if (p && num(p.b1)) return p;
      }
    } catch (e) { /* 아래 자체 계산으로 */ }
    var b1 = num(s.band);
    if (!b1) return null;
    var s2 = -0.08;
    var b2 = b1 * (1 + s2), b3 = b2 * (1 + s2);
    return { b1: b1, b2: b2, b3: b3, stop: b3 * 0.95, tp1: b1 * 1.07, ma20: num(s.ma20), step: -8 };
  }

  function envLevels(s) {
    var p = envPlan(s);
    if (!p) return [];
    return compact([
      lv(num(p.ma20), '20일선', 'MA20', '#f59e0b', { line: false }),
      lv(num(p.b1), '1차 하단선(40%)', '1차', '#22c55e'),
      lv(num(p.b2), '2차', '2차', '#16a34a', { dash: [4, 3] }),
      lv(num(p.b3), '3차', '3차', '#0d9488', { dash: [3, 3], alpha: 0.8 }),
      lv(num(p.stop), '손절(3차 −5%)', '손절', '#ef4444', { dash: [2, 2] }),
      lv(num(p.tp1), '익절 +7%', '+7%', '#a855f7', { dash: [5, 3] })
    ]);
  }

  /* ------------------------------------------------------ 🎯 남석관 본문 */
  function namPlan(s) {
    if (!s) return null;
    var entry = num(s.entry) || num(s.ma5);
    if (!entry) return null;
    return {
      entry: entry, entryLabel: s.entryLabel || '5일선',
      ma5: num(s.ma5), ma10: num(s.ma10), ma20: num(s.ma20), ma120: num(s.ma120),
      stop3: num(s.stop3) || Math.round(entry * 0.97),
      stop5: num(s.stop5) || Math.round(entry * 0.95)
    };
  }
  function namLevels(s) {
    var p = namPlan(s);
    if (!p) return [];
    return compact([
      lv(p.ma5, '5일선 (1차 타점)', 'MA5', '#22c55e', { line: false }),
      lv(p.ma10, '10일선 (N형 지지)', 'MA10', '#38bdf8', { line: false }),
      lv(p.ma20, '20일선', 'MA20', '#a78bfa', { line: false, alpha: 0.85 }),
      lv(p.ma120, '120일선 (부근·돌파)', 'MA120', '#fb923c', { dash: [7, 4], alpha: 0.9 }),
      /* 타점이 5일선/10일선과 같은 값이면 같은 자리에 선을 겹쳐 그리지 않는다 */
      (p.entry !== p.ma5 && p.entry !== p.ma10)
        ? lv(p.entry, '매수 타점(' + p.entryLabel + ')', '타점', '#facc15', { dash: [5, 3] }) : null,
      lv(p.stop3, '손절 −3%', '−3%', '#ef4444', { dash: [3, 2] }),
      lv(p.stop5, '손절 −5%', '−5%', '#b91c1c', { dash: [2, 2], alpha: 0.85 })
    ]);
  }

  /* 🕯 1분봉/일봉 전환 — 남석관 모달 전용 (다른 종류 모달에는 나오지 않는다) */
  var namTf = { tf: 'day', code: null, daily: null, seq: 0 };

  function namBar() {
    var el = document.getElementById('sdmNamTf');
    if (el) return el;
    if (!els.ucx || !els.ucx.parentNode) return null;
    el = document.createElement('div');
    el.id = 'sdmNamTf';
    el.className = 'ucx-pbar';
    el.style.cssText = 'margin:0 0 6px;align-items:center;display:none;gap:4px;flex-wrap:wrap';
    el.innerHTML = '<span style="font-size:9.5px;color:#94a3b8;font-weight:800;white-space:nowrap;">🕯 봉 단위</span>' +
      '<button type="button" class="ucx-p on" data-namtf="day" onclick="__sdmNamTf(\'day\')">일봉</button>' +
      '<button type="button" class="ucx-p" data-namtf="min" onclick="__sdmNamTf(\'min\')">1분봉</button>' +
      '<span id="sdmNamTfNote" style="font-size:9px;color:#64748b;font-weight:700;line-height:1.4"></span>';
    els.ucx.parentNode.insertBefore(el, els.ucx);
    return el;
  }

  function namTfPaint(tf) {
    var bar = document.getElementById('sdmNamTf');
    if (!bar) return;
    bar.style.display = 'flex';
    Array.prototype.forEach.call(bar.querySelectorAll('[data-namtf]'), function (b) {
      b.className = 'ucx-p' + (b.getAttribute('data-namtf') === tf ? ' on' : '');
    });
  }

  window.__sdmNamTf = function (tf) {
    if (cur.kind !== 'nam' || !ucx) return;
    var note = document.getElementById('sdmNamTfNote');
    if (tf === 'day') {
      namTf.tf = 'day';
      namTf.seq += 1;
      namTfPaint('day');
      if (namTf.daily && namTf.daily.length) {
        try { ucx.setData(namTf.daily); ucx.setPeriod(120); } catch (e) { /* */ }
      }
      if (note) note.textContent = '일봉 · 5·10·20일선 + 타점·손절선';
      return;
    }
    var code = cur.code;
    if (!code) return;
    namTf.tf = 'min';
    namTf.seq += 1;
    var my = namTf.seq;
    namTfPaint('min');
    if (note) note.textContent = '⏳ 1분봉 불러오는 중…';
    fetch('/api/stock-live?mode=minute&code=' + encodeURIComponent(code), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (my !== namTf.seq || cur.kind !== 'nam' || !ucx) return;
        if (!j || j.ok !== true || !j.candles || !j.candles.length) {
          if (note) note.textContent = '1분봉 없음 — ' + ((j && j.message) || '장 시작 전·휴장일에는 당일 분봉이 없습니다');
          return;
        }
        var bars = j.candles.map(function (c) {
          return { d: String(c.t || ''), o: Number(c.o), h: Number(c.h), l: Number(c.l), c: Number(c.c), v: Number(c.v) };
        });
        try { ucx.setData(bars); ucx.setPeriod(120); } catch (e) { /* */ }
        if (note) note.textContent = '1분봉 ' + bars.length + '봉' + (j.lastAt ? (' · ' + j.lastAt + ' 까지') : '') + ' · 타점·손절선 유지';
      })
      .catch(function () {
        if (my !== namTf.seq) return;
        if (note) note.textContent = '1분봉 조회 실패 — 일봉으로 보세요';
      });
  };

  function renderNam(s) {
    if (!s) return;
    var p = namPlan(s);
    var price = num(s.price);
    var state = ({
      ma5: '🟢 5일선 1차 눌림 (진입 타점)', n: '🔵 N형 — 5·10일선 지지',
      yyy: '🟡 양음양 — 양봉·음봉·양봉', wait: '⏸ 눌림 대기 — 추격 금지',
      far: '⚪ 눌림 미충족 — 관찰', broken: '⛔ 10·20일선 이탈'
    })[s.state] || '—';

    var f = '';
    f += row('현재가', '<b style="color:' + colorOf(s.changePct) + ';">' + won(price) + ' ' + pct(s.changePct) + '</b>');
    f += row('상태', '<b>' + state + '</b>');
    if (s.explodeDate) {
      var dd = String(s.explodeDate);
      f += row('첫 장대양봉', '<b style="color:#4ade80;">' + dd.slice(4, 6) + '/' + dd.slice(6, 8) + ' +' + nf(s.explodePct) + '%</b>' +
        ' <span style="color:#94a3b8;">대금 ' + nf(s.explodeValueEok) + '억 · ' + (s.explodeDays === 0 ? '당일' : s.explodeDays + '일 전') + '</span>');
    }
    f += row('5일선', '<b style="color:#22c55e;">' + won(s.ma5) + '</b> <span style="color:#94a3b8;">현재가 ' + pct(s.distMa5) + '</span>');
    f += row('10일선', '<b style="color:#38bdf8;">' + won(s.ma10) + '</b> <span style="color:#94a3b8;">현재가 ' + pct(s.distMa10) + '</span>');
    f += row('20일선', '<b style="color:#a78bfa;">' + won(s.ma20) + '</b> <span style="color:#94a3b8;">현재가 ' + pct(s.distMa20) + '</span>');
    if (num(s.ma120)) f += row('120일선', '<b style="color:#fb923c;">' + won(s.ma120) + '</b> <span style="color:#94a3b8;">현재가 ' + pct(s.distMa120) + '</span>');
    if (s.break120 || s.near120) {
      /* '부근'의 실제 이격 — 장대양봉 당일/직전일 중 더 가까운 쪽(스캔 확정치).
         직전 20일 밴드가 이유일 때만 밴드 일수를 적는다. */
      var dd = num(s.distMa120Scan), dp = num(s.distMa120Prev);
      var closer = (dd !== null && dp !== null) ? (Math.abs(dp) < Math.abs(dd) ? dp : dd) : (dd !== null ? dd : dp);
      var cond = s.break120
        ? '<b style="color:#4ade80;">장대양봉 당일 120일선 상향 돌파</b>'
        : (((dd !== null && Math.abs(dd) <= 15) || (dp !== null && Math.abs(dp) <= 15))
          ? '<b style="color:#4ade80;">장대양봉 직전 120일선 부근 횡보</b> <span style="color:#94a3b8;">' + pct(closer) + '</span>'
          : '<b style="color:#4ade80;">장대양봉 직전 120일선 부근 횡보</b> <span style="color:#94a3b8;">직전 ' +
            (num(s.ma120BandTotal) ? s.ma120BandTotal : 20) + '일 중 ' + (num(s.ma120BandDays) ? s.ma120BandDays : 0) + '일 ±15% 안</span>');
      f += row('120일선 조건', cond);
    }
    if (num(s.volRatio)) {
      f += row('3~6개월 최대 거래량', '<b style="color:#4ade80;">×' + Number(s.volRatio).toFixed(2) + '</b>' +
        (num(s.volMaxEok) ? ' <span style="color:#94a3b8;">직전 최대 ' + eok(s.volMaxEok) + ' → 당일 ' + eok(s.explodeValueEok) + '</span>' : ''));
    }
    if (p) f += row('매수 타점 (' + esc(p.entryLabel) + ')', '<b style="color:#facc15;">' + won(p.entry) + '</b> <span style="color:#94a3b8;">1차 눌림만</span>');
    f += row('당일 거래대금', (num(s.valueEok) ? eok(s.valueEok) : '—'));
    if (num(s.marketCapEok)) f += row('시가총액', eok(s.marketCapEok));
    if (s.theme && s.theme.name) f += row('테마 동반', esc(s.theme.name) + ' <span style="color:#94a3b8;">+5% 이상 ' + nf(s.theme.up) + '종목↑</span>');
    if (s.boxRangePct != null) f += row('직전 20일 박스', nf(s.boxRangePct) + '% ' + (s.firstBox ? '<b style="color:#4ade80;">(횡보 후 첫 분출)</b>' : ''));
    f += row('산출 기준', esc(s.basisDate || '—') + ' <span style="color:#94a3b8;">확정 일봉</span>');
    els.facts.innerHTML = sec('②', '핵심 지표 · 남석관 판정', rowcard(f), '5일선·10일선 실측');

    var t = '';
    if (p) {
      t += row('매수 타점 (' + esc(p.entryLabel) + ')', '<b style="color:#facc15;">' + won(p.entry) + '</b> <span style="color:#94a3b8;">5일선 1차 눌림/N형만</span>');
      t += row('손절 −3%', '<b style="color:#ef4444;">' + won(p.stop3) + '</b> <span style="color:#94a3b8;">타점 대비</span>');
      t += row('손절 −5%', '<b style="color:#b91c1c;">' + won(p.stop5) + '</b> <span style="color:#94a3b8;">타점 대비</span>');
      t += row('10일선 이탈', '<b style="color:#38bdf8;">' + won(p.ma10) + '</b> <span style="color:#94a3b8;">이탈 시 즉시 정리</span>');
      t += row('익절', '<b style="color:#c4b5fd;">시초 갭상승 50%</b> <span style="color:#94a3b8;">이격 크면 전량</span>');
      t += row('타임컷', '<b style="color:#fda4af;">3~4일</b> <span style="color:#94a3b8;">5일선 위 지지부진 시</span>');
    }
    var r = '<div class="sdm-t">' +
      '① 종목 선별 — <b style="color:#4ade80;">120일선 부근 횡보·돌파</b> + <b style="color:#4ade80;">3~6개월(60~120거래일) 대비 최대 거래량</b> + 첫 장대양봉(+15%↑·300억↑)만 봅니다.<br>' +
      '② <b>추격 매수 금지</b> — 첫 장대양봉 뒤 <b style="color:#4ade80;">5일선에 처음 닿는 1차 눌림</b>만 진입합니다.<br>' +
      '③ <b style="color:#7dd3fc;">N형</b> — 장기 횡보 중 <b>+20% 이상 상승</b>이 나온 뒤 <b>3~7거래일 하락</b>하며 이격을 줄이고 <b style="color:#7dd3fc;">5일선 또는 10일선에서 지지</b>할 때 매수입니다. ' +
      '5·10일선 위 양봉→음봉→양봉은 양음양입니다.<br>' +
      '④ 오후장 매수 금지 — 직장인은 전날 밤 5일선 가격에 자동매수로 걸어 둡니다.<br>' +
      '⑤ 다음날 <b style="color:#c4b5fd;">갭상승 시초가에 50% 익절</b>, 3~4일 지지부진하면 타임컷, <b style="color:#ef4444;">10일선 이탈 또는 −3~5%</b>면 손절입니다.' +
      '</div>' +
      '<div class="sdm-t" style="margin-top:6px;color:#64748b;font-size:9.8px;">※ 5·10·20·120일선과 장대양봉·패턴은 직전 확정 일봉으로 계산하며(장중에는 오늘 봉 제외), ' +
      '현재가·등락률·거래대금만 20초 실시간입니다. 120일선·최대 거래량은 장대양봉 당일 기준이고, 비교 구간(60~120거래일)이 모자란 종목은 후보에서 뺍니다. ' +
      '손절 −3%/−5%는 매수 타점 기준입니다. ' +
      '재료의 지속성·유증·적자 같은 개별 악재는 이 화면이 판정하지 않으니 DART 레이더로 확인하세요.</div>';
    els.rule.innerHTML = sec('④', '추가 상세 — 남석관 타점·손절 가격표', t + r, '남석관 매매법 요약표 기준');

    var foot = els.foot;
    foot.innerHTML = '<button type="button" class="sdm-btn pri" id="sdmFootClose">닫기</button>' +
      '<button type="button" class="sdm-btn" id="sdmFootTab">🎯 남석관 탭에서 보기</button>';
    var ft = foot.querySelector('#sdmFootTab');
    if (ft) ft.addEventListener('click', function () {
      try { if (window.NamseokTab && window.NamseokTab.selectStock) window.NamseokTab.selectStock(s.code); } catch (e) { /* */ }
      close();
    });
  }

  function paintUcx(kind, s, code) {
    ucx = null;
    if (!els.ucx) return;
    els.ucx.innerHTML = '';
    if (!window.UCX || typeof window.UCX.mount !== 'function') { els.ucx.style.display = 'none'; return; }
    els.ucx.style.display = '';
    var embedded = normCandles(s && s.candles);
    var levels = kind === 'rn' ? rnLevels(s) : (kind === 'env' ? envLevels(s) : (kind === 'nam' ? namLevels(s) : jbLevels(s, embedded)));
    var cfg = {
      id: kind === 'rn' ? 'sdmrn' : (kind === 'env' ? 'sdmenv' : (kind === 'nam' ? 'sdmnam' : 'sdmjb')),
      title: '📊 실시간 캔들 & 추세선 차트',
      sub: kind === 'rn' ? '(RN존 타점선 · 21선 기준)'
        : (kind === 'env' ? '(MA20 · 엔벨로프 하단 −20% · 1·2·3차)'
          : (kind === 'nam' ? '(5·10·20·120일선 · 5일선 1차 눌림 · 손절 −3/−5%)' : '(5/20/60선 · 엔벨로프 ±10%)')),
      height: 300,
      def: 120,
      mas: kind === 'rn' ? [20] : (kind === 'env' ? [20] : (kind === 'nam' ? [5, 10, 20] : [5, 20, 60])),   /* RN존·엔벨로프는 20선만 */
      fibSide: 'left',      /* 피보 라벨은 왼쪽, 전략선 라벨은 오른쪽 여백 — 서로 겹치지 않는다 */
      hideHandles: true,
      levels: function () { return levels; },
      key: function () { return code; },
      getCandles: function () { return embedded; }
    };
    if (kind === 'jb') cfg.band = { period: 20, pct: 0.1 };
    if (kind === 'env') cfg.band = { period: 20, pct: 0.2, color: 'rgba(56,189,248,0.92)', fill: 'rgba(56,189,248,0.055)', lineWidth: 1.9, dash: [5, 3] };
    if (kind === 'env') {
      cfg.shade = function () {
        var p = envPlan(s);
        if (!p || !num(p.b1)) return null;
        return { lo: p.b1, hi: p.b1 * 1.03, color: 'rgba(34,197,94,0.10)' };
      };
    }
    if (kind === 'rn') {
      cfg.shade = function () {
        var lo = num(s && s.lowerRN), hi = num(s && s.upperRN);
        return (lo !== null && hi !== null && hi > lo) ? { lo: lo, hi: hi, color: 'rgba(251,191,36,0.055)' } : null;
      };
    }
    ucx = window.UCX.mount(els.ucx, cfg);
    ucxSeq += 1;
    var my = ucxSeq;
    /* 🕯 남석관만 일봉/1분봉 전환 막대를 보여 준다 (다른 모달은 숨김) */
    var nb = namBar();
    if (nb) nb.style.display = (kind === 'nam' ? 'flex' : 'none');
    if (kind === 'nam') {
      namTf.tf = 'day'; namTf.code = code; namTf.daily = null; namTf.seq += 1;
      namTfPaint('day');
      var nNote = document.getElementById('sdmNamTfNote');
      if (nNote) nNote.textContent = '일봉 · 5·10·20일선 + 타점·손절선';
    }
    /* 실측 일봉 500봉(약 2년) — 실패하면 카드 내장 봉 그대로 */
    if (code) {
      window.UCX.fetchDaily(code, 500).then(function (arr) {
        if (my !== ucxSeq || !ucx || cur.code !== code) return;
        if (!arr || !arr.length) return;
        try {
          ucx.setData(arr);
          if (kind === 'jb') ucx.setLevels(function () { return jbLevels(s, arr); });
          if (kind === 'env') { ucx.setLevels(function () { return envLevels(s); }); try { ucx.setPeriod(120); } catch (eP) { /* */ } }
          if (kind === 'nam') {
            namTf.daily = arr;
            ucx.setLevels(function () { return namLevels(s); });
            try { ucx.setPeriod(120); } catch (eP2) { /* */ }
            if (namTf.tf === 'min') window.__sdmNamTf('min');
          }
        } catch (eSd) { /* 폴백 유지 */ }
      });
    }
  }

  /* --------------------------------------------------------------- 열기 */
  /* ④ 추가 상세 — 탭 패널 안의 계산기(RN)·전술 카드(신정재)를 모달 ④로 옮겨 쓴다.
     모달을 닫으면 원래 자리로 되돌려 탭 화면 동작은 그대로 둔다. */
  var extras = {};
  function moveExtra(kind, panel) {
    var el = null;
    try {
      if (kind === 'rn') el = document.getElementById('calcBox');
      /* 신정재 전술 카드(.tactical-box)는 ②·④와 같은 내용이라 모달에서는 숨긴다(CSS) */
    } catch (e) { el = null; }
    if (!el || !els.extra) return;
    extras[kind] = { el: el, parent: el.parentNode };
    els.extra.appendChild(el);
  }
  function restoreExtra(kind) {
    var rec = extras[kind];
    if (!rec) return;
    try { if (rec.parent) rec.parent.appendChild(rec.el); } catch (e) { /* */ }
    extras[kind] = null;
  }

  function open(kind, code) {
    if (!kind || !code) return false;
    var s = stockOf(kind, code);
    ensure();
    cur.kind = kind;
    cur.code = code;

    /* 차트 패널을 모달로 옮긴다 — 탭 본문에서는 사라진다(레이아웃은 목록만 남김)
       🆕 UCX 통합 차트를 쓰면 레거시 캔버스 패널은 옮기지 않고 숨은 보관함에 둔다 */
    var panel = panelOf(kind);
    var ucxOn = !!(window.UCX && typeof window.UCX.mount === 'function');
    if (els.host) els.host.style.display = ucxOn ? 'none' : '';
    if (!ucxOn && panel && panel.parentNode !== els.host) els.host.appendChild(panel);
    var lay = LAYOUT_SEL[kind] ? document.querySelector(LAYOUT_SEL[kind]) : null;
    if (lay) lay.classList.add('sdm-solo');
    /* 다른 탭의 가 상세는 원래 자리로 되돌리고, 이번 종목의 ④를 준비한다 */
    Object.keys(extras).forEach(function (k) { if (k !== kind) restoreExtra(k); });
    restoreExtra(kind);
    if (els.extra) els.extra.innerHTML = '';

    /* 헤더 */
    var name = s ? (s.name || code) : code;
    var badge = s ? (s.badge || s.patternLabel || '') : '';
    var price = s ? num(s.price) : null;
    if (kind === 'rn') {
      els.title.innerHTML = '<span>' + esc(name) + '</span> <span style="font-size:11px;color:#94a3b8;font-weight:700;">' + esc(code) + '</span>' +
        (price !== null ? ' <span style="font-size:12px;font-weight:800;color:' + colorOf(s.changeRatio) + ';">' + won(price) + ' ' + pct(s.changeRatio) + '</span>' : '') +
        (badge ? ' <span style="font-size:10px;color:#7dd3fc;font-weight:800;">' + esc(badge) + '</span>' : '');
      els.sub.textContent = 'RN존 · 확대 차트 + 판정 근거' +
        (s && s.valueText ? ' · 당일 대금 ' + s.valueText : '') +
        ' · 카드/미니차트를 누르면 이 화면이 열립니다';
    } else if (kind === 'env') {
      var gapTxt = s && num(s.gapPct) !== null ? ' · 하단선 ' + pct(s.gapPct) : '';
      els.title.innerHTML = '<span>' + esc(name) + '</span> <span style="font-size:11px;color:#94a3b8;font-weight:700;">' + esc(code) + '</span>' +
        (price !== null ? ' <span style="font-size:12px;font-weight:800;color:' + colorOf(s.changePct) + ';">' + won(price) + ' ' + pct(s.changePct) + '</span>' : '');
      els.sub.textContent = '📉 엔벨로프(20,20) 하단선 스윙 · 확대 차트 + 3분할 타점' + gapTxt +
        (s && s.basisDate ? ' · 20일선 기준 ' + s.basisDate : '');
    } else if (kind === 'nam') {
      els.title.innerHTML = '<span>' + esc(name) + '</span> <span style="font-size:11px;color:#94a3b8;font-weight:700;">' + esc(code) + '</span>' +
        (price !== null ? ' <span style="font-size:12px;font-weight:800;color:' + colorOf(s.changePct) + ';">' + won(price) + ' ' + pct(s.changePct) + '</span>' : '') +
        (s && s.state ? ' <span style="font-size:10px;color:#86efac;font-weight:800;">' + ({ ma5: '5일선 1차 눌림', n: 'N형', yyy: '양음양', wait: '눌림 대기', far: '눌림 미충족' })[s.state] + '</span>' : '');
      els.sub.textContent = '🎯 남석관 · 5일선·N형 눌림 · 확대 차트 + 타점/손절' +
        (s && s.explodeDate ? ' · 첫 장대양봉 ' + String(s.explodeDate).slice(4, 6) + '/' + String(s.explodeDate).slice(6, 8) : '');
    } else {
      els.title.innerHTML = '<span>' + esc(name) + '</span> <span style="font-size:11px;color:#94a3b8;font-weight:700;">' + esc(code) + '</span>' +
        (price !== null ? ' <span style="font-size:12px;font-weight:800;color:' + colorOf(s.changeRatio) + ';">' + won(price) + ' ' + pct(s.changeRatio) + '</span>' : '');
      els.sub.textContent = '신정재 종가매매 · 확대 차트(엔벨로프) + 6대 팁 + 재료' +
        (s && s.basisLabel ? ' · 기준 ' + s.basisLabel : '') +
        (badge ? ' · ' + badge : '');
    }

    box.style.display = 'block';
    document.body.style.overflow = 'hidden';
    if (box.scrollTop) box.scrollTop = 0;

    if (!s) {
      els.facts.innerHTML = sec('②', '핵심 지표', '<div class="sdm-t" style="color:#fbbf24;">이 종목의 상세 데이터가 아직 없습니다 — ' +
        '자동 스캔이 갱신된 뒤 다시 눌러 주세요(가짜 추정값을 만들지 않습니다).</div>');
      els.news.style.display = 'none';
      els.rule.innerHTML = '';
      els.foot.innerHTML = '<button type="button" class="sdm-btn pri" id="sdmFootClose">닫기</button>';
    } else if (kind === 'rn') {
      renderRn(s);
      renderNews(kind, code, s);
    } else if (kind === 'env') {
      renderEnv(s);
      renderNews(kind, code, s);
    } else if (kind === 'nam') {
      renderNam(s);
      renderNews(kind, code, s);
    } else {
      renderJb(s);
      renderNews(kind, code, s);
    }
    if (s) moveExtra(kind, panel);
    paintUcx(kind, s, code);
    if (els.chartNote) {
      els.chartNote.textContent = kind === 'rn'
        ? '상단·하단 RN / 중간 보조 / 1차+4% / 2차-20% / 목표선'
        : (kind === 'env'
          ? 'MA20 · 엔벨로프 하단(−20%) · 1·2·3차 매수선 · 손절 · +7% 익절 · 20일선'
          : (kind === 'nam'
            ? '5·10·20일선 · 5일선 1차 타점 · 손절 −3%/−5% · 10일선 이탈'
            : '5·20·60일선 + 엔벨로프(±10%) + 120일 전고점 · 손절·목표선'));
    }
    var fc = els.foot.querySelector('#sdmFootClose');
    if (fc) fc.addEventListener('click', close);

    /* 실시간 조회로 막 올린 종목은 60봉만 들고 올 수 있다 — 모달이 250봉(1년) RN 차트를
       보여 주도록, 봉이 모자랄 때만 /api/stock-chart 로 한 번 더 받아 합친다(실패해도 그대로). */
    if (kind === 'rn' && s) {
      var nCandles = (s.candles || []).length;
      if (nCandles < 200 && window.LiveAPI && typeof window.LiveAPI.refreshStockData === 'function') {
        try {
          var pr = window.LiveAPI.refreshStockData(code);
          if (pr && pr.then) pr.then(function () { redraw(); });
        } catch (e) { /* */ }
      }
    }

    redraw();
    return true;
  }

  function close() {
    if (!box) return;
    box.style.display = 'none';
    document.body.style.overflow = '';
    ucx = null;
    ucxSeq += 1;
    if (els.ucx) els.ucx.innerHTML = '';
    /* ④로 옮겼던 계산기·전술 카드는 원래 패널로 돌려 놓는다 */
    Object.keys(extras).forEach(function (k) { restoreExtra(k); });
    if (els.extra) els.extra.innerHTML = '';
    /* 차트 패널은 숨은 보관함으로 되돌린다 — 열 때마다 새로 그린다 */
    Object.keys(nodes).forEach(function (kind) {
      if (nodes[kind] && els.host && nodes[kind].parentNode === els.host) holdOf(kind).appendChild(nodes[kind]);
    });
    cur.kind = null;
    cur.code = null;
  }

  /* --------------------------------------------------- 선택 + 모달 연결 */
  function idxOfJb(code) {
    var list = (window.Jongbe && window.Jongbe.getStocks) ? (window.Jongbe.getStocks() || []) : [];
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].code === code) return i;
    return -1;
  }

  function select(kind, code) {
    suppress = true;
    try {
      if (kind === 'rn' && window.RnZone && window.RnZone.selectStockByCode) window.RnZone.selectStockByCode(code);
      if (kind === 'env' && window.EnvelopeTab && window.EnvelopeTab.selectStock) window.EnvelopeTab.selectStock(code);
      if (kind === 'nam' && window.NamseokTab && window.NamseokTab.selectStock) window.NamseokTab.selectStock(code);
      if (kind === 'jb' && window.Jongbe && window.Jongbe.selectStock) {
        var idx = idxOfJb(code);
        if (idx >= 0) window.Jongbe.selectStock(idx);
      }
    } catch (e) { /* 선택 실패해도 모달은 연다 */ }
    suppress = false;
  }

  /* 카드(또는 카드 안 미니차트) 클릭 → 선택 + 모달. 핀 버튼·링크·입력은 건드리지 않는다. */
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('.sp-tools, .sp-pin, .sp-xcard, .sp-mini, button, a, input, select, textarea, label')) return;
    var card = t.closest('#tabRnzone .stock-card[data-code], #tabJongbe .stock-card[data-code], #tabEnvelope .stock-card[data-code], #tabNamseok .stock-card[data-code]');
    if (!card) return;
    var code = card.getAttribute('data-code');
    if (!code) return;
    var kind = card.closest('#tabNamseok') ? 'nam' : (card.closest('#tabEnvelope') ? 'env' : (card.closest('#tabRnzone') ? 'rn' : 'jb'));
    e.preventDefault();
    e.stopPropagation();
    select(kind, code);
    open(kind, code);
  }, true);

  /* 다른 모듈이 부르는 선택(핀·신호등 칩·실시간 조회)도 같은 화면으로 연결 */
  function hookModules() {
    try {
      if (window.RnZone && !window.RnZone.__sdmHooked) {
        window.RnZone.__sdmHooked = true;
        var rsel = window.RnZone.selectStockByCode;
        if (typeof rsel === 'function') {
          window.RnZone.selectStockByCode = function (code) {
            var r = rsel.apply(this, arguments);
            if (!suppress && code) open('rn', code);
            return r;
          };
        }
        /* 실시간 종목 조회(/api/stock-chart) — 검색하면 바로 확대 차트+설명을 연다 */
        var upsert = window.RnZone.upsertStock;
        if (typeof upsert === 'function') {
          window.RnZone.upsertStock = function (stock) {
            var r = upsert.apply(this, arguments);
            if (r && stock && stock.code) setTimeout(function () { open('rn', stock.code); }, 30);
            return r;
          };
        }
      }
      if (window.Jongbe && !window.Jongbe.__sdmHooked) {
        window.Jongbe.__sdmHooked = true;
        var jsel = window.Jongbe.selectStock;
        if (typeof jsel === 'function') {
          window.Jongbe.selectStock = function (idx) {
            var list = window.Jongbe.getStocks ? (window.Jongbe.getStocks() || []) : [];
            var code = (list[idx] && list[idx].code) || null;
            var r = jsel.apply(this, arguments);
            if (!suppress && code) open('jb', code);
            return r;
          };
        }
      }
    } catch (e) { /* */ }
  }

  function boot() {
    detach('rn');
    detach('jb');
    hookModules();
    hookSwitch();
  }

  /* 탭을 옮기면 열려 있던 확대 차트 모달은 닫는다(다른 화면 위에 떠 있지 않게) */
  function hookSwitch() {
    var sv = window.switchView;
    if (typeof sv !== 'function' || sv.__sdmSwitchWrapped) return;
    var wrapped = function () {
      if (isOpen()) close();
      return sv.apply(this, arguments);
    };
    wrapped.__sdmSwitchWrapped = true;
    window.switchView = wrapped;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
  window.addEventListener('load', function () { detach('rn'); detach('jb'); hookModules(); hookSwitch(); });

  window.StratDetail = {
    version: '1.0.0',
    open: open,
    close: close,
    detach: detach,
    isOpen: isOpen,
    state: function () {
      return { open: isOpen(), kind: cur.kind, code: cur.code, rnPanel: !!nodes.rn, jbPanel: !!nodes.jb };
    }
  };
})();
