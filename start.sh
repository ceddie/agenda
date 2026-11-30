#!/data/data/com.termux/files/usr/bin/sh
# Startet den Bonner-Agenda-Server (falls nicht aktiv) und holt die App im Browser in den Vordergrund.
APP="$HOME/bonn-events"
URL="http://127.0.0.1:8787/"
if ! curl -s -m 1 "${URL}api/ping" >/dev/null 2>&1; then
  mkdir -p "$APP/data"
  setsid nohup node "$APP/server.js" >>"$APP/data/server.log" 2>&1 </dev/null &
  i=0
  while [ $i -lt 30 ]; do
    curl -s -m 1 "${URL}api/ping" >/dev/null 2>&1 && break
    sleep 0.2; i=$((i+1))
  done
fi
# Firefox gezielt starten und nach vorne holen; Fallback: Standardbrowser
am start --user 0 -a android.intent.action.VIEW -d "$URL" \
  --activity-reorder-to-front \
  -n org.mozilla.firefox/org.mozilla.fenix.IntentReceiverActivity >/dev/null 2>&1 \
  || termux-open-url "$URL"
