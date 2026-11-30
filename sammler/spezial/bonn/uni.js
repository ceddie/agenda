'use strict';
module.exports = {
  beschreibung: 'Universität Bonn',
  optionen: {},
  erstelle,
};

function erstelle({ get, stripTags, pick, berlinToUtc, classify }) {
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

return (win, progress, q, live) => srcUniBonn(win, progress);
}
