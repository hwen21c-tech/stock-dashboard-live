#!/usr/bin/env bash
# 폭스시그널 텔레그램 텍스트 발송 (복구본 · 2026-12-09)
# 사용: bash scripts/send_telegram.sh "<b>HTML</b> 본문"
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# sd_live/scripts 처럼 한 단계 안쪽에서 불려도 워크스페이스(/workspace)를 찾는다
if [ ! -d "$ROOT/deploy_repo" ]; then ROOT="$(cd "$ROOT/.." && pwd)"; fi
ENVF="$ROOT/.secrets/telegram.env"
if [ ! -f "$ENVF" ]; then echo "telegram.env 없음: $ENVF" >&2; exit 1; fi
TOKEN="$(grep -m1 '^TELEGRAM_BOT_TOKEN=' "$ENVF" | cut -d= -f2-)"
CHAT="$(grep -m1 '^TELEGRAM_CHANNEL=' "$ENVF" | cut -d= -f2-)"
if [ -z "${TOKEN:-}" ] || [ -z "${CHAT:-}" ]; then echo "TELEGRAM_BOT_TOKEN/CHANNEL 미설정" >&2; exit 1; fi
TEXT="${1:-}"
if [ -z "$TEXT" ] && [ ! -t 0 ]; then TEXT="$(cat)"; fi
if [ -z "$TEXT" ]; then echo "발송할 텍스트가 없습니다" >&2; exit 1; fi
python3 - "$TOKEN" "$CHAT" "$TEXT" <<'PY'
import json,sys,urllib.parse,urllib.request
token,chat,text=sys.argv[1],sys.argv[2],sys.argv[3]
data=urllib.parse.urlencode({"chat_id":chat,"text":text[:4096],"parse_mode":"HTML","disable_web_page_preview":"true"}).encode()
req=urllib.request.Request(f"https://api.telegram.org/bot{token}/sendMessage",data=data)
try:
    r=json.load(urllib.request.urlopen(req,timeout=60))
    print("sent message_id=",r.get("result",{}).get("message_id"),"chars=",len(text))
except urllib.error.HTTPError as e:
    print("HTTP",e.code,e.read().decode()[:400]); sys.exit(1)
PY
