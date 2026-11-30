# Eine Stadt hinzufügen

Danke, dass du mitmachen willst! Für eine neue Stadt brauchst du in den meisten Fällen **nur eine YAML-Datei**
mit ihren Veranstaltungsquellen. Programmieren musst du nur, wenn eine Quelle kein gängiges Format anbietet.

> **Stand:** Sammeln, Prüfen und lokales Testen funktionieren für jede Stadt. Die **Veröffentlichung** weiterer
> Städte ist noch in Arbeit: Oberfläche und Build sind bisher auf Bonn ausgelegt (siehe [ARCHITEKTUR.md](ARCHITEKTUR.md#offen)).
> Stadt-Dateien kannst du trotzdem schon einreichen. Fällt dir vorher eine Frage ein, öffne ein Issue.

## Kurzfassung

1. Repo forken und klonen, `npm ci --ignore-scripts`
2. `staedte/<kennung>.yml` anlegen
3. `npm run pruefen` und jede Quelle mit `--test-source` ausprobieren
4. `npm test`, dann Pull Request öffnen

## 1. Einrichten

Du brauchst Git und Node.js ab Version 22.

```sh
git clone https://github.com/<dein-name>/agenda.git
cd agenda
npm ci --ignore-scripts
npm test
```

## 2. Stadt-Datei anlegen

Die **Kennung** besteht aus Kleinbuchstaben, Ziffern und Bindestrichen, ohne Umlaute (`koeln`, `bad-honnef`).
Sie ist zugleich Dateiname und späterer Pfad der Seite. Beispiel `staedte/koeln.yml`:

```yaml
stadt: Köln
kennung: koeln
zeitzone: Europe/Berlin
quellen:
  - name: Musterkalender
    typ: ical
    url: https://www.example.org/termine.ics
    website: https://www.example.org/termine
```

| Feld | Pflicht | Bedeutung |
|---|---|---|
| `stadt` | ja | Name der Stadt |
| `kennung` | ja | muss dem Dateinamen entsprechen |
| `zeitzone` | ja | derzeit nur `Europe/Berlin` |
| `quellen` | ja | Liste der Quellen, siehe unten |
| `tage_voraus` | nein | wie weit vorausgeschaut wird, 1–60 (Standard 21) |
| `musik_clubs` | nein | Spielorte, deren Konzerte ohne erkennbare Richtung als Pop & Rock gelten |

## 3. Den passenden Quellen-Typ finden

Geh die Liste von oben nach unten durch und nimm den ersten Treffer:

| Woran du es erkennst | Typ |
|---|---|
| Link „Kalender abonnieren“, Adresse endet auf `.ics` | [`ical`](#ical) |
| `https://<seite>/wp-json/tribe/events/v1/events` liefert JSON | [`wordpress-tribe`](#wordpress-tribe) |
| `https://<seite>/api/events` liefert JSON, Fußzeile nennt Gancio | [`gancio`](#gancio) |
| Im Seitenquelltext steht `application/ld+json` mit `"@type": "Event"` | [`jsonld`](#jsonld) |
| RSS-Feed, der `ev:startdate` oder `xcal:dtstart` enthält | [`rss`](#rss) |
| Hochschul- oder Behördenseite mit Plone (`class="dtstart"` im Quelltext) | [`plone`](#plone) |
| Öffentlicher Telegram-Kanal, unter `https://t.me/s/<kanal>` lesbar | [`telegram`](#telegram) |
| Fester Termin, der sich jede Woche oder jeden Monat wiederholt | [`wiederkehrend`](#wiederkehrend) |
| Nichts davon passt | [`spezial`](#4-sonderfälle-mit-eigenem-code) |

Diese Felder gibt es bei fast allen Typen (welche genau, steht im [Schema](schema/stadt.schema.json)):

| Feld | Bedeutung |
|---|---|
| `name` | eindeutiger Name der Quelle (Pflicht) |
| `anzeige` | Name auf der Seite, falls er abweichen soll |
| `url` | Adresse der Quelle, nur `https://` (Pflicht außer bei `telegram`) |
| `themen` | Themen, die jeder Termin dieser Quelle bekommt – nur [erlaubte Themen](#themen) |
| `tags` | freie Schlagwörter an jedem Termin |
| `ort` | Ort, wenn die Quelle keinen nennt |
| `website` | Link für Termine ohne eigenen Link (`ical`, `rss`) |

### ical

Serientermine, Ausnahmen, Absagen und Zeitzonen werden ausgewertet.

```yaml
- name: Stadtbibliothek
  typ: ical
  url: https://www.example.org/termine.ics
  website: https://www.example.org/termine
  ort: Zentralbibliothek, Musterplatz 1, Köln
  themen: [Kultur & Literatur]
```

### wordpress-tribe

`url` ist die Startseite, der API-Pfad wird ergänzt.

```yaml
- name: Konzerthaus
  typ: wordpress-tribe
  url: https://www.example.org
  beschreibung: auszug                    # voll (Standard) oder auszug
  ende: false                             # unbrauchbare Endzeiten weglassen
  konzert_kategorien: [concert, konzert]  # nur diese Kategorien gelten als Konzert
  musikrichtung: Pop & Rock               # falls keine Richtung erkannt wird
```

### gancio

```yaml
- name: Freier Kalender
  typ: gancio
  url: https://www.example.org
  themen: [Links & Alternativ]
```

### jsonld

`url` ist die Programmseite, in deren Quelltext die Termine stehen.

```yaml
- name: Museum
  typ: jsonld
  url: https://www.example.org/programm
  ort: Museum, Musterweg 2, Köln
```

### rss

`pubDate` ist fast immer das Datum der *Meldung*, nicht der Veranstaltung. Setz `datum: pubDate` nur, wenn du das
geprüft hast.

```yaml
- name: Volkshochschule
  typ: rss
  url: https://www.example.org/feed.xml
```

### plone

```yaml
- name: Institut für Geschichte
  typ: plone
  url: https://www.example.org/veranstaltungen
  themen: [Wissenschaft]
  tags: [Vortrag]
```

### telegram

Höchstens ein Eintrag je Stadt, alle Kanäle stehen darunter. Termine werden aus dem Text erkannt, die Beiträge selbst
nicht veröffentlicht. Bitte nur Kanäle eintragen, die sich erkennbar an die Öffentlichkeit richten.

```yaml
- name: Telegram
  typ: telegram
  kanaele:
    - name: musterkanal
      anzeige: Muster-Kanal
      ort: Musterzentrum, Musterstraße 3, Köln
      themen: [Politik & Gesellschaft]
```

### wiederkehrend

```yaml
- name: Musterverein
  typ: wiederkehrend
  url: https://www.example.org
  termine:
    - titel: Offener Spieleabend
      regel: woechentlich
      wochentag: Dienstag
      zeit: "19:00"
      ort: Vereinsheim, Musterstraße 3, Köln
    - titel: Repair-Café
      regel: monatlich
      nummer: 1              # der erste Samstag im Monat
      wochentag: Samstag
      zeit: "14:00"
```

### Themen

Themen werden automatisch aus Titel und Beschreibung erkannt. Zusätzlich setzen kannst du:

Politik & Gesellschaft · Philosophie · Technik & Gesellschaft · Wissenschaft · Vorträge & Diskussionen ·
Kultur & Literatur · Schauspiel · Konzerte & Musik · Spiele · Links & Alternativ · Comedy & Kabarett · Tanz & Party ·
Märkte & Feste · Führungen & Ausflüge · Familie & Kinder · Sport & Bewegung · Kurse & Workshops

## 4. Sonderfälle mit eigenem Code

Passt kein Typ, schreibst du ein kleines Modul. Am übrigen Code änderst du dafür nichts, Module werden automatisch gefunden.

```sh
mkdir -p sammler/spezial/koeln
cp sammler/spezial/_vorlage.js sammler/spezial/koeln/muster.js
```

```yaml
- name: Muster
  typ: spezial
  modul: koeln/muster
  url: https://www.example.org/programm
  optionen:
    saal: Großer Saal
```

Ein Modul hat diesen Aufbau:

| Teil | Bedeutung |
|---|---|
| `beschreibung` | was die Quelle ist und warum kein allgemeiner Typ reicht (Pflicht) |
| `optionen` | eigene Einstellungen als JSON-Schema je Feld |
| `pflicht` | welche Optionen angegeben sein müssen |
| `erstelle(helfer)` | liefert `async (win, progress, q, live) => [Termine]` (Pflicht) |

- `win.start` und `win.end` begrenzen den Zeitraum (Millisekunden), `q` ist dein Eintrag aus der Stadt-Datei.
- `progress('Text')` zeigt den Fortschritt an, `live(liste)` ist optional für Zwischenstände.

Ein Termin braucht `title`, `url` und `start`. Alles andere ist freiwillig:

| Feld | Bedeutung |
|---|---|
| `title`, `url`, `start` | Titel, `http(s)`-Link, Beginn in Millisekunden |
| `end` | Ende in Millisekunden oder `null` |
| `allDay` / `noTime` | ganztägig / Uhrzeit unbekannt |
| `location`, `desc` | Ort, Beschreibung (veröffentlicht werden höchstens 300 Zeichen) |
| `tags`, `topics` | Schlagwörter, Themen – ohne `topics` werden sie automatisch erkannt |
| `soldOut` | ausverkauft, wird ausgeblendet |

Die wichtigsten Helfer (alle stehen in `core.js` im Objekt `helfer`):

| Helfer | Zweck |
|---|---|
| `get(url)` | Seite als Text laden, mit Wiederholung. Bitte immer diesen benutzen, kein eigenes `fetch` |
| `pool(liste, n, fn)`, `sleep(ms)` | begrenzt parallel abrufen, Pausen einlegen |
| `berlinToUtc(jahr, monat, tag, h, min)` | Ortszeit in Zeitstempel, Sommerzeit inklusive |
| `stripTags`, `decodeEntities`, `pageText` | HTML in Text umwandeln |
| `parseIcs`, `icsDate`, `parseRss`, `extractDates`, `findTime` | Formate und Datumsangaben lesen |
| `adapter('ical')` | einen allgemeinen Typ mitbenutzen und nur das Ergebnis anpassen |
| `einordnen(termin, q)` | Themen und Musikrichtung bestimmen |
| `speicher` | Objekt, das zwischen den Läufen erhalten bleibt (z. B. schon geladene Detailseiten) |

Regeln:

- Eine Stadt darf nur Module aus ihrem eigenen Ordner und aus `gemeinsam/` verwenden. Was mehreren Städten nützt,
  gehört nach `sammler/spezial/gemeinsam/`.
- Tests legst du als `<name>.test.js` daneben, `npm test` findet sie von selbst. Bitte mit Beispieltext statt echtem Abruf.
- Keine zusätzlichen npm-Pakete, keine Zugriffe auf Dateien, Umgebungsvariablen oder Programme.
- Wirft dein Modul einen Fehler, fällt nur deine Quelle aus.

## 5. Testen

```sh
npm run pruefen -- koeln                                # Datei gegen das Format prüfen
STADT=koeln node server.js --test-source "Musterverein" # eine Quelle abrufen und Termine anzeigen
STADT=koeln node server.js --refresh-only               # alle Quellen, Ergebnis in data/koeln/
STADT=koeln PORT=8790 node server.js                    # im Browser ansehen: http://127.0.0.1:8790/
npm test
```

- Titel und Quellenliste der Seite sagen lokal noch „Bonn“, die Termine sind aber die deiner Stadt.
- Telegram lässt sich nicht mit `--test-source` abrufen: erst `--refresh-only`, dann `STADT=koeln node server.js --test-telegram`.
- Unter Windows (PowerShell) setzt du Variablen so: `$env:STADT="koeln"; node server.js --refresh-only`

Vergleich ein paar Termine mit der Originalseite. Typische Fehler:

| Was du siehst | Woran es meist liegt |
|---|---|
| Alle Uhrzeiten um 1–2 Stunden verschoben | Zeitzone: `berlinToUtc` statt `Date.UTC` oder `new Date(…)` |
| Keine Termine | Adresse falsch, oder es gibt keine in den nächsten Wochen |
| `must NOT have additional properties` | Tippfehler im Feldnamen, oder das Feld gibt es bei diesem Typ nicht |
| `must match pattern "^https://…` | Adresse beginnt mit `http://`, ist eine IP-Adresse oder enthält Leerzeichen |
| `HTTP 403` oder `HTTP 429` | die Seite will keine automatischen Abrufe – nicht umgehen |

## 6. Pull Request

Ein PR sollte nur **eine Stadt** betreffen und enthält `staedte/<kennung>.yml`, dazu bei Bedarf
`sammler/spezial/<kennung>/`. Bitte **nicht** committen: `data/`, `_site/`, `node_modules/`.

Für Quellen gilt:

- Nur öffentlich zugängliche Seiten, keine Anmeldung und keine Umgehung von Sperren.
- `robots.txt` und Nutzungsbedingungen beachten. Schnittstellen (`.ics`, API) gehen vor HTML-Auslesen.
- Sparsam abrufen: alle 6 Stunden ein Lauf, bei Detailseiten Pausen und `speicher` nutzen.
- Keine privaten Termine und keine privaten Kontaktdaten.
- Die Auswahl soll die Stadt breit abbilden. Wer eine Quelle betreibt und nicht gelistet sein möchte, kann ein Issue öffnen.

Mit dem PR stellst du deinen Beitrag unter die [AGPL-3.0](LICENSE).
