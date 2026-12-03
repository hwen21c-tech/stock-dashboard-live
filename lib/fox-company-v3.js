'use strict';

/**
 * 🦊 폭스 컴퍼니 v3 — 7부서 실전 자동화 오피스 (백엔드)
 *
 *  POST /api/company-task            (vercel.json rewrite → /api/content-ai?mode=company-task)
 *    { action:'health' }
 *    { action:'office' }                          → 7부서 책상 카드(자동 보고)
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
};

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
    role: '포켓몬 배틀 · 카드 · 언어/산수 앱',
    sections: ['기획 요약', '화면 구성', '규칙·데이터', '검증 항목'],
    deliverable: '제작·수정 스펙 티켓',
  },
  system: {
    key: 'system', name: '시스템·운영실', staff: '운영 여우', icon: '⚙️',
    role: '알람·브리핑 상태 · API 헬스',
    sections: ['자동화 상태', '오늘 발송 기록', '결재·산출물함', '손볼 것'],
    deliverable: '운영 점검표',
  },
};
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
  const endMin = 60;
  const [hh, mi] = (item.time || '09:00').split(':').map(Number);
  const end = item.date + 'T' + String(Math.min(23, hh + Math.floor((mi + endMin) / 60))).padStart(2, '0') + ':' + String((mi + endMin) % 60).padStart(2, '0') + ':00+09:00';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: key, action: 'add_event', title: item.title, start, end }),
      redirect: 'follow', signal: ctrl.signal,
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return { ok: !!(j && (j.ok !== false)), id: s(j && (j.id || j.eventId), 60), at: kstNow().label };
  } catch (e) {
    return { ok: false, error: 'bridge_add_failed', errorDetail: String((e && e.message) || e).slice(0, 140) };
  } finally {
    clearTimeout(timer);
  }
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
  return {
    updatedAt: s(d.updatedAt, 30), slot: s(d.slotLabel || d.slot, 30),
    summaryLine: s(d.summaryLine || d.headline, 240),
    indices: arr(d.indices, 4).map((x) => ({ name: s(x.name, 20), value: s(x.value, 20), change: s(x.change, 20) })),
    text: s(d.text || d.body, 1800),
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

function reviewPick(revu, limit) {
  const today = kstNow().date;
  const all = arr(revu && revu.items, 2000);
  const live = all.filter((c) => c && c.deadline && String(c.deadline) >= today);
  const soon = live.filter((c) => {
    const d = dayDiff(today, String(c.deadline));
    return d >= 1 && d <= 3;
  });
  const score = (c) => {
    let v = 0;
    const d = dayDiff(today, String(c.deadline));
    if (d <= 3) v += 8; else if (d <= 7) v += 6; else if (d <= 14) v += 3;
    const cat = String(c.category || c.categoryRaw || '');
    if (REVIEW_FIT_CAT.some((k) => cat.includes(k))) v += 4;
    const area = String(c.city || '') + ' ' + String(c.title || '') + ' ' + String(c.brand || '');
    if (REVIEW_FIT_AREA.some((k) => area.includes(k))) v += 3;
    if (String(c.type || '') === '배송형') v += 1;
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
    total: all.length, live: live.length, soon: soon.length,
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
  x = x.replace(/(쇼핑|커넥트|인기|상품|핫템|최저가|추천|블로그|원고|글|써줘|정리|비교|큐레이션|해줘|3개|세\s*개|좋은|것|좀|으로|로|를|을|해)/g, ' ');
  x = x.replace(/[^가-힣a-zA-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  return x.length >= 2 ? x.slice(0, 40) : '';
}
function reviewApplyLine(c) {
  const where = c.city ? c.city + ' ' : '';
  if (c.type === '배송형') {
    return '집에서 아이들과 함께 써 보고, 개봉·사용 과정 사진과 실사용 후기를 블로그에 자세히 남기겠습니다. 배송형이라 일정 부담 없이 성실히 작성하겠습니다.';
  }
  return where + '4인 가족(초등·유아)이 주말에 방문해 아이 눈높이와 어른 기준을 함께 담겠습니다. 사진은 20장 이상, 솔직한 장단점과 주차·대기 같은 실제 정보까지 정리하겠습니다.';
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
    return {
      data: {
        now: kstNow(),
        schedule: sch,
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
    const [flow, brief, sc, th, alerts, sent] = await Promise.all([
      loadFlow(base, errors), loadBriefing(base, errors), loadScorecard(base, errors),
      loadThemes(base, errors), loadAlerts(errors), loadSentLog(base, errors),
    ]);
    mark('오늘 브리핑 흐름', flow, flow && flow.updated);
    mark('정시 브리핑', brief, brief && brief.updatedAt);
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
        scorecard: sc,
        themes: th,
        personalAlerts: alerts ? { date: alerts.date, isToday: alerts.isToday, fk: alerts.fk, hb: alerts.hb, wlCount: alerts.wl.length, wl: alerts.wl.slice(0, 12), mt: alerts.mt, one: alerts.one } : null,
        telegram: sent ? { today: sent.today, last: sent.items.slice(0, 8) } : null,
      },
      sources, errors: uniq(errors), asOf: (flow && flow.updated) || kstNow().label,
    };
  }

  if (deptKey === 'content') {
    const [ca, th, brief, flow] = await Promise.all([
      loadContent(base, errors), loadThemes(base, errors), loadBriefing(base, errors), loadFlow(base, errors),
    ]);
    mark('자동 콘텐츠 산출물', ca, ca && ca.updatedAt);
    mark('테마 마감 순위', th, th && th.generatedAt);
    mark('정시 브리핑', brief, brief && brief.updatedAt);
    mark('오늘 브리핑 흐름', flow, flow && flow.updated);
    const last = slotPick(flow, null);
    return {
      data: {
        now: kstNow(),
        autoContent: ca,
        themes: th,
        briefing: brief,
        marketLine: last ? { t: last.t, title: last.title, body: s(last.body, full ? 2000 : 700) } : null,
        studio: {
          blog: 'https://stock-dashboard-live-bice.vercel.app/content-v2.html',
          shorts: 'https://hwen21c-tech.github.io/shorts-studio-pro/',
          emoticon: 'https://hwen21c-tech.github.io/emoticon-studio-pro/',
          saju: 'https://hwen21c-tech.github.io/aura-studio-pro/',
        },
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
    const [th, brief, flow] = await Promise.all([loadThemes(base, errors), loadBriefing(base, errors), loadFlow(base, errors)]);
    mark('테마 마감 순위', th, th && th.generatedAt);
    mark('정시 브리핑', brief, brief && brief.updatedAt);
    mark('오늘 브리핑 흐름', flow, flow && flow.updated);
    return {
      data: { now: kstNow(), themes: th, briefing: brief, seedTopics: (th && th.top ? th.top.map((t) => t.name) : []) },
      sources, errors: uniq(errors), asOf: kstNow().label,
    };
  }

  if (deptKey === 'game') {
    return {
      data: {
        now: kstNow(),
        apps: [
          { name: '포켓몬 배틀 월드', url: 'https://hwen21c-tech.github.io/stock-dashboard/pokemon-battle.html', note: '산수·한글·영어 배틀, 마을·3D 아지트' },
          { name: '포켓몬 카드팩·도감', url: 'https://hwen21c-tech.github.io/stock-dashboard/pokemon-cards/', note: '카드팩 개봉·도감·코스트 배틀' },
          { name: '언어유치원', url: 'https://hwen21c-tech.github.io/stock-dashboard/pokemon-lang-kids.html', note: '영어·일본어·중국어 수업' },
          { name: '기초산수', url: 'https://hwen21c-tech.github.io/stock-dashboard/pokemon-math-kids.html', note: '연산 단계별 학습' },
        ],
      },
      sources: [{ label: '앱 목록(내장)', asOf: kstNow().label }], errors: [], asOf: kstNow().label,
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
      pending: arts ? arts.filter((x) => x.status === 'pending').length : 0,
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

async function rulesGet() {
  const row = await sbGet(SB.rules);
  const r = row && row.data && row.data.rules;
  return r && typeof r === 'object' ? r : {};
}
async function rulesSave(patch) {
  const cur = await rulesGet();
  const next = Object.assign({}, cur);
  Object.keys(patch || {}).forEach((k) => {
    if (!DEPTS[k]) return;
    const v = s(patch[k], 600).trim();
    if (v) next[k] = v; else delete next[k];
  });
  await sbPut(SB.rules, { v: 1, rules: next, updatedAt: new Date().toISOString() });
  return next;
}

/* ────────────────────────────── Gemini ────────────────────────────── */

const GEMINI_ROOT = 'https://generativelanguage.googleapis.com/v1beta/models/';
function models() {
  const p = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
  return [p, 'gemini-flash-lite-latest'];
}
async function geminiJson(prompt, deadlineMs) {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) return { ok: false, reason: 'missing_gemini_key', text: '' };
  const deadline = Date.now() + (deadlineMs || 34000);
  let lastErr = '';
  for (const model of models()) {
    if (Date.now() > deadline) break;
    const ctrl = new AbortController();
    const budget = Math.max(6000, Math.min(30000, deadline - Date.now()));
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
      if (model.indexOf('lite') < 0) body.generationConfig.thinkingConfig = { thinkingBudget: 0 };
      const r = await fetch(GEMINI_ROOT + model + ':generateContent?key=' + encodeURIComponent(key), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: ctrl.signal,
      });
      if (!r.ok) {
        lastErr = 'HTTP ' + r.status + ' ' + String(await r.text()).slice(0, 160);
        continue;
      }
      const j = await r.json();
      const txt = (((j.candidates || [])[0] || {}).content || {}).parts || [];
      const text = txt.map((p) => p.text || '').join('');
      if (!text) { lastErr = 'empty'; continue; }
      return { ok: true, text, model };
    } catch (e) {
      lastErr = String((e && e.message) || e).slice(0, 160);
    } finally {
      clearTimeout(timer);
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

const WEEK_KO = { 일: 0, 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6 };
function parseWhen(text) {
  const now = kstNow();
  const today = now.date;
  const t = String(text || '');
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
  if (!date) {
    m = t.match(/(다음\s*주|이번\s*주)?\s*(월|화|수|목|금|토|일)요일/);
    if (m) {
      const target = WEEK_KO[m[2]];
      const cur = new Date(Date.UTC(Number(now.y), Number(now.mo) - 1, Number(now.d))).getUTCDay();
      let diff = (target - cur + 7) % 7;
      if (/다음\s*주/.test(m[1] || '')) diff += 7;
      if (diff === 0 && !/오늘/.test(t)) diff = 7;
      date = ymdAdd(today, diff);
    }
  }
  let time = '';
  m = t.match(/(오전|오후|아침|저녁|밤)?\s*(\d{1,2})\s*(?::|시)\s*(\d{1,2})?\s*분?/);
  if (m) {
    let h = Number(m[2]);
    const mi = m[3] ? Number(m[3]) : 0;
    if (/(오후|저녁|밤)/.test(m[1] || '') && h < 12) h += 12;
    time = String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0');
  }
  return { date, time, confident: !!(date || time) };
}

function cleanTitle(text) {
  let t = String(text || '');
  t = t.replace(/(\d{4}-\d{2}-\d{2})|(\d{1,2}\s*월\s*\d{1,2}\s*일)|(\d{1,2}\s*일)|(오늘|내일|모레|이번\s*주|다음\s*주)|((월|화|수|목|금|토|일)요일)|((오전|오후|아침|저녁|밤)?\s*\d{1,2}\s*(?::|시)\s*\d{0,2}\s*분?)/g, ' ');
  t = t.replace(/(추가해|추가|등록해|등록|넣어줘|넣어|잡아줘|잡아|만들어줘|만들어|일정|할\s*일|스케줄|에|로|에다|좀|해줘|해| please)/gi, ' ');
  t = t.replace(/\s+/g, ' ').trim();
  return t.slice(0, 80);
}

async function secretaryAdd(text, opts) {
  const dry = !!(opts && opts.dry);
  const row = await sbGet(SB.work);
  if (!row || !row.data) return { ok: false, error: 'no_work_dashboard', errorDetail: 'work_dashboard_v3 행을 읽지 못했습니다.' };
  let doc;
  try { doc = row.data.j ? JSON.parse(row.data.j) : row.data; } catch (e) { doc = null; }
  if (!doc || !Array.isArray(doc.ev) || !Array.isArray(doc.td)) {
    return { ok: false, error: 'bad_work_dashboard', errorDetail: '업무 대시보드 문서 형식이 예상과 다릅니다(ev/td 없음).' };
  }
  const when = parseWhen(text);
  const isTodo = /할\s*일|투두|todo|체크/i.test(String(text));
  const title = cleanTitle(text) || s(text, 60);
  if (!title) return { ok: false, error: 'no_title', errorDetail: '무엇을 넣을지(제목)를 읽지 못했습니다.' };

  if (!isTodo && !when.date && !when.time) {
    return { ok: false, error: 'no_datetime', errorDetail: '날짜나 시간을 읽지 못했습니다. 예) "12월 11일 11시 회의 추가"' };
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

  const dup = doc.ev.find((e) => s(e.date, 12) === date && s(e.time, 8) === time && s(e.title, 100) === title);
  if (dup) {
    return { ok: true, dup: true, kind: 'event', item: { id: num(dup.id, 0), date, time, title }, message: '같은 일정이 이미 있어 새로 넣지 않았습니다.' };
  }
  if (dry) {
    return { ok: true, dry: true, kind: 'event', item: { date, time, title }, message: '확인 대기 — ' + date + ' ' + (time || '시간 미정') + ' ' + title };
  }
  const id = Math.max(num(doc.nid, 10), 400) + 1;
  doc.nid = id + 1;
  const item = {
    id, ad: [], title, date, time, time2: '', type: 'meeting', end: '', grp: '', part: '', st: '대기',
    f: {}, loc: '', who: '', adt: {}, memo: '', decision: '', actions: '', summary: '', src: 'fox-company',
  };
  doc.ev.push(item);
  doc.v = 4; doc.ut = Date.now();
  await sbPut(SB.work, { j: JSON.stringify(doc), ut: doc.ut, app: 'work-dashboard-v3' });
  return { ok: true, kind: 'event', item: { id, date, time, title }, message: '일정에 넣었습니다.' };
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
  const arts = await soft(artifactList(), '산출물함', errors);
  const pending = Array.isArray(arts) ? arts.filter((x) => x.status === 'pending') : [];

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
    if (m && m.last) lines.push({ label: m.last.t + ' 브리핑', value: short(m.last.title || m.last.body, 70) });
    if (data.themes && data.themes.top && data.themes.top.length) lines.push({ label: '주도 테마', value: data.themes.top.slice(0, 3).map((t) => t.name + (t.avgPct ? ' ' + (t.avgPct > 0 ? '+' : '') + round1(t.avgPct) + '%' : '')).join(' · ') });
    if (data.personalAlerts) lines.push({ label: '개인 알람', value: 'F·K ' + data.personalAlerts.fk + ' · 햄버거 ' + data.personalAlerts.hb + ' · 관심 ' + data.personalAlerts.wlCount });
    badge = m && m.last ? m.last.t + ' 보고' : '대기';
    bubble = data.themes && data.themes.top && data.themes.top[0] ? data.themes.top[0].name : '시장 확인 중';
  } else if (key === 'content') {
    const ca = data.autoContent;
    if (ca && ca.slots && ca.slots.length) lines.push({ label: short(ca.slots[0].slot, 20), value: short(ca.slots[0].blogTitle || ca.slots[0].shortsTitle || ca.slots[0].note, 70) });
    if (data.themes && data.themes.top) lines.push({ label: '오늘 소재', value: data.themes.top.slice(0, 3).map((t) => t.name).join(' · ') });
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
    if (data.themes && data.themes.top) lines.push({ label: '오늘 소재', value: data.themes.top.slice(0, 3).map((t) => t.name).join(' · ') });
    if (data.briefing) lines.push({ label: '시장', value: short(data.briefing.summaryLine, 70) });
    badge = '대기';
    bubble = '주제 기다리는 중';
  } else if (key === 'game') {
    const apps = arr(data.apps, 4);
    lines.push({ label: '관리 앱', value: apps.map((a) => a.name).join(' · ') });
    lines.push({ label: '다음 할 일', value: '새 게임·수정 스펙 티켓 0원 생성' });
    badge = '대기';
    bubble = '스펙 쓰는 중';
  } else {
    const a = data.alerts;
    if (a) lines.push({ label: '오늘 알람', value: 'F·K ' + a.fk + ' · 햄버거 ' + a.hb + ' · 관심 ' + a.wl.length + ' · 돌발 ' + a.mt });
    if (data.work) lines.push({ label: '업무 대시보드', value: '일정 ' + data.work.events + ' · 할 일 ' + data.work.todos });
    lines.push({ label: '결재 대기', value: (data.pending || 0) + '건' });
    badge = (data.pending || 0) ? '결재 ' + data.pending + '건' : '정상';
    bubble = '점검 완료';
  }

  return {
    key, name: d.name, staff: d.staff, icon: d.icon, role: d.role,
    asOf: (g && g.asOf) || '', lines: lines.slice(0, 3), badge, bubble,
    ok: lines.length > 0, sources: (g && g.sources) || [], errors: (g && g.errors) || [],
    error: (g && g.errors && g.errors.length) ? s(g.errors[0], 120) : '',
    errorDetail: (g && g.errors) ? g.errors.join(' / ') : '',
    pending: extra && extra.pending != null ? extra.pending : 0,
  };
}

/* ────────────────────────────── 부서별 write ────────────────────────────── */

function newId() {
  return 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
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
      if (title && link) items.push({ title: s(title, 200), link: s(link, 300), pub: s(pub, 40), source: s(src, 40) });
    });
  }
  return { items: items.slice(0, 20), errors };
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

/* ────────────────────────────── 핸들러 ────────────────────────────── */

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
        features: ['office', 'facts', 'write', 'morning', 'schedule', 'artifacts', 'approve', 'rules', 'rules_save', 'send_telegram', 'dept_add'],
      });
    }

    if (action === 'office') {
      const results = await Promise.all(DEPT_KEYS.map((k) => gather(k, base, { full: false, bridgeUrl, bridgeKey }).catch((e) => ({
        data: {}, sources: [], errors: [String((e && e.message) || e).slice(0, 120)], asOf: '',
      }))));
      const arts = await soft(artifactList(), '산출물함', []);
      const pending = Array.isArray(arts) ? arts.filter((x) => x.status === 'pending') : [];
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
      const items = await artifactList();
      return send(res, 200, { ok: true, action: 'artifacts', items, pending: items.filter((x) => x.status === 'pending').length });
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

    if (action === 'send_telegram') {
      const text = s(b.text, 4000);
      if (!text.trim()) return fail(res, 400, 'missing_text', '보낼 내용이 비어 있습니다.');
      const header = s(b.title, 120) ? '🦊 ' + s(b.title, 120) + '\n\n' : '';
      const r = await sendTelegram(header + text, b.chatId);
      return send(res, 200, Object.assign({ action: 'send_telegram', dept: s(b.dept, 20) }, r));
    }

    if (action === 'dept_add') {
      const text = s(b.text || b.task, 300);
      if (text.length < 2) return fail(res, 400, 'missing_text', '넣을 일정·할 일을 적어 주세요.');
      if (b.confirm !== true) {
        // 🔒 1단계 게이트 — 아직 쓰지 않고 미리보기만 돌려준다
        const prev = await secretaryAdd(text, { dry: true });
        return send(res, 200, Object.assign({ action: 'dept_add_preview', needsConfirm: true, request: text }, prev));
      }
      const r = await secretaryAdd(text);
      if (r.ok && !r.dup && r.kind === 'event' && bridgeUrl) {
        r.google = await bridgeAddEvent(bridgeUrl, r.item, bridgeKey);
      }
      if (r.ok) {
        const item = {
          id: newId(), dept: 'secretary', kind: r.kind === 'todo' ? '할 일' : '일정',
          title: (r.kind === 'todo' ? '할 일 · ' : '일정 · ') + (r.item.title || r.item.t),
          status: 'approved', at: new Date().toISOString(),
          headline: r.message + ' (' + (r.item.date || r.item.due || '') + ' ' + (r.item.time || '') + ')',
          text: r.message + '\n' + JSON.stringify(r.item, null, 0),
        };
        await soft(artifactSave(item), '산출물 저장', []);
      }
      return send(res, 200, Object.assign({ action: 'dept_add' }, r));
    }

    /* 이하 dept 필요 */
    const dept = DEPTS[s(b.dept, 20)];
    if (!dept) return fail(res, 400, 'unknown_dept', '부서(dept)는 ' + DEPT_KEYS.join(' / ') + ' 중 하나여야 합니다.');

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
      return fail(res, 400, 'unknown_action', 'action 은 health / office / morning / facts / write / schedule / artifacts / approve / rules / rules_save / send_telegram / dept_add 중 하나여야 합니다.');
    }

    const task = s(b.task, 700);
    if (task.length < 2) return fail(res, 400, 'missing_task', '업무 지시(task)를 2자 이상 적어 주세요.');

    const rulesAll = await soft(rulesGet(), '부서 지침', []);
    const rules = (rulesAll && rulesAll[dept.key]) || s(b.rules, 600) || '';

    /* ── 리뷰: 실데이터 TOP5 + 신청 한마디 ── */
    if (dept.key === 'review') {
      const revu = await soft(loadRevu(), '체험단 수집', []);
      if (!revu) return fail(res, 200, 'no_review_data', '체험단 수집 JSON 을 읽지 못했습니다(자료 없이 만들지 않습니다).');
      const pick = reviewPick(revu, 5);
      const prompt = {
        system:
          '너는 체험단·리뷰팀 스카우트 폭스다. 아래 [실측 캠페인]만 근거로 지원 추천과 신청 한마디를 쓴다. ' +
          '캠페인 제목·마감일·플랫폼·제공내역은 자료 그대로 쓰고, 없는 캠페인을 만들지 않는다. ' + (rules ? '\n[부서 고정 지침]\n' + rules : ''),
        user:
          '[배정 업무] ' + task + '\n[기준] ' + kstNow().label + ' KST · 4인 가족(초등·유아, 경기 동탄)\n' +
          '[실측 캠페인]\n' + JSON.stringify(pick.picks) +
          '\n\n각 캠페인마다 (1) 왜 이 집에 맞는지 한 줄, (2) 그대로 복사해 지원란에 넣을 신청 한마디 2~3문장, (3) 마감·주의. ' +
          '당첨됐을 때 쓸 리뷰 초안은 1건만 400자 내외로 쓴다.',
        temperature: 0.35, maxTokens: 1800,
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
          why: s(a.why, 300) || (p.type === '배송형' ? '배송형이라 일정 부담 없이 아이와 함께 써 볼 수 있습니다.' : '가족 방문형 후기 소재로 맞습니다.'),
          applyLine: s(a.applyLine, 700) || reviewApplyLine(p),
          caution: s(a.caution, 200) || (p.flags && p.flags.extraCost ? '자부담 있음 — 신청 전 확인' : ''),
        });
      });
      const report = {
        title: '체험단 지원 패키지 — TOP ' + merged.length,
        headline: s(ai && ai.headline, 300) || ('마감 전 ' + pick.live + '건 중 D-1~3 ' + pick.soon + '건, 추천 ' + merged.length + '건을 골랐습니다.'),
        summary: ['수집 ' + pick.total + '건 · 마감 전 ' + pick.live + '건 · D-1~3 ' + pick.soon + '건', 'TOP 5 는 마감·지역·카테고리·경쟁률로 점수화', '신청 한마디는 그대로 복사해 쓰세요'],
        sections: [
          { heading: '지금 지원할 TOP 5', bullets: merged.map((p, i) => (i + 1) + '. [' + p.platform + '] ' + p.title + ' · ' + p.dday) },
          { heading: '왜 이 5건인가', bullets: merged.map((p) => p.title.slice(0, 30) + ' — ' + p.why) },
          { heading: '신청 한마디', bullets: merged.map((p) => '[' + p.title.slice(0, 24) + '] ' + p.applyLine) },
          { heading: '당첨 후 리뷰 초안', bullets: [(ai && ai.draft && s(ai.draft.text, 1800)) || 'Gemini 응답이 없어 초안을 만들지 않았습니다. 아래 원문 캠페인을 보고 작성하세요.'] },
        ],
        deliverable: {
          kind: '체험단 지원 패키지',
          title: merged.length ? merged[0].title : '체험단 TOP 5',
          text: merged.map((p, i) => (i + 1) + '. ' + p.title + '\n   · ' + p.platform + ' / 마감 ' + p.deadline + ' / ' + p.dday + '\n   · 신청: ' + p.applyLine + '\n   · ' + (p.url || '')).join('\n\n'),
        },
        actions: ['마감 임박 1건부터 지원란에 신청 한마디를 붙여 넣으세요.', '자부담·페이백 표시가 있는 캠페인은 신청 전 확인하세요.'],
        cautions: (ai && arr(ai.actions, 4)) || [],
      };
      const audit = numberAudit(JSON.stringify(report), JSON.stringify(pick));
      const art = {
        id: newId(), dept: dept.key, kind: report.deliverable.kind, title: report.title,
        headline: report.headline, text: report.deliverable.text, status: 'pending',
        at: new Date().toISOString(), request: task, model: out.ok ? out.model : null,
        report,
      };
      await soft(artifactSave(art), '산출물 저장', []);
      return send(res, 200, {
        ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff,
        request: task, report, audit, artifact: { id: art.id, title: art.title, status: art.status },
        model: out.ok ? out.model : null, aiOk: !!out.ok, aiReason: out.ok ? '' : (out.reason || ''),
        data: pick, sources: [{ label: '체험단 수집', asOf: pick.collectedAt }], factErrors: [],
        asOf: pick.collectedAt, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
      });
    }

    /* ── 게임: 스펙 티켓 ── */
    if (dept.key === 'game') {
      const g = await gather(dept.key, base, { full: true });
      const prompt = {
        system:
          '너는 게임·학습앱팀 개발 여우다. 초등 첫째(2017년생)와 6살 둘째가 쓰는 앱의 새 게임·수정 스펙을 쓴다. ' +
          '부모(대표)가 그대로 피클에게 넘겨 제작하게 할 수 있게 화면·규칙·데이터·검증을 구체적으로 적는다. 없는 앱 기능을 있는 것처럼 쓰지 않는다.' +
          (rules ? '\n[부서 고정 지침]\n' + rules : ''),
        user:
          '[배정 업무]\n' + task + '\n\n[현재 앱]\n' + JSON.stringify(g.data) +
          '\n\n결과: (1) 한 줄 기획 요약 (2) 화면 구성(요소·배치·버튼) (3) 규칙·데이터(점수·보상·저장 키) (4) 검증 항목(모바일 400px 포함) (5) 피클에게 줄 제작 지시문(복사용).',
        temperature: 0.4, maxTokens: 2000, schema: REPORT_SCHEMA,
      };
      const out = keyConfigured ? await geminiJson(prompt, 30000) : { ok: false, reason: 'missing_gemini_key' };
      const parsed = out.ok ? extractJson(out.text) : null;
      if (!parsed) {
        return fail(res, 200, out.reason || 'bad_json', 'Gemini 응답이 없어 스펙을 만들지 못했습니다. 잠시 뒤 다시 시도해 주세요.', { dept: dept.key, sources: g.sources });
      }
      const report = normReport(parsed, dept);
      const art = {
        id: newId(), dept: dept.key, kind: report.deliverable ? report.deliverable.kind : '스펙 티켓',
        title: report.title, headline: report.headline,
        text: (report.deliverable && report.deliverable.text) || '', status: 'pending',
        at: new Date().toISOString(), request: task, model: out.model, report,
      };
      await soft(artifactSave(art), '산출물 저장', []);
      return send(res, 200, {
        ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        report, audit: numberAudit(JSON.stringify(report), JSON.stringify(g.data)),
        next: nextSteps('economy', intentOf(task), task),
        artifact: { id: art.id, title: art.title, status: art.status }, model: out.model,
        sources: g.sources, factErrors: g.errors, asOf: g.asOf, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
      });
    }

    /* ── 리서치: 뉴스 RSS + Gemini 4단 ── */
    if (dept.key === 'research') {
      const news = await writeResearch(base, task);
      const academic = /논문|학술|연구|저널|페이퍼|paper|arxiv|초록|리뷰\s*논문/i.test(task);
      const oa = academic ? await openAccess(task) : { papers: [], errors: [] };
      if (oa.papers.length) news.items = news.items.concat(oa.papers.map((x) => ({ title: x.title + ' (' + x.source + ')', link: x.url, source: x.venue, pub: x.year })));
      const prompt = {
        system:
          '너는 리서치팀 리서처 여우다. 아래 [수집 기사]만 근거로 4단 정식 보고서를 쓴다. 기사에 없는 수치·전망을 만들지 않는다. ' +
          '확실한 사실과 해석을 구분하고, 출처 링크는 준 기사 URL만 쓴다.' + (rules ? '\n[부서 고정 지침]\n' + rules : ''),
        user:
          '[주제/지시] ' + task + '\n[기준 시각] ' + kstNow().label + ' KST\n[수집 기사·논문]\n' + JSON.stringify(news.items) +
          (oa.papers.length ? '\n[오픈액세스 논문 메타데이터 — 초록까지만]\n' + JSON.stringify(oa.papers) : '') +
          '\n\n소제목은 정확히 "1. 핵심 요약", "2. 수치·동향 비교", "3. 시사점·대응", "4. 출처 링크". ' +
          '2번은 기사에 수치가 있으면 표처럼 불릿으로 비교하고, 없으면 "자료 없음"이라고 쓴다. 4번은 기사 제목 + URL.\n' +
          '논문은 초록까지만 확인한 경우 본문 수치를 만들지 말고 "🔒 접근 제한 (공개 초록만 확인)"과 "✅ 확인 범위"를 cautions 에 적는다.',
        temperature: 0.3, maxTokens: 2600, schema: REPORT_SCHEMA,
      };
      const out = keyConfigured ? await geminiJson(prompt, 36000) : { ok: false, reason: 'missing_gemini_key' };
      const parsed = out.ok ? extractJson(out.text) : null;
      const report = parsed ? normReport(parsed, dept) : researchFallback(task, news);
      const art = {
        id: newId(), dept: dept.key, kind: '리서치 보고서', title: report.title, headline: report.headline,
        text: (report.deliverable && report.deliverable.text) || '', status: 'pending',
        at: new Date().toISOString(), request: task, model: out.ok ? out.model : null, report,
      };
      await soft(artifactSave(art), '산출물 저장', []);
      return send(res, 200, {
        ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        report, aiOk: !!parsed, aiReason: parsed ? '' : (out.reason || 'bad_json'),
        next: nextSteps('research', intentOf(task), task),
        audit: numberAudit(JSON.stringify(report), JSON.stringify(news.items)),
        artifact: { id: art.id, title: art.title, status: art.status },
        sources: [{ label: '구글뉴스 RSS', asOf: kstNow().label }, { label: '웹 검색(기사 ' + news.items.length + '건)', asOf: kstNow().label }].concat(oa.papers.length ? [{ label: '오픈액세스 논문 ' + oa.papers.length + '편', asOf: kstNow().label }] : []),
        access: { academic: academic, papers: oa.papers.length, limited: academic && oa.papers.some((x) => /초록만/.test(x.source)), note: academic ? (oa.papers.length ? '초록까지만 확인 — 본문 수치는 원문 확인 필요' : '오픈액세스 사본을 찾지 못했습니다') : '' },
        factErrors: news.errors.concat(oa.errors), asOf: kstNow().label, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
      });
    }

    /* ── 콘텐츠: 도서/이슈 3건 + 표지 + 원고 3편 ── */
    if (dept.key === 'content') {
      const g = await gather(dept.key, base, { full: true });
      const wantsBook = /책|도서|표지|알라딘|신간/.test(task);
      const wantsShop = /쇼핑|커넥트|상품|핫템|최저가|추천\s*템|구매/i.test(task);
      let books = [];
      let products = [];
      let shopQ = '';
      const picks = pickIndices(task);
      let ctxText = s(b.context, 3000);
      if (!ctxText && picks.length) {
        // "방금 조사한 1번, 3번으로 글 써줘" — 최근 다른 부서 산출물을 스스로 찾아 맥락으로 쓴다
        const arts0 = await soft(artifactList(), '산출물함', []);
        const last = (arts0 || []).find((x) => x && x.dept !== 'content' && (x.text || x.headline));
        if (last) ctxText = s((last.title || '') + '\n' + (last.headline || '') + '\n\n' + (last.text || ''), 4000);
      }
      if (ctxText && picks.length) ctxText = selectNumbered(ctxText, picks);
      const intent = intentOf(task);
      let researchStep = null;
      if (!ctxText && intent.primary === 'research_then_content') {
        // 1단계 조사 → 2단계 작성: RSS 실측을 먼저 모아 근거로 넘긴다
        const news0 = await writeResearch(base, task);
        researchStep = { items: news0.items.length, errors: news0.errors };
        ctxText = selectNumbered(news0.items.map((x, i) => (i + 1) + '. ' + x.title + ' — ' + x.source + ' ' + x.link).join('\n'), picks.length ? picks : [1, 2, 3]);
        if (picks.length) ctxText = selectNumbered(news0.items.map((x, i) => (i + 1) + '. ' + x.title + ' — ' + x.source + ' ' + x.link).join('\n'), picks);
      }
      if (wantsBook) {
        const q = s(task.replace(/책|도서|표지|알라딘|신간|블로그|원고|3건|세\s*권|추천/g, ' ').trim(), 40) || '이차전지';
        books = await soft(SHOP.searchAladin(q, 3), '알라딘 도서 검색', []) || [];
        if (!books.length) books = await soft(SHOP.searchOpenLibrary(q, 3), 'Open Library 검색', []) || [];
      }
      if (wantsShop) {
        const q0 = s(b.q, 40) || shopQueryOf(task);
        const tries = [];
        const daySeed = Number(kstNow().date.replace(/-/g, '')) || 0;
        const rot = ['가습기', '무선청소기', '보조배터리', '전기포트', '공기청정기'][daySeed % 5];
        [q0, rot].forEach(function (x) { if (x && tries.indexOf(x) < 0) tries.push(x); });
        let found = null;
        for (let i = 0; i < tries.length; i++) {
          found = await soft(SHOP.searchEnuri(tries[i], 3, true), '에누리 상품 검색', []);
          if (found && found.ok && arr(found.items, 3).length) { shopQ = tries[i]; break; }
        }
        products = arr(found && found.items, 3).map((x) => ({
          name: s(x.name, 120),
          price: num(x.price, 0),
          priceText: x.price ? Number(x.price).toLocaleString('ko-KR') + '원' : '',
          seller: s(x.seller, 40),
          image: s(x.image, 400),
          url: s(x.buyUrl || x.url, 400),
          mallCount: num(x.mallCount, 0),
          rating: x.rating == null ? null : num(x.rating, 0),
          reviewCount: x.reviewCount == null ? null : num(x.reviewCount, 0),
        })).filter((x) => x.name);
      }
      const prompt = {
        system:
          '너는 콘텐츠·스튜디오팀 작가 여우다. 대표님 블로그(폭스로그)·쇼츠에 바로 쓸 원고를 쓴다. ' +
          '문법: 결론 먼저 → 질문형 소제목("왜?") → 비교/수치 → 오늘 할 일. 화면은 실측 숫자, 나레이션은 의미·이유. ' +
          '자료에 없는 수치·책·링크를 만들지 않는다.' + (rules ? '\n[부서 고정 지침]\n' + rules : ''),
        user:
          '[배정 업무]\n' + task +
          (ctxText ? '\n[넘겨받은 다른 부서 산출물 — 이 내용만 근거로 쓴다' + (picks.length ? ' · 대표가 고른 번호: ' + picks.join(', ') + '번만' : '') + ']\n' + ctxText : '') +
          '\n[기준] ' + kstNow().label + ' KST\n' +
          '[실측 자료]\n' + JSON.stringify(Object.assign({}, g.data, { books, products, shopQuery: wantsShop ? (b.q || '') : '' })) + '\n' +
          '\n· 쇼츠를 원하면 45초 대본(0~3초 훅 / 본문 3장면 / 마무리)으로 쓴다.\n' +
          '· 블로그를 원하면 "[폭스기자]" 말머리 없이 제목·질문형 소제목·본문(각 편 900자 이상, posts[].body).\n' +
          '· 도서 3건을 원하면 각 책마다 표지 URL(자료의 image)·한 줄 추천 이유·블로그 도입부 3문장.\n' +
          '· 쇼핑 커넥트를 원하면 products 3개의 이름·가격·판매처 수를 그대로 쓰고, posts[0] 에 "[폭스기자]" 말머리의 비교 큐레이션 원고(1,000자 이상, 질문형 소제목, 어떤 집에 맞는지·가격 비교·구매 전 확인)를 쓴다. 자료에 없는 상품·가격을 만들지 않는다.',
        temperature: 0.45, maxTokens: 6500,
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
      const out = keyConfigured ? await geminiJson(prompt, 42000) : { ok: false, reason: 'missing_gemini_key' };
      const parsed = out.ok ? extractJson(out.text) : null;
      const report = parsed ? normReport(parsed, dept) : {
        title: '콘텐츠 — ' + s(task, 50), headline: 'Gemini 응답이 없어 원고를 쓰지 못했습니다.',
        summary: ['자료는 모았지만 원고 생성 실패'], sections: [{ heading: '오늘의 소재', bullets: (g.data.themes && g.data.themes.top ? g.data.themes.top.map((t) => t.name) : ['자료 없음']) }],
        deliverable: null, actions: ['잠시 뒤 다시 시도'], cautions: [out.reason || 'gemini_failed'],
      };
      const posts = arr(parsed && parsed.posts, 5).map((p, i) => {
        const bk = books[i] || {};
        return {
          title: s(p.title, 140) || s(bk.title, 100),
          cover: s(p.cover, 300) || s(bk.image, 300),
          dek: s(p.dek, 200),
          body: s(p.body, 4000),
        };
      }).filter((p) => p.title && p.body);
      if (products.length) {
        const pLines = products.map((x, i) => (i + 1) + '. ' + x.name + ' · ' + (x.priceText || '가격 미확인') + (x.mallCount ? ' · ' + x.mallCount + '곳' : '') + (x.url ? '\n   ' + x.url : ''));
        report.sections = (report.sections || []).concat([{ heading: '🛒 쇼핑 커넥트 실측 상품', bullets: pLines }]);
        report.cautions = (report.cautions || []).concat(['검색어: ' + (shopQ || q0 || '기본') + ' — 상품명을 넣으면 그 상품으로 다시 찾습니다.']);
        const head = '■ 쇼핑 커넥트 — 실측 인기 상품 ' + products.length + '개\n' + pLines.join('\n') + '\n\n';
        if (!report.deliverable || !report.deliverable.text) {
          report.deliverable = { kind: '쇼핑 커넥트 큐레이션', title: (posts[0] && posts[0].title) || '쇼핑 커넥트', text: head };
        } else {
          report.deliverable.text = head + report.deliverable.text;
        }
      }
      if (posts.length) {
        report.deliverable = {
          kind: '블로그 원고 ' + posts.length + '편',
          title: posts[0].title,
          text: (products.length ? '■ 쇼핑 커넥트 — 실측 인기 상품 ' + products.length + '개\n' + products.map((x, i) => (i + 1) + '. ' + x.name + ' · ' + (x.priceText || '가격 미확인') + (x.url ? ' · ' + x.url : '')).join('\n') + '\n\n' : '') +
            posts.map((p, i) => '━━━ ' + (i + 1) + '편. ' + p.title + ' ━━━\n' + (p.cover ? '표지: ' + p.cover + '\n' : '') + (p.dek ? p.dek + '\n\n' : '') + p.body).join('\n\n'),
        };
      }
      const art = {
        id: newId(), dept: dept.key, kind: report.deliverable ? report.deliverable.kind : '블로그 원고',
        title: report.title, headline: report.headline,
        text: (report.deliverable && report.deliverable.text) || '', status: 'pending',
        at: new Date().toISOString(), request: task, model: out.ok ? out.model : null, report, posts, products,
        studio: 'https://stock-dashboard-live-bice.vercel.app/content-v2.html',
        books: books.map((x) => ({ title: s(x.title, 100), author: s(x.author, 40), image: s(x.image, 300), price: s(x.price, 20), page: s(x.page, 200) })),
      };
      await soft(artifactSave(art), '산출물 저장', []);
      return send(res, 200, {
        ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        report, posts, books: art.books, products, studio: g.data.studio, aiOk: !!parsed,
        intent: intent.primary, picks: picks, researchStep: researchStep,
        next: nextSteps('content', intent, task),
        audit: numberAudit(JSON.stringify(report), JSON.stringify(Object.assign({}, g.data, { books }))),
        artifact: { id: art.id, title: art.title, status: art.status },
        sources: g.sources, factErrors: g.errors, asOf: g.asOf, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
      });
    }

    /* ── 경제 ── */
    if (dept.key === 'economy') {
      const g = await gather(dept.key, base, { full: true });
      const prompt = buildPrompt(dept, task, g.data, rules);
      const out = keyConfigured ? await geminiJson(prompt, 34000) : { ok: false, reason: 'missing_gemini_key' };
      const parsed = out.ok ? extractJson(out.text) : null;
      if (!parsed) {
        return fail(res, 200, out.reason || 'bad_json', 'Gemini 응답이 없어 보고서를 쓰지 못했습니다. 자료 카드는 그대로 보실 수 있습니다.', {
          dept: dept.key, card: deskOf(dept.key, g), data: g.data, sources: g.sources, factErrors: g.errors,
        });
      }
      const report = normReport(parsed, dept);
      const art = {
        id: newId(), dept: dept.key, kind: report.deliverable ? report.deliverable.kind : '시장 보고서',
        title: report.title, headline: report.headline, text: (report.deliverable && report.deliverable.text) || '',
        status: 'pending', at: new Date().toISOString(), request: task, model: out.model, report,
      };
      await soft(artifactSave(art), '산출물 저장', []);
      return send(res, 200, {
        ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        report, audit: numberAudit(JSON.stringify(report), JSON.stringify(g.data)),
        next: nextSteps('economy', intentOf(task), task),
        artifact: { id: art.id, title: art.title, status: art.status }, model: out.model,
        sources: g.sources, factErrors: g.errors, asOf: g.asOf, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
      });
    }

    /* ── 비서: 일정 조회·등록 + 브리핑 ── */
    if (dept.key === 'secretary') {
      const wantsAdd = /추가|등록|넣어|잡아|만들어|예약|일정\s*넣|할\s*일\s*(추가|등록)/.test(task);
      let added = null;
      if (wantsAdd) {
        if (b.confirmAction === true) {
          added = await secretaryAdd(task);
          if (added.ok && !added.dup && added.kind === 'event' && bridgeUrl) {
            added.google = await bridgeAddEvent(bridgeUrl, added.item, bridgeKey);
          }
        } else {
          added = await secretaryAdd(task, { dry: true });
          if (added && added.ok) added.needsConfirm = true;
        }
      }
      const g = await gather(dept.key, base, { full: true, bridgeUrl, bridgeKey });
      const facts = Object.assign({}, g.data, { insert: added ? Object.assign({}, added, added.dry ? { note: '아직 등록하지 않음 — 대표 확인 대기(dry)' } : {}) : null });
      const prompt = buildPrompt(dept, task, facts, rules);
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
      const art = {
        id: newId(), dept: dept.key, kind: '비서 브리핑', title: report.title, headline: report.headline,
        text: (report.deliverable && report.deliverable.text) || '', status: (added && added.ok && !added.dry) ? 'approved' : 'pending',
        at: new Date().toISOString(), request: task, model: out.ok ? out.model : null, report,
      };
      await soft(artifactSave(art), '산출물 저장', []);
      return send(res, 200, {
        ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        report, inserted: added, aiOk: !!parsed,
        audit: numberAudit(JSON.stringify(report), JSON.stringify(facts)),
        artifact: { id: art.id, title: art.title, status: art.status },
        schedule: g.data.schedule, saju: g.data.saju,
        sources: g.sources, factErrors: g.errors, asOf: g.asOf, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
      });
    }

    /* ── 시스템 ── */
    if (dept.key === 'system') {
      const g = await gather(dept.key, base, { full: true });
      const prompt = buildPrompt(dept, task, g.data, rules);
      const out = keyConfigured ? await geminiJson(prompt, 26000) : { ok: false, reason: 'missing_gemini_key' };
      const parsed = out.ok ? extractJson(out.text) : null;
      const report = parsed ? normReport(parsed, dept) : {
        title: '운영 점검 — ' + kstNow().label,
        headline: (g.errors.length ? '일부 소스 응답 없음(' + g.errors.length + ')' : '모든 소스 정상 응답'),
        summary: ['알람 상태 ' + (g.data.alerts ? g.data.alerts.date + (g.data.alerts.isToday ? ' (오늘)' : ' (오늘 아님)') : '자료 없음'), '결재 대기 ' + (g.data.pending || 0) + '건', '텔레그램 ' + (process.env.TELEGRAM_BOT_TOKEN ? '발송 가능' : '토큰 없음')],
        sections: [
          { heading: '자동화 상태', bullets: g.sources.map((x) => x.label + ' · ' + x.asOf) },
          { heading: '오늘 발송 기록', bullets: (g.data.telegram ? g.data.telegram.last.map((x) => x.slot + ' ' + x.mode + ' (' + x.generator + ')') : ['기록 없음']) },
          { heading: '결재·산출물함', bullets: ['대기 ' + (g.data.pending || 0) + '건'] },
          { heading: '손볼 것', bullets: g.errors.length ? g.errors : ['응답 없는 소스 없음'] },
        ],
        deliverable: { kind: '운영 점검표', title: '점검 결과', text: '정상: ' + g.sources.length + '개\n응답 없음: ' + g.errors.length + '개\n' + g.errors.join('\n') },
        actions: g.errors.length ? ['응답 없는 소스의 스케줄을 확인하세요.'] : ['없음'], cautions: [],
      };
      const art = {
        id: newId(), dept: dept.key, kind: '운영 점검표', title: report.title, headline: report.headline,
        text: (report.deliverable && report.deliverable.text) || '', status: 'pending',
        at: new Date().toISOString(), request: task, model: out.ok ? out.model : null, report,
      };
      await soft(artifactSave(art), '산출물 저장', []);
      return send(res, 200, {
        ok: true, action: 'company_write', dept: dept.key, deptName: dept.name, staff: dept.staff, request: task,
        report, artifact: { id: art.id, title: art.title, status: art.status },
        sources: g.sources, factErrors: g.errors, asOf: g.asOf, generatedAtKst: kstNow().label, elapsedMs: Date.now() - started,
      });
    }

    return fail(res, 400, 'unknown_dept', '처리할 수 없는 부서입니다.');
  } catch (e) {
    return fail(res, 200, 'server_error', '서버 처리 중 오류가 났습니다: ' + String((e && e.message) || e).slice(0, 200), {
      stack: process.env.FOX_DEBUG === '1' ? String(e && e.stack).slice(0, 1200) : undefined,
    });
  }
}

module.exports = { handle, handleCompanyTask: handle, DEPTS, DEPT_KEYS, sajuToday, reviewPick, secretaryAdd, sendTelegram };
