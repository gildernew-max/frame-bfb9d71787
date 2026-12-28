// Local events for the Mexico page, from Google Events through SerpApi. One search per city, once a week
// (a failed city is tried again the next day). Called at the end of fares.mjs, which holds the key.
// Weekly regulars (markets, Sunday rides) live in docs/mexico.html; this adds one-off events.
export const CITIES = [
  { id: 'ajijic', q: 'events in Ajijic, Jalisco, Mexico', near: /ajijic|chapala|jocotepec|san juan cosal/i },
  { id: 'sma', q: 'events in San Miguel de Allende, Guanajuato, Mexico', near: /san miguel de allende/i },
  { id: 'cdmx', q: 'events in Mexico City, Mexico', near: /mexico city|ciudad de m[eé]xico|cdmx/i },
];
const EVERY_DAYS = 7, AHEAD_DAYS = 14, KEEP = 12, RESERVE = 15, DAY = 864e5;
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

/** "Jan 3" or "Jan 3, 2027" -> 2027-01-03. Without a year, the date nearest to today wins. */
export function eventDate(text, today) {
  const m = /\b([A-Z][a-z]{2})[a-z]*\.? (\d{1,2})\b(?:, (\d{4}))?/.exec(text || ''), mon = m ? MON.indexOf(m[1].toLowerCase()) : -1;
  if (mon < 0) return null;
  const now = Date.parse(today + 'T12:00:00Z'), at = (y) => Date.UTC(y, mon, +m[2], 12), y0 = +today.slice(0, 4);
  const best = m[3] ? at(+m[3]) : [y0 - 1, y0, y0 + 1].map(at).sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
  return day(best);
}
/** "Sat, Jan 2, 8:00 – 10:00 PM" -> "8 PM": the start, borrowing AM/PM from the end when only the end has it. */
export function startTime(when) {
  const w = String(when || '').replace(/[\u00a0\u2009\u202f]/g, ' ');
  const range = /\b(\d{1,2}(?::\d\d)?) ?([AP]M)? ?[–—-] ?(?:[A-Z][a-z]{2},? )?(?:[A-Z][a-z]{2} \d{1,2},? )?\d{1,2}(?::\d\d)? ?([AP]M)\b/i.exec(w);
  const one = /\b(\d{1,2}(?::\d\d)?) ?([AP]M)\b/i.exec(w), m = range ? [range[1], range[2] || range[3]] : one ? [one[1], one[2]] : null;
  return m ? `${m[0].replace(':00', '')} ${m[1].toUpperCase()}` : '';
}
export function cleanEvents(results, city, today) {
  const last = day(Date.parse(today + 'T12:00:00Z') + AHEAD_DAYS * DAY), seen = new Set(), out = [];
  for (const e of results || []) {
    const date = eventDate(e.date?.start_date, today) || eventDate(e.date?.when, today), title = String(e.title || '').trim();
    const address = [].concat(e.address || []).join(', '), key = title.toLowerCase().replace(/\W+/g, ' ') + date;
    if (!title || !date || date < today || date > last || seen.has(key) || !city.near.test(address + ' ' + (e.venue?.name || ''))) continue;
    seen.add(key);
    const time = startTime(e.date?.when);
    out.push({ date, title: title.slice(0, 90), time, place: String(e.venue?.name || address.split(',')[0] || '').slice(0, 60) });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date)).slice(0, KEEP);
}
export async function updateMexicoEvents(data, { ask, today, stamp, log = console.log }) {
  const box = data.mexico_events ||= { cities: {} };
  const due = CITIES.filter((c) => { const b = box.cities[c.id]; if (b?.tried === today) return false;
    return !b?.at || b.failed || Date.parse(today) - Date.parse(b.at.slice(0, 10)) >= EVERY_DAYS * DAY; });
  if (!due.length) return false;
  const acct = await ask('/account.json', {}), left = acct.plan_searches_left ?? acct.total_searches_left ?? 0;
  if (left < RESERVE) { log(`events: only ${left} searches left, waiting for the plan to renew`); return false; }
  for (const c of due) {
    const old = box.cities[c.id] || { items: [] };
    try {
      const body = await ask('/search.json', { engine: 'google_events', q: c.q });
      const items = cleanEvents(body.events_results, c, today);
      box.cities[c.id] = { at: stamp, tried: today, items };
      log(`events: ${c.id} ok, ${body.events_results?.length || 0} found, ${items.length} kept`);
    } catch (e) {
      box.cities[c.id] = { ...old, tried: today, failed: true };
      log(`::warning::events: ${c.id} failed, keeping the old list: ${e.message}`);
    }
  }
  return true;
}
