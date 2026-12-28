// Daily fares for the Travel page, from Google Flights through SerpApi (free plan: 250 searches a month).
// Runs inside "Update dashboard data" every 15 minutes, but only does work once a day after 5 am ET.
//
// One search covers every airline for one route and one pair of dates. Each day it checks spring break for
// every route, plus one June departure date per route (the one checked longest ago), and shows the cheapest
// June date seen in that rotation. The very first run checks every date. It paces itself to the searches left
// before the plan renews. A failed search keeps the old price and is tried again on the next run.
//
//   SERPAPI_KEY=... node scripts/fares.mjs [--file docs/travel-fares.json]
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { updateMexicoEvents } from './mexico-events.mjs';

const API = process.env.SERPAPI_BASE || 'https://serpapi.com';
const KEY = process.env.SERPAPI_KEY || '';
const FILE = process.argv.includes('--file') ? process.argv[process.argv.indexOf('--file') + 1] : 'docs/travel-fares.json';
const NOW = process.env.FARES_NOW ? new Date(process.env.FARES_NOW) : new Date();
const START_HOUR = 5, MAX_FAILS_A_DAY = 6, AT_ONCE = 4, STOP_AFTER = 5 * 60_000;
const NAMED = { asia: ['Korean Air', 'Delta'], mexico: ['Delta', 'Aeromexico'] };
const PARTNERS = ['Korean Air', 'Delta', 'Aeromexico'];
const JUNE = ['2027-05-23', '2027-05-27', '2027-05-31', '2027-06-01', '2027-06-04'];
const JUNE_DAYS = { asia: 13, mexico: 14 };
const RENAME = { Alaska: 'Alaska Airlines', 'Aeroméxico': 'Aeromexico' };

class OutOfSearches extends Error {}

const etParts = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d).map((p) => [p.type, p.value]));
function etStamp(d) {
  const p = etParts(d), local = `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
  const off = Math.round((Date.parse(local + 'Z') - Math.floor(d / 1000) * 1000) / 60000), a = Math.abs(off);
  return `${local}${off < 0 ? '-' : '+'}${String(a / 60 | 0).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}
const addDays = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const hm = (min) => (min > 0 ? `${min / 60 | 0}h ${String(min % 60).padStart(2, '0')}m` : '');
function clock(time) {
  const m = /(\d{1,2}):(\d\d)$/.exec(time || '');
  return m ? `${m[1] % 12 || 12}:${m[2]} ${m[1] < 12 ? 'AM' : 'PM'}` : '';
}

async function ask(path, params) {
  let res, body;
  try {
    res = await fetch(`${API}${path}?${new URLSearchParams({ ...params, api_key: KEY })}`, { signal: AbortSignal.timeout(90_000) });
    body = await res.json();
  } catch (e) {
    throw new Error(`no answer from SerpApi (${e.name})`); // never print the address: it holds the key
  }
  if (res.ok && (path === '/account.json' || body.search_metadata?.status === 'Success')) return body;
  const why = String(body.error || res.status).split(KEY).join('***');
  if (res.status === 429 || /run out of searches/i.test(why)) throw new OutOfSearches(why);
  throw new Error(`SerpApi said ${res.status}: ${why}`);
}

/** One search -> the flights that fit the rules, cheapest first. Google applies the stop and length limits to both directions. */
async function search(job) {
  const body = await ask('/search.json', { engine: 'google_flights', type: '1', departure_id: 'ATL', arrival_id: job.route.airports.join(','),
    outbound_date: job.out, return_date: job.ret, stops: '2', max_duration: String(job.hours * 60), travel_class: '1', adults: '1',
    sort_by: '2', currency: 'USD', gl: 'us', hl: 'en', deep_search: 'true', show_hidden: 'true' });
  return [...(body.best_flights || []), ...(body.other_flights || [])]
    .filter((f) => typeof f.price === 'number' && f.price > 0 && f.flights?.length >= 1 && f.flights.length <= 2 && f.total_duration <= job.hours * 60)
    .map((f) => {
      const legs = f.flights.map((l) => ({ ...l, airline: RENAME[l.airline] || l.airline }));
      const main = legs.reduce((a, b) => (b.duration > a.duration ? b : a));
      const names = [...new Set(legs.map((l) => l.airline))];
      const oneFamily = names.every((n) => PARTNERS.includes(n));
      return { price: Math.round(f.price), airline: oneFamily ? main.airline : names.join(' / '),
        soldBy: legs.map((l) => (l.ticket_also_sold_by || []).map((n) => RENAME[n] || n)).reduce((a, b) => a.filter((n) => b.includes(n))),
        stops: legs.length - 1, via: f.layovers?.[0]?.id || (legs.length > 1 ? legs[0].arrival_airport?.id : '') || '',
        depart: clock(legs[0].departure_airport?.time), minutes: f.total_duration, airport: legs.at(-1).arrival_airport?.id || '' };
    })
    .sort((a, b) => a.price - b.price || a.minutes - b.minutes);
}

/** The three rows the page shows: two named airlines and the cheapest other one. */
function pick(flights, named) {
  const row = (f, airline, note = '') => f && { airline, price: f.price, stops: f.stops, depart: f.depart, minutes: f.minutes,
    airport: f.airport, note: [f.via && `via ${f.via}`, note].filter(Boolean).join(' · ') };
  // A named airline's cheapest flight, whether it flies it or sells a seat on a partner's. On a tie, fewer stops, then its own.
  const own = (f, n) => f.airline === n;
  const cheapest = (n) => flights.filter((f) => own(f, n) || f.soldBy.includes(n))
    .sort((x, y) => x.price - y.price || x.stops - y.stops || own(y, n) - own(x, n) || x.minutes - y.minutes)[0];
  return [...named.map((n) => { const f = cheapest(n); return row(f, n, f && !own(f, n) ? `${f.airline} flight, codeshare` : '') || null; }),
    row(...(() => { const f = flights.find((x) => !named.includes(x.airline)); return [f, f?.airline]; })()) || null];
}

const data = JSON.parse(readFileSync(FILE, 'utf8'));
const p = etParts(NOW), today = `${p.year}-${p.month}-${p.day}`, stamp = etStamp(NOW);
const log = data.search_log ||= { note: 'Written by scripts/fares.mjs. One entry per route and departure date.', searches: {} };
const first = !Object.keys(log.searches).length;
function save() {
  writeFileSync(FILE + '.new', JSON.stringify(data, null, 1) + '\n');
  renameSync(FILE + '.new', FILE);
}

const jobs = [];
for (const w of data.windows) for (const route of data.routes) {
  const outs = w.id === 'june' ? JUNE : [w.start];
  for (const out of outs) {
    if (out <= today) continue; // that trip has left
    jobs.push({ id: `${route.id}|${out}`, route, win: w.id, out, hours: w.max_duration_each_way_hours,
      ret: w.id === 'june' ? addDays(out, JUNE_DAYS[route.view]) : w.end });
  }
}
const last = (j) => log.searches[j.id]?.at || '';
const doneToday = (j) => last(j).slice(0, 10) === today;

function dueToday() {
  const due = jobs.filter((j) => j.win !== 'june' && !doneToday(j)), june = [];
  for (const route of data.routes) {
    const mine = jobs.filter((j) => j.win === 'june' && j.route.id === route.id);
    const never = mine.filter((j) => !last(j));
    if (never.length) june.push(...never);
    else if (mine.length && !mine.some(doneToday)) june.push(mine.reduce((a, b) => (last(b) < last(a) ? b : a)));
  }
  // When there aren't enough searches for all four routes, the route checked longest ago goes first.
  const routeLast = (j) => jobs.filter((x) => x.win === 'june' && x.route === j.route).map(last).sort().at(-1) || '';
  return [...due, ...june.sort((a, b) => (last(a) ? 1 : 0) - (last(b) ? 1 : 0) || routeLast(a).localeCompare(routeLast(b)))];
}

async function main() {
  if (!KEY) return console.log('fares: no SERPAPI_KEY set, skipping');
  if (+p.hour < START_HOUR && !first) return console.log('fares: before 5 am ET');
  let due = dueToday();
  if (!due.length) return console.log('fares: done for today');
  if (log.fail_day === today && log.fails >= MAX_FAILS_A_DAY) return console.log('fares: too many failures today, trying again tomorrow');

  const acct = await ask('/account.json', {});
  const left = acct.plan_searches_left ?? acct.total_searches_left ?? 0;
  if (!first && acct.plan_renewal_date && due.length > 4) {
    const days = Math.max(1, Math.ceil((Date.parse(acct.plan_renewal_date) - Date.parse(today)) / 864e5));
    due = due.slice(0, Math.max(Math.min(4, left), Math.floor(left / days)));
  }
  due = due.slice(0, left);
  if (!due.length) return console.log(`fares: no searches left until ${acct.plan_renewal_date || 'the plan renews'}`);

  const known = new Set(Object.keys(log.searches)), ran = new Set(), queue = [...due], began = Date.now();
  let stop = null;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (queue.length && !stop && Date.now() - began < STOP_AFTER) { // GitHub ends this step at 8 minutes; save well before that
      const j = queue.shift();
      try {
        const flights = await search(j), old = log.searches[j.id];
        if (!flights.length && old?.rows?.some(Boolean) && !old.empty) {
          log.searches[j.id] = { ...old, at: stamp, empty: true }; // one odd empty answer: keep yesterday's until it happens twice
        } else {
          log.searches[j.id] = { at: stamp, out: j.out, ret: j.ret, rows: pick(flights, NAMED[j.route.view]) };
        }
        ran.add(j.id);
        console.log(`fares: ${j.id} ok, ${flights.length} flights, from ${flights[0]?.price ?? 'none'}`);
      } catch (e) {
        if (e instanceof OutOfSearches) stop = e;
        Object.assign(log, { fails: (log.fail_day === today ? log.fails : 0) + 1, fail_day: today });
        console.log(`::warning::fares: ${j.id} failed, keeping the old price: ${e.message}`);
      }
    }
  }));
  if (!ran.size) return save();

  const fares = [];
  for (const w of data.windows) for (const route of data.routes) {
    const before = data.fares.filter((f) => f.window === w.id && f.route === route.id);
    const mine = jobs.filter((j) => j.win === w.id && j.route.id === route.id && log.searches[j.id]?.rows);
    if (!mine.some((j) => ran.has(j.id))) { fares.push(...before); continue; }
    const named = NAMED[route.view], isNew = !mine.some((j) => known.has(j.id));
    [...named, null].forEach((name, k) => {
      const was = name ? before.find((f) => f.airline === name) : before.find((f) => !named.includes(f.airline));
      const best = mine.map((j) => ({ j, r: log.searches[j.id].rows[k] })).filter((x) => x.r).sort((a, b) => a.r.price - b.r.price)[0];
      const sameTrip = was && best && was.airline === best.r.airline && was.out_date === best.j.out && was.ret_date === best.j.ret && was.stops === best.r.stops;
      const low = typeof was?.low_price_usd === 'number' ? was.low_price_usd : null;
      const newLow = best && (low === null || best.r.price < low);
      fares.push({ route: route.id, window: w.id, airline: best?.r.airline || name || 'Other airlines', price_usd: best?.r.price ?? null,
        prev_price_usd: isNew ? null : was?.price_usd ?? null, // the first run measures differently from the old checks, so don't show a change
        stops: best?.r.stops ?? null, out_date: best?.j.out || was?.out_date || w.start, ret_date: best?.j.ret || was?.ret_date || w.end,
        out_depart: best?.r.depart || '', out_duration: best ? hm(best.r.minutes) : '', ret_duration: sameTrip ? was.ret_duration : '',
        airport: best?.r.airport || was?.airport || route.airports.join('/'),
        note: best ? best.r.note : `No fare ≤1 stop, ≤${w.max_duration_each_way_hours}h`,
        low_price_usd: newLow ? best.r.price : low, low_seen_at: newLow ? stamp : was?.low_seen_at ?? null });
    });
  }
  data.fares = fares;
  for (const [view, field] of [['asia', 'checked_at'], ['mexico', 'mexico_checked_at']]) {
    if (!jobs.some((j) => ran.has(j.id) && j.route.view === view)) continue;
    if (jobs.some((j) => j.route.view === view && j.win !== 'june' && !doneToday(j))) continue; // not fully checked yet
    if (view === 'asia' && data[field]?.slice(0, 10) !== today) data.previous_checked_at = data[field];
    data[field] = stamp;
  }
  log.searches_left = left - ran.size;
  log.renews = acct.plan_renewal_date || null;
  data.note = 'Google Flights prices, round trip, 1 adult, economy, at most 1 stop. Spring break is checked daily; each June departure date about once a week.';
  save();
  console.log(`fares: ${ran.size} of ${due.length} searches done, about ${log.searches_left} left until ${log.renews}`);
}

// A fares problem must never stop the rest of the board from updating.
await main().catch((e) => console.log(`::warning::fares: ${e.message}`));
if (KEY) await updateMexicoEvents(data, { ask, today, stamp }).then((did) => did && save()).catch((e) => console.log(`::warning::events: ${e.message}`));
