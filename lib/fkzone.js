'use strict';

/**
 * 📐 F존 · K존 파동 계산 — 2026-11-26 신설
 *
 *  원전: 사용자 보유 자료 「3강 F존, 38스윙」 (1~8쪽)
 *   · F존 = 당일 강하게 오른 종목이 고점에서 눌릴 때 받아내는 구간.
 *       B1 = 당일 고가(H0) 대비 -8% · B2 = -10% · B3 = -12%
 *   · F존 진입(1분봉 저가 ≤ B1) 뒤 찍은 '실제 최저점(L)' 대비 +4% 반등이 나오면
 *     반등 파동 인정 → 그 뒤 새 최고점(H1) 대비 -8/-10/-12% = K존.
 *   · 손절 기준 2가지
 *       ① F존 진입 후 저점 이탈  → B3(=-12%) 아래로 밀리면 존 자체가 깨진다.
 *       ② 반등(또는 K존) 뒤 저점(L) 이탈 → 반등 파동 무효.
 *
 *  계산은 1분봉만 쓴다. 봉은 시간 오름차순이어야 한다.
 *  같은 파일에서 네이버 1분봉 조회(fetchMinuteBars)까지 맡는다 — 화면과 서버가
 *  같은 함수로 계산하도록 계산기와 데이터 소스를 한 곳에 둔다.
 *  값을 '만들지' 않는다 — 봉이 없거나 고가가 0이면 null 을 돌려주고 화면은 계산표만 보여준다.
 */

const FK = {
  b1: 0.92,   // -8%
  b2: 0.90,   // -10%
  b3: 0.88,   // -12%
  rebound: 1.04, // 저점 대비 +4%
};

function n(v) {
  return typeof v === 'number' && isFinite(v) ? v : null;
}

/** 봉 배열 정규화 — {t, open, high, low, close, vol} (네이버 분봉 응답도 그대로 받는다) */
function normBars(raw) {
  const out = [];
  (Array.isArray(raw) ? raw : []).forEach((b) => {
    if (!b) return;
    const high = n(b.high !== undefined ? b.high : b.h);
    const low = n(b.low !== undefined ? b.low : b.l);
    const close = n(b.close !== undefined ? b.close : b.c);
    const open = n(b.open !== undefined ? b.open : b.o);
    if (high === null || low === null || close === null) return;
    out.push({
      t: String(b.t || b.date || b.localDateTime || ''),
      open: open === null ? close : open,
      high,
      low,
      close,
      vol: n(b.vol !== undefined ? b.vol : b.v) || 0,
    });
  });
  out.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  return out;
}

function r(v) {
  return typeof v === 'number' && isFinite(v) ? Math.round(v * 100) / 100 : null;
}

/**
 * @param {Array} rawBars 당일(또는 거래일) 1분봉 — 시간 오름차순
 * @param {Object} [opts] { hhmm: (t)=>'HH:MM' }
 * @returns {null|Object}
 */
function computeFkZone(rawBars, opts) {
  const o = opts || {};
  const bars = normBars(rawBars);
  if (!bars.length) return null;

  const hhmm = typeof o.hhmm === 'function' ? o.hhmm : (t) => {
    const s = String(t);
    return s.length >= 4 ? s.slice(-4, -2) + ':' + s.slice(-2) : s;
  };

  /* 당일 고가(H0) — 봉 고가의 최댓값. 09:00 첫 봉은 장전 체결을 포함한다. */
  let h0 = -Infinity;
  let h0At = null;
  let h0Idx = -1;
  let dayLow = Infinity;
  let dayLowAt = null;
  for (let i = 0; i < bars.length; i += 1) {
    const b = bars[i];
    if (b.high > h0) { h0 = b.high; h0At = b.t; h0Idx = i; }
    if (b.low < dayLow) { dayLow = b.low; dayLowAt = b.t; }
  }
  if (!(h0 > 0)) return null;

  const b1 = h0 * FK.b1;
  const b2 = h0 * FK.b2;
  const b3 = h0 * FK.b3;

  /* F존 진입 — 당일 고가를 찍은 봉부터 본다.
     (고가가 09:37 에 서기 전의 저가로 '존 진입'을 잡으면, 오르기 전 바닥을 눌림으로
      착각한다. 존의 기준은 '그 고가'이므로 파동 시계도 그 봉에서 시작한다.) */
  let enterIdx = -1;
  for (let i = Math.max(0, h0Idx); i < bars.length; i += 1) {
    if (bars[i].low <= b1) { enterIdx = i; break; }
  }

  const out = {
    h0: r(h0),
    h0At: h0At ? hhmm(h0At) : null,
    b1: r(b1),
    b2: r(b2),
    b3: r(b3),
    dayLow: r(dayLow),
    dayLowAt: dayLowAt ? hhmm(dayLowAt) : null,
    last: r(bars[bars.length - 1].close),
    lastAt: hhmm(bars[bars.length - 1].t),
    bars: bars.length,
    touched: enterIdx >= 0,
    enterAt: enterIdx >= 0 ? hhmm(bars[enterIdx].t) : null,
    low: null,          // F존 진입 후 실제 최저점(L)
    lowAt: null,
    reboundPrice: null, // L × 1.04
    rebound: null,      // { at, price, from }
    k: null,            // { h1, h1At, b1, b2, b3, enteredAt }
    phase: 'wait',
    stateLabel: 'B1 대기',
    stopLine: null,
    stopLabel: null,
    stopHit: null,
  };

  if (enterIdx < 0) {
    out.phase = 'wait';
    out.stateLabel = 'B1 대기';
    out.reboundPrice = r(b1 * FK.rebound);
    out.stopLine = r(b3);
    out.stopLabel = 'B3(-12%) 존 이탈';
    return out;
  }

  /* F존 진입 후 — 최저점 L 갱신 → L×1.04 이상 고가가 나오면 반등 인정 */
  let low = bars[enterIdx].low;
  let lowAt = bars[enterIdx].t;
  let reboundIdx = -1;
  for (let i = enterIdx; i < bars.length; i += 1) {
    const b = bars[i];
    if (b.low < low) { low = b.low; lowAt = b.t; }
    if (b.high >= low * FK.rebound) { reboundIdx = i; break; }
  }

  out.low = r(low);
  out.lowAt = hhmm(lowAt);
  out.reboundPrice = r(low * FK.rebound);

  if (reboundIdx < 0) {
    out.phase = 'f';
    out.stateLabel = low < b3 ? '존 이탈(B3 하회)' : 'F존 진입';
    out.stopLine = r(b3);
    out.stopLabel = 'B3(-12%) 존 이탈';
    out.stopHit = low < b3 ? { kind: 'zone', at: out.dayLowAt } : null;
    return out;
  }

  const reboundBar = bars[reboundIdx];
  out.rebound = {
    at: hhmm(reboundBar.t),
    price: r(low * FK.rebound),
    from: r(low),
    barHigh: r(reboundBar.high),
  };

  /* 반등 이후 새 고점(H1) → K존
   *  주의: K존 B1(새 고점 -8%)은 산수상 반등 기준 저점(L)보다 항상 아래다(1.04×0.92=0.957L).
   *        그래서 'L 이탈 = 반등 무효'로 먼저 끊으면 K존을 영영 못 잡는다.
   *        여기서는 끊지 않고 끝까지 훑어 ① K존 진입(B1 터치) ② K존 이탈(B3 아래) ③ L 이탈을 각각 기록한다. */
  let h1 = -Infinity;
  let h1At = null;
  let kEnterIdx = -1;
  let kBreakAt = null;
  let brokeLow = null;
  for (let i = reboundIdx; i < bars.length; i += 1) {
    const b = bars[i];
    if (b.high > h1) { h1 = b.high; h1At = b.t; }
    if (b.low < low && !brokeLow) brokeLow = b.t;
    if (h1 > low) {
      if (kEnterIdx < 0 && b.low <= h1 * FK.b1) kEnterIdx = i;
      if (kEnterIdx >= 0 && !kBreakAt && b.low < h1 * FK.b3) kBreakAt = b.t;
    }
  }

  out.k = {
    h1: r(h1),
    h1At: h1At ? hhmm(h1At) : null,
    b1: r(h1 * FK.b1),
    b2: r(h1 * FK.b2),
    b3: r(h1 * FK.b3),
    entered: kEnterIdx >= 0,
    enteredAt: kEnterIdx >= 0 ? hhmm(bars[kEnterIdx].t) : null,
    broken: Boolean(kBreakAt),
    brokenAt: kBreakAt ? hhmm(kBreakAt) : null,
    lowBroken: Boolean(brokeLow),
    lowBrokenAt: brokeLow ? hhmm(brokeLow) : null,
  };

  out.stopLine = r(low);           // 반등 이후 손절선 = 반등 기준 저점(L)
  out.stopLabel = '저점 이탈(L) · ' + (out.low ? out.low.toLocaleString('ko-KR') + '원' : '—');

  if (out.k.broken) {
    out.phase = 'kstop';
    out.stateLabel = 'K존 이탈';
    out.stopLine = r(out.k.b3);
    out.stopLabel = 'K존 B3 이탈 · ' + (out.k.b3 ? out.k.b3.toLocaleString('ko-KR') + '원' : '—');
    out.stopHit = { kind: 'kzone', at: out.k.brokenAt };
    return out;
  }
  if (out.k.entered) {
    out.phase = 'k';
    out.stateLabel = 'K존 진입';
    return out;
  }
  if (brokeLow) {
    out.phase = 'stop';
    out.stateLabel = '손절 이탈(저점)';
    out.stopHit = { kind: 'low', at: out.k.lowBrokenAt };
    return out;
  }
  out.phase = 'rebound';
  out.stateLabel = '+4% 반등';
  return out;
}

/* ------------------------------------------------------------------
 * 분봉 조회 — 네이버 증권 1분봉 (한 번의 요청으로 당일 전장을 통째로 준다)
 *  · 한투(KIS) 분봉은 30봉씩 끊어 주고 호출 제한이 있어 차트용으로 쓰지 않는다.
 *  · 20초 메모리 캐시 — 모달을 여닫아도 같은 분봉을 다시 받지 않는다.
 * ------------------------------------------------------------------ */
const http = require('./http');
const MIN_URL = 'https://api.stock.naver.com/chart/domestic/item/';
const MIN_TTL_MS = 20 * 1000;
const minCache = new Map();

function num2(v) {
  const x = Number(v);
  return isFinite(x) ? x : null;
}

/** 당일 09:00~15:30 1분봉 — { ok, date, bars:[{t,o,h,l,c,v}], at } */
async function fetchMinuteBars(code, opts) {
  const o = opts || {};
  const key = String(code || '').trim();
  if (!/^(?:\d{6}|\d{4}[A-Z]\d)$/.test(key)) return { ok: false, reason: 'bad_code', bars: [] };
  const hit = minCache.get(key);
  if (!o.fresh && hit && Date.now() - hit.at < MIN_TTL_MS) return Object.assign({ cached: true }, hit.value);

  const d = await http.fetchJson(MIN_URL + encodeURIComponent(key) + '/minute', {
    headers: http.NAVER_HEADERS,
    timeout: 5000,
  });
  const arr = Array.isArray(d) ? d : [];
  const bars = [];
  let date = null;
  arr.forEach((b) => {
    if (!b) return;
    const dt = String(b.localDateTime || '');
    if (dt.length < 12) return;
    const hhmm = dt.slice(8, 12);
    if (hhmm < '0900' || hhmm > '1530') return;          // 정규장만 (시간외 제외)
    const high = num2(b.highPrice);
    const low = num2(b.lowPrice);
    const close = num2(b.currentPrice);
    const open = num2(b.openPrice);
    if (high === null || low === null || close === null) return;
    if (date === null) date = dt.slice(0, 8);
    bars.push({ t: hhmm, o: open === null ? close : open, h: high, l: low, c: close, v: num2(b.accumulatedTradingVolume) || 0 });
  });

  const value = { ok: bars.length > 0, date, bars, count: bars.length, at: new Date().toISOString() };
  if (bars.length) {
    minCache.set(key, { at: Date.now(), value });
    if (minCache.size > 60) {
      const oldest = minCache.keys().next();
      if (!oldest.done) minCache.delete(oldest.value);
    }
  }
  return value;
}

/* ------------------------------------------------------------------
 * 전일 1분봉 — KIS FHKST03010230(과거 분봉)으로 직전 거래일 하루치(09:00~15:30)
 *  · 네이버 1분봉(api.stock.naver.com)은 **오늘**만 준다.
 *  · 네이버 fchart 분봉은 종가·거래량만 있고 시·고·저가 null 이라 캔들이 되지 않는다.
 *    → 전일 시·고·저·종은 KIS 과거 분봉을 쓴다(lib/hamburger 의 fetchMinuteWindow, 120봉씩 거슬러).
 *  · 전일 봉은 하루 동안 변하지 않는다 → 6시간 메모리 캐시(실패는 5분).
 *  · 실패해도 예외를 던지지 않는다 — 호출부는 당일 봉만 내려 준다(안전 폴백).
 * ------------------------------------------------------------------ */
const prevMinCache = new Map();
const PREV_OK_TTL_MS = 6 * 3600 * 1000;
const PREV_FAIL_TTL_MS = 5 * 60 * 1000;
const PREV_MIN_MAX = 40;

function kstYmdNow() {
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  return `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
}

/**
 * 직전 거래일 1분봉 — { ok, date:'YYYYMMDD', label:'MM/DD', bars:[{t,o,h,l,c,v}], count, pages }
 * @param {string} code 6자리(또는 6자리+영문 1자)
 * @param {string} [todayYmd] 오늘 YYYYMMDD (당일 봉의 날짜를 그대로 넘긴다)
 */
async function fetchPrevMinuteBars(code, todayYmd, opts) {
  const o = opts || {};
  const c = String(code || '').trim();
  if (!/^(?:\d{6}|\d{4}[A-Z]\d)$/.test(c)) return { ok: false, code: c, bars: [], reason: 'bad_code' };
  const today = /^\d{8}$/.test(String(todayYmd || '')) ? String(todayYmd) : kstYmdNow();
  const key = c + ':' + today;
  const hit = prevMinCache.get(key);
  if (!o.fresh && hit && Date.now() - hit.at < (hit.value.ok ? PREV_OK_TTL_MS : PREV_FAIL_TTL_MS)) {
    return Object.assign({ cached: true }, hit.value);
  }

  let out = { ok: false, code: c, bars: [], reason: 'prev_unavailable' };
  try {
    const hb = require('./hamburger');
    /* ① 직전 거래일 날짜 — 네이버 일봉에서 '오늘보다 앞선 마지막 날'을 고른다(휴장일 자동 반영) */
    let ymd = null;
    try {
      const daily = await hb.fetchNaverDaily(c, 30);
      if (daily && daily.ok && Array.isArray(daily.bars) && daily.bars.length) {
        const before = daily.bars.map((b) => String(b.d || '')).filter((d) => /^\d{8}$/.test(d) && d < today).sort();
        if (before.length) ymd = before[before.length - 1];
      }
    } catch (eDaily) { /* 일봉이 없으면 평일 계산으로 내려간다 */ }
    if (!ymd) ymd = hb.prevWeekdayYmd(today);

    /* ② 그날 09:00~15:30 1분봉 — 120봉씩 거슬러 올라간다(390봉 ≈ 4페이지) */
    for (let attempt = 0; attempt < 2 && ymd; attempt += 1) {
      // eslint-disable-next-line no-await-in-loop
      const win = await hb.fetchMinuteWindow(c, ymd, { from: '0900', to: '1530', maxPages: 6 });
      const bars = ((win && win.bars) || [])
        .filter((b) => b && /^\d{4}$/.test(String(b.t)) && b.t >= '0900' && b.t <= '1530')
        .map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }));
      if (bars.length) {
        out = {
          ok: true, code: c, date: ymd, label: ymd.slice(4, 6) + '/' + ymd.slice(6, 8),
          bars, count: bars.length,
          pages: (win && win.pages) || 0, complete: Boolean(win && win.complete),
          first: bars[0].t, last: bars[bars.length - 1].t,
          source: 'kis-FHKST03010230', at: new Date().toISOString(),
        };
        break;
      }
      ymd = hb.prevWeekdayYmd(ymd);   // 휴장·데이터 없음 → 하루 더 거슬러(최대 2회)
    }
  } catch (e) {
    out = { ok: false, code: c, bars: [], reason: String((e && e.message) || e) };
  }

  if (prevMinCache.size >= PREV_MIN_MAX) {
    const oldest = prevMinCache.keys().next();
    if (!oldest.done) prevMinCache.delete(oldest.value);
  }
  prevMinCache.set(key, { at: Date.now(), value: out });
  return out;
}

module.exports = { computeFkZone, normBars, fetchMinuteBars, fetchPrevMinuteBars, FK };
