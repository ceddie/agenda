// Gancio (freier Veranstaltungskalender, API /api/events)
'use strict';
module.exports = ({ get, decodeEntities, classify, tagMusic, MUSIC_NOISE }) => async (win, progress, q) => {
  progress('lade');
  const basis = q.url.replace(/\/+$/, '');
  const j = JSON.parse(await get(`${basis}/api/events?start=${Math.floor(win.start / 1000)}&end=${Math.floor(win.end / 1000)}&show_recurrent=true`));
  return j.map((e) => {
    const ev = {
      source: q.anzeige || q.name, title: decodeEntities(e.title).trim(), url: `${basis}/event/${e.slug || e.id}`,
      start: e.start_datetime * 1000, end: e.end_datetime ? e.end_datetime * 1000 : null, allDay: false,
      location: [e.place?.name, (e.place?.address || '').split(',').slice(0, 2).join(',').trim()].filter((x, i, arr) => x && (i === 0 || !arr[0].includes(x))).join(', '), desc: '',
      tags: [...(e.tags || []).filter((t) => !/kalender/i.test(t)).slice(0, 5), ...(q.tags || [])],
      image: e.media?.[0]?.url ? `${basis}/media/thumb/${e.media[0].url}` : '',
    };
    ev.topics = [...new Set([...classify(ev), ...(q.themen || [])])];
    if (/konzert|concert|live|\bchor|band/i.test(ev.tags.join(' ')) || (ev.topics.includes('Konzerte & Musik') && !MUSIC_NOISE.test(ev.title))) tagMusic(ev, '', q.musikrichtung);
    else ev.topics = ev.topics.filter((t) => t !== 'Konzerte & Musik');
    return ev;
  });
};
