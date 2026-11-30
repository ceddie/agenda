// Agenda – Kern: Quellen abrufen, Termine erkennen, klassifizieren, Favoriten.
// Läuft unverändert in Node (server.js, Termux) und im WebView der Android-App (ohne Server).
// Alles Umgebungsabhängige kommt über `env`:
//   env.config                 Inhalt der Stadt-Datei staedte/<kennung>.yml (im Browser leer)
//   env.quelle(q, helfer)      Adapter für eine Quelle: async (win, progress, q, live) => Termine
//   env.adapter(typ, helfer)   allgemeiner Adapter nach Typ – damit Spezial-Module darauf aufbauen können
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
const config = env.config || {}; // Inhalt von staedte/<kennung>.yml (im Browser leer)
const quellen = config.quellen || [];
const kanaele = quellen.filter((q) => q.typ === 'telegram').flatMap((q) => q.kanaele || []);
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
// Clubs und Spielstätten der Stadt, deren Konzerte ohne erkennbare Richtung als Pop & Rock gelten (Stadt-Datei: musik_clubs)
const reEsc = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const CLUBS = new RegExp([...(config.musik_clubs || []).map((c) => (c.length <= 3 ? `\\b${reEsc(c)}\\b` : reEsc(c))), 'club'].join('|'), 'i');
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

// ---------- Formate lesen (RSS, iCal, Fließtext) – für Adapter und Spezial-Module ----------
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

// ---------- Telegram (öffentliche Kanäle über t.me/s/) ----------
async function srcTelegram(win, progress) {
  const posts = [];
  for (const ch of kanaele) {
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
      posts.push({ channelName: ch.name, channel: ch.anzeige || ch.name, url: `https://t.me/${post}`, ts, text: text.slice(0, 1500), image: photo });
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
const STADT_RE = reEsc(config.stadt || '');
const PIN_RE = new RegExp(`📌\\s*([^🗺🔗👉#\\n]+?)(?=\\s+(?:[\\w.-]+\\.(?:de|org|com|net)\\b|${STADT_RE}\\.jetzt)|\\s*[🗺🔗👉#\\n]|$)`, 'u');
const ADDR_RE = new RegExp(`\\(([^()]*\\d{5}\\s*${STADT_RE})\\)`);
function telegramEvents(posts, win) {
  const chCfg = Object.fromEntries(kanaele.map((c) => [c.name, c]));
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
    const pin = post.text.match(PIN_RE);
    const addr = post.text.match(ADDR_RE);
    for (const f of found) {
      const title = stripEmoji(f.title).replace(/\s*https?:\/\/\S+/g, '').slice(0, 150);
      if (!title || title.length < 3) continue;
      if ((f.end || f.start + 3 * 3600000) < win.start || f.start > win.end || f.start < post.ts - DAY) continue;
      const ev = {
        source: `Telegram · ${post.channel}`, title, url: post.url, start: f.start, end: f.end || null, allDay: !!f.noTime, noTime: !!f.noTime,
        location: (pin ? stripEmoji(pin[1]) : addr ? addr[1] : ch.ort || ''), desc: f.multi ? '' : post.text.slice(0, 600), tags: ['Telegram', 'Datum auto-erkannt'], fromTelegram: true,
      };
      ev.topics = classify(ev);
      for (const t of ch.themen || []) if (!ev.topics.includes(t)) ev.topics.push(t);
      if (/konzert|concert|live.?musik|\bchor\b/i.test(title) && !MUSIC_NOISE.test(title)) tagMusic(ev, '', 'Pop & Rock');
      else ev.topics = ev.topics.filter((t) => t !== 'Konzerte & Musik');
      out.push(ev);
    }
  }
  return out;
}

// ---------- Aktualisierung ----------
const icsCache = env.load('ics-cache', {});
const ISTHEMA = (t) => !!TOPICS[t] || [TALK, PLAY, GAMES, 'Links & Alternativ'].includes(t);
// Gemeinsamer Abschluss der allgemeinen Adapter: Themen und Musikrichtung bestimmen
function einordnen(ev, q) {
  ev.topics = [...new Set([...classify(ev), ...(q.themen || [])])];
  if (ev.topics.includes('Konzerte & Musik') && !MUSIC_NOISE.test(ev.title)) tagMusic(ev);
  else ev.topics = ev.topics.filter((t) => t !== 'Konzerte & Musik');
  return ev;
}
const helfer = {
  env, icsCache, DAY, sleep, get, pool, decodeEntities, stripTags, pick, berlinParts, berlinToUtc, berlinMidnight, fmtDE,
  parseRss, parseIcs, icsDate, MONTHS, MON_RE, pageText, findTime, extractDates,
  TOPICS, TALK, PLAY, PLAY_NOISE, MUSIC_NOISE, NOISE, kidsAge, classify, tagMusic, einordnen, ISTHEMA,
};
// Quellen aus der Stadt-Datei; env.quelle(q, helfer) liefert den passenden Adapter (siehe sammler/adapter/)
// Ein fehlerhafter Adapter betrifft nur seine eigene Quelle; fehlende Angaben werden ergänzt.
const speicherAlle = env.load('speicher', {});
const SOURCES = quellen.filter((q) => q.typ !== 'telegram').map((q) => [q.name, async (win, progress, live) => {
  const speicher = Object.hasOwn(speicherAlle, q.name) ? speicherAlle[q.name] : (speicherAlle[q.name] = {});
  const list = await env.quelle(q, { ...helfer, speicher, adapter: (typ) => env.adapter(typ, { ...helfer, speicher }) })(win, progress, q, live);
  if (!Array.isArray(list)) throw new Error('Quelle liefert keine Terminliste');
  for (const ev of list) {
    ev.source ??= q.anzeige || q.name; ev.title = String(ev.title ?? '').slice(0, 300); ev.location = String(ev.location ?? ''); ev.desc = String(ev.desc ?? '');
    ev.end ??= null; ev.allDay = !!ev.allDay; ev.tags = (ev.tags || []).map(String);
    if (!ev.topics) einordnen(ev, q);
  }
  return list;
}]);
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
    // Quellen sind fremde Eingaben: nur echte Weblinks und gültige Zeiten übernehmen
    if (!/^https?:\/\/[^\s<>"]+$/i.test(ev.url || '') || !Number.isFinite(ev.start) || !ev.title) continue;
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
  const win = { start: berlinMidnight(now), end: berlinMidnight(now) + (config.tage_voraus || 21) * DAY };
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
  env.save('speicher', speicherAlle);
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
