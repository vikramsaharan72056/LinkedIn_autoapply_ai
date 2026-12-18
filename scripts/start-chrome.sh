#!/usr/bin/env bash
# Linux version of start-chrome.ps1: starts Google Chrome with remote debugging on the Ubuntu desktop so
# AutoApply can attach to it. Uses its own profile folder; log in to LinkedIn and Hirist there once (via AnyDesk).
#   bash scripts/start-chrome.sh [url]
# Env: AUTOAPPLY_CDP_PORT (9222), AUTOAPPLY_CHROME_PROFILE (~/.config/autoapply-chrome), DISPLAY (:0), XAUTHORITY.
set -u
PORT="${AUTOAPPLY_CDP_PORT:-9222}"
PROFILE="${AUTOAPPLY_CHROME_PROFILE:-$HOME/.config/autoapply-chrome}"
URL="${1:-https://www.linkedin.com/jobs/}"

if curl -s -m 3 "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1; then
  echo "Chrome is already listening on $PORT."
  exit 0
fi

CHROME="$(command -v google-chrome || command -v google-chrome-stable || command -v chromium || true)"
if [ -z "$CHROME" ]; then
  echo "google-chrome not found" >&2
  exit 1
fi

# Chrome needs the desktop session (the one AnyDesk shows), also when started by pm2 at boot.
export DISPLAY="${DISPLAY:-:0}"
if [ -z "${XAUTHORITY:-}" ]; then
  for f in "/run/user/$(id -u)/gdm/Xauthority" "$HOME/.Xauthority"; do
    if [ -f "$f" ]; then export XAUTHORITY="$f"; break; fi
  done
fi

mkdir -p "$PROFILE"
nohup "$CHROME" \
  --remote-debugging-port="$PORT" \
  --remote-debugging-address=127.0.0.1 \
  --remote-allow-origins=* \
  --user-data-dir="$PROFILE" \
  --no-first-run \
  --no-default-browser-check \
  --disable-features=TranslateUI \
  --disable-background-timer-throttling \
  --disable-renderer-backgrounding \
  --disable-backgrounding-occluded-windows \
  "$URL" >/tmp/autoapply-chrome.log 2>&1 &
disown

for i in 1 2 3 4 5 6 7 8 9 10; do
  sleep 2
  if curl -s -m 3 "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1; then
    echo "DevTools ready on $PORT (profile $PROFILE)."
    exit 0
  fi
done
echo "Chrome started but DevTools did not answer; see /tmp/autoapply-chrome.log" >&2
exit 1
