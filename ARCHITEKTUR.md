# Agenda – Architektur

Statische Web-Apps für lokale Termine, gehostet auf GitHub Pages. Die erste Stadt ist Bonn,
weitere Städte kommen per Pull Request mit einer einzigen Datei dazu.

## Entscheidungen (Stand 2026-11-30)

| Thema | Entscheidung |
|---|---|
| Hosting | GitHub Pages, privater Account, keine eigene Domain |
| Adresse | `https://ceddie.github.io/agenda/<stadt>/` (Bonn: `/agenda/bonn/`) – Städte als Pfade, ein Repo `agenda` |
| Plattform | nur Web-App (PWA); Android-App und Termux-Betrieb entfallen |
| Nutzerdaten | ausschließlich lokal im Browser (Favoriten, Filter, Gesehen-Status) – kein Konto, kein Tracking, kein eigener Server |
| Termindaten | öffentlich, werden von GitHub Actions gesammelt und als statisches JSON veröffentlicht |
| Quellen | pro Stadt eine Datei `staedte/<stadt>.yml`, geprüft per JSON-Schema |

## Warum ein Sammler in GitHub Actions?

Eine Webseite darf fremde Seiten (bonn.de, t.me, Uni-Seiten …) wegen CORS nicht direkt abrufen.
Bisher lief der Abruf im Node-Server (Termux) bzw. in der WebView über `file://`. Auf GitHub Pages
übernimmt das ein zeitgesteuerter Actions-Lauf:

```
GitHub Actions (cron, alle 6 h)
  └─ liest staedte/bonn.yml → ruft Adapter → klassifiziert → führt Dubletten zusammen
       └─ schreibt _site/bonn/events.json
            └─ Deploy auf GitHub Pages
Browser
  └─ lädt nur /agenda/bonn/events.json (gleiche Origin)
  └─ Favoriten etc. in localStorage (noch nicht nach Städten getrennt)
```

Nebeneffekt: Jede Quelle wird einmal pro Lauf abgefragt statt einmal pro Nutzer – gut für bonn.de,
das schnelle Abrufe drosselt.

## Verzeichnisaufbau

```
staedte/<kennung>.yml          Quellen + Einstellungen einer Stadt
schema/stadt.schema.json       Format der Stadt-Dateien
sammler/adapter/               allgemeine Quellen-Typen
sammler/spezial/<kennung>/     Sonderfälle einer Stadt (werden automatisch gefunden)
sammler/spezial/gemeinsam/     Sonderfälle, die mehrere Städte nutzen können
sammler/spezial/_vorlage.js    Vorlage für neue Sonderfälle
sammler/pruefen.js             Prüfung (npm run pruefen), Tests in sammler/test/ (npm test)
core.js                        Erkennung, Klassifikation, Zusammenführung, Favoriten
public/                        Oberfläche
```

Der Sammel-Stand (`data/`) liegt im Actions-Cache und wird nicht committet. Offen: GitHub schaltet
zeitgesteuerte Workflows nach 60 Tagen ohne Repo-Aktivität ab.

## Format einer Stadt-Datei

Beispiel: [`staedte/bonn.yml`](staedte/bonn.yml). Alle Felder: [`schema/stadt.schema.json`](schema/stadt.schema.json).

Quellen-Typen, Sonderfälle und Testen: [CONTRIBUTING.md](CONTRIBUTING.md).

Spezial-Module sind Code und laufen beim Sammeln mit: vor dem Übernehmen eines PRs immer durchlesen.

## Veröffentlichte Daten (`events.json`)

Nur Termine mit höchstens 300 Zeichen Auszug. Volltexte und Telegram-Beiträge bleiben im Sammel-Stand.

## Was aus dem bisherigen Stand wegfällt oder sich ändert

- **Termux-Server, Android-App, Termux-Erinnerungen** (`server.js`, `android/`, `start.sh`, `serve.sh`,
  `remind.sh`, `setup-reminders.sh`) entfallen.
- **Erinnerungen:** Ohne Server keine geplanten Push-Benachrichtigungen. Stattdessen „In Kalender“
  (`.ics`-Export) – der Kalender des Geräts erinnert.
- **`config.json`** ist durch `staedte/bonn.yml` ersetzt; Bonner Sonderfälle liegen in `sammler/spezial/bonn/`.

## Rechtliches (vor Veröffentlichung)

- Impressum und Datenschutzerklärung (Hinweis: GitHub als Hoster verarbeitet IP-Adressen in Logs).
- Nur Titel, Zeit, Ort, Link und kurzer Auszug aus den Quellen.
- Bewusst entscheiden, welche Telegram-Kanäle öffentlich gespiegelt werden.

## Offen

1. ✓ Format, Schema, allgemeine Adapter, Sonderfälle je Stadt, Bonn umgestellt
2. Oberfläche, Browser-Speicher, Service Worker und Build für mehrere Städte
3. PR-Prüfung ohne Schreibrechte, Branchschutz (Anleitung für Beiträge: ✓)
4. Probe mit einer zweiten Stadt (Köln)
