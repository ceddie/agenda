'use strict';
module.exports = {
  beschreibung: 'Bildungsreihe Die Linke.SDS',
  optionen: { hinweis: { type: 'string', maxLength: 200 } },
  erstelle,
};

function erstelle({ get, berlinToUtc, pageText, classify }) {
// ---------- Quelle: Die Linke.SDS – bundesweite Bildungsreihe (Zoom + lokale Gruppen) ----------
async function srcSdsReihe(win, progress, q) {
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
      desc: `${sp && !/angefragt/i.test(sp[2]) ? 'Referent*in: ' + sp[2] + '. ' : ''}Vortrag live per Zoom, Diskussion idealerweise vor Ort.${q.optionen?.hinweis ? ' ' + q.optionen.hinweis : ''}`,
      tags: ['Hochschulgruppe', 'Bildungsreihe'],
    };
    ev.topics = [...new Set([...classify(ev), 'Politik & Gesellschaft', 'Links & Alternativ'])];
    out.push(ev);
  }
  return out;
}

return (win, progress, q, live) => srcSdsReihe(win, progress, q);
}
