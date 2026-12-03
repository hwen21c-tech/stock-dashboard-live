/* ══════════════════════════════════════════════════════════════════════════
 * 🦊 폭스 컴퍼니 v3 — 7부서 실전 자동화 오피스 (프론트)
 *   · 픽셀 평면도 7부서 + 중앙 복도 + 회의실
 *   · Working / Idle / 결재 대기 / 오류 실시간 카운터
 *   · 책상 위 상태 배지 · 머리 위 말풍선 · 직원 클릭 → 전용 지시창
 *   · 🎤 음성 지시(ko-KR) · 부서별 원클릭 명령 칩 · 부서 고정 지침
 *   · 우측 4탭: 직원 지시 / 결재·산출물함 / 텔레그램·일정 / 활동 로그
 * ══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var HOST = location.hostname;
  var QS = new URLSearchParams(location.search);
  var API = (function () {
    var o = QS.get('api');
    if (o) return String(o).replace(/\/+$/, '');
    return /(^|\.)github\.io$/i.test(HOST) ? 'https://stock-dashboard-live-bice.vercel.app' : location.origin;
  })();
  var ENDPOINT = API + '/api/company-task';

  /* ────────────────────────── 부서 모델 ────────────────────────── */
  var DEPTS = [
    { key: 'secretary', name: '비서·일정팀', short: '비서', icon: '🗓️', staff: '비서 연오랑',
      role: '일정 · 할 일 · 사주 · 하루 결산',
      pal: { wall: '#233049', wall2: '#1B2740', accent: '#F3C77B', shirt: '#C98A3E', hair: '#3A2A1E', screen: '#FBBF24', rug: '#6B563A', floor: '#6B4A2F' },
      chips: ['오늘 일정과 마감 임박 할 일 3줄로 정리', '이번 주 일정에서 겹치는 것 확인', '오늘의 운세·컨디션 포인트', '12월 11일 11시 회의 추가'] },
    { key: 'economy', name: '경제·증시팀', short: '증시', icon: '📈', staff: '리서처 폭스',
      role: '관제탑 · 1초 체커 · 텔레그램 알람',
      pal: { wall: '#1E3346', wall2: '#17293A', accent: '#4ADE80', shirt: '#2E7D5A', hair: '#2B2B2F', screen: '#4ADE80', rug: '#3F5F55', floor: '#5E4630' },
      chips: ['지금 시장 사실과 주도 테마 3개', '최근 개인 텔레그램 알람 정리', '다음 장 확인할 것만 3개', '성적표에서 틀린 판정 복기'] },
    { key: 'content', name: '콘텐츠·스튜디오팀', short: '콘텐츠', icon: '✍️', staff: '작가 여우',
      role: '블로그 · 쇼츠 · 이모티콘 · 사주',
      pal: { wall: '#2C2440', wall2: '#231C34', accent: '#B794F6', shirt: '#7C3AED', hair: '#2C2436', screen: '#F0ABFC', rug: '#4E3F63', floor: '#63452E' },
      chips: ['🛒 쇼핑 커넥트 인기상품 3개+글', '이차전지 책 3권 블로그 원고 3편', '오늘 시장 흐름 쇼츠 45초 대본', '제목 3안과 태그 10개'] },
    { key: 'review', name: '체험단·리뷰팀', short: '체험단', icon: '🛍️', staff: '스카우트 폭스',
      role: '오늘의 체험단 · 신청 한마디',
      pal: { wall: '#3A2A22', wall2: '#2D211B', accent: '#FF9A5E', shirt: '#D1662F', hair: '#40261A', screen: '#FDBA74', rug: '#5E4433', floor: '#6A4A2E' },
      chips: ['이번 주 지원할 체험단 TOP 5와 신청 한마디', '마감 임박 D-1~3만 추리기', '가족 방문형만 골라줘', '당첨됐을 때 리뷰 초안'] },
    { key: 'research', name: '리서치팀', short: '리서치', icon: '🔍', staff: '리서처 여우',
      role: '뉴스 RSS · 웹 검색 · 4단 보고서',
      pal: { wall: '#1D3040', wall2: '#162634', accent: '#5CC8FF', shirt: '#0E7490', hair: '#22262E', screen: '#67E8F9', rug: '#3A5563', floor: '#5C4229' },
      chips: ['전고체 배터리 양산 동향 보고서', '이차전지 소재 가격 3개월 흐름', '삼성SDI 최근 공시·뉴스 정리', '경쟁사 기술 비교 보고서'] },
    { key: 'game', name: '게임·학습앱팀', short: '게임', icon: '🎮', staff: '개발 여우',
      role: '포켓몬 배틀 · 카드 · 언어/산수',
      pal: { wall: '#262E48', wall2: '#1E2438', accent: '#F472B6', shirt: '#DB2777', hair: '#2A2333', screen: '#F9A8D4', rug: '#4A3E5E', floor: '#60442C' },
      chips: ['둘째(6살)용 새 산수 미니게임 기획', '첫째 언어 앱에 복습 모드 추가 스펙', '카드팩 뽑기 확률 개선안', '모바일 400px에서 깨지는 곳 점검 스펙'] },
    { key: 'system', name: '시스템·운영실', short: '운영', icon: '⚙️', staff: '운영 여우',
      role: '알람 · 브리핑 상태 · API 헬스',
      pal: { wall: '#242B33', wall2: '#1B2128', accent: '#94A3B8', shirt: '#475569', hair: '#1F2937', screen: '#38BDF8', rug: '#3B4654', floor: '#59412C' } }
  ];
  var DEPT_BY = {};
  DEPTS.forEach(function (d) { DEPT_BY[d.key] = d; });

  var STATE_LABEL = { idle: '대기', work: '일하는 중', appr: '결재 대기', bad: '오류' };
  var RUN_LABEL = {
    secretary: '🗓️ 일정 확인 중', economy: '📈 시장 읽는 중', content: '✍️ 원고 쓰는 중',
    review: '🛍️ 체험단 고르는 중', research: '🔍 웹 검색 중', game: '🎮 스펙 쓰는 중', system: '⚙️ 점검 중'
  };

  var state = {
    sel: 'secretary', tab: 'ask', speed: 1, sound: false,
    status: {}, desks: {}, artifacts: [], morning: null, schedule: null, google: null, saju: null,
    rules: {}, bridge: '', bridgeKey: '', busy: {}, reports: {}, lastError: {}, mode: 'new',
    startedAt: Date.now(), officeAt: '', hover: null, bubble: null, bubbleUntil: 0
  };
  DEPTS.forEach(function (d) { state.status[d.key] = 'idle'; state.busy[d.key] = false; });

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d || 0); }

  /* ────────────────────────── 시간·저장 ────────────────────────── */
  function kst() {
    var p = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(new Date());
    var g = function (t) { return (p.find(function (x) { return x.type === t; }) || {}).value || ''; };
    return { y: g('year'), mo: g('month'), d: g('day'), hh: g('hour'), mi: g('minute'), ss: g('second'), wd: { Sun: '일', Mon: '월', Tue: '화', Wed: '수', Thu: '목', Fri: '금', Sat: '토' }[g('weekday')] || '' };
  }
  function stamp() { var t = kst(); return t.mo + '/' + t.d + '(' + t.wd + ') ' + t.hh + ':' + t.mi + ':' + t.ss; }
  function shortAt(v) {
    var s = String(v || '');
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    if (m) return m[2] + '/' + m[3] + ' ' + m[4] + ':' + m[5];
    return s.length > 18 ? s.slice(0, 18) : s;
  }
  function relTime(v) {
    var t = Date.parse(v);
    if (!isFinite(t)) return shortAt(v);
    var diff = (Date.now() - t) / 60000;
    if (diff < 1) return '방금';
    if (diff < 60) return Math.round(diff) + '분 전';
    if (diff < 1440) return Math.round(diff / 60) + '시간 전';
    return Math.round(diff / 1440) + '일 전';
  }

  var LS = { theme: 'foxco3.theme', sound: 'foxco3.sound', speed: 'foxco3.speed', rules: 'foxco3.rules', bridge: 'foxco3.bridge', bridgeKey: 'foxco3.bridgeKey' };
  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  /* ────────────────────────── API ────────────────────────── */
  function post(body, ms) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, ms || 70000);
    if (state.bridge) body.googleBridgeUrl = state.bridge;
    if (state.bridgeKey) body.googleBridgeKey = state.bridgeKey;
    return fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'bad_response', errorDetail: 'HTTP ' + r.status }; }); })
      .catch(function (e) {
        if (e && e.name === 'AbortError') return { ok: false, error: 'timeout', errorDetail: '응답이 늦어 끊었습니다.' };
        return { ok: false, error: 'network', errorDetail: 'API 연결 실패: ' + ((e && e.message) || '') };
      })
      .finally(function () { clearTimeout(timer); });
  }

  function errText(r) {
    if (!r) return '응답 없음';
    var map = { missing_gemini_key: 'Gemini 키 없음', gemini_quota: 'Gemini 한도 소진', gemini_failed: 'Gemini 응답 실패', no_live_data: '실측 자료 없음', bad_json: '보고서 형식 깨짐', timeout: '시간 초과', network: 'API 연결 실패', no_telegram_token: '텔레그램 토큰 없음', telegram_failed: '텔레그램 발송 실패', no_review_data: '체험단 자료 없음', no_datetime: '날짜·시간 못 읽음', no_title: '제목 못 읽음' };
    var base = map[r.error] || r.error || '알 수 없는 오류';
    var d = String(r.errorDetail || r.message || '').replace(/\s+/g, ' ').trim();
    return d ? base + ' — ' + (d.length > 110 ? d.slice(0, 108) + '…' : d) : base;
  }

  var toastTimer = null;
  function toast(msg, icon) {
    var t = $('toast');
    t.textContent = (icon ? icon + ' ' : '') + msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 4200);
  }
  function beep(freq, dur, type, vol) {
    if (!state.sound) return;
    try {
      if (!beep.ctx) beep.ctx = new (window.AudioContext || window.webkitAudioContext)();
      var a = beep.ctx, o = a.createOscillator(), g = a.createGain();
      o.type = type || 'square'; o.frequency.value = freq || 520;
      g.gain.setValueAtTime(vol || .025, a.currentTime);
      g.gain.exponentialRampToValueAtTime(.0001, a.currentTime + (dur || .06));
      o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + (dur || .06));
    } catch (e) {}
  }
  function copyText(text, msg) {
    var done = function () { toast(msg || '복사했습니다.', '📋'); beep(760, .05); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () { legacyCopy(text, done); });
    } else legacyCopy(text, done);
  }
  function legacyCopy(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { toast('복사 실패 — 본문을 직접 선택해 주세요.', '⚠️'); }
    document.body.removeChild(ta);
  }

  /* ────────────────────────── 로그 ────────────────────────── */
  function log(kind, msg) {
    var box = $('logBox');
    if (!box) return;
    var d = el('div');
    d.innerHTML = '<span class="t">' + stamp() + '</span> <span class="' + kind + '">' + esc(msg) + '</span>';
    box.appendChild(d);
    while (box.children.length > 260) box.removeChild(box.firstChild);
    box.scrollTop = box.scrollHeight;
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }); }

  /* ══════════════════════════════════════════════════════════════════════
   * 2. 캔버스 — 픽셀 오피스
   * ══════════════════════════════════════════════════════════════════════ */
  var canvas = $('office'), ctx = canvas.getContext('2d');
  var cwrap = $('cwrap');
  var L = null;          // 레이아웃
  var CW = 0, CH = 0;
  var workers = {}, pups = [], glowPhase = 0, lastFrame = 0;

  function roomSet(compact) {
    if (!compact) {
      var xs = [24, 308, 592, 876], rw = 272, y1 = 56, y2 = 480, rh = 286;
      return {
        W: 1160, H: 800, compact: false,
        build: { x: 12, y: 12, w: 1136, h: 776 },
        hall: { x: 24, y: 348, w: 1112, h: 126, horiz: true },
        rooms: {
          secretary: { x: xs[0], y: y1, w: rw, h: rh, side: 'top' },
          economy: { x: xs[1], y: y1, w: rw, h: rh, side: 'top' },
          content: { x: xs[2], y: y1, w: rw, h: rh, side: 'top' },
          review: { x: xs[3], y: y1, w: rw, h: rh, side: 'top' },
          research: { x: xs[0], y: y2, w: rw, h: 246, side: 'bottom' },
          game: { x: xs[1], y: y2, w: rw, h: 246, side: 'bottom' },
          system: { x: xs[2], y: y2, w: rw, h: 246, side: 'bottom' },
          meeting: { x: xs[3], y: y2, w: rw, h: 246, side: 'bottom', meeting: true }
        },
        lobby: { x: 24, y: 734, w: 1112, h: 46 }
      };
    }
    var y0 = 52, rh2 = 208, gap = 8;
    return {
      W: 720, H: 1010, compact: true,
      build: { x: 8, y: 8, w: 704, h: 994 },
      hall: { x: 320, y: 52, w: 80, h: 896, horiz: false },
      rooms: {
        secretary: { x: 16, y: y0, w: 296, h: rh2, side: 'L' },
        economy: { x: 16, y: y0 + (rh2 + gap), w: 296, h: rh2, side: 'L' },
        content: { x: 16, y: y0 + (rh2 + gap) * 2, w: 296, h: rh2, side: 'L' },
        review: { x: 16, y: y0 + (rh2 + gap) * 3, w: 296, h: rh2, side: 'L' },
        research: { x: 408, y: y0, w: 296, h: rh2, side: 'R' },
        game: { x: 408, y: y0 + (rh2 + gap), w: 296, h: rh2, side: 'R' },
        system: { x: 408, y: y0 + (rh2 + gap) * 2, w: 296, h: rh2, side: 'R' },
        meeting: { x: 408, y: y0 + (rh2 + gap) * 3, w: 296, h: rh2, side: 'R', meeting: true }
      },
      lobby: { x: 16, y: 954, w: 688, h: 36 }
    };
  }

  function buildLayout() {
    var compact = window.innerWidth < 780 || cwrap.clientWidth < 620;
    L = roomSet(compact);
    CW = L.W; CH = L.H;
    Object.keys(L.rooms).forEach(function (k) {
      var r = L.rooms[k];
      r.cx = r.x + r.w / 2;
      if (r.side === 'top') { r.doorX = r.cx - 16; r.doorY = r.y + r.h - 3; r.doorW = 32; r.doorH = 4; }
      if (r.side === 'bottom') { r.doorX = r.cx - 16; r.doorY = r.y - 1; r.doorW = 32; r.doorH = 4; }
      if (r.side === 'L') { r.doorX = r.x + r.w - 3; r.doorY = r.y + r.h / 2 - 16; r.doorW = 4; r.doorH = 32; }
      if (r.side === 'R') { r.doorX = r.x - 1; r.doorY = r.y + r.h / 2 - 16; r.doorW = 4; r.doorH = 32; }
      // 가구 배치
      var dw = Math.round(Math.min(r.w - 56, compact ? 132 : 150));
      r.desk = { x: Math.round(r.x + (r.w - dw) / 2), y: r.y + r.h - (compact ? 58 : 74), w: dw, h: compact ? 26 : 30 };
      r.worker = { x: r.cx, y: r.desk.y - (compact ? 6 : 8) };
      r.plant = { x: r.x + 14, y: r.y + r.h - (compact ? 26 : 34) };
      r.shelf = { x: r.x + r.w - 30, y: r.y + 30, w: 22, h: compact ? 50 : 64 };
      r.frame = { x: r.x + 16, y: r.y + 30, w: compact ? 30 : 36, h: compact ? 22 : 26 };
    });
    resize();
    resetWorkers();
  }

  function resize() {
    if (!L) return;
    var cssW = cwrap.clientWidth || 900;
    var cssH = Math.round(cssW * L.H / L.W);
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.style.height = cssH + 'px';
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    L.scale = (cssW * dpr) / L.W;
  }

  function resetWorkers() {
    workers = {};
    DEPTS.forEach(function (d, i) {
      var r = L.rooms[d.key];
      workers[d.key] = { x: r.worker.x, y: r.worker.y, phase: i * 1.3, blink: (i * 2.1) % 5, bob: 0 };
    });
    pups = [
      { x: L.hall.horiz ? L.hall.x + 120 : L.hall.y + 220, t: 0, dir: 1, speed: 16, size: 1 },
      { x: L.hall.horiz ? L.hall.x + 620 : L.hall.y + 600, t: 2.4, dir: -1, speed: 12, size: .85 }
    ];
  }

  /* 픽셀 헬퍼 */
  function R(x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); }
  function RB(x, y, w, h, c, line, lw) {
    R(x, y, w, h, c);
    ctx.strokeStyle = line; ctx.lineWidth = lw || 1;
    ctx.strokeRect(Math.round(x) + .5, Math.round(y) + .5, Math.round(w) - 1, Math.round(h) - 1);
  }
  function T(text, x, y, size, color, align, bold) {
    ctx.font = (bold ? '700 ' : '') + size + 'px Galmuri11, DungGeunMo, monospace';
    ctx.fillStyle = color; ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(text, Math.round(x), Math.round(y));
  }
  function measure(text, size, bold) {
    ctx.font = (bold ? '700 ' : '') + size + 'px Galmuri11, DungGeunMo, monospace';
    return ctx.measureText(text).width;
  }
  function isDark() { return !document.documentElement.classList.contains('light'); }
  function P() {
    return isDark()
      ? { sky1: '#0A1226', sky2: '#16243C', outer: '#070B14', wall: '#151F31', wallBand: '#1E2C44', wallEdge: '#0E1726', floor: '#5E4129', floor2: '#6B4A2F', plank: 'rgba(0,0,0,.18)', tile: '#1A2740', tile2: '#21304C', grout: '#0E1726', desk: '#8A5A34', desk2: '#A76E42', deskEdge: '#5A3A20', ink: '#E8EEF8', muted: '#8EA2BF', gold: '#F3C77B', gold2: '#FFE1AE', fox: '#FF6B2C', glass: '#7FD4FF', plant: '#2F7A4F', plant2: '#3E9A63', rug: 'rgba(255,255,255,.05)', line: 'rgba(255,255,255,.10)' }
      : { sky1: '#BFE6F7', sky2: '#E8F6FB', outer: '#C9B79B', wall: '#F1E6D4', wallBand: '#E4D5BE', wallEdge: '#C7B69B', floor: '#C99C69', floor2: '#D8AC77', plank: 'rgba(120,80,40,.14)', tile: '#E7DBC8', tile2: '#F1E7D7', grout: '#CDBCA2', desk: '#B07A4A', desk2: '#C68C58', deskEdge: '#7C5330', ink: '#2A2016', muted: '#7A6A56', gold: '#A9711F', gold2: '#8A5A18', fox: '#E2551C', glass: '#8FD7F2', plant: '#3F8F5F', plant2: '#57A874', rug: 'rgba(120,80,40,.10)', line: 'rgba(0,0,0,.12)' };
  }

  var FUR = '#FF7A3C', FUR2 = '#FF9C63', CREAM = '#FFE8CF';

  function drawSky(p) {
    var g = ctx.createLinearGradient(0, 0, 0, 60);
    g.addColorStop(0, p.sky1); g.addColorStop(1, p.sky2);
    ctx.fillStyle = g; ctx.fillRect(0, 0, CW, 60);
    if (isDark()) {
      for (var i = 0; i < 40; i++) {
        var x = (i * 173) % CW, y = (i * 37) % 46;
        ctx.globalAlpha = .3 + .7 * Math.abs(Math.sin(glowPhase * .8 + i));
        R(x, y, 2, 2, '#DCEAFF');
      }
      ctx.globalAlpha = 1;
      // 달
      var mx = CW - 84;
      [[8, 14, 18, 22, 22, 18, 14, 8]].forEach(function (rows) {
        rows.forEach(function (w, k) { R(mx + (22 - w) / 2, 8 + k * 3, w, 3, '#E9F2FF'); });
      });
      R(mx + 6, 16, 4, 3, '#C9D6E8'); R(mx + 12, 20, 3, 3, '#C9D6E8');
    } else {
      [[40, 10, 90, 16], [200, 6, 70, 12], [420, 14, 100, 14]].forEach(function (c, k) {
        var cx = c[0] + Math.sin(glowPhase * .1 + k) * 8;
        R(cx, c[1], c[2], c[3], 'rgba(255,255,255,.85)');
        R(cx + 12, c[1] - 6, c[2] - 30, c[3] + 8, 'rgba(255,255,255,.9)');
      });
    }
  }

  function drawBuilding(p) {
    var b = L.build;
    R(b.x, b.y, b.w, b.h, p.outer);
    R(b.x + 3, b.y + 3, b.w - 6, b.h - 6, p.wall);
    // 건물 외곽 하이라이트
    R(b.x + 3, b.y + 3, b.w - 6, 2, isDark() ? '#2A3B58' : '#FFF9EE');
    R(b.x + 3, b.y + b.h - 5, b.w - 6, 2, isDark() ? '#0A121F' : '#C3B196');
  }


  /* 방 안 가구·직원 크기 기준 */
  function metrics(r) {
    var compact = !!L.compact;
    return {
      wallH: compact ? 26 : 32,
      deskW: Math.round(Math.min(r.w - 74, compact ? 138 : 156)),
      deskH: compact ? 26 : 30,
      deskY: r.y + r.h - (compact ? 62 : 80)
    };
  }

  function drawRoom(p, key, r) {
    var d = DEPT_BY[key];
    var meeting = !!r.meeting;
    var pal = d ? d.pal : { accent: '#F3C77B', shirt: '#64748B', hair: '#1F2937', screen: '#38BDF8', rug: '#3B4654', floor: '#6B4A2F' };
    var st = meeting ? 'idle' : state.status[key];
    var selected = !meeting && state.sel === key;
    var hover = state.hover === key;
    var m = metrics(r);
    var wallH = m.wallH;

    /* ── 바닥(마루) ── */
    R(r.x, r.y, r.w, r.h, isDark() ? '#121A29' : '#EFE3D0');
    R(r.x, r.y + wallH, r.w, r.h - wallH, isDark() ? '#4E3624' : '#C99C69');
    for (var fy = r.y + wallH; fy < r.y + r.h; fy += 10) {
      var alt = ((fy - r.y) / 10) % 2;
      R(r.x, fy, r.w, 10, alt ? (isDark() ? '#573D29' : '#D2A472') : (isDark() ? '#4C3423' : '#C4945F'));
      R(r.x, fy, r.w, 1, isDark() ? 'rgba(0,0,0,.28)' : 'rgba(120,80,40,.22)');
      // 나뭇결
      R(r.x + ((fy * 7) % (r.w - 30)) + 8, fy + 4, 16, 1, isDark() ? 'rgba(0,0,0,.16)' : 'rgba(120,80,40,.12)');
      R(r.x + ((fy * 13) % (r.w - 60)) + 30, fy + 7, 10, 1, isDark() ? 'rgba(255,255,255,.05)' : 'rgba(255,255,255,.35)');
    }
    // 창문 빛이 바닥에 떨어지는 사각형
    var wlx = r.x + r.w - (L.compact ? 56 : 66);
    ctx.globalAlpha = isDark() ? .10 : .35;
    ctx.fillStyle = isDark() ? '#8FD7F2' : '#FFF6D8';
    ctx.beginPath();
    ctx.moveTo(wlx, r.y + wallH);
    ctx.lineTo(wlx + 52, r.y + wallH);
    ctx.lineTo(wlx + 30, r.y + r.h - 6);
    ctx.lineTo(wlx - 22, r.y + r.h - 6);
    ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 1;
    // 걸레받이
    R(r.x, r.y + r.h - 4, r.w, 4, isDark() ? '#3A2A1B' : '#A97F52');

    /* ── 벽 ── */
    R(r.x, r.y, r.w, wallH, isDark() ? pal.wall || '#1E2A40' : '#F4EAD8');
    R(r.x, r.y, r.w, wallH, isDark() ? 'rgba(255,255,255,.03)' : 'rgba(255,255,255,.55)');
    for (var wx2 = r.x + 6; wx2 < r.x + r.w - 6; wx2 += 18) R(wx2, r.y + 4, 1, wallH - 4, isDark() ? 'rgba(0,0,0,.16)' : 'rgba(150,120,80,.14)');
    for (var wx3 = r.x + 15; wx3 < r.x + r.w - 6; wx3 += 18) R(wx3, r.y + 4, 1, wallH - 4, isDark() ? 'rgba(255,255,255,.03)' : 'rgba(255,255,255,.5)');
    R(r.x, r.y + wallH - 4, r.w, 4, isDark() ? 'rgba(0,0,0,.35)' : '#D9C6A8');
    R(r.x, r.y + wallH - 4, r.w, 1, isDark() ? 'rgba(255,255,255,.08)' : 'rgba(255,255,255,.7)');

    /* ── 창문(하늘·등잔 불빛) ── */
    var ww = L.compact ? 46 : 54, wh = L.compact ? 14 : 16;
    var wx = r.x + r.w - ww - 10, wy = r.y + 4;
    R(wx - 3, wy - 3, ww + 6, wh + 6, isDark() ? '#0C1422' : '#C9B392');
    var sg = ctx.createLinearGradient(wx, wy, wx, wy + wh);
    sg.addColorStop(0, isDark() ? '#0F2A4A' : '#BFE9FA');
    sg.addColorStop(1, isDark() ? '#2B4C74' : '#EAF8FF');
    ctx.fillStyle = sg; ctx.fillRect(wx, wy, ww, wh);
    if (isDark()) {
      R(wx + 7, wy + 4, 1, 1, '#FFF3C4'); R(wx + 18, wy + 9, 1, 1, '#FFF3C4'); R(wx + 33, wy + 5, 1, 1, '#DCE9FF');
      R(wx + ww - 12, wy + 2, 5, 5, '#F2F7FF'); R(wx + ww - 9, wy + 1, 4, 4, '#F2F7FF');
    } else {
      R(wx + 5, wy + 5, 12, 2, 'rgba(255,255,255,.9)');
      R(wx + 26, wy + 10, 14, 2, 'rgba(255,255,255,.75)');
    }
    R(wx + ww / 2 - 1, wy, 2, wh, isDark() ? '#0C1422' : '#C9B392');
    R(wx, wy + wh / 2 - 1, ww, 2, isDark() ? '#0C1422' : '#C9B392');
    R(wx - 4, wy + wh + 3, ww + 8, 3, isDark() ? '#2A3A54' : '#E3D3B8');

    /* ── 부서 명패 ── */
    var label2 = meeting ? '🛋 회의실' : (d.icon + ' ' + d.short);
    var pw = Math.min(r.w - ww - 44, measure(label2, 10, true) + 22);
    var px2 = r.x + 10, py2 = r.y + 5;
    R(px2 + 2, py2 + 2, pw, 15, 'rgba(0,0,0,.32)');
    R(px2, py2, pw, 15, p.gold);
    R(px2, py2, pw, 4, p.gold2);
    R(px2, py2 + 12, pw, 3, isDark() ? '#B98736' : '#8C6116');
    ctx.strokeStyle = isDark() ? '#3B2008' : '#6B4A12'; ctx.lineWidth = 1;
    ctx.strokeRect(px2 + .5, py2 + .5, pw - 1, 14);
    T(label2, px2 + pw / 2, py2 + 8, 10, '#2B1503', 'center', true);

    /* ── 벽시계 ── */
    var ck = { x: r.x + r.w - ww - 30, y: r.y + 12 };
    R(ck.x - 1, ck.y - 1, 15, 15, isDark() ? '#0E1726' : '#B08A5A');
    R(ck.x, ck.y, 13, 13, isDark() ? '#E8EEF8' : '#FFFDF8');
    R(ck.x + 6, ck.y + 3, 1, 4, isDark() ? '#334155' : '#5A4632');
    R(ck.x + 6, ck.y + 6, 3, 1, isDark() ? '#334155' : '#5A4632');

    /* ── 벽 액자(여우 그림) ── */
    var f = r.frame;
    R(f.x + 1, f.y + 1, f.w, f.h, 'rgba(0,0,0,.25)');
    R(f.x, f.y, f.w, f.h, isDark() ? '#4A3520' : '#9A7448');
    R(f.x + 2, f.y + 2, f.w - 4, f.h - 4, isDark() ? '#7C5C3C' : '#FCEEDA');
    var fx = f.x + f.w / 2, fy2 = f.y + f.h / 2 + 1;
    R(fx - 6, fy2 - 1, 12, 6, FUR);
    R(fx - 5, fy2 - 5, 3, 4, FUR); R(fx + 2, fy2 - 5, 3, 4, FUR);
    R(fx - 4, fy2 - 4, 1, 1, CREAM); R(fx + 3, fy2 - 4, 1, 1, CREAM);
    R(fx - 3, fy2 + 1, 2, 2, '#2B1503'); R(fx + 2, fy2 + 1, 2, 2, '#2B1503');
    R(fx - 1, fy2 + 4, 3, 2, CREAM);

    /* ── 매달린 조명 + 바닥 빛웅덩이 ── */
    var lampX = r.x + r.w * .5, lampY = r.y + wallH;
    R(lampX - 1, lampY - wallH + 2, 1, 10, isDark() ? '#4B5B75' : '#B9A88D');
    var lg = ctx.createRadialGradient(lampX, lampY + 6, 2, lampX, lampY + 6, 46);
    lg.addColorStop(0, isDark() ? 'rgba(255,214,140,.20)' : 'rgba(255,236,190,.55)');
    lg.addColorStop(1, 'rgba(255,214,140,0)');
    ctx.fillStyle = lg; ctx.beginPath(); ctx.arc(lampX, lampY + 8, 46, 0, Math.PI * 2); ctx.fill();
    R(lampX - 9, lampY, 18, 4, isDark() ? '#2A3A54' : '#C9B392');
    R(lampX - 6, lampY + 4, 12, 2, isDark() ? '#FFD98A' : '#FFE9B8');

    /* ── 책장 ── */
    var s = r.shelf;
    R(s.x, s.y, s.w, s.h, isDark() ? '#4A3320' : '#966C42');
    R(s.x + 1, s.y + 1, s.w - 2, s.h - 2, isDark() ? '#3B2718' : '#7C5834');
    var rows = Math.max(2, Math.floor((s.h - 6) / 15));
    for (var bi = 0; bi < rows; bi++) {
      var by3 = s.y + 5 + bi * 15;
      R(s.x + 2, by3 + 9, s.w - 4, 2, isDark() ? '#2A1B0E' : '#5E4228');
      for (var bk = 0; bk < 3; bk++) {
        var colors = isDark() ? [['#C4523C', '#3F7A8C', '#C9A24B'], ['#547A3F', '#8C5A9E', '#B5603C'], ['#3F5D8C', '#B58A3C', '#7A8C3F']][bi % 3] : [['#D9705A', '#5B9AAE', '#E0BC69'], ['#6E9A55', '#A97CBC', '#CE7A54'], ['#5A80B5', '#CFA557', '#97A85B']][bi % 3];
        R(s.x + 3 + bk * 6, by3 + 3, 4, 6, colors[bk]);
      }
    }

    /* ── 화분(구석) ── */
    var pl = r.plant;
    R(pl.x + 3, pl.y + 10, 11, 10, isDark() ? '#7A4A2C' : '#B0703E');
    R(pl.x + 3, pl.y + 10, 11, 2, isDark() ? '#93583A' : '#C98B55');
    R(pl.x + 6, pl.y + 1, 5, 11, p.plant);
    R(pl.x + 1, pl.y + 5, 6, 5, p.plant2); R(pl.x + 11, pl.y + 3, 7, 6, p.plant2);
    R(pl.x + 4, pl.y - 2, 4, 4, p.plant); R(pl.x + 10, pl.y - 3, 4, 4, p.plant);

    if (meeting) {
      drawMeeting(p, r, m);
    } else {
      drawProps(p, r, m, key);
      /* ── 러그 ── */
      var rw = m.deskW + 36, rh = 20;
      var rx0 = r.cx - rw / 2, ry0 = m.deskY + m.deskH + 4;
      R(rx0, ry0, rw, rh, isDark() ? pal.rug : 'rgba(255,255,255,.45)');
      R(rx0 + 2, ry0 + 2, rw - 4, rh - 4, isDark() ? 'rgba(255,255,255,.05)' : 'rgba(255,255,255,.6)');
      R(rx0 + 6, ry0 + 6, rw - 12, 1, isDark() ? 'rgba(255,255,255,.06)' : 'rgba(160,120,70,.18)');

      /* ── 책상 ── */
      var dk = { x: r.cx - m.deskW / 2, y: m.deskY, w: m.deskW, h: m.deskH };
      R(dk.x + 6, dk.y + dk.h + 4, dk.w, 4, 'rgba(0,0,0,.28)');        // 그림자
      // 의자 등받이(직원 뒤)
      R(r.cx - 11, dk.y - 12, 22, 14, isDark() ? '#22314A' : '#A9B5C6');
      R(r.cx - 9, dk.y - 10, 18, 10, isDark() ? '#2C3E5C' : '#BCC8D8');
      // 상판
      R(dk.x, dk.y, dk.w, dk.h, p.desk2);
      R(dk.x, dk.y, dk.w, 3, isDark() ? '#D9A472' : '#E2B183');
      R(dk.x + 2, dk.y + 3, dk.w - 4, 2, 'rgba(255,255,255,.10)');
      // 앞판 + 서랍
      R(dk.x, dk.y + dk.h - 9, dk.w, 9, p.desk);
      R(dk.x + 5, dk.y + dk.h - 7, dk.w / 2 - 9, 5, isDark() ? 'rgba(0,0,0,.18)' : 'rgba(120,80,40,.16)');
      R(dk.x + dk.w / 2 + 4, dk.y + dk.h - 7, dk.w / 2 - 9, 5, isDark() ? 'rgba(0,0,0,.18)' : 'rgba(120,80,40,.16)');
      R(dk.x + dk.w / 2 - 5, dk.y + dk.h - 5, 6, 1, isDark() ? '#3B2614' : '#8A5A30');
      R(dk.x + dk.w / 2 + 10, dk.y + dk.h - 5, 6, 1, isDark() ? '#3B2614' : '#8A5A30');
      // 다리
      R(dk.x + 4, dk.y + dk.h + 3, 4, 7, p.deskEdge);
      R(dk.x + dk.w - 8, dk.y + dk.h + 3, 4, 7, p.deskEdge);

      /* ── 듀얼 모니터 ── */
      var glow = st === 'work' ? '#4ADE80' : st === 'bad' ? '#FB7185' : (pal.screen || '#7DD3FC');
      var pulse = st === 'work' ? .7 + .3 * Math.sin(glowPhase * 4) : .95;
      var mw = L.compact ? 22 : 26, mh = L.compact ? 15 : 17;
      var baseY = dk.y - mh - 2;
      [r.cx - mw - 4, r.cx + 4].forEach(function (mx2) {
        // 스탠드
        R(mx2 + mw / 2 - 2, baseY + mh, 4, 4, isDark() ? '#0B1220' : '#7C8A9A');
        R(mx2 + mw / 2 - 6, baseY + mh + 3, 12, 2, isDark() ? '#0B1220' : '#7C8A9A');
        // 베젤
        R(mx2 - 1, baseY - 1, mw + 2, mh + 2, isDark() ? '#070D18' : '#4E5A6A');
        R(mx2, baseY, mw, mh, isDark() ? '#0E1A2C' : '#E7EDF5');
        ctx.globalAlpha = pulse;
        R(mx2 + 2, baseY + 2, mw - 4, mh - 5, glow);
        ctx.globalAlpha = 1;
        // 화면 내용
        R(mx2 + 3, baseY + 3, mw - 6, 3, 'rgba(255,255,255,.55)');
        R(mx2 + 3, baseY + 8, mw - 10, 1, 'rgba(0,0,0,.35)');
        R(mx2 + 3, baseY + 11, mw - 7, 1, 'rgba(0,0,0,.28)');
        R(mx2 + 3, baseY + 14, mw - 12, 1, 'rgba(0,0,0,.22)');
      });
      // 키보드·마우스·머그·서류
      R(dk.x + dk.w / 2 - 13, dk.y + 9, 26, 5, isDark() ? '#1B2740' : '#F2F5F9');
      R(dk.x + dk.w / 2 - 12, dk.y + 10, 24, 1, st === 'work' ? 'rgba(74,222,128,.65)' : 'rgba(0,0,0,.18)');
      R(dk.x + dk.w / 2 + 16, dk.y + 9, 5, 7, isDark() ? '#1B2740' : '#EDF1F6');
      R(dk.x + 7, dk.y + 6, 6, 7, isDark() ? '#E7D7BE' : '#FFFDF8');
      R(dk.x + 7, dk.y + 6, 6, 2, isDark() ? '#B9A487' : '#D9C6A8');
      R(dk.x + 8, dk.y + 5, 1, 2, 'rgba(255,255,255,.5)');
      R(dk.x + dk.w - 20, dk.y + 7, 12, 8, isDark() ? '#EDE3CF' : '#FFFDF8');
      R(dk.x + dk.w - 19, dk.y + 9, 9, 1, 'rgba(0,0,0,.18)');
      R(dk.x + dk.w - 19, dk.y + 11, 6, 1, 'rgba(0,0,0,.14)');

      /* ── 직원(여우) ── */
      drawWorker(p, key, r, st, dk);

      /* ── 책상 위 상태 배지 ── */
      var badge = deskBadge(key, st);
      var bw = Math.max(50, measure(badge.text, 9, true) + 18);
      var bx2 = clamp(r.cx - bw / 2, r.x + 5, r.x + r.w - bw - 5);
      var by2 = Math.max(r.y + wallH + 2, dk.y - 66);
      ctx.globalAlpha = st === 'bad' ? .65 + .35 * Math.abs(Math.sin(glowPhase * 4)) : 1;
      R(bx2 + 1, by2 + 2, bw, 15, 'rgba(0,0,0,.4)');
      R(bx2, by2, bw, 15, isDark() ? '#0C1524' : '#FFFDF8');
      ctx.strokeStyle = badge.color; ctx.lineWidth = 1;
      ctx.strokeRect(bx2 + .5, by2 + .5, bw - 1, 14);
      R(bx2 + 1, by2 + 1, 3, 13, badge.color);
      T(badge.text, bx2 + 7, by2 + 8, 9, badge.color, 'left', true);
      ctx.globalAlpha = 1;

      /* ── 말풍선 ── */
      if (state.bubble === key && Date.now() < state.bubbleUntil) drawBubble(p, key, r, bx2 + bw / 2, by2 - 4);
    }

    /* ── 방 테두리·문 ── */
    ctx.strokeStyle = selected ? (isDark() ? '#FF8F52' : '#E2551C') : (hover ? pal.accent : (isDark() ? '#2C3C58' : '#D9C8AE'));
    ctx.lineWidth = selected ? 3 : (hover ? 2 : 1);
    ctx.strokeRect(r.x + .5, r.y + .5, r.w - 1, r.h - 1);
    if (selected) {
      ctx.globalAlpha = .16; ctx.strokeStyle = '#FF6B2C'; ctx.lineWidth = 8;
      ctx.strokeRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6); ctx.globalAlpha = 1;
    }
    if (!meeting) {
      // 문틀 + 문 + 손잡이
      if (r.side === 'top' || r.side === 'bottom') {
        var dx0 = r.doorX - 3, dy0 = r.side === 'top' ? r.y + r.h - 16 : r.y - 2;
        R(dx0, dy0, r.doorW + 6, 18, isDark() ? '#0A1220' : '#C4B094');
        R(dx0 + 3, dy0 + 3, r.doorW, 15, isDark() ? '#16233A' : '#8A6A46');
        R(dx0 + 3, dy0 + 3, r.doorW, 2, isDark() ? '#24344F' : '#A9885E');
        R(dx0 + 3 + r.doorW - 7, dy0 + 10, 3, 2, isDark() ? '#F3C77B' : '#E9C77B');
      } else {
        var dyy = r.doorY - 3, dxx = r.side === 'L' ? r.x + r.w - 15 : r.x - 2;
        R(dxx, dyy, 17, r.doorH + 6, isDark() ? '#0A1220' : '#C4B094');
        R(dxx + (r.side === 'L' ? 2 : 3), dyy + 3, 15, r.doorH, isDark() ? '#16233A' : '#8A6A46');
        R(dxx + (r.side === 'L' ? 2 : 3), dyy + 3, 2, r.doorH, isDark() ? '#24344F' : '#A9885E');
        R(dxx + (r.side === 'L' ? 5 : 12), dyy + r.doorH / 2, 3, 2, isDark() ? '#F3C77B' : '#E9C77B');
      }
      // 문 위 LED
      var ledC = st === 'work' ? '#4ADE80' : st === 'bad' ? '#FB7185' : st === 'appr' ? '#FBBF24' : (isDark() ? '#3E4C63' : '#B9A88D');
      var lx = r.side === 'L' ? r.x + r.w - 8 : r.side === 'R' ? r.x + 4 : r.cx + r.doorW / 2 + 6;
      var ly = r.side === 'top' ? r.y + r.h - 20 : r.side === 'bottom' ? r.y + 8 : r.y + r.doorY - 8;
      R(lx - 2, ly - 2, 5, 5, 'rgba(0,0,0,.55)');
      ctx.globalAlpha = st === 'work' ? .5 + .5 * Math.abs(Math.sin(glowPhase * 3)) : 1;
      R(lx - 1, ly - 1, 3, 3, ledC);
      ctx.globalAlpha = 1;
    }
  }


  /* 방마다 다른 소품 — 빈 바닥을 채워 '사무실'로 보이게 한다 */
  function drawProps(p, r, m, key) {
    var compact = !!L.compact;
    var dk = { x: r.cx - m.deskW / 2, y: m.deskY, w: m.deskW, h: m.deskH };
    // 왼쪽 서류 캐비닛
    var cw = compact ? 22 : 26, ch = compact ? 26 : 30;
    var cx = r.x + 10, cy = r.y + r.h - ch - 6;
    R(cx + 1, cy + 1, cw, ch, 'rgba(0,0,0,.28)');
    R(cx, cy, cw, ch, isDark() ? '#39485F' : '#C8D2DF');
    R(cx, cy, cw, 3, isDark() ? '#4B5D78' : '#DDE5EE');
    for (var dr = 0; dr < 3; dr++) {
      R(cx + 2, cy + 6 + dr * 8, cw - 4, 6, isDark() ? '#2E3C52' : '#B7C3D2');
      R(cx + cw / 2 - 2, cy + 8 + dr * 8, 4, 1, isDark() ? '#8FA3BE' : '#7A8A9C');
    }
    // 오른쪽 낮은 선반 + 상자
    var sx = r.x + r.w - 34, sy = r.y + r.h - 26;
    R(sx, sy, 28, 20, isDark() ? '#4A3320' : '#966C42');
    R(sx, sy, 28, 3, isDark() ? '#5E4228' : '#A87D52');
    R(sx + 3, sy + 5, 9, 7, isDark() ? '#8C5A3C' : '#D9B584');
    R(sx + 15, sy + 6, 10, 6, isDark() ? '#3F5D8C' : '#9DB6D6');
    // 방문객 의자
    if (!compact) {
      var vx = r.x + r.w - 52, vy = r.y + r.h - 40;
      R(vx, vy, 16, 8, isDark() ? '#2C3E5C' : '#BCC8D8');
      R(vx, vy + 8, 16, 4, isDark() ? '#22314A' : '#A9B5C6');
      R(vx + 1, vy + 12, 3, 6, isDark() ? '#1B2740' : '#8C99A8');
      R(vx + 12, vy + 12, 3, 6, isDark() ? '#1B2740' : '#8C99A8');
    }
    // 벽 선반
    var ws = { x: r.x + 12, y: r.y + m.wallH + 8, w: compact ? 34 : 44 };
    R(ws.x, ws.y + 8, ws.w, 3, isDark() ? '#4A3320' : '#966C42');
    R(ws.x + 3, ws.y + 2, 5, 6, isDark() ? '#C4523C' : '#D9705A');
    R(ws.x + 10, ws.y + 3, 4, 5, isDark() ? '#3F7A8C' : '#5B9AAE');
    R(ws.x + 17, ws.y + 1, 6, 7, isDark() ? '#C9A24B' : '#E0BC69');
    R(ws.x + 26, ws.y + 4, 8, 4, isDark() ? '#8A6A4A' : '#C9A87E');
    // 부서별 시그니처 소품
    if (key === 'secretary') {
      // 달력 + 시계
      R(r.x + r.w - 52, r.y + m.wallH + 10, 26, 20, isDark() ? '#EDE3CF' : '#FFFDF8');
      R(r.x + r.w - 52, r.y + m.wallH + 10, 26, 5, '#D9534F');
      for (var c2 = 0; c2 < 3; c2++) for (var c3 = 0; c3 < 3; c3++) R(r.x + r.w - 49 + c3 * 7, r.y + m.wallH + 17 + c2 * 4, 4, 2, 'rgba(0,0,0,.16)');
    } else if (key === 'economy') {
      // 차트 포스터
      R(r.x + r.w - 56, r.y + m.wallH + 8, 34, 26, isDark() ? '#0F2338' : '#EAF3FB');
      ctx.strokeStyle = isDark() ? '#2C4A6B' : '#B9CEE2'; ctx.lineWidth = 1;
      ctx.strokeRect(r.x + r.w - 55.5, r.y + m.wallH + 8.5, 33, 25);
      ctx.strokeStyle = isDark() ? '#4ADE80' : '#11855A'; ctx.beginPath();
      for (var pp = 0; pp < 8; pp++) {
        var px3 = r.x + r.w - 53 + pp * 4, py3 = r.y + m.wallH + 30 - (pp % 3) * 3 - pp * 1.6;
        if (pp === 0) ctx.moveTo(px3, py3); else ctx.lineTo(px3, py3);
      }
      ctx.stroke();
    } else if (key === 'content') {
      // 북 스택 + 포스터
      R(r.x + r.w - 52, r.y + m.wallH + 26, 18, 3, '#C4523C');
      R(r.x + r.w - 50, r.y + m.wallH + 23, 16, 3, '#3F7A8C');
      R(r.x + r.w - 53, r.y + m.wallH + 20, 20, 3, '#C9A24B');
    } else if (key === 'review') {
      // 박스 3개
      R(r.x + r.w - 58, r.y + m.wallH + 12, 16, 12, isDark() ? '#8C5A3C' : '#D9B584');
      R(r.x + r.w - 40, r.y + m.wallH + 14, 14, 10, isDark() ? '#A8763F' : '#E3C79B');
      R(r.x + r.w - 52, r.y + m.wallH + 26, 20, 10, isDark() ? '#7A4A2C' : '#C9A87E');
    } else if (key === 'research') {
      // 화이트보드
      R(r.x + r.w - 60, r.y + m.wallH + 8, 40, 24, isDark() ? '#E9F0FA' : '#FFFFFF');
      for (var lb = 0; lb < 3; lb++) R(r.x + r.w - 56, r.y + m.wallH + 13 + lb * 6, 30 - lb * 6, 1, isDark() ? '#93A7C0' : '#A9B8C9');
    } else if (key === 'game') {
      // 게임 패드 + 포스터
      R(r.x + r.w - 56, r.y + m.wallH + 10, 30, 20, isDark() ? '#2A2050' : '#EDE6FF');
      R(r.x + r.w - 50, r.y + m.wallH + 16, 18, 8, isDark() ? '#7C3AED' : '#B794F6');
      R(r.x + r.w - 47, r.y + m.wallH + 18, 2, 4, '#FFF');
      R(r.x + r.w - 38, r.y + m.wallH + 19, 3, 3, '#FFF');
    } else {
      // 서버 랙
      R(r.x + r.w - 52, r.y + m.wallH + 8, 20, 34, isDark() ? '#1B2430' : '#C4CDD8');
      for (var u = 0; u < 5; u++) {
        R(r.x + r.w - 50, r.y + m.wallH + 11 + u * 6, 16, 4, isDark() ? '#2A3644' : '#AFBAC6');
        var lc = u % 2 ? (isDark() ? '#4ADE80' : '#11855A') : (isDark() ? '#5CC8FF' : '#136C93');
        R(r.x + r.w - 48, r.y + m.wallH + 12 + u * 6, 2, 2, lc);
      }
    }
    // 바닥 먼지 빛(조명 웅덩이 아래)
    ctx.globalAlpha = .10;
    ctx.fillStyle = '#FFD98A';
    ctx.beginPath(); ctx.ellipse(r.cx, m.deskY + m.deskH + 18, m.deskW * .55, 12, 0, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawMeeting(p, r, m) {
    var tw = Math.round(r.w * .58), th = L.compact ? 22 : 26;
    var tx = r.cx - tw / 2, ty = r.y + r.h - (L.compact ? 56 : 64);
    R(tx + 3, ty + 6, tw, th, 'rgba(0,0,0,.3)');
    R(tx, ty, tw, th, p.desk2);
    R(tx, ty, tw, 3, isDark() ? '#D9A472' : '#E2B183');
    R(tx, ty + th - 5, tw, 5, p.desk);
    // 의자 6
    for (var c = 0; c < 3; c++) {
      var cx2 = tx + 12 + c * ((tw - 24) / 3) + 4;
      R(cx2, ty - 11, 13, 9, isDark() ? '#2C3E5C' : '#BCC8D8');
      R(cx2, ty - 11, 13, 3, isDark() ? '#22314A' : '#A9B5C6');
      R(cx2, ty + th + 3, 13, 9, isDark() ? '#2C3E5C' : '#BCC8D8');
      R(cx2, ty + th + 9, 13, 3, isDark() ? '#22314A' : '#A9B5C6');
    }
    // 서류·컵
    R(tx + tw / 2 - 8, ty + 8, 16, 6, isDark() ? '#EDE3CF' : '#FFFDF8');
    R(tx + tw / 2 - 6, ty + 10, 12, 1, 'rgba(0,0,0,.25)');
    R(tx + tw / 2 + 14, ty + 6, 5, 6, isDark() ? '#E7D7BE' : '#FFFDF8');
    // 화이트보드
    var wb = { x: r.x + r.w - 76, y: r.y + (L.compact ? 34 : 40), w: L.compact ? 48 : 58, h: L.compact ? 26 : 30 };
    R(wb.x - 2, wb.y - 2, wb.w + 4, wb.h + 4, isDark() ? '#31405A' : '#B7C3D2');
    R(wb.x, wb.y, wb.w, wb.h, isDark() ? '#E9F0FA' : '#FFFFFF');
    for (var ln = 0; ln < 3; ln++) R(wb.x + 4, wb.y + 6 + ln * 6, wb.w - 10 - ln * 8, 1, isDark() ? '#93A7C0' : '#A9B8C9');
    R(wb.x + 4, wb.y + 4, 12, 2, isDark() ? '#F97362' : '#E8836F');
    // 화분
    R(r.x + 16, r.y + r.h - 22, 12, 10, isDark() ? '#7A4A2C' : '#B0703E');
    R(r.x + 19, r.y + r.h - 32, 5, 12, p.plant);
    R(r.x + 14, r.y + r.h - 28, 7, 6, p.plant2);
    T('회의 · 일정 보기', r.x + 12, r.y + r.h - 8, 9, p.muted, 'left');
  }

  function deskBadge(key, st) {
    if (st === 'bad') return { text: '⚠️ 오류', color: '#FB7185' };
    if (st === 'work') return { text: RUN_LABEL[key] || '작업 중', color: '#4ADE80' };
    if (st === 'appr') return { text: '⏳ 결재 대기', color: '#FBBF24' };
    var c = state.desks[key];
    if (c && c.badge) return { text: c.badge.length > 14 ? c.badge.slice(0, 13) + '…' : c.badge, color: isDark() ? '#A9BCD6' : '#6B5A46' };
    return { text: '대기', color: isDark() ? '#7E92AE' : '#7A6A56' };
  }

  function drawWorker(p, key, r, st, dk) {
    var d = DEPT_BY[key];
    var x = Math.round(r.cx);
    var base = dk.y - 1;
    var typing = st === 'work';
    var arm = typing ? Math.round(Math.sin(glowPhase * 9) * 2) : 0;
    var bob = typing && Math.sin(glowPhase * 5) > .6 ? -1 : 0;
    // 몸통
    R(x - 8, base - 15 + bob, 16, 15, d.pal.shirt);
    R(x - 8, base - 15 + bob, 16, 3, 'rgba(255,255,255,.20)');
    R(x - 8, base - 15 + bob, 3, 15, 'rgba(0,0,0,.16)');
    // 팔
    R(x - 11, base - 11 + arm + bob, 4, 9, d.pal.shirt);
    R(x + 7, base - 11 - arm + bob, 4, 9, d.pal.shirt);
    R(x - 12, base - 3 + arm + bob, 5, 3, '#F3D3B0');
    R(x + 7, base - 3 - arm + bob, 5, 3, '#F3D3B0');
    // 목
    R(x - 3, base - 19 + bob, 6, 4, '#E8C49E');
    // 머리
    R(x - 7, base - 33 + bob, 14, 14, '#F7D9B8');
    R(x - 8, base - 30 + bob, 1, 8, '#F7D9B8');
    R(x + 7, base - 30 + bob, 1, 8, '#F7D9B8');
    // 머리카락
    R(x - 8, base - 36 + bob, 16, 6, d.pal.hair);
    R(x - 8, base - 33 + bob, 3, 8, d.pal.hair);
    R(x + 6, base - 33 + bob, 3, 8, d.pal.hair);
    R(x - 6, base - 36 + bob, 10, 2, 'rgba(255,255,255,.14)');
    // 여우 귀
    R(x - 9, base - 43 + bob, 5, 7, FUR);
    R(x + 4, base - 43 + bob, 5, 7, FUR);
    R(x - 8, base - 41 + bob, 3, 3, CREAM);
    R(x + 5, base - 41 + bob, 3, 3, CREAM);
    // 얼굴
    var blink = Math.sin(glowPhase * .9 + (key.length)) > .985;
    if (blink) {
      R(x - 5, base - 26 + bob, 3, 1, '#3A2A1E'); R(x + 2, base - 26 + bob, 3, 1, '#3A2A1E');
    } else {
      R(x - 5, base - 27 + bob, 3, 3, '#3A2A1E'); R(x + 2, base - 27 + bob, 3, 3, '#3A2A1E');
      R(x - 4, base - 27 + bob, 1, 1, '#FFFFFF'); R(x + 3, base - 27 + bob, 1, 1, '#FFFFFF');
    }
    R(x - 1, base - 22 + bob, 3, 2, '#E8A98A');       // 코
    R(x - 2, base - 20 + bob, 5, 1, '#B4694E');       // 입
    // 볼
    R(x - 7, base - 24 + bob, 2, 2, 'rgba(240,150,120,.35)'); R(x + 6, base - 24 + bob, 2, 2, 'rgba(240,150,120,.35)');
    // 작업 표시(타이핑 손 밑 작은 빛)
    if (typing) {
      ctx.globalAlpha = .45 + .45 * Math.abs(Math.sin(glowPhase * 6));
      R(x - 12, base - 2, 26, 1, '#4ADE80');
      ctx.globalAlpha = 1;
    }
  }

  function drawBubble(p, key, r, cx, bottomY) {
    var w = state.desks[key];
    var text = (w && w.bubble) || '확인 중';
    text = Array.from(String(text)).slice(0, 15).join('');
    var tw = measure(text, 9, true) + 16;
    var bw = Math.min(r.w - 12, Math.max(52, tw));
    var bx = clamp(cx - bw / 2, r.x + 6, r.x + r.w - bw - 6);
    var by = bottomY - 21;
    R(bx + 1, by + 2, bw, 17, 'rgba(0,0,0,.35)');
    R(bx, by, bw, 17, isDark() ? '#FFF6E6' : '#FFFDF6');
    ctx.strokeStyle = '#E2551C'; ctx.lineWidth = 1;
    ctx.strokeRect(bx + .5, by + .5, bw - 1, 16);
    R(bx + 3, by + 6, 3, 3, '#E2551C');
    T(text, bx + 8, by + 9, 9, '#3B2110', 'left', true);
    R(cx - 1, by + 17, 3, 3, isDark() ? '#FFF6E6' : '#FFFDF6');
    ctx.strokeStyle = '#E2551C';
    ctx.beginPath(); ctx.moveTo(cx - 1, by + 20); ctx.lineTo(cx + 2, by + 20); ctx.stroke();
  }

  function drawCorridor(p) {
    var h = L.hall;
    if (h.horiz) {
      /* 바닥 — 큰 타일 + 러너 러그 */
      R(h.x, h.y, h.w, h.h, p.tile);
      for (var y = h.y; y < h.y + h.h; y += 16) {
        R(h.x, y, h.w, 1, p.grout);
        for (var x = h.x + ((y / 16) % 2 ? 0 : 16); x < h.x + h.w; x += 32) R(x, y, 1, 16, p.grout);
      }
      // 타일 하이라이트
      for (var y2 = h.y + 16; y2 < h.y + h.h; y2 += 16) R(h.x, y2 - 15, h.w, 1, isDark() ? 'rgba(255,255,255,.035)' : 'rgba(255,255,255,.5)');
      // 러너 러그
      R(h.x + 40, h.y + h.h - 26, h.w - 80, 14, isDark() ? '#5A2A1C' : '#C4683F');
      R(h.x + 44, h.y + h.h - 24, h.w - 88, 10, isDark() ? '#7A3823' : '#D9835A');
      for (var rx = h.x + 60; rx < h.x + h.w - 60; rx += 30) R(rx, h.y + h.h - 22, 10, 6, isDark() ? 'rgba(255,225,174,.22)' : 'rgba(255,240,210,.55)');

      /* 벽면 */
      R(h.x, h.y, h.w, 22, p.wallBand);
      R(h.x, h.y, h.w, 2, isDark() ? 'rgba(255,255,255,.10)' : 'rgba(255,255,255,.7)');
      R(h.x, h.y + 20, h.w, 2, isDark() ? 'rgba(0,0,0,.4)' : 'rgba(0,0,0,.12)');

      /* 네온 사인 — 복도 벽 중앙 */
      var nw = measure('FOX COMPANY', 22, true);
      drawNeon(p, h.x + h.w / 2 - nw / 2, h.y + 8, 'FOX COMPANY');
      drawNeonSub(p, h.x + h.w / 2 - nw / 2 + 6, h.y + 22);

      /* 리셉션 카운터(중앙) */
      var rcw = 132, rcx = h.x + h.w / 2 - rcw / 2, rcy = h.y + 34;
      R(rcx + 3, rcy + 4, rcw, 26, 'rgba(0,0,0,.3)');
      R(rcx, rcy, rcw, 26, isDark() ? '#6B4A2F' : '#C89B6A');
      R(rcx, rcy, rcw, 4, isDark() ? '#8C6440' : '#E0B583');
      R(rcx, rcy + 22, rcw, 6, isDark() ? '#4E3624' : '#B0865B');
      R(rcx + 8, rcy + 8, 40, 2, isDark() ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.6)');
      // 리셉션 모니터 + 여우 조형
      R(rcx + 14, rcy - 8, 16, 10, isDark() ? '#0E1A2C' : '#E7EDF5');
      R(rcx + 16, rcy - 6, 12, 6, isDark() ? '#5CC8FF' : '#8FD7F2');
      R(rcx + 44, rcy - 10, 12, 12, FUR);
      R(rcx + 44, rcy - 15, 4, 6, FUR); R(rcx + 52, rcy - 15, 4, 6, FUR);
      R(rcx + 47, rcy - 6, 2, 2, '#2B1503'); R(rcx + 52, rcy - 6, 2, 2, '#2B1503');
      R(rcx + 48, rcy - 2, 5, 3, CREAM);
      R(rcx + 49, rcy + 2, 3, 4, FUR);
      T('FOX', rcx + 74, rcy + 14, 10, isDark() ? '#F3C77B' : '#8A5A18', 'left', true);

      /* 왼쪽 라운지 — 소파 + 탁자 */
      drawSofa(p, h.x + 60, h.y + 46);
      R(h.x + 132, h.y + 62, 26, 12, isDark() ? '#4E3624' : '#B0865B');
      R(h.x + 132, h.y + 62, 26, 3, isDark() ? '#6B4A2F' : '#C89B6A');
      R(h.x + 138, h.y + 58, 8, 4, isDark() ? '#EDE3CF' : '#FFFDF8');

      /* 오른쪽 — 커피 바 + 정수기 + 게시판 */
      drawCoffeeBar(p, h.x + h.w - 300, h.y + 40);
      drawCooler(p, h.x + h.w - 152, h.y + 36);
      drawBoard(p, h.x + h.w - 440, h.y + 36);

      /* 화분 */
      drawPlantLarge(p, h.x + 20, h.y + 60);
      drawPlantLarge(p, h.x + h.w - 36, h.y + 58);
      drawPlantLarge(p, h.x + h.w - 214, h.y + 62);

      /* 안내 표지 */
      R(h.x + h.w / 2 + 150, h.y + 34, 54, 16, isDark() ? '#152138' : '#F2E8D6');
      ctx.strokeStyle = p.line; ctx.strokeRect(h.x + h.w / 2 + 150.5, h.y + 34.5, 53, 15);
      T('복도 · HALL', h.x + h.w / 2 + 177, h.y + 42, 8, p.muted, 'center');
    } else {
      /* 세로 복도(모바일) */
      R(h.x, h.y, h.w, h.h, p.tile);
      for (var vy = h.y; vy < h.y + h.h; vy += 16) {
        R(h.x, vy, h.w, 1, p.grout);
        for (var vx = h.x + ((vy / 16) % 2 ? 0 : 16); vx < h.x + h.w; vx += 32) R(vx, vy, 1, 16, p.grout);
      }
      R(h.x + h.w - 18, h.y, 6, h.h, isDark() ? '#5A2A1C' : '#C4683F');
      drawNeonVertical(p, h.x + 12, h.y + 18);
      drawPlantLarge(p, h.x + 14, h.y + 250);
      drawPlantLarge(p, h.x + 14, h.y + 600);
      drawCooler(p, h.x + 48, h.y + 460);
      R(h.x + 12, h.y + 700, 52, 14, isDark() ? '#152138' : '#F2E8D6');
      T('HALL', h.x + 38, h.y + 707, 8, p.muted, 'center');
    }
  }

  function drawSofa(p, x, y) {
    R(x, y, 56, 14, isDark() ? '#34506B' : '#9FB6CE');
    R(x, y, 56, 4, isDark() ? '#43617F' : '#B7CADD');
    R(x + 2, y + 14, 52, 8, isDark() ? '#2A415A' : '#8EA8C2');
    R(x + 4, y + 22, 6, 6, isDark() ? '#1B2740' : '#7A8A9C');
    R(x + 46, y + 22, 6, 6, isDark() ? '#1B2740' : '#7A8A9C');
    R(x + 8, y + 6, 18, 8, isDark() ? '#48678A' : '#C4D6E6');
    R(x + 30, y + 6, 18, 8, isDark() ? '#48678A' : '#C4D6E6');
  }

  function drawNeon(p, x, y, text) {
    ctx.save();
    ctx.font = '700 21px Galmuri11, DungGeunMo, monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.shadowColor = '#FF6B2C'; ctx.shadowBlur = 16;
    ctx.fillStyle = '#FF8F52';
    var a = .82 + .18 * Math.sin(glowPhase * 2.2);
    ctx.globalAlpha = a;
    ctx.fillText(text, x, y);
    ctx.shadowBlur = 26; ctx.globalAlpha = .45;
    ctx.fillText(text, x, y);
    ctx.restore();
    // 튜브 테두리
    var w = measure(text, 21, true);
    ctx.strokeStyle = 'rgba(255,143,82,.55)'; ctx.lineWidth = 2;
    ctx.strokeRect(x - 10, y - 17, w + 20, 34);
    ctx.strokeStyle = 'rgba(255,107,44,.25)'; ctx.lineWidth = 1;
    ctx.strokeRect(x - 6.5, y - 13.5, w + 13, 27);
  }
  function drawNeonSub(p, x, y) {
    T('24 / 7 · AI OFFICE', x + 4, y, 9, isDark() ? '#9FD8FF' : '#2C6E8E', 'left', true);
  }
  function drawNeonVertical(p, x, y) {
    var chars = ['F', 'O', 'X'];
    chars.forEach(function (c, i) {
      ctx.save();
      ctx.font = '700 16px Galmuri11, monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.shadowColor = '#FF6B2C'; ctx.shadowBlur = 12; ctx.fillStyle = '#FF8F52';
      ctx.fillText(c, x + 18, y + i * 18);
      ctx.restore();
    });
    T('CO.', x + 18, y + 62, 8, isDark() ? '#9FD8FF' : '#2C6E8E', 'center');
  }

  function drawCoffeeBar(p, x, y) {
    R(x, y, 74, 20, isDark() ? '#3A2A1E' : '#8B6440');
    R(x, y, 74, 3, isDark() ? '#5A4230' : '#A87D52');
    R(x + 6, y + 5, 18, 12, isDark() ? '#20293A' : '#E8EDF3');
    R(x + 8, y + 7, 14, 8, isDark() ? '#33405A' : '#C7D3E1');
    R(x + 10, y + 9, 4, 4, '#8B5E3C');
    R(x + 28, y + 7, 6, 7, '#E7D7BE'); R(x + 36, y + 7, 6, 7, '#E7D7BE'); R(x + 44, y + 7, 6, 7, '#E7D7BE');
    R(x + 56, y + 4, 12, 14, isDark() ? '#233046' : '#DCE4EE');
    T('☕', x + 62, y + 11, 9, '#3B2110', 'center');
  }
  function drawCooler(p, x, y) {
    R(x, y, 18, 30, isDark() ? '#233046' : '#DCE4EE');
    R(x + 3, y + 3, 12, 14, isDark() ? '#5CC8FF' : '#A9DEF5');
    R(x + 3, y + 3, 12, 3, 'rgba(255,255,255,.5)');
    R(x + 4, y + 20, 3, 3, '#4ADE80'); R(x + 10, y + 20, 3, 3, '#FB7185');
  }
  function drawPlantLarge(p, x, y) {
    R(x + 2, y + 14, 14, 10, isDark() ? '#7A4A2C' : '#A8673C');
    R(x + 2, y + 14, 14, 2, isDark() ? '#93583A' : '#C07C4C');
    R(x + 6, y + 2, 5, 14, p.plant);
    R(x + 1, y + 6, 6, 5, p.plant2); R(x + 11, y + 4, 7, 6, p.plant2);
    R(x + 4, y - 1, 4, 4, p.plant); R(x + 9, y - 2, 4, 4, p.plant);
  }
  function drawBoard(p, x, y) {
    R(x, y, 62, 30, isDark() ? '#2A1F16' : '#8B6440');
    R(x + 2, y + 2, 58, 26, isDark() ? '#3B2C1F' : '#E9DBC4');
    R(x + 6, y + 6, 16, 9, '#FFF6E3'); R(x + 24, y + 4, 20, 12, '#FFE9C9'); R(x + 47, y + 8, 9, 8, '#FFF6E3');
    R(x + 6, y + 18, 10, 1, '#B9A487'); R(x + 20, y + 18, 14, 1, '#B9A487'); R(x + 38, y + 18, 12, 1, '#B9A487');
  }

  function drawLobby(p) {
    var l = L.lobby;
    R(l.x, l.y, l.w, l.h, isDark() ? '#101A2C' : '#EADFCB');
    R(l.x, l.y, l.w, 1, isDark() ? '#2A3A56' : '#D6C6AC');
    // 매트 + 로고
    var mx = l.x + l.w / 2;
    R(mx - 56, l.y + 8, 112, 30, isDark() ? '#2B1C12' : '#D9C3A3');
    T('🦊 FOX COMPANY', mx, l.y + 23, 10, isDark() ? '#F3C77B' : '#8A5A18', 'center', true);
    // 벤치
    R(l.x + 20, l.y + 12, 46, 8, isDark() ? '#3A2A1E' : '#9C7A52');
    R(l.x + 22, l.y + 20, 4, 10, isDark() ? '#2A1E14' : '#7C5E3C');
    R(l.x + 60, l.y + 20, 4, 10, isDark() ? '#2A1E14' : '#7C5E3C');
    R(l.x + l.w - 66, l.y + 12, 46, 8, isDark() ? '#3A2A1E' : '#9C7A52');
    T('직원 7명 · 24/365', l.x + l.w - 12, l.y + 30, 8, p.muted, 'right');
  }

  function drawPup(p, x, y, dir, ph, size) {
    var s = size || 1;
    var bob = Math.round(Math.sin(ph * 6) * 1);
    x = Math.round(x); y = Math.round(y + bob);
    R(x - 6 * s, y - 3 * s, 9 * s, 5 * s, FUR);
    R(x - 8 * s, y - 5 * s, 4 * s, 4 * s, FUR2);       // 꼬리
    R(x - 9 * s, y - 5 * s, 2 * s, 3 * s, CREAM);      // 꼬리 끝
    R(x + 2 * s, y - 5 * s, 4 * s, 4 * s, FUR);        // 머리
    R(x + 2 * s, y - 7 * s, 2 * s, 2 * s, FUR2);       // 귀
    R(x + 4 * s, y - 7 * s, 2 * s, 2 * s, FUR2);
    R(x + (dir > 0 ? 4 : 3) * s, y - 4 * s, 1 * s, 1 * s, '#2B1503');
    R(x - 5 * s, y + 2 * s, 2 * s, 2 * s, '#2B1503');
    R(x + 1 * s, y + 2 * s, 2 * s, 2 * s, '#2B1503');
  }

  function drawFrame(t) {
    if (!L) return;
    var p = P();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (L.scale) ctx.setTransform(L.scale, 0, 0, L.scale, 0, 0);
    ctx.imageSmoothingEnabled = false;

    drawSky(p);
    drawBuilding(p);
    drawCorridor(p);
    DEPTS.forEach(function (d) { drawRoom(p, d.key, L.rooms[d.key]); });
    if (L.rooms.meeting) drawRoom(p, 'meeting', L.rooms.meeting);
    drawLobby(p);

    // 부드러운 비네트 — 평면도에 깊이를 준다
    var vg = ctx.createRadialGradient(CW / 2, CH / 2, Math.min(CW, CH) * 0.30, CW / 2, CH / 2, Math.max(CW, CH) * 0.72);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, isDark() ? 'rgba(0,0,0,.34)' : 'rgba(80,60,30,.10)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, CW, CH);

    // 복도 강아지 여우 2마리
    pups.forEach(function (pg) {
      if (L.hall.horiz) {
        pg.x += pg.dir * pg.speed * (t - pg.t);
        if (pg.x < L.hall.x + 18) { pg.x = L.hall.x + 18; pg.dir = 1; }
        if (pg.x > L.hall.x + L.hall.w - 18) { pg.x = L.hall.x + L.hall.w - 18; pg.dir = -1; }
        drawPup(p, pg.x, L.hall.y + L.hall.h - 16, pg.dir, t * 1.4, pg.size);
      } else {
        pg.x += pg.dir * pg.speed * (t - pg.t);
        if (pg.x < L.hall.y + 30) { pg.x = L.hall.y + 30; pg.dir = 1; }
        if (pg.x > L.hall.y + L.hall.h - 30) { pg.x = L.hall.y + L.hall.h - 30; pg.dir = -1; }
        drawPup(p, L.hall.x + L.hall.w / 2 + (pg.size > .9 ? -10 : 10), pg.x, pg.dir > 0 ? 1 : -1, t * 1.4, pg.size * .9);
      }
      pg.t = t;
    });
  }

  var rafId = null;
  function loop(ts) {
    var t = (ts || 0) / 1000;
    var dt = Math.min(.2, t - (lastFrame || t));
    lastFrame = t;
    glowPhase += dt * 1.9 * state.speed;
    drawFrame(t);
    rafId = requestAnimationFrame(loop);
  }

  /* ── 캔버스 좌표 변환·히트 테스트 ── */
  function toVirtual(ev) {
    var rect = canvas.getBoundingClientRect();
    var x = (ev.clientX - rect.left) / rect.width * CW;
    var y = (ev.clientY - rect.top) / rect.height * CH;
    return { x: x, y: y };
  }
  function hitRoom(v) {
    var keys = Object.keys(L.rooms);
    for (var i = 0; i < keys.length; i++) {
      var r = L.rooms[keys[i]];
      if (v.x >= r.x && v.x <= r.x + r.w && v.y >= r.y && v.y <= r.y + r.h) return keys[i];
    }
    return null;
  }
  function bindCanvas() {
    canvas.addEventListener('mousemove', function (ev) {
      var v = toVirtual(ev);
      var k = hitRoom(v);
      if (k !== state.hover) {
        state.hover = k;
        canvas.style.cursor = k ? 'pointer' : 'default';
        if (k) showTip(k); else $('tip').classList.add('hidden');
      }
    });
    canvas.addEventListener('mouseleave', function () { state.hover = null; $('tip').classList.add('hidden'); });
    canvas.addEventListener('click', function (ev) {
      var v = toVirtual(ev);
      var k = hitRoom(v);
      if (!k) return;
      if (k === 'meeting') { switchTab('tele'); toast('회의실 — 오늘 일정과 텔레그램을 봅니다.', '🗓️'); return; }
      selectDept(k, true);
    });
    canvas.addEventListener('touchstart', function (ev) {
      if (!ev.touches || !ev.touches.length) return;
      var v = toVirtual(ev.touches[0]);
      var k = hitRoom(v);
      if (k) {
        if (k === 'meeting') { switchTab('tele'); return; }
        selectDept(k, true);
        ev.preventDefault();
      }
    }, { passive: false });
  }
  function showTip(k) {
    var tip = $('tip');
    var d = DEPT_BY[k];
    var desk = state.desks[k] || {};
    $('tipName').textContent = d.icon + ' ' + d.name + ' · ' + d.staff;
    $('tipStatus').textContent = STATE_LABEL[state.status[k]] || '대기';
    var line = desk.lines && desk.lines[0] ? desk.lines[0].label + ' — ' + desk.lines[0].value : (d.role || '');
    $('tipLine').textContent = line;
    $('tipAsOf').textContent = desk.asOf || state.officeAt || '—';
    tip.classList.remove('hidden');
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 3. UI 렌더
   * ══════════════════════════════════════════════════════════════════════ */
  function renderCounters() {
    var work = 0, idle = 0, bad = 0;
    DEPTS.forEach(function (d) {
      var s = state.status[d.key];
      if (s === 'work') work++;
      else if (s === 'bad') bad++;
      else if (s !== 'appr') idle++;
    });
    var appr = (state.artifacts || []).filter(function (a) { return a.status === 'pending'; }).length;
    $('cWork').textContent = work;
    $('cIdle').textContent = idle;
    $('cAppr').textContent = appr;
    $('cErr').textContent = bad;
    $('cErrBox').classList.toggle('on', bad > 0);
    $('tabBoxCnt').textContent = appr;
    $('tabBoxCnt').classList.toggle('hidden', appr === 0);
    $('mPending').querySelector('b').textContent = appr;
  }

  function renderPills() {
    var box = $('pills');
    box.innerHTML = '';
    DEPTS.forEach(function (d) {
      var b = el('button', 'pill');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(state.sel === d.key));
      var dot = el('span', 'dot');
      var st = state.status[d.key];
      dot.className = 'dot ' + (st === 'work' ? 'work' : st === 'bad' ? 'bad' : st === 'appr' ? 'appr' : '');
      b.appendChild(dot);
      b.appendChild(document.createTextNode(d.icon + ' ' + d.short));
      b.addEventListener('click', function () { selectDept(d.key, false); });
      box.appendChild(b);
    });
  }

  function renderHead() {
    var d = DEPT_BY[state.sel];
    $('selIcon').textContent = d.icon;
    $('selName').textContent = d.name;
    $('selRole').textContent = d.staff + ' · ' + d.role;
    var st = state.status[d.key];
    var sEl = $('selState');
    sEl.textContent = st === 'work' ? (RUN_LABEL[d.key] || '작업 중') : STATE_LABEL[st];
    sEl.className = 'st ' + (st === 'work' ? 'work' : st === 'bad' ? 'bad' : st === 'appr' ? 'appr' : '');
    $('askTitle').textContent = d.name + '에 지시';
    $('taskInput').placeholder = '예: ' + (d.chips[0] || '오늘 할 일을 정리해줘');
    var chips = $('chips');
    chips.innerHTML = '';
    d.chips.forEach(function (c) {
      var b = el('button', null, c);
      b.type = 'button';
      b.addEventListener('click', function () { $('taskInput').value = c; $('taskInput').focus(); });
      chips.appendChild(b);
    });
    var ri = $('rulesInput');
    if (document.activeElement !== ri) ri.value = state.rules[d.key] || '';
    $('rulesBadge').textContent = state.rules[d.key] ? '설정됨' : '대표님 룰';
    var desk = state.desks[d.key];
    var roster = $('roster');
    roster.innerHTML = '';
    if (desk && desk.sources && desk.sources.length) {
      var wrap = el('div', 'meta');
      desk.sources.forEach(function (s) { wrap.appendChild(el('span', 'tag', s.label + (s.asOf ? ' · ' + shortAt(s.asOf) : ''))); });
      roster.appendChild(wrap);
    } else {
      roster.appendChild(el('div', 'small', '자료원 정보 없음'));
    }
    if (desk && desk.errors && desk.errors.length) {
      var e = el('div', 'small', '⚠️ ' + desk.errors.slice(0, 2).join(' / '));
      e.style.color = 'var(--warn)'; e.style.marginTop = '5px';
      roster.appendChild(e);
    }
  }

  function renderReport(key) {
    var box = $('reportBox');
    box.innerHTML = '';
    var err = state.lastError[key];
    var r = state.reports[key];
    if (!r) {
      box.appendChild(el('div', 'small', err ? '⚠️ ' + err : '아직 지시한 결과가 없습니다. 위에서 부서를 고르고 한 줄 지시를 내려 보세요.'));
      if (err) {
        var rb = el('button', 'sbtn', '↻ 재시도');
        rb.type = 'button'; rb.style.marginTop = '7px';
        rb.addEventListener('click', function () { runTask(); });
        box.appendChild(rb);
      }
      return;
    }
    var rep = r.report || {};
    var h = el('div');
    var title = el('h3', null, rep.title || '결과');
    h.appendChild(title);
    if (rep.headline) h.appendChild(el('div', 'hl', rep.headline));
    if (rep.summary && rep.summary.length) {
      var ul = el('div', 'sec');
      ul.appendChild(el('h4', null, '요약'));
      rep.summary.forEach(function (x) { var li = el('div', 'hl', '· ' + x); li.style.fontSize = '11px'; ul.appendChild(li); });
      h.appendChild(ul);
    }
    (rep.sections || []).forEach(function (sec) {
      var d = el('div', 'sec');
      d.appendChild(el('h4', null, sec.heading));
      var u = el('ul');
      (sec.bullets || []).forEach(function (b) { u.appendChild(el('li', null, b)); });
      d.appendChild(u);
      h.appendChild(d);
    });
    if (rep.actions && rep.actions.length) {
      var a = el('div', 'sec');
      a.appendChild(el('h4', null, '오늘 할 일'));
      var ua = el('ul');
      rep.actions.forEach(function (x) { ua.appendChild(el('li', null, '☐ ' + x)); });
      a.appendChild(ua); h.appendChild(a);
    }
    if (rep.deliverable && rep.deliverable.text) {
      var dv = el('div', 'dv');
      var bar = el('div', 'inline');
      bar.appendChild(el('span', 'tag ok', rep.deliverable.kind || '산출물'));
      var cb = el('button', 'sbtn', '📋 복사');
      cb.type = 'button'; cb.style.marginLeft = 'auto';
      cb.addEventListener('click', function () { copyText(rep.deliverable.text, '산출물을 복사했습니다.'); });
      var tb = el('button', 'sbtn', '✈️ 텔레그램');
      tb.type = 'button';
      tb.addEventListener('click', function () { sendTelegram(rep.title || '폭스 컴퍼니', rep.deliverable.text, key); });
      bar.appendChild(cb); bar.appendChild(tb);
      dv.appendChild(bar);
      var pre = el('pre', null, rep.deliverable.text);
      dv.appendChild(pre);
      h.appendChild(dv);
    }
    if (rep.cautions && rep.cautions.length) {
      var ca = el('div', 'sec');
      ca.appendChild(el('h4', null, '확인 범위·주의'));
      var uc = el('ul');
      rep.cautions.forEach(function (x) {
        var li = el('li', null, (/^🔒/.test(x) ? '' : '· ') + x);
        if (/^🔒/.test(x)) li.style.color = 'var(--warn)';
        uc.appendChild(li);
      });
      ca.appendChild(uc); h.appendChild(ca);
    }
    if (r.next && r.next.length) {
      var nx = el('div', 'sec');
      nx.appendChild(el('h4', null, '다음 단계'));
      var box2 = el('div', 'acts');
      r.next.forEach(function (n) {
        var b = el('button', 'collab', n.label);
        b.type = 'button';
        b.addEventListener('click', function () { handOff(n); });
        box2.appendChild(b);
      });
      nx.appendChild(box2);
      h.appendChild(nx);
    }
    if (r.audit) {
      h.appendChild(el('div', 'audit', '수치 대조 ' + r.audit.supported + '/' + r.audit.total + (r.audit.unsupported && r.audit.unsupported.length ? ' · 자료에 없는 값: ' + r.audit.unsupported.join(', ') : ' · 모두 실측 자료에 있음')));
    }
    if (r.inserted) {
      if (r.inserted.ok && r.inserted.dry) {
        var gate = el('div', 'card gold');
        gate.style.marginTop = '8px';
        gate.appendChild(el('div', 'h-eyebrow', '✅ 확인 후 실행'));
        gate.appendChild(el('div', 'hl', '🗓️ ' + r.inserted.item.date + ' ' + (r.inserted.item.time || '시간 미정') + ' · ' + r.inserted.item.title + (r.inserted.kind === 'todo' ? ' (할 일)' : ' (일정)')));
        gate.appendChild(el('div', 'small', '아직 등록하지 않았습니다. 확인을 누르면 업무 대시보드' + (state.bridge ? '와 구글 캘린더' : '') + '에 함께 들어갑니다.'));
        var ga = el('div', 'acts');
        var gb = el('button', 'approve', '✅ 확인 후 등록');
        gb.type = 'button';
        gb.addEventListener('click', function () { runTask({ confirmAction: true }); });
        var gc = el('button', null, '취소');
        gc.type = 'button';
        gc.addEventListener('click', function () { gate.remove(); });
        ga.appendChild(gb); ga.appendChild(gc);
        gate.appendChild(ga);
        h.appendChild(gate);
      } else {
        var ins = el('div', 'small', r.inserted.ok ? '🗓️ ' + r.inserted.message + ' (' + (r.inserted.item.date || '') + ' ' + (r.inserted.item.time || '') + ')' : '⚠️ ' + (r.inserted.errorDetail || '일정 등록 실패'));
        ins.style.color = r.inserted.ok ? 'var(--ok)' : 'var(--warn)';
        ins.style.marginTop = '6px';
        h.appendChild(ins);
      }
    }
    box.appendChild(h);
  }

  function renderBox() {
    var box = $('boxList');
    box.innerHTML = '';
    var items = state.artifacts || [];
    $('boxCount').textContent = items.length + '건 · 대기 ' + items.filter(function (a) { return a.status === 'pending'; }).length;
    if (!items.length) {
      box.appendChild(el('div', 'empty', '아직 산출물이 없습니다. 직원에게 지시하면 결과가 여기 쌓입니다.'));
      return;
    }
    items.forEach(function (a) {
      var d = DEPT_BY[a.dept] || { icon: '🦊', short: '회사' };
      var card = el('div', 'art' + (a.status === 'pending' ? ' pending' : ''));
      var h = el('div', 'art-h');
      h.appendChild(el('span', 'ic', d.icon));
      h.appendChild(el('span', 'tt', a.title || a.kind || '산출물'));
      h.appendChild(el('span', 'at', relTime(a.at)));
      card.appendChild(h);
      var meta = el('div', 'meta');
      meta.appendChild(el('span', 'tag', d.short));
      meta.appendChild(el('span', 'tag', a.kind || '보고'));
      meta.appendChild(el('span', 'tag ' + (a.status === 'pending' ? 'warn' : 'ok'), a.status === 'pending' ? '⏳ 결재 대기' : '✅ 승인'));
      card.appendChild(meta);
      if (a.headline) card.appendChild(el('div', 'hl', a.headline));
      var acts = el('div', 'acts');
      if (a.status === 'pending') {
        var ap = el('button', 'approve', '✅ 승인');
        ap.type = 'button';
        ap.addEventListener('click', function () { approve(a.id); });
        acts.appendChild(ap);
      }
      var cp = el('button', null, '📋 복사');
      cp.type = 'button';
      cp.addEventListener('click', function () { copyText(a.text || a.headline || a.title, '산출물을 복사했습니다.'); });
      acts.appendChild(cp);
      var tg = el('button', 'tg', '✈️ 텔레그램');
      tg.type = 'button';
      tg.addEventListener('click', function () { sendTelegram(a.title, a.text || a.headline || '', a.dept); });
      acts.appendChild(tg);
      if (a.dept !== 'content') {
        var co = el('button', 'collab', '✍️ 콘텐츠팀에 글/쇼츠');
        co.type = 'button';
        co.addEventListener('click', function () { collab(a); });
        acts.appendChild(co);
      }
      if (a.studio || a.dept === 'content') {
        var stb = el('button', 'collab', '📱 스튜디오로 열기');
        stb.type = 'button';
        stb.addEventListener('click', function () { openStudio(a); });
        acts.appendChild(stb);
      }
      var view = el('button', null, '📄 열기');
      view.type = 'button';
      view.addEventListener('click', function () { openReport(a); });
      acts.appendChild(view);
      var del = el('button', null, '✕');
      del.type = 'button'; del.title = '산출물 지우기';
      del.addEventListener('click', function () { removeArtifact(a.id); });
      acts.appendChild(del);
      card.appendChild(acts);
      box.appendChild(card);
    });
  }

  function renderTele() {
    var m = state.morning || {};
    var sch = state.schedule || (m.schedule) || null;
    var saju = state.saju || m.saju;
    var sb = $('sajuBox');
    sb.innerHTML = '';
    if (saju) {
      var top = el('div', 'top');
      top.appendChild(el('span', 'il', '🔮 ' + (saju.iljin || '')));
      top.appendChild(el('span', 'sc', (saju.score || '-') + '점'));
      sb.appendChild(top);
      sb.appendChild(el('div', 'hd', (saju.sipsin || '') + ' · ' + (saju.headline || '')));
      var ul = el('ul');
      if (saju.goodHour) ul.appendChild(el('li', null, '🟢 유리 ' + saju.goodHour));
      if (saju.badHour) ul.appendChild(el('li', null, '🔴 주의 ' + saju.badHour));
      (saju.tips || []).forEach(function (t) { ul.appendChild(el('li', null, '· ' + t)); });
      sb.appendChild(ul);
      sb.appendChild(el('div', 'note', saju.note || ''));
    } else {
      sb.appendChild(el('div', 'small', '운세 자료를 불러오지 못했습니다.'));
    }

    var st = $('schToday');
    st.innerHTML = '';
    $('schBadge').textContent = sch ? (sch.counts ? '일정 ' + sch.counts.events + ' · 할 일 ' + sch.counts.todos : '—') : '자료 없음';
    if (sch) {
      var today = sch.today || [];
      if (!today.length) st.appendChild(el('div', 'small', '오늘 등록된 일정이 없습니다.'));
      today.forEach(function (e) {
        var row = el('div', 'dayev');
        row.appendChild(el('span', 'tm', e.time || '종일'));
        var tx = el('span', 'tx', e.title);
        row.appendChild(tx);
        st.appendChild(row);
      });
      if (state.google && state.google.events && state.google.events.length) {
        var g = el('div', 'small', '🔗 구글 캘린더 14일 · ' + state.google.events.length + '건');
        g.style.marginTop = '6px'; g.style.color = 'var(--info)';
        st.appendChild(g);
      }
      var td = $('schTodos');
      td.innerHTML = '';
      var due = sch.dueSoon || [];
      td.textContent = due.length ? '⏰ 마감 임박: ' + due.slice(0, 3).map(function (x) { return x.t + '(' + (x.due || '') + ')'; }).join(' · ') : '마감 임박 할 일 없음 · 미완료 ' + ((sch.counts && sch.counts.todos) || 0) + '개';
    }

    var tg = $('tgBody');
    tg.innerHTML = '';
    var tinfo = m.telegram;
    $('tgBadge').textContent = tinfo && tinfo.today ? '오늘 ' + (tinfo.last || []).filter(function (x) { return x.date === tinfo.today; }).length + '건' : '기록 없음';
    if (tinfo && tinfo.last && tinfo.last.length) {
      tinfo.last.forEach(function (x) {
        var row = el('div', 'dayev');
        row.appendChild(el('span', 'tm', x.slot));
        row.appendChild(el('span', 'tx', x.mode + ' · ' + (x.generator || '') + (x.chars ? ' · ' + x.chars + '자' : '')));
        row.appendChild(el('span', 'dd', x.date ? x.date.slice(5) : ''));
        tg.appendChild(row);
      });
    } else {
      tg.appendChild(el('div', 'small', '오늘 발송 기록을 읽지 못했습니다.'));
    }
    var al = m.alerts;
    if (al) {
      tg.appendChild(el('div', 'small', '개인 알람 ' + (al.date || '') + (al.isToday ? ' (오늘)' : '') + ' · F·K ' + al.fk + ' · 햄버거 ' + al.hb + ' · 관심 ' + al.wl + ' · 돌발 ' + al.mt));
    }
    var quick = $('tgQuick');
    quick.innerHTML = '';
    var q1 = el('button', 'sbtn', '📋 내 산출물 요약 보내기');
    q1.type = 'button';
    q1.addEventListener('click', function () {
      var pend = (state.artifacts || []).filter(function (a) { return a.status === 'pending'; });
      var text = '🦊 폭스 컴퍼니 결재 대기 ' + pend.length + '건\n' + pend.map(function (a) { return '· [' + ((DEPT_BY[a.dept] || {}).short || a.dept) + '] ' + a.title; }).join('\n');
      $('tgText').value = text;
      toast('결재 대기 목록을 채웠습니다. [✈️ 발송]을 누르세요.', '📋');
    });
    quick.appendChild(q1);
    var q2 = el('button', 'sbtn', '🗓️ 오늘 일정 보내기');
    q2.type = 'button';
    q2.addEventListener('click', function () {
      var s2 = state.schedule;
      var lines = ['🦊 오늘 일정 — ' + kst().mo + '/' + kst().d + '(' + kst().wd + ')'];
      if (s2 && s2.today) s2.today.forEach(function (e) { lines.push('· ' + (e.time || '종일') + ' ' + e.title); });
      if (s2 && s2.dueSoon) s2.dueSoon.forEach(function (t) { lines.push('⏰ ' + t.t + ' (' + t.due + ')'); });
      $('tgText').value = lines.join('\n');
      toast('오늘 일정을 채웠습니다.', '🗓️');
    });
    quick.appendChild(q2);
    $('tgNote').textContent = state.morning && state.morning.telegram ? '발송은 서버의 TELEGRAM_BOT_TOKEN 으로 나갑니다.' : '발송 기록을 못 읽었습니다. 토큰 설정을 확인하세요.';
    var bi = $('bridgeInput');
    if (document.activeElement !== bi) bi.value = state.bridge || '';
    var bk = $('bridgeKeyInput');
    if (bk && document.activeElement !== bk) bk.value = state.bridgeKey || '';
    $('bridgeBadge').textContent = state.bridge ? (state.bridgeKey ? '연결됨' : '키 필요') : '미설정';
  }

  function renderAll() {
    renderCounters(); renderPills(); renderHead(); renderReport(state.sel); renderBox(); renderTele();
  }

  /* ────────────────────────── 탭 선택 ────────────────────────── */
  function switchTab(tab) {
    state.tab = tab;
    ['ask', 'box', 'tele', 'log'].forEach(function (k) {
      var t = $('tab-' + k), p = $('pane-' + k);
      var on = k === tab;
      t.setAttribute('aria-selected', String(on));
      p.classList.toggle('hidden', !on);
    });
    if (tab === 'box') loadArtifacts();
    if (tab === 'tele' && !state.schedule) loadSchedule();
  }

  function selectDept(key, withBubble) {
    state.sel = key;
    if (withBubble) {
      state.bubble = key;
      state.bubbleUntil = Date.now() + 7000;
    }
    renderAll();
    if (state.tab !== 'ask') switchTab('ask');
    beep(640, .05);
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 4. 동작
   * ══════════════════════════════════════════════════════════════════════ */
  function setStatus(key, st) {
    state.status[key] = st;
    renderCounters(); renderPills();
    if (state.sel === key) renderHead();
  }

  function runTask(extra) {
    var key = state.sel;
    var task = String($('taskInput').value || '').trim();
    if (task.length < 2) { toast('지시할 내용을 2자 이상 적어 주세요.', '⚠️'); $('taskInput').focus(); return; }
    if (state.busy[key]) { toast('이 직원은 지금 작업 중입니다.', '⏳'); return; }
    var d = DEPT_BY[key];
    state.busy[key] = true;
    if (state.mode === 'new') state.lastError[key] = '';
    setStatus(key, 'work');
    state.bubble = key; state.bubbleUntil = Date.now() + 120000;
    $('runBtn').disabled = true;
    log('req', '[' + d.name + '] ' + (state.mode === 'continue' ? '이어서' : '새 작업') + ' 지시: ' + task);
    var t0 = Date.now();
    var body = { action: 'write', dept: key, task: task, rules: state.rules[key] || '', mode: state.mode };
    if (state.mode === 'continue') {
      var prev = state.reports[key];
      if (prev && prev.report) {
        body.context = '■ 직전 결과: ' + (prev.report.title || '') + '\n' + (prev.report.headline || '') + '\n\n' +
          (prev.report.sections || []).map(function (s) { return s.heading + '\n' + (s.bullets || []).join('\n'); }).join('\n\n') +
          (prev.report.deliverable ? '\n\n' + prev.report.deliverable.text : '');
      }
    }
    if (extra && extra.confirmAction) body.confirmAction = true;
    post(body, 75000).then(function (r) {
      state.busy[key] = false;
      $('runBtn').disabled = false;
      if (r && r.ok) {
        state.reports[key] = r;
        state.lastError[key] = '';
        setStatus(key, 'idle');
        state.bubbleUntil = Date.now() + 6000;
        if (r.desks) {}
        toast(d.short + ' 완료 · ' + (Math.round((Date.now() - t0) / 100) / 10) + '초', '✅');
        log('ok', '[' + d.name + '] 완료 ' + Math.round((Date.now() - t0) / 100) / 10 + 's · 수치대조 ' + (r.audit ? r.audit.supported + '/' + r.audit.total : '-'));
        if (r.inserted && r.inserted.ok && !r.inserted.dry) log('ok', '일정 등록: ' + r.inserted.message);
        if (r.inserted && r.inserted.ok && r.inserted.dry) log('warn', '일정 확인 대기: ' + r.inserted.message);
        if (r.inserted && !r.inserted.ok) log('warn', '일정 등록 실패: ' + (r.inserted.errorDetail || ''));
        beep(880, .07);
      } else {
        state.lastError[key] = errText(r);
        setStatus(key, 'bad');
        log('err', '[' + d.name + '] ' + errText(r));
        toast(errText(r), '⚠️');
        beep(220, .12, 'sawtooth');
      }
      renderReport(key);
      loadArtifacts();
      loadMorning(true);
    });
  }

  /* 산출물에서 '1. / 2.' 번호가 붙은 항목을 뽑는다 */
  function numberedItems(a) {
    var out = [];
    String(a.text || '').split('\n').forEach(function (ln) {
      var m = ln.match(/^\s*(\d{1,2})[.)]\s+(.{2,})/);
      if (m) out.push({ n: Number(m[1]), text: m[2].replace(/\s+/g, ' ').slice(0, 90) });
    });
    return out.slice(0, 8);
  }

  function collab(a) {
    var items = numberedItems(a);
    if (items.length >= 2) return openPicker(a, items);
    return runCollab(a, '');
  }

  function runCollab(a, picks) {
    var ctx = (a.title || '') + '\n' + (a.headline || '') + '\n\n' + String(a.text || '').slice(0, 3200);
    state.sel = 'content';
    switchTab('ask');
    renderAll();
    var dname = (DEPT_BY[a.dept] || {}).name || a.dept;
    var task = '아래 ' + dname + ' 산출물' + (picks ? ' 중 ' + picks + '번 항목만' : '') + '으로 블로그 글 1편과 쇼츠 45초 대본을 써줘.';
    $('taskInput').value = task;
    toast('콘텐츠팀에 맥락을 넘겼습니다. 원고를 쓰는 중…', '✍️');
    state.busy.content = true;
    setStatus('content', 'work');
    state.bubble = 'content'; state.bubbleUntil = Date.now() + 90000;
    post({ action: 'write', dept: 'content', task: task, context: ctx, rules: state.rules.content || '' }, 80000).then(function (r) {
      state.busy.content = false;
      if (r && r.ok) {
        state.reports.content = r;
        setStatus('content', 'idle');
        toast('콘텐츠팀 원고 완성', '✅');
        log('ok', '[콘텐츠] 협업 원고 완료' + (picks ? ' (' + picks + '번)' : ''));
      } else {
        state.lastError.content = errText(r);
        setStatus('content', 'bad');
        toast(errText(r), '⚠️');
        log('err', '[콘텐츠] 협업 실패: ' + errText(r));
      }
      renderReport('content'); loadArtifacts(); loadMorning(true);
    });
  }

  function openPicker(a, items) {
    var body = $('modalBody');
    body.innerHTML = '';
    var card = el('div', 'card');
    card.appendChild(el('div', 'h-eyebrow', '✍️ 콘텐츠팀에 넘길 항목 고르기'));
    card.appendChild(el('div', 'small', '번호를 고르면 그 항목만 근거로 블로그·쇼츠를 씁니다. 아무것도 고르지 않으면 전체로 씁니다.'));
    var list = el('div');
    list.style.marginTop = '8px';
    list.style.display = 'flex';
    list.style.flexDirection = 'column';
    list.style.gap = '4px';
    var picked = {};
    items.forEach(function (it) {
      var row = el('label');
      row.style.display = 'flex'; row.style.gap = '7px'; row.style.alignItems = 'flex-start';
      row.style.padding = '5px 7px'; row.style.borderRadius = '8px'; row.style.cursor = 'pointer';
      row.style.background = 'var(--panel2)'; row.style.border = '1px solid var(--line)';
      var cb = document.createElement('input');
      cb.type = 'checkbox'; cb.value = String(it.n);
      cb.addEventListener('change', function () { picked[it.n] = cb.checked; });
      row.appendChild(cb);
      row.appendChild(el('span', 'small', it.n + '. ' + it.text));
      list.appendChild(row);
    });
    card.appendChild(list);
    var acts = el('div', 'inline');
    acts.style.marginTop = '10px';
    var go = el('button', 'runbtn', '선택한 항목으로 글쓰기');
    go.type = 'button';
    go.style.flex = '0 0 auto';
    go.addEventListener('click', function () {
      var sel = Object.keys(picked).filter(function (k) { return picked[k]; }).join(', ');
      $('modal').classList.add('hidden');
      runCollab(a, sel);
    });
    var all = el('button', 'sbtn', '전체로 글쓰기');
    all.type = 'button';
    all.addEventListener('click', function () { $('modal').classList.add('hidden'); runCollab(a, ''); });
    acts.appendChild(go); acts.appendChild(all);
    card.appendChild(acts);
    body.appendChild(card);
    $('modalTitle').textContent = '✍️ 콘텐츠팀에 넘기기';
    $('modalSub').textContent = (a.title || '') + ' · ' + shortAt(a.at);
    $('modalCopy').onclick = function () { copyText(a.text || '', '복사했습니다.'); };
    $('modal').classList.remove('hidden');
  }

  function handOff(n) {
    var dname = (DEPT_BY[n.dept] || {}).name || n.dept;
    state.sel = n.dept;
    switchTab('ask');
    renderAll();
    $('taskInput').value = n.task || '';
    toast(dname + '에 다음 단계를 채웠습니다. [🚀 지시 실행]을 누르세요.', '➡️');
    $('taskInput').focus();
  }

  function approve(id) {
    post({ action: 'approve', id: id, status: 'approved' }, 20000).then(function (r) {
      if (r && r.ok) { toast('결재 승인했습니다.', '✅'); log('ok', '결재 승인 ' + id); }
      else { toast(errText(r), '⚠️'); log('err', '결재 실패 ' + errText(r)); }
      loadArtifacts(); loadMorning(true);
    });
  }
  function removeArtifact(id) {
    if (!confirm('이 산출물을 지울까요?')) return;
    post({ action: 'artifact_remove', id: id }, 20000).then(function (r) {
      if (r && r.ok) { toast('지웠습니다.', '🗑️'); }
      loadArtifacts(); loadMorning(true);
    });
  }

  function sendTelegram(title, text, dept) {
    var body = String(text || '').trim();
    if (!body) { toast('보낼 내용이 없습니다.', '⚠️'); return; }
    var mb = $('modalBody');
    mb.innerHTML = '';
    var c = el('div', 'card gold');
    c.appendChild(el('div', 'h-eyebrow', '✅ 확인 후 발송 — 내 텔레그램'));
    c.appendChild(el('div', 'hl', title || '폭스 컴퍼니'));
    var pre = el('pre');
    pre.style.cssText = 'white-space:pre-wrap;word-break:break-word;font-family:inherit;font-size:11.5px;max-height:300px;overflow:auto;background:var(--panel);border:1px dashed var(--line2);border-radius:10px;padding:8px;margin:7px 0';
    pre.textContent = body.slice(0, 2000);
    c.appendChild(pre);
    c.appendChild(el('div', 'small', body.length + '자' + (body.length > 2000 ? ' · 4,000자에서 잘립니다' : '')));
    var acts = el('div', 'acts');
    var go = el('button', 'approve', '✅ 확인 후 발송');
    go.type = 'button';
    go.addEventListener('click', function () { $('modal').classList.add('hidden'); doSendTelegram(title, body, dept); });
    var no = el('button', null, '취소');
    no.type = 'button';
    no.addEventListener('click', function () { $('modal').classList.add('hidden'); });
    acts.appendChild(go); acts.appendChild(no);
    c.appendChild(acts);
    mb.appendChild(c);
    $('modalTitle').textContent = '✈️ 텔레그램 발송 확인';
    $('modalSub').textContent = '대표님 개인 텔레그램으로 발송합니다';
    $('modalCopy').onclick = function () { copyText(body, '복사했습니다.'); };
    $('modal').classList.remove('hidden');
  }

  function doSendTelegram(title, body, dept) {
    log('req', '텔레그램 발송: ' + (title || '').slice(0, 40));
    post({ action: 'send_telegram', title: title, text: body, dept: dept }, 25000).then(function (r) {
      if (r && r.ok) {
        toast('텔레그램 발송 완료 (#' + r.messageId + ')', '✈️');
        log('ok', '텔레그램 발송 #' + r.messageId);
      } else {
        toast(errText(r), '⚠️');
        log('err', '텔레그램 실패: ' + errText(r));
      }
    });
  }

  function loadArtifacts() {
    return post({ action: 'artifacts' }, 20000).then(function (r) {
      if (r && r.ok) {
        state.artifacts = r.items || [];
        state.artifacts.forEach(function (a) {
          if (a.status === 'pending' && a.dept && state.status[a.dept] === 'idle') state.status[a.dept] = 'appr';
        });
        DEPTS.forEach(function (d) {
          var has = state.artifacts.some(function (a) { return a.dept === d.key && a.status === 'pending'; });
          if (has && state.status[d.key] === 'idle') state.status[d.key] = 'appr';
          if (!has && state.status[d.key] === 'appr') state.status[d.key] = 'idle';
        });
        renderCounters(); renderBox(); renderPills();
        if (state.tab === 'ask') renderHead();
      } else if (r) log('warn', '산출물함: ' + errText(r));
    });
  }

  function loadOffice(silent) {
    if (!silent) log('req', 'office — 7부서 실측 카드 요청');
    var t0 = Date.now();
    return post({ action: 'office' }, 45000).then(function (r) {
      if (r && r.ok) {
        state.desks = r.desks || {};
        state.officeAt = r.generatedAtKst || stamp();
        $('connState').textContent = '· 연결됨';
        $('connState').style.color = 'var(--ok)';
        DEPTS.forEach(function (d) {
          if (state.status[d.key] === 'idle' || state.status[d.key] === 'appr') {
            state.status[d.key] = ((state.desks[d.key] || {}).error) ? 'bad' : (state.status[d.key] === 'appr' ? 'appr' : 'idle');
          }
        });
        renderAll();
        log('ok', 'office 완료 ' + Math.round((Date.now() - t0) / 100) / 10 + 's · 7부서');
        if (!silent) toast('실측 카드를 갱신했습니다.', '↻');
      } else {
        $('connState').textContent = '· 연결 실패';
        $('connState').style.color = 'var(--bad)';
        log('err', 'office 실패: ' + errText(r));
        if (!silent) toast(errText(r), '⚠️');
      }
    });
  }

  function loadMorning(silent) {
    var bar = $('mbar');
    bar.classList.add('busy');
    return post({ action: 'morning' }, 30000).then(function (r) {
      bar.classList.remove('busy');
      if (!r || !r.ok) {
        $('mDate').textContent = '요약 실패 — ' + errText(r);
        log('err', 'morning: ' + errText(r));
        return;
      }
      state.morning = r;
      state.saju = r.saju;
      if (r.schedule) state.schedule = r.schedule;
      if (r.google) state.google = r.google;
      $('mDate').textContent = r.generatedAtKst + ' · 실시간';
      var body = $('mBody');
      body.innerHTML = '';
      (r.lines || []).forEach(function (line) {
        var row = el('div', 'mline');
        row.appendChild(el('span', 'ic', line.icon || '•'));
        row.appendChild(el('span', 'lb', line.label || ''));
        row.appendChild(el('span', 'tx', line.text || ''));
        body.appendChild(row);
      });
      var srow = el('div', 'mline saju');
      srow.appendChild(el('span', 'ic', '🔮'));
      srow.appendChild(el('span', 'lb', '운세'));
      srow.appendChild(el('span', 'tx', r.sajuLine || '사주 자료 없음'));
      body.appendChild(srow);
      $('mPending').querySelector('b').textContent = (r.pending && r.pending.count) || 0;
      if (!silent) log('ok', '출근 요약 갱신');
      renderTele();
    });
  }

  function loadSchedule() {
    return post({ action: 'schedule' }, 25000).then(function (r) {
      if (r && r.ok) {
        state.schedule = r.schedule;
        state.saju = r.saju || state.saju;
        if (r.google) state.google = r.google;
        renderTele();
        log('ok', '일정 조회 완료');
      } else if (r) {
        log('err', '일정: ' + errText(r));
      }
    });
  }

  function loadRules() {
    try { var local = JSON.parse(lsGet(LS.rules, '{}') || '{}'); if (local && typeof local === 'object') state.rules = local; } catch (e) { state.rules = {}; }
    post({ action: 'rules' }, 15000).then(function (r) {
      if (r && r.ok && r.rules) {
        Object.keys(r.rules).forEach(function (k) {
          if (!state.rules[k]) state.rules[k] = r.rules[k];
        });
        lsSet(LS.rules, JSON.stringify(state.rules));
        renderHead();
      }
    });
  }
  function setMode(m) {
    state.mode = m === 'continue' ? 'continue' : 'new';
    $('modeNew').setAttribute('aria-pressed', String(state.mode === 'new'));
    $('modeCont').setAttribute('aria-pressed', String(state.mode === 'continue'));
    $('modeNew').style.background = state.mode === 'new' ? 'var(--foxSoft)' : 'transparent';
    $('modeCont').style.background = state.mode === 'continue' ? 'var(--foxSoft)' : 'transparent';
    $('modeNew').style.color = state.mode === 'new' ? 'var(--fox2)' : 'var(--muted)';
    $('modeCont').style.color = state.mode === 'continue' ? 'var(--fox2)' : 'var(--muted)';
    if (state.mode === 'new') {
      state.lastError[state.sel] = '';
      renderReport(state.sel);
      toast('새 작업 — 이전 맥락·오류 없이 시작합니다.', '🔄');
    } else {
      toast('이어서 — 직전 결과를 맥락으로 함께 보냅니다.', '💬');
    }
  }

  function saveRules() {
    var key = state.sel;
    var v = String($('rulesInput').value || '').trim();
    state.rules[key] = v;
    lsSet(LS.rules, JSON.stringify(state.rules));
    var patch = {}; patch[key] = v;
    post({ action: 'rules_save', rules: patch }, 15000).then(function (r) {
      if (r && r.ok) { toast('고정 지침을 저장했습니다. 다음 작업부터 반영됩니다.', '📌'); log('ok', '고정 지침 저장 ' + key + ': ' + v.slice(0, 40)); }
      else { toast('로컬에만 저장했습니다(서버 저장 실패).', '⚠️'); log('warn', '지침 서버 저장 실패: ' + errText(r)); }
      renderHead();
    });
  }

  function saveBridge() {
    var v = String($('bridgeInput').value || '').trim();
    var k = String($('bridgeKeyInput').value || '').trim();
    state.bridge = v; state.bridgeKey = k;
    lsSet(LS.bridge, v); lsSet(LS.bridgeKey, k);
    $('bridgeBadge').textContent = v ? (k ? '연결됨' : '키 필요') : '미설정';
    toast(v ? (k ? '브릿지 URL·키를 저장했습니다.' : 'URL 은 저장됐지만 키가 비어 있습니다.') : '브릿지 URL 을 비웠습니다.', '🔗');
    log(v ? 'ok' : 'warn', '구글 브릿지 ' + (v ? '저장(키 ' + (k ? '있음' : '없음') + ')' : '해제'));
    loadMorning(true); loadSchedule();
  }
  function testBridge() {
    var v = String($('bridgeInput').value || '').trim();
    var k = String($('bridgeKeyInput').value || '').trim();
    if (!v) { toast('브릿지 URL 을 먼저 붙여넣어 주세요.', '⚠️'); return; }
    if (!k) { toast('브릿지 키를 함께 넣어 주세요(Apps Script 와 같은 값).', '⚠️'); return; }
    state.bridge = v; state.bridgeKey = k; lsSet(LS.bridge, v); lsSet(LS.bridgeKey, k);
    toast('브릿지 테스트 중…', '🔗');
    post({ action: 'schedule' }, 30000).then(function (r) {
      if (r && r.ok && r.google && !r.google.error) {
        toast('연결 성공 · 구글 일정 ' + ((r.google.events || []).length) + '건, 메일 ' + ((r.google.mails || []).length) + '건', '✅');
        state.google = r.google; state.schedule = r.schedule; renderTele();
      } else {
        toast('연결 실패 — ' + ((r && r.google && r.google.error) || errText(r)), '⚠️');
      }
    });
  }

  /* 스튜디오는 URL 로 초안을 넘긴다 — localStorage.fox_studio_handoff 에 제목·본문·6컷을 저장 */
  function openStudio(a) {
    var rep = a.report || {};
    var text = a.text || '';
    var body = text;
    var shots = [];
    var secs = rep.sections || [];
    var shortSec = secs.filter(function (s) { return /쇼츠|대본|장면|훅/.test(s.heading || ''); })[0];
    if (shortSec) shots = (shortSec.bullets || []).slice(0, 6);
    if (!shots.length) {
      shots = String(body).split('\n').filter(function (l) { return l.trim().length > 2; }).slice(0, 6);
    }
    var payload = {
      v: 1, at: new Date().toISOString(),
      dept: a.dept, kind: a.kind || '',
      title: (rep.title || a.title || '').replace(/^\[폭스기자\]\s*/, ''),
      headline: rep.headline || a.headline || '',
      body: body,
      shots: shots,
      slot: /장전|07:05/.test(body) ? 'pre' : /점심|12:20/.test(body) ? 'lunch' : /마감|16:05/.test(body) ? 'close' : 'live',
      products: a.products || [], books: a.books || [],
    };
    try { localStorage.setItem('fox_studio_handoff', JSON.stringify(payload)); } catch (e) {}
    var url = (a.studio || 'https://stock-dashboard-live-bice.vercel.app/content-v2.html') + (String(a.studio || '').indexOf('?') < 0 ? '?handoff=1' : '&handoff=1');
    window.open(url, '_blank', 'noopener');
    toast('스튜디오로 넘겼습니다 — 열자마자 생성 직전 상태로 채워집니다.', '📱');
    log('ok', '스튜디오 핸드오프 ' + (payload.title || '').slice(0, 30));
  }

  function saveImage(url, name) {
    if (!url) return;
    var safe = String(name || 'fox-image').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40) + '.jpg';
    fetch(url, { mode: 'cors' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.blob();
    }).then(function (b) {
      var u = URL.createObjectURL(b);
      var a = document.createElement('a');
      a.href = u; a.download = safe;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
      toast('이미지를 저장했습니다.', '⬇');
    }).catch(function () {
      window.open(url, '_blank', 'noopener');
      toast('직접 저장이 막혀 새 창으로 열었습니다(길게 눌러 저장).', '🖼️');
    });
  }

  function openReport(a) {
    var rep = a.report || { title: a.title, headline: a.headline, sections: [] };
    var body = $('modalBody');
    body.innerHTML = '';
    var h = el('div', 'rep');
    h.appendChild(el('h3', null, rep.title || a.title || '산출물'));
    if (rep.headline || a.headline) h.appendChild(el('div', 'hl', rep.headline || a.headline));
    (rep.sections || []).forEach(function (sec) {
      var d = el('div', 'sec');
      d.appendChild(el('h4', null, sec.heading));
      var u = el('ul');
      (sec.bullets || []).forEach(function (b) { u.appendChild(el('li', null, b)); });
      d.appendChild(u); h.appendChild(d);
    });
    if (a.products && a.products.length) {
      var grid = el('div');
      grid.style.display = 'grid';
      grid.style.gridTemplateColumns = 'repeat(auto-fill,minmax(140px,1fr))';
      grid.style.gap = '8px';
      a.products.forEach(function (x) {
        var c = el('a');
        c.href = x.url || '#';
        c.target = '_blank'; c.rel = 'noopener';
        c.style.textDecoration = 'none'; c.style.color = 'inherit';
        c.style.border = '1px solid var(--line)'; c.style.borderRadius = '10px'; c.style.padding = '7px'; c.style.background = 'var(--panel)';
        if (x.image) {
          var im = el('img');
          im.src = x.image; im.alt = x.name; im.loading = 'lazy';
          im.style.width = '100%'; im.style.borderRadius = '8px'; im.style.aspectRatio = '1/1'; im.style.objectFit = 'cover';
          c.appendChild(im);
          var dl = el('button', 'sbtn', '⬇ 이미지 저장');
          dl.type = 'button';
          dl.style.marginTop = '4px'; dl.style.fontSize = '10px';
          dl.addEventListener('click', function (ev) {
            ev.preventDefault(); ev.stopPropagation();
            saveImage(x.image, x.name);
          });
          c.appendChild(dl);
        }
        var nm = el('div', 'small', x.name);
        nm.style.marginTop = '5px'; nm.style.color = 'var(--ink)';
        c.appendChild(nm);
        c.appendChild(el('div', 'small', (x.priceText || '가격 미확인') + (x.mallCount ? ' · ' + x.mallCount + '곳' : '')));
        grid.appendChild(c);
      });
      h.appendChild(grid);
    }
    if (a.text) {
      var dv = el('div', 'dv');
      dv.appendChild(el('pre', null, a.text));
      h.appendChild(dv);
    }
    body.appendChild(h);
    $('modalTitle').textContent = rep.title || a.title || '산출물';
    $('modalSub').textContent = ((DEPT_BY[a.dept] || {}).name || a.dept) + ' · ' + shortAt(a.at);
    $('modalCopy').onclick = function () { copyText((rep.title || '') + '\n' + (rep.headline || '') + '\n\n' + (a.text || ''), '복사했습니다.'); };
    $('modal').classList.remove('hidden');
  }

  function openMorningModal() {
    var m = state.morning;
    var body = $('modalBody');
    body.innerHTML = '';
    if (!m) { body.appendChild(el('div', 'small', '요약을 아직 불러오지 못했습니다.')); }
    else {
      var card = el('div', 'card fox');
      card.appendChild(el('div', 'h-eyebrow', '🌅 출근 1초 요약 · ' + m.generatedAtKst));
      (m.lines || []).forEach(function (line) {
        var row = el('div', 'mline');
        row.appendChild(el('span', 'ic', line.icon || '•'));
        row.appendChild(el('span', 'lb', line.label || ''));
        row.appendChild(el('span', 'tx', line.text || ''));
        row.style.marginTop = '6px';
        card.appendChild(row);
      });
      body.appendChild(card);

      if (m.saju) {
        var sa = el('div', 'saju');
        var top = el('div', 'top');
        top.appendChild(el('span', 'il', '🔮 오늘 일진 ' + m.saju.iljin));
        top.appendChild(el('span', 'sc', m.saju.score + '점'));
        sa.appendChild(top);
        sa.appendChild(el('div', 'hd', m.saju.sipsin + ' · ' + (m.saju.headline || '')));
        var ul = el('ul');
        if (m.saju.goodHour) ul.appendChild(el('li', null, '🟢 유리 ' + m.saju.goodHour));
        if (m.saju.badHour) ul.appendChild(el('li', null, '🔴 주의 ' + m.saju.badHour));
        (m.saju.tips || []).forEach(function (t) { ul.appendChild(el('li', null, '· ' + t)); });
        sa.appendChild(ul);
        sa.appendChild(el('div', 'note', m.saju.note || ''));
        body.appendChild(sa);
      }

      var sch = m.schedule;
      var c2 = el('div', 'card');
      c2.appendChild(el('div', 'h-eyebrow', '🗓️ 오늘 · 이번 주'));
      if (sch) {
        (sch.today || []).forEach(function (e) {
          var row = el('div', 'dayev');
          row.appendChild(el('span', 'tm', e.time || '종일'));
          row.appendChild(el('span', 'tx', e.title));
          c2.appendChild(row);
        });
        if (!sch.today || !sch.today.length) c2.appendChild(el('div', 'small', '오늘 일정 없음'));
        (sch.week || []).slice(0, 6).forEach(function (e) {
          var row = el('div', 'dayev');
          row.appendChild(el('span', 'tm', String(e.date).slice(5)));
          row.appendChild(el('span', 'tx', (e.time ? e.time + ' ' : '') + e.title));
          c2.appendChild(row);
        });
      } else c2.appendChild(el('div', 'small', '일정 자료 없음'));
      body.appendChild(c2);

      if (m.google && m.google.events) {
        var g = el('div', 'card');
        g.appendChild(el('div', 'h-eyebrow', '🔗 구글 캘린더 · 최근 메일'));
        (m.google.events || []).slice(0, 8).forEach(function (e) {
          var row = el('div', 'dayev');
          row.appendChild(el('span', 'tm', String(e.start).slice(5, 10)));
          row.appendChild(el('span', 'tx', e.title));
          g.appendChild(row);
        });
        (m.google.mails || []).slice(0, 5).forEach(function (x) {
          g.appendChild(el('div', 'small', '✉️ ' + x.subject + ' — ' + x.from));
        });
        body.appendChild(g);
      }

      var c3 = el('div', 'card');
      c3.appendChild(el('div', 'h-eyebrow', '🛍️ 마감 임박 체험단'));
      if (m.review && m.review.urgent && m.review.urgent.length) {
        m.review.urgent.forEach(function (x) {
          var row = el('div', 'dayev');
          row.appendChild(el('span', 'tm', x.deadline.slice(5)));
          row.appendChild(el('span', 'tx', x.title));
          row.appendChild(el('span', 'dd', x.dday));
          c3.appendChild(row);
        });
      } else c3.appendChild(el('div', 'small', 'D-1~3 마감 없음'));
      body.appendChild(c3);

      if (m.pending && m.pending.items && m.pending.items.length) {
        var c4 = el('div', 'card gold');
        c4.appendChild(el('div', 'h-eyebrow', '⏳ 결재 대기 ' + m.pending.count + '건'));
        m.pending.items.forEach(function (x) {
          c4.appendChild(el('div', 'dayev')).appendChild(el('span', 'tx', x.title));
        });
        body.appendChild(c4);
      }
      $('modalCopy').onclick = function () {
        var t = (m.lines || []).map(function (x) { return x.icon + ' ' + x.label + ': ' + x.text; }).join('\n') + '\n' + (m.sajuLine || '');
        copyText(t, '출근 요약을 복사했습니다.');
      };
    }
    $('modalTitle').textContent = '🌅 출근 1초 요약';
    $('modalSub').textContent = m ? m.generatedAtKst : '';
    $('modal').classList.remove('hidden');
  }

  function openCompanyReport() {
    var body = $('modalBody');
    body.innerHTML = '';
    var lines = ['FOX COMPANY 통합 보고 — ' + stamp(), ''];
    DEPTS.forEach(function (d) {
      var desk = state.desks[d.key] || {};
      var rep = state.reports[d.key];
      lines.push('■ ' + d.icon + ' ' + d.name + ' (' + d.staff + ')');
      (desk.lines || []).forEach(function (x) { lines.push('  · ' + x.label + ': ' + x.value); });
      if (rep && rep.report) lines.push('  · 최근 보고: ' + rep.report.title + ' — ' + (rep.report.headline || ''));
      lines.push('');
    });
    var h = el('div', 'rep');
    h.appendChild(el('h3', null, '📑 전사 통합 보고'));
    lines.forEach(function (t) {
      var d = el('div', 'hl', t || ' ');
      d.style.whiteSpace = 'pre-wrap';
      h.appendChild(d);
    });
    body.appendChild(h);
    $('modalTitle').textContent = '📑 전사 통합 보고';
    $('modalSub').textContent = state.officeAt || stamp();
    $('modalCopy').onclick = function () { copyText(lines.join('\n'), '복사했습니다.'); };
    $('modal').classList.remove('hidden');
  }

  /* ────────────────────────── 음성 ────────────────────────── */
  var recog = null, listening = false;
  function setupVoice() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    var btn = $('micBtn'), note = $('voiceNote');
    if (!SR) {
      btn.disabled = true;
      note.textContent = '이 브라우저는 음성 인식을 지원하지 않습니다(Chrome·Edge 권장). 키보드로 지시해 주세요.';
      return;
    }
    note.textContent = '🎤 를 누르고 말하면 지시창에 받아씁니다(ko-KR).';
    recog = new SR();
    recog.lang = 'ko-KR';
    recog.interimResults = true;
    recog.continuous = false;
    recog.onstart = function () {
      listening = true;
      btn.classList.add('on');
      note.textContent = '듣는 중… 말이 끝나면 자동으로 멈춥니다.';
    };
    recog.onresult = function (ev) {
      var text = '';
      for (var i = 0; i < ev.results.length; i++) text += ev.results[i][0].transcript;
      $('taskInput').value = text;
      if (ev.results[ev.results.length - 1].isFinal) note.textContent = '받아썼습니다. [🚀 지시 실행]을 누르세요.';
    };
    recog.onerror = function (e) {
      listening = false; btn.classList.remove('on');
      note.textContent = '음성 인식 오류: ' + (e.error || 'unknown') + ' — 다시 시도하거나 키보드로 적어 주세요.';
      log('warn', '음성 인식 오류 ' + (e.error || ''));
    };
    recog.onend = function () { listening = false; btn.classList.remove('on'); };
    btn.addEventListener('click', function () {
      if (listening) { recog.stop(); return; }
      try { recog.start(); beep(700, .05); } catch (e) { note.textContent = '음성 인식을 시작하지 못했습니다.'; }
    });
  }

  /* ────────────────────────── 테마·속도·소리 ────────────────────────── */
  function applyTheme(light) {
    document.documentElement.classList.toggle('light', !!light);
    document.documentElement.classList.toggle('dark', !light);
    $('themeIcon').textContent = light ? '🌙' : '☀️';
    $('themeLab').textContent = light ? '다크' : '라이트';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', light ? '#F4EFE6' : '#0A0F1A');
    lsSet(LS.theme, light ? 'light' : 'dark');
    drawFrame(performance.now() / 1000);
  }
  function applySpeed(v) {
    state.speed = v;
    Array.prototype.forEach.call(document.querySelectorAll('.spd button'), function (b) {
      b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === v));
    });
    lsSet(LS.speed, String(v));
  }
  function applySound(on) {
    state.sound = !!on;
    $('sndIcon').textContent = on ? '🔊' : '🔇';
    $('sndLab').textContent = on ? '효과음 ON' : '효과음';
    $('sndBtn').setAttribute('aria-pressed', String(on));
    lsSet(LS.sound, on ? '1' : '0');
  }

  /* ────────────────────────── 부트 ────────────────────────── */
  function bind() {
    $('tab-ask').addEventListener('click', function () { switchTab('ask'); });
    $('tab-box').addEventListener('click', function () { switchTab('box'); });
    $('tab-tele').addEventListener('click', function () { switchTab('tele'); });
    $('tab-log').addEventListener('click', function () { switchTab('log'); });
    $('runBtn').addEventListener('click', runTask);
    $('taskInput').addEventListener('keydown', function (ev) {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') runTask();
    });
    $('modeNew').addEventListener('click', function () { setMode('new'); });
    $('modeCont').addEventListener('click', function () { setMode('continue'); });
    $('rulesSave').addEventListener('click', saveRules);
    $('rulesInput').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') saveRules(); });
    $('btnRefresh').addEventListener('click', function () { loadOffice(false); loadMorning(true); });
    $('btnReport').addEventListener('click', openCompanyReport);
    $('mMore').addEventListener('click', openMorningModal);
    $('mRefresh').addEventListener('click', function () { loadMorning(false); loadSchedule(); });
    $('mPending').addEventListener('click', function () { switchTab('box'); });
    $('boxRefresh').addEventListener('click', loadArtifacts);
    $('copyRep').addEventListener('click', function () {
      var r = state.reports[state.sel];
      if (!r || !r.report) { toast('복사할 결과가 없습니다.', '⚠️'); return; }
      var rep = r.report;
      var text = (rep.title || '') + '\n' + (rep.headline || '') + '\n\n' + (rep.sections || []).map(function (s) { return '■ ' + s.heading + '\n' + s.bullets.map(function (b) { return '· ' + b; }).join('\n'); }).join('\n\n') + (rep.deliverable ? '\n\n' + rep.deliverable.text : '');
      copyText(text, '보고서를 복사했습니다.');
    });
    $('logClear').addEventListener('click', function () { $('logBox').innerHTML = ''; });
    $('sndBtn').addEventListener('click', function () { applySound(!state.sound); });
    $('themeBtn').addEventListener('click', function () { applyTheme(!document.documentElement.classList.contains('light')); });
    Array.prototype.forEach.call(document.querySelectorAll('.spd button'), function (b) {
      b.addEventListener('click', function () { applySpeed(Number(b.dataset.speed)); });
    });
    $('modalClose').addEventListener('click', function () { $('modal').classList.add('hidden'); });
    $('modal').addEventListener('click', function (ev) { if (ev.target === $('modal')) $('modal').classList.add('hidden'); });
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') $('modal').classList.add('hidden'); });
    $('bridgeSave').addEventListener('click', saveBridge);
    $('bridgeTest').addEventListener('click', testBridge);
    $('tgSend').addEventListener('click', function () { sendTelegram('폭스 컴퍼니', $('tgText').value, 'secretary'); });
    window.addEventListener('resize', function () {
      var wasCompact = L && L.compact;
      buildLayout();
      if (wasCompact !== L.compact) resetWorkers();
    });
    bindCanvas();
  }

  function boot() {
    // 저장된 설정
    var theme = lsGet(LS.theme, '');
    applyTheme(theme === 'light');
    applySpeed(Number(lsGet(LS.speed, '1')) || 1);
    applySound(lsGet(LS.sound, '0') === '1');
    state.bridge = lsGet(LS.bridge, '');
    state.bridgeKey = lsGet(LS.bridgeKey, '');

    buildLayout();
    bind();
    setupVoice();
    log('ok', '폭스 컴퍼니 v3 · 7부서 오피스 시작 (' + API + ')');
    renderAll();
    loadRules();
    loadOffice(true);
    loadMorning(true);
    loadArtifacts();
    setInterval(function () {
      var t = kst();
      $('clock').textContent = t.hh + ':' + t.mi + ':' + t.ss;
    }, 1000);
    // 5분마다 실측 카드·요약 자동 갱신
    setInterval(function () { loadOffice(true); loadMorning(true); }, 300000);
    // 말풍선 타이머 정리
    setInterval(function () { if (state.bubble && Date.now() > state.bubbleUntil) state.bubble = null; }, 1500);
    rafId = requestAnimationFrame(loop);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
