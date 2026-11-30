// iCal-Kalender (.ics) einschließlich Serienterminen, Ausnahmen und Zeitzonen
'use strict';
const ICAL = require('ical.js');
module.exports = ({ get, berlinToUtc, stripTags, einordnen, DAY }) => async (win, progress, q) => {
  progress('lade');
  const root = new ICAL.Component(ICAL.parse(await get(q.url)));
  const zonen = new Map(root.getAllSubcomponents('vtimezone').map((z) => [z.getFirstPropertyValue('tzid'), new ICAL.Timezone(z)]));
  // Uhrzeiten ohne mitgelieferte Zeitzone gelten als Ortszeit (Europe/Berlin)
  const ts = (t) => {
    if (t.isDate) return berlinToUtc(t.year, t.month, t.day);
    if (t.zone && t.zone.tzid === 'UTC') return t.toUnixTime() * 1000;
    const z = zonen.get(t.zone && t.zone.tzid !== 'floating' ? t.zone.tzid : t.timezone);
    if (!z) return berlinToUtc(t.year, t.month, t.day, t.hour, t.minute);
    const c = t.clone(); c.zone = z; return c.toUnixTime() * 1000;
  };
  const out = [];
  const add = (item, s, e) => {
    const start = ts(s), allDay = s.isDate;
    let end = e ? ts(e) : null;
    if (allDay && end) end = end - start > DAY * 1.5 ? end - 60000 : null; // DTEND ist bei ganztägigen Terminen der Folgetag
    if ((end || start + (allDay ? DAY : 3 * 3600000)) < win.start || start > win.end) return;
    if (String(item.component.getFirstPropertyValue('status') || '').toUpperCase() === 'CANCELLED') return;
    const url = String(item.component.getFirstPropertyValue('url') || '');
    out.push(einordnen({
      source: q.anzeige || q.name, title: String(item.summary || '').trim(), url: /^https?:\/\//i.test(url) ? url : q.website || q.url,
      start, end: end && end > start ? end : null, allDay, location: String(item.location || q.ort || '').replace(/\s*\n\s*/g, ', ').trim(),
      desc: stripTags(String(item.description || '')).slice(0, 600), tags: [...(q.tags || [])],
    }, q));
  };
  const items = root.getAllSubcomponents('vevent').filter((v) => v.hasProperty('dtstart')).map((v) => new ICAL.Event(v, { exceptions: [] }));
  const haupt = new Map();
  for (const i of items) if (!i.isRecurrenceException()) haupt.set(i.uid, i);
  for (const i of items) if (i.isRecurrenceException()) { if (haupt.get(i.uid)?.isRecurring()) haupt.get(i.uid).relateException(i); else add(i, i.startDate, i.endDate); }
  for (const i of items) {
    if (i.isRecurrenceException()) continue;
    if (!i.isRecurring()) { add(i, i.startDate, i.endDate); continue; }
    const it = i.iterator();
    for (let n = 0, t; n < 5000 && (t = it.next()); n++) {
      if (ts(t) > win.end) break;
      if (ts(t) < win.start - 40 * DAY) continue;
      const d = i.getOccurrenceDetails(t);
      add(d.item, d.startDate, d.endDate);
    }
  }
  return out;
};
