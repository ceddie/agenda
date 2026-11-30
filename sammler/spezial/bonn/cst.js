'use strict';
module.exports = {
  beschreibung: 'Center for Science and Thought, Uni Bonn',
  optionen: {},
  erstelle,
};

function erstelle({ get, pool, berlinToUtc, MON_RE, pageText, findTime, extractDates, classify }) {
// ---------- Quelle: Center for Science and Thought (CST) – Termine aus Fließtext erkennen ----------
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

return (win, progress, q, live) => srcCst(win, progress);
}
