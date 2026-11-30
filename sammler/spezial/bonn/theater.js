'use strict';
module.exports = {
  beschreibung: 'Theater Bonn',
  optionen: {},
  erstelle,
};

function erstelle({ sleep, get, decodeEntities, stripTags, berlinParts, berlinToUtc, TALK, PLAY, PLAY_NOISE, classify, tagMusic }) {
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

return (win, progress, q, live) => srcTheaterBonn(win, progress);
}
