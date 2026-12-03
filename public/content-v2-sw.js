/* 📲 AI 콘텐츠 스튜디오 v2 — 단독 PWA 설치용 서비스 워커 (2026-12-03)
   · 관제탑 sw.js(scope '/')와 분리: 이 워커는 scope '/content-v2.html' 만 맡는다.
   · 셸(HTML·manifest·아이콘)은 네트워크 우선 → 실패할 때만 캐시(오프라인에서도 화면은 뜬다).
   · /api/* · /data/* · 외부 도메인은 절대 캐시하지 않는다 — 시세·시황·후보가 옛 값으로 굳지 않게.
   · 이 파일을 고치면 VERSION 을 올려 주세요. */
var VERSION = 'v1';
var CACHE = 'studio-v2-' + VERSION;
var FALLBACK = '/content-v2.html';
var SHELL = [
  '/content-v2.html',
  '/content-v2.webmanifest',
  '/icons/content-v2-192.png',
  '/icons/content-v2-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      /* 하나가 실패해도 설치를 막지 않는다 */
      return Promise.all(SHELL.map(function (u) {
        return c.add(new Request(u, { cache: 'reload' })).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      /* 이 앱의 캐시만 정리한다 — 관제탑·다른 앱 캐시는 건드리지 않는다 */
      return Promise.all(keys.map(function (k) {
        return (k.indexOf('studio-v2-') === 0 && k !== CACHE) ? caches.delete(k) : null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (e) {
  if (e && e.data === 'skip-waiting') self.skipWaiting();
});

/* 정적 자산만 다룬다. API·데이터 JSON 은 손대지 않고 브라우저에 그대로 맡긴다. */
function isAsset(url) {
  var p = url.pathname;
  if (p.indexOf('/api/') >= 0 || p.indexOf('/data/') >= 0) return false;
  return /\.(?:html|htm|webmanifest|js|css|png|jpe?g|webp|gif|svg|ico|woff2?|json)$/i.test(p);
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;
  if (!isAsset(url)) return;
  e.respondWith(
    fetch(req, { cache: 'no-store' }).then(function (res) {
      if (res && res.ok && res.type === 'basic') {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
      }
      return res;
    }).catch(function () {
      return caches.match(req, { ignoreSearch: true }).then(function (hit) {
        if (hit) return hit;
        if (req.mode === 'navigate') return caches.match(FALLBACK);
        return Response.error();
      });
    })
  );
});
