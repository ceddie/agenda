// WordPress-Plugin „The Events Calendar“ (REST-API /wp-json/tribe/events/v1/events)
'use strict';
module.exports = ({ get, decodeEntities, stripTags, berlinParts, berlinToUtc, classify, tagMusic, einordnen }) => async (win, progress, q) => {
  const p2 = (n) => String(n).padStart(2, '0');
  const day = (ts) => { const p = berlinParts(ts); return `${p.y}-${p2(p.mo)}-${p2(p.d)}`; };
  const zeit = (s) => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/); return m ? berlinToUtc(+m[1], +m[2], +m[3], +m[4], +m[5]) : null; };
  const proSeite = q.pro_seite || 50;
  const basis = `${q.url.replace(/\/+$/, '')}/wp-json/tribe/events/v1/events?per_page=${proSeite}&start_date=${day(win.start)}&end_date=${day(win.end)}`;
  const out = [];
  for (let seite = 1, seiten = 1; seite <= seiten && seite <= 20; seite++) {
    progress(`Seite ${seite}`);
    const j = JSON.parse(await get(seite === 1 ? basis : `${basis}&page=${seite}`));
    seiten = j.total_pages || 1;
    for (const e of j.events || []) {
      const start = zeit(e.start_date);
      if (start == null) continue;
      const text = q.beschreibung === 'auszug' ? decodeEntities(e.excerpt || e.description || '') : e.description || '';
      const ev = {
        source: q.anzeige || q.name, title: decodeEntities(e.title || '').replace(/\s*AUSVERKAUFT\s*!?/i, '').trim(), url: e.url,
        start, end: q.ende === false ? null : zeit(e.end_date), allDay: !!e.all_day,
        location: [e.venue?.venue, e.venue?.address].filter(Boolean).join(', ') || q.ort || '',
        desc: stripTags(text).slice(0, 600), image: e.image?.url || '', tags: [...(q.tags || [])],
        soldOut: /ausverkauft|sold.?out/i.test(e.title || ''),
      };
      if (q.konzert_kategorien) { // Konzerte erkennt die Quelle selbst über ihre Kategorien
        const cats = (e.categories || []).map((c) => String(c.name).toLowerCase());
        ev.topics = [...new Set([...classify(ev), ...(q.themen || [])])];
        if (cats.some((c) => q.konzert_kategorien.some((k) => c.includes(k.toLowerCase())))) tagMusic(ev, '', q.musikrichtung);
        else ev.topics = ev.topics.filter((t) => t !== 'Konzerte & Musik');
      } else einordnen(ev, q);
      out.push(ev);
    }
  }
  return out;
};
