// Data pack for the strategy lab (lab/): the same point-in-time features as scripts/hackathon-strategies.mjs
// (copied from it so the lab and the backtests agree), cut into one gzip file per year for the browser.
// Each file holds the stocks that were among the day's 300 most traded at any time that year (or in the last
// 15 sessions before it), their daily bars, the features the lab's conditions need and each day's top-300 list.
// Rules only, no AI, no API keys.
//
//   node --max-old-space-size=6000 scripts/lab-pack.mjs [cacheDir] [outDir]

import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const CACHE = process.argv[2] ?? '.cache/eval';
const OUT = process.argv[3] ?? 'lab/public/data';
const UNIVERSE = 300, LEAD = 15;
const t0 = Date.now();
const log = (...a) => console.error(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

// ---------- data
const kospi = JSON.parse(await readFile(join(CACHE, 'KOSPI.json'), 'utf8'));
const cal = kospi.map((b) => b[0]);
const T = cal.length;
const at = new Map(cal.map((d, i) => [d, i]));
const KO = Float64Array.from(kospi.map((b) => b[1])), KC = Float64Array.from(kospi.map((b) => b[4]));
const KMA = (n) => { const a = new Float64Array(T).fill(NaN); let s = 0; for (let t = 0; t < T; t++) { s += KC[t]; if (t >= n) s -= KC[t - n]; if (t >= n - 1) a[t] = s / n; } return a; };
const KMA20 = KMA(20), KMA60 = KMA(60), KMA120 = KMA(120);
const KVOL = new Float64Array(T).fill(NaN);
for (let t = 21; t < T; t++) { let m = 0, q2 = 0; for (let k = t - 19; k <= t; k++) { const r = Math.log(KC[k] / KC[k - 1]); m += r; q2 += r * r; } m /= 20; KVOL[t] = Math.sqrt(Math.max(0, q2 / 20 - m * m)); }
let KD = null; try { KD = JSON.parse(await readFile(join(CACHE, 'KOSDAQ.json'), 'utf8')); } catch { /* none */ }
const QC = new Float64Array(T).fill(NaN), QO = new Float64Array(T).fill(NaN);
if (KD) for (const b of KD) { const i = at.get(b[0]); if (i !== undefined) { QO[i] = b[1]; QC[i] = b[4]; } }
const files = (await readdir(join(CACHE, 'prices'))).filter((f) => f.endsWith('.json'));
const stocks = [];
const bySym = new Map();
for (const f of files) {
  const raw = JSON.parse(await readFile(join(CACHE, 'prices', f), 'utf8'));
  if (!raw.length || raw.length < 260) continue;
  const O = new Float32Array(T).fill(NaN), H = new Float32Array(T).fill(NaN), L = new Float32Array(T).fill(NaN), C = new Float32Array(T).fill(NaN), V = new Float32Array(T).fill(NaN);
  let last = -1;
  for (const b of raw) { const i = at.get(b[0]); if (i === undefined) continue; O[i] = b[1]; H[i] = b[2]; L[i] = b[3]; C[i] = b[4]; V[i] = b[5]; if (i > last) last = i; }
  const s = { sym: f.slice(0, -5), O, H, L, C, V, last };
  bySym.set(s.sym, stocks.length); stocks.push(s);
}
const S = stocks.length;
log('stocks', S, 'sessions', T, cal[0], cal[T - 1]);

// flows [date, foreign net, institution net, foreign hold ratio] and filings [date, key]
let flowCount = 0, eventCount = 0;
for (const [dir, kind] of [['flows', 'f'], ['events', 'e']]) {
  let list = [];
  try { list = (await readdir(join(CACHE, dir))).filter((f) => f.endsWith('.json')); } catch { /* none */ }
  for (const f of list) {
    const si = bySym.get(f.slice(0, -5)); if (si === undefined) continue;
    let rows; try { rows = JSON.parse(await readFile(join(CACHE, dir, f), 'utf8')); } catch { continue; }
    if (!Array.isArray(rows) || !rows.length) continue;
    const s = stocks[si];
    if (kind === 'f') {
      s.fn = new Float32Array(T).fill(NaN); s.inn = new Float32Array(T).fill(NaN);
      for (const r of rows) { const i = at.get(r[0]); if (i === undefined) continue; s.fn[i] = r[1]; s.inn[i] = r[2]; }
      flowCount++;
    } else {
      s.earn = new Uint8Array(T); s.good = new Uint8Array(T);
      for (const [d, k] of rows) {
        // a filing on a holiday counts for the next session
        let i = at.get(d); if (i === undefined) { i = cal.findIndex((x) => x > d); if (i < 0) continue; }
        if (k === 'earnings') s.earn[i] = 1; else if (k === 'buyback' || k === 'contract') s.good[i] = 1;
      }
      eventCount++;
    }
  }
}
log('flows', flowCount, 'filings', eventCount);

// ---------- features (point in time)
for (const s of stocks) {
  const { C, V, H } = s;
  for (const k of ['tv20', 'vol60', 'hi52', 'r5', 'r20', 'max20', 'hi20', 'vr', 'f5', 'f20', 'r1', 'gap']) s[k] = new Float32Array(T).fill(NaN);
  s.lastNH = new Int32Array(T).fill(-9999); s.newHigh = new Uint8Array(T); s.earnPos = new Uint8Array(T);
  s.n = new Int32Array(T);
  let cnt = 0;
  for (let t = 0; t < T; t++) {
    if (!Number.isNaN(C[t])) cnt++;
    s.n[t] = cnt;
    if (t < 252 || Number.isNaN(C[t])) continue;
    let ok = true, tv = 0, vs = 0;
    for (let k = t - 19; k <= t; k++) { if (Number.isNaN(C[k])) { ok = false; break; } tv += C[k] * V[k]; vs += V[k]; }
    if (!ok) continue;
    s.tv20[t] = tv / 20;
    let pv = 0; for (let k = t - 20; k < t; k++) pv += V[k];
    s.vr[t] = pv > 0 ? V[t] / (pv / 20) : NaN;
    let m = 0, qq = 0, c2 = 0, mx = 0;
    for (let k = t - 59; k <= t; k++) { if (Number.isNaN(C[k]) || Number.isNaN(C[k - 1])) continue; const r = Math.log(C[k] / C[k - 1]); m += r; qq += r * r; c2++; if (k > t - 20 && r > mx) mx = r; }
    if (c2 > 40) { m /= c2; s.vol60[t] = Math.sqrt(Math.max(0, qq / c2 - m * m)); }
    s.max20[t] = Math.exp(mx) - 1;
    let hi = 0; for (let k = t - 251; k <= t; k++) if (C[k] > hi) hi = C[k];
    s.hi52[t] = C[t] / hi;
    let h20 = 0; for (let k = t - 20; k < t; k++) if (C[k] > h20) h20 = C[k];
    s.hi20[t] = C[t] / h20; // > 1 means a new 20-session closing high
    s.r5[t] = C[t] / C[t - 5] - 1; s.r20[t] = C[t] / C[t - 20] - 1; s.r1[t] = C[t] / C[t - 1] - 1; s.gap[t] = s.O[t] / C[t - 1] - 1;
    let prevHi = 0; for (let k = t - 251; k < t; k++) if (C[k] > prevHi) prevHi = C[k];
    s.lastNH[t] = s.lastNH[t - 1];
    if (C[t] > prevHi) { s.newHigh[t] = s.lastNH[t - 1] < t - 60 ? 1 : 0; s.lastNH[t] = t; }
    if (s.fn) { let f = 0, k20 = 0; for (let k = t - 19; k <= t; k++) if (!Number.isNaN(s.fn[k])) { f += s.fn[k]; k20++; } if (k20 >= 15 && vs > 0) s.f20[t] = f / vs; }
    if (s.earn) { for (let d = t - 1; d >= t - 60 && d > 1; d--) if (s.earn[d] && d + 1 <= t) { s.earnPos[t] = s.C[d + 1] / s.C[d - 1] - KC[d + 1] / KC[d - 1] > 0.02 ? 1 : 0; break; } }
    if (s.fn) { let f = 0, k5 = 0; for (let k = t - 4; k <= t; k++) if (!Number.isNaN(s.fn[k])) { f += s.fn[k]; k5++; } if (k5 >= 4 && vs > 0) s.f5[t] = f / (vs / 4); }
  }
}
log('features');

// ---------- chart features on daily bars: candle reversal patterns, ICT zones, moving averages, RSI
const CHART_FROM = 252;
for (const s of stocks) {
  const { O, H, L, C } = s;
  s.pat = new Uint8Array(T); s.ict = new Uint8Array(T); s.ind = new Uint16Array(T);
  s.lastPat = new Int32Array(T).fill(-9999); s.lastIct = new Int32Array(T).fill(-9999);
  s.rsi14 = new Float32Array(T).fill(NaN); s.rsi2 = new Float32Array(T).fill(NaN); s.ma20 = new Float32Array(T).fill(NaN);
  const pc = new Float64Array(T + 1), pn = new Int32Array(T + 1);
  for (let t = 0; t < T; t++) { pc[t + 1] = pc[t] + (Number.isNaN(C[t]) ? 0 : C[t]); pn[t + 1] = pn[t] + (Number.isNaN(C[t]) ? 1 : 0); }
  const ma = (t, n) => (t - n + 1 < 0 || pn[t + 1] - pn[t - n + 1] > 0 ? NaN : (pc[t + 1] - pc[t - n + 1]) / n);
  let ag14 = NaN, al14 = NaN, g0 = 0, l0 = 0, n0 = 0, ag2 = NaN, al2 = NaN;
  let fvg = null, ob = null;
  for (let t = 1; t < T; t++) {
    if (!Number.isNaN(C[t]) && !Number.isNaN(C[t - 1])) {
      const d = C[t] - C[t - 1], g = Math.max(0, d), l = Math.max(0, -d);
      if (Number.isNaN(ag14)) { g0 += g; l0 += l; n0++; if (n0 === 14) { ag14 = g0 / 14; al14 = l0 / 14; } } else { ag14 = (ag14 * 13 + g) / 14; al14 = (al14 * 13 + l) / 14; }
      if (Number.isNaN(ag2)) { ag2 = g; al2 = l; } else { ag2 = (ag2 + g) / 2; al2 = (al2 + l) / 2; }
      if (!Number.isNaN(ag14)) s.rsi14[t] = al14 === 0 ? 100 : 100 - 100 / (1 + ag14 / al14);
      s.rsi2[t] = al2 === 0 ? 100 : 100 - 100 / (1 + ag2 / al2);
    }
    s.ma20[t] = ma(t, 20);
    s.lastPat[t] = s.lastPat[t - 1]; s.lastIct[t] = s.lastIct[t - 1];
    if (t < CHART_FROM || Number.isNaN(C[t])) continue;
    let ok = true; for (let k = t - 7; k <= t; k++) if (Number.isNaN(C[k]) || Number.isNaN(O[k])) { ok = false; break; }
    if (!ok) continue;
    const dn = C[t - 1] / C[t - 6] - 1; // the slide into the pattern
    const bear1 = O[t - 1] - C[t - 1], body = C[t] - O[t], rng = H[t] - L[t];
    let p = 0;
    if (dn <= -0.03 && bear1 >= 0.02 * C[t - 1] && body > 0 && O[t] >= C[t - 1] && C[t] <= O[t - 1] && body < bear1) p |= 1; // bullish harami
    if (dn <= -0.03 && bear1 > 0 && body > 0 && O[t] <= C[t - 1] && C[t] >= O[t - 1] && body > bear1) p |= 2; // bullish engulfing
    if (dn <= -0.03 && rng > 0 && Math.min(O[t], C[t]) - L[t] >= 0.6 * rng && H[t] - Math.max(O[t], C[t]) <= 0.15 * rng) p |= 4; // hammer
    const bear2 = O[t - 2] - C[t - 2];
    if (C[t - 2] / C[t - 7] - 1 <= -0.03 && bear2 >= 0.02 * C[t - 2] && Math.abs(C[t - 1] - O[t - 1]) <= 0.4 * bear2 && Math.max(O[t - 1], C[t - 1]) <= C[t - 2] * 1.005 && body > 0 && C[t] >= (O[t - 2] + C[t - 2]) / 2) p |= 8; // morning star
    s.pat[t] = p; if (p) s.lastPat[t] = t;
    // ICT: bullish fair value gap retest, bullish order block retest, sell-side liquidity sweep
    let ic = 0;
    if (fvg && (t > fvg.until || C[t] < fvg.lo)) fvg = null;
    if (fvg && t > fvg.at && L[t] <= fvg.hi && C[t] > fvg.lo) { ic |= 1; fvg = null; }
    if (L[t] > H[t - 2] && C[t - 1] - O[t - 1] >= 0.03 * O[t - 1]) fvg = { lo: H[t - 2], hi: L[t], at: t, until: t + 20 };
    if (ob && (t > ob.until || C[t] < ob.lo)) ob = null;
    if (ob && t > ob.at + 1 && L[t] <= ob.hi && C[t] >= ob.lo) { ic |= 2; ob = null; }
    let hh = 0, ll = Infinity; for (let k = t - 20; k < t; k++) { if (H[k] > hh) hh = H[k]; if (L[k] < ll) ll = L[k]; }
    if (C[t] > hh && C[t - 1] <= hh) { for (let k = t - 1; k >= t - 10; k--) if (C[k] < O[k]) { ob = { lo: L[k], hi: H[k], at: t, until: t + 30 }; break; } }
    if (L[t] < ll && C[t] > ll && body > 0) ic |= 4;
    s.ict[t] = ic; if (ic) s.lastIct[t] = t;
    // moving averages, support/resistance, RSI
    const m5 = ma(t, 5), m20 = ma(t, 20), m60 = ma(t, 60), m200 = ma(t, 200), m5p = ma(t - 1, 5), m20p = ma(t - 1, 20), m20b = ma(t - 5, 20);
    let id = 0;
    if (m5 > m20 && m5p <= m20p && m20 > m20b) id |= 1; // 5/20 golden cross with a rising 20-day line
    if (m20 > m60 && m20 > m20b && C[t] > m20 && L[t] <= m20 * 1.01 && body > 0) id |= 2; // bounce off a rising 20-day line
    let lo60 = Infinity, hi60 = 0; for (let k = t - 60; k < t; k++) { if (L[k] < lo60) lo60 = L[k]; if (H[k] > hi60) hi60 = H[k]; }
    if (L[t] <= lo60 * 1.02 && L[t] >= lo60 * 0.99 && body > 0 && C[t] > C[t - 1]) id |= 4; // held the 60-day support
    if (C[t] > hi60 && C[t - 1] <= hi60 && s.vr[t] >= 1.5) id |= 8; // closed through the 60-day resistance on volume
    if (s.rsi14[t - 1] < 30 && s.rsi14[t] >= 30) id |= 16; // RSI(14) back up through 30
    if (s.rsi2[t] < 10 && C[t] > m200) id |= 32; // Connors RSI(2) dip above the 200-day line
    s.ind[t] = id;
  }
}
log('chart features');

// ---------- daily top-300 lists (same universe as the backtests: 250+ sessions, price 1,000+, ranked by 20-day value)
const live = (t) => { const l = []; for (let si = 0; si < S; si++) { const s = stocks[si]; if (s.n[t] >= 250 && s.C[t] >= 1000 && !Number.isNaN(s.tv20[t]) && !Number.isNaN(s.vol60[t])) l.push(si); } return l; };
const FROM = 253;
const uni = new Array(T).fill(null);
for (let t = FROM; t < T; t++) { const l = live(t); l.sort((a, b) => stocks[b].tv20[t] - stocks[a].tv20[t]); uni[t] = l.slice(0, UNIVERSE); }
log('universe');

// ---------- flags: one bit per condition the lab offers
//  0-3 harami, engulfing, hammer, morning star · 4-6 ICT FVG, order block, liquidity sweep
//  7-12 golden cross, 20-day bounce, 60-day support, 60-day breakout, RSI14 back over 30, RSI2 dip over the 200-day line
//  13 low within 2% of the 20-day line · 14 up day (close > open and > yesterday) · 15 close > 20-day line · 16 close > 60-day line
//  17 first 52-week high in 60 sessions · 18 earnings reaction +2% over the KOSPI in the last 60 sessions · 19 buyback or contract filing in 3 days with a positive reaction
const ma = (s, t, n) => { if (t - n + 1 < 0) return NaN; let x = 0; for (let k = t - n + 1; k <= t; k++) { if (Number.isNaN(s.C[k])) return NaN; x += s.C[k]; } return x / n; };
function flagsAt(s, t) {
  let f = s.pat[t] | (s.ict[t] << 4) | ((s.ind[t] & 63) << 7);
  const m20 = s.ma20[t], m60 = ma(s, t, 60);
  if (s.L[t] <= m20 * 1.02) f |= 1 << 13;
  if (s.C[t] > s.O[t] && s.C[t] > s.C[t - 1]) f |= 1 << 14;
  if (s.C[t] > m20) f |= 1 << 15;
  if (s.C[t] > m60) f |= 1 << 16;
  if (s.newHigh[t]) f |= 1 << 17;
  if (s.earnPos[t]) f |= 1 << 18;
  if (s.good) for (let d = t; d >= t - 3 && d > 0; d--) { if (!s.good[d]) continue; if (s.C[t] / s.C[d - 1] - KC[t] / KC[d - 1] > 0) f |= 1 << 19; break; }
  return f >>> 0;
}

// ---------- names and symbols
let names = {};
try { names = JSON.parse(await readFile(join(CACHE, 'names.json'), 'utf8')); } catch { /* none */ }
try { for (const r of JSON.parse(await readFile('data/universe/stocks.json', 'utf8'))) if (!names[r.symbol]) names[r.symbol] = r.name; } catch { /* none */ }

await mkdir(OUT, { recursive: true });
const years = [...new Set(cal.slice(FROM).map((d) => Math.floor(d / 10000)))];
const used = new Map(); // stock index -> global id in meta.symbols
const chunks = [];
const clip = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
for (const y of years) {
  let a = -1, b = -1;
  for (let t = FROM; t < T; t++) if (Math.floor(cal[t] / 10000) === y) { if (a < 0) a = t; b = t; }
  const set = new Set();
  for (let t = Math.max(FROM, a - LEAD); t <= b; t++) for (const si of uni[t]) set.add(si);
  const list = [...set].sort((x, z) => x - z);
  const local = new Map(list.map((si, i) => [si, i]));
  const nD = b - a + 1, nS = list.length, N = nS * nD;
  // 4-byte fields first, then 2-byte, then 1-byte, so every array starts on its own alignment
  const F = {
    O: new Float32Array(N), H: new Float32Array(N), L: new Float32Array(N), C: new Float32Array(N), flags: new Uint32Array(N), last: new Int32Array(nS),
    hi52: new Uint16Array(N), r20: new Int16Array(N), vol60: new Uint16Array(N), max20: new Uint16Array(N), vr: new Uint16Array(N),
    f20: new Int16Array(N).fill(-32768), uni: new Int16Array(nD * UNIVERSE).fill(-1), rsi14: new Uint8Array(N).fill(255),
  };
  list.forEach((si, i) => {
    const s = stocks[si];
    F.last[i] = s.last;
    for (let d = 0; d < nD; d++) {
      const t = a + d, k = i * nD + d;
      F.O[k] = s.O[t]; F.H[k] = s.H[t]; F.L[k] = s.L[t]; F.C[k] = s.C[t];
      if (Number.isNaN(s.C[t])) continue;
      if (!Number.isNaN(s.hi52[t])) F.hi52[k] = Math.round(clip(s.hi52[t], 0, 1) * 65535);
      if (!Number.isNaN(s.r20[t])) F.r20[k] = Math.round(clip(s.r20[t], -32, 32) * 1000);
      if (!Number.isNaN(s.vol60[t])) F.vol60[k] = Math.round(clip(s.vol60[t], 0, 0.327) * 200000);
      if (!Number.isNaN(s.max20[t])) F.max20[k] = Math.round(clip(s.max20[t], 0, 6.5) * 10000);
      if (!Number.isNaN(s.vr[t])) F.vr[k] = Math.round(clip(s.vr[t], 0, 655) * 100);
      if (s.f20 && !Number.isNaN(s.f20[t])) F.f20[k] = Math.round(clip(s.f20[t], -1, 1) * 30000);
      if (!Number.isNaN(s.rsi14[t])) F.rsi14[k] = Math.round(clip(s.rsi14[t], 0, 100));
      if (t >= CHART_FROM) F.flags[k] = flagsAt(s, t);
    }
    if (!used.has(si)) used.set(si, used.size);
  });
  for (let d = 0; d < nD; d++) uni[a + d].forEach((si, r) => { F.uni[d * UNIVERSE + r] = local.get(si); });
  const ids = list.map((si) => used.get(si));
  const fields = Object.entries(F).map(([name, arr]) => ({ name, type: arr.constructor.name, length: arr.length }));
  const head = Buffer.from(JSON.stringify({ year: y, t0: a, nDays: nD, nStocks: nS, universe: UNIVERSE, ids, fields }));
  const pad = (4 - ((4 + head.length) % 4)) % 4;
  const parts = [Buffer.from(Uint32Array.of(head.length).buffer), head, Buffer.alloc(pad)];
  for (const arr of Object.values(F)) parts.push(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength));
  const raw = Buffer.concat(parts), gz = gzipSync(raw, { level: 9 });
  const file = `y${y}.bin.gz`;
  await writeFile(join(OUT, file), gz);
  chunks.push({ year: y, file, t0: a, nDays: nD, nStocks: nS, bytes: gz.length, rawBytes: raw.length });
  log('year', y, 'stocks', nS, 'days', nD, (gz.length / 1e6).toFixed(1), 'MB');
}
const unescape = (x) => String(x).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const symbols = [...used.entries()].sort((x, z) => x[1] - z[1]).map(([si]) => stocks[si].sym);
// 장 중에 만들면 오늘 봉은 아직 끝나지 않은 값이에요. 화면이 그날을 '장 마감'으로 쓰지 않게 표시해 둬요.
const kst = new Date(Date.now() + 9 * 3600_000);
const todayKst = kst.getUTCFullYear() * 10000 + (kst.getUTCMonth() + 1) * 100 + kst.getUTCDate();
const partial = cal[T - 1] === todayKst && kst.getUTCHours() * 60 + kst.getUTCMinutes() < 16 * 60;
const meta = {
  partial,
  built: new Date().toISOString(), method: 'scripts/lab-pack.mjs (features copied from scripts/hackathon-strategies.mjs)',
  cal, ko: [...KO], kc: [...KC], from: FROM, universe: UNIVERSE, flowCount, eventCount,
  flowsFrom: 20200301, symbols, names: symbols.map((x) => unescape(names[x] ?? x)), chunks,
};
await writeFile(join(OUT, 'meta.json'), JSON.stringify(meta));
log('done', chunks.length, 'files', (chunks.reduce((x, c) => x + c.bytes, 0) / 1e6).toFixed(1), 'MB');
