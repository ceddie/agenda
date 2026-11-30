// Vorlage für einen Sonderfall: nach sammler/spezial/<kennung>/<name>.js kopieren und anpassen.
// In der Stadt-Datei:  - { name: Muster, typ: spezial, modul: <kennung>/<name>, url: "https://…", optionen: { saal: Großer Saal } }
// Ausprobieren:        STADT=<kennung> node server.js --test-source "Muster"
// Alle Helfer:         core.js, Objekt „helfer“. Für mehrere Städte brauchbare Module gehören nach sammler/spezial/gemeinsam/.
'use strict';
module.exports = {
  beschreibung: 'Muster – was diese Quelle ist und warum kein allgemeiner Adapter reicht',
  // eigene Einstellungen (JSON-Schema je Feld) und welche davon Pflicht sind
  optionen: { saal: { type: 'string', maxLength: 100 } },
  pflicht: ['saal'],

  // get: Seite laden (mit Wiederholung) · speicher: bleibt zwischen den Läufen erhalten · adapter('ical'): allgemeinen Adapter mitbenutzen
  erstelle: ({ get, stripTags, berlinToUtc }) => async (win, progress, q) => {
    progress('lade'); // Fortschrittsanzeige
    const termine = [];
    for (const [, block] of (await get(q.url)).matchAll(/<article>([\s\S]*?)<\/article>/g)) {
      const link = block.match(/<a href="([^"]+)">([\s\S]*?)<\/a>/);
      const zeit = block.match(/datetime="(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})"/);
      if (!link || !zeit) continue;
      const [y, mo, d, h, mi] = zeit.slice(1).map(Number);
      const start = berlinToUtc(y, mo, d, h, mi); // Ortszeit → Zeitstempel
      if (start < win.start || start > win.end) continue;
      // Pflicht: title, url, start. Themen, Quelle usw. werden ergänzt, wenn sie fehlen.
      termine.push({ title: stripTags(link[2]), url: new URL(link[1], q.url).href, start, location: q.optionen.saal });
    }
    return termine;
  },
};
