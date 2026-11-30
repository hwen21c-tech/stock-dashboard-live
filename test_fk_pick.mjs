#!/usr/bin/env node
/**
 * F존 후보 선정 단위 테스트 (네트워크 없음) — 2026-11-27 신설 · 2026-11-30 갱신
 *   node test_fk_pick.mjs
 *
 * 실제 데이터: `public/data/last-dynamic-themes.json`(직전 거래일 강세 테마 스냅샷)을 그대로 쓴다.
 *   스냅샷은 날마다 내용이 바뀌므로 종목 이름을 박아 두지 않고 '규칙'로 검사한다.
 *
 * 검증
 *   ① 전일 강세주 : 대장·부대장 규칙(상승률 +5%↑ · 테마 +1%↑ · 테마 4개 · 대장주 중복 테마 건너뛰기)
 *   ② 전일 300억 필터 : 대장이 아니면 상한가이거나 대금 300억↑만 (2026-11-27 사용자 지시)
 *   ③ F존 대금·주가 하한 : 대장 포함 전 후보가 대금 100억↑ · 주가 1,000원↑ (2026-11-30 사용자 지시)
 *                          → 대금 100억 미만 동전주(크라우드웍스·큐리언트)가 빠지고 근거가 남는다
 *   ④ 오늘 섹션 : 같은 하한이 적용되고, 하한에 걸린 대장 자리는 그 테마의 다음 종목이 이어받는다
 *   ⑤ 햄버거 후보 : hamCandidates 도 F존과 같은 하한(대금 100억↑ · 주가 1,000원↑)을 쓴다 (2026-11-30)
 *                          → 동전주·저대금 대장이 빠지고 floorDropped 에 근거가 남는다
 *   ⑥ 회귀 : 하한 opts 를 주지 않는 호출은 예전 규칙 그대로 · 코드 중복 0 · 분봉 예산
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const tabs = require('./api/tabs-live.js');
const { fkPickLeaders, hamCandidates, FK_RULES, HAM_RULES } = tabs;

let pass = 0;
let fail = 0;
const results = [];
function check(label, cond, detail) {
  results.push({ label, ok: Boolean(cond), detail });
  if (cond) pass += 1;
  else fail += 1;
  console.log(`${cond ? '✅' : '❌'} ${label}${detail ? `  → ${detail}` : ''}`);
}

const FLOOR = { minValueEok: FK_RULES.minValueEok, minPrice: FK_RULES.minPrice };

/* ---------------- 1) 직전 거래일 마감 스냅샷 → 전일 강세주 ---------------- */
const doc = require('./public/data/last-dynamic-themes.json');
const prevRows = [];
let rk = 0;
const rankByTheme = new Map();
doc.themes.forEach((t) => {
  const pct = Number(t.avgPct);
  if (!(pct >= FK_RULES.minThemePct)) return;
  (t.stocks || []).forEach((s) => {
    prevRows.push({
      code: s.code,
      name: s.name,
      changePct: s.changePct,
      value: s.value,
      valueText: s.valueText || null,
      price: s.price,
      themeName: t.name,
      themeRank: t.rank,
      themePct: pct,
    });
  });
});
prevRows.forEach((r) => {
  if (!rankByTheme.has(r.themeName)) rankByTheme.set(r.themeName, (rk += 1));
  r.themeRank = r.themeRank || rankByTheme.get(r.themeName);
});

const used = new Set();
const prevPick = fkPickLeaders(prevRows, used, {
  deputyMinEok: FK_RULES.prevDeputyMinEok,
  minValueEok: FK_RULES.minValueEok,
  minPrice: FK_RULES.minPrice,
});
const prevNames = prevPick.items.map((x) => x.name);
const prevThemeNames = prevPick.themes.map((t) => t.name);
console.log(`\n▶ 전일 강세주 (${doc.asOfDate || '?'} 스냅샷 · 테마 평균 +${FK_RULES.minThemePct}%↑)`);
prevPick.items.forEach((x) =>
  console.log(`   ${x.role} ${x.name} (${x.code}) · ${x.themeName.split('(')[0]} · ${x.pct}% · ${x.valueEok}억 · ${x.quotePrice}원`),
);
console.log(`   테마: ${prevThemeNames.join(' | ') || '없음'}`);
console.log(`   건너뜀: ${prevPick.skipped.map((s) => `${s.name}(${s.reason})`).join(' · ') || '없음'}`);
console.log(`   하한 제외: ${prevPick.floorDropped.map((s) => `${s.name} ${s.valueEok}억·${s.price}원(${s.reason})`).join(' · ') || '없음'}`);

check('전일 후보 1종목 이상', prevPick.items.length > 0, `${prevPick.items.length}종목`);
check(
  `서로 다른 테마 ${FK_RULES.themeTop}개 이하 · 테마 중복 없음`,
  prevThemeNames.length <= FK_RULES.themeTop && new Set(prevThemeNames).size === prevThemeNames.length,
  `${prevThemeNames.length}테마 / ${prevPick.items.length}종목`,
);
check('종목 코드 중복 0', new Set(prevPick.items.map((x) => x.code)).size === prevPick.items.length, prevPick.items.map((x) => x.code).join(','));
check(
  '테마당 대장(상승률 1위)·부대장(대금 1위) 역할 유지',
  prevPick.themes.every((t) => {
    const mine = prevPick.items.filter((x) => x.themeName === t.name);
    return mine.length <= 2 && mine.filter((x) => x.role === '대장').length === 1;
  }),
  prevPick.items.map((x) => `${x.role}:${x.name}`).join(' · '),
);
check(
  `상승률 +${FK_RULES.minStockPct}% 게이트 유지 (전 후보 pct ≥ ${FK_RULES.minStockPct})`,
  prevPick.items.every((x) => x.pct >= FK_RULES.minStockPct),
  prevPick.items.map((x) => `${x.name} ${x.pct}%`).join(' · '),
);
check(
  '대장(상승률 1위)은 그 테마에서 실제 상승률 1위',
  prevPick.themes.every((t) => {
    const mine = prevPick.items.filter((x) => x.themeName === t.name);
    const leader = mine.find((x) => x.role === '대장');
    const pool = prevRows.filter((r) => r.themeName === t.name && r.code !== leader.code
      && Number(r.changePct) >= FK_RULES.minStockPct && Number(r.changePct) <= FK_RULES.maxPct
      && Number(r.value) >= FK_RULES.minValueEok * 1e8 && Number(r.price) >= FK_RULES.minPrice
      && !used.has(r.code));
    return !pool.some((r) => Number(r.changePct) > Number(leader.pct));
  }),
  prevPick.themes.map((t) => t.name.split('(')[0]).join(' · '),
);

/* ---- 2026-11-27 전일 강세주 300억 필터 (그대로 유지) ---- */
const prevDeputies = prevPick.items.filter((x) => x.role === '부대장');
check(
  `전일 부대장은 상한가이거나 대금 ${FK_RULES.prevDeputyMinEok}억↑만`,
  prevDeputies.every((x) => x.valueEok >= FK_RULES.prevDeputyMinEok || x.pct >= FK_RULES.limitUpPct),
  prevDeputies.map((x) => `${x.name} ${x.valueEok}억`).join(' · ') || '없음',
);
check(
  `전일 비대장·비상한가 ${FK_RULES.prevDeputyMinEok}억 미만 0건`,
  prevPick.items.filter((x) => x.role !== '대장' && x.pct < FK_RULES.limitUpPct && !(x.valueEok >= FK_RULES.prevDeputyMinEok)).length === 0,
  prevPick.items.map((x) => `${x.role === '대장' ? '👑' : '💰'}${x.name} ${x.valueEok}억`).join(' · '),
);
check(
  '뺀 부대장은 deputyDropped 에 이름·대금과 함께 남는다(각주 근거)',
  prevPick.deputyDropped.every((x) => x && x.name && x.valueEok !== null),
  prevPick.deputyDropped.map((x) => `${x.name} ${x.valueEok}억`).join(' · ') || '없음',
);

/* ---- 2026-11-30 F존 대금 100억↑ · 주가 1,000원↑ (대장 포함) ---- */
check(
  `전일 후보 전원 대금 ${FK_RULES.minValueEok}억↑ · 주가 ${FK_RULES.minPrice}원↑ (대장 포함)`,
  prevPick.items.every((x) => x.valueEok >= FK_RULES.minValueEok && x.quotePrice >= FK_RULES.minPrice),
  prevPick.items.map((x) => `${x.name} ${x.valueEok}억·${x.quotePrice}원`).join(' · '),
);
check(
  '대금 100억 미만 대장(크라우드웍스 73억 · 큐리언트 76억)은 후보에서 빠졌다',
  !prevNames.includes('크라우드웍스') && !prevNames.includes('큐리언트'),
  prevNames.join(', ') || '없음',
);
const floorNames = [...new Set(prevPick.floorDropped.map((x) => x.name))];
check(
  '빠진 종목은 floorDropped 에 대금·주가·사유와 함께 남는다(각주 근거)',
  floorNames.includes('크라우드웍스') && floorNames.includes('큐리언트')
    && prevPick.floorDropped.every((x) => x.name && x.price !== null && x.valueEok !== null && ['value', 'price', 'value_price'].includes(x.reason)),
  prevPick.floorDropped.map((x) => `${x.name} ${x.valueEok}억·${x.price}원(${x.reason})`).join(' · '),
);
check(
  '동전주 판정 사유 구분 — 크라우드웍스는 대금·주가 둘 다, 큐리언트는 대금',
  prevPick.floorDropped.some((x) => x.name === '크라우드웍스' && x.reason === 'value_price')
    && prevPick.floorDropped.some((x) => x.name === '큐리언트' && x.reason === 'value'),
  prevPick.floorDropped.filter((x) => x.name === '크라우드웍스' || x.name === '큐리언트').map((x) => `${x.name}:${x.reason}`).join(' · '),
);

/* ---------------- 2) 오늘 강세주 — 같은 하한 + 전일 used 이어받기 ---------------- */
const todayRows = [
  /* 1번 테마: 대장이 동전주(970원) → 하한에서 빠지고 다음 종목이 대장이 된다 */
  { code: '3010', name: '동전주대장', changePct: 29.9, value: 73e8, price: 970, themeName: '테마1', themeRank: 2 },
  { code: '3020', name: '테마1둘째', changePct: 12.0, value: 250e8, price: 8500, themeName: '테마1', themeRank: 2 },
  { code: '3030', name: '테마1부대장', changePct: 6.0, value: 400e8, price: 12000, themeName: '테마1', themeRank: 2 },
  /* 2번 테마: 대장은 정상, 부대장이 대금 37억 → 부대장만 빠진다 */
  { code: '3040', name: '테마2대장', changePct: 10.9, value: 300e8, price: 58500, themeName: '테마2', themeRank: 3 },
  { code: '3050', name: '테마2부대장', changePct: 7.0, value: 37e8, price: 21000, themeName: '테마2', themeRank: 3 },
  /* 3번 테마: 전부 하한 미달 → 테마 자체가 사라진다 */
  { code: '3060', name: '테마3대장', changePct: 15.0, value: 50e8, price: 800, themeName: '테마3', themeRank: 4 },
  { code: '3070', name: '테마3둘째', changePct: 9.0, value: 40e8, price: 5200, themeName: '테마3', themeRank: 4 },
  /* 전일에서 이미 뽑힌 대장이 있는 테마 → 대장주 중복으로 건너뛴다 */
  { code: prevPick.items[0] ? prevPick.items[0].code : '3080', name: prevPick.items[0] ? prevPick.items[0].name : '중복대장', changePct: 11.5, value: 500e8, price: 20000, themeName: '테마4(중복)', themeRank: 5 },
  { code: '3090', name: '테마4둘째', changePct: 8.0, value: 150e8, price: 9000, themeName: '테마4(중복)', themeRank: 5 },
];
const todayPick = fkPickLeaders(todayRows, new Set(prevPick.items.map((x) => x.code)), FLOOR);
const todayNames = todayPick.items.map((x) => x.name);
console.log('\n▶ 오늘 강세주 (하한 검증용 합성 + 전일 used 이어받음)');
todayPick.items.forEach((x) => console.log(`   ${x.role} ${x.name} · ${x.themeName} · ${x.pct}% · ${x.valueEok}억 · ${x.quotePrice}원`));
console.log(`   하한 제외: ${todayPick.floorDropped.map((s) => `${s.name}(${s.reason})`).join(' · ') || '없음'}`);

check(
  `오늘 후보 전원 대금 ${FK_RULES.minValueEok}억↑ · 주가 ${FK_RULES.minPrice}원↑`,
  todayPick.items.every((x) => x.valueEok >= FK_RULES.minValueEok && x.quotePrice >= FK_RULES.minPrice),
  todayNames.join(', ') || '없음',
);
check('동전주 대장(970원·73억)은 빠지고 테마1 둘째가 대장이 된다',
  !todayNames.includes('동전주대장') && todayPick.items.some((x) => x.name === '테마1둘째' && x.role === '대장'),
  todayPick.items.filter((x) => x.themeName === '테마1').map((x) => `${x.role}:${x.name}`).join(' · ') || '없음');
check('대금 37억 부대장은 빠지고 테마2는 대장 1종목만',
  !todayNames.includes('테마2부대장') && todayPick.items.filter((x) => x.themeName === '테마2').length === 1,
  todayPick.items.filter((x) => x.themeName === '테마2').map((x) => `${x.role}:${x.name} ${x.valueEok}억`).join(' · ') || '없음');
check('하한 미달만 있는 테마3은 통째로 사라진다', !todayPick.themes.some((t) => t.name === '테마3'), todayPick.themes.map((t) => t.name).join(' · ') || '없음');
const todayFloorNames = todayPick.floorDropped.map((x) => x.name).sort().join(', ');
check(
  '빠진 오늘 후보 4종목이 floorDropped 에 남는다',
  todayFloorNames === ['동전주대장', '테마2부대장', '테마3대장', '테마3둘째'].sort().join(', '),
  todayFloorNames,
);
check('오늘 후보가 전일 후보와 겹치지 않음', todayPick.items.every((x) => !prevPick.items.some((p) => p.code === x.code)), todayNames.join(', '));
check('오늘 섹션도 대장주가 이미 뽑힌 테마는 건너뜀', todayPick.skipped.some((s) => s.reason === 'leader_taken'), todayPick.skipped.map((s) => `${s.name}(${s.reason})`).join(' · ') || '없음');

/* ---------------- 3) 회귀: 하한 opts 없으면 예전 그대로 / 대금 300억↑ 테마 우선 ---------------- */
const synthPrev = [
  { code: 'D1', name: '대장D', changePct: 12.0, value: 120e8, price: 5000, themeName: '테마D', themeRank: 1, themePct: 6 },
  { code: 'D2', name: '부대장D', changePct: 7.0, value: 350e8, price: 9000, themeName: '테마D', themeRank: 1, themePct: 6 },
  { code: 'E1', name: '대장E', changePct: 15.0, value: 40e8, price: 3000, themeName: '테마E', themeRank: 2, themePct: 5 },
  { code: 'E2', name: '부대장E', changePct: 6.0, value: 90e8, price: 7000, themeName: '테마E', themeRank: 2, themePct: 5 },
  { code: 'F1', name: '대장F(상한가)', changePct: 29.95, value: 30e8, price: 2000, themeName: '테마F', themeRank: 3, themePct: 4 },
  { code: 'F2', name: '부대장F(상한가)', changePct: 29.9, value: 40e8, price: 2100, themeName: '테마F', themeRank: 3, themePct: 4 },
  { code: 'G1', name: '대장G', changePct: 10.0, value: 20e8, price: 4000, themeName: '테마G', themeRank: 4, themePct: 3 },
  { code: 'G2', name: '부대장G', changePct: 6.0, value: 320e8, price: 8000, themeName: '테마G', themeRank: 4, themePct: 3 },
];
const noFloor = fkPickLeaders(synthPrev, new Set(), { deputyMinEok: FK_RULES.prevDeputyMinEok });
const noFloorNames = noFloor.items.map((x) => x.name);
check('하한 opts 없이 부르면(하한 없는 호출) 기존 규칙 그대로 — 40억 대장 유지', noFloorNames.includes('대장E'), noFloorNames.join(', '));
check('하한 opts 없이는 floorDropped 가 비어 있다(다른 화면에 영향 0)', noFloor.floorDropped.length === 0, String(noFloor.floorDropped.length));
check('부대장 90억·비상한가는 300억 필터로 제외', !noFloorNames.includes('부대장E'), noFloorNames.join(', '));
check('상한가 부대장은 40억이어도 유지(같은 테마 상한가 2종)', noFloorNames.includes('부대장F(상한가)'), noFloorNames.join(', '));

const withFloor = fkPickLeaders(synthPrev, new Set(), { deputyMinEok: FK_RULES.prevDeputyMinEok, ...FLOOR });
const withFloorNames = withFloor.items.map((x) => x.name);
check('하한 opts 를 주면 30~40억 대장(대장F·대장G)도 빠진다', !withFloorNames.includes('대장F(상한가)') && !withFloorNames.includes('대장G'), withFloorNames.join(', '));
check('하한 opts 를 줘도 120억 대장·350억 부대장은 유지', withFloorNames.includes('대장D') && withFloorNames.includes('부대장D'), withFloorNames.join(', '));

const synthDup = [
  { code: 'A1', name: '대장A', changePct: 29.9, value: 400e8, price: 5000, themeName: '테마A', themeRank: 1, themePct: 9.0 },
  { code: 'A2', name: '부대장A', changePct: 8.0, value: 120e8, price: 6000, themeName: '테마A', themeRank: 1, themePct: 9.0 },
  { code: 'A1', name: '대장A', changePct: 29.9, value: 400e8, price: 5000, themeName: '테마A-중복', themeRank: 2, themePct: 8.5 },
  { code: 'B1', name: '대장B', changePct: 12.0, value: 500e8, price: 5000, themeName: '테마B', themeRank: 3, themePct: 6.0 },
  { code: 'C1', name: '대장C', changePct: 11.0, value: 150e8, price: 5000, themeName: '테마C', themeRank: 4, themePct: 5.0 },
];
const synPick = fkPickLeaders(synthDup, new Set(), FLOOR);
const synThemes = synPick.themes.map((t) => t.name);
check('합성: 대장주 중복 테마는 1회만 채택', synThemes.filter((n) => /테마A/.test(n)).length === 1, synThemes.join(' > '));
check('합성: 300억↑ 테마(B)가 등락률 1위 소형 테마(C)보다 앞', synThemes.indexOf('테마B') >= 0 && synThemes.indexOf('테마B') < synThemes.indexOf('테마C'), synThemes.join(' > '));

/* ---------------- 5) 🍔 불개미 햄버거 후보 — F존과 같은 하한 (2026-11-30) ---------------- */
const hamRows = [
  /* 테마R: 대장이 동전주(800원) → 하한에서 빠지고 둘째가 대장이 된다 */
  { code: 'H1', name: '햄동전대장', changePct: 29.9, value: 300e8, price: 800, themeName: '테마R', themeRank: 1 },
  { code: 'H2', name: '햄R둘째', changePct: 12.5, value: 250e8, price: 12000, themeName: '테마R', themeRank: 1 },
  { code: 'H3', name: '햄R부대장', changePct: 6.5, value: 400e8, price: 15000, themeName: '테마R', themeRank: 1 },
  /* 테마S: 대장은 정상(150억·5,000원), 부대장은 대금 45억·주가 900원 → 부대장만 빠진다 */
  { code: 'H4', name: '햄S대장', changePct: 18.0, value: 150e8, price: 5000, themeName: '테마S', themeRank: 2 },
  { code: 'H5', name: '햄S부대장', changePct: 7.5, value: 45e8, price: 900, themeName: '테마S', themeRank: 2 },
  /* 테마T: 전부 하한 미달 → 테마 자체가 후보에서 사라진다 */
  { code: 'H6', name: '햄T대장', changePct: 14.0, value: 60e8, price: 2500, themeName: '테마T', themeRank: 3 },
  { code: 'H7', name: '햄T둘째', changePct: 9.0, value: 25e8, price: 4000, themeName: '테마T', themeRank: 3 },
];
const hamPick = hamCandidates(hamRows);
const hamNames = hamPick.items.map((x) => x.name);
console.log('\n▶ 🍔 햄버거 후보 (하한 검증용 합성 · F존과 같은 잣대)');
hamPick.items.forEach((x) => console.log(`   ${x.role} ${x.name} · ${x.themeName} · ${x.pct}% · ${x.valueEok}억 · ${x.quotePrice}원`));
console.log(`   하한 제외: ${hamPick.floorDropped.map((s) => `${s.name} ${s.valueEok}억·${s.price}원(${s.reason})`).join(' · ') || '없음'}`);

check(
  '햄버거 하한 값은 F존(FK_RULES)과 같은 100억·1,000원',
  HAM_RULES.minValueEok === FK_RULES.minValueEok && HAM_RULES.minPrice === FK_RULES.minPrice,
  `ham ${HAM_RULES.minValueEok}억·${HAM_RULES.minPrice}원 / fk ${FK_RULES.minValueEok}억·${FK_RULES.minPrice}원`,
);
check(
  `햄버거 후보 전원 대금 ${HAM_RULES.minValueEok}억↑ · 주가 ${HAM_RULES.minPrice}원↑ (대장 포함)`,
  hamPick.items.length > 0 && hamPick.items.every((x) => x.valueEok >= HAM_RULES.minValueEok && x.quotePrice >= HAM_RULES.minPrice),
  hamPick.items.map((x) => `${x.name} ${x.valueEok}억·${x.quotePrice}원`).join(' · ') || '없음',
);
check(
  '햄버거 동전주 대장(800원·300억)은 빠지고 테마R 둘째가 대장이 된다',
  !hamNames.includes('햄동전대장') && hamPick.items.some((x) => x.name === '햄R둘째' && x.role === '대장'),
  hamPick.items.filter((x) => x.themeName === '테마R').map((x) => `${x.role}:${x.name}`).join(' · ') || '없음',
);
check(
  '햄버거 대금 45억·900원 부대장은 빠지고 테마S는 대장 1종목만',
  !hamNames.includes('햄S부대장') && hamPick.items.filter((x) => x.themeName === '테마S').length === 1,
  hamPick.items.filter((x) => x.themeName === '테마S').map((x) => `${x.role}:${x.name}`).join(' · ') || '없음',
);
check(
  '햄버거 하한 미달만 있는 테마T는 통째로 사라진다',
  !hamPick.themes.some((t) => t.name === '테마T') && hamPick.floorDropped.some((x) => x.themeName === '테마T'),
  hamPick.themes.map((t) => t.name).join(' · ') || '없음',
);
check(
  '햄버거에서 빠진 종목은 floorDropped 에 대금·주가·사유와 함께 남는다(검증·보고 근거)',
  ['햄동전대장', '햄S부대장', '햄T대장', '햄T둘째'].every((n) => hamPick.floorDropped.some((x) => x.name === n))
    && hamPick.floorDropped.every((x) => x.valueEok !== null && x.price !== null && ['value', 'price', 'value_price'].includes(x.reason)),
  hamPick.floorDropped.map((x) => `${x.name} ${x.valueEok}억·${x.price}원(${x.reason})`).join(' · ') || '없음',
);
check(
  `햄버거 후보는 ${HAM_RULES.maxCodes}종목 이내(분봉 조회 예산 유지)`,
  hamPick.items.length <= HAM_RULES.maxCodes,
  `${hamPick.items.length}종목`,
);

/* ---------------- 4) 회귀: 후보 없음·이상치·분봉 예산 ---------------- */
check('후보 없음 → 빈 배열(가짜 후보 생성 없음)', fkPickLeaders([], new Set(), FLOOR).items.length === 0);
check('+100% 초과 이상치 제외', fkPickLeaders([{ code: 'X', name: '이상치', changePct: 150, value: 900e8, price: 5000, themeName: 'T', themeRank: 1 }], new Set(), FLOOR).items.length === 0);
const limitFromBudget = Math.max(1, Math.min(FK_RULES.themeTop, Math.floor(Math.max(2, FK_RULES.maxCodes - prevPick.items.length) / 2)));
check(
  `분봉 예산 배분: 전일 ${prevPick.items.length}종목 → 오늘 테마 ${limitFromBudget}개(총 ${FK_RULES.maxCodes}종목 이내)`,
  prevPick.items.length + limitFromBudget * 2 <= FK_RULES.maxCodes,
  `전일 ${prevPick.items.length} + 오늘 최대 ${limitFromBudget * 2} = ${prevPick.items.length + limitFromBudget * 2} (maxCodes ${FK_RULES.maxCodes})`,
);

console.log('\n══════════════════════════════════════════════════');
console.log(` 결과: ${pass}/${pass + fail} 통과${fail === 0 ? ' — 전체 성공 🎉' : ''}`);
if (fail) results.filter((r) => !r.ok).forEach((r) => console.log(`  - ${r.label} ${r.detail || ''}`));
console.log('══════════════════════════════════════════════════\n');
process.exit(fail === 0 ? 0 : 1);
