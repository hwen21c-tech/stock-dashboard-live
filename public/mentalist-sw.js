/* 📲 멘탈리스트 교과서 — 단독 PWA 설치용 서비스 워커 (2026-12-04 · v5 · 2026-12-06 티키타카·대화 이어가기·호감 스킬·멈춤/자리/가능성 화법)
   · 관제탑(sw.js · scope '/')·폭스 컴퍼니·AI 스튜디오와 분리: 이 워커는 mentalist.html 한 페이지만 맡는다.
   · 등록 범위(scope)를 mentalist.html 로 좁혀 두어 다른 앱의 요청은 아예 건드리지 않는다.
   · GitHub Pages 하위 경로(/stock-dashboard/)와 Vercel(루트) 양쪽에서 같은 파일이 동작하도록 모든 경로가 상대경로다.
   · 화면(HTML)은 언제나 네트워크로 먼저 받는다(브라우저 ETag 재검증). 캐시 사본은 '인터넷이 끊겼을 때만' 쓰고,
     그때도 화면 위에 오프라인 띠를 붙인다.
   · /api/* · /data/* 는 가로채지 않는다 — AI 코치 응답·자료가 옛 값으로 굳지 않게.
   · 이 파일을 고치면 VERSION 을 올려 주세요. */
var VERSION = 'v5';
var CACHE = 'mentalist-textbook-' + VERSION;
var OLD_PREFIX = 'mentalist-textbook-';
var OFFLINE_KEY = new URL('__mentalist-offline-shell', self.location.href).href;
/* 설치할 때 미리 받아 두는 것 — HTML 은 넣지 않는다(옛 화면이 캐시에 남지 않게) */
var SHELL = [
  './mentalist-manifest.json',
  './ml-icon/icon-192.png',
  './ml-icon/icon-512.png'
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
      /* 이 앱의 옛 캐시만 정리한다 — 관제탑·다른 앱 캐시는 건드리지 않는다 */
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
    try { e.source.postMessage({ type: 'mentalist-sw-version', version: VERSION }); } catch (err) {}
  }
});

/* 인터넷이 끊겼을 때만 쓰는 비상 화면 — 마지막으로 받은 화면 + 오프라인 띠 */
function withBanner(html) {
  try {
    var i = html.indexOf('<body');
    if (i < 0) return html;
    var j = html.indexOf('>', i);
    if (j < 0) return html;
    var banner = '<div id="mentalist-sw-offline" style="position:sticky;top:0;z-index:2147483647;' +
      'background:#8a2f2f;color:#f6efe2;font:700 13px/1.45 system-ui,-apple-system,\'Malgun Gothic\',sans-serif;' +
      'padding:9px 14px;text-align:center">⚠️ 오프라인 — 마지막으로 저장된 교과서 화면입니다. 인터넷이 연결되면 새로고침해 주세요.' +
      '<button onclick="location.reload()" style="margin-left:10px;padding:4px 10px;border:0;border-radius:6px;' +
      'background:#f6efe2;color:#8a2f2f;font:700 12px system-ui;cursor:pointer">새로고침</button></div>';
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
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>오프라인 — 멘탈리스트 교과서</title></head>' +
    '<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;' +
    'background:#f4eee1;color:#241f19;font:600 15px/1.7 system-ui,-apple-system,\'Malgun Gothic\',sans-serif;text-align:center">' +
    '<div><div style="font-size:34px;margin-bottom:10px">心</div>' +
    '<div style="font-size:17px;font-weight:800;margin-bottom:8px">인터넷에 연결되어 있지 않습니다</div>' +
    '<div style="color:#5c5245;font-weight:500">연결한 뒤 아래 버튼을 눌러 다시 열어 주세요.</div>' +
    '<button onclick="location.reload()" style="margin-top:18px;padding:11px 22px;border:0;border-radius:10px;' +
    'background:#8a2f2f;color:#f6efe2;font:800 14px system-ui;cursor:pointer">🔄 다시 열기</button></div></body></html>';
  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

/* 화면(mentalist.html) 요청 — 네트워크 직통(ETag 재검증). 성공하면 '오프라인 비상용' 사본만 갱신하고,
   실패했을 때만 그 사본을 쓴다. (캐시를 먼저 보여 주는 경로는 없다) */
function isMentalistDoc(path, req) {
  if (req.mode === 'navigate' && /\/mentalist\.html$/.test(path)) return true;
  return /\/mentalist\.html$/i.test(path);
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
  /* 교과서 화면이 아니면 손대지 않는다 — 브라우저 기본 캐시(ETag 재검증)에 맡긴다 */
  if (!isMentalistDoc(p, req)) return;

  e.respondWith(
    fetch(req).then(function (res) {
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
