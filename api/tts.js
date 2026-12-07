'use strict';

/**
 * /api/tts — 성우 엔진 (무료 Edge TTS + 기존 Google TTS 하위 호환)
 *
 *  1) GET  /api/tts?voices=1
 *       → { ok:true, updated, voices:[{id,name,gender,locale,engine,tags}], presets:[...] }
 *       키 없이 쓸 수 있는 한국어(ko-KR) 무료 성우 전체 목록.
 *
 *  2) GET  /api/tts?text=안녕&voice=ko-KR-SunHiNeural&rate=+12%25&pitch=+2Hz
 *     POST /api/tts  { text, voice, rate, pitch }        (Content-Type: application/json)
 *       → audio/mpeg (MP3 바이너리)
 *
 *  2-e) voice=eleven:charlie (또는 eleven:<voice_id>) — 서버 키(ELEVENLABS_API_KEY)로
 *       ElevenLabs 고음질 합성. 무료 한도(월 1만자)를 넘거나 실패하면 다른 엔진으로
 *       조용히 바꾸지 않고 402/503 + 사유(elevenlabs_quota_exceeded / elevenlabs_unavailable)를 준다.
 *
 *  3) GET  /api/tts?lang=ko|en&text=...&speed=0.5~1     ← eBook 이 쓰던 예전 방식 그대로
 *       → Google 번역 TTS 로 MP3 (하위 호환, voice 파라미터가 없을 때만 동작)
 *
 *  Edge TTS 는 마이크로소프트의 무료 신경망 성우(Read Aloud) 프로토콜을 직접 말한다.
 *  npm 의존성 없이 TLS 위에서 WebSocket 프레임을 직접 주고받으므로 Vercel 빌드가 가볍다.
 *  voice 요청이 실패하면 같은 성우로 최대 2회 더 재시도하고, 그래도 안 되면
 *  503 JSON({ ok:false, reason:'edge_unavailable', attempts }) 을 돌려준다.
 *  ⚠️ voice 가 지정된 요청은 절대 다른 엔진(구글 번역기 목소리)으로 바꿔치기하지 않는다 —
 *     컷마다 성우가 섞이던 2026-11-30 버그의 원인이었다.
 */

const https = require('https');
const crypto = require('crypto');
const { secMsGec } = require('../lib/edge-drm');

const MAX_LEN = 2000;

/* ------------------------------------------------------------------ */
/* 🎙️ ElevenLabs (서버 키 · 고음질)                                     */
/* ------------------------------------------------------------------ */

/* scripts/make_shorts_mp4.py 의 ELEVEN_VOICES 와 같은 보이스 ID 를 쓴다.
   기본은 쇼츠 파이프라인과 같은 charlie — 한국어 시황 문장에서 가장 자연스러운 톤. */
const ELEVEN_API_HOST = 'api.elevenlabs.io';
const ELEVEN_MODEL = 'eleven_multilingual_v2';
const ELEVEN_SETTINGS = { stability: 0.42, similarity_boost: 0.75, style: 0.3, use_speaker_boost: true };
const ELEVEN_VOICES = {
  charlie: { id: 'IKne3meq5aSn9XLyUdCD', name: 'Charlie — 깊고 자신감 있는 남성' },
  liam: { id: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam — 에너지 넘치는 크리에이터' },
  brian: { id: 'nPczCjzI2devNBz1zQrb', name: 'Brian — 낮고 안정적인 목소리' },
  adam: { id: 'pNInz6obpgDQGcFmaJgB', name: 'Adam — 단단하고 힘 있는 남성' },
  george: { id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George — 따뜻한 스토리텔러' },
  jessica: { id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica — 밝고 경쾌한 여성' },
  sarah: { id: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah — 성숙하고 단단한 여성' }
};
const ELEVEN_DEFAULT = 'charlie';

function elevenKey() {
  const k = String(process.env.ELEVENLABS_API_KEY || process.env.elevenlabs_api_key || '').trim();
  return /^\S{20,}$/.test(k) ? k : '';
}

/* 'eleven:adam' · 'eleven:IKne3meq…' 둘 다 받는다 */
function elevenVoice(raw) {
  const k = String(raw == null ? '' : raw).replace(/^eleven:/i, '').trim();
  if (!k) return null;
  const alias = ELEVEN_VOICES[k.toLowerCase()];
  if (alias) return { key: k.toLowerCase(), id: alias.id, name: alias.name };
  if (/^[A-Za-z0-9]{10,32}$/.test(k)) return { key: k, id: k, name: k };
  return null;
}

/* POST /v1/text-to-speech/{voice_id} — 성공하면 MP3 Buffer, 실패하면 status 를 단 Error */
function elevenTts({ apiKey, voiceId, text, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify({
      text: text,
      model_id: ELEVEN_MODEL,
      voice_settings: ELEVEN_SETTINGS
    }), 'utf8');
    let settled = false;
    let timer = null;
    const done = (err, buf) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try { req.destroy(); } catch (e) {}
      if (err) reject(err); else resolve(buf);
    };
    const req = https.request({
      host: ELEVEN_API_HOST,
      path: '/v1/text-to-speech/' + encodeURIComponent(voiceId) + '?output_format=mp3_44100_128',
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
        'Content-Length': String(body.length)
      }
    }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => {
        const buf = Buffer.concat(parts);
        if (res.statusCode === 200) return done(null, buf);
        const txt = buf.toString('utf8').slice(0, 400);
        let msg = '';
        try {
          const j = JSON.parse(txt);
          msg = (j && j.detail && (j.detail.message || j.detail.status)) || j.message || '';
        } catch (e) {
          msg = txt.slice(0, 120);
        }
        const err = new Error('eleven_' + res.statusCode + (msg ? ':' + msg : ''));
        err.status = res.statusCode;
        err.detail = String(msg).slice(0, 200);
        err.body = txt;
        done(err);
      });
      res.on('error', (e) => done(new Error('eleven_stream:' + (e && e.message))));
    });
    timer = setTimeout(() => done(new Error('eleven_timeout')), timeoutMs || 45000);
    req.setTimeout(timeoutMs || 45000, () => done(new Error('eleven_timeout')));
    req.on('error', (e) => done(new Error('eleven_socket:' + (e && e.message))));
    req.write(body);
    req.end();
  });
}

/* 응답 성격 분류 — 한도 초과와 일시 오류를 섞지 않는다 */
function elevenReason(err) {
  const st = err && err.status;
  const blob = String((err && (err.detail || err.body || err.message)) || '');
  if (/quota|credit|limit/i.test(blob) && (st === 401 || st === 402 || st === 429)) return 'elevenlabs_quota_exceeded';
  if (st === 402) return 'elevenlabs_quota_exceeded';
  if (st === 429) return 'elevenlabs_quota_exceeded';
  if (st === 401 || st === 403) return 'elevenlabs_auth_failed';
  return 'elevenlabs_unavailable';
}

/* ------------------------------------------------------------------ */
/* 성우 목록                                                            */
/* ------------------------------------------------------------------ */

/* Edge TTS 가 실제로 소리를 내는 한국어 성우 — 2026-11-30 재실측
   (ko-KR-BongJin·GookMin·JiMin·SeoHyeon·SoonBok·YuJin 등은 목록에서 이미 빠져 있어 넣지 않는다)
   ⚠️ 2026-11-30 — ko-KR-HyunsuMultilingualNeural 은 응답이 자주 끊겨(연속 6회 중 5회 ECONNRESET)
   목록에서 뺐다. 같은 이름의 ko-KR-HyunsuNeural 도 같은 증상이었다.
   살아 있는 두 성우(선히·인준)는 각각 4/4 성공 · 1~2초로 안정적이다. */
const KO_VOICES = [
  {
    id: 'ko-KR-SunHiNeural', name: '선히 (SunHi)', gender: 'Female', locale: 'ko-KR',
    desc: '맑고 밝은 여성 · 쇼핑·릴스에 잘 맞음', tags: ['여성', '밝은 톤']
  },
  {
    id: 'ko-KR-InJoonNeural', name: '인준 (InJoon)', gender: 'Male', locale: 'ko-KR',
    desc: '차분하고 안정적인 남성 · 시황·정보 전달', tags: ['남성', '차분']
  }
];

/* 어제 쇼핑 쇼츠 v2 와 같은 톤 — SunHi + 속도 +12% + 피치 +2Hz */
const PRESETS = [
  {
    id: 'sunhi-bright', voice: 'ko-KR-SunHiNeural', rate: '+12%', pitch: '+2Hz',
    name: '선히 · 릴스·쇼핑 밝은 톤 (속도 +12% · 피치 +2Hz)',
    desc: '어제 쇼핑 쇼츠 v2 와 같은 목소리 톤'
  }
];

/* ------------------------------------------------------------------ */
/* Edge TTS 프로토콜 상수                                               */
/* ------------------------------------------------------------------ */

const TRUSTED_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const WS_HOST = 'speech.platform.bing.com';
const WS_PATH = '/consumer/speech/synthesize/readaloud/edge/v1';
const SEC_MS_GEC_VERSION = '2-143.0.3650.75';
const CHROMIUM_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0';

function nowStamp() {
  const d = new Date();
  const p = (n) => ('0' + n).slice(-2);
  return (
    d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + 'T' +
    p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds()) + 'Z'
  );
}

/* ------------------------------------------------------------------ */
/* 최소 WebSocket 클라이언트 (텍스트/바이너리 프레임 · 핑 · 조각)          */
/* ------------------------------------------------------------------ */

function wsFrame(payload, opcode) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const len = data.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(6);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | len;
    crypto.randomBytes(4).copy(header, 2);
  } else if (len < 65536) {
    header = Buffer.alloc(8);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
    crypto.randomBytes(4).copy(header, 4);
  } else {
    header = Buffer.alloc(14);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
    crypto.randomBytes(4).copy(header, 10);
  }
  const mask = header.slice(header.length - 4);
  const body = Buffer.alloc(len);
  for (let i = 0; i < len; i++) body[i] = data[i] ^ mask[i & 3];
  return Buffer.concat([header, body]);
}

/* Edge TTS WebSocket 세션 */
function edgeSession({ voice, text, rate, pitch, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const url =
      'wss://' + WS_HOST + WS_PATH +
      '?TrustedClientToken=' + TRUSTED_TOKEN +
      '&Sec-MS-GEC=' + secMsGec() +
      '&Sec-MS-GEC-Version=' + encodeURIComponent(SEC_MS_GEC_VERSION) +
      '&ConnectionId=' + crypto.randomUUID().replace(/-/g, '');

    const req = https.request({
      host: WS_HOST,
      path: WS_PATH + url.slice(url.indexOf('?')),
      method: 'GET',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'),
        'User-Agent': CHROMIUM_UA,
        Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
        Pragma: 'no-cache',
        'Cache-Control': 'no-cache',
        'Accept-Encoding': 'gzip, deflate, br, zstd',
        'Accept-Language': 'en-US,en;q=0.9',
        'Sec-CH-UA': '"Not;A Brand";v="99", "Microsoft Edge";v="143", "Chromium";v="143"',
        'Sec-CH-UA-Mobile': '?0',
        Cookie: 'muid=' + crypto.randomBytes(16).toString('hex').toUpperCase() + ';'
      }
    });

    let settled = false;
    const done = (err, buf) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { req.destroy(); } catch (e) {}
      if (err) reject(err); else resolve(buf);
    };
    const timer = setTimeout(() => done(new Error('edge_timeout')), timeoutMs || 20000);

    req.on('error', (e) => done(new Error('edge_socket:' + (e && e.message))));
    req.on('response', (res) => done(new Error('edge_handshake_' + res.statusCode)));

    req.on('upgrade', (res, socket, head) => {
      let chunkBuf = Buffer.alloc(0);
      const audio = [];
      let pending = null;      /* 조각(fragment) 이어붙이기 */
      let pendingOp = 0;

      const send = (payload, opcode) => {
        try { socket.write(wsFrame(payload, opcode)); } catch (e) { done(new Error('edge_write:' + e.message)); }
      };

      const onMessage = (data, opcode) => {
        if (opcode === 0x1) {
          const txt = data.toString('utf8');
          if (/Path:\s*turn\.end/i.test(txt)) {
            done(null, Buffer.concat(audio));
          }
          return;
        }
        if (opcode === 0x2) {
          if (data.length < 2) return;
          const headerLen = data.readUInt16BE(0);
          if (data.length < 2 + headerLen) return;
          const header = data.slice(2, 2 + headerLen).toString('utf8');
          if (/Path:\s*audio/i.test(header)) audio.push(data.slice(2 + headerLen));
        }
      };

      const parse = () => {
        while (chunkBuf.length >= 2) {
          const b0 = chunkBuf[0], b1 = chunkBuf[1];
          const fin = (b0 & 0x80) !== 0;
          const opcode = b0 & 0x0f;
          const masked = (b1 & 0x80) !== 0;
          let len = b1 & 0x7f;
          let off = 2;
          if (len === 126) {
            if (chunkBuf.length < 4) return;
            len = chunkBuf.readUInt16BE(2);
            off = 4;
          } else if (len === 127) {
            if (chunkBuf.length < 10) return;
            len = Number(chunkBuf.readBigUInt64BE(2));
            off = 10;
          }
          let maskKey = null;
          if (masked) {
            if (chunkBuf.length < off + 4) return;
            maskKey = chunkBuf.slice(off, off + 4);
            off += 4;
          }
          if (chunkBuf.length < off + len) return;
          let payload = chunkBuf.slice(off, off + len);
          if (maskKey) {
            const un = Buffer.alloc(len);
            for (let i = 0; i < len; i++) un[i] = payload[i] ^ maskKey[i & 3];
            payload = un;
          }
          chunkBuf = chunkBuf.slice(off + len);
          if (opcode === 0x8) { done(new Error('edge_closed')); return; }
          if (opcode === 0x9) { send(payload, 0xa); continue; }   /* ping → pong */
          if (opcode === 0xa) continue;
          if (opcode === 0x0) {                                   /* continuation */
            if (pending) pending.push(payload);
            if (fin && pending) {
              const full = Buffer.concat(pending);
              const op = pendingOp;
              pending = null; pendingOp = 0;
              onMessage(full, op);
            }
            continue;
          }
          if (!fin) { pending = [payload]; pendingOp = opcode; continue; }
          onMessage(payload, opcode);
        }
      };

      socket.on('data', (d) => {
        chunkBuf = Buffer.concat([chunkBuf, d]);
        try { parse(); } catch (e) { done(new Error('edge_parse:' + e.message)); }
      });
      socket.on('error', (e) => done(new Error('edge_stream:' + (e && e.message))));
      socket.on('close', () => done(new Error('edge_stream_closed')));
      if (head && head.length) { chunkBuf = Buffer.concat([chunkBuf, head]); try { parse(); } catch (e) {} }

      /* 1) speech.config */
      const cfg =
        'X-Timestamp:' + nowStamp() + '\r\n' +
        'Content-Type:application/json; charset=utf-8\r\n' +
        'Path:speech.config\r\n\r\n' +
        JSON.stringify({
          context: {
            synthesis: {
              audio: {
                metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' },
                outputFormat: 'audio-24khz-48kbitrate-mono-mp3'
              }
            }
          }
        });
      send(cfg, 0x1);

      /* 2) ssml */
      const safe = String(text)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
      const ssml =
        "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='ko-KR'>" +
        "<voice name='" + voice + "'><prosody pitch='" + (pitch || '+0Hz') +
        "' rate='" + (rate || '+0%') + "' volume='+0%'>" + safe + '</prosody></voice></speak>';
      const msg =
        'X-RequestId:' + crypto.randomUUID().replace(/-/g, '') + '\r\n' +
        'Content-Type:application/ssml+xml\r\n' +
        'X-Timestamp:' + nowStamp() + '\r\n' +
        'Path:ssml\r\n\r\n' + ssml;
      send(msg, 0x1);
    });
    req.end();
  });
}

/* ------------------------------------------------------------------ */
/* Google TTS (하위 호환 — eBook 등 기존 호출)                          */
/* ------------------------------------------------------------------ */

const GOOGLE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

function googleTts(lang, text, speed) {
  const speedQ = speed < 0.999 ? '&ttsspeed=' + speed.toFixed(2) : '';
  const target =
    'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=' + lang +
    '&q=' + encodeURIComponent(text) + speedQ;
  return new Promise((resolve, reject) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    const https2 = require('https');
    const req = https2.get(target, {
      headers: {
        'User-Agent': GOOGLE_UA,
        Accept: 'audio/mpeg,audio/*;q=0.9,*/*;q=0.8',
        'Accept-Language': lang === 'en' ? 'en-US,en;q=0.9' : 'ko-KR,ko;q=0.9',
        Referer: 'https://translate.google.com/'
      }
    }, (res) => {
      if (res.statusCode !== 200) {
        clearTimeout(timer);
        res.resume();
        return reject(new Error('upstream_' + res.statusCode));
      }
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => { clearTimeout(timer); resolve(Buffer.concat(parts)); });
    });
    req.on('error', (e) => { clearTimeout(timer); reject(e); });
    ctl.signal.addEventListener('abort', () => { try { req.destroy(); } catch (e) {} });
  });
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* 🇰🇷 한국어 발음 교정 (음성 요청 텍스트 전용)                          */
/* ------------------------------------------------------------------ */
/* '얇'의 겹받침(ㄼ)을 성우가 'ㅇ'으로 흘려 '얇은'을 '야른'으로 읽던 문제(2026-12-02 사용자 제보).
   화면 자막·대본은 그대로 두고, 실제로 성우에게 보내는 문장만 표준 발음대로 적는다.
   · 두 글자 → 두 글자 치환이라 글자 수·단어 타임스탬프가 그대로다(자막-음성 싱크 불변).
   · '얇은지'·'얇아서'처럼 긴 형태를 먼저 바꿔야 '얇은' 규칙이 앞을 먹지 않는다.
   · 표준 발음: 얇다[얄따] 얇고[얄꼬] 얇지[얄찌] 얇게[얄께] 얇은[얄븐] 얇아[얄바] 얇음[얄븜] 얇네[얄레] */
const KO_PRONOUNCE = [
  ['얇은지', '얄븐지'],
  ['얇은', '얄븐'],
  ['얇아서', '얄바서'],
  ['얇아', '얄바'],
  ['얇고', '얄꼬'],
  ['얇게', '얄께'],
  ['얇지', '얄찌'],
  ['얇다', '얄따'],
  ['얇네', '얄레'],
  ['얇음', '얄븜']
];
/* '얇'이 들어 있는 글자 수 = 교정한 음절 수 (응답 헤더 X-TTS-Pron 으로 남긴다) */
function koPronCount(text) {
  const m = String(text == null ? '' : text).match(/얇/g);
  return m ? m.length : 0;
}
function koTtsPronounce(text) {
  let out = String(text == null ? '' : text);
  for (let i = 0; i < KO_PRONOUNCE.length; i++) {
    const from = KO_PRONOUNCE[i][0];
    if (out.indexOf(from) < 0) continue;
    out = out.split(from).join(KO_PRONOUNCE[i][1]);
  }
  return out;
}

function cors(res, methods) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', methods || 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function sendJson(res, code, body) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  cors(res);
  res.end(JSON.stringify(body));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms | 0)));
}

function sendMp3(res, buf) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Content-Length', String(buf.length));
  res.setHeader('Cache-Control', 'public, max-age=86400');
  cors(res);
  res.end(buf);
}

function normRate(v, legacySpeed) {
  if (v == null || v === '') {
    if (legacySpeed == null) return '+0%';
    const pct = Math.round((legacySpeed - 1) * 100);
    return (pct >= 0 ? '+' : '') + pct + '%';
  }
  const s = String(v).trim();
  if (/%$/.test(s)) return s;
  const n = Number(s);
  if (isFinite(n)) {
    const pct = Math.round((n - 1) * 100);
    return (pct >= 0 ? '+' : '') + pct + '%';
  }
  return '+0%';
}

function normPitch(v) {
  if (v == null || v === '') return '+0Hz';
  const s = String(v).trim();
  if (/hz$/i.test(s)) return s;
  const n = Number(s);
  if (isFinite(n)) return (n >= 0 ? '+' : '') + n + 'Hz';
  return '+0Hz';
}

function knownVoice(id) {
  for (let i = 0; i < KO_VOICES.length; i++) if (KO_VOICES[i].id === id) return KO_VOICES[i];
  return null;
}

const MAX_BODY_BYTES = 200000;

/* 본문 문자열 → 객체 (JSON 이 아니면 빈 객체) */
function parseBodyRaw(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return {};
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch (e) {
    return {};
  }
}

function bytesToText(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  try { return Buffer.from(v).toString('utf8'); } catch (e) { return ''; }
}

/**
 * 📥 요청 본문 읽기 — Vercel(Node IncomingMessage)과 Cloudflare Worker(fox-api) 둘 다에서
 *    반드시 '끝나는' Promise 를 돌려줘야 한다.
 *
 * 2026-12-07 실측: fox-api 의 Req(cf-worker/src/worker.cjs)는 on('data')/on('end') 를 흉내만 내고
 * (빈 함수, 이벤트를 쏘지 않음) Symbol.asyncIterator 만 실제로 구현한다. 예전 구현은 이벤트만
 * 기다려서 POST /api/tts 의 Promise 가 영원히 pending 으로 남았고, 워커 호출이 그대로 죽어
 * HTTP 500 (Cloudflare error code: 1101) 이 났다. 스튜디오 v2 웹 영상 생성기의 6컷 음성이
 * 전부 실패한 원인이다.
 *
 * → 읽는 순서
 *   ① 플랫폼이 미리 파싱해 둔 req.body (Vercel)
 *   ② 버퍼로 이미 받아 둔 본문 (Worker 의 req._body = Uint8Array, req.rawBody)
 *   ③ 비동기 반복자 for await (Node 18+/Vercel·Worker 공통)
 *   ④ 이벤트(data/end) — on() 이 실제로 이벤트를 쏘는 구현에서만 쓰이는 마지막 안전망
 */
async function readBody(req) {
  if (!req) return {};
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return parseBodyRaw(req.body);

  const pre = req._body != null ? req._body : req.rawBody;
  if (pre != null && typeof pre === 'string') {
    if (pre.trim()) return parseBodyRaw(pre);
  } else if (pre != null && typeof pre.length === 'number') {
    if (pre.length > MAX_BODY_BYTES) return {};
    const text = bytesToText(pre);
    if (text.trim()) return parseBodyRaw(text);
  }

  if (typeof req[Symbol.asyncIterator] === 'function') {
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        if (chunk == null) continue;
        size += typeof chunk === 'string' ? chunk.length : (chunk.length || 0);
        if (size > MAX_BODY_BYTES) return {};
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk));
      }
      return parseBodyRaw(Buffer.concat(chunks).toString('utf8'));
    } catch (e) {
      return {};
    }
  }

  return await new Promise((resolve) => {
    let raw = '';
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve(parseBodyRaw(raw));
    };
    req.on('data', (d) => {
      raw += bytesToText(d);
      if (raw.length > MAX_BODY_BYTES) {
        try { req.destroy(); } catch (e) { /* noop */ }
        finish();
      }
    });
    req.on('end', finish);
    req.on('error', finish);
  });
}

/* ------------------------------------------------------------------ */
/* handler                                                             */
/* ------------------------------------------------------------------ */

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    cors(res);
    return res.end();
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    return sendJson(res, 405, { ok: false, reason: 'method_not_allowed' });
  }

  const url = new URL(req.url, 'http://localhost');
  const q = url.searchParams;

  /* ---------- 1) 성우 목록 ---------- */
  if (q.get('voices') || q.get('list')) {
    const elOn = !!elevenKey();
    const elv = ELEVEN_VOICES[ELEVEN_DEFAULT];
    return sendJson(res, 200, {
      ok: true,
      engine: 'edge',
      updated: '2026-11-30',
      note: '키 없이 무제한 · 마이크로소프트 Edge 신경망 성우(ko-KR) — 2026-11-30 재실측분(선히·인준)',
      eleven: {
        available: elOn,
        model: ELEVEN_MODEL,
        defaultVoice: ELEVEN_DEFAULT,
        note: elOn
          ? '서버 키(ELEVENLABS_API_KEY)로 고음질 합성 — 무료 한도(월 1만자)를 넘으면 다른 성우로 바꾸지 않고 402 로 알린다.'
          : 'ELEVENLABS_API_KEY 가 설정되지 않아 지금은 쓸 수 없습니다.'
      },
      voices: KO_VOICES.map((v) => ({
        id: v.id, name: v.name, gender: v.gender, locale: v.locale,
        engine: 'edge', desc: v.desc, tags: v.tags
      })).concat([{
        id: 'eleven:' + ELEVEN_DEFAULT,
        name: '🎙️ ElevenLabs · 고음질 (한도 주의)',
        gender: '-', locale: 'multi', engine: 'eleven',
        desc: elv.name + ' · 서버 키 합성 · 월 1만자 무료 한도',
        tags: ['고음질', '한도 주의'],
        available: elOn, reason: elOn ? '' : 'elevenlabs_key_missing'
      }]),
      presets: PRESETS.map((p) => ({
        id: p.id, voice: p.voice, rate: p.rate, pitch: p.pitch,
        name: p.name, desc: p.desc, engine: 'edge'
      }))
    });
  }

  /* ---------- 요청 파라미터 ---------- */
  let text = '';
  let voice = '';
  let rate = '';
  let pitch = '';
  let lang = '';
  let speed = null;

  if (req.method === 'POST') {
    const body = await readBody(req);
    text = String(body.text || body.q || '');
    voice = String(body.voice || body.voiceId || '');
    rate = body.rate == null ? '' : String(body.rate);
    pitch = body.pitch == null ? '' : String(body.pitch);
    lang = String(body.lang || '');
    if (body.speed != null) speed = Number(body.speed);
  } else {
    text = String(q.get('text') || q.get('q') || '');
    voice = String(q.get('voice') || '');
    rate = q.get('rate') == null ? '' : String(q.get('rate'));
    pitch = q.get('pitch') == null ? '' : String(q.get('pitch'));
    lang = String(q.get('lang') || '');
    if (q.get('speed') != null) speed = Number(q.get('speed'));
  }

  text = text.replace(/\s+/g, ' ').trim();
  if (!text) return sendJson(res, 400, { ok: false, reason: 'missing_text' });
  /* 🇰🇷 발음 교정 — '얇은'을 '야른'으로 읽지 않게 성우에게 보내는 문장만 바꾼다(자막은 원문 그대로) */
  const pronHits = koPronCount(text);
  if (pronHits) {
    text = koTtsPronounce(text);
    res.setHeader('X-TTS-Pron', String(pronHits));
  }

  /* ---------- 3) 예전 호출(voice 없음 + lang) → Google TTS 그대로 ---------- */
  if (!voice && lang) {
    const lg = String(lang).toLowerCase().indexOf('en') === 0 ? 'en' : 'ko';
    const small = text.slice(0, 120);
    const sp = isFinite(speed) && speed > 0 ? Math.min(1, Math.max(0.5, speed)) : 1;
    try {
      const buf = await googleTts(lg, small, sp);
      if (!buf || buf.length < 500) return sendJson(res, 502, { ok: false, reason: 'empty_audio' });
      return sendMp3(res, buf);
    } catch (e) {
      return sendJson(res, 502, { ok: false, reason: 'upstream_error', message: String((e && e.message) || e) });
    }
  }

  /* ---------- 2-a) ElevenLabs (서버 키) ---------- */
  if (/^eleven:/i.test(voice)) {
    const elFail = (code, reason, message, extra) => {
      res.setHeader('X-TTS-Engine', 'eleven');
      res.setHeader('X-TTS-No-Fallback', '1');
      return sendJson(res, code, Object.assign({
        ok: false, reason: reason, message: message, voice: voice
      }, extra || {}));
    };
    const apiKey = elevenKey();
    if (!apiKey) {
      return elFail(503, 'elevenlabs_key_missing',
        '서버에 ELEVENLABS_API_KEY 가 없어 ElevenLabs 성우를 쓸 수 없습니다 — 인준/선히(무료)로 바꿔 생성해 주세요.');
    }
    const meta = elevenVoice(voice);
    if (!meta) {
      return sendJson(res, 400, { ok: false, reason: 'unsupported_voice', voice: voice });
    }
    const elCut = text.slice(0, MAX_LEN);
    const elStart = Date.now();
    try {
      const buf = await elevenTts({ apiKey: apiKey, voiceId: meta.id, text: elCut, timeoutMs: 45000 });
      if (!buf || buf.length < 800) {
        throw Object.assign(new Error('empty_audio'), { status: 0 });
      }
      res.setHeader('X-TTS-Voice', 'eleven:' + meta.key);
      res.setHeader('X-TTS-Engine', 'eleven');
      res.setHeader('X-TTS-Chars', String(Array.from(elCut).length));
      res.setHeader('X-TTS-Ms', String(Date.now() - elStart));
      return sendMp3(res, buf);
    } catch (e) {
      /* ⚠️ 성우 섞임 금지 — ElevenLabs 가 실패해도 Edge/Google 로 바꿔치기하지 않는다. */
      const reason = elevenReason(e);
      const code = reason === 'elevenlabs_quota_exceeded' ? 402 : 503;
      const message = reason === 'elevenlabs_quota_exceeded'
        ? 'ElevenLabs 무료 한도(월 1만자)를 다 썼거나 요청이 너무 잦습니다 — 인준/선히(무료)로 바꿔 생성해 주세요.'
        : reason === 'elevenlabs_auth_failed'
          ? 'ElevenLabs 서버 키가 거부되었습니다 — 키를 확인하거나 인준/선히(무료)로 생성해 주세요.'
          : 'ElevenLabs 합성이 실패했습니다(일시 오류) — 인준/선히(무료)로 바꿔 생성해 주세요.';
      return elFail(code, reason, message, {
        attempts: [{ error: String((e && e.message) || e).slice(0, 160) }],
        ms: Date.now() - elStart
      });
    }
  }

  /* ---------- 2) Edge TTS ---------- */
  const vid = voice || 'ko-KR-SunHiNeural';
  if (!/^ko-KR-[A-Za-z]+Neural$/.test(vid)) {
    return sendJson(res, 400, { ok: false, reason: 'unsupported_voice', voice: vid });
  }
  const meta = knownVoice(vid);
  if (!meta && !/^ko-KR-/.test(vid)) {
    return sendJson(res, 400, { ok: false, reason: 'unsupported_voice', voice: vid });
  }

  const cut = text.slice(0, MAX_LEN);
  /* Edge TTS 는 한 번에 대략 3,000자까지 안정적이지만 응답 지연을 줄이려 2,000자로 자른다

     🎙 2026-11-30 — 성우 섞임 차단
     예전에는 Edge 합성이 한 번 실패하면 조용히 구글 번역기 목소리(googleTts)로
     바꿔치기해서 200 으로 내려보냈다. 그래서 쇼츠 한 컷만 갑자기 다른 성우가 됐다.
     이제는 ① 같은 성우로 짧게 쉬며 최대 2회 더 시도하고
              ② 그래도 실패하면 **다른 목소리로 바꾸지 않고** 503 으로 실패를 알린다.
     (voice 없이 lang 만 온 구형 eBook 호출만 위쪽에서 예전처럼 Google TTS 를 쓴다) */
  const startedAt = Date.now();
  /* 긴 글(수백 자 이상)은 합성이 느릴 수 있어 1회 시도만 넉넉히 준다(합계 47초 < maxDuration 60초) */
  const firstTimeout = cut.length > 800 ? 22000 : 12000;
  const ATTEMPT_TIMEOUTS = [firstTimeout, 12000, 12000];   /* 1회 + 재시도 2회 */
  const RETRY_DELAYS = [350, 700];
  const rateQ = normRate(rate, speed);
  const pitchQ = normPitch(pitch);
  const attempts = [];
  let buf = null;
  let lastMsg = '';

  for (let attempt = 0; attempt < ATTEMPT_TIMEOUTS.length; attempt++) {
    if (attempt > 0) await sleep(RETRY_DELAYS[attempt - 1] || 700);
    try {
      const got = await edgeSession({
        voice: vid,
        text: cut,
        rate: rateQ,
        pitch: pitchQ,
        timeoutMs: ATTEMPT_TIMEOUTS[attempt]
      });
      if (got && got.length >= 800) { buf = got; break; }
      lastMsg = 'empty_audio';
      attempts.push({ attempt: attempt + 1, error: 'empty_audio', bytes: got ? got.length : 0 });
    } catch (e) {
      lastMsg = String((e && e.message) || e);
      attempts.push({ attempt: attempt + 1, error: lastMsg.slice(0, 160) });
    }
  }

  if (buf) {
    res.setHeader('X-TTS-Voice', vid);
    res.setHeader('X-TTS-Chars', String(Array.from(cut).length));
    res.setHeader('X-TTS-Tries', String(attempts.length + 1));
    res.setHeader('X-TTS-Ms', String(Date.now() - startedAt));
    return sendMp3(res, buf);
  }

  /* 재시도까지 실패 — 절대 다른 성우(구글 번역기)로 섞지 않는다. 클라이언트가 어느 컷이
     실패했는지 알 수 있도록 503 + 시도 내역을 돌려준다. */
  res.setHeader('X-TTS-Tries', String(attempts.length));
  res.setHeader('X-TTS-No-Fallback', '1');
  if (process.env.TTS_DEBUG) res.setHeader('X-TTS-Err', encodeURIComponent(lastMsg).slice(0, 300));
  return sendJson(res, 503, {
    ok: false,
    reason: 'edge_unavailable',
    message: '성우(Edge TTS) 합성이 ' + attempts.length + '회 모두 실패했습니다 — 다른 목소리로 바꾸지 않았습니다.',
    voice: vid,
    attempts,
    ms: Date.now() - startedAt
  });
};

module.exports.KO_VOICES = KO_VOICES;
module.exports.ELEVEN_VOICES = ELEVEN_VOICES;
/* 회귀 테스트용 — Worker(Req)와 Node(IncomingMessage) 본문 읽기 경로를 직접 검사한다. */
module.exports.__readBody = readBody;

/* 🛡️ 2026-11-27: 예기치 못한 예외가 500(빈 응답)으로 나가지 않도록 핸들러를 감싼다.
 *    · 프론트는 ok:false + reason:'internal_error' 를 받고 직전 값을 유지한다.
 *    · 테스트용으로 붙인 module.exports 속성은 그대로 보존한다. */
(function () {
  const __http = require('../lib/http');
  const __h = module.exports;
  if (typeof __h === 'function' && !__h.__guarded) {
    const __wrapped = __http.safeHandler(__h, { label: 'tts' });
    Object.assign(__wrapped, __h);
    __wrapped.__guarded = true;
    module.exports = __wrapped;
  }
})();
