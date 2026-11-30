// Die Beispiele in CONTRIBUTING.md müssen zum Format passen
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');
const { pruefe } = require('../pruefen.js');
const schema = require('../../schema/stadt.schema.json');
const { TYPEN } = require('../adapter');
const text = fs.readFileSync(path.join(__dirname, '..', '..', 'CONTRIBUTING.md'), 'utf8');
const bloecke = [...text.matchAll(/```yaml\n([\s\S]*?)```/g)].map((m) => YAML.parse(m[1]));
const sp = { spezial: () => require('../spezial/_vorlage.js'), spezialModule: () => ['koeln/muster'] };

test('alle YAML-Beispiele sind gültig', () => {
  for (const b of bloecke) {
    const s = Array.isArray(b) ? { stadt: 'Köln', kennung: 'koeln', zeitzone: 'Europe/Berlin', quellen: b } : b;
    assert.deepEqual(pruefe('koeln', s, sp), [], JSON.stringify(b).slice(0, 80));
  }
});
test('jeder Quellen-Typ hat ein Beispiel', () => {
  const da = new Set(bloecke.flatMap((b) => (Array.isArray(b) ? b : b.quellen)).map((q) => q.typ));
  const alle = schema.properties.quellen.items.properties.typ.enum;
  assert.deepEqual([...da].sort(), [...alle].sort());
  assert.deepEqual([...Object.keys(TYPEN), 'spezial', 'telegram'].sort(), [...alle].sort());
});
test('alle Themen und Helfer sind richtig genannt', () => {
  const teil = text.slice(text.indexOf('Zusätzlich setzen kannst du:'), text.indexOf('## 4.'));
  assert.deepEqual(teil.split(':').slice(1).join(':').split('·').map((t) => t.replace(/\s+/g, ' ').trim()), schema.$defs.themen.items.enum);
  const kern = fs.readFileSync(path.join(__dirname, '..', '..', 'core.js'), 'utf8');
  const helfer = kern.slice(kern.indexOf('const helfer = {'), kern.indexOf('};', kern.indexOf('const helfer = {'))) + ' speicher adapter';
  const tab = text.slice(text.indexOf('| Helfer | Zweck |'), text.indexOf('\nRegeln:'));
  for (const zeile of tab.split('\n').slice(2).filter(Boolean)) for (const [, n] of zeile.split('|')[1].matchAll(/`(\w+)/g)) assert.match(helfer, new RegExp(`\\b${n}\\b`), n);
});
