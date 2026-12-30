"""Chart-image CNN in the style of Jiang, Kelly and Xiu (2023), "(Re-)Imag(in)ing Price Trends" (한서님 12/30: "CNN부터 해 봐").

Usage: python scripts/hackathon-cnn.py <daily cache dir> <report dir> <scores.json>

Each stock-day becomes a 64 x 60 black-and-white picture of the last 20 sessions: three pixels per day
(open tick, high-low bar, close tick), the 20-day moving average as dots, and volume bars along the bottom.
A small CNN learns whether the close five sessions later is above today's close.

No look-ahead: model A learns only from days up to A_END (2019) and scores 2020-2022; model B learns only from
days up to B_END (2022) and scores 2023 onward. Labels of the last training days end before the scored period.
The universe is every stock with a 20-day average trading value of at least MINTV won (10억), a price of at least
1,000 won, trades on each of the last five sessions and 250 sessions of history, delisted names included.
Runs on CPU (no paid GPU or API). To fit the free runner the network is narrower than the paper's
(32/64/128 channels by default instead of 64/128/256) and each model sees TRAIN_N sampled pictures, not every one.
"""
import json, os, sys, time, math
import numpy as np
import torch
import torch.nn as nn

t0 = time.time()
def log(*a):
    print(f'[{time.time() - t0:.0f}s]', *a, flush=True)

SRC, OUT, SCORES = sys.argv[1], sys.argv[2], sys.argv[3]
# MODEL=A or B trains and scores one half on its own runner and writes OUT/part_<X>.json; MODEL=merge reads both
# parts from SRC and writes the scores and the report; MODEL=both (default) does everything in one run.
MODEL = os.environ.get('MODEL', 'both')
LR = float(os.environ.get('LR', '1e-4'))
TRAIN_BUDGET = float(os.environ.get('TRAIN_BUDGET', '1e9'))  # minutes from the start; no new epoch past it

MINTV = float(os.environ.get('MINTV', '1e9'))
TRAIN_N = int(os.environ.get('TRAIN_N', '100000'))
EPOCHS = int(os.environ.get('EPOCHS', '5'))
A_END = int(os.environ.get('A_END', '20191231'))
B_END = int(os.environ.get('B_END', '20221231'))
SCORE_A_FROM = int(os.environ.get('SCORE_A_FROM', '20200101'))
CH = [int(x) for x in os.environ.get('CH', '32,64,128').split(',')]
torch.set_num_threads(int(os.environ.get('THREADS', str(os.cpu_count() or 2))))
rng = np.random.default_rng(7)
torch.manual_seed(7)

COSTS = {'0.23%': 2 * 0.00015 + 0.002, '0.41%': 2 * 0.00015 + 0.0018 + 2 * 0.001, '0.90%': 2 * 0.0035 + 0.002}
pc = lambda x: '-' if x is None or not np.isfinite(x) else f'{x * 100:+.2f}%'
def report(info, evA, evB):
    TRAIN_N, EPOCHS, CH, A_END, B_END = info['trainN'], info['epochsMax'], info['channels'], info['aEnd'], info['bEnd']
    md = [f'# 차트 이미지 CNN 시험 ({time.strftime("%Y-%m-%d")})', '',
          f'**종목 범위: 전 종목 중 20일 평균 거래대금 {MINTV / 1e8:.0f}억 원 이상·주가 1,000원 이상·최근 5일 매일 거래(상장폐지 포함) · 비용: 왕복 0.23%·0.41%·0.90% · 기간: 학습 A ~{A_END}, 점수 A {info["scoredFrom"]}~{B_END}, 학습 B ~{B_END}, 점수 B ~{info["scoredTo"]}**', '',
          f'Jiang·Kelly·Xiu(2023) 방식의 20일 흑백 차트(64×60, 봉·20일선·거래량)로 "5거래일 뒤 종가가 오늘보다 높을까"를 학습했어요. 채널은 {"/".join(map(str, CH))}(논문 64/128/256), 모델마다 그림 {TRAIN_N:,}장을 뽑아 최대 {EPOCHS}번 돌렸어요. 무료 CPU로 걸린 시간 {info["seconds"] / 60:.0f}분.', '',
          '| 구간 | 건수 | 맞힌 비율 | AUC | 실제 상승 비율 | 상위 10% − 하위 10%(5일, 비용 전) | t | 상위 10% − 전체 | t |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |']
    for lab, ev in (('2020~2022 (모델 A)', evA), ('2023~ (모델 B)', evB)):
        md.append(f'| {lab} | {ev["n"]:,} | {ev["acc"] * 100:.1f}% | {ev["auc"]:.3f} | {ev["upShare"] * 100:.1f}% | {pc(ev["spread"])} | {ev["tSpread"]:.1f} | {pc(ev["topOverAll"])} | {ev["tTopOverAll"]:.1f} |')
    md += ['', '### 점수 10단계별 5일 수익(다음 날 시가 매수 → 5일째 종가, 겹치지 않게 5일마다)', '',
           '| 단계(낮음→높음) | ' + ' | '.join(str(k + 1) for k in range(10)) + ' |', '| --- |' + ' ---: |' * 10]
    for lab, ev in (('2023~ 비용 전', evB),):
        md.append(f'| {lab} | ' + ' | '.join(pc(x) for x in ev['decileGross']) + ' |')
    for cn, cv in COSTS.items():
        md.append(f'| 2023~ 비용 {cn} 뒤 | ' + ' | '.join(pc(x - cv) for x in evB['decileGross']) + ' |')
    md += ['', f'같은 날 전체 종목 평균(비용 전): {pc(evB["allGross"])}. 연도별 맞힌 비율·AUC: ' + ', '.join(f'{y} {v["acc"] * 100:.1f}%/{v["auc"]:.3f}' for y, v in {**evA['byYear'], **evB['byYear']}.items()), '']
    open(os.path.join(OUT, 'cnn.md'), 'w').write('\n'.join(md) + '\n')
    print('\n'.join(md))

if MODEL == 'merge':
    parts = {k: json.load(open(os.path.join(SRC, f'part_{k}.json'))) for k in ('A', 'B')}
    assert parts['A']['syms'] == parts['B']['syms']
    os.makedirs(os.path.dirname(SCORES) or '.', exist_ok=True)
    json.dump({'syms': parts['A']['syms'], 'days': {**parts['A']['days'], **parts['B']['days']}}, open(SCORES, 'w'))
    iA, iB = parts['A']['info'], parts['B']['info']
    info = {**iA, 'modelA': iA['model'], 'modelB': iB['model'], 'evalA': iA['eval'], 'evalB': iB['eval'], 'seconds': iA['seconds'] + iB['seconds'], 'secondsWall': max(iA['seconds'], iB['seconds']),
            'scoredFrom': iA['scoredFrom'], 'scoredTo': iB['scoredTo']}
    for k in ('model', 'eval'):
        info.pop(k, None)
    os.makedirs(OUT, exist_ok=True)
    json.dump(info, open(os.path.join(OUT, 'cnn.json'), 'w'))
    report(info, info['evalA'], info['evalB'])
    sys.exit(0)

# ---------- data
kospi = json.load(open(os.path.join(SRC, 'KOSPI.json')))
cal = np.array([r[0] for r in kospi]); T = len(cal); at = {d: i for i, d in enumerate(cal)}
files = sorted(f for f in os.listdir(os.path.join(SRC, 'prices')) if f.endswith('.json'))
syms, cols = [], []
O = np.full((T, len(files)), np.nan, np.float32); H = O.copy(); L = O.copy(); C = O.copy(); V = O.copy()
for f in files:
    rows = json.load(open(os.path.join(SRC, 'prices', f)))
    if len(rows) < 260:
        continue
    j = len(syms); syms.append(f[:-5])
    for d, o, h, l, c, v in rows:
        i = at.get(d)
        if i is not None:
            O[i, j], H[i, j], L[i, j], C[i, j], V[i, j] = o, h, l, c, v
S = len(syms)
O, H, L, C, V = O[:, :S], H[:, :S], L[:, :S], C[:, :S], V[:, :S]
log('stocks', S, 'sessions', T, cal[0], cal[-1])

ok = np.isfinite(C) & (C > 0) & np.isfinite(O) & (O > 0) & np.isfinite(H) & np.isfinite(L)
okc = np.cumsum(ok, 0)
def wsum(x, n):
    """sum over the last n rows, NaN where any is missing"""
    z = np.where(np.isfinite(x), x, 0.0).astype(np.float64); cs = np.cumsum(z, 0)
    out = np.full_like(cs, np.nan); out[n - 1:] = cs[n - 1:] - np.vstack([np.zeros((1, x.shape[1])), cs[:-n]])
    cnt = np.zeros_like(cs); cnt[n - 1:] = okc[n - 1:] - np.vstack([np.zeros((1, x.shape[1])), okc[:-n]])
    out[cnt < n] = np.nan
    return out
tv20 = wsum(C * V, 20) / 20
ma20 = (wsum(C, 20) / 20).astype(np.float32)
traded5 = np.zeros_like(ok)
vpos = np.isfinite(V) & (V > 0)
vc = np.cumsum(vpos, 0); traded5[5:] = (vc[5:] - vc[:-5]) == 5
# a 20-day picture also needs 20 days of the moving average, so 39 sessions in a row
full39 = np.zeros_like(ok); full39[38:] = (okc[38:] - np.vstack([np.zeros((1, S)), okc[:-39]])) == 39
U = (tv20 >= MINTV) & (C >= 1000) & traded5 & full39 & (okc >= 250)
U[:260] = False
fwd5 = np.full_like(C, np.nan); fwd5[:-5] = C[5:] / C[:-5] - 1          # label: close t+5 over close t
Onext = np.vstack([O[1:], np.full((1, S), np.nan, np.float32)])
trade5 = np.full_like(C, np.nan); trade5[:-5] = C[5:] / Onext[:-5] - 1  # buy open t+1, sell close t+5
log('universe per day median', int(np.median(U[260:].sum(1))))

# ---------- pictures
ROWS, PH = 64, 51  # price area rows 0-50, volume rows 52-63
def pictures(ts, ss):
    n = len(ts); d = np.arange(-19, 1)
    ti = ts[:, None] + d[None, :]
    o, h, l, c, v, m = (X[ti, ss[:, None]] for X in (O, H, L, C, V, ma20))
    lo = np.minimum(l.min(1), m.min(1))[:, None]; hi = np.maximum(h.max(1), m.max(1))[:, None]
    span = np.maximum(hi - lo, 1e-6)
    y = lambda p: np.clip(np.rint((hi - p) / span * (PH - 1)), 0, PH - 1).astype(np.int64)
    yo, yh, yl, yc, ym = y(o), y(h), y(l), y(c), y(m)
    vmax = np.maximum(np.nanmax(v, 1), 1)[:, None]
    vh = np.rint(np.nan_to_num(v) / vmax * 11).astype(np.int64)
    img = np.zeros((n, ROWS, 60), np.uint8)
    r = np.arange(ROWS)[None, :, None]
    bar = (r >= yh[:, None, :]) & (r <= yl[:, None, :])
    vol = (r >= (ROWS - vh)[:, None, :]) & (r >= PH + 1) & (vh[:, None, :] > 0)
    img[:, :, 1::3] = (bar | vol) * 255
    ni = np.repeat(np.arange(n), 20); di = np.tile(np.arange(20), n)
    img[ni, yo.ravel(), 3 * di] = 255
    img[ni, yc.ravel(), 3 * di + 2] = 255
    img[ni, ym.ravel(), 3 * di + 1] = 255
    return img

# ---------- model (the paper's 20-day layout, narrower)
class Net(nn.Module):
    def __init__(self):
        super().__init__()
        def block(i, o, **k):
            return nn.Sequential(nn.Conv2d(i, o, (5, 3), **k), nn.BatchNorm2d(o), nn.LeakyReLU(0.01), nn.MaxPool2d((2, 1)))
        self.f = nn.Sequential(block(1, CH[0], stride=(3, 1), dilation=(2, 1), padding=(12, 1)), block(CH[0], CH[1], padding=(2, 1)), block(CH[1], CH[2], padding=(2, 1)))
        with torch.no_grad():
            k = self.f(torch.zeros(1, 1, ROWS, 60)).numel()
        self.h = nn.Sequential(nn.Flatten(), nn.Dropout(0.5), nn.Linear(k, 2))
        for mod in self.modules():
            if isinstance(mod, (nn.Conv2d, nn.Linear)):
                nn.init.xavier_uniform_(mod.weight)
    def forward(self, x):
        return self.h(self.f(x))

def tensor(img):
    return torch.from_numpy(img).float().div_(255).unsqueeze(1)

def train(end_day):
    tmax = int(np.searchsorted(cal, end_day, 'right')) - 1 - 5   # the label's close t+5 stays on or before end_day
    cand = np.argwhere(U[:tmax + 1] & np.isfinite(fwd5[:tmax + 1]))
    pick = cand[rng.choice(len(cand), size=min(TRAIN_N, len(cand)), replace=False)]
    ts, ss = pick[:, 0], pick[:, 1]
    X = pictures(ts, ss); Y = (fwd5[ts, ss] > 0).astype(np.int64)
    log(f'train up to {end_day}: {len(cand)} candidates, {len(ts)} pictures, {Y.mean():.3f} up')
    idx = rng.permutation(len(ts)); nv = len(ts) // 5
    va, tr = idx[:nv], idx[nv:]
    w = torch.tensor([1 / max(1e-6, 1 - Y[tr].mean()), 1 / max(1e-6, Y[tr].mean())], dtype=torch.float32); w = w / w.sum() * 2
    net = Net(); opt = torch.optim.Adam(net.parameters(), lr=LR); lossf = nn.CrossEntropyLoss(weight=w)
    best, best_state, bad, hist = 1e9, None, 0, []
    stopped = ''
    for ep in range(EPOCHS):
        if hist and (time.time() - t0) / 60 + hist[-1]['minutes'] > TRAIN_BUDGET:
            stopped = f'시간 한도({TRAIN_BUDGET:.0f}분)로 {ep}번에서 멈춤'; log(stopped); break
        e0 = time.time()
        net.train(); perm = rng.permutation(tr); tl = 0
        for b in range(0, len(perm), 128):
            bi = perm[b:b + 128]
            opt.zero_grad(); loss = lossf(net(tensor(X[bi])), torch.from_numpy(Y[bi])); loss.backward(); opt.step(); tl += loss.item() * len(bi)
        net.eval(); vl, acc = 0, 0
        with torch.no_grad():
            for b in range(0, len(va), 1024):
                bi = va[b:b + 1024]; out = net(tensor(X[bi])); vl += lossf(out, torch.from_numpy(Y[bi])).item() * len(bi); acc += (out.argmax(1).numpy() == Y[bi]).sum()
        vl /= len(va); hist.append({'epoch': ep + 1, 'train': tl / len(tr), 'val': vl, 'valAcc': float(acc / len(va)), 'minutes': (time.time() - e0) / 60})
        log('epoch', hist[-1])
        if vl < best - 1e-4:
            best, best_state, bad = vl, {k: v.clone() for k, v in net.state_dict().items()}, 0
        else:
            bad += 1
            if bad >= 2:
                break
    net.load_state_dict(best_state); net.eval()
    return net, {'stopped': stopped, 'bestVal': best, 'end': end_day, 'pictures': int(len(ts)), 'candidates': int(len(cand)), 'upShare': float(Y.mean()), 'epochs': hist}

def score(net, d_from, d_to):
    t_from, t_to = int(np.searchsorted(cal, d_from)), int(np.searchsorted(cal, d_to, 'right')) - 1
    res = {}
    with torch.no_grad():
        for t in range(max(t_from, 260), t_to + 1):
            ss = np.flatnonzero(U[t])
            if not len(ss):
                continue
            p = []
            for b in range(0, len(ss), 2048):
                sb = ss[b:b + 2048]; p.append(torch.softmax(net(tensor(pictures(np.full(len(sb), t), sb))), 1)[:, 1].numpy())
            res[t] = (ss, np.concatenate(p))
    return res

def auc(p, y):
    o = np.argsort(p); r = np.empty(len(p)); r[o] = np.arange(1, len(p) + 1)
    n1 = y.sum(); n0 = len(y) - n1
    return float((r[y == 1].sum() - n1 * (n1 + 1) / 2) / max(1, n1 * n0))
def evaluate(days, sc=None):
    sc = sc if sc is not None else SC
    P, Yv, R, D, DEC = [], [], [], [], []
    for t in days:
        ss, p = sc[t]; f = fwd5[t, ss]; g = trade5[t, ss]; m = np.isfinite(f) & np.isfinite(g)
        if m.sum() < 20:
            continue
        ss, p, f, g = ss[m], p[m], f[m], g[m]
        dec = np.minimum(9, (np.argsort(np.argsort(p)) * 10) // len(p))
        P.append(p); Yv.append((f > 0).astype(int)); R.append(g); D.append(np.full(len(p), t)); DEC.append(dec)
    P, Yv, R, D, DEC = map(np.concatenate, (P, Yv, R, D, DEC))
    out = {'n': int(len(P)), 'days': int(len(np.unique(D))), 'acc': float(((P > 0.5) == Yv).mean()), 'auc': auc(P, Yv), 'upShare': float(Yv.mean()), 'predUpShare': float((P > 0.5).mean())}
    # decile returns: buy next open, sell close t+5, averaged per day first, every fifth day so the 5-day holds do not overlap
    ud = np.unique(D); keep = set(ud[::5].tolist())
    dec_ret = []
    for k in range(10):
        per = [R[(D == t) & (DEC == k)].mean() for t in ud if t in keep and ((D == t) & (DEC == k)).any()]
        dec_ret.append(per)
    allr = [R[D == t].mean() for t in ud if t in keep]
    out['decileGross'] = [float(np.mean(x)) for x in dec_ret]
    spread = np.array(dec_ret[9]) - np.array(dec_ret[0]) if len(dec_ret[9]) == len(dec_ret[0]) else np.array([np.nan])
    topx = np.array(dec_ret[9]) - np.array(allr) if len(dec_ret[9]) == len(allr) else np.array([np.nan])
    tt = lambda x: float(np.mean(x) / (np.std(x, ddof=1) / math.sqrt(len(x)))) if len(x) > 2 else float('nan')
    out.update({'allGross': float(np.mean(allr)), 'spread': float(np.mean(spread)), 'tSpread': tt(spread), 'topOverAll': float(np.mean(topx)), 'tTopOverAll': tt(topx), 'periods': len(allr)})
    out['byYear'] = {}
    for y in sorted(set((cal[ud] // 10000).tolist())):
        m = (cal[D] // 10000) == y
        if m.sum() > 100:
            out['byYear'][int(y)] = {'n': int(m.sum()), 'acc': float(((P[m] > 0.5) == Yv[m]).mean()), 'auc': auc(P[m], Yv[m])}
    return out

base_info = {'method': 'gnm-hackathon-cnn-v2', 'minTv': MINTV, 'trainN': TRAIN_N, 'epochsMax': EPOCHS, 'channels': CH, 'lr': LR, 'picture': [ROWS, 60], 'aEnd': A_END, 'bEnd': B_END}
def pack(sc):
    return {int(cal[t]): [ss.tolist(), np.rint(p * 10000).astype(int).tolist()] for t, (ss, p) in sc.items()}
b_from = int(cal[min(T - 1, int(np.searchsorted(cal, B_END, 'right')))])
if MODEL in ('A', 'B'):
    net, mi = train(A_END if MODEL == 'A' else B_END)
    sc = score(net, SCORE_A_FROM, B_END) if MODEL == 'A' else score(net, b_from, int(cal[-1]))
    log('scored', MODEL, len(sc), 'days')
    ev = evaluate(sorted(sc), sc)
    log(MODEL, {k: ev[k] for k in ('n', 'acc', 'auc', 'spread', 'tSpread')})
    os.makedirs(OUT, exist_ok=True)
    json.dump({'syms': syms, 'days': pack(sc), 'info': {**base_info, 'model': mi, 'eval': ev, 'seconds': time.time() - t0, 'scoredFrom': int(cal[min(sc)]), 'scoredTo': int(cal[max(sc)])}}, open(os.path.join(OUT, f'part_{MODEL}.json'), 'w'))
    sys.exit(0)

netA, infoA = train(A_END)
scA = score(netA, SCORE_A_FROM, B_END); log('scored A', len(scA), 'days')
netB, infoB = train(B_END)
scB = score(netB, b_from, int(cal[-1])); log('scored B', len(scB), 'days')
sc = {**scA, **scB}
evA, evB = evaluate(sorted(scA), scA), evaluate(sorted(scB), scB)
log('A', {k: evA[k] for k in ('n', 'acc', 'auc', 'spread', 'tSpread')}); log('B', {k: evB[k] for k in ('n', 'acc', 'auc', 'spread', 'tSpread')})
os.makedirs(os.path.dirname(SCORES) or '.', exist_ok=True)
json.dump({'syms': syms, 'days': pack(sc)}, open(SCORES, 'w'))
os.makedirs(OUT, exist_ok=True)
info = {**base_info, 'modelA': infoA, 'modelB': infoB, 'evalA': evA, 'evalB': evB, 'seconds': time.time() - t0, 'scoredFrom': int(cal[min(sc)]), 'scoredTo': int(cal[max(sc)])}
json.dump(info, open(os.path.join(OUT, 'cnn.json'), 'w'))
report(info, evA, evB)
