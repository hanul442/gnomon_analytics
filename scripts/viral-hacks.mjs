// Viral "AI trading hack" rules tested on Korean daily bars (한서님 12/30 자료집). Rules only, no AI, no paid data.
// Each rule is scored trade by trade (next open entry, stop before target when both are touched in one bar, gaps filled
// at the open) next to random stocks bought the same day with the same stop, target and time limit, before and after 2023.
// Also shows how a 90% win rate can be built from stop and target widths alone, how averaging down behaves, and how
// good the best of many random accounts looks after one month.
//   node --max-old-space-size=7000 scripts/viral-hacks.mjs [cacheDir] [outDir]
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
const CACHE = process.argv[2] ?? '.cache/eval', OUT = process.argv[3] ?? 'data/eval/viral-hacks';
const MINTV = Number(process.env.MINTV ?? 1e9), SPLIT = 20230101, COST = [0.0023, 0.0090], KB = 5;
const t0 = Date.now(), log = (...a) => console.error(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);
let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const quant = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };

const kospi = JSON.parse(await readFile(join(CACHE, 'KOSPI.json'), 'utf8'));
const cal = kospi.map((b) => b[0]), T = cal.length, at = new Map(cal.map((d, i) => [d, i])), KC = kospi.map((b) => b[4]);
const stocks = [];
for (const f of (await readdir(join(CACHE, 'prices'))).filter((x) => x.endsWith('.json')).sort()) {
  if (!/^\d{5}0\.json$/.test(f)) continue; // common shares only (preferred codes do not end in 0)
  const raw = JSON.parse(await readFile(join(CACHE, 'prices', f), 'utf8'));
  if (!raw.length || raw.length < 260) continue;
  const mk = () => new Float64Array(T).fill(NaN), s = { sym: f.slice(0, -5), O: mk(), H: mk(), L: mk(), C: mk(), V: mk(), last: -1 };
  for (const b of raw) { const i = at.get(b[0]); if (i === undefined || !(b[1] > 0) || !(b[4] > 0)) continue; s.O[i] = b[1]; s.H[i] = b[2]; s.L[i] = b[3]; s.C[i] = b[4]; s.V[i] = b[5]; if (i > s.last) s.last = i; }
  stocks.push(s);
}
log('stocks', stocks.length, 'sessions', T, cal[0], cal[T - 1]);

// ---------- indicators on each stock's own traded bars, written back to calendar slots
const uni = Array.from({ length: T }, () => []);
const EMAS = [5, 8, 9, 12, 13, 15, 20, 26, 30, 40, 55, 200];
for (const s of stocks) {
  const ix = []; for (let t = 0; t < T; t++) if (!Number.isNaN(s.C[t])) ix.push(t);
  const n = ix.length, c = ix.map((t) => s.C[t]), h = ix.map((t) => s.H[t]), l = ix.map((t) => s.L[t]), o = ix.map((t) => s.O[t]), v = ix.map((t) => s.V[t]);
  const ema = (src, p) => { const a = new Float64Array(n), k = 2 / (p + 1); a[0] = src[0]; for (let i = 1; i < n; i++) a[i] = src[i] * k + a[i - 1] * (1 - k); return a; };
  const E = Object.fromEntries(EMAS.map((p) => [p, ema(c, p)]));
  const macd = c.map((_, i) => E[12][i] - E[26][i]), sig = ema(macd, 9);
  const atr = new Float64Array(n), rsi = new Float64Array(n).fill(NaN), rsi2 = new Float64Array(n).fill(NaN);
  let ag = 0, al = 0, g2 = 0, l2 = 0; atr[0] = h[0] - l[0];
  for (let i = 1; i < n; i++) {
    const tr = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])), g = Math.max(0, c[i] - c[i - 1]), d = Math.max(0, c[i - 1] - c[i]);
    atr[i] = i < 10 ? (atr[i - 1] * i + tr) / (i + 1) : (atr[i - 1] * 9 + tr) / 10;
    ag = i <= 14 ? ag + g / 14 : (ag * 13 + g) / 14; al = i <= 14 ? al + d / 14 : (al * 13 + d) / 14; g2 = (g2 + g) / 2; l2 = (l2 + d) / 2;
    if (i >= 14) rsi[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al); rsi2[i] = l2 === 0 ? 100 : 100 - 100 / (1 + g2 / l2);
  }
  // supertrend(10,3)
  const st = new Int8Array(n), up = new Float64Array(n), dn = new Float64Array(n); st[0] = 1;
  for (let i = 0; i < n; i++) { const m = (h[i] + l[i]) / 2; let u = m + 3 * atr[i], d = m - 3 * atr[i]; if (i) { if (c[i - 1] < up[i - 1]) u = Math.min(u, up[i - 1]); if (c[i - 1] > dn[i - 1]) d = Math.max(d, dn[i - 1]); st[i] = c[i] > up[i - 1] ? 1 : c[i] < dn[i - 1] ? -1 : st[i - 1]; } up[i] = u; dn[i] = d; }
  // parabolic SAR(0.02,0.2)
  const sar = new Float64Array(n), sup = new Int8Array(n); let bull = true, af = 0.02, ep = h[0], ps = l[0]; sar[0] = ps; sup[0] = 1;
  for (let i = 1; i < n; i++) { ps += af * (ep - ps); if (bull) { ps = Math.min(ps, l[i - 1], l[Math.max(0, i - 2)]); if (l[i] < ps) { bull = false; ps = ep; ep = l[i]; af = 0.02; } else if (h[i] > ep) { ep = h[i]; af = Math.min(0.2, af + 0.02); } } else { ps = Math.max(ps, h[i - 1], h[Math.max(0, i - 2)]); if (h[i] > ps) { bull = true; ps = ep; ep = h[i]; af = 0.02; } else if (l[i] < ep) { ep = l[i]; af = Math.min(0.2, af + 0.02); } } sar[i] = ps; sup[i] = bull ? 1 : -1; }
  const ma = (i, p) => { let q = 0; for (let k = i - p + 1; k <= i; k++) q += c[k]; return q / p; };
  s.sigs = {}; s.flipDn = new Uint8Array(T); s.above5 = new Uint8Array(T); s.rsi70 = new Uint8Array(T); s.rs2 = new Float32Array(T).fill(NaN); s.a200 = new Int8Array(T); s.tv = new Float64Array(T); s.mx = new Float32Array(T); s.hi = new Float32Array(T).fill(NaN); s.r20 = new Float32Array(T).fill(NaN);
  for (let i = 0; i < n; i++) { const t = ix[i]; if (i && st[i] === -1 && st[i - 1] === 1) s.flipDn[t] = 1; if (i >= 5 && c[i] > ma(i, 5)) s.above5[t] = 1; if (rsi[i] >= 70) s.rsi70[t] = 1; }
  for (let i = 252; i < n; i++) {
    const t = ix[i]; if (t - ix[i - 4] !== 4) continue;
    let tv = 0, z = 0; for (let k = i - 19; k <= i; k++) tv += c[k] * v[k]; for (let k = i - 4; k <= i; k++) if (!(v[k] > 0)) z++;
    if (z || tv / 20 < MINTV || c[i] < 1000) continue;
    const si = stocks.indexOf(s); uni[t].push(si);
    let hi = 0; for (let k = i - 251; k <= i; k++) if (c[k] > hi) hi = c[k]; s.hi[t] = c[i] / hi; s.r20[t] = c[i] / c[i - 20] - 1; s.rs2[t] = rsi2[i]; s.a200[t] = c[i] > ma(i, 200) ? 1 : -1; s.tv[t] = tv / 20; let mx = 0; for (let k = i - 19; k <= i; k++) mx = Math.max(mx, c[k] / c[k - 1] - 1); s.mx[t] = mx;
    const e200 = E[200][i], low10 = Math.min(...l.slice(i - 9, i + 1)), add = (k, stop, R) => { const d = 1 - stop / c[i]; if (d < 0.005 || d > 0.3) return; (s.sigs[k] ??= []).push([t, d, R]); };
    if (macd[i] > sig[i] && macd[i - 1] <= sig[i - 1] && macd[i] < 0 && sig[i] < 0 && c[i] > e200 && c[i] - e200 <= 3 * atr[i]) add('macd', e200, 1.5);
    if (E[9][i] > E[15][i] && E[9][i - 1] <= E[15][i - 1]) add('ema915', low10, 2);
    const x8 = E[8][i] > E[13][i] && E[8][i - 1] <= E[13][i - 1]; if (x8 && E[5][i] > E[8][i] && E[5][i] > E[13][i] && sup[i] === 1) add('ema5813', low10, 3);
    const rb = [20, 30, 40, 55].map((p) => E[p][i]), rbLo = Math.min(...rb), rbHi = Math.max(...rb);
    if (c[i] > e200 && rbLo > e200 && rb[0] > rb[3] && l[i] <= rbHi && c[i] > o[i] && c[i] > c[i - 1] && Math.min(...rsi.slice(i - 5, i)) < 40) add('ribbon', low10, 2);
    if (st[i] === 1 && st[i - 1] === -1 && c[i] > e200) (s.sigs.super ??= []).push([t]);
    if (c[i] > ma(i, 200) && rsi2[i] < 10) (s.sigs.gptpull ??= []).push([t]);
    if (rsi[i] >= 30 && rsi[i - 1] < 30) (s.sigs.rsi30 ??= []).push([t]);
  }
}
log('indicators, median universe', quant(uni.filter((u) => u.length).map((u) => u.length), 0.5));

// ---------- one trade: buy the open of te, hold at most maxd sessions
const canBuy = (s, te) => { const o = s.O[te], p = s.C[te - 1]; return o > 0 && s.V[te] > 0 && p > 0 && o / p < 1.29 && o / p > 0.69; };
function trade(s, te, stop, tgt, maxd, exitSig) {
  const e = s.O[te], sl = stop ? e * (1 - stop) : 0, tp = tgt ? e * (1 + tgt) : Infinity; let lastC = e, d = 0;
  for (let t = te; t < te + maxd && t < T; t++) {
    d = t - te + 1; if (Number.isNaN(s.C[t])) { if (t > s.last) return [lastC / e - 1, d]; continue; }
    if (t > te && s.O[t] <= sl) return [s.O[t] / e - 1, d]; if (t > te && s.O[t] >= tp) return [s.O[t] / e - 1, d];
    if (s.L[t] <= sl) return [-stop, d]; if (s.H[t] >= tp) return [tgt, d];
    lastC = s.C[t]; if (exitSig && s[exitSig][t]) { const o = t + 1 < T ? s.O[t + 1] : NaN; return [(o > 0 ? o : lastC) / e - 1, d, 1]; }
  }
  return [lastC / e - 1, d];
}
// a random stock held just as long: to the close of day d, or to the next open when the rule sold there (Korean overnight returns differ from daytime ones)
function same(s, te, d, atOpen) { if (atOpen) { const o = s.O[te + d]; if (o > 0) return o / s.O[te] - 1; } return trade(s, te, 0, 0, d)[0]; }
const RULES = {
  macd: { name: 'MACD 0선 아래 교차 + 200일 지수이평 위 (승률 86% 주장)', max: 48 },
  ema915: { name: '9·15 지수이평 교차', max: 20 },
  ema5813: { name: '5·8·13 지수이평 + 파라볼릭 SAR', max: 20 },
  ribbon: { name: '이평선 리본 눌림 + 200일선 위 + RSI ("19527%" 영상, AI 신호는 양봉으로 대체)', max: 20 },
  super: { name: '슈퍼트렌드(10,3) 상승 전환 + 200일선 위', max: 60, sig: 'flipDn' },
  gptpull: { name: 'ChatGPT가 짠 눌림 규칙(상승 추세 + 과매도 → 반등 시 매도)', max: 10, sig: 'above5' },
  rsi30: { name: 'RSI 30 회복 매수, 70에서 매도', max: 60, sig: 'rsi70' },
};
// reference: five stocks a day with the best 52-week-high + 20-day-return rank (the trend idea the hackathon rule rests on)
const trend = []; for (let t = 260; t < T; t++) { if (KC[t] === undefined || !uni[t].length) continue; const u = uni[t], a = [...u].sort((x, y) => stocks[y].hi[t] - stocks[x].hi[t]), b = [...u].sort((x, y) => stocks[y].r20[t] - stocks[x].r20[t]), sc = new Map(); a.forEach((x, i) => sc.set(x, i)); b.forEach((x, i) => sc.set(x, sc.get(x) + i)); for (const si of [...u].sort((x, y) => sc.get(x) - sc.get(y)).slice(0, 5)) trend.push([si, t]); }
const per = (t) => (cal[t] < SPLIT ? 0 : 1);
function score(list) { // list of {t, r, b, d}
  return [0, 1].map((p) => {
    const x = list.filter((z) => per(z.t) === p); if (!x.length) return { n: 0 };
    const mo = new Map(); for (const z of x) { const k = Math.floor(cal[z.t] / 100); (mo.get(k) ?? mo.set(k, []).get(k)).push(z.r - z.b); }
    const m = [...mo.values()].map(mean), mm = mean(m), sd = Math.sqrt(m.reduce((a, y) => a + (y - mm) ** 2, 0) / (m.length - 1 || 1));
    return { n: x.length, win: x.filter((z) => z.r - COST[0] > 0).length / x.length, avgWin: mean(x.filter((z) => z.r > 0).map((z) => z.r)), avgLoss: mean(x.filter((z) => z.r <= 0).map((z) => z.r)), gross: mean(x.map((z) => z.r)), base: mean(x.map((z) => z.b)), net: COST.map((c) => mean(x.map((z) => z.r)) - c), med: quant(x.map((z) => z.r), 0.5), days: mean(x.map((z) => z.d)), months: m.length, t: mm / (sd / Math.sqrt(m.length)) };
  });
}
const pick = (t) => { const u = uni[t]; for (let k = 0; k < 20; k++) { const s = stocks[u[Math.floor(rnd() * u.length)]]; if (canBuy(s, t + 1)) return s; } return null; };
function runRule(sigs, mk) {
  const out = [];
  for (const [si, t, d, R] of sigs) {
    const s = stocks[si], te = t + 1, m = mk(d, R); if (te + m.max >= T || !canBuy(s, te)) continue;
    const [r, days, atOpen] = trade(s, te, m.stop, m.tgt, m.max, m.sig); const b = [];
    for (let k = 0; k < KB; k++) { const z = pick(t); if (z) b.push(m.sig ? same(z, te, days, atOpen) : trade(z, te, m.stop, m.tgt, m.max)[0]); }
    out.push({ t, r, b: mean(b), d: days });
  }
  return out;
}
const flat = (k) => stocks.flatMap((s, si) => (s.sigs[k] ?? []).map((z) => [si, ...z]));
const res = { rules: {} };
for (const [k, ru] of Object.entries(RULES)) {
  const sigs = flat(k);
  res.rules[k] = { name: ru.name, own: score(runRule(sigs, (d, R) => ({ stop: d, tgt: R ? d * R : 0, max: ru.max, sig: ru.sig }))), nine: score(runRule(sigs, () => ({ stop: 0.1, tgt: 0, max: 9 }))) };
  log(k, sigs.length);
}
res.rules.trend = { name: '참고: 추세(52주 고가 + 20일 상승 상위 5종목)', nine: score(runRule(trend, () => ({ stop: 0.1, tgt: 0, max: 9 }))) };

// ---------- win rate from exit widths alone: random stock, random day
const everyDay = []; for (let t = 260; t < T - 61; t++) for (let k = 0; k < 20; k++) if (uni[t].length) { const s = pick(t); if (s) everyDay.push([s, t]); }
res.width = [[0.02, 0.2], [0.03, 0.15], [0.05, 0.1], [0.05, 0.05], [0.1, 0.05], [0.2, 0.05]].map(([tp, sl]) => ({ tp, sl, p: [0, 1].map((p) => { const x = everyDay.filter((z) => per(z[1]) === p).map(([s, t]) => trade(s, t + 1, sl, tp, 60)); const r = x.map((z) => z[0]); return { n: r.length, win: r.filter((y) => y > 0).length / r.length, gross: mean(r), net: COST.map((c) => mean(r) - c), days: mean(x.map((z) => z[1])) }; }) }));
log('widths');

// ---------- averaging down ("never lose"): five equal buys, one every -5%, sell all at +3% over the average cost, give up after 250 sessions
{
  const x = []; for (let t = 260; t < T - 252; t += 1) for (let k = 0; k < 4; k++) if (uni[t].length) { const s = pick(t); if (!s) continue; const te = t + 1, e = s.O[te]; let q = 1 / e, c = 1, nb = 1, next = e * 0.95, r = null, d = 0, lastC = e, low = 0;
    for (let u = te; u < te + 250; u++) { d = u - te + 1; if (Number.isNaN(s.C[u])) { if (u > s.last) break; continue; }
      while (nb < 5 && s.L[u] <= next) { const px = Math.min(next, u > te ? s.O[u] : next); q += 1 / px; c += 1; nb++; next = e * (1 - 0.05 * nb); }
      const tp = (c / q) * 1.03; if (s.H[u] >= tp && u > te) { r = Math.max(tp, s.O[u]) * q / c - 1; break; } lastC = s.C[u]; low = Math.min(low, (lastC * q - c) / 5); }
    const done = r !== null; const rr = done ? r : lastC * q / c - 1; x.push({ t, done, r: rr, full: rr * nb / 5, nb, d, low, k: KC[Math.min(T - 1, te + d - 1)] / KC[te - 1] - 1 }); }
  res.grid = [0, 1].map((p) => { const y = x.filter((z) => per(z.t) === p), bad = y.filter((z) => !z.done); return { n: y.length, win: y.filter((z) => z.r > COST[0]).length / y.length, meanUsed: mean(y.map((z) => z.r)) - COST[0], meanFull: mean(y.map((z) => z.full - COST[0] * z.nb / 5)), days: mean(y.map((z) => z.d)), stuck: bad.length / y.length, stuckLoss: mean(bad.map((z) => z.r)), worst5: quant(y.map((z) => z.r), 0.05), lowAvg: quant(y.map((z) => z.low), 0.05), kospi: mean(y.map((z) => z.k)) }; });
  log('grid');
}

// ---------- the best of 10,000 random accounts in one month (2023~): N stocks bought at the first open, sold at the last close
{
  const months = []; let a = 260; while (a < T && cal[a] < SPLIT) a++; for (let t = a; t < T;) { let e = t; const m = Math.floor(cal[t] / 100); while (e + 1 < T && Math.floor(cal[e + 1] / 100) === m) e++; if (e - t >= 14 && uni[t - 1].length) months.push([t, e]); t = e + 1; }
  res.accounts = [1, 3, 5].map((N) => { const best = [], med = [], p50 = [], p30 = [], pos = [];
    for (const [s0, e0] of months) { const pool = uni[s0 - 1].map((i) => stocks[i]).filter((s) => canBuy(s, s0)).map((s) => trade(s, s0, 0, 0, e0 - s0 + 1)[0]); const r = []; for (let i = 0; i < 10000; i++) { let q = 0; for (let k = 0; k < N; k++) q += pool[Math.floor(rnd() * pool.length)]; r.push(q / N - COST[0]); } r.sort((x, y) => x - y); best.push(r[9999]); med.push(r[5000]); p50.push(r.filter((x) => x >= 0.5).length / 1e4); p30.push(r.filter((x) => x >= 0.3).length / 1e4); pos.push(r.filter((x) => x > 0).length / 1e4); }
    return { N, months: months.length, bestMed: quant(best, 0.5), bestMin: Math.min(...best), bestMax: Math.max(...best), med: mean(med), over50: mean(p50), over30: mean(p30), pos: mean(pos) }; });
}

// ---------- second look at the one rule that beat random stocks: RSI(2) dip, sold on the first close above the 5-day average
{
  const F = { variants: [], size: [], year: [], contest: [] };
  const daily = (list) => [0, 1].map((p) => { const by = new Map(); for (const z of list) if (per(z.t) === p) (by.get(z.t) ?? by.set(z.t, []).get(z.t)).push(z); const g = [...by.values()]; const all = list.filter((z) => per(z.t) === p); if (!all.length) return { n: 0 }; const mo = new Map(); for (const [t, x] of by) { const k = Math.floor(cal[t] / 100); (mo.get(k) ?? mo.set(k, []).get(k)).push(mean(x.map((z) => z.r - z.b))); } const m = [...mo.values()].map(mean), mm = mean(m), sd = Math.sqrt(m.reduce((a, y) => a + (y - mm) ** 2, 0) / (m.length - 1 || 1)); return { n: all.length, daysWith: g.length, gross: mean(all.map((z) => z.r)), base: mean(all.map((z) => z.b)), dGross: mean(g.map((x) => mean(x.map((z) => z.r)))), dBase: mean(g.map((x) => mean(x.map((z) => z.b)))), win: all.filter((z) => z.r > COST[0]).length / all.length, hold: mean(all.map((z) => z.d)), t: mm / (sd / Math.sqrt(m.length)) }; });
  const run = (ok, ex) => { const out = []; for (let t = 260; t < T - 12; t++) for (const si of uni[t]) { const s = stocks[si]; if (!ok(s, t) || !canBuy(s, t + 1)) continue; const [r, d, atOpen] = ex === 'ma5' ? trade(s, t + 1, 0, 0, 10, 'above5') : trade(s, t + 1, 0, 0, ex); const b = []; for (let k = 0; k < 3; k++) { const z = pick(t); if (z) b.push(same(z, t + 1, d, atOpen)); } out.push({ t, r, b: mean(b), d, tv: s.tv[t], si }); } return out; };
  let main = null;
  for (const th of [5, 10, 20]) for (const [an, a] of [['200일선 위', 1], ['200일선 아래', -1]]) for (const ex of ['ma5', 1, 3, 5]) { if (th !== 10 && ex !== 'ma5') continue; const l = run((s, t) => s.rs2[t] < th && s.a200[t] === a, ex); if (th === 10 && a === 1 && ex === 'ma5') main = l; F.variants.push({ th, an, ex, p: daily(l) }); }
  log('variants');
  const rankOf = new Map(); for (let t = 260; t < T; t++) { const o = [...uni[t]].sort((a, b) => stocks[b].tv[t] - stocks[a].tv[t]); o.forEach((si, i) => rankOf.set(t * 5000 + si, i)); }
  for (const [nm, lo, hi] of [['거래대금 1~100위', 0, 100], ['101~300위', 100, 300], ['301위 아래', 300, 1e9]]) F.size.push({ nm, p: daily(main.filter((z) => { const k = rankOf.get(z.t * 5000 + z.si); return k >= lo && k < hi; })) });
  for (let y = 2017; y <= 2026; y++) { const x = main.filter((z) => Math.floor(cal[z.t] / 1e4) === y); if (x.length) { const by = new Map(); for (const z of x) (by.get(z.t) ?? by.set(z.t, []).get(z.t)).push(z); const g = [...by.values()]; F.year.push({ y, n: x.length, gross: mean(x.map((z) => z.r)), base: mean(x.map((z) => z.b)), dGross: mean(g.map((q) => mean(q.map((z) => z.r)))) }); } }
  // nine-session contests: five slots of 20%, entries at the next open, everything sold at the last close, one contest started every day
  const K60 = new Float64Array(T).fill(NaN); { let q = 0; for (let t = 0; t < T; t++) { q += KC[t]; if (t >= 60) q -= KC[t - 60]; if (t >= 59) K60[t] = q / 60; } }
  const dip = (t, f) => uni[t].filter((si) => stocks[si].rs2[t] < 10 && stocks[si].a200[t] === 1 && (!f || f(stocks[si], t, rankOf.get(t * 5000 + si))));
  const byTrend = (l, t) => { const a = [...l].sort((x, y) => stocks[y].hi[t] - stocks[x].hi[t]), b = [...l].sort((x, y) => stocks[y].r20[t] - stocks[x].r20[t]), sc = new Map(); a.forEach((x, i) => sc.set(x, i)); b.forEach((x, i) => sc.set(x, sc.get(x) + i)); return [...l].sort((x, y) => sc.get(x) - sc.get(y)); };
  const PLANS = {
    dipLow: { name: '과매도 눌림, 가장 많이 눌린 순', list: (t) => dip(t).sort((a, b) => stocks[a].rs2[t] - stocks[b].rs2[t]), sig: 1 },
    dipBig: { name: '과매도 눌림, 거래대금 큰 순', list: (t) => dip(t).sort((a, b) => stocks[b].tv[t] - stocks[a].tv[t]), sig: 1 },
    dipTrend: { name: '과매도 눌림, 추세 강한 순', list: (t) => byTrend(dip(t), t), sig: 1 },
    dipTrendUp: { name: '과매도 눌림, 추세 강한 순, 코스피 60일선 위일 때만', list: (t) => (KC[t] > K60[t] ? byTrend(dip(t), t) : []), sig: 1 },
    trendUp: { name: '참고: 추세(급등주 제외, 코스피 60일선 위), 9일 보유·손절 10%', list: (t) => (KC[t] > K60[t] ? byTrend(uni[t], t).filter((si) => stocks[si].mx[t] <= 0.15) : []), stop: 0.1 },
    rand: { name: '참고: 아무 종목, 같은 매도 규칙', list: (t) => Array.from({ length: 12 }, () => uni[t][Math.floor(rnd() * uni[t].length)]), sig: 1 },
  };
  const CC = [0.0023, 0.0041, 0.009];
  for (const [k, P] of Object.entries(PLANS)) {
    const lists = Array.from({ length: T }, (_, t) => (t >= 260 && uni[t].length ? P.list(t).slice(0, 15) : []));
    const rows = [[], []];
    for (let a = 262; a + 9 <= T; a++) {
      let pos = [], trades = 0; const cash = CC.map(() => 1);
      for (let t = a; t < a + 9; t++) {
        for (const x of pos) if (x.out) { const px = stocks[x.si].O[t] > 0 ? stocks[x.si].O[t] : x.lp; CC.forEach((c, i) => { cash[i] += x.w[i] * (px / x.e) * (1 - c); }); x.dead = 1; } pos = pos.filter((x) => !x.dead);
        if (t < a + 8) for (const si of lists[t - 1]) { if (pos.length >= 5) break; const s = stocks[si]; if (pos.some((x) => x.si === si) || !canBuy(s, t)) continue; const val = CC.map((c, i) => cash[i] + pos.reduce((q, x) => q + x.w[i] * (x.lp / x.e), 0)); const w = val.map((v, i) => Math.min(cash[i], v * 0.2)); if (!(w[0] > 0.02)) break; w.forEach((x, i) => { cash[i] -= x; }); pos.push({ si, e: s.O[t], lp: s.O[t], w, at: t }); trades++; }
        for (const x of pos) { const s = stocks[x.si]; if (Number.isNaN(s.C[t])) continue; if (P.stop && s.L[t] <= x.e * (1 - P.stop)) { const px = x.at < t ? Math.min(s.O[t], x.e * (1 - P.stop)) : x.e * (1 - P.stop); CC.forEach((c, i) => { cash[i] += x.w[i] * (px / x.e) * (1 - c); }); x.dead = 1; continue; } x.lp = s.C[t]; if (P.sig && s.above5[t]) x.out = 1; }
        pos = pos.filter((x) => !x.dead);
      }
      for (const x of pos) CC.forEach((c, i) => { cash[i] += x.w[i] * (x.lp / x.e) * (1 - c); });
      rows[per(a)].push({ r: cash.map((x) => x - 1), k: KC[a + 8] / KC[a - 1] - 1, n: trades });
    }
    F.contest.push({ k, name: P.name, p: rows.map((x) => ({ n: x.length, mean: CC.map((_, i) => mean(x.map((z) => z.r[i]))), sd: Math.sqrt(mean(x.map((z) => (z.r[1] - mean(x.map((y) => y.r[1]))) ** 2))), pos: x.filter((z) => z.r[1] > 0).length / x.length, low5: x.filter((z) => z.r[1] <= -0.05).length / x.length, beat: x.filter((z) => z.r[1] > z.k).length / x.length, trades: mean(x.map((z) => z.n)), kospi: mean(x.map((z) => z.k)) })) }); log(k);
  }
  res.follow = F;
}
const pc = (x, d = 2) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : '-'), f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '-');
const row = (r, key) => { const [a, b] = r[key]; const c = (z) => `${z.n} | ${pc(z.win, 0)} | ${pc(z.gross)} | ${pc(z.base)} | ${f1(z.t)} | ${pc(z.net?.[0])} | ${pc(z.net?.[1])}`; return `| ${r.name} | ${c(a)} | ${c(b)} |`; };
const head = ['| 규칙 | 23년 전 건수 | 승률 | 비용 전 | 아무 종목 | t | 0.23% 뒤 | 0.90% 뒤 | 23년~ 건수 | 승률 | 비용 전 | 아무 종목 | t | 0.23% 뒤 | 0.90% 뒤 |', `|---|${'---:|'.repeat(14)}`];
const md = [`# 퍼진 AI 매매 비법 시험 (${new Date().toISOString().slice(0, 10)})`, '', `한국 일봉 ${cal[0]}~${cal[T - 1]}, 보통주 중 20일 평균 거래대금 ${MINTV / 1e8}억 이상·1,000원 이상·최근 5일 매일 거래, 하루 중앙값 ${quant(uni.filter((u) => u.length).map((u) => u.length), 0.5)}종목. 다음 날 시가 매수. 승률은 0.23% 비용 뒤.`, '', '## 비법에 나온 청산 그대로', '', ...head, ...Object.keys(RULES).map((k) => row(res.rules[k], 'own')), '', '## 똑같이 9일 보유, 손절 10%', '', ...head, ...Object.values(res.rules).map((r) => row(r, 'nine')), '',
  '## 아무 종목이나 사고 익절·손절 폭만 바꾼 승률', '', '| 익절 | 손절 | 23년 전 승률 | 0.23% 뒤 평균 | 23년~ 승률 | 0.23% 뒤 평균 | 0.90% 뒤 평균 |', '|---:|---:|---:|---:|---:|---:|---:|', ...res.width.map((w) => `| ${pc(w.tp, 0)} | ${pc(w.sl, 0)} | ${pc(w.p[0].win, 1)} | ${pc(w.p[0].net[0])} | ${pc(w.p[1].win, 1)} | ${pc(w.p[1].net[0])} | ${pc(w.p[1].net[1])} |`), '',
  '## 물타기(-5%마다 5번, 평균 단가 +3%에 매도, 250일 한도)', '', '```json', JSON.stringify(res.grid, null, 1), '```', '', '## 무작위 계좌 1만 개의 한 달', '', '```json', JSON.stringify(res.accounts, null, 1), '```', ''];
{
  const F = res.follow, v = (z) => `${z.n} | ${pc(z.win, 0)} | ${z.hold?.toFixed(1)} | ${pc(z.gross)} | ${pc(z.base)} | ${pc(z.dGross)} | ${pc(z.dBase)} | ${f1(z.t)}`;
  const H = ['| 변형 | 전 건수 | 승률 | 보유일 | 비용 전 | 아무 종목 | 날짜별 | 날짜별 아무 | t | 후 건수 | 승률 | 보유일 | 비용 전 | 아무 종목 | 날짜별 | 날짜별 아무 | t |', `|---|${'---:|'.repeat(16)}`];
  md.push('## 과매도 눌림 규칙 다시 보기', '', ...H, ...F.variants.map((x) => `| RSI2<${x.th} ${x.an}, 매도 ${x.ex === 'ma5' ? '5일선 회복' : `${x.ex}일째`} | ${v(x.p[0])} | ${v(x.p[1])} |`), ...F.size.map((x) => `| ${x.nm} | ${v(x.p[0])} | ${v(x.p[1])} |`), '', '| 해 | 건수 | 비용 전 | 아무 종목 | 날짜별 |', '|---|---:|---:|---:|---:|', ...F.year.map((y) => `| ${y.y} | ${y.n} | ${pc(y.gross)} | ${pc(y.base)} | ${pc(y.dGross)} |`), '',
    '## 9거래일 대회(5종목 20%씩, 매일 시작)', '', '| 방식 | 전 0.23% | 0.41% | 0.90% | 코스피 | 후 0.23% | 0.41% | 0.90% | 코스피 | 후 이익 비율 | -5% 아래 | 코스피 이긴 비율 | 매매 수 |', `|---|${'---:|'.repeat(12)}`, ...F.contest.map((c) => { const [a, b] = c.p; return `| ${c.name} | ${a.mean.map((x) => pc(x)).join(' | ')} | ${pc(a.kospi)} | ${b.mean.map((x) => pc(x)).join(' | ')} | ${pc(b.kospi)} | ${pc(b.pos, 0)} | ${pc(b.low5, 0)} | ${pc(b.beat, 0)} | ${b.trades.toFixed(1)} |`; }), '');
}
await mkdir(OUT, { recursive: true }); await writeFile(join(OUT, 'viral.md'), md.join('\n')); await writeFile(join(OUT, 'viral.json'), JSON.stringify({ asof: cal[T - 1], ...res }));
console.log(md.join('\n')); log('done');
