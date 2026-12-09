'use strict';
/* ============================================================================
   ☁️ fox-api — Vercel(sd_live/api) 핸들러를 Cloudflare Workers 로 그대로 싣는 어댑터
   ----------------------------------------------------------------------------
   · 원본 코드는 sd_live/api/*.js (Vercel Node 함수, 증분 수정 없음) 를 esbuild 로
     번들해 그대로 호출한다. 여기서는 (req,res) 인터페이스만 흉내 낸다.
   · 라우팅은 vercel.json 의 rewrites 와 같은 규칙을 쓴다.
   · CORS 는 허용된 요청 오리진만 돌려주고(2026-12-06 오리진 잠금), GET 응답은 Cache API 로 s-maxage 만큼
     엣지 캐시한다(무료 10ms CPU 보호 + KIS 호출 절감).
   ========================================================================== */

const stockLive = require('../../api/stock-live.js');
const stockChart = require('../../api/stock-chart.js');
const tabsLive = require('../../api/tabs-live.js');
const stockTrend = require('../../api/stock-trend.js');
const indexChart = require('../../api/index-chart.js');
const dartLive = require('../../api/dart-live.js');
const econCalendar = require('../../api/econ-calendar.js');
const macroLive = require('../../api/macro-live.js');
const liveBriefing = require('../../api/live-briefing.js');
const contentAi = require('../../api/content-ai.js');
const ttsApi = require('../../api/tts.js');
const picksSearch = require('../../api/picks-search.js');
/* 🌍 글로벌 이슈 레이더 (2026-12-08) — 무료 공개 RSS → 국내 섹터 태그.
   Vercel 12함수 한도를 넘기지 않게 api/ 가 아니라 lib/ 에 둔다. */
const globalRadar = require('../../lib/global-radar.js');
/* 🖼️ 폭스 썸네일·공유카드 (2026-12-09) — 기존 기능은 그대로 두고 새 엔드포인트만 추가.
   무료 플랜 CPU·번들 한도 때문에 래스터(PNG)는 브라우저 캔버스가 맡고, 서버는 SVG 를 돌려준다. */
const ogCard = require('../../lib/og-card.js');
/* 🔋 호출 1회 단위 subrequest 계량(AsyncLocalStorage) — 2026-12-07 */
const subreq = require('./subreq.mjs');

const pick = (m) => (m && typeof m === 'object' && typeof m.default === 'function' ? m.default : m);

const HANDLERS = {
  'stock-live': pick(stockLive),
  'stock-chart': pick(stockChart),
  'tabs-live': pick(tabsLive),
  'stock-trend': pick(stockTrend),
  'index-chart': pick(indexChart),
  'dart-live': pick(dartLive),
  'econ-calendar': pick(econCalendar),
  'macro-live': pick(macroLive),
  breadth: pick(macroLive),
  'live-briefing': pick(liveBriefing),
  'content-ai': pick(contentAi),
  'company-task': pick(contentAi),
  'youtube-search': pick(contentAi),
  tts: pick(ttsApi),
  'picks-search': pick(picksSearch),
  'global-radar': pick(globalRadar),
  'og-card': pick(ogCard),
};

/* ---------------------------- 오리진 잠금 (2026-12-06) ----------------------------
   공개 API 를 '우리 화면'에서만 쓸 수 있게 한다. 남의 사이트가 fox-api 를 자기 백엔드처럼
   붙여 쓰는 것을 막는 것이 목적이다.
   · Origin 이 있으면 화이트리스트만 통과 (없는 외부 도메인은 403, ACAO 없음)
   · Origin 이 없으면 서버-투-서버(GitHub Actions·Python·텔레그램)로 보고 통과
     단, Referer 가 외부 도메인으로 명시되면 브라우저 요청이므로 차단
   · CORS 는 '*' 대신 요청 오리진을 그대로 돌려준다(다른 오리진이 응답을 읽지 못하게). */
const ALLOWED_ORIGINS = [
  /^https:\/\/hwen21c-tech\.github\.io$/i,
  /^https:\/\/foxsignal-app\.pages\.dev$/i,
  /^https:\/\/([a-z0-9-]+\.)*foxsignal-app\.pages\.dev$/i,
  /* 2026-12-08 — 개인·아이들 앱 9종을 각자 Cloudflare Pages 프로젝트로 이관하며 추가.
     (pokemon-math-kids·pokemon-lang-kids·global-lang-academy·grammar-worksheet·work-dashboard·
      yeonolang-office·emoticon-studio-pro·shorts-studio-pro·aura-studio-pro) */
  /^https:\/\/fox-math-kids\.pages\.dev$/i,
  /^https:\/\/fox-lang-kids\.pages\.dev$/i,
  /^https:\/\/fox-global-lang\.pages\.dev$/i,
  /^https:\/\/fox-grammar\.pages\.dev$/i,
  /^https:\/\/fox-work\.pages\.dev$/i,
  /^https:\/\/fox-office\.pages\.dev$/i,
  /^https:\/\/fox-emoticon\.pages\.dev$/i,
  /^https:\/\/fox-shorts\.pages\.dev$/i,
  /^https:\/\/fox-aura\.pages\.dev$/i,
  /* 2026-12-08 — 쇼츠·이모티콘·AURA 3종을 fox-studio 한 프로젝트의 하위 경로(/shorts·/emoticon·/aura)로 통합 */
  /^https:\/\/fox-studio\.pages\.dev$/i,
  /^https:\/\/stock-dashboard-live(-[a-z0-9-]+)?\.vercel\.app$/i,
  /^http:\/\/localhost(:\d{1,5})?$/i,
  /^http:\/\/127\.0\.0\.1(:\d{1,5})?$/i,
];

function originAllowed(origin) {
  if (!origin) return false;
  const o = String(origin).trim();
  if (!o || o === 'null') return false;
  for (const re of ALLOWED_ORIGINS) if (re.test(o)) return true;
  return false;
}

function originOfReferer(ref) {
  try { return new URL(ref).origin; } catch (e) { return ''; }
}

/* { allowed, origin(돌려줄 ACAO 값), blockedBy } */
function checkOrigin(request) {
  const origin = request.headers.get('origin');
  if (origin) {
    return originAllowed(origin)
      ? { allowed: true, origin }
      : { allowed: false, origin: null, blockedBy: 'origin', seen: origin };
  }
  const ref = request.headers.get('referer');
  if (ref) {
    const o = originOfReferer(ref);
    if (o && originAllowed(o)) return { allowed: true, origin: null };
    return { allowed: false, origin: null, blockedBy: 'referer', seen: o || String(ref).slice(0, 120) };
  }
  return { allowed: true, origin: null }; /* 서버-투-서버 */
}

function corsFor(origin) {
  const h = {
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, xi-api-key',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
  if (origin) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

/* 응답 헤더에 오리진별 CORS 를 '덮어' 쓴다 — 핸들러가 ACAO '*' 를 넣어도 무력화. */
function applyCors(headers, cors) {
  headers.delete('access-control-allow-origin');
  if (cors['Access-Control-Allow-Origin']) headers.set('Access-Control-Allow-Origin', cors['Access-Control-Allow-Origin']);
  for (const k of Object.keys(cors)) if (k !== 'Access-Control-Allow-Origin') headers.set(k, cors[k]);
  return headers;
}

function withCors(res, cors) {
  const headers = applyCors(new Headers(res.headers), cors || corsFor(null));
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/* ------------------------------- 요청 어댑터 ------------------------------- */
class Req {
  constructor(request, url, body) {
    this.method = request.method;
    this.url = url.pathname + url.search;
    this.headers = {};
    for (const [k, v] of request.headers) this.headers[k.toLowerCase()] = v;
    this.headers.host = url.host;
    this.body = undefined;
    this.query = {};
    for (const [k, v] of url.searchParams) this.query[k] = v;
    this._body = body || new Uint8Array(0);
    this.socket = { remoteAddress: request.headers.get('cf-connecting-ip') || '' };
  }
  destroy() {}
  on() {
    return this;
  }
  once() {
    return this;
  }
  resume() {}
  async *[Symbol.asyncIterator]() {
    const b = this._body;
    if (!b || !b.length) return;
    const CHUNK = 64 * 1024;
    for (let i = 0; i < b.length; i += CHUNK) yield b.subarray(i, Math.min(i + CHUNK, b.length));
  }
}

class Res {
  constructor() {
    this.statusCode = 200;
    this.headersSent = false;
    this._headers = new Map();
    this._body = [];
    this._ended = false;
  }
  setHeader(k, v) {
    this._headers.set(String(k).toLowerCase(), { k: String(k), v: v === undefined || v === null ? '' : String(v) });
  }
  getHeader(k) {
    const e = this._headers.get(String(k).toLowerCase());
    return e ? e.v : undefined;
  }
  removeHeader(k) {
    this._headers.delete(String(k).toLowerCase());
  }
  writeHead(code, headers) {
    this.statusCode = code;
    if (headers) for (const k of Object.keys(headers)) this.setHeader(k, headers[k]);
    return this;
  }
  write(chunk) {
    if (chunk !== undefined && chunk !== null) this._body.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    return true;
  }
  end(chunk) {
    if (chunk !== undefined && chunk !== null) this.write(chunk);
    this._ended = true;
    this.headersSent = true;
    return this;
  }
  on() {
    return this;
  }
  once() {
    return this;
  }
  flushHeaders() {}
  toResponse(cors) {
    const headers = new Headers();
    let contentType = '';
    for (const { k, v } of this._headers.values()) {
      headers.set(k, v);
      if (k.toLowerCase() === 'content-type') contentType = v;
    }
    applyCors(headers, cors || corsFor(null));
    const parts = this._body;
    let body;
    if (!parts.length) body = new Uint8Array(0);
    else if (parts.length === 1) body = parts[0];
    else body = Buffer.concat(parts);
    if (body && body.length && !contentType) headers.set('Content-Type', 'application/json; charset=utf-8');
    return new Response(body && body.length ? body : null, { status: this.statusCode || 200, headers });
  }
}

/* ------------------------- 데이터 스냅샷 런타임 갱신 -------------------------
   Vercel 은 데이터 JSON 이 커밋될 때마다 재배포해 늘 최신이었다.
   워커는 빌드 시점 스냅샷을 번들하므로, 저장소의 공개 raw 에서 주기적으로 다시 받아
   '번들된 객체를 제자리에서' 갱신한다(핸들러의 require() 가 같은 객체를 계속 본다).
   · 갱신은 응답을 보낸 뒤(waitUntil)에 하므로 화면 지연이 없다.
   · 15분에 한 번, 인스턴스 단위. 실패하면 기존 스냅샷을 그대로 쓴다. */
const DATA_RAW = 'https://raw.githubusercontent.com/hwen21c-tech/stock-dashboard-live/main/public/data/';
const DATA_TTL_MS = 15 * 60 * 1000;
/* 🛡️ 2026-12-07 — 한 번에 12개 JSON 을 다 받으면 그 호출의 subrequest 예산(무료 50)을 12개나 먹는다.
   그 호출이 tabs-live 처럼 무거운 경로면 뒤쪽 조회가 'Too many subrequests' 로 죽는다.
   → 한 호출당 최대 2개만, 순번을 돌려 가며 갱신한다(12개면 6회 호출에 한 바퀴). */
const REFRESH_PER_RUN = 2;
let dataRefreshedAt = 0;
let dataRefreshCursor = 0;

function refreshDataSnapshots(ctx) {
  const reg = globalThis.__FOX_DATA__;
  if (!reg || !Array.isArray(reg.list) || !reg.list.length) return;
  const now = Date.now();
  if (now - dataRefreshedAt < DATA_TTL_MS / 6) return;
  dataRefreshedAt = now;
  const list = reg.list;
  const picked = [];
  for (let i = 0; i < Math.min(REFRESH_PER_RUN, list.length); i += 1) {
    picked.push(list[dataRefreshCursor % list.length]);
    dataRefreshCursor += 1;
  }
  ctx.waitUntil((async () => {
    let updated = 0;
    await Promise.all(picked.map(async (entry) => {
      try {
        const res = await fetch(DATA_RAW + entry.name + '?v=' + Math.floor(Date.now() / 60000), { cf: { cacheTtl: 60, cacheEverything: true }, headers: { Accept: 'application/json' } });
        if (!res.ok) return;
        const fresh = await res.json();
        if (!fresh || typeof fresh !== 'object' || Array.isArray(fresh)) return;
        const obj = entry.obj;
        if (!obj || typeof obj !== 'object') return;
        for (const k of Object.keys(obj)) if (!(k in fresh)) delete obj[k];
        Object.assign(obj, fresh);
        updated += 1;
      } catch (e) { /* 스냅샷 유지 */ }
    }));
    try { console.log('[fox-data] refreshed ' + updated + '/' + picked.length + ' (cursor ' + dataRefreshCursor + '/' + list.length + ')'); } catch (e) {}
  })());
}

/* -------------------------------- 캐시 ---------------------------------- */
function cacheSeconds(res) {
  const cc = res.headers.get('cache-control') || '';
  if (/no-store|no-cache|private/i.test(cc)) return 0;
  const m = cc.match(/s-maxage=(\d+)/) || cc.match(/max-age=(\d+)/);
  if (!m) return 0;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

const CACHE_ORIGIN = 'https://fox-api.hwen21c.workers.dev';
/* Workers 는 자기 스크립트 호스트를 fetch 하면 error 1042 로 막힌다.
   원본 코드 곳곳이 '자기 호스트'의 /api·/data 를 다시 부르므로,
   공개 오리진을 fox-live 프록시로 바꿔 내려 준다(프록시가 /api→이 워커, /data→Pages). */
const DEFAULT_PUBLIC_HOST = 'fox-live.hwen21c.workers.dev';

/* 🛡️ 캐시 키에서 '캐시 무력화용 찜'을 띄다 (2026-12-07)
   화면은 매번 바뀌는 `?_=<timestamp>` 를 붙여 부른다. 그대로 키에 쓰면 CDN 캐시가
   영원히 HIT 하지 못해 60초마다 새 Worker 호출이 생기고, 그 호출이 subrequest 50개를
   다시 쓰다가 뒤쪽 조회가 죽는다. 순수 타임스탬프 파라미터만 지우고,
   ?fresh=1 은 종전대로 캐시를 건너뛰다. */
const CACHE_BUSTER_PARAMS = ['_', '_t', '_ts', 'ts', 'cachebust', 'nocache'];
function cacheKeyFor(url) {
  const u = new URL(url.href);
  u.hash = '';
  for (const p of CACHE_BUSTER_PARAMS) u.searchParams.delete(p);
  return new Request(CACHE_ORIGIN + u.pathname + u.search, { method: 'GET' });
}

/* 내부 self-fetch 브리지 — workers.dev 의 다른 워커는 공개 fetch 로 부를 수 없다(1042).
   원본 코드의 fetch('https://<공개호스트>/...') 를 서비스 바인딩으로 돌려준다. */
/* 🛡️ subrequest 계량 (2026-12-07) — 무료 플랜은 Worker 호출 1회당 외부 요청 50개가 한도다.
   넘으면 뒤쪽 조회가 'Too many subrequests by single Worker invocation' 으로 통째로 죽는다.
   호출마다 쓴 개수를 응답 헤더 X-Fox-Subreq 로 남겨, 한도에 가까워지는 순간을 실측으로 잡는다. */
let SUBREQ_TOTAL = 0; // 인스턴스 누적(참고용·로그용)
/* 핸들러(진단 응답 timings)가 '이번 호출'에서 쓴 subrequest 수를 읽을 수 있게 노출한다.
   ⚠️ 2026-12-07 수리: 예전에는 인스턴스 누적값을 그대로 내줘서, 요청이 겹치면 그 값이
   계속 커져 예산 게이트가 영구히 0 이 됐다(침착해 0465·전략 일봉 미수신의 실제 원인).
   지금은 AsyncLocalStorage 로 호출마다 따로 센다. */
function exposeSubreqCounter() {
  globalThis.__FOX_SUBREQ_TOTAL__ = () => subreq.used();
}
function installFetchBridge(env) {
  exposeSubreqCounter();
  if (globalThis.__FOX_BRIDGE__ || !env || !env.FOX_PUBLIC) return;
  const host = env.FOX_PUBLIC_HOST || DEFAULT_PUBLIC_HOST;
  const orig = globalThis.fetch;
  globalThis.__FOX_BRIDGE__ = true;
  globalThis.fetch = function (input, init) {
    SUBREQ_TOTAL += 1;
    subreq.count();
    try {
      const u = typeof input === 'string' ? input : (input && input.url) || '';
      if (u.indexOf('https://' + host + '/') === 0) {
        return env.FOX_PUBLIC.fetch(new Request(u, init));
      }
    } catch (e) { /* 아래 원래 fetch 로 진행 */ }
    return orig(input, init);
  };
}

async function handle(request, env, ctx) {
  installFetchBridge(env);
  /* 이 호출의 subrequest 카운터를 따로 연다 — 처리 전체가 이 범위 안에서 돈다. */
  return subreq.runWithCounter(() => handleInner(request, env, ctx));
}

async function handleInner(request, env, ctx) {
  const subreqStart = SUBREQ_TOTAL;
  refreshDataSnapshots(ctx);
  const url = new URL(request.url);

  /* 오리진 잠금 — 남의 사이트 요청은 본문도 CORS 허용도 주지 않는다. */
  const gate = checkOrigin(request);
  const cors = corsFor(gate.origin);
  if (!gate.allowed) {
    return new Response(JSON.stringify({ ok: false, error: 'forbidden_origin' }), {
      status: 403,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Vary': 'Origin',
        'X-Fox-Blocked-Origin': String(gate.seen || '').slice(0, 120),
      },
    });
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors });
  }

  /* /data/* · /audio/* — Vercel 이 같이 서빙하던 정적 파일.
     API 코드가 자기 호스트의 /data/flow_timeline_today.json 을 읽으므로(수급 타임라인),
     워커에서 GitHub Pages / 공개 저장소 raw 로 프록시해 같은 경로를 유지한다. */
  const staticMatch = url.pathname.match(/^\/(data|audio)\/(.+)$/);
  if (staticMatch && request.method === 'GET') {
    const kind = staticMatch[1];
    const rest = staticMatch[2];
    if (rest.includes('..')) return new Response('bad path', { status: 400, headers: cors });
    /* 2026-12-08 — 순서·검증 수리.
       ① 1순위를 공개 저장소 raw 로 바꾼다. 정적 Pages 사본은 마지막 배포 시점에 얼어 있어
          flow_timeline_today.json 이 12/04 에 멈춰 있었다(실측). 동적 저장소가 늘 최신이다.
       ② Pages 는 없는 경로에 index.html 을 200(text/html)으로 돌려주는 폴백이 있다.
          '200 이면 통과'로 두면 /data/supply-latest.json 이 HTML 로 나가 화면이 조용히
          옛 카드에 머문다 → content-type 이 JSON 인 응답만 채택하고 다음 후보로 넘어간다. */
    const dataSources = [
      'https://raw.githubusercontent.com/hwen21c-tech/stock-dashboard-live/main/public/data/' + rest,
      'https://foxsignal-app.pages.dev/data/' + rest,
    ];
    const upstreamList = kind === 'data' ? dataSources
      : ['https://raw.githubusercontent.com/hwen21c-tech/stock-dashboard-live/main/public/audio/' + rest];
    /* 캐시 키에 판올림 표시를 붙여, 이전 로직이 HTML 로 굳혀 둔 캐시를 버린다. */
    const ck = new Request(CACHE_ORIGIN + url.pathname + (url.search ? url.search + '&' : '?') + 'px=3');
    const hit = await caches.default.match(ck);
    if (hit) return withCors(new Response(hit.body, { status: hit.status, headers: hit.headers }), cors);
    try {
      let up = null;
      for (const u of upstreamList) {
        const r = await fetch(u, { cf: { cacheTtl: 60, cacheEverything: true } });
        const ct = String(r.headers.get('content-type') || '').toLowerCase();
        /* raw.githubusercontent 는 .json 을 text/plain 으로 준다 — 'JSON 만' 통과시키면 진짜 JSON 이 걸러진다.
           막을 것은 Pages 폴백의 HTML 뿐이다(실측: text/html). */
        const usable = r.ok && !(kind === 'data' && ct.indexOf('html') >= 0);
        if (usable) { up = r; break; }
        /* 404·HTML 폴백·5xx 는 모두 다음 후보로 — 마지막 후보까지 없으면 아래에서 404 JSON. */
      }
      if (!up) up = new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
      const ttl = kind === 'data' ? 60 : 600;
      const headers = new Headers(up.headers);
      headers.set('Cache-Control', 'public, max-age=' + ttl);
      headers.delete('set-cookie');
      const body = await up.arrayBuffer();
      const out = new Response(body, { status: up.status, headers });
      if (up.ok) ctx.waitUntil(caches.default.put(ck, new Response(body, { status: 200, headers })).catch(() => {}));
      return withCors(out, cors);
    } catch (e) {
      return new Response(JSON.stringify({ ok: false, reason: 'static_proxy_failed', error: String((e && e.message) || e) }), {
        status: 502,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
      });
    }
  }

  if (url.pathname === '/' || url.pathname === '/api/health' || url.pathname === '/health') {
    return new Response(
      JSON.stringify({
        ok: true,
        service: 'fox-api',
        runtime: 'cloudflare-workers',
        time: new Date().toISOString(),
        routes: Object.keys(HANDLERS),
        keys: {
          gemini: !!(env.GEMINI_API_KEY || '').trim(),
          kis: !!(env.KIS_APP_KEY || '').trim(),
          supabase: !!(env.SUPABASE_URL || '').trim(),
          dart: !!(env.DART_API_KEY || '').trim(),
          naver: !!(env.NAVER_CLIENT_ID || '').trim(),
          pixabay: !!(env.PIXABAY_API_KEY || '').trim(),
          elevenlabs: !!(env.ELEVENLABS_API_KEY || '').trim(),
          telegram: !!(env.TELEGRAM_BOT_TOKEN || '').trim(),
          google_bridge: !!(env.GOOGLE_BRIDGE_URL || '').trim(),
        },
      }, null, 1),
      { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors } },
    );
  }

  const m = url.pathname.match(/^\/api\/([A-Za-z0-9_-]+)\/?$/);
  if (!m) {
    return new Response(JSON.stringify({ ok: false, reason: 'not_found', path: url.pathname }), {
      status: 404,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
    });
  }
  const name = m[1];
  const fn = HANDLERS[name];
  if (!fn) {
    return new Response(JSON.stringify({ ok: false, reason: 'not_found', path: url.pathname }), {
      status: 404,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
    });
  }

  /* GET 은 엣지 캐시 먼저 (?fresh=1 은 통과) */
  const fresh = url.searchParams.has('fresh');
  const cacheable = request.method === 'GET' && !fresh;
  const cache = caches.default;
  const key = cacheable ? cacheKeyFor(url) : null;
  if (cacheable) {
    const hit = await cache.match(key);
    if (hit) {
      const h = applyCors(new Headers(hit.headers), cors);
      h.set('X-Fox-Cache', 'hit');
      h.set('X-Fox-Subreq', '0');
      return new Response(hit.body, { status: hit.status, headers: h });
    }
  }
  const subreqUsed = () => { const u = subreq.used(); return u === null ? Math.max(0, SUBREQ_TOTAL - subreqStart) : u; };

  let body = null;
  const method = request.method;
  if (method !== 'GET' && method !== 'HEAD') {
    const ab = await request.arrayBuffer();
    body = new Uint8Array(ab || new ArrayBuffer(0));
  }

  const req = new Req(request, url, body);
  const publicHost = env.FOX_PUBLIC_HOST || DEFAULT_PUBLIC_HOST;
  req.headers.host = publicHost;
  req.headers['x-forwarded-host'] = publicHost;
  req.headers['x-forwarded-proto'] = 'https';
  const res = new Res();

  try {
    /* company-task · youtube-search 는 Vercel rewrite 처럼 mode 를 붙여 넘긴다 */
    if (name === 'company-task' && !url.searchParams.has('mode')) {
      req.url = '/api/content-ai?mode=company-task' + (url.search ? '&' + url.search.slice(1) : '');
    } else if (name === 'youtube-search' && !url.searchParams.has('mode')) {
      req.url = '/api/content-ai?mode=youtube-search' + (url.search ? '&' + url.search.slice(1) : '');
    } else if (name === 'breadth' && !url.searchParams.has('mode')) {
      req.url = '/api/macro-live?mode=breadth' + (url.search ? '&' + url.search.slice(1) : '');
    }
    await fn(req, res);
  } catch (err) {
    if (!res.headersSent) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({
        ok: false,
        reason: 'worker_internal_error',
        message: '워커에서 응답을 만들지 못했습니다.',
        error: String((err && err.message) || err).slice(0, 200),
      }));
    }
  }

  const response = res.toResponse(cors);
  const ttl = cacheSeconds(response);
  if (cacheable && ttl > 0 && response.status === 200) {
    const h = new Headers(response.headers);
    h.set('Cache-Control', 'public, max-age=' + ttl);
    h.delete('CDN-Cache-Control');
    h.delete('Vercel-CDN-Cache-Control');
    const copy = new Response(response.clone().body, { status: 200, headers: h });
    ctx.waitUntil(cache.put(key, copy).catch(() => {}));
  }
  const outHeaders = applyCors(new Headers(response.headers), cors);
  outHeaders.set('X-Fox-Cache', cacheable ? 'miss' : 'skip');
  outHeaders.set('X-Fox-Subreq', String(subreqUsed()));
  return new Response(response.body, { status: response.status, headers: outHeaders });
}

module.exports = { fetch: handle };
module.exports.__handlers = HANDLERS;
