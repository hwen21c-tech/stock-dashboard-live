#!/bin/sh
# loads Cloudflare creds without echoing them
set -a
while IFS= read -r line; do
  case "$line" in
    \#*|"") continue;;
  esac
  key=$(printf '%s' "$line" | cut -d= -f1 | tr -d ' ')
  val=$(printf '%s' "$line" | cut -d= -f2- | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//")
  export "$key=$val"
done < /workspace/.env.cloudflare.local
set +a
