#!/bin/sh
# Baut die statische Seite für GitHub Pages nach _site/:
#   _site/index.html   Übersicht der Städte
#   _site/bonn/        Oberfläche aus public/, core.js (Kalender/Favoriten im Browser), Termine aus data/events.json
set -eu
cd "$(dirname "$0")"
STADT=bonn
OUT=_site/$STADT
rm -rf _site
mkdir -p "$OUT"
cp -r public/. "$OUT/"
cp core.js "$OUT/"
if [ -f data/events.json ]; then cp data/events.json "$OUT/events.json"
else echo '{"updated":null,"events":[],"posts":[]}' > "$OUT/events.json"; fi
# statischer Modus: Termine aus events.json, persönliche Daten nur im localStorage
sed -i 's|<meta charset="utf-8">|<meta charset="utf-8">\n  <meta name="agenda-mode" content="static">|' "$OUT/index.html"
cp site-index.html _site/index.html
cp public/icon.svg _site/icon.svg
touch _site/.nojekyll
echo "Seite gebaut: $(ls _site | wc -l) Dateien, $(du -sh _site | cut -f1)"
