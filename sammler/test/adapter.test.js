'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const createCore = require('../../core.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { quelle, adapter, mitSpezial } = require('../adapter');
const { pruefe } = require('../pruefen.js');
const { ladeStadt, staedte } = require('../stadt.js');

const win = { start: Date.parse('2026-12-01T00:00:00+01:00'), end: Date.parse('2026-12-22T00:00:00+01:00') };
const lauf = (q, antworten) => {
  const core = createCore({ config: { stadt: 'Teststadt', quellen: [{ name: 'Q', ...q }] }, quelle, load: (n, f) => f, save() {},
    fetchText: async (u) => { const t = typeof antworten === 'string' ? antworten : antworten[u]; if (t == null) throw new Error('unerwartet: ' + u); return t; } });
  return core.SOURCES[0][1](win, () => {}, () => {});
};
const iso = (ts) => new Date(ts).toISOString();
const ics = (...ev) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...ev, 'END:VCALENDAR'].join('\r\n');
const vev = (...z) => ['BEGIN:VEVENT', 'UID:a', ...z, 'END:VEVENT'].join('\r\n');

test('ical: Ortszeit, UTC und ganztägig', async () => {
  const f = async (...z) => (await lauf({ typ: 'ical', url: 'https://a.de/k.ics', website: 'https://a.de/' }, ics(vev(...z))))[0];
  const a = await f('SUMMARY:Vortrag', 'DTSTART:20261203T190000');
  assert.equal(iso(a.start), '2026-12-03T18:00:00.000Z'); assert.equal(a.url, 'https://a.de/');
  assert.equal(iso((await f('SUMMARY:X', 'DTSTART:20261203T190000Z')).start), '2026-12-03T19:00:00.000Z');
  assert.equal(iso((await f('SUMMARY:X', 'DTSTART;TZID=Europe/Berlin:20261203T190000')).start), '2026-12-03T18:00:00.000Z');
  const g = await f('SUMMARY:X', 'DTSTART;VALUE=DATE:20261203', 'DTEND;VALUE=DATE:20261204');
  assert.equal(g.allDay, true); assert.equal(g.end, null); assert.equal(iso(g.start), '2026-12-02T23:00:00.000Z');
});
test('ical: mitgelieferte Zeitzone', async () => {
  const tz = ['BEGIN:VTIMEZONE', 'TZID:NY', 'BEGIN:STANDARD', 'DTSTART:20001101T020000', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'END:STANDARD', 'END:VTIMEZONE'].join('\r\n');
  const r = await lauf({ typ: 'ical', url: 'https://a.de/k.ics' }, ics(tz, vev('SUMMARY:X', 'DTSTART;TZID=NY:20261203T100000')));
  assert.equal(iso(r[0].start), '2026-12-03T15:00:00.000Z');
});
test('ical: Serie mit Ausnahme, Verschiebung und Absage', async () => {
  const r = await lauf({ typ: 'ical', url: 'https://a.de/k.ics' }, ics(
    vev('SUMMARY:Treff', 'DTSTART:20250107T180000', 'DTEND:20250107T200000', 'RRULE:FREQ=WEEKLY;BYDAY=TU', 'EXDATE:20261208T180000'),
    vev('SUMMARY:Treff spät', 'RECURRENCE-ID:20261215T180000', 'DTSTART:20261215T200000', 'DTEND:20261215T210000'),
    ['BEGIN:VEVENT', 'UID:b', 'SUMMARY:Aus', 'STATUS:CANCELLED', 'DTSTART:20261203T190000', 'END:VEVENT'].join('\r\n')));
  assert.deepEqual(r.sort((a, b) => a.start - b.start).map((e) => [e.title, iso(e.start)]), [['Treff', '2026-12-01T17:00:00.000Z'], ['Treff spät', '2026-12-15T19:00:00.000Z']]);
});
test('rss: nur echte Termindaten, pubDate nur auf Wunsch', async () => {
  const x = '<rss><item><title>A &amp; B</title><link>https://a.de/1</link><ev:startdate>2026-12-05T19:30:00</ev:startdate></item><item><title>Meldung</title><link>https://a.de/2</link><pubDate>Sat, 05 Dec 2026 10:00:00 +0100</pubDate></item></rss>';
  const r = await lauf({ typ: 'rss', url: 'https://a.de/f' }, x);
  assert.deepEqual(r.map((e) => [e.title, iso(e.start)]), [['A & B', '2026-12-05T18:30:00.000Z']]);
  assert.equal((await lauf({ typ: 'rss', url: 'https://a.de/f', datum: 'pubDate' }, x)).length, 2);
});
test('jsonld: verschachtelt, relative Links, Absagen', async () => {
  const j = { '@graph': [{ '@type': 'MusicEvent', name: 'Jazzkonzert', startDate: '2026-12-05T20:00', url: '/e/1', location: { name: 'Club', address: { streetAddress: 'Weg 1', addressLocality: 'Köln' } } },
    { '@type': 'Event', name: 'Weg', startDate: '2026-12-06T20:00:00+01:00', eventStatus: 'https://schema.org/EventCancelled' }] };
  const r = await lauf({ typ: 'jsonld', url: 'https://a.de/programm' }, `<script type="application/ld+json">${JSON.stringify(j)}</script><script type="application/ld+json">{kaputt</script>`);
  assert.equal(r.length, 1); assert.equal(r[0].url, 'https://a.de/e/1'); assert.equal(r[0].location, 'Club, Weg 1, Köln'); assert.equal(iso(r[0].start), '2026-12-05T19:00:00.000Z');
  assert.ok(r[0].topics.includes('Konzerte & Musik'));
});
test('wordpress-tribe: blättert durch alle Seiten', async () => {
  const b = 'https://a.de/wp-json/tribe/events/v1/events?per_page=50&start_date=2026-12-01&end_date=2026-12-22';
  const e = (n) => ({ title: `T${n}`, url: `https://a.de/${n}`, start_date: '2026-12-05 19:00:00', end_date: '2026-12-05 21:00:00' });
  const r = await lauf({ typ: 'wordpress-tribe', url: 'https://a.de/', themen: ['Philosophie'] }, { [b]: JSON.stringify({ total_pages: 2, events: [e(1)] }), [b + '&page=2']: JSON.stringify({ total_pages: 2, events: [e(2)] }) });
  assert.deepEqual(r.map((x) => x.title), ['T1', 'T2']); assert.ok(r[0].topics.includes('Philosophie'));
});
test('wiederkehrend: wöchentlich und n-ter Wochentag', async () => {
  const t = { titel: 'X', zeit: '18:00' };
  const r = await lauf({ typ: 'wiederkehrend', url: 'https://a.de', termine: [{ ...t, regel: 'woechentlich', wochentag: 'Dienstag' }, { ...t, titel: 'M', regel: 'monatlich', nummer: 1, wochentag: 'Sonntag' }] }, '');
  assert.deepEqual(r.map((e) => iso(e.start).slice(0, 10)), ['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-06']);
});
test('gefährliche Links und ungültige Zeiten werden verworfen', async () => {
  const jetzt = Math.floor(Date.now() / 1000) + 86400;
  const ergebnis = {};
  const core = createCore({ config: { quellen: [{ name: 'Q', typ: 'probe' }] }, load: (n, f) => f, save: (n, o) => { ergebnis[n] = o; }, fetchText: async () => '',
    quelle: () => async () => ['javascript:alert(1)', 'https://a.de/"x', 'https://a.de/ok'].map((url) => ({ title: url, url, start: jetzt * 1000, topics: [], tags: [] })).concat({ title: 'NaN', url: 'https://a.de/n', start: NaN, topics: [], tags: [] }) });
  await core.refresh();
  assert.deepEqual(ergebnis.events.events.map((e) => e.url), ['https://a.de/ok']);
});
test('alle Stadt-Dateien sind gültig', () => { for (const k of staedte()) assert.deepEqual(pruefe(k, ladeStadt(k)), []); });
test('Schema lehnt Fehler ab', () => {
  const ok = () => structuredClone(ladeStadt('bonn'));
  const faelle = { 'falsche Kennung': (s) => { s.kennung = 'koeln'; }, 'unbekanntes Feld': (s) => { s.quellen[0].foo = 1; }, 'unbekannter Typ': (s) => { s.quellen[0].typ = '__proto__'; }, 'http statt https': (s) => { s.quellen[0].url = 'http://a.de'; },
    'IP-Adresse': (s) => { s.quellen[0].url = 'https://169.254.169.254/x'; }, 'Pfad als Modul': (s) => { s.quellen[0].modul = '../stadt/x'; }, 'fehlendes Modul': (s) => { s.quellen[0].modul = 'bonn/gibtsnicht'; }, 'Modul einer anderen Stadt': (s) => { s.quellen[0].modul = 'koeln/theater'; },
    'unbekannte Modul-Option': (s) => { s.quellen[1].optionen.foo = 1; }, 'falscher Options-Typ': (s) => { s.quellen[1].optionen.volltextsuche = 'Text'; },
    'doppelter Name': (s) => { s.quellen[1].name = s.quellen[0].name; }, 'unbekanntes Thema': (s) => { s.quellen[3].themen = ['Quatsch']; }, 'monatlich ohne Nummer': (s) => { delete s.quellen[11].termine[1].nummer; } };
  for (const [name, f] of Object.entries(faelle)) { const s = ok(); f(s); assert.ok(pruefe('bonn', s).length, name); }
});

// Sonderfälle anderer Städte: eigener Ordner, keine Änderung am übrigen Code
async function mitStadt(dateien, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agenda-'));
  try {
    for (const [name, text] of Object.entries(dateien)) { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); }
    await fn(mitSpezial(dir));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const vorlage = fs.readFileSync(path.join(__dirname, '..', 'spezial', '_vorlage.js'), 'utf8');
const stadt = (...quellen) => ({ stadt: 'Köln', kennung: 'koeln', zeitzone: 'Europe/Berlin', quellen });
const aktualisiere = async (config, sp, antworten, alt = {}) => {
  const ablage = { ...alt };
  const core = createCore({ config, quelle: sp.quelle, adapter, load: (n, f) => ablage[n] ?? f, save: (n, o) => { ablage[n] = JSON.parse(JSON.stringify(o)); }, fetchText: async (u) => antworten[u] });
  await core.refresh();
  return { ablage, fehler: core.state.errors, titel: ablage.events.events.map((e) => e.title) };
};
const morgen = () => new Date(Date.now() + 864e5).toISOString().slice(0, 10);

test('neue Stadt: die Vorlage läuft unverändert, Optionen werden geprüft', () => mitStadt({ 'koeln/muster.js': vorlage }, async (sp) => {
  const q = { name: 'Muster', typ: 'spezial', modul: 'koeln/muster', url: 'https://a.de/programm', optionen: { saal: 'Großer Saal' } };
  assert.deepEqual(pruefe('koeln', stadt(q), sp), []);
  assert.ok(pruefe('koeln', stadt({ ...q, optionen: {} }), sp).length, 'Pflicht-Option fehlt');
  assert.ok(pruefe('koeln', stadt({ ...q, optionen: { saal: 'x', foo: 1 } }), sp).length, 'unbekannte Option');
  const r = await aktualisiere(stadt(q), sp, { 'https://a.de/programm': `<article><a href="/e/1">Lesung</a><time datetime="${morgen()}T19:30"></time></article>` });
  assert.deepEqual(r.fehler, {}); assert.deepEqual(r.titel, ['Lesung']);
  const e = r.ablage.events.events[0];
  assert.equal(e.source, 'Muster'); assert.equal(e.location, 'Großer Saal'); assert.equal(e.url, 'https://a.de/e/1'); assert.ok(e.topics.includes('Kultur & Literatur'));
}));
test('Spezial-Modul kann auf einem allgemeinen Adapter aufbauen und sich etwas merken', () => mitStadt({ 'koeln/plus.js': `module.exports = { beschreibung: 'x', erstelle: ({ adapter, speicher }) => async (win, p, q) => {
  speicher.laeufe = (speicher.laeufe || 0) + 1;
  return (await adapter('ical')(win, p, q)).map((e) => ({ ...e, title: e.title.replace('[Köln] ', '') })); } };` }, async (sp) => {
  const q = { name: 'Plus', typ: 'spezial', modul: 'koeln/plus', url: 'https://a.de/k.ics' };
  const a = { 'https://a.de/k.ics': ics(vev('SUMMARY:[Köln] Vortrag', `DTSTART:${morgen().replace(/-/g, '')}T190000`)) };
  const r1 = await aktualisiere(stadt(q), sp, a); assert.deepEqual(r1.titel, ['Vortrag']);
  const r2 = await aktualisiere(stadt(q), sp, a, r1.ablage); assert.equal(r2.ablage.speicher.Plus.laeufe, 2);
}));
test('kaputte Module legen nur ihre eigene Quelle lahm', () => mitStadt({
  'koeln/laden.js': "throw new Error('beim Laden')", 'koeln/lauf.js': "module.exports = { beschreibung: 'x', erstelle: () => async () => { throw new Error('beim Sammeln') } }",
  'koeln/leer.js': "module.exports = { beschreibung: 'x', erstelle: () => async () => undefined }", 'koeln/form.js': 'module.exports = {}' }, async (sp) => {
  const q = (n) => ({ name: n, typ: 'spezial', modul: `koeln/${n}`, url: 'https://a.de' });
  const ok = { name: 'Gut', typ: 'ical', url: 'https://a.de/k.ics' };
  const r = await aktualisiere(stadt(q('laden'), q('lauf'), q('leer'), q('form'), ok), sp, { 'https://a.de/k.ics': ics(vev('SUMMARY:Da', `DTSTART:${morgen().replace(/-/g, '')}T190000`)) });
  assert.deepEqual(r.titel, ['Da']); assert.deepEqual(Object.keys(r.fehler).sort(), ['form', 'laden', 'lauf', 'leer']);
  assert.ok(pruefe('koeln', stadt(q('laden')), sp).length); assert.ok(pruefe('koeln', stadt(q('form')), sp).length);
}));
