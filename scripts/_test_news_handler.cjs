/* 🧪 /api/stock-live?news=1 로컬 핸들러 호출 — 응답 형태·용량 확인 */
const handler = require('../api/stock-live.js');

function call(url) {
  return new Promise((resolve, reject) => {
    const req = { method: 'GET', url, headers: { host: 'localhost' }, query: {} };
    const chunks = [];
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      getHeader(k) { return this.headers[k.toLowerCase()]; },
      end(body) { chunks.push(body); resolve({ status: this.statusCode, headers: this.headers, body: chunks.join('') }); },
      write(b) { chunks.push(b); },
      on() {}, once() {}, emit() {},
    };
    Promise.resolve(handler(req, res)).catch(reject);
  });
}

(async () => {
  for (const url of process.argv.slice(2)) {
    const t0 = Date.now();
    const r = await call(url);
    console.log('▶', url, '→', r.status, (Date.now() - t0) + 'ms', 'bytes=' + Buffer.byteLength(r.body, 'utf8'));
    try {
      const j = JSON.parse(r.body);
      console.log('  keys:', Object.keys(j).join(','));
      if (j.news) {
        console.log('  stock:', j.stockName, '| today', j.todayCount, '/', j.total, '| ranking', j.ranking);
        j.news.forEach((n, i) => console.log('   ', i + 1, n.time, n.materialScore, n.title.slice(0, 60)));
      }
      if (j.allNews) console.log('  !! allNews leaked');
    } catch (e) {
      console.log('  non-json:', r.body.slice(0, 200));
    }
  }
})();
