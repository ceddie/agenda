#!/bin/sh
# Baut die statische Seite für GitHub Pages nach _site/:
# Oberfläche aus public/, core.js (Kalender/Favoriten im Browser) und die gesammelten Termine aus data/events.json.
set -eu
cd "$(dirname "$0")"
rm -rf _site
mkdir -p _site
cp -r public/. _site/
cp core.js _site/
if [ -f data/events.json ]; then cp data/events.json _site/events.json
else echo '{"updated":null,"events":[],"posts":[]}' > _site/events.json; fi
# statischer Modus: Termine aus events.json, persönliche Daten nur im localStorage
sed -i 's|<meta charset="utf-8">|<meta charset="utf-8">\n  <meta name="agenda-mode" content="static">|' _site/index.html
touch _site/.nojekyll
echo "Seite gebaut: $(ls _site | wc -l) Dateien, $(du -sh _site | cut -f1)"
