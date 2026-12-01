/* ============================================================================
   ★ 관심종목 전용 탭 — watchlist-tab.js            (2026-11-30 신설)
   ----------------------------------------------------------------------------
   · 메인 탭 바로 앞 첫 번째 탭에서 관종을 카드(전략 탭 양식)로 모아 본다.
   · 데이터는 기존 watchlist.js 한 곳만 쓴다 — localStorage `stock.watch.v1`
     + Supabase `family_sync / stock_0623` 동기화 구조를 그대로 공유한다.
     (이 파일은 '보여 주는 층'만 담당 · 별도 저장소를 만들지 않는다)
   · 🌅 전일 / 🌙 당일 구분은 watchlist.js 의 bucketOf()(KST 날짜 기준)를 그대로 읽는다.
       - 오늘(KST) 새로 ★ 한 종목 = 당일 관종
       - addedDate 가 오늘 이전(또는 옛 항목) = 전일 관종 → 날짜가 바뀌면 자동으로 넘어간다
       - 카드의 전일↔당일 버튼 = setBucket() (오늘 하루 유효한 수동 지정)
   · 실시간  : /api/stock-live?codes=…  (20초 · 카드 현재가·등락률·통합 대금)
   · 미니차트: /api/stock-chart?count=130 (일봉 130봉 · strat-card-mini.js 렌더러 재사용)
   · 테마    : /api/tabs-live 의 themes[].stocks 매칭 → 못 찾으면 /api/stock-live?mode=theme
               (하루 1회만 조회하고 결과를 localStorage 에 캐시)
   · 카드/차트 클릭 = 상세 차트 팝업(openDetail → /api/stock-chart 실측 일봉)
   · 테마 묶음: 전일/당일 그룹 안에서 소속 테마가 같은 종목끼리 섹션으로 모은다.
                정렬 = 관종 수 많은 테마 → 테마 순위 높은 순 → 미매칭 맨 아래,
                같은 테마 안 = 실시간 등락률 내림차순.
   ========================================================================== */
(function () {
  'use strict';
  if (window.WatchTab && window.WatchTab.version) return;

  var VERSION = '1.1.0';
  var LS_UI = 'wl.tab.ui.v1';
  var LS_THEME = 'wl.theme.v1';
  var LIVE_MS = 20000;
  var TAB_MS = 60000;
  var CHART_COUNT = 130;
  var MAX_CONCURRENT_CHARTS = 3;

  var ST = {
    mounted: false,
    on: false,
    view: 'all',            /* all | prev | today */
    theme: 'all',           /* all | 테마명 */
    prices: {},             /* code -> /api/stock-live 종목 객체 */
    candles: {},            /* code -> {at, candles} */
    loading: {},            /* code -> 1 (요청 중) */
    themeMap: {},           /* code -> {name, rank, avgPct} */
    themeAsked: {},         /* code -> 1 (하루 1회) */
    liveAt: 0,
    tabsAt: 0,
    timerLive: null,
    timerTabs: null,
    queue: [],
    active: 0,
    orderSig: '',
    renderAt: 0,
    msg: ''
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function nf(v) {
    var n = Number(v);
    if (!isFinite(n)) return '—';
    return n.toLocaleString('ko-KR');
  }
  function num(v) { var n = Number(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isFinite(n) ? n : null; }
  function kstToday() {
    if (window.StockWatch && typeof window.StockWatch.todayKst === 'function') return window.StockWatch.todayKst();
    var d = new Date(Date.now() + 9 * 3600 * 1000);
    var m = d.getUTCMonth() + 1, day = d.getUTCDate();
    return d.getUTCFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }
  function hhmmss(ts) {
    try {
      return new Date(ts).toLocaleTimeString('ko-KR', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (e) { return ''; }
  }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* */ } }
  function parseJ(raw, d) {
    if (!raw) return d;
    try { var v = JSON.parse(raw); return v == null ? d : v; } catch (e) { return d; }
  }
  function SW() { return window.StockWatch || null; }
  function list() { var w = SW(); return w && typeof w.list === 'function' ? w.list() : []; }
  function keyOf(it) { return it && it.code ? String(it.code) : 'n:' + String((it && it.name) || ''); }
  function bucketOf(it) {
    var w = SW();
    if (w && typeof w.bucketOf === 'function') return w.bucketOf(it);
    return 'prev';
  }
  function themeOf(code) { return (code && ST.themeMap[code]) || null; }

  /* ------------------------------------------------------------ 스타일 */
  function injectCss() {
    if ($('wlTabCss')) return;
    var css = ''
      + '#tabWatchlist{padding-top:10px}'
      + '#tabWatchlist .wlt-head{background:linear-gradient(135deg,rgba(120,53,15,.34) 0%,rgba(15,23,42,.95) 70%);'
      + 'border:1px solid rgba(251,191,36,.45);border-radius:11px;padding:11px 12px;margin-bottom:10px}'
      + '#tabWatchlist .wlt-title{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:14px;font-weight:900;color:#fde68a}'
      + '#tabWatchlist .wlt-title .n{color:#fbbf24;font-size:13px}'
      + '#tabWatchlist .wlt-title .sub{font-size:10px;font-weight:700;color:#94a3b8}'
      + '#tabWatchlist .wlt-tools{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}'
      + '#tabWatchlist .wlt-btn{flex:0 0 auto;padding:6px 9px;border-radius:8px;border:1px solid rgba(251,191,36,.45);'
      + 'background:#1c1917;color:#fde68a;font-size:11px;font-weight:800;cursor:pointer;-webkit-tap-highlight-color:transparent}'
      + '#tabWatchlist .wlt-btn.gray{border-color:rgba(148,163,184,.42);background:#0f172a;color:#cbd5e1}'
      + '#tabWatchlist .wlt-btn:active{transform:scale(.97)}'
      + '#tabWatchlist .wlt-add{display:none;gap:6px;margin-top:8px;flex-wrap:wrap}'
      + '#tabWatchlist .wlt-add.open{display:flex}'
      + '#tabWatchlist .wlt-add input{flex:1 1 150px;min-width:0;background:#0b1220;color:#e2e8f0;border:1px solid rgba(148,163,184,.45);'
      + 'border-radius:8px;padding:7px 9px;font-size:12px;font-family:inherit}'
      + '#tabWatchlist .wlt-msg{margin-top:6px;font-size:10.5px;font-weight:700;color:#fbbf24;line-height:1.5}'
      + '#tabWatchlist .wlt-chips{display:flex;gap:5px;flex-wrap:nowrap;overflow-x:auto;padding:8px 0 2px;-webkit-overflow-scrolling:touch;scrollbar-width:none}'
      + '#tabWatchlist .wlt-chips::-webkit-scrollbar{display:none}'
      + '#tabWatchlist .wlt-chip{flex:0 0 auto;padding:5px 9px;border-radius:14px;border:1px solid #243146;background:#0f172a;'
      + 'color:#cbd5e1;font-size:11px;font-weight:800;cursor:pointer;white-space:nowrap;-webkit-tap-highlight-color:transparent}'
      + '#tabWatchlist .wlt-chip b{color:#fbbf24}'
      + '#tabWatchlist .wlt-chip.on{background:rgba(251,191,36,.18);border-color:#fbbf24;color:#fde68a}'
      + '#tabWatchlist .wlt-chip.theme.on{background:rgba(56,189,248,.16);border-color:#38bdf8;color:#e0f2fe}'
      + '#tabWatchlist .wlt-chip.theme.on b{color:#7dd3fc}'
      + '#tabWatchlist .wlt-src{margin-top:7px;font-size:9.5px;color:#64748b;font-weight:700;line-height:1.5}'
      + '#tabWatchlist .wl-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(248px,1fr));gap:10px}'
      + '#tabWatchlist .wlt-grp{grid-column:1/-1;display:flex;align-items:center;gap:6px;margin:4px 0 -2px;font-size:11.5px;font-weight:900;color:#fde68a}'
      + '#tabWatchlist .wlt-grp.old{color:#bae6fd}'
      + '#tabWatchlist .wlt-grp .ln{flex:1 1 auto;height:1px;background:rgba(148,163,184,.22)}'
      /* 테마 묶음 섹션 — 같은 테마 카드만 한 덩어리로 모아 보여 준다 */
      + '#tabWatchlist .wlt-sec{grid-column:1/-1;min-width:0;border:1px solid rgba(56,189,248,.22);border-radius:11px;'
      + 'background:rgba(15,23,42,.5);padding:8px 9px 9px}'
      + '#tabWatchlist .wlt-sec.none{border-color:rgba(148,163,184,.2);background:rgba(15,23,42,.32)}'
      + '#tabWatchlist .wlt-sec-h{display:flex;align-items:center;gap:6px;margin:0 0 7px;font-size:11px;font-weight:900;color:#7dd3fc}'
      + '#tabWatchlist .wlt-sec.none .wlt-sec-h{color:#94a3b8}'
      + '#tabWatchlist .wlt-sec-h .ws-t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
      + '#tabWatchlist .wlt-sec-h .ln{flex:1 1 auto;height:1px;background:rgba(56,189,248,.22)}'
      + '#tabWatchlist .wlt-sec.none .wlt-sec-h .ln{background:rgba(148,163,184,.22)}'
      + '#tabWatchlist .wlt-sec-h .ws-n{flex:0 0 auto;font-size:10px;font-weight:900;color:#e0f2fe;background:rgba(56,189,248,.14);'
      + 'border:1px solid rgba(56,189,248,.32);border-radius:9px;padding:1px 6px}'
      + '#tabWatchlist .wlt-sec.none .wlt-sec-h .ws-n{color:#cbd5e1;background:rgba(148,163,184,.12);border-color:rgba(148,163,184,.28)}'
      + '#tabWatchlist .wlt-sec-h .ws-r{flex:0 0 auto;font-size:9.5px;font-weight:800;color:#64748b}'
      + '#tabWatchlist .wlt-sec-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(248px,1fr));gap:10px}'
      + '#tabWatchlist .wl-card{background:#0b0f17;border:1px solid #1a2336;border-radius:10px;padding:10px 11px;min-width:0;'
      + 'cursor:pointer;text-align:left;color:inherit;font:inherit;transition:border-color .15s,background .15s}'
      + '#tabWatchlist .wl-card:hover{border-color:#f59e0b;background:#131a29}'
      + '#tabWatchlist .wl-card.is-today{border-color:rgba(251,191,36,.42)}'
      + '#tabWatchlist .wl-c-top{display:flex;align-items:center;gap:6px}'
      + '#tabWatchlist .wl-c-name{display:flex;align-items:center;gap:5px;min-width:0;font-size:13.5px;font-weight:800;color:#f8fafc}'
      + '#tabWatchlist .wl-c-name .nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
      + '#tabWatchlist .wl-c-code{flex:0 0 auto;font-size:9.5px;font-weight:700;color:#94a3b8;background:#162033;border:1px solid #28354f;border-radius:4px;padding:1px 5px}'
      + '#tabWatchlist .wl-c-bkt{flex:0 0 auto;margin-left:auto;font-size:9.5px;font-weight:900;border-radius:5px;padding:2px 6px;white-space:nowrap}'
      + '#tabWatchlist .wl-c-bkt.today{color:#1c1917;background:#fbbf24;border:1px solid #f59e0b}'
      + '#tabWatchlist .wl-c-bkt.prev{color:#e0f2fe;background:rgba(56,189,248,.14);border:1px solid rgba(56,189,248,.4)}'
      + '#tabWatchlist .wl-c-badges{display:flex;gap:4px;flex-wrap:wrap;margin:6px 0 4px}'
      + '#tabWatchlist .wl-c-theme{font-size:9.5px;font-weight:800;color:#7dd3fc;background:rgba(56,189,248,.09);border:1px solid rgba(56,189,248,.35);'
      + 'border-radius:4px;padding:1px 5px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
      + '#tabWatchlist .wl-c-theme.none{color:#64748b;background:#111827;border-color:#243146}'
      + '#tabWatchlist .wl-c-mkt{font-size:9.5px;font-weight:700;color:#94a3b8;background:#162033;border:1px solid #28354f;border-radius:4px;padding:1px 5px}'
      + '#tabWatchlist .wl-c-price{display:flex;align-items:baseline;gap:8px;margin-top:2px}'
      + '#tabWatchlist .wl-p{font-size:19px;font-weight:800;color:#f8fafc;font-feature-settings:"tnum";line-height:1.15}'
      + '#tabWatchlist .wl-pct{font-size:12.5px;font-weight:800;font-feature-settings:"tnum"}'
      + '#tabWatchlist .up{color:#ef4444}#tabWatchlist .down{color:#3b82f6}#tabWatchlist .flat{color:#94a3b8}'
      + '#tabWatchlist .wl-c-value{font-size:9.5px;color:#94a3b8;font-weight:700;margin-top:2px}'
      + '#tabWatchlist .wl-mini{display:block;width:100%;height:132px;margin:7px 0 0;border:1px solid rgba(148,163,184,.2);'
      + 'border-radius:8px;background:#070c14;cursor:pointer}'
      + '#tabWatchlist .wl-c-lv{display:flex;gap:8px;flex-wrap:wrap;margin-top:5px;font-size:10.5px;font-weight:800}'
      + '#tabWatchlist .wl-c-lv .buy{color:#fda4af}#tabWatchlist .wl-c-lv .stop{color:#7dd3fc}'
      + '#tabWatchlist .wl-c-memo{margin-top:4px;font-size:10.5px;color:#cbd5e1;line-height:1.5;white-space:pre-wrap;word-break:break-word;'
      + 'max-height:44px;overflow:hidden}'
      + '#tabWatchlist .wl-c-acts{display:flex;gap:5px;margin-top:8px}'
      + '#tabWatchlist .wl-c-acts button{flex:1 1 0;padding:6px 4px;border-radius:7px;border:1px solid rgba(148,163,184,.35);'
      + 'background:#111827;color:#cbd5e1;font-size:10.5px;font-weight:800;cursor:pointer;-webkit-tap-highlight-color:transparent}'
      + '#tabWatchlist .wl-c-acts button[data-act="edit"]{color:#fde68a;border-color:rgba(251,191,36,.45);background:#1c1917}'
      + '#tabWatchlist .wl-c-acts button[data-act="del"]{color:#fca5a5;border-color:rgba(248,113,113,.35)}'
      + '#tabWatchlist .wl-c-acts button:active{transform:scale(.97)}'
      + '#tabWatchlist .wlt-empty{grid-column:1/-1;padding:16px 12px;border:1px dashed #334155;border-radius:10px;'
      + 'background:#0b1220;color:#94a3b8;font-size:11.5px;line-height:1.7;text-align:center}'
      + '#tabWatchlist .wlt-empty b{color:#fbbf24}'
      + '@media (max-width:430px){#tabWatchlist .wl-grid{grid-template-columns:1fr}'
      + '#tabWatchlist .wlt-sec-grid{grid-template-columns:1fr}'
      + '#tabWatchlist .wl-mini{height:124px}}';
    var st = document.createElement('style');
    st.id = 'wlTabCss';
    st.textContent = css;
    document.head.appendChild(st);
  }

  /* ------------------------------------------------------------ DOM */
  function mount() {
    var host = $('tabWatchlist');
    if (!host) return false;
    injectCss();
    if (!host.getAttribute('data-built')) {
      host.innerHTML = ''
        + '<div class="wlt-head">'
        + '  <div class="wlt-title"><span>★ 관심종목</span><span class="n" id="wltCount">(0)</span>'
        + '    <span class="sub" id="wltSub">전일·당일 자동 구분 · 테마 필터 · 일봉 130봉</span></div>'
        + '  <div class="wlt-tools">'
        + '    <button type="button" class="wlt-btn" id="wltAddBtn">➕ 종목 검색 추가</button>'
        + '    <button type="button" class="wlt-btn" id="wltSyncBtn">☁️ 클라우드 동기화</button>'
        + '    <button type="button" class="wlt-btn gray" id="wltRefreshBtn">🔄 지금 새로고침</button>'
        + '    <button type="button" class="wlt-btn gray" id="wltDrawerBtn">📋 목록 드로어</button>'
        + '  </div>'
        + '  <div class="wlt-add" id="wltAddBox">'
        + '    <input type="text" id="wltAddInput" autocomplete="off" enterkeyhint="search" placeholder="종목명 또는 6자리 코드 (예: 티엘비 / 356860)">'
        + '    <button type="button" class="wlt-btn" id="wltAddGo">추가</button>'
        + '    <button type="button" class="wlt-btn gray" id="wltAddClose">닫기</button>'
        + '  </div>'
        + '  <div class="wlt-msg" id="wltMsg"></div>'
        + '  <div class="wlt-chips" id="wltBucketChips"></div>'
        + '  <div class="wlt-chips" id="wltThemeChips"></div>'
        + '  <div class="wlt-src" id="wltSrc">—</div>'
        + '</div>'
        + '<div class="wl-grid" id="wltGrid"></div>';
      host.setAttribute('data-built', '1');
      bind();
    }
    ST.mounted = true;
    return true;
  }

  function bind() {
    var addBtn = $('wltAddBtn');
    if (addBtn) addBtn.addEventListener('click', function () {
      var box = $('wltAddBox');
      if (!box) return;
      box.classList.toggle('open');
      var inp = $('wltAddInput');
      if (box.classList.contains('open') && inp) { try { inp.focus(); } catch (e) {} }
    });
    var addClose = $('wltAddClose');
    if (addClose) addClose.addEventListener('click', function () { var b = $('wltAddBox'); if (b) b.classList.remove('open'); });
    var addGo = $('wltAddGo');
    if (addGo) addGo.addEventListener('click', addStock);
    var addInput = $('wltAddInput');
    if (addInput) addInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addStock(); } });
    var syncBtn = $('wltSyncBtn');
    if (syncBtn) syncBtn.addEventListener('click', doSync);
    var refBtn = $('wltRefreshBtn');
    if (refBtn) refBtn.addEventListener('click', function () { fetchTabs(true); pollPrices(true); render(); });
    var drawerBtn = $('wltDrawerBtn');
    if (drawerBtn) drawerBtn.addEventListener('click', function () { var w = SW(); if (w && w.open) w.open(); });

    var bucket = $('wltBucketChips');
    if (bucket) bucket.addEventListener('click', function (e) {
      var c = e.target && e.target.closest ? e.target.closest('[data-view]') : null;
      if (!c) return;
      ST.view = c.getAttribute('data-view') || 'all';
      saveUi();
      render();
    });
    var themes = $('wltThemeChips');
    if (themes) themes.addEventListener('click', function (e) {
      var c = e.target && e.target.closest ? e.target.closest('[data-theme]') : null;
      if (!c) return;
      ST.theme = c.getAttribute('data-theme') || 'all';
      saveUi();
      render();
    });
    var grid = $('wltGrid');
    if (grid) grid.addEventListener('click', onGridClick);
    if (grid) grid.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var t = e.target;
      if (!t || t.tagName === 'BUTTON' || !t.closest) return;
      var card = t.closest('.wl-card');
      if (!card) return;
      e.preventDefault();
      onGridClick({ target: card, stopPropagation: function () {} });
    });
  }

  function saveUi() {
    lsSet(LS_UI, JSON.stringify({ view: ST.view, theme: ST.theme }));
  }
  function loadUi() {
    var u = parseJ(lsGet(LS_UI), null);
    if (u && typeof u === 'object') {
      if (u.view === 'prev' || u.view === 'today' || u.view === 'all') ST.view = u.view;
      if (typeof u.theme === 'string') ST.theme = u.theme;
    }
  }

  /* ------------------------------------------------------------ 렌더 */
  /* 현재 필터(전체/전일/당일 · 테마 칩)를 통과한 항목 */
  function visibleItems() {
    return list().filter(function (it) {
      var b = bucketOf(it);
      if (ST.view === 'today' && b !== 'today') return false;
      if (ST.view === 'prev' && b !== 'prev') return false;
      if (ST.theme !== 'all') {
        var t = themeOf(it.code);
        if (!t || t.name !== ST.theme) return false;
      }
      return true;
    });
  }

  function render() {
    if (!ST.mounted && !mount()) return;
    var items = list();
    var nAll = items.length;
    var nToday = 0, nPrev = 0;
    items.forEach(function (it) { if (bucketOf(it) === 'today') nToday += 1; else nPrev += 1; });

    var cnt = $('wltCount');
    if (cnt) cnt.textContent = '(' + nAll + ')';
    var tabCnt = $('wlTabCount');
    if (tabCnt) tabCnt.textContent = '(' + nAll + ')';

    /* 필터 칩 — 전체 / 전일 / 당일 */
    var bc = $('wltBucketChips');
    if (bc) {
      bc.innerHTML = ''
        + chip('all', '전체', nAll, ST.view === 'all', '')
        + chip('prev', '🌅 전일 관종', nPrev, ST.view === 'prev', '')
        + chip('today', '🌙 당일 관종', nToday, ST.view === 'today', '');
    }

    /* 테마 칩 — 현재 관종이 실제로 속한 테마만 */
    var themeCount = {};
    items.forEach(function (it) {
      var t = themeOf(it.code);
      if (t && t.name) themeCount[t.name] = (themeCount[t.name] || 0) + 1;
    });
    var names = Object.keys(themeCount).sort(function (a, b) {
      return themeCount[b] - themeCount[a] || a.localeCompare(b);
    });
    if (ST.theme !== 'all' && names.indexOf(ST.theme) === -1) ST.theme = 'all';
    var tc = $('wltThemeChips');
    if (tc) {
      var html = '<span class="wlt-chip theme' + (ST.theme === 'all' ? ' on' : '') + '" data-theme="all">'
        + '전체 테마 <b>' + nAll + '</b></span>';
      names.forEach(function (nm) {
        html += '<span class="wlt-chip theme' + (ST.theme === nm ? ' on' : '') + '" data-theme="' + esc(nm) + '">'
          + esc(nm) + ' <b>' + themeCount[nm] + '</b></span>';
      });
      tc.innerHTML = html;
    }

    /* 카드 */
    var shown = visibleItems();
    var grid = $('wltGrid');
    if (!grid) return;
    if (!shown.length) {
      ST.orderSig = '';
      ST.renderAt = Date.now();
      grid.innerHTML = '<div class="wlt-empty">' + (nAll
        ? '이 필터에 해당하는 관심종목이 <b>0건</b>입니다 — 다른 필터 칩을 눌러 보세요.'
        : '아직 <b>★</b> 한 종목이 없습니다.<br>위 <b>➕ 종목 검색 추가</b>로 담거나, 다른 탭 종목 카드의 <b style="color:#fbbf24">☆</b> 를 누르세요.') + '</div>';
      return;
    }
    var todayList = shown.filter(function (it) { return bucketOf(it) === 'today'; });
    var prevList = shown.filter(function (it) { return bucketOf(it) !== 'today'; });
    var out = '';
    var seq = [];   /* 지금 그려진 카드 순서 — 시세가 들어와 순서가 달라지면 다시 그린다 */
    if (todayList.length && ST.view === 'all') {
      out += '<div class="wlt-grp"><span>🌙 당일 관종 (종베 후보)</span><span class="ln"></span><span>' + todayList.length + '</span></div>';
      seq.push('#today#');
    }
    out += sectionsHtml(todayList, seq);
    if (prevList.length && ST.view === 'all') {
      out += '<div class="wlt-grp old"><span>🌅 전일 관종 (오늘 볼 종목)</span><span class="ln"></span><span>' + prevList.length + '</span></div>';
      seq.push('#prev#');
    }
    out += sectionsHtml(prevList, seq);
    ST.orderSig = seq.join('|');
    ST.renderAt = Date.now();
    grid.innerHTML = out;

    paintPrices();
    scheduleCharts();
    resolveMissingThemes();
    paintSrc();
  }

  /* ------------------------------------------------- 테마 묶음 섹션
     전일/당일 그룹 안에서 소속 테마가 같은 종목끼리 한 덩어리로 모은다.
       정렬 ① 그 테마의 관종 수 많은 순 ② 테마 순위 높은(숫자 작은) 순 ③ 이름순
            → 테마 미매칭은 언제나 맨 아래
       같은 테마 안 = 실시간 등락률 내림차순(시세가 아직 없으면 담은 순서 유지)
     테마는 watchlist.js 처럼 '추정하지 않는다' — 매칭 실패는 미매칭 묶음으로 남는다. */
  function pctOf(it) {
    var p = it && it.code ? ST.prices[it.code] : null;
    var v = p ? Number(p.changePct) : NaN;
    return isFinite(v) ? v : null;
  }
  function themeGroupsOf(items) {
    var map = {}, order = [];
    items.forEach(function (it) {
      var t = themeOf(it.code);
      var named = !!(t && t.name);
      var k = named ? 't:' + t.name : '__none';
      var g = map[k];
      if (!g) { g = map[k] = { key: k, name: named ? String(t.name) : '', rank: null, items: [] }; order.push(k); }
      g.items.push(it);
      var r = named ? Number(t.rank) : NaN;
      if (isFinite(r) && r > 0 && (g.rank == null || r < g.rank)) g.rank = r;
    });
    var groups = order.map(function (k) { return map[k]; });
    groups.forEach(function (g) {
      g.items.sort(function (a, b) {
        var pa = pctOf(a), pb = pctOf(b);
        if (pa == null && pb == null) return 0;
        if (pa == null) return 1;
        if (pb == null) return -1;
        return pb - pa;
      });
    });
    groups.sort(function (a, b) {
      if (a.key === '__none') return 1;
      if (b.key === '__none') return -1;
      if (b.items.length !== a.items.length) return b.items.length - a.items.length;
      var ar = a.rank, br = b.rank;
      if (ar != null && br != null && ar !== br) return ar - br;
      if (ar != null && br == null) return -1;
      if (ar == null && br != null) return 1;
      return a.name.localeCompare(b.name);
    });
    return groups;
  }
  function sectionsHtml(items, seq) {
    if (!items.length) return '';
    return themeGroupsOf(items).map(function (g) {
      var none = g.key === '__none' || !g.name;
      var label = none ? '📌 테마 미매칭' : '🔥 ' + g.name;
      var inner = g.items.map(function (it) {
        if (seq) seq.push(keyOf(it));
        return cardHtml(it);
      }).join('');
      return '<section class="wlt-sec' + (none ? ' none' : '') + '" data-theme-key="' + esc(g.key) + '">'
        + '<div class="wlt-sec-h"><span class="ws-t">' + esc(label) + '</span>'
        + (g.rank ? '<span class="ws-r">' + g.rank + '위</span>' : '')
        + '<span class="ln"></span><span class="ws-n">' + g.items.length + '종목</span></div>'
        + '<div class="wlt-sec-grid">' + inner + '</div></section>';
    }).join('');
  }

  function chip(view, label, n, on, cls) {
    return '<span class="wlt-chip' + (on ? ' on' : '') + (cls ? ' ' + cls : '') + '" data-view="' + view + '">'
      + label + ' <b>' + n + '</b></span>';
  }

  function cardHtml(it) {
    var b = bucketOf(it);
    var th = themeOf(it.code);
    var buy = num(it.buy), stop = num(it.stop);
    var k = keyOf(it);
    var chart = it.code
      ? '<canvas class="wl-mini" data-code="' + esc(it.code) + '" aria-label="' + esc(it.name) + ' 일봉 ' + CHART_COUNT + '봉 캔들 차트"></canvas>'
      : '<div class="wlt-empty" style="padding:8px;font-size:10px">종목코드가 없어 차트를 그릴 수 없습니다 — 이름으로 담은 항목입니다.</div>';
    return '<article class="wl-card ' + (b === 'today' ? 'is-today' : 'is-prev') + '" data-key="' + esc(k) + '"'
      + ' data-code="' + esc(it.code || '') + '" role="button" tabindex="0" aria-label="' + esc(it.name) + ' 상세 차트 열기">'
      + '<div class="wl-c-top"><div class="wl-c-name"><span class="nm">' + esc(it.name) + '</span>'
      + (it.code ? '<span class="wl-c-code">' + esc(it.code) + '</span>' : '') + '</div>'
      + '<span class="wl-c-bkt ' + b + '">' + (b === 'today' ? '🌙 당일 관종' : '🌅 전일 관종') + '</span></div>'
      + '<div class="wl-c-badges">'
      + (th ? '<span class="wl-c-theme" title="' + esc('테마 순위·평균 등락률(관제탑 테마 실측)' + (th.more ? ' · 다른 소속: ' + th.more : '')) + '">' + esc(th.name)
        + (th.rank ? ' ' + th.rank + '위' : '') + '</span>'
        : '<span class="wl-c-theme none">테마 미매칭</span>')
      + (it.market ? '<span class="wl-c-mkt">' + esc(it.market) + '</span>' : '')
      + '</div>'
      + '<div class="wl-c-price"><span class="wl-p" data-cell="price">—</span><span class="wl-pct flat" data-cell="pct">—</span></div>'
      + '<div class="wl-c-value" data-cell="value">대금 —</div>'
      + chart
      + (buy || stop ? '<div class="wl-c-lv">'
        + (buy ? '<span class="buy">매수 ' + nf(buy) + '</span>' : '')
        + (stop ? '<span class="stop">손절 ' + nf(stop) + '</span>' : '') + '</div>' : '')
      + (it.memo ? '<div class="wl-c-memo">' + esc(it.memo) + '</div>' : '')
      + '<div class="wl-c-acts">'
      + '<button type="button" data-act="edit">✏️ 수정</button>'
      + '<button type="button" data-act="bucket">' + (b === 'today' ? '🌅 전일로' : '🌙 당일로') + '</button>'
      + '<button type="button" data-act="del">☆ 해제</button>'
      + '</div></article>';
  }

  /* ------------------------------------------------------------ 가격 */
  function paintPrices() {
    var grid = $('wltGrid');
    if (!grid) return;
    Array.prototype.forEach.call(grid.querySelectorAll('.wl-card'), function (card) {
      var code = card.getAttribute('data-code');
      var p = code ? ST.prices[code] : null;
      var pEl = card.querySelector('[data-cell="price"]');
      var cEl = card.querySelector('[data-cell="pct"]');
      var vEl = card.querySelector('[data-cell="value"]');
      if (!p) {
        if (pEl) pEl.textContent = code ? '—' : '—';
        if (cEl) { cEl.textContent = code ? '조회 중' : '코드 없음'; cEl.className = 'wl-pct flat'; }
        if (vEl) vEl.textContent = '대금 —';
        return;
      }
      var price = Number(p.price);
      var pct = Number(p.changePct);
      if (pEl) pEl.textContent = isFinite(price) ? nf(price) : '—';
      if (cEl) {
        var cls = 'flat', txt = '—';
        if (isFinite(pct)) {
          cls = pct > 0 ? 'up' : (pct < 0 ? 'down' : 'flat');
          txt = (pct > 0 ? '+' : '') + pct.toFixed(2) + '%';
        }
        cEl.textContent = txt;
        cEl.className = 'wl-pct ' + cls;
      }
      if (vEl) {
        var v = p.valueDispText || p.valueText || '';
        if (!v && isFinite(Number(p.value))) v = Math.round(Number(p.value) / 100000000) + '억';
        vEl.textContent = '대금 ' + (v || '—') + (p.marketStatus ? ' · ' + p.marketStatus : '');
      }
    });
  }

  /* ------------------------------------------------------------ 미니 차트 */
  function scheduleCharts() {
    var grid = $('wltGrid');
    if (!grid) return;
    Array.prototype.forEach.call(grid.querySelectorAll('canvas.wl-mini'), function (cv) {
      var code = cv.getAttribute('data-code');
      if (!code) return;
      var c = ST.candles[code];
      if (c && c.candles && c.candles.length) { drawMini(cv, c.candles); return; }
      queueChart(code);
    });
  }
  function refsOf(code) {
    var items = list();
    var it = null;
    for (var i = 0; i < items.length; i += 1) if (items[i].code === code) { it = items[i]; break; }
    if (!it) return [];
    var out = [];
    var buy = num(it.buy), stop = num(it.stop);
    if (buy) out.push({ v: buy, color: '#fda4af', label: '매수 ' + nf(buy) });
    if (stop) out.push({ v: stop, color: '#7dd3fc', label: '손절 ' + nf(stop) });
    return out;
  }
  function drawMini(cv, candles) {
    if (!cv || !candles || !candles.length) return false;
    if (!cv.clientWidth) return false;   /* 탭이 숨은 상태 — onShow 에서 다시 그린다 */
    try {
      if (window.StratMini && typeof window.StratMini.draw === 'function') {
        return window.StratMini.draw(cv, candles, refsOf(cv.getAttribute('data-code')), { count: CHART_COUNT, height: cv.clientHeight || 132 });
      }
    } catch (e) { /* 렌더 실패는 카드 나머지를 막지 않는다 */ }
    return false;
  }
  function queueChart(code) {
    if (!code || ST.loading[code]) return;
    var c = ST.candles[code];
    if (c && Date.now() - c.at < 5 * 60000) return;
    ST.loading[code] = 1;
    ST.queue.push(code);
    pumpCharts();
  }
  function pumpCharts() {
    while (ST.active < MAX_CONCURRENT_CHARTS && ST.queue.length) {
      (function (code) {
        ST.active += 1;
        var url = '/api/stock-chart?code=' + encodeURIComponent(code) + '&count=' + CHART_COUNT;
        fetch(url, { cache: 'no-store' })
          .then(function (r) { return r.json(); })
          .then(function (j) {
            if (!j || j.ok !== true || !j.candles || !j.candles.length) return;
            ST.candles[code] = { at: Date.now(), candles: j.candles };
            var grid = $('wltGrid');
            if (grid) Array.prototype.forEach.call(grid.querySelectorAll('canvas.wl-mini[data-code="' + code + '"]'), function (cv) {
              drawMini(cv, j.candles);
            });
          })
          .catch(function () { /* 실패하면 캔버스는 빈 상태로 남고 다음 새로고침에서 다시 시도한다 */ })
          .then(function () { ST.active -= 1; delete ST.loading[code]; pumpCharts(); });
      })(ST.queue.shift());
    }
  }

  /* ------------------------------------------------------------ 실시간 시세 */
  function pollPrices(force) {
    if (!ST.on && !force) return;
    var codes = [];
    list().forEach(function (it) { if (it.code && codes.indexOf(it.code) === -1) codes.push(it.code); });
    if (!codes.length) { paintSrc(); return; }
    var url = '/api/stock-live?codes=' + codes.slice(0, 40).join(',') + '&light=1' + (force ? '&fresh=1' : '');
    fetch(url, { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || j.ok !== true) return;
        (j.stocks || []).forEach(function (s) { if (s && s.code) ST.prices[s.code] = s; });
        ST.liveAt = Date.now();
        paintPrices();
        paintSrc();
        /* 같은 테마 안 정렬은 등락률 순 — 시세가 처음 들어와 순서가 달라지면 다시 그린다 */
        if (orderChanged()) render();
      })
      .catch(function () { paintSrc(); });
  }

  function orderChanged() {
    if (!ST.orderSig || !ST.renderAt) return false;
    if (Date.now() - ST.renderAt < 2500) return false;   /* 그린 직후 재진입 방지 */
    var seq = [];
    var shown = visibleItems();
    var today = shown.filter(function (it) { return bucketOf(it) === 'today'; });
    var prev = shown.filter(function (it) { return bucketOf(it) !== 'today'; });
    if (today.length && ST.view === 'all') seq.push('#today#');
    sectionsHtml(today, seq);
    if (prev.length && ST.view === 'all') seq.push('#prev#');
    sectionsHtml(prev, seq);
    return seq.join('|') !== ST.orderSig;
  }

  /* ------------------------------------------------------------ 테마 */
  function themeCache() {
    var c = parseJ(lsGet(LS_THEME), null);
    if (!c || typeof c !== 'object' || c.date !== kstToday() || !c.map || typeof c.map !== 'object') {
      return { date: kstToday(), map: {} };
    }
    return c;
  }
  function hydrateThemeCache() {
    var c = themeCache();
    Object.keys(c.map).forEach(function (code) {
      if (!ST.themeMap[code] && c.map[code] && c.map[code].name) ST.themeMap[code] = c.map[code];
    });
  }
  function fetchTabs(force) {
    if (!ST.on && !force) return;
    fetch('/api/tabs-live' + (force ? '?_=' + Date.now() : ''), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || d.ok !== true) return;
        var hit = false;
        (d.themes || []).forEach(function (t) {
          (t.stocks || []).forEach(function (s) {
            if (!s || !s.code) return;
            if (!ST.themeMap[s.code]) { ST.themeMap[s.code] = { name: t.name, rank: t.rank, avgPct: t.avgPct }; hit = true; }
            if (!ST.prices[s.code]) ST.prices[s.code] = s;   /* 첫 화면을 테마 실측가로 먼저 채운다 */
          });
        });
        ST.tabsAt = Date.now();
        if (hit) render(); else { paintPrices(); paintSrc(); }
      })
      .catch(function () { paintSrc(); });
  }
  function resolveMissingThemes() {
    var cache = themeCache();
    var miss = list().filter(function (it) { return it.code && !themeOf(it.code); }).slice(0, 6);
    miss.forEach(function (it) {
      if (ST.themeAsked[it.code]) return;
      ST.themeAsked[it.code] = 1;
      fetch('/api/stock-live?mode=theme&code=' + encodeURIComponent(it.code), { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (!j || j.ok !== true) return;
          /* primary 는 테마 목록의 첫 항목일 뿐이라 순위가 낮은(192위) 테마가 잡히기도 한다(11/30 실측).
             → 종목이 속한 테마 중 **순위가 가장 높은(숫자가 작은) 테마**를 대표로 쓴다. */
          var cands = (j.themes || []).slice();
          if (!cands.length && j.primary) cands = [j.primary];
          cands = cands.filter(function (t) { return t && t.name; }).sort(function (a, b) {
            var ar = Number(a.rank), br = Number(b.rank);
            if (isFinite(ar) && isFinite(br)) return ar - br;
            return isFinite(ar) ? -1 : (isFinite(br) ? 1 : 0);
          });
          var p = cands[0];
          if (!p || !p.name) return;
          var rec = { name: p.name, rank: p.rank || null, avgPct: p.changeRate };
          if (cands.length > 1) {
            rec.more = cands.slice(1, 4).map(function (t) { return t.name + (t.rank ? ' ' + t.rank + '위' : ''); }).join(' · ');
          }
          ST.themeMap[it.code] = rec;
          var c = themeCache();
          c.map[it.code] = rec;
          lsSet(LS_THEME, JSON.stringify(c));
          render();
        })
        .catch(function () { /* 테마 조회 실패는 '미매칭'으로 남긴다(추정하지 않는다) */ });
    });
  }

  /* ------------------------------------------------------------ 상태줄 */
  function paintSrc() {
    var el = $('wltSrc');
    if (!el) return;
    var n = list().length;
    var live = ST.liveAt ? '실시간 시세 ' + hhmmss(ST.liveAt) + ' 갱신 · 20초 폴링' : '실시간 시세 연결 중…';
    var tabs = ST.tabsAt ? '테마 ' + hhmmss(ST.tabsAt) + ' 갱신' : '테마 연결 중…';
    var w = SW();
    var st = w && w.state ? w.state() : null;
    var cloud = '';
    if (st) {
      if (st.status === 'ok') cloud = '☁️ 폰·PC 동기화됨';
      else if (st.status === 'syncing') cloud = '☁️ 동기화 중…';
      else if (st.status === 'error') cloud = '⚠️ 클라우드 실패 — 이 기기에 저장됨';
      else cloud = '이 기기에 저장됨';
    }
    el.textContent = '관종 ' + n + '종목 · ' + live + ' · ' + tabs + ' · ' + cloud;
  }
  function setMsg(t) { ST.msg = t || ''; var el = $('wltMsg'); if (el) el.textContent = ST.msg; }

  /* ------------------------------------------------------------ 카드 동작 */
  function onGridClick(e) {
    var t = e.target;
    var card = t && t.closest ? t.closest('.wl-card') : null;
    if (!card) return;
    var key = card.getAttribute('data-key');
    var w = SW();
    var it = w && w.items ? w.items()[key] : null;
    if (!it || it.del) return;
    var meta = { code: it.code, name: it.name, market: it.market };
    var btn = t.closest('[data-act]');
    if (!btn) { openDetailFor(it); return; }
    if (e.stopPropagation) e.stopPropagation();
    var act = btn.getAttribute('data-act');
    if (act === 'edit') { if (w && w.edit) w.edit(meta, card); }
    else if (act === 'bucket') {
      if (w && w.setBucket) w.setBucket(meta, bucketOf(it) === 'today' ? 'prev' : 'today');
    } else if (act === 'del') {
      if (w && w.remove) w.remove(meta);
    }
  }

  function openDetailFor(it) {
    var p = (it.code && ST.prices[it.code]) || {};
    var priceTxt = isFinite(Number(p.price)) ? nf(p.price) + '원' : '';
    var pctTxt = isFinite(Number(p.changePct)) ? ((Number(p.changePct) > 0 ? '+' : '') + Number(p.changePct).toFixed(2) + '%') : '';
    var th = themeOf(it.code);
    var desc = '★ 관심종목 · ' + (bucketOf(it) === 'today' ? '🌙 당일 관종' : '🌅 전일 관종')
      + (th && th.name ? ' · ' + th.name + (th.rank ? ' ' + th.rank + '위' : '') : '')
      + (it.buy ? ' · 매수 ' + it.buy : '') + (it.stop ? ' · 손절 ' + it.stop : '')
      + (it.memo ? ' · ' + it.memo : '')
      + ' — 상세 일봉은 /api/stock-chart 실측(당일 봉 포함)입니다.';
    try {
      if (typeof window.openDetail === 'function') {
        window.openDetail(it.name + (it.code ? ' (' + it.code + ')' : ''), priceTxt, pctTxt, desc, '현재가', '등락률');
        return;
      }
    } catch (e) { /* 아래 폴백 */ }
    try {
      if (it.code && window.HonginkiTab && typeof window.HonginkiTab.openChart === 'function') {
        window.HonginkiTab.openChart(it.code);
      }
    } catch (e2) { /* */ }
  }

  /* ------------------------------------------------------------ 추가 */
  function addStock() {
    var inp = $('wltAddInput');
    var q = inp && inp.value ? String(inp.value).trim() : '';
    if (!q) { setMsg('종목명 또는 6자리 코드를 입력하세요.'); return; }
    var w = SW();
    if (!w) { setMsg('⚠️ 관심종목 저장소를 아직 불러오지 못했습니다 — 잠시 후 다시 시도하세요.'); return; }
    if (/^(?:\d{6}|\d{4}[A-Z]\d)$/.test(q)) {
      var known = (window.stockCodes && window.stockCodes[q]) || '';
      if (!known) {
        for (var nm in (window.stockCodes || {})) {
          if (window.stockCodes[nm] === q) { known = nm; break; }
        }
      }
      setMsg('⏳ ' + q + ' 종목 확인 중…');
      fetch('/api/stock-live?codes=' + q + '&light=1', { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          var s = (j && j.stocks && j.stocks[0]) || null;
          var name = (s && s.name) || known || q;
          commitAdd({ code: q, name: name, market: (s && s.market) || '' });
        })
        .catch(function () { commitAdd({ code: q, name: known || q, market: '' }); });
      return;
    }
    setMsg('⏳ "' + q + '" 종목코드 확인 중…');
    fetch('/api/stock-chart?q=' + encodeURIComponent(q) + '&count=20', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || j.ok !== true || !j.code) { setMsg('⚠️ "' + q + '" 종목을 찾지 못했습니다 — 종목명을 다시 확인하세요.'); return; }
        commitAdd({ code: String(j.code), name: j.name || q, market: j.market || '' });
      })
      .catch(function () { setMsg('⚠️ 종목 조회에 실패했습니다 — 잠시 후 다시 시도하세요.'); });
  }
  function commitAdd(meta) {
    var w = SW();
    if (!w) return;
    var already = w.get ? w.get(meta.code, meta.name) : null;
    if (already) {
      setMsg('이미 ★ 담긴 종목입니다 — 카드에서 바로 수정할 수 있습니다.');
      return;
    }
    w.note(meta, {});
    var inp = $('wltAddInput');
    if (inp) inp.value = '';
    setMsg('✅ ' + meta.name + (meta.code ? ' (' + meta.code + ')' : '') + ' 추가 — 오늘 날짜라 🌙 당일 관종으로 담겼습니다.');
    ST.view = 'all';
    if (ST.theme !== 'all') ST.theme = 'all';
    saveUi();
    render();
    setTimeout(function () {
      var grid = $('wltGrid');
      var card = grid ? grid.querySelector('.wl-card[data-code="' + meta.code + '"]') : null;
      if (w.edit) w.edit(meta, card);
    }, 160);
  }

  /* ------------------------------------------------------------ 동기화 */
  function doSync() {
    var w = SW();
    if (!w || !w.sync) return;
    setMsg('☁️ 클라우드와 맞추는 중…');
    Promise.resolve(w.sync()).then(function () {
      render();
      var st = w.state ? w.state() : null;
      setMsg(st && st.status === 'ok' ? '☁️ 동기화 완료 — 폰·PC가 같은 목록입니다.' : '⚠️ 클라우드 동기화 실패 — 이 기기에 저장했습니다.');
    }).catch(function () { setMsg('⚠️ 클라우드 동기화 실패 — 이 기기에 저장했습니다.'); });
  }

  /* ------------------------------------------------------------ 열기/닫기 */
  function open() {
    if (typeof window.switchView === 'function') {
      window.switchView('watchlist', null);
    } else {
      var host = $('tabWatchlist');
      if (host) host.style.display = 'block';
      onShow();
    }
  }
  function onShow() {
    ST.on = true;
    loadUi();
    hydrateThemeCache();
    mount();
    render();
    fetchTabs(true);
    pollPrices(true);
    if (ST.timerLive) clearInterval(ST.timerLive);
    ST.timerLive = setInterval(function () {
      if (document.visibilityState === 'visible') pollPrices(false);
    }, LIVE_MS);
    if (ST.timerTabs) clearInterval(ST.timerTabs);
    ST.timerTabs = setInterval(function () {
      if (document.visibilityState === 'visible') { fetchTabs(false); render(); }
    }, TAB_MS);
  }
  function onHide() {
    ST.on = false;
    if (ST.timerLive) { clearInterval(ST.timerLive); ST.timerLive = null; }
    if (ST.timerTabs) { clearInterval(ST.timerTabs); ST.timerTabs = null; }
  }

  /* ------------------------------------------------------------ 부트 */
  function boot() {
    var w = SW();
    if (w && typeof w.onChange === 'function') {
      w.onChange(function () { if (ST.on) render(); else { var c = $('wlTabCount'); if (c) c.textContent = '(' + list().length + ')'; } });
    }
    if ($('tabWatchlist')) {
      var c = $('wlTabCount');
      if (c) c.textContent = '(' + list().length + ')';
    }
    /* 화면이 켜져 있을 때 탭이 열려 있으면 자정을 넘겨도 전일/당일 표기가 따라간다 */
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && ST.on) { render(); pollPrices(false); fetchTabs(false); }
    });
  }

  window.WatchTab = {
    version: VERSION,
    open: open,
    onShow: onShow,
    onHide: onHide,
    render: render,
    refresh: function () { render(); pollPrices(true); fetchTabs(true); },
    state: function () {
      return {
        view: ST.view, theme: ST.theme, count: list().length,
        prices: Object.keys(ST.prices).length,
        candles: Object.keys(ST.candles).length,
        themes: Object.keys(ST.themeMap).length,
        liveAt: ST.liveAt, tabsAt: ST.tabsAt, msg: ST.msg
      };
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
