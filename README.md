# Agenda – lokale Termine als Web-App

**Bonn:** https://ceddie.github.io/agenda/bonn/

Die Agenda sammelt Vorträge, Lesungen, Diskussionen, Konzerte, Theater und offene Treffen aus vielen
lokalen Quellen – Stadt, Uni, Kulturorte und Initiativen – und zeigt sie übersichtlich auf einer Seite.
Du legst fest, was dich interessiert; gemerkt wird das nur auf deinem Gerät.

🔒 **Datenschutz:** Interessen, Stichwörter und Favoriten werden ausschließlich lokal im Browser
gespeichert. Es gibt kein Konto, keinen eigenen Server und kein Tracking – die Seite lädt nur die
öffentliche Terminliste.

💚 **Spenden:** Gefällt dir die Agenda? Dann unterstütze die [Datenburg e.V.](https://datenburg.org/) –
Bonner Hackspace und Chaostreff, gemeinnützig – mit einer
[Spende über Betterplace](https://www.betterplace.org/de/projects/157862).

## Funktionen

- Termine der nächsten 3 Wochen aus über zehn Quellen, Dubletten werden zusammengeführt
- Themen mit 👍 / – / 🚫 bewerten, Stichwörter immer zeigen oder ausblenden, Orte und Quellen ausblenden
- „Für mich“ und „Alle“, Suche, Filter „Neu“ (seit < 24 h entdeckt)
- ⭐ Favoriten, 📅 „In Kalender“ (`.ics`-Datei mit Erinnerung am Vortag), Teilen
- Offline nutzbar (PWA mit Service Worker), auf dem Handy zum Homescreen hinzufügbar

## So funktioniert es

Eine Webseite darf fremde Seiten nicht direkt abrufen (CORS). Deshalb sammelt ein
[GitHub-Actions-Workflow](.github/workflows/pages.yml) alle 6 Stunden die Termine
(`node server.js --refresh-only`), baut die Seite (`build-site.sh`) und veröffentlicht sie auf
GitHub Pages. Der Browser lädt nur die fertige `events.json`.

Die Quellen einer Stadt stehen in [`staedte/<kennung>.yml`](staedte/bonn.yml). Aufbau des Projekts:
[ARCHITEKTUR.md](ARCHITEKTUR.md).

## Deine Stadt hinzufügen

Meist reicht eine YAML-Datei mit den Quellen. Die Anleitung steht in **[CONTRIBUTING.md](CONTRIBUTING.md)**.
Sammeln und lokales Testen gehen schon, die Veröffentlichung weiterer Städte ist noch in Arbeit.

## Quellen (Bonn)

| Quelle | Abruf |
|---|---|
| Veranstaltungskalender der Stadt Bonn (bonn.de) | RSS je Tag + iCal je Termin |
| Uni Bonn – Veranstaltungen | HTML-Liste |
| Institut für Philosophie, Uni Bonn | Plone-Liste |
| Systematische Theologie & Ethik (Sozialethik), Uni Bonn | Plone-Liste |
| IMPULSE, Uni Bonn | HTML |
| CST Uni Bonn | HTML, Datumsangaben aus Fließtext |
| Flying High Bonn | Gancio-API |
| Harmonie Bonn (Konzerte) | WordPress/Tribe-REST-API |
| Theater Bonn | CultureBase-JSON |
| Links-Grüne Liste | WordPress/Tribe-REST-API |
| SDS – bundesweite Bildungsreihe | linke-sds.org/mitmachen |
| Datenburg (Hackspace) | feste Termine aus `staedte/bonn.yml` |
| Telegram-Kanäle (Flying High, Alte VHS, Bündnis gegen Rechts, Linkes Zentrum, Bonn.jetzt) | öffentliche Vorschau `t.me/s/<kanal>` |

Übernommen werden nur Titel, Zeit, Ort, Link und ein Auszug – für Details führt jeder Termin zur Quelle.

## Lokal entwickeln

Node.js ab Version 22:

```sh
npm ci --ignore-scripts                   # einmalig: yaml, ical.js, ajv
npm test                                  # Stadt-Dateien prüfen und Tests ausführen
PORT=8790 node server.js                  # Server mit Live-Abruf unter http://127.0.0.1:8790/
node server.js --refresh-only             # nur Termine sammeln (nach data/)
node server.js --test-source "Uni Bonn"   # einzelne Quelle testen
sh build-site.sh                          # statische Seite nach _site/ bauen (wie auf GitHub Pages)
```

| Pfad | Inhalt |
|---|---|
| `staedte/` | eine Datei je Stadt: Quellen und Einstellungen |
| `schema/` | Format der Stadt-Dateien |
| `sammler/adapter/` | allgemeine Quellen-Typen |
| `sammler/spezial/` | Sonderfälle je Stadt, Vorlage in `_vorlage.js` |
| `core.js` | Erkennung, Klassifikation, Zusammenführung, Favoriten (läuft in Node und im Browser) |
| `server.js` | Sammeln per Kommandozeile und lokaler Entwicklungsserver |
| `public/` | Web-Oberfläche (HTML/CSS/JS, Service Worker, Icons) |
| `site-index.html` | Städte-Übersicht unter `/agenda/` |
| `build-site.sh` | baut `_site/` für GitHub Pages |
| `android/`, `start.sh`, `serve.sh`, `remind.sh`, `setup-reminders.sh` | frühere Android-/Termux-Variante, nicht mehr lauffähig (letzter passender Stand: Commit `7832677`) |

## Lizenz

[AGPL-3.0](LICENSE): Wer eine veränderte Fassung online anbietet, muss deren Quellcode ebenfalls offenlegen.
