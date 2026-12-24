#!/usr/bin/env python3
"""Refresh the Mexico fares (Guadalajara GDL; San Miguel via Queretaro QRO only; Dave 12:13 PM ET Dec 24: no BJX) in docs/travel-fares.json.

Source: Google Flights search pages fetched with curl (results are embedded in the page data).
Date windows match the Seoul fares:
  spring_break: fixed Sat 2027-03-06 -> Sun 2027-03-14
  june:         ~2-week trips departing 2027-05-23, 05-27, 05-31, 06-01, 06-04 (returns +14 days,
                Jun 1 -> Jun 14); the cheapest qualifying fare across those departures wins.
Rules: round trip, economy, ATL origin, <=1 stop, <=18h each way (spring) / <=22h (June).
Rows per card: Delta, Aeromexico, cheapest other airline. Delta/Aeromexico codeshares count for
both carriers, priced from Google's airline-filtered search for that carrier.
Return-leg duration: taken from a one-way Google Flights search of the return date, matching the
carrier group and stop count (shortest match); blank when no match.
Real prices only: a failed fetch keeps the previous row unchanged; a search with no qualifying
fare writes price null (shown as "no fare").
Usage: python3 scripts/refresh-travel-fares-mexico.py [--file docs/travel-fares.json] [--dry-run]
"""
import json, re, subprocess, sys, time, os, datetime, urllib.parse

UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
SPRING = ('2027-03-06', '2027-03-14')
JUNE = [('2027-05-23', '2027-06-06'), ('2027-05-27', '2027-06-10'), ('2027-05-31', '2027-06-14'),
        ('2027-06-01', '2027-06-14'), ('2027-06-04', '2027-06-18')]
MAXH = {'spring_break': 18, 'june': 22}
GROUP = {'DL': 'DLAM', 'AM': 'DLAM', 'F9': 'F9Y4', 'Y4': 'F9Y4'}
_last = [0.0]
VERBOSE = '-v' in sys.argv

def fetch(q, tries=4):
    url = 'https://www.google.com/travel/flights?hl=en&gl=US&curr=USD&q=' + urllib.parse.quote(q)
    for i in range(tries):
        wait = 4 - (time.time() - _last[0])
        if wait > 0: time.sleep(wait)
        _last[0] = time.time()
        try:
            h = subprocess.run(['curl', '-s', '-L', '--compressed', '--max-time', '40', '-A', UA,
                                '-H', 'Accept-Language: en-US,en;q=0.9', '-b', 'CONSENT=YES+', url],
                               capture_output=True).stdout.decode('utf8', 'ignore')
        except Exception:
            h = ''
        d = parse_ds1(h)
        if d is not None:
            if VERBOSE: print('  ok', q, flush=True)
            return d
        if VERBOSE: print('  retry', i + 1, q, len(h), flush=True)
        time.sleep(20 * (i + 1))  # Google sometimes answers with a "Verifying your request" page
    return None

def parse_ds1(h):
    if not h or 'Verifying your request' in h:
        return None
    for b in re.findall(r"AF_initDataCallback\((\{key: 'ds:\d+'.*?\})\);</script>", h, re.S):
        if "key: 'ds:1'" not in b:
            continue
        m = re.search(r"data:(.*), sideChannel", b, re.S)
        try:
            d = json.loads(m.group(1))
        except Exception:
            return None
        return d if isinstance(d, list) and len(d) > 3 else None
    # A results page with no ds:1 and an explicit empty state means no flights.
    if 'No results returned' in h or 'No flights found' in h:
        return []
    return None

def itineraries(d):
    out = []
    if not d:
        return out
    for sec in (2, 3):
        if len(d) <= sec or not d[sec]:
            continue
        for it in d[sec][0] or []:
            try:
                f = it[0]
                price = it[1][0][1]
            except Exception:
                continue
            if not isinstance(price, (int, float)):
                continue
            legs = f[2]
            ops, sold = [], set(f[1] or [])
            for l in legs:
                code = None
                if len(l) > 22 and l[22]:
                    code = l[22][0]; ops.append(l[22][3] or code)
                if len(l) > 15 and l[15]:
                    for c in l[15]:
                        if len(c) > 3 and c[3]: sold.add(c[3])
            dep = f[5] or [0]
            hh, mm = dep[0], (dep[1] if len(dep) > 1 else 0)
            via = [x[1] for x in (f[13] or [])] if len(f) > 13 and f[13] else []
            out.append(dict(price=price, airlines=list(f[1] or []), ops=ops, sold=sold,
                            stops=len(legs) - 1, dur=f[9], dep=(hh, mm),
                            legcodes=[(l[22][0] if len(l) > 22 and l[22] else None) for l in legs],
                            via=via))
    return out

def hm(mins):
    return '%dh %02dm' % (mins // 60, mins % 60) if mins is not None else ''

def deptime(dep):
    hh, mm = dep
    ap = 'AM' if hh < 12 else 'PM'
    return '%d:%02d %s' % (hh % 12 or 12, mm, ap)

def qualifies(r, win):
    return r['stops'] <= 1 and r['dur'] is not None and r['dur'] <= MAXH[win] * 60

def has(r, name):
    return name in r['airlines'] or name in r['sold']

def groups_of(r):
    g = set()
    for c in r['legcodes']:
        if c: g.add(GROUP.get(c, c))
    for a in r['airlines']:
        g.add({'Delta': 'DLAM', 'Aeromexico': 'DLAM', 'Frontier': 'F9Y4', 'Volaris': 'F9Y4'}.get(a, a))
    return g

def ret_duration(dest, rdate, r, cache):
    key = (dest, rdate)
    if key not in cache:
        cache[key] = itineraries(fetch('One way flights from %s to ATL on %s' % (dest, rdate)))
    rets = cache[key]
    if not rets:
        return None
    g = groups_of(r)
    c = [x for x in rets if x['stops'] == r['stops'] and (groups_of(x) & g)]
    if not c:
        c = [x for x in rets if x['stops'] == r['stops']]
    return min(x['dur'] for x in c) if c else None

def search(dest, od, rd, airline=None):
    q = 'Flights from ATL to %s on %s returning %s' % (dest, od, rd)
    if airline:
        q += ' on ' + airline
    d = fetch(q)
    if d is None:
        return None
    return itineraries(d)

def best(cands):
    # cheapest; ties -> fewer stops, then nonstop preferred, then earlier departure date
    cands = [c for c in cands if c]
    if not cands:
        return None
    return sorted(cands, key=lambda c: (c['r']['price'], c['r']['stops'], c['od']))[0]

def collect(dest, win, cache_search):
    """Return dict airline-slot -> candidate or None, or None overall if any fetch failed."""
    pairs = [SPRING] if win == 'spring_break' else JUNE
    slots = {'Delta': [], 'Aeromexico': [], 'other': []}
    for od, rd in pairs:
        allt = search(dest, od, rd)
        dl = search(dest, od, rd, 'Delta')
        am = search(dest, od, rd, 'Aeromexico')
        if allt is None or dl is None or am is None:
            return None
        for r in dl:
            if qualifies(r, win) and has(r, 'Delta'):
                slots['Delta'].append(dict(r=r, od=od, rd=rd, dest=dest))
        for r in am:
            if qualifies(r, win) and has(r, 'Aeromexico'):
                slots['Aeromexico'].append(dict(r=r, od=od, rd=rd, dest=dest))
        for r in allt:
            if qualifies(r, win) and not has(r, 'Delta') and not has(r, 'Aeromexico'):
                slots['other'].append(dict(r=r, od=od, rd=rd, dest=dest))
    return {k: best(v) for k, v in slots.items()}

def airline_label(r):
    a = r['airlines']
    if len(a) == 1:
        return a[0]
    return ' / '.join(a)

def note_for(slot, r):
    n = []
    if r['stops']:
        n.append('via ' + ', '.join(r['via']) if r['via'] else '%d stop' % r['stops'])
    ops = set(r['ops'])
    if slot == 'Delta' and 'Delta' not in ops and 'Aeromexico' in ops:
        n.append('Aeromexico flight, codeshare')
    if slot == 'Aeromexico' and 'Aeromexico' not in ops and 'Delta' in ops:
        n.append('Delta flight, codeshare')
    if slot == 'other' and len(r['airlines']) > 1:
        pass
    return ' · '.join(n)

def gf_url(dest, od, rd, airline=None):
    q = 'Flights from ATL to %s on %s returning %s' % (dest, od, rd)
    if airline in ('Delta', 'Aeromexico'):
        q += ' on ' + airline
    return 'https://www.google.com/travel/flights?hl=en&gl=US&curr=USD&q=' + urllib.parse.quote(q)

def row(route, win, slot, c, prev, today, retcache):
    label = slot if slot != 'other' else 'Other airlines'
    old = prev or {}
    if c is None:
        base_dates = SPRING if win == 'spring_break' else ('', '')
        return dict(route=route, window=win, airline=label, price_usd=None, prev_price_usd=None, stops=None,
                    out_date=old.get('out_date', base_dates[0]), ret_date=old.get('ret_date', base_dates[1]),
                    out_depart='', out_duration='', ret_duration='', airport=old.get('airport', ''),
                    note='No fare ≤1 stop, ≤%dh' % MAXH[win], low_price_usd=old.get('low_price_usd'),
                    low_seen_at=old.get('low_seen_at'), url=gf_url(old.get('airport') or 'GDL', *(SPRING if win == 'spring_break' else JUNE[0])))
    r = c['r']
    if slot == 'other':
        label = airline_label(r)
    rd_ = ret_duration(c['dest'], c['rd'], r, retcache)
    price = r['price']
    prevp = old.get('price_usd') if isinstance(old.get('price_usd'), (int, float)) else None
    if old.get('airport') and old.get('airport') != c['dest']:
        prevp = None  # airport changed (e.g. San Miguel moved from BJX to QRO): not comparable
    low, lowat = old.get('low_price_usd'), old.get('low_seen_at')
    if low is None or price < low:
        low, lowat = price, today
    return dict(route=route, window=win, airline=label, price_usd=price, prev_price_usd=prevp, stops=r['stops'],
                out_date=c['od'], ret_date=c['rd'], out_depart=deptime(r['dep']), out_duration=hm(r['dur']),
                ret_duration=hm(rd_) or (old.get('ret_duration') or '' if old.get('out_date')==c['od'] and old.get('ret_date')==c['rd'] and old.get('out_duration')==hm(r['dur']) and old.get('stops')==r['stops'] else ''), airport=c['dest'], note=note_for(slot, r),
                low_price_usd=low, low_seen_at=lowat, url=gf_url(c['dest'], c['od'], c['rd'], slot if slot != 'other' else None))

def slot_of(f):
    a = f.get('airline', '')
    if a == 'Delta': return 'Delta'
    if a == 'Aeromexico': return 'Aeromexico'
    return 'other'

def main():
    args = sys.argv[1:]
    path = 'docs/travel-fares.json'
    if '--file' in args:
        path = args[args.index('--file') + 1]
    dry = '--dry-run' in args
    d = json.load(open(path, encoding='utf8'))
    today = datetime.datetime.now().strftime('%Y-%m-%d')
    old = {(f['route'], f['window'], slot_of(f)): f for f in d['fares'] if f.get('route') in ('guadalajara', 'sanmiguel')}
    retcache = {}
    new = []
    report = []
    for win in ('spring_break', 'june'):
        res = {dst: collect(dst, win, None) for dst in ('GDL', 'QRO')}
        for route, dests in (('guadalajara', ['GDL']), ('sanmiguel', ['QRO'])):
            for slot in ('Delta', 'Aeromexico', 'other'):
                prev = old.get((route, win, slot))
                if any(res[x] is None for x in dests):
                    # fetch failure: keep previous row untouched
                    if prev: new.append(prev)
                    report.append((route, win, slot, 'FETCH FAILED - kept previous'))
                    continue
                c = best([res[x][slot] for x in dests])
                rw = row(route, win, slot, c, prev, today, retcache)
                new.append(rw)
                report.append((route, win, slot, rw['airline'], rw['price_usd'], rw['airport'], rw['out_date'], rw['ret_date'], rw['stops'], rw['out_duration'], rw['ret_duration'], rw['note']))
    for r in report:
        print(*r)
    if dry:
        return
    d['fares'] = [f for f in d['fares'] if f.get('route') not in ('guadalajara', 'sanmiguel')] + new
    now = datetime.datetime.now().astimezone().isoformat(timespec='seconds')
    d['mexico_checked_at'] = now
    json.dump(d, open(path, 'w', encoding='utf8'), ensure_ascii=False, indent=2)
    open(path, 'a').write('\n')
    print('written', path, now)

if __name__ == '__main__':
    main()
