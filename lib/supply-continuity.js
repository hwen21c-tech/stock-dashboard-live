'use strict';

/**
 * 🔗 수급 연속성(5일 추세) — 종가베팅 💰 수급주도주 카드용
 * ---------------------------------------------------------------------------
 *  "오늘 단발성 수급인지, 최근 며칠 연속 들어오는 지속 수급인지"를 카드에서 바로
 *  판별할 수 있게 **일별 확정 수급(외인·기관)** 을 붙인다.
 *
 *  소스: 네이버 증권 모바일  https://m.stock.naver.com/api/stock/{code}/trend
 *        (bizdate · foreignerPureBuyQuant · organPureBuyQuant · closePrice)
 *        → 금액 환산 = 순매수 주수 × 그날 종가 ÷ 1억 (stock-trend API 와 같은 기준)
 *
 *  · 당일 값은 거래소 확정치가 아니라 KIS 가집계(억원)를 그대로 '오늘' 칸에 쓴다.
 *    (장전·마감후 폴백처럼 카드 수급 자체가 확정치인 경우에는 오늘 칸을 따로 만들지 않는다 —
 *     같은 날을 두 번 세면 연속 일수가 부풀려진다.)
 *  · 네이버 조회 실패·타임아웃이면 continuity 를 만들지 않는다(화면은 기존 카드만 그린다).
 *    추정치로 채우지 않는 것이 원칙이다.
 *  · 일별 확정치는 하루 한 번만 바뀌므로 종목별 10분 캐시한다(30초 폴링 보호).
 *
 *  ⚠️ 단기과열(overheat) — 같은 일별 종가로 최근 3~5거래일 누적 상승률·연속 상승 일수를
 *     계산해 themeTrack·supplyTrack **양쪽** 카드에 위험 뱃지로 붙인다(2026-11-30 사용자 지시).
 *     · high : 누적 +40%↑ 또는 4일 연속 상승 & 3일 누적 +25%↑ → '🔥 단기과열' / 추격 주의
 *     · warn : 누적 +25~39% → '⚠️ 단기상승' / 눌림 확인 권장
 *     · 그 미만은 뱃지를 만들지 않는다(깔끔하게 — 화면에 '안정' 표기를 남발하지 않는다).
 */

const { NAVER_HEADERS, fetchJson, parseNum } = require('./http');

const TREND_URL = (code) => `https://m.stock.naver.com/api/stock/${code}/trend?pageSize=10&page=1`;
const TIMEOUT_MS = 4500;
const CACHE_TTL_MS = 10 * 60 * 1000;
const FAIL_TTL_MS = 2 * 60 * 1000;
const MAX_CODES = 6;
const SPAN = 5; /* 최근 5거래일(오늘 포함) */
const OH_HIGH_PCT = 40; /* 단기과열(high) 누적 상승률 기준 */
const OH_WARN_PCT = 25; /* 단기상승(warn) 누적 상승률 기준 */

/** code → { at, ttl, ok, rows } */
const trendCache = new Map();

const WEEKDAY_KO = { Sun: '일', Mon: '월', Tue: '화', Wed: '수', Thu: '목', Fri: '금', Sat: '토' };
const round1 = (x) => Math.round(x * 10) / 10;

function isoOfBizdate(bizdate) {
  const m = String(bizdate || '').match(/^(\d{4})(\d{2})(\d{2})$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function labelOfIso(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return { short: null, label: null, wd: null };
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const wd = WEEKDAY_KO[['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]] || '';
  return { short: `${Number(m[2])}/${Number(m[3])}`, label: `${Number(m[2])}/${Number(m[3])}(${wd})`, wd };
}

/** 오늘(KST) 날짜 — 'YYYY-MM-DD' */
function todayKstIso(now) {
  const d = now || new Date();
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(d);
    const o = {};
    parts.forEach((p) => { o[p.type] = p.value; });
    return `${o.year}-${o.month}-${o.day}`;
  } catch (e) {
    return d.toISOString().slice(0, 10);
  }
}

function toEok(qtyVal, close) {
  const q = parseNum(qtyVal);
  const c = parseNum(close);
  if (q === null || c === null || !(c > 0)) return null;
  return round1((q * c) / 1e8);
}

/** 네이버 일별 투자자별 추세(최신 먼저) — 종목별 10분 캐시 */
async function fetchDailyTrend(code, nowMs) {
  const key = String(code);
  const hit = trendCache.get(key);
  const t = typeof nowMs === 'number' ? nowMs : Date.now();
  if (hit && t - hit.at < hit.ttl) return hit;

  try {
    const data = await fetchJson(TREND_URL(key), { headers: NAVER_HEADERS, timeout: TIMEOUT_MS });
    if (!Array.isArray(data) || !data.length) throw new Error('trend empty');
    const rows = data
      .filter((r) => r && r.bizdate)
      .map((r) => {
        const iso = isoOfBizdate(r.bizdate);
        return {
          iso,
          ...labelOfIso(iso),
          close: parseNum(r.closePrice),
          f: toEok(r.foreignerPureBuyQuant, r.closePrice),
          o: toEok(r.organPureBuyQuant, r.closePrice),
          raw: { f: r.foreignerPureBuyQuant, o: r.organPureBuyQuant },
        };
      })
      .filter((r) => r.iso)
      .sort((a, b) => (a.iso < b.iso ? 1 : a.iso > b.iso ? -1 : 0));
    const rec = { at: t, ttl: CACHE_TTL_MS, ok: true, rows };
    trendCache.set(key, rec);
    return rec;
  } catch (e) {
    const rec = { at: t, ttl: FAIL_TTL_MS, ok: false, rows: [], error: String((e && e.message) || e) };
    trendCache.set(key, rec);
    return rec;
  }
}

/* ------------------------------- 판정 로직 ------------------------------- */

const dirOf = (v) => (typeof v !== 'number' ? 'unknown' : v > 0 ? 'up' : v < 0 ? 'down' : 'flat');
const sumOf = (f, o) => {
  const has = typeof f === 'number' || typeof o === 'number';
  if (!has) return null;
  return round1((typeof f === 'number' ? f : 0) + (typeof o === 'number' ? o : 0));
};

/* ------------------------------ 단기과열 ------------------------------ */

/**
 * 최근 3~5거래일 누적 상승률 + 연속 상승 일수 → 과열 뱃지.
 * @param {number} price    현재가(카드 값)
 * @param {Array}  pastRows 네이버 일별 확정 행(최신 먼저, close 포함)
 * @param {string} todayIso 오늘(KST) — 오늘 확정 행이 섞여 들어오면 시리즈에서 뺀다
 */
function computeOverheat(price, pastRows, todayIso) {
  const p = typeof price === 'number' && price > 0 ? price : null;
  if (p === null) return null;
  const closes = (pastRows || [])
    .filter((r) => r && r.iso && r.iso < todayIso && typeof r.close === 'number' && r.close > 0)
    .map((r) => r.close);
  if (closes.length < 3) return null;

  const retFor = (n) => (closes.length >= n ? (p / closes[n - 1] - 1) * 100 : null);
  const r3 = retFor(3);
  const r4 = retFor(4);
  const r5 = retFor(5);
  const cand = [
    { days: 3, pct: r3 },
    { days: 4, pct: r4 },
    { days: 5, pct: r5 },
  ].filter((x) => typeof x.pct === 'number');
  if (!cand.length) return null;
  const top = cand.reduce((a, b) => (b.pct > a.pct ? b : a));

  /* 연속 상승 일수 — 오늘 현재가부터 거슬러 종가가 계속 높아진 날 수 */
  let upDays = 0;
  let prev = p;
  for (const c of closes) {
    if (prev > c) upDays += 1;
    else break;
    prev = c;
  }

  const cumPct = round1(top.pct);
  const cumDays = top.days;
  let level = null;
  let trigger = null;
  if (cumPct >= OH_HIGH_PCT) {
    level = 'high';
    trigger = 'cum';
  } else if (upDays >= 4 && typeof r3 === 'number' && r3 >= OH_WARN_PCT) {
    level = 'high';
    trigger = 'streak';
  } else if (cumPct >= OH_WARN_PCT) {
    level = 'warn';
    trigger = 'cum';
  }
  if (!level) return null;

  /* 뱃지 문구도 실제로 기준을 넘긴 근거를 적는다 — 25%인데 '+39%'로 적으면 기준 밖 숫자가 보인다 */
  const pctTxt = (v) => (v > 0 ? '+' : '') + Math.round(v) + '%';
  let badge;
  if (level === 'high' && trigger === 'streak') {
    badge = '🔥 단기과열 (' + upDays + '일 연속 상승 · 3일 ' + pctTxt(r3) + ')';
  } else {
    badge =
      (level === 'high' ? '🔥 단기과열 ' : '⚠️ 단기상승 ') + '(' + cumDays + '일 ' + pctTxt(cumPct) + ')';
  }
  return {
    level,
    trigger,
    badge,
    note: level === 'high' ? '단기 급등 피로감 · 추격 주의' : '눌림 확인 권장',
    cumPct,
    cumDays,
    upDays,
    r3Pct: typeof r3 === 'number' ? round1(r3) : null,
    r5Pct: typeof r5 === 'number' ? round1(r5) : null,
    basis: '현재가 ÷ ' + cumDays + '거래일 전 종가',
  };
}

function signedEok(v) {
  if (typeof v !== 'number' || !isFinite(v)) return '—';
  const a = Math.abs(v);
  const body = a >= 10000
    ? (Math.round(a / 1000) / 10).toLocaleString('ko-KR') + '조'
    : Math.round(a).toLocaleString('ko-KR') + '억';
  return (v > 0 ? '+' : v < 0 ? '-' : '') + body;
}

/**
 * 일별 봉(최신 먼저) → 연속성 판정.
 * @param {Array<{iso,short,label,wd,f,o,today,partial}>} bars
 * @returns {{ok, streakDays, foreignStreakDays, organStreakDays, badge, badgeCls, guide, recent5d, totals}}
 */
function analyze(bars, opts) {
  const list = (bars || []).slice(0, SPAN);
  if (!list.length) return { ok: false, reason: 'no_days' };
  /* 기준일이 진짜 '오늘'인지(장중 가집계) 아니면 확정 기준일인지 — 뱃지 문구에 그대로 쓴다 */
  const anchorToday = opts && opts.anchorToday === false ? false : true;
  const anchorLabel = (opts && opts.anchorLabel) || '기준일';

  list.forEach((b) => { b.sum = sumOf(b.f, b.o); });

  const today = list[0];
  const prev = list[1] || null;

  /* 연속 일수 — 최신(오늘)부터 거슬러 합산 순매수 > 0 이 이어진 날 수 */
  let streakDays = 0;
  for (const b of list) {
    if (typeof b.sum === 'number' && b.sum > 0) streakDays += 1;
    else break;
  }
  let fStreak = 0;
  for (const b of list) {
    if (typeof b.f === 'number' && b.f > 0) fStreak += 1;
    else break;
  }
  let oStreak = 0;
  for (const b of list) {
    if (typeof b.o === 'number' && b.o > 0) oStreak += 1;
    else break;
  }

  const fBuyDays = list.filter((b) => typeof b.f === 'number' && b.f > 0).length;
  const oBuyDays = list.filter((b) => typeof b.o === 'number' && b.o > 0).length;
  const totalSum = round1(list.reduce((s, b) => (typeof b.sum === 'number' ? s + b.sum : s), 0));
  const prevSum = prev && typeof prev.sum === 'number' ? prev.sum : null;

  /* 뱃지 — 오늘 단발성인지 지속인지 한눈에 */
  let badge;
  let badgeCls;
  if (streakDays >= 3) {
    badge = '🔥 ' + streakDays + '일 연속';
    badgeCls = 'hot';
  } else if (streakDays === 2) {
    badge = '🟢 2일 연속';
    badgeCls = 'ok';
  } else if (streakDays === 1) {
    badge = prevSum !== null && prevSum < 0
      ? '🔄 ' + (anchorToday ? '오늘' : anchorLabel) + ' 신규 유입'
      : '⚡ ' + (anchorToday ? '오늘' : anchorLabel) + ' 첫 유입';
    badgeCls = 'warm';
  } else if (prevSum !== null && prevSum > 0) {
    badge = '🔄 수급 전환';
    badgeCls = 'st-dn';
  } else {
    badge = '⚪ 연속 없음';
    badgeCls = 'mute';
  }

  /* 1줄 가이드 — 숫자는 실측(최근 일별 확정 + 오늘 가집계)만 적는다 */
  const n = list.length;
  const head = '최근 ' + n + '일 외인 ' + fBuyDays + '일·기관 ' + oBuyDays + '일 매수 · 합산 ' + signedEok(totalSum);
  let tail;
  if (streakDays >= 3) tail = '지속 유입';
  else if (streakDays === 2) tail = '이틀째 유입';
  else if (streakDays === 1 && prevSum !== null && prevSum < 0)
    tail = '어제 순매도 → ' + (anchorToday ? '오늘' : anchorLabel + '') + ' 첫 유입(단발성 주의)';
  else if (streakDays === 1) tail = (anchorToday ? '오늘만' : anchorLabel + '만') + ' 확인(비교일 없음)';
  else if (prevSum !== null && prevSum > 0) tail = '어제까지 매수 → 오늘 순매도';
  else tail = '연속 유입 없음';

  const guideTxt =
    head + ' · ' + tail + (list[0] && list[0].partial ? ' (오늘 일부 미확인)' : '');

  const recent5d = list.map((b) => ({
    date: b.short,
    iso: b.iso,
    wd: b.wd,
    f: dirOf(b.f),
    o: dirOf(b.o),
    sumEok: typeof b.sum === 'number' ? b.sum : null,
    today: Boolean(b.today),
  }));

  return {
    ok: true,
    streakDays,
    foreignStreakDays: fStreak,
    organStreakDays: oStreak,
    foreignBuyDays: fBuyDays,
    organBuyDays: oBuyDays,
    totalEok: totalSum,
    todayEok: typeof today.sum === 'number' ? today.sum : null,
    prevEok: prevSum,
    badge,
    badgeCls,
    guide: guideTxt,
    recent5d,
    days: n,
  };
}

/**
 * 수급 트랙 행들에 continuity 를 붙인다.
 * @param {Array} rows        closingPicks.supplyTrack (code·foreignEok·organEok 포함)
 * @param {object} opts       {confirmed:boolean, now?:Date, maxCodes?:number}
 * @returns {Promise<{ok:boolean, map:Map<string,object>, meta:object}>}
 */
async function enrichSupplyTrack(rows, opts) {
  const o = opts || {};
  /* 🔋 2026-12-07 — 무료 Worker subrequest 한도(호출당 50)에 맞춰 이번 조회 수를 제한할 수 있다.
     maxCodes 를 넘겨 주면 그 수만큼만(우선순위 앞쪽) 받는다 — 나머지는 다음 폴링에서 채운다. */
  const cap = Number.isFinite(o.maxCodes) ? Math.max(0, Math.min(MAX_CODES, o.maxCodes)) : MAX_CODES;
  const list = (Array.isArray(rows) ? rows : []).filter((r) => r && /^(?:\d{6}|\d{4}[A-Z]\d)$/.test(String(r.code))).slice(0, cap);
  const meta = {
    ok: false,
    basis: o.confirmed ? '확정 기준일' : '오늘 KIS 가집계 + 확정 4일',
    span: SPAN,
    fetched: 0,
    failed: 0,
    basisDate: null,
    cacheTtlSec: CACHE_TTL_MS / 1000,
    errors: [],
    source: 'naver-trend(daily) + KIS 가집계(today)',
  };
  if (!list.length) return { ok: false, map: new Map(), meta: { ...meta, reason: 'no_rows' } };

  const today = todayKstIso(o.now);
  /* 카드 수급이 확정치 폴백이면 카드의 기준일(basisDate)을 '오늘 칸'으로 쓴다 —
   *  장중 확정 스냅샷이 전일(11/26)인데 네이버 최신일(11/27)을 오늘처럼 세면 카드와 5일 띠가 어긋난다. */
  const basisIso = /^\d{4}-\d{2}-\d{2}$/.test(String(o.basisIso || '')) ? String(o.basisIso) : today;
  const anchor = o.confirmed ? basisIso : today;
  const settled = await Promise.allSettled(list.map((r) => fetchDailyTrend(r.code)));

  const map = new Map();
  settled.forEach((s, i) => {
    const row = list[i];
    if (s.status !== 'fulfilled' || !s.value || !s.value.ok) {
      meta.failed += 1;
      const why = s.status === 'fulfilled' && s.value ? s.value.error : String((s.reason && s.reason.message) || s.reason);
      if (why) meta.errors.push(row.code + ': ' + why);
      return;
    }
    meta.fetched += 1;
    const past = s.value.rows.filter((r) => r.iso && r.iso < anchor);

    const bars = [];
    /* 오늘(또는 카드 확정 기준일) 칸 — 카드에 적힌 외인·기관 금액을 그대로 쓴다 */
    if (typeof row.foreignEok === 'number' || typeof row.organEok === 'number') {
      bars.push({
        iso: anchor,
        ...labelOfIso(anchor),
        f: typeof row.foreignEok === 'number' ? row.foreignEok : null,
        o: typeof row.organEok === 'number' ? row.organEok : null,
        today: true,
        partial: typeof row.foreignEok !== 'number' || typeof row.organEok !== 'number',
      });
    }
    past.forEach((r) => bars.push({ ...r, today: false, partial: false }));

    if (bars.length > SPAN) bars.length = SPAN;
    if (!bars.length) { meta.failed += 1; meta.errors.push(row.code + ': 확정 일별 수급 없음'); return; }

    const a = analyze(bars, {
      anchorToday: !o.confirmed,
      anchorLabel: (labelOfIso(anchor).short || '기준일'),
    });
    if (!a.ok) return;
    if (!meta.basisDate) meta.basisDate = o.confirmed ? anchor : (past[0] && past[0].iso) || null;
    map.set(String(row.code), {
      ...a,
      /* 화면이 '오늘 칸이 가집계인지 확정인지'를 카드에서 구분해 적을 수 있게 남긴다 */
      todayBasis: bars[0] && bars[0].today ? 'KIS 가집계' : '확정',
      todayPartial: Boolean(bars[0] && bars[0].today && bars[0].partial),
      confirmedFallback: Boolean(o.confirmed),
      overheat: computeOverheat(row.price, s.value.rows, today),
    });
    const oh = map.get(String(row.code)).overheat;
    if (oh) {
      if (oh.level === 'high') meta.overheatHigh = (meta.overheatHigh || 0) + 1;
      else meta.overheatWarn = (meta.overheatWarn || 0) + 1;
    }
  });

  meta.ok = map.size > 0;
  if (!meta.ok) meta.reason = 'upstream_failed';
  /* 화면이 '오늘 칸이 무엇인지'를 오해하지 않도록 문장으로도 남긴다 */
  meta.basis = o.confirmed
    ? (meta.basisDate ? '확정 ' + meta.basisDate.slice(5).replace('-', '/') + ' 기준 — 5거래일 확정 수급' : '확정 기준일 — 5거래일 확정 수급')
    : '오늘 KIS 가집계 + 직전 확정 4거래일';
  return { ok: meta.ok, map, meta };
}
/**
 * 테마주도주 카드용 — 같은 일별 종가로 단기과열만 계산한다(수급 연속성은 수급 트랙 전용).
 * @param {Array} rows closingPicks.themeTrack
 * @param {object} [opts] {maxCodes?:number} — 🔋 subrequest 예산(호출당 50)에 맞춘 조회 상한
 * @returns {Promise<{ok:boolean, map:Map<string,object>, meta:object}>}
 */
async function enrichThemeOverheat(rows, opts) {
  const o = opts || {};
  const cap = Number.isFinite(o.maxCodes) ? Math.max(0, Math.min(MAX_CODES, o.maxCodes)) : MAX_CODES;
  const list = (Array.isArray(rows) ? rows : []).filter((r) => r && /^(?:\d{6}|\d{4}[A-Z]\d)$/.test(String(r.code))).slice(0, cap);
  const meta = { ok: false, fetched: 0, failed: 0, high: 0, warn: 0, basisDate: null, errors: [] };
  if (!list.length) return { ok: false, map: new Map(), meta: { ...meta, reason: 'no_rows' } };
  const today = todayKstIso();
  const settled = await Promise.allSettled(list.map((r) => fetchDailyTrend(r.code)));
  const map = new Map();
  settled.forEach((s, i) => {
    const row = list[i];
    if (s.status !== 'fulfilled' || !s.value || !s.value.ok) {
      meta.failed += 1;
      const why = s.status === 'fulfilled' && s.value ? s.value.error : String((s.reason && s.reason.message) || s.reason);
      if (why) meta.errors.push(row.code + ': ' + why);
      return;
    }
    meta.fetched += 1;
    const oh = computeOverheat(row.price, s.value.rows, today);
    if (!meta.basisDate && s.value.rows[0] && s.value.rows[0].iso) meta.basisDate = s.value.rows[0].iso;
    if (oh) {
      map.set(String(row.code), oh);
      if (oh.level === 'high') meta.high += 1;
      else meta.warn += 1;
    }
  });
  meta.ok = meta.fetched > 0;
  if (!meta.ok) meta.reason = 'upstream_failed';
  return { ok: meta.ok, map, meta };
}

module.exports = {
  enrichSupplyTrack,
  enrichThemeOverheat,
  analyze,
  computeOverheat,
  fetchDailyTrend,
  todayKstIso,
  signedEok,
  _cache: trendCache,
  _const: { SPAN, MAX_CODES, CACHE_TTL_MS, TIMEOUT_MS, OH_HIGH_PCT, OH_WARN_PCT },
};
