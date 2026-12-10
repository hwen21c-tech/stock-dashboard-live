#!/usr/bin/env node
/**
 * 🔥 시세 초입(D+0) · 🤝 짝짓기 2등주 — 규칙 단위 테스트 (네트워크 없음) · 2026-12-10 신설
 *   node test_early_trend.mjs
 *
 * 검증
 *   ① 제외 사유 : 투자경고(종목마스터·네이버 랭킹)·관리종목·거래정지·상한가 잠김
 *   ② 스크리닝  : 대금 300억↑ · 주가 1,000원↑ · +4~+22% · 양봉 · 윗꼬리 5%↓
 *   ③ 시세 초입 : 직전 10거래일 +15%↑ 이력 제외 · 20일 고점 -3% 밖 제외 · 돌파는 통과
 *   ④ 짝짓기    : 대장 +18%↑ · 후발주 3~16%·대금 300억↑ · 대장 겹치는 유사 테마는 건너뜀
 *   ⑤ 최종 판정 : 통합 시세로 양봉·대금·윗꼬리 재확인
 *   ⑥ 응답      : 주말·장전은 카드를 만들지 않고 사유 문장만 · 후보가 없으면 '조건 충족 없음'
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const et = require('./lib/early-trend.js');

let pass = 0;
let fail = 0;
function check(label, cond, detail) {
  if (cond) { pass += 1; console.log('✅ ' + label + (detail ? '  → ' + detail : '')); }
  else { fail += 1; console.log('❌ ' + label + (detail ? '  → ' + detail : '')); }
}

const R = et.ET_RULES;
const EOK = 1e8;

/* ---------------- ① 제외 사유 ---------------- */
{
  const warnWarn = et.exclusionsOf({ halted: false, upperLimit: false, pct: 10 }, { warn: '02', managed: false, halt: false });
  check('투자경고(종목마스터) 제외', warnWarn.some((x) => x.indexOf('투자경고') >= 0), warnWarn.join(','));
  const warnNotice = et.exclusionsOf({ halted: false, upperLimit: false, pct: 10 }, { warn: '01', managed: false, halt: false });
  check('투자주의는 제외하지 않는다', warnNotice.length === 0, warnNotice.join(','));
  const limit = et.exclusionsOf({ halted: false, upperLimit: true, pct: 29.9 }, null);
  check('상한가 잠김 제외', limit.some((x) => x.indexOf('상한가') >= 0), limit.join(','));
  const managed = et.exclusionsOf({ halted: false, upperLimit: false, pct: 8, manageStatusGb: '1' }, null);
  check('관리종목(네이버 플래그) 제외', managed.some((x) => x.indexOf('관리') >= 0), managed.join(','));
  const heat = et.exclusionsOf({ halted: false, upperLimit: false, pct: 8, manageStatusGb: '2' }, null);
  check('관리·과열 지정(mg=2) 제외', heat.length > 0, heat.join(','));
  const alert2 = et.exclusionsOf({ halted: false, upperLimit: false, pct: 8, marketAlertType: '02' }, null);
  check('시장경보 02(투자경고) 제외', alert2.some((x) => x.indexOf('시장경보') >= 0), alert2.join(','));
}

/* ---------------- ② 스크리닝 ---------------- */
{
  const rows = [
    { code: '111111', name: 'A', price: 10000, open: 9600, high: 10100, changePct: 6, value: 400 * EOK },       // 통과
    { code: '222222', name: 'B', price: 10000, open: 9600, high: 10100, changePct: 6, value: 200 * EOK },       // 대금 미달
    { code: '333333', name: 'C', price: 900, open: 800, high: 910, changePct: 8, value: 500 * EOK },            // 동전주
    { code: '444444', name: 'D', price: 10000, open: 9600, high: 10100, changePct: 2.5, value: 500 * EOK },     // 등락률 미달
    { code: '555555', name: 'E', price: 10000, open: 10000, high: 10100, changePct: 6, value: 500 * EOK },      // 보합(양봉 아님)
    { code: '666666', name: 'F', price: 10000, open: 9500, high: 10700, changePct: 6, value: 500 * EOK },       // 윗꼬리 7%(고가 대비)
    { code: '777777', name: 'G', price: 10000, open: 9500, high: 10100, changePct: 24, value: 500 * EOK },      // +22% 초과
    { code: '888888', name: 'H', price: 10000, open: 9500, high: 10100, changePct: 9, value: 500 * EOK, upperLimit: true, manageStatusGb: '0' }, // 상한가 잠김
  ];
  const out = et.screenCandidates(rows);
  check('스크리닝 통과는 1종목', out.passed.length === 1 && out.passed[0].code === '111111', out.passed.map((x) => x.code).join(','));
  check('대금 미달 집계', out.dropped.value === 1, String(out.dropped.value));
  check('동전주 집계', out.dropped.price === 1, String(out.dropped.price));
  check('등락률 미달·초과 집계', out.dropped.pct === 2, String(out.dropped.pct));
  check('음봉/보합 집계', out.dropped.bearish === 1, String(out.dropped.bearish));
  check('윗꼬리 초과 집계', out.dropped.wick === 1, String(out.dropped.wick));
  check('경보·상한가 집계', out.dropped.warn === 1, String(out.dropped.warn));
  check('윗꼬리 계산(고가 대비)', Math.abs(out.passed[0].upperWickPct - 1) < 0.01, String(out.passed[0].upperWickPct));
}

/* ---------------- ③ 시세 초입 판별 ---------------- */
function bars(rows) {
  /* rows: [[close, high], ...] — 오래된 것부터 */
  return rows.map((r, i) => ({ d: '20260101', o: r[0], h: r[1] || r[0], l: r[0], c: r[0], v: 1000, _i: i }));
}
function seq(closes, highs) {
  /* 날짜를 2026-11-01 부터 하루씩 올린다(오늘 이전) */
  const start = Date.UTC(2026, 10, 1);
  return closes.map((c, i) => {
    const d = new Date(start + i * 86400000);
    const ymd = String(d.getUTCFullYear()) + String(d.getUTCMonth() + 1).padStart(2, '0') + String(d.getUTCDate()).padStart(2, '0');
    return { d: ymd, o: c, h: (highs && highs[i]) || c, l: c, c, v: 1000 };
  });
}
const today = '20261210';
{
  /* 횡보 20일 → 오늘 돌파 */
  const flat = seq(new Array(20).fill(10000).map((v, i) => 10000 + (i % 2)), new Array(20).fill(10300));
  const st1 = et.dailyStats(flat, today);
  const v1 = et.judgeEarly({ price: 11000 }, st1);
  check('급등 이력 없는 횡보 → 20일 고점 돌파 통과', st1.ok && v1.pass && v1.state === 'break', JSON.stringify({ state: v1.state, fromHi: v1.fromHi20Pct }));

  /* 10일 안에 +20% 급등 이력 — 마지막에서 3번째 날에 +20% */
  const closes = new Array(20).fill(10000);
  closes[16] = 12000;
  const surged = seq(closes, new Array(20).fill(12300));
  const st2 = et.dailyStats(surged, today);
  const v2 = et.judgeEarly({ price: 13000 }, st2);
  check('직전 10거래일 +15%↑ 이력 → 제외', st2.ok && !v2.pass && v2.reason === 'surge', JSON.stringify({ max: st2.maxSurgePct }));

  /* 20일 고점에서 -10% (하락 반등 자리) */
  const falling = seq(new Array(19).fill(12000).concat([11000]), new Array(19).fill(13000).concat([11500]));
  const st3 = et.dailyStats(falling, today);
  const v3 = et.judgeEarly({ price: 11500 }, st3);
  check('20일 고점에서 -3% 넘게 아래 → 제외', st3.ok && !v3.pass && v3.reason === 'far', JSON.stringify({ fromHi: v3.fromHi20Pct }));

  /* 일봉 부족 */
  const st4 = et.dailyStats(seq([10000, 10100], null), today);
  check('일봉 부족은 pass=false', !et.judgeEarly({ price: 10200 }, st4).pass, st4.reason);
  check('오늘 봉은 판정에서 뺀다', et.dailyStats(seq(new Array(19).fill(10000).concat([99999]), null), today).ok === true);

  /* 단기과열·단기상승(3~5일 누적) — 종가배팅과 같은 기준 */
  const climbs = seq([10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 10000, 10800, 11200, 11600], new Array(20).fill(12300));
  const stHeat = et.dailyStats(climbs, today, 13200);
  const vHeat = et.judgeEarly({ price: 13200 }, stHeat);
  check('3~5일 누적 +25%↑(단기상승) → 제외', stHeat.ok && !vHeat.pass && vHeat.reason === 'heat', JSON.stringify({ cum: stHeat.cumPct, days: stHeat.cumDays, heat: stHeat.heat }));
  const stCool = et.dailyStats(climbs, today, 12200);
  check('누적 +25% 미만은 과열 아님', stCool.heat === null, JSON.stringify({ cum: stCool.cumPct, heat: stCool.heat }));
}

/* ---------------- ④ 짝짓기 1차안 ---------------- */
{
  const rows = [
    { code: 'L1', name: '대장', themeName: '로봇', themeRank: 1, changePct: 20, value: 900 * EOK },
    { code: 'F1', name: '후발1', themeName: '로봇', themeRank: 1, changePct: 9, value: 500 * EOK },
    { code: 'F2', name: '후발2', themeName: '로봇', themeRank: 1, changePct: 5, value: 400 * EOK },
    { code: 'F3', name: '후발3', themeName: '로봇', themeRank: 1, changePct: 7, value: 100 * EOK },   // 대금 미달
    { code: 'F4', name: '후발4', themeName: '로봇', themeRank: 1, changePct: 18, value: 800 * EOK },  // 대장과 2%p 차이 미만
    { code: 'L2', name: '약한대장', themeName: '반도체', themeRank: 2, changePct: 12, value: 900 * EOK },
    { code: 'F5', name: '후발5', themeName: '반도체', themeRank: 2, changePct: 6, value: 400 * EOK },
  ];
  const plans = et.pairPlans(rows);
  check('대장 +18%↑ 테마만 잡는다', plans.length === 1 && plans[0].themeName === '로봇', plans.map((p) => p.themeName).join(','));
  check('후발주는 대금 300억↑ · 대장과 2%p 이상', plans[0].followers.map((f) => f.code).join(',') === 'F1,F2', plans[0].followers.map((f) => f.code).join(','));
  check('후발주 순번은 2등주부터', plans[0].followers[0].followRank === 2, String(plans[0].followers[0].followRank));

  const dup = et.pairPlans([
    { code: 'L1', name: '대장', themeName: '로봇', themeRank: 1, changePct: 20, value: 900 * EOK },
    { code: 'F1', name: '후발1', themeName: '로봇', themeRank: 1, changePct: 9, value: 500 * EOK },
    { code: 'L1', name: '대장', themeName: '피지컬AI', themeRank: 2, changePct: 20, value: 900 * EOK },
    { code: 'F9', name: '후발9', themeName: '피지컬AI', themeRank: 2, changePct: 8, value: 500 * EOK },
  ]);
  check('대장이 겹치는 유사 테마는 건너뛴다', dup.length === 1 && dup[0].themeName === '로봇', dup.map((p) => p.themeName).join(','));
}

/* ---------------- ⑤ 최종 후발주 재판정 ---------------- */
{
  const plan = { leader: { code: 'L', name: '대장', pct: 20 } };
  const f = { code: 'F', name: '후발', pct: 9, value: 500 * EOK };
  const good = et.judgeFollower({ price: 11000, open: 10500, high: 11100, changePct: 9, value: 500 * EOK }, plan, f);
  check('통합 시세 양봉 + 대금 300억↑ 통과', good.pass, JSON.stringify({ pct: good.row && good.row.pct }));
  const bear = et.judgeFollower({ price: 10500, open: 10800, high: 10900, changePct: 5, value: 500 * EOK }, plan, f);
  check('음봉은 후발주에서 뺀다', !bear.pass && bear.reason === 'bearish', bear.reason);
  const thin = et.judgeFollower({ price: 11000, open: 10500, high: 11100, changePct: 9, value: 100 * EOK }, plan, f);
  check('대금 300억 미달은 뺀다', !thin.pass && thin.reason === 'value', thin.reason);
  const wick = et.judgeFollower({ price: 10500, open: 10000, high: 11500, changePct: 6, value: 500 * EOK }, plan, f);
  check('윗꼬리 8% 초과는 뺀다', !wick.pass && wick.reason === 'wick', wick.reason);
}

/* ---------------- ⑥ 응답(주말·장전·후보 없음) ---------------- */
const baseCtx = {
  todayYmd: today,
  rules: true,
  memberRows: [],
  news: [],
  barsOf: async () => null,
  probe: async () => ({}),
  warnOf: () => null,
};
{
  const weekend = await et.buildEarlyTrend(Object.assign({}, baseCtx, {
    session: { phase: '주말휴장', label: '주말 휴장' },
    rows: [{ code: '111111', name: 'A', price: 10000, open: 9600, high: 10100, changePct: 6, value: 400 * EOK }],
  }));
  check('주말은 카드를 만들지 않는다', weekend.earlyEntries.length === 0 && weekend.pairings.length === 0, weekend.note.slice(0, 40));
  check('주말 안내 문장', /주말/.test(weekend.note), weekend.note.slice(0, 50));

  const pre = await et.buildEarlyTrend(Object.assign({}, baseCtx, {
    session: { phase: '장전', label: '장전' },
    rows: [{ code: '111111', name: 'A', price: 10000, open: 9600, high: 10100, changePct: 6, value: 400 * EOK }],
  }));
  check('장전도 카드를 만들지 않는다', pre.earlyEntries.length === 0 && /장전/.test(pre.note), pre.note.slice(0, 40));

  const empty = await et.buildEarlyTrend(Object.assign({}, baseCtx, {
    session: { phase: '정규장', label: '정규장' },
    rows: [{ code: '222222', name: 'B', price: 10000, open: 9600, high: 10100, changePct: 6, value: 100 * EOK }],
  }));
  check('조건 충족 종목이 없으면 그 문장', /현재 조건 충족 종목 없음/.test(empty.note), empty.note.slice(0, 60));
  check('빈 응답에도 rules 는 내려간다', empty.rules && empty.rules.minValueEok === R.minValueEok, String(empty.rules && empty.rules.minValueEok));
}

/* ---------------- ⑦ 정상 응답(가짜 시세 주입) ---------------- */
{
  const rows = [
    { code: '111111', name: '초입주', price: 11000, open: 10400, high: 11100, changePct: 8, value: 500 * EOK },
    { code: 'L1', name: '대장', price: 12000, open: 10000, high: 12100, changePct: 20, value: 900 * EOK },
    { code: 'F1', name: '후발', price: 11000, open: 10500, high: 11100, changePct: 9, value: 500 * EOK },
  ];
  const memberRows = [
    { code: 'L1', name: '대장', themeName: '로봇', themeRank: 1, changePct: 20, value: 900 * EOK },
    { code: 'F1', name: '후발', themeName: '로봇', themeRank: 1, changePct: 9, value: 500 * EOK },
    { code: '111111', name: '초입주', themeName: '로봇', themeRank: 1, changePct: 8, value: 500 * EOK },
  ];
  const flat = seq(new Array(20).fill(10000).map((v, i) => 10000 + (i % 2)), new Array(20).fill(10300));
  const out = await et.buildEarlyTrend(Object.assign({}, baseCtx, {
    session: { phase: '정규장', label: '정규장' },
    rows,
    memberRows,
    news: [{ title: '로봇 수주 소식', press: '테스트', time: '09:10', impactLevel: '중', beneficiaryStocks: [{ code: '111111', name: '초입주' }] }],
    barsOf: async () => flat,
    probe: async () => ({
      111111: { price: 11000, open: 10400, high: 11100, changePct: 8, value: 520 * EOK, valueText: '520억', valueBasis: '통합(KRX+NXT)' },
      L1: { price: 12000, open: 10000, high: 12100, changePct: 20, value: 900 * EOK },
      F1: { price: 11000, open: 10500, high: 11100, changePct: 9, value: 510 * EOK },
    }),
  }));
  const e111 = out.earlyEntries.find((x) => x.code === '111111');
  check('초입주가 시세 초입 카드에 들어간다', Boolean(e111), out.earlyEntries.map((x) => x.name).join(','));
  check('통합 대금으로 덮는다', e111 && e111.valueEok === 520, String(e111 && e111.valueEok));
  check('재료 1줄에 테마·뉴스·고점 근거', Boolean(e111) && /로봇/.test(e111.reason) && /수주/.test(e111.reason) && /20일 고점/.test(e111.reason), e111 && e111.reason);
  check('짝짓기 2등주가 후발주로 붙는다', out.pairings.some((p) => p.code === 'F1' && p.role === '2등주'), out.pairings.map((p) => p.name + '(' + p.role + ')').join(','));
  check('짝짓기 note 에 대장 이름', /대장/.test((out.pairings[0] && out.pairings[0].note) || ''), out.pairings[0] && out.pairings[0].note);
  check('counts 가 채워진다', out.counts.earlyShown >= 1 && out.counts.pairShown >= 1, JSON.stringify(out.counts));
}

console.log('\n' + (fail ? '❌ 실패 ' + fail + '건' : '✅ 전부 통과') + ' (통과 ' + pass + ' / 전체 ' + (pass + fail) + ')');
process.exit(fail ? 1 : 0);
