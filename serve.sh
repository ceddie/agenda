#!/data/data/com.termux/files/usr/bin/sh
# Startet den Bonner-Agenda-Server (falls nicht aktiv) – ohne Browser. Wird von der Android-App über Termux aufgerufen.
# node läuft im Vordergrund dieses Termux-Tasks: so hält Termux seinen Vordergrund-Dienst (Benachrichtigung)
# und Android beendet den Server nicht, sobald Termux im Hintergrund ist.
APP="$HOME/bonn-events"
URL="http://127.0.0.1:8787/"
curl -s -m 1 "${URL}api/ping" >/dev/null 2>&1 && exit 0
mkdir -p "$APP/data"
exec node "$APP/server.js" >>"$APP/data/server.log" 2>&1 </dev/null
