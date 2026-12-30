"""Hourly bars (or 5-minute bars for the last 60 days with INTERVAL=5m) from Yahoo Finance for the most traded Korean stocks (free, last ~730 days).

Usage: python scripts/hackathon-intraday-fetch.py <daily cache dir> <out dir> [top N]
Picks the top N stocks by 20-day average trading value on the last day of the daily cache,
tries SYMBOL.KS then SYMBOL.KQ, and writes <out>/<symbol>.json as [[YYYYMMDDHH, o, h, l, c, v], ...]
in Seoul time. Also writes KOSPI.json from ^KS11. Only stocks listed today are on Yahoo,
so delisted names are missing (survivorship bias).
"""
import json, os, sys, time
import yfinance as yf

src, out = sys.argv[1], sys.argv[2]
top = int(sys.argv[3]) if len(sys.argv) > 3 else 320
os.makedirs(out, exist_ok=True)
kospi = json.load(open(os.path.join(src, 'KOSPI.json')))
last = kospi[-1][0]
scores = []
for f in os.listdir(os.path.join(src, 'prices')):
    if not f.endswith('.json'):
        continue
    rows = json.load(open(os.path.join(src, 'prices', f)))
    if len(rows) < 30 or rows[-1][0] != last:
        continue
    tail = rows[-20:]
    scores.append((sum(r[4] * r[5] for r in tail) / 20, f[:-5]))
scores.sort(reverse=True)
MINTV = float(os.environ.get('MINTV', '0'))  # 20-day average trading value floor in won, e.g. 1e9 for 10억
syms = [s for v, s in scores[:top] if v >= MINTV]
open(os.path.join(out, 'picked.txt'), 'w').write('\n'.join(syms))
print('picked', len(syms), 'last day', last, flush=True)


INTERVAL = os.environ.get('INTERVAL', '1h')
PERIOD = '730d' if INTERVAL == '1h' else '60d'
FMT = '%Y%m%d%H' if INTERVAL == '1h' else '%Y%m%d%H%M'


def save(sym, df):
    if df is None or df.empty:
        return False
    df = df.dropna(subset=['Open', 'High', 'Low', 'Close'])
    if df.empty:
        return False
    idx = df.index.tz_convert('Asia/Seoul') if df.index.tz is not None else df.index.tz_localize('UTC').tz_convert('Asia/Seoul')
    rows = [[int(t.strftime(FMT)), float(o), float(h), float(l), float(c), float(v)]
            for t, o, h, l, c, v in zip(idx, df['Open'], df['High'], df['Low'], df['Close'], df['Volume'])]
    if len(rows) < 200:
        return False
    json.dump(rows, open(os.path.join(out, sym + '.json'), 'w'))
    return True


def grab(tickers):
    for attempt in range(3):
        try:
            return yf.download(tickers, period=PERIOD, interval=INTERVAL, group_by='ticker', auto_adjust=True,
                               threads=True, progress=False)
        except Exception as e:  # network hiccup: wait and try again
            print('retry', attempt, str(e)[:120], flush=True)
            time.sleep(10 * (attempt + 1))
    return None


k = grab(['^KS11'])
ok = save('KOSPI', k['^KS11'] if k is not None and '^KS11' in k.columns.get_level_values(0) else k)
print('kospi', ok, flush=True)
done = set()
# Yahoo rate-limits large pulls, so go round up to four times, slower each round, for whatever is still missing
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
            t = s + suffix
            if t in lv and save(s, df[t]):
                done.add(s)
        print(suffix, i + len(batch), '/', len(todo), 'saved', len(done), flush=True)
        time.sleep(2 + 3 * rnd)
print('saved', len(done), 'of', len(syms))
