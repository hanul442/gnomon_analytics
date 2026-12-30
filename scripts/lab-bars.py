"""Hourly and 5-minute bars for the strategy lab, kept day by day so they last longer than Yahoo's free window.

Usage: python scripts/lab-bars.py <daily cache dir> <store dir> <1h|5m> [top N]
Free Yahoo Finance bars: 1h for about 730 days, 5m for the last 60 days. Every run fetches the window again and
adds days that are not stored yet (and symbols a stored day is missing). A stored day is never rewritten, so the
5-minute history keeps growing past 60 days. Files: <store>/<interval>/<YYYYMMDD>.json.gz = {symbol: [[key,o,h,l,c,v], ...]}
with key YYYYMMDDHH (1h) or YYYYMMDDHHMM (5m) in Seoul time; '^KS11' is the KOSPI index.
Picks today's top N stocks by 20-day average trading value (10억 won or more) plus every symbol already stored.
Only stocks listed today are on Yahoo, so delisted names are missing.
"""
import gzip, json, os, sys, time
from datetime import datetime, timedelta, timezone
import yfinance as yf

src, store, INTERVAL = sys.argv[1], sys.argv[2], sys.argv[3]
top = int(sys.argv[4]) if len(sys.argv) > 4 else 300
out = os.path.join(store, INTERVAL)
os.makedirs(out, exist_ok=True)
kst = datetime.now(timezone.utc) + timedelta(hours=9)
today = int(kst.strftime('%Y%m%d'))
closed = kst.hour * 60 + kst.minute >= 15 * 60 + 40

kospi = json.load(open(os.path.join(src, 'KOSPI.json')))
last = kospi[-1][0]
scores = []
for f in os.listdir(os.path.join(src, 'prices')):
    if not f.endswith('.json') or not f[:-5].endswith('0'):
        continue
    rows = json.load(open(os.path.join(src, 'prices', f)))
    if len(rows) < 30 or rows[-1][0] != last:
        continue
    tail = rows[-20:]
    scores.append((sum(r[4] * r[5] for r in tail) / 20, f[:-5]))
scores.sort(reverse=True)
syms = [s for v, s in scores[:top] if v >= 1e9]
stored = set()
for f in os.listdir(out):
    if f.endswith('.json.gz'):
        stored.update(json.load(gzip.open(os.path.join(out, f), 'rt')).keys())
stored.discard('^KS11')
syms = list(dict.fromkeys(syms + sorted(stored)))
print('symbols', len(syms), '(stored before', len(stored), ')', flush=True)

PERIOD = '730d' if INTERVAL == '1h' else '60d'
FMT = '%Y%m%d%H' if INTERVAL == '1h' else '%Y%m%d%H%M'
DIV = 100 if INTERVAL == '1h' else 10000
days = {}  # day -> {sym: rows}


def keep(sym, df):
    if df is None or df.empty:
        return False
    df = df.dropna(subset=['Open', 'High', 'Low', 'Close'])
    if df.empty:
        return False
    idx = df.index.tz_convert('Asia/Seoul') if df.index.tz is not None else df.index.tz_localize('UTC').tz_convert('Asia/Seoul')
    n = 0
    for t, o, h, l, c, v in zip(idx, df['Open'], df['High'], df['Low'], df['Close'], df['Volume']):
        k = int(t.strftime(FMT)); d = k // DIV
        if d == today and not closed:
            continue  # today's bars are not final yet
        days.setdefault(d, {}).setdefault(sym, []).append([k, round(float(o), 2), round(float(h), 2), round(float(l), 2), round(float(c), 2), int(v)])
        n += 1
    return n > 0


def grab(tickers):
    for attempt in range(3):
        try:
            # 새로 상장한 종목은 period='730d'가 상장일부터 세어 거절돼서, 시작일을 직접 줘요
            start = (datetime.now(timezone.utc) - timedelta(days=725 if INTERVAL == '1h' else 58)).strftime('%Y-%m-%d')
            return yf.download(tickers, start=start, interval=INTERVAL, group_by='ticker', auto_adjust=False, threads=True, progress=False)
        except Exception as e:
            print('retry', attempt, str(e)[:120], flush=True)
            time.sleep(10 * (attempt + 1))
    return None


k = grab(['^KS11'])
print('kospi', keep('^KS11', k['^KS11'] if k is not None and '^KS11' in k.columns.get_level_values(0) else k), flush=True)
done = set()
for rnd in range(4):
    if rnd:
        print('round', rnd + 1, 'missing', len([s for s in syms if s not in done]), flush=True)
        time.sleep(60 * rnd)
    for suffix in ['.KS', '.KQ']:
        todo = [s for s in syms if s not in done]
        for i in range(0, len(todo), 40):
            batch = todo[i:i + 40]
            df = grab([s + suffix for s in batch])
            if df is None:
                continue
            lv = set(df.columns.get_level_values(0))
            for s in batch:
                if s + suffix in lv and keep(s, df[s + suffix]):
                    done.add(s)
            time.sleep(2 + 3 * rnd)
print('fetched', len(done), 'of', len(syms), flush=True)

added_days = added_syms = 0
for d, by in sorted(days.items()):
    f = os.path.join(out, f'{d}.json.gz')
    old = json.load(gzip.open(f, 'rt')) if os.path.exists(f) else {}
    new = {s: r for s, r in by.items() if s not in old and len(r) >= 3}
    if not new:
        continue
    if not old:
        added_days += 1
    added_syms += len(new)
    old.update(new)
    with gzip.open(f, 'wt') as g:
        json.dump(old, g, separators=(',', ':'))
info_f = os.path.join(out, 'info.json')
info = json.load(open(info_f)) if os.path.exists(info_f) else {'firstFetch': today}
info['lastFetch'] = today
json.dump(info, open(info_f, 'w'))
print('new days', added_days, 'new symbol-days', added_syms, 'stored days', len([f for f in os.listdir(out) if f.endswith('.json.gz')]))
