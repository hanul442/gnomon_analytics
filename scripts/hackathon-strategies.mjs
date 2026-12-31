// Hackathon strategy comparison: many strategy families scored the same way as scripts/hackathon-backtest.mjs
// (nine-session contests started every day, top-300 traded stocks, 5 slots, brakes, costs), plus luck checks:
// how often each pick finishes first or top three against nine rival teams that pick at random, and how the
// same rules do when chained over years. Rules only, no AI, no API keys. Sectors come from Naver's industry
// pages when they can be fetched (today's membership, so slightly forward-looking); flows and filings come from
// .cache/eval when eval.yml has stored them there.
//
//   node --max-old-space-size=6000 scripts/hackathon-strategies.mjs [cacheDir] [outDir]

import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as SU from './lib-setups.mjs';

const CACHE = process.argv[2] ?? '.cache/eval';
const OUT = process.argv[3] ?? 'data/eval/hackathon';
// Scenario knobs (한서님 12/30 재시험): UNIV=300 keeps the 300 most traded stocks each day, UNIV=all keeps every stock
// whose 20-day average trading value is at least MINTV won (default 1e9 = 10억) and that traded every one of the last
// 5 sessions (a stand-in for trading halts; the cache has no history of 관리·경고 flags). FEE, TAX, SLIP set costs.
const UNIV = process.env.UNIV ?? '300', MINTV = Number(process.env.MINTV ?? 1e9);
const TOPN = UNIV === 'all' ? Infinity : 300, TOP100 = UNIV === 'all' ? Infinity : 100;
const WINDOW = 9, SLOTS = 5, UNIVERSE = TOPN, RISK = 0.01, CAP = 0.2, KEEP = 12;
const FEE = Number(process.env.FEE ?? 0.00015), TAX = Number(process.env.TAX ?? 0.0018), SLIP = Number(process.env.SLIP ?? 0.001), ETF_SLIP = Math.min(0.0005, SLIP);
const SPLIT = 20230101, RIVALS = 9, RAND_TEAMS = 40;
const t0 = Date.now();
const log = (...a) => console.error(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);
const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const q = (a, p) => { if (!a.length) return NaN; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.max(0, Math.floor(p * (b.length - 1))))]; };
let seed = 42;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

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
// chart-image CNN scores from scripts/hackathon-cnn.py (out of sample: 2020-2022 from a model trained to 2019, 2023~ from one trained to 2022)
let cnnCount = 0; const CNNQ10 = new Float32Array(T).fill(-1); // each day's 10th-percentile CNN score
if (process.env.CNN_SCORES) {
  const cs = JSON.parse(await readFile(process.env.CNN_SCORES, 'utf8'));
  const map = cs.syms.map((sy) => bySym.get(sy));
  for (const [d, [ix, pr]] of Object.entries(cs.days)) {
    const t = at.get(Number(d)); if (t === undefined) continue;
    for (let k = 0; k < ix.length; k++) { const si = map[ix[k]]; if (si === undefined) continue; const s = stocks[si]; s.cnn ??= new Float32Array(T).fill(-1); s.cnn[t] = pr[k] / 10000; }
    cnnCount++;
    const sorted = [...pr].sort((x, y) => x - y); CNNQ10[t] = (sorted[Math.floor(sorted.length * 0.1)] ?? -1) / 10000;
  }
}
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

// sectors from Naver's industry pages (best effort)
const sectorOf = new Int16Array(S).fill(-1);
let sectorError = '';
const sectorNames = [];
const sectorTry = [];
async function sectorsFromKrx() {
  const day = String(cal[T - 1]);
  for (const mkt of ['STK', 'KSQ']) {
    const body = new URLSearchParams({ bld: 'dbms/MDC/STAT/standard/MDCSTAT03901', locale: 'ko_KR', mktId: mkt, trdDd: day, money: '1', csvxls_isNo: 'false' });
    const r = await fetch('http://data.krx.co.kr/comm/bldAttendant/getJsonData.cmd', { method: 'POST', body, headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'http://data.krx.co.kr/contents/MDC/MDI/mdiLoader/index.cmd?menuId=MDC0201020506', 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, signal: AbortSignal.timeout(30_000) });
    const txt = await r.text();
    sectorTry.push(`krx ${mkt} ${r.status} ${txt.length}B ${txt.slice(0, 60).replace(/\s+/g, ' ')}`);
    let j; try { j = JSON.parse(txt); } catch { continue; }
    for (const row of j.block1 ?? j.output ?? []) {
      const code = String(row.ISU_SRT_CD ?? '').padStart(6, '0'), name = `${mkt}:${row.IDX_IND_NM ?? ''}`;
      const si = bySym.get(code); if (si === undefined || !row.IDX_IND_NM) continue;
      let id = sectorNames.indexOf(name); if (id < 0) { id = sectorNames.length; sectorNames.push(name); }
      if (sectorOf[si] < 0) sectorOf[si] = id;
    }
  }
}
async function sectorsFromKind() {
  // KRX KIND company list: one row per listed company with its industry (today's list, delisted names missing)
  const r = await fetch('https://kind.krx.co.kr/corpgeneral/corpList.do?method=download&searchType=13', { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(30_000) });
  const b = new TextDecoder('euc-kr').decode(await r.arrayBuffer());
  sectorTry.push(`kind ${r.status} ${b.length}B`);
  for (const tr of b.split(/<tr/i).slice(1)) {
    const tds = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
    const ci = tds.findIndex((x) => /^\d{6}$/.test(x));
    if (ci < 0 || !tds[ci + 1]) continue;
    const si = bySym.get(tds[ci]); if (si === undefined) continue;
    const name = tds[ci + 1];
    let id = sectorNames.indexOf(name); if (id < 0) { id = sectorNames.length; sectorNames.push(name); }
    if (sectorOf[si] < 0) sectorOf[si] = id;
  }
}
async function sectorsFromNaver() {
  const get = async (u) => { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36' }, signal: AbortSignal.timeout(20_000) }); const b = new TextDecoder('euc-kr').decode(await r.arrayBuffer()); sectorTry.push(`naver ${u.slice(-30)} ${r.status} ${b.length}B`); return b; };
  const list = await get('https://finance.naver.com/sise/sise_group.naver?type=upjong');
  const groups = [...list.matchAll(/no=(\d+)["'&][^>]*>([^<]+)</g)].map((m) => [m[1], m[2].trim()]);
  sectorTry.push(`naver groups ${groups.length} sample ${list.replace(/\s+/g, ' ').slice(list.indexOf('upjong'), list.indexOf('upjong') + 120)}`);
  const seen = new Set();
  for (const [no, name] of groups) {
    if (seen.has(no)) continue; seen.add(no);
    const page = await get(`https://finance.naver.com/sise/sise_group_detail.naver?type=upjong&no=${no}`);
    const id = sectorNames.length; sectorNames.push(name);
    for (const m of page.matchAll(/code=(\d{6})/g)) { const si = bySym.get(m[1]); if (si !== undefined && sectorOf[si] < 0) sectorOf[si] = id; }
  }
}
try { await sectorsFromKrx(); } catch (e) { sectorTry.push(`krx error ${String(e).slice(0, 120)}`); }
if (sectorNames.length < 10) { try { await sectorsFromKind(); } catch (e) { sectorTry.push(`kind error ${String(e).slice(0, 120)}`); } }
if (sectorNames.length < 10) { try { await sectorsFromNaver(); } catch (e) { sectorTry.push(`naver error ${String(e).slice(0, 120)}`); } }
sectorError = sectorNames.length < 10 ? sectorTry.join(' | ').slice(0, 900) : '';
const sectorMapped = [...sectorOf].filter((x) => x >= 0).length;
log('sectors', sectorNames.length, 'mapped', sectorMapped);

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
  s.rsi14 = new Float32Array(T).fill(NaN); s.rsi2 = new Float32Array(T).fill(NaN); s.ma20 = new Float32Array(T).fill(NaN); s.mai = new Uint8Array(T); let lastGc = -9999;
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
    // moving-average reads (한서님 12/30: support, golden cross, distance, slope, all four together)
    const m120 = ma(t, 120), m20_10 = ma(t - 10, 20), m60p = ma(t - 1, 60);
    if ((m5 > m20 && m5p <= m20p) || (m20 > m60 && m20p <= m60p)) lastGc = t;
    let mf = 0, sup = false;
    for (let k = t - 2; k <= t; k++) { const a = s.ma20[k], b = ma(k, 60); if ((L[k] <= a * 1.01 && C[k] >= a * 0.99) || (L[k] <= b * 1.01 && C[k] >= b * 0.99)) sup = true; }
    if (sup && C[t] > m20 && C[t] > C[t - 1]) mf |= 1; // pulled back to the 20- or 60-day line and bounced
    if (lastGc >= t - 4) mf |= 2; // 5/20 or 20/60 golden cross in the last 5 sessions
    const disp = C[t] / m20; if (disp >= 0.98 && disp <= 1.06) mf |= 4; // not far from the 20-day line
    if (m20 > m20b && m20b <= m20_10) mf |= 8; // 20-day line just turned up
    if ((mf & 1) && (mf & 4) && m20 > m20b && lastGc >= t - 19 && C[t] > m120) mf |= 16; // all four: bounce, near the line, rising line, recent cross, above the 120-day line
    s.mai[t] = mf;
  }
}
log('chart features');

// ---------- strategy families: each returns a ranked candidate list for signal day t from the universe
const families = {
  hi52: { name: '52주 고가 근접(추세)', src: 'George·Hwang 2004; 그노몬 10년 IC +0.05', list: (u, t) => u.filter((si) => stocks[si].r20[t] > 0).sort((a, b) => stocks[b].hi52[t] - stocks[a].hi52[t]) },
  hi52lv: { name: '52주 고가 + 낮은 변동성', src: '그노몬 조합 점수(IC +0.17)', list: (u, t) => { const rv = [...u].sort((a, b) => stocks[a].vol60[t] - stocks[b].vol60[t]); const rh = [...u].sort((a, b) => stocks[b].hi52[t] - stocks[a].hi52[t]); const sc = new Map(); rv.forEach((si, i) => sc.set(si, i)); rh.forEach((si, i) => sc.set(si, sc.get(si) + i)); return [...u].sort((a, b) => sc.get(a) - sc.get(b)); } },
  mom20: { name: '20일 상승률 상위(단기 모멘텀)', src: 'Jegadeesh·Titman 1993(한국은 약함)', list: (u, t) => [...u].sort((a, b) => stocks[b].r20[t] - stocks[a].r20[t]) },
  breakout: { name: '20일 신고가 돌파 + 거래량 2배', src: '돌파 매매(터틀류); 그노몬 IC -0.04', list: (u, t) => u.filter((si) => stocks[si].hi20[t] > 1 && stocks[si].vr[t] >= 2).sort((a, b) => stocks[b].vr[t] - stocks[a].vr[t]) },
  reversal: { name: '5일 낙폭 상위(단기 반전)', src: 'Jegadeesh 1990; Lehmann 1990', list: (u, t) => u.filter((si) => stocks[si].r5[t] <= -0.08).sort((a, b) => stocks[a].r5[t] - stocks[b].r5[t]) },
  trend2: { name: '52주 고가 + 20일 상승률 합산 순위', src: 'George·Hwang 2004 + Jegadeesh·Titman 1993', list: (u, t) => { const a = [...u].sort((x, y) => stocks[y].hi52[t] - stocks[x].hi52[t]); const b = [...u].sort((x, y) => stocks[y].r20[t] - stocks[x].r20[t]); const sc = new Map(); a.forEach((si, i) => sc.set(si, i)); b.forEach((si, i) => sc.set(si, sc.get(si) + i)); return [...u].sort((x, y) => sc.get(x) - sc.get(y)); } },
  lowvol: { name: '낮은 변동성 상위', src: 'Ang 외 2006; Frazzini·Pedersen 2014', list: (u, t) => [...u].sort((a, b) => stocks[a].vol60[t] - stocks[b].vol60[t]) },
  pead: { name: '실적 발표 뒤 반응이 좋은 종목(PEAD)', src: 'Bernard·Thomas 1989; Eom·Hahn·Sohn 2019(한국)', needs: 'earn', list: (u, t) => {
    const out = [];
    for (const si of u) { const s = stocks[si]; if (!s.earn) continue; for (let d = t - 1; d >= t - 10; d--) { if (!s.earn[d] || d - 1 < 0 || d + 1 > t) continue; const ar = s.C[d + 1] / s.C[d - 1] - KC[d + 1] / KC[d - 1]; if (ar >= 0.03) out.push([si, ar]); break; } }
    return out.sort((a, b) => b[1] - a[1]).map((z) => z[0]);
  } },
  goodnews: { name: '자사주·공급계약 공시 + 반응 플러스', src: 'Ikenberry 외 1995; 그노몬 IC +0.025', needs: 'earn', list: (u, t) => {
    const out = [];
    for (const si of u) { const s = stocks[si]; if (!s.good) continue; for (let d = t; d >= t - 3; d--) { if (!s.good[d]) continue; const ar = s.C[t] / s.C[d - 1] - KC[t] / KC[d - 1]; if (ar > 0) out.push([si, ar]); break; } }
    return out.sort((a, b) => b[1] - a[1]).map((z) => z[0]);
  } },
  foreign: { name: '외국인 5일 순매수 상위', src: 'Choe·Kho·Stulz 1999; 그노몬 20일 IC +0.006', needs: 'flow', list: (u, t) => u.filter((si) => stocks[si].f5[t] > 0.05).sort((a, b) => stocks[b].f5[t] - stocks[a].f5[t]) },
  sector5: { name: '섹터 순환(5일 강한 업종의 대장주)', src: 'Moskowitz·Grinblatt 1999', needs: 'sector', list: (u, t) => sectorList(u, t, 5) },
  sector20: { name: '섹터 순환(20일 강한 업종의 대장주)', src: 'Moskowitz·Grinblatt 1999', needs: 'sector', list: (u, t) => sectorList(u, t, 20) },
  switch: { name: '국면 전환(상승장 추세, 하락장 단기 반전)', src: 'Daniel·Moskowitz 2016(모멘텀 붕괴), 국면 전환', list: (u, t) => (KC[t] > KMA60[t] ? families.trend2.list(u, t) : families.reversal.list(u, t)) },
  pullback: { name: '눌림목(52주 고가 90% 위, 5일 -2~-8%)', src: '추세 속 단기 조정 매수', list: (u, t) => u.filter((si) => { const s = stocks[si]; return s.hi52[t] >= 0.9 && s.r5[t] <= -0.02 && s.r5[t] >= -0.08 && s.r20[t] > 0; }).sort((a, b) => stocks[b].hi52[t] - stocks[a].hi52[t]) },
  newhigh: { name: '52주 신고가 첫날(60일 만의 첫 신고가)', src: 'George·Hwang 2004; 신고가 돌파', list: (u, t) => u.filter((si) => stocks[si].newHigh[t]).sort((a, b) => stocks[b].vr[t] - stocks[a].vr[t]) },
  volearly: { name: '거래대금 급증 초기(거래량 3배, 당일 0~+5%)', src: 'Gervais·Kaniel·Mingelgrin 2001(고거래량 프리미엄)', list: (u, t) => u.filter((si) => { const s = stocks[si]; return s.vr[t] >= 3 && s.r1[t] >= 0 && s.r1[t] <= 0.05 && s.r20[t] < 0.1; }).sort((a, b) => stocks[b].vr[t] - stocks[a].vr[t]) },
  gapup: { name: '갭 상승 +3% 유지 다음 날', src: '갭 지속', list: (u, t) => u.filter((si) => { const s = stocks[si]; return s.gap[t] >= 0.03 && s.C[t] > s.O[t]; }).sort((a, b) => stocks[b].gap[t] - stocks[a].gap[t]) },
  gapdown: { name: '갭 하락 -3% 뒤 양봉 다음 날', src: '갭 메우기', list: (u, t) => u.filter((si) => { const s = stocks[si]; return s.gap[t] <= -0.03 && s.C[t] > s.O[t]; }).sort((a, b) => stocks[a].gap[t] - stocks[b].gap[t]) },
  trend3: { name: '52주 고가 + 20일 상승률 + 낮은 변동성 섞기', src: '여러 신호 섞기', list: (u, t) => { const a = [...u].sort((x, y) => stocks[y].hi52[t] - stocks[x].hi52[t]); const b = [...u].sort((x, y) => stocks[y].r20[t] - stocks[x].r20[t]); const c = [...u].sort((x, y) => stocks[x].vol60[t] - stocks[y].vol60[t]); const sc = new Map(); a.forEach((si, i) => sc.set(si, i)); b.forEach((si, i) => sc.set(si, sc.get(si) + i)); c.forEach((si, i) => sc.set(si, sc.get(si) + i)); return [...u].sort((x, y) => sc.get(x) - sc.get(y)); } },
  trendflow: { name: '추세 조합 + 외국인 20일 순매수 플러스만(수급 자료 종목만, 미래 정보 섞임)', src: '추세 + 수급 확인', needs: 'flow', list: (u, t) => families.trend2.list(u, t).filter((si) => stocks[si].f20[t] > 0) },
  trend100: { name: '추세 조합, 그날 거래대금 상위 100종목 안에서', src: '추세 조합(수급 비교용 기준)', needs: 'flow', list: (u, t) => families.trend2.list(u.slice(0, TOP100), t) },
  trendflow100: { name: '추세 조합 + 외국인 20일 순매수, 그날 상위 100종목 안에서', src: '추세 + 수급 확인(미래 정보 없음)', needs: 'flow', list: (u, t) => families.trend2.list(u.slice(0, TOP100), t).filter((si) => stocks[si].f20[t] > 0) },
  trendearn: { name: '추세 조합, 최근 실적 반응 좋은 종목 먼저', src: '추세 + PEAD', needs: 'earn', list: (u, t) => { const l = families.trend2.list(u, t); return [...l.filter((si) => stocks[si].earnPos[t]), ...l.filter((si) => !stocks[si].earnPos[t])]; } },
  rssector: { name: '업종 대비 상대강도(20일)', src: '업종 상대강도', needs: 'sector', list: (u, t) => rsSector(u, t) },
  harami: { name: '양봉 잉태형(하락 뒤)', src: 'Nison 1991; Marshall·Young·Rose 2006', chart: 1, list: (u, t) => byVr(u.filter((si) => stocks[si].pat[t] & 1), t) },
  engulf: { name: '상승 장악형(하락 뒤)', src: 'Nison 1991; Caginalp·Laurent 1998', chart: 1, list: (u, t) => byVr(u.filter((si) => stocks[si].pat[t] & 2), t) },
  hammer: { name: '망치형(하락 뒤)', src: 'Nison 1991; Lu·Shiu·Liu 2012(대만)', chart: 1, list: (u, t) => byVr(u.filter((si) => stocks[si].pat[t] & 4), t) },
  mstar: { name: '샛별형(하락 뒤)', src: 'Nison 1991', chart: 1, list: (u, t) => byVr(u.filter((si) => stocks[si].pat[t] & 8), t) },
  candle: { name: '캔들 반전 4종 중 아무거나', src: 'Nison 1991; Marshall·Young·Rose 2006', chart: 1, list: (u, t) => byVr(u.filter((si) => stocks[si].pat[t]), t) },
  fvg: { name: 'ICT 상승 FVG 되돌림', src: 'ICT(공개 강의, 논문 검증 없음)', chart: 1, list: (u, t) => byVr(u.filter((si) => stocks[si].ict[t] & 1), t) },
  ob: { name: 'ICT 상승 오더블록 되돌림', src: 'ICT(공개 강의, 논문 검증 없음)', chart: 1, list: (u, t) => byVr(u.filter((si) => stocks[si].ict[t] & 2), t) },
  lsweep: { name: 'ICT 유동성 사냥(20일 저가 깨고 회복)', src: 'ICT·스톱 헌팅; Osler 2003(외환)', chart: 1, list: (u, t) => byVr(u.filter((si) => stocks[si].ict[t] & 4), t) },
  macross: { name: '5·20일선 골든크로스(20일선 상승)', src: 'Brock·Lakonishok·LeBaron 1992', chart: 1, list: (u, t) => byVr(u.filter((si) => stocks[si].ind[t] & 1), t) },
  ma20b: { name: '상승 20일선 지지 반등', src: '이평선 눌림', chart: 1, list: (u, t) => byVr(u.filter((si) => stocks[si].ind[t] & 2), t) },
  support: { name: '60일 지지선 지키고 양봉', src: '지지·저항(Osler 2000)', chart: 1, list: (u, t) => byVr(u.filter((si) => stocks[si].ind[t] & 4), t) },
  resist: { name: '60일 저항선 돌파 + 거래량 1.5배', src: '지지·저항(Osler 2000); Brock 외 1992', chart: 1, list: (u, t) => byVr(u.filter((si) => stocks[si].ind[t] & 8), t) },
  rsi30: { name: 'RSI(14) 30 위로 회복', src: 'Wilder 1978', chart: 1, list: (u, t) => byVr(u.filter((si) => stocks[si].ind[t] & 16), t) },
  rsi2: { name: 'RSI(2) 10 아래 + 200일선 위', src: 'Connors·Alvarez 2009', chart: 1, list: (u, t) => u.filter((si) => stocks[si].ind[t] & 32).sort((a, b) => stocks[a].rsi2[t] - stocks[b].rsi2[t]) },
  tr_pat: { name: '추세 조합 + 최근 3일 캔들 반전 신호', src: '추세 + 진입 시점', list: (u, t) => families.trend2.list(u, t).filter((si) => stocks[si].lastPat[t] >= t - 3) },
  tr_ict: { name: '추세 조합 + 최근 3일 ICT 신호', src: '추세 + 진입 시점', list: (u, t) => families.trend2.list(u, t).filter((si) => stocks[si].lastIct[t] >= t - 3) },
  tr_rsi: { name: '추세 조합 + RSI(14) 70 아래만', src: '추세 + 과열 피하기', list: (u, t) => families.trend2.list(u, t).filter((si) => stocks[si].rsi14[t] < 70) },
  tf_bull: { name: '추세+외국인(상위 100) + 그날 양봉', src: '추세 + 진입 시점', needs: 'flow', list: (u, t) => families.trendflow100.list(u, t).filter((si) => { const s = stocks[si]; return s.C[t] > s.O[t] && s.C[t] > s.C[t - 1]; }) },
  tf_pat: { name: '추세+외국인(상위 100) + 최근 3일 캔들 반전', src: '추세 + 진입 시점', needs: 'flow', list: (u, t) => families.trendflow100.list(u, t).filter((si) => stocks[si].lastPat[t] >= t - 3) },
  tf_ict: { name: '추세+외국인(상위 100) + 최근 3일 ICT 신호', src: '추세 + 진입 시점', needs: 'flow', list: (u, t) => families.trendflow100.list(u, t).filter((si) => stocks[si].lastIct[t] >= t - 3) },
  tf_ma20: { name: '추세+외국인(상위 100) + 20일선 2% 안 눌림', src: '추세 + 진입 시점', needs: 'flow', list: (u, t) => families.trendflow100.list(u, t).filter((si) => stocks[si].L[t] <= stocks[si].ma20[t] * 1.02) },
  tf_rsi: { name: '추세+외국인(상위 100) + RSI(14) 70 아래만', src: '추세 + 과열 피하기', needs: 'flow', list: (u, t) => families.trendflow100.list(u, t).filter((si) => stocks[si].rsi14[t] < 70) },
  ma_sup: { name: '이평선 지지 반등 + 20일 상승 순', src: '이평선 지지(한서님 제안)', chart: 1, list: (u, t) => u.filter((si) => stocks[si].mai[t] & 1).sort((a, b) => stocks[b].r20[t] - stocks[a].r20[t]) },
  ma_gc: { name: '골든크로스 5일 안 + 20일 상승 순', src: 'Brock·Lakonishok·LeBaron 1992', chart: 1, list: (u, t) => u.filter((si) => stocks[si].mai[t] & 2).sort((a, b) => stocks[b].r20[t] - stocks[a].r20[t]) },
  ma_disp: { name: '이격도 98~106% + 20일 상승 순', src: '이격도', chart: 1, list: (u, t) => u.filter((si) => stocks[si].mai[t] & 4).sort((a, b) => stocks[b].r20[t] - stocks[a].r20[t]) },
  ma_slope: { name: '20일선 막 위로 꺾임 + 20일 상승 순', src: '이평선 기울기', chart: 1, list: (u, t) => u.filter((si) => stocks[si].mai[t] & 8).sort((a, b) => stocks[b].r20[t] - stocks[a].r20[t]) },
  ma_all: { name: '이평선 넷 다(지지·이격도·상승 기울기·최근 골든크로스) + 20일 상승 순', src: '한서님 제안', chart: 1, list: (u, t) => u.filter((si) => stocks[si].mai[t] & 16).sort((a, b) => stocks[b].r20[t] - stocks[a].r20[t]) },
  tf_masup: { name: '추세+외국인(상위 100) + 이평선 지지 반등', src: '추세 + 이평선', needs: 'flow', list: (u, t) => families.trendflow100.list(u, t).filter((si) => stocks[si].mai[t] & 1) },
  tf_magc: { name: '추세+외국인(상위 100) + 골든크로스 5일 안', src: '추세 + 이평선', needs: 'flow', list: (u, t) => families.trendflow100.list(u, t).filter((si) => stocks[si].mai[t] & 2) },
  tf_madisp: { name: '추세+외국인(상위 100) + 이격도 98~106%', src: '추세 + 이평선', needs: 'flow', list: (u, t) => families.trendflow100.list(u, t).filter((si) => stocks[si].mai[t] & 4) },
  tf_maslope: { name: '추세+외국인(상위 100) + 20일선 막 위로 꺾임', src: '추세 + 이평선', needs: 'flow', list: (u, t) => families.trendflow100.list(u, t).filter((si) => stocks[si].mai[t] & 8) },
  tf_maall: { name: '추세+외국인(상위 100) + 이평선 넷 다', src: '추세 + 이평선', needs: 'flow', list: (u, t) => families.trendflow100.list(u, t).filter((si) => stocks[si].mai[t] & 16) },
  sc_cnt: { name: '종목 점수(조건 개수, 수급 빼고) 상위', src: '한서님 제안: 조건 하나당 1점', list: (u, t) => scoreList(u, t, 'cnt') },
  sc_bonus: { name: '종목 점수(개수 + 겹친 종류 보너스, 수급 빼고) 상위', src: '한서님 제안: 여러 종류가 겹치면 가산점', list: (u, t) => scoreList(u, t, 'bonus') },
  sc_cntf: { name: '종목 점수(조건 개수, 외국인·공시 포함) 상위', src: '한서님 제안', needs: 'flow', list: (u, t) => scoreList(u, t, 'cntf') },
  sc_bonusf: { name: '종목 점수(개수 + 보너스, 외국인·공시 포함) 상위', src: '한서님 제안', needs: 'flow', list: (u, t) => scoreList(u, t, 'bonusf') },
  cnn: { name: '차트 이미지 CNN 점수 상위(5일 뒤 상승 확률)', src: 'Jiang·Kelly·Xiu 2023', needs: 'cnn', list: (u, t) => u.filter((si) => stocks[si].cnn && stocks[si].cnn[t] >= 0).sort((a, b) => stocks[b].cnn[t] - stocks[a].cnn[t]) },
  tf_cnn: { name: '지금 규칙(추세+외국인) 후보를 CNN 점수 순으로', src: '추세 + 수급 + CNN', needs: 'cnn', list: (u, t) => families.trendflow100.list(u, t).filter((si) => stocks[si].cnn && stocks[si].cnn[t] >= 0).sort((a, b) => stocks[b].cnn[t] - stocks[a].cnn[t]) },
  tf_cnn55: { name: '지금 규칙 후보 중 CNN 점수 0.55 이상만', src: '추세 + 수급 + CNN 거르기', needs: 'cnn', list: (u, t) => families.trendflow100.list(u, t).filter((si) => stocks[si].cnn && stocks[si].cnn[t] >= 0.55) },
  ...(() => {
    // shortlisted sideways-box and pullback setups (scripts/lib-setups.mjs), lists filled once per day in stCache
    if (!process.env.SETUPS_FILE) return {};
    const ids = JSON.parse(readFileSync(process.env.SETUPS_FILE, 'utf8'));
    return Object.fromEntries(ids.map((id) => { const sp = SU.SETUPS[id]; return ['st' + id, { name: SU.label(sp), src: '횡보·눌림(한서님 12/30)', needs: sp.flow ? 'flow' : undefined, setup: sp, list: () => stCache.get(id) ?? [] }]; }));
  })(),
  tf_cnnx: { name: '지금 규칙 후보에서 그날 CNN 점수 하위 10% 빼기', src: '추세 + 수급 + CNN 피할 종목', needs: 'cnn', list: (u, t) => families.trendflow100.list(u, t).filter((si) => !(stocks[si].cnn && stocks[si].cnn[t] >= 0 && stocks[si].cnn[t] <= CNNQ10[t])) },
  random: { name: '무작위 5종목(운 기준선)', src: '-', list: (u) => { const a = [...u]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; } },
};
const USE_SETUPS = !!(process.env.SETUP_SCREEN || process.env.SETUPS_FILE);
if (USE_SETUPS) { for (const s of stocks) SU.prep(s, T); log('setup features'); }
let stCache = new Map();
const live = (t) => { const l = []; for (let si = 0; si < S; si++) { const s = stocks[si]; if (s.n[t] >= 250 && s.C[t] >= 1000 && !Number.isNaN(s.tv20[t]) && !Number.isNaN(s.vol60[t]) && (UNIV !== 'all' || (s.tv20[t] >= MINTV && s.V[t] > 0 && s.V[t - 1] > 0 && s.V[t - 2] > 0 && s.V[t - 3] > 0 && s.V[t - 4] > 0))) l.push(si); } return l; };
let liveCache = new Map();

if (process.env.SETUP_SCREEN) {
  // pass 1: every setup as an event study (buy next open, sell the close 3 or 9 sessions later), excess over the
  // same day's universe average, t from day averages. Used to shortlist on the years before 2023 only.
  const HOLDS = [3, 9], NS = SU.SETUPS.length, K = NS * 2 * 2; // setup x hold x period
  const st = { n: new Float64Array(K), raw: new Float64Array(K), ex: new Float64Array(K), dm: new Float64Array(K), dq: new Float64Array(K), days: new Float64Array(K) };
  const dsum = new Float64Array(NS * 2), dcnt = new Float64Array(NS * 2), dex = new Float64Array(NS * 2);
  const exitPx = (s, t, h) => { for (let k = Math.min(T - 1, t + h); k > t; k--) if (!Number.isNaN(s.C[k])) return k === t + h || s.last < t + h ? s.C[k] : NaN; return NaN; };
  let uSum = 0, uDays = 0, base = { pre: [[], []], post: [[], []] };
  for (let t = 260; t < T - 10; t++) {
    const u = live(t), per = cal[t] < SPLIT ? 0 : 1;
    uSum += u.length; uDays++;
    const rets = u.map((si) => { const s = stocks[si], o = s.O[t + 1]; return HOLDS.map((h) => { const x = exitPx(s, t, h); return o > 0 && x > 0 ? x / o - 1 : NaN; }); });
    const bm = HOLDS.map((_, j) => { let a = 0, c = 0; for (const r of rets) if (!Number.isNaN(r[j])) { a += r[j]; c++; } return c ? a / c : NaN; });
    bm.forEach((v, j) => base[per ? 'post' : 'pre'][j].push(v));
    const touched = [];
    u.forEach((si, ui) => {
      const s = stocks[si], bs = SU.basesAt(s, t); if (!bs.length) return;
      const [fl, ab, sl, di] = SU.optsAt(s, t);
      for (const b of bs) for (const f of fl) for (const a of ab) for (const g of sl) for (const d of di) {
        const id = SU.setupId(b, f, a, g, d);
        for (let j = 0; j < 2; j++) { const r = rets[ui][j]; if (Number.isNaN(r)) continue; const q = id * 2 + j; if (!dcnt[q]) touched.push(q); dsum[q] += r; dex[q] += r - bm[j]; dcnt[q]++; }
      }
    });
    for (const q of touched) {
      const k = q * 2 + per;
      st.n[k] += dcnt[q]; st.raw[k] += dsum[q]; st.ex[k] += dex[q]; const m = dex[q] / dcnt[q]; st.dm[k] += m; st.dq[k] += m * m; st.days[k]++;
      dsum[q] = 0; dex[q] = 0; dcnt[q] = 0;
    }
    if (t % 250 === 0) log('screen', cal[t]);
  }
  const cell = (id, j, p) => { const k = (id * 2 + j) * 2 + p, n = st.n[k], d = st.days[k]; if (!n) return null; const m = st.dm[k] / d, v = st.dq[k] / d - m * m; return { n, days: d, raw: st.raw[k] / n, exTrade: st.ex[k] / n, ex: m, t: d > 2 && v > 0 ? m / Math.sqrt(v / (d - 1)) : NaN }; };
  const rows = SU.SETUPS.map((sp) => ({ id: sp.id, label: SU.label(sp), sp, h: HOLDS.map((h, j) => ({ hold: h, pre: cell(sp.id, j, 0), post: cell(sp.id, j, 1) })) }));
  const COSTS = { '0.23%': 0.0023, '0.41%': 0.0041, '0.90%': 0.009 };
  const ok = (c, minN) => c && c.n >= minN && c.days >= 30;
  const dist = HOLDS.map((h, j) => {
    const rs = rows.filter((r) => ok(r.h[j].pre, 100) && ok(r.h[j].post, 100));
    const share = (f) => rs.filter(f).length / (rs.length || 1);
    return { hold: h, setups: rs.length, exBoth: share((r) => r.h[j].pre.ex > 0 && r.h[j].post.ex > 0), net: Object.fromEntries(Object.entries(COSTS).map(([k, c]) => [k, share((r) => r.h[j].pre.raw - c > 0 && r.h[j].post.raw - c > 0)])),
      byKind: Object.fromEntries(['box', 'pb'].map((kd) => { const x = rs.filter((r) => r.sp.kind === kd); return [kd, { n: x.length, exBoth: x.filter((r) => r.h[j].pre.ex > 0 && r.h[j].post.ex > 0).length / (x.length || 1) }]; })) };
  });
  // shortlist on the years before 2023 only: best day-clustered t of excess, at least 300 trades on 60 days
  const scoreOf = (r) => Math.max(...r.h.map((x) => (ok(x.pre, 300) && x.pre.days >= 60 ? x.pre.t : -Infinity)));
  const ranked = rows.filter((r) => scoreOf(r) > -Infinity).sort((a, b) => scoreOf(b) - scoreOf(a));
  // skip a setup whose pre-2023 trades are exactly another's (a wider box that adds no new days, say)
  const seenSig = new Set(), uniq = ranked.filter((r) => { const sig = r.h.map((x) => `${x.pre?.n}|${x.pre?.raw?.toFixed(6)}`).join(','); if (seenSig.has(sig)) return false; seenSig.add(sig); return true; });
  const short = uniq.slice(0, 24).map((r) => r.id);
  for (const e of ['break', 'in', 'inlow', 'now', 'bull', 's5', 's20', 's60', 's120']) { const best = uniq.find((r) => r.sp.entry === e); if (best && !short.includes(best.id)) short.push(best.id); }
  const nb = (r) => { const ns = SU.neighbours(r.sp).map((x) => rows[x.id]); const j = r.h[1].pre && r.h[1].pre.t >= (r.h[0].pre?.t ?? -9) ? 1 : 0; const v = ns.filter((x) => ok(x.h[j].pre, 100) && ok(x.h[j].post, 100)); return { hold: HOLDS[j], n: v.length, preEx: v.filter((x) => x.h[j].pre.ex > 0).length / (v.length || 1), postEx: v.filter((x) => x.h[j].post.ex > 0).length / (v.length || 1) }; };
  const pc = (x) => (x == null || !Number.isFinite(x) ? '-' : `${(x * 100).toFixed(2)}%`), f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '-');
  const md = [`# 횡보·눌림 변형 1차 거르기 (${new Date().toISOString().slice(0, 10)})`, '',
    `**종목 범위: 전 종목 중 20일 평균 거래대금 ${(MINTV / 1e8).toFixed(0)}억 원 이상·최근 5일 매일 거래(하루 평균 ${Math.round(uSum / uDays)}종목, 상장폐지 포함) · 비용: 왕복 0.23%·0.41%·0.90% · 기간: ${cal[260]}~${cal[T - 11]}, 2023 전으로 고르고 2023~로 확인 · 변형 ${SU.SETUPS.length}개 × 보유 3·9일 = ${SU.SETUPS.length * 2}개**`, '',
    '52주 고가 조건은 없어요. 다음 날 시가에 사서 3일·9일째 종가에 판 수익을, 같은 날 같은 범위 전 종목에 산 경우와 비교했어요(손절 없음, 손절은 2차 대회에서). \'전 종목 대비\'와 t는 날짜별 평균으로 계산해 신호가 몰린 날이 부풀지 않게 했어요. 2023 전 성적이 똑같은 변형(넓은 박스가 새 날을 더하지 않는 경우 등)은 하나만 남겼어요.', '',
    '## 변형 분포 (두 기간 모두 100건 이상인 변형)', '',
    '| 보유 | 변형 수 | 두 기간 모두 전 종목보다 나음 | 박스만 | 눌림만 | 두 기간 모두 비용 뒤 플러스(0.23%) | (0.41%) | (0.90%) |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...dist.map((d) => `| ${d.hold}일 | ${d.setups} | ${pc(d.exBoth)} | ${pc(d.byKind.box.exBoth)} | ${pc(d.byKind.pb.exBoth)} | ${pc(d.net['0.23%'])} | ${pc(d.net['0.41%'])} | ${pc(d.net['0.90%'])} |`), '',
    `같은 기간 전 종목 평균(비용 전): 3일 ${pc(mean(base.pre[0]))}→${pc(mean(base.post[0]))}, 9일 ${pc(mean(base.pre[1]))}→${pc(mean(base.post[1]))} (2023 전→2023~).`, '',
    '## 2023 전 성적 상위 15개와 2023~ 결과 (2차 대회로 넘긴 것 포함)', '',
    '| 변형 | 보유 | 2023 전 건수 | 2023 전 전 종목 대비 | t | 2023~ 건수 | 2023~ 전 종목 대비 | t | 2023~ 비용 0.90% 뒤 | 이웃 변형 2023~ 나음 비율 |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...uniq.slice(0, 15).map((r) => { const j = r.h[1].pre && ok(r.h[1].pre, 300) && r.h[1].pre.t >= (ok(r.h[0].pre, 300) ? r.h[0].pre.t : -9) ? 1 : 0; const x = r.h[j], n = nb(r); return `| ${r.label} | ${HOLDS[j]}일 | ${x.pre.n} | ${pc(x.pre.ex)} | ${f1(x.pre.t)} | ${x.post?.n ?? 0} | ${pc(x.post?.ex)} | ${f1(x.post?.t)} | ${pc(x.post ? x.post.raw - 0.009 : NaN)} | ${pc(n.postEx)} (${n.n}개) |`; }), ''];
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, 'stage1.md'), md.join('\n') + '\n');
  await writeFile(join(OUT, 'stage1.json'), JSON.stringify({ method: 'gnm-hackathon-setups-v1', dist, short, base, rows: rows.map((r) => ({ id: r.id, label: r.label, h: r.h })) }));
  await writeFile(process.env.SETUP_SCREEN, JSON.stringify(short));
  console.log(md.join('\n'));
  log('screen done, shortlist', short.length);
  process.exit(0);
}
// 한서님 12/30: every condition that holds adds a point (OR), stocks meeting several kinds add more (AND),
// and every stock gets a daily grade S, A+/A0/A-, B+/B0/B-, C, D, E, F by its score rank in the universe.
const COND_GROUPS = [['hi52', 'r20'], ['masup', 'magc', 'madisp', 'maslope'], ['candle', 'ict', 'rsi'], ['f20', 'news']];
function conds(si, t, withFlow) {
  const s = stocks[si];
  const c = { hi52: s.hi52[t] >= 0.9, r20: s.r20[t] > 0, masup: !!(s.mai[t] & 1), magc: !!(s.mai[t] & 2), madisp: !!(s.mai[t] & 4), maslope: !!(s.mai[t] & 8),
    candle: s.lastPat[t] >= t - 3, ict: s.lastIct[t] >= t - 3, rsi: s.rsi14[t] >= 50 && s.rsi14[t] < 70 };
  if (withFlow) { c.f20 = s.f20[t] > 0; c.news = !!s.earnPos[t] || (() => { if (!s.good) return false; for (let k = t; k > t - 20; k--) if (s.good[k]) return true; return false; })(); }
  return c;
}
function score(si, t, ver) {
  const withFlow = ver.endsWith('f'), c = conds(si, t, withFlow);
  let n = 0, kinds = 0;
  for (const g of COND_GROUPS) { let any = false; for (const k of g) if (c[k]) { n++; any = true; } if (any && (withFlow || g[0] !== 'f20')) kinds++; }
  return ver.startsWith('bonus') ? n + kinds : n; // bonus: one more point for each kind of condition that is met
}
function scoreList(u, t, ver) {
  const sc = new Map(u.map((si) => [si, score(si, t, ver)]));
  return [...u].sort((a, b) => sc.get(b) - sc.get(a) || stocks[b].r20[t] - stocks[a].r20[t]);
}
const GRADES = ['S', 'A+', 'A0', 'A-', 'B+', 'B0', 'B-', 'C', 'D', 'E', 'F'], GCUT = [0.02, 0.05, 0.1, 0.15, 0.25, 0.35, 0.45, 0.6, 0.75, 0.9, 1];
const gradeStats = {}; // ver|period|grade|h -> [n, sum, hit]
function byVr(l, t) { return l.sort((a, b) => (stocks[b].vr[t] || 0) - (stocks[a].vr[t] || 0)); }
function rsSector(u, t) {
  if (!sectorNames.length) return [];
  const all = liveCache.get(t) ?? live(t);
  const sum = new Float64Array(sectorNames.length), cnt = new Int32Array(sectorNames.length);
  for (const si of all) { const g = sectorOf[si]; if (g < 0) continue; const r = stocks[si].r20[t]; if (Number.isNaN(r)) continue; sum[g] += Math.max(-0.5, Math.min(0.5, r)); cnt[g]++; }
  return u.filter((si) => sectorOf[si] >= 0 && cnt[sectorOf[si]] >= 5 && stocks[si].r20[t] > 0).map((si) => [si, stocks[si].r20[t] - sum[sectorOf[si]] / cnt[sectorOf[si]]]).sort((a, b) => b[1] - a[1]).map((z) => z[0]);
}
function sectorList(u, t, L) {
  if (!sectorNames.length) return [];
  const all = liveCache.get(t) ?? live(t);
  const sum = new Float64Array(sectorNames.length), cnt = new Int32Array(sectorNames.length);
  for (const si of all) { const g = sectorOf[si]; if (g < 0) continue; const s = stocks[si]; const r = s.C[t] / s.C[t - L] - 1; if (Number.isNaN(r)) continue; sum[g] += Math.max(-0.5, Math.min(0.5, r)); cnt[g]++; }
  const ranked = [...sectorNames.keys()].filter((g) => cnt[g] >= 5).sort((a, b) => sum[b] / cnt[b] - sum[a] / cnt[a]).slice(0, 2);
  const lists = ranked.map((g) => u.filter((si) => sectorOf[si] === g).sort((a, b) => stocks[b].tv20[t] - stocks[a].tv20[t]));
  const out = []; for (let k = 0; k < KEEP; k++) for (const l of lists) if (l[k] !== undefined) out.push(l[k]);
  return out;
}
const available = (f) => !f.needs || (f.needs === 'earn' ? eventCount > 0 : f.needs === 'flow' ? flowCount > 0 : f.needs === 'cnn' ? cnnCount > 0 : sectorNames.length > 0);
// FAMS=a,b,c runs only those families (plus the random rivals), to keep scenario runs short
const FAMS = process.env.FAMS ? new Set(process.env.FAMS.split(',')) : null;
const famKeys = Object.keys(families).filter((k) => available(families[k]) && (!FAMS || FAMS.has(k) || k === 'random'));
log('families', famKeys.join(','));

// candidates per day: [family][noMax] -> Int32 list
const cand = Array.from({ length: T }, () => ({}));
const sigStats = {}; const candN = {};
for (let t = 253; t < T; t++) {
  const l = live(t); liveCache = new Map([[t, l]]);
  l.sort((a, b) => stocks[b].tv20[t] - stocks[a].tv20[t]);
  const u = l.slice(0, UNIVERSE);
  if (process.env.SETUPS_FILE) {
    stCache = new Map();
    const want = famKeys.filter((k) => families[k].setup).map((k) => families[k].setup);
    for (const si of u) {
      const s = stocks[si], bs = SU.basesAt(s, t); if (!bs.length) continue;
      let op = null;
      for (const sp of want) { if (!bs.includes(sp.b)) continue; op ??= SU.optsAt(s, t); const [fl, ab, sl, di] = op;
        if (fl.includes(SU.OPTS.flow.indexOf(sp.flow)) && ab.includes(SU.OPTS.above.indexOf(sp.above)) && sl.includes(SU.OPTS.slope.indexOf(sp.slope)) && di.includes(SU.OPTS.disp.indexOf(sp.disp))) { const l2 = stCache.get(sp.id) ?? []; l2.push(si); stCache.set(sp.id, l2); } }
    }
  }
  if (t + 9 < T) for (const ver of ['cnt', 'bonus', ...(flowCount ? ['cntf', 'bonusf'] : [])]) {
    if (ver.endsWith('f') && cal[t] < 20200301) continue;
    const l = scoreList(u, t, ver), per = cal[t] < SPLIT ? 'pre' : 'post';
    l.forEach((si, i) => {
      const s = stocks[si], e = s.O[t + 1]; if (!(e > 0)) return;
      const g = GRADES[GCUT.findIndex((c) => (i + 1) / l.length <= c)];
      for (const h of [5, 9]) { const x = s.C[t + h]; if (Number.isNaN(x)) continue; const ex = x / e - 1 - (KC[t + h] / KC[t] - 1); const a = gradeStats[`${ver}|${per}|${g}|${h}`] ??= [0, 0, 0]; a[0]++; a[1] += ex; if (ex > 0) a[2]++; }
    });
  }
  for (const k of famKeys) {
    if (k === 'random') continue;
    const full = families[k].list(u, t);
    if (families[k].chart && t + 5 < T) {
      const st = sigStats[k] ??= { pre: { n: 0, sum: 0, hit: 0, sq: 0 }, post: { n: 0, sum: 0, hit: 0, sq: 0 }, days: new Set() };
      const b = cal[t] < SPLIT ? st.pre : st.post;
      const kr = KC[t + 5] / KC[t] - 1;
      for (const si of full) { const s = stocks[si]; const e = s.O[t + 1], x = s.C[t + 5]; if (!(e > 0) || Number.isNaN(x)) continue; const ex = x / e - 1 - kr; b.n++; b.sum += ex; b.sq += ex * ex; if (ex > 0) b.hit++; }
      if (full.length) st.days.add(t);
    }
    const cn = candN[k] ??= { pre: [0, 0, 0], post: [0, 0, 0] }; const cb = cal[t] < SPLIT ? cn.pre : cn.post; cb[0]++; cb[1] += Math.min(full.length, KEEP); if (full.length) cb[2]++;
    cand[t][k] = full.slice(0, KEEP);
    cand[t][k + '|nomax'] = full.filter((si) => !(stocks[si].max20[t] > 0.15)).slice(0, KEEP);
  }
  cand[t].uni = u; (globalThis.uSizes ??= []).push(u.length);
}
log('candidates', 'universe size median', [...globalThis.uSizes].sort((a, b) => a - b)[globalThis.uSizes.length >> 1]);

// ---------- contest engine (same rules as hackathon-backtest.mjs, without the moving-average target)
const PAUSE1 = process.env.PAUSE1 === '1';
function contest(vr, start, trades) {
  const end = start + WINDOW - 1;
  let cash = 1, pos = [], queue = [], pausedUntil = -1, peak = 1, prevEq = 1, maxDD = 0, expo = 0, buys = 0, turn = 0;
  const risk = vr.risk ?? RISK, wBase = vr.allin ? CAP : Math.min(vr.cap ?? CAP, risk / vr.stop);
  const sell = (p, px, t, why) => { const net = p.q * px * (1 - SLIP) * (1 - FEE - TAX); cash += net; trades?.push({ in: cal[p.t], ret: net / p.cost - 1, why }); };
  const signals = (t, eq) => {
    const draw = vr.allin ? 0 : eq - 1;
    if (!vr.allin && t <= pausedUntil) return [];
    if (draw <= -0.05) return [];
    if (vr.regime && !(KC[t] > KMA60[t])) return [];
    if (vr.once && t >= start) return [];
    const list = vr.fam === 'random' ? families.random.list(cand[t].uni) : (cand[t][vr.fam + (vr.nomax ? '|nomax' : '')] ?? []);
    const held = new Set(pos.map((p) => p.si));
    const room = SLOTS - pos.length;
    const scale = draw <= -0.03 ? 0.5 : 1;
    const vt = vr.voltgt ? Math.max(0.5, Math.min(1.5, 0.01 / (KVOL[t] || 0.01))) : 1;
    return list.filter((si) => !held.has(si)).slice(0, Math.max(0, room)).map((si) => ({ si, w: Math.min(vr.cap ?? CAP, wBase * vt) * scale }));
  };
  queue = signals(start - 1, 1);
  for (let t = start; t <= end; t++) {
    const eqOpen = cash + pos.reduce((a, p) => a + p.q * (Number.isNaN(stocks[p.si].C[t - 1]) ? p.px : stocks[p.si].C[t - 1]), 0);
    for (const b of queue) {
      const s = stocks[b.si]; const o = s.O[t];
      if (Number.isNaN(o) || o <= 0) continue;
      const amt = Math.min(cash, b.w * eqOpen);
      if (amt <= 0.001) continue;
      const px = o * (1 + SLIP);
      if (vr.fill) cash -= amt * (ETF_SLIP + FEE); // sell that much of the index sleeve first
      buys++; turn += amt / eqOpen; cash -= amt; pos.push({ si: b.si, q: amt * (1 - FEE) / px, px, stop: vr.stop >= 1 ? -1 : px * (1 - vr.stop), t, cost: amt });
    }
    queue = [];
    if (vr.fill) { const k0 = t === start ? (KO[t] > 0 ? KO[t] : KC[t - 1]) * (1 + ETF_SLIP) : KC[t - 1]; cash *= KC[t] / k0; }
    const keep = [];
    for (const p of pos) {
      const s = stocks[p.si];
      if (Number.isNaN(s.C[t])) { if (s.last < t) sell(p, s.C[s.last], t, 'delisted'); else keep.push(p); continue; }
      if (s.L[t] <= p.stop) { sell(p, Math.min(s.O[t], p.stop), t, 'stop'); continue; }
      if (t - p.t + 1 >= vr.hold && t < end) { sell(p, s.C[t], t, 'time'); continue; }
      keep.push(p);
    }
    pos = keep;
    const eq = cash + pos.reduce((a, p) => a + p.q * (Number.isNaN(stocks[p.si].C[t]) ? p.px : stocks[p.si].C[t]), 0);
    // pausedUntil = t + 1 blocks the buys at the next two opens (signals made on t and t + 1); PAUSE1=1 blocks only the next one
    if (eq / prevEq - 1 <= -0.02) pausedUntil = t + (PAUSE1 ? 0 : 1);
    expo += 1 - cash / eq;
    prevEq = eq; peak = Math.max(peak, eq); maxDD = Math.min(maxDD, eq / peak - 1);
    if (t < end) queue = signals(t, eq);
  }
  for (const p of pos) { const s = stocks[p.si]; const c = Number.isNaN(s.C[end]) ? (s.last < end ? s.C[s.last] : p.px) : s.C[end]; sell(p, c, end, 'end'); }
  if (vr.fill) cash *= 1 - ETF_SLIP - FEE;
  return { ret: cash - 1, kospi: KC[end] / KC[start - 1] - 1, maxDD, expo: expo / WINDOW, buys, turn };
}
// index sleeve: buy the KOSPI (as an ETF) at the first open, sell at the last close; trend version only if above its 60-day average
const idxRet = (start) => { const end = start + WINDOW - 1; const o = KO[start] > 0 ? KO[start] : KC[start - 1]; return (KC[end] / o) * (1 - ETF_SLIP) ** 2 * (1 - FEE) ** 2 - 1; };
function indexContest(start, mode) {
  const end = start + WINDOW - 1, k = KC[end] / KC[start - 1] - 1;
  if (mode === 'idx') return { ret: idxRet(start), kospi: k, maxDD: 0, expo: 1 };
  if (mode === 'idx60') return KC[start - 1] > KMA60[start - 1] ? { ret: idxRet(start), kospi: k, maxDD: 0, expo: 1 } : { ret: 0, kospi: k, maxDD: 0, expo: 0 };
  if (mode === 'dual') {
    // hold whichever of KOSPI and KOSDAQ rose more over 60 sessions, if it rose; else cash
    const rk = KC[start - 1] / KC[start - 61] - 1, rq = QC[start - 1] / QC[start - 61] - 1;
    if (!(Math.max(rk, Number.isNaN(rq) ? -1 : rq) > 0)) return { ret: 0, kospi: k, maxDD: 0, expo: 0 };
    if (rk >= rq || Number.isNaN(rq)) return { ret: idxRet(start), kospi: k, maxDD: 0, expo: 1 };
    const o = QO[start] > 0 ? QO[start] : QC[start - 1];
    return { ret: (QC[end] / o) * (1 - ETF_SLIP) ** 2 * (1 - FEE) ** 2 - 1, kospi: k, maxDD: 0, expo: 1 };
  }
  if (mode === 'tom') {
    // turn of the month: hold only on the last 2 and first 3 sessions of a month
    let eq = 1, inMkt = false, ex = 0;
    const tomDay = (t) => { const m = Math.floor(cal[t] / 100); const next = t + 1 < T ? Math.floor(cal[t + 1] / 100) : m, next2 = t + 2 < T ? Math.floor(cal[t + 2] / 100) : m; const p1 = Math.floor(cal[t - 1] / 100), p2 = Math.floor(cal[t - 2] / 100), p3 = Math.floor(cal[t - 3] / 100); return next !== m || next2 !== m || p1 !== m || p2 !== m || p3 !== m; };
    for (let t = start; t <= end; t++) {
      const want = tomDay(t);
      if (want && !inMkt) { eq *= (1 - ETF_SLIP) * (1 - FEE) * KC[t] / (KO[t] > 0 ? KO[t] : KC[t - 1]); inMkt = true; ex++; continue; }
      if (!want && inMkt) { eq *= ((KO[t] > 0 ? KO[t] : KC[t - 1]) / KC[t - 1]) * (1 - ETF_SLIP) * (1 - FEE); inMkt = false; continue; }
      if (inMkt) { eq *= KC[t] / KC[t - 1]; ex++; }
    }
    if (inMkt) eq *= (1 - ETF_SLIP) * (1 - FEE);
    return { ret: eq - 1, kospi: k, maxDD: 0, expo: ex / WINDOW };
  }
  // daily: hold the next session when the close is above the 20-day average, pay costs on each switch
  let eq = 1, inMkt = false, ex = 0;
  for (let t = start; t <= end; t++) {
    const want = KC[t - 1] > KMA20[t - 1];
    if (want && !inMkt) { eq *= (1 - ETF_SLIP) * (1 - FEE) * KC[t] / (KO[t] > 0 ? KO[t] : KC[t - 1]); inMkt = true; ex++; continue; }
    if (!want && inMkt) { eq *= ((KO[t] > 0 ? KO[t] : KC[t - 1]) / KC[t - 1]) * (1 - ETF_SLIP) * (1 - FEE); inMkt = false; continue; }
    if (inMkt) { eq *= KC[t] / KC[t - 1]; ex++; }
  }
  if (inMkt) eq *= (1 - ETF_SLIP) * (1 - FEE);
  return { ret: eq - 1, kospi: k, maxDD: 0, expo: ex / WINDOW };
}

// ---------- run
const starts = []; for (let t = 262; t + WINDOW - 1 < T; t++) starts.push(t);
function summarize(rows) {
  const ex = rows.map((r) => r.ret - r.kospi), ret = rows.map((r) => r.ret);
  return { n: rows.length, meanRet: mean(ret), medianRet: q(ret, 0.5), sd: sd(ret), p10: q(ret, 0.1), p90: q(ret, 0.9), meanEx: mean(ex), sdEx: sd(ex), beat: ex.filter((e) => e > 0).length / (ex.length || 1), lossOver5: ret.filter((r) => r <= -0.05).length / (ret.length || 1), meanMaxDD: mean(rows.map((r) => r.maxDD)), meanExpo: mean(rows.map((r) => r.expo ?? 1)), meanBuys: mean(rows.map((r) => r.buys ?? 0)), meanTurn: mean(rows.map((r) => r.turn ?? 0)) };
}
// flows and filings start in 2020, so their families are chosen on 2020-2022 contests
const FLOW_FROM = 20200301;
const variants = [];
for (const fam of famKeys) {
  if (fam === 'random') continue;
  for (const hold of [3, 5, 9]) for (const stop of [0.05, 0.07, 0.1]) for (const regime of [false, true]) for (const nomax of [false, true]) variants.push({ id: variants.length, fam, hold, stop, regime, nomax });
}
const runs = new Map(); // id -> per-start rows
const results = [];
for (const vr of variants) {
  const rows = []; const from = families[vr.fam].needs && families[vr.fam].needs !== 'sector' ? FLOW_FROM : 0;
  for (const s of starts) if (cal[s] >= from) rows.push({ d: cal[s], s, ...contest(vr, s) });
  runs.set(vr.id, rows);
  results.push({ ...vr, train: summarize(rows.filter((r) => r.d < SPLIT)), test: summarize(rows.filter((r) => r.d >= SPLIT)) });
  if (vr.id % 36 === 35) log('variant', vr.id + 1, '/', variants.length);
}
const idxRows = {};
for (const m of ['idx', 'idx60', 'idx20d', 'dual', 'tom']) idxRows[m] = starts.map((s) => ({ d: cal[s], s, ...indexContest(s, m) }));
log('index');

// rivals: random teams per start, two styles: same brakes (stop 7%) and all-in (5 x 20%, no stop, hold to the end)
const rivalBrake = new Map(), rivalAllin = new Map();
for (const s of starts) {
  const a = [], b = [];
  for (let k = 0; k < RAND_TEAMS; k++) {
    a.push(contest({ fam: 'random', hold: 9, stop: 0.07, regime: false, nomax: false }, s).ret);
    b.push(contest({ fam: 'random', hold: 9, stop: 0.05 * 100, regime: false, nomax: false, allin: true }, s).ret);
  }
  rivalBrake.set(s, a); rivalAllin.set(s, b);
}
log('rivals');
// all-in teams: 20% each, stop >= 1 means no stop, no brakes
function rankStats(rows, rivals) {
  let first = 0, top3 = 0, n = 0; const ranks = [];
  for (const r of rows) {
    const pool = rivals.get(r.s); if (!pool) continue;
    for (let rep = 0; rep < 20; rep++) {
      const pick = []; const used = new Set();
      while (pick.length < RIVALS) { const j = Math.floor(rnd() * pool.length); if (!used.has(j)) { used.add(j); pick.push(pool[j]); } }
      const rank = 1 + pick.filter((x) => x > r.ret || (x === r.ret && rnd() < 0.5)).length;
      ranks.push(rank); if (rank === 1) first++; if (rank <= 3) top3++; n++;
    }
  }
  return { first: first / (n || 1), top3: top3 / (n || 1), meanRank: mean(ranks) };
}
// chained non-overlapping contests: what the same rules do over years
function chainStats(rows, from, to) {
  const pts = rows.filter((r) => r.d >= from && r.d < to);
  const picked = []; let next = -1;
  for (const r of pts) if (r.s >= next) { picked.push(r); next = r.s + WINDOW; }
  let eq = 1, k = 1, peak = 1, dd = 0;
  for (const r of picked) { eq *= 1 + r.ret; k *= 1 + r.kospi; peak = Math.max(peak, eq); dd = Math.min(dd, eq / peak - 1); }
  const years = picked.length * WINDOW / 245;
  return { contests: picked.length, total: eq - 1, kospiTotal: k - 1, cagr: years ? eq ** (1 / years) - 1 : NaN, kospiCagr: years ? k ** (1 / years) - 1 : NaN, maxDD: dd };
}

function tStat(rows, f) { const pts = []; let next = -1; for (const r of rows) if (r.s >= next) { pts.push(f(r)); next = r.s + WINDOW; } const m = mean(pts), d = sd(pts); return pts.length > 2 && d > 0 ? m / (d / Math.sqrt(pts.length)) : NaN; }
function stability(fam) { const rs = results.filter((r) => r.fam === fam); return { n: rs.length, testPos: rs.filter((r) => r.test.meanRet > 0).length / (rs.length || 1), bothPos: rs.filter((r) => r.test.meanRet > 0 && r.train.meanRet > 0).length / (rs.length || 1), trainPos: rs.filter((r) => r.train.meanRet > 0).length / (rs.length || 1) }; }
// pick per family on its training contests: best mean return with at most 15% of contests losing 5%+
const picks = [];
for (const fam of famKeys) {
  if (fam === 'random') continue;
  const rs = results.filter((r) => r.fam === fam && r.train.n > 30);
  const ok = rs.filter((r) => r.train.lossOver5 <= 0.15);
  const p = [...(ok.length ? ok : rs)].sort((a, b) => b.train.meanRet - a.train.meanRet)[0];
  if (p) picks.push(p);
}
// mixed: half in the KOSPI sleeve, half in the family's pick (sleeves run side by side)
const mixRows = (rows) => rows.map((r) => ({ ...r, ret: 0.5 * idxRet(r.s) + 0.5 * r.ret, expo: 0.5 + 0.5 * r.expo }));
const table = [];
const rowsByKey = new Map();
const addRow = (key, name, src, rows, vr) => {
  rowsByKey.set(key, rows);
  const test = rows.filter((r) => r.d >= SPLIT), train = rows.filter((r) => r.d < SPLIT);
  table.push({ key, name, src, variant: vr ? { hold: vr.hold, stop: vr.stop, regime: vr.regime, nomax: vr.nomax } : null, train: summarize(train), test: summarize(test),
    luckBrake: rankStats(test, rivalBrake), luckAllin: rankStats(test, rivalAllin),
    chainTest: chainStats(rows, SPLIT, 99999999), chainAll: chainStats(rows, 0, 99999999),
    corrKospi: (() => { const a = test.map((r) => r.ret), b = test.map((r) => r.kospi); const ma = mean(a), mb = mean(b); const c = mean(a.map((x, i) => (x - ma) * (b[i] - mb))); return c / (sd(a) * sd(b) || 1); })(),
    nToTell: (() => { const s = summarize(test); return s.meanEx > 0 ? Math.ceil((1.96 * s.sdEx / s.meanEx) ** 2) : null; })(),
    tRandom: tStat(test, (r) => r.ret - mean(rivalBrake.get(r.s) ?? [0])), tKospi: tStat(test, (r) => r.ret - r.kospi),
    stable: vr && vr.fam ? stability(vr.fam) : null });
};
addRow('idx', '코스피 지수(ETF로 보유)', '패시브', idxRows.idx);
addRow('idx60', '코스피, 60일선 위일 때만', 'Faber 2007; Moskowitz 외 2012', idxRows.idx60);
addRow('idx20d', '코스피, 매일 20일선 위일 때만', '추세 추종(일간)', idxRows.idx20d);
if (KD) addRow('dual', '코스피·코스닥 중 60일 강한 쪽(둘 다 약하면 현금)', 'Antonacci 듀얼 모멘텀', idxRows.dual);
addRow('tom', '코스피, 월말 2일·월초 3일만', 'Ariel 1987(월초 효과)', idxRows.tom);
for (const p of picks) { const rows = runs.get(p.id); addRow(p.fam, families[p.fam].name, families[p.fam].src, rows, p); addRow(p.fam + '+idx', `${families[p.fam].name} 절반 + 코스피 절반`, '코어·위성', mixRows(rows), p); }
// sensitivity on each pick: idle cash parked in the KOSPI, and 2% instead of 1% account risk per trade
const sens = [];
for (const p of picks) for (const [tag, extra] of [['risk2', { risk: 0.02 }], ...(p.fam === 'trend2' ? [['risk2vt', { risk: 0.02, voltgt: true }]] : [])]) {
  const vr = { ...p, ...extra }; const from = families[p.fam].needs && families[p.fam].needs !== 'sector' ? FLOW_FROM : 0;
  const rows = starts.filter((s) => cal[s] >= from).map((s) => ({ d: cal[s], s, ...contest(vr, s) }));
  const label = tag === 'risk2' ? '거래당 위험 2%' : '거래당 위험 2% + 시장 변동성 맞춤';
  addRow(`${p.fam}~${tag}`, `${families[p.fam].name} · ${label}`, families[p.fam].src, rows, p);
  sens.push(`${p.fam}~${tag}`);
}
// risk sweep on the trend combo: account risk per stop-out 1-5%, one stock up to 40% of the account
const sweep = [];
if (families.trend2) for (const stop of [0.07, 0.1]) {
  for (const risk of [0.01, 0.015, 0.02, 0.03, 0.04, 0.05]) {
    const vr = { fam: 'trend2', hold: 9, stop, regime: true, nomax: true, risk, cap: 0.4 };
    const rows = starts.map((s) => ({ d: cal[s], s, ...contest(vr, s) }));
    const key = `sweep-${Math.round(stop * 100)}-${risk * 1000}`;
    addRow(key, `추세 조합 · 손절 ${Math.round(stop * 100)}% · 거래당 위험 ${(risk * 100).toFixed(1)}%`, '위험 넓혀 보기', rows, vr);
    sweep.push({ key, stop, risk, cap: 0.4 });
  }
  const vr = { fam: 'trend2', hold: 9, stop, regime: true, nomax: true, allin: true };
  const rows = starts.map((s) => ({ d: cal[s], s, ...contest(vr, s) }));
  const key = `sweep-${Math.round(stop * 100)}-nobrake`;
  addRow(key, `추세 조합 · 손절 ${Math.round(stop * 100)}% · 브레이크 없이 20%씩`, '위험 넓혀 보기', rows, vr);
  sweep.push({ key, stop, risk: null, cap: 0.2 });
}
log('sweep');
const randRows = starts.map((s) => ({ d: cal[s], s, ...contest({ fam: 'random', hold: 9, stop: 0.07, regime: false, nomax: false }, s) }));
addRow('random', '무작위 5종목(손절 7%)', '운 기준선', randRows);
const allinRows = starts.map((s) => ({ d: cal[s], s, ...contest({ fam: 'random', hold: 9, stop: 5, regime: false, nomax: false, allin: true }, s) }));
addRow('random-allin', '무작위 5종목, 20%씩 손절 없음', '운 기준선(공격형)', allinRows);
// best test variant per family, to show how much choosing on the test would flatter (snooping check)
const bestTest = famKeys.filter((f) => f !== 'random').map((fam) => { const rs = results.filter((r) => r.fam === fam); const b = [...rs].sort((a, c) => c.test.meanRet - a.test.meanRet)[0]; return b ? { fam, test: b.test.meanRet, chosen: picks.find((p) => p.fam === fam)?.test.meanRet, nVariants: rs.length } : null; }).filter(Boolean);
log('tables');

await mkdir(OUT, { recursive: true });
const uSz = [...globalThis.uSizes].sort((a, b) => a - b);
const out = { method: 'gnm-hackathon-strategies-v5', universe: { UNIV, MINTV, median: uSz[uSz.length >> 1], p10: uSz[Math.floor(uSz.length * 0.1)], p90: uSz[Math.floor(uSz.length * 0.9)] }, costs: { FEE, TAX, SLIP, roundTrip: 2 * FEE + TAX + 2 * SLIP }, sweep, madeAt: new Date().toISOString(), sessions: [cal[0], cal[T - 1]], stocks: S, flows: flowCount, filings: eventCount, sectors: sectorNames.length, sectorMapped, sectorError,
  params: { UNIV, MINTV, WINDOW, SLOTS, UNIVERSE, RISK, CAP, FEE, TAX, SLIP, ETF_SLIP, SPLIT, FLOW_FROM, RIVALS, RAND_TEAMS }, variantsTried: variants.length, gradeStats, sigStats: Object.fromEntries(Object.entries(sigStats).map(([k, v]) => [k, { pre: v.pre, post: v.post, days: v.days.size }])), table, bestTest, variants: results };
await writeFile(join(OUT, 'strategies.json'), JSON.stringify(out));
const pc = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(2)}%` : '-');
const vdesc = (v) => (v ? `보유 ${v.hold}일, 손절 ${Math.round(v.stop * 100)}%${v.regime ? ', 코스피 60일선 위에서만' : ''}${v.nomax ? ', 최근 급등주 제외' : ''}` : '-');
// windows that start on the 4th session after the Lunar New Year holiday, like 2027-02-15 after 2027-02-06~09
const SEOL = [20160208, 20170128, 20180216, 20190205, 20200125, 20210212, 20220201, 20230122, 20240210, 20250129, 20260217];
const seolStarts = SEOL.map((d) => { const i = cal.findIndex((x) => x > d); return i < 0 ? -1 : i + 3; }).filter((i) => i > 262 && i + WINDOW - 1 < T);
const seolKeys = ['idx', 'trend2', 'trend2~risk2', 'mom20', 'hi52', 'switch', 'pullback'].filter((k) => rowsByKey.has(k));
const seol = seolKeys.map((k) => { const rows = rowsByKey.get(k); const byS = new Map(rows.map((r) => [r.s, r])); return { key: k, name: table.find((r) => r.key === k)?.name ?? k, vals: seolStarts.map((s) => byS.get(s)?.ret ?? NaN) }; });
const main = table.filter((r) => !r.key.includes('~') && !r.key.startsWith('sweep') && !r.key.endsWith('+idx'));
const r2 = (k) => table.find((r) => r.key === `${k}~risk2`);
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '-');
const md = [
  `# 해커톤 전략 비교 백테스트 (${out.madeAt.slice(0, 10)})`, '',
  `**종목 범위: ${UNIV === 'all' ? `전 종목 중 20일 평균 거래대금 ${(MINTV / 1e8).toFixed(0)}억 원 이상·최근 5일 매일 거래(하루 평균 ${out.universe.median}종목)` : '그날 거래대금 상위 300종목'} · 비용: 왕복 ${(out.costs.roundTrip * 100).toFixed(2)}%(수수료 ${(FEE * 100).toFixed(3)}%×2, 세금 ${(TAX * 100).toFixed(2)}%, 슬리피지 ${(SLIP * 100).toFixed(2)}%×2)**`, '',
  `${S}종목(상장폐지 포함), ${cal[0]}~${cal[T - 1]}. 날마다 9거래일 대회를 새로 시작, ${UNIV === 'all' ? '종목 범위는 맨 위 줄' : `거래대금 상위 ${UNIVERSE}종목`}, 최대 ${SLOTS}종목, 손절 시 계좌 -1%(또는 -2%)가 되게 비중(최대 20%), 하루 -2% 쉬기·누적 -3% 절반·-5% 신규 중단, 비용 포함. 2023년 전 대회로 변형을 고르고(수급·공시는 2020-03~2022), 2023년부터 채점. 수급 ${flowCount}종목, 공시 ${eventCount}종목, 업종 ${sectorNames.length}개(${sectorMapped}종목, 오늘 기준 분류)${sectorError ? `. 업종 실패: ${sectorError}` : ''}.`, '',
  `시험한 전략 가족 ${famKeys.length - 1}개 + 지수 방식 ${KD ? 5 : 4}개, 변형 ${variants.length}개(가족마다 보유 3·5·9일 × 손절 5·7·10% × 코스피 60일선 필터 × 급등주 제외 = 36개). 시험 수가 많아 운 좋은 결과가 섞이기 쉬우니, t값(겹치지 않는 대회만, 3 넘어야 믿을 만함: Harvey·Liu·Zhu 2016)과 이웃 변형 안정성을 같이 봐요.`, '',
  '## 전체 비교 (시험 구간 2023~)', '',
  '| 전략 | 고른 변형 | 고른 구간 평균 | 시험 평균(1%) | 시험 평균(2%) | 1등 확률(2%) | -5%↓(2%) | 무작위팀 대비 t(1%) | 코스피 대비 t(2%) | 36변형 중 시험 플러스 | 두 구간 모두 플러스 | 전체 연환산(1%) | 전체 낙폭(1%) |',
  '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...main.map((r) => { const x = r2(r.key); return `| ${r.name} | ${vdesc(r.variant)} | ${pc(r.train.meanRet)} | ${pc(r.test.meanRet)} | ${x ? pc(x.test.meanRet) : '-'} | ${pc((x ?? r).luckBrake.first)} | ${pc((x ?? r).test.lossOver5)} | ${f2(r.tRandom)} | ${f2((x ?? r).tKospi)} | ${r.stable ? pc(r.stable.testPos) : '-'} | ${r.stable ? pc(r.stable.bothPos) : '-'} | ${pc(r.chainAll.cagr)} | ${pc(r.chainAll.maxDD)} |`; }), '',
  '지수 방식과 무작위는 거래당 위험이 없어 (2%) 칸에 같은 값을 적었어요.', '',
  '## 거래당 위험 2% 세부 (시험 구간)', '', '| 설정 | 평균 | 중앙값 | 표준편차 | 하위 10% | 1등(손절형 상대) | 1등(공격형 상대) | 3위 안 | 2023~ 연환산 | 2023~ 낙폭 | 전체 연환산 | 전체 낙폭 |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...table.filter((r) => r.key.includes('~')).map((r) => `| ${r.name} | ${pc(r.test.meanRet)} | ${pc(r.test.medianRet)} | ${pc(r.test.sd)} | ${pc(r.test.p10)} | ${pc(r.luckBrake.first)} | ${pc(r.luckAllin.first)} | ${pc(r.luckBrake.top3)} | ${pc(r.chainTest.cagr)} | ${pc(r.chainTest.maxDD)} | ${pc(r.chainAll.cagr)} | ${pc(r.chainAll.maxDD)} |`), '',
  '## 설 연휴 뒤 넷째 거래일에 시작한 9거래일 (2027년 대회 2/15와 같은 자리, 해마다 1번)', '',
  `| 전략 | ${seolStarts.map((s) => cal[s]).join(' | ')} | 평균 |`, `| --- | ${seolStarts.map(() => '---:').join(' | ')} | ---: |`,
  ...seol.map((x) => `| ${x.name} | ${x.vals.map(pc).join(' | ')} | ${pc(mean(x.vals.filter(Number.isFinite)))} |`), '',
  '## 거래당 위험 넓혀 보기 (52주 고가 + 20일 상승률, 보유 9일, 60일선 필터, 급등주 제외, 한 종목 최대 40%)', '',
  '| 설정 | 시험 평균 | 하위 10% | -5%↓ 비율 | 1등(손절형 상대) | 3위 안 | 2023~ 연환산 | 2023~ 낙폭 | 전체 연환산 | 전체 낙폭 |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...sweep.map((w) => table.find((r) => r.key === w.key)).filter(Boolean).map((r) => `| ${r.name} | ${pc(r.test.meanRet)} | ${pc(r.test.p10)} | ${pc(r.test.lossOver5)} | ${pc(r.luckBrake.first)} | ${pc(r.luckBrake.top3)} | ${pc(r.chainTest.cagr)} | ${pc(r.chainTest.maxDD)} | ${pc(r.chainAll.cagr)} | ${pc(r.chainAll.maxDD)} |`), '',
  '## 차트 신호 단독 검사: 신호 다음 날 시가에 사서 5거래일째 종가까지, 코스피 대비 (비용 빼기 전, 왕복 비용 약 0.5%)', '',
  '| 신호 | 2023 전 건수 | 2023 전 평균 | 2023 전 이긴 비율 | 2023 전 t | 2023~ 건수 | 2023~ 평균 | 2023~ 이긴 비율 | 2023~ t | 신호 난 날 |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...Object.entries(sigStats).map(([k, v]) => { const f = (b) => { const m = b.n ? b.sum / b.n : NaN; const d = b.n > 1 ? Math.sqrt(Math.max(0, b.sq / b.n - m * m)) : NaN; return [b.n, pc(m), pc(b.n ? b.hit / b.n : NaN), f2(d > 0 ? m / (d / Math.sqrt(b.n)) : NaN)]; }; return `| ${families[k].name} | ${f(v.pre).join(' | ')} | ${f(v.post).join(' | ')} | ${v.days.size} |`; }), '',
  '같은 종목이 며칠 겹쳐 잡히면 t값이 부풀어요. 참고용으로만 봐 주세요.', '',
  '## 변형 36개 평균 (과최적화 확인: 고른 변형 하나 말고 전부)', '', '| 전략 | 2023 전 36변형 평균 | 2023~ 36변형 평균 | 2023 전 플러스 비율 | 2023~ 플러스 비율 |', '| --- | ---: | ---: | ---: | ---: |',
  ...famKeys.filter((f) => f !== 'random').map((fam) => { const rs = results.filter((r) => r.fam === fam); const st = stability(fam); return `| ${families[fam].name} | ${pc(mean(rs.map((r) => r.train.meanRet).filter(Number.isFinite)))} | ${pc(mean(rs.map((r) => r.test.meanRet).filter(Number.isFinite)))} | ${pc(st.trainPos)} | ${pc(st.testPos)} |`; }), '',
  '## 이평선 네 가지 (한서님 12/30 요청)', '', '52주 고가 대신 이평선 조건으로 고르고 20일 상승률 순으로 줄 세운 경우(위 5줄)와, 지금 규칙(추세+외국인, 상위 100)에 이평선 조건을 더한 경우(아래 5줄). 지금 규칙 줄은 비교 기준이에요. 후보 있는 날은 그 조건에 맞는 종목이 하나라도 있었던 날 비율, 평균 후보는 하루 최대 12종목까지 센 평균이에요.', '',
  '| 전략 | 고른 변형 | 2023 전(고른 변형) | 2023~ 평균(위험 2%) | 36변형 평균 2023 전 → 2023~ | 두 구간 모두 플러스 | 후보 있는 날 2023 전 / 2023~ | 평균 후보 2023 전 / 2023~ |', '| --- | --- | ---: | ---: | --- | ---: | --- | --- |',
  ...['trendflow100', 'ma_sup', 'ma_gc', 'ma_disp', 'ma_slope', 'ma_all', 'tf_masup', 'tf_magc', 'tf_madisp', 'tf_maslope', 'tf_maall'].filter((k) => rowsByKey.has(k)).map((k) => { const r = table.find((x) => x.key === k), x2 = r2(k) ?? r, rs = results.filter((v) => v.fam === k), cn = candN[k]; const cd = (b) => (b && b[0] ? pc(b[2] / b[0]) : '-'), ca = (b) => (b && b[0] ? (b[1] / b[0]).toFixed(1) : '-'); return `| ${r.name} | ${vdesc(r.variant)} | ${pc(r.train.meanRet)} | ${pc(x2.test.meanRet)} | ${pc(mean(rs.map((v) => v.train.meanRet).filter(Number.isFinite)))} → ${pc(mean(rs.map((v) => v.test.meanRet).filter(Number.isFinite)))} | ${r.stable ? pc(r.stable.bothPos) : '-'} | ${cd(cn?.pre)} / ${cd(cn?.post)} | ${ca(cn?.pre)} / ${ca(cn?.post)} |`; }), '',
  '## 종목 점수와 등급 (한서님 12/30 아이디어)', '',
  `조건: 52주 고가 90% 위, 20일 상승, 이평선 지지 반등·골든크로스 5일 안·이격도 98~106%·20일선 막 위로 꺾임, 최근 3일 캔들 반전, 최근 3일 ICT 신호, RSI(14) 50~70, (포함 버전만) 외국인 20일 순매수·최근 호재 공시나 좋은 실적 반응. 개수 = 맞는 조건 수, 보너스 = 개수 + 맞은 종류 수(추세·이평선·차트·수급 4종류). 매일 거래대금 상위 ${UNIVERSE}종목을 점수 순(같으면 20일 상승률 순)으로 세워 상위 2%=S, 5%=A+, 10%=A0, 15%=A-, 25%=B+, 35%=B0, 45%=B-, 60%=C, 75%=D, 90%=E, 나머지 F. 다음 날 시가에 사서 5일·9일 뒤 종가, 코스피 대비, 비용 빼기 전. 외국인·공시 포함 버전은 2020-03부터.`, '',
  ...['cnt', 'bonus', 'cntf', 'bonusf'].filter((v) => gradeStats[`${v}|post|S|5`]).flatMap((v) => [
    `**${{ cnt: '개수(수급 빼고)', bonus: '보너스(수급 빼고)', cntf: '개수(외국인·공시 포함)', bonusf: '보너스(외국인·공시 포함)' }[v]}**`, '',
    '| 등급 | 2023 전 건수 | 2023 전 5일 | 2023 전 9일 | 2023~ 건수 | 2023~ 5일 | 2023~ 9일 | 2023~ 9일 이긴 비율 |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...GRADES.map((g) => { const a = (p, h) => gradeStats[`${v}|${p}|${g}|${h}`]; const m = (x) => (x && x[0] ? pc(x[1] / x[0]) : '-'); return `| ${g} | ${a('pre', 5)?.[0] ?? 0} | ${m(a('pre', 5))} | ${m(a('pre', 9))} | ${a('post', 9)?.[0] ?? 0} | ${m(a('post', 5))} | ${m(a('post', 9))} | ${a('post', 9) && a('post', 9)[0] ? pc(a('post', 9)[2] / a('post', 9)[0]) : '-'} |`; }), '']),
  '9일 대회로 점수 상위 종목만 산 결과(36변형 중 2023 전 구간으로 고른 변형):', '',
  '| 전략 | 고른 변형 | 2023 전 | 2023~ 평균(위험 2%) | 36변형 평균 2023 전 → 2023~ | 두 구간 모두 플러스 |', '| --- | --- | ---: | ---: | --- | ---: |',
  ...['trend2', 'trendflow100', 'sc_cnt', 'sc_bonus', 'sc_cntf', 'sc_bonusf'].filter((k) => rowsByKey.has(k)).map((k) => { const r = table.find((x) => x.key === k), x2 = r2(k) ?? r, rs = results.filter((v) => v.fam === k); return `| ${r.name} | ${vdesc(r.variant)} | ${pc(r.train.meanRet)} | ${pc(x2.test.meanRet)} | ${pc(mean(rs.map((v) => v.train.meanRet).filter(Number.isFinite)))} → ${pc(mean(rs.map((v) => v.test.meanRet).filter(Number.isFinite)))} | ${r.stable ? pc(r.stable.bothPos) : '-'} |`; }), '',
  '## 시험 구간을 보고 골랐다면(과최적화 확인)', '', '| 전략 | 변형 수 | 시험 구간 최고 변형 평균 | 미리 고른 변형 평균 |', '| --- | ---: | ---: | ---: |', ...bestTest.map((b) => `| ${families[b.fam].name} | ${b.nVariants} | ${pc(b.test)} | ${pc(b.chosen)} |`),
].join('\n');
await writeFile(join(OUT, 'strategies.md'), (UNIV === 'all' ? md.replaceAll('(상위 100)', '(전 종목)').replaceAll('그날 상위 100종목 안에서', '전 종목 안에서').replaceAll('상위 100종목 안에서', '전 종목 안에서') : md) + '\n');
console.log(md);
log('done');
