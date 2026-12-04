'use strict';
/* ============================================================================
 * 🕐 한줄 요약 — 현물·선물 구분 단위 테스트 (2026-12-04 사용자 요청)
 * ----------------------------------------------------------------------------
 *  확인하는 것
 *   1) 주체별 속내 분류(actorStance) — 같은 방향 / 차익성 / 하방 받침 / 헤지
 *   2) 오늘 13:54 실제 수치(외인 현물 -7,885억·선물 +7,016억 / 기관 현물 +3,348억·선물 -7,163억)
 *      → '차익성 수급'과 '지수 하방 받침'으로 정확히 갈리는지, '같이 사고 있어요'가 안 나오는지
 *   3) 현·선물이 같은 방향일 때만 '현·선물을 함께 사고/팔고' 문장이 나오는지
 *   4) 선물 값이 없으면 예전(현물만) 문장 그대로인지 — 회귀 방지
 *   5) buildPulse 전체 조립 — facts 에 '현물'·'선물' 두 항이 같은 시각으로 실리는지
 *
 *  실행: node scripts/test_hourly_pulse_futures.cjs
 * ========================================================================== */

const path = require('path');
const hbPath = path.join(__dirname, '..', 'lib', 'hourly-pulse.js');
const hb = typeof HB !== 'undefined' ? HB : require(hbPath); // eslint-disable-line no-undef

const results = [];
const ok = (name, cond, detail) => results.push({ name, pass: Boolean(cond), detail: detail === undefined ? '' : String(detail) });
const eq = (name, actual, expected) => ok(name, actual === expected, `actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
const has = (name, text, needle) => ok(name, typeof text === 'string' && text.indexOf(needle) !== -1, `text=${JSON.stringify(text)}`);
const lacks = (name, text, needle) => ok(name, typeof text === 'string' && text.indexOf(needle) === -1, `text=${JSON.stringify(text)}`);

/* ---------- 1) 주체별 분류 ---------- */
eq('분류: 외인 현물 - / 선물 + (7,016 ≥ 60% of 7,885) = 하방 받침', hb.actorStance(-7885, 7016), 'cushion_buy');
eq('분류: 기관 현물 + / 선물 - (7,163 ≥ 60% of 3,348) = 차익성', hb.actorStance(3348, -7163), 'arb_sell');
eq('분류: 현·선물 함께 매수', hb.actorStance(500, 600), 'both_buy');
eq('분류: 현·선물 함께 매도', hb.actorStance(-500, -600), 'both_sell');
eq('분류: 현물 + / 선물 소폭 - (1,000 < 60% of 3,348) = 헤지', hb.actorStance(3348, -1000), 'spot_hedge_buy');
eq('분류: 현물 + / 선물 - 경계값(2,010 ≥ 2,008.8) = 차익성', hb.actorStance(3348, -2010), 'arb_sell');
eq('분류: 현물 - / 선물 소폭 + (200 < 60% of 500) = 헤지', hb.actorStance(-500, 200), 'spot_hedge_sell');
eq('분류: 현물 - / 선물 +(300 ≥ 300) = 하방 받침', hb.actorStance(-500, 300), 'cushion_buy');
eq('분류: 합산이 +로 넘어가는 현물 - / 선물 +(600 > 500) = 하방 받침', hb.actorStance(-500, 600), 'cushion_buy');
eq('분류: 현물만 있을 때', hb.actorStance(3348, null), 'spot_buy');
eq('분류: 선물만 있을 때', hb.actorStance(null, -2000), 'fut_sell');
eq('분류: 값이 둘 다 없으면 null', hb.actorStance(null, null), null);

/* ---------- 2) 오늘 13:54 실제 수치 → 문장 ---------- */
const KP = -2.81;
const QP = -4.05;
const TODAY = hb.regularLine(KP, QP, -7885, 3348, 7016, -7163);
has('13:54 문장: 기관 차익성 표현', TODAY, '차익성 수급에 가까워요');
has('13:54 문장: 외인 하방 받침 표현', TODAY, '선물을 사서 지수 하방을 받치고 있어요');
has('13:54 문장: 현·선물이 엇갈린 대응', TODAY, '선물 방향과 지수 지지를 함께 보세요');
lacks('13:54 문장: "현·선물을 함께 사고"가 나오면 실패', TODAY, '현·선물을 함께 사고');
lacks('13:54 문장: 예전 "기관은 사고 있어요"가 나오면 실패', TODAY, '기관은 사고 있어요');
ok('13:54 문장: 두 번 계산해도 같은 문장', hb.regularLine(KP, QP, -7885, 3348, 7016, -7163) === TODAY, TODAY);

/* ---------- 3) 같은 방향일 때만 '함께' ---------- */
const BOTH_BUY = hb.regularLine(0.8, 1.1, 500, 400, 600, 450);
has('같은 방향 매수: 현·선물 함께 사고', BOTH_BUY, '현·선물을 함께 사고 있어요');
lacks('같은 방향 매수: 차익성 문구 없음', BOTH_BUY, '차익성');

const BOTH_SELL = hb.regularLine(-1.2, -1.5, -800, -600, -900, -700);
has('같은 방향 매도: 현·선물 함께 팔고', BOTH_SELL, '현·선물을 함께 팔고 있어요');
has('같은 방향 매도: 대응 한 줄', BOTH_SELL, '손절선을 먼저 확인하세요');

const ARB_ONLY = hb.regularLine(0.3, 0.4, 8000, 3000, -7000, -2000);
has('차익성만: 기관·외인 모두 차익성 문장', ARB_ONLY, '차익성 수급에 가까워요');
has('차익성만: 지수는 오르는데 머리말', ARB_ONLY, '지수는 오르는데 ');

/* 한 주체만 선물 값이 있을 때 — 그 주체만 현·선물 문장 */
const ONE_SIDE = hb.regularLine(-1.0, -0.5, -900, 500, 800, null);
has('외인만 선물 값: 외인은 하방 받침', ONE_SIDE, '외인은 현물을 팔면서 선물을 사서 지수 하방을 받치고 있어요');
has('기관은 현물만: 기관은 현물을 사고', ONE_SIDE, '기관은 현물을 사고 있어요');

/* ---------- 4) 선물 값이 없으면 예전 문장 그대로 ---------- */
const SPOT_ONLY = hb.regularLine(KP, QP, -4567, 3406, null, null);
eq(
  '회귀: 선물 값이 없으면 기존 현물 문장 그대로',
  SPOT_ONLY,
  '지수는 약한데 기관은 사고 있어요. 낙폭이 큰 종목의 지지 여부만 확인해 보세요.',
);

/* ---------- 5) buildPulse 전체 조립 ---------- */
const flow = {
  date: '2026-12-04',
  updated: '13:54',
  source: 'naver-minute',
  slots: [
    { t: '13:00', m: '13:00', k: 5363, q: 725, kp: KP, qp: QP, f: -7885, o: 3348, qf: null, qo: null, ff: 7016, fo: -7163, n: '' },
  ],
};
const pulse = hb.buildPulse({
  now: { date: '2026-12-04', hhmm: '13:54', minutes: 13 * 60 + 54, weekday: 4 },
  indices: [],
  flow,
  supply: null,
  theme: null,
});
ok('buildPulse: 생성됨', pulse && pulse.ok, JSON.stringify(pulse && pulse.reason));
eq('buildPulse: 슬롯 13:00', pulse && pulse.slot, '13:00');
const supplyFact = pulse && (pulse.facts || []).find((x) => x.key === 'supply');
const futFact = pulse && (pulse.facts || []).find((x) => x.key === 'futures');
eq('buildPulse: 현물 fact 라벨', supplyFact && supplyFact.label, '현물');
eq('buildPulse: 현물 fact 값', supplyFact && supplyFact.value, '외인 -7,885억 · 기관 +3,348억');
eq('buildPulse: 선물 fact 라벨', futFact && futFact.label, '선물');
eq('buildPulse: 선물 fact 값', futFact && futFact.value, '외인 +7,016억 · 기관 -7,163억');
eq('buildPulse: 선물 fact 기준 시각', futFact && futFact.sub, '13:00 · 코스피200 선물 누적');
eq('buildPulse: 한 줄', pulse && pulse.line, TODAY);

/* 선물 값이 타임라인에 없으면 선물 fact 를 만들지 않는다 */
const flowNoFut = JSON.parse(JSON.stringify(flow));
flowNoFut.slots[0].ff = null;
flowNoFut.slots[0].fo = null;
const pulseNoFut = hb.buildPulse({
  now: { date: '2026-12-04', hhmm: '13:54', minutes: 13 * 60 + 54, weekday: 4 },
  indices: [],
  flow: flowNoFut,
  supply: null,
  theme: null,
});
ok('buildPulse: 선물 없으면 선물 fact 없음', !(pulseNoFut.facts || []).some((x) => x.key === 'futures'));
eq('buildPulse: 선물 없으면 현물 문장(회귀)', pulseNoFut && pulseNoFut.line, SPOT_ONLY);

/* ---------- 결과 ---------- */
const failed = results.filter((r) => !r.pass);
if (typeof console !== 'undefined' && console.log) {
  results.forEach((r) => console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.pass ? '' : '  → ' + r.detail}`));
  console.log(`\n${results.length - failed.length}/${results.length} 통과`);
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = results;
}
if (failed.length && typeof process !== 'undefined' && process.exit) {
  process.exit(1);
}
