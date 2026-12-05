/* fox-live — fox-api 의 '공개 오리진' 프록시
   ----------------------------------------------------------------------------
   Workers 는 자기 자신(같은 스크립트의 호스트)을 fetch 하면 error 1042 로 막힌다.
   그런데 sd_live 코드 일부(stock-live 수급 타임라인, live-briefing 보조 수집,
   fox-company 링크)는 '자기 호스트'의 /api·/data 를 다시 부른다.
   그래서 fox-api 는 자기 공개 주소를 이 프록시로 알고,
     /api/*   → 서비스 바인딩으로 fox-api 에 전달
     /data/*  → GitHub Pages data
     /audio/* → 공개 저장소 raw audio
   를 돌려준다. 프론트엔드는 계속 fox-api 를 직접 부른다(추가 홉 없음).
*/
const PAGES_DATA = 'https://hwen21c-tech.github.io/stock-dashboard/data/';
const RAW_AUDIO = 'https://raw.githubusercontent.com/hwen21c-tech/stock-dashboard-live/main/public/audio/';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, xi-api-key',
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (url.pathname.startsWith('/api/')) {
      return env.FOX_API.fetch(request);
    }

    const m = url.pathname.match(/^\/(data|audio)\/(.+)$/);
    if (m && request.method === 'GET') {
      const rest = m[2];
      if (rest.includes('..')) return new Response('bad path', { status: 400, headers: CORS });
      const list = m[1] === 'data'
        ? [PAGES_DATA + rest, 'https://raw.githubusercontent.com/hwen21c-tech/stock-dashboard-live/main/public/data/' + rest]
        : [RAW_AUDIO + rest];
      let res = null;
      for (const u of list) {
        const r = await fetch(u, { cf: { cacheTtl: 60, cacheEverything: true } });
        if (r.ok || r.status !== 404) { res = r; break; }
      }
      if (!res) res = new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
      const headers = new Headers(res.headers);
      headers.set('Cache-Control', 'public, max-age=60');
      for (const k of Object.keys(CORS)) headers.set(k, CORS[k]);
      return new Response(res.body, { status: res.status, headers });
    }

    return new Response(
      JSON.stringify({ ok: true, service: 'fox-live', origin: 'fox-api proxy', time: new Date().toISOString() }),
      { status: 200, headers: { 'Content-Type': 'application/json', ...CORS } },
    );
  },
};
