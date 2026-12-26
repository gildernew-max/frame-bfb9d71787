#!/usr/bin/env node
// Usage: node scripts/update.mjs [--force] [--out docs/data.json]
// Reads the previous data.json, fetches whatever is due, merges, writes it back.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { runFetch } from './fetcher.mjs';
import { updateMexicoHomes } from './mexico-homes.mjs';

const args = process.argv.slice(2);
const outPath = args.includes('--out') ? args[args.indexOf('--out') + 1] : 'docs/data.json';
let prev = {};
try { prev = JSON.parse(await readFile(outPath, 'utf8')); } catch { /* first run */ }
const env = { ...process.env };
if (!env.FINNHUB_KEY && env.FINNHUB_KEY_FILE) {
  try { env.FINNHUB_KEY = (await readFile(env.FINNHUB_KEY_FILE, 'utf8')).trim(); } catch { /* key pending */ }
}
const next = await runFetch(prev, env, { force: args.includes('--force') });
// Mexico tab homes: once a day, and never allowed to break the rest of the dashboard.
if (prev.mexicoHomes && !next.mexicoHomes) next.mexicoHomes = prev.mexicoHomes;
try {
  const homes = await updateMexicoHomes(prev.mexicoHomes, { force: args.includes('--force') });
  if (homes) {
    next.mexicoHomes = homes; next.lastRun.ran.push('mexicoHomes');
    for (const [k, c] of Object.entries(homes.cities)) console.log(`mexico homes ${k}: ${c.scanned ?? 0} read, ${c.matches ?? 0} match, checked ${c.checked}${c.lastError ? ' FAILED ' + c.lastError : ''}`);
  }
} catch (e) { console.log('mexico homes: ' + e.message); }
if (next.lastRun.ran.length || !prev.version) {
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(next, null, 1) + '\n');
} else console.log('nothing due; data.json left unchanged');
const s = k => next[k]?.lastError ? `FAILED (${next[k].lastError})` : (next[k]?.asOf ? `ok as of ${next[k].asOf}` : 'none');
console.log(`ran: ${next.lastRun.ran.join(', ') || 'nothing due'}`);
for (const k of ['weather', 'alerts', 'sectors', 'nfl', 'nflScoreboard', 'cfbScoreboard', 'news', 'stockNews', 'worldNews', 'world', 'movers', 'stocks']) console.log(`${k}: ${s(k)}${next[k]?.status ? ' [' + next[k].status + ']' : ''}`);
if (next.lastRun.ran.includes('news')) console.log(`news stories: ${next.news?.items?.length || 0} (feeds: ${(next.news?.feeds || []).join(', ')}${next.news?.feedErrors?.length ? '; failed: ' + next.news.feedErrors.join('; ') : ''})`);
if (next.lastRun.ran.includes('worldNews')) console.log(`world stories: ${next.worldNews?.items?.length || 0} (feeds: ${(next.worldNews?.feeds || []).join(', ')}${next.worldNews?.feedErrors?.length ? '; failed: ' + next.worldNews.feedErrors.join('; ') : ''})`);
if (next.lastRun.ran.includes('stockNews')) {
  for (const [k, t] of Object.entries(next.stockNews?.tickers || {})) {
    const per = Object.entries(t.fetched || {}).map(([src, n]) => `${src} ${n}`).join(', ');
    console.log(`stock stories ${k}: ${t.items?.length || 0} kept (relevant fetched: ${per || 'none'})${t.errors?.length ? ' errors: ' + t.errors.join('; ') : ''}`);
  }
}
