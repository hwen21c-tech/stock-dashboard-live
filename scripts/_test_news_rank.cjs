/* 🧪 종목 뉴스 재료 우선 정렬 — 실측 검증 (2026-12-09)
 *   실행: node scripts/_test_news_rank.mjs 012330 005930 000660
 */
const mod = require('../api/stock-live.js');

async function run(codes) {
  const out = [];
  for (const code of codes) {
    const r = await mod.__news.fetchStockNews(code, 7, { withName: true });
    out.push({
      code,
      stockName: r.stockName,
      todayCount: r.todayCount,
      total: r.total,
      ranking: r.ranking,
      news: (r.news || []).map((n) => ({
        time: n.time,
        press: n.press,
        score: n.materialScore,
        hits: (n.materialHits || []).join(','),
        title: n.title,
      })),
      // 원본 최신순 상위 5 (비교용)
      timeOrderTop5: (r.allNews || []).slice(0, 5).map((n) => `${n.time} ${n.title}`),
    });
  }
  console.log(JSON.stringify(out, null, 2));
}

run(process.argv.slice(2).length ? process.argv.slice(2) : ['012330']).catch((e) => {
  console.error('ERR', e && e.message);
  process.exit(1);
});
