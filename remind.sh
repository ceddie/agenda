#!/data/data/com.termux/files/usr/bin/sh
# Wird von termux-job-scheduler alle 15 Min. aufgerufen: prüft Favoriten und sendet Erinnerungen.
exec node "$HOME/bonn-events/server.js" --remind-once
