// RSS-Feeds mit Termindatum (ev:startdate oder xcal:dtstart). pubDate zählt nur mit „datum: pubDate“ – meist ist es das Datum der Meldung.
'use strict';
module.exports = ({ get, pick, decodeEntities, stripTags, icsDate, berlinToUtc, einordnen, DAY }) => async (win, progress, q) => {
  progress('lade');
  const zeit = (s) => {
    s = decodeEntities(s).trim();
    if (!s) return null;
    const i = icsDate(s); if (i) return i;
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/); // ohne Zeitzone = Ortszeit
    if (m) return { ts: berlinToUtc(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0)), dateOnly: !m[4] };
    const t = Date.parse(s); return isNaN(t) ? null : { ts: t, dateOnly: false };
  };
  const out = [];
  for (const [, it] of (await get(q.url)).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)) {
    const feld = (n) => pick(it, new RegExp(`<(?:${n})(?:\\s[^>]*)?>([\\s\\S]*?)</`));
    const s = zeit(feld('ev:startdate|xcal:dtstart') || (q.datum === 'pubDate' ? feld('pubDate') : ''));
    const e = zeit(feld('ev:enddate|xcal:dtend'));
    if (!s || (e ? e.ts : s.ts + (s.dateOnly ? DAY : 3 * 3600000)) < win.start || s.ts > win.end) continue;
    out.push(einordnen({
      source: q.anzeige || q.name, title: stripTags(decodeEntities(pick(it, /<title>([\s\S]*?)<\/title>/))), url: decodeEntities(pick(it, /<link>([\s\S]*?)<\/link>/)).trim() || q.website || q.url,
      start: s.ts, end: e && e.ts > s.ts ? e.ts : null, allDay: s.dateOnly, location: stripTags(decodeEntities(feld('ev:location|xcal:location'))) || q.ort || '',
      desc: stripTags(decodeEntities(pick(it, /<description>([\s\S]*?)<\/description>/))).slice(0, 600), tags: [...(q.tags || [])],
    }, q));
  }
  return out;
};
