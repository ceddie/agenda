// Webseiten mit schema.org-Terminen (JSON-LD „Event“), wie sie viele Theater, Museen und Ticketseiten einbetten
'use strict';
module.exports = ({ get, decodeEntities, stripTags, berlinToUtc, einordnen, DAY }) => async (win, progress, q) => {
  progress('lade');
  const html = await get(q.url), gefunden = [];
  const suche = (x, tiefe = 0) => {
    if (!x || typeof x !== 'object' || tiefe > 8) return;
    if (Array.isArray(x)) { for (const y of x) suche(y, tiefe + 1); return; }
    if ([].concat(x['@type'] || []).some((t) => /(Event|Festival)$/.test(t)) && x.startDate) gefunden.push(x);
    else for (const y of Object.values(x)) suche(y, tiefe + 1);
  };
  for (const [, roh] of html.matchAll(/<script[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) { try { suche(JSON.parse(roh)); } catch {} }
  const zeit = (s) => {
    const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/);
    if (!m) return null;
    if (m[6]) return { ts: Date.parse(String(s).replace(/([+-]\d{2})(\d{2})$/, '$1:$2')), tag: false };
    return { ts: berlinToUtc(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0)), tag: !m[4] };
  };
  const text = (x) => stripTags(decodeEntities(String(x || ''))).replace(/\s+/g, ' ').trim();
  const out = [];
  for (const e of gefunden) {
    const s = zeit(e.startDate), en = zeit(e.endDate);
    if (!s || /Cancelled|Postponed/.test(e.eventStatus || '')) continue;
    const end = en ? (en.tag ? en.ts + DAY - 60000 : en.ts) : null;
    if ((end || s.ts + (s.tag ? DAY : 3 * 3600000)) < win.start || s.ts > win.end) continue;
    const ort = [].concat(e.location || [])[0], adr = ort && ort.address;
    let url; try { url = new URL(e.url || '', q.url).href; } catch { url = q.url; }
    out.push(einordnen({
      source: q.anzeige || q.name, title: text(e.name), url, start: s.ts, end: end && end > s.ts && !(s.tag && end - s.ts < DAY) ? end : null, allDay: s.tag,
      location: (typeof ort === 'string' ? text(ort) : [ort?.name, typeof adr === 'string' ? adr : [adr?.streetAddress, adr?.addressLocality].filter(Boolean).join(', ')].map(text).filter(Boolean).join(', ')) || q.ort || '',
      desc: text(e.description).slice(0, 600), tags: [...(q.tags || [])],
    }, q));
  }
  return out;
};
