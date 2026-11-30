#!/data/data/com.termux/files/usr/bin/sh
# Baut die Bonner-Agenda-APK ohne Gradle und ohne Bibliotheken – direkt in Termux.
# Die App ist eigenständig: Oberfläche (public/) und Logik (core.js) liegen als Assets in der APK, Termux wird nicht gebraucht.
# Voraussetzung (einmalig in Termux):  pkg install openjdk-21 aapt aapt2 apksigner d8 zip
set -e
cd "$(dirname "$0")"
PREFIX=/data/data/com.termux/files/usr
export PATH="$PREFIX/bin:$PATH"

AJAR="${ANDROID_JAR:-}"
if [ -z "$AJAR" ]; then
  for f in "$PREFIX/share/aapt/android.jar" "$PREFIX/share/java/android.jar" "$PREFIX/share/android-sdk/platforms/"*/android.jar; do
    [ -f "$f" ] && AJAR="$f" && break
  done
fi
[ -f "$AJAR" ] || { echo "android.jar nicht gefunden – bitte 'pkg install aapt' ausführen oder ANDROID_JAR setzen."; exit 1; }
for t in aapt2 javac d8 apksigner keytool zip; do
  command -v $t >/dev/null || { echo "Fehlt: $t  →  pkg install openjdk-21 aapt aapt2 apksigner d8 zip"; exit 1; }
done

# Version steht nur in public/app.js (APP_VERSION); Code = Hauptversion*100 + Nebenversion
VER=$(sed -n "s/^const APP_VERSION = '\([0-9.]*\)'.*/\1/p" ../public/app.js)
[ -n "$VER" ] || { echo "APP_VERSION nicht gefunden"; exit 1; }
VCODE=$(echo "$VER" | awk -F. '{ print $1 * 100 + $2 }')
rm -rf build && mkdir -p build/gen build/classes build/dex build/assets res/mipmap
cp ../public/icon-192.png res/mipmap/ic_launcher.png
# nur was die App braucht (kein Service Worker, keine PWA-Icons)
cp ../public/index.html ../public/app.js ../public/style.css ../public/icon.svg ../core.js ../config.json build/assets/
# Startdaten: aktueller Datenstand + iCal-Zwischenspeicher, damit der Erststart nicht alles von bonn.de holen muss
for n in events ics-cache; do [ -f ../data/$n.json ] && cp ../data/$n.json build/assets/seed-$n.json; done

echo "1/5 Ressourcen …"
aapt2 compile --dir res -o build/res.zip
aapt2 link -o build/app-unsigned.apk -I "$AJAR" --manifest AndroidManifest.xml \
  --min-sdk-version 24 --target-sdk-version 28 --version-code $VCODE --version-name $VER \
  -A build/assets --java build/gen build/res.zip

echo "2/5 Java kompilieren …"
javac -nowarn -g:none --release 8 -cp "$AJAR" -d build/classes $(find src build/gen -name '*.java') 2>&1 | grep -v "^warning: \[options\]" || true
[ -f build/classes/de/bonneragenda/app/MainActivity.class ] || { echo "Kompilieren fehlgeschlagen"; exit 1; }

echo "3/5 Dex …"
d8 --release --min-api 24 --lib "$AJAR" --output build/dex $(find build/classes -name '*.class')
(cd build/dex && zip -q ../app-unsigned.apk classes.dex)

echo "4/5 Schlüssel …"
KS="$HOME/.bonner-agenda.keystore"
[ -f "$KS" ] || keytool -genkeypair -keystore "$KS" -storepass bonnagenda -keypass bonnagenda \
  -alias agenda -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Bonner Agenda" >/dev/null 2>&1

echo "5/5 Signieren …"
command -v zipalign >/dev/null && zipalign -f 4 build/app-unsigned.apk build/app-aligned.apk || cp build/app-unsigned.apk build/app-aligned.apk
# nur v2-Signatur (reicht ab Android 7 = minSdk 24): spart META-INF und die .idsig-Datei
apksigner sign --v1-signing-enabled false --v4-signing-enabled false --ks "$KS" --ks-pass pass:bonnagenda --key-pass pass:bonnagenda --out "../BonnerAgenda-$VER.apk" build/app-aligned.apk

OUT="$(cd .. && pwd)/BonnerAgenda-$VER.apk"
echo "Fertig: $OUT"
if [ -d /storage/emulated/0/Download ]; then cp "$OUT" /storage/emulated/0/Download/ && echo "Kopie: Download/BonnerAgenda-$VER.apk"; fi
