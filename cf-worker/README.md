# ☁️ fox-api / fox-live — Vercel API 의 Cloudflare Workers 이전본

Vercel(`stock-dashboard-live-bice.vercel.app`)이 `402 DEPLOYMENT_DISABLED` 로 정지된 뒤,
**기존 Vercel 코드(`../api/*`)는 한 줄도 고치지 않고** 그대로 번들해 Cloudflare Workers 에서 돌린다.

| 워커 | 주소 | 역할 |
|---|---|---|
| `fox-api` | https://fox-api.hwen21c.workers.dev | 모든 `/api/*` (프론트엔드가 직접 부르는 주소) |
| `fox-live` | https://fox-live.hwen21c.workers.dev | `fox-api` 의 '공개 오리진' — `/api/*` 는 서비스 바인딩으로 fox-api, `/data/*`·`/audio/*` 는 GitHub Pages/저장소 raw |

`fox-live` 가 필요한 이유: Workers 는 **자기 스크립트 호스트를 fetch 하면 error 1042**(자기 자신 호출 차단)다.
원본 코드 여러 곳이 `req.headers.host` 기준으로 `/data/...` 나 `/api/...` 를 다시 부르므로,
fox-api 는 요청 헤더의 `host`·`x-forwarded-host` 를 `fox-live` 로 바꿔 코드에는 '공개 주소'로 보이게 하고,
글로벌 `fetch` 를 감싸 그 호스트로 가는 호출을 서비스 바인딩으로 돌린다(`src/worker.cjs: installFetchBridge`).

## 경로

```
cf-worker/
  wrangler.toml        fox-api 정의 (nodejs_compat, 서비스 바인딩 FOX_PUBLIC → fox-live)
  build.mjs            esbuild 번들 + 빌드 시 data JSON 새로고침
  src/worker.cjs       라우터 · (req,res) 어댑터 · CORS · Cache API · 정적 프록시
  src/shims/           crypto(aes-gcm 대체) · https(WebSocket 업그레이드 포함) · dns(DoH)
  proxy/               fox-live 워커
  put-secrets.sh       로컬 키 → wrangler secret (값은 출력하지 않음)
  verify_pages.py      GitHub Pages 실서버 ↔ 워커 검증(Playwright)
```

## 라우팅 (vercel.json rewrites 와 동일)

`/api/stock-live` · `/api/stock-chart` · `/api/tabs-live` · `/api/stock-trend` · `/api/index-chart` ·
`/api/dart-live` · `/api/econ-calendar` · `/api/macro-live` · `/api/live-briefing` · `/api/content-ai` ·
`/api/tts` · `/api/picks-search` · `/api/breadth`(→macro-live?mode=breadth) ·
`/api/company-task`(→content-ai?mode=company-task) · `/api/youtube-search`(→content-ai?mode=youtube-search) ·
`/api/health`

## 호환 처리

- **fs 없음** → `public/data/*.json` 은 빌드할 때 공개 저장소 raw 에서 최신본을 받아 번들에 넣고,
  런타임에는 15분마다 같은 raw 에서 다시 받아 **번들된 객체를 제자리 갱신**한다(`refreshDataSnapshots`, 응답 후 waitUntil).
  그래서 데이터가 커밋되면 재배포 없이도 전략 탭이 따라간다(실패하면 빌드 스냅샷 유지).
- **자기 호스트 fetch 차단(1042)** → 위 `fox-live` 프록시 + `installFetchBridge`.
- **node:crypto 미구현** → `createCipheriv('aes-256-gcm')` 이 workerd 에 없다. KIS 토큰 공유캐시 암호화용으로
  HMAC-SHA256 스트림 암호 + HMAC 태그로 같은 인터페이스를 제공(`src/shims/crypto.mjs`). Vercel 이 쓴 옛 캐시는 복호 실패 → 토큰 재발급.
- **net/tls 없음** → `https.request` 를 fetch 로 구현. Edge TTS 의 WebSocket 업그레이드는
  `fetch(Upgrade: websocket)` + `response.webSocket` 으로 대체하고, **텍스트 프레임은 문자열로** 보낸다(바이너리로 보내면 MS 가 즉시 close).
- **dns 없음** → SSRF 검사용 `dns.promises.lookup` 을 Cloudflare DoH 로.
- **10ms CPU(무료)** → `s-maxage` 응답은 Cache API 에 저장(콜로 단위)하고, `?fresh=1` 은 통과시킨다.

## 비밀키

`/workspace/.env.cloudflare.local`(chmod 600, 저장소 밖) 의 계정/토큰으로 배포한다.

```
sh put-secrets.sh        # GEMINI · KIS · SUPABASE · TELEGRAM · GOOGLE_BRIDGE
```

현재 등록: `GEMINI_API_KEY` `KIS_APP_KEY` `KIS_APP_SECRET` `KIS_BASE_URL` `SUPABASE_URL` `SUPABASE_ANON_KEY`
`TELEGRAM_BOT_TOKEN` `TELEGRAM_CHAT_ID` `GOOGLE_BRIDGE_URL` `GOOGLE_BRIDGE_KEY`

로컬에 값이 없어 **미등록**(Vercel 전용이었음): `DART_API_KEY` `NAVER_CLIENT_ID` `NAVER_CLIENT_SECRET`
`PIXABAY_API_KEY` `ELEVENLABS_API_KEY` `ELEVENLABS_VOICE_ID` `TOUR_API_KEY` `KTO_API_KEY`
→ 해당 기능은 원본 코드의 설계대로 사유를 담은 JSON 으로 폴백한다(예: DART `DART_API_KEY_NOT_SET`).

## 배포

```
. /workspace/.env.cloudflare.local   # 또는 cfload.sh
export PATH=/workspace/.local/node-v20.18.1-linux-x64/bin:$PATH
node build.mjs && npx wrangler deploy             # fox-api
npx wrangler deploy -c proxy/wrangler.toml        # fox-live (프록시를 고쳤을 때만)
```
