#!/usr/bin/env node
// Bonner Agenda – Server für Termux/Firefox. Die eigentliche Logik steckt in core.js
// (dieselbe Datei läuft in der Android-App ohne Server). Keine externen Abhängigkeiten (Node >= 18).
'use strict';
const http = require('http');
const fs = require('fs');
const { execFile } = require('child_process');
const path = require('path');
const createCore = require('./core.js');
const { ladeStadt } = require('./sammler/stadt.js');
const { quelle, adapter } = require('./sammler/adapter');

const ROOT = __dirname;
const PUB = path.join(ROOT, 'public');
const STADT = process.env.STADT || 'bonn';
const DATA = STADT === 'bonn' ? path.join(ROOT, 'data') : path.join(ROOT, 'data', STADT);
const config = ladeStadt(STADT);
fs.mkdirSync(DATA, { recursive: true });
if (process.env.REFRESH_TIMEOUT_SEC) config.refreshTimeoutSec = Number(process.env.REFRESH_TIMEOUT_SEC);
const PORT = Number(process.env.PORT || 8787);
const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36 BonnerAgenda/1.0';

const dataFile = (name) => path.join(DATA, `${name}.json`);
const core = createCore({
  config,
  quelle,
  adapter,
  async fetchText(url, timeout) {
    const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'de-DE,de;q=0.9' }, signal: AbortSignal.timeout(timeout) });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
    return res.text();
  },
  load(name, fallback) { try { return JSON.parse(fs.readFileSync(dataFile(name), 'utf8')); } catch { return fallback; } },
  save(name, obj) { fs.writeFileSync(dataFile(name), JSON.stringify(obj)); },
});
const { state, refresh, findEvent, loadFavorites, evTimes, evDescription, SOURCES, telegramEvents, berlinMidnight, DAY } = core;
const loadJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const EVENTS_FILE = dataFile('events'), FAV_FILE = dataFile('favorites'), REMINDED_FILE = dataFile('reminded');

// ---------- HTTP-Server ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
function send(res, code, body, type = 'application/json') { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-cache' }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); }

// ---------- Kalender-Export ----------
function toIcs(ev) {
  const t = evTimes(ev);
  const esc = (x = '') => String(x).replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const utc = (ts) => new Date(ts).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = (ts) => new Date(ts).toISOString().slice(0, 10).replace(/-/g, '');
  const fold = (line) => line.match(/.{1,70}/gu).join('\r\n ');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Bonner Agenda//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:${ev.id}@bonner-agenda`, `DTSTAMP:${utc(Date.now())}`,
    ...(t.allDay ? [`DTSTART;VALUE=DATE:${day(t.startDay)}`, `DTEND;VALUE=DATE:${day(t.endDay)}`] : [`DTSTART:${utc(t.start)}`, `DTEND:${utc(t.end)}`]),
    `SUMMARY:${esc(ev.title)}`, `LOCATION:${esc(ev.location)}`, `DESCRIPTION:${esc(evDescription(ev))}`, `URL:${ev.url}`,
    // Erinnerung 1 Tag vorher (ganztägig: am Vortag um 9 Uhr)
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc('Morgen: ' + ev.title)}`, t.allDay ? 'TRIGGER:-PT15H' : 'TRIGGER:-P1D', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}
// Öffnet die Kalender-App von Android direkt mit vorausgefülltem Termin (über Termux' "am")
function openCalendarApp(ev) {
  const t = evTimes(ev);
  const args = ['start', '--user', '0', '-a', 'android.intent.action.INSERT', '-t', 'vnd.android.cursor.item/event',
    '--es', 'title', ev.title, '--es', 'eventLocation', ev.location || '', '--es', 'description', evDescription(ev),
    '--el', 'beginTime', String(t.allDay ? t.startDay : t.start), '--el', 'endTime', String(t.allDay ? t.endDay : t.end),
    '--ez', 'allDay', String(t.allDay)];
  const bins = ['am', '/data/data/com.termux/files/usr/bin/am'];
  return new Promise((resolve) => {
    const tryBin = (i) => execFile(bins[i], args, { timeout: 15000 }, (err, stdout, stderr) => {
      if (err && i + 1 < bins.length) return tryBin(i + 1);
      resolve(!err && !/error|exception/i.test(stdout + stderr));
    });
    tryBin(0);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let m;
  if ((m = url.pathname.match(/^\/api\/ics\/([\w-]+)(?:\.ics)?$/))) {
    const ev = findEvent(m[1]);
    if (!ev) return send(res, 404, 'Termin nicht gefunden', 'text/plain; charset=utf-8');
    const name = ev.title.replace(/[^\wäöüÄÖÜß -]+/g, '').trim().slice(0, 50).replace(/\s+/g, '_') || 'termin';
    res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.ics"; filename*=UTF-8''${encodeURIComponent(name)}.ics` });
    return res.end(toIcs(ev));
  }
  if (url.pathname === '/api/favorites' && req.method === 'GET') return send(res, 200, loadFavorites());
  if (url.pathname === '/api/share' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 200000) req.destroy(); });
    req.on('end', () => {
      const bins = ['termux-share', '/data/data/com.termux/files/usr/bin/termux-share'];
      const tryBin = (i) => {
        const child = execFile(bins[i], ['-a', 'send', '-c', 'text/plain', '-t', 'Meine Bonner Termine'], { timeout: 20000 }, (err) => {
          if (err && err.code === 'ENOENT' && i + 1 < bins.length) return tryBin(i + 1);
          send(res, 200, { ok: !err });
        });
        child.stdin.end(body);
      };
      tryBin(0);
    });
    return;
  }
  if (url.pathname === '/api/notify-test' && req.method === 'POST') {
    notify(['--id', 'ba-test', '--title', 'Bonner Agenda', '--content', 'Erinnerungen funktionieren ✓', '--priority', 'high'])
      .then((ok) => send(res, 200, { ok }));
    return;
  }
  if ((m = url.pathname.match(/^\/api\/favorites\/([\w-]+)$/)) && (req.method === 'POST' || req.method === 'DELETE')) {
    const id = m[1];
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 100000) req.destroy(); });
    req.on('end', () => {
      const favs = loadFavorites();
      if (req.method === 'DELETE') delete favs[id];
      else {
        // Während/nach einer Aktualisierung kann die Kennung im neuen Datenstand fehlen –
        // dann die vom Browser mitgeschickte Kopie des Termins verwenden.
        let ev = findEvent(id);
        if (!ev) { try { const c = JSON.parse(body); if (c && c.id === id && c.title && Number.isFinite(c.start)) ev = c; } catch {} }
        if (!ev) return send(res, 404, { ok: false });
        favs[id] = { ...ev, favAt: Date.now() };
      }
      fs.writeFileSync(FAV_FILE, JSON.stringify(favs));
      send(res, 200, { ok: true, favorite: req.method === 'POST' });
    });
    return;
  }
  if ((m = url.pathname.match(/^\/api\/calendar\/([\w-]+)$/)) && req.method === 'POST') {
    const ev = findEvent(m[1]);
    if (!ev) return send(res, 404, { ok: false });
    openCalendarApp(ev).then((ok) => send(res, 200, { ok }));
    return;
  }
  if (url.pathname === '/api/ping') return send(res, 200, { ok: true });
  if (url.pathname === '/api/events') {
    if (!fs.existsSync(EVENTS_FILE)) return send(res, 200, { updated: null, events: [], posts: [] });
    return send(res, 200, fs.readFileSync(EVENTS_FILE));
  }
  if (url.pathname === '/api/status') return send(res, 200, state);
  if (url.pathname === '/api/preview') return send(res, 200, core.getPreview());
  if (url.pathname === '/api/refresh' && req.method === 'POST') { refresh().catch((e) => { state.running = false; state.errors.global = String(e); }); return send(res, 202, { started: true }); }
  let p = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  if (p === '/' || p === '\\') p = '/index.html';
  const file = path.join(PUB, p);
  if (!file.startsWith(PUB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, 'Not found', 'text/plain');
  send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
});
// ---------- Erinnerungen an Favoriten (Android-Benachrichtigung über Termux:API) ----------
const NOTIFY_BINS = ['termux-notification', '/data/data/com.termux/files/usr/bin/termux-notification'];
function notify(args) {
  return new Promise((resolve) => {
    const tryBin = (i) => execFile(NOTIFY_BINS[i], args, { timeout: 20000 }, (err) => {
      if (err && i + 1 < NOTIFY_BINS.length) return tryBin(i + 1);
      resolve(!err);
    });
    tryBin(0);
  });
}
let reminding = false;
async function checkReminders() {
  if (reminding) return; reminding = true;
  try {
    const favs = loadFavorites();
    const sent = loadJson(REMINDED_FILE, {});
    const now = Date.now();
    for (const r of core.reminderPlan(favs)) {
      if (sent[r.tag] || now < r.at || now > r.until) continue;
      if (now > r.lateAfter) { sent[r.tag] = now; continue; } // zu spät für „morgen“ – die 2-Std.-Erinnerung reicht
      const ok = await notify([
        '--id', `ba-${r.tag.split(':')[0].slice(-10)}-${r.tag.split(':')[1]}`, '--group', 'bonner-agenda', '--priority', 'high',
        '--title', r.title, '--content', r.text,
        '--action', `termux-open-url ${r.url}`, '--button1', 'Details', '--button1-action', `termux-open-url ${r.url}`,
      ]);
      if (ok) sent[r.tag] = now; else { state.notifyError = 'termux-notification nicht verfügbar (pkg install termux-api)'; break; }
    }
    for (const k of Object.keys(sent)) if (now - sent[k] > 30 * DAY) delete sent[k];
    fs.writeFileSync(REMINDED_FILE, JSON.stringify(sent));
  } finally { reminding = false; }
}

const CLI = process.argv.some((a) => ['--refresh-only', '--test-source', '--test-telegram', '--remind-once'].includes(a));
if (!CLI) {
  server.listen(PORT, '127.0.0.1', () => console.log(`Bonner Agenda läuft auf http://127.0.0.1:${PORT}`));
  setTimeout(checkReminders, 5000);
  setInterval(checkReminders, 10 * 60000);
}
// Einmal-Prüfung, z. B. regelmäßig über termux-job-scheduler: node server.js --remind-once
if (process.argv.includes('--remind-once')) checkReminders().then(() => process.exit(0));

if (process.argv.includes('--refresh-only')) { refresh().then(() => process.exit(0)); }

// Entwickler-Test: node server.js --test-source "CST Uni Bonn" [tageZurück]
if (process.argv.includes('--test-source')) {
  const name = process.argv[process.argv.indexOf('--test-source') + 1];
  const back = Number(process.argv[process.argv.indexOf('--test-source') + 2] || 0);
  const fn = (SOURCES.find(([n]) => n === name) || [])[1];
  if (!fn) { console.error(`Unbekannte Quelle „${name}“. Vorhanden: ${SOURCES.map(([n]) => n).join(', ')}`); process.exit(1); }
  const now = Date.now();
  fn({ start: berlinMidnight(now) - back * DAY, end: berlinMidnight(now) + 60 * DAY }, () => {}).then((evs) => {
    for (const e of evs.sort((a, b) => a.start - b.start)) console.log(new Date(e.start).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' }), e.noTime ? '(ohne Zeit)' : '', '|', e.title, '|', e.location);
    process.exit(0);
  });
}

// Entwickler-Test: node server.js --test-telegram  (wertet die gespeicherten Posts aus)
if (process.argv.includes('--test-telegram')) {
  const d = loadJson(EVENTS_FILE, { posts: [] });
  const now = Date.now();
  for (const e of telegramEvents(d.posts, { start: berlinMidnight(now), end: berlinMidnight(now) + 60 * DAY }).sort((a, b) => a.start - b.start))
    console.log(new Date(e.start).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }), e.noTime ? '(o.Z.)' : '', e.end ? '→' + new Date(e.end).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', timeStyle: 'short' }) : '', e.noise ? '·' : ' ', '|', e.source.replace('Telegram · ', '').slice(0, 14), '|', e.title.slice(0, 60), '|', e.location.slice(0, 35));
  process.exit(0);
}
