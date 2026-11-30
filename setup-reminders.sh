#!/data/data/com.termux/files/usr/bin/sh
# Einmalig in Termux ausführen:  sh ~/bonn-events/setup-reminders.sh
set -e
command -v termux-notification >/dev/null 2>&1 || pkg install -y termux-api
chmod +x "$HOME/bonn-events/remind.sh"
# Prüft alle 15 Minuten – auch wenn der Server nicht läuft, und nach Neustart (persisted)
termux-job-scheduler --job-id 4711 --period-ms 900000 --persisted true --script "$HOME/bonn-events/remind.sh"
termux-notification --id ba-test --title "Bonner Agenda" --content "Erinnerungen sind eingerichtet ✓"
echo "Fertig: Erinnerungen an Favoriten aktiv (1 Tag und 2 Stunden vorher)."
