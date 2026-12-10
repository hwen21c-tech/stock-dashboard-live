'use strict';
/* ============================================================================
 * 🔥 시세 초입(D+0) · 🤝 짝짓기 2등주 — 2026-12-10 신설 (사용자 지시)
 * ----------------------------------------------------------------------------
 *  관제탑 1번(메인) 탭의 `⚡ 장중매매 후보(F존·K존)` 박스 바로 위에 놓는 박스의 값을
 *  서버에서 실시간으로 만든다. 화면은 계산하지 않는다(값을 지어내지 않는다).
 *
 *  ① 🔥 시세 초입(D+0)
 *     · 거래대금 300억↑ (만쥬 호가·유동성 필터 + 사용자 확정 300억 기준)
 *     · 투자경고·투자위험·단기과열·관리종목·거래정지 제외 (종목마스터 스냅샷 + 네이버 랭킹 플래그)
 *     · 당일 양봉 +4% ~ +22% (상한가 잠김·이미 끝난 자리 제외, 고가 대비 윗꼬리 5% 초과 제외)
 *     · 시세 초입 판별 = 일봉 실측으로
 *         ㉠ 직전 10거래일 안에 하루 +15%↑ 급등 이력이 없고
 *         ㉡ 20일 고점의 -3% 안(고점 막 돌파 포함)에 있는 자리
 *       → '눌림·횡보에서 처음 분출' 또는 '최근 고점을 막 돌파'만 남긴다.
 *       (일봉은 종목당 1회 조회 · 10분 캐시 · 상위 대금 후보 최대 8종목만)
 *     · 재료 = 오늘 실시간 주도 테마명(+순위) 1줄, 없으면 오늘 속보에서 종목명·코드로 잡힌 기사 제목
 *
 *  ② 🤝 짝짓기 2등주
 *     · 오늘 실시간 주도 테마(상위 10테마 전체 구성종목) 안에서
 *     · 1등 대장주가 +18%↑ 또는 상한가로 시세를 주도할 때
 *     · 같은 테마 2·3등 후발주 중 거래대금 300억↑ · 당일 +3%~+16% 양봉을 묶는다.
 *     · 1등이 +18% 아래로 밀리면 그 테마는 빼고, 윗꼬리가 크게 밀렸으면 주의 문구를 붙인다.
 *
 *  원칙
 *   · 확인된 응답값만 쓴다. 일봉·시세를 못 받은 종목은 카드로 만들지 않고 사유만 센다.
 *   · 거래대금·현재가·등락률은 최종 후보를 네이버 polling 통합 시세로 한 번 더 실측해 덮는다
 *     (KRX 랭킹은 정규장 단독이라 NXT 체결분이 빠진다 · 2026-12-07 전 탭 실시간 원칙).
 * ========================================================================== */

const ET_RULES = {
  /* ① 시세 초입 하한·상한 — 사용자 확정 기준(300억)은 그대로 두고, 여기서 임의 완화하지 않는다 */
  minValueEok: 300,        // 거래대금 300억↑
  minPrice: 1000,          // 동전주 제외 (F존·햄버거와 같은 하한)
  minPct: 4,               // 당일 양봉 +4%↑
  maxPct: 22,              // +22% 초과는 상한가 잠김 직전/이미 끝난 자리로 본다
  limitUpPct: 29.5,        // 상한가(반올림 오차 감안)
  maxUpperWickPct: 5,      // 고가 대비 윗꼬리 5% 초과 제외 (주도주 3대 기준과 같은 값)
  surgePct: 15,            // 급등 이력 판정 +15%↑
  surgeDays: 10,           // 직전 10거래일
  /* 단기과열·단기상승 — 종가배팅·테마맵·모달과 같은 기준(12/1 통일 · lib/supply-continuity).
     · 3~5거래일 누적 +40%↑ 또는 4일 연속 & 3일 누적 +25%↑ = 🔥 단기과열
     · 3~5거래일 누적 +25%↑ = ⚠️ 단기상승
     두 경우 모두 '시세 초입'이 아니므로 후보에서 뺐다(오늘 현재가 포함해 계산). */
  heatHighPct: 40,
  heatWarnPct: 25,
  nearHighPct: 3,          // 20일 고점 -3% 안 = '고점 막 돌파/근접'
  hiWindow: 20,            // 20일 고점 창
  maxEntries: 6,           // 화면에 실을 시세 초입 최대
  maxShortlist: 12,        // 일봉 조회 전 후보 상한
  maxBars: 8,              // 일봉 조회 예산(종목 수)
  /* ② 짝짓기 */
  pairLeaderPct: 18,       // 1등 대장 +18%↑ (또는 상한가)
  pairMinPct: 3,           // 2·3등 후발주 +3%↑
  pairMaxPct: 16,          // +16% 초과는 이미 따라 붙은 자리
  pairMinValueEok: 300,    // 후발주 대금 300억↑ (얇은 호가 패스)
  pairLeaderGapPct: 2,     // 대장과 최소 2%p 차이 = '후발주'
  pairMaxWickPct: 8,       // 후발주 윗꼬리 8% 초과 제외
  pairLeaderCautionWick: 6, // 대장 윗꼬리 6%↑ → 주의 배지
  pairMaxThemes: 4,
  pairMaxFollowers: 2,
  pairMaxCodes: 24,        // 통합 시세 재실측에 넣을 종목 상한
  maxPairings: 6,
  headLine: '300억↑ · 첫 분출/테마 대장 연동',
};

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}
function round2(v) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
}
function okName(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/* 시장경보 코드 — 네이버 랭킹 응답의 marketAlertType (실측: 00 없음 · 01 투자주의 · 02 투자경고) */
const ALERT_LABEL = { '01': '투자주의', '02': '투자경고', '03': '투자위험', '04': '과열우려' };

/** 랭킹·통합시세 1건 → 공통 모양 (open/high 없는 행은 양봉·윗꼬리 판정 불가로 남긴다) */
function normalizeRow(r) {
  if (!r || !r.code) return null;
  const price = num(r.price);
  const pct = num(r.changePct);
  if (price === null || pct === null || price <= 0) return null;
  const open = num(r.open);
  const high = num(r.high);
  const value = num(r.value);
  return {
    code: String(r.code),
    name: okName(r.name),
    market: r.market || null,
    price,
    open,
    high,
    low: num(r.low),
    pct,
    valueEok: value === null ? null : Math.round((value / 1e8) * 10) / 10,
    valueText: r.valueDispText || r.valueText || null,
    valueBasis: r.valueBasis || null,
    upperLimit: Boolean(r.upperLimit),
    halted: Boolean(r.halted),
    manageStatusGb: r.manageStatusGb === null || r.manageStatusGb === undefined ? null : String(r.manageStatusGb),
    marketAlertType: r.marketAlertType === null || r.marketAlertType === undefined ? null : String(r.marketAlertType),
    upperWickPct: open !== null && high !== null && price ? round2(((high - price) / price) * 100) : null,
    bodyPct: open ? round2(((price / open) - 1) * 100) : null,
    isYang: open !== null ? price > open : null,
    src: 'rank',
  };
}

/** 제외 사유 — 투자경고·투자위험·단기과열·관리종목·거래정지·상한가 잠김 */
function exclusionsOf(row, warn) {
  const out = [];
  if (row.halted) out.push('거래정지');
  if (row.upperLimit || (row.pct !== null && row.pct >= ET_RULES.limitUpPct)) out.push('상한가 잠김');
  const alert = row.marketAlertType;
  if (alert && alert !== '00' && alert !== '01') out.push('시장경보 ' + (ALERT_LABEL[alert] || alert));
  const mg = row.manageStatusGb;
  if (mg && mg !== '0') out.push(mg === '1' ? '관리종목·환기' : '관리·과열 지정');
  if (warn) {
    if (warn.warn === '02') out.push('투자경고(종목마스터)');
    else if (warn.warn === '03') out.push('투자위험(종목마스터)');
    if (warn.managed) out.push('관리종목(종목마스터)');
    if (warn.halt) out.push('거래정지(종목마스터)');
  }
  return out;
}

/** 1차 스크리닝 — 대금·주가·등락률·양봉·윗꼬리·경보. 탈락은 사유별로 센다. */
function screenCandidates(rows, opts) {
  const o = opts || {};
  const warnOf = typeof o.warnOf === 'function' ? o.warnOf : () => null;
  const dropped = { noQuote: 0, value: 0, price: 0, pct: 0, bearish: 0, wick: 0, warn: 0 };
  const seen = new Set();
  const passed = [];
  (rows || []).forEach((raw) => {
    const row = normalizeRow(raw);
    if (!row) { dropped.noQuote += 1; return; }
    if (seen.has(row.code)) return;
    seen.add(row.code);
    const warn = warnOf(row.code);
    const bad = exclusionsOf(row, warn);
    if (bad.length) {
      dropped.warn += 1;
      row.excludedBy = bad;
      return;
    }
    if (row.valueEok === null || row.valueEok < ET_RULES.minValueEok) { dropped.value += 1; return; }
    if (row.price < ET_RULES.minPrice) { dropped.price += 1; return; }
    if (row.pct < ET_RULES.minPct || row.pct > ET_RULES.maxPct) { dropped.pct += 1; return; }
    if (row.isYang === false) { dropped.bearish += 1; return; }
    if (row.upperWickPct !== null && row.upperWickPct > ET_RULES.maxUpperWickPct) { dropped.wick += 1; return; }
    row.alert = warn && warn.warn === '01' ? '투자주의' : null;
    row.notice = Boolean(warn && warn.notice);
    passed.push(row);
  });
  passed.sort((a, b) => (b.valueEok || 0) - (a.valueEok || 0));
  return { passed, dropped };
}

/** 일봉 → 급등 이력·누적 상승(단기과열/단기상승)·20일 고점 (오늘 봉은 진행 중이므로 뺀다) */
function dailyStats(bars, todayYmd, price) {
  const hist = (bars || [])
    .filter((b) => b && /^\d{8}$/.test(String(b.d)) && num(b.c) !== null && b.c > 0)
    .filter((b) => !todayYmd || String(b.d) < todayYmd)
    .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  if (hist.length < 12) return { ok: false, reason: '일봉 부족(' + hist.length + '일)' };
  const win = hist.slice(-(ET_RULES.surgeDays + 1));
  let maxSurge = null;
  let surgeDate = null;
  for (let i = 1; i < win.length; i += 1) {
    const prev = num(win[i - 1].c);
    if (!prev) continue;
    const p = ((num(win[i].c) / prev) - 1) * 100;
    if (maxSurge === null || p > maxSurge) { maxSurge = p; surgeDate = String(win[i].d); }
  }
  const hiWin = hist.slice(-ET_RULES.hiWindow);
  const top = hiWin.reduce((a, b) => (num(b.h) !== null && num(b.h) > num(a.h) ? b : a), hiWin[0]);

  /* 단기과열·단기상승 — 현재가 대비 3·4·5거래일 전 종가(종가배팅과 같은 식) */
  const closes = hist.slice(-6).map((b) => num(b.c));
  const cur = num(price);
  const retFor = (n) => (cur !== null && closes.length >= n ? ((cur / closes[closes.length - n]) - 1) * 100 : null);
  const r3 = retFor(3);
  const r4 = retFor(4);
  const r5 = retFor(5);
  const cand = [{ days: 3, pct: r3 }, { days: 4, pct: r4 }, { days: 5, pct: r5 }]
    .filter((x) => x.pct !== null && Number.isFinite(x.pct));
  const cumTop = cand.length ? cand.reduce((a, b) => (b.pct > a.pct ? b : a)) : null;
  let upDays = 0;
  if (cur !== null) {
    let prev = cur;
    for (let i = closes.length - 1; i >= 0; i -= 1) {
      if (prev > closes[i]) { upDays += 1; prev = closes[i]; } else break;
    }
  }
  const cumPct = cumTop ? round2(cumTop.pct) : null;
  let heat = null;
  if (cumPct !== null && cumPct >= ET_RULES.heatHighPct) heat = 'high';
  else if (upDays >= 4 && r3 !== null && r3 >= ET_RULES.heatWarnPct) heat = 'high';
  else if (cumPct !== null && cumPct >= ET_RULES.heatWarnPct) heat = 'warn';
  return {
    ok: true,
    histDays: hist.length,
    maxSurgePct: round2(maxSurge),
    surgeDate,
    hi20: num(top.h),
    hi20Date: String(top.d),
    lastClose: num(hist[hist.length - 1].c),
    cumPct,
    cumDays: cumTop ? cumTop.days : null,
    upDays,
    heat,
    heatLabel: heat === 'high' ? '🔥 단기과열' : heat === 'warn' ? '⚠️ 단기상승' : null,
  };
}

/** 시세 초입 판정 — 급등·과열 이력 없음 + 20일 고점 -3% 안 */
function judgeEarly(row, stats) {
  if (!stats || !stats.ok) return { pass: false, reason: 'bars', message: (stats && stats.reason) || '일봉 미확인' };
  const fromHi = stats.hi20 ? round2(((row.price / stats.hi20) - 1) * 100) : null;
  const base = {
    fromHi20Pct: fromHi, hi20: stats.hi20, hi20Date: stats.hi20Date,
    maxSurgePct: stats.maxSurgePct, surgeDate: stats.surgeDate,
    cumPct: stats.cumPct, cumDays: stats.cumDays, upDays: stats.upDays,
  };
  if (stats.heat) {
    return Object.assign({
      pass: false, reason: 'heat', heat: stats.heat,
      message: stats.heatLabel + ' (3~5일 누적 ' + stats.cumPct + '% · ' + stats.upDays + '일 연속)',
    }, base);
  }
  if (stats.maxSurgePct !== null && stats.maxSurgePct >= ET_RULES.surgePct) {
    return Object.assign({ pass: false, reason: 'surge', message: '직전 ' + ET_RULES.surgeDays + '거래일 안에 ' + stats.maxSurgePct + '% 급등 이력' }, base);
  }
  if (fromHi === null) return Object.assign({ pass: false, reason: 'bars', message: '20일 고점 미확인' }, base);
  if (fromHi < -ET_RULES.nearHighPct) {
    return Object.assign({ pass: false, reason: 'far', message: '20일 고점 대비 ' + fromHi + '% (눌림 아님)' }, base);
  }
  return Object.assign({ pass: true, state: fromHi >= 0 ? 'break' : 'near' }, base);
}

/** 짝짓기 1차안 — 오늘 실시간 주도 테마 구성종목에서 대장 +18%↑ / 2·3등 후발주 후보 */
function pairPlans(memberRows) {
  const byTheme = new Map();
  (memberRows || []).forEach((r) => {
    if (!r || !r.code || !r.themeName) return;
    const pct = num(r.changePct);
    if (pct === null) return;
    const arr = byTheme.get(r.themeName) || [];
    arr.push({
      code: String(r.code),
      name: okName(r.name),
      pct,
      value: num(r.value),
      price: num(r.price),
      themeName: r.themeName,
      themeRank: num(r.themeRank),
    });
    byTheme.set(r.themeName, arr);
  });
  const plans = [];
  const usedLeaders = new Set();
  byTheme.forEach((list, themeName) => {
    const ranked = list.slice().sort((a, b) => (b.pct - a.pct) || ((b.value || 0) - (a.value || 0)));
    const leader = ranked[0];
    if (!leader) return;
    const leaderLimit = leader.pct >= ET_RULES.limitUpPct;
    if (!(leader.pct >= ET_RULES.pairLeaderPct || leaderLimit)) return;
    /* 1등 대장주가 앞 테마에서 이미 뽑혔으면 유사 테마로 보고 건너뛴다(F존·햄버거와 같은 원칙) */
    if (usedLeaders.has(leader.code)) return;
    const followers = ranked
      .slice(1)
      .filter((x) => x.code !== leader.code)
      .filter((x) => x.pct >= ET_RULES.pairMinPct && x.pct <= ET_RULES.pairMaxPct)
      .filter((x) => leader.pct - x.pct >= ET_RULES.pairLeaderGapPct)
      .filter((x) => (x.value || 0) >= ET_RULES.pairMinValueEok * 1e8)
      .slice(0, ET_RULES.pairMaxFollowers)
      .map((x, i) => Object.assign({}, x, { followRank: i + 2 }));
    if (!followers.length) return;
    usedLeaders.add(leader.code);
    const themeValueEok = Math.round(list.reduce((s, x) => s + (x.value || 0), 0) / 1e8);
    plans.push({
      themeName,
      themeRank: leader.themeRank,
      themeValueEok,
      leader: { code: leader.code, name: leader.name, pct: round2(leader.pct), valueEok: leader.value ? Math.round(leader.value / 1e8) : null },
      followers,
    });
  });
  plans.sort((a, b) => b.leader.pct - a.leader.pct);
  return plans.slice(0, ET_RULES.pairMaxThemes);
}

/** 통합 시세로 덮은 뒤 후발주 재판정 — 양봉·대금·등락률·윗꼬리 다시 본다 */
function judgeFollower(quote, plan, follower) {
  const base = normalizeRow(Object.assign({}, follower, quote ? {
    price: quote.price, open: quote.open, high: quote.high, low: quote.low, changePct: quote.changePct,
    value: quote.value, valueText: quote.valueText, valueBasis: quote.valueBasis, upperLimit: quote.upperLimit,
  } : {}));
  if (!base) return { pass: false, reason: 'noQuote' };
  const out = { pass: true, row: base };
  if (base.pct < ET_RULES.pairMinPct || base.pct > ET_RULES.pairMaxPct) return { pass: false, reason: 'pct', row: base };
  if (base.valueEok === null || base.valueEok < ET_RULES.pairMinValueEok) return { pass: false, reason: 'value', row: base };
  if (base.isYang === false) return { pass: false, reason: 'bearish', row: base };
  if (base.upperWickPct !== null && base.upperWickPct > ET_RULES.pairMaxWickPct) return { pass: false, reason: 'wick', row: base };
  if (plan && base.pct > plan.leader.pct - ET_RULES.pairLeaderGapPct) return { pass: false, reason: 'gap', row: base };
  return out;
}

/** 응답의 규칙 블록 — 화면이 숫자를 만들지 않고 여기 값을 그대로 쓴다 */
function publicRules() {
  return {
    minValueEok: ET_RULES.minValueEok,
    minPrice: ET_RULES.minPrice,
    minPct: ET_RULES.minPct,
    maxPct: ET_RULES.maxPct,
    maxUpperWickPct: ET_RULES.maxUpperWickPct,
    limitUpPct: ET_RULES.limitUpPct,
    surgePct: ET_RULES.surgePct,
    surgeDays: ET_RULES.surgeDays,
    heatHighPct: ET_RULES.heatHighPct,
    heatWarnPct: ET_RULES.heatWarnPct,
    nearHighPct: ET_RULES.nearHighPct,
    hiWindow: ET_RULES.hiWindow,
    pairLeaderPct: ET_RULES.pairLeaderPct,
    pairMinPct: ET_RULES.pairMinPct,
    pairMaxPct: ET_RULES.pairMaxPct,
    pairMinValueEok: ET_RULES.pairMinValueEok,
    headLine: ET_RULES.headLine,
    earlyRule:
      '당일 양봉 +' + ET_RULES.minPct + '~' + ET_RULES.maxPct + '% · 대금 ' + ET_RULES.minValueEok + '억↑ · 주가 ' +
      ET_RULES.minPrice.toLocaleString('ko-KR') + '원↑ · 윗꼬리 ' + ET_RULES.maxUpperWickPct + '%↓ · 상한가 잠김·투자경고·투자위험·단기과열·관리종목 제외',
    freshRule:
      '직전 ' + ET_RULES.surgeDays + '거래일 안에 하루 +' + ET_RULES.surgePct + '%↑ 급등 이력 없음 · 20일 고점 -' +
      ET_RULES.nearHighPct + '% 안(고점 막 돌파 포함) · 🔥단기과열(3~5일 +' + ET_RULES.heatHighPct + '%↑ 또는 4일 연속 & 3일 +' +
      ET_RULES.heatWarnPct + '%↑)·⚠️단기상승(3~5일 +' + ET_RULES.heatWarnPct + '%↑)은 제외(종가배팅·테마맵과 같은 기준)',
    pairRule:
      '테마 1등 +' + ET_RULES.pairLeaderPct + '%↑ 또는 상한가 · 같은 테마 ' + ET_RULES.pairMinPct + '~' + ET_RULES.pairMaxPct +
      '% 양봉 · 대금 ' + ET_RULES.pairMinValueEok + '억↑ · 대장과 ' + ET_RULES.pairLeaderGapPct + '%p 이상 차이',
  };
}

/**
 * 시세 초입 + 짝짓기 실시간 산출
 * @param {object} ctx
 * @param {Date}   [ctx.now]
 * @param {{phase?:string,label?:string}} [ctx.session]
 * @param {Array}  ctx.rows              등락률·거래대금 상위 랭킹 행(KRX)
 * @param {Array}  ctx.memberRows        오늘 실시간 주도 테마 구성종목(themeName 포함)
 * @param {Array}  [ctx.news]            오늘 속보(제목·beneficiaryStocks)
 * @param {Function} [ctx.barsOf]        async (code) => 일봉 배열
 * @param {Function} [ctx.probe]         async (codes) => { code: quote } 통합 시세
 * @param {Function} [ctx.warnOf]        (code) => { warn, managed, halt, notice }
 * @param {Function} [ctx.budgetLeft]    (n) => 남은 subrequest 예산
 * @param {string} [ctx.todayYmd]
 */
async function buildEarlyTrend(ctx) {
  const c = ctx || {};
  const started = Date.now();
  const out = {
    ok: true,
    generatedAtKst: c.generatedAtKst || null,
    generatedAtLabel: c.generatedAtLabel || null,
    phase: (c.session && c.session.phase) || null,
    phaseLabel: (c.session && c.session.label) || null,
    rules: publicRules(),
    earlyEntries: [],
    pairings: [],
    counts: {
      scanned: 0, shortlisted: 0, earlyShown: 0, pairThemes: 0, pairShown: 0,
      dropped: { noQuote: 0, value: 0, price: 0, pct: 0, bearish: 0, wick: 0, warn: 0 },
      freshDropped: { bars: 0, heat: 0, surge: 0, far: 0 },
    },
    note: '',
    errors: [],
    elapsedMs: 0,
    sourceLabel: '/api/tabs-live earlyTrend (KRX 랭킹 + 테마 구성종목 + 네이버 일봉·통합시세)',
  };
  const todayYmd = c.todayYmd || null;
  const phase = out.phase;
  const weekend = phase === '주말휴장';
  const preOpen = phase === '장전';

  const rows = Array.isArray(c.rows) ? c.rows : [];
  const memberRows = Array.isArray(c.memberRows) ? c.memberRows : [];
  out.counts.scanned = rows.length;

  /* 테마명·순위 — 오늘 실시간 주도 테마 구성종목에서 종목코드 → 가장 강한(순위 작은) 테마 */
  const themeByCode = new Map();
  memberRows.forEach((r) => {
    if (!r || !r.code || !r.themeName) return;
    const cur = themeByCode.get(String(r.code));
    const rank = num(r.themeRank) || 99;
    if (!cur || rank < cur.rank) {
      themeByCode.set(String(r.code), { name: r.themeName, rank, pct: num(r.changePct) });
    }
  });
  /* 오늘 속보에서 종목코드로 잡힌 기사 — 재료 1줄 보조(없으면 생략) */
  const newsByCode = new Map();
  (Array.isArray(c.news) ? c.news : []).forEach((n) => {
    if (!n || !n.title) return;
    (n.beneficiaryStocks || []).forEach((s) => {
      if (!s || !s.code) return;
      const key = String(s.code);
      if (!newsByCode.has(key)) newsByCode.set(key, { title: n.title, press: n.press || null, time: n.time || null, level: n.impactLevel || null });
    });
  });

  if (weekend || preOpen || !rows.length) {
    out.ok = Boolean(rows.length) || weekend || preOpen;
    out.note = weekend
      ? '주말 휴장입니다 — 다음 거래일 09:00 정규장부터 실시간으로 감시합니다(직전 값으로 카드를 채우지 않습니다).'
      : preOpen
        ? '장전입니다 — 09:00 정규장이 열리면 그때부터 실시간 시세로 감시합니다(어제 값으로 카드를 채우지 않습니다).'
        : '등락률·거래대금 랭킹을 받지 못했습니다 — 값을 지어내지 않습니다.';
    out.elapsedMs = Date.now() - started;
    return out;
  }

  /* ① 시세 초입 — 1차 스크리닝 */
  const screened = screenCandidates(rows, { warnOf: c.warnOf });
  Object.assign(out.counts.dropped, screened.dropped);
  const shortlist = screened.passed.slice(0, ET_RULES.maxShortlist);
  out.counts.shortlisted = shortlist.length;

  /* 일봉으로 시세 초입 판별 — 상위 대금 후보만, 예산이 없으면 다음 호출로 미룬다 */
  const barsOf = typeof c.barsOf === 'function' ? c.barsOf : null;
  const budgetLeft = typeof c.budgetLeft === 'function' ? c.budgetLeft : () => Infinity;
  const earlyPool = [];
  let barsTried = 0;
  for (let i = 0; i < shortlist.length && earlyPool.length < ET_RULES.maxEntries; i += 1) {
    if (barsTried >= ET_RULES.maxBars) break;
    const row = shortlist[i];
    if (!barsOf || budgetLeft(4) <= 0) {
      out.counts.freshDropped.bars += 1;
      continue;
    }
    barsTried += 1;
    let bars = null;
    try { bars = await barsOf(row.code); } catch (e) { bars = null; }
    const stats = dailyStats(bars, todayYmd, row.price);
    const verdict = judgeEarly(row, stats);
    if (!verdict.pass) {
      const key = ['heat', 'surge', 'far'].indexOf(verdict.reason) >= 0 ? verdict.reason : 'bars';
      out.counts.freshDropped[key] += 1;
      continue;
    }
    earlyPool.push(Object.assign({}, row, {
      hi20: verdict.hi20,
      hi20Date: verdict.hi20Date,
      fromHi20Pct: verdict.fromHi20Pct,
      maxSurgePct: verdict.maxSurgePct,
      cumPct: verdict.cumPct,
      cumDays: verdict.cumDays,
      upDays: verdict.upDays,
      state: verdict.state,
    }));
  }

  /* ② 짝짓기 1차안 */
  const plans = memberRows.length ? pairPlans(memberRows) : [];
  out.counts.pairThemes = plans.length;

  /* ③ 최종 후보를 통합 시세로 한 번 더 실측 (초입 + 짝짓기 한 배치) */
  const probeCodes = [];
  const pushCode = (code) => {
    const c2 = String(code || '');
    if (!c2 || probeCodes.indexOf(c2) >= 0) return;
    if (probeCodes.length >= ET_RULES.pairMaxCodes) return;
    probeCodes.push(c2);
  };
  earlyPool.forEach((r) => pushCode(r.code));
  plans.forEach((p) => { pushCode(p.leader.code); p.followers.forEach((f) => pushCode(f.code)); });
  let quotes = null;
  if (probeCodes.length && typeof c.probe === 'function') {
    try { quotes = await c.probe(probeCodes); } catch (e) { quotes = null; out.errors.push('통합 시세: ' + String((e && e.message) || e)); }
  }
  const quoteOf = (code) => (quotes && quotes[String(code)]) || null;

  /* ④ 시세 초입 최종 — 통합 시세(현재가·등락률·대금·시고저)로 다시 판정 */
  earlyPool.forEach((row) => {
    const q = quoteOf(row.code);
    const merged = normalizeRow(Object.assign({}, row, q ? {
      price: q.price, open: q.open, high: q.high, low: q.low, changePct: q.changePct,
      value: q.value, valueText: q.valueText, valueBasis: q.valueBasis, upperLimit: q.upperLimit,
    } : {}));
    if (!merged) return;
    /* 일봉 판정값(20일 고점·급등 이력)은 통합 시세로 덮어도 그대로 살린다 */
    merged.hi20 = row.hi20;
    merged.hi20Date = row.hi20Date;
    merged.fromHi20Pct = row.fromHi20Pct;
    merged.maxSurgePct = row.maxSurgePct;
    merged.cumPct = row.cumPct;
    merged.cumDays = row.cumDays;
    merged.upDays = row.upDays;
    merged.state = row.state;
    /* 실시간으로 조건을 벗어나면(급락·윗꼬리 확대) 카드에서 뺀다 */
    if (merged.pct < ET_RULES.minPct || merged.pct > ET_RULES.maxPct) return;
    if (merged.valueEok === null || merged.valueEok < ET_RULES.minValueEok) return;
    if (merged.isYang === false) return;
    if (merged.upperWickPct !== null && merged.upperWickPct > ET_RULES.maxUpperWickPct) return;
    const theme = themeByCode.get(merged.code) || null;
    const news = newsByCode.get(merged.code) || null;
    const pieces = [];
    if (theme) pieces.push("주도 테마 '" + theme.name + "'" + (theme.rank && theme.rank < 99 ? ' ' + theme.rank + '위' : ''));
    if (merged.state === 'break') pieces.push('20일 고점(' + Math.round(merged.hi20).toLocaleString('ko-KR') + '원) 돌파');
    else pieces.push('20일 고점 -' + Math.abs(merged.fromHi20Pct) + '% 자리에서 첫 분출');
    if (news) pieces.push((news.level ? '[' + news.level + '] ' : '') + news.title);
    out.earlyEntries.push({
      code: merged.code,
      name: merged.name || (theme && theme.name) || merged.code,
      themeName: theme ? theme.name : null,
      themeRank: theme ? theme.rank : null,
      pct: round2(merged.pct),
      price: merged.price,
      open: merged.open,
      high: merged.high,
      valueEok: merged.valueEok,
      valueText: merged.valueText,
      valueBasis: merged.valueBasis,
      upperWickPct: merged.upperWickPct,
      bodyPct: merged.bodyPct,
      hi20: merged.hi20,
      fromHi20Pct: merged.fromHi20Pct,
      maxSurgePct: merged.maxSurgePct,
      cumPct: merged.cumPct,
      cumDays: merged.cumDays,
      upDays: merged.upDays,
      state: merged.state,
      reason: pieces.join(' · '),
      news: news || null,
      alert: merged.alert || null,
      live: Boolean(q),
    });
  });
  out.earlyEntries.sort((a, b) => (b.valueEok || 0) - (a.valueEok || 0));
  out.earlyEntries = out.earlyEntries.slice(0, ET_RULES.maxEntries);
  out.counts.earlyShown = out.earlyEntries.length;

  /* ⑤ 짝짓기 최종 — 대장이 +18% 아래로 밀렸으면 그 테마는 뺀다 */
  plans.forEach((plan) => {
    const lq = quoteOf(plan.leader.code);
    const leaderPct = lq && num(lq.changePct) !== null ? num(lq.changePct) : plan.leader.pct;
    if (leaderPct === null || leaderPct < ET_RULES.pairLeaderPct) return;
    const leaderWick = lq && num(lq.high) !== null && num(lq.price) !== null && num(lq.price)
      ? round2(((num(lq.high) - num(lq.price)) / num(lq.price)) * 100)
      : null;
    plan.followers.forEach((f) => {
      const v = judgeFollower(quoteOf(f.code), Object.assign({}, plan, { leader: Object.assign({}, plan.leader, { pct: leaderPct }) }), f);
      if (!v.pass) return;
      const row = v.row;
      const warnBits = [];
      if (leaderWick !== null && leaderWick >= ET_RULES.pairLeaderCautionWick) warnBits.push('대장 윗꼬리 ' + leaderWick + '% — 고점에서 밀리는 중');
      if (row.alert) warnBits.push(row.alert);
      const notes = [];
      notes.push(plan.leader.name + ' ' + (leaderPct > 0 ? '+' : '') + round2(leaderPct) + '% 가 테마를 끌고 있음');
      if (warnBits.length) notes.push('⚠ ' + warnBits.join(' · '));
      out.pairings.push({
        leaderCode: plan.leader.code,
        leaderName: plan.leader.name,
        leaderPct: round2(leaderPct),
        leaderWickPct: leaderWick,
        themeName: plan.themeName,
        themeRank: plan.themeRank,
        themeValueEok: plan.themeValueEok,
        code: row.code,
        name: row.name || f.name,
        role: (f.followRank || 2) + '등주',
        followRank: f.followRank || 2,
        pct: round2(row.pct),
        price: row.price,
        valueEok: row.valueEok,
        valueText: row.valueText,
        bodyPct: row.bodyPct,
        upperWickPct: row.upperWickPct,
        note: notes.join(' · '),
        live: Boolean(quoteOf(row.code)),
      });
    });
  });
  /* 같은 종목이 두 테마에 있으면 대장이 더 센 테마 카드에 한 번만 싣는다 */
  const seenPair = new Set();
  out.pairings = out.pairings
    .filter((p) => {
      if (!p || !p.code || seenPair.has(p.code)) return false;
      seenPair.add(p.code);
      return true;
    })
    .sort((a, b) => (b.pct || 0) - (a.pct || 0) || (b.valueEok || 0) - (a.valueEok || 0))
    .slice(0, ET_RULES.maxPairings);
  out.counts.pairShown = out.pairings.length;

  /* ⑥ 문장 — 화면 표시용(숫자는 rules 와 counts 에 있는 값만) */
  const drops = [];
  if (out.counts.freshDropped.heat) drops.push('단기과열·단기상승 ' + out.counts.freshDropped.heat + '종목');
  if (out.counts.freshDropped.surge) drops.push('급등 이력 ' + out.counts.freshDropped.surge + '종목');
  if (out.counts.freshDropped.far) drops.push('20일 고점에서 먼 ' + out.counts.freshDropped.far + '종목');
  if (out.counts.freshDropped.bars) drops.push('일봉 미확인 ' + out.counts.freshDropped.bars + '종목');
  out.note = !out.earlyEntries.length && !out.pairings.length
    ? '현재 조건 충족 종목 없음 (장중 실시간 감시 중)' + (drops.length ? ' — ' + drops.join(' · ') : '')
    : '시세 초입은 일봉 실측으로 <b>직전 ' + ET_RULES.surgeDays + '거래일 +' + ET_RULES.surgePct +
      '%↑ 급등 이력·단기과열(3~5일 +' + ET_RULES.heatWarnPct + '%↑)이 없고 20일 고점 -' + ET_RULES.nearHighPct + '% 안</b>에서 처음 분출/막 돌파한 자리만 싣습니다' +
      (drops.length ? ' (제외: ' + drops.join(' · ') + ')' : '') + '.';
  out.elapsedMs = Date.now() - started;
  return out;
}

module.exports = {
  ET_RULES,
  buildEarlyTrend,
  screenCandidates,
  normalizeRow,
  exclusionsOf,
  dailyStats,
  judgeEarly,
  pairPlans,
  judgeFollower,
  publicRules,
};
