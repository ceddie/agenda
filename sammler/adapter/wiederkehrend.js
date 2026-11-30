// Feste regelmäßige Termine, direkt in der Stadt-Datei eingetragen
'use strict';
const TAGE = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
module.exports = ({ berlinMidnight, berlinParts, berlinToUtc, classify, ISTHEMA, DAY }) => async (win, progress, q) => {
  const out = [];
  for (const r of q.termine || []) {
    const [h, mi] = r.zeit.split(':').map(Number);
    for (let t = berlinMidnight(win.start); t < win.end; t += DAY) {
      const p = berlinParts(t + 3 * 3600000);
      if (p.wd !== TAGE.indexOf(r.wochentag)) continue;
      if (r.regel === 'monatlich' && Math.ceil(p.d / 7) !== r.nummer) continue;
      const start = berlinToUtc(p.y, p.mo, p.d, h, mi);
      if (start < win.start - 3 * 3600000) continue;
      const ev = { source: q.anzeige || q.name, title: r.titel, url: r.url || q.url, start, end: null, allDay: false, location: r.ort || '', desc: r.hinweis || '', tags: [...(r.tags || []), 'regelmäßig'] };
      ev.topics = [...new Set([...classify(ev), ...(q.themen || []), ...(r.tags || []).filter(ISTHEMA)])];
      out.push(ev);
    }
  }
  return out;
};
