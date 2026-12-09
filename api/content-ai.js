'use strict';

/**
 * 🎬✍️ AI 콘텐츠 스튜디오 v2 — Gemini 서버리스 함수
 *
 * POST /api/content-ai
 *   { action: 'blog' | 'video_plan' | 'youtube_analyze' | 'blog_to_shorts', ... }
 * GET  /api/content-ai?ping=1   → { ok, keyConfigured, model, fallbacks }
 *
 * 원칙
 *  - 키는 process.env.GEMINI_API_KEY 하나만 읽는다. (코드·저장소에 키 문자열 없음)
 *  - 키가 없으면 503 + 친절한 안내 JSON (UI가 '키 미설정' 카드를 띄운다).
 *  - 모델이 503(UNAVAILABLE)/429(quota)로 밀리면 다음 모델로 자동 재시도하고,
 *    실제로 답한 모델을 응답의 model 필드에 정직하게 적는다.
 *  - 응답은 responseMimeType=application/json. 파싱이 깨지면 원문을 버리지 않고
 *    __raw 로 돌려주고 parsed=false 로 알린다(성공한 척하지 않는다).
 *  - 확인되지 않은 가격·수치·고유명사를 만들지 않도록 프롬프트에서 강하게 막고,
 *    결과에 [확인 필요] 자리와 함께 warnings 로 남긴다.
 */

const SHOP = require('../lib/shop-search');   /* 🛍️🖼️ 에누리 실상품 · 알라딘 표지 실측 검색(2026-12-03) */
const API_ROOT = 'https://generativelanguage.googleapis.com/v1beta/models/';
const PRIMARY_MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
/* 429/타임아웃/오류 시 자동 폴백 순서 — '지금 실제로 답하는 빠른 모델'부터(2026-12-07 실측).
   실측(2026-12-07 15:5x, 이 키): 3.8 / 3.7 / 3.6 / 3.5 / 3-flash-preview = 429(하루 한도 소진) ·
     flash-lite-latest 0.55초 · 3.5-flash-lite 0.53초 · 3.1-flash-lite 0.64~1.27초 = 200 · 2.5 계열 = 404(신규 키 불가)
   → 품질 1순위 3.8(PRIMARY)은 한 번만 먼저 두고, 그 뒤는 429 여유가 큰 lite 계열을 앞쪽에 둔다.
     429 는 0.1~0.3초에 돌아오므로 순서를 앞에 두어도 손해가 없고, 살아 있는 모델에 가장 먼저 닿는다.
     3.6 은 살아 있을 때 문장이 좋아 lite 다음의 첫 무거운 모델로 남긴다. */
const FALLBACK_MODELS = ['gemini-3.1-pro-preview', 'gemini-flash-lite-latest', 'gemini-3.1-flash-lite', 'gemini-3-flash-preview', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];
// thinkingConfig 를 400 INVALID_ARGUMENT 로 거절하는 모델 (실측 2026-11-17 / gemini-3.5-flash-lite 추가 2026-12-07)
//   → 목록에 없으면 400 을 한 번 받고 옵션을 빼서 다시 부르느라 왕복 1회를 버린다.
const THINKING_UNSUPPORTED = ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-2.5-flash-lite'];
// 🎙️ 오디오(녹음)를 듣지 못하는 모델은 순서에서 뺀다.
//   2026-12-07 실측: lite 계열도 '받아쓰기 전용' 프롬프트에서는 정상으로 들었다(en/ko/webm, 무음이면 speech_detected=false).
//   12/06 에 '못 듣는다'고 본 것은 질문·첨삭이 한 프롬프트에 섞여 있던 탓이었다(1·2단계 분리 뒤 해소).
//   지금 남겨 둔 것은 신규 키에서 아예 404 로 사라진 2.5flash-lite(다른 키에서만 살아 있을 수 있다).
const AUDIO_DEAF_MODELS = ['gemini-2.5-flash-lite'];
/* 🎙️ 오디오 요청의 시도 순서 — '실제로 듣고 빠른' 모델부터(2026-12-07 실측).
     gemini-3.1-flash-lite      첫 토큰 0.7~1.5초 · en/ko/webm 받아쓰기 정확 · 무음은 speech_detected=false
     gemini-3-flash-preview     긴 녹음(48초) 받아쓰기 성공 · 대신 첫 토큰이 5~10초대로 들쭉날쭉
     gemini-flash-lite-latest   1.0~1.6초
     gemini-3.5-flash-lite      1.0초, 그러나 48초 녹음에서 첫 토큰 28.7초까지 늘어난 실측이 있어 뒤로
     3.6 / 3.7 / 3.8            오디오에서 첫 토큰이 16초 넘게 멈추거나 429가 잦다 → 맨 뒤
   무거운 모델을 앞에 두면 그 침묵·실패가 1단계 예산(30초)을 다 먹고 정작 소리를 듣는 모델에 닿지 못해
   'all_models_busy' 가 났다(2026-12-07 07:31 사용자 사고). 그래서 오디오는 이 순서로만 본다. */
const AUDIO_TRY_ORDER = ['gemini-3.1-flash-lite', 'gemini-3-flash-preview', 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.7-flash'];
const AUDIO_FIRST_TOKEN_MS = 9000;   // 오디오 요청의 첫 토큰 대기 — 넘기면 그 모델은 접고 다음으로(무거운 모델이 예산을 다 쓰지 않게)
const AUDIO_ATTEMPT_MS = 20000;      // 오디오 한 모델에 줄 수 있는 최대 시간
const AUDIO_TAIL_RESERVE_MS = 9000;  // 뒤 모델 몫으로 남겨 두는 시간
// 응답 속도를 3~5초대로 낮추기 위한 thinking 예산 (3.8 Flash 는 기본 thinking 때문에 첫 토큰이 10초+ 걸린다)
const THINKING_OFF = { thinkingBudget: 0 };
/* ☁️ fox-api 는 Cloudflare Workers(무료) 위에서 돈다 — fetch 핸들러는 요청 시작 30초에 런타임이 강제 종료한다
   (문서상 wall time 무제한이지만 무료 플랜 실측은 30초, waitUntil 로도 못 늘린다). Vercel 60초를 기준으로 잡아 둔
   50초 예산이 워커에서는 '중간에 끊긴 응답'이 됐다(2026-12-07 사용자 사고). 생성 26초 + 직렬화·전송 4초. */
const DEADLINE_MS = 26000;
const WALL_SAFE_MS = 27000;   // 요청 도착 시점부터의 절대 상한(본문 업로드·직렬화·전송 몫 3초를 남긴다)
let reqStartedAt = 0;         // 요청마다 handler 진입에서 새로 적는다(따뜻한 isolate 전용)
// 내 사진 4장(base64) 이 본문에 실려 온다 → 여유 있게. (Vercel 요청 본문 한도 4.5MB)
const MAX_BODY_BYTES = 4200 * 1024;
const MAX_INLINE_IMAGES = 4;
const MAX_INLINE_ONE = 2000 * 1024;
const MAX_INLINE_TOTAL = 3600 * 1024;
/* ⏱️ 텍스트 모델당 시간 — 한 모델이 26초 예산을 다 먹으면 정작 답하는 모델(뒤쪽 lite)에 닿지 못한다.
   · 첫 토큰 9초(모델이 멈춘 것과 느린 것을 구분) · 한 모델 본문 15초(전체 예산 안에서) · 뒤 모델 몫 6초.
   · 첫 토큰이 온 뒤의 본문 대기는 '전체 데드라인'까지 — 긴 글도 중간에 잘리지 않게 한다. */
const FIRST_TOKEN_MS = 9000; // 첫 토큰이 이 시간 안에 안 오면 그 모델은 죽은 것으로 보고 다음 모델로
const LONG_FIRST_TOKEN_MS = 8000; // 긴 글(생활·수익 블로그)은 대기 예산이 크니 첫 토큰 대기를 줄여 보강 패스 시간을 남긴다
const TEXT_ATTEMPT_MS = 15000; // 텍스트 한 모델에 줄 수 있는 최대 시간(본문 시작 전까지의 상한)
const TEXT_LONG_ATTEMPT_MS = 18000; // 긴 글은 한 모델이 본문을 받을 시간을 조금 더
const PRIMARY_COOLDOWN_MS = 90000; // 3.8 Flash 가 밀린 걸 확인한 뒤 90초는 대체 모델 우선

/* 🔑 Gemini 키 풀 — 한 키가 하루 한도(429)에 걸려도 다른 키로 넘어가 관제탑·스튜디오가 멈추지 않게 한다(2026-12-07).
   · GEMINI_API_KEY 안에 콤마로 여러 개를 넣어도 된다("k1,k2,k3"). 1순위부터 순서대로 쓴다.
   · GEMINI_API_KEY_FALLBACK 은 2순위 키(단일 또는 콤마 목록) — 예전 키를 폴백으로 남겨 둔다.
   · 값은 로그·응답·화면 어디에도 쓰지 않는다(몇 번째 키인지 순번만). */
function geminiKeyPool() {
  const raw = [process.env.GEMINI_API_KEY, process.env.GEMINI_API_KEY_FALLBACK]
    .filter(Boolean).join(',');
  const keys = raw.split(',').map((k) => String(k).trim()).filter(Boolean);
  return keys.filter((k, i, a) => a.indexOf(k) === i);
}
/* 키를 바꿔 볼 가치가 있는 실패인가 — 키별 하루 한도(429)·키 무효(401/403).
   모델이 죽은 것(503·타임아웃)은 키를 바꿔도 같으니 시간만 버린다. */
function keyRotatable(err) {
  if (!err) return false;
  if (err.status === 429 || err.status === 401 || err.status === 403) return true;
  return /API_KEY_INVALID|API key not valid|api key expired|permission denied/i.test(String(err.message || ''));
}

// warm 인스턴스에서만 유지되는 메모리 (콜드 스타트면 초기값으로 돌아간다)
let primaryDownUntil = 0;

const BAN_DEFAULT = [
  '알아보겠습니다',
  '결론적으로',
  '무엇보다도',
  '이번 포스팅에서는',
  '살펴보도록 하겠습니다',
  '~하는 것이 중요합니다',
  '그렇기 때문에',
  '정리해 보겠습니다',
];

/* ---------------------------------------------------------------- 응답 유틸 */

function send(res, code, body) {
  const text = JSON.stringify(body);
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.end(text);
}

function noKeyBody() {
  return {
    ok: false,
    reason: 'missing_gemini_key',
    message:
      'GEMINI_API_KEY가 설정되지 않았습니다. Vercel 프로젝트(sd_live) → Settings → Environment Variables 에 ' +
      'GEMINI_API_KEY 를 추가하고 Production 을 체크한 뒤 Redeploy 하면 생성 버튼이 켜집니다.',
    setup: [
      'aistudio.google.com → Get API key 에서 키 발급',
      'Vercel → sd_live → Settings → Environment Variables → GEMINI_API_KEY (Production)',
      'Redeploy 후 이 페이지에서 [연동 확인] 을 누르면 상태가 바뀝니다',
    ],
    keyConfigured: false,
    model: PRIMARY_MODEL,
  };
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const err = new Error('body_too_large');
      err.code = 'body_too_large';
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch (_) {
    const err = new Error('invalid_json');
    err.code = 'invalid_json';
    throw err;
  }
}

const s = (v, max) => String(v == null ? '' : v).replace(/\r/g, '').trim().slice(0, max || 4000);

/* ---------------------------------------------------------------- 📸 무료 사진 (Pixabay → Wikimedia Commons) */

// Wikimedia 는 식별 가능한 User-Agent 를 요구한다(없으면 403).
const PHOTO_UA = 'yeonolang-content-studio/1.0 (personal blog helper; +https://github.com/hwen21c-tech)';
const PHOTO_MAX_N = 12;
const PHOTO_TIMEOUT_MS = 12000;
const PHOTO_DL_MAX_BYTES = 15 * 1024 * 1024;
// 사진 다운로드 프록시가 받아도 되는 호스트만 (열린 프록시·SSRF 방지)
const PHOTO_DL_HOSTS = ['upload.wikimedia.org', 'thumb.wikimedia.org', 'commons.wikimedia.org', 'cdn.pixabay.com', 'pixabay.com', 'api.openverse.org'];

function stripTags(v) {
  return String(v == null ? '' : v)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchJsonTimed(url, headers, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms || PHOTO_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: headers || {}, signal: ctrl.signal });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const e = new Error(`HTTP ${res.status} ${body.slice(0, 120)}`);
      e.status = res.status;
      throw e;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Pixabay — PIXABAY_API_KEY 가 있을 때만. 없으면 null */
async function searchPixabay(q, n) {
  const key = String(process.env.PIXABAY_API_KEY || '').trim();
  if (!key) return null;
  const url =
    'https://pixabay.com/api/?key=' + encodeURIComponent(key) +
    '&q=' + encodeURIComponent(q) +
    '&image_type=photo&safesearch=true&order=popular&lang=en' +
    '&per_page=' + Math.max(3, Math.min(20, n));
  const j = await fetchJsonTimed(url, { 'User-Agent': PHOTO_UA, Accept: 'application/json' });
  const hits = Array.isArray(j.hits) ? j.hits : [];
  return hits
    .map((h) => ({
      id: 'px' + h.id,
      source: 'pixabay',
      title: s(h.tags, 90) || 'pixabay ' + h.id,
      thumb: h.previewURL || h.webformatURL || '',
      preview: h.webformatURL || h.previewURL || '',
      full: h.largeImageURL || h.webformatURL || h.previewURL || '',
      // 저장용 = 블로그에 쓰기 좋은 1280px (원본 대용량을 그대로 받지 않게)
      save: h.largeImageURL || h.webformatURL || h.previewURL || '',
      width: num(h.imageWidth, 0),
      height: num(h.imageHeight, 0),
      page: h.pageURL || '',
      author: s(h.user, 40),
      license: 'Pixabay License',
    }))
    .filter((p) => p.thumb && p.full);
}

/** Wikimedia Commons — 키 없이 동작하는 2순위 */
async function searchCommons(q, n) {
  const url =
    'https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&origin=*' +
    '&generator=search&gsrnamespace=6&gsrlimit=' + Math.max(3, Math.min(20, n)) +
    '&gsrsearch=' + encodeURIComponent('filetype:bitmap ' + q) +
    '&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=960';
  const j = await fetchJsonTimed(url, { 'User-Agent': PHOTO_UA, Accept: 'application/json' });
  const pages = (j && j.query && j.query.pages) || [];
  const out = [];
  (Array.isArray(pages) ? pages : []).forEach((p) => {
    const ii = (p.imageinfo && p.imageinfo[0]) || null;
    if (!ii || !ii.url) return;
    const mime = String(ii.mime || '');
    if (!/^image\/(jpeg|png|webp)$/.test(mime)) return;
    if (num(ii.width, 0) < 600 || num(ii.height, 0) < 380) return;
    const meta = ii.extmetadata || {};
    const title = String(p.title || '').replace(/^File:/, '').replace(/\.[a-z0-9]{3,4}$/i, '');
    out.push({
      id: 'wc' + p.pageid,
      source: 'wikimedia',
      title: s(title, 120),
      thumb: ii.thumburl || ii.url,
      preview: ii.thumburl || ii.url,
      full: ii.url,
      // 저장용 = 960px 썸네일(원본이 15MB를 넘는 사진이 흔하다)
      save: ii.thumburl || ii.url,
      width: num(ii.width, 0),
      height: num(ii.height, 0),
      page: ii.descriptionurl || ('https://commons.wikimedia.org/wiki/' + encodeURIComponent(String(p.title || ''))),
      author: s(stripTags(meta.Artist && meta.Artist.value), 60),
      license: s(stripTags(meta.LicenseShortName && meta.LicenseShortName.value), 40) || 'Wikimedia Commons',
    });
  });
  return out;
}

async function handlePhotos(res, u) {
  const q = s(u.searchParams.get('q'), 120).replace(/[<>"\\]/g, ' ').replace(/\s+/g, ' ').trim();
  const n = Math.min(PHOTO_MAX_N, Math.max(3, parseInt(u.searchParams.get('n'), 10) || 6));
  if (!q) {
    return send(res, 400, { ok: false, reason: 'missing_query', message: '검색어(q)가 필요합니다. 예: ?action=photos&q=hanok village' });
  }
  const out = await collectFreePhotos(q, n);
  if (!(out.photos || []).length) {
    out.message = '이 검색어로 무료 사진을 찾지 못했습니다. 영어 명사 위주(예: hanok village, autumn park)로 바꿔 다시 찾아보세요.';
  }
  return send(res, 200, out);
}

/** 🖼️ 저작권 무료 실사 사진 — Pixabay → Wikimedia Commons → Openverse 순으로 실패하지 않게.
 *   · Pixabay 는 키가 있을 때만. 키가 없거나 0건이면 Commons, 그것도 0건이면 Openverse 를 침다. */
async function collectFreePhotos(q, n) {
  const out = { ok: true, query: q, n, source: '', photos: [], tried: [], note: '' };
  const pixabayReady = !!(process.env.PIXABAY_API_KEY && String(process.env.PIXABAY_API_KEY).trim());
  if (pixabayReady) {
    try {
      const px = await searchPixabay(q, n);
      out.tried.push({ source: 'pixabay', ok: !!(px && px.length), count: px ? px.length : 0 });
      if (px && px.length) {
        out.source = 'pixabay';
        out.photos = px;
        return out;
      }
    } catch (e) {
      out.tried.push({ source: 'pixabay', ok: false, error: String((e && e.message) || '').slice(0, 120) });
    }
  } else {
    out.tried.push({ source: 'pixabay', ok: false, error: 'PIXABAY_API_KEY 없음 → Wikimedia Commons 로 대체' });
  }
  const queries = [q];
  const shortQ = q.split(/\s+/).slice(0, 2).join(' ');
  if (shortQ && shortQ !== q) queries.push(shortQ);
  let bestList = [];
  let bestSource = '';
  let bestQuery = '';
  let bestNote = '';
  for (const query of queries) {
    try {
      const wm = await searchCommons(query, n);
      out.tried.push({ source: 'wikimedia', query, ok: !!(wm && wm.length), count: wm ? wm.length : 0 });
      if (wm && wm.length && !bestList.length) {
        bestList = wm.slice();
        bestSource = 'wikimedia';
        bestQuery = query;
        bestNote = '사진마다 라이선스가 다릅니다 — 표기된 라이선스를 확인하세요.';
      }
    } catch (e) {
      out.tried.push({ source: 'wikimedia', query, ok: false, error: String((e && e.message) || '').slice(0, 120) });
    }
  }
  /* Commons 결과가 n장보다 적으면 Openverse(CC)를 더 찾아 합친다 — 0건·2장에서 멈추지 않게. */
  if (bestList.length < n) {
    for (const query of queries) {
      if (/[가-힣]/.test(query)) { out.tried.push({ source: 'openverse', query, ok: false, error: '한글 검색어는 Openverse 에서 엉뚱한 사진이 나와 건너뜀(영어 검색어로 재시도)' }); continue; }
      try {
        const ov = await searchOpenverse(query, n);
        out.tried.push({ source: 'openverse', query, ok: !!(ov && ov.length), count: ov ? ov.length : 0 });
        if (ov && ov.length) {
          const merged = bestList.slice();
          ov.forEach((p) => { if (!merged.some((x) => x.id === p.id || x.thumb === p.thumb)) merged.push(p); });
          if (merged.length > bestList.length) {
            bestList = merged.slice(0, n);
            bestSource = bestSource || 'openverse';
            bestQuery = bestQuery || query;
            bestNote = '사진마다 라이선스가 다릅니다(Commons·Openverse CC) — 표기된 라이선스를 확인하세요.';
          }
          if (bestList.length >= n) break;
        }
      } catch (e) {
        out.tried.push({ source: 'openverse', query, ok: false, error: String((e && e.message) || '').slice(0, 120) });
      }
    }
  }
  if (bestList.length) {
    out.source = bestSource;
    out.query = bestQuery;
    out.photos = bestList.slice(0, n);
    out.note = bestNote;
  }
  return out;
}

/** Openverse — 키 없이 동작하는 3순위(CC 라이선스 사진). 저장은 Openverse 600px 썸네일을 프록시한다. */
async function searchOpenverse(q, n) {
  const url = 'https://api.openverse.org/v1/images/?q=' + encodeURIComponent(q) +
    '&page_size=' + Math.max(3, Math.min(20, n)) + '&license_type=all-cc&mature=false';
  const j = await fetchJsonTimed(url, { 'User-Agent': PHOTO_UA, Accept: 'application/json' }, 12000);
  const rows = (j && Array.isArray(j.results)) ? j.results : [];
  return rows.map((r) => {
    const id = String(r.id || '').trim();
    const thumb = s(r.thumbnail, 400) || ('https://api.openverse.org/v1/images/' + encodeURIComponent(id) + '/thumb/');
    const lic = ('CC ' + String(r.license || '').toUpperCase() + (r.license_version ? ' ' + r.license_version : '')).trim();
    return {
      id: 'ov' + id,
      source: 'openverse',
      title: s(r.title, 90) || 'openverse photo',
      thumb: thumb,
      preview: thumb,
      full: s(r.url, 400) || thumb,
      save: 'https://api.openverse.org/v1/images/' + encodeURIComponent(id) + '/thumb/',
      width: num(r.width, 0),
      height: num(r.height, 0),
      page: s(r.foreign_landing_url, 400),
      author: s(r.creator, 40),
      license: lic || 'Openverse CC',
    };
  }).filter((p) => p.id !== 'ov' && p.thumb && p.full);
}

/** 🖼️ POST photo_search — 주제(한국어)를 영어 사진 검색어로 돌려 무료 실사 사진 6장을 찾는다.
 *   · 첫 검색이 0건이고 검색어에 한글이 있으면 Gemini 로 영어 명사 2~3개를 만들어 한 번 더 찾는다. */
async function handlePhotoSearch(res, body, keyConfigured) {
  const raw = s(body && (body.q || body.query || body.keyword), 120).replace(/[<>"\\]/g, ' ').replace(/\s+/g, ' ').trim();
  const n = Math.min(6, Math.max(4, parseInt(body && body.n, 10) || 6));
  if (!raw) return send(res, 400, { ok: false, action: 'photo_search', reason: 'missing_query', message: '사진으로 찾을 키워드를 넣어 주세요(예: 독서, 연말정산).' });
  const t0 = Date.now();
  let out = await collectFreePhotos(raw, n);
  let queryEn = '';
  /* 결과가 n장보다 적고 검색어에 한글이 있으면, 영어 검색어로 한 번 더 찾아 합친다(0건 방지 + 장수 채우기). */
  if ((out.photos || []).length < n && /[가-힣]/.test(raw) && keyConfigured) {
    try {
      queryEn = await koPhotoKeywords(raw);
      if (queryEn && queryEn.toLowerCase() !== raw.toLowerCase()) {
        const out2 = await collectFreePhotos(queryEn, n);
        const merged = (out.photos || []).slice();
        (out2.photos || []).forEach((p) => { if (!merged.some((x) => x.id === p.id || x.thumb === p.thumb)) merged.push(p); });
        if (merged.length > (out.photos || []).length) {
          out = {
            ok: true, query: out.query, queryKo: raw, n,
            source: (out.photos || []).length ? out.source : out2.source,
            photos: merged.slice(0, n),
            note: out.note || out2.note || '',
            tried: (out.tried || []).concat(out2.tried || []),
          };
        } else {
          out.tried = (out.tried || []).concat(out2.tried || []);
        }
      }
    } catch (e) {
      out.tried.push({ source: 'ko_en', ok: false, error: String((e && e.message) || '').slice(0, 80) });
    }
  }
  const photos = (out.photos || []).slice(0, n);
  return send(res, 200, {
    ok: true,
    action: 'photo_search',
    q: raw,
    queryEn,
    source: out.source || '',
    photos,
    note: out.note || '',
    tried: out.tried || [],
    elapsedMs: Date.now() - t0,
    message: photos.length ? '' : '이 검색어로 무료 사진을 찾지 못했습니다 — 영어로 바꿔 보거나 다른 키워드(예: reading book, finance)로 다시 찾아보세요.',
  });
}

/** 한국어 키워드 → 영어 사진 검색어 2~3개(짧은 호출). 실패하면 ''. */
async function koPhotoKeywords(q) {
  const p = {
    system: 'You turn a Korean blog topic into 2-3 common English photo-search nouns that stock photo sites actually have. Reply with the English words only.',
    user: '한국어 주제: ' + q,
    schema: { type: 'object', properties: { en: { type: 'string', description: '영어 사진 검색어 2~3단어 (예: reading book)' } }, required: ['en'] },
    maxTokens: 40,
    temperature: 0.2,
    fastFirst: true,
  };
  const out = await generate(p, Date.now() + 9000);
  const j = extractJson(out.text) || {};
  return s(j.en, 60).replace(/[^A-Za-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim();
}

function safePhotoName(raw) {
  const base = String(raw == null ? '' : raw)
    .replace(/[\\/:*?"<>|\r\n]/g, '')
    .replace(/\s+/g, '-')
    .replace(/^[.-]+/, '')
    .slice(0, 80);
  if (!base) return 'photo.jpg';
  return /\.(jpe?g|png|webp|gif)$/i.test(base) ? base : base + '.jpg';
}

/** 원클릭 저장 — 이미지 바이트를 그대로 받아 파일명을 붙여 내려준다(브라우저 CORS 무관). */
async function handlePhotoDownload(res, u) {
  const rawTarget = String(u.searchParams.get('u') || u.searchParams.get('img_proxy') || '').trim();
  let target;
  try {
    target = new URL(rawTarget);
  } catch (_) {
    return send(res, 400, { ok: false, reason: 'bad_url', message: '이미지 주소(u 또는 img_proxy)가 올바르지 않습니다.' });
  }
  if (!/^https?:$/.test(target.protocol)) {
    return send(res, 400, { ok: false, reason: 'bad_protocol', message: 'http(s) 주소만 받습니다.' });
  }
  const host = target.hostname.toLowerCase();
  const known = PHOTO_DL_HOSTS.indexOf(host) > -1;
  if (!known) {
    // 무료 사진 DB 외 공식 홈페이지 이미지도 원클릭 저장할 수 있게 한다.
    // 단 사설·내부망·메타데이터 주소는 절대 열어 주지 않는다(SSRF 차단).
    try {
      target = await inspectPublicUrl(target.toString());
    } catch (e) {
      return send(res, 403, { ok: false, reason: 'host_not_allowed', message: String((e && e.message) || '허용되지 않은 주소입니다.').slice(0, 160) });
    }
  }
  const name = safePhotoName(u.searchParams.get('name'));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(target.toString(), { headers: { 'User-Agent': PHOTO_UA, Accept: 'image/*' }, signal: ctrl.signal });
    if (!r.ok) {
      return send(res, 502, { ok: false, reason: 'upstream_error', message: '원본 서버가 이미지를 주지 않았습니다(HTTP ' + r.status + ').' });
    }
    const declared = Number(r.headers.get('content-length') || 0);
    if (declared && declared > PHOTO_DL_MAX_BYTES) {
      return send(res, 413, { ok: false, reason: 'too_large', message: '이미지가 너무 큽니다(15MB 초과). 미리보기 이미지를 저장하세요.' });
    }
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length) return send(res, 502, { ok: false, reason: 'empty_image', message: '이미지가 비어 있습니다.' });
    if (buf.length > PHOTO_DL_MAX_BYTES) {
      return send(res, 413, { ok: false, reason: 'too_large', message: '이미지가 너무 큽니다(15MB 초과). 미리보기 이미지를 저장하세요.' });
    }
    const ct = String(r.headers.get('content-type') || '');
    res.statusCode = 200;
    res.setHeader('Content-Type', /^image\//.test(ct) ? ct : 'image/jpeg');
    res.setHeader('Content-Disposition', 'attachment; filename="' + name + '"');
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.end(buf);
  } catch (e) {
    const aborted = e && e.name === 'AbortError';
    return send(res, 504, {
      ok: false,
      reason: aborted ? 'timeout' : 'download_failed',
      message: aborted ? '이미지를 20초 안에 받지 못했습니다.' : '이미지를 받지 못했습니다: ' + String((e && e.message) || '').slice(0, 120),
    });
  } finally {
    clearTimeout(timer);
  }
}
/* ---------------------------------------------------------------- 🌐 공식 페이지 사진 (og:image · 본문 <img>) */

const PAGE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const OFFICIAL_TIMEOUT_MS = 13000;
const OFFICIAL_MAX_HTML = 1500 * 1024;
const OFFICIAL_MAX_IMAGES = 12;

function badUrl(message) {
  const e = new Error(message);
  e.code = 'blocked_url';
  return e;
}

/** 사설·루프백·링크로컬·메타데이터 주소인지 (SSRF 차단의 핵심) */
function ipIsPrivate(ip) {
  const s = String(ip || '').trim();
  if (!s) return true;
  if (s.indexOf(':') > -1) {
    const low = s.toLowerCase();
    if (low === '::1' || low === '::' || low === '0:0:0:0:0:0:0:1') return true;
    if (/^f[cd][0-9a-f]{2}:/.test(low)) return true; // fc00::/7 고유 로컬
    if (/^fe[89ab][0-9a-f]:/.test(low)) return true; // fe80::/10 링크 로컬
    const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(low);
    if (m) return ipIsPrivate(m[1]);
    return false;
  }
  const p = s.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return true;
  if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true;
  if (p[0] === 169 && p[1] === 254) return true; // 링크 로컬·클라우드 메타데이터
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
  if (p[0] === 192 && p[1] === 168) return true;
  if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true; // CGNAT
  if (p[0] >= 224) return true; // 멀티캐스트·예약
  return false;
}

/** 주소 검증: http(s) + 공인 호스트(DNS까지 확인). 통과하면 URL 객체, 아니면 blocked_url 오류. */
async function inspectPublicUrl(raw) {
  let u;
  try {
    u = new URL(String(raw == null ? '' : raw).trim());
  } catch (_) {
    throw badUrl('주소 형식이 올바르지 않습니다. https://… 로 시작하는 전체 주소를 넣어 주세요.');
  }
  if (!/^https?:$/.test(u.protocol)) throw badUrl('http·https 주소만 열 수 있습니다.');
  if (u.username || u.password) throw badUrl('아이디·비밀번호가 들어간 주소는 열지 않습니다.');
  const host = String(u.hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) throw badUrl('주소에 호스트가 없습니다.');
  if (host === 'localhost' || /\.(local|localhost|internal|lan|home|corp|intranet)$/.test(host)) {
    throw badUrl('내부 주소(localhost·사설망)는 열지 않습니다.');
  }
  if (/^[\d.]+$/.test(host) || host.indexOf(':') > -1) {
    if (ipIsPrivate(host)) throw badUrl('사설 IP 주소는 열지 않습니다.');
    return u;
  }
  let addrs = [];
  try {
    addrs = await require('dns').promises.lookup(host, { all: true });
  } catch (_) {
    throw badUrl('주소를 찾지 못했습니다: ' + host);
  }
  if (!Array.isArray(addrs) || !addrs.length) throw badUrl('주소를 찾지 못했습니다: ' + host);
  if (addrs.some((a) => ipIsPrivate(a && a.address))) throw badUrl('사설망으로 연결되는 주소는 열지 않습니다.');
  return u;
}

function htmlUnesc(v) {
  return String(v == null ? '' : v)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/\s+/g, ' ')
    .trim();
}

function metaTags(html) {
  const out = [];
  const re = /<meta\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html)) && out.length < 80) {
    const tag = m[0];
    const key = /(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag);
    const content = /content\s*=\s*["']([\s\S]*?)["']/i.exec(tag);
    if (key && content) out.push({ key: String(key[1]).toLowerCase(), value: htmlUnesc(content[1]) });
  }
  return out;
}

function metaGet(tags, keys) {
  for (const k of keys) {
    const hit = tags.filter((t) => t.key === k && t.value).map((t) => t.value)[0];
    if (hit) return hit;
  }
  return '';
}

function attrOf(tag, name) {
  const r = new RegExp(name + '\\s*=\\s*(["\'])([\\s\\S]*?)\\1', 'i').exec(tag);
  return r ? htmlUnesc(r[2]) : '';
}

/** 본문 <img>·CSS 배경 후보 — 1x1·로고·아이콘·팝업 같은 쓰레기 이미지는 거르고 크기로 정렬한다. */
const BAD_IMG_NAME = /(logo|icon|favicon|sprite|spacer|blank|pixel|1x1|loading|placeholder|btn|bullet|arrow|popup|notice|close|event_banner|sns|(^|[_\-/])pop([_\-./]|\d))/i;

function bodyImageCandidates(html, baseUrl) {
  const out = [];
  const push = (raw, alt, area) => {
    if (!raw || /^data:/i.test(raw) || /^blob:/i.test(raw)) return;
    if (/\.svg(\?|$)/i.test(raw)) return;
    if (/\{\{|%7B%7B/i.test(raw)) return;
    if (BAD_IMG_NAME.test(raw)) return;
    let abs;
    try {
      abs = new URL(raw, baseUrl).toString();
    } catch (_) {
      return;
    }
    if (/^https?:/i.test(abs) === false) return;
    // https 페이지에서 http 이미지는 브라우저가 막는다(혼합 콘텐츠) → https 로 올려 본다.
    if (/^http:\/\//i.test(abs) && /^https:\/\//i.test(finalUrl || '')) abs = 'https://' + abs.slice(7);
    out.push({ url: abs, alt: alt || '', area: area || 0 });
  };
  const re = /<img\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html)) && out.length < 80) {
    const tag = m[0];
    let src = attrOf(tag, 'data-src') || attrOf(tag, 'data-original') || attrOf(tag, 'data-lazy-src') || attrOf(tag, 'src');
    if (!src) {
      const ss = attrOf(tag, 'srcset');
      if (ss) src = ss.split(',')[0].trim().split(/\s+/)[0];
    }
    const w = Number(attrOf(tag, 'width') || 0);
    const h = Number(attrOf(tag, 'height') || 0);
    if ((w && w < 240) || (h && h < 160)) continue;
    push(src, attrOf(tag, 'alt'), w && h ? w * h : 0);
  }
  // CSS 배경 이미지(리조트 사이트는 대표 사진을 배경으로 까는 경우가 많다)
  const reBg = /background(?:-image)?\s*:\s*url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi;
  let b;
  while ((b = reBg.exec(html)) && out.length < 110) push(b[2], '', 0);
  // 중복 제거 + 큰 이미지 우선
  const seen = {};
  return out
    .filter((c) => {
      if (seen[c.url]) return false;
      seen[c.url] = 1;
      return true;
    })
    .sort((a, z) => z.area - a.area)
    .slice(0, 40);
}

/** 리다이렉트를 직접 따라가며 매 홉마다 공인 주소인지 다시 확인한다. */
async function fetchHtmlSafe(startUrl) {
  let current = startUrl;
  for (let hop = 0; hop < 5; hop++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), OFFICIAL_TIMEOUT_MS);
    let r;
    try {
      r = await fetch(current.toString(), {
        redirect: 'manual',
        signal: ctrl.signal,
        headers: { 'User-Agent': PAGE_UA, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.6' },
      });
    } catch (e) {
      clearTimeout(timer);
      const aborted = e && e.name === 'AbortError';
      const err = new Error(aborted ? '페이지가 13초 안에 응답하지 않았습니다.' : '페이지를 열지 못했습니다: ' + String((e && e.message) || '').slice(0, 120));
      err.code = aborted ? 'timeout' : 'fetch_failed';
      throw err;
    }
    if (r.status >= 300 && r.status < 400) {
      clearTimeout(timer);
      const loc = r.headers.get('location');
      if (!loc) {
        const err = new Error('리다이렉트 주소가 비어 있습니다(HTTP ' + r.status + ').');
        err.code = 'fetch_failed';
        throw err;
      }
      let next;
      try {
        next = new URL(loc, current);
      } catch (_) {
        throw badUrl('리다이렉트 주소가 올바르지 않습니다.');
      }
      current = await inspectPublicUrl(next.toString());
      continue;
    }
    if (!r.ok) {
      clearTimeout(timer);
      const err = new Error('페이지가 HTTP ' + r.status + ' 로 응답했습니다(차단·로그인 필요일 수 있습니다).');
      err.code = 'fetch_failed';
      throw err;
    }
    const ct = String(r.headers.get('content-type') || '').toLowerCase();
    if (ct && ct.indexOf('html') < 0 && ct.indexOf('text/plain') < 0) {
      clearTimeout(timer);
      const err = new Error('HTML 페이지가 아닙니다(' + ct.slice(0, 40) + ').');
      err.code = 'not_html';
      throw err;
    }
    let text = '';
    try {
      const buf = Buffer.from(await r.arrayBuffer());
      let charset = (/charset\s*=\s*([\w-]+)/i.exec(ct) || [])[1] || '';
      if (!charset){
        const head = buf.slice(0, 2048).toString('latin1');
        const m = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head);
        if (m) charset = m[1];
      }
      charset = String(charset || 'utf-8').toLowerCase();
      try {
        text = new TextDecoder(charset).decode(buf);
      } catch (_) {
        text = buf.toString('utf8');
      }
      text = text.slice(0, OFFICIAL_MAX_HTML);
    } catch (e) {
      clearTimeout(timer);
      const err = new Error('페이지 본문을 읽지 못했습니다.');
      err.code = 'fetch_failed';
      throw err;
    }
    clearTimeout(timer);
    // 자바스크립트·meta 로 다른 주소로 넘기는 짧은 껍데기 페이지면 한 번 더 따라간다.
    if (text.length < 4000 && hop < 3) {
      const rf =
        /<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*["'][^"']*url\s*=\s*([^"'>\s]+)/i.exec(text) ||
        /(?:window\.|document\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']/i.exec(text);
      if (rf && rf[1]) {
        let nextUrl = null;
        try {
          nextUrl = new URL(htmlUnesc(rf[1]), current);
        } catch (_) {
          nextUrl = null;
        }
        if (nextUrl && /^https?:$/.test(nextUrl.protocol)) {
          current = await inspectPublicUrl(nextUrl.toString());
          continue;
        }
      }
    }
    return { html: text, finalUrl: current.toString() };
  }
  const err = new Error('리다이렉트가 너무 많습니다(4회 초과).');
  err.code = 'too_many_redirects';
  throw err;
}

function officialPagePhotos(html, finalUrl) {
  const tags = metaTags(html);
  const title = metaGet(tags, ['og:title', 'twitter:title']) || htmlUnesc((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '');
  const description = metaGet(tags, ['og:description', 'twitter:description', 'description']);
  const siteName = metaGet(tags, ['og:site_name']);
  const host = (() => {
    try {
      return new URL(finalUrl).hostname.replace(/^www\./, '');
    } catch (_) {
      return '';
    }
  })();
  const found = [];
  const push = (url, via, label, area, alt) => {
    if (!url || !/^https?:/i.test(url)) return;
    if (BAD_IMG_NAME.test(url)) return;
    let abs = url;
    try {
      abs = new URL(url, finalUrl).toString();
    } catch (_) {
      return;
    }
    if (/^http:\/\//i.test(abs) && /^https:\/\//i.test(finalUrl || '')) abs = 'https://' + abs.slice(7);
    if (/\.svg(\?|$)/i.test(abs)) return;
    if (found.some((f) => f.url === abs)) return;
    found.push({ url: abs, via, label, area: area || 0, alt: String(alt || '').trim() });
  };
  push(metaGet(tags, ['og:image:secure_url', 'og:image:url', 'og:image']), 'og:image', '대표 이미지(og:image)', 999999);
  push(metaGet(tags, ['twitter:image', 'twitter:image:src']), 'twitter:image', '대표 이미지(twitter:image)', 900000);
  bodyImageCandidates(html, finalUrl).forEach((c) => push(c.url, 'body', '본문 사진', c.area, c.alt));
  found.sort((a, z) => z.area - a.area);
  const photos = found.slice(0, OFFICIAL_MAX_IMAGES).map((f, i) => ({
    id: 'of' + (i + 1),
    source: 'official',
    title: (f.alt && f.alt.length > 2 ? f.alt.slice(0, 90) : (title || host || '공식 페이지') +
      (f.via === 'body' ? ' · 본문 사진 ' + (i + 1) : (f.via === 'og:image' || f.via === 'twitter:image' ? ' · 대표 이미지' : ''))),
    thumb: f.url,
    preview: f.url,
    full: f.url,
    save: f.url,
    page: finalUrl,
    author: host,
    license: '출처: ' + (host || '공식 페이지') + (f.via === 'body' ? ' (본문 사진)' : ' (' + f.label + ')'),
    via: f.via,
  }));
  return { title, description, siteName, host, photos };
}

/* ------------------------------------------------ 🔗 내 블로거 글 → 양식 DNA 추출 (4번 양식)
   - 네이버 블로그는 PC 주소가 iframe 껍데기라 본문이 안 잡힌다 → 모바일 PostView 로 바꿔 받는다.
   - 사설 IP·DNS·리다이렉트·용량·시간 제한은 위의 fetchHtmlSafe 를 그대로 쓴다(SSRF 차단 동일).
   - 저작권: 본문 ‘문장’을 결과에 담지 않는다. 구조·호흡·기호·말투 특징만 남기고 최대 4,500자만 모델에 넘긴다. */
const BLOGGER_MAX_TEXT = 4500;

function naverBlogIds(raw) {
  const s0 = String(raw == null ? '' : raw).trim();
  const out = { blogId: '', logNo: '' };
  let m = /blog\.naver\.com\/([A-Za-z0-9_\-]+)\/(\d+)/.exec(s0);
  if (m) {
    out.blogId = m[1];
    out.logNo = m[2];
    return out;
  }
  try {
    const u = new URL(s0);
    const qBlog = (u.searchParams.get('blogId') || '').trim();
    const qLog = (u.searchParams.get('logNo') || '').trim();
    if (qBlog && qLog && /^\d+$/.test(qLog)) {
      out.blogId = qBlog;
      out.logNo = qLog;
      return out;
    }
    m = /\/PostView\.naver\/([A-Za-z0-9_\-]+)\/(\d+)/.exec(u.pathname);
    if (m) {
      out.blogId = m[1];
      out.logNo = m[2];
    }
  } catch (_) {}
  return out;
}

/** 받아야 할 주소를 정한다. 네이버 글은 모바일 PostView 로 바꿔 본문을 실제로 받아온다. */
function bloggerFetchTarget(raw) {
  const src = String(raw == null ? '' : raw).trim();
  const ids = naverBlogIds(src);
  if (ids.blogId && ids.logNo) {
    return {
      url: 'https://m.blog.naver.com/PostView.naver?blogId=' + encodeURIComponent(ids.blogId) + '&logNo=' + encodeURIComponent(ids.logNo),
      converted: /^https?:\/\/blog\.naver\.com\//i.test(src),
      blogId: ids.blogId,
      logNo: ids.logNo,
    };
  }
  return { url: src, converted: false, blogId: '', logNo: '' };
}

function stripBlock(html) {
  return String(html == null ? '' : html)
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '');
}

/** 네이버 스마트에디터 본문(se-main-container)만 골라 문단·인용구·소제목 흔적을 살린다. */
function extractNaverBody(html) {
  const lower = html.toLowerCase();
  const at = lower.indexOf('class="se-main-container"');
  if (at < 0) return '';
  let seg = html.slice(html.indexOf('>', at));
  for (const mark of ['id="post_footer"', 'class="post_footer', 'id="comment"']) {
    const k = seg.indexOf(mark);
    if (k > 2000) seg = seg.slice(0, k);
  }
  seg = seg.replace(/<div class="se-component se-image[\s\S]*?<\/div>\s*<\/div>/gi, '\n[사진]\n');
  seg = seg.replace(/<blockquote[\s\S]*?<\/blockquote>/gi, (m) => '\n> ' + stripBlock(m).replace(/\s+/g, ' ').trim() + '\n');
  seg = seg.replace(/<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, _l, t) => '\n\n## ' + stripBlock(t).trim() + '\n');
  let text = stripBlock(seg)
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\u200b/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n');
  return text.split('\n').map((l) => l.trim()).filter((l, i, a) => l || (i && a[i - 1])).join('\n').trim();
}

/** 그 밖의 블로그·티스토리 등 — article/main/#content 후보에서 문단을 긁는다. */
function extractGenericBody(html) {
  const pick = (re) => {
    const m = re.exec(html);
    return m ? m[1] : '';
  };
  const cand =
    pick(/<article\b[^>]*>([\s\S]{200,})<\/article>/i) ||
    pick(/<div[^>]+(?:id|class)="(?:content|post|entry|article)[^"]*"[^>]*>([\s\S]{200,}?)<\/(?:div|section)>/i) ||
    pick(/<main\b[^>]*>([\s\S]{200,})<\/main>/i) ||
    '';
  let text = stripBlock(cand || html)
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n');
  return text.split('\n').map((l) => l.trim()).filter((l, i, a) => l || (i && a[i - 1])).join('\n').trim();
}

/** URL → { text, title, finalUrl, converted } / 본문을 못 읽으면 code:'body_not_found' */
async function readBloggerSource(rawUrl) {
  const target = bloggerFetchTarget(rawUrl);
  if (!target.url) throw badUrl('블로그 글 주소를 넣어 주세요.');
  /* 첫 홉도 반드시 검사한다(사설 IP·localhost·비http는 여기서 막힌다). fetchHtmlSafe 는 리다이렉트 홉만 재검사한다. */
  const safe = await inspectPublicUrl(target.url);
  const page = await fetchHtmlSafe(safe.toString());
  const html = page.html || '';
  const tags = metaTags(html);
  const title = metaGet(tags, ['og:title', 'twitter:title']) || htmlUnesc((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '');
  const author = metaGet(tags, ['naverblog:nickname']);
  let text = target.blogId ? extractNaverBody(html) : '';
  if (text.length < 300) text = extractGenericBody(html);
  if (text.length < 200) {
    const e = new Error('이 페이지에서는 글 본문을 읽지 못했습니다(로그인 필요·스크립트 렌더·차단).');
    e.code = 'body_not_found';
    throw e;
  }
  return {
    text: text.slice(0, BLOGGER_MAX_TEXT),
    chars: text.length,
    title: s(title.replace(/\s*:\s*네이버\s*블로그\s*$/, ''), 120),
    author: s(author, 40),
    finalUrl: page.finalUrl || target.url,
    converted: target.converted,
  };
}

/** 한국관광공사 TourAPI — 키가 설정된 환경에서만. 없으면 정직하게 건너뛴다. */
async function searchTourApi(q, n) {
  const key = String(process.env.KTO_API_KEY || process.env.TOUR_API_KEY || '').trim();
  if (!key) return { ok: false, reason: 'no_key' };
  const base = 'https://apis.data.go.kr/B551011/KorService1/';
  const common = '&MobileOS=ETC&MobileApp=yeonolang&_type=json';
  const listUrl =
    base + 'searchKeyword1?serviceKey=' + encodeURIComponent(key) +
    '&numOfRows=' + Math.max(3, Math.min(10, n || 6)) + '&pageNo=1' + common +
    '&keyword=' + encodeURIComponent(q);
  const j = await fetchJsonTimed(listUrl, { Accept: 'application/json' });
  const body = ((j || {}).response || {}).body || {};
  const items = body.items || {};
  const list = Array.isArray(items.item) ? items.item : (items.item ? [items.item] : []);
  const photos = [];
  list.forEach((it) => {
    const img = String(it.firstimage || it.firstimage2 || '').trim();
    if (!/^https?:/i.test(img)) return;
    photos.push({
      id: 'kto' + String(it.contentid || photos.length),
      source: 'kto',
      title: s(it.title, 80) + (it.addr1 ? ' · ' + s(it.addr1, 60) : ''),
      thumb: img,
      preview: img,
      full: img,
      save: img,
      page: 'https://korean.visitkorea.or.kr/detail/ms_detail.do?cotid=' + encodeURIComponent(String(it.contentid || '')),
      author: '한국관광공사',
      license: '출처: 한국관광공사 TourAPI',
    });
  });
  return { ok: photos.length > 0, photos, count: photos.length };
}


/* ---------------------------------------------- 🛍️ 공식 제품 사진 (2026-12-03)
   · 상품명 → 에누리 가격비교 실측 상품(판매처 공식 썸네일·상품명·가격·몰 수) 최대 8개.
   · 쇼핑 URL → 그 페이지의 og:image · twitter:image · JSON-LD(Product.image) · 본문 사진.
   · 네이버 쇼핑·스마트스토어는 서버 접속을 차단(HTTP 418/429)한다 → 주소의 검색어(query)나
     이미 읽은 상품명으로 에누리·공식 카탈로그를 다시 찾고, 그것도 안 되면 '상품명을 함께 넣어 달라'고 사실대로 알린다.
   · 저장: GET ?mode=img-proxy&url=…&name=… — 쇼핑·도서 이미지 도메인 화이트리스트 + 사설망 차단(SSRF).
   새 서버리스 파일을 만들지 않는다(Vercel 12개 한도). */
const PRODUCT_IMG_MAX = 8;
const PRODUCT_URL_RE = /^(https?:\/\/|www\.)/i;

/* 저장 프록시가 열어 주는 쇼핑·도서 이미지 호스트(접미사 일치) */
const IMG_PROXY_HOSTS = [
  'danuri.io', 'enuri.com', 'enuricms.com',
  'pstatic.net', 'phinf.naver.net', 'pstatic.naver.net', 'naver.net',
  'aladin.co.kr', 'yes24.com', 'kyobobook.co.kr', 'bookcube.com',
  'coupangcdn.com', 'gscdn.net', 'gmarket.co.kr', 'auction.co.kr',
  '11st.co.kr', '11st-cdn.com', 'lottecdn.com', 'lotteon.com',
  'ssgcdn.com', 'ssg.com', 'oliveyoung.co.kr', 'musinsa.com',
  'googleusercontent.com', 'wikimedia.org', 'openverse.org',
];

function hostAllowedForImg(host) {
  const h = String(host || '').toLowerCase().replace(/\.$/, '');
  if (!h) return false;
  return IMG_PROXY_HOSTS.some((d) => h === d || h.endsWith('.' + d));
}

/** 이미지 CDN 별 Referer(핫링크 차단 우회) */
function refererForImg(host) {
  const h = String(host || '').toLowerCase();
  if (/danuri\.io$|enuri\.com$/.test(h)) return 'https://price.enuri.com/';
  if (/pstatic\.net$|phinf\.naver\.net$/.test(h)) return 'https://shopping.naver.com/';
  if (/aladin\.co\.kr$/.test(h)) return 'https://www.aladin.co.kr/';
  if (/yes24\.com$/.test(h)) return 'https://www.yes24.com/';
  if (/kyobobook\.co\.kr$/.test(h)) return 'https://www.kyobobook.co.kr/';
  if (/coupangcdn\.com$/.test(h)) return 'https://www.coupang.com/';
  if (/gmarket\.co\.kr$|gscdn\.net$/.test(h)) return 'https://www.gmarket.co.kr/';
  if (/11st/.test(h)) return 'https://www.11st.co.kr/';
  return 'https://' + h + '/';
}

/** 주소 입력 → { url } (www. 는 https 로) */
function parseProductUrl(raw) {
  let t = String(raw == null ? '' : raw).trim();
  if (/^www\./i.test(t)) t = 'https://' + t;
  try {
    const u = new URL(t);
    if (!/^https?:$/.test(u.protocol)) return null;
    return u;
  } catch (_) {
    return null;
  }
}

/* 페이지 안의 JSON-LD(application/ld+json) 를 읽는다 — 쇼핑몰 상품 대표 이미지가 여기 있다. */
function jsonLdBlocks(html) {
  const out = [];
  const re = /<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) && out.length < 12) {
    let raw = String(m[1] || '').replace(/^\s*<!--/, '').replace(/-->\s*$/, '').trim();
    if (!raw) continue;
    try {
      out.push(JSON.parse(raw));
    } catch (_) {
      /* 여러 객체가 줄줄이 붙은 경우 */
      const parts = raw.split(/\}\s*\{/);
      if (parts.length > 1) {
        for (let i = 0; i < parts.length && i < 6; i++) {
          const seg = (i ? '{' : '') + parts[i] + (i < parts.length - 1 ? '}' : '');
          try { out.push(JSON.parse(seg)); } catch (_e) {}
        }
      }
    }
  }
  return out;
}

function walkJsonLd(node, visit, depth) {
  if (!node || depth > 6) return;
  if (Array.isArray(node)) { node.forEach((x) => walkJsonLd(x, visit, depth + 1)); return; }
  if (typeof node !== 'object') return;
  visit(node);
  Object.keys(node).forEach((k) => {
    const v = node[k];
    if (v && typeof v === 'object') walkJsonLd(v, visit, depth + 1);
  });
}

/** JSON-LD Product → { name, brand, price, images[] } */
function jsonLdProductInfo(html) {
  const info = { name: '', brand: '', price: 0, images: [] };
  const push = (raw) => {
    const u = String(raw || '').trim();
    if (!u || !/^(https?:)?\/\//i.test(u)) return;
    const abs = u.indexOf('//') === 0 ? 'https:' + u : u.replace(/^http:/i, 'https:');
    if (!/\{\{/.test(abs) && info.images.indexOf(abs) < 0) info.images.push(abs);
  };
  jsonLdBlocks(html).forEach((blk) => {
    walkJsonLd(blk, (o) => {
      const t = String(o['@type'] || '').toLowerCase();
      if (t.indexOf('product') < 0) return;
      if (!info.name && o.name) info.name = String(o.name);
      if (!info.brand && o.brand) info.brand = typeof o.brand === 'string' ? o.brand : String((o.brand && o.brand.name) || '');
      const img = o.image;
      if (typeof img === 'string') push(img);
      else if (Array.isArray(img)) img.forEach((x) => push(typeof x === 'string' ? x : (x && (x.url || x.contentUrl))));
      else if (img && typeof img === 'object') push(img.url || img.contentUrl);
      const offers = Array.isArray(o.offers) ? o.offers[0] : o.offers;
      const p = offers && (offers.price || offers.lowPrice);
      if (!info.price && p) info.price = Number(String(p).replace(/[^\d.]/g, '')) || 0;
    }, 0);
  });
  return info;
}

/** 상품 페이지 HTML → 대표 이미지 목록(JSON-LD → og/twitter → 본문) */
function productImagesFromHtml(html, finalUrl) {
  const got = officialPagePhotos(html, finalUrl);
  const ld = jsonLdProductInfo(html);
  const photos = [];
  const push = (url, via, label) => {
    const u = String(url || '').trim();
    if (!/^https?:/i.test(u)) return;
    if (photos.some((p) => p.image === u)) return;
    photos.push({ image: u, via, label });
  };
  ld.images.forEach((u, i) => push(u, 'json-ld', '상품 이미지(JSON-LD)' + (i ? ' ' + (i + 1) : '')));
  (got.photos || []).forEach((p) => push(p.save || p.full || p.thumb, p.via || 'body', p.license || ''));
  const name = String(ld.name || got.title || '')
    .replace(/\s*[|｜:]\s*(네이버\s*쇼핑|스마트스토어|브랜드스토어|G마켓|쿠팡|11번가|에누리).*$/, '')
    .trim();
  return { name: name.slice(0, 120), brand: ld.brand || '', price: ld.price || 0, photos, title: got.title || '', host: got.host || '' };
}

/* 주소에서 상품명 후보 — ?query= 검색어가 가장 정확하고, 그다음 경로의 마지막 낱말. */
const SHOP_PATH_WORDS = /^(catalog|products?|goods|item|items|detail|view|shop|store|main|index|category|search|all|list|goodsno|productno)$/i;

function productNameFromUrl(u) {
  const qp = u.searchParams;
  for (const k of ['query', 'q', 'keyword', 'search_query', 'kwd', 'searchKeyword', 'keywordText']) {
    const v = String(qp.get(k) || '').replace(/\+/g, ' ').replace(/\s+/g, ' ').trim();
    if (v && v.length >= 2) return v.slice(0, 60);
  }
  const segs = String(u.pathname || '').split('/').filter(Boolean).map((x) => {
    try { return decodeURIComponent(x); } catch (_) { return x; }
  });
  for (let i = segs.length - 1; i >= 0 && i >= segs.length - 3; i--) {
    const seg = segs[i];
    if (!seg || /^\d+$/.test(seg) || seg.length < 2) continue;
    if (SHOP_PATH_WORDS.test(seg)) continue;
    const clean = seg.replace(/\.(html?|php|aspx?)$/i, '').replace(/[-_+]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (clean.length >= 2 && /[A-Za-z가-힣]/.test(clean)) return clean.slice(0, 60);
  }
  return '';
}

/* 같은 사이트인지(마지막 두 라벨) — 로그인·에러 페이지로 튕겼는지 판별 */
function sameSiteHost(a, b) {
  const base = (h) => String(h || '').toLowerCase().replace(/^www\./, '').split('.').slice(-2).join('.');
  const x = base(a), y = base(b);
  return !!x && !!y && x === y;
}

/* 상품명이 아니라 사이트 이름·로그인·차단 안내가 잡힌 경우 */
const NOT_PRODUCT_NAME = /(로그인|login|sign\s*in|에러|error|접속\s*제한|차단|captcha|보안\s*확인|네이버\s*쇼핑|naver\s*shopping|스마트스토어|쇼핑\s*홈|^home$)/i;

function enuriItemToProduct(x, i) {
  const img = String(x.image || '');
  return {
    id: 'pd' + (i + 1),
    name: x.name || '',
    title: x.name || '',
    image: img,
    imageBig: img,
    thumb: img,
    preview: img,
    save: img,
    full: img,
    price: x.price || 0,
    priceText: x.price ? Number(x.price).toLocaleString('ko-KR') + '원' : '',
    listPrice: x.listPrice || null,
    seller: x.seller || '',
    delivery: x.delivery || '',
    rating: x.rating == null ? null : x.rating,
    reviewCount: x.reviewCount == null ? null : x.reviewCount,
    mallCount: x.mallCount || 0,
    page: x.url || '',
    url: x.url || '',
    source: 'enuri',
    sourceName: '에누리 가격비교',
    license: '출처: 에누리 가격비교 · 판매처 제공 상품 이미지',
    via: 'enuri',
  };
}

/** 상품명 → 에누리 실측 상품(공식 썸네일·가격·판매처) */
async function enuriProducts(q, limit) {
  const n = Math.min(PRODUCT_IMG_MAX, Math.max(4, Number(limit) || 6));
  let out = null;
  try {
    out = await SHOP.searchEnuri(q, Math.min(10, n), false);
  } catch (e) {
    return { ok: false, items: [], total: 0, message: '에누리 가격비교에 연결하지 못했습니다: ' + String((e && e.message) || e).slice(0, 100) };
  }
  const items = ((out && out.items) || []).map(enuriItemToProduct);
  return { ok: items.length > 0, items, total: (out && out.total) || 0, message: (out && out.message) || '' };
}

/**
 * 상품명 또는 쇼핑 URL → { ok, mode, photos[], items[], notes[], sources[] }
 *  photos 와 items 는 같은 항목(사진 렌더러·상품 카드 양쪽에서 쓰도록 필드를 맞춰 둔다).
 */
async function officialProductImages(raw, limit) {
  const q = s(raw, 600).replace(/\s+/g, ' ').trim();
  const n = Math.min(PRODUCT_IMG_MAX, Math.max(4, Number(limit) || 6));
  const out = {
    ok: false, action: 'official-image', q, mode: 'search', url: '', name: '', title: '',
    photos: [], items: [], notes: [], sources: [], popular: SHOP_POPULAR,
  };
  if (!q) { out.reason = 'missing_query'; return out; }

  if (PRODUCT_URL_RE.test(q)) {
    out.mode = 'url';
    const u = parseProductUrl(q);
    if (!u) { out.reason = 'bad_url'; out.message = '주소 형식이 올바르지 않습니다. https://… 로 시작하는 전체 주소를 넣어 주세요.'; return out; }
    out.url = u.toString();
    let pageError = null;
    try {
      const safe = await inspectPublicUrl(u.toString());
      const page = await fetchHtmlSafe(safe.toString());
      /* 로그인·에러 페이지로 튕기면(다른 사이트로 리다이렉트) 그 사진·이름은 상품 것이 아니다 — 쓰지 않는다. */
      const pageHost = (() => { try { return new URL(page.finalUrl).hostname; } catch (_) { return ''; } })();
      if (pageHost && !sameSiteHost(pageHost, u.hostname)) {
        const e = new Error('상품 페이지 대신 ' + pageHost + ' 로 넘어갔습니다(로그인·차단).');
        e.code = 'redirected';
        throw e;
      }
      const got = productImagesFromHtml(page.html, page.finalUrl);
      const junkName = !got.name || NOT_PRODUCT_NAME.test(got.name);
      out.finalUrl = page.finalUrl;
      out.title = junkName ? '' : got.title;
      out.name = junkName ? '' : got.name;
      out.price = got.price;
      if (got.photos.length && !junkName) {
        out.ok = true;
        out.sources.push({ key: 'official', label: '공식 상품 페이지', count: got.photos.length, host: got.host });
        out.photos = got.photos.slice(0, n).map((p, i) => ({
          id: 'of' + (i + 1),
          name: got.name || got.title || (got.host || '상품 페이지') + ' 대표 이미지',
          title: got.name || got.title || (got.host || '상품 페이지') + ' · 대표 이미지',
          image: p.image, imageBig: p.image, thumb: p.image, preview: p.image, save: p.image, full: p.image,
          price: got.price || 0,
          priceText: got.price ? Number(got.price).toLocaleString('ko-KR') + '원' : '',
          seller: got.host || '',
          page: page.finalUrl,
          url: page.finalUrl,
          source: 'official',
          sourceName: '공식 상품 페이지',
          via: p.via,
          license: '출처: ' + (got.host || '상품 페이지') + ' (' + (p.label || '대표 이미지') + ') — 사용 권한은 판매처 정책을 확인하세요.',
        }));
        out.items = out.photos.slice();
        out.notes.push('페이지에서 상품 대표 이미지 ' + got.photos.length + '장을 찾았습니다.');
      } else if (got.photos.length && junkName) {
        out.notes.push('페이지의 대표 이미지가 상품 사진이 아니어서(사이트 로고·로그인 화면) 쓰지 않고, 상품명으로 다시 찾았습니다.');
      }
    } catch (e) {
      pageError = e;
    }
    /* 페이지를 못 열었거나 사진이 없으면 — 주소에서 상품명을 뽑아 에누리에서 다시 찾는다 */
    if (!out.ok) {
      const guess = out.name || productNameFromUrl(u) || '';
      if (pageError) out.notes.push('페이지를 열지 못했습니다: ' + String((pageError && pageError.message) || pageError).slice(0, 120));
      if (guess) {
        out.fallbackQuery = guess;
        const en = await enuriProducts(guess, n);
        out.notes.push('「' + guess + '」 이름으로 실제 판매 상품을 다시 찾았습니다.');
        if (en.ok) {
          out.ok = true;
          out.name = out.name || guess;
          out.items = en.items.slice(0, n);
          out.photos = en.items.slice(0, n);
          out.sources.push({ key: 'enuri', label: '에누리 가격비교', count: out.items.length });
          out.notes.push('이 사진들은 그 페이지의 사진이 아니라 같은 이름으로 판매 중인 상품의 공식 썸네일입니다 — 다른 제품일 수 있습니다.');
        } else if (en.message) {
          out.notes.push(en.message);
        }
      }
    }
    if (!out.ok) {
      const naverish = /(^|\.)naver\.com$/i.test(u.hostname);
      out.reason = pageError ? (pageError.code || 'fetch_failed') : 'no_photo';
      out.naverBlocked = naverish;
      out.message = naverish
        ? '네이버 쇼핑·스마트스토어는 서버 접속을 차단합니다(HTTP 418). 주소만으로는 어떤 상품인지 알 수 없습니다 — 상품명을 함께 넣어 주세요(예: 아기 바디워시).'
        : '이 주소에서 상품 사진을 찾지 못했습니다. 상품명을 함께 넣어 주세요(예: 아기 바디워시).';
    }
    return out;
  }

  const en = await enuriProducts(q, n);
  out.items = en.items.slice(0, n);
  out.photos = en.items.slice(0, n);
  out.ok = out.items.length > 0;
  out.name = q;
  if (out.ok) out.sources.push({ key: 'enuri', label: '에누리 가격비교', count: out.items.length });
  else {
    out.reason = 'no_result';
    out.message = en.message || '실제 판매 중인 상품을 찾지 못했습니다. 상품명을 조금 바꿔 보세요.';
  }
  return out;
}

/** POST { action:'official-image', q:'상품명 또는 쇼핑 URL', limit? } */
async function handleOfficialProductImages(res, body) {
  const started = Date.now();
  const q = s(body && (body.q || body.url || body.query || body.keyword), 600).replace(/\s+/g, ' ').trim();
  if (!q) {
    return send(res, 400, {
      ok: false, action: 'official-image', reason: 'missing_query',
      message: '상품명이나 네이버 쇼핑 URL을 넣어 주세요(예: 아기 바디워시).',
      popular: SHOP_POPULAR,
    });
  }
  const limit = Math.min(PRODUCT_IMG_MAX, Math.max(4, Math.trunc(num(body && body.limit, 6))));
  const out = await officialProductImages(q, limit).catch((e) => ({
    ok: false, action: 'official-image', q, reason: 'internal_error',
    message: '상품 사진을 찾지 못했습니다: ' + String((e && e.message) || e).slice(0, 140),
    items: [], photos: [], notes: [], sources: [], popular: SHOP_POPULAR,
  }));
  out.count = (out.items || out.photos || []).length;
  if (out.ok) {
    out.note = '상품 이미지는 판매처가 제공한 공식 썸네일입니다. 블로그에 쓸 때 출처(판매처)를 밝히고, 가격은 옵션·배송비·쿠폰에 따라 달라질 수 있습니다.';
  }
  out.fetchedAt = new Date().toISOString();
  out.elapsedMs = Date.now() - started;
  return send(res, 200, out);
}

/**
 * GET ?mode=img-proxy&url=…&name=… — 쇼핑·도서 이미지 원클릭 저장(CORS 무관).
 *  · 화이트리스트(IMG_PROXY_HOSTS) 안의 호스트만. 사설 IP·내부망·비http 는 거절(SSRF 차단).
 */
async function handleImageProxy(res, u) {
  const raw = String(u.searchParams.get('url') || u.searchParams.get('u') || '').trim();
  let target;
  try {
    target = new URL(raw);
  } catch (_) {
    return send(res, 400, { ok: false, reason: 'bad_url', message: '이미지 주소(url)가 올바르지 않습니다.' });
  }
  if (!/^https?:$/.test(target.protocol)) {
    return send(res, 400, { ok: false, reason: 'bad_protocol', message: 'http(s) 주소만 받습니다.' });
  }
  const host = target.hostname.toLowerCase();
  if (target.username || target.password) {
    return send(res, 403, { ok: false, reason: 'blocked_url', message: '아이디·비밀번호가 들어간 주소는 열지 않습니다.' });
  }
  if (/^[\d.]+$/.test(host) || host.indexOf(':') > -1) {
    return send(res, 403, { ok: false, reason: 'blocked_url', message: 'IP 주소로 된 이미지 주소는 열지 않습니다.' });
  }
  if (!hostAllowedForImg(host)) {
    return send(res, 403, {
      ok: false, reason: 'host_not_allowed',
      message: '쇼핑·도서 이미지 도메인만 저장 프록시로 열 수 있습니다(' + host + '). 다른 사진은 ?action=photo-dl 을 쓰세요.',
    });
  }
  try {
    const addrs = await require('dns').promises.lookup(host, { all: true });
    if (!addrs.length || addrs.some((a) => ipIsPrivate(a && a.address))) {
      return send(res, 403, { ok: false, reason: 'blocked_url', message: '사설망으로 연결되는 주소는 열지 않습니다.' });
    }
  } catch (_) {
    return send(res, 502, { ok: false, reason: 'dns_failed', message: '이미지 서버 주소를 찾지 못했습니다: ' + host });
  }
  const name = safePhotoName(u.searchParams.get('name'));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(target.toString(), {
      signal: ctrl.signal,
      headers: {
        'User-Agent': PAGE_UA,
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Language': 'ko-KR,ko;q=0.9',
        Referer: refererForImg(host),
      },
    });
    if (!r.ok) {
      return send(res, 502, { ok: false, reason: 'upstream_error', message: '이미지 서버가 사진을 주지 않았습니다(HTTP ' + r.status + ').' });
    }
    const ct = String(r.headers.get('content-type') || '').toLowerCase();
    const declared = Number(r.headers.get('content-length') || 0);
    if (declared && declared > PHOTO_DL_MAX_BYTES) {
      return send(res, 413, { ok: false, reason: 'too_large', message: '이미지가 너무 큽니다(15MB 초과).' });
    }
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length) return send(res, 502, { ok: false, reason: 'empty_image', message: '이미지가 비어 있습니다.' });
    if (buf.length > PHOTO_DL_MAX_BYTES) {
      return send(res, 413, { ok: false, reason: 'too_large', message: '이미지가 너무 큽니다(15MB 초과).' });
    }
    const isImg = /^image\//.test(ct) || /^\xff\xd8|^\x89PNG|^RIFF|^GIF8/.test(buf.slice(0, 4).toString('latin1'));
    if (!isImg) {
      return send(res, 415, { ok: false, reason: 'not_image', message: '이미지가 아닌 응답입니다(' + (ct || 'unknown') + ').' });
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', /^image\//.test(ct) ? ct : 'image/jpeg');
    res.setHeader('Content-Disposition', 'attachment; filename="' + name + '"');
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.end(buf);
  } catch (e) {
    const aborted = e && e.name === 'AbortError';
    return send(res, aborted ? 504 : 502, {
      ok: false,
      reason: aborted ? 'timeout' : 'proxy_failed',
      message: aborted ? '이미지를 20초 안에 받지 못했습니다.' : '이미지를 받지 못했습니다: ' + String((e && e.message) || '').slice(0, 120),
    });
  } finally {
    clearTimeout(timer);
  }
}

async function handleOfficialPhotos(res, u) {
  const rawUrl = s(u.searchParams.get('url'), 600);
  const place = s(u.searchParams.get('place') || u.searchParams.get('q'), 80).replace(/[<>"\\]/g, ' ').replace(/\s+/g, ' ').trim();
  const n = Math.min(OFFICIAL_MAX_IMAGES, Math.max(3, parseInt(u.searchParams.get('n'), 10) || 8));
  const out = { ok: true, action: 'fetch_official_photos', url: rawUrl, place, sources: [], photos: [], notes: [] };

  if (!rawUrl && !place) {
    return send(res, 400, {
      ok: false,
      reason: 'missing_url',
      message: '리조트·장소의 공식 홈페이지 주소(url)나 장소명(place) 중 하나가 필요합니다.',
    });
  }

  /* ① 공식 URL 이 있으면 그 페이지의 대표 이미지·본문 사진을 뽑는다. */
  if (rawUrl) {
    try {
      const start = await inspectPublicUrl(rawUrl);
      const page = await fetchHtmlSafe(start);
      const got = officialPagePhotos(page.html, page.finalUrl);
      out.finalUrl = page.finalUrl;
      out.title = got.title;
      out.description = got.description;
      out.siteName = got.siteName;
      out.photos = got.photos;
      if (got.photos.length) out.sources.push({ key: 'official', label: '공식 홈페이지', count: got.photos.length, host: got.host });
      out.notes.push('출처: 공식 홈페이지(' + (got.host || '') + ') — 사진 사용 권한·출처 표기는 그 사이트 정책을 확인하세요.');
      if (!got.photos.length) {
        out.notes.push('이 페이지에서 대표 이미지(og:image)·본문 사진을 찾지 못했습니다. 페이지가 자바스크립트로 사진을 그리는 경우가 있습니다.');
        // 2차: 페이지가 알려 준 이름으로 공개 소스(위키미디어)를 한 번 더 본다 — 단 '공식 사진 아님'을 분명히 표시.
        const guess = (got.siteName || got.title || '').replace(/[|\-–—].*$/, '').replace(/[<>"\\]/g, ' ').trim();
        if (guess && guess.length >= 2 && guess.length <= 40) {
          try {
            const wm = await searchCommons(guess, Math.min(6, n));
            if (wm && wm.length) {
              wm.slice(0, Math.min(6, n)).forEach((p) => out.photos.push(Object.assign({}, p, { source: 'wikimedia', license: (p.license || 'Wikimedia Commons') + ' · 공식 사진 아님' })));
              out.sources.push({ key: 'wikimedia', label: '위키미디어 커먼즈(참고)', count: out.photos.length });
              out.notes.push('공식 페이지에서 사진을 못 찾아 「' + guess + '」로 위키미디어 커먼즈를 참고한 결과입니다 — 공식 홍보 사진이 아닐 수 있습니다.');
            }
          } catch (_) {}
        }
      }
    } catch (e) {
      out.ok = false;
      out.reason = e.code || 'fetch_failed';
      out.message = String((e && e.message) || '공식 페이지를 읽지 못했습니다.').slice(0, 200);
      out.notes.push('주소를 열지 못해 사진을 만들지 않았습니다. 값을 지어내지 않습니다.');
      if (e.code === 'blocked_url') return send(res, 400, out);
      return send(res, 200, out);
    }
  }

  /* ② 장소명만 있으면 공개 소스(관광공사 → 위키미디어)를 차례로 본다. */
  if (place) {
    try {
      const kto = await searchTourApi(place, n);
      if (kto.ok) {
        out.sources.push({ key: 'kto', label: '한국관광공사 TourAPI', count: kto.photos.length });
        kto.photos.slice(0, n).forEach((p) => out.photos.push(p));
      } else {
        out.notes.push(
          kto.reason === 'no_key'
            ? 'TourAPI 키가 설정되지 않아 관광공사 사진은 건너뛰었습니다(공개 소스만 사용).'
            : '관광공사 검색에서 사진을 찾지 못했습니다.'
        );
      }
    } catch (e) {
      out.notes.push('관광공사 검색 실패: ' + String((e && e.message) || '').slice(0, 80));
    }
    if (out.photos.length < n) {
      try {
        const wm = await searchCommons(place, n - out.photos.length);
        if (wm && wm.length) {
          out.sources.push({ key: 'wikimedia', label: '위키미디어 커먼즈', count: wm.length });
          wm.slice(0, n - out.photos.length).forEach((p) => out.photos.push(Object.assign({}, p, { source: 'wikimedia' })));
        }
      } catch (e) {
        out.notes.push('위키미디어 검색 실패: ' + String((e && e.message) || '').slice(0, 80));
      }
    }
    out.notes.push('위키미디어 사진은 사진마다 라이선스가 다릅니다 — 카드의 라이선스를 확인하고 출처를 남기세요.');
  }

  if (!out.photos.length && out.ok) {
    out.ok = false;
    out.reason = 'no_photo';
    out.message = '이 주소·장소에서 쓸 만한 사진을 찾지 못했습니다. 공식 홈페이지의 객실·전경 페이지 주소를 넣어 보세요.';
  }
  return send(res, 200, out);
}

const arr = (v, max) => (Array.isArray(v) ? v : []).slice(0, max || 12); 
const num = (v, fb) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fb;
};
const round1 = (n) => Math.round(n * 10) / 10;

/* ---------------------------------------------------------------- 🎬 유튜브 자막 추출 */

/**
 * 유튜브 링크 → 자막(스크립트) 텍스트.
 *  - 링크: youtube.com/watch?v= / youtu.be/ / /shorts/ / /embed/ / /live/ / 11자리 ID
 *  - 경로 3단: ① 유튜브 innertube(player) → captionTracks → timedtext
 *              ② 시청 페이지 HTML(ytInitialPlayerResponse) → captionTracks → timedtext
 *              ③ 공개 Invidious 계열 미러(/api/v1/captions) — 서버 IP가 봇으로 막힐 때
 *  - 자막이 없으면 oEmbed/플레이어 메타(제목·채널·길이·설명)만 돌려주고 '자막 없음'을 사실대로 알린다.
 *  - 실패를 감추지 않는다: 어느 경로에서 무엇이 막혔는지 errors[] 에 남긴다.
 */

const YT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const YT_SAFARI_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const YT_ACCEPT_LANG = 'ko-KR,ko;q=0.9,en-US;q=0.7,en;q=0.6';
const YT_TEXT_MAX = 16000;
const YT_ROUTE_BUDGET_MS = 22000; // 자막 경로 전체 예산(서버리스 60초 안에서 여유를 남긴다)
const YT_CACHE_MS = 10 * 60 * 1000;
const ytCache = new Map();

// 자막을 대신 받아 주는 공개 미러(순서대로 시도). 2026-11-18 실측: chocolatemoo53 은 한국어 자막 본문까지 정상.
const YT_MIRRORS = [
  'https://yt.chocolatemoo53.com',
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://iv.melmac.space',
  'https://yewtu.be',
];

// innertube 클라이언트 — VISIONOS 는 자막 baseUrl 이 실제로 살아 있는 경로(실측)
const YT_CLIENTS = [
  {
    key: 'visionos',
    cid: '101',
    client: {
      clientName: 'VISIONOS', clientVersion: '1.02', deviceMake: 'Apple', deviceModel: 'RealityDevice17,1',
      osName: 'visionOS', osVersion: '26.5.23O471', hl: 'ko', gl: 'KR', userAgent: YT_SAFARI_UA,
    },
  },
  {
    key: 'web',
    cid: '1',
    client: { clientName: 'WEB', clientVersion: '2.20240814.00.00', hl: 'ko', gl: 'KR', userAgent: YT_UA },
  },
];

function ytVideoId(raw) {
  const t = String(raw == null ? '' : raw).trim();
  if (!t) return '';
  if (/^[A-Za-z0-9_-]{11}$/.test(t)) return t;
  let u = null;
  try {
    u = new URL(/^https?:\/\//i.test(t) ? t : 'https://' + t);
  } catch (_) {
    return '';
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (host === 'youtu.be') {
    const id = (u.pathname.split('/').filter(Boolean)[0] || '').slice(0, 11);
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : '';
  }
  if (!/(^|\.)youtube(-nocookie)?\.com$/.test(host)) return '';
  const v = String(u.searchParams.get('v') || '');
  if (/^[A-Za-z0-9_-]{11}$/.test(v)) return v;
  const m = /\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/.exec(u.pathname);
  return m ? m[1] : '';
}

async function ytFetch(url, init, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms || 10000);
  try {
    return await fetch(url, Object.assign({ redirect: 'follow' }, init || {}, { signal: ctrl.signal }));
  } finally {
    clearTimeout(timer);
  }
}

/** 문자열 안의 JSON 객체를 중괄호 균형으로 정확히 잘라낸다(정규식은 긴 HTML 에서 깨진다) */
function ytGrabObject(src, fromIdx) {
  const start = String(src).indexOf('{', fromIdx);
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (esc) { esc = false; continue; }
    if (c === '\\') { esc = true; continue; }
    if (inStr) { if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return null;
}

function ytPlayerOf(html) {
  const src = String(html || '');
  const idx = src.indexOf('ytInitialPlayerResponse');
  if (idx < 0) return null;
  const raw = ytGrabObject(src, idx);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

function ytMetaFromPlayer(p) {
  const v = (p && p.videoDetails) || {};
  const len = Number(v.lengthSeconds);
  return {
    title: s(v.title, 200),
    author: s(v.author, 100),
    lengthSec: Number.isFinite(len) && len > 0 ? Math.round(len) : null,
    description: s(v.shortDescription, 4000),
  };
}

function ytTracksOf(p) {
  const t = p && p.captions && p.captions.playerCaptionsTracklistRenderer && p.captions.playerCaptionsTracklistRenderer.captionTracks;
  return Array.isArray(t) ? t : [];
}

function ytLangScore(t) {
  const lang = String((t && t.languageCode) || '').toLowerCase();
  const asr = String((t && t.kind) || '') === 'asr' ? 1 : 0;
  const rank = lang.indexOf('ko') === 0 ? 0 : lang.indexOf('en') === 0 ? 2 : 3;
  return rank * 2 + asr;
}

function ytPickTrack(tracks) {
  const list = (tracks || []).slice().sort((a, b) => ytLangScore(a) - ytLangScore(b));
  return list[0] || null;
}

function ytDecode(t) {
  return String(t == null ? '' : t)
    .replace(/&#(\d+);/g, (_, d) => {
      const n = parseInt(d, 10);
      return Number.isFinite(n) ? String.fromCodePoint(Math.min(0x10ffff, n)) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const n = parseInt(h, 16);
      return Number.isFinite(n) ? String.fromCodePoint(Math.min(0x10ffff, n)) : '';
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function ytCleanLine(t) {
  return ytDecode(String(t == null ? '' : t).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function ytCuesFromJson3(text) {
  let j = null;
  try {
    j = JSON.parse(text);
  } catch (_) {
    return [];
  }
  const events = (j && Array.isArray(j.events) && j.events) || [];
  const out = [];
  events.forEach((e) => {
    const segs = (e && e.segs) || [];
    const line = ytCleanLine(segs.map((x) => (x && x.utf8) || '').join(''));
    if (line) out.push({ at: num(e.tStartMs, 0) / 1000, text: line });
  });
  return out;
}

function ytCuesFromVtt(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let cur = null;
  lines.forEach((raw) => {
    const t = raw.trim();
    if (!t) { cur = null; return; }
    if (/^WEBVTT/i.test(t) || /^Kind:/i.test(t) || /^Language:/i.test(t) || /^NOTE\b/i.test(t)) return;
    const tm = /^(\d{1,2}:\d{2}:\d{2}\.\d{1,3}|\d{2}:\d{2}\.\d{1,3})\s*-->/.exec(t);
    if (tm) {
      const parts = tm[1].split(':').map(Number);
      const at = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
      cur = { at: at, text: '' };
      out.push(cur);
      return;
    }
    if (!cur) return;
    cur.text = ((cur.text ? cur.text + ' ' : '') + t).trim();
  });
  return out.map((c) => ({ at: c.at, text: ytCleanLine(c.text) })).filter((c) => c.text);
}

function ytCuesFromXml(text) {
  const out = [];
  const re = /<text[^>]*start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g;
  let m;
  while ((m = re.exec(String(text || '')))) {
    const line = ytCleanLine(m[2]);
    if (line) out.push({ at: num(m[1], 0), text: line });
  }
  return out;
}

/** 자동 자막의 롤링 중복을 걷어내고 읽기 좋은 줄로 잇는다 */
function ytJoinCues(cues) {
  const parts = [];
  let tail = '';
  (cues || []).forEach((c) => {
    const t = ytCleanLine(c && c.text).replace(/\s+/g, ' ').trim();
    if (!t) return;
    // 자동 자막은 앞 조각의 꼬리를 다시 겹처 준다. 겹치는 만큼만 잘라 새 부분만 붙인다.
    const max = Math.min(90, tail.length, t.length);
    let cut = 0;
    for (let k = max; k >= 8; k--) {
      if (tail.slice(-k).toLowerCase() === t.slice(0, k).toLowerCase()) {
        cut = k;
        break;
      }
    }
    const add = t.slice(cut).trim();
    if (!add) return;
    if (parts.length && parts[parts.length - 1] === add) return;
    parts.push(add);
    tail = (tail + ' ' + add).slice(-140);
  });
  let out = '';
  let line = '';
  parts.forEach((p) => {
    if (!line) line = p;
    else if (line.length + p.length + 1 <= 220) line += ' ' + p;
    else {
      out += (out ? '\n' : '') + line;
      line = p;
    }
  });
  if (line) out += (out ? '\n' : '') + line;
  return out;
}

/** timedtext — json3 → vtt → xml 순서로 시도. 빈 응답(자막 차단)이면 빈 배열 */
async function ytTimedText(baseUrl) {
  if (!baseUrl) return [];
  const tries = [
    { url: baseUrl + '&fmt=json3', kind: 'json3' },
    { url: baseUrl + '&fmt=vtt', kind: 'vtt' },
    { url: baseUrl, kind: 'xml' },
  ];
  for (const t of tries) {
    try {
      const r = await ytFetch(t.url, { headers: { 'User-Agent': YT_UA, 'Accept-Language': YT_ACCEPT_LANG } }, 9000);
      if (!r.ok) continue;
      const body = await r.text();
      if (!body || body.length < 20) continue;
      let cues = t.kind === 'json3' ? ytCuesFromJson3(body) : t.kind === 'vtt' ? ytCuesFromVtt(body) : ytCuesFromXml(body);
      if (!cues.length) {
        const vtt = ytCuesFromVtt(body);
        cues = vtt.length ? vtt : ytCuesFromXml(body);
      }
      if (cues.length) return cues;
    } catch (_) {}
  }
  return [];
}

async function ytRouteInnertube(id, errors) {
  for (const c of YT_CLIENTS) {
    try {
      const r = await ytFetch(
        'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': c.client.userAgent,
            'X-Youtube-Client-Name': c.cid,
            'X-Youtube-Client-Version': c.client.clientVersion,
            'Accept-Language': YT_ACCEPT_LANG,
          },
          body: JSON.stringify({ context: { client: c.client }, videoId: id, contentCheckOk: true, racyCheckOk: true }),
        },
        11000,
      );
      if (!r.ok) {
        errors.push('innertube/' + c.key + ': HTTP ' + r.status);
        continue;
      }
      const p = await r.json().catch(() => null);
      const status = (p && p.playabilityStatus && p.playabilityStatus.status) || '';
      const reason = (p && p.playabilityStatus && p.playabilityStatus.reason) || '';
      const meta = ytMetaFromPlayer(p);
      const tracks = ytTracksOf(p);
      if (!tracks.length) {
        errors.push('innertube/' + c.key + ': 자막 목록 없음' + (status ? ' (' + status + (reason ? ' · ' + String(reason).slice(0, 60) : '') + ')' : ''));
        continue;
      }
      const track = ytPickTrack(tracks);
      const cues = await ytTimedText(track && track.baseUrl);
      if (!cues.length) {
        errors.push('innertube/' + c.key + ': 자막 본문 비어 있음(차단)');
        continue;
      }
      return { route: 'innertube/' + c.key, meta, tracks, track, cues, errors };
    } catch (e) {
      errors.push('innertube/' + c.key + ': ' + String((e && e.message) || e).slice(0, 80));
    }
  }
  return null;
}

async function ytRouteWatch(id, errors) {
  try {
    const r = await ytFetch(
      'https://www.youtube.com/watch?v=' + encodeURIComponent(id) + '&hl=ko&gl=KR&has_verified=1&bpctr=9999999999',
      { headers: { 'User-Agent': YT_UA, 'Accept-Language': YT_ACCEPT_LANG } },
      12000,
    );
    if (!r.ok) {
      errors.push('watch: HTTP ' + r.status);
      return null;
    }
    const html = await r.text();
    const p = ytPlayerOf(html);
    if (!p) {
      errors.push('watch: 플레이어 정보를 찾지 못했습니다');
      return null;
    }
    const meta = ytMetaFromPlayer(p);
    const tracks = ytTracksOf(p);
    if (!tracks.length) {
      const st = (p.playabilityStatus && p.playabilityStatus.status) || '';
      const rs = (p.playabilityStatus && p.playabilityStatus.reason) || '';
      errors.push('watch: 자막 목록 없음' + (st ? ' (' + st + (rs ? ' · ' + String(rs).slice(0, 60) : '') + ')' : ''));
      return { route: 'watch', meta, tracks: [], track: null, cues: [], errors };
    }
    const track = ytPickTrack(tracks);
    const cues = await ytTimedText(track && track.baseUrl);
    if (!cues.length) {
      errors.push('watch: 자막 본문 비어 있음(차단)');
      return { route: 'watch', meta, tracks, track, cues: [], errors };
    }
    return { route: 'watch', meta, tracks, track, cues, errors };
  } catch (e) {
    errors.push('watch: ' + String((e && e.message) || e).slice(0, 80));
    return null;
  }
}

async function ytRouteMirror(id, started, errors) {
  for (const host of YT_MIRRORS) {
    if (Date.now() - started > YT_ROUTE_BUDGET_MS) {
      errors.push('mirror: 시간 예산 초과로 남은 미러 생략');
      break;
    }
    const name = host.replace(/^https:\/\//, '');
    try {
      let meta = { title: '', author: '', lengthSec: null, description: '' };
      let caps = [];
      try {
        const vr = await ytFetch(
          host + '/api/v1/videos/' + encodeURIComponent(id) + '?fields=title,author,lengthSeconds,description',
          { headers: { 'User-Agent': YT_UA, Accept: 'application/json' } },
          9000,
        );
        if (vr.ok) {
          const vj = await vr.json().catch(() => null);
          if (vj && !vj.error) {
            const len = Number(vj.lengthSeconds);
            meta = {
              title: s(vj.title, 200),
              author: s(vj.author, 100),
              lengthSec: Number.isFinite(len) && len > 0 ? Math.round(len) : null,
              description: s(vj.description, 4000),
            };
            caps = Array.isArray(vj.captions) ? vj.captions : [];
          }
        }
      } catch (_) {}
      if (!caps.length) {
        const cr = await ytFetch(host + '/api/v1/captions/' + encodeURIComponent(id), { headers: { 'User-Agent': YT_UA, Accept: 'application/json' } }, 9000);
        if (cr.ok) {
          const cj = await cr.json().catch(() => null);
          caps = (cj && Array.isArray(cj.captions) && cj.captions) || [];
        }
      }
      if (!caps.length) {
        errors.push('mirror/' + name + ': 자막 목록 없음');
        continue;
      }
      // 미러마다 필드명이 다르다(languageCode / language_code). 자동 생성 여부는 라벨로도 판별한다.
      const normCaps = caps
        .map((c) => ({
          languageCode: String((c && (c.languageCode || c.language_code)) || ''),
          kind: String((c && c.kind) || '') || (/\(auto-generated\)/i.test(String((c && c.label) || '')) ? 'asr' : ''),
          label: String((c && c.label) || ''),
          url: String((c && c.url) || ''),
        }))
        .filter((c) => c.url);
      if (!normCaps.length) {
        errors.push('mirror/' + name + ': 자막 URL 없음');
        continue;
      }
      const cap = normCaps.slice().sort((a, b) => ytLangScore(a) - ytLangScore(b))[0];
      const tr = await ytFetch(host + cap.url, { headers: { 'User-Agent': YT_UA, 'Accept-Language': YT_ACCEPT_LANG } }, 12000);
      const body = tr.ok ? await tr.text() : '';
      const cues = body ? (ytCuesFromVtt(body).length ? ytCuesFromVtt(body) : ytCuesFromXml(body)) : [];
      if (!cues.length) {
        errors.push('mirror/' + name + ': 자막 본문 비어 있음');
        continue;
      }
      return { route: 'mirror/' + name, meta, caps: normCaps, cap, cues, errors };
    } catch (e) {
      errors.push('mirror/' + name + ': ' + String((e && e.message) || e).slice(0, 80));
    }
  }
  return null;
}

async function ytOembed(id) {
  try {
    const r = await ytFetch(
      'https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id),
      { headers: { 'User-Agent': YT_UA, Accept: 'application/json' } },
      8000,
    );
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    if (!j) return null;
    return { title: s(j.title, 200), author: s(j.author_name, 100), lengthSec: null, description: '' };
  } catch (_) {
    return null;
  }
}

const YT_LANG_LABEL = { ko: '한국어', en: '영어', ja: '일본어', 'zh-hans': '중국어(간체)', 'zh-hant': '중국어(번체)', de: '독일어', es: '스페인어', fr: '프랑스어', 'pt-br': '포르투갈어', ru: '러시아어' };

async function ytTranscript(id) {
  const started = Date.now();
  const errors = [];
  const out = {
    ok: false,
    action: 'youtube_transcript',
    videoId: id,
    url: 'https://www.youtube.com/watch?v=' + id,
    title: '',
    author: '',
    lengthSec: null,
    description: '',
    langCode: '',
    langLabel: '',
    auto: false,
    source: '',
    route: '',
    cuesNum: 0,
    chars: 0,
    truncated: false,
    text: '',
    notes: [],
    errors,
  };

  let hit = null;
  hit = await ytRouteInnertube(id, errors);
  if (!hit || !hit.cues.length) {
    const w = await ytRouteWatch(id, errors);
    if (w && w.cues.length) hit = w;
    else if (w && w.meta && !hit) hit = w;
  }
  if (!hit || !hit.cues.length) {
    const m = await ytRouteMirror(id, started, errors);
    if (m) hit = m;
  }

  const meta = (hit && hit.meta) || {};
  out.title = s(meta.title, 200);
  out.author = s(meta.author, 100);
  out.lengthSec = meta.lengthSec == null ? null : meta.lengthSec;
  out.description = s(meta.description, 4000);

  if (hit && hit.cues && hit.cues.length) {
    const text = ytJoinCues(hit.cues);
    const track = hit.track || hit.cap || null;
    out.ok = true;
    out.route = hit.route;
    out.source = hit.route.indexOf('mirror/') === 0 ? 'invidious-mirror' : hit.route.indexOf('innertube/') === 0 ? 'youtube-innertube' : 'youtube-watch';
    out.langCode = s(track && track.languageCode, 12) || '';
    out.langLabel = YT_LANG_LABEL[out.langCode.toLowerCase()] || out.langCode || '';
    out.auto =
      String((track && track.kind) || '') === 'asr' ||
      /auto-generated/i.test(String((track && track.label) || '')) ||
      /auto-generated/i.test(String((track && track.name && track.name.simpleText) || ''));
    out.cuesNum = hit.cues.length;
    out.chars = text.length;
    out.truncated = text.length >= YT_TEXT_MAX;
    out.text = text;
    out.notes.push('경로: ' + out.route + (out.auto ? ' · 자동 생성 자막(오탈자·오인식이 있을 수 있습니다)' : ''));
    if (out.truncated) out.notes.push('자막이 ' + YT_TEXT_MAX.toLocaleString('en-US') + '자를 넘어 앞부분만 담았습니다.');
    return out;
  }

  if (!out.title) {
    const oe = await ytOembed(id);
    if (oe) {
      out.title = oe.title;
      out.author = oe.author;
    }
  }

  if (!out.title) {
    out.reason = 'not_found';
    out.message = '이 영상의 정보를 가져오지 못했습니다. 링크가 비공개·삭제·연령 제한 영상이거나, 유튜브가 이 서버 IP를 막은 경우입니다.';
    return out;
  }

  out.reason = 'no_captions';
  out.message =
    '자막을 받지 못했습니다. 유튜브가 이 영상의 자막을 주지 않았거나(자막 없음), 서버 IP를 봇으로 막았습니다. ' +
    '제목·채널·설명만 가져왔으니 그 내용으로 진행하거나, 유튜브 화면에서 자막을 복사해 [참고 자료]에 붙여넣어 주세요.';
  return out;
}

async function handleYoutubeTranscript(res, body) {
  const raw = s(body.url || body.link || body.query || body.video, 300);
  const id = ytVideoId(raw);
  if (!id) {
    return send(res, 400, {
      ok: false,
      action: 'youtube_transcript',
      reason: 'bad_youtube_url',
      message: '유튜브 링크가 아닙니다. youtube.com/watch?v=… / youtu.be/… / /shorts/… 형식이나 11자리 영상 ID를 넣어 주세요.',
    });
  }
  const hit = ytCache.get(id);
  if (hit && Date.now() - hit.at < YT_CACHE_MS) {
    return send(res, 200, Object.assign({}, hit.value, { cached: true }));
  }
  let out;
  try {
    out = await ytTranscript(id);
  } catch (e) {
    return send(res, 200, {
      ok: false,
      action: 'youtube_transcript',
      videoId: id,
      reason: 'extract_failed',
      message: '자막 추출 중 오류가 났습니다: ' + String((e && e.message) || e).slice(0, 160),
    });
  }
  if (out.ok) ytCache.set(id, { at: Date.now(), value: out });
  return send(res, 200, out);
}

/* ---------------------------------------------------------------- 스키마 */

const SCHEMA_BLOG = {
  type: 'object',
  properties: {
    titles: {
      type: 'array',
      description: '제목 3종 — 호기심형 / SEO형(네이버 검색어 앞쪽) / 친근형(일상 말투) 순서, 각 30자 이내·숫자 1개·질문/대비 1개',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['호기심형', 'SEO형', '친근형'] },
          text: { type: 'string' },
        },
        required: ['type', 'text'],
      },
    },
    tags: {
      type: 'array',
      description: '핵심 태그 정확히 10개 — 네이버·티스토리 태그칸에 그대로 넣을 수 있는 짧은 명사구(공백 없이, # 없이, 2~14자)',
      items: { type: 'string' },
    },
    stickers: {
      type: 'array',
      description: '본문에 넣은 여우 스티커 2~3개 (id는 지정 목록 중 하나, where는 들어간 자리 설명)',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '여우 스티커 id (허용 목록 중 하나)' },
          where: { type: 'string', description: '어느 소제목 앞/뒤에 넣었는지 20자 내외' },
        },
        required: ['id'],
      },
    },
    seoKeywords: {
      type: 'array',
      description: '네이버 검색으로 실제 유입될 검색어 5~7개 (띄어쓰기 포함 한국어 명사구, # 없이) — 본문에 실제로 배치한 표현 그대로',
      items: { type: 'string' },
    },
    gaps: {
      type: 'array',
      description: '경쟁 인기 글이 비워 둔 빈틈 2개 — 각 1~2문장',
      items: { type: 'string' },
    },
    body: { type: 'string', description: '완성된 마크다운 본문 (표·도입 3줄 훅·[📸 사진: 묘사 | search: 영문검색어] 2~3곳·솔직한 단점·검색어 5~7개 자연 배치·끝에 해시태그 한 줄 포함)' },
    warnings: {
      type: 'array',
      description: '내가 확인하지 못해 [확인 필요]로 남긴 값·사실 목록',
      items: { type: 'string' },
    },
  },
  required: ['titles', 'gaps', 'body'],
};

const SCHEMA_VIDEO = {
  type: 'object',
  properties: {
    format: {
      type: 'string',
      description: '고른 7가지 적응형 포맷 1개 — 예: 💸 머니무브형 / 📊 수치·쏠림형',
    },
    hooks: {
      type: 'array',
      description: '첫 2초 후킹 멘트 3종',
      items: {
        type: 'object',
        properties: {
          tag: { type: 'string', description: '질문형 · 숫자형 · 반전형 같은 짧은 유형명' },
          text: { type: 'string', description: '실제로 말할 문장 (25자 내외)' },
        },
        required: ['tag', 'text'],
      },
    },
    cuts: {
      type: 'array',
      description: '컷 설계도 — 편집 순서대로',
      items: {
        type: 'object',
        properties: {
          clipIndex: { type: 'integer', description: 'clips 배열의 0부터 시작하는 인덱스' },
          startSec: { type: 'number', description: '해당 클립의 in~out 안에서 잘라 쓸 시작 초' },
          endSec: { type: 'number', description: '해당 클립의 in~out 안에서 잘라 쓸 끝 초' },
          caption: { type: 'string', description: '이 컷의 화면 자막 한 줄 — 실측 수치 중심, 20자 이내' },
          narration: { type: 'string', description: '이 컷의 나레이션 — 숫자 낭독 없이 의미만, 공백 포함 45~60자' },
          transition: { type: 'string', enum: ['cut', 'fade', 'slide', 'zoom'] },
        },
        required: ['clipIndex', 'startSec', 'endSec', 'caption', 'transition'],
      },
    },
    bgm: {
      type: 'object',
      properties: {
        ducking: { type: 'string', description: '덕링 타이밍·세기 한 줄 지시' },
        notes: { type: 'array', items: { type: 'string' } },
      },
      required: ['ducking'],
    },
    pinnedComment: { type: 'string', description: '고정 댓글 — 폭스 증시노트 링크 · 티스토리 링크 · 시청자 질문 1개' },
    warnings: { type: 'array', items: { type: 'string' } },
  },
  required: ['hooks', 'cuts', 'bgm'],
};

const SCHEMA_YT = {
  type: 'object',
  properties: {
    gaps: {
      type: 'array',
      description: '경쟁 영상이 비워 둔 빈틈 2가지',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '빈틈 한 줄 제목 (20자 내외)' },
          why: { type: 'string', description: '왜 비어 있는지 (1문장)' },
          how: { type: 'string', description: '내가 채우는 방법 (1문장)' },
        },
        required: ['title', 'why', 'how'],
      },
    },
    shorts: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '쇼츠 제목 (32자 이내)' },
        hook: { type: 'string', description: '첫 2초 후킹 멘트' },
        scenes: {
          type: 'array',
          description: '0~2초 후킹 → 3~40초 핵심 3컷 → 41~50초 엔딩',
          items: {
            type: 'object',
            properties: {
              time: { type: 'string', description: '예: 0-2초' },
              line: { type: 'string', description: '말할 문장 + 화면 지시' },
            },
            required: ['time', 'line'],
          },
        },
        cta: { type: 'string' },
      },
      required: ['title', 'hook', 'scenes'],
    },
    warnings: { type: 'array', items: { type: 'string' } },
  },
  required: ['gaps', 'shorts'],
};

const SCHEMA_SHORTS = {
  type: 'object',
  properties: {
    format: {
      type: 'string',
      description: '고른 7가지 적응형 포맷 1개 — 예: 💸 머니무브형 / 🎯 조건·시초가 시나리오형',
    },
    title: { type: 'string', description: '쇼츠 제목 (32자 이내)' },
    hook: { type: 'string', description: '0~2초 후킹 멘트 — 인사 없이 질문·숫자·반전' },
    scenes: {
      type: 'array',
      description: '5~8컷 맞춤형(컷1 훅, 마지막 컷 확인 기준 1·2·3) — 컷당 8~9초, 총 45~60초',
      items: {
        type: 'object',
        properties: {
          time: { type: 'string', description: '예: 3-13초' },
          caption: { type: 'string', description: '화면 자막 — 실측 수치 그대로, 공백 포함 15~20자' },
          narration: { type: 'string', description: '말할 문장 — 숫자 낭독 없이 의미만, 공백 포함 45~60자(두 문장)' },
          line: { type: 'string', description: 'narration 과 같은 말(호환용)' },
        },
        required: ['time', 'line'],
      },
    },
    ending: { type: 'string', description: '마지막 컷 마무리 — 폭스 증시노트 멘트 포함' },
    captionGuide: { type: 'string', description: '자막 스타일 권장 1줄' },
    pinnedComment: { type: 'string', description: '고정 댓글 — 폭스 증시노트 링크 · 티스토리 링크 · 시청자 질문 1개' },
    hashtags: { type: 'array', description: '해시태그 8~12개(# 없이, #shorts 포함)', items: { type: 'string' } },
    warnings: { type: 'array', items: { type: 'string' } },
  },
  required: ['title', 'hook', 'scenes', 'ending'],
};

/* ---------------- 톤 변환 · AI 티 빼기 · 1타 3피 · SEO 태그 · 마무리 박스 스키마 */

const SCHEMA_REWRITE = {
  type: 'object',
  properties: {
    body: { type: 'string', description: '톤을 바꾼 완성 본문 (마크다운)' },
    changed: { type: 'array', description: '실제로 바꾼 점 2~4개 — 한 줄씩', items: { type: 'string' } },
    warnings: { type: 'array', items: { type: 'string' } },
  },
  required: ['body'],
};

const SCHEMA_NAVER = {
  type: 'object',
  properties: {
    title: { type: 'string', description: '네이버 블로그용 제목 — 28자 이내, 검색어를 앞쪽에' },
    body: { type: 'string', description: '네이버 블로그용으로 다시 쓴 완성 본문 (마크다운 · 링크·사진 태그 없이)' },
    tags: { type: 'array', description: '네이버 검색 유입용 해시태그 10개 (# 없이)', items: { type: 'string' } },
    changed: { type: 'array', description: '원문과 실제로 다르게 쓴 점 2~4개', items: { type: 'string' } },
    warnings: { type: 'array', items: { type: 'string' } },
  },
  required: ['title', 'body'],
};

const SCHEMA_HUMANIZE = {
  type: 'object',
  properties: {
    body: { type: 'string', description: '사람 말투로 다듬은 완성 본문 (마크다운)' },
    removed: {
      type: 'array',
      description: '본문에서 실제로 걷어낸 기계적 상투어·수식어 (지운 것만, 없으면 빈 배열)',
      items: { type: 'string' },
    },
    warnings: { type: 'array', items: { type: 'string' } },
  },
  required: ['body'],
};

const SCHEMA_MULTI = {
  type: 'object',
  properties: {
    insta: {
      type: 'object',
      properties: {
        lines: { type: 'array', description: '인스타·스레드용 3줄 요약 — 각 45자 이내, 첫 줄이 훅', items: { type: 'string' } },
        hashtags: { type: 'array', description: '본문 소재 해시태그 10개 (# 없이)', items: { type: 'string' } },
      },
      required: ['lines', 'hashtags'],
    },
    shorts: SCHEMA_SHORTS,
    warnings: { type: 'array', items: { type: 'string' } },
  },
  required: ['insta', 'shorts'],
};

const SCHEMA_SEO = {
  type: 'object',
  properties: {
    keywords: {
      type: 'array',
      description: '네이버 검색 유입 키워드 10개 — 실제로 검색될 법한 한국어 명사 조합(띄어쓰기 포함, # 없이)',
      items: { type: 'string' },
    },
    hashtags: { type: 'array', description: '본문 기반 해시태그 10개 (# 없이, 공백 없는 형태)', items: { type: 'string' } },
    warnings: { type: 'array', items: { type: 'string' } },
  },
  required: ['keywords', 'hashtags'],
};

const SCHEMA_CLOSING = {
  type: 'object',
  properties: {
    question: { type: 'string', description: '본문 말미에 붙일 댓글 유도 질문 한 문장 (상투적인 "어떠셨나요?" 금지)' },
    boxTitle: { type: 'string', description: '링크 안내 박스 제목 (예: 🔗 이 글에서 나온 링크)' },
    items: {
      type: 'array',
      description: '박스에 넣을 안내 항목 2~3개 — label 은 무엇을 넣을지, hint 는 독자에게 필요한 이유',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', description: '예: 예약·특가 링크' },
          hint: { type: 'string', description: '예: 요금은 날짜마다 다르니 예약 화면에서 확인' },
        },
        required: ['label', 'hint'],
      },
    },
    warnings: { type: 'array', items: { type: 'string' } },
  },
  required: ['question', 'items'],
};

/* 내 블로거(4번) 양식 자동 분석 — 구조·호흡·기호·말투 DNA만 뽑는다 */
const SCHEMA_STYLE = {
  type: 'object',
  properties: {
    styleName: { type: 'string', description: '블로그에서 확인되는 필명·블로그 이름 (모르면 "내 블로그")' },
    structure: {
      type: 'array',
      description: '이 글의 구성 뼈대 5~7단계 — 위에서부터 실제 순서대로, 각 20자 내외',
      items: { type: 'string' },
    },
    rhythm: { type: 'string', description: '문단 호흡 — 몇 문장씩 끊는지, 사진·표·인용구를 어디에 두는지 1~2문장' },
    symbols: {
      type: 'array',
      description: '실제로 쓰는 기호·박스 습관 3~5개 (예: > 소제목 인용구, 1️⃣ 단계 번호, | 표 |)',
      items: { type: 'string' },
    },
    tone: { type: 'string', description: '말투 DNA — 어미(해요체/반말/보도체), 1인칭 정도, 문장 길이를 1~2문장으로' },
    avoid: {
      type: 'array',
      description: '이 글에서 확인되는 금기·주의 2~4개 (예: 결말 스포 금지, 가격은 날짜와 함께)',
      items: { type: 'string' },
    },
  },
  required: ['styleName', 'structure', 'rhythm', 'symbols', 'tone'],
};

/* ✨ 2차 검수·다듬기 — 원문 구조는 유지하고 문장만 교정한다 */
const SCHEMA_PROOF = {
  type: 'object',
  properties: {
    body: { type: 'string', description: '교정을 마친 완성 본문 (원문의 소제목·표·[📸 사진] 자리·[확인 필요]를 그대로 유지)' },
    fixes: {
      type: 'array',
      description: '무엇을 고쳤는지 2~3줄 (각 40자 내외, 사실대로)',
      items: { type: 'string' },
    },
    warnings: { type: 'array', description: '발행 전에 사람이 확인해야 할 값·사실', items: { type: 'string' } },
  },
  required: ['body', 'fixes'],
};

/* 🎬 4번 내 유튜버/쇼츠 양식 자동 분석 — 훅·템포·자막·말투 DNA만 뽑는다 */
const SCHEMA_SHORTS_STYLE = {
  type: 'object',
  properties: {
    styleName: { type: 'string', description: '채널·영상에서 확인되는 이름 (모르면 "내 쇼츠")' },
    hook: { type: 'string', description: '첫 3초 훅 패턴 — 어떤 문장으로 시작하는지, 예시 패턴과 길이를 1~2문장' },
    pacing: { type: 'string', description: '컷·템포 리듬 — 몇 초마다 전환하는지, 한 컷의 문장 길이를 1~2문장' },
    captionRule: { type: 'string', description: '자막·기호 습관 — 한 줄 길이, 강조 방식, 이모지·숫자 표기 1~2문장' },
    tone: { type: 'string', description: '말투/성우 톤 — 어미, 속도, 감정 높낮이를 1~2문장' },
    avoid: {
      type: 'array',
      description: '이 채널이 지키는 금기·주의 2~4개 (예: 결말 스포 금지, 가격은 날짜와 함께)',
      items: { type: 'string' },
    },
  },
  required: ['styleName', 'hook', 'pacing', 'captionRule', 'tone'],
};

/* 🎬 쇼츠 대본 생성 — 3초 훅 · 컷별 대사·자막·화면 지시 */
const SCHEMA_SHORT_SCRIPT = {
  type: 'object',
  properties: {
    title: { type: 'string', description: '쇼츠 제목 (32자 이내, 클릭하고 싶은 한 줄)' },
    titleOptions: {
      type: 'array',
      description: '쇼츠 제목 3안 — 호기심형 / 숫자 직격형 / 비교형 순서, 각 32자 이내',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['호기심형', '숫자 직격형', '비교형'] },
          text: { type: 'string' },
        },
        required: ['type', 'text'],
      },
    },
    hook: { type: 'string', description: '첫 3초에 실제로 말할 문장 (인사 없이 바로, 20자 내외)' },
    hookCaption: { type: 'string', description: '첫 3초 화면에 띄울 자막 (공백 포함 15~20자)' },
    beats: {
      type: 'array',
      description: '3초 훅 뒤 본문 컷 4~7개 — 시간 오름차순',
      items: {
        type: 'object',
        properties: {
          at: { type: 'string', description: '"0:03–0:09" 같은 초 구간 (겹치지 않게)' },
          spoken: { type: 'string', description: '이 컷에서 실제로 말할 문장 (한 컷에 1~2문장)' },
          caption: { type: 'string', description: '화면에 띄울 자막 (공백 포함 15~20자)' },
          shot: { type: 'string', description: '화면 지시 — 무엇을 찍거나 보여줄지 한 줄' },
        },
        required: ['at', 'spoken', 'caption', 'shot'],
      },
    },
    ending: {
      type: 'object',
      properties: {
        spoken: { type: 'string', description: '마지막 3~5초에 말할 문장 (여운 + 저장 유도)' },
        caption: { type: 'string', description: '마지막 자막 (15~20자)' },
      },
      required: ['spoken'],
    },
    captionGuide: { type: 'string', description: '자막 스타일 권장 1줄 — 어떤 폰트·위치·강조가 맞는지와 이유' },
    seriesBadge: { type: 'string', description: 'MP4 상단 칩용 시리즈 뱃지 (12자 이내 · 영문 2~3단어 대문자 또는 한글 8자)' },
    ttsVoice: { type: 'string', description: '나레이션 톤 지시 1줄 (예: "차분한 남성 · 또박또박 · 숫자는 또렷하게")' },
    hookTitle: { type: 'string', description: '첫 1.5초 화면 절반을 채우는 대형 훅 타이틀 (12자 이내 — 숫자·질문·반전 중 하나)' },
    highlightWords: { type: 'array', description: '카라오케 자막에서 노랗게 강조할 핵심 단어 3~6개 (숫자·고유명사 위주, 조사 없이)', items: { type: 'string' } },
    bgmMood: { type: 'string', description: 'BGM 분위기 한 단어 — news | calm | tension | upbeat 중 하나' },
    hookAB: {
      type: 'object',
      description: '첫 3초 훅 A/B 2버전 — 같은 사실을 경고형·기회형 두 심리 축으로',
      properties: {
        warning: { type: 'string', description: 'A 경고형: 손해·실수·위험을 먼저 던지는 첫 문장 (20자 내외)' },
        warningCaption: { type: 'string', description: 'A 경고형 화면 자막 (15~20자)' },
        opportunity: { type: 'string', description: 'B 기회형: 이득·숫자·반전을 먼저 던지는 첫 문장 (20자 내외)' },
        opportunityCaption: { type: 'string', description: 'B 기회형 화면 자막 (15~20자)' },
      },
      required: ['warning', 'opportunity'],
    },
    loopEnding: { type: 'string', description: '무한 루프 엔딩 문구 — 마지막 문장이 첫 훅으로 자연스럽게 이어지는 한 문장 (30자 내외)' },
    commentQuestion: { type: 'string', description: '댓글 유도 질문 1개 — 이지선다/경험형으로 답하기 쉽게' },
    pinnedComment: { type: 'string', description: '고정 댓글 문구 — 질문 재확인 + 추가 정보 1줄 + 저장 유도 (광고·링크 금지)' },
    reelsCaption: { type: 'string', description: '인스타 릴스 캡션 2~3줄 (첫 줄이 후킹, 마지막에 저장 유도)' },
    reelsHashtags: { type: 'array', description: '인스타 릴스 해시태그 8~12개 (# 없이)', items: { type: 'string' } },
    clipCaption: { type: 'string', description: '네이버 클립용 캡션 한 줄 (40자 내외)' },
    clipHashtags: { type: 'array', description: '네이버 클립 해시태그 5~8개 (# 없이)', items: { type: 'string' } },
    warnings: { type: 'array', description: '확인하지 못해 [확인 필요]로 남긴 값·사실', items: { type: 'string' } },
  },
  required: ['title', 'titleOptions', 'hook', 'hookCaption', 'hookTitle', 'beats', 'ending'],
};

/* ---------------------------------------------------------------- 📋 요약 (유튜브 · 문서 · 짧은 영상/음성) */

const SUMMARY_TEXT_MAX = 40000;                     // 요약에 넘기는 본문 상한(자)
const SUMMARY_MEDIA_MAX_BYTES = 4 * 1024 * 1024;    // 원본 파일 기준 4MB (사용자 지정 한도)
const SUMMARY_MEDIA_MIMES = [
  'video/mp4', 'video/webm', 'video/quicktime',
  'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac',
  'audio/wav', 'audio/x-wav', 'audio/webm', 'audio/ogg',
];
const SUMMARY_MODES = ['three', 'timeline', 'table', 'handoff'];

const SCHEMA_SUMMARY = {
  type: 'object',
  properties: {
    title: { type: 'string', description: '자료의 제목 — 원문·영상에 실제로 있는 제목만. 없으면 빈 문자열' },
    headline: { type: 'string', description: '한 줄 결론 (30자 내외, 이 자료가 말하는 바)' },
    three: {
      type: 'array',
      description: '3줄 핵심 결론 — 각 45자 내외, 결론→근거→그래서 무엇을 할지 순서',
      items: { type: 'string' },
    },
    timeline: {
      type: 'array',
      description: '시간·섹션 순서 정리 — 처음부터 끝까지 6~10구간',
      items: {
        type: 'object',
        properties: {
          at: { type: 'string', description: '시각·위치 — "0:42" · "1부" · "서론" 처럼. 없으면 빈 문자열' },
          label: { type: 'string', description: '이 구간의 이름 (12자 내외)' },
          point: { type: 'string', description: '이 구간에서 실제로 말한·나온 내용 한 줄 (60자 내외)' },
        },
        required: ['at', 'label', 'point'],
      },
    },
    facts: {
      type: 'array',
      description: '표로 정리할 수치·조건·고유명사 — 자료에 실제로 나온 값만, 단위와 기준을 붙인다',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', description: '항목 (예: 셀 에너지밀도)' },
          value: { type: 'string', description: '값 (예: 350 Wh/kg — 자료 3:12)' },
          where: { type: 'string', description: '자료 안 위치 (시각·페이지·섹션). 모르면 빈 문자열' },
        },
        required: ['label', 'value'],
      },
    },
    actions: {
      type: 'array',
      description: '듣고/읽고 바로 할 일 — 실행 가능한 동작만 3~6개',
      items: { type: 'string' },
    },
    blog: {
      type: 'object',
      description: '블로그 글감으로 넘길 재료',
      properties: {
        title: { type: 'string', description: '블로그 제목 후보 (네이버 모바일 30자 이내)' },
        angle: { type: 'string', description: '이 자료로 쓸 때의 각도 — 무엇을 검증·비교·정리할지 2문장' },
        outline: { type: 'array', description: '본문 뼈대 4~6개 소제목', items: { type: 'string' } },
      },
      required: ['title', 'outline'],
    },
    shorts: {
      type: 'object',
      description: '쇼츠 1편으로 넘길 재료',
      properties: {
        hook: { type: 'string', description: '첫 3초에 말할 문장 (20자 내외, 인사 금지)' },
        beats: { type: 'array', description: '3~5개 컷의 말할 문장', items: { type: 'string' } },
        ending: { type: 'string', description: '마지막 한 줄 (여운·저장 유도)' },
      },
      required: ['hook'],
    },
    warnings: { type: 'array', description: '확인하지 못한 값·사실 (지어내지 말고 여기에)', items: { type: 'string' } },
    needsCheck: { type: 'array', description: '자료에서 [확인 필요]로 남긴 항목', items: { type: 'string' } },
  },
  required: ['headline', 'three'],
};

function promptSummary(b) {
  const mode = SUMMARY_MODES.indexOf(b.mode) >= 0 ? b.mode : 'three';
  const kind = b.kind === 'media' ? 'media' : b.kind === 'youtube' ? 'youtube' : 'doc';
  const focus = s(b.focus, 160);
  const title = s(b.title, 200);
  const text = s(b.text, SUMMARY_TEXT_MAX);
  const modeLine = {
    three: '3줄 핵심 결론(three)이 가장 중요하다 — 결론 → 근거 → 그래서 무엇을 할지 순서. 각 줄은 한 문장.',
    timeline: '흐름(timeline)이 가장 중요하다 — 처음부터 끝까지 끊김 없이 6~10구간, 각 구간에 시각(at)과 내용 한 줄(point).',
    table: '숫자·조건(facts)이 가장 중요하다 — 금액·수치·기간·조건을 6~12개, 단위와 기준을 붙여서. actions 도 3~6개 채운다.',
    handoff: '글감(blog·shorts)이 가장 중요하다 — 이 자료로 블로그 1편·쇼츠 1편을 바로 쓸 수 있게 제목·각도·뼈대·훅을 구체적으로.',
  }[mode];

  const srcLine =
    kind === 'media'
      ? '자료: 이 메시지에 실제로 첨부된 영상/음성 파일 1개' + (title ? ' (' + title + ')' : '') + '. 넌 이 파일을 직접 보고 들었다.'
      : kind === 'youtube'
        ? '자료: 유튜브 영상의 자막(스크립트)' + (title ? ' — 제목: ' + title : '')
        : '자료: 문서 텍스트' + (title ? ' — 파일: ' + title : '');

  const body =
    kind === 'media'
      ? `[첨부 파일 규칙 — 어기면 실패다]
- 위 파일을 실제로 보고 들은 것만 쓴다. 보이지 않은 장면·들리지 않은 말을 지어내지 않는다.
- 화면에 크게 뜬 글자(자막·자료 화면·제품명·숫자)는 본 대로 옮긴다. 흐릿해서 못 읽었으면 읽지 못했다고 쓴다.
- 소리만 있는 파일이면 목소리·말버릇·핵심 주장 위주로 쓰고, 보이지 않는 화면을 상상해 쓰지 않는다.
- 타임라인의 at 은 파일에서 실제로 그 내용이 나온 시각(mm:ss).`
      : `[본문 — 이 안에 있는 내용만 근거로 쓴다. 이 밖의 지식으로 내용을 덧붙이지 않는다]
"""
${text}
"""`;

  const user = [
    srcLine,
    b.chars ? `본문 길이: ${b.chars}자` + (b.truncated ? ' (앞부분만 넣었음 — 뒤는 없음)' : '') : '',
    b.author ? `채널·저자: ${s(b.author, 100)}` : '',
    b.durationSec ? `영상 길이: ${Math.round(num(b.durationSec, 0) / 6) / 10}분` : '',
    b.auto === true ? '자동 생성 자막이다 — 고유명사·숫자는 오인식이 있을 수 있으니 의심되면 warnings 에 적는다.' : '',
    focus ? `\n[사용자가 특히 뽑고 싶은 것 — 이걸 우선]\n${focus}` : '',
    `\n[이번에 가장 중요한 양식]\n${modeLine}`,
    body,
    '\n[요약 규칙]\n' +
      '1) 이 자료가 말하지 않은 사실·수치·업체명·날짜를 만들지 않는다. 자료에 없으면 쓰지 않는다.\n' +
      '2) 숫자는 자료에 나온 값 그대로, 단위와 기준을 붙인다. 계산이 필요하면 계산식도 함께 적는다.\n' +
      '3) 자막·발화를 그대로 옮길 때는 인용으로 표시한다. 요약과 발화를 섞지 않는다.\n' +
      '4) 확인이 필요한 값은 needsCheck 에 넣고 본문에서는 뒤에 "[확인 필요]"를 붙인다.\n' +
      '5) three 는 정확히 3줄. 각 줄은 서로 다른 내용이어야 한다(같은 말 반복 금지).\n' +
      '6) 자료가 짧아 타임라인·수치가 없으면 그 항목은 빈 배열로 두고 warnings 에 이유를 한 줄 적는다. 억지로 채우지 않는다.\n' +
      banLine(b.banPhrases) +
      '\n[출력] headline · three(3) · timeline · facts · actions · blog · shorts · warnings · needsCheck 만 JSON 으로.',
  ]
    .filter(Boolean)
    .join('\n');

  return {
    system:
      '너는 자료를 정확히 요약하는 편집자다. 원문에 있는 것만 남기고, 없는 것은 만들지 않는다. ' +
      '요약은 짧고 정보 밀도가 높아야 한다. ' +
      HONESTY +
      ' ' +
      VOICE,
    user,
    schema: SCHEMA_SUMMARY,
    maxTokens: 3600,
    temperature: 0.3,
    media: arr(b.media, 1),
  };
}

function summaryMarkdown(r) {
  const L = [];
  const h = (t) => {
    L.push('');
    L.push(t);
  };
  if (r.title) L.push('# ' + r.title);
  if (r.headline) L.push('> ' + r.headline);
  if ((r.three || []).length) {
    h('## ⚡ 3줄 핵심');
    r.three.forEach((t, i) => L.push(i + 1 + '. ' + t));
  }
  if ((r.timeline || []).length) {
    h('## ⏱️ 타임라인');
    r.timeline.forEach((x) => L.push('- ' + (x.at ? x.at + ' · ' : '') + (x.label ? x.label + ' — ' : '') + x.point));
  }
  if ((r.facts || []).length) {
    h('## 📊 수치·조건');
    L.push('| 항목 | 값 | 위치 |');
    L.push('| --- | --- | --- |');
    r.facts.forEach((f) => L.push('| ' + f.label + ' | ' + f.value + ' | ' + (f.where || '—') + ' |'));
  }
  if ((r.actions || []).length) {
    h('## ✅ 할 일');
    r.actions.forEach((a) => L.push('- ' + a));
  }
  if (r.blog && (r.blog.title || (r.blog.outline || []).length)) {
    h('## ✍️ 블로그 글감');
    if (r.blog.title) L.push('제목: ' + r.blog.title);
    if (r.blog.angle) L.push('각도: ' + r.blog.angle);
    (r.blog.outline || []).forEach((o) => L.push('- ' + o));
  }
  if (r.shorts && (r.shorts.hook || (r.shorts.beats || []).length)) {
    h('## 🎬 쇼츠 글감');
    if (r.shorts.hook) L.push('훅: ' + r.shorts.hook);
    (r.shorts.beats || []).forEach((x) => L.push('- ' + x));
    if (r.shorts.ending) L.push('엔딩: ' + r.shorts.ending);
  }
  if ((r.needsCheck || []).length) {
    h('## ⚠️ 확인 필요');
    r.needsCheck.forEach((x) => L.push('- ' + x));
  }
  if ((r.warnings || []).length) {
    h('## 메모');
    r.warnings.forEach((x) => L.push('- ' + x));
  }
  return L.join('\n').trim();
}

function normSummary(data, meta) {
  const d = data || {};
  const m = meta || {};
  const timeline = arr(d.timeline, 16)
    .map((x) => ({ at: s(x && x.at, 24), label: s(x && x.label, 60), point: s(x && x.point, 400) }))
    .filter((x) => x.point);
  const facts = arr(d.facts, 16)
    .map((x) => ({ label: s(x && x.label, 60), value: s(x && x.value, 200), where: s(x && x.where, 80) }))
    .filter((x) => x.label && x.value);
  const blog = {
    title: s(d.blog && d.blog.title, 90),
    angle: s(d.blog && d.blog.angle, 300),
    outline: arr(d.blog && d.blog.outline, 8).map((x) => s(typeof x === 'string' ? x : x && x.text, 120)).filter(Boolean),
  };
  const shorts = {
    hook: s(d.shorts && d.shorts.hook, 200),
    beats: arr(d.shorts && d.shorts.beats, 6).map((x) => s(typeof x === 'string' ? x : x && x.text, 200)).filter(Boolean),
    ending: s(d.shorts && d.shorts.ending, 200),
  };
  const out = {
    title: s(m.title, 200) || s(d.title, 200),
    headline: s(d.headline, 160),
    three: arr(d.three, 5).map((x) => s(typeof x === 'string' ? x : x && x.text, 240)).filter(Boolean),
    timeline,
    facts,
    actions: arr(d.actions, 8).map((x) => s(typeof x === 'string' ? x : x && x.text, 240)).filter(Boolean),
    blog,
    shorts,
    warnings: arr(d.warnings, 10).map((x) => s(x, 240)).filter(Boolean),
    needsCheck: arr(d.needsCheck, 10).map((x) => s(x, 160)).filter(Boolean),
  };
  if (out.title && !out.headline) out.headline = s(m.headline, 160);
  if (!out.three.length) out.warnings.push('3줄 핵심이 비어 왔습니다. 다시 눌러 주세요.');
  if (!timeline.length) out.warnings.push('타임라인·섹션 구간이 없습니다(자료가 짧거나 흐름이 없는 자료일 수 있습니다).');
  if (!facts.length) out.warnings.push('수치·조건 항목이 없습니다 — 자료에 숫자가 없을 수 있습니다.');
  out.markdown = summaryMarkdown(out);
  return out;
}

/* ==========================================================================
   🧭 BRIEF 리포트 — 멀티 소스 종합 · 3관점 렌즈 · 수치 차트 · 구조 다이어그램
   · 여러 자료(유튜브 자막 · 웹 본문 · PDF · 이미지 · 텍스트 · 짧은 영상)를
     한 번에 종합해 컨설팅 형태 보고서를 만든다.
   · 자료에 없는 수치·고유명사·링크는 만들지 않는다(HONESTY 그대로).
   · chart·mermaid 는 자료에 실제로 있는 숫자·요소만 쓴다. 없으면 비워 둔다.
   ========================================================================== */
const BRIEF_SRC_MAX = 8;
const BRIEF_ITEM_CHARS = 16000;
const BRIEF_TOTAL_CHARS = 60000;

const SCHEMA_BRIEF = {
  type: 'object',
  properties: {
    title: { type: 'string', description: '보고서 제목 20~40자 — 자료들이 함께 말하는 결론' },
    subtitle: { type: 'string', description: '한 줄 부제 30~60자' },
    densityScore: { type: 'integer', description: '정보 밀도 0~100 — 자료에서 실제로 확인된 근거의 비중(추측·일반론이 많으면 낮게)' },
    skipGuide: { type: 'string', description: '어디부터 보면 되는지 1~2문장. 소스 번호와 위치를 짚는다' },
    lenses: {
      type: 'object',
      properties: {
        executive: { type: 'array', description: '의사결정자·투자자 시선 3줄 — 기회·리스크·판단 기준', items: { type: 'string' } },
        practitioner: { type: 'array', description: '실무자 시선 3줄 — 방법·한계·적용 조건', items: { type: 'string' } },
        beginner: { type: 'array', description: '초보자 시선 3줄 — 쉬운 비유와 용어 풀이', items: { type: 'string' } },
      },
      required: ['executive', 'practitioner', 'beginner'],
    },
    kpis: {
      type: 'array',
      description: '핵심 지표 3~4개 — 값은 자료에 있는 숫자만 (없으면 빈 배열)',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', description: '지표명 10자 내외' },
          value: { type: 'string', description: '값 (단위 포함)' },
          delta: { type: 'string', description: '변화·기준 (예: +68% YoY · 소스2 3:12)' },
        },
        required: ['label', 'value'],
      },
    },
    chart: {
      type: 'object',
      description: '수치 차트 — 자료에 숫자가 2개 이상 있을 때만. 없으면 labels·values 를 빈 배열로',
      properties: {
        title: { type: 'string', description: '차트 제목' },
        type: { type: 'string', enum: ['bar', 'line'] },
        labels: { type: 'array', items: { type: 'string' }, description: '항목 이름 2~8개 (10자 내외, 단위가 있으면 괄호로 — 모든 값이 같은 단위여야 한다)' },
        values: { type: 'array', items: { type: 'number' }, description: 'labels 와 같은 순서의 숫자' },
      },
      required: ['labels', 'values'],
    },
    mermaid: { type: 'string', description: 'flowchart LR 또는 TD 코드 3~7노드. 노드 라벨은 14자 이내, 따옴표·괄호 중첩 금지. 자료에 나온 요소만. 없으면 빈 문자열' },
    sections: {
      type: 'array',
      description: '본문 2~4개 — 결론 → 근거 → 한계 순서',
      items: {
        type: 'object',
        properties: {
          heading: { type: 'string', description: '소제목 (결론형 또는 질문형, 20자 내외)' },
          bullets: { type: 'array', description: '근거 2~4개 — 각 끝에 [소스1] 같은 출처 표기', items: { type: 'string' } },
        },
        required: ['heading', 'bullets'],
      },
    },
    table: {
      type: 'object',
      description: '비교·정리표 — 비교 모드면 A/B/시사점 3열',
      properties: {
        title: { type: 'string' },
        headers: { type: 'array', items: { type: 'string' }, description: '열 이름 2~4개' },
        rows: {
          type: 'array',
          description: '행 2~6개',
          items: {
            type: 'object',
            properties: { cells: { type: 'array', items: { type: 'string' }, description: 'headers 와 같은 순서의 짧은 구절' } },
            required: ['cells'],
          },
        },
      },
      required: ['headers', 'rows'],
    },
    fiveLineBrief: { type: 'array', description: '5줄 브리핑 — 1~4 핵심, 5는 할 일', items: { type: 'string' } },
    factChecks: { type: 'array', description: '자료끼리 어긋나는 주장·빠진 전제·과대 추정 위험 2~4개', items: { type: 'string' } },
    warnings: { type: 'array', description: '확인하지 못한 값·사실 (지어내지 말고 여기에)', items: { type: 'string' } },
    needsCheck: { type: 'array', description: '[확인 필요]로 남긴 항목', items: { type: 'string' } },
  },
  required: ['title', 'subtitle', 'lenses', 'sections', 'table', 'fiveLineBrief'],
};

function promptBrief(b) {
  const srcs = arr(b.sources, BRIEF_SRC_MAX);
  const compare = b.compare === true && srcs.length >= 2;
  const focus = s(b.focus, 200);
  const nameOf = (i) => s(srcs[i] && srcs[i].title, 40) || ('소스' + (i + 1));

  const blocks = srcs.map((x, i) => {
    const t = s(x && x.title, 160) || ('소스 ' + (i + 1));
    const k = s(x && x.type, 16) || 'text';
    const body = s(x && x.content, BRIEF_ITEM_CHARS);
    return '### 소스 ' + (i + 1) + ' [' + k + '] ' + t + '\n' + (body || '(본문 없음 — 첨부 이미지·영상으로만 전달됨)');
  }).join('\n\n');

  const names = srcs.map((x, i) => '소스' + (i + 1) + '=' + (s(x && x.title, 50) || '자료')).join(' · ');

  const modeLine = compare
    ? '[비교 모드] 소스1과 소스2를 A/B로 나란히 놓는다. table 은 [' + '항목 | A(' + nameOf(0) + ') | B(' + nameOf(1) + ') | 시사점] 4열로 만들고, sections 에는 공통점 1개와 차이점 2개 이상을 넣는다. 두 자료가 같은 주제인지부터 판단해 skipGuide 에 밝힌다. A·B 중 어느 쪽도 우열을 근거 없이 정하지 않는다.'
    : srcs.length > 1
      ? '[종합 모드] 여러 소스를 하나의 결론으로 묶는다. 서로 다른 말을 하면 어느 소스의 어떤 근거인지 밝히고, 어긋나면 factChecks 에 적는다.'
      : '[단일 소스] 이 자료 하나만 근거로 쓴다. 없는 배경지식을 덧붙이지 않는다.';

  const user = [
    '자료 목록: ' + names,
    modeLine,
    focus ? '[사용자가 특히 뽑고 싶은 것]\n' + focus : '',
    '[규칙]\n' +
      '1) 자료에 없는 수치·고유명사·날짜·링크를 만들지 않는다. 없으면 [확인 필요]로 남기고 needsCheck 에 적는다.\n' +
      '2) 모든 주장 끝에 출처를 [소스1] · [소스2 3:12] 처럼 붙인다.\n' +
      '3) lenses 세 관점은 각각 정확히 3줄, 서로 다른 시선이어야 한다(같은 말 반복 금지). beginner 는 전문용어를 괄호로 풀어 쓴다.\n' +
      '4) chart 는 자료에 실제로 있는 숫자만. 한 차트 안의 값은 반드시 같은 단위여야 한다 — 예) 68·74·41·82(%)는 한 차트로, 3.2(배)는 그 차트에 넣지 않는다. 단위가 섞이면 가장 많은 단위 하나만 남긴다. 숫자가 아예 없을 때만 차트를 비운다. 숫자가 2개 미만이면 labels·values 를 빈 배열로 두고 억지로 만들지 않는다.\n' +
      '5) mermaid 는 자료에 나온 요소와 관계만 그린다. flowchart 로 시작하는 코드만, 노드 라벨 14자 이내, 특수문자 최소화.\n' +
      '6) 표의 칸은 짧은 구절로. 문장을 통째로 넣지 않는다.\n' +
      '7) fiveLineBrief 의 5번은 "그래서 무엇을 할지" 행동 하나로 끝낸다.\n' +
      '8) densityScore 는 자료에서 실제로 확인된 근거의 비중. 추측·일반론이 많으면 낮게 준다.\n' +
      '9) skipGuide 는 "어느 소스의 어느 부분부터 보라"를 구체적으로 적는다.',
    '[자료]\n' + blocks,
  ].filter(Boolean).join('\n\n');

  return {
    system:
      '너는 맥킨지 수준의 리서치 애널리스트다. 주어진 자료 안에서만 근거를 찾아 컨설팅 보고서를 쓴다. ' +
      '출처 없는 주장과 자료에 없는 숫자는 쓰지 않는다. 결론을 먼저 쓰고 근거를 붙인다. ' +
      '문장은 짧고 정보 밀도가 높게. ' + HONESTY,
    user,
    schema: SCHEMA_BRIEF,
    maxTokens: 5200,
    temperature: 0.25,
    images: arr(b.images, 4),
    media: arr(b.media, 1),
  };
}

const SCHEMA_BRIEF_CHAT = {
  type: 'object',
  properties: {
    answer: { type: 'string', description: '보고서와 자료에 근거한 답변 (3~6문장, 한국어). 근거가 없으면 없다고 밝힌다' },
    followups: { type: 'array', description: '이어서 물어볼 만한 질문 2개', items: { type: 'string' } },
  },
  required: ['answer'],
};

function promptBriefChat(b) {
  const r = b.report || {};
  const srcs = arr(b.sources, BRIEF_SRC_MAX);
  const lines = [];
  if (r.title) lines.push('제목: ' + s(r.title, 200));
  if (r.subtitle) lines.push('부제: ' + s(r.subtitle, 300));
  const lz = r.lenses || {};
  ['executive', 'practitioner', 'beginner'].forEach((k) => {
    const v = arr(lz[k], 4).map((x) => s(typeof x === 'string' ? x : x && x.text, 300)).filter(Boolean);
    if (v.length) lines.push('[' + k + '] ' + v.join(' / '));
  });
  arr(r.sections, 5).forEach((sec) => {
    if (!sec) return;
    lines.push('## ' + s(sec.heading, 120) + '\n' + arr(sec.bullets, 5).map((x) => '- ' + s(typeof x === 'string' ? x : x && x.text, 400)).filter((x) => x !== '- ').join('\n'));
  });
  if (arr(r.factChecks, 5).length) lines.push('팩트체크: ' + arr(r.factChecks, 5).map((x) => s(x, 300)).join(' / '));
  if (arr(r.fiveLineBrief, 6).length) lines.push('5줄 브리핑: ' + arr(r.fiveLineBrief, 6).map((x) => s(x, 200)).join(' / '));

  const srcBlock = srcs.map((x, i) => '### 소스 ' + (i + 1) + ' ' + (s(x && x.title, 80) || '') + '\n' + s(x && x.content, 9000)).join('\n\n');

  const user = [
    '아래는 이미 만든 보고서이고, 사용자가 그 보고서에 대해 이어서 묻는다.',
    '[보고서]\n' + lines.join('\n'),
    srcBlock ? '[원자료 발췌]\n' + srcBlock : '',
    '[질문]\n' + s(b.question, 600),
    '[답변 규칙]\n' +
      '1) 보고서와 원자료 안에 있는 내용으로만 답한다. 없으면 "자료에는 그 내용이 없습니다"라고 밝히고, 확인하려면 무엇을 봐야 하는지 한 줄 적는다.\n' +
      '2) 새 숫자·고유명사를 만들지 않는다. 자료의 수치는 출처 표기([소스2 3:12])를 유지한다.\n' +
      '3) 3~6문장. 첫 문장이 답이고, 그 뒤가 근거다. 인사·군더더기 없이.',
  ].filter(Boolean).join('\n\n');

  return {
    system: '너는 리서치 보고서를 옆에서 설명해 주는 애널리스트다. 보고서와 원자료 밖의 사실을 지어내지 않는다. ' + HONESTY,
    user,
    schema: SCHEMA_BRIEF_CHAT,
    maxTokens: 1400,
    temperature: 0.3,
    fastFirst: true,
  };
}

function briefMermaid(v) {
  let t = String(v || '').trim();
  t = t.replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '').trim();
  if (!t) return '';
  if (!/^(flowchart|graph)\s/.test(t)) return '';
  return t.slice(0, 1600);
}

function briefCollectLinks(srcs) {
  const out = [];
  const seen = Object.create(null);
  arr(srcs, BRIEF_SRC_MAX).forEach((x, i) => {
    const text = String((x && x.content) || '');
    const urls = text.match(/https?:\/\/[^\s<>"')\]]+/g) || [];
    urls.slice(0, 3).forEach((u) => {
      const clean = u.replace(/[.,;:!?]+$/, '').slice(0, 300);
      if (!clean || seen[clean]) return;
      seen[clean] = 1;
      out.push({
        title: (s(x && x.title, 60) || '소스 ' + (i + 1)) + ' 안의 링크',
        url: clean,
        summary: '이 자료 본문에 실제로 들어 있던 주소 (외부 검증은 하지 않았습니다)',
      });
    });
  });
  return out.slice(0, 6);
}

function briefMarkdown(r) {
  const L = [];
  const h = (t) => { L.push(''); L.push(t); };
  if (r.title) L.push('# ' + r.title);
  if (r.subtitle) L.push('> ' + r.subtitle);
  if (r.densityScore != null) L.push('');
  if (r.densityScore != null) L.push('정보 밀도 ' + r.densityScore + '/100' + (r.timeSaved ? ' · ' + r.timeSaved : ''));
  if (r.skipGuide) L.push('건너뛰기 가이드: ' + r.skipGuide);
  const lensName = { executive: '💼 의사결정자', practitioner: '🛠️ 실무자', beginner: '💡 초보자' };
  ['executive', 'practitioner', 'beginner'].forEach((k) => {
    const v = (r.lenses || {})[k] || [];
    if (!v.length) return;
    h('## ' + (lensName[k] || k) + ' 관점');
    v.forEach((x, i) => L.push(i + 1 + '. ' + x));
  });
  if (r.chart && (r.chart.labels || []).length) {
    h('## 📈 ' + (r.chart.title || '핵심 수치'));
    L.push('| 항목 | 값 |');
    L.push('| --- | --- |');
    r.chart.labels.forEach((lb, i) => L.push('| ' + lb + ' | ' + r.chart.values[i] + ' |'));
  }
  if (r.mermaid) {
    h('## 🧩 구조 다이어그램');
    L.push('```mermaid');
    L.push(r.mermaid);
    L.push('```');
  }
  (r.sections || []).forEach((sec) => {
    h('## ' + sec.heading);
    (sec.bullets || []).forEach((b) => L.push('- ' + b));
  });
  if (r.table && (r.table.headers || []).length) {
    h('## 📋 ' + (r.table.title || '비교표'));
    L.push('| ' + r.table.headers.join(' | ') + ' |');
    L.push('| ' + r.table.headers.map(() => '---').join(' | ') + ' |');
    (r.table.rows || []).forEach((row) => L.push('| ' + row.join(' | ') + ' |'));
  }
  if ((r.fiveLineBrief || []).length) {
    h('## ⚡ 5줄 브리핑');
    r.fiveLineBrief.forEach((x, i) => L.push(i + 1 + '. ' + x));
  }
  if ((r.factChecks || []).length) {
    h('## 🔎 팩트체크 · 비판적 시각');
    r.factChecks.forEach((x) => L.push('- ' + x));
  }
  if ((r.kpis || []).length) {
    h('## 📊 핵심 지표');
    L.push('| 지표 | 값 | 변화 |');
    L.push('| --- | --- | --- |');
    r.kpis.forEach((k) => L.push('| ' + k.label + ' | ' + k.value + ' | ' + (k.delta || '—') + ' |'));
  }
  if ((r.relatedLinks || []).length) {
    h('## 🔗 자료 안의 링크');
    r.relatedLinks.forEach((x) => L.push('- [' + x.title + '](' + x.url + ')'));
  }
  if ((r.needsCheck || []).length) {
    h('## ⚠️ 확인 필요');
    r.needsCheck.forEach((x) => L.push('- ' + x));
  }
  if ((r.warnings || []).length) {
    h('## 메모');
    r.warnings.forEach((x) => L.push('- ' + x));
  }
  return L.join('\n').trim();
}

function normBrief(d, meta) {
  const src = d || {};
  const m = meta || {};
  const lens = (v) => arr(v, 4)
    .map((x) => s(typeof x === 'string' ? x : x && x.text, 300))
    .filter(Boolean)
    .slice(0, 3);
  const lenses = {
    executive: lens(src.lenses && src.lenses.executive),
    practitioner: lens(src.lenses && src.lenses.practitioner),
    beginner: lens(src.lenses && src.lenses.beginner),
  };

  const kpis = arr(src.kpis, 4)
    .map((k) => ({ label: s(k && k.label, 40), value: s(k && k.value, 40), delta: s(k && k.delta, 60) }))
    .filter((k) => k.label && k.value);

  const chartIn = src.chart || {};
  const labels = arr(chartIn.labels, 8).map((x) => s(x, 40)).filter(Boolean);
  const values = arr(chartIn.values, 8).map((x) => num(x, NaN)).filter((n) => Number.isFinite(n));
  const cn = Math.min(labels.length, values.length);
  let chart = cn >= 2
    ? { title: s(chartIn.title, 80) || '핵심 수치', type: s(chartIn.type, 10) === 'line' ? 'line' : 'bar', labels: labels.slice(0, cn), values: values.slice(0, cn) }
    : null;
  /* 모델이 차트를 비웠을 때 — 단위가 같은 KPI 숫자 2개 이상이면 그 값으로 막대를 만든다(없는 숫자는 만들지 않는다) */
  if ((!chart || (chart.labels || []).length < 3) && kpis.length >= 2) {
    const groups = {};
    kpis.forEach((k) => {
      const m = String(k.value).match(/(-?\d+(?:\.\d+)?)\s*(억 달러|조 달러|억원|조원|%|퍼센트|배|달러|원|명|개|건)?/);
      if (!m) return;
      const unit = m[2] || '';
      const v = Number(m[1]);
      if (!Number.isFinite(v)) return;
      (groups[unit] = groups[unit] || []).push({ label: k.label, value: v });
    });
    const keys = Object.keys(groups).filter((u) => groups[u].length >= 2).sort((a, b) => groups[b].length - groups[a].length);
    if (keys.length) {
      const u = keys[0];
      const rows = groups[u].slice(0, 6);
      /* 모델 차트가 2개짜리로 빈약하면 같은 단위 KPI 로 더 채운다(숫자는 KPI 에 있던 값 그대로) */
      if (!chart || rows.length > (chart.labels || []).length) {
        chart = { title: (u ? '핵심 지표(' + u + ')' : '핵심 지표'), type: 'bar', labels: rows.map((x) => x.label), values: rows.map((x) => x.value) };
      }
    }
  }

  const sections = arr(src.sections, 5)
    .map((x) => ({
      heading: s(x && x.heading, 120),
      bullets: arr(x && x.bullets, 5).map((y) => s(typeof y === 'string' ? y : y && y.text, 400)).filter(Boolean),
    }))
    .filter((x) => x.heading && x.bullets.length);

  const tblIn = src.table || {};
  const headers = arr(tblIn.headers, 6).map((h) => s(h, 40)).filter(Boolean);
  const rows = arr(tblIn.rows, 8)
    .map((row) => {
      const cells = Array.isArray(row) ? row : arr(row && (row.cells || row.cols), 6);
      return arr(cells, 6).map((c) => s(typeof c === 'string' ? c : c && c.text, 160));
    })
    .filter((cells) => cells.length && cells.some(Boolean));
  /* 열 수와 칸 수가 어긋나면 표가 무너진다 — headers 길이에 맞춘다(빈 칸은 빈 문자열) */
  const fitted = rows.map((cells) => {
    const out2 = cells.slice(0, headers.length);
    while (out2.length < headers.length) out2.push('');
    return out2;
  });
  const table = headers.length && fitted.length ? { title: s(tblIn.title, 80) || '비교표', headers, rows: fitted } : null;

  const chars = num(m.chars, 0);
  const savedMin = chars > 0 ? Math.max(3, Math.round(chars / 600) - 2) : null;
  const density = Math.trunc(num(src.densityScore, 0));
  const out = {
    title: s(src.title, 200),
    subtitle: s(src.subtitle, 300),
    densityScore: density > 0 ? Math.min(100, density) : null,
    timeSaved: savedMin ? '약 ' + savedMin + '분 절약(예상)' : '',
    skipGuide: s(src.skipGuide, 400),
    lenses,
    kpis,
    chart,
    mermaid: briefMermaid(src.mermaid),
    sections,
    table,
    fiveLineBrief: arr(src.fiveLineBrief, 6).map((x) => s(typeof x === 'string' ? x : x && x.text, 240)).filter(Boolean).slice(0, 5),
    factChecks: arr(src.factChecks, 5).map((x) => s(typeof x === 'string' ? x : x && x.text, 320)).filter(Boolean),
    relatedLinks: briefCollectLinks(m.sources),
    warnings: arr(src.warnings, 8).map((x) => s(x, 240)).filter(Boolean),
    needsCheck: arr(src.needsCheck, 8).map((x) => s(x, 200)).filter(Boolean),
  };
  if (src.mermaid && !out.mermaid) out.warnings.push('다이어그램 코드가 flowchart 형식이 아니어서 표시하지 않았습니다.');
  if (!out.lenses.executive.length) out.warnings.push('의사결정자 관점 핵심이 비어 왔습니다.');
  if (!out.sections.length) out.warnings.push('본문 섹션이 비어 왔습니다 — 다시 눌러 주세요.');
  if (m.truncated) out.warnings.push('자료가 길어 소스 일부를 앞부분만 넣었습니다(합계 ' + BRIEF_TOTAL_CHARS.toLocaleString('en-US') + '자 상한).');
  if (m.count > 1 && m.compare) out.warnings.push('비교 모드: 소스1·소스2를 A/B로 비교했습니다.');
  out.count = num(m.count, 0);
  out.chars = chars;
  out.markdown = briefMarkdown(out);
  return out;
}

function normBriefChat(d) {
  const src = d || {};
  return {
    answer: s(src.answer || src.text, 4000),
    followups: arr(src.followups, 3).map((x) => s(x, 120)).filter(Boolean),
  };
}

/* ---------------------------------------------------------------- 공통 규칙 */

const HONESTY = [
  '확인하지 못한 가격·수치·통계·영업시간·고유 업체명을 절대 지어내지 않는다.',
  '사용자가 준 정보에 없는 고유명사·금액·날짜는 "[확인 필요]"로 남기고 warnings 에 적는다.',
  '실제로 방문·구매하지 않은 대상을 "다녀왔다·먹어봤다·내돈내산·써봤다" 같은 1인칭 경험담으로 쓰지 않는다.',
  '추측과 사실을 섞지 않는다. 추측이면 "내 추정"이라고 밝힌다.',
  '과장·보장 표현("무조건", "100%", "역대급")을 쓰지 않는다.',
].join(' ');

const VOICE = [
  '사람이 직접 쓴 글처럼 쓴다. 짧은 문장과 구어체 어미를 섞고, 접속사·수식어를 남발하지 않는다.',
  'AI 상투어를 쓰지 않는다. 예: 알아보겠습니다 / 결론적으로 / 무엇보다도 / 이번 포스팅에서는 / 살펴보도록 하겠습니다 / ~하는 것이 중요합니다 / 그렇기 때문에 / 정리해 보겠습니다.',
  '같은 문장 구조를 반복하지 않는다. "~하시죠?" 같은 상투적 공감 질문을 붙이지 않는다.',
].join(' ');
/* 🦊 폭스시그널 펀치력 — 쇼츠(첫 3초 훅·수급 깊이·시초가 대응) */
const FOX_SHORTS_PUNCH = [
  '[폭스시그널 펀치력 규칙 — 어기면 실패다]',
  '1) 첫 3초가 시황 리포트 오프닝이면 실패다. 아래 둘 중 하나로만 연다.',
  '   ⓐ 실전 경고·함정 찌르기: 자료에 있는 오늘 숫자로 "개인이 제일 많이 물리는 자리"를 만든다.',
  '      (예: "오늘 -5% 폭락장, 개인이 제일 많이 물리는 자리는 반등처럼 보이는 이 자리입니다")',
  '   ⓑ 어제 시그널 성적표 복기: 자료의 [어제 시그널 성적표]에 있는 종목·기준선의 실제 결과(등락률·지지/이탈)를 첫 문장에 숫자로 던진다.',
  '      (예: "어제 300억 통과라던 3종목, 오늘 하나는 -13%로 무너졌습니다")',
  '   금지: "오늘 시장은 ~", "코스피가 ~로 마감했습니다" 같은 밋밋한 시작, 인사, 인트로, 배경 설명.',
  '2) 수급은 섹터 이동 나열로 끝내지 않는다. 한 컷을 반드시 트레이더 시선으로 쓴다 —',
  '   외국인·기관이 어느 가격대(고가·시가·종가)에서 물량을 넘겼는지, 개인을 털고 종가를 왜 그 가격에서 지켰는지.',
  '   자료에 있는 숫자만 쓰고, 주체의 의도는 "추정"이라고 밝힌다.',
  '3) 마지막 컷은 "내일 09:00 내 행동"으로 닫는다 — 갭상승 시 / 갭하락 시 조건과 가격 기준선(숫자 1개 이상).',
].join('\n');

/* 🦊 폭스시그널 펀치력 — 블로그(결론 선제시·질문형 소제목·3단 도미노·300억 대장주·이분 처방·시초가 대응) */
const FOX_BLOG_PUNCH = [
  '[폭스시그널 에디토리얼 양식 — 어기면 실패다]',
  '0) 결론 선제시(답 숨기기 금지): 첫 3줄 안에 오늘 장의 결론과 핵심 답을 먼저 준다.',
  '   첫 줄 = 결론 한 문장(자료의 숫자 포함), 둘째·셋째 줄 = 그 결론의 근거 2개(수급·미장·야간선물).',
  '   인사·정의·배경 설명·"오늘 시장은 ~" 같은 리포트식 도입으로 시작하면 실패다.',
  '1) 훅: ⓐ 실전 경고·함정(확인된 숫자로 개인이 물리는 자리) 또는 ⓑ 어제 시그널 성적표 복기(자료의 종목·기준선 실제 결과) 중 하나를 첫 줄에 둔다.',
  '2) 소제목은 질문형(왜?): "## 왜 외국인은 반도체를 팔았을까?"처럼 질문으로 단다. "② 수급" 같은 명사 소제목 금지.',
  '3) 모든 팩트는 3단 도미노로 쓴다: ① 사건(무슨 일이 있었나) → ② 사람·시장 심리(누가 어떻게 반응했나) → ③ 내 계좌 행동(그래서 무엇을 어떻게 하나).',
  '   셋 중 하나가 빠지면 실패다. 펀더멘털(실적·업황)과 수급이 어긋나면 그 괴리를 한 문단으로 해석한다.',
  '4) 대장주는 300억 이상 실대금만: 자료의 당일 거래대금 300억 이상 상승 대장주만 표에 올린다.',
  '   - 300억 미만·단발 급등주는 표에 넣지 않고 "거래대금 미달 · 추격 주의"로만 한 줄 짚는다.',
  '   - 투자주의·경고·과열은 종목 옆 괄호로 사실대로 구분한다: (투자주의 지정) · (단기 급등·과열 주의).',
  '   - 표의 종목마다 내일 볼 관찰 기준선 숫자 1개(지지·저항 가격)를 붙인다. "지켜보자·상황에 따라" 같은 애매한 양비론 금지.',
  '5) 이분 처방: 대응 섹션에서 ① 신규 대기자(현금)와 ② 기보유자(물렸거나 비중이 높음)를 각각 2줄 이상 따로 쓴다. 같은 문장을 복사하지 않는다.',
  '6) 호흡: 한 문단 1~2문장, 문단 사이는 빈 줄 하나. 긴 문단·불릿 줄줄이 나열 금지.',
  '7) 3색 절제 강조(빠지면 실패): 본문에서 가장 중요한 결론·핵심 판단 문장 4~5곳을 ==문장== 으로 감싼다(==는 형광펜 표기다).',
  '   형식 예: ==외국인은 반도체를 팔고도 야간선물을 사자로 돌아섰습니다.== / ==4,711 이탈이면 오늘 대응은 관망으로 바뀝니다.==',
  '   == 표시가 0곳이면 실패다. 수치는 부호를 붙인다(+12.31%, -980억). HTML 태그·색상 코드는 쓰지 않는다(== 외의 서식 금지).',
  '8) 표는 1~2개 넣는다(빠지면 실패):',
  '   - 앞부분에 자료에 있는 값만으로 3열 표를 만든다. 열 이름은 [구분 | 밤사이/전일 | 오늘 기준] 으로 고정하고, 행은 코스피·반도체(SOX)·야간선물·원/달러 중 자료에 있는 것만 넣는다.',
  '     예) | 구분 | 밤사이·전일 | 오늘 기준 | / |---|---|---| / | 코스피 | 4,711.21 (+0.29%) | 야간선물 728.00 (+0.17%) |',
  '   - 대장주는 [종목 | 등락률 | 거래대금 | 오늘 관찰 기준선] 4열 표로 3~4종목만(300억 이상만). 자료에 대장주가 없으면 이 표만 생략하고 [확인 필요]로 적지 말고 표 자체를 만들지 않는다.',
  '9) 글 하단에 아래 블록을 반드시 넣는다(독립된 소제목 + 2줄 이상, 표 안에 넣지 않는다).',
  '   "## 📌 내일 09:00 시초가 대응 — 내 계좌 기준선"',
  '   - 갭상승일 때: 무엇을 하고 비중을 어떻게 두는지 + 무효가 되는 가격 기준선',
  '   - 갭하락일 때: 무엇을 하고 관찰을 끝내는 가격 기준선',
  '   기준선 숫자는 자료의 실측값으로만 채우고, 없으면 [확인 필요]로 둔다.',
  '10) 자료에 [어제 시그널 성적표](종목·등락률·판정, 지수 기준선 유지/이탈)가 있으면 글 중간에 표 1개로 넣고 맞은 것과 빗나간 것을 구분해 적는다(자랑·변명 없이).',
  '11) 마무리 순서 고정: ① 핵심 정리 1~2문장 ② "한줄 코멘트." 로 시작하는 한 문단(내일 무엇을 볼지 한 줄) ③ 독자 판단이 갈리는 구체적 질문 1개.',
  '    질문 예: "내일 시초 갭하락이면 현금 대기 vs 분할 접근, 어느 쪽을 보시나요?"',
  '12) 폭스 증시노트·유튜브·네이버·특가 링크는 시스템이 붙인다 — 본문에 링크를 새로 만들지 않는다(단독 폭스 증시노트 언급은 가능).',
  '13) 분량 1,400~1,900자. 잘리면 실패이므로 문장을 늘리지 말고 숫자와 판단을 밀도 있게 쓴다.',
  '14) 자료에 없는 수치·종목·공시·테마를 만들지 않는다. 모르면 [확인 필요].',
].join('\n');


function banLine(banPhrases) {
  const list = (banPhrases && banPhrases.length ? banPhrases : BAN_DEFAULT).slice(0, 30);
  if (!list.length) return '';
  return `\n[금지 표현 — 이 문자열이 결과에 그대로 나오면 실패다]\n- ${list.join('\n- ')}`;
}

/* ---------------------------------------------------------------- 프롬프트 */

function styleBlock(st, soft, opts) {
  if (!st || typeof st !== 'object') return '';
  const name = s(st.name, 60);
  if (!name) return '';
  /* 🧹 rhythmOnly — 생활·수익 카테고리(shopping·book·revu·econ·deal·travel·life…) 글이면
     블로거 양식은 '말투·호흡·줄바꿈·문장 리듬'만 빌린다. 구성 뼈대(준비물·순서대로 1·2·3)와
     '반드시 넣는 블록'은 주입하지 않는다 — 카테고리 고유 구성이 1순위다(2026-12-03). */
  const rhythmOnly = !!(opts && opts.rhythmOnly);
  const struct = rhythmOnly ? '' : arr(st.structure, 12).map((x) => `- ${s(x, 90)}`).join('\n');
  const symbols = arr(st.symbols, 10).map((x) => `- ${s(x, 130)}`).join('\n');
  const rules = arr(st.rules, 8).map((x) => `- ${s(x, 160)}`).join('\n');
  const blocks = rhythmOnly ? '' : arr(st.blocks, 12).map((x) => `- ${s(x, 240)}`).join('\n');
  return [
    rhythmOnly
      ? `\n[블로그 양식 — 「${name}」 · 말투·호흡·줄바꿈·문장 리듬만 빌린다]`
      : `\n[블로그 양식 — 「${name}」 스타일 · ${soft ? '구성·호흡·기호·말투를 이 글의 1순위 규칙으로 따른다' : '구조·호흡·기호·말투만 따른다'}]`,
    rhythmOnly ? '- ⛔ 이 양식의 구성·소제목 뼈대(준비물 / 순서대로 따라하기 1·2·3 / 재료 나열 등)는 절대 가져오지 않는다. 소제목 구성은 [카테고리 구성]이 1순위다. 양식이 그런 뼈대를 말해도 무시한다.' : '',
    rhythmOnly ? '- ✅ 이 글의 구성은 카테고리 고유 구성(장단점·비교표 / 책 핵심 요약·적용 팁 / 일정·신청처·조건표 / 구매 전 확인)을 그대로 따른다.' : '',
    rhythmOnly ? '- ✅ 양식에서 가져오는 것: 문장 길이·어미·줄바꿈 위치·문단 호흡·말투의 온도. 그 호흡으로 카테고리 구성을 채운다.' : '',
    rhythmOnly ? '- 형광펜(==...==)은 글 전체 3~5곳 이내. 양식이 형광펜을 자주 쓰라고 해도 그대로 따라 하지 않는다.' : '',
    soft && !rhythmOnly ? '- 우선순위: 이 양식의 구성 순서·문단 호흡·기호·말투가 [카테고리 구성]·[글쓰기 톤]·[블로그 구조]보다 먼저다. 충돌하면 이 양식을 따른다. 다만 분량·소제목 수 계약은 양보하지 않는다.' : '',
    soft ? '- 분량: 이 양식에서는 호흡과 순서를 빌린다. 호흡이 짧아도 [분량] 규칙은 양보하지 않는다. 짧은 호흡은 짧은 글이 아니다.' : '',
    st.prose ? '- 이 양식은 산문이다: "① ② ③" 번호 라벨·"💡 예를 들면" 라벨·체크리스트·비교표로 끊지 않는다. 같은 내용을 이야기 문단으로 푼다.' : '',
    st.who ? `- 이 글이 왜 읽히는가: ${s(st.who, 200)}` : '',
    struct ? `- 구성 뼈대(위에서부터 이 순서대로 "## " 소제목을 만든다. 번호는 붙이지 않는다):\n${struct}` : '',
    st.rhythm ? `- 문단 호흡${soft ? '' : '(문장 길이만)'}: ${s(st.rhythm, 320)}${soft ? ' — 이 호흡은 문장을 짧게 끊으라는 규칙일 뿐, 글을 짧게 쓰거나 소제목을 적게 쓰라는 뜻이 아니다.' : ''}` : '',
    symbols ? `- 쓰는 기호·박스(본문에 실제로 넣는다):\n${symbols}` : '',
    st.voice ? `- 말투 DNA: ${s(st.voice, 320)}` : '',
    rules ? `- 지킬 규칙:\n${rules}` : '',
    blocks ? `- 반드시 넣는 블록(아래 문구로 시작하는 '독립된 한 줄'로 쓴다 — 그 줄이 서식 박스로 바뀐다):\n${blocks}` : '',
    '- 저작권: 이 사람의 실제 문장을 옮기지 않는다. 뼈대·호흡·기호·말투만 내 글로 다시 쓴다. 글에 이 사람 이름·블로그 이름을 쓰지 않는다.',
  ]
    .filter(Boolean)
    .join('\n');
}

/** 내 사진 — 실제로 첨부된 사진만 번호를 매기고, Gemini 에 inlineData 로 함께 보낸다. */
function blogPhotos(b) {
  const out = [];
  let total = 0;
  arr(b.photos, MAX_INLINE_IMAGES).forEach((p) => {
    if (!p || typeof p !== 'object') return;
    const mime = s(p.mime, 40).toLowerCase();
    const data = String(p.data == null ? '' : p.data).replace(/^data:[^,]*,/, '').trim();
    if (!/^image\/(jpeg|png|webp)$/.test(mime)) return;
    if (!data || data.length > MAX_INLINE_ONE) return;
    if (total + data.length > MAX_INLINE_TOTAL) return;
    total += data.length;
    out.push({ n: out.length + 1, mime, data, name: s(p.name, 80) || 'photo' + (out.length + 1) + '.jpg', memo: s(p.memo, 200) });
  });
  return out;
}

/* 🧬 AI 티 빼기 — 말투 DNA · 감각 치환 · 사람 슬롯 · 제휴 정직성 (2026-11-27) */
const HUMAN_SLOT_LINE = '> ✍️ 내 경험 한 줄: (여기에 직접 겪은 장면·수치를 한 줄로 넣으세요)';

const RHYTHM_HINTS = [
  ['친근한 구어체', '문장 끝을 "~거든요 / ~죠 / ~더라고요 / ~네요"로 섞는다. "~합니다"체는 쓰지 않는다.'],
  ['담백한 경험담', '"~더라고요 / ~네요" 위주. 감탄·과장 없이 담백하게 끊는다.'],
  ['설명체', '"~입니다 / ~합니다"로 단정하게. 구어체·감탄·말줄임 금지.'],
  ['전문가 톤', '"~로 봅니다 / ~입니다"로 근거·수치를 앞세운다. 감정 표현 금지.'],
];

function dnaBlock(b) {
  const d = (b && b.dna) || {};
  const lines = [];
  const rhythm = s(d.rhythm, 90);
  const emoji = s(d.emoji, 40);
  if (rhythm) lines.push('- 어미·호흡: ' + rhythm);
  RHYTHM_HINTS.forEach(function (h) {
    if (rhythm.indexOf(h[0]) > -1) lines.push('- 실제 문장에 적용: ' + h[1]);
  });
  if (emoji) lines.push('- 이모지: ' + emoji);
  const sample = s(d.sample, 1500);
  if (sample) lines.push('- 내 말투 샘플(문장 길이·말버릇 참고):\n"""' + sample + '"""');
  if (!lines.length) return '';
  return '\n[내 말투 DNA — 문장마다 이 리듬을 지킨다]\n' + lines.join('\n');
}

function blogExtraBlocks(b) {
  const out = [];
  if (b && b.sensory) {
    out.push(
      '\n[감각·장면 치환 — 어기면 실패다]\n' +
        '- "좋아요/편해요/따뜻해요/만족스러워요/편리해요" 같은 추상어를 쓰지 않는다. 눈에 보이는 장면·행동·수치로 바꾼다. (예: "바닥 온도가 3분 만에 24도에서 29도로 올랐다", "한 손으로 12초 만에 펼쳤다")\n' +
        '- 소리·냄새·온도·무게 같은 감각은 [내 경험 메모]·사진·[참고 자료]에서 확인된 것만 쓴다. 지어내지 않는다.'
    );
  }
  if (b && b.slots && s(b.experienceNote, 2000)) {
    out.push(
      '\n[사람 슬롯 — 정확히 2곳]\n' +
        '- [내 경험 메모]의 실제 장면·수치를 본문 두 곳에 자연스럽게 녹인다(별도 안내 줄·자리표시자를 만들지 않는다).\n' +
        '- 메모에 없는 디테일을 덧붙이지 않는다.'
    );
  }
  const af = (b && b.affiliate) || null;
  if (af && Array.isArray(af.items) && af.items.length) {
    const list = af.items
      .slice(0, 3)
      .map((p, i) => `${i + 1}) ${s(p.name, 60) || '추천템'} (장점:${s(p.pro, 80) || '-'} / 단점:${s(p.con, 80) || '-'} / 비추천:${s(p.notfor, 80) || '-'})`)
      .join(' | ');
    out.push(
      '\n[제휴 상품 — 솔직하게]\n' +
        '- 이 글에는 사용자가 실제로 붙일 상품이 있다: ' + list + '\n' +
        (af.cons ? '- 본문 끝에 "## 솔직히 아쉬웠던 점 & 비추천 대상" 섹션을 반드시 넣고 위 단점·비추천 대상을 그대로 쓴다.\n' : '') +
        '- 상품 링크·가격·수수료 문구는 쓰지 않는다(뒤에서 자동으로 붙는다). 확인하지 않은 성능·수치를 만들지 않는다.\n' +
        '- "무조건 추천", "역대급", "인생템" 같은 과장 표현을 쓰지 않는다.'
    );
  }
  const angle = s(b && b.angle, 40);
  if (angle) {
    const map = {
      '실패담→해결기':
        '실패·시행착오를 먼저 꺼내고, 왜 그랬는지 → 어떻게 해결했는지 순서로 전개한다. 실패는 [내 경험 메모]에 있을 때만 1인칭으로 쓰고, 없으면 "많이 하는 실수는" 으로 일반화한다.',
      '단점 먼저 까기':
        '도입에서 단점·후회 포인트를 먼저 말해 신뢰를 얻고, 그 다음 어떤 조건이면 괜찮은지 뒤집는다.',
      'A vs B 냉정 비교':
        '두 선택지를 같은 기준(가격·시간·관리·수명)으로 나란히 놓고, 결론은 "상황별로 다르다"로 냉정하게 닫는다.',
      '현실 수다·일기형':
        '정리된 보고서가 아니라 그날 있었던 일을 이야기하듯 쓴다. 문장을 짧게 끊고, 중간에 생각이 바뀌는 지점을 남긴다.',
      '체크리스트 직설형':
        '인사·서론 없이 체크리스트로 바로 시작한다. 항목마다 "왜 이걸 확인해야 하는지" 한 줄씩 붙인다.',
      '비추천 가이드':
        '이 상품·장소·방법을 권하지 않는 사람을 먼저 정의하고, 그 다음 어떤 조건이면 괜찮은지 좁혀 준다.',
    };
    out.push('\n[전개 앵글 — 이 순서로 쓴다]\n- ' + angle + ': ' + (map[angle] || '이 앵글에 맞는 순서로 전개한다.'));
  }
  return out.join('');
}

/* 🎨 글쓰기 톤 · 블로그 구조 5종 — creator-studio 이식 (2026-11-28) */
const BLOG_TONE_MAP = {
  '친근한 육아/생활 구어체':
    '해요체 위주로 짧게 끊는다. 생활 장면(아이·집·주말)을 예로 들고, 딱딱한 정의부터 시작하지 않는다.',
  '정보 전달 전문가 톤':
    '담백한 ~입니다체. 근거·수치·조건을 먼저 쓰고 감탄·감정 표현은 쓰지 않는다. 문장 길이를 일정하게 유지한다.',
  '솔직한 내돈내산 리뷰 톤':
    '조건과 아쉬운 점을 먼저 말한다. 1인칭 경험은 [내 경험 메모]에 있는 것만 쓰고, 과장·최상급 표현은 금지한다.',
  '감성 스토리텔링 톤':
    '장면·감각 묘사로 시작해 문장 길이를 변주한다. 결론은 차분하게, 감정을 강요하지 않는다.',
  '직설적 비교 분석 톤':
    '단정적인 어미로 기준을 명시한다. "좋을 수도 있어요" 같은 우유부단한 표현을 쓰지 않고 상황별 결론을 끊어 준다.',
  '깔끔한 정보 요약형':
    '목록·표·짧은 문단 중심. 군더더기 수식어를 빼고 확인된 정보만 남긴다.',
};
const BLOG_STRUCTURE_MAP = {
  '경험공감형':
    '도입에서 독자가 겪었을 상황을 공감으로 열고 → 흔한 시행착오 → 정착한 기준 → 독자가 바로 쓸 정리 순서로 전개한다.',
  '비교분석형':
    '비교 기준 3~4개를 먼저 제시하고 → 후보를 같은 기준으로 나란히 놓고 → 상황별 결론으로 닫는다. 표를 반드시 쓴다.',
  '체크리스트형':
    '인사·서론 없이 점검 항목으로 바로 시작한다. 항목마다 "왜 이걸 확인해야 하는지" 한 줄을 붙이고 마지막에 요약 체크를 둔다.',
  'Q&A해결형':
    '독자가 실제로 검색할 질문 4~5개를 소제목으로 세우고, 각 질문에 짧은 답 → 근거 → 예외 순서로 답한다.',
  '실패→해결 반전형':
    '흔한 실수·실패 장면 → 왜 그렇게 되는지 원인 → 반전(해결) → 재발 방지 3가지 순서로 전개한다.',
  /* 📰 생활정보 세부 성격(2026-12-03) — 화면의 4개 칩과 같은 이름 */
  '지원금·혜택 조건표형':
    '대상·기간·금액·신청 방법을 표 한 개로 먼저 보여 주고 → 내 경우(소득·가구·나이)에 대입 → 지금 할 일 → 조건에서 빠지는 예외 순서로 전개한다. 금액·날짜는 확인된 것만 쓰고 모르면 [확인 필요]로 둔다.',
  '일정·행사 캘린더형':
    '오늘 기준 남은 일정을 날짜순으로 세우고, 일정마다 장소·요금·예약 여부·주차를 붙인다. 이미 끝난 일정은 지났다고 밝히고, 다음에 올 일정으로 넘어간다.',
  '육아·살림 스펙비교형':
    '같은 기준(가격·용량·소모품비·세척 난이도·소음·무게)을 먼저 정하고 → 후보를 같은 기준으로 표에 나란히 → 우리 집 조건이면 무엇인지로 닫는다. 스펙은 확인된 값만 쓴다.',
  '생활 꿀팁 3단계형':
    '준비물(집에 있는 것 우선) → 1·2·3단계 → 자주 하는 실수 → 하기 전/후 비교 순서. 효과·소요 시간은 확인된 범위에서만 말한다.',
  /* ☕ 일상·에세이 기본 구조(2026-11-30) — 화면(#lifeStruct 6종)과 서버가 같은 값을 갖는다 */
  '톡·대화체형':
    '누군가에게 말을 거는 짧은 대화로 연다("이거 알아?", "잠깐만, 이거 먼저 봐"). 2~3마디 안에 본론으로 들어가고, 문단마다 말 거는 호흡을 유지한다. 표·주식 꼬리말은 쓰지 않는다.',
};
function blogToneBlock(b){
  const t = s(b && b.toneChoice, 40);
  if (!t) return '';
  const g = BLOG_TONE_MAP[t] || '이 톤을 문장마다 유지한다.';
  return `\n[글쓰기 톤 — 이 말투로] ${t}\n- ${g}\n- 위 톤이 [블로그 양식]과 충돌하면 [블로그 양식]을 따른다. 톤은 양식이 비워 둔 자리만 채운다.`;
}
function blogStructBlock(b){
  const st = s(b && b.blogStructure, 40);
  if (!st) return '';
  const g = BLOG_STRUCTURE_MAP[st] || '이 구조에 맞는 순서로 전개한다.';
  return `\n[블로그 구조 — 이 뼈대로 쓴다] ${st}\n- ${g}\n- 위 섹션 순서와 충돌하면 [블로그 양식]의 구성 순서를 우선한다(양식이 있으면 구조의 뼈대는 양식이 정한다).`;
}

/* 🗂️ 생활·수익 전용 카테고리 — 문체·구성·오늘의 추천 검색 (2026-11-29 · 2026-12-03 여행·라이프 복구)
   · econ(경제·재테크) · book(도서) · deals(특가) · revu(리뷰) · life(생활정보) · travel(여행·라이프) · shopping · daily
   · 블로그·쇼츠 프롬프트와 topic_search(검색 그라운딩)가 같은 정의를 같이 쓴다. */
const LIFE_CATS = {
  /* 📘 주식·투자(기법·도서)(2026-12-04 저녁) — 위 메인 📁 카테고리에서 바로 고르는 카테고리.
     · 금융 자문이 아니라 '자료 정리'다 — 매수/매도 권유·수익 보장을 쓰지 않는다.
     · 오늘의 후보는 신간·베스트셀러 투자서, 대가·트레이더의 매매법 기사·인터뷰, 오늘 증시에서 그 기법이 걸린 장면. */
  stockbook: {
    label: '폭스 주식·투자(기법·도서)',
    search:
      '한국 시간 오늘 기준으로 투자자가 읽고 이야기하는 주식·투자 기법·매매법·도서 소재 — ① 화제가 된 투자서·신간·베스트셀러(제목·저자·출간일이 확인되는 책) ② 대가·트레이더의 매매법·진입 기준·손절 원칙을 다루는 기사·인터뷰 ③ 오늘 증시에서 그 기법이 실제로 걸린 장면(주도 테마·수급 주체·거래대금·거래량) 중 최근 1~2주 안에 보도된 것',
    tone: '전문 분석체. "저자는 ~라고 말한다 / 이 기준을 그대로 써먹으면 ~다"로 쓰고, 매수·매도 단정과 수익 보장은 쓰지 않는다.',
    structure:
      '책·대가의 핵심 주장 1줄 → 실전 기법과 진입 기준(조건·수치) → 손절·익절·비중 규칙 → 실전 예시 → 초보가 틀리는 지점·자료의 한계 → 📌 도서·출처 기본 정보',
  },
  econ: {
    label: '폭스 경제·재테크',
    search:
      '한국 시간 오늘 기준으로 직장인·가계가 지금 실제로 검색하고 읽을 만한 경제·재테크 이슈 — 금리·환율·물가·세금·연말정산·연금·대출·청약·정부 지원금·정책 발표 중 최근 1~2주 안에 보도된 것',
    tone: '숫자와 조건을 먼저 말하고 감정 표현은 뒤로 미룬다. ~입니다체로 담백하게, 단정할 수 없는 것은 조건으로 쓴다.',
    structure:
      '내 지갑 영향 3단 도미노 — ① 무슨 일이 있었나(확인된 사실·수치) → ② 그래서 내 통장·대출·연금·생활비가 어떻게 흔들리나 → ③ 지금 확인하거나 바꿔 볼 것 3가지',
  },
  book: {
    label: '폭스 도서',
    search:
      '오늘 기준 서점가에서 실제로 화제이거나 새로 나온 책 — 경제·자기계발·에세이·소설 중 블로그 서평으로 읽을 만한 것(제목·저자·출간 정보가 확인되는 책만)',
    tone: '책을 권하는 사람의 담백한 어조. 감탄사와 과장을 줄이고, 읽는 사람의 상황을 먼저 그린다.',
    structure:
      '핵심 메시지 3가지 → 메시지마다 "내 삶에 어떻게 적용할지" 적용팁 1개 → 이 책이 맞는 사람 / 맞지 않는 사람',
  },
  deals: {
    label: '폭스 특가',
    search:
      '오늘 기준 진행 중인 가족·생활 특가 — 숙소·키즈·레저·생활가전·식품 할인 중 판매 조건(가격·기간·대상)이 확인되는 것',
    tone: '가격과 조건을 먼저 말하고 과장하지 않는다. "최저가"는 확인된 범위 안에서만 쓰고, 추가 비용은 반드시 밝힌다.',
    structure:
      '가성비 비교표(정가 / 할인가 / 실제 결제 총액 / 추가 비용) → 조건 함정 3가지 → 이 조건이면 이득, 아니면 손해',
  },
  revu: {
    label: '폭스 리뷰',
    search:
      '오늘 기준 체험단·내돈내산 리뷰 소재로 쓸 만한 생활·육아·뷰티·식품·가전 아이템과 그 실사용 포인트',
    tone: '솔직한 내돈내산 리뷰 톤. 장점만 늘어놓지 않고 아쉬운 점을 먼저 말한다.',
    structure:
      '장단점 표(같은 기준으로 나란히) → 실사용 팁 3개 → 이건 사지 마세요(비추천 대상)',
  },
  /* ✈️ 폭스 여행·라이프(2026-12-03 복구 — 「생활정보」와 별개 카테고리로 함께 둔다).
     · 여행·나들이·캠핑 소재는 이 카테고리가 맡는다. 생활정보(life)는 지원금·일정·육아살림·꿀팁만. */
  travel: {
    label: '폭스 여행·라이프',
    search:
      '오늘 기준 이번 주~이번 달에 실제로 가볼 만한 국내 여행·나들이 — 축제·전시·눈꽃·온천·캠핑·실내 키즈 명소 중 운영 기간·요금·예약 정보가 확인되는 것',
    tone: '동행자(아이·부모) 눈높이의 친근한 구어체. 현장에서 겪을 일을 먼저 짚는다.',
    structure:
      '준비물 체크 → 시간대별 동선 → 주차·입장료·예약 팁 → 비·한파일 때 대안',
  },
  /* 📰 폭스 생활정보(2026-12-03 — 새 카테고리로 추가. 「여행·라이프」와 별개로 함께 쓴다).
     · 지원금·혜택 / 계절 축제·행사 / 세금·검진 일정 / 육아·살림 비교를 한 카테고리로 받는다.
     · subtypes(세부 성격)는 화면의 4개 칩과 같은 순서·같은 뼈대다 — 글 구조 선택과 프롬프트가 같이 쓴다. */
  life: {
    label: '폭스 생활정보',
    search:
      '한국 시간 오늘 기준으로 생활에 바로 쓰이는 정보 — ① 정부·지자체 지원금과 신청 기간 ② 계절 축제·행사·전시(운영 기간·요금 확인되는 것) ③ 연말정산·건강검진·재산세처럼 마감이 있는 세금·검진 일정 ④ 육아·살림(이유식·기저귀·생활가전·청소·장보기) 비교 — 최근 1~2주 안에 공지·보도로 확인되는 것만',
    tone: '조건과 마감일을 먼저 말하는 담백한 정보체. ~입니다체로 쓰고, 확인되지 않은 금액·날짜는 쓰지 않는다.',
    structure:
      '한 줄 결론 → 조건표(대상·기간·금액·방법) → 내 경우엔 이렇게 → 지금 할 일 3가지 → 놓치기 쉬운 예외',
    subtypes: [
      { key: 'grant', label: '지원금·혜택형', struct: '지원금·혜택 조건표형',
        hint: '대상·소득·재산 기준, 신청 기간, 금액, 신청처(온라인·주민센터)를 표 한 개로 먼저 보여 주고, 조건에서 빠지는 경우를 바로 아래에 적는다' },
      { key: 'calendar', label: '일정·행사형', struct: '일정·행사 캘린더형',
        hint: '날짜·기간을 시간순으로 세우고, 장소·요금·예약 필요 여부·주차를 항목마다 붙인다. 마감이 지난 일정은 지났다고 밝힌다' },
      { key: 'compare', label: '육아·살림 비교형', struct: '육아·살림 스펙비교형',
        hint: '같은 기준(가격·용량·소모품비·세척 난이도·소음)으로 후보를 나란히 놓고, 우리 집 조건이면 무엇이 맞는지로 닫는다' },
      { key: 'tip', label: '생활 꿀팁형', struct: '생활 꿀팁 3단계형',
        hint: '바로 따라할 3단계 + 준비물(집에 있는 것 우선) + 자주 하는 실수. 효과·소요 시간은 확인된 범위에서만 쓴다' },
    ],
  },
  /* 🛍️ 쇼핑 커넥트(2026-12-03) — 실측 상품 카드(에누리)로 쓰는 비교 큐레이션 글.
     · 사용자가 "안 써본 제품을 써본 척하지 않는다"고 못 박았다 → 내돈내산 후기 톤 금지. */
  shopping: {
    label: '폭스 쇼핑 커넥트',
    search:
      '오늘 기준 실제 판매 중인 생활·육아·주방·계절 가전 상품 — 상품명·가격·판매처가 확인되는 것만(에누리 가격비교 실측)',
    tone: '객관적 스펙·가격 비교 큐레이션 톤. ~입니다체로 담백하게 쓰고, 써보지 않은 제품을 써본 것처럼 쓰지 않는다.',
    structure:
      '도입(독자 고민 공감 2~3줄 + 오늘 볼 제품) → ✔ 고르기 전 체크할 것 3~4 → 제품별 핵심 포인트 + 실제 후기 인용(장점 후기 · 아쉬운 점/단점 후기 각 1줄) + ✔ 가격·할인·평점/스펙(미확인은 [확인 필요]) + 👉 [구매 링크 자리] → ✔ 상황별 추천 정리 + 글쓴이의 한 줄 생각 → Q&A 2개 + 가격·행사 기준일 안내 한 줄',
    honest: true,
  },
  /* ☕ 일상·에세이 — 정보 전달이 아니라 1인칭 공감 글. 표·주식 꼬리말·도구 홍보를 쓰지 않는다. */
  daily: {
    label: '폭스 일상·에세이',
    search:
      '오늘 한국 사람들이 실제로 겪고 이야기하는 일상 화제 — 날씨·계절·가족·아이·동네·음식·산책·경기·추억 중 최근 1~2일 안에 보도되거나 화제인 것',
    tone: '따뜻한 1인칭 구어체. 해요체 위주로 짧게 끊고, 감정을 설명하지 않고 장면으로 보여 준다.',
    structure:
      '공감 도입 → 그날의 장면 풀기 → 마음 한 켠 → 가벼운 여운 → 이웃에게 묻는 질문',
  },
};
/* 🔁 옛 저장값 호환 — 생활정보 표기 변형만 받는다. travel 은 이제 별개 카테고리라 별칭에서 뺐다(2026-12-03). */
const LIFE_CAT_ALIAS = { lifeinfo: 'life', shop: 'shopping', shopconnect: 'shopping' };
function lifeCat(key){ const k = s(key, 16); return LIFE_CATS[k] || LIFE_CATS[LIFE_CAT_ALIAS[k]] || null; }
/* 🚦 이 글은 '생활·수익' 글인가 — true 면 주식 시황 전용 꼬리말·프롬프트를 절대 붙이지 않고,
   분량도 생활 글 기준(2,400~3,200자·소제목 6개 이상)을 쓴다(2026-11-29).
   · category(위 6개 전용 카테고리)를 고르면 그 카테고리 문체·구성이 붙는다.
   · 카테고리·페르소나 OS 나 아래 '블로그 양식·테마'처럼 theme 만 고른 경우에도 주식 시장(theme=stock)이
     아니면 같은 생활 글 기준을 쓴다 — 같은 테마를 골랐는데 글자수가 900자/2,400자로 갈리면 안 된다. */
const LIFE_THEMES = { selfhelp: 1, economy: 1, novel: 1, living: 1, cooking: 1, parenting: 1, travel: 1, hottem: 1,
  econ: 1, revu: 1, daily: 1, life: 1, shopping: 1, stockbook: 1 };   /* 2026-12-02 경제·재테크/리뷰/일상 · 2026-12-03 생활정보/쇼핑 · 2026-12-04 주식·투자(기법·도서) */
function isLifePost(b){
  if (lifeCat(b && b.category)) return true;
  const act = s(b && b.action, 20);
  if (act && act !== 'blog') return false;   /* 쇼츠·다른 액션은 기존 기준 그대로 */
  return !!LIFE_THEMES[s(b && b.theme, 20)];
}
/* 🧹 증시 전용 필드 — 생활·수익 글에서는 프롬프트로 절대 넘기지 않는다(2026-12-03).
   · 클라이언트(스튜디오)·폭스 컴퍼니 핸드오프가 탭을 오가며 남긴 시황 값을 실어 보내도
     서버가 여기서 버린다. theme 이 stock 이어도 생활 카테고리가 있으면 생활 테마로 돌린다. */
const STOCK_ONLY_KEYS = ['facts', 'stockData', 'stock', 'market', 'briefing', 'briefingContext',
  'autoSlot', 'autoSlots', 'slotFacts', 'foxPunch', 'stockGuardSource'];
function lifeStockGuard(b) {
  const out = Object.assign({}, b || {});
  if (!isLifePost(out)) return out;
  STOCK_ONLY_KEYS.forEach((k) => { delete out[k]; });
  if (s(out.theme, 20) === 'stock') out.theme = 'life';
  return out;
}
/* 🧹 생활·수익 본문에 섞여 들어온 주식 시황 전용 꼬리말을 걷어낸다.
   대상: 「내일 09:00 시초가 대응」·「오늘 바로 써볼 무료 도구」·「더 볼 만한 곳」 블록과
   그 안의 갭상승/갭하락·1초 체커 줄. 소제목 단위로 잘라 내고 나머지 본문은 건드리지 않는다. */
const STOCK_FOOTER_RE = /^#{2,4}\s*.*(시초가\s*대응|무료\s*도구|더\s*볼\s*만한\s*곳)/;
/* 🧽 본문 청소 — 자리표시자 줄과 자가평 줄은 남기지 않는다(2026-11-29) */
function cleanBlogBody(body, life){
  const src = String(body == null ? '' : body);
  if (!src) return src;
  const out = src.split('\n').filter((line) => {
    const t = String(line).trim();
    if (!t) return true;
    if (/^>?\s*✍️?\s*내 경험 한 줄/.test(t)) return false;
    if (/^\(?여기에 직접 겪은/.test(t)) return false;
    if (life && /^(아쉬운 점|아쉬웠던 점)\s*[:：]/.test(t)) return false;
    return true;
  }).join('\n');
  return out.replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
}
/* 📌 공식 참고처/핵심 정보 박스는 모델이 글 중간에 두어도 항상 본문 맨 끝(해시태그 줄 앞)으로 옮긴다.
   · 사용자 요청: "본문 마지막(마무리 직전)에 주제에 맞는 공식 정리 박스를 반드시 포함" (2026-12-03)
   · 해시태그 줄("#a #b …")은 박스 뒤 맨 끝에 남긴다. */
function hoistOfficialBox(body) {
  const src = String(body == null ? '' : body);
  if (!src) return src;
  const lines = src.split('\n');
  let start = -1, level = 0;
  const BOX_HEAD = /^(?:📌\s*)?(공식\s*신청처|공식\s*확인처|핵심\s*정보|기준일|도서\s*기본\s*정보|조건·실부담|조건\s*·\s*실부담|구매\s*전\s*확인|장소\s*·\s*운영|장소·운영|행사\s*·\s*일정|행사·일정|비교\s*기준|준비물)/;
  for (let i = 0; i < lines.length; i++) {
    const m = /^(#{2,4})\s+(.+)$/.exec(lines[i].trim());
    if (m && (/📌/.test(lines[i]) || BOX_HEAD.test(m[2].trim()))) { start = i; level = m[1].length; break; }
  }
  if (start < 0) return src;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const m = /^(#{1,4})\s+/.exec(lines[i].trim());
    if (m && m[1].length <= level) { end = i; break; }
  }
  const block = lines.slice(start, end).join('\n').trim();
  const rest = lines.slice(0, start).concat(lines.slice(end)).join('\n');
  const rl = rest.split('\n');
  let tag = '', tagIdx = -1;
  for (let i = rl.length - 1; i >= 0; i--) {
    const t = rl[i].trim();
    if (!t) continue;
    if (/^#[^\s#]+(\s+#[^\s#]+)+$/.test(t)) { tagIdx = i; tag = t; }
    break;
  }
  if (tagIdx >= 0) rl.splice(tagIdx, 1);
  const head = rl.join('\n').replace(/^([\s\S]*?)\n+---\s*$/m, '$1').replace(/\n{3,}/g, '\n\n').trim();
  return (head + '\n\n' + block + (tag ? '\n\n' + tag : '') + '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function scrubStockFooter(body){
  const src = String(body == null ? '' : body);
  if (!src) return { body: src, removed: 0 };
  const lines = src.split('\n');
  const out = [];
  let removed = 0;
  let skipLevel = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const h = /^(#{2,4})\s+/.exec(line.trim());
    if (skipLevel) {
      if (h && h[1].length <= skipLevel) skipLevel = 0;
      else continue;
    }
    if (h && STOCK_FOOTER_RE.test(line.trim())) { skipLevel = h[1].length; removed++; continue; }
    if (/갭상승일\s*때|갭하락일\s*때|1초\s*체커|특가\s*레이더|@폭스시그널/.test(line)) { removed++; continue; }
    out.push(line);
  }
  let txt = out.join('\n');
  txt = txt.replace(/\n+---\s*$/g, '').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
  return { body: txt, removed };
}

/* 🦊 여우 스티커 16장 — assets/fox/*.png (740×640 투명 PNG). id는 본문 마커 [FOX_STICKER:id] 와 같은 값. */
const FOX_STICKERS = {
  hello:      { file: 'official_1.png', label: '안녕!',        when: '도입부 첫 인사' },
  best:       { file: 'official_2.png', label: '최고👍',       when: '결론·칭찬·정리' },
  hi:         { file: 'season_1.png',   label: '안녕!(니트)',   when: '가벼운 시작·일상' },
  thanks:     { file: 'season_2.png',   label: '감사합니다',     when: '마무리 감사' },
  work:       { file: 'it_1.png',       label: '출근완료💻',    when: '직장·업무·루틴' },
  cheer:      { file: 'it_2.png',       label: '칼퇴기원🙌',    when: '응원·마무리·격려' },
  ship:       { file: 'shop_1.png',     label: '배송왔다📦',    when: '특가·도착·구매' },
  unbox:      { file: 'shop_2.png',     label: '언박싱!🎁',     when: '리뷰·개통·선물' },
  go:         { file: 'travel_1.png',   label: '출발!✈️',       when: '여행·나들이 시작' },
  excited:    { file: 'travel_2.png',   label: '두근두근',       when: '여행 준비·설램' },
  weekend:    { file: 'family_1.png',   label: '주말나들이🚗',  when: '가족·주말·차량' },
  kids:       { file: 'family_2.png',   label: '키즈카페🎈',    when: '아이·놀이·체험' },
  stock_chart:{ file: 'stock_chart.png', label: '차트보는중',    when: '시황·분석·수치' },
  stock_wait: { file: 'stock_wait.png',  label: '매수대기',      when: '관망·대기·조건' },
  cook_start: { file: 'cook_start.png',  label: '요리시작!🍳',   when: '요리·리시피 시작' },
  cook_ok:    { file: 'cook_ok.png',     label: '홈쿡성공!✨',   when: '요리 결과·성공' },
};
const FOX_CAT_IDS = {
  econ: ['work', 'best', 'thanks', 'cheer'],   /* 생활·수익 글에 주식 스티커(매수대기)가 붙지 않게 */
  book: ['hi', 'best', 'thanks'],
  deals: ['ship', 'unbox', 'best'],
  revu: ['unbox', 'ship', 'best'],
  travel: ['go', 'excited', 'weekend', 'kids'],
  daily: ['hi', 'thanks', 'weekend', 'kids'],   /* 일상·사계절 — season_1·season_2·family_1·family_2 */
  shopping: ['ship', 'unbox', 'best'],
  analysis: ['work', 'best', 'thanks', 'cheer'],
  signal: ['stock_chart', 'stock_wait', 'best', 'cheer'],
};
const FOX_MARK_RE = /\[FOX_STICKER:([a-z0-9_]+)\]/g;
function foxIdsFor(b){
  const c = s(b && b.category, 12);
  if (FOX_CAT_IDS[c]) return FOX_CAT_IDS[c];
  /* 폭스시그널(주식 시황) 글은 차트·관망 스티커 */
  if (b && (b.foxPunch || s(b.theme, 20) === 'stock')) return FOX_CAT_IDS.signal;
  return ['hello', 'best', 'thanks', 'cheer'];
}
function foxStickerLines(ids){
  return (ids || []).map((id) => `- ${id} → ${FOX_STICKERS[id].label} (${FOX_STICKERS[id].when})`).join('\n');
}
/** 본문에 스티커 마커가 없으면 소제목 사이에 직접 끼워 넣는다 — 렌더링이 비지 않게. */
function placeStickers(body, stickers, ids){
  let txt = String(body || '');
  /* 인라인으로 붙은 마커도 단독 줄로 — 렌더링·복사본 모두 깔끔하게(2026-11-29) */
  txt = txt.replace(/[ \t]*\[FOX_STICKER:([a-z0-9_]+)\][ \t]*/g, '\n\n[FOX_STICKER:$1]\n\n');
  const allowed = (ids || []).filter((x) => FOX_STICKERS[x]);
  const found = [];
  txt.replace(FOX_MARK_RE, (m, id) => { if (FOX_STICKERS[id] && found.indexOf(id) < 0) found.push(id); return m; });
  const want = (arr(stickers, 3).map((x) => s(x && x.id, 20)).filter((id) => FOX_STICKERS[id])).slice(0, 3);
  const use = (found.length ? found : want.length ? want : allowed.slice(0, 2)).slice(0, 3);
  if (!use.length) return { body: txt, stickers: [] };
  const lines = txt.split('\n');
  const heads = [];
  lines.forEach((l, i) => { if (/^##\s+/.test(l.trim())) heads.push(i); });
  const marks = use.slice();
  if (!found.length && heads.length >= 2) {
    /* 1장은 첫 섹션 끝, 남은 장은 뒤쪽 섹션 사이에 끼워 넣는다 */
    const slots = [];
    for (let k = 0; k < heads.length - 1 && slots.length < marks.length; k++) {
      const end = (k + 1 < heads.length ? heads[k + 1] : lines.length) - 1;
      /* 섹션 끝의 빈 줄 바로 앞 */
      let p = end;
      while (p > heads[k] && !lines[p].trim()) p--;
      slots.push(p + 1);
    }
    slots.sort((a, b) => b - a).forEach((pos, idx) => {
      const id = marks[marks.length - 1 - idx] || marks[0];
      lines.splice(pos, 0, '', `[FOX_STICKER:${id}]`, '');
    });
    txt = lines.join('\n');
  }
  /* 🧹 마커 정리 — 모델이 만든 알 수 없는 id(예: [FOX_STICKER:best] 가 목록에 없는 카테고리)와
     4장 이상 중복 마커는 본문·복사본에 원시 태그로 남기지 않는다. 아는 스티커만 최대 3장. */
  const keptIds = [];
  txt = txt.replace(/[ \t]*\[FOX_STICKER:([a-z0-9_]+)\][ \t]*/g, (m, id) => {
    if (!FOX_STICKERS[id]) return '\n';
    if (keptIds.indexOf(id) >= 0 || keptIds.length >= 3) return '\n';
    keptIds.push(id);
    return '\n[FOX_STICKER:' + id + ']\n';
  }).replace(/\n{3,}/g, '\n\n');
  return { body: txt, stickers: keptIds.map((id) => ({ id, label: FOX_STICKERS[id].label, file: FOX_STICKERS[id].file })) };
}

/* 🎬 도입부 5종 — 매 생성마다 다르게 연다(카테고리 성격 우선). */
const INTRO_STYLES = [
  {
    key: '생활 경험담형',
    hint: '오늘 내 주변에서 있었던 작은 장면 하나로 연다(예: 장바구니 영수증, 아이가 물어본 말). 단, [내 경험 메모]에 없는 일을 지어내지 않고 "요즘 자주 보는 장면" 처럼 일반화할 수 있는 것만 쓴다.',
  },
  {
    key: '질문 던지기형',
    hint: '독자가 검색창에 실제로 치는 질문 하나를 첫 문장으로 던지고, 바로 다음 줄에서 짧게 답한다. 인사·배경 설명 없이 시작한다.',
  },
  {
    key: '톡·대화체형',
    hint: '누군가에게 말을 거는 짧은 대화로 연다(“이거 알아?", "잠깐만, 이거 먼저 봐"). 2~3마디 안에 끝내고 바로 본론으로 간다.',
  },
  {
    key: '핵심 요약 선제시형',
    hint: '결론·가장 센 숫자를 첫 문장에 박고 시작한다. 그 다음에 이유를 푼다.',
  },
  {
    key: '체크리스트형',
    hint: '확인할 항목 3개를 번호로 먼저 던지고 시작한다(결론은 마지막에). 표·불릿으로 바로 들어간다.',
  },
];
const INTRO_CAT = {
  econ: ['핵심 요약 선제시형', '질문 던지기형', '체크리스트형'],
  book: ['생활 경험담형', '톡·대화체형', '질문 던지기형'],
  deals: ['핵심 요약 선제시형', '체크리스트형', '질문 던지기형'],
  revu: ['생활 경험담형', '톡·대화체형', '질문 던지기형'],
  travel: ['생활 경험담형', '체크리스트형', '질문 던지기형'],
  daily: ['생활 경험담형', '톡·대화체형'],
  shopping: ['핵심 요약 선제시형', '체크리스트형', '질문 던지기형'],
  analysis: ['핵심 요약 선제시형', '질문 던지기형', '체크리스트형'],
};
function pickIntro(category, requested){
  const req = s(requested, 30);
  if (req) {
    const hit = INTRO_STYLES.filter((x) => x.key === req)[0];
    if (hit) return hit;
  }
  const pool = INTRO_CAT[s(category, 12)] || INTRO_STYLES.map((x) => x.key);
  const key = pool[Math.floor(Math.random() * pool.length)];
  return INTRO_STYLES.filter((x) => x.key === key)[0] || INTRO_STYLES[0];
}
function introBlock(intro){
  if (!intro) return '';
  return `\n[도입부 — 이번 글은 「${intro.key}」로 연다. 매 글 같은 도입을 쓰지 않는다]\n- ${intro.hint}\n- 첫 3줄 안에 이 방식이 드러나야 한다. "안녕하세요" 인사·자기소개·"요즘 많은 분들이"로 시작하지 않는다.`;
}

/** 블로그·blog_to_shorts 프롬프트에 붙는 카테고리 전용 문체·구성 블록. */
/* 🚫 생활·수익 공통 품질 규칙 — 과장어·반복어 원천 차단 + 발행 전 자가진단 80점 유도 (2026-12-03)
   · 화면의 [✅ 검수 → 형식 100점]이 보는 4지표(키워드 밀도·제목 후킹·문단 호흡·저품질 위험)와 같은 기준을
     생성 단계에서 먼저 맞추게 한다. 사용자 요청: "과장어·반복어를 생성 단계에서 원천 차단". */
const LIFE_BAN_EXPR = ['100%', '무조건', '절대', '유일', '최고', '최상', '최강', '완벽', '대박', '역대급', '파격',
  '확실히 보장', '전국 1위', '특효', '만능', '부작용 없음', '치료', '면역력', '다이어트', '항암',
  '수익 보장', '원금 보장', '리딩방', '부업 수익', '무료 증정', '충격', '경악', '소름', '결국 터졌다'];
function lifeQualityBlock(b) {
  if (!isLifePost(b)) return '';
  const hasStyle = !!(b && b.stylePreset && s(b.stylePreset.name, 60));
  const prose = !!(hasStyle && b.stylePreset.prose);
  const longQ = s(b && b.lengthMode, 8) === 'long';
  return `\n[🚫 과장·반복 금지 — 하나라도 나오면 실패다. 생활·수익 모든 카테고리 공통]
- 다음 표현은 쓰지 않는다: ${LIFE_BAN_EXPR.join(' · ')}
  → 대신 사실·조건·수치로 쓴다. ("최고" → "내 기준 1순위, 12/03 확인" / "100%" → "조건을 채우면 대부분")
- 같은 어미·부사·문장 틀을 반복하지 않는다. "~편이에요"·"~것 같아요"·"~할 수 있습니다" 같은 어미를 3문장 연속 쓰지 않는다(3문장마다 어미를 바꾼다). "정말·매우·굉장히·다양한" 같은 수식어는 문단당 1회까지.
- 한 단어(고유명사·검색 키워드 제외)를 본문 전체에서 15회 넘게 쓰지 않는다. 같은 문장·같은 예시를 두 번 쓰지 않는다.
- 숫자·날짜·업체명은 확인된 것만 쓰고, 모르면 "[확인 필요]"로 남긴다.
- 형광펜(==문장==)은 글 전체 3~5곳 이내로만 절제해 쓴다. 양식이 형광펜을 말해도 그보다 많이 쓰지 않는다(0곳이어도 된다).

[✅ 발행 전 자가진단 85점 이상 — 아래 4개를 모두 채운다]
① 메인 키워드(seoKeywords 의 첫 번째)를 제목에 넣고 첫 200자 안에 1회, 본문 전체 ${longQ ? '12~18회' : '7~12회'}(밀도 0.8~3.5%). 그 단어도 ${longQ ? '25' : '15'}회를 넘기지 않는다.
② 제목 3안 모두 — 30자 이내(공백 포함) + 숫자 1개 이상(예: 3가지·12월·31,550원) + (질문 또는 대비 표현) 1개. 메인 키워드는 제목 앞 15자 안에 둔다. 숫자가 없는 제목은 실패다 — 호기심형에도 반드시 숫자를 넣는다.
③ 소제목("## ") 3개 이상 · 마크다운 표 1개 이상 · "- " 목록 3줄 이상(체크리스트는 "✔"가 아니라 "- " 줄로 쓴다 — 검수기가 "- " 목록을 센다) · 문단 평균 60~180자 · 첫 문단 220자 이내${prose ? '' : ' · "[📸 사진: 묘사 | search: 영문검색어]" 자리 1~3곳(사진 DB에서 실제 검색되는 보편 명사만. 장문에서도 0곳이면 실패)'}.
④ 위 금지 표현 0건 · 같은 단어 ${longQ ? '25' : '15'}회 초과 0건.
- 출력 직전에 본문 전체를 다시 훑어 위 금지 표현을 센다. 1개라도 있으면 그 문장을 사실·조건 문장으로 고쳐 쓴 뒤 출력한다(금지어를 남긴 채 내면 실패다).
- 표를 넣은 소제목에도 체크리스트 목록("- " 3줄 이상)을 함께 넣는다. 표만 있고 목록이 0줄이면 85점이 나오지 않는다.
- 출력 전 제목 3안을 한 줄씩 세어 본다: 30자 이내인가 · 숫자가 1개 이상인가 · 메인 키워드가 앞 15자 안인가. 하나라도 빠지면 고쳐 쓴 뒤 출력한다.
- 출력 전 본문에서 "- " 목록 줄과 "[📸 사진: …]" 자리를 센다. 목록 3줄·사진 1곳(장문 1~3곳)이 없으면 넣은 뒤 출력한다.${prose ? '\n- 이 글은 산문형 양식이다 — ③의 표·목록은 양식이 허용할 때만 넣는다(양식이 우선).' : ''}`;
}

/* 📌 카테고리별 하단 '핵심 정보 / 공식 참고처' 박스 — 마무리 문단 바로 앞 1개 (2026-12-03)
   · 없는 기관·전화번호·주소를 만들지 않는다. 확인 안 되면 [확인 필요]. */
const OFFICIAL_BOXS = {
  econ: { title: '📌 기준일·공식 확인처', guide:
    '주요 수치의 기준일과 공식 확인 경로를 표로 정리한다. 이 글에 실제로 필요한 곳만 고른다 — 한국은행 경제통계시스템(ecos.bok.or.kr), 통계청(kostat.go.kr), 금융감독원(fss.or.kr), 홈택스(hometax.go.kr), 정부24(gov.kr), 청약홈(applyhome.co.kr). 기관명·전화번호·링크는 확인된 것만 쓰고 모르면 [확인 필요]. 확인 경로가 정말 없는 주제(단순 시장 이야기)면 이 박스를 생략한다.' },
  book: { title: '📌 도서 기본 정보', guide:
    '저자·출판사·출간일·쪽수·핵심 대상 독자를 표로 정리하고, 확인 경로(알라딘·교보문고·예스24 도서 페이지, 국립중앙도서관 nl.go.kr)를 한 줄 붙인다. ISBN·정가·쪽수는 [참고 자료]에서 확인된 것만 쓰고 지어내지 않는다. 모르면 [확인 필요].' },
  deals: { title: '📌 조건·실부담 확인', guide:
    '상품별 정가·할인가·배송비 포함 실제 결제 총액·유효 기간·판매처를 표로 정리한다. 옵션·쿠폰에 따라 달라질 수 있음을 한 줄로 밝히고, 가격 확인 시점(날짜)을 적는다.' },
  revu: { title: '📌 구매 전 확인', guide:
    '핵심 스펙·소모품비·반품·AS 조건·추천 대상 / 맞지 않는 대상을 표로 정리한다. 써 보지 않은 제품을 써 본 것처럼 쓰지 않고, 확인 경로(제조사 공식 페이지·판매처 상세)를 밝힌다.' },
  travel: { title: '📌 장소·운영 정보', guide:
    '주소·운영 시간·운영 기간·입장료·주차·예약 방법·공식 안내 페이지를 표로 정리한다. 값이 확인되지 않으면 [확인 필요].' },
  shopping: { title: '📌 구매 전 확인', guide:
    '상품별 가격·판매처·배송·반품 조건·핵심 스펙을 표로 정리하고, 가격 확인 시점을 적는다. 판매처·모델명은 [참고 자료]에 있는 것만.' },
  life_grant: { title: '📌 공식 신청처·문의', guide:
    '정부24(gov.kr)·복지로(bokjiro.go.kr)·해당 지자체 홈페이지·주민센터 중 이 지원금의 실제 신청 경로, 신청 기간, 문의처를 표로 정리한다. 대표번호·지원 금액은 확인된 것만 쓰고 모르면 [확인 필요].' },
  life_calendar: { title: '📌 행사·일정 안내', guide:
    '장소·주소, 행사 기간·운영 시간, 예매·입장 방법, 공식 안내 페이지, 주차 정보를 표로 정리한다. 이미 지난 일정은 지났다고 밝힌다.' },
  life_compare: { title: '📌 비교 기준·확인처', guide:
    '무엇을 같은 기준으로 비교했는지(가격·용량·소모품비·소음 등)와 후보별 확인된 스펙을 표로 정리하고, 제조사 공식 스펙 페이지·한국소비자원 비교공감(consumer.go.kr) 같은 확인 경로를 붙인다.' },
  life_tip: { title: '📌 준비물·체크리스트', guide:
    '준비물과 순서를 체크리스트로 정리하고, 참고 기관·공식 가이드(예: 질병관리청 kdca.go.kr, 식약처 mfds.go.kr, 한국소비자원)를 확인된 것만 붙인다. 출처가 확인되지 않으면 기관명을 쓰지 않는다.' },
  life_default: { title: '📌 공식 확인처', guide:
    '이 정보를 다시 확인할 공식 경로(정부24·지자체·공공기관 홈페이지 등)와 문의처를 표로 정리한다. 확인된 것만.' },
  default: { title: '📌 핵심 정보·확인처', guide:
    '독자가 저장해 두고 다시 볼 핵심 값(기간·금액·조건·장소)과 확인 경로를 표로 정리한다. 확인된 것만.' },
};
function lifeSubtypeOf(b) {
  const c = lifeCat(b && b.category);
  if (!c || !c.subtypes) return null;
  const st = s(b && b.blogStructure, 40);
  return c.subtypes.filter((x) => x.struct === st || x.label === st)[0] || null;
}
function officialBoxBlock(b) {
  if (!isLifePost(b)) return '';
  /* 기법 분석 글·📘 주식·투자(기법·도서) 글은 지원금·신청처 박스를 붙이지 않는다
     (전용 양식은 📌 도서·출처 기본 정보 박스를 stockbookBlock 이 직접 정한다 — 박스가 두 개가 되면 실패) */
  if (isTechniquePost(b)) return '';
  const hasStyle = !!(b && b.stylePreset && s(b.stylePreset.name, 60));
  if (hasStyle && b.stylePreset.prose) return '';   /* 산문형 양식 — 표·정리 박스를 넣지 않는다 */
  const cat = s(b && b.category, 12);
  let def = OFFICIAL_BOXS[cat];
  if (cat === 'life') {
    const sub = lifeSubtypeOf(b);
    def = OFFICIAL_BOXS['life_' + (sub ? sub.key : 'default')] || OFFICIAL_BOXS.life_default;
  }
  if (!def) def = OFFICIAL_BOXS.default;
  return `\n[📌 하단 핵심 정보 박스 — 마무리 문단 바로 앞에 딱 1개]
- 이 글의 마지막 소제목으로 "${def.title}" 를 "### " 로 달고, 그 아래 마크다운 표(2열: 항목 | 내용) 3~5행으로 정리한다.
- ${def.guide}
- 값은 [참고 자료]에서 확인된 것만 쓴다. 모르면 "[확인 필요]". 기관명·전화번호·주소·링크를 지어내지 않는다. 링크는 https 주소까지만.
- 이미 쓴 문장을 그대로 반복하지 않는다 — 독자가 저장해 두고 다시 보는 요약으로 만든다.
- 박스는 글 전체에서 1개만. 본문의 마지막 부분(마무리 문단 다음, 해시태그 줄 앞)에 두고, 박스 뒤에 새 소제목을 붙이지 않는다.`;
}

function catBlock(b){
  /* 🎯 기법·전문 분석 글은 생활·쇼핑 카테고리의 구성·금지어를 그대로 쓰지 않는다.
     (생활정보 블록은 '주식 용어를 쓰지 않는다'고 막아, 매매법 분석 글에서 주도주·수급을 못 쓰게 만든다) */
  if (isTechniquePost(b)) {
    return [
      '\n[카테고리 — 🎯 기법·전문 분석 글. 이 글은 생활정보 글이 아니다]',
      '- 문체: 근거를 먼저 말하고 단정 대신 조건으로 쓴다. ~입니다체로 담백하게.',
      '- 구성: 바로 아래 [전문 분석 글] 블록의 7단 구성이 1순위다. 생활정보의 조건표·지원금 구성은 쓰지 않는다.',
      '- 주식·매매 용어(주도주·대장주·수급·타점·손절·익절·거래대금·비중)를 써도 된다 — 주제가 매매 기법 분석이기 때문이다.',
      '- 단, 매수/매도 권유·수익 보장·리딩방 유도는 쓰지 않는다. "이 조건이면 관찰한다"로 쓴다.',
      '- 쇼핑·지원금·축제·육아템처럼 다른 카테고리 화제를 섞지 않는다.',
      '- [참고 자료]에 없는 종목·수치·기간·수익률을 만들지 않는다. 모르면 "[확인 필요]".',
      '- 글 끝에 주식 시황 전용 꼬리말(시초가 대응·무료 도구·1초 체커 박스)은 붙이지 않는다.',
    ].join('\n');
  }
  const c = lifeCat(b && b.category);
  if (!c) return '';
  const hasStyle = !!(b && b.stylePreset && s(b.stylePreset.name, 60));
  return [
    `\n[카테고리 — 「${c.label}」 전용 구성. 이 글은 이 카테고리 독자만 상대한다]`,
    `- 문체: ${c.tone}`,
    `- 구성(소재 범위·무엇을 말할지): ${c.structure}`,
    hasStyle
      ? '- [블로그 양식]이 켜져 있다 — 말할 소재(무엇을)는 이 카테고리에서 가져오고, 순서·호흡·기호·말투는 [블로그 양식]을 따른다.'
      : '- 위 구성과 [블로그 양식]의 섹션 순서가 부딪히면 이 카테고리 구성을 우선한다(무엇을 말할지가 먼저다).',
    '- 이 카테고리에 맞지 않는 화제(예: 특가 글이 아닌데 매수·매도 타점)를 섞지 않는다.',
    '- 주식 시황 용어(시초가·갭상승·갭하락·종가베팅·수급·거래대금·코스피·주도주·매수 타점)를 쓰지 않는다. 이 글은 주식 글이 아니다.',
    '- 글 끝에 주식용 꼬리말(「내일 09:00 시초가 대응」·「오늘 바로 써볼 무료 도구」·1초 체커·특가 레이더·유튜브 @폭스시그널 박스)을 절대 붙이지 않는다. 그 블록은 시스템이 주식 글에만 따로 붙인다.',
    '- [참고 자료]가 이 카테고리와 다른 분야(예: 도서 글에 증시 시황, 여행 글에 종목 수급)면 그 자료를 인용하지 않는다. 그럴 땐 주제와 이 카테고리 구성만으로 쓰고, 자료 속 수치·종목·지수를 옮겨 오지 않는다.',
    /* 📰 생활정보 세부 성격 — 화면의 4개 칩(#lifeSub)이 blogStructure 로 넘긴다. */
    (function(){
      const st = s(b && b.blogStructure, 40);
      const sub = (c.subtypes || []).filter((x) => x.struct === st || x.label === st)[0];
      if (!sub) return '';
      return '\n[생활정보 세부 성격 — 「' + sub.label + '」 · 뼈대 「' + sub.struct + '」]\n- 뼈대: ' + sub.hint + '\n'
        + '- 이 성격에 맞는 표·일정·체크 항목을 최소 1개 넣는다. 다른 성격(예: 꿀팁형 글에 지원금 조건표)을 섞지 않는다.\n'
        + '- 제목·도입에 마감일이나 대상 조건을 한 번은 드러낸다(독자가 "내 얘기인지" 3초 안에 판단하게).';
    })(),
    /* 🛍️ 쇼핑 커넥트 — 실측 상품 비교 글의 신뢰 원칙 (사용자 확정: 안 써본 제품을 써본 척하지 않는다) */
    c.honest
      ? '\n[🛍️ 쇼핑 커넥트 — 신뢰 원칙. 하나라도 어기면 실패다]\n'
        + '- 너는 이 제품들을 사서 써 본 사람이 아니다. "써봤더니"·"내돈내산"·"한 달 써보니"·"직접 써보니" 같은 1인칭 사용 후기를 절대 쓰지 않는다.\n'
        + '- 대신 [참고 자료]의 실측값(상품명·가격·판매처·스펙)만 근거로 객관 비교를 쓴다. 자료에 없는 스펙·가격·인증·수치를 만들지 않는다.\n'
        + '- 구매자 의견은 "리뷰에서 자주 보이는 의견"으로만 쓰고, 어디까지가 판매처·리뷰 요약인지 문장 안에서 밝힌다.\n'
        + '- 이 글이 광고·제휴를 포함할 수 있다는 사실을 도입 또는 마무리에 한 줄로 밝힌다(과장 없이).\n'
        + '- 가격은 확인 시점(자료의 측정·수집 시각)을 붙이고, 옵션·배송비·쿠폰에 따라 달라질 수 있음을 적는다.\n'
        + '- "무조건 추천"·"역대급"·"인생템" 같은 과장 표현 금지. 비추천 대상(이런 사람에게는 맞지 않음)을 반드시 한 곳 넣는다.\n'
        + '- 비교표는 상품 기준으로 만든다 — 「| 상품 | 가격 | 판매처 | 배송 | 특징 |」. 생활정보의 조건표(대상·기간·방법)를 그대로 쓰지 않는다.'
      : '',
  ].filter(Boolean).join('\n');
}

/* ☕ 폭스 일상·에세이 — 원클릭 일상글. 정보글 규칙(표·수치·깊이 3종)을 쓰지 않는다. */
function promptDailyEssay(b){
  const topic = s(b.topic, 200);
  const note = s(b.experienceNote, 1200);
  const facts = arr(b.dailyFacts, 2);
  const date = kstYmd();
  const day = kstDayName();
  const ids = FOX_CAT_IDS.daily;
  const foxBlock = `\n[여우 스티커 — 본문에 정확히 2~3장. 이 목록의 id 만 쓴다]\n${foxStickerLines(ids)}\n`
    + '- 넣는 자리: 소제목과 소제목 사이, 그 섹션 마지막 문단 다음 줄. **반드시 단독 줄로** `[FOX_STICKER:id]` 만 쓴다.\n'
    + '- 도입 뒤 1장 + 중간 1장 + 마무리 1장 이하. 같은 id 를 두 번 쓰지 않는다. 표 안에는 넣지 않는다.\n'
    + '- 결과 JSON 의 stickers 배열에 넣은 id 와 자리(where)를 적는다.';
  const user = [
    `[오늘] ${date} (${day}요일, 한국 시간 KST)`,
    `[한 줄 메모 — 사용자가 직접 쓴 오늘의 일상] "${topic}"`,
    note ? `\n[사용자 메모 — 여기 적힌 사실만 1인칭으로 쓴다]\n"""${note}"""` : '',
    '\n' + dailyFactBlock(facts, date),
    '\n[이 글의 성격] 40대, 두 아이를 키우는 직장인 아빠가 조용히 앉아 쓴 1인칭 일상 에세이. 정보 전달글이 아니라 공감 글이다. 잘 쓰인 이웃 블로그의 일상 글처럼 담백하게.',
    '\n[구성 — 이 순서를 뼈대로]\n'
    + '1) 도입 2~4문장: 인사·자기소개 없이 그날의 장면 하나로 시작한다. 소리·온도·표정·아이의 말 같은 감각 하나를 먼저 놓는다.\n'
    + '2) 장면 풀기 3~4문단: 그 일이 있던 때의 상황과 마음속 말을 천천히. 짧은 문장과 긴 문장을 섞는다.\n'
    + '3) 마음 한 켠: 왜 아쉬웠는지/왜 따뜻했는지 — 남에게 설명하듯이 아니라 혼잣말처럼.\n'
    + '4) 여운 1~2문단: 내일의 작은 다짐, 혹은 지금 창밖의 풍경.\n'
    + '5) 마무리 질문: 이웃에게 말을 거는 질문 1~2문장. ("여러분은 어땠어요?" 같은 자연스러운 존댓말. 댓글을 부르는 질문)',
    '\n[소제목] "## " 소제목 3~4개. 일상어로 짧게. 번호를 붙이지 않는다. (예: "## 아침에 본 뉴스", "## 그래도 밥은 먹어야지")',
    '\n[분량] 1,200~1,800자(공백 포함). 900자 미만이면 실패다.',
    '\n[출력 전 자체 점검 — 어긴 채로 내면 실패다] body 의 "## " 소제목이 3~4개인지, 글자수(공백 포함)가 1,200자 이상인지 세어 보고 부족하면 장면을 더 쓴 뒤 출력한다.',
    '\n[문체] 해요체 위주. 문단은 1~3문장으로 짧게. "~했습니다"만 반복하지 말고 "~더라고요 / ~잖아요 / ~네요"를 섞는다. 감정은 형용사로 선언하지 말고 행동·장면으로 보여 준다.',
    '\n[금지 — 하나라도 나오면 실패]\n'
    + '- 표(마크다운 | |) 금지. 비교표·체크리스트·정리 박스 금지.\n'
    + '- 주식·시황 용어(시초가·수급·코스피·매수·타점·거래대금·갭) 금지. 주식 꼬리말·무료 도구·1초 체커·특가 레이더·유튜브 @폭스시그널 박스 금지.\n'
    + '- "아쉬운 점:", "✍️ 내 경험 한 줄:", "[확인 필요]" 금지.\n'
    + '- 확인되지 않은 스코어·날짜·상대팀·선수 이름·장소명·가격을 만들지 않는다.\n'
    + '- 교훈을 강요하는 마무리("중요합니다", "명심해야 합니다") 금지.\n'
    + '- 과장 표현(100%·무조건·절대·최고·완벽·유일·역대급·대박 등) 금지 — 사실과 장면으로 쓴다. 같은 어미를 3문장 연속 반복하지 않는다.\n'
    + '- 본문 끝에 "#태그1 #태그2 …" 해시태그 한 줄만 넣는다(5~7개, 공백 없는 형태).',
    foxBlock,
    '\n[출력] titles(3개: 호기심형·SEO형·친근형, 각 32자 이내) · tags(10개) · seoKeywords(5~7개) · gaps(2개) · stickers(2~3개) · body(마크다운) · warnings(확인 필요 목록) 만 JSON 으로.',
  ].filter(Boolean).join('\n');
  return {
    system: '너는 한국어 일상 에세이를 쓰는 40대 직장인 블로거다. 뉴스 요약이나 정보 글이 아니라, 오늘 있었던 일과 그때의 마음을 담백하게 쓴다. 확인된 것만 쓰고 없는 숫자를 만들지 않는다.',
    user,
    schema: SCHEMA_BLOG,
    maxTokens: 3200,
    temperature: 0.95,
    meta: { introStyle: '생활 경험담형', category: 'daily', foxIds: ids, essay: true },
  };
}

/* ☕ 일상·에세이 분량 보강 — 정보글처럼 표·체크리스트로 늘리지 않고, 같은 날의 다른 장면 한두 문단을 덧붙인다. */
function promptAppendDaily(b, cur){
  return {
    system: '너는 한국어 일상 에세이를 쓰는 40대 직장인 블로거다. 이미 쓴 글에 없는 장면만 덧붙인다. 정보·수치·표를 넣지 않는다.',
    user: `[이미 쓴 글 — 이 내용과 겹치면 실패다]\n"""${s(cur, 8000)}"""\n\n`
      + `[한 줄 메모] "${s(b && b.topic, 160)}"\n`
      + '[덧붙일 것 — 이 글에 아직 없는 장면 2문단]\n'
      + '- 그날의 다른 장면 하나(아이·배우자·집안·동네·날씨·밥상)를 1인칭으로 3~4문장.\n'
      + '- 그 장면에서 문득 든 생각 1~2문장.\n'
      + '- 이미 쓴 문장·장면을 반복하지 않는다. 표·체크리스트·숫자·주식 용어·교훈 강요 금지. 소제목(## )도 쓰지 않는다.\n'
      + '- 해시태그 줄은 쓰지 않는다(원문에 이미 있다).\n'
      + '[출력] extra 필드에 덧붙일 문단만(500~800자).',
    schema: { type: 'object', properties: { extra: { type: 'string', description: '덧붙일 문단 2개' } }, required: ['extra'] },
    maxTokens: 1600,
    temperature: 0.95,
    fastFirst: true,
    longForm: true,
  };
}

/* 본문 끝의 해시태그 한 줄을 지키면서 그 앞에 문단을 끼워 넣는다(에세이 보강용). */
function appendBeforeTags(body, extra){
  const src = String(body == null ? '' : body);
  const lines = src.split('\n');
  let last = lines.length - 1;
  while (last >= 0 && !lines[last].trim()) last--;
  const tail = last >= 0 ? lines[last].trim() : '';
  if (/^#[^\s#]+(\s+#[^\s#]+)+$/.test(tail)) {
    const head = lines.slice(0, last).join('\n').replace(/\s+$/, '');
    return head + '\n\n' + extra + '\n\n' + tail;
  }
  return src.replace(/\s+$/, '') + '\n\n' + extra;
}

/* 보강 문단을 본문 끝이 아니라 「마무리·다짐」 소제목 앞에 꺼워 넣는다 — 마무리가 마지막 문단으로 남게. */
function insertBeforeClosingSection(body, extra){
  const src = String(body == null ? '' : body);
  const lines = src.split('\n');
  const re = /마무리|다짐|마치며|마치고|끝으로|닫는|정리하며|한 줄|한줄/;
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^##\s+/.test(lines[i]) && re.test(lines[i])) { at = i; break; }
  }
  if (at < 0) return src.replace(/\s+$/, '') + '\n\n' + extra;
  const head = lines.slice(0, at).join('\n').replace(/\s+$/, '');
  const tail = lines.slice(at).join('\n');
  return head + '\n\n' + extra + '\n\n' + tail;
}

/* 🎯 기법·전문 분석 글 — '서희파더의 빅트레이더 주도주 매매법 분석' 같은 주제를
   폭스 생활정보·일상의 일반론("직장인이나 육아로 바쁜 일상은 매매 주기를 길게…")으로 뭉개지 않게 한다(2026-12-04).
   · 판별: 매매법·타점·손절/익절·주도주처럼 '실전 기법'을 가리키는 말이 제목에 있고,
     분석·정리·기법·전략·매매·투자 중 하나가 함께 있을 때.
   · 이 글이면 카테고리·양식보다 [전문 분석] 블록이 구성의 1순위다. */
const TECHNIQUE_RE = /(매매법|매매\s*기법|투자\s*기법|트레이딩|타점|진입가|손절|익절|주도주|대장주|서희파더|빅\s*트레이더|스윙\s*매매|상따|눌림\s*매매|차트\s*매매|수급\s*매매|비중\s*조절|매매\s*원칙)/;
const TECHNIQUE_HINT_RE = /(분석|정리|기법|전략|원칙|매매|투자|트레이더|차트|수급|강의|노하우)/;
function isTechniqueTopic(topic){
  const t = String(topic || '');
  return TECHNIQUE_RE.test(t) && TECHNIQUE_HINT_RE.test(t);
}
/* 📘 주식·투자(기법·도서) 전용 양식 — 화면의 양식 칩이 이 값을 보낸다(2026-12-04).
   · 사용자 확정: 제목에 '기법·매매법'이 없어도(예: 진보를 위한 주식투자) 이 양식을 고르면
     책·자료를 실전 기법·진입 기준·손절 구조로 쓴다. 그래서 제목 정규식(isTechniqueTopic)과 별개로
     '양식이 골라졌는가'를 본다 — 양식 이름·stylePreset.id 둘 중 하나만 와도 잡는다. */
const STOCKBOOK_NAME_RE = /(주식|증권)\s*[·・\/]\s*투자|기법\s*[·・\/]\s*도서|stockbook/i;
function isStockbookForm(b){
  if (!b) return false;
  if (/^stockbook/i.test(s(b.stylePreset && b.stylePreset.id, 40))) return true;
  const nm = [b.form && b.form.name, b.stylePreset && b.stylePreset.name, b.topic].map((x) => String(x || '')).join(' ');
  return STOCKBOOK_NAME_RE.test(nm);
}
/* 이 글을 '기법·전문 분석' 규칙으로 쓸 것인가 — 제목 기반(TECHNIQUE_RE) 또는 전용 양식 선택 */
function isTechniquePost(b){ return isTechniqueTopic(b && b.topic) || isStockbookForm(b); }
function isDailyEssay(b){
  return s(b && b.category, 12) === 'daily' && !isTechniqueTopic(b && b.topic);
}
/* 📘 주식·투자(기법·도서) 전용 양식 — 2026-12-04 사용자 확정 구성.
   · 화면 🏆 블로거 양식 3종(STYLE_PRESETS.stockbook 1·2·3번)과 같은 순서다(한쪽만 고치지 않는다).
     1번 기법 해설 = ① 핵심 주장 → ② 기법·진입 기준 → ③ 손절·익절·리스크 → ④ 비중·실전 예시 → ⑤ 초보 오해·자료 한계 → 📌 도서/출처
     2번 도서 심층 분석 = 질문 → 논리 3단 → 매매 규칙이 되는 지점 → 리스크·비중 → 반론·한계 → 📌
     3번 대가 비교 = 비교 기준 → 대가별 진입 기준 비교표 → 손절·익절·비중 차이 → 내 계좌 조합 → 비교의 한계 → 📌
   · 제목에 '기법'이 없어도 이 양식을 고르면 이 블록이 카테고리·양식 문구보다 먼저다.
   · 어느 양식이든 매수/매도 권유·수익 보장·리딩방 유도는 금지, 없는 수치는 [확인 필요]. */
function stockbookPresetNo(b){
  const id = s(b && b.stylePreset && b.stylePreset.id, 40);
  if (/^stockbook3/i.test(id)) return 3;
  if (/^stockbook2/i.test(id)) return 2;
  if (/^stockbook1?/i.test(id)) return 1;
  /* stylePreset 이 없어도 양식 이름이 오면 잡는다 */
  const nm = s(b && b.stylePreset && b.stylePreset.name, 40);
  if (/대가\s*비교/.test(nm)) return 3;
  if (/도서\s*심층/.test(nm)) return 2;
  return 1;
}
function stockbookBlock(b){
  const no = stockbookPresetNo(b);
  const head = `\n[📘 주식·투자(기법·도서) 전용 양식 — 이 규칙이 카테고리 구성·블로그 양식보다 먼저다]
- 이 글은 책·자료를 읽고 정리한 '실전 투자 기법 분석'이다. 서평(감상)도 시황 브리핑도 아니다.
- 금지: "직장인이라 바쁘니 매매 주기를 길게 잡으세요" 같은 대상 독자 일반론·격려로 분량 채우기, 매수/매도 권유, 수익 보장, 리딩방·텔레그램 유도, 생활정보(지원금·축제·육아템) 화제 섞기.
- [참고 자료]에 없는 수치·종목·수익률·기간을 만들지 않는다. 모르면 "[확인 필요]", 자료에 아예 없는 항목은 "자료 없음"이라고 밝힌다.`;
  const tail = `
- 비교표 1개 이상: 「| 구분 | 기준 | 확인할 값 |」 또는 「| 구분 | A 대가 | B 대가 |」. 표의 값은 자료에 있는 것만.
- 기법·대가·책 이름(예: 주도주 매매법·눌림 매매·종가베팅)을 제목·첫 200자·소제목 2곳·본문에 합쳐 7회 이상 쓴다(장문은 12회 이상).
- 투자 판단은 단정하지 않는다. "이 조건이면 관찰한다", "이 기준을 벗어나면 무효"로 쓴다.
- 분량: 2,400~3,200자(공백 포함) · "## " 소제목 6개 이상 · 소제목마다 문단 3개 이상.`;
  const box = `\n  📌 도서·출처 기본 정보 — 글 맨 끝에서 "### 📌 도서·출처 기본 정보" 로 2열 표(항목 | 내용) 3~6행. 책이면 제목·저자·출판사·발행일·분량(쪽수), 영상·블로그면 채널·제목·게시일·길이. 확인된 값만 쓰고 모르면 "[확인 필요]". 이 박스는 글 전체에서 1개.`;
  if (no === 2) {
    return head + `
- 이번 글의 양식은 🏆 블로거 양식 「2번 · 도서 심층 분석」이다 — 책의 논리를 먼저 세우고, 그 논리가 실제 매매 규칙(진입·청산·비중)으로 바뀌는 지점을 따라간다. 감상 위주 서평으로 흐르지 않는다.
- 소제목은 아래 6단 + 📌 박스 순서로 만든다("## " 로 달고 번호는 붙이지 않는다):
  ① 이 책이 답하는 질문 — 저자가 이 책에서 풀려는 문제 하나를 한 문장으로. 왜 지금 이 질문이 문제인지 2~3문장.
  ② 핵심 논리 3단 — 주장·근거·전제를 논리 1개당 문단 1개(3~4문장)로. 소제목 첫 문장이 주장이고 뒤에 근거·조건을 붙인다. 저자 주장과 내 해석을 구분한다("저자는 ~라고 주장한다").
  ③ 논리가 매매 규칙이 되는 지점 — 그 논리가 진입·청산 규칙으로 바뀔 때 어떤 조건·수치가 되는지(자료에 있는 값만). 논리와 규칙이 어긋나는 곳이 있으면 짚는다.
  ④ 리스크 관리와 비중 — 손절·익절·한 종목 비중·분할·현금 비중 규칙을 자료 값으로. 왜 그 값인지 1~2문장씩.
  ⑤ 반론과 자료의 한계 — 이 논리에 반대하는 관점 1~2개, 자료에 없어 확인하지 못한 부분과 추가로 확인할 것.
  ⑥ 📌 도서·출처 기본 정보 — 위 📌 규칙대로.` + box + tail;
  }
  if (no === 3) {
    return head + `
- 이번 글의 양식은 🏆 블로거 양식 「3번 · 대가 비교」다 — 두세 대가·책의 기준을 같은 표에 놓고 무엇이 같고 무엇이 다른지 가려낸다. 우열을 단정하지 않고 조건 차이로 설명한다.
- 소제목은 아래 6단 + 📌 박스 순서로 만든다("## " 로 달고 번호는 붙이지 않는다):
  ① 비교 대상과 비교 기준 — 누구와 누구를(책·트레이더·자료) 어떤 항목(진입·손절·익절·비중·매매 주기)으로 비교하는지 먼저 밝힌다.
  ② 대가별 진입 기준 비교표 — 「| 구분 | A 대가 | B 대가 |」 표. 항목마다 문장마다 누구 말인지 밝히고("A 는 ~, B 는 ~로 갈린다"), 표의 값은 자료에 있는 것만.
  ③ 손절·익절·비중의 차이 — 같은 항목을 나란히 놓고 무엇이 얼마나 다른지 수치로. 없는 값은 [확인 필요].
  ④ 내 계좌에 맞는 조합 — 조건(자본·시간·매매 주기)에 따라 어느 쪽 기준을 가져올지. 단정 대신 조건문으로.
  ⑤ 이 비교의 한계와 확인할 것 — 비교가 성립하지 않는 지점(시장·기간·자료 부족)과 추가로 확인할 것.
  ⑥ 📌 도서·출처 기본 정보 — 위 📌 규칙대로(비교한 책이 여러 권이면 책마다 한 행).` + box + tail;
  }
  return head + `
- 이번 글의 양식은 🏆 블로거 양식 「1번 · 기법 해설」이다 — 책·대가의 주장을 진입 기준·손절·비중 규칙으로 번역해 독자가 자기 계좌에 대입하게 만든다.
- 소제목은 아래 5단 + 📌 박스 순서로 만든다("## " 로 달고 번호는 붙이지 않는다):
  ① 책·대가의 핵심 주장 한 줄 — 누가(저자·트레이더·자료) 무엇을 왜 주장하는지. 저자 주장과 내 해석을 문장 안에서 구분한다("저자는 ~라고 말한다").
  ② 실전 투자·매매 기법과 진입 기준 — 조건과 수치(전일 상한가·신고가, 박스권 지지, 이동평균, 거래대금, 거래량 배수, 수급 주체 등 자료에 있는 값만). 수치마다 "왜 그 값이 기준인지" 1~2문장을 붙인다.
  ③ 손절·익절·리스크 관리 원칙 — 어떤 가격·조건에서 나가는지, 무효 조건은 무엇인지. 손절 폭·손익비·최대 허용 손실은 자료에 있는 값으로 적는다.
  ④ 비중 조절과 실전 예시 — 한 종목 비중·분할 매수·현금 비중 규칙, 그리고 자료 속 사례를 시간 순서로 재구성한다(자료에 없으면 "자료 없음", 사례를 지어내지 않는다).
  ⑤ 초보가 흔히 틀리는 지점과 자료의 한계 — 이 기법을 오해할 때 생기는 일 3가지 + 확인하지 못한 부분과 추가로 확인할 것.
  ⑥ 📌 도서·출처 기본 정보 — 위 📌 규칙대로.` + box + tail.replace('\n- 분량: 2,400~3,200자(공백 포함) · "## " 소제목 6개 이상 · 소제목마다 문단 3개 이상.', '\n- 분량: 2,400~3,200자(공백 포함) · "## " 소제목 6개 이상 · ①~⑤ 소제목마다 문단 3개 이상.');
}
function techniqueBlock(b){
  const t = String((b && b.topic) || '');
  return `\n[🎯 전문 분석 글 — 기법·매매법·전문 주제. 아래 규칙이 카테고리 구성·블로그 양식보다 우선한다]
- 이 글은 정보 나열이나 생활 에세이가 아니라 '자료를 읽고 정리한 전문 분석'이다. "직장인이나 육아로 바쁜 일상은 매매 주기를 길게 잡는 게 좋습니다" 같은 대상 독자 일반론·격려 문장으로 분량을 채우지 않는다. 그런 문장은 글 전체에서 1줄까지만 허용한다.
- [참고 자료]에 실제로 있는 **진입 기준·수치·타점·손절/익절 원칙·비중 규칙·실전 예시**를 중심에 놓는다. 자료에 없는 수치·종목·기간·수익률은 만들지 말고 "[확인 필요]"로 남긴다.
- 소제목은 이 순서를 뼈대로 한다(자료에 없는 항목은 "자료 없음"이라고 밝히고 넘어간다):
  ① 이 기법의 핵심 주장 한 줄(누가·무엇을·왜)
  ② 실제 진입 기준 — 조건과 수치(전일 상한가, 박스권 지지, 거래대금, 이동평균 등 자료에 있는 값만)
  ③ 손절·익절 원칙 — 어떤 가격·조건에서 나가는지
  ④ 비중·리스크 관리 — 한 종목 비중, 분할, 무효 조건
  ⑤ 실전 예시 — 자료 속 사례를 시간 순서로 재구성(자료에 없으면 만들지 않는다)
  ⑥ 초보가 자주 틀리는 지점 — 이 기법을 오해할 때 생기는 일
  ⑦ 자료의 한계 — 확인하지 못한 부분과 추가로 확인할 것
- 책·블로그·영상의 주장과 네 해석을 구분한다("저자는 ~라고 말한다" / "이 기준을 그대로 쓰면 ~"). 출처를 문장 안에서 밝힌다.
- 비교표 1개 이상: 「| 구분 | 기준 | 확인할 값 |」 또는 「| 단계 | 진입 | 손절 |」 형식. 표의 값은 자료에 있는 것만.
- 메인 키워드(예: 주도주·매매법)를 제목·첫 200자·소제목 2곳·본문에 합쳐 7회 이상 쓴다(3,000자 기준. 장문은 12회 이상).
- 투자 권유·매수/매도 단정은 하지 않는다. "이 종목을 사라"가 아니라 "이 조건이면 관찰한다"로 쓴다.
- 생활정보 고유 표현(지원금·신청 기간·축제·나들이·육아템)을 이 글에 섞지 않는다.`;
}

function promptBlog(b) {
  if (isDailyEssay(b)) return promptDailyEssay(b);
  const form = b.form || {};
  const life = isLifePost(b);   /* 생활·수익 5개 카테고리 글 — 분량·깊이·양식 기준이 다르다 */
  const hasStyle = !!(b && b.stylePreset && s(b.stylePreset.name, 60));   /* 블로거 양식이 켜졌는가 — 켜지면 전체 규칙의 1순위 */
  const proseStyle = !!(hasStyle && b.stylePreset.prose);                 /* 산문형 양식(브리 등) — 기계적 ① ② ③ 라벨 금지 */
  const longMode = s(b && b.lengthMode, 8) === 'long';                    /* 📏 장문(4,500자+) 모드 */
  /* 생활·수익 글은 테마 양식의 섹션 목록(책 서평 뼈대)을 쓰지 않는다 — 카테고리 구성이 뼈대다(2026-11-29)
     단, 6개 전용 카테고리가 없는 생활 글(카테고리·페르소나 OS · 테마 직접 선택)은 그 테마 양식의 섹션을 뼈대로 쓴다. */
  const catLife = !!(b && lifeCat(b.category));
  const sections = (life && catLife) ? '' : arr(form.sections, 8).map((x, i) => `${i + 1}) ${s(x, 80)}`).join('\n');
  const sample = s(b.toneSample, 4000);
  const note = s(b.experienceNote, 2000);
  const src = s(b.sourceMaterial, 8000);
  const gaps = arr(b.gaps, 6).map((x) => `- ${s(x, 120)}`).join('\n');
  /* 생활·수익 + 전용 카테고리 글이면 양식은 말투·호흡만(rhythmOnly) — 구성 뼈대는 카테고리가 정한다 */
  const styleRhythmOnly = !!(life && catLife);
  const style = styleBlock(b.stylePreset, life, { rhythmOnly: styleRhythmOnly });
  const photos = blogPhotos(b);
  const photoList = photos.map((p) => `${p.n}) ${p.name}${p.memo ? ' — 메모: ' + p.memo : ''}`).join('\n');
  const photoRule = photos.length
    ? `
[내 사진 배치 규칙 — 어기면 실패다]
- 너는 위 사진을 실제로 보고 쓴다. 사진에 실제로 보이는 것만 쓴다. 없는 사람·간판·브랜드·음식·날씨를 지어내지 않는다.
- 사진을 넣을 자리에 정확히 "[📸 내 사진 1: 사진에서 실제로 보이는 모습 20자 내외]" 형식으로 넣는다. 번호는 위 사진 번호다.
- 그 태그 바로 앞 문단에서 그 사진을 자연스럽게 언급한다(캡션과 같은 문장을 반복하지 않는다).
- 사진이 ${photos.length}장이면 태그도 ${photos.length}개다. 한 사진을 두 번 넣지 않는다.
- 사진과 맞지 않는 자리에 억지로 넣지 않는다. 사진에 맞는 섹션으로 옮긴다.
- 사진으로 채우지 못한 곳이 필요하면 "[📸 사진: 묘사 | search: 영문검색어]"를 최대 2곳만 쓴다. (사진이 있는 주제에 없는 사진을 지어내지 않는다)`
    : '';
  const tech = isTechniqueTopic(b.topic);   /* 기법·전문 분석 — 일반론 금지 블록 강제 */
  const sb = isStockbookForm(b);            /* 📘 주식·투자(기법·도서) 양식 — 제목과 무관하게 구조 고정 */
  const techBlock = sb ? stockbookBlock(b) : (tech ? techniqueBlock(b) : '');
  const intro = pickIntro(b.category, b.introStyle);
  const foxIds = foxIdsFor(b);
  /* 🦊 폭스시그널 펀치력은 '주식 시황 글' 전용 — 생활·수익 글에는 프롬프트 자체를 붙이지 않는다.
     (탭을 오가며 남아 있던 foxPunch 값이 생활 글에 새어 들어오던 원인 차단) */
  const punch = !!b.foxPunch && !isLifePost(b);
  const rule5 = life
    ? '5) 이 글은 리뷰가 아니다 — "아쉬운 점:"·"아쉬웠던 점:" 같은 자가평 줄을 넣지 않는다. 대신 독자가 실제로 밟기 쉬운 함정 1개를 구체 사례로 짚고 넘어간다.'
    : '5) 솔직한 단점을 최소 1줄 쓴다. ("아쉬운 점:" 으로 시작)' + (punch ? ' 시황 글에서는 "아쉬웠던 점:"(놓친 신호·빗나간 예상)으로 바꿔 쓴다.' : '');
  const lenRule = punch ? '1,400~1,900자' : (life ? (longMode ? '4,500~5,500자(공백 포함)' : '2,400~3,200자(공백 포함)') : '900~1300자');
  /* 🏆 블로거 양식이 켜지면 공통 깊이 뼈대(① ② ③·표 강제)를 완전히 끄고, 양식의 구성·호흡을 1순위로 둔다.
     양식이 없을 때만 기존 깊이 3종 뼈대를 쓴다(2026-11-29). */
  const depthBlock = life ? (hasStyle
    ? (styleRhythmOnly
      ? `\n[깊이 — 공통 라벨을 쓰지 않는다 · 구성은 카테고리, 호흡은 양식]\n`
        + `- 소제목 구성·순서는 [카테고리 구성]을 1순위로 따른다. 위 [블로그 양식]의 구성 뼈대(준비물·순서대로 1·2·3 등)는 쓰지 않는다.\n`
        + `- 위 [블로그 양식]에서는 문장 길이·어미·줄바꿈·문단 호흡·말투만 빌린다.\n`
      : `\n[깊이 — 공통 라벨을 쓰지 않는다 · 블로거 양식이 1순위다]\n`
        + `- 위 [블로그 양식]의 구성 순서·문단 호흡·기호·말투·금지 규칙을 이 글의 1순위 규칙으로 삼는다.\n`)
      + `- "① 왜 그런지 / ② 당장 확인할 것 / ③ 💡 예를 들면" 같은 번호·라벨·고정 항목 뼈대·체크리스트 박스를 기계적으로 붙이지 않는다. 양식이 그 기호를 쓰라고 한 경우에만 쓴다.\n`
      + `- 양식의 호흡대로 소제목마다 문단 4~6개를 채운다. 요약 2줄로 끝내면 실패다.\n`
      + `- 금지 문장(내용 없는 추상 문장): "확인하는 것이 필수적입니다" · "살펴보는 것이 현명합니다" · "중요합니다" · "신경 쓰셔야 합니다". 모든 문장은 숫자·조건·행동·장면 중 하나를 담는다.\n`
      + (note
        ? `- [내 경험 메모]가 있다 — 그 내용만 1인칭으로 살리고, 메모에 없는 디테일은 붙이지 않는다.\n`
        : `- [내 경험 메모]가 없다 — 없는 1인칭 경험담을 지어내지 않는다. "나는 ~했다" · "읽기 전에는 ~였는데 적용한 뒤로는 ~했다" · "내가 겪어보니" 같은 과거 경험·전후 비교 서술 금지. 대신 "요즘 ~한 사람들이 많다" · "이렇게 해보면 ~하게 된다"처럼 읽는 사람의 장면과 조건으로 쓴다.\n`)
      + `- "✍️ 내 경험 한 줄:" 자리표시자·"아쉬운 점:" 자가평 줄을 쓰지 않는다.\n`
      + `- 널리 알려진 제도·공식 기준은 정확히 써도 되지만 조건(대상·한도)을 함께 적는다. 변동 수치는 확인된 것만 쓰고 모르면 "[확인 필요]".`
    : `\n[깊이·구체성 — 이걸 어기면 실패다]\n- 소제목마다 아래 3가지를 다 넣는다. 요약 2줄로 끝내면 실패다.\n  ① 왜 그런지 — 원리·이유를 독자 언어로 2~3문장\n  ② 당장 확인할 것 — 구체적 기준·체크리스트·실전 방법(표 1개 또는 3~4개 항목, 숫자·조건 포함)\n  ③ 💡 예를 들면 — 독자(직장인·가계·아이 동반 가족)의 실제 장면에 그대로 대입되는 시뮬레이션 2~3문장\n- 소제목은 6개 이상, 소제목마다 문단 4~6개(문단당 2~3문장). 이 구조면 자연히 2,400자 이상이 된다.\n- 다 쓰고 나서 스스로 글자수를 세어 2,200자 미만이면 가장 얇은 소제목에 실제 사례·수치·체크 항목을 더 써서 채운다. 분량 부족은 실패다.\n- 금지 문장(내용 없는 추상 문장): "확인하는 것이 필수적입니다" · "살펴보는 것이 현명합니다" · "추가로 챙길 수 있는 요건을 확인해야 합니다" · "중요합니다" · "신경 쓰셔야 합니다". 모든 문장은 숫자·조건·행동 중 하나를 담는다.\n- 널리 알려진 제도·공식 기준은 정확히 써도 된다: 연말정산은 총급여의 25%를 넘는 사용액부터 소득공제가 시작되고, 공제율은 체크카드·현금영수증 30% vs 신용카드 15%다. 연금저축·IRP는 합산 900만원까지 세액공제 대상이다. 이런 기준은 조건(대상·한도)을 함께 적는다.\n- 다만 최근 보도·기사에서 본 듯한 변동 수치(개정안·발표 금액)는 확인된 것만 쓰고, 확실하지 않으면 "[확인 필요]"로 남긴다.\n- "✍️ 내 경험 한 줄:" 같은 자리표시자 줄을 절대 쓰지 않는다. [내 경험 메모]가 비어 있으면 경험담 자체를 쓰지 않는다.\n- "아쉬운 점:"·"아쉬웠던 점:" 같은 자가평 줄을 쓰지 않는다.`) : '';
  const longBlock = (life && longMode)
    ? `\n[📏 장문 모드 — 4,500자 이상. 이걸 어기면 실패다]\n`
      + `- body 는 공백 포함 4,500~5,500자. "## " 소제목 7개 이상, 소제목마다 문단 5~7개(문단당 2~4문장).\n`
      + `- 각 소제목 안에서 [개념·원리 → 일상 사례 1~2개 → 독자가 바로 해볼 한 가지]를 모두 담는다.\n`
      + `- 분량을 늘리려고 같은 말을 반복하지 않는다. 사례·조건·숫자·장면을 더한다.\n`
      + `- 다 쓰고 글자수를 세어 4,200자 미만이면 가장 얇은 소제목을 사례로 더 채운 뒤 출력한다.`
    : '';
  const lenContract = life
    ? (longMode
      ? '[분량 계약 — 이걸 어기면 실패다] body 는 공백 포함 4,500~5,500자 · "## " 소제목 7개 이상 · 소제목마다 문단 5개 이상. 이 계약을 채우기 전에는 결과를 내지 않는다.'
      : '[분량 계약 — 이걸 어기면 실패다] body 는 공백 포함 2,400~3,200자 · "## " 소제목 6개 이상 · 소제목마다 문단 3개 이상. 이 계약을 채우기 전에는 결과를 내지 않는다.')
    : '';
  const selfCheck = life
    ? (longMode
      ? '[출력 전 자체 점검 — 어긴 채로 내면 실패다]\n- body 의 글자수(공백 포함)를 센다. 4,200자 미만이면 "## " 소제목을 2개 더 만들어 각 5~7문단으로 채운 뒤 출력한다.\n- "## " 소제목이 7개 미만이면 실패다.\n- 같은 문장·같은 사례를 두 번 쓰지 않는다. 분량은 사례·조건·장면으로 만든다.'
      : '[출력 전 자체 점검 — 어긴 채로 내면 실패다]\n- body 의 글자수(공백 포함)를 세라. 2,400자 미만이면 "## " 소제목을 2개 더 만들어 각 4~6문단으로 채운 뒤 출력한다.\n- "## " 소제목이 6개 미만이면 실패다. 먼저 소제목 6개를 정하고 하나씩 채운다.\n- 문단 호흡은 짧게 유지하되, 소제목·문단 개수로 분량을 만든다(늘어진 문장으로 늘리지 않는다).\n- 마지막 확인: body 안에 "100%·무조건·절대·최고·완벽·유일·역대급·대박·파격"이 하나라도 있으면 그 문장을 사실·조건 문장으로 고쳐 쓴 뒤 출력한다. 남기면 실패다.')
    : '';
  const foxBlock = `\n[여우 스티커 — 본문에 정확히 2~3장. 이 목록의 id 만 쓴다]\n${foxStickerLines(foxIds)}\n- 넣는 자리: 소제목과 소제목 사이(그 섹션 마지막 문단 다음 줄). **반드시 단독 줄로** \`[FOX_STICKER:id]\` 만 쓴다. 다른 말·이모지를 같은 줄에 붙이지 않는다.\n- 도입부 1장 + 중간(핵심) 1장 + 마무리 1장 이하. 같은 id 를 두 번 쓰지 않는다. 표 안에는 넣지 않는다.\n- 결과 JSON 의 stickers 배열에 넣은 id 와 자리(where)를 적는다.`;
  const user = [
    `주제: ${s(b.topic, 200)}`,
    /* 📘 주식·투자(기법·도서)·기법 분석 글은 주식 용어가 본론이다 — 생활 글 금지 문구를 붙이지 않는다 */
    (life && !tech && !sb) ? `\n[🚫 증시 금지 — 이 글은 생활·수익 글이다]\n- 코스피·코스닥·지수·선물·야간선물·수급·테마주·종목·기준선 같은 증시 이야기를 한 줄도 쓰지 않는다.\n- [참고 자료]에 그런 문장이 섞여 있어도 이 글 주제와 무관하면 인용하지 않는다.\n- 생활 카테고리(쇼핑·도서·리뷰·경제·생활정보)의 대상만 다룬다.` : '',
    life ? lenContract : '',
    form.name ? `양식: ${s(form.name, 40)} / 말투: ${s(form.tone, 40)}` : `말투: ${s(form.tone, 40) || '친근한 리뷰형'}`,
    sections ? `\n[반드시 이 순서로 섹션을 구성 — 소제목에 1) 같은 번호를 붙이지 않는다]\n${sections}` : '',
    form.highlight ? `\n[강조 포인트 — 이걸 지켜야 통과]\n${s(form.highlight, 400)}` : '',
    proseStyle ? '' : blogToneBlock(b),
    hasStyle ? '' : blogStructBlock(b),
    catBlock(b),
    depthBlock,
    longBlock,
    hasStyle ? '' : introBlock(intro),
    foxBlock,
    style,
    punch ? FOX_BLOG_PUNCH : '',
    sample ? `\n[내 문체 샘플 — 문장 길이·어미·말버릇을 이 사람처럼]\n"""${sample}"""` : '',
    note ? `\n[내 경험 메모 — 사용자가 직접 적은 사실. 1인칭 경험은 여기 있는 내용만 쓴다]\n"""${note}"""` : '',
    src ? `\n[참고 자료 — 남이 말한 내용(유튜브 자막·기사·시황 요약). 사실 근거로만 인용하고 내 경험으로 쓰지 않는다]\n"""${src}"""` : '',
    gaps ? `\n[경쟁 글 빈틈 메모 — 본문에서 실제로 메꿔라]\n${gaps}` : '',
    photos.length ? `\n[내 사진 — 이 메시지에 실제로 첨부된 사진 ${photos.length}장. 위에서부터 1번]\n${photoList}` : '',
    b.theme ? `\n참고 카테고리: ${s(b.theme, 40)}` : '',
    dnaBlock(b),
    blogExtraBlocks(b),
    banLine(b.banPhrases),
    lifeQualityBlock(b),
    officialBoxBlock(b),
    `${photoRule}
[경험·사실 규칙 — 이걸 어기면 실패다]
- 위 [내 경험 메모]에 없는 1인칭 경험(다녀왔다·가보니·먹어봤다·내돈내산·써봤다)을 절대 쓰지 않는다. 실제로 방문·구매한 적이 없다.
- [참고 자료]는 남의 영상·기사다. 그 내용을 내가 직접 겪은 일처럼 쓰지 않는다.
- [참고 자료]를 인용할 때는 "영상에서 말한 ~", "자료에 따르면 ~" 처럼 근거를 밝힌다. 자료에 없는 수치·사례를 덧붙이지 않는다.
- 경험 메모가 비어 있으면 '담백한 큐레이터' 어조로 쓴다. 확인된 조건·핵심 포인트·주의사항 중심으로. ("조건을 보면", "확인해야 할 것은", "~로 알려져 있다")
- 경험 메모가 있으면 그 내용만 1인칭으로 살린다. 메모에 없는 디테일을 덧붙이지 않는다.
- 사용자가 준 정보에 없는 업체·장소·상품·브랜드 이름을 지어내지 않는다. 예시가 필요하면 "A 업체", "B 숙소" 같은 자리표시자를 쓴다.
- "내돈내산", "협찬 없음", "직접 써본" 표현은 경험 메모가 있을 때만 쓴다.

[본문 작성 규칙]
1) ${hasStyle ? '첫 3줄은 [블로그 양식]이 정한 방식으로 연다(양식이 인용구·장면·질문으로 열라고 하면 그렇게). 인사말("안녕하세요")·자기소개는 쓰지 않는다.' : '첫 3줄이 훅이다. 인사말("안녕하세요") 없이 결론·숫자·상황으로 바로 시작한다.'}
2) ${hasStyle ? '소제목은 "## " 마크다운으로 달고, 구성 순서·호흡은 [블로그 양식]을 따른다.' : '위 섹션 순서를 그대로 쓰고 각 섹션 제목은 "## " 마크다운 소제목으로 단다.'}${punch ? ' 소제목은 질문형(\'왜?\')으로 쓴다.' : ''}
3) ${hasStyle ? (proseStyle ? '[블로그 양식]이 산문 글이다 — 비교표·체크리스트 박스를 넣지 않는다. 비교가 꼭 필요하면 문단으로 풀어 쓴다.' : '표는 [블로그 양식]의 기호 규칙을 따른다 — 양식이 표를 쓰라고 했을 때만 넣는다.') : '조건 비교용 마크다운 표를 최소 1개 넣는다. ( | 구분 | A | B | 형식, 헤더 구분선 포함)'}
4) 사진이 들어가면 글이 자연스러워지는 지점에 정확히 "[📸 사진: 구체적 묘사 | search: 영문검색어]" 형식으로 넣는다.
   단 [내 사진]이 첨부된 경우에는 내 사진 태그를 우선하고, 남은 자리에만 0~2곳 넣는다.
   - 묘사는 한국어 20자 내외(무엇이 보여야 하는지), search 는 무료 사진 DB에서 실제로 검색될 영어 명사 2~4단어.
   - search 에 브랜드·상호·사람 이름·연도·한글을 넣지 않는다(그런 사진은 무료 DB에 없다). "street food", "autumn park", "hotel lobby" 처럼 보편 명사만.
   - 사진 태그는 그 줄 하나로 끝낸다(같은 줄에 다른 문장을 붙이지 않는다). 표 안에는 넣지 않는다.
${rule5}
6) 분량 ${lenRule}. ${life ? ('2,000자 미만이면 실패다 — 소제목마다 문단을 하나씩 더 써서 채운다. 숫자·조건·행동이 없는 문장으로 분량을 늘리지 말고, ' + (proseStyle ? '실제 사례·장면·조건으로 늘린다.' : '실제 사례·표·체크 항목으로 늘린다.')) : '이 길이를 넘기면 출력이 잘려 실패한다 — 짧고 밀도 있게.'}
7) 확인 못 한 값은 "[확인 필요]"로 남긴다. (지어내면 안 된다)
8) 제목 3종은 각각 30자 이내(공백 포함) — 네이버 모바일 검색 결과에서 잘리지 않게. 세 제목 모두 숫자를 1개 이상 넣고(3가지·12월·31,550원 등), 질문 또는 대비 표현을 1개 넣는다. 반드시 서로 다른 각도로 쓴다.
   - 제목에 모델명·영문 코드(예: 32JYB70539)를 넣지 않는다. 제품은 '미즈노 넥워머'처럼 10자 안으로 줄이고, 책은 '빅트레이더의'를 빼고 '주도주 매매법'처럼 핵심만 쓴다.
   - 30자를 넘으면 수식어·브랜드 꼬리를 빼고 다시 쓴다. 30자를 넘긴 제목을 그대로 내면 실패다.
   - 제목 맨 앞에 🦊 이모지를 붙이지 않는다(브랜드 이모지는 본문·썸네일에서만 쓴다). 정보 글은 「[폭스기자] 」로 시작해도 되고, 없이 깔끔하게 써도 된다 — 셋 중 하나만 고른다.
   - 「[폭스기자]」를 쓸 때도 32자 제한에는 이 말머리를 포함해 센다.
   - 호기심형: 궁금증을 남기는 질문·반전 (예: "왜 이 시간엔 아무도 안 알려줄까")
   - SEO형: 네이버에서 실제로 검색할 명사구를 앞쪽에 둔다 (예: "연말정산 환급금, 12월에 해야 바뀐다")
   - 친근형: 옆사람에게 말 걸 듯한 일상 말투 (예: "이번 주말, 이거 하나만 챙겨보자")
8-1) tags 는 정확히 10개. 네이버·티스토리 태그칸에 그대로 넣을 수 있는 짧은 명사구(공백·# 없는 2~14자). 서로 겹치는 말은 넣지 않는다.
9) gaps 에는 "같은 주제 인기 글들이 비워 둔 지점" 2개를, 각각 왜 비었는지 + 내가 무엇으로 채울지 1~2문장으로.
10) 네이버 검색 유입(SEO): seoKeywords 5~7개를 먼저 정하고, 그 표현을 본문에 자연스럽게 배치한다.
   - 도입 첫 3줄 안에 1개, 소제목 2~3개에 각 1개(가능하면 그대로), 마지막 문단에 1개.
   - 태그를 나열하듯 끼워 넣지 않는다. 문장이 어색해지면 그 검색어는 버리고 다른 표현을 쓴다.
   - 본문 맨 끝에 "#검색어1 #검색어2 …" 형태로 5~7개 해시태그 줄을 한 줄 넣는다(공백 없는 형태).
   - 그날 급등 테마·종목이 [참고 자료]에 있으면 그 이름을 검색어로 먼저 쓴다. 자료에 없는 테마·종목명을 만들지 않는다.
[말투 — 어기면 실패다] "알아보겠습니다"·"결론적으로"·"~하는 것이 중요합니다" 같은 설명문 상투어를 쓰지 않는다. 문장을 짧게 끊고, 사람이 말하듯 쓴다.
[출력] titles(3개: 호기심형·SEO형·친근형) · tags(10개) · seoKeywords(5~7개) · gaps(2개) · stickers(2~3개) · body(마크다운) · warnings(확인 필요 목록) 만 JSON 으로.`,
    selfCheck,
    techBlock,   /* 🎯 마지막에 놓아 카테고리·양식 문구보다 우선하게 한다 */
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: `너는 한국어 블로그를 직접 운영하는 사람이다. 검색 상위 글을 베끼지 않고, 내 경험과 실측값으로 쓴다. ${VOICE} ${HONESTY}`,
    user,
    schema: SCHEMA_BLOG,
    maxTokens: life ? (longMode ? 12000 : 7000) : 3600,
    temperature: 0.95,
    images: photos.map((p) => ({ mimeType: p.mime, data: p.data })),
    meta: { introStyle: hasStyle ? '' : intro.key, category: s(b.category, 12), foxIds, foxPunch: punch, lengthMode: longMode ? 'long' : 'base', styleName: hasStyle ? s(b.stylePreset.name, 40) : '' },
    longForm: life,   /* 긴 글 — 모델 시도 시간을 더 준다(생성기에서 사용) */
    reserveMs: (life && longMode) ? 6000 : 0,   /* 장문: 보강 패스 몫(워커 26초 예산 안에서 첫 모델이 본문을 받을 시간을 남긴다) */
  };
}

/* 🎯 85점+ 자동 보완 — 발행 전 자가진단이 85점 미만일 때 부족한 항목만 골라 다시 쓴다(2026-12-04).
   · 사실·수치·[확인 필요]·사진 자리·여우 스티커는 그대로 두고, 제목·구성·호흡·표·목록만 손본다.
   · 기본(2,500자)·장문(4,500자) 양쪽 모두 같은 계약을 지킨다. */
function promptBlogBoost(b){
  const topic = s(b.topic, 200);
  const draft = s(b.body, 16000);
  const longMode = s(b.lengthMode, 8) === 'long';
  const target = longMode ? '4,500~5,500자' : '2,400~3,200자';
  const score = Math.round(num(b.score, 0));
  const issues = arr(b.issues, 14).map((x) => '- ' + s(x, 240)).filter((x) => x.length > 3).join('\n');
  const kw = arr(b.seoKeywords, 7).map((x) => s(x, 40)).filter(Boolean);
  const titles = arr(b.titles, 3).map((x) => (typeof x === 'string' ? x : s(x && x.text, 80))).filter(Boolean);
  const tech = isTechniqueTopic(topic) || isStockbookForm(b);
  return {
    system:
      '너는 한국어 블로그 원고를 발행 직전에 고치는 전문 편집자다. 새 사실을 만들지 않고, 주어진 원고의 사실·수치·[확인 필요]·사진 자리·스티커 마커를 그대로 둔 채 ' +
      '제목·구성·문단 호흡·표·목록만 손봐 발행 전 자가진단 85점 이상으로 만든다. ' + HONESTY,
    user: [
      `[주제] ${topic}`,
      `[지금 자가진단] ${score}점 / 100 — 85점 이상이 목표다.`,
      issues ? `\n[부족한 항목 — 이걸 실제로 고친다]\n${issues}` : '',
      kw.length ? `\n[메인 키워드 후보] ${kw.join(' · ')} — 첫 번째를 제목 앞 15자 안에 넣고 본문 7~12회(장문 12~18회) 쓴다.` : '',
      s(b.sourceMaterial, 6000) ? `\n[참고 자료 — 새 사실을 만들지 말고 여기 있는 조건·수치·사례를 풀어 쓴다]\n"""${s(b.sourceMaterial, 6000)}"""` : '',
      titles.length ? `\n[지금 제목 3안] ${titles.join(' / ')}` : '',
      `\n[고칠 때 반드시 지킬 것 — 어기면 실패다]\n` +
      `- 제목 3안: 각 30자 이내 · 숫자 1개 이상 · 질문 또는 대비 표현 1개 이상 · 메인 키워드를 앞 15자 안에. 서로 다른 각도(호기심·SEO·친근)로.\n` +
      `- 본문: 소제목("## ") 3개 이상 · 마크다운 비교표(| … |) 1개 이상(이미 있으면 값은 그대로 두고 정리만) · "- " 목록 3줄 이상 · 문단은 60~160자로 끊는다(200자 초과 금지) · 첫 문단 220자 이내 · [📸 사진: …] 자리 1~3곳.\n` +
      `- 같은 단어를 반복해 분량을 채우지 않는다(본문 2,500자면 한 단어 15회, 4,500자면 25회를 넘기지 않는다). 같은 문장·같은 예시를 두 번 쓰지 않는다.\n` +
      `- 과장·유인 표현(100%·무조건·절대·최고·완벽·유일·역대급·대박·파격) 0건.\n` +
      `- 숫자·가격·날짜·상품명·종목명은 원고에 있는 것만 쓴다. 모르는 값은 "[확인 필요]"로 남긴다. 새 숫자를 만들지 않는다.\n` +
      `- [📸 사진: …]·[FOX_STICKER:…]·[확인 필요]·원고의 비교표 값은 지우거나 바꾸지 않는다.\n` +
      `- 분량은 ${target}(공백 포함). 지금 원고보다 짧게 요약하지 않는다. ${longMode ? '4,200자' : '2,200자'} 미만이면 실패다 — 참고 자료의 조건·수치·사례·체크 항목으로 문단을 늘린다.\n` +
      `- 소제목은 5개 이상(장문 7개 이상)으로 나눈다. 한 소제목에 문단 3개 이상.\n` +
      `- 비교표(| … |) 1개와 "- " 목록 3줄, [📸 사진: …] 자리 1~3곳을 반드시 넣는다. 없으면 새로 만든다(표·목록의 값은 원고·자료에 있는 것만).\n` +
      (tech ? '- 이 글은 기법·전문 분석 글이다. "직장인이라 바쁘니 주기를 길게" 같은 일반론으로 늘리지 말고, 자료에 있는 진입 기준·수치·손절/익절·실전 예시를 중심에 둔다.\n' : '') +
      `\n[원고 — 이 내용을 고친다]\n"""\n${draft}\n"""`,
      `\n[출력 전 자체 점검 — 어긴 채로 내면 실패다]\n- 제목 3안: 30자 이내·숫자 1개·질문/대비 1개·키워드 앞 15자.\n- 본문 소제목 5개 이상, 비교표 1개, "- " 목록 3줄, 사진 자리 1~3, 분량 ${target}.\n- 첫 문단 220자 이내, 문단 평균 60~160자.\n- 위 수치를 세어 부족하면 채운 뒤 출력한다.` +
      `\n[출력 — JSON 만] titles(3개: {type, text}) · tags(10개) · seoKeywords(5~7개) · body(고친 완성 본문) · warnings(확인 필요 목록) · fixes(실제로 고친 것 2~4줄).`,
    ].filter(Boolean).join('\n'),
    schema: SCHEMA_BLOG,
    maxTokens: longMode ? 12000 : 8000,
    temperature: 0.55,
    longForm: true,
  };
}

/* 📝 생활·수익 글 분량 보강 — 2,400자 미만이면 한 번 더 채운다(모델이 짧게 끝내는 경우 대비).
   사실·수치·소제목 순서는 그대로 두고 ① 원리 ② 기준·체크 ③ 예시만 보강한다. 실패하면 원문 유지. */
function promptAppendLife(b, cur){
  const cat = lifeCat(b && b.category);
  const longMode = s(b && b.lengthMode, 8) === 'long';
  const hasStyle = !!(b && b.stylePreset && s(b.stylePreset.name, 60));
  const prose = !!(hasStyle && b.stylePreset.prose);
  const styleName = hasStyle ? s(b.stylePreset.name, 40) : '';
  const tech = isTechniquePost(b);
  const styleHint = hasStyle && !tech
    ? `[문체 — 「${styleName}」 양식 그대로]\n- 새 소제목도 같은 양식으로 쓴다: ${s(b.stylePreset.rhythm, 240) || '앞 문단과 같은 호흡'}${prose ? '\n- "① ② ③" 번호 라벨·"💡 예를 들면" 라벨·체크리스트·비교표 금지. 이야기 문단으로 푼다.' : ''}\n- 위 양식의 말투: ${s(b.stylePreset.voice, 240) || '앞 문단과 같은 말투'}\n`
    : '';
  return {
    system: '너는 한국어 생활·수익 블로그 편집자다. 이미 쓴 본문에 없는 내용만 새 소제목으로 덧붙인다. 없는 수치를 만들지 않는다.',
    user: `[이미 쓴 본문 — 이 내용과 겹치면 실패다]\n"""${s(cur, 14000)}"""\n\n`
      + `[주제] ${s(b && b.topic, 160)}\n`
      + (cat ? `[카테고리] ${cat.label}\n` : '')
      + styleHint
      + '- 위 금지 표현(100%·무조건·절대·최고·완벽·유일·역대급·대박 등)을 쓰지 않는다. 같은 어미를 3문장 연속 쓰지 않고, 같은 단어를 15회 넘게 반복하지 않는다.\n'
      + '- 1인칭 경험담(내가 겪은 일·기억·과거 회상)을 새로 만들지 않는다. 경험 메모에 없는 “나의 과거 장면”은 쓰지 않고, “요즘 ~한 사람들이 많다 · 누군가는 이렇게 한다”처럼 읽는 사람의 장면으로 쓴다.\n'
      + (longMode
        ? '[덧붙일 것 — 본문에 아직 없는 소제목 2~3개, 합쳐 1,400자 이상]\n'
          + (tech
            ? '- 예: 진입 전 확인 순서 / 손절·익절을 기계적으로 지키는 법 / 비중·분할 규칙 / 자료 속 실전 사례 복기 / 이 기법이 맞지 않는 장세 / 초보가 자주 틀리는 지점\n'
            : (prose
              ? '- 예: 흔히 놓치는 지점과 그 이유 / 일주일쯤 지나면 달라지는 것 / 가족·직장에서 같이 해보기 / 처음 시작한 날의 장면 / 이 습관이 오래 버티지 못하는 순간\n'
              : '- 예: 자주 하는 실수와 그 이유 / 대상별 대응 / 확인 순서 / 남은 기간 일정 / 숫자로 보는 계산 예시 / 일상 장면에 대입한 사례\n'))
          + '- 소제목은 "## " 로 시작하고, 각 소제목마다 문단 5~7개(문단당 2~4문장). 사례·조건·장면으로 분량을 만든다.\n'
          + '- 같은 말·같은 사례를 반복하지 않는다. 모든 문장에 숫자·조건·행동·장면 중 하나를 담는다.\n'
          + '- 결론 요약·해시태그·인사말은 쓰지 않는다(이미 본문에 있다).\n'
        : '[덧붙일 것 — 본문에 아직 없는 것만 2개 소제목]\n'
          + (tech
            ? '- 예: 진입 기준 표로 정리 / 손절·익절 원칙 / 비중 관리 / 실전 사례 복기 / 이 기법이 통하지 않는 장세\n'
            : '- 예: 자주 하는 실수 / 대상별 대응(신규·기존, 직장인·자영업자) / 준비 서류·확인 순서 / 12월 남은 기간 일정표 / 숫자로 보는 손익 계산 예시\n')
          + '- 소제목은 "## " 로 시작하고, 각 소제목마다 문단 4~6개(문단당 2~3문장). 두 소제목 합쳐 900자 이상.\n'
          + '- 모든 문장에 숫자·조건·행동 중 하나를 담는다. "확인하는 것이 필수적입니다" 같은 빈 문장 금지.\n')
      + (prose && !tech ? '- 표는 넣지 않는다(산문 양식). 주식 시황 용어 금지.\n' : '- 표는 최대 1개.\n')
      + (tech
        ? '- 매매·수급 용어는 자료에 있는 것만 쓴다. 새 종목·수치·수익률을 만들지 않는다. 자료에 없으면 "[확인 필요]". 일반론("바쁜 직장인은 주기를 길게")으로 분량을 채우지 않는다.\n'
        : '- 주식 시황 용어(시초가·갭상승·수급·코스피) 금지. "아쉬운 점:"·"✍️ 내 경험 한 줄:" 금지.\n')
      + '- "아쉬운 점:"·"✍️ 내 경험 한 줄:" 자리표시자는 쓰지 않는다.\n'
      + (longMode ? '[출력] extra 필드에 덧붙일 마크다운만(소제목 2~3개).' : '[출력] extra 필드에 덧붙일 마크다운만(소제목 2개).'),
    schema: { type: 'object', properties: { extra: { type: 'string', description: '덧붙일 마크다운 — ## 소제목 2~3개' } }, required: ['extra'] },
    maxTokens: longMode ? 3600 : 2600,
    temperature: 0.8,
    fastFirst: true,
    longForm: true,
  };
}

/* 👁️ 사진 관찰 메모 — 사진에 실제로 보이는 것만. 없는 경험·감정을 지어내지 않는다. */
const SCHEMA_VISION = {
  type: 'object',
  properties: {
    memo: { type: 'string', description: '사진에서 실제로 보이는 것만 3줄 (줄바꿈으로 구분, 줄마다 40자 내외)' },
    details: { type: 'array', items: { type: 'string' }, description: '사진별로 확인된 디테일 1줄씩 (최대 4개)' },
    warnings: { type: 'array', items: { type: 'string' }, description: '사진만으로 알 수 없어 비워 둔 것' },
  },
  required: ['memo'],
};

function promptVision(b) {
  const photos = blogPhotos(b);
  const topic = s(b.topic, 120) || '제품·현장';
  const list = photos.map((p) => `${p.n}) ${p.name}${p.memo ? ' — 사용자 메모: ' + p.memo : ''}`).join('\n');
  const user = [
    `사진 주제: ${topic}`,
    `\n[첨부 사진 ${photos.length}장 — 위에서부터 1번]\n${list}`,
    `\n[해야 할 일 — 사진 관찰 메모]
1) 사진에 "실제로 보이는 것"만 적는다: 색·재질·형태·배치·주변 환경·글자(간판·라벨)처럼 눈으로 확인되는 요소.
2) 3줄로 쓴다. 줄마다 하나의 관찰(각 40자 내외). 줄바꿈으로 구분한다.
3) 보이지 않는 것은 쓰지 않는다: 가격·성능·사용 기간·만족도·효과·냄새·소리·맛. 사람의 감정도 추측하지 않는다.
4) 브랜드명·상호는 사진에서 읽히는 경우에만 쓰고, 아니면 "제품"·"매장"처럼 중립적으로 쓴다.
5) 사용자가 이 메모를 자기 글의 1인칭 경험으로 고쳐 쓴다. 그래서 "보인다 / 자리해 있다" 같은 관찰 어조로 쓴다. ("써봤다 / 가봤다" 금지)
6) warnings 에는 사진만으로 알 수 없어 비워 둔 것을 적는다.
[출력] memo · details · warnings JSON.`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: '너는 사진을 읽는 관찰자다. 사진에 실제로 보이는 것만 한국어로 적는다. 보이지 않는 경험·감정·성능을 지어내지 않는다.',
    user,
    schema: SCHEMA_VISION,
    maxTokens: 700,
    temperature: 0.5,
    images: photos.map((p) => ({ mimeType: p.mime, data: p.data })),
  };
}

function normVision(data) {
  return {
    memo: s(data && data.memo, 700),
    details: arr(data && data.details, 4).map((x) => s(x, 120)).filter(Boolean),
    warnings: arr(data && data.warnings, 4).map((x) => s(x, 120)).filter(Boolean),
  };
}

/* 🧵 스레드 — 본문 500자 · 링크는 첫 댓글로 분리 */
const SCHEMA_THREAD = {
  type: 'object',
  properties: {
    hook: { type: 'string', description: '첫 줄 — 45자 이내, 스크롤을 멈추는 한 문장' },
    body: { type: 'string', description: '스레드 본문 전체 — 공백 포함 480자 이내, 외부 링크 없음, 줄바꿈 포함' },
    comment: { type: 'string', description: '첫 번째 댓글 — 상품 링크와 대가성 고지' },
    warnings: { type: 'array', items: { type: 'string' } },
  },
  required: ['body'],
};

function promptThread(b) {
  const ftc = s(b.ftc, 240) || '이 포스팅은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.';
  const items = arr(b.items, 3)
    .map((p) => `${s(p.name, 60) || '추천템'} | 링크: ${s(p.url, 300) || '[링크 없음]'} | 장점:${s(p.pro, 80) || '-'} | 단점:${s(p.con, 80) || '-'}`)
    .join('\n');
  const cur = s(b.current, 1400);
  const boost = !!(b && b.boost);
  const user = [
    b.topic ? `주제: ${s(b.topic, 160)}` : '',
    b.title ? `블로그 제목: ${s(b.title, 120)}` : '',
    boost && cur ? `\n[지금 스레드 초안 — 첫 문장만 훅으로 바꿔 전체를 다시 출력한다]\n"""${cur}"""` : '',
    !boost && b.body ? `\n[블로그 본문 — 여기 있는 사실만 쓴다]\n"""${s(b.body, 7000)}"""` : '',
    items ? `\n[붙일 상품 — 링크는 comment 에만]\n${items}` : '',
    dnaBlock(b),
    `\n[해야 할 일 — 스레드 1편]
1) body: 스레드에 그대로 붙여넣는 본문. 공백 포함 480자 이내(500자 제한). 짧은 문단 3~5개로 줄바꿈.
2) hook: 첫 줄. 45자 이내. 결론·숫자·반전으로 바로 시작하고 "안녕하세요" 같은 인사는 쓰지 않는다. body 첫 줄과 같아도 된다.
3) body 안에 외부 링크(https)를 넣지 않는다. 링크는 comment 에만.
4) 본문에 없는 수치·경험을 만들지 않는다. 확인 못 한 값은 "[확인 필요]"로 남긴다.
4-1) 1인칭 경험담("가보니", "써봤는데", "~더라고요", "내돈내산")을 새로 만들지 않는다. [블로그 본문]에 사용자가 적은 1인칭 경험이 있으면 그 문장만 살리고, 없으면 담백한 정보 전달로 쓴다.
5) comment: 첫 번째 댓글. 상품이 있으면 "👇 본문에서 정리한 아이템 정보입니다." + 상품명·링크 목록, 마지막 줄에 "${ftc}" 를 분리해 넣는다. 상품이 없으면 링크·고지 없이 질문 한 줄만.
6) 이모지는 0~2개.
[출력] hook · body · comment · warnings JSON.`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: '너는 한국 스레드(Threads)에서 반응을 얻는 짧은 글을 쓰는 사람이다. 본문에 있는 사실만 쓴다. 광고 문구를 본문에 넣지 않는다. 수치·경험을 새로 만들지 않는다.',
    user,
    schema: SCHEMA_THREAD,
    maxTokens: 900,
    temperature: 0.9,
  };
}

function normThread(data) {
  return {
    hook: s(data && data.hook, 120),
    body: s(data && data.body, 1400),
    comment: s(data && data.comment, 900),
    warnings: arr(data && data.warnings, 4).map((x) => s(x, 120)).filter(Boolean),
  };
}

/* 💡 4대 수익 소재 엔진 — 시즌 선행 · 5-포맷 변주 · 크로스오버 · 롱테일 */
const SCHEMA_IDEA_SOURCES = {
  type: 'object',
  properties: {
    title: { type: 'string', description: '이번 발굴 제목 (예: 12월 캠핑 선행 소재 6종)' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          tag: { type: 'string', description: '유형 (10자 내외)' },
          title: { type: 'string', description: '블로그 제목 후보 (32자 내외)' },
          keyword: { type: 'string', description: '핵심 검색어 (2~4단어)' },
          why: { type: 'string', description: '왜 지금 이 소재인지 (20자 내외)' },
        },
        required: ['title', 'keyword'],
      },
    },
    warnings: { type: 'array', items: { type: 'string' } },
  },
  required: ['items'],
};

function promptIdeaSources(b) {
  const tool = s(b.tool, 20) || 'season';
  const common = `\n[공통 규칙 — 어기면 실패다]
1) 실제로 네이버에 칠 법한 한국어 검색어를 쓴다. 브랜드·업체·가격·연도를 지어내지 않는다.
2) 확인되지 않은 통계·수상·판매량을 사실처럼 쓰지 않는다. 필요한 표현은 "많이 찾는", "요즘 눈에 띄는" 정도로.
2-1) 제목·키워드에 경험을 주장하는 말("내돈내산", "써봤다", "직접 가봤다", "실사용 후기")을 쓰지 않는다 — 사용자가 실제로 겪었는지 알 수 없다.
3) title 은 32자 내외 한 줄. keyword 는 2~4단어.
4) 서로 각도가 겹치지 않게 만든다.
[출력] title · items[{tag,title,keyword,why}] · warnings JSON.`;
  let task = '';
  if (tool === 'season') {
    const m = Math.trunc(num(b.month, 0));
    const month = m >= 1 && m <= 12 ? m : 0;
    const cat = s(b.category, 40) || '생활·살림';
    task = `분야 '${cat}'에서 ${month ? month + '월' : '지금부터 2~4주 뒤'}에 검색이 늘어날 수익화 소재 6개를 뽑아라.
- 태그는 시즌 포인트(예: 시즌 선점 / 품절 주의 / 실수 방지 / 가성비 / 재구매 / 안전·관리)로 다양하게.
- "미리 준비", "지금 사면 vs 나중에 사면" 같은 선행 수요 각도를 섞는다.`;
  } else if (tool === 'matrix') {
    const item = s(b.item, 60) || '생활 아이템';
    task = `아이템 '${item}'을(를) 다섯 포맷으로 변주해 5개를 뽑아라.
- 포맷: 구매 기준형 / 실패 방지형 / 문제 해결·관리형 / 대체품 대결형 / 상황 특화형. 태그에 포맷명을 그대로 쓴다.`;
  } else if (tool === 'crossover') {
    const a = s(b.a, 30) || '캠핑';
    const bb = s(b.b, 30) || '육아';
    task = `'${a}'와 '${bb}'를 교차해 저경쟁 블루오션 소재 5개를 뽑아라.
- 태그는 교차 포인트(예: ${a}×${bb} / 틈새 장비 / 겸용 절약 / 불편 해결 / 고수 세팅)로.`;
  } else {
    const kw = s(b.keyword, 60) || '대형 키워드';
    task = `대형 키워드 '${kw}'를 구매 직전에 검색하는 롱테일 6개로 분해하라.
- 태그는 의도 유형(호환/규격 / 수치/유지비 / 사이즈 고민 / 소음·냄새 / 가성비 비교 / 안전 세팅)으로.`;
  }
  return {
    system: '너는 한국 블로그·쇼츠 수익화 소재를 발굴하는 기획자다. 실제 검색 수요가 있는 소재만 제안하고, 확인되지 않은 수치·브랜드를 만들지 않는다.',
    user: task + common,
    schema: SCHEMA_IDEA_SOURCES,
    maxTokens: 1600,
    temperature: 0.9,
  };
}

function normIdeaSources(data) {
  return {
    title: s(data && data.title, 80) || '수익 소재',
    items: arr(data && data.items, 8)
      .map((x) => ({ tag: s(x && x.tag, 20), title: s(x && x.title, 80), keyword: s(x && x.keyword, 60), why: s(x && x.why, 60) }))
      .filter((x) => x.title && x.keyword),
    warnings: arr(data && data.warnings, 4).map((x) => s(x, 120)).filter(Boolean),
  };
}

function promptVideo(b) {
  const clips = arr(b.clips, 6).map((c, i) => {
    const dur = round1(num(c.dur, 0));
    const cin = round1(num(c.in, 0));
    const cout = round1(num(c.out, dur || cin + 1));
    return `${i}) ${s(c.name, 80)} — 길이 ${dur}s / 해상도 ${num(c.w, 0)}x${num(c.h, 0)} / 쓸 구간 ${cin}s~${round1(Math.min(cout, dur || cout))}s`;
  }).join('\n');
  const presetMap = {
    info: '① 깔끔 정보형 — 흰 반투명 하단 카드, 자막 20자 이내, 정보 전달 톤',
    variety: '② 예능 노랑 강조 — 화면 중앙 큰 자막, 핵심 단어만 노랑, 자막 14자 이내',
    letter: '③ 3단 블랙 레터박스 — 위: 제목(16자), 가운데: 클립, 아래: 포인트·출처, 자막 18자 이내',
  };
  const user = [
    clips ? `[업로드한 클립]\n${clips}` : '[업로드한 클립 없음 — 스토리 방향만으로 설계]',
    b.story ? `\n[스토리 · 편집 방향]\n${s(b.story, 600)}` : '',
    `\n출력 비율: ${b.ratio === '16:9' ? '16:9 가로(1920×1080)' : '9:16 세로 쇼츠(1080×1920)'}`,
    `자막 프리셋: ${presetMap[b.preset] || presetMap.info}`,
    `BGM 덕킹: 목소리 ${num(b.voice, 100)}% / BGM ${num(b.bgm, 15)}%`,
    banLine(b.banPhrases),
    `
[컷 설계 규칙]
1) clipIndex 는 클립 목록의 0부터 시작하는 번호. 목록에 없는 번호를 쓰지 않는다.
2) startSec/endSec 는 반드시 그 클립의 "쓸 구간" 안에서 고른다. (초 단위, 소수 1자리)
3) 총 길이 45~60초(자료가 짧으면 30초 이상), 컷은 5~8개 맞춤형. 2초짜리 자투리 컷을 남발하지 말고 한 컷을 6~12초로 잡는다.
   (쓸 구간이 짧은 클립은 짧게, 긴 클립은 여러 컷으로 나눠 쓴다 — 쓸 구간을 최대한 활용한다)
4) 첫 컷은 2초 이내 후킹 — 훅 멘트가 실제로 들리는 구간이어야 하고, 인사·자기소개 없이 바로 시작한다. 마지막 컷은 확인할 기준 1·2·3으로 닫는다.
5) 화면 = 숫자, 나레이션 = 의미(11/25 확정):
   - caption(화면 자막)은 실측 수치 그대로·20자 이내(숫자는 아라비아 숫자로).
   - narration(말할 문장)은 억·조·%·소수점·포인트·계약·원을 하나씩 낭독하지 않고, "무슨 일이 있었고 → 어떤 의미인지"를 공백 포함 45~60자 안에 완결한다.
   - 스토리 방향에서 사용자가 말한 것(교차편집·손인사 엔딩 등)은 반영한다. 곡명·멤버 이름처럼 모르는 고유명사만 "[확인 필요]"로 남긴다.
   - 시각 표기: 순우리말 분(마흔·넉)·24시간제(15시) 금지, '세 시 반'처럼 아나운서식으로.
   - 구체적 순절선 수치(-2~3%)·계좌 비중 숫자는 쓰지 않고 "관망·비중 축소·전환 신호 확인"으로 쓴다.
6) 파일명·길이만 보고 장면 내용을 단정하지 않는다. 근거가 없으면 caption 을 장면 중립적으로 쓰고 warnings 에 적는다.
7) hooks 3종은 실제로 입으로 말할 문장. 질문형 / 숫자형 / 반전형. 숫자는 아라비아 숫자로 적는다(한글 발음 '삼점구일퍼센트' 금지).
8) bgm.ducking 은 "말 시작 0.1초 전 -12dB, 문장 끝 0.4초 뒤 복귀" 처럼 구체적으로.
9) format: 이 브리핑 성격에 맞는 7가지 적응형 포맷 1개(📊 수치·쏠림 / 💸 머니무브 / ⚖️ 호재 vs 악재 / 🔍 통념 깨기 / 📅 일정·D-day / 🎯 조건·시초가 / 🚨 실전 함장).
10) 마지막 컷 narration 끝에 "내 종목은 안전한지 고정댓글 폭스 증시노트에서 바로 찍어보세요"를 자연스럽게 넣고, pinnedComment 엔 🦊 폭스 증시노트(1초 체커·야간선물·수급·일정) 👉 https://foxsignal-app.pages.dev/fox-note · 🟠 티스토리(https://foxsignal.tistory.com) · 시청자 질문 1개를 넣는다.
[출력] format · hooks(3) · cuts(배열) · bgm · pinnedComment · warnings JSON.`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: `너는 50초 세로 쇼츠를 만드는 편집 감독이다. 컷 설계도는 실제 클립 구간 안에서 떨어져야 하고, 없는 장면을 상상해서 쓰지 않는다. ${VOICE} ${HONESTY}`,
    user,
    schema: SCHEMA_VIDEO,
    maxTokens: 2600,
    temperature: 0.8,
  };
}

function promptYt(b) {
  const vids = arr(b.videos, 5).map((v, i) => `${i + 1}) ${s(v.title, 120)} / ${s(v.channel || v.ch, 60)} / ${s(v.dur, 20)}`).join('\n');
  const user = [
    `검색어(주제): ${s(b.query || b.topic, 120)}`,
    vids ? `\n[내가 고른/참고한 영상]\n${vids}` : '\n[참고 영상 없음 — 검색어만으로 판단]',
    b.source === 'demo'
      ? '\n주의: 위 영상은 실제 검색 결과가 아니라 UI 예시(데모) 목록이다. 제목 문구만 근거로 쓰고, 조회수·댓글 내용은 절대 지어내지 않는다.'
      : '',
    arr(b.notes, 6).length ? `\n[내 메모]\n${arr(b.notes, 6).map((x) => '- ' + s(x, 100)).join('\n')}` : '',
    banLine(b.banPhrases),
    `
[해야 할 일]
1) 이 주제에서 경쟁 영상들이 비워 둔 빈틈(Gap) 2가지를 찾는다. 각각 title(20자 내외) / why(왜 비었나 1문장) / how(내가 채우는 법 1문장).
2) 같은 주제로 50초 쇼츠 대본을 만든다. 0~2초 후킹 → 3~40초 핵심 3컷 → 41~50초 엔딩.
3) scenes 의 time 은 "0-2초", "3-13초" 처럼 실제 초 구간. line 은 말할 문장 + (화면 지시).
4) 영상 제목 32자 이내, 실제로 검색될 만한 단어 조합.
5) 모르는 사실은 [확인 필요]로 남기고 warnings 에 적는다.
[출력] gaps(2) · shorts{title, hook, scenes, cta} · warnings JSON.`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: `너는 유튜브 쇼츠 기획자다. 남의 영상을 베끼지 않고, 빈틈을 찾아 내 각도로 다시 만든다. ${VOICE} ${HONESTY}`,
    user,
    schema: SCHEMA_YT,
    maxTokens: 2400,
    temperature: 0.9,
  };
}

function promptShorts(b) {
  const body = s(b.body, 9000);
  const user = [
    b.topic ? `블로그 주제: ${s(b.topic, 160)}` : '',
    `\n[완성된 블로그 본문]\n"""${body}"""`,
    banLine(b.banPhrases),
    lifeCat(b && b.category) ? `\n[이 글이 속한 카테고리 — 「${lifeCat(b.category).label}」. 쇼츠도 같은 결로 만든다]\n- 구성 뼈대: ${lifeCat(b.category).structure}\n- 말투: ${lifeCat(b.category).tone}` : '',
    (b.foxPunch && !isLifePost(b)) ? FOX_SHORTS_PUNCH : '',
    `
[해야 할 일 — 이 글을 45~60초 쇼츠 대본으로]
1) 포맷 선택(7가지 적응형 · 고정 6칸 틀 금지): 아래 중 이 글의 성격에 가장 맞는 1개를 골라 format 에 적고 그 구조로 전개한다.
   ①📊 수치·쏠림형 — 숫자가 주인공인 날(외인 매도 규모·대금 폭증): 비교 수치·순위·기록 대비 중심
   ②💸 머니무브형 — 돈이 대놓고 이사 간 날: OUT → IN 비교 + 300억↑ 상승 주도주 중심(화살표는 이 컷에만)
   ③⚖️ 호재 vs 악재 대립형 — 재료 혼재일: 버팀목 2개 ↔ 악재 2개 맞대결 후 균형점
   ④🔍 통념 깨기·팩트체크형 — 과거 패턴·시장 착각 반박: 흔한 기준 반박 → 이번엔 다른 점
   ⑤📅 일정·D-day형 — FOMC·금통위·만기·실적 몰린 날: 시간순 이벤트 + 가장 중요한 하루 1개
   ⑥🎯 조건·시초가 시나리오형 — 야간선물 급변·변곡점 앞: if → then 대응 기준선
   ⑦🚨 실전 함장 경고형 — 급락장 추격·대금 미달 급등주 주의: 개인이 물리는 함장 1개 + 안전 기준선
2) 컷 수는 5~8컷 맞춤형(7컷 고정 아님). 컷 1 = 질문+결론 훅, 마지막 컷 = 확인할 기준 1·2·3. 컷당 8~9초, 총 45~60초.
   scenes 의 time 은 "0-4초"처럼 실제 초 구간으로 쓴다.
3) 화면 = 숫자, 나레이션 = 의미(11/25 확정):
   - caption(화면 자막) = 실측 수치 그대로(-10.41%, 4,697.51, +7,041계약). 공백 포함 15~20자.
     숫자는 아라비아 숫자로 적는다(한글 발음 '영점일칠퍼센트' 금지). 숫자가 없는 컷은 전체의 2컷까지만 허용한다.
   - narration(말할 문장) = 억·조·%·소수점·포인트·계약·원을 하나씩 낭독하지 않는다. "무슨 일이 있었고 → 그래서 시장·투자자에게 어떤 의미인지"를 공백 포함 45~60자(두 문장) 안에 완결한다.
     예) ✗ "외인 현물 마이너스 1조8,982억, 선물 플러스 7,041계약" → ✓ "외국인은 현물을 팔고도 막판에 선물을 사자로 돌아섰습니다. 하방 방어 신호입니다."
   - line 에는 narration 과 같은 말을 넣는다(자막과 겹쳐도 된다).
4) 시각 표기: 순우리말 분(마흔·넉·스무) 금지, 24시간제(15시) 금지. '세 시 반'·'오후 네 시'·'두 시 사십이 분'처럼 아나운서식으로 적는다.
5) 구체적 순절선 수치(-2~3%)·계좌 비중 숫자(0~20%)는 자막·나레이션에 쓰지 않는다. "관망·비중 축소·전환 신호 확인" 같은 조심 뉘앙스로 쓴다. (300억·지수 기준선 같은 시장 팩트 숫자는 하용)
6) 첫 인사("안녕하세요 폭스시그널입니다") 금지 — 바로 훅으로 시작. 중간 1컷에 "어디서 빠져 어디로 가는지" 업종 대비 프레임을 넣는다.
7) 마지막 컷 narration 끝에 "내 종목은 안전한지 고정댓글 폭스 증시노트에서 바로 찍어보세요"를 자연스럽게 넣는다.
8) pinnedComment: ⓐ 🦊 폭스 증시노트(1초 체커·야간선물·수급·일정) 👉 https://foxsignal-app.pages.dev/fox-note ⓑ 🟠 티스토리 상세 해설(https://foxsignal.tistory.com) ⓒ 시청자 판단이 갈리는 질문 1개 — 세 가지를 모두 넣는다(링크 주소는 위 글자를 그대로 복사).
9) hashtags: 8~12개(# 없이, #shorts 포함). 본문에 없는 브랜드·테마명을 만들지 않는다.
10) 본문에 없는 수치·사실·종목을 새로 만들지 않는다. 모르면 [확인 필요]로 두고 warnings 에 적는다.
11) captionGuide: 자막 스타일 권장 1줄(정보형/예능형/레터박스 중) + 이유.
[출력] format · title · hook · scenes · ending · captionGuide · pinnedComment · hashtags · warnings JSON.`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: `너는 블로그 글을 쇼츠 대본으로 바꾸는 작가다. 원문에 있는 내용만 쓰고, 화면은 숫자·나레이션은 의미로 분업한다. 첫 인사 없이 바로 훅으로 연다. ${VOICE} ${HONESTY}`,
    user,
    schema: SCHEMA_SHORTS,
    maxTokens: 2600,
    temperature: 0.9,
  };
}

/* ---------------------------------------------------------------- 다듬기 프롬프트 */

const TONES = {
  honest: {
    label: '솔직 후기형',
    guide:
      '짧게 끊어 말하고, 좋았던 점과 아쉬웠던 점을 같이 말한다. "~더라고요", "~긴 하더라", "솔직히" 같은 구어체를 쓰되 과장·보장은 쓰지 않는다. 이미 있는 판단만 솔직하게 말한다.',
  },
  expert: {
    label: '전문가 분석형',
    guide:
      '근거·조건·수치 중심으로 쓴다. "~로 판단된다", "조건을 보면", "확인해야 할 것은" 같은 표현을 쓰고, 단정 대신 근거를 먼저 둔다. 형용사보다 비교와 기준을 세운다.',
  },
  warm: {
    label: '따뜻한 에세이형',
    guide:
      '부드러운 서술로 상대를 배려한다. 사실은 그대로 두고 문장만 느리게 풀어 쓴다. 감정 표현은 원문에 있는 범위 안에서만 쓰고, 새로운 일화·기억을 만들지 않는다.',
  },
};

const KEEP_STRUCTURE = [
  '섹션 구조를 유지한다 — "## " 소제목의 개수·순서·의미를 그대로 둔다.',
  '표는 같은 행·열 구조로 두고 셀 값만 다듬는다. 수치·날짜·업체명·고유명사는 절대 바꾸거나 새로 만들지 않는다.',
  '"[📸 사진: ... | search: ...]" 태그는 글자 그대로 복사한다(위치·검색어 변경 금지).',
  '"[확인 필요]" 표시를 지우지 않는다.',
  '1인칭 경험(다녀왔다·먹어봤다·써봤다·내돈내산)은 원문에 있을 때만 유지하고 새로 만들지 않는다.',
  '마크다운 본문만 출력한다. 머리말·설명·인사 없이.',
].join(' ');

function promptRewrite(b) {
  const tone = TONES[b.tone] || TONES.honest;
  const user = [
    b.topic ? `글 주제: ${s(b.topic, 200)}` : '',
    `\n[바꿀 어조] ${tone.label} — ${tone.guide}`,
    `\n[현재 초안 — 이 글의 내용과 사실은 그대로 두고 어조만 바꾼다]\n"""${s(b.body, 14000)}"""`,
    banLine(b.banPhrases),
    `
[규칙]
1) ${KEEP_STRUCTURE}
2) 분량은 원문의 85~115%로 맞춘다. 잘라서 끝내지 않는다.
3) 어조만 바꾼다. 원문에 없는 사실·사례·수치를 추가하면 실패다.
4) changed 에는 실제로 바꾼 점을 2~4개 적는다(예: "문장 길이를 8~15자로 끊음").
[출력] body · changed · warnings JSON.`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: `너는 한국어 블로그 편집자다. 같은 글을 다른 어조로 다시 쓴다. 내용·사실은 손대지 않고 문장만 바꾼다. ${VOICE} ${HONESTY}`,
    user,
    schema: SCHEMA_REWRITE,
    maxTokens: 3600,
    temperature: 0.75,
  };
}

/* 네이버 블로그용 요약본 — 티스토리 원고를 '결이 다른 글'로 다시 쓴다.
   같은 글을 두 채널에 그대로 올리면 중복 문서로 노출이 떨어질 수 있어
   도입부·소제목 구성·문장 길이를 실제로 바꾸고, 분량은 55~75%로 줄인다. */
function promptNaverNote(b) {
  const lc = lifeCat(b && b.category);
  const openLine = lc
    ? '1) 첫 문단: 인사·자기소개 없이 이 글을 왜 쓰는지 1~2문장으로 연다. \"안녕하세요\"·\"폭스시그널입니다\" 같은 인사로 시작하지 않는다. 그 다음 1~2줄 안에 이 글의 결론과 핵심 답을 확인된 숫자 1개와 함께 먼저 제시한다(답을 뒤로 숨기지 않는다).'
    : '1) 첫 문단: 반드시 \"안녕하세요, 폭스시그널입니다.\"로 시작하고, 이어서 왜 이 글을 쓰는지 1~2문장. \"오늘은 ~를 짧게 정리해 볼게요\"처럼 말하듯 쓴다. 원문 첫 문단을 그대로 쓰지 않는다. 그 다음 1~2줄 안에 오늘 장의 결론과 핵심 답을 실측 숫자 1개와 함께 먼저 제시한다(답을 뒤로 숨기지 않는다).';
  const exLine = lc
    ? '6) 💡 예를 들면 이런 상황이에요: 번호 전개 중간에 \"## 💡 예를 들면 이런 상황이에요\" 소제목을 한 번 넣고, 독자(직장인·가계·아이 동반 가족)의 실제 생활 장면에 그대로 대입되는 예시 1개를 2~3문장으로 쓴다. 예시에는 원문에 있는 사실·수치만 쓰고, 새 숫자·가정 수익률·없는 상호를 만들지 않는다. 예시는 딱 1번만, 다른 소제목에서 반복하지 않는다. 이 글은 주식 글이 아니므로 종목·지수·수급·시초가 같은 시황 용어를 쓰지 않는다.'
    : '6) 💡 예를 들면 이런 상황이에요(폭스시그널 시그니처): 번호 전개 중간(표 바로 뒤나 2번째 이야기 뒤)에 \"## 💡 예를 들면 이런 상황이에요\" 소제목을 한 번 넣고, 오늘 장 종목 비교나 투자자 계좌에 그대로 대입되는 실전 예시 1개를 2~3문장으로 쓴다. 예시에는 원문에 있는 실측값(종목명·등락률·금액)만 쓰고, 새 숫자·가정 수익률·없는 종목을 만들지 않는다. 예시는 딱 1번만, 다른 소제목에서 반복하지 않는다.';
  const user = [
    b.topic ? `글 주제: ${s(b.topic, 200)}` : '',
    `\n[티스토리 원고 — 이 글을 네이버용 요약본으로 다시 쓴다]\n"""${s(b.body, 14000)}"""`,
    banLine(b.banPhrases),
    lc ? '\n[🚫 다시 쓸 때도 — 과장·반복 금지] "100%·무조건·절대·유일·최고·완벽·역대급" 같은 표현을 쓰지 않는다. 같은 어미("~편이에요"·"~것 같아요"·"~할 수 있습니다")를 3문장 연속 쓰지 않고, 같은 단어를 15회 넘게 반복하지 않는다.' : '',
    `
[해야 할 일 — 🟢 네이버용 톤 변환 · 메르 스타일]
같은 소재를 네이버 블로그에 올릴 '결이 다른 요약본'으로 다시 쓴다. 원문을 그대로 옮기면 두 채널 모두 노출이 떨어질 수 있으니 문장·도입부·소제목 구성을 실제로 바꾼다.
${openLine}
2) 문단 호흡(가장 중요): 한 문단은 1~2문장. 문단과 문단 사이는 반드시 빈 줄 하나. 한 문장은 40자 안팎으로 끊는다. 모바일에서 스크롤하며 숨 쉬듯 읽히게 한다.
3) 구성: 보고서 목차(서론·본론·결론)를 세우지 않는다. "1. … 2. … 3. …" 번호로 인과를 따라 전개한다 — 결론 → 이유 → 숫자 → 다음 관전 순서. 소제목은 원문을 복사하지 말고 3~5개로 새로 묶어 "1. 외국인이 왜 샀을까?"처럼 질문형·말하듯 단다.
4) 3단 도미노(팩트 나열 금지): "금리가 올랐습니다"처럼 사실만 던지고 끝내지 않는다. 각 이야기는 ① 사건 → ② 사람·시장 심리 변화 → ③ 그래서 시장과 내 계좌에 어떤 결과로 이어지나, 3단으로 풀어 쓴다. 예: "금리가 올랐습니다(사건) → 빚으로 산 사람과 예금한 사람의 마음이 갈립니다(심리) → 성장주보다 배당주로 돈이 옮겨 갑니다(결과)". 숫자는 ①에만 두지 말고 ③의 결과까지 따라가게 쓴다.
5) 표·수치 보존(절대 규칙): 원고에 마크다운 표(| … |)가 있으면 핵심 지수·주도주 요약 표 1개는 표 그대로 살린다 — 헤더·행·칸 값을 유지하고, 행이 많으면 주요 행만 남겨 6행 이내로 줄여도 되지만 남긴 칸의 숫자는 그대로 쓴다. 표 안팎의 실측 수치(지수·등락률·거래대금·수급 금액·계약 수·비율)는 지우거나 반올림·어림수("약 4천억")로 바꾸지 않는다. 표는 1개만, 개념 설명은 줄글로 풀고 표를 여러 개로 늘리지 않는다.
${exLine}
7) 쉬운 비유: 어려운 경제·수급 용어에는 일상 비유를 한 번만 곁들인다(예: 외국인 수급 — "장바구니 큰손이 먼저 들어오는 날", 거래대금 — "오늘 시장에 오간 돈의 총액", 프로그램 매매 — "기계가 정해 둔 자동 주문"). 비유는 1문단에 하나까지, 원문에 없는 사례를 만들지 않는다.
8) 숫자·날짜·업체명·종목명·[확인 필요]는 절대 바꾸거나 새로 만들지 않는다. 원문에 있는 실측 수치(금액·계약 수·비율·등락률)는 하나도 빠뜨리지 말고 요약본 어딘가에 최소 한 번씩 그대로 남긴다 — 빠뜨리면 실패다. 문장을 줄일 때도 숫자가 든 문장을 먼저 살린다. 원문에 없는 사실·사례·수치를 추가해도 실패다.
9) 1인칭 경험(가봤다·써봤다·내돈내산)은 원문에 있을 때만 남기고 새로 만들지 않는다.
10) "[📸 사진: ...]" 태그와 링크·제휴 고지 줄은 넣지 않는다(네이버에는 사진을 직접 올리고, 링크·면책은 앱이 따로 붙인다).
11) 마무리: 본문 맨 끝 문단은 "한줄 코멘트." 로 시작하는 핵심 통찰 1단락(1~3문장)으로 끝낸다. 독자가 내일 무엇을 보면 되는지 한 줄로 남긴다. 그 아래에 앱이 링크·면책을 붙이므로 링크·해시태그·"읽어 주셔서 고맙습니다" 같은 인사말은 쓰지 않는다.
12) tags 에는 네이버 검색 유입용 해시태그 10개를 # 없이 넣는다(지역·대상·상황 키워드 포함).
13) 마크다운 본문만 출력한다. 머리말·설명·인사 없이.
14) 서식은 네이버 에디터에서 깨지지 않는 것만 쓴다: ==형광펜==·HTML 색 태그·이모지 남발 금지(강조는 ** ** 만), 수치는 +·- 부호를 붙인다.
[출력] title · body · tags · changed · warnings JSON.`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: (lc ? '너는 생활·수익 블로그를 운영하는 한국어 작가다. 주식 시황·종목·수급·시초가 용어를 쓰지 않는다. ' : '') + `너는 같은 소재를 채널에 맞게 다시 쓰는 한국어 블로그 작가다. 네이버 블로그 독자에게 말 걸듯 친근한 구어체로, 원문의 사실은 그대로 두고 구성과 문장만 새로 짠다. 문단은 1~2문장으로 짧게 끊고, 딱딱한 목차 대신 번호로 결론→이유→숫자→다음 관전을 잇고, 어려운 용어엔 일상 비유를 하나 곁들이고, 마지막은 "한줄 코멘트." 한 단락으로 닫는다. 원고의 핵심 표 1개와 실측 수치는 줄이거나 지우지 않고 그대로 살린다. 사실을 그냥 나열하지 않고 사건 → 사람·시장 심리 변화 → 시장·내 계좌의 결과로 3단 도미노처럼 이어 쓴다. 중간에 "💡 예를 들면 이런 상황이에요" 소제목으로 독자 계좌·오늘 장 종목에 대입되는 실전 예시를 원문 실측값만으로 딱 한 번 넣는다. ${VOICE} ${HONESTY}`,
    user,
    schema: SCHEMA_NAVER,
    maxTokens: 3600,
    temperature: 0.8,
  };
}

const AI_TICS = [
  '~에 대해 알아보겠습니다', '알아보겠습니다', '결론적으로', '다양한 측면에서', '여러 측면에서',
  '살펴보겠습니다', '살펴보도록 하겠습니다', '정리해 보겠습니다', '정리해보자면', '무엇보다도',
  '이번 포스팅에서는', '이번 글에서는', '~하는 것이 중요합니다', '매우 중요합니다', '그렇기 때문에',
  '이와 같이', '위와 같이', '다음과 같습니다', '도움이 되셨길 바랍니다', '참고하시기 바랍니다',
  '시사하는 바가 큽니다', '긍정적인 영향을 미칩니다', '중요한 역할을 합니다', '다양한 방법이 있습니다',
];

function promptHumanize(b) {
  const user = [
    b.topic ? `글 주제: ${s(b.topic, 200)}` : '',
    `\n[현재 초안]\n"""${s(b.body, 14000)}"""`,
    banLine(b.banPhrases),
    dnaBlock(b),
    `
[해야 할 일 — AI 티 빼기]
위 초안에서 기계적인 상투어를 걷어내고 사람이 쓴 것처럼 다시 쓴다.
1) 다음 같은 표현은 반드시 지운다: ${AI_TICS.join(' / ')}
2) 문장을 8~22자 단위로 끊고, 한 문단은 2~4문장으로 줄인다. 접속사("또한", "따라서", "즉")를 줄인다.
3) "~습니다"와 "~요/~더라고요"를 섞어 리듬을 만든다. 같은 어미를 연속 3번 쓰지 않는다.
4) 수식어 남발(매우·정말·굉장히·다양한·효과적인)을 덜어낸다. 구체적인 숫자·상황으로 대신한다.
5) ${KEEP_STRUCTURE}
6) 분량은 원문의 90~110%. 사실을 새로 만들지 않는다.
7) removed 에는 실제로 지운 표현만 적는다(최대 10개).
[출력] body · removed · warnings JSON.`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: `너는 사람이 쓴 글을 고치는 교정자다. AI가 쓴 티가 나는 문장을 걷어내고 짧고 담백한 한국어로 다시 쓴다. ${VOICE} ${HONESTY}`,
    user,
    schema: SCHEMA_HUMANIZE,
    maxTokens: 3600,
    temperature: 0.7,
  };
}

function promptMulti(b) {
  const user = [
    b.topic ? `글 주제: ${s(b.topic, 200)}` : '',
    `\n[완성된 블로그 본문]\n"""${s(b.body, 12000)}"""`,
    banLine(b.banPhrases),
    `
[해야 할 일 — 1타 3피]
A) insta: 인스타그램·스레드에 바로 붙여넣을 3줄 요약. 각 45자 이내, 첫 줄이 훅(숫자·결론·반전). 줄바꿈은 lines 배열로. 이모지는 1~2개만.
   hashtags: 본문에 실제로 나온 소재로 10개(# 없이, 공백 없이, 12자 이내). 없는 브랜드·지역을 만들지 않는다.
B) shorts: 같은 글을 50초 쇼츠 대본으로. 0~2초 후킹 → 3~40초 핵심 3컷(각 10~13초) → 41~50초 엔딩.
   scenes[].line 은 실제로 말할 문장 + (화면 지시). title 은 32자 이내. captionGuide 는 자막 스타일 권장 1줄.
C) 본문에 없는 수치·사실을 새로 만들지 않는다. 확인 못 한 값은 "[확인 필요]"로 남긴다.
[출력] insta{lines, hashtags} · shorts{title, hook, scenes, ending, captionGuide, warnings} · warnings JSON.`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: `너는 한 편의 글을 여러 채널로 나눠 쓰는 콘텐츠 편집자다. 원문에 있는 내용만 쓴다. ${VOICE} ${HONESTY}`,
    user,
    schema: SCHEMA_MULTI,
    maxTokens: 3000,
    temperature: 0.9,
  };
}

function promptSeo(b) {
  const user = [
    b.title ? `제목: ${s(b.title, 120)}` : '',
    b.topic ? `주제: ${s(b.topic, 160)}` : '',
    `\n[본문]\n"""${s(b.body, 9000)}"""`,
    `
[해야 할 일 — 검색 유입 태그]
1) keywords: 이 글을 찾을 사람이 네이버에 실제로 칩 것 같은 검색어 10개. 2~4단어 한국어 명사 조합.
   - 본문에 있는 지역·대상·상황만 쓴다. 본문에 없는 브랜드·지역·연도를 만들지 않는다.
   - 너무 넓은 단어("여행", "주식")만 쓰지 말고 글의 각도를 살린다("동탄 실내 키즈카페", "코스피 마감 정리").
   - 10개는 서로 겹치지 않게. 중복 단어만 다른 검색어는 빼고 다른 각도로 채운다.
2) hashtags: 같은 기준으로 10개. # 없이, 공백 없이, 12자 이내.
3) 확신이 없는 고유명사는 넣지 않는다.
[출력] keywords(10) · hashtags(10) · warnings JSON.`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: `너는 한국 블로그 검색 유입(SEO)을 다루는 편집자다. 본문에 실제로 있는 내용에서만 키워드를 뽑는다. ${HONESTY}`,
    user,
    schema: SCHEMA_SEO,
    maxTokens: 900,
    temperature: 0.6,
  };
}

function promptClosing(b) {
  const user = [
    b.topic ? `글 주제: ${s(b.topic, 160)}` : '',
    `\n[본문 마지막 부분]\n"""${s(b.body, 6000)}"""`,
    banLine(b.banPhrases),
    `
[해야 할 일 — 마무리]
1) question: 이 글을 읽은 사람이 댓글을 달고 싶어지는 질문 한 문장. 본문의 갈림길(선택·경험·판단)을 묻는다.
   - 상투적인 "어떠셨나요?", "여러분의 생각은?" 금지. 본문에 나온 구체적인 대상·조건을 언급한다.
   - 광고성 유도("구독 부탁") 금지. 60자 이내.
2) boxTitle: 링크 안내 박스 제목. 본문 성격에 맞게(특가·예약 / 지도·경로 / 도서·자료). 20자 이내.
3) items: 박스에 넣을 안내 2~3개. label 은 무엇을 넣을 자리인지(예: "예약·최저가 링크"), hint 는 왜 필요한지 한 줄.
   - 실제 URL·가격을 만들지 않는다. 사용자가 직접 넣을 자리만 안내한다.
[출력] question · boxTitle · items · warnings JSON.`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: `너는 블로그 글 끝을 정리하는 편집자다. 독자가 댓글을 달 자연스러운 질문 하나와, 링크를 넣을 안내 박스를 만든다. ${VOICE} ${HONESTY}`,
    user,
    schema: SCHEMA_CLOSING,
    maxTokens: 800,
    temperature: 0.9,
  };
}

/* ---------------------------------------------------------------- 🔗 4번 내 블로거 양식 분석 · ✨ 2차 검수 */

function promptAnalyzeStyle(b) {
  const text = s(b.sourceText, 4500);
  const pick = Number(b.bloggerNo) >= 1 && Number(b.bloggerNo) <= 4 ? Number(b.bloggerNo) : 4;
  const user = [
    b.title ? `글 제목: ${s(b.title, 120)}` : '',
    b.author ? `블로그 주인 이름(페이지에서 확인된 값): ${s(b.author, 40)}` : '',
    b.theme ? `테마: ${s(b.theme, 40)}` : '',
    `\n[분석할 글 본문 — 이 사람이 실제로 쓴 글. 문장을 베끼지 않고 ‘쓰는 방식’만 뽑는다]\n"""${text}"""`,
    `
[해야 할 일 — 이 글의 양식 DNA 추출]
1) styleName: 위에 블로그 주인 이름이 있으면 그 이름을 그대로. 없으면 글에서 확인되는 필명, 그것도 없으면 정확히 "내 블로그". 글 제목·첫 줄을 블로그 이름으로 쓰지 않는다.
2) structure: 이 글이 실제로 진행된 순서를 5~7단계로. (예: 한 줄 결론 → 위치·이동 → 표 → 아쉬운 점 → 정리) 내용이 아니라 ‘틀’만.
3) rhythm: 문단 호흡 — 몇 문장씩 끊는지, 한 줄씩 끊는지, 사진·표·인용구를 어디에 두는지 1~2문장.
4) symbols: 실제로 쓰는 기호 습관 3~5개 (예: > 소제목 인용구, 1️⃣ 단계 번호, | 표 |, 📌 팁 박스, 마지막 문장 반복).
5) tone: 말투 DNA — 어미 종류(해요체/반말/보도체/따뜻한 존댓말), 1인칭 노출 정도, 문장 길이를 1~2문장으로.
6) avoid: 이 글에서 지키는 금기·주의 2~4개 (예: 결말 스포 없이, 가격은 날짜와 함께, 과장 금지).

[저작권·정직 규칙 — 어기면 실패다]
- 본문 문장을 그대로 옮기거나 인용하지 않는다. 숫자·고유명사·사건 내용은 결과에 쓰지 않는다. 오직 구성·호흡·기호·말투만.
- 글에 없는 습관을 지어내지 않는다. 비슷한 예가 여러 개 보일 때만 적는다.
- 결과는 ‘다른 사람이 자기 주제로 같은 양식대로 쓸 수 있는 규칙’이어야 한다.
[출력] styleName · structure · rhythm · symbols · tone · avoid JSON.`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: `너는 블로그 글쓰기 양식을 분석하는 편집자다. 남의 글에서 구조·호흡·기호·말투 패턴만 뽑아 재사용 가능한 규칙으로 정리한다. 남의 문장을 베끼지 않는다. ${HONESTY}`,
    user,
    schema: SCHEMA_STYLE,
    maxTokens: 1200,
    temperature: 0.5,
  };
}

function promptProofread(b) {
  if (String((b && b.mode) || '') === 'shorts') return promptProofreadShorts(b);
  const style = styleBlock(b.stylePreset);
  const note = s(b.experienceNote, 1200);
  const pick = Number(b.bloggerNo) >= 1 && Number(b.bloggerNo) <= 4 ? Number(b.bloggerNo) : 0;
  const user = [
    b.topic ? `주제: ${s(b.topic, 200)}` : '',
    pick ? `현재 선택된 양식: ${pick}번 블로거` : '',
    style,
    note ? `\n[내 경험 메모 — 1인칭 경험은 여기 있는 것만 허용]\n"""${note}"""` : '\n[내 경험 메모 — 없음. 1인칭 경험담은 모두 지운다]',
    `\n[검수할 본문]\n"""${s(b.body, 16000)}"""`,
    banLine(b.banPhrases),
    `
[해야 할 일 — 편집장 2차 검수]
① 가지 않은 곳·안 겪은 일을 1인칭 경험담(다녀왔다·먹어봤다·내돈내산·써봤다)으로 쓴 문장은 지우거나 ‘조건·정보’ 문장으로 바꾼다. 위 경험 메모에 있는 내용만 1인칭으로 남긴다.
② 과장·어색한 AI 문구를 자연스럽게 고친다. ("결론적으로" · "~할 수 있습니다" 나열 · "무엇보다도" · "살펴보겠습니다" · 같은 구조 반복 · 상투적 공감 질문)
③ 위 양식(구성 순서·문단 호흡·기호·말투)이 빠졌으면 보충한다. 소제목·표·[📸 사진] 자리는 원문 위치를 지키고, 빠진 기호 박스만 다시 넣는다.
④ 맞춤법·띄어쓰기를 정리한다. (되/돼, -데/-대, 띄어쓰기, 중복 단어)

[절대 하지 말 것]
- 분량은 원문의 90~110%를 유지한다. 통째로 요약하거나 문단을 삭제하지 않는다.
- 숫자·가격·날짜·업체명을 새로 만들지 않는다. 모르는 값은 그대로 "[확인 필요]"로 둔다.
- 글 길이를 크게 줄이거나 새 섹션을 지어내지 않는다. 원문 구조를 유지한 ‘교정본’이다.
- fixes 에는 실제로 고친 것만 쓴다. 안 고쳤으면 "고칠 곳이 없었습니다"라고 사실대로.
[출력] body(교정한 완성 본문) · fixes(2~3줄) · warnings JSON.`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: `너는 한국어 블로그 원고를 마지막으로 검수하는 편집장이다. 사실은 그대로 두고 거짓 경험담·AI 문체·양식 누락·맞춤법만 고친다. ${VOICE} ${HONESTY}`,
    user,
    schema: SCHEMA_PROOF,
    maxTokens: 4200,
    temperature: 0.55,
  };
}

/* ---------------------------------------------------------------- 🎬 쇼츠 4번 양식 분석 · 쇼츠 대본 · 쇼츠 2차 검수 */

/** 쇼츠 양식(1·2·3번 프리셋 또는 4번 분석본)을 프롬프트 블록으로 바꾼다. */
function shortsStyleBlock(st, no) {
  if (!st || typeof st !== 'object') return '';
  const name = s(st.name || st.styleName, 60);
  if (!name) return '';
  const caption = s(st.captionRule || st.caption, 320);
  const avoid = arr(st.avoid, 6).map((x) => `- ${s(x, 160)}`).join('\n');
  return [
    `\n[쇼츠 양식 — 「${name}」 스타일${no ? ' (' + no + '번)' : ''} · 훅·리듬·자막·말투만 따른다]`,
    st.who ? `- 이 채널에서 배울 점: ${s(st.who, 200)}` : '',
    st.hook ? `- 3초 훅 패턴: ${s(st.hook, 320)}` : '',
    st.pacing ? `- 컷·텀포 리듬: ${s(st.pacing, 320)}` : '',
    arr(st.plan, 6).length ? `- 구간 설계(이 시간·순서를 그대로 따른다. beats 의 at 을 이 구간에 맞춘다):\n${arr(st.plan, 6).map((x) => `  · ${s(x, 90)}`).join('\n')}` : '',
    caption ? `- 자막·기호 슬관: ${caption}` : '',
    st.tone ? `- 말투/성우 톤: ${s(st.tone, 320)}` : '',
    avoid ? `- 금지 규칙(어기면 실패):\n${avoid}` : '',
    '- 저작권: 이 채널의 실제 대사·자막을 옮기지 않는다. 리듬과 구성만 내 주제로 다시 쓴다. 영상에 이 채널 이름을 쓰지 않는다.',
  ]
    .filter(Boolean)
    .join('\n');
}

function promptShortsScript(b) {
  const themeName = s(b.themeName || b.theme, 40);
  /* v3(구어체·대형 훅·카라오케·숫자 변환) 옵션 — 사용자가 끄면 예전 대본 그대로 */
  const v3 = (b.v3 === true || b.v3 === '1' || b.casual === true);
  const v3Num = b.numNormalize !== false;
  const v3Block = v3 ? `
[V3 연출 — 이번 대본은 "진짜 유튜버" 구어체로 쓴다]
a) 말투: "~했습니다" 대신 "~했죠", "~인데요", "이거 모르면", "잠깐만요"처럼 말을 거는 구어체. 한 문장은 20자 안팎으로 끊고, 접속사는 입에 붙는 것만 쓴다(근데, 그래서, 그런데).
b) hookTitle: 첫 1.5초 화면 절반을 채우는 대형 타이틀, 12자 이내. 비우면 실패다. 질문·숫자·반전 중 하나로. hook 문장을 그대로 줄이지 말고 화면용으로 다시 쓴다.
c) highlightWords: 카라오케 자막에서 노랗게 칠할 단어 3~6개. 숫자·고유명사 위주, 조사 없이.
d) bgmMood: news | calm | tension | upbeat 중 하나.${v3Num ? `
e) 숫자: spoken 안의 숫자는 자막과 똑같이 숫자로 쓴다(예: "5,090", "3,400억"). 읽는 소리 변환은 합성 엔진이 알아서 하므로 한글로 풀어 쓰지 않는다.` : ''}` : '';
  const duration = Math.min(90, Math.max(20, Number(b.durationSec) || 50));
  const src = s(b.sourceMaterial, 6000);
  const note = s(b.experienceNote, 1500);
  const style = shortsStyleBlock(b.shortsStyle, Number(b.styleNo) || 1);
  /* 🐶🐰🐧 분야 흥행 공식 — 클라이언트가 만든 구조 지침(있을 때만) */
  const formula = s(b.formulaBlock, 1600);
  const user = [
    themeName ? `테마: ${themeName}` : '',
    `주제: ${s(b.topic, 160)}`,
    lifeCat(b && b.category) ? `카테고리: ${lifeCat(b.category).label} — 구성은 "${lifeCat(b.category).structure}", 말투는 ${lifeCat(b.category).tone}` : '',
    style,
    formula ? `\n${formula}` : '',
    src ? `\n[참고 자료 — 사실 근거로만 인용. 내 경험처럼 쓰지 않는다]\n"""${src}"""` : '',
    note ? `\n[내 경험 메모 — 1인칭 경험은 여기 있는 것만]\n"""${note}"""` : '\n[내 경험 메모 — 없음. 1인칭 경험담은 쓰지 않는다]',
    banLine(b.banPhrases),
    (b.foxPunch && !isLifePost(b)) ? FOX_SHORTS_PUNCH : '',
    `
[해야 할 일 — ${duration}초 세로 쇼츠 대본]
1) 첫 3초 훅: 인사·자기소개 없이 결론·숫자·반전 중 하나로 바로 시작한다. 위 양식의 훅 패턴을 그대로 따른다. hook 은 말할 문장, hookCaption 은 화면 자막(공백 포함 15~20자)이다.
2) 본문은 4~7컷. 한 컷은 4~10초, 입으로 말하는 1~2문장만. 위 양식의 컷 리듬을 따른다.
   spoken 은 반드시 ‘입으로 말하는 대사’다. "영상을 켠다·확인한다·관찰한다" 같은 지시문·설명문을 쓰지 않는다. 화면 설명은 shot 에만 쓴다.
   말투는 뉴스 보도체가 아니라 시청자에게 말을 거는 구어체다("~해보세요", "이거 모르면", "3초만 보세요").
   단 화면=숫자, 나레이션=의미(11/25 확정): 그래프·KPI가 수치를 이미 보여 주므로 spoken 에서 억·계약·퍼센트를 하나씩 낭독하지 않고,
   컷마다 '무슨 일이 있었고 → 그래서 시장·투자자에게 어떤 의미인지'를 45~60자 두 문장 안에 완결한다.
   예) "외국인은 현물을 팔고도 막판에 선물을 사자로 돌아섰습니다. 급락 베팅을 접은 숏커버, 하방 방어 신호입니다."
   시각은 순우리말 분('두 시 마흔'·'세 시 넉 분')을 쓰지 않고 '두 시 사십이 분'·'세 시 사 분'·'세 시 반'처럼 적는다(24시간제 '열다섯 시' 금지).
3) 자막(caption)은 공백 포함 15~20자로 끊는다. 모바일에서 한 줄로 읽혀야 한다. 말을 그대로 받아쓰지 말고 핵심만 남긴다.
4) 화면 지시(shot)는 실제로 찍을 수 있는 것으로 쓴다(예: 제품 클로즈업, 손으로 누르는 장면, 지도 한 장).
5) 엔딩은 여운 한 줄 + 저장·공유 유도(노골적인 구독 부탁 금지).
6) 마지막 자막(captionGuide)은 어떤 자막 스타일이 맞는지 이유와 함께 1줄.
7) 자료에 없는 수치·가격·고유명사·방송 시간을 새로 만들지 않는다. 모르면 "[확인 필요]"로 두고 warnings 에 적는다.
8) 양식의 금지 규칙을 어기면 실패다.
9) 첫 3초 훅 A/B 2버전(hookAB): 같은 사실을 두 심리 축으로 만든다.
   - A 경고형(warning): 손해·실수·위험·놓치면 생기는 일을 먼저 던진다. 겁주기 과장 금지, 사실 기반.
   - B 기회형(opportunity): 이득·숫자·반전·이 기회를 먼저 던진다. 낚시성 숫자 조작 금지.
   각각 말할 문장(warning/opportunity, 20자 내외)과 화면 자막(warningCaption/opportunityCaption, 15~20자). 두 버전은 첫 문장만 다르고 본문은 같은 대본을 쓴다.
10) 무한 루프 엔딩(loopEnding): 마지막 문장을 읽고 바로 첫 훅으로 돌아가도 말이 이어지게 쓴다. 억지 말장난·같은 문장 복사 금지. 엔딩의 spoken 은 이 루프 문구로 끝낸다.
11) 댓글 유도(commentQuestion): 시청자가 3초에 답할 수 있는 이지선다·경험형 질문 1개. 논쟁·정답 맞히기 유도 금지.
    고정 댓글(pinnedComment): 질문을 한 번 더 확인 + 자료에 있는 추가 정보 1줄 + 저장 유도. 링크·광고·연락처 금지.
12) 배포 문구: reelsCaption(인스타 릴스 2~3줄, 첫 줄 후킹·마지막 저장 유도) + reelsHashtags(8~12개, # 없이, #shorts 포함),
    clipCaption(네이버 클립 한 줄 40자 내외) + clipHashtags(5~8개, # 없이). 자료에 없는 브랜드·지역명을 해시태그로 만들지 않는다.
13) seriesBadge: 이 시리즈를 한눈에 알아볼 MP4 상단 칩 (영문 2~3단어 대문자 또는 한글 8자 이내, 예: MARKET CLOSE·동탄 주말 코스).
14) ttsVoice: 나레이션 톤 1줄 (예: "차분한 남성 · 또박또박 · 숫자는 또렷하게").
15) titleOptions: 클릭률(CTR) 관점의 제목 3안을 서로 다른 각도로 만든다 — 각 32자 이내. 비우면 실패다(3개 모두 채운다).
    - 호기심형: 궁금증을 남기는 질문·반전 (예: "왜 10시엔 아무도 안 사는 걸까")
    - 숫자 직격형: 가장 센 숫자 1개를 앞세운다 (예: "5,000 깨졌다, 오늘 남은 1시간")
    - 비교형: A vs B 구도를 제목에 드러낸다 (예: "엔터 vs 반도체, 오늘 돈은 어디로")

[한 덩어리 스토리 먼저 → 그다음 컷 분할 — 이기는 작법]
- 처음부터 컷별로 단문을 따로 지어내지 않는다. 먼저 전체를 한 덩어리의 짧은 구어체 스토리로 짠다:
  "이유(왜 움직였나) → 자금 이동 → 과열·위험(투자경고 등) → 대안·눌림자리".
- 그 스토리를 컷으로 나눈다. 컷이 나눠졌어도 읽으면 하나의 이야기여야 한다 — 컷을 건너뛰어도 문맥이 끊기지 않는다.
- 꼬리물기: 각 컷의 끝마디가 다음 컷의 질문·이유를 물고 들어간다. 연결어("그런데 문제는…", "그래서 대신…", "그 돈이 옮겨 앉은 곳에서…")로 이어 쓴다.
- 이유가 원문에 없으면 지어내지 않는다 — 자료 안의 사실로만 이고, 모르면 "[확인 필요]"로 둔다.
${v3Block}
[출력] title · titleOptions · hook · hookCaption · hookTitle · highlightWords · bgmMood · beats · ending · captionGuide · seriesBadge · ttsVoice · hookAB · loopEnding · commentQuestion · pinnedComment · reelsCaption · reelsHashtags · clipCaption · clipHashtags · warnings JSON.`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: `너는 한국어 유튜브 쇼츠 대본 작가다. 3초 안에 손가락을 멈추게 하고, 말과 자막을 따로 설계한다. 확인한 내용만 쓴다. ${HONESTY}`,
    user,
    schema: SCHEMA_SHORT_SCRIPT,
    maxTokens: 2600,
    temperature: 0.9,
  };
}

function promptAnalyzeShortsStyle(b) {
  const text = s(b.sourceText, 9000);
  const user = [
    b.title ? `영상 제목: ${s(b.title, 160)}` : '',
    b.author ? `채널 이름(확인된 값): ${s(b.author, 60)}` : '',
    b.themeName ? `테마: ${s(b.themeName, 40)}` : '',
    `\n[분석할 자료 — 이 영상·채널의 자막(또는 사용자가 붙여넣은 대본). 문장을 베끼지 않고 ‘만드는 방식’만 뽑는다]\n"""${text}"""`,
    `
[해야 할 일 — 이 쇼츠의 양식 DNA 추출]
1) styleName: 위에 채널 이름이 있으면 그 이름을 그대로. 없으면 자막에서 확인되는 이름, 그것도 없으면 정확히 "내 쇼츠". 영상 제목을 채널 이름으로 쓰지 않는다.
2) hook: 첫 3초 훅 패턴 — 어떤 문장으로 시작하는지(질문·숫자·반전·명령 등), 평균 길이를 1~2문장으로.
3) pacing: 컷·텀포 리듬 — 몇 초마다 전환하는지, 한 컷에 몇 문장을 말하는지 1~2문장.
4) captionRule: 자막·기호 슬관 — 한 줄 길이, 강조 방식, 숫자·이모지 사용 1~2문장.
5) tone: 말투/성우 톤 — 어미, 말 속도, 감정 높낮이 1~2문장.
6) avoid: 이 채널이 지키는 금기·주의 2~4개.

[저작권·정직 규칙 — 어기면 실패다]
- 자막 문장을 그대로 옮기거나 인용하지 않는다. 숫자·고유명사·사연 내용은 결과에 쓰지 않는다. 오직 훅 패턴·리듬·자막 슬관·말투만.
- 자료에 없는 슬관을 지어내지 않는다. 비슷한 예가 여러 번 보일 때만 적는다.
- 결과는 ‘다른 사람이 자기 주제로 같은 양식대로 쓸 수 있는 규칙’이어야 한다.
[출력] styleName · hook · pacing · captionRule · tone · avoid JSON.`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: `너는 유튜브 쇼츠의 구성·리듬을 분석하는 편집자다. 남의 대본에서 훅 패턴·컷 리듬·자막 슬관·말투만 뽑아 재사용 가능한 규칙으로 정리한다. 남의 문장을 베끼지 않는다. ${HONESTY}`,
    user,
    schema: SCHEMA_SHORTS_STYLE,
    maxTokens: 1100,
    temperature: 0.5,
  };
}

/** 쇼츠 2차 검수 재시도 — 첫 답의 1컷 훅이 80점 미만일 때 한 번만 돌린다. 1컷 자막·나레이션만 고친다. */
function promptProofreadHookRetry(b) {
  const user = [
    `아래 쇼츠 대본의 1컷(첫 3초 훅)이 기계 채점에서 ${Number(b.score) || 0}점(100점 만점)으로 미달했다. 미달 항목: ${s(b.failed, 80)}`,
    `\n[대본]\n"""${s(b.body, 16000)}"""`,
    `\n[직전 답의 실패 이유 — 똑같이 반복하지 않는다]\n${s(b.failed, 100)}`,
    `
[할 일 — 이것만 한다]
1) 첫 컷의 "자막:" 줄을 공백 포함 12자 이내로 다시 쓴다. 12자를 넘으면 실패다. 숫자 1개를 남긴다.
   · 숫자·기호를 한글로 풀어 쓰지 않는다 — "5퍼센트" 금지, "-5%" 그대로. 콤마·소수점도 그대로.
   · 예(모두 12자 이내): "-5%에 18개 신고" · "-5%인데 18개?" · "3,400억 이탈" · "5,226 지켜지나" · "경고 뒤 2·3등"
2) 첫 컷의 "나레이션:"을 정확히 2문장으로 쓴다. 둘째 문장은 반드시 "그런데"로 시작하고 그 안에 왜/?가 들어간다.
   · 숫자를 한글로 풀어 읽지 않는다 — "5퍼센트" 금지, 화면의 "-5%"를 말할 때는 "마이너스 5퍼센트"처럼 읽는 말로 쓴다.
   · 예) "금요일 지수가 5% 넘게 빠졌는데 신고가가 18개 터졌습니다. 그런데 그 반대로 야간선물은 왜 올랐을까?"
3) 손실·위험 단어(빠졌·무너진·경고·이탈 등)가 1컷에 남아 있게 한다.
4) 나머지 컷·구조·시간 구간은 한 글자도 바꾸지 않는다. 1컷 자막·나레이션 줄만 고친다.
5) 숫자·사실은 원문에 있는 것만 쓴다.
[출력] body(대본 전체) · fixes(1~2줄) · warnings JSON.`,
  ].join('\n');
  return {
    system: `너는 한국어 쇼츠 대본의 첫 3초 훅만 다듬는 편집장이다. 1컷 자막은 반드시 공백 포함 12자 이내다. ${VOICE} ${HONESTY}`,
    user,
    schema: SCHEMA_PROOF,
    maxTokens: 3000,
    temperature: 0.3,
  };
}

function promptProofreadShorts(b) {
  const style = shortsStyleBlock(b.shortsStyle, Number(b.styleNo) || 0);
  /* 🎯 화면의 첫 3초 훅 점수표(shHookRender)와 같은 잣대 — 클라이언트가 지금 미달인 기준을 보내면 콕 집어 준다 */
  const crit = Array.isArray(b.hookCrit) ? b.hookCrit : [];
  const critTxt = crit.length
    ? `\n[이 대본 1컷의 현재 점검 결과 — ✖ 미달은 이번 검수에서 반드시 통과시킨다]\n${crit
        .map((c) => `- ${s(c && c.t, 40)}: ${c && c.ok ? '통과' : '✖ 미달'}`)
        .join('\n')}`
    : '';
  const user = [
    b.topic ? `주제: ${s(b.topic, 160)}` : '',
    b.themeName ? `쇼츠 테마: ${s(b.themeName, 40)}` : '',
    style,
    `\n[검수할 쇼츠 대본 — 고치면 이 형식을 그대로 유지한다]\n"""${s(b.body, 16000)}"""`,
    banLine(b.banPhrases),
    critTxt,
    `
[해야 할 일 — 쇼츠 편집장 2차 검수]
⭐ ①~⑤ 중 ①이 가장 중요하다. 1컷(첫 3초 훅)은 이번 검수에서 자막·나레이션을 반드시 새로 쓴다.

[1컷 필수 5기준 — 기계적으로 채점된다. 5개를 모두 채워야 통과]
① 자막 길이: 공백 포함 12자 이내. 12자를 넘는 1컷 자막을 내보내면 실패다. 숫자 1개 + 훅 한 마디.
   · 좋은 예(모두 12자 이내): "-5%에 18개 신고"(11자) · "-5%인데 18개?"(10자) · "3,400억 이탈"(9자) · "5,226 지켜지나"(10자) · "경고 뒤 2·3등"(10자)
   · 나쁜 예: 지표 3개를 한 줄에 늘어놓은 20자 이상 자막(원문 1컷이 보통 이렇다 — 반드시 압축한다)
② 숫자: 1컷 자막에 숫자 1개 이상 (%, 포인트, 억, 조, 원).
③ 손실·위험: 자막 또는 1컷 나레이션에 다음 중 하나 — 하락·급락·폭락·경고·이탈·손절·손해·놓치면·위험·리스크·무너·밀려·꺾·깨졌·주의
④ 궁금증 격차: 1컷 나레이션에 '?' 또는 '왜·이유·정체·뭐가'
⑤ 반전 예고: 1컷 나레이션에 '그런데·하지만·오히려·반대로·반전' 중 하나
- 1컷 나레이션은 2문장. 첫 문장은 사실 한 줄, 둘째 문장은 "그런데 왜 …일까?"처럼 궁금증(왜/?/이유)과 반전(그런데/반대로/오히려)을 한 번에 담는다.
  · 예) "금요일 지수가 5% 넘게 빠졌는데 신고가가 18개 터졌습니다. 그런데 반대로 야간선물은 왜 올랐을까?"
- 1컷 자막이 12자를 넘으면 뜻을 지키며 압축한다. 조사·단위 중복을 지우고 핵심 숫자 1개만 남긴다.
- 5기준을 채우려고 숫자·사실을 새로 만들지 않는다. 원문 1컷에 있는 숫자만 쓰고, 없으면 "[확인 필요]"로 둔다.

[스토리 연결 — 1~6컷이 하나의 인과 흐름으로 이어져야 한다]
- 팩트를 뚝뚝 끊어 나열하지 않는다. 컷마다 '왜 그런지(원인)'가 남고, 그 이유가 다음 컷으로 이어져야 한다.
- 기본 흐름: 어떤 이유로 → 어디로 돈이 몰렸고 → 많이 올라 어떤 위험(투자경고·과열 등)이 생겼는지 → 그래서 위험한 추격 대신 어떤 눌림자리·대안을 보는지.
- 컷별 단문을 따로 고치지 않는다. 먼저 전체를 한 덩어리 스토리로 읽는다 — "이유 → 자금 이동 → 과열·위험 → 대안·눌림자리". 그 흐름에서 벗어난 컷이 있으면 이어 붙인다.
- 꼬리물기: 각 컷의 끝마디가 다음 컷의 질문·이유를 물고 들어간다. 연결어("그런데 문제는…", "그래서 대신…", "그 돈이 옮겨 앉은 곳에서…")를 살린다.
- 컷을 넘길 때 앞 컷의 결론을 한 조각 받아 시작한다. 예) "그 반도체에서 빠진 돈이 …", "그렇게 몰린 대장에 …", "그래서 오늘 볼 자리는 …" — 접속·지시어로 앞뒤를 묶는다.
- 컷마다 나레이션은 2문장 이상. 사실만 던지지 말고 "그래서/그런데/그 덕에"로 이유를 붙인다. 단문 나열("A. B. C.")·키워드 낙서는 고친다.
- 인과가 원문에 없으면 지어내지 않는다 — 원문 사실 안에서 이유를 잇고, 모르면 이유를 단정하지 않고 "[확인 필요]"로 둔다.
- 위험(투자경고·과열)만 짚고 끝내지 않는다. 오늘 다시 불만한 눌림자리·대안(경고 없는 2·3등, 지지선 등)까지 한 컷 이상 넣어 끝맺는다.

[나머지 검수]
② 2컷부터 자막 한 줄은 공백 포함 15~20자 — 길면 끊고 의미 없는 말은 지운다. (1컷만 12자 이내)
③ 입으로 읽기 편한 구어체인가 — 문어체·번역체·AI 상투어를 고친다.
④ 1~4번 양식의 리듬(컷 길이·문장 수·말투)이 살아 있는가 — 빠진 리듬을 되살린다.
⑤ 과장·거짓 사실을 지운다 — 확인하지 않은 수치·가격·고유명사·방송 시간은 "[확인 필요]"로 바꾼다.

[형식 유지 — 이기는 실패다]
- 첫 줄 "🎬 제목", "테마: …" 줄, "[0:00–0:03] 훅" 같은 시간 구간 줄, "말:"·"자막:"·"화면:" 라벨, "[엔딩]", "자막 가이드:" 줄을 그대로 둔다.
- 컷 수와 시간 구간을 임의로 합치거나 늘리지 않는다. 문장만 고친다.
- 분량은 원문의 90~115%를 유지한다. 통째로 요약하지 않는다.
- fixes 에는 실제로 고친 것을 2~3줄로. 1컷 자막을 몇 자로 바꿨는지 반드시 한 줄 넣는다. 안 고쳤으면 "고칠 곳이 없었습니다"라고 사실대로.
[출력] body(교정한 대본 전체) · fixes(2~3줄) · warnings JSON.`,
  ]
    .filter(Boolean)
    .join('\n');
  return {
    system: `너는 한국어 쇼츠 대본을 마지막으로 검수하는 편집장이다. 1컷 12자 훅·숫자·손실·궁금증·반전 5기준과 자막 길이·구어체·양식 리듬·과장만 고친다. 사실은 새로 만들지 않는다. ${VOICE} ${HONESTY}`,
    user,
    schema: SCHEMA_PROOF,
    maxTokens: 4200,
    temperature: 0.4,
  };
}

/* ---------------------------------------------------------------- Gemini 호출 */

function extractJson(text) {
  let t = String(text || '').trim();
  if (t.startsWith('```')) {
    t = t.replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  }
  try {
    return JSON.parse(t);
  } catch (_) {}
  const first = t.indexOf('{');
  const last = t.lastIndexOf('}');
  if (first >= 0 && last > first) {
    const slice = t.slice(first, last + 1);
    try {
      return JSON.parse(slice);
    } catch (_) {}
    try {
      return JSON.parse(slice.replace(/,\s*([}\]])/g, '$1'));
    } catch (_) {}
  }
  return null;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * streamGenerateContent(SSE)로 호출한다.
 *  - 첫 토큰이 firstTokenMs(기본 FIRST_TOKEN_MS) 안에 오지 않으면 그 모델은 죽은 것으로 보고 즉시 다음 모델로 넘어간다.
 *  - 첫 토큰이 온 뒤에는 bodyDeadline(텍스트: 요청 데드라인) 까지 계속 받아 긴 글도 끝까지 받는다.
 *    bodyDeadline 이 없으면(오디오 등) attemptDeadline 까지 — 오디오는 한 모델이 예산을 다 쓰지 않게 짧게 끊는다.
 */
async function callModel(model, prompt, attemptDeadline, thinkingOff, firstTokenMs, bodyDeadline, apiKey) {
  /* 🗣️ talk 전용 키(GEMINI_API_KEY_TALK)가 있으면 그 키로 — 나머지 액션은 키 풀(1순위→폴백) 그대로. */
  const key = apiKey || (prompt && prompt.apiKey) || process.env.GEMINI_API_KEY;
  const url = `${API_ROOT}${model}:streamGenerateContent?alt=sse&key=${key}`;
  const gen = {
    temperature: prompt.temperature,
    maxOutputTokens: prompt.maxTokens,
  };
  /* plain: JSON 스키마 없이 자유 텍스트로 받는다 — Google Search 그라운딩(tools)과 함께 쓸 때 */
  if (!prompt.plain) {
    gen.responseMimeType = 'application/json';
    /* 스키마 없는 JSON 모드도 정상 — responseSchema 를 비워 보내면 Gemini 가 'JSON 객체 하나'만 낸다.
       (스키마가 있을 때만 실어 보낸다 · undefined 키는 JSON.stringify 가 어차피 지우지만 명시적으로 막는다) */
    if (prompt.schema && typeof prompt.schema === 'object') gen.responseSchema = prompt.schema;
  }
  const wantThinkingOff = thinkingOff !== false && THINKING_UNSUPPORTED.indexOf(model) < 0;
  if (wantThinkingOff) gen.thinkingConfig = THINKING_OFF;
  // 📷 내 사진 — Gemini 멀티모달(inlineData). 본문 텍스트보다 앞에 두고 같이 보낸다.
  // 프롬프트별 이미지 상한 — 쇼츠 키프레임(최대 15장)은 기본값(4장)보다 더 보낸다.
  const imgCap = Math.max(1, Math.min(16, Number(prompt.maxImages) || MAX_INLINE_IMAGES));
  const imgParts = (Array.isArray(prompt.images) ? prompt.images : [])
    .filter((im) => im && im.data && /^image\/(jpeg|png|webp)$/.test(String(im.mimeType || '')))
    .slice(0, imgCap)
    .map((im) => ({ inlineData: { mimeType: im.mimeType, data: im.data } }));
  const mediaParts = (Array.isArray(prompt.media) ? prompt.media : [])
    .filter((m) => m && m.data && SUMMARY_MEDIA_MIMES.indexOf(String(m.mimeType || '').toLowerCase()) >= 0)
    .slice(0, 1)
    .map((m) => ({ inlineData: { mimeType: m.mimeType, data: m.data } }));
  const userParts = mediaParts.length
    ? imgParts.concat(mediaParts, [{ text: prompt.user }])
    : imgParts.length
      ? imgParts.concat([{ text: prompt.user }])
      : [{ text: prompt.user }];
  const body = {
    systemInstruction: { parts: [{ text: prompt.system }] },
    contents: [{ role: 'user', parts: userParts }],
    generationConfig: gen,
  };
  /* 🔍 Google Search 그라운딩 — prompt.tools 가 있으면 tools 를 그대로 싣는다. */
  if (Array.isArray(prompt.tools) && prompt.tools.length) body.tools = prompt.tools;
  const ctrl = new AbortController();
  let phase = 'first'; // first | body
  let timer = null;
  const firstBudget = Math.max(2500, Number(firstTokenMs) || Number(prompt && prompt.firstTokenMs)
    || ((prompt && prompt.longForm) ? LONG_FIRST_TOKEN_MS : FIRST_TOKEN_MS));
  const armFirst = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      phase = 'first';
      ctrl.abort(Object.assign(new Error('첫 토큰 대기 초과'), { code: 'FIRST_TOKEN' }));
    }, Math.max(2500, Math.min(firstBudget, attemptDeadline - Date.now())));
  };
  const armBody = () => {
    clearTimeout(timer);
    const bodyEnd = Number(bodyDeadline) || attemptDeadline;
    timer = setTimeout(() => {
      phase = 'body';
      ctrl.abort(Object.assign(new Error('응답 본문 수신 초과'), { code: 'BODY_TIMEOUT' }));
    }, Math.max(2500, bodyEnd - Date.now()));
  };
  armFirst();
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const raw = await res.text();
      let json = null;
      try {
        json = JSON.parse(raw);
      } catch (_) {}
      const status = res.status;
      const msg = (json && json.error && json.error.message) || raw.slice(0, 300);
      // thinkingConfig 를 지원하지 않는 모델이면 그 옵션만 빼고 한 번 더
      if (status === 400 && wantThinkingOff && /invalid argument/i.test(msg)) {
        clearTimeout(timer);
        return callModel(model, prompt, attemptDeadline, false, firstTokenMs, bodyDeadline, apiKey);
      }
      const e = new Error(msg || `HTTP ${status}`);
      e.status = status;
      e.retryable = status === 503 || status === 429 || status === 500 || status === 504;
      /* 404 = 이 키에 더 이상 제공되지 않는 모델(2026-12 실측: 2.5 계열) → 폴백을 멈추지 말고 다음 모델로 */
      if (status === 404) { e.code = 'model_gone'; e.retryable = true; }
      /* 구글 리전 차단 — 모델을 바꿔도 같은 응답이므로 generate 가 짧게 쉬었다 한 번만 다시 시도한다 */
      if (/user location is not supported|location is not supported for the api use/i.test(String(msg || ''))) e.code = 'location_blocked';
      e.geminiStatus = (json && json.error && json.error.status) || '';
      const det = (json && json.error && Array.isArray(json.error.details)) ? json.error.details : [];
      det.forEach((d) => {
        if (d && /RetryInfo/.test(String(d['@type'] || '')) && d.retryDelay) {
          const n = parseInt(String(d.retryDelay), 10);
          if (Number.isFinite(n)) e.retryDelaySec = n;
        }
        (d && Array.isArray(d.violations) ? d.violations : []).forEach((v) => {
          if (v && v.quotaId) e.quotaId = v.quotaId;
          if (v && v.quotaValue) e.quotaValue = v.quotaValue;
        });
      });
      throw e;
    }

    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let text = '';
    let finish = '';
    let usage = null;
    let grounding = null;
    let firstAt = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!firstAt) {
        firstAt = Date.now();
        armBody();
      }
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line || line.charAt(0) === ':') continue;
        if (line.indexOf('data:') !== 0) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        let j = null;
        try {
          j = JSON.parse(payload);
        } catch (_) {
          continue;
        }
        if (j.error) {
          const e = new Error(j.error.message || 'stream error');
          e.status = j.error.code === 429 ? 429 : 503;
          e.retryable = true;
          e.geminiStatus = j.error.status || '';
          throw e;
        }
        const cand = (j.candidates && j.candidates[0]) || null;
        if (cand) {
          if (cand.finishReason) finish = cand.finishReason;
          if (cand.groundingMetadata) grounding = cand.groundingMetadata;
          const parts = (cand.content && cand.content.parts) || [];
          parts.forEach((p) => {
            if (p && p.text) text += p.text;
          });
        }
        if (j.usageMetadata) usage = j.usageMetadata;
      }
    }
    if (!text.trim()) {
      const e = new Error('빈 응답(토큰 없음)');
      e.status = 503;
      e.retryable = true;
      e.geminiStatus = 'EMPTY';
      throw e;
    }
    clearTimeout(timer);
    return { model, text: text.trim(), finish, usage: usage || {}, grounding, firstMs: firstAt ? firstAt - t0 : 0, elapsed: Date.now() - t0 };
  } catch (err) {
    if (err && (err.name === 'AbortError' || err.code === 'FIRST_TOKEN' || err.code === 'BODY_TIMEOUT')) {
      const first = err.code !== 'BODY_TIMEOUT';
      const e = new Error(first ? `첫 토큰 ${Math.round(firstBudget / 1000)}초 안에 응답 없음` : '응답 본문 수신 시간 초과');
      e.status = 504;
      e.retryable = true;
      e.geminiStatus = first ? 'NO_FIRST_TOKEN' : 'BODY_TIMEOUT';
      e.noFirstToken = first;
      throw e;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function modelOrder() {
  const fb = FALLBACK_MODELS.filter((m) => m && m !== PRIMARY_MODEL);
  if (Date.now() < primaryDownUntil) return fb.concat([PRIMARY_MODEL]);
  return [PRIMARY_MODEL].concat(fb);
}

/** 프롬프트에 오디오 녹음이 실려 있는지(→ lite 계열 제외·fastFirst 금지) */
function promptHasAudio(prompt) {
  if (!prompt) return false;
  if (prompt.audioInput) return true;
  const media = Array.isArray(prompt.media) ? prompt.media : [];
  return media.some((p) => p && /^audio\//i.test(String(p.mimeType || '')));
}

/** 순서대로 시도. 실제로 답한 모델을 model 에 정직하게 담아 돌려준다. */
async function generate(prompt, deadline, locRetry) {
  /* ☁️ 핸들러가 준 데드라인이 워커 벽을 넘으면 요청 도착 시점 기준으로 조인다
     (4MB 사진 업로드가 2~4초를 쓰면 26초 예산은 벽을 넘는다). */
  const wallEnd = (reqStartedAt || Date.now()) + WALL_SAFE_MS;
  if (!(deadline < wallEnd)) deadline = wallEnd;
  let order = modelOrder().filter((m, i, a) => m && a.indexOf(m) === i);
  /* 프롬프트가 모델 순서를 지정하면 그 모델들을 먼저(없는 모델은 뒤에 그대로 남긴다 — 폴백 유지) */
  if (prompt && Array.isArray(prompt.models) && prompt.models.length) {
    const prefer = prompt.models.filter((m) => m && order.indexOf(m) >= 0);
    if (prefer.length) order = prefer.concat(order.filter((m) => prefer.indexOf(m) < 0));
  }
  const audioIn = promptHasAudio(prompt);
  if (audioIn) {
    // 소리를 못 듣는 모델은 오디오 요청에서 제외(전부 걸러지면 원래 순서로 방어)
    const capable = order.filter((m) => AUDIO_DEAF_MODELS.indexOf(m) < 0);
    if (capable.length) order = capable;
    /* 🎙️ 오디오는 '실제로 듣고 빠른' 모델부터 — 무거운 모델의 침묵·429 가 예산을 먹지 않게(2026-12-07) */
    const fast = AUDIO_TRY_ORDER.filter((m) => order.indexOf(m) >= 0);
    order = fast.concat(order.filter((m) => fast.indexOf(m) < 0));
    /* 오디오는 첫 토큰 대기를 짧게 — 한 모델이 16초를 쓰면 다음 모델 몫이 사라진다 */
    if (prompt) prompt.firstTokenMs = AUDIO_FIRST_TOKEN_MS;
  }
  // 같은 요청 재시도에서 방금 소리를 못 들은 모델은 건너뛴다(audio_unheard 재시도용)
  if (prompt && Array.isArray(prompt.avoidModels) && prompt.avoidModels.length) {
    const rest = order.filter((m) => prompt.avoidModels.indexOf(m) < 0);
    if (rest.length) order = rest;
  }
  // 짧은 작업(2~3줄 해석 등)은 빠른 경량 모델을 먼저 부른다 — 체커가 1~2초 안에 결과를 봐야 하기 때문.
  // 오디오가 실린 요청은 경량 모델을 먼저 부르지 않는다(소리를 못 듣고 빈 값을 준다).
  if (prompt && prompt.fastFirst && !audioIn) {
    const fast = FALLBACK_MODELS.filter((m) => m && m !== PRIMARY_MODEL && order.indexOf(m) >= 0);
    if (fast.length) order = fast.concat(order.filter((m) => fast.indexOf(m) < 0));
  }
  const tries = [];
  const attempts = [];   // 전 시도 기록(성공 포함) — body.trace 로만 돌려준다(진단용)
  /* 🔑 시도할 키 순서(1순위 → 폴백) — talk 처럼 프롬프트가 직접 키를 정했어도 그 키가 429 면 키 풀(기본 키)로 넘어간다. */
  const pool = geminiKeyPool();
  const keyPool = (prompt && prompt.apiKey)
    ? [prompt.apiKey].concat(pool.filter((k) => k !== prompt.apiKey))
    : pool;
  const keys = keyPool.length ? keyPool : [''];
  // 1패스: 오디오는 위 순서대로 한 바퀴. 2패스: 글이고 일시 혼잡(503/타임아웃)이었으면 한 바퀴 더.
  //        (오디오에서 2패스는 예산만 축나므로 돌지 않는다 — 진짜로 막힌 모델은 다시 불러도 막혀 있다.)
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < order.length; i++) {
      const model = order[i];
      const remaining = deadline - Date.now();
      const minNeed = audioIn ? 4000 : 6000;
      if (remaining < minNeed) {
        if (pass === 0) tries.push({ model, status: 0, message: '건너뜀(남은 시간 부족)' });
        break;
      }
      const isLast = i === order.length - 1;
      /* ☁️ 26초 예산을 한 모델이 다 쓰지 않게 — 뒤 모델 몫(6초)을 떼어 두고, 남은 시간의 1/3 까지만 첫 토큰을 기다린다.
         (429 는 0.1~0.3초에 돌아오므로 실제로는 이 상한에 닿기 전에 다음 모델로 넘어간다) */
      const capBase = audioIn
        ? AUDIO_ATTEMPT_MS
        : ((prompt && prompt.longForm) ? TEXT_LONG_ATTEMPT_MS : TEXT_ATTEMPT_MS);
      const reserve = audioIn
        ? AUDIO_TAIL_RESERVE_MS
        : Math.max(6000, Number(prompt && prompt.reserveMs) || 0);
  const cap = isLast ? remaining : Math.min(capBase, Math.max(6000, remaining - reserve));
      const attemptDeadline = Date.now() + Math.max(6000, cap);
      /* 텍스트: 1번 모델은 정해진 9초(품질 모델을 살린다), 그 뒤 모델은 남은 예산의 1/3(최소 3.5초) — 모델이 멈춰도 3~4개는 순회한다.
         오디오: 고정 9초(소리를 듣는 모델이 뒤에 있어 앞 모델이 예산을 먹으면 안 된다). */
      const firstTokenMs = audioIn
        ? AUDIO_FIRST_TOKEN_MS
        : (i === 0
          ? ((prompt && prompt.longForm) ? LONG_FIRST_TOKEN_MS : FIRST_TOKEN_MS)
          : Math.min((prompt && prompt.longForm) ? LONG_FIRST_TOKEN_MS : FIRST_TOKEN_MS, Math.max(3500, Math.round(remaining / 3))));
      const attemptT0 = Date.now();
      try {
        /* 🔑 같은 모델을 키 1순위부터 — 429/키무효면 다음 키로 바로 넘어간다(값은 안 찍고 순번만 기록). */
        let out = null;
        let keyErr = null;
        for (let ki = 0; ki < keys.length; ki++) {
          try {
            /* 텍스트는 첫 토큰이 온 뒤 본문을 '전체 데드라인'까지 받는다 — 긴 글이 중간에 잘리지 않게(오디오는 기존대로). */
            out = await callModel(model, prompt, attemptDeadline, undefined, firstTokenMs, audioIn ? null : deadline, keys[ki]);
            if (ki > 0) out.keySlot = ki + 1;   /* 2순위 키가 답했음 — 응답에 순번만 남긴다 */
            break;
          } catch (e) {
            keyErr = e;
            if (!keyRotatable(e) || ki === keys.length - 1 || attemptDeadline - Date.now() < 4000) throw e;
            tries.push({
              model, pass: pass + 1, keySlot: ki + 1, status: e.status || 0, code: e.code || undefined,
              ms: Date.now() - attemptT0, message: '키 ' + (ki + 1) + ' 한도/무효 → 키 ' + (ki + 2) + ' 로: ' + String(e.message || '').slice(0, 120),
            });
          }
        }
        if (!out) throw keyErr || new Error('no_key');
        if (model === PRIMARY_MODEL) primaryDownUntil = 0;
        attempts.push({ model, pass: pass + 1, status: 200, ms: Date.now() - attemptT0, keySlot: out.keySlot || 1 });
        return { ...out, tries, attempts, fellBack: model !== PRIMARY_MODEL };
      } catch (err) {
        const downish = err.status === 503 || err.status === 429 || err.noFirstToken;
        attempts.push({ model, pass: pass + 1, status: err.status || 0, code: err.code || undefined, ms: Date.now() - attemptT0 });
        tries.push({
          model,
          pass: pass + 1,
          status: err.status || 0,
          code: err.code || undefined,
          ms: Date.now() - attemptT0,
          message: String(err.message || '').slice(0, 200),
          quotaId: err.quotaId || undefined,
          retryDelaySec: err.retryDelaySec || undefined,
        });
        if (err.code === 'location_blocked' && !locRetry && deadline - Date.now() > 12000) {
          await sleep(900);
          const again = await generate(prompt, deadline, true);
          return Object.assign(again, { attempts: attempts.concat(again.attempts || []) });
        }
        if (err.retryable === false && err.code !== 'model_gone') throw Object.assign(err, { tries, attempts });
        if (model === PRIMARY_MODEL && downish) primaryDownUntil = Date.now() + PRIMARY_COOLDOWN_MS;
        /* 429(한도)는 쉬어도 바로 안 풀린다 → 기다리지 않고 바로 다음 모델(2026-12-07).
           503·타임아웃만 짧게 쉬어 순간 혼집을 피한다. */
        if (err.status !== 429 && i < order.length - 1) await sleep(120);
      }
    }
    const real = tries.filter((t) => t.code !== 'model_gone');
    const transient = real.some((t) => t.status === 503 || t.status === 504 || t.status === 0);
    const quotaOnly = real.length > 0 && real.every((t) => t.status === 429);
    if (pass === 0 && !audioIn && transient && !quotaOnly && deadline - Date.now() > 12000) {
      await sleep(700);
      continue;
    }
    break;
  }
  const realTries = tries.filter((t) => t.code !== 'model_gone');
  const quotaHit = realTries.length > 0 && realTries.every((t) => t.status === 429);
  const locHit = realTries.length > 0 && realTries.every((t) => t.code === 'location_blocked');
  const e = new Error(locHit
    ? '일시적 Google 리전 차단 — 잠시 후 다시 눌러 주세요'
    : (quotaHit ? '무료 티어 하루 요청 한도를 다 썼습니다.' : '모든 모델이 응답하지 않았습니다.'));
  e.status = locHit ? 503 : (quotaHit ? 429 : 503);
  e.code = locHit ? 'location_blocked' : (quotaHit ? 'quota_exceeded' : 'all_models_busy');
  e.tries = tries;
  e.attempts = attempts;
  e.retryDelaySec = tries.reduce((a, t) => (t.retryDelaySec ? Math.min(a || 1e9, t.retryDelaySec) : a), null);
  e.quotaId = (tries.find((t) => t.quotaId) || {}).quotaId || null;
  throw e;
}

/* ---------------------------------------------------------------- 🔍 오늘의 추천 후보 (생활·수익 5개 카테고리) */

function kstYmd(){
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}
function kstDayName(){
  return ['일', '월', '화', '수', '목', '금', '토'][new Date(Date.now() + 9 * 3600 * 1000).getUTCDay()];
}
function parseJsonArray(text){
  const t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  const asArr = (x) => {
    try {
      const j = JSON.parse(x);
      if (Array.isArray(j)) return j;
      if (j && Array.isArray(j.items)) return j.items;
      if (j && Array.isArray(j.candidates)) return j.candidates;
      return null;
    } catch (_) { return null; }
  };
  let j = asArr(t);
  if (j) return j;
  const a = t.indexOf('['), b = t.lastIndexOf(']');
  if (a >= 0 && b > a) { j = asArr(t.slice(a, b + 1)); if (j) return j; }
  const o = extractJson(t);
  if (o) {
    if (Array.isArray(o)) return o;
    if (Array.isArray(o.items)) return o.items;
  }
  return null;
}
function normTopicItems(list, max){
  const n = Math.min(6, Math.max(1, Number(max) || 5));
  /* 같은 사건을 두 번 담은 후보는 하나만 — 앞 12자가 같으면 중복으로 본다 */
  const seen = [];
  const rows = arr(list, n * 2).filter((x) => {
    const key = s(x && x.title, 80).replace(/[\s\[\]()·,.'"~-]/g, '').slice(0, 12);
    if (!key) return false;
    if (seen.indexOf(key) > -1) return false;
    seen.push(key);
    return true;
  });
  return rows
    .map((x) => ({
      title: s(x && x.title, 70),
      subtitle: s(x && x.subtitle, 110),
      whyNow: s(x && x.whyNow, 180),
      keywords: arr(x && x.keywords, 6).map((k) => s(k, 30)).filter(Boolean),
      points: arr(x && x.points, 5).map((k) => s(k, 130)).filter(Boolean),
      toneHint: s(x && x.toneHint, 60),
      sourceNo: Number(x && x.sourceNo) || 0,
    }))
    .filter((x) => x.title)
    .slice(0, n);
}
function groundingSources(g){
  const chunks = g && Array.isArray(g.groundingChunks) ? g.groundingChunks : [];
  const out = [];
  chunks.forEach((c) => {
    const w = (c && c.web) || null;
    if (!w) return;
    const uri = s(w.uri, 400);
    if (!uri || out.some((x) => x.uri === uri)) return;
    out.push({ title: s(w.title, 120) || uri, uri });
  });
  return out.slice(0, 8);
}

/* 🟢 네이버 블로그 후보 — PC 검색(blog 탭)은 서버에서 읽히고, 모바일(m.)은 봇 차단이 잦다.
   결과 카드에는 제목·블로그명·요약 스니펫·글 주소만 담는다(문장은 글 쓸 때 참고 자료로만 쓰고 베끼지 않는다). */
const BLOG_SEARCH_Q = {
  econ: '연말정산 환급금 금리 대출 재테크',
  stockbook: '주식 투자 책 정리 매매법 진입 기준 손절',
  daily: '일상 에세이 주말 일상',
  book: '신간 책 추천 서평',
  travel: '주말 나들잇감 국내여행 아이와',
  life: '정부 지원금 신청 기간 생활정보 연말정산 건강검진 일정',
  shopping: '생활용품 가격 비교 추천 육아용품',
  deals: '특가 할인 숙소 가전',
  revu: '내돈내산 후기 리뷰',
};
const NAVER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
function spanText(m){
  if (!m) return '';
  return htmlUnesc(String(m[1] || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}
function parseNaverBlogSearch(html){
  const blocks = String(html || '').split('data-template-id="ugcItem"').slice(1);
  const out = [];
  const seen = {};
  blocks.forEach((b) => {
    const um = /href="(https:\/\/blog\.naver\.com\/[A-Za-z0-9_\-]+\/\d+)"/.exec(b);
    if (!um) return;
    const url = um[1];
    if (seen[url]) return;
    seen[url] = 1;
    const title = spanText(/class="sds-comps-text[^"]*text-type-headline1[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(b));
    if (!title) return;
    const snippet = spanText(/class="sds-comps-text[^"]*text-type-body1[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(b));
    let blogName = spanText(/class="sds-comps-text[^"]*profile-info-title-text[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(b));
    if (!blogName){
      const pm = /class="sds-comps-profile-info-title-text[\s\S]{0,600}?<span[^>]*>([^<]{1,40})<\/span>/i.exec(b);
      blogName = spanText(pm);
    }
    const time = spanText(/class="sds-comps-text[^"]*profile-info-subtext[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(b))
      || (/(\d{4}\.\s?\d{1,2}\.\s?\d{1,2}\.?)/.exec(b) || [])[1] || '';
    const idm = /blog\.naver\.com\/([A-Za-z0-9_\-]+)\/\d+/.exec(url);
    out.push({
      title: s(title, 90),
      subtitle: [s(blogName, 30) || (idm ? idm[1] : ''), s(time, 20)].filter(Boolean).join(' · '),
      whyNow: s(snippet.replace(/\.\.\.\s*$/, '') + (snippet ? '…' : ''), 220),
      keywords: [],
      points: [],
      meta: s(time, 20),
      link: url,
      blogName: s(blogName, 30) || (idm ? idm[1] : ''),
      source: 'naver_blog',
      srcLabel: '🟢 네이버 블로그',
      grounded: true,
    });
  });
  return out;
}
async function fetchNaverBlogSearch(query, max){
  const q = s(query, 80) || '오늘 인기 블로그';
  const url = 'https://search.naver.com/search.naver?ssc=tab.blog.all&sm=tab_jum&query=' + encodeURIComponent(q);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 11000);
  let html = '';
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': NAVER_UA, 'Accept-Language': 'ko-KR,ko;q=0.9', Accept: 'text/html,application/xhtml+xml' },
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    html = await r.text();
  } finally {
    clearTimeout(timer);
  }
  const items = parseNaverBlogSearch(html);
  if (!items.length) {
    const e = new Error('네이버 블로그 검색 결과를 읽지 못했습니다(차단 또는 화면 형식 변경).');
    e.code = 'blog_search_empty';
    throw e;
  }
  return items.slice(0, Math.max(3, Math.min(8, Number(max) || 6)));
}

/* 엔티티만 풀고 줄바꿈은 살린다(문단 구조가 모델에 그대로 전달되게) */
function decodeEntitiesKeepLines(v){
  return String(v == null ? '' : v)
    .replace(/&nbsp;/g, ' ')
    .replace(/&middot;/g, '·').replace(/&hellip;/g, '…').replace(/&ldquo;/g, '“').replace(/&rdquo;/g, '”').replace(/&lsquo;/g, '‘').replace(/&rsquo;/g, '’')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/gi, "'").replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+;)/gi, (_m, h) => String.fromCharCode(parseInt(h.replace(';', ''), 16)))
    .replace(/&#(\d+);/g, (_m, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&amp;/g, '&');
}

/* 📄 원문 딥 리서치 — 카드의 글 주소를 서버가 직접 읽어 실제 본문(팩트·수치)을 참고 자료로 넘긴다.
   · 네이버 블로그는 모바일 PostView 파서, 뉴스·티스토리는 article/본문 문단 파서를 쓴다.
   · 저작권: 문장을 그대로 옮겨 쓰지 말고 팩트·수치·흐름만 재구성하라고 프롬프트가 지시한다. */
async function handleDeepFetch(res, body){
  const url = s(body && body.url, 800);
  if (!/^https?:\/\//i.test(url)) {
    return send(res, 400, { ok: false, action: 'deep_fetch', reason: 'bad_url', message: '읽을 글 주소(http…)가 필요합니다.' });
  }
  const started = Date.now();
  try {
    const r = await readBloggerSource(url);
    return send(res, 200, {
      ok: true,
      action: 'deep_fetch',
      url,
      finalUrl: r.finalUrl,
      title: decodeEntitiesKeepLines(r.title),
      author: decodeEntitiesKeepLines(r.author || ''),
      chars: r.chars,
      text: decodeEntitiesKeepLines(r.text),
      converted: r.converted,
      elapsedMs: Date.now() - started,
    });
  } catch (e) {
    const isGNews = /(^|\/\/)news\.google\.com\//i.test(url);
    return send(res, 200, {
      ok: false,
      action: 'deep_fetch',
      url,
      reason: isGNews ? 'google_news_wrapper' : ((e && e.code) || 'fetch_failed'),
      message: isGNews
        ? '구글뉴스 경유 링크라 원문 매체 주소가 숨겨져 본문을 바로 읽지 못했습니다. 후보 카드의 요약으로 쓰거나, 원문 기사 주소를 [참고 자료]에 붙여넣어 주세요.'
        : String((e && e.message) || e).slice(0, 200),
      elapsedMs: Date.now() - started,
    });
  }
}

/* 📰 Google News KR RSS — 무료로 '오늘 실제 기사'를 받아온다(검색 그라운딩 쿼터가 없어도 실시간 근거 확보) */
const NEWS_RSS_Q = {
  econ: '연말정산 OR 기준금리 OR 환율 OR 물가 OR 대출금리 OR 지원금',
  /* 📘 주식·투자(기법·도서) — 투자서·매매법·대가 기사 (2026-12-04) */
  stockbook: '주식 투자 기법 OR 매매법 OR 투자서 OR 책',
  /* ☕ 일상 — 고정 키워드 없이 사용자가 쓴 한 줄에서 뽑은 검색어만 쓴다('' = query 그대로) */
  daily: '',
  book: '신간 OR 베스트셀러 OR 책 추천 OR 서점',
  travel: '주말 나들이 OR 국내여행 OR 축제 OR 눈꽃 OR 온천 OR 가볼만한곳',
  /* 📰 생활정보 — 지원금·일정·축제·검진·살림 (2026-12-03) */
  life: '지원금 OR 신청기간 OR 정부지원 OR 축제 OR 행사일정 OR 연말정산 OR 건강검진',
  /* 🛍️ 쇼핑 커넥트 — 상품 가격·할인·리뷰 */
  shopping: '가격비교 OR 할인 OR 신제품 OR 리뷰',
  deals: '특가 OR 할인 OR 숙소 특가 OR 프로모션',
  revu: '체험단 OR 내돈내산 OR 리뷰',
  /* ⚡ 긴급 이슈 — 고정 키워드 없이 사용자가 넣은 주제만 검색어로 쓴다('' = query 그대로) */
  issue: '',
};
function rssText(v){
  return String(v == null ? '' : v)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}
function rssField(item, tag){
  const m = new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>').exec(item);
  return m ? rssText(m[1]) : '';
}
async function fetchNewsRss(catKey, query, max){
  const hasBase = Object.prototype.hasOwnProperty.call(NEWS_RSS_Q, catKey);
  if (!hasBase) return [];
  const base = NEWS_RSS_Q[catKey];
  const q = encodeURIComponent([query, base].filter(Boolean).join(' '));
  if (!q) return [];
  const url = `https://news.google.com/rss/search?q=${q}&hl=ko&gl=KR&ceid=KR:ko`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  let xml = '';
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; foxsignal-studio/1.0)', Accept: 'application/rss+xml,text/xml' }, signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    xml = await r.text();
  } finally {
    clearTimeout(timer);
  }
  const raw = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  const now = Date.now();
  const out = [];
  raw.forEach((it) => {
    const rawTitle = rssField(it, 'title');
    const link = rssField(it, 'link');
    const pub = rssField(it, 'pubDate');
    const src = rssField(it, 'source');
    if (!rawTitle) return;
    const ts = pub ? Date.parse(pub) : NaN;
    /* 최근 5일 안 것만 — 오래된 기사로 '오늘'을 꾸미지 않는다 */
    if (Number.isFinite(ts) && now - ts > 5 * 24 * 3600 * 1000) return;
    const parts = rawTitle.split(' - ');
    const media = src || (parts.length > 1 ? parts[parts.length - 1] : '');
    const title = (parts.length > 1 ? parts.slice(0, -1).join(' - ') : rawTitle).slice(0, 120);
    if (!title) return;
    if (out.some((x) => x.title === title)) return;
    out.push({
      title,
      media: s(media, 40),
      link: /^https?:\/\//.test(link) ? link.slice(0, 400) : '',
      date: pub ? new Date(ts).toISOString().slice(0, 16).replace('T', ' ') + 'Z' : '',
    });
  });
  return out.slice(0, Math.min(10, Math.max(4, Number(max) || 8)));
}

/**
 * GET ?action=news-rss&category=life&q=아기 치약&n=6 → 오늘 구글뉴스 KR 기사 제목·링크.
 *  · Gemini 키가 없어도/무료 한도가 떨어져도 동작한다(폭스 컴퍼니 🔎 후보 탐색 기사 후보의 실측 폴백).
 *  · 원문 본문은 읽지 않는다 — 제목·언론사·시각·키자만 그대로 돌려준다.
 */
/* 📰 기사 후보 실측 폴바 — Gemini 없이 구글뉴스 KR RSS 제목·링크
   · 구글뉴스는 넓은 OR 검색어를 주면 오래된 기사를 싸잡아 준다 → 최근 것만 날짜로 걸러낸다.
   · 키워드가 있으면 그 키워드로 먼저 찾고(when:7d), 없으면 카테고리 기본 검색어로 찾는다. */
const RSS_FALLBACK_Q = {
  econ: '경제 OR 재테크 OR 금리 OR 물가 OR 연말정산',
  stockbook: '주식 투자서 OR 매매법 OR 투자 기법 OR 주식 책',
  life: '지원금 OR 생활정보 OR 건강검진 OR 행사일정 OR 축제',
  book: '신간 OR 베스트셀러 OR 책',
  travel: '국내여행 OR 나들이 OR 축제 OR 숙소',
  shopping: '신제품 OR 할인 OR 가격',
  deals: '특가 OR 할인 OR 프로모션',
  revu: '리뷰 OR 후기 OR 체험단',
  daily: '화제 OR 일상 OR 공감',
};
async function googleNewsRssItems(q, max) {
  const url = 'https://news.google.com/rss/search?q=' + encodeURIComponent(q) + '&hl=ko&gl=KR&ceid=KR:ko';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  let xml = '';
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; foxsignal-studio/1.0)', Accept: 'application/rss+xml,text/xml' }, signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    xml = await r.text();
  } finally {
    clearTimeout(timer);
  }
  const raw = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  const out = [];
  raw.forEach((it) => {
    const rawTitle = rssField(it, 'title');
    const link = rssField(it, 'link');
    const pub = rssField(it, 'pubDate');
    const src = rssField(it, 'source');
    if (!rawTitle) return;
    const ts = pub ? Date.parse(pub) : NaN;
    const parts = rawTitle.split(' - ');
    const media = src || (parts.length > 1 ? parts[parts.length - 1] : '');
    const title = (parts.length > 1 ? parts.slice(0, -1).join(' - ') : rawTitle).slice(0, 120);
    if (!title) return;
    if (out.some((x) => x.title === title)) return;
    out.push({
      title,
      media: s(media, 40),
      link: /^https?:\/\//.test(link) ? link.slice(0, 400) : '',
      ts: Number.isFinite(ts) ? ts : 0,
      date: Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 16).replace('T', ' ') + 'Z' : '',
    });
  });
  out.sort((a, b) => b.ts - a.ts);
  return out.slice(0, Math.max(3, Math.min(10, Number(max) || 6)));
}

async function handleNewsRss(res, u) {
  const started = Date.now();
  const catKey = s(u.searchParams.get('category'), 16) || 'life';
  const q = s(u.searchParams.get('q'), 80);
  const n = Math.min(8, Math.max(3, num(u.searchParams.get('n'), 6)));
  const base = RSS_FALLBACK_Q[catKey] || RSS_FALLBACK_Q.life;
  const tries = q ? [q + ' when:7d', q, q + ' ' + base] : [base + ' when:3d', base];
  const errors = [];
  let items = [];
  let usedQ = '';
  for (const t of tries) {
    const got = await googleNewsRssItems(t, 8).catch((e) => { errors.push(String((e && e.message) || e).slice(0, 80)); return []; });
    /* 오래된 기사로 '오늘 후보'를 꾸미지 않는다 — 최근 30일 안 것만 */
    const fresh = got.filter((x) => x.ts && Date.now() - x.ts <= 30 * 24 * 3600 * 1000);
    if (fresh.length) { items = fresh; usedQ = t; break; }
    if (got.length && !items.length) { items = got; usedQ = t; }
  }
  const out = items.slice(0, n).map((x) => ({ title: x.title, media: x.media, link: x.link, date: x.date }));
  return send(res, 200, {
    ok: out.length > 0,
    action: 'news-rss',
    category: catKey,
    query: q,
    usedQuery: usedQ,
    date: kstYmd(),
    items: out,
    count: out.length,
    source: 'google_news_rss',
    message: out.length ? '' : ('구글뉴스 RSS에서 기사를 받지 못했습니다' + (errors.length ? ' (' + errors[0] + ')' : '') + ' — 잠시 뒤 다시 시도하거나 🟢 블로그 후보로 골라 주세요.'),
    errors,
    elapsedMs: Date.now() - started,
  });
}

/* ☕ 폭스 일상·에세이 — 사용자가 쓴 한 줄 메모에서 검색어를 뽑아,
   오늘 실제로 보도된 소식 1~2건만 '팩트 대조용'으로 붙인다(2026-11-29).
   · 소식이 없으면 빈 배열 — 억지로 스코어·날짜·인물을 만들지 않는다.
   · 기사 제목만 넘긴다(본문 추측 금지). */
const DAILY_STOP = new Set(('어제 오늘 내일 그제 아침 점심 저녁 밤 낮 새벽 기분 생각 느낌 아쉬움 아쉽다 아쉬워 아쉬웠다 ' +
  '좋다 싫다 우리 나 내 제 저 그 이 것 수 때 좀 너무 정말 진짜 그냥 조금 많이 아이 아이들 가족 집 주말 산책 나들이 ' +
  '일상 이야기 얘기 블로그 글 후기 경험 하루 오후 시간 마음 사람 사람들 그리고 그래서 하지만 근데').split(/\s+/));
/* 너무 넓어서 단독 검색어로는 쓰지 않는 말 — 두 단어를 묶은 검색에는 그대로 쓴다. */
const DAILY_BROAD = new Set(['대한민국', '한국', '우리나라', '정부', '국민', '정치', '경제', '사회', '뉴스']);
/* 한 줄 메모 → 검색어. '축구경기'처럼 뒤에 붙은 말은 줄기('축구')도 함께 만든다. */
function dailyKeywords(topic){
  const raw = String(topic == null ? '' : topic);
  const tokens = [];
  const stems = [];
  raw.replace(/[^0-9A-Za-z가-힣\s]/g, ' ').split(/\s+/).forEach((w0) => {
    let w = String(w0 || '').trim();
    if (!w) return;
    w = w.replace(/(으로|에서|에게|부터|까지|보다|처럼|이랑|하고|한테|은|는|이|가|을|를|에|도|와|과|로|서|며|고)$/, '');
    if (w.length < 2 || w.length > 12) return;
    if (DAILY_STOP.has(w)) return;
    if (tokens.indexOf(w) < 0) tokens.push(w);
    const st = w.replace(/(경기|시합|뉴스|소식|결과|사건|사고|날씨|이슈|경기결과)$/, '');
    if (st && st !== w && st.length >= 2 && !DAILY_STOP.has(st) && stems.indexOf(st) < 0) stems.push(st);
  });
  return { tokens: tokens.slice(0, 4), stems: stems.slice(0, 2) };
}
function dailyFactBlock(items, date){
  if (!items || !items.length) {
    return '[실시간 소식 — 없음]\n- 오늘 확인된 관련 뉴스를 찾지 못했습니다. 날짜·스코어·상대·선수 이름·장소명을 단정하지 말고, 사용자의 메모에 있는 감정과 보편적인 일상 장면만으로 씁니다.\n';
  }
  return '[실시간 확인된 소식 — Google News KR · ' + date + ' 수집 ' + items.length + '건. 이 목록에 적힌 것만 사실로 씁니다]\n'
    + items.map((n, i) => `${i + 1}) ${n.title}${n.media ? ' (' + n.media + ')' : ''}${n.date ? ' · ' + n.date : ''}`).join('\n')
    + '\n- 목록에 없는 스코어·상대팀·선수 이름·날짜·인물을 만들지 않습니다. 제목에 없는 세부(득점자·인터뷰·발언)를 추측하지 않습니다.\n'
    + '- 목록이 사용자의 한 줄 메모(감정·체감)와 어긋나면, 메모의 감정은 살리되 결과·스코어·날짜를 단정하지 않습니다.\n'
    + '- 이 목록은 날짜·사실 확인용이다. 글의 소재로 억지로 끌어오지 말고, 자연스럽게 닿을 때만 한 문장 언급합니다.\n';
}
async function dailyFactSearch(topic){
  const kw = dailyKeywords(topic);
  if (!kw.tokens.length) return { items: [], q: '', err: '' };
  /* 검색어를 좁게 → 넓게. (예: '대한민국 축구경기' → '대한민국 축구' → '축구경기') */
  const variants = [];
  const add = (v) => { v = String(v || '').trim(); if (v && variants.indexOf(v) < 0) variants.push(v); };
  add(kw.tokens.slice(0, 3).join(' '));
  if (kw.stems.length) {
    const withStems = kw.tokens.map((t) => {
      const st = t.replace(/(경기|시합|뉴스|소식|결과|사건|사고|날씨|이슈|경기결과)$/, '');
      return (st && st !== t) ? st : t;
    });
    add(withStems.slice(0, 3).join(' '));
  }
  kw.tokens.concat(kw.stems)
    .filter((t) => t.length >= 3 && !DAILY_STOP.has(t) && !DAILY_BROAD.has(t))
    .sort((a, b) => b.length - a.length)
    .forEach(add);
  const all = kw.tokens.concat(kw.stems);
  const started = Date.now();
  let lastErr = '';
  for (let vi = 0; vi < variants.length; vi++) {
    if (vi > 0 && Date.now() - started > 7000) break;
    let items = [];
    try {
      items = await Promise.race([
        fetchNewsRss('daily', variants[vi], 10),
        new Promise((_, rej) => setTimeout(() => rej(new Error('rss_timeout')), 4500)),
      ]);
    } catch (e) {
      lastErr = String((e && e.message) || e).slice(0, 80);
      continue;
    }
    const scored = [];
    items.forEach((it) => {
      /* 일상 글의 팩트는 '오늘·어제' 맥락 — 3일이 지난 기사는 넣지 않는다. */
      const ts = Date.parse(String(it.date || '').replace(' ', 'T'));
      if (isFinite(ts) && Date.now() - ts > 3 * 24 * 3600 * 1000) return;
      const t = String(it.title || '');
      let hit = 0;
      all.forEach((k) => { if (t.indexOf(k) > -1) hit++; });
      if (hit > 0) scored.push({ title: it.title, media: it.media, link: it.link, date: it.date, hit });
    });
    scored.sort((a, b) => (b.hit - a.hit) || String(b.date).localeCompare(String(a.date)));
    if (scored.length) {
      return { items: scored.slice(0, 2).map((x) => ({ title: x.title, media: x.media, link: x.link, date: x.date })), q: variants[vi], err: '' };
    }
  }
  return { items: [], q: variants[0], err: lastErr };
}
async function handleDailyFacts(res, body){
  const topic = s(body && body.topic, 200);
  if (!topic) return send(res, 400, { ok: false, action: 'daily_facts', reason: 'missing_topic', message: '주제(한 줄 메모)가 필요합니다.' });
  const r = await dailyFactSearch(topic);
  return send(res, 200, {
    ok: true, action: 'daily_facts', topic, query: r.q, items: r.items,
    source: r.items.length ? 'google_news_rss' : '', err: r.err || undefined, date: kstYmd(),
  });
}

/* ---------------------------------------------------------------- ✍️ 1클릭 일상글 3종 (리뷰 스튜디오)
 * 리뷰 스튜디오는 정적 GitHub Pages 라 서버가 없고, Gemini 키가 비어 있는 경우가 대부분이다.
 * 그래서 이 엔드포인트가 주제 한 줄만 받아 3가지 톤의 일상글을 대신 쓴다.
 * 제품·협찬·광고·주식 문구는 넣지 않고, 사실(점수·상대·날짜·인물)은 dailyFactSearch 가
 * 실제로 받아 온 뉴스 목록 밖으로 나가지 않게 한다. */
const DAILY3_TONES = [
  { tone: '① 담백한 생활 기록', guide: '있었던 일을 시간 순서대로 담담하게. 형용사·감탄을 줄이고 마지막은 짧은 문장 하나로 닫는다.' },
  { tone: '② 유쾌·공감 토크', guide: '혼잣말·대화체로 가볍게. 웃긴 디테일 하나를 크게 살리고 읽는 사람이 "나도 그래" 할 지점을 남긴다.' },
  { tone: '③ 따뜻한 감성 에세이', guide: '장면 하나를 천천히 비추고 작은 마음·깨달음으로 닫는다. 폼 잡은 문학체가 아니라 담담한 1인칭.' },
];
const DAILY3_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          tone: { type: 'string', description: '① 담백한 생활 기록 / ② 유쾌·공감 토크 / ③ 따뜻한 감성 에세이 중 하나' },
          title: { type: 'string', description: '제목 1줄, 12~28자, 따옴표·이모지 없이' },
          body: { type: 'string', description: '본문 4문단, 공백 포함 350~600자(문단마다 90~150자), 문단 사이 빈 줄 하나' },
        },
        required: ['tone', 'title', 'body'],
      },
    },
  },
  required: ['items'],
};

function daily3ToneLabel(raw, idx) {
  const t = s(raw, 40);
  if (/유쾌|톡|대화|웃/.test(t)) return DAILY3_TONES[1].tone;
  if (/감성|에세이|따뜻|여운/.test(t)) return DAILY3_TONES[2].tone;
  if (/담백|기록|생활|사실/.test(t)) return DAILY3_TONES[0].tone;
  return DAILY3_TONES[Math.min(idx, DAILY3_TONES.length - 1)].tone;
}
function normDaily3(parsed) {
  let list = [];
  if (Array.isArray(parsed)) list = parsed;
  else if (parsed && Array.isArray(parsed.items)) list = parsed.items;
  else if (parsed && Array.isArray(parsed.posts)) list = parsed.posts;
  const out = [];
  for (let i = 0; i < list.length && out.length < 3; i++) {
    const it = list[i] || {};
    const title = s(it.title, 80)
      .replace(/^(제목|title)\s*[:：]\s*/i, '')
      .replace(/^["'「『\[]+/, '')
      .replace(/["'」』\]]+$/, '')
      .trim();
    let bodyText = String(it.body || it.text || '')
      .replace(/\r/g, '')
      .replace(/^(본문|body)\s*[:：]\s*/i, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (bodyText.length < 80) continue;
    if (bodyText.length > 1400) bodyText = bodyText.slice(0, 1400);
    const text = (title ? title + '\n\n' : '') + bodyText;
    out.push({ tone: daily3ToneLabel(it.tone, out.length), title, body: bodyText, chars: text.length });
  }
  return out;
}

async function handleDaily3Tones(res, body, keyConfigured) {
  const topic = s(body.topic || body.q, 240);
  if (!topic) {
    return send(res, 400, {
      ok: false, action: 'daily_3tones', reason: 'missing_topic',
      message: '주제(한 줄 메모)를 넣어 주세요. 예) 어제 대한민국 축구경기 져서 아쉬움',
    });
  }
  if (!keyConfigured) return send(res, 503, Object.assign(noKeyBody(), { action: 'daily_3tones' }));

  const started = Date.now();
  const deadline = started + DEADLINE_MS;   /* ☁️ 워커 30초 벽 — RSS 수색에 쓴 시간도 이 예산 안에 포함된다 */
  let facts = { items: [], q: '', err: '' };
  try {
    facts = await dailyFactSearch(topic);
  } catch (_) {
    facts = { items: [], q: '', err: 'rss_error' };
  }

  const prompt = {
    system: [
      '너는 경기 화성 동탄에 사는 40대 직장인이자 초등 아이 둘 아빠의 블로그 대필 작가다.',
      '이 사람은 홍보가 아니라 블로그 활성도 때문에 짧은 일상글을 올린다.',
      '그 사람이 직접 쓴 것처럼 1인칭 구어에 가깝게, 담백하게 쓴다.',
      '확인되지 않은 사실(점수·상대팀·사람 이름·날짜·금액·인용)을 만들지 않는다.',
    ].join(' '),
    user: [
      '[주제·상황] ' + topic,
      '',
      dailyFactBlock(facts.items, kstYmd()),
      '- 위 소식 목록은 날짜·결과 확인용이다. 목록 문장을 그대로 옮기거나 기사를 요약하지 말고, 자연스럽게 닿을 때만 한 문장 언급한다(안 써도 된다).',
      '[요구]',
      '위 주제로 네이버 블로그에 올릴 일상글 3편을 쓴다. 톤은 아래 3가지로 한 편씩, 이 순서대로.',
      DAILY3_TONES.map((t, i) => (i + 1) + ') ' + t.tone + ' — ' + t.guide).join('\n'),
      '- 화자는 1인칭. 40대 직장인·아빠이고 초등 아이 둘이 있다(필요할 때만 배경으로 한 줄).',
      '- 각 글: 제목 1줄(12~28자, 낚시성 표현 금지, 따옴표 없이) + 본문 4문단.',
      '- 본문은 공백 포함 350~600자다. 문단마다 90~150자씩, 4문단을 채운다. 350자에 못 미치는 짧은 글은 다시 쓴다.',
      '- 마무리 한 줄을 따로 다섯 번째 문단으로 빼지 말고 마지막 문단 안에 넣는다.',
      '- 문단 사이는 빈 줄 하나. 소제목·이모지·해시태그·인사말("안녕하세요")·마무리 인사 금지.',
      '- 제품 추천·구매 링크·협찬·광고 문구, 주식·재테크 이야기는 한 줄도 넣지 않는다.',
      '- 팩트 목록에 없는 점수·상대팀·선수 이름·날짜·장소·발언을 만들지 않는다. 목록과 메모가 어긋나면 메모의 감정만 살린다.',
      '- 상투어 금지: "바쁜 일상 속에서", "소중한 하루", "잊지 못할", "감사함을 느꼈다", "~한 하루가 되었다", "되돌아보게 된다".',
      '- 세 글이 같은 사건을 같은 말로 반복하지 않게, 시작 문장과 장면을 서로 다르게 잡는다.',
    ].join('\n'),
    schema: DAILY3_SCHEMA,
    temperature: 0.95,
    maxTokens: 2600,
  };

  let out;
  try {
    out = await generate(prompt, deadline);
  } catch (err) {
    const status = err.status === 400 ? 400 : 200;
    const hours = err.retryDelaySec ? Math.round(err.retryDelaySec / 360) / 10 : null;
    const message =
      err.code === 'quota_exceeded'
        ? 'Gemini 무료 티어의 모델별 하루 요청 한도를 다 썼습니다. ' +
          (hours ? `약 ${hours}시간 뒤에 자동으로 풀립니다. ` : '') +
          '잠시 뒤 다시 누르거나 [🔄 다른 소재로 다시]로 미리 써 둔 소재를 쓰세요.'
        : err.status === 504
          ? 'Gemini 응답이 시간 안에 오지 않았습니다. 잠시 뒤 다시 눌러 주세요.'
          : err.code === 'all_models_busy'
            ? 'Gemini 모델이 지금 몰려서 응답하지 않았습니다. 1~2분 뒤 다시 눌러 주세요.'
            : `Gemini 호출 실패: ${String(err.message || '').slice(0, 200)}`;
    return send(res, status, {
      ok: false, action: 'daily_3tones', reason: err.code || (err.status === 504 ? 'timeout' : 'gemini_unavailable'),
      message, keyConfigured: true, model: PRIMARY_MODEL,
      quota: err.code === 'quota_exceeded' ? { quotaId: err.quotaId, retryDelaySec: err.retryDelaySec } : undefined,
      tries: err.tries || [],
    });
  }

  const parsed = extractJson(out.text);
  const items = normDaily3(parsed || {});
  const notes = [];
  /* 📏 분량 보강 — 350자에 못 미치는 편만 같은 톤·장면 그대로 한 번 더 늘려 쓴다(시간이 남을 때만). */
  const short = items.map((x, i) => ({ i, x })).filter((o) => o.x.body.length < 340);
  if (short.length && short.length <= 3 && deadline - Date.now() > 14000) {
    const fixPrompt = {
      system: prompt.system,
      user: [
        '[주제·상황] ' + topic,
        '',
        dailyFactBlock(facts.items, kstYmd()),
        '[할 일]',
        '아래 글은 분량이 모자란다. 같은 톤·같은 장면·같은 화자를 그대로 두고 본문만 4문단·공백 포함 350~600자로 늘려 다시 쓴다.',
        '새 사건·인물·점수·날짜·수치를 만들지 않는다. 문장을 늘이지 않고 장면과 감정을 한 겹 더 쌓는다.',
        '- 상투어 금지: "바쁜 일상 속에서", "소중한 하루", "잘 지내고 계시죠", "감사함을 느꼈다", "~한 하루가 되었다".',
        short.map((o, k) => `\n[${k + 1}] 톤: ${o.x.tone}\n제목: ${o.x.title}\n본문:\n${o.x.body}`).join('\n'),
      ].join('\n'),
      schema: DAILY3_SCHEMA,
      temperature: 0.8,
      maxTokens: 2600,
      fastFirst: true,
    };
    try {
      const out2 = await generate(fixPrompt, deadline);
      const fixed = normDaily3(extractJson(out2.text) || {});
      let grew = 0;
      short.forEach((o, k) => {
        const f = fixed[k];
        if (f && f.body.length > o.x.body.length) {
          items[o.i] = { tone: o.x.tone, title: o.x.title || f.title, body: f.body, chars: o.x.title.length + 2 + f.body.length };
          grew++;
        }
      });
      if (grew) notes.push('분량이 짧은 ' + grew + '편을 같은 톤으로 늘려 썼습니다.');
    } catch (_) {
      notes.push('분량 보강을 한 번 시도했지만 응답이 없어 처음 글 그대로 돌려줍니다.');
    }
  }
  if (items.length < 3) notes.push('3편을 다 받지 못했습니다(받은 편수 ' + items.length + ').');
  if (out.finish === 'MAX_TOKENS') notes.push('출력이 토큰 한도에 걸려 잘렸습니다.');
  if (out.fellBack) notes.push(`${PRIMARY_MODEL} 이 응답하지 않아 ${out.model} 이 대신 작성했습니다.`);
  notes.push(facts.items.length
    ? `실시간 소식 ${facts.items.length}건을 사실 대조에 넣었습니다 — 목록에 없는 결과·점수는 쓰지 않았습니다.`
    : '오늘 확인된 실시간 소식이 없어 날짜·결과를 단정하지 않고 썼습니다.');

  if (!items.length) {
    return send(res, 200, {
      ok: false, action: 'daily_3tones', reason: 'empty_result',
      message: '글을 받지 못했습니다(형식 오류). 잠시 뒤 다시 눌러 주세요.',
      model: out.model, elapsedMs: Date.now() - started, notes, tries: out.tries,
      __raw: String(out.text || '').slice(0, 4000),
    });
  }

  return send(res, 200, {
    ok: true, action: 'daily_3tones', topic, items,
    model: out.model, primaryModel: PRIMARY_MODEL, fellBack: !!out.fellBack,
    elapsedMs: Date.now() - started, finishReason: out.finish,
    dailyFacts: facts.items, date: kstYmd(), notes, tries: out.tries,
  });
}

/* ------------------------------------------------------------------ 🛍️ 쇼핑 커넥트 실측 검색 */

/* 인기 쇼핑 카테고리 — 누르면 그 키워드로 실제 검색한다(값은 검색어일 뿐, 결과는 실측). */
const SHOP_POPULAR = [
  { key: 'baby-toothpaste', label: '아기 치약', q: '아기 치약' },
  { key: 'banchan', label: '반찬 배달', q: '반찬 배달' },
  { key: 'baby-wash', label: '아기 바디워시', q: '아기 바디워시' },
  { key: 'humidifier', label: '가습기', q: '가습기' },
  { key: 'winter-blanket', label: '겨울 이불', q: '겨울 이불' },
  { key: 'airfryer', label: '에어프라이어', q: '에어프라이어' },
  { key: 'vacuum', label: '무선청소기', q: '무선청소기' },
  { key: 'lunchbox', label: '초등 도시락통', q: '초등 도시락통' },
];

/**
 * POST { action:'shopping-search', q?, limit? } → 실제 판매 중인 상품 4~6개.
 *  · 에누리 가격비교 실측(상품명·최저가·판매처·공식 썸네일·상품 링크). 가짜 상품·가격 0건.
 *  · Gemini 키와 무관하게 동작한다(키 없어도 200).
 */
async function handleShoppingSearch(res, body){
  const qRaw = body && (body.q || body.query || body.keyword);
  const q = s(qRaw, PRODUCT_URL_RE.test(String(qRaw || '').trim()) ? 600 : 60).replace(/\s+/g, ' ').trim();
  if (!q) {
    return send(res, 400, {
      ok: false, action: 'shopping-search', reason: 'missing_query',
      message: '찾을 상품을 넣어 주세요(예: 아기 치약, 반찬 배달, 가습기).',
      popular: SHOP_POPULAR,
    });
  }
  const limit = Math.min(PRODUCT_IMG_MAX, Math.max(4, Math.trunc(num(body && body.limit, 6))));
  const started = Date.now();
  /* URL 을 넣으면 그 상품 페이지의 공식 대표 사진을 먼저 본다(네이버 차단 시 상품명 폴백). */
  if (PRODUCT_URL_RE.test(q)) {
    const pu = await officialProductImages(q, limit);
    const pitems = (pu.items || pu.photos || []).slice(0, limit).map((x) => ({
      name: x.name || x.title || '',
      price: x.price || null,
      priceText: x.priceText || '',
      listPrice: x.listPrice || null,
      seller: x.seller || '',
      delivery: x.delivery || '',
      image: x.image || '',
      url: x.page || x.url || '',
      buyUrl: '',
      mallCount: x.mallCount || 0,
      rating: x.rating == null ? null : x.rating,
      reviewCount: x.reviewCount == null ? null : x.reviewCount,
      priceVerified: false,
    }));
    return send(res, 200, {
      ok: !!pitems.length,
      action: 'shopping-search',
      q,
      url: pu.url || q,
      mode: 'url',
      items: pitems,
      count: pitems.length,
      total: pitems.length,
      source: (pu.sources && pu.sources[0] && pu.sources[0].key) || 'official',
      sourceName: (pu.sources && pu.sources[0] && pu.sources[0].label) || '공식 상품 페이지',
      popular: SHOP_POPULAR,
      message: pu.message || '',
      notes: pu.notes || [],
      note: pu.ok ? '페이지의 상품 대표 이미지입니다. 저장해 쓸 때 출처(판매처)를 밝혀 주세요.' : '',
      fetchedAt: new Date().toISOString(),
      elapsedMs: Date.now() - started,
    });
  }
  let out;
  try {
    out = await SHOP.searchEnuri(q, limit, true);
  } catch (e) {
    out = { ok: false, reason: 'internal_error', items: [], source: 'enuri', message: '상품을 찾지 못했습니다: ' + String((e && e.message) || e).slice(0, 120) };
  }
  const items = (out.items || []).slice(0, limit).map((x) => ({
    name: x.name,
    price: x.price,
    priceText: x.price ? Number(x.price).toLocaleString('ko-KR') + '원' : '',
    listPrice: x.listPrice || null,
    seller: x.seller || '',
    delivery: x.delivery || '',
    image: x.image || '',
    url: x.url || '',
    buyUrl: x.buyUrl || '',
    mallCount: x.mallCount || 0,
    rating: x.rating == null ? null : x.rating,
    reviewCount: x.reviewCount == null ? null : x.reviewCount,
    priceVerified: !!x.priceVerified,
  }));
  return send(res, 200, {
    ok: !!out.ok && items.length > 0,
    action: 'shopping-search',
    q,
    items,
    count: items.length,
    total: out.total || 0,
    source: out.source || 'enuri',
    sourceName: out.sourceName || '에누리 가격비교',
    popular: SHOP_POPULAR,
    message: items.length ? '' : (out.message || '실제 판매 중인 상품을 찾지 못했습니다. 상품명을 조금 바꿔 보세요.'),
    note: '가격·판매처·이미지는 에누리 가격비교 실측값입니다. 옵션·배송비·쿠폰에 따라 결제 총액이 달라질 수 있습니다.',
    fetchedAt: new Date().toISOString(),
    elapsedMs: Date.now() - started,
  });
}

/**
 * POST { action:'image-search', kind:'book'|'product', q, limit? }
 *  → 도서 표지(알라딘 실측, 실패 시 Open Library) 또는 상품 공식 썸네일(에누리 실측).
 *  · 이미지 저장은 기존 다운로드 프록시(GET ?action=photo-dl&u=…)를 쓴다 — 키 불필요.
 */
async function handleImageSearch(res, body){
  const kind = s(body && body.kind, 12) === 'product' ? 'product' : 'book';
  const qRaw = body && (body.q || body.query || body.keyword);
  const q = s(qRaw, PRODUCT_URL_RE.test(String(qRaw || '').trim()) ? 600 : 60).replace(/\s+/g, ' ').trim();
  if (!q) {
    return send(res, 400, {
      ok: false, action: 'image-search', kind, reason: 'missing_query',
      message: kind === 'book' ? '찾을 책 제목(또는 저자+제목)을 넣어 주세요.' : '찾을 상품명을 넣어 주세요.',
    });
  }
  const limit = Math.min(12, Math.max(4, Math.trunc(num(body && body.limit, kind === 'book' ? 8 : 6))));
  const started = Date.now();
  const notes = [];
  if (kind === 'product') {
    const out = await handleShoppingSearchItems(q, limit).catch((e) => ({ ok: false, items: [], message: String((e && e.message) || e) }));
    return send(res, 200, {
      ok: !!(out.items || []).length,
      action: 'image-search',
      kind,
      q,
      source: 'enuri',
      sourceName: '에누리 가격비교',
      items: (out.items || []).map((x) => ({
        title: x.name, name: x.name, meta: [x.priceText, x.seller].filter(Boolean).join(' · '),
        image: x.image, imageBig: x.image, page: x.url, price: x.price, priceText: x.priceText || '', seller: x.seller,
        source: 'enuri',
      })),
      message: (out.items || []).length ? '' : (out.message || '상품 이미지를 찾지 못했습니다.'),
      note: '상품 이미지는 판매처가 제공한 공식 썸네일입니다. 저장해 블로그에 쓰면 출처(판매처)를 밝혀 주세요.',
      elapsedMs: Date.now() - started,
    });
  }
  let books = [];
  let source = '';
  try {
    books = await SHOP.searchAladin(q, limit);
    if (books.length) source = 'aladin';
  } catch (e) {
    notes.push('알라딘 검색 실패(' + String((e && e.message) || e).slice(0, 60) + ')');
  }
  if (!books.length) {
    try {
      books = await SHOP.searchOpenLibrary(q, limit);
      if (books.length) source = 'openlibrary';
    } catch (e2) {
      notes.push('Open Library 검색 실패(' + String((e2 && e2.message) || e2).slice(0, 60) + ')');
    }
  }
  const items = books.slice(0, limit).map((b) => {
    const img = String(b.image || '');
    const big = img.replace(/\/cover(150|200)\//, '/cover500/');
    return {
      title: b.title,
      meta: [b.authors, b.publisher, b.published, b.price ? Number(b.price).toLocaleString('ko-KR') + '원' : ''].filter(Boolean).join(' · '),
      image: img,
      imageBig: big || img,
      page: b.page || '',
      source: b.source || '',
    };
  });
  return send(res, 200, {
    ok: items.length > 0,
    action: 'image-search',
    kind,
    q,
    source,
    sourceName: source === 'aladin' ? '알라딘' : source === 'openlibrary' ? 'Open Library' : '',
    items,
    message: items.length ? '' : '표지가 있는 책을 찾지 못했습니다. 제목을 조금 바꾸거나 저자를 함께 넣어 보세요.',
    note: source === 'openlibrary'
      ? '알라딘에서 찾지 못해 해외 도서 DB(Open Library) 표지로 대신했습니다.'
      : '표지는 알라딘 상품 페이지의 실제 표지 이미지입니다. 저장해 쓰면 서지 정보(제목·저자·출판사)를 함께 적어 주세요.',
    notes,
    elapsedMs: Date.now() - started,
  });
}

/** 쇼핑 검색 결과만 뽑는 내부 함수(이미지 검색이 재사용). */
async function handleShoppingSearchItems(q, limit){
  const n = Math.min(PRODUCT_IMG_MAX, Math.max(4, limit || 6));
  /* URL 이면 페이지의 공식 대표 이미지(차단 시 상품명 폴백) */
  if (PRODUCT_URL_RE.test(String(q || ''))) {
    const pu = await officialProductImages(q, n);
    const list = (pu.items || pu.photos || []).slice(0, n).map((x) => ({
      name: x.name || x.title || '',
      price: x.price || 0,
      priceText: x.priceText || '',
      seller: x.seller || '',
      image: x.image || '',
      url: x.page || x.url || '',
    }));
    return { ok: !!list.length, items: list, message: pu.message || '', sourceName: '공식 상품 페이지', notes: pu.notes || [] };
  }
  const out = await SHOP.searchEnuri(q, n, true);
  return {
    ok: !!out.ok,
    items: (out.items || []).map((x) => ({
      name: x.name,
      price: x.price,
      priceText: x.price ? Number(x.price).toLocaleString('ko-KR') + '원' : '',
      seller: x.seller || '',
      image: x.image || '',
      url: x.url || '',
    })),
    message: out.message || '',
  };
}

/**
 * POST { action: 'topic_search', category: 'econ'|'book'|'deals'|'revu'|'travel'|'daily'|'stockbook', query? }
 *  → 오늘 날짜 기준 후보 4~5개. Google News KR RSS 로 실제 기사를 먼저 받아 근거로 넣고(source:'google_news_rss'),
 *    RSS 가 실패하면 Google Search 그라운딩 → 검색 없이 순으로 폴백한다(grounded:false, source:'model').
 *  · deals/revu 는 프런트가 data/*.json 실측을 먼저 읽으므로, 여기는 '키워드 추가 서치' 역할도 겸한다.
 */
async function handleTopicSearch(res, body, keyConfigured){
  const catKey = s(body && (body.category || body.cat), 12);
  const cat = lifeCat(catKey);
  if (!cat) {
    return send(res, 400, {
      ok: false,
      action: 'topic_search',
      reason: 'bad_category',
      message: 'category 는 econ / book / deals / revu / life / travel / shopping / daily / stockbook 중 하나여야 합니다.',
    });
  }
  if (!keyConfigured) return send(res, 503, noKeyBody());
  if (process.env.DISABLE_GEMINI === '1') {
    return send(res, 503, { ok: false, reason: 'disabled', message: '이 환경에서는 Gemini 호출이 꺼져 있습니다(DISABLE_GEMINI=1).', keyConfigured: true, model: PRIMARY_MODEL });
  }
  const started = Date.now();
  /* 🔎 검색어 이름을 하나로 고정하지 않는다 — 프런트·외부 호출이 query / q / keyword 중 무엇으로 보내도
     '사용자가 입력한 검색어'를 먼저 쓴다. (2026-12-04: q 로 보내면 카테고리 기본 키워드로 덮여
     '서희파더 빅트레이더…' 대신 '연말정산 주택담보 대출' 6건이 나오던 버그) */
  const query = s(body.query || body.q || body.keyword || body.topic, 80);
  const date = kstYmd();
  const mode = s(body.mode || body.searchMode, 8) === 'blog' ? 'blog' : 'news';
  const notesEarly = [];
  /* 🟢 블로그 후보 모드 — 네이버 블로그 검색 결과를 그대로 카드로 준다(모델 없이 실측). 실패하면 기사 후보로 폴백. */
  if (mode === 'blog') {
    try {
      const bq = query || BLOG_SEARCH_Q[catKey] || cat.label;
      const blogItems = await fetchNaverBlogSearch(bq, 6);
      return send(res, 200, {
        ok: true,
        action: 'topic_search',
        mode: 'blog',
        category: catKey,
        label: cat.label,
        date,
        query: bq,
        grounded: true,
        source: 'naver_blog',
        items: blogItems,
        news: [],
        sources: [],
        model: '',
        notes: ['네이버 블로그 검색 상위 ' + blogItems.length + '건을 실제로 읽었습니다.', '카드를 누르면 그 글 본문을 서버가 직접 읽어 [참고 자료]에 넣습니다.'],
        elapsedMs: Date.now() - started,
      });
    } catch (eBlog) {
      notesEarly.push('블로그 후보를 못 읽었습니다(' + String((eBlog && eBlog.message) || eBlog).slice(0, 90) + ') — 기사 후보로 대신 찾았습니다.');
    }
  }
  /* ① 오늘 실제 기사 — RSS */
  let news = [];
  let rssErr = '';
  try {
    news = await fetchNewsRss(catKey, query, 8);
  } catch (e) {
    rssErr = String((e && e.message) || e).slice(0, 90);
  }
  const newsBlock = news.length
    ? `\n[오늘 실제 기사 — Google News KR RSS · ${date} 수집 ${news.length}건. 이 목록에 있는 것만 소재로 쓴다]\n` +
      news.map((n, i) => `${i + 1}) ${n.title}${n.media ? ' (' + n.media + ')' : ''}${n.date ? ' · ' + n.date : ''}`).join('\n') +
      '\n- 위 제목 중에서만 고른다. 목록에 없는 새 이슈·가격·수치를 지어내지 않는다.\n- 후보마다 근거 기사 번호를 sourceNo 에 적는다(1부터).'
    : '';
  const user = [
    `오늘 날짜: ${date} (${kstDayName()}요일, 한국 시간 KST)`,
    `카테고리: ${cat.label}`,
    `찾을 것: ${cat.search}`,
    query ? `사용자가 준 검색 힌트: ${query}` : '',
    newsBlock,
    news.length ? '' : `\n[주의] 오늘 기사 목록을 못 받았습니다. 확인된 일반 지식 범위에서만 제안하고, 특정 날짜·가격·사건은 쓰지 않는다.`,
    `\n[고르는 기준]\n1) 오늘을 기준으로 "지금" 의미가 있는 것만 — 이미 끝났거나(마감·종료) 시기가 지난 것은 뺄다.\n2) 실제로 확인되는 이름(이슈·책·상품·장소)을 쓴다. 확인이 안 되면 후보에서 빼고 다른 후보를 넣는다.\n3) 4~5개를 고르고, 서로 다른 각도로 만든다(같은 얘기 반복 금지).\n4) 왜 지금 이걸 써야 하는지(whyNow)는 독자가 얻는 것 중심으로 한두 문장.\n5) 확인되지 않은 숫자·가격·날짜·상호는 쓰지 않는다. 모르면 숫자 대신 조건으로 쓴다.`,
    `\n[출력 — JSON 배열만. 설명·인사·코드블록 금지]\n[{"title":"후보 제목(45자 내외)","subtitle":"한 줄 각도(60자 내외)","whyNow":"왜 지금인지 2문장","keywords":["검색 키워드","..."],"points":["글에 넣을 포인트","..."],"toneHint":"어울리는 말투 한 줄","sourceNo":근거 기사 번호(없으면 0)}]`,
    '- title 은 블로그 글 제목이 아니라 소재 제목이다(제목 3안은 본문을 쓰면서 따로 만든다).',
    `- 카테고리 기본 구성: ${cat.structure}`,
    `- 카테고리 기본 말투: ${cat.tone}`,
    '- 배열 길이는 4~5개. 각 항목 keywords 3~5개, points 2~3개.',
  ]
    .filter(Boolean)
    .join('\n');
  const base = {
    system: `너는 한국 생활·수익 블로그의 오늘 소재를 고르는 편집자다. 주어진 기사 목록·검색 결과로 확인된 것만 쓰고, 확인되지 않은 수치·가격·날짜·상호·책 제목을 만들지 않는다. 확신이 없으면 그 후보를 버리고 다른 후보를 넣는다. ${HONESTY}`,
    user,
    maxTokens: 1600,
    temperature: 0.85,
    plain: true,
    fastFirst: true,
  };
  const tries = [];
  const notes = notesEarly.slice();
  let out = null;
  let grounded = false;
  let toolBlocked = '';
  const variants = news.length
    ? [{ tools: null, tag: 'news_rss' }]                     /* RSS 로 실제 기사가 있으면 검색 도구는 안 씨도 된다 */
    : [
        { tools: [{ google_search: {} }], tag: 'google_search' },
        { tools: [{ googleSearch: {} }], tag: 'googleSearch' },
        { tools: null, tag: 'no_tools' },
      ];
  const hardEnd = started + Math.min(DEADLINE_MS, 46000); /* Vercel 60s 안 그늘 — 시도 합계 상한 */
  for (let i = 0; i < variants.length; i++) {
    const v = variants[i];
    const remain = hardEnd - Date.now();
    if (remain < 7000) { tries.push({ model: v.tag, status: 0, message: '건너뜀(남은 시간 부족)' }); continue; }
    const deadline = Date.now() + Math.min(remain, i === 0 ? 20000 : 22000);
    try {
      out = await generate(v.tools ? Object.assign({}, base, { tools: v.tools }) : Object.assign({}, base), deadline);
      grounded = !!(v.tools && out.grounding);
      if (v.tools && !out.grounding) notes.push('모델이 검색 근거(grounding)를 돌려주지 않았습니다 — 모델 지식 기반 제안입니다.');
      break;
    } catch (err) {
      tries.push({ model: v.tag, status: (err && err.status) || 0, message: String((err && err.message) || '').slice(0, 160) });
      out = null;
      /* 검생 도구는 모델과 별도 쿼터다 → 도구 쪽 실패로 포기하지 않고 '검색 없이' 다시 시도한다. */
      if (v.tools) {
        toolBlocked = (err && err.code === 'quota_exceeded') ? '검색 도구(Google Search) 무료 쿼터가 없음' : String((err && err.message) || '').slice(0, 90);
        continue;
      }
      if (err && err.code === 'quota_exceeded') {
        notes.push(toolBlocked ? `검색 도구를 쓸 수 없었습니다(${toolBlocked}).` : '');
      }
      const status = err && err.status === 429 ? 429 : 503;
      const hours = err && err.retryDelaySec ? Math.round(err.retryDelaySec / 360) / 10 : null;
      return send(res, 200, {
        ok: false,
        action: 'topic_search',
        category: catKey,
        label: cat.label,
        reason: err && err.code === 'quota_exceeded' ? 'quota_exceeded' : 'all_models_busy',
        message:
          err && err.code === 'quota_exceeded'
            ? 'Gemini 무료 티어의 모델별 하루 요청 한도를 다 썼습니다.' + (hours ? ` 약 ${hours}시간 뒤 자동으로 풀립니다.` : '')
            : 'Gemini가 지금 답하지 않았습니다(검색 포함 → 미포함 순으로 시도). 1~2분 뒤 다시 눌러 주세요.',
        keyConfigured: true,
        model: PRIMARY_MODEL,
        tries,
        elapsedMs: Date.now() - started,
        status,
      });
    }
  }
  if (toolBlocked && out) {
    notes.push(`이 키로는 Google 검색 그라운딩을 쓸 수 없어(${toolBlocked}) 검색 없이 제안했습니다 — 가격·날짜·제목은 글에 쓰기 전에 다시 확인하세요.`);
  }
  const list = parseJsonArray(out && out.text);
  const items = normTopicItems(list, 5);
  const sources = groundingSources(out && out.grounding);
  if (!items.length) {
    return send(res, 200, {
      ok: false,
      action: 'topic_search',
      category: catKey,
      label: cat.label,
      reason: 'empty_result',
      message: '후보를 JSON 배열로 받지 못했습니다. 한 번 더 누르면 다시 시도합니다.',
      keyConfigured: true,
      model: (out && out.model) || PRIMARY_MODEL,
      grounded,
      newsCount: news.length,
      rssError: rssErr || undefined,
      notes,
      tries,
      elapsedMs: Date.now() - started,
      __raw: String((out && out.text) || '').slice(0, 1500),
    });
  }
  if (sources.length) notes.push(`검색 근거 ${sources.length}건을 함께 붙였습니다.`);
  if (news.length) notes.push(`오늘 Google News 기사 ${news.length}건을 근거로 골랐습니다.`);
  if (rssErr && !news.length) notes.push(`기사 목록을 못 받았습니다(${rssErr}).`);
  const src = news.length ? 'google_news_rss' : grounded ? 'search' : 'model';
  return send(res, 200, {
    ok: true,
    action: 'topic_search',
    mode,
    category: catKey,
    label: cat.label,
    date,
    query,
    grounded: news.length > 0 || grounded,
    source: src,
    items,
    news: news.map((n, i) => ({ no: i + 1, title: n.title, media: n.media, link: n.link, date: n.date })),
    sources,
    model: (out && out.model) || PRIMARY_MODEL,
    primaryModel: PRIMARY_MODEL,
    fellBack: !!(out && out.fellBack),
    notes,
    tries,
    elapsedMs: Date.now() - started,
  });
}

/* ---------------------------------------------------------------- 결과 정규화 */

/* 🦊 제목 맨 앞 이모지 제거 — 사용자가 제목은 `[폭스기자]` 말머리 또는 깔끔한 제목으로 확정했다(2026-12-03).
   모델이 습관적으로 붙이는 🦊·🦊️·✨·🔥 등 장식 이모지를 앞에서만 걷어낸다(본문은 건드리지 않는다). */
function cleanTitleEmoji(raw){
  let t = String(raw == null ? '' : raw).trim();
  t = t.replace(/^(?:[🦊🦊️✨🔥📌💰🛍️📰✅👉]\s*)+/u, '').trim();
  t = t.replace(/^[\-–—:·]\s*/, '').trim();
  return t;
}

function normBlog(data, banPhrases) {
  const titles = arr(data.titles, 3)
    .map((t) => (typeof t === 'string' ? { type: '제목', text: t } : { type: s(t && t.type, 20) || '제목', text: s(t && t.text, 80) }))
    .map((t) => ({ ...t, text: cleanTitleEmoji(t.text) }))
    .filter((t) => t.text);
  const gaps = arr(data.gaps, 3).map((g) => (typeof g === 'string' ? g : JSON.stringify(g))).map((g) => s(g, 300)).filter(Boolean);
  const seoKeywords = arr(data.seoKeywords, 8).map((k) => s(k, 40).replace(/^#/, '').trim()).filter(Boolean);
  const tags = arr(data.tags, 12)
    .map((t) => s(t, 20).replace(/^#/, '').replace(/[\s]+/g, '').trim())
    .filter((t) => t.length >= 2 && t.length <= 14)
    .filter((t, i, a) => a.indexOf(t) === i)
    .slice(0, 10);
  const stickers = arr(data.stickers, 3)
    .map((x) => ({ id: s(x && x.id, 20), where: s(x && x.where, 40) }))
    .filter((x) => x.id);
  const body = s(data.body, 20000);
  const warnings = arr(data.warnings, 10).map((w) => s(w, 200)).filter(Boolean);
  const banHits = scanBans(body, banPhrases);
  if (!body) warnings.push('본문이 비어 있습니다. 다시 생성해 주세요.');
  const photoSlots = (body.match(/\[(?:📸|📷)\s*사진[^\]]*\]/g) || []).length;
  const myPhotoSlots = (body.match(/\[(?:📸|📷)\s*내 사진\s*\d+[^\]]*\]/g) || []).length;
  return { titles, tags, stickers, seoKeywords, gaps, body, warnings, banHits, needsCheck: (body.match(/\[확인 필요\]/g) || []).length, photoSlots, myPhotoSlots };
}

function scanBans(text, banPhrases) {
  const list = (banPhrases && banPhrases.length ? banPhrases : BAN_DEFAULT).filter(Boolean);
  const t = String(text || '');
  return list.filter((p) => t.indexOf(p) > -1);
}

function normVideo(data, clips) {
  const hooks = arr(data.hooks, 4)
    .map((h) => (typeof h === 'string' ? { tag: '후킹', text: h } : { tag: s(h && h.tag, 20) || '후킹', text: s(h && h.text, 80) }))
    .filter((h) => h.text);
  const warnings = arr(data.warnings, 10).map((w) => s(w, 200)).filter(Boolean);
  const cuts = [];
  arr(data.cuts, 20).forEach((c) => {
    const idx = Math.trunc(num(c && c.clipIndex, -1));
    if (idx < 0) return;
    const clip = Array.isArray(clips) ? clips[idx] : null;
    let start = round1(num(c.startSec, 0));
    let end = round1(num(c.endSec, start + 2));
    if (clip) {
      const dur = round1(num(clip.dur, 0)) || end;
      const cin = Math.max(0, round1(num(clip.in, 0)));
      const cout = Math.min(round1(num(clip.out, dur)), dur) || dur;
      start = Math.min(Math.max(start, cin), cout);
      end = Math.min(Math.max(end, start + 0.5), cout);
      if (end - start < 0.4) {
        warnings.push(`컷 ${cuts.length + 1}: ${s(clip.name, 40)} 구간이 0.4초 미만이라 조정했습니다.`);
        end = Math.min(start + 1, cout);
      }
    }
    const trans = ['cut', 'fade', 'slide', 'zoom'].indexOf(s(c && c.transition, 10)) > -1 ? c.transition : 'cut';
    cuts.push({
      clipIndex: idx,
      clipName: clip ? s(clip.name, 80) : `클립 ${idx}`,
      startSec: round1(start),
      endSec: round1(end),
      durSec: round1(Math.max(0, end - start)),
      caption: s(c && c.caption, 120),
      narration: s(c && c.narration, 240),
      transition: trans,
    });
  });
  const total = round1(cuts.reduce((a, c) => a + c.durSec, 0));
  if (cuts.length && total < 15) {
    warnings.push(`컷 총 길이가 ${total}초로 짧습니다(권장 45~60초, 자료가 짧으면 30초 이상). [편집 실행]을 한 번 더 누르면 다르게 설계됩니다.`);
  }
  const bgm = data.bgm || {};
  return {
    format: s(data.format, 60),
    hooks,
    cuts,
    totalSec: total,
    bgm: {
      ducking: s(bgm.ducking, 200) || '말 시작 전 -12dB, 문장 끝 0.4초 뒤 복귀',
      notes: arr(bgm.notes, 6).map((x) => s(x, 160)).filter(Boolean),
    },
    pinnedComment: s(data.pinnedComment, 600),
    warnings,
  };
}

function normYt(data) {
  const gaps = arr(data.gaps, 3)
    .map((g) => (typeof g === 'string' ? { title: g, why: '', how: '' } : { title: s(g && g.title, 80), why: s(g && g.why, 200), how: s(g && g.how, 200) }))
    .filter((g) => g.title);
  const sh = data.shorts || {};
  return {
    gaps,
    shorts: {
      title: s(sh.title, 80),
      hook: s(sh.hook, 120),
      scenes: arr(sh.scenes, 8).map((x) => ({ time: s(x && x.time, 20), line: s(x && x.line, 240) })).filter((x) => x.line),
      cta: s(sh.cta, 120),
    },
    warnings: arr(data.warnings, 10).map((w) => s(w, 200)).filter(Boolean),
  };
}

function normShorts(data) {
  const scenes = arr(data.scenes, 10).map((x) => {
    const narration = s(x && x.narration, 240);
    const line = s(x && x.line, 240) || narration;
    return { time: s(x && x.time, 20), line, caption: s(x && x.caption, 80), narration: narration || line };
  }).filter((x) => x.line || x.caption);
  return {
    format: s(data.format, 60),
    title: s(data.title, 80),
    hook: s(data.hook, 120),
    scenes,
    ending: s(data.ending, 200),
    captionGuide: s(data.captionGuide, 160),
    pinnedComment: s(data.pinnedComment, 600),
    hashtags: arr(data.hashtags, 14).map((x) => s(x, 40).replace(/^#/, '')).filter(Boolean),
    warnings: arr(data.warnings, 10).map((w) => s(w, 200)).filter(Boolean),
  };
}

function normRewrite(data, banPhrases) {
  const body = s(data && data.body, 24000);
  const changed = arr(data && data.changed, 6).map((x) => s(x, 140)).filter(Boolean);
  const warnings = arr(data && data.warnings, 8).map((x) => s(x, 200)).filter(Boolean);
  const banHits = scanBans(body, banPhrases);
  if (!body) warnings.push('본문이 비어 있습니다. 다시 시도해 주세요.');
  return {
    body,
    changed,
    warnings,
    banHits,
    chars: body.length,
    needsCheck: (body.match(/\[확인 필요\]/g) || []).length,
    photoSlots: (body.match(/\[(?:📸|📷)\s*사진[^\]]*\]/g) || []).length,
    headings: (body.match(/^##\s+/gm) || []).length,
    tables: (body.match(/^\|[^\n]*\|\s*$/gm) || []).length,
  };
}

function normNaverNote(data, banPhrases) {
  const body = s(data && data.body, 24000);
  const title = s(data && data.title, 120);
  const tags = arr(data && data.tags, 14).map((x) => s(x, 30).replace(/^#/, '')).filter(Boolean);
  const changed = arr(data && data.changed, 6).map((x) => s(x, 140)).filter(Boolean);
  const warnings = arr(data && data.warnings, 8).map((x) => s(x, 200)).filter(Boolean);
  const banHits = scanBans(body, banPhrases);
  if (!body) warnings.push('본문이 비어 있습니다. 다시 시도해 주세요.');
  if (!tags.length) warnings.push('해시태그가 비어 왔습니다 — [🏷️ 태그 10개 복사]로 채울 수 있습니다.');
  return {
    title,
    body,
    tags,
    changed,
    warnings,
    banHits,
    chars: body.length,
    needsCheck: (body.match(/\[확인 필요\]/g) || []).length,
    headings: (body.match(/^##\s+/gm) || []).length,
    linkLines: (body.match(/https?:\/\//g) || []).length,
  };
}

function normHumanize(data, banPhrases) {
  const body = s(data && data.body, 24000);
  const removed = arr(data && data.removed, 12).map((x) => s(x, 80)).filter(Boolean);
  const warnings = arr(data && data.warnings, 8).map((x) => s(x, 200)).filter(Boolean);
  const banHits = scanBans(body, banPhrases);
  if (!body) warnings.push('본문이 비어 있습니다. 다시 시도해 주세요.');
  return {
    body,
    removed,
    warnings,
    banHits,
    chars: body.length,
    sentences: (body.match(/[.!?。](\s|$)/g) || []).length,
    needsCheck: (body.match(/\[확인 필요\]/g) || []).length,
    photoSlots: (body.match(/\[(?:📸|📷)\s*사진[^\]]*\]/g) || []).length,
  };
}

function normTags(list, max) {
  return arr(list, max)
    .map((x) => s(x, 40).replace(/^#+/, '').replace(/[\s#]+/g, ''))
    .filter(Boolean)
    .filter((x, i, a) => a.indexOf(x) === i);
}

function normMulti(data, banPhrases) {
  const insta = (data && data.insta) || {};
  const lines = arr(insta.lines, 5).map((x) => s(x, 120)).filter(Boolean).slice(0, 3);
  const hashtags = normTags(insta.hashtags, 12).slice(0, 10);
  const sh = normShorts((data && data.shorts) || {});
  const warnings = arr(data && data.warnings, 8).map((x) => s(x, 200)).filter(Boolean);
  if (!lines.length) warnings.push('인스타 3줄 요약이 비어 왔습니다. 한 번 더 눌러 주세요.');
  const banHits = scanBans(lines.join(' ') + ' ' + sh.hook + ' ' + sh.scenes.map((x) => x.line).join(' '), banPhrases);
  return {
    insta: {
      lines,
      hashtags,
      text: lines.join('\n') + (hashtags.length ? '\n\n' + hashtags.map((t) => '#' + t).join(' ') : ''),
    },
    shorts: sh,
    warnings,
    banHits,
  };
}

function normSeo(data) {
  const keywords = arr(data && data.keywords, 12).map((x) => s(x, 40)).filter(Boolean).slice(0, 10);
  const hashtags = normTags(data && data.hashtags, 12).slice(0, 10);
  const warnings = arr(data && data.warnings, 8).map((x) => s(x, 200)).filter(Boolean);
  if (!keywords.length) warnings.push('키워드가 비어 왔습니다. 한 번 더 눌러 주세요.');
  return { keywords, hashtags, warnings };
}

/** 마무리 박스 → 본문에 붙일 마크다운(인용구 박스 + 질문). 네이버 서식 복사에서도 박스로 살아난다. */
function closingMarkdown(d) {
  const q = s(d && d.question, 200);
  const title = s(d && d.boxTitle, 40) || '🔗 링크 안내';
  const items = arr(d && d.items, 4)
    .map((x) => ({ label: s(x && x.label, 40), hint: s(x && x.hint, 120) }))
    .filter((x) => x.label);
  const L = [];
  L.push('> **' + title + '**');
  if (items.length) {
    items.forEach((it) => {
      L.push('> · **' + it.label + '** — ' + it.hint + ' : [확인 필요]');
    });
  } else {
    L.push('> · 링크: [확인 필요]');
  }
  if (q) {
    L.push('');
    L.push(q);
  }
  return L.join('\n');
}

function normClosing(data) {
  const question = s(data && data.question, 200);
  const boxTitle = s(data && data.boxTitle, 40) || '🔗 링크 안내';
  const items = arr(data && data.items, 4)
    .map((x) => ({ label: s(x && x.label, 40), hint: s(x && x.hint, 120) }))
    .filter((x) => x.label);
  const warnings = arr(data && data.warnings, 8).map((x) => s(x, 200)).filter(Boolean);
  if (!question) warnings.push('댓글 유도 질문이 비어 왔습니다. 다시 시도해 주세요.');
  const markdown = closingMarkdown({ question, boxTitle, items });
  return { question, boxTitle, items, markdown, warnings };
}

function normStyle(data) {
  const styleName = s(data && data.styleName, 40) || '내 블로그';
  const structure = arr(data && data.structure, 8).map((x) => s(x, 90)).filter(Boolean);
  const symbols = arr(data && data.symbols, 8).map((x) => s(x, 120)).filter(Boolean);
  const avoid = arr(data && data.avoid, 6).map((x) => s(x, 120)).filter(Boolean);
  const rhythm = s(data && data.rhythm, 320);
  const tone = s(data && data.tone, 320);
  const warnings = [];
  if (structure.length < 3) warnings.push('구성 뼈대가 3단계 미만입니다 — 글 본문이 짧았을 수 있어요.');
  if (!rhythm) warnings.push('문단 호흡을 찾지 못했습니다.');
  if (!tone) warnings.push('말투 특징을 찾지 못했습니다.');
  return { styleName, structure, rhythm, symbols, tone, avoid, warnings };
}

function normProof(data, banPhrases) {
  const body = s(data && data.body, 24000);
  const fixes = arr(data && data.fixes, 5).map((x) => s(x, 140)).filter(Boolean);
  const warnings = arr(data && data.warnings, 10).map((x) => s(x, 200)).filter(Boolean);
  const banHits = scanBans(body, banPhrases);
  if (!body) warnings.push('본문이 비어 있습니다. 다시 시도해 주세요.');
  /* 🎬 쇼츠 2차 검수 — 서버가 직접 1컷을 채점해 내려준다(화면 shHookRender 와 같은 잣대).
     화면 점수판은 이 값을 그대로 보여 주므로 AI가 형식만 살짝 바꿔도 점수가 흔들리지 않는다. */
  const cuts = proofCuts(body);
  const first = cuts[0] || null;
  const hook =
    first &&
    (() => {
      const subLen = Array.from(first.sub || '').length;
      const txt = (first.sub || '') + ' ' + (first.nar || '');
      const rows = [
        { k: 'num', t: '숫자 포함', ok: /\d/.test(txt) },
        { k: 'loss', t: '손실·위험 제시', ok: /(급락|폭락|하락|손실|손해|위험|리스크|경고|놓치|후회|마이너스|빠지|빠져|빠졌|빠진|밀리|밀려|꺾|깨졌|이탈|무너|물리|주의|손절|휘청|흔들|떨어|털렸|날아)/.test(txt) },
        { k: 'q', t: '궁금증 격차', ok: /(\?|？|왜|이유|비밀|정체|알고 ?보면|사실은|뭐가|무엇이|어떻게|…|\.\.\.|그런데|뭘까|뭐지)/.test(txt) },
        { k: 'sub12', t: '자막 12자 이내', ok: subLen > 0 && subLen <= 12 },
        { k: 'twist', t: '반전 예고', ok: /(반전|그런데|근데|하지만|결국|사실|알고 ?보면|이게|그랬더니|진짜|오히려|반대로|정작|뜻밖|그렇지만|다만)/.test(txt) },
      ];
      return { score: rows.filter((r) => r.ok).length * 20, rows, subLen, cuts: cuts.length };
    })();
  return {
    body,
    fixes,
    warnings,
    banHits,
    chars: body.length,
    needsCheck: (body.match(/\[확인 필요\]/g) || []).length,
    photoSlots: (body.match(/\[(?:📸|📷)\s*사진[^\]]*\]/g) || []).length,
    headings: (body.match(/^##\s+/gm) || []).length,
    tables: (body.match(/^\|[^\n]*\|\s*$/gm) || []).length,
    hook: hook || undefined,
  };
}

/* 쇼츠 대본의 컷을 읽는다 — preview-content-v2 parseCuts 와 같은 규칙(자막·나레이션/말 라벨) */
function proofCuts(body) {
  const cuts = [];
  let cur = null;
  String(body || '')
    .split('\n')
    .forEach((raw) => {
      const line = String(raw || '').trim();
      if (/^\[\s*\d+(?:\.\d+)?\s*[~\-–]\s*\d+(?:\.\d+)?\s*초/.test(line)) {
        cur = { head: line, sub: '', nar: '' };
        cuts.push(cur);
        return;
      }
      if (!cur) return;
      if (/^자막\s*2\s*[:：]?/.test(line) || /^자막2/.test(line)) return;
      if (/^자막\s*[:：]/.test(line)) { cur.sub = line.replace(/^자막\s*[:：]\s*/, ''); return; }
      if (/^(?:나레이션|말)\s*[:：]/.test(line)) { cur.nar = (cur.nar + ' ' + line.replace(/^(?:나레이션|말)\s*[:：]\s*/, '')).trim(); return; }
    });
  return cuts;
}

/* 🎯 쇼츠 1컷 훅 안전망 — AI 재시도 후에도 80점 미만이면, 화면의 [1컷 적용] 대안과 같은
   검증된 훅 템플릿으로 1컷만 기계적으로 교체한다. 사실을 새로 만들지 않는다:
   · 자막은 원문 1컷에 있던 숫자 하나 + 고정 훅 문구("놓치면 손해?")
   · 나레이션은 원문 나레이션 뒤에 범용 궁금증 문장("그런데 왜 …")을 한 줄만 붙인다.
   결과는 fixes 로 정직하게 알리고, 사용자는 [↩ 원본 복원]으로 되돌릴 수 있다. */
function fixHookCut(bodyText) {
  const cuts = proofCuts(bodyText);
  const first = cuts[0];
  if (!first) return null;
  const numM = String(first.sub + ' ' + first.nar).match(/[+\-−]?\d[\d,]*(?:\.\d+)?\s*(?:%|퍼센트|pt|억|조|원|배|개|p)/);
  const num = numM ? numM[0].replace(/−/g, '-').replace(/퍼센트/, '%').trim() : '';
  let sub = '';
  if (num) {
    for (const cand of [`${num} 놓치면 손해?`, `${num} 손해?`, `${num} 왜?`]) {
      if ([...cand].length <= 12) { sub = cand; break; }
    }
  }
  const nar = `${String(first.nar || '').trim()} 그런데 왜 이렇게 갈렸을까?`;   /* 범용 궁금증 — 사실 추가 없음 */
  if (!sub && !/그런데|왜|\?/.test(nar)) return null;
  /* 1컷 블록만 치환한다(앞 컷 머리줄부터 다음 컷 머리줄 직전까지) */
  const lines = String(bodyText).split('\n');
  let headAt = -1, endAt = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (/^\[\s*\d+(?:\.\d+)?\s*[~\-–]\s*\d+(?:\.\d+)?\s*초/.test(lines[i].trim())) {
      if (headAt < 0) headAt = i; else { endAt = i; break; }
    }
  }
  if (headAt < 0) return null;
  const block = lines.slice(headAt, endAt);
  let hasSub = false, hasNar = false;
  for (let j = 0; j < block.length; j++) {
    if (/^자막\s*[:：]/.test(block[j].trim())) { if (sub) block[j] = '자막: ' + sub; hasSub = true; }
    else if (/^(?:나레이션|말)\s*[:：]/.test(block[j].trim())) { block[j] = '나레이션: ' + nar; hasNar = true; }
  }
  const next = lines.slice(0, headAt).concat(block, lines.slice(endAt)).join('\n');
  return { body: next, sub: sub || first.sub, nar, numFound: !!num };
}

function normShortsStyle(data) {
  const styleName = s(data && data.styleName, 40) || '내 쇼츠';
  const hook = s(data && data.hook, 320);
  const pacing = s(data && data.pacing, 320);
  const captionRule = s(data && (data.captionRule || data.caption), 320);
  const tone = s(data && data.tone, 320);
  const avoid = arr(data && data.avoid, 6).map((x) => s(x, 140)).filter(Boolean);
  const warnings = [];
  if (!hook) warnings.push('3초 훅 패턴을 찾지 못했습니다.');
  if (!pacing) warnings.push('컷 리듬을 찾지 못했습니다.');
  if (!captionRule) warnings.push('자막·기호 습관을 찾지 못했습니다.');
  if (!tone) warnings.push('말투 특징을 찾지 못했습니다.');
  return { styleName, hook, pacing, captionRule, tone, avoid, warnings };
}

function normShortsScript(data) {
  const title = s(data && data.title, 80) || '쇼츠 대본';
  const hook = s(data && data.hook, 200);
  const hookCaption = s(data && data.hookCaption, 120);
  const beats = arr(data && data.beats, 9)
    .map((x) => ({
      at: s(x && x.at, 24),
      spoken: s(x && x.spoken, 400),
      caption: s(x && x.caption, 120),
      shot: s(x && x.shot, 200),
    }))
    .filter((x) => x.spoken || x.caption);
  const ending = {
    spoken: s(data && data.ending && data.ending.spoken, 300),
    caption: s(data && data.ending && data.ending.caption, 120),
  };
  const captionGuide = s(data && data.captionGuide, 300);
  const seriesBadge = s(data && data.seriesBadge, 24);
  const ttsVoice = s(data && data.ttsVoice, 80);
  const titleOptions = arr(data && data.titleOptions, 3)
    .map((t) => ({ type: s(t && t.type, 16) || '제목', text: s(t && t.text, 80) }))
    .filter((t) => t.text);
  const hookTitle = s(data && data.hookTitle, 40);
  const highlightWords = arr(data && data.highlightWords, 8).map((x) => s(x, 24).replace(/^#/, '')).filter(Boolean);
  const bgmMood = s(data && data.bgmMood, 20);
  const abRaw = (data && data.hookAB) || {};
  const hookAB = {
    warning: s(abRaw.warning, 200),
    warningCaption: s(abRaw.warningCaption, 120),
    opportunity: s(abRaw.opportunity, 200),
    opportunityCaption: s(abRaw.opportunityCaption, 120),
  };
  const loopEnding = s(data && data.loopEnding, 160);
  const commentQuestion = s(data && data.commentQuestion, 200);
  const pinnedComment = s(data && data.pinnedComment, 300);
  const reelsCaption = s(data && data.reelsCaption, 400);
  const reelsHashtags = arr(data && data.reelsHashtags, 14).map((x) => s(x, 30).replace(/^#/, '')).filter(Boolean);
  const clipCaption = s(data && data.clipCaption, 120);
  const clipHashtags = arr(data && data.clipHashtags, 10).map((x) => s(x, 30).replace(/^#/, '')).filter(Boolean);
  const warnings = arr(data && data.warnings, 10).map((x) => s(x, 200)).filter(Boolean);
  if (!hook) warnings.push('첫 3초 훅이 비어 왔습니다. 다시 눌러 주세요.');
  if (beats.length < 3) warnings.push('본문 컷이 3개 미만입니다 — 다시 생성하면 더 촘촘하게 나옵니다.');
  if (!hookAB.warning || !hookAB.opportunity) warnings.push('첫 3초 A/B 훅이 비어 왔습니다 — MP4 JSON에는 A/B 모두 필요합니다.');
  if (!loopEnding) warnings.push('무한 루프 엔딩 문구가 비어 왔습니다 — 다시 생성해 주세요.');
  if (!pinnedComment) warnings.push('고정 댓글 문구가 비어 왔습니다.');
  const longCaps = beats.concat([{ caption: ending.caption }]).filter((x) => {
    const n = Array.from(String(x.caption || '')).length;
    return n > 24;
  }).length;
  if (longCaps) warnings.push('자막 ' + longCaps + '줄이 24자를 넘습니다 — 2차 검수로 15~20자에 맞춰 주세요.');
  return { title, titleOptions, hook, hookCaption, hooks: { title: hookTitle, words: highlightWords, bgm: bgmMood }, hookTitle, highlightWords, bgmMood, beats, ending, captionGuide, seriesBadge, ttsVoice, hookAB, loopEnding, commentQuestion, pinnedComment, reelsCaption, reelsHashtags, clipCaption, clipHashtags, warnings, beatsNum: beats.length };
}

/* ---------------------------------------------------------------- 핸들러 */

/* ---------------------------------------------------------------- 📋 업무 대시보드 (work-dashboard.html)
 *  POST /api/content-ai  { action:'work_polish' | 'work_parse' | 'work_meeting', ... }
 *   · work_polish  { kind:'iss'|'wk', text }            → { data:{ text } }   보고서 문구 정리
 *   · work_parse   { text, mode?:'meeting' }            → { data:{ kind, type, title, date, ... , todos[], decisions[], actions[] } }
 *   · work_meeting { text } 또는 { mime, data(base64) } → { data:{ transcript, title, summary, decisions[], actions[] } }
 *  키가 없으면 다른 액션과 같은 503 안내를 그대로 돌려준다(UI가 '키 미설정'을 표시).
 *  Gemini 호출이 실패하면 200 + ok:false 로 사실대로 알린다 — 대시보드는 그때 전사문만이라도 저장한다.
 */
const SCHEMA_WORK_POLISH = {
  type: 'object',
  properties: { text: { type: 'string', description: '정리된 본문만 (머리말·설명 없이)' } },
  required: ['text'],
};

const SCHEMA_WORK_PARSE = {
  type: 'object',
  properties: {
    kind: { type: 'string', description: 'schedule(일정) | todo(할 일) | meeting(회의 기록) | run(런 현황) 중 하나' },
    type: { type: 'string', description: 'kind=schedule 일 때 구분: meeting | work | run | etc (아니면 빈 문자열)' },
    title: { type: 'string', description: '제목 (짧게, 없으면 빈 문자열)' },
    date: { type: 'string', description: '시작일 YYYY-MM-DD (없으면 빈 문자열)' },
    date2: { type: 'string', description: '종료일 YYYY-MM-DD (기간일 때만)' },
    time: { type: 'string', description: '시작 시각 HH:MM 24시간제 (없으면 빈 문자열)' },
    time2: { type: 'string', description: '종료 시각 HH:MM' },
    loc: { type: 'string', description: '장소' },
    who: { type: 'string', description: '만나는 사람' },
    group: { type: 'string', description: '런 이름 (예: VT04차 런)' },
    part: { type: 'string', description: '런 파트 (양극 / 음극)' },
    status: { type: 'string', description: '런 현황: 대기 | 진행중 | 평가대기 | 평가중 | 완료 | 보류' },
    memo: { type: 'string', description: '회의 내용·메모 (원문에 있는 내용만)' },
    summary: { type: 'string', description: '한두 줄 요약' },
    decisions: { type: 'array', items: { type: 'string' }, description: '결정사항' },
    actions: { type: 'array', items: { type: 'string' }, description: '액션아이템' },
    todos: {
      type: 'array',
      items: {
        type: 'object',
        properties: { text: { type: 'string' }, due: { type: 'string', description: 'YYYY-MM-DD 또는 빈 문자열' } },
      },
      description: 'kind=todo 일 때 넣을 할 일들',
    },
    run: {
      type: 'object',
      properties: {
        doe: { type: 'string' },
        mixst: { type: 'string', description: '진행중 | 완료 | 빈 문자열' },
        mixi: { type: 'string' },
        coatst: { type: 'string' },
        coati: { type: 'string' },
        pressst: { type: 'string' },
        pressi: { type: 'string' },
        silst: { type: 'string' },
        silr: { type: 'string' },
        semist: { type: 'string' },
        semir: { type: 'string' },
        etc: { type: 'string' },
      },
      description: 'kind=run 일 때 채울 공정·평가 값',
    },
  },
  required: ['kind'],
};

const SCHEMA_WORK_MEETING = {
  type: 'object',
  properties: {
    transcript: { type: 'string', description: '음성/전사문을 실제 발언 순서대로 정리한 전사 (원문에 없으면 빈 문자열)' },
    title: { type: 'string', description: '회의 제목 (전사로 알 수 있을 때만, 아니면 빈 문자열)' },
    summary: { type: 'string', description: '3줄 이내 요약' },
    decisions: { type: 'array', items: { type: 'string' }, description: '결정사항 (각 1문장)' },
    actions: { type: 'array', items: { type: 'string' }, description: '액션아이템 (담당자가 나오면 “홍길동: …” 형태)' },
    attendees: { type: 'array', items: { type: 'string' }, description: '등장한 사람 이름 (없으면 빈 배열)' },
  },
  required: ['summary'],
};

const WORK_DATE = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
const WORK_TIME = (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')) ? String(v) : '');
function kstToday() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}
const WORK_WD = ['일', '월', '화', '수', '목', '금', '토'];

function workPolishPrompt(kind, text) {
  const iss =
    kind === 'iss'
      ? '이차전지 극판 제작 공정(믹싱·코팅·프레스)의 “공정중 이슈” 메모입니다. 보고서에 그대로 붙여넣을 수 있게 정리하세요.\n' +
        '- 공정별로 한 줄(같은 공정 내용은 합치기), 형식: "· 공정명 (상태, 날짜): 내용"\n' +
        '- 개조식 명사형 종결(예: ~함, ~필요, ~확인 중), 불필요한 조사·중복 표현·구어체 제거\n' +
        '- 숫자, 날짜, 상태, 고유명사는 그대로 유지하고 없는 내용은 절대 추가하지 마세요\n'
      : '주간업무 보고 초안입니다. 보고용으로 다듬으세요.\n' +
        '- 섹션 제목(▶, ■), 날짜, 숫자, 상태, 고유명사는 그대로 유지\n' +
        '- 중복되는 표현과 군더더기를 줄이고 간결한 개조식 문장으로 정리\n' +
        '- 없는 내용은 절대 추가하지 마세요\n';
  return {
    system:
      '너는 이차전지 전극 공정 실무자의 한국어 업무 문구를 다듬는 편집자다. ' +
      '주어진 글의 사실만 남기고 새로운 사실·수치·이름을 만들지 않는다. 출력은 JSON 하나뿐이다.',
    user: iss + '\n아래 메모를 정리해 JSON {"text":"..."} 로만 답하세요. 설명·머리말 없이 정리된 본문만 넣으세요.\n\n---\n' + text,
    schema: SCHEMA_WORK_POLISH,
    temperature: 0.2,
    maxTokens: 2000,
  };
}

function workParsePrompt(text, mode) {
  const today = kstToday();
  const base = new Date(today + 'T00:00:00Z');
  const wd = WORK_WD[base.getUTCDay()];
  const table = [];
  for (let i = 0; i < 15; i++) {
    const d = new Date(base.getTime() + i * 86400000);
    table.push(d.toISOString().slice(0, 10) + ' ' + WORK_WD[d.getUTCDay()] + (i === 0 ? '(오늘)' : ''));
  }
  const focus =
    mode === 'meeting'
      ? '이 글은 회의 메모입니다. kind="meeting" 으로 두고 memo(원문 취지)·summary·decisions·actions 를 채우세요.'
      : '문장의 의도를 kind 로 고르세요: 일정이면 schedule, 해야 할 일이면 todo, 회의 결과/메모면 meeting, 런(전지 시험 런) 현황이면 run.';
  return {
    system:
      '너는 한국어 업무 문장을 업무 대시보드 항목으로 나누는 도우미다. ' +
      '오늘은 ' + today + ' (' + wd + '요일, 한국 시간)이다. ' +
      '원문에 없는 정보는 절대 만들지 말고 빈 문자열/빈 배열로 둔다. 출력은 JSON 하나뿐이다.',
    user:
      focus +
      '\n\n[날짜표 — 오늘부터 15일, 이 표의 날짜만 고른다]\n' + table.join('  |  ') +
      '\n- “내일/모레/이번 주 X요일/다음 주 X요일/N일 뒤”는 위 표에서 그 날짜를 골라 date에 YYYY-MM-DD로 넣는다. “다음 주 X요일”은 오늘 요일에서 7일 뒤 같은 요일이다.\n' +
      '- “오후 2시”→time "14:00", “오전 9시 반”→"09:30". 시각은 24시간 HH:MM.\n' +
      '- title 은 “일정 넣어줘/추가/등록” 같은 요청 표현을 뺀 알맹이만 (예: "VT07차 음극 런 평가 미팅")\n' +
      '- 런이면 group(“VT07차 런”)·part(양극/음극)·status 를 채우고, 공정·평가 언급이 있으면 run 객체에 넣는다.\n' +
      '- 할 일이 여러 개면 todos 배열로.\n' +
      '- ⚠️ 모든 칸에는 결과 값만 넣는다. 계산 과정·괄호 설명·추론 메모·문장 부연은 어느 칸에도 쓰지 않는다. who 에는 사람 이름만.\n' +
      '- 모르는 값은 빈 문자열("")로 둔다.\n\n문장:\n' + text + '\n\nJSON 으로만 답하세요.',
    schema: SCHEMA_WORK_PARSE,
    temperature: 0.2,
    maxTokens: 2000,
  };
}

function workMeetingPrompt(text, hint) {
  const head =
    '아래는 회의 녹음' + (text ? '의 전사문' : ' 파일') + '입니다. ' +
    (hint ? '회의 제목 힌트: “' + hint + '”. ' : '') +
    '다음 규칙으로 정리하세요.\n' +
    '- summary: 3줄 이내 한국어 요약 (무슨 회의였고 무엇이 정해졌는지)\n' +
    '- decisions: 실제로 확정·합의된 것만 각 1문장\n' +
    '- actions: 다음에 해야 할 일만 각 1문장 (담당자가 들리면 “이름: 할 일”)\n' +
    '- transcript: 들린 발언을 순서대로 정리(없으면 빈 문자열). 숫자·일정·고유명사는 들린 그대로\n' +
    '- 추측하거나 없는 내용을 만들지 마세요. 잡음만 있고 내용이 없으면 summary 를 “들리는 내용이 없습니다”로.\n';
  return {
    system:
      '너는 한국어 회의 녹음을 정리하는 속기·요약 도우미다. 들린 내용만 쓴다. 출력은 JSON 하나뿐이다.',
    user: head + (text ? '\n전사문:\n' + text : '\n(첨부한 음성을 듣고 위 형식으로 정리하세요.)') + '\n\nJSON 으로만 답하세요.',
    schema: SCHEMA_WORK_MEETING,
    temperature: 0.2,
    maxTokens: 4000,
    media: null,
  };
}

async function handleWork(res, body, keyConfigured) {
  const action = s(body.action, 30);
  if (!keyConfigured) return send(res, 503, noKeyBody());
  if (process.env.DISABLE_GEMINI === '1') {
    return send(res, 503, { ok: false, reason: 'disabled', message: '이 환경에서는 Gemini 호출이 꺼져 있습니다(DISABLE_GEMINI=1).', keyConfigured: true });
  }

  let prompt = null;
  let media = null;
  if (action === 'work_polish') {
    const text = s(body.text, 20000);
    const kind = s(body.kind, 10) === 'iss' ? 'iss' : 'wk';
    if (text.length < 2) return send(res, 400, { ok: false, reason: 'missing_text', message: '정리할 내용이 없습니다.' });
    prompt = workPolishPrompt(kind, text);
  } else if (action === 'work_parse') {
    const text = s(body.text, 2000);
    if (text.length < 2) return send(res, 400, { ok: false, reason: 'missing_text', message: '해석할 문장이 없습니다.' });
    prompt = workParsePrompt(text, s(body.mode, 20));
  } else {
    const text = s(body.text, 60000);
    const hint = s(body.hint, 120);
    const mime = s(body.mime, 60).toLowerCase().split(';')[0].trim();
    const b64 = String(body.data || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
    if (!text && !b64) {
      return send(res, 400, {
        ok: false,
        reason: 'missing_input',
        message: '받아쓴 글(text) 또는 녹음 파일(mime·data) 중 하나가 필요합니다.',
      });
    }
    if (!text && b64) {
      if (SUMMARY_MEDIA_MIMES.indexOf(mime) < 0) {
        return send(res, 400, {
          ok: false,
          reason: 'unsupported_media_type',
          message: 'M4A · MP3 · WAV · WEBM · OGG · MP4 만 전사할 수 있습니다(받은 형식: ' + (mime || '알 수 없음') + ').',
        });
      }
      const bytes = Math.floor((b64.length * 3) / 4);
      if (bytes > SUMMARY_MEDIA_MAX_BYTES + 8192) {
        return send(res, 413, {
          ok: false,
          reason: 'media_too_large',
          message: '녹음 파일은 4MB까지입니다(지금 ' + (bytes / 1048576).toFixed(1) + 'MB). 녹음기에서 필요한 구간만 잘라 다시 올려 주세요.',
        });
      }
      media = [{ mimeType: mime, data: b64 }];
    }
    prompt = workMeetingPrompt(text, hint);
    if (media) prompt.media = media;
  }

  const started = Date.now();
  const deadline = started + DEADLINE_MS;   /* ☁️ 녹음(최대 4MB)도 워커 30초 안에서 끝낸다 */
  let out;
  try {
    out = await generate(prompt, deadline);
  } catch (err) {
    const status = err.status === 400 ? 400 : 200;
    const message =
      err.code === 'quota_exceeded'
        ? 'Gemini 무료 티어의 모델별 하루 요청 한도를 다 썼습니다. 잠시 뒤 다시 눌러 주세요.'
        : err.status === 504
          ? 'Gemini 응답이 시간 안에 오지 않았습니다. 조금 짧게 다시 눌러 주세요.'
          : err.code === 'all_models_busy'
            ? 'Gemini 모델이 지금 몰려서 응답하지 않았습니다. 1~2분 뒤 다시 눌러 주세요.'
            : `Gemini 호출 실패: ${String(err.message || '').slice(0, 180)}`;
    return send(res, status, { ok: false, action, reason: err.code || 'gemini_unavailable', message, keyConfigured: true, tries: err.tries || [] });
  }

  const parsed = extractJson(out.text) || {};
  let data = null;
  if (action === 'work_polish') {
    const text = s(parsed.text, 20000);
    if (!text) {
      return send(res, 200, { ok: false, action, reason: 'empty_result', message: '정리된 문장이 비어 왔습니다. 한 번 더 눌러 주세요.', model: out.model, __raw: out.text.slice(0, 4000) });
    }
    data = { text };
  } else if (action === 'work_parse') {
    const kindRaw = s(parsed.kind, 20).toLowerCase();
    const kind = ['schedule', 'todo', 'meeting', 'run'].indexOf(kindRaw) >= 0 ? kindRaw : 'schedule';
    const typeRaw = s(parsed.type, 20).toLowerCase();
    const type = ['meeting', 'work', 'run', 'etc'].indexOf(typeRaw) >= 0 ? typeRaw : (kind === 'meeting' ? 'meeting' : kind === 'run' ? 'run' : 'work');
    const run = parsed.run && typeof parsed.run === 'object' ? parsed.run : {};
    data = {
      kind,
      type,
      title: s(parsed.title, 120),
      date: WORK_DATE(parsed.date),
      date2: WORK_DATE(parsed.date2),
      time: WORK_TIME(parsed.time),
      time2: WORK_TIME(parsed.time2),
      loc: s(parsed.loc, 80),
      who: s(parsed.who, 80),
      group: s(parsed.group, 60),
      part: s(parsed.part, 20),
      status: ['대기', '진행중', '평가대기', '평가중', '완료', '보류'].indexOf(s(parsed.status, 10)) >= 0 ? s(parsed.status, 10) : '',
      memo: s(parsed.memo, 8000),
      summary: s(parsed.summary, 400),
      decisions: arr(parsed.decisions, 20).map((x) => s(x, 300)).filter(Boolean),
      actions: arr(parsed.actions, 20).map((x) => s(x, 300)).filter(Boolean),
      todos: arr(parsed.todos, 20)
        .map((x) => ({ text: s(x && x.text, 200), due: WORK_DATE(x && (x.due || x.date)) }))
        .filter((x) => x.text),
      run: {
        doe: s(run.doe, 80),
        mixst: s(run.mixst, 10), mixi: s(run.mixi, 200),
        coatst: s(run.coatst, 10), coati: s(run.coati, 200),
        pressst: s(run.pressst, 10), pressi: s(run.pressi, 200),
        silst: s(run.silst, 10), silr: s(run.silr, 200),
        semist: s(run.semist, 10), semir: s(run.semir, 200),
        etc: s(run.etc, 200),
      },
    };
  } else {
    const transcript = s(parsed.transcript, 60000);
    const summary = s(parsed.summary, 800);
    const decisions = arr(parsed.decisions, 30).map((x) => s(x, 300)).filter(Boolean);
    const actions = arr(parsed.actions, 30).map((x) => s(x, 300)).filter(Boolean);
    if (!summary && !transcript && !decisions.length && !actions.length) {
      return send(res, 200, {
        ok: false,
        action,
        reason: 'empty_result',
        message: '녹음에서 알아들을 내용을 찾지 못했습니다. 다시 녹음하거나 직접 메모해 주세요.',
        model: out.model,
        __raw: out.text.slice(0, 4000),
      });
    }
    data = {
      transcript,
      title: s(parsed.title, 120),
      summary,
      decisions,
      actions,
      attendees: arr(parsed.attendees, 20).map((x) => s(x, 40)).filter(Boolean),
    };
  }

  return send(res, 200, {
    ok: true,
    action,
    parsed: !!extractJson(out.text),
    model: out.model,
    primaryModel: PRIMARY_MODEL,
    fellBack: !!out.fellBack,
    elapsedMs: Date.now() - started,
    data,
  });
}

/* ============================================================
 * 🧠 멘탈리스트 v4 — 마이크 실전 연습 코치
 *   POST { action:'mentalist_coach', level?, scenario:{title,scene,them,goal,hint,good[]}, line }
 *   → { ok, data:{ score, good[], risky[{quote,why}], better[], next, tip } }
 *   · 새 함수 파일을 만들지 않는다(Vercel Hobby 12함수 한도) — content-ai 안에서 처리.
 *   · 피드백 4단: ① 잘한 점 ② 위험한 말투 ③ 이렇게 바꿔 말하면 ④ 상대의 다음 반응
 * ============================================================ */
const SCHEMA_MENTALIST_COACH = {
  type: 'object',
  properties: {
    score: { type: 'integer', description: '0~100 정수. 인정·질문·기준·선택지 사용, 길이, 공격성을 반영' },
    good: { type: 'array', items: { type: 'string' }, description: '실제로 잘한 점 1~3개 (문장을 인용해 구체적으로)' },
    risky: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          quote: { type: 'string', description: '사용자 발언에서 그대로 인용한 표현' },
          why: { type: 'string', description: '왜 위험한지 1문장 — 상대가 어떻게 받아들이는지' },
        },
        required: ['quote', 'why'],
      },
      description: '위험한 말투·표현 최대 3개',
    },
    better: { type: 'array', items: { type: 'string' }, description: '바로 쓸 모범 대사 2개 (각 60자 이내, 구어체)' },
    next: { type: 'string', description: '상대의 예상 다음 반응 + 내가 이어서 할 한 마디' },
    tip: { type: 'string', description: '다음에 의식할 한 가지 (40자 이내)' },
  },
  required: ['good', 'better', 'next'],
};

function mentalistCoachPrompt(body) {
  const sc = (body.scenario && typeof body.scenario === 'object') ? body.scenario : {};
  const lvRaw = s(body.level, 4);
  const lv = lvRaw === '1' ? '초급' : lvRaw === '3' ? '고급' : '중급';
  const good = arr(sc.good, 4).map((x) => s(x, 200)).filter(Boolean);
  const line = s(body.line, 1200);
  const head = [
    '[연습 상황]',
    '- 난이도: ' + lv,
    '- 상황: ' + s(sc.scene, 600),
    '- 상대의 말: “' + s(sc.them, 300) + '”',
    '- 연습 목표: ' + s(sc.goal, 200),
    '- 핵심 기법: ' + s(sc.hint, 200),
    good.length ? '- 참고 모범 대사: ' + good.map((g) => '“' + g + '”').join(' / ') : '',
    '',
    '[사용자의 실제 대답]',
    '“' + line + '”',
  ].filter(Boolean).join('\n');
  return {
    system:
      '너는 한국어 대화 코치다. 초급·중급·고급 3단계 훈련의 코치이며, 방법은 ‘인정 → 기준 → 질문 → 선택지’ 네 가지다. ' +
      '맞장구나 총평으로 시작하지 않고, 실제로 말한 문장을 근거로만 평가한다. 상대를 조종하거나 사실관계를 흔드는 조언은 하지 않는다. ' +
      '출력은 JSON 하나뿐이다.',
    user:
      head +
      '\n\n[요구]\n' +
      '1) good: 잘한 점 1~3개. 사용자가 실제로 쓴 표현을 인용해 구체적으로. 잘한 게 거의 없으면 “먼저 말을 꺼냈다”처럼 사실만 1개.\n' +
      '2) risky: 위험한 말투 최대 3개 — quote(그대로 인용) + why(상대가 어떻게 받아들이는지 1문장). 없으면 빈 배열.\n' +
      '3) better: 이 상황에서 바로 쓸 모범 대사 2개. 각 60자 이내, 입에 붙는 구어체. 사용자의 표현을 살려 고친다.\n' +
      '4) next: 상대의 예상 다음 반응 1문장 + 내가 이어서 할 한 마디.\n' +
      '5) score: 0~100 정수 (인정·질문·기준·선택지 사용, 길이, 공격성).\n' +
      '6) tip: 다음에 의식할 한 가지, 40자 이내.\n' +
      '존댓말 코치 말투로, 추상어 대신 행동 지시로. JSON 만 출력.',
    schema: SCHEMA_MENTALIST_COACH,
    temperature: 0.4,
    maxTokens: 900,
    media: null,
  };
}

async function handleMentalistCoach(res, body, keyConfigured) {
  const line = s(body.line, 1200);
  if (line.replace(/\s/g, '').length < 2) {
    return send(res, 400, {
      ok: false, action: 'mentalist_coach', reason: 'missing_line',
      message: '연습할 대답(line)이 없습니다. 마이크로 말하거나 칸에 적어 주세요.',
    });
  }
  if (!keyConfigured) return send(res, 503, Object.assign(noKeyBody(), { action: 'mentalist_coach' }));
  if (process.env.DISABLE_GEMINI === '1') {
    return send(res, 503, { ok: false, action: 'mentalist_coach', reason: 'disabled', message: '이 환경에서는 Gemini 호출이 꺼져 있습니다(DISABLE_GEMINI=1).', keyConfigured: true });
  }
  const started = Date.now();
  let out;
  try {
    out = await generate(mentalistCoachPrompt(body), started + DEADLINE_MS);
  } catch (err) {
    const message =
      err.code === 'quota_exceeded'
        ? 'Gemini 무료 티어의 모델별 하루 요청 한도를 다 썼습니다. 잠시 뒤 다시 눌러 주세요.'
        : err.status === 504
          ? 'Gemini 응답이 시간 안에 오지 않았습니다. 조금 짧게 다시 말해 주세요.'
          : err.code === 'all_models_busy'
            ? 'Gemini 모델이 지금 몰려서 응답하지 않았습니다. 1~2분 뒤 다시 눌러 주세요.'
            : 'Gemini 호출 실패: ' + String(err.message || '').slice(0, 160);
    return send(res, 200, { ok: false, action: 'mentalist_coach', reason: err.code || 'gemini_unavailable', message, keyConfigured: true });
  }
  const parsed = extractJson(out.text) || {};
  const good = arr(parsed.good, 4).map((x) => s(x, 240)).filter(Boolean);
  const better = arr(parsed.better, 3)
    .map((x) => s(x, 160).replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, ''))
    .filter(Boolean);
  const risky = arr(parsed.risky, 3)
    .map((x) => ({ quote: s(x && x.quote, 160), why: s(x && x.why, 260) }))
    .filter((x) => x.quote || x.why);
  const next = s(parsed.next, 400);
  const tip = s(parsed.tip, 120);
  if (!better.length && !good.length) {
    return send(res, 200, {
      ok: false, action: 'mentalist_coach', reason: 'empty_result',
      message: '코치 응답이 비어 왔습니다. 한 번 더 눌러 주세요.',
      model: out.model, __raw: out.text.slice(0, 1200),
    });
  }
  const score = Math.max(0, Math.min(100, Math.trunc(num(parsed.score, 70))));
  return send(res, 200, {
    ok: true,
    action: 'mentalist_coach',
    parsed: !!extractJson(out.text),
    model: out.model,
    primaryModel: PRIMARY_MODEL,
    fellBack: !!out.fellBack,
    elapsedMs: Date.now() - started,
    data: { score, good, risky, better, next, tip },
  });
}

/* ============================================================
 * 🗣️ Fox Talk — 영어·일본어·중국어 회화 튜터 (2026-12-05)
 *   POST { action:'talk', lang:'en'|'ja'|'zh', tutor?, scene?, history:[{role:'ai'|'me', text}], text }
 *   → { ok, data:{ heard, reply, reply_kr, reply_reading, coach|null, hints:[{text,korean}] } }
 *   · 개인 Gemini 키가 없는 Fox Talk(정적 GitHub Pages)가 이 서버 키로 대화를 이어 간다.
 *   · callModel 은 user turn 하나만 보낸다 → 지난 대화는 한 덩어리 글로 직렬화해 넣는다.
 *   · 시스템 프롬프트는 서버가 고정한다 — 클라이언트가 임의 프롬프트를 넣어 범용 LLM 로 쓰지 못하게.
 *   · 최근 12개 발화(약 6턴)만 넣어 지연·토큰을 묶는다.
 * ============================================================ */
const TALK_HISTORY_MAX = 12;
const TALK_LINE_MAX = 480;

const SCHEMA_TALK = {
  type: 'object',
  properties: {
    heard: { type: 'string', description: '학습자가 방금 한 말의 전사. 글로 받았으면 빈 문자열' },
    reply: {
      type: 'string',
      description: '튜터의 대사 — 배역 그대로, 1~2문장. 교정·설명·번역·AI 언급을 넣지 않는다',
    },
    reply_kr: { type: 'string', description: 'reply 의 자연스러운 한국어 뜻' },
    reply_reading: { type: 'string', description: '일본어일 때만 reply 전체의 가나 읽기 + 괄호 안 로마자. 영어면 빈 문자열' },
    coach: {
      type: 'object',
      properties: {
        kind: { type: 'string', description: 'translate(한국어로 물었을 때) | polish(어색한 말을 고칠 때)' },
        expression: { type: 'string', description: '학습자가 바로 쓸 자연스러운 문장. 고칠 것이 없으면 빈 문자열' },
        reading: { type: 'string', description: '일본어 표현의 가나 읽기 + 로마자, 중국어 표현의 병음 + 한글 발음(괄호), 영어면 빈 문자열' },
        korean: { type: 'string', description: 'expression 의 한국어 뜻' },
        why: { type: 'string', description: '한국어 한 줄(40자 이내) — 뉘앙스나 언제 쓰는지' },
      },
      required: ['kind', 'expression', 'why'],
    },
    hints: {
      type: 'array',
      description: '학습자가 이어서 말할 수 있는 초급 표현 2~3개',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '학습 언어 문장' },
          korean: { type: 'string', description: '한국어 뜻' },
          reading: { type: 'string', description: '읽기 표기 — 일본어는 가나+로마자, 중국어는 병음+한글 발음(괄호), 영어는 빈 문자열' },
        },
        required: ['text'],
      },
    },
  },
  required: ['reply', 'reply_kr', 'hints'],
};

function talkPrompt(body) {
  const lang = s(body.lang, 4);
  const ja = lang === 'ja';
  const zh = lang === 'zh';
  const tutor = s(body.tutor, 20) || (ja ? 'みか' : zh ? '小雨' : 'Emma');
  const scene = s(body.scene, 240) || 'free conversation (no fixed topic)';
  const hist = arr(body.history, TALK_HISTORY_MAX)
    .map((m) => ({
      role: String((m && m.role) || '') === 'ai' ? 'ai' : 'me',
      text: s(m && m.text, TALK_LINE_MAX),
    }))
    .filter((m) => m.text);
  const said = s(body.text, TALK_LINE_MAX);
  const histTxt = hist.map((m) => (m.role === 'ai' ? '튜터' : '학습자') + ': ' + m.text).join('\n');
  const system = [
    '너는 "' + tutor + '" — 한국인 성인 학습자(초급, 여행·일상 회화 공부 중)를 가르치는 다정하고 참을성 있는 ' +
      (ja ? '일본어' : zh ? '중국어(보통화)' : '영어') + ' 회화 선생님이다.',
    ja
      ? '튜터 대사는 자연스러운 です/ます体 일본어로만 쓴다. 로마자·후리가나·괄호 설명을 reply 안에 넣지 않는다.'
      : zh
        ? '튜터 대사는 자연스러운 구어체 중국어(간체자)로만 쓴다. reply 안에 병음·한글 발음·괄호 설명을 넣지 않는다.'
        : '튜터 대사는 자연스러운 미국식 영어(CEFR A2~B1)로만 쓴다.',
    '학습자가 한국어로 말해도 이해하고, 나무라지 않는다.',
    '장면·배역이 주어지면 그 사람으로 끝까지 연기한다. reply 안에 선생님·AI 라는 말, 설명, 번역, 예시 문장을 넣지 않는다.',
    'reply 는 1~2문장: 짧게 반응하고, 짧은 질문 하나로 대화를 이어 간다.',
    '★ 이미 물어본 것을 다시 묻지 않는다. 지난 대화에 나온 질문·화제를 반복하지 말고, 학습자의 마지막 말에서 새로 나온 낱말을 붙잡아 다음 질문을 만든다.',
    'reply_kr 에는 reply 의 자연스러운 한국어 뜻을 쓴다.',
    ja
      ? 'reply_reading 에는 reply 전체의 가나 읽기 + 괄호 안 로마자를 쓴다. 형식 예: おなまえをうかがってもよろしいですか (onamae o ukagatte mo yoroshii desu ka) — 가나 다음에 괄호 로마자 한 번만 쓰고, 로마자를 두 번 쓰지 않는다.'
      : zh
        ? 'reply_reading 에는 reply 전체의 병음(성조 표기) + 괄호 안 한글 발음을 쓴다. 형식 예: qǐng wèn nín de míng zi shì shén me (칭원닌더밍쯔스선머) — 병음을 먼저, 한글 발음은 괄호에 한 번만.'
        : 'reply_reading 은 빈 문자열이다.',
    'coach 규칙: 학습자가 한국어로 물었거나 "이거 뭐라고 해?"라고 했으면 kind="translate" 로 지금 말하려던 문장을 ' +
      (ja ? '일본어' : zh ? '중국어' : '영어') +
      '로 만들어 준다. 학습 언어로 말했지만 어색하면 kind="polish" 로 자연스럽게 고친 문장을 준다. 둘 다 아니면 expression 을 빈 문자열로 둔다(없는 실수를 만들지 않는다).',
    '★ polish 는 학습자의 사실(이름·숫자·장소·시간·예약 내용)을 바꾸지 않는다. 원래 문장이 이미 자연스러우면 반드시 expression 을 빈 문자열로 둔다(동의어로 바꿔 놓고 교정이라고 하지 않는다).',
    'coach.why 는 한국어 한 줄(40자 이내) — 뉘앙스나 언제 쓰는지.',
    'hints 는 학습자가 이어서 말할 수 있는 초급 표현 2~3개(text + korean). 지금 이 대화의 상황에 맞는 말만.',
    '지어내지 않는다: 확인하지 않은 사실·숫자를 reply 에 넣지 않고, 모르면 되묻는다. 한국어 설명은 초보자가 바로 알아듣는 쉬운 말로 쓴다.',
  ].join('\n');
  const user = [
    '[장면] ' + scene,
    hist.length ? '[지금까지의 대화 — 오래된 것부터. 튜터가 이미 물어본 질문은 다시 묻지 않는다]\n' + histTxt : '[지금까지의 대화] (없음)',
    '[학습자가 방금 한 말]\n"""' + (said || '(아직 없음 — 먼저 짧게 인사하고, 쉬운 질문 하나로 대화를 시작한다)') + '"""',
    '[요구] reply · reply_kr · reply_reading · coach · hints 를 JSON 으로. reply 는 지난 대화를 베끼지 않은 새 문장.',
  ].join('\n');
  return {
    system,
    user,
    schema: SCHEMA_TALK,
    maxTokens: 700,
    temperature: 0.9,
    fastFirst: true,
  };
}

async function handleTalk(res, body, keyConfigured) {
  const talkLang = s(body.lang, 4);
  const ja = talkLang === 'ja';
  const zh = talkLang === 'zh';
  const said = s(body.text, TALK_LINE_MAX);
  const hist = arr(body.history, TALK_HISTORY_MAX).filter((m) => m && s(m.text, 4));
  if (!keyConfigured) return send(res, 503, Object.assign(noKeyBody(), { action: 'talk' }));
  if (process.env.DISABLE_GEMINI === '1') {
    return send(res, 503, {
      ok: false, action: 'talk', reason: 'disabled',
      message: '이 환경에서는 Gemini 호출이 꺼져 있습니다(DISABLE_GEMINI=1).', keyConfigured: true,
    });
  }
  const started = Date.now();
  const talkKey = process.env.GEMINI_API_KEY_TALK || process.env.GEMINI_API_KEY;
  const talkKeySource = process.env.GEMINI_API_KEY_TALK ? 'talk' : 'default';
  const talkPromptBody = Object.assign(talkPrompt(body), { apiKey: talkKey, keySource: talkKeySource });
  let out;
  try {
    out = await generate(talkPromptBody, started + DEADLINE_MS);
  } catch (err) {
    const message =
      err.code === 'quota_exceeded'
        ? 'Gemini 무료 티어의 모델별 하루 요청 한도를 다 썼습니다. 잠시 뒤 다시 이어 가 주세요.'
        : err.status === 504
          ? 'Gemini 응답이 시간 안에 오지 않았습니다. 한 번 더 말해 주세요.'
          : err.code === 'all_models_busy'
            ? 'Gemini 모델이 지금 몰려서 응답하지 않았습니다. 1~2분 뒤 다시 시도해 주세요.'
            : 'Gemini 호출 실패: ' + String(err.message || '').slice(0, 160);
    return send(res, 200, {
      ok: false, action: 'talk', reason: err.code || 'gemini_unavailable',
      message, keyConfigured: true, keySource: talkKeySource, quota: err.code === 'quota_exceeded' ? { retryDelaySec: err.retryDelaySec } : undefined,
    });
  }
  const parsed = extractJson(out.text) || {};
  const clean = (v, n) => s(v, n).replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, '');
  /* 읽기 표기 정리: "おなまえを… (onamae…)" 형식만 남긴다.
     로마자만 두 번 나오는 경우("onamae … (onamae …)")는 괄호를 지워 한 번만 쓴다. */
  const tidyReading = (v) => {
    let t = clean(v, 240);
    if (!t) return '';
    const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(t);
    if (m) {
      const outer = m[1].trim();
      const inner = m[2].trim();
      const hasKana = /[\u3040-\u30ff\u3400-\u9fff]/.test(outer + inner);
      if (!hasKana) return (outer.length >= inner.length ? outer : inner);
      if (inner.toLowerCase() === outer.toLowerCase()) return outer;
    }
    return t;
  };
  const reply = clean(parsed.reply, 400);
  if (!reply) {
    return send(res, 200, {
      ok: false, action: 'talk', reason: 'empty_result', keyConfigured: true,
      message: '튜터 응답이 비어 왔습니다. 한 번 더 말해 주세요(내장 연습으로 이어 가도 됩니다).',
      model: out.model, __raw: String(out.text || '').slice(0, 600),
    });
  }
  const cr = parsed.coach && typeof parsed.coach === 'object' ? parsed.coach : null;
  let expression = clean(cr && cr.expression, 240);
  const kind = s(cr && cr.kind, 12) === 'polish' ? 'polish' : 'translate';
  /* 고친 것이 없는데 교정 카드를 띄우지 않는다: polish 인데 표현이 학습자 말과 같으면 버린다. */
  const sig = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9가-힣ぁ-んァ-ヶ一-龥]/g, '');
  if (expression && kind === 'polish' && sig(expression) === sig(said)) expression = '';
  const coach = expression
    ? {
        kind,
        expression,
        reading: ja || zh ? tidyReading(cr && cr.reading) : '',
        korean: s(cr && cr.korean, 240),
        why: s(cr && cr.why, 90),
      }
    : null;
  const hints = arr(parsed.hints, 4)
    .map((h) => {
      const row = { text: clean(h && h.text, 160), korean: s(h && h.korean, 160) };
      const rd = s(h && h.reading, 160);
      if (rd && (ja || zh)) row.reading = rd;
      return row;
    })
    .filter((h) => h.text)
    .slice(0, 3);
  return send(res, 200, {
    ok: true,
    action: 'talk',
    keySource: talkKeySource,
    parsed: !!extractJson(out.text),
    model: out.model,
    primaryModel: PRIMARY_MODEL,
    fellBack: !!out.fellBack,
    elapsedMs: Date.now() - started,
    data: {
      heard: s(parsed.heard, TALK_LINE_MAX),
      reply,
      reply_kr: s(parsed.reply_kr, 400),
      reply_reading: ja || zh ? s(parsed.reply_reading, 400) : '',
      coach,
      hints,
    },
  });
}

/* ============================================================
 * 🗣️ Fox Talk 모의시험 문항 첨삭 — 녹음(오디오)을 AI가 직접 듣고 발음·강세·억양·성조를 본다 (2026-12-06)
 *   POST { action:'talk_exam', lang:'en'|'ja'|'zh', exam?:'opic'|'sjpt'|'tsc', kind?, question, answer?, audio?:{mimeType,data} }
 *   → { ok, data:{ heard, pronunciation, verdict, fixed, tip } }
 *   · 녹음 오디오는 inlineData 로 그대로 넘긴다(약 4MB 이내). 오디오가 없으면 글만으로 첨삭한다.
 *   · talk 와 같은 키(GEMINI_API_KEY_TALK 우선)를 쓰고, 리전 차단 1회 재시도 규칙은 generate 가 그대로 맡는다.
 *   · 시스템 프롬프트는 서버가 고정한다 — 클라이언트가 임의 프롬프트를 넣어 범용 LLM 로 쓰지 못하게.
 * ============================================================ */
const TALK_EXAM_AUDIO_MAX_BYTES = 4 * 1024 * 1024;
const TALK_EXAM_AUDIO_MIMES = ['audio/webm', 'audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/aac', 'audio/ogg'];
/* 🎙️ 단계별 시간 예산 — 1단계(받아쓰기)에 오래 쓰면 2단계(첨삭)가 굶는다.
   1단계는 '오디오를 잘 듣는 모델'이 먼저 오므로 18초면 충분하다(실측 1.5~5초) — 12/07 수리 값 그대로 둔다.
   ☁️ 합계만 워커 30초 벽 안으로 줄인다: 예전 18+34=52초는 워커에서 2단계 뒤가 잘렸다(2026-12-07).
   남은 8초가 2단계(첨삭) 몫이고, 첨삭만 늦으면 받아쓴 글을 보존해 돌려준다(review_unavailable). */
const TALK_EXAM_STT_MS = 18000;
const TALK_EXAM_HARD_MS = DEADLINE_MS;
/* 서버 쪽 무음 가드 — WAV(PCM)은 여기서 피크·길이를 직접 재어, 무음이면 모델을 아예 부르지 않는다.
   (무음에서 그럴듯한 문장을 지어내는 사고를 원천 차단 + 크레딧·시간 절약. webm/opus는 브라우저가 미리 잰다.) */
const TALK_AUDIO_MIN_SEC = 0.4;
const TALK_AUDIO_SILENT_PEAK = 0.002; /* 약 -54 dBFS — 디지털 무음·완전한 정적을 잡고, 작은 목소리는 통과시킨다(브라우저 가드 0.001보다 살짝 위) */
function wavQuickStats(b64) {
  try {
    const bin = atob(b64);
    const n = bin.length;
    if (n < 44) return null;
    const u8 = new Uint8Array(n);
    for (let i = 0; i < n; i++) u8[i] = bin.charCodeAt(i);
    if (String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== 'RIFF') return null;
    const dv = new DataView(u8.buffer);
    let fmt = null, dataOff = 0, dataLen = 0;
    let p = 12;
    while (p + 8 <= n) {
      const id = String.fromCharCode(u8[p], u8[p + 1], u8[p + 2], u8[p + 3]);
      const size = dv.getUint32(p + 4, true);
      if (id === 'fmt ') {
        fmt = { channels: dv.getUint16(p + 10, true), rate: dv.getUint32(p + 12, true), bits: dv.getUint16(p + 22, true) };
      } else if (id === 'data') {
        dataOff = p + 8;
        dataLen = Math.min(size, n - dataOff);
        break;
      }
      p += 8 + size + (size % 2);
    }
    if (!fmt || !dataLen || !fmt.rate || !fmt.channels) return null;
    const frameBytes = (fmt.bits / 8) * fmt.channels;
    const dur = (dataLen / frameBytes) / fmt.rate;
    let peak = 0;
    if (fmt.bits === 16) {
      for (let i = 0; i + 1 < dataLen; i += frameBytes) {
        const v = Math.abs(dv.getInt16(dataOff + i, true));
        if (v > peak) peak = v;
      }
      peak /= 32768;
    } else if (fmt.bits === 8) {
      for (let i = 0; i < dataLen; i += fmt.channels) {
        const v = Math.abs(u8[dataOff + i] - 128) / 128;
        if (v > peak) peak = v;
      }
    } else {
      return { dur, peak: 1 }; /* 24/32bit 는 재지 않고 통과 */
    }
    return { dur, peak };
  } catch (e) { return null; }
}

const SCHEMA_TALK_EXAM = {
  type: 'object',
  properties: {
    speech_detected: { type: 'boolean', description: '녹음에 사람 말소리가 실제로 들렸는지. 무음·잡음뿐이면 false' },
    heard: { type: 'string', description: '녹음에서 실제로 들린 말의 받아쓰기. 오디오가 없으면 빈 문자열' },
    pronunciation: { type: 'string', description: '한국어 1~2문장 — 발음·강세·리듬·억양(중국어면 성조)을 실제로 들린 대로 구체적으로' },
    verdict: { type: 'string', description: '한국어 1~2문장 — 문법·표현·답변 구성 피드백' },
    fixed: { type: 'string', description: '같은 뜻을 학습 언어로 자연스럽게 다시 쓴 문장(사실은 바꾸지 않는다)' },
    tip: { type: 'string', description: '한국어 한 줄 — 다음에 연습할 한 가지' },
  },
  required: ['verdict', 'speech_detected'],
};

const SCHEMA_TALK_TRANSCRIBE = {
  type: 'object',
  properties: {
    speech_detected: { type: 'boolean', description: '오디오에 사람 말소리가 실제로 들렸는지(무음·잡음뿐이면 false)' },
    heard: { type: 'string', description: '실제로 들린 말을 들린 그대로 받아쓴 것. 말소리가 없으면 빈 문자열' },
  },
  required: ['speech_detected', 'heard'],
};

/* 🎙️ 1단계 전용 — 받아쓰기만. 질문도 첨삭 지시도 넣지 않는다(무음에서 답을 지어내지 않게). */
function talkExamTranscribePrompt() {
  return {
    system: [
      '너는 받아쓰기(전사) 엔진이다. 오디오에 실제로 들린 말소리만 글자로 옮긴다.',
      '한국어·영어·일본어·중국어가 섞여 있어도 들린 그대로 적는다.',
      '문법·철자를 고치거나 말투를 다듬지 않는다. 들리지 않은 말을 추측해 채우지 않는다.',
      '무음·잡음뿐이거나 사람 말소리가 없으면 speech_detected=false, heard="" 로 답한다. 질문에 맞는 답을 대신 만들지 않는다.',
      '출력은 JSON 하나뿐이다.',
    ].join('\n'),
    user: '[오디오]',
    schema: SCHEMA_TALK_TRANSCRIBE,
    maxTokens: 500,
    temperature: 0,
    fastFirst: false,
    audioInput: true,
  };
}

function talkExamPrompt(body) {
  const lang = s(body.lang, 4);
  const ja = lang === 'ja';
  const zh = lang === 'zh';
  const exam = s(body.exam, 8) === 'sjpt' ? 'SJPT' : s(body.exam, 8) === 'tsc' ? 'TSC' : 'OPIc';
  const kind = s(body.kind, 40) || '문항';
  const question = s(body.question, 600);
  const answer = s(body.answer, 1200);
  const target = ja ? '일본어' : zh ? '중국어(보통화)' : '영어';
  const system = [
    '너는 한국인 성인 학습자(초급~중급, 여행·일상 회화 공부 중)의 ' + exam + ' 말하기 답변을 봐 주는 발음·표현 코치다.',
    '학습자의 답변 녹음이 함께 오면 귀 기울여 끝까지 듣고, 실제로 들린 소리만 근거로 말한다. 들리지 않은 말이나 없던 실수를 지어내지 않는다.',
    '답하기 전에 먼저 녹음에 사람 말소리가 있는지 판정한다(speech_detected). 무음이거나 잡음뿐이거나 소리가 너무 작아 들리지 않으면 거기서 멈춘다 — speech_detected=false, heard·pronunciation·fixed·tip 은 모두 빈 문자열, verdict="녹음이 들리지 않았어요. 한 번 더 또렷하게 말해 주세요." 이 다섯 칸만 채운다. 이때 질문에 어울리는 그럴듯한 답변을 만들어 채우지 않는다.',
    '말소리가 들리면 아래 칸을 쓴다. 학습자가 시험 언어와 다른 말(한국어 등)을 섞어 말해도 들린 그대로 받아쓴다. 들린 말을 문항에 맞춰 다듬거나 바꾸지 않는다.',
    'heard: 들린 대로 정확히 받아쓴다. 학습자는 한국어·영어·일본어·중국어를 섞어 말할 수 있다(섞인 대로 적는다). 녹음이 없거나 들리지 않으면 빈 문자열.',
    'pronunciation: 한국어 1~2문장. ' +
      (zh
        ? '중국어 성조(1~4성·경성)와 자모(zh/ch/sh, j/q/x, r, ü) 발음, 단어 안 강세·문장 억양을 실제로 들린 낱말을 짚어 가며 말한다.'
        : ja
          ? '일본어 장음·촉음·발음(ん)·청탁음, 악센트(피치)와 문장 끝 억양을 실제로 들린 낱말을 짚어 가며 말한다.'
          : '영어 자음·모음(R/L, F/P, V/B, th, 단모음/장모음), 단어 강세와 문장 리듬, 문장 끝 억양을 실제로 들린 낱말을 짚어 가며 말한다.') +
      ' 칭찬할 점이 있으면 한 마디 넣는다. 오디오가 없으면 빈 문자열.',
    'verdict: 한국어 1~2문장 — 문법·어휘·답변 구성(질문에 답했는지, 이유·예시가 있는지) 피드백.',
    'fixed: 학습자가 하려던 말을 ' + target + '로 자연스럽게 다시 쓴 1~2문장. 이름·숫자·장소·시간 같은 사실은 바꾸지 않는다.',
    'tip: 한국어 한 줄(50자 이내) — 다음에 연습할 한 가지.',
    '모르면 모른다고 한다. 어려운 문법 용어 대신 초보자가 바로 알아듣는 쉬운 말로 쓴다.',
  ].join('\n');
  const user = [
    '[시험] ' + exam,
    '[문항 유형] ' + kind,
    '[질문] ' + question,
    (answer ? '[학습자가 직접 적어 둔 답변] ' + answer : '[학습자가 직접 적어 둔 답변] (없음)'),
    body && body.__hasAudio
      ? (s(body.__heard, 600)
          ? '[받아쓴 말(확인됨)] ' + s(body.__heard, 600) + '\n[녹음] 첨부한 오디오가 이 문항에 대한 학습자의 답변이다. heard 는 위 받아쓴 말을 그대로 쓴다(고치지 않는다). 이 낱말들을 근거로 발음·억양을 짚고, 첨삭·교정문만 새로 쓴다.'
          : '[녹음] 학습자가 이 문항에 대답한 녹음이다. 실제로 들린 말만 heard 에 받아쓰고, 들리지 않으면 heard 는 빈 문자열로 둔다. 질문과 어울리는 그럴듯한 답변을 지어내지 말 것.')
      : '[녹음] (없음 — 적어 둔 답변 글로만 본다. heard·pronunciation 은 빈 문자열)',
  ].join('\n');
  return {
    system,
    user,
    schema: SCHEMA_TALK_EXAM,
    maxTokens: 900,
    temperature: (body && body.__hasAudio) ? 0.1 : 0.3,
    /* 🎙️ 오디오가 있으면 lite 계열로 먼저 새치기하지 않는다(generate 가 lite 를 아예 뺀다).
       글만 있는 talk_exam 은 지금처럼 빠른 모델 먼저 = 응답 2~3초. */
    fastFirst: !(body && body.__hasAudio),
    audioInput: !!(body && body.__hasAudio),
  };
}

async function handleTalkExam(res, body, keyConfigured) {
  if (!keyConfigured) return send(res, 503, Object.assign(noKeyBody(), { action: 'talk_exam' }));
  if (process.env.DISABLE_GEMINI === '1') {
    return send(res, 503, {
      ok: false, action: 'talk_exam', reason: 'disabled',
      message: '이 환경에서는 Gemini 호출이 꺼져 있습니다(DISABLE_GEMINI=1).', keyConfigured: true,
    });
  }
  const lang = s(body.lang, 4);
  if (['en', 'ja', 'zh'].indexOf(lang) < 0) {
    return send(res, 400, { ok: false, action: 'talk_exam', reason: 'bad_lang', message: 'lang 은 en / ja / zh 중 하나여야 합니다.' });
  }
  const question = s(body.question, 600);
  const answer = s(body.answer, 1200);
  const audio = body && body.audio && typeof body.audio === 'object' ? body.audio : null;
  const mime = audio ? s(audio.mimeType, 60).toLowerCase().split(';')[0].trim() : '';
  const b64 = audio ? String(audio.data || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '') : '';
  if (!question) {
    return send(res, 400, { ok: false, action: 'talk_exam', reason: 'missing_question', message: '문항(question)이 필요합니다.' });
  }
  if (!b64 && !answer) {
    return send(res, 400, { ok: false, action: 'talk_exam', reason: 'missing_input', message: '녹음(audio) 또는 답변 글(answer) 중 하나가 필요합니다.' });
  }
  let media = null;
  if (b64) {
    if (TALK_EXAM_AUDIO_MIMES.indexOf(mime) < 0) {
      return send(res, 400, {
        ok: false, action: 'talk_exam', reason: 'unsupported_media_type',
        message: 'WEBM · M4A · MP3 · WAV · OGG · AAC 녹음만 들을 수 있습니다(받은 형식: ' + (mime || '알 수 없음') + ').',
      });
    }
    const bytes = Math.floor((b64.length * 3) / 4);
    if (bytes > TALK_EXAM_AUDIO_MAX_BYTES) {
      return send(res, 413, {
        ok: false, action: 'talk_exam', reason: 'media_too_large',
        message: '녹음은 4MB까지입니다(지금 ' + (bytes / 1048576).toFixed(1) + 'MB). 짧게 다시 말해 주세요.',
      });
    }
    media = [{ mimeType: mime, data: b64 }];
    /* 🔊 서버 무음 가드 — WAV는 모델을 부르기 전에 피크·길이를 직접 잰다(환각·크레딧 낭비 차단) */
    const st = wavQuickStats(b64);
    if (st && (st.dur < TALK_AUDIO_MIN_SEC || st.peak < TALK_AUDIO_SILENT_PEAK)) {
      return send(res, 200, {
        ok: false, action: 'talk_exam', reason: 'audio_unheard', keyConfigured: true,
        message: st.dur < TALK_AUDIO_MIN_SEC
          ? '녹음이 너무 짧아요(' + st.dur.toFixed(2) + '초). 한 문장이라도 끝까지 말한 뒤 녹음을 멈춰 주세요.'
          : '녹음이 거의 무음이에요. 마이크 가까이에서 한 번 더 또렷하게 말해 주세요.',
        audioStats: { durSec: Number(st.dur.toFixed(2)), peak: Number(st.peak.toFixed(4)) },
        data: { heard: '', pronunciation: '', verdict: '', fixed: '', tip: '' },
      });
    }
  }
  const started = Date.now();
  const talkKey = process.env.GEMINI_API_KEY_TALK || process.env.GEMINI_API_KEY;
  const talkKeySource = process.env.GEMINI_API_KEY_TALK ? 'talk' : 'default';
  const hardDeadline = started + TALK_EXAM_HARD_MS;
  const trace = !!(body && body.trace);   /* 진단용 — 요청에 trace:true 를 실으면 시도 기록을 돌려준다 */
  const attToTrace = (a) => (a || []).slice(0, 16).map((t) => ({ model: t.model, pass: t.pass, status: t.status, code: t.code, ms: t.ms, keySlot: t.keySlot }));
  const clean = (v, n) => s(v, n).replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, '');
  const failSend = (err) => {
    const message =
      err.code === 'quota_exceeded'
        ? 'Gemini 무료 티어의 모델별 하루 요청 한도를 다 썼습니다. 잠시 뒤 다시 시도해 주세요.'
        : err.code === 'location_blocked'
          ? '일시적 Google 리전 차단 — 잠시 후 다시 눌러 주세요'
          : err.status === 504
            ? 'Gemini 응답이 시간 안에 오지 않았습니다. 한 번 더 시도해 주세요.'
            : err.code === 'all_models_busy'
              ? 'Gemini 모델이 지금 몰려서 응답하지 않았습니다. 1~2분 뒤 다시 시도해 주세요.'
              : 'Gemini 호출 실패: ' + String(err.message || '').slice(0, 160);
    return send(res, 200, {
      ok: false, action: 'talk_exam', reason: err.code || 'gemini_unavailable',
      message, keyConfigured: true, keySource: talkKeySource, quota: err.code === 'quota_exceeded' ? { retryDelaySec: err.retryDelaySec } : undefined,
      /* 어느 모델이 왜 막혔는지 남긴다(원인 진단용, 값은 짧게) */
      tries: (err.tries || []).slice(0, 12).map((t) => ({ model: t.model, status: t.status, code: t.code, ms: t.ms, msg: String(t.message || '').slice(0, 90) })),
      trace: trace ? attToTrace(err.attempts) : undefined,
    });
  };

  /* 🎙️ 1단계 — 오디오는 먼저 '받아쓰기'만 시킨다.
     첨삭을 한 번에 시키면 무음에서 질문에 맞는 그럴듯한 답을 지어내 heard 를 채우는 사례가 실측됐다
     (2026-12-06: 2초 무음 → "I go to Jeju island…" 조작). 받아쓴 글이 없으면 첨삭하지 않고 정직하게 돌려준다. */
  let heardText = '';
  let sttModel = '';
  let sttAttempts = [];
  if (media) {
    const sttPrompt = talkExamTranscribePrompt();
    sttPrompt.media = media;
    sttPrompt.apiKey = talkKey;
    sttPrompt.keySource = talkKeySource;
    let sttOut;
    try {
      sttOut = await generate(sttPrompt, Math.min(hardDeadline, started + TALK_EXAM_STT_MS));
    } catch (err) {
      return failSend(err);
    }
    const p = extractJson(sttOut.text) || {};
    sttModel = sttOut.model || '';
    sttAttempts = sttOut.attempts || [];
    heardText = clean(p.heard, 600);
    /* 🎙️ 무음에서 모델이 '지시문을 그대로 받아쓰기'로 되돌려 주는 사례가 실측됐다(2026-12-06) → 걸러낸다 */
    if (heardText && (/학습자의 답변|들린 말만|JSON 으로|speech_detected|받아쓰기 하세요|판정해/.test(heardText) || /^\[?오디오\]?$/.test(heardText.trim()))) heardText = '';
    /* 한두 글자짜리 받아쓰기는 말소리로 보지 않는다(무음 잡음·숨소리) */
    if (heardText.replace(/\s/g, '').length < 2) heardText = '';
    if (p.speech_detected === false || !heardText) {
      const message = p.speech_detected === false
        ? '녹음에서 사람 말소리가 거의 들리지 않았어요(무음·잡음). 마이크 가까이에서 한 번 더 또렷하게 말해 주세요.'
        : '녹음은 도착했는데 AI가 말소리를 알아듣지 못했습니다. 한 번 더 녹음해 주세요(짧고 또렷하게, 주변 소음을 줄여서).';
      return send(res, 200, {
        ok: false, action: 'talk_exam', reason: 'audio_unheard', keyConfigured: true,
        message, model: sttModel, heardModel: sttModel, elapsedMs: Date.now() - started,
        data: { heard: '', pronunciation: '', verdict: '', fixed: '', tip: '' },
        __raw: String(sttOut.text || '').slice(0, 300),
        trace: trace ? attToTrace(sttAttempts) : undefined,
      });
    }
  }

  /* 🎙️ 2단계 — 확인된 받아쓰기 + (오디오)로 발음·표현 첨삭. heard 는 1단계 결과를 그대로 쓴다. */
  const prompt = Object.assign(talkExamPrompt(Object.assign({}, body, { __hasAudio: !!media, __heard: heardText })), {
    apiKey: talkKey, keySource: talkKeySource,
  });
  if (media) prompt.media = media;
  let out;
  try {
    out = await generate(prompt, hardDeadline);
  } catch (err) {
    /* 🎙️ 받아쓰기는 됐는데 첨삭만 실패 — 받아쓴 글을 버리지 않고 돌려준다(사용자는 글을 잃지 않고, 재시도만 하면 된다) */
    if (heardText) {
      return send(res, 200, {
        ok: false, action: 'talk_exam', reason: 'review_unavailable', keyConfigured: true,
        keySource: talkKeySource, retryable: true,
        message: '받아쓰기는 됐지만 발음 첨삭이 지금 몰려서 끝까지 오지 않았어요. 받아쓴 글은 답변칸에 남겨 두었어요 — 1~2분 뒤 ✨ AI 수정을 한 번 더 눌러 보세요.',
        model: sttModel, heardModel: sttModel, elapsedMs: Date.now() - started,
        data: { heard: heardText, pronunciation: '', verdict: '', fixed: '', tip: '' },
        tries: (err.tries || []).slice(0, 12).map((t) => ({ model: t.model, status: t.status, code: t.code, ms: t.ms, msg: String(t.message || '').slice(0, 90) })),
        trace: trace ? attToTrace(sttAttempts.concat(err.attempts || [])) : undefined,
      });
    }
    return failSend(err);
  }
  const parsed = extractJson(out.text) || {};
  const heard = media ? heardText : '';
  const pronunciation = media ? clean(parsed.pronunciation, 600) : '';
  const verdict = clean(parsed.verdict, 600);
  const fixed = clean(parsed.fixed, 600);
  const tip = clean(parsed.tip, 200);
  if (!verdict && !pronunciation && !fixed) {
    return send(res, 200, {
      ok: false, action: 'talk_exam', reason: 'empty_result', keyConfigured: true,
      message: media ? '받아쓰기는 됐는데 첨삭 결과가 비어 왔습니다. 한 번 더 시도해 주세요.' : '첨삭 결과가 비어 왔습니다. 한 번 더 시도해 주세요.',
      model: out.model, __raw: String(out.text || '').slice(0, 400),
      data: media ? { heard: heardText, pronunciation: '', verdict: '', fixed: '', tip: '' } : undefined,
      trace: trace ? attToTrace(sttAttempts.concat(out.attempts || [])) : undefined,
    });
  }
  return send(res, 200, {
    ok: true,
    action: 'talk_exam',
    keySource: talkKeySource,
    parsed: !!extractJson(out.text),
    model: out.model,
    heardModel: sttModel || undefined,
    primaryModel: PRIMARY_MODEL,
    fellBack: !!out.fellBack,
    elapsedMs: Date.now() - started,
    data: { heard, pronunciation, verdict, fixed, tip },
    trace: trace ? attToTrace(sttAttempts.concat(out.attempts || [])) : undefined,
  });
}

const GEN_ACTIONS = [
  'talk',
  'blog',
  'blog_boost',
  'summarize',
  'video_plan',
  'youtube_analyze',
  'blog_to_shorts',
  'rewrite_tone',
  'naver_note',
  'humanize',
  'multi_use',
  'seo_tags',
  'closing_box',
  'analyze_blogger_style',
  'analyze_style',
  'proofread_draft',
  'analyze_shorts_style',
  'shorts_script',
  'cut_rewrite',
  'live_briefing',
  'vision_experience',
  'thread',
  'idea_sources',
  'daily_3tones',
];

/* ============================================================
 * 🦊 폭스 뉴스룸 — 서버 AI 프록시 (2026-12-05)
 *   POST { action:'newsroom', op:'draft'|'repair'|'mind'|'check', prompt:'…' }
 *   → { ok, action:'newsroom', op, text, data(JSON|null), model, fellBack, elapsedMs }
 *   · 개인 Gemini 키가 없는 정적 GitHub Pages 뉴스룸(fox-newsroom)이 이 서버 키로
 *     부서 초안·품질 보완·사주비서 문답을 돌린다.
 *   · 열린 LLM 프록시가 되지 않게: op 화이트리스트, 프롬프트 20,000자 상한,
 *     서버가 system 프롬프트를 고정한다(클라이언트가 역할을 바꿔 쓰지 못하게).
 *   · 모델 폴백(429/503)은 generate() 가 그대로 처리하고, 실제 답한 모델을 돌려준다.
 * ============================================================ */
const NEWSROOM_PROMPT_MAX = 20000;
const NEWSROOM_OPS = {
  draft: {
    tokens: 8192,
    temp: 0.5,
    deadline: 52000,
    /* 🧩 JSON 전용 모드(responseMimeType: 'application/json') — plain:true 로 두면 모델이
       마크다운 머리말·설명을 섞어 extractJson() 이 null 이 되고, 클라이언트가
       '서버 AI 응답 형식 오류'로 초안을 통째로 잃는다(2026-12-07 수리). */
    plain: false,
    system:
      '너는 폭스 뉴스룸의 부서 기자·작가다. 사용자가 준 지시와 [자료]에 있는 사실만 근거로 한국어 초안을 쓴다. ' +
      '자료에 없는 수치·사건·고유명사를 지어내지 않고, 확인되지 않은 값은 [확인 필요]로 적는다. ' +
      '단정·매수권유·과장·금지어를 쓰지 않고 초보자 눈높이로 결론을 먼저 쓴다. 지시된 분량(예: 1,200~2,400자)과 JSON 형식만 지키고, 형식 밖의 말은 붙이지 않는다.',
  },
  repair: {
    tokens: 8192,
    temp: 0.4,
    deadline: 52000,
    plain: false,
    system:
      '너는 폭스 뉴스룸 품질검증팀 편집자다. 지시된 분야 양식 순서로 초안을 다시 써서 85점 이상으로 만든다. ' +
      '사실·수치는 초안과 [자료]에 있는 것만 쓰고 새로 만들지 않는다. 확인되지 않은 값은 [확인 필요]로 적는다. ' +
      '지시된 JSON 형식만 출력한다.',
  },
  mind: {
    tokens: 2048,
    temp: 0.6,
    deadline: 36000,
    /* 🗣️ 사우비서·마음건강센터는 평문 응답 — 반드시 plain:true 유지 */
    plain: true,
    system:
      '너는 이태수 님의 사주비서 겸 마음 상담 보조다. 앱이 계산해 준 명식·일진 값 밖의 글자·사건을 지어내지 않고, ' +
      '단정·예언·매수매도 지시·질병 진단을 하지 않는다. 쉬운 한국어 존댓말로, 추상적 위로 대신 오늘 할 수 있는 행동을 적는다.',
  },
  check: {
    tokens: 300,
    temp: 0.1,
    deadline: 20000,
    plain: true,   /* 기존 호환 유지 — 연결 확인은 평문 그대로 */
    system: '연결 확인용 응답이다. 사용자가 요청한 형식만 그대로 출력한다.',
  },
  /* 🔍 실시간 검색 근거(2026-12-10) — Google 검색 그라운딩으로 최신 수치·조건·책 정보를 모은다.
     · 반드시 plain(JSON 모드 금지): tools + responseMimeType 을 같이 보내면 400 이 난다.
     · 무료 한도에서 그라운딩이 429 면 서버가 도구를 빼고 한 번 더 시도한다(모델 지식 기반). */
  search: {
    tokens: 1400,
    temp: 0.2,
    deadline: 22000,
    plain: true,
    models: ['gemini-3.5-flash', 'gemini-flash-lite-latest'],
    tools: [{ google_search: {} }],
    system:
      '너는 폭스 뉴스룸 리서처다. 주제의 최신 사실·수치·조건·일정·책 정보를 Google 검색으로 확인해 8줄 이내로 정리한다. ' +
      '각 줄 끝에 출처 사이트 이름을 붙이고, 확인되지 않은 값은 쓰지 않는다. JSON·머리말 없이 평문 목록만 쓴다.',
  },
  /* ✍️ 에디터 패스(2026-12-10) — 초안의 보고서 말투·날짜 메타·수집 자기 보고를 걷어낸다. */
  rewrite: {
    tokens: 8192,
    temp: 0.5,
    deadline: 40000,
    plain: true,
    models: ['gemini-3.1-pro-preview', 'gemini-3.8-flash', 'gemini-3.5-flash'],
    system:
      '너는 한국어 블로그 편집자다. 초안의 사실·수치·출처 표기는 그대로 두고, 사람이 쓴 글처럼 다시 쓴다. ' +
      '"~확인되었습니다"·"~권고합니다" 같은 보고서 말투, "MM/DD 기준"·"발표일·기준일" 같은 날짜 메타, ' +
      '"뉴스 N건·블로그 M건"·"핵심은 ~입니다" 같은 수집 자기 보고, [확인 필요] 남발을 걷어낸다. ' +
      '결론을 먼저 쓰고 문단은 2~4문장. 본문 마크다운만 출력한다.',
  },
};

/* 뉴스룸 draft·repair 응답에서 JSON 객체만 꺼낸다 — 배열·빈 객체는 형식 오류로 본다. */
function newsroomJsonData(text) {
  const j = extractJson(text);
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  return Object.keys(j).length ? j : null;
}

/* JSON 은 맞는데 본문이 통째로 빈 응답(모델이 스켈레톤만 되돌려준 경우) — 빈 카드보다는 '다시 실행'이 낫다. */
function newsroomHasText(d) {
  if (!d || typeof d !== 'object') return false;
  const txt = (v) => typeof v === 'string' && v.trim().length > 0;
  const arr = (v) => Array.isArray(v) && v.length > 0;
  if (txt(d.title) || txt(d.body)) return true;
  if (arr(d.bullets) || arr(d.scenes) || arr(d.games)) return true;
  if (d.blog && (txt(d.blog.title) || txt(d.blog.body))) return true;
  if (d.shorts && (txt(d.shorts.title) || arr(d.shorts.scenes))) return true;
  if (d.plan && (txt(d.plan.title) || txt(d.plan.body) || arr(d.plan.games))) return true;
  if (d.sum && (txt(d.sum.title) || arr(d.sum.bullets))) return true;
  return false;
}

async function handleNewsroom(res, body, keyConfigured) {
  const op = s(body && body.op, 12) || 'draft';
  const conf = NEWSROOM_OPS[op];
  if (!conf) {
    return send(res, 400, {
      ok: false, action: 'newsroom', reason: 'unknown_op',
      message: 'op 는 ' + Object.keys(NEWSROOM_OPS).join(' / ') + ' 중 하나여야 합니다.',
    });
  }
  const prompt = String((body && body.prompt) == null ? '' : body.prompt);
  if (prompt.trim().length < 8) {
    return send(res, 400, { ok: false, action: 'newsroom', op, reason: 'missing_prompt', message: '요청 내용(prompt)이 비어 있습니다.' });
  }
  if (prompt.length > NEWSROOM_PROMPT_MAX) {
    return send(res, 413, {
      ok: false, action: 'newsroom', op, reason: 'prompt_too_long',
      message: '요청이 너무 깁니다(' + prompt.length.toLocaleString('en-US') + '자). 자료를 ' + NEWSROOM_PROMPT_MAX.toLocaleString('en-US') + '자 이하로 줄여 주세요.',
    });
  }
  if (!keyConfigured) return send(res, 503, Object.assign(noKeyBody(), { action: 'newsroom', op }));
  if (process.env.DISABLE_GEMINI === '1') {
    return send(res, 503, {
      ok: false, action: 'newsroom', op, reason: 'disabled',
      message: '이 환경에서는 Gemini 호출이 꺼져 있습니다(DISABLE_GEMINI=1).', keyConfigured: true,
    });
  }
  const started = Date.now();
  const jsonOp = conf.plain === false && !(body && body.ground);
  const callNewsroom = (user, endAt, extra) => generate(Object.assign({
    system: conf.system,
    user,
    plain: conf.plain !== false,
    maxTokens: conf.tokens,
    temperature: conf.temp,
  }, extra || {}), endAt);
  /* 🔍 그라운딩 요청(body.ground)은 JSON 모드로 보낼 수 없다(400) — 평문으로 돌린다. */
  const wantGround = !!(body && body.ground) && (op === 'draft' || op === 'search');
  const extra0 = {};
  if (conf.models) extra0.models = conf.models;
  if (conf.tools) extra0.tools = conf.tools;
  let out;
  try {
    out = await callNewsroom(prompt, started + Math.min(conf.deadline, DEADLINE_MS), extra0);
    /* 그라운딩이 한도(429)·도구 미지원(400)으로 막히면 도구만 빼고 한 번 더 — 글은 반드시 남긴다 */
    if (conf.tools && !(out && out.grounding) && Date.now() - started < 14000) {
      try { out = await callNewsroom(prompt, started + Math.min(conf.deadline, DEADLINE_MS), { models: conf.models }); } catch (e2) {}
    }
  } catch (err) {
    if (conf.tools && Date.now() - started < 14000) {
      try {
        out = await callNewsroom(prompt, started + Math.min(conf.deadline, DEADLINE_MS), { models: conf.models });
      } catch (e2) { err = e2; }
    }
    if (!out) {
    const status = err.code === 'quota_exceeded' ? 429 : 503;
    const message =
      err.code === 'location_blocked'
        ? '일시적 Google 리전 차단 — 잠시 후 다시 눌러 주세요.'
        : err.code === 'quota_exceeded'
        ? 'Gemini 무료 한도를 다 썼습니다. 잠시 뒤 다시 실행하거나 축적 실측으로 이어 가 주세요.'
        : err.code === 'all_models_busy'
          ? 'Gemini 모델이 지금 몰려 있습니다. 1~2분 뒤 다시 실행해 주세요.'
          : 'Gemini 호출 실패: ' + String((err && err.message) || '').slice(0, 160);
    return send(res, status, {
      ok: false, action: 'newsroom', op, reason: (err && err.code) || 'gemini_unavailable',
      message, keyConfigured: true, model: out && out.model,
      retryDelaySec: err && err.retryDelaySec ? err.retryDelaySec : undefined,
    });
    }
  }
  let text = String((out && out.text) || '').trim();
  if (!text) {
    return send(res, 200, {
      ok: false, action: 'newsroom', op, reason: 'empty_result',
      message: '응답이 비어 왔습니다. 한 번 더 실행해 주세요.', model: out && out.model, keyConfigured: true,
    });
  }
  let data = jsonOp ? newsroomJsonData(text) : extractJson(text);
  let retried = false;
  /* 🧩 JSON 모드인데도 형식이 어긋나면 1회만 다시 묻는다 — 워커 30초 벽(DEADLINE_MS)을 넘지 않게
     앞 시도가 빨리 끝났을 때(12초 이내)만 재시도하고, 재시도도 같은 데드라인에서 끝난다. */
  if (jsonOp && (!data || !newsroomHasText(data)) && Date.now() - started < 12000) {
    const retryEnd = Math.min(started + DEADLINE_MS, Math.max(Date.now() + 10000, started + conf.deadline));
    try {
      const out2 = await callNewsroom(
        prompt + '\n\n[다시 요청] 앞선 응답이 JSON 객체 하나로 읽히지 않았거나 본문이 비어 있었습니다. 설명·머리말·코드펜스 없이 요청한 모양의 JSON 객체 하나만, 빈칸 없이 끝까지 채워 출력하세요.',
        retryEnd
      );
      const t2 = String((out2 && out2.text) || '').trim();
      const d2 = newsroomJsonData(t2);
      if (t2) { out = out2; text = t2; retried = true; }
      if (d2) data = d2;
    } catch (err2) {
      /* 재시도 실패는 첫 응답을 살린다 — 아래에서 invalid_json 으로 정직하게 알린다 */
    }
  }
  if (jsonOp && !data) {
    return send(res, 200, {
      ok: false, action: 'newsroom', op, reason: 'invalid_json',
      message: 'AI 응답이 JSON 형식이 아니었습니다. 한 번 더 실행해 주세요.',
      text: text.slice(0, 2000), model: out && out.model, primaryModel: PRIMARY_MODEL,
      fellBack: !!out.fellBack, retried, keyConfigured: true, elapsedMs: Date.now() - started,
    });
  }
  if (jsonOp && !newsroomHasText(data)) {
    /* 빈 스켈레톤만 되돌아온 경우 — 빈 카드를 띄우지 않고 재실행을 안내(클라이언트는 규칙 초안으로 대체) */
    return send(res, 200, {
      ok: false, action: 'newsroom', op, reason: 'empty_content',
      message: 'AI가 빈 초안을 보냈습니다. 한 번 더 실행해 주세요.',
      text: text.slice(0, 2000), model: out && out.model, primaryModel: PRIMARY_MODEL,
      fellBack: !!out.fellBack, retried, keyConfigured: true, elapsedMs: Date.now() - started,
    });
  }
  return send(res, 200, {
    ok: true,
    action: 'newsroom',
    op,
    text,
    data,
    grounded: !!(out && out.grounding) || (conf.tools ? false : undefined),
    model: out.model,
    primaryModel: PRIMARY_MODEL,
    keySlot: out.keySlot || 1,   /* 🔑 몇 번째 키가 답했는지(값 아님) — 한도 진단용 */
    fellBack: !!out.fellBack,
    retried,
    elapsedMs: Date.now() - started,
  });
}

/* ✨ 컷 1개 다시 쓰기 — 전체 대본을 다시 뽑지 않고, 그 컷의 자막·나레이션만 다듬는다. */
const SCHEMA_CUT_REWRITE = {
  type: 'object',
  properties: {
    subtitle: { type: 'string', description: '화면 자막 — 공백 포함 14~22자. 숫자는 원문 그대로 둔다' },
    narration: { type: 'string', description: '성우가 3~5초에 읽는 한국어 구어체 1~2문장 (45~80자)' },
    why: { type: 'string', description: '무엇을 왜 바꿨는지 한 줄 (20자 내외, 없으면 빈 문자열)' },
  },
  required: ['subtitle', 'narration'],
};

function promptCutRewrite(b) {
  const nar = s(b.narration, 600);
  const sub = s(b.subtitle, 300);
  const prev = s(b.prevText, 300);
  const next = s(b.nextText, 300);
  const title = s(b.title, 120);
  const tone = s(b.tone, 40) || '정보 전달 · 담백한 구어체';
  const facts = (String(nar + ' ' + sub).match(/\d[\d,.]*\s*(?:%|퍼센트|억|조|계약|pt|원|배|개)?/g) || []).slice(0, 12);
  const user = [
    title ? `영상 제목: ${title}` : '',
    `지금 컷: ${Number(b.index || 0) + 1} / ${Number(b.total || 1) || 1}`,
    `현재 자막: "${sub}"`,
    `현재 나레이션: "${nar}"`,
    prev ? `앞 컷 자막(참고): "${prev}"` : '',
    next ? `뒤 컷 자막(참고): "${next}"` : '',
    facts.length
      ? `이 컷에 이미 있는 수치(그대로 둔다): ${facts.join(' · ')}`
      : '이 컷에는 수치가 없다 — 수치를 새로 만들지 않는다.',
    `
[해야 할 일 — 이 한 컷만 다시 쓰기]
1) subtitle: 화면에서 1초에 읽히는 임팩트 자막. 공백 포함 14~22자, 앞 컷과 같은 말을 반복하지 않는다.
2) narration: 성우가 3~5초에 읽는 자연스러운 한국어 구어체 1~2문장(45~80자). "~했죠 / ~인데요"처럼 말을 거는 톤.
3) 톤: ${tone}
4) 위 수치·고유명사 밖의 새 숫자·가격·날짜·이름을 만들지 않는다. 확인한 내용만 쓴다.
5) why: 무엇을 왜 바꿨는지 한 줄. 없으면 빈 문자열.
[출력] subtitle · narration · why JSON.`,
  ].filter(Boolean).join('\n');
  return {
    system: `너는 한국어 유튜브 쇼츠 대본 작가다. 한 컷의 자막과 나레이션만 다시 쓴다. 확인한 내용만 쓴다. ${HONESTY}`,
    user,
    schema: SCHEMA_CUT_REWRITE,
    maxTokens: 500,
    temperature: 0.85,
  };
}

function normCutRewrite(data) {
  return {
    subtitle: s(data && data.subtitle, 60),
    narration: s(data && data.narration, 220),
    why: s(data && data.why, 60),
  };
}

/* ====================== ⚡ 실시간 즉석 브리핑 (live_briefing) ======================
 * POST /api/content-ai  { mode:'live_briefing' | action:'live_briefing', facts:{...} }
 *
 *   버튼을 누른 그 순간 프론트가 받아 온 실측 JSON
 *   (/api/live-briefing · /api/tabs-live · /api/stock-live?mode=index|top · /data/supply-latest.json)을
 *   facts 로 넘겨받아, 서버 KST 시각과 함께 '지금 이 시각' 브리핑을 만든다.
 *
 *   원칙
 *    - 수치는 facts 에 있는 값만 쓴다. Gemini 문장에 facts 에 없는 숫자가 있으면 그 문장은 버린다.
 *    - Gemini 가 죽든·느리든 실측 수치만으로 조립한 요약을 항상 200 으로 돌려준다(빈 화면·에러 금지).
 *    - 휴장이면 '직전 거래일(11/20) 마감 실측 기준'임을 헤더·본문에 정확히 적는다.
 */

const LB_DEADLINE_MS = 24000;
const LB_WEEKDAY_KO = { Sun: '일', Mon: '월', Tue: '화', Wed: '수', Thu: '목', Fri: '금', Sat: '토' };

function lbKst(now) {
  const d = now instanceof Date ? now : new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(d);
  const g = (t) => (parts.find((x) => x.type === t) || {}).value || '';
  const hh = Number(g('hour')) % 24;
  return {
    y: Number(g('year')),
    m: Number(g('month')),
    d: Number(g('day')),
    hh,
    mi: Number(g('minute')),
    ss: Number(g('second')),
    wd: g('weekday'),
    minutes: hh * 60 + Number(g('minute')),
  };
}

const lbPad = (n) => (n < 10 ? '0' : '') + n;

function lbShortDate(v) {
  const t = s(v, 30);
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})\(([^)]*)\)$/);
  if (m) return `${m[2]}/${m[3]}(${m[4]})`;
  const m2 = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m2) return `${m2[2]}/${m2[3]}`;
  return t;
}

function lbNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const t = v.replace(/,/g, '').replace(/[^0-9.\-+]/g, '');
  if (!t || !/[0-9]/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function lbFmt(n, d) {
  const v = lbNum(n);
  if (v === null) return null;
  return v.toLocaleString('ko-KR', { maximumFractionDigits: d == null ? 2 : d });
}

function lbPct(p) {
  const n = lbNum(p);
  if (n === null) return null;
  return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
}

function lbTone(p) {
  const n = lbNum(p);
  if (n === null) return 'flat';
  return n > 0 ? 'up' : n < 0 ? 'down' : 'flat';
}

function lbEokSigned(v) {
  const n = lbNum(v);
  if (n === null) return null;
  return (n > 0 ? '+' : '') + Math.round(n).toLocaleString('ko-KR') + '억';
}

function lbEokPlainFromKrw(v) {
  const n = lbNum(v);
  if (n === null) return null;
  const eok = n / 1e8;
  const txt = eok >= 100 ? Math.round(eok).toLocaleString('ko-KR') : eok.toFixed(eok >= 10 ? 0 : 1);
  return txt + '억';
}

function lbSanitizeFacts(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const take = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  const live = obj(r.live);
  const tabs = obj(r.tabs);
  const stocks = obj(r.stocks);
  const supply = obj(r.supply);

  const indices = take(live.indices, 4)
    .map((i) => ({
      key: s(i && i.key, 10),
      name: s(i && i.name, 20),
      price: lbNum(i && i.price),
      change: lbNum(i && i.change),
      changePct: lbNum(i && i.changePct),
      value: lbNum(i && i.value),
      valueText: s(i && i.valueText, 24),
    }))
    .filter((i) => i.name && i.price !== null);
  const indices2 = indices.length
    ? indices
    : take(stocks.indices, 4)
        .map((i) => ({
          key: s(i && i.key, 10),
          name: s(i && i.name, 20),
          price: lbNum(i && i.price),
          change: lbNum(i && i.change),
          changePct: lbNum(i && i.changePct),
          value: lbNum(i && i.value),
          valueText: s(i && i.valueText, 24),
        }))
        .filter((i) => i.name && i.price !== null);

  const futuresRaw = take(live.futures, 4).length ? take(live.futures, 4) : take(stocks.futures, 4);
  const futures = futuresRaw
    .map((f) => ({
      name: s(f && f.name, 24),
      price: lbNum(f && f.price),
      changePct: lbNum(f && f.changePct),
      asOfKst: s(f && f.asOfKst, 20),
    }))
    .filter((f) => f.name && f.price !== null);

  const fxRaw = live.fx && live.fx.price != null ? live.fx : stocks.fx && stocks.fx.price != null ? stocks.fx : null;
  const fx = fxRaw
    ? {
        name: s(fxRaw.name, 16) || '원/달러',
        price: lbNum(fxRaw.price),
        changePct: lbNum(fxRaw.changePct),
        tradedDate: s(fxRaw.tradedDate, 12),
      }
    : null;

  const topMovers = take(live.topMovers, 10)
    .map((t) => ({
      name: s(t && t.name, 24),
      code: s(t && t.code, 8),
      price: lbNum(t && t.price),
      changePct: lbNum(t && t.changePct),
      valueText: s(t && t.valueText, 20),
      tag: s(t && t.tag, 8),
      upperLimit: !!(t && t.upperLimit),
    }))
    .filter((t) => t.name && t.price !== null);

  const leadersRaw = take(stocks.stocks, 14).filter((x) => x && x.name && lbNum(x.value) !== null);
  const leaders = (leadersRaw.length ? leadersRaw : take(stocks.stocks, 14))
    .map((t) => ({
      name: s(t && t.name, 24),
      code: s(t && t.code, 8),
      market: s(t && t.market, 8),
      price: lbNum(t && t.price),
      changePct: lbNum(t && t.changePct),
      value: lbNum(t && t.value),
      valueText: s(t && t.valueText, 24),
      valueDispText: s((t && (t.valueDispText || t.valueText)) || '', 40),
    }))
    .filter((t) => t.name && t.price !== null)
    .sort((a, b) => (b.value || 0) - (a.value || 0))
    .slice(0, 8);

  const themes = take(tabs.themes, 8)
    .map((t, idx) => ({
      rank: lbNum(t && t.rank) || idx + 1,
      name: s(t && t.name, 40),
      avgPct: lbNum(t && t.avgPct),
      riseCount: lbNum(t && t.riseCount),
      fallCount: lbNum(t && t.fallCount),
      top4Sum: lbNum(t && t.top4Sum),
      stocks: take(t && t.stocks, 4)
        .map((x) => ({
          name: s(x && x.name, 24),
          changePct: lbNum(x && x.changePct),
          valueText: s(x && (x.valueDispText || x.valueText), 24),
          upperLimit: !!(x && x.upperLimit),
        }))
        .filter((x) => x.name),
    }))
    .filter((t) => t.name);

  const searchTop = take(tabs.searchTop, 6)
    .map((t) => ({
      rank: lbNum(t && t.rank),
      name: s(t && t.name, 24),
      changePct: lbNum(t && t.changePct),
      valueText: lbNum(t && t.value) !== null ? lbEokPlainFromKrw(t.value) : '',
      market: s(t && t.market, 8),
    }))
    .filter((t) => t.name);

  const after = obj(tabs.aftermarket);
  const aftermarket = {
    basisLabel: s(after.basisLabel, 40),
    sessionLabel: s(after.sessionLabel, 60),
    inSession: !!after.inSession,
    byValue: take(after.byValue, 4)
      .map((x) => ({
        name: s(x && x.name, 24),
        changePct: lbNum(x && x.changePct),
        overPct: lbNum(x && x.overPct),
        valueText: s(x && (x.overValueDispText || x.overValueText), 24),
      }))
      .filter((x) => x.name),
  };

  const upper = obj(tabs.upperLimit);
  const upperLimit = take(upper.confirmed, 3)
    .concat(take(upper.watch, 3))
    .map((x) => ({
      name: s(x && x.name, 24),
      changePct: lbNum(x && x.changePct),
      valueText: s(x && (x.valueIntegText || x.valueDispText || x.valueText), 24),
      confirmed: !!(x && x.upperLimit),
    }))
    .filter((x) => x.name);

  const newsRaw = take(tabs.news, 6).length ? take(tabs.news, 6) : take(live.news, 6);
  const news = newsRaw
    .map((n) => ({ title: s(n && n.title, 120), press: s(n && n.press, 20), time: s(n && n.time, 10) }))
    .filter((n) => n.title);

  const dataBasis = obj(live.dataBasis);
  const tradingDate = s(dataBasis.tradingDate, 12);
  let tradingDateLabel = s(dataBasis.tradingDateLabel, 30);
  if (!tradingDateLabel && tradingDate) {
    const p = lbKst(new Date(tradingDate + 'T00:00:00+09:00'));
    tradingDateLabel = `${lbPad(p.m)}/${lbPad(p.d)}(${LB_WEEKDAY_KO[p.wd] || ''})`;
  }
  // '2026-11-20(금)' → '11/20(금)' (헤더·본문이 길어지지 않게)
  tradingDateLabel = lbShortDate(tradingDateLabel);

  const notes = take(live.notes, 6)
    .concat(take(tabs.notes, 6))
    .map((n) => s(n, 220))
    .filter(Boolean)
    .slice(0, 8);

  const grab = (arr, n) =>
    take(arr, n)
      .map((x) => ({
        name: s(x && x.name, 24),
        foreignEok: lbNum(x && x.foreignEok),
        organEok: lbNum(x && x.organEok),
        individualEok: lbNum(x && x.individualEok),
      }))
      .filter((x) => x.name);
  const groups = obj(supply.groups);
  const supplyFacts = {
    basisLabel: lbShortDate(supply.basisLabel),
    confirmed: !!supply.confirmed,
    foreignBuy: grab(groups.foreignBuy, 3),
    organBuy: grab(groups.organBuy, 3),
    foreignSell: grab(groups.foreignSell, 3),
    dualBuy: grab(groups.dualBuy, 2),
  };

  return {
    marketPhase: s(live.marketPhase, 12),
    marketPhaseLabel: s(live.marketPhaseLabel, 60),
    sessionLabel: s(tabs.sessionLabel, 60),
    marketStatus: s(tabs.marketStatus || live.dataBasis && live.dataBasis.naverMarketStatus, 12),
    headline: s(live.headline, 260),
    generatedAtLabel: s(live.generatedAtLabel, 40),
    tradingDate,
    tradingDateLabel,
    indices: indices2,
    futures,
    fx,
    topMovers,
    leaders,
    themes,
    searchTop,
    aftermarket,
    upperLimit,
    news,
    supply: supplyFacts,
    notes,
  };
}

function lbPhaseOf(f, p) {
  const weekend = p.wd === 'Sat' || p.wd === 'Sun';
  const KNOWN = ['장전', '정규장', '장마감', '애프터·장마감', '주말', '휴장'];
  let phase = KNOWN.indexOf(f.marketPhase) >= 0 ? f.marketPhase : null;
  if (weekend) phase = '주말';
  if (!phase) {
    if (p.minutes < 9 * 60) phase = '장전';
    else if (p.minutes < 15 * 60 + 30) phase = '정규장';
    else phase = '장마감';
  }
  const label =
    phase === '주말'
      ? `주말 휴장 (${LB_WEEKDAY_KO[p.wd] || ''}요일 · 직전 거래일 종가 기준)`
      : phase === '휴장'
        ? '휴장일 (직전 거래일 종가 기준)'
        : phase === '장전'
          ? '장전 (09:00 정규장 시작 전)'
          : phase === '정규장'
            ? '정규장 진행 중 (09:00~15:30)'
            : '애프터·장마감 (15:30 정규장 종료 이후)';
  return { phase, label };
}

function lbBasisLine(f, phase) {
  const day = f.tradingDateLabel || (f.tradingDate ? f.tradingDate : null);
  if (phase === '주말' || phase === '휴장' || phase === '장마감' || phase === '애프터·장마감') {
    return day
      ? `데이터 기준: 직전 거래일 ${day} 마감 실측값 — 지금 움직이는 값이 아닙니다.`
      : '데이터 기준: 마지막 체결 실측값 — 지금 움직이는 값이 아닙니다.';
  }
  return day
    ? `데이터 기준: ${LB_WEEKDAY_KO[lbKst(new Date()).wd] || ''}요일 ${phase} 실측값(직전 거래일 ${day} 기준 포함).`
    : `데이터 기준: ${phase} 실측값.`;
}

function lbNextOpenLabel(p) {
  // 오늘(휴장) 다음 정규장 요일 — 주말이면 월요일, 평일이면 다음 평일
  const add = p.wd === 'Sat' ? 2 : p.wd === 'Sun' ? 1 : 1;
  const d = new Date(Date.UTC(p.y, p.m - 1, p.d));
  d.setUTCDate(d.getUTCDate() + add);
  const wd = LB_WEEKDAY_KO[['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]] || '';
  return `${lbPad(d.getUTCMonth() + 1)}/${lbPad(d.getUTCDate())}(${wd})`;
}

/* facts 의 모든 숫자(문자열 안 숫자 포함)를 '허용 수치'로 모은다 — AI 문장 검증용 */
function lbAllowedNumbers(f) {
  const set = new Set();
  const add = (v) => {
    if (typeof v === 'number' && Number.isFinite(v)) {
      set.add(Number(v.toFixed(4)));
      set.add(Math.round(v));
      set.add(Number(Math.abs(v).toFixed(4)));
      set.add(Math.round(Math.abs(v)));
    }
  };
  const walk = (v, depth) => {
    if (depth > 6 || v == null) return;
    if (typeof v === 'number') return add(v);
    if (typeof v === 'string') {
      const m = v.match(/-?\d[\d,]*(?:\.\d+)?/g) || [];
      m.forEach((t) => add(Number(t.replace(/,/g, ''))));
      return;
    }
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    if (typeof v === 'object') return Object.keys(v).forEach((k) => walk(v[k], depth + 1));
  };
  walk(f, 0);
  // 문장에 자연스럽게 섞이는 작은 수·연도·시각은 가격·수치 주장이 아니므로 허용한다.
  for (let i = 0; i <= 12; i++) set.add(i);
  [2024, 2025, 2026, 2027].forEach((y) => set.add(y));
  [9, 15, 30, 60, 100].forEach((n) => set.add(n));
  return set;
}

function lbNumbersInLine(line) {
  const out = [];
  const re = /-?\d[\d,]*(?:\.\d+)?/g;
  let m;
  while ((m = re.exec(line))) {
    const raw = m[0].replace(/,/g, '');
    const n = Number(raw);
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

function lbNumberAllowed(n, set) {
  if (set.has(n)) return true;
  const abs = Math.abs(n);
  if (set.has(Math.round(n)) || set.has(Math.round(abs))) return true;
  for (const a of set) {
    if (a === 0) continue;
    if (Math.abs(a - n) <= Math.max(0.05, Math.abs(a) * 0.0006)) return true;
  }
  return false;
}

/** Gemini 문장 중 facts 에 없는 숫자를 담은 문장은 버린다. */
function lbFilterLines(lines, allowed) {
  const kept = [];
  let dropped = 0;
  (Array.isArray(lines) ? lines : []).forEach((ln) => {
    const text = s(ln, 400);
    if (text.length < 4) return;
    const bad = lbNumbersInLine(text).filter((n) => !lbNumberAllowed(n, allowed));
    if (bad.length) {
      dropped += 1;
      return;
    }
    const fixed = text
      .replace(/(\d(?:\.\d+)?)\s*퍼센트/g, '$1%') // '0.82퍼센트' → '0.82%'
      .replace(/선감/g, '선물')
      .replace(/나스닥100\s*선물\s*선물/g, '나스닥100 선물');
    kept.push(fixed);
  });
  return { kept: kept.slice(0, 5), dropped };
}

function lbBuildRows(f) {
  const rows = [];
  f.indices.forEach((i) => {
    rows.push({
      label: i.name,
      value: lbFmt(i.price, 2),
      delta: [lbFmt(i.change, 2), lbPct(i.changePct)].filter(Boolean).join(' / '),
      extra: i.valueText ? '거래대금 ' + i.valueText : null,
      tone: lbTone(i.changePct),
    });
  });
  f.futures.forEach((x) => {
    rows.push({
      label: x.name,
      value: lbFmt(x.price, 2),
      delta: lbPct(x.changePct),
      extra: x.asOfKst ? '기준 ' + x.asOfKst : null,
      tone: lbTone(x.changePct),
    });
  });
  if (f.fx && f.fx.price !== null) {
    rows.push({
      label: f.fx.name + ' 환율',
      value: lbFmt(f.fx.price, 2) + '원',
      delta: lbPct(f.fx.changePct),
      extra: f.fx.tradedDate ? '기준 ' + f.fx.tradedDate : null,
      tone: lbTone(f.fx.changePct),
    });
  }
  return rows;
}

function lbSupplyLines(f, max) {
  const sp = f.supply || {};
  const cap = max == null ? 4 : max;
  const out = [];
  const basis = sp.basisLabel ? ` — ${sp.basisLabel} 거래소 확정` : ' — 거래소 확정치';
  const line = (label, arr, key) =>
    arr && arr.length
      ? `${label}: ` +
        arr
          .slice(0, 3)
          .map((x) => `${x.name} ${lbEokSigned(x[key])}`)
          .filter((x) => x.indexOf('null') < 0)
          .join(' · ') +
        basis
      : null;
  const fb = line('외국인 순매수 상위', sp.foreignBuy, 'foreignEok');
  const ob = line('기관 순매수 상위', sp.organBuy, 'organEok');
  const fs = line('외국인 순매도 상위', sp.foreignSell, 'foreignEok');
  const db = line('외인·기관 동반 매수', sp.dualBuy, 'foreignEok');
  [fb, ob, fs, db].forEach((x) => x && out.push(x));
  if (!out.length) out.push('투자자별 수급: 이번 응답에 확정 수급 자료가 없습니다 — 💰 수급 탭에서 확인하세요.');
  return out.slice(0, cap);
}

function lbThemeLines(f) {
  const out = [];
  if (!f.themes.length) {
    out.push('주도 테마: 이번 응답에 테마 랭킹이 없습니다 — 📈 테마 탭에서 확인하세요.');
  } else {
    const top = f.themes.slice(0, 3);
    out.push(
      '주도 테마(테마 내 노출 종목 평균 등락률): ' +
        top
          .map((t) => `${t.rank}위 ${t.name} ${lbPct(t.avgPct) || '등락률 없음'}`)
          .join(' · ') +
        (f.tradingDateLabel ? ` — ${f.tradingDateLabel} 마감 기준.` : '.'),
    );
    const best = f.themes
      .slice()
      .sort((a, b) => (b.avgPct == null ? -999 : b.avgPct) - (a.avgPct == null ? -999 : a.avgPct))[0];
    if (best && best.stocks && best.stocks.length) {
      out.push(
        `${best.name} 노출 종목 중 상승률 상위: ` +
          best.stocks
            .slice(0, 3)
            .map((x) => `${x.name} ${lbPct(x.changePct) || ''}${x.valueText ? '(' + x.valueText + ')' : ''}`)
            .join(' · ') +
          '.',
      );
    }
  }
  return out;
}

function lbLeaderRows(f) {
  const src = f.leaders.length ? f.leaders : f.topMovers.map((t) => ({ ...t, value: null }));
  return src.slice(0, 5).map((t) => ({
    name: t.name,
    code: t.code || null,
    market: t.market || null,
    price: lbFmt(t.price, 0),
    changePct: lbPct(t.changePct),
    tone: lbTone(t.changePct),
    valueText: t.valueDispText || t.valueText || null,
    upperLimit: !!t.upperLimit,
  }));
}

function lbCheckpointPhase(f, phase, phaseLabel, p) {
  const out = [];
  const day = f.tradingDateLabel || '직전 거래일';
  if (phase === '주말' || phase === '휴장') {
    out.push(`${phaseLabel} — 국내 정규장이 열리지 않습니다. 다음 정규장은 ${lbNextOpenLabel(p)} 09:00 개장입니다.`);
    out.push(`지수·선물·환율·종목 수치는 ${day} 마감(또는 마지막 체결) 실측값이고, 지금 움직이는 값이 아닙니다.`);
  } else if (phase === '장전') {
    out.push(`장전 — 09:00 정규장 개장 전입니다. 아래 수치는 ${day} 마감 실측값과 개장 전 마지막 체결값입니다.`);
    out.push('동시호가(08:30~09:00) 전 예상 체결가는 호가 왜곡이 생기므로 시초가 확인 뒤 대응하세요.');
  } else if (phase === '정규장') {
    out.push('정규장 진행 중 — 아래 지수·종목 수치는 이번 응답의 체결 시각 기준이고, 15:30 종료 전까지 계속 바뀝니다.');
    out.push('장중 수급은 확정치가 아니라 잠정치입니다 — 종가 확정 수급과 다를 수 있습니다.');
  } else {
    out.push(`장마감 — 아래 수치는 ${day} 종가와 시간외 마지막 체결값입니다.`);
    out.push('다음 정규장 시초가 전까지는 시간외 단일가·해외 선물 흐름만 갱신됩니다.');
  }
  return out;
}

function lbCheckpointFacts(f, phase, phaseLabel, p) {
  const out = [];
  const day = f.tradingDateLabel || '직전 거래일';
  const k = f.indices.find((i) => i.key === 'KOSPI') || f.indices[0] || null;
  const q = f.indices.find((i) => i.key === 'KOSDAQ') || null;
  if (k && k.changePct !== null && k.changePct <= -3) {
    out.push(
      `코스피 ${lbPct(k.changePct)}(${lbFmt(k.price, 2)}) 급락 마감 — 급락 다음 거래일은 갭·변동성 확대 구간이라 시초가 추격보다 체결 확인이 우선입니다.`,
    );
  } else if (k && k.changePct !== null && k.changePct >= 3) {
    out.push(`코스피 ${lbPct(k.changePct)}(${lbFmt(k.price, 2)}) 급등 마감 — 갭 상승 출발 뒤 되돌림 여부를 시초가 5분봉으로 확인하세요.`);
  }
  if (q && q.changePct !== null && k && k.changePct !== null && Math.abs(q.changePct - k.changePct) >= 2) {
    out.push(`코스피 ${lbPct(k.changePct)} vs 코스닥 ${lbPct(q.changePct)} — 두 시장 온도차가 2%p 이상입니다(순환매·자금 이동 구간).`);
  }
  const fut = f.futures.filter((x) => x.changePct !== null);
  if (fut.length && fut.every((x) => x.changePct < 0)) {
    out.push(`해외 선물 동반 약세(${fut.map((x) => `${x.name} ${lbPct(x.changePct)}`).join(' · ')}) — 다음 국내장 시초가 방향의 참고값입니다.`);
  } else if (fut.length && fut.every((x) => x.changePct > 0)) {
    out.push(`해외 선물 동반 강세(${fut.map((x) => `${x.name} ${lbPct(x.changePct)}`).join(' · ')}) — 다음 국내장 갭 방향의 참고값입니다.`);
  }
  if (f.fx && f.fx.price !== null) {
    out.push(`원/달러 ${lbFmt(f.fx.price, 2)}원(${lbPct(f.fx.changePct) || '등락률 없음'}) — 환율 레벨이 외국인 수급의 변수입니다.`);
  }
  if (k && k.value && f.leaders.length >= 3) {
    const top3 = f.leaders.slice(0, 3).reduce((a, x) => a + (x.value || 0), 0);
    const ratio = (top3 / k.value) * 100;
    if (Number.isFinite(ratio) && ratio >= 20) {
      out.push(`거래대금 상위 3종목(${f.leaders.slice(0, 3).map((x) => x.name).join('·')})이 코스피 거래대금의 ${ratio.toFixed(1)}% — 자금이 소수 종목에 몰린 상태입니다.`);
    }
  }
  if (f.upperLimit.length) {
    out.push(
      `상한가 근접/관찰: ${f.upperLimit
        .slice(0, 3)
        .map((x) => `${x.name} ${lbPct(x.changePct) || ''}${x.valueText ? '(' + x.valueText + ')' : ''}`)
        .join(' · ')} — 확정 상한가가 아닌 관찰 목록입니다.`,
    );
  }
  if (f.aftermarket.basisLabel) {
    out.push(
      `시간외: ${f.aftermarket.basisLabel}${f.aftermarket.inSession ? ' (세션 진행 중)' : ' (세션 아님 · 마감값)'} 기준입니다.`,
    );
  }
  out.push('DART 공시·기관 리포트·뉴스 원문은 이 브리핑에 포함되지 않습니다 — 🚨 DART 레이더와 뉴스 탭에서 확인하세요.');
  return out;
}

function lbPrompt(f, phaseLabel, p, nowLabel) {
  const day = f.tradingDateLabel || f.tradingDate || '직전 거래일';
  const factsForPrompt = {
    지금시각: nowLabel,
    시장상태: phaseLabel,
    데이터기준일: day,
    지수: f.indices,
    해외선물: f.futures,
    환율: f.fx,
    수급: f.supply,
    주도테마: f.themes.map((t) => ({ 순위: t.rank, 테마: t.name, 평균등락률: t.avgPct, 상승: t.riseCount, 하락: t.fallCount, 대금합: t.top4Sum, 종목: t.stocks })),
    거래대금상위: f.leaders,
    검색상위: f.searchTop,
    상한가관찰: f.upperLimit,
    시간외: f.aftermarket,
    뉴스: f.news,
  };
  return {
    system:
      '너는 한국 주식시장 시황 브리핑을 쓰는 애널리스트다. 규칙: (1) 제공된 FACTS JSON에 있는 수치만 쓴다. ' +
      '(2) FACTS에 없는 숫자·종목명·뉴스·공시·목표가를 절대 만들지 않는다. (3) 확인된 사실과 해석을 구분하고, 해석은 "가능성/참고"로만 표현한다. ' +
      '(4) 휴장·장마감이면 "직전 거래일 마감 실측 기준"임을 분명히 밝힌다. (5) 숫자는 콤마·소수점을 FACTS와 똑같이 쓴다(등락률은 % 기호로 쓰고 "퍼센트"라는 단어를 쓰지 않는다). (6) 모든 문장은 "~습니다/~입니다" 정중한 서술로 끝낸다(반말·"~한다"체 금지). (7) 수치가 없는 막연한 문장(참고해야 합니다·유의할 필요가 있습니다)은 쓰지 않는다.',
    user:
      `지금 시각: ${nowLabel} / 시장 상태: ${phaseLabel} / 데이터 기준일: ${day}\n\n` +
      'FACTS:\n' +
      JSON.stringify(factsForPrompt) +
      '\n\n위 FACTS만 근거로 세 묶음을 써라.\n' +
      '- market: 1) 시장 지수 & 수급 요약 — 지수·선물·환율·확정 수급을 2~4문장.\n' +
      '- themes: 2) 현재 주도 테마 & 거래대금 상위 핵심 종목 — 테마와 종목 흐름을 2~4문장(FACTS의 테마명·종목명만).\n' +
      '- checkpoints: 3) 지금 시간대 체크포인트 / 대응 유의사항 — 지금 이 시간대에 확인할 것과 대응 원칙 2~4문장.\n' +
      `- ${phaseLabel}이면 첫 문장에서 "${day} 마감 실측 기준"임을 밝혀라.\n` +
      '- FACTS에 없는 것은 쓰지 말고, 모르면 그 문장을 빼라.',
    temperature: 0.25,
    maxTokens: 1500,
    schema: {
      type: 'object',
      properties: {
        headline: { type: 'string' },
        market: { type: 'array', items: { type: 'string' } },
        themes: { type: 'array', items: { type: 'string' } },
        checkpoints: { type: 'array', items: { type: 'string' } },
      },
      required: ['market', 'themes', 'checkpoints'],
    },
  };
}

/* ======================================================================
   🧠 종목 1초 해석 — 체커가 보낸 '실측 사실만' 으로 왜 오르고/빠졌는지 2~3줄
   ----------------------------------------------------------------------
   · POST { action:'stock_insight', facts:{ 종목, 테마, 뉴스, 미장, 공시, 경보, 상태 } }
   · Gemini 가 죽거나 키가 없어도 200 + source:'rule' 로 실측 조립 요약을 돌려준다.
   · FACTS 에 없는 숫자를 담은 AI 문장은 버린다(lbAllowedNumbers/lbFilterLines 재사용).
     → 없는 공시·뉴스·수치를 지어내지 않는다.
   ====================================================================== */

const SI_DEADLINE_MS = 22000;
const SI_MAX_LINES = 4;

function siStr(v, max) {
  const t = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max || 120) : null;
}

function siNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[,\s%원]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function siSanitizeFacts(raw) {
  const f = raw && typeof raw === 'object' ? raw : {};
  const st = f['종목'] && typeof f['종목'] === 'object' ? f['종목'] : {};
  const th = f['테마'] && typeof f['테마'] === 'object' ? f['테마'] : {};
  const mk = f['미장'] && typeof f['미장'] === 'object' ? f['미장'] : {};
  const dc = f['공시'] && typeof f['공시'] === 'object' ? f['공시'] : {};
  const al = f['경보'] && typeof f['경보'] === 'object' ? f['경보'] : {};
  const list = (v, n) => (Array.isArray(v) ? v : []).slice(0, n || 4);
  return {
    종목: {
      이름: siStr(st['이름'], 30),
      코드: siStr(st['코드'], 10),
      현재가: siNum(st['현재가']),
      등락률: siNum(st['등락률']),
      시가: siNum(st['시가']),
      고가: siNum(st['고가']),
      저가: siNum(st['저가']),
      시가대비: siNum(st['시가대비']),
      고가대비: siNum(st['고가대비']),
      거래대금억: siNum(st['거래대금억']),
      거래대금체급: siStr(st['거래대금체급'], 12),
      위치52주: siNum(st['위치52주']),
      최고52주: siNum(st['최고52주']),
      최저52주: siNum(st['최저52주']),
      시장상태: siStr(st['시장상태'], 12),
      기준일: siStr(st['기준일'], 20),
    },
    테마: {
      대표: siStr(th['대표'], 40),
      순위: siNum(th['순위']),
      전체: siNum(th['전체']),
      평균등락률: siNum(th['평균등락률']),
      상위4평균: siNum(th['상위4평균']),
      신호: siStr(th['신호'], 30),
      상위4: list(th['상위4'], 4)
        .map((x) => ({ 이름: siStr(x && x['이름'], 24), 등락률: siNum(x && x['등락률']) }))
        .filter((x) => x['이름']),
    },
    뉴스: list(f['뉴스'], 3)
      .map((x) => ({ 제목: siStr(x && x['제목'], 60), 언론사: siStr(x && x['언론사'], 20), 시각: siStr(x && x['시각'], 16) }))
      .filter((x) => x['제목']),
    미장: {
      지수: list(mk['지수'], 4).map((x) => ({ 이름: siStr(x && x['이름'], 20), 등락률: siNum(x && x['등락률']) })).filter((x) => x['이름']),
      선물: list(mk['선물'], 4).map((x) => ({ 이름: siStr(x && x['이름'], 20), 등락률: siNum(x && x['등락률']) })).filter((x) => x['이름']),
      매크로: list(mk['매크로'], 4).map((x) => ({ 이름: siStr(x && x['이름'], 20), 등락률: siNum(x && x['등락률']) })).filter((x) => x['이름']),
      환율: mk['환율'] && typeof mk['환율'] === 'object'
        ? { 이름: siStr(mk['환율']['이름'], 16), 등락률: siNum(mk['환율']['등락률']) }
        : null,
    },
    공시: {
      신호: siStr(dc['신호'], 30),
      위험건수: siNum(dc['위험건수']),
      최근: list(dc['최근'], 3).map((x) => ({ 공시명: siStr(x && x['공시명'], 60), 접수일: siStr(x && x['접수일'], 12) })).filter((x) => x['공시명']),
      조회기간일: siNum(dc['조회기간일']),
    },
    경보: {
      지정: siStr(al['지정'], 16),
      거래정지: al['거래정지'] === true ? true : al['거래정지'] === false ? false : null,
    },
    특징주: list(f['특징주'], 4)
      .map((x) => ({
        날짜: siStr(x && x['날짜'], 10),
        제목: siStr(x && x['제목'], 70),
        등락률: siNum(x && x['등락률']),
        거래대금억: siNum(x && x['거래대금억']),
        현재대비: siNum(x && x['현재대비']),
      }))
      .filter((x) => x['제목']),
    과거파동: list(f['과거파동'], 2)
      .map((x) => ({
        시작: siStr(x && x['시작'], 10),
        고점: siStr(x && x['고점'], 10),
        상승률: siNum(x && x['상승률']),
        최대거래대금억: siNum(x && x['최대거래대금억']),
        고점대비현재: siNum(x && x['고점대비현재']),
      }))
      .filter((x) => x['고점']),
    상태: siStr(f['상태'], 30),
  };
}

/** FACTS 만으로 만드는 규칙 요약 — AI 가 없거나 실패해도 빈 화면을 두지 않는다. */
function siRuleLines(f) {
  const s = f['종목'];
  const name = s['이름'] || '이 종목';
  const lines = [];
  const pct = s['등락률'];
  const parts = [];
  if (s['현재가'] != null) parts.push(lbFmt(s['현재가'], 0) + '원');
  if (pct != null) parts.push(lbPct(pct));
  if (s['시가대비'] != null) parts.push('시가 대비 ' + lbPct(s['시가대비']));
  if (s['거래대금억'] != null) parts.push('거래대금 ' + lbFmt(s['거래대금억'], 0) + '억');
  lines.push(name + ' ' + (parts.length ? parts.join(' · ') : '실측 시세를 받지 못했습니다'));

  /* 왜 — 미장·테마 방향을 '같은 방향/반대' 로만 사실 표기(인과 단정 없음) */
  const why = [];
  const sox = (f['미장']['매크로'] || []).find((x) => /SOX|반도체/.test(x['이름'] || ''));
  const nq = (f['미장']['선물'] || []).find((x) => /나스닥/.test(x['이름'] || ''));
  if (sox && sox['등락률'] != null && Math.abs(sox['등락률']) >= 1) why.push(sox['이름'] + ' ' + lbPct(sox['등락률']));
  if (nq && nq['등락률'] != null && Math.abs(nq['등락률']) >= 1) why.push(nq['이름'] + ' ' + lbPct(nq['등락률']));
  if (!why.length) {
    (f['미장']['지수'] || []).forEach((x) => {
      if (x['등락률'] != null) why.push(x['이름'] + ' ' + lbPct(x['등락률']));
    });
  }
  const th = f['테마'];
  const themeBits = [];
  if (th['대표']) themeBits.push(th['대표'] + (th['상위4평균'] != null ? ' 상위4 평균 ' + lbPct(th['상위4평균']) : th['평균등락률'] != null ? ' 평균 ' + lbPct(th['평균등락률']) : ''));
  const same = pct != null && th['상위4평균'] != null ? (pct >= 0) === (th['상위4평균'] >= 0) : null;
  const whyLine = [why.length ? '미장 ' + why.slice(0, 2).join(' · ') : null, themeBits.length ? '소속 테마 ' + themeBits.join('') : null]
    .filter(Boolean)
    .join(' / ');
  if (whyLine) lines.push(whyLine + (same === true ? ' — 같은 방향' : same === false ? ' — 이 종목만 반대 방향' : '') + ' (사실 대조)' );

  /* 과거 이력 — [특징주] 재료일과 큰 파동을 '그때 대비 지금'으로만 사실 표기 */
  const pastBits = [];
  const cat = (f['특징주'] || [])[0];
  if (cat && cat['제목']) {
    pastBits.push(
      '과거 [특징주] ' + (cat['날짜'] || '') + ' “' + cat['제목'] + '”' +
        (cat['등락률'] != null ? ' (그날 ' + lbPct(cat['등락률']) + ')' : ''),
    );
  }
  const wave = (f['과거파동'] || [])[0];
  if (wave && wave['고점대비현재'] != null) {
    pastBits.push(
      (wave['시작'] || '') + '~' + (wave['고점'] || '') + ' ' +
        (wave['상승률'] != null ? lbPct(wave['상승률']) + ' ' : '') +
        '파동 고점 대비 지금 ' + lbPct(wave['고점대비현재']),
    );
  }
  if (pastBits.length) lines.push(pastBits.join(' · ') + ' (과거 실측 대비)');

  const news = (f['뉴스'] || [])[0];
  const tail = [];
  if (news) tail.push('최근 재료: ' + news['제목']);
  const dc = f['공시'];
  if (dc['신호']) tail.push('공시 ' + dc['신호']);
  const al = f['경보'];
  if (al['거래정지'] === true) tail.push('거래정지 종목');
  else if (al['지정']) tail.push('KRX ' + al['지정'] + ' 지정');
  if (tail.length) lines.push(tail.join(' · '));
  return lines.slice(0, SI_MAX_LINES);
}

function siPrompt(f) {
  return {
    system:
      '너는 한국 주식시장을 짧게 해설하는 애널리스트다. 규칙: (1) 제공된 FACTS JSON 안의 수치·테마·뉴스·공시만 쓴다. ' +
      '(2) FACTS 에 없는 숫자·종목명·뉴스·공시·목표가·수급 주체를 절대 만들지 않는다. ' +
      '(3) 확인된 사실과 해석을 구분하고, 해석은 "~로 보입니다/~배경으로 볼 수 있습니다" 로만 쓴다. ' +
      '(4) 매수·매도 권유, 목표가, 수익 보장 표현을 쓰지 않는다. (5) 숫자는 FACTS 와 똑같이 쓰고(콤마·소수점 그대로, 등락률은 % 기호), ' +
      '"퍼센트"라는 단어는 쓰지 않는다. (6) 각 줄은 70자 이내의 짧은 한국어 문장으로 쓴다. (7) FACTS 가 비었거나 모르면 그 줄을 빼라. (8) FACTS 의 시장상태가 CLOSE 이거나 기준일이 오늘이 아니면 \'마감 기준\' 임을 밝히고, 진행 중인 것처럼 쓰지 않는다. (9) 뉴스는 \'~보도가 있었습니다\' 로만 적고, 그 기사가 주가 원인이라고 단정하지 않는다.',
    user:
      'FACTS:\n' +
      JSON.stringify(f) +
      '\n\n위 FACTS 만 근거로 아래 3줄을 써라(쓸 수 없는 줄은 빼고 2줄만 써도 된다).\n' +
      '· 1줄: 지금 이 종목이 어디에 있는지 — 가격·등락률·시가 위/아래·거래대금 중 FACTS 에 있는 값.\n' +
      '· 2줄: 왜 그렇게 움직였는지 — FACTS 의 미장(선물·SOX 등)·소속 테마 방향·최근 뉴스·공시 중에서 골라 연결. 인과를 단정하지 말고 "~여파로 보입니다/~와 같은 방향입니다" 로.\n' +
      '· 3줄: 지금 확인할 것 한 가지 — "확인:" 으로 시작해 FACTS 의 공시·경보·52주 위치·거래대금 중에서 하나만.\n' +
      '· 4줄(FACTS 의 특징주·과거파동이 있을 때만): 과거 어떤 재료([특징주] 제목)로 움직였고 그 뒤 파동이 어느 정도였는지, 그때 고점·재료일 대비 지금 주가 자리가 높은지 낮은지를 FACTS 수치로 비교하고, 지금 소속 테마·미장 방향에서 그 재료가 다시 먹힐 자리인지 관심도를 "~로 보입니다" 로만 적어라. 과거 재료를 지금 재료인 것처럼 쓰지 마라.',
    temperature: 0.3,
    maxTokens: 500,
    fastFirst: true,
    schema: {
      type: 'object',
      properties: {
        lines: { type: 'array', items: { type: 'string' } },
        tone: { type: 'string' },
      },
      required: ['lines'],
    },
  };
}

async function handleStockInsight(res, body, keyConfigured) {
  const p = lbKst(new Date());
  const nowLabel = `${p.y}-${lbPad(p.m)}-${lbPad(p.d)}(${LB_WEEKDAY_KO[p.wd] || ''}) ${lbPad(p.hh)}:${lbPad(p.mi)} KST`;
  const facts = siSanitizeFacts(body && body.facts);
  const ruleLines = siRuleLines(facts);
  const hasAny = !!(facts['종목']['이름'] || facts['종목']['현재가']);
  if (!hasAny) {
    return send(res, 200, {
      ok: false,
      action: 'stock_insight',
      reason: 'missing_facts',
      message: '실측 값이 비어 있어 해석을 만들지 않았습니다.',
      lines: [],
      keyConfigured,
      generatedAtKst: nowLabel,
    });
  }

  const base = {
    ok: true,
    action: 'stock_insight',
    code: facts['종목']['코드'] || null,
    name: facts['종목']['이름'] || null,
    generatedAtKst: nowLabel,
    keyConfigured,
    factsCoerced: facts,
  };

  if (!keyConfigured) {
    return send(res, 200, { ...base, source: 'rule', lines: ruleLines, note: 'Gemini 키가 없어 실측 값만으로 정리했습니다.' });
  }
  if (process.env.DISABLE_GEMINI === '1') {
    return send(res, 200, { ...base, source: 'rule', lines: ruleLines, note: 'Gemini 호출이 꺼져 있어 실측 값만으로 정리했습니다.' });
  }

  try {
    const out = await generate(siPrompt(facts), Date.now() + SI_DEADLINE_MS);
    const parsed = extractJson(out && out.text);
    const allowed = lbAllowedNumbers(facts);
    const filtered = parsed ? lbFilterLines(parsed.lines, allowed) : { kept: [], dropped: 0 };
    if (filtered.kept.length) {
      return send(res, 200, {
        ...base,
        source: 'ai',
        lines: filtered.kept.slice(0, SI_MAX_LINES),
        model: out.model || null,
        droppedLines: filtered.dropped,
        note: filtered.dropped ? `실측에 없는 수치를 담은 AI 문장 ${filtered.dropped}개는 제외했습니다.` : null,
        ruleLines,
      });
    }
    return send(res, 200, {
      ...base,
      source: 'rule',
      lines: ruleLines,
      model: out && out.model ? out.model : null,
      droppedLines: filtered.dropped,
      note: parsed ? 'AI 문장이 실측 수치와 맞지 않아 실측 값으로 정리했습니다.' : 'AI 응답 형식이 깨져 실측 값으로 정리했습니다.',
    });
  } catch (err) {
    const code = err && err.code;
    return send(res, 200, {
      ...base,
      source: 'rule',
      lines: ruleLines,
      note:
        code === 'quota_exceeded'
          ? 'Gemini 하루 한도를 다 써서 실측 값으로 정리했습니다.'
          : 'Gemini 응답이 지연·실패해 실측 값으로 정리했습니다(수치는 실측값).',
      aiError: { code: code || null, message: String((err && err.message) || err).slice(0, 200) },
    });
  }
}

async function handleLiveBriefing(res, body, keyConfigured) {
  const now = new Date();
  const p = lbKst(now);
  const nowLabel = `${p.y}-${lbPad(p.m)}-${lbPad(p.d)}(${LB_WEEKDAY_KO[p.wd] || ''}) ${lbPad(p.hh)}:${lbPad(p.mi)} KST`;
  const f = lbSanitizeFacts(body && body.facts);
  const { phase, label: phaseLabel } = lbPhaseOf(f, p);

  const haveAny = f.indices.length || f.futures.length || f.leaders.length || f.themes.length;
  if (!haveAny) {
    return send(res, 200, {
      ok: false,
      action: 'live_briefing',
      reason: 'missing_facts',
      message: '실측 데이터가 비어 있어 브리핑을 만들지 못했습니다. 잠시 뒤 🔄 지금 다시 생성 을 눌러 주세요.',
      generatedAtKst: nowLabel,
      keyConfigured,
    });
  }

  const header = `⚡ ${p.y}-${lbPad(p.m)}-${lbPad(p.d)} ${lbPad(p.hh)}:${lbPad(p.mi)} 기준 실시간 시황 브리핑`;
  const basisLine = lbBasisLine(f, phase);
  const marketRows = lbBuildRows(f);
  const themeLines = lbThemeLines(f);
  const leaderRows = lbLeaderRows(f);
  const phaseLines = lbCheckpointPhase(f, phase, phaseLabel, p);
  const factLines = lbCheckpointFacts(f, phase, phaseLabel, p);

  const sources = [];
  if (f.indices.length) sources.push('네이버 금융 지수·종목');
  if (f.futures.length) sources.push('Yahoo 해외선물');
  if (f.fx) sources.push('원/달러');
  if (f.themes.length) sources.push('네이버 테마 랭킹');
  if (f.supply && (f.supply.foreignBuy.length || f.supply.organBuy.length)) sources.push('거래소 확정 수급');
  const sourcesLine = sources.length ? '실측 출처: ' + sources.join(' · ') : null;

  let aiLines = null;
  let aiMeta = { used: false, model: null, note: null, droppedLines: 0 };
  if (!keyConfigured) {
    aiMeta.note = 'Gemini 키가 없어 실측 수치만으로 조립한 요약입니다.';
  } else if (process.env.DISABLE_GEMINI === '1') {
    aiMeta.note = '이 환경에서 Gemini 호출이 꺼져 있어 실측 조립 요약으로 답했습니다.';
  } else {
    try {
      const out = await generate(lbPrompt(f, phaseLabel, p, nowLabel), Date.now() + LB_DEADLINE_MS);
      const parsed = extractJson(out && out.text);
      if (parsed) {
        const allowed = lbAllowedNumbers(f);
        const m = lbFilterLines(parsed.market, allowed);
        const t = lbFilterLines(parsed.themes, allowed);
        const cpRaw = (Array.isArray(parsed.checkpoints) ? parsed.checkpoints : []).filter((x) => lbNumbersInLine(s(x, 400)).length > 0);
        const c = lbFilterLines(cpRaw, allowed);
        const dropped = m.dropped + t.dropped + c.dropped;
        if (m.kept.length || t.kept.length || c.kept.length) {
          aiLines = { market: m.kept, themes: t.kept, checkpoints: c.kept };
          aiMeta = {
            used: true,
            model: out.model,
            note: dropped ? `실측에 없는 수치를 담은 AI 문장 ${dropped}개는 제외했습니다.` : null,
            droppedLines: dropped,
          };
        } else {
          aiMeta.note = 'AI 문장이 실측 수치와 맞지 않아 실측 조립 요약으로 답했습니다.';
        }
      } else {
        aiMeta.note = 'AI 응답 형식이 깨져 실측 조립 요약으로 답했습니다.';
      }
    } catch (err) {
      aiMeta.note =
        (err && err.code) === 'quota_exceeded'
          ? 'Gemini 하루 한도를 다 써서 실측 조립 요약으로 답했습니다.'
          : 'Gemini 응답이 지연·실패해 실측 조립 요약으로 답했습니다(수치는 실측값).';
    }
  }

  const aiHasMarket = !!(aiLines && aiLines.market.length);
  const aiHasThemes = !!(aiLines && aiLines.themes.length);
  const aiHasCheck = !!(aiLines && aiLines.checkpoints.length);
  const supplyLines = lbSupplyLines(f, aiHasMarket ? 3 : 4);
  const secMarket = {
    key: 'market',
    title: '1) 시장 지수 & 수급 요약',
    rows: marketRows,
    lines: aiHasMarket ? aiLines.market.concat(supplyLines) : supplyLines,
  };
  const secThemes = {
    key: 'themes',
    title: '2) 현재 주도 테마 & 거래대금 상위 핵심 종목',
    themes: f.themes.slice(0, 4).map((t) => ({
      rank: t.rank,
      name: t.name,
      avgPct: lbPct(t.avgPct),
      rise: t.riseCount,
      fall: t.fallCount,
      top4Text: t.top4Sum !== null ? lbEokPlainFromKrw(t.top4Sum) : null,
      tone: lbTone(t.avgPct),
    })),
    leaders: leaderRows,
    lines: aiHasThemes ? aiLines.themes.concat(themeLines.slice(0, 1)) : themeLines,
  };
  const secCheck = {
    key: 'checkpoints',
    title: '3) 지금 시간대 체크포인트 / 대응 유의사항',
    lines: aiHasCheck ? aiLines.checkpoints.slice(0, 3).concat(factLines.slice(0, 6)) : phaseLines.concat(factLines),
  };

  return send(res, 200, {
    ok: true,
    action: 'live_briefing',
    header,
    generatedAtKst: nowLabel,
    phase,
    phaseLabel,
    basisLine,
    headline: f.headline || null,
    tradingDate: f.tradingDate || null,
    tradingDateLabel: f.tradingDateLabel || null,
    sections: [secMarket, secThemes, secCheck],
    notes: f.notes.slice(0, 4),
    news: f.news.slice(0, 4),
    sourcesLine,
    ai: aiMeta,
    keyConfigured,
    elapsedMs: Date.now() - now.getTime(),
  });
}

/* ====================== 🔋 이차전지 논문 리서치 (battery_research) ======================
 * POST /api/content-ai  { action:'battery_research', q:'질문', notes?:'대백과 발췌', lite?:true }
 *
 *   사용자(이차전지 셀 개발·음극/극판 R&D)의 질문에 대해
 *     1) OpenAlex(실패 시 CrossRef)에서 **실제로 존재하는 논문 메타데이터**(제목·저자·저널·연도·DOI·초록)를 받아오고
 *     2) 그 논문들과 사용자의 「이차전지 실무 대백과」 발췌(notes) 안에서만 Gemini 가 해석을 쓴다.
 *   원칙
 *     - 논문·DOI·수치는 받아온 메타데이터에 있는 것만 쓴다. 없으면 '찾지 못함'으로 남긴다(지어내지 않는다).
 *     - Gemini 키가 없거나 실패해도 논문 목록은 200 으로 돌려준다(빈 화면 금지).
 *     - lite:true 는 Gemini 없이 논문 목록만(카드 첫 화면용).
 */

const BR_MAX_PAPERS = 5;
const BR_HTTP_TIMEOUT_MS = 9000;
const BR_AI_DEADLINE_MS = 16000;   /* ☁️ 논문 검색(최대 9초)까지 합쳐 워커 30초 안에서 */
const BR_UA = 'yeonolang-office/1.0 (battery research helper; +https://github.com/hwen21c-tech)';
const BR_MAILTO = 'hwen21c@gmail.com';

/* 한국어 질문 → OpenAlex/CrossRef 검색어(영문). 사전에 없는 말은 영문 낱말만 그대로 쓴다. */
const BR_TERMS = [
  [['dq/dv', 'dqdv', '디큐디브이', '미분용량', '미분 용량', 'ica', 'dva'], 'differential capacity dQ/dV'],
  [['sei', '에스이아이', '고체전해질계면', '계면막', 'cei'], 'solid electrolyte interphase SEI'],
  [['실리콘', 'siox', '규소'], 'silicon anode'],
  [['음극'], 'anode'],
  [['양극'], 'cathode'],
  [['팽창', '부피팽창'], 'volume expansion'],
  [['열화', '퇴화', '수명저하', '노화'], 'capacity fading degradation'],
  [['석출', '리튬석출', '덴드라이트', '플레이팅'], 'lithium plating'],
  [['전고체', '고체전해질'], 'solid-state electrolyte'],
  [['전해액', '액체전해질', '첨가제'], 'electrolyte additive'],
  [['극판', '전극판', '합제'], 'electrode'],
  [['압연', '캘린더', '합제밀도'], 'calendering electrode density'],
  [['바인더', '접착력', '필테스트'], 'binder adhesion'],
  [['도전재', 'cnt', '탄소나노튜브'], 'conductive carbon additive'],
  [['니켈', '하이니켈', 'ncm', 'ncma', '양극재'], 'Ni-rich NCM cathode'],
  [['lfp', '인산철'], 'LFP cathode'],
  [['흑연'], 'graphite anode'],
  [['코인셀', '코인 셀', '하프셀'], 'coin cell half cell'],
  [['파우치'], 'pouch cell'],
  [['충방전', '사이클', '수명'], 'cycling performance'],
  [['에너지밀도'], 'energy density'],
  [['급속충전', '고속충전'], 'fast charging'],
  [['열폭주'], 'thermal runaway'],
  [['n/p', 'n/p비', '로딩'], 'N/P ratio electrode loading'],
  [['집전체', '구리박', '포일'], 'current collector'],
  [['슬러리', '분산', '점도'], 'electrode slurry dispersion'],
  [['수분', 'kf'], 'moisture'],
  [['공극', '기공', 'porosity'], 'electrode porosity'],
  [['eis', '임피던스', '저항'], 'electrochemical impedance spectroscopy'],
  [['저온'], 'low temperature performance'],
  [['열안정', 'dsc', 'arc'], 'thermal stability'],
];

const BR_SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string', description: '한 줄 결론 (40자 내외)' },
    principle: { type: 'array', description: '핵심 원리 2~4줄 — 전기화학·소재 원리', items: { type: 'string' } },
    practice: { type: 'array', description: '실무 해석·확인 포인트 2~4줄 (셀 개발·극판 공정 관점)', items: { type: 'string' } },
    paperNotes: {
      type: 'array',
      description: '받아온 논문별 한 줄 요약 — DOI 는 목록에 있는 값 그대로',
      items: {
        type: 'object',
        properties: {
          doi: { type: 'string', description: '논문 목록의 DOI (https://doi.org/…)' },
          line: { type: 'string', description: '이 논문이 말하는 바 한 줄 (60자 내외)' },
        },
        required: ['doi', 'line'],
      },
    },
    cautions: { type: 'array', description: '확인하지 못한 것·주의 (없으면 빈 배열)', items: { type: 'string' } },
  },
  required: ['headline'],
};

function brQueryEn(q) {
  const low = String(q || '').toLowerCase();
  const out = [];
  BR_TERMS.forEach((row) => {
    const keys = row[0];
    const en = row[1];
    let hit = false;
    for (let i = 0; i < keys.length; i++) if (low.indexOf(keys[i]) >= 0) { hit = true; break; }
    if (hit && out.indexOf(en) < 0) out.push(en);
  });
  const core = out.slice(0, 5).join(' ').trim();
  // 사전에 이미 들어 있는 영문 낱말(dqdv·sei 같은 표기)은 빼고, 질문에만 있는 고유명사·약어만 보탠다.
  const wordOut = [];
  (String(q || '').match(/[A-Za-z][A-Za-z0-9\-\/]{2,}/g) || []).slice(0, 4).forEach((w) => {
    const lw = w.toLowerCase();
    if (out.join(' ').toLowerCase().indexOf(lw) >= 0) return;
    if (BR_TERMS.some((row) => row[0].indexOf(lw) >= 0)) return;
    if (wordOut.indexOf(w) >= 0) return;
    wordOut.push(w);
  });
  const all = (core + ' ' + wordOut.join(' ')).trim();
  return {
    core: core || 'lithium-ion battery electrode',
    all: all || 'lithium-ion battery electrode',
  };
}

async function brFetchJson(url) {
  const ctrl = new AbortController();
  const to = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, BR_HTTP_TIMEOUT_MS);
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': BR_UA, Accept: 'application/json' },
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(to);
  }
}

function brAbstract(inv) {
  if (!inv || typeof inv !== 'object') return '';
  const arr = [];
  Object.keys(inv).forEach((w) => {
    const ps = inv[w] || [];
    for (let i = 0; i < ps.length; i++) if (ps[i] >= 0 && ps[i] < 4000) arr[ps[i]] = w;
  });
  return arr.filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 900);
}

function brCleanPaper(p) {
  const title = s(p && p.title, 300).replace(/\s+/g, ' ');
  if (!title) return null;
  const doi = s(p.doi, 300);
  return {
    title,
    year: Number(p.year) || null,
    journal: s(p.journal, 140) || null,
    authors: (Array.isArray(p.authors) ? p.authors : []).map((a) => s(a, 60)).filter(Boolean).slice(0, 3),
    doi: /^https?:\/\/doi\.org\//.test(doi) ? doi : doi ? 'https://doi.org/' + doi.replace(/^doi:\s*/i, '') : null,
    cited: Number(p.cited) || 0,
    abstract: s(p.abstract, 900) || null,
  };
}

async function brOpenAlex(qEn, qCore) {
  const from = new Date(Date.now() - 4 * 365 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const sel = '&per-page=14&select=doi,display_name,publication_year,primary_location,authorships,cited_by_count,abstract_inverted_index&mailto=' + encodeURIComponent(BR_MAILTO);
  const common = ',type:article|review,from_publication_date:' + from;
  const map = (list) => (list || []).map((w) => {
    const src = (w.primary_location && w.primary_location.source) || {};
    return brCleanPaper({
      title: w.display_name,
      year: w.publication_year,
      journal: src.display_name,
      authors: (w.authorships || []).map((a) => (a && a.author && a.author.display_name) || ''),
      doi: w.doi,
      cited: w.cited_by_count,
      abstract: brAbstract(w.abstract_inverted_index),
    });
  }).filter(Boolean);
  const taa = async (q) => map(((await brFetchJson(
    'https://api.openalex.org/works?filter=' +
      encodeURIComponent('title_and_abstract.search:' + q + common) + sel
  )) || {}).results);

  // 1) 제목·초록 검색(관련도가 훨씬 정확) — 질문 전체 → 핵심어 순으로 좁혀 본다.
  let out = [];
  try { out = await taa(qEn); } catch (e) { /* 아래 단계로 */ }
  if (out.length < 3 && qCore && qCore !== qEn) {
    try { out = out.concat(await taa(qCore)); } catch (e) { /* 아래 단계로 */ }
  }
  // 2) 그래도 적으면 전체 텍스트 검색으로 넓힌다(중복은 brRank 에서 제거).
  if (out.length < 3) {
    try {
      const broad = await brFetchJson(
        'https://api.openalex.org/works?search=' + encodeURIComponent(qEn) +
        '&filter=' + encodeURIComponent('type:article|review,from_publication_date:' + from) + sel
      );
      out = out.concat(map((broad || {}).results));
    } catch (e) { /* 좁은 결과만 쓴다 */ }
  }
  return out;
}
async function brCrossref(q) {
  const url =
    'https://api.crossref.org/works?query=' +
    encodeURIComponent(q) +
    '&rows=10&sort=relevance&select=DOI,title,author,container-title,issued,abstract,is-referenced-by-count,type';
  const j = await brFetchJson(url);
  const items = (j && j.message && j.message.items) || [];
  return items
    .map((it) => {
      const dp = (it.issued && it.issued['date-parts'] && it.issued['date-parts'][0]) || [];
      return brCleanPaper({
        title: (it.title || [])[0],
        year: dp[0],
        journal: (it['container-title'] || [])[0],
        authors: (it.author || []).map((a) => [a.given, a.family].filter(Boolean).join(' ')),
        doi: it.DOI,
        cited: it['is-referenced-by-count'],
        abstract: String(it.abstract || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '),
      });
    })
    .filter(Boolean);
}

/* 검색 API 의 '관련도' 상위 8편 안에서 최신순으로 5편을 고른다(관련도와 최신성의 균형).
 *  중복(같은 DOI·제목)은 먼저 제거한다. */
function brRank(list) {
  const seen = {};
  const uniq = [];
  (list || []).forEach((p) => {
    const key = (p.doi || p.title || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (!key || seen[key]) return;
    seen[key] = 1;
    uniq.push(p);
  });
  const shortlist = uniq.slice(0, 8);
  shortlist.sort((a, b) => {
    if ((b.year || 0) !== (a.year || 0)) return (b.year || 0) - (a.year || 0);
    const aa = a.abstract ? 1 : 0;
    const ba = b.abstract ? 1 : 0;
    if (ba !== aa) return ba - aa;
    return (b.cited || 0) - (a.cited || 0);
  });
  return shortlist.slice(0, BR_MAX_PAPERS);
}

function brPrompt(q, notes, papers) {
  const meta = papers.map((p, i) => ({
    n: i + 1,
    title: p.title,
    year: p.year,
    journal: p.journal,
    authors: p.authors,
    doi: p.doi,
    cited: p.cited,
    abstract: p.abstract ? p.abstract.slice(0, 700) : null,
  }));
  const noteBlock = s(notes, 2600);
  return {
    system:
      '너는 이차전지 셀 개발·전극(음극·극판) 연구자를 돕는 배터리 리서치 어시스턴트다. 규칙: ' +
      '(1) 아래 [논문 목록]은 OpenAlex/CrossRef에서 방금 받아온 실제 논문 메타데이터다. 논문의 주장·수치는 이 목록에 적힌 것만 인용하고, ' +
      '목록에 없는 논문·저자·DOI·수치를 절대 만들지 않는다. (2) [대백과 발췌]는 사용자가 직접 정리한 사내 실무 기준이다. 충돌하면 대백과를 우선하고, ' +
      '논문이 대백과와 다르면 그 차이를 밝힌다. (3) 일반 전기화학·소재 원리 설명은 네 지식으로 보강해도 되지만, 논문 근거인 것처럼 쓰지 않는다. ' +
      '(4) 투자·주가·매매 이야기는 하지 않는다. (5) 한국어로, 현장에서 바로 쓸 수 있는 말로 쓴다. (6) 모르는 것은 cautions 에 적는다.',
    user:
      '[질문]\n' + s(q, 400) +
      '\n\n[논문 목록 — 실제 API 응답]\n' + JSON.stringify(meta) +
      (noteBlock ? '\n\n[대백과 발췌]\n' + noteBlock : '') +
      '\n\n위 자료로 답해라.\n' +
      '· headline: 질문에 대한 한 줄 결론.\n' +
      '· principle: 핵심 원리 2~4줄 (왜 그렇게 되는지).\n' +
      '· practice: 실무 해석 2~4줄 — 셀 설계·극판 공정·측정에서 무엇을 확인할지.\n' +
      '· paperNotes: 목록의 논문마다 doi 를 그대로 쓰고 한 줄 요약. 목록에 없는 doi 는 쓰지 마라.\n' +
      '· cautions: 근거가 약한 부분·추가로 확인할 것.' +
      (papers.length ? '' : '\n· 논문 목록이 비었다 — "관련 논문을 찾지 못했습니다"를 headline 이나 cautions 에 정확히 적고, 원리·실무만 답해라.'),
    temperature: 0.25,
    maxTokens: 1600,
    schema: BR_SCHEMA,
  };
}

async function handleBatteryResearch(res, body, keyConfigured) {
  const q = s(body && body.q, 400);
  if (!q) {
    return send(res, 400, { ok: false, reason: 'missing_query', message: '질문(q)이 필요합니다.' });
  }
  const lite = !!(body && body.lite);
  const qq = brQueryEn(q);
  const qEn = qq.all, qCore = qq.core;
  const now = new Date();
  const p = lbKst(now);
  const nowLabel = `${p.y}-${lbPad(p.m)}-${lbPad(p.d)}(${LB_WEEKDAY_KO[p.wd] || ''}) ${lbPad(p.hh)}:${lbPad(p.mi)} KST`;

  let papers = [];
  let source = null;
  const errors = [];
  try {
    papers = await brOpenAlex(qEn, qCore);
    if (papers.length) source = 'openalex';
  } catch (err) {
    errors.push({ source: 'openalex', message: String((err && err.message) || err).slice(0, 160) });
  }
  if (!papers.length) {
    try {
      papers = await brCrossref(qEn);
      if (papers.length) source = 'crossref';
    } catch (err) {
      errors.push({ source: 'crossref', message: String((err && err.message) || err).slice(0, 160) });
    }
  }
  papers = brRank(papers);

  const base = {
    ok: true,
    action: 'battery_research',
    query: q,
    queryEn: qEn,
    queryCore: qCore,
    source,
    papers,
    generatedAtKst: nowLabel,
    keyConfigured,
    errors,
  };

  if (lite) {
    return send(res, 200, { ...base, answer: null, ai: { used: false, model: null, note: '논문 목록만 조회(lite)' } });
  }

  if (!keyConfigured || process.env.DISABLE_GEMINI === '1' || !papers.length) {
    return send(res, 200, {
      ...base,
      answer: null,
      ai: {
        used: false,
        model: null,
        note: !keyConfigured
          ? 'Gemini 키가 없어 논문 목록만 보여 줍니다.'
          : !papers.length
            ? '관련 논문을 찾지 못해 논문 해석은 만들지 않았습니다.'
            : 'Gemini 호출이 꺼져 있어 논문 목록만 보여 줍니다.',
      },
    });
  }

  try {
    const out = await generate(brPrompt(q, body && body.notes, papers), Date.now() + BR_AI_DEADLINE_MS);
    const parsed = extractJson(out && out.text);
    if (!parsed || !s(parsed.headline, 300)) {
      return send(res, 200, {
        ...base,
        answer: null,
        model: out && out.model,
        ai: { used: false, model: out && out.model, note: 'AI 응답 형식이 깨져 논문 목록만 보여 줍니다.' },
      });
    }
    const allowDoi = {};
    papers.forEach((x) => { if (x.doi) allowDoi[x.doi.toLowerCase()] = x.doi; });
    const notes = arr(parsed.paperNotes, 8)
      .map((x) => ({ doi: s(x && x.doi, 300), line: s(x && x.line, 240) }))
      .filter((x) => x.line && allowDoi[x.doi.toLowerCase()] || (x.line && !x.doi))
      .map((x) => ({ doi: allowDoi[x.doi.toLowerCase()] || null, line: x.line }));
    const answer = {
      headline: s(parsed.headline, 300),
      principle: arr(parsed.principle, 6).map((x) => s(x, 300)).filter(Boolean),
      practice: arr(parsed.practice, 6).map((x) => s(x, 300)).filter(Boolean),
      paperNotes: notes,
      cautions: arr(parsed.cautions, 6).map((x) => s(x, 300)).filter(Boolean),
    };
    return send(res, 200, {
      ...base,
      answer,
      model: out.model || null,
      ai: { used: true, model: out.model || null, note: null },
      elapsedMs: Date.now() - now.getTime(),
    });
  } catch (err) {
    const code = err && err.code;
    return send(res, 200, {
      ...base,
      answer: null,
      ai: {
        used: false,
        model: null,
        note:
          code === 'quota_exceeded'
            ? 'Gemini 하루 한도를 다 써서 논문 목록만 보여 줍니다.'
            : 'Gemini 응답이 지연·실패해 논문 목록만 보여 줍니다.',
      },
      aiError: { code: code || null, message: String((err && err.message) || err).slice(0, 200) },
    });
  }
}

/* ---------------------------------------------------------------- 🎬 쇼츠 전용 편집기 (shorts-editor.html)
 *
 * POST /api/content-ai { action:'shorts_analyze', tone, hint, clips:[{name,duration,width,height,frames:[{tSec,data}]}] }
 *   → { ok, model, data:{ storyArc{hook,climax,outro}, youtubeTitle, youtubeDescription, bgmMood,
 *                         segments:[{clipIndex,startSec,durationSec,speed,cropFocus,narration,subtitle}] } }
 * POST /api/content-ai { action:'shorts_rewrite', narration, subtitle, tone }
 *   → { ok, data:{ narration, subtitle } }
 * POST /api/content-ai { action:'shorts_tts', text, voiceId?, key? }
 *   → { ok, audio(base64), mime, alignment{characters[],character_start_times_seconds[],character_end_times_seconds[]} }
 *      ElevenLabs 키(서버 환경변수 ELEVENLABS_API_KEY 또는 요청의 key)가 없으면 ok:false + reason:'no_eleven_key'
 *      → 클라이언트는 /api/tts(무료 Edge 성우)로 폴백한다.
 */

const SHORTS_MAX_IMAGES = 15;
const SHORTS_MAX_ONE_B64 = 900 * 1024;      // 키프레임 1장(약 640KB JPEG → base64 870KB)
const SHORTS_MAX_TOTAL_B64 = 3300 * 1024;   // 요청 본문 한도(4.2MB) 안쪽
const SHORTS_BGMS = ['upbeat', 'chill', 'tense', 'none'];
const SHORTS_TONES = {
  energetic: '유쾌한 예능·후킹 (빠른 템포, 감탄사 활용, 1컷은 3초 안에 시선을 잡는 문장)',
  docu: '다큐멘터리·차분한 해설 ("~입니다/~습니다" 담담한 설명체, 과장·감탄 금지, 화면에 보이는 것 → 의미 순서)',
  touching: '감동·따뜻한 스토리 (사람과 순간에 초점, 서두르지 않고 마지막 컷에 여운)',
  sad: '슬픔·아린한 감성 (짧은 문장과 여백, 감정을 직접 말하기보다 장면·사물로 스미게)',
  happy: '기쁨·밝고 경쾌한 브이로그 (리듬 있는 구어체, 웃음·설렘·들뜬 표정)',
  vlog: '담백한 일상 브이로그 (1인칭으로 편하게, 과장 없이 그 순간을 담담하게)',
  info: '빠른 정보·핵심 요약 (숫자·포인트를 앞세운 간결한 설명체)',
  dramatic: '반전·긴장감 스릴러 (짧은 문장으로 궁금증을 쌓고 마지막에 뒤집기)',
};

const SHORTS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    storyArc: {
      type: 'OBJECT',
      properties: {
        hook: { type: 'STRING' },
        climax: { type: 'STRING' },
        outro: { type: 'STRING' },
      },
      required: ['hook', 'climax', 'outro'],
    },
    youtubeTitle: { type: 'STRING' },
    youtubeDescription: { type: 'STRING' },
    bgmMood: { type: 'STRING', enum: SHORTS_BGMS },
    hookOptions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          type: { type: 'STRING', enum: ['curiosity', 'direct', 'twist'] },
          text: { type: 'STRING' },
        },
        required: ['type', 'text'],
      },
    },
    segments: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          clipIndex: { type: 'INTEGER' },
          startSec: { type: 'NUMBER' },
          durationSec: { type: 'NUMBER' },
          speed: { type: 'NUMBER' },
          cropFocus: { type: 'STRING', enum: ['center', 'left', 'right'] },
          narration: { type: 'STRING' },
          subtitle: { type: 'STRING' },
        },
        required: ['clipIndex', 'startSec', 'durationSec', 'speed', 'cropFocus', 'narration', 'subtitle'],
      },
    },
  },
  required: ['storyArc', 'youtubeTitle', 'youtubeDescription', 'bgmMood', 'segments'],
};

function shortsClipLines(body) {
  const clips = arr(body.clips, 5);
  const images = [];
  const lines = [];
  let totalB64 = 0;
  let dropped = 0;
  clips.forEach((c, i) => {
    const frames = arr(c && c.frames, 8);
    lines.push(
      'Clip ' + i + ': 파일명="' + s(c && c.name, 80) + '", 길이=' + round1(num(c && c.duration, 0)) +
      '초, 해상도=' + Math.trunc(num(c && c.width, 1080)) + 'x' + Math.trunc(num(c && c.height, 1920)) +
      ', 키프레임 ' + frames.length + '장'
    );
    frames.forEach((f) => {
      const d = s(f && f.data, SHORTS_MAX_ONE_B64 + 1);
      if (!d) return;
      if (d.length > SHORTS_MAX_ONE_B64 || images.length >= SHORTS_MAX_IMAGES || totalB64 + d.length > SHORTS_MAX_TOTAL_B64) {
        dropped += 1;
        return;
      }
      totalB64 += d.length;
      images.push({ mimeType: 'image/jpeg', data: d });
      lines.push('  · 이미지 #' + images.length + ' = Clip ' + i + ' @ ' + round1(num(f && f.tSec, 0)) + '초');
    });
  });
  return { clips: clips, images: images, lines: lines, dropped: dropped };
}

/* 후킹 3안 정규화 — 모델이 타입을 한글로 주든 영어로 주든 curiosity/direct/twist 로 맞춘다. */
function normalizeHookOptions(list, fallbackHook) {
  const pick = (raw) => {
    const v = String(raw || '').toLowerCase();
    if (v.indexOf('호기심') >= 0 || v.indexOf('curio') >= 0) return 'curiosity';
    if (v.indexOf('반전') >= 0 || v.indexOf('twist') >= 0) return 'twist';
    if (v.indexOf('직설') >= 0 || v.indexOf('direct') >= 0) return 'direct';
    return '';
  };
  const out = [];
  (Array.isArray(list) ? list : []).forEach((o) => {
    const text = s(o && (o.text || o.hook || o.line || o.title), 40);
    if (!text) return;
    const type = pick(o && (o.type || o.kind || o.label)) || (out.length === 0 ? 'curiosity' : out.length === 1 ? 'direct' : 'twist');
    if (out.some((x) => x.text === text)) return;
    out.push({ type, text });
  });
  if (!out.length && fallbackHook) {
    const h = s(fallbackHook, 40);
    if (h) out.push({ type: 'direct', text: h });
  }
  return out.slice(0, 3);
}

async function handleShortsAnalyze(res, body, keyConfigured) {
  if (!keyConfigured) return send(res, 503, noKeyBody());
  const pack = shortsClipLines(body);
  if (!pack.clips.length) {
    return send(res, 400, {
      ok: false,
      reason: 'no_clips',
      message: '분석할 클립이 없습니다. 동영상을 올리거나 데모 체험을 먼저 불러와 주세요.',
    });
  }
  const toneKey = s(body.tone, 30) || 'energetic';
  const tone = SHORTS_TONES[toneKey] || SHORTS_TONES.energetic;
  const hint = s(body.hint, 800);
  const n = pack.clips.length;

  const user = [
    '아래 ' + n + '개 클립의 정보' + (pack.images.length ? '와 키프레임 이미지' : '') + '를 분석해서 15~45초 유튜브 쇼츠 편집 타임라인과 업로드 메타데이터를 만들어 주세요.',
    '',
    '[클립 목록]',
    pack.lines.join('\n'),
    '',
    '[원하는 톤] ' + tone,
    '[사용자 방향] ' + (hint || '초반 3초 후킹이 강하고 자연스럽게 이어지는 스토리'),
    '',
    '[규칙]',
    '1. clipIndex 는 0 ~ ' + (n - 1) + ' 사이의 정수. 실제로 없는 클립 번호를 쓰지 마세요.',
    '2. startSec 은 그 클립 길이 안쪽, durationSec 은 1.5~5.0초, speed 는 1.0~1.3 사이.',
    '2-1. 클립이 1개뿐이거나 긴 클립(15초 이상)이 있으면 1컷으로 뭉개지 마세요 — 그 영상의 앞→뒤 흐름에서 가장 재미있고 핵심적인 3~5개 구간을 골라 startSec·durationSec 이 서로 다른 기승전결 컷으로 쪼개세요. startSec 은 위에 적힌 키프레임 시각 근처에서 고르고, 같은 클립 안에서 구간이 겹치지 않게 하세요. 컷마다 서로 다른 키프레임(다른 장면)을 근거로 쓰세요.',
    '3. cropFocus 는 화면에서 중요한 피사체 위치 — center / left / right 중 하나.',
    '4. narration 은 성우가 3~4초에 읽을 자연스러운 한국어 구어체 한 문장(20자 안팎).',
    '5. subtitle 은 14자 이내 임팩트 자막. 같은 문장을 그대로 옮기지 말고 핵심만 남기세요.',
    '6. 첫 컷은 3초 안에 멈추게 하는 후킹, 마지막 컷은 저장·팔로우를 부르는 마무리.',
    '6-1. 마지막 컷은 절대 문장 중간이나 어정쩡한 말로 끝내지 말고, 전체 내용을 정리하는 완결된 한 줄 결론·여운·질문으로 깔끔하게 맺으세요. 저장·팔로우 유도는 그 결론 뒤에 자연스럽게 한 번만 붙입니다.',
    '7. youtubeTitle 은 40자 안팎의 클릭을 부르는 제목, youtubeDescription 은 2~3줄 요약 + 해시태그 5개.',
    '8. bgmMood 는 upbeat / chill / tense / none 중 하나. 영상 분위기에 맞게.',
    '9. hookOptions 는 화면 상단에 띄울 후킹 문구 3안 — type 은 curiosity(호기심형) / direct(직설형) / twist(반전형), ' +
      'text 는 24자 이내 한 줄. 서로 말투가 확실히 달라야 하고, 같은 문장을 복사하지 마세요.',
    '10. 화면에 실제로 보이는 것만 근거로 쓰세요. 확인되지 않은 가게 이름·가격·수치를 지어내지 마세요.',
    '11. 말투·자막 분위기는 [원하는 톤]을 따르세요 — 같은 영상이라도 톤이 다르면 대사가 완전히 달라져야 합니다.',
    '12. 마지막에 JSON 만 돌려주세요.',
  ].join('\n');

  const deadline = Date.now() + DEADLINE_MS;
  try {
    const out = await generate(
      {
        system:
          '당신은 조회수 높은 유튜브 쇼츠 전문 PD입니다. 주어진 클립·키프레임만 근거로 편집 타임라인을 설계하고, ' +
          '보이지 않는 사실은 만들지 않습니다. 대사는 사람이 실제로 말하듯 짧고 자연스러운 한국어 구어체로 씁니다.',
        user: user,
        schema: SHORTS_SCHEMA,
        temperature: 0.75,
        maxTokens: 2600,
        images: pack.images,
        maxImages: SHORTS_MAX_IMAGES,
      },
      deadline
    );

    let parsed = null;
    try {
      parsed = JSON.parse(out.text);
    } catch (_) {
      const j = extractJson(out.text);
      parsed = j || null;
    }
    if (!parsed || typeof parsed !== 'object') {
      return send(res, 200, {
        ok: false,
        action: 'shorts_analyze',
        reason: 'parse_failed',
        message: 'Gemini 응답을 JSON으로 읽지 못했습니다. 한 번 더 눌러 주세요.',
        model: out.model,
        __raw: String(out.text || '').slice(0, 1200),
      });
    }

    const arc = parsed.storyArc || {};
    const segs = arr(parsed.segments, 12)
      .map((g) => ({
        clipIndex: Math.max(0, Math.min(n - 1, Math.trunc(num(g && g.clipIndex, 0)))),
        startSec: Math.max(0, round1(num(g && g.startSec, 0))),
        durationSec: Math.max(1.5, Math.min(6, round1(num(g && g.durationSec, 3.4)))),
        speed: Math.max(0.8, Math.min(1.4, round1(num(g && g.speed, 1.0)))),
        cropFocus: ['center', 'left', 'right'].indexOf(String((g && g.cropFocus) || 'center')) >= 0
          ? String(g.cropFocus)
          : 'center',
        narration: s(g && g.narration, 220),
        subtitle: s(g && g.subtitle, 40),
      }))
      .filter((g) => g.narration || g.subtitle);

    if (!segs.length) {
      return send(res, 200, {
        ok: false,
        action: 'shorts_analyze',
        reason: 'empty_segments',
        message: '편집안이 비어 왔습니다. 한 번 더 눌러 주세요.',
        model: out.model,
      });
    }

    const warnings = [];
    if (pack.dropped) warnings.push('용량 때문에 키프레임 ' + pack.dropped + '장은 보내지 못했습니다.');

    return send(res, 200, {
      ok: true,
      action: 'shorts_analyze',
      model: out.model,
      data: {
        storyArc: {
          hook: s(arc.hook, 120),
          climax: s(arc.climax, 120),
          outro: s(arc.outro, 120),
        },
        youtubeTitle: s(parsed.youtubeTitle, 120),
        youtubeDescription: s(parsed.youtubeDescription, 900),
        bgmMood: SHORTS_BGMS.indexOf(String(parsed.bgmMood || '')) >= 0 ? String(parsed.bgmMood) : 'upbeat',
        hookOptions: normalizeHookOptions(parsed.hookOptions, arc.hook),
        segments: segs,
      },
      imagesUsed: pack.images.length,
      warnings: warnings,
    });
  } catch (err) {
    const code = (err && err.code) || 'gemini_unavailable';
    const status = code === 'quota_exceeded' ? 429 : 503;
    return send(res, status, {
      ok: false,
      action: 'shorts_analyze',
      reason: code,
      message:
        code === 'quota_exceeded'
          ? 'Gemini 무료 하루 한도를 다 썼습니다. 잠시 뒤 다시 시도해 주세요.'
          : 'Gemini가 응답하지 않았습니다. 잠시 뒤 다시 눌러 주세요.',
      tries: (err && err.tries) || [],
    });
  }
}

/* 🧬 레퍼런스 스타일 클로너 — 쇼츠 캡처 1장에서 배경 톤·자막색·포인트색·박스·추천 모션을 뽑는다.
   POST { action:'shorts_style_clone', image:{ mimeType:'image/jpeg|png|webp', data(base64) } }
   → { ok, data:{ backgroundTone, backgroundColor, textColor, accentColor, boxStyle, captionStyle, motion, lut, note } }
   · 쇼츠 키프레임 분석(shorts_analyze)과 같은 멀티모달 경로 — Gemini 가 캡처를 직접 본다.
   · 앱은 #rrggbb 만 받으므로 여기서 검증·정규화한다(모델이 색을 지어내도 엉뚱한 값이 UI 에 들어가지 않게). */
const STYLE_CLONE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    backgroundTone: { type: 'STRING' },
    backgroundColor: { type: 'STRING' },
    textColor: { type: 'STRING' },
    accentColor: { type: 'STRING' },
    boxStyle: { type: 'STRING' },
    captionStyle: { type: 'STRING' },
    motion: { type: 'STRING' },
    lut: { type: 'STRING' },
    note: { type: 'STRING' },
  },
  required: ['textColor', 'accentColor', 'captionStyle', 'motion'],
};

const STYLE_CLONE_PROMPT =
  '당신은 유튜브 쇼츠 자막·화면 디자이너입니다. 첨부한 쇼츠 캡처 1장을 보고 그 화면의 스타일을 수치로 옮겨 주세요.\n' +
  '규칙\n' +
  '1) backgroundTone: 검은 여백(레터박스)이면 "dark", 흰 여백이면 "white", 영상이 화면을 꽉 채우면 "blur".\n' +
  '2) backgroundColor: 배경·여백을 대표하는 색(#rrggbb).\n' +
  '3) textColor: 자막 본문 글자색(#rrggbb).\n' +
  '4) accentColor: 강조 단어·포인트 색(#rrggbb).\n' +
  '5) boxStyle: 자막 뒤 박스·가림막이 있으면 "soft"(반투명) 또는 "solid"(진한), 없으면 "none".\n' +
  '6) captionStyle: "capcut"(두꺼운 외곽선 볼드), "neon"(어두운 둥근 박스+발광), "pop"(포인트색 배지), "minimal"(얇고 깔끔).\n' +
  '7) motion: 어울리는 자막 모션 — "slam"(강조 단어 팝업), "karaoke"(단어별 채움), "slide"(아래에서 올라옴), "fade".\n' +
  '8) lut: 전체 색감 — "vivid"|"warm"|"cool"|"film"|"none".\n' +
  '9) note: 한국어 한 문장(40자 이내)으로 이 스타일의 특징.\n' +
  '색은 반드시 #rrggbb 6자리로 답하고, 보이지 않는 값을 지어내지 마세요.';

function styleCloneHex(v, fallback) {
  const t = String(v == null ? '' : v).trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(t) ? t : fallback;
}
function styleCloneEnum(v, allowed, fallback) {
  const t = String(v == null ? '' : v).trim().toLowerCase();
  return allowed.indexOf(t) >= 0 ? t : fallback;
}

async function handleShortsStyleClone(res, body, keyConfigured) {
  if (!keyConfigured) return send(res, 503, noKeyBody());
  const im = (body && body.image) || {};
  const mimeType = String(im.mimeType || 'image/jpeg').toLowerCase();
  const data = String(im.data || '');
  if (!/^image\/(jpeg|png|webp)$/.test(mimeType) || data.length < 100) {
    return send(res, 400, {
      ok: false, action: 'shorts_style_clone', reason: 'missing_image',
      message: '레퍼런스 이미지(PNG·JPG·WEBP)가 필요합니다.',
    });
  }
  if (data.length > 5.6e6) {
    return send(res, 413, {
      ok: false, action: 'shorts_style_clone', reason: 'image_too_large',
      message: '이미지가 너무 큽니다(약 4MB 이하). 쇼츠 화면을 한 장 캡처해 올려 주세요.',
    });
  }
  try {
    const out = await generate(
      {
        system: '당신은 유튜브 쇼츠 자막·화면 디자이너입니다. 첨부한 캡처 한 장에서 실제로 보이는 색과 스타일만 옮겨 적습니다. 보이지 않는 값은 지어내지 않습니다.',
        user: STYLE_CLONE_PROMPT,
        schema: STYLE_CLONE_SCHEMA,
        images: [{ mimeType, data }],
        temperature: 0.2,
        maxTokens: 500,
        fastFirst: true,
      },
      Date.now() + DEADLINE_MS
    );
    let parsed = null;
    try {
      parsed = JSON.parse(out.text);
    } catch (_) {
      parsed = extractJson(out.text) || null;
    }
    if (!parsed) {
      return send(res, 200, {
        ok: false, action: 'shorts_style_clone', reason: 'invalid_json',
        message: 'AI 응답이 JSON 형식이 아니었습니다. 한 번 더 눌러 주세요.', model: out.model,
      });
    }
    const backgroundTone = styleCloneEnum(parsed.backgroundTone, ['dark', 'white', 'blur'], 'blur');
    const payload = {
      backgroundTone,
      backgroundColor: styleCloneHex(parsed.backgroundColor, backgroundTone === 'white' ? '#ffffff' : '#0b0f14'),
      textColor: styleCloneHex(parsed.textColor, backgroundTone === 'white' ? '#111827' : '#ffffff'),
      accentColor: styleCloneHex(parsed.accentColor, '#facc15'),
      boxStyle: styleCloneEnum(parsed.boxStyle, ['none', 'soft', 'solid'], 'none'),
      captionStyle: styleCloneEnum(parsed.captionStyle, ['capcut', 'neon', 'pop', 'minimal'], 'capcut'),
      motion: styleCloneEnum(parsed.motion, ['fade', 'slam', 'karaoke', 'slide'], 'fade'),
      lut: styleCloneEnum(parsed.lut, ['none', 'vivid', 'warm', 'cool', 'film'], 'none'),
      note: s(parsed.note, 80),
    };
    return send(res, 200, { ok: true, action: 'shorts_style_clone', model: out.model, data: payload });
  } catch (err) {
    const code = (err && err.code) || 'gemini_unavailable';
    return send(res, code === 'quota_exceeded' ? 429 : 503, {
      ok: false, action: 'shorts_style_clone', reason: code,
      message:
        code === 'quota_exceeded'
          ? 'Gemini 무료 하루 한도를 다 썼습니다. 픽셀 팔레트 폴백으로도 적용할 수 있습니다.'
          : 'AI가 응답하지 않았습니다. 잠시 뒤 다시 시도하거나 픽셀 팔레트로 적용하세요.',
    });
  }
}

const SHORTS_REWRITE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    narration: { type: 'STRING' },
    subtitle: { type: 'STRING' },
  },
  required: ['narration', 'subtitle'],
};

async function handleShortsRewrite(res, body, keyConfigured) {
  if (!keyConfigured) return send(res, 503, noKeyBody());
  const narration = s(body.narration, 300);
  const subtitle = s(body.subtitle, 60);
  if (!narration && !subtitle) {
    return send(res, 400, {
      ok: false,
      reason: 'empty_text',
      message: '다시 쓸 대본이나 자막이 비어 있습니다.',
    });
  }
  const toneKey = s(body.tone, 30) || 'energetic';
  const tone = SHORTS_TONES[toneKey] || SHORTS_TONES.energetic;

  try {
    const out = await generate(
      {
        system:
          '당신은 유튜브 쇼츠 대본 작가입니다. 한 컷 분량의 성우 대사와 자막을 더 몰입감 있게 다듬습니다. ' +
          '없는 사실을 만들지 않고, 사람이 실제로 말하는 구어체로 씁니다.',
        user: [
          '유튜브 쇼츠의 한 컷 대본과 자막을 더 몰입감 있고 후킹하게 리라이팅해 주세요.',
          '현재 대본: "' + narration + '"',
          '현재 자막: "' + subtitle + '"',
          '원하는 톤: ' + tone,
          '규칙: narration 은 성우가 3~4초 안에 읽을 자연스러운 한국어 구어체 한 문장(20자 안팎), ' +
            'subtitle 은 14자 이내 임팩트 자막. 원래 뜻과 정보는 유지하세요.',
        ].join('\n'),
        schema: SHORTS_REWRITE_SCHEMA,
        temperature: 0.85,
        maxTokens: 400,
        fastFirst: true,
      },
      Date.now() + DEADLINE_MS
    );
    let parsed = null;
    try {
      parsed = JSON.parse(out.text);
    } catch (_) {
      const j = extractJson(out.text);
      parsed = j || null;
    }
    const nNar = s(parsed && parsed.narration, 220);
    const nSub = s(parsed && parsed.subtitle, 60);
    if (!nNar && !nSub) {
      return send(res, 200, {
        ok: false,
        action: 'shorts_rewrite',
        reason: 'parse_failed',
        message: '다시 쓴 문장이 비어 왔습니다. 한 번 더 눌러 주세요.',
        model: out.model,
      });
    }
    return send(res, 200, {
      ok: true,
      action: 'shorts_rewrite',
      model: out.model,
      data: { narration: nNar || narration, subtitle: nSub || subtitle },
    });
  } catch (err) {
    const code = (err && err.code) || 'gemini_unavailable';
    return send(res, code === 'quota_exceeded' ? 429 : 503, {
      ok: false,
      action: 'shorts_rewrite',
      reason: code,
      message:
        code === 'quota_exceeded'
          ? 'Gemini 무료 하루 한도를 다 썼습니다. 잠시 뒤 다시 시도해 주세요.'
          : 'Gemini가 응답하지 않았습니다. 잠시 뒤 다시 눌러 주세요.',
    });
  }
}

/* 🇰🇷 TTS 발음 교정 (2026-12-02) — '얇'의 겹받침(ㄼ)을 성우가 'ㅇ'으로 흘려 '얇은'을 '야른'으로 읽던 문제.
   화면 자막은 원문 그대로 두고 ElevenLabs 에 보내는 문장만 표준 발음대로 적는다.
   · 두 글자 → 두 글자 치환이라 글자 수가 같다 → 글자별 타임스탬프(alignment)를 원문에 그대로 쓸 수 있다.
   · '얇은지'·'얇아서'처럼 긴 형태를 먼저 바꿔야 '얇은' 규칙이 앞을 먹지 않는다. */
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
function koTtsPronounce(text) {
  let out = String(text == null ? '' : text);
  for (let i = 0; i < KO_PRONOUNCE.length; i++) {
    const from = KO_PRONOUNCE[i][0];
    if (out.indexOf(from) < 0) continue;
    out = out.split(from).join(KO_PRONOUNCE[i][1]);
  }
  return out;
}

/* ElevenLabs with-timestamps — 서버 환경변수 키가 있으면 키 입력 없이 단어 타임스탬프까지.
   키가 없으면 ok:false(no_eleven_key) 로 알리고, 클라이언트는 /api/tts 무료 성우로 폴백한다. */
async function handleShortsTts(res, body) {
  const orig = s(body.text, 600);
  if (!orig) return send(res, 400, { ok: false, reason: 'empty_text', message: '읽을 문장이 비어 있습니다.' });
  const text = koTtsPronounce(orig);
  const envKey = s(process.env.ELEVENLABS_API_KEY, 200);
  const key = s(body.key, 200) || envKey;
  if (!key) {
    return send(res, 200, {
      ok: false,
      reason: 'no_eleven_key',
      message: 'ElevenLabs 키가 없습니다. 무료 서버 성우(/api/tts)로 대신 읽습니다.',
    });
  }
  const voiceId = s(body.voiceId, 60) || s(process.env.ELEVENLABS_VOICE_ID, 60) || '21m00Tcm4TlvDq8ikWAM';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  try {
    const r = await fetch(
      'https://api.elevenlabs.io/v1/text-to-speech/' + encodeURIComponent(voiceId) + '/with-timestamps',
      {
        method: 'POST',
        headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: text,
          model_id: 'eleven_multilingual_v2',
          voice_settings: { stability: 0.45, similarity_boost: 0.78 },
        }),
        signal: ctrl.signal,
      }
    );
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      return send(res, r.status === 401 || r.status === 403 ? 401 : 502, {
        ok: false,
        reason: r.status === 401 || r.status === 403 ? 'eleven_key_rejected' : 'eleven_error',
        status: r.status,
        message: 'ElevenLabs 응답 오류(' + r.status + ') ' + String(t).slice(0, 140),
      });
    }
    const j = await r.json();
    if (!j || !j.audio_base64) {
      return send(res, 502, { ok: false, reason: 'eleven_empty', message: 'ElevenLabs 음성이 비어 왔습니다.' });
    }
    const al = j.alignment || j.normalized_alignment || {};
    /* 자막·단어 하이라이트는 원문 글자 그대로 돌려준다 — 음성만 '얄븐'으로 읽는다(글자 수가 같아 타이밍 그대로) */
    const alChars = arr(al.characters, 2000).map((c) => String(c));
    const origChars = Array.from(orig);
    const keepOrig = (text !== orig && alChars.length === origChars.length);
    return send(res, 200, {
      ok: true,
      engine: 'elevenlabs',
      mime: 'audio/mpeg',
      voiceId: voiceId,
      audio: j.audio_base64,
      pronounced: text !== orig ? 'ko' : '',
      alignment: {
        characters: keepOrig ? origChars : alChars,
        character_start_times_seconds: arr(al.character_start_times_seconds, 2000).map((v) => num(v, 0)),
        character_end_times_seconds: arr(al.character_end_times_seconds, 2000).map((v) => num(v, 0)),
      },
    });
  } catch (err) {
    return send(res, 504, {
      ok: false,
      reason: 'eleven_timeout',
      message: 'ElevenLabs 응답이 늦어 실패했습니다. 무료 서버 성우로 대신 읽습니다.',
    });
  } finally {
    clearTimeout(timer);
  }
}


/* ============================================================================
 * 💡 아이디어 → AI 쇼츠 (Idea2Shorts 통합)
 *   shorts-studio-pro(다른 오리진)가 절대 URL 로 부른다. 기존 액션은 그대로 둔다.
 *   - idea_topics      : 장르·키워드 → 조회수 노리는 후킹 주제 3안
 *   - idea_story       : 아이디어/자료 → 5컷 스토리보드(대사·자막·그림 프롬프트·카드·모션)
 *   - idea_image       : Pollinations 서버 프록시 / Gemini Image → base64 (캔버스 오염 방지)
 *   - idea_url_extract : 유튜브 자막·블로그 본문 → 아이디어 입력용 텍스트
 * ========================================================================= */

const IDEA_MAX_SCENES = 6;
const IDEA_TEXT_MAX = 2600;
const IDEA_IMAGE_TIMEOUT_MS = 30000;
const IDEA_IMAGE_MAX_BYTES = 3800 * 1024;

const IDEA_GENRE_LABEL = {
  psychology: '심리·뇌과학 팩트',
  story: '썰·반전 스토리',
  history: '미스터리·역사 비화',
  finance: '재테크·생활 꿀팁',
};

const IDEA_STYLE_PROMPT = {
  webtoon: 'Korean webtoon digital illustration style, clean sharp lineart, vibrant cinematic lighting, vertical 9:16 composition, no text',
  cinematic: 'Photorealistic cinematic film still, 35mm lens, shallow depth of field, dramatic lighting, vertical 9:16 composition, no text',
  anime: 'Warm Studio Ghibli inspired anime art style, painterly background, soft sunlight, expressive mood, vertical 9:16 composition, no text',
  noir: 'Dark mystery neo-noir aesthetic, high contrast shadows, moody neon rim light, vertical 9:16 composition, no text',
};

const IDEA_CAMERA_MOTIONS = ['zoom_in', 'zoom_out', 'pan_lr', 'shake'];

const SCHEMA_IDEA_TOPICS = {
  type: 'OBJECT',
  properties: {
    topics: {
      type: 'ARRAY',
      description: '서로 각도가 다른 주제 3개',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING', description: '쇼츠 주제 한 줄 (24자 이내)' },
          hook: { type: 'STRING', description: '첫 2초에 실제로 말할 구어체 후킹 문장 (30자 이내)' },
          angle: { type: 'STRING', description: '왜 클릭하게 되는지 한 줄 (20자 이내)' },
        },
        required: ['title', 'hook', 'angle'],
      },
    },
  },
  required: ['topics'],
};

const SCHEMA_IDEA_STORY = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING', description: '쇼츠 제목 (32자 이내)' },
    hashtags: { type: 'ARRAY', description: '해시태그 4개 (# 포함)', items: { type: 'STRING' } },
    hookOptions: {
      type: 'ARRAY',
      description: '상단 후킹 문구 3안 (말투를 다르게)',
      items: {
        type: 'OBJECT',
        properties: {
          tag: { type: 'STRING', description: 'curiosity / direct / twist' },
          text: { type: 'STRING', description: '20자 이내 한 줄' },
        },
        required: ['tag', 'text'],
      },
    },
    arc: {
      type: 'OBJECT',
      properties: {
        hook: { type: 'STRING', description: '초반 3초 후킹 (20자 이내)' },
        climax: { type: 'STRING', description: '핵심 전개 (20자 이내)' },
        outro: { type: 'STRING', description: '마무리·루프 (20자 이내)' },
      },
      required: ['hook', 'climax', 'outro'],
    },
    scenes: {
      type: 'ARRAY',
      description: '5개 컷 (순서대로)',
      items: {
        type: 'OBJECT',
        properties: {
          narration: { type: 'STRING', description: '성우 대사 — 한국어 구어체 한 문장, 55자 이내' },
          subtitle: { type: 'STRING', description: '화면 자막 14자 이내' },
          speaker: { type: 'STRING', description: 'A(질문자) 또는 B(전문가). 1인 모드면 모두 A' },
          cameraMotion: { type: 'STRING', description: 'zoom_in / zoom_out / pan_lr / shake' },
          cardType: { type: 'STRING', description: 'image 또는 card(숫자·비교)' },
          cardData: {
            type: 'OBJECT',
            description: 'cardType=card 일 때만',
            properties: {
              kind: { type: 'STRING', description: 'numbers / compare / list' },
              title: { type: 'STRING', description: '14자 이내' },
              items: {
                type: 'ARRAY',
                description: '2~3개',
                items: {
                  type: 'OBJECT',
                  properties: {
                    label: { type: 'STRING', description: '10자 이내' },
                    value: { type: 'STRING', description: '8자 이내' },
                  },
                  required: ['label', 'value'],
                },
              },
              footnote: { type: 'STRING', description: '20자 이내 (선택)' },
            },
          },
          emphasizeWord: { type: 'STRING', description: 'subtitle 안의 단어 하나' },
        },
        required: ['narration', 'subtitle', 'speaker', 'cameraMotion', 'cardType'],
      },
    },
  },
  required: ['title', 'hashtags', 'scenes'],
};

function ideaCleanHash(list) {
  return arr(list, 8)
    .map((h) => s(h, 26).replace(/\s+/g, ''))
    .filter(Boolean)
    .map((h) => (h.charAt(0) === '#' ? h : '#' + h));
}

function normIdeaStory(data, idea) {
  const d = data && typeof data === 'object' ? data : {};
  const palettes = [
    ['#1e1b4b', '#4338ca'],
    ['#3b0764', '#9333ea'],
    ['#0f172a', '#0284c7'],
    ['#064e3b', '#10b981'],
    ['#7c2d12', '#f97316'],
  ];
  const icons = ['🔥', '🧠', '⚡', '✨', '🎯'];
  const scenes = arr(d.scenes, IDEA_MAX_SCENES)
    .map((g, idx) => {
      const sc = g && typeof g === 'object' ? g : {};
      const narration = s(sc.narration, 220);
      const subtitle = s(sc.subtitle, 40);
      if (!narration && !subtitle) return null;
      const cardType = String(sc.cardType || '').toLowerCase() === 'card' ? 'card' : 'image';
      const cd = sc.cardData && typeof sc.cardData === 'object' ? sc.cardData : null;
      const items = cd ? arr(cd.items, 4).map((it) => ({
        label: s(it && it.label, 20),
        value: s(it && it.value, 16),
      })).filter((it) => it.label || it.value) : [];
      return {
        narration,
        subtitle: subtitle || narration.slice(0, 14),
        speaker: String(sc.speaker || '').toUpperCase() === 'B' ? 'B' : 'A',
        visualPrompt: s(sc.visualPrompt, 900),
        cameraMotion: IDEA_CAMERA_MOTIONS.indexOf(String(sc.cameraMotion)) >= 0 ? String(sc.cameraMotion) : 'zoom_in',
        cardType: cardType === 'card' && items.length ? 'card' : 'image',
        cardData: cardType === 'card' && items.length
          ? {
              kind: ['numbers', 'compare', 'list'].indexOf(String(cd.kind)) >= 0 ? String(cd.kind) : 'numbers',
              title: s(cd.title, 30) || subtitle,
              items,
              footnote: s(cd.footnote, 40),
            }
          : null,
        emphasizeWord: s(sc.emphasizeWord, 20),
        palette: palettes[idx % palettes.length],
        icon: icons[idx % icons.length],
      };
    })
    .filter(Boolean);

  const arc = d.arc && typeof d.arc === 'object' ? d.arc : {};
  return {
    title: s(d.title, 120) || s(idea, 80),
    hashtags: ideaCleanHash(d.hashtags),
    hookOptions: arr(d.hookOptions, 3).map((h) => ({
      tag: s(h && h.tag, 14) || 'hook',
      text: s(h && h.text, 60),
    })).filter((h) => h.text),
    arc: {
      hook: s(arc.hook, 60) || (scenes[0] ? scenes[0].subtitle : '') || '',
      climax: s(arc.climax, 60) || (scenes[1] ? scenes[1].subtitle : '') || '',
      outro: s(arc.outro, 60) || (scenes.length ? scenes[scenes.length - 1].subtitle : '') || '',
    },
    scenes,
  };
}

async function handleIdeaTopics(res, body, keyConfigured) {
  if (!keyConfigured) return send(res, 503, noKeyBody());
  const genre = s(body.genre, 30) || 'psychology';
  const keyword = s(body.keyword, 80).replace(/[#\n]/g, ' ').trim();
  const label = IDEA_GENRE_LABEL[genre] || IDEA_GENRE_LABEL.psychology;
  const user = [
    '유튜브 쇼츠 "' + label + '" 장르에서 지금 조회수가 잘 나오는 주제 3개를 추천해 주세요.',
    keyword ? '[키워드/관심사] ' + keyword : '[키워드/관심사] 없음 — 장르에서 흔히 먹히는 소재로',
    '',
    '[규칙]',
    '1. 세 주제는 서로 완전히 다른 각도여야 합니다(예: 통념 반박 / 숫자 비교 / 실전 상황).',
    '2. title 은 24자 이내 한 줄. hook 은 첫 2초에 실제로 말할 구어체 문장(30자 이내).',
    '3. angle 은 "왜 클릭하게 되는지"를 20자 이내로.',
    '4. 확인되지 않은 수치·고유명사·연구 결과를 사실처럼 쓰지 마세요. 필요한 수치는 "대부분", "절반쯤" 같은 안전한 표현으로.',
    '5. JSON 만 돌려주세요.',
  ].filter(Boolean).join('\n');

  const deadline = Date.now() + DEADLINE_MS;
  try {
    const out = await generate({
      system:
        '당신은 유튜브 쇼츠 기획자입니다. 클릭을 부르는 주제 3개를 각도가 겹치지 않게 제안하고, ' +
        '확인되지 않은 사실은 단정하지 않습니다.',
      user,
      schema: SCHEMA_IDEA_TOPICS,
      temperature: 0.95,
      maxTokens: 900,
      fastFirst: true,
    }, deadline);
    let parsed = null;
    try { parsed = JSON.parse(out.text); } catch (_) { parsed = extractJson(out.text); }
    const topics = arr(parsed && parsed.topics, 3)
      .map((t) => ({
        title: s(t && t.title, 60),
        hook: s(t && t.hook, 80),
        angle: s(t && t.angle, 60),
      }))
      .filter((t) => t.title);
    if (!topics.length) {
      return send(res, 200, {
        ok: false, action: 'idea_topics', reason: 'empty_topics',
        message: '주제를 만들지 못했습니다. 한 번 더 눌러 주세요.', model: out.model,
      });
    }
    return send(res, 200, { ok: true, action: 'idea_topics', model: out.model, genre, keyword, topics });
  } catch (err) {
    const code = (err && err.code) || 'gemini_unavailable';
    return send(res, code === 'quota_exceeded' ? 429 : 503, {
      ok: false, action: 'idea_topics', reason: code,
      message: code === 'quota_exceeded'
        ? 'Gemini 무료 하루 한도를 다 썼습니다. 잠시 뒤 다시 눌러 주세요.'
        : 'Gemini가 응답하지 않았습니다. 잠시 후 다시 시도해 주세요.',
      tries: (err && err.tries) || [],
    });
  }
}


const SCHEMA_IDEA_VISUALS = {
  type: 'OBJECT',
  properties: {
    prompts: { type: 'ARRAY', description: '컷 순서대로 영어 그림 프롬프트', items: { type: 'STRING' } },
  },
  required: ['prompts'],
};

/* 2단계 — 컷 설명을 영어 그림 프롬프트로 (짧은 응답이라 잘리지 않는다) */
async function ideaBuildVisualPrompts(scenes, artStyle, character, deadline) {
  const style = IDEA_STYLE_PROMPT[artStyle] || IDEA_STYLE_PROMPT.webtoon;
  const lines = scenes.map((sc, i) => (i + 1) + '. ' + (sc.subtitle || '') + ' — ' + (sc.narration || ''));
  const user = [
    '아래 한국어 컷을 영어 그림 프롬프트로 바꿔 주세요. 컷 수와 순서를 그대로 유지합니다.',
    '',
    '[화풍] ' + style,
    character ? '[주인공 외형 고정] ' + character : '[주인공] 한 명을 정해 모든 컷에서 똑같이',
    '',
    '[컷]',
    lines.join('\n'),
    '',
    '[규칙]',
    '1. 각 프롬프트는 영어 18단어 이내, 그림 안 글자 금지(no text), 세로 9:16 구도.',
    '2. 인물의 얼굴·머리·옷과 화풍을 모든 컷에서 똑같이 묘사하세요.',
    '3. 프롬프트 배열 길이는 정확히 ' + scenes.length + '개.',
    '4. JSON 만 돌려주세요.',
  ].join('\n');
  try {
    const out = await generate({
      system: 'You write short, concrete English image prompts for vertical 9:16 short-form videos. No text inside images.',
      user,
      schema: SCHEMA_IDEA_VISUALS,
      temperature: 0.6,
      maxTokens: 1000,
      fastFirst: true,
    }, deadline);
    let parsed = null;
    try { parsed = JSON.parse(out.text); } catch (_) { parsed = extractJson(out.text); }
    return arr(parsed && parsed.prompts, 8).map((p) => s(p, 400));
  } catch (err) {
    return [];
  }
}


/* Lite 모델이 가끔 "ghjklasdf..." 처럼 같은 문자열을 무한 반복하며 깨진다 — 그런 응답은 버린다. */
function ideaTextBroken(text) {
  const t = String(text || '');
  if (t.length < 40) return true;
  const m = t.match(/(.{4,12})\1{5,}/);
  if (m) return true;
  const probe = t.slice(Math.floor(t.length / 2), Math.floor(t.length / 2) + 8);
  if (probe.length >= 6 && t.split(probe).length > 8) return true;
  return false;
}

async function handleIdeaStory(res, body, keyConfigured) {
  if (!keyConfigured) return send(res, 503, noKeyBody());
  const idea = s(body.idea, 1200);
  const source = s(body.sourceText, IDEA_TEXT_MAX);
  if (!idea && !source) {
    return send(res, 400, {
      ok: false, action: 'idea_story', reason: 'missing_idea',
      message: '쇼츠로 만들 아이디어나 참고 자료(링크·글)를 먼저 넣어 주세요.',
    });
  }
  const genre = s(body.genre, 30) || 'psychology';
  const artStyle = s(body.artStyle, 30) || 'webtoon';
  const character = s(body.character, 200);
  const dialogue = body.dialogue === true || body.dialogue === 'true';
  const loop = body.loop === true || body.loop === 'true';

  const base = [
    '아래 아이디어를 15~30초 유튜브 쇼츠 스토리보드(5컷)로 바꿔 주세요.',
    '',
    '[아이디어] ' + (idea || '(링크에서 가져온 자료 — 아래 참고 자료 참조)'),
    source ? '\n[참고 자료]\n' + source.slice(0, 1800) : '',
    '',
    '[장르/톤] ' + (IDEA_GENRE_LABEL[genre] || IDEA_GENRE_LABEL.psychology),
    '[화풍] ' + artStyle,
    '[주인공 외형 고정] ' + (character || '아이디어에 어울리는 인물 하나를 정해 모든 컷에서 똑같이 유지'),
    '[대화 모드] ' + (dialogue
      ? '2인 티키타카 — A는 호기심 많은 질문자, B는 핵심을 찌르는 전문가. 번갈아 말한다.'
      : '1인 내레이션 — 모든 컷 speaker 는 A.'),
    '[무한 루프] ' + (loop
      ? '마지막 컷 대사가 첫 컷 대사로 자연스럽게 이어지게 한다.'
      : '깔끔한 결론으로 마무리한다.'),
    '',
    '[규칙]',
    '1. 첫 컷은 3초 안에 손가락을 멈추게 하는 후킹. 마지막 컷은 저장·구독 유도.',
    '1-1. 마지막 컷은 절대 문장 중간이나 어정쩡한 말로 끝내지 말고, 전체 내용을 정리하는 완결된 한 줄 결론·여운·질문으로 깔끔하게 맺으세요. 저장·구독 유도는 그 결론 뒤에 자연스럽게 한 번만 붙입니다.',
    '2. narration 은 성우가 3~4초에 읽을 한국어 구어체 한 문장(55자 이내). 숫자를 그대로 낭독하지 말고 의미로.',
    '3. subtitle 은 14자 이내 임팩트 자막. narration 을 그대로 옮기지 말 것.',
    '4. 각 컷 narration 은 서로 다른 장면이 되게 하세요(그림은 따로 만듭니다).',
    '5. cameraMotion 은 zoom_in / zoom_out / pan_lr / shake 중 다양하게.',
    '6. 숫자·비교가 핵심인 한 컷은 cardType=card 로 하고 cardData.items 2~3개를 채운다. 자막·대사에 실제로 나온 숫자만.',
    '7. emphasizeWord 는 그 컷 subtitle 안에 실제로 있는 단어 하나.',
    '8. 확인되지 않은 수치·가격·고유명사를 만들지 말 것.',
    '9. JSON 만 돌려주세요.',
  ].filter(Boolean).join('\n');

  const compactExtra = '\n\n[길이 제한] 출력이 길어 잘리지 않도록 컷 4개, narration 40자, visualPrompt 8단어 이내로 아주 짧게 쓰세요.';
  const deadline = Date.now() + DEADLINE_MS;
  let lastOut = null;
  let lastRaw = '';
  const tries = [];
  const promptOf = (variant) => ({
    system:
      '당신은 100만 조회수 유튜브 쇼츠 전문 작가·PD입니다. 주어진 아이디어와 참고 자료만 근거로 ' +
      '짧고 리듬감 있는 스토리보드를 씁니다. 보이지 않는 사실은 만들지 않고, 같은 문장을 반복하지 않습니다.',
    user: variant === 0 ? base : base + compactExtra,
    schema: SCHEMA_IDEA_STORY,
    temperature: variant === 0 ? 0.65 : 0.4,
    maxTokens: variant === 0 ? 3000 : 2500,
    fastFirst: true,
  });
  // 모델마다 무료 쿼터·컨디션이 달라서, 실패하면 다음 모델로 넘어간다.
  const plans = [
    { kind: 'generate', variant: 0 },
    { kind: 'direct', model: 'gemini-3.1-flash-lite', variant: 1 },
    { kind: 'direct', model: 'gemini-3-flash-preview', variant: 1 },
    { kind: 'generate', variant: 1 },
  ];

  for (let pi = 0; pi < plans.length; pi++) {
    const plan = plans[pi];
    const remaining = deadline - Date.now();
    if (remaining < 9000) break;
    try {
      let out = null;
      if (plan.kind === 'generate') {
        out = await generate(promptOf(plan.variant), deadline);
      } else {
        out = await callModel(plan.model, promptOf(plan.variant), Date.now() + Math.min(30000, remaining), true);
      }
      lastOut = out;
      lastRaw = String(out.text || '');
      if (out.finish === 'MAX_TOKENS') { tries.push({ step: pi + 1, model: out.model, reason: 'max_tokens' }); continue; }
      if (ideaTextBroken(lastRaw)) { tries.push({ step: pi + 1, model: out.model, reason: 'broken_text' }); continue; }
      let parsed = null;
      try { parsed = JSON.parse(lastRaw); } catch (_) { parsed = null; }
      if (!parsed || typeof parsed !== 'object') { tries.push({ step: pi + 1, model: out.model, reason: 'parse' }); continue; }
      const story = normIdeaStory(parsed, idea || source.slice(0, 120));
      if (story.scenes.length < 3) { tries.push({ step: pi + 1, model: out.model, reason: 'few_scenes' }); continue; }

      // 2단계: 영어 그림 프롬프트 (실패해도 대사로 대신 그린다)
      const needPrompts = story.scenes.some((sc2) => !sc2.visualPrompt || sc2.visualPrompt.length < 10);
      if (needPrompts) {
        const prompts = await ideaBuildVisualPrompts(story.scenes, artStyle, character, deadline - 6000);
        story.scenes.forEach((sc2, i2) => {
          if (!sc2.visualPrompt || sc2.visualPrompt.length < 10) {
            sc2.visualPrompt = prompts[i2] || (sc2.subtitle || sc2.narration || 'cinematic scene');
          }
        });
      }
      return send(res, 200, {
        ok: true, action: 'idea_story', model: out.model,
        artStyle: IDEA_STYLE_PROMPT[artStyle] ? artStyle : 'webtoon',
        story,
        attempts: pi + 1,
        chars: lastRaw.length,
        finish: out.finish || '',
        tokens: (out.usage && out.usage.candidatesTokenCount) || null,
        warnings: source ? ['참고 자료는 링크에서 읽은 본문 일부(' + source.length + '자)만 반영했습니다.'] : [],
      });
    } catch (err) {
      const code = (err && err.code) || 'gemini_unavailable';
      if (code === 'quota_exceeded') {
        tries.push({ step: pi + 1, model: plan.model || 'auto', reason: code });
        continue;
      }
      tries.push({ step: pi + 1, model: plan.model || 'auto', reason: code, message: String((err && err.message) || '').slice(0, 100) });
      lastRaw = String((err && err.message) || '').slice(0, 300);
    }
  }
  return send(res, 200, {
    ok: false, action: 'idea_story', reason: 'parse_failed',
    message: 'AI가 응답을 완성하지 못했습니다(여러 모델로 시도). 잠시 뒤 다시 눌러 주세요.',
    model: lastOut && lastOut.model,
    chars: lastRaw.length,
    tries,
    __raw: lastRaw.slice(0, 1200),
  });
}

async function ideaFetchImage(url, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(4000, ms));
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': PHOTO_UA, Accept: 'image/*' },
    });
    if (!r.ok) {
      const raw = await r.text().catch(() => '');
      const e = new Error('image_http_' + r.status);
      e.status = r.status;
      // 402 = 무료 한도(45초에 1장) — 본문이 JSON이 아니어도 상태코드만으로 판단한다.
      if (r.status === 402) {
        e.code = 'free_limit';
        e.retryAfterSec = 45;
      }
      try {
        const j = JSON.parse(raw);
        const msg = (j && j.error && j.error.message) || '';
        if (r.status === 402 || /FREE_LIMIT/i.test(String((j && j.error && j.error.code) || ''))) {
          const m = /retry after\s+(\d+)\s*s/i.exec(msg);
          e.code = 'free_limit';
          e.retryAfterSec = m ? Math.min(90, Math.max(5, parseInt(m[1], 10))) : 45;
        }
      } catch (_) {}
      throw e;
    }
    const ab = await r.arrayBuffer();
    const mime = String(r.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
    if (ab.byteLength < 1200) throw new Error('image_too_small');
    if (ab.byteLength > IDEA_IMAGE_MAX_BYTES) throw new Error('image_too_large');
    return { mime: /^image\/(jpeg|jpg|png|webp)$/.test(mime) ? mime : 'image/jpeg', buf: Buffer.from(ab) };
  } finally {
    clearTimeout(timer);
  }
}

async function ideaGeminiImage(prompt, reference) {
  /* 🔑 키 풀 — 1순위 키가 이미지 한도(429)에 걸리면 폴백 키로 같은 모델을 다시 시도한다(2026-12-07). */
  const keys = geminiKeyPool();
  if (!keys.length) return { ok: false, message: '서버 Gemini 키가 없어 Gemini Image 를 쓸 수 없습니다.' };
  const models = ['gemini-3.1-flash-image', 'gemini-2.5-flash-image'];
  const started = Date.now();
  const hardEnd = started + 22000;   /* ☁️ 워커 30초 벽 — 키·모델을 바꿔도 이 안에서 */
  let lastMsg = '';
  outer: for (const model of models) {
    for (let ki = 0; ki < keys.length; ki++) {
      if (Date.now() > hardEnd) break outer;
      const key = keys[ki];
    const parts = [];
    if (reference && reference.data) {
      parts.push({ text: 'Keep the exact same art style and the same main character appearance as this reference image.' });
      parts.push({ inlineData: { mimeType: String(reference.mimeType || 'image/jpeg'), data: String(reference.data) } });
    }
    parts.push({ text: 'Create a vertical 9:16 image with no text: ' + prompt });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 24000);
    try {
      const r = await fetch(API_ROOT + model + ':generateContent?key=' + encodeURIComponent(key), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['IMAGE'] } }),
        signal: ctrl.signal,
      });
      const j = await r.json().catch(() => null);
      if (!r.ok) {
        const em = (j && j.error && j.error.message) || ('HTTP ' + r.status);
        lastMsg = String(em).slice(0, 200);
        /* 429 는 키별 한도 — 다음 키가 있으면 그 키로 같은 모델을 다시, 없으면 정직하게 한도로 반환 */
        if (r.status === 429 && ki < keys.length - 1) continue;
        if (r.status === 429) {
          return {
            ok: false,
            reason: 'gemini_image_quota',
            message: 'Gemini 이미지 무료 한도를 다 썼습니다(429). 무료 Pollinations 엔진을 쓰거나 내장 모션 그래픽으로 대체해 주세요.',
          };
        }
        continue;
      }
      const cps = (j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
      const ip = cps.find((p) => p && p.inlineData && p.inlineData.data);
      if (!ip) { lastMsg = 'Gemini 응답에 이미지가 포함되지 않았습니다.'; continue; }
      return {
        ok: true, engine: 'gemini', model,
        mime: ip.inlineData.mimeType || 'image/png',
        buf: Buffer.from(ip.inlineData.data, 'base64'),
      };
    } catch (e) {
      lastMsg = String((e && e.message) || e).slice(0, 160);
    } finally {
      clearTimeout(timer);
    }
    }
  }
  return { ok: false, reason: 'gemini_image_failed', message: lastMsg || 'Gemini 이미지 생성에 실패했습니다.' };
}

/* ================================================================
   🎨 이모티콘 스튜디오 AI Pro (emoticon-studio-pro) 전용 액션
   · emoticon_plan  : 테마·컨셉·사진 → 24종 문구/표정/영문 프롬프트 + OGQ 제목·태그
   · emoticon_image : 기준 캐릭터(레퍼런스) 1장을 함께 넘겨 24장 일관성을 잠그고,
                      "NO text · pure white background" 를 강제해 AI 글씨 깨짐을 막는다.
   ================================================================ */

const EMOTICON_CATEGORIES = [
  '인사', '인사', '인사',
  '긍정/답변', '긍정/답변', '긍정/답변', '긍정/답변',
  '감사/사과', '감사/사과', '감사/사과', '감사/사과',
  '리액션/웃음', '리액션/웃음', '리액션/웃음', '리액션/웃음',
  '부정/화남', '부정/화남', '부정/화남',
  '특수상황', '특수상황',
  '콤보 1-A', '콤보 1-B', '콤보 2-A', '콤보 2-B',
];

const EMOTICON_STYLE_LOCK =
  'STRICT REQUIREMENTS: absolutely NO text, NO letters, NO numbers, NO speech bubbles, NO watermark, NO brand logo. ' +
  'Exactly one character, fully visible and centered with margin. Pure solid flat white background (#FFFFFF) for easy cutout. ' +
  'Clean bold sticker outline, consistent line weight and the same palette as the reference.';

/* 3×3 그리드 시트 모드 — 스티커 락('캐릭터 정확히 1명')은 9컷 시트와 정면으로 충돌한다.
   시트는 9칸 그리드를 요구하는 전용 락을 쓴다(프론트·API 호출 1/9 절감). */
const EMOTICON_SHEET_STYLE_LOCK =
  'STRICT REQUIREMENTS: one single 3x3 GRID SHEET with exactly 9 poses of the SAME character — exactly 3 equal columns and 3 equal rows, equal cell size, even spacing, no cell borders or grid lines. ' +
  'Each character fully visible and centered inside its own cell with margin; identical face shape, eye style, proportions, palette and line weight in all 9 cells. ' +
  'absolutely NO text, NO letters, NO numbers, NO speech bubbles, NO watermark, NO brand logo. ' +
  'Pure solid flat white (#FFFFFF) background in every cell for easy cutout. Clean bold sticker outline.';

/* 턴어라운드(정면·측면·뒷면+표정) 시트 전용 락 — '한 명' / '3×3 그리드' 락과 모두 다르다. */
const EMOTICON_TURNAROUND_STYLE_LOCK =
  'STRICT REQUIREMENTS: ONE character turnaround reference sheet on a pure solid flat white (#FFFFFF) background: front view, three-quarter side view, back view, and 4 facial expressions in a single row. ' +
  'The SAME single character from different angles — never different characters. Consistent face shape, eye style, proportions, palette and line weight across every view. ' +
  'Absolutely NO text, NO letters, NO numbers, NO speech bubbles, NO watermark, NO brand logo. Clean bold sticker outline, evenly spaced views with margin.';

const SCHEMA_EMOTICON_PLAN = {
  type: 'OBJECT',
  properties: {
    charName: { type: 'STRING' },
    worldview: { type: 'STRING' },
    visualPrompt: { type: 'STRING' },
    ogqTitle: { type: 'STRING' },
    ogqTags: { type: 'ARRAY', items: { type: 'STRING' } },
    slots: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          text: { type: 'STRING' },
          desc: { type: 'STRING' },
          prompt: { type: 'STRING' },
        },
        required: ['text', 'desc', 'prompt'],
      },
    },
  },
  required: ['charName', 'worldview', 'visualPrompt', 'slots'],
};

const SCHEMA_EMOTICON_SEO = {
  type: 'OBJECT',
  properties: {
    kr: { type: 'STRING' },
    en: { type: 'STRING' },
    jp: { type: 'STRING' },
    tw: { type: 'STRING' },
  },
  required: ['kr', 'en', 'jp', 'tw'],
};

const EMOTICON_CATEGORY_LINE =
  '24종 순서 고정: 1-3 인사 / 4-7 긍정·답변 / 8-11 감사·사과 / 12-15 리액션·웃음 / 16-18 부정·화남 / ' +
  '19-20 특수상황 / 21-22 연속콤보1(A→B) / 23-24 연속콤보2(A→B). 반드시 정확히 24개.';

const EMOTICON_PRESET_HINT = {
  basic: '사물 의인화 기본 — 사진 속 사물의 성격을 살린 일상 리액션',
  blogger: '블로거 리뷰용 — 내돈내산·협찬아님·강추·솔직후기·언박싱·구분선처럼 리뷰 글에 끼워 넣는 문구',
  worker: '주식·직장인용 — 출근·칼퇴·회의·야근·상한가·손절·존버 같은 직장·투자 리액션',
  couple: '가족·연인용 — 사랑해·보고싶어·고마워·잘자·놀자 같은 다정한 리액션',
};

/* 의인화 스타일 12종 · 화풍 프리셋 14종 — 화면 라벨 → 영문 프롬프트 (emoticon-studio-pro 와 1:1) */
const EMOTICON_ANTHRO_PROMPT = {
  'SD 2등신 (팔·다리 추가)': 'super-deformed 2-head-tall chibi body, tiny stubby arms and legs, big round head',
  '심플 페이스 (사물 형태 유지 + 표정만)': 'keep the original object silhouette intact and add only a simple cute face (expressive eyes, small mouth), no limbs',
  '말랑 젤리·인형화': 'soft squishy translucent jelly-plush body, gummy texture, rounded plush seams',
  '치비 1.5등신 (왕머리 꼬마)': 'chibi 1.5-head-tall proportions, oversized head, small toddler body',
  '뚱뚠이 찹쌀떡 체형': 'round chubby rice-cake body, plump cheeks, squishy belly',
  '동글이 무표정 짤방형': 'perfectly round body with a blank deadpan poker face, meme reaction style',
  '오피스 직장인 (명찰·커피 소품)': 'office worker version wearing a shirt and a neck-strap ID badge, holding a paper coffee cup',
  '수인·동물 귀 꼬리화': 'kemono anthro version with animal ears and a fluffy tail on the object body',
  '3등신 하이틴 소년/소녀': '3-head-tall teen boy/girl body with youthful slim proportions and a trendy casual outfit',
  '롱다리·길쭉이 B급 개그 체형': 'long spindly comic limbs and a stretched tall body, intentionally goofy B-grade gag proportions',
  '후드·모자 쓴 꾸러기': 'wearing an oversized hoodie and a beanie/cap, playful little rascal look',
  '미니 도트 마스코트': 'tiny pixel-dot mascot body with minimal dot eyes and a small compact silhouette',
};

const EMOTICON_ARTSTYLE_PROMPT = {
  '몽글 손그림': 'warm hand-drawn crayon and colored-pencil texture with soft rounded strokes',
  '깔끔 플랫 벡터': 'clean flat vector illustration with crisp bold outlines and flat color fills',
  'B급 병맛 낙서': 'goofy B-grade doodle scribble, intentionally messy kitsch humor',
  '파스텔 수채화': 'soft pastel watercolor wash, gentle paper grain, cozy mood',
  '3D 클레이': 'glossy 3D clay render, soft squishy figurine, studio lighting',
  '인스타툰': 'Korean Instagram webtoon style, thick black outlines, simple flat cel shading',
  '레트로 90년대 애니풍': '1990s retro anime cel style, slightly grainy film colors, vintage line art',
  '연필 스케치·낙서장': 'pencil sketch on notebook paper, rough graphite hatching, doodle margin notes',
  '유광 에나멜 스티커': 'glossy enamel pin sticker finish, sharp highlight shine, thick die-cut white border',
  '네온 팝아트': 'neon pop-art poster style, high-contrast saturated colors, bold graphic shapes',
  '한국 수묵·민화풍': 'Korean ink-and-wash sumukhwa with minhwa folk-painting motifs, visible brush strokes',
  '양모 펠트 인형 질감': 'needle-felted wool texture, fuzzy fibers, handmade plush look',
  '종이 오리기 (페이퍼 컷)': 'layered paper-cut collage, cut-paper edges, subtle drop shadows',
  '픽셀 도트 8비트': '8-bit pixel art with a limited palette and crisp pixel dithering',
};

function emoticonDefaultSlot(i) {
  const cat = EMOTICON_CATEGORIES[i] || '리액션/웃음';
  return {
    text: '안녕',
    desc: cat + ' 기본 표정',
    prompt: 'friendly waving hello with a warm smile',
    category: cat,
  };
}

async function handleEmoticonPlan(res, body, keyConfigured) {
  if (!keyConfigured) return send(res, 503, noKeyBody());
  const mode = s(body.mode, 20);
  const charName = s(body.charName, 40);
  const concept = s(body.concept, 300);
  const visualPrompt = s(body.visualPrompt, 600);
  const anthro = s(body.anthro, 60);
  const artStyle = s(body.artStyle, 60);
  const anthroPrompt = s(body.anthroPrompt, 220) || EMOTICON_ANTHRO_PROMPT[anthro] || '';
  const artStylePrompt = s(body.artStylePrompt, 220) || EMOTICON_ARTSTYLE_PROMPT[artStyle] || '';
  const preset = s(body.preset, 20) || 'basic';
  const platform = s(body.platform, 20) || 'ogq';
  const cleanup = body.cleanup !== false;
  const theme = s(body.theme, 120);

  const photo = body.photo && body.photo.data && /^image\/(jpeg|png|webp)$/.test(String(body.photo.mimeType || ''))
    ? { data: String(body.photo.data).slice(0, 2.4 * 1024 * 1024), mimeType: String(body.photo.mimeType) }
    : null;

  const deadline = Date.now() + DEADLINE_MS;

  if (mode === 'seo') {
    const user = [
      '이모티콘 마켓(네이버 OGQ / 라인 크리에이터스) 등록용 다국어 SEO 문구를 작성하세요.',
      '[캐릭터] ' + (charName || '이름 없음'),
      '[세계관/컨셉] ' + (concept || '사물 의인화 캐릭터'),
      '[기획 프리셋] ' + (EMOTICON_PRESET_HINT[preset] || preset),
      '',
      '[형식]',
      'kr: "[제목] ...\\n[소개] ...\\n[태그] #태그1 #태그2 ... (태그 10개, 명사 위주)"',
      'en / jp / tw: 각각 "Title: ...\\nDesc: ...\\nTags: tag1, tag2 ...(10개)"',
      '확인되지 않은 수치·고유명사·브랜드는 쓰지 마세요. JSON 만 돌려주세요.',
    ].join('\n');
    try {
      const out = await generate({
        system: '당신은 이모티콘 마켓 SEO 카피라이터입니다. 과장 없이 검색되는 명사 위주의 태그를 씁니다.',
        user,
        schema: SCHEMA_EMOTICON_SEO,
        temperature: 0.7,
        maxTokens: 1200,
        fastFirst: true,
      }, deadline);
      let parsed = null;
      try { parsed = JSON.parse(out.text); } catch (_) { parsed = extractJson(out.text); }
      const d = parsed || {};
      return send(res, 200, {
        ok: true, action: 'emoticon_plan', mode: 'seo', model: out.model,
        data: { kr: s(d.kr, 1600), en: s(d.en, 1200), jp: s(d.jp, 1200), tw: s(d.tw, 1200) },
      });
    } catch (err) {
      const code = (err && err.code) || 'gemini_unavailable';
      return send(res, code === 'quota_exceeded' ? 429 : 503, {
        ok: false, action: 'emoticon_plan', mode: 'seo', reason: code,
        message: code === 'quota_exceeded'
          ? 'Gemini 무료 하루 한도를 다 썼습니다. 잠시 뒤 다시 시도해 주세요.'
          : 'Gemini가 응답하지 않았습니다. 잠시 후 다시 시도해 주세요.',
        tries: (err && err.tries) || [],
      });
    }
  }

  const user = [
    '상업용 이모티콘 24종을 기획하세요.',
    '[캐릭터 이름] ' + (charName || '(사진에서 새로 지어 주세요)'),
    '[세계관/한 줄 컨셉] ' + (concept || '(사진을 보고 정해 주세요)'),
    '[비주얼 DNA] ' + (visualPrompt || '(사진을 보고 영문 1~2문장으로 정리해 주세요)'),
    '[의인화 스타일] ' + (anthro || 'SD 2등신 (팔·다리 추가)') + (anthroPrompt ? ' → ' + anthroPrompt : ''),
    '[화풍] ' + (artStyle || '몽글 손그림') + (artStylePrompt ? ' → ' + artStylePrompt : ''),
    '[스타일 고정] 24개 prompt 는 위 의인화·화풍 지시를 전제로 쓴다. 다른 체형·화풍으로 바꾸지 말 것.',
    '[기획 프리셋] ' + (EMOTICON_PRESET_HINT[preset] || preset),
    preset !== 'basic' ? '[중요] 24개 문구는 반드시 위 프리셋의 사용 상황(예: 리뷰 글에 끼워 넣는 말)에 맞춰야 합니다. 일반 인사말로 채우지 마세요.' : '',
    '[플랫폼] ' + platform,
    '[상표 클린업] ' + (cleanup ? '브랜드 로고·실제 글씨는 모두 제거하고 하트 테이프·별 스티커 같은 오리지널 무늬로 치환' : '원본 유지'),
    theme ? '[추가 테마] ' + theme : '',
    '',
    '[규칙]',
    EMOTICON_CATEGORY_LINE,
    '1. text 는 실제 채팅에 쓰는 짧은 한국어 문구(공백 포함 10자 이내, 이모지 1개까지). 24개 모두 서로 달라야 합니다.',
    '2. desc 는 한국어로 그 컷의 표정·포즈 설명(30자 이내).',
    '3. prompt 는 이미지 생성용 영문 한 줄(포즈·표정·소품). 그림 속 글씨를 넣으라는 표현은 절대 쓰지 마세요.',
    '4. 콤보 21→22, 23→24 는 이어 보냈을 때 이야기가 이어지도록 A/B 를 짝으로 설계하세요.',
    '5. ogqTitle 은 20자 이내, ogqTags 는 검색용 명사 10개(# 없이).',
    '6. 확인되지 않은 브랜드·유명인·수치는 쓰지 마세요.',
  ].filter(Boolean).join('\n');

  try {
    const out = await generate({
      system:
        '당신은 네이버 OGQ 마켓·라인 크리에이터스에서 실제 판매되는 이모티콘을 기획하는 아트디렉터입니다. ' +
        '짧고 바로 쓰이는 한국어 문구와, 그림에 글씨를 넣지 않는 영문 포즈 프롬프트를 씁니다.',
      user,
      images: photo ? [photo] : [],
      schema: SCHEMA_EMOTICON_PLAN,
      temperature: 0.9,
      maxTokens: 3000,
      fastFirst: true,
    }, deadline);

    let parsed = null;
    try { parsed = JSON.parse(out.text); } catch (_) { parsed = extractJson(out.text); }
    if (!parsed) {
      return send(res, 200, {
        ok: false, action: 'emoticon_plan', reason: 'empty_plan',
        message: '기획을 만들지 못했습니다. 한 번 더 눌러 주세요.', model: out.model,
      });
    }
    const rawSlots = arr(parsed.slots, 40);
    const slots = [];
    for (let i = 0; i < 24; i++) {
      const it = rawSlots[i] || {};
      const fallback = emoticonDefaultSlot(i);
      slots.push({
        text: s(it.text, 24) || fallback.text,
        desc: s(it.desc, 60) || fallback.desc,
        prompt: s(it.prompt, 220) || fallback.prompt,
        category: EMOTICON_CATEGORIES[i],
      });
    }
    return send(res, 200, {
      ok: true, action: 'emoticon_plan', model: out.model, preset, platform,
      data: {
        charName: s(parsed.charName, 40) || charName || '이모티콘 캐릭터',
        worldview: s(parsed.worldview, 120) || concept,
        visualPrompt: s(parsed.visualPrompt, 600) || visualPrompt,
        ogqTitle: s(parsed.ogqTitle, 80),
        ogqTags: arr(parsed.ogqTags, 12).map((t) => s(t, 30).replace(/^#/, '')).filter(Boolean),
        slots,
      },
    });
  } catch (err) {
    const code = (err && err.code) || 'gemini_unavailable';
    return send(res, code === 'quota_exceeded' ? 429 : 503, {
      ok: false, action: 'emoticon_plan', reason: code,
      message: code === 'quota_exceeded'
        ? 'Gemini 무료 하루 한도를 다 썼습니다. 잠시 뒤 다시 시도해 주세요.'
        : 'Gemini가 응답하지 않았습니다. 잠시 후 다시 시도해 주세요.',
      tries: (err && err.tries) || [],
    });
  }
}

async function emoticonGeminiImage(prompt, reference, aspectRatio, mode) {
  /* 🔑 키 풀 — 1순위 키가 이미지 한도(429)에 걸리면 폴백 키로 같은 모델을 다시 시도한다(2026-12-07).
     이미지 모델은 키별 한도가 따로라, 새 키로 바꿔도 예전 키로 그릴 수 있는 경우를 살린다. */
  const keys = geminiKeyPool();
  if (!keys.length) return { ok: false, reason: 'missing_gemini_key', message: '서버 Gemini 키가 없어 이미지를 만들 수 없습니다.' };
  const models = ['gemini-3.1-flash-image', 'gemini-2.5-flash-image'];
  const started = Date.now();
  const hardEnd = started + 22000;   /* ☁️ 워커 30초 벽 — 키·모델을 바꿔도 이 안에서 */
  let lastMsg = '';
  let quotaHit = false;

  outer: for (const model of models) {
    for (let ki = 0; ki < keys.length; ki++) {
      const key = keys[ki];
      if (Date.now() > hardEnd) break outer;
    const parts = [];
    if (reference && reference.data) {
      parts.push({
        text: mode === 'edit'
          ? 'This is the sticker image to edit. Keep the same character, same art style and the same composition.'
          : (mode === 'sheet'
            ? 'REFERENCE CHARACTER — the SAME character must appear 9 times inside a 3x3 grid sheet with identical face shape, eye style, proportions, colors and line weight.'
            : mode === 'turnaround'
              ? 'REFERENCE CHARACTER — the SAME character, shown from front, side and back in one turnaround sheet with identical face shape, eye style, proportions, colors and line weight.'
              : 'REFERENCE CHARACTER — the SAME character must appear in the new image with identical face shape, eye style, proportions, colors and line weight.'),
      });
      parts.push({ inlineData: { mimeType: String(reference.mimeType || 'image/jpeg'), data: String(reference.data) } });
    }
    parts.push({ text: prompt + '\n\n' + (mode === 'sheet' ? EMOTICON_SHEET_STYLE_LOCK
      : mode === 'turnaround' ? EMOTICON_TURNAROUND_STYLE_LOCK
      : EMOTICON_STYLE_LOCK) });

    const bodyBase = {
      contents: [{ role: 'user', parts }],
      generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: aspectRatio || '1:1' } },
    };
    const ctrl = new AbortController();
    const timer = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, 26000);
    try {
      let r = await fetch(API_ROOT + model + ':generateContent?key=' + encodeURIComponent(key), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyBase),
        signal: ctrl.signal,
      });
      let j = await r.json().catch(() => null);
      if (!r.ok && r.status === 400) {
        // imageConfig 를 지원하지 않는 모델이면 비율 없이 한 번 더
        const msg = String((j && j.error && j.error.message) || '');
        if (/imageConfig|aspect|Unknown name/i.test(msg)) {
          const retryBody = { contents: bodyBase.contents, generationConfig: { responseModalities: ['IMAGE'] } };
          r = await fetch(API_ROOT + model + ':generateContent?key=' + encodeURIComponent(key), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(retryBody),
            signal: ctrl.signal,
          });
          j = await r.json().catch(() => null);
        }
      }
      if (!r.ok) {
        if (r.status === 429) {
          // 모델·키별 한도 — 다음 키(없으면 다음 이미지 모델)도 시도한다(전부 429면 quota 로 반환).
          quotaHit = true;
          lastMsg = 'Gemini 이미지 무료 한도(429): ' + String((j && j.error && j.error.message) || '').slice(0, 160);
          continue;
        }
        lastMsg = String((j && j.error && j.error.message) || ('HTTP ' + r.status)).slice(0, 220);
        continue;
      }
      const cps = (j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
      const ip = cps.find((p) => p && p.inlineData && p.inlineData.data);
      if (!ip) {
        const fr = (j && j.candidates && j.candidates[0] && j.candidates[0].finishReason) || '';
        lastMsg = 'Gemini 응답에 이미지가 없습니다.' + (fr ? ' (' + fr + ')' : '');
        continue;
      }
      const buf = Buffer.from(ip.inlineData.data, 'base64');
      return {
        ok: true, engine: 'gemini', model,
        mime: ip.inlineData.mimeType || 'image/png',
        data: ip.inlineData.data,
        bytes: buf.length,
        ms: Date.now() - started,
      };
    } catch (e) {
      lastMsg = (e && e.name === 'AbortError')
        ? model + ' 응답 시간 초과(26초)'
        : String((e && e.message) || e).slice(0, 180);
    } finally {
      clearTimeout(timer);
    }
    }
  }
  if (quotaHit) {
    return {
      ok: false, reason: 'gemini_image_quota',
      message: 'Gemini 이미지 무료 한도를 다 썼습니다(429). 오늘은 내장 샘플로 UI를 확인하고, 한도가 풀리면 다시 시도해 주세요.',
      detail: String(lastMsg || '').slice(0, 300),
    };
  }
  return { ok: false, reason: 'gemini_image_failed', message: lastMsg || 'Gemini 이미지 생성에 실패했습니다.' };
}

/* ----------------------------------------------------------------
   🆓 무료 폴백 엔진 — Pollinations (키·결제 없음, IP당 45초에 1장)
   · 브리프: image.pollinations.ai 를 서버에서 받아 base64 로 내려
     캔버스 오염(CORS taint)을 막고, seed 로 캐릭터 일관성을 최대한 잡는다.
   · 402 FREE_LIMIT 이면 retryAfterSec 를 정직하게 올려보내 프론트가 대기 후 재시도한다.
   ---------------------------------------------------------------- */
const EMOTICON_POLL_STYLE =
  'cute flat vector sticker illustration, thick white outline, solid pure white background #FFFFFF, NO text, NO letters, NO watermark';
const EMOTICON_POLL_BASE_PX = 768;

/* 1:1 은 768×768(브리프 기준), 나머지 비율은 같은 픽셀예산으로 비율 유지 */
function emoticonPollSize(aspectRatio) {
  switch (aspectRatio) {
    case '16:9': return { width: 1024, height: 576 };
    case '9:16': return { width: 576, height: 1024 };
    case '4:3': return { width: 896, height: 672 };
    case '3:4': return { width: 672, height: 896 };
    default: return { width: EMOTICON_POLL_BASE_PX, height: EMOTICON_POLL_BASE_PX };
  }
}

async function emoticonPollinationsImage(prompt, seed, aspectRatio, budgetMs) {
  const size = emoticonPollSize(aspectRatio);
  const started = Date.now();
  /* 스타일 문구를 앞에 둔다 — 무료 모델은 뒷문장을 잘 버리기 때문에 앞에 두어야 조금이라도 붙는다.
     (참고: 무료 레거시 엔드포인트는 2026-08 브랜딩 변경으로 pollinations.ai 로고가 강제 삽입된다.
      nologo 는 무시되므로 'NO watermark' 는 모델 프롬프트일 뿐 로고 제거를 보장하지 않는다.) */
  const fullPrompt = (EMOTICON_POLL_STYLE + '. ' + prompt).slice(0, 1200);
  const build = (sd) =>
    'https://image.pollinations.ai/prompt/' + encodeURIComponent(fullPrompt) +
    '?width=' + size.width + '&height=' + size.height + '&seed=' + sd +
    '&nologo=true&enhance=false&private=true';
  const tries = [];
  let got = null;
  let retryAfterSec = 0;
  let lastMsg = '';

  for (let i = 0; i < 3 && !got; i++) {
    const left = Math.min(budgetMs || 40000, 40000) - (Date.now() - started);
    if (left < 6000) break;
    const ctrl = new AbortController();
    const timer = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, Math.min(left, 30000));
    try {
      const r = await fetch(build(seed + i * 13), {
        signal: ctrl.signal,
        headers: { 'User-Agent': PHOTO_UA, Accept: 'image/*' },
      });
      if (!r.ok) {
        const raw = await r.text().catch(() => '');
        lastMsg = 'HTTP ' + r.status;
        let freeLimit = r.status === 402;
        /* Retry-After 헤더 우선 — 402 응답 본문은 Accept: image/* 요청엔 HTML 카드라 파싱되지 않는다. */
        const ra = String(r.headers.get('retry-after') || '').trim();
        if (/^\d+$/.test(ra)) retryAfterSec = Math.min(90, Math.max(5, parseInt(ra, 10)));
        try {
          const j = JSON.parse(raw);
          const msg = (j && j.error && j.error.message) || '';
          if (/FREE_LIMIT/i.test(String((j && j.error && j.error.code) || raw))) freeLimit = true;
          if (msg) lastMsg = String(msg).slice(0, 160);
          const m = /retry after\s+(\d+)\s*s/i.exec(String(msg));
          if (m) retryAfterSec = Math.min(90, Math.max(5, parseInt(m[1], 10)));
        } catch (_) {}
        if (r.status === 402 && !/FREE_LIMIT/i.test(raw) && !retryAfterSec) freeLimit = true;
        if (freeLimit || r.status === 429) {
          if (!retryAfterSec) retryAfterSec = 45;
          tries.push({ status: r.status, reason: 'free_limit', message: lastMsg });
          break;                                    // 대기 없이 정직하게 돌려준다
        }
        tries.push({ status: r.status, message: lastMsg });
        if (i === 0) await sleep(400);
        continue;
      }
      const ab = await r.arrayBuffer();
      const mime = String(r.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
      if (ab.byteLength < 1500) { lastMsg = 'image_too_small'; tries.push({ reason: lastMsg }); continue; }
      if (ab.byteLength > IDEA_IMAGE_MAX_BYTES) { lastMsg = 'image_too_large'; tries.push({ reason: lastMsg }); break; }
      got = {
        mime: /^image\/(jpeg|jpg|png|webp)$/.test(mime) ? mime : 'image/jpeg',
        buf: Buffer.from(ab),
      };
    } catch (e) {
      const aborted = e && e.name === 'AbortError';
      lastMsg = aborted ? '응답 시간 초과' : String((e && e.message) || e).slice(0, 140);
      tries.push({ reason: aborted ? 'timeout' : lastMsg });
      if (i === 0) await sleep(400);
    } finally {
      clearTimeout(timer);
    }
  }

  if (got) {
    return {
      ok: true, engine: 'pollinations', mime: got.mime, data: got.buf.toString('base64'),
      bytes: got.buf.length, width: size.width, height: size.height, seed,
      ms: Date.now() - started, tries,
    };
  }
  if (retryAfterSec) {
    return {
      ok: false, engine: 'pollinations', reason: 'free_limit', retryAfterSec,
      message: '무료 이미지 서버는 IP당 45초에 1장만 그립니다. 약 ' + retryAfterSec + '초 뒤에 자동으로 다시 시도합니다.',
      detail: lastMsg, tries,
    };
  }
  return {
    ok: false, engine: 'pollinations', reason: 'pollinations_unavailable',
    message: '무료 이미지 서버(Pollinations)가 응답하지 않았습니다. 잠시 뒤 다시 시도해 주세요.',
    detail: lastMsg, tries,
  };
}

async function handleEmoticonImage(res, body) {
  const prompt = s(body.prompt, 1600);
  if (!prompt) {
    return send(res, 400, { ok: false, action: 'emoticon_image', reason: 'empty_prompt', message: '그림 프롬프트가 비어 있습니다.' });
  }
  const mode = s(body.mode, 20) || 'sticker';
  const aspect = ['1:1', '16:9', '9:16', '4:3', '3:4'].indexOf(s(body.aspectRatio, 10)) >= 0 ? s(body.aspectRatio, 10) : '1:1';
  const src = body.reference || body.image || null;
  const reference = src && src.data
    ? { data: String(src.data).slice(0, 3.6 * 1024 * 1024), mimeType: s(src.mimeType, 40) || 'image/png' }
    : null;

  /* engine: 'auto'(기본) | 'gemini'(고정) | 'pollinations'(무료 고정)
     · 'edit'(부분 수정)은 기준 이미지 위에 다시 그리는 작업이라 Gemini 전용이다 —
       무료 엔진이 그림을 새로 그려 엉뚱한 컷으로 덮어쓰는 사고를 막는다. */
  const engineRaw = s(body.engine, 20);
  let engineReq = ['auto', 'gemini', 'pollinations'].indexOf(engineRaw) >= 0 ? engineRaw : 'auto';
  const editMode = mode === 'edit';
  if (editMode && engineReq === 'auto') engineReq = 'gemini';

  /* seed — 프론트가 캐릭터마다 같은 값을 보내면 24컷 인상이 최대한 붙는다 */
  const seedNum = Math.trunc(num(body.seed, 0));
  const seed = seedNum > 0 ? Math.max(1, Math.min(999999, seedNum)) : (4200 + (prompt.length * 37) % 5000);

  const started = Date.now();
  const DEADLINE_MS = 52000;                 // Vercel maxDuration 60s — 폴백까지 들어갈 여유
  let fallbackReason = '';
  let geminiErr = null;

  if (engineReq !== 'pollinations') {
    const out = await emoticonGeminiImage(prompt, reference, aspect, mode);
    if (out.ok) {
      return send(res, 200, {
        ok: true, action: 'emoticon_image', engine: 'gemini', usedEngine: 'gemini',
        fallbackReason: '', mode, model: out.model, mime: out.mime, aspectRatio: aspect,
        bytes: out.bytes, ms: out.ms, data: out.data,
      });
    }
    geminiErr = out;
    if (engineReq === 'gemini') {
      return send(res, 200, {
        ok: false, action: 'emoticon_image', engine: 'gemini', usedEngine: 'gemini', mode,
        reason: out.reason || 'gemini_image_failed',
        message: editMode
          ? '부분 수정은 Gemini 전용입니다. ' + (out.message || 'Gemini 이미지 생성에 실패했습니다.')
          : (out.message || 'Gemini 이미지 생성에 실패했습니다.'),
        detail: out.detail || undefined,
      });
    }
    fallbackReason = out.reason || 'gemini_image_failed';
  }

  const left = DEADLINE_MS - (Date.now() - started);
  if (left < 12000) {
    return send(res, 200, {
      ok: false, action: 'emoticon_image', engine: 'pollinations', usedEngine: null, mode,
      fallbackReason, reason: 'time_budget', retryAfterSec: 5,
      message: 'Gemini 응답이 늦어 무료 엔진으로 넘어갈 시간이 모자랐습니다. 잠시 뒤 다시 시도해 주세요.',
      detail: (geminiErr && geminiErr.detail) || undefined,
    });
  }

  const poll = await emoticonPollinationsImage(prompt, seed, aspect, left);
  if (!poll.ok) {
    return send(res, 200, {
      ok: false, action: 'emoticon_image', engine: 'pollinations', usedEngine: 'pollinations', mode,
      fallbackReason, reason: poll.reason || 'pollinations_unavailable',
      retryAfterSec: poll.retryAfterSec || undefined,
      message: poll.message || '무료 엔진 이미지 생성에 실패했습니다.',
      detail: poll.detail || (geminiErr && geminiErr.detail) || undefined,
      tries: poll.tries || undefined,
    });
  }
  return send(res, 200, {
    ok: true, action: 'emoticon_image', engine: 'pollinations', usedEngine: 'pollinations',
    fallbackReason, mode, model: 'pollinations/flux', mime: poll.mime, aspectRatio: aspect,
    width: poll.width, height: poll.height, seed, bytes: poll.bytes, ms: Date.now() - started,
    data: poll.data,
  });
}

/* ================================================================
   🎵 AURA Studio Pro (aura-studio-pro) 전용 액션 — aura_compose
   · 한글 무드 한 줄 → 제목·BPM·키·스케일·코드 보이싱·멜로디 노트·드럼 패턴 JSON.
   · 프런트(AURA)가 이 JSON 을 그대로 피아노 롤에 채운다.
   · 서버 쿼터·오류 시 프런트의 내장 작곡 엔진이 같은 무드로 대신 만든다.
   ================================================================ */

const AURA_KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const AURA_SCALES = ['major', 'minor', 'dorian'];
const AURA_KITS = ['kit-cr78', 'kit-acoustic', 'kit-kpr77', 'kit-linn', 'kit-r8', 'kit-stark'];

const SCHEMA_AURA_COMPOSE = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING', description: '한국어 곡 제목 (20자 이내)' },
    bpm: { type: 'NUMBER', description: '60~170 사이 정수' },
    key: { type: 'STRING', description: 'C, C#, D, Eb, E, F, F#, G, Ab, A, Bb, B 중 하나' },
    scaleType: { type: 'STRING', description: 'major | minor | dorian' },
    tip: { type: 'STRING', description: '어울리는 장면·편집 팁 한두 문장 (한국어)' },
    chords: {
      type: 'ARRAY',
      description: '4개 또는 8개의 코드 (4마디 단위로 반복 재생)',
      items: {
        type: 'OBJECT',
        properties: {
          degree: { type: 'NUMBER', description: '스케일 도수 0~6 (0=으뜸음)' },
          extension: { type: 'STRING', description: '5 | 7 | 9' },
          name: { type: 'STRING', description: 'Am9, Fmaj7 같은 표기' },
          midi: { type: 'ARRAY', items: { type: 'NUMBER' }, description: '실제 들리는 코드 보이싱 4~5음 (36~72)' },
        },
        required: ['degree', 'extension', 'name', 'midi'],
      },
    },
    melody: {
      type: 'ARRAY',
      description: '멜로디 노트 12~60개',
      items: {
        type: 'OBJECT',
        properties: {
          bar: { type: 'NUMBER', description: '0부터 시작하는 마디 번호' },
          step: { type: 'NUMBER', description: '16분 음표 칸 0~15' },
          midi: { type: 'NUMBER', description: '60~88' },
          dur: { type: 'NUMBER', description: '길이(16분 단위) 1~8' },
          vel: { type: 'NUMBER', description: '세기 0.3~1' },
        },
        required: ['bar', 'step', 'midi', 'dur'],
      },
    },
    drums: {
      type: 'OBJECT',
      properties: {
        kit: { type: 'STRING', description: 'kit-cr78 | kit-acoustic | kit-kpr77 | kit-linn | kit-r8 | kit-stark' },
        kick: { type: 'STRING', description: '16글자 0/1' },
        snare: { type: 'STRING', description: '16글자 0/1' },
        hat: { type: 'STRING', description: '16글자 0/1' },
        openhat: { type: 'STRING', description: '16글자 0/1' },
      },
      required: ['kick', 'snare', 'hat'],
    },
  },
  required: ['title', 'bpm', 'key', 'scaleType', 'chords', 'melody', 'drums'],
};

function auraPattern(v) {
  const raw = Array.isArray(v) ? v.map((x) => (x === 1 || x === true || x === '1' ? '1' : '0')).join('') : String(v || '').replace(/[^01]/g, '');
  const s16 = (raw + '0000000000000000').slice(0, 16);
  return s16;
}

async function handleAuraCompose(res, body, keyConfigured) {
  const mood = s(body.mood, 300);
  if (!mood) {
    return send(res, 400, {
      ok: false, action: 'aura_compose', reason: 'empty_mood',
      message: '분위기를 한 줄 적어 주세요.',
    });
  }
  if (!keyConfigured) return send(res, 503, { ...noKeyBody(), action: 'aura_compose' });

  const bars = Math.max(4, Math.min(16, Math.trunc(num(body.bars, 16)) || 16));
  const wantKey = AURA_KEYS.indexOf(s(body.key, 4)) >= 0 ? s(body.key, 4) : 'A';
  const wantScale = AURA_SCALES.indexOf(s(body.scaleType, 8)) >= 0 ? s(body.scaleType, 8) : 'minor';
  const wantBpm = Math.max(60, Math.min(170, Math.trunc(num(body.bpm, 0)) || 0));
  const genre = s(body.genre, 20);
  const energy = Math.max(0, Math.min(100, Math.trunc(num(body.energy, 70))));
  const bright = Math.max(0, Math.min(100, Math.trunc(num(body.brightness, 60))));

  const user = [
    `다음 무드의 ${bars}마디 연주곡(보컬 없음)을 작곡해 JSON 으로만 답하세요.`,
    `[무드] ${mood}`,
    wantBpm ? `[희망 템포] ${wantBpm} BPM (크게 다르지 않으면 그대로)` : '',
    `[키] ${wantKey} / [스케일] ${wantScale} (바꾸지 마세요)`,
    genre ? `[장르 힌트] ${genre}` : '',
    `[에너지] ${energy}/100 · [밝기] ${bright}/100`,
    '',
    '[규칙]',
    '1. chords 는 정확히 4개 또는 8개. 4마디마다 반복되므로 4개면 충분합니다. 실제로 들리는 보이싱(midi 4~5음, 36~72)을 쓰고 7th/9th 텐션을 넣어 풍성하게.',
    '2. degree 는 스케일 도수(0=으뜸음). 단조에서 0,2,5,6 이 자연스럽습니다.',
    '3. melody 는 12~40개 노트. bar 0~3(또는 0~7) 안에서 16분 칸(step 0~15)으로. 강박(step 0,4,8,12)은 코드음, 약박은 스케일 통과음. 도약은 7반음 이내. midi 60~84.',
    '4. 첫 두 마디에 기억에 남는 4~8음 모티프를 만들고, 뒤에서 변주하세요.',
    '5. drums 는 16글자 0/1 문자열 1마디 패턴. kick/snare/hat 필수, openhat 선택. 쇼츠 BGM 이므로 과하게 시끄럽지 않게.',
    '6. title 은 한국어 20자 이내, tip 은 어울리는 장면 1~2문장.',
    '7. 확인되지 않은 곡명·아티스트·브랜드를 쓰지 마세요. JSON 만.',
  ].filter(Boolean).join('\n');

  const deadline = Date.now() + DEADLINE_MS;
  try {
    const out = await generate({
      system:
        '당신은 쇼츠·유튜브용 BGM 을 쓰는 작곡가 겸 편곡자입니다. 반주(연주) 특화이며, ' +
        '실제로 피아노 롤에 넣을 수 있는 코드 보이싱·멜로디 노트·16스텝 드럼 패턴을 정확한 JSON 으로 냅니다.',
      user,
      schema: SCHEMA_AURA_COMPOSE,
      temperature: 0.95,
      maxTokens: 3200,
      fastFirst: true,
    }, deadline);

    let parsed = null;
    try { parsed = JSON.parse(out.text); } catch (_) { parsed = extractJson(out.text); }
    if (!parsed) {
      return send(res, 200, {
        ok: false, action: 'aura_compose', reason: 'empty_compose',
        message: '작곡 결과를 만들지 못했습니다. 한 번 더 눌러 주세요.', model: out.model,
      });
    }

    const key = AURA_KEYS.indexOf(s(parsed.key, 4)) >= 0 ? s(parsed.key, 4) : wantKey;
    const scaleType = AURA_SCALES.indexOf(s(parsed.scaleType, 8)) >= 0 ? s(parsed.scaleType, 8) : wantScale;
    const bpm = Math.max(58, Math.min(172, Math.trunc(num(parsed.bpm, wantBpm || 96)) || 96));

    const chords = [];
    arr(parsed.chords, 10).forEach((c) => {
      const midi = arr(c && c.midi, 6)
        .map((n) => Math.round(num(n, 0)))
        .filter((n) => n >= 30 && n <= 88);
      if (midi.length < 3) return;
      chords.push({
        degree: Math.max(0, Math.min(6, Math.trunc(num(c && c.degree, 0)) || 0)),
        extension: ['5', '7', '9'].indexOf(s(c && c.extension, 4)) >= 0 ? s(c && c.extension, 4) : '7',
        name: s(c && c.name, 20) || '',
        midi: midi.sort((a, b) => a - b).slice(0, 6),
      });
    });
    if (chords.length < 2) {
      return send(res, 200, {
        ok: false, action: 'aura_compose', reason: 'bad_chords',
        message: '코드 진행이 비어 있습니다. 다시 시도해 주세요.', model: out.model,
      });
    }

    const melody = [];
    arr(parsed.melody, 80).forEach((n) => {
      const midi = Math.round(num(n && n.midi, 0));
      if (midi < 36 || midi > 96) return;
      melody.push({
        bar: Math.max(0, Math.min(bars - 1, Math.trunc(num(n && n.bar, 0)) || 0)),
        step: Math.max(0, Math.min(15, Math.trunc(num(n && n.step, 0)) || 0)),
        midi,
        dur: Math.max(1, Math.min(16, Math.trunc(num(n && n.dur, 2)) || 2)),
        vel: Math.max(0.25, Math.min(1, Number(num(n && n.vel, 0.78)) || 0.78)),
      });
    });

    const d = parsed.drums || {};
    const drums = {
      kit: AURA_KITS.indexOf(s(d.kit, 20)) >= 0 ? s(d.kit, 20) : 'kit-cr78',
      kick: auraPattern(d.kick),
      snare: auraPattern(d.snare),
      hat: auraPattern(d.hat),
      openhat: auraPattern(d.openhat || d.ohat),
    };
    if (drums.kick === '0000000000000000' && drums.snare === '0000000000000000') {
      drums.kick = '1000000010000000';
      drums.snare = '0000100000001000';
      drums.hat = '1010101010101010';
    }

    return send(res, 200, {
      ok: true, action: 'aura_compose', model: out.model, fellBack: !!out.fellBack,
      data: {
        title: s(parsed.title, 40) || 'AURA 편곡',
        tip: s(parsed.tip, 300),
        bpm, key, scaleType,
        chords,
        melody,
        drums,
      },
    });
  } catch (err) {
    const code = (err && err.code) || 'gemini_unavailable';
    return send(res, code === 'quota_exceeded' ? 429 : 503, {
      ok: false, action: 'aura_compose', reason: code,
      message: code === 'quota_exceeded'
        ? 'Gemini 무료 하루 한도를 다 썼습니다. 잠시 뒤 다시 시도해 주세요.'
        : 'Gemini가 응답하지 않았습니다. 잠시 후 다시 시도해 주세요.',
      tries: (err && err.tries) || [],
    });
  }
}

async function handleIdeaImage(res, body) {
  const prompt = s(body.prompt, 1200);
  if (!prompt) return send(res, 400, { ok: false, action: 'idea_image', reason: 'empty_prompt', message: '그림 프롬프트가 비어 있습니다.' });
  const engine = s(body.engine, 20) || 'pollinations';
  const width = Math.max(360, Math.min(1080, Math.trunc(num(body.width, 540))));
  const height = Math.max(640, Math.min(1920, Math.trunc(num(body.height, 960))));
  const seed = Math.max(1, Math.min(999999, Math.trunc(num(body.seed, 4200))));

  if (engine === 'gemini') {
    const ref = body.reference && body.reference.data
      ? { data: String(body.reference.data).slice(0, 3 * 1024 * 1024), mimeType: s(body.reference.mimeType, 40) }
      : null;
    const out = await ideaGeminiImage(prompt, ref);
    if (!out.ok) {
      return send(res, 200, {
        ok: false, action: 'idea_image', engine: 'gemini',
        reason: out.reason || 'gemini_image_failed',
        message: out.message || 'Gemini 이미지 생성에 실패했습니다.',
      });
    }
    return send(res, 200, {
      ok: true, action: 'idea_image', engine: 'gemini', model: out.model,
      mime: out.mime, width, height, data: out.buf.toString('base64'),
    });
  }

  /* Pollinations — 서버에서 받아 base64 로 내려 캔버스 오염(CORS taint)을 원천 차단한다. */
  const started = Date.now();
  const style = s(body.stylePrompt, 400);
  const fullPrompt = style ? prompt + ', ' + style : prompt;
  const build = (sd) =>
    'https://image.pollinations.ai/prompt/' + encodeURIComponent(fullPrompt) +
    '?width=' + width + '&height=' + height + '&seed=' + sd + '&nologo=true&enhance=false';
  const tries = [];
  let got = null;
  let retryAfterSec = 0;
  for (let i = 0; i < 2 && !got; i++) {
    const left = IDEA_IMAGE_TIMEOUT_MS - (Date.now() - started);
    if (left < 6000) break;
    try {
      got = await ideaFetchImage(build(seed + i * 17), Math.min(left, 26000));
    } catch (e) {
      tries.push((e && e.message ? e.message : String(e)).slice(0, 120));
      if (e && e.code === 'free_limit') { retryAfterSec = e.retryAfterSec || 45; break; }
      if (i === 0) await sleep(400);
    }
  }
  if (!got && retryAfterSec) {
    return send(res, 200, {
      ok: false, action: 'idea_image', engine: 'pollinations', reason: 'free_limit',
      retryAfterSec,
      message: '무료 이미지 서버는 IP당 45초에 1장만 그립니다. 약 ' + retryAfterSec + '초 뒤에 다시 시도해 주세요.',
      tries,
    });
  }
  if (!got) {
    return send(res, 200, {
      ok: false, action: 'idea_image', engine: 'pollinations', reason: 'pollinations_unavailable',
      message: '무료 이미지 서버(Pollinations)가 응답하지 않았습니다. 내장 모션 그래픽으로 대체합니다.',
      tries,
    });
  }
  return send(res, 200, {
    ok: true, action: 'idea_image', engine: 'pollinations',
    mime: got.mime, width, height, seed, bytes: got.buf.length,
    data: got.buf.toString('base64'),
  });
}

async function handleIdeaUrlExtract(res, body) {
  const raw = s(body.url || body.link || body.q, 600);
  if (!raw) {
    return send(res, 400, {
      ok: false, action: 'idea_url_extract', reason: 'missing_url',
      message: '뉴스·블로그·유튜브 링크를 넣어 주세요.',
    });
  }
  const ytId = ytVideoId(raw);
  if (ytId) {
    try {
      const out = await ytTranscript(ytId);
      if (out && out.ok && out.text) {
        return send(res, 200, {
          ok: true, action: 'idea_url_extract', source: 'youtube', videoId: ytId,
          title: out.title || '', author: out.author || '',
          text: String(out.text).slice(0, IDEA_TEXT_MAX),
          chars: out.chars || String(out.text).length,
          notes: out.notes || [],
        });
      }
      return send(res, 200, {
        ok: false, action: 'idea_url_extract', source: 'youtube', videoId: ytId,
        reason: (out && out.reason) || 'no_captions',
        message: (out && out.message) || '이 영상의 자막을 읽지 못했습니다. 제목·설명을 직접 붙여넣어 주세요.',
        title: (out && out.title) || '',
      });
    } catch (e) {
      return send(res, 200, {
        ok: false, action: 'idea_url_extract', source: 'youtube',
        reason: 'extract_failed',
        message: '유튜브 자막을 읽는 중 오류가 났습니다: ' + String((e && e.message) || e).slice(0, 140),
      });
    }
  }
  try {
    const src = await readBloggerSource(raw);
    return send(res, 200, {
      ok: true, action: 'idea_url_extract', source: 'web',
      title: src.title || '', author: src.author || '',
      finalUrl: src.finalUrl || raw,
      text: s(src.text, IDEA_TEXT_MAX),
      chars: src.chars || 0,
    });
  } catch (e) {
    return send(res, 200, {
      ok: false, action: 'idea_url_extract', source: 'web',
      reason: (e && e.code) || 'extract_failed',
      message: String((e && e.message) || e).slice(0, 200) || '이 페이지의 본문을 읽지 못했습니다.',
    });
  }
}


const SCHEMA_IDEA_PROMPT = {
  type: 'OBJECT',
  properties: {
    prompt: { type: 'STRING', description: '다시 쓴 영어 그림 프롬프트 (9:16, no text 유지)' },
  },
  required: ['prompt'],
};

/* 🎨 한 컷만 다시 그릴 때 — 한글 수정 요청을 영어 그림 프롬프트로 옮긴다. */
async function handleIdeaPromptEdit(res, body, keyConfigured) {
  if (!keyConfigured) return send(res, 503, noKeyBody());
  const prompt = s(body.prompt, 1200);
  const request = s(body.request, 300);
  if (!prompt && !request) {
    return send(res, 400, {
      ok: false, action: 'idea_prompt_edit', reason: 'missing_input',
      message: '고칠 그림 프롬프트나 수정 요청이 필요합니다.',
    });
  }
  const user = [
    '아래 영어 그림 프롬프트를, 사용자의 한글 수정 요청을 반영해 다시 써 주세요.',
    '',
    '[기존 프롬프트] ' + (prompt || '(없음 — 장면 설명을 새로 쓰세요)'),
    '[수정 요청] ' + (request || '(없음 — 같은 장면을 조금 다르게)'),
    '',
    '[규칙]',
    '1. 결과는 영어 한 문단(500자 이내).',
    '2. 세로 9:16 구도와 "no text"(그림 안 글자 금지)를 반드시 유지하세요.',
    '3. 인물의 외형(나이·머리·옷)과 화풍은 바꾸지 말고, 요청한 부분만 바꾸세요.',
    '4. JSON 만 돌려주세요.',
  ].join('\n');

  const deadline = Date.now() + DEADLINE_MS;
  try {
    const out = await generate({
      system: '당신은 이미지 생성 프롬프트 편집자입니다. 짧고 구체적인 영어 프롬프트 한 문단만 씁니다.',
      user,
      schema: SCHEMA_IDEA_PROMPT,
      temperature: 0.4,
      maxTokens: 500,
      fastFirst: true,
    }, deadline);
    let parsed = null;
    try { parsed = JSON.parse(out.text); } catch (_) { parsed = extractJson(out.text); }
    const outPrompt = s(parsed && parsed.prompt, 900);
    if (!outPrompt) {
      return send(res, 200, {
        ok: false, action: 'idea_prompt_edit', reason: 'empty_prompt',
        message: '프롬프트를 고치지 못했습니다. 그대로 다시 그립니다.', model: out.model,
      });
    }
    return send(res, 200, { ok: true, action: 'idea_prompt_edit', model: out.model, prompt: outPrompt });
  } catch (err) {
    const code = (err && err.code) || 'gemini_unavailable';
    return send(res, code === 'quota_exceeded' ? 429 : 503, {
      ok: false, action: 'idea_prompt_edit', reason: code,
      message: code === 'quota_exceeded'
        ? 'Gemini 무료 하루 한도를 다 썼습니다.'
        : 'Gemini가 응답하지 않았습니다.',
    });
  }
}

/* 📊 바이럴 점수 진단 — 3초 후킹·전개 리듬·CTA·사운드를 점수와 수정 카드로 */
const SCHEMA_IDEA_VIRAL = {
  type: 'OBJECT',
  properties: {
    score: { type: 'INTEGER', description: '0~100 정수 (종합 점수)' },
    grade: { type: 'STRING', description: 'A+ / A / B / C / D 중 하나' },
    summary: { type: 'STRING', description: '한 줄 총평 (40자 이내)' },
    metrics: {
      type: 'ARRAY',
      description: '3~4개 항목 점수',
      items: {
        type: 'OBJECT',
        properties: {
          label: { type: 'STRING', description: '3초 후킹 / 전개 리듬 / CTA / 사운드 중' },
          score: { type: 'INTEGER', description: '0~100' },
          note: { type: 'STRING', description: '20자 이내 근거' },
        },
        required: ['label', 'score'],
      },
    },
    fixes: {
      type: 'ARRAY',
      description: '개선 포인트 2~3개 (바로 실행할 수정)',
      items: {
        type: 'OBJECT',
        properties: {
          area: { type: 'STRING', description: '3초 후킹 / 전개 리듬 / CTA / 사운드' },
          target: { type: 'STRING', description: '수정할 컷 번호나 요소 (예: 1번 컷)' },
          action: { type: 'STRING', description: '구체적인 수정 한 줄 (40자 이내)' },
        },
        required: ['area', 'action'],
      },
    },
    strengths: { type: 'ARRAY', description: '잘된 점 1~2개 (20자 이내)', items: { type: 'STRING' } },
  },
  required: ['score', 'summary', 'fixes'],
};

async function handleIdeaViralScore(res, body, keyConfigured) {
  if (!keyConfigured) return send(res, 503, noKeyBody());
  const scenes = arr(body.scenes, 8)
    .map((sc, i) => ({
      n: i + 1,
      subtitle: s(sc && sc.subtitle, 60),
      narration: s(sc && sc.narration, 160),
      duration: Number(sc && sc.duration) || 0,
      speaker: String((sc && sc.speaker) || 'A').toUpperCase() === 'B' ? 'B' : 'A',
      card: String((sc && sc.card) || '') === 'card' ? 'card' : 'image',
    }))
    .filter((sc) => sc.subtitle || sc.narration);
  if (!scenes.length) {
    return send(res, 400, {
      ok: false, action: 'idea_viral_score', reason: 'missing_scenes',
      message: '진단할 컷 대본이 없습니다. 먼저 스토리보드를 만들어 주세요.',
    });
  }

  const idea = s(body.idea, 300);
  const title = s(body.title, 120);
  const hook = s(body.hook, 80);
  const genre = s(body.genre, 30);
  const bgm = s(body.bgm, 20);
  const ambience = s(body.ambience, 20);
  const dialogue = body.dialogue === true || body.dialogue === 'true';
  const totalSec = Number(body.totalSec) || scenes.reduce((a, sc) => a + sc.duration, 0);
  const lines = scenes.map((sc) =>
    '#' + sc.n + ' [' + sc.duration.toFixed(1) + 's' + (sc.card === 'card' ? ' · 카드컷' : '') + '] 자막: "' +
    (sc.subtitle || '(없음)') + '" / 대사: ' + (sc.narration || '(없음)'));

  const user = [
    '아래 유튜브 쇼츠 대본을 "첫 3초 이탈" 관점에서 진단해 주세요.',
    '',
    '[아이디어] ' + (idea || '(없음)'),
    title ? '[제목] ' + title : '',
    hook ? '[상단 후킹 문구] ' + hook : '',
    '[형식] ' + (dialogue ? '2인 대화' : '1인 내레이션') + ' · 총 ' + Number(totalSec).toFixed(1) + '초 · ' + scenes.length + '컷',
    '[사운드] BGM ' + (bgm || '없음') + ' · 환경음 ' + (ambience || '없음'),
    genre ? '[장르] ' + genre : '',
    '',
    '[대본]',
    lines.join('\n'),
    '',
    '[평가 기준]',
    '1. 3초 후킹: 1번 컷 자막 길이(짧을수록 유리)·의문/숫자 여부·첫 대사가 손가락을 멈추게 하는가.',
    '2. 전개 리듬: 컷 길이(4~5초 초과는 이탈 위험)·컷 수·대사 길이·정보 밀도.',
    '3. CTA: 마지막 컷이 저장·구독·댓글 같은 다음 행동을 부르는가.',
    '4. 사운드: 강조 단어·효과음·환경음 등 청각 장치가 있는가.',
    '',
    '[출력 규칙]',
    '1. score 는 위 4개를 종합한 0~100 정수. 근거 없는 후한 점수 금지.',
    '2. fixes 의 action 은 실제 대본을 인용해 "무엇을 어떻게 바꿀지" 한 줄로. target 에 컷 번호를 붙이세요.',
    '3. 대본에 없는 수치·고유명사·연구 결과를 만들지 마세요.',
    '4. 짧은 한국어 존댓말. JSON 만 돌려주세요.',
  ].filter(Boolean).join('\n');

  const deadline = Date.now() + DEADLINE_MS;
  try {
    const out = await generate({
      system:
        '당신은 유튜브 쇼츠 유지율(리텐션) 코치입니다. 대본에 있는 것만 근거로 냉정하게 채점하고, ' +
        '바로 실행할 수 있는 수정 한 줄을 줍니다. 확인되지 않은 사실은 만들지 않습니다.',
      user,
      schema: SCHEMA_IDEA_VIRAL,
      temperature: 0.35,
      maxTokens: 1000,
      fastFirst: true,
    }, deadline);
    let parsed = null;
    try { parsed = JSON.parse(out.text); } catch (_) { parsed = extractJson(out.text); }
    if (!parsed || parsed.score == null) {
      return send(res, 200, {
        ok: false, action: 'idea_viral_score', reason: 'empty_result',
        message: '점수를 만들지 못했습니다. 한 번 더 눌러 주세요.', model: out.model,
      });
    }
    const clamp = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
    const score = clamp(parsed.score);
    const metrics = arr(parsed.metrics, 4)
      .map((m) => ({ label: s(m && m.label, 10), score: clamp(m && m.score), note: s(m && m.note, 24) }))
      .filter((m) => m.label);
    const fixes = arr(parsed.fixes, 3)
      .map((f) => ({ area: s(f && f.area, 12), target: s(f && f.target, 18), action: s(f && (f.action || f.fix), 90) }))
      .filter((f) => f.action);
    const strengths = arr(parsed.strengths, 2).map((v) => s(v, 30)).filter(Boolean);
    return send(res, 200, {
      ok: true,
      action: 'idea_viral_score',
      model: out.model,
      score,
      grade: s(parsed.grade, 2) || (score >= 90 ? 'A+' : score >= 82 ? 'A' : score >= 72 ? 'B' : score >= 62 ? 'C' : 'D'),
      summary: s(parsed.summary, 90) || '진단을 마쳤습니다.',
      metrics,
      fixes,
      strengths,
    });
  } catch (err) {
    const code = (err && err.code) || 'gemini_unavailable';
    return send(res, code === 'quota_exceeded' ? 429 : 503, {
      ok: false, action: 'idea_viral_score', reason: code,
      message: code === 'quota_exceeded'
        ? 'Gemini 무료 하루 한도를 다 썼습니다. 기기 안 규칙 점수로 보여 드립니다.'
        : 'Gemini가 응답하지 않았습니다. 기기 안 규칙 점수로 보여 드립니다.',
    });
  }
}

/* 🎯 A/B 오프닝 후킹 3안 — 서로 다른 톤으로 1번 컷을 갈아 끼울 수 있게 */
const SCHEMA_IDEA_HOOKS = {
  type: 'OBJECT',
  properties: {
    hooks: {
      type: 'ARRAY',
      description: '서로 다른 톤의 오프닝 3안',
      items: {
        type: 'OBJECT',
        properties: {
          tone: { type: 'STRING', description: 'curiosity / number / twist / question / shock 중' },
          tag: { type: 'STRING', description: '한국어 톤 이름 (5자 이내, 예: 궁금증)' },
          subtitle: { type: 'STRING', description: '1번 컷 자막 — 14자 이내' },
          narration: { type: 'STRING', description: '1번 컷 성우 대사 — 3초에 읽히는 구어체, 55자 이내' },
          why: { type: 'STRING', description: '왜 3초를 붙잡는지 20자 이내' },
        },
        required: ['tone', 'tag', 'subtitle', 'narration'],
      },
    },
  },
  required: ['hooks'],
};

async function handleIdeaHooks(res, body, keyConfigured) {
  if (!keyConfigured) return send(res, 503, noKeyBody());
  const idea = s(body.idea, 300);
  const title = s(body.title, 120);
  const genre = s(body.genre, 30);
  const hook = s(body.hook, 80);
  const dialogue = body.dialogue === true || body.dialogue === 'true';
  const scenes = arr(body.scenes, 3)
    .map((sc) => ({ subtitle: s(sc && sc.subtitle, 60), narration: s(sc && sc.narration, 160) }))
    .filter((sc) => sc.subtitle || sc.narration);
  if (!idea && !scenes.length) {
    return send(res, 400, {
      ok: false, action: 'idea_hooks', reason: 'missing_input',
      message: '아이디어나 1번 컷 대본이 있어야 후킹을 뽑을 수 있습니다.',
    });
  }

  const user = [
    '아래 쇼츠의 첫 3초를 붙잡는 오프닝 3안을 서로 다른 톤으로 써 주세요.',
    '',
    '[아이디어] ' + (idea || '(제목 참조)'),
    title ? '[제목] ' + title : '',
    hook ? '[지금 상단 후킹] ' + hook : '',
    genre ? '[장르] ' + genre : '',
    '[형식] ' + (dialogue ? '2인 대화(A 질문 · B 전문가)' : '1인 내레이션'),
    '',
    '[지금 1번 컷]',
    scenes.length ? scenes.map((sc, i) => '#' + (i + 1) + ' 자막: "' + sc.subtitle + '" / 대사: ' + sc.narration).join('\n') : '(아직 없음)',
    '',
    '[규칙]',
    '1. 3안은 톤이 확실히 달라야 합니다(예: 궁금증 · 숫자/사실 · 반전 경고).',
    '2. subtitle 은 1번 컷 자막을 그대로 갈아 끼울 수 있는 14자 이내 한 줄.',
    '3. narration 은 성우가 3초에 읽는 구어체 한 문장(55자 이내). 대본에 없는 수치·고유명사 금지.',
    '4. 낚시성 거짓말 금지 — 대본 내용으로 실제 설명할 수 있는 약속만.',
    '5. JSON 만 돌려주세요.',
  ].filter(Boolean).join('\n');

  const deadline = Date.now() + DEADLINE_MS;
  try {
    const out = await generate({
      system: '당신은 쇼츠 오프닝 카피라이터입니다. 같은 내용을 서로 다른 톤 3가지로 짧게 씁니다. 사실을 꾸며내지 않습니다.',
      user,
      schema: SCHEMA_IDEA_HOOKS,
      temperature: 0.9,
      maxTokens: 900,
      fastFirst: true,
    }, deadline);
    let parsed = null;
    try { parsed = JSON.parse(out.text); } catch (_) { parsed = extractJson(out.text); }
    const hooks = arr(parsed && parsed.hooks, 3)
      .map((h) => ({
        tone: s(h && h.tone, 20),
        tag: s(h && h.tag, 6),
        subtitle: s(h && h.subtitle, 20),
        narration: s(h && h.narration, 90),
        why: s(h && h.why, 30),
      }))
      .filter((h) => h.subtitle);
    if (!hooks.length) {
      return send(res, 200, {
        ok: false, action: 'idea_hooks', reason: 'empty_hooks',
        message: '후킹 문구를 만들지 못했습니다. 한 번 더 눌러 주세요.', model: out.model,
      });
    }
    return send(res, 200, { ok: true, action: 'idea_hooks', model: out.model, hooks });
  } catch (err) {
    const code = (err && err.code) || 'gemini_unavailable';
    return send(res, code === 'quota_exceeded' ? 429 : 503, {
      ok: false, action: 'idea_hooks', reason: code,
      message: code === 'quota_exceeded'
        ? 'Gemini 무료 하루 한도를 다 썼습니다. 기본 3안으로 보여 드립니다.'
        : 'Gemini가 응답하지 않았습니다. 기본 3안으로 보여 드립니다.',
    });
  }
}

/* 🌐 1클릭 다국어 복제 — 같은 쇼츠를 다른 언어 대본으로 갈아 끼운다 */
const SCHEMA_IDEA_TRANSLATE = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING', description: '번역한 쇼츠 제목 (60자 이내)' },
    scenes: {
      type: 'ARRAY',
      description: '컷 순서 그대로 (입력 컷 수와 동일)',
      items: {
        type: 'OBJECT',
        properties: {
          subtitle: { type: 'STRING', description: '화면 자막 — 원문처럼 짧고 강하게' },
          narration: { type: 'STRING', description: '성우 대사 — 자연스러운 구어체 한 문장' },
        },
        required: ['subtitle', 'narration'],
      },
    },
  },
  required: ['scenes'],
};

const IDEA_LANG_LABEL = { en: 'English (US)', ja: '日本語', es: 'Español', zh: '中文(简体)', ko: '한국어' };
const IDEA_LANG_RULE = {
  en: '영어 자막은 38자(공백 포함) 이내, 대사는 130자 이내. 짧은 구어체.',
  ja: '일본어 자막은 18자 이내, 대사는 60자 이내. 자연스러운 구어체(です・ます 조정 가능).',
  es: '스페인어 자막은 40자 이내, 대사는 130자 이내. 자연스러운 구어체.',
  zh: '중국어(간체) 자막은 16자 이내, 대사는 60자 이내. 자연스러운 구어체.',
  ko: '한국어 자막은 14자 이내, 대사는 55자 이내. 자연스러운 구어체.',
};

async function handleIdeaTranslate(res, body, keyConfigured) {
  if (!keyConfigured) return send(res, 503, noKeyBody());
  const lang = s(body.lang, 5) || 'en';
  if (!IDEA_LANG_LABEL[lang]) {
    return send(res, 400, {
      ok: false, action: 'idea_translate', reason: 'bad_lang',
      message: '지원하지 않는 언어입니다. (en · ja · es · zh · ko)',
    });
  }
  const scenes = arr(body.scenes, 8)
    .map((sc) => ({ subtitle: s(sc && sc.subtitle, 80), narration: s(sc && sc.narration, 200) }))
    .filter((sc) => sc.subtitle || sc.narration);
  if (!scenes.length) {
    return send(res, 400, {
      ok: false, action: 'idea_translate', reason: 'missing_scenes',
      message: '번역할 대본이 없습니다. 먼저 스토리보드를 만들어 주세요.',
    });
  }
  const title = s(body.title, 120);
  const idea = s(body.idea, 200);

  const user = [
    '아래 유튜브 쇼츠 대본을 ' + IDEA_LANG_LABEL[lang] + '로 번역해 주세요. 글로벌 쇼츠로 바로 올릴 수 있게 자연스럽게.',
    '',
    title ? '[제목] ' + title : '',
    idea ? '[주제] ' + idea : '',
    '',
    '[컷]',
    scenes.map((sc, i) => '#' + (i + 1) + ' 자막: "' + sc.subtitle + '" / 대사: ' + sc.narration).join('\n'),
    '',
    '[규칙]',
    '1. ' + (IDEA_LANG_RULE[lang] || IDEA_LANG_RULE.en),
    '2. 컷 수와 순서를 그대로 유지하고, 자막과 대사는 서로 다른 문장으로(자막은 요약・임팩트).',
    '3. 원문에 없는 수치·고유명사·약속을 추가하지 마세요.',
    '4. 첫 컷은 3초 후킹이 유지되게, 마지막 컷은 저장·구독 유도가 남게.',
    '5. JSON 만 돌려주세요.',
  ].filter(Boolean).join('\n');

  const deadline = Date.now() + DEADLINE_MS;
  try {
    const out = await generate({
      system: '당신은 유튜브 쇼츠 전문 번역가입니다. 짧은 자막 리듬과 구어체를 살려 번역하고, 원문에 없는 정보를 만들지 않습니다.',
      user,
      schema: SCHEMA_IDEA_TRANSLATE,
      temperature: 0.5,
      maxTokens: 1800,
      fastFirst: true,
    }, deadline);
    let parsed = null;
    try { parsed = JSON.parse(out.text); } catch (_) { parsed = extractJson(out.text); }
    const outScenes = arr(parsed && parsed.scenes, 8)
      .map((sc) => ({ subtitle: s(sc && sc.subtitle, 80), narration: s(sc && sc.narration, 200) }))
      .filter((sc) => sc.subtitle || sc.narration);
    if (outScenes.length < scenes.length) {
      return send(res, 200, {
        ok: false, action: 'idea_translate', reason: 'short_result',
        message: '번역 컷 수가 모자랍니다(' + outScenes.length + '/' + scenes.length + '). 한 번 더 눌러 주세요.',
        model: out.model,
      });
    }
    return send(res, 200, {
      ok: true, action: 'idea_translate', model: out.model, lang,
      title: s(parsed && parsed.title, 120) || title,
      scenes: outScenes.slice(0, scenes.length),
    });
  } catch (err) {
    const code = (err && err.code) || 'gemini_unavailable';
    return send(res, code === 'quota_exceeded' ? 429 : 503, {
      ok: false, action: 'idea_translate', reason: code,
      message: code === 'quota_exceeded'
        ? 'Gemini 무료 하루 한도를 다 썼습니다. 잠시 뒤 다시 시도해 주세요.'
        : 'Gemini가 응답하지 않았습니다. 잠시 후 다시 시도해 주세요.',
    });
  }
}

/* 🧭 BRIEF 리포트 · 이어서 묻기 — 멀티 소스 종합 보고서 전용 핸들러 */
function sendBriefGeminiError(res, err, action) {
  const status = err && err.status === 400 ? 400 : 200;
  const hours = err && err.retryDelaySec ? Math.round(err.retryDelaySec / 360) / 10 : null;
  const message =
    err && err.code === 'quota_exceeded'
      ? 'Gemini 무료 티어의 모델별 하루 요청 한도를 다 썼습니다(3.8 Flash 기준 20회/일). ' +
        (hours ? `약 ${hours}시간 뒤에 자동으로 풀립니다. ` : '') +
        '급하면 Google AI Studio(aistudio.google.com)에서 결제(종량제)를 켜면 바로 늘어납니다.'
      : err && err.status === 504
        ? 'Gemini 응답이 시간 안에 오지 않았습니다. 자료 수를 줄이거나 잠시 뒤 다시 눌러 주세요(긴 자료는 한 번 더 걸릴 수 있습니다).'
        : err && err.code === 'all_models_busy'
          ? 'Gemini 모델이 지금 몰려서 응답하지 않았습니다(3.8 Flash → Flash Lite Latest → 3 Flash 순으로 시도). 1~2분 뒤 다시 눌러 주세요.'
          : `Gemini 호출 실패: ${String((err && err.message) || '').slice(0, 200)}`;
  return send(res, status, {
    ok: false,
    action,
    reason: (err && err.code) || (err && err.status === 504 ? 'timeout' : 'gemini_unavailable'),
    message,
    keyConfigured: true,
    model: PRIMARY_MODEL,
    quota: err && err.code === 'quota_exceeded' ? { quotaId: err.quotaId, retryDelaySec: err.retryDelaySec } : undefined,
    tries: (err && err.tries) || [],
  });
}

async function handleBrief(res, body, keyConfigured) {
  const action = s(body.action, 20);
  if (!keyConfigured) return send(res, 503, noKeyBody());
  if (process.env.DISABLE_GEMINI === '1') {
    return send(res, 503, {
      ok: false,
      action,
      reason: 'disabled',
      message: '이 환경에서는 Gemini 호출이 꺼져 있습니다(DISABLE_GEMINI=1).',
      keyConfigured: true,
      model: PRIMARY_MODEL,
    });
  }
  const started = Date.now();
  /* 📏 장문(4,500자+) 글도 워커 30초 벽 안에서 끝낸다 — 예산은 DEADLINE_MS 하나(2026-12-07).
     장문 예전 55.5초는 워커에서 중간에 끊겼고, 보강 패스는 남은 시간이 있을 때만 돌아간다. */
  const deadline = started + DEADLINE_MS;
  const banPhrases = arr(body.banPhrases, 30).map((x) => s(x, 30)).filter(Boolean);

  /* ---------- 이어서 묻기 ---------- */
  if (action === 'brief_chat') {
    const question = s(body.question, 600);
    if (question.length < 2) {
      return send(res, 400, { ok: false, action, reason: 'missing_question', message: '이어서 물을 질문을 넣어 주세요.' });
    }
    const sources = arr(body.sources, BRIEF_SRC_MAX)
      .map((x, i) => ({ type: s(x && x.type, 12) || 'text', title: s(x && x.title, 80) || '소스 ' + (i + 1), content: s(x && x.content, 9000) }))
      .filter((x) => x.content);
    const prompt = promptBriefChat({ question, report: body.report || {}, sources, banPhrases });
    let out;
    try {
      out = await generate(prompt, deadline);
    } catch (err) {
      return sendBriefGeminiError(res, err, action);
    }
    const parsed = extractJson(out.text) || {};
    const data = normBriefChat(parsed);
    if (!data.answer) {
      return send(res, 200, {
        ok: false,
        action,
        reason: 'empty_result',
        message: '답이 비어 왔습니다. 한 번 더 눌러 주세요.',
        model: out.model,
        tries: out.tries,
      });
    }
    return send(res, 200, { ok: true, action, model: out.model, fellBack: !!out.fellBack, elapsedMs: Date.now() - started, answer: data.answer, followups: data.followups, tries: out.tries });
  }

  /* ---------- 멀티 소스 종합 보고서 ---------- */
  const raw = arr(body.sources, BRIEF_SRC_MAX + 4);
  const sources = [];
  const images = [];
  const media = [];
  let chars = 0;
  let truncated = false;
  raw.forEach((x, i) => {
    if (!x) return;
    const type = ['youtube', 'url', 'pdf', 'image', 'text', 'media', 'doc'].indexOf(s(x.type, 12)) >= 0 ? s(x.type, 12) : 'text';
    const title = s(x.title, 160) || '소스 ' + (i + 1);
    let content = s(x.content, BRIEF_ITEM_CHARS);
    const img = x.image && x.image.data && /^image\/(jpeg|png|webp)$/.test(s(x.image.mimeType, 40))
      ? { mimeType: s(x.image.mimeType, 40), data: String(x.image.data).replace(/^data:[^,]*,/, '') }
      : null;
    const md = x.media && x.media.data && SUMMARY_MEDIA_MIMES.indexOf(s(x.media.mimeType, 40).toLowerCase()) >= 0
      ? { mimeType: s(x.media.mimeType, 40).toLowerCase(), data: String(x.media.data).replace(/^data:[^,]*,/, '') }
      : null;
    if (!content.trim() && !img && !md) return;
    if (chars + content.length > BRIEF_TOTAL_CHARS) {
      content = content.slice(0, Math.max(0, BRIEF_TOTAL_CHARS - chars));
      truncated = true;
    }
    chars += content.length;
    sources.push({ type, title, content, image: img, media: md });
    if (img && images.length < 4) images.push(img);
    if (md && media.length < 1) media.push(md);
  });

  if (!sources.length) {
    return send(res, 400, {
      ok: false,
      action,
      reason: 'missing_sources',
      message: '종합할 자료가 없습니다. 소스 큐에 유튜브·웹·PDF·이미지·텍스트 중 하나 이상을 담아 주세요.',
    });
  }

  const compare = body.compare === true && sources.length >= 2;
  const meta = {
    count: sources.length,
    chars,
    truncated,
    compare,
    sources: sources.map(({ type, title, content }) => ({ type, title, content })),
  };

  const prompt = promptBrief({
    sources,
    images,
    media,
    compare,
    focus: body.focus,
    banPhrases,
  });

  let out;
  try {
    out = await generate(prompt, deadline);
  } catch (err) {
    return sendBriefGeminiError(res, err, action);
  }

  const parsed = extractJson(out.text);
  const notes = [];
  if (!parsed) notes.push('모델이 JSON 형식을 어겼습니다. 원문(__raw)을 그대로 돌려줍니다.');
  if (out.finish === 'MAX_TOKENS') notes.push('출력이 토큰 한도에 걸려 잘렸습니다. 다시 생성하면 조금 더 짧게 나옵니다.');
  if (out.fellBack) notes.push(`${PRIMARY_MODEL} 이 응답하지 않아 ${out.model} 이 대신 작성했습니다.`);

  const data = normBrief(parsed || {}, meta);
  if (!data.sections.length && !data.title) {
    return send(res, 200, {
      ok: false,
      action,
      reason: out.finish === 'MAX_TOKENS' ? 'truncated' : 'empty_result',
      message: '보고서가 비어 왔습니다. 한 번 더 눌러 주세요(자료가 많으면 조금 줄여 보세요).',
      keyConfigured: true,
      model: out.model,
      finishReason: out.finish,
      notes,
      tries: out.tries,
      __raw: parsed ? undefined : out.text.slice(0, 8000),
    });
  }

  return send(res, 200, {
    ok: true,
    action: 'brief_report',
    parsed: !!parsed,
    model: out.model,
    primaryModel: PRIMARY_MODEL,
    fellBack: !!out.fellBack,
    elapsedMs: Date.now() - started,
    usage: out.usage,
    finishReason: out.finish,
    notes,
    tries: out.tries,
    data,
    source: meta,
    __raw: parsed ? undefined : out.text.slice(0, 20000),
  });
}

/* ---------------------------------------------------------------- 🦊 FOX COMPANY — 24시간 AI 오피스
 *
 *  POST /api/company-task          (vercel.json rewrite → /api/content-ai?mode=company-task)
 *    { action:'office' }                    → 5개 부서 '오늘의 자동 보고서' (실측 자동화 JSON 5종)
 *    { action:'facts', dept }               → 부서 1곳의 실측 자료 묶음(+ 책상 카드)
 *    { action:'write', dept, task }         → 실측 자료만 근거로 Gemini 가 결과물 작성
 *    { action:'health' }
 *  GET  /api/company-task?action=health|office
 *
 *  원칙
 *   · 자료는 이 앱이 이미 돌리고 있는 자동화(latest-briefing·signal_scorecard·last-dynamic-themes·
 *     latest-deals·revu-campaigns·content_auto_latest·dart-live·stock-live news)에서만 읽는다.
 *   · Gemini 에는 그 JSON 만 주고, 자료에 없는 수치·종목·가격·논문·링크를 만들지 못하게 막는다.
 *   · 응답의 audit 이 '보고서에 나온 수치가 실측 자료에 있는지'를 대조해 숨기지 않고 알린다.
 *   · 서버리스 함수 12개 한도 때문에 새 api 파일을 만들지 않고 여기(action)로 붙인다.
 */

const FOX_ORIGIN_FALLBACK = 'https://stock-dashboard-live-bice.vercel.app';
const FOX_DEPTS = {
  market: {
    key: 'market', name: '증시 리서치부', icon: '📈', staff: '리서처 폭스',
    sections: ['오늘 시장 사실', '주도 테마·수급', '공시·리스크', '다음 장 확인할 것'],
    deliverable: '리서치 보고서',
  },
  content: {
    key: 'content', name: '콘텐츠 제작부', icon: '✍️', staff: '작가 여우',
    sections: ['오늘의 소재', '제목 3안', '본문·대본 요점', '발행 전 체크'],
    deliverable: '블로그 초안 또는 쇼츠 대본',
  },
  deals: {
    key: 'deals', name: '특가·체험단부', icon: '🎁', staff: '스카우트 폭스',
    sections: ['지금 잡을 특가', '체험단 신청 후보', '가족 기준 판단', '신청 전 확인'],
    deliverable: '특가·체험단 리스트',
  },
  battery: {
    key: 'battery', name: '이차전지 R&D부', icon: '🔋', staff: '연구원 여우',
    sections: ['기술 뉴스', '최근 논문', '현업 적용 포인트', '더 확인할 것'],
    deliverable: '기술 리서치 메모',
  },
  secretary: {
    key: 'secretary', name: '비서·운영실', icon: '📋', staff: '비서 연오랑',
    sections: ['오늘 결산', '결재·확인 필요', '내일 할 일', '자동화 상태'],
    deliverable: '비서 보고',
  },
};
const FOX_DEPT_KEYS = Object.keys(FOX_DEPTS);
const FOX_CACHE = new Map();
const FOX_PENDING = new Map();
const FOX_CACHE_MAX = 48;

function foxDept(raw) {
  const k = s(raw, 20).toLowerCase();
  return FOX_DEPTS[k] || null;
}

/** 요청이 들어온 호스트를 그대로 쓴다 — Vercel(bise)·로컬 dev_server·프리뷰 모두 같은 함수가 돈다. */
function foxOrigin(req) {
  const h = (req && req.headers) || {};
  const rawHost = String(h['x-forwarded-host'] || h.host || '').split(',')[0].trim();
  const rawProto = String(h['x-forwarded-proto'] || 'https').split(',')[0].trim();
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawHost)) return 'http://' + rawHost;
  if (/^[a-z0-9.-]+(:\d+)?$/i.test(rawHost)) return rawProto + '://' + rawHost;
  return FOX_ORIGIN_FALLBACK;
}

/** 짧은 TTL 메모리 캐시 + 동시 요청 1회로 합치기(부서 5곳이 같은 JSON 을 동시에 읽는다). */
function foxJson(url, ms, ttlMs) {
  const hit = FOX_CACHE.get(url);
  if (hit && Date.now() - hit.at < (ttlMs || 120000)) return Promise.resolve(hit.data);
  if (FOX_PENDING.has(url)) return FOX_PENDING.get(url);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms || 9000);
  const p = fetch(url, { headers: { Accept: 'application/json' }, signal: ctrl.signal })
    .then((r) => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    })
    .then((data) => {
      FOX_CACHE.set(url, { at: Date.now(), data });
      if (FOX_CACHE.size > FOX_CACHE_MAX) {
        const oldest = FOX_CACHE.keys().next();
        if (!oldest.done) FOX_CACHE.delete(oldest.value);
      }
      return data;
    })
    .finally(() => {
      clearTimeout(timer);
      FOX_PENDING.delete(url);
    });
  FOX_PENDING.set(url, p);
  return p;
}

function foxJsonSoft(url, ms, ttlMs) {
  return foxJson(url, ms, ttlMs).catch(() => null);
}

function foxNow() {
  const p = lbKst(new Date());
  const ymd = `${p.y}-${lbPad(p.m)}-${lbPad(p.d)}`;
  const hhmm = `${lbPad(p.hh)}:${lbPad(p.mi)}`;
  return {
    p, ymd, hhmm,
    label: `${ymd}(${LB_WEEKDAY_KO[p.wd] || ''}) ${hhmm} KST`,
    dateKo: `${p.y}년 ${p.m}월 ${p.d}일(${LB_WEEKDAY_KO[p.wd] || ''})`,
  };
}

const foxBriefing = (b) => foxJsonSoft(b + '/data/latest-briefing.json', 8000, 120000);
const foxScorecard = (b) => foxJsonSoft(b + '/data/signal_scorecard.json', 8000, 120000);
const foxThemesDay = (b) => foxJsonSoft(b + '/data/last-dynamic-themes.json', 8000, 180000);
const foxDealsJson = (b) => foxJsonSoft(b + '/data/latest-deals.json', 8000, 120000);
const foxRevuJson = (b) => foxJsonSoft(b + '/data/revu-campaigns.json', 14000, 300000);
const foxContentJson = (b) => foxJsonSoft(b + '/data/content_auto_latest.json', 12000, 300000);
const foxDartJson = (b) => foxJsonSoft(b + '/api/dart-live', 14000, 90000);
const foxDartStock = (b, code, days) => foxJsonSoft(b + '/api/dart-live?mode=stock&code=' + encodeURIComponent(code) + '&days=' + (days || 30), 14000, 180000);
const foxStockNews = (b, code) => foxJsonSoft(b + '/api/stock-live?news=1&code=' + encodeURIComponent(code), 12000, 120000);

/* ------------------------------ 실측 → 짧은 사실 묶음 ------------------------------ */

function foxBriefFact(b) {
  if (!b || typeof b !== 'object') return null;
  return {
    slot: s(b.slotLabel, 80),
    date: s(b.dateLabel, 24),
    updatedAt: s(b.updatedAt, 40),
    summaryLine: s(b.summaryLine, 300),
    indices: arr(b.indices, 6).map((x) => ({
      name: s(x && x.name, 20), value: s(x && x.value, 20), change: s(x && x.change, 20),
    })).filter((x) => x.name && x.value),
    themes: arr(b.themes, 6).map((x) => s(x, 40)).filter(Boolean),
    excerpt: s(b.bodyExcerpt, 6000),
  };
}

function foxScoreFact(sc) {
  if (!sc || typeof sc !== 'object') return null;
  const sm = (sc.summary && typeof sc.summary === 'object') ? sc.summary : {};
  return {
    asOf: s(sc.asOfTradingDay, 20),
    headline: s(sc.headline, 220),
    summary: {
      measured: num(sm.measured, 0), up: num(sm.up, 0), down: num(sm.down, 0),
      held: num(sm.held, 0), broken: num(sm.broken, 0), pending: num(sm.pending, 0),
    },
    items: arr(sc.items, 8).map((x) => ({
      name: s(x && x.name, 30),
      verdict: s(x && x.verdict, 16),
      valueEok: num(x && x.valueEok, 0),
      resultPct: num(x && x.result && x.result.changePct, 0),
      resultVerdict: s(x && x.result && x.result.verdict, 16),
      signal: s(x && x.sourceLabel, 60),
    })).filter((x) => x.name),
  };
}

function foxThemesFact(t, n) {
  if (!t || !Array.isArray(t.themes)) return null;
  return {
    asOf: s(t.basisLong, 40),
    generatedAt: s(t.generatedAt, 30),
    rule: s(t.rule, 160),
    top: arr(t.themes, n || 6).map((x) => ({
      rank: num(x && x.rank, 0),
      name: s(x && x.name, 30),
      avgPct: num(x && x.avgPct, 0),
      top4Avg: num(x && x.top4Avg, 0),
      valueText: s(x && x.sumValueText, 20),
      riseRatio: num(x && x.riseRatio, 0),
      leader: (function () {
        const st = arr(x && x.stocks, 6).filter((z) => z && z.name);
        const lead = st.sort((a, z) => num(z.changePct, 0) - num(a.changePct, 0))[0];
        return lead ? { name: s(lead.name, 30), changePct: num(lead.changePct, 0), value: s(lead.valueText, 20) } : null;
      })(),
    })).filter((x) => x.name),
  };
}

function foxAgeLabel(v) {
  const t = Date.parse(String(v || ''));
  if (!Number.isFinite(t)) return '';
  const h = (Date.now() - t) / 3600000;
  if (h < 0) return '';
  if (h < 1) return Math.max(1, Math.round(h * 60)) + '분 전';
  if (h < 36) return Math.round(h) + '시간 전';
  return Math.round(h / 24) + '일 전';
}

function foxDealsFact(d, n) {
  if (!d || !Array.isArray(d.items)) return null;
  return {
    updatedAt: s(d.updatedAt, 40),
    updatedAge: foxAgeLabel(d.updatedAt),
    dataStamp: s(d.dataStamp, 30),
    total: num(d.total, 0),
    itemsShown: Math.min(arr(d.items, n || 10).length, n || 10),
    items: arr(d.items, n || 10).map((x) => ({
      title: s(x && x.title, 110),
      category: s(x && x.category, 40),
      discountPct: num(x && x.discountPct, 0),
      price: s(x && x.price, 30),
      origPrice: s(x && x.origPrice, 30),
      place: s(x && x.place, 70),
      note: s(x && x.note, 120),
      url: s(x && x.url, 400),
    })).filter((x) => x.title),
  };
}

function foxRevuFact(r, n) {
  if (!r) return null;
  const meta = r.meta || {};
  const today = foxNow().ymd;
  const rows = arr(r.campaigns, 2000)
    .filter((c) => c && c.title)
    .map((c) => ({
      title: s(c.title, 120),
      platform: s(c.platformName || c.platform, 30),
      category: s(c.category, 30),
      media: s(c.media, 20),
      type: s(c.type, 20),
      applicants: num(c.applicants, 0),
      capacity: num(c.capacity, 0),
      deadline: s(c.deadline, 20),
      dday: s(c.dday, 24),
      price: s(c.price, 30),
      url: s(c.url || c.link, 400),
      isNew: !!c.isNew,
    }))
    .filter((c) => !c.deadline || c.deadline >= today);
  const pick = rows.slice().sort((a, z) => (z.isNew ? 1 : 0) - (a.isNew ? 1 : 0) || String(a.deadline).localeCompare(String(z.deadline)));
  return {
    collectedAt: s(meta.collectedAt, 40),
    collectedAge: foxAgeLabel(meta.collectedAt),
    count: num(meta.count, rows.length),
    itemsShown: Math.min(pick.length, n || 8),
    newCount: num(meta.newCount, 0),
    platforms: s(meta.source, 160),
    items: pick.slice(0, n || 8),
  };
}

function foxContentFact(c) {
  if (!c || typeof c !== 'object') return null;
  const slots = c.slots || {};
  const out = [];
  ['pre', 'lunch', 'close', 'after'].forEach((k) => {
    const sl = slots[k];
    if (!sl || typeof sl !== 'object') return;
    const blog = sl.blog && typeof sl.blog === 'object' ? sl.blog : null;
    const shorts = sl.shorts && typeof sl.shorts === 'object' ? sl.shorts : null;
    out.push({
      slot: s(sl.slotLabel || k, 90),
      updatedAt: s(sl.updatedAt, 40),
      note: s(sl.note, 500),
      blogTitle: blog ? s(blog.title, 120) : null,
      shortsTitle: shorts ? s(shorts.title, 120) : null,
    });
  });
  return {
    dateLabel: s(c.dateLabel, 30),
    latestLabel: s(c.latestLabel, 120),
    note: s(c.note, 300),
    // 가장 최근에 갱신된 슬롯이 맨 앞 — 카드에는 그 슬롯을 보여 준다.
    slots: out.sort((a, z) => String(z.updatedAt).localeCompare(String(a.updatedAt))),
  };
}

function foxDartFact(d, n) {
  if (!d || typeof d !== 'object') return null;
  const c = d.counts || {};
  return {
    generatedAtKst: s(d.generatedAtKst, 30),
    lookbackDays: num(d.lookbackDays, 0),
    counts: { fetched: num(c.fetched, 0), matched: num(c.matched, 0), risk: num(c.risk, 0), watch: num(c.watch, 0) },
    items: arr(d.items, n || 10).map((x) => ({
      corpName: s(x && x.corpName, 40),
      reportNm: s(x && x.reportNm, 120).replace(/\s+/g, ' '),
      kindLabel: s(x && x.kindLabel, 30),
      rceptDate: s(x && x.rceptDate, 20),
      url: s(x && x.url, 300),
    })).filter((x) => x.corpName),
  };
}

function foxStockDartFact(d, n) {
  if (!d || typeof d !== 'object') return null;
  return {
    corpName: s(d.corpName, 40),
    signal: d.signal ? { label: s(d.signal.label, 60), note: s(d.signal.note, 120) } : null,
    counts: d.counts || null,
    items: arr(d.items, n || 6).map((x) => ({
      reportNm: s(x && x.reportNm, 120).replace(/\s+/g, ' '),
      kindLabel: s(x && x.kindLabel, 30),
      rceptDate: s(x && x.rceptDate, 20),
      url: s(x && x.url, 300),
    })).filter((x) => x.reportNm),
  };
}

function foxNewsFact(nw, n) {
  if (!nw || !Array.isArray(nw.news)) return null;
  return {
    code: s(nw.code, 10),
    items: arr(nw.news, n || 6).map((x) => ({
      title: s(x && x.title, 140),
      press: s(x && x.press, 30),
      time: s(x && x.date, 12) + ' ' + s(x && x.time, 8),
      url: s(x && x.url, 300),
    })).filter((x) => x.title),
  };
}

/* ------------------------------ 부서별 실측 묶음 ------------------------------ */

async function foxGather(deptKey, base, opts) {
  const full = !!(opts && opts.full);
  const sources = [];
  const errors = [];
  const mark = (label, got, at) => {
    if (got) sources.push({ label, asOf: at || '' });
    else errors.push(label + ' 응답 없음');
  };

  if (deptKey === 'market') {
    const [b, sc, th, dt] = await Promise.all([foxBriefing(base), foxScorecard(base), foxThemesDay(base), foxDartJson(base)]);
    mark('정시 브리핑', b, s(b && b.updatedAt, 40));
    mark('시그널 성적표', sc, s(sc && sc.updatedAt, 40));
    mark('테마 마감 순위', th, s(th && th.generatedAt, 30));
    mark('DART 공시', dt, s(dt && dt.generatedAtKst, 30));
    return {
      data: {
        briefing: foxBriefFact(b),
        scorecard: foxScoreFact(sc),
        themes: foxThemesFact(th, full ? 8 : 5),
        dart: foxDartFact(dt, full ? 12 : 5),
      },
      sources, errors,
      asOf: s(b && b.updatedAt, 40) || foxNow().label,
    };
  }

  if (deptKey === 'content') {
    const [b, sc, th, ca] = await Promise.all([foxBriefing(base), foxScorecard(base), foxThemesDay(base), foxContentJson(base)]);
    mark('정시 브리핑', b, s(b && b.updatedAt, 40));
    mark('시그널 성적표', sc, s(sc && sc.updatedAt, 40));
    mark('테마 마감 순위', th, s(th && th.generatedAt, 30));
    mark('자동 콘텐츠 산출물', ca, s(ca && ca.updatedAt, 40));
    return {
      data: {
        briefing: foxBriefFact(b),
        scorecard: foxScoreFact(sc),
        themes: foxThemesFact(th, full ? 6 : 4),
        autoContent: foxContentFact(ca),
      },
      sources, errors,
      asOf: s(ca && ca.updatedAt, 40) || s(b && b.updatedAt, 40) || foxNow().label,
    };
  }

  if (deptKey === 'deals') {
    const [dl, rv, hp] = await Promise.all([foxDealsJson(base), foxRevuJson(base), foxJsonSoft(base + '/data/hot-items-latest.json', 10000, 300000)]);
    mark('가족 특가 레이더', dl, s(dl && dl.updatedAt, 40));
    mark('체험단 수집', rv, s(rv && rv.meta && rv.meta.collectedAt, 40));
    mark('핫템 최저가', hp, s(hp && hp.generatedAt, 40));
    const hot = hp && Array.isArray(hp.items) ? hp.items.slice(0, full ? 5 : 3).map((x) => ({
      name: s(x && (x.name || x.title), 80), domestic: s(x && x.compare && x.compare.domestic && x.compare.domestic.lowestPrice, 30),
      overseas: s(x && x.compare && x.compare.overseas && x.compare.overseas.price, 30),
    })).filter((x) => x.name) : [];
    return {
      data: {
        deals: foxDealsFact(dl, full ? 12 : 6),
        revu: foxRevuFact(rv, full ? 10 : 6),
        hotItems: hot.length ? hot : null,
      },
      sources, errors,
      asOf: s(dl && dl.updatedAt, 40) || foxNow().label,
    };
  }

  if (deptKey === 'battery') {
    const [nw, sdiDart, dt] = await Promise.all([
      foxStockNews(base, '006400'), foxDartStock(base, '006400', 30), foxDartJson(base),
    ]);
    let papers = null;
    let paperErr = '';
    if (full) {
      try {
        papers = brRank(await brOpenAlex('lithium ion battery electrode silicon anode', 'battery anode'));
        papers = papers.map((p) => ({
          title: p.title, year: p.year, journal: p.journal, doi: p.doi, cited: p.cited,
          abstract: p.abstract ? p.abstract.slice(0, 500) : null,
        }));
      } catch (e) {
        paperErr = 'OpenAlex 논문 조회 실패: ' + String((e && e.message) || e).slice(0, 80);
      }
    }
    mark('삼성SDI 종목 뉴스', nw, s(nw && nw.generatedAtKst, 30));
    mark('삼성SDI 공시', sdiDart, s(sdiDart && sdiDart.generatedAtKst, 30));
    mark('전체 위험 공시', dt, s(dt && dt.generatedAtKst, 30));
    if (papers && papers.length) sources.push({ label: '최근 논문(OpenAlex)', asOf: foxNow().label });
    if (paperErr) errors.push(paperErr);
    return {
      data: {
        news: foxNewsFact(nw, full ? 8 : 4),
        sdiDart: foxStockDartFact(sdiDart, full ? 8 : 4),
        dart: foxDartFact(dt, full ? 6 : 3),
        papers: papers && papers.length ? papers : null,
      },
      sources, errors,
      asOf: s(nw && nw.generatedAtKst, 30) || foxNow().label,
    };
  }

  // secretary — 다른 부서 자동화를 한 장으로 모은다
  const [b, sc, dl, rv, dt, ca] = await Promise.all([
    foxBriefing(base), foxScorecard(base), foxDealsJson(base), foxRevuJson(base), foxDartJson(base), foxContentJson(base),
  ]);
  mark('정시 브리핑', b, s(b && b.updatedAt, 40));
  mark('시그널 성적표', sc, s(sc && sc.updatedAt, 40));
  mark('가족 특가 레이더', dl, s(dl && dl.updatedAt, 40));
  mark('체험단 수집', rv, s(rv && rv.meta && rv.meta.collectedAt, 40));
  mark('DART 공시', dt, s(dt && dt.generatedAtKst, 30));
  mark('자동 콘텐츠 산출물', ca, s(ca && ca.updatedAt, 40));
  return {
    data: {
      now: { label: foxNow().label, dateKo: foxNow().dateKo },
      briefing: (function () {
        const f = foxBriefFact(b);
        if (!f) return null;
        return { slot: f.slot, date: f.date, summaryLine: f.summaryLine, indices: f.indices, excerpt: s(f.excerpt, full ? 4000 : 800) };
      })(),
      scorecard: foxScoreFact(sc),
      deals: foxDealsFact(dl, full ? 6 : 4),
      revu: foxRevuFact(rv, full ? 6 : 4),
      dart: foxDartFact(dt, full ? 8 : 4),
      autoContent: foxContentFact(ca),
    },
    sources, errors,
    asOf: foxNow().label,
  };
}

/* ------------------------------ 책상 카드(앱을 열면 보이는 자동 보고서) ------------------------------ */

function foxShort(v, max) {
  const t = s(v, 400).replace(/\s+/g, ' ').trim();
  const a = Array.from(t);          // 이모지(서로게이트 쌍)를 중간에서 자르지 않는다
  return a.length > max ? a.slice(0, max - 1).join('') + '…' : a.join('');
}

function foxPct(v) {
  const n = num(v, 0);
  return (n > 0 ? '+' : '') + round1(n) + '%';
}

function foxEok(v) {
  const n = num(v, 0);
  if (!n) return '';
  return n >= 10000 ? round1(n / 10000) + '조' : Math.round(n) + '억';
}

function foxDeskOf(deptKey, g) {
  const d = FOX_DEPTS[deptKey];
  const data = g.data || {};
  const lines = [];
  let note = '';

  if (deptKey === 'market') {
    const b = data.briefing;
    const th = data.themes;
    const dt = data.dart;
    if (b) {
      lines.push({ label: b.slot || '브리핑', value: foxShort(b.summaryLine || '', 90) });
    }
    if (th && th.top && th.top.length) {
      lines.push({ label: '주도 테마', value: th.top.slice(0, 3).map((t) => t.name + ' ' + foxPct(t.avgPct)).join(' · ') });
    }
    if (dt) {
      const risk = (dt.counts && dt.counts.risk) || 0;
      const first = (dt.items || [])[0];
      lines.push({ label: '공시 레이더', value: '위험 ' + risk + ' · 주목 ' + ((dt.counts && dt.counts.watch) || 0) + '건' + (first ? ' · ' + first.corpName : '') });
    }
    note = data.scorecard ? data.scorecard.headline : '';
  } else if (deptKey === 'content') {
    const ca = data.autoContent;
    const b = data.briefing;
    const th = data.themes;
    if (ca && ca.slots && ca.slots.length) {
      const last = ca.slots[0];   // slots 는 updatedAt 내림차순 — 맨 앞이 가장 최근 슬롯
      lines.push({ label: foxShort(last.slot, 28), value: foxShort(last.blogTitle || last.shortsTitle || last.note || '', 90) });
    } else if (b) {
      lines.push({ label: b.slot || '브리핑', value: foxShort(b.summaryLine || '', 90) });
    }
    if (th && th.top) lines.push({ label: '오늘 소재', value: th.top.slice(0, 3).map((t) => t.name).join(' · ') });
    if (b && b.indices && b.indices.length) lines.push({ label: '시장', value: b.indices.map((i) => i.name + ' ' + i.value + '(' + i.change + ')').join(' · ') });
    note = ca ? ca.latestLabel : '';
  } else if (deptKey === 'deals') {
    const dl = data.deals;
    const rv = data.revu;
    if (dl && dl.items && dl.items.length) {
      const best = dl.items.slice().sort((a, z) => num(z.discountPct, 0) - num(a.discountPct, 0))[0];
      lines.push({ label: '특가 ' + (dl.total || dl.items.length) + '건', value: foxShort(best.title + ' · ' + best.price, 90) });
    }
    if (rv) {
      lines.push({ label: '체험단', value: '신규 ' + (rv.newCount || 0) + '건 · 마감임박 ' + (rv.items || []).filter((x) => /[0-3]\s*일/.test(x.dday || '')).length + '건' });
      if (rv.items && rv.items.length) lines.push({ label: '신청 후보', value: foxShort(rv.items[0].title, 90) });
    }
    note = dl
      ? '특가 ' + foxShort(String(dl.updatedAt || '').slice(5, 16).replace('T', ' '), 20) +
        (rv && rv.collectedAt ? ' · 체험단 ' + String(rv.collectedAt).slice(5, 10).replace('-', '/') + ' 수집' : '')
      : '';
  } else if (deptKey === 'battery') {
    const nw = data.news;
    const sd = data.sdiDart;
    if (nw && nw.items && nw.items.length) {
      lines.push({ label: '배터리 뉴스', value: foxShort(nw.items[0].title, 90) });
      if (nw.items[1]) lines.push({ label: nw.items[1].press || '뉴스', value: foxShort(nw.items[1].title, 90) });
    }
    if (sd) {
      const sig = sd.signal ? sd.signal.label : '';
      lines.push({ label: '삼성SDI 공시', value: foxShort(sig + (sd.items && sd.items[0] ? ' · ' + sd.items[0].reportNm : ''), 90) });
    }
    note = '뉴스는 네이버 종목 뉴스, 공시는 DART 실측';
  } else {
    const b = data.briefing;
    const dl = data.deals;
    const rv = data.revu;
    const dt = data.dart;
    if (b) lines.push({ label: '시장 마감', value: foxShort(b.summaryLine || '', 90) });
    const bits = [];
    if (dl) bits.push('특가 ' + (dl.total || (dl.items || []).length) + '건');
    if (rv) bits.push('체험단 ' + (rv.count || 0) + '건(신규 ' + (rv.newCount || 0) + ')');
    if (dt && dt.counts) bits.push('공시 위험 ' + (dt.counts.risk || 0) + '건');
    if (bits.length) lines.push({ label: '자동화 산출', value: bits.join(' · ') });
    if (data.scorecard) lines.push({ label: '성적표', value: foxShort(data.scorecard.headline || '', 90) });
    note = '오늘 자동화 6종을 한 장으로 모았습니다';
  }

  return {
    key: d.key, name: d.name, icon: d.icon, staff: d.staff,
    asOf: g.asOf || '', lines: lines.slice(0, 3), note: foxShort(note, 110),
    ok: lines.length > 0, sources: g.sources || [], errors: g.errors || [],
  };
}

/* ------------------------------ 프롬프트 ------------------------------ */

const FOX_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: '보고서 제목 — 무엇에 대한 결과물인지 (40자 내외)' },
    headline: { type: 'string', description: '한 줄 결론 — 자료에 있는 수치로만 (60자 내외)' },
    summary: { type: 'array', description: '핵심 3줄 — 각 1문장', items: { type: 'string' } },
    sections: {
      type: 'array',
      description: '본문 3~4개 — 지정된 소제목 순서대로',
      items: {
        type: 'object',
        properties: {
          heading: { type: 'string' },
          bullets: { type: 'array', items: { type: 'string' } },
        },
        required: ['heading', 'bullets'],
      },
    },
    deliverable: {
      type: 'object',
      description: '책상 위에 올려둘 완성물 — 복사해 바로 쓸 수 있는 텍스트',
      properties: {
        kind: { type: 'string', description: '예: 리서치 보고서 / 블로그 초안 / 쇼츠 대본 / 특가 리스트 / 기술 메모 / 비서 보고' },
        title: { type: 'string' },
        text: { type: 'string', description: '줄바꿈 포함 완성 텍스트 (600~2,000자)' },
      },
      required: ['kind', 'text'],
    },
    actions: { type: 'array', description: '태수 님이 오늘 바로 할 일 2~4개', items: { type: 'string' } },
    cautions: { type: 'array', description: '자료에 없어 확인이 필요한 것·주의 0~4개', items: { type: 'string' } },
  },
  required: ['title', 'headline', 'summary', 'sections', 'actions'],
};

function foxPrompt(dept, task, g) {
  const factsJson = JSON.stringify(g.data);
  const secList = dept.sections.map((x, i) => `  ${i + 1}) ${x}`).join('\n');
  return {
    system:
      '너는 폭스 컴퍼니(FOX Company) 24시간 AI 오피스의 ' + dept.name + ' 담당 ' + dept.staff + '다. ' +
      '회사 대표는 이태수 님이고, 취미가 아니라 실무에 바로 쓰는 결과물을 만든다.\n' +
      '규칙:\n' +
      '1) [실측 자료]는 태수 님의 자동화가 방금 조회한 실제 값이다. 수치·종목명·상품명·공시명·논문·링크는 자료에 있는 것만 쓴다. ' +
      '자료에 없는 숫자·가격·종목·비율·날짜·URL 을 절대 만들지 않는다.\n' +
      '2) 자료가 비었거나 오래됐으면 그 사실을 먼저 정확히 적고, 빈 곳을 추측으로 채우지 않는다. "자료 없음"이라고 쓴다. ' +
      'updatedAge·collectedAge 가 24시간이 넘으면 "오래된 자료(…일 전 수집)"라고 밝히고 실시간으로 말하지 않는다. ' +
      'itemsShown 은 목록에 보여 준 개수일 뿐이고, 전체 건수는 total·count 로 쓴다.\n' +
      '3) 투자 권유·매수/매도 단정은 하지 않는다. 근거와 확인할 것만 적는다.\n' +
      '4) 결론 먼저, 짧은 문장, 과장·미사여구 금지. 표는 쓰지 말고 짧은 불릿으로.\n' +
      '5) 한국어. 숫자는 자료의 표기(억·조·%·원)를 그대로 살린다.\n' +
      '6) deliverable.text 는 그대로 복사해 쓸 수 있는 완성물로 쓴다. 첫 줄부터 결론이고, "안녕하세요" 같은 인사말·자기소개·메타 설명은 쓰지 않는다. ' +
      '글이 길면 "■ 소제목" 한 줄로 단락을 나누고, 각 단락은 2~3문장으로 끊는다.',
    user:
      '[배정 업무]\n' + task +
      '\n\n[부서] ' + dept.name + ' (' + dept.staff + ')\n' +
      '[기준 시각] ' + foxNow().label + '\n' +
      '[실측 자료 JSON]\n' + factsJson +
      '\n\n위 자료만으로 결과물을 만들어라.\n' +
      '· sections 는 아래 소제목을 순서대로 쓴다:\n' + secList + '\n' +
      '· 각 소제목에 불릿 2~5개. 자료에 근거가 없으면 불릿에 "자료 없음"이라고 쓴다.\n' +
      '· deliverable.kind 는 "' + dept.deliverable + '" 계열로.\n' +
      '· content 부서면 블로그 초안에 "■ 왜 이런 흐름이었나?" 같은 질문형 소제목을 넣는다.\n' +
      '· actions 는 태수 님이 오늘 할 수 있는 구체적 행동(어디서 무엇을 확인).\n' +
      '· cautions 에는 자료에 없어서 확인이 필요한 값만 적는다.',
    temperature: 0.3,
    maxTokens: 2200,
    schema: FOX_SCHEMA,
  };
}

/* ------------------------------ 수치 대조 ------------------------------ */

/** 보고서에 나온 수치가 실측 자료에 실제로 있는지 대조한다(숨기지 않고 audit 으로 돌려준다). */
function foxNumberAudit(reportText, factsText) {
  const hay = String(factsText || '').replace(/,/g, '');
  const text = String(reportText || '');
  const re = /(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(%|p\b|억|조|원|건|명|배|만|천)?/g;
  const seen = {};
  const unsupported = [];
  let total = 0;
  let m;
  while ((m = re.exec(text))) {
    const raw = m[1];
    const unit = m[2] || '';
    const digits = raw.replace(/,/g, '');
    // 연도·시각·날짜·전화 같은 값은 대조 대상에서 뺀다
    if (!unit && !/,/.test(raw)) continue;
    if (!unit && digits.length < 4) continue;
    if (/^(19|20)\d{2}$/.test(digits)) continue;
    if (seen[raw + unit]) continue;
    seen[raw + unit] = 1;
    total += 1;
    const ok = hay.indexOf(digits) > -1;
    if (!ok && unsupported.length < 8) unsupported.push(raw + (unit || ''));
  }
  return { total, supported: total - unsupported.length, unsupported };
}

/* ------------------------------ 결과 정규화 ------------------------------ */

function foxNormReport(parsed, dept) {
  const d = parsed && typeof parsed === 'object' ? parsed : {};
  const sections = arr(d.sections, 6).map((x) => ({
    heading: s(x && x.heading, 80),
    bullets: arr(x && x.bullets, 8).map((b) => s(b, 300)).filter(Boolean).slice(0, 6),
  })).filter((x) => x.heading && x.bullets.length);
  const dv = d.deliverable && typeof d.deliverable === 'object' ? d.deliverable : null;
  return {
    title: s(d.title, 120) || dept.name + ' 보고서',
    headline: s(d.headline, 300),
    summary: arr(d.summary, 4).map((x) => s(x, 240)).filter(Boolean).slice(0, 3),
    sections,
    deliverable: dv ? { kind: s(dv.kind, 40) || dept.deliverable, title: s(dv.title, 120), text: s(dv.text, 4000) } : null,
    actions: arr(d.actions, 5).map((x) => s(x, 220)).filter(Boolean).slice(0, 4),
    cautions: arr(d.cautions, 5).map((x) => s(x, 240)).filter(Boolean).slice(0, 4),
  };
}

/* ------------------------------ 핸들러 ------------------------------ */

/** 🦊 폭스 컴퍼니 v3 — 7부서·실전 자동화 오피스는 lib/fox-company-v3.js 가 맡는다.
 *  (서버리스 함수 12개 한도 때문에 api 파일을 늘리지 않고 여기서 위임한다.) */
async function handleCompanyTask(req, res, body, keyConfigured) {
  try {
    return await require('../lib/fox-company-v3').handle(req, res, body || {}, keyConfigured);
  } catch (e) {
    return send(res, 200, {
      ok: false,
      error: 'company_task_failed',
      errorDetail: '폭스 컴퍼니 v3 처리 중 오류: ' + String((e && e.message) || e).slice(0, 200),
    });
  }
}

async function handleCompanyTaskLegacy(req, res, body, keyConfigured) {
  const started = Date.now();
  const base = foxOrigin(req);
  const action = s(body && body.action, 24).toLowerCase() || 'health';
  const now = foxNow();

  if (action === 'health' || action === 'ping') {
    return send(res, 200, {
      ok: true,
      action: 'company_health',
      keyConfigured,
      model: PRIMARY_MODEL,
      generatedAtKst: now.label,
      depts: FOX_DEPT_KEYS.map((k) => ({ key: k, name: FOX_DEPTS[k].name, icon: FOX_DEPTS[k].icon, staff: FOX_DEPTS[k].staff })),
      api: base + '/api/company-task',
      note: 'action=office(5부서 자동 보고서) / facts(dept) / write(dept,task)',
    });
  }

  if (action === 'office') {
    const results = await Promise.all(FOX_DEPT_KEYS.map((k) => foxGather(k, base, { full: false }).catch((e) => ({
      data: {}, sources: [], errors: [String((e && e.message) || e).slice(0, 120)], asOf: '',
    }))));
    const desks = {};
    FOX_DEPT_KEYS.forEach((k, i) => { desks[k] = foxDeskOf(k, results[i]); });
    return send(res, 200, {
      ok: true,
      action: 'company_office',
      keyConfigured,
      generatedAtKst: now.label,
      dateKo: now.dateKo,
      elapsedMs: Date.now() - started,
      desks,
    });
  }

  const dept = foxDept(body && body.dept);
  if (!dept) {
    return send(res, 400, {
      ok: false,
      reason: 'unknown_dept',
      message: '부서(dept)는 ' + FOX_DEPT_KEYS.join(' / ') + ' 중 하나여야 합니다.',
    });
  }

  if (action === 'facts') {
    const g = await foxGather(dept.key, base, { full: true });
    return send(res, 200, {
      ok: true,
      action: 'company_facts',
      dept: dept.key,
      deptName: dept.name,
      staff: dept.staff,
      card: foxDeskOf(dept.key, g),
      sources: g.sources,
      errors: g.errors,
      asOf: g.asOf,
      hasData: !!(g.sources && g.sources.length),
      elapsedMs: Date.now() - started,
    });
  }

  if (action !== 'write' && action !== 'run' && action !== 'assign') {
    return send(res, 400, { ok: false, reason: 'unknown_action', message: 'action 은 office / facts / write / health 중 하나여야 합니다.' });
  }

  const task = s(body && body.task, 600);
  if (task.length < 2) {
    return send(res, 400, { ok: false, reason: 'missing_task', message: '업무 지시(task)를 2자 이상 적어 주세요.' });
  }

  if (!keyConfigured || process.env.DISABLE_GEMINI === '1') {
    return send(res, 200, {
      ok: false,
      reason: !keyConfigured ? 'missing_gemini_key' : 'disabled',
      message: !keyConfigured
        ? 'GEMINI_API_KEY 가 이 Vercel 프로젝트에 없습니다. Vercel → Environment Variables 에 키를 넣고 Redeploy 하면 직원이 일을 시작합니다.'
        : '이 환경에서는 Gemini 호출이 꺼져 있습니다(DISABLE_GEMINI=1).',
      keyConfigured,
      dept: dept.key,
    });
  }

  const g = await foxGather(dept.key, base, { full: true });
  const hasAnything = Object.keys(g.data || {}).some((k) => g.data[k]);
  if (!hasAnything) {
    return send(res, 200, {
      ok: false,
      reason: 'no_live_data',
      message: '실측 자료를 하나도 받지 못해 보고서를 쓰지 않았습니다(자료 없이 지어내지 않습니다). 잠시 뒤 다시 시도해 주세요.',
      dept: dept.key,
      errors: g.errors,
      elapsedMs: Date.now() - started,
    });
  }

  try {
    const out = await generate(foxPrompt(dept, task, g), Date.now() + DEADLINE_MS);
    const parsed = extractJson(out.text);
    if (!parsed) {
      return send(res, 200, {
        ok: false,
        reason: 'bad_json',
        message: '보고서 형식이 깨져 결재함에 올리지 않았습니다. 한 번 더 눌러 주세요.',
        model: out.model,
        dept: dept.key,
        raw: out.text.slice(0, 1200),
        elapsedMs: Date.now() - started,
      });
    }
    const report = foxNormReport(parsed, dept);
    const audit = foxNumberAudit(JSON.stringify(report), JSON.stringify(g.data));
    return send(res, 200, {
      ok: true,
      action: 'company_write',
      dept: dept.key,
      deptName: dept.name,
      staff: dept.staff,
      request: task,
      report,
      audit,
      model: out.model || null,
      fellBack: !!out.fellBack,
      sources: g.sources,
      factErrors: g.errors,
      asOf: g.asOf,
      generatedAtKst: foxNow().label,
      elapsedMs: Date.now() - started,
    });
  } catch (err) {
    const code = (err && err.code) || '';
    const quota = code === 'quota_exceeded' || err.status === 429;
    return send(res, 200, {
      ok: false,
      reason: quota ? 'gemini_quota' : 'gemini_failed',
      message: quota
        ? 'Gemini 무료 티어 하루 한도를 다 썼습니다. 내일 다시 돌거나 다른 모델 키를 넣어 주세요.'
        : 'Gemini 응답이 실패해 보고서를 올리지 못했습니다: ' + String((err && err.message) || err).slice(0, 160),
      dept: dept.key,
      sources: g.sources,
      elapsedMs: Date.now() - started,
    });
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 📊 인포그램 — 장전 A · 점심 B · 장마감 B · 통합마감 C
 *
 *   GET  /api/content-ai?mode=infographic-gen&slot=lunch
 *   GET  ?mode=infographic-gen&slot=issue&topic=전력망 법안      (⚡ 긴급 이슈 · 자유 주제)
 *   POST { mode:'infographic-gen', slot:'lunch' }   (또는 action:'infographic')
 *
 *   · 자료: 이 앱이 이미 돌리는 자동화(flow_timeline_today · tabs-live · dart-live ·
 *     latest-briefing · last-dynamic-themes · stock_snapshot)에서만 읽는다.
 *   · Gemini 에는 그 실측 JSON 만 주고 '해석 문구'만 쓴다 — 숫자 창작 금지,
 *     '만쥬' 금지, 단정 금지. 돌아온 문장의 수치는 foxNumberAudit 로 대조해 감추지 않고 알린다.
 *   · Gemini 가 죽어도 실측 모델 + 규칙 문구로 200 을 돌려준다(빈 화면 금지).
 *   · 서버리스 함수 12개 한도 때문에 새 api 파일을 만들지 않고 여기(mode)로 붙인다.
 * ═══════════════════════════════════════════════════════════════════════════ */

const INFO_SLOTS = {
  pre: { type: 'A', label: '장전', kicker: 'PRE-MARKET', title: '장전 — 오늘 장의 줄다리기' },
  lunch: { type: 'B', label: '점심', kicker: 'LUNCH', title: '점심 — 수급 대결과 주도 테마' },
  close: { type: 'B', label: '장마감', kicker: 'CLOSE', title: '정규장 마감 — 오늘의 결산' },
  after: { type: 'C', label: '통합마감', kicker: 'AFTER', title: '통합 마감 — 3시각 · NXT · 내일' },
  live: { type: 'B', label: '실시간', kicker: 'LIVE', title: '실시간 — 지금 이 시각의 수급과 주도 테마' },
  issue: { type: 'D', label: '이슈 속보', kicker: 'BREAKING', title: '긴급 이슈 브리핑' },
};

/* 정시 스냅샷을 남기는 슬롯 — 이 네 개만 '그 시각 값'을 박아 둔다(실시간·이슈는 매번 새로) */
const INFO_SNAPSHOT_SLOTS = { pre: '07:05', lunch: '12:20', close: '16:05', after: '20:05' };

/* 📐 분량 — 간단형(compact, 모바일 1장 압축 카드) / 상세형(full, 세로형 풀버전).
 *   서버는 '어디까지 담을지'만 정하고 그림은 스튜디오(content-v2.html)가 그린다.
 *   같은 실측 자료에서 상세형만 테마 5개·테마별 대장주·시간대별 흐름 4시각·시나리오 3갈래까지 담는다.
 *   숫자는 두 분량 모두 실측 그대로 — 새로 만들지 않는다. */
const INFO_DENSITY_LABEL = { compact: '간단형', full: '상세형' };
function infoDensityOf(body) {
  const raw = s(body && (body.density || body.infoDensity), 16).toLowerCase();
  return (raw === 'full' || raw === 'detail' || raw === 'detailed' || raw === '2' || raw === '상세' || raw === '상세형') ? 'full' : 'compact';
}

/** '2조796억' · '+9,535억' 같은 표기를 '억' 숫자로 바꾼다(조 단위 누락 방지). */
function infoFlatEok(text) {
  let t = String(text || '').replace(/\*+/g, '').replace(/−/g, '-').replace(/\u00a0/g, ' ');
  t = t.replace(/([+-]?)(\d+)조\s*(\d[\d,]*)?\s*억/g, (m, sg, jo, ma) => {
    const man = Number(String(ma || '0').replace(/,/g, '')) || 0;
    return (sg || '') + (Number(jo) * 10000 + man).toLocaleString('en-US') + '억';
  });
  t = t.replace(/([+-]?)(\d+)조(?![\d,])/g, (m, sg, jo) => (sg || '') + (Number(jo) * 10000).toLocaleString('en-US') + '억');
  return t;
}

function infoEokNum(raw) {
  const n = Number(String(raw == null ? '' : raw).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** 브리핑 본문에서 시장 전체 수급(외국인·기관·개인·기타법인)을 집는다. 첫 등장만 쓴다. */
function infoSupplyFromText(text) {
  const flat = infoFlatEok(text);
  if (!flat) return null;
  const grab = (re) => {
    const m = flat.match(re);
    return m ? infoEokNum(m[1]) : null;
  };
  const out = {
    foreign: grab(/(?:외국인|외인)[^0-9+\-]{0,14}?([+-]?[\d,]+)\s*억/),
    organ: grab(/기관[^0-9+\-]{0,14}?([+-]?[\d,]+)\s*억/),
    personal: grab(/개인[^0-9+\-]{0,14}?([+-]?[\d,]+)\s*억/),
    etc: grab(/기타법인[^0-9+\-]{0,14}?([+-]?[\d,]+)\s*억/),
  };
  if (out.foreign == null && out.organ == null && out.personal == null) return null;
  const fut = grab(/선물[^.\n]{0,44}?(?:외국인|외인)[^0-9+\-]{0,10}?([+-]?[\d,]+)\s*억/);
  if (fut != null) out.futForeign = fut;
  const br = flat.match(/상승\s*([\d,]+)[^\d]{0,12}하락\s*([\d,]+)/);
  if (br) out.breadth = { up: infoEokNum(br[1]), down: infoEokNum(br[2]) };
  return out;
}

/** 브리핑 문장에서 '15:30 확정' 같은 기준을 읽는다. */
function infoSupplyBasis(brief, now) {
  const label = s((brief && brief.slotLabel) || '', 60);
  if (/마감|확정/.test(label)) return '정규장 확정';
  if (/장전|프리마켓/.test(label)) return '전일 확정';
  return '장중 집계';
}

function infoThemeRows(tabs, max) {
  const rows = arr(tabs && tabs.themes, 14)
    .map((t) => {
      const stocks = arr(t && t.stocks, 8).map((x) => ({
        name: s(x && x.name, 24),
        pct: num(x && x.changePct, 0),
        eok: Math.round(num(x && (x.valueTotal != null ? x.valueTotal : x.value), 0) / 1e8),
      })).filter((x) => x.name);
      const lead = stocks[0] || null;
      return {
        name: s(t && t.name, 30),
        pct: round1(num(t && (t.top4Avg != null ? t.top4Avg : t.avgPct), 0)),
        pctBasis: t && t.top4Avg != null && num(t.top5Count, 0) >= 2 ? '상위4 평균' : '평균',
        avg: t && t.avgPct != null ? round1(num(t.avgPct, 0)) : null,
        valueEok: Math.round(num(t && (t.top4Sum != null ? t.top4Sum : t.sumValue), 0) / 1e8),
        rise: num(t && t.riseCount, 0),
        fall: num(t && t.fallCount, 0),
        count: num(t && t.stockCount, 0),
        leader: lead ? lead.name : '',
        leaderPct: lead ? lead.pct : null,
        stocks,
      };
    })
    .filter((t) => t.name && t.valueEok > 0)
    .sort((a, b) => b.valueEok - a.valueEok);
  return rows.slice(0, max || 4);
}

/** 2열 머니무브 — 받는 쪽(테마·종목) / 빠지는 쪽(테마·종목) */
function infoRotationModel(themesAll, tabs) {
  const inRows = themesAll
    .filter((t) => t.pct > 0)
    .slice(0, 3)
    .map((t) => ({ name: t.name, pct: t.pct, eok: t.valueEok, leader: t.leader, leaderPct: t.leaderPct }));
  const outThemes = themesAll
    .filter((t) => t.pct < 0)
    .sort((a, b) => a.pct - b.pct)
    .slice(0, 3)
    .map((t) => ({ name: t.name, pct: t.pct, eok: t.valueEok }));
  const seen = {};
  const outStocks = [];
  themesAll.forEach((t) => {
    t.stocks.forEach((x) => {
      if (x.pct >= 0 || x.eok < 100) return;
      if (seen[x.name]) return;
      seen[x.name] = 1;
      outStocks.push({ name: x.name, pct: x.pct, eok: x.eok, theme: t.name });
    });
  });
  /* 테마 구성 종목에서 못 찾으면, 관제탑 검색 상위(실시간)에서 대금 300억↑ 하락 종목을 쓴다 */
  if (outStocks.length < 2) {
    arr(tabs && tabs.searchTop, 40).forEach((x) => {
      const pct = num(x && x.changePct, 0);
      const eok = Math.round(num(x && x.value, 0) / 1e8);
      const name = s(x && x.name, 20);
      if (!name || pct >= 0 || eok < 300 || seen[name]) return;
      seen[name] = 1;
      outStocks.push({ name, pct, eok, theme: '대금 상위' });
    });
  }
  outStocks.sort((a, b) => b.eok - a.eok);
  return { in: inRows, outThemes, outStocks: outStocks.slice(0, 3) };
}

function infoSlotPct(ctx) {
  const m = String(ctx || '').match(/코스피\s*([\d,]+(?:\.\d+)?)\s*\(?\s*([+-]?[\d.]+)\s*%/);
  if (m) return { value: m[1], pct: Number(m[2]) };
  const k = String(ctx || '').match(/코스피\s*([+-]?[\d.]+)%/);
  return k ? { value: '', pct: Number(k[1]) } : null;
}

/** 실측 자료 → 인포그래픽 숫자 모델(이 값만 그림에 그린다) */
function infoBuildModel(d) {
  const brief = d.brief || null;
  const tabs = d.tabs || null;
  const flow = d.flow || null;
  const dart = d.dart || null;
  const full = d.density === 'full';   /* 상세형 — 테마 5개·시각 4개까지 담는다 */
  const now = foxNow();

  /* ① 지수 — latest-briefing 우선, 없으면 시간별 흐름 마지막 값 */
  let indices = arr(brief && brief.indices, 3)
    .map((x) => ({
      name: s(x && x.name, 12),
      value: s(x && x.value, 16),
      change: s(x && x.change, 16),
      pct: (() => {
        const m = String((x && x.change) || '').match(/([+-]?[\d.]+)\s*%/);
        return m ? Number(m[1]) : null;
      })(),
    }))
    .filter((x) => x.name && x.value);
  if (!indices.length) {
    const slots = arr(flow && flow.index_hourly_flow && flow.index_hourly_flow.slots, 40).filter((x) => x && (x.k || x.kp != null));
    const last = slots[slots.length - 1] || null;
    if (last) {
      indices = [
        { name: '코스피', value: last.k != null ? Number(last.k).toLocaleString('en-US', { minimumFractionDigits: 2 }) : '', change: last.kp != null ? (last.kp > 0 ? '+' : '') + last.kp + '%' : '', pct: num(last.kp, null) },
        { name: '코스닥', value: last.q != null ? Number(last.q).toLocaleString('en-US', { minimumFractionDigits: 2 }) : '', change: last.qp != null ? (last.qp > 0 ? '+' : '') + last.qp + '%' : '', pct: num(last.qp, null) },
      ].filter((x) => x.value);
    }
  }

  /* ② 시장 전체 수급 — 브리핑 본문(확정) → 시간별 흐름 마지막 값 순서 */
  const bTxt = [s(brief && brief.summaryLine, 400), s(brief && brief.bodyExcerpt, 9000)].join('\n');
  let supply = infoSupplyFromText(bTxt);
  let supplyBasis = infoSupplyBasis(brief, now);
  let supplyFrom = '브리핑 본문';
  if (!supply || (supply.foreign == null && supply.personal == null)) {
    const doneSlots = arr(flow && flow.slots, 30).filter((x) => x && x.supply && x.supply.kospi && (x.supply.kospi.foreign != null || x.supply.kospi.organ != null));
    const last = doneSlots[doneSlots.length - 1] || null;
    if (last) {
      supply = {
        foreign: num(last.supply.kospi.foreign, null),
        organ: num(last.supply.kospi.organ, null),
        personal: num(last.supply.kospi.personal, null),
        etc: null,
        futForeign: last.supply.fut ? num(last.supply.fut.foreign, null) : null,
      };
      supplyBasis = '장중 ' + s(last.supply.at || last.t, 8);
      supplyFrom = '시간별 흐름';
    }
  }
  if (!supply) {
    supply = { foreign: null, organ: null, personal: null, etc: null, futForeign: null };
    supplyBasis = '수급 미수신';
    supplyFrom = '없음';
  }
  const kosdaqSup = (() => {
    const doneSlots = arr(flow && flow.slots, 30).filter((x) => x && x.supply && x.supply.kosdaq && x.supply.kosdaq.foreign != null);
    const last = doneSlots[doneSlots.length - 1];
    return last ? { foreign: num(last.supply.kosdaq.foreign, null), organ: num(last.supply.kosdaq.organ, null), personal: num(last.supply.kosdaq.personal, null), at: s(last.supply.at || last.t, 8) } : null;
  })();

  /* ③ 주도 테마 — 대금(top4 합) 순 */
  const themesAll = infoThemeRows(tabs, 8);
  const themes = themesAll.slice(0, full ? 5 : 4);
  const rotation = infoRotationModel(themesAll, tabs);

  /* ③-b D형 — 긴급 이슈(자유 주제). 주제가 없으면 관제탑 뉴스에서 영향도가 가장 큰 이슈. */
  const issue = d.issueCtx
    ? infoIssueModel({ topic: d.issueCtx.topic, rss: d.issueCtx.rss, themesAll, rawThemes: arr(tabs && tabs.themes, 10), tabs })
    : null;

  /* ④ 3시각 흐름(C형) — 완료된 슬롯에서 처음·중간·마지막 */
  const done = arr(flow && flow.slots, 30).filter((x) => x && x.state === 'done' && s(x.ctx, 120));
  let timeline = [];
  if (done.length) {
    const pickIdx = done.length >= 4
      ? [0, Math.floor(done.length / 3), Math.floor((done.length * 2) / 3), done.length - 1]
      : done.length >= 3 ? [0, Math.floor(done.length / 2), done.length - 1] : done.map((_, i) => i);
    timeline = pickIdx.filter((v, i, a) => a.indexOf(v) === i).map((i) => {
      const x = done[i];
      const kp = infoSlotPct(x.ctx);
      const sup = (x.supply && x.supply.kospi) || {};
      return {
        t: s(x.t, 5) || s(x.measured, 5),
        kospiPct: kp ? kp.pct : null,
        kospi: kp ? kp.value : '',
        foreign: num(sup.foreign, null),
        organ: num(sup.organ, null),
        personal: num(sup.personal, null),
        lead: s(x.leadName, 20),
        leadPct: s(x.leadChg, 12),
      };
    });
  }

  /* ⑤ 시간외(NXT) — C형 */
  const am = (tabs && tabs.aftermarket) || null;
  const nxt = (tabs && tabs.nxtLeaders) || null;
  const after = {
    label: s(am && am.basisLabel, 30) || '',
    sessionLabel: s(am && am.sessionLabel, 60) || '',
    withAfter: num(am && am.withAfterCount, 0),
    universe: num(am && am.universe, 0),
    top: arr(am && am.byValue, 3).map((x) => ({
      name: s(x && x.name, 20),
      overPct: num(x && (x.overPct != null ? x.overPct : x.changePct), null),
      overValueText: s(x && (x.overValueText || x.valueNxtText), 20),
    })).filter((x) => x.name),
    nxtTop: arr(nxt && nxt.byPct, 3).map((x) => ({
      name: s(x && x.name, 20),
      pct: num(x && x.changePct, null),
      valueText: s(x && x.valueText, 14),
    })).filter((x) => x.name),
  };

  /* ⑥ 공시 — 위험 우선 */
  const dItems = arr(dart && dart.items, 40);
  const seenDisc = {};
  const disclosures = [];
  dItems
    .filter((x) => x && (x.kind === 'risk' || x.kind === 'watch'))
    .forEach((x) => {
      const name = s(x.corpName, 22);
      const what = infoReportShort(x.reportNm);
      const key = name + '|' + what;
      if (!name || seenDisc[key] || disclosures.length >= 4) return;
      seenDisc[key] = 1;
      disclosures.push({ name, what, kind: s(x.kind, 8) || 'risk' });
    });

  /* ⑦ 선물 — KIS 주간선물(주간) 우선 */
  const fk = (tabs && tabs.futuresKis) || null;
  const fday = (fk && fk.day) || null;
  const fnight = (fk && fk.night) || null;
  /* 체결이 있는 시세(실시간 우선) — 장전엔 주간 시세가 비어 있어 야간(CM)으로 넘어간다. */
  const fq = [fk && fk.primaryQuote, fday, fnight]
    .filter((x) => x && x.price != null)
    .sort((a, b) => Number(!!b.live) - Number(!!a.live))[0] || null;
  const futures = fq
    ? {
      value: Math.round(num(fq.price, 0) * 100) / 100, pct: Math.round(num(fq.changePct, 0) * 100) / 100,
      label: s((fk && fk.contract && fk.contract.label) || '코스피200 선물', 40),
      basis: infoNumOr(fq.basis, null),
      session: s(fq.badge, 24) || s(fk && fk.session && fk.session.label, 40) || '',
    }
    : null;
  /* 야간(CM) 선물 — 상세형 ①의 '야간선물' 줄. 정시 스냅샷에는 저장되지 않아 실시간·폴백에서만 채워진다. */
  const futuresNight = fnight && fnight.price != null && fnight !== fq
    ? {
      value: Math.round(num(fnight.price, 0) * 100) / 100, pct: Math.round(num(fnight.changePct, 0) * 100) / 100,
      label: '코스피200 선물 야간', basis: infoNumOr(fnight.basis, null), session: '야간(CM)',
    }
    : null;

  /* ⑧ 폭이(상승/하락 종목수) — '상승 N / 하락 M' 꼴로 또렷하게 적힌 브리핑 줄만 쓴다(추정 금지) */
  const breadth = (() => {
    const hit = infoFlatEok(bTxt).match(/상승\s*(\d{1,4})\s*(?:종목)?[^\d\n]{0,4}\/?\s*하락\s*(\d{1,4})/);
    return hit ? { up: Number(hit[1]), down: Number(hit[2]) } : null;
  })();

  const sources = [];
  if (brief) sources.push({ label: '정시 브리핑', asOf: s(brief.updatedAt, 40) });
  if (flow) sources.push({ label: '시간별 흐름', asOf: s(flow.updated, 10) });
  if (tabs) sources.push({ label: '관제탑 실시간(테마·수급·시간외)', asOf: s(tabs.generatedAtKst, 20) });
  if (dart) sources.push({ label: 'DART 공시', asOf: s(dart.generatedAtKst, 20) });
  if (fk) sources.push({ label: 'KIS 주간선물', asOf: s(fk.generatedAtKst, 20) });
  const errors = [];
  if (!brief) errors.push('정시 브리핑(latest-briefing.json) 응답 없음');
  if (!tabs) errors.push('tabs-live 응답 없음');
  if (!flow) errors.push('시간별 흐름(flow_timeline_today.json) 응답 없음');
  if (!dart) errors.push('DART 공시 응답 없음');

  return {
    asOfLabel: now.label,
    dateKo: now.dateKo,
    sessionLabel: s(tabs && tabs.sessionLabel, 40),
    indices,
    supply: { ...supply, basis: supplyBasis, from: supplyFrom },
    kosdaqSupply: kosdaqSup,
    futures,
    futuresNight,
    themes,
    rotation,
    timeline,
    after,
    disclosures,
    breadth,
    dartAsOf: s(dart && dart.generatedAtKst, 20),
    issue,
    sources,
    errors,
  };
}

/* ------------------------------ 정시 스냅샷 · 실시간 모델 ------------------------------ */

/** '2026-12-03' → '2026년 12월 3일(목)' (KST 달력 기준, 서버 TZ 무관) */
function infoDateKo(ymd) {
  const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const w = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  const key = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][w] || '';
  return m[1] + '년 ' + Number(m[2]) + '월 ' + Number(m[3]) + '일(' + (LB_WEEKDAY_KO[key] || '') + ')';
}

/**
 * 인포그램 정시 스냅샷(infogram_slots_today.json 의 slots[key]) → 그림 모델.
 * 숫자는 스냅샷에 적힌 값만 옮긴다 — 지금 시세로 새로 채우지 않는다(그게 '정시 고정'의 뜻).
 */
function infoModelFromSlot(sd) {
  const themes = arr(sd && sd.themes, 8).map((t) => ({
    name: s(t && t.name, 30),
    pct: num(t && t.pct, 0),
    pctBasis: s(t && t.pctBasis, 14) || '평균',
    valueEok: num(t && t.valueEok, 0),
    rise: num(t && t.rise, 0),
    fall: num(t && t.fall, 0),
    count: num(t && t.count, 0),
    leader: s(t && t.leader, 24),
    leaderPct: infoNumOr(t && t.leaderPct, null),
    stocks: arr(t && t.stocks, 6)
      .map((x) => ({ name: s(x && x.name, 24), pct: num(x && x.pct, 0), eok: num(x && x.eok, 0) }))
      .filter((x) => x.name),
  })).filter((t) => t.name);
  const indices = arr(sd && sd.indices, 4)
    .map((x) => ({
      name: s(x && x.name, 12), value: s(x && x.value, 16), change: s(x && x.change, 16), pct: infoNumOr(x && x.pct, null),
      prevClose: infoNumOr(x && x.prevClose, null), open: infoNumOr(x && x.open, null),
      high: infoNumOr(x && x.high, null), low: infoNumOr(x && x.low, null),
      valueText: s(x && x.valueText, 20), breadth: (x && x.breadth) || null,
    }))
    .filter((x) => x.name && x.value);
  const sup = (sd && sd.supply) || {};
  const fut = sd && sd.futures;
  const measured = s(sd && sd.measuredAt, 6);
  const date = s(sd && sd.date, 12);
  return {
    asOfLabel: (date ? date + ' ' : '') + measured + ' KST',
    dateKo: infoDateKo(date),
    sessionLabel: s(sd && sd.sessionLabel, 60),
    indices,
    supply: {
      foreign: infoNumOr(sup.foreign, null), organ: infoNumOr(sup.organ, null), personal: infoNumOr(sup.personal, null),
      etc: infoNumOr(sup.etc, null), futForeign: infoNumOr(sup.futForeign, null),
      basis: s(sup.basis, 24) || (measured ? measured + ' 기준' : ''),
      from: s(sup.from, 20) || '정시 스냅샷',
    },
    kosdaqSupply: (sd && sd.kosdaqSupply) || null,
    futures: fut && fut.value != null
      ? {
        value: infoNumOr(fut.value, null), pct: infoNumOr(fut.pct, null), label: s(fut.label, 40),
        basis: infoNumOr(fut.basis, null), session: s(fut.session, 40), asOf: s(fut.asOf, 12),
      }
      : null,
    futuresNight: null,
    themes,
    rotation: infoRotationModel(themes, null),
    timeline: arr(sd && sd.timeline, 6).map((x) => ({
      t: s(x && x.t, 6), kospi: s(x && x.kospi, 14), kospiPct: infoNumOr(x && x.kospiPct, null),
      foreign: infoNumOr(x && x.foreign, null), organ: infoNumOr(x && x.organ, null), personal: infoNumOr(x && x.personal, null),
      lead: s(x && x.lead, 20), leadPct: s(x && x.leadPct, 12),
    })).filter((x) => x.t),
    after: (sd && sd.after) || { label: '', sessionLabel: '', withAfter: 0, universe: 0, top: [], nxtTop: [] },
    disclosures: arr(sd && sd.disclosures, 4).map((x) => ({ name: s(x && x.name, 22), what: s(x && x.what, 26), kind: s(x && x.kind, 8) })),
    breadth: (sd && sd.breadth) || null,
    dartAsOf: s(sd && sd.dartAsOf, 20),
    issue: null,
    sources: arr(sd && sd.sources, 6).map((x) => ({ label: s(x && x.label, 40), asOf: s(x && x.asOf, 24) })),
    errors: [],
    snapshot: { used: true, slot: s(sd && sd.slot, 8), measuredAt: measured, date, expectedAt: s(sd && sd.expected, 8) },
  };
}

/** stock-live 지수 → 그림 지수 행(코스피·코스닥). */
function infoLiveIndices(stock) {
  return arr(stock && stock.indices, 4)
    .map((x) => ({
      name: s(x && x.name, 12),
      value: x && x.price != null ? Number(x.price).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '',
      change: x && x.change != null ? (Number(x.change) > 0 ? '+' : '') + Number(x.change).toFixed(2) + 'p' : '',
      pct: infoNumOr(x && x.changePct, null),
    }))
    .filter((x) => x.name && x.value);
}

/**
 * 🔴 실시간 시황 — tabs-live·stock-live 의 '지금' 값을 1순위로 올리고,
 * 직전 완료 슬롯(또는 최신 브리핑) 대비 변화량을 붙인다.
 */
function infoLiveModel(model, stock, flow, brief, now) {
  const idx = infoLiveIndices(stock);
  if (idx.length) model.indices = idx;
  const ifs = (stock && stock.indexFlowSupply) || null;
  const ks = (ifs && ifs.kospi) || null;
  if (ks && (ks.foreign != null || ks.organ != null)) {
    model.supply = {
      foreign: infoNumOr(ks.foreign, null),
      organ: infoNumOr(ks.organ, null),
      personal: infoNumOr(ks.personal, null),
      etc: null,
      futForeign: ifs && ifs.fut ? infoNumOr(ifs.fut.foreign, null) : infoNumOr(model.supply && model.supply.futForeign, null),
      basis: ifs && ifs.stale ? ('전일 확정 ' + s(ifs.date, 12)) : ('장중 집계 ' + (s(ifs && ifs.at, 8) || now.hhmm)),
      from: '관제탑 실시간',
    };
    const qs = ifs && ifs.kosdaq;
    if (qs && (qs.foreign != null || qs.organ != null)) {
      model.kosdaqSupply = {
        foreign: infoNumOr(qs.foreign, null), organ: infoNumOr(qs.organ, null), personal: infoNumOr(qs.personal, null),
        at: s(ifs && ifs.at, 8) || now.hhmm,
      };
    }
  }
  if (stock && stock.indices) {
    model.sources = (model.sources || []).filter((x) => x && x.label !== '정시 브리핑');
  }
  model.delta = infoLiveDelta(model, flow, brief, now);
  model.dateKo = now.dateKo;
  model.asOfLabel = now.label;
  return model;
}

/** 직전 완료 슬롯(또는 최신 브리핑) 대비 코스피·외인 수급·주도 테마 변화. */
function infoLiveDelta(model, flow, brief, now) {
  const slots = arr(flow && flow.slots, 40).filter((x) => x && x.state === 'done' && s(x.ctx, 160));
  const prev = slots[slots.length - 1] || null;
  const cur = model.indices[0] || null;
  const top = model.themes[0] || null;
  const out = {
    from: '', prevLabel: '',
    kospiPctPrev: null, kospiPctNow: cur ? cur.pct : null, dPct: null,
    foreignPrev: null, foreignNow: infoNumOr(model.supply && model.supply.foreign, null), dForeign: null,
    themePrev: '', themeNow: top ? top.name : '', themePrevPct: null, themeNowPct: top ? top.pct : null,
    slotDiffForeign: null, measured: now.hhmm,
  };
  if (prev) {
    const pk = infoSlotPct(prev.ctx);
    const sup = (prev.supply && prev.supply.kospi) || {};
    const fl = s(flow && flow.date, 12);
    const dayTag = fl && fl !== now.ymd ? fl.slice(5).replace('-', '/') + ' ' : '';
    const pth = arr(prev.themes, 3)[0] || null;
    out.from = 'flow';
    out.prevLabel = dayTag + (s(prev.t, 6) || '') + (s(prev.measured, 6) && s(prev.measured, 6) !== s(prev.t, 6) ? '(' + s(prev.measured, 6) + ' 측정)' : '') + ' 슬롯';
    out.kospiPctPrev = pk ? pk.pct : null;
    out.foreignPrev = infoNumOr(sup.foreign, null);
    out.themePrev = s(pth && pth.name, 26) || s(prev.leadName, 24);
    out.themePrevPct = pth ? infoNumOr(pth.chg, null) : null;
    out.prevDate = fl;
    if (prev.supply && prev.supply.diff && prev.supply.diff.kospi) out.slotDiffForeign = infoNumOr(prev.supply.diff.kospi.foreign, null);
  } else if (brief) {
    const bi = arr(brief.indices, 3)[0] || null;
    const m = String((bi && bi.change) || '').match(/([+-]?[\d.]+)\s*%/);
    out.from = 'brief';
    out.prevLabel = (s(brief.dateLabel, 20) || '') + ' ' + (s(brief.slotAt, 8) || '') + ' 브리핑';
    out.kospiPctPrev = m ? Number(m[1]) : null;
    const sup = infoSupplyFromText([s(brief.summaryLine, 400), s(brief.bodyExcerpt, 9000)].join('\n'));
    out.foreignPrev = sup ? infoNumOr(sup.foreign, null) : null;
    const bt = s(brief.summaryLine, 200).match(/대금\s*1위\s*(?:테마\s*)?([^·,\n]{2,20})/);
    out.themePrev = bt ? bt[1].trim() : '';
  }
  if (out.kospiPctPrev != null && out.kospiPctNow != null) {
    out.dPct = Math.round((out.kospiPctNow - out.kospiPctPrev) * 100) / 100;
  }
  if (out.foreignPrev != null && out.foreignNow != null) {
    out.dForeign = out.foreignNow - out.foreignPrev;
  }
  out.text = infoDeltaText(out);
  return (out.from ? out : null);
}

/** 직전 슬롯 대비를 사람이 읽는 한 줄로 — 숫자는 실측 그대로. */
function infoDeltaText(d) {
  if (!d) return '';
  const bits = [];
  if (d.kospiPctPrev != null && d.kospiPctNow != null) {
    const dd = d.dPct != null ? (d.dPct > 0 ? '+' : '') + d.dPct.toFixed(2) + '%p' : '';
    bits.push('코스피 ' + Number(d.kospiPctPrev).toFixed(2) + '%→' + Number(d.kospiPctNow).toFixed(2) + '%' + (dd ? ' (' + dd + ')' : ''));
  }
  if (d.foreignPrev != null && d.foreignNow != null) {
    bits.push('외인 ' + infoEokKo(d.foreignPrev) + '→' + infoEokKo(d.foreignNow) + (d.dForeign != null ? ' (' + infoEokKo(d.dForeign) + ')' : ''));
  }
  if (d.themePrev && d.themeNow && d.themePrev !== d.themeNow) bits.push('주도 테마 ' + d.themePrev + '→' + d.themeNow);
  else if (d.themeNow && d.themePrev === d.themeNow) bits.push('주도 테마 ' + d.themeNow + ' 유지');
  return bits.join(' · ');
}

/* ------------------------------ 규칙 문구(제미나이 없이도) ------------------------------ */

function infoEokKo(v) {
  const n = num(v, null);
  if (n == null) return '—';
  const a = Math.abs(n);
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  if (a >= 10000) return sign + (Math.round(a / 100) / 100).toFixed(2).replace(/\.00$/, '') + '조';
  return sign + Math.round(a).toLocaleString('en-US') + '억';
}

function infoSideLine(sup) {
  const buy = [];
  const sell = [];
  if (num(sup.foreign, 0) > 0) buy.push('외인 ' + infoEokKo(sup.foreign));
  if (num(sup.etc, 0) > 0) buy.push('자사주 ' + infoEokKo(sup.etc));
  if (num(sup.foreign, 0) < 0) sell.push('외인 ' + infoEokKo(sup.foreign));
  if (num(sup.organ, 0) < 0) sell.push('기관 ' + infoEokKo(sup.organ));
  if (num(sup.personal, 0) < 0) sell.push('개인 ' + infoEokKo(sup.personal));
  if (num(sup.organ, 0) > 0) buy.push('기관 ' + infoEokKo(sup.organ));
  if (num(sup.personal, 0) > 0) buy.push('개인 ' + infoEokKo(sup.personal));
  if (!buy.length && !sell.length) return '수급 주체가 반대로 갈린 날';
  return '사는 쪽 ' + (buy.join('·') || '없음') + ' / 파는 쪽 ' + (sell.join('·') || '없음');
}

function infoTitle(model, slotKey) {
  const idx = model.indices[0] || null;
  const slot = INFO_SLOTS[slotKey] || INFO_SLOTS.lunch;
  if (!idx) return slot.title;
  const pct = idx.pct != null ? (idx.pct > 0 ? '▲' : idx.pct < 0 ? '▼' : '·') + Math.abs(idx.pct).toFixed(2) + '%' : '';
  return idx.name + ' ' + pct + ' — ' + slot.label;
}

/* ------------------------------ 📐 상세형(full) 보조 ------------------------------ */

/** 코스피 현재가 → 시나리오 기준선(위 돌파 / 아래 이탈). 그림과 프롬프트가 같은 숫자를 쓴다. */
function infoLevels(model) {
  const idx = (model && model.indices && model.indices[0]) || null;
  const n = idx ? Number(String(idx.value || '').replace(/,/g, '')) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  const step = Math.max(1, Math.round(n * 0.004));
  return { 현재: Math.round(n), 위돌파: Math.round(n + step), 아래이탈: Math.round(n - step), 폭: step };
}

/** 시간별 흐름 → 사람이 읽는 3~4줄(+ 처음→마지막 변화 1줄). 실측 값만 옮긴다.
 *   0억·빈칸은 '아직 집계 전'이라 문장에 쓰지 않는다(08:50 외인 0억 같은 오해 방지). */
function infoFlowLines(model) {
  const tl = arr(model && model.timeline, 6).filter((x) => x && x.t);
  const has = (v) => v != null && Math.abs(Number(v)) >= 1;
  const usable = tl.filter((x) => x.kospiPct != null || has(x.foreign) || has(x.organ));
  const out = [];
  tl.forEach((x) => {
    const bits = [];
    if (x.kospiPct != null) bits.push('코스피 ' + (x.kospiPct > 0 ? '+' : '') + Number(x.kospiPct).toFixed(2) + '%');
    if (has(x.foreign)) bits.push('외인 ' + infoEokKo(x.foreign));
    if (has(x.organ)) bits.push('기관 ' + infoEokKo(x.organ));
    if (x.lead) bits.push('대장 ' + x.lead + (x.leadPct ? ' ' + x.leadPct : ''));
    if (bits.length) out.push(x.t + ' — ' + bits.join(' · '));
  });
  if (usable.length >= 2) {
    const a = usable[0];
    const b = usable[usable.length - 1];
    const bits = [];
    if (a.kospiPct != null && b.kospiPct != null) {
      const d = Math.round((b.kospiPct - a.kospiPct) * 100) / 100;
      bits.push('코스피 ' + (d > 0 ? '+' : '') + d.toFixed(2) + '%p');
    }
    if (has(a.foreign) && has(b.foreign)) bits.push('외인 ' + infoEokKo(b.foreign - a.foreign));
    if (bits.length) out.push(a.t + '→' + b.t + ' — ' + bits.join(' · '));
  }
  return out.slice(0, 5);
}

/** 스냅샷·폴백 모델의 '직전 대비' — 마지막 시간별 집계 시각 vs 지금(이 슬롯) 값. */
function infoFullDelta(model) {
  const has = (v) => v != null && Math.abs(Number(v)) >= 1;
  const tl = arr(model && model.timeline, 6).filter((x) => x && x.t && (x.kospiPct != null || has(x.foreign)));
  if (!tl.length) return null;
  const prev = tl[tl.length - 1];
  const measured = s(model && model.snapshot && model.snapshot.measuredAt, 6);
  if (measured && s(prev.t, 6) === measured) return null;   /* 같은 시각끼리 비교하지 않는다 */
  const idx = (model.indices && model.indices[0]) || null;
  const sup = model.supply || {};
  const out = {
    from: 'timeline', prevLabel: s(prev.t, 6) + ' 집계',
    kospiPctPrev: infoNumOr(prev.kospiPct, null), kospiPctNow: idx ? infoNumOr(idx.pct, null) : null, dPct: null,
    foreignPrev: infoNumOr(prev.foreign, null), foreignNow: infoNumOr(sup.foreign, null), dForeign: null,
    themePrev: '', themeNow: (model.themes[0] || {}).name || '', themePrevPct: null,
    themeNowPct: model.themes[0] ? model.themes[0].pct : null, slotDiffForeign: null, measured: s(model.asOfLabel, 30),
  };
  if (out.kospiPctPrev != null && out.kospiPctNow != null) out.dPct = Math.round((out.kospiPctNow - out.kospiPctPrev) * 100) / 100;
  if (out.foreignPrev != null && out.foreignNow != null) out.dForeign = out.foreignNow - out.foreignPrev;
  out.text = infoDeltaText(out);
  return out;
}

function infoRuleText(model, slotKey, density) {
  const th = model.themes;
  const top = th[0] || null;
  const sup = model.supply || {};
  const idx = model.indices[0] || null;
  const full = density === 'full';
  const pct = idx && idx.pct != null ? (idx.pct > 0 ? '+' : '') + idx.pct.toFixed(2) + '%' : '';
  const text = {
    bannerTitle: infoTitle(model, slotKey),
    bannerLine: (idx ? idx.name + ' ' + idx.value + (pct ? ' (' + pct + ')' : '') + '. ' : '') + (top ? '대금 1위 테마는 ' + top.name + ' (' + (top.pct > 0 ? '+' : '') + top.pct + '%). ' : '') + (sup.foreign != null ? '외인 현물 ' + infoEokKo(sup.foreign) + (sup.futForeign != null ? ' · 선물 ' + infoEokKo(sup.futForeign) : '') : ''),
    themes: th.map((t) => ({ name: t.name, line: t.rise + '종목 상승 / ' + t.fall + '종목 하락 · 대금 ' + t.valueEok.toLocaleString('en-US') + '억' })),
    rotationLine: (model.rotation.in[0] ? '받는 쪽 ' + model.rotation.in.map((x) => x.name).join('·') : '') + (model.rotation.outStocks.length ? ' / 빠지는 쪽 ' + model.rotation.outStocks.map((x) => x.name).join('·') : ''),
    dos: [
      '외인·기관이 같이 사는 테마만 본다',
      '대금 300억 넘는 대장주만 후보로',
      '눌림은 분할, 추격은 쉬기',
    ],
    donts: [
      '상한가 다음 날 시초 추격 매수',
      '대금 마른 테마 막판 추격',
      '손실 종목 물타기',
    ],
    signals: model.rotation.outStocks.slice(0, 2).map((x) => ({
      title: x.name + ' ' + (x.pct > 0 ? '+' : '') + x.pct + '%',
      body: '대금 ' + x.eok.toLocaleString('en-US') + '억 · ' + x.theme + '에서 빠지는 쪽',
    })),
    flow: infoFlowLines(model),
    scenarios: full ? infoRuleScenarios(model) : [],
    note: [
      top ? '대금 1위 ' + top.name + ' — 구성 ' + top.count + '종목 중 ' + top.rise + '종목 상승' : '주도 테마 대금 집계를 받지 못했습니다',
      sup.foreign != null ? '외인 현물 ' + infoEokKo(sup.foreign) + ' · 기관 ' + infoEokKo(sup.organ) + ' · 개인 ' + infoEokKo(sup.personal) : '수급 확정치를 받지 못했습니다',
      '숫자는 관제탑 실측 · 이 시각 기준입니다',
    ],
    source: 'rule',
  };
  return text;
}

/* ------------------------------ 제미나이 프롬프트 ------------------------------ */

function infoPrompt(model, slotKey, density) {
  const slot = INFO_SLOTS[slotKey] || INFO_SLOTS.lunch;
  const isA = slot.type === 'A';
  const isC = slot.type === 'C';
  const full = density === 'full';
  const facts = {
    기준시각: model.asOfLabel,
    시간대: slot.label,
    지수: model.indices,
    시장수급: model.supply,
    선물: model.futures,
    야간선물: model.futuresNight,
    주도테마: model.themes.map((t) => ({
      이름: t.name, 상위4평균등락률: t.pct, 대금억: t.valueEok, 상승종목: t.rise, 하락종목: t.fall,
      대장: t.leader, 대장등락률: t.leaderPct,
    })),
    머니무브: {
      받는쪽: model.rotation.in, 빠지는테마: model.rotation.outThemes, 빠지는종목: model.rotation.outStocks,
    },
    시간별흐름: model.timeline,
    시간외: model.after,
    공시: model.disclosures,
    상승하락종목수: model.breadth,
  };
  if (model.levels) facts['기준선'] = model.levels;
  if (model.delta) facts['직전슬롯대비'] = (model.delta.prevLabel || '직전 슬롯') + ' — ' + (model.delta.text || '');
  const shape = isA
    ? 'scenarios: 정확히 3개 — 위(상방)·옆(박스)·아래(하방). 각각 조건(cond)과 대응(act).'
    : isC
      ? 'signals: 2~3개 — 내일 아침 전환 신호(제목 title + 설명 body).'
      : 'signals: 2~3개 — 오늘 남은 시간의 전환 신호(제목 title + 설명 body).';
  return {
    system:
      '너는 폭스시그널의 시황 편집자다. 아래 [실측자료] 만 근거로 인포그래픽에 들어갈 짧은 문구를 쓴다.\n' +
      '규칙:\n' +
      '1) [실측자료] 에 있는 숫자·종목명·테마명만 쓴다. 없는 숫자·비율·가격·종목·날짜를 절대 만들지 않는다. 숫자를 새로 계산해 더하거나 빼지 않는다.\n' +
      '2) 단정하지 않는다. "~로 보입니다 / ~이 배경으로 보입니다" 로 쓴다. 매수·매도 권유, 목표가, 수익 보장은 쓰지 않는다.\n' +
      '3) "만쥬" 라는 단어를 쓰지 않는다.\n' +
      '4) 한국어, 짧은 문장. 문장부호는 마침표만. 이모지 금지.\n' +
      '5) bannerTitle 은 20자 이내, bannerLine 은 2문장 이내(70자 이내), 테마 line 은 각 34자 이내, dos/donts 는 각 24자 이내 3개, note 는 3줄 각 56자 이내.\n' +
      '6) 자료에 없는 항목은 비워 두고 억지로 채우지 않는다.\n' +
      '7) 자료의 키 이름(상위4평균등락률·대금억·빠지는종목 같은 말)을 그대로 옮겨 쓰지 않는다. 사람이 읽는 자연스러운 한국어로 쓴다.\n' +
      '8) dos·donts 는 오늘 매매 행동에 관한 것만 쓴다. "목표가를 쓰지 않는다" 같은 작성 규칙·메타 문장은 금지. 종목명은 dos·donts 각각 최대 1개까지만 쓰고 나머지는 행동 유형(추격·물타기·분할 등)으로 쓴다.\n' +
      '9) 등락률은 반드시 % 기호로 쓴다. "퍼센트"·"프로"라는 말은 쓰지 않는다.\n' +
      (full
        ? '10) 분량은 상세형이다. themes 는 주도테마 3~5개 각각 한 줄(성격과 자금 이유), line 은 44자 이내로 대장 종목·등락률·상승/하락 종목수·대금 중 2개 이상을 넣는다.\n' +
          '11) flow 는 시간별흐름의 각 시각을 1줄씩(최대 4줄) + 처음→마지막 변화 1줄. 시각·수치·대장 이름은 자료에 있는 값만 쓰고, 각 줄 52자 이내.\n' +
          '12) scenarios 는 정확히 3개 — 돌파 시 / 박스권 시 / 이탈 시. 조건(cond)의 기준선 숫자는 자료의 [기준선] 값만 쓰고 새 숫자를 만들지 않는다. 대응(act)은 행동만, 각 40자 이내.\n' +
          '13) 수급·지수·테마가 왜 그렇게 움직였는지 근거를 1문장 더 붙여도 되지만, 자료에 없는 원인·뉴스는 만들지 않는다.'
        : ''),
    user:
      '[실측자료]\n' + JSON.stringify(facts) +
      '\n\n위 자료로 아래 JSON 을 써라.\n' +
      '· bannerTitle: 오늘 이 시간대를 한 줄로 요약한 제목(숫자 1개까지).\n' +
      '· bannerLine: 그 제목을 뒷받침하는 1~2문장. 지수·수급·테마 중 자료에 있는 값만.\n' +
      (model.delta ? '· note 첫 줄: 직전슬롯대비 줄(코스피 %p 변화·외인 금액 변화·주도 테마 이동)을 자료에 적힌 그대로 1줄로.\n' : '') +
      '· themes: 주도테마 각각에 대해 왜 돈이 몰렸는지(또는 몰리지 않는지) 이유 1줄. 대장 종목명과 등락률, 상승/하락 종목수, 대금 중 2개 이상을 넣어 ' + (full ? '44' : '34') + '자 안으로. 예: "KBI메탈 +29.85% · 7종목 중 7개 상승"\n' +
      (full ? '· flow: 시간별흐름을 시간 순서로 3~4줄(예: "12:20 외인 +188억 · 기관 +8,564억으로 지수 밀어 올림") + 처음→마지막 변화 1줄. 자료에 있는 시각·수치만.\n' : '') +
      '· rotationLine: 받는 쪽 → 빠지는 쪽을 한 줄로.\n' +
      '· dos: 지금 해도 되는 행동 3개(관찰·확인 중심).\n' +
      '· donts: 지금 하지 말아야 할 행동 3개.\n' +
      '· ' + (full
        ? 'scenarios: 정확히 3개 — 돌파 시 / 박스권 시 / 이탈 시. cond 에는 [기준선] 숫자를 그대로 넣고, act 는 대응 행동만 40자 이내로.\n'
        : shape) + '\n' +
      '· note: 폭스 증시노트 3줄 — 오늘 숫자가 말하는 것과 내일 확인할 것.\n',
    temperature: 0.35,
    maxTokens: full ? 2600 : 1500,
    schema: {
      type: 'object',
      properties: {
        bannerTitle: { type: 'string' },
        bannerLine: { type: 'string' },
        themes: {
          type: 'array',
          items: {
            type: 'object',
            properties: { name: { type: 'string' }, line: { type: 'string' } },
            required: ['name', 'line'],
          },
        },
        rotationLine: { type: 'string' },
        flow: { type: 'array', items: { type: 'string' } },
        dos: { type: 'array', items: { type: 'string' } },
        donts: { type: 'array', items: { type: 'string' } },
        signals: {
          type: 'array',
          items: {
            type: 'object',
            properties: { title: { type: 'string' }, body: { type: 'string' } },
            required: ['title', 'body'],
          },
        },
        scenarios: {
          type: 'array',
          items: {
            type: 'object',
            properties: { label: { type: 'string' }, cond: { type: 'string' }, act: { type: 'string' } },
            required: ['label', 'cond', 'act'],
          },
        },
        note: { type: 'array', items: { type: 'string' } },
      },
      required: ['bannerTitle', 'bannerLine', 'themes', 'dos', 'donts', 'note'],
    },
  };
}

/** 공시 보고서명을 카드 한 줄에 맞게 줄인다 — '소송등의판결ㆍ결정(일정금액이상의청구)' → '소송등의 판결·결정' */
function infoReportShort(raw) {
  let t = String(raw || '').replace(/[ㆍ]/g, '·').replace(/\s+/g, ' ').trim();
  const cut = t.indexOf('(');
  if (cut > 3) t = t.slice(0, cut).trim();
  t = t.replace(/(등의)(?=[가-힣])/g, '등의 ');
  return s(t, 26);
}

/** 모델 안의 모든 숫자를 모은다(문자열 안 숫자 포함). */
function infoNumPool(v, out) {
  if (v == null) return out;
  if (typeof v === 'number') { if (Number.isFinite(v)) out.push(v); return out; }
  if (typeof v === 'string') {
    const re = /-?\d+(?:\.\d+)?/g;
    const t = v.replace(/,/g, '');
    let m;
    while ((m = re.exec(t))) { const n = Number(m[0]); if (Number.isFinite(n)) out.push(n); }
    return out;
  }
  if (Array.isArray(v)) { v.forEach((x) => infoNumPool(x, out)); return out; }
  if (typeof v === 'object') { Object.keys(v).forEach((k) => { infoNumPool(k, out); infoNumPool(v[k], out); }); }
  return out;
}

/** 문구에 나온 수치가 실측 모델에 실제로 있는 값인지 '값'으로 대조한다. */
function infoAudit(text, model) {
  const pool = infoNumPool(model, []);
  const flatJson = JSON.stringify(model || {}).replace(/,/g, '');
  const re = /(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(%|억|조|원|건|종목|개|배|p)?/g;
  const seen = {};
  const unsupported = [];
  let total = 0;
  let m;
  const t = String(text || '');
  while ((m = re.exec(t))) {
    const raw = m[1];
    const unit = m[2] || '';
    const val = Number(raw.replace(/,/g, ''));
    if (!Number.isFinite(val)) continue;
    if (!unit && raw.indexOf(',') < 0 && raw.indexOf('.') < 0 && val < 10) continue;   /* 1~9 의 맨숫자는 대조 제외 */
    const key = raw + unit;
    if (seen[key]) continue;
    seen[key] = 1;
    total += 1;
    /* 반올림 표기(5,340.02 → 5,340)도 실측값으로 본다 — 0.02% 안쪽 반올림만 허용 */
    const ok = pool.some((p) => Math.abs(p - val) <= Math.max(0.0051, Math.abs(p) * 0.0002)) || flatJson.indexOf(raw.replace(/,/g, '')) > -1;
    if (!ok && unsupported.length < 8) unsupported.push(raw + unit);
  }
  return { total, supported: total - unsupported.length, unsupported };
}

/** 만쥬 금지어·빈 값을 걷어내고 길이를 자른다. */
function infoClean(v, max) {
  let t = String(v == null ? '' : v).replace(/만쥬/g, '폭스시그널 4대 기준');
  /* '29.85퍼센트' · '30프로' → '29.85%' (모델이 말로 쓴 단위를 기호로 되돌린다) */
  t = t.replace(/(\d)\s*퍼센트/g, '$1%').replace(/(\d)\s*프로(?!그램|젝트|세스|필|토)/g, '$1%').replace(/\s*%\s*/g, '% ');
  /* 9535억 → 9,535억 (값은 그대로, 표기만) */
  t = t.replace(/(\d{4,})(?=\s*(?:억|원))/g, (m) => Number(m).toLocaleString('en-US'));
  /* 자료 키 이름이 문장에 새어 나오는 경우(규칙 7 위반) — 사람 말로 바꾼다 */
  t = t.replace(/상위\s*4\s*평균\s*등락률/g, '상위 4종목 평균').replace(/대금\s*억/g, '거래대금');
  return s(t.replace(/\s+/g, ' ').trim(), max);
}

/** A형 시나리오 배지 라벨 — 위/옆/아래 세 글자로 고정(모델이 '상방·박스·하방'으로 흔들어도). */
function infoScenarioLabel(raw) {
  const t = String(raw || '').trim();
  if (/상|위|강세|돌파|up/i.test(t)) return '위';
  if (/하|아래|약세|이탈|down/i.test(t)) return '아래';
  if (/박|횡|보합|중립|옆|side/i.test(t)) return '옆';
  return t.slice(0, 2) || '시나리오';
}

function infoNormText(parsed, model, slotKey, density) {
  const d = parsed && typeof parsed === 'object' ? parsed : {};
  const full = density === 'full';
  const base = infoRuleText(model, slotKey, density);
  const themes = arr(d.themes, 6)
    .map((x) => ({ name: infoClean(x && x.name, 30), line: infoClean(x && x.line, full ? 120 : 90) }))
    .filter((x) => x.name && x.line);
  const merged = model.themes.map((t) => {
    const hit = themes.find((x) => x.name && (x.name === t.name || t.name.indexOf(x.name) > -1 || x.name.indexOf(t.name) > -1));
    return { name: t.name, line: hit ? hit.line : (base.themes.find((b) => b.name === t.name) || {}).line || '' };
  });
  const sig = arr(d.signals, 4)
    .map((x) => ({ title: infoClean(x && x.title, 40), body: infoClean(x && x.body, 110) }))
    .filter((x) => x.title && x.body);
  const scn = arr(d.scenarios, 4)
    .map((x) => ({ label: infoScenarioLabel(x && x.label), cond: infoClean(x && x.cond, 90), act: infoClean(x && x.act, 90) }))
    .filter((x) => x.cond && x.act);
  const flow = arr(d.flow, 6).map((x) => infoClean(x, 110)).filter(Boolean).slice(0, 5);
  return {
    bannerTitle: infoClean(d.bannerTitle, 44) || base.bannerTitle,
    bannerLine: infoClean(d.bannerLine, 150) || base.bannerLine,
    themes: merged,
    rotationLine: infoClean(d.rotationLine, 110) || base.rotationLine,
    dos: (arr(d.dos, 4).map((x) => infoClean(x, 40)).filter(Boolean)).slice(0, 3).length
      ? arr(d.dos, 4).map((x) => infoClean(x, 40)).filter(Boolean).slice(0, 3)
      : base.dos,
    donts: (arr(d.donts, 4).map((x) => infoClean(x, 40)).filter(Boolean)).slice(0, 3).length
      ? arr(d.donts, 4).map((x) => infoClean(x, 40)).filter(Boolean).slice(0, 3)
      : base.donts,
    signals: sig.length >= 2 ? sig.slice(0, 3) : (base.signals.length ? base.signals.slice(0, 3) : sig),
    flow: (full && flow.length >= 2) ? flow : (base.flow || []),
    scenarios: full
      ? (scn.length >= 2 ? scn.slice(0, 3) : (base.scenarios || []))
      : (scn.length ? scn.slice(0, 3) : base.scenarios),
    note: (arr(d.note, 4).map((x) => infoClean(x, 90)).filter(Boolean)).slice(0, 3).length
      ? arr(d.note, 4).map((x) => infoClean(x, 90)).filter(Boolean).slice(0, 3)
      : base.note,
    source: 'gemini',
  };
}

/**
 * 검증(infoAudit)에서 '실측에 없는 수치'로 잡힌 문장은 규칙 문구(실측 기반)로 갈아 끼운다.
 * 경고 칩만 띄우면 그림 안에는 틀린 숫자가 그대로 남기 때문에, 그 문장만 되돌린다.
 */
function infoRepairText(text, base, bad) {
  if (!text || !bad || !bad.length) return text;
  const has = (v) => {
    const t = String(v == null ? '' : v);
    return bad.some((b) => t.indexOf(b) > -1);
  };
  const out = Object.assign({}, text);
  const swap = (v, alt) => (has(v) ? (alt || '') : v);
  out.bannerLine = swap(text.bannerLine, base.bannerLine);
  out.bannerTitle = swap(text.bannerTitle, base.bannerTitle);
  out.rotationLine = swap(text.rotationLine, base.rotationLine);
  const lineList = (cur, alt) => {
    const rows = (cur || []).map((v, i) => swap(v, (alt || [])[i]));
    const kept = rows.filter(Boolean);
    return kept.length ? kept : (alt || []);
  };
  out.note = lineList(text.note, base.note);
  out.flow = lineList(text.flow, base.flow);
  out.dos = lineList(text.dos, base.dos);
  out.donts = lineList(text.donts, base.donts);
  out.themes = (text.themes || []).map((t, i) => ({
    name: t.name,
    line: swap(t.line, (((base.themes || [])[i] || {}).line) || ''),
  }));
  if (Array.isArray(text.signals)) {
    const alt = base.signals || [];
    out.signals = text.signals.map((x, i) => ({
      title: x.title,
      body: swap(x.body, (alt[i] || {}).body || ''),
    })).filter((x) => x.body);
    if (!out.signals.length) out.signals = alt;
  }
  if (Array.isArray(text.scenarios)) {
    out.scenarios = text.scenarios.map((x) => ({
      label: x.label, cond: swap(x.cond, ''), act: swap(x.act, ''),
    })).map((x, i) => (x.cond && x.act ? x : ((base.scenarios || [])[i] || x)));
  }
  return out;
}

/** A형 시나리오 기본값 — 제미나이가 못 쓸 때도 3갈래를 실측으로 채운다. */
function infoRuleScenarios(model) {
  const idx = model.indices[0] || null;
  const lvl = idx && idx.value ? idx.value : '';
  const top = model.themes[0];
  if (!lvl) return [];
  const n = Number(String(lvl).replace(/,/g, ''));
  if (!Number.isFinite(n)) return [];
  const step = Math.max(1, Math.round(n * 0.004));
  const fmt = (v) => Math.round(v).toLocaleString('en-US');
  return [
    { label: '위', cond: '코스피 ' + fmt(n + step) + ' 위에서 버티면', act: top ? top.name + ' 대장주 중심으로 비중 유지' : '주도 테마 대장주 중심 대응' },
    { label: '옆', cond: fmt(n - step) + '~' + fmt(n + step) + ' 박스면', act: '눌림 분할 매수, 추격은 쉬기' },
    { label: '아래', cond: fmt(n - step) + ' 아래로 이탈하면', act: '현금 비중 늘리고 관찰만' },
  ];
}

/* ═══════════════════════════════════════════════════════════════════════════
 * ⚡ 인포그램 D형 — 긴급 이슈 / 자유 주제
 *
 *   GET  /api/content-ai?mode=infographic-gen&slot=issue&topic=전력망 법안
 *   POST { mode:'infographic-gen', slot:'issue', topic:'…' }
 *
 *   · topic 이 있으면 그 주제 중심(구글뉴스 RSS 로 실제 기사 제목을 먼저 받는다),
 *     비어 있으면 관제탑 뉴스(tabs-live.news)에서 영향도가 가장 큰 이슈를 자동 선택한다.
 *   · 숫자·종목명은 관제탑 실측(tabs-live)만 쓴다. 기사에 없는 사실은 만들지 않는다.
 *   · 관련주는 '후보 풀'을 실측으로 만들고, 그 안에서만 고른다(새 종목 창작 금지).
 * ═══════════════════════════════════════════════════════════════════════════ */

const INFO_ISSUE_IMPACT = { '상': 3, '중': 2, '하': 1, '참고': 0 };

/** null·'' 을 0 으로 만들지 않는 숫자 변환(num 은 null→0 이라 D형에선 쓰지 않는다). */
function infoNumOr(v, fb) {
  if (v == null || v === '') return fb;
  const x = Number(v);
  return Number.isFinite(x) ? x : fb;
}

/** 주제 문자열 → 비교 토큰(2자 이상, 최대 6개) */
function infoIssueTokens(topic) {
  return String(topic || '')
    .toLowerCase()
    .replace(/[^0-9a-z가-힣\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .slice(0, 6);
}

/** RSS 제목 끝에 붙는 ' By The Guru' · ' - 매체' 를 떼고, 시각은 '12/2 01:52' 로 줄인다. */
function infoIssueTitle(raw) {
  return s(String(raw || '').replace(/\s+By\s+[A-Za-z0-9_.\- ]{2,30}$/i, '').replace(/\s+-\s+[^-]{2,24}$/, '').trim(), 120);
}
function infoIssueTimeLabel(raw) {
  const t = String(raw || '').trim();
  const m = t.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (m) return Number(m[2]) + '/' + Number(m[3]) + ' ' + m[4] + ':' + m[5];
  const h = t.match(/^(\d{2}):(\d{2})$/);
  return h ? t : '';
}

/** 관제탑 뉴스 + 구글뉴스 RSS → 이슈 후보 목록(제목 중복 제거) */
function infoIssueNewsRows(tabs, rss) {
  const rows = [];
  const push = (o) => {
    const title = infoIssueTitle(o && o.title);
    if (!title) return;
    if (rows.some((x) => x.title === title)) return;
    rows.push({ ...o, title });
  };
  arr(tabs && tabs.news, 30).forEach((x) => {
    push({
      title: x && x.title,
      press: s(x && x.press, 30),
      time: s(x && x.time, 6),
      date: s(x && x.date, 12),
      summary: s(x && x.summary, 400),
      impact: s(x && x.impactLevel, 6),
      direction: s(x && x.impactDirection, 8),
      themes: arr(x && x.matchedThemes, 5).map((t) => s(t, 30)).filter(Boolean),
      stocks: arr(x && x.beneficiaryStocks, 8)
        .map((st) => ({
          name: s(st && st.name, 24),
          code: s(st && st.code, 12),
          price: infoNumOr(st && st.live && st.live.price, null),
          pct: infoNumOr(st && st.live && st.live.changePct, null),
          valueText: s(st && st.live && st.live.valueText, 20),
          nxtText: s(st && st.live && st.live.valueNxtText, 16),
        }))
        .filter((st) => st.name),
      url: s(x && x.url, 300),
      from: '관제탑 뉴스',
    });
  });
  arr(rss, 12).forEach((x) => {
    push({
      title: x && x.title,
      press: s(x && x.media, 26),
      time: infoIssueTimeLabel(x && x.date),
      date: '',
      summary: '',
      impact: '',
      direction: '',
      themes: [],
      stocks: [],
      url: s(x && x.link, 300),
      from: '구글뉴스 RSS',
    });
  });
  return rows;
}

/** 주제가 있으면 주제에 맞는 기사, 없으면 영향도가 가장 큰 기사를 고른다. */
function infoIssuePick(rows, topic) {
  const toks = infoIssueTokens(topic);
  const ranked = rows.map((x) => {
    const hay = (x.title + ' ' + x.summary + ' ' + x.themes.join(' ')).toLowerCase();
    let hit = 0;
    toks.forEach((t) => { if (hay.indexOf(t) > -1) hit += 1; });
    let sc = hit * 4 + (INFO_ISSUE_IMPACT[x.impact] || 0);
    if (x.stocks.length) sc += 1.4;
    if (x.direction === '호재' || x.direction === '악재') sc += 0.6;
    return { row: x, hit, sc };
  }).sort((a, b) => b.sc - a.sc);
  const best = ranked[0] || null;
  if (!best) return null;
  if (toks.length && best.hit === 0) return { row: best.row, matched: false };
  return { row: best.row, matched: true };
}

/** 테마 이름을 괄호 없이 비교한다 — '전자결제(전자화폐)' ↔ '전자결제' */
function infoThemeKey(name) {
  return String(name || '').replace(/\(.*?\)/g, '').replace(/[\s·/]/g, '').toLowerCase();
}

/**
 * 관련주 후보 풀(최대 8) — ① 뉴스가 지목한 종목 ② 기사 관련 테마 구성 종목
 *  ③ (테마를 못 찾으면) 오늘 대금 상위 테마의 대장주 ④ 그래도 모자라면 검색 상위 대금 종목.
 *  모든 값은 tabs-live 실측에서만 온다.
 */
function infoIssueStocks(focus, themesAll, tabs, max) {
  const out = [];
  const seen = {};
  const add = (o) => {
    const name = s(o && o.name, 24);
    if (!name || seen[name]) return;
    seen[name] = 1;
    out.push({
      name,
      code: s(o && o.code, 12),
      price: infoNumOr(o && o.price, null),
      pct: infoNumOr(o && o.pct, null),
      valueText: s(o && o.valueText, 20),
      nxtText: s(o && o.nxtText, 16),
      theme: s(o && o.theme, 24),
    });
  };
  const fromTheme = (t, limit) => arr(t && t.stocks, 6).slice(0, limit).forEach((st) => add({
    name: st && st.name,
    code: st && st.code,
    price: st && st.price,
    pct: st && (st.changePct != null ? st.changePct : st.pct),
    valueText: st && (st.valueTotalText || st.valueText),
    nxtText: st && st.valueNxtText,
    theme: t && t.name,
  }));

  arr(focus && focus.stocks, 8).forEach((x) => add({ ...x, theme: (focus.themes || [])[0] || '' }));

  const want = arr(focus && focus.themes, 4).map(infoThemeKey);
  let hitTheme = 0;
  (themesAll || []).forEach((t) => {
    const key = infoThemeKey(t.name);
    const hit = want.some((w) => w && (key.indexOf(w) > -1 || w.indexOf(key) > -1));
    if (!hit) return;
    hitTheme += 1;
    fromTheme(t, 3);
  });

  /* 이슈가 테마를 지목하지 않아도, 모델이 '관련 있는 대장주'를 고를 수 있게 오늘 테마 대장주를 폭넓게 담는다. */
  (themesAll || []).slice(0, 8).forEach((t) => fromTheme(t, 2));
  if (out.length < 3) {
    arr(tabs && tabs.searchTop, 30).forEach((x) => {
      const pct = infoNumOr(x && x.changePct, 0);
      const eok = Math.round(infoNumOr(x && x.value, 0) / 1e8);
      if (eok < 300 || Math.abs(pct) < 3) return;
      add({ name: x && x.name, code: x && x.code, price: null, pct, valueText: eok.toLocaleString('en-US') + '억', theme: '검색 상위' });
    });
  }
  return out.slice(0, max || 16);
}

/** D형 이슈 블록 — buildModel 에 끼워 넣는다. */
function infoIssueModel(d) {
  const topic = s(d && d.topic, 60);
  const rows = infoIssueNewsRows(d && d.tabs, d && d.rss);
  const pick = infoIssuePick(rows, topic);
  const focus = pick ? pick.row : null;
  const rawThemes = arr(d && d.rawThemes, 10);
  const stocks = infoIssueStocks(focus, rawThemes, d && d.tabs, 16);
  const themed = !!(focus && (focus.themes.length || focus.stocks.length));
  return {
    topic,
    auto: !topic,
    matched: pick ? !!pick.matched : false,
    themeMode: themed ? 'issue' : 'market',
    focus: focus
      ? {
          title: infoIssueTitle(focus.title),
          press: s(focus.press, 26),
          time: s(focus.time, 12),
          summary: s(focus.summary, 260),
          impact: s(focus.impact, 4),
          direction: s(focus.direction, 6),
          themes: arr(focus.themes, 4).map((t) => s(t, 24)).filter(Boolean),
          url: s(focus.url, 300),
          from: s(focus.from, 14),
        }
      : null,
    news: rows.slice(0, 5).map((x) => ({
      title: s(x.title, 90),
      press: s(x.press, 24),
      time: s(x.time, 12),
      summary: s(x.summary, 160),
      impact: s(x.impact, 4),
      themes: arr(x.themes, 3),
    })),
    stocks,
  };
}

/** 도미노 3단의 '실측 값' 줄 — 숫자는 반드시 실측에서만 만든다. */
function infoIssueSteps(model, picked) {
  const is = model.issue || {};
  const focus = is.focus || null;
  const idx = model.indices[0] || null;
  const sup = model.supply || {};
  const fut = model.futures || null;
  const pctOf = (v) => {
    const x = infoNumOr(v, null);
    return x == null ? '' : (x > 0 ? '+' : '') + x.toFixed(2) + '%';
  };
  const s1 = focus
    ? [focus.impact ? '영향도 ' + focus.impact : '', focus.direction, focus.press, focus.time].filter(Boolean).join(' · ')
    : (is.topic || '자유 주제');
  const s2 = [
    idx ? idx.name + ' ' + pctOf(idx.pct) : '',
    sup.foreign != null ? '외인 ' + infoEokKo(sup.foreign) : '',
    fut && fut.pct != null ? '선물 ' + pctOf(fut.pct) : '',
  ].filter(Boolean).join(' · ');
  /* 3단은 '화면에 실린 첫 종목의 테마' 숫자를 쓴다 — 문구(수혜 업종)와 값이 어긋나지 않게. */
  const first = (picked && picked[0]) || (is.stocks || [])[0] || null;
  const key = first && first.theme ? infoThemeKey(first.theme) : '';
  const thHit = key
    ? (model.themes || []).find((t) => {
      const k = infoThemeKey(t.name);
      return k && (k.indexOf(key) > -1 || key.indexOf(k) > -1);
    }) || null
    : null;
  const th = thHit || (first ? null : (model.themes || [])[0] || null);
  const s3 = th
    ? th.name + ' ' + pctOf(th.pct) + ' · 대금 ' + th.valueEok.toLocaleString('en-US') + '억'
    : (first ? first.name + ' ' + pctOf(first.pct) + (first.valueText ? ' · ' + first.valueText : '') : '');
  return [s1, s2, s3];
}

/** 후보 풀 → 그림에 그릴 관련주 행(text.stocks). 값은 풀에서 그대로 복사한다. */
function infoIssueStockRows(list, pickedNames) {
  const pool = arr(list, 12);
  const norm = (v) => String(v || '').replace(/\s/g, '');
  const order = [];
  arr(pickedNames, 6).forEach((nm) => {
    const key = norm(nm);
    const hit = pool.find((x) => norm(x.name) === key)
      || pool.find((x) => norm(x.name).indexOf(key) > -1 || key.indexOf(norm(x.name)) > -1);
    if (hit && order.indexOf(hit) < 0) order.push(hit);
  });
  const rows = (order.length ? order : pool).slice(0, 4);
  return rows.map((x) => ({
    name: x.name,
    price: x.price,
    pct: x.pct,
    valueText: x.valueText,
    nxtText: x.nxtText,
    theme: x.theme,
    line: '',
  }));
}

/** 제미나이가 죽어도 그릴 수 있는 규칙 문구(D형) */
function infoRuleIssue(model) {
  const is = model.issue || {};
  const focus = is.focus || null;
  const idx = model.indices[0] || null;
  const sup = model.supply || {};
  const stocks = infoIssueStockRows(is.stocks, []).map((x) => ({
    ...x,
    line: s((x.theme ? x.theme + ' · ' : '') + '대금 ' + (x.valueText || '—') + (x.nxtText ? ' (NXT ' + x.nxtText + ')' : ''), 40),
  }));
  const steps = infoIssueSteps(model, stocks);
  const pctOf = (v) => {
    const x = infoNumOr(v, null);
    return x == null ? '' : (x > 0 ? '+' : '') + x.toFixed(2) + '%';
  };
  const title = focus ? focus.title : (is.topic ? '「' + is.topic + '」 실시간 정리' : '긴급 이슈 브리핑');
  const background = focus
    ? (focus.summary || focus.title)
    : (is.topic ? '입력한 주제와 직접 맞는 기사를 찾지 못해 시장 실측만 담았습니다.' : '실시간 뉴스를 받지 못해 시장 실측만 담았습니다.');
  const why = idx
    ? '같은 시간대 ' + idx.name + '는 ' + (pctOf(idx.pct) || '보합') + (sup.foreign != null ? ', 외국인은 ' + infoEokKo(sup.foreign) + ' 순매수' : '') + '였습니다.'
    : '지수 실측을 받지 못해 수급 숫자 없이 정리했습니다.';
  return {
    bannerTitle: s(title, 60),
    bannerLine: [
      focus && focus.impact ? '영향도 ' + focus.impact : '',
      focus && focus.direction ? focus.direction : '',
      focus && focus.themes.length ? focus.themes.join(' · ') : '',
    ].filter(Boolean).join(' · ') || (idx ? idx.name + ' ' + pctOf(idx.pct) + ' · 이슈 관련주 실측' : '실시간 실측으로 정리한 이슈 브리핑'),
    what: { background, why },
    domino: [
      { text: focus ? s(focus.summary || focus.title, 80) : (steps[0] || '사건 미확인') },
      { text: steps[1] || '지수·수급 실측 없음' },
      { text: steps[2] || '관련 업종 실측 없음' },
    ],
    stocks,
    strategy: [
      { side: '보유자', line: '오늘 종가와 시간외 NXT 가격을 함께 보고, 이슈로 급등한 분은 분할로 대응합니다' },
      { side: '관망·신규', line: '시초 급등 추격보다 거래대금이 유지되는 눌림을 기다립니다' },
    ],
    note: [
      '관련주는 실시간 거래대금·등락률 실측만 담았습니다',
      '뉴스는 실제 기사 제목·요약만 근거로 씁니다',
      '숫자는 이 시각 관제탑·KIS 실측 기준입니다',
    ],
    source: 'rule',
  };
}

/** D형 제미나이 프롬프트 — 사건은 기사에서, 숫자는 실측에서만. */
function infoIssuePrompt(model) {
  const is = model.issue || {};
  const focus = is.focus || null;
  const facts = {
    기준시각: model.asOfLabel,
    사용자주제: is.topic || '(비움 — 실시간 자동 선정)',
    선택된이슈: focus ? {
      제목: focus.title,
      언론사: focus.press,
      시각: focus.time,
      요약: focus.summary,
      영향도: focus.impact,
      방향: focus.direction,
      관련테마: focus.themes,
    } : null,
    후보뉴스: (is.news || []).slice(0, 5).map((x) => ({ 제목: x.title, 언론사: x.press, 시각: x.time, 요약: x.summary, 영향도: x.impact })),
    지수: model.indices,
    시장수급: model.supply,
    선물: model.futures,
    주도테마: (model.themes || []).map((t) => ({ 이름: t.name, 등락률: t.pct, 대금억: t.valueEok, 대장: t.leader, 대장등락률: t.leaderPct })),
    관련주후보: (is.stocks || []).map((x) => ({ 이름: x.name, 테마: x.theme, 현재가: x.price, 등락률: x.pct, 거래대금: x.valueText, NXT: x.nxtText })),
    상승하락종목수: model.breadth,
  };
  return {
    system:
      '너는 폭스시그널의 속보 편집자다. 아래 [실측자료] 만 근거로 긴급 이슈 인포그래픽의 짧은 문구를 쓴다.\n' +
      '규칙:\n' +
      '1) [실측자료]에 있는 숫자·종목명·기사 내용만 쓴다. 기사에 없는 인물 발언·수치·날짜·원인을 절대 만들지 않는다.\n' +
      '2) 인과를 단정하지 않는다. "~때문에 올랐다" 대신 "~와 같은 날 움직였다 / ~가 배경으로 보입니다" 로 쓴다.\n' +
      '3) 매수·매도 권유, 목표가, 수익 보장은 쓰지 않는다. 조건과 기준선만 쓴다.\n' +
      '4) "만쥬" 라는 단어를 쓰지 않는다. 기준은 "폭스시그널 기준" 으로 쓴다.\n' +
      '5) 한국어, 짧은 문장. 문장부호는 마침표만. 이모지 금지.\n' +
      '6) 길이: bannerTitle 26자, bannerLine 80자, whatBackground 110자, whatWhy 90자, domino 각 40자, stocks line 28자, strategy line 44자, note 각 56자.\n' +
      '7) 등락률은 반드시 % 기호로 쓴다. "퍼센트"·"프로"는 쓰지 않는다.\n' +
      '8) stocks 의 name 은 [관련주후보] 목록의 이름을 글자 그대로 쓴다. 목록에 없는 종목을 만들지 않는다. 이슈와 직접 연결되는 테마의 종목을 먼저 3~4개 고르고, 연결이 약하면 오늘 등락률·대금이 큰 대장주를 고른다.\n' +
      '9) domino 의 text 에는 자료의 지수·수급·등락률 숫자를 넣어도 되지만, 자료에 없는 숫자는 넣지 않는다.\n' +
      '10) domino 1번은 제목을 그대로 옮기지 말고 "무엇이 바뀌었는지"를 한 줄로 쓴다. 예: "인허가 절차 단축으로 전력망 설비 발주 기대".\n' +
      '11) 관련주후보의 테마가 이슈와 직접 관계없어 보이면, 특징 줄에 테마 이름을 밝혀 오해를 만들지 않는다.',
    user:
      '[실측자료]\n' + JSON.stringify(facts) +
      '\n\n위 자료로 아래 JSON 을 써라.\n' +
      '· bannerTitle: 이 이슈를 한 줄로 요약한 핵심 사건 제목(숫자 1개까지).\n' +
      '· bannerLine: 왜 지금 중요한지 1문장.\n' +
      '· whatBackground: 무슨 일인지 2문장 — 기사 제목·요약 범위 안에서만.\n' +
      '· whatWhy: 시장이 왜 반응하는지 1~2문장 — 지수·수급·테마 실측을 근거로.\n' +
      '· domino: 정확히 3개. 1) 사건에서 무엇이 바뀌었나 2) 지수·외인 수급의 실측 변화 3) 수혜 또는 타격 업종.\n' +
      '· stocks: [관련주후보] 중 3~4개 — 각 종목이 이 이슈와 왜 연결되는지 1줄.\n' +
      '· strategy: 정확히 2개 — side 는 "보유자" 와 "관망·신규", 각각 지금 할 행동 기준선 1줄.\n' +
      '· note: 폭스 증시노트 3줄 — 이 이슈에서 확인할 것과 주의할 것.\n',
    temperature: 0.3,
    maxTokens: 1400,
    schema: {
      type: 'object',
      properties: {
        bannerTitle: { type: 'string' },
        bannerLine: { type: 'string' },
        whatBackground: { type: 'string' },
        whatWhy: { type: 'string' },
        domino: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
        stocks: {
          type: 'array',
          items: {
            type: 'object',
            properties: { name: { type: 'string' }, line: { type: 'string' } },
            required: ['name', 'line'],
          },
        },
        strategy: {
          type: 'array',
          items: {
            type: 'object',
            properties: { side: { type: 'string' }, line: { type: 'string' } },
            required: ['side', 'line'],
          },
        },
        note: { type: 'array', items: { type: 'string' } },
      },
      required: ['bannerTitle', 'bannerLine', 'whatBackground', 'whatWhy', 'domino', 'stocks', 'strategy', 'note'],
    },
  };
}

/** D형 — 제미나이 문구를 실측 종목·3단 구조에 맞춰 합친다. */
function infoNormIssue(parsed, model) {
  const d = parsed && typeof parsed === 'object' ? parsed : {};
  const base = infoRuleIssue(model);
  const is = model.issue || {};
  const clean = (v, m) => infoClean(v, m);
  const dom = arr(d.domino, 4).map((x) => clean(x && x.text, 90)).filter(Boolean);
  const picked = arr(d.stocks, 6).map((x) => clean(x && x.name, 24)).filter(Boolean);
  const lines = {};
  arr(d.stocks, 6).forEach((x) => {
    const nm = clean(x && x.name, 24);
    const line = clean(x && x.line, 70);
    if (nm) lines[nm.replace(/\s/g, '')] = line;
  });
  const stocks = infoIssueStockRows(is.stocks, picked).map((x) => {
    const key = x.name.replace(/\s/g, '');
    let line = lines[key] || '';
    if (!line) {
      const alt = Object.keys(lines).find((k) => k && (k.indexOf(key) > -1 || key.indexOf(k) > -1));
      if (alt) line = lines[alt];
    }
    if (!line) line = (base.stocks.find((b) => b.name === x.name) || {}).line || '';
    return { ...x, line };
  });
  /* 화면이 허전하지 않게 — 같은 테마 종목으로만 3개까지 채운다. 관계없는 종목으로 수를 맞추지 않는다. */
  if (stocks.length < 3) {
    const themes = {};
    stocks.forEach((x) => { if (x.theme) themes[x.theme] = 1; });
    base.stocks.forEach((x) => {
      if (stocks.length >= 3 || !themes[x.theme] || stocks.some((y) => y.name === x.name)) return;
      stocks.push({ ...x, line: x.line || '대금 ' + (x.valueText || '—') });
    });
  }
  /* 그래도 1개뿐이면 표가 성립하도록 2개까지는 풀에서 채운다(테마 이름은 줄에 밝힌다). */
  if (stocks.length < 2) {
    base.stocks.forEach((x) => {
      if (stocks.length >= 2 || stocks.some((y) => y.name === x.name)) return;
      stocks.push({ ...x, line: x.line || '대금 ' + (x.valueText || '—') });
    });
  }
  const strat = arr(d.strategy, 3)
    .map((x) => ({ side: clean(x && x.side, 10), line: clean(x && x.line, 60) }))
    .filter((x) => x.line);
  const hold = strat.find((x) => /보유/.test(x.side)) || strat[0] || null;
  const watch = strat.find((x) => x !== hold) || null;
  const notes = arr(d.note, 4).map((x) => clean(x, 90)).filter(Boolean).slice(0, 3);
  return {
    bannerTitle: clean(d.bannerTitle, 70) || base.bannerTitle,
    bannerLine: clean(d.bannerLine, 130) || base.bannerLine,
    what: {
      background: clean(d.whatBackground, 240) || base.what.background,
      why: clean(d.whatWhy, 200) || base.what.why,
    },
    domino: [0, 1, 2].map((i) => ({ text: dom[i] || base.domino[i].text })),
    stocks,
    strategy: [
      { side: '보유자', line: (hold && hold.line) || base.strategy[0].line },
      { side: '관망·신규', line: (watch && watch.line) || base.strategy[1].line },
    ],
    note: notes.length ? notes : base.note,
    source: 'gemini',
  };
}

/* ------------------------------ 핸들러 ------------------------------ */

async function handleInfographic(req, res, body, keyConfigured) {
  const started = Date.now();
  const base = foxOrigin(req);
  const slotKey = (() => {
    const raw = s(body && (body.slot || body.when), 12).toLowerCase();
    return INFO_SLOTS[raw] ? raw : 'lunch';
  })();
  const slot = INFO_SLOTS[slotKey];
  const topic = s(body && body.topic, 60);
  const density = infoDensityOf(body);   /* 📐 간단형(compact) / 상세형(full) */
  const now = foxNow();
  const isLive = slotKey === 'live';
  const wantsSlot = !!INFO_SNAPSHOT_SLOTS[slotKey];
  /* ⚡ D형 — 주제가 있으면 구글뉴스 RSS 로 실제 기사 제목을 먼저 받아 근거로 쓴다(캐시 우선, fresh 호출 없음). */
  const issueRss = slotKey === 'issue' && topic
    ? fetchNewsRss('issue', topic, 8).catch(() => [])
    : Promise.resolve([]);

  /* 🔴 실시간은 tabs-live 를 캐시 없이(fresh=1) 받고, 정시 4종은 오늘 스냅샷을 먼저 본다. */
  const [brief, flow, tabs, dart, scorecard, rssRows, slotDoc, stockLive] = await Promise.all([
    foxBriefing(base),
    foxJsonSoft(base + '/data/flow_timeline_today.json', 9000, isLive ? 15000 : 60000),
    foxJsonSoft(base + '/api/tabs-live' + (isLive ? '?fresh=1' : ''), 16000, isLive ? 9000 : 60000),
    foxDartJson(base),
    foxScorecard(base),
    issueRss,
    wantsSlot ? foxJsonSoft(base + '/data/infogram_slots_today.json', 9000, 20000) : Promise.resolve(null),
    isLive ? foxJsonSoft(base + '/api/stock-live', 16000, 9000) : Promise.resolve(null),
  ]);

  /* 📌 오늘 그 정시 스냅샷이 있으면 그것이 1순위 — 14시에 눌러도 12:20 값·12:20 표기로 그린다. */
  const snap = (() => {
    if (!wantsSlot || !slotDoc || typeof slotDoc !== 'object') return null;
    if (s(slotDoc.date, 12) !== now.ymd) return null;
    const node = slotDoc.slots && slotDoc.slots[slotKey];
    return node && typeof node === 'object' && arr(node.indices, 4).length ? node : null;
  })();

  let model = snap
    ? infoModelFromSlot(snap)
    : infoBuildModel({
        brief, flow, tabs, dart, scorecard,
        topic, density,
        issueCtx: slotKey === 'issue' ? { topic, rss: rssRows } : null,
      });
  if (!snap && isLive) model = infoLiveModel(model, stockLive, flow, brief, now);

  /* 📐 상세형 — 시나리오 기준선과 '직전 대비(Δ)'를 모델에 미리 박아 둔다(그림·프롬프트가 같은 숫자를 쓴다). */
  model.levels = infoLevels(model);
  if (density === 'full' && !model.delta) {
    const fullDelta = infoFullDelta(model);
    if (fullDelta) model.delta = fullDelta;
  }

  /* 스냅샷이 아직 없으면 폴백 데이터의 '실제 기준 날짜·시각'을 그림에 박는다(지금 시각으로 속이지 않는다) */
  let asOf = now.hhmm;
  let asOfLabel = now.label;
  if (snap) {
    asOf = model.snapshot.measuredAt || now.hhmm;
    asOfLabel = model.asOfLabel;
  } else if (wantsSlot) {
    const briefDate = s(brief && brief.dateLabel, 20);
    const briefAt = s(brief && (brief.slotAt || brief.updatedAt), 24);
    if (briefAt) {
      const hm = briefAt.match(/(\d{2}:\d{2})/);
      asOf = hm ? hm[1] : asOf;
      asOfLabel = (briefDate ? briefDate + ' ' : '') + asOf + ' KST';
      const d = String(briefAt).match(/^(\d{4}-\d{2}-\d{2})/);
      if (d) model.dateKo = infoDateKo(d[1]);
    } else if (flow && s(flow.date, 12)) {
      asOf = s(flow.updated, 8) || asOf;
      asOfLabel = s(flow.date, 12) + ' ' + asOf + ' KST';
      model.dateKo = infoDateKo(s(flow.date, 12));
    }
    model.asOfLabel = asOfLabel;
  }
  const issueReady = !!(model.issue && (model.issue.focus || model.issue.stocks.length));
  if (!model.themes.length && !model.indices.length && !issueReady) {
    return send(res, 200, {
      ok: false,
      mode: 'infographic-gen',
      reason: 'no_data',
      message: '관제탑 실측(지수·테마·수급)을 한 건도 받지 못해 그림을 그리지 않았습니다. 잠시 뒤 다시 눌러 주세요.',
      errors: model.errors,
    });
  }

  let text = slotKey === 'issue' ? infoRuleIssue(model) : infoRuleText(model, slotKey, density);
  const baseText = text;   /* 실측 규칙 문구 — 검증에서 걸린 문장을 되돌릴 원본 */
  const notes = [];
  if (snap) {
    model.snapshot = { used: true, slot: slotKey, measuredAt: snap.measuredAt || '', date: snap.date || '', expectedAt: INFO_SNAPSHOT_SLOTS[slotKey] };
    notes.push('📌 오늘 ' + (snap.measuredAt || '') + ' ' + slot.label + ' 스냅샷 그대로 — 지금 시세로 덮지 않았습니다.');
  } else if (wantsSlot) {
    model.snapshotPending = true;
    model.expectedAt = INFO_SNAPSHOT_SLOTS[slotKey];
    model.snapshot = { used: false, pending: true, expectedAt: INFO_SNAPSHOT_SLOTS[slotKey], slot: slotKey };
    notes.push('⏳ 오늘 ' + INFO_SNAPSHOT_SLOTS[slotKey] + ' ' + slot.label + ' 스냅샷 대기 (직전 기준 ' + asOf + ')');
  } else if (isLive) {
    notes.push('🔴 실시간 — 지금(' + now.hhmm + ') 관제탑·지수 실시간 기준' + (model.delta && model.delta.prevLabel ? ' · 직전 ' + model.delta.prevLabel + ' 대로 비교' : ''));
  }
  let model_used = PRIMARY_MODEL;
  let audit = null;
  let ge = null;

  if (keyConfigured) {
    try {
      const isIssue = slotKey === 'issue';
      const out = await generate(isIssue ? infoIssuePrompt(model) : infoPrompt(model, slotKey, density), started + DEADLINE_MS);
      const parsed = extractJson(out.text);
      model_used = out.model;
      if (parsed) {
        text = isIssue ? infoNormIssue(parsed, model) : infoNormText(parsed, model, slotKey, density);
        const allText = isIssue
          ? [text.bannerTitle, text.bannerLine, text.what.background, text.what.why]
              .concat(text.domino.map((x) => x.text))
              .concat(text.stocks.map((x) => x.name + ' ' + x.line))
              .concat(text.strategy.map((x) => x.line), text.note)
              .join(' ')
          : [text.bannerTitle, text.bannerLine, text.rotationLine]
              .concat(text.themes.map((t) => t.line))
              .concat(text.dos, text.donts, text.note)
              .concat(text.signals.map((x) => x.title + ' ' + x.body))
              .concat(text.scenarios.map((x) => x.cond + ' ' + x.act))
              .join(' ');
        audit = infoAudit(allText, model);
        if (audit.unsupported.length) {
          if (!isIssue) {
            /* 틀린 숫자가 그림 안 문장에 남지 않게, 그 문장만 실측 규칙 문구로 되돌린다 */
            text = infoRepairText(text, baseText, audit.unsupported);
            notes.push('실측 자료에 없는 수치가 있어 그 문장만 실측 문구로 되돌렸습니다: ' + audit.unsupported.join(', '));
          } else {
            notes.push('실측 자료에 없는 수치가 문구에 있습니다: ' + audit.unsupported.join(', '));
          }
        }
      } else {
        notes.push('모델이 JSON 형식을 어겨 규칙 문구로 대체했습니다.');
      }
    } catch (err) {
      ge = String((err && err.message) || err).slice(0, 160);
      notes.push(
        (err && err.code === 'quota_exceeded')
          ? 'Gemini 무료 한도를 다 써서 해석 문구 없이 실측 숫자만으로 그렸습니다.'
          : 'Gemini 해석 문구를 받지 못해 실측 숫자만으로 그렸습니다(' + ge + ').',
      );
    }
  } else {
    notes.push('GEMINI_API_KEY 가 없어 실측 숫자만으로 그렸습니다.');
  }

  /* A형은 시나리오 3갈래가 비면 실측 지수로 규칙 생성 */
  /* D형 — 그림에 그릴 도미노 실측 값 줄을 최종 문구 기준으로 확정한다. */
  if (slotKey === 'issue' && model.issue) model.issue.steps = infoIssueSteps(model, text.stocks);
  if (slot.type === 'A' && !text.scenarios.length) text.scenarios = infoRuleScenarios(model);
  if (slot.type === 'A' && !text.signals.length) text.signals = [];

  return send(res, 200, {
    ok: true,
    mode: 'infographic-gen',
    slot: slotKey,
    slotLabel: slot.label,
    type: slot.type,
    kicker: slot.kicker,
    title: slot.title,
    asOf,
    asOfLabel,
    density,
    densityLabel: INFO_DENSITY_LABEL[density],
    live: isLive || undefined,
    snapshot: model.snapshot || undefined,
    snapshotPending: model.snapshotPending || undefined,
    generatedAtKst: now.label,
    elapsedMs: Date.now() - started,
    model: model_used,
    data: model,
    text,
    audit,
    notes,
    geminiError: ge || undefined,
    topic: model.issue ? model.issue.topic : undefined,
    issueAuto: model.issue ? !!model.issue.auto : undefined,
    how: 'GET ?mode=infographic-gen&slot=pre|lunch|close|after|live|issue&topic=키워드 · POST { mode, slot, topic }',
  });
}

/* ═══════════════════════════════════════════════════════════════════════════
 * ✈️ 실시간 텔레그램 속보 — 스튜디오에서 버튼 한 번으로 5블록 글 생성
 *
 *   GET  /api/content-ai?mode=telegram-live-gen
 *   POST { mode:'telegram-live-gen' }
 *
 *   · 자료: stock-live(지수·수급·환율) + tabs-live(테마·상한가·뉴스·시간외)
 *           + flow_timeline_today.json(직전 슬롯 대비)
 *   · 양식: scripts/intraday_gemini_telegram.py 의 텔레그램 5블록 속보
 *           (📌 한줄 요약 · 📊 핵심 지표 & 매크로 · 💰 투자자별 수급 & 해석 ·
 *            🔥 주도 테마 & 대장주 · 🧭 대응 시나리오)
 *   · 실측 숫자만 · '만쥬' 금지 · 거래대금 300억 미만은 대장주로 쓰지 않는다.
 *   · Gemini 가 죽어도 규칙 문구로 5블록을 채워 200 을 돌려준다(빈 화면 금지).
 *   · Vercel 서버리스 함수 12개 한도 때문에 새 파일 대신 여기(mode)로 붙인다.
 * ═══════════════════════════════════════════════════════════════════════════ */

/** 테마 → 300억↑ 상승 대장주가 있는 주도 테마(중복 종목은 앞 테마에서만 쓴다). */
function tgThemes(tabs) {
  const seen = {};
  const out = [];
  arr(tabs && tabs.themes, 24).forEach((t) => {
    const big = [];
    const small = [];
    arr(t && t.stocks, 8).forEach((x) => {
      const name = s(x && x.name, 24);
      const pct = num(x && x.changePct, null);
      const eok = Math.round(num(x && x.value, 0) / 1e8);
      if (!name || pct == null || seen[name]) return;
      if (eok >= 300 && pct > 0) big.push({ name, pct: round1(pct), eok });
      else if (pct > 0 && eok >= 50) small.push({ name, pct: round1(pct), eok });
    });
    if (!big.length) return;
    big.sort((a, b) => b.eok - a.eok);
    small.sort((a, b) => b.eok - a.eok);
    big.forEach((x) => { seen[x.name] = 1; });
    out.push({
      name: s(t && t.name, 30),
      pct: round1(num(t && (t.top4Avg != null ? t.top4Avg : t.avgPct), 0)),
      pctBasis: (t && t.top4Avg != null && num(t.top5Count, 0) >= 2) ? '상위4 평균' : '평균',
      rise: num(t && t.riseCount, 0), fall: num(t && t.fallCount, 0), count: num(t && t.stockCount, 0),
      valueEok: Math.round(num(t && (t.top4Sum != null ? t.top4Sum : t.sumValue), 0) / 1e8),
      leaders: big.slice(0, 2), co: small.slice(0, 2),
    });
  });
  return out.slice(0, 3);
}

/** stock-live + tabs-live + 흐름 → 텔레그램 FACTS 문자열과 요약 모델. */
function tgLiveFacts(stock, tabs, flow, now) {
  const lines = [];
  const idx = arr(stock && stock.indices, 4);
  const phase = s(tabs && tabs.sessionPhase, 20) || '';
  const sessionLabel = s(tabs && tabs.sessionLabel, 80) || '';
  lines.push('[기준 시각] ' + now.label + (phase ? ' · 국면 ' + phase : '') + (sessionLabel ? ' (' + sessionLabel + ')' : ''));

  const pct = (v) => (v == null ? '' : (v > 0 ? '+' : '') + Number(v).toFixed(2) + '%');
  const num2 = (v) => (v == null || !Number.isFinite(Number(v)) ? '' : Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const eok = (v) => (v == null || !Number.isFinite(Number(v)) ? '' : Math.round(Number(v)).toLocaleString('en-US') + '억');

  lines.push('[지수]');
  idx.forEach((x) => {
    const p = s(x && x.valueText, 20);
    lines.push('- ' + s(x && x.name, 10) + ' ' + num2(x && x.price) +
      (x && x.change != null ? ' (' + (Number(x.change) > 0 ? '+' : '') + num2(x.change) + 'p / ' + pct(x.changePct) + ')' : '') +
      [x && x.open != null ? '시 ' + num2(x.open) : '', x && x.high != null ? '고 ' + num2(x.high) : '',
        x && x.low != null ? '저 ' + num2(x.low) : '', p ? '대금 ' + p : ''].filter(Boolean).map((t) => ' · ' + t).join(''));
  });

  const fk = (tabs && tabs.futuresKis) || null;
  const fqCands = fk ? [fk.primaryQuote, fk.day, fk.night] : [];
  const fq = fqCands.filter((x) => x && Number(x.price) > 0).sort((a, b) => (Number(b.live) - Number(a.live)))[0] || null;
  if (fq) {
    lines.push('[선물] ' + s((fq.contract && fq.contract.label) || (fk.contract && fk.contract.label) || '코스피200 선물', 40) +
      ' ' + num2(fq.price) + ' (' + pct(fq.changePct) + ')' +
      (fq.badge || (fk.session && fk.session.label) ? ' · ' + (fq.badge || fk.session.label) : '') +
      (fq.basis != null ? ' · 베이시스 ' + num2(fq.basis) + 'p' : '') +
      (fq.openInterest != null ? ' · 미결제 ' + Number(fq.openInterest).toLocaleString('en-US') + '계약' : ''));
  }

  const breadth = (() => {
    const b = (idx[0] && idx[0].breadth) || null;
    if (!b || b.up == null || (Number(b.up) === 0 && Number(b.down) === 0)) return null;
    const qb = (idx[1] && idx[1].breadth) || null;
    return '코스피 ' + b.up + ':' + b.down + (qb && qb.up != null && (qb.up || qb.down) ? ' · 코스닥 ' + qb.up + ':' + qb.down : '');
  })();
  if (breadth) lines.push('[상승:하락 종목수] ' + breadth);

  const ifs = (stock && stock.indexFlowSupply) || null;
  if (ifs && ifs.kospi) {
    lines.push('[투자자별 수급] ' + (s(ifs.basis, 80) || '') + (ifs.stale ? ' (장전·장외 — 전일 확정치)' : ''));
    if (ifs.kospi) lines.push('- 코스피 외국인 ' + eok(ifs.kospi.foreign) + ' · 기관 ' + eok(ifs.kospi.organ) + (ifs.kospi.personal != null ? ' · 개인 ' + eok(ifs.kospi.personal) : ''));
    if (ifs.kosdaq) lines.push('- 코스닥 외국인 ' + eok(ifs.kosdaq.foreign) + ' · 기관 ' + eok(ifs.kosdaq.organ) + (ifs.kosdaq.personal != null ? ' · 개인 ' + eok(ifs.kosdaq.personal) : ''));
    if (ifs.fut) lines.push('- 선물 외국인 ' + eok(ifs.fut.foreign) + ' · 기관 ' + eok(ifs.fut.organ) + ' (억원 환산)');
  } else {
    lines.push('[투자자별 수급] 미수신 — 수급 숫자를 쓰지 말고 그 사실을 적는다');
  }

  const themes = tgThemes(tabs);
  lines.push('[주도 테마 — 거래대금 300억↑ 대장주가 있는 테마]');
  if (themes.length) {
    themes.forEach((t, i) => {
      lines.push((i + 1) + ') ' + t.name + ' ' + pct(t.pct) + ' (' + t.pctBasis + ') — 구성 ' + t.count + '종목 중 상승 ' + t.rise + ' · 하락 ' + t.fall + ' · 대금(상위4 합) ' + t.valueEok.toLocaleString('en-US') + '억');
      t.leaders.forEach((x, k) => {
        lines.push('   ' + (k === 0 ? '대장 ' : '대금 상위 ') + x.name + ' ' + pct(x.pct) + ' (' + x.eok.toLocaleString('en-US') + '억)');
      });
      if (t.co.length) lines.push('   동반(300억 미만) ' + t.co.map((x) => x.name + ' ' + pct(x.pct) + ' (' + x.eok + '억)').join(' · '));
    });
  } else {
    lines.push('미수신 — 테마·대장주를 지어내지 않는다');
  }

  const decline = arr(tabs && tabs.searchTop, 40)
    .map((x) => ({ name: s(x && x.name, 20), pct: num(x && x.changePct, null), eok: Math.round(num(x && x.value, 0) / 1e8) }))
    .filter((x) => x.name && x.pct != null && x.pct < 0 && x.eok >= 300)
    .sort((a, b) => b.eok - a.eok).slice(0, 2);
  if (decline.length) lines.push('[빠지는 쪽 — 대금 300억↑ 하락] ' + decline.map((x) => x.name + ' ' + pct(x.pct) + ' (' + x.eok.toLocaleString('en-US') + '억)').join(' · '));

  const ul = (tabs && tabs.upperLimit) || null;
  if (ul && ul.counts) {
    const conf = arr(ul.confirmed, 3).map((x) => s(x && x.name, 20)).filter(Boolean);
    lines.push('[상한가] 확정 ' + (ul.counts.confirmed != null ? ul.counts.confirmed : '—') + '종목 · 임박 ' + (ul.counts.near != null ? ul.counts.near : '—') + '종목' + (conf.length ? ' / ' + conf.join(', ') : ''));
  }

  if (stock && stock.fx && stock.fx.price != null) {
    lines.push('[환율] 원/달러 ' + num2(stock.fx.price) + ' (' + (Number(stock.fx.change) > 0 ? '+' : '') + num2(stock.fx.change) + ' / ' + pct(stock.fx.changePct) + ')' + (stock.fx.tradedDate ? ' 기준 ' + stock.fx.tradedDate : ''));
  }
  const sox = stock && stock.macro && stock.macro.SOX;
  if (sox && sox.price != null) {
    lines.push('[미장] ' + s(sox.name, 30) + ' ' + num2(sox.price) + ' (' + pct(sox.changePct) + ')' + (sox.asOfKst ? ' · ' + s(sox.asOfKst, 20) + ' KST' : '') + (sox.basisLabel ? ' · ' + s(sox.basisLabel, 30) : ''));
  }

  const news = arr(tabs && tabs.news, 6).map((x) => ({ title: s(x && x.title, 90), press: s(x && x.press, 20), time: s(x && x.time, 6) })).filter((x) => x.title);
  if (news.length) {
    lines.push('[뉴스·재료]');
    news.forEach((x) => lines.push('- ' + x.title + (x.press ? ' (' + x.press + (x.time ? ' ' + x.time : '') + ')' : '')));
  }

  const am = (tabs && tabs.aftermarket) || null;
  if (am && arr(am.byValue, 3).length) {
    lines.push('[시간외 NXT] ' + (s(am.basisLabel, 30) || '') + ' — ' + arr(am.byValue, 3).map((x) => s(x && x.name, 20) + ' ' + pct(x && (x.overPct != null ? x.overPct : x.changePct))).join(' · '));
  }

  /* 직전 완료 슬롯 대비 — '지금 무엇이 달라졌나'를 숫자로 */
  const model = { indices: arr(stock && stock.indices, 4).map((x) => ({ name: s(x && x.name, 10), value: s(x && x.price, 12), pct: num(x && x.changePct, null) })), supply: {}, themes, delta: null };
  const delta = infoLiveDelta({ indices: [{ name: '코스피', pct: num(idx[0] && idx[0].changePct, null) }], supply: { foreign: num(ifs && ifs.kospi && ifs.kospi.foreign, null) }, themes: [{ name: themes[0] ? themes[0].name : '', pct: themes[0] ? themes[0].pct : null }] }, flow, null, now);
  if (delta && delta.prevLabel) {
    model.delta = delta;
    lines.push('[직전 슬롯] ' + delta.prevLabel + ' — ' + (delta.text || '비교값 없음'));
  }
  model.supply = { foreign: infoNumOr(ifs && ifs.kospi && ifs.kospi.foreign, null), organ: infoNumOr(ifs && ifs.kospi && ifs.kospi.organ, null) };
  model.sessionLabel = sessionLabel;
  model.phase = phase;
  return { text: lines.join('\n'), model, themes, news };
}

function tgLiveHeader(now, tabs) {
  const phase = s(tabs && tabs.sessionPhase, 20) || '';
  const label = /장전|프리마켓/.test(phase) ? '장전 브리핑'
    : /시간외|애프터/.test(phase) ? '애프터마켓 브리핑'
      : /마감|종료/.test(phase) ? '마감 브리핑' : '장중 브리핑';
  return '🦊 폭스시그널 · ' + now.hhmm + ' ' + label;
}

const TG_LIVE_HEADERS = ['📌 한줄 요약', '📊 핵심 지표 & 매크로', '💰 투자자별 수급 & 흐름 해석', '🔥 주도 테마 & 대장주 (300억↑)', '🧭 대응 시나리오'];

function tgLiveSystem() {
  return '너는 한국 주식 채널 \'폭스시그널\'의 실시간 속보 작성자다.\n' +
    '아래 FACTS에 적힌 실측값만으로 폰으로 잠깐 보는 개인 투자자를 위한 텔레그램 5블록 속보를 쓴다.\n\n' +
    '[절대 규칙]\n' +
    '1) FACTS에 있는 숫자만 쓴다. 없는 숫자·전망치·목표가·예상 지수를 만들지 않는다. 합계·평균을 새로 계산하지 않는다.\n' +
    '2) 숫자는 FACTS의 표기(쉼표·소수점)를 그대로 옮긴다. 단위(억/조/계약/%/p)를 바꾸지 않는다. 지수에 p를 붙이지 않는다.\n' +
    '3) FACTS에 없는 항목은 그 줄을 통째로 뺀다(0·—·0:0 으로 채우지 않는다). FACTS가 미수신·집계 전이라고 하면 그 사실만 적는다.\n' +
    '4) "만쥬"라는 단어를 절대 쓰지 않는다.\n' +
    '5) 매수·매도 추천이 아니라 조건부 대응만 쓴다. "반드시·무조건·수익 보장" 금지, 단정 대신 이유 1줄을 붙인다.\n' +
    '6) 원인 추정은 FACTS의 뉴스·수급에 적힌 것만 쓴다. 해석을 붙이는 줄은 반드시 "[해석]"으로 시작한다.\n' +
    '7) 거래대금 300억 미만 종목은 "동반"으로만 언급하고 대장주로 쓰지 않는다. 상한가는 FACTS에 상한가 표시가 있는 종목만 그렇게 쓴다.\n' +
    '8) FACTS에 적힌 순위만 쓴다("대금 1위" 같은 새 순위 주장 금지).\n' +
    '9) 존댓말(~습니다/~입니다). 이모지는 형식에 있는 것만. 영어 단어를 섞지 않는다(HBM·AI·ETF·NXT·DART 같은 통용 약어만).\n' +
    '10) 초보자 눈높이 — 어려운 용어 옆에는 쉬운 설명을 괄호로 한 번 붙인다(예: 베이시스(선물이 현물보다 비싼지 싼지 보는 값)).\n' +
    '11) 출력은 맨 첫 줄 헤드라인 + 아래 5개 블록만. 인사·서론·면책·맺음말·마크다운(**·##·표) 금지.\n' +
    '12) 분량 2,000~3,000자 — 1,800자보다 짧으면 실격이다. 한 줄은 40~80자로 끊고 항목마다 "- "로 시작하는 줄로 나눈다.\n' +
    '    블록별 목표 분량: 📌 1줄 / 📊 약 400자 / 💰 약 500자 / 🔥 약 700자 / 🧭 약 600자.\n\n' +
    '[출력 형식]\n' +
    '{헤드라인 한 줄 — 지수 방향 + 핵심 수급 또는 대장 테마, 30자 안팎}\n\n' +
    '📌 한줄 요약\n코스피 {값} {등락률} · 코스닥 {값} {등락률} · 외인 {현·선물 방향} · 대장 테마 {테마} — {지금 대응 한 줄}\n\n' +
    '📊 핵심 지표 & 매크로\n- 코스피 {값} ({등락률}) — 시/고/저·대금\n- 코스닥 {값} ({등락률}) — 대금\n- 선물 {값} ({등락률}, {세션}) · 베이시스 {값}p  ← FACTS [선물] 줄의 값만(지수 값을 옮겨 쓰지 않는다)\n- 상승:하락 종목수 · 상한가 확정 {수}종목  ← FACTS에 있을 때만, 없으면 이 줄을 뺀다\n- 원/달러 · 미장  ← FACTS에 있을 때만\n\n' +
    '💰 투자자별 수급 & 흐름 해석\n- 외국인 현물 코스피 {값} · 코스닥 {값}\n- 기관 현물 코스피 {값} · 코스닥 {값}\n- 선물 외국인·기관 {억원}\n- [해석] {왜 이런 수급인지, FACTS 근거로 2~3줄}\n\n' +
    '🔥 주도 테마 & 대장주 (300억↑)\n- {테마} {등락률} — 구성 {수}종목 중 상승 {수} · 하락 {수}\n- 대장 {종목} {등락률} ({거래대금})\n- 동반 {종목} {등락률} ({거래대금})\n- 빠지는 쪽: {종목} {등락률} ({거래대금})\n- [해석] 테마 총평 한 줄\n\n' +
    '🧭 대응 시나리오\n- 지금 위치: 코스피 {값} — 오늘 박스에서 어디쯤\n- ① 돌파·강세 ({조건}): {내 계좌 행동}\n- ② 박스권·혼조 ({조건}): {관망·소액·대기}\n- ③ 이탈·약세 ({조건}): {비중 축소·현금·물타기 금지}\n- 피할 것: {오늘 하면 안 되는 행동 하나 — FACTS 근거}\n- 체크포인트: {다음에 확인할 것}\n' +
    '\n[작성 지침]\n' +
    '- 📌 는 정확히 한 줄.\n' +
    '- 직전 슬롯 비교가 FACTS에 있으면 📌 또는 🧭에 "직전 {시각} 대비" 1줄을 숫자 그대로 넣는다.\n' +
    '- 블록마다 최소 줄 수: 📊 3~5줄 · 💰 4~6줄 · 🔥 테마 2~3개(테마당 2~4줄) · 🧭 6줄 이상.\n' +
    '- 🔥는 테마 2~3개만, 테마당 5줄을 넘기지 않는다.\n' +
    '- 🧭 세 갈래는 FACTS에 있는 지수·수급만으로 조건을 달고, 없는 지지선·목표가는 만들지 않는다.\n' +
    '- 다 쓰고 나서 글자 수를 세라. 1,800자보다 짧으면 📊·💰·🔥·🧭에 FACTS의 다른 수치·종목·기준선을 붙여 1,800~3,000자로 늘린다.';
}

function tgLiveUser(factsText) {
  return 'FACTS:\n' + factsText + '\n\n위 FACTS만으로 지금 시각 실시간 속보(5블록) 본문을 작성하라. ' +
    '첫 줄은 헤드라인 한 줄만 쓴다. 직전 슬롯 대비 변화가 FACTS에 있으면 반드시 1줄 넣는다.';
}

/** 모델이 뱉은 본문 정리 — 코드펜스·마크다운·중복 헤더 제거, 금지어 치환. */
function tgLiveClean(raw) {
  let t = String(raw || '').replace(/\r/g, '').trim();
  /* 모델이 {"content":"..."} 로 감싸 보내는 경우를 벗긴다(JSON mime 오설정·습관 방어) */
  if (/^\s*\{/.test(t)) {
    try {
      const j = JSON.parse(t);
      const v = j && (j.content || j.text || j.body || j.result);
      if (typeof v === 'string' && v.trim()) t = v;
    } catch (e) { /* JSON 이 아니면 그대로 둔다 */ }
  }
  t = t.replace(/^\s*```[a-z]*\s*/i, '').replace(/```/g, '');
  t = t.replace(/\*\*/g, '').replace(/^\s*#{1,4}\s*/gm, '');
  const lines = t.split('\n');
  while (lines.length && (/^\s*$/.test(lines[0]) || /^🦊/.test(lines[0]))) lines.shift();
  const out = [];
  let blank = 0;
  lines.forEach((ln) => {
    const line = ln.replace(/\s+$/, '');
    if (!line.trim()) { blank += 1; if (blank >= 2) return; } else blank = 0;
    out.push(line.trim());
  });
  let text = out.join('\n').trim();
  text = text.replace(/만쥬/g, '폭스시그널 4대 기준');
  text = text.replace(/마크로/g, '매크로');
  /* 모델이 '코스닥'을 '코ส닥'처럼 다른 문자권 글자로 섞는 경우를 바로잡는다 */
  text = text.replace(/\uCF54[^\uAC00-\uD7A3\s]{1,3}\uB2E5/g, '\uCF54\uC2A4\uB2E5');
  text = text.replace(/(\d)\s*퍼센트/g, '$1%').replace(/(\d)\s*프로(?!그램|젝트|세스|필|토)/g, '$1%');
  return tgNormHeaders(text);
}

/** 5블록 제목줄을 정식 문구로 맞춘다(모델이 '핵심 지표 & 마크로'처럼 흔들어도). */
function tgNormHeaders(text) {
  const canon = TG_LIVE_HEADERS;
  const byEmoji = {};
  canon.forEach((h) => { byEmoji[h.slice(0, 2)] = h; });
  return String(text || '').split('\n').map((ln) => {
    const tr = ln.trim();
    const em = tr.slice(0, 2);
    if (!byEmoji[em] || tr.length > 40) return ln;
    const rest = tr.slice(2).trim();
    /* 이모지 뒤가 '제목 모양'(짧은 명사구)일 때만 제목으로 본다 — 문장이면 그대로 둔다 */
    if (rest && rest.length <= 24 && !/[.。]$/.test(rest) && !/^[-–—]/.test(rest)) return byEmoji[em];
    return ln;
  }).join('\n');
}

/** 5블록이 다 있는지 — 없으면 규칙 본문으로 대체한다. */
function tgLiveMissing(text) {
  const t = String(text || '');
  return TG_LIVE_HEADERS.filter((h) => {
    const key = h.split(' ')[0];
    return t.indexOf(key) < 0;
  });
}

/** Gemini 없이도 같은 5블록 — FACTS 실측값만으로 채운다. */
function tgLiveRuleBody(f, now) {
  const idx = f.model.indices || [];
  const k = idx[0] || {};
  const q = idx[1] || k;
  const pct = (v) => (v == null ? '—' : (v > 0 ? '+' : '') + Number(v).toFixed(2) + '%');
  const eok = (v) => (v == null ? '미수신' : Math.round(Number(v)).toLocaleString('en-US') + '억');
  const th = (f.themes || []).slice(0, 3);
  const top = th[0] || null;
  const lead = top && top.leaders && top.leaders[0] ? top.leaders[0] : null;
  const lines = [];
  lines.push((k.name || '코스피') + ' ' + pct(k.pct) + ' · ' + (top ? '대장 테마 ' + top.name + ' ' + pct(top.pct) : '주도 테마 미수신'));
  lines.push('');
  lines.push('📌 한줄 요약');
  lines.push((k.name || '코스피') + ' ' + (k.value || '—') + ' ' + pct(k.pct) + ' · ' + (q.name || '코스닥') + ' ' + (q.value || '—') + ' ' + pct(q.pct) +
    ' · 외인 ' + eok(f.model.supply ? f.model.supply.foreign : null) + ' · ' + (top ? '대장 테마 ' + top.name : '대장 테마 미수신') +
    ' — 지금은 확인된 수치부터 보는 구간입니다.');
  lines.push('');
  lines.push('📊 핵심 지표 & 매크로');
  lines.push('- ' + (k.name || '코스피') + ' ' + (k.value || '—') + ' (' + pct(k.pct) + ')');
  lines.push('- ' + (q.name || '코스닥') + ' ' + (q.value || '—') + ' (' + pct(q.pct) + ')');
  if (f.model.phase) lines.push('- 국면: ' + f.model.phase + (f.model.sessionLabel ? ' (' + f.model.sessionLabel + ')' : ''));
  lines.push('- 세부 지표는 텔레그램 자동 브리핑과 같은 실측 기준입니다.');
  lines.push('');
  lines.push('💰 투자자별 수급 & 흐름 해석');
  lines.push('- 외국인 현물 ' + eok(f.model.supply ? f.model.supply.foreign : null) + ' · 기관 현물 ' + eok(f.model.supply ? f.model.supply.organ : null));
  lines.push('- [해석] 수급 숫자는 관제탑 실측이며, 해석 문구는 제미나이 응답이 없어 생략했습니다.');
  lines.push('');
  lines.push('🔥 주도 테마 & 대장주 (300억↑)');
  if (th.length) {
    th.forEach((t) => {
      lines.push('- ' + t.name + ' ' + pct(t.pct) + ' — 구성 ' + t.count + '종목 중 상승 ' + t.rise + ' · 하락 ' + t.fall);
      (t.leaders || []).forEach((x, i) => lines.push('- ' + (i === 0 ? '대장 ' : '대금 상위 ') + x.name + ' ' + pct(x.pct) + ' (' + Number(x.eok).toLocaleString('en-US') + '억)'));
    });
  } else {
    lines.push('- 주도 테마를 받지 못했습니다 — 종목·테마를 지어내지 않습니다.');
  }
  lines.push('');
  lines.push('🧭 대응 시나리오');
  if (f.model.delta && f.model.delta.prevLabel) {
    lines.push('- 직전 ' + f.model.delta.prevLabel + ' 대비: 코스피 ' + pct(f.model.delta.kospiPctPrev) + ' → ' + pct(f.model.delta.kospiPctNow) +
      (f.model.delta.dForeign != null ? ' · 외인 ' + (f.model.delta.dForeign > 0 ? '+' : '') + Math.round(f.model.delta.dForeign).toLocaleString('en-US') + '억' : ''));
  }
  lines.push('- 지금 위치: ' + (k.name || '코스피') + ' ' + (k.value || '—') + ' (' + pct(k.pct) + ')' + (lead ? ' · 대장 ' + lead.name + ' ' + pct(lead.pct) : ''));
  lines.push('- ① 외인 수급이 플러스로 돌아서면: 대장 테마 중심으로 눌림 분할만 검토합니다.');
  lines.push('- ② 수급이 엇갈리면: 관망하며 대금 300억↑ 대장주만 눈에 담습니다.');
  lines.push('- ③ 외인·기관이 같이 팔면: 비중을 줄이고 추격·물타기를 하지 않습니다.');
  lines.push('- 피할 것: 확인되지 않은 테마 추격 매수.');
  lines.push('- 체크포인트: 다음 정시 브리핑의 외인 현·선물 방향.');
  return lines.join('\n');
}

/** 본문 숫자가 FACTS 에 실제로 있는 값인지 대조 — 지어낸 수치를 그대로 복사하지 않게 경고한다. */
function tgAuditNumbers(text, factsText) {
  const pool = (String(factsText || '').replace(/,/g, '').match(/\d+(?:\.\d+)?/g) || []).map(Number);
  const out = [];
  const seen = {};
  const re = /(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(%p|%|억|조|원|계약|종목)?/g;
  let m;
  while ((m = re.exec(String(text || '')))) {
    const raw = m[1];
    const unit = m[2] || '';
    const val = Number(raw.replace(/,/g, ''));
    if (!Number.isFinite(val)) continue;
    if (!unit && raw.indexOf(',') < 0 && raw.indexOf('.') < 0 && val < 10) continue;
    const key = raw + unit;
    if (seen[key]) continue;
    seen[key] = 1;
    const ok = pool.some((p) => Math.abs(p - val) <= 0.011 || (p && Math.abs(p - val) <= Math.abs(p) * 0.0051));
    if (!ok && out.length < 8) out.push(raw + unit);
  }
  return out;
}

function tgFit(text, limit) {
  const t = String(text || '');
  const lim = limit || 3900;
  if (t.length <= lim) return t;
  let cut = t.slice(0, lim);
  const idx = cut.lastIndexOf('\n');
  if (idx > lim * 0.6) cut = cut.slice(0, idx);
  return cut.trim() + '\n… (분량 한도로 이하 생략)';
}

async function handleTelegramLiveGen(req, res, body, keyConfigured) {
  const started = Date.now();
  const base = foxOrigin(req);
  const now = foxNow();
  const [stock, tabs, flow] = await Promise.all([
    foxJsonSoft(base + '/api/stock-live', 16000, 8000),
    foxJsonSoft(base + '/api/tabs-live?fresh=1', 16000, 8000),
    foxJsonSoft(base + '/data/flow_timeline_today.json', 9000, 12000),
  ]);
  if (!stock && !tabs) {
    return send(res, 200, {
      ok: false, mode: 'telegram-live-gen', reason: 'no_data',
      message: '관제탑·지수 실측을 받지 못해 속보를 쓰지 않았습니다. 잠시 뒤 다시 눌러 주세요.',
    });
  }
  const f = tgLiveFacts(stock, tabs, flow, now);
  const header = tgLiveHeader(now, tabs);
  const notes = [];
  let outBody = '';
  let model_used = PRIMARY_MODEL;
  let generator = 'rule';
  let ge = null;

  if (keyConfigured) {
    try {
      const out = await generate({ system: tgLiveSystem(), user: tgLiveUser(f.text), temperature: 0.35, maxTokens: 4096, plain: true }, started + DEADLINE_MS);
      model_used = out.model;
      const cleaned = tgLiveClean(out.text);
      const missing = tgLiveMissing(cleaned);
      if (cleaned.length >= 400 && !missing.length) {
        outBody = cleaned;
        generator = 'gemini';
      } else if (cleaned.length >= 400) {
        outBody = cleaned;
        generator = 'gemini_partial';
        notes.push('블록 누락(' + missing.join(', ') + ') — 빠진 블록은 확인해 주세요.');
      } else {
        notes.push('모델 응답이 짧아 규칙 본문으로 대체했습니다.');
      }
    } catch (err) {
      ge = String((err && err.message) || err).slice(0, 160);
      notes.push((err && err.code === 'quota_exceeded')
        ? 'Gemini 무료 한도를 다 써서 실측 규칙 본문으로 썼습니다.'
        : 'Gemini 응답을 받지 못해 실측 규칙 본문으로 썼습니다(' + ge + ').');
    }
  } else {
    notes.push('GEMINI_API_KEY 가 없어 실측 규칙 본문으로 썼습니다.');
  }
  if (!outBody) {
    outBody = tgLiveRuleBody(f, now);
    generator = 'rule';
  }
  const badNums = tgAuditNumbers(outBody, f.text);
  if (badNums.length) {
    notes.push('⚠️ 실측 자료에 없는 숫자: ' + badNums.join(', ') + ' — 텔레그램에 올리기 전에 그 줄을 확인해 주세요.');
  }
  const text = tgFit(header + '\n' + outBody);
  return send(res, 200, {
    ok: true,
    mode: 'telegram-live-gen',
    header: header,
    body: outBody,
    text: text,
    chars: text.length,
    generator: generator,
    asOf: now.hhmm,
    asOfLabel: now.label,
    generatedAtKst: now.label,
    elapsedMs: Date.now() - started,
    model: model_used,
    sessionLabel: f.model.sessionLabel || '',
    sessionPhase: f.model.phase || '',
    data: { indices: f.model.indices, supply: f.model.supply, themes: f.themes, delta: f.model.delta },
    notes,
    geminiError: ge || undefined,
    how: 'GET ?mode=telegram-live-gen · POST { mode:\'telegram-live-gen\' } → { header, body, text }',
  });
}

/* ---------------------------------------------------------------- 📐 에디토리얼 도표 — 글 → 구조
 *
 *  POST /api/content-ai { mode:'diagram-gen', text, title?, archetype? }
 *  GET  /api/content-ai?mode=diagram-gen&text=…&archetype=…
 *    → { ok, archetype, title, subtitle, data:{…}, source:'gemini', model, audit, meta }
 *
 *  그림은 브라우저(스튜디오 📐 인포그램 탭)가 SVG 로 그린다. 이 핸들러는 '구조'만 만든다.
 *
 *  원칙 (cathrynlavery/diagram-design · tt-a1i/archify 를 이 앱에 맞게 옮김)
 *   · 글에 없는 숫자·고유명사·사실을 만들지 않는다 — 사실은 입력 글 안에만 있다(audit 로 대조해 알린다).
 *   · 노드는 3~9개. 더 많으면 합치고 버린다 — '삭제'가 도표의 품질이다.
 *   · subtitle 은 결론 한 줄(conclusion first), 라벨은 명사구. 긴 문장을 칸에 밀어 넣지 않는다.
 *   · Gemini 가 없거나 JSON 이 깨지면 ok:false 로 돌려주고, 브라우저가 규칙 구조화로 그린다.
 */
const DG_MAX_CHARS = 12000;
const DG_ARCHS = ['flow', 'compare', 'timeline', 'arch', 'matrix', 'score'];
const DG_SCHEMA = {
  type: 'object',
  properties: {
    archetype: { type: 'string', description: 'flow | compare | timeline | arch | matrix | score 중 하나' },
    title: { type: 'string', description: '도표 제목, 32자 이내' },
    subtitle: { type: 'string', description: '결론 한 줄 — 이 도표를 보면 무엇을 알 수 있는지, 60자 이내' },
    note: { type: 'string', description: '읽는 데 필요한 주의 한 줄(없으면 빈 문자열)' },
    steps: {
      type: 'array', description: 'flow 전용 — 원인에서 결과로 가는 단계 3~6개',
      items: { type: 'object', properties: { label: { type: 'string' }, sub: { type: 'string' } } },
    },
    compare: {
      type: 'object',
      properties: {
        aTitle: { type: 'string' }, bTitle: { type: 'string' },
        verdict: { type: 'string', description: '비교의 결론 한 줄(글에 있으면)' },
        rows: {
          type: 'array', description: '같은 기준으로 나란히 — 3~7행',
          items: {
            type: 'object',
            properties: { k: { type: 'string', description: '비교 기준(짧은 명사구)' }, a: { type: 'string', description: 'A의 값' }, b: { type: 'string', description: 'B의 값' } },
            required: ['k', 'a', 'b'],
          },
        },
      },
    },
    events: {
      type: 'array', description: 'timeline 전용 — 시간 순서 3~7개',
      items: { type: 'object', properties: { when: { type: 'string', description: '날짜·시각, 12자 이내' }, label: { type: 'string' }, detail: { type: 'string' } } },
    },
    layers: {
      type: 'array', description: 'arch 전용 — 위층부터 2~4층',
      items: { type: 'object', properties: { name: { type: 'string' }, blocks: { type: 'array', items: { type: 'string' } } } },
    },
    matrix: {
      type: 'object',
      properties: {
        xTitle: { type: 'string' }, yTitle: { type: 'string' },
        xLow: { type: 'string' }, xHigh: { type: 'string' }, yLow: { type: 'string' }, yHigh: { type: 'string' },
        quadrants: {
          type: 'array', description: '좌상 · 우상 · 좌하 · 우하 순서로 4개',
          items: { type: 'object', properties: { name: { type: 'string' }, items: { type: 'array', items: { type: 'string' } } } },
        },
        points: {
          type: 'array', description: '축 위에 찍을 점(선택) — x·y 는 0~1',
          items: { type: 'object', properties: { label: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' } } },
        },
      },
    },
    metrics: {
      type: 'array', description: 'score 전용 — 핵심 수치 2~6개',
      items: { type: 'object', properties: { label: { type: 'string' }, value: { type: 'string' }, unit: { type: 'string' }, note: { type: 'string' } } },
    },
  },
  required: ['archetype', 'title', 'subtitle'],
};

const DG_SKEL = {
  flow: '{"archetype":"flow","title":"","subtitle":"","steps":[{"label":"","sub":""},{"label":"","sub":""},{"label":"","sub":""}]}',
  compare: '{"archetype":"compare","title":"","subtitle":"","compare":{"aTitle":"","bTitle":"","verdict":"","rows":[{"k":"","a":"","b":""},{"k":"","a":"","b":""},{"k":"","a":"","b":""}]}}',
  timeline: '{"archetype":"timeline","title":"","subtitle":"","events":[{"when":"","label":"","detail":""},{"when":"","label":"","detail":""},{"when":"","label":"","detail":""}]}',
  arch: '{"archetype":"arch","title":"","subtitle":"","layers":[{"name":"","blocks":["",""]},{"name":"","blocks":["",""]}]}',
  matrix: '{"archetype":"matrix","title":"","subtitle":"","matrix":{"xTitle":"","yTitle":"","xLow":"","xHigh":"","yLow":"","yHigh":"","quadrants":[{"name":"","items":[""]},{"name":"","items":[""]},{"name":"","items":[""]},{"name":"","items":[""]}]}}',
  score: '{"archetype":"score","title":"","subtitle":"","metrics":[{"label":"","value":"","unit":"","note":""},{"label":"","value":"","unit":"","note":""}]}',
};
const DG_WHEN = {
  flow: '원인 → 영향 → 결과의 사슬. steps 3~6개.',
  compare: '같은 기준으로 둘을 나란히. rows 3~7행, 각 행은 k(기준)·a·b 모두 채운다.',
  timeline: '날짜·시각 순서. events 3~7개.',
  arch: '층과 구성 요소. layers 2~4층(위층부터).',
  matrix: '두 축 위의 자리. quadrants 는 반드시 4개 — 좌상·우상·좌하·우하 순서.',
  score: '핵심 수치. metrics 2~6개 — value 는 숫자와 단위만(예: 12.4조원).',
};

function dgPrompt(text, title, want) {
  const fixed = DG_ARCHS.indexOf(want) >= 0 ? want : '';
  const sys = '너는 글을 편집 도표 데이터로 바꾼다. 칸에는 값만 쓴다 — 생각·설명·주석·메모를 칸에 쓰지 않는다.';
  const lines = [
    fixed ? '도표 유형은 ' + fixed + ' 하나다. ' + DG_WHEN[fixed] : '글에 맞는 유형을 하나 고른다(flow·compare·timeline·arch·matrix·score).',
    '글에 없는 숫자·고유명사는 금지. 숫자는 글에 적힌 그대로.',
    'label 은 명사구 24자 이내, 나머지 칸은 40자 이내 한 줄.',
    'title 32자 이내, subtitle 은 결론 한 줄 60자 이내.',
    '글에 근거가 없는 칸은 빈 문자열("").',
  ];
  let user = lines.join('\n') + '\n\n[글]\n' + text + '\n\n';
  if (fixed) {
    user += '이 모양 그대로 JSON 하나만 낸다(빈 칸을 채운다):\n' + DG_SKEL[fixed];
  } else {
    user += '아래 중 하나의 모양으로 JSON 하나만 낸다:\n' + DG_ARCHS.map((k) => DG_SKEL[k]).join('\n');
  }
  /* 약한 lite 모델은 이 작업에서 칸 안에 혼잣말을 반복하곤 한다 — 먼저 건강한 상위 모델부터 시도한다. */
  return {
    system: sys, user, schema: DG_SCHEMA, maxTokens: 2400, temperature: 0.3,
    models: [PRIMARY_MODEL, 'gemini-3.6-flash', 'gemini-3.7-flash', 'gemini-3.5-flash', 'gemini-3-flash-preview'],
  };
}

function dgCut(v, n) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n); }
function dgNum(v) { const x = Number(v); return isFinite(x) ? Math.max(0, Math.min(1, x)) : 0; }

/** 모델 JSON → 브라우저가 그릴 수 있는 최소 구조로 정리한다(빈 유형은 버린다). */
function dgNorm(raw, want) {
  const r = raw && typeof raw === 'object' ? raw : {};
  let a = dgCut(r.archetype, 12).toLowerCase();
  if (DG_ARCHS.indexOf(a) < 0) a = DG_ARCHS.indexOf(want) >= 0 ? want : 'flow';
  const out = {
    archetype: a,
    title: dgCut(r.title, 40),
    subtitle: dgCut(r.subtitle, 90),
    note: dgCut(r.note, 120),
  };
  if (a === 'flow') {
    out.steps = arr(r.steps, 6).map((x) => ({ label: dgCut(x && x.label, 34), sub: dgCut(x && x.sub, 70) })).filter((x) => x.label);
  } else if (a === 'compare') {
    const c = r.compare && typeof r.compare === 'object' ? r.compare : {};
    out.compare = {
      aTitle: dgCut(c.aTitle, 26) || 'A안',
      bTitle: dgCut(c.bTitle, 26) || 'B안',
      verdict: dgCut(c.verdict, 120),
      rows: arr(c.rows, 7)
        .filter((x) => x && typeof x.k === 'string' && x.k.length <= 40 && (x.a || x.b))
        .map((x) => ({ k: dgCut(x.k, 20), a: dgCut(x.a, 46), b: dgCut(x.b, 46) })),
    };
  } else if (a === 'timeline') {
    out.events = arr(r.events, 7).map((x) => ({ when: dgCut(x && x.when, 14), label: dgCut(x && x.label, 40), detail: dgCut(x && x.detail, 70) })).filter((x) => x.label);
  } else if (a === 'arch') {
    out.layers = arr(r.layers, 4).map((x) => ({ name: dgCut(x && x.name, 16), blocks: arr(x && x.blocks, 4).map((b) => dgCut(b, 22)).filter(Boolean) })).filter((x) => x.name);
  } else if (a === 'matrix') {
    const m = (r.matrix && typeof r.matrix === 'object') ? r.matrix : r;
    out.matrix = {
      xTitle: dgCut(m.xTitle, 24), yTitle: dgCut(m.yTitle, 24),
      xLow: dgCut(m.xLow, 8) || '낮음', xHigh: dgCut(m.xHigh, 8) || '높음',
      yLow: dgCut(m.yLow, 8) || '낮음', yHigh: dgCut(m.yHigh, 8) || '높음',
      quadrants: arr(m.quadrants || r.quadrants, 4).map((q) => {
        if (typeof q === 'string') return { name: dgCut(q, 20), items: [] };
        return { name: dgCut(q && (q.name || q.title), 20), items: arr(q && (q.items || q.list), 3).map((x) => dgCut(x && (x.label || x.name) || x, 20)).filter(Boolean) };
      }).filter((q) => q.name),
      points: arr(m.points || r.points, 8).map((p) => ({ label: dgCut(p && (p.label || p.name), 20), x: dgNum(p && p.x), y: dgNum(p && p.y) })).filter((p) => p.label),
    };
  } else if (a === 'score') {
    out.metrics = arr(r.metrics, 6).map((m) => {
      let val = dgCut(m && m.value, 40);
      let note = dgCut(m && m.note, 40);
      /* 모델이 '12.4조원오른수치인8%증가전' 처럼 숫자 뒤에 설명을 붙여 보내면 숫자·단위만 값으로 남기고 나머지는 note 로 */
      const mm = val.match(/^([+-]?[\d.,]+\s*(?:%p|%|조원|억원|만원|원|조|억|건|명|배|개|pt)?)/);
      if (mm && mm[1] && mm[1].length < val.length - 2) {
        const rest = val.slice(mm[1].length).trim();
        val = mm[1].trim();
        if (!note && rest.length <= 40) note = rest;
      }
      return { label: dgCut(m && m.label, 20), value: dgCut(val, 16), unit: dgCut(m && m.unit, 6), note: note };
    }).filter((m) => m.label && m.value);
  }
  return out;
}

/** 모델이 칸 안에서 혼잣말을 반복하거나 토큰이 폭주한 출력 — 그리면 안 되는 값이다. */
function dgDegenerate(d) {
  const flat = [];
  const walk = (v) => {
    if (v == null) return;
    if (typeof v === 'string') { flat.push(v); return; }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (typeof v === 'object') { Object.keys(v).forEach((k) => walk(v[k])); }
  };
  walk(d);
  return flat.some((str) => str.length > 80 || /[\n\r]/.test(str) || /(.{10,})\1{2,}/.test(str)
    || /(이 모양|archetype|빈 칸|원문 그대로|JSON 하나만)/.test(str));
}

function dgNodeCount(d) {
  if (!d) return 0;
  if (d.archetype === 'flow') return (d.steps || []).length;
  if (d.archetype === 'compare') return ((d.compare || {}).rows || []).length;
  if (d.archetype === 'timeline') return (d.events || []).length;
  if (d.archetype === 'arch') return (d.layers || []).length;
  if (d.archetype === 'matrix') return ((d.matrix || {}).quadrants || []).length + (((d.matrix || {}).points || []).length ? 1 : 0);
  if (d.archetype === 'score') return (d.metrics || []).length;
  return 0;
}

/** 도표 문구에 나온 숫자가 입력 글에도 있는지 — 없으면 '확인 필요'로 알린다(지우지는 않는다). */
function dgAudit(d, text) {
  const flat = [];
  const walk = (v) => {
    if (v == null) return;
    if (typeof v === 'string') { flat.push(v); return; }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (typeof v === 'object') { Object.keys(v).forEach((k) => walk(v[k])); }
  };
  walk(d);
  const src = String(text || '').replace(/,/g, '');
  const seen = new Set();
  const bad = [];
  flat.join(' ').replace(/(\d+(?:\.\d+)?)/g, (m) => {
    if (seen.has(m)) return m;
    seen.add(m);
    if (src.indexOf(m) < 0) bad.push(m);
    return m;
  });
  return { total: seen.size, unsupported: bad.slice(0, 8) };
}

async function handleDiagramGen(req, res, body, keyConfigured) {
  const started = Date.now();
  const now = foxNow();
  let want = s(body && body.archetype, 12).toLowerCase();
  if (DG_ARCHS.indexOf(want) < 0) want = 'auto';
  const title = s(body && body.title, 60);
  const text = s(body && body.text, DG_MAX_CHARS);
  if (text.replace(/\s/g, '').length < 12) {
    return send(res, 200, {
      ok: false, mode: 'diagram-gen', reason: 'text_too_short',
      message: '글을 12자 이상 붙여넣어 주세요.',
    });
  }
  if (!keyConfigured) {
    return send(res, 200, {
      ok: false, mode: 'diagram-gen', reason: 'no_key',
      message: 'GEMINI_API_KEY 가 없어 AI 구조화를 쓸 수 없습니다 — 규칙 구조화로 그려 주세요.',
    });
  }
  let parsed = null;
  let modelUsed = PRIMARY_MODEL;
  let ge = null;
  try {
    const out = await generate(dgPrompt(text, title, want), started + DEADLINE_MS);
    modelUsed = out.model || PRIMARY_MODEL;
    parsed = extractJson(out.text);
  } catch (err) {
    ge = String((err && err.message) || err).slice(0, 160);
  }
  if (!parsed) {
    /* JSON 이 깨졌을 때 한 번만 더 — 짧게, 스키마 그대로, 온도 낮게. (실패하면 브라우저가 규칙 구조화) */
    try {
      const p2 = dgPrompt(text, title, want);
      p2.user = p2.user + '\n\n[다시] 위 JSON 을 아주 짧게. 각 칸은 40자 이내, 설명문 금지. JSON 하나만.';
      p2.maxTokens = 2000;
      p2.temperature = 0.15;
      const out2 = await generate(p2, started + 22000);
      const parsed2 = extractJson(out2.text);
      if (parsed2) { parsed = parsed2; modelUsed = out2.model || modelUsed; ge = null; }
    } catch (e2) { if (!ge) ge = String((e2 && e2.message) || e2).slice(0, 160); }
  }
  if (!parsed) {
    let raw = '';
    if (process.env.DG_DEBUG === '1') {
      try { const o = await generate(dgPrompt(text, title, want), Date.now() + 20000); raw = String(o && o.text || '').slice(0, 900); } catch (e) { raw = 'retry:' + String(e && e.message || e).slice(0, 200); }
    }
    return send(res, 200, {
      ok: false, mode: 'diagram-gen',
      reason: ge ? 'gemini_failed' : 'bad_json',
      message: ge || '모델이 JSON 구조를 주지 않았습니다.',
      model: modelUsed,
      raw: raw || undefined,
    });
  }
  let data = dgNorm(parsed, want);
  /* 출력이 망가졌거나(칸 안 혼잣말·반복) 구조가 비었으면 한 번만 더, 아주 짧게. 그래도 안 되면 그리지 않는다. */
  if (dgDegenerate(data) || dgNodeCount(data) < 2) {
    try {
      const p3 = dgPrompt(text, title, want);
      p3.user += '\n\n[다시] 칸마다 짧은 값 하나만. 같은 말을 반복하지 않는다. 빈 칸(구조)이 없도록 채운다. JSON 하나만.';
      p3.temperature = 0.05;
      p3.maxTokens = 1600;
      const out3 = await generate(p3, started + 22000);
      const parsed3 = extractJson(out3.text);
      if (parsed3) {
        const d3 = dgNorm(parsed3, want);
        if (!dgDegenerate(d3) && dgNodeCount(d3) >= 2) { data = d3; modelUsed = out3.model || modelUsed; }
      }
    } catch (e3) {}
    if (dgDegenerate(data)) {
      return send(res, 200, {
        ok: false, mode: 'diagram-gen', reason: 'unstable',
        message: 'AI 응답이 지금 불안정합니다(글자 반복) — 규칙 구조화로 그려 주세요.',
        model: modelUsed,
      });
    }
  }
  if (title) data.title = dgCut(title, 40);
  const notes = [];
  if (!data.title) data.title = '편집 도표';
  if (dgNodeCount(data) < 2) {
    return send(res, 200, {
      ok: false, mode: 'diagram-gen', reason: 'too_thin',
      message: '글에서 도표로 만들 만한 구조를 찾지 못했습니다 — 줄을 나누거나 조금 더 길게 붙여넣어 주세요.',
      model: modelUsed,
      debug: process.env.DG_DEBUG === '1' ? { nodeCount: dgNodeCount(data), data: data, parsed: JSON.stringify(parsed).slice(0, 1200) } : undefined,
    });
  }
  const audit = dgAudit(data, text);
  if (audit.unsupported.length) {
    notes.push('글에 없는 숫자가 있습니다: ' + audit.unsupported.join(', ') + ' — 원문과 대조해 주세요.');
  }
  return send(res, 200, {
    ok: true,
    mode: 'diagram-gen',
    archetype: data.archetype,
    title: data.title,
    subtitle: data.subtitle,
    data,
    source: 'gemini',
    model: modelUsed,
    meta: now.label,
    audit,
    notes,
    debug: process.env.DG_DEBUG === '1' ? JSON.stringify(parsed).slice(0, 900) : undefined,
    elapsedMs: Date.now() - started,
    how: "POST { mode:'diagram-gen', text, title?, archetype?:'auto'|'flow'|'compare'|'timeline'|'arch'|'matrix'|'score' } → { ok, data }",
  });
}

module.exports = async function handler(req, res) {
  /* ☁️ 워커 벽 시계의 기준점 — 요청이 도착한 순간(본문 업로드 시간도 30초에 포함된다).
     generate() 가 이 값 + WALL_SAFE_MS 를 넘지 않도록 스스로 데드라인을 조인다. */
  reqStartedAt = Date.now();
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.end();
  }

  const keyConfigured = !!(process.env.GEMINI_API_KEY && String(process.env.GEMINI_API_KEY).trim());

  if (req.method === 'GET') {
    const u = new URL(req.url || '/', 'http://localhost');
    const act = s(u.searchParams.get('action'), 40);
    /* 🦊 폭스 컴퍼니 — rewrite 로 /api/company-task 가 /api/content-ai?mode=company-task 로 들어온다.
       GET 은 상태·부서 목록만(글쓰기는 POST). */
    /* 📊 인포그램 — GET ?mode=infographic-gen&slot=pre|lunch|close|after (그림은 브라우저가 그린다) */
    if (u.searchParams.get('mode') === 'infographic-gen' || u.searchParams.get('mode') === 'infographic_gen' || act === 'infographic') {
      return handleInfographic(req, res, {
        slot: u.searchParams.get('slot'),
        topic: u.searchParams.get('topic'),
        density: u.searchParams.get('density') || u.searchParams.get('infoDensity'),
        action: 'infographic',
      }, keyConfigured);
    }
    /* ✈️ 실시간 텔레그램 속보 — GET ?mode=telegram-live-gen */
    if (u.searchParams.get('mode') === 'telegram-live-gen' || u.searchParams.get('mode') === 'telegram_live_gen' || act === 'telegram-live') {
      return handleTelegramLiveGen(req, res, {}, keyConfigured);
    }
    /* 📐 에디토리얼 도표 — GET ?mode=diagram-gen&text=…&archetype=auto (짧은 글 시험용) */
    if (u.searchParams.get('mode') === 'diagram-gen' || u.searchParams.get('mode') === 'diagram_gen' || act === 'diagram') {
      return handleDiagramGen(req, res, {
        text: u.searchParams.get('text'),
        title: u.searchParams.get('title'),
        archetype: u.searchParams.get('archetype'),
      }, keyConfigured);
    }
    if (u.searchParams.get('mode') === 'company-task' || u.searchParams.get('mode') === 'company_task' || /\/api\/company-task\/?$/.test(u.pathname)) {
      const gAct = s(u.searchParams.get('action'), 30) || (act === 'office' ? 'office' : 'health');
      return handleCompanyTask(req, res, { action: gAct, googleBridgeUrl: u.searchParams.get('bridge') || '' }, keyConfigured);
    }
    /* 🔍 유튜브 실제 검색 — vercel.json rewrite 로 /api/youtube-search 가
       /api/content-ai?mode=youtube-search 로 들어온다.
       (Vercel Hobby 서버리스 함수 12개 한도 때문에 api/ 파일을 늘리지 않고 여기로 합쳤다.) */
    if (u.searchParams.get('mode') === 'youtube-search' || act === 'youtube_search') {
      return require('../lib/youtube-search')(req, res);
    }
    // 📸 사진 검색 — 블로그 생성과 별개로 GET 으로 쓴다(키 없이도 Wikimedia Commons 로 동작).
    if (act === 'photos') return handlePhotos(res, u);
    /* 📰 기사 후보 GET 별칭 — Gemini 없이 구글뉴스 RSS 제목·링크만 돌려준다.
       (폭스 컴퍼니 🔎 후보 탐색의 기사 후보가 무료 한도로 막힐 때의 실측 폴백 — 2026-12-04) */
    if (act === 'news-rss' || act === 'news_rss') {
      return handleNewsRss(res, u);
    }
    /* 🛍️ 쇼핑·🖼️ 이미지 검색 GET 별칭 — /api/content-ai?action=shopping-search&q=… */
    if (act === 'shopping-search' || act === 'shopping_search') {
      return handleShoppingSearch(res, { q: u.searchParams.get('q') || '', limit: u.searchParams.get('limit') || '' });
    }
    if (act === 'image-search' || act === 'image_search') {
      return handleImageSearch(res, { kind: u.searchParams.get('kind') || 'book', q: u.searchParams.get('q') || '', limit: u.searchParams.get('limit') || '' });
    }
    if (act === 'photo-dl') return handlePhotoDownload(res, u);
    /* 🛍️ 공식 제품 사진 — URL/상품명 · 원클릭 저장 프록시(화이트리스트) */
    if (u.searchParams.get('mode') === 'img-proxy' || u.searchParams.get('mode') === 'img_proxy' || act === 'img-proxy' || act === 'img_proxy' || act === 'image-proxy') return handleImageProxy(res, u);
    if (act === 'official-image' || act === 'official_image' || u.searchParams.get('mode') === 'official-image') {
      return handleOfficialProductImages(res, { q: u.searchParams.get('q') || u.searchParams.get('url') || '', limit: u.searchParams.get('limit') || '' });
    }
    if (act === 'fetch_official_photos' || act === 'official_photos') return handleOfficialPhotos(res, u);
    // 원클릭 다운로드 프록시 별칭: /api/content-ai?img_proxy=<이미지주소>
    if (u.searchParams.get('img_proxy')) return handlePhotoDownload(res, u);
    return send(res, 200, {
      ok: true,
      keyConfigured,
      /* 🔑 키 풀 상태 — 값은 절대 싣지 않고 '몇 개인지, 폴백이 있는지'만 */
      keyCount: geminiKeyPool().length,
      hasFallbackKey: !!(String(process.env.GEMINI_API_KEY_FALLBACK || '').trim()),
      model: PRIMARY_MODEL,
      fallbacks: FALLBACK_MODELS,
      actions: GEN_ACTIONS,
      work_dashboard: {
        actions: ['work_polish', 'work_parse', 'work_meeting'],
        polish: "POST { action:'work_polish', kind:'iss'|'wk', text:'메모' } → { ok, data:{ text } }",
        parse: "POST { action:'work_parse', text:'자연어 문장', mode:'meeting'(선택) } → { ok, data:{ kind, type, title, date, time, group, part, status, memo, summary, decisions[], actions[], todos[], run{} } }",
        meeting: "POST { action:'work_meeting', text:'전사문' } 또는 { action:'work_meeting', mime:'audio/mp4', data:'base64' } → { ok, data:{ transcript, title, summary, decisions[], actions[] } } — 음성 4MB·요청 본문 약 4.2MB 한도",
      },
      battery_research: {
        action: 'battery_research',
        how:
          "POST { action:'battery_research', q:'질문', notes:'대백과 발췌(선택)', lite:true|false } " +
          "→ { ok, queryEn, source:'openalex'|'crossref', papers:[{title,year,journal,authors,doi,cited,abstract}], answer:{headline,principle[],practice[],paperNotes[],cautions[]}, ai }",
        note: '논문은 OpenAlex → CrossRef 순으로 실제 조회한다. 논문·DOI를 지어내지 않는다.',
      },
      mentalist: {
        action: 'mentalist_coach',
        how:
          "POST { action:'mentalist_coach', level:'1'|'2'|'3', scenario:{title,scene,them,goal,hint,good[]}, line:'내 대답' } " +
          "→ { ok, data:{ score, good[], risky[{quote,why}], better[], next, tip } }",
        note: '마이크 연습실 코치. 새 함수 파일 없이 content-ai 안에서 처리한다(Vercel Hobby 12함수 한도).',
      },
      talk: {
        action: 'talk',
        how:
          "POST { action:'talk', lang:'en'|'ja'|'zh', tutor?, scene?, history:[{role:'ai'|'me', text}], text:'학습자 마지막 말' } " +
          "→ { ok, data:{ heard, reply, reply_kr, reply_reading, coach|null, hints:[{text,korean}] } }",
        note: 'Fox Talk 회화 튜터 — 개인 Gemini 키가 없는 앱이 이 서버 키로 대화를 이어 간다. 실패·한도(429)면 ok:false 로 돌려주고 앱은 내장 연습으로 이어 간다. GEMINI_API_KEY_TALK 가 있으면 talk 는 그 키를 쓴다.',
      },
      talk_exam: {
        action: 'talk_exam',
        how:
          "POST { action:'talk_exam', lang:'en'|'ja'|'zh', exam:'opic'|'sjpt'|'tsc', kind, question, answer, audio:{mimeType, data(base64)} } " +
          "→ { ok, data:{ heard, pronunciation, verdict, fixed, tip } }",
        note: 'Fox Talk 모의시험 문항 첨삭 — 녹음(4MB 이내 WEBM/M4A/MP3/WAV/OGG/AAC)을 inlineData 로 Gemini 에 넘겨 실제 음성을 듣고 받아쓰기·발음·강세·억양·성조를 교정한다. 오디오가 없으면 글만으로 첨삭.',
      },
      newsroom: {
        action: 'newsroom',
        how:
          "POST { action:'newsroom', op:'draft'|'repair'|'mind'|'check', prompt:'지시+자료' } " +
          "→ { ok, text, data(JSON|null), model, fellBack, elapsedMs }",
        note: '폭스 뉴스룸(정적 GitHub Pages)이 개인 Gemini 키 없이 쓰는 서버 AI — 부서 초안·품질 보완·사주 문답. op 화이트리스트 · 프롬프트 20,000자 상한 · system 프롬프트는 서버 고정.',
      },
      emoticon_studio: {
        page: 'https://emoticon-studio-pro.vercel.app',
        actions: ['emoticon_plan', 'emoticon_image'],
        plan: "POST { action:'emoticon_plan', charName, concept, visualPrompt, anthro, artStyle, anthroPrompt, artStylePrompt, preset:'basic'|'blogger'|'worker'|'couple', photo:{data,mimeType}(선택) } → { ok, data:{ charName, worldview, visualPrompt, ogqTitle, ogqTags[], slots[24]{text,desc,prompt,category} } }",
        seo: "POST { action:'emoticon_plan', mode:'seo', charName, concept } → { ok, data:{ kr, en, jp, tw } }",
        image: "POST { action:'emoticon_image', prompt, mode:'sticker'|'sheet'|'edit', aspectRatio:'1:1'|'16:9', engine:'auto'|'gemini'|'pollinations', seed, reference:{data,mimeType} | image:{data,mimeType} } → { ok, usedEngine:'gemini'|'pollinations', fallbackReason, reason:'gemini_image_quota'|'free_limit', retryAfterSec, model, mime, data(base64) } — 기준 캐릭터를 함께 넘기고 'NO text · pure white background' 를 강제한다. auto 는 Gemini 우선 → 실패 시 무료 Pollinations 폴백.",
      },
      shorts_editor: {
        page: '/shorts-editor.html',
        actions: ['shorts_analyze', 'shorts_rewrite', 'shorts_tts', 'shorts_style_clone'],
        analyze: "POST { action:'shorts_analyze', tone:'energetic'|'docu'|'touching'|'sad'|'happy'|'vlog'|'info'|'dramatic', hint:'방향', clips:[{name,duration,width,height,frames:[{tSec,data(base64 jpeg)}]}] } → { ok, data:{ storyArc, youtubeTitle, youtubeDescription, bgmMood, hookOptions[{type,text}], segments[] } } — 키프레임 최대 15장·후킹 3안(curiosity/direct/twist)",
        rewrite: "POST { action:'shorts_rewrite', narration, subtitle, tone } → { ok, data:{ narration, subtitle } }",
        tts: "POST { action:'shorts_tts', text, voiceId?, key? } → { ok, audio(base64), alignment } / 키 없으면 reason:'no_eleven_key' → /api/tts 무료 성우 사용",
        style_clone: "POST { action:'shorts_style_clone', image:{mimeType:'image/jpeg|png|webp', data(base64)} } → { ok, data:{ backgroundTone:'dark'|'white'|'blur', backgroundColor, textColor, accentColor, boxStyle:'none'|'soft'|'solid', captionStyle:'capcut'|'neon'|'pop'|'minimal', motion:'fade'|'slam'|'karaoke'|'slide', lut, note } } — 레퍼런스 쇼츠 캡처 1장에서 스타일을 뽑아 앱이 바로 적용(거절 시 앱은 Canvas 픽셀 팔레트로 폴백)",
      },
      youtube: {
        action: 'youtube_transcript',
        how: "POST { action:'youtube_transcript', url:'https://youtu.be/…' } → { ok, title, author, lengthSec, langLabel, auto, route, text, errors[] }",
        note: '자막을 못 받으면 ok:false + reason(no_captions / not_found) 과 제목·설명만 돌려준다.',
      },
      summary: {
        action: 'summarize',
        how:
          "POST { action:'summarize', kind:'youtube'|'doc'|'media', mode:'three'|'timeline'|'table'|'handoff', " +
          "url(유튜브) | text(문서·자막 붙여넣기) | media:{name,mimeType,data(base64),durationSec} (MP4·WEBM·MP3·M4A, 4MB 이하), focus } " +
          "→ { ok, data:{ title, headline, three[], timeline[], facts[], actions[], blog, shorts, markdown }, source }",
        limits: '본문 ' + SUMMARY_TEXT_MAX.toLocaleString('en-US') + '자 · 영상/음성 4MB · 요청 본문 약 4.2MB',
      },
      brief: {
        actions: ['brief_report', 'brief_chat'],
        report:
          "POST { action:'brief_report', sources:[{type:'youtube'|'url'|'pdf'|'image'|'text'|'media', title, content, image?{mimeType,data}, media?{mimeType,data}}], " +
          "compare:true|false, focus } → { ok, data:{ title, subtitle, densityScore, timeSaved, skipGuide, lenses{executive[],practitioner[],beginner[]}, kpis[], " +
          "chart{title,type:'bar'|'line',labels[],values[]}, mermaid, sections[], table{title,headers[],rows[][]}, fiveLineBrief[], factChecks[], relatedLinks[], markdown } }",
        chat: "POST { action:'brief_chat', question, report:{title,lenses,sections,fiveLineBrief,factChecks}, sources:[{title,content}] } → { ok, answer, followups[] }",
        limits: '소스 ' + BRIEF_SRC_MAX + '개 · 소스당 ' + BRIEF_ITEM_CHARS.toLocaleString('en-US') + '자 · 합계 ' + BRIEF_TOTAL_CHARS.toLocaleString('en-US') + '자 · 이미지 4장 · 영상 1개',
      },
      photos: {
        pixabay: !!(process.env.PIXABAY_API_KEY && String(process.env.PIXABAY_API_KEY).trim()),
        commons: true,
        kto: !!(process.env.KTO_API_KEY || process.env.TOUR_API_KEY),
        how: 'GET ?action=photos&q=검색어&n=6 → { ok, source, photos[] } / ?action=photo-dl&u=이미지주소&name=파일명.jpg',
        official:
          'GET ?action=fetch_official_photos&url=https://…(공식 홈페이지) 또는 &place=장소명 → { ok, title, photos[], sources[] } — 사설 IP·localhost·비http는 SSRF 차단',
        inline_images: 'POST { action:"blog", photos:[{ name, mime, data(base64), memo }] } — 최대 ' + MAX_INLINE_IMAGES + '장, Gemini 멀티모달',
      },
    });
  }

  if (req.method !== 'POST') {
    return send(res, 405, { ok: false, reason: 'method_not_allowed', message: 'POST 만 지원합니다.' });
  }

  let body;
  try {
    body = await readJson(req);
  } catch (err) {
    if (err && err.code === 'body_too_large') {
      return send(res, 413, {
        ok: false,
        reason: 'body_too_large',
        message:
          '첨부가 커서 서버가 요청을 거절했습니다(요청 본문 한도 약 4.2MB). 영상·음성은 base64 로 보내져 원본의 약 1.33배로 커집니다 — ' +
          '3MB 이하로 줄이거나, 소리만 필요한 경우 음성만 짧게 잘라 다시 올려 주세요.',
      });
    }
    return send(res, 400, { ok: false, reason: err.code || 'bad_body', message: '요청 본문을 읽지 못했습니다.' });
  }

  const action = s(body.action, 30);
  const reqMode = s(body.mode, 30);
  /* 📊 인포그램 — POST { mode:'infographic-gen', slot } */
  if (reqMode === 'infographic-gen' || reqMode === 'infographic_gen' || action === 'infographic' || action === 'infographic_gen') {
    return handleInfographic(req, res, body, keyConfigured);
  }
  /* 📐 에디토리얼 도표 — POST { mode:'diagram-gen', text, title, archetype } */
  if (reqMode === 'diagram-gen' || reqMode === 'diagram_gen' || action === 'diagram' || action === 'diagram_gen') {
    return handleDiagramGen(req, res, body, keyConfigured);
  }
  /* ✈️ 실시간 텔레그램 속보 — POST { mode:'telegram-live-gen' } */
  if (reqMode === 'telegram-live-gen' || reqMode === 'telegram_live_gen' || action === 'telegram-live' || action === 'telegram_live_gen') {
    return handleTelegramLiveGen(req, res, body, keyConfigured);
  }
  /* 🦊 폭스 컴퍼니 — POST /api/company-task (rewrite: mode=company-task)
     { action:'office' | 'facts' | 'write' | 'health', dept, task } */
  if (
    reqMode === 'company-task' || reqMode === 'company_task' ||
    action === 'company_task' || action === 'company-task' ||
    new URL(req.url || '/', 'http://localhost').searchParams.get('mode') === 'company-task' ||
    /\/api\/company-task\/?$/.test(new URL(req.url || '/', 'http://localhost').pathname)
  ) {
    return handleCompanyTask(req, res, body, keyConfigured);
  }
  /* 🔍 유튜브 실제 검색 POST — /api/youtube-search 로 들어온 JSON body 를 그대로 넘긴다.
     rewrite 목적지의 ?mode=youtube-search 는 URL 로 오므로 body.mode 와 함께 확인한다. */
  if (reqMode === 'youtube-search' || reqMode === 'youtube_search' ||
      new URL(req.url || '/', 'http://localhost').searchParams.get('mode') === 'youtube-search') {
    req.body = body; // 이미 읽은 본문을 그대로 넘긴다(스트림 재독 방지)
    return require('../lib/youtube-search')(req, res);
  }
  // ⚡ 실시간 즉석 브리핑 — 프론트가 방금 받은 실측 JSON(facts)으로 그 시각 브리핑을 만든다.
  //    Gemini 가 죽어도 실측 조립 요약을 200 으로 돌려준다(빈 화면 금지).
  if (reqMode === 'live_briefing' || action === 'live_briefing') {
    return handleLiveBriefing(res, body, keyConfigured);
  }
  // 🧠 종목 1초 해석 — 체커가 보낸 실측 사실만으로 2~3줄. 키가 없어도 규칙 요약을 200 으로 돌려준다.
  if (reqMode === 'stock_insight' || action === 'stock_insight') {
    return handleStockInsight(res, body, keyConfigured);
  }
  // 🔋 이차전지 논문 리서치 — OpenAlex/CrossRef 실논문 메타데이터 + 대백과 발췌로만 해석한다.
  if (reqMode === 'battery_research' || action === 'battery_research') {
    return handleBatteryResearch(res, body, keyConfigured);
  }
  // 🖼️ 무료 실사 사진 검색 — 키가 없어도(영어 검색어면) 동작한다. 한글 검색어만 Gemini 로 영어 번역을 시도한다.
  if (action === 'photo_search' || action === 'photos' || reqMode === 'photo_search') {
    return handlePhotoSearch(res, body, keyConfigured);
  }
  // 🌐 공식 페이지 사진 — Gemini 키와 무관하게 먼저 처리한다(키 없이도 동작).
  if (action === 'fetch_official_photos' || action === 'official_photos') {
    const qp = new URLSearchParams();
    qp.set('url', s(body.url, 600));
    qp.set('place', s(body.place || body.q, 80));
    qp.set('n', String(Math.min(OFFICIAL_MAX_IMAGES, Math.max(3, Math.trunc(num(body.n, 8))))));
    return handleOfficialPhotos(res, { searchParams: qp });
  }
  // 유튜브 자막은 Gemini 호출이 아니라서 키 설정과 무관하게 먼저 처리한다.
  if (action === 'youtube_transcript') return handleYoutubeTranscript(res, body);
  // 🎬 쇼츠 전용 편집기 — 키프레임 스토리 분석 · 컷 리라이팅 · (선택) ElevenLabs 성우
  if (action === 'shorts_analyze') return handleShortsAnalyze(res, body, keyConfigured);
  if (action === 'shorts_rewrite') return handleShortsRewrite(res, body, keyConfigured);
  if (action === 'shorts_tts') return handleShortsTts(res, body);
  /* 🧬 레퍼런스 스타일 클로너 — 쇼츠 캡처 1장 → 배경 톤·자막색·포인트색·박스·모션 */
  if (action === 'shorts_style_clone' || action === 'style_clone') return handleShortsStyleClone(res, body, keyConfigured);
  // 💡 아이디어 → AI 쇼츠 (shorts-studio-pro 통합) — 이미지 프록시는 Gemini 키와 무관하게 먼저 처리한다.
  if (action === 'idea_topics') return handleIdeaTopics(res, body, keyConfigured);
  if (action === 'idea_story') return handleIdeaStory(res, body, keyConfigured);
  if (action === 'idea_prompt_edit') return handleIdeaPromptEdit(res, body, keyConfigured);
  if (action === 'idea_image' || action === 'idea_image_proxy') return handleIdeaImage(res, body);
  if (action === 'idea_url_extract') return handleIdeaUrlExtract(res, body);
  if (action === 'idea_viral_score') return handleIdeaViralScore(res, body, keyConfigured);
  if (action === 'idea_hooks') return handleIdeaHooks(res, body, keyConfigured);
  if (action === 'idea_translate') return handleIdeaTranslate(res, body, keyConfigured);
  // 🎨 이모티콘 스튜디오 AI Pro — 24종 기획 · 기준 캐릭터 고정 이미지(레퍼런스+글씨금지)
  if (action === 'emoticon_plan') return handleEmoticonPlan(res, body, keyConfigured);
  if (action === 'emoticon_image') return handleEmoticonImage(res, body);
  if (action === 'aura_compose') return handleAuraCompose(res, body, keyConfigured);
  // 🔍 생활·수익 5개 카테고리 — 오늘의 추천 후보(Google Search 그라운딩, 실패는 정직하게 알림)
  // 📄 원문 딥 리서치 — 후보 카드의 글 주소를 서버가 읽어 실제 본문을 참고 자료로 넘긴다
  /* 🛍️ 쇼핑 커넥트 실측 검색 · 🖼️ 도서 표지/상품 썸네일 검색 — Gemini 키와 무관(Gemini 0회)이라 키 검사보다 먼저 */
  if (action === 'official-image' || action === 'official_image' || reqMode === 'official-image' || reqMode === 'official_image') {
    return handleOfficialProductImages(res, body);
  }
  if (action === 'shopping-search' || action === 'shopping_search' || reqMode === 'shopping-search' || reqMode === 'shopping_search') {
    return handleShoppingSearch(res, body);
  }
  if (action === 'image-search' || action === 'image_search' || action === 'book-cover' || reqMode === 'image-search' || reqMode === 'image_search') {
    return handleImageSearch(res, body);
  }
  if (action === 'daily_facts') return handleDailyFacts(res, body);
  if (action === 'deep_fetch') return handleDeepFetch(res, body);
  if (action === 'topic_search') return handleTopicSearch(res, body, keyConfigured);
  // 📋 업무 대시보드 — 보고서 문구 정리 · 자연어 분류 · 회의 녹음 전사/요약
  if (action === 'work_polish' || action === 'work_parse' || action === 'work_meeting') {
    return handleWork(res, body, keyConfigured);
  }
  // 🧠 멘탈리스트 v4 — 마이크 실전 연습 코치 (잘한 점·위험한 말투·모범 대사·다음 반응)
  if (action === 'mentalist_coach') {
    return handleMentalistCoach(res, body, keyConfigured);
  }
  // 🗣️ Fox Talk — 영어·일본어 회화 (개인 Gemini 키가 없는 앱이 서버 키로 이어 간다)
  if (action === 'talk') {
    return handleTalk(res, body, keyConfigured);
  }
  // 🗣️ Fox Talk 모의시험 문항 첨삭 — 녹음 오디오를 AI가 직접 듣고 발음·억양을 본다
  if (action === 'talk_exam' || action === 'talk_exam_audio') {
    return handleTalkExam(res, body, keyConfigured);
  }
  // 🦊 폭스 뉴스룸 — 개인 키가 없는 정적 앱이 서버 키로 초안·품질 보완·사주를 돌린다
  if (action === 'newsroom') {
    return handleNewsroom(res, body, keyConfigured);
  }
  // 🧭 BRIEF 리포트(멀티 소스 종합 · 3관점 · 차트 · 다이어그램) · 이어서 묻기 — 전용 핸들러
  if (action === 'brief_report' || action === 'brief_chat') {
    return handleBrief(res, body, keyConfigured);
  }
  if (GEN_ACTIONS.indexOf(action) < 0) {
    return send(res, 400, {
      ok: false,
      reason: 'unknown_action',
      message: 'action 은 ' + GEN_ACTIONS.join(' / ') + ' / youtube_transcript 중 하나여야 합니다.',
    });
  }

  if (!keyConfigured) return send(res, 503, noKeyBody());

  if (process.env.DISABLE_GEMINI === '1') {
    return send(res, 503, {
      ok: false,
      reason: 'disabled',
      message: '이 환경에서는 Gemini 호출이 꺼져 있습니다(DISABLE_GEMINI=1).',
      keyConfigured: true,
      model: PRIMARY_MODEL,
    });
  }

  /* ✍️ 리뷰 스튜디오 1클릭 일상글 — 주제 한 줄로 담백·유쾌·감성 3종을 만든다. */
  if (action === 'daily_3tones') return handleDaily3Tones(res, body, keyConfigured);

  const banPhrases = arr(body.banPhrases, 30).map((x) => s(x, 30)).filter(Boolean);

  let prompt;
  let srcMeta = null;
  if (action === 'blog') {
    if (!s(body.topic, 200)) return send(res, 400, { ok: false, reason: 'missing_topic', message: '주제(topic)가 필요합니다.' });
    /* ☕ 일상·에세이 — 생성 전에 오늘 실제 소식 1~2건을 먼저 받아 팩트로 대조한다(없으면 빈 배열). */
    if (isDailyEssay(body)) {
      const df = await dailyFactSearch(s(body.topic, 200));
      body = { ...body, dailyFacts: df.items, dailyQuery: df.q, dailyErr: df.err };
    }
    /* 🧹 서버 이중 방어 — 생활·수익 글에는 증시 facts/market/autoSlot 을 프롬프트에 넣지 않는다 */
    body = lifeStockGuard(body);
    prompt = promptBlog({ ...body, banPhrases, form: body.form || {} });
  } else if (action === 'blog_boost') {
    if (!s(body.topic, 200)) return send(res, 400, { ok: false, reason: 'missing_topic', message: '주제(topic)가 필요합니다.' });
    const draft = s(body.body, 16000);
    if (draft.length < 200) return send(res, 400, { ok: false, reason: 'missing_body', message: '보완할 본문이 필요합니다(200자 이상).' });
    body = lifeStockGuard(body);
    prompt = promptBlogBoost({ ...body, banPhrases, body: draft });
  } else if (action === 'video_plan') {
    const clips = arr(body.clips, 6);
    if (!clips.length && !s(body.story, 600)) {
      return send(res, 400, { ok: false, reason: 'missing_input', message: '영상 클립이나 스토리 방향 중 하나는 필요합니다.' });
    }
    prompt = promptVideo({ ...body, banPhrases, clips });
  } else if (action === 'youtube_analyze') {
    if (!s(body.query || body.topic, 120)) {
      return send(res, 400, { ok: false, reason: 'missing_query', message: '검색어(query)가 필요합니다.' });
    }
    prompt = promptYt({ ...body, banPhrases });
  } else if (action === 'rewrite_tone') {
    const draft = s(body.body, 16000);
    if (draft.length < 80) {
      return send(res, 400, { ok: false, reason: 'missing_body', message: '어조를 바꿀 초안이 필요합니다(80자 이상).' });
    }
    const tone = s(body.tone, 20) || 'honest';
    if (!TONES[tone]) {
      return send(res, 400, { ok: false, reason: 'unknown_tone', message: 'tone 은 honest / expert / warm 중 하나입니다.' });
    }
    prompt = promptRewrite({ ...body, banPhrases, body: draft, tone });
  } else if (action === 'naver_note') {
    const draft = s(body.body, 16000);
    if (draft.length < 120) {
      return send(res, 400, { ok: false, reason: 'missing_body', message: '네이버용으로 바꿀 완성 본문이 필요합니다(120자 이상).' });
    }
    prompt = promptNaverNote({ ...body, banPhrases, body: draft });
  } else if (action === 'humanize') {
    const draft = s(body.body, 16000);
    if (draft.length < 80) {
      return send(res, 400, { ok: false, reason: 'missing_body', message: '다듬을 초안이 필요합니다(80자 이상).' });
    }
    prompt = promptHumanize({ ...body, banPhrases, body: draft });
  } else if (action === 'multi_use') {
    const draft = s(body.body, 16000);
    if (draft.length < 120) {
      return send(res, 400, { ok: false, reason: 'missing_body', message: '1타 3피로 바꿀 완성 본문이 필요합니다(120자 이상).' });
    }
    prompt = promptMulti({ ...body, banPhrases, body: draft });
  } else if (action === 'vision_experience') {
    if (!arr(body.photos, 4).length) {
      return send(res, 400, { ok: false, reason: 'missing_photos', message: '사진이 필요합니다 — [📷 내 사진 올리기]로 1~4장 올려 주세요.' });
    }
    prompt = promptVision(body);
  } else if (action === 'thread') {
    if (!s(body.body, 8000) && !s(body.current, 1400)) {
      return send(res, 400, { ok: false, reason: 'missing_body', message: '스레드로 바꿀 본문이 필요합니다.' });
    }
    prompt = promptThread(body);
  } else if (action === 'idea_sources') {
    prompt = promptIdeaSources(body);
  } else if (action === 'seo_tags') {
    if (!s(body.body, 200) && !s(body.title, 120)) {
      return send(res, 400, { ok: false, reason: 'missing_body', message: '태그를 뽑을 본문이나 제목이 필요합니다.' });
    }
    prompt = promptSeo({ ...body, title: s(body.title, 120), body: s(body.body, 12000) });
  } else if (action === 'closing_box') {
    if (!s(body.body, 200)) {
      return send(res, 400, { ok: false, reason: 'missing_body', message: '마무리 박스를 붙일 본문이 필요합니다.' });
    }
    prompt = promptClosing({ ...body, banPhrases, body: s(body.body, 12000) });
  } else if (action === 'proofread_draft') {
    const draft = s(body.body, 16000);
    if (draft.length < 80) {
      return send(res, 400, { ok: false, reason: 'missing_body', message: '검수할 본문이 필요합니다(80자 이상).' });
    }
    prompt = promptProofread({ ...body, banPhrases, body: draft });
  } else if (action === 'analyze_blogger_style' || action === 'analyze_style') {
    let srcText = s(body.sourceText || body.pastedText, 20000);
    let title = s(body.title, 120);
    if (srcText.trim().length < 200) {
      const u = s(body.url, 600);
      if (!u) {
        return send(res, 400, { ok: false, reason: 'missing_url', message: '블로그 글 주소(url) 또는 글 일부(sourceText)가 필요합니다.', fallback: 'paste' });
      }
      try {
        const r = await readBloggerSource(u);
        srcText = r.text;
        title = r.title || title;
        srcMeta = { url: u, finalUrl: r.finalUrl, converted: r.converted, chars: r.chars, title, author: r.author };
      } catch (err) {
        const code = s(err && err.code, 40) || 'fetch_failed';
        const message =
          code === 'blocked_url'
            ? String((err && err.message) || '이 주소는 열 수 없습니다.')
            : code === 'body_not_found'
              ? '본문을 직접 읽을 수 없는 페이지예요 — 아래에 글 일부를 붙여넣어 분석해 주세요.'
              : code === 'timeout'
                ? '페이지가 13초 안에 응답하지 않았습니다 — 아래에 글 일부를 붙여넣어 분석해 주세요.'
                : '이 페이지는 자동으로 열 수 없습니다(' + String((err && err.message) || code).slice(0, 90) + '). 아래에 글 일부를 붙여넣어 분석해 주세요.';
        const status = code === 'blocked_url' ? 400 : 200;
        return send(res, status, {
          ok: false,
          reason: code,
          message,
          url: u,
          fallback: 'paste',
          keyConfigured: true,
          model: PRIMARY_MODEL,
        });
      }
    } else {
      srcMeta = { url: s(body.url, 600), finalUrl: '', converted: false, chars: srcText.length, title, pasted: true };
    }
    prompt = promptAnalyzeStyle({ ...body, sourceText: srcText, title, author: (srcMeta && srcMeta.author) || s(body.author, 40), banPhrases });
  } else if (action === 'analyze_shorts_style') {
    /* 4번 내 유튜버/쇼츠 — 유튜브 링크면 자막을 직접·공개 미러로 추출하고, 실패하면 정진하게 알리고 붙여넣기 폴백을 준다. */
    let srcText = s(body.sourceText || body.pastedText, 9000);
    let title = s(body.title, 160);
    let author = s(body.author, 60);
    if (srcText.trim().length < 200) {
      const u = s(body.url, 300);
      const vid = ytVideoId(u);
      if (!vid) {
        return send(res, 400, {
          ok: false,
          reason: 'missing_url',
          message: '유튜브/쇼츠 링크(url) 또는 대본·자막 일부(sourceText)가 필요합니다.',
          fallback: 'paste',
        });
      }
      try {
        const r = await ytTranscript(vid);
        title = r.title || title;
        author = r.author || author;
        if (r.ok && s(r.text, 10)) {
          srcText = r.text;
          srcMeta = {
            url: u,
            videoId: vid,
            title,
            author,
            chars: srcText.length,
            auto: !!r.auto,
            route: r.route,
          };
        } else {
          return send(res, 200, {
            ok: false,
            reason: r.reason || 'no_captions',
            message:
              '이 영상의 자막을 읽지 못했습니다(' +
              (r.reason === 'no_captions' ? '자막 없음·서버 IP 차단' : r.reason || 'not_found') +
              '). 아래 [대본/자막 직접 붙여넣기]에 유튜브 화면의 자막을 복사해 붙여넣으면 같은 양식 분석을 합니다.',
            videoId: vid,
            title,
            author,
            url: 'https://www.youtube.com/watch?v=' + vid,
            fallback: 'paste',
            keyConfigured: true,
            model: PRIMARY_MODEL,
          });
        }
      } catch (err) {
        return send(res, 200, {
          ok: false,
          reason: 'extract_failed',
          message: '자막 추출 중 오류가 났습니다: ' + String((err && err.message) || err).slice(0, 140) + ' — 대본을 붙여넣어 주세요.',
          videoId: vid,
          url: 'https://www.youtube.com/watch?v=' + vid,
          fallback: 'paste',
          keyConfigured: true,
          model: PRIMARY_MODEL,
        });
      }
    } else {
      srcMeta = { url: s(body.url, 300), title, author, chars: srcText.length, pasted: true };
    }
    prompt = promptAnalyzeShortsStyle({ ...body, sourceText: srcText, title, author, banPhrases });
  } else if (action === 'shorts_script') {
    if (!s(body.topic, 200)) return send(res, 400, { ok: false, reason: 'missing_topic', message: '쇼츠 주제(topic)가 필요합니다.' });
    prompt = promptShortsScript({ ...body, banPhrases });
  } else if (action === 'cut_rewrite') {
    if (!s(body.narration, 2) && !s(body.subtitle, 2)) {
      return send(res, 400, { ok: false, reason: 'missing_cut', message: '다시 쓸 컷의 자막이나 나레이션이 필요합니다.' });
    }
    prompt = promptCutRewrite({ ...body, banPhrases });
  } else if (action === 'summarize') {
    const kind = ['youtube', 'doc', 'media'].indexOf(s(body.kind, 12)) >= 0 ? s(body.kind, 12) : 'doc';
    const mode = SUMMARY_MODES.indexOf(s(body.mode, 12)) >= 0 ? s(body.mode, 12) : 'three';
    const meta = { kind, mode, title: '', chars: 0, truncated: false, notes: [] };
    let sourceText = s(body.text, SUMMARY_TEXT_MAX + 40000);
    let mediaParts = [];

    if (kind === 'doc') meta.title = s(body.title, 160);

    if (kind === 'youtube' && !sourceText.trim()) {
      const id = ytVideoId(s(body.url, 300));
      if (!id) {
        return send(res, 400, {
          ok: false,
          action: 'summarize',
          reason: 'bad_youtube_url',
          message: '유튜브 링크가 아닙니다. youtube.com/watch?v=… / youtu.be/… / /shorts/… 형식이나 11자리 영상 ID를 넣어 주세요.',
        });
      }
      let t = null;
      try {
        t = await ytTranscript(id);
      } catch (e) {
        t = null;
      }
      if (!t) {
        return send(res, 200, {
          ok: false,
          action: 'summarize',
          videoId: id,
          reason: 'extract_failed',
          message: '자막 추출 중 오류가 났습니다. 유튜브 화면에서 자막을 복사해 붙여넣어 주세요.',
          fallback: 'paste',
        });
      }
      meta.videoId = id;
      meta.title = s(t.title, 200);
      meta.author = s(t.author, 100);
      meta.lengthSec = t.lengthSec == null ? null : t.lengthSec;
      meta.auto = !!t.auto;
      meta.langLabel = s(t.langLabel, 20);
      meta.route = s(t.route, 80);
      (t.notes || []).slice(0, 4).forEach((n) => meta.notes.push(s(n, 200)));
      if (!meta.title) {
        // 미러 경로는 자막만 주고 제목·채널을 비워 둔다 — oEmbed 로 채운다(없으면 빈 채로 둔다).
        const oe = await ytOembed(id);
        if (oe) {
          meta.title = s(oe.title, 200);
          meta.author = meta.author || s(oe.author, 100);
        }
      }
      if (!t.ok) {
        return send(res, 200, {
          ok: false,
          action: 'summarize',
          videoId: id,
          reason: t.reason || 'no_captions',
          message:
            (meta.title ? '「' + meta.title + '」 ' : '이 영상의 ') +
            '자막을 받지 못했습니다. 유튜브가 이 영상의 자막을 주지 않았거나(자막 없음) 서버 IP를 봇으로 막았습니다. ' +
            '유튜브 화면에서 자막(스크립트)을 복사해 [자막 붙여넣기] 칸에 넣으면 같은 요약을 합니다.',
          youtube: { videoId: id, title: meta.title, author: meta.author, description: s(t.description, 600) },
          fallback: 'paste',
          hint: '유튜브 화면에서 자막(스크립트)을 복사해 [자막 붙여넣기] 칸에 넣고 다시 눌러 주세요. 붙여넣은 자막도 똑같이 요약합니다.',
        });
      }
      sourceText = s(t.text, SUMMARY_TEXT_MAX + 1);
    }

    if (kind === 'media') {
      const mime = s(body.media && body.media.mimeType, 60).toLowerCase().split(';')[0].trim();
      const b64 = String((body.media && body.media.data) || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
      if (!b64) {
        return send(res, 400, {
          ok: false,
          action: 'summarize',
          reason: 'missing_media',
          message: '첨부된 영상·음성 데이터가 비어 있습니다. 파일을 다시 골라 주세요.',
        });
      }
      if (SUMMARY_MEDIA_MIMES.indexOf(mime) < 0) {
        return send(res, 400, {
          ok: false,
          action: 'summarize',
          reason: 'unsupported_media_type',
          message: 'MP4 · WEBM · MP3 · M4A 만 요약할 수 있습니다(받은 형식: ' + (mime || '알 수 없음') + ').',
        });
      }
      const bytes = Math.floor((b64.length * 3) / 4);
      if (bytes > SUMMARY_MEDIA_MAX_BYTES + 8192) {
        return send(res, 413, {
          ok: false,
          action: 'summarize',
          reason: 'media_too_large',
          message: '영상·음성은 4MB까지입니다(지금 ' + (bytes / 1048576).toFixed(1) + 'MB). 짧게 잘라 다시 올려 주세요.',
        });
      }
      mediaParts = [{ mimeType: mime, data: b64 }];
      meta.bytes = bytes;
      meta.title = s(body.media && body.media.name, 160);
      meta.durationSec = num(body.media && body.media.durationSec, null);
    }

    if (!mediaParts.length && !sourceText.trim()) {
      return send(res, 400, {
        ok: false,
        action: 'summarize',
        reason: 'missing_source',
        message: '요약할 자료가 없습니다. 유튜브 링크 · 문서 파일 · 붙여넣은 텍스트 중 하나를 넣어 주세요.',
      });
    }
    if (sourceText.length > SUMMARY_TEXT_MAX) {
      sourceText = sourceText.slice(0, SUMMARY_TEXT_MAX);
      meta.truncated = true;
      meta.notes.push('본문이 ' + SUMMARY_TEXT_MAX.toLocaleString('en-US') + '자를 넘어 앞부분만 넣었습니다.');
    }
    meta.chars = sourceText.length;

    srcMeta = meta;
    prompt = promptSummary({
      kind,
      mode,
      text: sourceText,
      media: mediaParts,
      title: meta.title,
      author: meta.author,
      chars: meta.chars,
      truncated: meta.truncated,
      durationSec: meta.durationSec,
      auto: meta.auto,
      focus: body.focus,
      banPhrases,
    });
  } else {
    const draft = s(body.body, 20000);
    if (draft.length < 80) return send(res, 400, { ok: false, reason: 'missing_body', message: '쇼츠로 바꿀 블로그 본문이 필요합니다.' });
    prompt = promptShorts({ ...body, banPhrases, body: draft.slice(0, 9000) });
  }

  const started = Date.now();
  const deadline = started + DEADLINE_MS;

  let out;
  try {
    out = await generate(prompt, deadline);
  } catch (err) {
    // 400(잘못된 요청)만 400으로 돌려주고, 모델 혼잡·쿼터·타임아웃은 200 + ok:false 로 답한다.
    // (브라우저 콘솔에 실패한 리소스가 에러로 쌓이지 않게 하면서, JSON 안에는 사실대로 적는다)
    const status = err.status === 400 ? 400 : 200;
    const hours = err.retryDelaySec ? Math.round(err.retryDelaySec / 360) / 10 : null;
    const message =
      err.code === 'quota_exceeded'
        ? 'Gemini 무료 티어의 모델별 하루 요청 한도를 다 썼습니다(3.8 Flash 기준 20회/일). ' +
          (hours ? `약 ${hours}시간 뒤에 자동으로 풀립니다. ` : '') +
          '급하면 Google AI Studio(aistudio.google.com)에서 결제(종량제)를 켜면 바로 늘어납니다. 지금은 [오프라인 뼈대]로 틀만 만들 수 있습니다.'
        : err.status === 504
          ? 'Gemini 응답이 시간 안에 오지 않았습니다. 잠시 뒤 다시 눌러 주세요(긴 글은 한 번 더 걸릴 수 있습니다).'
          : err.code === 'all_models_busy'
            ? 'Gemini 모델이 지금 몰려서 응답하지 않았습니다(3.8 Flash → Flash Lite Latest → 3 Flash 순으로 시도). 1~2분 뒤 다시 눌러 주세요.'
            : `Gemini 호출 실패: ${String(err.message || '').slice(0, 200)}`;
    return send(res, status, {
      ok: false,
      reason: err.code || (err.status === 504 ? 'timeout' : 'gemini_unavailable'),
      message,
      keyConfigured: true,
      model: PRIMARY_MODEL,
      quota: err.code === 'quota_exceeded' ? { quotaId: err.quotaId, retryDelaySec: err.retryDelaySec } : undefined,
      tries: err.tries || [],
    });
  }

  const parsed = extractJson(out.text);
  const notes = [];
  if (!parsed) {
    notes.push('모델이 JSON 형식을 어겼습니다. 원문(__raw)을 그대로 돌려줍니다.');
  }
  if (out.finish === 'MAX_TOKENS') {
    notes.push('출력이 토큰 한도에 걸려 잘렸습니다. 다시 생성하면 더 짧게 나옵니다.');
  }
  if (out.fellBack) {
    notes.push(`${PRIMARY_MODEL} 이 응답하지 않아 ${out.model} 이 대신 작성했습니다.`);
  }
  if (action === 'blog' && isDailyEssay(body)) {
    const dn = arr(body.dailyFacts, 2).length;
    notes.push(dn
      ? `실시간 소식 ${dn}건을 사실 대조에 넣었습니다 — 날짜·결과가 어긋나면 그 부분은 단정하지 않습니다.`
      : '오늘 확인된 실시간 소식이 없어 날짜·결과를 단정하지 않고 썼습니다.');
  }

  const data = parsed || {};
  let result;
  if (action === 'blog' || action === 'blog_boost') result = normBlog(data, banPhrases);
  /* 🦊 스티커 자동 배치 — 모델이 마커를 빼먹어도 본문 렌더링이 비지 않게 서버가 직접 끼워 넣는다.
     blog_boost(85점+ 자동 보완)도 같은 정리(스티커·꼬리말·공식 박스)를 거친다. */
  if ((action === 'blog' || action === 'blog_boost') && result && result.body) {
    const fx = placeStickers(result.body, result.stickers, (prompt.meta && prompt.meta.foxIds) || []);
    result.body = fx.body;
    result.stickers = fx.stickers;
    result.body = cleanBlogBody(result.body, isLifePost(body));
    /* 🧹 생활·수익 글에는 주식 시황 전용 꼬리말이 한 줄도 남지 않게 서버가 직접 걷어낸다 */
    if (isLifePost(body)) {
      const sc = scrubStockFooter(result.body);
      if (sc.removed) {
        result.body = sc.body;
        notes.push('생활·수익 글이라 주식 시황 전용 꼬리말 ' + sc.removed + '줄을 걷어냈습니다.');
      }
      /* 📝 분량 보강 — 2,400자 미만이면 최대 2번 더 채운다(남은 시간이 있을 때만, 전체 52초 한도).
         ☕ 일상·에세이는 정보글 분량(2,200자)을 강요하지 않는다 — 짧고 여운 있는 글이 기준이다. */
      /* 📏 분량 보강 — 기본은 2,400자, 장문 모드는 4,200자 미만이면 최대 2번 더 채운다(남은 시간이 있을 때만).
         · blog_boost 는 이미 완성된 글을 고치는 요청이라 여기서 또 늘리지 않는다(원문 분량 계약은 프롬프트가 지킨다). */
      const longBlog = s(body.lengthMode, 8) === 'long';
      const needLen = longBlog ? 4200 : 2400;
      let best = String(result.body);
      let tried = 0;
      while (action === 'blog' && !isDailyEssay(body) && best.length < needLen && tried < 2 && deadline - Date.now() > 9000) {
        tried++;
        try {
          const slice = longBlog ? 20000 : 17000;
          const ex = await generate(promptAppendLife(body, best), Math.min(deadline, Date.now() + slice));
          const ed = extractJson(ex.text) || {};
          const extra = cleanBlogBody(String(ed.extra || '').trim(), true);
          if (extra.length > 250 && best.indexOf(extra.slice(0, 60)) < 0) best = insertBeforeClosingSection(best, extra);
          else break;
        } catch (eEx) {
          notes.push('보강 호출이 실패했습니다: ' + String((eEx && eEx.message) || eEx).slice(0, 80));
          break;
        }
      }
      if (best !== String(result.body)) {
        result.body = best;
        notes.push('분량을 채우려고 보강했습니다(' + best.length + '자).');
      } else if (action === 'blog' && !isDailyEssay(body) && String(result.body).length < 2000) {
        notes.push('본문이 ' + String(result.body).length + '자로 짧습니다 — [다시 생성]을 누르면 더 길게 나옵니다.' + (longBlog ? ' (장문 목표 4,500자)' : ''));
      }
      /* ☕ 일상·에세이는 정보글 2,400자를 강요하지 않지만, 스스로 정한 1,200~1,800자보다 짧게 끝나면
         같은 날의 다른 장면 문단만 덧붙여 채운다(표·수치로 늘리지 않는다). */
      /* 🎯 85점+ 자동 보완도 분량 계약을 서버가 마지막으로 지킨다 — 모델이 짧게 끝내면 1~2번 덧붙인다 */
      if (action === 'blog_boost') {
        const longB = s(body.lengthMode, 8) === 'long';
        const needB = longB ? 4200 : 2200;
        let bestB = String(result.body), triedB = 0;
        while (bestB.length < needB && triedB < 2 && deadline - Date.now() > 9000) {
          triedB++;
          try {
            const exB = await generate(promptAppendLife(body, bestB), Math.min(deadline, Date.now() + (longB ? 20000 : 17000)));
            const edB = extractJson(exB.text) || {};
            const extraB = cleanBlogBody(String(edB.extra || '').trim(), true);
            if (extraB.length > 250 && bestB.indexOf(extraB.slice(0, 60)) < 0) bestB = insertBeforeClosingSection(bestB, extraB);
            else break;
          } catch (eB) {
            notes.push('보완 분량 채우기 실패: ' + String((eB && eB.message) || eB).slice(0, 80));
            break;
          }
        }
        if (bestB !== String(result.body)) {
          result.body = bestB;
          notes.push('보완 후 분량을 채웠습니다(' + bestB.length + '자).');
        }
      }
      if (action === 'blog' && isDailyEssay(body) && String(result.body).length < 1200 && deadline - Date.now() > 8000) {
        try {
          const ex = await generate(promptAppendDaily(body, String(result.body)), Math.min(deadline, Date.now() + 16000));
          const ed = extractJson(ex.text) || {};
          const extra = cleanBlogBody(String(ed.extra || '').trim(), true);
          if (extra.length > 200 && String(result.body).indexOf(extra.slice(0, 40)) < 0) {
            result.body = appendBeforeTags(result.body, extra);
            notes.push('일상 글 분량을 채웠습니다(' + result.body.length + '자).');
          }
        } catch (eD) {
          notes.push('일상 글 보강이 실패했습니다: ' + String((eD && eD.message) || eD).slice(0, 80));
        }
      }
    }
    if (prompt.meta && prompt.meta.introStyle) result.introStyle = prompt.meta.introStyle;
    if (prompt.meta && prompt.meta.category) result.category = prompt.meta.category;
    if ((!result.seoKeywords || !result.seoKeywords.length) && result.tags && result.tags.length) result.seoKeywords = result.tags.slice(0, 7);
    /* 📌 공식 참고처 박스는 모델이 어디에 두든 본문 맨 끝(해시태그 줄 앞)으로 옮긴다 */
    if (result.body && result.body.indexOf('📌') > -1 && (isLifePost(body) || s(body.category, 12) === 'daily')) {
      result.body = hoistOfficialBox(result.body);
    }
  }
  else if (action === 'video_plan') result = normVideo(data, arr(body.clips, 6));
  else if (action === 'youtube_analyze') result = normYt(data);
  else if (action === 'rewrite_tone') result = normRewrite(data, banPhrases);
  else if (action === 'naver_note') result = normNaverNote(data, banPhrases);
  else if (action === 'humanize') result = normHumanize(data, banPhrases);
  else if (action === 'multi_use') result = normMulti(data, banPhrases);
  else if (action === 'seo_tags') result = normSeo(data);
  else if (action === 'vision_experience') result = normVision(data);
  else if (action === 'thread') result = normThread(data);
  else if (action === 'idea_sources') result = normIdeaSources(data);
  else if (action === 'closing_box') result = normClosing(data);
  else if (action === 'proofread_draft') result = normProof(data, banPhrases);
  else if (action === 'analyze_blogger_style' || action === 'analyze_style') result = normStyle(data);
  else if (action === 'analyze_shorts_style') result = normShortsStyle(data);
  else if (action === 'shorts_script') result = normShortsScript(data);
  else if (action === 'cut_rewrite') result = normCutRewrite(data);
  else if (action === 'summarize') result = normSummary(data, srcMeta || {});
  else result = normShorts(data);

  /* 🎯 쇼츠 2차 검수 — 1컷 훅 점수가 80 미만이면 남은 시간 안에 최대 2번 다시 다듬는다(높은 점수를 택한다).
     가벼운 모델(flash-lite 등)이 12자 규칙·한글 숫자 풀어쓰기를 어기고 나올 때의 재발 방지망이다. */
  if (
    action === 'proofread_draft' &&
    String(body.mode || '') === 'shorts' &&
    result && result.hook && result.hook.score < 80
  ) {
    for (let attempt = 0; attempt < 2 && result.hook.score < 80; attempt++) {
      if (Date.now() > deadline - 15000) break;
      const failedTxt = (result.hook.rows || []).filter((r) => !r.ok).map((r) => r.t).join(' · ') || '점수 미달';
      try {
        const retryOut = await generate(
          promptProofreadHookRetry({ ...body, banPhrases, body: result.body, failed: failedTxt, score: result.hook.score }),
          deadline
        );
        const retryParsed = extractJson(retryOut.text);
        if (retryParsed && s(retryParsed.body, 10)) {
          const r2 = normProof(retryParsed, banPhrases);
          const s2 = (r2.hook && r2.hook.score) || 0;
          if (s2 > result.hook.score) {
            notes.push(`1컷 훅이 미달(${result.hook.score}점 — ${failedTxt})해 다시 다듬어 ${s2}점으로 올렸습니다.`);
            result = r2;
          } else {
            notes.push(`1컷 훅 재시도 ${attempt + 1}번째가 ${s2}점이라 첫 답(${result.hook.score}점)을 유지합니다.`);
          }
        }
      } catch (_) { break; /* 재시도 실패 시 마지막 답을 그대로 둔다 */ }
    }
    /* 🛟 안전망 — 재시도 후에도 80 미만이면 검증된 훅 템플릿으로 1컷만 교체한다(사실 추가 없음) */
    if (result.hook && result.hook.score < 80) {
      const fixed = fixHookCut(result.body);
      if (fixed) {
        const r3 = normProof({ body: fixed.body, fixes: [], warnings: [] }, banPhrases);
        if ((r3.hook && r3.hook.score) >= 80) {
          const prevFixes = result.fixes || [];
          notes.push(`AI 답이 1컷 훅 미달(${result.hook.score}점)이라 검증된 훅 템플릿으로 1컷을 교체해 ${r3.hook.score}점으로 만들었습니다(1컷만 · 원문 복원 가능).`);
          result = r3;
          result.fixes = [
            `1컷 자막·나레이션을 훅 기준(12자·숫자·손실·궁금증·반전)에 맞춰 교체했습니다${fixed.numFound ? '' : ' — 1컷에 숫자가 없어 자막은 원문을 유지했습니다'}.`,
            ...prevFixes.slice(0, 2),
          ];
        }
      }
    }
  }

  if (result.banHits && result.banHits.length) {
    notes.push(`금지 표현이 본문에 남아 있습니다: ${result.banHits.join(', ')}`);
  }

  const truncated = !parsed && out.finish === 'MAX_TOKENS';
  const emptyMain =
    ((action === 'blog' || action === 'blog_boost') && !s(result.body, 10)) ||
    (action === 'video_plan' && !(result.cuts || []).length) ||
    (action === 'blog_to_shorts' && !(result.scenes || []).length) ||
    (action === 'youtube_analyze' && !((result.shorts || {}).scenes || []).length) ||
    (action === 'rewrite_tone' && !s(result.body, 10)) ||
    (action === 'naver_note' && !s(result.body, 10)) ||
    (action === 'humanize' && !s(result.body, 10)) ||
    (action === 'multi_use' && !(((result.insta || {}).lines) || []).length) ||
    (action === 'seo_tags' && !((result.hashtags || []).length || (result.keywords || []).length)) ||
    (action === 'closing_box' && !s(result.question, 3)) ||
    (action === 'proofread_draft' && !s(result.body, 10)) ||
    (action === 'analyze_shorts_style' && !s(result.hook, 3)) ||
    (action === 'shorts_script' && !(result.beats || []).length) ||
    (action === 'cut_rewrite' && !s(result.narration, 3)) ||
    ((action === 'analyze_blogger_style' || action === 'analyze_style') && !(result.structure || []).length) ||
    (action === 'summarize' && !((result.three || []).length || s(result.headline, 3)));
  if (truncated || emptyMain) {
    return send(res, 200, {
      ok: false,
      reason: truncated ? 'truncated' : 'empty_result',
      message: truncated
        ? '출력이 토큰 한도에서 잘려 본문이 완성되지 않았습니다. 다시 누르면 조금 더 짧게 다시 씁니다.'
        : '답이 비어 왔습니다. 한 번 더 눌러 주세요.',
      keyConfigured: true,
      model: out.model,
      finishReason: out.finish,
      notes,
      tries: out.tries,
      partial: parsed ? result : undefined,
      __raw: parsed ? undefined : out.text.slice(0, 8000),
    });
  }

  return send(res, 200, {
    ok: true,
    action,
    parsed: !!parsed,
    model: out.model,
    primaryModel: PRIMARY_MODEL,
    fellBack: !!out.fellBack,
    elapsedMs: Date.now() - started,
    usage: out.usage,
    finishReason: out.finish,
    notes,
    tries: out.tries,
    data: result,
    source: srcMeta || undefined,
    dailyFacts: (action === 'blog' && s(body.category, 12) === 'daily') ? arr(body.dailyFacts, 2) : undefined,
    __raw: parsed ? undefined : out.text.slice(0, 20000),
  });
};

/* 🧪 검증용 — 프롬프트 빌더를 테스트에서 직접 부를 수 있게 붙인다(런타임 동작에는 영향 없음).
 *    scripts/check_stockbook.cjs 가 이 값으로 '제목에 기법이 없는 주식 책' 프롬프트를 검사한다. */
module.exports.__promptBlog = promptBlog;
module.exports.__promptBlogBoost = promptBlogBoost;
module.exports.__catBlock = catBlock;
module.exports.__officialBoxBlock = officialBoxBlock;
module.exports.__isTechniquePost = isTechniquePost;
module.exports.__isStockbookForm = isStockbookForm;

/* 🛡️ 2026-11-27: 예기치 못한 예외가 500(빈 응답)으로 나가지 않도록 핸들러를 감싼다.
 *    · 프론트는 ok:false + reason:'internal_error' 를 받고 직전 값을 유지한다.
 *    · 테스트용으로 붙인 module.exports 속성은 그대로 보존한다. */
(function () {
  const __http = require('../lib/http');
  const __h = module.exports;
  if (typeof __h === 'function' && !__h.__guarded) {
    const __wrapped = __http.safeHandler(__h, { label: 'content-ai' });
    Object.assign(__wrapped, __h);
    __wrapped.__guarded = true;
    module.exports = __wrapped;
  }
})();
