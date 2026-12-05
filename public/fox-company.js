/* ══════════════════════════════════════════════════════════════════════════
 * 🦊 폭스 컴퍼니 v5 — 8부서 실전 자동화 오피스 (프론트)
 *   · 밝은 체커 타일 오픈 오피스: 라운지·키친·관리자 데스크·회의 10석·탁구대·리셉션
 *   · 부서별 오픈 좌석 + 여우 캐릭터(이름표·...·상태 캡슐) + 머리 위 말풍선 창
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
      role: '블로그 · 쇼츠 · 이모티콘 · AURA 작곡',
      links: [
        { label: '🎵 AURA(작곡)', url: 'https://hwen21c-tech.github.io/aura-studio-pro/' },
        { label: '🎨 이모티콘', url: 'https://hwen21c-tech.github.io/emoticon-studio-pro/' },
        { label: '🎬 쇼츠 편집기', url: 'https://hwen21c-tech.github.io/shorts-studio-pro/' },
        { label: '✍️ 콘텐츠 스튜디오', url: 'https://stock-dashboard-live-bice.vercel.app/content-v2.html' }
      ],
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
      role: '포켓몬 배틀 · 카드 · 언어/산수 · 영어 문법',
      link: { label: '📝 영어 문법 학습지', url: 'https://hwen21c-tech.github.io/grammar-worksheet/' },
      pal: { wall: '#262E48', wall2: '#1E2438', accent: '#F472B6', shirt: '#DB2777', hair: '#2A2333', screen: '#F9A8D4', rug: '#4A3E5E', floor: '#60442C' },
      chips: ['문법 학습지 진도·약점 점검해줘', '둘째(6살)용 새 산수 미니게임 기획', '첫째 언어 앱에 복습 모드 추가 스펙', '카드팩 뽑기 확률 개선안', '모바일 400px에서 깨지는 곳 점검 스펙'] },
    { key: 'system', name: '시스템·운영실', short: '운영', icon: '⚙️', staff: '운영 여우',
      role: '알람 · 브리핑 상태 · API 헬스',
      pal: { wall: '#242B33', wall2: '#1B2128', accent: '#94A3B8', shirt: '#475569', hair: '#1F2937', screen: '#38BDF8', rug: '#3B4654', floor: '#59412C' },
      chips: ['8부서 자동화 상태 점검', '오늘 발송 기록 확인', '최근 콘텐츠 발행 규칙 점검'] },
    { key: 'monetize', name: '수익화 PRO팀', short: '수익화', icon: '💰', staff: '수익화 여우',
      role: '블로그·쇼츠·쇼핑커넥트·제휴·체험단 수익화 전략',
      links: [
        { label: '✍️ 수익화 스튜디오', url: 'https://stock-dashboard-live-bice.vercel.app/content-v2.html' },
        { label: '🎵 AURA(작곡)', url: 'https://hwen21c-tech.github.io/aura-studio-pro/' },
        { label: '🎨 이모티콘', url: 'https://hwen21c-tech.github.io/emoticon-studio-pro/' },
        { label: '🎬 쇼츠 편집기', url: 'https://hwen21c-tech.github.io/shorts-studio-pro/' }
      ],
      pal: { wall: '#2A2438', wall2: '#211C2E', accent: '#F3C77B', shirt: '#8A6B2E', hair: '#2B2430', screen: '#FDE047', rug: '#4E4656', floor: '#63462B' },
      chips: ['이번 주 블로그·쇼츠 수익 루틴 짜줘', '쇼핑 커넥트로 수익 내는 글 구조 3가지', '체험단·제휴 수익 합산 점검', '쇼츠 수익화 체크리스트'] }
  ];
  var DEPT_BY = {};
  DEPTS.forEach(function (d) { DEPT_BY[d.key] = d; });

  var STATE_LABEL = { idle: '대기', work: '작업 중', appr: '승인 대기', bad: '오류', done: '완료' };
  var STUDIO_BLOG = 'https://stock-dashboard-live-bice.vercel.app/content-v2.html';
  /* 🎨 책상 실시간 상태 색 — my-virtual-office 감성 (2026-12-05)
     대기(회색) · 작업/검색 중(파랑 펄스) · 승인 대기(호박) · 오류(빨강) · 완료(초록) */
  var ST = {
    idle: { label: '대기', chip: '대기', color: '#94A3B8', glow: '#C9D4E3' },
    work: { label: '작업·검색 중', chip: '작업', color: '#3B82F6', glow: '#7CC0FF' },
    appr: { label: '승인 대기', chip: '승인', color: '#F59E0B', glow: '#FCD34D' },
    bad: { label: '오류', chip: '오류', color: '#EF4444', glow: '#FCA5A5' },
    done: { label: '완료', chip: '완료', color: '#22C55E', glow: '#86EFAC' }
  };
  function stOf(key) { return ST[state.status[key]] || ST.idle; }
  /* 상태별 모니터·테두리 밝기 — 작업은 파랑 펄스, 승인은 느린 호박 점멸, 오류는 빠른 빨강 점멸 */
  function stPulse(key) {
    var st = state.status[key];
    if (st === 'work') return .62 + .38 * Math.abs(Math.sin(glowPhase * 5.2));
    if (st === 'appr') return .68 + .32 * Math.abs(Math.sin(glowPhase * 2.2));
    if (st === 'bad') return .45 + .55 * Math.abs(Math.sin(glowPhase * 7));
    if (st === 'done') return .78 + .22 * Math.abs(Math.sin(glowPhase * 1.6));
    return 1;
  }
  /* 테스트·디버그용 — 화면 상태를 그대로 돌려준다(색·라벨 포함) */
  function statusSnapshot() {
    var o = {};
    DEPTS.forEach(function (d) {
      var st = state.status[d.key];
      o[d.key] = { state: st, label: (ST[st] || ST.idle).label, color: (ST[st] || ST.idle).color, chip: (ST[st] || ST.idle).chip };
    });
    return o;
  }
  var RUN_LABEL = {
    secretary: '🗓️ 일정 확인 중', economy: '📈 시장 읽는 중', content: '✍️ 원고 쓰는 중',
    review: '🛍️ 체험단 고르는 중', research: '🔍 웹 검색 중', game: '🎮 스펙 쓰는 중', system: '⚙️ 점검 중',
    monetize: '💰 수익 루틴 짜는 중'
  };

  var state = {
    sel: 'secretary', tab: 'ask', speed: 1, sound: false,
    status: {}, desks: {}, artifacts: [], morning: null, schedule: null, google: null, saju: null,
    rules: {}, bridge: '', bridgeKey: '', busy: {}, reports: {}, lastError: {}, mode: 'new',
    /* 🔁 직전 결과 — 새 지시가 도는 동안·실패했을 때 화면에 섞이지 않게 따로 보관한다(2026-12-04) */
    prevReport: {}, prevAt: {},
    startedAt: Date.now(), officeAt: '', hover: null, bubble: null, bubbleUntil: 0,
    lastTask: {}, lastResult: {}, lastTaskAt: {}, resultAt: {}, jobId: {}, resultJob: {}, jobSeq: 0,
    lastErrorAt: {}, connErr: {}, connOk: false, typed: false,
    boxFilter: 'all', boxQ: '', votes: {}, batch: null, routine: null, routineRun: null, handoff: null,
    rvAuto: false,
    /* 2단계(2026-12-05) — 🧠 기억 메모 · ⏳ 결재함 · 🔁 연쇄 루틴 */
    memo: {}, inbox: [], inboxN: null, inboxAt: '', modalKind: '', routines: [], routinePresets: [],
    lastArt: {},
    /* 🎯 2026-12-05 — 결과 목록에서 고른 항목(후속 지시는 이 항목만 대상) */
    selected: null, toolReady: null,
    /* 📒 2026-12-05 — 업무 매뉴얼(전사·부서) · 👍/🔁 결과 피드백 */
    manuals: null, manualScope: 'company', manualDept: '', mnEdit: null, mnResetArm: 0,
    likes: {}, sentManuals: {}, retryOpen: null, retryScope: 'dept'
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

  var LS = { theme: 'foxco3.theme', sound: 'foxco3.sound', speed: 'foxco3.speed', rules: 'foxco3.rules', bridge: 'foxco3.bridge', bridgeKey: 'foxco3.bridgeKey', manuals: 'foxco3.manuals', likes: 'foxco3.likes' };
  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  /* ────────────────────────── API ────────────────────────── */
  function post(body, ms) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, ms || 70000);
    if (state.bridge) body.googleBridgeUrl = state.bridge;
    if (state.bridgeKey) body.googleBridgeKey = state.bridgeKey;
    /* 📒 매뉴얼 — 부서 실행(write)에는 언제나 [전사 + 그 부서] 규칙을 함께 보낸다.
       서버는 이 목록을 프롬프트 '최우선 규칙'으로 주입한다. */
    if (body && body.action === 'write' && DEPT_BY[body.dept]) {
      try {
        body.manuals = mnPayload(body.dept);
        state.sentManuals[body.dept] = body.manuals;
        if (body.manuals.count) log('req', '📒 매뉴얼 ' + body.manuals.count + '건 함께 전달 (' + DEPT_BY[body.dept].short + ')');
      } catch (e) {}
    }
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
    var map = { missing_gemini_key: 'Gemini 키 없음', gemini_quota: 'Gemini 한도 소진', gemini_failed: 'Gemini 응답 실패', no_live_data: '실측 자료 없음', bad_json: '보고서 형식 깨짐', timeout: '시간 초과(응답 지연)', network: 'API 연결 실패', bad_response: '서버 응답 오류(504·연결 끊김)', server_error: '서버 오류', no_book_data: '도서 검색 결과 없음', no_news_data: '기사 검색 결과 없음', no_telegram_token: '텔레그램 토큰 없음', telegram_failed: '텔레그램 발송 실패', no_review_data: '체험단 자료 없음', no_datetime: '날짜·시간 못 읽음', no_title: '제목 못 읽음' };
    var base = map[r.error] || r.error || '알 수 없는 오류';
    var d = String(r.errorDetail || r.message || '').replace(/\s+/g, ' ').trim();
    return d ? base + ' — ' + (d.length > 110 ? d.slice(0, 108) + '…' : d) : base;
  }

  /* ── ⏳ 일정 등록 대기 산출물 — pendingPayload 가 있으면 [✅ 지금 대시보드·캘린더에 넣기] ── */
  function artApplied(a) { return !!(a && (a.appliedAt || a.status === 'applied')); }
  function artReady(a) { return !!(a && a.pendingPayload && !artApplied(a)); }
  function artPending(a) { return !!(a && (a.status === 'pending' || artReady(a))); }
  function pendingArts() { return (state.artifacts || []).filter(artPending); }
  function artBadge(a) {
    if (artApplied(a)) return { cls: 'ok', txt: '✅ 실제 저장 완료' };
    if (artReady(a)) return { cls: 'warn', txt: '⏳ 등록 대기' };
    if (a && a.status === 'pending') return { cls: 'warn', txt: '⏳ 결재 대기' };
    return { cls: 'ok', txt: '✅ 승인' };
  }
  function payloadLine(pl) {
    if (!pl) return '';
    if (pl.repeatWeekly) return '🔁 매주 ' + (WD_KO[pl.weekday] || '') + '요일 · 총 ' + (pl.count || (pl.dates || []).length) + '회 (' + (pl.dates && pl.dates[0] || '') + ' ~ ' + (pl.dates && pl.dates[pl.dates.length - 1] || '') + ')' + (pl.time ? ' · ' + pl.time + (pl.time2 ? '~' + pl.time2 : '') : '');
    return (pl.kind === 'todo' ? '📌 할 일 · ' : '🗓️ ') + (pl.date || '날짜 미정') + ' ' + (pl.time || '시간 미정') + (pl.time2 ? '~' + pl.time2 : '') + ' · ' + (pl.title || '');
  }
  function applyArtifact(a, btn, onDone) {
    if (!a || !a.id) return;
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 넣는 중…'; }
    log('req', '실제 등록 — ' + String(a.title || a.id).slice(0, 40));
    post({ action: 'apply_pending', id: a.id }, 90000).then(function (r) {
      if (r && r.ok) {
        toast(r.message || '업무 대시보드·캘린더에 넣었습니다.', '✅');
        log('ok', '실제 저장 완료 — ' + (r.inserted && r.inserted.message ? r.inserted.message : (r.message || a.id)) + (r.google && r.google.ok ? ' · 구글 캘린더 ' + r.google.added + '건' : ''));
        if (onDone) onDone(r);
        loadArtifacts(); loadMorning(true); refreshInbox(true);
        if (state.bubble) renderBubbleWin();
      } else {
        if (btn) { btn.disabled = false; btn.textContent = '✅ 지금 대시보드·캘린더에 넣기'; }
        toast(errText(r), '⚠️');
        log('err', '실제 등록 실패 — ' + errText(r));
      }
    });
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

  /* ═════════════════════════════════════════════════════════════════════
   * 2. 캔버스 — 오픈 오피스 (My Virtual Office 감성)
   *   · 밝은 체커 타일 바닥 + 파랑/주황/노랑 오픈 파티션
   *   · LOUNGE · 관리자 데스크 · KITCHEN · 회의 테이블(10석) · 탁구대 · 리셉션
   *   · 8부서 오픈 좌석 + 여우 캐릭터(이름표 · ... · 상태 캡슐) + HTML 말풍선 창
   * ══════════════════════════════════════════════════════════════════════ */
  var canvas = $('office'), ctx = canvas.getContext('2d');
  var cwrap = $('cwrap');
  var L = null;          // 레이아웃
  var CW = 0, CH = 0;
  var workers = {}, pups = [], glowPhase = 0, lastFrame = 0;
  var view = { z: 1, ox: 0, oy: 0 };     // 줌 배율 · 팬(가상 좌표)
  var TILE_PAT = null, tilePatKey = '';

  /* ── 부서별 옷·이름표 색 ── */
  var DS = {
    secretary: { tag: '#f59e0b', tagD: '#b45309', shirt: '#efa63f', hair: '#4a3524', shoe: '#7c4a1e' },
    economy: { tag: '#16a34a', tagD: '#15803d', shirt: '#33a86c', hair: '#3a2c22', shoe: '#1f5140' },
    content: { tag: '#8b5cf6', tagD: '#6d28d9', shirt: '#8b5cf6', hair: '#3a2b3e', shoe: '#4c1d95' },
    research: { tag: '#0ea5e9', tagD: '#0369a1', shirt: '#2a9fd6', hair: '#2c2f36', shoe: '#155e75' },
    review: { tag: '#f97316', tagD: '#c2410c', shirt: '#ef7d3a', hair: '#44291c', shoe: '#7c2d12' },
    game: { tag: '#ec4899', tagD: '#be185d', shirt: '#e0559c', hair: '#33263a', shoe: '#831843' },
    system: { tag: '#64748b', tagD: '#475569', shirt: '#6b7c93', hair: '#2b3340', shoe: '#334155' },
    monetize: { tag: '#b98527', tagD: '#8c6116', shirt: '#c79a3e', hair: '#2f2838', shoe: '#7c5410' }
  };

  /* ── 낮 오피스 팔레트 ── */
  function P() {
    return {
      out1: '#eef2f7', out2: '#dbe3ec',
      wall: '#cbd2db', wallTop: '#dde3ea', wallDark: '#aab3be',
      base: '#9aa5b1',
      tileA: '#eceef2', tileB: '#dde1e7', grout: '#c9cfd7',
      deskTop: '#d3a373', desk: '#b07a4a', deskDark: '#8b5a30', deskEdge: '#6b4522',
      wood: '#a9784a', woodLt: '#c69a68', woodDk: '#7d5430',
      ink: '#20242b', muted: '#6b7280', line: 'rgba(15,23,42,.16)',
      blue: '#2563eb', blueLt: '#60a5fa', blueDk: '#1d4ed8',
      orange: '#ea580c', orangeLt: '#fb923c', orangeDk: '#c2410c',
      yellow: '#eab308', yellowLt: '#fde047', yellowDk: '#a16207',
      green: '#22c55e', glass: '#bfe6f7', glassD: '#8fd0ee',
      plant: '#2f8a55', plant2: '#43a86a', pot: '#b0703e',
      black: '#2b3038', blackLt: '#3d444f',
      white: '#ffffff', paper: '#fffdf7', cream: '#f6efe2'
    };
  }
  var FUR = '#FF7A3C', FUR2 = '#FF9C63', CREAM = '#FFE8CF';

  /* ────────────────────────── 레이아웃 ────────────────────────── */
  function zoneSet(compact) {
    if (!compact) {
      var W = 1200, Ht = 1012;
      return {
        W: W, H: Ht, compact: false,
        build: { x: 10, y: 10, w: W - 20, h: Ht - 20 },
        wall: { x: 10, y: 10, w: W - 20, h: 46 },
        lounge: { x: 22, y: 56, w: 310, h: 144, label: 'LOUNGE' },
        manager: { x: 340, y: 56, w: 520, h: 144 },
        kitchen: { x: 868, y: 56, w: 310, h: 144, label: 'KITCHEN' },
        hall: { x: 340, y: 210, w: 520, h: 736 },
        conf: { x: 398, y: 288, w: 404, h: 66 },
        ping: { x: 452, y: 446, w: 296, h: 74 },
        reception: { x: 518, y: 846, w: 164, h: 54 },
        hotL: { x: 40, y: 716, w: 286, h: 200 },
        hotR: { x: 874, y: 716, w: 286, h: 200 },
        lobby: { x: 22, y: 936, w: 1156, h: 64 },
        desks: [
          { key: 'secretary', cx: 100, deskY: 306 },
          { key: 'economy', cx: 248, deskY: 306 },
          { key: 'content', cx: 100, deskY: 480 },
          { key: 'research', cx: 248, deskY: 480 },
          { key: 'review', cx: 944, deskY: 306 },
          { key: 'game', cx: 1092, deskY: 306 },
          { key: 'system', cx: 944, deskY: 480 },
          { key: 'monetize', cx: 1092, deskY: 480 }
        ]
      };
    }
    var W2 = 780, H2 = 1250;
    return {
      W: W2, H: H2, compact: true,
      build: { x: 8, y: 8, w: W2 - 16, h: H2 - 16 },
      wall: { x: 8, y: 8, w: W2 - 16, h: 40 },
      lounge: { x: 18, y: 48, w: 360, h: 140, label: 'LOUNGE' },
      manager: { x: 18, y: 194, w: 744, h: 118 },
      kitchen: { x: 402, y: 48, w: 360, h: 140, label: 'KITCHEN' },
      hall: { x: 18, y: 690, w: 744, h: 552 },
      conf: { x: 214, y: 764, w: 352, h: 60 },
      ping: { x: 240, y: 900, w: 300, h: 66 },
      reception: { x: 296, y: 1102, w: 190, h: 46 },
      hotL: { x: 18, y: 984, w: 360, h: 170 },
      hotR: { x: 402, y: 984, w: 360, h: 170 },
      lobby: { x: 18, y: 1166, w: 744, h: 58 },
      desks: [
        { key: 'secretary', cx: 112, deskY: 408 },
        { key: 'economy', cx: 292, deskY: 408 },
        { key: 'content', cx: 112, deskY: 574 },
        { key: 'research', cx: 292, deskY: 574 },
        { key: 'review', cx: 490, deskY: 408 },
        { key: 'game', cx: 668, deskY: 408 },
        { key: 'system', cx: 490, deskY: 574 },
        { key: 'monetize', cx: 668, deskY: 574 }
      ]
    };
  }

  function buildLayout() {
    var compact = window.innerWidth < 900 || cwrap.clientWidth < 700;
    L = zoneSet(compact);
    CW = L.W; CH = L.H;
    L.byKey = {};
    L.rooms = {};

    /* 파티션 — 왼쪽 파랑 · 가운데 노랑 · 오른쪽 주황 (홀 쪽으로 열린 C자) */
    if (!compact) {
      L.parts = [
        { x: 22, y: 202, w: 310, h: 11, c: 'blue' },
        { x: 22, y: 202, w: 11, h: 442, c: 'blue' },
        { x: 22, y: 633, w: 310, h: 11, c: 'blue' },
        { x: 340, y: 202, w: 520, h: 11, c: 'yellow' },
        { x: 868, y: 202, w: 310, h: 11, c: 'orange' },
        { x: 1167, y: 202, w: 11, h: 442, c: 'orange' },
        { x: 868, y: 633, w: 310, h: 11, c: 'orange' }
      ];
      L.decor = [
        { t: 'vend', x: 36, y: 558, w: 30, h: 52 },
        { t: 'cab', x: 142, y: 566, w: 60, h: 26 },
        { t: 'plant', x: 96, y: 598, s: 1 },
        { t: 'plant', x: 298, y: 556, s: 1 },
        { t: 'printer', x: 902, y: 566, w: 36, h: 28 },
        { t: 'cab', x: 1052, y: 596, w: 54, h: 24 },
        { t: 'plant', x: 996, y: 598, s: 1 },
        { t: 'plant', x: 352, y: 368, s: 1.2 },
        { t: 'plant', x: 826, y: 368, s: 1.2 },
        { t: 'rug', x: 452, y: 540, w: 300, h: 132 },
        { t: 'chair', x: 468, y: 560, c: '#3f7fbf' },
        { t: 'chair', x: 680, y: 560, c: '#e07a3a' },
        { t: 'ctable', x: 560, y: 592, w: 58, h: 30 },
        { t: 'plant', x: 742, y: 548, s: 1.2 },
        { t: 'plant', x: 598, y: 690, s: 1.3 },
        { t: 'lamp', x: 650, y: 702 },
        { t: 'cooler', x: 826, y: 556 },
        { t: 'lamp', x: 358, y: 604 },
        { t: 'chair', x: 432, y: 742, c: '#3f7fbf' },
        { t: 'chair', x: 700, y: 742, c: '#e07a3a' },
        { t: 'plant', x: 470, y: 772, s: 1.1 },
        { t: 'plant', x: 726, y: 772, s: 1.1 },
        { t: 'plant', x: 36, y: 660, s: 1.1 },
        { t: 'plant', x: 1136, y: 660, s: 1.1 },
        { t: 'plant', x: 40, y: 902, s: 1 },
        { t: 'plant', x: 1132, y: 902, s: 1 },
        { t: 'bench', x: 104, y: 946, w: 104 },
        { t: 'bench', x: 992, y: 946, w: 104 },
        { t: 'boxes', x: 60, y: 916 },
        { t: 'boxes', x: 1128, y: 916 }
      ];
    } else {
      L.parts = [
        { x: 18, y: 320, w: 360, h: 10, c: 'blue' },
        { x: 18, y: 320, w: 10, h: 400, c: 'blue' },
        { x: 18, y: 710, w: 360, h: 10, c: 'blue' },
        { x: 18, y: 312, w: 744, h: 8, c: 'yellow' },
        { x: 402, y: 320, w: 360, h: 10, c: 'orange' },
        { x: 752, y: 320, w: 10, h: 400, c: 'orange' },
        { x: 402, y: 710, w: 360, h: 10, c: 'orange' }
      ];
      L.decor = [
        { t: 'vend', x: 30, y: 632, w: 26, h: 44 },
        { t: 'cab', x: 150, y: 640, w: 50, h: 22 },
        { t: 'plant', x: 90, y: 668, s: .9 },
        { t: 'plant', x: 340, y: 636, s: .9 },
        { t: 'printer', x: 424, y: 636, w: 30, h: 22 },
        { t: 'plant', x: 660, y: 676, s: .9 },
        { t: 'plant', x: 40, y: 894, s: 1 },
        { t: 'plant', x: 716, y: 894, s: 1 },
        { t: 'chair', x: 40, y: 890, c: '#3f7fbf' },
        { t: 'chair', x: 680, y: 890, c: '#e07a3a' },
        { t: 'plant', x: 380, y: 1030, s: 1.1 },
        { t: 'plant', x: 706, y: 1040, s: 1.1 },
        { t: 'bench', x: 40, y: 1178, w: 100 },
        { t: 'bench', x: 634, y: 1178, w: 100 }
      ];
    }

    /* 좌석·책상 */
    var dw = compact ? 122 : 128;
    L.desks.forEach(function (s) {
      var d = DEPT_BY[s.key];
      var seat = {
        key: s.key, cx: s.cx, deskY: s.deskY, dw: dw, dh: compact ? 38 : 46,
        worker: { x: s.cx, y: s.deskY + (compact ? 6 : 8) }
      };
      seat.desk = { x: s.cx - dw / 2, y: s.deskY, w: dw, h: seat.dh };
      L.byKey[s.key] = seat;
      L.rooms[s.key] = { x: s.cx - (compact ? 66 : 72), y: s.deskY - (compact ? 56 : 62), w: compact ? 132 : 144, h: compact ? 112 : 124 };
    });
    L.rooms.meeting = { x: L.conf.x - 20, y: L.conf.y - 26, w: L.conf.w + 40, h: L.conf.h + 56 };
    L.rooms.reception = { x: L.reception.x - 10, y: L.reception.y - 34, w: L.reception.w + 20, h: L.reception.h + 46 };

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
    L.cssScale = cssW / L.W;
    L.cssW = cssW; L.cssH = cssH;
    clampView();
    if (state.bubble) positionBubbleWin();
  }

  function resetWorkers() {
    workers = {};
    DEPTS.forEach(function (d, i) {
      var seat = L.byKey[d.key];
      workers[d.key] = { phase: i * 1.3, blink: (i * 2.1) % 5, bob: 0 };
    });
    pups = [
      { x: L.reception.x - 60, t: 0, dir: 1, speed: 20, size: 1, axis: 'x' },
      { x: L.reception.x + L.reception.w + 40, t: 0, dir: -1, speed: 15, size: .85, axis: 'x' }
    ];
  }

  /* ────────────────────────── 픽셀 헬퍼 ────────────────────────── */
  function R(x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); }
  function RB(x, y, w, h, c, line, lw) {
    R(x, y, w, h, c);
    ctx.strokeStyle = line; ctx.lineWidth = lw || 1;
    ctx.strokeRect(Math.round(x) + .5, Math.round(y) + .5, Math.round(w) - 1, Math.round(h) - 1);
  }
  function RR(x, y, w, h, r, fill, stroke, lw) {
    var rad = Math.min(r, Math.abs(h) / 2, Math.abs(w) / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); }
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
  function shade(hex, amt) {
    var c = String(hex).replace('#', '');
    if (c.length === 3) c = c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
    var n = parseInt(c, 16);
    var r = clamp(((n >> 16) & 255) + amt, 0, 255);
    var g = clamp(((n >> 8) & 255) + amt, 0, 255);
    var b = clamp((n & 255) + amt, 0, 255);
    return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }

  /* ────────────────────────── 바닥 ────────────────────────── */
  function tilePattern() {
    var key = 'a';
    if (TILE_PAT && tilePatKey === key) return TILE_PAT;
    var t = 40, c = document.createElement('canvas');
    c.width = t * 2; c.height = t * 2;
    var g = c.getContext('2d');
    for (var i = 0; i < 2; i++) {
      for (var j = 0; j < 2; j++) {
        g.fillStyle = ((i + j) % 2 === 0) ? '#f0f2f5' : '#d9dde3';
        g.fillRect(i * t, j * t, t, t);
        g.fillStyle = 'rgba(255,255,255,.5)';
        g.fillRect(i * t, j * t, t, 1); g.fillRect(i * t, j * t, 1, t);
        g.fillStyle = '#c9cfd7';
        g.fillRect(i * t, j * t + t - 1, t, 1); g.fillRect(i * t + t - 1, j * t, 1, t);
      }
    }
    TILE_PAT = ctx.createPattern(c, 'repeat');
    tilePatKey = key;
    return TILE_PAT;
  }

  function drawFloor(p) {
    var b = L.build;
    // 건물 밖
    var og = ctx.createLinearGradient(0, 0, 0, CH);
    og.addColorStop(0, p.out1); og.addColorStop(1, p.out2);
    ctx.fillStyle = og; ctx.fillRect(0, 0, CW, CH);
    // 건물 그림자 + 벽
    R(b.x + 3, b.y + 4, b.w, b.h, 'rgba(90,105,125,.22)');
    R(b.x, b.y, b.w, b.h, p.wallTop);
    // 체커 타일
    var fy = b.y + L.wall.h;
    var pat = tilePattern();
    if (pat) { ctx.fillStyle = pat; ctx.fillRect(b.x + 2, fy, b.w - 4, b.y + b.h - fy - 2); }
    // 창문 빛이 바닥에 떨어지는 웅덩이
    var wins = L.compact ? [[30, 84], [560, 84]] : [[46, 96], [886, 74]];
    wins.forEach(function (wn) {
      ctx.globalAlpha = .18;
      ctx.fillStyle = '#fffbe8';
      ctx.beginPath();
      ctx.moveTo(wn[0], fy);
      ctx.lineTo(wn[0] + wn[1], fy);
      ctx.lineTo(wn[0] + wn[1] + 20, fy + 74);
      ctx.lineTo(wn[0] - 14, fy + 74);
      ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1;
    });
    // 바닥 가장자리 그늘
    R(b.x + 2, fy, b.w - 4, 3, 'rgba(120,135,155,.22)');
    R(b.x + 2, b.y + b.h - 4, b.w - 4, 2, 'rgba(120,135,155,.18)');
    R(b.x + 2, fy, 2, b.h - (fy - b.y) - 2, 'rgba(120,135,155,.16)');
    R(b.x + b.w - 4, fy, 2, b.h - (fy - b.y) - 2, 'rgba(120,135,155,.16)');
  }

  /* ────────────────────────── 상단 벽 ────────────────────────── */
  function drawWindow(x, y, w, h) {
    R(x - 3, y - 3, w + 6, h + 6, '#f4f7fa');
    var g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, '#bfe6f7'); g.addColorStop(1, '#e8f7fe');
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    // 구름
    R(x + 6, y + 6, 14, 3, 'rgba(255,255,255,.9)');
    R(x + 9, y + 3, 8, 4, 'rgba(255,255,255,.9)');
    R(x + w - 22, y + h - 10, 12, 3, 'rgba(255,255,255,.75)');
    // 창틀
    R(x + w / 2 - 1, y, 2, h, '#f4f7fa');
    R(x, y + h / 2 - 1, w, 2, '#f4f7fa');
    ctx.strokeStyle = '#c3ccd6'; ctx.lineWidth = 1;
    ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
    R(x - 5, y + h + 2, w + 10, 3, '#e6ebf1');
  }

  function drawTopWall(p) {
    var w = L.wall;
    R(w.x, w.y, w.w, w.h, p.wall);
    R(w.x, w.y, w.w, 4, p.wallTop);
    R(w.x, w.y + w.h - 5, w.w, 5, p.wallDark);
    // 벽 패널 이음선
    for (var x = w.x + 90; x < w.x + w.w; x += 120) R(x, w.y + 6, 1, w.h - 12, 'rgba(150,162,178,.35)');
    // 창문
    if (!L.compact) {
      drawWindow(46, 18, 96, 26);
      drawWindow(886, 18, 74, 26);
      drawWindow(1064, 18, 92, 26);
    } else {
      drawWindow(30, 14, 84, 22);
      drawWindow(560, 14, 84, 22);
      drawWindow(676, 14, 70, 22);
    }
    // 벽시계
    var cx = L.compact ? 392 : 600, cy = L.compact ? 27 : 32;
    RR(cx - 12, cy - 12, 24, 24, 12, '#f8fafc', '#9aa5b1', 2);
    var tt = kst();
    var hh = (Number(tt.hh) % 12) + Number(tt.mi) / 60;
    var ang = (hh / 12) * Math.PI * 2 - Math.PI / 2;
    ctx.strokeStyle = '#334155'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(ang) * 6, cy + Math.sin(ang) * 6); ctx.stroke();
    var ang2 = (Number(tt.mi) / 60) * Math.PI * 2 - Math.PI / 2;
    ctx.beginPath(); ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(ang2) * 9, cy + Math.sin(ang2) * 9); ctx.stroke();
    R(cx - 1, cy - 1, 2, 2, '#0f172a');
    // 화이트보드 + 파일 캐비닛
    var wb = L.compact ? { x: 430, y: 14, w: 96, h: 22 } : { x: 690, y: 16, w: 110, h: 24 };
    R(wb.x, wb.y, wb.w, wb.h, '#f8fafc');
    ctx.strokeStyle = '#aab3be'; ctx.lineWidth = 1;
    ctx.strokeRect(wb.x + .5, wb.y + .5, wb.w - 1, wb.h - 1);
    R(wb.x + 5, wb.y + 6, 34, 2, '#93a3b5');
    R(wb.x + 5, wb.y + 11, 52, 2, '#b8c2cd');
    R(wb.x + 5, wb.y + 16, 24, 2, '#93a3b5');
    R(wb.x + 62, wb.y + 7, 12, 10, 'rgba(249,115,22,.55)');
  }

  /* ────────────────────────── 라운지 ────────────────────────── */
  function drawSofa(p, x, y, w, c) {
    w = w || 62;
    R(x, y + 5, w, 18, c || '#2f353d');
    R(x, y, w, 8, c ? shade(c, 18) : '#3d444f');
    R(x, y + 20, w, 5, c ? shade(c, -16) : '#22272e');
    for (var i = 0; i < 2; i++) R(x + 4 + i * (w / 2 - 2), y + 7, w / 2 - 8, 9, 'rgba(255,255,255,.10)');
    R(x - 3, y + 2, 4, 20, c ? shade(c, -8) : '#272c33');
    R(x + w - 1, y + 2, 4, 20, c ? shade(c, -8) : '#272c33');
    R(x + 5, y + 25, 3, 4, '#1b1f25'); R(x + w - 8, y + 25, 3, 4, '#1b1f25');
  }
  function drawPlant(p, x, y, s) {
    s = s || 1;
    var w = 14 * s, h = 11 * s;
    R(x + 1, y + 13 * s, w, h, p.pot);
    R(x + 1, y + 13 * s, w, 3 * s, shade(p.pot, 22));
    R(x + 4 * s, y + 2 * s, 5 * s, 12 * s, p.plant);
    R(x - 1 * s, y + 7 * s, 7 * s, 5 * s, p.plant2);
    R(x + 9 * s, y + 5 * s, 8 * s, 6 * s, p.plant2);
    R(x + 3 * s, y - 2 * s, 4 * s, 5 * s, p.plant);
    R(x + 9 * s, y - 3 * s, 4 * s, 5 * s, p.plant);
  }
  function drawBookshelf(p, x, y, w, h) {
    R(x, y, w, h, p.wood);
    R(x + 1, y + 1, w - 2, h - 2, p.woodDk);
    var rows = Math.max(2, Math.floor((h - 6) / 14));
    var cols = ['#d9534f', '#4f86c6', '#e0b93c', '#5aa97a', '#a97cbc', '#d9825a'];
    for (var r = 0; r < rows; r++) {
      var by = y + 4 + r * 14;
      R(x + 2, by + 10, w - 4, 2, '#5c3d21');
      for (var b = 0; b < Math.max(3, Math.floor((w - 6) / 6)); b++) {
        var bh = 5 + ((b + r) % 2);
        R(x + 3 + b * 6, by + 10 - bh, 4, bh, cols[(b + r * 2) % cols.length]);
      }
    }
  }

  function drawLounge(p) {
    var z = L.lounge;
    T('LOUNGE', z.x + 8, z.y + 12, L.compact ? 15 : 17, '#38bdf8', 'left', true);
    var sw = L.compact ? 96 : 118;
    // 러그
    RR(z.x + 46, z.y + 52, L.compact ? 220 : 250, 76, 8, '#dbe6f2', 'rgba(148,163,184,.45)', 1);
    RR(z.x + 52, z.y + 58, L.compact ? 208 : 238, 64, 6, 'rgba(255,255,255,.55)');
    drawBookshelf(p, z.x + 10, z.y + 24, L.compact ? 30 : 36, L.compact ? 56 : 68);
    // 소파(검정)
    drawSofa(p, z.x + 52, z.y + 62, sw, '#2b3038');
    // 커피 테이블
    R(z.x + 60 + sw * .5 - 26, z.y + 104, 52, 14, p.woodLt);
    R(z.x + 60 + sw * .5 - 24, z.y + 104, 48, 3, shade(p.woodLt, 20));
    R(z.x + 60 + sw * .5 - 18, z.y + 100, 8, 4, '#f8fafc');
    R(z.x + 60 + sw * .5 - 4, z.y + 100, 6, 4, '#e2e8f0');
    // 암체어
    drawArmchair(p, z.x + 52 + sw + 18, z.y + 60, '#3f7fbf');
    // 화분·조명
    drawPlant(p, z.x + z.w - 30, z.y + 60, 1.15);
    drawLamp(p, z.x + z.w - 62, z.y + 112);
    drawPlant(p, z.x + 60, z.y + 128, .85);
  }

  function drawKitchen(p) {
    var z = L.kitchen;
    T('KITCHEN', z.x + z.w - 8, z.y + 12, L.compact ? 15 : 17, '#ef4444', 'right', true);
    var cw = L.compact ? 150 : 176;
    var cy = z.y + 44, cx = z.x + 16;
    // 카운터
    R(cx, cy, cw, 32, '#e8edf3');
    R(cx, cy, cw, 4, '#ffffff');
    R(cx, cy + 32, cw, 9, '#b6c2d0');
    R(cx, cy + 39, cw, 2, '#8b98a8');
    R(cx, cy + 12, cw, 1, '#d3dbe4');
    ctx.strokeStyle = 'rgba(120,135,155,.4)'; ctx.lineWidth = 1;
    ctx.strokeRect(cx + .5, cy + .5, cw - 1, 40);
    // 커피머신
    R(cx + 8, cy - 16, 28, 16, '#334155');
    R(cx + 11, cy - 12, 22, 7, '#64748b');
    R(cx + 15, cy - 3, 6, 4, '#b45309');
    R(cx + 24, cy - 4, 8, 2, '#94a3b8');
    // 전자레인지
    R(cx + 48, cy - 12, 32, 12, '#e2e8f0');
    R(cx + 51, cy - 9, 20, 7, '#94a3b8');
    R(cx + 74, cy - 9, 3, 7, '#475569');
    // 컵·접시
    for (var i = 0; i < 4; i++) R(cx + 92 + i * 9, cy - 7, 6, 7, ['#f8fafc', '#fde68a', '#bfdbfe', '#fecaca'][i]);
    R(cx + 140, cy - 5, 16, 5, '#f8fafc');
    // 싱크
    R(cx + cw - 38, cy + 6, 30, 22, '#e2e8f0');
    R(cx + cw - 34, cy + 9, 22, 16, '#cbd5e1');
    R(cx + cw - 26, cy + 2, 3, 8, '#94a3b8');
    // 식탁 + 의자
    var tx = z.x + (L.compact ? 200 : 222), ty = z.y + 104;
    R(tx, ty, 60, 26, p.woodLt);
    R(tx, ty, 60, 3, shade(p.woodLt, 22));
    R(tx + 4, ty + 26, 5, 6, p.woodDk);
    R(tx + 51, ty + 26, 5, 6, p.woodDk);
    [[tx + 8, ty - 14], [tx + 36, ty - 14], [tx + 8, ty + 32], [tx + 36, ty + 32]].forEach(function (c) {
      R(c[0], c[1], 16, 12, '#4b5c72');
      R(c[0], c[1], 16, 3, '#64748b');
    });
    // 스낵 자판기
    drawVending(p, z.x + z.w - (L.compact ? 44 : 50), z.y + 30, L.compact ? 32 : 38, L.compact ? 62 : 74);
    // 정수기
    drawCooler(p, z.x + z.w - (L.compact ? 76 : 84), z.y + 56);
    R(cx, cy + 41, cw, 3, 'rgba(120,135,155,.18)');
  }

  /* ────────────────────────── 관리자 데스크 ────────────────────────── */
  function drawManagerDesk(p) {
    var z = L.manager;
    var cx = z.x + z.w / 2;
    var dw = L.compact ? 210 : 250, dh = L.compact ? 42 : 48;
    var dx = cx - dw / 2, dy = z.y + (L.compact ? 22 : 34);
    // 의자(뒤)
    RR(cx - 14, dy - 22, 28, 24, 5, '#334155');
    RR(cx - 11, dy - 19, 22, 18, 5, '#475569');
    // 데스크
    R(dx + 4, dy + dh, dw, 4, 'rgba(90,105,125,.25)');
    R(dx, dy, dw, dh, p.deskTop);
    R(dx, dy, dw, 4, shade(p.deskTop, 18));
    R(dx, dy + dh - 12, dw, 12, p.desk);
    R(dx + 3, dy + dh - 10, dw / 2 - 8, 7, 'rgba(0,0,0,.10)');
    R(dx + dw / 2 + 5, dy + dh - 10, dw / 2 - 8, 7, 'rgba(0,0,0,.10)');
    R(dx + 4, dy + dh + 2, 5, 8, p.deskDark);
    R(dx + dw - 9, dy + dh + 2, 5, 8, p.deskDark);
    // 듀얼 모니터(데스크 위)
    var mw = L.compact ? 34 : 42, mh = L.compact ? 20 : 24;
    [cx - mw - 6, cx + 6].forEach(function (mx) {
      var my = dy + 5;
      R(mx - 2, my - 2, mw + 4, mh + 4, '#1f2937');
      R(mx, my, mw, mh, '#e6edf6');
      R(mx + 2, my + 2, mw - 4, mh - 7, '#bfe3fb');
      R(mx + 2, my + 2, mw - 4, 3, 'rgba(255,255,255,.6)');
      R(mx + 3, my + 7, mw - 14, 2, 'rgba(37,99,235,.35)');
      R(mx + 3, my + 11, mw - 20, 2, 'rgba(37,99,235,.25)');
    });
    R(cx - 46, dy + dh - 7, 42, 5, '#eef2f7');
    R(cx + 26, dy + dh - 8, 7, 6, '#f8fafc');
    R(cx + 36, dy + dh - 9, 13, 10, '#fffdf7');
    R(dx + 6, dy + dh - 8, 26, 8, '#e2e8f0');
    T('관리자', dx + 19, dy + dh - 4, 6.5, '#334155', 'center');
  }

  /* ────────────────────────── 파티션 ────────────────────────── */
  var PART_COLORS = {
    blue: { c: '#2563eb', t: '#60a5fa', d: '#1d4ed8' },
    orange: { c: '#ea580c', t: '#fb923c', d: '#c2410c' },
    yellow: { c: '#eab308', t: '#fde047', d: '#a16207' }
  };
  function drawPartition(pt) {
    var k = PART_COLORS[pt.c] || PART_COLORS.blue;
    R(pt.x, pt.y, pt.w, pt.h, k.c);
    if (pt.w >= pt.h) {
      R(pt.x, pt.y, pt.w, 4, k.t);
      R(pt.x, pt.y + pt.h - 4, pt.w, 4, k.d);
    } else {
      R(pt.x, pt.y, 4, pt.h, k.t);
      R(pt.x + pt.w - 3, pt.y, 3, pt.h, k.d);
    }
    ctx.strokeStyle = 'rgba(15,23,42,.22)'; ctx.lineWidth = 1;
    ctx.strokeRect(pt.x + .5, pt.y + .5, pt.w - 1, pt.h - 1);
  }

  /* 파티션에 붙은 벽면 소품 — 화이트보드·서류·포스터 */
  function drawBoardSmall(x, y, w, h) {
    R(x + 1, y + 2, w, h, 'rgba(90,105,125,.14)');
    R(x, y, w, h, '#f8fafc');
    ctx.strokeStyle = '#aab3be'; ctx.lineWidth = 1;
    ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
    R(x + 3, y + 4, w * .45, 2, '#93a3b5');
    R(x + 3, y + 8, w * .68, 2, '#c3cdd8');
    R(x + 3, y + 12, w * .3, 2, '#93a3b5');
    R(x + w - 10, y + h - 9, 5, 5, 'rgba(249,115,22,.5)');
  }
  function drawFileShelf(p, x, y, w, h) {
    R(x, y, w, h, p.wood);
    R(x + 1, y + 1, w - 2, h - 2, p.woodDk);
    var cols = ['#e2e8f0', '#fca5a5', '#93c5fd', '#fcd34d', '#a7f3d0'];
    for (var r = 0; r < 2; r++) {
      var by = y + 2 + r * (h / 2);
      R(x + 2, by + h / 2 - 3, w - 4, 2, '#5c3d21');
      for (var b = 0; b < Math.floor((w - 4) / 5); b++) R(x + 3 + b * 5, by + 3, 4, h / 2 - 7, cols[(b + r) % 5]);
    }
  }
  function drawPoster(p, x, y, w, h, c) {
    R(x + 1, y + 2, w, h, 'rgba(90,105,125,.14)');
    R(x, y, w, h, '#9aa5b1');
    R(x + 2, y + 2, w - 4, h - 4, c || '#e0f2fe');
    ctx.globalAlpha = .7;
    R(x + 4, y + h * .55, w - 10, 3, 'rgba(37,99,235,.5)');
    R(x + 4, y + h * .7, w - 14, 2, 'rgba(37,99,235,.35)');
    ctx.globalAlpha = 1;
    R(x + 4, y + 4, 5, 5, '#f97316');
  }
  function drawBlockProps(p) {
    if (!L.compact) {
      drawBoardSmall(58, 214, 60, 28);
      drawFileShelf(p, 196, 216, 46, 26);
      drawPoster(p, 292, 214, 28, 30, '#dbeafe');
      drawBoardSmall(896, 214, 60, 28);
      drawFileShelf(p, 1006, 216, 46, 26);
      drawPoster(p, 1104, 214, 28, 30, '#ffedd5');
    } else {
      drawBoardSmall(40, 330, 58, 20);
      drawPoster(p, 316, 330, 24, 22, '#dbeafe');
      drawBoardSmall(424, 330, 58, 20);
      drawPoster(p, 700, 330, 24, 22, '#ffedd5');
    }
  }

  /* ────────────────────────── 상태 캡슐·이름표 ────────────────────────── */
  function statusInfo(key) {
    var st = state.status[key];
    if (st === 'bad') return { text: '⚠️ 오류', dot: ST.bad.color, color: ST.bad.color };
    if (st === 'done') return { text: '✅ 완료', dot: ST.done.color, color: ST.done.color };
    if (st === 'work') {
      var t = RUN_LABEL[key] || '작업·검색 중';
      return { text: t, dot: ST.work.color, color: ST.work.color };
    }
    if (st === 'appr') return { text: '⏳ 승인 대기', dot: ST.appr.color, color: ST.appr.color };
    var desk = state.desks[key];
    if (desk && desk.badge) return { text: desk.badge, dot: ST.idle.color, color: ST.idle.color };
    return { text: '일정 없음 · 대기', dot: ST.idle.color, color: ST.idle.color };
  }

  function drawNameTag(key, cx, y) {
    var d = DEPT_BY[key], s = DS[key] || DS.system;
    var label = d.short;
    var tw = measure(label, 10, true) + 16;
    var x = clamp(cx - tw / 2, L.byKey[key].cx - 78, L.byKey[key].cx + 78 - tw);
    RR(x, y, tw, 15, 4, s.tag, s.tagD, 1);
    R(x + 3, y + 1, tw - 6, 1, 'rgba(255,255,255,.45)');
    T(label, x + tw / 2, y + 8, 10, '#ffffff', 'center', true);
    // 꼬리
    ctx.fillStyle = s.tag;
    ctx.beginPath(); ctx.moveTo(cx - 3, y + 15); ctx.lineTo(cx + 3, y + 15); ctx.lineTo(cx, y + 19); ctx.closePath(); ctx.fill();
  }

  function drawDots(cx, y, c) {
    var n = 3;
    for (var i = 0; i < n; i++) {
      var a = .35 + .65 * Math.abs(Math.sin(glowPhase * 2.4 - i * .7));
      ctx.globalAlpha = a;
      R(cx - 6 + i * 5, y, 3, 3, c || '#64748b');
    }
    ctx.globalAlpha = 1;
  }

  function drawStatusCapsule(key, cx, y) {
    var info = statusInfo(key);
    var txt = String(info.text || '대기');
    if (Array.from(txt).length > 16) txt = Array.from(txt).slice(0, 15).join('') + '…';
    var tw = measure(txt, 8.5, true);
    var w = Math.max(58, tw + 22);
    var maxW = 150;
    if (w > maxW) w = maxW;
    var x = cx - w / 2;
    RR(x, y, w, 15, 7.5, 'rgba(30,38,52,.92)', info.color, 1.4);
    ctx.globalAlpha = stPulse(key);
    R(x + 7, y + 6, 4, 4, info.dot);
    ctx.globalAlpha = 1;
    T(txt, x + 14, y + 8, 8.5, '#f1f5f9', 'left', true);
  }

  /* ────────────────────────── 직원(여우) ────────────────────────── */
  function drawWorker(key, cx, base, st) {
    var s = DS[key] || DS.system;
    var typing = st === 'work';
    var arm = typing ? Math.round(Math.sin(glowPhase * 9) * 2) : 0;
    var bob = typing && Math.sin(glowPhase * 5) > .55 ? -1 : 0;
    var x = Math.round(cx);
    // 몸통
    R(x - 8, base - 16 + bob, 16, 16, s.shirt);
    R(x - 8, base - 16 + bob, 16, 3, 'rgba(255,255,255,.28)');
    R(x - 8, base - 16 + bob, 3, 16, 'rgba(0,0,0,.12)');
    R(x - 2, base - 16 + bob, 4, 16, shade(s.shirt, -22));
    // 팔
    R(x - 11, base - 12 + arm + bob, 4, 10, s.shirt);
    R(x + 7, base - 12 - arm + bob, 4, 10, s.shirt);
    R(x - 12, base - 3 + arm + bob, 5, 3, '#F3D3B0');
    R(x + 7, base - 3 - arm + bob, 5, 3, '#F3D3B0');
    // 목
    R(x - 3, base - 19 + bob, 6, 4, '#E8C49E');
    // 머리
    R(x - 7, base - 33 + bob, 14, 14, '#F7D9B8');
    R(x - 8, base - 30 + bob, 1, 8, '#F7D9B8');
    R(x + 7, base - 30 + bob, 1, 8, '#F7D9B8');
    // 머리카락
    R(x - 8, base - 36 + bob, 16, 6, s.hair);
    R(x - 8, base - 33 + bob, 3, 8, s.hair);
    R(x + 6, base - 33 + bob, 3, 8, s.hair);
    R(x - 6, base - 36 + bob, 10, 2, 'rgba(255,255,255,.18)');
    // 여우 귀
    R(x - 10, base - 44 + bob, 5, 8, FUR);
    R(x + 5, base - 44 + bob, 5, 8, FUR);
    R(x - 9, base - 42 + bob, 3, 4, CREAM);
    R(x + 6, base - 42 + bob, 3, 4, CREAM);
    R(x - 9, base - 44 + bob, 2, 2, FUR2);
    R(x + 8, base - 44 + bob, 2, 2, FUR2);
    // 얼굴
    var blink = Math.sin(glowPhase * .9 + key.length) > .985;
    if (blink) {
      R(x - 5, base - 26 + bob, 3, 1, '#3A2A1E'); R(x + 2, base - 26 + bob, 3, 1, '#3A2A1E');
    } else {
      R(x - 5, base - 27 + bob, 3, 3, '#3A2A1E'); R(x + 2, base - 27 + bob, 3, 3, '#3A2A1E');
      R(x - 4, base - 27 + bob, 1, 1, '#FFFFFF'); R(x + 3, base - 27 + bob, 1, 1, '#FFFFFF');
    }
    R(x - 1, base - 22 + bob, 3, 2, '#E8A98A');
    R(x - 2, base - 20 + bob, 5, 1, '#B4694E');
    R(x - 7, base - 24 + bob, 2, 2, 'rgba(240,150,120,.32)');
    R(x + 6, base - 24 + bob, 2, 2, 'rgba(240,150,120,.32)');
  }

  /* ────────────────────────── 부서 좌석 ────────────────────────── */
  function drawDesk(p, seat) {
    var dk = seat.desk;
    var cx = seat.cx;
    var dh = seat.dh;
    // 그림자
    R(dk.x + 3, dk.y + dh + 3, dk.w, 4, 'rgba(90,105,125,.22)');
    // 상판
    R(dk.x, dk.y, dk.w, dh, p.deskTop);
    R(dk.x, dk.y, dk.w, 2, shade(p.deskTop, 26));
    R(dk.x + 1, dk.y + 2, dk.w - 2, 2, 'rgba(255,255,255,.32)');
    ctx.strokeStyle = 'rgba(90,60,30,.28)'; ctx.lineWidth = 1;
    ctx.strokeRect(dk.x + .5, dk.y + .5, dk.w - 1, dh - 1);
    // 앞판 + 서랍
    R(dk.x, dk.y + dh - 14, dk.w, 14, p.desk);
    R(dk.x + 3, dk.y + dh - 11, dk.w / 2 - 7, 8, 'rgba(0,0,0,.10)');
    R(dk.x + dk.w / 2 + 4, dk.y + dh - 11, dk.w / 2 - 7, 8, 'rgba(0,0,0,.10)');
    R(dk.x + dk.w / 2 - 8, dk.y + dh - 7, 7, 1.5, '#5b3a20');
    R(dk.x + dk.w / 2 + 7, dk.y + dh - 7, 7, 1.5, '#5b3a20');
    // 다리
    R(dk.x + 4, dk.y + dh + 1, 5, 8, p.deskDark);
    R(dk.x + dk.w - 9, dk.y + dh + 1, 5, 8, p.deskDark);
    /* 🎨 실시간 상태 색 — 책상 앞판 테두리 */
    var stk = stOf(seat.key);
    ctx.globalAlpha = stPulse(seat.key);
    R(dk.x + 1, dk.y + dh - 15, dk.w - 2, 2, stk.color);
    ctx.globalAlpha = 1;
    // 모니터 2
    var mw = L.compact ? 22 : 25, mh = L.compact ? 15 : 17;
    var glow = stk.glow;
    [cx - mw - 4, cx + 4].forEach(function (mx) {
      var my = dk.y + 5;
      R(mx - 1, my - 1, mw + 2, mh + 2, stk.color);
      R(mx, my, mw, mh, '#eaf2fa');
      ctx.globalAlpha = stPulse(seat.key);
      R(mx + 1, my + 1, mw - 2, mh - 5, glow);
      ctx.globalAlpha = 1;
      R(mx + 1, my + 1, mw - 2, 2, 'rgba(255,255,255,.55)');
      R(mx + 2, my + mh - 4, mw - 6, 1, 'rgba(15,23,42,.22)');
      R(mx + mw / 2 - 2, my + mh + 1, 4, 2, '#475569');
    });
    // 키보드·머그·노트
    R(cx - 13, dk.y + dh - 6, 26, 5, '#eef2f7');
    R(cx - 12, dk.y + dh - 5, 22, 1, state.status[seat.key] === 'work' ? stk.color : 'rgba(15,23,42,.14)');
    R(dk.x + 7, dk.y + 7, 7, 8, '#f8fafc');
    R(dk.x + 7, dk.y + 7, 7, 2, '#cbd5e1');
    R(dk.x + dk.w - 13, dk.y + 6, 9, 8, '#ffffff');
    R(dk.x + dk.w - 12, dk.y + 8, 7, 1, 'rgba(15,23,42,.18)');
    R(dk.x + dk.w - 12, dk.y + 10, 4, 1, 'rgba(15,23,42,.12)');
    /* 🏷️ 책상 위 작업 칩 — 대기/작업/승인/오류/완료 */
    var chip = stk.chip;
    var cwid = L.compact ? 20 : 24;
    RR(dk.x + 4, dk.y + dh - 12, cwid, 10, 3.5, stk.color, 'rgba(0,0,0,.22)', 1);
    T(chip, dk.x + 4 + cwid / 2, dk.y + dh - 7, 7, '#ffffff', 'center', true);
  }

  function drawSeat(p, key) {
    var seat = L.byKey[key];
    var st = state.status[key];
    var selected = state.sel === key;
    var hover = state.hover === key;
    var cx = seat.cx;
    // 선택 하이라이트
    if (selected || hover) {
      RR(cx - 74, seat.deskY - 64, 148, 128, 10,
        selected ? 'rgba(249,115,22,.10)' : 'rgba(148,163,184,.12)',
        selected ? '#f97316' : 'rgba(148,163,184,.6)', selected ? 2 : 1);
    }
    // 의자 등받이
    RR(cx - 14, seat.deskY - 14, 28, 17, 4, '#334155');
    RR(cx - 11, seat.deskY - 11, 22, 11, 4, '#4b5c72');
    // 직원
    drawWorker(key, cx, seat.deskY + (L.compact ? 6 : 8), st);
    // 책상
    drawDesk(p, seat);
    // 이름표 + ...
    var s = DS[key] || DS.system;
    drawNameTag(key, cx, seat.deskY - (L.compact ? 56 : 62));
    var lw = measure(DEPT_BY[key].short, 10, true) + 16;
    RR(cx + lw / 2 + 4, seat.deskY - (L.compact ? 59 : 65), 18, 13, 5, '#ffffff', s.tag, 1);
    drawDots(cx + lw / 2 + 13, seat.deskY - (L.compact ? 54 : 60) + 1, s.tag);
    // 상태 캡슐
    drawStatusCapsule(key, cx, seat.deskY + seat.dh + 9);
  }

  /* ────────────────────────── 소품 ────────────────────────── */
  function drawPrinter(p, x, y, w, h) {
    R(x + 2, y + h, w, 3, 'rgba(90,105,125,.2)');
    R(x, y, w, h, '#cbd5e1');
    R(x, y, w, 3, '#e8eef5');
    R(x + 3, y + 5, w - 6, h - 12, '#94a3b8');
    R(x + 4, y + 6, w - 8, 5, '#64748b');
    R(x + 5, y + h - 8, w - 10, 5, '#e2e8f0');
    R(x + 6, y + h - 7, w - 14, 3, '#f8fafc');
    R(x + w - 8, y + 5, 3, 3, '#22c55e');
    R(x + w - 13, y + 5, 3, 3, '#f59e0b');
  }
  function drawCabinet(p, x, y, w, h) {
    R(x + 2, y + h, w, 3, 'rgba(90,105,125,.2)');
    R(x, y, w, h, '#9aa5b1');
    R(x, y, w, 3, '#cbd5e1');
    var rh = Math.floor((h - 6) / 2);
    for (var i = 0; i < 2; i++) {
      R(x + 2, y + 5 + i * (rh + 1), w - 4, rh, '#b6c2d0');
      R(x + w / 2 - 4, y + 7 + i * (rh + 1), 8, 1, '#64748b');
    }
    R(x + 3, y + 2, 10, 4, '#e2e8f0');
  }
  function drawVending(p, x, y, w, h) {
    R(x + 2, y + h, w, 3, 'rgba(90,105,125,.2)');
    R(x, y, w, h, '#dc2626');
    R(x, y, w, 3, '#f87171');
    R(x + 3, y + 4, w - 6, h - 20, '#f8fafc');
    var cols = ['#f59e0b', '#22c55e', '#3b82f6', '#ec4899', '#a855f7'];
    var rows = Math.max(2, Math.floor((h - 24) / 7));
    var bw = Math.max(5, Math.floor((w - 8) / 3));
    for (var a = 0; a < rows; a++) {
      for (var b = 0; b < 3; b++) R(x + 5 + b * bw, y + 6 + a * 7, bw - 1, 5, cols[(a + b) % 5]);
    }
    R(x + 4, y + h - 14, w - 8, 11, '#1f2937');
    R(x + 6, y + h - 11, 5, 4, '#22c55e');
    R(x + w - 9, y + h - 11, 3, 4, '#ef4444');
  }
  function drawCooler(p, x, y) {
    R(x + 2, y + 30, 20, 3, 'rgba(90,105,125,.2)');
    R(x, y, 20, 32, '#e2e8f0');
    R(x + 3, y + 3, 14, 16, '#a9def5');
    R(x + 3, y + 3, 14, 3, 'rgba(255,255,255,.7)');
    R(x + 4, y + 22, 4, 4, '#3b82f6');
    R(x + 12, y + 22, 4, 4, '#ef4444');
  }
  function drawLamp(p, x, y) {
    R(x + 8, y + 4, 2, 26, '#94a3b8');
    R(x + 3, y + 29, 12, 3, '#64748b');
    ctx.globalAlpha = .55;
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath(); ctx.moveTo(x - 6, y + 6); ctx.lineTo(x + 24, y + 6); ctx.lineTo(x + 16, y - 4); ctx.lineTo(x + 2, y - 4); ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 1;
  }
  function drawArmchair(p, x, y, c) {
    RR(x, y, 34, 26, 5, c || '#3f7fbf');
    RR(x + 3, y + 3, 28, 14, 4, shade(c || '#3f7fbf', 26));
    R(x + 6, y + 26, 4, 4, '#475569');
    R(x + 24, y + 26, 4, 4, '#475569');
  }
  function drawBench(p, x, y, w) {
    w = w || 100;
    R(x + 2, y + 20, w, 3, 'rgba(90,105,125,.2)');
    R(x, y, w, 9, p.woodLt);
    R(x, y, w, 3, shade(p.woodLt, 22));
    for (var i = 1; i < 5; i++) R(x + i * (w / 5), y + 3, 1, 6, 'rgba(90,60,30,.25)');
    R(x + 2, y + 9, w, 8, p.wood);
    R(x + 6, y + 17, 5, 7, p.woodDk);
    R(x + w - 11, y + 17, 5, 7, p.woodDk);
    R(x + 6, y - 12, w - 12, 4, p.woodLt);
    R(x + 6, y - 12, 3, 12, p.wood);
    R(x + w - 9, y - 12, 3, 12, p.wood);
  }
  function drawBoxes(p, x, y) {
    var c1 = '#d9b584', c2 = '#c9a06a';
    R(x, y, 26, 20, c1);
    R(x, y, 26, 3, '#e6c79b');
    R(x + 11, y + 3, 4, 17, '#b8894f');
    R(x + 3, y - 14, 20, 14, c2);
    R(x + 3, y - 14, 20, 2, '#dcb887');
    R(x + 17, y + 4, 14, 16, '#e0c39a');
    R(x + 17, y + 4, 14, 2, '#eed4ae');
    R(x + 23, y + 4, 2, 16, '#c39c6c');
  }

  function drawRug(p, x, y, w, h) {
    RR(x, y, w, h, 8, '#c3d3e6', 'rgba(120,140,165,.6)', 1);
    RR(x + 5, y + 5, w - 10, h - 10, 6, '#d8e4f2');
    ctx.globalAlpha = .6;
    for (var i = 0; i < 4; i++) R(x + 12 + i * 14, y + 9, 7, 2, '#b6c9de');
    ctx.globalAlpha = 1;
  }
  function drawCoffeeTable(p, x, y, w, h) {
    R(x + 2, y + h, w, 3, 'rgba(90,105,125,.18)');
    R(x, y, w, h, p.woodLt);
    R(x, y, w, 3, shade(p.woodLt, 22));
    R(x + 5, y + h - 4, w - 10, 2, p.woodDk);
    R(x + 8, y + 7, 9, 7, '#ffffff');
    R(x + 9, y + 9, 7, 1, 'rgba(15,23,42,.2)');
    R(x + 7, y + h - 7, 5, 5, p.woodDk);
    R(x + w - 12, y + h - 7, 5, 5, p.woodDk);
  }

  function drawDecor(p) {
    (L.decor || []).forEach(function (o) {
      if (o.t === 'plant') drawPlant(p, o.x, o.y, o.s || 1);
      else if (o.t === 'cab') drawCabinet(p, o.x, o.y, o.w, o.h);
      else if (o.t === 'vend') drawVending(p, o.x, o.y, o.w, o.h);
      else if (o.t === 'printer') drawPrinter(p, o.x, o.y, o.w, o.h);
      else if (o.t === 'cooler') drawCooler(p, o.x, o.y);
      else if (o.t === 'lamp') drawLamp(p, o.x, o.y);
      else if (o.t === 'chair') drawArmchair(p, o.x, o.y, o.c);
      else if (o.t === 'rug') drawRug(p, o.x, o.y, o.w, o.h);
      else if (o.t === 'ctable') drawCoffeeTable(p, o.x, o.y, o.w, o.h);
      else if (o.t === 'bench') drawBench(p, o.x, o.y, o.w);
      else if (o.t === 'boxes') drawBoxes(p, o.x, o.y);
    });
  }

  /* ────────────────────────── 회의 테이블 ────────────────────────── */
  function drawConference(p) {
    var c = L.conf;
    var gap = c.w / 4;
    // 회의 존 러그
    RR(c.x - 34, c.y - 32, c.w + 68, c.h + 76, 10, '#c3d3e6', 'rgba(120,140,165,.6)', 1);
    RR(c.x - 28, c.y - 26, c.w + 56, c.h + 64, 8, '#d8e4f2');
    var cw = L.compact ? 16 : 18, chh = L.compact ? 14 : 16;
    var chairs = [];
    for (var i = 1; i <= 3; i++) chairs.push({ x: c.x + gap * i - cw / 2, y: c.y - chh - 6 });
    for (i = 1; i <= 3; i++) chairs.push({ x: c.x + gap * i - cw / 2, y: c.y + c.h + 7 });
    chairs.push({ x: c.x - cw - 6, y: c.y + c.h * .16 });
    chairs.push({ x: c.x - cw - 6, y: c.y + c.h * .58 });
    chairs.push({ x: c.x + c.w + 6, y: c.y + c.h * .16 });
    chairs.push({ x: c.x + c.w + 6, y: c.y + c.h * .58 });
    chairs.forEach(function (ch) {
      R(ch.x + 1, ch.y + 3, cw, chh, 'rgba(90,105,125,.18)');
      RR(ch.x, ch.y, cw, chh, 3, '#93a3b5');
      RR(ch.x + 1, ch.y + 1, cw - 2, 6, 2, '#b6c2d0');
      R(ch.x + 3, ch.y + 8, cw - 6, chh - 10, '#7c8ea6');
      R(ch.x + cw / 2 - 3, ch.y + chh, 6, 2, '#64748b');
    });
    // 테이블
    R(c.x + 3, c.y + 8, c.w, 9, 'rgba(90,105,125,.22)');
    R(c.x, c.y, c.w, c.h, p.woodLt);
    R(c.x, c.y, c.w, 4, shade(p.woodLt, 24));
    R(c.x, c.y + c.h - 7, c.w, 7, p.wood);
    ctx.strokeStyle = 'rgba(90,60,30,.32)'; ctx.lineWidth = 1;
    ctx.strokeRect(c.x + .5, c.y + .5, c.w - 1, c.h - 1);
    // 회의 소품
    var midX = c.x + c.w / 2;
    R(midX - 24, c.y + 12, 28, 18, '#f8fafc');
    R(midX - 22, c.y + 15, 24, 2, '#93a3b5');
    R(midX - 22, c.y + 19, 16, 2, '#b8c2cd');
    R(midX - 22, c.y + 23, 20, 2, '#cdd5df');
    R(midX + 12, c.y + 18, 12, 14, '#334155');
    R(midX + 14, c.y + 20, 8, 7, '#93c5fd');
    R(midX + 15, c.y + 28, 6, 2, '#64748b');
    R(c.x + 26, c.y + 20, 9, 9, '#ffffff');
    R(c.x + 28, c.y + 22, 5, 5, '#e2e8f0');
    R(c.x + c.w - 42, c.y + 16, 8, 10, '#fde68a');
    R(c.x + c.w - 28, c.y + 26, 8, 8, '#bfdbfe');
    R(c.x + c.w - 34, c.y + 36, 5, 5, '#fca5a5');
    T('회의실', c.x + 6, c.y + c.h - 4, 8, 'rgba(80,50,20,.5)', 'left', true);
  }

  /* ────────────────────────── 탁구대 ────────────────────────── */
  function drawPingPong(p) {
    var t = L.ping;
    R(t.x + 2, t.y + 8, t.w - 4, 6, 'rgba(20,90,50,.18)');
    R(t.x, t.y, t.w, t.h, '#15803d');
    R(t.x, t.y, t.w, 3, '#22c55e');
    R(t.x, t.y + t.h - 4, t.w, 4, '#166534');
    R(t.x + 1, t.y + 4, t.w - 2, t.h - 8, '#1a8f45');
    // 흰 라인
    R(t.x + 4, t.y + 9, t.w - 8, 1, 'rgba(255,255,255,.85)');
    R(t.x + 4, t.y + t.h - 11, t.w - 8, 1, 'rgba(255,255,255,.85)');
    R(t.x + t.w / 2 - 1, t.y + 6, 2, t.h - 12, 'rgba(255,255,255,.85)');
    // 네트
    R(t.x + t.w / 2 - 1, t.y + 2, 2, t.h - 4, 'rgba(255,255,255,.55)');
    R(t.x + t.w / 2 - 4, t.y + 2, 8, 3, '#e2e8f0');
    R(t.x + t.w / 2 - 4, t.y + t.h - 5, 8, 3, '#e2e8f0');
    // 패들
    R(t.x + 22, t.y + 20, 11, 13, '#dc2626');
    R(t.x + 24, t.y + 33, 5, 5, '#7c2d12');
    R(t.x + t.w - 36, t.y + 22, 11, 13, '#1f2937');
    R(t.x + t.w - 34, t.y + 35, 5, 5, '#7c2d12');
    // 공
    R(t.x + t.w / 2 + 26, t.y + 34, 3, 3, '#fef08a');
    T('PING PONG', t.x + 4, t.y + t.h + 8, 8, 'rgba(20,90,50,.6)', 'left', true);
  }

  /* ────────────────────────── 리셉션 ────────────────────────── */
  function drawReception(p) {
    var z = L.reception;
    var cx = z.x + z.w / 2;
    // 배너
    RR(cx - 62, z.y - 30, 124, 20, 3, '#0f172a');
    T('FOX COMPANY', cx, z.y - 20, 11, '#fbbf24', 'center', true);
    // 데스크
    R(z.x + 4, z.y + 8, z.w, 7, 'rgba(90,105,125,.22)');
    R(z.x, z.y, z.w, z.h, p.woodLt);
    R(z.x, z.y, z.w, 4, shade(p.woodLt, 24));
    R(z.x, z.y + z.h - 16, z.w, 16, p.wood);
    R(z.x + 6, z.y + z.h - 12, z.w / 2 - 10, 8, 'rgba(0,0,0,.08)');
    R(z.x + z.w / 2 + 4, z.y + z.h - 12, z.w / 2 - 10, 8, 'rgba(0,0,0,.08)');
    R(z.x + 10, z.y + 7, 40, 3, 'rgba(255,255,255,.45)');
    // 모니터·꽃·방명록
    R(z.x + 12, z.y - 14, 24, 15, '#1f2937');
    R(z.x + 14, z.y - 12, 20, 10, '#9ad9f5');
    R(z.x + 22, z.y + 1, 4, 2, '#334155');
    R(z.x + z.w - 40, z.y + 5, 14, 16, '#e11d48');
    R(z.x + z.w - 37, z.y + 2, 8, 5, '#22c55e');
    R(z.x + z.w - 28, z.y + 2, 7, 4, '#22c55e');
    R(z.x + 58, z.y + 6, 26, 8, '#ffffff');
    R(z.x + 60, z.y + 8, 22, 1, 'rgba(15,23,42,.2)');
    // 미니 여우 조형(데스크 옆)
    R(z.x + z.w + 8, z.y + 12, 16, 16, FUR);
    R(z.x + z.w + 8, z.y + 7, 4, 6, FUR); R(z.x + z.w + 16, z.y + 7, 4, 6, FUR);
    R(z.x + z.w + 12, z.y + 17, 2, 2, '#2B1503'); R(z.x + z.w + 16, z.y + 17, 2, 2, '#2B1503');
    R(z.x + z.w + 13, z.y + 21, 5, 3, CREAM);
    drawPlant(p, z.x - 26, z.y + 16, 1);
    drawPlant(p, z.x + z.w + 30, z.y + 16, 1);
  }

  /* ────────────────────────── 핫데스크 ────────────────────────── */
  function drawHotDesks(p) {
    var groups = [L.hotL, L.hotR];
    groups.forEach(function (g) {
      RR(g.x + 4, g.y + 24, g.w - 8, g.h - 34, 6, 'rgba(148,163,184,.16)');
      T('예비 핫데스크', g.x + 6, g.y + 10, 8.5, 'rgba(100,116,139,.85)', 'left', true);
      var n = 3, dw = L.compact ? 92 : 76, gap = (g.w - n * dw) / (n + 1);
      for (var i = 0; i < n; i++) {
        var x = g.x + gap + i * (dw + gap);
        var y = g.y + 46;
        R(x + 2, y + 32, dw, 4, 'rgba(90,105,125,.18)');
        R(x, y, dw, 30, p.deskTop);
        R(x, y, dw, 3, shade(p.deskTop, 20));
        R(x, y + 20, dw, 10, p.desk);
        R(x + 3, y + 22, dw / 2 - 5, 6, 'rgba(0,0,0,.08)');
        R(x + dw / 2 + 2, y + 22, dw / 2 - 5, 6, 'rgba(0,0,0,.08)');
        R(x + 4, y + 31, 4, 6, p.deskDark);
        R(x + dw - 8, y + 31, 4, 6, p.deskDark);
        R(x + dw / 2 - 11, y + 3, 22, 14, '#1f2937');
        R(x + dw / 2 - 9, y + 5, 18, 9, '#dbeafe');
        R(x + dw / 2 - 9, y + 5, 18, 2, 'rgba(255,255,255,.7)');
        R(x + dw / 2 - 2, y + 17, 4, 2, '#334155');
        R(x + dw / 2 - 10, y + 22, 20, 4, '#eef2f7');
        RR(x + dw / 2 - 8, y + 34, 16, 8, 3, '#5b6d85');
        R(x + dw - 16, y + 6, 7, 8, '#ffffff');
      }
    });
  }

  /* ────────────────────────── 다트판·책장 (오른쪽 파티션) ────────────────────────── */
  function drawDartBoard(p, x, y) {
    RR(x, y, 30, 34, 3, '#7d5430', '#5c3d21', 1);
    RR(x + 4, y + 4, 22, 22, 11, '#f1f5f9', '#334155', 1);
    RR(x + 7, y + 7, 16, 16, 8, '#ef4444');
    RR(x + 10, y + 10, 10, 10, 8, '#f8fafc');
    RR(x + 13, y + 13, 4, 4, 8, '#22c55e');
    R(x + 12, y + 26, 6, 5, '#e2e8f0');
  }

  /* ────────────────────────── 강아지 여우(리셉션 마스코트) ────────────────────────── */
  function drawPup(x, y, dir, ph, size) {
    var s = size || 1;
    var bob = Math.round(Math.sin(ph * 6) * 1);
    x = Math.round(x); y = Math.round(y + bob);
    R(x - 6 * s, y - 3 * s, 9 * s, 5 * s, FUR);
    R(x - 8 * s, y - 5 * s, 4 * s, 4 * s, FUR2);
    R(x - 9 * s, y - 5 * s, 2 * s, 3 * s, CREAM);
    R(x + 2 * s, y - 5 * s, 4 * s, 4 * s, FUR);
    R(x + 2 * s, y - 7 * s, 2 * s, 2 * s, FUR2);
    R(x + 4 * s, y - 7 * s, 2 * s, 2 * s, FUR2);
    R(x + (dir > 0 ? 4 : 3) * s, y - 4 * s, 1 * s, 1 * s, '#2B1503');
    R(x - 5 * s, y + 2 * s, 2 * s, 2 * s, '#2B1503');
    R(x + 1 * s, y + 2 * s, 2 * s, 2 * s, '#2B1503');
  }

  /* ────────────────────────── 로비 ────────────────────────── */
  function drawLobby(p) {
    var l = L.lobby;
    var mx = l.x + l.w / 2;
    RR(mx - 90, l.y + 10, 180, l.h - 20, 6, 'rgba(148,163,184,.22)');
    T('🦊  FOX COMPANY', mx, l.y + l.h / 2, L.compact ? 11 : 13, '#94a3b8', 'center', true);
    drawPlant(p, l.x + 12, l.y + 16, .8);
    drawPlant(p, l.x + l.w - 30, l.y + 16, .8);
  }

  /* ────────────────────────── 프레임 ────────────────────────── */
  function drawFrame(t) {
    if (!L) return;
    var p = P();
    var k = L.scale * view.z;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(k, 0, 0, k, -view.ox * k, -view.oy * k);
    ctx.imageSmoothingEnabled = false;

    drawFloor(p);
    drawTopWall(p);

    // 바닥 소품(뒤쪽)
    drawLounge(p);
    drawKitchen(p);
    drawManagerDesk(p);

    // 파티션
    (L.parts || []).forEach(drawPartition);
    drawBlockProps(p);

    // 노란 파티션 위 TV + 휴게 체어
    drawTvWall(p);

    // 회의·탁구·리셉션·핫데스크
    drawConference(p);
    drawPingPong(p);
    drawHotDesks(p);
    drawReception(p);
    drawLobby(p);
    drawDecor(p);
    drawDartBoard(p, L.compact ? 690 : 1128, L.compact ? 560 : 486);
    drawBookshelf(p, L.compact ? 690 : 1124, L.compact ? 600 : 526, 26, 46);

    // 부서 좌석
    DEPTS.forEach(function (d) { drawSeat(p, d.key); });

    // 마스코트
    var hallL = L.hall.x + 40, hallR = L.hall.x + L.hall.w - 40;
    pups.forEach(function (pg) {
      var dt = Math.max(0, t - pg.t);
      pg.x += pg.dir * pg.speed * dt;
      if (pg.x < hallL) { pg.x = hallL; pg.dir = 1; }
      if (pg.x > hallR) { pg.x = hallR; pg.dir = -1; }
      pg.t = t;
      drawPup(pg.x, L.reception.y + L.reception.h + 22 + (pg.size > .9 ? 0 : 10), pg.dir, t * 1.4, pg.size);
    });

    if (state.bubble) positionBubbleWin();
  }

  function drawTvWall(p) {
    var bar = (L.parts || []).filter(function (q) { return q.c === 'yellow'; })[0];
    if (!bar) return;
    var midX = bar.x + bar.w / 2;
    var tw = L.compact ? 96 : 120, th = L.compact ? 30 : 36;
    var ty = bar.y - th - 7;
    // TV
    R(midX - tw / 2 - 3, ty - 3, tw + 6, th + 6, '#0f172a');
    R(midX - tw / 2, ty, tw, th, '#12314d');
    var g = ctx.createLinearGradient(0, ty, 0, ty + th);
    g.addColorStop(0, '#0e3554'); g.addColorStop(1, '#1a5c8a');
    ctx.fillStyle = g; ctx.fillRect(midX - tw / 2 + 1, ty + 1, tw - 2, th - 2);
    ctx.globalAlpha = .8;
    R(midX - tw / 2 + 7, ty + 7, tw - 14, 3, '#7dd3fc');
    R(midX - tw / 2 + 7, ty + 13, tw - 30, 2, '#38bdf8');
    R(midX - tw / 2 + 7, ty + 18, tw - 44, 2, '#0ea5e9');
    R(midX - tw / 2 + 7, ty + th - 9, tw - 52, 3, 'rgba(255,255,255,.55)');
    ctx.globalAlpha = 1;
    R(midX - 12, ty + th, 24, 5, '#1e293b');
    // 휴게 소파(파티션 아래 홀 쪽)
    var cy = bar.y + bar.h + 4;
    drawSofa(p, bar.x + 14, cy, L.compact ? 62 : 76, '#3f7fbf');
    drawSofa(p, bar.x + bar.w - (L.compact ? 78 : 92), cy, L.compact ? 62 : 76, '#e07a3a');
  }

  /* ────────────────────────── 줌·팬 ────────────────────────── */
  function clampView() {
    if (!L) return;
    var vw = L.W / view.z, vh = L.H / view.z;
    view.ox = clamp(view.ox, 0, Math.max(0, L.W - vw));
    view.oy = clamp(view.oy, 0, Math.max(0, L.H - vh));
  }
  function setZoom(z2) {
    if (!L) return;
    z2 = clamp(z2, 1, 2.6);
    var cxv = view.ox + (L.W / view.z) / 2;
    var cyv = view.oy + (L.H / view.z) / 2;
    view.z = z2;
    view.ox = cxv - (L.W / view.z) / 2;
    view.oy = cyv - (L.H / view.z) / 2;
    clampView();
    canvas.style.touchAction = view.z > 1 ? 'none' : 'manipulation';
    var zb = $('zoomLevel');
    if (zb) zb.textContent = Math.round(view.z * 100) + '%';
    positionBubbleWin();
  }
  function fitView() {
    view.z = 1; view.ox = 0; view.oy = 0;
    canvas.style.touchAction = 'manipulation';
    var zb = $('zoomLevel');
    if (zb) zb.textContent = '100%';
    positionBubbleWin();
  }

  /* ────────────────────────── 말풍선 창 (HTML) ────────────────────────── */
  /* 말풍선에 띄울 응답은 '지금 이 작업(jobId)'의 결과여야 한다 — 옛 작업 결과는 내보내지 않는다 */
  function bubblePayload(key) {
    var d = DEPT_BY[key];
    var st = state.status[key];
    var rep = state.reports[key] && state.reports[key].report;
    var lastTask = state.lastTask[key] || '';
    var job = state.jobId[key] || '';
    var resultJob = state.resultJob[key] || '';
    var fresh = !job || resultJob === job;
    var head = fresh ? (state.lastResult[key] || (rep && (rep.headline || rep.title)) || '') : '';
    var err = state.lastError[key] || '';
    var pend = (state.artifacts || []).filter(function (a) { return a.dept === key && artPending(a); }).length;
    var stTxt = st === 'work' ? (RUN_LABEL[key] || '작업 중') : st === 'appr' ? '⏳ 승인 대기' : st === 'bad' ? '⚠️ 오류' : st === 'done' ? '✅ 완료' : '대기 중';
    /* 🔄 새로고침 뒤에도 Supabase(artifacts)의 최근 산출물을 말풍선에 보여준다 */
    var art = (state.lastArt && state.lastArt[key]) || null;
    var artLine = '', artSt = '', artAt = 0;
    if (!head && st !== 'work' && art) {
      artLine = String(art.headline || art.title || '').slice(0, 120);
      var ab = artBadge(art);
      artSt = ab.txt;
      artAt = Date.parse(art.at) || 0;
    }
    var taskLine = lastTask || (art && art.request ? String(art.request).split('\n')[0].slice(0, 90) : '');
    return { d: d, st: st, stTxt: stTxt, lastTask: taskLine, head: head, artLine: artLine, artSt: artSt, artAt: artAt, art: art, err: err, pend: pend,
      job: job, resultJob: resultJob, resultAt: fresh ? (state.resultAt[key] || artAt || 0) : 0, taskAt: state.lastTaskAt[key] || (art ? Date.parse(art.at) || 0 : 0) };
  }

  function hhmm(ms) {
    if (!ms) return '';
    var p = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
    var g = function (t) { return (p.find(function (x) { return x.type === t; }) || {}).value || ''; };
    return g('hour') + ':' + g('minute');
  }

  function renderBubbleWin() {
    var el2 = $('bubbleWin');
    if (!el2) return;
    var key = state.bubble;
    if (!key || !DEPT_BY[key] || !L || !L.byKey[key]) { el2.classList.add('hidden'); return; }
    var o = bubblePayload(key);
    var t = kst();
    $('bwWho').textContent = o.d.icon + ' ' + o.d.name;
    // 작업 중에는 '이 지시를 낸 시각', 결과가 있으면 '그 응답이 나온 시각'을 찍는다
    $('bwTime').textContent = o.st === 'work' ? (hhmm(o.taskAt) || (t.hh + ':' + t.mi)) : (hhmm(o.resultAt) || (t.hh + ':' + t.mi));
    el2.setAttribute('data-state', o.st || 'idle');
    el2.setAttribute('data-job', o.job);
    el2.setAttribute('data-result-job', o.resultJob);
    var stColor = o.st === 'work' ? '#3B82F6' : o.st === 'appr' ? '#F59E0B' : o.st === 'bad' ? '#EF4444' : o.st === 'done' ? '#22C55E' : 'var(--muted)';
    $('bwState').textContent = o.stTxt;
    $('bwState').style.color = stColor;
    var h = '';
    h += '<div class="bw-row"><span class="bw-k">지시</span><span class="bw-v">' + esc(o.lastTask || '아직 지시 없음 — 오른쪽 [🚀 지시 실행]으로 시작') + '</span></div>';
    if (o.err) h += '<div class="bw-row"><span class="bw-k">오류</span><span class="bw-v bw-bad" id="bwReply">' + esc(o.err) + '</span></div>';
    // 작업 중(work)에는 옛 응답(o.head)보다 '작업 중'이 먼저다 — 회귀 방지의 핵심 순서
    else if (o.st === 'work') h += '<div class="bw-row"><span class="bw-k">응답</span><span class="bw-v bw-mut" id="bwReply">' + esc('⏳ 작업 중… 결과가 나오면 여기에 바로 표시됩니다.') + '</span></div>';
    else if (o.head) h += '<div class="bw-row"><span class="bw-k">응답</span><span class="bw-v" id="bwReply">' + esc(o.head) + '</span></div>';
    else if (o.artLine) h += '<div class="bw-row"><span class="bw-k">최근</span><span class="bw-v" id="bwReply">' + esc(o.artLine) + (o.artSt ? ' · ' + esc(o.artSt) : '') + '</span></div>';
    else h += '<div class="bw-row"><span class="bw-k">응답</span><span class="bw-v bw-mut" id="bwReply">' + esc('아직 결과 없음') + '</span></div>';
    if (o.pend) h += '<div class="bw-row"><span class="bw-k">결재</span><span class="bw-v bw-warn">⏳ 결재 대기 ' + o.pend + '건</span></div>';
    h += '<button type="button" class="bw-go" id="bwGo">이 직원에게 지시하기 →</button>';
    $('bwBody').innerHTML = h;
    var go = $('bwGo');
    if (go) go.addEventListener('click', function () {
      selectDept(key, false);
      switchTab('ask');
      var ti = $('taskInput'); if (ti) ti.focus();
    });
    el2.classList.remove('hidden');
    el2._w = el2.offsetWidth || 254;
    el2._h = el2.offsetHeight || 110;
    positionBubbleWin();
  }

  function positionBubbleWin() {
    var el2 = $('bubbleWin');
    if (!el2 || el2.classList.contains('hidden')) return;
    var key = state.bubble;
    if (!key || !L || !L.byKey[key] || !L.cssScale) return;
    var seat = L.byKey[key];
    var sx = (seat.cx - view.ox) * L.cssScale * view.z;
    var sy = (seat.deskY - (L.compact ? 62 : 68) - view.oy) * L.cssScale * view.z;
    var w = el2._w || 254, h = el2._h || 110;
    var wrapW = cwrap.clientWidth;
    var left = clamp(sx - w / 2, 6, Math.max(6, wrapW - w - 6));
    var top = sy - h - 12;
    var below = false;
    if (top < 4) { top = sy + 86; below = true; }
    if (Math.abs((el2._l || -999) - left) < .5 && Math.abs((el2._t || -999) - top) < .5) return;
    el2._l = left; el2._t = top;
    el2.style.left = left + 'px';
    el2.style.top = top + 'px';
    var tail = $('bwTail');
    if (tail) {
      var tx = clamp(sx - left - 8, 10, w - 26);
      tail.style.left = tx + 'px';
      tail.style.top = below ? '-9px' : (h - 1) + 'px';
      tail.style.transform = below ? 'rotate(180deg)' : 'none';
    }
  }
  function showBubbleWin(key, ms) {
    state.bubble = key;
    state.bubbleUntil = Date.now() + (ms || 12000);
    renderBubbleWin();
  }
  function hideBubbleWin() {
    state.bubble = null;
    var el2 = $('bubbleWin');
    if (el2) el2.classList.add('hidden');
  }

  /* ────────────────────────── 루프 ────────────────────────── */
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
    var cssX = ev.clientX - rect.left, cssY = ev.clientY - rect.top;
    var sc = L.cssScale * view.z;
    return { x: cssX / sc + view.ox, y: cssY / sc + view.oy };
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
    var down = null, dragging = false, moved = false;
    canvas.addEventListener('pointerdown', function (ev) {
      down = { x: ev.clientX, y: ev.clientY, ox: view.ox, oy: view.oy };
      moved = false; dragging = false;
      if (view.z > 1) { try { canvas.setPointerCapture(ev.pointerId); } catch (e) {} }
    });
    canvas.addEventListener('pointermove', function (ev) {
      if (down) {
        var dx = ev.clientX - down.x, dy = ev.clientY - down.y;
        if (Math.abs(dx) + Math.abs(dy) > 5) moved = true;
        if (moved && view.z > 1) {
          dragging = true;
          var sc = L.cssScale * view.z;
          view.ox = down.ox - dx / sc;
          view.oy = down.oy - dy / sc;
          clampView();
        }
      }
      if (ev.pointerType === 'mouse' && !dragging) {
        var v = toVirtual(ev);
        var k = hitRoom(v);
        if (k !== state.hover) {
          state.hover = k;
          canvas.style.cursor = k ? 'pointer' : (view.z > 1 ? 'grab' : 'default');
          if (k && DEPT_BY[k]) showTip(k); else $('tip').classList.add('hidden');
        }
      }
    });
    canvas.addEventListener('pointerup', function (ev) {
      var wasDown = !!down;
      down = null;
      if (!wasDown || dragging) { dragging = false; return; }
      var v = toVirtual(ev);
      var k = hitRoom(v);
      if (!k) return;
      if (k === 'meeting') { openMeeting(''); return; }
      if (k === 'reception') { openMorningModal(); return; }
      selectDept(k, true);
    });
    canvas.addEventListener('pointercancel', function () { down = null; dragging = false; });
    canvas.addEventListener('pointerleave', function () { state.hover = null; $('tip').classList.add('hidden'); });
    var zi = $('zoomIn'), zo = $('zoomOut'), zf = $('zoomFit');
    if (zi) zi.addEventListener('click', function () { setZoom(view.z + .3); });
    if (zo) zo.addEventListener('click', function () { setZoom(view.z - .3); });
    if (zf) zf.addEventListener('click', function () { fitView(); toast('평면도를 중앙에 맞췄습니다.', '⛶'); });
    var bw = $('bwClose');
    if (bw) bw.addEventListener('click', hideBubbleWin);
  }
  function showTip(k) {
    var tip = $('tip');
    var d = DEPT_BY[k];
    if (!d) { tip.classList.add('hidden'); return; }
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
  /* ── 오류 목록 — 상단 ⚠️ 배지·연결 표시·활동 로그 요약이 같은 목록을 쓴다 ── */
  var NET_RE = /API 연결 실패|Failed to fetch|연결 실패|시간 초과|timeout|network/i;
  function isNetErr(t) { return NET_RE.test(String(t || '')); }
  function errorItems() {
    var out = [];
    DEPTS.forEach(function (d) {
      var e = state.lastError[d.key] || '';
      if (!e && state.status[d.key] === 'bad') e = ((state.desks[d.key] || {}).error) || '오류 상태';
      if (e) out.push({ key: d.key, icon: d.icon, name: d.name, text: e, at: state.lastErrorAt[d.key] || 0, net: isNetErr(e), kind: 'dept' });
    });
    [['office', '📊', '실측 카드 갱신(office)'], ['morning', '🌅', '출근 1초 요약(morning)']].forEach(function (m) {
      var c = state.connErr[m[0]];
      if (c) out.push({ key: m[0], icon: m[1], name: m[2], text: c.text, at: c.at, net: true, kind: m[0] });
    });
    return out;
  }

  /* 실측 갱신이 성공하면 '연결 계열'로 막혀 있던 부서 오류를 해소된 것으로 정리한다 */
  function clearResolvedNetErrors() {
    var n = 0;
    DEPTS.forEach(function (d) {
      var e = state.lastError[d.key] || '';
      var deskErr = (state.desks[d.key] || {}).error || '';
      if (e && isNetErr(e) && !deskErr) {
        state.lastError[d.key] = '';
        state.lastErrorAt[d.key] = 0;
        if (state.status[d.key] === 'bad') state.status[d.key] = 'idle';
        n++;
      } else if (!e && state.status[d.key] === 'bad' && !deskErr) {
        // 원인(자료원 오류·연결 실패)이 사라졌으면 표시도 되돌린다
        state.status[d.key] = 'idle';
        n++;
      }
    });
    if (n) log('ok', '연결 계열 오류 ' + n + '건 해소 — 실측 갱신 성공');
    return n;
  }

  function renderConnState() {
    var c = $('connState');
    if (!c) return;
    var n = errorItems().length;
    var fail = !!(state.connErr.office || state.connErr.morning);
    if (!state.connOk && !fail) { c.textContent = '· 확인 중'; c.style.color = 'var(--muted)'; return; }
    c.textContent = fail ? ('· 연결 실패 · 오류 ' + n) : ('· 연결됨 · 오류 ' + n);
    c.style.color = fail ? 'var(--bad)' : (n ? 'var(--warn)' : 'var(--ok)');
  }

  function renderErrFocus() {
    var box = $('errFocus');
    if (!box) return;
    var items = errorItems();
    box.innerHTML = '';
    box.appendChild(el('div', 'ef-h', '⚠️ 지금 오류 ' + items.length + '건' + (items.length ? ' — 부서·연결 요청' : '')));
    if (!items.length) {
      box.appendChild(el('div', 'ef-row', '해소되지 않은 오류가 없습니다. 지난 오류 기록은 아래 활동 로그에 남아 있습니다.'));
    } else {
      items.forEach(function (it) {
        var row = el('div', 'ef-row');
        row.appendChild(el('span', 'ef-t', it.at ? hhmm(it.at) : '--:--'));
        row.appendChild(el('span', null, it.icon + ' ' + it.name + ' — '));
        var b = el('b', null, it.text);
        b.style.color = 'var(--bad)';
        row.appendChild(b);
        if (it.net) { var tip = el('span', 'ef-t', ' (연결 계열 — ↻ 다시 시도하면 풀립니다)'); tip.style.marginLeft = '4px'; row.appendChild(tip); }
        box.appendChild(row);
      });
      var retry = el('button', 'ef-b', '↻ 실측 카드·출근 요약 다시 시도');
      retry.type = 'button';
      retry.addEventListener('click', function () { loadOffice(false); loadMorning(false); toast('다시 시도 중…', '↻'); });
      box.appendChild(retry);
    }
    box.classList.remove('hidden');
  }

  /* 상단 ⚠️ 오류 배지 → 활동 로그 탭을 열고 오류 내용을 맨 위에 보여준다 */
  function showErrors() {
    switchTab('log');
    renderErrFocus();
    var box = $('errFocus');
    if (box) { try { box.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { box.scrollIntoView(); } }
    var n = errorItems().length;
    log(n ? 'warn' : 'ok', '오류 배지 클릭 — ' + (n ? '오류 ' + n + '건 내용을 펼쳤습니다.' : '지금 해소되지 않은 오류가 없습니다.'));
    if (!n) toast('지금 해소되지 않은 오류가 없습니다.', '✅');
  }

  function renderCounters() {
    var work = 0, idle = 0, bad = 0;
    DEPTS.forEach(function (d) {
      var s = state.status[d.key];
      if (s === 'work') work++;
      else if (s === 'bad') bad++;
      else if (s !== 'appr') idle++;
    });
    var appr = pendingArts().length;
    var inboxN = (typeof state.inboxN === 'number') ? state.inboxN : appr;
    var errs = errorItems();
    $('cWork').textContent = work;
    $('cIdle').textContent = idle;
    $('cAppr').textContent = inboxN;
    var ca = $('cAppr');
    if (ca) {
      ca.title = '⏳ 결재함 — 오늘 처리할 ' + inboxN + '건 (누르면 열립니다)';
      ca.setAttribute('aria-label', '결재함 ' + inboxN + '건 열기');
    }
    $('cErr').textContent = errs.length;
    $('cErrBox').classList.toggle('on', errs.length > 0);
    $('cErrBox').title = errs.length ? ('오류 ' + errs.length + '건 — 누르면 내용을 봅니다: ' + errs[0].text) : '해소되지 않은 오류 없음 — 누르면 활동 로그를 엽니다';
    var errFocusBox = $('errFocus');
    if (errFocusBox && !errFocusBox.classList.contains('hidden')) renderErrFocus();
    renderConnState();
    $('tabBoxCnt').textContent = appr;
    $('tabBoxCnt').classList.toggle('hidden', appr === 0);
    $('mPending').querySelector('b').textContent = inboxN;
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
      dot.className = 'dot ' + (st === 'work' ? 'work' : st === 'bad' ? 'bad' : st === 'appr' ? 'appr' : st === 'done' ? 'done' : '');
      b.appendChild(dot);
      b.appendChild(document.createTextNode(d.icon + ' ' + d.short));
      b.title = d.name + ' · ' + (ST[st] || ST.idle).label;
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
    /* 🔎 후보 탐색 패널 — 리서치·콘텐츠팀에서만 (기사·블로그·쇼핑 후보 → 딥서치) */
    var isIdeaDept = (d.key === 'research' || d.key === 'content');
    if ($('ideaPanel')) $('ideaPanel').classList.toggle('hidden', !isIdeaDept);
    /* 🧱 단계별 명령 빌더 — 같은 두 부서 */
    if ($('builderPanel')) $('builderPanel').classList.toggle('hidden', !isIdeaDept);
    if (isIdeaDept) builderPreview();
    /* 🛍️ 체험단 빠른 조건 토글 — 체험단팀에서만 */
    if ($('reviewOpts')) $('reviewOpts').classList.toggle('hidden', d.key !== 'review');
    if (d.key === 'review') renderRevOpts();
    var dChips = d.chips || [];
    $('taskInput').placeholder = '예: ' + (dChips[0] || '오늘 할 일을 정리해줘');
    var chips = $('chips');
    chips.innerHTML = '';
    dChips.forEach(function (c) {
      var b = el('button', null, c);
      b.type = 'button';
      b.addEventListener('click', function () { $('taskInput').value = c; $('taskInput').focus(); });
      chips.appendChild(b);
    });
    /* 📝 부서 연결 앱 바로가기 — 게임팀 문법 학습지 · 콘텐츠/수익화팀 스튜디오 */
    (d.links || (d.link && d.link.url ? [d.link] : [])).forEach(function (lk) {
      if (!lk || !lk.url) return;
      var a = document.createElement('a');
      a.className = 'chipLink';
      a.href = lk.url;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = lk.label + ' ↗';
      chips.appendChild(a);
    });
    var ri = $('rulesInput');
    var ruleItem = memoOf(d.key).filter(function (x) { return x.src === 'rule'; })[0];
    if (document.activeElement !== ri) ri.value = (ruleItem && ruleItem.text) || '';
    var memoN = memoOf(d.key).length;
    $('rulesBadge').textContent = memoN ? '🧠 기억 ' + memoN : (state.rules[d.key] ? '설정됨' : '대표님 룰');
    renderMemos();
    var desk = state.desks[d.key];
    var roster = $('roster');
    roster.innerHTML = '';
    if (desk && desk.links && desk.links.length) {
      var lw = el('div', 'meta');
      desk.links.forEach(function (x) {
        var la = document.createElement('a');
        la.className = 'tag linkTag';
        la.href = x.url;
        la.target = '_blank';
        la.rel = 'noopener';
        la.textContent = x.label + ' ↗';
        lw.appendChild(la);
      });
      roster.appendChild(lw);
    }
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

  /* 받침에 맞는 조사 — '리서치팀이' / '비서가' */
  function josaOf(word, withB, withoutB) {
    var t = String(word || '').trim();
    if (!t) return withoutB;
    var c = t.charCodeAt(t.length - 1);
    if (c < 0xAC00 || c > 0xD7A3) return withoutB;
    return ((c - 0xAC00) % 28) ? withB : withoutB;
  }
  function hhmmOf(ms) {
    if (!ms) return '';
    /* KST 기준 'MM/DD HH:MM' — toISOString 은 UTC라 9시간 어긋난다 */
    try {
      var p = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
      var g = function (t) { return (p.find(function (x) { return x.type === t; }) || {}).value || ''; };
      return g('month') + '/' + g('day') + ' ' + g('hour') + ':' + g('minute');
    } catch (e) { return ''; }
  }

  /* ⏳ 새 지시 처리 중 — 옛 결과를 '방금 답'으로 착각하지 않게 결과 영역을 먼저 바꾼다(2026-12-04) */
  function renderWorkingCard(box, key) {
    var d = DEPT_BY[key] || {};
    var who = d.name || '담당';
    var wc = el('div', 'card gold');
    wc.id = 'repWorking';
    wc.appendChild(el('div', 'h-eyebrow', '⏳ 진행 중'));
    wc.appendChild(el('div', 'hl', '⏳ ' + who + josaOf(who, '이', '가') + ' 새 지시를 처리 중입니다…'));
    var task = state.lastTask[key] || '';
    if (task) wc.appendChild(el('div', 'small', '지시: ' + String(task).slice(0, 120)));
    var pv = state.prevAt[key] ? hhmmOf(state.prevAt[key]) : '';
    wc.appendChild(el('div', 'small', '결과가 나오면 이 자리에서 바로 바뀝니다.' +
      (pv ? ' 이전 결과(' + pv + ')는 지우지 않고 📦 결재·산출물함에 그대로 있습니다.' : '')));
    box.appendChild(wc);
    return wc;
  }

  /* ⚠️ 실패 — 옛 결과 대신 실패 원인과 [🔁 다시 시도] 를 보여준다(2026-12-04) */
  function renderFailureCard(box, key, err) {
    var d = DEPT_BY[key] || {};
    var c = el('div', 'card');
    c.id = 'repFailed';
    c.style.borderColor = 'color-mix(in srgb, var(--bad, #EF4444) 55%, var(--line))';
    c.appendChild(el('div', 'h-eyebrow', '⚠️ 이번 지시 실패 — 옛 결과를 보여주지 않습니다'));
    c.appendChild(el('div', 'hl', (d.short || d.name || '담당') + ' · ' + err));
    var task = state.lastTask[key] || '';
    var at = state.lastTaskAt[key] ? hhmmOf(state.lastTaskAt[key]) : '';
    var meta = [task ? '지시: ' + String(task).slice(0, 110) : '', at ? at + ' 실패' : ''].filter(Boolean).join(' · ');
    if (meta) c.appendChild(el('div', 'small', meta));
    var pv = state.prevAt[key] ? hhmmOf(state.prevAt[key]) : '';
    c.appendChild(el('div', 'small', pv
      ? '직전 결과(' + pv + ')는 지우지 않고 📦 결재·산출물함에 남아 있습니다 — 이번 답이 아닙니다.'
      : '이 부서의 이전 결과는 📦 결재·산출물함에서 볼 수 있습니다.'));
    var acts = el('div', 'inline');
    acts.style.marginTop = '8px';
    var rb = el('button', 'sbtn gold', '🔁 다시 시도');
    rb.type = 'button';
    rb.id = 'repRetry';
    rb.addEventListener('click', function () { retryJob(key); });
    acts.appendChild(rb);
    var gb = el('button', 'sbtn', '📦 산출물함에서 직전 결과');
    gb.type = 'button';
    gb.addEventListener('click', function () { switchTab('box'); });
    acts.appendChild(gb);
    c.appendChild(acts);
    box.appendChild(c);
    return c;
  }

  function retryJob(key) {
    var task = state.lastTask[key] || String($('taskInput').value || '').trim();
    if (!task) { toast('다시 시도할 지시가 없습니다. 위에 지시를 적어 주세요.', '⚠️'); return; }
    state.sel = key;
    $('taskInput').value = task;
    switchTab('ask');
    renderAll();
    log('req', '[' + ((DEPT_BY[key] || {}).name || key) + '] 다시 시도 — ' + task);
    runTaskNow(task, key, { force: true, mode: 'new' });
  }

  /* ══════════════════════════════════════════════════════════════════
   * 🎯 항목 선택 → 후속 지시 (2026-12-05)
   *   결과 목록(책·체험단·블로그·기사·상품·특가·종목)의 한 행을 누르면 그 항목의
   *   전체 데이터가 selectedItem 으로 고정되고, 그 행 바로 아래에 후속 버튼이 뜨다.
   *   채팅창에 "심화분석해줘" · "리뷰 블로그 5개 찾아줘" 를 쳐도 selectedItem 이 함께 간다.
   * ══════════════════════════════════════════════════════════════════ */
  function selectableOf(r) {
    var out = [];
    var seen = {};
    function add(kind, n, title, sub, url, data) {
      title = String(title || '').trim();
      if (title.length < 2) return;
      var k = kind + '|' + title;
      if (seen[k]) return;
      seen[k] = 1;
      out.push({
        kind: kind, n: n || (out.length + 1), title: title.slice(0, 140),
        sub: String(sub || '').slice(0, 200), url: String(url || '').slice(0, 400),
        data: data || null
      });
    }
    (r.books || []).forEach(function (b) {
      var price = b.priceText || (b.price != null ? Number(b.price).toLocaleString('ko-KR') + '원' : '');
      add('book', b.n, b.title, [b.authors, b.publisher, price, b.salesPoint ? '판매지수 ' + Number(b.salesPoint).toLocaleString('ko-KR') : ''].filter(Boolean).join(' · '), b.page || b.url || '', b);
    });
    (r.picks || (r.data && r.data.picks) || []).forEach(function (p) {
      add('review', p.n, p.title, [p.platform, p.type, p.deadline ? '마감 ' + p.deadline : '', p.dday].filter(Boolean).join(' · '), p.url || '', p);
    });
    (r.blogs || []).forEach(function (b) {
      add('blog', b.n, b.title, [b.blog, b.read ? '본문 확인' : '본문 미확인', b.chars ? b.chars + '자' : ''].filter(Boolean).join(' · '), b.url || '', b);
    });
    (r.articles || []).forEach(function (a) {
      add('news', a.n, a.title, [a.press, a.when].filter(Boolean).join(' · '), a.url || a.link || '', a);
    });
    (r.topics || []).forEach(function (t) { add('topic', t.n, t.title, t.keyword || '', '', t); });
    (r.products || []).forEach(function (p) {
      add('product', null, p.name, [p.priceText, p.seller].filter(Boolean).join(' · '), p.url || '', p);
    });
    (r.deals || []).forEach(function (d) {
      add('deal', d.n, d.title, [d.price, d.discountPct ? d.discountPct + '% 할인' : ''].filter(Boolean).join(' · '), d.url || '', d);
    });
    if (r.stock && r.stock.code) add('stock', 1, r.stock.name || r.stock.code, r.stock.code, '', r.stock);
    return out;
  }

  function selectedIs(it) {
    var s = state.selected;
    return !!(s && s.kind === it.kind && s.title === it.title);
  }

  function selectItem(it, key) {
    state.selected = {
      n: it.n, kind: it.kind, title: it.title, sub: it.sub, url: it.url,
      data: it.data, dept: key || state.sel
    };
    renderSelectedChip();
    renderReport(state.sel);
    renderBox();
    toast('🎯 ' + (it.n ? it.n + '번 ' : '') + '「' + String(it.title).slice(0, 22) + '」 선택 — 후속 지시는 이 항목만 대상입니다.', '🎯');
    beep(700, .05);
  }

  function clearSelection(key) {
    state.selected = null;
    renderSelectedChip();
    if (key || state.sel) renderReport(key || state.sel);
    renderBox();
  }

  function renderSelectedChip() {
    var box = $('selChip');
    if (!box) return;
    var s = state.selected;
    box.innerHTML = '';
    if (!s) { box.className = 'selchip'; return; }
    box.className = 'selchip on';
    var t = el('span', 'sc-t', '🎯 선택: ' + (s.n ? s.n + '. ' : '') + String(s.title).slice(0, 34));
    box.appendChild(t);
    box.appendChild(el('span', 'sc-n', '후속 지시는 이 항목만 대상'));
    var x = el('button', 'sc-x', '✕');
    x.type = 'button';
    x.title = '선택 해제';
    x.setAttribute('aria-label', '선택 해제');
    x.addEventListener('click', function () { clearSelection(state.sel); toast('선택을 해제했습니다.', '✕'); });
    box.appendChild(x);
  }

  /* 후속 버튼 — 선택한 항목을 물고 바로 실행한다 */
  function followButtons(it, key) {
    var bar = el('div', 'sfollow');
    bar.appendChild(el('span', 'sf-tag', '🎯 이 항목으로'));
    var b1 = el('button', 'sf-btn', '🔍 심화분석');
    b1.type = 'button';
    b1.addEventListener('click', function (e) { e.stopPropagation(); runFollowup('analyze', it); });
    var b2 = el('button', 'sf-btn', '📝 리뷰 블로그 5개');
    b2.type = 'button';
    b2.addEventListener('click', function (e) { e.stopPropagation(); runFollowup('blog', it); });
    var b3 = el('button', 'sf-btn', '✍️ 스튜디오 넘기기');
    b3.type = 'button';
    b3.addEventListener('click', function (e) { e.stopPropagation(); runFollowup('studio', it); });
    bar.appendChild(b1); bar.appendChild(b2); bar.appendChild(b3);
    return bar;
  }

  function runFollowup(kind, it) {
    state.selected = { n: it.n, kind: it.kind, title: it.title, sub: it.sub, url: it.url, data: it.data, dept: it.dept || state.sel };
    if (kind === 'studio') { studioFromItem(it); return; }
    var dept = 'research';
    var task = kind === 'analyze' ? '이 항목 심화분석해줘' : '이 항목 리뷰 블로그 5개 찾아줘';
    state.sel = dept;
    switchTab('ask');
    renderAll();
    $('taskInput').value = task;
    log('req', '🎯 선택 항목 후속 — ' + String(it.title).slice(0, 40));
    runTaskNow(task, dept, { selectedItem: state.selected, mode: 'new' });
  }

  /* ✍️ 스튜디오 넘기기 — 고른 항목 하나만 핸드오프(주식·투자 책은 stockbook 양식) */
  function studioFromItem(it) {
    var d = (it.data && typeof it.data === 'object') ? it.data : {};
    var isStock = /(주식|증권|주가|코스피|코스닥|종목|매매|트레이딩|투자)/.test([it.title, d.authors || '', it.sub || ''].join(' '));
    var book = it.kind === 'book' ? { title: it.title, authors: d.authors || '', publisher: d.publisher || '', image: d.image || '', page: d.page || it.url || '' } : null;
    var a = {
      dept: it.kind === 'book' ? 'research' : (it.dept || state.sel),
      cat: it.kind === 'book' ? 'book' : (it.kind || ''),
      title: it.title, headline: it.sub || '', request: '',
      text: [it.title, it.sub, it.url].filter(Boolean).join('\n'),
      books: book ? [book] : [],
      studio: isStock ? (STUDIO_BLOG + '?go=blog&theme=stockbook') : ''
    };
    openStudio(a);
  }

  function renderSelection(r, key, h) {
    if (state.toolReady === false) return;   /* 서버 도구가 아직 배포되지 않은 배포판 — 선택 UI 숨김 */
    var items = selectableOf(r);
    if (!items.length) return;
    var sec = el('div', 'sec sellist-sec');
    sec.appendChild(el('h4', null, '🎯 항목 선택 — 1개를 누르면 그 항목만 후속 지시'));
    sec.appendChild(el('div', 'small', '행을 누르면 선택되고 바로 아래에 후속 버튼이 뜹니다. 채팅창에 “심화분석해줘” · “리뷰 블로그 5개 찾아줘”를 쳐도 선택한 항목만 대상으로 실행됩니다.'));
    var list = el('div', 'sellist');
    items.slice(0, 12).forEach(function (it) {
      var on = selectedIs(it);
      var row = el('div', 'selrow' + (on ? ' on' : ''));
      row.setAttribute('role', 'button');
      row.setAttribute('tabindex', '0');
      row.setAttribute('aria-pressed', on ? 'true' : 'false');
      var top = el('div', 'seltop');
      top.appendChild(el('span', 'sn', (it.n || '•') + '.'));
      top.appendChild(el('span', 'st', it.title));
      row.appendChild(top);
      if (it.sub) row.appendChild(el('div', 'ss', it.sub));
      if (it.url) {
        var u = el('div', 'su', String(it.url).replace(/^https?:\/\//, '').slice(0, 70));
        row.appendChild(u);
      }
      row.addEventListener('click', function (e) {
        if (e.target && e.target.tagName === 'BUTTON') return;
        if (selectedIs(it)) { clearSelection(key); return; }
        selectItem(it, key);
      });
      row.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectItem(it, key); }
      });
      if (on) row.appendChild(followButtons(it, key));
      list.appendChild(row);
    });
    sec.appendChild(list);
    h.appendChild(sec);
  }

  function renderReport(key) {
    var box = $('reportBox');
    box.innerHTML = '';
    var err = state.lastError[key];
    var r = state.reports[key];
    /* ① 작업 중이면 옛 결과를 그리지 않는다 — 무엇이 도는지·이전 결과가 어디 있는지 먼저 보여준다 */
    if (state.busy[key]) { renderWorkingCard(box, key); return; }
    if (!r) {
      if (err) renderFailureCard(box, key, err);
      else box.appendChild(el('div', 'small', '아직 지시한 결과가 없습니다. 위에서 부서를 고르고 한 줄 지시를 내려 보세요.'));
      return;
    }
    /* 🧠 기억 메모 응답 — 산출물 대신 이 부서가 기억한 줄을 보여준다 */
    if (r.memorized) {
      var mc = el('div', 'card');
      mc.appendChild(el('div', 'h-eyebrow', '🧠 이 부서가 기억했습니다'));
      var mm = el('div', 'hl', r.message || '기억해 뒀습니다.');
      mm.style.marginTop = '5px';
      mc.appendChild(mm);
      if ((r.memo || []).length) {
        var mu = el('ul');
        mu.style.cssText = 'margin:6px 0 0;padding-left:15px';
        r.memo.slice(0, 6).forEach(function (x) { var li = el('li', null, x.text); li.style.fontSize = '11.5px'; mu.appendChild(li); });
        mc.appendChild(mu);
      }
      mc.appendChild(el('div', 'small', '다음 지시부터 프롬프트에 항상 함께 전달됩니다. 오른쪽 🧠 기억 메모에서 지울 수 있습니다.'));
      box.appendChild(mc);
      return;
    }
    var rep = r.report || {};
    var h = el('div');
    /* 🧭 상단 요약 — 무엇이 핵심인가 / 확인 포인트 / 기준 검수 (한눈에) */
    renderResultTop(r, key, h);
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
    /* 🎯 목록이 있는 결과 — 행을 눌러 1개를 고르면 그 항목만 후속 지시 대상이 된다 */
    renderSelection(r, key, h);
    if (rep.actions && rep.actions.length) {
      var a = el('div', 'sec');
      a.appendChild(el('h4', null, '오늘 할 일'));
      var ua = el('ul');
      rep.actions.forEach(function (x) { ua.appendChild(el('li', null, '☐ ' + x)); });
      a.appendChild(ua); h.appendChild(a);
    }
    if (r.relayLine) h.appendChild(el('div', 'relayline', '🔁 ' + r.relayLine));
    if (r.picks && r.picks.length) reviewPickButtons(r, h);
    if (r.dept === 'content') photoButtons(Object.assign({ text: (rep.deliverable || {}).text, products: r.products, books: r.books }, r), h);
    if (r.mailTodos && r.mailTodos.length) mailTodoButtons(r.mailTodos, h);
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
      var typ = el('span', 'typ'); typ.textContent = (r.toolsUsed && r.toolsUsed.length) ? '🛠️ ' + r.toolsUsed.join(' · ') : (r.route === 'tool-calling' ? '🛠️ tool calling' : '');
      if (typ.textContent) { typ.style.marginLeft = 'auto'; typ.style.fontSize = '10px'; typ.style.color = 'var(--info)'; bar.appendChild(typ); }
      bar.appendChild(cb); bar.appendChild(tb);
      var sb = null;
      if (r.studio) {
        sb = el('button', 'sbtn', '📱 스튜디오로 열기');
        sb.type = 'button';
        sb.addEventListener('click', function () {
          openStudio({ studio: r.studio, title: rep.title, headline: rep.headline, text: (rep.deliverable || {}).text || '', books: r.books || [], dept: r.dept, request: r.request, cat: (r.artifact && r.artifact.cat) || '' });
        });
        bar.appendChild(sb);
      }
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
    renderToolBadge(r, h);
    renderQuickChips(r, key, h);
    /* 👍 좋아요 / 🔁 다시 — 모든 부서 결과 카드 하단 */
    renderResultFeedback(r, key, h);
    if (r.audit) {
      h.appendChild(el('div', 'audit', '수치 대조 ' + r.audit.supported + '/' + r.audit.total + (r.audit.unsupported && r.audit.unsupported.length ? ' · 자료에 없는 값: ' + r.audit.unsupported.join(', ') : ' · 모두 실측 자료에 있음')));
    }
    if (r.inserted) {
      if (r.inserted.ok && r.inserted.dry) {
        /* ⏳ 확인 대기 — 아직 저장 안 됨을 배지로 분명히, 버튼은 크게(400px 폭에서도 누를 수 있게) */
        var gate = el('div', 'card gold');
        gate.style.marginTop = '10px';
        gate.style.border = '2px solid #b45309';
        var badge = el('div', null, '⏳ 확인 대기 (아직 저장 안 됨)');
        badge.style.cssText = 'display:inline-block;background:#fef3c7;color:#92400e;border:1px solid #f59e0b;border-radius:999px;padding:5px 12px;font-weight:800;font-size:13px';
        gate.appendChild(badge);
        var line = r.inserted.repeatWeekly
          ? '🔁 매주 ' + (WD_KO[r.inserted.weekday] || '') + '요일 · 총 ' + r.inserted.count + '회 (' + r.inserted.dates[0] + ' ~ ' + r.inserted.dates[r.inserted.dates.length - 1] + ')' + (r.inserted.time ? ' · ' + r.inserted.time + (r.inserted.time2 ? '~' + r.inserted.time2 : '') : '')
          : '🗓️ ' + r.inserted.item.date + ' ' + (r.inserted.item.time || '시간 미정') + (r.inserted.item.time2 ? '~' + r.inserted.item.time2 : '') + ' · ' + r.inserted.item.title;
        var hl = el('div', 'hl', line);
        hl.style.marginTop = '8px';
        gate.appendChild(hl);
        if (r.inserted.repeatWeekly) {
          gate.appendChild(el('div', 'small', '첫날 ' + r.inserted.dates[0] + ' · ' + r.inserted.count + '회를 한 번에 넣습니다' + (r.inserted.title ? ' · ' + r.inserted.title : '') + (r.inserted.kind === 'todo' ? ' (할 일)' : ' (일정)')));
        } else {
          gate.appendChild(el('div', 'small', (r.inserted.item.title || '') + (r.inserted.kind === 'todo' ? ' (할 일)' : ' (일정)')));
        }
        if (r.inserted.memo) gate.appendChild(el('div', 'small', '📝 메모: ' + r.inserted.memo));
        var note = el('div', 'small', '아래 버튼을 누르면 업무 대시보드' + (state.bridge ? '와 구글 캘린더' : '') + '에 실제로 저장됩니다.');
        note.className = 'small gate-note';
        gate.appendChild(note);
        var gb = el('button', 'approve', '✅ 지금 대시보드·캘린더에 넣기');
        gb.type = 'button';
        gb.style.cssText = 'display:block;width:100%;margin-top:10px;padding:15px 12px;font-size:16px;font-weight:900;line-height:1.25';
        gb.addEventListener('click', function () { confirmInsert(r.inserted, gate, badge, gb, key); });
        gate.appendChild(gb);
        var gc = el('button', null, '취소');
        gc.type = 'button';
        gc.addEventListener('click', function () { gate.remove(); });
        gate.appendChild(gc);
        h.appendChild(gate);
        try { gate.scrollIntoView({ block: 'center' }); } catch (e) {}
      } else {
        var ins = el('div', 'small', r.inserted.ok ? '✅ 실제 저장 완료 — ' + r.inserted.message : '⚠️ ' + (r.inserted.errorDetail || '일정 등록 실패'));
        ins.style.color = r.inserted.ok ? 'var(--ok)' : 'var(--warn)';
        ins.style.marginTop = '6px';
        h.appendChild(ins);
      }
    }
    box.appendChild(h);
  }

  function renderBox() {
    var box = $('boxList');
    if (!box) return;
    box.innerHTML = '';
    renderBoxFilters();
    var all = state.artifacts || [];
    var items = boxItems();
    $('boxCount').textContent = items.length + '/' + all.length + '건 · 대기 ' + all.filter(artPending).length;
    if (!all.length) {
      box.appendChild(el('div', 'empty', '아직 산출물이 없습니다. 직원에게 지시하면 결과가 여기 쌓입니다.'));
      return;
    }
    if (!items.length) {
      box.appendChild(el('div', 'empty', '이 필터·검색에 맞는 산출물이 없습니다. [전체]를 눌러 보세요.'));
      return;
    }
    items.forEach(function (a) {
      var d = DEPT_BY[a.dept] || { icon: '🦊', short: '회사' };
      var card = el('div', 'art' + (artPending(a) ? ' pending' : ''));
      var h = el('div', 'art-h');
      h.appendChild(el('span', 'ic', d.icon));
      h.appendChild(el('span', 'tt', a.title || a.kind || '산출물'));
      h.appendChild(el('span', 'at', relTime(a.at)));
      card.appendChild(h);
      var meta = el('div', 'meta');
      meta.appendChild(el('span', 'tag cat', catLabelOf(a)));
      meta.appendChild(el('span', 'tag', a.kind || '보고'));
      var bg = artBadge(a);
      meta.appendChild(el('span', 'tag ' + bg.cls, bg.txt));
      if (a.feedback && (a.feedback.up || a.feedback.down)) meta.appendChild(el('span', 'tag', '👍' + (a.feedback.up || 0) + ' 👎' + (a.feedback.down || 0)));
      card.appendChild(meta);
      if (a.headline) card.appendChild(el('div', 'hl', a.headline));
      /* ⏳ 등록 대기 — 무엇을 어디에 넣는지 카드에서 바로 보이게 */
      if (a.pendingPayload) {
        var pl = el('div', 'small', payloadLine(a.pendingPayload));
        pl.style.cssText = 'margin-top:5px;color:' + (artReady(a) ? 'var(--warn)' : 'var(--ok)') + ';font-weight:700';
        card.appendChild(pl);
        if (a.applyResult && a.applyResult.google && a.applyResult.google.ok === false) {
          var gErr = el('div', 'small', '⚠️ 구글 캘린더 전달 실패 — 브릿지 설정을 확인하세요(업무 대시보드엔 저장됨)');
          gErr.style.color = 'var(--warn)';
          card.appendChild(gErr);
        }
      }
      if (a.factErrors && a.factErrors.length) {
        var fe = el('div', 'small', '⚠️ 자료원 ' + a.factErrors.length + '곳 응답 없음 — ' + a.factErrors.slice(0, 2).join(' / '));
        fe.style.color = 'var(--muted)';
        card.appendChild(fe);
      }
      if (a.picks && a.picks.length) reviewPickButtons(a, card);
      if (a.dept === 'content') photoButtons(a, card);
      var acts = el('div', 'acts');
      if (artReady(a)) {
        var ap = el('button', 'approve', '✅ 지금 대시보드·캘린더에 넣기');
        ap.type = 'button';
        ap.style.cssText = 'padding:11px 12px;font-size:12.5px;font-weight:900';
        ap.addEventListener('click', function () {
          applyArtifact(a, ap, function (r) {
            ap.textContent = '✅ 실제 저장 완료';
            if (bg && bg.txt.indexOf('⏳') === 0) { bg.txt = '✅ 실제 저장 완료'; }
          });
        });
        acts.appendChild(ap);
      }
      if (a.status === 'pending' && !artReady(a)) {
        var apv = el('button', 'approve', '✅ 승인');
        apv.type = 'button';
        apv.addEventListener('click', function () { approve(a.id); });
        acts.appendChild(apv);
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
      var ho = el('button', 'collab', '🤝 부서 넘기기');
      ho.type = 'button';
      ho.addEventListener('click', function () { handoffModal(a); });
      acts.appendChild(ho);
      var del = el('button', null, '✕');
      del.type = 'button'; del.title = '산출물 지우기';
      del.addEventListener('click', function () { removeArtifact(a.id); });
      acts.appendChild(del);
      card.appendChild(acts);
      var fv = voteOf(a);
      var fb = el('div', 'fbrow');
      var up = el('button', 'fb up', '👍 ' + (fv.up || 0));
      up.type = 'button'; up.title = '좋았어요 — 이 방향으로 더';
      up.addEventListener('click', function () { sendFeedback(a, 'up'); });
      var dn = el('button', 'fb down', '👎 ' + (fv.down || 0));
      dn.type = 'button'; dn.title = '아쉬워요 — 한 줄 사유가 그 부서 고정 지침이 됩니다';
      dn.addEventListener('click', function () { sendFeedback(a, 'down'); });
      fb.appendChild(up); fb.appendChild(dn);
      card.appendChild(fb);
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
      var pend = (state.artifacts || []).filter(artPending);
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
    renderCounters(); renderPills(); renderHead(); renderReport(state.sel); renderBox(); renderTele(); renderSelectedChip(); renderManuals();
  }

  /* ────────────────────────── 탭 선택 ────────────────────────── */
  function switchTab(tab) {
    state.tab = tab;
    ['ask', 'box', 'tele', 'log', 'manual'].forEach(function (k) {
      var t = $('tab-' + k), p = $('pane-' + k);
      if (!t || !p) return;
      var on = k === tab;
      t.setAttribute('aria-selected', String(on));
      p.classList.toggle('hidden', !on);
    });
    if (tab === 'box') loadArtifacts();
    if (tab === 'tele' && !state.schedule) loadSchedule();
    if (tab === 'manual') renderManuals();
  }

  function selectDept(key, withBubble) {
    if (state.sel !== key) state.selected = null;
    state.sel = key;
    renderAll();
    if (withBubble) showBubbleWin(key, 15000);
    else if (state.bubble) showBubbleWin(key, 12000);
    if (state.tab !== 'ask') switchTab('ask');
    beep(640, .05);
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 4. 동작
   * ══════════════════════════════════════════════════════════════════════ */
  var doneTimers = {};
  function setStatus(key, st) {
    state.status[key] = st;
    if (st === 'done') {
      /* ✅ 완료는 초록으로 12초 보여주고 승인 대기/대기로 돌아간다 */
      if (doneTimers[key]) clearTimeout(doneTimers[key]);
      doneTimers[key] = setTimeout(function () {
        doneTimers[key] = null;
        if (state.status[key] !== 'done') return;
        var hasPending = (state.artifacts || []).some(function (a) { return a.dept === key && artPending(a); });
        state.status[key] = hasPending ? 'appr' : 'idle';
        paintStatus();
      }, 12000);
    } else if (doneTimers[key]) { clearTimeout(doneTimers[key]); doneTimers[key] = null; }
    paintStatus();
  }

  /* 상태가 바뀌면 상단 카운터·부서 알약·부서 카드·말풍선을 한 번에 다시 그린다 */
  function paintStatus() {
    if (cwrap) { try { cwrap.setAttribute('data-st', JSON.stringify(state.status)); } catch (e) {} }
    renderCounters(); renderPills();
    if (state.sel) renderHead();
    if (state.bubble) renderBubbleWin();
  }

  function runTask(extra) {
    var key = state.sel;
    var task = String($('taskInput').value || '').trim();
    if (task.length < 2) { toast('지시할 내용을 2자 이상 적어 주세요.', '⚠️'); $('taskInput').focus(); return; }
    if (state.busy[key]) { toast('이 직원은 지금 작업 중입니다.', '⏳'); return; }
    if (state.batch) { toast('배치가 도는 중입니다 — 끝나면 다시 지시하세요.', '🧩'); return; }
    if (!(extra && (extra.force || extra.confirmAction)) && maybeBatch(task, key)) return;
    /* 🧠 직접 타이핑한 지시만 AI 의도 라우터 대상(칩·빌더·루틴은 즉시 규칙) */
    extra = extra || {};
    if (!extra.confirmAction) { extra.natural = !!state.typed; state.typed = false; }
    runTaskNow(task, key, extra);
  }

  /* 대량 지시인지 먼저 본다 — 1단계로 대상 목록만 뽑고, 고르면 N건 순차 실행 */
  function maybeBatch(task, key) {
    var cnt = task.match(/(\d{1,2})\s*(권|건|개|편)/);
    var multi = /(각|하나씩|산출물|나눠|딥서치|배치|전부|모두)/.test(task);
    if (!cnt || !multi || Number(cnt[1]) < 2) return false;
    if (!/(도서|책|체험단|목록|대상)/.test(task)) return false;
    toast('대상 목록을 먼저 뽑는 중…', '🧩');
    post({ action: 'plan', dept: key, task: task }, 25000).then(function (r) {
      if (r && r.ok && r.total > 1) showPlanModal(r, task, key);
      else { if (r && !r.ok && r.message) log('warn', '분할 계획 없음 — 1건으로 실행: ' + r.message); runTaskNow(task, key, { force: true }); }
    });
    return true;
  }

  /* ── 작업 회차(jobId) — 늦게 도착한 옛 응답이 새 작업을 덮지 못하게 한다 ── */
  function beginJob(key, task, opts) {
    state.jobSeq = (state.jobSeq || 0) + 1;
    var jobId = key + '-' + state.jobSeq;
    state.jobId[key] = jobId;
    state.resultJob[key] = '';
    state.busy[key] = true;
    state.lastTask[key] = task;
    state.lastTaskAt[key] = Date.now();
    /* 🔁 방금 끝난 결과는 prev 로 옮겨 둔다 — 화면(이번 결과)에는 새 응답만 남긴다 */
    if (state.reports[key] && !(opts && opts.keepReport)) {
      state.prevReport[key] = state.reports[key];
      state.prevAt[key] = state.resultAt[key] || Date.now();
    }
    state.resultAt[key] = 0;
    state.lastResult[key] = '';
    if (!(opts && opts.keepReport)) state.reports[key] = null;
    if (!(opts && opts.keepError)) { state.lastError[key] = ''; state.lastErrorAt[key] = 0; }
    return jobId;
  }
  function isCurrentJob(key, jobId) { return state.jobId[key] === jobId; }

  function runTaskNow(task, key, extra) {
    var d = DEPT_BY[key];
    var modeWanted = (extra && extra.mode) || state.mode;
    var isCont = modeWanted === 'continue';
    var jobId = beginJob(key, task, { keepReport: isCont, keepError: isCont });
    setStatus(key, 'work');
    renderReport(key);
    showBubbleWin(key, 120000);
    $('runBtn').disabled = true;
    log('req', '[' + d.name + '] ' + (state.mode === 'continue' ? '이어서' : '새 작업') + ' 지시: ' + task);
    var t0 = Date.now();
    var body = { action: 'write', dept: key, task: task, rules: state.rules[key] || '', mode: modeWanted };
    /* 🎯 고른 항목이 있으면 어떤 지시든 함께 보낸다 — 서버가 그 항목만 대상으로 도구를 실행한다 */
    var selNow = (extra && extra.selectedItem) || (state.toolReady === false ? null : state.selected);
    if (selNow) {
      body.selectedItem = {
        n: selNow.n, kind: selNow.kind, title: selNow.title, sub: selNow.sub,
        url: selNow.url, data: selNow.data, dept: selNow.dept
      };
      log('req', '🎯 선택 항목 전달 — ' + String(selNow.title).slice(0, 40));
    }
    if (modeWanted === 'continue') {
      var prev = state.reports[key];
      if (prev && prev.report) {
        body.context = '■ 직전 결과: ' + (prev.report.title || '') + '\n' + (prev.report.headline || '') + '\n\n' +
          (prev.report.sections || []).map(function (s) { return s.heading + '\n' + (s.bullets || []).join('\n'); }).join('\n\n') +
          (prev.report.deliverable ? '\n\n' + prev.report.deliverable.text : '');
      }
    }
    if (state.handoff && state.handoff.dept === key) body.context = state.handoff.context;
    if (extra && extra.q) body.q = String(extra.q).slice(0, 40);   /* 🔎 후보 카드의 정확한 상품명 */
    /* ☑ 체크박스로 고른 후보들 — 서버가 이 목록만 딥서치한다 */
    if (extra && extra.candidates && extra.candidates.length) {
      body.candidates = extra.candidates.slice(0, 6).map(function (c) { return { title: String(c.title || '').slice(0, 120), link: String(c.link || '').slice(0, 300), kind: String(c.kind || '').slice(0, 8) }; });
    }
    /* 🛍️ 체험단 빠른 조건 토글이 만든 지시문이면 구조화 필터도 함께 보낸다(서버가 이중 반영) */
    if (key === 'review' && state.rvAuto) {
      body.filters = { type: RV.type === 'delivery' ? '배송형' : '', faceFree: RV.face === 'off', area: RV.area === 'dongtan' ? '동탄' : '', n: RV.n };
    }
    if (extra && extra.confirmAction) body.confirmAction = true;
    if (extra && extra.natural != null) body.natural = !!extra.natural;
    clearSlow();
    slowTimer = setTimeout(function () { if (state.busy[key]) showSlowNotice(key); }, 25000);
    post(body, 80000).then(function (r) {
      if (!isCurrentJob(key, jobId)) {
        log('warn', '[' + d.name + '] 늦게 도착한 이전 응답을 무시했습니다(회차 ' + jobId + ').');
        return;
      }
      state.busy[key] = false;
      $('runBtn').disabled = false;
      clearSlow();
      /* 🧠 기억해 둬 — 산출물 없이 메모만 남긴 응답 */
      if (r && r.ok && (r.action === 'company_memo' || r.memoSaved)) {
        state.reports[key] = { memorized: true, message: r.message || '기억해 뒀습니다.', memo: r.memo || [] };
        state.lastError[key] = '';
        state.lastErrorAt[key] = 0;
        state.memo = state.memo || {};
        if (r.memo) state.memo[key] = r.memo;
        renderMemos();
        setStatus(key, 'done');
        state.lastResult[key] = r.message || '기억해 뒀습니다.';
        state.resultJob[key] = jobId;
        state.resultAt[key] = Date.now();
        renderBubbleWin();
        showBubbleWin(key, 14000);
        toast(r.message || '기억해 뒀습니다.', '🧠');
        log('ok', '[' + d.name + '] 기억 메모 저장 — ' + (r.message || ''));
        renderReport(key);
        beep(760, .06);
        return;
      }
      if (r && r.ok) {
        state.reports[key] = r;
        state.lastError[key] = '';
        state.lastErrorAt[key] = 0;
        state.handoff = null;
        state.lastInsert = state.lastInsert || {};
        if (r.inserted && r.inserted.item) state.lastInsert[key] = r.inserted.item;
        setStatus(key, 'done');
        state.lastResult[key] = (r.report && (r.report.headline || r.report.title)) || '완료했습니다.';
        state.resultJob[key] = jobId;
        state.resultAt[key] = Date.now();
        renderBubbleWin();
        showBubbleWin(key, 14000);
        toast(d.short + ' 완료 · ' + (Math.round((Date.now() - t0) / 100) / 10) + '초', '✅');
        log('ok', '[' + d.name + '] 완료 ' + Math.round((Date.now() - t0) / 100) / 10 + 's · 수치대조 ' + (r.audit ? r.audit.supported + '/' + r.audit.total : '-') + (r.relayLine ? ' · ' + r.relayLine : ''));
        if (r.inserted && r.inserted.ok && !r.inserted.dry) log('ok', '일정 등록: ' + r.inserted.message);
        if (r.inserted && r.inserted.ok && r.inserted.dry) log('warn', '일정 확인 대기: ' + r.inserted.message);
        if (r.inserted && !r.inserted.ok) log('warn', '일정 등록 실패: ' + (r.inserted.errorDetail || ''));
        beep(880, .07);
      } else {
        /* ⚠️ 실패 — 옛 결과를 '이번 답'처럼 남기지 않는다(2026-12-04 사용자 지적) */
        state.reports[key] = null;
        state.lastError[key] = errText(r);
        state.lastErrorAt[key] = Date.now();
        state.resultJob[key] = jobId;
        state.resultAt[key] = Date.now();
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
    var jobId = beginJob('content', task);
    setStatus('content', 'work');
    renderReport('content');
    showBubbleWin('content', 90000);
    post({ action: 'write', dept: 'content', task: task, context: ctx, rules: state.rules.content || '' }, 80000).then(function (r) {
      if (!isCurrentJob('content', jobId)) return;
      state.busy.content = false;
      if (r && r.ok) {
        state.reports.content = r;
        state.lastResult.content = (r.report && (r.report.headline || r.report.title)) || '완료했습니다.';
        state.lastError.content = '';
        state.lastErrorAt.content = 0;
        state.resultJob.content = jobId;
        state.resultAt.content = Date.now();
        setStatus('content', 'idle');
        showBubbleWin('content', 14000);
        toast('콘텐츠팀 원고 완성', '✅');
        log('ok', '[콘텐츠] 협업 원고 완료' + (picks ? ' (' + picks + '번)' : ''));
      } else {
        state.lastError.content = errText(r);
        state.lastErrorAt.content = Date.now();
        state.resultJob.content = jobId;
        state.resultAt.content = Date.now();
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
        /* 🔄 부서별 최근 산출물 — 새로고침 뒤 말풍선이 '아직 지시 없음' 대신 최근 결과를 보여준다 */
        var last = {};
        state.artifacts.forEach(function (a) {
          if (!a || !a.dept) return;
          var prev = last[a.dept];
          if (!prev || String(a.at || '') > String(prev.at || '')) last[a.dept] = a;
        });
        state.lastArt = last;
        state.artifacts.forEach(function (a) {
          if (artPending(a) && a.dept && state.status[a.dept] === 'idle') state.status[a.dept] = 'appr';
        });
        DEPTS.forEach(function (d) {
          var has = state.artifacts.some(function (a) { return a.dept === d.key && artPending(a); });
          if (has && state.status[d.key] === 'idle') state.status[d.key] = 'appr';
          if (!has && state.status[d.key] === 'appr') state.status[d.key] = 'idle';
        });
        renderCounters(); renderBox(); renderPills();
        if (state.bubble) renderBubbleWin();
        if (state.tab === 'ask') renderHead();
      } else if (r) log('warn', '산출물함: ' + errText(r));
    });
  }

  function loadOffice(silent) {
    if (!silent) log('req', 'office — 8부서 실측 카드 요청');
    var t0 = Date.now();
    return post({ action: 'office' }, 45000).then(function (r) {
      if (r && r.ok) {
        state.desks = r.desks || {};
        state.officeAt = r.generatedAtKst || stamp();
        state.connOk = true;
        state.connErr.office = null;
        clearResolvedNetErrors();
        DEPTS.forEach(function (d) {
          if (state.status[d.key] === 'idle' || state.status[d.key] === 'appr') {
            state.status[d.key] = ((state.desks[d.key] || {}).error) ? 'bad' : (state.status[d.key] === 'appr' ? 'appr' : 'idle');
          }
        });
        renderAll();
        log('ok', 'office 완료 ' + Math.round((Date.now() - t0) / 100) / 10 + 's · 8부서');
        if (!silent) toast('실측 카드를 갱신했습니다.', '↻');
      } else {
        state.connErr.office = { at: Date.now(), text: errText(r) };
        log('err', 'office 실패: ' + errText(r));
        if (!silent) toast(errText(r), '⚠️');
      }
      renderCounters();
    });
  }

  function loadMorning(silent) {
    var bar = $('mbar');
    bar.classList.add('busy');
    return post({ action: 'morning' }, 30000).then(function (r) {
      bar.classList.remove('busy');
      if (!r || !r.ok) {
        state.connErr.morning = { at: Date.now(), text: errText(r) };
        $('mDate').textContent = '요약 실패 — ' + errText(r);
        log('err', 'morning: ' + errText(r));
        renderCounters();
        return;
      }
      state.connOk = true;
      state.connErr.morning = null;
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
      renderCounters();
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
      state.selected = null;
      state.lastError[state.sel] = '';
      state.lastErrorAt[state.sel] = 0;
      renderSelectedChip();
      renderReport(state.sel);
      toast('새 작업 — 이전 맥락·선택·오류 없이 시작합니다.', '🔄');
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
      if (r && r.ok) { toast('고정 지침을 저장했습니다. 다음 작업부터 반영됩니다.', '📌'); log('ok', '고정 지침 저장 ' + key + ': ' + v.slice(0, 40)); loadMemos(); }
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

  /* 🧹 스튜디오 핸드오프 청소 — 리서치팀의 내부 점검 문장(정합성·확보 건수·부족분·타 품번)이
     그대로 '참고 자료'로 넘어가 스튜디오가 독자용 글이 아니라 점검 보고서를 쓰던 문제(2026-12-04).
     · 넘기는 것: 제품명·가격·판매처·스펙, 블로그/자료에서 확인된 핵심 내용(요약·시사점).
     · 빼는 것: 검색 결과 건수·정합성·필터링·부족분·확인 범위·출처 링크 같은 내부 메타. */
  var HANDOFF_META_RE = /정합성|확인\s*범위|요청한?.{0,24}(?:건|개|편)\s*중|부족분|임의로\s*(?:데이터|생성|채우)|타\s*제품|다른\s*품번|품번|필터링|노이즈|본문\s*미확인|블로그\s*검색\s*결과|수집된\s*블로그|접근\s*제한/;
  var HANDOFF_META_HEAD_RE = /^(?:[■#\s]*\d?[.)]?\s*)?(확인\s*범위|출처\s*링크|동일\s*상품\s*블로그|경쟁\s*블로그\s*딥서치|검색\s*결과|블로그\s*검색)/;
  function handoffClean(text) {
    var lines = String(text || '').split('\n'), out = [], skip = 0;
    lines.forEach(function (line) {
      var t = String(line || '').trim();
      if (!t) { out.push(''); return; }
      if (/^#{1,4}\s+/.test(t)) {
        var head = t.replace(/^#+\s+/, '');
        if (HANDOFF_META_HEAD_RE.test(head)) { skip = 1; return; }
        skip = 0; out.push(line); return;
      }
      if (skip) return;
      if (/^\[.*(?:블로그|검색 결과).*\]$/.test(t)) return;
      if (HANDOFF_META_RE.test(t)) return;
      out.push(line);
    });
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  function handoffCleanTitle(t) {
    return String(t || '')
      .replace(/\s*(?:및|와|과)?\s*블로그\s*검색\s*결과\s*(?:점검|분석|정리)/g, '')
      .replace(/\s*(?:및|와|과)?\s*검색\s*결과\s*정합성\s*점검/g, '')
      .replace(/\s*상위\s*블로그\s*딥서치\s*리포트/g, '')
      .replace(/\s*실무\s*보고서/g, '')
      .replace(/\s*정합성\s*점검/g, '')
      .replace(/\s{2,}/g, ' ').replace(/[\s,·]+$/, '').trim();
  }
  /* 스튜디오는 URL 로 초안을 넘긴다 — localStorage.fox_studio_handoff 에 제목·본문·6컷을 저장 */
  function openStudio(a) {
    var rep = a.report || {};
    var text = a.text || '';
    var body = handoffClean(text);
    /* 본문이 메타뿐이라 거의 비었으면 보고서 섹션의 팩트만 골라 다시 세운다 */
    if (body.length < 120 && (rep.sections || []).length) {
      body = handoffClean((rep.sections || []).map(function (sec) {
        var head = String((sec && sec.heading) || '').trim();
        if (!head || HANDOFF_META_HEAD_RE.test(head)) return '';
        var bl = ((sec && sec.bullets) || []).filter(function (x) { return x && !HANDOFF_META_RE.test(String(x)); });
        return bl.length ? '■ ' + head + '\n' + bl.map(function (x) { return '· ' + String(x); }).join('\n') : '';
      }).filter(Boolean).join('\n\n'));
    }
    var shots = [];
    var secs = rep.sections || [];
    var shortSec = secs.filter(function (s) { return /쇼츠|대본|장면|훅/.test(s.heading || ''); })[0];
    if (shortSec) shots = (shortSec.bullets || []).slice(0, 6);
    if (!shots.length) {
      shots = String(body).split('\n').filter(function (l) { return l.trim().length > 2; }).slice(0, 6);
    }
    var payload = {
      v: 2, at: new Date().toISOString(),
      /* 🧹 부서·카테고리·지시문을 함께 넘긴다 — 스튜디오가 이 값으로 '증시 초안인지 생활 초안인지'를
         판단해 ✍️ 생활·수익으로 갈지 정한다(2026-12-03). 없으면 예전처럼 증시 화면에 그대로 얹혀
         야간선물 기준선 같은 시황 값이 생활 글에 섞인다. */
      dept: a.dept || '', cat: a.cat || '', catLabel: a.catLabel || '',
      kind: a.kind || '', request: a.request || '',
      title: handoffCleanTitle((rep.title || a.title || '').replace(/^\[폭스기자\]\s*/, '')),
      headline: HANDOFF_META_RE.test(String(rep.headline || a.headline || '')) ? '' : (rep.headline || a.headline || ''),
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
    a = Object.assign({}, a);
    if (!a.picks && a.data && a.data.picks) a.picks = a.data.picks;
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
    if (a.relayLine) {
      var rl = el('div', 'relayline', '🔁 ' + a.relayLine);
      h.appendChild(rl);
    }
    (a.relay || []).forEach(function (r) {
      if (r && r.label) h.appendChild(el('div', 'small', ' · ' + (r.icon || '•') + ' ' + r.label));
    });
    if (a.picks && a.picks.length) reviewPickButtons(a, h);
    if (a.dept === 'content') photoButtons(a, h);
    if (a.mailTodos && a.mailTodos.length) mailTodoButtons(a.mailTodos, h);
    if (a.pendingPayload) {
      var pbox = el('div', 'card gold');
      pbox.style.marginTop = '8px';
      pbox.appendChild(el('div', 'h-eyebrow', artApplied(a) ? '✅ 실제 저장 완료' : '⏳ 일정 등록 대기'));
      pbox.appendChild(el('div', 'hl', payloadLine(a.pendingPayload)));
      if (a.pendingPayload.memo) pbox.appendChild(el('div', 'small', '📝 메모: ' + a.pendingPayload.memo));
      if (artReady(a)) {
        var pbtn = el('button', 'approve', '✅ 지금 대시보드·캘린더에 넣기');
        pbtn.type = 'button';
        pbtn.style.cssText = 'display:block;width:100%;margin-top:8px;padding:13px 10px;font-size:14px;font-weight:900';
        pbtn.addEventListener('click', function () {
          applyArtifact(a, pbtn, function () { pbtn.textContent = '✅ 실제 저장 완료'; pbtn.disabled = true; });
        });
        pbox.appendChild(pbtn);
      }
      h.appendChild(pbox);
    }
    if (a.text) {
      var dv = el('div', 'dv');
      dv.appendChild(el('pre', null, a.text));
      h.appendChild(dv);
    }
    var fbm = el('div', 'fbrow');
    var fv2 = voteOf(a);
    var up2 = el('button', 'fb up', '👍 ' + (fv2.up || 0));
    up2.type = 'button';
    up2.addEventListener('click', function () { sendFeedback(a, 'up'); });
    var dn2 = el('button', 'fb down', '👎 ' + (fv2.down || 0));
    dn2.type = 'button';
    dn2.addEventListener('click', function () { sendFeedback(a, 'down'); });
    fbm.appendChild(up2); fbm.appendChild(dn2);
    h.appendChild(fbm);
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
          g.appendChild(el('div', 'dayev')).appendChild(el('span', 'tx', '✉️ ' + x.subject + ' — ' + x.from));
        });
        var IMP = /(당첨|선정|결제|결재|청구|납부|예약|배송|출고|도착|승인|반려|서류|제출|마감|만료|갱신|환불|취소\s*확정)/;
        var todos = (m.google.mails || []).filter(function (x) { return IMP.test(String(x.subject || '') + ' ' + String(x.snippet || '')); })
          .map(function (x) { return { subject: x.subject, from: x.from, date: x.date, todo: x.subject }; });
        mailTodoButtons(todos, g);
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
  /* ══════════════════════════════════════════════════════════════════════
   * 5. v5 — 산출물 필터·피드백·부서 넘기기 · 배치 큐 · 일일 루틴 · 25초 안내
   * ══════════════════════════════════════════════════════════════════════ */
  var CATS = [
    { key: 'all', label: '전체' },
    { key: 'shop', label: '🛒 쇼핑' }, { key: 'book', label: '📚 도서' },
    { key: 'deep', label: '🔍 딥서치' }, { key: 'battery', label: '🔋 배터리' },
    { key: 'stock', label: '📈 증시' }, { key: 'review', label: '🛍️ 체험단' },
    { key: 'secretary', label: '🗓️ 비서' }, { key: 'content', label: '✍️ 콘텐츠' },
    { key: 'meeting', label: '🤝 합의안' }, { key: 'game', label: '🎮 게임' }, { key: 'ops', label: '⚙️ 운영' }
  ];
  var CAT_BY = {};
  CATS.forEach(function (c) { CAT_BY[c.key] = c; });

  function catLabelOf(a) {
    if (a && a.catLabel) return a.catLabel;
    var k = a && a.cat;
    if (k && CAT_BY[k]) return CAT_BY[k].label;
    var d = a && a.dept;
    return d === 'review' ? '🛍️ 체험단' : d === 'economy' ? '📈 증시' : d === 'secretary' ? '🗓️ 비서'
      : d === 'research' ? '🔍 딥서치' : d === 'content' ? '✍️ 콘텐츠' : d === 'game' ? '🎮 게임' : d === 'meeting' ? '🤝 합의안' : '⚙️ 운영';
  }
  function catKeyOf(a) {
    if (a && a.cat) return a.cat;
    var d = a && a.dept;
    return d === 'review' ? 'review' : d === 'economy' ? 'stock' : d === 'secretary' ? 'secretary'
      : d === 'research' ? 'deep' : d === 'content' ? 'content' : d === 'game' ? 'game' : 'ops';
  }

  function renderBoxFilters() {
    var box = $('boxFilters');
    if (!box) return;
    box.innerHTML = '';
    var items = state.artifacts || [];
    CATS.forEach(function (c) {
      var n = c.key === 'all' ? items.length : items.filter(function (a) { return catKeyOf(a) === c.key; }).length;
      if (c.key !== 'all' && !n) return;
      var b = el('button', 'fchip', c.label + (c.key === 'all' ? ' ' + n : ' ' + n));
      b.type = 'button';
      b.setAttribute('aria-pressed', String(state.boxFilter === c.key));
      b.addEventListener('click', function () { state.boxFilter = c.key; lsSet('foxco3.boxFilter', c.key); renderBox(); });
      box.appendChild(b);
    });
  }

  function boxItems() {
    var items = (state.artifacts || []).slice();
    if (state.boxFilter !== 'all') items = items.filter(function (a) { return catKeyOf(a) === state.boxFilter; });
    var q = String(state.boxQ || '').trim().toLowerCase();
    if (q) {
      items = items.filter(function (a) {
        return [a.title, a.headline, a.text, a.kind, a.request, catLabelOf(a)].join(' ').toLowerCase().indexOf(q) >= 0;
      });
    }
    return items;
  }

  /* 👍/👎 저장은 브라우저에도 남겨 두고(서버 실패 시 표시 유지), 서버가 성공하면 그 값이 진실이다 */
  function voteOf(a) {
    if (a && a.feedback && (a.feedback.up || a.feedback.down)) return a.feedback;
    return state.votes[a.id] || { up: 0, down: 0 };
  }
  function sendFeedback(a, vote) {
    var run = function (note) {
      post({ action: 'feedback', id: a.id, vote: vote, note: note || '' }, 20000).then(function (r) {
        if (r && r.ok) {
          state.votes[a.id] = (r.item && r.item.feedback) || { up: 0, down: 0 };
          lsSet('foxco3.votes', JSON.stringify(state.votes));
          if (vote === 'down' && note) toast('👎 사유를 ' + ((DEPT_BY[a.dept] || {}).short || '부서') + ' 고정 지침에 넣었습니다.', '📌');
          else toast(vote === 'up' ? '👍 기록했습니다.' : '👎 기록했습니다.', vote === 'up' ? '👍' : '👎');
          log('ok', '피드백 ' + vote + ' · ' + (a.title || '').slice(0, 30) + (note ? ' · ' + note : ''));
        } else {
          state.votes[a.id] = voteOf(a);
          toast(errText(r), '⚠️');
        }
        loadArtifacts();
      });
    };
    if (vote === 'up') return run('');
    var body = $('modalBody');
    body.innerHTML = '';
    var c = el('div', 'card');
    c.appendChild(el('div', 'h-eyebrow', '👎 어디가 아쉬웠나요? — 한 줄이면 다음 작업이 달라집니다'));
    c.appendChild(el('div', 'small', '입력한 사유는 ' + ((DEPT_BY[a.dept] || {}).short || '해당 부서') + '의 📌 고정 지침에 자동으로 쌓입니다.'));
    var ta = el('textarea');
    ta.rows = 2; ta.maxLength = 180;
    ta.placeholder = '예: 수치 근거가 빠졌어 · 소제목이 너무 길어 · 신청 한마디가 상투적이야';
    ta.style.marginTop = '7px';
    c.appendChild(ta);
    var acts = el('div', 'acts');
    var go = el('button', 'approve', '👎 저장하고 지침에 반영');
    go.type = 'button';
    go.addEventListener('click', function () { var v = String(ta.value || '').trim(); $('modal').classList.add('hidden'); run(v); });
    var no = el('button', null, '그냥 닫기');
    no.type = 'button';
    no.addEventListener('click', function () { $('modal').classList.add('hidden'); });
    acts.appendChild(go); acts.appendChild(no);
    c.appendChild(acts);
    body.appendChild(c);
    $('modalTitle').textContent = '👎 피드백';
    $('modalSub').textContent = (a.title || '') + ' · ' + relTime(a.at);
    $('modalCopy').onclick = function () { copyText(a.text || '', '복사했습니다.'); };
    $('modal').classList.remove('hidden');
    setTimeout(function () { try { ta.focus(); } catch (e) {} }, 60);
  }

  /* 🤝 다른 부서로 넘기기 — 번호 체크 + 추가 지시 */
  var HANDOFF = [
    { key: 'research', label: '🔍 리서치' }, { key: 'content', label: '✍️ 콘텐츠' },
    { key: 'economy', label: '📈 증시' }, { key: 'review', label: '🛍️ 체험단' }, { key: 'secretary', label: '🗓️ 비서' }
  ];
  function handoffModal(a) {
    var body = $('modalBody');
    body.innerHTML = '';
    var card = el('div', 'card');
    card.appendChild(el('div', 'h-eyebrow', '🤝 다른 부서로 넘기기'));
    card.appendChild(el('div', 'small', '넘길 부서를 고르고, 필요하면 번호와 추가 지시를 적으세요.'));
    var dep = 'research';
    var row = el('div', 'inline');
    row.style.marginTop = '7px';
    row.style.gap = '5px';
    HANDOFF.forEach(function (h) {
      var b = el('button', 'sbtn', h.label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(dep === h.key));
      b.style.padding = '4px 8px';
      var paint = function () {
        Array.prototype.forEach.call(row.children, function (x) { x.style.borderColor = ''; x.style.background = ''; });
        b.style.borderColor = 'var(--fox)'; b.style.background = 'var(--foxSoft)';
      };
      b.addEventListener('click', function () { dep = h.key; paint(); });
      row.appendChild(b);
      if (h.key === dep) paint();
    });
    card.appendChild(row);
    var items = numberedItems(a);
    var picked = {};
    if (items.length) {
      var list = el('div');
      list.style.cssText = 'margin-top:8px;display:flex;flex-direction:column;gap:4px;max-height:190px;overflow:auto';
      items.forEach(function (it) {
        var lab = el('label');
        lab.style.cssText = 'display:flex;gap:7px;align-items:flex-start;padding:4px 7px;border-radius:8px;background:var(--panel2);border:1px solid var(--line);cursor:pointer';
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.addEventListener('change', function () { picked[it.n] = cb.checked; });
        lab.appendChild(cb);
        lab.appendChild(el('span', 'small', it.n + '. ' + it.text));
        list.appendChild(lab);
      });
      card.appendChild(list);
    }
    var ta = el('textarea');
    ta.rows = 2; ta.maxLength = 300;
    ta.placeholder = '추가 지시 (예: 이 중 2번만 쇼츠 대본으로 · 표로 비교해줘)';
    ta.style.marginTop = '7px';
    card.appendChild(ta);
    var acts = el('div', 'acts');
    var go = el('button', 'approve', '➡️ 그 부서로 넘기기');
    go.type = 'button';
    go.addEventListener('click', function () {
      var sel = Object.keys(picked).filter(function (k) { return picked[k]; }).map(Number).sort(function (x, y) { return x - y; }).join(', ');
      var extra = String(ta.value || '').trim();
      $('modal').classList.add('hidden');
      handoffRun(a, dep, sel, extra);
    });
    var no = el('button', null, '취소');
    no.type = 'button';
    no.addEventListener('click', function () { $('modal').classList.add('hidden'); });
    acts.appendChild(go); acts.appendChild(no);
    card.appendChild(acts);
    body.appendChild(card);
    $('modalTitle').textContent = '🤝 부서 넘기기';
    $('modalSub').textContent = (a.title || '') + ' · ' + shortAt(a.at);
    $('modalCopy').onclick = function () { copyText(a.text || '', '복사했습니다.'); };
    $('modal').classList.remove('hidden');
  }

  function handoffRun(a, dep, picks, extra) {
    var d = DEPT_BY[dep] || {};
    var ctx = '■ 넘겨받은 산출물 [' + ((DEPT_BY[a.dept] || {}).name || a.dept) + '] ' + (a.title || '') + '\n' + (a.headline || '') + '\n\n' + String(a.text || '').slice(0, 3600);
    var task = (extra || '이 산출물을 이어받아 정리해줘') + (picks ? ' · ' + picks + '번 항목만' : '');
    state.sel = dep;
    switchTab('ask');
    renderAll();
    $('taskInput').value = task;
    state.handoff = { dept: dep, task: task, context: ctx };
    toast(d.short + '에 넘길 준비가 됐습니다. [🚀 지시 실행]을 누르면 맥락과 함께 실행합니다.', '🤝');
    log('ok', '부서 넘기기 → ' + (d.name || dep) + (picks ? ' (' + picks + '번)' : '') + (extra ? ' · ' + extra : ''));
  }

  /* 📋 네이버 서식 복사 — 외부 <img>·마크다운 이미지를 떼고 제목/소제목/본문만 */
  function naverFormat(text) {
    return String(text || '')
      .replace(/<img[^>]*>/gi, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[사진\]/g, '')
      .replace(/^표지:\s*https?:\/\/\S+\s*$/gim, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  /* ⬇ 사진 저장 — 서버 프록시(img-proxy)를 거쳐 CORS 없이 저장 */
  function savePhoto(url, name) {
    if (!url) { toast('저장할 사진 주소가 없습니다.', '⚠️'); return; }
    var nm = String(name || 'fox-photo').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40) + '.jpg';
    toast('사진을 서버 프록시로 받는 중…', '⬇');
    fetch(API + '/api/content-ai?mode=img-proxy&url=' + encodeURIComponent(url) + '&name=' + encodeURIComponent(nm))
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
      .then(function (b) {
        var u = URL.createObjectURL(b);
        var a = document.createElement('a');
        a.href = u; a.download = nm;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
        toast('사진을 저장했습니다 — ' + nm, '⬇');
      })
      .catch(function () {
        window.open(url, '_blank', 'noopener');
        toast('프록시 저장이 막혀 새 창으로 열었습니다(길게 눌러 저장).', '🖼️');
      });
  }

  function photoButtons(a, host) {
    var row = el('div', 'acts');
    var nf = el('button', 'sbtn', '📋 네이버 서식 복사');
    nf.type = 'button';
    nf.addEventListener('click', function () { copyText(naverFormat(a.text || ''), '네이버 서식으로 복사했습니다(사진 제외).'); });
    row.appendChild(nf);
    var imgs = [];
    (a.products || []).forEach(function (p) { if (p && p.image) imgs.push({ url: p.image, name: p.name }); });
    (a.books || []).forEach(function (b) { if (b && b.image) imgs.push({ url: b.image, name: b.title }); });
    if (imgs.length) {
      var one = imgs[0];
      var dl = el('button', 'sbtn', '⬇ 사진 저장' + (imgs.length > 1 ? ' (' + imgs.length + ')' : ''));
      dl.type = 'button';
      dl.addEventListener('click', function () { savePhoto(one.url, one.name); });
      row.appendChild(dl);
      if (imgs.length > 1) {
        imgs.slice(1, 4).forEach(function (im, i) {
          var b2 = el('button', 'sbtn', '⬇ 사진' + (i + 2));
          b2.type = 'button';
          b2.addEventListener('click', function () { savePhoto(im.url, im.name); });
          row.appendChild(b2);
        });
      }
    }
    host.appendChild(row);
  }

  function reviewPickButtons(a, host) {
    var picks = a.picks || (a.data && a.data.picks) || [];
    if (!picks.length) return;
    host.appendChild(el('div', 'h-eyebrow', '🛍️ 신청 한마디 · 바로 열기')).style.marginTop = '8px';
    picks.slice(0, 5).forEach(function (p, i) {
      var row = el('div', 'pickrow');
      var t = el('div', 'pt', (i + 1) + '. ' + (p.title || ''));
      row.appendChild(t);
      var acts = el('div', 'acts');
      if (p.applyLine) {
        var cp = el('button', 'sbtn', '📋 신청 한마디 복사');
        cp.type = 'button';
        cp.addEventListener('click', function () { copyText(p.applyLine, '신청 한마디를 복사했습니다.'); });
        acts.appendChild(cp);
      }
      if (p.url) {
        var op = el('button', 'sbtn gold', '🚀 신청 페이지 바로 열기');
        op.type = 'button';
        op.addEventListener('click', function () { window.open(p.url, '_blank', 'noopener'); });
        acts.appendChild(op);
      } else {
        acts.appendChild(el('span', 'small', '신청 링크 없음'));
      }
      /* ✍️ 이 캠페인으로 글 쓰기 — 캠페인·신청 한마디를 스튜디오 초안으로 넘긴다 */
      var st = el('button', 'sbtn', '✍️ 이 캠페인으로 글 쓰기');
      st.type = 'button';
      st.title = 'content-v2 스튜디오에 이 캠페인과 신청 한마디를 채워서 엽니다';
      st.addEventListener('click', function () { reviewToStudio(p); });
      acts.appendChild(st);
      acts.appendChild(el('span', 'small', (p.deadline ? '마감 ' + p.deadline + ' · ' : '') + (p.dday || '')));
      row.appendChild(acts);
      host.appendChild(row);
    });
  }

  function mailTodoButtons(mails, host) {
    if (!mails || !mails.length) return;
    host.appendChild(el('div', 'h-eyebrow', '📌 할 일로 추가 — 중요 메일')).style.marginTop = '8px';
    mails.slice(0, 6).forEach(function (m) {
      var row = el('div', 'pickrow');
      row.appendChild(el('div', 'pt', '✉️ ' + (m.subject || '')));
      row.appendChild(el('div', 'small', (m.from || '') + (m.date ? ' · ' + shortAt(m.date) : '')));
      var acts = el('div', 'acts');
      var add = el('button', 'sbtn gold', '📌 할 일로 추가');
      add.type = 'button';
      add.addEventListener('click', function () {
        add.disabled = true;
        var text = '할 일 추가: ' + (m.todo || m.subject || '');
        post({ action: 'dept_add', text: text }, 25000).then(function (r) {
          if (r && r.ok && r.needsConfirm) {
            add.textContent = '✅ 확인 대기';
            openConfirmTodo(r);
          } else if (r && r.ok) {
            add.textContent = '✅ 추가됨';
            toast('할 일에 넣었습니다.', '📌');
          } else {
            add.disabled = false;
            toast(errText(r), '⚠️');
          }
        });
      });
      acts.appendChild(add);
      row.appendChild(acts);
      host.appendChild(row);
    });
  }
  function openConfirmTodo(r) {
    var body = $('modalBody');
    body.innerHTML = '';
    var c = el('div', 'card gold');
    c.appendChild(el('div', 'h-eyebrow', '✅ 확인 후 등록'));
    c.appendChild(el('div', 'hl', (r.kind === 'todo' ? '할 일' : '일정') + ' · ' + ((r.item && (r.item.title || r.item.t)) || r.text || '')));
    c.appendChild(el('div', 'small', '확인을 누르면 업무 대시보드에 들어갑니다.'));
    var acts = el('div', 'acts');
    var go = el('button', 'approve', '✅ 확인 후 등록');
    go.type = 'button';
    go.addEventListener('click', function () {
      post({ action: 'dept_add', text: r.text || r.request || '', confirm: true }, 25000).then(function (x) {
        $('modal').classList.add('hidden');
        if (x && x.ok) { toast('업무 대시보드에 넣었습니다.', '✅'); loadArtifacts(); }
        else toast(errText(x), '⚠️');
      });
    });
    var no = el('button', null, '취소');
    no.type = 'button';
    no.addEventListener('click', function () { $('modal').classList.add('hidden'); });
    acts.appendChild(go); acts.appendChild(no);
    c.appendChild(acts);
    body.appendChild(c);
    $('modalTitle').textContent = '📌 할 일 확인';
    $('modalSub').textContent = r.text || r.request || '';
    $('modal').classList.remove('hidden');
  }

  /* 🧠 타이핑한 자연어만 AI 의도 라우터로 보낸다 — 칩·빌더·루틴(프로그램이 채운 값)은 규칙 기반 즉시 */
  var WD_KO = ['일', '월', '화', '수', '목', '금', '토'];

  /* ⏳ 확인 대기 카드의 큰 버튼 — 산출물에 저장된 pendingPayload 로 바로 실제 등록 */
  function confirmInsert(ins, gate, badge, btn, key) {
    btn.disabled = true;
    btn.textContent = '⏳ 넣는 중…';
    var text = ins.request || (state.lastTask && state.lastTask[key]) || String($('taskInput').value || '').trim();
    var useArt = !!ins.artifactId;
    var call = useArt
      ? post({ action: 'apply_pending', id: ins.artifactId }, 90000)
      : post({ action: 'write', dept: key, task: text, rules: state.rules[key] || '', mode: 'new', confirmAction: true }, 80000);
    call.then(function (x) {
      if (useArt && x && !x.ok && (x.error === 'no_payload' || x.error === 'not_found')) {
        /* 예전 산출물처럼 등록 값을 되살리지 못한 경우만 예전 경로로 */
        confirmInsert(Object.assign({}, ins, { artifactId: '' }), gate, badge, btn, key);
        return;
      }
      var ins2 = (x && x.inserted) || null;
      if (x && x.ok && ins2 && ins2.ok && !ins2.dry) {
        state.reports[key] = Object.assign({}, x, { report: (x.report || state.reports[key] && state.reports[key].report) });
        if (badge) {
          badge.textContent = '✅ 실제 저장 완료 (' + (ins2.count || (ins2.items || []).length || 1) + '건)';
          badge.style.cssText = 'display:inline-block;background:#dcfce7;color:#166534;border:1px solid #22c55e;border-radius:999px;padding:5px 12px;font-weight:800;font-size:13px';
        }
        btn.textContent = '✅ 넣었습니다';
        btn.disabled = true;
        var gMsg = x.google ? (x.google.ok ? ' · 📆 구글 캘린더 ' + x.google.added + '건' : ' · 📆 구글 캘린더 실패') : '';
        toast('업무 대시보드에 저장 완료 — ' + (ins2.message || x.message || '') + gMsg, '✅');
        log('ok', '일정 등록: ' + (ins2.message || x.message || '') + gMsg);
        renderReport(key);
        loadArtifacts(); loadMorning(true); refreshInbox(true);
      } else {
        btn.disabled = false;
        btn.textContent = '✅ 지금 대시보드·캘린더에 넣기';
        toast(errText(x), '⚠️');
        log('err', '일정 등록 실패: ' + errText(x));
      }
    });
  }

  /* 🔍 실제 도구 실행 근거 배지 — 서버가 방금 호출한 도구·건수를 한 줄로 */
  function toolBadges(r) {
    var out = [];
    if (r.toolsUsed && r.toolsUsed.length) out.push('🛠️ 도구 호출 — ' + r.toolsUsed.join(' · '));
    (r.relay || []).forEach(function (x) { if (x && x.label) out.push(x.icon + ' ' + x.label); });
    (r.sources || []).forEach(function (x) { if (x && x.label) out.push('🔗 ' + x.label); });
    if (r.inserted && r.inserted.ok && !r.inserted.dry) {
      out.push('🗓️ work_dashboard_v3 ' + (r.inserted.count || 1) + '건 저장 완료');
    } else if (r.inserted && r.inserted.ok && r.inserted.dry) {
      out.push('🗓️ work_dashboard_v3 저장 대기(확인 필요)');
    }
    if (r.google && r.google.ok) out.push('📆 구글 캘린더 ' + ((r.google.rows || r.google.events || []).length) + '건 전달');
    if (r.aiIntent) out.push('🧠 AI 의도 해석(' + r.aiIntent.model + ')');
    return out;
  }
  function renderToolBadge(r, h) {
    var lines = toolBadges(r);
    if (!lines.length) return;
    var b = el('div', 'audit', '🔍 ' + lines.join(' · '));
    b.style.marginTop = '6px';
    h.appendChild(b);
  }

  /* ⚡ 결과 밑 빠른 수정 칩 — 조건만 바꿔 다시 실행(다시 타이핑하지 않는다) */
  var QUICK_CHIPS = {
    secretary: [
      { label: '🗓️ 일정 목록 다시 보기', task: '오늘 일정과 마감 임박 할 일 3줄로 정리' },
      { label: '🔁 매주 반복으로', task: '매주 {TITLE} 넣어줘' },
    ],
    review: [
      { label: '📦 배송형만', task: '체험단 {N}건 배송형만 찾아줘' },
      { label: '🚶 방문형만', task: '체험단 {N}건 방문형만 찾아줘' },
      { label: '🔢 10개로 늘리기', task: '체험단 10건 찾아줘' },
      { label: '🙈 얼굴노출 없이', task: '체험단 {N}건 얼굴노출 안되는 조건으로 찾아줘' },
    ],
    research: [
      { label: '🌐 블로그 5개로', task: '{KW} 관련 블로그 5개 딥서치해서 정리해줘' },
      { label: '🌱 초보 눈높이로', task: '{KW} 관련 기사를 초보자 눈높이로 정리해줘' },
      { label: '📰 기사 5개', task: '{KW} 관련 기사 5개 찾아줘' },
    ],
    content: [
      { label: '🌐 블로그 5개로', task: '{KW} 관련 블로그 5개 딥서치해서 원고 써줘' },
      { label: '📝 원고 1편만', task: '{KW} 원고 1편 써줘' },
    ],
    economy: [
      { label: '📊 시황 다시 보기', task: '오늘 시장 흐름 3줄로 정리해줘' },
    ],
  };
  QUICK_CHIPS.monetize = QUICK_CHIPS.content;
  function quickChipsOf(r, key) {
    var list = QUICK_CHIPS[key] || [];
    if (!list.length) return [];
    var kw = '';
    var req = String(r.request || state.lastTask[key] || '');
    var mq = req.match(/(?:관련|관한)\s*([가-힣A-Za-z0-9+\s]{2,18}?)\s*(?:기사|블로그|원고|딥서치|찾아|정리|좀)/);
    if (mq) kw = mq[1].trim();
    var lastIns = state.lastInsert && state.lastInsert[key];
    var title = lastIns && lastIns.title ? lastIns.title : '';
    return list.map(function (c) {
      return { label: c.label.replace('{N}', String((r.picks && r.picks.length) || 5)), task: c.task.replace('{KW}', kw || req.slice(0, 18)).replace('{TITLE}', title) };
    });
  }
  function renderQuickChips(r, key, h) {
    var chips = quickChipsOf(r, key);
    if (!chips.length) return;
    var sec = el('div', 'sec');
    sec.appendChild(el('h4', null, '⚡ 빠른 수정 — 누르면 바로 재실행'));
    var box = el('div', 'acts');
    box.style.flexWrap = 'wrap';
    chips.forEach(function (c) {
      if (!c.task || c.task.indexOf('{') >= 0) return;
      var b = el('button', 'collab chip-q', c.label);
      b.type = 'button';
      b.addEventListener('click', function () {
        $('taskInput').value = c.task;
        state.typed = false;         /* 프로그램이 채운 값 — 규칙 기반 즉시 */
        runTask({ force: true });
      });
      box.appendChild(b);
    });
    sec.appendChild(box);
    h.appendChild(sec);
  }

  /* ⏱️ 25초 지연 안내 */
  var slowTimer = null;
  function showSlowNotice(key) {
    var h = $('slowBox');
    if (!h) {
      h = el('div', 'card gold');
      h.id = 'slowBox';
      var rb = $('reportBox');
      if (!rb || !rb.parentNode) return;
      rb.parentNode.insertBefore(h, rb);
    }
    h.innerHTML = '';
    h.appendChild(el('div', 'h-eyebrow', '⏱️ 25초 넘게 걸리고 있어요 — ' + ((DEPT_BY[key] || {}).short || '부서') + ' 작업 중'));
    h.appendChild(el('div', 'small', 'Gemini 응답이 늦어지고 있습니다. 기다리면 결과가 이어서 뜨고, 다시 시도하면 새로 요청합니다.'));
    var acts = el('div', 'acts');
    var keep = el('button', 'sbtn', '⏳ 계속 대기');
    keep.type = 'button';
    keep.addEventListener('click', function () { h.remove(); toast('계속 기다립니다.', '⏳'); });
    var retry = el('button', 'sbtn gold', '↻ 재시도');
    retry.type = 'button';
    retry.addEventListener('click', function () { if (h) h.remove(); retryJob(key); });
    acts.appendChild(keep); acts.appendChild(retry);
    h.appendChild(acts);
  }
  function clearSlow() { if (slowTimer) { clearTimeout(slowTimer); slowTimer = null; } var h = $('slowBox'); if (h) h.remove(); }

  /* 🚀 배치 큐 — 1/N … N/N 순차 실행, 1회 재시도 후 건너뛰기 */
  function showPlanModal(plan, task, key) {
    var body = $('modalBody');
    body.innerHTML = '';
    var c = el('div', 'card fox');
    c.appendChild(el('div', 'h-eyebrow', '🧩 대량 지시 — ' + plan.total + '건으로 나눠 실행'));
    c.appendChild(el('div', 'hl', '1단계로 대상 ' + plan.total + '개를 먼저 확정했습니다(즉시). 아래 순서로 하나씩 산출물을 만듭니다.'));
    var list = el('div');
    list.style.cssText = 'margin-top:7px;display:flex;flex-direction:column;gap:3px;max-height:240px;overflow:auto';
    (plan.items || []).forEach(function (it) {
      list.appendChild(el('div', 'small', it.n + '. ' + (it.label || it.query || '') + (it.sub ? ' — ' + it.sub : '')));
    });
    c.appendChild(list);
    var acts = el('div', 'acts');
    var go = el('button', 'approve', '🚀 ' + plan.total + '건 순차 실행');
    go.type = 'button';
    go.addEventListener('click', function () { $('modal').classList.add('hidden'); runBatch(plan, task, key); });
    var no = el('button', null, '그냥 1건으로 실행');
    no.type = 'button';
    no.addEventListener('click', function () { $('modal').classList.add('hidden'); runTaskNow(task, key); });
    acts.appendChild(go); acts.appendChild(no);
    c.appendChild(acts);
    body.appendChild(c);
    $('modalTitle').textContent = '🧩 대량 작업 분할';
    $('modalSub').textContent = plan.total + '건 · ' + ((DEPT_BY[key] || {}).name || key);
    $('modalCopy').onclick = function () { copyText((plan.items || []).map(function (x) { return x.n + '. ' + (x.label || x.query || ''); }).join('\n'), '목록을 복사했습니다.'); };
    $('modal').classList.remove('hidden');
  }

  function runBatch(plan, task, key) {
    state.batch = { i: 0, total: plan.total, items: plan.items || [], done: [], failed: [], key: key, task: task };
    log('req', '배치 시작 — ' + plan.total + '건 · ' + ((DEPT_BY[key] || {}).name || key));
    stepBatch();
  }

  function batchProgress() {
    var b = state.batch;
    if (!b) return;
    var h = $('batchBox');
    if (!h) {
      h = el('div', 'card');
      h.id = 'batchBox';
      var rb = $('reportBox');
      if (rb && rb.parentNode) rb.parentNode.insertBefore(h, rb);
    }
    h.innerHTML = '';
    h.appendChild(el('div', 'h-eyebrow', '🧩 배치 진행 ' + Math.min(b.i + 1, b.total) + '/' + b.total + ' · 완료 ' + b.done.length + (b.failed.length ? ' · 건너뜀 ' + b.failed.length : '')));
    var bar = el('div', 'pbar');
    var fill = el('i');
    fill.style.width = Math.round((b.done.length / b.total) * 100) + '%';
    bar.appendChild(fill);
    h.appendChild(bar);
    var last = b.items[b.i - 1];
    if (last) h.appendChild(el('div', 'small', '방금: ' + (last.label || last.query || '')));
  }

  function stepBatch() {
    var b = state.batch;
    if (!b) return;
    if (b.i >= b.total) return finishBatch();
    var it = b.items[b.i];
    var key = b.key;
    var d = DEPT_BY[key] || {};
    setStatus(key, 'work');
    batchProgress();
    log('req', '[' + (b.i + 1) + '/' + b.total + '] ' + (it.label || it.query || ''));
    var body = {
      action: 'write', dept: key, rules: state.rules[key] || '',
      task: b.task + '\n[' + (b.i + 1) + '/' + b.total + '건째] ' + (it.label || it.query || ''),
      batchItem: it, batch: { i: b.i + 1, total: b.total },
    };
    if (state.bridge) body.googleBridgeUrl = state.bridge;
    if (state.bridgeKey) body.googleBridgeKey = state.bridgeKey;
    var attempt = 0;
    var go = function () {
      attempt++;
      post(body, 80000).then(function (r) {
        if (r && r.ok) {
          b.done.push({ n: it.n, title: (r.artifact && r.artifact.title) || it.label });
          b.i++;
          setStatus(key, 'idle');
          renderReport(key); loadArtifacts();
          stepBatch();
        } else if (attempt < 2) {
          log('warn', '[' + (b.i + 1) + '/' + b.total + '] 실패 — 1회 재시도: ' + errText(r));
          setTimeout(go, 700);
        } else {
          b.failed.push({ n: it.n, title: it.label, why: errText(r) });
          b.i++;
          log('err', '[' + b.i + '/' + b.total + '] 건너뜀: ' + errText(r));
          renderReport(key);
          stepBatch();
        }
      });
    };
    go();
  }

  function finishBatch() {
    var b = state.batch;
    state.batch = null;
    var h = $('batchBox');
    if (h) h.remove();
    if (!b) return;
    var d = DEPT_BY[b.key] || {};
    toast('배치 완료 — ' + b.done.length + '건 산출물' + (b.failed.length ? ' · 건너뜀 ' + b.failed.length : ''), '🧩');
    log('ok', '배치 완료 ' + b.done.length + '/' + b.total + (b.failed.length ? ' · 실패 ' + b.failed.map(function (x) { return x.n; }).join(',') : ''));
    loadArtifacts(); loadMorning(true);
    var lines = ['🦊 폭스 컴퍼니 배치 완료 — ' + b.done.length + '/' + b.total + '건'];
    b.done.slice(0, 12).forEach(function (x) { lines.push('· ' + x.n + '. ' + String(x.title || '').slice(0, 46)); });
    if (b.failed.length) lines.push('⚠️ 건너뜀: ' + b.failed.map(function (x) { return x.n + '. ' + String(x.title || '').slice(0, 24); }).join(' / '));
    if (state.morning && state.morning.telegram) {
      post({ action: 'send_telegram', title: '배치 완료', text: lines.join('\n'), dept: b.key }, 25000).then(function (r) {
        if (r && r.ok) log('ok', '텔레그램 요약 발송 #' + r.messageId);
        else log('warn', '텔레그램 요약 실패: ' + errText(r));
      });
    } else {
      log('warn', '텔레그램 발송 기록을 못 읽어 요약을 보내지 않았습니다.');
    }
  }

  /* 🔁 연쇄 루틴 편집기 — 프리셋 카드의 [✎ 편집]·[➕ 새 연쇄 루틴]이 연다 */
  function openRoutineEditor(rtn) {
    state.modalKind = 'routine';
    showModal('🔁 연쇄 루틴', '부서 2~3단계를 순서대로 — ↳ 단계는 앞 단계 결과를 이어받아 씁니다.');
    var body = $('modalBody');
    var card = el('div', 'card fox');
    card.appendChild(el('div', 'h-eyebrow', '① 루틴 이름'));
    var nameIn = document.createElement('input');
    nameIn.id = 'rtnName';
    nameIn.value = (rtn && rtn.name) || '내 연쇄 루틴';
    nameIn.maxLength = 30;
    nameIn.style.cssText = 'width:100%;margin-top:6px;border-radius:9px;border:1px solid var(--line2);background:var(--panel);color:var(--ink);padding:6px 8px;font-size:12px';
    card.appendChild(nameIn);
    card.appendChild(el('div', 'h-eyebrow', '② 단계 (부서 → 시킬 일)')).style.marginTop = '8px';
    var list = el('div');
    list.id = 'rtnRows';
    list.style.cssText = 'display:flex;flex-direction:column;gap:5px;margin-top:6px';
    var addRow = function (st) {
      var row = el('div', 'rtrow');
      var sel = document.createElement('select');
      DEPTS.forEach(function (d) {
        var o = document.createElement('option');
        o.value = d.key; o.textContent = d.icon + ' ' + d.short;
        if (st && st.dept === d.key) o.selected = true;
        sel.appendChild(o);
      });
      var inp = document.createElement('input');
      inp.value = (st && st.task) || '';
      inp.placeholder = '이 부서에 시킬 일';
      inp.maxLength = 160;
      var carry = el('button', 'sbtn', '↳');
      carry.type = 'button';
      carry.title = '앞 단계 결과를 이어받아 씁니다';
      carry.setAttribute('aria-pressed', String(!!(st && st.carry)));
      carry.style.cssText = 'flex:0 0 auto;padding:4px 7px;' + (st && st.carry ? 'border-color:var(--fox);color:var(--fox2)' : '');
      carry.addEventListener('click', function () {
        var on = carry.getAttribute('aria-pressed') !== 'true';
        carry.setAttribute('aria-pressed', String(on));
        carry.style.borderColor = on ? 'var(--fox)' : '';
        carry.style.color = on ? 'var(--fox2)' : '';
      });
      var del = el('button', 'sbtn', '✕');
      del.type = 'button';
      del.setAttribute('aria-label', '이 단계 지우기');
      del.addEventListener('click', function () { row.remove(); });
      row.appendChild(sel); row.appendChild(inp); row.appendChild(carry); row.appendChild(del);
      list.appendChild(row);
    };
    var steps = ((rtn && rtn.steps) || []).slice(0, 6);
    steps.forEach(addRow);
    if (!steps.length) { addRow(null); addRow(null); }
    card.appendChild(list);
    var addb = el('button', 'sbtn', '+ 단계 추가');
    addb.type = 'button';
    addb.style.marginTop = '6px';
    addb.addEventListener('click', function () { if (list.children.length < 6) addRow(null); });
    card.appendChild(addb);
    var acts = el('div', 'acts');
    acts.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin-top:8px';
    var run = el('button', 'approve', '▶ 저장하고 실행');
    run.type = 'button';
    run.id = 'rtnRunSave';
    var save = el('button', 'sbtn', '💾 저장만');
    save.type = 'button';
    var no = el('button', 'sbtn', '닫기');
    no.type = 'button';
    no.addEventListener('click', function () { $('modal').classList.add('hidden'); });
    var doSave = function (andRun) {
      var out = readRoutineRows(list, nameIn.value);
      if (!out.steps.length) { toast('단계를 1개 이상 넣어 주세요.', '⚠️'); return; }
      post({ action: 'routine', save: true, id: (rtn && !rtn.preset) ? rtn.id : '', name: out.name, steps: out.steps }, 15000).then(function (rr) {
        if (rr && rr.ok) {
          state.routines = rr.list || [];
          renderRoutinePanel();
          toast('연쇄 루틴을 저장했습니다.', '💾');
          log('ok', '연쇄 루틴 저장 — ' + out.name + ' (' + out.steps.length + '단계)');
          $('modal').classList.add('hidden');
          if (andRun) runRoutine({ name: out.name, steps: out.steps });
        } else toast(errText(rr), '⚠️');
      });
    };
    run.addEventListener('click', function () { doSave(true); });
    save.addEventListener('click', function () { doSave(false); });
    acts.appendChild(run); acts.appendChild(save); acts.appendChild(no);
    card.appendChild(acts);
    body.appendChild(card);
    body.appendChild(el('div', 'small', '예: 1) 리서치 → 오늘 뜨는 핫템 상품 1개  2) 콘텐츠 ↳ → 그 상품으로 블로그 초안'));
  }

  function readRoutineRows(list, name) {
    var steps = [];
    Array.prototype.forEach.call(list.children, function (row) {
      var sel = row.querySelector('select');
      var inp = row.querySelector('input');
      if (!sel || !inp) return;
      var t = String(inp.value || '').trim();
      if (!t) return;
      var cb = row.querySelector('button[aria-pressed]');
      steps.push({ dept: sel.value, task: t, carry: !!(cb && cb.getAttribute('aria-pressed') === 'true') });
    });
    return { name: String(name || '내 연쇄 루틴').slice(0, 30), steps: steps.slice(0, 6) };
  }
  function runRoutine(rtn) {
    state.routineRun = { i: 0, total: rtn.steps.length, done: [], name: rtn.name, last: '', lastDept: '' };
    log('req', '연쇄 루틴 시작 — ' + rtn.name + ' (' + rtn.steps.length + '단계)');
    if (state.tab !== 'ask') switchTab('ask');
    rtnToggle(false);
    toast('연쇄 루틴 시작 — ' + rtn.name, '🔁');
    routineStep(rtn);
  }
  function routineStep(rtn) {
    var r = state.routineRun;
    if (!r || r.i >= r.total) {
      if (!r) return;
      var lines = ['🦊 ' + (r.name || '루틴') + ' 완료 — ' + r.done.length + '/' + r.total];
      r.done.forEach(function (x) { lines.push('· ' + x.dept + ': ' + String(x.title || '').slice(0, 50)); });
      toast('루틴 완료 — ' + r.done.length + '단계', '🚀');
      log('ok', '루틴 완료 ' + r.done.length + '/' + r.total);
      post({ action: 'send_telegram', title: r.name || '루틴', text: lines.join('\n'), dept: 'secretary' }, 25000).then(function (x) {
        if (x && x.ok) log('ok', '텔레그램 루틴 요약 #' + x.messageId);
        else log('warn', '텔레그램 루틴 요약 실패: ' + errText(x));
      });
      state.routineRun = null;
      loadArtifacts();
      return;
    }
    var st = rtn.steps[r.i];
    var d = DEPT_BY[st.dept] || {};
    state.sel = st.dept;
    switchTab('ask'); renderAll();
    setStatus(st.dept, 'work');
    log('req', '루틴 ' + (r.i + 1) + '/' + r.total + ' · ' + (d.short || st.dept) + ': ' + st.task);
    var body = { action: 'write', dept: st.dept, task: st.task, rules: state.rules[st.dept] || '' };
    /* ↳ 앞 단계 결과를 이어받는 단계 — 다른 부서라도 그 결과를 맥락으로 넘긴다 */
    if (st.carry && r.last) body.context = '■ 직전 단계(' + (r.lastDept || '') + ') 결과\n' + r.last;
    if (state.bridge) body.googleBridgeUrl = state.bridge;
    if (state.bridgeKey) body.googleBridgeKey = state.bridgeKey;
    post(body, 80000).then(function (res) {
      if (res && res.ok) {
        state.reports[st.dept] = res;
        state.lastTask[st.dept] = st.task;
        state.lastResult[st.dept] = (res.report && (res.report.headline || res.report.title)) || '완료했습니다.';
        state.resultJob[st.dept] = state.jobId[st.dept] || '';
        state.resultAt[st.dept] = Date.now();
        r.done.push({ dept: d.short || st.dept, title: (res.report && res.report.title) || st.task });
        r.last = String((res.report && (res.report.headline ? res.report.headline + '\n' : '') +
          ((res.report.deliverable && res.report.deliverable.text) || '') + '\n' +
          ((res.report.sections || []).map(function (x) { return x.heading + ': ' + (x.bullets || []).join(' / '); }).join('\n'))) || '').slice(0, 1800);
        r.lastDept = d.short || st.dept;
        setStatus(st.dept, 'done');
      } else {
        setStatus(st.dept, 'bad');
        log('err', '루틴 실패 ' + (d.short || st.dept) + ': ' + errText(res));
      }
      r.i++;
      renderReport(state.sel);
      loadArtifacts();
      routineStep(rtn);
    });
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 🔎 후보 탐색 — 기사·블로그·쇼핑 커넥트 후보를 먼저 찾고, 카드를 고르면
   *    '그 후보'에 대한 딥서치(리서치팀) · 글쓰기 초안(콘텐츠팀)을 바로 실행한다.
   *    · 후보는 라이브 /api/content-ai 실측만 쓴다(topic_search · shopping-search).
   *      기사 후보가 Gemini 한도로 막히면 구글뉴스 RSS 실측으로 되돌린다.
   *    · 지시문에는 고른 후보의 정확한 제목·상품명이 그대로 들어간다 —
   *      리서치팀이 다른 소재로 새지 않게 하려는 장치다.
   *      (리서치 서버는 '주제·소재·아이템'이 든 지시를 '소재 N개 뽑기'로 해석하므로
   *       그 낱말을 지시문에서 뺀다 — 2026-12-04)
   * ══════════════════════════════════════════════════════════════════════ */
  var IDEA = { open: false, kind: '', items: [], busy: false, kw: '', sel: {} };

  function ideaUrl() { return API + '/api/content-ai'; }

  /* content-ai 전용 호출 — company-task(post)와 응답 모양이 달라 따로 둔다 */
  function ideaJson(url, opts, ms) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, ms || 60000);
    var o = opts || {};
    o.signal = ctrl.signal;
    o.cache = 'no-store';
    return fetch(url, o).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: 'bad_response', message: 'HTTP ' + r.status }; });
    }).catch(function (e) {
      if (e && e.name === 'AbortError') return { ok: false, error: 'timeout', message: '응답이 늦어 끊었습니다.' };
      return { ok: false, error: 'network', message: 'API 연결 실패: ' + ((e && e.message) || '') };
    }).finally(function () { clearTimeout(timer); });
  }
  function ideaPost(body, ms) {
    return ideaJson(ideaUrl(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, ms || 50000);
  }

  /* 키워드 → 생활 카테고리(서버가 받는 econ/book/travel/shopping/life 중 하나) */
  function ideaCategory(kw) {
    var t = String(kw || '');
    if (/경제|재테크|금리|주식|투자|부동산|연금|세금|절세|청약|적금|ETF|배당|환율|물가|대출/.test(t)) return 'econ';
    if (/도서|서평|신간|책\b/.test(t)) return 'book';
    if (/여행|숙소|호텔|펜션|나들이|캠핑/.test(t)) return 'travel';
    if (/쇼핑|최저가|가격비교|가전|생활용품/.test(t)) return 'shopping';
    return 'life';
  }

  function ideaSetNote(html, cls) {
    var n = $('ideaNote');
    if (!n) return;
    n.className = 'idea-note' + (cls ? ' ' + cls : '');
    n.innerHTML = html;
  }
  function ideaSetBusy(on) {
    IDEA.busy = !!on;
    var ws = document.querySelectorAll('.idea-btns button');
    Array.prototype.forEach.call(ws, function (b) { b.disabled = !!on; });
  }

  /* ── 후보 정규화 — 카드가 쓰는 하나의 모양으로 맞춘다 ── */
  function ideaNormNews(it, api) {
    var n = Number(it && it.sourceNo) || 0;
    var news = (api && api.news) || [];
    var link = (it && it.link) || (n && news[n - 1] ? news[n - 1].link : '') || '';
    return {
      kind: 'news', title: String((it && it.title) || '').slice(0, 120),
      sub: [it && it.meta, api && api.date, (it && it.keywords || []).slice(0, 3).join(' · ')].filter(Boolean).join(' · ').slice(0, 90),
      why: String((it && it.whyNow) || ''), link: link, q: ''
    };
  }
  function ideaNormRss(it) {
    return {
      kind: 'news', title: String((it && it.title) || '').slice(0, 120),
      sub: [it && it.media, it && it.date ? String(it.date).slice(0, 16) : ''].filter(Boolean).join(' · '),
      why: '', link: (it && it.link) || '', q: ''
    };
  }
  function ideaNormBlog(it) {
    return {
      kind: 'blog', title: String((it && it.title) || '').slice(0, 120),
      sub: [it && it.blogName, it && it.meta].filter(Boolean).join(' · ').slice(0, 80),
      why: String((it && it.whyNow) || ''), link: (it && it.link) || '', q: ''
    };
  }
  function ideaNormShop(it) {
    return {
      kind: 'shop', title: String((it && it.name) || '').slice(0, 100),
      sub: [it && it.seller, it && it.mallCount ? it.mallCount + '곳 비교' : ''].filter(Boolean).join(' · '),
      why: String((it && it.priceText) || ''), link: (it && (it.url || it.buyUrl)) || '',
      image: (it && it.image) || '', q: String((it && it.name) || '').slice(0, 40)
    };
  }

  /* ── 후보 목록 그리기 ── */
  function ideaRender(kind, res) {
    var host = $('ideaList');
    if (!host) return;
    host.innerHTML = '';
    var items = IDEA.items || [];
    if (!items.length) {
      var e = el('div', 'empty', '후보가 비어 왔습니다 — 키워드를 바꿔 한 번 더 눌러 주세요.');
      host.appendChild(e);
      ideaSelSync();
      return;
    }
    items.forEach(function (it, i) { host.appendChild(ideaCard(it, i)); });
    ideaSelSync();
  }

  function ideaCard(it, idx) {
    var box = el('div', 'idcard');
    box.setAttribute('data-kind', it.kind);
    /* ☑ 체크박스 — 여러 후보를 골라 한 번에 리서치팀에 넘긴다 */
    var top = el('div', 'idtop');
    var cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'idcb';
    cb.checked = !!IDEA.sel[idx];
    cb.setAttribute('aria-label', '이 후보 선택 — 여러 개 고르면 한 번에 딥서치');
    var main = el('div', 'idmain');
    var setSel = function (on, boxEl, cbEl) {
      IDEA.sel[idx] = !!on;
      if (cbEl) cbEl.checked = !!on;
      if (boxEl) boxEl.classList.toggle('picked', !!on);
      ideaSelSync();
    };
    cb.addEventListener('change', function () { setSel(cb.checked, box, cb); });
    main.addEventListener('click', function (ev) {
      if (ev.target && ev.target.closest && ev.target.closest('button,a,input')) return;
      setSel(!cb.checked, box, cb);
    });
    if (IDEA.sel[idx]) box.classList.add('picked');
    top.appendChild(cb);
    top.appendChild(main);
    box.appendChild(top);
    if (it.image) {
      var img = document.createElement('img');
      img.className = 'idimg';
      img.src = it.image;
      img.alt = '';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', function () { if (img.parentNode) img.parentNode.removeChild(img); });
      main.appendChild(img);
    }
    main.appendChild(el('div', 'idtt', it.title || '(제목 없음)'));
    if (it.sub) main.appendChild(el('div', 'idmeta', it.sub));
    if (it.kind === 'shop' && it.why) main.appendChild(el('div', 'idprice', it.why));
    else if (it.why) main.appendChild(el('div', 'idwhy', it.why));

    var acts = el('div', 'idacts');
    var bDeep = el('button', 'deep', '🔍 바로 딥서치');
    bDeep.type = 'button';
    bDeep.title = '리서치팀에 이 후보 그대로 딥서치를 지시하고 바로 실행합니다';
    bDeep.addEventListener('click', function () { ideaRun(it, 'deep'); });
    acts.appendChild(bDeep);

    var bDraft = el('button', 'draft', '✍️ 글쓰기 초안');
    bDraft.type = 'button';
    bDraft.title = '콘텐츠팀에 이 후보로 블로그 원고를 지시하고 바로 실행합니다';
    bDraft.addEventListener('click', function () { ideaRun(it, 'draft'); });
    acts.appendChild(bDraft);

    var bFill = el('button', null, '📋 지시창에');
    bFill.type = 'button';
    bFill.title = '실행하지 않고 지시문만 입력창에 넣습니다';
    bFill.addEventListener('click', function () { ideaFill(it, 'deep'); });
    acts.appendChild(bFill);

    if (it.link) {
      var a = document.createElement('a');
      a.className = 'src';
      a.href = it.link;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = '🔗 원문';
      acts.appendChild(a);
    }
    box.appendChild(acts);
    return box;
  }

  /* ── 지시문 — 고른 후보의 정확한 제목/상품명이 그대로 들어간다 ── */
  function ideaClean(t) {
    return String(t || '').replace(/[「」<>"“”'']/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function ideaDirective(it, mode) {
    var T = ideaClean(it.title).slice(0, 70);
    var deep = mode !== 'draft';
    if (it.kind === 'shop') {
      return deep
        ? '「' + T + '」 제품 1개와 동일 제품 블로그 5개를 딥서치해서 핵심만 정리해줘'
        : '「' + T + '」 상품 1개 비교로 쇼핑 커넥트 블로그 글 1편 써줘';
    }
    return deep
      ? '「' + T + '」 딥서치 — 관련 블로그 5개 본문 핵심 정리'
      : '「' + T + '」 내용으로 네이버 블로그 글 1편 써줘';
  }

  /* 바로 실행 — 대상 부서로 옮기고 그 자리에서 지시한다 */
  function ideaRun(it, mode) {
    var target = (mode === 'draft') ? 'content' : 'research';
    var task = ideaDirective(it, mode);
    var d = DEPT_BY[target];
    if (state.busy[target]) {
      $('taskInput').value = task;
      toast(d.short + ' 직원이 지금 작업 중입니다 — 끝나면 🚀 지시 실행을 눌러 주세요.', '⏳');
      return;
    }
    selectDept(target, false);
    setMode('new');
    $('taskInput').value = task;
    log('req', '후보 선택 → ' + d.name + ' ' + (mode === 'draft' ? '글쓰기' : '딥서치') + ': ' + it.title);
    runTaskNow(task, target, { force: true, natural: false, q: it.q || '' });
  }

  /* 지시문만 채우기 */
  function ideaFill(it, mode) {
    var target = (mode === 'draft') ? 'content' : 'research';
    var task = ideaDirective(it, mode);
    selectDept(target, false);
    setMode('new');
    $('taskInput').value = task;
    try { $('taskInput').focus(); } catch (e) {}
    toast('지시문을 채웠습니다 — 🚀 지시 실행을 누르면 ' + DEPT_BY[target].short + '팀이 시작합니다.', '📋');
  }

  /* ── 후보 찾기 ── */
  function ideaSearch(kind) {
    if (IDEA.busy) return;
    var kw = String(($('ideaKw') || {}).value || '').trim().slice(0, 40);
    IDEA.kind = kind; IDEA.kw = kw;
    var btns = document.querySelectorAll('.idea-btns button');
    Array.prototype.forEach.call(btns, function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-idea') === kind)); });

    if (kind === 'shop' && !kw) { ideaPopular(); return; }

    ideaSetBusy(true);
    var host = $('ideaList');
    if (host) host.innerHTML = '';
    ideaSetNote(kind === 'news' ? '⏳ 오늘 기준 기사 후보를 찾는 중… (보통 5~20초)'
      : kind === 'blog' ? '⏳ 네이버 블로그 상위 글을 읽는 중… (보통 2~6초)'
        : '⏳ 에누리 실측 상품을 찾는 중… (보통 3~10초)');

    var job;
    if (kind === 'news') {
      var cat = ideaCategory(kw);
      job = ideaPost({ action: 'topic_search', category: cat, query: kw, mode: 'news' }, 60000).then(function (j) {
        var items = (j && j.items) || [];
        if (j && j.ok && items.length) {
          return { items: items.slice(0, 8).map(function (x) { return ideaNormNews(x, j); }), label: ideaSrcLabel(j), note: '' };
        }
        /* Gemini 한도·오류 → 구글뉴스 RSS 실측으로 되돌린다(제목·링크만) */
        return ideaNewsRss(kw, cat, (j && j.message) || '후보를 받지 못했습니다.');
      });
    } else if (kind === 'blog') {
      job = ideaPost({ action: 'topic_search', category: ideaCategory(kw), query: kw, mode: 'blog' }, 45000).then(function (j) {
        var items = (j && j.items) || [];
        return { items: items.slice(0, 8).map(ideaNormBlog), label: '🟢 네이버 블로그 실측', note: j && j.ok ? '' : ((j && j.message) || '후보를 받지 못했습니다.') };
      });
    } else {
      job = ideaPost({ action: 'shopping-search', q: kw, limit: 6 }, 45000).then(function (j) {
        var items = (j && j.items) || [];
        if (!items.length) return ideaPopular((j && j.message) || '상품을 찾지 못했습니다.', (j && j.popular) || []);
        return { items: items.slice(0, 6).map(ideaNormShop), label: '🛒 에누리 실측 상품', note: '' };
      });
    }

    job.then(function (res) {
      ideaSetBusy(false);
      IDEA.items = (res && res.items) || [];
      IDEA.sel = {};
      ideaRender(kind, res);
      var n = IDEA.items.length;
      if (n) {
        ideaSetNote('✅ ' + (res.label || '') + ' · <b>' + n + '개</b> — 카드를 고르면 <b>🔍 바로 딥서치</b>로 리서치팀에 그 후보가 그대로 지시됩니다.' + (res.note ? ' <span class="idea-note">' + res.note + '</span>' : ''), 'ok');
      } else {
        ideaSetNote('⚠️ ' + (res && res.note ? res.note : '후보가 비었습니다 — 키워드를 바꿔 한 번 더 눌러 주세요.'), 'bad');
      }
    });
  }

  function ideaSrcLabel(j) {
    if (!j) return '';
    if (j.source === 'google_news_rss') return '📰 오늘 기사 기반 후보' + (j.grounded === false ? ' · ⚠️ 검색 미확인' : '');
    if (j.source === 'search') return '🔎 검색 근거 후보';
    if (j.source === 'naver_blog') return '🟢 네이버 블로그 실측';
    return '🤖 모델 제안 후보' + (j.grounded === false ? ' · ⚠️ 검색 미확인(날짜·수치 재확인)' : '');
  }

  /* 기사 후보 폴백 — Gemini 없이 구글뉴스 RSS 제목·링크만 */
  function ideaNewsRss(kw, cat, why) {
    var u = ideaUrl() + '?action=news-rss&category=' + encodeURIComponent(cat || 'life') + '&n=6&q=' + encodeURIComponent(kw || '');
    return ideaJson(u, { method: 'GET' }, 25000).then(function (j) {
      var items = (j && j.items) || [];
      var why2 = String((j && j.message) || why || '').slice(0, 120);
      return {
        items: items.slice(0, 6).map(ideaNormRss),
        label: '📡 구글뉴스 RSS 실측(제목·링크)',
        note: items.length
          ? why2.slice(0, 80) + ' → 실측 기사로 대신 채웠습니다.'
          : (why2 || '기사 후보를 받지 못했습니다.') + ' 🟢 블로그 후보로 골라 보세요.'
      };
    });
  }

  /* 쇼핑 — 키워드 없이 누르면 인기 카테고리를 먼저 보여준다 */
  function ideaPopular(msg, popular) {
    var host = $('ideaList');
    if (host) host.innerHTML = '';
    IDEA.items = [];
    ideaSetBusy(false);
    if (popular && popular.length) {
      ideaSetNote('🛍️ ' + (msg || '찾을 상품을 넣어 주세요.') + ' 아래에서 고르면 바로 찾습니다.', 'bad');
      var wrap = el('div', 'idpop');
      popular.slice(0, 6).forEach(function (p) {
        var b = el('button', null, p.label || p.q || p.key);
        b.type = 'button';
        b.addEventListener('click', function () {
          if ($('ideaKw')) $('ideaKw').value = p.q || p.label || '';
          ideaSearch('shop');
        });
        wrap.appendChild(b);
      });
      if (host) host.appendChild(wrap);
      return { items: [], label: '', note: '' };
    }
    ideaSetNote('⚠️ ' + (msg || '상품을 찾지 못했습니다.'), 'bad');
    return { items: [], label: '', note: '' };
  }

  function ideaToggle(open) {
    IDEA.open = (open == null) ? !IDEA.open : !!open;
    $('ideaPanel').setAttribute('data-open', IDEA.open ? '1' : '0');
    $('ideaHead').setAttribute('aria-expanded', String(IDEA.open));
    $('ideaBody').hidden = !IDEA.open;
  }

  function bindIdea() {
    if (!$('ideaPanel')) return;
    $('ideaHead').addEventListener('click', function () { ideaToggle(); });
    if ($('ideaSelAll')) $('ideaSelAll').addEventListener('click', function () { ideaSelSet(true); });
    if ($('ideaSelNone')) $('ideaSelNone').addEventListener('click', function () { ideaSelSet(false); });
    if ($('ideaSelRun')) $('ideaSelRun').addEventListener('click', ideaSelRun);
    Array.prototype.forEach.call(document.querySelectorAll('.idea-btns button'), function (b) {
      b.addEventListener('click', function () { ideaSearch(b.getAttribute('data-idea')); });
    });
    var kw = $('ideaKw');
    if (kw) {
      kw.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') { ev.preventDefault(); ideaSearch(IDEA.kind || 'news'); }
      });
    }
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 📊 상단 실시간 증시 전광판
   *   · 새 API 파일을 만들지 않는다(Vercel Hobby 12함수 한도) — 이미 있는
   *     /api/stock-live?light=1(지수·환율·선물) · /api/macro-live?mode=breadth(상승/하락)
   *     · /api/tabs-live(야간선물·주도 테마) 만 쓴다.
   *   · 못 받은 값은 '—' 로 두고 지어내지 않는다. 직전 실측값은 지우지 않는다.
   *   · 45초마다, 탭이 보일 때만 갱신한다(숨김 탭에서 대역폭을 쓰지 않는다).
   * ══════════════════════════════════════════════════════════════════════ */
  var TK = { timer: null, tabAt: 0, phase: '', okAt: 0, busy: false, last: { sl: null, br: null, tl: null } };

  function tkJson(url, ms) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, ms || 14000);
    return fetch(url, { cache: 'no-store', signal: ctrl.signal })
      .then(function (r) { return r.ok ? r.json().catch(function () { return null; }) : null; })
      .catch(function () { return null; })
      .finally(function () { clearTimeout(timer); });
  }
  function tkFmt(n, d) {
    if (n == null || !isFinite(n)) return '—';
    return Number(n).toLocaleString('ko-KR', { minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d });
  }
  function tkPct(p) { return (p == null || !isFinite(p)) ? '' : (p > 0 ? '+' : '') + (Math.round(p * 100) / 100) + '%'; }
  function tkCls(p) { return (p == null || !isFinite(p) || Math.abs(p) < 0.005) ? '' : (p > 0 ? 'up' : 'down'); }
  function tkCellNode(k, v, p, sub) {
    var c = el('div', 'tk-cell');
    c.appendChild(el('span', 'tk-k', k));
    c.appendChild(el('span', 'tk-v' + (p == null ? '' : ' ' + (tkCls(p) || 'flat')), v));
    if (sub) c.appendChild(el('span', 'tk-s', sub));
    return c;
  }
  function tkFind(arr, key) {
    var hit = null;
    (arr || []).forEach(function (x) { if (!hit && x && x.key === key) hit = x; });
    return hit;
  }
  function tkLocalPhase() {
    var t = kst(), m = Number(t.hh) * 60 + Number(t.mi);
    if (t.wd === '토' || t.wd === '일') return { label: '휴장', cls: 'closed' };
    if (m < 8 * 60 + 50) return { label: '장전', cls: 'pre' };
    if (m < 9 * 60) return { label: '프리마켓', cls: 'pre' };
    if (m < 15 * 60 + 30) return { label: '장중', cls: 'live' };
    if (m < 20 * 60) return { label: '애프터', cls: 'live' };
    return { label: '마감', cls: 'closed' };
  }
  function tkPaint(sl, br, tl, fresh) {
    var host = $('tkItems');
    if (!host) return;
    var ph = tkLocalPhase();
    if (tl && tl.sessionPhase && /프리마켓/.test(String(tl.sessionPhase))) ph = { label: '프리마켓', cls: 'pre' };
    else if (tl && tl.sessionPhase && /(정규|장중)/.test(String(tl.sessionPhase))) ph = { label: '장중', cls: 'live' };
    var phEl = $('tkPhase');
    if (phEl) { phEl.textContent = ph.label; phEl.className = 'tk-phase ' + ph.cls; }

    host.innerHTML = '';
    var idx = (sl && sl.indices) || [];
    var k = tkFind(idx, 'KOSPI'), q = tkFind(idx, 'KOSDAQ');
    var kp = k ? Number(k.changePct) : null, qp = q ? Number(q.changePct) : null;
    host.appendChild(tkCellNode('코스피', k ? tkFmt(k.price) : '—', k ? kp : null,
      k ? (tkPct(kp) + (k.valueText ? ' · ' + k.valueText : '')) : '자료 없음'));
    host.appendChild(tkCellNode('코스닥', q ? tkFmt(q.price) : '—', q ? qp : null,
      q ? (tkPct(qp) + (q.valueText ? ' · ' + q.valueText : '')) : '자료 없음'));

    /* 🌙 야간선물 — tabs-live 의 KIS 코스피200 근월물(CM). 없으면 해외선물(NQ)로 대체하지 않고 '—'. */
    var fut = tl && tl.futuresKis && tl.futuresKis.night;
    if (fut && fut.price != null) {
      var fp = Number(fut.changePct);
      host.appendChild(tkCellNode('야간선물', tkFmt(fut.price), fp,
        tkPct(fp) + ' · ' + (fut.live ? '실시간' : (String(fut.badge || '').replace(/[()]/g, '') || '마감'))));
    } else {
      host.appendChild(tkCellNode('야간선물', '—', null, '시세 없음'));
    }

    var fx = sl && sl.fx;
    host.appendChild(tkCellNode('원/달러', fx && fx.price != null ? tkFmt(fx.price) : '—',
      fx ? Number(fx.changePct) : null,
      fx ? (tkPct(fx.changePct) + (fx.tradedDate ? ' · ' + String(fx.tradedDate).slice(5) : '')) : '자료 없음'));

    var mk = (br && br.markets) || {};
    var all = mk.ALL || {};
    var kk = mk.KOSPI || {}, qq = mk.KOSDAQ || {};
    var up = all.up != null ? all.up : (kk.up != null && qq.up != null ? kk.up + qq.up : null);
    var dn = all.down != null ? all.down : (kk.down != null && qq.down != null ? kk.down + qq.down : null);
    var cm = function (n) { return n == null ? '—' : Number(n).toLocaleString('ko-KR'); };
    host.appendChild(tkCellNode('상승/하락', (up == null || dn == null) ? '—' : (cm(up) + ' / ' + cm(dn)),
      (up != null && dn != null) ? (up >= dn ? 1 : -1) : null,
      (kk.up != null ? '코스피 ' + cm(kk.up) + '/' + cm(kk.down) : '') + (qq.up != null ? ' · 코스닥 ' + cm(qq.up) + '/' + cm(qq.down) : '') || '자료 없음'));

    var tval = (k && isFinite(Number(k.value)) ? Number(k.value) : 0) + (q && isFinite(Number(q.value)) ? Number(q.value) : 0);
    var tEok = tval / 1e8;
    var tText = tval > 0 ? (tEok >= 10000 ? (Math.round(tEok / 100) / 100) + '조' : Math.round(tEok).toLocaleString('ko-KR') + '억') : '—';
    host.appendChild(tkCellNode('거래대금', tText, null, k && q ? '코스피 ' + (k.valueText || '—') + ' · 코스닥 ' + (q.valueText || '—') : '자료 없음'));

    var th = el('div', 'tk-cell themes');
    th.appendChild(el('span', 'tk-k', '주도 테마 Top3'));
    var themes = (tl && tl.themes) || [];
    var tv = el('span', 'tk-v');
    tv.textContent = themes.length
      ? themes.slice(0, 3).map(function (t) { var p = Number(t.avgPct); return String(t.name || '').slice(0, 14) + (isFinite(p) ? ' ' + tkPct(p) : ''); }).join(' · ')
      : '테마 자료 없음';
    th.appendChild(tv);
    var src = el('span', 'tk-s');
    /* 테마 셀에는 시각을 또 쓰지 않는다(오른쪽 시계와 중복) — 출처만 짧게 */
    src.textContent = tl ? (themes.length ? '실시간 테마 랭킹' : '테마 자료 없음') : '—';
    th.appendChild(src);
    host.appendChild(th);

    var at = (tl && tl.generatedAtKst) || (sl && sl.generatedAtKst) || '';
    if ($('tkTime')) $('tkTime').textContent = at ? at + ' KST' : '--:--:--';
    /* 이번 회차에 실제로 받은 응답 수 — 0이면 직전 실측값을 '마지막 값'으로 남긴다(지어내지 않음) */
    var okN = (fresh == null) ? ((sl ? 1 : 0) + (br ? 1 : 0) + (tl ? 1 : 0)) : fresh;
    var dot = $('tkDot');
    if (dot) dot.className = 'tk-dot' + (okN >= 2 ? '' : ' err');
    if ($('tkConn')) $('tkConn').textContent = okN >= 2 ? '실시간' : okN === 1 ? '일부 지연' : '마지막 값';
    var tk = $('ticker');
    if (tk) tk.classList.remove('loading');
  }
  function tkFail() {
    var dot = $('tkDot');
    if (dot) dot.className = 'tk-dot err';
    if ($('tkConn')) $('tkConn').textContent = '연결 실패';
    var tk = $('ticker');
    if (tk) tk.classList.remove('loading');
  }
  function tkRefresh() {
    if (document.hidden || TK.busy) return;
    TK.busy = true;
    var now = Date.now();
    var jobs = [tkJson(API + '/api/stock-live?light=1', 14000), tkJson(API + '/api/macro-live?mode=breadth', 12000)];
    var wantTab = (now - TK.tabAt > 150000);
    if (wantTab) jobs.push(tkJson(API + '/api/tabs-live', 16000));
    Promise.all(jobs).then(function (rs) {
      TK.busy = false;
      var sl = rs[0], br = rs[1], tl = wantTab ? rs[2] : null;
      if (tl) { TK.tabAt = now; TK.last.tl = tl; }
      if (sl) TK.last.sl = sl;
      if (br) TK.last.br = br;
      var fresh = (sl ? 1 : 0) + (br ? 1 : 0) + (tl ? 1 : 0);
      if (fresh === 0 && !TK.last.sl && !TK.last.tl) { tkFail(); return; }
      /* 받은 것 + 직전 실측을 합쳐 그린다 — 한 소스가 늦어도 숫자를 지우지 않는다 */
      tkPaint(sl || TK.last.sl, br || TK.last.br, tl || TK.last.tl, fresh);
    }).catch(function () { TK.busy = false; tkFail(); });
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 🧱 단계별 명령 빌더 — 작업 유형 → 주제 → 개수(N건 중 M건) → 출력 방식
   *   · 서버 파서(contentPlan · researchBlogCount · topicBlogPlan)가 읽는 표현 그대로 쓴다.
   *   · 만든 문장을 미리 보여 주고, [📝 지시창에] / [🚀 바로 실행] 둘 다 제공한다.
   * ══════════════════════════════════════════════════════════════════════ */
  var BLD = { type: 'news', out: 'report', open: false };
  function bldState() {
    return {
      type: BLD.type, out: BLD.out,
      kw: String((($('bKw') || {}).value) || '').trim().slice(0, 40),
      pool: Number((($('bPool') || {}).value) || 10),
      pick: Number((($('bPick') || {}).value) || 3)
    };
  }
  function bldTaskOf(st) {
    var kw = st.kw ? '「' + st.kw + '」 ' : '오늘 ';
    if (st.out === 'blog') {
      return st.type === 'shop'
        ? kw + '상품으로 쇼핑 커넥트 블로그 글 1편 써줘'
        : kw + '내용으로 네이버 블로그 글 1편 써줘';
    }
    if (st.out === 'shorts') return kw + '내용으로 쇼츠 45초 대본 써줘';
    if (st.type === 'shop') return kw + '상품 1개를 고르고 동일 제품 블로그 ' + st.pick + '개를 딥서치해서 정리해줘';
    if (st.type === 'blog') return kw + '블로그 ' + st.pool + '건 중 ' + st.pick + '건 딥서치해서 핵심만 정리해줘';
    if (st.type === 'topic') return kw + '아이템 ' + st.pick + '개를 뽑고 각 아이템 블로그 3개를 딥서치해서 정리해줘';
    return kw + '관련 기사 ' + st.pool + '건 중 ' + st.pick + '건 골라 정리해줘';
  }
  function bldDeptOf(st) { return st.out === 'report' ? 'research' : 'content'; }
  function builderPreview() {
    var st = bldState();
    var pv = $('bPrev');
    if (pv) {
      pv.innerHTML = '';
      pv.appendChild(el('b', null, '지시 미리보기 · ' + DEPT_BY[bldDeptOf(st)].name));
      pv.appendChild(document.createElement('br'));
      pv.appendChild(document.createTextNode(bldTaskOf(st)));
    }
    var bd = $('builderBadge');
    if (bd) bd.textContent = { news: '기사', blog: '블로그', shop: '쇼핑', topic: '주제' }[st.type] + ' · ' + st.pick + '건';
  }
  function builderPick(group, value) {
    if (group === 'type') BLD.type = value;
    if (group === 'out') BLD.out = value;
    Array.prototype.forEach.call(document.querySelectorAll('#builderPanel [data-b' + group + ']'), function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-b' + group) === value));
    });
    builderPreview();
  }
  function builderToggle(open) {
    BLD.open = (open == null) ? !BLD.open : !!open;
    if ($('builderPanel')) $('builderPanel').setAttribute('data-open', BLD.open ? '1' : '0');
    if ($('builderHead')) $('builderHead').setAttribute('aria-expanded', String(BLD.open));
    if ($('builderBody')) $('builderBody').hidden = !BLD.open;
    if (BLD.open) builderPreview();
  }
  function builderFill() {
    var st = bldState(), key = bldDeptOf(st), task = bldTaskOf(st);
    selectDept(key, false);
    setMode('new');
    $('taskInput').value = task;
    state.rvAuto = false;
    try { $('taskInput').focus(); } catch (e) {}
    toast('빌더 지시문을 채웠습니다 — 🚀 지시 실행을 누르면 ' + DEPT_BY[key].short + '팀이 시작합니다.', '📝');
  }
  function builderRun() {
    var st = bldState(), key = bldDeptOf(st), task = bldTaskOf(st);
    if (state.busy[key]) { toast(DEPT_BY[key].short + ' 직원이 지금 작업 중입니다 — 끝나면 다시 눌러 주세요.', '⏳'); return; }
    selectDept(key, false);
    setMode('new');
    $('taskInput').value = task;
    state.rvAuto = false;
    log('req', '빌더 실행 → ' + DEPT_BY[key].name + ': ' + task);
    runTaskNow(task, key, { force: true, natural: false });
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 🛍️ 체험단 빠른 조건 토글 — 누르면 지시문이 바로 맞춰지고,
   *    실행할 때 같은 조건이 구조화 filters 로도 서버에 함께 간다(이중 반영).
   * ══════════════════════════════════════════════════════════════════════ */
  var RV = { type: 'any', face: 'any', area: 'all', n: 5 };
  var RV_LAST = '';
  function revSummary() {
    return '체험단 ' + RV.n + '건 · ' + (RV.type === 'delivery' ? '배송형만' : '방문형 포함')
      + ' · ' + (RV.face === 'off' ? '얼굴노출 X' : '얼굴노출 무관')
      + ' · 지역 ' + (RV.area === 'dongtan' ? '동탄' : '전체');
  }
  function revTask() {
    return '체험단 ' + RV.n + '건'
      + (RV.type === 'delivery' ? ' · 배송형만' : '')
      + (RV.face === 'off' ? ' · 얼굴노출 없는 캠페인만' : '')
      + (RV.area === 'dongtan' ? ' · 동탄 지역만' : '')
      + ' 골라서 신청 한마디까지 정리해줘';
  }
  function revSyncTask() {
    var inp = $('taskInput');
    if (!inp) return;
    var cur = String(inp.value || '').trim();
    if (cur && cur !== RV_LAST) return;          /* 사용자가 직접 쓴 지시문은 덮지 않는다 */
    RV_LAST = revTask();
    inp.value = RV_LAST;
    state.rvAuto = true;
  }
  function renderRevOpts() {
    ['type', 'face', 'area', 'n'].forEach(function (g) {
      Array.prototype.forEach.call(document.querySelectorAll('#reviewOpts [data-rv="' + g + '"]'), function (b) {
        var v = b.getAttribute('data-v');
        var on = (g === 'n') ? Number(v) === Number(RV.n) : v === RV[g];
        b.setAttribute('aria-pressed', String(on));
      });
    });
    if ($('revSum')) $('revSum').textContent = revSummary();
    revSyncTask();
  }

  /* ── 체험단 캠페인 1건 → content-v2 스튜디오로 그대로 넘기기 ── */
  function reviewToStudio(p) {
    if (!p) return;
    var payload = {
      v: 2, at: new Date().toISOString(), dept: 'review', cat: 'revu', catLabel: '🎁 리뷰',
      kind: '체험단 리뷰', request: '체험단 캠페인 리뷰 글 1편',
      title: String(p.title || '').slice(0, 80),
      headline: [p.platform, p.offer].filter(Boolean).join(' · ').slice(0, 120),
      body: '■ 캠페인\n· ' + (p.title || '') + '\n· ' + [p.platform, p.deadline ? '마감 ' + p.deadline : '', p.dday].filter(Boolean).join(' / ')
        + (p.offer ? '\n· 제공: ' + p.offer : '') + (p.url ? '\n· ' + p.url : '')
        + '\n\n■ 신청 한마디\n' + (p.applyLine || '(아직 없음 — 다시 골라 주세요)')
        + '\n\n■ 리뷰 초점\n· 직접 써 보고 좋았던 점·아쉬운 점을 솔직하게\n· 사진은 얼굴 없이 제품·사용 장면 중심',
      shots: [], products: [], books: []
    };
    try { localStorage.setItem('fox_studio_handoff', JSON.stringify(payload)); } catch (e) {}
    window.open('https://stock-dashboard-live-bice.vercel.app/content-v2.html?handoff=1', '_blank', 'noopener');
    toast('스튜디오로 넘겼습니다 — 캠페인·신청 한마디가 채워진 채로 열립니다.', '✍️');
    log('ok', '체험단 캠페인 → 스튜디오 핸드오프: ' + String(p.title || '').slice(0, 40));
  }

  /* ── 후보 체크박스 선택 상태 ── */
  function ideaSelItems() {
    var out = [];
    (IDEA.items || []).forEach(function (it, i) { if (IDEA.sel[i]) out.push(it); });
    return out;
  }
  function ideaSelSync() {
    var picks = ideaSelItems();
    var n = picks.length;
    if ($('ideaSelCount')) $('ideaSelCount').textContent = '선택 ' + n + '개';
    var b = $('ideaSelRun');
    if (b) { b.textContent = '🔍 선택한 ' + n + '개 딥서치하기'; b.disabled = !n; }
  }
  function ideaSelSet(all) {
    IDEA.sel = {};
    if (all) (IDEA.items || []).forEach(function (it, i) { IDEA.sel[i] = true; });
    Array.prototype.forEach.call(document.querySelectorAll('#ideaList .idcard'), function (card, i) {
      var cb = card.querySelector('.idcb');
      if (cb) cb.checked = !!IDEA.sel[i];
      card.classList.toggle('picked', !!IDEA.sel[i]);
    });
    ideaSelSync();
  }
  /* 선택한 후보 여러 개 → 리서치팀 한 번 실행. 고른 후보 제목·링크만 지시문에 넣는다. */
  function ideaSelRun() {
    var picks = ideaSelItems();
    if (!picks.length) return;
    var kind = picks[0].kind;
    var lines = picks.map(function (it, i) {
      var t = ideaClean(it.title).slice(0, 70);
      return (i + 1) + ') 「' + t + '」' + (it.link ? ' ' + it.link : '');
    }).join('\n');
    var task = '아래 후보 ' + picks.length + '개' + (kind === 'shop' ? '의 상품' : '') + '만 딥서치해서 후보별로 나눠 정리해줘. '
      + '다른 후보·다른 주제로 새지 말고, 확인하지 못한 것은 그렇게 적어.\n'
      + lines
      + '\n각 후보마다 핵심 3줄과 출처를 적고, 관련 블로그 3개 본문을 확인해.';
    var target = 'research';
    if (state.busy[target]) { $('taskInput').value = task; toast('리서치팀이 지금 작업 중입니다 — 끝나면 🚀 지시 실행을 눌러 주세요.', '⏳'); return; }
    selectDept(target, false);
    setMode('new');
    $('taskInput').value = task;
    state.rvAuto = false;
    log('req', '후보 ' + picks.length + '개 선택 → 리서치팀 딥서치: ' + picks.map(function (p) { return String(p.title || '').slice(0, 20); }).join(', '));
    runTaskNow(task, target, {
      force: true,
      natural: false,
      q: picks.length === 1 ? (picks[0].q || '') : '',
      candidates: picks.map(function (p) { return { title: p.title, link: p.link, kind: p.kind }; })
    });
  }

  /* ── 📖 사용법 모달 ── */
  function helpText() {
    return '🦊 폭스 컴퍼니 사용법\n\n'
      + DEPTS.map(function (d) { return d.icon + ' ' + d.name + ' — ' + d.role; }).join('\n')
      + '\n\n1) 부서를 고르고 한 줄로 지시하거나, 🧱 단계별 명령 빌더로 4단계만 고르면 지시문이 완성됩니다.'
      + '\n2) 🔎 후보 패널에서 기사·블로그·상품 후보를 체크박스로 골라 [🔍 선택한 N개 딥서치하기] 한 번이면 리서치팀이 그 후보만 봅니다.'
      + '\n3) 체험단팀은 🛍️ 빠른 조건(배송형만·얼굴노출 X·동탄·5/10개)만 눌러도 그대로 반영되고, 캠페인마다 [✍️ 이 캠페인으로 글 쓰기]로 스튜디오에 넘깁니다.'
      + '\n4) 콘텐츠·수익화팀의 스튜디오 바로가기(콘텐츠 · AURA · 이모티콘 · 쇼츠)로 원고·곡·이모티콘·영상까지 이어집니다.'
      + '\n5) ⏳ 결재함 · 🤝 합동 회의 · 🔁 연쇄 루틴 · 🧠 기억 메모로 아침 일을 한 번에 처리하고, 책상 색으로 누가 무엇을 하는지 바로 봅니다.';
  }
  function openHelp() {
    var body = $('modalBody');
    body.innerHTML = '';
    var wrap = el('div', 'help');
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    wrap.style.gap = '9px';

    var intro = el('div', 'hsec');
    intro.appendChild(el('h3', null, '🦊 폭스 컴퍼니는 이렇게 씁니다'));
    var ol = document.createElement('ul');
    ['부서를 고르고 한 줄로 지시하거나, 🧱 단계별 명령 빌더로 4단계(작업·주제·개수·출력)만 고르면 지시문이 자동으로 완성됩니다.',
      '🔎 후보 패널에서 기사·블로그·상품 후보를 체크박스로 여러 개 골라 [🔍 선택한 N개 딥서치하기]를 누르면 리서치팀이 그 후보들만 봅니다.',
      '체험단팀은 🛍️ 빠른 조건(배송형만 · 얼굴노출 X · 동탄 · 5/10개)만 눌러도 지시문과 서버 필터에 동시에 반영됩니다.',
      '⏳ 상단 [결재 N]을 누르면 오늘 결재함이 열립니다 — 마감 임박 체험단·결재 대기 산출물·오늘 일정·주의 종목을 [✅ 진행] / [❌ 패스]로 바로 처리합니다.',
      '🤝 [합동 회의]는 주제 하나로 2~3개 부서가 각자 의견을 내고 합의 실행안 1개로 묶어 산출물함에 넣습니다(회의 테이블을 눌러도 열립니다).',
      '🔁 [연쇄 루틴]은 자주 쓰는 2~3단계 부서 연쇄를 카드로 저장해 ▶ 한 번에 순서대로 돌립니다(↳ 단계는 앞 단계 결과를 이어받음).',
      '🧠 부서 패널의 [기억 메모]에 한 줄 남기면, 또는 "앞으로 ~ 위주로만 기억해"라고 말하면 그 부서가 다음 지시부터 항상 지킵니다.',
      '책상 모니터·테두리·작업 칩 색 = 대기(회색) · 작업·검색(파랑 펄스) · 승인 대기(호박) · 오류(빨강) · 완료(초록).',
      '결과는 오른쪽 [📄 이번 지시 결과]에 남고, [📦 결재·산출물함]에서 복사·텔레그램·스튜디오 넘기기를 합니다.'].forEach(function (t) {
      ol.appendChild(el('li', null, t));
    });
    intro.appendChild(ol);
    wrap.appendChild(intro);

    var msec = el('div', 'hsec');
    msec.appendChild(el('h3', null, '📒 업무 매뉴얼 · 👍 좋아요 / 🔁 다시'));
    var mul = document.createElement('ul');
    ['📒 [매뉴얼] 탭 — 전사 매뉴얼(모든 부서 공통)과 부서 매뉴얼(그 부서만)을 L01·L02 번호로 관리합니다. [✏️ 고치기] · [🗑 빼기] · [🧹 전체 초기화].',
      '규칙마다 출처 배지가 붙습니다 — 🔁 다시 이유(결과 카드에서 적은 사유) · ✏️ 직접 추가(매뉴얼 탭에서 쓴 규칙).',
      '부서에 지시할 때마다 [전사 + 그 부서] 매뉴얼이 함께 전달되어 프롬프트의 최우선 규칙이 됩니다.',
      '결과 카드 위 [🧭 무엇이 핵심인가 / 🔎 확인 포인트 / 기준 검수]에서 핵심·확인할 것·매뉴얼 적용 수·수치 대조·출처를 한눈에 봅니다.',
      '결과 카드 아래 [👍 좋아요]는 그 방향을 긍정 기록으로 남기고, [🔁 다시]는 사유를 한 줄 받아 매뉴얼 규칙으로 쌓은 뒤 같은 지시를 즉시 다시 실행합니다.',
      '매뉴얼은 Supabase(fox_company_manuals_v1)와 이 브라우저(localStorage) 양쪽에 저장되어 새로고침해도 유지됩니다.'].forEach(function (t) {
      mul.appendChild(el('li', null, t));
    });
    msec.appendChild(mul);
    wrap.appendChild(msec);

    var dsec = el('div', 'hsec');
    dsec.appendChild(el('h3', null, '🏢 8개 부서 역할'));
    var tb = document.createElement('table');
    tb.className = 'htab';
    var thead = document.createElement('tr');
    ['부서', '담당', '하는 일'].forEach(function (h) { thead.appendChild(el('th', null, h)); });
    tb.appendChild(thead);
    DEPTS.forEach(function (d) {
      var tr = document.createElement('tr');
      tr.appendChild(el('td', null, d.icon + ' ' + d.name));
      tr.appendChild(el('td', null, d.staff));
      tr.appendChild(el('td', null, d.role));
      tb.appendChild(tr);
    });
    dsec.appendChild(tb);
    wrap.appendChild(dsec);

    var bsec = el('div', 'hsec');
    bsec.appendChild(el('h3', null, '🧱 단계별 명령 빌더 (리서치·콘텐츠팀)'));
    var bul = document.createElement('ul');
    ['① 작업 유형 — 기사 / 블로그 / 쇼핑커넥트 / 주제탐색 중 하나를 고릅니다.',
      '② 주제·키워드 — 예: 전고체 배터리, 아기 치약. 비우면 오늘 기본 소재로 돕니다.',
      '③ 개수 — "10건 찾기"에서 "3건 선별"처럼 N건 중 M건으로 지시합니다.',
      '④ 출력 방식 — 📄 보고서(리서치팀) · ✍️ 블로그 원고 · 🎬 쇼츠 대본(콘텐츠팀).',
      '아래 미리보기 문장을 확인하고 [📝 지시창에]로 담거나 [🚀 바로 실행]을 누르면 됩니다.'].forEach(function (t) {
      bul.appendChild(el('li', null, t));
    });
    bsec.appendChild(bul);
    wrap.appendChild(bsec);

    var isec = el('div', 'hsec');
    isec.appendChild(el('h3', null, '☑ 후보 체크박스 다중 선택 딥서치'));
    var iul = document.createElement('ul');
    ['🔎 후보 먼저 찾아서 고르기 → 📰 기사 / 🟢 블로그 / 🛍️ 쇼핑 커넥트 중 골라 후보를 불러옵니다.',
      '카드마다 체크박스가 있습니다. 원하는 후보만 원하는 개수만큼 체크하세요. (카드 본문을 눌러도 선택됩니다)',
      '[🔍 선택한 N개 딥서치하기]를 누르면 고른 후보의 제목·링크만 지시문에 담겨 리서치팀이 실행합니다.',
      '한 개만 볼 때는 카드의 [🔍 바로 딥서치] · [✍️ 글쓰기 초안]을 쓰면 됩니다.'].forEach(function (t) {
      iul.appendChild(el('li', null, t));
    });
    isec.appendChild(iul);
    wrap.appendChild(isec);

    var ssec = el('div', 'hsec');
    ssec.appendChild(el('h3', null, '✍️ 스튜디오 연동'));
    var sul = document.createElement('ul');
    ['콘텐츠·스튜디오팀 — 콘텐츠 스튜디오(content-v2) · 🎵 AURA(작곡) · 🎨 이모티콘 · 🎬 쇼츠 편집기 바로가기.',
      '체험단·리뷰팀 — 캠페인마다 [✍️ 이 캠페인으로 글 쓰기]를 누르면 캠페인·신청 한마디가 채워진 채 스튜디오가 열립니다.',
      '수익화 PRO팀 — 블로그·쇼츠·쇼핑커넥트·제휴·체험단 수익 루틴을 점검하고 같은 스튜디오로 이어집니다.'].forEach(function (t) {
      sul.appendChild(el('li', null, t));
    });
    ssec.appendChild(sul);
    wrap.appendChild(ssec);

    var tsec = el('div', 'hsec');
    tsec.appendChild(el('h3', null, '📊 상단 전광판'));
    var tul = document.createElement('ul');
    ['코스피·코스닥·야간선물·원/달러·상승/하락 종목수·거래대금·오늘의 주도 테마 Top3를 실측 값으로 보여 줍니다.',
      '값이 없는 항목은 지어내지 않고 — 로 남깁니다. 45초마다, 화면이 보일 때만 갱신합니다.'].forEach(function (t) {
      tul.appendChild(el('li', null, t));
    });
    tsec.appendChild(tul);
    wrap.appendChild(tsec);

    body.appendChild(wrap);
    $('modalTitle').textContent = '📖 폭스 컴퍼니 사용법';
    $('modalSub').textContent = '8부서 · 명령 빌더 · 후보 체크박스 · 체험단 조건 · 스튜디오 연동';
    $('modalCopy').onclick = function () { copyText(helpText(), '사용법을 복사했습니다.'); };
    $('modal').classList.remove('hidden');
  }

  function bindTicker() {
    if (!$('ticker')) return;
    setTimeout(tkRefresh, 600);
    TK.timer = setInterval(tkRefresh, 45000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) tkRefresh(); });
  }

  function bindBuilder() {
    if (!$('builderPanel')) return;
    $('builderHead').addEventListener('click', function () { builderToggle(); });
    Array.prototype.forEach.call(document.querySelectorAll('#builderPanel [data-btype]'), function (b) {
      b.addEventListener('click', function () { builderPick('type', b.getAttribute('data-btype')); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('#builderPanel [data-bout]'), function (b) {
      b.addEventListener('click', function () { builderPick('out', b.getAttribute('data-bout')); });
    });
    ['bKw', 'bPool', 'bPick'].forEach(function (id) {
      var n = $(id);
      if (!n) return;
      n.addEventListener('input', builderPreview);
      n.addEventListener('change', builderPreview);
      n.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); builderPreview(); } });
    });
    $('bFill').addEventListener('click', builderFill);
    $('bRun').addEventListener('click', builderRun);
  }

  function bindReviewOpts() {
    if (!$('reviewOpts')) return;
    Array.prototype.forEach.call(document.querySelectorAll('#reviewOpts [data-rv]'), function (b) {
      b.addEventListener('click', function () {
        var g = b.getAttribute('data-rv'), v = b.getAttribute('data-v');
        if (g === 'n') RV.n = Number(v) || 5;
        else RV[g] = v;
        /* 토글은 사용자가 방금 누른 조건이다 — 지시창 문장을 그 값으로 맞춘다(직접 쓴 글이면 덮지 않는다) */
        var inp = $('taskInput');
        var cur = inp ? String(inp.value || '').trim() : '';
        if (inp && (!cur || cur === RV_LAST || state.sel === 'review')) {
          RV_LAST = revTask();
          inp.value = RV_LAST;
          state.rvAuto = true;
        }
        renderRevOpts();
        toast('조건 반영 — ' + revSummary(), '🛍️');
      });
    });
    var inp = $('taskInput');
    if (inp) inp.addEventListener('input', function () { if (String(inp.value || '').trim() !== RV_LAST) state.rvAuto = false; });
  }

  /* ══════════════════════════════════════════════════════════════════════
   * 🧠 기억 메모 · ⏳ 아침 1초 결재함 · 🤝 합동 회의 · 🔁 연쇄 루틴 (2026-12-05 2단계)
   * ══════════════════════════════════════════════════════════════════════ */
  function showModal(title, sub) {
    $('modalTitle').textContent = title || '';
    $('modalSub').textContent = sub || '';
    $('modalBody').innerHTML = '';
    $('modal').classList.remove('hidden');
  }

  /* ══════════════════════════════════════════════════════════════════
   * 📒 업무 매뉴얼 · 👍/🔁 결과 피드백 학습 (2026-12-05)
   *   · 전사 매뉴얼(모든 부서 공통) + 부서 매뉴얼(그 부서만)
   *   · 저장: localStorage(foxco3.manuals) + Supabase(fox_company_manuals_v1)
   *     서버 저장이 실패해도 로컬로 계속 쓰고, 새로고침해도 유지된다.
   *   · 부서 지시를 실행할 때마다 [전사 + 그 부서] 목록을 payload.manuals 로 보내고,
   *     서버가 그 목록을 프롬프트 '최우선 규칙'으로 주입한다.
   *   · 번호(L01…)는 만든 순서로 고정 — 빼도 다시 매기지 않는다.
   * ══════════════════════════════════════════════════════════════════ */
  var MN_MAX = 40, MN_LEN = 300;
  var MN_SRC_LABEL = { retry: '🔁 다시 이유', manual: '✏️ 직접 추가', ai: '🤖 AI 제안' };
  function mnId() { return 'mn' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
  function mnNo(n) { var v = Math.max(0, Number(n) || 0); return 'L' + (v < 10 ? '0' + v : String(v)); }
  function mnSrc(v) { return v === 'retry' || v === 'ai' ? v : 'manual'; }
  function mnNewDoc() { return { v: 1, seq: 0, company: [], depts: {} }; }
  function mnRules(list) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (x) {
      var text = String((x && x.text) || '').replace(/\s+/g, ' ').trim().slice(0, MN_LEN);
      if (text.length < 2) return;
      out.push({ id: String((x && x.id) || mnId()), n: Math.max(0, Number(x && x.n) || 0), text: text, src: mnSrc(x && x.src), at: String((x && x.at) || '') });
    });
    return out;
  }
  /* 전사·부서를 통틀어 번호가 겹치지 않게 한다 — 서버(manualsDocOf)와 같은 규칙 */
  function mnNumber(company, deptLists) {
    var all = [company].concat(deptLists), flat = [], used = {}, max = 0;
    all.forEach(function (l) { (l || []).forEach(function (x) { flat.push(x); }); });
    flat.forEach(function (x) { if (x.n > 0 && !used[x.n]) { used[x.n] = 1; if (x.n > max) max = x.n; } else x.n = 0; });
    all.forEach(function (l) { (l || []).forEach(function (x) { if (!x.n) { max += 1; x.n = max; } }); });
    return max;
  }
  function mnNorm(d) {
    d = (d && typeof d === 'object') ? d : {};
    var company = mnRules(d.company || d.global);
    var rawDepts = (d.depts && typeof d.depts === 'object') ? d.depts : {};
    var keys = Object.keys(rawDepts).filter(function (k) { return !!DEPT_BY[k]; });
    var lists = keys.map(function (k) { return mnRules(rawDepts[k]); });
    var maxN = mnNumber(company, lists);
    var doc = { v: 1, seq: Math.max(Number(d.seq) || 0, maxN), updatedAt: String(d.updatedAt || ''), company: company, depts: {} };
    keys.forEach(function (k, i) { if (lists[i].length) doc.depts[k] = lists[i]; });
    return doc;
  }
  function mnDoc() { return state.manuals || mnNewDoc(); }
  function mnDeptList(key) { return (mnDoc().depts || {})[key || state.sel] || []; }
  function mnScopeList(scope, key) { return scope === 'company' ? (mnDoc().company || []) : mnDeptList(key); }
  /* 전사 → 부서 순서 — 프롬프트·화면이 같은 순서로 본다 */
  function mnOf(key) {
    var out = [];
    (mnDoc().company || []).forEach(function (x) { out.push(mnWith(x, 'company')); });
    (mnDeptList(key) || []).forEach(function (x) { out.push(mnWith(x, 'dept')); });
    return out;
  }
  function mnWith(x, scope) { return { id: x.id, n: x.n, text: x.text, src: x.src, scope: scope, at: x.at }; }
  function mnPayload(key) {
    var list = mnOf(key);
    return {
      company: (mnDoc().company || []).map(function (x) { return { n: x.n, text: x.text, src: x.src }; }),
      dept: (mnDeptList(key) || []).map(function (x) { return { n: x.n, text: x.text, src: x.src }; }),
      count: list.length,
      list: list.map(function (x) { return { n: mnNo(x.n), text: x.text, src: x.src, scope: x.scope }; }).slice(0, 20)
    };
  }
  function mnSaveLocal() { lsSet(LS.manuals, JSON.stringify(state.manuals || mnNewDoc())); }
  /* 바뀐 시각을 문서에 남긴다 — 새로고침·다른 기기에서 '어느 쪽이 최신인지' 가른다 */
  function mnTouch(doc) { doc.updatedAt = new Date().toISOString(); return doc; }
  function mnLoadLocal() {
    try { state.manuals = mnNorm(JSON.parse(lsGet(LS.manuals, '{}') || '{}')); } catch (e) { state.manuals = mnNewDoc(); }
  }
  /* 서버(Supabase fox_company_manuals_v1) 저장 — 실패해도 로컬은 그대로 남는다 */
  function mnPush() {
    var doc = JSON.parse(JSON.stringify(state.manuals || mnNewDoc()));
    return post({ action: 'manuals_save', doc: doc }, 20000).then(function (r) {
      if (r && r.ok && r.manuals) {
        state.manuals = mnNorm(r.manuals);
        mnSaveLocal(); renderManuals();
        if ($('mnNote')) $('mnNote').textContent = '✅ 저장됨 — Supabase fox_company_manuals_v1 · 이 브라우저 localStorage';
        return true;
      }
      if (r && r.ok) {           /* 서버가 저장은 했지만 문서를 돌려주지 않는 배포판 */
        if ($('mnNote')) $('mnNote').textContent = '저장: Supabase fox_company_manuals_v1 · 이 브라우저 localStorage';
        return true;
      }
      log('warn', '매뉴얼 서버 저장 실패 — 이 브라우저에만 저장했습니다. ' + errText(r));
      if ($('mnNote')) $('mnNote').textContent = '⚠️ 서버 저장 실패 — 이 브라우저(localStorage)에만 저장 중 · 새로고침해도 유지됩니다';
      return false;
    });
  }
  function mnLoad() {
    mnLoadLocal();
    renderManuals();
    return post({ action: 'manuals', dept: state.sel }, 15000).then(function (r) {
      if (!r || !r.ok || !r.manuals) {
        if ($('mnNote')) $('mnNote').textContent = '이 브라우저(localStorage) 매뉴얼로 동작합니다 — 서버 조회 실패';
        return false;
      }
      var doc = mnNorm(r.manuals);
      var localHas = (mnDoc().company || []).length || Object.keys(mnDoc().depts || {}).length;
      var serverHas = (doc.company || []).length || Object.keys(doc.depts || {}).length;
      var localAt = Date.parse((mnDoc() || {}).updatedAt || '') || 0;
      var serverAt = Date.parse(doc.updatedAt || '') || 0;
      if (r.stored === false) {
        if ($('mnNote')) $('mnNote').textContent = '⚠️ 서버 저장소를 읽지 못했습니다 — 이 브라우저(localStorage) 매뉴얼로 동작합니다';
      } else if (serverHas && serverAt >= localAt) {
        state.manuals = doc; mnSaveLocal(); renderManuals();
        if ($('mnNote')) $('mnNote').textContent = '저장: Supabase fox_company_manuals_v1 · 이 브라우저 localStorage';
        log('ok', '📒 매뉴얼 서버본을 읽었습니다 — 전사 ' + (doc.company || []).length + '건');
      } else if (localHas) {
        /* 이 브라우저가 더 최신(방금 고친 규칙·오프라인 편집분) → 서버로 올린다 */
        mnPush();
      } else {
        state.manuals = doc; mnSaveLocal(); renderManuals();
      }
      return true;
    });
  }
  /* 규칙 추가 — 같은 문장은 중복 저장하지 않는다. 만든 규칙(번호 포함)을 돌려준다 */
  function mnAddRule(scope, key, text, src) {
    var t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, MN_LEN);
    if (t.length < 2) return null;
    var doc = JSON.parse(JSON.stringify(mnDoc()));
    if (scope !== 'company' && !DEPT_BY[key]) return null;
    var list = scope === 'company' ? (doc.company || []) : ((doc.depts || {})[key] || []);
    if (list.some(function (x) { return x.text === t; })) return null;
    var n = Math.max(0, Number(doc.seq) || 0) + 1;
    var item = { id: mnId(), n: n, text: t, src: mnSrc(src), at: new Date().toISOString() };
    if (scope === 'company') doc.company = (doc.company || []).concat([item]).slice(-MN_MAX);
    else {
      doc.depts = doc.depts || {};
      doc.depts[key] = (doc.depts[key] || []).concat([item]).slice(-MN_MAX);
    }
    doc.seq = n;
    state.manuals = mnNorm(mnTouch(doc));
    mnSaveLocal();
    renderManuals();
    var saved = mnOf(scope === 'company' ? key : key).filter(function (x) { return x.id === item.id; })[0];
    return { item: saved || item, no: mnNo((saved || item).n) };
  }
  function mnUpdateRule(scope, key, id, text) {
    var t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, MN_LEN);
    if (t.length < 2) return false;
    var doc = JSON.parse(JSON.stringify(mnDoc()));
    var list = scope === 'company' ? (doc.company || []) : ((doc.depts || {})[key] || []);
    var hit = list.filter(function (x) { return x.id === id; })[0];
    if (!hit) return false;
    hit.text = t; hit.at = new Date().toISOString();
    state.manuals = mnNorm(mnTouch(doc));
    mnSaveLocal(); renderManuals();
    return true;
  }
  function mnRemoveRule(scope, key, id) {
    var doc = JSON.parse(JSON.stringify(mnDoc()));
    if (scope === 'company') doc.company = (doc.company || []).filter(function (x) { return x.id !== id; });
    else if (doc.depts && doc.depts[key]) {
      doc.depts[key] = doc.depts[key].filter(function (x) { return x.id !== id; });
      if (!doc.depts[key].length) delete doc.depts[key];
    }
    state.manuals = mnNorm(mnTouch(doc));
    mnSaveLocal(); renderManuals();
  }
  function mnResetScope(scope, key) {
    var doc = JSON.parse(JSON.stringify(mnDoc()));
    if (scope === 'company') doc.company = [];
    else if (doc.depts) delete doc.depts[key];
    state.manuals = mnNorm(mnTouch(doc));
    mnSaveLocal(); renderManuals();
  }

  /* ── 매뉴얼 탭 그리기 ── */
  function mnScopeNow() { return state.manualScope === 'dept' ? 'dept' : 'company'; }
  function mnDeptNow() { return state.manualDept || state.sel; }
  function renderManuals() {
    if (!$('mnList')) return;
    var scope = mnScopeNow();
    var key = mnDeptNow();
    var company = mnDoc().company || [];
    var deptList = mnDeptList(key);
    var d = DEPT_BY[key] || {};
    if ($('mnCount')) $('mnCount').textContent = '전사 ' + company.length + ' · ' + (d.short || '부서') + ' ' + deptList.length;
    if ($('mnAddTo')) $('mnAddTo').textContent = scope === 'company' ? '전사 공통' : (d.name || '부서') + ' 전용';
    Array.prototype.forEach.call(document.querySelectorAll('#pane-manual [data-mn]'), function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-mn') === scope));
    });
    var sel = $('mnDept');
    if (sel) {
      sel.style.display = scope === 'dept' ? '' : 'none';
      if (!sel.options.length) {
        DEPTS.forEach(function (x) {
          var o = document.createElement('option');
          o.value = x.key; o.textContent = x.icon + ' ' + x.name;
          sel.appendChild(o);
        });
      }
      if (sel.value !== key) sel.value = key;
    }
    var reset = $('mnReset');
    if (reset) {
      reset.textContent = state.mnResetArm === 1 ? (scope === 'company' ? '⚠️ 전사 매뉴얼을 정말 지울까요? 한 번 더' : '⚠️ 이 부서 매뉴얼을 정말 지울까요? 한 번 더') : '🧹 전체 초기화';
      reset.style.borderColor = state.mnResetArm === 1 ? 'var(--bad)' : '';
      reset.style.color = state.mnResetArm === 1 ? 'var(--bad)' : '';
    }
    var box = $('mnList');
    box.innerHTML = '';
    var list = scope === 'company' ? company : deptList;
    if (!list.length) {
      box.appendChild(el('div', 'mn-empty', scope === 'company'
        ? '전사 매뉴얼이 없습니다 — 위에서 첫 규칙을 추가하거나, 결과 카드의 [🔁 다시]에 이유를 적어 보세요.'
        : (d.name || '이 부서') + ' 매뉴얼이 없습니다 — 이 부서 결과의 [🔁 다시]에 이유를 적으면 여기에 쌓입니다.'));
      return;
    }
    list.forEach(function (x) {
      var editing = state.mnEdit && state.mnEdit.id === x.id && state.mnEdit.scope === scope;
      var card = el('div', 'mnitem' + (editing ? ' editing' : ''));
      var top = el('div', 'mn-top');
      top.appendChild(el('span', 'mn-n', mnNo(x.n)));
      top.appendChild(el('span', 'mn-tx', x.text));
      card.appendChild(top);
      var meta = el('div', 'mn-meta');
      var sc = el('span', 'srcchip ' + x.src, MN_SRC_LABEL[x.src] || MN_SRC_LABEL.manual);
      meta.appendChild(sc);
      meta.appendChild(el('span', 'tag', scope === 'company' ? '🏢 전사 공통' : '📁 ' + (d.name || '부서') + ' 전용'));
      if (x.at) meta.appendChild(el('span', 'tag', shortAt(x.at)));
      card.appendChild(meta);
      if (editing) {
        var row = el('div', 'mn-edit');
        var inp = document.createElement('input');
        inp.type = 'text'; inp.maxLength = MN_LEN; inp.value = x.text;
        inp.setAttribute('aria-label', '매뉴얼 규칙 고치기');
        var save = el('button', 'sbtn', '저장');
        save.type = 'button';
        var doSave = function () {
          var v = String(inp.value || '').trim();
          if (v.length < 2) { toast('2자 이상 적어 주세요.', '⚠️'); inp.focus(); return; }
          mnUpdateRule(scope, key, x.id, v);
          state.mnEdit = null;
          renderManuals();
          mnPush();
          toast('매뉴얼 ' + mnNo(x.n) + ' 고쳤습니다 — 다음 지시부터 반영됩니다.', '✏️');
          log('ok', '📒 매뉴얼 수정 ' + mnNo(x.n) + ': ' + v.slice(0, 40));
        };
        save.addEventListener('click', doSave);
        inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') doSave(); });
        var cancel = el('button', 'sbtn', '취소');
        cancel.type = 'button';
        cancel.addEventListener('click', function () { state.mnEdit = null; renderManuals(); });
        row.appendChild(inp); row.appendChild(save); row.appendChild(cancel);
        card.appendChild(row);
      } else {
        var acts = el('div', 'mn-acts');
        var ed = el('button', null, '✏️ 고치기');
        ed.type = 'button';
        ed.addEventListener('click', function () { state.mnEdit = { scope: scope, dept: key, id: x.id }; renderManuals(); });
        var rm = el('button', 'del', '🗑 빼기');
        rm.type = 'button';
        rm.addEventListener('click', function () {
          mnRemoveRule(scope, key, x.id);
          mnPush();
          toast('매뉴얼 ' + mnNo(x.n) + '을 뺐습니다.', '🗑');
          log('ok', '📒 매뉴얼 빼기 ' + mnNo(x.n) + ': ' + x.text.slice(0, 40));
        });
        acts.appendChild(ed); acts.appendChild(rm);
        card.appendChild(acts);
      }
      box.appendChild(card);
    });
  }
  function mnAddFromInput() {
    var inp = $('mnInput');
    var v = inp ? String(inp.value || '').trim() : '';
    if (v.length < 2) { toast('매뉴얼로 넣을 규칙을 2자 이상 적어 주세요.', '⚠️'); if (inp) inp.focus(); return; }
    var scope = mnScopeNow();
    var key = mnDeptNow();
    var added = mnAddRule(scope, key, v, 'manual');
    if (!added) { toast('이미 같은 규칙이 있습니다.', '📒'); return; }
    if (inp) inp.value = '';
    mnPush();
    toast('📒 매뉴얼 ' + added.no + ' 추가 — 다음 지시부터 최우선으로 반영됩니다.', '📒');
    log('ok', '📒 매뉴얼 추가 ' + added.no + ' (' + (scope === 'company' ? '전사' : (DEPT_BY[key] || {}).short || key) + '): ' + v.slice(0, 40));
  }
  function mnResetClick() {
    var scope = mnScopeNow();
    var key = mnDeptNow();
    if (state.mnResetArm !== 1) {
      state.mnResetArm = 1;
      renderManuals();
      setTimeout(function () { if (state.mnResetArm === 1) { state.mnResetArm = 0; renderManuals(); } }, 4000);
      toast('한 번 더 누르면 ' + (scope === 'company' ? '전사 매뉴얼' : (DEPT_BY[key] || {}).name + ' 매뉴얼') + '을 모두 지웁니다.', '⚠️');
      return;
    }
    state.mnResetArm = 0;
    mnResetScope(scope, key);
    mnPush();
    toast((scope === 'company' ? '전사 매뉴얼' : '부서 매뉴얼') + '을 초기화했습니다.', '🧹');
    log('warn', '📒 매뉴얼 초기화 — ' + (scope === 'company' ? '전사' : key));
  }

  /* ── 결과 카드 상단: 무엇이 핵심인가 / 확인 포인트 / 기준 검수 ── */
  function resultManuals(r, key) {
    if (r && r.manuals && typeof r.manuals.count === 'number') return r.manuals;
    return state.sentManuals[key] || null;
  }
  function checkPointsOf(r, key) {
    var rep = r.report || {};
    var pts = [];
    var audit = r.audit;
    if (audit && audit.total) {
      pts.push('📊 수치 대조 ' + audit.supported + '/' + audit.total +
        (audit.unsupported && audit.unsupported.length ? ' · 자료에 없는 값: ' + audit.unsupported.slice(0, 3).join(', ') : ' · 모두 실측 자료에 있음'));
    }
    var srcs = (r.sources || []);
    if (srcs.length) pts.push('📡 실측 출처 ' + srcs.length + '개 · ' + srcs.map(function (s) { return s.label; }).filter(Boolean).slice(0, 3).join(' · ') + (r.asOf ? ' (' + shortAt(r.asOf) + ')' : ''));
    (rep.cautions || []).slice(0, 2).forEach(function (c) { pts.push((/^🔒/.test(c) ? '' : '⚠️ ') + c); });
    if (r.aiOk === false) pts.push('🤖 Gemini 응답 없음 — 실측 자료·규칙만으로 정리했습니다' + (r.aiReason ? ' (' + r.aiReason + ')' : ''));
    if (!pts.length) pts.push('실측 자료에 있는 값만으로 정리했습니다.');
    return pts;
  }
  function renderResultTop(r, key, h) {
    var rep = r.report || {};
    var sum = el('div', 'rsum');
    sum.appendChild(el('div', 'rs-h', '🧭 무엇이 핵심인가'));
    sum.appendChild(el('div', 'rs-v', String(rep.headline || rep.title || '결과 전문은 아래에 있습니다.').slice(0, 400)));
    var lines = (rep.summary || []).slice(0, 3);
    if (lines.length) {
      var sec = el('div', 'rs-sec');
      lines.forEach(function (t) { sec.appendChild(el('div', 'rs-li', '· ' + t)); });
      sum.appendChild(sec);
    }
    sum.appendChild(el('div', 'rs-h', '🔎 확인 포인트'));
    var pw = el('div', 'rs-sec');
    checkPointsOf(r, key).forEach(function (t) { pw.appendChild(el('div', 'rs-li', t)); });
    sum.appendChild(pw);
    var vd = el('div', 'verdict');
    var mu = resultManuals(r, key);
    var mnN = mu ? (Number(mu.count) || 0) : mnOf(key).length;
    if (mnN > 0) {
      var comp = mu ? (Number(mu.company) || 0) : (mnDoc().company || []).length;
      vd.appendChild(el('span', 'vchip ok', '✅ 매뉴얼 ' + mnN + '건 적용' + (comp ? ' (전사 ' + comp + ')' : '')));
    } else {
      vd.appendChild(el('span', 'vchip', '⚪ 매뉴얼 0건 — 📒에서 추가'));
    }
    var a = r.audit;
    if (a && a.total) {
      if (!a.unsupported || !a.unsupported.length) vd.appendChild(el('span', 'vchip ok', '✅ 실측 기준 확인'));
      else vd.appendChild(el('span', 'vchip warn', '⚠️ 자료에 없는 값 ' + a.unsupported.length + '건'));
    }
    var srcN = (r.sources || []).length;
    if (srcN) vd.appendChild(el('span', 'vchip info', '📡 출처 ' + srcN + (r.asOf ? ' · ' + shortAt(r.asOf) : '')));
    vd.appendChild(el('span', 'vchip ' + (r.aiOk === false ? 'warn' : 'ok'), r.aiOk === false ? '🤖 AI 미응답' : '🤖 Gemini'));
    sum.appendChild(vd);
    h.appendChild(sum);
  }

  /* ── 👍 좋아요 / 🔁 다시 ── */
  function lsSaveLikes() { lsSet(LS.likes, JSON.stringify(state.likes || {})); }
  function likeResult(r, key) {
    var on = !state.likes[key];
    if (on) state.likes[key] = { at: new Date().toISOString(), title: String(((r.report || {}).title) || '').slice(0, 120) };
    else delete state.likes[key];
    lsSaveLikes();
    if (on) {
      toast('👍 좋아요 기록 — 이 방향을 유지합니다.', '👍');
      log('ok', '👍 [' + ((DEPT_BY[key] || {}).name || key) + '] 좋아요 — ' + String(((r.report || {}).headline) || '').slice(0, 40));
      var aid = r && r.artifact && r.artifact.id;
      if (aid) {
        post({ action: 'feedback', id: aid, vote: 'up' }, 15000).then(function (res) {
          if (res && res.ok) log('ok', '산출물 👍 기록 · ' + aid);
        });
      }
    } else toast('좋아요를 취소했습니다.', '↩️');
    renderReport(key);
  }
  function retryPanel(key) {
    var d = DEPT_BY[key] || {};
    var p = el('div', 'rtpanel');
    p.appendChild(el('div', 'rt-h', '🔁 어디를 고칠까요? — 한 줄이면 다음 결과가 달라집니다'));
    var ta = document.createElement('textarea');
    ta.id = 'rfWhy'; ta.rows = 2; ta.maxLength = 200;
    ta.placeholder = '예: 300억 미만 종목은 빼 줘 · 제목에 이모지 빼고 1줄 요약부터';
    ta.setAttribute('aria-label', '다시 할 이유');
    p.appendChild(ta);
    var scope = state.retryScope === 'company' ? 'company' : 'dept';
    var sbox = el('div', 'rt-scope');
    sbox.appendChild(el('span', 'small', '적용'));
    [['dept', '📁 ' + (d.short || '이 부서') + '만'], ['company', '🏢 전사 공통']].forEach(function (s) {
      var b = el('button', null, s[1]);
      b.type = 'button';
      b.setAttribute('data-rtscope', s[0]);
      b.setAttribute('aria-pressed', String(scope === s[0]));
      b.addEventListener('click', function () {
        state.retryScope = s[0];
        Array.prototype.forEach.call(sbox.querySelectorAll('[data-rtscope]'), function (x) {
          x.setAttribute('aria-pressed', String(x.getAttribute('data-rtscope') === s[0]));
        });
        var hint = $('rfHint');
        if (hint) hint.textContent = '사유는 ' + (s[0] === 'company' ? '전사 매뉴얼(모든 부서)' : (d.name || '이 부서') + ' 매뉴얼') + '에 L번호로 쌓입니다.';
      });
      sbox.appendChild(b);
    });
    p.appendChild(sbox);
    var hint = el('div', 'small', '사유는 ' + (scope === 'company' ? '전사 매뉴얼(모든 부서)' : (d.name || '이 부서') + ' 매뉴얼') + '에 L번호로 쌓입니다.');
    hint.id = 'rfHint';
    hint.style.marginTop = '5px';
    p.appendChild(hint);
    var acts = el('div', 'rt-acts');
    var go = el('button', 'go', '🔁 매뉴얼에 넣고 다시 실행');
    go.type = 'button'; go.id = 'rfGo';
    go.addEventListener('click', function () { retryRun(key); });
    var cancel = el('button', null, '취소');
    cancel.type = 'button';
    cancel.addEventListener('click', function () { state.retryOpen = null; renderReport(key); });
    acts.appendChild(go); acts.appendChild(cancel);
    p.appendChild(acts);
    return p;
  }
  function renderResultFeedback(r, key, h) {
    var bar = el('div', 'rfb');
    var liked = !!state.likes[key];
    var up = el('button', 'rf up' + (liked ? ' liked' : ''), liked ? '👍 좋아요 기록됨' : '👍 좋아요');
    up.type = 'button'; up.id = 'rfUp';
    up.title = '이 결과가 좋았어요 — 같은 방향을 긍정 기록합니다';
    up.addEventListener('click', function () { likeResult(r, key); });
    var dn = el('button', 'rf down', '🔁 다시');
    dn.type = 'button'; dn.id = 'rfDown';
    dn.title = '아쉬운 점을 한 줄 적으면 매뉴얼이 되고, 바로 다시 실행합니다';
    dn.addEventListener('click', function () {
      state.retryOpen = state.retryOpen === key ? null : key;
      renderReport(key);
      var ta = $('rfWhy');
      if (ta) { try { ta.focus(); } catch (e) {} }
    });
    bar.appendChild(up); bar.appendChild(dn);
    bar.appendChild(el('span', 'rfb-note', liked ? '👍 긍정 기록됨 — 이 방향을 유지합니다' : '👍 방향 유지 · 🔁 사유는 📒 매뉴얼 규칙이 됩니다'));
    h.appendChild(bar);
    if (state.retryOpen === key) h.appendChild(retryPanel(key));
  }
  /* 🔁 다시 — 사유를 매뉴얼에 넣고, 방금 넣은 규칙을 포함해 같은 지시를 즉시 다시 실행한다 */
  function retryRun(key) {
    var ta = $('rfWhy');
    var v = ta ? String(ta.value || '').trim() : '';
    if (v.length < 2) { toast('다시 할 이유를 한 줄 적어 주세요. (예: 제목에 이모지 빼기)', '⚠️'); if (ta) ta.focus(); return; }
    var scope = state.retryScope === 'company' ? 'company' : 'dept';
    var added = mnAddRule(scope, key, v, 'retry');
    state.retryOpen = null;
    delete state.likes[key];
    lsSaveLikes();
    if (added) {
      toast('📒 매뉴얼 ' + added.no + ' 추가 — 반영해 다시 실행합니다.', '📒');
      log('ok', '🔁 [' + ((DEPT_BY[key] || {}).name || key) + '] 다시 이유 → 매뉴얼 ' + added.no +
        ' (' + (scope === 'company' ? '전사' : '부서') + '): ' + v.slice(0, 50));
    } else {
      toast('이미 같은 규칙이 있습니다 — 그대로 다시 실행합니다.', '📒');
    }
    mnPush();
    var task = state.lastTask[key] || String((($('taskInput') || {}).value) || '').trim();
    if (!task) { toast('다시 실행할 지시가 없습니다. 위에 지시를 적어 주세요.', '⚠️'); renderReport(key); return; }
    if (state.busy[key]) { toast('이 부서는 지금 작업 중입니다 — 끝나면 다시 눌러 주세요.', '⏳'); renderReport(key); return; }
    state.sel = key;
    switchTab('ask');
    renderAll();
    if ($('taskInput')) $('taskInput').value = task;
    runTaskNow(task, key, { force: true, mode: 'new' });
  }

  /* ── 🧠 기억 메모 (서버가 진실) ── */
  function loadMemos() {
    return post({ action: 'memo' }, 15000).then(function (r) {
      if (r && r.ok && r.memo) {
        state.memo = r.memo;
        renderMemos();
        if (state.memoAll) state.memoAll = r.memo;
        DEPTS.forEach(function (d) { if (r.rules && r.rules[d.key]) state.rules[d.key] = r.rules[d.key]; });
      }
    });
  }
  function memoOf(key) { return (state.memo && state.memo[key]) || []; }
  function renderMemos() {
    var box2 = $('memoList');
    if (!box2) return;
    var list = memoOf(state.sel);
    box2.innerHTML = '';
    $('memoBadge').textContent = list.length + '개';
    if ($('rulesBadge')) $('rulesBadge').textContent = list.length ? '🧠 기억 ' + list.length : (state.rules[state.sel] ? '설정됨' : '대표님 룰');
    if (!list.length) {
      box2.appendChild(el('div', 'memo-empty', '아직 기억한 것이 없습니다 — 아래에 한 줄 적고 [🧠 기억]을 누르세요.'));
      return;
    }
    list.forEach(function (m) {
      var row = el('div', 'memoitem');
      row.appendChild(el('span', 'tx', m.text));
      row.appendChild(el('span', 'src', m.src === 'ai' ? 'AI' : m.src === 'rule' ? '지침' : '내 메모'));
      var x = el('button', null, '×');
      x.type = 'button';
      x.title = '이 기억을 지웁니다';
      x.setAttribute('aria-label', '기억 삭제: ' + m.text);
      x.addEventListener('click', function () { delMemo(state.sel, m.id); });
      row.appendChild(x);
      box2.appendChild(row);
    });
  }
  function addMemo() {
    var key = state.sel;
    var v = String($('memoInput').value || '').trim();
    if (v.length < 2) { toast('기억할 문장을 2자 이상 적어 주세요.', '⚠️'); return; }
    post({ action: 'memo_add', dept: key, text: v }, 15000).then(function (r) {
      if (r && r.ok) {
        state.memo = state.memo || {};
        state.memo[key] = r.memo || [];
        $('memoInput').value = '';
        renderMemos();
        toast(r.message || '기억했습니다.', '🧠');
        log('ok', '기억 메모 + ' + key + ': ' + v.slice(0, 40));
      } else { toast(errText(r), '⚠️'); log('err', '기억 메모 저장 실패: ' + errText(r)); }
    });
  }
  function delMemo(key, id) {
    post({ action: 'memo_del', dept: key, id: id }, 15000).then(function (r) {
      if (r && r.ok) {
        state.memo = state.memo || {};
        state.memo[key] = r.memo || [];
        renderMemos();
        toast('메모를 지웠습니다.', '🧠');
        log('ok', '기억 메모 삭제 ' + key);
      } else toast(errText(r), '⚠️');
    });
  }

  /* ── ⏳ 아침 1초 결재함 ── */
  function refreshInbox(silent) {
    return post({ action: 'inbox' }, 30000).then(function (r) {
      if (r && r.ok) {
        state.inbox = r.items || [];
        state.inboxN = (typeof r.count === 'number') ? r.count : state.inbox.length;
        state.inboxAt = r.asOf || stamp();
        renderCounters();
        if (state.modalKind === 'inbox' && !$('modal').classList.contains('hidden')) renderInbox();
      } else if (r) {
        log('warn', '결재함: ' + errText(r));
        if (!silent) toast(errText(r), '⚠️');
      }
    });
  }
  function openInbox() {
    state.modalKind = 'inbox';
    showModal('⏳ 아침 1초 결재함', '각 팀이 모아둔 오늘 결재 대기 — [✅ 진행] / [❌ 패스] 원클릭으로 처리합니다.');
    $('modalBody').appendChild(el('div', 'small', '불러오는 중…'));
    refreshInbox(true).then(renderInbox);
  }
  function renderInbox() {
    if (state.modalKind !== 'inbox') return;
    var body = $('modalBody');
    body.innerHTML = '';
    var items = state.inbox || [];
    var sum = el('div', 'ibsum');
    sum.appendChild(el('span', null, '오늘 결재 ' + items.length + '건'));
    sum.appendChild(el('span', null, '기준 ' + (state.inboxAt || '—')));
    body.appendChild(sum);
    if (!items.length) {
      body.appendChild(el('div', 'empty', '오늘 결재할 것이 없습니다 — 모두 처리했습니다. ✅'));
      return;
    }
    items.forEach(function (it) {
      var c = el('div', 'ibcard k-' + String(it.kind || 'etc'));
      var h = el('div', 'ibh');
      h.appendChild(el('span', 'ic', it.icon || '•'));
      h.appendChild(el('span', 'tt', it.title || ''));
      if (it.badge) h.appendChild(el('span', 'bd', it.badge));
      c.appendChild(h);
      if (it.meta) c.appendChild(el('div', 'mt', (it.teamName || '') + ' · ' + it.meta));
      if (it.detail) c.appendChild(el('div', 'dt', it.detail));
      var acts = el('div', 'acts');
      var go = el('button', 'go', '✅ ' + (it.goLabel || '진행'));
      go.type = 'button';
      var pass = el('button', 'pass', '❌ 패스');
      pass.type = 'button';
      go.addEventListener('click', function () { inboxAct(it, 'go', c, go, pass); });
      pass.addEventListener('click', function () { inboxAct(it, 'pass', c, go, pass); });
      acts.appendChild(go);
      acts.appendChild(pass);
      c.appendChild(acts);
      body.appendChild(c);
    });
  }
  function inboxAct(it, act, card, go, pass) {
    if (go.disabled && pass.disabled) return;
    go.disabled = true; pass.disabled = true;
    post({ action: 'inbox_act', id: it.id, act: act, item: { kind: it.kind, ref: it.ref, title: it.title, url: it.url } }, 90000).then(function (r) {
      if (r && r.ok) {
        card.classList.add('done');
        toast(r.message || (act === 'go' ? '진행했습니다.' : '패스했습니다.'), act === 'go' ? '✅' : '❌');
        log('ok', '결재함 ' + (act === 'go' ? '진행' : '패스') + ' — ' + String(it.title || '').slice(0, 40) + (r.message ? ' · ' + r.message : ''));
        state.inbox = (state.inbox || []).filter(function (x) { return x.id !== it.id; });
        state.inboxN = Math.max(0, (state.inboxN || 1) - 1);
        renderCounters();
        if (r.url) { try { window.open(r.url, '_blank', 'noopener'); } catch (e) {} }
        loadArtifacts(); loadMorning(true);
        if (state.bubble) renderBubbleWin();
        setTimeout(renderInbox, 700);
      } else {
        go.disabled = false; pass.disabled = false;
        toast(errText(r), '⚠️');
        log('err', '결재함 처리 실패: ' + errText(r));
      }
    });
  }

  /* ── 🤝 합동 회의 ── */
  var MEET = { depts: [], topic: '', busy: false, res: null };
  function openMeeting(topic) {
    state.modalKind = 'meeting';
    MEET = { depts: [], topic: String(topic || ''), busy: false, res: null };
    showModal('🤝 합동 회의', '주제를 넣으면 2~3개 부서가 각자 1~2줄 의견을 내고, 합의된 실행 기획안 1개로 묶습니다.');
    renderMeeting();
  }
  function renderMeeting() {
    if (state.modalKind !== 'meeting') return;
    var body = $('modalBody');
    body.innerHTML = '';
    if (MEET.res) {
      var r = MEET.res;
      var oc = el('div', 'card');
      oc.appendChild(el('div', 'h-eyebrow', '🗣️ 부서별 의견 — ' + (r.depts || []).map(function (d) { return d.short; }).join(' · ')));
      (r.opinions || []).forEach(function (o) {
        var c = el('div', 'meetcard');
        c.style.marginTop = '6px';
        var h = el('div', 'mh');
        h.appendChild(el('span', null, (o.icon || '•') + ' ' + (o.name || o.dept)));
        c.appendChild(h);
        c.appendChild(el('div', 'ml', o.line || ''));
        oc.appendChild(c);
      });
      body.appendChild(oc);
      var pb = el('div', 'planbox');
      pb.appendChild(el('h3', null, '🤝 합의 실행안 — ' + (r.plan && r.plan.title || '')));
      if (r.plan && r.plan.summary) pb.appendChild(el('div', 'ml', r.plan.summary));
      var ol = document.createElement('ol');
      ((r.plan && r.plan.steps) || []).forEach(function (x) { ol.appendChild(el('li', null, x)); });
      pb.appendChild(ol);
      if (r.plan && r.plan.firstAction) pb.appendChild(el('div', 'small', '먼저: ' + r.plan.firstAction));
      if (r.plan && r.plan.owner) pb.appendChild(el('div', 'small', '담당: ' + r.plan.owner));
      if (r.plan && r.plan.caution) pb.appendChild(el('div', 'small', '⚠️ ' + r.plan.caution));
      var acts = el('div', 'acts');
      acts.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin-top:8px';
      var tg = el('button', 'sbtn', '✈️ 텔레그램으로');
      tg.type = 'button';
      tg.addEventListener('click', function () { doSendTelegram('🤝 ' + MEET.topic, r.text || '', 'secretary'); });
      var again = el('button', 'sbtn', '↻ 다른 주제');
      again.type = 'button';
      again.addEventListener('click', function () { MEET.res = null; renderMeeting(); });
      var close = el('button', 'sbtn', '닫기');
      close.type = 'button';
      close.addEventListener('click', function () { $('modal').classList.add('hidden'); });
      acts.appendChild(tg); acts.appendChild(again); acts.appendChild(close);
      pb.appendChild(acts);
      body.appendChild(pb);
      body.appendChild(el('div', 'small', (r.aiOk ? 'AI 합의' : '⚠️ AI 없이 실측 카드로 합의') + ' · ' + (r.generatedAtKst || '') + (r.artifact ? ' · 📦 산출물함에 저장됨(' + r.artifact.catLabel + ')' : '')));
      return;
    }
    var card = el('div', 'card');
    card.appendChild(el('div', 'h-eyebrow', '① 회의 주제'));
    var ti = document.createElement('input');
    ti.id = 'meetTopic';
    ti.value = MEET.topic;
    ti.maxLength = 120;
    ti.placeholder = '예: 12월 체험단·블로그 수익을 어떻게 늘릴까';
    ti.style.cssText = 'width:100%;margin-top:6px;border-radius:9px;border:1px solid var(--line2);background:var(--panel);color:var(--ink);padding:7px 9px;font-size:12px';
    ti.addEventListener('input', function () { MEET.topic = ti.value; });
    ti.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') meetRun(); });
    card.appendChild(ti);
    card.appendChild(el('div', 'h-eyebrow', '② 참석 부서 (2~3개 · 비우면 주제로 자동)')).style.marginTop = '8px';
    var dl = el('div', 'meetdept');
    DEPTS.forEach(function (d) {
      var b = el('button', null, d.icon + ' ' + d.short);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(MEET.depts.indexOf(d.key) >= 0));
      b.addEventListener('click', function () {
        var i = MEET.depts.indexOf(d.key);
        if (i >= 0) MEET.depts.splice(i, 1);
        else if (MEET.depts.length >= 3) { toast('부서는 3개까지입니다.', '🤝'); return; }
        else MEET.depts.push(d.key);
        renderMeeting();
      });
      dl.appendChild(b);
    });
    card.appendChild(dl);
    body.appendChild(card);
    var runBtn = el('button', 'runbtn', MEET.busy ? '🤝 회의 중…' : '🤝 회의 시작');
    runBtn.type = 'button';
    runBtn.id = 'meetRunBtn';
    runBtn.disabled = MEET.busy;
    runBtn.addEventListener('click', meetRun);
    body.appendChild(runBtn);
  }
  function meetRun() {
    var ti = $('meetTopic');
    var topic = String((ti && ti.value) || MEET.topic || '').trim();
    if (topic.length < 2) { toast('회의 주제를 2자 이상 적어 주세요.', '⚠️'); return; }
    if (MEET.busy) return;
    MEET.busy = true;
    MEET.topic = topic;
    renderMeeting();
    log('req', '합동 회의 — ' + topic + ' (' + (MEET.depts.length ? MEET.depts.join('·') : '자동') + ')');
    var keys = MEET.depts.slice();
    MEET.depts.forEach(function (k) { setStatus(k, 'work'); });
    post({ action: 'meeting', topic: topic, depts: keys }, 100000).then(function (r) {
      MEET.busy = false;
      if (r && r.ok) {
        MEET.res = r;
        (r.depts || []).forEach(function (d) { setStatus(d.key, 'done'); });
        renderMeeting();
        log('ok', '합동 회의 완료 — ' + (r.depts || []).map(function (d) { return d.short; }).join(' · ') + ' · ' + Math.round((r.elapsedMs || 0) / 100) / 10 + 's');
        toast('합의 실행안 1개를 만들었습니다.', '🤝');
        loadArtifacts();
      } else {
        (keys.length ? keys : []).forEach(function (k) { setStatus(k, 'bad'); });
        toast(errText(r), '⚠️');
        log('err', '합동 회의 실패: ' + errText(r));
        renderMeeting();
      }
    });
  }

  /* ── 🔁 연쇄 루틴 (프리셋 카드 + 저장) ── */
  function loadRoutines() {
    return post({ action: 'routine' }, 15000).then(function (r) {
      if (r && r.ok) {
        state.routines = r.list || (r.routines || []).concat(r.presets || []);
        state.routinePresets = r.presets || [];
        state.routine = r.routine || state.routine;
        renderRoutinePanel();
      } else if (r) log('warn', '연쇄 루틴: ' + errText(r));
    });
  }
  function renderRoutinePanel() {
    var box2 = $('rtnList');
    if (!box2) return;
    box2.innerHTML = '';
    var list = state.routines || [];
    $('rtnBadge').textContent = list.length + '개';
    if (!list.length) { box2.appendChild(el('div', 'memo-empty', '연쇄 루틴을 불러오지 못했습니다.')); return; }
    list.forEach(function (rt) {
      var c = el('div', 'rtncard');
      var h = el('div', 'rt');
      h.appendChild(el('span', null, (rt.preset ? '⭐ ' : '🔁 ') + rt.name));
      if (rt.preset) h.appendChild(el('span', 'tag', '기본'));
      c.appendChild(h);
      c.appendChild(el('div', 'flow', (rt.steps || []).map(function (x) {
        return ((DEPT_BY[x.dept] || {}).short || x.dept) + ' ' + String(x.task || '').slice(0, 16) + (String(x.task || '').length > 16 ? '…' : '') + (x.carry ? ' ↳' : '');
      }).join('  →  ')));
      var acts = el('div', 'acts');
      var run = el('button', 'go', '▶ 실행');
      run.type = 'button';
      run.setAttribute('aria-label', rt.name + ' 실행');
      run.addEventListener('click', function () {
        if (state.routineRun) { toast('이미 루틴이 도는 중입니다.', '🔁'); return; }
        runRoutine(rt);
      });
      acts.appendChild(run);
      if (!rt.preset) {
        var ed = el('button', null, '✎ 편집');
        ed.type = 'button';
        ed.addEventListener('click', function () { openRoutineEditor(rt); });
        var rm = el('button', null, '🗑');
        rm.type = 'button';
        rm.title = '이 연쇄 루틴을 지웁니다';
        rm.addEventListener('click', function () {
          post({ action: 'routine', del: rt.id }, 15000).then(function (r) {
            if (r && r.ok) { state.routines = r.list || []; renderRoutinePanel(); toast('연쇄 루틴을 지웠습니다.', '🔁'); }
            else toast(errText(r), '⚠️');
          });
        });
        acts.appendChild(ed); acts.appendChild(rm);
      }
      c.appendChild(acts);
      box2.appendChild(c);
    });
  }
  function rtnToggle(open) {
    var box2 = $('routinePanel');
    var body = $('rtnBody');
    var head = $('rtnHead');
    if (!box2 || !body) return;
    var on = open == null ? body.hasAttribute('hidden') : !!open;
    if (on) body.removeAttribute('hidden'); else body.setAttribute('hidden', '');
    box2.setAttribute('data-open', on ? '1' : '0');
    if (head) head.setAttribute('aria-expanded', String(on));
    if (on) { loadRoutines(); }
  }

  function bind() {
    bindIdea();
    bindTicker();
    bindBuilder();
    bindReviewOpts();
    if ($('helpBtn')) $('helpBtn').addEventListener('click', openHelp);
    $('tab-ask').addEventListener('click', function () { switchTab('ask'); });
    $('tab-box').addEventListener('click', function () { switchTab('box'); });
    $('tab-tele').addEventListener('click', function () { switchTab('tele'); });
    $('tab-log').addEventListener('click', function () { switchTab('log'); });
    if ($('tab-manual')) $('tab-manual').addEventListener('click', function () { switchTab('manual'); });
    $('runBtn').addEventListener('click', runTask);
    /* 🧠 사람이 직접 친 글자만 AI 의도 라우터 대상 — 칩·빌더·루틴이 채운 값은 규칙 기반 즉시 */
    $('taskInput').addEventListener('input', function () { state.typed = true; });
    $('taskInput').addEventListener('keydown', function (ev) {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') runTask();
    });
    $('modeNew').addEventListener('click', function () { setMode('new'); });
    $('modeCont').addEventListener('click', function () { setMode('continue'); });
    /* 📒 매뉴얼 탭 */
    if ($('mnRefresh')) $('mnRefresh').addEventListener('click', function () { toast('매뉴얼을 서버에서 다시 읽습니다…', '📒'); mnLoad(); });
    if ($('mnAdd')) $('mnAdd').addEventListener('click', mnAddFromInput);
    if ($('mnInput')) $('mnInput').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); mnAddFromInput(); } });
    if ($('mnReset')) $('mnReset').addEventListener('click', mnResetClick);
    Array.prototype.forEach.call(document.querySelectorAll('#pane-manual [data-mn]'), function (b) {
      b.addEventListener('click', function () {
        state.manualScope = b.getAttribute('data-mn') === 'dept' ? 'dept' : 'company';
        state.mnEdit = null; state.mnResetArm = 0;
        renderManuals();
      });
    });
    if ($('mnDept')) $('mnDept').addEventListener('change', function () {
      state.manualDept = this.value;
      state.mnEdit = null; state.mnResetArm = 0;
      renderManuals();
    });
    $('rulesSave').addEventListener('click', saveRules);
    $('rulesInput').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') saveRules(); });
    /* 🧠 기억 메모 */
    if ($('memoAdd')) $('memoAdd').addEventListener('click', addMemo);
    if ($('memoInput')) $('memoInput').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') addMemo(); });
    /* ⏳ 결재함 */
    if ($('cApprBox')) $('cApprBox').addEventListener('click', openInbox);
    /* 🤝 합동 회의 · 🔁 연쇄 루틴 */
    if ($('btnMeeting')) $('btnMeeting').addEventListener('click', function () { openMeeting(''); });
    if ($('rtnHead')) $('rtnHead').addEventListener('click', function () { rtnToggle(); });
    if ($('rtnNew')) $('rtnNew').addEventListener('click', function () { openRoutineEditor(null); });
    $('btnRefresh').addEventListener('click', function () { loadOffice(false); loadMorning(true); });
    if ($('btnRoutine')) $('btnRoutine').addEventListener('click', function () {
      rtnToggle(true);
      try { $('routinePanel').scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { $('routinePanel').scrollIntoView(); }
    });
    if ($('boxSearch')) {
      $('boxSearch').addEventListener('input', function () { state.boxQ = this.value; renderBox(); });
    }
    if ($('mMailTodos')) $('mMailTodos').addEventListener('click', function () { switchTab('tele'); });
    $('btnReport').addEventListener('click', openCompanyReport);
    $('mMore').addEventListener('click', openMorningModal);
    $('mRefresh').addEventListener('click', function () { loadMorning(false); loadSchedule(); });
    $('mPending').addEventListener('click', openInbox);
    if ($('cErrBox')) {
      $('cErrBox').addEventListener('click', showErrors);
    }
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
      setZoom(view.z);
    });
    bindCanvas();
  }

  /* 🛠️ 서버 도구(Tool Calling) 준비 확인 — 구버전 백엔드에 새 UI(선택 후속)를 띄우지 않는다.
     health.features 에 tool_calling 이 있으면 켜고, 없으면(옛 배포) 숨긴다. 실패하면 낙관적으로 켠다. */
  function checkToolReady() {
    post({ action: 'health' }, 8000).then(function (r) {
      var f = (r && r.features) || null;
      if (!r || !r.ok || !f) return;
      state.toolReady = f.indexOf('tool_calling') >= 0;
      if (!state.toolReady) state.selected = null;
      renderSelectedChip();
      renderReport(state.sel);
    }).catch(function () {});
  }

  function boot() {
    // 저장된 설정
    var theme = lsGet(LS.theme, '');
    applyTheme(theme === 'light');
    applySpeed(Number(lsGet(LS.speed, '1')) || 1);
    applySound(lsGet(LS.sound, '0') === '1');
    state.bridge = lsGet(LS.bridge, '');
    state.bridgeKey = lsGet(LS.bridgeKey, '');
    try { state.votes = JSON.parse(lsGet('foxco3.votes', '{}') || '{}'); } catch (e) { state.votes = {}; }
    try { state.likes = JSON.parse(lsGet(LS.likes, '{}') || '{}') || {}; } catch (e) { state.likes = {}; }
    if (state.likes && typeof state.likes !== 'object') state.likes = {};
    try { state.boxFilter = lsGet('foxco3.boxFilter', 'all') || 'all'; } catch (e) { state.boxFilter = 'all'; }

    buildLayout();
    bind();
    fitView();
    setupVoice();
    log('ok', '폭스 컴퍼니 v6 · 오픈 오피스 시작 (' + API + ')');
    renderAll();
    loadRules();
    mnLoad();          /* 📒 매뉴얼 — 로컬 먼저 그리고, 서버(Supabase) 값과 맞춘다 */
    loadMemos();
    checkToolReady();
    loadOffice(true);
    loadMorning(true);
    loadArtifacts();
    refreshInbox(true);
    loadRoutines();
    setInterval(function () {
      var t = kst();
      $('clock').textContent = t.hh + ':' + t.mi + ':' + t.ss;
    }, 1000);
    // 5분마다 실측 카드·요약·결재함 자동 갱신
    setInterval(function () { loadOffice(true); loadMorning(true); refreshInbox(true); }, 300000);
    // 말풍선 타이머 정리
    setInterval(function () {
      if (state.bubble && Date.now() > state.bubbleUntil) hideBubbleWin();
    }, 1000);
    /* 검사·디버그용 — 책상 상태(색·라벨)를 그대로 읽을 수 있게 */
    window.foxCompanyStatus = statusSnapshot;
    window.foxCompanyState = function () { return state; };
    /* 검사용 — 말풍선을 직접 열어 최근 산출물 표시를 확인한다 */
    window.foxCompanyBubble = function (key) { showBubbleWin(key, 60000); return bubblePayload(key); };
    /* 검사용 — 매뉴얼 문서·이번 실행에 실려 나간 매뉴얼을 그대로 읽는다 */
    window.foxCompanyManuals = function () { return { doc: mnDoc(), payloadOf: function (k) { return mnPayload(k); }, sent: state.sentManuals }; };
    rafId = requestAnimationFrame(loop);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
