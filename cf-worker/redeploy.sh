#!/bin/sh
# 데이터 스냅샷을 새로 받아 워커를 재배포한다.
#   · public/data/*.json 은 빌드 시점에 공개 저장소 raw 에서 받아 번들에 들어간다(Vercel 빌드와 동일).
#   · 저장소에 새 스캔 결과가 커밋되면 이 스크립트를 한 번 돌리면 반영된다.
#   · 비밀키는 건드리지 않는다(wrangler secret 그대로).
set -e
cd "$(dirname "$0")"
. ./cfload.sh
export PATH=/workspace/.local/node-v20.18.1-linux-x64/bin:$PATH
node build.mjs
npx wrangler deploy
echo "완료 — https://fox-api.hwen21c.workers.dev"
