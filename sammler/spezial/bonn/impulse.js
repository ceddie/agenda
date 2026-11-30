'use strict';
module.exports = {
  beschreibung: 'IMPULSE, Uni Bonn',
  optionen: {},
  erstelle,
};

function erstelle({ DAY, get, decodeEntities, berlinToUtc, classify }) {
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

return (win, progress, q, live) => srcImpulse(win, progress);
}
