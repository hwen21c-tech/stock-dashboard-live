/* Cloudflare Workers용 https 셰임
   ----------------------------------------------------------------------------
   sd_live/api/tts.js 는 npm 의존성 없이 https.request 로
     · ElevenLabs REST(POST) / Google 번역 TTS(GET)  → 일반 fetch 로 변환
     · MS Edge TTS WebSocket 업그레이드              → fetch(Upgrade) + response.webSocket
   를 쓴다. workerd 에는 net/tls 소켓이 없으므로 여기서 같은 인터페이스
   (request/get → ClientRequest: on/write/end/destroy/setTimeout)를 흉내 낸다.
*/

class Emitter {
  constructor() {
    this._h = Object.create(null);
  }
  on(ev, fn) {
    (this._h[ev] || (this._h[ev] = [])).push(fn);
    return this;
  }
  once(ev, fn) {
    const wrap = (...a) => {
      this.off(ev, wrap);
      fn(...a);
    };
    return this.on(ev, wrap);
  }
  off(ev, fn) {
    const list = this._h[ev];
    if (!list) return this;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
    return this;
  }
  removeListener(ev, fn) {
    return this.off(ev, fn);
  }
  emit(ev, ...args) {
    const list = this._h[ev];
    if (!list || !list.length) return false;
    for (const fn of list.slice()) {
      try {
        fn(...args);
      } catch (_) {
        /* 리스너 예외는 무시 */
      }
    }
    return true;
  }
}

class FakeResponse extends Emitter {
  constructor(statusCode, headers, body) {
    super();
    this.statusCode = statusCode;
    this.headers = headers || {};
    this._body = body || Buffer.alloc(0);
    this._done = false;
  }
  resume() {
    this._flush();
  }
  pause() {}
  setTimeout() {}
  _flush() {
    if (this._done) return;
    this._done = true;
    setTimeout(() => {
      if (this._body.length) this.emit('data', this._body);
      this.emit('end');
      this.emit('close');
    }, 0);
  }
}

function headerLookup(headers) {
  const lower = {};
  for (const k of Object.keys(headers || {})) lower[String(k).toLowerCase()] = headers[k];
  return lower;
}

function wsFrameBytes(opcode, payload) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, Buffer.from(payload)]);
}

/* 클라이언트가 만든(마스킹된) 프레임 → {opcode, payload} */
function parseClientFrame(buf) {
  if (buf.length < 2) return null;
  const opcode = buf[0] & 0x0f;
  const masked = (buf[1] & 0x80) !== 0;
  let len = buf[1] & 0x7f;
  let off = 2;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2);
    off = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    len = Number(buf.readBigUInt64BE(2));
    off = 10;
  }
  let mask = null;
  if (masked) {
    if (buf.length < off + 4) return null;
    mask = buf.slice(off, off + 4);
    off += 4;
  }
  if (buf.length < off + len) return null;
  const payload = Buffer.alloc(len);
  for (let i = 0; i < len; i++) payload[i] = buf[off + i] ^ (mask ? mask[i & 3] : 0);
  return { opcode, payload };
}

const __wsErrors = [];

export function wsErrors() {
  return __wsErrors.slice(0, 5);
}

class ClientRequest extends Emitter {
  constructor(target, options, cb) {
    super();
    this._url = target;
    this._opts = options || {};
    this._chunks = [];
    this._ended = false;
    this._destroyed = false;
    this._timedOut = false;
    if (typeof cb === 'function') this.on('response', cb);
  }
  write(chunk) {
    if (this._destroyed) return false;
    if (chunk) this._chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    return true;
  }
  end(chunk) {
    if (chunk) this.write(chunk);
    if (this._ended) return this;
    this._ended = true;
    this._go().catch((e) => {
      if (!this._destroyed) this.emit('error', e);
    });
    return this;
  }
  destroy() {
    this._destroyed = true;
    try {
      if (this._ws) this._ws.close();
    } catch (_) {}
    return this;
  }
  abort() {
    return this.destroy();
  }
  setTimeout(ms, cb) {
    if (cb) this.on('timeout', cb);
    this._timeoutMs = ms;
    return this;
  }
  setNoDelay() {}
  setSocketKeepAlive() {}

  async _go() {
    const o = this._opts;
    const headers = Object.assign({}, o.headers || {});
    const hl = headerLookup(headers);
    const isUpgrade = String(hl.upgrade || '').toLowerCase() === 'websocket' || String(hl.connection || '').toLowerCase() === 'upgrade';
    const method = String(o.method || 'GET').toUpperCase();
    const body = this._chunks.length ? Buffer.concat(this._chunks) : undefined;
    const controller = new AbortController();
    let timer = null;
    const timeoutMs = this._timeoutMs || Number(o.timeout) || 0;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        this._timedOut = true;
        try {
          controller.abort();
        } catch (_) {}
        if (this.emit('timeout')) return;
        this.emit('error', new Error('etimedout'));
      }, timeoutMs);
    }
    try {
      if (isUpgrade) {
        const res = await fetch(this._url, { method: 'GET', headers, signal: controller.signal });
        const ws = res.webSocket;
        if (!ws) {
          this.emit('response', new FakeResponse(res.status, Object.fromEntries(res.headers), Buffer.alloc(0)));
          return;
        }
        ws.accept();
        this._ws = ws;
        const socket = new Emitter();
        socket.write = (buf) => {
          try {
            const frame = parseClientFrame(Buffer.isBuffer(buf) ? buf : Buffer.from(buf));
            if (!frame) return true;
            const u8 = frame.payload;
            if (frame.opcode === 0x1) {
              /* 텍스트 프레임은 문자열로 보내야 한다 — 바이너리로 보내면 MS 가 즉시 close 한다. */
              ws.send(new TextDecoder().decode(u8));
            } else if (frame.opcode === 0x8) {
              ws.close();
            } else {
              ws.send(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
            }
          } catch (e) {
            __wsErrors.push(String((e && e.message) || e));
          }
          return true;
        };
        socket.end = () => {
          try {
            ws.close();
          } catch (_) {}
        };
        socket.destroy = () => {
          try {
            ws.close();
          } catch (_) {}
        };
        socket.setNoDelay = () => {};
        socket.setTimeout = () => {};
        ws.addEventListener('message', (ev) => {
          try {
            const data = ev.data;
            if (typeof data === 'string') {
              socket.emit('data', wsFrameBytes(0x1, Buffer.from(data, 'utf8')));
            } else {
              socket.emit('data', wsFrameBytes(0x2, Buffer.from(data)));
            }
          } catch (_) {}
        });
        ws.addEventListener('close', () => {
          socket.emit('data', wsFrameBytes(0x8, Buffer.alloc(0)));
          socket.emit('close');
          this.emit('close');
        });
        ws.addEventListener('error', (e) => {
          socket.emit('error', new Error('ws_error:' + ((e && e.message) || 'unknown')));
        });
        this.emit('upgrade', new FakeResponse(101, {}, Buffer.alloc(0)), socket, null);
        try {
          if (timer) clearTimeout(timer);
        } catch (_) {}
        return;
      }

      const init = { method, headers, signal: controller.signal };
      if (body && method !== 'GET' && method !== 'HEAD') init.body = body;
      const res = await fetch(this._url, init);
      const buf = Buffer.from(await res.arrayBuffer());
      const fake = new FakeResponse(res.status, Object.fromEntries(res.headers), buf);
      this.emit('response', fake);
      fake._flush();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

function buildUrl(options) {
  if (typeof options === 'string') return options;
  const o = options || {};
  const host = o.hostname || o.host || 'localhost';
  const port = o.port && Number(o.port) !== 443 ? ':' + o.port : '';
  const path = o.path || '/';
  return 'https://' + host + port + (String(path).startsWith('/') ? path : '/' + path);
}

export function request(a, b, c) {
  let options;
  let cb;
  if (typeof a === 'string') {
    options = Object.assign({}, b || {});
    options.url = a;
    cb = c;
  } else {
    options = Object.assign({}, a || {});
    cb = b;
  }
  return new ClientRequest(options.url || buildUrl(options), options, cb);
}

export function get(a, b, c) {
  const req = request(a, b, c);
  req.end();
  return req;
}

export const Agent = function () {};
export const globalAgent = {};

export default { request, get, Agent, globalAgent };
