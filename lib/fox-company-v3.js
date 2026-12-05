'use strict';

/**
 * 🦊 폭스 컴퍼니 v3 — 8부서 실전 자동화 오피스 (백엔드)
 *
 *  POST /api/company-task            (vercel.json rewrite → /api/content-ai?mode=company-task)
 *    { action:'health' }
 *    { action:'office' }                          → 8부서 책상 카드(자동 보고)
 *    { action:'facts', dept }
 *    { action:'write', dept, task, rules, context }
 *    { action:'morning' }                         → 출근 1초 요약(일정·텔레그램·체험단 D-1~3·사주)
 *    { action:'schedule', range:'today'|'week' }
 *    { action:'artifacts' } / { action:'approve', id } / { action:'artifact_remove', id }
 *    { action:'rules', dept } / { action:'rules_save', rules:{dept:'문장'} }
 *    { action:'send_telegram', title, text, dept }
 *    { action:'dept_add', text }                  → 비서: 자연어 일정/할 일 실제 INSERT
 *
 *  원칙
 *   · 수치는 실측 자료(자동화 JSON · Supabase 행 · RSS)에 있는 것만 쓴다. 없으면 '자료 없음'.
 *   · Gemini 가 죽어도 규칙 조립으로 200 을 돌려준다(빈 화면 금지). 키가 없으면 그 사실을 적는다.
 *   · 응답에는 항상 ok · error · errorDetail 을 둔다(프론트가 책상에 ⚠️ 오류를 띄운다).
 *   · 서버리스 함수 12개 한도 때문에 새 api 파일을 만들지 않고 lib 로 두고 content-ai 가 부른다.
 */

const SHOP = require('./shop-search');

const ORIGIN_FALLBACK = 'https://stock-dashboard-live-bice.vercel.app';
const PAGES_ORIGIN = 'https://hwen21c-tech.github.io/stock-dashboard';

const SB = {
  url: (process.env.SUPABASE_URL || 'https://hiruybkapzuhjrzjoyik.supabase.co').replace(/\/+$/, ''),
  key: process.env.SUPABASE_ANON_KEY || 'sb_publishable_e5JJbvCPDhY91uXaUEVNVA_8Byv_gI8',
  table: 'family_sync',
  work: 'work_dashboard_v3',
  alertState: 'personal_alert_state_v1',
  artifacts: 'fox_company_artifacts_v1',
  rules: 'fox_company_rules_v1',
  grammar: 'grammar_0623',
  manuals: 'fox_company_manuals_v1',
};

/* 📝 영어 문법 학습지(GitHub Pages) — 게임·학습앱팀이 진도를 읽는 앱 */
const GRAMMAR_URL = 'https://hwen21c-tech.github.io/grammar-worksheet/';

const TELEGRAM_CHAT_DEFAULT = '1282018775';

const OWNER = { name: '이태수', birth: '1984-06-23', dayGan: '戊', dayZhi: '子' };

const DEPTS = {
  secretary: {
    key: 'secretary', name: '비서·일정팀', staff: '비서 연오랑', icon: '🗓️',
    role: '일정 · 할 일 · 사주 · 하루 결산',
    sections: ['오늘 일정·할 일', '결재·확인 필요', '오늘의 운세·컨디션', '내일 준비'],
    deliverable: '비서 브리핑',
  },
  economy: {
    key: 'economy', name: '경제·증시팀', staff: '리서처 폭스', icon: '📈',
    role: '관제탑 · 1초 체커 · 텔레그램 알람',
    sections: ['지금 시장 사실', '주도 테마·수급', '개인 알람·발송 기록', '다음 장 확인할 것'],
    deliverable: '시장 보고서',
  },
  content: {
    key: 'content', name: '콘텐츠·스튜디오팀', staff: '작가 여우', icon: '✍️',
    role: '블로그 · 쇼츠 · 이모티콘 · 사주',
    sections: ['오늘의 소재', '제목 3안', '본문·대본 요점', '발행 전 체크'],
    deliverable: '블로그 원고·쇼츠 대본',
  },
  review: {
    key: 'review', name: '체험단·리뷰팀', staff: '스카우트 폭스', icon: '🛍️',
    role: '오늘의 체험단 · 신청 한마디',
    sections: ['지금 지원할 TOP 5', '왜 이 5건인가', '신청 한마디', '당첨 후 리뷰 초안'],
    deliverable: '체험단 지원 패키지',
  },
  research: {
    key: 'research', name: '리서치팀', staff: '리서처 여우', icon: '🔍',
    role: '뉴스 RSS · 웹 검색 · 4단 보고서',
    sections: ['1. 핵심 요약', '2. 수치·동향 비교', '3. 시사점·대응', '4. 출처 링크'],
    deliverable: '리서치 보고서',
  },
  game: {
    key: 'game', name: '게임·학습앱팀', staff: '개발 여우', icon: '🎮',
    role: '포켓몬 배틀 · 카드 · 언어/산수 · 영어 문법',
    sections: ['기획 요약', '화면 구성', '규칙·데이터', '검증 항목'],
    deliverable: '제작·수정 스펙 티켓',
  },
  system: {
    key: 'system', name: '시스템·운영실', staff: '운영 여우', icon: '⚙️',
    role: '알람·브리핑 상태 · API 헬스',
    sections: ['자동화 상태', '오늘 발송 기록', '결재·산출물함', '손볼 것'],
    deliverable: '운영 점검표',
  },
  /* 💰 8번째 부서 — 11/26 수익화 스튜디오 PRO 역할을 부서로 세운다.
     블로그·쇼츠·쇼핑커넥트·제휴·체험단을 '무엇을 얼마에, 어떤 순서로' 할지 실행 루틴으로 만든다. */
  monetize: {
    key: 'monetize', name: '수익화 PRO팀', staff: '수익화 여우', icon: '💰',
    role: '블로그·쇼츠·쇼핑커넥트·제휴·체험단 수익화 전략',
    sections: ['이번 주 수익 루틴', '채널별 실전 전략', '스튜디오 연결(콘텐츠·AURA·이모티콘·쇼츠)', '오늘 바로 할 일'],
    deliverable: '수익화 실행 플랜',
  },
};
/* 💹 수익화 채널 바로가기 — 콘텐츠 스튜디오·AURA(작곡)·이모티콘·쇼츠 */
const STUDIO = {
  blog: 'https://stock-dashboard-live-bice.vercel.app/content-v2.html',
  aura: 'https://hwen21c-tech.github.io/aura-studio-pro/',
  emoticon: 'https://hwen21c-tech.github.io/emoticon-studio-pro/',
  shorts: 'https://hwen21c-tech.github.io/shorts-studio-pro/',
};
/* 📘 주식·투자(기법·도서) 전용 양식 — 도서 리서치를 스튜디오로 넘길 때 기본 선택(2026-12-04).
   · 스튜디오는 ?go=blog&theme=stockbook 으로 열리면 그 양식칩을 자동으로 고른다(blogThemeKey→DEFAULT_FORMS id).
   · 주식·투자·매매 책이 아니면 예전처럼 studio 값은 내보내지 않는다(불필요한 양식 전환 금지). */
const STUDIO_STOCKBOOK = {
  theme: 'stockbook',
  form: '주식·투자(기법·도서)',
  label: '📘 주식·투자(기법·도서)',
  url: STUDIO.blog + '?go=blog&theme=stockbook',
};
const STOCK_INVEST_BOOK_RE = /(주식|증권|주가|코스피|코스닥|종목|매매|트레이딩|차트\s*매매|수급\s*매매|투자\s*(?:기법|전략|원칙|방법|매뉴얼|서적|도서|클래스))/;
/** 도서 리서치 결과가 주식·투자·매매 책이면 스튜디오 핸드오프 페이로드를 만든다(아니면 null) */
function stockBookStudioOf(task, rows, query) {
  const titles = arr(rows, 10).map((x) => s(x && x.title, 100)).join(' ');
  const t = [task, query, titles].join(' ');
  if (!STOCK_INVEST_BOOK_RE.test(String(t || ''))) return null;
  const first = arr(rows, 10)[0] || {};
  return {
    theme: STUDIO_STOCKBOOK.theme, form: STUDIO_STOCKBOOK.form, label: STUDIO_STOCKBOOK.label,
    url: STUDIO_STOCKBOOK.url,
    topic: s((first && first.title) || query || task, 90),
    book: { title: s(first.title, 100), author: s(first.authors, 60), publisher: s(first.publisher, 40) },
  };
}
const DEPT_KEYS = Object.keys(DEPTS);

/* ────────────────────────────── 공통 유틸 ────────────────────────────── */

function uniq(a) { var o = [], m = {}; (a || []).forEach(function (x) { if (!m[x]) { m[x] = 1; o.push(x); } }); return o; }
function s(v, n) {
  const t = v == null ? '' : String(v);
  return n ? t.slice(0, n) : t;
}
function num(v, d) {
  const n = Number(v);
  return Number.isFinite(n) ? n : (d == null ? 0 : d);
}
function arr(v, n) {
  return Array.isArray(v) ? v.slice(0, n || v.length) : [];
}
function round1(n) {
  return Math.round(num(n) * 10) / 10;
}
function send(res, code, obj) {
  /* 🛠️ 도구 라우터가 위임(delegate)한 경우에도 "무슨 도구로 처리했는지"를 응답에 남긴다 */
  if (res && res._foxToolMeta && obj && typeof obj === 'object' && obj.ok !== false && !obj.toolCalls) {
    obj = Object.assign({ route: 'tool-calling', toolCalls: res._foxToolMeta.trace, toolsUsed: res._foxToolMeta.toolsUsed }, obj);
  }
  const body = JSON.stringify(obj);
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.end(body);
}
function fail(res, code, reason, message, extra) {
  return send(res, code, Object.assign({ ok: false, error: reason, errorDetail: message || reason, message }, extra || {}));
}
function originOf(req) {
  try {
    const h = req && req.headers ? (req.headers['x-forwarded-host'] || req.headers.host) : '';
    if (!h) return ORIGIN_FALLBACK;
    const host = String(h).split(',')[0].trim();
    const proto = (req.headers['x-forwarded-proto'] || (req.socket && req.socket.encrypted ? 'https' : 'http')).split(',')[0];
    return proto + '://' + host;
  } catch (e) {
    return ORIGIN_FALLBACK;
  }
}

/* KST */
function kstNow(ts) {
  const d = ts ? new Date(ts) : new Date();
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(d);
  const g = (t) => (p.find((x) => x.type === t) || {}).value || '';
  const wd = { Sun: '일', Mon: '월', Tue: '화', Wed: '수', Thu: '목', Fri: '금', Sat: '토' }[g('weekday')] || '';
  return {
    y: g('year'), mo: g('month'), d: g('day'), hh: g('hour'), mi: g('minute'), wd,
    date: g('year') + '-' + g('month') + '-' + g('day'),
    label: g('month') + '/' + g('day') + '(' + wd + ') ' + g('hour') + ':' + g('minute'),
  };
}
function ymdAdd(dateStr, days) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const t = Date.UTC(y, m - 1, d) + days * 86400000;
  const u = new Date(t);
  return u.getUTCFullYear() + '-' + String(u.getUTCMonth() + 1).padStart(2, '0') + '-' + String(u.getUTCDate()).padStart(2, '0');
}
function dayDiff(a, b) {
  const p = (x) => { const [y, m, d] = String(x).split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((p(b) - p(a)) / 86400000);
}
function shortTime(v) {
  const t = s(v, 40);
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (m) return m[2] + '/' + m[3] + ' ' + m[4] + ':' + m[5];
  return t;
}

/* 가벼운 메모리 캐시 (워커 재사용) */
const CACHE = new Map();
async function cached(key, ttlMs, fn) {
  const hit = CACHE.get(key);
  const now = Date.now();
  if (hit && now - hit.at < ttlMs) return hit.val;
  const val = await fn();
  CACHE.set(key, { at: now, val });
  if (CACHE.size > 60) CACHE.delete(CACHE.keys().next().value);
  return val;
}

async function getJson(url, ms, ttl) {
  const key = 'j:' + url;
  const load = async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms || 9000);
    try {
      const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json', 'User-Agent': 'fox-company/3' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally {
      clearTimeout(timer);
    }
  };
  return ttl ? cached(key, ttl, load) : load();
}
async function getText(url, ms, ttl) {
  const key = 't:' + url;
  const load = async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms || 9000);
    try {
      const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; fox-company/3)' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.text();
    } finally {
      clearTimeout(timer);
    }
  };
  return ttl ? cached(key, ttl, load) : load();
}
async function soft(promise, label, errors) {
  try {
    return await promise;
  } catch (e) {
    if (errors) errors.push(label + ' 응답 없음(' + String((e && e.message) || e).slice(0, 60) + ')');
    return null;
  }
}

/* ────────────────────────────── Supabase ────────────────────────────── */

function sbHeaders() {
  return { apikey: SB.key, Authorization: 'Bearer ' + SB.key, 'Content-Type': 'application/json' };
}
async function sbGet(code) {
  const url = SB.url + '/rest/v1/' + SB.table + '?code=eq.' + encodeURIComponent(code) + '&select=code,data,updated_at';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const r = await fetch(url, { headers: sbHeaders(), cache: 'no-store', signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const a = await r.json();
    return Array.isArray(a) && a.length ? a[0] : null;
  } finally {
    clearTimeout(timer);
  }
}
async function sbPut(code, data) {
  const url = SB.url + '/rest/v1/' + SB.table + '?on_conflict=code';
  const row = { code, data, updated_at: new Date().toISOString() };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: Object.assign(sbHeaders(), { Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify([row]),
      cache: 'no-store',
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + String(await r.text()).slice(0, 100));
    return true;
  } finally {
    clearTimeout(timer);
  }
}

/* ────────────────────────────── 구글 캘린더·메일 브릿지 (Apps Script) ──────────────────────────────
 *  사용자가 Apps Script 웹 앱을 배포하고 URL 을 넣으면, 비서팀이 실제 구글 캘린더 14일 일정과
 *  최근 3일 중요 메일을 함께 읽고, 일정 등록은 work_dashboard_v3 + 구글 캘린더 양쪽에 넣는다.
 *  URL 은 Vercel 환경변수(GOOGLE_BRIDGE_URL) 또는 화면에서 보낸 body.googleBridgeUrl 을 쓴다.
 */
function bridgeUrlOf(body) {
  return s((body && body.googleBridgeUrl) || process.env.GOOGLE_BRIDGE_URL, 500).trim();
}
function bridgeKeyOf(body) {
  // 키는 코드에 두지 않는다 — Vercel 환경변수 또는 화면에서 보낸 값만 쓴다.
  return s((body && body.googleBridgeKey) || process.env.GOOGLE_BRIDGE_KEY, 200).trim();
}
async function bridgeAll(url, key) {
  if (!url) return null;
  if (!key) return { ok: false, error: 'no_bridge_key', errorDetail: '구글 브릿지 키가 없습니다(환경변수 GOOGLE_BRIDGE_KEY 또는 화면 입력).' };
  const u = url + (url.includes('?') ? '&' : '?') + 'key=' + encodeURIComponent(key) + '&action=all';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await fetch(u, { signal: ctrl.signal, headers: { Accept: 'application/json' }, redirect: 'follow' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const events = arr(j.events || j.items || j.calendar, 60).map((e) => ({
      title: s(e.title || e.summary, 120),
      start: s(e.start && (e.start.dateTime || e.start.date) || e.start, 40),
      end: s(e.end && (e.end.dateTime || e.end.date) || e.end, 40),
      allDay: !!(e.start && e.start.date),
      location: s(e.location, 80),
    })).filter((e) => e.title);
    const mails = arr(j.mails || j.messages || j.mail, 20).map((m) => ({
      subject: s(m.subject || m.title, 160), from: s(m.from || m.sender, 80),
      date: s(m.date || m.received, 40), snippet: s(m.snippet || m.body, 300), unread: !!m.unread,
    })).filter((m) => m.subject);
    return { ok: true, events, mails, at: kstNow().label };
  } catch (e) {
    return { ok: false, error: 'bridge_failed', errorDetail: String((e && e.message) || e).slice(0, 140) };
  } finally {
    clearTimeout(timer);
  }
}
async function bridgeAddEvent(url, item, key) {
  if (!url) return { ok: false, error: 'no_bridge_url', errorDetail: '구글 브릿지 URL 이 없습니다.' };
  if (!key) return { ok: false, error: 'no_bridge_key', errorDetail: '구글 브릿지 키가 없습니다.' };
  const start = item.date + 'T' + (item.time || '09:00') + ':00+09:00';
  const [hh, mi] = (item.time || '09:00').split(':').map(Number);
  /* 종료 시간(time2)이 있으면 그대로 — '14:00~16:00' 회의가 1시간으로 깎이지 않게 */
  let endHM = hmOk(item.time2);
  if (!endHM || endHM <= (item.time || '09:00')) {
    const endMin = 60;
    endHM = String(Math.min(23, hh + Math.floor((mi + endMin) / 60))).padStart(2, '0') + ':' + String((mi + endMin) % 60).padStart(2, '0');
  }
  const end = item.date + 'T' + endHM + ':00+09:00';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: key, action: 'add_event', title: item.title, start, end, description: s(item.memo, 500) || '폭스 컴퍼니 비서팀에서 등록' }),
      redirect: 'follow', signal: ctrl.signal,
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return { ok: !!(j && (j.ok !== false)), id: s(j && (j.id || j.eventId), 60), start: start, end: end, at: kstNow().label };
  } catch (e) {
    return { ok: false, error: 'bridge_add_failed', errorDetail: String((e && e.message) || e).slice(0, 140) };
  } finally {
    clearTimeout(timer);
  }
}

/* 🔁 매주 반복처럼 여러 건이면 날짜마다 브릿지에 넣는다 — 브릿지가 실패하면 거기서 멈춘다(대시보드는 이미 들어감) */
async function bridgeAddEvents(url, added, key) {
  const items = Array.isArray(added && added.items) && added.items.length
    ? added.items
    : (added && added.item ? [added.item] : []);
  if (!items.length) return { ok: false, error: 'no_item' };
  const rows = [];
  for (let i = 0; i < items.length; i++) {
    const r = await bridgeAddEvent(url, { title: items[i].title, date: items[i].date, time: items[i].time, time2: items[i].time2, memo: items[i].memo }, key);
    rows.push({ date: items[i].date, ok: !!(r && r.ok), id: (r && r.id) || '', error: (r && r.errorDetail) || '' });
    if (!r || !r.ok) break;
  }
  const okN = rows.filter((x) => x.ok).length;
  return { ok: okN === items.length, added: okN, total: items.length, rows: rows };
}

/* ────────────────────────────── 사주(일진) 간이 엔진 ──────────────────────────────
 *  만세력 전체가 아니라 '오늘 일진 ↔ 내 일간(戊)' 의 십신과 지지 관계만 본다.
 *  1984-06-23 은 내장 만세력(lunar-javascript) 검증값 甲子년 庚午월 戊子일 을 쓴다.
 *  2026-11-19 = 丁酉 (사주 앱 실측) 을 기준점으로 60갑자를 센다.
 */
const GAN = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'];
const ZHI = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];
const GAN_KO = { 甲: '갑', 乙: '을', 丙: '병', 丁: '정', 戊: '무', 己: '기', 庚: '경', 辛: '신', 壬: '임', 癸: '계' };
const ZHI_KO = { 子: '자', 丑: '축', 寅: '인', 卯: '묘', 辰: '진', 巳: '사', 午: '오', 未: '미', 申: '신', 酉: '유', 戌: '술', 亥: '해' };
const GAN_EL = { 甲: '목', 乙: '목', 丙: '화', 丁: '화', 戊: '토', 己: '토', 庚: '금', 辛: '금', 壬: '수', 癸: '수' };
const EL_KO = { 목: '木', 화: '火', 토: '土', 금: '金', 수: '水' };
const ZHI_HOUR = { 子: '23:00~01:00', 丑: '01:00~03:00', 寅: '03:00~05:00', 卯: '05:00~07:00', 辰: '07:00~09:00', 巳: '09:00~11:00', 午: '11:00~13:00', 未: '13:00~15:00', 申: '15:00~17:00', 酉: '17:00~19:00', 戌: '19:00~21:00', 亥: '21:00~23:00' };
const ZHI_KO2 = { 子: '자시', 丑: '축시', 寅: '인시', 卯: '묘시', 辰: '진시', 巳: '사시', 午: '오시', 未: '미시', 申: '신시', 酉: '유시', 戌: '술시', 亥: '해시' };

const SIKSIN_SCORE = { 정인: 61, 편인: 52, 비견: 55, 겁재: 47, 식신: 66, 상관: 57, 편재: 62, 정재: 60, 편관: 44, 정관: 56 };
const SIKSIN_HEAD = {
  정인: '배움·문서가 힘이 되는 날', 편인: '혼자 정리하고 아이디어를 모으는 날',
  비견: '내 힘으로 밀어붙이는 날', 겁재: '경쟁·지출을 조심하는 날',
  식신: '먹고 베푸는 흐름이 좋은 날', 상관: '말과 표현이 앞서기 쉬운 날',
  편재: '돈의 흐름이 크게 움직이는 날', 정재: '착실한 관리가 통하는 날',
  편관: '압박과 변수가 들어오는 날', 정관: '질서·평가가 중요한 날',
};
const SIKSIN_TIP = {
  정인: ['미뤄 둔 문서·공부를 오늘 정리하면 잘 풀린다', '몸은 회복 쪽 — 잠을 조금 더 챙겨라'],
  편인: ['한 가지 주제를 깊게 파면 답이 보인다', '생각이 많아지니 결정은 오후로 미뤄라'],
  비견: ['내 판단을 밀어도 되는 날 — 확신이 서면 실행하라', '주변과 힘 겨루기보다 혼자 할 일을 먼저 끝내라'],
  겁재: ['큰 결제·계약금은 하루 묵혀 두고 보라', '동업·공동 지출은 금액을 문서로 남겨라'],
  식신: ['식사·컨디션이 좋은 날 — 사람 만나는 약속을 잡아라', '결과물을 편하게 풀어내기 좋으니 초안을 써라'],
  상관: ['말이 앞서지 않게 한 번 더 생각하고 던져라', '창작·발표는 좋다 — 다만 윗사람 앞에서는 각도를 낮춰라'],
  편재: ['큰돈이 오가는 자리 — 숫자를 두 번 확인하라', '기회는 크지만 무리한 베팅은 피하라'],
  정재: ['수입·지출 장부를 정리하면 이득이 보인다', '작은 약속을 지키는 것이 신뢰를 만든다'],
  편관: ['예상 못 한 변수·압박이 온다 — 여유를 남겨라', '무리한 일정은 하나 줄이고 몸을 아껴라'],
  정관: ['평가·보고가 있는 날 — 준비한 것을 그대로 내라', '규칙을 지키면 오히려 편하다'],
};

function ganZhiOf(dateStr) {
  const base = '2026-11-19';       // 丁酉
  const idx0 = 33;
  const diff = dayDiff(base, dateStr);
  const i = ((idx0 + diff) % 60 + 60) % 60;
  return { gan: GAN[i % 10], zhi: ZHI[i % 12], index: i };
}
function sipsin(myGan, otherGan) {
  const mine = GAN_EL[myGan], other = GAN_EL[otherGan];
  const samePolarity = (GAN.indexOf(myGan) % 2) === (GAN.indexOf(otherGan) % 2);
  if (mine === other) return samePolarity ? '비견' : '겁재';
  if (mine === '토' && other === '금') return samePolarity ? '식신' : '상관';
  if (mine === '토' && other === '수') return samePolarity ? '편재' : '정재';
  if (mine === '토' && other === '목') return samePolarity ? '편관' : '정관';
  if (mine === '토' && other === '화') return samePolarity ? '편인' : '정인';
  // 戊(토) 외 일간은 쓰지 않지만 안전하게 같은 규칙으로 계산한다
  return '비견';
}
const ZHI_SAHAP = { 子: '丑', 丑: '子', 寅: '亥', 卯: '戌', 辰: '酉', 巳: '申', 午: '未', 未: '午', 申: '巳', 酉: '辰', 戌: '卯', 亥: '寅' };
const ZHI_CHUNG = { 子: '午', 丑: '未', 寅: '申', 卯: '酉', 辰: '戌', 巳: '亥', 午: '子', 未: '丑', 申: '寅', 酉: '卯', 戌: '辰', 亥: '巳' };
const ZHI_PA = { 子: '酉', 酉: '子', 丑: '辰', 辰: '丑', 寅: '亥', 亥: '寅', 卯: '午', 午: '卯', 巳: '申', 申: '巳', 未: '戌', 戌: '未' };
const ZHI_HYE = { 子: '未', 未: '子', 丑: '午', 午: '丑', 寅: '巳', 巳: '寅', 卯: '辰', 辰: '卯', 申: '亥', 亥: '申', 酉: '戌', 戌: '酉' };
const ZHI_HYEONG = { 子: '卯', 卯: '子', 寅: '巳', 巳: '申', 申: '寅', 丑: '戌', 戌: '未', 未: '丑', 辰: '辰', 午: '午', 酉: '酉', 亥: '亥' };

function sajuToday(dateStr) {
  const today = dateStr || kstNow().date;
  const gz = ganZhiOf(today);
  const sip = sipsin(OWNER.dayGan, gz.gan);
  const rel = [];
  let adj = 0;
  if (gz.zhi === OWNER.dayZhi) { rel.push('일지 비화'); adj += 2; }
  else if (ZHI_SAHAP[gz.zhi] === OWNER.dayZhi) { rel.push('일지 육합'); adj += 6; }
  else if (ZHI_CHUNG[gz.zhi] === OWNER.dayZhi) { rel.push('일지 충'); adj -= 8; }
  else if (ZHI_HYE[gz.zhi] === OWNER.dayZhi) { rel.push('일지 해'); adj -= 2; }
  else if (ZHI_PA[gz.zhi] === OWNER.dayZhi) { rel.push('일지 파'); adj -= 3; }
  else if (ZHI_HYEONG[gz.zhi] === OWNER.dayZhi) { rel.push('일지 형'); adj -= 4; }
  const score = Math.max(20, Math.min(92, num(SIKSIN_SCORE[sip], 55) + adj));
  const good = ZHI_SAHAP[gz.zhi] || '';
  const bad = ZHI_CHUNG[gz.zhi] || '';
  const label = score >= 70 ? '좋음' : score >= 60 ? '무난+' : score >= 50 ? '무난' : score >= 40 ? '주의' : '조심';
  return {
    date: today,
    iljin: gz.gan + gz.zhi + '(' + (GAN_KO[gz.gan] + ZHI_KO[gz.zhi]) + ')',
    dayMaster: OWNER.dayGan + '(' + GAN_KO[OWNER.dayGan] + ') · ' + EL_KO[GAN_EL[OWNER.dayGan]],
    sipsin: sip,
    score,
    label,
    headline: SIKSIN_HEAD[sip] || '',
    relations: rel,
    goodHour: good ? ZHI_KO2[good] + ' ' + ZHI_HOUR[good] : '',
    badHour: bad ? ZHI_KO2[bad] + ' ' + ZHI_HOUR[bad] : '',
    tips: SIKSIN_TIP[sip] || [],
    note: '내장 명리 규칙(일진↔일간) 간이 풀이 — 만세력 전문 해석은 사주 앱에서',
  };
}

/* ────────────────────────────── 실측 자료 ────────────────────────────── */

function baseOf(req) { return originOf(req); }

async function loadFlow(base, errors) {
  const d = await soft(getJson(base + '/data/flow_timeline_today.json', 9000, 120000), '오늘 흐름표', errors);
  if (!d) return null;
  const slots = arr(d.slots, 20).map((x) => ({
    t: s(x.t, 8), title: s(x.title, 60), state: s(x.state, 12),
    body: s(x.body, 2600), statusLabel: s(x.statusLabel, 40),
  }));
  return { date: s(d.date, 12), updated: s(d.updated, 8), slots };
}
function slotPick(flow, kinds) {
  if (!flow || !flow.slots || !flow.slots.length) return null;
  for (let i = flow.slots.length - 1; i >= 0; i--) {
    const sl = flow.slots[i];
    if (!sl.body) continue;
    if (kinds && kinds.length && !kinds.some((k) => (sl.title || '').includes(k) || (sl.t || '') === k)) continue;
    return sl;
  }
  return null;
}

async function loadBriefing(base, errors) {
  const d = await soft(getJson(base + '/data/latest-briefing.json', 8000, 120000), '정시 브리핑', errors);
  if (!d) return null;
  const at = s(d.updatedAt, 30);
  const date = /^\d{4}-\d{2}-\d{2}/.test(at) ? at.slice(0, 10) : '';
  const today = kstNow().date;
  return {
    updatedAt: at, date: date, stale: !!date && date !== today,
    slot: s(d.slotLabel || d.slot, 30),
    summaryLine: s(d.summaryLine || d.headline, 240),
    indices: arr(d.indices, 4).map((x) => ({ name: s(x.name, 20), value: s(x.value, 20), change: s(x.change, 20) })),
    text: s(d.text || d.body, 1800),
  };
}

/** 📈 오늘 종가 스냅샷 — 지수·대표 종목의 '오늘' 실측값.
 *  latest-briefing.json 이 전일 값으로 멈춰도(12/02 5,348.86 사고) 오늘 지수는 이 파일에서만 읽는다. */
async function loadMarketNow(base, errors) {
  const d = await soft(getJson(base + '/data/stock_snapshot_latest.json', 6000, 60000), '오늘 종가 스냅샷', errors);
  if (!d) return null;
  const today = kstNow().date;
  const tradeDate = s(d.tradeDate, 12);
  return {
    tradeDate: tradeDate, updatedAt: s(d.updatedAt, 30),
    isToday: !tradeDate || tradeDate === today,
    basis: s(d.basis, 120),
    indices: arr(d.indices, 4).map((x) => ({
      name: s(x.name, 12), value: num(x.price, 0), changePct: num(x.changePct, 0),
      open: num(x.open, 0), high: num(x.high, 0), low: num(x.low, 0),
    })),
    stocks: arr(d.stocks, 12).map((x) => ({
      name: s(x.name, 24), code: s(x.code, 10), close: num(x.close, 0),
      changePct: num(x.changePct, 0), valueEok: num(x.valueEok, 0),
    })),
  };
}
async function loadScorecard(base, errors) {
  const d = await soft(getJson(base + '/data/signal_scorecard.json', 8000, 120000), '시그널 성적표', errors);
  if (!d) return null;
  return { updatedAt: s(d.updatedAt, 30), headline: s(d.headline, 200), rows: arr(d.rows || d.items, 8).map((x) => ({ label: s(x.label || x.name, 40), value: s(x.value || x.hit, 30) })) };
}
async function loadThemes(base, errors) {
  const d = await soft(getJson(base + '/data/last-dynamic-themes.json', 8000, 120000), '테마 마감 순위', errors);
  if (!d) return null;
  return {
    generatedAt: s(d.generatedAt || d.updatedAt, 30),
    top: arr(d.themes || d.items, 8).map((t) => ({
      name: s(t.name || t.theme, 30), avgPct: num(t.avgPct || t.pct, 0),
      leaders: arr(t.stocks || t.leaders, 3).map((x) => s(x.name, 20)).filter(Boolean),
    })),
  };
}
/** /api/tabs-live — 관제탑이 화면에 그리는 '지금' 테마·세션 상태.
 *  last-dynamic-themes.json 은 20:07 스냅샷이라 마감 후 숫자가 어긋난다(예: 양자암호 15.8 vs 16.57).
 *  경제팀은 이 값을 우선 쓴다. */
async function loadTabsLive(base, errors) {
  const d = await soft(getJson(base + '/api/tabs-live', 12000, 30000), 'tabs-live 실시간', errors);
  if (!d || !d.ok) return null;
  const th = arr(d.themes, 10).map((t) => ({ name: s(t.name || t.theme, 30), avgPct: num(t.avgPct != null ? t.avgPct : t.pct, 0), rank: num(t.rank, 0) }));
  return {
    generatedAt: s(d.generatedAtLabel || d.generatedAt, 30),
    sessionPhase: s(d.sessionPhase, 20), sessionLabel: s(d.sessionLabel, 60),
    themes: th,
    aftermarketBasis: d.aftermarket ? s(d.aftermarket.basisLabel, 40) : '',
    strategyBasis: d.strategyLive && d.strategyLive.bij ? s(d.strategyLive.bij.basisLabel, 60) : '',
    aftermarketTop: d.aftermarket ? arr(d.aftermarket.byValue, 5).map((x) => ({ name: s(x.name, 20), valueText: s(x.overValueText, 20), pct: num(x.overPct, 0) })) : [],
  };
}
async function loadContent(base, errors) {
  const d = await soft(getJson(base + '/data/content_auto_latest.json', 10000, 180000), '자동 콘텐츠 산출물', errors);
  if (!d) return null;
  return {
    updatedAt: s(d.updatedAt, 30),
    slots: arr(d.slots, 5).map((x) => ({ slot: s(x.slot, 30), at: s(x.at || x.updatedAt, 30), blogTitle: s(x.blogTitle, 120), shortsTitle: s(x.shortsTitle, 120), note: s(x.note, 200) })),
  };
}
async function loadAlerts(errors) {
  const row = await soft(sbGet(SB.alertState), '개인 알람 상태', errors);
  const d = (row && row.data) || null;
  if (!d) return null;
  const today = kstNow().date;
  return {
    updatedAt: s(row.updated_at, 30),
    date: s(d.date, 12),
    isToday: s(d.date, 12) === today,
    fk: d.fk && typeof d.fk === 'object' ? Object.keys(d.fk).length : 0,
    hb: arr(d.hb, 40).length,
    wl: d.wl && typeof d.wl === 'object' ? Object.keys(d.wl) : [],
    mt: arr(d.mt, 20).length,
    one: d.one && typeof d.one === 'object' ? Object.keys(d.one) : [],
    snap1500: d.snap1500 ? 1 : 0,
  };
}
async function loadSentLog(base, errors) {
  const d = await soft(getJson(base + '/data/gemini_telegram_sent.json', 8000, 60000), '텔레그램 발송 기록', errors);
  if (!d || !d.sent) return null;
  const today = kstNow().date;
  const days = Object.keys(d.sent).sort().slice(-2);
  const out = [];
  days.forEach((day) => {
    Object.keys(d.sent[day] || {}).forEach((slot) => {
      const x = d.sent[day][slot] || {};
      out.push({ date: day, slot, at: s(x.at, 8), mode: s(x.mode, 20), generator: s(x.generator, 12), messageId: num(x.message_id, 0), chars: num(x.chars, 0) });
    });
  });
  return { today, days, items: out.slice(-24).reverse() };
}

function loadRevu() {
  return cached('revu', 300000, async () => {
    // 1순위 GitHub Pages(매일 06:50 갱신) → 2순위 이 서버의 정적 사본
    const urls = [PAGES_ORIGIN + '/data/revu-campaigns.json', baseRevuFallback()];
    const errors = [];
    for (const u of urls) {
      try {
        const d = await getJson(u, 15000);
        if (d && Array.isArray(d.campaigns) && d.campaigns.length) {
          return { meta: d.meta || {}, items: d.campaigns, source: u };
        }
        errors.push(u + ' 비어 있음');
      } catch (e) {
        errors.push(u + ' ' + String((e && e.message) || e).slice(0, 50));
      }
    }
    throw new Error(errors.join(' / '));
  });
}
let REVU_BASE = ORIGIN_FALLBACK;
function baseRevuFallback() { return REVU_BASE + '/data/revu-campaigns.json'; }

async function loadWork(errors) {
  const row = await soft(sbGet(SB.work), '업무 대시보드', errors);
  if (!row || !row.data) return null;
  let doc = null;
  try { doc = row.data.j ? JSON.parse(row.data.j) : row.data; } catch (e) { doc = null; }
  if (!doc || !Array.isArray(doc.ev)) return null;
  return { row, doc, updatedAt: s(row.updated_at, 30) };
}


/** 오픈액세스 논문 — arXiv · Semantic Scholar (키 없이). 실패는 그대로 적는다. */
async function openAccess(q) {
  const out = { papers: [], errors: [] };
  const qq = String(q || '')
    .replace(/(최신|논문|학술|연구|동향|자료|정리|알려줘|조사|리서치|검색|해줘|관련|대해|대한|좀|최근|트렌드|보고서)/g, ' ')
    .replace(/[^\w가-힣\s\-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!qq) return out;
  const [ol, ax, ss] = await Promise.all([
    (async () => {
      const u = 'https://api.openalex.org/works?search=' + encodeURIComponent(qq) + '&per-page=5&sort=publication_date:desc';
      const j = await soft(getJson(u, 11000, 300000), 'OpenAlex', out.errors);
      return arr(j && j.results, 5).map((x) => {
        let abs = '';
        const inv = x.abstract_inverted_index;
        if (inv && typeof inv === 'object') {
          const slots = [];
          Object.keys(inv).forEach((w) => { arr(inv[w], 40).forEach((i) => { slots[num(i, 0)] = w; }); });
          abs = slots.filter(Boolean).join(' ').slice(0, 400);
        }
        return {
          title: s(x.title || x.display_name, 200),
          year: s(x.publication_year, 4),
          url: s(x.doi || x.id, 300),
          venue: s(x.primary_location && x.primary_location.source && x.primary_location.source.display_name, 60) || 'OpenAlex',
          abstract: abs,
          source: x.open_access && x.open_access.is_oa ? 'OpenAlex (오픈액세스)' : 'OpenAlex (초록만)',
        };
      }).filter((x) => x.title);
    })(),
    (async () => {
      const u = 'http://export.arxiv.org/api/query?search_query=all:' + encodeURIComponent(qq) + '&start=0&max_results=5&sortBy=submittedDate&sortOrder=descending';
      const xml = await soft(getText(u, 10000, 300000), 'arXiv', out.errors);
      if (!xml) return [];
      return String(xml).split('<entry>').slice(1, 6).map((e) => {
        const g = (tag) => { const m = e.match(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>')); return m ? m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() : ''; };
        return { title: g('title'), year: (g('published') || '').slice(0, 4), url: g('id'), abstract: g('summary').slice(0, 400), venue: 'arXiv', source: 'arXiv (오픈액세스)' };
      }).filter((x) => x.title);
    })(),
    (async () => {
      const u = 'https://api.semanticscholar.org/graph/v1/paper/search?query=' + encodeURIComponent(qq) + '&limit=5&fields=title,year,venue,url,abstract,isOpenAccess';
      const j = await soft(getJson(u, 10000, 300000), 'Semantic Scholar', out.errors);
      return arr(j && j.data, 5).map((x) => ({
        title: s(x.title, 200), year: s(x.year, 4), url: s(x.url, 300), venue: s(x.venue, 60) || 'Semantic Scholar',
        abstract: s(x.abstract, 400), source: x.isOpenAccess ? 'Semantic Scholar (오픈액세스)' : 'Semantic Scholar (초록만)',
      })).filter((x) => x.title);
    })(),
  ]);
  const seen = {};
  ol.concat(ax).concat(ss).forEach((p) => {
    const k = String(p.title || '').toLowerCase().slice(0, 60);
    if (!k || seen[k]) return;
    seen[k] = 1;
    out.papers.push(p);
  });
  out.papers = out.papers.slice(0, 6);
  return out;
}

/* ────────────────────────────── 리뷰 스코어링 ────────────────────────────── */

const REVIEW_FIT_CAT = ['맛집', '카페', '여행', '숙박', '문화', '공연', '전시', '키즈', '체험', '생활', '식품', '뷰티', '패션', '리빙'];
const REVIEW_FIT_AREA = ['경기', '서울', '인천', '동탄', '화성', '수원', '용인', '강남', '판교'];

/* 🔎 지시문에서 걷어낼 공통 제어어 — '한우 배송형 체험단 찾아줘' 에서 '한우'만 남긴다.
   유형·개수·요청 동작·조건 표현은 키워드가 아니다(2026-12-04). */
const REVIEW_CTRL_WORDS = /(체험단|리뷰노트|리뷰어|리뷰|캠페인|구매평|배송형|배송\s*형|방문형|방문\s*형|택배|배송|방문|찾아줘|찾아|골라줘|골라서|골라|추천해줘|추천|리스트|목록|정리해줘|정리해서|정리|뽑아줘|뽑아서|뽑아|보여줘|보여|알려줘|알려|해줘|해\s*줘|지원할|지원|신청|한마디|추려서|추려|조건|얼굴|노출|자부담|마감임박|마감일|마감|임박|안되는|안되고|안나오는|안나오|없는|없이|위주로|위주|관련된|관련|쪽으로|쪽|이번주|이번|오늘|지금|당장|제외|빼고|빼|테마|분야|종류|상품|제품|아이템|서비스|TOP|BEST|NEW)/gi;
const REVIEW_TAIL_PARTICLE = /(으로|에서|에게|까지|부터|이고|이며|인데|이랑|랑|들|은|는|이|가|을|를|의|에|로|와|과|도|만|요)+$/;
/* 🏠 가족·지역은 키워드가 아니라 별도 조건(mentionFamily·area)이다 — 섞으면 '동탄 가족'이 상품어가 된다 */
const REVIEW_AREA_FAMILY = ['동탄', '화성', '수원', '용인', '안양', '부천', '서울', '인천', '경기', '강남', '판교', '가족', '아이'];

/** 지시문 → 상품·주제 키워드(규칙 폴백). AI 분류기가 살아 있으면 그 값을 우선 쓰고, 이 함수는 백업이다. */
function reviewKeywords(task) {
  const t = String(task || '').replace(/([가-힣A-Za-z0-9]+)\s*(?:은|는|이|가|을|를)?\s*(?:빼고|제외)/g, ' ');
  const out = [];
  t.split(/[\s,./·、。!?~"'“”‘’()\[\]{}<>|:;]+/).forEach((raw) => {
    let w = String(raw || '').replace(REVIEW_CTRL_WORDS, '');
    for (let i = 0; i < 3; i++) w = w.replace(REVIEW_TAIL_PARTICLE, '');
    w = w.replace(/[^가-힣A-Za-z0-9]+/g, '');
    if (w.length < 2 || w.length > 10) return;
    if (/^\d+\s*(?:개|건|곳|군데|번|명|인|원|일|월|주|%|프로)?$/.test(w) || /^(?:\d|영|일|이|삼|사|오|육|칠|팔|구|십)+\s*(?:개|건|곳|군데|명|인)$/.test(w)) return;
    if (/(다|요|줘|할|해서|하는|하고|한|된|될)$/.test(w)) return;   // 서술어·관형형은 키워드가 아니다
    if (REVIEW_AREA_FAMILY.some((x) => w === x || w.indexOf(x) === 0)) return;
    if (out.indexOf(w) < 0) out.push(w);
  });
  return out.slice(0, 4);
}

/** 🧭 체험단 지시에서 개수·유형·조건을 읽는다(2026-12-03)
 *  "리스트 10개, 배송형이고 얼굴노출 안되는 조건" → { wantN:10, type:'배송형', faceFree:true }
 *  "한우 배송형 체험단 찾아줘" → { type:'배송형', keywords:['한우'] } — 키워드를 뽑아 그 상품만 고른다(2026-12-04).
 *  지시에 가족·지역이 없으면 mentionFamily=false — '동탄 4인 가족'을 임의로 붙이지 않는다.
 */
function reviewIntent(task) {
  const t = String(task || '');
  const m = t.match(/(\d{1,2})\s*(?:개|건|곳|군데)/);
  const wantN = m ? Math.max(1, Math.min(15, Number(m[1]))) : 5;
  let type = '';
  if (/배송형|배송\s*형|택배/.test(t)) type = '배송형';
  else if (/방문형|방문\s*형/.test(t)) type = '방문형';
  else if (/구매평/.test(t)) type = '구매평';
  const faceFree = /얼굴/.test(t) && /(안|없|미|제외|노출\s*[xX×]|않)/.test(t.replace(/얼굴/g, ' '));
  const noExtraCost = /자부담/.test(t) && /(없|제외|무료|0원|부담\s*없)/.test(t.replace(/자부담/g, ' '));
  const mentionFamily = /동탄|가족|아이|유아|초등|아기|키즈|아동/.test(t);
  const keywords = reviewKeywords(t);
  return { wantN, countExplicit: !!m, type, faceFree, noExtraCost, mentionFamily, keywords, explicit: !!(type || faceFree || noExtraCost || keywords.length) };
}

/** 받침 유무로 조사를 고른다 — '캠핑이' / '텀블러가'(이(가) 같은 어색한 표기 대신) */
function koJosa(word, withBatchim, withoutBatchim) {
  const ch = String(word || '').slice(-1);
  const code = ch.charCodeAt(0);
  const has = code >= 0xAC00 && code <= 0xD7A3 && ((code - 0xAC00) % 28) !== 0;
  return has ? withBatchim : withoutBatchim;
}

/** 캠페인에서 키워드를 찾을 글자 — 제목·제공내역·필수 키워드(수집기가 keywords 를 채운 캠페인만) */
function revuKwText(c) {
  if (!c) return '';
  return [c.title, c.offer].filter(Boolean).join(' ') + ' ' + (Array.isArray(c.keywords) ? c.keywords.join(' ') : '');
}

/** 체험단 후보 뽑기 — filters({ type, faceFree, noExtraCost, keywords, explicit })로 지시 조건을 강제한다.
 *  · keywords 가 있으면 제목·제공내역·필수 키워드에 그 말이 든 캠페인만 남긴다(다른 상품으로 채우지 않는다).
 *  · explicit 이면 '동탄·가족' 가산점을 쓰지 않는다(지시에 없는 조건으로 점수를 흔들지 않는다).
 *  · 조건에 맞는 캠페인이 모자라면 억지로 채우지 않는다 — 개수를 정직하게 돌려준다.
 */
function reviewPick(revu, limit, filters) {
  const f = filters || {};
  const today = kstNow().date;
  const all = arr(revu && revu.items, 2000);
  const kws = arr(f.keywords, 4).map((k) => String(k || '').trim()).filter((k) => k.length >= 1);
  const kwHits = (c) => (kws.length ? kws.filter((k) => revuKwText(c).indexOf(k) >= 0).length : 0);
  let live = all.filter((c) => c && c.deadline && String(c.deadline) >= today);
  if (f.type === '배송형') live = live.filter((c) => /배송|택배/.test(String(c.type || '') + ' ' + String(c.media || '')));
  else if (f.type === '방문형') live = live.filter((c) => /방문/.test(String(c.type || '')) || (c.flags && c.flags.visitRequired === true));
  if (f.faceFree) live = live.filter((c) => !(c.flags && c.flags.faceRequired === true));
  if (f.noExtraCost) live = live.filter((c) => !(c.flags && c.flags.extraCost === true));
  /* 📍 지역 — 수집 자료에 city 가 없어 제목·브랜드·제공내역에 지역명이 적힌 캠페인만 남긴다(추정 금지).
     실측 수집기가 city 를 채우면 그 값도 함께 본다. */
  if (f.area) {
    const RE = f.area === '동탄' ? /동탄|화성/ : new RegExp(String(f.area).slice(0, 6));
    live = live.filter((c) => RE.test([c.city, c.title, c.brand, c.offer, c.categoryRaw].filter(Boolean).join(' ')));
  }
  /* 🧠 AI 가 읽은 제외 키워드('아이폰 빼고') — 제목·브랜드·제공내역에 있으면 뺐다 */
  if (Array.isArray(f.exclude) && f.exclude.length) {
    live = live.filter((c) => !f.exclude.some((k) => String(k || '').length >= 1 &&
      (String(c.title || '') + ' ' + String(c.brand || '') + ' ' + String(c.offer || '')).includes(String(k))));
  }
  /* 🔎 키워드 — '한우'가 제목·제공내역·필수 키워드에 있는 캠페인만 남긴다.
     liveAll 은 키워드 빼고 마감 전 몇 건이었는지 — 0건 보고에서 이유를 밝히는 데 쓴다. */
  const liveAll = live.length;
  if (kws.length) live = live.filter((c) => kwHits(c) > 0);
  const soon = live.filter((c) => {
    const d = dayDiff(today, String(c.deadline));
    return d >= 1 && d <= 3;
  });
  const score = (c) => {
    let v = 0;
    const d = dayDiff(today, String(c.deadline));
    if (d <= 3) v += 8; else if (d <= 7) v += 6; else if (d <= 14) v += 3;
    if (!f.explicit) {
      const cat = String(c.category || c.categoryRaw || '');
      if (REVIEW_FIT_CAT.some((k) => cat.includes(k))) v += 4;
      const area = String(c.city || '') + ' ' + String(c.title || '') + ' ' + String(c.brand || '');
      if (REVIEW_FIT_AREA.some((k) => area.includes(k))) v += 3;
    }
    if (String(c.type || '') === '배송형') v += 1;
    if (kws.length) v += Math.min(3, kwHits(c)) * 3;   // 키워드가 더 많이 맞는 캠페인을 앞에
    if (String(c.media || '').includes('블로그')) v += 2;
    const cap = num(c.capacity, 0), app = num(c.applicants, 0);
    if (cap > 0 && app > 0 && app / cap <= 5) v += 2;
    if (c.flags && (c.flags.extraCost === true)) v -= 6;
    if (c.flags && (c.flags.aiBanned === true)) v += 1;
    if (c.dday && /오늘/.test(String(c.dday))) v += 2;
    return v;
  };
  const pool = soon.length >= limit ? soon : live;
  const picks = pool.slice().sort((a, b) => score(b) - score(a)).slice(0, limit).map((c) => ({
    id: s(c.id, 20), platform: s(c.platformName, 20), title: s(c.title, 120),
    category: s(c.category || c.categoryRaw, 20), type: s(c.type, 12), media: s(c.media, 16),
    city: s(c.city, 20), offer: s(c.offer, 140), deadline: s(c.deadline, 12), announce: s(c.announce, 12),
    dday: s(c.dday, 16), applicants: num(c.applicants, 0), capacity: num(c.capacity, 0),
    flags: c.flags || {}, url: s(c.applyUrl || c.url, 300), score: score(c),
  }));
  return {
    collectedAt: s(revu && revu.meta && revu.meta.collectedAt, 30),
    filters: f, keywords: kws, wantN: Math.max(1, Math.min(15, Number(limit) || 5)),
    total: all.length, liveAll: liveAll, live: live.length, soon: soon.length,
    urgent: soon.slice().sort((a, b) => String(a.deadline).localeCompare(String(b.deadline))).slice(0, 3).map((c) => ({
      title: s(c.title, 90), deadline: s(c.deadline, 12), dday: s(c.dday, 14), platform: s(c.platformName, 16),
    })),
    picks,
  };
}


/** '1번, 3번' / '1,3' / '2번만' 같은 표현에서 번호를 뽑는다. */
function pickIndices(text) {
  const t = String(text || '');
  const out = [];
  const re = /(\d{1,2})\s*(?:번|\)|\.)/g;
  let m;
  while ((m = re.exec(t))) {
    const n = Number(m[1]);
    if (n > 0 && n <= 30 && out.indexOf(n) < 0) out.push(n);
  }
  return out.slice(0, 6);
}

/** 번호가 붙은 목록에서 고른 번호의 항목만 추린다. 번호가 없으면 앞 3,000자. */
function selectNumbered(text, picks) {
  const src = String(text || '');
  if (!picks || !picks.length) return src.slice(0, 3000);
  const lines = src.split('\n');
  const out = [];
  let keep = false;
  lines.forEach((ln) => {
    const m = ln.match(/^\s*(\d{1,2})\s*[.)]\s+/);
    if (m) keep = picks.indexOf(Number(m[1])) >= 0;
    if (keep) out.push(ln);
  });
  return (out.length ? out.join('\n') : src.slice(0, 3000)).slice(0, 3000);
}


/** 복합·애매한 지시를 의도로 나눈다. (조사 → 작성 2단계 포함) */
function intentOf(task) {
  const t = String(task || '');
  const w = {
    schedule: /일정|회의|등록|추가|예약|넣어|잡아/.test(t),
    review: /체험단|리뷰|신청|당첨/.test(t),
    research: /조사|리서치|알아봐|검색|동향|뉴스|트렌드|시장\s*상황/.test(t),
    blog: /블로그|원고|글|포스팅|큐레이션/.test(t),
    shorts: /쇼츠|대본|릴스|인포그램|인포그래픽/.test(t),
    shop: /쇼핑|커넥트|상품|최저가|핫템/.test(t),
    game: /게임|학습앱|스펙|수정\s*기획/.test(t),
  };
  let primary = 'generic';
  if (w.schedule) primary = 'schedule';
  else if (w.review && !w.blog) primary = 'review';
  else if (w.research && (w.blog || w.shorts)) primary = 'research_then_content';
  else if (w.shop) primary = 'shop';
  else if (w.blog || w.shorts) primary = 'content';
  else if (w.research) primary = 'research';
  else if (w.game) primary = 'game';
  return { primary, wants: w, picks: pickIndices(t) };
}

/** 다음 단계 추천 버튼 — 1단계 결과에서 2단계로 넘어갈 때 쓴다. */
function nextSteps(deptKey, intent, task) {
  const out = [];
  if (deptKey === 'research' || deptKey === 'economy' || deptKey === 'review') {
    out.push({ dept: 'content', label: '✍️ 이 자료로 글·쇼츠 맡기기', task: '방금 산출물 1, 3번 항목으로 블로그 글 1편과 쇼츠 45초 대본을 써줘' });
  }
  if (deptKey === 'content') {
    out.push({ dept: 'system', label: '⚙️ 발행 전 점검', task: '방금 콘텐츠 산출물의 수치·출처·금지 표현을 점검해줘' });
    out.push({ dept: 'review', label: '🛍️ 체험단으로 연결', task: '방금 콘텐츠와 겹치는 체험단 후보를 찾아줘' });
  }
  if (intent && intent.picks && intent.picks.length && deptKey !== 'content') {
    out.unshift({ dept: 'content', label: '✍️ ' + intent.picks.join(', ') + '번만 글로', task: '방금 산출물 ' + intent.picks.join(', ') + '번 항목만으로 블로그 글과 쇼츠 대본을 써줘' });
  }
  return out.slice(0, 3);
}

function shopQueryOf(task) {
  let x = String(task || '').replace(/[🛒🎁📦]/g, ' ');
  x = x.replace(/\d{1,2}\s*(개|종|위|편|건)/g, ' ');
  x = x.replace(/(찾고|찾아|분석한|분석|딥서치|상위|블로그|이\s*제품|제품\s*분석|인기상품|인기|쇼핑|커넥트|상품|핫템|최저가|추천|원고|글|써줘|정리|비교|큐레이션|해줘|세\s*개|좋은|것|좀|으로|로|를|을|해)/g, ' ');
  x = x.replace(/[^가-힣a-zA-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  // 명령어만 지우고 남은 것이 '중에 에 대 서 그거 바탕' 같은 토막이면 검색어가 아니다(쓸데없는 상품이 잡힌다)
  const toks = x.split(' ').filter(Boolean);
  const filler = /^(중에|중|에|대|서|해서|해|대해|대한|그거|그것|바탕|으로|로|를|을|이|저|그|것|좀|그거|바탕으로)$/;
  const real = toks.filter((t) => t.length >= 2 && !filler.test(t));
  if (!real.length) return '';
  x = real.join(' ');
  return x.length >= 2 ? x.slice(0, 40) : '';
}

/** 상품명 → 블로그 검색어. '[영업상문제로공개불가] … 중 대' 같은 껍데기·옵션 토큰을 덜어낸다. */
function cleanProductQuery(name) {
  let x = String(name || '').replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ');
  x = x.replace(/(무료\s*배송|당일\s*발송|정품|특가|할인|최저가|인기\s*상품|판매\s*중|공개\s*불가|영업상\s*문제)/g, ' ');
  x = x.replace(/[^가-힣a-zA-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  let toks = x.split(' ').filter(Boolean);
  const sizeTok = /^(중|대|소|특대|특소|세트|옵션|색상|블랙|화이트|그레이|베이지|1\+1|2개|3개)$/;
  while (toks.length > 1 && sizeTok.test(toks[toks.length - 1])) toks.pop();
  // 브랜드·제품명은 보통 뒤쪽 2~3토큰 — 앞쪽 수식어(반찬을 나눠서 담을수있는)를 덜어낸다
  if (toks.length > 3) toks = toks.slice(-3);
  const q = toks.join(' ').trim();
  return q.length >= 2 ? q.slice(0, 40) : '';
}
function reviewApplyLine(c, opts) {
  /* 🧭 지시에 가족·지역이 없으면 '4인 가족·초등·유아' 문구를 넣지 않는다(2026-12-03).
     제품·캠페인 특성만 담은 깔끔한 신청 한마디를 쓴다. */
  const o = opts || {};
  const where = c.city ? c.city + ' ' : '';
  const face = o.faceFree ? ' 얼굴은 사진에 담지 않고 제품·공간 중심으로 찍겠습니다.' : '';
  if (c.type === '배송형') {
    if (o.family) return '집에서 아이들과 함께 써 보고, 개봉·사용 과정 사진과 실사용 후기를 블로그에 자세히 남기겠습니다. 배송형이라 일정 부담 없이 성실히 작성하겠습니다.';
    return '제품을 받으면 개봉·첫 사용 과정 사진과 함께 실제로 써 본 장단점을 블로그 후기로 자세히 남기겠습니다. 배송형이라 일정 부담 없이 성실히 작성하겠습니다.' + face;
  }
  if (o.family) return where + '4인 가족(초등·유아)이 주말에 방문해 아이 눈높이와 어른 기준을 함께 담겠습니다. 사진은 20장 이상, 솔직한 장단점과 주차·대기 같은 실제 정보까지 정리하겠습니다.';
  return where + '방문 일정에 맞춰 직접 다녀와 현장·서비스 사진을 20장 이상 찍고, 솔직한 장단점과 예약·주차·대기 같은 실제 정보까지 정리하겠습니다.' + face;
}

/* ────────────────────────────── 부서별 수집 ────────────────────────────── */

async function gather(deptKey, base, opts) {
  const full = !!(opts && opts.full);
  const errors = [];
  const sources = [];
  const mark = (label, got, at) => {
    if (got) sources.push({ label, asOf: s(at, 30) });
    else if (errors.indexOf(label + ' 응답 없음') < 0) errors.push(label + ' 응답 없음');
  };
  REVU_BASE = base;

  if (deptKey === 'secretary') {
    const [work, alerts, sent, flow, revu, bridge] = await Promise.all([
      loadWork(errors), loadAlerts(errors), loadSentLog(base, errors), loadFlow(base, errors),
      soft(loadRevu(), '체험단 수집', errors),
      (opts && opts.bridgeUrl) ? soft(bridgeAll(opts.bridgeUrl, opts.bridgeKey), '구글 브릿지', errors) : Promise.resolve(null),
    ]);
    if (bridge && bridge.ok) sources.push({ label: '구글 캘린더·메일', asOf: bridge.at });
    mark('업무 대시보드', work, work && work.updatedAt);
    mark('개인 알람 상태', alerts, alerts && alerts.updatedAt);
    mark('텔레그램 발송 기록', sent, sent && sent.items[0] && sent.items[0].date);
    mark('오늘 흐름표', flow, flow && flow.updated);
    if (revu) sources.push({ label: '체험단 수집', asOf: s(revu.meta && revu.meta.collectedAt, 30) });
    const sch = secretaryDigest(work, kstNow().date);
    const rv = revu ? reviewPick(revu, 5) : null;
    /* 📌 메일 → 할 일 후보: 브릿지 Gmail 목록에서 당첨·결제·예약·청구 같은 '행동이 필요한' 메일만 고른다 */
    const IMPORTANT_MAIL = /(당첨|선정|결제|결재|청구|납부|예약|배송|출고|도착|승인|반려|서류|제출|마감|만료|갱신|환불|취소\s*확정)/;
    const mailTodos = (bridge && bridge.ok ? arr(bridge.mails, 20) : []).filter((m) => IMPORTANT_MAIL.test(String(m.subject || '') + ' ' + String(m.snippet || '')))
      .slice(0, 6).map((m) => {
        const due = (String(m.date || '').match(/\d{4}-\d{2}-\d{2}/) || [''])[0];
        return { subject: s(m.subject, 90), from: s(m.from, 40), date: s(m.date, 20), snippet: s(m.snippet, 120), todo: s(m.subject, 80), due: due && due >= kstNow().date ? '' : '' };
      });
    return {
      data: {
        now: kstNow(),
        schedule: sch,
        mailTodos: mailTodos,
        saju: sajuToday(),
        alerts: alerts ? { date: alerts.date, isToday: alerts.isToday, fk: alerts.fk, hb: alerts.hb, wl: alerts.wl.slice(0, 10), mt: alerts.mt, one: alerts.one } : null,
        telegram: sent ? { today: sent.today, last: sent.items.slice(0, 6) } : null,
        flowLast: flow ? slotPick(flow, null) && { t: slotPick(flow, null).t, title: slotPick(flow, null).title, body: s(slotPick(flow, null).body, full ? 2000 : 600) } : null,
        reviewUrgent: rv ? { soon: rv.soon, urgent: rv.urgent } : null,
        google: bridge && bridge.ok ? { events: bridge.events, mails: bridge.mails } : (bridge ? { error: bridge.errorDetail } : null),
      },
      sources, errors: uniq(errors), asOf: kstNow().label,
    };
  }

  if (deptKey === 'economy') {
    const [flow, brief, sc, th, alerts, sent, mk, tl] = await Promise.all([
      loadFlow(base, errors), loadBriefing(base, errors), loadScorecard(base, errors),
      loadThemes(base, errors), loadAlerts(errors), loadSentLog(base, errors),
      loadMarketNow(base, errors), loadTabsLive(base, errors),
    ]);
    mark('오늘 브리핑 흐름', flow, flow && flow.updated);
    mark('정시 브리핑', brief, brief && brief.updatedAt);
    mark('오늘 종가 스냅샷', mk, mk && mk.updatedAt);
    mark('tabs-live 실시간 테마', tl, tl && tl.generatedAt);
    mark('시그널 성적표', sc, sc && sc.updatedAt);
    mark('테마 마감 순위', th, th && th.generatedAt);
    mark('개인 알람 상태', alerts, alerts && alerts.updatedAt);
    mark('텔레그램 발송 기록', sent, sent && sent.items[0] && sent.items[0].date);
    const last = slotPick(flow, null);
    const pre = slotPick(flow, ['08:50', '장전']);
    const lunch = slotPick(flow, ['12:20', '점심']);
    return {
      data: {
        now: kstNow(),
        market: {
          last: last ? { t: last.t, title: last.title, body: s(last.body, full ? 2400 : 800) } : null,
          pre: pre ? { t: pre.t, title: pre.title, body: s(pre.body, full ? 1600 : 500) } : null,
          lunch: lunch ? { t: lunch.t, title: lunch.title, body: s(lunch.body, full ? 1600 : 500) } : null,
          slotsToday: flow ? flow.slots.map((x) => ({ t: x.t, title: x.title, state: x.state })) : [],
        },
        briefing: brief,
        marketNow: mk,
        tabsLive: tl,
        scorecard: sc,
        themes: th,
        personalAlerts: alerts ? { date: alerts.date, isToday: alerts.isToday, fk: alerts.fk, hb: alerts.hb, wlCount: alerts.wl.length, wl: alerts.wl.slice(0, 12), mt: alerts.mt, one: alerts.one } : null,
        telegram: sent ? { today: sent.today, last: sent.items.slice(0, 8) } : null,
      },
      sources, errors: uniq(errors), asOf: (flow && flow.updated) || kstNow().label,
    };
  }

  if (deptKey === 'content') {
    const [ca, th, brief, flow, mk] = await Promise.all([
      loadContent(base, errors), loadThemes(base, errors), loadBriefing(base, errors), loadFlow(base, errors),
      loadMarketNow(base, errors),
    ]);
    mark('자동 콘텐츠 산출물', ca, ca && ca.updatedAt);
    mark('테마 마감 순위', th, th && th.generatedAt);
    mark('정시 브리핑', brief, brief && brief.updatedAt);
    mark('오늘 브리핑 흐름', flow, flow && flow.updated);
    mark('오늘 종가 스냅샷', mk, mk && mk.updatedAt);
    const last = slotPick(flow, null);
    return {
      data: {
        now: kstNow(),
        autoContent: ca,
        themes: th,
        marketNow: mk,
        briefing: brief,
        marketLine: last ? { t: last.t, title: last.title, body: s(last.body, full ? 2000 : 700) } : null,
        /* 🎵 AURA(작곡)는 'saju' 가 아니라 'aura' 키로 내려준다 — 앱 이름과 키를 맞춘다(2026-12-04) */
        studio: Object.assign({}, STUDIO),
      },
      sources, errors: uniq(errors), asOf: (ca && ca.updatedAt) || kstNow().label,
    };
  }

  if (deptKey === 'review') {
    const revu = await soft(loadRevu(), '체험단 수집', errors);
    if (revu) mark('체험단 수집', revu, revu.meta && revu.meta.collectedAt);
    const pick = revu ? reviewPick(revu, full ? 5 : 5) : null;
    return {
      data: { now: kstNow(), review: pick, source: revu ? revu.source : '' },
      sources, errors: uniq(errors), asOf: kstNow().label,
    };
  }

  if (deptKey === 'research') {
    // 주제는 write 단계에서 받아 RSS 를 새로 읽는다. 여기서는 최근 브리핑·테마만 기본 소재로 둔다.
    const [th, brief, flow, mk, artsR] = await Promise.all([
      loadThemes(base, errors), loadBriefing(base, errors), loadFlow(base, errors), loadMarketNow(base, errors),
      soft(artifactList(), '산출물함', errors),
    ]);
    mark('테마 마감 순위', th, th && th.generatedAt);
    mark('정시 브리핑', brief, brief && brief.updatedAt);
    mark('오늘 브리핑 흐름', flow, flow && flow.updated);
    mark('오늘 종가 스냅샷', mk, mk && mk.updatedAt);
    /* 📚 최근에 한 일이 '도서'였는지 — 책상 카드가 '주제 기다리는 중'으로만 남지 않게 한다 */
    const bookArt = arr(artsR, 200)
      .filter((x) => x && x.dept === 'research' && (x.kind === '도서 리스트' || x.cat === 'book'))
      .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))[0] || null;
    if (bookArt) sources.push({ label: '📚 최근 도서 검색', asOf: s(bookArt.at, 24) });
    return {
      data: {
        now: kstNow(), themes: th, briefing: brief, marketNow: mk,
        seedTopics: (th && th.top ? th.top.map((t) => t.name) : []),
        bookDesk: bookArt ? { title: s(bookArt.title, 80), at: s(bookArt.at, 24), n: arr(bookArt.books, 10).length } : null,
        kb: BATTERY_KB ? { sections: arr(BATTERY_KB.sections, 1000).length, builtAt: BATTERY_KB.builtAt, sources: arr(BATTERY_KB.sources, 8) } : null,
      },
      sources: sources.concat(BATTERY_KB ? [{ label: '이차전지 교과서 KB ' + arr(BATTERY_KB.sections, 1000).length + '절', asOf: String(BATTERY_KB.builtAt || '').slice(0, 16).replace('T', ' ') }] : []),
      errors: uniq(errors), asOf: kstNow().label,
    };
  }

  if (deptKey === 'game') {
    const st = await gameStatus(errors);
    if (st.slots.length) sources.push({ label: '포켓몬 3슬롯', asOf: st.slots[0].at });
    if (st.saves) sources.push({ label: '가족 클라우드 0623', asOf: st.saves.updatedAt });
    if (st.grammar && st.grammar.updatedAt) sources.push({ label: '📝 영어 문법 학습지 클라우드', asOf: st.grammar.updatedAt });
    return {
      data: {
        now: kstNow(),
        apps: [
          { name: '포켓몬 배틀 월드', url: 'https://hwen21c-tech.github.io/stock-dashboard/pokemon-battle/index.html', note: '산수·한글·영어 배틀, 마을·3D 아지트' },
          { name: '포켓몬 카드팩·도감', url: 'https://hwen21c-tech.github.io/stock-dashboard/pokemon-cards/', note: '카드팩 개봉·도감·코스트 배틀' },
          { name: '포켓몬 TCG', url: 'https://hwen21c-tech.github.io/stock-dashboard/pokemon-tcg/', note: '정적 TCG' },
          { name: '언어(영어·한글)', url: 'https://hwen21c-tech.github.io/stock-dashboard/pokemon-battle/english-pokemon.html', note: '영어·한글 수업' },
          { name: '기초산수', url: 'https://hwen21c-tech.github.io/stock-dashboard/pokemon-battle/pokemon-math-kids.html', note: '연산 단계별 학습' },
          { name: '영어 문법 학습지', url: GRAMMAR_URL, note: '6단계 207문항·5유형·3연속 정복, 가족 클라우드(grammar_0623) 자동 동기화' },
        ],
        grammar: st.grammar,
        status: st,
      },
      sources, errors: uniq(errors), asOf: kstNow().label,
    };
  }

  /* 💰 수익화 PRO팀 — 자동 콘텐츠·테마·체험단·산출물 데이터를 '수익 루틴' 재료로 모은다 */
  if (deptKey === 'monetize') {
    const [ca, th, mk, revu, arts] = await Promise.all([
      loadContent(base, errors), loadThemes(base, errors), loadMarketNow(base, errors),
      soft(loadRevu(), '체험단 수집', errors), soft(artifactList(), '산출물함', errors),
    ]);
    mark('자동 콘텐츠 산출물', ca, ca && ca.updatedAt);
    mark('테마 마감 순위', th, th && th.generatedAt);
    mark('오늘 종가 스냅샷', mk, mk && mk.updatedAt);
    if (revu) sources.push({ label: '체험단 수집', asOf: s(revu.meta && revu.meta.collectedAt, 30) });
    const rp = revu ? reviewPick(revu, 1) : null;
    return {
      data: {
        now: kstNow(),
        autoContent: ca,
        themes: th,
        marketNow: mk,
        review: rp ? { total: rp.total, live: rp.live, soon: rp.soon, collectedAt: rp.collectedAt } : null,
        pending: arr(arts, 200).filter((x) => x && x.status === 'pending').length,
        artifacts: arr(arts, 200).filter((x) => x && x.dept !== 'system').slice(0, 8).map((x) => ({ dept: s(x.dept, 20), title: s(x.title, 80), at: s(x.at, 24) })),
        studio: Object.assign({}, STUDIO),
        channels: ['블로그(폭스로그)', '쇼츠', '쇼핑커넥트', '제휴·추천샵', '체험단(레뷰)'],
      },
      sources, errors: uniq(errors), asOf: kstNow().label,
    };
  }

  // system
  const checks = [
    { key: '업무 대시보드', url: base + '/api/company-task?action=ping' },
  ];
  const [alerts, sent, work] = await Promise.all([loadAlerts(errors), loadSentLog(base, errors), loadWork(errors)]);
  mark('개인 알람 상태', alerts, alerts && alerts.updatedAt);
  mark('텔레그램 발송 기록', sent, sent && sent.items[0] && sent.items[0].date);
  mark('업무 대시보드', work, work && work.updatedAt);
  const arts = await soft(artifactList(), '산출물함', errors);
  return {
    data: {
      now: kstNow(),
      alerts,
      telegram: sent ? { today: sent.today, last: sent.items.slice(0, 10) } : null,
      work: work ? { updatedAt: work.updatedAt, events: (work.doc.ev || []).length, todos: (work.doc.td || []).length } : null,
      pending: arts ? arts.filter((x) => x.status === 'pending' || x.canApply).length : 0,
      checkedAt: kstNow().label,
    },
    sources, errors, asOf: kstNow().label,
  };
}

/* 업무 대시보드 요약(오늘·이번 주·지난 것) */
function secretaryDigest(work, today) {
  if (!work) return null;
  const ev = arr(work.doc.ev, 400);
  const td = arr(work.doc.td, 400);
  const weekEnd = ymdAdd(today, 7);
  const dayEvents = ev.filter((e) => {
    const d = s(e.date, 12);
    const end = s(e.end, 12);
    return d === today || (d && end && d <= today && today <= end) || (d && d < today && end && end >= today);
  });
  const weekEvents = ev.filter((e) => {
    const d = s(e.date, 12);
    return d > today && d <= weekEnd;
  }).sort((a, b) => (s(a.date) + s(a.time)).localeCompare(s(b.date) + s(b.time)));
  const openTodo = td.filter((t) => !num(t.done, 0));
  const dueTodo = openTodo.filter((t) => s(t.due, 12) && s(t.due, 12) <= ymdAdd(today, 3));
  const fmtEv = (e) => ({
    id: num(e.id, 0), date: s(e.date, 12), time: s(e.time, 8), title: s(e.title, 100),
    type: s(e.type, 12), part: s(e.part, 10), st: s(e.st, 12), grp: s(e.grp, 20),
  });
  return {
    today: dayEvents.map(fmtEv),
    week: weekEvents.slice(0, 12).map(fmtEv),
    todos: openTodo.slice(0, 12).map((t) => ({ id: num(t.id, 0), t: s(t.t, 120), due: s(t.due, 12), g: num(t.g, 1) })),
    dueSoon: dueTodo.slice(0, 6).map((t) => ({ id: num(t.id, 0), t: s(t.t, 120), due: s(t.due, 12) })),
    counts: { events: ev.length, todos: openTodo.length, dueSoon: dueTodo.length },
  };
}

/* ────────────────────────────── 산출물함 ────────────────────────────── */

async function artifactList() {
  const row = await sbGet(SB.artifacts);
  const items = row && row.data && Array.isArray(row.data.items) ? row.data.items : [];
  return items;
}
async function artifactSave(item) {
  const items = await artifactList();
  const list = items.filter((x) => x && x.id !== item.id);
  list.unshift(item);
  const cut = list.slice(0, 60);
  await sbPut(SB.artifacts, { v: 1, items: cut, updatedAt: new Date().toISOString() });
  return cut;
}
async function artifactSetStatus(id, status) {
  const items = await artifactList();
  let hit = null;
  items.forEach((x) => { if (x && x.id === id) { x.status = status; x.statusAt = new Date().toISOString(); hit = x; } });
  if (!hit) return null;
  await sbPut(SB.artifacts, { v: 1, items, updatedAt: new Date().toISOString() });
  return hit;
}
async function artifactRemove(id) {
  const items = await artifactList();
  const list = items.filter((x) => x && x.id !== id);
  await sbPut(SB.artifacts, { v: 1, items: list, updatedAt: new Date().toISOString() });
  return list;
}

/* ══════════════════════════════════════════════════════════════════════
 * ⏳ 일정 등록 대기(pendingPayload) — 2026-12-04
 *   · 비서팀이 '등록 대기'로 끝난 산출물은 실제 등록에 필요한 값(제목·날짜/반복·시간·메모)을
 *     산출물 객체에 pendingPayload 로 함께 남긴다. 그래야 새로고침 뒤에도 [✅ 지금 대시보드·캘린더에 넣기]가
 *     다시 파싱 없이 바로 동작한다.
 *   · 예전에 저장된 대기 산출물(pendingPayload 없음)은 request 문장에서 같은 값을 되살린다(derived).
 * ══════════════════════════════════════════════════════════════════════ */
const PENDING_ART_KIND = '일정 대기';
const APPLIED_ART_KIND = '일정 등록 완료';
const APPLY_STATUS = 'applied';
const PENDING_REQ_RE = /추가|등록|넣어|잡아|만들어|예약|일정\s*넣|할\s*일\s*(추가|등록)/;

/** dry 미리보기 결과 → 산출물에 저장할 등록 값 */
function pendingPayloadOf(added, task, aiIntent) {
  if (!added || !added.ok || !added.dry) return null;
  const it = added.item || {};
  const isTodo = added.kind === 'todo';
  const dates = arr(added.dates, 16).map(ymdOk).filter(Boolean);
  return {
    v: 1, kind: isTodo ? 'todo' : 'event',
    title: s(added.title || it.title || it.t, 80),
    date: ymdOk(it.date) || dates[0] || '',
    time: hmOk(added.time || it.time),
    time2: hmOk(added.time2 || it.time2),
    memo: s(added.memo || it.memo, 300),
    repeatWeekly: !!added.repeatWeekly,
    weekday: added.repeatWeekly ? num(added.weekday, 0) : null,
    count: num(added.count, dates.length || 1),
    dates: dates,
    request: s(task, 700),
    aiIntent: aiIntent && typeof aiIntent === 'object' ? {
      action: s(aiIntent.action, 20), title: s(aiIntent.title, 80), date: ymdOk(aiIntent.date),
      time: hmOk(aiIntent.time), repeatWeekly: !!aiIntent.repeatWeekly, weekday: aiIntent.weekday == null ? null : num(aiIntent.weekday, 0),
    } : null,
  };
}

/** 예전 대기 산출물 — request 문장에서 등록 값 되살리기(네트워크·쓰기 없음) */
function derivePendingPayload(art) {
  if (!art || s(art.dept, 20) !== 'secretary') return null;
  if (art.appliedAt || art.status === APPLY_STATUS) return null;
  if (s(art.kind, 30) === '준비 노트' || s(art.kind, 30) === APPLIED_ART_KIND) return null;
  const req = s(art.request, 700);
  if (!PENDING_REQ_RE.test(req)) return null;
  const isTodo = /할\s*일|투두|todo/i.test(req);
  const when = parseWhen(req);
  if (!isTodo && !when.date && !when.time) return null;
  const firstLine = String(req).split(/\n/)[0] || req;
  const title = cleanTitle(firstLine) || s(firstLine, 60);
  if (!title || title.length < 2) return null;
  const memo = String(req).split(/\n/).slice(1).join(' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  const tm = firstLine.match(/(\d{1,2}:\d{2})\s*[~\-–]\s*(\d{1,2}:\d{2})/);
  let time2 = '';
  if (tm) {
    const h = Number(tm[2].split(':')[0]);
    time2 = hmOk(String(h).padStart(2, '0') + ':' + tm[2].split(':')[1]);
  }
  const dates = when.repeatWeekly && when.date
    ? Array.from({ length: REPEAT_WEEKS }, (_, i) => ymdAdd(when.date, i * 7))
    : (when.date ? [when.date] : []);
  return {
    v: 1, derived: true, kind: isTodo ? 'todo' : 'event',
    title: s(title, 80), date: when.date || '', time: when.time || '', time2: time2, memo: memo,
    repeatWeekly: !!when.repeatWeekly, weekday: when.repeatWeekly ? when.weekday : null,
    count: dates.length || 1, dates: dates, request: req, aiIntent: null,
  };
}

/** 산출물 + 등록 값(canApply) — 목록 응답은 이 모양으로 내려보낸다 */
function artifactViewOf(a) {
  if (!a || typeof a !== 'object') return a;
  const applied = !!a.appliedAt || a.status === APPLY_STATUS;
  let payload = null;
  if (!applied && a.pendingPayload && typeof a.pendingPayload === 'object' && s(a.pendingPayload.title, 2)) payload = a.pendingPayload;
  if (!applied && !payload) payload = derivePendingPayload(a);
  return Object.assign({}, a, {
    pendingPayload: payload || undefined,
    canApply: !!(payload && !applied),
    appliedAt: a.appliedAt || undefined,
  });
}
async function artifactListWithPending() {
  const items = await artifactList();
  return items.map(artifactViewOf);
}

/** [✅ 지금 대시보드·캘린더에 넣기] — 산출물에 저장된 등록 값으로 실제 쓰기 */
async function applyPendingArtifact(id, bridgeUrl, bridgeKey) {
  const items = await artifactList();
  const art = items.filter((x) => x && x.id === id)[0];
  if (!art) return { ok: false, error: 'not_found', errorDetail: '해당 산출물을 찾지 못했습니다.' };
  if (art.appliedAt || art.status === APPLY_STATUS) {
    return { ok: true, already: true, message: '이미 실제 저장 완료된 건입니다 — 다시 넣지 않았습니다.', artifact: { id: art.id, title: art.title, status: APPLY_STATUS, appliedAt: art.appliedAt || '' } };
  }
  const payload = (art.pendingPayload && typeof art.pendingPayload === 'object' && s(art.pendingPayload.title, 2)) ? art.pendingPayload : derivePendingPayload(art);
  if (!payload) {
    return { ok: false, error: 'no_payload', errorDetail: '이 산출물에는 등록할 일정 값이 없습니다. 비서에게 일정을 다시 지시해 주세요.' };
  }
  const text = s(payload.request, 700) || s(art.request, 700) || s(payload.title, 80);
  const r = await secretaryAdd(text, { payload: payload, intent: art.aiIntent || payload.aiIntent || null });
  if (!r || !r.ok) {
    return { ok: false, error: (r && r.error) || 'insert_failed', errorDetail: (r && r.errorDetail) || '일정을 넣지 못했습니다. 업무 대시보드 형식을 확인하세요.', inserted: r || null };
  }
  let google = null;
  if (!r.dup && r.kind === 'event' && bridgeUrl) google = await bridgeAddEvents(bridgeUrl, r, bridgeKey);
  const nowIso = new Date().toISOString();
  const count = num(r.inserted, 0) || arr(r.items, 16).length || 1;
  const applied = Object.assign({}, art, {
    status: APPLY_STATUS, statusAt: nowIso, appliedAt: nowIso,
    kind: r.kind === 'todo' ? '할 일 등록 완료' : APPLIED_ART_KIND,
    pendingPayload: Object.assign({}, payload, { derived: undefined }),
    applyResult: {
      at: nowIso, dup: !!r.dup, count: count,
      message: s(r.message, 300),
      dates: (arr(r.items, 16).length ? arr(r.items, 16) : [{ date: payload.date }]).map((x) => s(x.date, 12)).filter(Boolean),
      google: google ? { ok: !!google.ok, added: num(google.added, 0), total: num(google.total, 0) } : null,
    },
  });
  const merged = items.map((x) => (x && x.id === id ? applied : x));
  await sbPut(SB.artifacts, { v: 1, items: merged, updatedAt: nowIso });
  const gLine = google
    ? (google.ok ? ' · 📆 구글 캘린더 ' + num(google.added, 0) + '건' : ' · 📆 구글 캘린더 전달 실패(' + s(google.errorDetail || google.error, 80) + ')')
    : (r.dup ? ' · 이미 있던 일정은 건너뜀' : '');
  return {
    ok: true, action: 'apply_pending', applied: true,
    artifact: { id: applied.id, title: applied.title, status: applied.status, appliedAt: nowIso },
    inserted: r, google: google,
    message: (s(r.message, 200) || '일정에 넣었습니다.') + gLine,
  };
}

/* ────────────────────────── 🧠 부서 기억 메모 (영구) ──────────────────────────
 * 대표님이 "앞으로 배송형·얼굴미노출 위주로만 기억해"처럼 말하면 그 부서 메모에 한 줄씩 쌓이고,
 * 부서 패널의 🧠 기억 메모에서 직접 추가·삭제한다. 저장은 family_sync 의 fox_company_rules_v1
 * 한 칸(v:2, memo)에 부서별 배열로 둔다.
 *   · 예전 1문장 고정 지침(v:1 rules)은 첫 읽기에 src:'rule' 메모 1줄로 옮긴다(호환).
 *   · 다음 지시부터 프롬프트에 '- 줄' 목록으로 합쳐 들어가고, AI 의도 라우터 프롬프트에도 함께 준다.
 */
const MEMO_MAX = 12;          // 부서당 기억 메모 최대 줄 수
const MEMO_LEN = 200;         // 한 줄 최대 글자
const MEMO_RULES_MAX = 1400;  // 프롬프트에 넣는 합본 최대 글자

function memoId() { return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }

/** 저장된 문서(data) → 부서별 메모 배열. 예전 rules 1문장은 src:'rule' 로 승격한다. */
function memoDocOf(data) {
  const d = data && typeof data === 'object' ? data : {};
  const memo = {};
  const raw = d.memo && typeof d.memo === 'object' ? d.memo : null;
  if (raw) {
    Object.keys(raw).forEach((k) => {
      if (!DEPTS[k] || !Array.isArray(raw[k])) return;
      const list = raw[k].map((x) => ({
        id: s(x && x.id, 24) || memoId(),
        text: s(x && x.text, MEMO_LEN).trim(),
        at: s(x && x.at, 30),
        src: s(x && x.src, 10) || 'user',
      })).filter((x) => x.text).slice(0, MEMO_MAX);
      if (list.length) memo[k] = list;
    });
  }
  const legacy = d.rules && typeof d.rules === 'object' ? d.rules : {};
  Object.keys(legacy).forEach((k) => {
    if (!DEPTS[k]) return;
    const v = s(legacy[k], MEMO_RULES_MAX).trim();
    if (!v) return;
    if (!memo[k]) memo[k] = [];
    if (memo[k].some((x) => x.src === 'rule')) return;
    v.split('\n').map((x) => x.replace(/^[-•]\s*/, '').trim()).filter(Boolean).slice(0, MEMO_MAX).forEach((line) => {
      if (!memo[k].some((x) => x.text === line)) memo[k].push({ id: memoId(), text: s(line, MEMO_LEN), at: '', src: 'rule' });
    });
  });
  return memo;
}

/** 메모 → 프롬프트용 부서별 문장 */
function memoRulesOf(memo) {
  const out = {};
  Object.keys(memo || {}).forEach((k) => {
    const lines = arr(memo[k], MEMO_MAX).map((x) => '- ' + x.text);
    if (lines.length) out[k] = lines.join('\n').slice(0, MEMO_RULES_MAX);
  });
  return out;
}

async function memoGet() {
  const row = await sbGet(SB.rules);
  return memoDocOf(row && row.data);
}

async function memoPut(memo) {
  const clean = {};
  Object.keys(memo || {}).forEach((k) => {
    if (!DEPTS[k]) return;
    const list = arr(memo[k], MEMO_MAX).map((x) => ({
      id: s(x && x.id, 24) || memoId(),
      text: s(x && x.text, MEMO_LEN).trim().replace(/\s+/g, ' '),
      at: s(x && x.at, 30) || new Date().toISOString(),
      src: s(x && x.src, 10) || 'user',
    })).filter((x) => x.text.length >= 2);
    if (list.length) clean[k] = list;
  });
  /* v:2 로 올려 예전 rules 는 비운다 — 지운 메모가 rules 에서 되살아나지 않게 */
  await sbPut(SB.rules, { v: 2, migrated: 2, memo: clean, rules: {}, updatedAt: new Date().toISOString() });
  CACHE.delete('memorules');
  return clean;
}

/** 한 줄 기억 — 같은 문장은 중복 저장하지 않는다 */
async function memoAdd(dept, text, src) {
  if (!DEPTS[dept]) return null;
  const line = s(String(text || '').replace(/\s+/g, ' ').trim(), MEMO_LEN).replace(/^[-•]\s*/, '');
  if (line.length < 2) return null;
  const memo = await memoGet();
  const list = arr(memo[dept], MEMO_MAX).slice();
  const hit = list.some((x) => x.text === line);
  if (!hit) list.unshift({ id: memoId(), text: line, at: new Date().toISOString(), src: src || 'user' });
  memo[dept] = list.slice(0, MEMO_MAX);
  const saved = await memoPut(memo);
  return { saved: saved[dept] || [], added: !hit };
}

async function memoDel(dept, id) {
  if (!DEPTS[dept]) return null;
  const memo = await memoGet();
  const list = arr(memo[dept], MEMO_MAX).filter((x) => x.id !== s(id, 24));
  if (list.length) memo[dept] = list; else delete memo[dept];
  const saved = await memoPut(memo);
  return saved[dept] || [];
}

/** 프롬프트용 — 부서별 합쳐진 지침 문장(기존 호출부가 그대로 쓴다) */
async function rulesGet() {
  return memoRulesOf(await memoGet());
}

/** 라우터·프롬프트가 같은 메모를 보도록 60초 캐시 */
async function memoRulesCached() {
  return cached('memorules', 60000, async () => {
    try { return memoRulesOf(await memoGet()); } catch (e) { return {}; }
  });
}

/** 예전 1문장 입력(rulesInput) → 같은 자리의 src:'rule' 메모 한 줄로 바꾼다 */
async function rulesSave(patch) {
  const memo = await memoGet();
  Object.keys(patch || {}).forEach((k) => {
    if (!DEPTS[k]) return;
    const v = s(patch[k], MEMO_LEN).trim();
    const list = arr(memo[k], MEMO_MAX).filter((x) => x.src !== 'rule');
    if (v) list.unshift({ id: memoId(), text: v, at: new Date().toISOString(), src: 'rule' });
    if (list.length) memo[k] = list.slice(0, MEMO_MAX); else delete memo[k];
  });
  const saved = await memoPut(memo);
  return memoRulesOf(saved);
}

/** 메모 한 줄을 프롬프트에 넣을 형태로 합친다 */
function memoPromptLine(rules) {
  const t = String(rules || '').trim();
  return t ? t : '';
}

/* ══════════════════════════════════════════════════════════════════
 * 📒 업무 매뉴얼 — 전사 + 부서별 규칙 (2026-12-05)
 *   · 저장: Supabase family_sync · code=fox_company_manuals_v1
 *     (화면은 localStorage 에도 같은 문서를 두고, 서버 저장이 실패하면 로컬로 계속 쓴다)
 *   · 번호: L01, L02 … 생성 순서로 고정한다(하나를 빼도 다시 매기지 않는다 —
 *     결과 카드·프롬프트·화면이 같은 번호를 가리켜야 하기 때문).
 *   · 출처(src): 'retry' = 결과 카드 [🔁 다시]에 적은 사유 · 'manual' = 직접 추가 · 'ai' = AI 제안
 *   · 부서 지시가 오면 [전사 매뉴얼] + [그 부서 매뉴얼]을 '최우선 규칙'으로 프롬프트 맨 앞에 넣는다.
 * ══════════════════════════════════════════════════════════════════ */
const MANUALS_MAX = 40;          // 한 범위(전사·부서 하나)의 최대 규칙 수
const MANUAL_LEN = 300;          // 규칙 한 줄 최대 글자
const MANUAL_PROMPT_MAX = 1600;  // 프롬프트에 넣는 매뉴얼 블록 최대 글자

function manualId() { return 'mn' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
function manualNo(n) { return 'L' + String(Math.max(0, num(n, 0))).padStart(2, '0'); }
function manualSrcOf(v) {
  const t = s(v, 10);
  return t === 'retry' || t === 'ai' || t === 'manual' ? t : 'manual';
}

/** 규칙 배열 정리 — 글자·출처 보정, 빈 규칙 제거 (번호는 manualNumberAll 이 전사·부서 통틀어 매긴다) */
function manualRulesOf(list) {
  const out = [];
  arr(list, MANUALS_MAX + 80).forEach((x) => {
    const text = s(x && x.text, MANUAL_LEN).replace(/\s+/g, ' ').trim();
    if (text.length < 2) return;
    out.push({
      id: s(x && x.id, 24) || manualId(),
      n: Math.max(0, num(x && x.n, 0)),
      text: text,
      src: manualSrcOf(x && x.src),
      at: s(x && x.at, 30),
    });
  });
  return out;
}

/** 번호 매기기 — 전사·부서를 통틀어 L01, L02 … 가 겹치지 않게 한다.
    이미 있는 번호는 그대로 두고(빼기 해도 다시 매기지 않음), 없는 번호만 뒤에 붙인다. */
function manualNumberAll(lists) {
  const arrs = (lists || []).map((l) => arr(l, MANUALS_MAX + 80));
  const all = [].concat(...arrs);
  let maxN = 0;
  const used = {};
  all.forEach((x) => {
    if (x.n > 0 && !used[x.n]) { used[x.n] = 1; if (x.n > maxN) maxN = x.n; }
    else x.n = 0;
  });
  arrs.forEach((l) => l.forEach((x) => { if (!x.n) { maxN += 1; x.n = maxN; } }));
  return { lists: arrs, maxN: maxN };
}

/** 저장 문서 → 정규 문서 { v, seq, company:[], depts:{부서:[]} } */
function manualsDocOf(data) {
  const d = data && typeof data === 'object' ? data : {};
  const company = manualRulesOf(d.company || d.global);
  const keys = (d.depts && typeof d.depts === 'object' ? Object.keys(d.depts) : []).filter((k) => DEPTS[k]);
  const deptLists = keys.map((k) => manualRulesOf(d.depts[k]));
  const numbered = manualNumberAll([company].concat(deptLists));
  const doc = { v: 1, seq: Math.max(num(d.seq, 0), numbered.maxN), updatedAt: s(d.updatedAt, 30), company: numbered.lists[0], depts: {} };
  keys.forEach((k, i) => { if (numbered.lists[i + 1].length) doc.depts[k] = numbered.lists[i + 1]; });
  return doc;
}

function manualCountsOf(doc) {
  const d = manualsDocOf(doc || {});
  const depts = {};
  DEPT_KEYS.forEach((k) => { depts[k] = arr(d.depts[k], MANUALS_MAX).length; });
  const deptTotal = Object.keys(depts).reduce((a, k) => a + depts[k], 0);
  return { company: d.company.length, depts: depts, deptTotal: deptTotal, total: d.company.length + deptTotal, seq: d.seq };
}

/** 이 부서에 실제로 적용되는 순서 — 전사 먼저, 그다음 부서 (프롬프트·화면이 같은 순서) */
function manualsForDept(doc, deptKey) {
  const out = [];
  arr((doc || {}).company, MANUALS_MAX).forEach((x) => out.push(Object.assign({}, x, { scope: 'company' })));
  arr(((doc || {}).depts || {})[deptKey], MANUALS_MAX).forEach((x) => out.push(Object.assign({}, x, { scope: 'dept' })));
  return out;
}

/** 매뉴얼 목록 → 프롬프트 맨 앞에 넣는 '최우선 규칙' 블록 (없으면 '') */
function manualPromptBlock(list) {
  const rows = arr(list, 120).filter((x) => x && x.text);
  if (!rows.length) return '';
  const body = rows.map((x) => manualNo(x.n) + ' [' + (x.scope === 'dept' ? '부서' : '전사') +
    (x.src === 'retry' ? '·다시 이유' : x.src === 'ai' ? '·AI 제안' : '·직접 추가') + '] ' + x.text).join('\n');
  return ('[📒 업무 매뉴얼 — 최우선 규칙]\n' +
    '아래는 대표가 직접 정한 규칙이다. 형식·구성·제외 기준은 어떤 지시보다 이 규칙이 먼저다. ' +
    '어기면 결과는 [🔁 다시]로 반려된다.\n' + body).slice(0, MANUAL_PROMPT_MAX);
}

/** 요청 body.manuals(화면 최신본) → 이번 실행 목록. 없으면 저장본에서 전사+부서를 고른다 */
function manualsOfRequest(b, doc, deptKey) {
  const m = b && b.manuals && typeof b.manuals === 'object' ? b.manuals : null;
  if (m) {
    const srcCompany = Array.isArray(m.company) ? m.company : (Array.isArray(m) ? m : []);
    const srcDept = Array.isArray(m.dept) ? m.dept : ((m.depts && Array.isArray(m.depts[deptKey])) ? m.depts[deptKey] : []);
    const numbered = manualNumberAll([manualRulesOf(srcCompany), manualRulesOf(srcDept)]);
    const company = numbered.lists[0];
    const dept = numbered.lists[1];
    const list = [];
    company.forEach((x) => list.push(Object.assign({}, x, { scope: 'company' })));
    dept.forEach((x) => list.push(Object.assign({}, x, { scope: 'dept' })));
    return { list: list, source: 'body' };
  }
  return { list: manualsForDept(doc || manualsDocOf(null), deptKey), source: 'store' };
}

async function manualsGet() {
  const row = await sbGet(SB.manuals);
  return manualsDocOf(row && row.data);
}

async function manualsPut(doc) {
  const clean = manualsDocOf(doc);
  if (!clean.updatedAt) clean.updatedAt = new Date().toISOString();
  await sbPut(SB.manuals, clean);
  CACHE.delete('manuals');
  return clean;
}

/** 한 규칙 추가 — scope 'company' 또는 부서 key. 저장된 문서와 추가된 규칙을 돌려준다 */
async function manualsAdd(scope, deptKey, text, src) {
  const t = s(String(text || '').replace(/\s+/g, ' ').trim(), MANUAL_LEN);
  if (t.length < 2) return null;
  const doc = await manualsGet();
  const item = { id: manualId(), n: num(doc.seq, 0) + 1, text: t, src: manualSrcOf(src), at: new Date().toISOString() };
  if (scope === 'company') {
    doc.company = arr(doc.company, MANUALS_MAX).concat([item]).slice(-MANUALS_MAX);
  } else if (DEPTS[deptKey]) {
    doc.depts[deptKey] = arr(doc.depts[deptKey], MANUALS_MAX).concat([item]).slice(-MANUALS_MAX);
  } else return null;
  doc.seq = item.n;
  const saved = await manualsPut(doc);
  return { doc: saved, item: item };
}

/* ────────────────────────────── Gemini ────────────────────────────── */

const GEMINI_ROOT = 'https://generativelanguage.googleapis.com/v1beta/models/';
function models() {
  const p = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
  /* 3.8-flash 가 503(수요 폭주)일 때를 대비해 빠른 lite 로 내려가고,
     2026-12-03 503·429 동시 발생 사고 뒤로는 2.5 계열까지 마지막 안전망으로 둔다.
     같은 날 실측: 3.8/3.7/3-flash-preview 429 · 3.5-flash 503 · **3.6-flash 200 정상**
       → 3.6 을 lite 앞에 둔다(정상 모델이 먼저 답해야 글 품질이 산다). */
  return uniq([p, 'gemini-3.6-flash', 'gemini-flash-lite-latest', 'gemini-3.7-flash', 'gemini-3.5-flash', 'gemini-3-flash-preview', 'gemini-3.1-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite']);
}
async function geminiJson(prompt, deadlineMs) {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) return { ok: false, reason: 'missing_gemini_key', text: '' };
  const total = deadlineMs || 34000;
  const deadline = Date.now() + total;
  const list = models();
  let lastErr = '';
  /* 1패스: 위에서부터. 3.8-flash 가 503 이면 곧바로 lite 로 내려간다.
     2패스: 시간이 남아 있으면 한 번 더(수요 폭주는 몇 초 만에 풀리기도 한다). */
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < list.length; i++) {
      const model = list[i];
      const remain = deadline - Date.now();
      if (remain < 5000) break;
      const isLite = model.indexOf('lite') >= 0;
      /* lite 는 마지막 주자다 — 남은 시간을 거의 다 준다. 무거운 모델은 다음 후보 몫을 남겨 둔다. */
      const share = isLite ? remain - 2000 : Math.floor(remain / Math.max(1, list.length - i)) + 5000;
      const budget = Math.max(7000, Math.min(isLite ? 32000 : 26000, share));
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), budget);
      try {
        const body = {
          systemInstruction: { parts: [{ text: prompt.system }] },
          contents: [{ role: 'user', parts: [{ text: prompt.user }] }],
          generationConfig: {
            temperature: prompt.temperature == null ? 0.3 : prompt.temperature,
            maxOutputTokens: prompt.maxTokens || 2600,
            responseMimeType: 'application/json',
            responseSchema: prompt.schema,
          },
        };
        if (!isLite && model.indexOf('thinking') < 0) body.generationConfig.thinkingConfig = { thinkingBudget: 0 };
        const r = await fetch(GEMINI_ROOT + model + ':generateContent?key=' + encodeURIComponent(key), {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body), signal: ctrl.signal,
        });
        if (!r.ok) {
          lastErr = model + ' HTTP ' + r.status + ' ' + String(await r.text()).slice(0, 140);
          continue;
        }
        const j = await r.json();
        const txt = (((j.candidates || [])[0] || {}).content || {}).parts || [];
        const text = txt.map((p) => p.text || '').join('');
        if (!text) { lastErr = model + ' empty'; continue; }
        return { ok: true, text, model };
      } catch (e) {
        lastErr = model + ' ' + String((e && e.message) || e).slice(0, 120);
      } finally {
        clearTimeout(timer);
      }
    }
  }
  return { ok: false, reason: 'gemini_failed', text: '', detail: lastErr };
}

function extractJson(text) {
  if (!text) return null;
  let t = String(text).trim();
  t = t.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(t); } catch (e) {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (e) {} }
  return null;
}

const REPORT_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    headline: { type: 'string' },
    summary: { type: 'array', items: { type: 'string' } },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: { heading: { type: 'string' }, bullets: { type: 'array', items: { type: 'string' } } },
        required: ['heading', 'bullets'],
      },
    },
    deliverable: {
      type: 'object',
      properties: { kind: { type: 'string' }, title: { type: 'string' }, text: { type: 'string' } },
      required: ['kind', 'text'],
    },
    actions: { type: 'array', items: { type: 'string' } },
    cautions: { type: 'array', items: { type: 'string' } },
  },
  required: ['title', 'headline', 'summary', 'sections', 'actions'],
};

function buildPrompt(dept, task, facts, rules) {
  const secList = dept.sections.map((x, i) => '  ' + (i + 1) + ') ' + x).join('\n');
  const ruleLine = rules && rules.trim()
    ? '\n[대표님 고정 지침 — 이 부서가 항상 지켜야 하는 규칙]\n' + rules.trim() + '\n위 지침은 형식·문체·구성에 항상 우선 적용한다(단, 수치·사실은 실측 자료만).'
    : '';
  return {
    system:
      '너는 폭스 컴퍼니(FOX Company) 24시간 AI 오피스의 ' + dept.name + ' 담당 ' + dept.staff + '다. ' +
      '회사 대표는 이태수 님이고, 취미가 아니라 실무에 바로 쓰는 결과물을 만든다.\n' +
      '규칙:\n' +
      '1) [실측 자료]는 대표님의 자동화가 방금 조회한 실제 값이다. 수치·종목명·상품명·공시명·날짜·URL 은 자료에 있는 것만 쓴다. 자료에 없는 숫자를 만들지 않는다.\n' +
      '2) 자료가 비었거나 오래됐으면 그 사실을 먼저 적고 추측으로 채우지 않는다. "자료 없음"이라고 쓴다.\n' +
      '3) 투자 권유·매수/매도 단정은 하지 않는다. 근거와 확인할 것만 적는다.\n' +
      '4) 결론 먼저, 짧은 문장. 과장·미사여구 금지.\n' +
      '5) 한국어. 숫자는 자료의 표기(억·조·%·원)를 그대로 살린다.\n' +
      '6) deliverable.text 는 복사해 바로 쓸 수 있는 완성물. 인사말·자기소개 금지, 첫 줄이 결론.\n' +
      '7) 유료 논문·로그인 필요 페이지·API 미응답으로 일부만 확인했으면 추측으로 채우지 말고 cautions 에 "🔒 접근 제한 (공개 초록/일부만 확인)"과 "✅ 확인 범위: …"를 적는다. 확인한 출처와 누락된 부분을 구분해 쓴다.' +
      ruleLine,
    user:
      '[배정 업무]\n' + task +
      '\n\n[부서] ' + dept.name + ' (' + dept.staff + ')\n[기준 시각] ' + kstNow().label + ' KST\n' +
      '[실측 자료 JSON]\n' + JSON.stringify(facts).slice(0, 26000) +
      '\n\n위 자료만으로 결과물을 만들어라.\n' +
      '· sections 는 아래 소제목을 순서대로:\n' + secList + '\n' +
      '· 각 소제목에 불릿 2~5개. 근거가 없으면 "자료 없음".\n' +
      '· deliverable.kind 는 "' + dept.deliverable + '" 계열.\n' +
      '· actions 는 대표님이 오늘 직접 할 수 있는 구체적 행동.',
    temperature: 0.3,
    maxTokens: 2600,
    schema: REPORT_SCHEMA,
  };
}

function normReport(parsed, dept) {
  const d = parsed && typeof parsed === 'object' ? parsed : {};
  const _r = normReport0(d, dept);
  return ensureDeliverable(_r, dept);
}
function normReport0(d, dept) {
  const sections = arr(d.sections, 6).map((x) => ({
    heading: s(x && x.heading, 80),
    bullets: arr(x && x.bullets, 8).map((b) => s(b, 300)).filter(Boolean).slice(0, 6),
  })).filter((x) => x.heading && x.bullets.length);
  const dv = d.deliverable && typeof d.deliverable === 'object' ? d.deliverable : null;
  const synth = sections.map((x) => '■ ' + x.heading + '\n' + x.bullets.map((b) => '· ' + b).join('\n')).join('\n\n');
  return {
    title: s(d.title, 120) || dept.name + ' 보고서',
    headline: s(d.headline, 300),
    summary: arr(d.summary, 4).map((x) => s(x, 240)).filter(Boolean).slice(0, 3),
    sections,
    deliverable: dv
      ? { kind: s(dv.kind, 40) || dept.deliverable, title: s(dv.title, 120), text: s(dv.text, 6000) || synth }
      : (sections.length ? { kind: dept.deliverable, title: s(d.title, 120), text: synth.slice(0, 6000) } : null),
    actions: arr(d.actions, 5).map((x) => s(x, 220)).filter(Boolean).slice(0, 4),
    cautions: arr(d.cautions, 5).map((x) => s(x, 240)).filter(Boolean).slice(0, 4),
  };
}
/** deliverable 이 비어 있으면 섹션으로 채운다 — 카드의 '복사'가 빈손이 되지 않게 */
function ensureDeliverable(report, dept) {
  if (!report) return report;
  const dv = report.deliverable;
  const synth = (report.sections || []).map((x) => '■ ' + x.heading + '\n' + (x.bullets || []).map((b) => '· ' + b).join('\n')).join('\n\n');
  if (!dv) {
    if (synth) report.deliverable = { kind: dept.deliverable, title: report.title, text: (report.headline ? report.headline + '\n\n' : '') + synth };
  } else if (String(dv.text || '').length < 280 && synth) {
    dv.text = (report.headline ? report.headline + '\n\n' : '') + synth;
    dv.synth = true;
  }
  return report;
}
function numberAudit(report, facts) {
  const hay = String(facts || '').replace(/,/g, '');
  const text = String(report || '');
  const re = /(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(%|p\b|억|조|원|건|명|배|만|천|일)?/g;
  const seen = {};
  const unsupported = [];
  let total = 0, m;
  while ((m = re.exec(text))) {
    const raw = m[1], unit = m[2] || '';
    const digits = raw.replace(/,/g, '');
    if (!unit && !/,/.test(raw)) continue;
    if (!unit && digits.length < 4) continue;
    if (/^(19|20)\d{2}$/.test(digits)) continue;
    if (seen[raw + unit]) continue;
    seen[raw + unit] = 1;
    total++;
    if (hay.indexOf(digits) < 0 && unsupported.length < 8) unsupported.push(raw + unit);
  }
  return { total, supported: total - unsupported.length, unsupported };
}

/* ────────────────────────────── 비서: 자연어 일정/할 일 ────────────────────────────── */

/* ────────────────────────── 🧠 "앞으로 ~ 기억해" 감지 ──────────────────────────
 * "앞으로 배송형·얼굴미노출 위주로만 기억해"      → line:"배송형·얼굴미노출 위주로만" (지시 없음)
 * "앞으로 배송형 위주로만 기억해 두고 5개 찾아줘" → 메모 저장 + 남은 일("5개 찾아줘")은 그대로 실행
 * 규칙이 아닌 잡담에 '기억'이 들어가는 경우(예: "기억나?")는 선행어(앞으로·이제부터·당분간·항상)를
 * 요구해 걸러낸다.
 */
const MEMO_VERB = /(기억\s*해\s*줘|기억\s*해\s*둬|기억\s*해|기억해줘|기억해둬|명심\s*해|잊지\s*마|잊어버리지\s*마|외워|메모\s*해)/;
const MEMO_LEAD = /(앞으로는|앞으론|앞으로|이제부터는|이제부턴|이제부터|당분간은|당분간|계속해서|계속|항상|늘)\s*/;
const MEMO_TASK_VERB = /(찾아|찾|뽑아|뽑|골라|정리|작성|써줘|써\s|검색|알려|보고|확인|비교|분석|만들어|짜줘|잡아|넣어|등록|돌려|처리)/;

function memoryInstruction(text) {
  const t = String(text || '').trim();
  if (t.length < 4) return null;
  const verb = t.match(MEMO_VERB);
  if (!verb) return null;
  const lead = t.match(MEMO_LEAD);
  if (!lead) return null;
  let line = '';
  if (lead.index <= verb.index) {
    line = t.slice(lead.index + lead[0].length, verb.index).trim();
  } else {
    line = t.slice(0, verb.index).trim();
  }
  line = line.replace(/^[\s,·ㆍ\-–—]+|[\s,·ㆍ\-–—]+$/g, '').replace(/\s+/g, ' ');
  if (line.length < 2) return null;
  /* 메모 문장을 빼고 실제 일이 남았는지 */
  const clauseRe = new RegExp('[^.。\n!?]*?' + MEMO_LEAD.source + '[^.。\n!?]*?' + MEMO_VERB.source + '\\s*(?:해\\s*두고|해\\s*둬|두고|둬|두|줘|한\\s*(?:뒤|다음)|하고(?:서)?)?[.,。]?');
  let rest = t.replace(clauseRe, ' ').replace(/\s+/g, ' ').trim();
  if (!MEMO_TASK_VERB.test(rest) || rest.replace(/[\s,.·]/g, '').length < 3) rest = '';
  return { line: s(line, MEMO_LEN), rest: rest.slice(0, 700) };
}

/* ────────────────────────────── 🧠 자연어 의도 라우터 (하이브리드) ──────────────────────────────
 * 버튼·고정 루틴·단순 조회는 기존 규칙(정규식)으로 즉시 처리한다(빠른 응답 유지).
 * 사용자가 직접 타이핑한 자연어만 가벼운 Gemini 1회로 구조화해 조건을 정확히 잡고,
 * Gemini 가 죽었거나 JSON 이 깨졌을 때만 규칙 파서로 폴백한다(2026-12-04).
 */
const AI_INTENT_DEPTS = ['secretary', 'research', 'content', 'review'];
const AI_INTENT_SCHEMAS = {
  secretary: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['add_event', 'add_todo', 'briefing'] },
      title: { type: 'string' },
      date: { type: 'string' },
      time: { type: 'string' },
      time2: { type: 'string' },
      memo: { type: 'string' },
      repeatWeekly: { type: 'boolean' },
      weekday: { type: 'integer' },
    },
    required: ['action'],
  },
  research: {
    type: 'object',
    properties: {
      intent: { type: 'string', enum: ['product_blog', 'topic_blog', 'news', 'books', 'draft'] },
      itemCount: { type: 'integer' },
      blogCount: { type: 'integer' },
      keyword: { type: 'string' },
      includeReport: { type: 'boolean' },
    },
    required: ['intent'],
  },
  review: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['배송형', '방문형', '전체'] },
      count: { type: 'integer' },
      keywords: { type: 'array', items: { type: 'string' } },
      excludeKeywords: { type: 'array', items: { type: 'string' } },
      noFaceExposure: { type: 'boolean' },
    },
    required: ['type', 'count'],
  },
};
AI_INTENT_SCHEMAS.content = AI_INTENT_SCHEMAS.research;

const AI_INTENT_RULES = {
  secretary:
    '· 일정 추가("넣어줘·잡아줘·등록·추가")면 action=add_event, 할 일이면 add_todo, 질문·조회면 briefing.\n' +
    '· "매주 목요일"처럼 반복이면 repeatWeekly=true, weekday=4(일0 월1 화2 수3 목4 금5 토6), date 는 가장 가까운 그 요일 YYYY-MM-DD.\n' +
    '· "목욜·월욜·금욜"은 목요일·월요일·금요일. 시간은 24시간 HH:MM. 회의·업무에서 오전/오후 없이 1~7시면 오후(+12)로 읽는다.\n' +
    '· "14:00~16:00"처럼 끝 시간이 있으면 time=14:00, time2=16:00. 회의 내용·둘째 줄은 memo 에 넣는다.\n' +
    '· title 은 회의·일정 이름만("주간회의") — 날짜·시간·"넣어줘" 같은 지시어는 넣지 않는다.\n',
  research:
    '· 상품/제품 1개를 고르고 그 블로그를 보는 지시면 intent=product_blog (itemCount=1, blogCount=블로그 수).\n' +
    '· "경제·재테크 주제 좀 찾아줘"처럼 소재·주제 N개(+각 블로그 M개)면 intent=topic_blog (itemCount=N, blogCount=M, 없으면 3).\n' +
    /* 📚 2026-12-04 — "주식 관련 서적 인기순으로 5개"를 '주식 소재 5개 × 블로그 3개'로 오분류해 옛 결과가 섞였다 */
    '· 서적·책·도서·베스트셀러·추천서·신간을 찾는 지시는 intent=books (itemCount=권수, 없으면 5). "주식·투자" 같은 분야어가 함께 있어도 topic_blog 가 아니다.\n' +
    '   예) "주식 관련 서적 인기순으로 5개 골라줘" → books, itemCount=5, keyword="주식".\n' +
    '· 기사·뉴스 N건이면 intent=news (itemCount=N). 글·원고를 쓰라는 지시면 intent=draft.\n' +
    '· keyword 는 검색어만 남긴다(지시어·개수·"인기순" 제외).\n',
  review:
    '· 캠페인 유형: "배송형"·"택배"면 배송형, "방문형"이면 방문형, 조건이 없으면 전체.\n' +
    '· count 는 요청 개수(1~15). "8개만"이면 8. 개수를 말하지 않았으면 5.\n' +
    '· 찾는 대상이 특정 상품·주제면("한우", "소고기", "선물세트", "커피", "유아", "캠핑", "다이어트") keywords 에 그 말만 넣는다(1~4개).\n' +
    '· "체험단·리뷰·배송형·방문형·구매평·찾아줘·골라줘·추천·리스트·조건·개수·얼굴·자부담·가족·동탄" 같은 공통 제어어·조건어는 keywords 에 넣지 않는다. 특정 대상이 없으면 [] 이다.\n' +
    '· "얼굴 안 나오는·얼굴 노출 없이"면 noFaceExposure=true.\n' +
    '· 피하고 싶은 말("아이폰 빼고")은 excludeKeywords 에 넣는다. keywords 와 excludeKeywords 에 같은 말을 넣지 않는다.\n',
};
AI_INTENT_RULES.content = AI_INTENT_RULES.research;

function normalizeAIIntent(deptKey, d) {
  const x = d && typeof d === 'object' ? d : {};
  const clamp = (v, dflt, lo, hi) => Math.max(lo, Math.min(hi, Number(v) || dflt));
  if (deptKey === 'secretary') {
    const action = ['add_event', 'add_todo', 'briefing'].indexOf(s(x.action, 20)) >= 0 ? s(x.action, 20) : 'briefing';
    let time = '';
    const tm = s(x.time, 5).match(/^(\d{1,2}):(\d{2})$/);
    if (tm) time = String(Math.min(23, Number(tm[1]))).padStart(2, '0') + ':' + String(Math.min(59, Number(tm[2]))).padStart(2, '0');
    const wd = Number(x.weekday);
    let time2 = '';
    const tm2 = s(x.time2, 5).match(/^(\d{1,2}):(\d{2})$/);
    if (tm2) time2 = String(Math.min(23, Number(tm2[1]))).padStart(2, '0') + ':' + String(Math.min(59, Number(tm2[2]))).padStart(2, '0');
    return {
      action: action,
      title: s(x.title, 80),
      date: /^\d{4}-\d{2}-\d{2}$/.test(s(x.date, 10)) ? s(x.date, 10) : '',
      time: time,
      time2: time2,
      memo: s(x.memo, 300),
      repeatWeekly: x.repeatWeekly === true,
      weekday: Number.isInteger(wd) && wd >= 0 && wd <= 6 ? wd : null,
    };
  }
  if (deptKey === 'review') {
    const type = ['배송형', '방문형', '전체'].indexOf(s(x.type, 6)) >= 0 ? s(x.type, 6) : '전체';
    return {
      type: type,
      count: clamp(x.count, 5, 1, 15),
      keywords: arr(x.keywords, 4).map((y) => s(y, 20).trim()).filter(Boolean),
      excludeKeywords: arr(x.excludeKeywords, 6).map((y) => s(y, 20)).filter(Boolean),
      noFaceExposure: x.noFaceExposure === true,
    };
  }
  const intent = ['product_blog', 'topic_blog', 'news', 'books', 'draft'].indexOf(s(x.intent, 20)) >= 0 ? s(x.intent, 20) : 'draft';
  return {
    intent: intent,
    itemCount: clamp(x.itemCount, 3, 1, 6),
    blogCount: clamp(x.blogCount, 3, 1, 8),
    keyword: s(x.keyword, 40),
    includeReport: x.includeReport !== false,
  };
}

/** 자연어 지시 → 구조화 의도. 실패하면 { ok:false } 로 돌려주고 호출부가 규칙 파서로 폴백한다.
 *  opts.stub 은 테스트용 주입(geminiJson 대신), opts.off 는 호출 자체를 끈다. */
async function extractIntentWithAI(deptKey, task, opts) {
  const key = String(deptKey || '');
  const text = String(task || '').slice(0, 300);
  if (!text || AI_INTENT_DEPTS.indexOf(key) < 0) return { ok: false, reason: 'not_applicable' };
  const o = opts || {};
  if (o.off === true) return { ok: false, reason: 'off' };
  /* 🧠 부서 기억 메모 — 지시에 조건이 없어도 대표님이 남긴 규칙을 기본값으로 읽는다(2026-12-05) */
  const memoAll = await memoRulesCached();
  const memoHere = s(memoAll[key], MEMO_RULES_MAX);
  const ck = 'aiintent:' + key + ':' + text + '|' + memoHere.length + ':' + (memoHere ? memoHere.slice(0, 12) : '');
  if (o.fresh) CACHE.delete(ck);
  const hit = CACHE.get(ck);
  if (hit && Date.now() - hit.at < 180000) return hit.val;
  const now = kstNow();
  let out;
  if (o.stub) out = o.stub;
  else {
    out = await geminiJson({
      system:
        '너는 폭스 컴퍼니의 의도 분류기다. 대표님의 자연어 지시를 아래 JSON 하나로만 바꾼다. ' +
        '설명·인사·코드블록 없이 JSON 만 출력한다. 지시에 없는 값을 만들지 않는다.\n' +
        '[오늘] ' + now.date + ' ' + now.wd + '요일 ' + now.hh + ':' + now.mi + ' KST\n' +
        AI_INTENT_RULES[key] +
        '\n[부서 기억 메모 — 대표님이 남긴 규칙. 지시가 비우면 이 규칙을 기본값으로 쓰고, 어기는 값을 만들지 않는다]\n' +
        (memoHere || '(없음)') + '\n',
      user:
        '[부서] ' + key + '\n[지시] ' + text +
        (o.prev ? '\n\n[직전 산출물 맥락]\n' + contextToPrompt(o.prev) + '\n(위 맥락의 번호·제목을 가리키는 말이면 그 의미로 해석한다. 단, 없는 값을 만들지 않는다.)' : ''),
      temperature: 0.1, maxTokens: 400, schema: AI_INTENT_SCHEMAS[key],
    }, o.deadlineMs || 12000);
  }
  const parsed = out && out.ok ? extractJson(out.text) : null;
  if (!parsed) {
    /* 실패는 캐시하지 않는다 — 다음 시도(확인 버튼)가 곧바로 다시 걸 수 있게 */
    return { ok: false, reason: (out && out.reason) || 'bad_json', detail: (out && out.detail) || '' };
  }
  const res = { ok: true, dept: key, intent: normalizeAIIntent(key, parsed), model: (out && out.model) || 'stub', at: kstNow().label, hadPrev: !!(o && o.prev) };
  CACHE.set(ck, { at: Date.now(), val: res });
  if (CACHE.size > 80) CACHE.delete(CACHE.keys().next().value);
  return res;
}

/* 🔁 부서 직전 산출물 — '방금 찾은 것 중 2번만 다시 파줘' 같은 후속 지시가 끊기지 않게
   마지막 승인/작성 산출물의 요약(제목·헤드라인·본문 앞부분)을 돌려준다 */
async function lastArtifactContext(deptKey) {
  const items = await soft(artifactList(), '산출물함', []);
  const hit = arr(items, 200).filter((x) => x && x.dept === deptKey)
    .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))[0];
  if (!hit) return null;
  const rep = hit.report && typeof hit.report === 'object' ? hit.report : null;
  const topics = arr(hit.topics, 6).map((x) => x.n + '. ' + s(x.title, 80)).filter(Boolean);
  const ctx = {
    id: s(hit.id, 40), at: s(hit.at, 30), title: s(hit.title, 120), headline: s(hit.headline, 160),
    text: s(hit.text, 1600), request: s(hit.request, 200),
    topics: topics,
    numbered: (function () {
      const out = [];
      const re = /(\d{1,2})[.)]\s+(.{2,90})/g;
      let mm;
      const src = s(hit.text, 3000);
      while ((mm = re.exec(src))) { if (out.length < 6) out.push(mm[1] + '. ' + mm[2].replace(/\s+/g, ' ')); }
      return out;
    })(),
  };
  if (rep && rep.deliverable && s(rep.deliverable.text, 1600).length > s(ctx.text, 1600).length) ctx.text = s(rep.deliverable.text, 1600);
  return ctx;
}

function contextToPrompt(ctx) {
  if (!ctx) return '';
  const lines = ['[직전 산출물 — ' + (ctx.at || '').slice(0, 16).replace('T', ' ') + ' 에 만든 것] ' + (ctx.title || '')];
  if (ctx.headline) lines.push('요약: ' + ctx.headline);
  if (ctx.numbered && ctx.numbered.length) lines.push('번호 목록:\n' + ctx.numbered.join('\n'));
  else if (ctx.topics && ctx.topics.length) lines.push('번호 목록:\n' + ctx.topics.join('\n'));
  if (ctx.request) lines.push('직전 지시: ' + ctx.request);
  lines.push('본문 앞부분:\n' + String(ctx.text || '').slice(0, 900));
  return lines.join('\n');
}

/** 호출부용 — 실패는 null 로 눌러 규칙 파서가 그대로 돌게 한다. b.natural === false 는 버튼·루틴.
 *  🔁 부서 직전 산출물을 AI 분류기 컨텍스트로 같이 준다(후속 지시가 '2번' 같은 말만으로도 해석되게). */
async function aiIntentFor(deptKey, task, b) {
  /* 🛠️ 도구 라우터가 고른 의도(파라미터)가 있으면 그대로 쓴다 — 같은 지시를 두 번 해석하지 않는다 */
  if (b && b.intentOverride && typeof b.intentOverride === 'object') return b.intentOverride;
  if (b && b.natural === false) return null;
  let prev = null;
  if (AI_INTENT_DEPTS.indexOf(deptKey) >= 0) prev = await lastArtifactContext(deptKey);
  const r = await soft(extractIntentWithAI(deptKey, task, { prev }), 'AI 의도', []);
  return r && r.ok ? r.intent : null;
}

/* ────────────────────────────── 비서: 자연어 일정/할 일 ────────────────────────────── */

const WEEK_KO = { 일: 0, 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6 };
const WEEKDAY_KO = ['일', '월', '화', '수', '목', '금', '토'];
const REPEAT_WEEKS = 8;   // '매주 ○요일'은 향후 8주(8건)를 한꺼번에 넣는다

/** '목요일'·'다음 주 월요일'·'목욜'에서 요일을 읽는다 */
function weekdayOfText(t0) {
  const t = String(t0 || '');
  let m = t.match(/(다음\s*주|이번\s*주)?\s*(월|화|수|목|금|토|일)요일/);
  if (m) return { weekday: WEEK_KO[m[2]], nextWeek: /다음\s*주/.test(m[1] || '') };
  m = t.match(/(월|화|수|목|금|토|일)욜/);
  if (m) return { weekday: WEEK_KO[m[1]], nextWeek: false };
  return null;
}

function parseWhen(text) {
  const now = kstNow();
  const today = now.date;
  const t = String(text || '');
  const wd = weekdayOfText(t);
  /* 🔁 '매주 ○요일' — 반복 여부와 요일을 함께 돌려준다(2026-12-04) */
  const repeatWeekly = /매\s*주/.test(t) && !!wd;
  const cur = new Date(Date.UTC(Number(now.y), Number(now.mo) - 1, Number(now.d))).getUTCDay();
  let date = '';
  let m = t.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) date = m[1] + '-' + m[2] + '-' + m[3];
  if (!date) {
    m = t.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
    if (m) date = now.y + '-' + String(m[1]).padStart(2, '0') + '-' + String(m[2]).padStart(2, '0');
  }
  if (!date) {
    m = t.match(/(\d{1,2})\s*일/);
    if (m) {
      const d = Number(m[1]);
      let cand = now.y + '-' + now.mo + '-' + String(d).padStart(2, '0');
      if (cand < today) {
        const nextMonth = new Date(Date.UTC(Number(now.y), Number(now.mo), 1));
        cand = nextMonth.getUTCFullYear() + '-' + String(nextMonth.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
      }
      date = cand;
    }
  }
  if (!date) {
    if (/모레/.test(t)) date = ymdAdd(today, 2);
    else if (/내일/.test(t)) date = ymdAdd(today, 1);
    else if (/오늘/.test(t)) date = today;
  }
  if (!date && wd) {
    let diff = (wd.weekday - cur + 7) % 7;
    if (wd.nextWeek) diff += 7;
    /* 반복은 '돌아오는 그 요일'부터 — 오늘과 같은 요일이면 오늘부터 시작한다(시간이 지났으면 아래에서 다음 주로) */
    if (diff === 0 && !/오늘/.test(t) && !repeatWeekly) diff = 7;
    date = ymdAdd(today, diff);
  }
  let time = '';
  m = t.match(/(오전|오후|아침|저녁|밤)?\s*(\d{1,2})\s*(?::|시)\s*(\d{1,2})?\s*분?/);
  if (m) {
    let h = Number(m[2]);
    const mi = m[3] ? Number(m[3]) : 0;
    if (/(오후|저녁|밤)/.test(m[1] || '') && h < 12) h += 12;
    time = String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0');
  }
  /* 매주 반복인데 오늘이 그 요일이고 시간이 이미 지났으면 다음 주부터 */
  if (repeatWeekly && date === today && time) {
    const hm = String(now.hh).padStart(2, '0') + ':' + String(now.mi).padStart(2, '0');
    if (time <= hm) date = ymdAdd(today, 7);
  }
  return { date, time, repeatWeekly, weekday: wd ? wd.weekday : null, confident: !!(date || time) };
}

function cleanTitle(text) {
  let t = String(text || '');
  t = t.replace(/(\d{4}-\d{2}-\d{2})|(\d{1,2}\s*월\s*\d{1,2}\s*일)|(\d{1,2}\s*일)|(오늘|내일|모레|이번\s*주|다음\s*주)|(매\s*주)|((월|화|수|목|금|토|일)요일)|((월|화|수|목|금|토|일)욜)|((오전|오후|아침|저녁|밤)?\s*\d{1,2}\s*(?::|시)\s*\d{0,2}\s*분?)/g, ' ');
  t = t.replace(/(추가해|추가|등록해|등록|넣어줘|넣어|잡아줘|잡아|만들어줘|만들어|일정|할\s*일|스케줄|에|로|에다|좀|해줘|해| please)/gi, ' ');
  t = t.replace(/\s+/g, ' ').replace(/^[\s:：·\-–—,~]+/, '').replace(/[\s:：·\-–—,~]+$/, '').trim();
  return t.slice(0, 80);
}

function newWorkEvent(id, title, date, time, time2, memo) {
  return {
    id, ad: [], title, date, time, time2: time2 || '', type: 'meeting', end: '', grp: '', part: '', st: '대기',
    f: {}, loc: '', who: '', adt: {}, memo: memo || '', decision: '', actions: '', summary: '', src: 'fox-company',
  };
}

/* 'HH:MM' 만 통과 — 잘못된 값이 대시보드·캘린더로 새지 않게 */
function hmOk(v) {
  const m = String(v || '').match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  return m ? m[0] : '';
}
function ymdOk(v) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '';
}

async function secretaryAdd(text, opts) {
  const dry = !!(opts && opts.dry);
  const ai = opts && opts.intent && typeof opts.intent === 'object' ? opts.intent : null;
  /* ⏳ 산출물에 저장해 둔 등록 값(pendingPayload) — 다시 파싱하지 않고 그대로 쓴다 */
  const payload = opts && opts.payload && typeof opts.payload === 'object' ? opts.payload : null;
  const row = await sbGet(SB.work);
  if (!row || !row.data) return { ok: false, error: 'no_work_dashboard', errorDetail: 'work_dashboard_v3 행을 읽지 못했습니다.' };
  let doc;
  try { doc = row.data.j ? JSON.parse(row.data.j) : row.data; } catch (e) { doc = null; }
  if (!doc || !Array.isArray(doc.ev) || !Array.isArray(doc.td)) {
    return { ok: false, error: 'bad_work_dashboard', errorDetail: '업무 대시보드 문서 형식이 예상과 다릅니다(ev/td 없음).' };
  }
  const when = parseWhen(text);
  let isTodo = /할\s*일|투두|todo|체크/i.test(String(text));
  /* 제목은 첫 줄에서만 — 둘째 줄(회의 내용·메모)이 제목에 섮지 않게 */
  const firstLineOf = (String(text || '').split(/\n/)[0] || '').trim() || String(text || '');
  let title = cleanTitle(firstLineOf) || s(text, 60);
  let time2 = '';
  let memo = '';
  /* '14:00~16:00' 종료시간·둘째 줄 이하 메모는 요청 문장에서 바로 읽는다(등록 값에 그대로 저장) */
  const reqLines = String(text || '').split(/\n/);
  (function () {
    const tm = String(reqLines[0] || '').match(/(\d{1,2}:\d{2})\s*[~\-–]\s*(\d{1,2}:\d{2})/);
    if (tm) {
      const h2 = Number(tm[2].split(':')[0]);
      if (h2 >= 0 && h2 <= 23) time2 = hmOk(String(h2).padStart(2, '0') + ':' + tm[2].split(':')[1]);
    }
    if (reqLines.length > 1) memo = reqLines.slice(1).join(' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  })();

  /* 🧠 AI 의도가 있으면 규칙 파싱보다 우선한다 — 정해진 모양의 값만 받는다 */
  if (ai) {
    if (s(ai.title, 80)) title = s(ai.title, 80);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s(ai.date, 10))) when.date = s(ai.date, 10);
    if (/^\d{1,2}:\d{2}$/.test(s(ai.time, 5))) {
      const hm = s(ai.time, 5).split(':');
      when.time = String(Math.min(23, Number(hm[0]))).padStart(2, '0') + ':' + String(Math.min(59, Number(hm[1]))).padStart(2, '0');
    }
    if (ai.repeatWeekly === true && ai.weekday != null && ai.weekday >= 0 && ai.weekday <= 6) {
      when.repeatWeekly = true;
      when.weekday = Number(ai.weekday);
    }
    if (s(ai.action, 20) === 'add_todo') isTodo = true;
    if (s(ai.action, 20) === 'add_event') isTodo = false;
    if (hmOk(ai.time2)) time2 = hmOk(ai.time2);
    if (s(ai.memo, 300)) memo = s(ai.memo, 300);
  }
  /* 저장해 둔 등록 값이 있으면 AI·규칙 값보다 그 값이 우선한다(적용 버튼은 본 값으로만 쓴다) */
  if (payload) {
    if (s(payload.title, 80)) title = s(payload.title, 80);
    if (ymdOk(payload.date)) when.date = ymdOk(payload.date);
    if (hmOk(payload.time)) when.time = hmOk(payload.time);
    if (hmOk(payload.time2)) time2 = hmOk(payload.time2);
    if (s(payload.memo, 300)) memo = s(payload.memo, 300);
    if (payload.kind === 'todo' || payload.isTodo === true) isTodo = true;
    if (payload.kind === 'event') isTodo = false;
    if (payload.repeatWeekly === true && payload.weekday != null && payload.weekday >= 0 && payload.weekday <= 6) {
      when.repeatWeekly = true;
      when.weekday = Number(payload.weekday);
    }
  }
  if (!title) return { ok: false, error: 'no_title', errorDetail: '무엇을 넣을지(제목)를 읽지 못했습니다.' };
  /* 반복인데 날짜가 비어 있으면 가장 가까운 그 요일부터 */
  if (!isTodo && when.repeatWeekly && !when.date && when.weekday != null) {
    const now = kstNow();
    const cur = new Date(Date.UTC(Number(now.y), Number(now.mo) - 1, Number(now.d))).getUTCDay();
    when.date = ymdAdd(now.date, (when.weekday - cur + 7) % 7);
  }

  if (!isTodo && !when.date && !when.time) {
    return { ok: false, error: 'no_datetime', errorDetail: '날짜나 시간을 읽지 못했습니다. 예) "12월 11일 11시 회의 추가" · "매주 목요일 10시 주간회의"' };
  }
  const date = when.date || kstNow().date;
  const time = when.time || '';
  const nowIso = new Date().toISOString();

  if (isTodo) {
    const dup = doc.td.find((t) => !num(t.done, 0) && s(t.t, 200) === title);
    if (dup) return { ok: true, dup: true, kind: 'todo', item: { id: num(dup.id, 0), t: s(dup.t, 120), due: s(dup.due, 12) }, message: '이미 같은 할 일이 있습니다.' };
    if (dry) return { ok: true, dry: true, kind: 'todo', item: { date: when.date || '', time: '', title }, message: '확인 대기 — 할 일로 넣을 준비가 됐습니다.' };
    const id = Math.max(num(doc.nid, 10), 400) + 1;
    doc.nid = id + 1;
    const item = { id, g: 1, t: title, done: 0, due: when.date || '', at: null };
    doc.td.push(item);
    doc.v = 4; doc.ut = Date.now();
    await sbPut(SB.work, { j: JSON.stringify(doc), ut: doc.ut, app: 'work-dashboard-v3' });
    return { ok: true, kind: 'todo', item, message: '할 일에 넣었습니다.' };
  }

  /* 🔁 매주 반복 — 돌아오는 그 요일부터 8주치를 한 번에 넣는다(중복은 건너뛴다) */
  if (when.repeatWeekly && when.weekday != null) {
    /* 저장해 둔 날짜 목록이 있으면 그 날짜 그대로 — 다시 계산해 어긋나지 않게 */
    const savedDates = payload && arr(payload.dates, 16).map(ymdOk).filter(Boolean).length >= 2
      ? arr(payload.dates, 16).map(ymdOk).filter(Boolean) : null;
    const start = savedDates ? savedDates[0] : (when.date || date);
    const dates = savedDates || (function () {
      const d = [];
      for (let i = 0; i < REPEAT_WEEKS; i++) d.push(ymdAdd(start, i * 7));
      return d;
    })();
    const COUNT = dates.length;
    const first = dates[0], last = dates[dates.length - 1];
    const wdKo = WEEKDAY_KO[when.weekday];
    const label = '매주 ' + wdKo + '요일 (총 ' + COUNT + '회, 첫 날짜 ' + first + ' ~ ' + last + ')';
    const exists = (d) => doc.ev.some((e) => s(e.date, 12) === d && s(e.time, 8) === time && s(e.title, 100) === title);
    const dupDates = dates.filter((d) => exists(d));
    const newDates = dates.filter((d) => !exists(d));
    const base = { ok: true, kind: 'event', repeatWeekly: true, weekday: when.weekday, count: COUNT, dates: dates, dupDates: dupDates, title: title, time: time, time2: time2, memo: memo };
    if (dry) {
      return Object.assign(base, {
        dry: true,
        item: { date: first, time: time, time2: time2, title: title, memo: memo },
        message: '확인 대기 — ' + label + (time ? ' ' + time + (time2 ? '~' + time2 : '') : '') + ' ' + title,
      });
    }
    if (!newDates.length) {
      return Object.assign(base, { dup: true, item: { date: first, time: time, time2: time2, title: title, memo: memo }, message: '같은 일정이 이미 ' + COUNT + '회 모두 있어 새로 넣지 않았습니다.' });
    }
    const id0 = Math.max(num(doc.nid, 10), 400) + 1;
    const items = newDates.map((d, i) => newWorkEvent(id0 + i, title, d, time, time2, memo));
    doc.nid = id0 + items.length;
    items.forEach((it) => doc.ev.push(it));
    doc.v = 4; doc.ut = Date.now();
    await sbPut(SB.work, { j: JSON.stringify(doc), ut: doc.ut, app: 'work-dashboard-v3' });
    return Object.assign(base, {
      item: { id: items[0].id, date: items[0].date, time: time, time2: time2, title: title, memo: memo },
      items: items.map((it) => ({ id: it.id, date: it.date, time: it.time, time2: it.time2, title: it.title })),
      inserted: items.length, skipped: dupDates.length,
      message: '매주 ' + wdKo + '요일 ' + items.length + '회를 업무 대시보드에 넣었습니다(' + first + ' ~ ' + last + ')' +
        (dupDates.length ? ' · 이미 있던 ' + dupDates.length + '회는 건너뜀' : ''),
    });
  }

  const dup = doc.ev.find((e) => s(e.date, 12) === date && s(e.time, 8) === time && s(e.title, 100) === title);
  if (dup) {
    return { ok: true, dup: true, kind: 'event', item: { id: num(dup.id, 0), date, time, title, time2: time2, memo: memo }, message: '같은 일정이 이미 있어 새로 넣지 않았습니다.' };
  }
  if (dry) {
    return { ok: true, dry: true, kind: 'event', item: { date, time, time2: time2, title: title, memo: memo }, message: '확인 대기 — ' + date + ' ' + (time || '시간 미정') + (time2 ? '~' + time2 : '') + ' ' + title };
  }
  const id = Math.max(num(doc.nid, 10), 400) + 1;
  doc.nid = id + 1;
  const item = newWorkEvent(id, title, date, time, time2, memo);
  doc.ev.push(item);
  doc.v = 4; doc.ut = Date.now();
  await sbPut(SB.work, { j: JSON.stringify(doc), ut: doc.ut, app: 'work-dashboard-v3' });
  return { ok: true, kind: 'event', item: { id, date, time, time2, title, memo }, message: '일정에 넣었습니다.' };
}

/* ────────────────────────────── 텔레그램 발송 ────────────────────────────── */

async function sendTelegram(text, chatId) {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chat = String(chatId || process.env.TELEGRAM_CHAT_ID || TELEGRAM_CHAT_DEFAULT).trim();
  if (!token) {
    return { ok: false, error: 'no_telegram_token', errorDetail: 'Vercel 환경변수 TELEGRAM_BOT_TOKEN 이 없습니다. 넣고 Redeploy 하면 발송됩니다.' };
  }
  const body = { chat_id: chat, text: String(text || '').slice(0, 4000), disable_web_page_preview: true };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal,
    });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || !j.ok) {
      return { ok: false, error: 'telegram_failed', errorDetail: (j && j.description) || ('HTTP ' + r.status), chatId: chat };
    }
    return { ok: true, messageId: (j.result || {}).message_id, chatId: chat, sentAt: kstNow().label };
  } catch (e) {
    return { ok: false, error: 'telegram_network', errorDetail: String((e && e.message) || e).slice(0, 120), chatId: chat };
  } finally {
    clearTimeout(timer);
  }
}

/* ────────────────────────────── 출근 1초 요약 ────────────────────────────── */

async function morning(base, bridgeUrl, bridgeKey) {
  const errors = [];
  const [work, alerts, sent, revu, bridge] = await Promise.all([
    loadWork(errors), loadAlerts(errors), loadSentLog(base, errors), soft(loadRevu(), '체험단', errors),
    bridgeUrl ? soft(bridgeAll(bridgeUrl, bridgeKey), '구글 브릿지', errors) : Promise.resolve(null),
  ]);
  const today = kstNow().date;
  const sch = secretaryDigest(work, today);
  const rv = revu ? reviewPick(revu, 5) : null;
  const saju = sajuToday(today);
  const arts = await soft(artifactListWithPending(), '산출물함', errors);
  const pending = Array.isArray(arts) ? arts.filter((x) => x.status === 'pending' || x.canApply) : [];

  const lines = [];
  /* 1줄 — 오늘 일정·할 일 */
  const evLine = (function () {
    const gEv = bridge && bridge.ok ? bridge.events.filter((e) => String(e.start).slice(0, 10) === today) : [];
    if (sch && sch.today.length) {
      return sch.today.slice(0, 2).map((e) => (e.time ? e.time + ' ' : '') + e.title).join(' · ') + (sch.today.length > 2 ? ' 외 ' + (sch.today.length - 2) + '건' : '');
    }
    if (gEv.length) return gEv.slice(0, 2).map((e) => (e.allDay ? '' : String(e.start).slice(11, 16) + ' ') + e.title).join(' · ') + ' (구글)';
    if (sch) return '오늘 등록된 일정 없음';
    return '업무 대시보드 자료 없음';
  })();
  const tdLine = sch ? (sch.dueSoon.length ? ' / 마감 임박 할 일 ' + sch.dueSoon.length + '개' : ' / 마감 임박 할 일 없음') : '';
  lines.push({ icon: '🗓️', label: '일정', text: evLine + tdLine, tab: 'tele' });

  /* 2줄 — 최근 개인 텔레그램 알람 */
  let alertText = '오늘 개인 알람 기록 없음';
  if (alerts && alerts.isToday) {
    const bits = [];
    if (alerts.one.length) bits.push('정시 알람 ' + alerts.one.length + '회');
    if (alerts.fk) bits.push('F·K존 ' + alerts.fk + '종목');
    if (alerts.hb) bits.push('햄버거 ' + alerts.hb + '종목');
    if (alerts.wl.length) bits.push('관심종목 타점 ' + alerts.wl.length + '종목');
    if (alerts.mt) bits.push('돌발악재 ' + alerts.mt + '건');
    alertText = bits.length ? bits.join(' · ') : '오늘 알람 없음';
  } else if (alerts) {
    alertText = '오늘 기록 없음(최근 ' + alerts.date + ')';
  }
  const lastSend = sent && sent.items[0];
  if (lastSend) alertText += ' · 최근 발송 ' + (lastSend.date === today ? lastSend.slot : lastSend.date + ' ' + lastSend.slot);
  if (bridge && bridge.ok && bridge.mails.length) {
    alertText += ' · 중요메일 ' + bridge.mails.length + '건';
  }
  lines.push({ icon: '📡', label: '알람', text: alertText, tab: 'tele' });

  /* 3줄 — 마감 임박 체험단 */
  let rvText = '체험단 자료 없음';
  if (rv) {
    const near = rv.picks.filter((p) => {
      const d = dayDiff(today, p.deadline);
      return d >= 0 && d <= 3;
    });
    rvText = near.length
      ? 'D-1~3 ' + near.length + '건 · ' + near.slice(0, 2).map((p) => p.title.slice(0, 22)).join(' / ')
      : 'D-1~3 마감 0건(마감 전 ' + rv.live + '건)';
    rvText += ' · 수집 ' + String(rv.collectedAt || '').slice(5, 10).replace('-', '/');
  }
  lines.push({ icon: '🛍️', label: '체험단', text: rvText, tab: 'box' });

  /* 사주 한 줄 */
  const sajuLine = '오늘 일진 ' + saju.iljin + ' · ' + saju.sipsin + ' ' + saju.score + '점(' + saju.label + ') · ' + (saju.headline || '');

  return {
    ok: true, action: 'morning', generatedAtKst: kstNow().label, date: today,
    lines, saju: saju, sajuLine,
    pending: { count: pending.length, items: pending.slice(0, 4).map((x) => ({ id: x.id, dept: x.dept, title: x.title, at: x.at })) },
    schedule: sch, review: rv ? { soon: rv.soon, live: rv.live, urgent: rv.urgent, collectedAt: rv.collectedAt } : null,
    google: bridge && bridge.ok ? { events: bridge.events, mails: bridge.mails, at: bridge.at } : (bridge ? { error: bridge.errorDetail } : null),
    telegram: sent ? { today: sent.today, last: sent.items.slice(0, 5) } : null,
    alerts: alerts ? { date: alerts.date, isToday: alerts.isToday, fk: alerts.fk, hb: alerts.hb, wl: alerts.wl.length, mt: alerts.mt, one: alerts.one } : null,
    errors, errorDetail: errors.length ? errors.join(' / ') : '',
  };
}

/* ────────────────────────────── 책상 카드 ────────────────────────────── */

function short(v, n) {
  const t = s(v, 600).replace(/\s+/g, ' ').trim();
  const a = Array.from(t);
  return a.length > n ? a.slice(0, n - 1).join('') + '…' : a.join('');
}
function deskOf(key, g, extra) {
  const d = DEPTS[key];
  const data = (g && g.data) || {};
  const lines = [];
  let badge = '대기';
  let bubble = '';

  if (key === 'secretary') {
    const sch = data.schedule;
    const saju = data.saju;
    const gcal = data.google;
    if (gcal && gcal.events && gcal.events.length) {
      const gToday = gcal.events.filter((e) => String(e.start).slice(0, 10) === kstNow().date);
      lines.push({ label: '구글 일정', value: gToday.length ? gToday.slice(0, 2).map((e) => (e.allDay ? '' : String(e.start).slice(11, 16) + ' ') + e.title).join(' · ') : '오늘 없음 · 14일 ' + gcal.events.length + '건' });
    }
    if (sch) {
      lines.push({ label: '오늘', value: sch.today.length ? sch.today.slice(0, 2).map((e) => (e.time ? e.time + ' ' : '') + e.title).join(' · ') : '일정 없음' });
      lines.push({ label: '할 일', value: sch.dueSoon.length ? '마감 임박 ' + sch.dueSoon.length + '개 · ' + short(sch.dueSoon[0].t, 40) : '마감 임박 없음(미완료 ' + sch.counts.todos + ')' });
    }
    if (saju) lines.push({ label: '운세', value: saju.iljin + ' · ' + saju.sipsin + ' ' + saju.score + '점' });
    badge = sch && sch.today.length ? '일정 ' + sch.today.length + '건' : '대기';
    bubble = saju ? saju.iljin + ' ' + saju.score + '점' : '일정 정리 중';
  } else if (key === 'economy') {
    const m = data.market;
    if (data.marketNow && data.marketNow.indices && data.marketNow.indices.length) {
      lines.push({ label: '오늘 종가 ' + short(data.marketNow.tradeDate, 8), value: data.marketNow.indices.map((x) => x.name + ' ' + Number(x.value || 0).toLocaleString('ko-KR') + ' (' + (x.changePct > 0 ? '+' : '') + round1(x.changePct) + '%)').join(' · ') });
    }
    if (m && m.last) lines.push({ label: m.last.t + ' 브리핑', value: short(m.last.title || m.last.body, 70) });
    if (data.tabsLive && data.tabsLive.themes && data.tabsLive.themes.length) {
      lines.push({ label: '주도 테마', value: data.tabsLive.themes.slice(0, 3).map((t) => t.name + (t.avgPct ? ' ' + (t.avgPct > 0 ? '+' : '') + round1(t.avgPct) + '%' : '')).join(' · ') });
    } else if (data.themes && data.themes.top && data.themes.top.length) lines.push({ label: '주도 테마', value: data.themes.top.slice(0, 3).map((t) => t.name + (t.avgPct ? ' ' + (t.avgPct > 0 ? '+' : '') + round1(t.avgPct) + '%' : '')).join(' · ') });
    if (data.personalAlerts) lines.push({ label: '개인 알람', value: 'F·K ' + data.personalAlerts.fk + ' · 햄버거 ' + data.personalAlerts.hb + ' · 관심 ' + data.personalAlerts.wlCount });
    badge = m && m.last ? m.last.t + ' 보고' : '대기';
    bubble = data.themes && data.themes.top && data.themes.top[0] ? data.themes.top[0].name : '시장 확인 중';
  } else if (key === 'content') {
    const ca = data.autoContent;
    if (ca && ca.slots && ca.slots.length) lines.push({ label: short(ca.slots[0].slot, 20), value: short(ca.slots[0].blogTitle || ca.slots[0].shortsTitle || ca.slots[0].note, 70) });
    if (data.themes && data.themes.top) lines.push({ label: '오늘 소재', value: data.themes.top.slice(0, 3).map((t) => t.name).join(' · ') });
    if (data.marketNow && data.marketNow.indices && data.marketNow.indices.length) lines.push({ label: '오늘 종가', value: data.marketNow.indices.map((x) => x.name + ' ' + Number(x.value || 0).toLocaleString('ko-KR') + ' (' + (x.changePct > 0 ? '+' : '') + round1(x.changePct) + '%)').join(' · ') });
    if (data.marketLine) lines.push({ label: '시장', value: short(data.marketLine.title, 60) });
    badge = ca ? '원고 준비' : '대기';
    bubble = '소재 고르는 중';
  } else if (key === 'review') {
    const rv = data.review;
    if (rv) {
      lines.push({ label: '마감 전', value: rv.live + '건 · D-1~3 ' + rv.soon + '건' });
      if (rv.picks.length) lines.push({ label: '추천 1', value: short(rv.picks[0].title, 60) + ' (' + rv.picks[0].dday + ')' });
      if (rv.urgent.length) lines.push({ label: '급한 마감', value: short(rv.urgent[0].title, 50) + ' · ' + rv.urgent[0].deadline });
    }
    badge = rv ? 'D-3 ' + rv.soon + '건' : '대기';
    bubble = rv && rv.picks[0] ? short(rv.picks[0].title, 16) : '체험단 찾는 중';
  } else if (key === 'research') {
    /* 📚 도서·일반 딥서치 분기 — 최근 지시가 책이었으면 카드에 그 결과를 보여준다 */
    const bk = (extra && extra.book) || data.bookDesk || null;
    if (data.themes && data.themes.top) lines.push({ label: '오늘 소재', value: data.themes.top.slice(0, 3).map((t) => t.name).join(' · ') });
    if (bk) lines.push({ label: '📚 도서', value: short((bk.title || '도서 검색') + (bk.n ? ' · ' + bk.n + '권' : ''), 54) });
    if (data.kb) lines.push({ label: '이차전지 KB', value: data.kb.sections + '개 절 · 대백과·교과서 6권(내부)' });
    if (data.marketNow && data.marketNow.indices && data.marketNow.indices.length) lines.push({ label: '오늘 종가', value: data.marketNow.indices.map((x) => x.name + ' ' + Number(x.value || 0).toLocaleString('ko-KR') + ' (' + (x.changePct > 0 ? '+' : '') + round1(x.changePct) + '%)').join(' · ') });
    else if (data.briefing) lines.push({ label: '시장', value: data.briefing.stale ? '정시 브리핑 전일 값 — 오늘 종가 갱신 필요' : short(data.briefing.summaryLine, 60) });
    badge = bk ? '📚 도서' + (bk.n ? ' ' + bk.n : '') : (data.kb ? 'KB ' + data.kb.sections : '대기');
    bubble = bk ? '도서 고르는 중' : '주제 기다리는 중';
  } else if (key === 'monetize') {
    const ca = data.autoContent;
    if (ca && ca.slots && ca.slots.length) lines.push({ label: short(ca.slots[0].slot, 20), value: short(ca.slots[0].blogTitle || ca.slots[0].shortsTitle || ca.slots[0].note, 70) });
    if (data.review) lines.push({ label: '🛍️ 체험단', value: '마감 전 ' + data.review.live + '건 · D-3 ' + data.review.soon + '건' });
    if (data.themes && data.themes.top) lines.push({ label: '오늘 소재', value: data.themes.top.slice(0, 3).map((t) => t.name).join(' · ') });
    badge = ca ? '루틴 준비' : '대기';
    bubble = '수익 루틴 짜는 중';
  } else if (key === 'game') {
    const st = data.status || {};
    const slot = arr(st.slots, 3)[0];
    if (slot) lines.push({ label: '3슬롯', value: short(slot.label + ' · ' + shortTime(slot.at), 40) });
    const gr = data.grammar;
    if (gr && gr.profiles && gr.profiles.length) {
      const g1 = gr.profiles[0];
      const g2 = gr.profiles[1];
      lines.push({ label: '📝 문법 학습지', value: short(g1.name + ' ' + g1.xp + 'XP ' + g1.solved + '문제 ' + g1.rate + '%' + (g1.wrong && g1.wrong.length ? '(약점 ' + g1.wrong.length + ')' : '') + (g2 ? ' / ' + g2.name + ' ' + g2.xp + 'XP ' + g2.rate + '%' : ''), 54) });
    } else {
      lines.push({ label: '📝 문법 학습지', value: '아직 클라우드 기록 없음' });
    }
    if (st.saves) lines.push({ label: '도감', value: '아린 ' + st.saves.dexP1 + ' · 지안 ' + st.saves.dexP2 + ' · 연속 ' + st.saves.streakP1 + '/' + st.saves.streakP2 + '일' });
    if (arr(st.learning, 6).length) lines.push({ label: '학습', value: short(uniq(arr(st.learning, 6).map((x) => x.app + ' ' + x.name)).join(' · '), 44) });
    if (!lines.length) lines.push({ label: '관리 앱', value: arr(data.apps, 5).map((a) => a.name).join(' · ') });
    badge = slot ? '슬롯 ' + arr(st.slots, 3).length : '대기';
    bubble = gr && gr.profiles && gr.profiles[0] ? '문법 ' + gr.profiles[0].xp + 'XP' : st.saves ? '도감 ' + st.saves.dexP1 + '/' + st.saves.dexP2 : '스펙 쓰는 중';
  } else {
    const a = data.alerts;
    if (a) lines.push({ label: '오늘 알람', value: 'F·K ' + a.fk + ' · 햄버거 ' + a.hb + ' · 관심 ' + a.wl.length + ' · 돌발 ' + a.mt });
    if (data.work) lines.push({ label: '업무 대시보드', value: '일정 ' + data.work.events + ' · 할 일 ' + data.work.todos });
    lines.push({ label: '결재 대기', value: (data.pending || 0) + '건' });
    badge = (data.pending || 0) ? '결재 ' + data.pending + '건' : '정상';
    bubble = '점검 완료';
  }

  /* 🟡 자료원 1곳이 잠시 응답하지 않은 것은 부서 '오류'가 아니다 — 카드에 보여줄 값이 하나도 없을 때만 오류 */
  const srcErrors = (g && g.errors) || [];
  const hasCard = lines.length > 0;
  return {
    key, name: d.name, staff: d.staff, icon: d.icon, role: d.role,
    asOf: (g && g.asOf) || '', lines: lines.slice(0, 3), badge, bubble,
    links: key === 'game' ? [{ label: '📝 영어 문법 학습지', url: GRAMMAR_URL }]
      : key === 'content' ? [{ label: '✍️ 콘텐츠 스튜디오', url: STUDIO.blog }, { label: '🎵 AURA(작곡)', url: STUDIO.aura }, { label: '🎨 이모티콘', url: STUDIO.emoticon }, { label: '🎬 쇼츠 편집기', url: STUDIO.shorts }]
        : key === 'monetize' ? [{ label: '✍️ 수익화 스튜디오', url: STUDIO.blog }, { label: '🎵 AURA(작곡)', url: STUDIO.aura }, { label: '🎨 이모티콘', url: STUDIO.emoticon }, { label: '🎬 쇼츠 편집기', url: STUDIO.shorts }]
          : [],
    ok: hasCard, sources: (g && g.sources) || [], errors: srcErrors, warnings: hasCard ? srcErrors : [],
    error: (!hasCard && srcErrors.length) ? s(srcErrors[0], 120) : '',
    errorDetail: (!hasCard && srcErrors.length) ? srcErrors.join(' / ') : '',
    pending: extra && extra.pending != null ? extra.pending : 0,
  };
}

/* ────────────────────────────── 부서별 write ────────────────────────────── */

function newId() {
  return 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}


/* ══════════════════════════════════════════════════════════════════════
 * ☑ 선택한 후보만 딥서치 — 후보 체크박스 다중 선택(2026-12-04)
 *   · 프론트가 보낸 candidates([{title, link, kind}])만 다룬다. 다른 후보·주제로 새지 않는다.
 *   · 후보마다 네이버 뉴스 3건 + 블로그 본문 2건을 실제로 읽고, 확인 못한 것은 그대로 적는다.
 *   · 최대 6개 후보. 각 후보를 병렬로 조회한다.
 * ══════════════════════════════════════════════════════════════════════ */
async function candidateResearch(base, cands) {
  const t0 = Date.now();
  const list = arr(cands, 6).filter((c) => c && s(c.title, 2)).map((c, i) => ({
    n: i + 1, title: s(c.title, 120), link: s(c.link, 300), kind: s(c.kind, 8),
  }));
  const rows = await Promise.all(list.map(async (c) => {
    const q = c.title.replace(/[「」『』]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    const [news, dive] = await Promise.all([
      soft(naverNewsSearch(q, 3), '네이버 뉴스', []),
      soft(blogDeepDive(q, 2, { poolMax: 8 }), '블로그 딥서치', []),
    ]);
    const nw = arr(news && news.items, 3).map((x) => ({ title: s(x.title, 120), url: s(x.url, 300), press: s(x.press, 20), when: s(x.when, 16), summary: s(x.summary, 160) }));
    const bl = arr(dive && dive.items, 2).map((x) => ({ title: s(x.title, 110), url: s(x.url, 300), blog: s(x.blogName, 30), read: !!x.readOk, chars: num(x.chars, 0), headings: arr(x.headings, 3).map((h) => s(h, 60)) }));
    return Object.assign({}, c, {
      news: nw, blogs: bl,
      newsError: news && news.ok ? '' : s((news && news.error) || '뉴스 검색 실패', 80),
      blogError: dive && dive.ok ? '' : s((dive && dive.error) || '블로그 검색 실패', 80),
    });
  }));
  const newsN = rows.reduce((a, r) => a + r.news.length, 0);
  const blogN = rows.reduce((a, r) => a + r.blogs.length, 0);
  const readN = rows.reduce((a, r) => a + r.blogs.filter((b) => b.read).length, 0);
  const sections = rows.map((r) => {
    const bullets = [];
    bullets.push('후보 링크: ' + (r.link || '원문 링크 없음'));
    if (r.news.length) {
      bullets.push('뉴스 ' + r.news.length + '건 — ' + r.news.map((x) => '[' + (x.press || '언론사') + '] ' + x.title + (x.when ? ' (' + x.when + ')' : '')).join(' / '));
      const sm = r.news.map((x) => x.summary).filter(Boolean)[0];
      if (sm) bullets.push('요약: ' + sm);
    } else bullets.push('뉴스: ' + (r.newsError ? '확인 못함 — ' + r.newsError : '검색 결과 없음'));
    if (r.blogs.length) {
      bullets.push('블로그 ' + r.blogs.length + '건 — ' + r.blogs.map((b) => '#' + (b.title || '').slice(0, 40) + ' · ' + (b.blog || '블로그') + ' · 본문 ' + (b.read ? b.chars + '자' : '🔒 미확인')).join(' / '));
      const heads = r.blogs.filter((b) => b.headings.length).map((b) => (b.headings || []).slice(0, 3).join(' · '))[0];
      if (heads) bullets.push('소제목: ' + heads);
    } else bullets.push('블로그: ' + (r.blogError ? '확인 못함 — ' + r.blogError : '검색 결과 없음'));
    r.blogs.forEach((b) => { if (b.url) bullets.push('· ' + b.url); });
    return { heading: (r.n) + ') 「' + s(r.title, 50) + '」', bullets: bullets.slice(0, 7) };
  });
  const report = {
    title: '후보 ' + rows.length + '개 딥서치 — 선택한 후보만',
    headline: '선택한 후보 ' + rows.length + '개에서 뉴스 ' + newsN + '건 · 블로그 ' + blogN + '건(본문 ' + readN + '건) 확인',
    summary: [
      '지시한 후보 ' + rows.length + '개만 조회했습니다(다른 주제로 넓히지 않음).',
      '블로그는 본문을 읽은 것(' + readN + '건)과 링크만 확인한 것(' + (blogN - readN) + '건)을 구분했습니다.',
    ],
    sections,
    deliverable: {
      kind: '후보 딥서치 정리',
      title: '선택 후보 ' + rows.length + '개',
      text: rows.map((r) => '■ ' + r.n + '). ' + r.title + '\n· ' + (r.link || '링크 없음') + '\n'
        + (r.news.length ? r.news.map((x) => '· [' + (x.press || '') + '] ' + x.title + (x.when ? ' (' + x.when + ')' : '') + (x.url ? '\n  ' + x.url : '')).join('\n') : '· 뉴스 없음')
        + (r.blogs.length ? '\n' + r.blogs.map((b) => '· ' + b.title + ' — ' + (b.blog || '') + ' · ' + (b.read ? b.chars + '자' : '본문 미확인') + (b.url ? '\n  ' + b.url : '')).join('\n') : '')).join('\n\n'),
    },
    actions: ['확인한 뉴스·블로그 원문에서 수치를 직접 확인한 뒤 글을 쓰세요.', '본문 미확인 블로그는 링크만 남겼습니다.'],
    cautions: ['✅ 확인 범위: 후보 ' + rows.length + '개 · 뉴스 ' + newsN + '건 · 블로그 본문 ' + readN + '/' + blogN + '건',
      readN < blogN ? '🔒 블로그 ' + (blogN - readN) + '건은 본문을 읽지 못했습니다(차단·스크립트 렌더).' : ''],
  };
  report.cautions = report.cautions.filter(Boolean);
  return { rows, report, ms: Date.now() - t0, newsN, blogN, readN };
}

async function writeResearch(base, task) {
  const q = s(task, 120) || '이차전지 산업 동향';
  const errors = [];
  const feeds = [
    'https://news.google.com/rss/search?q=' + encodeURIComponent(q) + '&hl=ko&gl=KR&ceid=KR:ko',
    'https://news.google.com/rss/search?q=' + encodeURIComponent(q) + '&hl=en-US&gl=US&ceid=US:en',
  ];
  const items = [];
  for (const u of feeds) {
    const xml = await soft(getText(u, 9000, 120000), '구글뉴스 RSS', errors);
    if (!xml) continue;
    const chunks = String(xml).split('<item>').slice(1, 13);
    chunks.forEach((c) => {
      const pick = (tag) => {
        const m = c.match(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>'));
        return m ? m[1].replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, '').trim() : '';
      };
      const title = pick('title');
      const link = pick('link');
      const pub = pick('pubDate');
      const src = (c.match(/<source[^>]*>([\s\S]*?)<\/source>/) || [])[1] || '';
      if (title && link) items.push({ title: s(title, 200), link: s(link, 900), pub: s(pub, 40), source: s(src, 40) });
    });
  }
  return { items: items.slice(0, 20), errors };
}

function researchNewsQuery(task) {
  const t = String(task || '');
  /* 🧱 명령 빌더가 넣은 '기사 10건 중 3건' 같은 개수·지시어는 검색어가 아니다 — 지운다(2026-12-04). */
  const q = t.replace(/[「」『』"]/g, ' ')
    .replace(/(딥서치|블로그|원고|보고서|리서치|정리|분석|조사|해줘|알려줘|찾아줘|찾아|뽑아줘|골라줘|골라|고르고|동일|같은|동향|비교|최근|최신|관한|관련|대해|대한|건|편|권|으로|로|기사|뉴스|소식|보도)/g, ' ')
    .replace(/\d{1,2}\s*개(?=\s|$)/g, ' ')
    .replace(/(?:^|\s)\d{1,2}(?=\s|$)/g, ' ')
    .replace(/(?:^|\s)(?:중|중에|에서|해서|하여|하고|핵심만|핵심|본문|내용|까지|선별|뽑고|각|를|을|은|는|의|와|과)(?=\s|$)/g, ' ')
    .replace(/([가-힣])(?:을|를|은|는|의|와|과)(?=\s|$)/g, '$1')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return s(q, 60) || s(t, 40);
}
/** 상품 리서치에서 뉴스가 0건이어도 상품·동일 상품 블로그를 보고서로 낸다 — '자료를 받지 못했습니다'로 끝내지 않는다 */
function researchProductFallback(task, product, blogFacts, blogShort, blogWant) {
  const okOnes = arr(blogFacts, 8).filter((x) => x.read);
  return {
    title: '실측 상품 — ' + s(product.name, 40),
    headline: s(product.name, 60) + (product.priceText ? ' (' + product.priceText + ')' : '') + ' · 동일 상품 블로그 ' + arr(blogFacts, 8).length + '건 확인',
    summary: [
      (product.priceText || '가격 미확인') + (product.seller ? ' · ' + product.seller : '') + (product.mallCount ? ' · ' + product.mallCount + '곳' : ''),
      '동일 상품 블로그 ' + arr(blogFacts, 8).length + '/' + (blogWant || 3) + '건 (본문 ' + okOnes.length + '건 확인)',
    ],
    sections: [
      { heading: '🛒 실측 상품 1개', bullets: [
        '상품명: ' + product.name,
        product.priceText ? '최저가: ' + product.priceText : '',
        product.seller ? '판매처: ' + product.seller : '',
        product.mallCount ? '비교 몰: ' + product.mallCount + '곳' : '',
        product.url ? '링크: ' + product.url : '',
      ].filter(Boolean) },
      { heading: '🌐 동일 상품 블로그 ' + arr(blogFacts, 8).length + '개' + (blogShort ? ' (요청 ' + blogWant + ' · ⚠️ ' + blogShort + '건 부족)' : ''), bullets: arr(blogFacts, 8).length
        ? arr(blogFacts, 8).map((x) => '#' + (x.n || 0) + ' ' + x.title + ' — ' + (x.blog || '블로그') + (x.read ? ' · ' + x.chars + '자' : ' · 🔒 본문 미확인') + (x.url ? ' · ' + x.url : ''))
        : ['⚠️ 동일 제품 블로그는 0건 — 다른 제품 블로그로 채우지 않았습니다.'] },
      { heading: '확인 범위', bullets: ['✅ 상품은 에누리 실측 1개 · 블로그는 그 상품명으로만 검색', '🔒 본문 미확인 블로그는 링크만 — 수치·후기를 지어내지 않았습니다'] },
    ],
    deliverable: { kind: '상품 블로그 리스트', title: s(product.name, 40), text: '■ 실측 상품 1개\n' + product.name + (product.priceText ? ' / ' + product.priceText : '') + (product.url ? '\n' + product.url : '') + '\n\n■ 동일 상품 블로그 ' + arr(blogFacts, 8).length + '개\n' + arr(blogFacts, 8).map((x) => '#' + (x.n || 0) + ' ' + x.title + ' — ' + (x.blog || '') + (x.url ? ' · ' + x.url : '')).join('\n') },
    actions: ['상품 링크에서 최저가·배송을 확인하세요.'],
    cautions: ['Gemini 응답이 없어 해석 없이 실측 목록만 정리했습니다.'],
  };
}
function researchFallback(task, news) {
  const items = arr(news && news.items, 8);
  return {
    title: '리서치 — ' + s(task, 60),
    headline: items.length ? '최신 기사 ' + items.length + '건을 모았습니다. 아래 출처에서 원문을 확인하세요.' : '자료를 받지 못했습니다.',
    summary: items.slice(0, 3).map((x) => x.title),
    sections: [
      { heading: '1. 핵심 요약', bullets: items.slice(0, 4).map((x) => x.title + ' — ' + x.source) },
      { heading: '2. 수치·동향 비교', bullets: ['자료 없음(언론 제목만 수집 — 수치는 원문 확인 필요)'] },
      { heading: '3. 시사점·대응', bullets: ['Gemini 응답이 없어 해석은 만들지 않았습니다.'] },
      { heading: '4. 출처 링크', bullets: items.map((x) => x.title + ' · ' + x.link) },
    ],
    deliverable: { kind: '리서치 보고서', title: '수집 기사 목록', text: items.map((x, i) => (i + 1) + '. ' + x.title + '\n   ' + x.link).join('\n') },
    actions: ['원문 1건을 읽고 수치를 확인하세요.'],
    cautions: ['Gemini 미응답 — 해석 없음'],
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 🧠 v5 — 이차전지 지식 인덱스 · 블로그 딥서치 · 종목 딥서치 · 배치 큐 · 피드백
 *  · 새 api 파일을 만들지 않는다(Vercel Hobby 함수 12개 한도). 전부 이 lib 안에서 끝낸다.
 *  · 수치는 원문에 있는 것만 쓴다. 읽지 못한 범위는 그대로 적는다(🔒 / ✅).
 * ═══════════════════════════════════════════════════════════════════════════ */

let FKZONE = null;
try { FKZONE = require('./fkzone'); } catch (e) { FKZONE = null; }

let BATTERY_KB = null;
try { BATTERY_KB = require('./battery_kb.json'); } catch (e) { BATTERY_KB = null; }

const BATTERY_HINT = /이차전지|배터리|전지|전극|극판|음극|양극|전해질|전해액|분리막|스웰링|swelling|SEI|NCM|NCA|LFP|LMO|실리콘|SiOx|SiC|흑연|코팅|압연|슬러리|믹싱|화성|디개싱|에이징|노칭|슬리팅|주액|드라이룸|집전체|바인더|도전재|NMP|리튬|파우치|각형|원통형|dQ\s*\/\s*dV|dV\s*\/\s*dQ|EIS|임피던스|열화|수명|C-rate|SOC|SOH|팽창|가스\s*발생|공극률|합제밀도|로딩|탭\s*용접|전고체|반고체|전기화학/i;
const BATTERY_SYN = {
  스웰링: ['팽창', 'swelling', '두께 증가'],
  팽창: ['스웰링', 'swelling'],
  음극재: ['음극'], 양극재: ['양극'],
  전해질: ['전해액', 'electrolyte'], 전해액: ['전해질'],
  열화: ['degradation', '노화', '수명'], 수명: ['열화', '사이클'],
  가스: ['가스발생', 'gassing'], 석출: ['리튬석출', 'plating'],
  공정: ['process'], 셀: ['cell'], 충전: ['charge'], 방전: ['discharge'],
  흑연: ['graphite'], 실리콘: ['si', 'siox'],
};
const KB_STOP = new Set(['그리고', '때문에', '대한', '대해', '관련', '정리', '알려줘', '해주세요', '해줘', '좀', '것', '등', '및', '왜', '어떻게', '원인', '이유', '분석', '보고서', '자료', '최신', '동향', '트렌드', '뉴스', '논문', '리서치', '조사', '검색', '이차전지', '배터리', '설명', '알려', '줘']);

function kbTokens(text) {
  const raw = String(text || '').toLowerCase().replace(/[^\w가-힣\s%+\-./]/g, ' ').split(/\s+/);
  const out = [];
  raw.forEach((w) => {
    let t = w.replace(/^[^가-힣a-z0-9]+|[^가-힣a-z0-9%]+$/g, '');
    if (t.length < 2) return;
    t = t.replace(/(은|는|이|가|을|를|의|에|에서|에게|로|으로|와|과|도|만|보다|처럼|까지|부터|이라고|라고|라는|이며|하고)$/u, '');
    if (t.length < 2 || KB_STOP.has(t)) return;
    out.push(t.slice(0, 24));
    (BATTERY_SYN[t] || []).forEach((x) => out.push(x));
  });
  return uniq(out).slice(0, 14);
}
function numberBits(text, max) {
  const out = [];
  const re = /(\d+(?:\.\d+)?)\s*(%|ppm|°C|℃|mV|V|mAh|Ah|g\/cc|g\/cm³|µm|μm|mm|nm|cP|kG|Gauss|W\/kg|W\/L|C-rate|Ah\/kg|wt%|초|분|시간|일|주|개월|년)/g;
  let m;
  while ((m = re.exec(String(text || ''))) && out.length < (max || 6)) out.push(m[1] + ' ' + m[2]);
  return uniq(out);
}
function batteryIntent(t) { return BATTERY_HINT.test(String(t || '')); }

/** 이차전지 질문 → battery_kb 상위 섹션 3~5개 (0.1초 이내, 메모리 스캔) */
function batteryMatch(query, limit) {
  const t0 = Date.now();
  const secs = (BATTERY_KB && Array.isArray(BATTERY_KB.sections)) ? BATTERY_KB.sections : [];
  const tk = kbTokens(query);
  if (!secs.length || !tk.length) return { items: [], ms: Date.now() - t0, tokens: tk, count: secs.length };
  const scored = [];
  for (let i = 0; i < secs.length; i++) {
    const s0 = secs[i];
    const kw = s0._kw || (s0._kw = (s0.keywords || []).join(' ').toLowerCase());
    const title = (s0.title || '').toLowerCase();
    const body = (s0.text || '').toLowerCase().slice(0, 1800);
    let sc = 0, hit = 0;
    for (let j = 0; j < tk.length; j++) {
      const t = tk[j];
      let v = 0;
      if (kw === t || kw.split(' ').indexOf(t) >= 0) v += 6;
      else if (kw.indexOf(t) >= 0) v += 3;
      if (title.indexOf(t) >= 0) v += 4;
      if (body.indexOf(t) >= 0) v += 1;
      if (v) { hit++; sc += v; }
    }
    if (!sc) continue;
    const cover = hit / tk.length;
    if (cover < 0.25) continue;
    scored.push({ s: s0, score: Math.round(sc * (0.4 + cover) * 10) / 10 });
  }
  scored.sort((a, b) => b.score - a.score);
  const n = Math.max(3, Math.min(5, limit || 5));
  const items = scored.slice(0, n).map((x) => ({
    id: x.s.id, book: x.s.book, chapter: x.s.chapter, title: x.s.title, tag: x.s.tag,
    score: x.score, keywords: (x.s.keywords || []).slice(0, 12),
    numbers: numberBits(x.s.text, 5),
    text: String(x.s.text || '').slice(0, 900),
  }));
  return { items, ms: Date.now() - t0, tokens: tk, count: secs.length, builtAt: BATTERY_KB && BATTERY_KB.builtAt };
}

/* ────────────────────────── 📚 블로그 검색 · 본문 딥서치 ──────────────────────────
 *  content-ai.js 의 네이버 블로그 검색·본문 추출(모바일 PostView) 로직을 이 파일 안에
 *  독립 구현했다(함수를 다른 api 핸들러에서 require 하면 핸들러 래퍼까지 끌려온다).
 *  · 네이버 PC 주소는 iframe 껍데기라 모바일 PostView 로 바꿔 받는다.
 *  · 본문 '문장'을 그대로 옮겨 쓰지 않는다 — 구조·소제목·수치·장단점만 재구성한다.
 */
const NAVER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function htmlToText(html) {
  return String(html == null ? '' : html)
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&middot;/g, '·').replace(/&hellip;/g, '…')
    .replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n');
}
function naverBlogIds(raw) {
  const s0 = String(raw == null ? '' : raw).trim();
  const out = { blogId: '', logNo: '' };
  let m = /blog\.naver\.com\/([A-Za-z0-9_\-]+)\/(\d+)/.exec(s0);
  if (m) { out.blogId = m[1]; out.logNo = m[2]; return out; }
  m = /\/PostView\.naver\/([A-Za-z0-9_\-]+)\/(\d+)/.exec(s0);
  if (m) { out.blogId = m[1]; out.logNo = m[2]; }
  return out;
}
function extractNaverBody(html) {
  const lower = html.toLowerCase();
  const at = lower.indexOf('class="se-main-container"');
  if (at < 0) return '';
  let seg = html.slice(html.indexOf('>', at));
  ['id="post_footer"', 'class="post_footer', 'id="comment"'].forEach((mark) => {
    const k = seg.indexOf(mark);
    if (k > 2000) seg = seg.slice(0, k);
  });
  seg = seg.replace(/<div class="se-component se-image[\s\S]*?<\/div>\s*<\/div>/gi, '\n[사진]\n');
  seg = seg.replace(/<blockquote[\s\S]*?<\/blockquote>/gi, (m) => '\n> ' + htmlToText(m).replace(/\s+/g, ' ').trim() + '\n');
  seg = seg.replace(/<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi, (m, l, t) => '\n\n## ' + htmlToText(t).trim() + '\n');
  return htmlToText(seg).split('\n').map((l) => l.trim()).filter((l, i, a) => l || (i && a[i - 1])).join('\n').trim();
}
function extractGenericBody(html) {
  const pick = (re) => { const m = re.exec(html); return m ? m[1] : ''; };
  const cand =
    pick(/<article\b[^>]*>([\s\S]{200,})<\/article>/i) ||
    pick(/<div[^>]+(?:id|class)="(?:content|post|entry|article)[^"]*"[^>]*>([\s\S]{200,}?)<\/(?:div|section)>/i) ||
    pick(/<main\b[^>]*>([\s\S]{200,})<\/main>/i) || html;
  return htmlToText(cand).split('\n').map((l) => l.trim()).filter((l, i, a) => l || (i && a[i - 1])).join('\n').trim();
}
function headingsOf(html) {
  const out = [];
  const re = /<h([23])[^>]*>([\s\S]*?)<\/h\1>/gi;
  let m;
  while ((m = re.exec(String(html || ''))) && out.length < 14) {
    const t = htmlToText(m[2]).replace(/\s+/g, ' ').trim();
    if (t.length >= 2 && t.length <= 70) out.push((m[1] === '2' ? '▸ ' : '· ') + t);
  }
  return uniq(out);
}
/** 블로그 1개 본문 읽기 — { ok, title, blogName, text, headings, chars, url } */
async function readBlogSource(rawUrl) {
  const ids = naverBlogIds(rawUrl);
  const target = ids.blogId && ids.logNo
    ? 'https://m.blog.naver.com/PostView.naver?blogId=' + encodeURIComponent(ids.blogId) + '&logNo=' + encodeURIComponent(ids.logNo)
    : rawUrl;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const r = await fetch(target, { headers: { 'User-Agent': NAVER_UA, 'Accept-Language': 'ko-KR,ko;q=0.9', Accept: 'text/html' }, signal: ctrl.signal, redirect: 'follow' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const html = await r.text();
    const t = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '';
    const title = htmlToText(t).replace(/\s*:\s*네이버\s*블로그\s*$/, '').replace(/\s+/g, ' ').trim();
    let text = ids.blogId ? extractNaverBody(html) : '';
    if (text.length < 300) text = extractGenericBody(html);
    const headings = headingsOf(html);
    return { ok: text.length >= 200, title: s(title, 120), text: text.slice(0, 6000), chars: text.length, headings: headings.slice(0, 12), url: rawUrl };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 120), url: rawUrl };
  } finally {
    clearTimeout(timer);
  }
}
function parseNaverBlogItems(html) {
  const blocks = String(html || '').split('data-template-id="ugcItem"').slice(1);
  const out = [];
  const seen = {};
  blocks.forEach((b) => {
    const um = /href="(https:\/\/blog\.naver\.com\/[A-Za-z0-9_\-]+\/\d+)"/.exec(b);
    if (!um || seen[um[1]]) return;
    seen[um[1]] = 1;
    const grab = (re) => { const m = re.exec(b); return m ? htmlToText(m[1]).replace(/\s+/g, ' ').trim() : ''; };
    const title = grab(/class="sds-comps-text[^"]*text-type-headline1[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    if (!title) return;
    const snippet = grab(/class="sds-comps-text[^"]*text-type-body1[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    const blogName = grab(/class="sds-comps-text[^"]*profile-info-title-text[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    const idm = /blog\.naver\.com\/([A-Za-z0-9_\-]+)\/\d+/.exec(um[1]);
    out.push({
      title: s(title, 110),
      url: um[1],
      blogName: s(blogName, 30) || (idm ? idm[1] : ''),
      snippet: s(snippet, 240),
    });
  });
  return out;
}
async function naverBlogSearch(query, max) {
  const q = s(query, 80).trim() || '오늘 인기 블로그';
  const url = 'https://search.naver.com/search.naver?ssc=tab.blog.all&sm=tab_jum&query=' + encodeURIComponent(q);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': NAVER_UA, 'Accept-Language': 'ko-KR,ko;q=0.9', Accept: 'text/html,application/xhtml+xml' }, signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const html = await r.text();
    const items = parseNaverBlogItems(html);
    if (!items.length) throw new Error('검색 결과 파싱 실패(화면 형식 변경·차단)');
    /* 🔎 후보는 넉넉히(최대 20) 본다 — 상위 5건만 자른 뒤 걸러내면 일치 글이 모자란다(2026-12-04) */
    return { ok: true, items: items.slice(0, Math.max(3, Math.min(20, Number(max) || 5))), query: q, url };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 120), items: [], query: q, url };
  } finally {
    clearTimeout(timer);
  }
}
/* 📰 네이버 뉴스 검색 — '경제·재테크 관련 기사 5개' 같은 지시에 실제 기사(제목·언론사·요약·링크)를 준다.
   Google News RSS 는 요약이 없고 링크가 리다이렉트라, 네이버 뉴스 목록(실제 언론사 URL + 3줄 요약)을 1순위로 쓴다. */
const PRESS_BY_HOST = {
  'khan.co.kr': '경향신문', 'cnbnews.com': 'CNB뉴스', 'hankyung.com': '한국경제', 'ajunews.com': '아주경제',
  'mk.co.kr': '매일경제', 'newsis.com': '뉴시스', 'news1.kr': '뉴스1', 'sedaily.com': '서울경제',
  'munhwa.com': '문화일보', 'chosun.com': '조선일보', 'donga.com': '동아일보', 'joongang.co.kr': '중앙일보',
  'hani.co.kr': '한겨레', 'yna.co.kr': '연합뉴스', 'yonhapnews.co.kr': '연합뉴스', 'mt.co.kr': '머니투데이',
  'edaily.co.kr': '이데일리', 'etnews.com': '전자신문', 'fnnews.com': '파이낸셜뉴스', 'heraldcorp.com': '헤럴드경제',
  'seoul.co.kr': '서울신문', 'kmib.co.kr': '국민일보', 'hankookilbo.com': '한국일보', 'sbs.co.kr': 'SBS',
  'kbs.co.kr': 'KBS', 'imbc.com': 'MBC', 'ytn.co.kr': 'YTN', 'ohmynews.com': '오마이뉴스',
  'asiae.co.kr': '아시아경제', 'econovill.com': '이코노빌', 'businesspost.co.kr': '비즈니스포스트',
};
function pressOf(url, fallback) {
  const fb = s(fallback, 20);
  try {
    const h = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    const keys = Object.keys(PRESS_BY_HOST);
    for (let i = 0; i < keys.length; i++) if (h === keys[i] || h.endsWith('.' + keys[i])) return PRESS_BY_HOST[keys[i]];
    return fb || h;
  } catch (e) { return fb; }
}
function naverNewsSearch(query, max) {
  const q = s(query, 80).trim() || '경제 재테크';
  const n = Math.max(1, Math.min(10, Number(max) || 5));
  const url = 'https://search.naver.com/search.naver?where=news&sm=tab_jum&query=' + encodeURIComponent(q);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  return fetch(url, { headers: { 'User-Agent': NAVER_UA, 'Accept-Language': 'ko-KR,ko;q=0.9', Accept: 'text/html,application/xhtml+xml' }, signal: ctrl.signal })
    .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
    .then((html) => {
      const clean = (x) => String(x || '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
      const chunks = String(html).split(/(?=<a[^>]+data-heatmap-target="\.tit")/).slice(1);
      const items = [];
      const seen = {};
      chunks.forEach((c) => {
        const m = c.match(/<a[^>]+href="(https?:\/\/[^"]+)"[^>]*data-heatmap-target="\.tit"[^>]*>([\s\S]*?)<\/a>/);
        if (!m) return;
        const link = m[1];
        const t = m[2].match(/text-type-headline1[^>]*>([\s\S]*?)<\/span>/);
        const title = clean(t ? t[1] : '');
        if (!title || seen[link]) return;
        seen[link] = 1;
        const b = c.slice(0, 5000).match(/text-type-body1[^>]*>([\s\S]*?)<\/span>/);
        const summary = clean(b ? b[1] : '').replace(/더 보기$/, '');
        const when = (c.match(/(\d+\s*(?:분|시간|일)\s*전|\d{4}\.\d{2}\.\d{2}\.)/) || [])[1] || '';
        const pr = c.match(/profile-info-title-text[^>]*>([\s\S]*?)<\/span>/);
        items.push({ title: s(title, 160), url: s(link, 900), press: pressOf(link, clean(pr ? pr[1] : '')), when: s(when, 16), summary: s(summary, 240) });
      });
      if (!items.length) throw new Error('검색 결과 파싱 실패(화면 형식 변경·차단)');
      return { ok: true, query: q, items: items.slice(0, n), url };
    })
    .catch((e) => ({ ok: false, error: String((e && e.message) || e).slice(0, 120), query: q, items: [], url }))
    .finally(() => { clearTimeout(timer); });
}

/** '경제, 재테크 관련 기사 5개 찾아줘' → { n:5, q:'경제 재테크' }
 *  증시·코스피·시황 같은 시장 지시는 이 경로로 보내지 않는다(증시 브리핑은 economy 몫). */
const MARKET_HINT_RE = /증시|코스피|코스닥|시황|지수|주가|종목|섹터|테마|수급|선물|환율|마감|장전|장중|종가|시초가|코인|비트코인/;
function newsListPlan(task, ai) {
  const t = String(task || '');
  /* 🧠 AI 가 '기사 N건'으로 구조화했으면 지시어·개수를 다시 파싱하지 않는다 */
  if (ai && ai.intent === 'news') {
    const n0 = Math.max(1, Math.min(10, Number(ai.itemCount) || 5));
    const q0 = s(ai.keyword, 40) || researchNewsQuery(t) || '경제 재테크';
    return { n: n0, q: q0, by: 'gemini' };
  }
  if (!/기사|뉴스|소식|보도/.test(t)) return null;
  if (MARKET_HINT_RE.test(t)) return null;
  const m = t.match(/(?:기사|뉴스|소식)\s*(?:를|을|좀|인)?\s*(\d{1,2})\s*(?:개|건|편)/)
    || t.match(/(\d{1,2})\s*(?:개|건|편)\s*(?:의\s*)?(?:기사|뉴스|소식)/);
  const n = m ? Math.max(1, Math.min(10, Number(m[1]) || 5)) : 5;
  let q = t.replace(/(\d{1,2})\s*(?:개|건|편)/g, ' ')
    .replace(/(관련|관한|대한|기사|뉴스|소식|보도|찾아줘|찾아|골라줘|골라|알려줘|보여줘|뽑아줘|정리해줘|검색해줘|검색|최신|오늘|요즘|좀|해줘|줘|으로|로|를|을|에서|에게|의)/g, ' ')
    .replace(/[,·\/]/g, ' ').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (q.length < 2) {
    const dom = uniq(t.match(new RegExp(CONTENT_TOPIC_RE.source, 'g')) || []).slice(0, 3);
    q = dom.length ? dom.join(' ') : '경제 재테크';
  }
  return { n, q: s(q, 40) };
}
/* 📚 도서·서적 요청 — "주식 관련 서적 인기순으로 5개 골라줘" (2026-12-04 사용자 지적)
 *  · '주식'이 들어갔다고 콘텐츠 소재(topic_blog: 소재 5개 × 블로그 3개)로 보내면
 *    사용자가 요청한 '책'은 한 권도 안 나오고 옛 소재 결과가 그대로 남는다.
 *  · 서적·책·도서·베스트셀러·추천서·신간·서평이 있으면 도서 검색(알라딘 판매지수순)으로 보낸다.
 *  · AI 의도가 topic_blog 로 잘못 읽혀도 이 규칙이 이긴다(책 낱말은 규칙이 확실하다).
 */
const BOOK_REQ_RE = new RegExp('(서적|도서|베스트셀러|스테디셀러|추천서|신간|서평|책(?=\\s|[0-9]|을|를|은|는|이|가|도|과|와|,|$))');
function bookRequestOf(task) {
  const t = String(task || '');
  if (!BOOK_REQ_RE.test(t)) return null;
  const m = t.match(/(\d{1,2})\s*(?:권|개|종|편)/);
  const n = m ? Math.max(1, Math.min(10, Number(m[1]) || 5)) : 5;
  return { n: n, q: s(bookQueryOf(t), 30) };
}
/** 도서 요청이면 { n:권수, q:검색어, by } · 아니면 null (리서치팀 전용) */
function researchBookPlan(task, ai) {
  const hit = bookRequestOf(task);
  if (!hit) return null;
  if (ai && ai.intent === 'books') {
    return {
      n: Math.max(1, Math.min(10, Number(ai.itemCount) || hit.n)),
      q: s(ai.keyword, 30) || hit.q,
      by: 'gemini',
    };
  }
  return { n: hit.n, q: hit.q, by: 'rule', aiIntent: s(ai && ai.intent, 20) };
}

/* 🛒 리서치 — 상품/제품 지시인가 · 요청한 블로그 개수 · 실측 상품 1개 고르기 (2026-12-03)
   · "인기 육아템 1개 고르고 동일 제품 블로그 3~5개" 처럼 상품을 다루는 지시에서
     넓은 키워드(육아템)로 블로그를 검색하면 다른 제품 글이 섞인다.
     → 에누리에서 실측 상품 1개를 먼저 고정하고, 그 상품명으로만 블로그를 찾는다. */
const PRODUCT_INTENT_RE = /상품|제품|아이템|핫템|육아템|가전|신제품|구매|쇼핑|커넥트|판매|최저가|인기\s*\S*템/;
/* 🧠 콘텐츠 소재 리서치(경제·재테크·주식…)는 쇼핑 상품이 아니다.
   '아이템' 한 단어만 보고 에누리로 보내면 책 1권이 잡히고 무관한 블로그가 섞인다(2026-12-03). */
const CONTENT_TOPIC_RE = /경제(?!적)|재테크|주식|투자|부동산|금리|연금|세금|절세|청약|적금|ETF|배당|소재|콘텐츠|주제|키워드|아이디어|글감/;
const SHOP_EXPLICIT_RE = /상품|제품|쇼핑|구매|최저가|가격\s*비교|판매|커넥트|몰\b/;
const TOPIC_NOUN_RE = /아이템|소재|주제|콘텐츠|키워드|아이디어|글감/;

/** '경제·재테크 아이템 3개, 각 아이템 블로그 5개' → { n:3, blogN:5 } · 아니면 null
 *  소재(콘텐츠 아이템) N개 + 각 소재 블로그 M개 지시인지 본다. 상품 지시(상품 N개 등)와는 구분한다. */
function topicBlogPlan(task, ai) {
  const t = String(task || '');
  /* 📚 책을 찾는 지시는 '소재 N개'가 아니다 — AI 가 topic_blog 로 읽어도 여기서 막는다 */
  if (bookRequestOf(t)) return null;
  /* 🧠 AI 의도가 '소재 N개 + 각 블로그 M개'라고 구조화했으면 그것을 먼저 쓴다 */
  if (ai && ai.intent === 'topic_blog') {
    return {
      n: Math.max(1, Math.min(6, Number(ai.itemCount) || 3)),
      blogN: Math.max(1, Math.min(8, Number(ai.blogCount) || 3)),
      by: 'gemini',
    };
  }
  if (!TOPIC_NOUN_RE.test(t)) return null;
  if (SHOP_EXPLICIT_RE.test(t) && !CONTENT_TOPIC_RE.test(t)) return null;  // 상품 N개 + 각 블로그 = 쇼핑 지시
  if (/이차전지|배터리|음극|양극|전해질|공시|특허/.test(t) && !/블로그|글감|콘텐츠/.test(t)) return null;
  const m = t.match(/(?:아이템|소재|주제|콘텐츠|키워드|아이디어|글감)\s*(?:으로|로)?\s*(?:쓸만한\s*)?(?:아이템\s*)?(\d{1,2})\s*(?:개|가지|건)/)
    || t.match(/(\d{1,2})\s*(?:개|가지|건)\s*(?:의\s*)?(?:아이템|소재|주제|콘텐츠|키워드|아이디어|글감)/);
  const explicitN = Number((m && m[1]) || 0);
  const each = /각|하나씩|마다|별로/.test(t);
  const bm = t.match(/(?:블로그|글|포스팅)\s*(?:상위\s*)?(\d{1,2})\s*(?:개|곳|편)/) || t.match(/(\d{1,2})\s*(?:개|곳|편)\s*(?:의\s*)?블로그/);
  const explicitBlogN = Number((bm && bm[1]) || 0);
  if (explicitN >= 1 && explicitN <= 6 && each && explicitBlogN >= 1 && explicitBlogN <= 8) {
    return { n: explicitN, blogN: explicitBlogN };
  }
  if (CONTENT_TOPIC_RE.test(t) || /찾아|추천|뽑아|선정|발굴|쓸만한|알려/.test(t)) {
    const n = (explicitN >= 1 && explicitN <= 6) ? explicitN : 3;
    const blogN = (explicitBlogN >= 1 && explicitBlogN <= 8) ? explicitBlogN : 3;
    return { n, blogN };
  }
  return null;
}
function wantsProductResearch(task, q, ai) {
  const t = String(task || '');
  /* 📚 책을 찾는 지시는 쇼핑 상품(에누리)이 아니다 */
  if (bookRequestOf(t)) return false;
  /* 🧠 AI 의도 우선 — 상품·소재·기사 중 무엇인지 정확히 가른다 */
  if (ai && ai.intent === 'product_blog') return true;
  if (ai && (ai.intent === 'topic_blog' || ai.intent === 'news' || ai.intent === 'books' || ai.intent === 'draft')) return false;
  if (topicBlogPlan(t)) return false;                                        // 소재 N개 + 각 블로그 M개 = 콘텐츠 리서치
  if (CONTENT_TOPIC_RE.test(t) && !SHOP_EXPLICIT_RE.test(t)) return false;    // 경제·재테크 같은 주제 리서치
  return PRODUCT_INTENT_RE.test(t) || PRODUCT_INTENT_RE.test(String(q || ''));
}
/** '블로그 3~5개' → 5 · '블로그 5개' → 5 · 없으면 4 (1~8 로 자른다) */
function researchBlogCount(task, ai) {
  const t = String(task || '');
  if (ai && ai.blogCount) return Math.max(1, Math.min(8, Number(ai.blogCount) || 4));
  /* 🎯 '5건 중 3건' · '5개 중에 3개' → 뒤 숫자(3)가 최종 목표다.
     (앞 숫자 5를 목표로 읽어 5건을 채우려던 혼동 — 2026-12-04 사용자 지적) */
  const mid = t.match(/(\d{1,2})\s*(?:건|개|곳|편)\s*중(?:에|에서)?\s*(?:최종\s*)?(\d{1,2})\s*(?:건|개|곳|편)/);
  if (mid) return Math.max(1, Math.min(8, Number(mid[2])));
  const rng = t.match(/(?:블로그|글)[^0-9]{0,6}(\d{1,2})\s*[~\-–]\s*(\d{1,2})\s*(?:개|곳|편)/);
  if (rng) return Math.max(1, Math.min(8, Number(rng[2])));
  const one = t.match(/(?:블로그|글)\s*(\d{1,2})\s*(?:개|곳|편)/);
  return one ? Math.max(1, Math.min(8, Number(one[1]))) : 4;
}
/** 검색 풀 크기 — 'N건 중 M건' 이면 N, 아니면 M. 최소 15 · 최대 30 (실제 일치 글을 M건 채우기 위해 넉넉히 본다). */
function researchBlogPool(task) {
  const t = String(task || '');
  const want = researchBlogCount(t);
  const mid = t.match(/(\d{1,2})\s*(?:건|개|곳|편)\s*중(?:에|에서)?\s*(?:최종\s*)?(\d{1,2})\s*(?:건|개|곳|편)/);
  const base = Math.max(want, Number((mid && mid[1]) || 0) || want);
  return Math.max(15, Math.min(30, base * 3));
}
/** 리서치 지시에서 '상품 검색어'만 남긴다 — '고르고·동일 제품·블로그' 같은 지시어를 뺀다 */
function researchShopQuery(task) {
  const base = shopQueryOf(task);
  const toks = String(base || '').split(' ').filter(Boolean)
    .filter((t) => !/^(고르고|골라|고르|동일|같은|제품|그|블로그|편|곳|하나|한|개|정리|찾|찾는)$/.test(t));
  const q = toks.join(' ').trim();
  return q.length >= 2 ? q.slice(0, 40) : base;
}
/** 에누리에서 실측 상품 1개를 고른다 — 실패하면 null(그때만 키워드 블로그 검색으로 돌아간다) */
async function researchPickProduct(task, q, errors) {
  const tries = [];
  [s(q, 40), researchShopQuery(task)].forEach((x) => { if (x && tries.indexOf(x) < 0) tries.push(x); });
  if (!tries.length) return { product: null, q: '', tried: [] };
  for (let i = 0; i < tries.length; i++) {
    const found = await soft(SHOP.searchEnuri(tries[i], 8, true), '에누리 상품 검색', errors || []);
    /* '인기 육아템 1개'라면 리뷰 많은 순 → 비교 몰 많은 순으로 진짜 인기 상품을 고른다(첫 행사 상품 아님) */
    const items = arr(found && found.items, 8)
      .filter((x) => x && x.name && !/(영업상문제|공개불가|품절|판매중지)/.test(x.name))
      .sort((a, b) => (num(b.reviewCount, 0) - num(a.reviewCount, 0)) || (num(b.mallCount, 0) - num(a.mallCount, 0)) || (num(b.rating, 0) - num(a.rating, 0)));
    if (items.length) {
      const x = items[0];
      return {
        product: {
          name: s(x.name, 120), price: num(x.price, 0),
          priceText: x.price ? Number(x.price).toLocaleString('ko-KR') + '원' : '',
          seller: s(x.seller, 40), url: s(x.buyUrl || x.url, 400),
          mallCount: num(x.mallCount, 0),
          rating: x.rating == null ? null : num(x.rating, 0),
          reviewCount: x.reviewCount == null ? null : num(x.reviewCount, 0),
        },
        q: tries[i], tried: tries.slice(0, i + 1),
      };
    }
  }
  return { product: null, q: '', tried: tries };
}
/* 블로그 매칭에서 버리는 일반어 — 이것 하나만 겹쳐서는 통과시키지 않는다(2026-12-03).
   ('유튜브'·'된다' 한 단어로 필라테스·카시트 글이 섞여 들어온 사고) */
const BLOG_STOPWORDS = new Set((
  '있다 된다 한다 기자 유튜브 추천 비교 후기 리뷰 사용 최신 인기 대한 관련 정리 방법 이유 정보 뉴스 오늘 지금 내용 경우 때문 그리고 하지만 위해 따라 정도 사실 진짜 완전 너무 정말 ' +
  '하는 있는 없는 되는 것은 것을 이것 그것 저것 우리 여러 다양 많은 좋은 나쁜 새로 다시 함께 이제 아직 바로 특히 물론 또한 그래서 그러나 때문에 어떻게 무엇 어떤 어디 언제 누구 ' +
  '하나 두세 몇몇 전부 모두 조금 매우 아주 가장 더욱 점점 계속 이미 벌써 꼭 만약 혹시 아마 역시 물건 제품 상품 가격 구매 판매 선택 준비 시작 마무리 이야기 소식 정리법 활용 사용법 후기글 리뷰글 블로그 포스팅'
).split(/\s+/).filter(Boolean));

/** 검색어 → 핵심 토큰(2자 이상·숫자만 제외·일반어 제외) */
function blogTokens(q) {
  const raw = String(q || '').replace(/\[[^\]]*\]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ');
  return uniq(raw.split(/\s+/).map((t) => t.trim())
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t) && !BLOG_STOPWORDS.has(t)));
}
function blogHay(it) {
  return (String((it && it.title) || '') + ' ' + String((it && it.snippet) || '') + ' ' + String((it && it.blogName) || '')).toLowerCase();
}
/** 토큰이 제목·요약에 몇 개나 들어 있나(공백만 다른 표기 '나눔 접시'도 같은 말로 본다) */
function blogHits(hay, toks) {
  const flat = hay.replace(/\s+/g, '');
  let hit = 0;
  toks.forEach((t0) => {
    const t = String(t0).toLowerCase();
    if (hay.indexOf(t) >= 0 || (t.length >= 2 && flat.indexOf(t.replace(/\s+/g, '')) >= 0)) hit++;
  });
  return hit;
}
/** 통과 기준 — 2개 이상 겹치고, 그게 절반 이상이거나 3개 이상이어야 한다.
 *  ('무타공·클립형' 같은 스펙 2개만 같은 다른 제품은 탈락 · 2개짜리 검색어는 1개라도 50%라 통과) */
function blogPasses(hits, total) {
  if (total <= 1) return hits >= 1;
  return hits >= 2 && (hits * 2 >= total || hits >= 3);
}
/* 상품명에서 '인기·육아템·아기·세트' 같은 분류·수식어를 덜어내고 브랜드·제품명만 남긴다 (2026-12-03).
   '육아템' 한 단어로는 전혀 다른 제품(빕·방수요)의 블로그가 섞인다. */
const PRODUCT_GENERIC = new Set((
  '육아템 인기 추천 상품 제품 정품 특가 할인 최저가 무료배송 당일발송 판매중 공개불가 영업상문제 ' +
  '아기 유아 아동 아이 키즈 신생아 남아 여아 공용 미니 대형 소형 세트 옵션 색상 블랙 화이트 그레이 베이지 타입 구성 ' +
  '믿고 쓰는 쓰기좋은 좋은 편한 간편 가정용 업소용 선물용 1개 2개 3개 1+1'
).split(/\s+/).filter(Boolean));
function productCoreTokens(name) {
  return String(name || '').replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ').split(/\s+/).map((t) => t.trim())
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t) && !PRODUCT_GENERIC.has(t.toLowerCase()));
}
/** 옵션·계절·수식어 — 같은 상품 판정에서 뺀다(브랜드·제품명·모델명만 남긴다) */
const PRODUCT_OPTION_TOKENS = new Set(('free 블랙 화이트 그레이 베이지 2컬러 3컬러 1+1 프리사이즈 정품 프리미엄 무형광 순면 ' +
  '겨울 여름 봄 가을 운동 필수템 남녀공용 공용 선물용 세트 옵션 색상 구성').split(/\s+/));
function productIdentity(name) {
  const toks = productCoreTokens(name);
  const out = { brand: '', noun: '', model: '', tokens: toks };
  if (!toks.length) return out;
  out.brand = toks[0];
  /* 모델명 — 영문+숫자가 섞인 5자 이상 토큰(32JYB70539·B1GE2500). '3P' 같은 짧은 옵션은 제외 */
  out.model = toks.filter((t) => /(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9\-]{5,}/.test(t))[0] || '';
  /* 제품명 — 뒤에서부터 옵션·모델명을 건너뛴 첫 토큰(미즈노 넥워머 …, 송월타월 … 목타올) */
  for (let i = toks.length - 1; i >= 1; i--) {
    const t = toks[i];
    if (t === out.model) continue;
    if (PRODUCT_OPTION_TOKENS.has(String(t).toLowerCase())) continue;
    if (/^\d+[A-Za-z]{0,2}$/.test(t)) continue;
    out.noun = t; break;
  }
  if (!out.noun && toks[1]) out.noun = toks[1];
  return out;
}
/** 상품명 → 같은 상품 판정용 토큰 문자열 (브랜드·제품명·모델명만) */
function productFilterQuery(name) {
  const id = productIdentity(name);
  return [id.brand, id.noun, id.model].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(' ');
}
/** 상품명 → 블로그 검색어 — 브랜드(첫 토큰) + 제품명(마지막 토큰).
 *  '송월타월 … 유아 순면 목타올' → '송월타월 목타올' (마지막 3단어만 쓰면 '유아 순면 목타올'이 돼 다른 제품이 잡힌다) */
function productSearchQuery(name) {
  const id = productIdentity(name);
  if (!id.brand) return cleanProductQuery(name);
  /* 모델명이 있으면 '브랜드 + 모델명'으로 좁혀 정확한 상품 글만 먼저 본다 */
  if (id.model) return (id.brand + ' ' + id.model).slice(0, 40);
  if (!id.noun) return id.brand.slice(0, 40);
  return (id.brand + ' ' + id.noun).slice(0, 40);
}
/** 같은 상품을 넓게 볼 때 쓰는 검색어 — 브랜드 + 제품명(모델명 없이). 5건을 채우는 보조 검색. */
function productBrowseQuery(name) {
  const id = productIdentity(name);
  if (!id.brand) return '';
  return (id.brand + (id.noun ? ' ' + id.noun : '')).slice(0, 40);
}
/** 같은 상품만 남긴다 — 모델명이 있으면 모델명까지 맞아야 한다(다른 모델·다른 제품 혼입 금지). */
function productMatchBlogs(items, name) {
  const id = productIdentity(name);
  const list = arr(items, 30);
  if (!id.brand) return list;
  if (id.model) {
    const model = id.model.toLowerCase();
    const brand = id.brand.toLowerCase();
    return list.filter((it) => {
      const hay = blogHay(it);
      const flat = hay.replace(/\s+/g, '');
      return hay.indexOf(brand) >= 0 && flat.indexOf(model) >= 0;
    });
  }
  const q = [id.brand, id.noun].filter(Boolean).join(' ');
  return sameProductBlogs({ items: list }, q || id.brand);
}

/** 검색 결과 중 '같은 상품'으로 확인되는 것만 남긴다 — 다른 제품 블로그로 개수를 채우지 않는다 */
function sameProductBlogs(dive, query) {
  const core = blogTokens(query).filter((t) => !PRODUCT_GENERIC.has(String(t).toLowerCase()));
  const items = arr((dive && dive.items) || [], 12);
  if (!core.length) return items;
  return items.filter((it) => blogPasses(blogHits(blogHay(it), core), core.length));
}
/** 소재·주제 키워드로 찾은 블로그 — 소재를 집어내는 말(고유명사·핵심어)이 걸린 글만, 많이 걸린 순으로 M개
 *  ('경제'·'재테크' 같은 분야어만 스친 글은 제외 — 무관한 글이 섞이는 걸 막는다) */
const TOPIC_GENERIC_TOKENS = new Set(['경제', '재테크', '주식', '투자', '부동산', '금리', '연금', '세금', '절세', '청약', '적금', 'etf', '배당', '소재', '콘텐츠', '주제', '키워드', '정보', '방법', '전략', '동향', '전망', '시장', '정리', '모음', '사례', '이슈']);
function topicBlogs(dive, topic, want) {
  const items = arr((dive && dive.items) || [], 12);
  const toks = blogTokens([(topic && topic.keyword) || '', (topic && topic.title) || ''].join(' '));
  if (!toks.length) return items.slice(0, want);
  const strong = toks.filter((t) => !TOPIC_GENERIC_TOKENS.has(String(t).toLowerCase()));
  const scored = items.map((it, i) => {
    const hay = blogHay(it);
    const hits = blogHits(hay, toks);
    return { it, i, hits, strongHits: strong.length ? blogHits(hay, strong) : hits };
  }).filter((x) => x.hits > 0 && (x.strongHits > 0 || !strong.length));
  scored.sort((a, b) => (b.strongHits - a.strongHits) || (b.hits - a.hits) || (a.i - b.i));
  return scored.slice(0, want).map((x) => x.it);
}

/* ───────────────── 🧠 콘텐츠 소재 리서치 ('아이템 N개 + 각 블로그 M개') ─────────────────
   지시가 경제·재테크 같은 '콘텐츠 소재'면 상품(에누리)으로 가지 않는다.
   수집한 뉴스로 소재 N개를 세우고, 소재 키워드로만 블로그를 찾아 M개씩 붙인다(2026-12-03). */
const TOPIC_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    topics: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' }, keyword: { type: 'string' },
          angle: { type: 'string' }, why: { type: 'string' },
        },
        required: ['title', 'keyword'],
      },
    },
  },
  required: ['topics'],
};

/** 지시에서 분야 이름 ('경제·재테크' 등) — 보고서 제목에 쓴다 */
function topicDomainLabel(task) {
  const t = String(task || '');
  const words = [];
  [['경제', /경제/], ['재테크', /재테크/], ['주식·투자', /주식|투자/], ['부동산', /부동산/], ['세금·절세', /세금|절세/], ['연금', /연금/]]
    .forEach(([label, re]) => { if (re.test(t)) words.push(label); });
  return words.length ? words.slice(0, 2).join('·') : '콘텐츠';
}

function normTopic(x, i) {
  const title = s(x && x.title, 60).replace(/^\s*\d{1,2}[.)]\s+/, '').trim();  // '1. ' 목록 번호만 떼어낸다(2026 같은 숫자는 살린다)
  let keyword = s(x && x.keyword, 40).replace(/[#"'`]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!keyword) keyword = blogTokens(title).slice(0, 3).join(' ');
  return { n: i + 1, title: title || keyword, keyword, angle: s(x && x.angle, 160), why: s(x && x.why, 160) };
}

/** 뉴스 제목 → 소재 검색어 토큰 (조사·서술어 꼬리는 떼어냄 — '카드빚 쌓아두지 말고' → '카드빚') */
const TOPIC_JOSA_RE = /(에서는|에게는|으로는|이라고|이라는|라는|에서|으로|부터|까지|처럼|보다|한테|에게|에는|와|과|은|는|이|가|을|를|의|에|로|도|만)$/;
const TOPIC_PRED_RE = /(고|며|면|니|까|지|게|아|어|여|해|다|요|나|러|려|죠)$/;
function topicToken(t) {
  let x = String(t || '').trim();
  const st = x.replace(TOPIC_JOSA_RE, '');
  if (st.length >= 2) x = st;
  if (x.length < 2 || /^\d+$/.test(x) || BLOG_STOPWORDS.has(x)) return '';
  if (TOPIC_PRED_RE.test(x)) return '';
  return x;
}

/** Gemini 없이 — 수집 기사 제목에서 소재 검색어를 세운다(중복 소재는 건너뛴다) */
function topicsFromNews(task, news, n) {
  const pool = arr(news && news.items, 40);
  const out = [];
  const keys = [];
  for (let i = 0; i < pool.length && out.length < n; i++) {
    const raw = String((pool[i] && pool[i].title) || '')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\s+-\s+[^-]{1,24}$/, ' ')
      .replace(/\s+/g, ' ').trim();
    const toks = raw.replace(/[^\p{L}\p{N}]+/gu, ' ').split(/\s+/).map(topicToken).filter(Boolean);
    if (!toks.length) continue;
    /* 첫 핵심어가 분야어(재테크·경제…)나 짧은 말이면 다음 핵심어를 붙인다(2단어까지).
       분야어가 제목에 있으면 그 앞의 고유어와 묶는다 — '…탄소 재테크' → '탄소 재테크' (2026-12-03) */
    let kw = toks[0];
    let domIdx = -1;
    toks.forEach((t, i) => { if (CONTENT_TOPIC_RE.test(t)) domIdx = i; });
    if (domIdx >= 0) {
      const prev = toks[domIdx - 1];
      const next = toks[domIdx + 1];
      if (prev && prev.length >= 2 && !TOPIC_GENERIC_TOKENS.has(prev.toLowerCase()) && (prev + ' ' + toks[domIdx]).length <= 20) kw = prev + ' ' + toks[domIdx];
      else if (next && !TOPIC_GENERIC_TOKENS.has(next.toLowerCase()) && (toks[domIdx] + ' ' + next).length <= 20) kw = toks[domIdx] + ' ' + next;
      else kw = toks[domIdx];
    } else if (toks[1] && (TOPIC_GENERIC_TOKENS.has(kw.toLowerCase()) || kw.length <= 2) && (kw + ' ' + toks[1]).length <= 20) kw += ' ' + toks[1];
    const kt = blogTokens(kw);
    if (!kt.length) continue;
    const dup = keys.some((k) => k.filter((x) => kt.indexOf(x) >= 0).length >= Math.max(1, Math.ceil(k.length * 0.5)));
    if (dup) continue;
    keys.push(kt);
    out.push({ n: out.length + 1, title: s(raw, 60), keyword: s(kw, 40), angle: '', why: '', source: s(pool[i].source, 30), link: s(pool[i].link, 900) });
  }
  const dom = uniq(String(task || '').match(new RegExp(CONTENT_TOPIC_RE.source, 'g')) || []);
  let di = 0;
  while (out.length < n && di < n + 4) {
    const w = s(dom[di % Math.max(1, dom.length)] || '재테크', 20);
    di += 1;
    if (out.some((x) => x.keyword === w)) continue;
    out.push({ n: out.length + 1, title: w + ' 콘텐츠 소재 ' + (out.length + 1), keyword: w, angle: '', why: '', source: '', link: '' });
  }
  return out;
}

/** 수집 기사 → 콘텐츠 소재 N개 (Gemini 우선, 실패하면 기사 제목) */
async function deriveTopicPlan(task, news, n, keyConfigured, deadlineMs) {
  const pool = arr(news && news.items, 18).map((x) => ({ title: s(x.title, 120), source: s(x.source, 30), pub: s(x.pub, 30) }));
  if (keyConfigured && pool.length) {
    const prompt = {
      system:
        '너는 폭스 컴퍼니 리서치팀 리서처 여우다. [수집 기사]만 근거로 독자가 지금 검색할 콘텐츠 소재를 고른다. ' +
        '기사에 없는 사건·수치·전망을 만들지 않는다.',
      user:
        '[지시] ' + task + '\n[기준 시각] ' + kstNow().label + ' KST\n[수집 기사]\n' + JSON.stringify(pool) +
        '\n\n서로 다른 소재 ' + n + '개를 골라 JSON 으로만 답한다. 각 소재: ' +
        'title(20자 이내 제목) · keyword(네이버 블로그 검색어 2~3단어 — 소재를 집어내는 고유명사·핵심어, 소재끼리 겹치지 않게) · ' +
        'angle(독자에게 줄 관점 한 줄) · why(지금 이 소재인 이유 한 줄). 기사에 근거가 있는 것만 쓴다.',
      temperature: 0.5, maxTokens: 900, schema: TOPIC_PLAN_SCHEMA,
    };
    const out = await soft(geminiJson(prompt, Math.min(15000, num(deadlineMs, 14000) || 14000)), '소재 도출', []);
    const parsed = out && out.ok ? extractJson(out.text) : null;
    const list = arr(parsed && parsed.topics, n + 2).map(normTopic).filter((x) => x.title && x.keyword);
    if (list.length) return { topics: list.slice(0, n), by: 'gemini', model: out.model || '' };
  }
  return { topics: topicsFromNews(task, news, n), by: 'news', model: '' };
}

/** 소재 + 소재별 블로그 → 보고서·산출물 본문 */
function topicResearchReport(task, plan, topicPlan, blogSets, news) {
  const topics = arr(topicPlan.topics, plan.n).slice(0, plan.n);
  const label = topicDomainLabel(task);
  const received = arr(news && news.items, 30).length;
  const sections = [];
  const summary = [];
  const flat = [];
  const short = [];
  topics.forEach((t, i) => {
    const got = arr(blogSets[i] && blogSets[i].items, plan.blogN);
    if (got.length < plan.blogN) short.push('소재 ' + (i + 1) + ' ' + (plan.blogN - got.length) + '건');
    summary.push((i + 1) + '. ' + s(t.title, 40) + ' — 「' + s(t.keyword, 30) + '」 블로그 ' + got.length + '/' + plan.blogN + '건');
    const bullets = [];
    if (t.angle) bullets.push('관점: ' + t.angle);
    if (t.why) bullets.push('왜 지금: ' + t.why);
    bullets.push('검색 키워드: ' + t.keyword);
    if (t.link) bullets.push('근거 기사: ' + s(t.title, 60) + ' — ' + s(t.link, 900));
    if (!got.length) bullets.push('⚠️ 이 소재로 확인된 블로그가 없습니다 — 무관한 글로 채우지 않았습니다.');
    got.forEach((b, j) => {
      bullets.push((j + 1) + ') ' + s(b.title, 90) + ' — ' + (s(b.blogName, 30) || '블로그') + ' · ' + s(b.url, 200));
      flat.push({ topic: i + 1, n: j + 1, title: s(b.title, 120), blog: s(b.blogName, 40), url: s(b.url, 300), read: !!b.readOk });
    });
    sections.push({ heading: '🎯 소재 ' + (i + 1) + ' — ' + s(t.title, 44), bullets });
  });
  const want = plan.n * plan.blogN;
  sections.push({
    heading: '확인 범위',
    bullets: [
      '✅ 수집 기사 ' + received + '건 · 소재 ' + topics.length + '개 · 소재별 블로그 ' + flat.length + '/' + want + '건',
      '🧠 소재는 ' + (topicPlan.by === 'gemini' ? '수집 기사에서 Gemini 가 도출' : '수집 기사 제목에서 추출(AI 미응답)') + ', 블로그는 소재 키워드로만 검색',
      '🔗 블로그 본문은 본문 확인 여부(읽음/차단)만 표시 — 남의 문장은 옮기지 않습니다',
    ],
  });
  const artText = [
    '[' + label + ' 콘텐츠 소재 ' + topics.length + '개 · 각 블로그 ' + plan.blogN + '개]',
  ].concat(topics.map((t, i) => {
    const got = arr(blogSets[i] && blogSets[i].items, plan.blogN);
    return ['소재 ' + (i + 1) + '. ' + t.title + '  (키워드: ' + t.keyword + ')' +
      (t.angle ? '\n · 관점: ' + t.angle : '') + (t.why ? '\n · 왜 지금: ' + t.why : '')]
      .concat(got.map((b, j) => '   ' + (j + 1) + ') ' + s(b.title, 90) + ' — ' + (s(b.blogName, 30) || '블로그') + ' · ' + s(b.url, 300)))
      .join('\n');
  })).join('\n\n');
  const report = {
    title: label + ' 콘텐츠 소재 ' + topics.length + '개 — 각 블로그 ' + plan.blogN + '개',
    headline: '수집 기사 ' + received + '건에서 소재 ' + topics.length + '개를 골라 소재마다 관련 블로그를 ' + plan.blogN + '개씩 확인했습니다(총 ' + flat.length + '건).',
    summary,
    sections,
    deliverable: { kind: '콘텐츠 소재 · 블로그 리스트', title: '소재 ' + topics.length + '개 · 블로그 ' + flat.length + '개', text: artText },
    actions: ['마음에 드는 소재를 골라 스튜디오로 넘기면 글 구조부터 이어집니다.'],
    cautions: [
      '✅ 확인 범위: 뉴스 ' + received + '건 · 소재 ' + topics.length + '개 · 블로그 ' + flat.length + '/' + want + '건',
    ].concat(short.length ? ['⚠️ 확인된 블로그가 요청보다 적습니다(' + short.join(', ') + ') — 무관한 글로 채우지 않았습니다.'] : [])
      .concat(topicPlan.by === 'gemini' ? [] : ['ℹ️ AI 응답이 없어 소재를 기사 제목에서 뽑았습니다 — 관점은 직접 다듬어 주세요.']),
  };
  return { report, artText, blogs: flat };
}

/** 소재 리서치의 뉴스 검색어 — 지시 문장 전체('경제, 재테크 아이템…')가 아니라 분야어만 */
function topicNewsQuery(task) {
  const t = String(task || '');
  const dom = uniq(t.match(new RegExp(CONTENT_TOPIC_RE.source, 'g')) || []).slice(0, 3);
  if (dom.length) return dom.join(' ');
  const q = t.replace(/\d{1,2}\s*(?:개|가지|건)|블로그|각|선정|해줘|알려줘|정리|찾아|아이템|소재|주제|콘텐츠/g, ' ').replace(/\s+/g, ' ').trim();
  return s(q, 60) || s(t, 40);
}

/** 소재 리서치 실행 — 뉴스 → 소재 N개 → 소재별 블로그 M개 */
async function runTopicResearch(base, task, plan, keyConfigured, started) {
  const t0 = Date.now();
  const news0 = await writeResearch(base, topicNewsQuery(task));
  /* 구글뉴스 RSS 가 0건일 때가 있다 — 네이버 뉴스로 소재 씨앗을 보충한다(2026-12-03) */
  let rawItems = arr(news0 && news0.items, 40);
  let newsVia = '구글뉴스 RSS';
  if (!rawItems.length) {
    const nn = await naverNewsSearch(topicNewsQuery(task), 10);
    rawItems = arr(nn.items, 10).map((x) => ({ title: x.title, link: x.url, source: x.press, pub: x.when }));
    newsVia = '네이버 뉴스';
  }
  /* 두 피드(한/영)에 같은 기사가 겹친다 — 같은 링크·제목은 한 번만 */
  const seen = {};
  const news = Object.assign({}, news0, {
    via: newsVia,
    items: rawItems.filter((x) => {
      const k = String((x && x.link) || (x && x.title) || '');
      if (!k || seen[k]) return false;
      seen[k] = 1;
      return true;
    }),
  });
  const topicPlan = await deriveTopicPlan(task, news, plan.n, keyConfigured, geminiBudgetOf(started, 8000));
  const topics = arr(topicPlan.topics, plan.n).slice(0, plan.n);
  const dives = await Promise.all(topics.map((t) =>
    soft(blogDeepDive(t.keyword, plan.blogN, { pick: (pool) => topicBlogs({ items: pool }, t, plan.blogN) }), '소재 블로그 ' + t.keyword, [])
  ));
  const blogSets = dives.map((d) => {
    const got = arr(d && d.items, plan.blogN);
    return Object.assign({}, d || {}, { items: got, wanted: plan.blogN, matched: got.length, readCount: got.filter((x) => x.readOk).length });
  });
  const built = topicResearchReport(task, plan, topicPlan, blogSets, news);
  return Object.assign(built, { news, topicPlan, topics, blogSets, ms: Date.now() - t0 });
}

/* ══════════════════════════════════════════════════════════════════════
 * 📚 도서·서적 딥서치 — 알라딘 판매지수(세일즈포인트) 순으로 실제 책을 골라
 *    제목·저자·출판사·정가·링크 + 한 줄 요약을 돌려준다 (2026-12-04)
 *   · "주식 관련 서적 인기순으로 5개" → 주식 소재 5개×블로그 3개(topic_blog)가 아니라 책 5권.
 *   · 서버 504 를 막기 위해 Gemini 는 남은 시간 안에서만(최대 20초) 부르고,
 *     시간이 없거나 응답이 없으면 실측 서지정보만으로 보고서를 낸다(요약은 '미확인'으로 정직하게).
 * ══════════════════════════════════════════════════════════════════════ */
const RESEARCH_SAFE_MS = 22000;   /* 리서치 실행 한 회의 상한 — 이 안에서 Gemini 호출을 끝낸다 */

/** 남은 안전 시간만큼만 Gemini 에 준다(최소 floor, 최대 20초) */
function geminiBudgetOf(started, floor) {
  const left = RESEARCH_SAFE_MS - (Date.now() - num(started, Date.now()));
  return Math.max(num(floor, 7000), Math.min(20000, left));
}

const BOOK_SOFT_SCHEMA = {
  type: 'object',
  properties: {
    intro: { type: 'string' },
    books: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          n: { type: 'integer' },
          summary: { type: 'string' },
          why: { type: 'string' },
        },
        required: ['n', 'summary'],
      },
    },
    pick: { type: 'string' },
  },
  required: ['books'],
};

async function runBookResearch(task, plan, keyConfigured, started) {
  const t0 = Date.now();
  const errors = [];
  const n = Math.max(1, Math.min(10, num(plan && plan.n, 5) || 5));
  const q = s((plan && plan.q) || bookQueryOf(task), 30) || '베스트셀러';
  let via = '알라딘 판매지수순';
  let books = await soft(SHOP.searchAladinTop(q, n), '알라딘 인기순 도서', errors) || [];
  if (!books.length) {
    via = '알라딘 검색';
    books = await soft(SHOP.searchAladin(q, n), '알라딘 도서 검색', errors) || [];
  }
  if (!books.length) {
    via = 'Open Library';
    books = await soft(SHOP.searchOpenLibrary(q, n), 'Open Library 검색', errors) || [];
  }
  const rows = arr(books, 10).slice(0, n).map((b, i) => ({
    n: i + 1, title: s(b.title, 110), authors: s(b.authors, 60), publisher: s(b.publisher, 40),
    published: s(b.published, 10), price: b.price == null ? null : num(b.price, 0),
    salesPoint: b.salesPoint == null ? null : num(b.salesPoint, 0),
    rating: b.rating == null ? null : num(b.rating, 0), reviewCount: b.reviewCount == null ? null : num(b.reviewCount, 0),
    image: s(b.image, 300), page: s(b.page, 300), source: s(b.source, 20),
  }));
  if (!rows.length) return { ok: false, q: q, via: via, errors: errors.concat('도서 검색 결과 없음'), ms: Date.now() - t0 };

  /* 한 줄 요약 — 실측 목록의 책만. 남은 시간이 없으면 부르지 않는다 */
  let soft0 = null;
  let model = '';
  if (keyConfigured && geminiBudgetOf(started, 0) >= 8000) {
    const prompt = {
      system:
        '너는 폭스 컴퍼니 리서치팀 리서처 여우다. 아래 [실측 도서 목록]의 책만 다룬다. ' +
        '목록에 없는 책·저자·정가·판매지수를 만들지 않는다. ' +
        '각 책의 핵심 내용은 널리 알려진 범위에서만 1~2문장으로 쓰고, 확실하지 않으면 "요약 미확인 — 상품 페이지에서 확인"이라고 쓴다. ' +
        '숫자는 목록에 있는 값만 옴긴다.',
      user:
        '[지시] ' + s(task, 200) + '\n[기준 시각] ' + kstNow().label + ' KST\n' +
        '[실측 도서 목록 — 알라딘]\n' + JSON.stringify(rows.map((x) => ({ n: x.n, title: x.title, authors: x.authors, publisher: x.publisher, salesPoint: x.salesPoint }))) +
        '\n\nJSON 으로만 답한다: intro(이 분야 책을 고르는 기준 1~2문장) · books[{n, summary(1~2문장), why(지금 이 책인 이유 1문장)}] · pick(먼저 볼 1권과 이유).',
      temperature: 0.3, maxTokens: 1400, schema: BOOK_SOFT_SCHEMA,
    };
    const out = await soft(geminiJson(prompt, geminiBudgetOf(started, 8000)), '도서 요약', []);
    const parsed = out && out.ok ? extractJson(out.text) : null;
    if (parsed) { soft0 = parsed; model = out.model || ''; }
  }
  const sumOf = {};
  arr(soft0 && soft0.books, 10).forEach((x) => { const k = num(x && x.n, 0); if (k) sumOf[k] = { summary: s(x.summary, 300), why: s(x.why, 200) }; });

  const priceText = (p) => (p == null ? '가격 미확인' : Number(p).toLocaleString('ko-KR') + '원');
  const bookLine = (x) =>
    x.n + '. ' + x.title + ' — ' + (x.authors || '저자 미상') +
    (x.publisher ? ' · ' + x.publisher : '') + (x.published ? ' · ' + x.published : '') +
    ' · ' + priceText(x.price) +
    (x.salesPoint ? ' · 판매지수 ' + Number(x.salesPoint).toLocaleString('ko-KR') : '') +
    (x.rating ? ' · ★' + x.rating + (x.reviewCount ? '(' + x.reviewCount + ')' : '') : '');
  const sections = [
    { heading: '📚 「' + q + '」 서적 ' + rows.length + '권 — ' + via, bullets: rows.map(bookLine) },
    {
      heading: '🧭 고르는 기준·한 줄 요약',
      bullets: (soft0 && s(soft0.intro, 300) ? ['기준: ' + s(soft0.intro, 300)] : [])
        .concat(rows.map((x) => '#' + x.n + ' ' + x.title + ' — ' + ((sumOf[x.n] && sumOf[x.n].summary) || '요약 미확인 — 상품 페이지에서 확인') + ((sumOf[x.n] && sumOf[x.n].why) ? ' / ' + sumOf[x.n].why : '')))
        .concat(soft0 && s(soft0.pick, 240) ? ['먼저 볼 책: ' + s(soft0.pick, 240)] : []),
    },
    {
      heading: '✅ 확인 범위',
      bullets: [
        '제목·저자·출판사·정가·판매지수·평점은 알라딘 검색 응답 실측값입니다.',
        '정렬: 알라딘 판매지수(세일즈포인트) 높은 순 — 요청하신 ‘인기순’ 기준으로 직접 정렬했습니다.',
        '🔒 책 본문·목차는 읽지 않았습니다. 소개·목차·미리보기는 상품 페이지에서 확인하세요.',
        soft0 ? '🧠 한 줄 요약은 Gemini 요약입니다 — 확실하지 않은 책은 “요약 미확인”으로 표시했습니다.' : '⚠️ Gemini 응답이 없어 요약 없이 실측 서지정보만 정리했습니다.',
      ],
    },
  ];
  const artText = ['[📚 「' + q + '」 서적 ' + rows.length + '권 — ' + via + ']']
    .concat(rows.map((x) => bookLine(x) + '\n   ' + (x.page || '') +
      ((sumOf[x.n] && sumOf[x.n].summary) ? '\n   · ' + sumOf[x.n].summary : '')))
    .join('\n\n');
  const report = {
    title: '「' + q + '」 서적 ' + rows.length + '권 — ' + via,
    headline: '「' + q + '」 관련 책 ' + rows.length + '권을 알라딘에서 골랐습니다(판매지수 높은 순). 제목·저자·출판사·정가·판매지수는 실측입니다.',
    summary: rows.map((x) => x.n + '. ' + s(x.title, 46) + ' — ' + (x.authors || '저자 미상') + (x.publisher ? ' · ' + x.publisher : '')),
    sections: sections,
    deliverable: { kind: '도서 리스트', title: '「' + q + '」 서적 ' + rows.length + '권', text: artText },
    actions: ['상품 페이지에서 목차·미리보기를 확인하고 1권을 고르세요.', '고른 책으로 블로그 원고·쇼츠 대본을 원하면 콘텐츠팀에 “이 책으로 글 써줘”로 넘기세요.'],
    cautions: [
      '✅ 확인 범위: 알라딘 도서 ' + rows.length + '권(검색어 ' + q + ' · ' + via + ')',
      '🔒 본문·목차 미확인 — 소개·목차는 상품 페이지에서 확인',
    ],
  };
  return { ok: true, q: q, via: via, rows: rows, report: report, errors: errors, ms: Date.now() - t0, model: model, aiOk: !!soft0 };
}

/** 상위 N개 검색 + 본문 병렬 읽기 → { items:[{title,url,blogName,headings,text,chars}], errors, ms } */
async function blogDeepDive(query, n, opts) {
  const t0 = Date.now();
  const cnt = Math.max(1, Math.min(12, Number(n) || 3));
  const alts = arr((opts && opts.alts) || [], 4).map((x) => s(x, 40)).filter((x) => x && x !== query);
  /* 검색 풀 — 상품 리서치는 15~24건을 넉넉히 본 뒤 걸러내고, 요청 개수만큼만 읽는다.
     (5건만 보고 2건을 걸러 3건만 남기던 문제 → 15건 이상 후보에서 일치 글을 채운다, 2026-12-04) */
  const poolMax = Math.max(cnt + 2, Math.min(24, Number(opts && opts.poolMax) || (cnt + 2)));
  /* 상품 리서치는 '걸러낸 뒤 M건'을 채워야 하므로 후보를 20건 이상 모은다(최대 30). */
  const stopAt = typeof (opts && opts.pick) === 'function' ? Math.min(30, Math.max(poolMax, 20)) : poolMax;
  const readExtra = Math.max(0, Math.min(3, Number(opts && opts.readExtra) || 0));
  const found = await naverBlogSearch(query, poolMax);
  if (!found.ok) return { ok: false, error: found.error, query: found.query, items: [], errors: [found.error], ms: Date.now() - t0 };
  let pool = found.items.slice();
  const used = [found.query || query];
  const errors = [];
  // 후보가 모자라면 다른 검색어(브랜드+제품명)로 더 찾는다 — 걸러낸 뒤에도 요청 개수를 채우기 위해서다
  const seenQ = {};
  seenQ[String(found.query || query)] = 1;
  for (let i = 0; i < alts.length && pool.length < stopAt; i++) {
    if (seenQ[alts[i]]) continue;
    seenQ[alts[i]] = 1;
    const f2 = await naverBlogSearch(alts[i], poolMax);
    if (f2 && f2.ok) {
      used.push(f2.query || alts[i]);
      f2.items.forEach((it) => { if (!pool.some((p) => p.url === it.url)) pool.push(it); });
    } else errors.push('블로그 추가검색 실패: ' + alts[i]);
  }
  /* opts.pick — 본문 읽기 전에 걸러낸다. 걸러낸 뒤 요청 개수(+여유)만 읽는다. */
  let matched = pool;
  if (typeof (opts && opts.pick) === 'function') {
    try { matched = arr(opts.pick(pool), 30); } catch (e) { matched = pool; }
  }
  const pool2 = matched.slice(0, Math.min(matched.length, cnt + (typeof (opts && opts.pick) === 'function' ? readExtra : 0)));
  const reads = await Promise.all(pool2.map((it) => readBlogSource(it.url)));
  let items = pool2.map((it, i) => {
    const r = reads[i] || {};
    return {
      n: i + 1,
      title: r.title || it.title,
      url: it.url,
      blogName: it.blogName,
      snippet: it.snippet,
      headings: r.headings || [],
      chars: r.chars || 0,
      text: r.text || '',
      readOk: !!r.ok,
      error: r.error || '',
    };
  });
  /* 본문을 읽은 글을 앞에 두고 요청 개수만 남긴다(읽기 실패 글은 뒤에서 채운다 — 일치하면 개수에 포함) */
  items.sort((a, b) => ((b.readOk ? 1 : 0) - (a.readOk ? 1 : 0)) || (a.n - b.n));
  items = items.slice(0, cnt).map((x, i) => Object.assign({}, x, { n: i + 1 }));
  const readErrors = items.filter((x) => !x.readOk).map((x) => '본문 미확인 #' + x.n + ' ' + (x.error || '본문 없음'));
  const matchedCount = Math.min(cnt, matched.length);
  return { ok: items.length > 0, query: found.query, queries: used, searchUrl: found.url, items, errors: readErrors.concat(errors), ms: Date.now() - t0, readCount: items.filter((x) => x.readOk).length, wanted: cnt, matched: matchedCount, short: Math.max(0, cnt - matchedCount), poolSize: pool.length };
}

/* ────────────────────────── 📈 종목 1개 1초 딥서치 ────────────────────────── */
const CODE_RE = /^(?:\d{6}|\d{4}[A-Z]\d)$/;
const STOCK_ALIAS = { 삼성sdi: '006400', 삼성전자: '005930', sk하이닉스: '000660', 에코프로: '086520', 에코프로비엠: '247540', lg에너지솔루션: '373220', 포스코퓨처엠: '003670', 엘앤에프: '066970', 카카오: '035720', 네이버: '035420' };
async function naverStockResolve(name) {
  const q = s(name, 40).trim();
  if (!q) return { code: null, name: '' };
  if (CODE_RE.test(q)) return { code: q, name: q, by: 'code' };
  const alias = STOCK_ALIAS[q.replace(/\s+/g, '').toLowerCase()];
  if (alias) return { code: alias, name: q, by: 'alias' };
  const hit = await soft(getJson('https://m.stock.naver.com/front-api/search?q=' + encodeURIComponent(q) + '&target=stock&size=20&page=1', 6000, 600000).then((j) => {
    const items = (j && j.result && j.result.items) || [];
    const ok = items.filter((x) => x && CODE_RE.test(String(x.code)));
    if (!ok.length) return null;
    const norm = (v) => String(v || '').replace(/\s+/g, '').toLowerCase();
    return ok.find((x) => norm(x.name) === norm(q)) || ok[0];
  }), '네이버 종목 검색', []);
  return hit ? { code: String(hit.code), name: s(hit.name, 30), by: 'naver-search' } : { code: null, name: q };
}
function eokOf(qty, close) {
  const q0 = num(String(qty || '0').replace(/[^0-9\-+.]/g, ''), 0);
  const c = num(String(close || '0').replace(/[^0-9.]/g, ''), 0);
  return Math.round((q0 * c) / 1e8 * 10) / 10;
}
async function stockDeepDive(task, base) {
  const t0 = Date.now();
  const names = [];
  const clean = String(task || '').replace(/(딥서치|분석|1초|빠르게|정리|해줘|알려줘|어때|지금|현재|주가|시세|수급|공시|뉴스|타점|확인)/g, ' ');
  const cand = clean.match(/[가-힣A-Za-z0-9&.\-]{2,14}/g) || [];
  cand.forEach((x) => { const t = x.trim(); if (t.length >= 2 && names.indexOf(t) < 0) names.push(t); });
  const out = { code: null, name: '', price: null, supply: null, dart: null, news: [], fk: null, errors: [] };
  let resolved = null;
  for (let i = 0; i < Math.min(names.length, 4) && !resolved; i++) {
    const r = await naverStockResolve(names[i]);
    if (r.code && (r.by === 'alias' || r.by === 'code' || (r.name && names[i].replace(/\s+/g, '').slice(0, 3) === String(r.name).replace(/\s+/g, '').slice(0, 3)))) resolved = r;
  }
  if (!resolved || !resolved.code) {
    out.errors.push('종목명을 찾지 못했습니다: ' + names.slice(0, 3).join(', '));
    return Object.assign(out, { ms: Date.now() - t0 });
  }
  out.code = resolved.code; out.name = resolved.name || names[0];
  const code = resolved.code;
  const [basic, trend, newsJ, dartJ, bars] = await Promise.all([
    soft(getJson('https://m.stock.naver.com/api/stock/' + code + '/basic', 6000, 60000), '네이버 시세', out.errors),
    soft(getJson('https://m.stock.naver.com/api/stock/' + code + '/trend?pageSize=7&page=1', 6000, 300000), '네이버 수급', out.errors),
    soft(getJson('https://m.stock.naver.com/api/news/stock/' + code + '?pageSize=10&page=1', 6000, 120000), '네이버 종목뉴스', out.errors),
    soft(getJson(base + '/api/dart-live?code=' + code + '&name=' + encodeURIComponent(out.name), 11000, 300000), 'DART 공시', out.errors),
    FKZONE ? soft(FKZONE.fetchMinuteBars(code).catch((e) => { out.errors.push('분봉 ' + String(e && e.message).slice(0, 40)); return null; }), '네이버 1분봉', out.errors) : Promise.resolve(null),
  ]);
  if (basic) {
    out.price = {
      name: s(basic.stockName, 20), price: s(basic.closePrice, 20),
      change: s(basic.compareToPreviousClosePrice, 20), pct: s(basic.fluctuationsRatio, 10),
      market: s(basic.marketStatus, 16), at: s(basic.localTradedAt, 30),
    };
  }
  if (Array.isArray(trend) && trend.length) {
    const rows = trend.map((r) => ({
      date: s(r.bizdate, 8), close: num(String(r.closePrice || '').replace(/[^0-9.]/g, ''), 0),
      foreign: eokOf(r.foreignerPureBuyQuant, r.closePrice),
      organ: eokOf(r.organPureBuyQuant, r.closePrice),
      hold: s(r.foreignerHoldRatio, 10),
    }));
    const streak = (k) => {
      let n = 0;
      for (let i = 0; i < rows.length; i++) { if (rows[i][k] > 0) n++; else break; }
      return n;
    };
    const sStreak = (k) => {
      let n = 0;
      for (let i = 0; i < rows.length; i++) { if (rows[i][k] < 0) n++; else break; }
      return n;
    };
    out.supply = {
      rows: rows.slice(0, 6),
      foreignBuyDays: streak('foreign'), foreignSellDays: sStreak('foreign'),
      organBuyDays: streak('organ'), organSellDays: sStreak('organ'),
      foreignHold: rows[0].hold,
      basisDate: rows[0].date,
      lines: rows.slice(0, 5).map((r) => r.date.slice(4, 6) + '/' + r.date.slice(6, 8) + ' 외인 ' + (r.foreign > 0 ? '+' : '') + r.foreign + '억 · 기관 ' + (r.organ > 0 ? '+' : '') + r.organ + '억'),
    };
  }
  if (Array.isArray(newsJ) && newsJ.length) {
    const flat = [];
    newsJ.forEach((g) => arr(g && g.items, 6).forEach((n) => { if (n && n.title && flat.length < 5) flat.push({ title: s(n.title, 120), office: s(n.officeName, 20), at: s(n.datetime, 12), url: s(n.mobileNewsUrl, 200) }); }));
    out.news = flat.slice(0, 5);
  }
  if (dartJ && dartJ.ok !== false) {
    out.dart = {
      corpName: s(dartJ.corpName, 30), keySet: !!dartJ.keySet, signal: dartJ.signal || null,
      counts: dartJ.counts || null, lookbackDays: num(dartJ.lookbackDays, 30),
      items: arr(dartJ.items, 8).map((x) => ({ reportNm: s(x.reportNm, 90), rceptDate: s(x.rceptDate, 10), kind: s(x.kind, 10), url: s(x.url, 200) })),
    };
  } else if (dartJ) {
    out.errors.push('DART: ' + (dartJ.message || dartJ.reason || '미확인'));
  }
  if (bars && bars.ok && bars.bars && bars.bars.length && FKZONE) {
    try {
      const z = FKZONE.computeFkZone(bars.bars);
      out.fk = {
        date: s(bars.date, 8), phase: z.phase, stateLabel: z.stateLabel,
        h0: z.h0, h0At: z.h0At, b1: z.b1, b2: z.b2, b3: z.b3,
        low: z.low, lowAt: z.lowAt, reboundPrice: z.reboundPrice,
        k: z.k && { h1: z.k.h1, h1At: z.k.h1At, b1: z.k.b1, b2: z.k.b2, b3: z.k.b3, entered: z.k.entered, enteredAt: z.k.enteredAt },
        stopLine: z.stopLine, stopLabel: z.stopLabel, bars: z.bars,
      };
    } catch (e) { out.errors.push('F/K존 계산 ' + String(e && e.message).slice(0, 50)); }
  }
  out.ms = Date.now() - t0;
  return out;
}

/* ────────────────────────── 🛍️ 체험단 당첨·리뷰 패턴 ────────────────────────── */
function reviewPatterns(revu, today) {
  const all = arr(revu && revu.items, 2000).filter((c) => c && c.deadline && String(c.deadline) >= today);
  if (!all.length) return null;
  const byMedia = {};
  const byType = {};
  const byCat = {};
  let withPrice = 0, extra = 0, face = 0, noPrice = 0;
  all.forEach((c) => {
    const media = s(c.media, 20) || '미표기';
    byMedia[media] = (byMedia[media] || 0) + 1;
    const ty = s(c.type, 14) || '미표기';
    byType[ty] = (byType[ty] || 0) + 1;
    const cat = s(c.category || c.categoryRaw, 16) || '기타';
    byCat[cat] = (byCat[cat] || 0) + 1;
    if (num(c.price, 0) > 0) withPrice++; else noPrice++;
    if (c.flags && c.flags.extraCost) extra++;
    if (c.flags && c.flags.faceRequired) face++;
  });
  const top = (o, n) => Object.keys(o).map((k) => ({ k, v: o[k] })).sort((a, b) => b.v - a.v).slice(0, n || 5);
  const comp = all.filter((c) => num(c.capacity, 0) > 0 && num(c.applicants, 0) > 0)
    .map((c) => ({ title: s(c.title, 60), ratio: Math.round(num(c.applicants, 0) / Math.max(1, num(c.capacity, 0)) * 10) / 10, platform: s(c.platformName, 16) }))
    .sort((a, b) => a.ratio - b.ratio);
  return {
    live: all.length,
    media: top(byMedia, 5), type: top(byType, 4), category: top(byCat, 6),
    priceKnown: withPrice, priceUnknown: noPrice, extraCost: extra, faceRequired: face,
    lowCompetition: comp.slice(0, 5),
    lines: [
      '마감 전 ' + all.length + '건 — 블로그형 ' + (byMedia['블로그'] || 0) + '건 · 배송형 ' + (byType['배송형'] || 0) + '건',
      '자부담 표시 ' + extra + '건 · 얼굴 노출 요건 ' + face + '건 (신청 전 확인)',
      '경쟁률 낮은 순: ' + (comp.slice(0, 3).map((x) => x.title + ' ' + x.ratio + ':1').join(' · ') || '신청자 수 미표기'),
    ],
  };
}

/* Supabase 임의 쿼리(코드 목록 등) — sbGet 은 단일 코드만 본다 */
async function sbQuery(qs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const r = await fetch(SB.url + '/rest/v1/' + SB.table + '?' + qs, { headers: sbHeaders(), cache: 'no-store', signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(timer); }
}

/* ────────────────────────── 📝 영어 문법 학습지 클라우드(grammar_0623) ────────────────────────── */
/*  문법 학습지가 올리는 모양:
 *    { v, app:'grammar-worksheet', profiles:{ arin:{xp,solved,correct,stamps,streak:{d,n},wrongTags:[{tag,ko,w,streak,mastered,repair,last}],completedSheets:[{id,best,n,at}],updatedAt,resetAt}, chick:{…}, guest:{…} } }
 *  없으면 지어내지 않고 '아직 문법 학습지 클라우드 기록 없음'으로 정직하게 적는다. */
function grammarStatus(row) {
  const out = { url: GRAMMAR_URL, updatedAt: '', app: '영어 문법 학습지', profiles: [], lines: [], hasRecord: false };
  const doc = row && row.data && typeof row.data === 'object' ? row.data : null;
  const profs = doc && doc.profiles && typeof doc.profiles === 'object' ? doc.profiles : null;
  if (!profs) {
    out.lines.push('아직 문법 학습지 클라우드 기록 없음');
    return out;
  }
  const order = ['arin', 'chick', 'guest'];
  const ids = Object.keys(profs).sort((a, b) => {
    const ia = order.indexOf(a), ib = order.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  ids.forEach((id) => {
    const p = profs[id];
    if (!p || typeof p !== 'object') return;
    const xp = num(p.xp, 0), solved = num(p.solved, 0), correct = num(p.correct, 0), stamps = num(p.stamps, 0);
    const st = p.streak && typeof p.streak === 'object' ? p.streak : {};
    const tags = arr(p.wrongTags, 60).filter((t) => t && t.tag);
    const wrong = tags.filter((t) => !t.mastered).map((t) => ({
      tag: s(t.tag, 40), ko: s(t.ko, 30) || s(t.tag, 40), w: num(t.w, 0), streak: num(t.streak, 0),
    })).sort((a, b) => b.w - a.w);
    const mastered = tags.filter((t) => t.mastered).map((t) => s(t.ko, 30) || s(t.tag, 40));
    const sheets = arr(p.completedSheets, 80).filter((x) => x && x.id);
    if (!xp && !solved && !tags.length && !sheets.length) return;   /* 아직 안 푼 프로필은 싣지 않는다 */
    out.profiles.push({
      id: id, name: s(p.name, 10) || (id === 'arin' ? '첫째' : id === 'chick' ? '둘째' : id),
      xp: xp, solved: solved, correct: correct, rate: solved ? Math.round(correct / solved * 100) : 0,
      stamps: stamps, streakDays: num(st.n, 0), streakDate: s(st.d, 12),
      wrong: wrong.slice(0, 8), mastered: mastered.slice(0, 12), completed: sheets.length,
      updatedAt: num(p.updatedAt, 0),
    });
    out.lines.push(
      (s(p.name, 8) || id) + ' ' + xp + 'XP · ' + solved + '문제 ' + (solved ? Math.round(correct / solved * 100) : 0) + '%' +
      ' · 약점 ' + wrong.length + (wrong.length ? '(' + wrong.slice(0, 3).map((t) => t.ko).join('·') + ')' : '') +
      ' · 정복 ' + mastered.length + (sheets.length ? ' · 학습지 ' + sheets.length + '장' : '')
    );
  });
  out.updatedAt = s(row.updated_at, 30);
  out.hasRecord = out.profiles.length > 0;
  if (!out.hasRecord) out.lines.push('아직 문법 학습지 클라우드 기록 없음');
  return out;
}

/* ────────────────────────── 🎮 포켓몬 3슬롯 · 학습앱 상태 ────────────────────────── */
async function gameStatus(errors) {
  const out = { slots: [], saves: null, learning: [], grammar: null, errors: [] };
  const [main, slots, grammar] = await Promise.all([
    soft(sbGet('0623'), '포켓몬 클라우드', errors),
    soft(sbQuery('code=in.(0623_am,0623_pm,0623_night)&select=code,updated_at'), '포켓몬 3슬롯', errors),
    soft(sbGet(SB.grammar), '문법 학습지 클라우드', errors),
  ]);
  out.grammar = grammarStatus(grammar);
  const slotName = { '0623_am': '🌅 아침 10:02', '0623_pm': '🌇 오후 16:02', '0623_night': '🌙 밤 23:55' };
  if (Array.isArray(slots)) {
    out.slots = slots.map((r) => ({ code: s(r.code, 12), label: slotName[r.code] || r.code, at: s(r.updated_at, 30) }))
      .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }
  if (main && main.data) {
    let keys = main.data.keys || null;
    if (!keys && main.data.j) { try { keys = JSON.parse(main.data.j).keys; } catch (e) { keys = null; } }
    const jp = (k, d) => { try { return keys && keys[k] ? JSON.parse(keys[k]) : d; } catch (e) { return d; } };
    if (keys) {
      const dex1 = jp('pkm.shared.dex.v1.p1', { ids: [] });
      const dex2 = jp('pkm.shared.dex.v1.p2', { ids: [] });
      const coins = jp('pkm.coins.v1', { coins: {} });
      const quota = jp('pkm.quota.v1', { date: '', plays: {} });
      const st1 = jp('pkm.streak.v1.p1', { n: 0, date: '' });
      const st2 = jp('pkm.streak.v1.p2', { n: 0, date: '' });
      const wrong1 = jp('pkm.wrong.v1.p1', {});
      const wrong2 = jp('pkm.wrong.v1.p2', {});
      const cnt = (o) => (o && typeof o === 'object' ? Object.keys(o).length : 0);
      out.saves = {
        updatedAt: s(main.updated_at, 30),
        dexP1: arr(dex1 && dex1.ids, 400).length, dexP2: arr(dex2 && dex2.ids, 400).length,
        coins: coins.coins || {}, streakP1: num(st1.n, 0), streakP2: num(st2.n, 0),
        streakDate: s(st1.date, 12), quotaDate: s(quota.date, 12), quotaLimit: num(quota.limit, 5),
        plays: quota.plays || {}, wrongP1: cnt(wrong1), wrongP2: cnt(wrong2),
      };
    }
    const prof = (k, label) => {
      const p = jp(k, null);
      if (!p || !Array.isArray(p.list)) return;
      p.list.forEach((x) => {
        if (!x || !x.name || String(x.id) === 'p3') return;
        out.learning.push({ app: label, name: s(x.name, 12), level: s(x.level, 8), diff: s(x.diff, 8), op: s(x.op, 8), ops: arr(x.ops, 4).join('/') });
      });
    };
    prof('epb.profiles.v1', '언어(영어)');
    prof('hpb.profiles.v1', '언어(한글)');
    prof('mpb.profiles.v1', '산수');
  }
  return out;
}

/* ────────────────────────── ⚙️ 8부서 1초 헬스 ────────────────────────── */
async function opsStatus(base) {
  const t0 = Date.now();
  const checks = {};
  const errors = [];
  const timed = async (key, fn, ms) => {
    const t = Date.now();
    let timer = null;
    const guard = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms || 6000); });
    const v = await soft(Promise.race([fn(), guard]), key, errors);
    clearTimeout(timer);
    checks[key] = { ms: Date.now() - t, ok: v != null && v !== false, okAt: kstNow().label };
    return v;
  };
  const [alerts, sent, work, brief, flow, revu, pages] = await Promise.all([
    timed('개인 알람 상태(personal_alert_state_v1)', () => sbGet(SB.alertState).then((r) => r && r.data), 7000),
    timed('텔레그램 발송 기록', () => getJson(base + '/data/gemini_telegram_sent.json', 5000, 30000), 6000),
    timed('업무 대시보드', () => sbGet(SB.work).then((r) => r && r.data), 7000),
    timed('정시 브리핑', () => getJson(base + '/data/latest-briefing.json', 5000, 30000), 6000),
    timed('오늘 흐름표', () => getJson(base + '/data/flow_timeline_today.json', 5000, 30000), 6000),
    timed('체험단 수집(871건)', () => loadRevu(), 9000),
    timed('GitHub Pages 동기화본', () => getJson(PAGES_ORIGIN + '/data/revu-campaigns.json', 6000, 60000).then((d) => d && d.campaigns), 7000),
  ]);
  const today = kstNow().date;
  const self = await new Promise((resolve) => {
    const t = Date.now();
    resolve({ ms: Date.now() - t, ok: true });
  });
  checks['이 API(company-task)'] = self;
  /* 🕒 최신성 점검 — HTTP 200 이어도 전일 파일이면 '정상'이 아니다(12/03에 12/02 브리핑이 나간 사고). */
  const stale = [];
  const brAt = brief ? s(brief.updatedAt, 30) : '';
  const brDate = /^\d{4}-\d{2}-\d{2}/.test(brAt) ? brAt.slice(0, 10) : '';
  if (brief && brDate && brDate !== today) stale.push({ key: '정시 브리핑', date: brDate, note: '전일 값 — 오늘 지수로 쓰지 않음' });
  const flDate = flow ? s(flow.date, 12) : '';
  if (flow && flDate && flDate !== today) stale.push({ key: '오늘 흐름표', date: flDate, note: '전일 흐름표' });
  const rvAt = revu ? s(revu.meta && revu.meta.collectedAt, 30) : '';
  if (revu && rvAt) {
    const age = dayDiff(String(rvAt).slice(0, 10), today);
    if (age > 2) stale.push({ key: '체험단 수집', date: String(rvAt).slice(0, 10), note: age + '일 전 수집' });
  }
  const depts = DEPT_KEYS.map((k) => {
    const map = { secretary: ['업무 대시보드', '개인 알람 상태(personal_alert_state_v1)'], economy: ['오늘 흐름표', '정시 브리핑'], content: ['오늘 흐름표', '정시 브리핑'],
      review: ['체험단 수집(871건)'], research: ['정시 브리핑'], game: ['업무 대시보드'], system: [] };
    const need = map[k] || [];
    const bad = need.filter((n) => checks[n] && !checks[n].ok);
    stale.forEach((x) => { if (need.indexOf(x.key) >= 0) bad.push(x.key + '(전일 ' + x.date + ')'); });
    return { key: k, name: DEPTS[k].name, icon: DEPTS[k].icon, ok: bad.length === 0, bad };
  });
  return {
    ms: Date.now() - t0,
    checks,
    depts,
    alerts: alerts ? { date: s((alerts.data || alerts).date, 12), isToday: s((alerts.data || alerts).date, 12) === today } : null,
    briefing: brief ? { slot: s(brief.slotLabel || brief.slot, 20), at: s(brief.updatedAt, 30) } : null,
    flow: flow ? { date: s(flow.date, 12), updated: s(flow.updated, 10), slots: arr(flow.slots, 20).length } : null,
    review: revu ? { count: arr(revu.items, 5000).length, collectedAt: s(revu.meta && revu.meta.collectedAt, 30) } : null,
    pages: pages ? { count: arr(pages, 5000).length } : null,
    telegram: sent ? { today: arr(sent.sent && sent.sent[today] ? Object.keys(sent.sent[today]) : [], 20).length } : null,
    work: work ? { ok: true } : null,
    stale,
    errors: uniq(errors),
  };
}

/* ────────────────────────── 🧩 의도 분해 · 배치 큐 · 피드백 ────────────────────────── */

/** 콘텐츠 지시를 '무엇을 몇 개'로 분해한다. 고정 분기(쇼핑=3개)를 없앤다. */
function contentPlan(task) {
  const t = String(task || '');
  const nOf = (re, d) => { const m = t.match(re); return m ? Math.max(1, Math.min(12, Number(m[1]) || d)) : d; };
  const shop = /쇼핑|커넥트|상품|핫템|최저가|구매\s*링크|판매/.test(t);
  const blogN = nOf(/(?:블로그|글|포스팅)\s*(?:상위\s*)?(\d{1,2})\s*(?:개|곳|편)/, 0) || nOf(/상위\s*(\d{1,2})\s*(?:개|곳|편)/, 0);
  const bookN = nOf(/(?:도서|책|도서\s*)\s*(\d{1,2})\s*권/, 0) || nOf(/(\d{1,2})\s*권/, 0);
  const postN = nOf(/(?:원고|글|포스팅)\s*(\d{1,2})\s*(?:편|개)/, 0);
  const prodN = nOf(/(?:상품|제품)\s*(\d{1,2})\s*(?:개|종)/, 0) || nOf(/(\d{1,2})\s*개\s*(?:상품|제품)/, 0);
  const wantsShorts = /쇼츠|릴스|대본|인포그램/.test(t);
  const wantsBlog = /블로그|원고|포스팅|글/.test(t);
  const analyze = /딥서치|분석|장단점|비교|정리|리뷰\s*읽|본문/.test(t);
  const product = (prodN || (shop && /1\s*개/.test(t) ? 1 : 0)) || (shop ? 3 : 0);
  let productName = (t.match(/(?:상품|제품)\s*[:：]\s*([^\n]{2,24})/) || [])[1] || '';
  if (productName && /(\d|개|상위|블로그|분석|찾|정리|딥서치)/.test(productName)) productName = '';
  return {
    shop, blogN: blogN || (shop && analyze ? 3 : 0), bookN, postN: postN || (wantsBlog && !bookN ? 1 : 0),
    product: shop ? Math.max(1, Math.min(5, product)) : 0,
    wantsShorts, wantsBlog: wantsBlog || (!wantsShorts && !shop), analyze, productName: s(productName, 24),
    needsBlogDive: (blogN > 0) || (shop && analyze),
  };
}

/** 도서 검색어 — '주식 관련 서적 인기순으로 5개 골라줘' → '주식' · '이차전지 도서 3권' → '이차전지'
 *  분야어 뒤에 서적·도서·책이 붙는 말에서 앞말만 살리고, 인기순·관련·골라줘 같은 지시어는 버린다. */
const BOOK_NOUN_SRC = '(?:서적|도서|책|신간|베스트셀러|추천서|스테디셀러|서평)';
function bookQueryOf(t0) {
  const t = String(t0 || '');
  const m = t.match(new RegExp('([가-힣A-Za-z0-9+]{2,20})\\s*(?:관련\\s*)?(?:좋은\\s*|괜찮은\\s*|인기\\s*)?' + BOOK_NOUN_SRC));
  if (m && !/^(\d|권|개|인기|추천|좋은|괜찮은|베스트)/.test(m[1])) return m[1];
  const q = t.replace(/\d{1,2}\s*(권|개|편|건|종|위)/g, ' ')
    .replace(new RegExp('(관련|인기순|인기|베스트셀러|베스트|스테디셀러|추천서|추천|서적|도서|신간|서평|블로그|원고|딥서치|정리|선정|각|상위|산출물|만들어|써줘|해서|하고|해줘|찾아줘|찾아|골라줘|골라|골라서|으로|로|있어|관한|대한|주세요|줘|좀)', 'g'), ' ')
    .replace(/\s+/g, ' ').trim();
  const tok = q.split(' ').filter((x) => x.length >= 2);
  if (tok.length) return tok.slice(0, 3).join(' ');
  return /이차전지|배터리/.test(t) ? '이차전지' : '베스트셀러';
}

/** 대량 지시 → 1단계 대상 목록(빠르게) */
async function buildPlan(deptKey, task) {
  const t = String(task || '');
  const t0 = Date.now();
  const cp = contentPlan(t);
  const nOf = (re, d) => { const m = t.match(re); return m ? Math.max(1, Math.min(15, Number(m[1]) || d)) : d; };
  if (/도서|책/.test(t) && (cp.bookN || /권/.test(t))) {
    const n = cp.bookN || 5;
    const q = s(bookQueryOf(t), 30);
    const books = await soft(SHOP.searchAladin(q, n), '알라딘 도서 검색', []) || [];
    const items = books.slice(0, n).map((b, i) => ({ n: i + 1, label: s(b.title, 80), sub: s(b.author, 30), image: s(b.image, 200), query: s(b.title, 60) }));
    if (!items.length) return { ok: false, error: 'no_books', message: '알라딘에서 「' + q + '」 도서를 찾지 못했습니다.' };
    return { ok: true, kind: 'books', query: q, total: items.length, items, ms: Date.now() - t0, blogN: 3 };
  }
  if (/체험단|리뷰/.test(t) && /(\d{1,2})\s*(?:건|개)/.test(t)) {
    const n = nOf(/(\d{1,2})\s*(?:건|개)/, 5);
    const revu = await soft(loadRevu(), '체험단 수집', []);
    if (!revu) return { ok: false, error: 'no_review_data', message: '체험단 수집 JSON 을 읽지 못했습니다.' };
    const pick = reviewPick(revu, n);
    return { ok: true, kind: 'review', total: pick.picks.length, ms: Date.now() - t0, items: pick.picks.map((p, i) => ({ n: i + 1, label: s(p.title, 80), sub: p.platform + ' · ' + p.dday, url: p.url, query: p.title })) };
  }
  const lines = t.split(/[\n,·]/).map((x) => x.trim()).filter((x) => x.length >= 4);
  if (lines.length >= 3) {
    return { ok: true, kind: 'list', total: Math.min(15, lines.length), ms: Date.now() - t0, items: lines.slice(0, 15).map((x, i) => ({ n: i + 1, label: s(x, 80), query: s(x, 60) })) };
  }
  return { ok: false, error: 'no_plan', message: '대상 목록을 뽑을 수 있는 지시가 아닙니다(예: "도서 10권 선정하고 각 권 블로그 딥서치").' };
}

function batchOf(task) {
  const t = String(task || '');
  let m = t.match(/\[(\d{1,2})\s*\/\s*(\d{1,2})\s*건째\]/) || t.match(/\((\d{1,2})\s*\/\s*(\d{1,2})\)/);
  return m ? { i: Number(m[1]), total: Number(m[2]) } : null;
}

/** 👍/👎 한 줄 피드백 — 👎 사유는 그 부서 📌 고정 지침에 쌓는다 */
async function artifactFeedback(id, vote, note) {
  const items = await artifactList();
  const hit = items.filter((x) => x && x.id === id)[0];
  if (!hit) return { ok: false, error: 'not_found' };
  hit.feedback = hit.feedback && typeof hit.feedback === 'object' ? hit.feedback : { up: 0, down: 0, notes: [] };
  if (vote === 'up') hit.feedback.up = num(hit.feedback.up, 0) + 1;
  else if (vote === 'down') {
    hit.feedback.down = num(hit.feedback.down, 0) + 1;
    const n0 = s(note, 200).trim();
    if (n0) {
      hit.feedback.notes = arr(hit.feedback.notes, 10).concat([{ at: new Date().toISOString(), note: n0 }]).slice(-8);
      const key = DEPTS[hit.dept] ? hit.dept : null;
      if (key) {
        /* 🧠 👎 사유는 그 부서 기억 메모에 한 줄로 쌓는다(다음 지시부터 프롬프트에 반영) */
        const line = '[' + kstNow().label + ' 피드백] ' + n0;
        await soft(memoAdd(key, line, 'ai'), '기억 메모', []);
        hit.ruleAdded = true;
      }
    }
  }
  hit.feedbackAt = new Date().toISOString();
  await sbPut(SB.artifacts, { v: 1, items, updatedAt: new Date().toISOString() });
  return { ok: true, item: { id: hit.id, dept: hit.dept, feedback: hit.feedback, ruleAdded: !!hit.ruleAdded } };
}

/* 🔁 부서 간 연쇄 루틴 — 저장된 루틴 여러 개 + 기본 프리셋 카드 (2026-12-05)
 *   · 2~3단계 부서 연쇄를 카드로 저장하고 1클릭으로 순서대로 돌린다.
 *   · carry:true 단계는 직전 단계 결과를 context 로 받아 "그 결과로 이어서" 쓴다.
 *   · 예전 v1(단일 {name,steps}) 은 읽을 때 그대로 옮긴다.
 */
const ROUTINE_CODE = 'fox_company_routine_v1';
const ROUTINE_MAX = 6;

function routinePresets() {
  return [
    {
      id: 'preset-hot', name: '핫템 리서치 → 블로그 초안', preset: true, hint: '리서치 → 콘텐츠',
      steps: [
        { dept: 'research', task: '오늘 뜨는 핫템 상품 1개를 골라 가격·후기·경쟁 블로그를 딥서치해 보고서로 정리' },
        { dept: 'content', task: '직전 리서치에서 고른 상품 1개로 네이버 블로그 초안을 써줘', carry: true },
      ],
    },
    {
      id: 'preset-morning', name: '아침 3분 점검', preset: true, hint: '비서 → 증시 → 체험단',
      steps: [
        { dept: 'secretary', task: '오늘 일정과 마감 임박 할 일 3줄로 정리' },
        { dept: 'economy', task: '지금 시장 사실과 주도 테마 3개' },
        { dept: 'review', task: '이번 주 지원할 체험단 TOP 3와 신청 한마디' },
      ],
    },
    {
      id: 'preset-money', name: '수익화 하루 루틴', preset: true, hint: '수익화 → 콘텐츠 → 체험단',
      steps: [
        { dept: 'monetize', task: '이번 주 블로그·쇼츠·쇼핑커넥트 수익 루틴을 3단계로 짜줘' },
        { dept: 'content', task: '직전 수익 루틴 1단계를 블로그 원고로 써줘', carry: true },
        { dept: 'review', task: '배송형 체험단 3건을 추려서 신청 한마디까지' },
      ],
    },
  ];
}

function defaultRoutine() {
  const p = routinePresets()[1] || routinePresets()[0];
  return { id: p.id, name: p.name, steps: p.steps.map((x) => ({ dept: x.dept, task: x.task })) };
}

function normRoutine(x, i) {
  if (!x || typeof x !== 'object') return null;
  const steps = arr(x.steps, 6).map((st) => ({
    dept: s(st && st.dept, 20), task: s(st && st.task, 200), carry: !!(st && st.carry),
  })).filter((st) => DEPTS[st.dept] && st.task.length >= 2);
  if (!steps.length) return null;
  return { id: s(x.id, 40) || ('r' + (i || 0) + Date.now().toString(36)), name: s(x.name, 40) || '내 연쇄 루틴', steps, preset: false };
}

async function routineList() {
  const row = await sbGet(ROUTINE_CODE);
  const d = row && row.data;
  let saved = [];
  if (d && Array.isArray(d.routines)) saved = d.routines;
  else if (d && Array.isArray(d.steps) && d.steps.length) saved = [{ id: 'mine', name: s(d.name, 40) || '내 루틴', steps: d.steps }];
  saved = saved.map(normRoutine).filter(Boolean).slice(0, ROUTINE_MAX);
  const presets = routinePresets();
  return { saved, presets, list: saved.concat(presets), active: saved[0] || presets[0] || null };
}

async function routineSave(name, steps, id) {
  const now = new Date().toISOString();
  const cur = await routineList();
  const one = normRoutine({ id: s(id, 40) || ('r' + Date.now().toString(36)), name: name, steps: steps }, 0);
  if (!one) return null;
  const saved = cur.saved.filter((x) => x.id !== one.id).concat([one]).slice(0, ROUTINE_MAX);
  await sbPut(ROUTINE_CODE, { v: 2, routines: saved, active: one.id, updatedAt: now });
  return { routine: one, saved };
}

async function routineDel(id) {
  const cur = await routineList();
  const saved = cur.saved.filter((x) => x.id !== s(id, 40));
  await sbPut(ROUTINE_CODE, { v: 2, routines: saved, updatedAt: new Date().toISOString() });
  return saved;
}

/** 산출물 카테고리 태그 */
function catOf(dept, kind, task) {
  const k = String(kind || '') + ' ' + String(task || '');
  if (/합동\s*회의|회의록/.test(String(kind || ''))) return { key: 'meeting', label: '🤝 합의안' };
  if (dept === 'review') return { key: 'review', label: '🛍️ 체험단' };
  if (dept === 'economy') return { key: 'stock', label: '📈 증시' };
  if (dept === 'secretary') return { key: 'secretary', label: '🗓️ 비서' };
  if (dept === 'research') {
    /* 📚 도서는 배터리·소재와 다른 묶음 — 스튜디오에서 📚 도서로 받는다(2026-12-04) */
    if (/도서|서적|책|베스트셀러|추천서|신간/.test(k)) return { key: 'book', label: '📚 도서' };
    if (/배터리|이차전지/.test(k)) return { key: 'battery', label: '🔋 배터리' };
    /* 🧠 경제·재테크 같은 콘텐츠 소재 리서치는 쇼핑이 아니다 — 스튜디오에서 💰 경제·재테크로 받는다(2026-12-03) */
    if (CONTENT_TOPIC_RE.test(k) && !SHOP_EXPLICIT_RE.test(String(task || ''))) return { key: 'econ', label: '🧠 콘텐츠 소재' };
    /* 🛒 상품 블로그 리서치는 쇼핑 산출물로 분류 — 스튜디오에서 🛍️ 쇼핑 커넥트로 받는다(2026-12-03) */
    if (/상품|제품|쇼핑|육아템|핫템|아이템/.test(k)) return { key: 'shop', label: '🛒 쇼핑' };
    return { key: 'deep', label: '🔍 딥서치' };
  }
  if (dept === 'content') {
    if (/쇼핑|상품|커넥트/.test(k)) return { key: 'shop', label: '🛒 쇼핑' };
    if (/도서|책|표지/.test(k)) return { key: 'book', label: '📚 도서' };
    return { key: 'content', label: '✍️ 콘텐츠' };
  }
  if (dept === 'game') return { key: 'game', label: '🎮 게임' };
  return { key: 'ops', label: '⚙️ 운영' };
}

function relayLineOf(deptKey, relay) {
  const icon = { research: '🔍', news: '📰', blog: '🌐', kb: '🔋', papers: '📄', shop: '🛒', search: '📚', stock: '📈', crawl: '🛍️', batch: '🧩' };
  const deptIcon = { content: '✍️', research: '🔍', economy: '📈', review: '🛍️', secretary: '🗓️', game: '🎮', system: '⚙️' };
  const parts = (relay || []).map((r) => (icon[r.dept] || '•') + ' ' + (r.dept === 'research' ? '리서치' : r.dept === 'blog' ? '블로그' : r.dept === 'news' ? '뉴스' : r.dept === 'kb' ? '교과서' : r.dept === 'papers' ? '논문' : r.dept === 'shop' ? '쇼핑' : r.dept === 'search' ? '도서' : r.dept === 'stock' ? '증시' : r.dept === 'crawl' ? '체험단' : r.dept === 'batch' ? '배치' : r.dept));
  const uniqParts = uniq(parts);
  return uniqParts.length ? uniqParts.join(' → ') + ' → ' + (deptIcon[deptKey] || '🦊') + ' ' + ((DEPTS[deptKey] || {}).short || DEPTS[deptKey].name) : '';
}

/* ══════════════════════════════════════════════════════════════════════
 * 🤝 합동 회의 (2026-12-05)
 *   · 주제를 넣으면 관련 부서 2~3개가 각자 1~2줄 의견을 내고,
 *     하나의 합의 실행 기획안으로 묶어 카드로 돌려준다.
 *   · 부서 수치·상태는 gather 실측만 쓰고, Gemini가 죽으면 규칙 기반 회의록으로 폴백한다.
 * ══════════════════════════════════════════════════════════════════════ */
const MEETING_TOPIC_RE = {
  economy: /증시|주식|종목|시장|경제|환율|금리|투자|수급|테마|매매|지수/,
  content: /블로그|글|원고|쇼츠|콘텐츠|제목|이모티콘|영상|작곡|대본/,
  monetize: /수익|제휴|쇼핑|판매|광고|수입|커넥트|돈\s*벌/,
  review: /체험단|리뷰|캠페인|신청/,
  research: /리서치|조사|자료|논문|뉴스|트렌드|배터리|동향/,
  secretary: /일정|할\s*일|회의|약속|마감|생일|기념일/,
  game: /포켓몬|아이|학습|게임|문법|교육/,
  system: /오류|점검|알람|발송|시스템|서버/,
};

/** 주제에 걸린 부서를 최대 3개, 최소 2개로 고른다 */
function meetingDepts(topic) {
  const t = String(topic || '');
  const hit = [];
  DEPT_KEYS.forEach((k) => { if (MEETING_TOPIC_RE[k] && MEETING_TOPIC_RE[k].test(t)) hit.push(k); });
  ['economy', 'content', 'monetize', 'review', 'research', 'secretary'].forEach((k) => {
    if (hit.length < 2 && hit.indexOf(k) < 0) hit.push(k);
  });
  return hit.slice(0, 3);
}

const DEPT_SHORT = { secretary: '비서', economy: '증시', content: '콘텐츠', review: '체험단', research: '리서치', game: '게임', system: '운영', monetize: '수익화' };
function deptShort(k) { return DEPT_SHORT[k] || (DEPTS[k] ? DEPTS[k].name : k); }

function meetingDeptInfo(keys) {
  return keys.map((k) => ({ key: k, name: DEPTS[k].name, short: deptShort(k), icon: DEPTS[k].icon, staff: DEPTS[k].staff, role: DEPTS[k].role }));
}

/** Gemini 없이 만드는 회의록 — 부서 카드의 실측 첫 줄만 옮긴다(수치 생성 없음) */
function meetingFallback(topic, keys, desks) {
  const opinions = keys.map((k) => {
    const d = DEPTS[k];
    const line = desks[k] && arr(desks[k].lines, 3).length
      ? short(desks[k].lines[0].label + ' — ' + desks[k].lines[0].value, 120)
      : short(d.role, 120);
    return { dept: k, name: d.name, icon: d.icon, staff: d.staff, line: line };
  });
  const steps = keys.map((k, i) => (i + 1) + ') ' + deptShort(k) + ': ' + DEPTS[k].role + ' 기준으로 첫 산출물을 만든다');
  const plan = {
    title: '🤝 ' + short(topic, 60) + ' — 합의 실행안',
    summary: keys.map((k) => deptShort(k)).join(' · ') + '이 같은 주제로 모였습니다. 실측 자료만으로 3단계를 잡았습니다.',
    steps: steps,
    owner: keys[0] ? deptShort(keys[0]) : '비서',
    firstAction: '1) ' + (keys[0] ? deptShort(keys[0]) : '비서') + '가 첫 산출물을 만들고 결재함에 올린다',
    caution: 'Gemini 응답이 없어 부서 실측 카드로만 묶었습니다 — 숫자·일정은 만들지 않았습니다.',
  };
  return { opinions, plan };
}

const MEETING_SCHEMA = {
  type: 'object',
  properties: {
    opinions: {
      type: 'array',
      items: {
        type: 'object',
        properties: { dept: { type: 'string' }, line: { type: 'string' } },
        required: ['dept', 'line'],
      },
    },
    plan: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        summary: { type: 'string' },
        steps: { type: 'array', items: { type: 'string' } },
        owner: { type: 'string' },
        firstAction: { type: 'string' },
        caution: { type: 'string' },
      },
      required: ['title', 'summary', 'steps'],
    },
  },
  required: ['opinions', 'plan'],
};

function normMeeting(parsed, topic, keys, fallback) {
  const p = parsed && typeof parsed === 'object' ? parsed : null;
  if (!p) return fallback;
  const opinions = arr(p.opinions, 4).map((x) => {
    const k = s(x && x.dept, 20);
    const dept = DEPTS[k] ? k : (keys.find((y) => y === k) || keys[0]);
    if (!dept) return null;
    return { dept, name: DEPTS[dept].name, icon: DEPTS[dept].icon, staff: DEPTS[dept].staff, line: s(x && x.line, 200) };
  }).filter((x) => x && x.line);
  const seen = {};
  const uniqOp = opinions.filter((x) => { if (seen[x.dept]) return false; seen[x.dept] = 1; return true; });
  const plan = p.plan && typeof p.plan === 'object' ? p.plan : {};
  const steps = arr(plan.steps, 5).map((x) => s(x, 200)).filter(Boolean);
  return {
    opinions: uniqOp.length >= 2 ? uniqOp : fallback.opinions,
    plan: {
      title: s(plan.title, 100) || fallback.plan.title,
      summary: s(plan.summary, 400) || fallback.plan.summary,
      steps: steps.length >= 2 ? steps : fallback.plan.steps,
      owner: s(plan.owner, 40) || fallback.plan.owner,
      firstAction: s(plan.firstAction, 200) || fallback.plan.firstAction,
      caution: s(plan.caution, 200) || '',
    },
  };
}

function meetingText(topic, keys, out) {
  const lines = ['🤝 합동 회의 — ' + topic, '', '■ 부서별 의견'];
  out.opinions.forEach((o) => lines.push('· ' + o.name + ': ' + o.line));
  lines.push('', '■ 합의 실행안 — ' + out.plan.title);
  if (out.plan.summary) lines.push(out.plan.summary);
  out.plan.steps.forEach((x, i) => lines.push((i + 1) + '. ' + x));
  if (out.plan.firstAction) lines.push('', '먼저: ' + out.plan.firstAction);
  if (out.plan.owner) lines.push('담당: ' + out.plan.owner);
  if (out.plan.caution) lines.push('주의: ' + out.plan.caution);
  return lines.join('\n');
}

async function meetingRun(base, topic, keys, keyConfigured) {
  const t0 = Date.now();
  const gs = await Promise.all(keys.map((k) => gather(k, base, { full: false }).catch((e) => ({ data: {}, sources: [], errors: [String((e && e.message) || e).slice(0, 100)] }))));
  const desks = {};
  keys.forEach((k, i) => { desks[k] = deskOf(k, gs[i], {}); });
  const fallback = meetingFallback(topic, keys, desks);
  let out = fallback;
  let aiOk = false;
  let model = '';
  if (keyConfigured) {
    const facts = keys.map((k) => '[ ' + DEPTS[k].name + ' 실측 ]\n' + arr(desks[k].lines, 3).map((l) => '- ' + l.label + ': ' + l.value).join('\n')) .join('\n\n');
    const res = await geminiJson({
      system:
        '너는 폭스 컴퍼니의 합동 회의 진행자다. 참석 부서 담당자가 각자 1~2줄로 의견을 내고, 서로 겹치지 않게 하나의 실행 기획안으로 합의한다. ' +
        '설명·인사·코드블록 없이 JSON 만 출력한다. 실측 자료에 없는 숫자·날짜·종목·가격을 만들지 않는다. ' +
        'steps 는 오늘 바로 할 수 있는 2~4단계여야 한다.\n[오늘] ' + kstNow().label + ' KST',
      user: '[주제] ' + topic + '\n[참석 부서] ' + keys.map((k) => DEPTS[k].name).join(', ') + '\n\n' + facts +
        '\n\n각 부서 opinion 의 dept 값은 ' + keys.join(' / ') + ' 중 하나다. 합의안에는 담당(owner)과 첫 행동(firstAction)을 넣는다.',
      temperature: 0.35, maxTokens: 1400, schema: MEETING_SCHEMA,
    }, 30000);
    const parsed = res && res.ok ? extractJson(res.text) : null;
    if (parsed) { out = normMeeting(parsed, topic, keys, fallback); aiOk = true; model = res.model || ''; }
    else model = (res && res.reason) || 'gemini_failed';
  }
  const cat = catOf('secretary', '합동 회의', topic);
  const text = meetingText(topic, keys, out);
  const art = {
    id: newId(), dept: 'secretary', kind: '합동 회의', cat: cat.key, catLabel: cat.label,
    title: out.plan.title, headline: short(out.plan.summary, 200), text: text,
    status: 'pending', at: new Date().toISOString(), request: topic, model: aiOk ? model : null,
    report: {
      title: out.plan.title, headline: short(out.plan.summary, 300), summary: out.opinions.map((o) => o.name + ': ' + o.line),
      sections: [
        { heading: '부서별 의견', bullets: out.opinions.map((o) => o.icon + ' ' + o.name + ' — ' + o.line) },
        { heading: '합의 실행안', bullets: out.plan.steps },
      ],
      deliverable: { kind: '합의 실행안', title: out.plan.title, text: text },
      actions: out.plan.firstAction ? [out.plan.firstAction] : [],
      cautions: out.plan.caution ? [out.plan.caution] : [],
    },
  };
  await soft(artifactSave(art), '산출물 저장', []);
  return {
    ok: true, action: 'meeting', topic: topic, depts: meetingDeptInfo(keys),
    opinions: out.opinions, plan: out.plan, aiOk: aiOk, model: model,
    text: text, artifact: { id: art.id, title: art.title, status: art.status, cat: cat.key, catLabel: cat.label },
    generatedAtKst: kstNow().label, elapsedMs: Date.now() - t0,
  };
}

/* ══════════════════════════════════════════════════════════════════════
 * ⏳ 아침 1초 결재함 (2026-12-05)
 *   · 각 팀이 모아둔 오늘의 결재 대기 건을 한 목록으로 — [✅ 진행] / [❌ 패스]
 *   · 체험단 마감 임박 · 산출물 결재 대기 · 비서 오늘 일정/할 일 · 경제 주의 종목
 *   · 결정은 family_sync(fox_company_inbox_v1) 에 7일간 남겨 같은 건을 다시 띄우지 않는다.
 * ══════════════════════════════════════════════════════════════════════ */
const INBOX_CODE = 'fox_company_inbox_v1';
const INBOX_KEEP_DAYS = 7;

async function inboxDecisions() {
  const row = await sbGet(INBOX_CODE);
  const d = (row && row.data) || {};
  return d.dec && typeof d.dec === 'object' ? d.dec : {};
}

async function inboxDecide(id, act) {
  const dec = await inboxDecisions();
  dec[id] = { act: act === 'go' ? 'go' : 'pass', at: new Date().toISOString() };
  const cut = Date.now() - INBOX_KEEP_DAYS * 86400000;
  Object.keys(dec).forEach((k) => {
    const t = Date.parse((dec[k] || {}).at);
    if (!isFinite(t) || t < cut) delete dec[k];
  });
  await sbPut(INBOX_CODE, { v: 1, dec: dec, updatedAt: new Date().toISOString() });
  return dec;
}

function inboxIdOf(kind, ref) {
  return kind + ':' + String(ref == null ? '' : ref).replace(/[|:\n]/g, ' ').trim().slice(0, 48);
}

async function inboxBuild(base) {
  const errors = [];
  const [arts, revu, alerts, tabs, work] = await Promise.all([
    soft(artifactListWithPending(), '산출물함', errors),
    soft(loadRevu(), '체험단 수집', errors),
    soft(loadAlerts(errors), '개인 알람', errors),
    soft(loadTabsLive(base, errors), '관제탑 실시간', errors),
    soft(loadWork(errors), '업무 대시보드', errors),
  ]);
  const dec = (await soft(inboxDecisions(), '결재 기록', errors)) || {};
  const items = inboxItemsFrom({ arts: arts, revu: revu, alerts: alerts, tabs: tabs, work: work, dec: dec, today: kstNow().date });
  return {
    items: items.slice(0, 12), count: Math.min(items.length, 12),
    sources: ['체험단 수집', '산출물함', '업무 대시보드', '개인 알람'], errors: uniq(errors), asOf: kstNow().label,
  };
}

/** 결재함 목록 만들기(순수 함수) — 단위검사가 같은 함수로 돌린다 */
function inboxItemsFrom(d) {
  const src = d && typeof d === 'object' ? d : {};
  const dec = src.dec && typeof src.dec === 'object' ? src.dec : {};
  const today = s(src.today, 10) || kstNow().date;
  const items = [];
  const push = (x) => {
    if (!x || !x.id || dec[x.id]) return;
    if (items.some((y) => y.id === x.id)) return;
    items.push(x);
  };

  /* 1) 체험단 — 마감 D-1~3 (시간이 먼저다) */
  if (src.revu) {
    const rp = reviewPick(src.revu, 4);
    arr(rp.picks, 4).forEach((c) => {
      const dd = dayDiff(today, c.deadline);
      if (!(dd >= 0 && dd <= 3)) return;
      push({
        id: inboxIdOf('review', c.id || c.title), kind: 'review', ref: c.id || c.title,
        team: 'review', teamName: DEPTS.review.name, icon: '🛍️',
        title: c.title, meta: [c.platform, c.type, '마감 ' + c.deadline].filter(Boolean).join(' · '),
        badge: c.dday || ('D-' + dd), goLabel: c.url ? '신청 열기' : '기록', url: c.url || '',
        detail: short(c.offer, 120),
      });
    });
  }

  /* 2) 산출물 결재 대기 — 일정 등록 대기(canApply)는 원클릭 실제 등록으로 */
  arr(src.arts, 200).filter((x) => x && (x.status === 'pending' || x.canApply)).slice(0, 5).forEach((a) => {
    const dd = DEPTS[a.dept] || { name: a.dept || '기타', icon: '📄', short: '기타' };
    const pl = a.pendingPayload || null;
    push({
      id: inboxIdOf('art', a.id), kind: 'artifact', ref: a.id,
      team: a.dept || 'system', teamName: dd.name, icon: dd.icon,
      title: short(a.title || a.headline || '산출물', 90),
      meta: [a.catLabel || '', shortTime(a.at)].filter(Boolean).join(' · '),
      badge: a.canApply ? '등록 대기' : '결재',
      goLabel: a.canApply ? '대시보드·캘린더에 넣기' : '승인', url: '',
      canApply: !!a.canApply,
      detail: a.canApply
        ? (pl ? short((pl.repeatWeekly ? '🔁 매주 ' + (WEEKDAY_KO[pl.weekday] || '') + '요일 총 ' + pl.count + '회 · ' : '🗓️ ') + (pl.date || '') + ' ' + (pl.time || '') + (pl.time2 ? '~' + pl.time2 : '') + ' ' + pl.title, 110) : '누르면 업무 대시보드·구글 캘린더에 들어갑니다')
        : short(a.headline || a.text, 120),
    });
  });

  /* 3) 비서 — 오늘 남은 일정 · 마감 임박 할 일 */
  if (src.work) {
    const sch = secretaryDigest(src.work, today);
    const nm = kstNow();
    const nowHM = nm.hh + ':' + nm.mi;
    arr(sch.today, 3).filter((e) => !e.time || e.time >= nowHM).slice(0, 2).forEach((e) => {
      push({
        id: inboxIdOf('sec-ev', (e.id || '') + '|' + e.title), kind: 'secretary', ref: 'ev:' + (e.id || e.title),
        team: 'secretary', teamName: DEPTS.secretary.name, icon: '🗓️',
        title: (e.time ? e.time + ' ' : '') + e.title,
        meta: '오늘 일정 · ' + (e.part || '개인'), badge: e.time || '오늘', goLabel: '준비 노트', url: '',
        detail: '비서가 바로 쓸 준비 3줄을 만듭니다',
      });
    });
    arr(sch.dueSoon, 3).slice(0, 2).forEach((t) => {
      push({
        id: inboxIdOf('sec-td', (t.id || '') + '|' + t.t), kind: 'secretary', ref: 'td:' + (t.id || t.t),
        team: 'secretary', teamName: DEPTS.secretary.name, icon: '✅',
        title: short(t.t, 80), meta: '마감 ' + (t.due || '-') + ' · 할 일', badge: t.due || '마감', goLabel: '준비 노트', url: '',
        detail: '마감 전에 볼 순서·준비물을 정리합니다',
      });
    });
  }

  /* 4) 경제 — 오늘 주의 종목(개인 알람 관심종목 · 1순위 테마) */
  arr((src.alerts && src.alerts.wl) || [], 3).forEach((name) => {
    push({
      id: inboxIdOf('econ', name), kind: 'econ', ref: String(name), team: 'economy', teamName: DEPTS.economy.name, icon: '📈',
      title: String(name) + ' — 주의 종목 점검',
      meta: '관심종목 · ' + (src.alerts && src.alerts.isToday ? '오늘 알람' : '기준 ' + ((src.alerts && src.alerts.date) || '-')),
      badge: '주의', goLabel: '지금 점검', url: '',
      detail: src.tabs && arr(src.tabs.themes, 1).length ? '오늘 1위 테마 ' + src.tabs.themes[0].name : '시세·공시·수급을 확인합니다',
    });
  });

  const order = { review: 0, artifact: 1, secretary: 2, econ: 3 };
  items.sort((a, b) => (order[a.kind] == null ? 9 : order[a.kind]) - (order[b.kind] == null ? 9 : order[b.kind]));
  return items;
}

/** [✅ 진행] — 종류별로 실제 일을 한다 */
async function inboxGo(item, base, bridgeUrl, bridgeKey) {
  if (!item) return { ok: false, message: '결재할 항목을 찾지 못했습니다.' };
  if (item.kind === 'artifact') {
    /* ⏳ 등록 대기(pendingPayload) 건은 승인 대신 실제 쓰기 — 업무 대시보드 + 구글 캘린더 */
    const arts = await soft(artifactListWithPending(), '산출물 목록', []);
    const found = arr(arts, 200).filter((x) => x && x.id === item.ref)[0];
    if (found && found.canApply) {
      const ap = await applyPendingArtifact(item.ref, bridgeUrl, bridgeKey);
      if (!ap.ok) return ap;
      return { ok: true, applied: true, message: ap.message, artifact: ap.artifact, inserted: ap.inserted, google: ap.google };
    }
    const hit = await artifactSetStatus(item.ref, 'approved');
    if (!hit) return { ok: false, message: '산출물을 찾지 못했습니다.' };
    return { ok: true, message: '결재 승인 — ' + short(hit.title, 40), artifact: { id: hit.id, title: hit.title, status: hit.status } };
  }
  if (item.kind === 'review') {
    return { ok: true, message: '체험단 진행으로 기록했습니다.', url: s(item.url, 300) };
  }
  if (item.kind === 'econ') {
    const name = s(item.ref, 20);
    const stock = await soft(stockDeepDive(name, base), '종목 딥서치', []);
    const lines = [];
    if (stock && stock.code) {
      if (stock.price) lines.push('현재가 ' + stock.price.price + '원 · ' + stock.price.change + '(' + stock.price.pct + '%) · ' + stock.price.market + ' ' + stock.price.at);
      if (stock.supply) lines.push('수급 ' + arr(stock.supply.lines, 3).join(' / ') + ' → 외인 ' + num(stock.supply.foreignBuyDays, 0) + '일 · 기관 ' + num(stock.supply.organBuyDays, 0) + '일');
      if (stock.dart) lines.push('DART 최근 ' + num(stock.dart.lookbackDays, 0) + '일 ' + num(stock.dart.counts && stock.dart.counts.total, 0) + '건' + (stock.dart.signal ? ' · ' + stock.dart.signal.label : ''));
      if (arr(stock.news, 3).length) lines.push('뉴스 ' + arr(stock.news, 3).map((n) => n.title).join(' · '));
      if (stock.fk) lines.push('F/K존 ' + stock.fk.date + ' ' + stock.fk.stateLabel);
    } else {
      lines.push('시세·공시 자료를 지금 읽지 못했습니다 — 관제탑에서 직접 확인하세요.');
      const tabs = await soft(loadTabsLive(base, []), '관제탑 실시간', []);
      if (tabs && arr(tabs.themes, 3).length) lines.push('오늘 주도 테마: ' + arr(tabs.themes, 3).map((t) => t.name + (t.avgPct ? ' ' + round1(t.avgPct) + '%' : '')).join(' · '));
    }
    const cat = catOf('economy', '주의 종목 점검', name);
    const title = name + ' 주의 종목 점검 — ' + kstNow().label;
    const art = {
      id: newId(), dept: 'economy', kind: '주의 종목 점검', cat: cat.key, catLabel: cat.label,
      title: title, headline: short(lines[0] || name + ' 점검', 160), text: lines.join('\n'),
      status: 'approved', at: new Date().toISOString(), request: name,
      report: { title: title, headline: short(lines[0] || '', 200), summary: [], sections: [{ heading: '⚠️ ' + name + ' 점검', bullets: lines }], actions: [], cautions: ['매매 권유가 아닙니다 — 실측 자료만 정리했습니다.'] },
    };
    await soft(artifactSave(art), '산출물 저장', []);
    return { ok: true, message: '주의 종목 점검을 산출물함에 넣었습니다.', artifact: { id: art.id, title: art.title, status: art.status } };
  }
  /* secretary — 준비 노트 */
  const work = await soft(loadWork([]), '업무 대시보드', []);
  const sch = work ? secretaryDigest(work, kstNow().date) : { today: [], dueSoon: [] };
  const label = s(item.title, 100);
  const lines = [];
  lines.push('■ 지금 확인할 것: ' + label);
  const nextEv = arr(sch.today, 4).filter((e) => { const hm = kstNow().hh + ':' + kstNow().mi; return !e.time || e.time >= hm; }).slice(0, 3);
  lines.push(nextEv.length ? '■ 오늘 남은 일정: ' + nextEv.map((e) => (e.time ? e.time + ' ' : '') + e.title).join(' · ') : '■ 오늘 남은 일정 없음');
  lines.push(arr(sch.dueSoon, 3).length ? '■ 마감 임박: ' + arr(sch.dueSoon, 3).map((t) => t.t + '(' + (t.due || '') + ')').join(' · ') : '■ 마감 임박 할 일 없음');
  lines.push('■ 준비 3줄: ① 자료·링크 확인 ② 5분 전 알림 ③ 끝나면 결과 한 줄 기록');
  const title = '비서 준비 노트 — ' + short(label, 40);
  const art = {
    id: newId(), dept: 'secretary', kind: '준비 노트', cat: 'secretary', catLabel: '🗓️ 비서',
    title: title, headline: lines[1], text: lines.join('\n'), status: 'approved', at: new Date().toISOString(), request: label,
    report: { title: title, headline: lines[1], summary: [], sections: [{ heading: '준비 노트', bullets: lines }], actions: [], cautions: [] },
  };
  await soft(artifactSave(art), '산출물 저장', []);
  return { ok: true, message: '비서 준비 노트를 만들었습니다.', artifact: { id: art.id, title: art.title, status: art.status } };
}

/* ────────────────────────────── 핸들러 ────────────────────────────── */

/* ══════════════════════════════════════════════════════════════════════
 * 🛠️ Gemini Tool Calling (Function Calling) — 8부서 전문 도구 라우터 (2026-12-05)
 *
 *  기존의 '단어 if 분기 + 단일 JSON 의도 분류'를 대표 지시창의 1차 경로에서 걷어낸다.
 *  · Gemini 에게 부서별 functionDeclarations(도구 이름·설명·파라미터)를 주고,
 *    모델이 지시를 읽고 **도구와 인자를 직접 골라 호출**한다(1턴은 mode ANY = 반드시 도구).
 *  · 도구 실행 결과(functionResponse)를 모델에 돌려주고, 최대 3턴 안에서
 *    추가 도구 호출 또는 최종 JSON 보고서를 받는다(Vercel 60초 보호: deadline 가드).
 *  · 도구는 두 종류다.
 *      - 실행형: 실제 조회·등록·분석을 끝내고 카드 페이로드를 바로 만든다
 *                (알라딘 도서·체험단·일정 대기·심화분석·네이버뉴스·교과서·학습현황·운영점검·수익 통계·특가)
 *      - 데이터형: 실측 목록만 돌려주고, 모델이 그 결과로 최종 보고서를 쓴다
 *                (네이버 블로그 검색 등 → 제목·요약·URL 실측이 그대로 카드에 남는다)
 *  · 파이프라인형(웹 딥리서치·원고·시장·종목)은 도구가 고른 파라미터를 기존 검증된
 *    파이프라인에 넘긴다(delegate) — 출력 품질·기존 버튼 회귀를 지키기 위해서다.
 *  · Gemini 가 죽거나 키가 없으면 null 을 돌려주고 기존 규칙 경로가 그대로 돈다(빈 화면 금지).
 * ══════════════════════════════════════════════════════════════════════ */

const TOOL_TURNS_MAX = 3;
/* 라우터 전체에 주는 시간 — 실패해도 기존 경로(최대 34초)가 60초 안에 끝나도록 24초로 묶는다 */
const TOOL_OP_DEADLINE_MS = 18000;
const TOOL_TURN_MAX_MS = 10000;      /* 도구 선택 1턴 상한 */

function ps(desc) { return { type: 'STRING', description: desc }; }
function pnum(desc) { return { type: 'NUMBER', description: desc }; }
function pbool(desc) { return { type: 'BOOLEAN', description: desc }; }
function parr(desc) { return { type: 'ARRAY', description: desc, items: { type: 'STRING' } }; }
function tdef(name, description, props, required) {
  return { name: name, description: description, parameters: { type: 'OBJECT', properties: props || {}, required: required || [] } };
}

/* ── 8부서 전문 도구 19개 ─────────────────────────────────────────── */
const TOOL_DECLS = {
  secretary: [
    tdef('add_schedule_pending',
      '일정을 업무 대시보드에 넣기 전 확인 카드로 만든다. "회의 넣어줘·잡아줘·등록"처럼 일정을 추가하라는 지시에 쓴다. 매주 반복("매주 목요일")은 repeatWeekly=true 와 weekday(일0 월1 화2 수3 목4 금5 토6)를 넣는다.',
      { title: ps('일정 이름만(날짜·시간·"넣어줘" 제외) 예: 중점과제 회의'), date: ps('YYYY-MM-DD — 없으면 빈 문자열'), time: ps('시작 24시간 HH:MM, 없으면 빈 문자열'), time2: ps('끝 시간 HH:MM, 없으면 빈 문자열'), memo: ps('회의 내용·둘째 줄 메모'), repeatWeekly: pbool('매주 반복이면 true'), weekday: pnum('반복 요일 0~6 (일0 월1 화2 수3 목4 금5 토6)') },
      ['title']),
    tdef('add_todo_pending',
      '할 일(체크리스트)을 확인 카드로 만든다. "할 일 추가·투두·체크리스트" 지시에 쓴다.',
      { title: ps('할 일 이름'), due: ps('마감일 YYYY-MM-DD, 없으면 빈 문자열'), memo: ps('메모') },
      ['title']),
    tdef('get_schedule_summary',
      '오늘·이번 주 일정과 마감 임박 할 일, 오늘의 운세를 실측으로 요약한다. "일정 정리·오늘 뭐 있어" 같은 조회 지시에 쓴다.',
      { range: ps('today 또는 week') }, []),
  ],
  research: [
    tdef('search_aladin_books',
      '알라딘에서 도서를 실제 검색해 판매지수(인기) 높은 순으로 돌려준다. 책·서적·도서·베스트셀러·신간·추천서를 찾는 모든 지시에 이 도구를 쓴다(소재·블로그 리서치가 아니다).',
      { query: ps('검색어 — 분야·주제만 (예: 주식, 이차전지). 지시어·개수·인기순 제외'), limit: pnum('권수 1~10, 기본 5') },
      ['query']),
    tdef('search_naver_blog',
      '네이버 블로그를 실제 검색해 제목·블로그명·요약·URL을 돌려준다. "블로그 N개 찾아줘·딥서치·리뷰 블로그" 지시에 쓴다. 항목을 고른 뒤의 후속 지시면 그 항목 제목을 query 로 넣는다.',
      { query: ps('검색어 — 항목 제목이나 주제'), count: pnum('개수 1~10, 기본 5') },
      ['query']),
    tdef('search_battery_kb',
      '사내 이차전지 교과서(6권·대백과)에서 관련 절과 실제 문장을 찾는다. 배터리·전극·수명·스웰링 같은 기술 지시에 쓴다.',
      { query: ps('기술 키워드·질문'), limit: pnum('절 개수 1~8, 기본 5') },
      ['query']),
    tdef('web_deep_research',
      '뉴스·블로그·논문을 모아 4단(핵심 요약·수치 비교·시사점·출처) 리서치 보고서를 쓴다. 특정 항목이 정해지지 않은 조사·동향·트렌드 지시에 쓴다.',
      { query: ps('조사 주제'), blogCount: pnum('경쟁 블로그 개수 1~8') },
      ['query']),
    tdef('deep_analyze_item',
      '이미 찾은 항목 1개(책·블로그·체험단·상품·종목)를 심화 분석한다. "심화분석·더 분석·이 책 어때·깊게 봐줘" 같은 후속 지시에 쓴다. 대표가 목록에서 고른 항목(selectedItem)이 있으면 반드시 그 항목을 다룬다.',
      { title: ps('항목 제목 — selectedItem 이 있으면 비워도 된다'), focus: ps('분석 초점(선택)') },
      []),
  ],
  review: [
    tdef('search_revu_campaigns',
      '레뷰·리뷰노트 체험단 캠페인을 실제 수집본에서 조건에 맞게 골라 신청 한마디까지 만든다. "체험단·캠페인 찾아줘" 지시에 쓴다.',
      { keywords: parr('찾는 대상 키워드 1~4개 (예: 한우, 소고기, 커피). 공통 제어어·조건어는 넣지 않는다'), type: ps('배송형 | 방문형 | 전체'), count: pnum('개수 1~15, 기본 5'), faceFree: pbool('얼굴 노출 없는 것만'), excludeKeywords: parr('빼고 싶은 말'), area: ps('동탄 같은 지역, 없으면 빈 문자열') },
      []),
  ],
  content: [
    tdef('draft_content',
      '블로그 원고·쇼츠 대본을 실제로 쓴다. "글 써줘·원고·쇼츠 대본" 지시에 쓴다. 고른 항목(selectedItem)이 있으면 그 항목만 근거로 쓴다.',
      { topic: ps('주제·제목'), format: ps('블로그 | 쇼츠 | 둘다'), count: pnum('원고 편수 1~3, 기본 1'), refs: parr('참고 자료 제목·URL') },
      []),
    tdef('handoff_to_studio',
      '콘텐츠 스튜디오로 주제·양식·참고자료를 넘길 준비를 한다. 주식·투자 책이면 theme=stockbook 양식이 자동으로 붙는다.',
      { topic: ps('주제·책 제목'), format: ps('블로그 | 쇼츠'), refs: parr('참고 자료') },
      []),
  ],
  economy: [
    tdef('get_market_live',
      '지금 시장(지수·주도 테마·수급)을 실측으로 읽어 시장 보고서를 쓴다. "시황·시장 흐름·오늘 증시" 지시에 쓴다.',
      { focus: ps('초점(선택) 예: 수급, 테마') }, []),
    tdef('diagnose_stock',
      '종목 1개를 1초 딥서치한다(현재가·수급 연속일·DART 공시·종목 뉴스·F/K존). "삼성전자 어때·종목 분석" 지시에 쓴다.',
      { name: ps('종목명 또는 6자리 코드') }, ['name']),
    tdef('search_naver_news',
      '네이버 뉴스에서 기사를 실제 검색해 제목·언론사·날짜·요약·링크를 돌려준다. "기사·뉴스 N건" 지시에 쓴다.',
      { query: ps('검색어'), count: pnum('개수 1~10, 기본 5') },
      ['query']),
  ],
  game: [
    tdef('get_kids_learning_status',
      '아이들 학습앱의 실제 상태(포켓몬 3슬롯 세이브·도감·코인·연속·오답, 영어 문법 학습지 진도)를 읽어 정리한다.',
      { focus: ps('초점(선택) 예: 문법, 산수') }, []),
  ],
  system: [
    tdef('check_api_health',
      '8부서가 읽는 자동화 소스의 응답·전일 여부를 1초 점검하고 손볼 것을 정리한다.',
      {}, []),
    tdef('audit_content_rules',
      '최근 콘텐츠 산출물이 발행 규칙(결론 선제시·질문형 소제목·수치 비교·부드러운 권고·이유 1줄)을 지켰는지 점검한다.',
      { limit: pnum('점검할 최근 산출물 수 1~8, 기본 5') }, []),
  ],
  monetize: [
    tdef('get_publish_stats',
      '발행·산출물 통계를 실측으로 센다 — 최근 산출물 수, 부서·종류별, 텔레그램 발송 회차.',
      { days: pnum('최근 며칠 1~30, 기본 7') }, []),
    tdef('get_hot_deals',
      '가족 특가 레이더의 실측 특가 목록(할인율·가격·링크)을 돌려준다. "특가·핫딜·할인" 지시에 쓴다.',
      { category: ps('분야(선택) 예: 키즈, 여행, 가전'), count: pnum('개수 1~15, 기본 8') }, []),
  ],
};

/* ── 도구 인자 정리 ─────────────────────────────────────────────── */
function toolStr(v, n) { return s(v, n || 120).replace(/\s+/g, ' ').trim(); }
/* HTML 엔티티(&#x27; &amp; …) 복원 — 네이버 검색 HTML 의 블로그명·제목에 섞여 들어온다 */
function decodeEnt(v) {
  return String(v == null ? '' : v)
    .replace(/&#x([0-9a-fA-F]+);/g, (m, h) => { try { return String.fromCharCode(parseInt(h, 16)); } catch (e) { return m; } })
    .replace(/&#(\d+);/g, (m, d) => { try { return String.fromCharCode(Number(d)); } catch (e) { return m; } })
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}
function toolNum(v, dflt, lo, hi) {
  const n = Number(v);
  const x = isFinite(n) && n > 0 ? n : dflt;
  return Math.max(lo, Math.min(hi, Math.round(x)));
}
function toolArr(v, max, len) {
  const a = Array.isArray(v) ? v : (v == null || v === '' ? [] : String(v).split(/[,\s]+/));
  return uniq(a.map((x) => s(x, len || 20).trim()).filter((x) => x.length >= 1)).slice(0, max || 4);
}
function toolDate(v) {
  const t = s(v, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : '';
}
function toolHm(v) {
  const t = s(v, 5);
  const m = t.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return '';
  return String(Math.min(23, Number(m[1]))).padStart(2, '0') + ':' + String(Math.min(59, Number(m[2]))).padStart(2, '0');
}

/* ── 선택 항목(selectedItem) — 후속 지시의 대상 고정 ───────────────── */
function selectedItemOf(b) {
  const x = b && b.selectedItem;
  if (!x || typeof x !== 'object') return null;
  const title = s(x.title, 140).trim();
  if (title.length < 2) return null;
  let data = null;
  if (x.data && typeof x.data === 'object') {
    try {
      const j = JSON.stringify(x.data);
      data = j.length > 5000 ? { text: j.slice(0, 5000) } : JSON.parse(j);
    } catch (e) { data = null; }
  } else if (x.data) data = { text: s(x.data, 2000) };
  return {
    n: num(x.n, 0) || null,
    kind: s(x.kind, 20) || 'item',
    title: title,
    sub: s(x.sub, 200),
    url: s(x.url, 400),
    data: data,
    dept: s(x.dept, 20),
  };
}
function selectedPromptLine(sel) {
  if (!sel) return '';
  return '\n[🎯 대표가 목록에서 고른 항목 — 이번 지시는 무조건 이 항목 하나만 대상으로 한다]\n' +
    JSON.stringify({ n: sel.n, kind: sel.kind, title: sel.title, sub: sel.sub, url: sel.url, data: sel.data }).slice(0, 3500) +
    '\n(다른 항목·다른 상품으로 바꾸지 않는다. 이 항목에 없는 값은 만들지 않는다.)';
}

/* ── 낮은 수준: 도구와 함께 Gemini 호출 ───────────────────────────── */
async function geminiToolTurn(opts) {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) return { ok: false, reason: 'missing_gemini_key' };
  const deadline = num(opts.deadline, Date.now() + TOOL_TURN_MAX_MS);
  const list = uniq([process.env.GEMINI_MODEL || 'gemini-3.6-flash', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.8-flash']);
  let lastErr = '';
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < list.length; i++) {
      const remain = deadline - Date.now();
      if (remain < 3000) return { ok: false, reason: 'deadline', detail: lastErr };
      const model = list[i];
      /* 모델마다 남은 시간을 나눠 준다 — 한 모델이 오래 붙잡으면 뒤 모델을 못 본다 */
      const share = Math.floor((remain - 1200) / Math.max(1, list.length - i));
      const budget = Math.max(3500, Math.min(TOOL_TURN_MAX_MS, share));
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), budget);
      try {
        const body = {
          systemInstruction: { parts: [{ text: opts.system }] },
          contents: opts.contents,
          tools: [{ functionDeclarations: opts.declarations }],
          toolConfig: { functionCallingConfig: { mode: opts.mode || 'AUTO' } },
          generationConfig: { temperature: opts.temperature == null ? 0.15 : opts.temperature, maxOutputTokens: opts.maxTokens || 1200 },
        };
        const r = await fetch(GEMINI_ROOT + model + ':generateContent?key=' + encodeURIComponent(key), {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body), signal: ctrl.signal,
        });
        if (!r.ok) {
          lastErr = model + ' HTTP ' + r.status + ' ' + String(await r.text()).slice(0, 120);
          continue;
        }
        const j = await r.json();
        const cand = (j.candidates || [])[0] || {};
        const parts = ((cand.content || {}).parts || []).filter((p) => p && (p.text || p.functionCall));
        const calls = parts.filter((p) => p.functionCall).map((p) => ({
          name: s(p.functionCall.name, 60), args: (p.functionCall.args && typeof p.functionCall.args === 'object') ? p.functionCall.args : {}, id: s(p.functionCall.id, 80),
        }));
        const text = parts.filter((p) => p.text).map((p) => p.text).join('').trim();
        if (!calls.length && !text) { lastErr = model + ' empty'; continue; }
        return { ok: true, model: model, parts: parts, functionCalls: calls, text: text };
      } catch (e) {
        lastErr = model + ' ' + String((e && e.message) || e).slice(0, 120);
      } finally {
        clearTimeout(timer);
      }
    }
  }
  return { ok: false, reason: 'gemini_failed', detail: lastErr };
}

/* ── 라우터 시스템 프롬프트 ───────────────────────────────────────── */
function toolSystemPrompt(ctx) {
  const d = ctx.dept;
  return '너는 폭스 컴퍼니(FOX Company) 24시간 AI 오피스의 ' + d.name + ' 담당 ' + d.staff + '다. 회사 대표는 이태수 님이다.\n' +
    '대표의 지시를 받으면 아래 도구(functionDeclarations) 중 지시에 가장 맞는 것을 골라 **인자와 함께 반드시 호출**한다.\n' +
    '규칙:\n' +
    '1) 1번째 답에서는 반드시 도구를 하나 이상 호출한다. 도구 없이 답하지 않는다.\n' +
    '2) 인자는 지시문에 있는 값만 쓴다. 개수·키워드·날짜·시간·유형이 지시에 없으면 도구 기본값을 쓴다. 지시에 없는 값을 만들지 않는다.\n' +
    '3) 수치·책·상품·캠페인·URL 은 도구가 돌려준 실제 값만 쓴다. 없으면 "자료 없음"이라고 쓴다.\n' +
    '4) 투자 권유·매수/매도 단정 금지. 근거와 확인할 것만 적는다.\n' +
    '5) 도구 결과가 오면 그 결과만으로 최종 보고서를 JSON 하나로 쓴다.\n' +
    '   {"title","headline","summary":[],"sections":[{"heading","bullets":[]}],"deliverable":{"kind","title","text"},"actions":[],"cautions":[]}\n' +
    '   deliverable.text 는 복사해 바로 쓸 수 있는 완성물, 첫 줄이 결론. 인사말·자기소개 금지.\n' +
    '6) 확인한 범위와 못 읽은 범위를 구분해 cautions 에 적는다. 한국어로 쓴다.\n' +
    (ctx.manualBlock ? '\n' + s(ctx.manualBlock, 1600) + '\n(↑ 이 매뉴얼은 형식·구성·조건의 최우선 기준이다. 지시와 부딪히면 매뉴얼을 따른다.)\n' : '') +
    (ctx.rules ? '\n[부서 고정 지침·기억 메모]\n' + s(ctx.rules, 1200) + '\n' : '') +
    (ctx.memo && ctx.memo !== ctx.rules ? '\n[추가 기억 메모]\n' + s(ctx.memo, 1200) + '\n' : '') +
    selectedPromptLine(ctx.selectedItem);
}

function toolUserText(ctx) {
  const prev = contextToPrompt(ctx.prevCtx);
  return '[대표 지시]\n' + ctx.task +
    '\n\n[기준 시각] ' + kstNow().label + ' KST' +
    (ctx.selectedItem ? '\n[고른 항목] ' + ctx.selectedItem.title : '') +
    (prev ? '\n\n' + prev + '\n(직전 산출물을 가리키는 "2번·그거·아까 것"은 위 번호·제목의 뜻이다.)' : '') +
    '\n\n지시에 맞는 도구를 골라 호출하라.';
}

/* ── 공통 페이로드 ───────────────────────────────────────────────── */
function toolPayload(ctx, report, extra, trace, model) {
  const at = kstNow().label;
  const x = extra || {};
  const base = {
    ok: true, action: 'company_write', dept: ctx.dept.key, deptName: ctx.dept.name, staff: ctx.dept.staff,
    request: ctx.task, report: report, aiOk: !!model, aiReason: model ? '' : 'gemini_skipped',
    route: 'tool-calling', toolCalls: trace || [],
    toolsUsed: uniq((trace || []).map((t) => t.name)),
    asOf: at, generatedAtKst: at, elapsedMs: Date.now() - num(ctx.started, Date.now()),
  };
  if (ctx.manualsMeta) base.manuals = ctx.manualsMeta;
  const merged = Object.assign(base, x);
  if (!merged.audit) merged.audit = numberAudit(JSON.stringify(report), JSON.stringify(x.auditFacts || report || {}));
  return merged;
}
async function toolSaveArtifact(ctx, kind, report, extra) {
  const cat = catOf(ctx.dept.key, kind, ctx.task);
  const art = Object.assign({
    id: newId(), dept: ctx.dept.key, kind: kind, cat: cat.key, catLabel: cat.label,
    title: report.title, headline: report.headline,
    text: (report.deliverable && report.deliverable.text) || '',
    status: 'pending', at: new Date().toISOString(), request: ctx.task,
    model: extra && extra.model ? extra.model : null, report: report,
  }, (extra && extra.art) || {});
  await soft(artifactSave(art), '산출물 저장', []);
  return { id: art.id, title: art.title, status: art.status, cat: cat.key, catLabel: cat.label, kind: kind };
}

/* 두 보고서의 목록 절을 합친다 — 모델이 목록을 빠뜨려도 실측 행은 카드에 남긴다 */
function mergeListSection(report, base) {
  if (!report || !base) return report;
  const listSec = (base.sections || [])[0];
  if (!listSec || !listSec.bullets || !listSec.bullets.length) return report;
  const has = (report.sections || []).some((x) => x && x.heading && x.heading === listSec.heading);
  if (!has) report.sections = [listSec].concat(report.sections || []);
  if (!report.deliverable || !report.deliverable.text) report.deliverable = base.deliverable;
  if (!report.title) report.title = base.title;
  if (!report.headline) report.headline = base.headline;
  return report;
}

/* ══════════════ 도구 실행기 — 실제 조회·등록·분석 ══════════════ */

const TOOL_DEFS = {
  /* ── 비서 ───────────────────────────────────────────────────── */
  add_schedule_pending: {
    dept: 'secretary',
    run: async (a, ctx) => {
      const when = parseWhen(ctx.task) || {};
      const wdRaw = Number(a.weekday);
      const repeat = a.repeatWeekly === true;
      const intent = {
        action: 'add_event',
        title: toolStr(a.title, 80),
        date: toolDate(a.date) || (repeat ? '' : (when.date || '')),
        time: toolHm(a.time) || toolHm(when.time),
        time2: toolHm(a.time2),
        memo: toolStr(a.memo, 300),
        repeatWeekly: repeat,
        weekday: repeat ? (Number.isInteger(wdRaw) && wdRaw >= 0 && wdRaw <= 6 ? wdRaw : (when.weekday == null ? null : when.weekday)) : null,
      };
      if (!intent.title) return { ok: false, error: '일정 이름(title)을 읽지 못했습니다' };
      const text = [intent.title, intent.date, intent.time, intent.memo].filter(Boolean).join(' ');
      const added = await secretaryAdd(text, ctx.body.confirmAction === true ? { intent: intent } : { dry: true, intent: intent });
      if (!added || !added.ok) {
        return { ok: false, error: (added && added.errorDetail) || added.error || '일정을 읽지 못했습니다', fatal: true };
      }
      if (added.kind === 'event' && ctx.body.confirmAction === true && ctx.bridgeUrl && added.ok && !added.dup) {
        added.google = await bridgeAddEvents(ctx.bridgeUrl, added, ctx.bridgeKey);
      }
      const dry = !!added.dry;
      if (dry) { added.needsConfirm = true; added.request = ctx.task; }
      const line = added.repeatWeekly
        ? '🔁 매주 ' + (WEEKDAY_KO[added.weekday] || '') + '요일 · 총 ' + num(added.count, 0) + '회 (' + arr(added.dates, 16)[0] + ' ~ ' + arr(added.dates, 16).slice(-1)[0] + ')' + (added.time ? ' · ' + added.time + (added.time2 ? '~' + added.time2 : '') : '')
        : '🗓️ ' + ((added.item && added.item.date) || intent.date || '') + ' ' + ((added.item && added.item.time) || intent.time || '시간 미정') + ' · ' + intent.title;
      const report = {
        title: '비서 — 일정 ' + (dry ? '확인 대기' : '등록') + ' · ' + intent.title,
        headline: added.message || line,
        summary: [line, dry ? '아직 저장하지 않았습니다 — 아래 [✅ 지금 대시보드·캘린더에 넣기]를 누르면 실제로 들어갑니다.' : '업무 대시보드에 실제로 저장했습니다.'],
        sections: [
          { heading: dry ? '⏳ 넣을 일정 (확인 대기)' : '✅ 등록한 일정', bullets: [line].concat(intent.memo ? ['메모: ' + intent.memo] : []) },
          { heading: '확인 범위', bullets: ['업무 대시보드(work_dashboard_v3) 실측 일정 ' + num((added.count || 1), 1) + '건' + (added.google ? ' · 구글 캘린더 ' + (added.google.ok ? num(added.google.added, 0) + '건 전달' : '전달 실패') : '')] },
        ],
        deliverable: { kind: dry ? '일정 대기' : '일정 등록 완료', title: intent.title, text: line + (intent.memo ? '\n메모: ' + intent.memo : '') },
        actions: dry ? ['[✅ 지금 대시보드·캘린더에 넣기]를 눌러 실제로 저장하세요.'] : ['캘린더에서 시간을 확인하세요.'],
        cautions: [],
      };
      const pend = dry ? pendingPayloadOf(added, ctx.task, intent) : null;
      const nowIso = new Date().toISOString();
      const kind = pend ? PENDING_ART_KIND : APPLIED_ART_KIND;
      const cat = catOf('secretary', kind, ctx.task);
      const art = {
        id: newId(), dept: 'secretary', kind: kind, cat: cat.key, catLabel: cat.label,
        title: report.title, headline: report.headline, text: report.deliverable.text,
        status: dry ? 'pending' : APPLY_STATUS, at: nowIso, request: ctx.task, model: null, report: report,
        pendingPayload: pend || undefined, aiIntent: intent,
        appliedAt: dry ? undefined : nowIso, statusAt: dry ? undefined : nowIso,
      };
      await soft(artifactSave(art), '산출물 저장', []);
      if (pend) { added.artifactId = art.id; added.pendingPayload = pend; }
      return {
        ok: true,
        payload: toolPayload(ctx, report, {
          inserted: added, artifact: { id: art.id, title: art.title, status: art.status, kind: art.kind, pendingPayload: pend || undefined },
          aiIntent: intent,
          sources: [{ label: '업무 대시보드 work_dashboard_v3', asOf: kstNow().label }],
          factErrors: added.google && added.google.ok === false ? ['구글 캘린더 전달 실패'] : [],
        }, ctx.trace, null),
        data: { ok: true, kind: added.kind, title: intent.title, date: intent.date, time: intent.time, repeatWeekly: !!intent.repeatWeekly, dry: dry },
      };
    },
  },

  add_todo_pending: {
    dept: 'secretary',
    run: async (a, ctx) => {
      const intent = { action: 'add_todo', title: toolStr(a.title, 80), date: toolDate(a.due), time: '', memo: toolStr(a.memo, 300) };
      if (!intent.title) return { ok: false, error: '할 일 이름(title)을 읽지 못했습니다' };
      const text = '할 일 추가: ' + intent.title + (intent.date ? ' (마감 ' + intent.date + ')' : '');
      const added = await secretaryAdd(text, ctx.body.confirmAction === true ? { intent: intent } : { dry: true, intent: intent });
      if (!added || !added.ok) return { ok: false, error: (added && added.errorDetail) || '할 일을 읽지 못했습니다', fatal: true };
      const dry = !!added.dry;
      if (dry) { added.needsConfirm = true; added.request = ctx.task; }
      const report = {
        title: '비서 — 할 일 ' + (dry ? '확인 대기' : '등록') + ' · ' + intent.title,
        headline: added.message || (dry ? '할 일로 넣을 준비가 됐습니다.' : '할 일에 넣었습니다.'),
        summary: [intent.title + (intent.date ? ' · 마감 ' + intent.date : ''), dry ? '아직 저장하지 않았습니다 — 확인 버튼을 누르면 들어갑니다.' : '업무 대시보드에 저장했습니다.'],
        sections: [{ heading: dry ? '⏳ 넣을 할 일 (확인 대기)' : '✅ 등록한 할 일', bullets: ['☐ ' + intent.title + (intent.date ? ' (마감 ' + intent.date + ')' : '')] }],
        deliverable: { kind: dry ? '할 일 대기' : '할 일 등록 완료', title: intent.title, text: '☐ ' + intent.title + (intent.date ? '\n마감: ' + intent.date : '') },
        actions: dry ? ['확인 버튼을 눌러 실제로 저장하세요.'] : ['오늘 할 일 목록에서 확인하세요.'],
        cautions: [],
      };
      const pend = dry ? pendingPayloadOf(added, ctx.task, intent) : null;
      const nowIso = new Date().toISOString();
      const kind = pend ? PENDING_ART_KIND : APPLIED_ART_KIND;
      const cat = catOf('secretary', kind, ctx.task);
      const art = {
        id: newId(), dept: 'secretary', kind: kind, cat: cat.key, catLabel: cat.label,
        title: report.title, headline: report.headline, text: report.deliverable.text,
        status: dry ? 'pending' : APPLY_STATUS, at: nowIso, request: ctx.task, model: null, report: report,
        pendingPayload: pend || undefined, aiIntent: intent,
      };
      await soft(artifactSave(art), '산출물 저장', []);
      if (pend) { added.artifactId = art.id; added.pendingPayload = pend; }
      return {
        ok: true,
        payload: toolPayload(ctx, report, {
          inserted: added, artifact: { id: art.id, title: art.title, status: art.status, kind: art.kind, pendingPayload: pend || undefined },
          sources: [{ label: '업무 대시보드 work_dashboard_v3', asOf: kstNow().label }],
        }, ctx.trace, null),
        data: { ok: true, kind: 'todo', title: intent.title, due: intent.date, dry: dry },
      };
    },
  },

  get_schedule_summary: {
    dept: 'secretary',
    run: async (a, ctx) => {
      const work = await loadWork([]);
      if (!work) return { ok: false, error: '업무 대시보드(work_dashboard_v3)를 읽지 못했습니다', fatal: true };
      const today = kstNow().date;
      const sch = secretaryDigest(work, today) || { today: [], week: [], todos: [], dueSoon: [], counts: {} };
      const saju = sajuToday(today);
      const base = {
        title: '비서 브리핑 — ' + kstNow().label,
        headline: sch.today.length ? '오늘 일정 ' + sch.today.length + '건 · 마감 임박 할 일 ' + sch.dueSoon.length + '개입니다.' : '오늘 등록된 일정이 없습니다. 미완료 할 일 ' + num(sch.counts.todos, 0) + '개.',
        summary: [
          '오늘 일정 ' + sch.today.length + '건 · 이번 주 ' + sch.week.length + '건',
          '미완료 할 일 ' + num(sch.counts.todos, 0) + '개(마감 임박 ' + sch.dueSoon.length + ')',
          saju ? saju.iljin + ' · ' + saju.sipsin + ' ' + saju.score + '점' : '사주 자료 없음',
        ],
        sections: [
          { heading: '오늘 일정', bullets: sch.today.map((e) => (e.time ? e.time + ' ' : '') + e.title) || ['없음'] },
          { heading: '이번 주', bullets: sch.week.map((e) => e.date + ' ' + (e.time || '') + ' ' + e.title) || ['없음'] },
          { heading: '마감 임박 할 일', bullets: sch.dueSoon.map((t) => '⏰ ' + t.t + ' (마감 ' + t.due + ')') || ['없음'] },
          { heading: '오늘의 운세', bullets: saju ? [saju.headline, '유리 ' + (saju.goodHour || '-') + ' · 주의 ' + (saju.badHour || '-')].concat(arr(saju.tips, 3)) : ['자료 없음'] },
        ],
        deliverable: { kind: '비서 브리핑', title: '오늘의 일정 요약', text: '■ 오늘\n' + (sch.today.map((e) => '· ' + (e.time || '시간 미정') + ' ' + e.title).join('\n') || '· 없음') + '\n\n■ 마감 임박\n' + (sch.dueSoon.map((t) => '· ' + t.t + ' (' + t.due + ')').join('\n') || '· 없음') },
        actions: ['오늘 일정 시간을 확인하세요.'],
        cautions: [],
      };
      return { ok: true, data: { workUpdatedAt: work.updatedAt, schedule: sch, saju: saju }, baseReport: base, extra: { schedule: sch, saju: saju } };
    },
  },

  /* ── 리서치 ─────────────────────────────────────────────────── */
  search_aladin_books: {
    dept: 'research',
    run: async (a, ctx) => {
      const q = toolStr(a.query, 40) || bookQueryOf(ctx.task);
      const n = toolNum(a.limit, 5, 1, 10);
      const plan = { q: q, n: n, by: 'tool' };
      const br = await runBookResearch(ctx.task, plan, ctx.keyConfigured, ctx.started);
      if (!br.ok) {
        return { ok: false, error: '알라딘에서 「' + q + '」 도서를 찾지 못했습니다', fatal: true, userMessage: '알라딘에서 「' + q + '」 도서를 찾지 못했습니다 — 검색어를 바꾸거나 잠시 뒤 [다시 시도]해 주세요.' };
      }
      const sbStudio = stockBookStudioOf(ctx.task, br.rows, br.q);
      const relay = [
        { dept: 'search', icon: '📚', label: '알라딘 도서 ' + br.rows.length + '권(검색어 ' + br.q + ' · ' + br.via + ')' },
        { dept: 'research', icon: '🧠', label: br.aiOk ? '한 줄 요약 Gemini(' + num(br.ms, 0) + 'ms)' : '요약 없음 — 실측 서지정보만' },
      ];
      const art = await toolSaveArtifact(ctx, '도서 리스트', br.report, {
        model: br.model || null,
        art: { books: br.rows, relay: relay, studio: sbStudio ? sbStudio.url : undefined, studioTheme: sbStudio ? sbStudio.theme : undefined },
      });
      return {
        ok: true,
        payload: toolPayload(ctx, br.report, {
          books: br.rows, bookQuery: br.q, bookVia: br.via, bookIntent: 'tool', aiOk: br.aiOk,
          aiReason: br.aiOk ? '' : 'book_summary_unavailable',
          studio: sbStudio ? sbStudio.url : undefined, studioPayload: sbStudio || undefined,
          next: nextSteps('research', intentOf(ctx.task), ctx.task), relay: relay, relayLine: relayLineOf('research', relay),
          artifact: art, sources: [{ label: '알라딘 도서 검색', asOf: kstNow().label }],
          factErrors: br.errors, access: { academic: false, papers: 0, limited: true, checked: '도서 서지정보 ' + br.rows.length + '권' },
          auditFacts: br.rows,
        }, ctx.trace, br.model || 'tool'),
        data: { query: br.q, count: br.rows.length, books: br.rows.map((x) => ({ n: x.n, title: x.title, authors: x.authors, salesPoint: x.salesPoint })) },
      };
    },
  },

  search_naver_blog: {
    dept: 'research',
    run: async (a, ctx) => {
      const sel = ctx.selectedItem;
      const q = (sel && sel.title) || toolStr(a.query, 60) || researchNewsQuery(ctx.task);
      const n = toolNum(a.count, 5, 1, 10);
      const dive = await blogDeepDive(q, n, { poolMax: Math.max(n + 2, 12) });
      const rows = arr(dive.items, n).map((x, i) => ({
        n: i + 1, title: decodeEnt(s(x.title, 140)), url: s(x.url, 400), blog: decodeEnt(s(x.blogName, 40)),
        snippet: decodeEnt(s(x.snippet, 240)), read: !!x.readOk, chars: num(x.chars, 0), headings: arr(x.headings, 5),
      }));
      if (!rows.length) return { ok: false, error: '네이버 블로그에서 「' + q + '」 결과가 없습니다', userMessage: '네이버 블로그에서 「' + q + '」 검색 결과가 없습니다.' };
      const readN = rows.filter((r) => r.read).length;
      const base = {
        title: '「' + q + '」 네이버 블로그 ' + rows.length + '건',
        headline: '네이버 블로그를 실제로 검색한 결과 ' + rows.length + '건입니다 — 제목·블로그·링크는 실측값입니다.',
        summary: rows.slice(0, 3).map((r) => r.n + '. ' + s(r.title, 60) + ' — ' + r.blog),
        sections: [{
          heading: '🌐 네이버 블로그 ' + rows.length + '건 (검색어 ' + q + ')',
          bullets: rows.map((r) => r.n + '. ' + r.title + ' — ' + (r.blog || '블로그') + (r.read ? ' · 본문 ' + r.chars + '자 확인' : ' · 본문 미확인') + '\n   ' + r.url + (r.snippet ? '\n   "' + r.snippet + '"' : '')),
        }],
        deliverable: {
          kind: '블로그 검색 결과', title: '「' + q + '」 블로그 ' + rows.length + '건',
          text: rows.map((r) => r.n + '. ' + r.title + '\n   · ' + (r.blog || '') + '\n   · ' + r.url + (r.snippet ? '\n   · ' + r.snippet : '')).join('\n\n'),
        },
        actions: ['링크를 열어 본문·수치를 확인하고 인용은 최소화하세요.'],
        cautions: ['✅ 확인 범위: 네이버 블로그 ' + rows.length + '건' + (readN ? ' · 본문 ' + readN + '건 확인' : '')],
      };
      return {
        ok: true,
        data: { query: q, count: rows.length, blogs: rows },
        baseReport: base,
        extra: {
          blogs: rows, blogQuery: q,
          relay: [{ dept: 'blog', icon: '🌐', label: '네이버 블로그 ' + rows.length + '건(검색어 ' + q + ' · 본문 ' + readN + '건)' }],
          sources: [{ label: '네이버 블로그 검색', asOf: kstNow().label }],
          factErrors: arr(dive.errors, 4),
          auditFacts: rows,
        },
        artKind: '블로그 검색 결과',
      };
    },
  },

  search_battery_kb: {
    dept: 'research',
    run: async (a, ctx) => {
      const q = toolStr(a.query, 100) || ctx.task;
      const kb = batteryMatch(q, toolNum(a.limit, 5, 1, 8));
      if (!kb.items.length) return { ok: false, error: '교과서에서 관련 절을 찾지 못했습니다', userMessage: '사내 이차전지 교과서에서 「' + q + '」 관련 절을 찾지 못했습니다.' };
      const rows = kb.items.map((x, i) => ({ n: i + 1, book: s(x.book, 40), chapter: s(x.chapter, 60), title: s(x.title, 80), score: num(x.score, 0), numbers: arr(x.numbers, 4), text: s(x.text, 700) }));
      const base = {
        title: '🔋 이차전지 교과서 — 「' + q + '」 ' + rows.length + '개 절',
        headline: '사내 보유 교과서 ' + rows.length + '개 절에서 관련 문장을 찾았습니다(' + num(kb.ms, 0) + 'ms).',
        summary: rows.slice(0, 3).map((r) => r.book + ' · ' + r.title),
        sections: [{
          heading: '🔋 교과서 발췌 ' + rows.length + '절',
          bullets: rows.map((r) => r.n + '. [' + r.book + '] ' + r.chapter + ' — ' + r.title + (r.numbers.length ? ' · 수치 ' + r.numbers.join(', ') : '') + (r.text ? '\n   "' + s(r.text, 260) + '"' : '')),
        }],
        deliverable: { kind: '교과서 발췌', title: q + ' 관련 교과서 절', text: rows.map((r) => '[' + r.book + '] ' + r.title + '\n' + s(r.text, 500)).join('\n\n') },
        actions: ['인용할 때 권명·장을 함께 적으세요.'],
        cautions: ['✅ 확인 범위: 교과서 ' + rows.length + '개 절 · 키워드 매칭'],
      };
      return { ok: true, data: { query: q, count: rows.length, items: rows.map((r) => ({ n: r.n, book: r.book, title: r.title })) }, baseReport: base, extra: { kb: rows, sources: [{ label: '이차전지 교과서 ' + rows.length + '절', asOf: kstNow().label }] }, artKind: '교과서 발췌' };
    },
  },

  deep_analyze_item: {
    dept: 'research',
    run: async (a, ctx) => {
      const sel = ctx.selectedItem;
      const title = sel ? sel.title : toolStr(a.title, 120);
      if (!title) return { ok: false, error: '분석할 항목이 없습니다', fatal: true, userMessage: '분석할 항목이 없습니다 — 목록에서 1번을 먼저 고르거나 제목을 적어 주세요.' };
      const focus = toolStr(a.focus, 120);
      const itemData = sel && sel.data ? sel.data : null;
      const [bb, nn] = await Promise.all([
        soft(naverBlogSearch(title, 3), '네이버 블로그', []),
        soft(naverNewsSearch(title, 3), '네이버 뉴스', []),
      ]);
      const blogs = arr(bb && bb.items, 3).map((x, i) => ({ n: i + 1, title: decodeEnt(s(x.title, 120)), url: s(x.url, 300), blog: decodeEnt(s(x.blogName, 40)) }));
      const news = arr(nn && nn.items, 3).map((x, i) => ({ n: i + 1, title: s(x.title, 120), url: s(x.url, 300), press: s(x.press, 20), when: s(x.when, 20) }));
      const facts = {
        item: { kind: sel ? sel.kind : 'item', title: title, sub: sel ? sel.sub : '', url: sel ? sel.url : '', data: itemData },
        focus: focus,
        blogs: blogs,
        news: news,
      };
      const prompt = {
        system:
          '너는 폭스 컴퍼니 리서치팀 리서처 여우다. 대표가 고른 항목 1개를 심화 분석한다. ' +
          '[항목 정보]·[실측 블로그·뉴스]에 있는 값만 근거로 쓰고, 없는 수치·가격·평점·판매량을 만들지 않는다. ' +
          '책·상품이면 "무엇을 다루는지 / 누구에게 맞는지 / 아쉬운 점 / 어떻게 쓸지"를, 캠페인이면 "조건·경쟁률·신청 전략"을 적는다. ' +
          '투자 권유·매수/매도 단정은 금지. 한국어, 결론 먼저. ' +
          (ctx.manualBlock ? '\n' + s(ctx.manualBlock, 1600) + '\n' : '') + (ctx.rules ? '\n[부서 지침]\n' + ctx.rules : ''),
        user: '[고른 항목]\n' + JSON.stringify(facts).slice(0, 6000) +
          '\n\nJSON: title, headline, summary[], sections[{heading,bullets}], deliverable{kind,title,text}, actions[], cautions[]. ' +
          'sections 는 ① 핵심 요약 ② 강점·아쉬운 점 ③ 이 항목으로 할 일(블로그·쇼츠·구매·신청) ④ 확인 범위. 블로그·뉴스 링크는 4번에 제목+URL로 적는다.',
        temperature: 0.35, maxTokens: 2200, schema: REPORT_SCHEMA,
      };
      const budget = Math.min(18000, Math.max(7000, (ctx.started + 52000) - Date.now()));
      const out = (ctx.keyConfigured && budget >= 6000) ? await geminiJson(prompt, budget) : { ok: false, reason: 'deadline' };
      const parsed = out.ok ? extractJson(out.text) : null;
      let report;
      if (parsed) report = normReport(parsed, ctx.dept);
      else {
        const dataObj = itemData && typeof itemData === 'object' ? itemData : {};
        const bul = [
          '제목: ' + title,
          sel && sel.sub ? '정보: ' + sel.sub : '',
          dataObj.authors ? '저자: ' + dataObj.authors : '',
          dataObj.publisher ? '출판사: ' + dataObj.publisher : '',
          dataObj.price != null ? '가격: ' + Number(dataObj.price).toLocaleString('ko-KR') + '원' : '',
          dataObj.salesPoint != null ? '판매지수: ' + Number(dataObj.salesPoint).toLocaleString('ko-KR') : '',
          sel && sel.url ? '링크: ' + sel.url : '',
        ].filter(Boolean);
        report = {
          title: '심화분석 — ' + s(title, 80),
          headline: '고른 항목 1개를 실측 정보와 블로그·뉴스 ' + (blogs.length + news.length) + '건으로 정리했습니다(Gemini 응답 없음 — 실측만).',
          summary: [title + (sel && sel.sub ? ' — ' + sel.sub : '')],
          sections: [
            { heading: '① 핵심 요약', bullets: bul },
            { heading: '② 강점·아쉬운 점', bullets: ['Gemini 응답이 없어 해석은 생략했습니다. 아래 블로그·뉴스를 직접 보세요.'] },
            { heading: '③ 이 항목으로 할 일', bullets: ['[📝 리뷰 블로그 5개]로 실제 후기를 찾고, [✍️ 스튜디오 넘기기]로 원고를 만드세요.'] },
            { heading: '④ 확인 범위', bullets: ['✅ 실측: 블로그 ' + blogs.length + '건 · 뉴스 ' + news.length + '건'].concat(blogs.map((b) => '#' + b.n + ' ' + b.title + ' — ' + b.url)).concat(news.map((n) => '📰 ' + n.title + ' — ' + n.url)) },
          ],
          deliverable: { kind: '항목 심화분석', title: title, text: bul.join('\n') + '\n\n' + blogs.map((b) => '· ' + b.title + ' ' + b.url).join('\n') },
          actions: ['블로그 링크를 열어 실제 사용 경험을 확인하세요.'],
          cautions: ['Gemini 응답 없음 — 실측 정보만 표시'],
        };
      }
      if (!(report.sections || []).some((x) => /링크|출처|확인 범위/.test(x.heading || ''))) {
        report.sections = (report.sections || []).concat([{
          heading: '④ 근거 링크 (실측)',
          bullets: blogs.map((b) => '🌐 ' + b.title + ' — ' + b.url).concat(news.map((n) => '📰 ' + n.title + ' — ' + n.url)).slice(0, 6),
        }]);
      }
      const art = await toolSaveArtifact(ctx, '항목 심화분석', report, { model: out.ok ? out.model : null, art: { item: { title: title, kind: sel ? sel.kind : 'item' }, blogs: blogs, news: news } });
      return {
        ok: true,
        payload: toolPayload(ctx, report, {
          item: { title: title, kind: sel ? sel.kind : 'item', sub: sel ? sel.sub : '', url: sel ? sel.url : '' },
          blogs: blogs, news: news, aiOk: !!parsed, aiReason: parsed ? '' : (out.reason || 'gemini_failed'),
          next: nextSteps('research', intentOf(ctx.task), ctx.task),
          relay: [{ dept: 'blog', icon: '🌐', label: '블로그 ' + blogs.length + '건' }, { dept: 'news', icon: '📰', label: '뉴스 ' + news.length + '건' }],
          artifact: art, sources: [{ label: '네이버 블로그·뉴스', asOf: kstNow().label }],
          factErrors: [], auditFacts: { blogs: blogs, news: news, item: facts.item },
        }, ctx.trace, out.ok ? out.model : 'tool'),
        data: { ok: true, analyzed: title, blogs: blogs.length, news: news.length },
      };
    },
  },

  web_deep_research: {
    dept: 'research',
    delegate: (a, ctx) => {
      const q = toolStr(a.query, 80);
      return { delegate: { task: ctx.task, note: 'research-deep', blogCount: toolNum(a.blogCount, 3, 1, 8), query: q } };
    },
  },

  /* ── 체험단 ─────────────────────────────────────────────────── */
  search_revu_campaigns: {
    dept: 'review',
    delegate: (a, ctx) => {
      const type = s(a.type, 6) === '배송형' ? '배송형' : (s(a.type, 6) === '방문형' ? '방문형' : '');
      return {
        delegate: {
          toolPlan: {
            type: type, faceFree: a.faceFree === true, noExtraCost: false,
            area: s(a.area, 6) === '동탄' ? '동탄' : '',
            keywords: toolArr(a.keywords, 4, 20),
            exclude: toolArr(a.excludeKeywords, 6, 20),
            n: toolNum(a.count, 5, 1, 15), explicit: true,
          },
        },
      };
    },
  },

  /* ── 콘텐츠 ─────────────────────────────────────────────────── */
  draft_content: {
    dept: 'content',
    delegate: (a, ctx) => {
      const fmtRaw = s(a.format, 10);
      const fmt = /쇼츠|릴스|대본/.test(fmtRaw) ? '쇼츠' : (/둘/.test(fmtRaw) ? '둘다' : '블로그');
      const n = toolNum(a.count, 1, 1, 3);
      const sel = ctx.selectedItem;
      const topic = sel ? sel.title : (toolStr(a.topic, 120) || ctx.task);
      const refs = toolArr(a.refs, 6, 80);
      let task;
      if (fmt === '쇼츠') task = '「' + topic + '」 주제로 쇼츠 45초 대본 ' + n + '편 써줘';
      else if (fmt === '둘다') task = '「' + topic + '」 관련 블로그 원고 ' + n + '편과 쇼츠 45초 대본 ' + n + '편 써줘';
      else task = '「' + topic + '」 관련 블로그 원고 ' + n + '편 써줘';
      if (sel && sel.data && typeof sel.data === 'object') task += '\n' + s(JSON.stringify(sel.data), 400);
      const context = sel
        ? '[선택한 항목 — 이 항목만 근거로 쓴다]\n' + JSON.stringify({ title: sel.title, sub: sel.sub, url: sel.url, data: sel.data }).slice(0, 3500)
        : (s(ctx.body && ctx.body.context, 3000) || '');
      return { delegate: { task: task, context: context, refs: refs } };
    },
  },

  handoff_to_studio: {
    dept: 'content',
    run: async (a, ctx) => {
      const sel = ctx.selectedItem;
      const topic = (sel && sel.title) || toolStr(a.topic, 100) || ctx.task;
      const fmt = /쇼츠|릴스|대본/.test(s(a.format, 10)) ? '쇼츠' : '블로그';
      const dataObj = sel && sel.data && typeof sel.data === 'object' ? sel.data : {};
      const book = sel && (sel.kind === 'book' || dataObj.authors)
        ? { title: sel.title, author: s(dataObj.authors, 60), publisher: s(dataObj.publisher, 40) }
        : null;
      const isStock = STOCK_INVEST_BOOK_RE.test([topic, book ? book.title : '', ctx.task].join(' '));
      const url = STUDIO.blog + '?go=blog' + (isStock ? '&theme=' + STUDIO_STOCKBOOK.theme : '');
      const refs = toolArr(a.refs, 6, 80);
      const report = {
        title: '✍️ 스튜디오로 넘길 준비 — ' + s(topic, 60),
        headline: (isStock ? '📘 주식·투자(기법·도서) 양식' : '✍️ 블로그 양식') + '으로 스튜디오를 엽니다. 주제·참고자료가 함께 전달됩니다.',
        summary: ['주제: ' + topic, '양식: ' + (isStock ? STUDIO_STOCKBOOK.label : '블로그 ' + fmt), '참고자료: ' + (refs.length || (book ? 1 : 0))] ,
        sections: [{
          heading: '전달 내용',
          bullets: ['주제: ' + topic, '양식: ' + (isStock ? STUDIO_STOCKBOOK.label : fmt)].concat(book ? ['책: ' + book.title + (book.author ? ' / ' + book.author : '') + (book.publisher ? ' / ' + book.publisher : '')] : []).concat(refs.length ? ['참고: ' + refs.slice(0, 3).join(' · ')] : []),
        }],
        deliverable: { kind: '스튜디오 핸드오프', title: topic, text: '주제: ' + topic + '\n양식: ' + (isStock ? STUDIO_STOCKBOOK.label : fmt) + '\n스튜디오: ' + url },
        actions: ['아래 [📱 스튜디오로 열기]를 누르면 생성 직전 상태로 채워집니다.'],
        cautions: [],
      };
      const art = await toolSaveArtifact(ctx, '스튜디오 핸드오프', report, { model: null, art: { studio: url, studioTheme: isStock ? STUDIO_STOCKBOOK.theme : undefined, books: book ? [book] : undefined, refs: refs } });
      return {
        ok: true,
        payload: toolPayload(ctx, report, {
          studio: url, studioPayload: { theme: isStock ? STUDIO_STOCKBOOK.theme : '', form: isStock ? STUDIO_STOCKBOOK.form : fmt, topic: topic, book: book, refs: refs },
          artifact: art, sources: [{ label: '콘텐츠 스튜디오', asOf: kstNow().label }],
        }, ctx.trace, 'tool'),
        data: { ok: true, topic: topic, studio: url },
      };
    },
  },

  /* ── 경제·증시 ──────────────────────────────────────────────── */
  get_market_live: {
    dept: 'economy',
    delegate: (a, ctx) => ({ delegate: { task: ctx.task, note: 'market-live' } }),
  },
  diagnose_stock: {
    dept: 'economy',
    delegate: (a, ctx) => {
      const name = toolStr(a.name, 30);
      if (!name) return { delegate: null, error: '종목명이 없습니다' };
      return { delegate: { task: name + ' 1초 딥서치 정리해줘', note: 'stock' } };
    },
  },
  search_naver_news: {
    dept: 'economy',
    run: async (a, ctx) => {
      const q = toolStr(a.query, 60) || researchNewsQuery(ctx.task);
      const n = toolNum(a.count, 5, 1, 10);
      const nn = await naverNewsSearch(q, n);
      const rows = arr(nn.items, n).map((x, i) => ({ n: i + 1, title: decodeEnt(s(x.title, 140)), url: s(x.url || x.link, 400), press: s(x.press || x.source, 20), when: s(x.when || x.pub, 24), summary: decodeEnt(s(x.summary, 300)) }));
      if (!rows.length) return { ok: false, error: '네이버 뉴스에서 「' + q + '」 결과가 없습니다', userMessage: '네이버 뉴스에서 「' + q + '」 기사를 찾지 못했습니다.' };
      const base = {
        title: '「' + q + '」 뉴스 ' + rows.length + '건',
        headline: '네이버 뉴스 실제 검색 결과 ' + rows.length + '건입니다(제목·언론사·링크 실측).',
        summary: rows.slice(0, 3).map((r) => r.n + '. ' + s(r.title, 60) + ' — ' + r.press),
        sections: [{ heading: '📰 뉴스 ' + rows.length + '건 (검색어 ' + q + ')', bullets: rows.map((r) => r.n + '. ' + r.title + ' — ' + (r.press || '언론사 미확인') + (r.when ? ' · ' + r.when : '') + '\n   ' + r.url) }],
        deliverable: { kind: '뉴스 목록', title: q + ' 뉴스 ' + rows.length + '건', text: rows.map((r) => r.n + '. ' + r.title + '\n   · ' + (r.press || '') + '\n   · ' + r.url).join('\n\n') },
        actions: ['원문에서 수치·인용을 확인하세요.'],
        cautions: ['✅ 확인 범위: 네이버 뉴스 ' + rows.length + '건'],
      };
      return { ok: true, data: { query: q, count: rows.length, news: rows.map((r) => ({ n: r.n, title: r.title, press: r.press })) }, baseReport: base, extra: { articles: rows, sources: [{ label: '네이버 뉴스 검색', asOf: kstNow().label }], auditFacts: rows }, artKind: '뉴스 목록' };
    },
  },

  /* ── 게임·학습 ──────────────────────────────────────────────── */
  get_kids_learning_status: {
    dept: 'game',
    run: async (a, ctx) => {
      const st = await gameStatus([]);
      const grammar = st.grammar || {};
      const slots = arr(st.slots, 5);
      const saves = st.saves;
      const base = {
        title: '학습앱 현황 — ' + kstNow().label,
        headline: saves ? ('도감 아린 ' + num(saves.dexP1, 0) + ' · 지안 ' + num(saves.dexP2, 0) + ' / 3슬롯 최근 저장 ' + (slots[0] ? shortTime(slots[0].at) : '없음')) : '가족 클라우드(0623)를 읽지 못했습니다.',
        summary: [],
        sections: [
          { heading: '3슬롯 세이브', bullets: slots.map((x) => x.label + ' · ' + shortTime(x.at)) || ['자료 없음'] },
          { heading: '학습 진도', bullets: saves ? ['아린 코인 ' + num(saves.coins.arin, 0) + ' · 연속 ' + num(saves.streakP1, 0) + '일 · 오답 ' + num(saves.wrongP1, 0) + '개', '지안 코인 ' + num(saves.coins.jian, 0) + ' · 연속 ' + num(saves.streakP2, 0) + '일 · 오답 ' + num(saves.wrongP2, 0) + '개', '오늘 플레이 ' + JSON.stringify(saves.plays || {}) + ' / 한도 ' + num(saves.quotaLimit, 5)] : ['자료 없음'] },
          { heading: '📝 영어 문법 학습지', bullets: arr(grammar.lines, 4).length ? arr(grammar.lines, 4) : ['아직 문법 학습지 클라우드 기록 없음'] },
          { heading: '앱별 학습 설정', bullets: arr(st.learning, 6).map((x) => x.app + ' · ' + x.name + ' (' + (x.level || x.diff || '') + (x.op ? ' · ' + x.op : '') + ')') || ['자료 없음'] },
        ],
        deliverable: { kind: '학습 현황', title: '아이들 학습 현황', text: (slots.map((x) => x.label + ' ' + shortTime(x.at)).join('\n') || '세이브 자료 없음') + '\n\n' + (arr(grammar.lines, 4).join('\n') || '문법 기록 없음') },
        actions: ['다음 학습은 문법 약점 태그부터 복습하세요.'],
        cautions: [],
      };
      return { ok: true, data: { slots: slots.length, saves: !!saves, grammar: !!grammar.lines }, baseReport: base, extra: { status: st, sources: [{ label: '가족 클라우드 0623 · grammar_0623', asOf: kstNow().label }] }, artKind: '학습 현황' };
    },
  },

  /* ── 시스템 ─────────────────────────────────────────────────── */
  check_api_health: {
    dept: 'system',
    run: async (a, ctx) => {
      const [ops, arts] = await Promise.all([opsStatus(ctx.base), soft(artifactListWithPending(), '산출물함', [])]);
      const okN = (ops.depts || []).filter((d) => d.ok).length;
      const staleLines = arr(ops.stale, 10).map((x) => '🕒 ' + x.key + ' — ' + x.date + ' (' + x.note + ')');
      const pend = Array.isArray(arts) ? arts.filter((x) => x.status === 'pending' || x.canApply).length : 0;
      const report = {
        title: '운영 점검 — ' + kstNow().label,
        headline: (ops.depts || []).length + '부서 중 ' + okN + '개 정상 · 점검 ' + num(ops.ms, 0) + 'ms' + (arr(ops.errors, 9).length ? ' · 응답 없음 ' + arr(ops.errors, 9).length + '건' : '') + (staleLines.length ? ' · 전일·지연 ' + staleLines.length + '건' : ''),
        summary: [
          '개인 알람 ' + (ops.alerts ? ops.alerts.date + (ops.alerts.isToday ? '(오늘)' : '(오늘 아님)') : '자료 없음'),
          '흐름표 ' + (ops.flow ? ops.flow.updated + ' · ' + ops.flow.slots + '슬롯' : '자료 없음') + ' / 브리핑 ' + (ops.briefing ? (ops.briefing.at || '').slice(0, 10) : '없음'),
          '결재 대기 ' + pend + '건',
        ],
        sections: [
          { heading: '자동화 상태', bullets: Object.keys(ops.checks || {}).map((k) => (((ops.stale || []).some((x) => x.key === k) ? '🟡 ' : (ops.checks[k].ok ? '🟢 ' : '🔴 ')) + k + ' · ' + ops.checks[k].ms + 'ms')) },
          { heading: '손볼 것', bullets: arr(ops.errors, 9).concat(staleLines).length ? arr(ops.errors, 9).concat(staleLines) : ['응답 없는 소스·전일 자료 없음'] },
          { heading: '결재·산출물함', bullets: ['대기 ' + pend + '건 · 전체 ' + (Array.isArray(arts) ? arts.length : 0) + '건'] },
        ],
        deliverable: { kind: '운영 점검표', title: '점검 결과', text: Object.keys(ops.checks || {}).map((k) => (ops.checks[k].ok ? '🟢 ' : '🔴 ') + k + ' ' + ops.checks[k].ms + 'ms').join('\n') + (staleLines.length ? '\n\n' + staleLines.join('\n') : '') },
        actions: arr(ops.errors, 9).concat(staleLines).length ? ['응답 없는 소스·전일 자료의 스케줄을 확인하세요.'] : ['없음'],
        cautions: staleLines,
      };
      const art = await toolSaveArtifact(ctx, '운영 점검표', report, { model: null });
      return { ok: true, payload: toolPayload(ctx, report, { ops: ops, artifact: art, sources: [{ label: '8부서 자동화 소스', asOf: kstNow().label }], factErrors: arr(ops.errors, 9) }, ctx.trace, 'tool'), data: { ok: okN, depts: (ops.depts || []).length } };
    },
  },

  audit_content_rules: {
    dept: 'system',
    run: async (a, ctx) => {
      const n = toolNum(a.limit, 5, 1, 8);
      const arts = await artifactList();
      const recent = arr(arts, 60).filter((x) => x && (x.dept === 'content' || x.dept === 'research' || x.dept === 'monetize')).slice(0, n);
      if (!recent.length) return { ok: false, error: '점검할 콘텐츠 산출물이 없습니다', userMessage: '최근 콘텐츠 산출물이 없습니다 — 원고를 1편 만든 뒤 점검하세요.' };
      const rows = recent.map((x, i) => {
        const text = String((x.report && x.report.deliverable && x.report.deliverable.text) || x.text || '');
        const title = s((x.report && x.report.title) || x.title, 60);
        const first = (text.split('\n').find((l) => String(l).trim().length > 1) || '').trim();
        const checks = [
          { k: '결론 선제시', ok: first.length > 0 && first.length <= 160 && !/^(안녕|반갑|오늘은|요즘)/.test(first), fix: '첫 줄을 결론 한 문장으로' },
          { k: '질문형 소제목', ok: /(\?|왜\b|까\?)/.test(text), fix: '"왜?" 질문형 소제목 1개 이상' },
          { k: '수치·비교', ok: /\d/.test(text), fix: '비교표·실측 수치 1개 이상' },
          { k: '부드러운 권고', ok: !/(무조건|반드시\s*(사|매수|매도)|폭등|오른다)/.test(text), fix: '단정 표현을 권고형으로' },
          { k: '이유 1줄', ok: /(때문|이유|근거|그래서|따라서)/.test(text), fix: '결론마다 이유 1줄' },
        ];
        const pass = checks.filter((c) => c.ok).length;
        return { n: i + 1, title: title, pass: pass, total: checks.length, fails: checks.filter((c) => !c.ok).map((c) => c.k + ' → ' + c.fix) };
      });
      const totalPass = rows.reduce((sum, r) => sum + r.pass, 0);
      const report = {
        title: '발행 규칙 점검 — 최근 ' + rows.length + '건',
        headline: rows.length + '건 중 ' + rows.filter((r) => r.pass === r.total).length + '건이 규칙을 모두 지켰습니다(항목 통과 ' + totalPass + '/' + (rows.length * 5) + ').',
        summary: rows.map((r) => r.n + '. ' + s(r.title, 40) + ' — ' + r.pass + '/' + r.total),
        sections: [
          { heading: '산출물별 점검', bullets: rows.map((r) => r.n + '. ' + r.title + ' — ' + r.pass + '/' + r.total + (r.fails.length ? '\n   · 미흡: ' + r.fails.join(' / ') : ' · 모두 통과')) },
          { heading: '기준', bullets: ['결론 선제시 · 질문형 소제목 · 수치·비교 · 부드러운 권고 · 이유 1줄'] },
        ],
        deliverable: { kind: '발행 점검표', title: '점검 결과', text: rows.map((r) => r.n + '. ' + r.title + ' ' + r.pass + '/' + r.total + (r.fails.length ? '\n  ' + r.fails.join('\n  ') : '\n  모두 통과')).join('\n\n') },
        actions: rows.some((r) => r.fails.length) ? ['미흡 항목이 있는 원고를 그 항목만 고쳐 다시 저장하세요.'] : ['그대로 발행해도 됩니다.'],
        cautions: ['자동 점검은 규칙 준수 여부만 봅니다 — 사실 확인은 별도입니다.'],
      };
      const art = await toolSaveArtifact(ctx, '발행 점검표', report, { model: null });
      return { ok: true, payload: toolPayload(ctx, report, { artifact: art, checks: rows }, ctx.trace, 'tool'), data: { ok: true, checked: rows.length } };
    },
  },

  /* ── 수익화 ─────────────────────────────────────────────────── */
  get_publish_stats: {
    dept: 'monetize',
    run: async (a, ctx) => {
      const days = toolNum(a.days, 7, 1, 30);
      const arts = await artifactList();
      const since = Date.now() - days * 86400000;
      const recent = arr(arts, 300).filter((x) => x && x.at && Date.parse(x.at) >= since);
      const byDept = {};
      const byKind = {};
      recent.forEach((x) => {
        const d = s(x.dept, 20) || '기타';
        byDept[d] = num(byDept[d], 0) + 1;
        const k = s(x.kind || (x.report && x.report.deliverable && x.report.deliverable.kind), 30) || '기타';
        byKind[k] = num(byKind[k], 0) + 1;
      });
      const sent = await soft(loadSentLog(ctx.base, []), '발송 원장', []);
      const sentN = arr(sent && sent.items, 200).filter((x) => x && x.date && Date.parse(x.date) >= since).length;
      const report = {
        title: '발행·산출물 통계 — 최근 ' + days + '일',
        headline: '최근 ' + days + '일 산출물 ' + recent.length + '건 · 텔레그램 발송 ' + sentN + '회.',
        summary: ['산출물 ' + recent.length + '건(전체 ' + arr(arts, 300).length + '건)', '부서: ' + Object.keys(byDept).map((k) => (DEPT_SHORT[k] || k) + ' ' + byDept[k]).join(' · '), '발송 ' + sentN + '회'],
        sections: [
          { heading: '부서별 산출물', bullets: Object.keys(byDept).map((k) => (DEPT_SHORT[k] || k) + ' — ' + byDept[k] + '건') || ['없음'] },
          { heading: '종류별', bullets: Object.keys(byKind).map((k) => k + ' — ' + byKind[k] + '건') || ['없음'] },
          { heading: '발송', bullets: ['텔레그램 ' + sentN + '회' + (sent && sent.days ? ' · 최근 ' + Object.keys(sent.days).slice(-3).join(', ') : '')] },
        ],
        deliverable: { kind: '발행 통계', title: '최근 ' + days + '일', text: '산출물 ' + recent.length + '건\n' + Object.keys(byDept).map((k) => (DEPT_SHORT[k] || k) + ' ' + byDept[k]).join('\n') },
        actions: ['산출물이 적은 부서의 루틴을 확인하세요.'],
        cautions: ['산출물함·발송 원장 실측만 셉니다(조회수·수익은 자료 없음).'],
      };
      const art = await toolSaveArtifact(ctx, '발행 통계', report, { model: null });
      return { ok: true, payload: toolPayload(ctx, report, { artifact: art, stats: { recent: recent.length, byDept: byDept, byKind: byKind, sent: sentN } }, ctx.trace, 'tool'), data: { ok: true, recent: recent.length, sent: sentN } };
    },
  },

  get_hot_deals: {
    dept: 'monetize',
    run: async (a, ctx) => {
      const n = toolNum(a.count, 8, 1, 15);
      const cat = toolStr(a.category, 20);
      let j = await soft(getJson(ctx.base + '/data/latest-deals.json', 10000, 300000), '특가 자료', []);
      if (!j || !arr(j.items, 30).length) j = await soft(getJson(PAGES_ORIGIN + '/data/latest-deals.json', 10000, 300000), '특가 자료(Pages)', []);
      let items = arr(j && j.items, 40);
      if (cat) {
        const hit = items.filter((x) => (String(x.category || '') + String(x.title || '')).indexOf(cat) >= 0);
        if (hit.length) items = hit;
      }
      items = items.slice(0, n);
      if (!items.length) return { ok: false, error: '특가 자료를 읽지 못했습니다', userMessage: '가족 특가 레이더 자료를 읽지 못했습니다(자료 없이 만들지 않습니다).' };
      const rows = items.map((x, i) => ({ n: i + 1, title: s(x.title, 120), category: s(x.category, 20), discountPct: num(x.discountPct, 0), price: s(x.price, 20), origPrice: s(x.origPrice, 20), place: s(x.place, 60), url: s(x.url, 400) }));
      const base = {
        title: '🎁 가족 특가 ' + rows.length + '건' + (cat ? ' — ' + cat : ''),
        headline: '특가 레이더 실측 ' + rows.length + '건입니다(할인율·가격·링크는 수집값 그대로).',
        summary: rows.slice(0, 3).map((r) => r.n + '. ' + s(r.title, 50) + ' — ' + r.price),
        sections: [{ heading: '🎁 특가 ' + rows.length + '건', bullets: rows.map((r) => r.n + '. ' + r.title + ' — ' + (r.discountPct ? r.discountPct + '% 할인 · ' : '') + r.price + (r.origPrice ? ' (정가 ' + r.origPrice + ')' : '') + '\n   ' + r.url) }],
        deliverable: { kind: '특가 목록', title: '특가 ' + rows.length + '건', text: rows.map((r) => r.n + '. ' + r.title + '\n   · ' + r.price + (r.discountPct ? ' · ' + r.discountPct + '%' : '') + '\n   · ' + r.url).join('\n\n') },
        actions: ['가격·잔여 좌석은 예약 페이지에서 다시 확인하세요.'],
        cautions: ['✅ 확인 범위: 특가 레이더 ' + rows.length + '건 · 수집 ' + s((j && (j.updatedAt || j.dataStamp)) || '', 20)],
      };
      return { ok: true, data: { count: rows.length, deals: rows.map((r) => ({ n: r.n, title: r.title, price: r.price })) }, baseReport: base, extra: { deals: rows, sources: [{ label: '가족 특가 레이더', asOf: kstNow().label }], auditFacts: rows }, artKind: '특가 목록' };
    },
  },
};

/* ── 도구 실행 ─────────────────────────────────────────────────── */
async function execToolCall(name, args, ctx) {
  const def = TOOL_DEFS[name];
  const t0 = Date.now();
  if (!def) return { ok: false, error: 'unknown_tool:' + name, ms: 0 };
  let r;
  try {
    if (def.delegate) r = def.delegate(args || {}, ctx);
    else r = await def.run(args || {}, ctx);
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 160), ms: Date.now() - t0 };
  }
  r = r || { ok: false, error: 'empty_tool_result' };
  r.ms = Date.now() - t0;
  if (r.ok === undefined) r.ok = !!(r.payload || r.delegate || r.data);
  return r;
}

/* 데이터형 도구 결과 → 최종 카드 (모델이 쓴 보고서 + 실측 목록) */
async function finalizeToolData(ctx, text, res, trace, model) {
  const base = res.baseReport || null;
  let report = null;
  if (text) {
    const parsed = extractJson(text);
    if (parsed) report = normReport(parsed, ctx.dept);
  }
  if (!report) report = base;
  if (!report) return null;
  if (base) report = mergeListSection(report, base);
  report = ensureDeliverable(report, ctx.dept);
  const extra = Object.assign({}, res.extra || {});
  const kind = res.artKind || (base && base.deliverable && base.deliverable.kind) || ctx.dept.deliverable;
  const art = await toolSaveArtifact(ctx, kind, report, { model: model || null, art: extra.art || {} });
  extra.artifact = art;
  if (extra.auditFacts) { extra.audit = numberAudit(JSON.stringify(report), JSON.stringify(extra.auditFacts)); delete extra.auditFacts; }
  return toolPayload(ctx, report, extra, trace, model);
}

/* 도구 없이 온 텍스트 답변 → 보고서로 감싼다(도구가 정말 필요 없는 잡담·질문) */
async function textOnlyPayload(ctx, text, trace, model) {
  const lines = String(text || '').split('\n').filter((l) => l.trim());
  const report = {
    title: ctx.dept.name + ' 답변 — ' + kstNow().label,
    headline: lines[0] || '',
    summary: [],
    sections: [{ heading: '답변', bullets: lines.slice(0, 8) }],
    deliverable: { kind: ctx.dept.deliverable, title: ctx.dept.name + ' 답변', text: String(text || '').slice(0, 6000) },
    actions: [],
    cautions: [],
  };
  const art = await toolSaveArtifact(ctx, ctx.dept.deliverable, report, { model: model || null });
  return toolPayload(ctx, report, { artifact: art }, trace, model);
}

/* ══════════════ 라우터 본체 — 최대 3턴 도구 루프 ══════════════ */
async function runToolRouter(ctx) {
  const decls = TOOL_DECLS[ctx.dept.key];
  if (!decls || !decls.length) return null;
  if (!ctx.keyConfigured) return null;              /* 키가 없으면 기존 규칙 경로 */
  const deadline = Math.min(num(ctx.started, Date.now()) + TOOL_OP_DEADLINE_MS, Date.now() + TOOL_OP_DEADLINE_MS);
  const system = toolSystemPrompt(ctx);
  const contents = [{ role: 'user', parts: [{ text: toolUserText(ctx) }] }];
  const trace = [];
  let lastData = null;
  let modelUsed = '';
  try {
    for (let turn = 0; turn < TOOL_TURNS_MAX; turn++) {
      const remain = deadline - Date.now();
      if (remain < 6000) break;
      const out = await geminiToolTurn({
        system: system, contents: contents, declarations: decls,
        mode: turn === 0 ? 'ANY' : 'AUTO',
        deadline: Math.min(deadline, Date.now() + TOOL_TURN_MAX_MS),
        maxTokens: 1200,
      });
      if (!out.ok) {
        ctx.trace = trace;
        if (lastData) {
          const p = await finalizeToolData(ctx, '', lastData, trace, modelUsed);
          if (p) return { payload: p, model: modelUsed, trace: trace };
        }
        return { failed: out.reason, detail: out.detail || '' };
      }
      modelUsed = out.model || modelUsed;
      if (out.functionCalls.length) {
        contents.push({ role: 'model', parts: out.parts });
        const responses = [];
        for (let i = 0; i < Math.min(2, out.functionCalls.length); i++) {
          const call = out.functionCalls[i];
          const t0 = Date.now();
          const res = await execToolCall(call.name, call.args, ctx);
          trace.push({ turn: turn + 1, name: call.name, args: call.args || {}, ok: res.ok !== false, ms: res.ms || (Date.now() - t0), error: res.error || '' });
          ctx.trace = trace;
          if (res.payload) {
            res.payload.toolCalls = trace;
            res.payload.toolsUsed = uniq(trace.map((t) => t.name));
            res.payload.route = 'tool-calling';
            return { payload: res.payload, model: modelUsed, trace: trace };
          }
          if (res.delegate) return { delegate: res.delegate, model: modelUsed, trace: trace, tool: call.name };
          if (res.fatal || (res.ok === false && !res.data && res.userMessage)) {
            return { failure: { code: res.error || 'tool_failed', message: res.userMessage || res.error || '도구 실행 실패', trace: trace } };
          }
          if (res.data) lastData = res;
          responses.push({
            functionResponse: {
              name: call.name, id: call.id,
              response: Object.assign({ ok: res.ok !== false }, res.data || {}, res.error ? { error: String(res.error).slice(0, 160) } : {}),
            },
          });
        }
        contents.push({ role: 'user', parts: responses });
        continue;
      }
      /* 도구 호출 없이 텍스트 — 1턴부터 그러면 도구 호출을 안 쓰는 백엔드/모델이므로 기존 경로로 넘긴다 */
      if (!trace.length) return { failed: 'no_tool_call', detail: String(out.text || '').slice(0, 80) };
      /* 데이터 도구 결과가 있으면 그것으로 보고서를 완성한다 */
      if (lastData) {
        const p = await finalizeToolData(ctx, out.text, lastData, trace, modelUsed);
        if (p) return { payload: p, model: modelUsed, trace: trace };
      }
      if (out.text) {
        return { payload: await textOnlyPayload(ctx, out.text, trace, modelUsed), model: modelUsed, trace: trace };
      }
      break;
    }
    ctx.trace = trace;
    if (lastData) {
      const p = await finalizeToolData(ctx, '', lastData, trace, modelUsed);
      if (p) return { payload: p, model: modelUsed, trace: trace };
    }
    return { exhausted: true, trace: trace };
  } catch (e) {
    ctx.trace = trace;
    return { failed: 'router_error', detail: String((e && e.message) || e).slice(0, 160), trace: trace };
  }
}

/* 선택 항목이 확실한 후속 지시 — Gemini 없이도 100% 그 항목만 대상으로 실행한다 */
function selectedFollowupOf(task, sel) {
  if (!sel) return null;
  const t = String(task || '');
  if (/(심화\s*분석|깊이\s*분석|더\s*분석|자세히\s*분석|심층\s*분석)/.test(t)) return { tool: 'deep_analyze_item', args: { title: sel.title } };
  if (/(리뷰|후기)?\s*블로그\s*(\d{1,2})?\s*개/.test(t) || /블로그.*(찾|딥서치|리뷰)/.test(t)) {
    const m = t.match(/블로그\s*(\d{1,2})\s*개/);
    return { tool: 'search_naver_blog', args: { query: sel.title, count: m ? Number(m[1]) : 5 } };
  }
  if (/(스튜디오|원고|글|쇼츠|대본)/.test(t) && /(넘겨|넘기|써|작성|만들)/.test(t)) return { tool: 'handoff_to_studio', args: { topic: sel.title, format: /쇼츠|대본/.test(t) ? '쇼츠' : '블로그' } };
  return null;
}

async function handle(req, res, body, keyConfigured) {
  const started = Date.now();
  const base = baseOf(req);
  const qs = (() => { try { return new URL(req.url || '/', 'http://localhost').searchParams; } catch (e) { return new URLSearchParams(); } })();
  const b = body || {};
  const action = (s(b.action || qs.get('action'), 30) || 'health').toLowerCase();
  const today = kstNow();
  const bridgeUrl = bridgeUrlOf(b);
  const bridgeKey = bridgeKeyOf(b);

  try {
    if (action === 'health' || action === 'ping') {
      return send(res, 200, {
        ok: true, action: 'company_health', keyConfigured,
        model: models()[0], generatedAtKst: today.label,
        depts: DEPT_KEYS.map((k) => ({ key: k, name: DEPTS[k].name, staff: DEPTS[k].staff, icon: DEPTS[k].icon, role: DEPTS[k].role })),
        api: base + '/api/company-task',
        telegram: !!(process.env.TELEGRAM_BOT_TOKEN || '').trim(),
        features: ['office', 'facts', 'write', 'morning', 'schedule', 'artifacts', 'approve', 'apply_pending', 'rules', 'rules_save', 'memo', 'memo_add', 'memo_del', 'manuals', 'manuals_save', 'manuals_add', 'send_telegram', 'dept_add', 'plan', 'feedback', 'routine', 'meeting', 'inbox', 'inbox_act', 'ops', 'tool_calling', 'selected_item'],
        batteryKb: BATTERY_KB ? { sections: arr(BATTERY_KB.sections, 1000).length, builtAt: BATTERY_KB.builtAt } : null,
      });
    }

    if (action === 'office') {
      const results = await Promise.all(DEPT_KEYS.map((k) => gather(k, base, { full: false, bridgeUrl, bridgeKey }).catch((e) => ({
        data: {}, sources: [], errors: [String((e && e.message) || e).slice(0, 120)], asOf: '',
      }))));
      const arts = await soft(artifactListWithPending(), '산출물함', []);
      const pending = Array.isArray(arts) ? arts.filter((x) => x.status === 'pending' || x.canApply) : [];
      const desks = {};
      DEPT_KEYS.forEach((k, i) => {
        const cnt = pending.filter((x) => x.dept === k).length;
        desks[k] = deskOf(k, results[i], { pending: cnt });
      });
      return send(res, 200, {
        ok: true, action: 'company_office', keyConfigured, generatedAtKst: today.label, date: today.date,
        elapsedMs: Date.now() - started, desks,
        pending: { count: pending.length, items: pending.slice(0, 6).map((x) => ({ id: x.id, dept: x.dept, title: x.title })) },
      });
    }

    if (action === 'morning') {
      const m = await morning(base, bridgeUrl, bridgeKey);
      return send(res, 200, Object.assign(m, { elapsedMs: Date.now() - started }));
    }

    if (action === 'schedule') {
      const work = await loadWork([]);
      if (!work) return fail(res, 200, 'no_work_dashboard', '업무 대시보드(work_dashboard_v3)를 읽지 못했습니다.');
      const sch = secretaryDigest(work, today.date);
      const gb = bridgeUrl ? await soft(bridgeAll(bridgeUrl, bridgeKey), '구글 브릿지', []) : null;
      return send(res, 200, { ok: true, action: 'schedule', updatedAt: work.updatedAt, schedule: sch, saju: sajuToday(today.date), google: gb && gb.ok ? { events: gb.events, mails: gb.mails, at: gb.at } : (gb ? { error: gb.errorDetail } : null), generatedAtKst: today.label });
    }

    if (action === 'artifacts') {
      const items = await artifactListWithPending();
      return send(res, 200, { ok: true, action: 'artifacts', items, pending: items.filter((x) => x.status === 'pending' || x.canApply).length });
    }

    if (action === 'apply_pending') {
      const id = s(b.id, 40);
      if (!id) return fail(res, 400, 'missing_id', '등록할 산출물 id 가 없습니다.');
      const r = await applyPendingArtifact(id, bridgeUrl, bridgeKey);
      const code = r.ok ? 200 : (r.error === 'not_found' ? 404 : 200);
      return send(res, code, Object.assign({ action: 'apply_pending' }, r));
    }

    if (action === 'approve') {
      const id = s(b.id, 40);
      if (!id) return fail(res, 400, 'missing_id', '결재할 산출물 id 가 없습니다.');
      const hit = await artifactSetStatus(id, s(b.status, 20) || 'approved');
      if (!hit) return fail(res, 404, 'not_found', '해당 산출물을 찾지 못했습니다.');
      return send(res, 200, { ok: true, action: 'approve', item: hit });
    }

    if (action === 'artifact_remove') {
      const id = s(b.id, 40);
      if (!id) return fail(res, 400, 'missing_id', '지울 산출물 id 가 없습니다.');
      const list = await artifactRemove(id);
      return send(res, 200, { ok: true, action: 'artifact_remove', items: list });
    }

    if (action === 'rules') {
      const r = await soft(rulesGet(), '부서 지침', []);
      return send(res, 200, { ok: true, action: 'rules', rules: r || {} });
    }

    if (action === 'rules_save') {
      const rules = b.rules && typeof b.rules === 'object' ? b.rules : {};
      const next = await rulesSave(rules);
      return send(res, 200, { ok: true, action: 'rules_save', rules: next });
    }

    /* 📒 업무 매뉴얼 — 전사 + 부서별 규칙 (영구: fox_company_manuals_v1) */
    if (action === 'manuals') {
      const deptKey0 = s(b.dept, 20) || (qs.get('dept') || '');
      let doc = manualsDocOf(null);
      let stored = false;
      let storeError = '';
      try { doc = await manualsGet(); stored = true; } catch (e) {
        storeError = String((e && e.message) || e).slice(0, 120);
      }
      return send(res, 200, {
        ok: true, action: 'manuals', manuals: doc, counts: manualCountsOf(doc),
        stored: stored, storeError: storeError || undefined,
        depts: DEPT_KEYS.map((k) => ({ key: k, name: DEPTS[k].name, icon: DEPTS[k].icon, staff: DEPTS[k].staff })),
        applied: deptKey0 && DEPTS[deptKey0] ? manualsForDept(doc, deptKey0).length : 0,
        prompt: deptKey0 && DEPTS[deptKey0] ? manualPromptBlock(manualsForDept(doc, deptKey0)) : '',
        max: MANUALS_MAX, len: MANUAL_LEN, code: SB.manuals,
      });
    }

    if (action === 'manuals_save') {
      const incoming = (b.doc && typeof b.doc === 'object') ? b.doc : (b.manuals && typeof b.manuals === 'object' ? b.manuals : null);
      if (!incoming) return fail(res, 400, 'missing_manuals', '저장할 매뉴얼(doc)이 없습니다.');
      const doc0 = manualsDocOf(incoming);
      try {
        const saved = await manualsPut(doc0);
        return send(res, 200, { ok: true, action: 'manuals_save', manuals: saved, counts: manualCountsOf(saved) });
      } catch (e) {
        return send(res, 200, {
          ok: false, action: 'manuals_save', error: 'manuals_store_failed',
          errorDetail: '매뉴얼을 서버에 저장하지 못했습니다 — ' + String((e && e.message) || e).slice(0, 100),
          manuals: doc0, counts: manualCountsOf(doc0), local: true,
        });
      }
    }

    if (action === 'manuals_add') {
      const scope = s(b.scope, 12) === 'dept' ? 'dept' : 'company';
      const dk = s(b.dept, 20);
      if (scope === 'dept' && !DEPTS[dk]) return fail(res, 400, 'unknown_dept', '부서(dept)가 올바르지 않습니다.');
      const line = s(b.text, MANUAL_LEN).trim();
      if (line.length < 2) return fail(res, 400, 'missing_text', '매뉴얼로 넣을 규칙을 2자 이상 적어 주세요.');
      try {
        const added = await manualsAdd(scope, dk, line, s(b.src, 10) || 'manual');
        if (!added) return fail(res, 400, 'manuals_add_failed', '매뉴얼을 저장하지 못했습니다(문장·범위 확인).');
        return send(res, 200, {
          ok: true, action: 'manuals_add', scope: scope, dept: scope === 'dept' ? dk : '',
          item: Object.assign({}, added.item, { no: manualNo(added.item.n) }),
          manuals: added.doc, counts: manualCountsOf(added.doc),
          message: '📒 매뉴얼 ' + manualNo(added.item.n) + ' 추가 — ' + line.trim(),
        });
      } catch (e) {
        return fail(res, 200, 'manuals_store_failed', '매뉴얼을 저장하지 못했습니다 — ' + String((e && e.message) || e).slice(0, 100));
      }
    }

    /* 🧠 부서 기억 메모 — 조회·추가·삭제 (영구: fox_company_rules_v1) */
    if (action === 'memo') {
      const memo = (await soft(memoGet(), '기억 메모', [])) || {};
      return send(res, 200, {
        ok: true, action: 'memo', memo: memo, rules: memoRulesOf(memo), max: MEMO_MAX, len: MEMO_LEN,
        depts: DEPT_KEYS.map((k) => ({ key: k, name: DEPTS[k].name, icon: DEPTS[k].icon })),
      });
    }

    if (action === 'memo_add') {
      const dk = s(b.dept, 20);
      if (!DEPTS[dk]) return fail(res, 400, 'unknown_dept', '부서(dept)는 ' + DEPT_KEYS.join(' / ') + ' 중 하나여야 합니다.');
      const line = s(b.text, MEMO_LEN);
      if (line.trim().length < 2) return fail(res, 400, 'missing_text', '기억할 문장을 2자 이상 적어 주세요.');
      let saved = null;
      try { saved = await memoAdd(dk, line, s(b.src, 10) || 'user'); } catch (e) {
        return fail(res, 200, 'memo_store_failed', '기억 메모를 저장하지 못했습니다 — ' + String((e && e.message) || e).slice(0, 80));
      }
      if (!saved) return fail(res, 400, 'memo_failed', '기억 메모를 저장하지 못했습니다(문장 확인).');
      const memo = (await soft(memoGet(), '기억 메모', [])) || {};
      return send(res, 200, {
        ok: true, action: 'memo_add', dept: dk, memo: saved.saved, added: saved.added,
        rules: memoRulesOf(memo), message: (saved.added ? '🧠 기억해 뒀습니다 — ' : '이미 기억하고 있습니다 — ') + line.trim(),
      });
    }

    if (action === 'memo_del') {
      const dk = s(b.dept, 20);
      if (!DEPTS[dk]) return fail(res, 400, 'unknown_dept', '부서(dept)가 올바르지 않습니다.');
      const id = s(b.id, 24);
      if (!id) return fail(res, 400, 'missing_id', '지울 메모 id 가 없습니다.');
      let left = null;
      try { left = await memoDel(dk, id); } catch (e) {
        return fail(res, 200, 'memo_store_failed', '기억 메모를 지우지 못했습니다 — ' + String((e && e.message) || e).slice(0, 80));
      }
      const memo = (await soft(memoGet(), '기억 메모', [])) || {};
      return send(res, 200, { ok: true, action: 'memo_del', dept: dk, memo: left || [], rules: memoRulesOf(memo), message: '메모를 지웠습니다.' });
    }

    /* ⏳ 아침 1초 결재함 */
    if (action === 'inbox') {
      const r = await inboxBuild(base);
      return send(res, 200, Object.assign({ ok: true, action: 'inbox' }, r));
    }

    if (action === 'inbox_act') {
      const id = s(b.id, 120);
      if (!id) return fail(res, 400, 'missing_id', '결재 항목 id 가 없습니다.');
      const act = s(b.act, 6) === 'go' ? 'go' : 'pass';
      const it = b.item && typeof b.item === 'object' ? {
        kind: s(b.item.kind, 20), ref: s(b.item.ref, 60), title: s(b.item.title, 120), url: s(b.item.url, 300),
      } : null;
      let result = { ok: true, message: '패스로 기록했습니다.' };
      if (act === 'go') result = await inboxGo(it, base, bridgeUrl, bridgeKey);
      await soft(inboxDecide(id, act), '결재 기록', []);
      return send(res, 200, Object.assign({ action: 'inbox_act', id: id, act: act }, result));
    }

    /* 🤝 합동 회의 — 주제 → 부서 2~3 의견 → 합의 실행안 1개 */
    if (action === 'meeting') {
      const topic = s(b.topic, 200).trim();
      if (topic.length < 2) return fail(res, 400, 'missing_topic', '회의 주제를 2자 이상 적어 주세요.');
      let keys = uniq(arr(b.depts, 3).map((k) => s(k, 20)).filter((k) => DEPTS[k]));
      if (keys.length < 2) keys = meetingDepts(topic);
      keys = keys.slice(0, 3);
      if (keys.length < 2) return fail(res, 400, 'bad_depts', '참석 부서를 2개 이상 골라 주세요.');
      const r = await meetingRun(base, topic, keys, keyConfigured);
      return send(res, 200, r);
    }

    if (action === 'send_telegram') {
      const text = s(b.text, 4000);
      if (!text.trim()) return fail(res, 400, 'missing_text', '보낼 내용이 비어 있습니다.');
      const header = s(b.title, 120) ? '🦊 ' + s(b.title, 120) + '\n\n' : '';
      const r = await sendTelegram(header + text, b.chatId);
      return send(res, 200, Object.assign({ action: 'send_telegram', dept: s(b.dept, 20) }, r));
    }

    if (action === 'dept_add') {
      let text = s(b.text || b.task, 300);
      if (text.length < 2) return fail(res, 400, 'missing_text', '넣을 일정·할 일을 적어 주세요.');
      /* 🧠 "앞으로 ~ 기억해" — 비서 지시창에서도 같은 기억 메모로 간다 */
      const memNote = memoryInstruction(text);
      if (memNote) {
        await soft(memoAdd('secretary', memNote.line, 'user'), '기억 메모', []);
        if (!memNote.rest) {
          const memoAll = (await soft(memoGet(), '기억 메모', [])) || {};
          return send(res, 200, {
            ok: true, action: 'company_memo', dept: 'secretary', memoSaved: true, memo: memoAll.secretary || [],
            message: '🧠 기억해 뒀습니다 — ' + memNote.line, generatedAtKst: kstNow().label,
          });
        }
        text = memNote.rest;
      }
      /* 🧠 자연어면 AI 의도 먼저(버튼은 natural:false 로 규칙 유지) — 미리보기와 실등록이 같은 의도를 쓴다 */
      const aiAdd = await aiIntentFor('secretary', text, b);
      if (b.confirm !== true) {
        // 🔒 1단계 게이트 — 아직 쓰지 않고 미리보기만 돌려준다
        const prev = await secretaryAdd(text, { dry: true, intent: aiAdd });
        if (prev && prev.ok) { prev.needsConfirm = true; prev.request = text; }
        return send(res, 200, Object.assign({ action: 'dept_add_preview', needsConfirm: true, request: text }, prev));
      }
      const r = await secretaryAdd(text, { intent: aiAdd });
      if (r.ok && !r.dup && r.kind === 'event' && bridgeUrl) {
        r.google = await bridgeAddEvents(bridgeUrl, r, bridgeKey);
      }
      if (r.ok) {
        const nowIso3 = new Date().toISOString();
        const item = {
          id: newId(), dept: 'secretary', kind: r.kind === 'todo' ? '할 일 등록 완료' : APPLIED_ART_KIND,
          title: (r.kind === 'todo' ? '할 일 · ' : '일정 · ') + (r.item.title || r.item.t),
          status: APPLY_STATUS, statusAt: nowIso3, appliedAt: nowIso3, at: nowIso3, request: text,
          headline: r.message + ' (' + (r.item.date || r.item.due || '') + ' ' + (r.item.time || '') + ')',
          text: r.message + '\n' + JSON.stringify(r.repeatWeekly ? { repeatWeekly: r.repeatWeekly, dates: r.dates, items: r.items } : r.item, null, 0),
          applyResult: {
            at: nowIso3, dup: !!r.dup, count: num(r.inserted, 0) || arr(r.items, 16).length || 1, message: s(r.message, 300),
            dates: arr(r.items, 16).map((x) => s(x.date, 12)).filter(Boolean),
            google: r.google ? { ok: !!r.google.ok, added: num(r.google.added, 0), total: num(r.google.total, 0) } : null,
          },
        };
        await soft(artifactSave(item), '산출물 저장', []);
      }
      return send(res, 200, Object.assign({ action: 'dept_add' }, r));
    }

    /* 🧠 의도만 확인하는 점검용 — 쓰기는 하지 않는다(verify 스크립트가 실서버에서 호출) */
    if (action === 'intent') {
      const text = s(b.task || b.text, 300);
      if (text.length < 2) return fail(res, 400, 'missing_task', '확인할 지시(task)를 2자 이상 적어 주세요.');
      const deptKey = s(b.dept, 20) || 'secretary';
      const prev = AI_INTENT_DEPTS.indexOf(deptKey) >= 0 ? await lastArtifactContext(deptKey) : null;
      const ai = await extractIntentWithAI(deptKey, text, { off: b.off === true, prev });
      return send(res, 200, {
        ok: ai.ok, action: 'intent', dept: deptKey, request: text,
        intent: ai.ok ? ai.intent : null, model: ai.model || '', reason: ai.reason || '', hadPrev: !!(ai.ok && ai.hadPrev),
        generatedAtKst: kstNow().label,
      });
    }

    if (action === 'feedback') {
      const id = s(b.id, 40);
      if (!id) return fail(res, 400, 'missing_id', '피드백할 산출물 id 가 없습니다.');
      const vote = s(b.vote, 8) === 'up' ? 'up' : 'down';
      const r = await artifactFeedback(id, vote, s(b.note, 200));
      if (!r.ok) return fail(res, 404, 'not_found', '해당 산출물을 찾지 못했습니다.');
      return send(res, 200, Object.assign({ action: 'feedback', vote: vote }, r));
    }

    if (action === 'routine') {
      if (b.save) {
        const saved = await routineSave(b.name, b.steps, b.id);
        if (!saved) return fail(res, 400, 'bad_routine', '루틴 단계(부서+지시)를 1개 이상 넣어 주세요.');
        return send(res, 200, { ok: true, action: 'routine_save', routine: saved.routine, routines: saved.saved, presets: routinePresets(), list: saved.saved.concat(routinePresets()) });
      }
      if (b.del) {
        const saved = await routineDel(b.del);
        return send(res, 200, { ok: true, action: 'routine_del', routines: saved, presets: routinePresets(), list: saved.concat(routinePresets()) });
      }
      const r = await soft(routineList(), '연쇄 루틴', []);
      const list = r || { saved: [], presets: routinePresets(), list: routinePresets(), active: defaultRoutine() };
      return send(res, 200, {
        ok: true, action: 'routine', routine: list.active, routines: list.saved,
        presets: list.presets, list: list.list, defaults: defaultRoutine(),
      });
    }

    if (action === 'ops') {
      const ops = await opsStatus(base);
      return send(res, 200, { ok: true, action: 'ops', ops, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started });
    }

    /* 이하 dept 필요 */
    const dept = DEPTS[s(b.dept, 20)];
    if (!dept) return fail(res, 400, 'unknown_dept', '부서(dept)는 ' + DEPT_KEYS.join(' / ') + ' 중 하나여야 합니다.');

    if (action === 'plan') {
      const task0 = s(b.task, 700);
      if (task0.length < 2) return fail(res, 400, 'missing_task', '지시(task)를 2자 이상 적어 주세요.');
      const plan = await buildPlan(dept.key, task0);
      return send(res, 200, Object.assign({ action: 'plan', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task0, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started }, plan));
    }

    if (action === 'facts') {
      const g = await gather(dept.key, base, { full: true, bridgeUrl, bridgeKey });
      const arts = await soft(artifactList(), '산출물함', []);
      const pending = Array.isArray(arts) ? arts.filter((x) => x.dept === dept.key && x.status === 'pending').length : 0;
      return send(res, 200, {
        ok: true, action: 'company_facts', dept: dept.key, deptName: dept.name, staff: dept.staff,
        card: deskOf(dept.key, g, { pending }), data: g.data, sources: g.sources, errors: g.errors,
        hasData: !!(g.sources && g.sources.length), asOf: g.asOf, elapsedMs: Date.now() - started,
      });
    }

    if (!['write', 'run', 'assign'].includes(action)) {
      return fail(res, 400, 'unknown_action', 'action 은 health / office / morning / facts / write / plan / schedule / artifacts / approve / apply_pending / feedback / routine / meeting / inbox / inbox_act / ops / rules / rules_save / memo / memo_add / memo_del / manuals / manuals_save / manuals_add / send_telegram / dept_add 중 하나여야 합니다.');
    }

    let task = s(b.task, 700);
    if (task.length < 2) return fail(res, 400, 'missing_task', '업무 지시(task)를 2자 이상 적어 주세요.');

    /* 🧠 "앞으로 ~ 위주로 기억해" — 부서 기억 메모에 저장하고, 같은 문장에 남은 일이 있으면 그대로 실행한다 */
    const memNote = memoryInstruction(task);
    if (memNote) {
      await soft(memoAdd(dept.key, memNote.line, 'user'), '기억 메모', []);
      if (!memNote.rest) {
        const memoAll = (await soft(memoGet(), '기억 메모', [])) || {};
        return send(res, 200, {
          ok: true, action: 'company_memo', dept: dept.key, deptName: dept.name, staff: dept.staff,
          memoSaved: true, memo: memoAll[dept.key] || [], request: task,
          message: '🧠 기억해 뒀습니다 — ' + memNote.line,
          generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
        });
      }
      task = memNote.rest;
    }

    /* 🔁 '이어서' 모드일 때만 직전 산출물 맥락을 읽는다 (새 작업 오염 방지) */
    const prevCtx = b.mode === 'continue' ? await lastArtifactContext(dept.key) : null;
    const prevBlock = contextToPrompt(prevCtx) ? '\n\n' + contextToPrompt(prevCtx) + '\n(직전 산출물을 가리키는 "2번·그거·아까 것"은 위 번호·제목의 뜻이다. 없는 값을 만들지 않는다.)' : '';

    const rulesAll = await soft(rulesGet(), '부서 지침', []);
    const rulesBase = (rulesAll && rulesAll[dept.key]) || s(b.rules, 600) || '';
    /* 📒 업무 매뉴얼 — 전사 + 이 부서 규칙을 '최우선 규칙'으로 프롬프트 맨 앞에 넣는다.
       화면이 보낸 최신본(body.manuals)이 있으면 그것을, 없으면 저장본(fox_company_manuals_v1)을 쓴다. */
    const manualsDocForWrite = await soft(manualsGet(), '업무 매뉴얼', null);
    const manualUse = manualsOfRequest(b, manualsDocForWrite, dept.key);
    const manualBlock = manualPromptBlock(manualUse.list);
    const manualMeta = {
      count: manualUse.list.length,
      company: manualUse.list.filter((x) => x.scope === 'company').length,
      dept: manualUse.list.filter((x) => x.scope === 'dept').length,
      source: manualUse.source,
      list: manualUse.list.map((x) => ({ n: manualNo(x.n), text: x.text, src: x.src, scope: x.scope })).slice(0, 20),
    };
    const rules = (manualBlock ? manualBlock + '\n\n' : '') + rulesBase;

    /* ══════════════════════════════════════════════════════════════════
     * 🛠️ Gemini Tool Calling — 지시를 도구 호출로 실행한다 (2026-12-05)
     *   ① 대표가 목록에서 고른 항목(selectedItem) + 후속 지시면 그 항목만 정확히 대상으로
     *      (Gemini 가 죽어도 deterministic 으로 실행 — 100% 보장)
     *   ② 체크박스 후보(candidates)나 빌더/칩 정형 명령(natural:false)은 라우터 우회
     *   ③ 그 밖에는 Gemini 가 부서 도구 19개 중 골라 호출(최대 3턴)
     *   ④ 라우터가 실패(키 없음·전 모델 오류)하면 예전 규칙 경로로 안전하게 폴백한다
     * ══════════════════════════════════════════════════════════════════ */
    const selectedItem = selectedItemOf(b);
    const hasCandidates = Array.isArray(b.candidates) && b.candidates.length > 0;
    const skipToolRouter = hasCandidates || b.natural === false;
    const memoAllTool = await soft(memoRulesCached(), '기억 메모', {});
    const toolCtx = {
      dept: dept, task: task, body: b, base: base, started: started, keyConfigured: keyConfigured,
      bridgeUrl: bridgeUrl, bridgeKey: bridgeKey, prevCtx: prevCtx, rules: rulesBase,
      memo: (memoAllTool && memoAllTool[dept.key]) || '', selectedItem: selectedItem, trace: [],
      /* 📒 매뉴얼 — 라우터가 곰 바로 지키도록 시스템 프롬프트에 따로 넣는다 */
      manualBlock: manualBlock, manualsMeta: manualMeta,
    };
    let toolRun = null;
    const followup = selectedFollowupOf(task, selectedItem);
    if (followup) {
      const fRes = await execToolCall(followup.tool, followup.args, toolCtx);
      const fTrace = [{ turn: 1, name: followup.tool, args: followup.args, ok: fRes.ok !== false, ms: fRes.ms || 0 }];
      toolCtx.trace = fTrace;
      if (fRes.payload) toolRun = { payload: fRes.payload, trace: fTrace, model: 'selected-item' };
      else if (fRes.data) {
        const fp = await finalizeToolData(toolCtx, '', fRes, fTrace, 'selected-item');
        if (fp) toolRun = { payload: fp, trace: fTrace, model: 'selected-item' };
      }
      if (!toolRun && fRes.fatal) toolRun = { failure: { code: fRes.error || 'tool_failed', message: fRes.userMessage || fRes.error || '선택 항목 실행 실패' } };
    } else if (!skipToolRouter) {
      toolRun = await runToolRouter(toolCtx);
    }
    if (toolRun && toolRun.payload) {
      if (toolRun.trace && toolRun.trace.length) {
        toolRun.payload.toolCalls = toolRun.trace;
        toolRun.payload.toolsUsed = uniq(toolRun.trace.map((t) => t.name));
      }
      toolRun.payload.manuals = manualMeta;
      return send(res, 200, toolRun.payload);
    }
    if (toolRun && toolRun.failure) {
      return fail(res, 200, toolRun.failure.code || 'tool_failed', toolRun.failure.message || '지시를 실행하지 못했습니다.',
        { dept: dept.key, deptName: dept.name, request: task, toolCalls: (toolRun.trace || toolCtx.trace), canRetry: true });
    }
    b.toolCalls = (toolRun && toolRun.trace) || toolCtx.trace || [];
    if (toolRun && toolRun.delegate) {
      const dg = toolRun.delegate;
      if (dg.task && typeof dg.task === 'string' && s(dg.task, 700).length >= 2) task = s(dg.task, 700);
      if (dg.context && typeof dg.context === 'string') b.context = s(dg.context, 4000);
      if (dg.toolPlan && typeof dg.toolPlan === 'object') b.toolPlan = dg.toolPlan;
      if (dg.intentOverride && typeof dg.intentOverride === 'object') b.intentOverride = dg.intentOverride;
      if (dg.query && !b.q) b.q = s(dg.query, 60);
      res._foxToolMeta = { trace: toolRun.trace || [], toolsUsed: uniq((toolRun.trace || []).map((t) => t.name)) };
    }

    /* 🧠 도구 라우터가 위임(delegate)했으면 2차 AI 의도 해석을 건너뛴다 */
    const aiIntent = (toolRun && toolRun.delegate) ? null : await aiIntentFor(dept.key, task, b);

    /* ── 리뷰: 실데이터 TOP5 + 당첨·리뷰 패턴 + 신청 한마디/바로 열기 ── */
    if (dept.key === 'review') {
      const revu = await soft(loadRevu(), '체험단 수집', []);
      if (!revu) return fail(res, 200, 'no_review_data', '체험단 수집 JSON 을 읽지 못했습니다(자료 없이 만들지 않습니다).');
      const today = kstNow().date;
      const biR = b.batchItem && typeof b.batchItem === 'object' ? b.batchItem : null;
      /* 🧭 지시대로 뽑는다 — "리스트 10개, 배송형이고 얼굴노출 안되는 조건" 이면 10건·배송형·얼굴노출 제외 */
      const ri = reviewIntent(task);
      /* 🛍️ 빠른 조건 토글이 보낸 구조화 filters — 지시문 파싱보다 우선한다(이중 반영).
         · 값은 정해진 것만 받는다(임의 확장 금지). 없으면 지시문 파싱 결과를 쓴다. */
      const rf = (b.filters && typeof b.filters === 'object') ? b.filters : null;
      /* 🛠️ 도구 라우터가 넘긴 조건(toolPlan) — 키워드·유형·개수를 그대로 쓴다(2026-12-05) */
      const tp = (b.toolPlan && typeof b.toolPlan === 'object') ? b.toolPlan : null;
      /* 🧠 AI 의도(체험단) — 버튼 토글(rf) 다음, 정규식(ri)보다 먼저 적용한다 */
      const rAi = (!rf && !tp && aiIntent && s(aiIntent.type, 6)) ? aiIntent : null;
      /* 🔎 상품·주제 키워드 — AI 가 읽은 값 우선, AI 가 없거나 비었으면 지시문 규칙 백업.
         버튼·루틴(natural:false)은 지시문이 곧 명령문이라 규칙 키워드를 쓰지 않는다. */
      const aiKw = arr(rAi && rAi.keywords, 4).map((k) => s(k, 20).trim()).filter(Boolean);
      const kw = aiKw.length ? aiKw : ((b && b.natural === false) ? [] : ri.keywords);
      const rFilters = tp
        ? {
          type: tp.type === '배송형' || tp.type === '방문형' ? tp.type : '',
          faceFree: tp.faceFree === true,
          noExtraCost: tp.noExtraCost === true,
          area: s(tp.area, 6) === '동탄' ? '동탄' : '',
          keywords: arr(tp.keywords, 4).map((k) => s(k, 20).trim()).filter(Boolean),
          exclude: arr(tp.exclude, 6).map((k) => s(k, 20)).filter(Boolean),
          explicit: true,
        }
        : rf
        ? {
          type: s(rf.type, 6) === '배송형' ? '배송형' : '',
          faceFree: rf.faceFree === true,
          noExtraCost: ri.noExtraCost,
          area: s(rf.area, 6) === '동탄' ? '동탄' : '',
          keywords: kw,
          explicit: true,
        }
        : rAi
          ? {
            type: rAi.type === '배송형' || rAi.type === '방문형' ? rAi.type : '',
            faceFree: rAi.noFaceExposure === true,
            noExtraCost: ri.noExtraCost,
            area: '',
            keywords: kw,
            exclude: arr(rAi.excludeKeywords, 6),
            explicit: true,
          }
          : { type: ri.type, faceFree: ri.faceFree, noExtraCost: ri.noExtraCost, keywords: kw, explicit: ri.explicit };
      /* 🔢 개수 — 지시에 숫자가 없으면 AI 가 1 을 돌려도 기본 5건으로 본다(한 건만 찾는 지시가 아니다) */
      const aiCount = Math.max(1, Math.min(15, num(rAi && rAi.count, 5) || 5));
      const wantN = tp ? Math.max(1, Math.min(15, num(tp.n, ri.wantN) || ri.wantN))
        : rf ? Math.max(1, Math.min(15, num(rf.n, ri.wantN) || ri.wantN))
        : rAi ? (ri.countExplicit ? aiCount : ri.wantN)
          : ri.wantN;
      const mentionFamily = ri.mentionFamily || rFilters.area === '동탄';
      const kwList = arr(rFilters.keywords, 4);
      let pick = reviewPick(revu, wantN, rFilters);
      if (biR) {
        const want = s(biR.label, 80);
        const hit = arr(revu.items, 5000).filter((c) => c && s(c.title, 120) === want)[0];
        const one = reviewPick({ items: hit ? [hit] : revu.items, meta: revu.meta }, 1, rFilters);
        pick = { collectedAt: pick.collectedAt, total: pick.total, liveAll: pick.liveAll, live: pick.live, soon: pick.soon, urgent: pick.urgent, filters: pick.filters, wantN: 1, picks: one.picks };
      }
      const relay = [{ dept: 'crawl', icon: '🛍️', label: '체험단 ' + arr(revu.items, 5000).length + '건(수집 ' + String(pick.collectedAt || '').slice(5, 16).replace('T', ' ') + ') · 마감 전 ' + num(pick.liveAll, pick.live) + '건' }];
      /* 📊 패턴 집계도 키워드가 있으면 그 키워드 캠페인만 본다 — '한우' 보고서에 디젤 클리너 통계가 섞이지 않게 */
      const patternSrc = kwList.length
        ? { meta: revu.meta, items: arr(revu.items, 5000).filter((c) => c && kwList.some((k) => revuKwText(c).indexOf(k) >= 0)) }
        : revu;
      const patterns = reviewPatterns(patternSrc, today);
      /* 🛑 키워드 조건에 맞는 캠페인이 0건 — 엉뚱한 상품으로 채우지 않고 솔직히 0건이라고 답한다(2026-12-04) */
      if (kwList.length && !pick.picks.length) {
        const kwLabel = kwList.join('·');
        const kwOnly = reviewPick(revu, 1, { keywords: kwList });      // 유형·얼굴 조건을 빼고 키워드만 봤을 때
        const typeWord = [rFilters.type, rFilters.faceFree ? '얼굴노출 없음' : '', rFilters.area ? '지역 ' + rFilters.area : '', rFilters.noExtraCost ? '자부담 없음' : ''].filter(Boolean);
        const headline = '현재 수집본(' + pick.total + '건) 중 \'' + kwLabel + '\' 조건 일치 캠페인이 0건입니다';
        const report = {
          title: '체험단 지원 패키지 — 0건 (\'' + kwLabel + '\')',
          headline: headline,
          summary: [
            '수집 ' + pick.total + '건 · 마감 전 ' + num(pick.liveAll, 0) + '건',
            '조건: 키워드 \'' + kwLabel + '\'' + (typeWord.length ? ' · ' + typeWord.join(' · ') : ''),
            '다른 상품으로 채우지 않고 0건 그대로 알려 드립니다.',
          ],
          sections: [
            { heading: '왜 0건인가', bullets: [
              kwOnly.live > 0
                ? '키워드 \'' + kwLabel + '\'만 보면 마감 전 ' + kwOnly.live + '건이 있지만, ' + (typeWord.join('·') || '지정 조건') + ' 조건에서 모두 빠졌습니다.'
                : '수집본 ' + pick.total + '건 안에서 \'' + kwLabel + '\'' + koJosa(kwLabel, '이', '가') + ' 들어간 캠페인을 찾지 못했습니다.',
              '마감 전 캠페인 ' + num(pick.liveAll, 0) + '건을 기준으로 확인했습니다(수집 ' + String(pick.collectedAt || '').slice(5, 16).replace('T', ' ') + ').',
            ] },
            { heading: '다음에 할 수 있는 것', bullets: [
              '키워드를 넓혀 다시 지시하세요 — 예: \'' + kwLabel + '\' → 상위 품목·브랜드·용도',
              typeWord.length ? '유형·얼굴·자부담 조건을 풀고 \'' + kwLabel + '\'만으로 다시 찾아보세요.' : '조건을 바꾸지 않았다면 다음 수집(06:50) 뒤 다시 찾아보세요.',
            ] },
          ],
          deliverable: {
            kind: '체험단 지원 패키지',
            title: headline,
            text: headline + '\n· 수집 ' + pick.total + '건 / 마감 전 ' + num(pick.liveAll, 0) + '건\n· 조건: 키워드 ' + kwLabel + (typeWord.length ? ' · ' + typeWord.join(' · ') : '') +
              '\n· 다른 상품으로 채우지 않았습니다. 실제로는 이 조건의 캠페인이 없습니다.',
          },
          actions: ['키워드를 넓히거나 유형·얼굴 조건을 풀어 다시 지시하세요.'],
          cautions: ['0건은 캠페인을 만들지 않고 수집본(' + pick.total + '건)만 본 결과입니다.'],
          patterns: null,
        };
        const cat0 = catOf('review', '체험단 지원 패키지', task);
        const art0 = {
          id: newId(), dept: dept.key, kind: report.deliverable.kind, cat: cat0.key, catLabel: cat0.label,
          title: report.title, headline: report.headline, text: report.deliverable.text, status: 'pending',
          at: new Date().toISOString(), request: task, model: null,
          report, picks: [], relay,
        };
        await soft(artifactSave(art0), '산출물 저장', []);
        return send(res, 200, {
          ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff,
          request: task, report, audit: numberAudit(JSON.stringify(report), JSON.stringify(pick)), relay, relayLine: relayLineOf('review', relay),
          picks: [],
          artifact: { id: art0.id, title: art0.title, status: art0.status, cat: cat0.key, catLabel: cat0.label },
          model: null, aiOk: false, aiReason: 'keyword_zero',
          data: Object.assign({}, pick, { picks: [], keywords: kwList, keywordLive: kwOnly.live }), patterns: null,
          sources: [{ label: '체험단 수집', asOf: pick.collectedAt }], factErrors: [],
          asOf: pick.collectedAt, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
        });
      }
      const prompt = {
        system:
          '너는 체험단·리뷰팀 스카우트 폭스다. 아래 [실측 캠페인]만 근거로 지원 추천과 신청 한마디를 쓴다. ' +
          '캠페인 제목·마감일·플랫폼·제공내역은 자료 그대로 쓰고, 없는 캠페인을 만들지 않는다. ' +
          (kwList.length ? '지시한 키워드(\'' + kwList.join('·') + '\')와 무관한 상품으로 채우지 않는다. ' : '') +
          '[당첨·리뷰 패턴]은 실측 집계다 — 왜 이 ' + pick.picks.length + '건이 유리한지 이 패턴으로 설명한다. ' + (rules ? '\n[부서 고정 지침]\n' + rules : ''),
        user:
          '[배정 업무] ' + task + prevBlock + '\n[기준] ' + kstNow().label + ' KST' +
          (mentionFamily ? ' · 4인 가족(초등·유아, 경기 동탄)' : '') + '\n' +
          '[지켜야 할 조건 — 이 조건에 맞는 캠페인만 골랐다]\n' +
          JSON.stringify({
            요청건수: wantN, 유형: rFilters.type || '제한 없음',
            키워드: kwList.length ? kwList.join('·') : '제한 없음',
            얼굴노출: rFilters.faceFree ? '없는 캠페인만' : '제한 없음',
            자부담: rFilters.noExtraCost ? '없는 캠페인만' : '제한 없음',
            지역: rFilters.area || '제한 없음',
            실제선별: pick.picks.length + '건',
          }) + '\n' +
          (mentionFamily ? '' : '- ⛔ 이 지시에는 가족·지역(동탄) 조건이 없다. "4인 가족", "동탄", "아이와 함께" 같은 말을 쓰지 않는다.\n') +
          (pick.picks.length < wantN ? '- ⚠️ 조건에 맞는 캠페인이 ' + pick.picks.length + '건뿐이다(요청 ' + wantN + '건). 없는 캠페인을 만들거나 조건에 안 맞는 캠페인을 섞지 말고, 모자란 이유를 한 줄로 밝힌다.\n' : '') +
          '[실측 캠페인]\n' + JSON.stringify(pick.picks) +
          '\n[당첨·리뷰 패턴 집계]\n' + JSON.stringify(patterns) +
          '\n\n각 캠페인마다 (1) ' + (kwList.length ? '키워드 \'' + kwList.join('·') + '\'와 어떻게 맞는지 한 줄(제목·제공내역 근거), ' : '') +
            (rFilters.explicit ? '왜 이 조건(유형·얼굴노출·지역·자부담)에 맞는지' : (mentionFamily ? '왜 이 집에 맞는지' : '왜 이 지시에 맞는지')) + ' 한 줄, (2) 그대로 복사해 지원란에 넣을 신청 한마디 2~3문장, (3) 마감·주의. ' +
          '당첨됐을 때 쓸 리뷰 초안은 1건만 400자 내외로 쓴다.',
        temperature: 0.35, maxTokens: 2000,
        schema: {
          type: 'object',
          properties: {
            headline: { type: 'string' },
            picks: {
              type: 'array',
              items: {
                type: 'object',
                properties: { id: { type: 'string' }, why: { type: 'string' }, applyLine: { type: 'string' }, caution: { type: 'string' } },
                required: ['id', 'why', 'applyLine'],
              },
            },
            draft: { type: 'object', properties: { title: { type: 'string' }, text: { type: 'string' } }, required: ['text'] },
            actions: { type: 'array', items: { type: 'string' } },
          },
          required: ['headline', 'picks'],
        },
      };
      const out = keyConfigured ? await geminiJson(prompt, 32000) : { ok: false, reason: 'missing_gemini_key' };
      const ai = out.ok ? extractJson(out.text) : null;
      const byId = {};
      arr(ai && ai.picks, 8).forEach((p) => { if (p && p.id) byId[String(p.id)] = p; });
      const merged = pick.picks.map((p) => {
        const a = byId[p.id] || {};
        return Object.assign({}, p, {
          why: s(a.why, 300) || (rFilters.explicit
            ? '지시한 조건(' + [kwList.length ? '키워드 ' + kwList.join('·') : '', rFilters.type || '', rFilters.faceFree ? '얼굴 노출 없음' : '', rFilters.area ? '지역 ' + rFilters.area : '', rFilters.noExtraCost ? '자부담 없음' : ''].filter(Boolean).join('·') + ')에 맞습니다.'
            : (p.type === '배송형' ? '배송형이라 일정 부담 없이 써 볼 수 있습니다.' : '방문형 후기 소재로 맞습니다.')),
          applyLine: s(a.applyLine, 700) || reviewApplyLine(p, { family: mentionFamily, faceFree: rFilters.faceFree }),
          caution: s(a.caution, 200) || (p.flags && p.flags.extraCost ? '자부담 있음 — 신청 전 확인' : ''),
          openLabel: p.url ? '🚀 신청 페이지 바로 열기' : '🔗 신청 링크 없음',
        });
      });
      const condLine = [kwList.length ? '키워드 ' + kwList.join('·') : '', rFilters.type ? '유형 ' + rFilters.type : '', rFilters.faceFree ? '얼굴노출 없음' : '', rFilters.area ? '지역 ' + rFilters.area : '', rFilters.noExtraCost ? '자부담 없음' : ''].filter(Boolean).join(' · ');
      const shortOf = Math.max(0, wantN - merged.length);
      const report = {
        title: '체험단 지원 패키지 — ' + merged.length + '건' + (kwList.length ? ' (\'' + kwList.join('·') + '\')' : '') + (rFilters.type ? ' (' + rFilters.type + ')' : ''),
        headline: s(ai && ai.headline, 300) || ('마감 전 ' + pick.live + '건 중 ' + (condLine ? condLine + ' 조건에 맞는 ' : '조건에 맞는 ') + merged.length + '건을 골랐습니다.' + (shortOf ? ' (요청 ' + wantN + '건 중 ' + shortOf + '건 부족)' : '')),
        summary: [
          '수집 ' + pick.total + '건 · 마감 전 ' + pick.live + '건' + (condLine ? ' · 조건(' + condLine + ') 통과 ' + merged.length + '건' : '') + (shortOf ? ' (요청 ' + wantN + '건)' : ''),
          '선별 기준: ' + (condLine || '마감·경쟁률·카테고리'),
          '신청 한마디는 그대로 복사해 쓰세요',
        ],
        sections: [
          { heading: '지금 지원할 ' + merged.length + '건' + (condLine ? ' — ' + condLine : ''), bullets: merged.map((p, i) => (i + 1) + '. [' + p.platform + '] ' + p.title + ' · ' + p.dday + ' · ' + (p.url || '링크 없음')) },
          { heading: '왜 이 ' + merged.length + '건인가', bullets: merged.map((p) => p.title.slice(0, 30) + ' — ' + p.why) },
          { heading: '신청 한마디', bullets: merged.map((p) => '[' + p.title.slice(0, 24) + '] ' + p.applyLine) },
          { heading: '당첨 후 리뷰 초안', bullets: [(ai && ai.draft && s(ai.draft.text, 1800)) || 'Gemini 응답이 없어 초안을 만들지 않았습니다. 아래 원문 캠페인을 보고 작성하세요.'] },
        ],
        deliverable: {
          kind: '체험단 지원 패키지',
          title: merged.length ? merged[0].title : '체험단 ' + merged.length + '건',
          text: merged.map((p, i) => (i + 1) + '. ' + p.title + '\n   · ' + p.platform + ' / 마감 ' + p.deadline + ' / ' + p.dday + '\n   · 신청: ' + p.applyLine + '\n   · ' + (p.url || '')).join('\n\n'),
        },
        actions: ['마감 임박 1건부터 [📋 신청 한마디 복사] → [🚀 신청 페이지 바로 열기]로 지원하세요.', '자부담·페이백 표시가 있는 캠페인은 신청 전 확인하세요.'],
        cautions: (ai && arr(ai.actions, 4)) || [],
        patterns,
      };
      if (patterns) {
        report.sections.splice(1, 0, { heading: '당첨·리뷰 패턴 (실측 집계)' + (kwList.length ? ' — \'' + kwList.join('·') + '\' 캠페인' : ''), bullets: patterns.lines.concat(['카테고리 상위: ' + patterns.category.slice(0, 4).map((x) => x.k + ' ' + x.v + '건').join(' · ')]) });
      }
      const audit = numberAudit(JSON.stringify(report), JSON.stringify(pick));
      const cat = catOf('review', '체험단 지원 패키지', task);
      const art = {
        id: newId(), dept: dept.key, kind: report.deliverable.kind, cat: cat.key, catLabel: cat.label,
        title: report.title, headline: report.headline, text: report.deliverable.text, status: 'pending',
        at: new Date().toISOString(), request: task, model: out.ok ? out.model : null,
        report, picks: merged, relay,
      };
      await soft(artifactSave(art), '산출물 저장', []);
      return send(res, 200, {
        ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff,
        request: task, report, audit, relay, relayLine: relayLineOf('review', relay),
        picks: merged,
        artifact: { id: art.id, title: art.title, status: art.status, cat: cat.key, catLabel: cat.label },
        model: out.ok ? out.model : null, aiOk: !!out.ok, aiReason: out.ok ? '' : (out.reason || ''),
        data: Object.assign({}, pick, { picks: merged }), patterns,
        sources: [{ label: '체험단 수집', asOf: pick.collectedAt }], factErrors: [],
        asOf: pick.collectedAt, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
      });
    }
    /* ── 게임·학습앱: 3슬롯 세이브 · 학습 진도 요약 + 새 문제 추천 ── */
    if (dept.key === 'game') {
      const g = await gather(dept.key, base, { full: true });
      const prompt = {
        system:
          '너는 게임·학습앱팀 개발 여우다. 초등 첫째(2017년생 아린)와 6살 둘째(지안)가 쓰는 앱의 현재 상태를 읽고 다음 할 일을 정한다. ' +
          '[실측 상태]는 방금 가족 클라우드(Supabase 0623 · grammar_0623)에서 읽은 값이다 — 없는 기록을 만들지 않는다. ' +
          '부모(대표)가 그대로 피클에게 넘겨 제작하게 할 수 있게 화면·규칙·데이터·검증을 구체적으로 적는다.' +
          '\n[문법 학습지] 영어 문법 학습지 ' + GRAMMAR_URL + ' — 6단계 207문항·5유형, 틀린 규칙은 3번 연속 맞히면 정복. ' +
          '첫째·둘째의 문법 XP·풀이 수·정답률·약점 태그·정복 규칙·완료 학습지는 [실측 상태].grammar 에 있다. ' +
          'grammar.hasRecord 가 false 이거나 profiles 가 비었으면 "아직 문법 학습지 클라우드 기록 없음"이라고만 적고 XP·풀이 수를 지어내지 않는다. ' +
          (rules ? '\n[부서 고정 지침]\n' + rules : ''),
        user:
          '[배정 업무]\n' + task + '\n\n[실측 상태]\n' + JSON.stringify(g.data) +
          '\n\n결과: (1) 한 줄 현황 (2) 3슬롯 세이브 상태(아침·오후·밤 저장 시각, 오래된 슬롯) (3) 아이별 학습 진도(코인·연속·오답·레벨) ' +
          '(4) 📝 영어 문법 학습지 진도 — 첫째·둘째 XP·풀이 수·정답률·약점 태그·정복 규칙(없으면 "아직 기록 없음") ' +
          '(5) 다음에 넣을 새 문제·미니게임·문법 복습 추천 3개 — 나이 차이 고려 (6) 피클에게 줄 제작 지시문(복사용).',
        temperature: 0.4, maxTokens: 2200, schema: REPORT_SCHEMA,
      };
      const out = keyConfigured ? await geminiJson(prompt, 30000) : { ok: false, reason: 'missing_gemini_key' };
      const parsed = out.ok ? extractJson(out.text) : null;
      const st = (g.data && g.data.status) || {};
      const fallback = {
        title: '학습앱 현황 — ' + kstNow().label,
        headline: st.saves ? ('도감 아린 ' + st.saves.dexP1 + ' · 지안 ' + st.saves.dexP2 + ' / 3슬롯 최근 저장 ' + ((st.slots || [])[0] ? shortTime((st.slots || [])[0].at) : '없음')) : '가족 클라우드(0623)를 읽지 못했습니다.',
        summary: [], sections: [
          { heading: '기획 요약', bullets: ['Gemini 응답이 없어 실측 상태만 정리했습니다.'] },
          { heading: '3슬롯 세이브', bullets: (st.slots || []).map((x) => x.label + ' · ' + shortTime(x.at)) || ['자료 없음'] },
          { heading: '학습 진도', bullets: st.saves ? ['아린 코인 ' + num(st.saves.coins.arin, 0) + ' · 연속 ' + st.saves.streakP1 + '일 · 오답 ' + st.saves.wrongP1 + '개', '지안 코인 ' + num(st.saves.coins.jian, 0) + ' · 연속 ' + st.saves.streakP2 + '일 · 오답 ' + st.saves.wrongP2 + '개', '오늘 플레이 ' + JSON.stringify(st.saves.plays || {}) + ' / 한도 ' + st.saves.quotaLimit] : ['자료 없음'] },
          { heading: '📝 문법 학습지', bullets: (g.data.grammar && arr(g.data.grammar.lines, 4).length) ? arr(g.data.grammar.lines, 4) : ['아직 문법 학습지 클라우드 기록 없음'] },
          { heading: '규칙·데이터', bullets: ['추천은 실측 상태를 보고 다음 실행에서 만듭니다.'] },
          { heading: '검증 항목', bullets: ['모바일 400px', '세이브 복원 1회'] },
        ],
        deliverable: { kind: '제작·수정 스펙 티켓', title: '현황 요약', text: '' }, actions: [], cautions: ['Gemini 미응답'],
      };
      const report = parsed ? normReport(parsed, dept) : fallback;
      const cat = catOf('game', '제작·수정 스펙 티켓', task);
      const art = {
        id: newId(), dept: dept.key, kind: report.deliverable ? report.deliverable.kind : '스펙 티켓',
        cat: cat.key, catLabel: cat.label,
        title: report.title, headline: report.headline,
        text: (report.deliverable && report.deliverable.text) || '', status: 'pending',
        at: new Date().toISOString(), request: task, model: out.ok ? out.model : null, report,
      };
      await soft(artifactSave(art), '산출물 저장', []);
      return send(res, 200, {
        ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        manuals: manualMeta,
        report, audit: numberAudit(JSON.stringify(report), JSON.stringify(g.data)), status: st,
        next: nextSteps('game', intentOf(task), task),
        artifact: { id: art.id, title: art.title, status: art.status, cat: cat.key, catLabel: cat.label }, model: out.model,
        sources: g.sources, factErrors: g.errors, asOf: g.asOf, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
      });
    }
    /* ── 리서치: 이차전지 지식베이스 + 경쟁 블로그 본문 + 뉴스/논문 4단 ── */
    if (dept.key === 'research') {
      /* ☑ 후보 체크박스로 고른 후보들만 — 지시문 파싱보다 먼저 이 경로로 간다 */
      const cands = arr(b.candidates, 6).filter((x) => x && s(x.title, 2));
      if (cands.length && !b.context) {
        const cr = await candidateResearch(base, cands);
        const catC = catOf('research', '후보 딥서치 정리', task);
        const artC = {
          id: newId(), dept: 'research', kind: '후보 딥서치 정리', cat: catC.key, catLabel: catC.label,
          title: cr.report.title, headline: cr.report.headline, text: cr.report.deliverable.text,
          status: 'pending', at: new Date().toISOString(), request: task, model: null, report: cr.report,
          candidates: cr.rows.map((r) => ({ n: r.n, title: r.title, link: r.link })),
          blogs: cr.rows.reduce((a, r) => a.concat(r.blogs.map((x) => ({ n: r.n, title: x.title, url: x.url, blog: x.blog, read: x.read }))), []),
        };
        await soft(artifactSave(artC), '산출물 저장', []);
        const relayC = [
          { dept: 'pick', icon: '☑', label: '선택한 후보 ' + cr.rows.length + '개만' },
          { dept: 'news', icon: '📰', label: '뉴스 ' + cr.newsN + '건' },
          { dept: 'blog', icon: '🌐', label: '블로그 ' + cr.blogN + '건(본문 ' + cr.readN + '건) · ' + num(cr.ms, 0) + 'ms' },
        ];
        return send(res, 200, {
          ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        manuals: manualMeta,
          report: cr.report, aiOk: false, aiReason: 'selected_candidates',
          next: nextSteps('research', intentOf(task), task), relay: relayC, relayLine: relayLineOf('research', relayC),
          candidates: cr.rows.map((r) => ({ n: r.n, title: r.title, link: r.link, news: r.news.length, blogs: r.blogs.length, read: r.blogs.filter((x) => x.read).length })),
          blogs: cr.rows.reduce((a, r) => a.concat(r.blogs.map((x) => ({ n: r.n, title: x.title, url: x.url, blog: x.blog, read: x.read }))), []),
          audit: { supported: cr.newsN + cr.blogN, total: cr.newsN + cr.blogN },
          artifact: { id: artC.id, title: artC.title, status: artC.status, cat: catC.key, catLabel: catC.label },
          sources: [{ label: '선택 후보 ' + cr.rows.length + '개', asOf: kstNow().label }, { label: '네이버 뉴스·블로그', asOf: kstNow().label }],
          asOf: kstNow().label, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
        });
      }
      const relay = [];
      const t1 = Date.now();
      /* 📚 도서·서적 요청 — 소재 리서치(topic_blog)보다 먼저 본다:
         "주식 관련 서적 인기순으로 5개" 가 '주식 소재 5개×블로그 3개'로 새는 것을 막는다(2026-12-04) */
      const bplan = researchBookPlan(task, aiIntent);
      if (bplan) {
        const br = await runBookResearch(task, bplan, keyConfigured, started);
        if (!br.ok) {
          return fail(res, 200, 'no_book_data',
            '알라딘에서 「' + bplan.q + '」 도서를 찾지 못했습니다 — 검색어를 바꾸거나 잠시 뒤 [다시 시도]해 주세요.',
            { dept: dept.key, deptName: dept.name, request: task, bookQuery: bplan.q, canRetry: true, factErrors: br.errors });
        }
        const relayB = [
          { dept: 'search', icon: '📚', label: '알라딘 도서 ' + br.rows.length + '권(검색어 ' + br.q + ' · ' + br.via + ')' },
          { dept: 'research', icon: '🧠', label: br.aiOk ? '한 줄 요약 Gemini(' + num(br.ms, 0) + 'ms)' : '요약 없음 — 실측 서지정보만' },
        ];
        const catB = catOf('research', '도서 리스트', task);
        const sbStudio = stockBookStudioOf(task, br.rows, br.q);   /* 📘 주식·투자 책 → 전용 양식 기본 선택 */
        const artB = {
          id: newId(), dept: dept.key, kind: '도서 리스트', cat: catB.key, catLabel: catB.label,
          title: br.report.title, headline: br.report.headline, text: br.report.deliverable.text, status: 'pending',
          at: new Date().toISOString(), request: task, model: br.model || null, report: br.report,
          books: br.rows, relay: relayB,
          studio: sbStudio ? sbStudio.url : undefined, studioTheme: sbStudio ? sbStudio.theme : undefined,
        };
        await soft(artifactSave(artB), '산출물 저장', []);
        return send(res, 200, {
          ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        manuals: manualMeta,
          report: br.report, books: br.rows, bookQuery: br.q, bookVia: br.via, bookIntent: bplan.by,
          aiOk: br.aiOk, aiReason: br.aiOk ? '' : 'book_summary_unavailable',
          /* 📘 주식·투자(기법·도서) — 스튜디오로 넘길 때 이 양식이 기본 선택된다 */
          studio: sbStudio ? sbStudio.url : undefined, studioPayload: sbStudio || undefined,
          next: nextSteps('research', intentOf(task), task), relay: relayB, relayLine: relayLineOf('research', relayB),
          audit: numberAudit(JSON.stringify(br.report), JSON.stringify(br.rows)),
          artifact: { id: artB.id, title: artB.title, status: artB.status, cat: catB.key, catLabel: catB.label },
          sources: [{ label: '알라딘 도서 검색', asOf: kstNow().label }],
          access: { academic: false, papers: 0, limited: true, checked: '도서 서지정보 ' + br.rows.length + '권' },
          factErrors: br.errors,
          asOf: kstNow().label, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
        });
      }
      const battery = batteryIntent(task);
      const kb = battery ? batteryMatch(task, 5) : { items: [], ms: 0, tokens: [], count: BATTERY_KB ? arr(BATTERY_KB.sections, 1000).length : 0 };
      const blogWant = researchBlogCount(task, aiIntent);
      /* 🧠 소재 리서치 — '경제·재테크 아이템 3개, 각 아이템 블로그 5개' (2026-12-03)
         쇼핑(에누리)으로 보내지 않고, 뉴스에서 소재 N개를 뽑아 소재별로 블로그 M개를 붙인다. */
      const tplan = topicBlogPlan(task, aiIntent);
      if (tplan) {
        const tr = await runTopicResearch(base, task, tplan, keyConfigured, started);
        const relay2 = [
          { dept: 'news', icon: '📰', label: '뉴스 ' + arr(tr.news && tr.news.items, 30).length + '건' },
          { dept: 'topic', icon: '🧠', label: '소재 ' + tr.topics.length + '개(' + (tr.topicPlan.by === 'gemini' ? 'Gemini' : '기사 제목') + ')' },
          { dept: 'blog', icon: '🌐', label: '소재별 블로그 ' + tr.blogs.length + '/' + (tplan.n * tplan.blogN) + '건(' + num(tr.ms, 0) + 'ms)' },
        ];
        const cat2 = catOf('research', '콘텐츠 소재 리서치', task);
        const art2 = {
          id: newId(), dept: dept.key, kind: '콘텐츠 소재 리서치', cat: cat2.key, catLabel: cat2.label,
          title: tr.report.title, headline: tr.report.headline, text: tr.artText, status: 'pending',
          at: new Date().toISOString(), request: task, model: tr.topicPlan.model || null, report: tr.report,
          topics: tr.topics.map((x) => ({ n: x.n, title: x.title, keyword: x.keyword })),
          blogs: tr.blogs, relay: relay2,
        };
        await soft(artifactSave(art2), '산출물 저장', []);
        return send(res, 200, {
          ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        manuals: manualMeta,
          report: tr.report, aiOk: tr.topicPlan.by === 'gemini', aiReason: tr.topicPlan.by === 'gemini' ? '' : 'topic_from_headlines',
          next: nextSteps('research', intentOf(task), task), relay: relay2, relayLine: relayLineOf('research', relay2),
          topics: tr.topics.map((x) => ({ n: x.n, title: x.title, keyword: x.keyword })), blogs: tr.blogs,
          audit: numberAudit(JSON.stringify(tr.report), JSON.stringify({ news: tr.news && tr.news.items, blogs: tr.blogs })),
          artifact: { id: art2.id, title: art2.title, status: art2.status, cat: cat2.key, catLabel: cat2.label },
          sources: [{ label: '구글뉴스 RSS', asOf: kstNow().label }, { label: '네이버 블로그 검색', asOf: kstNow().label }],
          access: { academic: false, papers: 0, limited: false, checked: tr.blogs.filter((x) => x.read).length + '/' + tr.blogs.length },
          factErrors: ((tr.news && tr.news.errors) || []).concat(tr.blogSets.reduce((a, x) => a.concat((x && x.errors) || []), [])),
          asOf: kstNow().label, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
        });
      }
      /* 🛒 상품 지시면 실측 상품 1개를 먼저 고정한다 — 그 다음 '그 상품명'으로만 블로그를 찾는다.
         (넓은 키워드로 채우면 다른 제품 블로그가 섞인다 · 2026-12-03) */
      const prodIntent = wantsProductResearch(task, b && b.q, aiIntent);
      let picked = { product: null, q: '', tried: [] };
      if (prodIntent) {
        picked = await researchPickProduct(task, b && b.q, []);
        if (picked.product) relay.push({ dept: 'shop', icon: '🛒', label: '에누리 실측 상품 1개 — ' + s(picked.product.name, 40) });
      }
      const product = picked.product;
      /* 🛒 상품 지시인데 에누리에서 상품을 못 찾았으면, 지시 문장 통째로 블로그를 검색하지 않는다
         (문장 검색은 상관없는 글만 물어온다) — 상품명·카테고리만 다시 보고, 그것도 없으면 건너뛴다(2026-12-03). */
      const noProduct = prodIntent && !product;
      let blogQ = product
        ? (productSearchQuery(product.name) || cleanProductQuery(product.name) || s(product.name, 40))
        : researchNewsQuery(task);
      if (noProduct) blogQ = researchShopQuery(task) || shopQueryOf(task) || '';
      /* 같은 상품의 다른 표기(상품명 원문·짧은 제품명)만 보충 검색어로 쓴다 — '육아템' 같은 넓은 말은 쓰지 않는다 */
      const identityQ = product ? productFilterQuery(product.name) : '';
      const blogAlts = product
        ? [productBrowseQuery(product.name), cleanProductQuery(product.name), s(product.name, 40)]
          .filter((x) => x && x !== blogQ && x.length <= 40)
        : [];
      /* 후보 15~24건을 보고, 같은 상품만 걸러낸 뒤 요청 개수(M건)만큼 읽는다.
         (상위 5건만 자른 뒤 2건을 걸러 3건만 남기던 문제 — 2026-12-04) */
      const blogPool = product ? researchBlogPool(task) : blogWant;
      const blogPick = product ? ((pool) => productMatchBlogs(pool, product.name)) : null;
      const [news, oa, dive] = await Promise.all([
        writeResearch(base, product ? (productSearchQuery(product.name) || s(product.name, 40)) : researchNewsQuery(task)),
        (/논문|학술|연구|저널|paper|arxiv|초록/i.test(task) || battery) ? openAccess(task) : Promise.resolve({ papers: [], errors: [] }),
        blogQ ? blogDeepDive(blogQ, blogWant, { alts: blogAlts, pick: blogPick, poolMax: blogPool, readExtra: product ? 2 : 0 })
          : Promise.resolve({ ok: false, items: [], errors: ['상품·블로그 검색어를 만들지 못했습니다'], readCount: 0, wanted: blogWant }),
      ]);
      /* 🎯 상품 지시면 '같은 상품'으로 확인된 블로그만 남기고, 모자라면 개수를 채우지 않고 정직하게 알린다 */
      let blogs = dive;
      let blogShort = 0;
      if (product) {
        /* dive 가 읽기 전에 이미 같은 상품만 걸러냈다 — 읽은 페이지 제목으로 다시 거르면
           제목에 모델명이 없는 정상 글까지 떨어지므로 그대로 쓴다 */
        const keep = dive.items.slice(0, blogWant);
        blogShort = Math.max(0, blogWant - keep.length);
        blogs = Object.assign({}, dive, {
          items: keep, wanted: blogWant, matched: keep.length, short: blogShort,
          readCount: keep.filter((x) => x.readOk).length,
        });
      }
      if (news.items.length) relay.push({ dept: 'news', icon: '📰', label: '뉴스 ' + news.items.length + '건' });
      if (blogs.items.length) relay.push({ dept: 'blog', icon: '🌐', label: '블로그 ' + blogs.readCount + '/' + blogs.items.length + '건 본문 확인(' + num(blogs.ms, 0) + 'ms)' + (product ? ' · 검색어 ' + blogQ : '') });
      if (product && blogShort) relay.push({ dept: 'blog', icon: '⚠️', label: '동일 상품 블로그 ' + blogs.items.length + '건만 확인(요청 ' + blogWant + '건)' });
      if (kb.items.length) relay.push({ dept: 'kb', icon: '🔋', label: '이차전지 교과서 ' + kb.items.length + '개 절(' + num(kb.ms, 0) + 'ms)' });
      if (oa.papers.length) relay.push({ dept: 'papers', icon: '📄', label: '오픈액세스 논문 ' + oa.papers.length + '편' });
      const allNews = news.items.concat(oa.papers.map((x) => ({ title: x.title + ' (' + x.source + ')', link: x.url, source: x.venue, pub: x.year })));
      const blogFacts = arr(blogs.items, 6).map((x) => ({ n: x.n, title: x.title, blog: x.blogName, url: x.url, read: x.readOk, chars: x.chars, headings: arr(x.headings, 10), body: s(x.text, 2200) }));
      const prompt = {
        system:
          '너는 리서치팀 리서처 여우다. 실무에서 바로 쓰는 4단 보고서를 쓴다. ' +
          '아래 [수집 기사]·[블로그 본문]·[이차전지 교과서 발췌]만 근거로 하고, 자료에 없는 수치·전망을 만들지 않는다. ' +
          '교과서 발췌는 사내 보유 교과서의 실제 문장이다 — 출처(권명·장)를 밝혀 인용하고, 최신 뉴스·논문과 다른 점이 있으면 그 차이를 적는다. ' +
          '블로그는 남의 문장을 옮기지 않고 주장·수치·경험만 요약한다. ' +
          '확인한 범위와 못 읽은 범위(로그인·유료·본문 없음)를 반드시 구분해 적는다.' + (rules ? '\n[부서 고정 지침]\n' + rules : ''),
        user:
          '[주제/지시] ' + task + prevBlock + '\n[기준 시각] ' + kstNow().label + ' KST\n' +
          '[수집 기사·논문]\n' + JSON.stringify(allNews.slice(0, 26)) +
          (oa.papers.length ? '\n[오픈액세스 논문 메타데이터 — 초록까지만]\n' + JSON.stringify(oa.papers) : '') +
          (product ? '\n[🎯 이번 리서치의 실측 상품 — 이 1개만 다룬다]\n' + JSON.stringify(product) +
            '\n- 위 블로그는 모두 이 상품으로 검색한 결과다. 상품명이 다른 글은 이 상품 이야기로 쓰지 않는다.' +
            (blogShort ? '\n- ⚠️ 동일 제품 블로그는 ' + blogs.items.length + '건만 확인됐다(요청 ' + blogWant + '건). 부족분을 다른 제품으로 채우지 말고 cautions 에 그대로 적는다.' : '') : '') +
          (blogFacts.length ? '\n[경쟁 블로그 본문 — 상위 ' + blogFacts.length + '개, 본문 ' + blogs.readCount + '건 확인' + (product ? ' · 모두 동일 상품' : '') + ']\n' + JSON.stringify(blogFacts) : '') +
          (kb.items.length ? '\n[이차전지 교과서 발췌 — 사내 보유 6권·대백과에서 키워드 매칭 ' + kb.ms + 'ms]\n' + JSON.stringify(kb.items) : '') +
          '\n\n소제목은 정확히 "1. 핵심 요약", "2. 수치·동향 비교", "3. 시사점·대응", "4. 출처 링크". ' +
          '2번은 수치가 있으면 표처럼 불릿으로 비교하고, 없으면 "자료 없음"이라고 쓴다. 4번은 제목 + URL(교과서는 권명·장). ' +
          '블로그·논문을 초록까지만 봤으면 본문 수치를 만들지 말고 cautions 에 "🔒 접근 제한 (공개 초록만 확인)"과 "✅ 확인 범위: …"를 적는다.',
        temperature: 0.3, maxTokens: 2800, schema: REPORT_SCHEMA,
      };
      /* ⏱️ deadline — 예전 38초는 검색까지 합치면 Vercel 60초를 넘겨 504(연결 실패)가 났다(2026-12-04).
         남은 안전 시간(최대 20초)만 주고, 시간이 없으면 Gemini 없이 실측 목록으로 보고서를 낸다. */
      const gemBudget = geminiBudgetOf(started, 0);
      const out = (keyConfigured && gemBudget >= 8000)
        ? await geminiJson(prompt, Math.min(20000, gemBudget))
        : { ok: false, reason: keyConfigured ? 'deadline_guard' : 'missing_gemini_key' };
      const parsed = out.ok ? extractJson(out.text) : null;
      const report = parsed ? normReport(parsed, dept) : (product ? researchProductFallback(task, product, blogFacts, blogShort, blogWant) : researchFallback(task, { items: allNews }));
      /* 🛒 상품 지시 — [실측 상품 1개] + [동일 상품 블로그 N개] 를 보고서에 분명히 남긴다 */
      if (product) {
        const pBul = [
          '상품명: ' + product.name,
          product.priceText ? '최저가: ' + product.priceText : '',
          product.seller ? '판매처: ' + product.seller : '',
          product.mallCount ? '비교 몰: ' + product.mallCount + '곳' : '',
          product.url ? '링크: ' + product.url : '',
        ].filter(Boolean);
        report.sections = (report.sections || []).concat([{ heading: '🛒 실측 상품 1개 — ' + s(product.name, 40), bullets: pBul }]);
      }
      if (blogFacts.length || (product && blogShort)) {
        const bHead = product
          ? '🌐 동일 상품 블로그 ' + blogFacts.length + '개' + (blogShort ? ' (요청 ' + blogWant + ' · ⚠️ ' + blogShort + '건 부족)' : '')
          : '5. 경쟁 블로그 딥서치 (본문 ' + blogs.readCount + '/' + blogFacts.length + '건)';
        const bBul = blogFacts.length
          ? blogFacts.map((x) => '#' + (x.n || 0) + ' ' + x.title + ' — ' + (x.blog || '블로그') + (x.read ? ' · ' + x.chars + '자' : ' · 🔒 본문 미확인') + (x.url ? ' · ' + x.url : ''))
          : ['⚠️ 동일 제품 블로그는 0건만 확인됨(요청 ' + blogWant + '건) — 다른 제품 블로그로 채우지 않았습니다.'];
        report.sections = (report.sections || []).concat([{ heading: bHead, bullets: bBul }]);
      }
      if (kb.items.length) report.sections = (report.sections || []).concat([{ heading: '🔋 이차전지 교과서 근거 (' + kb.items.length + '개 절 · ' + kb.ms + 'ms)', bullets: kb.items.map((x) => '[' + x.book.replace(' 마스터 교과서 v4', '') + '] ' + x.title + (x.numbers.length ? ' — ' + x.numbers.slice(0, 3).join(', ') : '')) }]);
      const cautions = (report.cautions || []).slice().filter((c) => !/^✅\s*확인 범위/.test(String(c)));
      cautions.push('✅ 확인 범위: 뉴스 ' + news.items.length + '건 · 블로그 본문 ' + blogs.readCount + '/' + blogFacts.length + '건 · 교과서 ' + kb.items.length + '개 절' + (oa.papers.length ? ' · 논문 초록 ' + oa.papers.length + '편' : ''));
      if (product) cautions.push('🛒 실측 상품 1개: ' + s(product.name, 60) + (product.priceText ? ' (' + product.priceText + ')' : '') + ' — 블로그는 이 상품명으로만 검색');
      if (noProduct) cautions.push('⚠️ 에누리에서 실측 상품을 확정하지 못했습니다 — 지시에 상품명(또는 카테고리)을 넣어 다시 지시해 주세요.');
      if (product && blogShort) cautions.push('⚠️ 동일 제품 블로그는 ' + blogs.items.length + '건만 확인됨 (요청 ' + blogWant + '건) — 다른 제품 블로그로 채우지 않았습니다.');
      if (blogs.readCount < blogFacts.length) cautions.push('🔒 접근 제한: 블로그 ' + (blogFacts.length - blogs.readCount) + '건은 본문을 읽지 못했습니다(차단·스크립트 렌더).');
      if (oa.papers.some((x) => /초록만/.test(x.source))) cautions.push('🔒 접근 제한: 논문 본문은 유료/로그인 — 공개 초록만 확인');
      report.cautions = uniq(cautions).slice(0, 6);
      const cat = catOf('research', '리서치 보고서', task);
      /* 📄 산출물 본문에도 [실측 상품 1개]·[동일 상품 블로그 N개]를 남긴다 — 스튜디오로 넘길 때 그대로 쓰인다 */
      const artText = [(report.deliverable && report.deliverable.text) || ''];
      if (product) artText.push('[실측 상품 1개]\n· ' + product.name + (product.priceText ? ' / ' + product.priceText : '') + (product.seller ? ' / ' + product.seller : '') + (product.url ? '\n· ' + product.url : ''));
      if (blogFacts.length) artText.push('[동일 상품 블로그 ' + blogFacts.length + '개]\n' + blogFacts.map((x) => '#' + (x.n || 0) + ' ' + x.title + ' — ' + (x.blog || '블로그') + (x.url ? ' · ' + x.url : '')).join('\n'));
      else if (product) artText.push('[동일 상품 블로그 0개] ⚠️ 동일 제품 블로그는 0건만 확인됨(요청 ' + blogWant + '건)');
      const art = {
        id: newId(), dept: dept.key, kind: product ? '상품 블로그 리서치' : '리서치 보고서', cat: cat.key, catLabel: cat.label,
        title: report.title, headline: report.headline,
        text: artText.filter(Boolean).join('\n\n'), status: 'pending',
        at: new Date().toISOString(), request: task, model: out.ok ? out.model : null, report,
        kb: kb.items.map((x) => ({ book: x.book, chapter: x.chapter, title: x.title, score: x.score })),
        blogs: blogFacts.map((x) => ({ n: x.n, title: x.title, url: x.url, blog: x.blog, read: x.read })),
        relay,
      };
      await soft(artifactSave(art), '산출물 저장', []);
      return send(res, 200, {
        ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        manuals: manualMeta,
        report, aiOk: !!parsed, aiReason: parsed ? '' : (out.reason || 'bad_json'),
        next: nextSteps('research', intentOf(task), task), relay, relayLine: relayLineOf('research', relay),
        kb: { count: kb.items.length, ms: kb.ms, tokens: kb.tokens, items: kb.items.map((x) => ({ book: x.book, chapter: x.chapter, title: x.title, tag: x.tag, score: x.score, numbers: x.numbers })) },
        blogs: blogFacts.map((x) => ({ n: x.n, title: x.title, url: x.url, blog: x.blog, read: x.read, chars: x.chars, headings: x.headings })),
        audit: numberAudit(JSON.stringify(report), JSON.stringify({ news: allNews, blogs: blogFacts, kb: kb.items })),
        artifact: { id: art.id, title: art.title, status: art.status, cat: cat.key, catLabel: cat.label },
        sources: [{ label: '구글뉴스 RSS', asOf: kstNow().label }, { label: '네이버 블로그 검색', asOf: kstNow().label }, { label: '이차전지 교과서 ' + kb.items.length + '절', asOf: kstNow().label }].concat(oa.papers.length ? [{ label: '오픈액세스 논문 ' + oa.papers.length + '편', asOf: kstNow().label }] : []),
        access: { academic: true, papers: oa.papers.length, limited: oa.papers.some((x) => /초록만/.test(x.source)), checked: num(blogs.readCount, 0) + '/' + arr(blogs.items, 6).length },
        factErrors: news.errors.concat(oa.errors).concat(blogs.errors),
        asOf: kstNow().label, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started, kbMs: Date.now() - t1,
      });
    }
    /* ── 콘텐츠: 의도 분해 → (쇼핑 상품 N개 · 도서 N권 · 경쟁 블로그 딥서치) → 원고 ── */
    if (dept.key === 'content') {
      const g = await gather(dept.key, base, { full: true });
      /* 📰 '경제, 재테크 관련 기사 5개 찾아줘' — 증시 시황 브리핑으로 빠지지 않고
         실제 기사(제목·언론사·요약·링크) N건을 준다 (2026-12-03 사용자 지적) */
      const nplan = newsListPlan(task, aiIntent);
      if (nplan) {
        const nn = await naverNewsSearch(nplan.q, nplan.n);
        let arts = arr(nn.items, 10);
        let via = '네이버 뉴스';
        if (!arts.length) {
          const g0 = await writeResearch(base, nplan.q);
          const seen = {};
          arts = arr(g0.items, 30).filter((x) => {
            const k = String((x && x.link) || (x && x.title) || '');
            if (!k || seen[k]) return false;
            seen[k] = 1;
            return true;
          }).map((x) => ({ title: s(x.title, 160), url: s(x.link, 900), press: s(x.source, 20) || pressOf(x.link, ''), when: s(x.pub, 24), summary: '' }));
          via = '구글뉴스 RSS';
        }
        arts = arts.slice(0, nplan.n);
        if (!arts.length) {
          return fail(res, 200, 'no_news_data', '「' + nplan.q + '」 기사를 찾지 못했습니다(네이버 뉴스·구글뉴스 모두 응답 없음).', {
            dept: dept.key, deptName: dept.name, request: task, newsError: nn.error || '',
          });
        }
        const bullets = arts.map((x, i) => (i + 1) + '. ' + x.title + ' — ' + (x.press || '언론사 미확인') + (x.when ? ' · ' + x.when : '') +
          (x.summary ? '\n   요약: ' + x.summary : '') + '\n   링크: ' + x.url);
        const text = arts.map((x, i) => (i + 1) + '. ' + x.title + '\n   · ' + (x.press || '언론사 미확인') + (x.when ? ' · ' + x.when : '') +
          (x.summary ? '\n   · ' + x.summary : '') + '\n   · ' + x.url).join('\n\n');
        const report = {
          title: nplan.q + ' 관련 기사 ' + arts.length + '건',
          headline: '「' + nplan.q + '」 최신 기사 ' + arts.length + '건을 ' + via + '에서 찾았습니다(요청 ' + nplan.n + '건).',
          summary: arts.slice(0, 3).map((x) => x.title + ' — ' + (x.press || '')),
          sections: [
            { heading: '📰 기사 ' + arts.length + '건 (' + via + ')', bullets: bullets },
            { heading: '확인 범위', bullets: ['검색어: ' + nplan.q, '요청 ' + nplan.n + '건 / 확인 ' + arts.length + '건', '요약은 검색 목록의 기사 요약문 그대로 — 원문에서 수치·인용을 확인하세요'] },
          ],
          deliverable: { kind: '뉴스 기사 목록', title: nplan.q + ' 기사 ' + arts.length + '건', text: text },
          actions: ['원문 링크를 열어 수치·인용을 확인하고 글에 쓰세요.'],
          cautions: (arts.length < nplan.n ? ['⚠️ 요청 ' + nplan.n + '건 중 ' + arts.length + '건만 확인됐습니다.'] : [])
            .concat(nn.ok ? [] : ['네이버 뉴스 ' + (nn.error || '응답 없음') + ' → ' + via + '로 대체']),
        };
        const catN = catOf('content', '뉴스 기사 목록', task);
        const artN = {
          id: newId(), dept: dept.key, kind: '뉴스 기사 목록', cat: catN.key, catLabel: catN.label,
          title: report.title, headline: report.headline, text: text, status: 'pending',
          at: new Date().toISOString(), request: task, model: null, report,
          articles: arts,
          relay: [{ dept: 'news', icon: '📰', label: via + ' 기사 ' + arts.length + '건(검색어 ' + nplan.q + ')' }],
        };
        await soft(artifactSave(artN), '산출물 저장', []);
        return send(res, 200, {
          ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        manuals: manualMeta,
          report, articles: arts, newsVia: via, aiOk: false,
          relay: artN.relay, relayLine: relayLineOf('content', artN.relay),
          artifact: { id: artN.id, title: artN.title, status: artN.status, cat: catN.key, catLabel: catN.label },
          sources: [{ label: via, asOf: kstNow().label }], factErrors: nn.ok ? [] : [nn.error || '뉴스 검색 실패'],
          asOf: kstNow().label, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
        });
      }
      const cp = contentPlan(task);
      const bi = b.batchItem && typeof b.batchItem === 'object' ? b.batchItem : null;
      if (bi) { cp.bookN = 1; cp.postN = 1; cp.shop = false; cp.needsBlogDive = true; cp.blogN = Math.max(1, Math.min(5, num(b.batch && b.batch.total ? 3 : cp.blogN, 3))); cp.wantsBlog = true; cp.analyze = true; }
      const picks = pickIndices(task);
      const relay = [];
      if (bi) relay.push({ dept: 'batch', icon: '🧩', label: (num(b.batch && b.batch.i, 0) || '-') + '/' + (num(b.batch && b.batch.total, 0) || '-') + ' · ' + s(bi.label, 60) });
      let ctxText = s(b.context, 3000);
      if (!ctxText && picks.length) {
        const arts0 = await soft(artifactList(), '산출물함', []);
        const last = (arts0 || []).find((x) => x && x.dept !== 'content' && (x.text || x.headline));
        if (last) ctxText = s((last.title || '') + '\n' + (last.headline || '') + '\n\n' + (last.text || ''), 4000);
      }
      if (ctxText && picks.length) ctxText = selectNumbered(ctxText, picks);
      const intent = intentOf(task);

      /* ① 쇼핑 상품 — 지시에 적힌 개수만큼 (고정 3개 분기 없음) */
      let products = [];
      let shopQ = '';
      if (cp.shop) {
        const tries = [];
        const q0raw = s(b.q, 40) || cp.productName || shopQueryOf(task);
        /* 상품 검색어가 '경쟁 블로그 분석해서 글 편' 같은 지시 토막이면 버리고 오늘 카테고리로 돈다 */
        const q0 = q0raw && !/(분석|블로그|원고|경쟁|글|편|리뷰|정리|비교|써줘)/.test(q0raw) ? q0raw : '';
        const daySeed = Number(kstNow().date.replace(/-/g, '')) || 0;
        const rot = ['무선청소기', '가습기', '보조배터리', '공기청정기', '전기포트'][daySeed % 5];
        [q0, rot].forEach((x) => { if (x && tries.indexOf(x) < 0) tries.push(x); });
        let found = null;
        for (let i = 0; i < tries.length; i++) {
          found = await soft(SHOP.searchEnuri(tries[i], Math.max(1, cp.product), true), '에누리 상품 검색', []);
          if (found && found.ok && arr(found.items, 5).length) { shopQ = tries[i]; break; }
        }
        products = arr(found && found.items, 5).slice(0, Math.max(1, cp.product)).map((x) => ({
          name: s(x.name, 120), price: num(x.price, 0),
          priceText: x.price ? Number(x.price).toLocaleString('ko-KR') + '원' : '',
          seller: s(x.seller, 40), image: s(x.image, 400), url: s(x.buyUrl || x.url, 400),
          mallCount: num(x.mallCount, 0), rating: x.rating == null ? null : num(x.rating, 0),
          reviewCount: x.reviewCount == null ? null : num(x.reviewCount, 0),
        })).filter((x) => x.name && !/(영업상문제|공개불가|품절|판매중지)/.test(x.name));
        if (products.length) relay.push({ dept: 'shop', icon: '🛒', label: '에누리 상품 ' + products.length + '개(' + (shopQ || '-') + ')' });
      }

      /* ② 경쟁 블로그 딥서치 — 지시에 '블로그 N개'가 있거나, 상품 분석·원고 작성이면 상위 3개 */
      let blogs = null;
      let blogWhy = '';
      if (cp.needsBlogDive || ((cp.wantsBlog || cp.bookN) && !b.context)) {
        // 검색어는 '지시 문장 토막'이 아니라 실제 상품명에서 뽑는다 — 토막 검색어는 엉뚱한 블로그를 물어온다
        const qProd = cleanProductQuery(products[0] && products[0].name);
        const qBlog = (bi && s(bi.label, 60)) || cp.productName || qProd || (cp.bookN ? s(task.replace(/[0-9]{1,2}\s*권|도서|책|블로그|원고|작성|써줘|해줘/g, ' ').replace(/\s+/g, ' ').trim(), 40) : '') || shopQueryOf(task) || s(task.replace(/(딥서치|블로그|정리해줘|분석|써줘|해줘|원고)/g, ' ').replace(/\s+/g, ' ').trim(), 40);
        const blogAlts = [qProd, shopQueryOf(task), s(products[0] && products[0].name, 40)].filter((x) => x && x !== qBlog);
        blogs = await blogDeepDive(qBlog || '이차전지', cp.blogN || 3, { alts: blogAlts });
        blogWhy = cp.blogN ? '지시한 블로그 ' + cp.blogN + '개' : '경쟁 상위 블로그 구조 확인';
        relay.push({ dept: 'blog', icon: '🌐', label: blogWhy + ' · 검색 ' + arr(blogs.items, 8).length + '건 · 본문 ' + num(blogs.readCount, 0) + '건 확인(' + num(blogs.ms, 0) + 'ms)' + (blogs.queries && blogs.queries.length > 1 ? ' · 검색어 ' + blogs.queries.join(' → ') : '') });
      }

      /* ③ 도서 — 지시한 권수 */
      let books = [];
      if (cp.bookN) {
        const q = bi ? s(bi.label, 60) : s(bookQueryOf(task), 30);
        books = await soft(SHOP.searchAladin(q, cp.bookN), '알라딘 도서 검색', []) || [];
        if (!books.length) books = await soft(SHOP.searchOpenLibrary(q, cp.bookN), 'Open Library 검색', []) || [];
        relay.push({ dept: 'search', icon: '📚', label: '도서 ' + books.length + '권 검색(' + q + ')' });
      }
      if (ctxText && intent.primary === 'research_then_content' && !blogs) {
        const news0 = await writeResearch(base, task);
        ctxText = selectNumbered(news0.items.map((x, i) => (i + 1) + '. ' + x.title + ' — ' + x.source + ' ' + x.link).join('\n'), picks.length ? picks : [1, 2, 3]);
        relay.push({ dept: 'research', icon: '🔍', label: '뉴스 ' + news0.items.length + '건 수집' });
      }

      const blogFacts = blogs ? arr(blogs.items, 8).map((x) => ({
        n: x.n, title: x.title, blog: x.blogName, url: x.url, read: x.readOk, chars: x.chars,
        headings: arr(x.headings, 10), body: s(x.text, 1400),
      })) : [];
      const prompt = {
        system:
          '너는 콘텐츠·스튜디오팀 작가 여우다. 대표님 블로그(폭스로그)·쇼츠에 바로 쓸 원고를 쓴다. ' +
          '이 팀은 증시 시황 브리핑을 쓰는 팀이 아니다 — 지시가 기사·원고·블로그·쇼츠면 그 형식으로만 쓰고, ' +
          '인사말·시장 개요로 시작하지 않는다. ' +
          '문법: 결론 먼저 → 질문형 소제목("왜?") → 비교/수치 → 오늘 할 일. 화면은 실측 숫자, 나레이션은 의미·이유. ' +
          '자료에 없는 수치·책·링크를 만들지 않는다. 경쟁 블로그 본문은 그대로 옮기지 않고 구조·소제목·장단점만 참고한다.' +
          (rules ? '\n[부서 고정 지침]\n' + rules : ''),
        user:
          '[배정 업무]\n' + task + (ctxText ? '\n[넘겨받은 다른 부서 산출물 — 이 내용만 근거로 쓴다' + (picks.length ? ' · 대표가 고른 번호: ' + picks.join(', ') + '번만' : '') + ']\n' + ctxText : '') + prevBlock +
          '\n[기준] ' + kstNow().label + ' KST\n' +
          '[⛔ 시장 수치 규칙] 지수·종가·등락률은 [실측 자료].marketNow 값만 쓴다(예: 코스피 ' + (g.data.marketNow && g.data.marketNow.indices[0] ? g.data.marketNow.indices[0].value + ' · ' + g.data.marketNow.indices[0].changePct + '%' : '자료 없음') + ').' +
          (g.data.briefing && g.data.briefing.stale ? ' 정시 브리핑(' + g.data.briefing.updatedAt + ')은 **전일 값**이므로 절대 인용하지 않는다.' : '') +
          '\n' +
          '[실측 자료]\n' + JSON.stringify(Object.assign({}, g.data, { products, shopQuery: cp.shop ? (shopQ || '') : '', books })) +
          (blogFacts.length ? '\n[경쟁 블로그 딥서치 — 검색 ' + blogs.query + ' · 본문 ' + blogs.readCount + '/' + blogFacts.length + '건 확인]\n' + JSON.stringify(blogFacts) : '') +
          (bi ? '\n[이번 회차 대상 — 배치 ' + (num(b.batch && b.batch.i, 0) || 1) + '/' + (num(b.batch && b.batch.total, 0) || 1) + '] ' + s(bi.label, 80) + ' — 이 1건만 원고·정리한다(다른 책·상품은 다루지 않는다).\n' : '') +
          '\n· 지시 분해: 상품 ' + (cp.product || 0) + '개 · 도서 ' + (cp.bookN || 0) + '권 · 블로그 딥서치 ' + (cp.blogN || (blogFacts.length || 0)) + '개 · 원고 ' + (cp.postN || 0) + '편 · 쇼츠 ' + (cp.wantsShorts ? 'O' : 'X') + '\n' +
          '· 쇼츠를 원하면 45초 대본(0~3초 훅 / 본문 3장면 / 마무리)으로 쓴다.\n' +
          '· 블로그를 원하면 "[폭스기자]" 말머리 없이 제목·질문형 소제목·본문(각 편 900자 이상, posts[].body).\n' +
          '· 도서를 원하면 각 책마다 표지 URL(자료의 image)·한 줄 추천 이유·블로그 도입부 3문장.\n' +
          '· 상품 분석을 원하면 상품 이름·가격·판매처 수를 그대로 쓰고, 경쟁 블로그 ' + (blogFacts.length || 0) + '개의 공통 장점/단점/구매 전 확인을 표처럼 정리한 절을 넣는다. 자료의 블로그가 그보다 적으면 적힌 수만 쓴다(없는 블로그를 만들지 않는다).\n' +
          '· 자료에 없는 상품·가격·블로그를 만들지 않는다.',
        temperature: 0.45, maxTokens: bi ? 3200 : 8000,
        schema: {
          type: 'object',
          properties: Object.assign({}, REPORT_SCHEMA.properties, {
            posts: {
              type: 'array',
              description: '블로그 원고 묶음(책 3권이면 3편). 각 편은 그대로 발행할 수 있는 완성 원고',
              items: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  cover: { type: 'string', description: '자료의 표지 URL 그대로' },
                  dek: { type: 'string', description: '한 줄 추천 이유' },
                  body: { type: 'string', description: '1,000~1,400자 본문 — 질문형 소제목 포함' },
                },
                required: ['title', 'body'],
              },
            },
          }),
          required: REPORT_SCHEMA.required,
        },
      };
      const out = keyConfigured ? await geminiJson(prompt, 45000) : { ok: false, reason: 'missing_gemini_key' };
      const parsed = out.ok ? extractJson(out.text) : null;
      const report = parsed ? normReport(parsed, dept) : {
        title: '콘텐츠 — ' + s(task, 50), headline: 'Gemini 응답이 없어 원고를 쓰지 못했습니다.',
        summary: ['자료는 모았지만 원고 생성 실패'], sections: [{ heading: '오늘의 소재', bullets: (g.data.themes && g.data.themes.top ? g.data.themes.top.map((t) => t.name) : ['자료 없음']) }],
        deliverable: null, actions: ['잠시 뒤 다시 시도'], cautions: [out.reason || 'gemini_failed'],
      };
      let posts = arr(parsed && parsed.posts, 6).map((p, i) => {
        const bk = books[i] || {};
        return { title: s(p.title, 140) || s(bk.title, 100), cover: s(p.cover, 300) || s(bk.image, 300), dek: s(p.dek, 200), body: s(p.body, 4000) };
      }).filter((p) => p.title && p.body);

      /* 📝 Gemini 가 원고를 400~500자 요약으로 끝내는 경우가 있다("각 편 900자 이상" 지시 무시).
         짧은 원고만 한 번 더 불려 1,000~1,400자로 늘린다 — 사실·구조는 그대로. (2026-12-03) */
      if (parsed && posts.length && keyConfigured && posts.some((p) => p.body.length < 800) && (Date.now() - started) < 26000) {
        const shorts = posts.map((p, i) => i).filter((i) => posts[i].body.length < 800).slice(0, 2);
        const grown = await Promise.all(shorts.map(async (pi) => {
          const p = posts[pi];
          const exPrompt = {
            system: '너는 콘텐츠·스튜디오팀 작가 여우다. 아래 원고 한 편을 같은 사실·구조로 더 길고 완성도 있게 다시 쓴다. ' +
              '질문형 소제목 2~3개, 도입 3문장 → 본문 → 오늘 할 일 마무리, 1,100~1,400자. ' +
              '자료에 없는 수치·링크·책을 만들지 않는다. 제목은 그대로 둔다. body 만 JSON 으로 돌려준다.',
            user: '[배정 업무] ' + task + '\n[기준] ' + kstNow().label + ' KST\n' +
              '[실측 자료]\n' + JSON.stringify({ products, books, blogFacts: arr(blogFacts, 4).map((x) => ({ title: x.title, headings: x.headings })) }) +
              '\n\n[원고]\n' + JSON.stringify({ title: p.title, body: p.body }) +
              '\n\n위 원고를 1,100자 이상으로 다시 써서 { "body": "..." } 로 돌려준다.',
            temperature: 0.45, maxTokens: 3200,
            schema: { type: 'object', properties: { body: { type: 'string' } }, required: ['body'] },
          };
          const r = await geminiJson(exPrompt, 15000);
          const j = r.ok ? extractJson(r.text) : null;
          const body = s(j && j.body, 6000);
          return { pi: pi, body: body };
        }));
        grown.forEach((x) => { if (x && x.body && x.body.length >= Math.max(800, posts[x.pi].body.length)) posts[x.pi] = Object.assign({}, posts[x.pi], { body: x.body }); });
      }
      if (products.length) {
        const pLines = products.map((x, i) => (i + 1) + '. ' + x.name + ' · ' + (x.priceText || '가격 미확인') + (x.mallCount ? ' · ' + x.mallCount + '곳' : '') + (x.url ? '\n   ' + x.url : ''));
        report.sections = (report.sections || []).concat([{ heading: '🛒 에누리 실측 상품 ' + products.length + '개', bullets: pLines }]);
        const head = '■ 쇼핑 커넥트 — 실측 상품 ' + products.length + '개\n' + pLines.join('\n') + '\n\n';
        if (!report.deliverable || !report.deliverable.text) report.deliverable = { kind: '쇼핑 커넥트 큐레이션', title: (posts[0] && posts[0].title) || '쇼핑 커넥트', text: head };
        else report.deliverable.text = head + report.deliverable.text;
      }
      if (blogFacts.length) {
        const okOnes = blogFacts.filter((x) => x.read);
        const lines = blogFacts.map((x) => '#' + x.n + ' ' + x.title + ' — ' + (x.blog || '블로그') + ' · 본문 ' + (x.read ? x.chars + '자' : '🔒 확인 못함') + (x.headings.length ? '\n   소제목: ' + x.headings.slice(0, 6).join(' / ') : ''));
        report.sections = (report.sections || []).concat([{ heading: '🔍 경쟁 블로그 딥서치 (' + okOnes.length + '/' + blogFacts.length + '건 본문 확인)', bullets: lines }]);
        report.cautions = (report.cautions || []).concat(['블로그 본문은 문장을 옮겨 쓰지 않고 구조·장단점만 반영했습니다.', '✅ 확인 범위: 상위 ' + blogFacts.length + '개 중 본문 ' + okOnes.length + '건' + (okOnes.length < blogFacts.length ? ' · 나머지는 🔒 본문 미확인' : '')]);
      }
      // 지시한 개수에 못 미쳤으면 숨기지 않고 그대로 적는다(3곳 딥서치라고 해놓고 1곳만 본 일 방지)
      if (cp.blogN && !b.context && blogFacts.length < cp.blogN) {
        report.cautions = (report.cautions || []).concat([blogFacts.length
          ? '⚠️ 지시한 블로그 ' + cp.blogN + '개 중 ' + blogFacts.length + '개만 찾았습니다(검색 결과 부족).'
          : '⚠️ 지시한 블로그 ' + cp.blogN + '개를 찾지 못했습니다(검색 결과 없음).']);
      }
      if (books.length) report.sections = (report.sections || []).concat([{ heading: '📚 실측 도서 ' + books.length + '권', bullets: books.map((x, i) => (i + 1) + '. ' + s(x.title, 80) + (x.author ? ' — ' + s(x.author, 30) : '') + (x.price ? ' · ' + s(x.price, 16) : '')) }]);
      if (posts.length) {
        report.deliverable = {
          kind: '블로그 원고 ' + posts.length + '편',
          title: posts[0].title,
          text: (products.length ? '■ 실측 상품 ' + products.length + '개\n' + products.map((x, i) => (i + 1) + '. ' + x.name + ' · ' + (x.priceText || '가격 미확인') + (x.url ? ' · ' + x.url : '')).join('\n') + '\n\n' : '') +
            posts.map((p, i) => '━━━ ' + (i + 1) + '편. ' + p.title + ' ━━━\n' + (p.cover ? '표지: ' + p.cover + '\n' : '') + (p.dek ? p.dek + '\n\n' : '') + p.body).join('\n\n'),
        };
      }
      const cat = catOf('content', report.deliverable && report.deliverable.kind, task);
      const shortPosts = posts.filter((p) => p.body.length < 800).length;
      if (shortPosts) report.cautions = (report.cautions || []).concat(['⚠️ 원고 ' + shortPosts + '편이 800자 미만입니다 — Gemini 응답 모델(' + (out.model || 'lite') + ')이 짧게 썼습니다. [🔄 다시 생성]하면 더 길게 나옵니다.']);
      const art = {
        id: newId(), dept: dept.key, kind: report.deliverable ? report.deliverable.kind : '블로그 원고',
        cat: cat.key, catLabel: cat.label,
        title: report.title, headline: report.headline,
        text: (report.deliverable && report.deliverable.text) || '', status: 'pending',
        at: new Date().toISOString(), request: task, model: out.ok ? out.model : null, report, posts, products,
        blogs: blogFacts.map((x) => ({ n: x.n, title: x.title, url: x.url, blog: x.blog, read: x.read, headings: x.headings })),
        studio: 'https://stock-dashboard-live-bice.vercel.app/content-v2.html',
        books: books.map((x) => ({ title: s(x.title, 100), author: s(x.author, 40), image: s(x.image, 300), price: s(x.price, 20), page: s(x.page, 200) })),
        relay: relay,
        factErrors: g.errors && g.errors.length ? g.errors : undefined,
      };
      await soft(artifactSave(art), '산출물 저장', []);
      return send(res, 200, {
        ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        manuals: manualMeta,
        report, posts, books: art.books, products, studio: g.data.studio, aiOk: !!parsed,
        intent: intent.primary, picks: picks, plan: cp, relay, relayLine: relayLineOf('content', relay),
        blogs: blogFacts.map((x) => ({ n: x.n, title: x.title, url: x.url, blog: x.blog, read: x.read, chars: x.chars, headings: x.headings })),
        next: nextSteps('content', intent, task),
        audit: numberAudit(JSON.stringify(report), JSON.stringify(Object.assign({}, g.data, { books, blogFacts }))),
        artifact: { id: art.id, title: art.title, status: art.status, cat: cat.key, catLabel: cat.label },
        sources: g.sources.concat([{ label: '네이버 블로그 검색', asOf: kstNow().label }]), factErrors: g.errors.concat(blogs ? blogs.errors : []),
        asOf: g.asOf, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
      });
    }
    /* ── 경제: 종목이 지목되면 1초 딥서치(DART·뉴스·수급 연속일·F/K존) ── */
    if (dept.key === 'economy') {
      const g = await gather(dept.key, base, { full: true });
      const relay = [];
      let stock = null;
      const wantsStock = /[가-힣A-Za-z]{2,}/.test(task) && !/^(지금|시장|오늘|주도|테마|수급|알람|브리핑)/.test(String(task).trim());
      if (wantsStock) {
        stock = await stockDeepDive(task, base);
        if (stock && stock.code) relay.push({ dept: 'stock', icon: '📈', label: stock.name + '(' + stock.code + ') 딥서치 · DART ' + (stock.dart ? '확인' : '미확인') + ' · 뉴스 ' + arr(stock.news, 6).length + '건 · F/K존 ' + (stock.fk ? stock.fk.stateLabel : '미확인') + ' (' + num(stock.ms, 0) + 'ms)' });
      }
      const facts = Object.assign({}, g.data, stock && stock.code ? { stockDeep: stock } : {});
      const prompt = buildPrompt(dept, task, facts, rules);
      if (prevBlock) prompt.user += prevBlock;
      /* 📈 오늘 종가 — 지수는 stock_snapshot_latest.json 실측만 쓴다.
         12/02 브리핑(5,348.86)이 '12/03' 제목으로 나간 사고 뒤로 프롬프트에 못 박는다. */
      const mkE = g.data.marketNow;
      prompt.user += '\n\n[⛔ 오늘 시장 수치 — 지수·종가는 이 값만 쓴다]' + (mkE
        ? '\n' + (mkE.indices || []).map((x) => x.name + ' ' + num(x.value, 0).toLocaleString('ko-KR') + ' (' + (x.changePct > 0 ? '+' : '') + round1(x.changePct) + '%)').join(' · ') +
          '\n기준일 ' + (mkE.tradeDate || '') + ' · 갱신 ' + (mkE.updatedAt || '')
        : '\n오늘 종가 스냅샷 응답 없음 — 지수 수치를 지어내지 말고 "오늘 종가 자료 없음"이라고 쓴다.');
      if (g.data.briefing && g.data.briefing.stale) {
        prompt.user += '\n- ⛔ 정시 브리핑(' + g.data.briefing.updatedAt + ')은 **전일 값**이다. 그 지수·수치를 인용하지 않는다.';
      }
      prompt.user += '\n- 흐름표(market.last)는 장중에 쓰인 브리핑이다 — 종가와 숫자가 다를 수 있으니 "지금 시장 사실"의 지수는 위 종가만 쓴다.';
      if (mkE && mkE.indices && mkE.indices.length === 0) prompt.user += '\n- 종가 스냅샷에 지수가 비어 있다 — 지수를 만들지 말고 "자료 없음"이라고 쓴다.';
      if (g.data.tabsLive && g.data.tabsLive.themes && g.data.tabsLive.themes.length) {
        prompt.user += '\n- 주도 테마·등락률은 [실측 자료].tabsLive.themes(관제탑 실시간)를 그대로 쓴다 — **관제탑 rank 순서를 바꾸지 말고** 상위 3개만, rank 숫자를 함께 적는다.' +
          ' avgPct 가 큰 테마가 순위가 높은 것은 아니다(예: 지역화폐 avgPct 16.58 이지만 rank 7). "1위"라고 쓰려면 rank 가 1인 테마만 쓴다.' +
          ' last-dynamic-themes 와 숫자가 다르면 tabsLive 가 최신이다.';
      }
      if (stock && stock.code) {
        prompt.user += '\n\n[종목 딥서치 원칙] 위 stockDeep 은 방금 조회한 실측이다. ① 현재가·등락 ② 최근 공시(위험/주목) ③ 종목 뉴스 제목 ④ 외인·기관 연속 순매수 일수 ⑤ F존·K존 타점(당일 1분봉 기준) 순서로 정리하고, 자료에 없는 목표가·전망은 쓰지 않는다. F/K존은 계산된 가격대와 현재 위치만 적는다.';
      }
      const out = keyConfigured ? await geminiJson(prompt, 34000) : { ok: false, reason: 'missing_gemini_key' };
      const parsed = out.ok ? extractJson(out.text) : null;
      if (!parsed) {
        /* 🔴 Gemini 가 전 모델 429/503 로 죽어도 실측 카드만으로 보고서를 낸다(2026-12-03) */
        const mk = g.data.marketNow, tl = g.data.tabsLive;
        const thTop = arr((tl && tl.themes) || (g.data.themes && g.data.themes.top) || [], 4);
        const idx = mk && arr(mk.indices, 4).length ? mk.indices.map((x) => x.name + ' ' + num(x.value, 0).toLocaleString('ko-KR') + ' (' + (x.changePct > 0 ? '+' : '') + round1(x.changePct) + '%)') : ['오늘 종가 스냅샷 없음'];
        const fb = {
          title: '시장 보고서 — ' + kstNow().label,
          headline: '실측만 정리 — ' + idx.slice(0, 2).join(' · '),
          summary: ['Gemini 응답 없음 — 숫자·테마만 실측으로 정리했습니다.', '기준 ' + ((mk && mk.updatedAt) || kstNow().label)],
          sections: [
            { heading: '지금 시장 사실', bullets: idx.concat(['기준일 ' + ((mk && mk.tradeDate) || '-') + ' · 갱신 ' + ((mk && mk.updatedAt) || '-')]) },
            { heading: '주도 테마 (관제탑 실시간)', bullets: thTop.length ? thTop.map((t, i) => (i + 1) + '. ' + t.name + ' ' + (t.avgPct > 0 ? '+' : '') + round1(t.avgPct) + '%') : ['테마 자료 없음'] },
            { heading: '다음 장 확인할 것', bullets: ['Gemini가 없어 해석은 생략 — 위 숫자와 관제탑 탭을 직접 보세요.'] },
          ],
          deliverable: { kind: '시장 보고서', title: '실측 시장 요약', text: idx.join('\n') + '\n\n' + thTop.map((t, i) => (i + 1) + '. ' + t.name + ' ' + round1(t.avgPct) + '%').join('\n') },
          actions: ['잠시 뒤 다시 실행하면 AI 해석이 붙습니다.'],
          cautions: ['Gemini 응답 없음(' + (out.reason || 'gemini_failed') + ') — 실측 숫자만 표시'],
        };
        const catF = catOf('economy', '시장 보고서', task);
        const artF = { id: newId(), dept: dept.key, kind: '시장 보고서', cat: catF.key, catLabel: catF.label, title: fb.title, headline: fb.headline, text: fb.deliverable.text, status: 'pending', at: new Date().toISOString(), request: task, model: null, report: fb };
        await soft(artifactSave(artF), '산출물 저장', []);
        return send(res, 200, {
          ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        manuals: manualMeta,
          report: fb, aiOk: false, aiReason: out.reason || 'gemini_failed', fallback: true,
          artifact: { id: artF.id, title: artF.title, status: artF.status, cat: catF.key, catLabel: catF.label },
          data: g.data, stock, card: deskOf(dept.key, g), sources: g.sources, factErrors: g.errors,
          asOf: g.asOf, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
        });
      }
      const report = normReport(parsed, dept);
      if (stock && stock.code) {
        const sl = [];
        if (stock.price) sl.push('현재가 ' + stock.price.price + '원 · ' + stock.price.change + '(' + stock.price.pct + '%) · ' + stock.price.market + ' ' + stock.price.at);
        if (stock.supply) sl.push('수급 ' + (stock.supply.lines || []).join(' / ') + ' → 외인 ' + stock.supply.foreignBuyDays + '일 연속 순매수 · 기관 ' + stock.supply.organBuyDays + '일');
        if (stock.dart) sl.push('DART 최근 ' + stock.dart.lookbackDays + '일 ' + (stock.dart.counts ? stock.dart.counts.total : '-') + '건' + (stock.dart.signal ? ' · ' + stock.dart.signal.label : ''));
        if (stock.fk) sl.push('F/K존 ' + stock.fk.date + ' ' + stock.fk.stateLabel + ' · 고점 ' + stock.fk.h0 + (stock.fk.b1 ? ' · B1 ' + stock.fk.b1 + ' / B2 ' + stock.fk.b2 + ' / B3 ' + stock.fk.b3 : '') + (stock.fk.k && stock.fk.k.entered ? ' · K존 B1 ' + stock.fk.k.b1 : ''));
        if (stock.news.length) sl.push('뉴스 ' + stock.news.slice(0, 3).map((n) => n.title + '(' + n.office + ')').join(' · '));
        report.sections = [{ heading: '📈 ' + (stock.name || '') + ' 1초 딥서치', bullets: sl }].concat(report.sections || []);
        report.cautions = uniq((report.cautions || []).concat(['F/K존은 당일 1분봉 기준 계산값 — 매매 권유가 아닙니다.', '✅ 확인 범위: DART 최근 ' + (stock.dart ? stock.dart.lookbackDays : 0) + '일 · 종목뉴스 ' + stock.news.length + '건 · 수급 ' + (stock.supply ? (stock.supply.rows || []).length : 0) + '거래일'])).slice(0, 5);
      }
      const cat = catOf('economy', '시장 보고서', task);
      const art = {
        id: newId(), dept: dept.key, kind: report.deliverable ? report.deliverable.kind : '시장 보고서',
        cat: cat.key, catLabel: cat.label,
        title: report.title, headline: report.headline, text: (report.deliverable && report.deliverable.text) || '',
        status: 'pending', at: new Date().toISOString(), request: task, model: out.model, report,
        stock: stock && stock.code ? { code: stock.code, name: stock.name } : null, relay,
        factErrors: g.errors && g.errors.length ? g.errors : undefined,
      };
      await soft(artifactSave(art), '산출물 저장', []);
      return send(res, 200, {
        ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        manuals: manualMeta,
        report, audit: numberAudit(JSON.stringify(report), JSON.stringify(Object.assign({}, g.data, { stock }))),
        next: nextSteps('economy', intentOf(task), task), relay, relayLine: relayLineOf('economy', relay),
        stock: stock && stock.code ? stock : null,
        artifact: { id: art.id, title: art.title, status: art.status, cat: cat.key, catLabel: cat.label }, model: out.model,
        sources: g.sources, factErrors: g.errors.concat(stock ? stock.errors : []), asOf: g.asOf, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
      });
    }
    /* ── 비서: 일정 조회·등록 + 브리핑 ── */
    if (dept.key === 'secretary') {
      /* 🧠 AI 의도가 '일정/할 일 추가'면 지시어가 달라도 놓치지 않는다 */
      const aiAdd = !!(aiIntent && (aiIntent.action === 'add_event' || aiIntent.action === 'add_todo'));
      const wantsAdd = aiAdd || /추가|등록|넣어|잡아|만들어|예약|일정\s*넣|할\s*일\s*(추가|등록)/.test(task);
      let added = null;
      if (wantsAdd) {
        if (b.confirmAction === true) {
          added = await secretaryAdd(task, { intent: aiIntent });
          if (added.ok && !added.dup && added.kind === 'event' && bridgeUrl) {
            added.google = await bridgeAddEvents(bridgeUrl, added, bridgeKey);
          }
        } else {
          added = await secretaryAdd(task, { dry: true, intent: aiIntent });
          if (added && added.ok) { added.needsConfirm = true; added.request = task; }
        }
      }
      const g = await gather(dept.key, base, { full: true, bridgeUrl, bridgeKey });
      const facts = Object.assign({}, g.data, { insert: added ? Object.assign({}, added, added.dry ? { note: '아직 등록하지 않음 — 대표 확인 대기(dry)' } : {}) : null });
      const prompt = buildPrompt(dept, task, facts, rules);
      if (prevBlock) prompt.user += prevBlock;
      const out = keyConfigured ? await geminiJson(prompt, 32000) : { ok: false, reason: 'missing_gemini_key' };
      const parsed = out.ok ? extractJson(out.text) : null;
      let report;
      if (parsed) report = normReport(parsed, dept);
      else {
        const sch = g.data.schedule || { today: [], week: [], todos: [], dueSoon: [], counts: {} };
        report = {
          title: '비서 브리핑 — ' + kstNow().label,
          headline: added && added.ok ? added.message : (sch.today.length ? '오늘 일정 ' + sch.today.length + '건, 마감 임박 할 일 ' + sch.dueSoon.length + '개입니다.' : '오늘 등록된 일정이 없습니다.'),
          summary: [
            '오늘 일정 ' + sch.today.length + '건 · 이번 주 ' + sch.week.length + '건',
            '미완료 할 일 ' + (sch.counts.todos || 0) + '개(마감 임박 ' + sch.dueSoon.length + ')',
            g.data.saju ? g.data.saju.iljin + ' · ' + g.data.saju.sipsin + ' ' + g.data.saju.score + '점' : '사주 자료 없음',
          ],
          sections: [
            { heading: '오늘 일정·할 일', bullets: (sch.today.map((e) => (e.time ? e.time + ' ' : '') + e.title).concat(sch.dueSoon.map((t) => '⏰ ' + t.t + ' (마감 ' + t.due + ')'))).slice(0, 6) || ['없음'] },
            { heading: '결재·확인 필요', bullets: added ? [added.message] : ['산출물함에서 결재 대기 건을 확인하세요.'] },
            { heading: '오늘의 운세·컨디션', bullets: g.data.saju ? [g.data.saju.headline, '유리 ' + (g.data.saju.goodHour || '-') + ' · 주의 ' + (g.data.saju.badHour || '-')].concat(g.data.saju.tips) : ['사주 자료 없음'] },
            { heading: '내일 준비', bullets: sch.week.slice(0, 4).map((e) => e.date + ' ' + (e.time || '') + ' ' + e.title) || ['이번 주 일정 없음'] },
          ],
          deliverable: { kind: '비서 브리핑', title: '오늘의 비서 보고', text: (added && added.ok ? added.message + '\n\n' : '') + '■ 오늘 일정\n' + (sch.today.map((e) => '· ' + (e.time || '시간 미정') + ' ' + e.title).join('\n') || '· 없음') + '\n\n■ 마감 임박 할 일\n' + (sch.dueSoon.map((t) => '· ' + t.t + ' (' + t.due + ')').join('\n') || '· 없음') + '\n\n■ 운세\n' + (g.data.saju ? g.data.saju.iljin + ' · ' + g.data.saju.headline + ' (' + g.data.saju.score + '점)' : '자료 없음') },
          actions: ['오늘 일정 시간을 확인하세요.'],
          cautions: added && !added.ok ? [added.errorDetail || '일정을 넣지 못했습니다.'] : [],
        };
      }
      /* ⏳ 등록 대기면 산출물에 실제 등록 값(pendingPayload)을 함께 남긴다 — '비서 브리핑·승인'으로 저장하지 않는다 */
      const pend = added && added.ok && added.dry ? pendingPayloadOf(added, task, aiIntent) : null;
      const did = !!(added && added.ok && !added.dry);
      const nowIso2 = new Date().toISOString();
      const catS = catOf('secretary', pend ? PENDING_ART_KIND : '비서 브리핑', task);
      const art = {
        id: newId(), dept: dept.key,
        kind: pend ? PENDING_ART_KIND : (did ? APPLIED_ART_KIND : '비서 브리핑'),
        cat: catS.key, catLabel: catS.label,
        title: report.title, headline: report.headline,
        text: (report.deliverable && report.deliverable.text) || '',
        status: did ? APPLY_STATUS : 'pending',
        at: nowIso2, request: task, model: out.ok ? out.model : null, report,
        pendingPayload: pend || undefined,
        aiIntent: aiIntent || undefined,
        appliedAt: did ? nowIso2 : undefined,
        statusAt: did ? nowIso2 : undefined,
        applyResult: did ? {
          at: nowIso2, dup: !!added.dup, count: num(added.inserted, 0) || arr(added.items, 16).length || 1,
          message: s(added.message, 300), dates: arr(added.items, 16).map((x) => s(x.date, 12)).filter(Boolean),
          google: added.google ? { ok: !!added.google.ok, added: num(added.google.added, 0), total: num(added.google.total, 0) } : null,
        } : undefined,
        factErrors: g.errors && g.errors.length ? g.errors : undefined,
      };
      await soft(artifactSave(art), '산출물 저장', []);
      /* 확인 대기 건은 프론트가 이 산출물 id 로 [✅ 지금 대시보드·캘린더에 넣기]를 바로 부를 수 있게 */
      if (pend) { added.artifactId = art.id; added.pendingPayload = pend; }
      return send(res, 200, {
        ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        manuals: manualMeta,
        report, inserted: added, aiOk: !!parsed, mailTodos: g.data.mailTodos || [],
        aiIntent: aiIntent || null,
        artifactCat: catS,
        audit: numberAudit(JSON.stringify(report), JSON.stringify(facts)),
        artifact: { id: art.id, title: art.title, status: art.status, kind: art.kind, pendingPayload: pend || undefined },
        schedule: g.data.schedule, saju: g.data.saju,
        sources: g.sources, factErrors: g.errors, asOf: g.asOf, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
      });
    }

    /* ── 시스템: 8부서 헬스 + 알람·브리핑·Pages 동기화 1초 점검 ── */
    /* ── 💰 수익화 PRO팀 — 실측 자료(자동 콘텐츠·테마·체험단·산출물)를 '수익 루틴'으로 엮는다 ── */
    if (dept.key === 'monetize') {
      const g = await gather(dept.key, base, { full: true });
      const prompt = buildPrompt(dept, task, g.data, rules);
      if (prevBlock) prompt.user += prevBlock;
      prompt.user += '\n\n[수익화 규칙]\n' +
        '- 채널별로 "무엇을 / 어떤 순서로 / 무엇으로 성과를 확인할지"를 적는다. 수익 금액 보장·전망 문장은 금지.\n' +
        '- 실측 자료에 없는 조회수·수익·전환율을 만들지 않는다. 없으면 "자료 없음"이라고 쓴다.\n' +
        '- 결과물의 다음 행동은 아래 스튜디오(콘텐츠 · AURA · 이모티콘 · 쇼츠)로 연결한다.\n' +
        '[스튜디오 링크]\n' + JSON.stringify(Object.assign({}, STUDIO)) ;
      const out = keyConfigured ? await geminiJson(prompt, 32000) : { ok: false, reason: 'missing_gemini_key' };
      const parsed = out.ok ? extractJson(out.text) : null;
      let report = parsed ? normReport(parsed, dept) : null;
      if (!report) {
        /* Gemini가 없어도 빈 화면을 내지 않는다 — 실측 자료만으로 루틴 골격을 세운다 */
        const ca = g.data.autoContent;
        const slot0 = ca && ca.slots && ca.slots[0];
        const th = (g.data.themes && g.data.themes.top) || [];
        const rv = g.data.review;
        report = {
          title: '수익화 실행 플랜 — ' + kstNow().label,
          headline: '채널 5개(블로그·쇼츠·쇼핑커넥트·제휴·체험단) 중 오늘 움직일 2개부터 시작합니다.',
          summary: [
            slot0 ? '자동 콘텐츠 최근 슬롯: ' + short(slot0.slot, 20) + ' · ' + short(slot0.blogTitle || slot0.shortsTitle || slot0.note, 60) : '자동 콘텐츠 슬롯: 자료 없음',
            th.length ? '오늘 소재 테마: ' + th.slice(0, 3).map((t) => t.name).join(' · ') : '테마 자료 없음',
            rv ? '체험단 마감 전 ' + rv.live + '건 · D-3 ' + rv.soon + '건' : '체험단 자료 없음',
          ],
          sections: [
            { heading: '이번 주 수익 루틴', bullets: [
              '1) 블로그: 오늘 소재 1개로 원고 1편 → 콘텐츠 스튜디오에서 제목·본문 생성',
              '2) 쇼츠: 같은 소재로 45초 대본 1편 → 쇼츠 편집기로 컷 구성',
              '3) 쇼핑커넥트: 실측 상품 1개를 골라 비교 글 1편 — 가격은 에누리 실측만 사용',
              '4) 체험단: 마감 임박 ' + (rv ? rv.soon : 0) + '건 중 1건 지원 → 당첨 시 리뷰 글은 블로그로',
            ] },
            { heading: '채널별 실전 전략', bullets: ['블로그(폭스로그): 결론 먼저 → 왜 → 비교표 → 대응', '쇼츠: 화면=실측 숫자, 나레이션=의미·이유', '쇼핑커넥트: 써 본 것만 — 안 써 본 제품은 비교 정보만', '제휴·추천샵: 전환 확인은 링크 클릭·구매 기록으로만'] },
            { heading: '스튜디오 연결(콘텐츠·AURA·이모티콘·쇼츠)', bullets: ['✍️ 콘텐츠: ' + STUDIO.blog, '🎵 AURA(작곡): ' + STUDIO.aura, '🎨 이모티콘: ' + STUDIO.emoticon, '🎬 쇼츠 편집기: ' + STUDIO.shorts] },
            { heading: '오늘 바로 할 일', bullets: ['원고 1편 생성 → 결재함에서 확인', '쇼츠 대본 1편 생성', '체험단 1건 신청 한마디 복사'] },
          ],
          deliverable: { kind: '수익화 실행 플랜', title: '이번 주 수익 루틴', text: '■ 이번 주 수익 루틴\n1) 블로그 원고 1편\n2) 쇼츠 대본 1편\n3) 쇼핑커넥트 비교 글 1편\n4) 체험단 ' + (rv ? rv.soon : 0) + '건 중 1건 지원\n\n■ 스튜디오\n' + STUDIO.blog + '\n' + STUDIO.aura + '\n' + STUDIO.emoticon + '\n' + STUDIO.shorts },
          actions: ['원고 1편부터 생성하세요.', '쇼핑커넥트는 실측 상품 1개로만 씁니다.', '수익 금액은 자료가 쌓인 뒤에 확인합니다.'],
          cautions: ['Gemini 응답이 없어 실측 자료만으로 골격을 세웠습니다.'],
        };
      }
      const cat = catOf('content', report.deliverable && report.deliverable.kind, task);
      const art = {
        id: newId(), dept: dept.key, kind: (report.deliverable && report.deliverable.kind) || '수익화 실행 플랜',
        cat: cat.key, catLabel: cat.label,
        title: report.title, headline: report.headline,
        text: (report.deliverable && report.deliverable.text) || '', status: 'pending',
        at: new Date().toISOString(), request: task, model: out.ok ? out.model : null, report,
        studio: STUDIO.blog,
      };
      await soft(artifactSave(art), '산출물 저장', []);
      return send(res, 200, {
        ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        manuals: manualMeta,
        report, aiOk: !!parsed, aiReason: parsed ? '' : (out.reason || 'bad_json'),
        studio: Object.assign({}, STUDIO),
        next: nextSteps('content', intentOf(task), task),
        audit: numberAudit(JSON.stringify(report), JSON.stringify(g.data)),
        artifact: { id: art.id, title: art.title, status: art.status, cat: cat.key, catLabel: cat.label },
        sources: g.sources, factErrors: g.errors, asOf: g.asOf, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
      });
    }

    if (dept.key === 'system') {
      const [ops, arts] = await Promise.all([opsStatus(base), soft(artifactListWithPending(), '산출물함', [])]);
      const g = await gather(dept.key, base, { full: true });
      const okN = ops.depts.filter((d) => d.ok).length;
      const staleLines = (ops.stale || []).map((x) => '🕒 ' + x.key + ' — ' + x.date + ' (' + x.note + ')');
      const report = {
        title: '운영 점검 — ' + kstNow().label,
        headline: DEPT_KEYS.length + '부서 중 ' + okN + '개 정상 · 점검 ' + num(ops.ms, 0) + 'ms' + (ops.errors.length ? ' · 응답 없음 ' + ops.errors.length + '건' : '') + (staleLines.length ? ' · 전일·지연 ' + staleLines.length + '건' : ''),
        summary: [
          '개인 알람 ' + (ops.alerts ? ops.alerts.date + (ops.alerts.isToday ? '(오늘)' : '(오늘 아님)') : '자료 없음'),
          '오늘 흐름표 ' + (ops.flow ? ops.flow.updated + ' · ' + ops.flow.slots + '슬롯' : '자료 없음') + ' / 브리핑 ' + (ops.briefing ? (ops.briefing.at || '').slice(0, 10) : '없음'),
          '체험단 ' + (ops.review ? ops.review.count + '건(' + String(ops.review.collectedAt || '').slice(5, 16).replace('T', ' ') + ')' : '자료 없음') + ' / Pages 사본 ' + (ops.pages ? ops.pages.count + '건' : '미확인'),
          '결재 대기 ' + (Array.isArray(arts) ? arts.filter((x) => x.status === 'pending' || x.canApply).length : 0) + '건 · 텔레그램 ' + (ops.telegram ? '오늘 ' + ops.telegram.today + '회' : '기록 없음'),
        ],
        sections: [
          { heading: '자동화 상태', bullets: Object.keys(ops.checks).map((k) => (((ops.stale || []).some((x) => x.key === k) ? '🟡 ' : (ops.checks[k].ok ? '🟢 ' : '🔴 ')) + k + ' · ' + ops.checks[k].ms + 'ms')) },
          { heading: '오늘 발송 기록', bullets: (g.data.telegram ? g.data.telegram.last.map((x) => x.slot + ' ' + x.mode + ' (' + x.generator + ')') : ['기록 없음']) },
          { heading: '결재·산출물함', bullets: ['대기 ' + (Array.isArray(arts) ? arts.filter((x) => x.status === 'pending' || x.canApply).length : 0) + '건 · 전체 ' + (Array.isArray(arts) ? arts.length : 0) + '건'] },
          { heading: '손볼 것', bullets: (ops.errors.concat(staleLines).length ? ops.errors.concat(staleLines) : ['응답 없는 소스·전일 자료 없음']) },
        ],
        deliverable: { kind: '운영 점검표', title: '점검 결과', text: '정상 부서: ' + ops.depts.filter((d) => d.ok).map((d) => d.icon + d.name).join(' ') + '\n점검 필요: ' + (ops.depts.filter((d) => !d.ok).map((d) => d.icon + d.name + '(' + d.bad.join(',') + ')').join(' ') || '없음') + '\n\n' + Object.keys(ops.checks).map((k) => (ops.checks[k].ok ? '🟢 ' : '🔴 ') + k + ' ' + ops.checks[k].ms + 'ms').join('\n') + (staleLines.length ? '\n\n' + staleLines.join('\n') : '') },
        actions: (ops.errors.length || staleLines.length) ? ['응답 없는 소스·전일 자료의 스케줄을 확인하세요.'] : ['없음'],
        cautions: (ops.review && ops.pages && ops.review.count !== ops.pages.count ? ['Pages 사본(' + ops.pages.count + '건)과 서버 사본(' + ops.review.count + '건)이 다릅니다 — 동기화 시각 차이.'] : []).concat(staleLines),
      };
      const cat = catOf('system', '운영 점검표', task);
      const art = {
        id: newId(), dept: dept.key, kind: '운영 점검표', cat: cat.key, catLabel: cat.label,
        title: report.title, headline: report.headline,
        text: report.deliverable.text, status: 'pending',
        at: new Date().toISOString(), request: task, model: null, report,
      };
      await soft(artifactSave(art), '산출물 저장', []);
      return send(res, 200, {
        ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        manuals: manualMeta,
        report, ops, artifact: { id: art.id, title: art.title, status: art.status, cat: cat.key, catLabel: cat.label },
        sources: g.sources, factErrors: g.errors.concat(ops.errors), asOf: kstNow().label, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
      });
    }
    return fail(res, 400, 'unknown_dept', '처리할 수 없는 부서입니다.');
  } catch (e) {
    return fail(res, 200, 'server_error', '서버 처리 중 오류가 났습니다: ' + String((e && e.message) || e).slice(0, 200), {
      stack: process.env.FOX_DEBUG === '1' ? String(e && e.stack).slice(0, 1200) : undefined,
    });
  }
}

module.exports = { handle, handleCompanyTask: handle, DEPTS, DEPT_KEYS, sajuToday, manualsDocOf, manualRulesOf, manualsForDept, manualPromptBlock, manualsOfRequest, manualCountsOf, manualNo, reviewPick, reviewIntent, reviewKeywords, secretaryAdd, parseWhen, extractIntentWithAI, normalizeAIIntent, sendTelegram, batteryMatch, batteryIntent, blogDeepDive, naverBlogSearch, stockDeepDive, contentPlan, buildPlan, artifactFeedback, routineList, routineSave, routinePresets, memoryInstruction, memoDocOf, memoRulesOf, inboxBuild, inboxItemsFrom, inboxIdOf, meetingDepts, meetingFallback, normMeeting, opsStatus, gameStatus, grammarStatus, GRAMMAR_URL, reviewPatterns, catOf,
  pendingPayloadOf, derivePendingPayload, artifactViewOf, applyPendingArtifact, PENDING_ART_KIND, APPLIED_ART_KIND, APPLY_STATUS,
  wantsProductResearch, sameProductBlogs, topicBlogs, topicBlogPlan, blogTokens, topicsFromNews, topicResearchReport, runTopicResearch,
  newsListPlan, naverNewsSearch, productSearchQuery, productFilterQuery, productIdentity, productBrowseQuery, productMatchBlogs,
  researchBlogCount, researchBlogPool, researchNewsQuery,
  /* 📚 도서·서적 분기(2026-12-04) — 회귀 검증용 */
  bookRequestOf, researchBookPlan, bookQueryOf, runBookResearch, geminiBudgetOf, RESEARCH_SAFE_MS, BOOK_REQ_RE,
  /* 📘 주식·투자(기법·도서) 스튜디오 핸드오프(2026-12-04) — 회귀 검증용 */
  stockBookStudioOf, STUDIO_STOCKBOOK, STOCK_INVEST_BOOK_RE,
  /* 🛠️ Gemini Tool Calling(2026-12-05) — 회귀 검증용 */
  TOOL_DECLS, TOOL_DEFS, runToolRouter, execToolCall, geminiToolTurn, selectedItemOf, selectedFollowupOf,
  toolSystemPrompt, toolUserText, finalizeToolData, TOOL_TURNS_MAX, TOOL_OP_DEADLINE_MS };
