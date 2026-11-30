# Bonner Agenda

Lokale WebApp für **politische, philosophische, wissenschaftliche und sozio-kulturelle Termine in Bonn** –
von Vorträgen an der Uni über Lesungen und Podien bis zu Demos, Hackspace-Abenden und linker Subkultur.

Zwei Betriebsarten, dieselbe Logik (`core.js`):

- **Android-App** (`BonnerAgenda.apk`, ca. 50 KB): eigenständig, **ohne Termux**. Die App ruft die Quellen
  selbst ab, speichert alles lokal und erinnert per Android-Benachrichtigung.
- **Termux + Browser**: ein kleiner Node.js-Server (ohne zusätzliche Pakete) unter `http://127.0.0.1:8787/`.

Es gibt kein Konto, keine Cloud und kein Tracking.

## Funktionen

- Termine der nächsten 3 Wochen aus über zehn Quellen, Dubletten werden zusammengeführt
- 🎵 **Konzerte** (Klassik, Kirchenmusik, Chor, Pop & Rock, Jazz & Blues, Folk & Weltmusik): Thema „🎵 Konzerte & Musik“ mit Unterfiltern nach Richtung
- 🎤 **Vorträge & Diskussionen**: Vorträge, Podien, Gesprächsformate aus allen Quellen (eigenes Thema)
- 🎭 **Schauspiel**: Theater Bonn (Schauspielhaus, Werkstatt) + Sprechtheater aus bonn.de (ohne Oper/Musical/Kinderstücke/Comedy)
- 🎲 **Spiele**: Brett-, Karten-, Rollenspiel-Treffs und Spieleabende
- Filter nach Themen, Suche, Filter „Neu“ (seit < 24 h entdeckt, grün markiert)
- ⭐ Favoriten mit **Erinnerungen** als Android-Benachrichtigung (1 Tag und 2 Stunden vorher)
- 📅 **In Kalender**: öffnet den Android-Kalender mit vorausgefülltem Termin (Fallback: `.ics`-Datei)
- Teilen von Terminen, offline nutzbar (PWA mit Service Worker)

## Quellen

| Quelle | Abruf |
|---|---|
| Veranstaltungskalender der Stadt Bonn (bonn.de) – inkl. Konzerte (Klassik, Kirchen, Chöre) | RSS je Tag + iCal je Termin, Ort von der Terminseite; Cache in `data/ics-cache.json` |
| Uni Bonn – Veranstaltungen | HTML-Liste |
| Institut für Philosophie, Uni Bonn | Plone-Liste |
| Systematische Theologie & Ethik (Sozialethik), Uni Bonn | Plone-Liste |
| IMPULSE, Uni Bonn | HTML |
| CST Uni Bonn | HTML, Datumsangaben aus Fließtext |
| Flying High Bonn (linke Subkultur & Politik) | Gancio-API |
| Harmonie Bonn (Konzerte: Pop, Rock, Jazz, Folk) | WordPress/Tribe-REST-API, nur Kategorie „Concert“ |
| Theater Bonn (Schauspiel, Godesberger Gespräche, Wissenschaft im Theater, Einführungsmatinéen …) | CultureBase-JSON `theater-bonn.de/de_DE/event.json` (Datum aus `EventOrderValue`), Matinéen über `status=einfuehrungsmatinee` |
| Links-Grüne Liste | WordPress/Tribe-REST-API |
| SDS – bundesweite Bildungsreihe | linke-sds.org/mitmachen |
| Datenburg (Hackspace) | feste Termine aus `config.json` |
| Telegram-Kanäle (Flying High, Alte VHS, Bündnis gegen Rechts, Linkes Zentrum, Bonn.jetzt) | öffentliche Vorschau `t.me/s/<kanal>`, Termine werden aus den Beiträgen erkannt |

Hinweis: bonn.de drosselt schnelle Abrufe. Die Aktualisierung arbeitet deshalb absichtlich langsam und
nimmt bei Ausfällen die zwischengespeicherten Termine.

## Installation

### 1. Termux vorbereiten

Termux **aus F-Droid** installieren (die Play-Store-Version ist veraltet), dazu am besten auch
**Termux:API** (für Erinnerungen) und optional **Termux:Widget** (für einen Startknopf auf dem Homescreen).

In Termux:

```sh
pkg install nodejs curl termux-api
```

### 2. Projekt entpacken

Das Archiv **direkt in den Termux-Home-Ordner** entpacken – die Pfade sind fest auf
`/data/data/com.termux/files/home/bonn-events` eingestellt:

```sh
cd ~
tar xzf bonner-agenda.tar.gz
chmod +x bonn-events/*.sh
```

### 3. Starten – eine von drei Varianten

**a) Android-App (empfohlen, braucht kein Termux)**

`BonnerAgenda.apk` installieren und öffnen, Benachrichtigungen erlauben – fertig. Die Schritte 1–2 oben
und alles zu Termux sind dafür nicht nötig.

Die Oberfläche und `core.js` liegen in der APK; die Seite wird von `file://` geladen, wo das WebView
fremde Seiten ohne CORS-Sperre abrufen darf. Eine kleine Java-Brücke (`AgendaBridge`) übernimmt
Speichern (App-Ordner), Kalender, Teilen und Erinnerungen (AlarmManager, auch nach Neustart).
Läuft beim ersten Start noch der alte Termux-Server, übernimmt die App dessen Favoriten und Termine.

**b) Homescreen-Knopf mit Termux:Widget** (öffnet die Seite in Firefox bzw. im Standardbrowser)

```sh
mkdir -p ~/.shortcuts
printf '#!/data/data/com.termux/files/usr/bin/sh\nexec "$HOME/bonn-events/start.sh"\n' > ~/.shortcuts/Bonner-Agenda
chmod +x ~/.shortcuts/Bonner-Agenda
```

Dann das Termux:Widget auf den Homescreen ziehen. Damit Termux den Browser nach vorne holen darf,
in den Android-Einstellungen für Termux **„Über anderen Apps einblenden“** erlauben.

**c) Von Hand**

```sh
~/bonn-events/start.sh        # startet den Server (falls nötig) und öffnet den Browser
```

### 4. Erste Termine laden

Nach der Installation ist die Liste leer: in der App oben auf **↻ (Aktualisieren)** tippen. Der erste
Durchlauf dauert einige Minuten, weil bonn.de langsam abgefragt wird; spätere Durchläufe gehen dank
Cache schneller.

### 5. Erinnerungen einrichten (optional)

```sh
sh ~/bonn-events/setup-reminders.sh
```

Dadurch wird ein Termux-Job eingerichtet, der alle 15 Minuten die Favoriten prüft – auch wenn
der Server nicht läuft und nach einem Neustart des Handys. Zur Bestätigung erscheint eine Test-Benachrichtigung.

## Anpassen (`config.json`)

- `port`: Port des Servers (Standard 8787; die Android-App erwartet 8787)
- `daysAhead`: wie viele Tage im Voraus gesucht wird
- `bonnDeFulltext`: Suchbegriffe für den bonn.de-Kalender
- `telegramChannels`: öffentliche Telegram-Kanäle, z. B.
  `{ "name": "kanalname", "label": "Anzeigename", "left": true, "defaultLocation": "Ort, Bonn" }`
- `recurring`: feste wiederkehrende Termine (`"rule": "weekly"` mit `weekday` 0 = Sonntag … 6 = Samstag,
  oder `"rule": "monthly-nth"` mit `nth` für „n-ter Wochentag im Monat“)

Nach Änderungen den Server neu starten (siehe unten).

## Bedienung im Terminal

```sh
pgrep -f "^node .*server.js" | xargs kill      # Server stoppen
node ~/bonn-events/server.js --refresh-only     # Termine ohne Server aktualisieren
node ~/bonn-events/server.js --test-source "Uni Bonn"   # einzelne Quelle testen
tail -f ~/bonn-events/data/server.log           # Log ansehen
```

## Dateien

| Pfad | Inhalt |
|---|---|
| `core.js` | gesamte Logik: Quellen, Erkennung, Klassifikation, Favoriten, Erinnerungsplan (Node und WebView) |
| `server.js` | Node-Hülle für Termux: HTTP-Server, Kalender/Teilen/Erinnerungen über Termux:API |
| `config.json` | Einstellungen, Telegram-Kanäle, feste Termine |
| `public/` | Web-Oberfläche (HTML/CSS/JS, Service Worker, Icons) |
| `start.sh` | Server starten + Browser öffnen (für Widget/Terminal) |
| `serve.sh` | nur Server starten, ohne Browser |
| `remind.sh`, `setup-reminders.sh` | Erinnerungen per `termux-job-scheduler` |
| `data/` | wird automatisch angelegt: Termine, Cache, Favoriten, Log – privat, nicht weitergeben |
| `android/` | Quellcode der Android-App (WebView + Java-Brücke, ohne Bibliotheken) |
| `BonnerAgenda.apk` | fertig gebaute Android-App |

## Android-App selbst bauen (optional)

Die App wird ohne Gradle direkt in Termux gebaut:

```sh
pkg install openjdk-21 aapt2 d8 apksigner zipalign zip
```

Zusätzlich wird eine `android.jar` (Android-SDK-Plattform, z. B. API 28) benötigt, die nicht im Archiv
enthalten ist. Dann:

```sh
cd ~/bonn-events/android
ANDROID_JAR=/pfad/zu/android.jar sh build-apk.sh
```

Das Skript kopiert `public/`, `core.js` und `config.json` als Assets in die APK und signiert nur mit
v2 (reicht ab Android 7). Beim ersten Bauen wird ein eigener Signierschlüssel unter `~/.bonner-agenda.keystore` angelegt –
aufbewahren, sonst lassen sich spätere Versionen nicht über die alte installieren.

## Fehlerbehebung

- **App: keine Erinnerungen**: in den Android-Einstellungen Benachrichtigungen für „Bonner Agenda“ erlauben.
- **Termux: keine Erinnerungen**: Termux:API-App installiert? `pkg install termux-api`, dann `setup-reminders.sh` erneut ausführen.
- **Server verschwindet nach einiger Zeit**: In den Android-Akku-Einstellungen für Termux
  „Nicht optimieren“ / „Uneingeschränkt“ wählen.
- **Eine Quelle meldet Fehler**: Webseiten ändern sich gelegentlich – mit `--test-source "<Name>"` prüfen.
