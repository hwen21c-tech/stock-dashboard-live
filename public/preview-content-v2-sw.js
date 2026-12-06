/* 📲 AI 콘텐츠 스튜디오 v2 (정적) — 단독 PWA 설치용 서비스 워커 (2026-12-03 · v2)
   · 관제탑 sw.js 와 분리: 이 워커는 preview-content-v2.html 한 페이지만 맡는다.
   · GitHub Pages 하위 경로(/stock-dashboard/)에서도 동작하도록 모든 경로가 상대경로다.
   · 화면(HTML)은 절대 캐시에서 먼저 꺼내지 않는다 — 열 때마다 서버 직통(fetch cache:'no-store').
     캐시 사본은 '인터넷이 끊겼을 때만' 쓰는 비상용이고, 그때도 화면 위에 오프라인 띠를 붙인다.
   · /api/* · /data/* 는 아예 가로채지 않는다 — 시세·시황·후보가 옛 값으로 굳지 않게.
   · 나머지 자산(js·css·이미지)도 가로채지 않고 브라우저 ETag 재검증에 맡긴다.
   · 이 파일을 고치면 VERSION 을 올려 주세요. (v2: 옛 studio-v2-v1 캐시를 activate에서 전부 삭제) */
var VERSION = 'v3';
var CACHE = 'studio-v2-preview-' + VERSION;
var OLD_PREFIX = 'studio-v2-';
var FALLBACK = './preview-content-v2.html';
var OFFLINE_KEY = new URL('__studio-offline-shell', self.location.href).href;
/* 설치할 때 미리 받아 두는 것 — HTML 은 넣지 않는다(옛 화면이 캐시에 남지 않게) */
var SHELL = [
  './preview-content-v2.webmanifest',
  './icons/content-v2-192.png',
  './icons/content-v2-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return Promise.all(SHELL.map(function (u) {
        return c.add(new Request(u, { cache: 'reload' })).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      /* 이 앱의 캐시는 남김없이 정리한다 — studio-v2-preview-v1 같은 옛 캐시가 폰에 남아
         옛 화면을 붙잡지 못하게. 관제탑·다른 앱(포켓몬·eBook·쇼츠) 캐시는 건드리지 않는다 */
      return Promise.all(keys.map(function (k) {
        return (k.indexOf(OLD_PREFIX) === 0 && k !== CACHE) ? caches.delete(k) : null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (e) {
  if (!e) return;
  if (e.data === 'skip-waiting') self.skipWaiting();
  else if (e.data === 'version' && e.source && e.source.postMessage) {
    try { e.source.postMessage({ type: 'studio-sw-version', version: VERSION }); } catch (err) {}
  }
});

/* 인터넷이 끊겼을 때만 쓰는 비상 화면 — 마지막으로 받은 화면 + 오프라인 띠 */
function withBanner(html) {
  try {
    var i = html.indexOf('<body');
    if (i < 0) return html;
    var j = html.indexOf('>', i);
    if (j < 0) return html;
    var banner = '<div id="studio-sw-offline" style="position:sticky;top:0;z-index:2147483647;' +
      'background:#b45309;color:#fff;font:700 13px/1.45 system-ui,-apple-system,\'Malgun Gothic\',sans-serif;' +
      'padding:9px 14px;text-align:center">⚠️ 오프라인 — 마지막으로 저장된 화면입니다. 인터넷이 연결되면 새로고침해 주세요.' +
      '<button onclick="location.reload()" style="margin-left:10px;padding:4px 10px;border:0;border-radius:6px;' +
      'background:#fff;color:#7c2d12;font:700 12px system-ui;cursor:pointer">새로고침</button></div>';
    return html.slice(0, j + 1) + banner + html.slice(j + 1);
  } catch (err) { return html; }
}

function offlineRestore() {
  return caches.open(CACHE).then(function (c) {
    return c.match(OFFLINE_KEY);
  }).then(function (hit) {
    if (!hit) return offlineNotice();
    return hit.text().then(function (html) {
      return new Response(withBanner(html), {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
      });
    });
  }).catch(function () { return offlineNotice(); });
}

function offlineNotice() {
  var html = '<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>오프라인 — AI 콘텐츠 스튜디오</title></head>' +
    '<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;' +
    'background:#070c14;color:#e5edf7;font:600 15px/1.7 system-ui,-apple-system,\'Malgun Gothic\',sans-serif;text-align:center">' +
    '<div><div style="font-size:34px;margin-bottom:10px">📡</div>' +
    '<div style="font-size:17px;font-weight:800;margin-bottom:8px">인터넷에 연결되어 있지 않습니다</div>' +
    '<div style="color:#93a4b8;font-weight:500">연결한 뒤 아래 버튼을 눌러 다시 열어 주세요.</div>' +
    '<button onclick="location.reload()" style="margin-top:18px;padding:11px 22px;border:0;border-radius:10px;' +
    'background:#2563eb;color:#fff;font:700 14px system-ui;cursor:pointer">🔄 다시 열기</button></div></body></html>';
  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

/* 화면(HTML) 요청 — 무조건 네트워크 직통. 성공하면 '오프라인 비상용' 사본만 갱신하고,
   실패했을 때만 그 사본을 쓴다. (캐시를 먼저 보여 주는 경로는 없다) */
function isDocument(path, req) {
  if (req.mode === 'navigate') return true;
  if (!/\.html?$/i.test(path)) return false;
  return path === '/content-v2.html' || path === '/stock-dashboard/preview-content-v2.html' ||
    /\/preview-content-v2\.html$/.test(path);
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;
  var p = url.pathname;
  /* 데이터·API 는 절대 가로채지 않는다 */
  if (p.indexOf('/api/') >= 0 || p.indexOf('/data/') >= 0) return;
  /* 화면이 아니면 손대지 않는다 — 브라우저 기본 캐시(ETag 재검증)에 맡긴다 */
  if (!isDocument(p, req)) return;

  e.respondWith(
    fetch(req, { cache: 'no-store' }).then(function (res) {
      if (res && res.ok && (res.type === 'basic' || res.type === 'cors')) {
        try {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { return c.put(OFFLINE_KEY, copy); }).catch(function () {});
        } catch (err) {}
      }
      return res;
    }).catch(function () {
      return offlineRestore();
    })
  );
});
