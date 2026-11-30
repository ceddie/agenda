'use strict';
module.exports = {
  beschreibung: 'Veranstaltungskalender der Stadt Bonn (bonn.de)',
  optionen: { volltextsuche: { type: 'array', maxItems: 40, items: { type: 'string', minLength: 2, maxLength: 60 } } },
  erstelle,
};

function erstelle({ env, icsCache, DAY, sleep, get, pool, decodeEntities, berlinParts, fmtDE, parseRss, parseIcs, icsDate, TOPICS, PLAY, PLAY_NOISE, MUSIC_NOISE, NOISE, kidsAge, classify, tagMusic }) {
const PLAY_BAD_VENUE = /oper bonn|opernhaus|junges theater|marabu|springmaus|thalia|haus der familie/i;
// ---------- Quelle: bonn.de (Stadt Bonn) ----------
const BONN_CAL = 'https://www.bonn.de/bonn-erleben/ausgehen-und-erleben/veranstaltungskalender.php';
// bonn.de-Kategorien → Themen für andere Interessen
const BONN_CAT_TOPICS = [[/^(Familien\/Kinder|Kinder|Ferienaktion)/, 'Familie & Kinder'], [/^Sport$/, 'Sport & Bewegung'], [/^Tanz$/, 'Tanz & Party'],
  [/^Kabarett\/Comedy$/, 'Comedy & Kabarett'], [/^(Markt\/Messe|Fest\/Festival|Weihnachtsmarkt|Karneval)$/, 'Märkte & Feste'],
  [/^(Führung\/Rundgang|Tour)$/, 'Führungen & Ausflüge'], [/^(Kurs|Aktion\/Workshop|Fortbildung)$/, 'Kurse & Workshops']];
// bonn.de-Kategorien, die als Tag am Termin angezeigt werden
const BONN_TAG_CATS = ['Vortrag/Diskussion', 'Lesung', 'Tagung/Kongress', 'Gedenkveranstaltung', 'Film/Medien', 'Kurs', 'Sport', 'Sprechstunde', 'Karneval', 'Markt/Messe', 'Ferienaktion', 'Fortbildung', 'Hilfsaktion', 'Tour', 'Kabarett/Comedy', 'Tanz', 'Fest/Festival',
  'Ausstellung', 'Theater/Oper', 'Führung/Rundgang', 'Aktion/Workshop', 'Sitzung', 'Online-Veranstaltung', 'Informations-Veranstaltung', 'Treffen/Austausch', 'Kostenlos'];


async function srcBonnDe(win, progress, quelle, live = () => {}) {
  const links = new Map();
  const add = (it) => { if (it.link && !links.has(it.link)) links.set(it.link, it); };
  const days = [];
  for (let t = win.start; t < win.end; t += DAY) days.push(fmtDE(t + 3 * 3600000));
  const q = (extra) => `${BONN_CAL}?sp%3Aout=rss${extra}`;
  const urls = [
    ...days.map((d) => q(`&sp%3AdateFrom%5B%5D=${d}&sp%3AdateTo%5B%5D=${d}`)),
    ...(quelle.optionen?.volltextsuche || []).map((w) => q(`&sp%3AdateFrom%5B%5D=${days[0]}&sp%3AdateTo%5B%5D=${days[days.length - 1]}&sp%3Afulltext%5B%5D=${encodeURIComponent(w)}`)),
  ];
  let done = 0, failed = 0, ok = 0;
  await pool(urls, 2, async (u) => {
    if (!ok && failed >= 3) { failed++; return; } // Server blockt gerade – nicht weiter hämmern
    try { const xml = await get(u, { tries: 2 }); parseRss(xml).forEach(add); ok++; } catch { failed++; }
    progress(`Listen ${++done}/${urls.length}`); await sleep(150);
  });
  const offline = !ok;
  // Wenn bonn.de blockt: Termine aus dem lokalen iCal-Zwischenspeicher rekonstruieren
  const items = offline ? Object.keys(icsCache).map((link) => ({ link, title: '', desc: '', image: '' })) : [...links.values()];
  const now = Date.now(); done = 0;
  const out = [];
  live(out); // Zwischenstand für die Vorschau während des Ladens
  const pending = [];
  let venueFails = 0;
  // Veraltete iCal-Einträge nur begrenzt pro Lauf erneuern, damit nicht alle gleichzeitig ablaufen und jeder 5. Lauf ewig dauert
  let staleBudget = 60;
  await pool(items, 3, async (it) => {
    let ics = icsCache[it.link];
    if (!offline && (!ics || (now - ics.fetched > 5 * DAY && staleBudget-- > 0) || now - ics.fetched > 20 * DAY)) {
      try { ics = { fetched: now, text: await get(it.link + '?sp%3Aout=iCal'), venue: ics?.venue }; icsCache[it.link] = ics; } catch { ics = null; }
      await sleep(120);
    }
    // Ortsname (z. B. „Mathematikzentrum, Lipschitzsaal“) steht nur auf der Veranstaltungsseite, nicht im iCal – einmalig holen und merken
    if (!offline && ics && ics.venue === undefined && venueFails < 5) {
      try { ics.venue = bonnVenue(await get(it.link, { tries: 1 })); venueFails = 0; } catch { venueFails++; }
      await sleep(120);
    }
    progress(`Details ${++done}/${items.length}`);
    const vevents = ics ? parseIcs(ics.text) : [];
    if (ics) it.venue = ics.venue || '';
    if (!vevents.length) {
      const ts = Date.parse(it.pubDate);
      if (!isNaN(ts)) out.push(mkBonn(it, {}, ts, null, false));
      return;
    }
    for (const v of vevents) {
      const s = icsDate(v.DTSTART, v.DTSTART_params), e = icsDate(v.DTEND, v.DTEND_params);
      if (!s) continue;
      const endTs = e ? e.ts : s.ts;
      if (endTs < win.start || s.ts > win.end) continue;
      const ps = berlinParts(s.ts), pe = e ? berlinParts(e.ts) : null;
      const allDay = s.dateOnly || (ps.h === 0 && ps.mi === 0 && pe && pe.h === 23 && pe.mi >= 58);
      out.push(mkBonn(it, v, s.ts, e ? e.ts : null, allDay));
    }
  });
  // Ort ohne eigenen Namen: bekannten Namen derselben Adresse übernehmen (ohne Raumangabe)
  const byAddr = new Map();
  for (const c of Object.values(icsCache)) {
    if (!c.venue) continue;
    const loc = parseIcs(c.text)[0]?.LOCATION;
    if (loc) byAddr.set(normAddr(loc), c.venue.split(',')[0].trim());
  }
  for (const ev of out) ev.location = withVenue(ev.venue || byAddr.get(normAddr(ev.location)) || '', ev.location);
  for (const ev of out) delete ev.venue;
  for (const k of Object.keys(icsCache)) if (now - icsCache[k].fetched > 30 * DAY) delete icsCache[k];
  env.save('ics-cache', icsCache);
  out.partial = failed > 0;
  if (offline) out.note = 'bonn.de antwortet gerade nicht – Termine aus Zwischenspeicher';
  return out;
}
function bonnVenue(html) {
  for (const m of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      const j = JSON.parse(m[1]);
      if (j['@type'] !== 'Event') continue;
      const loc = [].concat(j.location || [])[0];
      return decodeEntities(loc?.name || '').replace(/\s+/g, ' ').trim();
    } catch {}
  }
  return '';
}
const normAddr = (a = '') => a.toLowerCase().replace(/straße/g, 'str').replace(/[^a-z0-9äöüß]/g, '');
function withVenue(venue, addr) {
  if (!venue) return addr;
  if (!addr) return venue;
  const a = normAddr(addr), head = normAddr(venue.split(',')[0]);
  if (a.includes(head) || head.includes(a)) return addr.length >= venue.length ? addr : venue;
  return `${venue}, ${addr}`;
}
function mkBonn(it, v, start, end, allDay) {
  const cats = (v.CATEGORIES || '').split(',').map((s) => s.trim()).filter(Boolean);
  const ev = {
    source: 'Stadt Bonn', title: v.SUMMARY || it.title, url: it.link, start, end, allDay,
    location: v.LOCATION || '', venue: it.venue || '', desc: (v.DESCRIPTION || it.desc || '').slice(0, 600), image: it.image || '',
    tags: cats.filter((c) => BONN_TAG_CATS.includes(c)),
  };
  ev.topics = classify(ev, cats.join(' '));
  if (cats.some((c) => ['Demokratie', 'Europa', 'Internationales', 'Integration/Migration', 'Klima', 'Gedenkveranstaltung'].includes(c)) && !ev.topics.includes('Politik & Gesellschaft')) ev.topics.push('Politik & Gesellschaft');
  if (cats.includes('Wissenschaft') && !ev.topics.includes('Wissenschaft')) ev.topics.push('Wissenschaft');
  const kidsOnly = cats.some((c) => /^Kinder|Familien|Jugendliche/.test(c)) && !cats.some((c) => /Erwachsene|Senior/.test(c));
  // „Familien“ heißt bei bonn.de oft nur „auch für Familien geeignet“ – Thema nur bei Kindertitel, Kinderkategorie oder reinem Kinderangebot
  ev.topics = ev.topics.filter((t) => t !== 'Familie & Kinder' || TOPICS[t].test(ev.title));
  if (kidsOnly && !ev.topics.includes('Familie & Kinder')) ev.topics.push('Familie & Kinder');
  for (const [re, t] of BONN_CAT_TOPICS) if (cats.some((c) => re.test(c)) && !ev.topics.includes(t)) ev.topics.push(t);
  if (kidsOnly) ev.kidsOnly = true;
  if (cats.includes('Sitzung')) { ev.topics = ['Politik & Gesellschaft']; ev.tags.push('Kommunalpolitik'); }
  // Konzerte: Kategorie Musik/Konzert, kein Markt/Fest/Comedy/Tanz-Mischformat, nicht nur für Kinder
  const concert = (cats.includes('Musik/Konzert') || cats.some((c) => /Beethoven-Orchester|Beethovenfest/.test(c))) &&
    !cats.some((c) => ['Markt/Messe', 'Fest/Festival', 'Kabarett/Comedy', 'Tanz', 'Karneval', 'Kurs', 'Sport', 'Ausstellung'].includes(c));
  const play = cats.includes('Theater/Oper') && !cats.some((c) => ['Markt/Messe', 'Fest/Festival', 'Kabarett/Comedy', 'Tanz', 'Karneval', 'Kurs', 'Sport', 'Musik/Konzert', 'Aktion/Workshop', 'Führung/Rundgang', 'Sitzung'].includes(c)) &&
    !kidsOnly && !kidsAge(ev.title) && !NOISE.test(ev.title) && !PLAY_NOISE.test(ev.title) && !PLAY_BAD_VENUE.test(`${it.venue || ''} ${ev.location}`);
  if (play) ev.topics.push(PLAY);
  if (concert && !kidsOnly && !NOISE.test(ev.title) && !MUSIC_NOISE.test(`${ev.title} ${ev.venue} ${ev.location}`)) {
    tagMusic(ev, cats.join(' '));
  } else ev.topics = ev.topics.filter((t) => t !== 'Konzerte & Musik');
  return ev;
}

return (win, progress, q, live) => srcBonnDe(win, progress, q, live);
}
