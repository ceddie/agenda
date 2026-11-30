// Bonner Agenda – Kern: Quellen abrufen, Termine erkennen, klassifizieren, Favoriten.
// Läuft unverändert in Node (server.js, Termux) und im WebView der Android-App (ohne Server).
// Alles Umgebungsabhängige kommt über `env`:
//   env.config                 Inhalt von config.json
//   env.fetchText(url, ms)     Seite als Text laden (wirft bei Fehler/HTTP-Status ≠ 2xx)
//   env.load(name, fallback)   gespeichertes JSON lesen ('events', 'favorites', 'ics-cache', 'reminded')
//   env.save(name, obj)        JSON speichern
(function (root) {
'use strict';

// SHA-1 (hex) – klein und ohne Abhängigkeiten, liefert dieselben Kennungen wie Nodes crypto
function sha1(str) {
  const b = unescape(encodeURIComponent(str)), n = b.length;
  const w = new Array(((n + 8) >> 6) * 16 + 16).fill(0);
  for (let i = 0; i < n; i++) w[i >> 2] |= b.charCodeAt(i) << (24 - (i % 4) * 8);
  w[n >> 2] |= 0x80 << (24 - (n % 4) * 8);
  w[(((n + 8) >> 6) * 16) + 15] = n * 8;
  let [a, b2, c, d, e] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const x = new Array(80), rol = (v, s) => (v << s) | (v >>> (32 - s));
  for (let o = 0; o < w.length - 15; o += 16) {
    let [A, B, C, D, E] = [a, b2, c, d, e];
    for (let t = 0; t < 80; t++) {
      x[t] = t < 16 ? w[o + t] | 0 : rol(x[t - 3] ^ x[t - 8] ^ x[t - 14] ^ x[t - 16], 1);
      const f = t < 20 ? (B & C) | (~B & D) : t < 40 ? B ^ C ^ D : t < 60 ? (B & C) | (B & D) | (C & D) : B ^ C ^ D;
      const k = t < 20 ? 0x5a827999 : t < 40 ? 0x6ed9eba1 : t < 60 ? 0x8f1bbcdc : 0xca62c1d6;
      const T = (rol(A, 5) + f + E + k + x[t]) | 0;
      E = D; D = C; C = rol(B, 30); B = A; A = T;
    }
    a = (a + A) | 0; b2 = (b2 + B) | 0; c = (c + C) | 0; d = (d + D) | 0; e = (e + E) | 0;
  }
  return [a, b2, c, d, e].map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
}

function createCore(env) {
const config = env.config || {};
const DAY = 86400000;

// ---------- Hilfsfunktionen ----------
let aborted = false; // gesetzt, wenn eine Aktualisierung das Zeitlimit überschreitet
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, { tries = 3, timeout = 20000 } = {}) {
  let err;
  for (let i = 0; i < tries; i++) {
    if (aborted) throw new Error('abgebrochen (Zeitlimit)');
    try {
      return await env.fetchText(url, timeout);
    } catch (e) { err = e; await sleep(1500 * (i + 1) ** 2); }
  }
  throw err;
}
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length && !aborted) { const k = i++; try { out[k] = await fn(items[k], k); } catch { out[k] = null; } }
  }));
  return out;
}
function decodeEntities(s = '') {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function stripTags(h = '') {
  return decodeEntities(h.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, ' '))
    .replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}
const pick = (h, re) => { const m = h.match(re); return m ? m[1] : ''; };

// Zeitzone Europe/Berlin unabhängig von der System-TZ
const berlinFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Berlin', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
function berlinParts(ts) {
  const p = Object.fromEntries(berlinFmt.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second, wd: new Date(Date.UTC(+p.year, +p.month - 1, +p.day)).getUTCDay() };
}
function berlinOffset(ts) { const p = berlinParts(ts); return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ts / 1000) * 1000; }
function berlinToUtc(y, mo, d, h = 0, mi = 0) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  return guess - berlinOffset(guess - berlinOffset(guess));
}
function berlinMidnight(ts) { const p = berlinParts(ts); return berlinToUtc(p.y, p.mo, p.d); }
const fmtDE = (ts) => { const p = berlinParts(ts); return `${String(p.d).padStart(2, '0')}.${String(p.mo).padStart(2, '0')}.${p.y}`; };

// ---------- Klassifikation ----------
const TOPICS = {
  'Politik & Gesellschaft': /politi|demokrat|gesellschaft|europa|\bkrieg|frieden|milit[aä]r|bundeswehr|migration|flucht|geflüchtet|rassis|antisemit|antifa|faschis|rechtsextrem|rechtsruck|\bafd\b|klima|gerechtigkeit|feminis|queer|flinta|sozialstaat|soziale frage|kapitalis|gewerkschaft|arbeitskampf|\bwahl|menschenrecht|gedenk|erinnerungskultur|holocaust|shoah|nationalsozial|ns-zeit|ns-verbrechen|kolonial|nahost|israel|palästin|ukraine|russland|\biran|protest|\bdemo\b|kundgebung|solidarität|mietenwahnsinn|wohnungsnot|armut|diplomat|vereinte nationen|\buno?-|kommunalpolit|plenum|ökolog|umweltschutz|zivilgesellschaft|grundgesetz|verfassung/i,
  'Philosophie': /philosoph|\bethik|ethisch|metaphysi|erkenntnistheor|ontolog|phänomenolog|\bkant\b|hegel|\bmarx|nietzsche|heidegger|arendt|adorno|horkheimer|foucault|habermas|aristoteles|platon|spinoza|kritische theorie|existenzialis|moralphilos|denker|free will|willensfreiheit|epistem|bewusstsein|consciousness|religionsphilos|theolog|metaethi|universal|ästhetik|aesthetic|würdevoll|menschenwürde|sinnfrage|gerechtigkeitstheor|imagination|wahrheit|\btruth/i,
  'Technik & Gesellschaft': /technik|technolog|digital|\bki\b|künstliche intelligenz|\bai\b|algorithm|\bdaten|internet|\bhack|software|cyber|plattform|überwach|open.?source|chaos computer|netzpolit|desinformation|fake.?news|social media|soziale medien|roboter|automatisier|computer|informatik|privatsph|kryptogra|quanten/i,
  'Wissenschaft': /wissenschaft|forschung|kolloquium|ringvorlesung|symposi|konferenz|tagung|studium universale|vorlesung|science/i,
  'Kultur & Literatur': /lesung|literatur|\bbuch|roman\b|lyrik|poesie|autor|ausstellung|kunst|\bfilm|kino|theater|kabarett|museum|oper\b/i,
  'Familie & Kinder': /kinder|familie|famili|\beltern|\bkita\b|jugendliche|ferienaktion|\bbaby|krabbel|märchen|puppentheater|basteln|\bschüler/i,
  'Sport & Bewegung': /\bsport|lauftreff|\blauf\b|marathon|\byoga|fitness|radtour|schwimm|fußball|basketball|volleyball|handball|klettern|pilates|gymnastik|wanderung|wandern|tischtennis|\bboule/i,
  'Tanz & Party': /party|\bdisco|\bdj\b|\bdjs\b|clubnacht|club night|\brave\b|tanzabend|tanznacht|tanzparty|\btanz\b|tanzen|salsa|bachata|tango|milonga|\bball\b/i,
  'Comedy & Kabarett': /comedy|kabarett|satire|improtheater|\bimpro\b|poetry.?slam|stand.?up|komiker|kleinkunst/i,
  'Märkte & Feste': /markt|basar|\bfest\b|festival|karneval|kirmes|straßenfest|sommerfest|adventsfest|lichterfest/i,
  'Führungen & Ausflüge': /führung|rundgang|exkursion|besichtigung|spaziergang|stadttour|radtour|wanderung|ausflug/i,
  'Kurse & Workshops': /workshop|\bkurs\b|\bkurse\b|seminar|schulung|fortbildung|mitmach|repair/i,
  'Konzerte & Musik': /konzert|concert|\bmusik|orgel|\bchor\b|chöre|chormusik|kantorei|kantate|oratori|requiem|motette|vesper|evensong|gospel|a.?cappella|sinfoni|symphon|orchester|philharmon|kammermusik|streichquartett|klavierabend|liederabend|rezital|recital|jazz|\bband\b|live.?musik|singer.?songwriter|tribute|\btour 20/i,
};
// Musikrichtung(en) eines Konzerts – als Tags (für Unterfilter Klassik / Kirchenmusik / Chor / Pop & Rock / Jazz …)
const GENRES = [
  ['Kirchenmusik', /orgel|kirchenmusik|kantate|oratori|requiem|motette|vesper|evensong|abendmusik|kantorei|gospel|messe in|missa|magnificat|stabat mater|geistlich|kirche|münster|basilika|kapelle|kloster|stiftskirche|gemeindesaal/i],
  ['Chor', /\bchor|chöre|chormusik|kantorei|a.?cappella|vokalensemble|mitsing|singen|gesangverein|sängerknaben|kammerchor/i],
  ['Klassik', /sinfoni|symphon|orchester|philharmon|kammermusik|klavier|piano|violin|geige|cello|viola|harfe|flöte|quartett|quintett|sonate|beethoven|mozart|bach\b|brahms|schubert|schumann|haydn|händel|chopin|liszt|vivaldi|telemann|bruckner|mahler|tschaikowsk|dvo[rř][aá]k|kammerkonzert|ost-west-festival|liederabend|rezital|recital|kammermusiksaal|beethovenhalle|klassik|barock|oper\b|\barien?\b/i],
  ['Jazz & Blues', /jazz|swing|blues|bebop|big ?band/i],
  ['Pop & Rock', /\brock|\bpop\b|punk|indie|metal|hardcore|grunge|shoegaze|\bemo\b|emogaze|tribute|hip.?hop|\brap\b|reggae|soul|funk|elektro|techno|electronic|singer.?songwriter|\bband\b|tour 20|album.?release|cover live/i],
  ['Folk & Weltmusik', /folk|weltmusik|world music|fado|flamenco|klezmer|irish|celtic|tango|afrika|india|balkan|latin|cantus|chanson|liedermach/i],
];
const CLUBS = /rpz bonn|kult ?41|pawlow|\bbla\b|alte vhs|harmonie|bikini beach|carpe noctem|session bonn|n8lounge|club/i;
function musicGenres(text, fallback = 'Weitere Musik') {
  const g = GENRES.filter(([, re]) => re.test(text)).map(([k]) => k);
  if (!g.length && CLUBS.test(text)) return ['Pop & Rock'];
  return g.length ? g : [fallback];
}
// Konzert erkannt → Thema + Musikrichtungs-Tags ergänzen
function tagMusic(ev, extraText = '', fallback) {
  if (!ev.topics.includes('Konzerte & Musik')) ev.topics.push('Konzerte & Musik');
  const genres = musicGenres([ev.title, ev.location, (ev.desc || '').slice(0, 300), extraText].join(' '), fallback);
  ev.tags = [...new Set([...genres, ...(ev.tags || [])])];
  ev.genres = genres;
}
// Keine echten Konzerte (Kinder-/Mitmachformate, Märkte, Seniorennachmittage …)
const MUSIC_NOISE = /jüngsten|familienkonzert|kinderkonzert|mitmachkonzert|krabbel|musikgarten|vorspiel|schnupper|instrumentenkarussell|tanztee|seniorenbegegnung|beschwingter nachmittag|weihnachtsmarkt|adventsmarkt|lichtermarkt|party\b|bützt|\bdisco|karaoke|yoga|singkreis|\(\d+\+\)|vernissage/i;
const FORMAT_RE = /vortrag|diskussion|podium|lesung|gespräch|debatte|kolloquium|ringvorlesung|symposi|konferenz|tagung|salon|forum|talk|buchvorstellung|filmabend|film|ausstellung|plenum|kundgebung|demo|infoveranstaltung|workshop|lecture|seminar/i;

// Vorträge, Podien, Diskussionen, Gesprächsformate – quellenübergreifend als eigenes Thema
const TALK = 'Vorträge & Diskussionen';
const TALK_RE = /vortrag|vorträge|podium|diskussion|debatte|streitgespräch|gespräche\b|im gespräch|gesprächsreihe|gesprächsabend|lecture|\btalks?\b|ringvorlesung|kolloquium|keynote|\bpanel\b|einführungsmatin|wissenschaft im theater|uni im rathaus|referent/i;
const TALK_NOISE = /gesprächskreis|topfgespräch|teller & talk|talkbox|kunstgespräch|smalltalk|sprechstunde/i;
const TALK_NOT = /workshop|führung|meet-?up|informationsbesuch|besichtigung|preisverleihung|wettbewerb|\bkurs\b|literaturkreis/i;
function isTalk(ev) { const hay = `${ev.title} ${(ev.tags || []).join(' ')}`; return TALK_RE.test(hay) && !TALK_NOISE.test(hay) && !(TALK_NOT.test(ev.title) && !TALK_RE.test(ev.title)); }
const PLAY = 'Schauspiel';
// Kein Sprechtheater (Oper, Musical, Kinder-/Familienstücke, Comedy, Mitmachformate)
const PLAY_NOISE = /musical|\boper\b|operette|ballett|weihnachtstheater|schwarzlicht|familien|kinder|märchen|puppen|zauber|comedy|impro|circus|zirkus|karneval|u27-preview|vorlese|offene probe|workshop|führung|kunst gegen bares|open stage|hommage|chanson/i;
const PLAY_BAD_VENUE = /oper bonn|opernhaus|junges theater|marabu|springmaus|thalia|haus der familie/i;
// Brett-, Karten-, Rollenspiel-Treffs
const GAMES = 'Spiele';
const GAME_RE = /brettspiel|kartenspiel|gesellschaftsspiel|spieleabend|spieletreff|spielenachmittag|spieleabend|spielewiese|spielecafé|spielerunde|game night|board ?games?|tabletop|rollenspiel|pen ?(&|and|und) ?paper|\bd&d\b|dungeons|tabletop|skatabend|doppelkopf|schachtreff|schachabend|offener schach|go-?treff|magic: the gathering|spielkultur/i;
const GAME_NOISE = /baby|krabbel|eltern|kinder|kita|schulschach|meisterschaft|turnier der jugend|senioren|beer ?pong|escape|krimidinner|game challenge|messe/i;
function kidsAge(t) { const m = t.match(/\((\d+)\s*\+\)/); return m && +m[1] < 14; }

function classify(ev, extra = '') {
  const hay = [ev.title, (ev.tags || []).filter((t) => !TOPICS[t]).join(' '), extra].join(' ');
  const topics = Object.entries(TOPICS).filter(([, re]) => re.test(hay)).map(([k]) => k);
  if (!topics.includes('Philosophie') && TOPICS.Philosophie.test(ev.desc || '')) topics.push('Philosophie');
  return topics;
}
// Interne Schulungen, Service-, Kinder- und Karriereangebote → ev.noise (zählt nur bei passenden Interessen)
const NOISE = /welcome|medientraining|self-management|selbstmanagement|zeitmanagement|\blehre\b|lehrveranstaltung|lehrkr[äa]fte|didakti|gamification|postdoc|phd|doktorand|doctoral|founders|business|gründ|chit-chat|krankenversicherung|karriere|career|beruflich|umschulung|evaluation|betreuungskonzept|company visit|expat|deutschkurs|sprachkurs|repair|basar|flohmarkt|senioren|kinder|kita|schüler|infoabend|studieninfo|orientierung|sprechstunde|impostor|resilienz|coaching|bewerbung|stammtisch der|tanz.?workshop|adventscafé|yoga|bilderbuch|vorlese|elternabend|heizungskeller|pflegende|kompaktkurs|demenz|lesecafé|videoabend|kinderbuch/i;

// ---------- Quelle: bonn.de (Stadt Bonn) ----------
const BONN_CAL = 'https://www.bonn.de/bonn-erleben/ausgehen-und-erleben/veranstaltungskalender.php';
// bonn.de-Kategorien → Themen für andere Interessen
const BONN_CAT_TOPICS = [[/^(Familien\/Kinder|Kinder|Ferienaktion)/, 'Familie & Kinder'], [/^Sport$/, 'Sport & Bewegung'], [/^Tanz$/, 'Tanz & Party'],
  [/^Kabarett\/Comedy$/, 'Comedy & Kabarett'], [/^(Markt\/Messe|Fest\/Festival|Weihnachtsmarkt|Karneval)$/, 'Märkte & Feste'],
  [/^(Führung\/Rundgang|Tour)$/, 'Führungen & Ausflüge'], [/^(Kurs|Aktion\/Workshop|Fortbildung)$/, 'Kurse & Workshops']];
// bonn.de-Kategorien, die als Tag am Termin angezeigt werden
const BONN_TAG_CATS = ['Vortrag/Diskussion', 'Lesung', 'Tagung/Kongress', 'Gedenkveranstaltung', 'Film/Medien', 'Kurs', 'Sport', 'Sprechstunde', 'Karneval', 'Markt/Messe', 'Ferienaktion', 'Fortbildung', 'Hilfsaktion', 'Tour', 'Kabarett/Comedy', 'Tanz', 'Fest/Festival',
  'Ausstellung', 'Theater/Oper', 'Führung/Rundgang', 'Aktion/Workshop', 'Sitzung', 'Online-Veranstaltung', 'Informations-Veranstaltung', 'Treffen/Austausch', 'Kostenlos'];

function parseRss(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, it]) => ({
    title: decodeEntities(pick(it, /<title>([\s\S]*?)<\/title>/)).trim(),
    link: decodeEntities(pick(it, /<link>([\s\S]*?)<\/link>/)).trim(),
    desc: stripTags(decodeEntities(pick(it, /<description>([\s\S]*?)<\/description>/))),
    pubDate: pick(it, /<pubDate>([\s\S]*?)<\/pubDate>/),
    image: decodeEntities(pick(it, /<media:content url="([^"]+)"/)),
  }));
}
function parseIcs(text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const events = []; let cur = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') cur = {};
    else if (line === 'END:VEVENT') { if (cur) events.push(cur); cur = null; }
    else if (cur) {
      const i = line.indexOf(':'); if (i < 0) continue;
      const [key, ...params] = line.slice(0, i).split(';');
      const val = line.slice(i + 1).replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
      cur[key] = val; if (params.length) cur[key + '_params'] = params.join(';');
    }
  }
  return events;
}
function icsDate(v, params = '') {
  if (!v) return null;
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, , z] = m;
  if (!h) return { ts: berlinToUtc(+y, +mo, +d), dateOnly: true };
  if (z) return { ts: Date.UTC(+y, +mo - 1, +d, +h, +mi), dateOnly: false };
  return { ts: berlinToUtc(+y, +mo, +d, +h, +mi), dateOnly: false };
}

const icsCache = env.load('ics-cache', {});

async function srcBonnDe(win, progress, live = () => {}) {
  const links = new Map();
  const add = (it) => { if (it.link && !links.has(it.link)) links.set(it.link, it); };
  const days = [];
  for (let t = win.start; t < win.end; t += DAY) days.push(fmtDE(t + 3 * 3600000));
  const q = (extra) => `${BONN_CAL}?sp%3Aout=rss${extra}`;
  const urls = [
    ...days.map((d) => q(`&sp%3AdateFrom%5B%5D=${d}&sp%3AdateTo%5B%5D=${d}`)),
    ...(config.bonnDeFulltext || []).map((w) => q(`&sp%3AdateFrom%5B%5D=${days[0]}&sp%3AdateTo%5B%5D=${days[days.length - 1]}&sp%3Afulltext%5B%5D=${encodeURIComponent(w)}`)),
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

// ---------- Quelle: Universität Bonn ----------
async function srcUniBonn(win, progress) {
  const out = [];
  for (let page = 0; page < 60; page++) {
    progress(`Seite ${page + 1}`);
    const h = await get(`https://www.uni-bonn.de/de/veranstaltungen?b_start:int=${page * 15}`);
    const blocks = h.split('<a class="event-wrapper').slice(1);
    if (!blocks.length) break;
    let beyond = 0;
    for (const raw of blocks) {
      const b = raw.slice(0, raw.indexOf('</a>'));
      const url = pick(b, /href="([^"]+)"/);
      const type = stripTags(pick(b, /class="event-type">([\s\S]*?)<\/span>/));
      const title = stripTags(pick(b, /class="event-title">([\s\S]*?)<\/p>/));
      const ds = pick(b, /event-date-start">[^,<]*,\s*(\d{2}\.\d{2}\.\d{4})/);
      const de = pick(b, /event-date-end">[^,<]*,\s*(\d{2}\.\d{2}\.\d{4})/);
      const ts = pick(b, /event-time-start"><span>(\d{1,2}:\d{2})/);
      const te = pick(b, /event-time-end"><span>(\d{1,2}:\d{2})/);
      if (!ds || !title) continue;
      const mk = (d, t) => { const [dd, mm, yy] = d.split('.').map(Number); const [h1, m1] = (t || '0:0').split(':').map(Number); return berlinToUtc(yy, mm, dd, h1, m1); };
      const start = mk(ds, ts);
      const end = de ? mk(de, te || '23:59') : (te ? mk(ds, te) : null);
      if (start > win.end) { beyond++; continue; }
      if ((end || start + 3 * 3600000) < win.start) continue;
      const ev = { source: 'Uni Bonn', title, url, start, end, allDay: !ts, location: '', desc: '', tags: type ? [type] : [] };
      ev.topics = classify(ev);
      if (!ev.topics.includes('Wissenschaft')) ev.topics.push('Wissenschaft');
      out.push(ev);
    }
    if (beyond >= blocks.length / 2) break;
  }
  return out;
}

// ---------- Quelle: Uni-Bonn-Unterseiten mit Plone-Eventlisten (Philosophie, Ethik) ----------
async function srcPloneList(win, progress, { url, source, topics, tags }) {
  progress('lade');
  const h = await get(url);
  const out = [];
  for (const a of h.split(/<article[^>]*>/).slice(1)) {
    const body = a.slice(0, a.indexOf('</article>') > 0 ? a.indexOf('</article>') : 4000);
    const link = body.match(/<a[^>]*class="[^"]*(?:summary url|contenttype-unibonnevent)[^"]*"[^>]*>([\s\S]*?)<\/a>/) ||
                 body.match(/<a[^>]*href="[^"]+"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    const evUrl = pick(link[0], /href="([^"]+)"/);
    const title = stripTags(link[1]);
    const iso = pick(body, /class="dtstart" title="([^"]+)"/);
    const isoEnd = pick(body, /class="dtend" title="([^"]+)"/);
    const location = stripTags(pick(body, /class="location">([\s\S]*?)<\/span>/));
    const desc = stripTags(pick(body, /class="description">([\s\S]*?)<\/span>/) || pick(body, /<p class="me-3">([\s\S]*?)<\/p>/));
    let start = iso ? Date.parse(iso) : NaN;
    if (isNaN(start)) { const d = stripTags(pick(body, /class="datedisplay">([\s\S]*?)<\/span>/)).match(/(\d{2})\.(\d{2})\.(\d{4})/); if (!d) continue; start = berlinToUtc(+d[3], +d[2], +d[1]); }
    const end = isoEnd ? Date.parse(isoEnd) : null;
    const base = { source, url: evUrl, location, tags: [...tags] };
    const finish = (ev) => { ev.topics = [...new Set([...topics, ...classify(ev)])]; out.push(ev); };
    // Reihen wie "• 19.11.2026: Prof. X – „Titel“" in Einzeltermine aufteilen
    const subs = [...desc.matchAll(/(\d{1,2})\.(\d{1,2})\.(\d{4}):\s*([^•\n]+)/g)];
    if (subs.length) {
      const p = berlinParts(start);
      for (const [, d, m, y, txt] of subs) {
        const s = berlinToUtc(+y, +m, +d, p.h, p.mi);
        if (s < win.start - 3 * 3600000 || s > win.end) continue;
        finish({ ...base, title: `${title}: ${txt.trim()}`, start: s, end: null, allDay: p.h === 0 && p.mi === 0, desc: '' });
      }
    } else {
      if ((end || start + 3 * 3600000) < win.start || start > win.end) continue;
      const p = berlinParts(start);
      finish({ ...base, title, start, end, allDay: !iso || (p.h === 0 && p.mi === 0), desc: desc.slice(0, 600) });
    }
  }
  return out;
}

// ---------- Quelle: IMPULSE – Zentrum für interdisziplinären Austausch der Uni Bonn ----------
async function srcImpulse(win, progress) {
  progress('lade');
  const h = await get('https://www.impulse.uni-bonn.de/events');
  const out = [];
  for (const [, url, raw] of h.matchAll(/<a class="title" href="([^"]+)">([^<]+)<\/a>/g)) {
    const t = decodeEntities(raw).replace(/\s+/g, ' ').trim();
    const m = t.match(/^(\d{1,2})\.\s*(?:[-+–]\s*(\d{1,2})\.)?\s*(\d{1,2})\.(\d{4})\s*:\s*(.+)$/);
    if (!m) continue;
    const [, d1, d2, mo, y, title] = m;
    const start = berlinToUtc(+y, +mo, +d1);
    const end = d2 ? berlinToUtc(+y, +mo, +d2, 23, 59) : null;
    if ((end || start + DAY) < win.start || start > win.end) continue;
    const ev = { source: 'IMPULSE Uni Bonn', title, url, start, end, allDay: true, noTime: true, location: 'IMPULSE, Adenauerallee 131, Bonn', desc: '', tags: [] };
    ev.topics = [...new Set(['Wissenschaft', ...classify(ev)])];
    out.push(ev);
  }
  return out;
}

// ---------- Quelle: Center for Science and Thought (CST) – Termine aus Fließtext erkennen ----------
const MONTHS = { jan: 1, january: 1, januar: 1, feb: 2, february: 2, februar: 2, mar: 3, march: 3, märz: 3, apr: 4, april: 4, may: 5, mai: 5, jun: 6, june: 6, juni: 6,
  jul: 7, july: 7, juli: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, okt: 10, oktober: 10, nov: 11, november: 11, dec: 12, december: 12, dez: 12, dezember: 12 };
const MON_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
function pageText(h) {
  h = h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '');
  const i = h.indexOf('id="content"'); if (i > 0) h = h.slice(i);
  const j = h.indexOf('<footer'); if (j > 0) h = h.slice(0, j);
  return decodeEntities(h.replace(/<(br|\/p|\/h\d|\/div|\/li|\/tr|\/td)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' '))
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}
function findTime(str) {
  let m = str.match(/\b(\d{1,2})(?::(\d{2}))?\s*(?:-\s*\d{1,2}(?::\d{2})?\s*)?(am|pm)\b/i);
  if (m) { let h = +m[1] % 12; if (/pm/i.test(m[3])) h += 12; return [h, +(m[2] || 0)]; }
  m = str.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\s*(?:uhr|h\b|-|–)/i) || str.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (m) return [+m[1], +m[2]];
  return null;
}
function extractDates(line, year) {
  const out = [];
  const add = (d1, d2, mo, y) => { y = y ? +y : year; if (!y || mo < 1 || mo > 12 || d1 < 1 || d1 > 31) return; out.push({ d1: +d1, d2: d2 ? +d2 : null, mo: +mo, y }); };
  let m;
  const reEn = new RegExp(`\\b(${MON_RE})\\.?\\s+(\\d{1,2})(?:\\s*[-–]\\s*(\\d{1,2}))?(?:st|nd|rd|th)?,?(?:\\s+(20\\d\\d))?`, 'gi');
  while ((m = reEn.exec(line))) add(m[2], m[3], MONTHS[m[1].toLowerCase()], m[4]);
  const reEu = new RegExp(`\\b(\\d{1,2})\\.?(?:\\s*[-–]\\s*(\\d{1,2})\\.?)?\\s+(${MON_RE})\\.?(?:\\s+(20\\d\\d))?`, 'gi');
  while ((m = reEu.exec(line))) add(m[1], m[2], MONTHS[m[3].toLowerCase()], m[4]);
  const reNum = /\b(\d{1,2})\.(\d{1,2})\.(20\d\d)?(?!\d)/g;
  while ((m = reNum.exec(line))) add(m[1], null, m[2], m[3]);
  return out;
}
async function srcCst(win, progress) {
  const base = 'https://www.cst.uni-bonn.de/en/events';
  const list = await get(base);
  const links = [...new Set([...list.matchAll(/href="(https:\/\/www\.cst\.uni-bonn\.de\/en\/events\/[^"#?]+)"/g)].map((m) => m[1]))]
    .filter((u) => !/archive|events-1$/.test(u));
  const out = [];
  let n = 0;
  await pool(links, 2, async (url) => {
    const lines = pageText(await get(url));
    progress(`Seiten ${++n}/${links.length}`);
    const head = lines.slice(1, 4).filter((l) => !/^©/.test(l));
    const title = (/:$/.test(head[0]) && head[1] && head[1].length < 100 ? `${head[0]} ${head[1]}` : head[0] || 'CST-Veranstaltung').slice(0, 140);
    const text = lines.join('\n');
    const years = [...text.matchAll(/\b(20[2-3]\d)\b/g)].map((m) => +m[1]);
    const year = years.length ? years.sort((a, b) => years.filter((v) => v === b).length - years.filter((v) => v === a).length)[0] : null;
    const placeLine = lines.find((l) => /^(where|ort|location)\s*:/i.test(l)) ||
      lines.find((l) => l.length < 110 && /konrad-zuse|heinrich-von-kleist|izph|impulse haus|poppelsdorfer|adenauerallee|international centre for philosophy/i.test(l)) || '';
    const location = /online seminar|online series/i.test(text) ? 'online' : placeLine ? placeLine.replace(/^(where|ort|location)\s*:\s*/i, '').replace(/,\s*$/, '') : (/online seminar|online series|\(online\)/i.test(text) ? 'online' : '');
    const ranges = [];
    const seen = new Set();
    lines.forEach((line, idx) => {
      if (/regist|deadline|until|submission|call for|anmeld|bis zum|published|©|^when\s*:|^wann\s*:/i.test(line)) return;
      for (const d of extractDates(line, year)) {
        if (!d.y) continue;
        const t = findTime(line) || findTime(lines[idx + 1] || '') || findTime(text.match(/when:[^\n]*/i)?.[0] || '');
        const start = berlinToUtc(d.y, d.mo, d.d1, t ? t[0] : 0, t ? t[1] : 0);
        const end = d.d2 ? berlinToUtc(d.y, d.mo, d.d2, 23, 59) : null;
        if ((end || start + 3 * 3600000) < win.start || start > win.end) continue;
        const key = `${d.y}-${d.mo}-${d.d1}`; if (seen.has(key)) continue; seen.add(key);
        if (ranges.some(([a, b]) => start >= a && start <= b)) continue; // Programmpunkte innerhalb einer mehrtägigen Konferenz
        if (end) ranges.push([start - 1, end]);
        // Untertitel nur bei Sitzungszeilen wie "June 22: What is …" oder "19.11.2026: Vortrag …"
        const sm = line.match(new RegExp(`^(?:[A-Za-zäöü]+,?\\s+)?(?:(?:${MON_RE})\\.?\\s+\\d{1,2}|\\d{1,2}\\.?\\s*(?:${MON_RE})|\\d{1,2}\\.\\d{1,2}\\.(?:20\\d\\d)?)(?:,?\\s+20\\d\\d)?\\s*[:–-]\\s*(.{6,140})$`, 'i'));
        const evTitle = sm && !/^\d/.test(sm[1].trim()) ? `${title} – ${sm[1].trim()}` : title;
        const ev = { source: 'CST Uni Bonn', title: evTitle, url, start, end, allDay: !t, noTime: !t, location, desc: 'Datum automatisch aus dem Seitentext erkannt – bitte auf der Seite prüfen.', tags: ['CST', 'Datum auto-erkannt'] };
        ev.topics = [...new Set(['Philosophie', 'Wissenschaft', ...classify(ev, title)])];
        out.push(ev);
      }
    });
  });
  return out;
}


// ---------- Quelle: Links-Grüne Liste Bonn (WordPress "The Events Calendar", REST-API) ----------
async function srcLgl(win, progress) {
  progress('lade');
  const day = (ts) => { const p = berlinParts(ts); return `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`; };
  const j = JSON.parse(await get(`https://linksgruen-bonn.de/wp-json/tribe/events/v1/events?per_page=50&start_date=${day(win.start)}&end_date=${day(win.end)}`));
  return (j.events || []).map((e) => {
    const [ds, ts] = e.start_date.split(' '), [de, te] = (e.end_date || '').split(' ');
    const [y, mo, d] = ds.split('-').map(Number), [h, mi] = ts.split(':').map(Number);
    const start = berlinToUtc(y, mo, d, h, mi);
    let end = null;
    if (de) { const [y2, mo2, d2] = de.split('-').map(Number), [h2, mi2] = te.split(':').map(Number); end = berlinToUtc(y2, mo2, d2, h2, mi2); }
    const ev = {
      source: 'Links-Grüne Liste', title: decodeEntities(e.title), url: e.url, start, end, allDay: !!e.all_day,
      location: [e.venue?.venue, e.venue?.address].filter(Boolean).join(', '), desc: stripTags(e.description || '').slice(0, 600), tags: ['Hochschulgruppe'],
    };
    ev.topics = [...new Set([...classify(ev), 'Politik & Gesellschaft', 'Links & Alternativ'])];
    return ev;
  });
}

// ---------- Quelle: Theater Bonn (Schauspiel + Gesprächsformate, CultureBase event.json) ----------
const TB = 'https://www.theater-bonn.de';
const TB_PLACES = { Schauspielhaus: 'Schauspielhaus, Theaterplatz 5, 53177 Bonn', 'Schauspielhaus Foyer': 'Schauspielhaus (Foyer), Theaterplatz 5, 53177 Bonn', Werkstatt: 'Werkstatt, Rheingasse 1, 53113 Bonn', 'Werkstatt Foyer': 'Werkstatt (Foyer), Rheingasse 1, 53113 Bonn', Opernhaus: 'Opernhaus, Am Boeselagerhof 1, 53111 Bonn', 'Opernhaus Foyer': 'Opernhaus (Foyer), Am Boeselagerhof 1, 53111 Bonn' };
async function srcTheaterBonn(win, progress) {
  const day = (ts) => { const p = berlinParts(ts); return `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`; };
  const startOf = (e) => { const v = String(e.EventOrderValue || ''); return berlinToUtc(+v.slice(0, 4), +v.slice(4, 6), +v.slice(6, 8), +v.slice(8, 10), +v.slice(10, 12)); };
  const fetchList = async (status, label) => {
    const list = [];
    for (let p = 1; p <= 60; p++) {
      progress(`${label} ${p}`);
      const j = JSON.parse(await get(`${TB}/de_DE/event.json?current_page=kalender&date_from=${day(win.start)}&location=alle&category=alle&status=${status}&p=${p}`));
      const evs = j.EventOverview || [];
      list.push(...evs);
      if (!evs.length || j.Pager?.IsLastPage || evs.some((e) => startOf(e) > win.end)) break;
      await sleep(150);
    }
    return list;
  };
  const all = await fetchList('alle', 'Seite');
  const matinees = new Set((await fetchList('einfuehrungsmatinee', 'Matinéen')).map((e) => e.IdEventDate));
  const out = [];
  for (const e of all) {
    const start = startOf(e);
    if (!start || start < win.start || start > win.end || e.IsCancled) continue;
    const cat = e.ContentCategory || '', title = decodeEntities(e.Title || '').trim();
    const desc = stripTags(decodeEntities(e.ShortDescription || e.Description || '')).replace(/\s+/g, ' ').trim();
    const perf = /Quatsch|Konzert|Tanz|Musical|Portal/.test(cat) || /Kinder|Children/.test(e.FormalCategory || '') || !!e.OpusInfo && !/gespräch/i.test(e.OpusInfo);
    const talkTitle = /gespräch|diskussion|podium|vortrag|debatte|\btalk\b|lesung|\bliest\b|wissenschaft im theater|salon|symposi|utopie\?/i.test(title);
    const talkDesc = !perf && /moderation|moderiert|diskutier|podium|vortrag|referent|exzellenzcluster|prof\. ?dr|gesprächsreihe|im gespräch mit|debatte/i.test(desc.slice(0, 700));
    const matinee = matinees.has(e.IdEventDate);
    const play = /Schauspiel/.test(cat) && !(/Portal/.test(cat) && berlinParts(start).h < 14) && !/Kinder|Children/.test(e.FormalCategory || '') && !PLAY_NOISE.test(title) && !/für kinder|kinder ab/i.test(desc.slice(0, 200));
    const ev = {
      source: 'Theater Bonn', title: matinee ? `Einführungsmatinée: ${title}` : title, url: TB + e.Slug, start, end: null, allDay: false,
      location: TB_PLACES[e.Location] || [e.Location, 'Theater Bonn'].filter(Boolean).join(', '),
      desc: [e.OpusInfo, desc].filter(Boolean).join(' – ').slice(0, 600), image: e.PictureUri || '',
      tags: [e.Status, e.IsFreeEntry ? 'Eintritt frei' : '', e.IsSoldOut ? 'ausverkauft' : ''].map((t) => (t || '').trim()).filter(Boolean),
    };
    ev.topics = classify(ev).filter((t) => t !== 'Konzerte & Musik');
    if (talkTitle || talkDesc || matinee) { ev.tags.unshift(/lesung|\bliest\b/i.test(title) ? 'Lesung' : 'Gespräch'); if (!ev.topics.includes(TALK) && !/lesung|\bliest\b/i.test(title)) ev.topics.push(TALK); }
    else if (play) ev.topics.push(PLAY);
    else { // Oper, Konzert, Tanz, Musical, Kinderstücke usw. – alles zeigen, Thema nach Sparte
      if (cat) ev.tags.unshift(cat.split(/[,|/]/)[0].trim());
      if (/Kinder|Children/.test(e.FormalCategory || '')) { ev.kidsOnly = true; if (!ev.topics.includes('Familie & Kinder')) ev.topics.push('Familie & Kinder'); }
      if (/Konzert/.test(cat)) tagMusic(ev, `${cat} ${title}`, 'Klassik');
      if (/Quatsch/.test(cat) && !ev.topics.includes('Comedy & Kabarett')) ev.topics.push('Comedy & Kabarett');
    }
    if (e.IsSoldOut || /ausverkauft/i.test(e.PriceAvailability || '')) ev.soldOut = true;
    if (!ev.topics.includes('Kultur & Literatur')) ev.topics.push('Kultur & Literatur');
    out.push(ev);
  }
  return out;
}

// ---------- Quelle: Harmonie Bonn (Konzerte, ebenfalls "The Events Calendar") ----------
async function srcHarmonie(win, progress) {
  progress('lade');
  const day = (ts) => { const p = berlinParts(ts); return `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`; };
  const j = JSON.parse(await get(`https://www.harmonie-bonn.de/wp-json/tribe/events/v1/events?per_page=100&start_date=${day(win.start)}&end_date=${day(win.end)}`));
  const out = [];
  for (const e of j.events || []) {
    const cats = (e.categories || []).map((c) => c.name);
    const concert = cats.some((c) => /concert|konzert/i.test(c));
    const [ds, ts] = e.start_date.split(' '), [y, mo, d] = ds.split('-').map(Number), [h, mi] = ts.split(':').map(Number);
    const title = decodeEntities(e.title).replace(/\s*AUSVERKAUFT\s*!?/i, '').trim();
    const ev = {
      source: 'Harmonie Bonn', title, url: e.url, start: berlinToUtc(y, mo, d, h, mi), end: null, allDay: !!e.all_day,
      location: [e.venue?.venue, e.venue?.address].filter(Boolean).join(', ') || 'Harmonie, Frongasse 28–30, Bonn-Endenich',
      desc: stripTags(decodeEntities(e.excerpt || e.description || '')).slice(0, 600), image: e.image?.url || '',
      tags: [], soldOut: /ausverkauft|sold.?out/i.test(e.title),
    };
    ev.topics = classify(ev); if (concert) tagMusic(ev, '', 'Pop & Rock'); else ev.topics = ev.topics.filter((t) => t !== 'Konzerte & Musik');
    out.push(ev);
  }
  return out;
}

// ---------- Quelle: Die Linke.SDS – bundesweite Bildungsreihe (Zoom + lokale Gruppen) ----------
async function srcSdsReihe(win, progress) {
  progress('lade');
  const lines = pageText(await get('https://www.linke-sds.org/mitmachen'));
  const text = lines.join('\n');
  // Reihen-Überschrift (z. B. "ABC DES MARXISMUS") als Präfix
  const series = (text.match(/📚\s*([^📚\n]{4,60}?)\s*[–-]\s*Bildungsreihe/u) || [])[1]?.trim();
  const prefix = series ? series.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_, s, c) => s + c.toUpperCase()).replace(/^Abc\b/, 'ABC').replace(/\b(Des|Der|Und)\b/g, (w) => w.toLowerCase()) : 'SDS-Bildungsreihe';
  const out = [];
  for (const m of text.matchAll(/(?:^|\s)(\d{1,2})\.(\d{1,2})\.(\d{2,4}):\s*([^\n]+?)(?=\s*(?:\d️⃣|\n|$))/gu)) {
    const [, d, mo, yRaw, rest] = m;
    const y = +yRaw < 100 ? 2000 + +yRaw : +yRaw;
    const start = berlinToUtc(y, +mo, +d);
    if (start < win.start || start > win.end) continue;
    const sp = rest.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
    const ev = {
      source: 'Die Linke.SDS (bundesweit)', title: `${prefix}: ${(sp ? sp[1] : rest).trim()}`, url: 'https://www.linke-sds.org/mitmachen',
      start, end: null, allDay: true, noTime: true, location: 'online (Zoom) + lokale SDS-Gruppen',
      desc: `${sp && !/angefragt/i.test(sp[2]) ? 'Referent*in: ' + sp[2] + '. ' : ''}Vortrag live per Zoom, Diskussion idealerweise vor Ort. Ob der SDS Bonn mitmacht: sds-bonn@uni-bonn.de`,
      tags: ['Hochschulgruppe', 'Bildungsreihe'],
    };
    ev.topics = [...new Set([...classify(ev), 'Politik & Gesellschaft', 'Links & Alternativ'])];
    out.push(ev);
  }
  return out;
}

// ---------- Quelle: Flying High Bonn (Gancio) ----------
async function srcFlyingHigh(win, progress) {
  progress('lade');
  const j = JSON.parse(await get(`https://flyinghigh-bonn.org/api/events?start=${Math.floor(win.start / 1000)}&end=${Math.floor(win.end / 1000)}&show_recurrent=true`));
  return j.map((e) => {
    const ev = {
      source: 'Flying High', title: decodeEntities(e.title).trim(), url: `https://flyinghigh-bonn.org/event/${e.slug || e.id}`,
      start: e.start_datetime * 1000, end: e.end_datetime ? e.end_datetime * 1000 : null, allDay: false,
      location: [e.place?.name, (e.place?.address || '').split(',').slice(0, 2).join(',').trim()].filter((x, i, arr) => x && (i === 0 || !arr[0].includes(x))).join(', '), desc: '', tags: (e.tags || []).filter((t) => !/kalender/i.test(t)).slice(0, 5),
      image: e.media?.[0]?.url ? `https://flyinghigh-bonn.org/media/thumb/${e.media[0].url}` : '',
    };
    ev.topics = classify(ev);
    if (!ev.topics.includes('Links & Alternativ')) ev.topics.push('Links & Alternativ');
    if (/konzert|concert|live|\bchor|band/i.test(ev.tags.join(' ')) || (ev.topics.includes('Konzerte & Musik') && !MUSIC_NOISE.test(ev.title))) tagMusic(ev, '', 'Pop & Rock');
    else ev.topics = ev.topics.filter((t) => t !== 'Konzerte & Musik');
    return ev;
  });
}

// ---------- Quelle: regelmäßige Termine aus config.json ----------
function srcRecurring(win) {
  const out = [];
  for (const r of config.recurring || []) {
    const [h, mi] = (r.time || '0:00').split(':').map(Number);
    for (let t = berlinMidnight(win.start); t < win.end; t += DAY) {
      const p = berlinParts(t + 3 * 3600000);
      if (p.wd !== r.weekday) continue;
      if (r.rule === 'monthly-nth' && Math.ceil(p.d / 7) !== r.nth) continue;
      const start = berlinToUtc(p.y, p.mo, p.d, h, mi);
      if (start < win.start - 3 * 3600000) continue;
      const ev = { source: r.source || 'Regelmäßig', title: r.title, url: r.url, start, end: null, allDay: false, location: r.location || '', desc: r.note || '', tags: [...(r.tags || []), 'regelmäßig'] };
      ev.topics = [...new Set([...classify(ev), ...(r.tags || []).filter((t) => TOPICS[t])])];
      out.push(ev);
    }
  }
  return out;
}

// ---------- Telegram (öffentliche Kanäle über t.me/s/) ----------
async function srcTelegram(win, progress) {
  const posts = [];
  for (const ch of config.telegramChannels || []) {
    progress(ch.name);
    const h = await get(`https://t.me/s/${ch.name}`);
    for (const blk of h.split('class="tgme_widget_message_wrap').slice(1)) {
      const post = pick(blk, /data-post="([^"]+)"/);
      const dt = pick(blk, /<time[^>]*datetime="([^"]+)"/);
      const m = blk.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
      const text = m ? stripTags(m[1]) : '';
      const photo = pick(blk, /tgme_widget_message_photo_wrap[^>]*background-image:url\('([^']+)'\)/);
      if (!post || (!text && !photo)) continue;
      const ts = Date.parse(dt);
      if (Date.now() - ts > 30 * DAY) continue;
      posts.push({ channelName: ch.name, channel: ch.label || ch.name, url: `https://t.me/${post}`, ts, text: text.slice(0, 1500), image: photo });
    }
  }
  return posts.sort((a, b) => b.ts - a.ts);
}

// Ausstellungen und täglich wiederholte Termine zu einem Eintrag zusammenfassen
function collapse(list) {
  const groups = new Map();
  for (const ev of list) { const k = ev.url || ev.title; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(ev); }
  const out = [];
  for (const g of groups.values()) {
    const isExpo = g.some((e) => (e.tags || []).includes('Ausstellung')) && !g.some((e) => (e.tags || []).some((t) => /Vortrag|Führung|Lesung/.test(t)));
    if ((isExpo || g.length >= 5) && !g.some((e) => (e.tags || []).includes('regelmäßig'))) {
      g.sort((a, b) => a.start - b.start);
      const last = g[g.length - 1];
      out.push({ ...g[0], end: Math.max(last.end || last.start, ...g.map((e) => e.end || e.start)), allDay: true, ongoing: true, occurrences: g.length });
    } else out.push(...g);
  }
  return out;
}

// ---------- Termine aus Telegram-Posts erkennen ----------
const stripEmoji = (t) => t.replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}]/gu, '').replace(/\s+/g, ' ').trim();
function telegramEvents(posts, win) {
  const chCfg = Object.fromEntries((config.telegramChannels || []).map((c) => [c.name, c]));
  const out = [];
  for (const post of posts || []) {
    const ch = chCfg[post.channelName] || {};
    const pp = berlinParts(post.ts);
    const mkDate = (d, mo, y, h = null, mi = 0) => {
      let yy = y ? (+y < 100 ? 2000 + +y : +y) : pp.y;
      let ts = berlinToUtc(yy, +mo, +d, h ?? 0, mi);
      if (!y && ts < post.ts - 14 * DAY) ts = berlinToUtc(++yy, +mo, +d, h ?? 0, mi);
      return ts;
    };
    const lines = post.text.split('\n').map((l) => l.trim()).filter(Boolean);
    const found = [];
    // Muster 1: Wochenprogramm – "Montag, 9.11." gefolgt von "18:00 | Titel"
    let cur = null;
    for (const line of lines) {
      const head = line.match(/^(?:[A-Za-zÄÖÜäöü]+,?\s+)?(\d{1,2})\.(\d{1,2})\.(\d{2,4})?\s*(?:(\d{1,2})[:.](\d{2})\s*(?:Uhr)?\s*\|\s*(.+))?$/);
      if (head) {
        cur = [head[1], head[2], head[3]];
        if (head[6]) found.push({ start: mkDate(cur[0], cur[1], cur[2], +head[4], +head[5]), title: head[6], multi: true });
        continue;
      }
      const item = line.match(/^(\d{1,2})[:.](\d{2})\s*(?:Uhr)?\s*\|\s*(.+)$/);
      if (item && cur) found.push({ start: mkDate(cur[0], cur[1], cur[2], +item[1], +item[2]), title: item[3], multi: true });
    }
    // Muster 2: ein Termin pro Post ("📅 19.11.2026 ⏰ 17:30 - 19:30", "📆 26.11.2026 18-20 Uhr", "Am Freitag, 27. November … um 22 Uhr")
    if (!found.length) {
      const text = lines.join('\n');
      let m = text.match(/(?:📅|📆|🗓)\s*(\d{1,2})\.(\d{1,2})\.(\d{2,4})?/u) || text.match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2}(?!\d))?/);
      let d, mo, y, idx;
      if (m) { [, d, mo, y] = m; idx = m.index + m[0].length; }
      else if ((m = text.match(new RegExp(`\\b(\\d{1,2})\\.\\s*(${MON_RE})\\b(?:\\s+(20\\d\\d))?`, 'i')))) { d = m[1]; mo = MONTHS[m[2].toLowerCase()]; y = m[3]; idx = m.index + m[0].length; }
      if (d) {
        const after = text.slice(idx, idx + 60);
        let h = null, mi = 0, endTs = null, tm;
        if ((tm = after.match(/(\d{1,2})[:.](\d{2})(?:\s*[-–]\s*(\d{1,2})[:.](\d{2}))?/))) {
          h = +tm[1]; mi = +tm[2]; if (tm[3]) endTs = mkDate(d, mo, y, +tm[3], +tm[4]);
        } else if ((tm = after.match(/\b(\d{1,2})\s*(?:[-–]\s*(\d{1,2}))?\s*Uhr/))) {
          h = +tm[1]; if (tm[2]) endTs = mkDate(d, mo, y, +tm[2], 0);
        } else if ((tm = text.match(/\bum\s+(\d{1,2})(?:[:.](\d{2}))?\s*Uhr/i))) {
          h = +tm[1]; mi = +(tm[2] || 0);
        }
        if (h !== null && h > 23) h = null;
        let title = lines[0].split(/📅|📆/u)[0];
        if (/lädt ein:?$|^diese woche|^save the date/i.test(stripEmoji(title)) && lines[1]) title = lines[1];
        found.push({ start: mkDate(d, mo, y, h, mi), end: endTs, noTime: h === null, title });
      }
    }
    const pin = post.text.match(/📌\s*([^🗺🔗👉#\n]+?)(?=\s+(?:[\w.-]+\.(?:de|org|com|net)\b|Bonn\.jetzt)|\s*[🗺🔗👉#\n]|$)/u);
    const addr = post.text.match(/\(([^()]*\d{5}\s*Bonn)\)/);
    for (const f of found) {
      const title = stripEmoji(f.title).replace(/\s*https?:\/\/\S+/g, '').slice(0, 150);
      if (!title || title.length < 3) continue;
      if ((f.end || f.start + 3 * 3600000) < win.start || f.start > win.end || f.start < post.ts - DAY) continue;
      const ev = {
        source: `Telegram · ${post.channel}`, title, url: post.url, start: f.start, end: f.end || null, allDay: !!f.noTime, noTime: !!f.noTime,
        location: (pin ? stripEmoji(pin[1]) : addr ? addr[1] : ch.defaultLocation || ''), desc: f.multi ? '' : post.text.slice(0, 600), tags: ['Telegram', 'Datum auto-erkannt'], fromTelegram: true,
      };
      ev.topics = classify(ev);
      if (ch.left && !ev.topics.includes('Links & Alternativ')) ev.topics.push('Links & Alternativ');
      if (/konzert|concert|live.?musik|\bchor\b/i.test(title) && !MUSIC_NOISE.test(title)) tagMusic(ev, '', 'Pop & Rock');
      else ev.topics = ev.topics.filter((t) => t !== 'Konzerte & Musik');
      out.push(ev);
    }
  }
  return out;
}

// ---------- Aktualisierung ----------
const SOURCES = [
  ['Theater Bonn', srcTheaterBonn], ['Stadt Bonn', srcBonnDe], ['Uni Bonn', srcUniBonn],
  ['Philosophie Uni Bonn', (w, p) => srcPloneList(w, p, { url: 'https://www.philosophie.uni-bonn.de/startseite-kollektion-veranstaltungen', source: 'Philosophie Uni Bonn', topics: ['Philosophie', 'Wissenschaft'], tags: ['Vortrag'] })],
  ['Ethik Uni Bonn', (w, p) => srcPloneList(w, p, { url: 'https://www.etf.uni-bonn.de/de/fakultaet/systematische-theologie/systematische-theologie-und-ethik/veranstaltungen/veranstaltungen', source: 'Sozialethik Uni Bonn', topics: ['Philosophie', 'Wissenschaft'], tags: ['Ethik'] })],
  ['IMPULSE Uni Bonn', srcImpulse],
  ['CST Uni Bonn', srcCst],
  ['Links-Grüne Liste', srcLgl], ['SDS-Bildungsreihe', srcSdsReihe],
  ['Flying High', srcFlyingHigh], ['Harmonie Bonn', srcHarmonie], ['Datenburg', async (w) => srcRecurring(w)],
];
const state = { running: false, progress: {}, errors: {}, startedAt: null, previewV: 0 };
let preview = null; // Zwischenstand während einer Aktualisierung (nicht in state, damit /api/status klein bleibt)
const TIMEOUT = Symbol('timeout');

// Quellen-Ergebnisse zu einer Terminliste zusammenführen (arbeitet auf Kopien, damit es auch für Zwischenstände taugt)
function build(input, prev, win, now) {
  const results = JSON.parse(JSON.stringify(input));
  const seen = new Set();
  const events = [];
  // Erstsichtung merken, um neu hinzugekommene Termine zu markieren (Bestand ohne Angabe gilt als alt = 0)
  const prevSeen = new Map();
  for (const e of prev.events) { prevSeen.set(e.id, e.firstSeen || 0); prevSeen.set(`${e.url}|${e.title}`, e.firstSeen || 0); }
  const firstRun = !prev.events.length;
  // Telegram zeigt nur die letzten ~20 Posts je Kanal: herausgerutschte Posts (max. 30 Tage alt) behalten
  const postUrls = new Set(results.__posts.map((p) => p.url));
  for (const p of prev.posts || []) if (!postUrls.has(p.url) && now - p.ts <= 30 * DAY) { results.__posts.push(p); postUrls.add(p.url); }
  results.__posts.sort((a, b) => b.ts - a.ts);
  results.Telegram = telegramEvents(results.__posts, win);
  const names = [...SOURCES.map(([n]) => n), 'Telegram']; // Telegram zuletzt: Dubletten anderer Quellen haben Vorrang
  for (const name of names) results[name] = collapse(results[name] || []);
  const evKey = (ev) => `${ev.title.toLowerCase().replace(/\W+/g, '')}|${Math.round(ev.start / 600000)}`;
  const isSold = (ev) => ev.soldOut || /ausverkauft|sold.?out/i.test(ev.title);
  // Ausverkauftes vorab aus allen Quellen sammeln, damit auch Kopien in anderen Quellen verschwinden
  const soldKeys = new Set(names.flatMap((n) => (results[n] || []).filter(isSold).map(evKey)));
  for (const name of names) for (const ev of results[name] || []) {
    ev.sourceKey = name;
    if (ev.topics.includes('Konzerte & Musik')) {
      const concertTitle = /konzert|concert/i.test(ev.title) && !MUSIC_NOISE.test(ev.title);
      if (!ev.genres && !concertTitle) { ev.topics = ev.topics.filter((t) => t !== 'Konzerte & Musik'); if (!ev.topics.includes('Kultur & Literatur')) ev.topics.push('Kultur & Literatur'); }
    }
    if (ev.topics.includes('Konzerte & Musik')) {
      const old = new Set(ev.genres || []);
      ev.genres = musicGenres([ev.title, ev.location, (ev.desc || '').slice(0, 300)].join(' '), ev.genres?.includes('Pop & Rock') ? 'Pop & Rock' : undefined);
      ev.tags = [...ev.genres, ...(ev.tags || []).filter((t) => !old.has(t))];
    }
    // Brettspiel-/Spieleabende: eigenes Thema
    if (GAME_RE.test(ev.title) && !GAME_NOISE.test(ev.title) && !kidsAge(ev.title)) {
      ev.topics = [...new Set([...ev.topics.filter((t) => t !== 'Konzerte & Musik'), GAMES])];
    }
    // Vorträge / Podien / Diskussionen: eigenes Thema
    if (isTalk(ev) && !ev.topics.includes('Konzerte & Musik') && !ev.topics.includes(PLAY)) {
      if (!ev.topics.includes(TALK)) ev.topics.push(TALK);
    }
    // neutrales Merkmal für Profile: Service-, Kinder- und interne Angebote (zählen nur bei passenden Interessen)
    ev.noise = !!(ev.kidsOnly || NOISE.test(ev.title) || kidsAge(ev.title));
    const key = evKey(ev);
    if (seen.has(key)) continue; seen.add(key);
    // Ausverkauftes ausblenden (Schlüssel bleibt gemerkt, damit Kopien aus anderen Quellen nicht nachrücken)
    if (soldKeys.has(key)) continue;
    ev.ongoing = ev.ongoing || !!(ev.end && ev.end - ev.start > 2 * DAY);
    // eindeutige Kennung: Prüfsumme über Link, Startzeit und Titel
    ev.id = sha1(`${ev.url}|${ev.start}|${ev.title}`).slice(0, 16);
    ev.firstSeen = prevSeen.get(ev.id) ?? prevSeen.get(`${ev.url}|${ev.title}`) ?? (firstRun ? 0 : now);
    events.push(ev);
  }
  events.sort((a, b) => a.start - b.start);
  return { events, posts: results.__posts };
}

async function refresh() {
  if (state.running) return;
  Object.assign(state, { running: true, progress: {}, errors: {}, startedAt: Date.now() });
  aborted = false; preview = null;
  const prev = env.load('events', { events: [], posts: [] });
  const now = Date.now();
  const win = { start: berlinMidnight(now), end: berlinMidnight(now) + (config.daysAhead || 21) * DAY };
  const results = {}, live = {};
  // ältere Termine einer Quelle ergänzen, die (noch) nicht neu geladen wurden
  const withOld = (name, list) => {
    const have = new Set(list.map((e) => e.url));
    return [...list, ...prev.events.filter((ev) => ev.sourceKey === name && !have.has(ev.url) && (ev.end || ev.start) >= win.start)];
  };
  // Zeitlimit: danach zählt, was bis dahin da ist; laufende Abrufe werden beendet
  let timer;
  const timeout = new Promise((ok) => { timer = setTimeout(() => { aborted = true; ok(TIMEOUT); }, (config.refreshTimeoutSec || 90) * 1000); });
  // Vorschau alle 3 s: fertige Quellen neu, laufende mit Zwischenstand + altem Bestand
  const makePreview = () => {
    try {
      const r = {};
      for (const [name] of SOURCES) r[name] = results[name] || withOld(name, live[name] || []);
      r.__posts = results.__posts || prev.posts || [];
      preview = { updated: prev.updated || now, window: win, ...build(r, prev, win, now), partial: true };
      state.previewV++;
    } catch (e) { console.log('preview', e); }
  };
  const ticker = setInterval(makePreview, 3000);
  await Promise.all([
    ...SOURCES.map(async ([name, fn]) => {
      const progress = (msg) => { state.progress[name] = msg; };
      try {
        const r = await Promise.race([fn(win, progress, (arr) => { live[name] = arr; }), timeout]);
        if (r === TIMEOUT) {
          results[name] = withOld(name, live[name] || []);
          state.errors[name] = 'Zeitlimit erreicht – ältere Daten ergänzt';
          state.progress[name] = '⏱ abgebrochen';
          return;
        }
        results[name] = r;
        if (r.partial) {
          results[name] = withOld(name, r);
          state.errors[name] = r.note || 'teilweise nicht erreichbar – ältere Daten ergänzt';
        }
        state.progress[name] = `✓ ${results[name].length}`;
      }
      catch (e) {
        state.errors[name] = String(e.message || e);
        state.progress[name] = '✗ Fehler';
        results[name] = withOld(name, []);
      }
    }),
    (async () => {
      try {
        const r = await Promise.race([srcTelegram(win, (m) => { state.progress.Telegram = m; }), timeout]);
        if (r === TIMEOUT) { state.errors.Telegram = 'Zeitlimit erreicht'; state.progress.Telegram = '⏱ abgebrochen'; results.__posts = prev.posts || []; }
        else { results.__posts = r; state.progress.Telegram = `✓ ${r.length}`; }
      }
      catch (e) { state.errors.Telegram = String(e.message || e); state.progress.Telegram = '✗ Fehler'; results.__posts = prev.posts || []; }
    })(),
  ]);
  clearTimeout(timer); clearInterval(ticker);
  const { events, posts } = build(results, prev, win, now);
  // Favoriten-Kopien mit frischen Daten aktualisieren
  const favs = loadFavorites(); let favChanged = false;
  const byId = new Map(events.map((ev) => [ev.id, ev]));
  for (const [id, f] of Object.entries(favs)) {
    // geänderte Kennung (Titel oder Zeit wurde in der Quelle korrigiert): Favorit auf den neuen Termin umhängen
    const ev = byId.get(id) || events.find((e) => !favs[e.id] && e.url === f.url && (e.title === f.title || e.start === f.start));
    if (!ev) continue;
    if (ev.id !== id) delete favs[id];
    favs[ev.id] = { ...ev, favAt: f.favAt }; favChanged = true;
  }
  if (favChanged) env.save('favorites', favs);
  const data = { updated: Date.now(), window: win, events, posts, errors: state.errors };
  env.save('events', data);
  env.save('ics-cache', icsCache); // auch nach Zeitlimit sichern, sonst beginnt der nächste Lauf von vorn
  preview = null;
  state.running = false;
  console.log(new Date().toISOString(), 'refresh done', events.length, 'events', JSON.stringify(state.errors));
}


// ---------- Kalender-Export ----------
function findEvent(id) {
  const d = env.load('events', { events: [] });
  return d.events.find((e) => e.id === id) || loadFavorites()[id];
}
// ---------- Favoriten (Kopie des Termins, damit er auch nach Wegfall in der Quelle erhalten bleibt) ----------
function loadFavorites() {
  const favs = env.load('favorites', {});
  const cutoff = Date.now() - DAY;
  let changed = false;
  for (const [id, ev] of Object.entries(favs)) if ((ev.end || ev.start) < cutoff) { delete favs[id]; changed = true; }
  if (changed) env.save('favorites', favs);
  return favs;
}
function evTimes(ev) {
  if (ev.allDay || ev.noTime) {
    const p = berlinParts(ev.start), q = berlinParts(ev.end || ev.start);
    return { allDay: true, startDay: Date.UTC(p.y, p.mo - 1, p.d), endDay: Date.UTC(q.y, q.mo - 1, q.d) + DAY };
  }
  return { allDay: false, start: ev.start, end: ev.end && ev.end > ev.start && ev.end - ev.start < 2 * DAY ? ev.end : ev.start + 2 * 3600000 };
}
function evDescription(ev) {
  return [ev.desc, ev.noTime ? 'Uhrzeit siehe Link.' : '', `Quelle: ${ev.source}`, ev.url].filter(Boolean).join('\n\n');
}
function whenText(ev) {
  const p = berlinParts(ev.start);
  const days = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const date = `${days[p.wd]} ${p.d}.${p.mo}.`;
  return ev.allDay || ev.noTime ? date : `${date}, ${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')} Uhr`;
}

// ---------- Erinnerungen: wann für welchen Favoriten benachrichtigt wird ----------
// Liefert [{ tag, at, title, text, url }]: 1 Tag und 2 Std. vorher; ganztägig bzw. ohne Uhrzeit am Vortag um 9 Uhr.
function reminderPlan(favs) {
  const out = [];
  for (const [id, ev] of Object.entries(favs)) {
    const vague = ev.allDay || ev.noTime;
    const start = vague ? ev.start - 15 * 3600000 + DAY : ev.start;
    const stages = vague ? [['1d', DAY, 'Morgen']] : [['1d', DAY, 'Morgen'], ['2h', 2 * 3600000, 'In 2 Stunden']];
    for (const [key, lead, label] of stages) {
      out.push({
        tag: `${id}:${key}`, at: start - lead, until: vague ? ev.start + DAY : ev.start,
        // für „morgen“ zu spät, wenn schon die 2-Std.-Erinnerung fällig ist
        lateAfter: key === '1d' && !vague ? start - 2 * 3600000 : Infinity,
        title: `${label}: ${ev.title}`.slice(0, 120), text: [whenText(ev), ev.location].filter(Boolean).join(' · '), url: ev.url,
      });
    }
  }
  return out;
}

return {
  state, refresh, getPreview: () => preview, SOURCES, telegramEvents, findEvent, loadFavorites, evTimes, evDescription, whenText, reminderPlan,
  berlinParts, berlinMidnight, DAY,
};
}

createCore.sha1 = sha1;
if (typeof module === 'object' && module.exports) module.exports = createCore;
else root.createCore = createCore;
})(typeof self !== 'undefined' ? self : this);
