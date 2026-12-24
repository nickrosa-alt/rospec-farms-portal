"""Downloads free public farm data into public/*.json. Runs daily from .github/workflows/public-data.yml.

Each source is independent: if one fails, its last good file stays and public/status.json says what happened.
Sources: USDA NASS Quick Stats, California DWR (CDEC), U.S. Drought Monitor, NOAA Regional Climate Centers (ACIS),
National Weather Service, EIA, Bureau of Labor Statistics. No keys or passwords are used.
"""
import csv, datetime as dt, gzip, html, io, json, os, re, sys, time, traceback, urllib.parse, urllib.request
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public'); os.makedirs(OUT, exist_ok=True)
NOW = dt.datetime.now(dt.timezone.utc); TODAY = (NOW - dt.timedelta(hours=8)).date()
UA = 'rospec-farms-portal (https://www.rospecinsights.com)'

# County centers in farm country, not ranch locations. Station = nearest long-record weather station.
COUNTIES = {
 'Butte': ('CA', '06007', 39.55, -121.75, ['CIC', 'OVE']), 'Fresno': ('CA', '06019', 36.70, -119.95, ['FAT']), 'Glenn': ('CA', '06021', 39.52, -122.15, ['RBL']),
 'Kern': ('CA', '06029', 35.45, -119.25, ['BFL']), 'Kings': ('CA', '06031', 36.20, -119.75, ['HJO', 'FAT']), 'Madera': ('CA', '06039', 36.95, -120.15, ['MAE', 'FAT']),
 'Merced': ('CA', '06047', 37.25, -120.60, ['MCE', 'MOD']), 'Monterey': ('CA', '06053', 36.45, -121.35, ['SNS']), 'Sacramento': ('CA', '06067', 38.30, -121.50, ['SAC']),
 'San Joaquin': ('CA', '06077', 37.95, -121.25, ['SCK']), 'San Luis Obispo': ('CA', '06079', 35.65, -120.65, ['PRB']), 'Stanislaus': ('CA', '06099', 37.55, -120.90, ['MOD']),
 'Tehama': ('CA', '06103', 40.05, -122.15, ['RBL']), 'Tulare': ('CA', '06107', 36.15, -119.35, ['VIS', 'FAT']), 'Yakima': ('WA', '53077', 46.45, -120.35, ['YKM'])}

STATIONS = {'CIC': 'Chico', 'OVE': 'Oroville', 'FAT': 'Fresno', 'RBL': 'Red Bluff', 'BFL': 'Bakersfield', 'HJO': 'Hanford', 'MAE': 'Madera', 'MCE': 'Merced', 'SNS': 'Salinas', 'SAC': 'Sacramento', 'SCK': 'Stockton', 'PRB': 'Paso Robles', 'MOD': 'Modesto', 'VIS': 'Visalia', 'YKM': 'Yakima'}

def fetch(url, data=None, headers=None, timeout=60, tries=3):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data=data, headers={'User-Agent': UA, **(headers or {})}), timeout=timeout) as r: return r.read()
        except Exception as e:
            if i == tries - 1: raise RuntimeError(f'{e} at {url[:200]}') from e
            time.sleep(4 * (i + 1))
def js(url, data=None, headers=None, **k): return json.loads(fetch(url, data, {'Accept': 'application/json', **(headers or {})}, **k))
def save(name, obj): 
    with open(os.path.join(OUT, name + '.json'), 'w') as f: json.dump(obj, f, separators=(',', ':'))
def load(name):
    try: return json.load(open(os.path.join(OUT, name + '.json')))
    except Exception: return None
def number(v):
    try: return float(str(v).replace(',', ''))
    except ValueError: return None

def drought():
    names = {f: n for n, (s, f, *_) in COUNTIES.items()}; out = {n: [] for n in COUNTIES}
    for st in ('CA', 'WA'):
        for back in (1, 0):
            a = TODAY - dt.timedelta(days=364 * (back + 1)); b = TODAY - dt.timedelta(days=364 * back)
            q = urllib.parse.urlencode(dict(aoi=st, startdate=f'{a.month}/{a.day}/{a.year}', enddate=f'{b.month}/{b.day}/{b.year}', statisticsType=1), safe='/')
            for r in js('https://usdmdataservices.unl.edu/api/CountyStatistics/GetDroughtSeverityStatisticsByAreaPercent?' + q, timeout=180):
                r = {k.lower(): v for k, v in r.items()}; n = names.get(str(r.get('fips')).zfill(5))
                if n: out[n].append([str(r.get('validstart') or r.get('mapdate'))[:10]] + [round(float(r[k]), 1) for k in ('d0', 'd1', 'd2', 'd3', 'd4')])
    for n in out: out[n] = [list(x) for x in sorted({tuple(x) for x in out[n]})]
    assert all(out.values()), 'a county came back empty'
    save('drought', dict(columns=['week', 'd0', 'd1', 'd2', 'd3', 'd4'], counties=out)); return f"{len(out)} counties to {out['Fresno'][-1][0]}"

RES = {'SHA': ('Shasta', 4552000), 'ORO': ('Oroville', 3424753), 'FOL': ('Folsom', 977000), 'SNL': ('San Luis', 2041000), 'NML': ('New Melones', 2400000), 'DNP': ('Don Pedro', 2030000),
       'EXC': ('McClure', 1024600), 'MIL': ('Millerton', 520500), 'PNF': ('Pine Flat', 1000000), 'TRM': ('Kaweah', 185600), 'SCC': ('Success', 82300), 'ISB': ('Isabella', 568075)}
def reservoirs():
    first = TODAY.year - 15; rows = []; got = {}
    for sid, (name, cap) in RES.items():
        r = js(f'https://cdec.water.ca.gov/dynamicapp/req/JSONDataServlet?Stations={sid}&SensorNums=15&dur_code=D&Start={first}-01-01&End={TODAY}', timeout=180); d = {}
        for x in r:
            v = number(x.get('value')); m = re.match(r'(\d{4})-(\d+)-(\d+)', str(x.get('date') or x.get('obsDate')))
            if v and 0 < v < cap * 1.15 and m: d[dt.date(*map(int, m.groups()))] = v
        if not d: got[sid] = 0; continue
        last = max(d); same = [d[k] for y in range(first, last.year) for k in [dt.date(y, last.month, min(last.day, 28))] if k in d]; yr = [d.get(last - dt.timedelta(days=365 + i)) for i in range(4)]
        hist = []
        for i in range(24, -1, -1):   # storage near the first of each month, with the average for that date
            y, m0 = divmod(last.year * 12 + last.month - 1 - i, 12); k = next((dt.date(y, m0 + 1, 1) + dt.timedelta(days=j) for j in range(6) if dt.date(y, m0 + 1, 1) + dt.timedelta(days=j) in d), None)
            av = [d[z] for q in range(first, last.year) for z in [dt.date(q, m0 + 1, 1)] if z in d]
            if k: hist.append([f'{y}-{m0 + 1:02d}-01', round(d[k]), round(sum(av) / len(av)) if av else None])
        rows.append(dict(id=sid, name=name, capacity=cap, date=str(last), storage=round(d[last]), average=round(sum(same) / len(same)) if len(same) >= 8 else None, last_year=next((round(v) for v in yr if v), None), history=hist)); got[sid] = len(d); time.sleep(1)
    assert len(rows) >= 8, got; save('reservoirs', dict(average_years=f'{first}–{TODAY.year - 1}', rows=rows)); return got

def snow():
    raw = fetch('https://cdec.water.ca.gov/reportapp/javareports?name=DLYSWEQ', timeout=90).decode('utf-8', 'replace'); t = re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', raw))); rows = []; at = None
    names = [('NORTH', 'Northern Sierra'), ('CENTRAL', 'Central Sierra'), ('SOUTH', 'Southern Sierra'), ('STATE', 'Statewide')]
    for m, (key, name) in zip(re.finditer(r'(?i)percent of (?:normal|average)[^\d%]{0,60}?(\d+)\s*%', t), names):   # the report lists the regions in this order
        g = t[at or max(0, m.start() - 420):m.end()]; at = m.end(); assert key in g.upper(), ('order changed', key, g[-300:])
        g = g[g.upper().rindex(key):] if key != 'STATE' else g; w = re.search(r'(?i)(?:equivalent|equivalents)[^\d]{0,40}(\d+(?:\.\d+)?)', g); apr = re.search(r'(?i)april 1[^\d%]{0,40}(\d+)\s*%', g)
        rows.append(dict(name=name, pct_normal=int(m[1]), inches=number(w[1]) if w else None, pct_april1=int(apr[1]) if apr else None))
    assert len(rows) == 4, (len(rows), t[-1500:]); d = re.search(r'Report generated: ([A-Z][a-z]+ \d{1,2}, \d{4})', t); save('snow', dict(date=str(dt.datetime.strptime(d[1], '%B %d, %Y').date()) if d else None, rows=rows)); return {r['name']: r['pct_normal'] for r in rows}

def normals():
    use = {}; out = {}
    for n, c in COUNTIES.items():
        for sid in c[4]:
            if sid not in out:
                e = lambda nm, red, **k: dict(name=nm, interval='mly', duration='mly', reduce=red, maxmissing=3, prec=2 if nm == 'pcpn' else 1, **k)
                p = dict(sid=sid, sdate=f'{TODAY.year - 2}-01', edate=f'{TODAY.year}-{TODAY.month:02d}', meta='name,state', elems=[e('pcpn', 'sum'), e('pcpn', 'sum', normal='1'), e('maxt', 'mean'), e('maxt', 'mean', normal='1'), e('mint', 'mean'), e('mint', 'mean', normal='1')])
                r = js('https://data.rcc-acis.org/StnData', json.dumps(p).encode(), {'Content-Type': 'application/json'}); f = lambda v: 0.0 if v == 'T' else number(v)
                out[sid] = dict(name=(r.get('meta') or {}).get('name', sid).title(), rows=[[x[0]] + [f(v) for v in x[1:]] for x in r.get('data', [])]) if 'data' in r else dict(error=str(r)[:200])
            o = out[sid]
            if o.get('rows') and sum(x[2] is not None for x in o['rows']) >= 12 and sum(x[1] is not None for x in o['rows']) >= 18: use[n] = sid; break
    keep = {k: v for k, v in out.items() if k in use.values()}; y0 = TODAY.year if TODAY.month >= 10 else TODAY.year - 1
    for sid, v in keep.items():   # rain since October 1, against the 1991-2020 normal for the same dates
        v['name'] = STATIONS.get(sid, v['name']); q = dict(sid=sid, sdate=str(TODAY - dt.timedelta(days=6)), edate=str(TODAY - dt.timedelta(days=1)), elems=[dict(name='pcpn', interval='dly', duration='std', season_start='10-01', reduce='sum', maxmissing=5, prec=2), dict(name='pcpn', interval='dly', duration='std', season_start='10-01', reduce='sum', maxmissing=5, prec=2, normal='1')])
        r = js('https://data.rcc-acis.org/StnData', json.dumps(q).encode(), {'Content-Type': 'application/json'}); z = [[x[0], number(x[1]), number(x[2])] for x in r.get('data', []) if number(x[1]) is not None and number(x[2]) is not None]; v['season'] = z[-1] if z else None
    info = dict(use=use, season={k: v['season'] for k, v in keep.items()})
    assert len(use) >= 10, {k: (v.get('error') or len(v['rows'])) for k, v in out.items()}
    save('normals', dict(columns=['month', 'rain', 'rain_normal', 'high', 'high_normal', 'low', 'low_normal'], county_station=use, stations=keep)); return info

def forecast():
    old = load('forecast') or {}; out = {}
    for n, (s, f, la, lo, *_) in COUNTIES.items():
        url = (old.get('counties', {}).get(n) or {}).get('url') or js(f'https://api.weather.gov/points/{la},{lo}')['properties']['forecast']
        p = js(url)['properties']['periods']; out[n] = dict(url=url, at=[la, lo], periods=[[x['startTime'], x['name'], x['isDaytime'], x['temperature'], (x.get('probabilityOfPrecipitation') or {}).get('value') or 0, x.get('windSpeed'), x['shortForecast']] for x in p]); time.sleep(.5)
    save('forecast', dict(fetched=NOW.isoformat(timespec='minutes'), columns=['start', 'name', 'day', 'temp_f', 'rain_pct', 'wind', 'summary'], counties=out)); return f'{len(out)} counties'

def costs():
    out = {}; mon = {m: i + 1 for i, m in enumerate('Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split())}
    for k, sid in (('diesel_ca', 'EMD_EPD2D_PTE_SCA_DPG'), ('diesel_us', 'EMD_EPD2D_PTE_NUS_DPG')):
        t = fetch(f'https://www.eia.gov/dnav/pet/hist/LeafHandler.ashx?n=PET&s={sid}&f=W').decode('utf-8', 'replace'); rows = []
        for tr in re.findall(r'(?is)<tr[^>]*>(.*?)</tr>', t):
            c = [re.sub(r'\s+', '', html.unescape(re.sub(r'<[^>]+>', '', x))) for x in re.findall(r'(?is)<td[^>]*>(.*?)</td>', tr)]; c = [x for x in c]
            m = c and re.match(r'(\d{4})-([A-Z][a-z]{2})$', c[0])
            if not m: continue
            for a, b in zip(c[1::2], c[2::2]):
                w = re.match(r'(\d\d)/(\d\d)$', a); v = number(b)
                if w and v: rows.append([f'{m[1]}-{w[1]}-{w[2]}', v])
        rows = sorted(r for r in rows if r[0] >= f'{TODAY.year - 6}'); assert len(rows) > 200, (k, len(rows), t[:200]); out[k] = rows
    ids = {'WPU0652': 'fertilizer', 'WPU0653': 'ag_chemicals'}
    for s, k in ids.items():
        r = js(f'https://api.bls.gov/publicAPI/v1/timeseries/data/{s}'); d = [[f"{x['year']}-{x['period'][1:]}-01", number(x['value'])] for x in r['Results']['series'][0]['data'] if x['period'] != 'M13']
        q = js('https://api.bls.gov/publicAPI/v1/timeseries/data/', json.dumps(dict(seriesid=[s], startyear=str(TODAY.year - 6), endyear=str(TODAY.year))).encode(), {'Content-Type': 'application/json'})
        d += [[f"{x['year']}-{x['period'][1:]}-01", number(x['value'])] for x in q.get('Results', {}).get('series', [{}])[0].get('data', []) if x['period'] != 'M13']; out[k] = [list(x) for x in sorted({tuple(x) for x in d if x[1]})]; assert len(out[k]) > 20, (k, r.get('message'))
    save('costs', out); return {k: (len(v), v[-1]) for k, v in out.items()}

# Portal crop: area, yield series in order of preference (with the factor into the portal's unit), price series, price factor, price unit.
# Crops the portal tracks in bins have no yield here, because a bin has no fixed weight.
USDA = {
 'Almonds': ('CA', ['ALMONDS, UTILIZED - YIELD, MEASURED IN LB / ACRE', 'ALMONDS, UTILIZED, SHELLED - YIELD, MEASURED IN LB / ACRE'], 1, 'ALMONDS - PRICE RECEIVED, MEASURED IN $ / LB', 1, 'lb'),
 'Pistachios': ('CA', ['PISTACHIOS, UTILIZED - YIELD, MEASURED IN LB / ACRE', 'PISTACHIOS, UTILIZED, IN SHELL - YIELD, MEASURED IN LB / ACRE'], 1, 'PISTACHIOS - PRICE RECEIVED, MEASURED IN $ / LB', 1, 'lb'),
 'Walnuts': ('CA', ['WALNUTS, ENGLISH, UTILIZED, IN SHELL - YIELD, MEASURED IN TONS / ACRE'], 2000, 'WALNUTS, ENGLISH - PRICE RECEIVED, MEASURED IN $ / TON', 1 / 2000, 'lb'),
 'Cherries': ('WA', ['CHERRIES, SWEET - YIELD, MEASURED IN TONS / ACRE'], 2000, 'CHERRIES, SWEET - PRICE RECEIVED, MEASURED IN $ / TON', 1 / 2000, 'lb'),
 'Wine Grapes': ('CA', ['GRAPES, WINE TYPE - YIELD, MEASURED IN TONS / ACRE'], 1, 'GRAPES, WINE TYPE - PRICE RECEIVED, MEASURED IN $ / TON', 1, 'ton'),
 'Pears': ('CA', ['PEARS - YIELD, MEASURED IN TONS / ACRE'], 1, 'PEARS - PRICE RECEIVED, MEASURED IN $ / TON', 1, 'ton'),
 'Olives': ('CA', ['OLIVES - YIELD, MEASURED IN TONS / ACRE'], 1, 'OLIVES - PRICE RECEIVED, MEASURED IN $ / TON', 1, 'ton'),
 'Apples': ('WA', [], 1, 'APPLES - PRICE RECEIVED, MEASURED IN $ / LB', 1, 'lb'), 'Kiwis': ('CA', [], 1, 'KIWIFRUIT - PRICE RECEIVED, MEASURED IN $ / TON', 1, 'ton'),
 'Mandarins': ('CA', [], 1, 'TANGERINES - PRICE RECEIVED, MEASURED IN $ / BOX, PHD EQUIV', 1, 'box'), 'Oranges': ('CA', [], 1, 'ORANGES - PRICE RECEIVED, MEASURED IN $ / BOX, PHD EQUIV', 1, 'box'), 'Lemons': ('CA', [], 1, 'LEMONS - PRICE RECEIVED, MEASURED IN $ / BOX, PHD EQUIV', 1, 'box'),
 'Peaches': ('CA', [], 1, 'PEACHES - PRICE RECEIVED, MEASURED IN $ / TON', 1, 'ton'), 'Nectarines': ('CA', [], 1, 'NECTARINES - PRICE RECEIVED, MEASURED IN $ / TON', 1, 'ton'), 'Plum': ('CA', [], 1, 'PLUMS - PRICE RECEIVED, MEASURED IN $ / TON', 1, 'ton')}
WANT = {(a, x) for a, y, _, pr, *_ in USDA.values() for x in [*y, pr]}
def usda():
    base = 'https://www.nass.usda.gov/datasets/'; page = ''; tried = []; old = load('usda')
    for u in (base, base.rstrip('/'), base + 'index.php'):
        try: page = fetch(u, tries=1).decode('utf-8', 'replace'); break
        except Exception as e: tried.append(str(e))
    links = sorted({urllib.parse.urljoin(base, html.unescape(x)) for x in re.findall(r'href="([^"]*qs\.crops_\d{8}\.txt\.gz[^"]*)"', page)}, key=lambda x: re.search(r'(\d{8})', x)[1], reverse=True); days = [(TODAY - dt.timedelta(days=i)).strftime('%Y%m%d') for i in range(12)]
    links += ['https://www.nass.usda.gov/sites/default/files/datasets/qs.crops_20261121.txt.gz'] + [base + f'qs.crops_{d}.txt.gz' for d in days] + [f'https://www.nass.usda.gov/sites/default/files/datasets/qs.crops_{d}.txt.gz' for d in days]; url = None
    for u in links:
        f = re.search(r'(\d{8})', u)[1]
        if old and old.get('file') == f and 'crops' in old: return f'already have {f}'
        try: urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': UA}, method='HEAD'), timeout=60).close(); url = u; break
        except Exception as e: tried.append(f'{e} at {u}')
    assert url, tried[:8]; rows = {}; seen = 0
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=300) as r, gzip.open(r, 'rt', encoding='utf-8', errors='replace', newline='') as g:
        h = g.readline().rstrip('\r\n').split('\t'); ix = {n: i for i, n in enumerate(h)}
        I = [ix[n] for n in ('SOURCE_DESC', 'COMMODITY_DESC', 'STATISTICCAT_DESC', 'AGG_LEVEL_DESC', 'STATE_ALPHA', 'YEAR', 'FREQ_DESC', 'REFERENCE_PERIOD_DESC', 'CLASS_DESC', 'UTIL_PRACTICE_DESC', 'SHORT_DESC', 'UNIT_DESC', 'VALUE', 'DOMAIN_DESC')]
        for line in g:
            seen += 1; c = line.rstrip('\r\n').split('\t')
            if len(c) < len(h) or c[I[0]] != 'SURVEY' or c[I[3]] != 'STATE' or (c[I[4]], c[I[10]]) not in WANT or int(c[I[5]]) < 2012 or c[I[6]] != 'ANNUAL' or c[I[13]] != 'TOTAL' or c[I[7]] not in ('YEAR', 'MARKETING YEAR'): continue
            v = number(c[I[12]])
            if v is not None: rows[c[I[4]], c[I[10]], int(c[I[5]])] = v
    crops = {}
    for name, (area, ys, yf, pr, pf, unit) in USDA.items():
        y = {}; [y.setdefault(k[2], round(v * yf, 2)) for sr in ys for k, v in sorted(rows.items()) if k[:2] == (area, sr)]; p = {k[2]: round(v * pf, 4) for k, v in rows.items() if k[:2] == (area, pr)}
        crops[name] = dict(area={'CA': 'California', 'WA': 'Washington'}[area], **{'yield': sorted(y.items()), 'price': sorted(p.items()), 'price_unit': unit})
    short = [n for n, c in crops.items() if len(c['price']) < 8 or (USDA[n][1] and len(c['yield']) < 8)]; assert not short, ('too few years', short)
    save('usda', dict(file=f, crops=crops)); return f'{f}: {len(rows)} figures from {seen} rows'

for junk in ('snow_debug.txt',):
    if os.path.exists(os.path.join(OUT, junk)): os.remove(os.path.join(OUT, junk))
old = load('status') or {}; status = {}
only = set(sys.argv[1:])
for name, fn in dict(forecast=forecast, drought=drought, reservoirs=reservoirs, snow=snow, normals=normals, costs=costs, usda=usda).items():
    if only and name not in only: status[name] = old.get(name, {}); continue
    t = time.time()
    try: status[name] = dict(ok=True, updated=NOW.isoformat(timespec='minutes'), detail=fn())
    except Exception as e: status[name] = dict(ok=False, updated=(old.get(name) or {}).get('updated') if (old.get(name) or {}).get('ok') else (old.get(name) or {}).get('last_good'), last_good=(old.get(name) or {}).get('last_good') or (old.get(name) or {}).get('updated'), error=(repr(e) + ' ' + traceback.format_exc(limit=-1)[-300:])[:1800])
    print(name, round(time.time() - t), 's', status[name], flush=True)
save('status', status)
