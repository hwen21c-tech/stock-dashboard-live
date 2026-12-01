'use strict';

/**
 * 🌅 프리마켓(NXT) 테마 집계 — 2026-12-02 사용자 제보(#84590·#84601)
 * ----------------------------------------------------------------------------
 *  문제: 08:00~08:59(PREOPEN)에 네이버 KRX 테마는 전 종목 changePct=0·거래대금 null 을
 *        내려줘서 테마맵 타일이 전부 0.00%가 되고, 관제소(tabs-live)는 어제 마감 테마만 보였다.
 *        실제로는 NXT 프리마켓에서 온디바이스 AI +19%·전고체 +7.9% 같은 테마가 움직이고 있다.
 *
 *  해결: NXT 랭킹(stock.naver.com · tradeType=NXT)의 **실제 체결**을 종목 → 테마 색인
 *        (data/theme-membership.json byCode)으로 묶어 테마별 상위 5종목 평균과 거래대금을 다시 센다.
 *        · 체결이 없는 종목은 평균에 넣지 않는다(0%로 채우지 않는다).
 *        · NXT 체결이 하나도 없으면 null 을 돌려주고, 부르는 쪽이 직전 거래일 스냅샷으로 폴백한다.
 *
 *  숫자는 전부 응답값 그대로다(추정·보간 없음).
 */

/** 테마별 묶음 — trades 는 코드·이름·등락률·거래대금(원)을 가진 표준 객체 */
function groupTradesByTheme(trades, byCode, opts) {
  const o = opts || {};
  const minTrades = o.minTrades || 1;
  const groups = new Map();
  (trades || []).forEach((t) => {
    if (!t || !t.code) return;
    const pct = typeof t.changePct === 'number' && Number.isFinite(t.changePct) ? t.changePct : null;
    if (pct === null) return;
    const list = byCode && byCode[t.code];
    if (!Array.isArray(list) || !list.length) return;
    list.forEach((th) => {
      if (!th || !th.no || !th.name) return;
      const key = String(th.no);
      let g = groups.get(key);
      if (!g) {
        g = { no: Number(th.no) || th.no, name: String(th.name), trades: [], codes: new Set() };
        groups.set(key, g);
      }
      if (g.codes.has(t.code)) return;
      g.codes.add(t.code);
      g.trades.push(t);
    });
  });

  const out = [];
  groups.forEach((g) => {
    if (g.trades.length < minTrades) return;
    const rows = g.trades.slice().sort((a, b) => (b.changePct || 0) - (a.changePct || 0));
    const top5 = rows.slice(0, 5);
    const pcts = top5.map((x) => x.changePct).filter((v) => typeof v === 'number');
    const top5Avg = pcts.length ? Math.round((pcts.reduce((a, b) => a + b, 0) / pcts.length) * 100) / 100 : null;
    const value = g.trades.reduce((acc, x) => acc + (typeof x.value === 'number' && x.value > 0 ? x.value : 0), 0);
    const rise = g.trades.filter((x) => x.changePct > 0).length;
    const fall = g.trades.filter((x) => x.changePct < 0).length;
    out.push({
      no: g.no,
      name: g.name,
      trades: g.trades,
      tradesCount: g.trades.length,
      top5,
      top5Avg,
      value,
      rise,
      fall,
      steady: Math.max(0, g.trades.length - rise - fall),
      leader: rows[0] || null,
      lowest: rows[rows.length - 1] || null,
    });
  });

  /* 세게 오른 테마 먼저 → 같으면 돈이 많이 실린 테마 먼저 */
  out.sort((a, b) => (b.top5Avg ?? -999) - (a.top5Avg ?? -999) || b.value - a.value);
  return out;
}

/** 시각(KST 분) 이 프리마켓(NXT 08:00~08:59) 안인지 */
function inPremarket(minutes) {
  return minutes >= 8 * 60 && minutes < 9 * 60;
}

/** 소수 둘째 자리 반올림 (null 통과) */
function r2(v) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
}

/**
 * NXT 테마 묶음 → theme_map 타일 스키마(체커·증시노트가 그대로 그리는 모양).
 *  · 타일 크기(valueEok) = 그 테마 구성종목의 **NXT 체결 거래대금 합**(원 → 억)
 *  · 타일 등락률(top5Avg) = 체결된 구성종목 중 상위 5종목 평균
 *  · 구성종목(stocks) = 대금 큰 순 8개 — 누르면 1초 진단
 * @param {Array} groups groupTradesByTheme 결과
 * @param {Object} opts {limit, stockCountByNo}
 */
function tilesFromGroups(groups, opts) {
  const o = opts || {};
  const limit = o.limit || 25;
  const countByNo = o.stockCountByNo || null;
  return (groups || []).slice(0, limit).map((g) => {
    const byValue = g.trades.slice().sort((a, b) => (b.value || 0) - (a.value || 0));
    const top5 = g.top5 || [];
    const top5Avg = r2(g.top5Avg);
    const top4 = top5.slice(0, 4).map((x) => x.changePct).filter((v) => typeof v === 'number');
    const totalCount = countByNo && countByNo[String(g.no)] ? countByNo[String(g.no)] : null;
    return {
      no: g.no,
      name: g.name,
      label: g.name,
      avgPct: top5Avg,
      avgPctNaver: null,
      top5Avg,
      top5Count: top5.length,
      avgBasis: 'nxt-top5',
      avgLabel: '상위 5종목 평균(NXT)',
      top5Names: top5.map((x) => x.name),
      top4Avg: top4.length === 4 ? r2(top4.reduce((a, b) => a + b, 0) / 4) : null,
      valueEok: Math.round(g.value / 1e8),
      valueBasis: 'NXT 체결 거래대금',
      valueCount: g.tradesCount,
      riseCount: g.rise,
      fallCount: g.fall,
      stockCount: totalCount || g.tradesCount,
      pricedCount: g.tradesCount,
      membersShown: Math.min(8, byValue.length),
      premarket: true,
      stocks: byValue.slice(0, 8).map((s) => ({
        code: s.code,
        name: s.name,
        price: typeof s.price === 'number' ? s.price : null,
        changePct: typeof s.changePct === 'number' ? s.changePct : null,
        valueEok: s.value > 0 ? Math.round(s.value / 1e8) : null,
        market: s.market || null,
      })),
    };
  });
}

/**
 * 직전 거래일 마감 스냅샷(last-dynamic-themes.json) → theme_map 타일.
 *  NXT 체결이 하나도 없을 때만 쓰는 마지막 폴백 — 이때도 0.00% 를 지어내지 않는다.
 *  (값이 없는 테마는 avgPct null 로 두고 화면이 '—' 로 적는다)
 */
function prevDayTiles(prev, opts) {
  const o = opts || {};
  const limit = o.limit || 25;
  const themes = prev && Array.isArray(prev.themes) ? prev.themes : [];
  return themes
    .slice(0, limit)
    .map((t, i) => {
      const pct = typeof t.top5Avg === 'number' ? r2(t.top5Avg)
        : typeof t.baselinePct === 'number' ? r2(t.baselinePct)
          : typeof t.top4Avg === 'number' ? r2(t.top4Avg)
            : typeof t.avgPct === 'number' ? r2(t.avgPct) : null;
      const stocks = (t.stocks || []).map((s) => ({
        code: s.code || null,
        name: s.name || null,
        price: s.price == null ? null : s.price,
        changePct: typeof s.changePct === 'number' ? r2(s.changePct) : null,
        valueEok: s.value == null ? null : Math.round(s.value / 1e8),
        market: null,
      })).filter((s) => s.code && s.name);
      const value = typeof t.sumValue === 'number' ? t.sumValue
        : typeof t.top4Sum === 'number' ? t.top4Sum
          : typeof t.sum === 'number' ? t.sum : null;
      return {
        no: t.themeNo || t.no || `prev-${t.rank || i + 1}`,
        name: t.name,
        label: t.name,
        avgPct: pct,
        avgPctNaver: null,
        top5Avg: typeof t.top5Avg === 'number' ? r2(t.top5Avg) : null,
        top5Count: null,
        avgBasis: pct == null ? null : 'prev-day',
        avgLabel: pct == null ? null : '직전 거래일 기준 등락률',
        top5Names: stocks.slice(0, 5).map((x) => x.name),
        top4Avg: typeof t.top4Avg === 'number' ? r2(t.top4Avg) : null,
        valueEok: value == null ? null : Math.round(value / 1e8),
        valueBasis: '직전 거래일 합산 거래대금',
        valueCount: stocks.length,
        riseCount: t.riseCount == null ? null : t.riseCount,
        fallCount: t.fallCount == null ? null : t.fallCount,
        stockCount: t.stockCount == null ? stocks.length : t.stockCount,
        pricedCount: stocks.length,
        membersShown: Math.min(8, stocks.length),
        premarket: false,
        prevDay: true,
        stocks: stocks.slice(0, 8),
      };
    })
    .filter((t) => t.name);
}

/** 타일 등락률이 전부 0(또는 없음)인지 — 이때는 KRX 테마 값을 화면에 내보내지 않는다 */
function tilesAreFlat(tiles) {
  const list = Array.isArray(tiles) ? tiles : [];
  if (!list.length) return true;
  return list.every((t) => {
    const v = typeof t.avgPct === 'number' ? t.avgPct
      : typeof t.top5Avg === 'number' ? t.top5Avg : null;
    return v === null || Math.abs(v) < 0.005;
  });
}

module.exports = { groupTradesByTheme, inPremarket, tilesFromGroups, prevDayTiles, tilesAreFlat, r2 };
