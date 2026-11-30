// Prüft Stadt-Dateien gegen das Schema: node sammler/pruefen.js [kennung …]
'use strict';
const fs = require('fs');
const path = require('path');
const Ajv = require('ajv/dist/2020');
const { ladeStadt, staedte, DIR } = require('./stadt.js');
const standard = require('./adapter');
const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'schema', 'stadt.schema.json'), 'utf8'));
const ajv = new Ajv({ allErrors: true, strict: false });
const validate = ajv.compile(schema);

function pruefe(kennung, stadt, { spezial, spezialModule } = standard) {
  const fehler = [];
  if (!validate(stadt)) {
    for (const e of validate.errors) {
      if (e.keyword === 'if') continue;
      const m = e.instancePath.match(/^\/quellen\/(\d+)/);
      const wo = m ? `Quelle ${+m[1] + 1} „${stadt.quellen[m[1]]?.name ?? '?'}“${e.instancePath.slice(m[0].length)}` : e.instancePath || 'Datei';
      const extra = e.params.additionalProperty ? ` „${e.params.additionalProperty}“` : e.params.allowedValues ? `: ${e.params.allowedValues.join(', ')}` : '';
      fehler.push(`${wo}: ${e.message}${extra}`);
    }
    return fehler;
  }
  if (stadt.kennung !== kennung) fehler.push(`kennung „${stadt.kennung}“ muss dem Dateinamen „${kennung}.yml“ entsprechen`);
  const namen = stadt.quellen.map((q) => q.name);
  for (const n of new Set(namen.filter((x, i) => namen.indexOf(x) !== i))) fehler.push(`Quellen-Name „${n}“ kommt mehrfach vor`);
  if (stadt.quellen.filter((q) => q.typ === 'telegram').length > 1) fehler.push('Nur eine Quelle vom Typ telegram – weitere Kanäle dort eintragen');
  for (const q of stadt.quellen) {
    if (q.name === 'Telegram' && q.typ !== 'telegram') fehler.push('Der Name „Telegram“ ist für den Typ telegram reserviert');
    if (q.typ !== 'spezial') continue;
    const ordner = q.modul.split('/')[0], wo = `Quelle „${q.name}“`;
    if (![kennung, 'gemeinsam'].includes(ordner)) { fehler.push(`${wo}: Modul „${q.modul}“ gehört zu einer anderen Stadt – erlaubt sind ${kennung}/… und gemeinsam/…`); continue; }
    if (!spezialModule().includes(q.modul)) { fehler.push(`${wo}: Modul „${q.modul}“ gibt es nicht (vorhanden: ${spezialModule().filter((m) => [kennung, 'gemeinsam'].includes(m.split('/')[0])).join(', ') || 'keine'})`); continue; }
    try {
      const m = spezial(q.modul);
      const v = ajv.compile({ type: 'object', additionalProperties: false, properties: m.optionen || {}, required: m.pflicht || [] });
      if (!v(q.optionen || {})) for (const e of v.errors) fehler.push(`${wo}, optionen${e.instancePath}: ${e.message}${e.params.additionalProperty ? ` „${e.params.additionalProperty}“` : ''}`);
    } catch (e) { fehler.push(`${wo}: ${e.message}`); }
  }
  return fehler;
}
module.exports = { pruefe };

if (require.main === module) {
  let schlecht = 0;
  const falsch = fs.readdirSync(DIR).filter((f) => !/^[a-z][a-z0-9-]*\.yml$/.test(f));
  if (falsch.length) { schlecht++; console.error(`✗ unerwartete Dateien in staedte/: ${falsch.join(', ')} (erlaubt: kennung.yml)`); }
  const namen = process.argv.length > 2 ? process.argv.slice(2) : staedte();
  for (const k of namen) {
    let f, s;
    try { s = ladeStadt(k); f = pruefe(k, s); } catch (e) { f = [e.message]; }
    if (f.length) { schlecht++; console.error(`✗ ${k}\n  ${f.join('\n  ')}`); } else console.log(`✓ ${k}: ${s.quellen.length} Quellen`);
  }
  process.exit(schlecht ? 1 : 0);
}
