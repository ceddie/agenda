// Plone-Veranstaltungslisten (hCalendar-Markup mit dtstart/dtend, z. B. Institutsseiten von Hochschulen)
'use strict';
module.exports = ({ get, pick, stripTags, berlinParts, berlinToUtc, classify }) => {
async function plone(win, progress, { url, source, topics, tags }) {
  progress('lade');
  const h = await get(url);
  const out = [];
  for (const a of h.split(/<article[^>]*>/).slice(1)) {
    const body = a.slice(0, a.indexOf('</article>') > 0 ? a.indexOf('</article>') : 4000);
    const link = body.match(/<a[^>]*class="[^"]*(?:summary url|contenttype-unibonnevent)[^"]*"[^>]*>([\s\S]*?)<\/a>/) ||
                 body.match(/<a[^>]*href="[^"]+"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    const evUrl = pick(link[0], /href="([^"]+)"/);
    const title = stripTags(link[1]);
    const iso = pick(body, /class="dtstart" title="([^"]+)"/);
    const isoEnd = pick(body, /class="dtend" title="([^"]+)"/);
    const location = stripTags(pick(body, /class="location">([\s\S]*?)<\/span>/));
    const desc = stripTags(pick(body, /class="description">([\s\S]*?)<\/span>/) || pick(body, /<p class="me-3">([\s\S]*?)<\/p>/));
    let start = iso ? Date.parse(iso) : NaN;
    if (isNaN(start)) { const d = stripTags(pick(body, /class="datedisplay">([\s\S]*?)<\/span>/)).match(/(\d{2})\.(\d{2})\.(\d{4})/); if (!d) continue; start = berlinToUtc(+d[3], +d[2], +d[1]); }
    const end = isoEnd ? Date.parse(isoEnd) : null;
    const base = { source, url: evUrl, location, tags: [...tags] };
    const finish = (ev) => { ev.topics = [...new Set([...topics, ...classify(ev)])]; out.push(ev); };
    // Reihen wie "• 19.11.2026: Prof. X – „Titel“" in Einzeltermine aufteilen
    const subs = [...desc.matchAll(/(\d{1,2})\.(\d{1,2})\.(\d{4}):\s*([^•\n]+)/g)];
    if (subs.length) {
      const p = berlinParts(start);
      for (const [, d, m, y, txt] of subs) {
        const s = berlinToUtc(+y, +m, +d, p.h, p.mi);
        if (s < win.start - 3 * 3600000 || s > win.end) continue;
        finish({ ...base, title: `${title}: ${txt.trim()}`, start: s, end: null, allDay: p.h === 0 && p.mi === 0, desc: '' });
      }
    } else {
      if ((end || start + 3 * 3600000) < win.start || start > win.end) continue;
      const p = berlinParts(start);
      finish({ ...base, title, start, end, allDay: !iso || (p.h === 0 && p.mi === 0), desc: desc.slice(0, 600) });
    }
  }
  return out;
}

return (win, progress, q) => plone(win, progress, { url: q.url, source: q.anzeige || q.name, topics: q.themen || [], tags: q.tags || [] });
};
