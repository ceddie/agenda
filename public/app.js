'use strict';
const TOPICS = ['Politik & Gesellschaft', 'Philosophie', 'Technik & Gesellschaft', 'Wissenschaft', 'Vorträge & Diskussionen', 'Kultur & Literatur', 'Schauspiel', 'Konzerte & Musik', 'Spiele', 'Links & Alternativ',
  'Comedy & Kabarett', 'Tanz & Party', 'Märkte & Feste', 'Führungen & Ausflüge', 'Familie & Kinder', 'Sport & Bewegung', 'Kurse & Workshops'];
const MUSIC = 'Konzerte & Musik';
const ICON = { 'Politik & Gesellschaft': '🏛️ ', Philosophie: '🦉 ', 'Technik & Gesellschaft': '💻 ', Wissenschaft: '🔬 ', 'Vorträge & Diskussionen': '🎤 ', 'Kultur & Literatur': '📚 ', Schauspiel: '🎭 ', 'Konzerte & Musik': '🎵 ', Spiele: '🎲 ', 'Links & Alternativ': '✊ ',
  'Comedy & Kabarett': '😂 ', 'Tanz & Party': '🪩 ', 'Märkte & Feste': '🎪 ', 'Führungen & Ausflüge': '🚶 ', 'Familie & Kinder': '🧸 ', 'Sport & Bewegung': '⚽ ', 'Kurse & Workshops': '🛠️ ' };
const GENRES = ['Klassik', 'Kirchenmusik', 'Chor', 'Pop & Rock', 'Jazz & Blues', 'Folk & Weltmusik', 'Weitere Musik'];
const DAY = 86400000;
const APP_VERSION = '2.8'; // wird von android/build-apk.sh als versionName übernommen
const $ = (s) => document.querySelector(s);
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const store = {
  get(k, d) { try { const v = localStorage.getItem('ba:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ba:' + k, JSON.stringify(v)); } catch {} },
};
const ui = { topics: new Set(store.get('topics', [])), mode: store.get('mode', 'curated'), genres: new Set(store.get('genres', [])), favOnly: store.get('favOnly', false), newOnly: store.get('newOnly', false), q: '' };
let data = { events: [], posts: [], updated: null };
let favs = {};
let favVersion = 0; // zählt lokale Favoriten-Änderungen, damit ein gleichzeitiges Neuladen sie nicht überschreibt

// ---------- Profil: persönliche Interessen statt fest eingebauter Auswahl ----------
// topics: { Thema: 1 = mag ich, -1 = nie zeigen }
const blankProfile = () => ({ v: 2, topics: {}, places: [], sources: [], words: [], boost: [], hiddenIds: [] });
// Grundeinstellung: bei neuer CONFIG_V werden Profil und Ansicht zurückgesetzt (Favoriten bleiben erhalten),
// danach startet die Interessen-Abfrage wie bei einer Neuinstallation
const CONFIG_V = 3;
if (store.get('cfg') !== CONFIG_V) {
  for (const k of ['profile', 'mode', 'topics', 'genres', 'newOnly', 'favOnly']) { try { localStorage.removeItem('ba:' + k); } catch {} }
  Object.assign(ui, { topics: new Set(), mode: 'curated', genres: new Set(), favOnly: false, newOnly: false });
  store.set('cfg', CONFIG_V);
}
const firstStart = store.get('profile') == null;
let prof = { ...blankProfile(), ...(store.get('profile') || {}) };
const saveProfile = () => store.set('profile', prof);
if (!firstStart) saveProfile();

const lc = (s) => (s || '').toLowerCase();
const placeOf = (ev) => (ev.location || '').split(',')[0].trim();
// harte Ausblendungen gelten in „Für mich“ und „Alle“ (gemerkte Termine bleiben immer sichtbar)
function hiddenByProfile(ev) {
  if (prof.hiddenIds.includes(ev.id) || prof.sources.includes(ev.source)) return true;
  const loc = lc(ev.location);
  if (loc && prof.places.some((p) => loc.includes(lc(p)))) return true;
  const t = lc(`${ev.title} ${(ev.tags || []).join(' ')}`);
  if (prof.words.some((w) => t.includes(lc(w)))) return true;
  const tp = ev.topics || [];
  return tp.some((x) => prof.topics[x] === -1) && !tp.some((x) => prof.topics[x] === 1);
}
function forYou(ev) {
  if (hiddenByProfile(ev)) return false;
  const liked = (ev.topics || []).filter((x) => prof.topics[x] === 1);
  if (liked.length) return true;
  if (prof.boost.length) {
    const hay = lc(`${ev.title} ${ev.location} ${(ev.desc || '').slice(0, 300)}`);
    if (prof.boost.some((w) => hay.includes(lc(w)))) return true;
  }
  return false;
}

const tz = { timeZone: 'Europe/Berlin' };
const fTime = new Intl.DateTimeFormat('de-DE', { ...tz, hour: '2-digit', minute: '2-digit' });
const fDay = new Intl.DateTimeFormat('de-DE', { ...tz, weekday: 'long', day: 'numeric', month: 'long' });
const fShort = new Intl.DateTimeFormat('de-DE', { ...tz, day: 'numeric', month: 'short' });
const fKey = new Intl.DateTimeFormat('sv-SE', { ...tz, year: 'numeric', month: '2-digit', day: '2-digit' });
const dayKey = (ts) => fKey.format(ts);

function dayLabel(ts) {
  const k = dayKey(ts), today = dayKey(Date.now()), tomorrow = dayKey(Date.now() + DAY);
  const rest = fDay.format(ts);
  if (k === today) return `<b>Heute</b> · ${rest}`;
  if (k === tomorrow) return `<b>Morgen</b> · ${rest}`;
  return `<b>${rest.split(',')[0]}</b> ·${rest.split(',').slice(1).join(',')}`;
}
function ago(ts) {
  if (!ts) return 'noch nie aktualisiert';
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60);
  if (h < 24) return `vor ${h} Std.`;
  return `vor ${Math.round(h / 24)} Tagen`;
}

// ---------- Datenzugriff: Termux-Server (HTTP) oder Android-App (core.js direkt im WebView) ----------
const bridge = window.AgendaBridge; // von der Android-App bereitgestellt
const httpApi = {
  json: (u) => fetch(u, { cache: 'no-store' }).then((r) => r.json()),
  events() { return this.json('/api/events'); },
  favorites() { return this.json('/api/favorites'); },
  async refresh() { await fetch('/api/refresh', { method: 'POST' }); },
  status() { return this.json('/api/status'); },
  preview() { return this.json('/api/preview'); },
  async setFavorite(id, on, ev) {
    const r = await fetch(`/api/favorites/${encodeURIComponent(id)}`, {
      method: on ? 'POST' : 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: on ? JSON.stringify(ev) : undefined, // Kopie mitsenden, falls der Server die Kennung nach einem Refresh nicht mehr kennt
    });
    if (!r.ok) throw new Error();
  },
  async calendar(id) {
    try { if ((await (await fetch(`/api/calendar/${encodeURIComponent(id)}`, { method: 'POST' })).json()).ok) return true; } catch {}
    location.href = `/api/ics/${encodeURIComponent(id)}.ics`; // Ausweichweg: .ics-Datei
    return false;
  },
  async share(title, text) {
    if (navigator.share) {
      try { await navigator.share({ title, text }); return true; } catch (e) { if (e && e.name === 'AbortError') return true; }
    }
    try { // Android-Teilen-Menü über Termux:API
      return (await (await fetch('/api/share', { method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: text })).json()).ok;
    } catch { return false; }
  },
};

function xhrText(url, timeout) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('GET', url); x.timeout = timeout;
    if (/^https?:/.test(url)) x.setRequestHeader('Accept-Language', 'de-DE,de;q=0.9');
    x.onload = () => (x.status >= 200 && x.status < 300) || (x.status === 0 && x.responseText) ? resolve(x.responseText) : reject(new Error(`HTTP ${x.status} ${url}`));
    x.onerror = () => reject(new Error(`nicht erreichbar: ${url}`));
    x.ontimeout = () => reject(new Error(`Zeitüberschreitung: ${url}`));
    x.send();
  });
}
function localApi() {
  const env = {
    config: {},
    fetchText: xhrText, // die App lädt die Seite von file://, dort gilt keine CORS-Sperre
    load(name, fallback) { try { const t = bridge.load(name); return t ? JSON.parse(t) : fallback; } catch { return fallback; } },
    save(name, obj) { bridge.save(name, JSON.stringify(obj)); },
  };
  let core;
  const ready = (async () => {
    env.config = JSON.parse(await xhrText('config.json', 5000));
    // Erststart: mitgelieferten Datenstand übernehmen (sonst müsste alles – ~1500 Seiten – neu geladen werden)
    for (const name of ['ics-cache', 'events']) {
      if (bridge.load(name)) continue;
      try { bridge.save(name, await xhrText(`seed-${name}.json`, 10000)); } catch {}
    }
    await new Promise((ok, fail) => { const sc = document.createElement('script'); sc.src = 'core.js'; sc.onload = ok; sc.onerror = fail; document.head.appendChild(sc); });
    core = window.createCore(env);
    // Erststart: Favoriten und Termine vom bisherigen Termux-Server übernehmen, falls er noch läuft
    if (bridge.load('favorites') == null) {
      for (const name of ['favorites', 'events']) {
        try { env.save(name, JSON.parse(await xhrText(`http://127.0.0.1:8787/api/${name}`, 1500))); } catch {}
      }
    }
    scheduleReminders();
  })();
  // Erinnerungen als Android-Alarme (1 Tag und 2 Std. vorher); bereits Fälliges kommt sofort
  function scheduleReminders() {
    const sent = env.load('reminded', {}), now = Date.now(), list = [];
    for (const r of core.reminderPlan(core.loadFavorites())) {
      if (now > r.until) continue;
      let at = r.at;
      if (at <= now) {
        if (sent[r.tag]) continue;
        if (now > r.lateAfter) { sent[r.tag] = now; continue; } // zu spät für „morgen“ – die 2-Std.-Erinnerung reicht
        at = now + 2000;
      }
      sent[r.tag] = at;
      list.push({ tag: r.tag, at, title: r.title, text: r.text, url: r.url });
    }
    for (const k of Object.keys(sent)) if (now - sent[k] > 30 * DAY) delete sent[k];
    env.save('reminded', sent);
    bridge.setReminders(JSON.stringify(list));
  }
  return {
    async events() { await ready; return env.load('events', { updated: null, events: [], posts: [] }); },
    async favorites() { await ready; return core.loadFavorites(); },
    async refresh() {
      await ready;
      core.refresh().then(scheduleReminders).catch((e) => { core.state.running = false; core.state.errors.global = String(e); });
    },
    async status() { await ready; return core.state; },
    async preview() { await ready; return core.getPreview(); },
    async setFavorite(id, on, ev) {
      await ready;
      const favs = core.loadFavorites();
      if (on) favs[id] = { ...(core.findEvent(id) || ev), favAt: Date.now() }; else delete favs[id];
      env.save('favorites', favs);
      scheduleReminders();
    },
    async calendar(id) {
      await ready;
      const ev = core.findEvent(id); if (!ev) return false;
      const t = core.evTimes(ev);
      return bridge.calendar(ev.title, ev.location || '', core.evDescription(ev), t.allDay ? t.startDay : t.start, t.allDay ? t.endDay : t.end, t.allDay);
    },
    async share(title, text) { return bridge.share(title, text); },
  };
}
// Statische Seite (GitHub Pages): Termine kommen als fertige events.json (gesammelt von GitHub Actions),
// alles Persönliche – Favoriten, Interessen, Filter – liegt nur im localStorage dieses Browsers.
const STATIC = document.querySelector('meta[name="agenda-mode"]')?.content === 'static';
function staticApi() {
  let cur = { updated: null, events: [], posts: [] };
  const env = {
    config: {},
    fetchText: () => Promise.reject(new Error('statisch')),
    load: (name, fallback) => (name === 'events' ? cur : store.get(name, fallback)),
    save: (name, obj) => { if (name !== 'events') store.set(name, obj); },
  };
  let core;
  const ready = new Promise((ok, fail) => {
    const sc = document.createElement('script'); sc.src = 'core.js';
    sc.onload = () => { core = window.createCore(env); ok(); }; sc.onerror = fail; document.head.appendChild(sc);
  });
  function toIcs(ev) {
    const t = core.evTimes(ev);
    const e = (x = '') => String(x).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
    const utc = (ts) => new Date(ts).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const day = (ts) => new Date(ts).toISOString().slice(0, 10).replace(/-/g, '');
    const fold = (line) => line.match(/.{1,70}/gu).join('\r\n ');
    return [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Bonner Agenda//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
      `UID:${ev.id}@bonner-agenda`, `DTSTAMP:${utc(Date.now())}`,
      ...(t.allDay ? [`DTSTART;VALUE=DATE:${day(t.startDay)}`, `DTEND;VALUE=DATE:${day(t.endDay)}`] : [`DTSTART:${utc(t.start)}`, `DTEND:${utc(t.end)}`]),
      `SUMMARY:${e(ev.title)}`, `LOCATION:${e(ev.location)}`, `DESCRIPTION:${e(core.evDescription(ev))}`, `URL:${ev.url}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${e('Morgen: ' + ev.title)}`, t.allDay ? 'TRIGGER:-PT15H' : 'TRIGGER:-P1D', 'END:VALARM',
      'END:VEVENT', 'END:VCALENDAR',
    ].map(fold).join('\r\n') + '\r\n';
  }
  return {
    async events() { cur = await (await fetch('events.json', { cache: 'no-cache' })).json(); return cur; },
    async favorites() { await ready; return core.loadFavorites(); },
    async refresh() {}, // Sammeln übernimmt GitHub Actions; „Aktualisieren“ lädt nur den neuesten Stand
    async status() { return { running: false, progress: {}, errors: {} }; },
    async preview() { return null; },
    async setFavorite(id, on, ev) {
      await ready;
      const f = core.loadFavorites();
      if (on) f[id] = { ...(core.findEvent(id) || ev), favAt: Date.now() }; else delete f[id];
      store.set('favorites', f);
    },
    async calendar(id) { // .ics-Datei erzeugen – öffnet auf dem Handy die Kalender-App
      await ready;
      const ev = core.findEvent(id); if (!ev) return false;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([toIcs(ev)], { type: 'text/calendar;charset=utf-8' }));
      a.download = `${ev.title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'termin'}.ics`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      return 'ics';
    },
    async share(title, text) {
      if (!navigator.share) return false;
      try { await navigator.share({ title, text }); return true; } catch (e) { return !!(e && e.name === 'AbortError'); }
    },
  };
}
const api = bridge ? localApi() : STATIC ? staticApi() : httpApi;
if (bridge) document.documentElement.classList.add('app');
if (STATIC) document.documentElement.classList.add('static');

// ---------- Filter ----------
function searchHit(ev) {
  if (!ui.q) return true;
  const hay = [ev.title, ev.location, ev.source, ev.desc, ...(ev.tags || []), ...(ev.topics || [])].join(' ').toLowerCase();
  return ui.q.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}
const NEW_WINDOW = DAY; // „neu“ = in den letzten 24 Std. erstmals aufgetaucht
const isNew = (ev) => !!ev.firstSeen && Date.now() - ev.firstSeen < NEW_WINDOW;
function matches(ev, ignoreNew = false, ignoreTopic = false) {
  if (ui.favOnly) return !!favs[ev.id] && searchHit(ev);
  if (!favs[ev.id] && hiddenByProfile(ev)) return false;
  if (ui.newOnly && !ignoreNew && !isNew(ev)) return false;
  const isMusic = (ev.topics || []).includes(MUSIC);
  // Unterfilter Musikrichtung: wirkt nur auf Konzerte, andere Termine bleiben unberührt
  if (isMusic && ui.topics.has(MUSIC) && ui.genres.size && !(ev.genres || ['Weitere Musik']).some((g) => ui.genres.has(g))) return false;
  if (ui.mode === 'curated' && !forYou(ev)) return false;
  if (!ignoreTopic && ui.topics.size && !ev.topics.some((t) => ui.topics.has(t))) return false;
  return searchHit(ev);
}

// ---------- Darstellung ----------
function card(ev) {
  const topicTags = (ev.topics || []).map((t) => `<span class="tag t" data-t="${esc(t)}">${esc((ICON[t] || '') + t)}</span>`).join('');
  const tgBadge = ev.fromTelegram
    ? '<span class="tag tg"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.5 4.2 2.9 11.4c-1.3.5-1.3 1.2-.2 1.6l4.8 1.5 1.8 5.6c.2.6.4.8.9.8.4 0 .6-.2.9-.4l2.3-2.2 4.7 3.5c.9.5 1.5.2 1.7-.8l3.1-14.6c.3-1.3-.5-1.8-1.3-1.5zM9.4 14.2l9-5.7c.4-.3.8-.1.5.2l-7.4 6.7-.3 3.2-1.8-4.4z" fill="currentColor"/></svg>Telegram</span>'
    : '';
  const otherTags = (ev.tags || []).filter((t) => !TOPICS.includes(t) && t !== 'Telegram').slice(0, 3).map((t) => `<span class="tag">${esc(t)}</span>`).join('');
  let time;
  if (ev.ongoing) time = `<small>bis</small>${esc(fShort.format(ev.end))}`;
  else if (ev.noTime) time = '<small>Zeit siehe Link</small>';
  else if (ev.allDay) time = '<small>ganz­tägig</small>';
  else time = esc(fTime.format(ev.start)) + (ev.end && ev.end - ev.start < DAY && dayKey(ev.end) === dayKey(ev.start) ? `<small>– ${esc(fTime.format(ev.end))}</small>` : '');
  const meta = [ev.location, ev.source].filter(Boolean).map(esc).join(' · ');
  const isFav = !!favs[ev.id], fresh = isNew(ev);
  const newBadge = fresh ? '<span class="tag new">neu</span>' : '';
  return `<article class="card${forYou(ev) || isFav ? '' : ' low'}${isFav ? ' is-fav' : ''}${fresh ? ' is-new' : ''}">
    <div class="time">${time}</div>
    <div>
      <h3><a class="stretch" href="${esc(ev.url)}" target="_blank" rel="noopener">${esc(ev.title)}</a></h3>
      <div class="meta">${meta}</div><div class="tags">${newBadge}${tgBadge}${topicTags}${otherTags}</div>
      <div class="actions">
        <button class="fav" data-id="${esc(ev.id)}" aria-pressed="${isFav}" aria-label="${isFav ? 'Aus Favoriten entfernen' : 'Als Favorit merken'}: ${esc(ev.title)}">${isFav ? '★' : '☆'}</button>
        <button class="cal" data-id="${esc(ev.id)}" aria-label="In Kalender eintragen: ${esc(ev.title)}">📅 In Kalender</button>
        <button class="cal share" data-share="${esc(ev.id)}" aria-label="Teilen: ${esc(ev.title)}">↗ Teilen</button>
        <button class="cal more" data-more="${esc(ev.id)}" aria-label="Mehr oder weniger davon: ${esc(ev.title)}" title="Mehr/weniger davon">⋯</button>
        <a class="ics" href="/api/ics/${esc(ev.id)}.ics" download title=".ics-Datei herunterladen">.ics</a>
      </div>
    </div>
  </article>`;
}

// noch nicht vorbei – gilt für Liste und Zähler gleichermaßen
const upcoming = (e, now = Date.now()) => (e.ongoing ? e.end >= now : (e.end || e.start + 2 * 3600000) >= now - 3 * 3600000);

function renderEvents() {
  const now = Date.now();
  const startToday = now - 3 * 3600000;
  let all = data.events.filter((e) => matches(e));
  // gemerkte Termine, die nicht mehr in den Quellen stehen, aus der Kopie anzeigen (auch in der Gesamtliste)
  const known = new Set(data.events.map((e) => e.id));
  const orphans = Object.values(favs).filter((e) => e.title && e.start && !known.has(e.id) && searchHit(e));
  if (orphans.length) all = all.concat(orphans).sort((a, b) => a.start - b.start);
  const ongoing = all.filter((e) => e.ongoing && upcoming(e, now));
  const single = all.filter((e) => !e.ongoing && upcoming(e, now));

  $('#ongoing').hidden = !ongoing.length;
  $('#ongoing-n').textContent = `(${ongoing.length})`;
  $('#ongoing-list').innerHTML = ongoing.sort((a, b) => a.end - b.end).map(card).join('');

  // je Tag ein Block: Tageszeile bleibt beim Scrollen oben stehen, bis der nächste Tag sie ablöst
  let html = '', last = '';
  for (const ev of single) {
    const k = dayKey(Math.max(ev.start, ev.allDay ? now : ev.start));
    if (k !== last) {
      const ts = Math.max(ev.start, now);
      html += `${last ? '</div></section>' : ''}<section class="dayg"><h2 class="day">${dayLabel(ts)}</h2><div class="dayc">`;
      last = k;
    }
    html += card(ev);
  }
  $('#list').innerHTML = html + (last ? '</div></section>' : '');
  $('#empty').hidden = !!(single.length || ongoing.length);
  $('#empty').textContent = ui.favOnly ? 'Noch keine Favoriten. Tippe bei einem Termin auf ☆, um ihn zu merken.'
    : ui.newOnly ? 'Keine neuen Termine in den letzten 24 Stunden (bei den gewählten Filtern).'
    : ui.mode === 'curated' && !Object.values(prof.topics).includes(1) && !prof.boost.length
      ? 'Noch keine Interessen gewählt. Tippe oben auf ⚙, um Themen auszuwählen – oder wähle „Alle“.'
      : 'Keine passenden Termine. Filter lockern oder „Alle“ wählen.';
  const nNew = data.events.filter((e) => isNew(e) && matches(e, true) && (e.end || e.start) >= startToday).length;
  $('#new-n').textContent = nNew ? `(${nNew})` : '';
  $('#fav-n').textContent = Object.keys(favs).length ? `(${Object.keys(favs).length})` : '';
  document.body.classList.toggle('fav-mode', ui.favOnly);
  $('#favbar').hidden = !(ui.favOnly && Object.keys(favs).length);
}

function standText() {
  if (!data.events.length) return `Stand: ${ago(data.updated)}`;
  const list = data.events.filter((e) => upcoming(e));
  const nNew = list.filter(isNew).length;
  return `Stand: ${ago(data.updated)} · ${list.filter(forYou).length} für mich / ${list.length} gesamt` + (nNew ? ` · ${nNew} neu` : '');
}
function render() {
  // auf 🚫 gesetzte Themen haben keinen Chip mehr – sie dürfen nicht unsichtbar weiterfiltern
  for (const t of [...ui.topics]) if (prof.topics[t] === -1) { ui.topics.delete(t); store.set('topics', [...ui.topics]); }
  $('#stand').textContent = standText();
  renderChips();
  renderEvents();
}

// Themen-Chips: nur Themen, die in der aktuellen Auswahl vorkommen; gemochte zuerst, „nie“ gar nicht
function chipTopics() {
  const n = {};
  for (const ev of data.events) if (matches(ev, false, true)) for (const t of ev.topics || []) n[t] = (n[t] || 0) + 1;
  return TOPICS.filter((t) => prof.topics[t] !== -1 && (n[t] || ui.topics.has(t)))
    .sort((a, b) => (prof.topics[b] === 1) - (prof.topics[a] === 1));
}
function renderChips() {
  $('#chips').innerHTML = `<button class="chip" data-topic="" aria-pressed="${ui.topics.size === 0}">Alle Themen</button>` +
    chipTopics().map((t) => `<button class="chip" data-topic="${esc(t)}" aria-pressed="${ui.topics.has(t)}">${esc((ICON[t] || '') + t)}</button>`).join('');
  // Musikrichtungen nur zeigen, wenn Konzerte gefragt sind
  const showG = ui.topics.has(MUSIC);
  $('#genres').hidden = !showG;
  if (showG) $('#genres').innerHTML = `<button class="chip" data-genre="" aria-pressed="${ui.genres.size === 0}">Alle Richtungen</button>` +
    GENRES.map((g) => `<button class="chip" data-genre="${esc(g)}" aria-pressed="${ui.genres.has(g)}">${esc(g)}</button>`).join('');
}

// ---------- Daten ----------
async function load() {
  try {
    let v0;
    do { // falls während des Ladens ein Favorit gesetzt wurde: Favoriten erneut holen
      v0 = favVersion;
      const [d, fv] = await Promise.all([api.events(), api.favorites()]);
      if (v0 === favVersion) { data = d; favs = fv; }
    } while (v0 !== favVersion);
    // einzeln ausgeblendete Termine, die es nicht mehr gibt, vergessen
    if (data.events.length && prof.hiddenIds.length) {
      const ids = new Set(data.events.map((e) => e.id));
      const keep = prof.hiddenIds.filter((id) => ids.has(id));
      if (keep.length !== prof.hiddenIds.length) { prof.hiddenIds = keep; saveProfile(); }
    }
  } catch {
    $('#stand').textContent = STATIC ? 'Offline – Termine konnten nicht geladen werden' : 'Offline – Server nicht erreichbar';
  }
  render();
  if (!$('#sheet').hidden && sheet.mode === 'settings') renderSheet(); // Vorschläge mit Trefferzahlen
}

let polling = null;
async function refresh() {
  const btn = $('#refresh');
  if (btn.classList.contains('spin')) return;
  btn.classList.add('spin');
  const prog = $('#progress');
  prog.hidden = false; prog.textContent = 'Starte Aktualisierung …';
  try {
    await api.refresh();
  } catch {
    prog.textContent = 'Server nicht erreichbar. Bitte über den Homescreen-Launcher starten.';
    btn.classList.remove('spin');
    return;
  }
  clearInterval(polling);
  let shownV = null;
  polling = setInterval(async () => {
    try {
      const s = await api.status();
      prog.textContent = Object.entries(s.progress).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'läuft …';
      // Zwischenstand schon während des Ladens anzeigen
      if (s.running && s.previewV && s.previewV !== shownV) {
        shownV = s.previewV;
        const p = await api.preview();
        if (p && p.events) { data = p; render(); }
      }
      if (!s.running) {
        clearInterval(polling);
        btn.classList.remove('spin');
        const errs = Object.entries(s.errors || {});
        prog.textContent = errs.length ? 'Hinweis: ' + errs.map(([k, v]) => `${k} – ${v}`).join('; ') : '';
        prog.hidden = !errs.length;
        await load();
      }
    } catch { /* weiter versuchen */ }
  }, 900);
}

// ---------- Kalender ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button.cal[data-id]'); if (!b) return;
  e.preventDefault();
  b.disabled = true;
  try { const r = await api.calendar(b.dataset.id); toast(r === 'ics' ? 'Kalenderdatei heruntergeladen – öffnen, um den Termin einzutragen' : r ? 'Kalender-App wird geöffnet …' : 'Kalender-App nicht erreichbar'); }
  catch { toast('Kalender konnte nicht geöffnet werden'); }
  finally { b.disabled = false; }
});

// ---------- Favoriten ----------
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button.fav'); if (!b) return;
  e.preventDefault();
  const id = b.dataset.id, was = !!favs[id];
  const ev = data.events.find((x) => x.id === id) || favs[id] || { id };
  favVersion++;
  try {
    await api.setFavorite(id, !was, ev);
    favVersion++;
    if (was) delete favs[id];
    else favs[id] = ev;
    toast(was ? 'Aus Favoriten entfernt' : '★ Gemerkt – Erinnerung 1 Tag und 2 Std. vorher');
    if (ui.favOnly) return render();
    document.querySelectorAll(`button.fav[data-id="${CSS.escape(id)}"]`).forEach((x) => {
      x.textContent = was ? '☆' : '★'; x.setAttribute('aria-pressed', !was);
      x.closest('.card').classList.toggle('is-fav', !was);
    });
    $('#fav-n').textContent = Object.keys(favs).length ? `(${Object.keys(favs).length})` : '';
  } catch { toast(bridge ? 'Konnte Favorit nicht speichern' : 'Konnte Favorit nicht speichern – Server nicht erreichbar'); }
});

// ---------- Favoriten als Text exportieren ----------
const fWeek = new Intl.DateTimeFormat('de-DE', { ...tz, weekday: 'short', day: 'numeric', month: 'numeric' });
function evLines(ev) {
  const when = ev.ongoing ? `bis ${fWeek.format(ev.end)}` : fWeek.format(ev.start) + (ev.allDay || ev.noTime ? '' : `, ${fTime.format(ev.start)} Uhr`);
  const lines = [`${when} – ${ev.title}`];
  if (ev.location) lines.push(`📍 ${ev.location}`);
  if (ev.url) lines.push(`🔗 ${ev.url}`);
  return lines;
}
function favText() {
  const list = Object.values(favs).filter((e) => e.title && searchHit(e)).sort((a, b) => a.start - b.start);
  const lines = ['★ Meine Bonner Termine', ''];
  for (const ev of list) lines.push(...evLines(ev), '');
  return lines.join('\n').trim() + '\n';
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch {}
  ta.remove(); return ok;
}
$('#fav-copy').addEventListener('click', async () => {
  toast(await copyText(favText()) ? 'Liste in die Zwischenablage kopiert' : 'Kopieren nicht möglich');
});
async function shareText(title, text) {
  try { if (await api.share(title, text)) return; } catch {}
  toast(await copyText(text) ? 'Teilen nicht möglich – Text wurde kopiert' : 'Teilen nicht möglich');
}
$('#fav-share').addEventListener('click', () => shareText('Meine Bonner Termine', favText()));
// Einzelnen Termin teilen
document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-share]'); if (!b) return;
  e.preventDefault();
  const id = b.dataset.share;
  const ev = data.events.find((x) => x.id === id) || favs[id];
  if (ev) shareText(ev.title, evLines(ev).join('\n') + '\n');
});

// ---------- Ziehen zum Aktualisieren (ganz oben weiter nach unten ziehen) ----------
(() => {
  const ptr = $('#ptr'), MAX = 110, TRIGGER = 75;
  let y0 = null, dy = 0;
  const set = (d, anim) => {
    ptr.classList.toggle('anim', !!anim);
    ptr.style.transform = `translateY(${d - 50}px) rotate(${d * 3}deg)`;
    ptr.style.opacity = Math.min(1, d / TRIGGER);
  };
  addEventListener('touchstart', (e) => {
    y0 = window.scrollY <= 0 && e.touches.length === 1 && !$('#refresh').classList.contains('spin') ? e.touches[0].clientY : null; dy = 0;
  }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    const d = e.touches[0].clientY - y0;
    if (d <= 0 || window.scrollY > 0) { if (dy) set(0, true); y0 = null; dy = 0; return; }
    dy = Math.min(MAX, d * 0.5); set(dy);
    ptr.classList.toggle('ready', dy >= TRIGGER);
  }, { passive: true });
  const end = () => {
    if (y0 == null) return;
    const go = dy >= TRIGGER; y0 = null; dy = 0;
    ptr.classList.remove('ready');
    if (!go) return set(0, true);
    set(60, true); ptr.classList.add('go');
    if (navigator.vibrate) navigator.vibrate(15);
    refresh();
    const t = setInterval(() => { if (!$('#refresh').classList.contains('spin')) { clearInterval(t); ptr.classList.remove('go'); set(0, true); } }, 300);
  };
  addEventListener('touchend', end); addEventListener('touchcancel', end);
})();

// ---------- Interessen: Einstellungen und „⋯“-Menü je Termin ----------
const sheet = { mode: null, id: null, welcome: false };
function topicRow(t) {
  const v = prof.topics[t] || 0;
  const b = (val, label, title) => `<button data-act="topic" data-t="${esc(t)}" data-v="${val}" aria-pressed="${v === val}" title="${title}">${label}</button>`;
  return `<div class="trow"><span>${esc((ICON[t] || '') + t)}</span><div class="seg tri">${b(1, '👍', 'Mag ich')}${b(0, '–', 'Egal')}${b(-1, '🚫', 'Nie zeigen')}</div></div>`;
}
function listBlock(key, title, empty) {
  const items = prof[key];
  return `<h3>${title}</h3>` + (items.length
    ? `<div class="pills">${items.map((x, i) => `<button class="pill" data-act="del" data-k="${key}" data-i="${i}" aria-label="${esc(x)} entfernen">${esc(x)} ✕</button>`).join('')}</div>`
    : `<p class="hint">${empty}</p>`);
}
// Vorschläge für Stichwörter – angezeigt werden nur solche mit Treffern in den aktuellen Terminen
const SUGGEST = {
  words: ['Kinder', 'Familie', 'Senioren', 'Sitzung', 'Kommunalpolitik', 'Ausschuss', 'Sprechstunde', 'Workshop', 'Kurs', 'Yoga',
    'Gottesdienst', 'Messe', 'Karneval', 'Party', 'Flohmarkt', 'Weihnachtsmarkt', 'Führung', 'Stammtisch', 'Online', 'Karriere', 'Ferien'],
  boost: ['Lesung', 'Vortrag', 'Podium', 'Diskussion', 'Film', 'Kino', 'Ausstellung', 'Symposium', 'Open Mic', 'Poetry', 'Jazz',
    'Beethoven', 'Philosophie', 'Demokratie', 'Klima', 'KI', 'Digital', 'Feminis', 'Antifa', 'Uni', 'Rhein'],
};
function suggestBlock(key) {
  const hayOf = key === 'words' ? (e) => `${e.title} ${(e.tags || []).join(' ')}` : (e) => `${e.title} ${e.location} ${(e.desc || '').slice(0, 300)}`;
  const hays = data.events.map((e) => lc(hayOf(e)));
  const have = new Set(prof[key].map(lc));
  const list = SUGGEST[key].filter((w) => !have.has(lc(w)))
    .map((w) => [w, hays.filter((h) => h.includes(lc(w))).length])
    .filter(([, n]) => n || !hays.length).sort((a, b) => b[1] - a[1]);
  if (!list.length) return '';
  return `<p class="hint sugg-h">Vorschläge – antippen zum Hinzufügen${hays.length ? ' (Zahl = passende Termine)' : ''}:</p><div class="pills">` +
    list.map(([w, n]) => `<button class="pill sugg" data-act="add" data-k="${key}" data-val="${esc(w)}">+ ${esc(w)}${hays.length ? ` <small>${n}</small>` : ''}</button>`).join('') + '</div>';
}
function wordInput(key, ph) {
  return `<form class="addword" data-k="${key}"><input type="text" placeholder="${ph}" autocomplete="off"><button class="cal">Hinzufügen</button></form>`;
}
function settingsHtml() {
  const intro = sheet.welcome
    ? `<h2>Willkommen bei der Bonner Agenda</h2><p class="hint">Was interessiert dich? Markiere Themen mit 👍 – sie erscheinen dann unter „Für mich“. Mit 🚫 verschwinden Themen ganz. Darunter kannst du Stichwörter wählen (Vorschläge zum Antippen). „Alle“ zeigt alles außer dem, was du ausblendest. Du kannst das jederzeit über ⚙ ändern.</p><p class="local-note">🔒 <b>Alles bleibt auf diesem Gerät.</b> Deine Interessen, Stichwörter und Favoriten werden nur lokal in diesem Browser gespeichert – es gibt kein Konto, und nichts davon wird an einen Server geschickt.</p>`
    : '<h2>Deine Interessen</h2><p class="local-note">🔒 <b>Alles bleibt auf diesem Gerät.</b> Deine Interessen, Stichwörter und Favoriten werden nur lokal in diesem Browser gespeichert – es gibt kein Konto, und nichts davon wird an einen Server geschickt.</p>';
  return intro +
    `<h3>Themen</h3><div class="trows">${TOPICS.map(topicRow).join('')}</div>` +
    listBlock('boost', 'Immer zeigen bei Stichwort', 'Z. B. „Beethoven“, „Rhein“ oder ein Ort – Treffer in Titel, Ort oder Beschreibung landen unter „Für mich“.') + wordInput('boost', 'Stichwort …') + suggestBlock('boost') +
    listBlock('words', 'Nie zeigen bei Stichwort', 'Termine, deren Titel das Wort enthält, werden ausgeblendet – auch unter „Alle“.') + wordInput('words', 'Stichwort …') + suggestBlock('words') +
    (sheet.welcome ? '' :
      listBlock('places', 'Ausgeblendete Orte', 'Keine – Orte lassen sich über ⋯ an einem Termin ausblenden.') +
      listBlock('sources', 'Ausgeblendete Quellen', 'Keine') +
      `<h3>Einzeln ausgeblendete Termine</h3>` + (prof.hiddenIds.length
        ? `<p class="hint">${prof.hiddenIds.length} Termin(e) <button class="cal" data-act="unhideall">Wieder zeigen</button></p>` : '<p class="hint">Keine</p>')) +
    `<div class="sheet-foot"><button class="cal primary" data-act="close">Fertig</button></div>`;
}
function eventHtml(ev) {
  const place = placeOf(ev), topics = (ev.topics || []).filter((t) => TOPICS.includes(t));
  const btn = (act, label, val = '') => `<button class="cal wide" data-act="${act}" data-val="${esc(val)}">${label}</button>`;
  return `<h2>Mehr oder weniger davon</h2><p class="hint ev-title">${esc(ev.title)}</p>` +
    (topics.length ? `<h3>Themen dieses Termins</h3><div class="trows">${topics.map(topicRow).join('')}</div>` : '') +
    `<h3>Ort &amp; Quelle</h3><div class="btns">` +
    (place ? btn('boostplace', `⭐ Immer zeigen: ${esc(place)}`, place) + btn('hideplace', `🚫 Ort ausblenden: ${esc(place)}`, place) : '') +
    btn('hidesource', `🚫 Quelle ausblenden: ${esc(ev.source)}`, ev.source) +
    btn('hideid', '🙈 Nur diesen Termin ausblenden', ev.id) + `</div>` +
    `<h3>Nie zeigen bei Stichwort</h3>` + wordInput('words', 'z. B. ein Wort aus dem Titel') +
    `<div class="sheet-foot"><button class="cal" data-act="settings">⚙ Alle Einstellungen</button><button class="cal primary" data-act="close">Fertig</button></div>`;
}
function openSheet(mode, id = null, welcome = false) {
  Object.assign(sheet, { mode, id, welcome });
  renderSheet();
  $('#sheet').hidden = false; document.body.classList.add('sheet-open');
}
function renderSheet() {
  const ev = sheet.id && (data.events.find((x) => x.id === sheet.id) || favs[sheet.id]);
  const box = $('#sheet-body'), y = box.scrollTop;
  box.innerHTML = sheet.mode === 'event' && ev ? eventHtml(ev) : settingsHtml();
  box.scrollTop = y;
}
function closeSheet() {
  $('#sheet').hidden = true; document.body.classList.remove('sheet-open');
  if (sheet.welcome) {
    // ohne gewählte Interessen wäre „Für mich“ leer – dann mit „Alle“ starten
    if (!Object.values(prof.topics).includes(1) && !prof.boost.length) {
      ui.mode = 'all'; document.querySelectorAll('[data-mode]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.mode === ui.mode));
    }
    store.set('mode', ui.mode); saveProfile(); sheet.welcome = false; render();
  }
  sheet.mode = null;
}
function changed(msg) { saveProfile(); renderSheet(); render(); if (msg) toast(msg); }
const addTo = (key, val) => { val = (val || '').trim(); if (val && !prof[key].includes(val)) prof[key].push(val); };
$('#sheet').addEventListener('click', (e) => {
  if (e.target.id === 'sheet') return closeSheet(); // Tipp auf den Hintergrund
  const b = e.target.closest('[data-act]'); if (!b || b.tagName === 'INPUT') return;
  const v = b.dataset.val;
  switch (b.dataset.act) {
    case 'topic': { const t = b.dataset.t, val = +b.dataset.v; if (val) prof.topics[t] = val; else delete prof.topics[t]; return changed(); }
    case 'del': prof[b.dataset.k].splice(+b.dataset.i, 1); return changed();
    case 'add': addTo(b.dataset.k, v); return changed(b.dataset.k === 'words' ? `„${v}“ wird ausgeblendet` : `„${v}“ erscheint unter „Für mich“`);
    case 'unhideall': prof.hiddenIds = []; return changed();
    case 'boostplace': addTo('boost', v); return changed(`Termine an „${v}“ erscheinen unter „Für mich“`);
    case 'hideplace': addTo('places', v); closeSheet(); return changed(`Ort „${v}“ ausgeblendet – rückgängig über ⚙`);
    case 'hidesource': addTo('sources', v); closeSheet(); return changed(`Quelle „${v}“ ausgeblendet – rückgängig über ⚙`);
    case 'hideid': addTo('hiddenIds', v); closeSheet(); return changed('Termin ausgeblendet – rückgängig über ⚙');
    case 'settings': sheet.mode = 'settings'; sheet.id = null; return renderSheet();
    case 'close': return closeSheet();
  }
});
$('#sheet').addEventListener('submit', (e) => {
  const f = e.target.closest('form.addword'); if (!f) return;
  e.preventDefault();
  const inp = f.querySelector('input'), val = inp.value.trim(); if (!val) return;
  addTo(f.dataset.k, val);
  changed(f.dataset.k === 'words' ? `„${val}“ wird ausgeblendet` : `„${val}“ erscheint unter „Für mich“`);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });
document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-more]'); if (!b) return;
  e.preventDefault(); openSheet('event', b.dataset.more);
});
$('#settings').addEventListener('click', () => openSheet('settings'));

// ---------- Events ----------
$('#refresh').addEventListener('click', refresh);
$('#chips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip'); if (!b) return;
  const t = b.dataset.topic;
  if (!t) ui.topics.clear(); else ui.topics.has(t) ? ui.topics.delete(t) : ui.topics.add(t);
  store.set('topics', [...ui.topics]); renderChips(); render();
});
document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
  ui.mode = b.dataset.mode; store.set('mode', ui.mode);
  document.querySelectorAll('[data-mode]').forEach((x) => x.setAttribute('aria-pressed', x === b)); render();
}));
$('#genres').addEventListener('click', (e) => {
  const b = e.target.closest('.chip'); if (!b) return;
  const g = b.dataset.genre;
  if (!g) ui.genres.clear(); else ui.genres.has(g) ? ui.genres.delete(g) : ui.genres.add(g);
  store.set('genres', [...ui.genres]); renderChips(); render();
});
$('#newonly').addEventListener('change', (e) => { ui.newOnly = e.target.checked; store.set('newOnly', ui.newOnly); render(); });
$('#favonly').addEventListener('change', (e) => { ui.favOnly = e.target.checked; store.set('favOnly', ui.favOnly); render(); });
$('#q').addEventListener('input', (e) => { ui.q = e.target.value.trim(); render(); });
// Suchleiste nur auf Knopfdruck; Schließen leert die Suche
function toggleSearch(open = $('#q').hidden) {
  const q = $('#q'), b = $('#searchbtn');
  q.hidden = !open; b.setAttribute('aria-expanded', open); b.classList.toggle('on', open);
  if (open) q.focus(); else if (ui.q) { q.value = ''; ui.q = ''; render(); }
}
$('#searchbtn').addEventListener('click', () => toggleSearch());
$('#q').addEventListener('keydown', (e) => { if (e.key === 'Escape') toggleSearch(false); if (e.key === 'Enter') e.target.blur(); });

document.querySelectorAll('[data-mode]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.mode === ui.mode));
$('#favonly').checked = ui.favOnly;
$('#newonly').checked = ui.newOnly;
renderChips();
// Höhe der festen Kopfzeile → Tagesmarken bleiben direkt darunter kleben
const setTopH = () => document.documentElement.style.setProperty('--top-h', `${$('.top').offsetHeight}px`);
setTopH(); try { new ResizeObserver(setTopH).observe($('.top')); } catch { addEventListener('resize', setTopH); }
$('#ver').textContent = `v${APP_VERSION}`;
if (firstStart) openSheet('settings', null, true);
load().then(() => { if (!data.updated || Date.now() - data.updated > 12 * 3600000) refresh(); });
setInterval(() => { $('#stand').textContent = standText(); }, 60000);

if (!bridge && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
