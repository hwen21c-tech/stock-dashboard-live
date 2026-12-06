/* 📲 폭스 컴퍼니 — 단독 PWA 서비스 워커 (2026-12-06 · v15 · 카드 버튼 2단·4단계 진행 바·심층분석 이어가기)
   · 이 워커는 fox-newsroom.html 한 페이지만 맡는다. 관제탑·다른 앱 sw 와 분리.
   · 화면(HTML)·자료(data/*.json)는 절대 캐시에서 먼저 꺼내지 않는다 — 열 때마다 서버 직통.
     (1시간 순번 파이프라인이 갱신한 실측이 옛 값으로 굳지 않게)
   · 오프라인이면 마지막으로 받은 화면 + 안내 띠를 보여 준다.
   · 이 파일을 고치면 VERSION 을 올려 주세요. */
var VERSION = 'v15';
var CACHE = 'fox-newsroom-' + VERSION;
var OLD_PREFIX = 'fox-newsroom-';
var OFFLINE_KEY = new URL('__fox-newsroom-offline-shell', self.location.href).href;
var SHELL = ['./fox-newsroom-manifest.webmanifest', './icons/fox-newsroom-192.png', './icons/fox-newsroom-512.png', './images/fox-office-bg.webp?v=1206px3'];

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
    try { e.source.postMessage({ type: 'fox-newsroom-sw-version', version: VERSION }); } catch (err) {}
  }
});

function withBanner(html) {
  try {
    var i = html.indexOf('<body');
    if (i < 0) return html;
    var j = html.indexOf('>', i);
    if (j < 0) return html;
    var banner = '<div id="fox-newsroom-sw-offline" style="position:sticky;top:0;z-index:2147483647;' +
      'background:#b45309;color:#fff;font:700 13px/1.45 system-ui,-apple-system,\'Malgun Gothic\',sans-serif;' +
      'padding:9px 14px;text-align:center">⚠️ 오프라인 — 마지막으로 저장된 화면입니다. 연결되면 새로고침해 주세요.</div>';
    return html.slice(0, j + 1) + banner + html.slice(j + 1);
  } catch (e) { return html; }
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;                 /* Gemini·외부 API 는 건드리지 않는다 */
  if (/\.json($|\?)/i.test(url.pathname) || /\/data\//.test(url.pathname)) return;

  var isPage = /fox-newsroom\.html$/.test(url.pathname) || /\/$/.test(url.pathname) === false && /fox-newsroom\.html/.test(req.headers.get('referer') || '');
  if (isPage) {
    e.respondWith(
      fetch(new Request(req, { cache: 'no-store' })).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(OFFLINE_KEY, copy); });
        }
        return res;
      }).catch(function () {
        return caches.match(OFFLINE_KEY).then(function (r) {
          return r ? r.text().then(function (t) { return new Response(withBanner(t), { headers: { 'Content-Type': 'text/html; charset=utf-8' } }); })
                   : new Response('오프라인 — 연결 후 다시 열어 주세요.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        });
      })
    );
    return;
  }
  /* 나머지 자산은 브라우저 기본(ETag 재검증)에 맡긴다 */
});
