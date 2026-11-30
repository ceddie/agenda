// Adapter je Quellen-Typ. Ein Adapter ist (helfer) => async (win, progress, q, live) => [Termine]; q ist der Eintrag aus der Stadt-Datei.
'use strict';
const fs = require('fs');
const path = require('path');
const TYPEN = {
  ical: require('./ical.js'),
  rss: require('./rss.js'),
  jsonld: require('./jsonld.js'),
  'wordpress-tribe': require('./wordpress-tribe.js'),
  gancio: require('./gancio.js'),
  plone: require('./plone.js'),
  wiederkehrend: require('./wiederkehrend.js'),
};
const SPEZIAL = path.join(__dirname, '..', 'spezial');

function adapter(typ, helfer) {
  if (!Object.hasOwn(TYPEN, typ)) throw new Error(`Unbekannter Quellen-Typ: ${typ}`);
  return TYPEN[typ](helfer);
}
// Spezial-Module liegen in sammler/spezial/<kennung>/<name>.js (nur für diese Stadt) oder sammler/spezial/gemeinsam/<name>.js
// und werden automatisch gefunden. Geladen wird nur, was in dieser Liste steht – keine freien Pfade aus der Stadt-Datei.
function mitSpezial(dir = SPEZIAL) {
  const spezialModule = () => fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && /^[a-z][a-z0-9-]*$/.test(d.name))
    .flatMap((d) => fs.readdirSync(path.join(dir, d.name)).filter((f) => /^[a-z0-9][a-z0-9-]*\.js$/.test(f)).map((f) => `${d.name}/${f.slice(0, -3)}`)).sort();
  const spezial = (name) => {
    if (!spezialModule().includes(name)) throw new Error(`Unbekanntes Spezial-Modul: ${name}`);
    const m = require(path.join(dir, `${name}.js`));
    if (typeof m.erstelle !== 'function' || !m.beschreibung) throw new Error(`Spezial-Modul ${name}: „beschreibung“ und „erstelle“ sind Pflicht`);
    return m;
  };
  const quelle = (q, helfer) => (q.typ === 'spezial' ? spezial(q.modul).erstelle(helfer) : adapter(q.typ, helfer));
  return { quelle, spezial, spezialModule };
}
module.exports = { ...mitSpezial(), mitSpezial, adapter, TYPEN };
