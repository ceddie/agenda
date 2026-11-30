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
  └─ sammler/  liest staedte/*.yml → ruft Adapter → klassifiziert → führt Dubletten zusammen
       └─ schreibt _site/<stadt>/events.json + quellen.json
            └─ Deploy auf GitHub Pages
Browser
  └─ lädt nur /agenda/<stadt>/events.json (gleiche Origin)
  └─ Favoriten etc. in localStorage, Schlüssel pro Stadt: "<stadt>:favoriten"
```

Nebeneffekt: Jede Quelle wird einmal pro Lauf abgefragt statt einmal pro Nutzer – gut für bonn.de,
das schnelle Abrufe drosselt.

## Verzeichnisaufbau (Ziel)

```
staedte/
  bonn.yml                   Quellen + Einstellungen einer Stadt
schema/
  stadt.schema.json          Format der Stadt-Dateien (CI-Prüfung)
sammler/                     Node.js, läuft nur in Actions
  index.js                   Einstieg: alle oder eine Stadt sammeln
  adapter/                   generische Quellen-Typen
    ical.js rss.js wordpress-tribe.js gancio.js plone.js telegram.js html.js wiederkehrend.js
  spezial/                   Quellen, die eigenen Code brauchen (bonn-de.js, theater-bonn.js, …)
  klassifikation.js          Themen, Musik-Richtungen, Vorträge, Schauspiel, Spiele
web/                         eine Oberfläche für alle Städte (HTML/CSS/JS, Service Worker)
daten/<stadt>/stand.json     Sammel-Stand (Erstsichtung für „Neu“, Caches) – wird vom Lauf committet
.github/workflows/
  sammeln.yml                cron + manuell: sammeln, Stand committen, Pages deployen
  pruefen.yml                bei PR: Schema prüfen, geänderte Stadt testweise sammeln
```

Der Lauf committet `daten/` bei jeder Änderung. Das hält den Stand für „Neu seit 24 h“ fest und
verhindert, dass GitHub zeitgesteuerte Workflows nach 60 Tagen ohne Aktivität abschaltet.

## Format einer Stadt-Datei (Entwurf)

```yaml
stadt: Bonn
kennung: bonn                 # wird zum Pfad /agenda/bonn/
zeitzone: Europe/Berlin
tage_voraus: 21
quellen:
  - name: Harmonie Bonn
    typ: wordpress-tribe      # ical | rss | wordpress-tribe | gancio | plone | telegram | html | wiederkehrend | spezial
    url: https://www.harmonie-bonn.de
    filter: { kategorie: Concert }
    themen: [Konzerte & Musik]
    beschreibung: Konzerte (Pop, Rock, Jazz, Folk)
  - name: Datenburg
    typ: wiederkehrend
    termine:
      - titel: Offener Burgabend
        regel: weekly
        wochentag: 2
        zeit: "18:00"
        ort: Datenburg, Bornheimer Straße 25, Bonn
  - name: Veranstaltungskalender der Stadt Bonn
    typ: spezial
    modul: bonn-de
    url: https://www.bonn.de/bonn-erleben/ausgehen-und-erleben/veranstaltungskalender.php
```

Aus den `quellen` entsteht automatisch die Quellenliste auf der Seite.

## Termin-Datensatz (`events.json`)

`id, titel, start, ende, ganztags, ort, url, quelle, themen[], auszug, entdeckt`

- `auszug`: höchstens ca. 300 Zeichen, Volltexte werden nicht übernommen – es wird auf die Quelle verlinkt.

## Was aus dem bisherigen Stand wegfällt oder sich ändert

- **Termux-Server, Android-App, Termux-Erinnerungen** (`server.js`, `android/`, `start.sh`, `serve.sh`,
  `remind.sh`, `setup-reminders.sh`) entfallen.
- **Erinnerungen:** Ohne Server keine geplanten Push-Benachrichtigungen. Stattdessen „In Kalender“
  (`.ics`-Export) – der Kalender des Geräts erinnert.
- **`core.js`** wird aufgeteilt: Sammeln und Klassifizieren → `sammler/`, Favoriten und Anzeige → `web/`.
  Bonn-spezifische Listen (z. B. `CLUBS`, `PLAY_BAD_VENUE`, `BONN_CAT_TOPICS`) wandern in `bonn.yml`
  oder in die Spezial-Adapter.

## Rechtliches (vor Veröffentlichung)

- Impressum und Datenschutzerklärung (Hinweis: GitHub als Hoster verarbeitet IP-Adressen in Logs).
- Nur Titel, Zeit, Ort, Link und kurzer Auszug aus den Quellen.
- Bewusst entscheiden, welche Telegram-Kanäle öffentlich gespiegelt werden.

## Offen

- GitHub-Accountname (bestimmt die Adresse)
- Name des Repos (Vorschlag: `agenda`)
