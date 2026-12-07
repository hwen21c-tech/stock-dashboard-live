'use strict';
/* POST /api/tts 본문 읽기 회귀 테스트 — 2026-12-07 (HTTP 500 / error code 1101 수리)
   · Worker(Req): on() 은 빈 함수, asyncIterator 만 구현 — 예전 구현은 여기서 영원히 멈췄다.
   · Node(IncomingMessage): asyncIterator + 이벤트 둘 다 지원. 이벤트만 있는 구형 목업도 확인. */
const tts = require('./api/tts.js');
const readBody = tts.__readBody;
if (typeof readBody !== 'function') {
  console.error('FAIL: __readBody not exported');
  process.exit(1);
}

const PAYLOAD = { text: '테스트입니다', voice: 'ko-KR-InJoonNeural', rate: '+10%', pitch: '-2Hz' };
const JSON_TEXT = JSON.stringify(PAYLOAD);

class WorkerReq {
  constructor(body) {
    this.method = 'POST';
    this.url = '/api/tts';
    this.headers = {};
    this.body = undefined;
    this._body = body;
    this.destroyed = false;
  }
  destroy() { this.destroyed = true; }
  on() { return this; }
  once() { return this; }
  resume() {}
  async *[Symbol.asyncIterator]() {
    const b = this._body;
    if (!b || !b.length) return;
    const CHUNK = 64 * 1024;
    for (let i = 0; i < b.length; i += CHUNK) yield b.subarray(i, Math.min(i + CHUNK, b.length));
  }
}

class NodeStreamReq {
  constructor(text, chunkSize = 7) {
    this.body = undefined;
    this._chunks = [];
    const buf = Buffer.from(text, 'utf8');
    for (let i = 0; i < buf.length; i += chunkSize) this._chunks.push(buf.subarray(i, Math.min(i + chunkSize, buf.length)));
  }
  async *[Symbol.asyncIterator]() {
    for (const c of this._chunks) yield c;
  }
}

class LegacyEmitterReq {
  constructor(text) {
    this.body = undefined;
    this._text = text;
    this._h = {};
  }
  on(ev, fn) { (this._h[ev] || (this._h[ev] = [])).push(fn); return this; }
  destroy() {}
  start() {
    setImmediate(() => {
      (this._h.data || []).forEach((fn) => fn(Buffer.from(this._text, 'utf8')));
      (this._h.end || []).forEach((fn) => fn());
    });
  }
}

let failed = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' → got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want)));
  if (!ok) failed += 1;
};

const timeout = (ms, name) => new Promise((resolve) => {
  setTimeout(() => { console.log('FAIL ' + name + ' → ' + ms + 'ms 안에 끝나지 않음(원래 버그)'); failed += 1; resolve(); }, ms);
});

(async () => {
  /* 1. Worker Req (Uint8Array _body) — 이번 버그의 실제 경로 */
  const w = new WorkerReq(new Uint8Array(Buffer.from(JSON_TEXT, 'utf8')));
  const r1 = await Promise.race([readBody(w), timeout(3000, 'worker Req')]);
  check('worker Req (_body Uint8Array) → JSON', r1, PAYLOAD);

  /* 2. Worker Req — 빈 본문 */
  const w0 = new WorkerReq(new Uint8Array(0));
  const r2 = await Promise.race([readBody(w0), timeout(3000, 'worker empty')]);
  check('worker Req 빈 본문 → {}', r2, {});

  /* 3. Worker Req — asyncIterator 만 있고 _body 가 없을 때(다른 구현 대비) */
  const w3 = new WorkerReq(new Uint8Array(Buffer.from(JSON_TEXT, 'utf8')));
  w3._body = null;
  w3.__chunks = [Buffer.from(JSON_TEXT.slice(0, 10), 'utf8'), Buffer.from(JSON_TEXT.slice(10), 'utf8')];
  w3[Symbol.asyncIterator] = async function* () { for (const c of this.__chunks) yield c; };
  const r3 = await Promise.race([readBody(w3), timeout(3000, 'asyncIterator only')]);
  check('asyncIterator 만 있는 req → JSON', r3, PAYLOAD);

  /* 4. Node 스트림(조각으로 나뉜 한글) */
  const r4 = await Promise.race([readBody(new NodeStreamReq(JSON_TEXT, 5)), timeout(3000, 'node stream')]);
  check('Node 스트림(5바이트 조각) → JSON', r4, PAYLOAD);

  /* 5. 플랫폼이 미리 파싱한 body (Vercel) */
  check('미리 파싱된 req.body', await readBody({ body: PAYLOAD }), PAYLOAD);
  check('문자열 req.body', await readBody({ body: JSON_TEXT }), PAYLOAD);

  /* 6. rawBody 문자열 */
  check('req.rawBody 문자열', await readBody({ body: undefined, rawBody: JSON_TEXT }), PAYLOAD);

  /* 7. 이벤트만 있는 구현(마지막 안전망) */
  const le = new LegacyEmitterReq(JSON_TEXT);
  const p7 = readBody(le);
  le.start();
  check('이벤트(data/end)만 있는 req', await Promise.race([p7, timeout(3000, 'legacy events')]), PAYLOAD);

  /* 8. 깨진 JSON → {} */
  const broken = new WorkerReq(new Uint8Array(Buffer.from('{not json', 'utf8')));
  check('깨진 JSON → {}', await Promise.race([readBody(broken), timeout(3000, 'broken json')]), {});

  /* 9. 200KB 초과 → {} (기존 상한 유지) */
  const huge = new WorkerReq(new Uint8Array(Buffer.from(JSON.stringify({ text: 'x'.repeat(300000) }), 'utf8')));
  check('200KB 초과 → {}', await Promise.race([readBody(huge), timeout(3000, 'too large')]), {});

  console.log(failed ? '\n실패 ' + failed + '건' : '\n전체 통과');
  process.exit(failed ? 1 : 0);
})();
