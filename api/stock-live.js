'use strict';

/**
 * GET /api/stock-live
 *  - 코스피/코스닥 지수, 원/달러 환율, 나스닥100·S&P500 선물, 주요 종목 현재가를 한 번에 반환.
 *  - WTI 유가(CL=F) · 필라델피아 반도체(^SOX)는 macro 키로 함께 내려준다.
 *      · 값과 함께 '지금이 정규장 중인지(실시간) / 직전 마감 확정값인지'를 basis·basisLabel·updateCycle 로 명시한다.
 *  - 소스: 네이버 금융 polling API (지수·국내종목), 네이버 증권 marketIndex (환율), Yahoo Finance (해외선물·유가·SOX)
 *  - 쿼리: ?codes=005930,000660 (선택) / ?fresh=1 (서버 메모리 캐시 무시)
 *  - 캐시: s-maxage=15, stale-while-revalidate=45 (?fresh=1 → 인메모리·CDN 무시)
 *  - ?mode=futures → 🌙 야간선물(ES=F·NQ=F) 실시간: 5분봉 마지막 봉 종가 + 당일 5분봉 배열(증시노트 '야간선물·미장')
 *  - ?light=1 → 체커용 경량 응답: '시간별 지수 흐름'(buildIndexFlowBundle, 최대 2.4초 대기)을 붙이지 않는다.
 */

const {
  NAVER_HEADERS,
  fetchJson,
  fetchBuffer,
  decodeEucKr,
  parseNum,
  parseKoreanMoney,
  formatKoreanMoney,
  kstLabel,
  sendJson,
  getQuery,
} = require('../lib/http');

// 한국투자증권(KIS) 공식 오픈API — 실패하면 조용히 네이버 단독으로 돌아가야 하므로 절대 throw 하지 않는다.
const kis = require('../lib/kis');

// 📐 1분봉 + F존·K존 계산 (2026-11-26) — 새 함수 파일을 만들지 않고 이 파일 안에서 내부 라우트로 처리한다.
const fkzone = require('../lib/fkzone');
// 🍔 불개미 햄버거 (2026-11-27) — 팝업에서 이전 장대양봉 날 3분봉 대금과 오늘 장초반 3분봉을 나란히 보여준다.
const hamburgerLib = require('../lib/hamburger');
// 🔥 단기과열 — 종가베팅 카드와 **같은 함수**(computeOverheat)로 계산한다(2026-12-01 사용자 지시).
const supplyContinuity = require('../lib/supply-continuity');
// 🕐 1시간 간격 시장 한줄 요약 — 슬롯별 지수·수급·대응 한 줄(2026-12-02 사용자 요청 #84349·#84370).
//    순수 함수만 담은 모듈이라 같은 규칙을 Actions 스크립트·정적 파일과 공유한다.
const hourlyPulse = require('../lib/hourly-pulse');
// 🌅 프리마켓(NXT) 테마 집계 — 장 시작 전 네이버 테마가 전 종목 0.00%를 줄 때 실제 체결로 다시 센다(2026-12-02 #84590).
const premarketThemes = require('../lib/premarket-themes');

/* ⚡ 반응속도(2026-11-27): 10초는 체커에서 검색 후 다시 누를 때마다 서버까지 내려갔다.
 *   장중 시세는 15초 안에서 충분히 '지금 값'이고, 그 15초 동안은 Vercel CDN 이 즉시(0.05초) 답한다.
 *   stale-while-revalidate=45 → 만료 직후에도 옛 값을 먼저 주고 뒤에서 갱신한다(체감 대기 없음). */
const CACHE_CONTROL = 'public, s-maxage=15, stale-while-revalidate=45';

// 기본 관제탑 종목 (사용자가 자주 보는 축)
const DEFAULT_STOCKS = [
  { code: '005930', name: '삼성전자' },
  { code: '000660', name: 'SK하이닉스' },
  { code: '007810', name: '코리아써키트' },
  { code: '263860', name: '지니언스' },
  { code: '009150', name: '삼성전기' },
  { code: '222800', name: '심텍' },
  { code: '356860', name: '티엘비' },
  { code: '035420', name: 'NAVER' },
  { code: '034020', name: '두산에너빌리티' },
  { code: '028300', name: 'HLB' },
  { code: '143240', name: '사람인' },
  { code: '168360', name: '펨트론' },
  { code: '058470', name: '리노공업' },
];

const FUTURES = [
  { symbol: 'NQ=F', name: '나스닥100 선물' },
  { symbol: 'ES=F', name: 'S&P500 선물' },
];

// 상단 티커의 WTI 유가 · 필라델피아 반도체(SOX) — 둘 다 Yahoo 무료 시세
const MACRO = [
  { symbol: 'CL=F', key: 'WTI', name: 'WTI 유가' },
  { symbol: '^SOX', key: 'SOX', name: '필라델피아 반도체' },
];

// 인스턴스 메모리 캐시 (Vercel CDN 캐시와 별개로 같은 인스턴스의 연속 호출을 묶어준다)
const memCache = new Map();
const MEM_TTL_MS = 5000;

function cached(key) {
  const hit = memCache.get(key);
  if (hit && Date.now() - hit.at < MEM_TTL_MS) return hit.value;
  return null;
}
function store(key, value) {
  memCache.set(key, { at: Date.now(), value });
  return value;
}

/* -------------------- 종목명 → 종목코드 (네이버 자동완성) --------------------
 *  네이버 polling API 는 6자리 코드만 받는다. 이름으로 물으면 조용히 '기본 종목'을
 *  돌려주기 때문에, 이름 입력은 여기서 코드로 먼저 바꾼 뒤 시세를 조회한다.
 *  · 정확히 같은 이름만 인정한다(부분 일치로 다른 종목을 보여주지 않는다).
 *  · 실패는 null 로 남기고 화면은 '종목을 찾지 못했습니다'로 안내한다. */
/* KRX 종목코드 — 기존 6자리 숫자 + 신규상장 6자리 영숫자(예: 0147B0 · 0162D0).
 *  신규상장주 카드(🆕)가 새 코드 체계 종목의 실시간 시세를 받을 수 있게 넓혔다(11/23).
 *  숫자 4 + 영문 1 + 숫자 1 형태로 좁혀, 6글자 영문 이름을 코드로 오인하지 않는다. */
const CODE_RE = /^(?:\d{6}|\d{4}[A-Z]\d)$/;
const nameCodeCache = new Map();
async function resolveStockCode(name) {
  const key = String(name || '').replace(/\s+/g, ' ').trim();
  if (!key) return null;
  if (CODE_RE.test(key)) return key;
  if (nameCodeCache.has(key)) return nameCodeCache.get(key);
  let code = null;
  try {
    const d = await fetchJson(
      'https://m.stock.naver.com/front-api/search/autoComplete?query=' +
        encodeURIComponent(key) +
        '&target=stock',
      { headers: NAVER_HEADERS, timeout: 5000 },
    );
    const items = (d && d.result && d.result.items) || [];
    const norm = (v) => String(v || '').replace(/\s+/g, '').toLowerCase();
    const hit = items.find(
      (it) =>
        it &&
        it.category === 'stock' &&
        CODE_RE.test(String(it.code || '')) &&
        norm(it.name) === norm(key),
    );
    code = hit ? String(hit.code) : null;
  } catch (e) {
    code = null;
  }
  nameCodeCache.set(key, code);
  if (nameCodeCache.size > 500) {
    const oldest = nameCodeCache.keys().next();
    if (!oldest.done) nameCodeCache.delete(oldest.value);
  }
  return code;
}

/* ---------------------------- 네이버 지수 ---------------------------- */
async function fetchIndices() {
  const url =
    'https://polling.finance.naver.com/api/realtime?query=' +
    encodeURIComponent('SERVICE_INDEX:KOSPI,KOSDAQ') +
    '&_=' +
    Date.now();
  const data = await fetchJson(url, { headers: NAVER_HEADERS, timeout: 6000 });
  const areas = (data && data.result && data.result.areas) || [];
  const flat = [];
  for (const area of areas) {
    for (const d of area.datas || []) flat.push(d);
  }
  const NAME = { KOSPI: '코스피', KOSDAQ: '코스닥' };
  return flat
    .filter((d) => NAME[d.cd])
    .map((d) => {
      const value = Number.isFinite(d.aa) ? d.aa * 1e6 : null; // aa 단위: 백만원
      return {
        key: d.cd,
        name: NAME[d.cd],
        price: Number((d.nv / 100).toFixed(2)),
        change: Number((d.cv / 100).toFixed(2)),
        changePct: Number((d.cr || 0).toFixed(2)),
        open: d.ov ? Number((d.ov / 100).toFixed(2)) : null,
        high: d.hv ? Number((d.hv / 100).toFixed(2)) : null,
        low: d.lv ? Number((d.lv / 100).toFixed(2)) : null,
        volume: Number.isFinite(d.aq) ? d.aq : null,
        value,
        valueText: formatKoreanMoney(value),
        status: d.ms || null,
        source: 'naver-polling',
      };
    });
}

/* --------------------------- 국내 종목 현재가 --------------------------- */
/**
 * 통합 거래대금 표기 — `589억(NXT 445억)` / NXT 체결이 없으면 `589억`.
 *  (2026-11-20 09:20 마녀공장 실측: KRX 144억 + NXT 445억 = 통합 589억)
 */
function valueLabelText(total, nxt) {
  const t = formatKoreanMoney(total);
  if (!t) return null;
  if (typeof nxt === 'number' && nxt > 0) {
    const n = formatKoreanMoney(nxt);
    if (n) return t + '(NXT ' + n + ')';
  }
  return t;
}

function parseStock(d) {
  const price = parseNum(d.closePriceRaw) ?? parseNum(d.closePrice);
  const change = parseNum(d.compareToPreviousClosePriceRaw) ?? parseNum(d.compareToPreviousClosePrice);
  const changePct = parseNum(d.fluctuationsRatioRaw) ?? parseNum(d.fluctuationsRatio);
  const valueRaw = parseNum(d.accumulatedTradingValueRaw) ?? parseKoreanMoney(d.accumulatedTradingValue);
  // 통합(KRX+NXT·시간외 포함) 대금 — 화면 표시(테마·상한가·만쥬·RN존)는 이 값을 쓴다
  const integ = d.integratedPriceInfo || null;
  const over = d.overMarketPriceInfo || null;
  const valueInteg = integ ? parseNum(integ.accumulatedTradingValueRaw) : null;
  const valueAfter = over ? parseNum(over.accumulatedTradingValueRaw) : null;
  /* 통합 = integratedPriceInfo · KRX 정규장 = 최상위 · NXT = overMarketPriceInfo (실측 3분할)
   *  · KRX 단독이 통합보다 큰 순간 응답(체결 시차)이 오면 통합을 KRX 로 올리고 NXT 는 0으로 둔다 */
  const valueTotal =
    valueInteg !== null && valueRaw !== null ? Math.max(valueInteg, valueRaw) : valueInteg !== null ? valueInteg : valueRaw;
  let valueNxt =
    valueAfter !== null ? valueAfter : valueInteg !== null && valueRaw !== null ? valueInteg - valueRaw : null;
  if (typeof valueNxt !== 'number' || !(valueNxt > 0)) valueNxt = 0;
  if (valueTotal !== null && valueNxt >= valueTotal) valueNxt = 0;
  const sign = d.compareToPreviousPrice && d.compareToPreviousPrice.name; // RISING / FALLING / UNCHANGED
  /* ⚡ 프리마켓(NXT 08:00~08:50) 실제 체결 여부 (2026-11-30 사용자 요청)
   *  · 1번 탭 레이더가 '지금 움직이는 종목'과 '전일 종가로 멈춘 종목'을 가릴 수 있게 그대로 내린다.
   *  · 네이버는 프리마켓 체결이 있으면 overMarketPriceInfo{tradingSessionType:'PRE_MARKET', overPrice, …} 를 주고,
   *    체결이 0건이면 이 블록 자체를 비워 보낸다(실측 11/30 08:45 — 코스모로보틱스 over=null · 에이비엘바이오 PRE_MARKET).
   *  · 장전 미체결인데도 overPrice=종가·등락률 0.00 으로 채워 오는 경우가 있어(tabs-live 11/19 실측),
   *    거래량이 있거나 등락률이 0이 아닐 때만 '체결'로 본다.
   */
  const overSessionType = (over && over.tradingSessionType) || null;
  const overPrice = over ? parseNum(over.overPrice) : null;
  const overSign = (over && over.compareToPreviousPrice && over.compareToPreviousPrice.name) || null;
  const overPctAbs = over ? parseNum(over.fluctuationsRatio) : null;
  const overPct =
    overPctAbs === null ? null
      : overSign === 'FALLING' || overSign === 'LOWER_LIMIT' ? -Math.abs(overPctAbs) : overPctAbs;
  const overVolume = over ? parseNum(over.accumulatedTradingVolumeRaw) : null;
  const premarketTraded =
    overSessionType === 'PRE_MARKET' &&
    overPrice !== null &&
    overPrice > 0 &&
    ((typeof overVolume === 'number' && overVolume > 0) || (overPct !== null && overPct !== 0));
  return {
    code: d.itemCode,
    name: d.stockName,
    market: (d.stockExchangeType && d.stockExchangeType.name) || null,
    price,
    change: sign === 'FALLING' && change !== null ? -Math.abs(change) : change,
    changePct: sign === 'FALLING' && changePct !== null ? -Math.abs(changePct) : changePct,
    open: parseNum(d.openPriceRaw) ?? parseNum(d.openPrice),
    high: parseNum(d.highPriceRaw) ?? parseNum(d.highPrice),
    low: parseNum(d.lowPriceRaw) ?? parseNum(d.lowPrice),
    prevClose: price !== null && change !== null ? price - change : null,
    volume: parseNum(d.accumulatedTradingVolumeRaw) ?? parseNum(d.accumulatedTradingVolume),
    value: valueRaw,
    valueText: formatKoreanMoney(valueRaw) || d.accumulatedTradingValue || null,
    valueTotal,
    valueTotalText: formatKoreanMoney(valueTotal),
    valueNxt: valueNxt || null,
    valueNxtText: valueNxt > 0 ? formatKoreanMoney(valueNxt) : null,
    /* 화면 표기용 — '589억(NXT 445억)' / NXT 없으면 '589억' (통합 기준) */
    valueDispText: valueLabelText(valueTotal, valueNxt),
    valueRegular: valueRaw,
    valueRegularText: formatKoreanMoney(valueRaw) || d.accumulatedTradingValue || null,
    valueInteg,
    valueIntegText: valueInteg !== null ? formatKoreanMoney(valueInteg) : null,
    valueAfter,
    valueAfterText: valueAfter !== null ? formatKoreanMoney(valueAfter) : null,
    valueBasis: valueInteg !== null ? '통합(KRX+NXT)' : '정규장',
    marketStatus: d.marketStatus || null,
    /* ⚡ 프리마켓 체결 구분용 (화면: 🟢 프리 / (전일종가)) */
    overSessionType,
    overPrice,
    overPct,
    overVolume,
    overMarketStatus: (over && over.overMarketStatus) || null,
    premarketTraded,
    // 거래정지·거래가능 상태 (네이버 원본 필드 그대로 — 추측 없이 전달)
    tradeStop: (d.tradeStopType && (d.tradeStopType.text || d.tradeStopType.name)) || null,
    tradableStatus: d.tradableStatus || null,
    tradedAt: d.localTradedAt || null,
    tradedAtKst: kstLabel(d.localTradedAt),
    changeBasis: 'naver-polling(전일 종가·시간외 반영)',
    source: 'naver-polling',
  };
}

async function fetchStocks(codes) {
  /* ⚡ 한 번에 8종목까지만 받던 제한을 넣어 두었는데(초기 구현), 1번 탭 레이더는 카드 3트랙에
   *  14종목이 들어가고 NXT 화면이 다시 그려지면 20종목을 넘는다. 그래서 뒤쪽 코드는 시세를
   *  받지 못해 '전일 종가'로 멈춘 채였고, 프리마켓 체결 구분(2026-11-30)도 그 코드를 판정할 수 없었다.
   *  → 네이버 polling 은 30종목도 한 번에 준다(실측 0.76초). 15종목씩 나눠 동시에 받되,
   *    한 묶음이 실패해도 나머지 묶음은 살린다(한 종목 오류로 전체가 비지 않게). */
  const list = (Array.isArray(codes) ? codes : []).filter(Boolean);
  if (!list.length) return [];
  const CHUNK = 15;
  const chunks = [];
  for (let i = 0; i < list.length; i += CHUNK) chunks.push(list.slice(i, i + CHUNK));
  const settled = await Promise.allSettled(
    chunks.map(async (cs) => {
      const url = `https://polling.finance.naver.com/api/realtime/domestic/stock/${cs.join(',')}`;
      const data = await fetchJson(url, { headers: NAVER_HEADERS, timeout: 6000 });
      return (data.datas || []).map(parseStock);
    }),
  );
  const out = [];
  let firstError = null;
  settled.forEach((r) => {
    if (r.status === 'fulfilled') out.push(...r.value);
    else firstError = firstError || r.reason;
  });
  if (!out.length && firstError) throw firstError;
  return out;
}

/* ------------------------------- 환율 ------------------------------- */
async function fetchFxFromNaver() {
  const url =
    'https://m.stock.naver.com/front-api/marketIndex/prices?category=exchange&reutersCode=FX_USDKRW';
  const data = await fetchJson(url, { headers: NAVER_HEADERS, timeout: 6000 });
  const rows = (data && data.result) || [];
  if (!rows.length) throw new Error('naver fx empty');
  const latest = rows[0];
  return {
    key: 'USDKRW',
    name: '원/달러',
    price: parseNum(latest.closePrice),
    change: parseNum(latest.fluctuations),
    changePct: parseNum(latest.fluctuationsRatio),
    tradedDate: latest.localTradedAt || null,
    direction: latest.fluctuationsType ? latest.fluctuationsType.name : null,
    source: 'naver-marketindex',
  };
}

async function fetchFxFromYahoo() {
  const q = await fetchYahooQuote('KRW=X');
  return {
    key: 'USDKRW',
    name: '원/달러',
    price: q.price,
    change: q.change,
    changePct: q.changePct,
    tradedDate: q.asOf,
    direction: q.change > 0 ? 'RISING' : q.change < 0 ? 'FALLING' : 'UNCHANGED',
    source: 'yahoo',
  };
}

/* ----------------------------- 해외 선물 ----------------------------- */
async function fetchYahooQuote(symbol) {
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
    '?interval=1d&range=5d';
  const data = await fetchJson(url, {
    headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
    timeout: 7000,
  });
  const result = data && data.chart && data.chart.result && data.chart.result[0];
  if (!result || !result.meta) throw new Error(`yahoo empty ${symbol}`);
  const m = result.meta;
  const price = typeof m.regularMarketPrice === 'number' ? m.regularMarketPrice : null;
  const change =
    typeof m.fulldayChange === 'number'
      ? m.fulldayChange
      : typeof m.regularMarketChange === 'number'
        ? m.regularMarketChange
        : null;
  const changePct =
    typeof m.fulldayChangePercent === 'number'
      ? m.fulldayChangePercent
      : typeof m.regularMarketChangePercent === 'number'
        ? m.regularMarketChangePercent
        : null;
  if (price === null) throw new Error(`yahoo no price ${symbol}`);
  // 지금이 그 시장의 정규장 안인지 (일 1회 확정값인지 실시간인지 가르는 근거)
  const regular = m.currentTradingPeriod && m.currentTradingPeriod.regular;
  const nowSec = Math.floor(Date.now() / 1000);
  const sessionOpen =
    regular && Number.isFinite(regular.start) && Number.isFinite(regular.end)
      ? nowSec >= regular.start && nowSec < regular.end
      : null;
  return {
    symbol: m.symbol || symbol,
    price: Number(price.toFixed(2)),
    change: change === null ? null : Number(change.toFixed(2)),
    changePct: changePct === null ? null : Number(changePct.toFixed(2)),
    previousClose: change === null ? null : Number((price - change).toFixed(2)),
    dayHigh: typeof m.regularMarketDayHigh === 'number' ? Number(m.regularMarketDayHigh.toFixed(2)) : null,
    dayLow: typeof m.regularMarketDayLow === 'number' ? Number(m.regularMarketDayLow.toFixed(2)) : null,
    currency: m.currency || null,
    sessionOpen,
    asOf: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString() : null,
    asOfKst: m.regularMarketTime ? kstLabel(m.regularMarketTime * 1000) : null,
    source: 'yahoo',
  };
}

/* --------------------- WTI 유가 · 필라델피아 반도체(SOX) --------------------- */
async function fetchMacro() {
  const settled = await Promise.allSettled(MACRO.map((m) => fetchYahooQuote(m.symbol)));
  const macro = {};
  const errors = [];
  settled.forEach((s, i) => {
    const def = MACRO[i];
    if (s.status !== 'fulfilled') {
      errors.push(`${def.symbol}: ${s.reason && s.reason.message}`);
      return;
    }
    const q = s.value;
    const inSession = q.sessionOpen === true;
    macro[def.key] = {
      key: def.key,
      name: def.name,
      symbol: q.symbol,
      price: q.price,
      change: q.change,
      changePct: q.changePct,
      previousClose: q.previousClose,
      dayHigh: q.dayHigh,
      dayLow: q.dayLow,
      currency: q.currency,
      asOf: q.asOf,
      asOfKst: q.asOfKst,
      sessionOpen: q.sessionOpen,
      // 이 값이 '지금 체결'인지 '직전 마감 확정'인지 화면에서 구분해 쓸 수 있게 내려준다
      basis: inSession ? '정규장 진행 중 실시간' : '직전 정규장 마감값',
      basisLabel: inSession
        ? '실시간 (정규장 진행 중)'
        : `마감 확정값 (${q.asOfKst || '—'} KST)`,
      updateCycle:
        def.key === 'SOX'
          ? '미국 정규장 중에는 실시간 · 마감 후 다음 장 시작 전까지 1일 1회 확정값'
          : 'NYMEX 정규장 중에는 실시간 · 주말·휴장에는 직전 마감값',
      source: 'yahoo',
    };
  });
  return { macro, errors };
}

/* ------------------- 🌙 야간선물 실시간 + 5분봉 (2026-12-03) -------------------
 * 신고: 12-02 23:30 '야간선물·미장' 탭의 S&P500(ES=F)·나스닥100(NQ=F)이 당일 아침
 *       06:49 캡처 값(7,418선)에 머물러 실제 시세(7,396.50)와 달랐다.
 * 원인: (1) 차트는 정적 JSON 캡처 봉만 그리고, 실시간 API는 머리 숫자에만 쓰였다.
 *       (2) 실시간 선물 조회가 실패하거나 비면 화면이 '저장값(아침 캡처)'을 그대로
 *           '실시간' 배지로 보여 줬다.
 * 해결: 5분봉(interval=5m&range=1d)의 마지막 봉 종가를 현재가로 쓰고, 같은 봉 배열을
 *       차트에 넘긴다(야후 CME 선물은 약 10분 지연 — 봉 시각 asOfKst 를 화면에 같이 적는다).
 *       전일 종가는 메타의 previousClose/fulldayChange 로 계산.
 *       · 30초 메모리 캐시 — 관제탑 15초 폴링이 야후를 반복 호출하지 않으면서 1분 안쪽 신선도를 유지한다.
 *       · 새 함수 파일 없이 ?mode=futures 내부 라우트로 내려준다(Vercel 12함수 한도).
 */
const FUT_DETAIL_TTL_MS = 30000;
const futDetailCache = new Map();
const KST_HM_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Seoul',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
function kstHM(ms) {
  const parts = KST_HM_FMT.formatToParts(new Date(ms));
  const get = (t) => (parts.find((p) => p.type === t) || {}).value || '00';
  return `${get('hour')}:${get('minute')}`;
}

async function fetchYahooFuturesDetail(symbol) {
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
    '?interval=5m&range=1d';
  const data = await fetchJson(url, {
    headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
    timeout: 8000,
  });
  const result = data && data.chart && data.chart.result && data.chart.result[0];
  if (!result || !result.meta) throw new Error(`yahoo empty ${symbol}`);
  const m = result.meta;
  const q = (result.indicators && result.indicators.quote && result.indicators.quote[0]) || {};
  const ts = result.timestamp || [];
  const closes = q.close || [];
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    const v = closes[i];
    if (typeof v !== 'number' || !isFinite(v)) continue;
    bars.push({ t: kstHM(ts[i] * 1000), ts: ts[i] * 1000, v: Number(v.toFixed(2)) });
  }
  const last = bars.length ? bars[bars.length - 1] : null;
  const price =
    last !== null
      ? last.v
      : typeof m.regularMarketPrice === 'number'
        ? Number(m.regularMarketPrice.toFixed(2))
        : null;
  if (price === null) throw new Error(`yahoo no price ${symbol}`);
  let change = typeof m.fulldayChange === 'number' ? m.fulldayChange : null;
  let prevClose =
    typeof m.previousClose === 'number'
      ? m.previousClose
      : typeof m.chartPreviousClose === 'number'
        ? m.chartPreviousClose
        : null;
  if (change === null && prevClose !== null) change = price - prevClose;
  if (prevClose === null && change !== null) prevClose = price - change;
  const changePct =
    change !== null && prevClose
      ? Number(((change / prevClose) * 100).toFixed(2))
      : typeof m.fulldayChangePercent === 'number'
        ? m.fulldayChangePercent
        : null;
  const regular = m.currentTradingPeriod && m.currentTradingPeriod.regular;
  const nowSec = Math.floor(Date.now() / 1000);
  const sessionOpen =
    regular && Number.isFinite(regular.start) && Number.isFinite(regular.end)
      ? nowSec >= regular.start && nowSec < regular.end
      : null;
  const asOfMs =
    last && last.ts ? last.ts : m.regularMarketTime ? m.regularMarketTime * 1000 : null;
  return {
    symbol: m.symbol || symbol,
    price: Number(price.toFixed(2)),
    change: change === null ? null : Number(change.toFixed(2)),
    changePct,
    previousClose: prevClose === null ? null : Number(prevClose.toFixed(2)),
    dayHigh:
      typeof m.regularMarketDayHigh === 'number' ? Number(m.regularMarketDayHigh.toFixed(2)) : null,
    dayLow:
      typeof m.regularMarketDayLow === 'number' ? Number(m.regularMarketDayLow.toFixed(2)) : null,
    currency: m.currency || null,
    sessionOpen,
    asOf: asOfMs ? new Date(asOfMs).toISOString() : null,
    asOfKst: asOfMs ? kstLabel(asOfMs) : null,
    interval: '5m',
    barCount: bars.length,
    bars,
    source: 'yahoo-5m',
  };
}

async function loadFuturesDetail(def, fresh) {
  const key = `fut:${def.symbol}`;
  const hit = futDetailCache.get(key);
  if (!fresh && hit && Date.now() - hit.at < FUT_DETAIL_TTL_MS) return hit.value;
  const value = await fetchYahooFuturesDetail(def.symbol);
  value.name = def.name;
  futDetailCache.set(key, { at: Date.now(), value });
  return value;
}

async function fetchFutures(fresh) {
  const settled = await Promise.allSettled(FUTURES.map((f) => loadFuturesDetail(f, fresh)));
  const out = [];
  const errors = [];
  settled.forEach((s, i) => {
    if (s.status === 'fulfilled') {
      /* 기본 응답에는 5분봉 배열을 싣지 않는다(차트는 ?mode=futures 로만). */
      const { bars, ...quote } = s.value;
      out.push({ ...quote, barCount: (bars || []).length });
    } else errors.push(`${FUTURES[i].symbol}: ${s.reason && s.reason.message}`);
  });
  return { futures: out, errors };
}

/**
 * ?mode=futures — 🌙 야간선물·미장 탭 전용: ES=F·NQ=F 실시간 현재가 + 당일 5분봉.
 *  · 폭스 증시노트가 탭을 열 때·60초 갱신 때 부른다(새 함수 파일 없이 내부 라우트).
 *  · CDN 15초 + 서버 30초 캐시 → 화면은 1분 안쪽 값, 야후 호출은 분당 1회 수준.
 *  · 응답 캐시는 sendJson 의 장마감 자동 연장(stretchCacheControl)을 쓰지 않고 직접 내린다 —
 *    그 연장은 한국 정규장 밖에서 s-maxage 를 90초로 늘려, 하필 '한국 밤'인 미국 선물 세션 값을 늦춘다.
 */
async function handleFuturesLive(res, fresh) {
  const started = Date.now();
  const settled = await Promise.allSettled(FUTURES.map((f) => loadFuturesDetail(f, fresh)));
  const futures = [];
  const errors = [];
  settled.forEach((s, i) => {
    if (s.status === 'fulfilled') futures.push(s.value);
    else errors.push(`${FUTURES[i].symbol}: ${s.reason && s.reason.message}`);
  });
  const body = {
    ok: futures.length > 0,
    mode: 'futures',
    generatedAtKst: kstLabel(new Date()),
    elapsedMs: Date.now() - started,
    source: 'yahoo 5m',
    futures,
    errors,
  };
  if (!futures.length) return sendJson(res, 200, body, 'no-store');
  const policy = 'public, s-maxage=15, stale-while-revalidate=30';
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', policy);
  res.setHeader('CDN-Cache-Control', policy);
  res.setHeader('Vercel-CDN-Cache-Control', policy);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  return res.end(JSON.stringify(body));
}

/* --------------------- 공식 시장경보 (관리·거래정지·경보) --------------------- */
/**
 * 네이버 Npay 증권 '관리·거래정지·경보' 화면이 실제로 호출하는 목록 API.
 *   ?alertType=01 → 투자주의 / 02 → 투자경고 / 03 → 투자위험
 *   &orderType=tradeStopYn → 거래정지 종목
 * 응답 필드: itemcode, itemname, marketAlertType, tradeStopYn, manageStatusGb,
 *            tradingHaltDate, tradableStatusUpdatedAt, nowPrice, prevChangeRate …
 * ※ 이 목록은 KRX 지정 현황을 네이버가 정리해 내려주는 "공식 지정" 데이터다.
 *   (추측·계산값이 아니므로 화면에서 일봉 계산 배지와 구분해 표기한다)
 */
const ALERT_BASE = 'https://stock.naver.com/api/domestic/market/stock/default';
const ALERT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'ko-KR,ko;q=0.9',
  Referer: 'https://stock.naver.com/',
  Origin: 'https://stock.naver.com',
};
const ALERT_TYPES = [
  { code: '01', label: '투자주의', grade: 1 },
  { code: '02', label: '투자경고', grade: 2 },
  { code: '03', label: '투자위험', grade: 3 },
];
const ALERT_PAGE_SIZE = 100;
const ALERT_MAX_PAGES = 3;
const ALERT_CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=1800';

const alertCache = { at: 0, body: null };
const ALERT_MEM_TTL_MS = 10 * 60 * 1000;

async function fetchAlertPage(params) {
  const qs = Object.keys(params)
    .map((k) => `${k}=${encodeURIComponent(params[k])}`)
    .join('&');
  const rows = await fetchJson(`${ALERT_BASE}?${qs}`, {
    headers: ALERT_HEADERS,
    timeout: 9000,
  });
  if (!Array.isArray(rows)) throw new Error('alert list shape');
  return rows;
}

/** 페이지네이션(최대 ALERT_MAX_PAGES)까지 모아서 한 목록으로 만든다. */
async function fetchAlertAll(extra) {
  const out = [];
  for (let page = 0; page < ALERT_MAX_PAGES; page++) {
    const rows = await fetchAlertPage({
      tradeType: 'KRX',
      marketType: 'ALL',
      ...extra,
      startIdx: page * ALERT_PAGE_SIZE,
      pageSize: ALERT_PAGE_SIZE,
    });
    out.push(...rows);
    if (rows.length < ALERT_PAGE_SIZE) break;
  }
  return out;
}

function alertRecord(row, fallback) {
  // 거래정지 목록에는 marketAlertType 이 '00'(지정 없음)으로 오므로 경보 등급은 경보 목록에서만 읽는다
  const haltList = fallback.kind === 'halt';
  const type = haltList ? null : row.marketAlertType || fallback.code || null;
  const def = ALERT_TYPES.find((t) => t.code === type) || null;
  const isHalt = String(row.tradeStopYn || '').toUpperCase() === 'Y' || haltList;
  return {
    code: row.itemcode || null,
    name: row.itemname || null,
    market: row.sosok === '1' ? '코스닥' : row.sosok === '0' ? '코스피' : null,
    alertType: def ? def.code : null,
    alertLabel: def ? def.label : null,
    grade: def ? def.grade : 0,
    tradeStop: isHalt,
    manageStatus: row.manageStatusGb != null ? String(row.manageStatusGb) : null,
    tradedAt: row.tradableStatusUpdatedAt || null,
    haltDate: row.tradingHaltDate || null,
    haltReasonCode: row.tradingHaltReasonCode ? String(row.tradingHaltReasonCode) : null,
    price: parseNum(row.nowPrice),
    changePct: parseNum(row.prevChangeRate),
  };
}

function mergeAlert(list, rec) {
  if (!rec || !rec.code) return;
  const prev = list.get(rec.code);
  if (!prev) {
    list.set(rec.code, rec);
    return;
  }
  // 상위 등급(투자위험 > 투자경고 > 투자주의 > 거래정지)과 거래정지 여부를 합쳐 남긴다
  const pick = rec.grade > prev.grade ? rec : prev;
  list.set(rec.code, {
    ...pick,
    tradeStop: !!(prev.tradeStop || rec.tradeStop),
    haltDate: pick.haltDate || prev.haltDate || rec.haltDate || null,
    haltReasonCode: pick.haltReasonCode || prev.haltReasonCode || rec.haltReasonCode || null,
  });
}

async function buildAlertsBody() {
  const started = Date.now();
  const sources = [];
  const errors = [];
  const map = new Map();

  const settled = await Promise.allSettled(
    ALERT_TYPES.map((t) => fetchAlertAll({ orderType: 'marketAlertType', alertType: t.code })),
  );
  settled.forEach((s, i) => {
    const t = ALERT_TYPES[i];
    if (s.status !== 'fulfilled') {
      sources.push({ name: `naver-alert-${t.code}`, ok: false, error: String(s.reason && s.reason.message) });
      errors.push(`${t.label}: ${s.reason && s.reason.message}`);
      return;
    }
    sources.push({ name: `naver-alert-${t.code}`, ok: true, count: s.value.length });
    s.value.forEach((row) => mergeAlert(map, alertRecord(row, { code: t.code })));
  });

  // 거래정지 목록은 별도 정렬 키로만 내려온다
  try {
    const halted = await fetchAlertAll({ orderType: 'tradeStopYn' });
    sources.push({ name: 'naver-alert-halt', ok: true, count: halted.length });
    halted.forEach((row) => mergeAlert(map, alertRecord(row, { kind: 'halt' })));
  } catch (e) {
    sources.push({ name: 'naver-alert-halt', ok: false, error: String(e.message) });
    errors.push(`거래정지: ${e.message}`);
  }

  const stocks = Array.from(map.values()).sort((a, b) => b.grade - a.grade || String(a.name).localeCompare(String(b.name)));
  const counts = { 투자주의: 0, 투자경고: 0, 투자위험: 0, 거래정지: 0 };
  stocks.forEach((s) => {
    if (s.alertLabel && counts[s.alertLabel] != null) counts[s.alertLabel] += 1;
    if (s.tradeStop) counts['거래정지'] += 1;
  });
  return {
    ok: stocks.length > 0 || errors.length < ALERT_TYPES.length + 1,
    mode: 'alerts',
    generatedAt: new Date().toISOString(),
    generatedAtKst: kstLabel(new Date()),
    elapsedMs: Date.now() - started,
    asOfLabel: '네이버 금융 관리·거래정지·경보 목록 (KRX 지정 현황)',
    counts,
    total: stocks.length,
    stocks,
    byCode: stocks.reduce((acc, s) => {
      acc[s.code] = s;
      return acc;
    }, {}),
    sources,
    errors,
    note:
      '투자주의·투자경고·투자위험·거래정지는 네이버 금융이 KRX 지정 현황을 정리해 내려주는 공식 목록입니다. ' +
      '일봉 5일/20일 누적 등락률로 계산한 단기과열 배지는 이 목록과 별개(계산값)입니다.',
  };
}

async function handleAlerts(res, fresh, q) {
  /* ?code=6자리 — 체커용: 같은 공식 목록에서 이 종목 한 줄만 돌려준다(응답 71KB → 수백 B).
     목록 자체는 그대로 실측 전체이고, 화면에는 '이 종목이 지정돼 있는지'만 쓰인다. */
  const only = CODE_RE.test(String((q && q.code) || '').trim()) ? String(q.code).trim() : null;
  const shape = (body) => {
    if (!only) return body;
    const row = (body.byCode && body.byCode[only]) || null;
    return {
      ...body,
      total: row ? 1 : 0,
      stocks: row ? [row] : [],
      byCode: row ? { [only]: row } : {},
      stock: row,
      filteredCode: only,
    };
  };
  if (!fresh && alertCache.body && Date.now() - alertCache.at < ALERT_MEM_TTL_MS) {
    res.setHeader('X-Cache', 'HIT-memory');
    return sendJson(res, 200, shape(alertCache.body), ALERT_CACHE_CONTROL);
  }
  try {
    const body = await buildAlertsBody();
    alertCache.at = Date.now();
    alertCache.body = body;
    res.setHeader('X-Cache', 'MISS');
    return sendJson(res, 200, shape(body), ALERT_CACHE_CONTROL);
  } catch (e) {
    if (alertCache.body) {
      res.setHeader('X-Cache', 'STALE');
      return sendJson(res, 200, { ...shape(alertCache.body), stale: true, error: String(e.message) }, 'no-store');
    }
    return sendJson(
      res,
      502,
      { ok: false, mode: 'alerts', reason: 'upstream_failed', message: String(e.message) },
      'no-store',
    );
  }
}

/* ------------------------- 한국투자증권(KIS) 공식 시세 ------------------------- */
/**
 * 네이버 시세에 KIS 공식 시세(FHKST01010100)를 교차 보강한다.
 *  · 표시값 판단 규칙(브리프: "KIS 우선, 실패 시 네이버 폴백, 장전 0% 가드 유지")
 *      ① 네이버에 시세가 없으면 → KIS 값 사용
 *      ② KIS에 당일 체결 근거(거래량·대금 > 0)가 없으면 → 네이버 값 유지(장전 0.00% 덮어쓰기 금지)
 *      ③ 둘 다 있으면 → KIS 우선. 단 괴리가 3%를 넘으면 네이버 유지(이상치 방어)
 *  · 통합(KRX+NXT)·시간외 대금은 KIS 'J'(KRX)로는 나오지 않으므로 네이버 값을 그대로 둔다.
 */
const KIS_BUDGET_MS = 3500;
const KIS_PER_CALL_MS = 2200;
const KIS_CONCURRENCY = 3;
const KIS_DIFF_GUARD_PCT = 3;
// 한 번에 KIS로 묻는 종목 수 상한 — 전략핀·수급 화면은 40종목까지 보내는데,
// 전부 KIS로 찌르면 초당 제한(EGW00201)에 걸리고 응답도 느려진다. 초과분은 네이버 값 유지.
const KIS_MAX_CODES = 24;

function withTimeout(promise, ms, label) {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timeout ${ms}ms`)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function mergeKisQuote(st, kq, opts) {
  const out = { ...st };
  out.kis = {
    price: kq.price,
    change: kq.change,
    changePct: kq.changePct,
    prevClose: kq.prevClose,
    open: kq.open,
    high: kq.high,
    low: kq.low,
    volume: kq.volume,
    tradeAmount: kq.tradeAmount,
    tradeAmountText: formatKoreanMoney(kq.tradeAmount),
    hasTrade: kq.hasTrade,
    marketDiv: kq.marketDiv || 'J',
    tempStop: kq.tempStop,
    vi: kq.vi,
    marketWarn: kq.marketWarn,
    w52High: kq.w52High,
    w52Low: kq.w52Low,
    asOf: kq.fetchedAt || null,
    source: 'kis',
  };

  const naverOk = typeof st.price === 'number' && st.price > 0;
  const kisOk = typeof kq.price === 'number' && kq.price > 0;
  const naverTraded = typeof st.volume === 'number' && st.volume > 0;
  let use = false;
  let reason = null;

  if (!kisOk) {
    reason = 'kis-no-price';
  } else if (opts && opts.force) {
    use = true;
    reason = 'forced';
  } else if (!naverOk) {
    use = true;
    reason = 'naver-missing';
  } else if (!kq.hasTrade && !naverTraded) {
    use = false;
    reason = 'preopen-no-trade-both';
  } else if (!kq.hasTrade) {
    use = false;
    reason = 'preopen-guard'; // 장전·휴장: KIS 0.00%로 확정값을 덮지 않는다
  } else if (naverOk && Math.abs(kq.price - st.price) / st.price * 100 > KIS_DIFF_GUARD_PCT) {
    use = false;
    reason = `diff>${KIS_DIFF_GUARD_PCT}%`;
  } else {
    use = true;
    reason = 'kis-primary';
  }

  out.kisDecision = reason;
  out.priceSource = use ? 'kis' : 'naver-polling';
  if (naverOk) {
    out.kisDiffPct = kq.price ? Number((((st.price - kq.price) / kq.price) * 100).toFixed(2)) : null;
  }

  if (!use) return out;

  // 수치만 KIS 공식값으로 교체하고, NXT 통합 대금·시장상태 같은 네이버 전용 필드는 보존
  out.price = kq.price;
  out.change = kq.change;
  out.changePct = kq.changePct;
  out.prevClose = kq.prevClose;
  out.open = kq.open;
  out.high = kq.high;
  out.low = kq.low;
  out.volume = kq.volume;
  out.source = 'kis';
  out.changeBasis = 'kis-official(FHKST01010100) · 전일 종가 기준';
  if (!out.name && kq.name) out.name = kq.name;
  if (typeof st.value !== 'number' && typeof kq.tradeAmount === 'number') {
    out.value = kq.tradeAmount;
    out.valueText = formatKoreanMoney(kq.tradeAmount);
    out.valueRegular = kq.tradeAmount;
    out.valueRegularText = formatKoreanMoney(kq.tradeAmount);
    out.valueTotal = kq.tradeAmount;
    out.valueTotalText = formatKoreanMoney(kq.tradeAmount);
    out.valueNxt = 0;
    out.valueNxtText = null;
    out.valueDispText = valueLabelText(kq.tradeAmount, 0);
    out.valueBasis = '정규장(KIS)';
  }
  return out;
}

async function enrichWithKis(stocks, codes, opts = {}) {
  const started = Date.now();
  const targets = codes.slice(0, KIS_MAX_CODES);
  const summary = {
    enabled: true,
    configured: kis.isConfigured(),
    tokenVia: null,
    attempted: targets.length,
    skipped: Math.max(0, codes.length - targets.length),
    quoted: 0,
    applied: 0,
    rateLimited: false,
    elapsedMs: 0,
    errors: [],
    quotes: {},
  };

  if (!summary.configured) {
    summary.enabled = false;
    summary.error = 'KIS_APP_KEY/KIS_APP_SECRET 미설정 — 네이버 단독 모드';
    return { stocks, summary };
  }

  try {
    const token = await withTimeout(kis.getKisToken(), KIS_BUDGET_MS, 'kis-token');
    summary.tokenVia = token.via;
  } catch (e) {
    summary.enabled = false;
    summary.error = `토큰 실패: ${e && e.message}`;
    summary.errors.push({ stage: 'token', code: (e && e.code) || null, message: String((e && e.message) || e) });
    summary.elapsedMs = Date.now() - started;
    return { stocks, summary };
  }

  let fetched;
  try {
    fetched = await kis.fetchKisQuotes(targets, {
      concurrency: KIS_CONCURRENCY,
      timeout: KIS_PER_CALL_MS,
      deadline: started + KIS_BUDGET_MS,
      waveMinMs: 900,
    });
  } catch (e) {
    summary.errors.push({ stage: 'quote', code: (e && e.code) || null, message: String((e && e.message) || e) });
    summary.elapsedMs = Date.now() - started;
    summary.timeout = true;
    return { stocks, summary };
  }

  summary.quoted = Object.keys(fetched.quotes || {}).length;
  summary.rateLimited = Boolean(fetched.rateLimited);
  summary.truncated = Boolean(fetched.truncated);
  summary.errors.push(...(fetched.errors || []));
  summary.quotes = fetched.quotes || {};

  // 네이버가 통째로 실패했을 때는 KIS 공식 시세만으로 명부를 세운다(빈 화면 방지)
  if (!stocks.length && summary.quoted > 0) {
    const synth = targets
      .map((c) => summary.quotes[c])
      .filter(Boolean)
      .map((kq) => ({
        code: kq.code,
        name: kq.name,
        market: null,
        price: kq.price,
        change: kq.change,
        changePct: kq.changePct,
        open: kq.open,
        high: kq.high,
        low: kq.low,
        prevClose: kq.prevClose,
        volume: kq.volume,
        value: kq.tradeAmount,
        valueText: formatKoreanMoney(kq.tradeAmount),
        valueRegular: kq.tradeAmount,
        valueInteg: null,
        valueTotal: kq.tradeAmount,
        valueTotalText: formatKoreanMoney(kq.tradeAmount),
        valueNxt: 0,
        valueNxtText: null,
        valueDispText: valueLabelText(kq.tradeAmount, 0),
        valueBasis: '정규장(KIS)',
        tradedAt: null,
        changeBasis: 'kis-official(FHKST01010100)',
        kisDecision: 'kis-only-fallback',
        priceSource: 'kis',
        source: 'kis',
        kis: {
          price: kq.price,
          changePct: kq.changePct,
          tradeAmount: kq.tradeAmount,
          hasTrade: kq.hasTrade,
          marketDiv: kq.marketDiv || 'J',
          asOf: kq.fetchedAt || null,
          source: 'kis',
        },
      }));
    summary.applied = synth.length;
    summary.fallback = 'kis-only';
    summary.elapsedMs = Date.now() - started;
    return { stocks: synth, summary };
  }

  const merged = stocks.map((st) => {
    const kq = summary.quotes[st.code];
    if (!kq) return st;
    const next = mergeKisQuote(st, kq, opts);
    if (next.source === 'kis') summary.applied += 1;
    return next;
  });

  summary.elapsedMs = Date.now() - started;
  return { stocks: merged, summary };
}

/* --------------------------- ?kis_test=1 진단 --------------------------- */
const kisTestCache = { at: 0, body: null };
const KIS_TEST_TTL_MS = 15000;

async function buildKisTestBody(q) {
  const started = Date.now();
  const body = {
    ok: false,
    mode: 'kis-test',
    generatedAt: new Date().toISOString(),
    generatedAtKst: kstLabel(new Date()),
    configured: kis.isConfigured(),
    tokenOk: false,
    token: null,
    price: null,
    changePct: null,
    tradeAmount: null,
    source: null,
    quote: null,
    investor: null,
    naverCrossCheck: null,
    errors: [],
    elapsedMs: 0,
  };

  const health = kis.kisHealth();
  body.libVersion = kis.LIB_VERSION;
  body.baseUrlHost = health.baseUrlHost;
  body.appKeyKid = health.appKeyKid;
  body.elapsedBase = health.lastTokenError || null;

  if (!body.configured) {
    body.errors.push({ stage: 'config', message: 'KIS_APP_KEY / KIS_APP_SECRET 환경변수가 없습니다.' });
    body.elapsedMs = Date.now() - started;
    return body;
  }

  // ① 토큰
  try {
    const t = await withTimeout(kis.getKisToken(), 9000, 'kis-token');
    body.tokenOk = true;
    body.token = {
      ok: true,
      via: t.via, // memory | supabase | issued ...
      issuedAt: t.issuedAt ? new Date(t.issuedAt).toISOString() : null,
      issuedAtKst: t.issuedAt ? kstLabel(t.issuedAt) : null,
      expiresAt: new Date(t.expiresAt).toISOString(),
      expiresAtKst: kstLabel(t.expiresAt),
      minutesLeft: Math.round((t.expiresAt - Date.now()) / 60000),
    };
  } catch (e) {
    body.token = { ok: false, code: (e && e.code) || null, message: String((e && e.message) || e) };
    body.errors.push({ stage: 'token', code: (e && e.code) || null, message: String((e && e.message) || e) });
    body.elapsedMs = Date.now() - started;
    return body;
  }

  // ② 삼성전자 공식 시세 (요청 종목이 있으면 그 종목 우선)
  const code = CODE_RE.test(String(q.code || '')) ? String(q.code) : '005930';
  body.code = code;
  try {
    const kq = await withTimeout(kis.fetchKisQuote(code, { raw: q.raw === '1' }), 9000, 'kis-quote');
    body.quote = {
      code: kq.code,
      name: kq.name,
      sector: kq.sector,
      price: kq.price,
      change: kq.change,
      changePct: kq.changePct,
      prevClose: kq.prevClose,
      open: kq.open,
      high: kq.high,
      low: kq.low,
      volume: kq.volume,
      tradeAmount: kq.tradeAmount,
      tradeAmountText: formatKoreanMoney(kq.tradeAmount),
      hasTrade: kq.hasTrade,
      marketDiv: kq.marketDiv,
      tempStop: kq.tempStop,
      vi: kq.vi,
      asOf: kq.fetchedAt,
      source: 'kis',
    };
    if (q.raw === '1') body.rawQuote = kq.raw || null;
    body.price = kq.price;
    body.changePct = kq.changePct;
    body.tradeAmount = kq.tradeAmount;
    body.source = 'kis';
  } catch (e) {
    body.errors.push({ stage: 'quote', code: (e && e.code) || null, msgCd: (e && e.msgCd) || null, message: String((e && e.message) || e) });
  }

  // ③ 네이버 교차 확인 (같은 종목)
  try {
    const rows = await fetchStocks([code]);
    const nv = rows && rows[0] ? rows[0] : null;
    if (nv) {
      const diffPct =
        body.price && nv.price ? Number((((nv.price - body.price) / body.price) * 100).toFixed(2)) : null;
      body.naverCrossCheck = {
        price: nv.price,
        changePct: nv.changePct,
        volume: nv.volume,
        diffPctVsKis: diffPct,
        agreeWithin1Pct: diffPct === null ? null : Math.abs(diffPct) <= 1,
        source: nv.source,
      };
    }
  } catch (e) {
    body.naverCrossCheck = { ok: false, message: String((e && e.message) || e) };
  }

  // ④ 수급(FHKST01010900) — 당일치는 장 종료 후 확정
  if (q.investor !== '0') {
    try {
      const inv = await withTimeout(kis.fetchKisInvestor(code, {}), 9000, 'kis-investor');
      body.investor = {
        ok: true,
        confirmedDate: inv.confirmedDate,
        isTodayConfirmed: inv.isTodayConfirmed,
        latest: inv.latestConfirmed || inv.latest,
        todayRow: inv.latest,
        recent: inv.recent,
        source: 'kis',
      };
    } catch (e) {
      body.investor = { ok: false, code: (e && e.code) || null, message: String((e && e.message) || e) };
      body.errors.push({ stage: 'investor', code: (e && e.code) || null, message: String((e && e.message) || e) });
    }
  }

  body.ok = Boolean(body.tokenOk && body.quote && body.quote.price);
  body.hint =
    'KIS 공식 API 진단입니다. 토큰은 재사용 캐시(메모리→Supabase 공용)를 먼저 보고, 없을 때만 1분 1회 제한 안에서 발급합니다. ' +
    '당일 수급 확정치는 장 종료 후에만 나오므로 confirmedDate 를 반드시 함께 보세요.';
  body.elapsedMs = Date.now() - started;
  return body;
}

async function handleKisTest(res, q, fresh) {
  const bypass = q.raw === '1'; // raw 진단은 항상 새로 받는다
  if (!fresh && !bypass && kisTestCache.body && Date.now() - kisTestCache.at < KIS_TEST_TTL_MS) {
    res.setHeader('X-Cache', 'HIT-memory');
    return sendJson(res, 200, { ...kisTestCache.body, cached: true }, 'no-store');
  }
  try {
    const body = await buildKisTestBody(q || {});
    kisTestCache.at = Date.now();
    kisTestCache.body = body;
    res.setHeader('X-Cache', 'MISS');
    return sendJson(res, 200, body, 'no-store');
  } catch (e) {
    return sendJson(
      res,
      200,
      {
        ok: false,
        mode: 'kis-test',
        configured: kis.isConfigured(),
        tokenOk: false,
        errors: [{ stage: 'unexpected', message: String((e && e.message) || e) }],
        generatedAt: new Date().toISOString(),
      },
      'no-store',
    );
  }
}

/* ------------------- 종목별 최신 뉴스 (?code=005930&news=1) ------------------- */
/**
 * 관제탑 종목 모달·증시노트 1초 진단 하단의 '📰 관련 재료·최신 뉴스' 전용 라우트.
 *  · Vercel Hobby 함수 12개 한도가 꽉 차 있어 새 api/*.js 를 만들지 않고 여기에 news=1 로 붙인다.
 *  · 소스: 네이버 증권 모바일 종목 뉴스 API (m.stock.naver.com/api/news/stock/{code})
 *    → 기사마다 {total, items:[…]} 그룹으로 내려오므로 items 를 펼친다.
 *  · 제목·시각·언론사·링크만 그대로 옮긴다. 없는 뉴스는 만들지 않는다(news: [] + message).
 *
 *  📌 2026-12-09 사용자 지시 — "급등 재료가 사회공헌·단순 시황 기사에 묻히지 않게".
 *   · 원인: 20건을 **최신 시각순으로만** 잘라 5건을 내려서, 장 마감 뒤 올라온 사회공헌 보도자료와
 *     지수 시황 기사가 실제 재료(수주·핫종목·그룹 수급)를 4~5번째로 밀어냈다(현대모비스 012330 실측).
 *   · 해결: 30건을 받아 ① 같은 기사 중복 제거 ② 제목·요약에 실제로 적힌 단어로만 재료성 점수를 매겨
 *     **재료 우선 정렬** ③ 상위 5건(요청 시 7건) 반환. 기사 내용을 새로 쓰거나 사유를 합성하지 않는다.
 *   · 점수는 제목의 재료 키워드(+), 사회공헌·지면 안내·단순 시황(−), 종목명 등장(+)으로 계산하고,
 *     **같은 점수대(4점 폭) 안에서는 최신 시각순**을 지킨다(사용자 지시: "같은 점수대에서는 최신 시간순").
 */
const NEWS_CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=120';
const NEWS_TTL_MS = 60000;
const NEWS_MAX = 5;
const NEWS_MAX_LIMIT = 7;
const NEWS_RAW_PAGESIZE = 30;
const newsCache = new Map();

/* 재료성 가중치 — 기사 **제목**에 실제로 적힌 단어만 센다(추측·사유 합성 없음).
 *  POS: 재료·주가 동인 / NEG: 사회공헌·지면 안내·단순 시황 (뒤로 보낸다) */
const NEWS_POS_RULES = [
  [/\[특징주\]/i, 7, '특징주'],
  [/\[핫종목\]/i, 7, '핫종목'],
  [/\[종목\s*NOW\]/i, 5, '종목NOW'],
  [/\[단독\]/i, 2, '단독'],
  [/(상한가|하한가)/, 6, '상한가'],
  [/(급등|폭등|급반등|폭락)/, 6, '급등'],
  [/(신고가|신저가)/, 5, '신고가'],
  [/돌파/, 4, '돌파'],
  [/수주/, 6, '수주'],
  [/계약/, 4, '계약'],
  [/공급/, 3, '공급'],
  [/(업무협약|MOU)/, 4, 'MOU'],
  [/(인수|합병|빅딜)/, 5, '인수합병'],
  [/(유상증자|무상증자|감자|액면분할)/, 4, '자본변동'],
  [/(실적|어닝)/, 5, '실적'],
  [/(영업익|영업이익|흑자|적자|매출)/, 4, '실적지표'],
  [/(임상|FDA|허가|신약|승인)/, 5, '임상허가'],
  [/(개발|출시|공개|선보)/, 2, '개발출시'],
  [/CES/, 4, 'CES'],
  [/(AI|인공지능)/i, 2, 'AI'],
  [/(로봇|휴머노이드|자율주행)/, 3, '로봇'],
  [/(목표가|목표주가)/, 5, '목표가'],
  [/(상향|하향)/, 3, '목표가조정'],
  [/(수혜|기대감|모멘텀|재료)/, 3, '수혜기대'],
  [/(외국인|기관|순매수)/, 2, '수급'],
  [/(세액공제|보조금|지원금|규제완화)/, 4, '정책'],
  [/특허/, 2, '특허'],
  [/(증설|공장|진출)/, 2, '증설진출'],
  [/(강세|약세)/, 3, '강약세'],
];
const NEWS_NEG_RULES = [
  [/(사회공헌|봉사|기부|나눔|헌혈|무료급식|환경정화)/, -14, '사회공헌'],
  [/(유공자|시상식|수상|어워즈|공로|표창)/, -10, '시상'],
  [/(캠페인|장학|후원|전시회|박람회)/, -8, '캠페인'],
  [/(어린이|교통안전|교육기부|멘토링)/, -5, '교육행사'],
  [/(부고|인사|동정|포토|화보)/, -10, '지면안내'],
  [/(다이제스트|프리미엄9|오늘의 운세|날씨)/, -8, '묶음·생활'],
  [/(검색어|검색 트렌드|인기 검색어)/, -8, '검색어목록'],
  [/\[증시\s*인사이트\]/, -8, '시황코너'],
  [/\[(오늘의증시|오늘의 증시)\]/, -6, '시황코너'],
];
const NEWS_STOCK_TAG_HITS = ['특징주', '핫종목', '종목NOW', '종목명', '종목명(요약)', '종목명(목적어)'];

/** 제목에서 공백·문장부호를 지운 키 — 같은 기사가 두 번 오는 것을 막는다 */
function newsTitleKey(t) {
  return String(t || '').replace(/[^0-9A-Za-z가-힣]/g, '').toLowerCase();
}

/**
 * 기사 1건의 재료성 점수 — 제목의 키워드 + 종목명 등장 위치로만 계산한다.
 *  · 종목명이 제목에 있으면 +14, 다만 "케이엔알시스템, 현대모비스 인도법인에…"처럼
 *    **다른 회사가 주어이고 우리 종목이 목적어로만** 나오면 +5로 낮춘다(타사 수주 기사).
 *  · 종목명이 요약(네이버가 주는 본문 앞부분)에만 있으면 +9.
 *  · 종목명이 제목·요약 어디에도 없으면 재료 점수를 ½로 줄인다 — 네이버 태그 목록에는
 *    다른 종목의 핫종목·상한가 기사도 섞여 오기 때문에, 종목이 직접 언급된 기사가 먼저 와야 한다.
 *  · 종목명·특별코너 없이 코스피/코스닥/증시/지수만 다루면 −6(지수 시황).
 */
function scoreNewsItem(row, stockName) {
  const title = String(row.title || '');
  const body = String(row.excerpt || '');
  let score = 0;
  const hits = [];
  for (const rule of NEWS_POS_RULES) {
    if (rule[0].test(title)) { score += rule[1]; hits.push(rule[2]); }
  }
  for (const rule of NEWS_NEG_RULES) {
    if (rule[0].test(title)) { score += rule[1]; hits.push(rule[2]); }
  }
  const name = String(stockName || '').trim();
  let named = false;
  if (name) {
    const at = title.indexOf(name);
    if (at >= 0) {
      const asObject = /,\s*$/.test(title.slice(0, at));
      score += asObject ? 5 : 14;
      hits.push(asObject ? '종목명(목적어)' : '종목명');
      named = true;
    } else if (body.indexOf(name) >= 0) {
      score += 9;
      hits.push('종목명(요약)');
      named = true;
    }
  }
  const stockCentric = hits.some((h) => NEWS_STOCK_TAG_HITS.indexOf(h) >= 0);
  if (!stockCentric) {
    if (/(코스피|코스닥|국내증시|증시|지수)/.test(title)) {
      score -= 6;
      hits.push('지수시황');
    }
    if (/(마감|체크포인트|마켓시그널|애프터마켓|시황|장세|개장|휴장)/.test(title)) {
      score -= 4;
      hits.push('시장Wrap');
    }
  }
  if (name && !named) {
    score = Math.round(score * 0.5 * 10) / 10;
    hits.push('종목명없음');
  }
  return { score, hits };
}

/** 재료 우선 정렬 — 같은 점수대(4점 폭)에서는 최신 시각순을 유지한다 */
function rankNewsRows(rows, stockName) {
  const scored = rows.map((r) => {
    const s = scoreNewsItem(r, stockName);
    return Object.assign({}, r, { materialScore: s.score, materialHits: s.hits });
  });
  scored.sort((a, b) => {
    const bandA = Math.floor(a.materialScore / 4);
    const bandB = Math.floor(b.materialScore / 4);
    if (bandA !== bandB) return bandB - bandA;
    return String(b.datetime).localeCompare(String(a.datetime));
  });
  return scored;
}

/** 종목명 — 뉴스 점수에 쓰려고 네이버 기본 정보에서 읽는다(실패하면 null, 점수는 제목 키워드만) */
async function fetchStockNameForNews(code) {
  try {
    const d = await fetchJson(`https://m.stock.naver.com/api/stock/${code}/basic`, {
      headers: NAVER_HEADERS,
      timeout: 5000,
    });
    return d && d.stockName ? String(d.stockName).trim() : null;
  } catch (e) {
    return null;
  }
}

function decodeNewsEntities(s) {
  return String(s == null ? '' : s)
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 'YYYYMMDDHHMM' → { date:'YYYY-MM-DD', time:'HH:MM', isToday } (KST 기준) */
function parseNewsStamp(raw) {
  const m = String(raw || '').match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/);
  if (!m) return { date: null, time: null, isToday: false };
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  const time = `${m[4]}:${m[5]}`;
  const now = new Date(Date.now() + 9 * 3600 * 1000); // KST
  const today = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;
  return { date, time, isToday: date === today };
}

async function fetchStockNews(code, limit, opts) {
  const o = opts || {};
  const want = Math.min(NEWS_MAX_LIMIT, Math.max(1, limit || NEWS_MAX));
  const url = `https://m.stock.naver.com/api/news/stock/${code}?pageSize=${NEWS_RAW_PAGESIZE}&page=1`;
  /* 종목명 조회는 뉴스와 동시에 — 뉴스 라우트가 한 번 더 기다리지 않게 한다 */
  const namePromise = o.withName
    ? fetchStockNameForNews(code).then((n) => n || o.fallbackName || null)
    : Promise.resolve(o.stockName || null);
  const [data, stockName] = await Promise.all([
    fetchJson(url, { headers: NAVER_HEADERS, timeout: 6000 }),
    namePromise,
  ]);
  const groups = Array.isArray(data) ? data : data && data.items ? [data] : [];
  const flat = [];
  for (const g of groups) {
    for (const it of (g && g.items) || []) {
      if (it && it.title) flat.push(it);
    }
  }
  const seen = new Set();
  const seenTitle = new Set();
  const rows = [];
  for (const it of flat) {
    const key = String(it.id || `${it.officeId}-${it.articleId}` || it.title);
    if (seen.has(key)) continue;
    seen.add(key);
    const title = decodeNewsEntities(it.titleFull || it.title);
    const tKey = newsTitleKey(title);
    if (tKey && seenTitle.has(tKey)) continue; // 같은 기사가 다른 묶음으로 중복될 때
    if (tKey) seenTitle.add(tKey);
    const stamp = parseNewsStamp(it.datetime);
    rows.push({
      title,
      press: it.officeName || null,
      datetime: String(it.datetime || ''),
      date: stamp.date,
      time: stamp.time,
      isToday: stamp.isToday,
      /* 요약 앞부분 — 화면에는 내보내지 않고 재료 점수(종목명 등장)에만 쓴다 */
      excerpt: decodeNewsEntities(it.body || '').slice(0, 300),
      url:
        it.mobileNewsUrl ||
        (it.officeId && it.articleId ? `https://n.news.naver.com/mnews/article/${it.officeId}/${it.articleId}` : null),
      source: 'naver-stock-news',
    });
  }
  /* 최신 시각순 원본 — 테마 탭의 '최근/과거 재료' 나눗셈은 이 순서를 그대로 쓴다 */
  const byTime = rows.slice().sort((a, b) => String(b.datetime).localeCompare(String(a.datetime)));
  const todayRows = byTime.filter((r) => r.isToday);
  const olderRows = byTime.filter((r) => !r.isToday);
  /* 당일 뉴스가 5건보다 적으면(종목에 따라 3건뿐인 날이 있다) **최근 7일 이내** 뉴스로만 채운다.
   *  · 7일을 넘긴 기사(예: 한국전자인증 6월 자사주 소각)를 '최신 뉴스'처럼 보여 주면 오해를 만든다.
   *  · 순서는 '당일(재료 우선) → 최근 7일(재료 우선)' — 오래된 기사가 오늘 기사보다 앞서지 않는다.
   *  · 이전 기사는 화면에 날짜(MM-DD)를 함께 찍어 오늘 기사와 구분한다. */
  const ageDays = (raw) => {
    const m = String(raw || '').match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/);
    if (!m) return null;
    const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+09:00`);
    return isFinite(t) ? (Date.now() - t) / 86400000 : null;
  };
  const recentOlder = olderRows.filter((r) => {
    const d = ageDays(r.datetime);
    return d !== null && d <= 7;
  });
  const ranked = todayRows.length
    ? rankNewsRows(todayRows, stockName).concat(rankNewsRows(recentOlder.slice(0, 20), stockName))
    : rankNewsRows(recentOlder.length ? recentOlder : olderRows, stockName);
  return {
    code,
    stockName: stockName || null,
    news: ranked.slice(0, want).map((r) => ({
      title: r.title,
      press: r.press,
      datetime: r.datetime,
      date: r.date,
      time: r.time,
      isToday: r.isToday,
      url: r.url,
      materialScore: r.materialScore,
      materialHits: r.materialHits,
      source: r.source,
    })),
    /* 화면·다른 라우트가 최신순이 필요할 때 쓰는 원본(요약 포함) */
    allNews: todayRows.length ? todayRows : olderRows,
    todayCount: todayRows.length,
    total: rows.length,
    basis: todayRows.length
      ? (todayRows.length < want && recentOlder.length ? '당일 뉴스 + 최근 7일 뉴스 보충' : '당일 뉴스')
      : '최근 뉴스(당일 없음)',
    ranking: 'material-first',
    rankingBasis:
      '제목의 재료 키워드(특징주·핫종목·수주·급등·목표가 등)와 종목명 등장으로 점수를 매겨 재료 기사 우선, ' +
      '같은 점수대는 최신순. 사회공헌·지면 안내·단순 지수 시황은 뒤로. 기사 원문 제목 그대로이며 사유를 합성하지 않습니다.',
    source: 'naver-stock-news',
  };
}

/* ---------------- 📐 1분봉 + F존·K존 (종목 모달 전용 · 2026-11-26) ----------------
 *  GET /api/stock-live?mode=minute&code=005930
 *   · 네이버 증권 1분봉(당일 09:00~15:30)을 그대로 내려주고, 같은 봉으로 F존·K존 파동을 계산해 함께 준다.
 *   · 봉이 없으면(휴장·신규 코드·응답 실패) ok:false + 사유만 내려 화면은 계산표만 보여준다.
 *   · 20초 메모리 캐시(lib/fkzone) + CDN 20초 캐시 — 모달을 여닫아도 매번 새로 받지 않는다.
 */
const MINUTE_CACHE_CONTROL = 'public, s-maxage=20, stale-while-revalidate=40';
const PREV_BUDGET_MS = 8000;

/** 시간 예산을 걸고 기다린다 — 늦으면 fallback 으로 넘어가 당일 봉이라도 내보낸다 */
function withBudget(promise, ms, fallback) {
  let timer = null;
  const guard = new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    guard,
  ]).then((v) => {
    if (timer) clearTimeout(timer);
    return v;
  }, (e) => {
    if (timer) clearTimeout(timer);
    throw e;
  });
}

/**
 * ?mode=minute&code=005930&prev=1 — 🗓 직전 거래일 1분봉(09:00~15:30)만.
 *  · 당일 1분봉 응답에 얹으면 KIS 과거 분봉(4~5페이지)을 기다리느라 모달 첫 화면이 늦어진다.
 *    그래서 별도 경로로 두고, 화면은 당일/전일을 **나란히** 받아 함께 그린다.
 *  · F존·K존(fk)은 당일 봉으로만 계산한다 — 이 경로는 차트용 데이터만 준다.
 */
async function handlePrevMinute(res, code, q, fresh) {
  const generatedAtKst = kstLabel(new Date());
  if (!CODE_RE.test(code)) {
    return sendJson(res, 400, { ok: false, reason: 'bad_code', mode: 'minute-prev', message: 'code=종목코드가 필요합니다.', prevCandles: [], generatedAtKst }, 'no-store');
  }
  const todayYmd = /^\d{8}$/.test(String(q.date || '')) ? String(q.date) : null;
  const NA = { ok: false, code, bars: [], reason: 'prev_unavailable' };
  let prev = null;
  try {
    prev = await withBudget(fkzone.fetchPrevMinuteBars(code, todayYmd, { fresh: Boolean(fresh) }), PREV_BUDGET_MS, NA);
  } catch (ePrev) {
    prev = { ok: false, code, bars: [], reason: String((ePrev && ePrev.message) || ePrev) };
  }
  const bars = (prev && prev.ok && Array.isArray(prev.bars)) ? prev.bars : [];
  return sendJson(res, 200, {
    ok: bars.length > 0,
    mode: 'minute-prev',
    code,
    date: bars.length ? prev.date : null,
    label: bars.length ? prev.label : null,
    count: bars.length,
    prevCandles: bars.map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })),
    prevCount: bars.length,
    prevOk: bars.length > 0,
    prevReason: bars.length ? null : (prev && prev.reason) || null,
    source: 'kis-FHKST03010230',
    generatedAtKst,
    cached: Boolean(prev && prev.cached),
  }, MINUTE_CACHE_CONTROL);
}

async function handleMinuteCandles(res, q, fresh) {
  const code = String(q.code || '').trim();
  const generatedAtKst = kstLabel(new Date());
  if (q.prev === '1') return handlePrevMinute(res, code, q, fresh);
  if (!CODE_RE.test(code)) {
    return sendJson(
      res,
      400,
      { ok: false, reason: 'bad_code', mode: 'minute', message: 'code=종목코드가 필요합니다.', candles: [], generatedAtKst },
      'no-store',
    );
  }
  let got = null;
  try {
    got = await fkzone.fetchMinuteBars(code, { fresh });
  } catch (e) {
    return sendJson(
      res,
      200,
      {
        ok: false, reason: 'fetch_failed', mode: 'minute', code,
        message: '네이버 1분봉 응답을 받지 못했습니다: ' + String((e && e.message) || e),
        candles: [], generatedAtKst,
      },
      'no-store',
    );
  }
  if (!got || !got.ok || !got.bars.length) {
    return sendJson(
      res,
      200,
      {
        ok: false, reason: 'no_candles', mode: 'minute', code,
        message: '오늘 1분봉이 없습니다(휴장·장전·응답 없음).',
        candles: [], generatedAtKst,
      },
      MINUTE_CACHE_CONTROL,
    );
  }
  const bars = got.bars;
  let high = -Infinity;
  let low = Infinity;
  bars.forEach((b) => { if (b.h > high) high = b.h; if (b.l < low) low = b.l; });
  const body = {
    ok: true,
    mode: 'minute',
    code,
    date: got.date,
    count: bars.length,
    session: '09:00~15:30',
    candles: bars.map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })),
    high,
    low,
    last: bars[bars.length - 1].c,
    lastAt: bars[bars.length - 1].t,
    fk: fkzone.computeFkZone(bars),
    generatedAtKst,
    cached: Boolean(got.cached),
  };
  /* 🍔 불개미 햄버거 — ?ham=1 로 물을 때만 (기준 대금 계산이 KIS 조회를 쓰므로 기본은 생략)
   *   · 기준: 과거 장대양봉 날 **09:15 이후(09:15~15:20) 3분봉 중 최대 거래대금** (메모리·Supabase·번들 캐시 우선)
   *   · 오늘: 09:15 이후(장중이면 현재까지) 3분봉 중 최대 거래대금 — 장전·휴장일은 직전 거래일
   *   · 3분봉 5선(눌림 타점)·20선은 이미 받은 오늘 1분봉으로 계산한다 */
  if (q.ham === '1') {
    try {
      const pctParam = q.pct === undefined || q.pct === '' ? null : Number(q.pct);
      const info = await hamburgerLib.inspect(code, { pctNow: Number.isFinite(pctParam) ? pctParam : null });
      info.ma20 = hamburgerLib.threeMinMA20(bars);
      info.last = bars[bars.length - 1].c;
      body.hamburger = info;
    } catch (e) {
      body.hamburger = { ok: false, code, reason: 'ham_error', message: String((e && e.message) || e) };
    }
  }
  return sendJson(res, 200, body, MINUTE_CACHE_CONTROL);
}

async function handleStockNews(res, q, fresh) {
  const code = String(q.code || '').trim();
  const generatedAtKst = kstLabel(new Date());
  if (!CODE_RE.test(code)) {
    return sendJson(
      res,
      400,
      { ok: false, reason: 'bad_code', message: 'code=6자리 종목코드가 필요합니다.', news: [], generatedAtKst },
      'no-store',
    );
  }
  /* 캐시 키에 요청 건수를 넣는다 — 5건을 캐시한 뒤 7건을 달라고 하면 5건이 그대로 나가던 문제 방지 */
  const wantN0 = Number(q.n);
  const wantN = Number.isFinite(wantN0) ? Math.min(NEWS_MAX_LIMIT, Math.max(1, Math.round(wantN0))) : NEWS_MAX;
  const key = `news:${code}:${wantN}`;
  if (!fresh) {
    const hit = newsCache.get(key);
    if (hit && Date.now() - hit.at < NEWS_TTL_MS) {
      res.setHeader('X-Cache', 'HIT-memory');
      return sendJson(res, 200, { ...hit.value, cached: true }, NEWS_CACHE_CONTROL);
    }
  }
  try {
    const out = await fetchStockNews(code, wantN, {
      withName: true,
      fallbackName: q.nm ? String(q.nm).trim() : null,
    });
    /* allNews(정렬 전 원본 30건)는 서버 내부용이다 — 응답에는 싣지 않는다(용량·요약문 노출 방지) */
    const { allNews, ...pub } = out;
    const body = {
      ok: true,
      mode: 'stock-news',
      ...pub,
      message: out.news.length ? null : '최근 관련 속보 없음',
      generatedAt: new Date().toISOString(),
      generatedAtKst,
    };
    newsCache.set(key, { at: Date.now(), value: body });
    if (newsCache.size > 200) {
      const oldest = newsCache.keys().next();
      if (!oldest.done) newsCache.delete(oldest.value);
    }
    res.setHeader('X-Cache', 'MISS');
    return sendJson(res, 200, body, NEWS_CACHE_CONTROL);
  } catch (e) {
    return sendJson(
      res,
      200,
      {
        ok: false,
        mode: 'stock-news',
        code,
        news: [],
        message: '뉴스 조회 실패',
        error: String((e && e.message) || e),
        generatedAtKst,
      },
      'no-store',
    );
  }
}

/* ==========================================================================
 * 종목 소속 테마 · 오늘 테마 신호등 · 최근/과거 재료  (?mode=theme&code=005930)
 * --------------------------------------------------------------------------
 *  · 종목→테마 역색인은 public/data/theme-membership.json (scripts/build_theme_membership.py 가 생성).
 *    네이버는 '테마→구성종목'만 주므로, 전체 테마를 한 번 훑어 역색인을 만들어 둔다(구성은 자주 안 바뀜).
 *  · 오늘의 테마 순위·등락률은 네이버 테마 랭킹 실측(전체 N개)을 그대로 읽어 계산한다(값을 만들지 않음).
 *  · 신호등 규칙(화면에도 같은 문구를 적는다)
 *      · 관제탑 직전 거래일 주도 테마 Top8 에 든 테마면 그 순위로 판정(관제탑 데이터와 대조).
 *      🟢 주요 주도테마 : 순위 10위 이내이면서 (테마 평균 +1% 이상 또는 테마 상위4 평균 +3% 이상)
 *      🟡 순환·관심 테마 : 순위 30위 이내이거나 테마 평균 +1% 이상 또는 상위4 평균 0% 이상
 *      ⚪ 비주류·개별주 : 그 밖
 *  · 테마 점수(0~100) = 순위 백분위 40% + 테마 강도(상위4 평균 등락률) 60% — 구성값도 함께 내려준다.
 *  · 장전(PREOPEN)·주말처럼 랭킹이 전부 0.00% 면 직전 거래일 주도 테마 파일로 판정하고 basis 에 밝힌다.
 *  · 재료는 네이버 종목뉴스 실측만 쓴다(제목·언론사·시각·링크). 지어낸 해석은 넣지 않는다.
 *  · 캐시: 인스턴스 메모리 90초 + CDN public, s-maxage=120, stale-while-revalidate=300
 * ========================================================================== */
const THEME_CACHE_CONTROL = 'public, s-maxage=120, stale-while-revalidate=300';
const THEME_LIST_URL = 'https://m.stock.naver.com/api/stocks/theme';
const THEME_DETAIL_URL = 'https://m.stock.naver.com/api/stocks/theme/';
const THEME_EXCLUDE_RE = /(스팩|SPAC|우선주|ETF|ETN|리츠|인버스|레버리지)/i;
const THEME_RANK_TTL_MS = 180000;
const themeCache = new Map();

/* 종목→테마 색인 (배포 산출물 public/data 에 포함) */
let THEME_MEMBER = null;
try {
  THEME_MEMBER = require('../public/data/theme-membership.json');
} catch (e) {
  THEME_MEMBER = null;
}
/* 직전 거래일 장마감 기준 주도 테마 Top 8 (장전·주말 폴백) */
let THEME_PREV = null;
try {
  THEME_PREV = require('../public/data/last-dynamic-themes.json');
} catch (e) {
  THEME_PREV = null;
}

let THEME_RANK_MEM = { at: 0, rows: null, total: 0, marketStatus: null };

/** 네이버 테마 랭킹 전체(약 265개) — 100개씩 3페이지. 3분 메모리 캐시. */
async function fetchThemeRanking(fresh) {
  if (!fresh && THEME_RANK_MEM.rows && Date.now() - THEME_RANK_MEM.at < THEME_RANK_TTL_MS) {
    return { ...THEME_RANK_MEM, cached: true };
  }
  const groups = [];
  let total = 0;
  let marketStatus = null;
  for (let page = 1; page <= 3; page += 1) {
    const d = await fetchJson(`${THEME_LIST_URL}?page=${page}&pageSize=100`, {
      headers: NAVER_HEADERS,
      timeout: 6000,
    });
    const g = (d && d.groups) || [];
    if (d && d.marketStatus) marketStatus = d.marketStatus;
    const t = parseNum(d && d.totalCount);
    if (t) total = t;
    groups.push(...g);
    if (!g.length || groups.length >= total) break;
  }
  const rows = groups
    .map((g) => {
      const cnt = parseNum(g.totalCount) || 0;
      const rise = parseNum(g.riseCount) || 0;
      return {
        no: parseNum(g.no),
        name: String(g.name || '').replace(/\s+/g, ' ').trim(),
        changeRate: parseNum(g.changeRate),
        riseCount: rise,
        fallCount: parseNum(g.fallCount) || 0,
        totalCount: cnt,
        riseRatio: cnt ? Number(((rise / cnt) * 100).toFixed(1)) : null,
      };
    })
    .filter((g) => g.no && g.name && !THEME_EXCLUDE_RE.test(g.name) && typeof g.changeRate === 'number')
    .sort((a, b) => b.changeRate - a.changeRate || (b.riseRatio || 0) - (a.riseRatio || 0));
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });
  THEME_RANK_MEM = { at: Date.now(), rows, total: rows.length, marketStatus };
  return { ...THEME_RANK_MEM, cached: false };
}

function themeKey(name) {
  return String(name || '')
    .replace(/\([^)]*\)/g, '')
    .replace(/(테마|관련|수혜|급등|신규)/g, '')
    .replace(/[\s·\-_/]/g, '')
    .toLowerCase();
}

/* 테마 상위 4종목 평균 등락률 — 네이버 테마 상세의 종목별 등락률(fluctuationsRatio) 실측.
 *  관제탑 주도테마맵이 쓰는 '노출 상위 4종목 평균'과 같은 재료를, 이 종목의 테마에 대해서만 계산한다. */
function themeTopNAvg(detail, n) {
  const stocks = (detail && detail.stocks) || [];
  const pcts = stocks
    .map((s) => parseNum(s && s.fluctuationsRatio))
    .filter((v) => typeof v === 'number')
    .sort((a, b) => b - a)
    .slice(0, n);
  if (!pcts.length) return null;
  return Number((pcts.reduce((a, b) => a + b, 0) / pcts.length).toFixed(2));
}

function themeTop4Avg(detail) {
  return themeTopNAvg(detail, 4);
}

/**
 * 테마 신호등 — 화면에 같은 규칙 문구를 적는다.
 *  · 관제탑 직전 거래일 주도 테마 Top8에 든 테마면 그 순위로 판정(관제탑 데이터와 대조).
 *  · 아니면 네이버 테마 랭킹 실측(전체 N개) 순위 + 테마 상위4 평균으로 판정.
 *      🟢 주요 주도테마 : 순위 10위 이내이면서 (테마 평균 +1% 이상 또는 상위4 평균 +3% 이상)
 *      🟡 순환·관심 테마 : 순위 30위 이내이거나 테마 평균 +1% 이상 또는 상위4 평균 0% 이상
 *      ⚪ 비주류·개별주 : 그 밖
 */
function themeSignal(ctx) {
  const rank = Number(ctx.rank) || null;
  const total = Number(ctx.total) || null;
  const c = Number(ctx.changeRate);
  const t4 = Number(ctx.top4Avg);
  const prev = Number(ctx.prevTopRank) || null;
  if (ctx.prevExposed && prev) {
    return {
      key: 'green',
      label: '🟢 주요 주도테마',
      note: '직전 거래일 주도 테마 Top8 ' + prev + '위 · 노출 종목',
      basis: 'prev-day-top8',
    };
  }
  if (rank && rank <= 10 && ((isFinite(c) && c >= 1) || (isFinite(t4) && t4 >= 3))) {
    return { key: 'green', label: '🟢 주요 주도테마', note: '테마 순위 ' + rank + '/' + total + '위', basis: 'live-rank' };
  }
  if ((rank && rank <= 30) || (isFinite(c) && c >= 1) || (isFinite(t4) && t4 >= 0)) {
    return {
      key: 'yellow',
      label: '🟡 순환·관심 테마',
      note: rank ? '테마 순위 ' + rank + '/' + total + '위' : '테마 상위4 평균 기준',
      basis: 'live-rank',
    };
  }
  if (rank) return { key: 'gray', label: '⚪ 비주류·개별주', note: '테마 순위 ' + rank + '/' + total + '위', basis: 'live-rank' };
  return { key: 'none', label: '⚪ 확인 불가', note: '테마 순위를 받지 못했습니다', basis: 'none' };
}

/** 테마 점수(0~100) = 순위 백분위 40% + 테마 강도(상위4 평균 등락률) 60% */
function themeScore(ctx) {
  const rank = Number(ctx.rank) || null;
  const total = Number(ctx.total) || null;
  const prev = Number(ctx.prevTopRank) || null;
  let rankScore = null;
  if (rank && total > 1) rankScore = Math.round((1 - (rank - 1) / (total - 1)) * 100);
  else if (prev) rankScore = Math.round((1 - (prev - 1) / 7) * 100);
  const useTop4 = isFinite(Number(ctx.top4Avg));
  const strength = useTop4 ? Number(ctx.top4Avg) : Number(ctx.changeRate);
  const strengthScore = isFinite(strength) ? Math.round(Math.max(0, Math.min(100, 50 + strength * 5))) : null;
  if (rankScore == null || strengthScore == null) return null;
  return {
    score: Math.round(rankScore * 0.4 + strengthScore * 0.6),
    rankScore,
    strengthScore,
    strengthBasis: useTop4 ? 'top4Avg' : 'changeRate',
  };
}

async function handleStockTheme(res, q, fresh) {
  const code = String(q.code || '').trim();
  const generatedAtKst = kstLabel(new Date());
  if (!CODE_RE.test(code)) {
    return sendJson(
      res,
      400,
      { ok: false, reason: 'bad_code', mode: 'stock-theme', message: 'code=6자리 종목코드가 필요합니다.', generatedAtKst },
      'no-store',
    );
  }
  const key = `theme:${code}`;
  if (!fresh) {
    const hit = themeCache.get(key);
    if (hit && Date.now() - hit.at < 90000) {
      res.setHeader('X-Cache', 'HIT-memory');
      return sendJson(res, 200, { ...hit.value, cached: true }, THEME_CACHE_CONTROL);
    }
  }
  if (!THEME_MEMBER || !THEME_MEMBER.byCode) {
    return sendJson(
      res,
      200,
      {
        ok: false,
        reason: 'no_membership',
        mode: 'stock-theme',
        code,
        message: '테마 색인(data/theme-membership.json)이 없어 소속 테마를 확인할 수 없습니다.',
        generatedAtKst,
      },
      'no-store',
    );
  }

  const errors = [];
  const owned = Array.isArray(THEME_MEMBER.byCode[code]) ? THEME_MEMBER.byCode[code] : [];

  let ranking = null;
  try {
    ranking = await fetchThemeRanking(fresh);
  } catch (e) {
    errors.push('테마 랭킹: ' + String((e && e.message) || e));
  }

  /* 장전·주말처럼 오늘 랭킹이 전부 0.00% 인지 — 그때는 직전 거래일 주도 테마로 판정 */
  const allZero = !ranking || !ranking.rows.length || ranking.rows.every((r) => !r.changeRate);
  const prevTop =
    THEME_PREV && Array.isArray(THEME_PREV.themes)
      ? THEME_PREV.themes
          .filter((t) => t && t.name)
          .map((t, i) => ({
            rank: t.rank || i + 1,
            name: t.name,
            /* 표시·판정 기준 = 실질 대장 등락률(baselinePct). 옛 파일이면 노출 4종목 평균으로 폴백.
             *  (2026-11-23) top4Avg 는 타임X AI +182.71% 1종목에 탈모 치료가 +50.48% 로 보이던 값이다. */
            top4Avg: t.baselinePct != null ? t.baselinePct : t.top4Avg == null ? null : t.top4Avg,
            stocks: (t.stocks || []).map((x) => ({ code: String(x.code || ''), name: x.name || null })),
          }))
      : [];

  const byNo = new Map();
  if (ranking) ranking.rows.forEach((r) => byNo.set(String(r.no), r));

  const themes = owned.map((t) => {
    const live = byNo.get(String(t.no)) || null;
    const prev = prevTop.find((p) => themeKey(p.name) === themeKey(t.name)) || null;
    const prevExposed = Boolean(prev && (prev.stocks || []).some((x) => String(x.code) === code));
    return {
      no: t.no,
      name: t.name,
      rank: live ? live.rank : null,
      total: ranking ? ranking.rows.length : null,
      changeRate: live ? live.changeRate : null,
      riseCount: live ? live.riseCount : null,
      fallCount: live ? live.fallCount : null,
      stockCount: live ? live.totalCount : null,
      riseRatio: live ? live.riseRatio : null,
      prevTopRank: prev ? prev.rank : null,
      prevTopAvg: prev ? prev.top4Avg : null,
      prevExposed,
    };
  });
  /* 대표 테마 후보: 관제탑 직전 거래일 Top8 에 든 테마 → 그다음 오늘 순위가 높은 테마 */
  const order = (t) => [t.prevExposed ? 0 : t.prevTopRank ? 1 : 2, t.prevTopRank || 99, t.rank || 9999];
  const ranked = themes.slice().sort((a, b) => {
    const A = order(a);
    const B = order(b);
    for (let i = 0; i < A.length; i += 1) {
      if (A[i] !== B[i]) return A[i] - B[i];
    }
    return 0;
  });
  const shown = ranked.slice(0, 6);
  const primary = shown[0] || null;

  /* 대표 테마 상세 — 테마 설명 · 이 종목이 그 테마에 들어온 이유 · 상위4 평균 등락률(실측) */
  let description = null;
  let stockNote = null;
  let top4Avg = null;
  let top5Avg = null;
  let top4 = [];
  let top5 = [];
  if (primary) {
    try {
      const d = await fetchJson(`${THEME_DETAIL_URL}${primary.no}?page=1&pageSize=100`, {
        headers: NAVER_HEADERS,
        timeout: 6000,
      });
      description = (d && d.themeDescription) || null;
      const map = (d && d.themeItemInfoMap) || {};
      stockNote = map[code] || null;
      top4Avg = themeTopNAvg(d, 4);
      top5Avg = themeTopNAvg(d, 5);
      const topRows = ((d && d.stocks) || [])
        .map((s) => ({
          code: s.itemCode || null,
          name: s.stockName || null,
          changePct: parseNum(s.fluctuationsRatio),
          value: parseNum(s.accumulatedTradingValue),
        }))
        .filter((s) => s.code && typeof s.changePct === 'number')
        .sort((a, b) => b.changePct - a.changePct);
      top4 = topRows.slice(0, 4);
      top5 = topRows.slice(0, 5);
    } catch (e) {
      errors.push('테마 상세: ' + String((e && e.message) || e));
    }
    if (top4Avg == null) top4Avg = primary.prevTopAvg;
    /* 상위 5종목 평균(2026-12-02 사용자 요청 #84370) — 화면에 보이는 테마 등락률 기준.
     *  상세를 받지 못하면 만들지 않고 null 로 두며, 화면은 기존 값(미확인)을 보인다. */
    primary.top4Avg = top4Avg == null ? null : top4Avg;
    primary.top5Avg = top5Avg == null ? null : top5Avg;
    primary.avgLabel = top5Avg == null ? null : '상위 5종목 평균';
    primary.avgBasisCount = top5.length || null;
  }

  const signal = primary
    ? themeSignal({
        rank: primary.rank,
        total: primary.total,
        changeRate: primary.changeRate == null ? null : primary.changeRate,
        top4Avg,
        prevTopRank: primary.prevTopRank,
        prevExposed: primary.prevExposed,
      })
    : { key: 'gray', label: '⚪ 비주류·개별주', note: '등록된 테마 구성종목에 없음', basis: 'none' };
  const score = primary
    ? themeScore({
        rank: primary.rank,
        total: primary.total,
        changeRate: primary.changeRate,
        top4Avg,
        prevTopRank: primary.prevTopRank,
      })
    : null;

  /* 이 종목의 오늘 등락률(체커가 시세 카드에서 받은 값)과 테마 방향을 비교 — 판정이 아니라 사실 표시 */
  const stockPct = parseNum(q.pct);
  let align = null;
  if (stockPct != null && primary) {
    const pctTxt = (stockPct > 0 ? '+' : '') + stockPct.toFixed(2) + '%';
    const themeStrong = signal.key === 'green' || (isFinite(Number(top4Avg)) && Number(top4Avg) >= 0.5);
    const themeTxt = isFinite(Number(top5Avg)) ? '테마 상위5 평균 ' + (Number(top5Avg) > 0 ? '+' : '') + Number(top5Avg).toFixed(2) + '%' : (isFinite(Number(top4Avg)) ? '테마 상위4 평균 ' + (Number(top4Avg) > 0 ? '+' : '') + Number(top4Avg).toFixed(2) + '%' : null);
    if (themeStrong && stockPct < -1) {
      align = {
        key: 'against',
        text: (themeTxt ? themeTxt + '인데 ' : '테마는 강세인데 ') + '이 종목은 ' + pctTxt + ' 역행 — 테마를 따라가지 못했습니다',
      };
    } else if (signal.key === 'gray' && stockPct > 3) {
      align = { key: 'solo', text: '테마는 비주류인데 이 종목만 ' + pctTxt + ' — 개별 재료·수급으로 봐야 합니다' };
    } else if (themeStrong && stockPct > 1) {
      align = { key: 'with', text: (themeTxt || '테마 강세') + ' · 이 종목 ' + pctTxt + ' — 같은 방향' };
    }
  }

  /* 재료 — 네이버 종목뉴스 실측 20건에서 최근/과거를 나눈다(해석·추정 없음).
   *  · 2026-12-09 뉴스 라우트가 '재료 우선 정렬'로 바뀌었지만, 이 테마 화면의 '최근/과거'는
   *    시각 기준이어야 하므로 정렬 전 원본(allNews)을 쓴다. */
  let recent = [];
  let past = [];
  let newsMeta = null;
  try {
    const out = await fetchStockNews(code, 20);
    const all = out.allNews || out.news || [];
    const ageDays = (n) => {
      const raw = String((n && n.datetime) || '');
      const iso = raw.replace(/(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/, '$1-$2-$3T$4:$5:00+09:00');
      const t = Date.parse(iso);
      return isFinite(t) ? (Date.now() - t) / 86400000 : null;
    };
    /* allNews 행에는 재료 점수용 요약(excerpt)이 붙어 있다 — 화면으로는 내보내지 않는다 */
    const pub = (r) => {
      const { excerpt, ...rest } = r;
      return rest;
    };
    recent = all.slice(0, 3).map(pub);
    past = all
      .slice(3)
      .filter((n) => {
        const d = ageDays(n);
        return d == null || d >= 1.5;
      })
      .slice(0, 3)
      .map(pub);
    newsMeta = {
      total: out.total || all.length,
      todayCount: out.todayCount || 0,
      basis: out.basis || null,
      source: 'naver-stock-news',
    };
  } catch (e) {
    errors.push('종목 뉴스: ' + String((e && e.message) || e));
  }

  const body = {
    ok: true,
    mode: 'stock-theme',
    code,
    marketStatus: ranking ? ranking.marketStatus : null,
    basisLabel:
      allZero && prevTop.length
        ? `직전 거래일(${THEME_PREV.shortLabel || THEME_PREV.basisLong || '직전'}) 주도 테마 기준`
        : `네이버 테마 랭킹 실측 · 전체 ${ranking ? ranking.rows.length : 0}개 테마`,
    basis: allZero && prevTop.length ? 'prev-day-dynamic' : 'naver-theme-rank',
    themeTotal: ranking ? ranking.rows.length : null,
    themeCountOwned: owned.length,
    primary,
    themes: shown,
    signal,
    score,
    stockPct: stockPct == null ? null : stockPct,
    align,
    top4,
    top5,
    /* 2026-12-02 — 테마 등락률 표시 기준 = 상위 5종목 평균 */
    avgLabel: top5Avg == null ? null : '상위 5종목 평균',
    description,
    stockNote,
    prevDayTop: prevTop.slice(0, 8),
    prevDayLabel: THEME_PREV ? THEME_PREV.shortLabel || null : null,
    leading: ranking
      ? ranking.rows.slice(0, 5).map((r) => ({ rank: r.rank, name: r.name, changeRate: r.changeRate }))
      : prevTop.slice(0, 5),
    news: { recent, past, ...(newsMeta || {}) },
    membershipAsOf: THEME_MEMBER.updatedAt || null,
    errors,
    generatedAt: new Date().toISOString(),
    generatedAtKst,
  };

  themeCache.set(key, { at: Date.now(), value: body });
  if (themeCache.size > 200) {
    const oldest = themeCache.keys().next();
    if (!oldest.done) themeCache.delete(oldest.value);
  }
  res.setHeader('X-Cache', 'MISS');
  return sendJson(res, 200, body, THEME_CACHE_CONTROL);
}

/* ==========================================================================
 * 🗺️ 테마 히트맵 (?mode=theme_map) · 테마 구성종목 주요순 (?mode=theme_members)
 * 🔎 테마 이름 찾기 (?mode=theme_search)
 * --------------------------------------------------------------------------
 *  · 구성종목·테마 평균은 네이버 증권 테마 상세 실측(/api/stocks/theme/{no})을 그대로 쓴다.
 *    - groupInfo.changeRate = 테마 전체 구성 평균 등락률(네이버 계산값)
 *    - stocks[].accumulatedTradingValue = 그 종목 거래대금(단위 백만원) → /100 하면 '억'
 *  · 값을 만들지 않는다 — 실패한 테마는 목록에서 빼고 errors 에 남긴다.
 *  · Vercel Hobby 함수 12개 한도 때문에 새 api/*.js 를 만들지 않고 이 파일의 mode 로 붙인다.
 * ========================================================================== */
const THEME_MAP_CACHE_CONTROL = 'public, s-maxage=120, stale-while-revalidate=300';
const THEME_MAP_TTL_MS = 120000;
const themeMapCache = new Map();

/* 오늘의 테마맵에 세울 대표 테마 — 네이버 테마 번호는 scripts/build_theme_membership.py 산출물 기준.
 *  (화면에 보이는 이름표는 label, 실제 테마명은 네이버 groupInfo.name 을 그대로 쓴다)
 *  · 2026-12-04: 양자암호/양자컴퓨팅(426)·보안주(정보)(55)·스테이블코인(582) 이 목록에 없어
 *    화면에서 통째로 빠졌다(사용자 지적). 네이버 테마 번호를 실측 확인해 세 테마를 넣었다. */
const THEME_MAP_PICK = [
  { no: 155, label: '반도체 대표' },
  { no: 12, label: '반도체 장비' },
  { no: 14, label: '반도체 재료' },
  { no: 307, label: '시스템반도체' },
  { no: 64, label: '2차전지' },
  { no: 446, label: '2차전지 소재' },
  { no: 241, label: '바이오시밀러' },
  { no: 172, label: '제약' },
  { no: 175, label: '의료기기' },
  { no: 110, label: '화장품' },
  { no: 144, label: '방산' },
  { no: 30, label: '조선' },
  { no: 123, label: '전력설비' },
  { no: 205, label: '원전' },
  { no: 505, label: '로봇' },
  { no: 587, label: '피지컬AI' },
  { no: 42, label: '게임' },
  { no: 128, label: '엔터' },
  { no: 571, label: '밸류업' },
  { no: 159, label: '자동차' },
  { no: 200, label: '우주항공' },
  { no: 165, label: '은행' },
  { no: 151, label: '증권' },
  { no: 136, label: '유통' },
  { no: 191, label: '태양광' },
  { no: 426, label: '양자암호' },
  { no: 55, label: '보안주' },
  { no: 582, label: '스테이블코인' },
];

/* 🧭 실시간 합집합 — 고정 대표 목록만 쓰면 새 주도 테마(초전도체·유심·CXL 등)가 통째로 빠진다.
 *  · 네이버 테마 랭킹(등락률 순)에서 고정 목록에 없는 테마를 최대 20개 후보로 더한다.
 *  · 🧹 2026-12-04 사용자 지시: 대표 28테마는 대금이 밀려도 **그대로 남기고**,
 *    동적 테마는 '대금 1·2위 종목이 이미 다른 타일의 1·2위와 같은' 중복만 걸러 새 축만 채운다.
 *    → S7·IT 대표주·HBM·소캠·CXL 처럼 삼성전자·SK하이닉스를 다시 세운 타일은 빠지고,
 *      제약·화장품·조선·게임 같은 대표 테마가 30칸 밖으로 밀려나지 않는다.
 *  · 총 타일 상한 32개 = 대표 28개 + 새 축 테마 최대 4개.
 *  · 상세 요청은 mapLimit(THEME_MAP_FETCH_LIMIT)로 묶어 네이버를 한꺼번에 때리지 않는다.
 *  · 응답 캐시는 그대로(인스턴스 120초 + CDN s-maxage=120). */
const THEME_MAP_MAX = 32;
const THEME_MAP_DYNAMIC_MAX = 20;
const THEME_MAP_FETCH_LIMIT = 8;

/** 고정 대표 + 네이버 실시간 급등 테마 후보(중복 번호·같은 이름은 제외) */
async function buildThemeMapCandidates(errors) {
  const fixed = THEME_MAP_PICK.map((p) => ({ no: p.no, label: p.label, dynamic: false, rank: null }));
  const seenNo = new Set(fixed.map((p) => String(p.no)));
  const seenKey = new Set(fixed.map((p) => themeKey(p.label)));
  const dynamic = [];
  let rankTotal = null;
  try {
    const rank = await fetchThemeRanking(false);
    rankTotal = rank && rank.total ? rank.total : null;
    const rows = (rank && Array.isArray(rank.rows)) ? rank.rows : [];
    for (const r of rows) {
      if (dynamic.length >= THEME_MAP_DYNAMIC_MAX) break;
      if (!r || !r.no || typeof r.changeRate !== 'number') continue;
      const noKey = String(r.no);
      if (seenNo.has(noKey)) continue;
      const k = themeKey(r.name);
      if (k && seenKey.has(k)) continue;
      seenNo.add(noKey);
      if (k) seenKey.add(k);
      dynamic.push({ no: r.no, label: r.name || null, dynamic: true, rank: r.rank || null, changeRate: r.changeRate });
    }
  } catch (e) {
    errors.push(`theme-rank: ${String((e && e.message) || e)}`);
  }
  return { candidates: fixed.concat(dynamic), fixedCount: fixed.length, dynamicCount: dynamic.length, rankTotal };
}

/** 동시 실행 수를 제한한 map — 네이버 응답을 한꺼번에 수십 개 때리지 않는다 */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  const worker = async () => {
    for (;;) {
      const i = cursor;
      cursor += 1;
      if (i >= items.length) return;
      try {
        out[i] = await fn(items[i], i);
      } catch (e) {
        out[i] = { __error: String((e && e.message) || e) };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

/** 테마 상세 → { no, name, changeRate, riseCount, fallCount, stockCount, description, stocks[] } */
async function fetchThemeDetail(no) {
  const d = await fetchJson(`${THEME_DETAIL_URL}${no}?page=1&pageSize=100`, {
    headers: NAVER_HEADERS,
    timeout: 7000,
  });
  const g = (d && d.groupInfo) || {};
  const stocks = ((d && d.stocks) || [])
    .map((s) => {
      const valueMil = parseNum(s.accumulatedTradingValue); // 백만원 단위
      return {
        code: s.itemCode || null,
        name: s.stockName || null,
        price: parseNum(s.closePrice),
        changePct: parseNum(s.fluctuationsRatio),
        valueEok: valueMil == null ? null : Math.round(valueMil) / 100, // 백만원 → 억
        market: (s.stockExchangeType && s.stockExchangeType.name) || null,
        tradedAt: s.localTradedAt || null,
      };
    })
    .filter((s) => s.code && s.name);
  return {
    no: parseNum(g.no) || Number(no),
    name: String(g.name || '').trim() || null,
    changeRate: parseNum(g.changeRate),
    riseCount: parseNum(g.riseCount),
    fallCount: parseNum(g.fallCount),
    stockCount: parseNum(g.totalCount) || stocks.length,
    description: (d && d.themeDescription) || null,
    marketStatus: (d && d.marketStatus) || null,
    stocks,
  };
}

/** 테마 묶음 요약 — 거래대금 많은 종목부터, 타일에는 8개까지만 싣는다 */
function summarizeTheme(detail, label) {
  const stocks = detail.stocks.slice();
  const withValue = stocks.filter((s) => s.valueEok != null);
  const valueSum = withValue.reduce((a, s) => a + s.valueEok, 0);
  const quoted = stocks.filter((s) => s.changePct != null);
  const byValue = stocks
    .slice()
    .sort((a, b) => (b.valueEok || 0) - (a.valueEok || 0));
  const pcts = quoted.map((s) => s.changePct).sort((a, b) => b - a);
  const byPct = quoted.slice().sort((a, b) => b.changePct - a.changePct);
  const top4 = pcts.slice(0, 4);
  /* 🎯 타일 등락률 = 테마 안 등락률 상위 5종목 평균 (2026-12-02 사용자 요청 #84370).
   *  · 구성종목이 5개 미만이면 있는 종목 수 그대로 평균한다(빈 몫을 0으로 채우지 않는다).
   *  · 구성종목 목록이 아예 없을 때만 네이버 공식 전체 평균(changeRate)을 그대로 쓴다 —
   *    그때는 값의 출처가 다르므로 avgBasis 를 바꿔 화면이 밝힐 수 있게 한다. */
  const top5 = pcts.slice(0, 5);
  const top5Avg = top5.length
    ? Number((top5.reduce((a, b) => a + b, 0) / top5.length).toFixed(2))
    : null;
  const avg = top5Avg != null ? top5Avg : (detail.changeRate != null ? detail.changeRate : null);
  return {
    no: detail.no,
    name: detail.name,
    label: label || detail.name,
    avgPct: avg,
    avgPctNaver: detail.changeRate == null ? null : detail.changeRate,
    top5Avg,
    top5Count: top5.length,
    avgBasis: top5Avg != null ? 'top5' : (detail.changeRate != null ? 'naver-all' : null),
    avgLabel: top5Avg != null ? '상위 5종목 평균' : (detail.changeRate != null ? '네이버 전체 평균' : null),
    top5Names: byPct.slice(0, 5).map((s) => s.name).filter(Boolean),
    top4Avg: top4.length ? Number((top4.reduce((a, b) => a + b, 0) / top4.length).toFixed(2)) : null,
    valueEok: withValue.length ? Math.round(valueSum) : null,
    valueCount: withValue.length,
    riseCount: detail.riseCount,
    fallCount: detail.fallCount,
    stockCount: detail.stockCount,
    membersShown: byValue.length,
    stocks: byValue.slice(0, 8).map((s) => ({
      code: s.code,
      name: s.name,
      changePct: s.changePct,
      valueEok: s.valueEok == null ? null : Math.round(s.valueEok),
      price: s.price,
    })),
  };
}

/* 🧹 중복 테마 판정 (2026-12-04 사용자 지시)
 *  · 타일의 '얼굴'은 대금 1·2·3위 종목이다. 두 타일의 그 세 종목 중 2개 이상이 같으면
 *    같은 대형주를 다시 세운 타일(S7·HBM·소캠·CXL·IT 대표주)로 보고 동적 후보에서 뺀다.
 *  · 구성종목 전체가 아니라 상위 3개만 보는 이유: 반도체처럼 넓은 업종은 구성이 겹쳐도
 *    (초전도체·바이오인식) 타일 얼굴이 다르면 새 축으로 볼 수 있기 때문. */
function themeLeaderCodes(tile, n) {
  return ((tile && tile.stocks) || [])
    .slice(0, n || 3)
    .map((s) => s && s.code)
    .filter(Boolean);
}

/** 두 타일의 대금 상위 3종목이 몇 개 겹치는지 */
function themeLeaderOverlap(a, b) {
  const bc = themeLeaderCodes(b);
  return themeLeaderCodes(a).filter((c) => bc.indexOf(c) !== -1).length;
}

/* ==========================================================================
 * 🌅 NXT 프리마켓 테마 — 08:00~08:59(KRX PREOPEN)에는 네이버 테마 상세가
 *    전 종목 changePct=0 · 거래대금 null 을 준다. 그대로 내보내면 테마맵 타일이 전부
 *    0.00%가 되고, 실제로 NXT 에서 오르는 테마(온디바이스 AI·전고체 등)가 사라진다.
 *  · 그래서 프리마켓이거나 타일이 전부 0 이면 **NXT 실제 체결**을 종목→테마 색인
 *    (public/data/theme-membership.json byCode)으로 묶어 상위 5종목 평균·거래대금을 다시 센다.
 *  · NXT 체결이 하나도 없을 때만 직전 거래일 마감 스냅샷(last-dynamic-themes.json)으로 폴백한다.
 *  · 전 타일 0.00% 를 그대로 내려보내는 경로는 없다(2026-12-02 사용자 제보 #84590).
 * ========================================================================== */
const NXT_THEME_URL = 'https://stock.naver.com/api/domestic/market/stock/default';
const NXT_THEME_MEM_MS = 45000;
const nxtThemeMem = { at: 0, value: null };

/** NXT 랭킹 한 페이지 → 표준 체결 목록(체결 0건·주식 아닌 것 제외) */
async function fetchNxtThemeTradesPage(orderType, pageSize) {
  const url = NXT_THEME_URL +
    '?tradeType=NXT&marketType=ALL&orderType=' + encodeURIComponent(orderType) +
    '&startIdx=0&pageSize=' + String(pageSize);
  const rows = await fetchJson(url, { headers: ALERT_HEADERS, timeout: 4500 });
  if (!Array.isArray(rows)) return [];
  const out = [];
  rows.forEach((d) => {
    if (!d || !d.itemcode) return;
    if (String(d.type || '') !== 'ST') return;
    const vol = parseNum(d.tradeVolume);
    if (!(vol > 0)) return;
    const pct = parseNum(d.prevChangeRate);
    if (!Number.isFinite(pct)) return;
    out.push({
      code: String(d.itemcode),
      name: d.itemname || String(d.itemcode),
      price: parseNum(d.nowPrice),
      changePct: pct,
      value: parseNum(d.tradeAmount) || 0,
      volume: vol,
      market: d.sosok === '1' ? 'KOSDAQ' : d.sosok === '0' ? 'KOSPI' : null,
      session: d.tradingSessionType || null,
    });
  });
  return out;
}

/** NXT 체결(대금 상위 120 + 상승 상위 100 합집합·코드 중복 제거) — 45초 메모리 캐시 */
async function fetchNxtThemeTrades() {
  if (nxtThemeMem.value && Date.now() - nxtThemeMem.at < NXT_THEME_MEM_MS) return nxtThemeMem.value;
  const [qR, uR] = await Promise.allSettled([
    fetchNxtThemeTradesPage('quantTop', 120),
    fetchNxtThemeTradesPage('up', 100),
  ]);
  const list = [];
  const byCode = Object.create(null);
  const sessions = {};
  [qR, uR].forEach((r) => {
    if (r.status !== 'fulfilled') return;
    r.value.forEach((t) => {
      if (byCode[t.code]) return;
      byCode[t.code] = t;
      list.push(t);
      const k = t.session || 'UNKNOWN';
      sessions[k] = (sessions[k] || 0) + 1;
    });
  });
  const session = Object.keys(sessions).sort((a, b) => sessions[b] - sessions[a])[0] || null;
  const value = { list, byCode, session, at: Date.now() };
  nxtThemeMem.at = Date.now();
  nxtThemeMem.value = value;
  return value;
}

/** THEME_MEMBER.themes 의 테마번호 → 구성종목 수(타일 '구성 N종목' 표기용) */
function themeStockCountMap() {
  const out = Object.create(null);
  const list = THEME_MEMBER && Array.isArray(THEME_MEMBER.themes) ? THEME_MEMBER.themes : [];
  list.forEach((t) => {
    if (t && t.no && (t.stockCount || t.stockCount === 0)) out[String(t.no)] = t.stockCount;
  });
  return out;
}

/** NXT 체결 → theme_map 타일 (없으면 null — 부르는 쪽이 직전 마감으로 폴백한다) */
async function buildNxtThemeTiles(limit) {
  const nxt = await fetchNxtThemeTrades();
  if (!nxt || !nxt.list.length) return null;
  if (!THEME_MEMBER || !THEME_MEMBER.byCode) return null;
  const groups = premarketThemes.groupTradesByTheme(nxt.list, THEME_MEMBER.byCode, { minTrades: 2 });
  if (!groups.length) return null;
  const tiles = premarketThemes.tilesFromGroups(groups, {
    limit: limit || 25,
    stockCountByNo: themeStockCountMap(),
  });
  if (!tiles.length) return null;
  return { tiles, session: nxt.session, trades: nxt.list.length, tradesAt: nxt.at };
}

async function handleThemeMap(res, fresh) {
  const generatedAtKst = kstLabel(new Date());
  const wall = kstWall();
  const key = 'theme-map';
  if (!fresh) {
    const hit = themeMapCache.get(key);
    if (hit && Date.now() - hit.at < THEME_MAP_TTL_MS) {
      res.setHeader('X-Cache', 'HIT-memory');
      return sendJson(res, 200, { ...hit.value, cached: true }, THEME_MAP_CACHE_CONTROL);
    }
  }
  const errors = [];
  const pre = premarketThemes.inPremarket(wall.minutes);
  /* 프리마켓에는 KRX 테마 상세 25개가 전부 0.00% — 받을 이유가 없고 응답만 느려진다. 바로 NXT 로 간다. */
  let tiles = [];
  let tradeDate = null;
  let marketStatus = null;
  let selection = null;
  if (!pre) {
    const cand = await buildThemeMapCandidates(errors);
    const picks = cand.candidates;
    const settled = await mapLimit(picks, THEME_MAP_FETCH_LIMIT, (p) => fetchThemeDetail(p.no));
    settled.forEach((r, i) => {
      const pick = picks[i];
      const tag = `${pick.label || pick.no}(${pick.no})`;
      if (!r || r.__error) {
        errors.push(`${tag}: ${(r && r.__error) || '빈 응답'}`);
        return;
      }
      if (!r.name || !r.stocks.length) {
        errors.push(`${tag}: 구성종목 없음`);
        return;
      }
      if (!tradeDate) {
        const withAt = r.stocks.find((s) => s.tradedAt);
        if (withAt) tradeDate = String(withAt.tradedAt).slice(0, 10);
      }
      if (!marketStatus && r.marketStatus) marketStatus = r.marketStatus;
      const tile = summarizeTheme(r, pick.label);
      tile.dynamic = Boolean(pick.dynamic);
      tile.themeRank = pick.rank || null;
      tiles.push(tile);
    });
    const collected = tiles.length;
    /* 🧹 2026-12-04 — 대금 순 상위 30개로 잘라내던 방식을 바꾼다.
     *  ① 대표 28테마는 전부 남긴다(제약·화장품·조선·게임처럼 대금이 작아도 밀려나지 않는다).
     *  ② 동적 테마는 대금 순으로 보되, 이미 세운 타일과 대금 상위 3종목이 2개 이상 겹치면 중복으로 뺀다.
     *  ③ 상한 32개까지 새 축만 채운다. */
    const byValueDesc = (a, b) => (b.valueEok || 0) - (a.valueEok || 0);
    const fixedTiles = tiles.filter((t) => !t.dynamic).sort(byValueDesc);
    const dynTiles = tiles.filter((t) => t.dynamic).sort(byValueDesc);
    const shown = fixedTiles.slice();
    const dupDropped = [];
    const capDropped = [];
    for (const t of dynTiles) {
      if (shown.length >= THEME_MAP_MAX) {
        capDropped.push(t.name || String(t.no));
        continue;
      }
      const dup = shown.find((s) => themeLeaderOverlap(t, s) >= 2);
      if (dup) {
        dupDropped.push({
          name: t.name || null,
          no: t.no,
          sameAs: dup.name || null,
          overlap: themeLeaderOverlap(t, dup),
        });
        continue;
      }
      shown.push(t);
    }
    tiles = shown.sort(byValueDesc);
    selection = {
      basis: 'fixed+naver-rank',
      fixedPicks: cand.fixedCount,
      fixedShown: fixedTiles.length,
      dynamicCandidates: cand.dynamicCount,
      rankTotal: cand.rankTotal,
      collected,
      shown: tiles.length,
      cap: THEME_MAP_MAX,
      dynamicShown: tiles.filter((t) => t.dynamic).length,
      dynamicNames: tiles.filter((t) => t.dynamic).map((t) => t.name).filter(Boolean),
      dedupe: {
        basis: 'leader-top3',
        threshold: 2,
        dropped: dupDropped,
        capped: capDropped,
      },
    };
  }

  /* 🚫 가드: 프리마켓이거나 25개가 전부 0.00% 면 KRX 값을 화면에 내보내지 않는다. */
  const krxFlat = premarketThemes.tilesAreFlat(tiles);
  let source = 'naver-theme';
  let asOf = generatedAtKst;
  const tailNote = `대표 ${THEME_MAP_PICK.length}테마 + 새 축 테마 자동(중복 제외, 최대 ${THEME_MAP_MAX}개) · 타일 크기=구성 합산 거래대금 · 등락률=상위 5종목 평균`;
  let basisLabel = tradeDate && tradeDate === wall.date
    ? `오늘(${tradeDate.slice(5).replace('-', '/')}) 네이버 테마 실측 · ${tailNote}`
    : tradeDate
      ? `직전 거래일(${tradeDate}) 네이버 테마 실측 · ${tailNote}`
      : `네이버 테마 실측 · ${tailNote}`;
  let premarket = false;
  let prevDayLabel = null;

  if (pre || krxFlat) {
    let nxt = null;
    try {
      nxt = await buildNxtThemeTiles(THEME_MAP_MAX);
    } catch (e) {
      errors.push(`nxt: ${String((e && e.message) || e)}`);
    }
    if (nxt && nxt.tiles.length) {
      tiles = nxt.tiles;
      source = 'nxt-premarket';
      premarket = true;
      tradeDate = wall.date;
      marketStatus = marketStatus || 'PREOPEN';
      asOf = `${wall.hhmm} NXT 프리마켓`;
      basisLabel = `NXT 프리마켓 실측(${wall.hhmm} · ${nxt.trades}종목 체결) · 타일 크기=NXT 체결 거래대금 · 등락률=상위 5종목 평균`;
    } else if (krxFlat) {
      /* NXT 체결이 하나도 없을 때만(휴장·개장 직전) 직전 거래일 마감 스냅샷으로 */
      const prev = premarketThemes.prevDayTiles(THEME_PREV, { limit: 25 });
      if (prev.length) {
        tiles = prev;
        source = 'prev-day';
        prevDayLabel = (THEME_PREV && THEME_PREV.shortLabel) || null;
        asOf = prevDayLabel ? `${prevDayLabel} 정규장 마감` : generatedAtKst;
        basisLabel = `직전 거래일(${prevDayLabel || (THEME_PREV && THEME_PREV.asOfDate) || '—'}) 마감 테마 · 타일 크기=합산 거래대금 · 등락률=기준 등락률`;
      } else {
        tiles = [];
        errors.push('theme: NXT 체결·직전 마감 스냅샷이 모두 비어 타일을 만들지 못했습니다.');
      }
    }
  }

  const body = {
    ok: tiles.length > 0,
    mode: 'theme-map',
    marketStatus,
    tradeDate,
    asOf,
    basisLabel,
    source,
    premarket,
    prevDayLabel,
    themeTotal: tiles.length,
    fixedPicks: THEME_MAP_PICK.length,
    selection,
    tiles,
    errors,
    generatedAt: new Date().toISOString(),
    generatedAtKst,
  };
  if (tiles.length) {
    themeMapCache.set(key, { at: Date.now(), value: body });
    if (themeMapCache.size > 40) {
      const oldest = themeMapCache.keys().next();
      if (!oldest.done) themeMapCache.delete(oldest.value);
    }
  }
  res.setHeader('X-Cache', 'MISS');
  return sendJson(res, 200, body, THEME_MAP_CACHE_CONTROL);
}

/** ?mode=theme_members&no=155 — 그 테마 구성종목 전부를 거래대금 주요순으로 */
async function handleThemeMembers(res, q, fresh) {
  const generatedAtKst = kstLabel(new Date());
  const no = parseNum(q.no);
  if (!no) {
    return sendJson(
      res,
      400,
      { ok: false, mode: 'theme-members', reason: 'bad_no', message: 'no=테마번호가 필요합니다.', stocks: [], generatedAtKst },
      'no-store',
    );
  }
  const key = `theme-members:${no}`;
  if (!fresh) {
    const hit = themeMapCache.get(key);
    if (hit && Date.now() - hit.at < THEME_MAP_TTL_MS) {
      res.setHeader('X-Cache', 'HIT-memory');
      return sendJson(res, 200, { ...hit.value, cached: true }, THEME_MAP_CACHE_CONTROL);
    }
  }
  try {
    const detail = await fetchThemeDetail(no);
    /* 🌅 프리마켓에는 KRX 테마 상세가 구성종목 전부 0.00%·대금 null — 타일은 NXT 값인데
     *  팝업만 0.00%면 같은 화면에서 두 값이 어긋난다. 체결이 있으면 NXT 값으로 채운다(2026-12-02). */
    let nxtMerged = false;
    let stocks = detail.stocks.map((s) => ({ ...s }));
    const flatDetail = stocks.length > 0 && stocks.every((s) => s.changePct == null || Math.abs(s.changePct) < 0.005);
    if (flatDetail) {
      const nxt = await fetchNxtThemeTrades().catch(() => null);
      if (nxt && nxt.list.length) {
        stocks = stocks.map((s) => {
          const t = nxt.byCode[s.code];
          if (!t) return { ...s, changePct: null, valueEok: null };
          return {
            ...s,
            price: typeof t.price === 'number' ? t.price : s.price,
            changePct: t.changePct,
            valueEok: t.value ? Math.round(t.value / 1e8) : null,
          };
        });
        nxtMerged = true;
      }
    }
    const sorted = stocks
      .slice()
      .sort((a, b) => (b.valueEok ?? -1) - (a.valueEok ?? -1) || (b.changePct ?? -999) - (a.changePct ?? -999));
    const pcts = stocks.map((s) => s.changePct).filter((v) => typeof v === 'number').sort((a, b) => b - a);
    const top5 = pcts.slice(0, 5);
    const top5Avg = top5.length ? Number((top5.reduce((a, b) => a + b, 0) / top5.length).toFixed(2)) : null;
    const rise = stocks.filter((s) => typeof s.changePct === 'number' && s.changePct > 0).length;
    const fall = stocks.filter((s) => typeof s.changePct === 'number' && s.changePct < 0).length;
    const body = {
      ok: true,
      mode: 'theme-members',
      theme: {
        no: detail.no,
        name: detail.name,
        changeRate: nxtMerged ? null : detail.changeRate,
        /* 2026-12-02 — 시트 머리의 '평균'도 상위 5종목 평균으로 통일(타일과 같은 값) */
        top5Avg,
        avgLabel: top5Avg == null ? null : (nxtMerged ? '상위 5종목 평균(NXT)' : '상위 5종목 평균'),
        riseCount: nxtMerged ? rise : detail.riseCount,
        fallCount: nxtMerged ? fall : detail.fallCount,
        stockCount: detail.stockCount,
        description: detail.description,
      },
      stocks: sorted.map((s) => ({
        code: s.code,
        name: s.name,
        market: s.market,
        price: s.price,
        changePct: s.changePct,
        valueEok: s.valueEok == null ? null : Math.round(s.valueEok),
      })),
      basisLabel: nxtMerged
        ? 'NXT 프리마켓 실측 · 거래대금 내림차순 · 등락률=상위 5종목 평균 (체결 없는 종목은 —)'
        : '네이버 테마 구성종목 실측 · 거래대금 내림차순 · 등락률=상위 5종목 평균',
      premarket: nxtMerged,
      marketStatus: nxtMerged ? 'PREOPEN' : detail.marketStatus,
      generatedAt: new Date().toISOString(),
      generatedAtKst,
    };
    themeMapCache.set(key, { at: Date.now(), value: body });
    if (themeMapCache.size > 120) {
      const oldest = themeMapCache.keys().next();
      if (!oldest.done) themeMapCache.delete(oldest.value);
    }
    res.setHeader('X-Cache', 'MISS');
    return sendJson(res, 200, body, THEME_MAP_CACHE_CONTROL);
  } catch (e) {
    return sendJson(
      res,
      200,
      {
        ok: false,
        mode: 'theme-members',
        no,
        stocks: [],
        message: '테마 구성종목을 받지 못했습니다.',
        error: String((e && e.message) || e),
        generatedAtKst,
      },
      'no-store',
    );
  }
}

/** 테마 이름 정규화 — 괄호·공백·기호를 지워 비교한다 */
function themeNameKey(name) {
  return String(name || '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, '')
    .replace(/[·・,\-_/]/g, '')
    .toLowerCase();
}

/** ?mode=theme_search&q=반도체 — 테마 이름으로 테마번호 찾기 */
function handleThemeSearch(res, q) {
  const generatedAtKst = kstLabel(new Date());
  const raw = String(q.q || '').replace(/^\s+|\s+$/g, '');
  if (!raw) {
    return sendJson(
      res,
      400,
      { ok: false, mode: 'theme-search', reason: 'bad_query', message: 'q=테마 이름이 필요합니다.', themes: [], generatedAtKst },
      'no-store',
    );
  }
  const list = (THEME_MEMBER && Array.isArray(THEME_MEMBER.themes) ? THEME_MEMBER.themes : []).filter(
    (t) => t && t.no && t.name,
  );
  const key = themeNameKey(raw);
  const scored = [];
  list.forEach((t) => {
    const k = themeNameKey(t.name);
    if (!k) return;
    let score = 0;
    if (k === key) score = 100;
    else if (k.indexOf(key) === 0) score = 80;
    else if (k.indexOf(key) > -1) score = 60;
    else if (key.length >= 3 && key.indexOf(k) > -1) score = 40;
    if (!score) return;
    scored.push({
      no: t.no,
      name: t.name,
      stockCount: t.stockCount || null,
      score,
    });
  });
  scored.sort((a, b) => b.score - a.score || (b.stockCount || 0) - (a.stockCount || 0));
  const themes = scored.slice(0, 8);
  return sendJson(
    res,
    200,
    {
      ok: themes.length > 0,
      mode: 'theme-search',
      query: raw,
      themes,
      membershipAsOf: (THEME_MEMBER && THEME_MEMBER.updatedAt) || null,
      message: themes.length ? null : '그 이름과 맞는 테마를 찾지 못했습니다.',
      generatedAtKst,
    },
    'public, s-maxage=600, stale-while-revalidate=1800',
  );
}

/* ==========================================================================
 * 📰 [특징주] 기사 이력 + 🌊 260일 과거 파동 (?mode=history_catalyst&code=005930)
 * --------------------------------------------------------------------------
 *  · 일별 시세·거래대금: 다음 금융 일별 API(정규장 기준 accTradePrice) 실측.
 *      - 실패하면 네이버 일봉(fchart)으로 대체하고 거래대금은 '종가×거래량' 근사로 표시한다(근사임을 밝힌다).
 *  · [특징주] 기사: 구글뉴스 RSS 검색(제목·날짜·언론사·링크). 제목이 '특징주'로 시작하고
 *      첫 구절(주어)에 이 종목 이름이 있는 기사만 남긴다 — 다른 종목 기사를 이 종목 것으로 붙이지 않는다.
 *  · 기사 날짜는 KST 기준 날짜로 바꾼 뒤 그날(없으면 가장 가까운 거래일 ±5일) 일봉과 짝지어
 *      그날 등락률·거래대금·그날 종가 대비 현재 위치를 계산한다.
 *  · 과거 파동: 260일 안에서 '거래대금이 가장 크게 터진 상승 구간'을 계산해 최대 2개.
 *  · 없는 기사·없는 파동을 만들지 않는다. 못 받은 값은 null 로 두고 note 에 밝힌다.
 * ========================================================================== */
const HC_CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=900';
const HC_TTL_MS = 300000;
const hcCache = new Map();

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** KST 기준 YYYYMMDD (offsetDays 만큼 이동) */
function kstYmd(offsetDays) {
  const now = new Date(Date.now() + 9 * 3600 * 1000 + (offsetDays || 0) * 86400000);
  return `${now.getUTCFullYear()}${pad2(now.getUTCMonth() + 1)}${pad2(now.getUTCDate())}`;
}

function ymdDash(ymd) {
  const s = String(ymd || '');
  return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : s;
}

/** 다음 금융 일별 시세 — { date, o,h,l,c, value, vol } (최근 260거래일) */
async function fetchDaumDays(code, want) {
  const n = want || 260;
  const pages = [1, 2, 3];
  const results = await mapLimit(pages, 3, async (page) => {
    const url = `https://finance.daum.net/api/quote/A${code}/days?perPage=100&page=${page}`;
    return fetchJson(url, {
      headers: {
        'User-Agent': NAVER_HEADERS['User-Agent'],
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'ko-KR,ko;q=0.9',
        Referer: `https://finance.daum.net/quotes/A${code}`,
      },
      timeout: 8000,
    });
  });
  const rows = [];
  results.forEach((r) => {
    if (!r || r.__error) return;
    ((r && r.data) || []).forEach((x) => {
      const date = String(x && x.date ? x.date : '').slice(0, 10).replace(/-/g, '');
      const c = parseNum(x && x.tradePrice);
      if (!/^\d{8}$/.test(date) || c == null) return;
      rows.push({
        date,
        o: parseNum(x.openingPrice),
        h: parseNum(x.highPrice),
        l: parseNum(x.lowPrice),
        c,
        value: parseNum(x.accTradePrice), // 정규장 거래대금(원)
        vol: parseNum(x.accTradeVolume),
      });
    });
  });
  const seen = new Set();
  const uniq = [];
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  rows.forEach((r) => {
    if (seen.has(r.date)) return;
    seen.add(r.date);
    uniq.push(r);
  });
  const sliced = uniq.slice(-n);
  return {
    rows: sliced,
    source: 'daum-finance-day',
    valueBasis: '정규장 거래대금',
  };
}

/** 네이버 일별 시세 — 공식 종가·등락률·거래량 (최근 300거래일에서 want개) */
async function fetchNaverDays(code, want) {
  const n = want || 260;
  const settled = await mapLimit([1, 2, 3, 4, 5], 5, (page) =>
    fetchJson(`https://m.stock.naver.com/api/stock/${code}/price?pageSize=60&page=${page}`, {
      headers: NAVER_HEADERS,
      timeout: 7000,
    }),
  );
  const rows = [];
  const seen = new Set();
  settled.forEach((r) => {
    if (!Array.isArray(r)) return;
    r.forEach((x) => {
      const date = String((x && x.localTradedAt) || '').slice(0, 10).replace(/-/g, '');
      const c = parseNum(x && x.closePrice);
      if (!/^\d{8}$/.test(date) || c == null || seen.has(date)) return;
      seen.add(date);
      rows.push({
        date,
        o: parseNum(x.openPrice),
        h: parseNum(x.highPrice),
        l: parseNum(x.lowPrice),
        c,
        changePct: parseNum(x.fluctuationsRatio), // 네이버 공식 일별 등락률
        vol: parseNum(x.accumulatedTradingVolume),
        value: null, // 거래대금은 다음 금융 일별에서 날짜로 붙인다
      });
    });
  });
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { rows: rows.slice(-n), source: 'naver-mobile-day' };
}

function decodeXmlEntities(s) {
  return String(s == null ? '' : s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function rssTag(body, name) {
  const m = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i').exec(body);
  return m ? decodeXmlEntities(m[1]) : null;
}

/** 구글뉴스 RSS 검색 — { items:[{title, press, link, date, time}] } */
async function fetchGoogleNews(query) {
  const url =
    'https://news.google.com/rss/search?q=' +
    encodeURIComponent(query) +
    '&hl=ko&gl=KR&ceid=KR:ko';
  const buf = await fetchBuffer(url, {
    headers: {
      'User-Agent': NAVER_HEADERS['User-Agent'],
      Accept: 'application/rss+xml, application/xml, text/xml, */*',
      'Accept-Language': 'ko-KR,ko;q=0.9',
    },
    timeout: 9000,
  });
  const xml = buf.toString('utf8');
  const items = [];
  const re = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const body = m[1];
    const rawTitle = rssTag(body, 'title');
    if (!rawTitle) continue;
    const link = rssTag(body, 'link');
    const pub = rssTag(body, 'pubDate');
    const src = rssTag(body, 'source');
    const t = pub ? Date.parse(pub) : NaN;
    let date = null;
    let time = null;
    if (isFinite(t)) {
      const k = new Date(t + 9 * 3600 * 1000);
      date = `${k.getUTCFullYear()}${pad2(k.getUTCMonth() + 1)}${pad2(k.getUTCDate())}`;
      time = `${pad2(k.getUTCHours())}:${pad2(k.getUTCMinutes())}`;
    }
    /* 제목 끝 ' - 언론사' 를 떼고 언론사는 따로 둔다 */
    let title = rawTitle;
    let press = src || null;
    const cut = rawTitle.lastIndexOf(' - ');
    if (cut > 8) {
      if (!press) press = rawTitle.slice(cut + 3).trim();
      title = rawTitle.slice(0, cut).trim();
    }
    items.push({ title, press, link, date, time, raw: rawTitle });
  }
  return { items, source: 'google-news-rss', query };
}

/** '[특징주]' 기사인지 + 주어가 이 종목인지 — 다른 종목 기사는 버린다 */
function catalystIsAbout(title, name) {
  const t = String(title || '');
  if (t.indexOf('특징주') < 0) return false;
  const m = /^[\s[<(]*(?:\d{1,2}\s*일\s*)?특징주[\s\])>]*[:,\-·]?\s*/i.exec(t);
  const rest = m ? t.slice(m[0].length) : t.replace(/[\s\S]*?특징주[\s\])>]*[:,\-·]?\s*/i, '');
  const head = rest.split(/[,·∙…]|\.\.\./)[0] || '';
  const nm = String(name || '').trim();
  if (!nm || nm.length < 2) return false;
  return head.indexOf(nm) > -1;
}

/** 260일 안에서 '거래대금이 크게 터진 상승 파동' 최대 2개를 실측 계산 */
function findWaves(rows, maxWaves) {
  const limit = maxWaves || 2;
  if (!rows || rows.length < 40) return { waves: [], criteria: null };
  const n = rows.length;
  const cands = [];
  for (let i = 5; i < n - 2; i += 1) {
    const c = rows[i].c;
    if (!(c >= rows[i - 1].c && c >= rows[i - 2].c && c >= rows[i + 1].c && c >= rows[i + 2].c)) continue;
    let lo = Infinity;
    let loI = i;
    for (let j = Math.max(0, i - 20); j <= i; j += 1) {
      if (rows[j].c < lo) {
        lo = rows[j].c;
        loI = j;
      }
    }
    if (!(lo > 0)) continue;
    const gain = (c / lo - 1) * 100;
    if (gain < 8) continue;
    let vmax = 0;
    let vI = loI;
    for (let j = loI; j <= i; j += 1) {
      if ((rows[j].value || 0) > vmax) {
        vmax = rows[j].value || 0;
        vI = j;
      }
    }
    cands.push({ loI, peakI: i, gain, vmax, vI });
  }
  cands.sort((a, b) => b.vmax - a.vmax || b.gain - a.gain);
  const picked = [];
  cands.forEach((c) => {
    if (picked.length >= limit) return;
    const clash = picked.some((p) => !(c.peakI < p.loI - 5 || c.loI > p.peakI + 5));
    if (clash) return;
    picked.push(c);
  });
  picked.sort((a, b) => b.peakI - a.peakI);
  const now = rows[n - 1];
  const waves = picked.map((p) => {
    const start = rows[p.loI];
    const peak = rows[p.peakI];
    const vDay = rows[p.vI];
    return {
      startDate: ymdDash(start.date),
      peakDate: ymdDash(peak.date),
      peakYmd: peak.date,
      startYmd: start.date,
      lowClose: Math.round(start.c),
      peakClose: Math.round(peak.c),
      gainPct: Number(p.gain.toFixed(2)),
      tradingDays: p.peakI - p.loI,
      days: Math.round((p.peakI - p.loI + 1)),
      peakValueEok: Math.round((p.vmax || 0) / 1e8),
      peakValueDate: ymdDash(vDay.date),
      nowVsPeakPct: Number((((now.c / peak.c) - 1) * 100).toFixed(2)),
    };
  });
  const strong = cands.filter((c) => c.gain >= 12).length;
  return {
    waves,
    criteria: `최근 ${rows.length}거래일 일봉 실측 · 20일 저점→고점 상승 ${strong ? '12%' : '8%'} 이상 구간 중 그 안에서 하루 거래대금이 가장 컸던 순`,
  };
}

/** [특징주] 이력 + 파동 응답 만들기 */
async function handleHistoryCatalyst(res, q, fresh) {
  const generatedAtKst = kstLabel(new Date());
  const code = String(q.code || '').trim();
  if (!CODE_RE.test(code)) {
    return sendJson(
      res,
      400,
      {
        ok: false,
        mode: 'history-catalyst',
        reason: 'bad_code',
        message: 'code=6자리 종목코드가 필요합니다.',
        items: [],
        waves: [],
        generatedAtKst,
      },
      'no-store',
    );
  }
  const key = `hc:${code}`;
  if (!fresh) {
    const hit = hcCache.get(key);
    if (hit && Date.now() - hit.at < HC_TTL_MS) {
      res.setHeader('X-Cache', 'HIT-memory');
      return sendJson(res, 200, { ...hit.value, cached: true }, HC_CACHE_CONTROL);
    }
  }

  const errors = [];
  const notes = [];

  /* 1) 종목 이름 — 클라이언트가 안 주면 시세에서 읽는다 */
  let name = String(q.name || '').trim() || null;
  if (!name) {
    try {
      const rows = await fetchStocks([code]);
      if (rows && rows[0] && rows[0].name) name = rows[0].name;
    } catch (e) {
      errors.push('종목명: ' + String((e && e.message) || e));
    }
  }

  /* 2) 일별 시세 + 거래대금
   *  · 종가·등락률은 네이버 일봉(체커의 52주 위치 카드와 같은 소스)을 쓴다.
   *  · 거래대금은 다음 금융 일별 API 의 정규장 accTradePrice 를 날짜로 짝지어 붙인다.
   *  · 한쪽이 막히면 남은 쪽으로만 채우고, 근사치면 근사치라고 적는다. */
  const settledSeries = await Promise.allSettled([fetchNaverDays(code, 260), fetchDaumDays(code, 260)]);
  const nvR = settledSeries[0];
  const dmR = settledSeries[1];
  let rows = [];
  let priceBasis = null;
  let valueBasis = null;
  const sourceParts = [];
  if (nvR.status === 'fulfilled' && nvR.value.rows.length) {
    rows = nvR.value.rows;
    priceBasis = '네이버 일별 종가·공식 등락률';
    sourceParts.push('naver-mobile-day');
  } else if (nvR.status === 'rejected') {
    errors.push('네이버 일봉: ' + String((nvR.reason && nvR.reason.message) || nvR.reason));
  }
  if (dmR.status === 'fulfilled' && dmR.value.rows.length) {
    const vmap = new Map(dmR.value.rows.map((r) => [r.date, r.value]));
    if (rows.length) {
      rows.forEach((r) => {
        if (r.value == null) {
          const v = vmap.get(r.date);
          if (v != null) r.value = v;
        }
      });
      valueBasis = '정규장 거래대금(다음 금융)';
    } else {
      rows = dmR.value.rows;
      priceBasis = '다음 금융 일별 종가';
      valueBasis = '정규장 거래대금(다음 금융)';
    }
    sourceParts.push('daum-finance-day');
  } else if (dmR.status === 'rejected') {
    errors.push('다음 일별: ' + String((dmR.reason && dmR.reason.message) || dmR.reason));
  }
  if (rows.length && valueBasis == null) {
    rows.forEach((r) => {
      if (r.value == null && r.c != null && r.vol != null) r.value = r.c * r.vol;
    });
    valueBasis = '종가×거래량 근사';
    notes.push('정규장 일별 거래대금을 받지 못해 종가×거래량으로 근사했습니다(정확한 거래대금 아님).');
  }
  const series = { rows, source: sourceParts.join('+') || null, priceBasis, valueBasis };
  const byDate = new Map();
  rows.forEach((r, i) => byDate.set(r.date, i));
  rows.forEach((r, i) => {
    if (r.changePct == null) {
      r.changePct = i > 0 && rows[i - 1].c > 0 ? Number((((r.c / rows[i - 1].c) - 1) * 100).toFixed(2)) : null;
    }
  });

  /* 3) [특징주] 기사 — 최근 + 1년 창 두 번 검색해서 합친다 */
  let articles = [];
  let newsSource = null;
  let newsQueries = [];
  if (name && name.length >= 2) {
    const today = kstYmd(0);
    const yearAgo = kstYmd(-365);
    const recentCut = kstYmd(-30);
    const queries = [`"특징주" ${name}`, `"특징주" ${name} after:${ymdDash(yearAgo)} before:${ymdDash(recentCut)}`];
    newsQueries = queries;
    const seen = new Set();
    const absorb = (items) => {
      let added = 0;
      (items || []).forEach((it) => {
        if (!it.date || !it.title) return;
        if (!catalystIsAbout(it.title, name)) return;
        const k = it.date + '|' + it.title.replace(/\s+/g, '');
        if (seen.has(k)) return;
        seen.add(k);
        articles.push(it);
        added += 1;
      });
      return added;
    };
    const settled = await mapLimit(queries, 2, (query) => fetchGoogleNews(query));
    settled.forEach((r) => {
      if (!r || r.__error) {
        errors.push('구글뉴스: ' + ((r && r.__error) || '빈 응답'));
        return;
      }
      newsSource = r.source;
      absorb(r.items);
    });
    /* 구글 응답은 요청마다 조각이 달라 0건이 나올 수 있다 — 같은 검색어로 한 번 더 확인한다 */
    if (newsSource && !articles.length) {
      try {
        const retry = await fetchGoogleNews(`특징주 ${name}`);
        newsQueries = newsQueries.concat(['특징주 ' + name]);
        absorb(retry.items);
      } catch (e) {
        errors.push('구글뉴스 재시도: ' + String((e && e.message) || e));
      }
    }
    /* 구글뉴스가 막힌 환경(데이터센터 IP 차단 등) — 네이버 종목뉴스 최근 20건에서 [특징주]만 골라 대신 쓴다 */
    if (!newsSource) {
      try {
        const out = await fetchStockNews(code, 20);
        let added = 0;
        (out.news || []).forEach((it) => {
          const ymd = String((it && it.datetime) || '').slice(0, 8);
          if (!/^\d{8}$/.test(ymd)) return;
          if (!catalystIsAbout(it.title, name)) return;
          articles.push({
            title: it.title,
            press: it.press || null,
            link: it.url || null,
            date: ymd,
            time: it.time || null,
          });
          added += 1;
        });
        if (added) {
          newsSource = 'naver-stock-news';
          notes.push('구글뉴스 검색이 막혀 네이버 종목뉴스 최근 20건에서 [특징주] 기사만 골랐습니다 — 과거 이력은 일부만 보입니다.');
        }
      } catch (e) {
        errors.push('네이버 종목뉴스: ' + String((e && e.message) || e));
      }
    }
    articles.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    /* 같은 날 여러 매체가 쏟아지므로 하루 2건까지만 — 최근 3건 + 과거 5건으로 시간 폭을 넓힌다 */
    const recentCutYmd = kstYmd(-30);
    const perDay = new Map();
    const recentPick = [];
    const olderPick = [];
    articles.forEach((a) => {
      const c = perDay.get(a.date) || 0;
      if (c >= 2) return;
      perDay.set(a.date, c + 1);
      if (a.date >= recentCutYmd) {
        if (recentPick.length < 3) recentPick.push(a);
      } else if (olderPick.length < 5) {
        olderPick.push(a);
      }
    });
    articles = recentPick.concat(olderPick).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  } else {
    notes.push('종목 이름을 확인하지 못해 [특징주] 기사 검색을 건너뛰었습니다.');
  }

  /* 4) 기사 ↔ 거래일 매칭 (같은 날 → 없으면 앞뒤 5일 안 가장 가까운 거래일) */
  function matchIndex(ymd) {
    if (!/^\d{8}$/.test(ymd || '')) return null;
    if (byDate.has(ymd)) return { i: byDate.get(ymd), match: 'same' };
    const target = Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8));
    let best = null;
    for (let i = 0; i < rows.length; i += 1) {
      const d = Math.abs(
        Date.UTC(+rows[i].date.slice(0, 4), +rows[i].date.slice(4, 6) - 1, +rows[i].date.slice(6, 8)) - target,
      );
      if (best == null || d < best.d) best = { i, d };
    }
    if (!best || best.d > 5 * 86400000) return null;
    return { i: best.i, match: rows[best.i].date < ymd ? 'prev' : 'next' };
  }

  const nowPrice = parseNum(q.price);
  const lastClose = rows.length ? rows[rows.length - 1].c : null;
  const curPrice = nowPrice != null ? nowPrice : lastClose;

  const items = [];
  articles.forEach((a) => {
    if (items.length >= 8) return;
    const mt = matchIndex(a.date);
    const row = mt ? rows[mt.i] : null;
    const item = {
      date: ymdDash(a.date),
      time: a.time || null,
      title: a.title,
      press: a.press || null,
      url: a.link || null,
      tradeDate: row ? ymdDash(row.date) : null,
      match: mt ? mt.match : null,
      matchedNote:
        mt && mt.match === 'same'
          ? '기사일 그날'
          : mt && mt.match === 'prev'
            ? '기사일이 휴장 — 직전 거래일'
            : mt
              ? '기사일이 휴장 — 직후 거래일'
              : '거래일 매칭 실패',
      changePct: row ? row.changePct : null,
      valueEok: row && row.value != null ? Math.round(row.value / 1e8) : null,
      close: row ? Math.round(row.c) : null,
      nowVsClosePct:
        row && curPrice != null ? Number((((curPrice / row.c) - 1) * 100).toFixed(2)) : null,
    };
    /* 재료가 나온 뒤 5·10거래일 — '몇 주 동안 강했나'를 실측으로 */
    if (mt) {
      const i5 = mt.i + 5;
      const i10 = mt.i + 10;
      item.fwd5Pct =
        i5 < rows.length && rows[mt.i].c > 0
          ? Number((((rows[i5].c / rows[mt.i].c) - 1) * 100).toFixed(2))
          : null;
      item.fwd10Pct =
        i10 < rows.length && rows[mt.i].c > 0
          ? Number((((rows[i10].c / rows[mt.i].c) - 1) * 100).toFixed(2))
          : null;
    }
    items.push(item);
  });

  /* 5) 과거 파동 */
  const waveOut = findWaves(rows, 2);

  const body = {
    ok: true,
    mode: 'history-catalyst',
    code,
    name,
    series: {
      count: rows.length,
      from: rows.length ? ymdDash(rows[0].date) : null,
      to: rows.length ? ymdDash(rows[rows.length - 1].date) : null,
      source: series.source,
      priceBasis: series.priceBasis,
      valueBasis: series.valueBasis,
    },
    now: {
      price: curPrice == null ? null : Math.round(curPrice),
      lastClose: lastClose == null ? null : Math.round(lastClose),
      priceFrom: nowPrice != null ? 'client-live' : 'last-candle',
      valueEok:
        rows.length && rows[rows.length - 1].value != null
          ? Math.round(rows[rows.length - 1].value / 1e8)
          : null,
      date: rows.length ? ymdDash(rows[rows.length - 1].date) : null,
    },
    catalyst: {
      source: newsSource,
      queries: newsQueries,
      found: articles.length,
      items,
    },
    waves: waveOut.waves,
    waveCriteria: waveOut.criteria,
    notes,
    errors,
    message: items.length
      ? null
      : name
        ? `'${name}' 이름으로 [특징주] 기사를 찾지 못했습니다(구글뉴스 검색 기준).`
        : '종목명을 확인하지 못해 기사 이력을 만들지 않았습니다.',
    generatedAt: new Date().toISOString(),
    generatedAtKst,
  };

  var hcHasItems = !!(body.catalyst && body.catalyst.items && body.catalyst.items.length);
  if (body.ok && hcHasItems) {
    hcCache.set(key, { at: Date.now(), value: body });
    if (hcCache.size > 120) {
      const oldest = hcCache.keys().next();
      if (!oldest.done) hcCache.delete(oldest.value);
    }
  }
  res.setHeader('X-Cache', 'MISS');
  /* 기사 0건은 일시적일 수 있어 오래 캐시하지 않는다(다음 조회에서 다시 확인) */
  return sendJson(res, 200, body, hcHasItems ? HC_CACHE_CONTROL : 'public, s-maxage=20, stale-while-revalidate=60');
}

/* ------------------------------ handler ------------------------------ */
/* ============================================================================
 * 🕘 시간별 지수 흐름 (INDEX_HOURLY_FLOW · INDEX_FLOW_SUPPLY) — 실시간 재계산
 * ----------------------------------------------------------------------------
 *  왜: 실측 슬롯을 정적 HTML 에 박아 두던 방식은 정적 자동동기화를 끄면 09:00 에서
 *      멈춘다(2026-11-26 10·11·12·13시 슬롯이 null 로 비어 있었다).
 *
 *  무엇을 쓰나 — 전부 실제 응답만, 추정·보간 없음
 *   · 지수 값  : 네이버 지수 분봉
 *                (api.stock.naver.com/chart/domestic/index/{KOSPI|KOSDAQ}/minute)
 *                슬롯 'HH:00' 의 값 = 그 시각 직후 1분봉(HH:01)의 종가.
 *                기존 정적 09:00 값(4,754.81)이 바로 이 규칙의 값이다(같은 값이 나온다).
 *   · 현재/전일비: 같은 분봉 값 vs polling 이 주는 전일 종가(현재가 - 전일비).
 *   · 슬롯 수급  : flow_timeline_today.json 의 **그 시각 실측 스냅샷**(브리핑 발송 시점).
 *                실측이 없는 시각은 null — 0 이 아니라 '미집계'다.
 *   · 현재 수급  : 네이버 증권 투자자별 trend API(코스피·코스닥·FUT, 누적).
 *   · 거래대금  : 슬롯 시점 누적 대금의 공개 이력이 없다. 타임라인 index_hourly_flow 에
 *                저장된 실측만 승계하고 새로 만들지 않는다. 현재 누적은 polling aa(백만원).
 *
 *  · 1분에 한 번만 만든다(메모리 캐시) — 15초 폴링이 매번 네이버를 다시 부르지 않게.
 *  · 함수 파일을 늘리지 않는다: 기본 응답에 indexHourlyFlow/indexFlowSupply 를 실어 보내고,
 *    정적 페이지용 경량 경로만 ?mode=index_flow 로 둔다(12개 한도 유지).
 * ========================================================================== */
const IDX_FLOW_SLOTS = ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '15:30'];
const IDX_FLOW_TTL_MS = 60000;        // 같은 분 안의 반복 호출은 한 번의 계산을 나눠 쓴다
const IDX_TIMELINE_TTL_MS = 180000;   // 타임라인 JSON 은 15초마다 안 바뀐다(3분 캐시)
const idxFlowMem = new Map();

const pad2n = (n) => (n < 10 ? '0' : '') + n;
const r2 = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

/** KST 벽시계 — 서버 시간대와 무관하게 같은 값을 만든다. */
function kstWall(date) {
  const d = new Date((date ? new Date(date).getTime() : Date.now()) + 9 * 3600 * 1000);
  const y = d.getUTCFullYear();
  const mo = d.getUTCMonth() + 1;
  const da = d.getUTCDate();
  const hh = d.getUTCHours();
  const mi = d.getUTCMinutes();
  return {
    y,
    mo,
    da,
    hh,
    mi,
    date: `${y}-${pad2n(mo)}-${pad2n(da)}`,
    compact: `${y}${pad2n(mo)}${pad2n(da)}`,
    hhmm: `${pad2n(hh)}:${pad2n(mi)}`,
    minutes: hh * 60 + mi,
    weekday: d.getUTCDay(),
  };
}

function idxCacheGet(key, ttl) {
  const hit = idxFlowMem.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  return null;
}
function idxCacheSet(key, value) {
  if (idxFlowMem.size > 32) idxFlowMem.clear();
  idxFlowMem.set(key, { at: Date.now(), value });
  return value;
}

/** 네이버 지수 분봉 원본 */
async function fetchIndexMinutes(symbol) {
  const url = 'https://api.stock.naver.com/chart/domestic/index/' + encodeURIComponent(symbol) + '/minute';
  const j = await fetchJson(url, { headers: NAVER_HEADERS, timeout: 5000 });
  if (!Array.isArray(j)) throw new Error(`naver minute(${symbol}): 배열이 아닌 응답`);
  return j;
}

/** 분봉 → [{min, price, at}] — 오늘(KST) 것만, 시각 오름차순 */
function minuteSeries(bars, compactDate) {
  const out = [];
  for (const b of bars) {
    const dt = String((b && b.localDateTime) || '');
    if (dt.length < 12 || dt.slice(0, 8) !== compactDate) continue;
    const price = Number(b.currentPrice);
    if (!Number.isFinite(price)) continue;
    const hh = Number(dt.slice(8, 10));
    const mi = Number(dt.slice(10, 12));
    out.push({ min: hh * 60 + mi, price, at: `${pad2n(hh)}:${pad2n(mi)}` });
  }
  out.sort((a, b) => a.min - b.min);
  return out;
}

/** 정확히 그 분의 봉 (없으면 null) */
function seriesAt(series, minute) {
  for (const r of series) {
    if (r.min === minute) return r;
    if (r.min > minute) return null;
  }
  return null;
}

/** 그 분 이후 첫 봉 (없으면 null) */
function seriesAfter(series, minute) {
  for (const r of series) {
    if (r.min > minute) return r;
  }
  return null;
}

/** 네이버 증권 투자자별 누적 수급(외인·기관·개인) — 현물 억원 / 선물도 금액(억원) */
async function fetchIndexTrend(market) {
  const d = await fetchJson('https://m.stock.naver.com/api/index/' + market + '/trend', {
    headers: NAVER_HEADERS,
    timeout: 5000,
  });
  const n = (v) => {
    const t = String(v === null || v === undefined ? '' : v).replace(/[^0-9+-]/g, '');
    if (!t || t === '+' || t === '-') return null;
    const x = Number(t);
    return Number.isFinite(x) ? x : null;
  };
  return {
    foreign: n(d && d.foreignValue),
    organ: n(d && d.institutionalValue),
    personal: n(d && d.personalValue),
    bizdate: (d && d.bizdate) || null,
  };
}

/** 같은 배포의 타임라인 JSON — 슬롯별 실측 수급 스냅샷을 읽는다(실패는 3분간 기억). */
async function fetchFlowTimeline(req) {
  const h = (req && req.headers) || {};
  const rawHost = h.host || h['x-forwarded-host'] || '';
  const fwd = h['x-forwarded-host'] || '';
  const host = String(rawHost).split(',')[0].trim();
  const altHost = String(fwd).split(',')[0].trim();
  if (!host) return { ok: false, error: 'no-host-header', host: '' };
  const key = 'timeline:' + host;
  const hit = idxCacheGet(key, IDX_TIMELINE_TTL_MS);
  if (hit) return hit;
  /* 요청 호스트가 안 되면 x-forwarded-host 로 한 번 더(내부 호스트가 섞이는 배포가 있다) */
  /* 2026-11-30: 프리뷰 배포 호스트(…-hash-team.vercel.app)는 보호되어 401 이 온다.
     그때는 프로덕션 도메인으로 한 번 더 시도해 슬롯별 수급이 '미집계'로 비지 않게 한다. */
  const prodHost = String(process.env.VERCEL_PROJECT_PRODUCTION_URL || '')
    .replace(/^https?:\/\//, '').split('/')[0].trim();
  const hosts = Array.from(new Set([host, altHost, prodHost].filter(Boolean)));
  let lastErr = null;
  for (const hv of hosts) {
    try {
      const scheme = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(hv) ? 'http' : 'https';
      const j = await fetchJson(scheme + '://' + hv + '/data/flow_timeline_today.json', {
        headers: { Accept: 'application/json' },
        timeout: 2500,
      });
      return idxCacheSet(key, { ok: true, doc: j && typeof j === 'object' ? j : null, host: hv });
    } catch (e) {
      lastErr = `${hv}: ${String((e && e.message) || e)}`;
    }
  }
  return idxCacheSet(key, { ok: false, error: lastErr || 'unknown', host });
}

const SUPPLY_SLOT_KEYS = ['kv', 'qv', 'f', 'o', 'qf', 'qo', 'ff', 'fo'];

function numField(o, key) {
  const v = o ? o[key] : null;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** 타임라인에서 'HH:00' 슬롯의 실측 수급·거래대금을 꺼낸다. 없으면 null. */
function timelineSlotSupply(tl, t, todayIso) {
  if (!tl) return null;
  const out = {};
  let at = null;
  const slots = Array.isArray(tl.slots) ? tl.slots : [];
  const row = slots.find((s) => s && s.t === t && s.state === 'done');
  if (row && row.supply && typeof row.supply === 'object') {
    const sp = row.supply;
    out.f = numField(sp.kospi, 'foreign');
    out.o = numField(sp.kospi, 'organ');
    out.qf = numField(sp.kosdaq, 'foreign');
    out.qo = numField(sp.kosdaq, 'organ');
    out.ff = numField(sp.fut, 'foreign');
    out.fo = numField(sp.fut, 'organ');
    at = row.measured || sp.at || null;
  }
  /* 인트라데이 스크립트가 타임라인에 함께 저장하는 index_hourly_flow(백업) —
     같은 날짜일 때만 쓴다(어제 값을 오늘 슬롯으로 물려받지 않는다). */
  const fx = tl.index_hourly_flow;
  if (fx && fx.date === todayIso && Array.isArray(fx.slots)) {
    const frow = fx.slots.find((s) => s && s.t === t);
    if (frow) {
      SUPPLY_SLOT_KEYS.forEach((k) => {
        if (out[k] === null || out[k] === undefined) out[k] = numField(frow, k);
      });
      if (!at && frow.m) at = frow.m;
      /* ⏱️ 시간별 흐름 통합 박스(2026-11-27) — 슬롯에 함께 저장된 1줄 코멘트·수급 3종 */
      if (typeof frow.comment === 'string' && frow.comment) out.comment = frow.comment;
      if (frow.supply && typeof frow.supply === 'object') {
        out.supply = {
          foreign: numField(frow.supply, 'foreign'),
          organ: numField(frow.supply, 'organ'),
          futures: numField(frow.supply, 'futures'),
        };
      }
    }
  }
  const any = SUPPLY_SLOT_KEYS.some((k) => typeof out[k] === 'number');
  if (!any && !out.comment) return null;
  out.at = at;
  return out;
}

/** 타임라인 슬롯에서 그 시각까지 완료된 마지막 슬롯의 1위 테마 → {name, chg} */
function timelineThemeHint(tl, t) {
  const slots = Array.isArray(tl && tl.slots) ? tl.slots : [];
  let pick = null;
  for (const s of slots) {
    if (!s || s.state !== 'done' || !s.t) continue;
    if (String(s.t) <= String(t)) pick = s;
  }
  if (!pick) pick = slots.filter((s) => s && s.state === 'done').pop() || null;
  const themes = ((pick && pick.themes) || []).filter((x) => x && x.name);
  if (!themes.length) return null;
  const top = themes[0];
  return { name: String(top.name), chg: typeof top.chg === 'number' ? top.chg : null };
}

/**
 * ⏱️ 시간별 흐름 1줄 코멘트 — 실측 숫자만으로 만든다(추측 문구 없음).
 *  python 쪽 idxflow_comment / hourly_flow_comment 와 같은 규칙·같은 문장을 쓴다.
 */
function hourlyComment(t, kp, qp, f, o, ff, theme) {
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const K = n(kp), Q = n(qp), F = n(f), O = n(o), FF = n(ff);
  const sign = (v, d) => (v > 0 ? '+' : '') + v.toFixed(d);
  const bits = [];
  if (K !== null) bits.push(`코스피 ${sign(K, 2)}%`);
  if (Q !== null) bits.push(`코스닥 ${sign(Q, 2)}%`);
  let txt = `${String(t).slice(0, 2)}시` + (bits.length ? ` · ${bits.join(', ')}` : '');

  let sup = '';
  if (F !== null && O !== null) {
    if (F > 0 && O > 0) sup = '외인·기관 매수';
    else if (F < 0 && O < 0) sup = '외인·기관 매도';
    else if (F > 0) sup = '외인 매수·기관 매도';
    else if (O > 0) sup = '외인 매도·기관 매수';
    else sup = '외인·기관 중립';
  } else if (F !== null) sup = `외인 ${F > 0 ? '매수' : F < 0 ? '매도' : '중립'}`;
  else if (O !== null) sup = `기관 ${O > 0 ? '매수' : O < 0 ? '매도' : '중립'}`;
  if (FF !== null) sup += ` · 선물 ${FF > 0 ? '+' : FF < 0 ? '-' : ''}${Math.abs(Math.round(FF)).toLocaleString('en-US')}억`;

  let th = '';
  if (theme && theme.name) {
    th = theme.chg === null || theme.chg === undefined
      ? theme.name
      : `${theme.name} ${theme.chg > 0 ? '강세' : theme.chg < 0 ? '약세' : '보합'}`;
  }

  const body = [sup, th].filter(Boolean).join(' + ');
  if (body) txt += ` · ${body}`;

  if (K !== null && K >= 1.5 && F !== null && O !== null && F > 0 && O > 0) txt += ' → 상단 돌파 여부 관찰';
  else if (K !== null && K >= 0 && F !== null && F > 0) txt += ' → 눌림 분할 대응';
  else if (K !== null && K < 0 && ((F !== null && F < 0) || (O !== null && O < 0))) txt += ' → 지지선 이탈 주의';
  else if (K !== null && K < 0 && F !== null && F > 0) txt += ' → 저점 매수 유입 확인';
  else if (K !== null) txt += ' → 방향 확인 후 대응';
  return txt.trim();
}


/* ==========================================================================
 * 🕐 1시간 간격 시장 한줄 요약 (hourlyPulse) — 2026-12-02 사용자 요청 #84349 · #84370
 * --------------------------------------------------------------------------
 *  · 슬롯(08:00 · 09:00 · 10:00~16:00 · 17:30 · 20:00)마다 지수·수급·주도 테마와
 *    '지금 계좌 대응 한 줄'을 만들어 1초 체커 · 폭스 증시노트 · 관제탑이 같이 쓴다.
 *  · 문장 규칙은 lib/hourly-pulse.js 한 곳에 있다(숫자 → 문장, 같은 숫자 = 같은 문장).
 *  · 08:00·09:00 은 프리마켓(NXT) 분위기 + 야간선물 마감 + 장전 주목 테마(전일 강세)를
 *    실제 응답에서만 모은다. 하나도 없으면 그 항을 빼고, 숫자가 전혀 없으면 pulse 를 만들지 않는다.
 *  · 2026-12-04: 현물(코스피+코스닥)과 코스피200 선물을 함께 본다 — flow 슬롯의 ff·fo(타임라인 실측)
 *    또는 indexFlowSupply.fut(현재 누적)을 그대로 넘기고, 문장 규칙은 lib/hourly-pulse.js 가 정한다.
 * ========================================================================== */
const NXT_PULSE_URL = 'https://stock.naver.com/api/domestic/market/stock/default';
const PULSE_STATIC_TTL_MS = 180000;   // 같은 배포의 data/*.json 은 3분 캐시
const pulseMem = new Map();

function pulseCacheGet(key, ttl) {
  const hit = pulseMem.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  return null;
}
function pulseCacheSet(key, value) {
  if (pulseMem.size > 24) pulseMem.clear();
  pulseMem.set(key, { at: Date.now(), value });
  return value;
}

/** 같은 배포(Vercel·로컬)의 public/data/*.json — 실패하면 null(값을 만들지 않는다). */
async function fetchSameDeployJson(req, path) {
  const h = (req && req.headers) || {};
  const rawHost = h.host || h['x-forwarded-host'] || '';
  const host = String(rawHost).split(',')[0].trim();
  if (!host) return null;
  const key = 'json:' + path + ':' + host;
  const hit = pulseCacheGet(key, PULSE_STATIC_TTL_MS);
  if (hit !== null) return hit;
  const scheme = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? 'http' : 'https';
  try {
    const j = await fetchJson(scheme + '://' + host + path, { timeout: 2500 });
    return pulseCacheSet(key, j && typeof j === 'object' ? j : null);
  } catch (e) {
    return pulseCacheSet(key, null);
  }
}

/** NXT 프리마켓·애프터마켓 체결 분위기 — 거래대금 상위 40종목의 상승/하락 수 + 상승 상위 3종목
 *  · up 랭킹만 쓰면 '상승 종목만' 받아서 하락이 항상 0이 된다(08:03 실측). 그래서 세는 기준은
 *    거래대금(quantTop)으로 잡고, 상위 상승 종목은 up 랭킹에서 따로 받는다. */
async function fetchNxtSnapshot() {
  const key = 'nxt-pulse';
  const hit = pulseCacheGet(key, 50000);
  if (hit) return hit;
  const base = NXT_PULSE_URL + '?tradeType=NXT&marketType=ALL&orderType=';
  const parse = (rows) => {
    const out = [];
    if (!Array.isArray(rows)) return out;
    for (const d of rows) {
      if (!d || !d.itemcode) continue;
      if (String(d.type || '') !== 'ST') continue;
      if (!(parseNum(d.tradeVolume) > 0)) continue;
      const pct = parseNum(d.prevChangeRate);
      if (!Number.isFinite(pct)) continue;
      out.push({ name: d.itemname || d.itemcode, changePct: pct, value: parseNum(d.tradeAmount) || 0, session: d.tradingSessionType || null });
    }
    return out;
  };
  try {
    const [qR, uR] = await Promise.allSettled([
      fetchJson(base + 'quantTop&startIdx=0&pageSize=40', { headers: ALERT_HEADERS, timeout: 4000 }),
      fetchJson(base + 'up&startIdx=0&pageSize=20', { headers: ALERT_HEADERS, timeout: 4000 }),
    ]);
    const byValue = qR.status === 'fulfilled' ? parse(qR.value) : [];
    const byPct = uR.status === 'fulfilled' ? parse(uR.value) : [];
    const base40 = byValue.length ? byValue : byPct;
    if (!base40.length) return pulseCacheSet(key, null);
    const up = base40.filter((x) => x.changePct > 0).length;
    const down = base40.filter((x) => x.changePct < 0).length;
    const top = (byPct.length ? byPct : base40).slice().sort((a, b) => b.changePct - a.changePct).slice(0, 3);
    /* 세션 구분 — 09:00 이후 같은 주소가 정규장 값을 줄 수 있어 '프리마켓' 표기는 세션이 PRE_MARKET 일 때만 쓴다 */
    const sessionCount = {};
    base40.forEach((x) => { const k = x.session || 'UNKNOWN'; sessionCount[k] = (sessionCount[k] || 0) + 1; });
    const session = Object.keys(sessionCount).sort((a, b) => sessionCount[b] - sessionCount[a])[0] || null;
    return pulseCacheSet(key, {
      up,
      down,
      total: base40.length,
      basis: byValue.length ? '대금 상위' : '상승 상위',
      session,
      top,
      at: kstWall().hhmm,
    });
  } catch (e) {
    return pulseCacheSet(key, null);
  }
}

/** 야간선물(코스피200 근월물 · KIS CM) 마지막 체결 — 실패하면 null */
async function fetchNightFuturesPulse() {
  if (!kis || !kis.isConfigured || !kis.isConfigured() || typeof kis.fetchFuturesQuote !== 'function') return null;
  const key = 'night-fut';
  const hit = pulseCacheGet(key, 120000);
  if (hit) return hit;
  try {
    const q = await kis.fetchFuturesQuote({ marketDiv: 'CM', timeout: 4500 });
    if (!q || !q.ok || !Number.isFinite(q.changePct) || !q.hasTrade) return pulseCacheSet(key, null);
    return pulseCacheSet(key, {
      price: Number.isFinite(q.price) ? q.price : null,
      changePct: q.changePct,
      at: q.lastTradeTime || null,
    });
  } catch (e) {
    return pulseCacheSet(key, null);
  }
}

/**
 * 장전 주목 테마 — 오늘 opening-picks(08:50 생성)가 있으면 그것을, 없으면
 * 직전 거래일 마감 테마 1위(last-dynamic-themes)를 '전일 강세'로 쓴다.
 */
function pickOpeningHint(todayIso, opening, lastThemes) {
  const op = opening && typeof opening === 'object' ? opening : null;
  if (op && (op.date === todayIso || op.forDate === todayIso)) {
    const picks = Array.isArray(op.picks) ? op.picks : [];
    const p0 = picks[0] || null;
    const leaders = Array.isArray(op.leaderPicks) ? op.leaderPicks : [];
    const l0 = leaders[0] || null;
    const theme = p0 && p0.themeText ? String(p0.themeText).split('(')[0].trim() : null;
    if (theme || l0) {
      return {
        theme,
        /* themePct 는 '테마 이름이 있을 때만' — 이름이 없는데 picks[0].chg 를 테마 등락률로 쓰면
         * 대장(leader) 이름에 다른 종목의 등락률이 붙는다(2026-12-02 09:06 실측). */
        themePct: theme && p0 && Number.isFinite(p0.chg) ? p0.chg : null,
        leader: l0 && l0.name ? l0.name : null,
        leaderPct: l0 && Number.isFinite(l0.chg) ? l0.chg : null,
        date: op.leaderFor || op.forDate || null,
        source: 'opening-picks',
      };
    }
  }
  const lt = lastThemes && typeof lastThemes === 'object' ? lastThemes : null;
  const th = lt && Array.isArray(lt.themes) ? lt.themes[0] : null;
  if (th && th.name) {
    const pct = Number.isFinite(th.top5Avg) ? th.top5Avg
      : Number.isFinite(th.top4Avg) ? th.top4Avg
        : Number.isFinite(th.avgPct) ? th.avgPct : null;
    return {
      theme: String(th.name),
      themePct: pct,
      leader: th.leaderName || null,
      leaderPct: null,
      date: lt.asOfDate ? `${String(lt.asOfDate).slice(4, 6)}/${String(lt.asOfDate).slice(6, 8)}` : null,
      source: 'last-dynamic-themes',
    };
  }
  return null;
}

/** 슬롯 하나에 필요한 실측만 모아 pulse 로 만든다(값이 없으면 그 항을 비운다). */
async function buildHourlyPulse(req, indices, flow, supply, timeline) {
  const p = kstWall();
  const slot = hourlyPulse.currentSlot(p.minutes);
  if (!slot) return null;
  const needPre = slot.phase === 'premarket' || slot.phase === 'open' || slot.phase === 'after';
  const needFut = slot.phase === 'premarket' || slot.phase === 'open';

  const [nxtR, futR, openingR, lastR] = await Promise.allSettled([
    needPre ? fetchNxtSnapshot() : Promise.resolve(null),
    needFut ? fetchNightFuturesPulse() : Promise.resolve(null),
    needPre ? fetchSameDeployJson(req, '/data/opening-picks.json') : Promise.resolve(null),
    needPre ? fetchSameDeployJson(req, '/data/last-dynamic-themes.json') : Promise.resolve(null),
  ]);
  const take = (r) => (r.status === 'fulfilled' ? r.value : null);

  const themeHint = timeline ? timelineThemeHint(timeline, slot.t) : null;
  const pulse = hourlyPulse.buildPulse({
    now: p,
    indices,
    flow,
    supply,
    theme: themeHint,
    premarket: take(nxtR),
    nightFutures: take(futR),
    opening: pickOpeningHint(p.date, take(openingR), take(lastR)),
    marketNote: (p.weekday === 0 || p.weekday === 6) ? '주말에는 시장이 열리지 않아 직전 거래일 요약을 보여 드려요.' : null,
  });
  return pulse && pulse.ok ? pulse : null;
}

function mdLabel(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${Number(m[2])}/${Number(m[3])}` : '';
}

/**
 * 시간별 지수 흐름 + 현재 수급을 만든다.
 *  · flow   : {date, updated, source, slots[8]} — 지난 시각만 채우고 미도래 시각은 null
 *  · supply : {date, at, basis, kospi, kosdaq, fut, volume} — 모달 자동 코멘트용 최신 수급
 *  · 분봉이 하나도 없으면(휴장·개장 전) flow 는 null — 화면의 기존 기록을 지우지 않는다.
 */
async function buildIndexFlowBundle(req, indices) {
  const p = kstWall();
  const cacheKey = `flow:${p.date}:${p.hhmm}`;
  const hit = idxCacheGet(cacheKey, IDX_FLOW_TTL_MS);
  if (hit) return hit;

  const errors = [];
  const settled = await Promise.allSettled([
    fetchIndexMinutes('KOSPI'),
    fetchIndexMinutes('KOSDAQ'),
    fetchIndexTrend('KOSPI'),
    fetchIndexTrend('KOSDAQ'),
    fetchIndexTrend('FUT'),
    fetchFlowTimeline(req),
  ]);
  const pick = (i, label) => {
    const r = settled[i];
    if (r.status === 'fulfilled') return r.value;
    errors.push(`${label}: ${String((r.reason && r.reason.message) || r.reason)}`);
    return null;
  };
  const kBars = pick(0, 'naver-minute-kospi') || [];
  const qBars = pick(1, 'naver-minute-kosdaq') || [];
  const tK = pick(2, 'naver-trend-kospi');
  const tQ = pick(3, 'naver-trend-kosdaq');
  const tF = pick(4, 'naver-trend-fut');
  const tlRes = settled[5].status === 'fulfilled' ? settled[5].value : null;
  const tl = tlRes && tlRes.ok ? tlRes.doc : null;
  if (!tlRes || !tlRes.ok) {
    errors.push(`flow-timeline: ${(tlRes && tlRes.error) || '응답 없음'}`);
  }

  /* ----- 현재 수급(INDEX_FLOW_SUPPLY) ----- */
  const biz = (tK && tK.bizdate) || (tQ && tQ.bizdate) || (tF && tF.bizdate) || null;
  const bizIso = /^\d{8}$/.test(String(biz || ''))
    ? `${String(biz).slice(0, 4)}-${String(biz).slice(4, 6)}-${String(biz).slice(6)}`
    : null;
  const stale = Boolean(bizIso && bizIso !== p.date);
  const hasTrend = [tK, tQ, tF].some((x) => x && (x.foreign !== null || x.organ !== null));
  const idxOf = (key) => (Array.isArray(indices) ? indices.find((x) => x && x.key === key) : null) || null;
  const valEok = (row) => (row && typeof row.value === 'number' && Number.isFinite(row.value)
    ? Math.round(row.value / 1e8)
    : null);
  let supply = null;
  if (hasTrend) {
    supply = {
      date: bizIso || p.date,
      at: p.hhmm,
      basis: stale
        ? `직전 거래일(${mdLabel(bizIso)}) 확정 수급 — 오늘 장 개시 전`
        : (p.minutes < 15 * 60 + 30
            ? '장중 잠정(네이버 투자자별 누적 · 현물·선물 억원)'
            : '15:30 정규장 마감 기준(잠정)'),
      kospi: { foreign: tK ? tK.foreign : null, organ: tK ? tK.organ : null },
      kosdaq: { foreign: tQ ? tQ.foreign : null, organ: tQ ? tQ.organ : null },
      fut: { foreign: tF ? tF.foreign : null, organ: tF ? tF.organ : null },
      volume: {
        kospiToday: valEok(idxOf('KOSPI')),
        kosdaqToday: valEok(idxOf('KOSDAQ')),
        sameTimeLabel: p.hhmm,
      },
      source: 'naver-trend',
      stale,
    };
  }

  /* ----- 지수 슬롯 ----- */
  const kSeries = minuteSeries(kBars, p.compact);
  const qSeries = minuteSeries(qBars, p.compact);

  if (!kSeries.length && !qSeries.length) {
    /* 분봉이 없다 = 개장 전·휴장. 타임라인에 오늘 실측 백업이 있으면 그것만 쓴다. */
    const fx = tl && tl.index_hourly_flow;
    const backupFlow = (fx && fx.date === p.date && Array.isArray(fx.slots) && fx.slots.length)
      ? { date: fx.date, updated: fx.updated || p.hhmm, source: 'timeline', slots: fx.slots }
      : null;
    /* 🕐 08:00 프리마켓 슬롯은 정규장 분봉이 없어도 만들 수 있다(NXT·야간선물·장전 주목 테마). */
    const backupPulse = await buildHourlyPulse(req, indices, backupFlow, supply, tl).catch(() => null);
    return idxCacheSet(cacheKey, {
      flow: backupFlow,
      supply,
      pulse: backupPulse,
      timeline: tl,
      errors: errors.concat([
        backupFlow ? 'naver-minute: 오늘 분봉 없음 → 타임라인 백업 사용' : 'naver-minute: 오늘 분봉 없음',
      ]),
    });
  }

  const prevClose = (key) => {
    const row = idxOf(key);
    if (!row) return null;
    const price = Number(row.price);
    const ch = Number(row.change);
    return Number.isFinite(price) && Number.isFinite(ch) ? price - ch : null;
  };
  const prevK = prevClose('KOSPI');
  const prevQ = prevClose('KOSDAQ');

  const slots = [];
  let lastK = null;
  let lastQ = null;
  for (const t of IDX_FLOW_SLOTS) {
    const [hh, mi] = t.split(':').map(Number);
    const tmin = hh * 60 + mi;
    const row = {
      t, m: null, k: null, q: null, kp: null, qp: null, dk: null, dq: null,
      kv: null, qv: null, f: null, o: null, qf: null, qo: null, ff: null, fo: null, n: '',
      /* ⏱️ 시간별 흐름 통합 박스(2026-11-27) — 수급 3종·1줄 코멘트를 빈 칸과 구분해 둔다 */
      supply: { foreign: null, organ: null, futures: null }, comment: '',
    };
    const carry = timelineSlotSupply(tl, t, p.date);
    if (carry) {
      SUPPLY_SLOT_KEYS.forEach((k) => { row[k] = typeof carry[k] === 'number' ? carry[k] : null; });
      if (carry.at && carry.at !== t) row.n = '수급 ' + carry.at;
      if (typeof carry.comment === 'string' && carry.comment) row.comment = carry.comment;
      if (carry.supply) row.supply = carry.supply;
    }
    if (tmin <= p.minutes) {
      /* 슬롯 HH:00 의 값 = 그 시간대(HH:00분) 봉의 종가.
       *  · 그 봉이 아직 만들어지는 중(다음 분봉이 없음)이면 비운다 — 흘러가는 현재가를
       *    '그 시각 종가'로 굳히지 않는다(14:01 봉이 4,774.29 → 4,768.57 로 바뀌던 문제).
       *  · 마지막 15:30 슬롯만 예외: 다음 봉이 없으므로 15:30이 지난 뒤 그 봉을 쓴다. */
      const lastSlot = t === IDX_FLOW_SLOTS[IDX_FLOW_SLOTS.length - 1];
      const kDone = lastSlot ? p.minutes > tmin : Boolean(seriesAfter(kSeries, tmin));
      const qDone = lastSlot ? p.minutes > tmin : Boolean(seriesAfter(qSeries, tmin));
      const kb = kDone ? (seriesAt(kSeries, tmin) || seriesAfter(kSeries, tmin)) : null;
      const qb = qDone ? (seriesAt(qSeries, tmin) || seriesAfter(qSeries, tmin)) : null;
      if (kb) {
        row.k = r2(kb.price);
        row.m = kb.at;
        if (prevK) row.kp = r2(((kb.price - prevK) / prevK) * 100);
        if (lastK !== null) row.dk = r2(kb.price - lastK);
        lastK = kb.price;
      }
      if (qb) {
        row.q = r2(qb.price);
        if (prevQ) row.qp = r2(((qb.price - prevQ) / prevQ) * 100);
        if (lastQ !== null) row.dq = r2(qb.price - lastQ);
        lastQ = qb.price;
      }
      /* 수급 3종 — 저장된 값이 없어도 현재 슬롯 값으로 대체하지 않는다(그 시각 값이 아님) */
      row.supply = {
        foreign: typeof row.f === 'number' ? row.f : null,
        organ: typeof row.o === 'number' ? row.o : null,
        futures: typeof row.ff === 'number' ? row.ff : null,
      };
      /* 1줄 코멘트 — 저장된 문구가 없으면 같은 규칙으로 지금 만든다(숫자가 있을 때만) */
      if (!row.comment && (row.k !== null || row.q !== null)) {
        row.comment = hourlyComment(t, row.kp, row.qp, row.f, row.o, row.ff, timelineThemeHint(tl, t));
      }
    }
    slots.push(row);
  }

  const flow = { date: p.date, updated: p.hhmm, source: 'naver-minute', slots };
  const pulse = await buildHourlyPulse(req, indices, flow, supply, tl).catch(() => null);
  return idxCacheSet(cacheKey, { flow, supply, pulse, timeline: tl, errors });
}

/* ==========================================================================
 * 🔥 ?mode=overheat — 테마맵 카드 · 종목 상세 모달용 '단기과열' (2026-12-01)
 * --------------------------------------------------------------------------
 *  사용자 제보(12/1 14:46): 종가베팅 탭에는 '🔥 단기과열 (4일 +42%)'가 뜨는데
 *  테마맵 카드와 비나텍 상세 모달에는 아무 언급이 없어 혼란스럽다.
 *
 *  → 판정은 종가베팅과 **완전히 같은 함수**(lib/supply-continuity · computeOverheat)로 한다.
 *    · 종가: 네이버 일별 투자자추세(trend)의 closePrice — 종가베팅과 같은 소스·같은 10분 캐시
 *    · 현재가: 네이버 polling — 카드에 찍히는 값과 같은 소스(오늘 실시간 포함)
 *    · 기준: 3~5거래일 누적 +40%↑ 또는 4일 연속 상승 & 3일 누적 +25%↑ = 🔥 단기과열
 *            3~5거래일 누적 +25%↑ = ⚠️ 단기상승, 그 미만은 항목 없음(null)
 *
 *  화면은 계산하지 않는다(서버가 준 판정만 그린다 — 종가베팅 카드와 같은 원칙).
 *  새 함수 파일을 만들지 않기 위한 내부 라우트(무료 플랜 12함수 한도).
 * ========================================================================== */
const OVERHEAT_CACHE_CONTROL = 'public, s-maxage=20, stale-while-revalidate=60';
async function handleOverheat(res, q) {
  const started = Date.now();
  const generatedAtKst = kstLabel(new Date());
  const raw = String(q.codes || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 40);
  const codes = [];
  raw.forEach((c) => {
    if (CODE_RE.test(c) && codes.indexOf(c) === -1) codes.push(c);
  });
  if (!codes.length) {
    return sendJson(
      res,
      200,
      {
        ok: false, mode: 'overheat', reason: 'no_codes',
        message: 'codes=종목코드(쉼표 구분, 최대 40)가 필요합니다.',
        items: {}, generatedAtKst,
      },
      'no-store',
    );
  }

  const [pricesR, trendsR] = await Promise.allSettled([
    fetchStocks(codes),
    Promise.allSettled(codes.map((c) => supplyContinuity.fetchDailyTrend(c))),
  ]);

  const priceByCode = {};
  if (pricesR.status === 'fulfilled') {
    (pricesR.value || []).forEach((s) => {
      if (s && s.code && typeof s.price === 'number') priceByCode[s.code] = s.price;
    });
  }
  const rowsByCode = new Map();
  if (trendsR.status === 'fulfilled') {
    trendsR.value.forEach((r, i) => {
      if (r.status === 'fulfilled' && r.value && r.value.ok) rowsByCode.set(codes[i], r.value.rows || []);
    });
  }

  const today = supplyContinuity.todayKstIso();
  const items = {};
  const errors = [];
  let basisDate = null;
  let high = 0;
  let warn = 0;
  let missing = 0;
  codes.forEach((code) => {
    const rows = rowsByCode.get(code);
    if (!rows || !rows.length) {
      missing += 1;
      items[code] = null;
      return;
    }
    if (!basisDate && rows[0] && rows[0].iso) basisDate = rows[0].iso;
    const price = priceByCode[code];
    if (!(typeof price === 'number' && price > 0)) {
      missing += 1;
      items[code] = null;
      return;
    }
    const oh = supplyContinuity.computeOverheat(price, rows, today);
    items[code] = oh || null;
    if (oh) {
      if (oh.level === 'high') high += 1;
      else warn += 1;
    }
  });
  if (pricesR.status !== 'fulfilled') {
    errors.push('naver-polling: ' + String((pricesR.reason && pricesR.reason.message) || pricesR.reason));
  }

  return sendJson(
    res,
    200,
    {
      ok: Object.keys(items).length > 0,
      mode: 'overheat',
      generatedAtKst,
      elapsedMs: Date.now() - started,
      today,
      basisDate,
      codes,
      count: codes.length,
      high,
      warn,
      missing,
      /* 판정 기준을 화면이 그대로 적을 수 있게 함께 내린다(종가베팅과 같은 값) */
      rules: {
        highCumPct: supplyContinuity._const.OH_HIGH_PCT,
        warnCumPct: supplyContinuity._const.OH_WARN_PCT,
        span: supplyContinuity._const.SPAN,
        text: '현재가 ÷ 3~5거래일 전 종가 누적 +40%↑ 또는 4일 연속 상승·3일 +25%↑ → 🔥 단기과열 · +25%↑ → ⚠️ 단기상승',
        source: 'naver-trend(daily) + naver-polling(현재가) · 종가베팅 카드와 같은 기준',
      },
      items,
      errors,
    },
    OVERHEAT_CACHE_CONTROL,
  );
}

/** ?mode=index_flow — 정적 페이지·점검이 쓰는 경량 경로(종목·선물·환율 수집 없음) */
async function handleIndexFlow(res, req) {
  const started = Date.now();
  const errors = [];
  let indices = [];
  try {
    indices = await fetchIndices();
  } catch (e) {
    errors.push(`naver-index: ${String((e && e.message) || e)}`);
  }
  let bundle = null;
  try {
    bundle = await buildIndexFlowBundle(req, indices);
  } catch (e) {
    errors.push(`index-flow: ${String((e && e.message) || e)}`);
  }
  const body = {
    ok: Boolean(bundle && bundle.flow),
    mode: 'index_flow',
    generatedAtKst: kstLabel(new Date()),
    elapsedMs: Date.now() - started,
    indexHourlyFlow: (bundle && bundle.flow) || null,
    indexFlowSupply: (bundle && bundle.supply) || null,
    /* 🕐 1시간 간격 시장 한줄 요약 — 같은 계산을 한 번만 하고 슬롯 문장을 함께 내려준다 */
    hourlyPulse: (bundle && bundle.pulse) || null,
    errors: errors.concat((bundle && bundle.errors) || []),
  };
  return sendJson(res, 200, body, CACHE_CONTROL);
}

/**
 * ?mode=hourly_pulse — 🕐 1시간 간격 시장 한줄 요약만 가볍게 받는 경로.
 *  · 1초 체커·폭스 증시노트·관제탑이 60초마다 부르는 주소다(새 함수 파일 없이 이 파일의 mode 라우트).
 *  · 정시 슬롯을 서버가 자기 KST 시계로 고르므로 클라이언트 시계가 틀어져도 같은 슬롯을 본다.
 *  · 값이 없으면 ok:false + reason — 화면은 data/hourly_pulse.json(정적)으로 폴백한다.
 */
async function handleHourlyPulse(res, req) {
  const started = Date.now();
  const errors = [];
  let indices = [];
  try {
    indices = await fetchIndices();
  } catch (e) {
    errors.push(`naver-index: ${String((e && e.message) || e)}`);
  }
  let bundle = null;
  try {
    bundle = await buildIndexFlowBundle(req, indices);
  } catch (e) {
    errors.push(`hourly-pulse: ${String((e && e.message) || e)}`);
  }
  const pulse = (bundle && bundle.pulse) || null;
  const body = {
    ok: Boolean(pulse),
    mode: 'hourly_pulse',
    generatedAtKst: kstLabel(new Date()),
    elapsedMs: Date.now() - started,
    hourlyPulse: pulse,
    nextSlot: pulse ? pulse.nextSlot : null,
    errors: errors.concat((bundle && bundle.errors) || []),
  };
  return sendJson(res, 200, body, CACHE_CONTROL);
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    return res.end();
  }

  const q = getQuery(req);
  const fresh = q.fresh === '1' || q.fresh === 'true';
  /* ?light=1 — 체커의 종목 검색은 지수 흐름을 쓰지 않는다. 그 계산(최대 2.4초 대기)을 건너뛰어
     시세 응답을 빠르게 한다. 관제탑(기본 14종목 폴링)은 light 를 보내지 않으므로 그대로 흐름을 받는다. */
  const light = q.light === '1' || q.light === 'true';

  // ?mode=alerts — 공식 시장경보 목록 (서버리스 함수 수를 늘리지 않기 위한 내부 라우트)
  if (q.mode === 'alerts') return handleAlerts(res, fresh, q);

  // ?mode=index_flow — 🕘 시간별 지수 흐름만(경량). 정적 페이지 60초 폴링·점검용
  if (q.mode === 'index_flow') return handleIndexFlow(res, req);

  // ?mode=hourly_pulse — 🕐 1시간 간격 시장 한줄 요약만(경량). 체커·증시노트·관제탑 60초 폴링용
  if (q.mode === 'hourly_pulse') return handleHourlyPulse(res, req);

  // ?mode=futures — 🌙 야간선물(ES=F·NQ=F) 실시간 현재가 + 당일 5분봉 (증시노트 '야간선물·미장')
  if (q.mode === 'futures') return handleFuturesLive(res, fresh);

  // ?mode=overheat&codes=126340,271160 — 🔥 단기과열 (종가베팅과 같은 함수·같은 기준)
  if (q.mode === 'overheat') return handleOverheat(res, q);

  // ?kis_test=1 — KIS(한국투자증권) 공식 API 연동 진단 (토큰·시세·수급)
  if (q.kis_test === '1') return handleKisTest(res, q, fresh);

  // ?code=005930&news=1 — 종목 모달용 최신 뉴스 (새 함수 파일을 만들지 않기 위한 내부 라우트)
  if (q.news === '1' || q.news === 'true') return handleStockNews(res, q, fresh);

  // ?mode=theme&code=005930 — 체커용 소속 테마·테마 신호등·최근/과거 재료 (새 함수 파일 없이 내부 라우트)
  if (q.mode === 'theme') return handleStockTheme(res, q, fresh);

  // ?mode=theme_map — 체커 상단 테마 히트맵 (대표 테마 24개 · 구성종목 실측)
  if (q.mode === 'theme_map') return handleThemeMap(res, fresh);

  // ?mode=theme_members&no=155 — 테마 구성종목을 거래대금 주요순으로
  if (q.mode === 'theme_members') return handleThemeMembers(res, q, fresh);

  // ?mode=theme_search&q=반도체 — 테마 이름으로 테마번호 찾기
  if (q.mode === 'theme_search') return handleThemeSearch(res, q);

  // ?mode=history_catalyst&code=005930 — [특징주] 기사 이력 + 260일 과거 파동
  if (q.mode === 'history_catalyst') return handleHistoryCatalyst(res, q, fresh);

  // ?mode=minute&code=005930 — 종목 모달 1분봉(+F존·K존 계산). 새 함수 파일을 만들지 않기 위한 내부 라우트
  if (q.mode === 'minute') return handleMinuteCandles(res, q, fresh);

  const rawQueries = String(q.codes || q.code || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 40);
  const codeList = rawQueries.filter((s) => CODE_RE.test(s));
  const nameQueries = rawQueries.filter((s) => !CODE_RE.test(s));
  const nameResolved = [];
  for (const nm of nameQueries) {
    const c = await resolveStockCode(nm);
    nameResolved.push({ query: nm, code: c || null });
    if (c && !codeList.includes(c)) codeList.push(c);
  }
  const codes = codeList.length ? codeList : DEFAULT_STOCKS.map((s) => s.code);
  /* ⚡ light 응답에는 지수 흐름이 없다 — 같은 메모리 캐시 키를 쓰면 관제탑 폴링이
     흐름 빠진 본문을 받을 수 있어 키를 나눈다. */
  const cacheKey = `live:${codes.join(',')}${light ? ':light' : ''}`;

  if (!fresh) {
    const hit = cached(cacheKey);
    if (hit) {
      res.setHeader('X-Cache', 'HIT-memory');
      return sendJson(res, 200, hit, CACHE_CONTROL);
    }
  }

  const started = Date.now();
  const tasks = {
    indices: fetchIndices(),
    stocks: fetchStocks(codes),
    fxNaver: fetchFxFromNaver(),
    /* 관제탑 기본 응답은 45초 캐시를 그대로 쓴다(야후 반복 호출 방지) — ?fresh=1 은 본문 캐시만 건너뛴다. */
    futures: fetchFutures(),
    macro: fetchMacro(),
  };

  // 환율은 네이버가 실패하면 Yahoo로 대체
  const [indicesR, stocksR, fxR, futuresR, macroR] = await Promise.allSettled([
    tasks.indices,
    tasks.stocks,
    tasks.fxNaver,
    tasks.futures,
    tasks.macro,
  ]);

  let fx = null;
  let fxError = null;
  if (fxR.status === 'fulfilled') fx = fxR.value;
  else {
    fxError = fxR.reason && fxR.reason.message;
    try {
      fx = await fetchFxFromYahoo();
      fxError = null;
    } catch (e) {
      fxError = `${fxError} / yahoo fallback: ${e.message}`;
    }
  }

  const sources = [];
  const errors = [];
  const collect = (label, r) => {
    if (r.status === 'fulfilled') sources.push({ name: label, ok: true });
    else {
      sources.push({ name: label, ok: false, error: String(r.reason && r.reason.message) });
      errors.push(`${label}: ${r.reason && r.reason.message}`);
    }
  };
  collect('naver-index', indicesR);
  collect('naver-stock', stocksR);
  collect('naver-fx', fxR);
  collect('yahoo-futures', futuresR);
  collect('yahoo-macro', macroR);
  if (futuresR.status === 'fulfilled' && futuresR.value.errors.length) {
    errors.push(...futuresR.value.errors);
  }
  if (macroR.status === 'fulfilled' && macroR.value.errors.length) {
    errors.push(...macroR.value.errors);
  }
  if (fxError) errors.push(`fx: ${fxError}`);

  const indices = indicesR.status === 'fulfilled' ? indicesR.value : [];
  let stocks = stocksR.status === 'fulfilled' ? stocksR.value : [];
  const futures = futuresR.status === 'fulfilled' ? futuresR.value.futures : [];
  const macro = macroR.status === 'fulfilled' ? macroR.value.macro : {};

  // KIS 공식 시세 — 기본은 요청 종목 1개(?code=)에서만 쓴다.
  //  · 실측(Vercel→KIS 왕복 ~700ms, 초당 20건 제한) 결과 13~40종목 배치에 기본 적용하면
  //    시세 응답이 3초 이상 느려지고 EGW00201 이 잦아진다 → 배치는 ?kis=1 로 명시할 때만.
  //  · ?kis=0 끄기 · ?kis=1 배치 교차보강 · ?kis=force 장전 가드 무시
  const singleCode = CODE_RE.test(String(q.code || ''));
  const kisOptIn = q.kis === '1' || q.kis === 'force';
  let kisSummary = null;
  if (q.kis !== '0' && (singleCode || kisOptIn)) {
    const enriched = await enrichWithKis(stocks, codes, { force: q.kis === 'force' });
    stocks = enriched.stocks;
    kisSummary = enriched.summary;
    if (kisSummary && kisSummary.applied > 0) {
      sources.push({ name: 'kis-official', ok: true, count: kisSummary.applied });
    }
  }

  const stockRows = stocks.map((s) => {
    const known = DEFAULT_STOCKS.find((d) => d.code === s.code);
    return known ? { ...s, label: known.name } : s;
  });

  /* 🕘 시간별 지수 흐름 — 같은 응답에 실어 보낸다(15초 폴링만으로 갱신되게).
     · 계산은 1분 캐시라 매 폴링마다 네이버를 다시 부르지 않는다.
     · 응답이 늦어지지 않게 2.4초를 넘기면 이번 응답은 흐름 없이 내려간다(다음 폴링에 채워진다). */
  let indexFlowBundle = null;
  if (!light) {
    try {
      indexFlowBundle = await Promise.race([
        buildIndexFlowBundle(req, indices),
        new Promise((resolve) => setTimeout(() => resolve(null), 2400)),
      ]);
    } catch (e) {
      errors.push(`index-flow: ${String((e && e.message) || e)}`);
    }
    if (indexFlowBundle && indexFlowBundle.errors && indexFlowBundle.errors.length) {
      errors.push(...indexFlowBundle.errors);
    }
  }

  const body = {
    ok: indices.length > 0 || stocks.length > 0,
    generatedAt: new Date().toISOString(),
    generatedAtKst: kstLabel(new Date()),
    elapsedMs: Date.now() - started,
    marketStatus: stocks[0] ? stocks[0].marketStatus : null,
    indices,
    fx,
    futures,
    macro,
    stocks: stockRows,
    resolved: nameResolved,
    sources,
    errors,
  };

  if (indexFlowBundle && indexFlowBundle.flow) body.indexHourlyFlow = indexFlowBundle.flow;
  if (indexFlowBundle && indexFlowBundle.supply) body.indexFlowSupply = indexFlowBundle.supply;
  if (indexFlowBundle && indexFlowBundle.pulse) body.hourlyPulse = indexFlowBundle.pulse;

  if (kisSummary) {
    body.kis = {
      enabled: kisSummary.enabled,
      configured: kisSummary.configured,
      tokenVia: kisSummary.tokenVia,
      attempted: kisSummary.attempted,
      skipped: kisSummary.skipped,
      quoted: kisSummary.quoted,
      applied: kisSummary.applied,
      rateLimited: Boolean(kisSummary.rateLimited),
      truncated: Boolean(kisSummary.truncated),
      timeout: Boolean(kisSummary.timeout),
      elapsedMs: kisSummary.elapsedMs,
      error: kisSummary.error || null,
      errors: (kisSummary.errors || []).slice(0, 5),
      errorCount: (kisSummary.errors || []).length,
    };
  }

  // ?code=005930 처럼 단일 종목을 직접 물을 때 그 종목을 최상위에 그대로 꺼내 준다
  if (CODE_RE.test(String(q.code || ''))) {
    const one = stockRows.find((s) => s.code === q.code) || null;
    body.stock = one;
    body.kisQuote = (kisSummary && kisSummary.quotes && kisSummary.quotes[q.code]) || null;
    body.source = one ? one.source : null;
  }

  if (!body.ok) {
    return sendJson(
      res,
      502,
      { ...body, reason: 'upstream_failed', message: '네이버 금융 응답을 받지 못했습니다.' },
      'no-store',
    );
  }

  store(cacheKey, body);
  res.setHeader('X-Cache', 'MISS');
  return sendJson(res, 200, body, CACHE_CONTROL);
};

/* 🧪 2026-12-09: 종목 뉴스 '재료 우선 정렬' 규칙을 실측 뉴스로 검증하는 훅.
 *    (핸들러 런타임에는 영향 없음 — 아래 guard 가 Object.assign 으로 속성을 그대로 옮긴다) */
module.exports.__news = { scoreNewsItem, rankNewsRows, fetchStockNews, fetchStockNameForNews };

/* 🛡️ 2026-11-27: 예기치 못한 예외가 500(빈 응답)으로 나가지 않도록 핸들러를 감싼다.
 *    · 프론트는 ok:false + reason:'internal_error' 를 받고 직전 값을 유지한다.
 *    · 테스트용으로 붙인 module.exports 속성은 그대로 보존한다. */
(function () {
  const __http = require('../lib/http');
  const __h = module.exports;
  if (typeof __h === 'function' && !__h.__guarded) {
    const __wrapped = __http.safeHandler(__h, { label: 'stock-live' });
    Object.assign(__wrapped, __h);
    __wrapped.__guarded = true;
    module.exports = __wrapped;
  }
})();
