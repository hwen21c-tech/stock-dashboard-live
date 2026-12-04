'use strict';

/**
 * 🕐 1시간 간격 시장 한줄 요약 (hourlyPulse)
 * ----------------------------------------------------------------------------
 *  왜: 지수·수급을 시간대별로 보여 주는 화면은 이미 있었지만(⏱️ 시간별 흐름),
 *      1초 체커·폭스 증시노트에는 없었고, "지금 계좌를 어떻게 할지" 한 줄이 없었다.
 *      (2026-12-02 사용자 요청 #84349 · #84370)
 *
 *  무엇을 만드나 — 슬롯(정시) 하나에 대해
 *    · title : 「🕐 10:00 시장 한줄 요약」
 *    · facts : 코스피·코스닥 등락률 / 외인·기관 순매수(억) / 주도 테마 (실측 숫자만)
 *    · line  : 그 숫자 조합에 대한 '대응 한 줄' (초보도 이해되는 말투)
 *
 *  원칙
 *   · 값을 만들지 않는다. 없는 값은 빼고, 숫자가 하나도 없으면 pulse 를 만들지 않는다.
 *   · 지수는 슬롯 시각 값(분봉 종가)을 우선 쓰고, 없으면 현재 값을 '지금' 이라고 밝혀 쓴다.
 *   · 수급은 누적 스냅샷이다 — 어느 시각 값인지(fact 의 sub) 반드시 함께 적는다.
 *   · 문장은 숫자에서만 파생한다(같은 숫자 → 항상 같은 문장). 추측·전망 문구 없음.
 *
 *  현·선물 구분 (2026-12-04 사용자 요청)
 *   · 현물(코스피+코스닥)만 보면 '지수는 약한데 기관은 사고 있어요'처럼 속내를 거꾸로 읽는다.
 *     기관이 현물을 사면서 코스피200 선물을 그보다 크게 팔면 그 매수는 방어·차익성이다.
 *   · 그래서 외인·기관 각각 현물과 선물을 한 쌍으로 보고 네 가지로 나눈다.
 *       현·선물 함께 매수 / 함께 매도 / 현물 사고 선물 크게 팔기(차익성) / 현물 팔고 선물 사기(하방 받침)
 *   · 반대 방향 선물이 현물의 60%(ARB_RATIO) 이상이거나 현물+선물 합산이 0을 넘어가면
 *     '차익성·하방 받침'으로 부른다. 같은 방향일 때만 '현·선물을 함께 사고/팔고'라고 쓴다.
 *   · 선물 값이 없으면(타임라인 미집계 등) 예전처럼 현물만으로 문장을 만든다 — 시간 기준을 섞지 않는다.
 *
 *  슬롯(평일 KST): 08:00 프리마켓 · 09:00 장 시작 · 10:00~16:00 정시 ·
 *                  17:30 저녁 정리 · 20:00 NXT 마감
 */

const SLOTS = [
  { t: '08:00', phase: 'premarket', tag: '프리마켓' },
  { t: '09:00', phase: 'open', tag: '장 시작' },
  { t: '10:00', phase: 'regular', tag: '' },
  { t: '11:00', phase: 'regular', tag: '' },
  { t: '12:00', phase: 'regular', tag: '' },
  { t: '13:00', phase: 'regular', tag: '' },
  { t: '14:00', phase: 'regular', tag: '' },
  { t: '15:00', phase: 'regular', tag: '' },
  { t: '16:00', phase: 'after', tag: '애프터마켓' },
  { t: '17:30', phase: 'evening', tag: '저녁 정리' },
  { t: '20:00', phase: 'nxt_close', tag: 'NXT 마감' },
];

const toMin = (t) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** 지금 시각(KST 분) → 오늘의 현재 슬롯. 08:00 전이면 null */
function currentSlot(minutes) {
  let pick = null;
  for (const s of SLOTS) {
    const m = toMin(s.t);
    if (m !== null && minutes >= m) pick = s;
  }
  return pick;
}

/** 다음 슬롯 시각 (없으면 null) — 화면이 '다음 갱신'을 적을 때 쓴다 */
function nextSlot(minutes) {
  for (const s of SLOTS) {
    const m = toMin(s.t);
    if (m !== null && minutes < m) return s.t;
  }
  return null;
}

/* ------------------------------ 표기 도우미 ------------------------------ */
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function pctText(v, digits) {
  if (!isNum(v)) return null;
  const d = digits === undefined ? 2 : digits;
  return (v > 0 ? '+' : '') + v.toFixed(d) + '%';
}

function eokValue(v) {
  if (!isNum(v)) return null;
  return Math.round(v);
}

/* 천단위 쉼표 — Intl(toLocaleString) 이 없는 실행환경에서도 같은 문자를 만든다 */
function thousands(x) {
  return String(Math.abs(Math.round(x))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function eokText(v) {
  if (!isNum(v)) return null;
  const n = Math.round(v);
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  return sign + thousands(n) + '억';
}

function toneOf(v) {
  if (!isNum(v)) return 'flat';
  if (v > 0.001) return 'up';
  if (v < -0.001) return 'down';
  return 'flat';
}

/* ---------------------------- 현·선물 구분 규칙 ---------------------------- */
/** 반대 방향 선물이 현물의 이 비율 이상이면 '차익성·하방 받침'으로 본다(사용자 요청 60%) */
const ARB_RATIO = 0.6;

/**
 * 한 주체(외인/기관)의 현물·선물 조합 → 속내 한 가지.
 *  · both_buy        현·선물 함께 매수
 *  · both_sell       현·선물 함께 매도
 *  · arb_sell        현물은 사고 선물은 크게 팜 → 차익성 수급
 *  · cushion_buy     현물은 팔고 선물은 삼 → 지수 하방 받침
 *  · spot_hedge_buy  현물 사고 선물은 조금 팜(헤지 수준)
 *  · spot_hedge_sell 현물 팔고 선물은 조금 삼(헤지 수준)
 *  · spot_buy / spot_sell / fut_buy / fut_sell — 한쪽 값만 있을 때
 *  · flat            한쪽이 0
 */
function actorStance(spot, fut) {
  const hs = isNum(spot);
  const hf = isNum(fut);
  if (!hs && !hf) return null;
  if (hs && hf) {
    if (spot > 0 && fut > 0) return 'both_buy';
    if (spot < 0 && fut < 0) return 'both_sell';
    if (spot > 0 && fut < 0) {
      const heavy = Math.abs(fut) >= ARB_RATIO * spot || spot + fut < 0;
      return heavy ? 'arb_sell' : 'spot_hedge_buy';
    }
    if (spot < 0 && fut > 0) {
      const heavy = fut >= ARB_RATIO * Math.abs(spot) || spot + fut > 0;
      return heavy ? 'cushion_buy' : 'spot_hedge_sell';
    }
    return 'flat';
  }
  if (hs) return spot > 0 ? 'spot_buy' : spot < 0 ? 'spot_sell' : 'flat';
  return fut > 0 ? 'fut_buy' : fut < 0 ? 'fut_sell' : 'flat';
}

/* 속내별 문장 — full 은 그 자체로 끝나는 문장, join 은 뒤에 '있어요'를 붙이는 연결형 */
const ACTOR_KINDS = {
  both_buy: {
    full: (n) => `${n}은 현·선물을 함께 사고 있어요`,
    join: (n) => `${n}은 현·선물을 함께 사고`,
  },
  both_sell: {
    full: (n) => `${n}은 현·선물을 함께 팔고 있어요`,
    join: (n) => `${n}은 현·선물을 함께 팔고`,
  },
  arb_sell: {
    full: (n) => `${n}은 현물을 사면서 선물을 크게 팔아 차익성 수급에 가까워요`,
    join: (n) => `${n}은 현물을 사면서 선물을 크게 팔고`,
  },
  cushion_buy: {
    full: (n) => `${n}은 현물을 팔면서 선물을 사서 지수 하방을 받치고 있어요`,
    join: (n) => `${n}은 현물을 팔면서 선물을 사서 지수 하방을 받치고`,
  },
  spot_hedge_buy: {
    full: (n) => `${n}은 현물을 사고 선물은 조금 팔아 헤지했어요`,
    join: (n) => `${n}은 현물을 사고 선물은 조금 팔아 헤지했고`,
  },
  spot_hedge_sell: {
    full: (n) => `${n}은 현물을 팔고 선물은 조금 사서 헤지했어요`,
    join: (n) => `${n}은 현물을 팔고 선물은 조금 사서 헤지했고`,
  },
  spot_buy: { full: (n) => `${n}은 현물을 사고 있어요`, join: (n) => `${n}은 현물을 사고` },
  spot_sell: { full: (n) => `${n}은 현물을 팔고 있어요`, join: (n) => `${n}은 현물을 팔고` },
  fut_buy: { full: (n) => `${n}은 선물을 사고 있어요`, join: (n) => `${n}은 선물을 사고` },
  fut_sell: { full: (n) => `${n}은 선물을 팔고 있어요`, join: (n) => `${n}은 선물을 팔고` },
};

const BUYISH = { both_buy: 1, spot_buy: 1, arb_sell: 1, spot_hedge_buy: 1 };
const SELLISH = { both_sell: 1, arb_sell: 1, spot_sell: 1, spot_hedge_sell: 1, fut_sell: 1 };

/**
 * 지수 방향에 맞춘 머리말.
 *  · 지수가 내리는데 첫 주체가 사는 쪽이면 '지수는 약한데 '
 *  · 지수가 오르는데 첫 주체가 파는 쪽(차익성 포함)이면 '지수는 오르는데 '
 */
function flowHead(dir, firstKind) {
  if (dir === 'down' && BUYISH[firstKind]) return '지수는 약한데 ';
  if (dir === 'up' && SELLISH[firstKind]) return '지수는 오르는데 ';
  return '';
}

/** 현·선물이 엇갈린 정도에 따른 대응 한 줄 */
function futuresTail(kf, ko) {
  const k = [kf, ko].filter(Boolean);
  const has = (x) => k.indexOf(x) !== -1;
  const every = (x) => k.length > 0 && k.every((v) => v === x);
  if (has('arb_sell') && has('cushion_buy')) {
    return '현물 숫자만 보고 따라가기보다 선물 방향과 지수 지지를 함께 보세요.';
  }
  if (every('both_buy')) {
    return '오르는 날은 추격보다 눌림에서 나눠 담는 쪽이 부담이 적어요.';
  }
  if (every('both_sell')) {
    return '새로 사기보다 가진 종목의 손절선을 먼저 확인하세요.';
  }
  if (has('arb_sell')) {
    return '반등이 나와도 추격보다 지수 지지를 확인하는 편이 안전해요.';
  }
  if (has('cushion_buy')) {
    return '다만 현물에서 파는 흐름이 이어지면 반등은 짧을 수 있어요.';
  }
  return '방향이 엇갈리는 날이라 급하게 움직이지 않는 편이 좋아요.';
}

/**
 * 현물·선물을 함께 본 대응 한 줄(정규장 슬롯).
 *  외인·기관 각각의 속내를 한 문장씩 적고, 엇갈림에 맞는 대응을 붙인다.
 */
function futuresLine(kp, qp, f, o, ff, fo) {
  const dir = indexDir(kp, qp);
  const kf = actorStance(f, ff);
  const ko = actorStance(o, fo);
  const clauses = [];
  if (kf && ACTOR_KINDS[kf]) clauses.push(ACTOR_KINDS[kf].full('외인'));
  if (ko && ACTOR_KINDS[ko]) clauses.push(ACTOR_KINDS[ko].full('기관'));
  if (!clauses.length) return null;
  const firstKind = kf && ACTOR_KINDS[kf] ? kf : ko;
  return flowHead(dir, firstKind) + clauses.join('. ') + '. ' + futuresTail(kf, ko);
}

/** 두 주체를 한 문장으로 — '외인은 …하고, 기관은 …하고 있어요' (09:00 슬롯용) */
function compactActors(kf, ko) {
  const parts = [];
  if (kf && ACTOR_KINDS[kf]) parts.push(ACTOR_KINDS[kf].join('외인'));
  if (ko && ACTOR_KINDS[ko]) parts.push(ACTOR_KINDS[ko].join('기관'));
  if (!parts.length) return null;
  return parts.join(', ') + ' 있어요';
}

/* --------------------------------- 문장 --------------------------------- */
/* 수급 방향 4가지 × 지수 방향 3가지 → 대응 한 줄. 숫자가 없으면 그 항을 뺀다. */
function supplyStance(f, o) {
  const hasF = isNum(f);
  const hasO = isNum(o);
  if (!hasF && !hasO) return null;
  if (hasF && hasO) {
    if (f > 0 && o > 0) return 'both_buy';
    if (f < 0 && o < 0) return 'both_sell';
    if (f > 0 && o < 0) return 'foreign_buy';
    if (f < 0 && o > 0) return 'organ_buy';
    return 'mixed';
  }
  if (hasF) return f > 0 ? 'foreign_buy' : f < 0 ? 'foreign_sell' : 'mixed';
  return o > 0 ? 'organ_buy' : o < 0 ? 'organ_sell' : 'mixed';
}

const LINES = {
  both_buy_up: '외인과 기관이 같이 사고 있어요. 오르는 날은 추격매수보다 눌림에서 나눠 담는 쪽이 부담이 적어요.',
  both_buy_flat: '외인과 기관이 같이 사고 있어요. 지수는 아직 조용하니 힘이 붙는지 잠깐 지켜보세요.',
  both_buy_down: '지수는 밀리는데 외인·기관은 같이 사고 있어요. 급하게 팔기보다 지지선을 확인해 보세요.',
  both_sell_up: '지수는 오르는데 외인·기관은 같이 팔고 있어요. 반등이 약할 수 있으니 추격은 조심하세요.',
  both_sell_flat: '외인·기관이 같이 팔고 있어요. 새로 사기보다는 지켜보는 편이 편한 구간이에요.',
  both_sell_down: '외인·기관이 같이 팔고 지수도 약해요. 오늘은 새 매수보다 가진 종목의 손절선을 먼저 확인하세요.',
  foreign_buy_up: '외인은 사고 기관은 팔고 있어요. 힘이 엇갈리니 추격보다 지지 확인 후 대응이 좋아요.',
  foreign_buy_flat: '외인은 사고 기관은 팔고 있어요. 방향이 갈리는 날이라 급하게 움직이지 않는 편이 좋아요.',
  foreign_buy_down: '지수는 밀리지만 외인은 사고 있어요. 저점 매수 유입이 이어지는지 지켜보세요.',
  foreign_sell_up: '지수는 오르는데 외인은 팔고 있어요. 오른 종목의 차익 실현 물량인지 확인해 보세요.',
  foreign_sell_down: '외인이 팔고 지수도 약해요. 반등이 나와도 추격보다 한 번 더 확인하는 편이 안전해요.',
  organ_buy_up: '기관이 받쳐 주고 외인은 팔고 있어요. 지수가 버티는지 보면서 대응하세요.',
  organ_buy_flat: '기관은 사고 외인은 팔고 있어요. 수급이 엇갈려 방향이 뚜렷하지 않아요.',
  organ_buy_down: '지수는 약한데 기관은 사고 있어요. 낙폭이 큰 종목의 지지 여부만 확인해 보세요.',
  organ_sell_up: '지수는 오르는데 기관은 팔고 있어요. 상승분을 지키는지 확인하며 대응하세요.',
  organ_sell_down: '기관이 팔고 지수도 약해요. 오늘은 관망하거나 비중을 줄여 두는 편이 안전해요.',
  mixed_up: '수급이 엇갈려요. 지수가 올라도 힘이 한쪽으로 모이는지 확인하고 움직이세요.',
  mixed_flat: '수급 방향이 아직 뚜렷하지 않아요. 신호가 나올 때까지는 관망이 편해요.',
  mixed_down: '수급도 지수도 힘이 없어요. 오늘은 새로 사기보다 현금을 지키는 쪽이 편해요.',
  theme_up: '오늘 {theme} 쪽으로 돈이 몰리고 있어요. 테마 안에서도 대장만 보는 편이 안전해요.',
  theme_down: '{theme}가 약해요. 테마에 있던 종목은 지지선을 확인하고 대응하세요.',
};

function indexDir(kp, qp) {
  const v = isNum(kp) ? kp : isNum(qp) ? qp : null;
  if (v === null) return null;
  if (v > 0.05) return 'up';
  if (v < -0.05) return 'down';
  return 'flat';
}

/**
 * 정규장 슬롯(10:00~16:00) 대응 한 줄.
 *  지수 방향 + 수급 방향 조합 → 문장. 둘 다 없으면 null(문장을 만들지 않는다).
 *  · 선물 값(ff 외인 / fo 기관)이 같은 시각 것으로 있으면 현·선물을 함께 본 문장을 먼저 쓴다.
 *  · 없으면 예전처럼 현물만으로 만든다(같은 숫자 → 예전과 같은 문장).
 */
function regularLine(kp, qp, f, o, ff, fo) {
  const dir = indexDir(kp, qp);
  if (isNum(ff) || isNum(fo)) {
    const flow = futuresLine(kp, qp, f, o, ff, fo);
    if (flow) return flow;
  }
  const stance = supplyStance(f, o);
  if (dir && stance) {
    const key = stance + '_' + dir;
    if (LINES[key]) return LINES[key];
  }
  if (stance) {
    const key = stance + '_flat';
    if (LINES[key]) return LINES[key];
  }
  return null;
}

/* ------------------------------ pulse 조립 ------------------------------ */
/**
 * @param {object} c
 *  c.now       {date,hhmm,minutes,weekday}
 *  c.indices   [{key,price,changePct,status}]
 *  c.flow      indexHourlyFlow {date, slots:[{t,k,kp,q,qp,supply,m,...}]}
 *  c.supply    indexFlowSupply {date,at,basis,stale,kospi:{foreign,organ},kosdaq:{...},fut:{foreign,organ}}
 *  c.theme     {name, chg} | null   (그 시각 1위 테마)
 *  c.premarket {up,down,total,top:[{name,changePct}]} | null
 *  c.nightFutures {price, changePct} | null
 *  c.opening   {theme, themePct, leader, leaderPct, date} | null  (장전 주목 테마)
 *  c.marketNote 날짜/휴장 관련 안내 문자열 | null
 */
function buildPulse(c) {
  const now = c.now || {};
  const slot = currentSlot(now.minutes);
  const bundle = { slot: null, nextSlot: nextSlot(now.minutes) };

  if (!slot) {
    /* 08:00 전 — 아직 오늘 슬롯이 없다. 화면은 정적 파일의 직전 pulse 로 폴백한다. */
    return { ok: false, reason: 'before_first_slot', date: now.date, nextSlot: bundle.nextSlot };
  }

  const flowSlot = (() => {
    const flow = c.flow;
    if (!flow || flow.date !== now.date || !Array.isArray(flow.slots)) return null;
    return flow.slots.find((s) => s && s.t === slot.t && (isNum(s.k) || isNum(s.kp))) || null;
  })();

  const idxOf = (key) => {
    const list = Array.isArray(c.indices) ? c.indices : [];
    return list.find((x) => x && x.key === key) || null;
  };
  const kIdx = idxOf('KOSPI');
  const qIdx = idxOf('KOSDAQ');

  /* 지수 — 슬롯 값 우선, 없으면 현재 값(그때는 '지금' 이라고 밝힌다) */
  let kp = flowSlot ? flowSlot.kp : null;
  let qp = flowSlot ? flowSlot.qp : null;
  let kPrice = flowSlot ? flowSlot.k : null;
  let qPrice = flowSlot ? flowSlot.q : null;
  let indexAt = flowSlot && flowSlot.m ? flowSlot.m : slot.t;
  let indexIsNow = false;
  if (!isNum(kp) && kIdx) { kp = kIdx.changePct; kPrice = kIdx.price; indexIsNow = true; indexAt = now.hhmm; }
  if (!isNum(qp) && qIdx) { qp = qIdx.changePct; qPrice = qIdx.price; indexIsNow = true; }

  /* 수급 — 슬롯 누적 스냅샷 우선, 없으면 현재 누적(시각을 함께 적는다).
   * 선물(ff 외인 / fo 기관)은 **현물과 같은 시각·같은 스냅샷일 때만** 함께 쓴다 —
   * 슬롯 현물에 현재 선물을 붙이면 서로 다른 시각이 한 문장에 섞인다. */
  let f = null;
  let o = null;
  let ff = null;
  let fo = null;
  let supplyAt = null;
  let supplyBasis = null;
  let supplyFromSlot = false;
  if (flowSlot) {
    const sp = flowSlot.supply || {};
    const fs = [flowSlot.f, flowSlot.qf].filter(isNum);
    const os = [flowSlot.o, flowSlot.qo].filter(isNum);
    if (fs.length) f = fs.reduce((a, b) => a + b, 0);
    if (os.length) o = os.reduce((a, b) => a + b, 0);
    if (!fs.length && isNum(sp.foreign)) f = sp.foreign;
    if (!os.length && isNum(sp.organ)) o = sp.organ;
    if (isNum(flowSlot.ff)) ff = flowSlot.ff;
    else if (isNum(sp.futures)) ff = sp.futures;
    if (isNum(flowSlot.fo)) fo = flowSlot.fo;
    if (isNum(f) || isNum(o)) {
      supplyFromSlot = true;
      supplyAt = slot.t;
      supplyBasis = '현물 코스피+코스닥 누적';
    }
  }
  if (!isNum(f) && !isNum(o) && c.supply) {
    const sp = c.supply;
    /* 현물을 현재 스냅샷에서 가져오면, 슬롯에서 읽힌 선물은 버리고 같은 스냅샷의 선물만 쓴다 */
    ff = null;
    fo = null;
    const fs = [sp.kospi && sp.kospi.foreign, sp.kosdaq && sp.kosdaq.foreign].filter(isNum);
    const os = [sp.kospi && sp.kospi.organ, sp.kosdaq && sp.kosdaq.organ].filter(isNum);
    if (fs.length) f = fs.reduce((a, b) => a + b, 0);
    if (os.length) o = os.reduce((a, b) => a + b, 0);
    if (isNum(f) || isNum(o)) {
      supplyAt = sp.stale ? `${sp.date} 확정` : `${sp.at || now.hhmm} 누적`;
      supplyBasis = sp.stale ? '직전 거래일 확정 수급' : '현물 코스피+코스닥 누적(장중 잠정)';
      /* 선물도 '현물을 가져온 그 스냅샷'의 값만 쓴다 */
      if (sp.fut) {
        if (isNum(sp.fut.foreign)) ff = sp.fut.foreign;
        if (isNum(sp.fut.organ)) fo = sp.fut.organ;
      }
    }
  }

  const theme = c.theme && c.theme.name ? c.theme : null;
  const phase = slot.phase;
  const isPre = phase === 'premarket';
  const facts = [];

  /* 지수 — 프리마켓(08:00)에는 정규장 지수가 아직 0.00%라 넣지 않는다(슬롯 값이 있을 때만) */
  if ((isNum(kp) || isNum(qp)) && !(isPre && indexIsNow) && !(isPre && !flowSlot)) {
    const bits = [];
    if (isNum(kp)) bits.push('코스피 ' + pctText(kp) + (isNum(kPrice) ? ` (${thousands(kPrice)})` : ''));
    if (isNum(qp)) bits.push('코스닥 ' + pctText(qp) + (isNum(qPrice) ? ` (${thousands(qPrice)})` : ''));
    facts.push({
      key: 'index',
      label: '지수',
      value: bits.join(' · '),
      tone: toneOf(isNum(kp) ? kp : qp),
      sub: indexIsNow ? `지금 ${indexAt}` : `${slot.t} 기준`,
    });
  }
  if ((isNum(f) || isNum(o)) && !(isPre && !supplyFromSlot)) {
    const parts = [];
    if (isNum(f)) parts.push('외인 ' + eokText(f));
    if (isNum(o)) parts.push('기관 ' + eokText(o));
    facts.push({
      key: 'supply',
      label: '현물',
      value: parts.join(' · '),
      tone: toneOf(isNum(f) ? f : o),
      sub: supplyBasis ? `${supplyAt || now.hhmm} · ${supplyBasis}` : supplyAt || now.hhmm,
    });
  }
  /* 코스피200 선물 수급 — 현물과 같은 시각 값일 때만 적는다(없으면 그 항을 빼는 원칙 그대로) */
  if ((isNum(ff) || isNum(fo)) && !(isPre && !supplyFromSlot)) {
    const parts = [];
    if (isNum(ff)) parts.push('외인 ' + eokText(ff));
    if (isNum(fo)) parts.push('기관 ' + eokText(fo));
    facts.push({
      key: 'futures',
      label: '선물',
      value: parts.join(' · '),
      tone: toneOf(isNum(ff) ? ff : fo),
      sub: `${supplyAt || now.hhmm} · 코스피200 선물 누적`,
    });
  }
  if (theme) {
    facts.push({
      key: 'theme',
      label: '주도 테마',
      value: theme.name + (isNum(theme.chg) ? ' ' + pctText(theme.chg) : ''),
      tone: toneOf(theme.chg),
      sub: `${slot.t} 기준 1위`,
    });
  }

  /* 슬롯별 고유 사실 — 프리마켓·애프터는 지수 대신 그 시간대 데이터를 쓴다 */
  let line = null;

  if (phase === 'premarket' || phase === 'open') {
    const pm = c.premarket;
    /* 08:00~08:50 프리마켓 값 — 09:00 이후에는 같은 주소가 정규장 값을 줄 수 있어 세션이 PRE_MARKET 일 때만 적는다 */
    const pmOk = pm && (pm.session === 'PRE_MARKET' || !pm.session);
    if (pmOk && (isNum(pm.up) || isNum(pm.down))) {
      facts.unshift({
        key: 'premarket',
        label: 'NXT 프리마켓',
        value: `상승 ${pm.up || 0} · 하락 ${pm.down || 0}${pm.total ? ' / ' + pm.total + '종목' : ''}`,
        tone: (pm.up || 0) > (pm.down || 0) ? 'up' : (pm.up || 0) < (pm.down || 0) ? 'down' : 'flat',
        sub: ((pm.basis ? pm.basis + ' ' : '') + (now.hhmm + ' 체결')) +
          ((pm.top && pm.top.length)
            ? ' · ' + pm.top.slice(0, 2).map((x) => x.name + ' ' + pctText(x.changePct)).join(' · ')
            : ''),
      });
    }
    if (c.nightFutures && isNum(c.nightFutures.changePct)) {
      facts.push({
        key: 'night',
        label: '야간선물',
        value: pctText(c.nightFutures.changePct) + (isNum(c.nightFutures.price) ? ` (${c.nightFutures.price.toFixed(2)})` : ''),
        tone: toneOf(c.nightFutures.changePct),
        sub: '코스피200 근월물 · KIS',
      });
    }
    const op = c.opening;
    if (op && (op.theme || op.leader)) {
      facts.push({
        key: 'opening',
        label: '장전 주목',
        value: op.theme
          ? `${op.theme}${isNum(op.themePct) ? ' ' + pctText(op.themePct) : ''}`
          : `${op.leader}${isNum(op.leaderPct) ? ' ' + pctText(op.leaderPct) : ''}`,
        tone: toneOf(isNum(op.themePct) ? op.themePct : op.leaderPct),
        sub: op.date ? `전일(${op.date}) 1위 테마 · 상위 5종목 평균` : '전일 강세 기준',
      });
    }
  } else if (phase === 'after' || phase === 'nxt_close') {
    const pm = c.premarket;
    if (pm && (pm.session === 'AFTER_MARKET' || !pm.session) && (isNum(pm.up) || isNum(pm.down))) {
      facts.push({
        key: 'premarket',
        label: 'NXT 애프터',
        value: `상승 ${pm.up || 0} · 하락 ${pm.down || 0}${pm.total ? ' / ' + pm.total + '종목' : ''}`,
        tone: (pm.up || 0) > (pm.down || 0) ? 'up' : (pm.up || 0) < (pm.down || 0) ? 'down' : 'flat',
        sub: (pm.basis ? pm.basis + ' ' : '') + now.hhmm + ' 체결',
      });
    }
  }

  /* ------- 대응 한 줄 ------- */
  if (phase === 'premarket') {
    const pm = c.premarket;
    const bits = [];
    if (pm && pm.top && pm.top.length) {
      const t0 = pm.top[0];
      bits.push(`프리마켓은 ${t0.name} 같은 종목이 ${isNum(t0.changePct) ? pctText(t0.changePct) : '강하게'} 움직이고 있어요`);
    } else if (pm && isNum(pm.up) && isNum(pm.down)) {
      bits.push(`프리마켓(NXT)은 상승 ${pm.up} · 하락 ${pm.down}으로 ${pm.up > pm.down ? '사는 쪽' : pm.down > pm.up ? '파는 쪽' : '엇갈린'} 분위기예요`);
    }
    if (c.nightFutures && isNum(c.nightFutures.changePct)) {
      bits.push(`야간선물은 ${pctText(c.nightFutures.changePct)}로 마감했어요`);
    }
    if (c.opening && (c.opening.theme || c.opening.leader)) {
      /* 이름과 등락률을 같은 대상으로 맞춘다 — 테마 이름이 없으면 대장의 등락률을 쓴다 */
      const nm = c.opening.theme || c.opening.leader;
      const pv = c.opening.theme
        ? (isNum(c.opening.themePct) ? c.opening.themePct : c.opening.leaderPct)
        : c.opening.leaderPct;
      bits.push(`어제 강했던 ${nm}${isNum(pv) ? '(' + pctText(pv) + ')' : ''}가 오늘도 이어지는지가 첫 관전 포인트예요`);
    }
    if (bits.length) {
      line = bits.slice(0, 2).join('. ') + '. 9시 시초가가 크게 벌어지면 추격보다 9시 30분 눌림을 보세요.';
    } else {
      line = '프리마켓 데이터가 아직 없어요. 9시 개장 뒤 지수와 수급을 보고 대응하세요.';
    }
  } else if (phase === 'open') {
    const dir = indexDir(kp, qp);
    const stance = supplyStance(f, o);
    const kf = isNum(ff) ? actorStance(f, ff) : null;
    const ko = isNum(fo) ? actorStance(o, fo) : null;
    const flowTxt = (kf || ko) ? compactActors(kf, ko) : null;
    const head = dir === 'up'
      ? '장이 오르며 출발했어요'
      : dir === 'down'
        ? '장이 밀리며 출발했어요'
        : '장이 보합권에서 출발했어요';
    const bits = [head];
    /* 09:00 슬롯은 '장전 주목 테마 → 개장 초 수급'이 이어지는지가 핵심이라 그 두 가지를 문장에 넣는다 */
    const op = c.opening;
    if (op && (op.theme || op.leader)) {
      const nm = op.theme || op.leader;
      const pv = op.theme ? (isNum(op.themePct) ? op.themePct : op.leaderPct) : op.leaderPct;
      bits.push(`어제 강했던 ${nm}${isNum(pv) ? '(' + pctText(pv) + ')' : ''}가 오늘도 이어지는지가 첫 관전 포인트예요`);
    }
    if (flowTxt) {
      /* 현·선물이 엇갈리는지에 따라 대응이 달라진다(현물만 보고 추격하지 않게).
       * 대응은 flowTxt 와 한 덩어리로 묶는다 — 3문장 상한에 밀려 대응이 잘리지 않게. */
      const crossed = [kf, ko].some((x) => x === 'arb_sell' || x === 'cushion_buy' || x === 'spot_hedge_buy' || x === 'spot_hedge_sell');
      bits.push(flowTxt + (crossed
        ? '. 현물과 선물이 엇갈리면 시초가 추격보다 눌림과 지수를 함께 확인하세요'
        : '. 현·선물이 같은 방향이면 9시 30분까지 눌림에서 나누는 편이 안전해요'));
    } else if (stance === 'both_buy') bits.push('외인·기관이 같이 사는 흐름이면 시초가 추격보다 눌림에서 나누는 편이 안전해요');
    else if (stance === 'both_sell') bits.push('외인·기관이 같이 팔면 반등이 나와도 추격하지 마세요');
    else if (stance) bits.push('수급이 엇갈리니 9시 30분까지 눌림과 지지를 확인하고 움직이세요');
    else bits.push('시초가 추격보다 9시 30분까지 눌림이 오는지 보는 편이 안전해요');
    line = bits.slice(0, 3).join('. ') + '.';
  } else if (phase === 'after' || phase === 'nxt_close') {
    const dir = indexDir(kp, qp);
    const head = dir === 'up' ? '정규장은 상승으로 마쳤어요' : dir === 'down' ? '정규장은 하락으로 마쳤어요' : '정규장은 보합권이었어요';
    const parts = [head];
    if (isNum(f) || isNum(o)) {
      const bits = [];
      if (isNum(f)) bits.push('외인 ' + eokText(f));
      if (isNum(o)) bits.push('기관 ' + eokText(o));
      let supTxt = `수급은 ${bits.join(' · ')}`;
      const fb = [];
      if (isNum(ff)) fb.push('외인 ' + eokText(ff));
      if (isNum(fo)) fb.push('기관 ' + eokText(fo));
      if (fb.length) supTxt += ` (선물 ${fb.join(' · ')})`;
      parts.push(supTxt);
    }
    parts.push(phase === 'after'
      ? '애프터마켓(NXT)에서 더 움직이는 종목은 내일 시초의 힌트가 돼요. 오늘 밤 재료를 확인하세요'
      : 'NXT 마감까지 온 흐름은 내일 08:00 프리마켓에서 다시 확인하세요');
    line = parts.join('. ').replace(/\.+$/, '') + '.';
    if (!dir) line = parts.slice(1).join('. ') + '.';
  } else {
    line = regularLine(kp, qp, f, o, ff, fo);
    if (!line && theme) {
      line = (theme.chg > 0 ? LINES.theme_up : LINES.theme_down).replace('{theme}', theme.name);
    }
    if (!line) line = '아직 이 시간대 실측 숫자를 받지 못했어요. 잠시 뒤 새로고침해 주세요.';
  }

  const hasNumbers = facts.some((x) => x && x.value);
  if (!hasNumbers) {
    return { ok: false, reason: 'no_numbers', date: now.date, slot: slot.t, nextSlot: bundle.nextSlot };
  }

  return {
    ok: true,
    date: now.date,
    slot: slot.t,
    phase,
    tag: slot.tag || '',
    title: `🕐 ${slot.t} 시장 한줄 요약`,
    facts,
    line,
    updatedAt: now.hhmm,
    nextSlot: bundle.nextSlot,
    sources: {
      index: indexIsNow ? 'naver-polling(현재)' : 'naver-minute(슬롯 종가)',
      supply: supplyBasis || 'naver-trend',
      theme: theme ? 'tabs-timeline' : null,
      premarket: c.premarket ? 'naver-nxt' : null,
      nightFutures: c.nightFutures ? 'kis-futures(CM)' : null,
      opening: c.opening ? c.opening.source || 'opening-picks' : null,
    },
    note: c.marketNote || null,
  };
}

module.exports = {
  SLOTS,
  currentSlot,
  nextSlot,
  buildPulse,
  regularLine,
  supplyStance,
  actorStance,
  futuresLine,
  compactActors,
  ARB_RATIO,
  _internal: { pctText, eokText, toneOf },
};
