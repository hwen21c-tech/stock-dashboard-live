#!/bin/sh
# Cloudflare Workers 비밀키 등록 — 값은 화면·로그에 절대 출력하지 않는다.
set -e
cd "$(dirname "$0")"
. ./cfload.sh
export PATH=/workspace/.local/node-v20.18.1-linux-x64/bin:$PATH

put() { # name value
  name="$1"
  val="$2"
  if [ -z "$val" ]; then
    echo "  - $name: 값 없음 → 건너뜀"
    return 0
  fi
  printf '%s' "$val" | npx wrangler secret put "$name" >/dev/null 2>&1 && echo "  · $name 등록" || echo "  ! $name 실패"
}

# Gemini — 🔑 새 키(1순위) + 예전 키(폴백). 한 키가 하루 한도(429)에 걸려도 다른 키로 넘어간다(2026-12-07).
#   · 값은 화면·로그에 절대 출력하지 않는다(put 함수가 /dev/null 로 보낸다).
GEM=$(sed -n 's/^GEMINI_API_KEY=//p' /workspace/.env.gemini.newsroom | tr -d '"' | tr -d "'" | tr -d '\r')
GEM_FB=$(sed -n 's/^GEMINI_API_KEY=//p' /workspace/.env.gemini.local | tr -d '"' | tr -d "'" | tr -d '\r')
put GEMINI_API_KEY "$GEM"
put GEMINI_API_KEY_FALLBACK "$GEM_FB"

# KIS (.kis_api_key.json)
KIS_APP_KEY_V=$(python3 -c "import json;print(json.load(open('/workspace/.kis_api_key.json')).get('appkey',''))")
KIS_APP_SECRET_V=$(python3 -c "import json;print(json.load(open('/workspace/.kis_api_key.json')).get('appsecret',''))")
KIS_BASE_URL_V=$(python3 -c "import json;print(json.load(open('/workspace/.kis_api_key.json')).get('base_url',''))")
put KIS_APP_KEY "$KIS_APP_KEY_V"
put KIS_APP_SECRET "$KIS_APP_SECRET_V"
put KIS_BASE_URL "$KIS_BASE_URL_V"

# Supabase (personal_alerts.py 기본값 = 공개 publishable 키)
SB_URL_V=$(sed -n 's/.*os.environ.get("SUPABASE_URL") or "\([^"]*\)".*/\1/p' /workspace/sd_live/scripts/personal_alerts.py | head -1)
SB_KEY_V=$(sed -n 's/.*os.environ.get("SUPABASE_ANON_KEY") or "\([^"]*\)".*/\1/p' /workspace/sd_live/scripts/personal_alerts.py | head -1)
put SUPABASE_URL "$SB_URL_V"
put SUPABASE_ANON_KEY "$SB_KEY_V"

# Telegram
TG=$(sed -n 's/^TELEGRAM_BOT_TOKEN=//p' /workspace/.secrets/telegram.env | tr -d '"' | tr -d '\r')
TGC=$(sed -n 's/^TELEGRAM_PRIVATE_CHAT_ID=//p' /workspace/.secrets/telegram.env | tr -d '"' | tr -d '\r')
put TELEGRAM_BOT_TOKEN "$TG"
put TELEGRAM_CHAT_ID "$TGC"

# Google Bridge
GBU=$(sed -n 's/^GOOGLE_BRIDGE_URL=//p' /workspace/.secrets/google_bridge.env | tr -d '"' | tr -d '\r')
GBK=$(sed -n 's/^GOOGLE_BRIDGE_KEY=//p' /workspace/.secrets/google_bridge.env | tr -d '"' | tr -d '\r')
put GOOGLE_BRIDGE_URL "$GBU"
put GOOGLE_BRIDGE_KEY "$GBK"

# 나머지(로컬에 없음) — 이미 등록돼 있으면 건드리지 않는다
for n in DART_API_KEY NAVER_CLIENT_ID NAVER_CLIENT_SECRET PIXABAY_API_KEY ELEVENLABS_API_KEY ELEVENLABS_VOICE_ID TOUR_API_KEY KTO_API_KEY; do
  echo "  · $n: 로컬 값 없음(Vercel 전용) → 미등록"
done
echo "완료"
