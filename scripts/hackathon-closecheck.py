"""Close-price check (한서님 12/31 "종가 영향 확인해 줘").

Compares the Naver daily bars in the ten-year price cache (the one every backtest and the lab read) with Yahoo
Finance's daily bars (KRX feed) for every stock that trades 10억 won a day or more today, day by day, and writes:
  <out>/check.md, <out>/check.json   how many stock-days differ, when, by how much (close, open, high, low, volume)
  <patch>/<symbol>.json              the same files with the differing days replaced by Yahoo's bars (scaled to
                                     Naver's split adjustment), for re-running the backtests side by side
Also probes, for a few dozen stocks, today's Naver chart, Naver's mobile price and investor-trend pages, and the
KOSPI/KOSDAQ index files. No paid API; Yahoo and Naver pages are free.

Usage: python scripts/hackathon-closecheck.py <cache dir> <out dir> <patch dir> [label]
"""
import json, os, sys, time, statistics, urllib.request
from collections import defaultdict
import numpy as np
import pandas as pd
import yfinance as yf

src, out, patch = sys.argv[1], sys.argv[2], sys.argv[3]
label = sys.argv[4] if len(sys.argv) > 4 else ''
os.makedirs(out, exist_ok=True); os.makedirs(patch, exist_ok=True)
NXT = 20250304  # Nextrade (second exchange, 08:00-20:00) opened on 2025-03-04
TH = 0.003      # a day counts as different when a price is off by more than 0.3% (a few ticks)
MINTV = float(os.environ.get('MINTV', '1e9'))
# FIX_FROM=yyyymmdd: replace only days from then on; FIX_ALL=1: replace every such day, not only the differing ones
FIX_FROM = int(os.environ.get('FIX_FROM', '0')); FIX_ALL = os.environ.get('FIX_ALL') == '1'
# GT=sym:yyyymmdd:krxClose,...  known KRX closes (from news) to print next to the cache and Yahoo
GT = [x.split(':') for x in os.environ.get('GT', '').split(',') if x]
UA = {'User-Agent': 'Mozilla/5.0 (compatible; GnomonAnalytics/1.0; +https://hanul442.github.io/gnomon_analytics/)'}

kospi = json.load(open(os.path.join(src, 'KOSPI.json')))
last = kospi[-1][0]
files = sorted(f for f in os.listdir(os.path.join(src, 'prices')) if f.endswith('.json'))
info = {'label': label, 'lastKospiDay': last, 'files': len(files)}

# 1. When the cache files were written (tar keeps modification times) and how far each runs.
mt = []
lastday = defaultdict(int)
series = {}
for f in files:
    p = os.path.join(src, 'prices', f)
    mt.append(os.path.getmtime(p))
    rows = json.load(open(p))
    if rows:
        lastday[rows[-1][0]] += 1
        series[f[:-5]] = rows
mt.sort()
fmt = lambda t: time.strftime('%Y-%m-%d %H:%M', time.gmtime(t + 9 * 3600))
info['mtimeKST'] = {'min': fmt(mt[0]), 'p10': fmt(mt[len(mt) // 10]), 'median': fmt(mt[len(mt) // 2]), 'p90': fmt(mt[len(mt) * 9 // 10]), 'max': fmt(mt[-1])}
info['kospiMtimeKST'] = fmt(os.path.getmtime(os.path.join(src, 'KOSPI.json')))
info['lastBarDays'] = sorted(lastday.items(), key=lambda x: -x[1])[:6]
fl = [os.path.getmtime(os.path.join(src, 'flows', f)) for f in os.listdir(os.path.join(src, 'flows'))] if os.path.isdir(os.path.join(src, 'flows')) else []
if fl:
    fl.sort(); info['flowsMtimeKST'] = {'min': fmt(fl[0]), 'median': fmt(fl[len(fl) // 2]), 'max': fmt(fl[-1]), 'n': len(fl)}
print(json.dumps(info, ensure_ascii=False), flush=True)

# 2. Bars that contradict themselves (close or open outside the day's high-low) in the cache, before and after NXT.
bad = defaultdict(lambda: [0, 0])
for sym, rows in series.items():
    for d, o, h, l, c, v in rows:
        k = 'after' if d >= NXT else 'before'
        bad[k][1] += 1
        if c > h * 1.0001 or c < l * 0.9999 or o > h * 1.0001 or o < l * 0.9999:
            bad[k][0] += 1
info['selfContradict'] = {k: {'bad': v[0], 'bars': v[1]} for k, v in bad.items()}

# 3. Stocks to compare: listed on the cache's last day, 20-day average trading value >= MINTV.
pick = []
for sym, rows in series.items():
    if len(rows) < 30 or rows[-1][0] != last:
        continue
    tv = sum(r[4] * r[5] for r in rows[-20:]) / 20
    if tv >= MINTV:
        pick.append((tv, sym))
pick.sort(reverse=True)
syms = [s for _, s in pick]
print('compare', len(syms), 'stocks, last day', last, flush=True)


def grab(tickers):
    for attempt in range(4):
        try:
            return yf.download(tickers, start='2015-01-01', interval='1d', group_by='ticker', auto_adjust=False,
                               actions=False, threads=True, progress=False)
        except Exception as e:
            print('retry', attempt, str(e)[:120], flush=True); time.sleep(15 * (attempt + 1))
    return None


def frame(df, t):
    try:
        x = df[t] if isinstance(df.columns, pd.MultiIndex) else df
    except KeyError:
        return None
    x = x.dropna(subset=['Open', 'High', 'Low', 'Close'])
    return x if len(x) > 20 else None


yahoo = {}
todo = list(syms)
for rnd in range(4):  # Yahoo sometimes refuses part of a batch: ask again for what is missing
    miss = []
    for i in range(0, len(todo), 40):
        part = todo[i:i + 40]
        for suf in ('.KS', '.KQ'):
            need = [s for s in part if s not in yahoo]
            if not need:
                break
            df = grab([s + suf for s in need])
            if df is None:
                continue
            for s in need:
                x = frame(df, s + suf)
                if x is not None:
                    yahoo[s] = x
        miss += [s for s in part if s not in yahoo]
        time.sleep(1)
    todo = miss
    print('round', rnd, 'have', len(yahoo), 'missing', len(todo), flush=True)
    if not todo:
        break
    time.sleep(30)
info['yahooStocks'] = len(yahoo); info['yahooMissing'] = len(todo)


def yrows(x):
    return {int(t.strftime('%Y%m%d')): (float(o), float(h), float(l), float(c), float(v))
            for t, o, h, l, c, v in zip(x.index, x['Open'], x['High'], x['Low'], x['Close'], x['Volume'])}


# 4. Day-by-day comparison. Naver adjusts old prices for splits and rights issues, Yahoo only for splits, so each
# day is compared after dividing by the stock's own running median ratio (21 days around it).
month = defaultdict(lambda: np.zeros(8))   # compared, close off, open off, high off, low off, volume off, any price off, replaced
devs_after, devs_before = [], []
recent = defaultdict(lambda: [0, 0])
per_stock = {}
examples = []
replaced_total = defaultdict(int)
for sym in syms:
    if sym not in yahoo:
        continue
    y = yrows(yahoo[sym])
    rows = series[sym]
    idx = [i for i, r in enumerate(rows) if r[0] in y and r[0] >= 20150101]
    if len(idx) < 30:
        continue
    ratio = np.array([rows[i][4] / y[rows[i][0]][3] for i in idx])
    scale = pd.Series(ratio).rolling(21, center=True, min_periods=5).median().to_numpy()
    new = [list(r) for r in rows]
    n_off = n_cmp = 0
    for k, i in enumerate(idx):
        d, o, h, l, c, v = rows[i]
        yo, yh, yl, yc, yv = y[d]
        s = scale[k]
        if not s or yc <= 0:
            continue
        dc, do, dh, dl = c / (yc * s) - 1, o / (yo * s) - 1, h / (yh * s) - 1, l / (yl * s) - 1
        dv = (v * s / yv - 1) if yv > 0 else 0
        m = month[d // 100]
        m[0] += 1
        offs = [abs(dc) > TH, abs(do) > TH, abs(dh) > TH, abs(dl) > TH, abs(dv) > 0.01]
        for j, f in enumerate(offs):
            m[j + 1] += f
        anyp = offs[0] or offs[1] or offs[2] or offs[3]
        m[6] += anyp
        n_cmp += 1; n_off += offs[0]
        (devs_after if d >= NXT else devs_before).append(dc)
        if d >= int(time.strftime('%Y%m%d', time.gmtime(time.time() - 45 * 86400))):
            recent[d][0] += 1; recent[d][1] += offs[0]
        if offs[0] and len(examples) < 400 and d >= 20251201:
            examples.append([sym, d, c, round(yc * s, 1), round(dc * 100, 2)])
        sane = yl <= min(yo, yc) * 1.0001 and yh >= max(yo, yc) * 0.9999 and yl > 0
        if d >= FIX_FROM and (FIX_ALL or anyp or offs[4]) and sane:
            new[i] = [d, round(yo * s, 2), round(yh * s, 2), round(yl * s, 2), round(yc * s, 2), round(yv / s) if yv > 0 else v]
            m[7] += 1
            replaced_total['after' if d >= NXT else 'before'] += 1
    per_stock[sym] = [n_cmp, n_off]
    if new != rows:
        json.dump(new, open(os.path.join(patch, sym + '.json'), 'w'))


def q(a, p):
    a = sorted(abs(x) for x in a)
    return a[min(len(a) - 1, int(len(a) * p))] if a else 0


def share(a, th):
    return sum(abs(x) > th for x in a) / len(a) if a else 0


info['closeDev'] = {
    'before': {'n': len(devs_before), 'off0.3': share(devs_before, TH), 'off1': share(devs_before, 0.01), 'off3': share(devs_before, 0.03),
               'medianOffAbs': statistics.median([abs(x) for x in devs_before if abs(x) > TH]) if share(devs_before, TH) else 0, 'p99': q(devs_before, 0.99)},
    'after': {'n': len(devs_after), 'off0.3': share(devs_after, TH), 'off1': share(devs_after, 0.01), 'off3': share(devs_after, 0.03),
              'medianOffAbs': statistics.median([abs(x) for x in devs_after if abs(x) > TH]) if share(devs_after, TH) else 0, 'p99': q(devs_after, 0.99),
              'up': sum(x > TH for x in devs_after), 'down': sum(x < -TH for x in devs_after)},
}
info['replaced'] = dict(replaced_total)
info['patchedFiles'] = len(os.listdir(patch))
info['months'] = {str(k): [int(x) for x in v] for k, v in sorted(month.items())}
info['recentDays'] = {str(k): v for k, v in sorted(recent.items())}
info['examples'] = examples[:60]
info['stocksCompared'] = len(per_stock)
info['stocksOff5pctDays'] = sum(1 for v in per_stock.values() if v[0] and v[1] / v[0] > 0.05)

# 5. Probes for a few dozen of the most traded stocks: today's Naver chart against the cache and Yahoo, and the
# fields of Naver's mobile price and investor-trend pages (which source a fix could use).
def get(url, enc='utf-8'):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20) as r:
            return r.read().decode(enc, 'replace')
    except Exception as e:
        return 'ERR ' + str(e)[:80]


probe = []
for sym in syms[:30]:
    body = get(f'https://fchart.stock.naver.com/sise.nhn?symbol={sym}&timeframe=day&count=60&requestType=0', 'euc-kr')
    now = {}
    for part in body.split('item data="')[1:]:
        d, rest = part.split('|', 1)
        vals = rest.split('"')[0].split('|')
        now[int(d)] = float(vals[3])
    cache = {r[0]: r[4] for r in series[sym][-60:]}
    y = yrows(yahoo[sym]) if sym in yahoo else {}
    days = sorted(set(now) & set(cache) & set(y))[-40:]
    p = {'sym': sym, 'days': len(days),
         'nowVsCacheOff': sum(abs(now[d] / cache[d] - 1) > TH for d in days),
         'nowVsYahooOff': sum(abs(now[d] / y[d][3] - 1) > TH for d in days),
         'cacheVsYahooOff': sum(abs(cache[d] / y[d][3] - 1) > TH for d in days)}
    pr = get(f'https://m.stock.naver.com/api/stock/{sym}/price?pageSize=40&page=1')
    try:
        rows = json.loads(pr)
        p['priceKeys'] = sorted(rows[0].keys()) if rows else []
        mp = {int(str(r.get('localTradedAt', ''))[:10].replace('-', '')): float(str(r.get('closePrice', '0')).replace(',', '')) for r in rows}
        dd = [d for d in days if d in mp]
        p['mPriceVsYahooOff'] = sum(abs(mp[d] / y[d][3] - 1) > TH for d in dd); p['mPriceDays'] = len(dd)
        p['mPriceVsCacheOff'] = sum(abs(mp[d] / cache[d] - 1) > TH for d in dd)
    except Exception as e:
        p['priceErr'] = pr[:120]
    tr = get(f'https://m.stock.naver.com/api/stock/{sym}/trend?pageSize=40')
    try:
        rows = json.loads(tr)
        p['trendKeys'] = sorted(rows[0].keys()) if rows else []
        mp = {int(r['bizdate']): float(str(r.get('closePrice', '0')).replace(',', '')) for r in rows if r.get('closePrice')}
        dd = [d for d in days if d in mp]
        p['trendVsYahooOff'] = sum(abs(mp[d] / y[d][3] - 1) > TH for d in dd); p['trendDays'] = len(dd)
        p['trendVsCacheOff'] = sum(abs(mp[d] / cache[d] - 1) > TH for d in dd)
        vv = {int(r['bizdate']): float(str(r.get('accumulatedTradingVolume', '0')).replace(',', '')) for r in rows if r.get('accumulatedTradingVolume')}
        dv = [vv[d] / y[d][4] for d in dd if d in vv and y[d][4] > 0]
        p['trendVolOverYahoo'] = round(statistics.median(dv), 3) if dv else None
    except Exception as e:
        p['trendErr'] = tr[:120]
    probe.append(p)
    time.sleep(0.5)
info['probe'] = probe

# 6. The two index files against Yahoo's indices.
for ix, t in (('KOSPI', '^KS11'), ('KOSDAQ', '^KQ11')):
    try:
        bars = json.load(open(os.path.join(src, f'{ix}.json')))
        df = yf.download(t, start='2015-01-01', interval='1d', auto_adjust=False, progress=False)
        if isinstance(df.columns, pd.MultiIndex):
            df.columns = df.columns.get_level_values(0)
        y = {int(t2.strftime('%Y%m%d')): float(c) for t2, c in zip(df.index, df['Close'])}
        d = [b[4] / y[b[0]] - 1 for b in bars if b[0] in y and y[b[0]] > 0]
        da = [b[4] / y[b[0]] - 1 for b in bars if b[0] in y and y[b[0]] > 0 and b[0] >= NXT]
        info[ix] = {'days': len(d), 'off0.1': sum(abs(x) > 0.001 for x in d), 'offAfterNXT': sum(abs(x) > 0.001 for x in da), 'max': max(abs(x) for x in d) if d else None}
    except Exception as e:
        info[ix] = {'err': str(e)[:120]}

gt = []
for sym, d, krx in GT:
    d = int(d); row = next((r for r in series.get(sym, []) if r[0] == d), None)
    yv = yrows(yahoo[sym]).get(d) if sym in yahoo else None
    gt.append({'sym': sym, 'day': d, 'krxNews': float(krx), 'cache': row, 'yahoo': [round(v, 1) for v in yv] if yv else None})
info['groundTruth'] = gt
print('ground truth', json.dumps(gt), flush=True)
info['fixFrom'] = FIX_FROM; info['fixAll'] = FIX_ALL
json.dump(info, open(os.path.join(out, 'check.json'), 'w'), ensure_ascii=False, indent=1, default=lambda o: o.item() if hasattr(o, 'item') else str(o))

# 7. Short report.
pct = lambda x: f'{x * 100:.1f}%'
cd = info['closeDev']
L = [f'# 일봉 종가 점검 {label} (2026-12-31)', '',
     f"**비교 대상: 캐시의 마지막 날({last}) 상장, 20일 평균 거래대금 {MINTV / 1e8:.0f}억 원 이상 {len(syms)}종목 중 야후에 있는 {len(yahoo)}종목 · 기간 2015-01~{last} · 기준: 야후 일봉(KRX), 0.3% 넘게 다르면 다름**", '',
     f"캐시 파일 수정 시각(KST): {info['mtimeKST']}", f"코스피 파일 {info['kospiMtimeKST']}, 마지막 봉 날짜별 종목 수 {info['lastBarDays']}", '',
     '| 구간 | 비교한 종목·일 | 종가 0.3% 넘게 다름 | 1% 넘게 | 3% 넘게 | 다른 날의 차이 중앙값 | 99% 지점 |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: |']
for k, name in (('before', '2015-01~2025-03-03 (넥스트레이드 전)'), ('after', '2025-03-04~ (넥스트레이드 뒤)')):
    c = cd[k]
    L.append(f"| {name} | {c['n']:,} | {pct(c['off0.3'])} | {pct(c['off1'])} | {pct(c['off3'])} | {pct(c['medianOffAbs'])} | {pct(c['p99'])} |")
L += ['', '| 달 | 비교 | 종가 다름 | 시가 다름 | 고가 다름 | 저가 다름 | 거래량 1% 넘게 다름 |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: |']
for k, v in sorted(month.items()):
    if k >= 202409 or k % 100 == 6:
        L.append(f'| {k} | {int(v[0]):,} | {pct(v[1] / v[0])} | {pct(v[2] / v[0])} | {pct(v[3] / v[0])} | {pct(v[4] / v[0])} | {pct(v[5] / v[0])} |')
L += ['', f"고친 날(야후 봉으로 바꿈): {dict(replaced_total)}, 바꾼 파일 {info['patchedFiles']}개", f"봉 안에서 종가·시가가 고가~저가 밖인 봉: {info['selfContradict']}",
      f"지수: 코스피 {info.get('KOSPI')}, 코스닥 {info.get('KOSDAQ')}", '', '## 지금 네이버에서 다시 받은 값과 다른 페이지(거래대금 상위 30종목, 최근 40일)', '',
      '| 종목 | 비교일 | 지금 차트≠캐시 | 지금 차트≠야후 | 캐시≠야후 | 모바일 시세≠야후 | 수급 페이지≠야후 | 수급 거래량/야후 |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |']
for p in probe:
    L.append(f"| {p['sym']} | {p['days']} | {p['nowVsCacheOff']} | {p['nowVsYahooOff']} | {p['cacheVsYahooOff']} | {p.get('mPriceVsYahooOff', '-')}/{p.get('mPriceDays', '-')} | {p.get('trendVsYahooOff', '-')}/{p.get('trendDays', '-')} | {p.get('trendVolOverYahoo', '-')} |")
L += ['', '## 뉴스로 확인한 정규장 종가와 비교', '', '| 종목 | 날짜 | 뉴스의 정규장 종가 | 캐시(네이버) 시·고·저·종 | 야후 시·고·저·종 |', '| --- | --- | ---: | --- | --- |']
for g in gt:
    L.append(f"| {g['sym']} | {g['day']} | {g['krxNews']:,.0f} | {g['cache'][1:5] if g['cache'] else '-'} | {g['yahoo'][:4] if g['yahoo'] else '-'} |")
L += ['', '최근 날짜별 (비교 종목, 종가 다름):', ' '.join(f'{k}:{v[1]}/{v[0]}' for k, v in sorted(recent.items()))]
open(os.path.join(out, 'check.md'), 'w').write('\n'.join(L) + '\n')
print('\n'.join(L[:30]), flush=True)
