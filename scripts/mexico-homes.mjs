// Daily home listings for the Mexico tab: two current picks per city, from the public realtor pages.
// Sources: Chapala MLS (Raquet Club) and NOCNOK Inmuebles (San Miguel Centro, Colonia Juárez).
// Result goes into data.json as `mexicoHomes`. A city that fails keeps its last good picks.
export const RULES = {
  version: 3, // raise this after changing a rule: the next run then re-picks right away
  minUsd: 300000, maxUsd: 700000, // the range shown on the Mexico page
  perCity: 2,
  spares: 10, // further matches per city, for the page's New homes button
  sma: { list: '/categoria/casa-en-venta/guanajuato/san-miguel-de-allende/san-miguel-de-allende-centro', pages: 3, lat: 20.91394, lon: -100.74376, miles: 1, town: true, beds: 2, near: 0.02, m2: 100, minPerM2: 10000 },
  cdmx: { list: '/categoria/departamento-en-venta/ciudad-de-mexico/cuauhtemoc/juarez', pages: 5, lat: 19.42560, lon: -99.16440, miles: 0.45, beds: 2, near: 0.06, m2: 65, minPerM2: 25000 },
};
export const CHAPALA = 'https://chapalamls.net', NOCNOK = 'https://inmuebles.nocnok.com';
const UA = 'Mozilla/5.0 (compatible; DaybreakHome/1.0; personal daily check)';
const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function getText(url) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en,es;q=0.8' }, signal: AbortSignal.timeout(30000) });
      if (r.status === 404 || r.status === 410) return '';
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (e) { if (i >= 1) throw e; await sleep(4000); }
  }
}
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', sup2: '²', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', ndash: '–', mdash: '—', hellip: '…', bull: '•' };
export const text = h => String(h || '').replace(/<(br|\/p|\/li|\/div)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([a-z0-9]+);/gi, (m, n) => NAMED[n] ?? m).replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n\s*/g, '\n').trim();
const num = s => { const m = /[\d][\d,]*(\.\d+)?/.exec(String(s || '')); return m ? +m[0].replace(/,/g, '') : null; };
export function miles(a, b, c, d) {
  const r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(x));
}
const clip = (s, n) => s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, '') + '…';

/* ---- Chapala MLS ---- */
const OFF = /under contract|sale pending|\bsold\b(?! (fully |partially )?(furnished|turnkey|with|as))/i;
export function chapalaIndex(html) {
  return html.split(/<div class="row content_block/).slice(1).map(b => {
    const m = /href="https:\/\/chapalamls\.net(\/en\/properties\/residential\/[^"]*?-(\d{3,6}))"/.exec(b); if (!m) return null;
    const t = text(b), p = /(USD|MXN) \$ ?([\d,]+)/.exec(t);
    return { id: +m[2], path: m[1], raquet: /Raquet Club|Racquet Club/i.test(t), cosala: /San Juan Cosal/i.test(t), cur: p?.[1], price: p ? num(p[2]) : null, off: OFF.test(t) };
  }).filter(Boolean);
}
export function thermalPrivate(desc) {
  return desc.split(/[.!?\n]+/).some(s => /thermal|thermo|geotherm/i.test(s) && /pool|jacuzzi|spa\b|hot tub/i.test(s) &&
    !/club|member|communit|common|olympic|minute|near|close|balneario|hotel|resort/i.test(s));
}
export function chapalaDetail(html, path) {
  const t = text(html), f = {};
  const at = html.indexOf('class="detail-title"'); if (at < 0) return null;
  const head = html.slice(at, html.indexOf('osp-details-lower', at));
  const title = text(/class="detail-title">([\s\S]*?)<\/div>/.exec(html)?.[1]).replace(/^CAR\d+\s*-\s*/, '');
  const pr = /class="price_original">([\s\S]*?)<\/span>/.exec(html)?.[1], p = /(USD|MXN) \$ ?([\d,]+)/.exec(text(pr));
  for (const m of head.matchAll(/main_features_title">([\s\S]*?)<\/span>\s*<span class="main_features_value badge">([\s\S]*?)<\/span>/g))
    f[/fa-bed/.test(m[1]) ? 'beds' : /fa-bath/.test(m[1]) ? 'baths' : text(m[1]).toLowerCase()] = num(text(m[2]));
  const desc = text(/white-space: break-spaces">([\s\S]*?)<\/div>/.exec(html)?.[1]);
  const pool = /Pool Details:\s*(Private)/.test(t.replace(/\n+/g, ' ')) || /private pool/i.test(desc);
  const id = +/-(\d+)$/.exec(path)[1], thumb = new RegExp('https://cdn\\.chapalamls\\.net/properties/' + id + '/(?!medium|thumb)[^"\' )]+', 'g');
  const addr = text(/detail-address-street">([\s\S]*?)<\/div>/.exec(html)?.[1]).replace(/, Jalisco.*?(, (Raquet Club))?$/s, '$1');
  const hoa = /Amount:\s*([\d,.]+)\s*Currency:\s*(\w+)\s*Due:\s*(\w+)/.exec(t.replace(/\n/g, ' '));
  const half = /(\d)\s*\.5\s*ba/i.exec(desc);
  return {
    key: 'car' + id, listingId: 'CAR' + id, name: title, url: CHAPALA.slice(8) + path, cur: p?.[1], price: p ? num(p[2]) : null,
    beds: f.beds, baths: half && +half[1] === f.baths ? f.baths + 0.5 : f.baths, m2: f.const, lot: f.lot, addr,
    built: +(/Built In:\s*(\d{4})/.exec(t)?.[1] || 0) || null, remodeled: +(/Remodeled In:\s*(\d{4})/.exec(t)?.[1] || 0) || null,
    hoa: hoa && num(hoa[1]) > 1 ? hoa[2] + ' ' + num(hoa[1]).toLocaleString('en-US') + ' ' + hoa[3].toLowerCase() : null,
    pool, thermal: pool && thermalPrivate(desc),
    lat: +(/lat_add = (-?[\d.]+)/.exec(html)?.[1] || 0) || null, lon: +(/long_add = (-?[\d.]+)/.exec(html)?.[1] || 0) || null,
    photos: [...new Set(html.match(thumb) || [])].map(u => u.replace('/' + id + '/', '/' + id + '/medium/')), desc: clip(desc, 1300), lang: 'en', updated: null,
    off: OFF.test(text(head)),
  };
}
async function ajijic(get, usd, wait) {
  const all = new Map(); let total = 0;
  for (let p = 1; p <= 40; p++) {
    const rows = chapalaIndex(await get(CHAPALA + '/en/properties/residential' + (p > 1 ? '/page-' + p : '')));
    const fresh = rows.filter(r => !all.has(r.id)); if (!fresh.length) break;
    fresh.forEach(r => all.set(r.id, r)); total += fresh.length; await wait();
  }
  if (total < 50) throw new Error('only ' + total + ' Chapala listings read');
  const inRange = r => usd(r) >= RULES.minUsd && usd(r) <= RULES.maxUsd;
  // Raquet Club first; elsewhere in San Juan Cosalá only homes with their own thermal pool count.
  const live = [...all.values()].filter(r => !r.off && r.price), club = live.filter(r => r.raquet), ok = live.filter(r => (r.raquet || r.cosala) && inRange(r)).sort((a, b) => b.id - a.id).slice(0, 40), out = [];
  for (const r of ok) { const d = chapalaDetail(await get(CHAPALA + r.path), r.path); await wait(); if (d && d.price && !d.off && d.beds >= 2 && d.m2 >= 100 && !(d.baths < 2) && inRange(d) && (r.raquet || d.thermal) && !/fractional|residence club|timeshare/i.test(d.name + ' ' + d.desc)) out.push(d); }
  out.sort((a, b) => (b.thermal - a.thermal) || (b.pool - a.pool) || (+b.key.slice(3) - +a.key.slice(3)));
  return { scanned: total, matches: out.length, area: 'Raquet Club', areaCount: club.length, picks: out.slice(0, RULES.perCity), more: out.slice(RULES.perCity, RULES.perCity + RULES.spares) };
}

/* ---- NOCNOK ---- */
export function nocnokIndex(html) {
  return html.split(/<article id="propiedad-/).slice(1).map(b => {
    const path = /href="(\/propiedad\/[^"]+)"/.exec(b)?.[1], t = text(b).replace(/\n/g, ' '), p = /(USD )?\$?([\d,]{5,}) · Venta/.exec(t);
    return path && p ? { path, cur: p[1] ? 'USD' : 'MXN', price: num(p[2]), beds: num(/(\d+) rec\b/.exec(t)?.[1]) } : null;
  }).filter(Boolean);
}
// Pitched for a shop or office rather than a home.
const BUSINESS = /uso (de suelo )?(mixto|comercial)|(habitacional|residencial) (o|y|u) comercial|para (tu|su|un) negocio|uso habitacional o/i;
const plain = x => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const NO_STREET = /^(no disponible|centro|zona centro|juarez|colonia juarez|san miguel( de allende)?|cuauhtemoc|ciudad de mexico|cdmx|mexico|guanajuato)?$/;
/** Street name alone ("havre"), or '' when the agent left it out or typed the city instead. */
export const street = a => { const x = plain(String(a || '').split(',')[0]).replace(/^(calle|avenida|av|callejon|privada|p o)\s+/, '').replace(/\s+\d.*$/, ''); return x.length < 4 || /\bkm\b/.test(x) || NO_STREET.test(x) ? '' : x; };
/** Same building: same street, one listing naming the other's street, or pins practically on top of each other. */
export function sameBuilding(a, b, near) {
  const A = street(a.addr), B = street(b.addr), ta = ' ' + plain(a.headline + ' ' + a.desc) + ' ', tb = ' ' + plain(b.headline + ' ' + b.desc) + ' ';
  return !!((A && (A === B || tb.includes(' ' + A + ' '))) || (B && ta.includes(' ' + B + ' '))) || miles(a.lat, a.lon, b.lat, b.lon) < near ||
    (Math.abs(a.price / b.price - 1) < 0.01 && Math.abs(a.m2 - b.m2) < 1);
}
// Portal titles are ad copy, so name the home by its street when the listing gives one.
function nocnokName(g, path) {
  const kind = /departamento/.test(path) ? 'Departamento' : 'Casa', st = String(g.address?.streetAddress || '').trim();
  if (!street(st)) {
    const own = /(?:^|[-–|,:]\s*)(Cas(?:a|ita) (?!en |de |con |in |a |y )[A-ZÁÉÍÓÚÑ][\wáéíóúñ]+(?: [A-ZÁÉÍÓÚÑ][\wáéíóúñ]+)?)\s*$/.exec(String(g.name).split(' | ')[0].trim());
    return own && !/^Casa (En|De|Con|Nueva|Sola|Modelo)\b/.test(own[1]) ? own[1] : kind === 'Casa' ? 'Casa in Centro' : 'Departamento in Juárez';
  }
  return kind + ' on ' + st.replace(/^calle\s+/i, '').replace(/(^|\s)([a-záéíóúñ])/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|La|Del|Los|Las|El)\b/g, (w, _, i) => i ? w.toLowerCase() : w);
}
export function nocnokDetail(html, path) {
  let g; for (const m of html.matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/g)) try { g ||= [JSON.parse(m[1])].flatMap(x => x['@graph'] || [x]).find(x => [x['@type']].flat().includes('RealEstateListing')); } catch { /* next */ }
  const id = /-id-([a-z0-9-]+)$/i.exec(path)?.[1].toLowerCase(); if (!g?.offers || !id) return null;
  const t = text(html);
  const desc = text(/<p class="[^"]*whitespace-pre-line[^"]*">([\s\S]*?)<\/p>/.exec(html)?.[1]);
  return {
    key: id.replace(/^nn-/, ''), listingId: id.toUpperCase(), name: nocnokName(g, path), headline: String(g.name).split(' | ')[0].trim(), url: NOCNOK.slice(8) + path, cur: g.offers.priceCurrency, price: +g.offers.price,
    beds: g.numberOfBedrooms, baths: g.numberOfBathroomsTotal, m2: g.floorSize?.value, lot: num(/([\d,]+)\s*\n?\s*m² terreno/.exec(t)?.[1]),
    addr: [g.address?.streetAddress, g.address?.addressLocality].filter(Boolean).join(', '), lat: g.geo?.latitude, lon: g.geo?.longitude,
    photos: [g.image].flat().filter(Boolean), desc: clip(desc, 1300), lang: 'es', updated: String(g.dateModified || '').slice(0, 10) || null,
    off: !/InStock/.test(g.offers.availability || ''), thermal: false, presale: /preventa/i.test(g.name + ' ' + desc),
  };
}
async function nocnok(get, usd, wait, R) {
  const rows = new Map(); let read = 0;
  for (let p = 1; p <= R.pages; p++) { const r = nocnokIndex(await get(NOCNOK + R.list + (p > 1 ? '?pagina=' + p : ''))); r.forEach(x => rows.set(x.path, x)); read += r.length; await wait(); }
  if (read < 10) throw new Error('only ' + read + ' NOCNOK listings read');
  const ok = [...rows.values()].filter(r => usd(r) <= RULES.maxUsd && usd(r) >= RULES.minUsd && !(r.beds < R.beds)).slice(0, 40), out = [];
  for (const r of ok) {
    const d = nocnokDetail(await get(NOCNOK + r.path), r.path); await wait();
    if (!d || d.off || !d.price || !(d.beds >= R.beds) || d.baths < 2 || !(d.m2 >= R.m2) || !d.lat || usd(d) > RULES.maxUsd || usd(d) < RULES.minUsd) continue;
    const mxn = d.cur === 'USD' ? d.price * usd.rate : d.price; if (mxn / d.m2 < R.minPerM2 || /fractional|fracci[oó]n\b|fraccional|remate/i.test(d.headline + ' ' + d.desc) || BUSINESS.test(d.headline + ' ' + d.desc)) continue;
    // Agents tag highway developments as "Centro"; their street line gives them away.
    if (R.town && /carr(etera|\.)|\bkm\b|fraccionamiento|dr\.? mora|salida a|veneros/i.test(d.addr + ' ' + d.headline)) continue;
    d.miles = Math.round(miles(d.lat, d.lon, R.lat, R.lon) * 100) / 100; if (d.miles <= R.miles) out.push(d);
  }
  out.sort((a, b) => (a.presale - b.presale) || (a.photos.length < 3) - (b.photos.length < 3) || String(b.updated).localeCompare(String(a.updated)) || a.miles - b.miles);
  const uniq = []; for (const d of out) if (uniq.length < RULES.perCity + RULES.spares && !uniq.some(p => sameBuilding(p, d, R.near))) uniq.push(d);
  return { scanned: rows.size, matches: out.length, picks: uniq.slice(0, RULES.perCity), more: uniq.slice(RULES.perCity) };
}

export async function scanCity(id, get, rate, wait = () => sleep(500)) {
  const usd = r => r.cur === 'USD' ? r.price : r.price / rate; usd.rate = rate;
  const c = await (id === 'ajijic' ? ajijic(get, usd, wait) : nocnok(get, usd, wait, RULES[id]));
  [...c.picks, ...c.more].forEach(p => { p.usd = Math.round(usd(p)); p.mxn = Math.round(p.cur === 'MXN' ? p.price : p.price * rate); p.photoCount = p.photos.length; p.photos = p.photos.slice(0, 3); });
  return c;
}

const etParts = d => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value]));
/** Runs once a day after 5 a.m. ET (hourly retry after a failure). Returns the new block, or null when nothing is due. */
export async function updateMexicoHomes(prev, { force = false, get = getText, now = new Date(), wait } = {}) {
  const e = etParts(now), today = `${e.year}-${e.month}-${e.day}`, old = prev || { cities: {}, seen: {} }, reruled = old.version !== RULES.version;
  // New rules re-pick once right away; if that run fails, the hourly retry finishes it.
  if (reruled) force = true;
  const done = ['ajijic', 'sma', 'cdmx'].every(c => old.cities?.[c]?.checked === today);
  if (!force && (done || +e.hour < 5 || (old.lastAttempt && now - new Date(old.lastAttempt) < 55 * 60e3))) return null;
  let rate = old.rate || 18; try { rate = JSON.parse(await get('https://open.er-api.com/v6/latest/USD')).rates.MXN || rate; } catch { /* keep last */ }
  const next = { ...old, version: RULES.version, rate, lastAttempt: now.toISOString(), cities: { ...old.cities }, seen: { ...old.seen } };
  for (const id of ['ajijic', 'sma', 'cdmx']) {
    if (!force && old.cities?.[id]?.checked === today) continue;
    try {
      const c = await scanCity(id, get, rate, wait), first = reruled || !old.cities?.[id];
      for (const p of c.picks) {
        const s = next.seen[p.key] || { first: first ? null : today, price: p.price, cur: p.cur };
        if (s.cur === p.cur && p.price < s.price) { s.dropFrom = s.price; s.dropOn = today; }
        s.price = p.price; s.last = today; next.seen[p.key] = s; p.firstSeen = s.first; if (s.dropFrom > p.price) { p.dropFrom = s.dropFrom; p.dropOn = s.dropOn; }
      }
      next.cities[id] = { ...c, checked: today, checkedAt: now.toISOString() };
    } catch (err) { next.cities[id] = { ...(old.cities?.[id] || { picks: [] }), ...(reruled && { checked: null }), lastError: String(err.message || err).slice(0, 160), lastAttempt: now.toISOString() }; }
  }
  const cut = new Date(now - 120 * 864e5).toISOString().slice(0, 10); for (const k in next.seen) if (next.seen[k].last < cut) delete next.seen[k];
  return next;
}
