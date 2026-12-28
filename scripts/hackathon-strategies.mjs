// Hackathon strategy comparison: many strategy families scored the same way as scripts/hackathon-backtest.mjs
// (nine-session contests started every day, top-300 traded stocks, 5 slots, brakes, costs), plus luck checks:
// how often each pick finishes first or top three against nine rival teams that pick at random, and how the
// same rules do when chained over years. Rules only, no AI, no API keys. Sectors come from Naver's industry
// pages when they can be fetched (today's membership, so slightly forward-looking); flows and filings come from
// .cache/eval when eval.yml has stored them there.
//
//   node --max-old-space-size=6000 scripts/hackathon-strategies.mjs [cacheDir] [outDir]

import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const CACHE = process.argv[2] ?? '.cache/eval';
const OUT = process.argv[3] ?? 'data/eval/hackathon';
const WINDOW = 9, SLOTS = 5, UNIVERSE = 300, RISK = 0.01, CAP = 0.2, KEEP = 12;
const FEE = 0.00015, TAX = 0.0018, SLIP = 0.001, ETF_SLIP = 0.0005;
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

// sectors from Naver's industry pages (best effort)
const sectorOf = new Int16Array(S).fill(-1);
let sectorError = '';
const sectorNames = [];
try {
  const get = async (u) => { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(`${u} ${r.status}`); return new TextDecoder('euc-kr').decode(await r.arrayBuffer()); };
  const list = await get('https://finance.naver.com/sise/sise_group.naver?type=upjong');
  const groups = [...list.matchAll(/type=upjong&(?:amp;)?no=(\d+)"[^>]*>([^<]+)</g)].map((m) => [m[1], m[2].trim()]);
  const seen = new Set();
  for (const [no, name] of groups) {
    if (seen.has(no)) continue; seen.add(no);
    const page = await get(`https://finance.naver.com/sise/sise_group_detail.naver?type=upjong&no=${no}`);
    const id = sectorNames.length; sectorNames.push(name);
    for (const m of page.matchAll(/code=(\d{6})/g)) { const si = bySym.get(m[1]); if (si !== undefined && sectorOf[si] < 0) sectorOf[si] = id; }
  }
} catch (e) { sectorError = String(e).slice(0, 200); log('sectors failed', sectorError); }
const sectorMapped = [...sectorOf].filter((x) => x >= 0).length;
log('sectors', sectorNames.length, 'mapped', sectorMapped);

// ---------- features (point in time)
for (const s of stocks) {
  const { C, V, H } = s;
  for (const k of ['tv20', 'vol60', 'hi52', 'r5', 'r20', 'max20', 'hi20', 'vr', 'f5']) s[k] = new Float32Array(T).fill(NaN);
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
    s.r5[t] = C[t] / C[t - 5] - 1; s.r20[t] = C[t] / C[t - 20] - 1;
    if (s.fn) { let f = 0, k5 = 0; for (let k = t - 4; k <= t; k++) if (!Number.isNaN(s.fn[k])) { f += s.fn[k]; k5++; } if (k5 >= 4 && vs > 0) s.f5[t] = f / (vs / 4); }
  }
}
log('features');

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
  random: { name: '무작위 5종목(운 기준선)', src: '-', list: (u) => { const a = [...u]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; } },
};
const live = (t) => { const l = []; for (let si = 0; si < S; si++) { const s = stocks[si]; if (s.n[t] >= 250 && s.C[t] >= 1000 && !Number.isNaN(s.tv20[t]) && !Number.isNaN(s.vol60[t])) l.push(si); } return l; };
let liveCache = new Map();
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
const available = (f) => !f.needs || (f.needs === 'earn' ? eventCount > 0 : f.needs === 'flow' ? flowCount > 0 : sectorNames.length > 0);
const famKeys = Object.keys(families).filter((k) => available(families[k]));
log('families', famKeys.join(','));

// candidates per day: [family][noMax] -> Int32 list
const cand = Array.from({ length: T }, () => ({}));
for (let t = 253; t < T; t++) {
  const l = live(t); liveCache = new Map([[t, l]]);
  l.sort((a, b) => stocks[b].tv20[t] - stocks[a].tv20[t]);
  const u = l.slice(0, UNIVERSE);
  for (const k of famKeys) {
    if (k === 'random') continue;
    const full = families[k].list(u, t);
    cand[t][k] = full.slice(0, KEEP);
    cand[t][k + '|nomax'] = full.filter((si) => !(stocks[si].max20[t] > 0.15)).slice(0, KEEP);
  }
  cand[t].uni = u;
}
log('candidates');

// ---------- contest engine (same rules as hackathon-backtest.mjs, without the moving-average target)
function contest(vr, start, trades) {
  const end = start + WINDOW - 1;
  let cash = 1, pos = [], queue = [], pausedUntil = -1, peak = 1, prevEq = 1, maxDD = 0, expo = 0;
  const risk = vr.risk ?? RISK, w0 = vr.allin ? CAP : Math.min(vr.cap ?? CAP, risk / vr.stop);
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
    return list.filter((si) => !held.has(si)).slice(0, Math.max(0, room)).map((si) => ({ si, w: w0 * scale }));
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
      cash -= amt; pos.push({ si: b.si, q: amt * (1 - FEE) / px, px, stop: vr.stop >= 1 ? -1 : px * (1 - vr.stop), t, cost: amt });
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
    if (eq / prevEq - 1 <= -0.02) pausedUntil = t + 1;
    expo += 1 - cash / eq;
    prevEq = eq; peak = Math.max(peak, eq); maxDD = Math.min(maxDD, eq / peak - 1);
    if (t < end) queue = signals(t, eq);
  }
  for (const p of pos) { const s = stocks[p.si]; const c = Number.isNaN(s.C[end]) ? (s.last < end ? s.C[s.last] : p.px) : s.C[end]; sell(p, c, end, 'end'); }
  if (vr.fill) cash *= 1 - ETF_SLIP - FEE;
  return { ret: cash - 1, kospi: KC[end] / KC[start - 1] - 1, maxDD, expo: expo / WINDOW };
}
// index sleeve: buy the KOSPI (as an ETF) at the first open, sell at the last close; trend version only if above its 60-day average
const idxRet = (start) => { const end = start + WINDOW - 1; const o = KO[start] > 0 ? KO[start] : KC[start - 1]; return (KC[end] / o) * (1 - ETF_SLIP) ** 2 * (1 - FEE) ** 2 - 1; };
function indexContest(start, mode) {
  const end = start + WINDOW - 1, k = KC[end] / KC[start - 1] - 1;
  if (mode === 'idx') return { ret: idxRet(start), kospi: k, maxDD: 0, expo: 1 };
  if (mode === 'idx60') return KC[start - 1] > KMA60[start - 1] ? { ret: idxRet(start), kospi: k, maxDD: 0, expo: 1 } : { ret: 0, kospi: k, maxDD: 0, expo: 0 };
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
  return { n: rows.length, meanRet: mean(ret), medianRet: q(ret, 0.5), sd: sd(ret), p10: q(ret, 0.1), p90: q(ret, 0.9), meanEx: mean(ex), sdEx: sd(ex), beat: ex.filter((e) => e > 0).length / (ex.length || 1), lossOver5: ret.filter((r) => r <= -0.05).length / (ret.length || 1), meanMaxDD: mean(rows.map((r) => r.maxDD)), meanExpo: mean(rows.map((r) => r.expo ?? 1)) };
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
for (const m of ['idx', 'idx60', 'idx20d']) idxRows[m] = starts.map((s) => ({ d: cal[s], s, ...indexContest(s, m) }));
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
const addRow = (key, name, src, rows, vr) => {
  const test = rows.filter((r) => r.d >= SPLIT), train = rows.filter((r) => r.d < SPLIT);
  table.push({ key, name, src, variant: vr ? { hold: vr.hold, stop: vr.stop, regime: vr.regime, nomax: vr.nomax } : null, train: summarize(train), test: summarize(test),
    luckBrake: rankStats(test, rivalBrake), luckAllin: rankStats(test, rivalAllin),
    chainTest: chainStats(rows, SPLIT, 99999999), chainAll: chainStats(rows, 0, 99999999),
    corrKospi: (() => { const a = test.map((r) => r.ret), b = test.map((r) => r.kospi); const ma = mean(a), mb = mean(b); const c = mean(a.map((x, i) => (x - ma) * (b[i] - mb))); return c / (sd(a) * sd(b) || 1); })(),
    nToTell: (() => { const s = summarize(test); return s.meanEx > 0 ? Math.ceil((1.96 * s.sdEx / s.meanEx) ** 2) : null; })() });
};
addRow('idx', '코스피 지수(ETF로 보유)', '패시브', idxRows.idx);
addRow('idx60', '코스피, 60일선 위일 때만', 'Faber 2007; Moskowitz 외 2012', idxRows.idx60);
addRow('idx20d', '코스피, 매일 20일선 위일 때만', '추세 추종(일간)', idxRows.idx20d);
for (const p of picks) { const rows = runs.get(p.id); addRow(p.fam, families[p.fam].name, families[p.fam].src, rows, p); addRow(p.fam + '+idx', `${families[p.fam].name} 절반 + 코스피 절반`, '코어·위성', mixRows(rows), p); }
// sensitivity on each pick: idle cash parked in the KOSPI, and 2% instead of 1% account risk per trade
const sens = [];
for (const p of picks) for (const [tag, extra] of [['fill', { fill: true }], ['risk2', { risk: 0.02 }], ['risk2fill', { risk: 0.02, fill: true }]]) {
  const vr = { ...p, ...extra }; const from = families[p.fam].needs && families[p.fam].needs !== 'sector' ? FLOW_FROM : 0;
  const rows = starts.filter((s) => cal[s] >= from).map((s) => ({ d: cal[s], s, ...contest(vr, s) }));
  const label = tag === 'fill' ? '남는 현금은 코스피' : tag === 'risk2' ? '거래당 위험 2%' : '거래당 위험 2% + 남는 현금은 코스피';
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
const out = { method: 'gnm-hackathon-strategies-v3', sweep, madeAt: new Date().toISOString(), sessions: [cal[0], cal[T - 1]], stocks: S, flows: flowCount, filings: eventCount, sectors: sectorNames.length, sectorMapped, sectorError,
  params: { WINDOW, SLOTS, UNIVERSE, RISK, CAP, FEE, TAX, SLIP, ETF_SLIP, SPLIT, FLOW_FROM, RIVALS, RAND_TEAMS }, variantsTried: variants.length, table, bestTest, variants: results };
await writeFile(join(OUT, 'strategies.json'), JSON.stringify(out));
const pc = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(2)}%` : '-');
const vdesc = (v) => (v ? `보유 ${v.hold}일, 손절 ${Math.round(v.stop * 100)}%${v.regime ? ', 코스피 60일선 위에서만' : ''}${v.nomax ? ', 최근 급등주 제외' : ''}` : '-');
const md = [
  `# 해커톤 전략 비교 백테스트 (${out.madeAt.slice(0, 10)})`, '',
  `${S}종목(상장폐지 포함), ${cal[0]}~${cal[T - 1]}. 날마다 9거래일 대회를 새로 시작, 거래대금 상위 ${UNIVERSE}종목, 최대 ${SLOTS}종목, 손절 시 계좌 -1%가 되게 비중(최대 20%), 하루 -2% 쉬기·누적 -3% 절반·-5% 신규 중단, 비용 포함. 2023년 전 대회로 변형을 고르고(수급·공시는 2020-03~2022), 2023년부터 채점. 수급 ${flowCount}종목, 공시 ${eventCount}종목, 업종 ${sectorNames.length}개(${sectorMapped}종목, 오늘 기준 분류)${sectorError ? `, 업종 가져오기 실패: ${sectorError}` : ''}.`, '',
  `변형 ${variants.length}개(전략마다 보유 3·5·9일 × 손절 5·7·10% × 코스피 60일선 필터 × 급등주 제외).`, '',
  '## 시험 구간(2023~) 9거래일 대회', '',
  '| 전략 | 고른 변형 | 대회 수 | 평균 | 중앙값 | 표준편차 | 하위 10% | 상위 10% | 코스피 대비 | 코스피 이긴 비율 | -5%↓ 비율 | 투자 비중 |', '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...table.map((r) => `| ${r.name} | ${vdesc(r.variant)} | ${r.test.n} | ${pc(r.test.meanRet)} | ${pc(r.test.medianRet)} | ${pc(r.test.sd)} | ${pc(r.test.p10)} | ${pc(r.test.p90)} | ${pc(r.test.meanEx)} | ${pc(r.test.beat)} | ${pc(r.test.lossOver5)} | ${pc(r.test.meanExpo)} |`), '',
  '## 고른 구간(~2022)', '', '| 전략 | 평균 | 코스피 대비 | 코스피 이긴 비율 |', '| --- | ---: | ---: | ---: |', ...table.map((r) => `| ${r.name} | ${pc(r.train.meanRet)} | ${pc(r.train.meanEx)} | ${pc(r.train.beat)} |`), '',
  '## 운의 몫: 무작위로 고르는 경쟁 9팀과 겨뤘을 때(시험 구간)', '', '실력 차이가 없으면 1등 10%, 3위 안 30%예요.', '',
  '| 전략 | 1등(경쟁팀도 손절) | 3위 안 | 평균 순위 | 1등(경쟁팀 공격형) | 3위 안 | 코스피와 상관 | 우위를 95%로 확인하는 데 필요한 대회 수 |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...table.map((r) => `| ${r.name} | ${pc(r.luckBrake.first)} | ${pc(r.luckBrake.top3)} | ${r.luckBrake.meanRank.toFixed(2)} | ${pc(r.luckAllin.first)} | ${pc(r.luckAllin.top3)} | ${r.corrKospi.toFixed(2)} | ${r.nToTell ?? '우위 없음'} |`), '',
  '## 긴 기간: 같은 규칙으로 9거래일 대회를 이어 붙였을 때', '', '| 전략 | 2023~ 누적 | 2023~ 연환산 | 코스피 연환산 | 2023~ 최대 낙폭 | 전체 기간 연환산 | 코스피 연환산 |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...table.map((r) => `| ${r.name} | ${pc(r.chainTest.total)} | ${pc(r.chainTest.cagr)} | ${pc(r.chainTest.kospiCagr)} | ${pc(r.chainTest.maxDD)} | ${pc(r.chainAll.cagr)} | ${pc(r.chainAll.kospiCagr)} |`), '',
  '## 거래당 위험 넓혀 보기 (52주 고가 + 20일 상승률, 보유 9일, 60일선 필터, 급등주 제외, 한 종목 최대 40%)', '',
  '| 설정 | 시험 평균 | 중앙값 | 표준편차 | 하위 10% | -5%↓ 비율 | 투자 비중 | 1등(손절형 상대) | 1등(공격형 상대) | 3위 안 | 2023~ 연환산 | 2023~ 낙폭 | 전체 연환산 | 전체 낙폭 | 고른 구간 평균 |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...sweep.map((w) => table.find((r) => r.key === w.key)).filter(Boolean).map((r) => `| ${r.name} | ${pc(r.test.meanRet)} | ${pc(r.test.medianRet)} | ${pc(r.test.sd)} | ${pc(r.test.p10)} | ${pc(r.test.lossOver5)} | ${pc(r.test.meanExpo)} | ${pc(r.luckBrake.first)} | ${pc(r.luckAllin.first)} | ${pc(r.luckBrake.top3)} | ${pc(r.chainTest.cagr)} | ${pc(r.chainTest.maxDD)} | ${pc(r.chainAll.cagr)} | ${pc(r.chainAll.maxDD)} | ${pc(r.train.meanRet)} |`), '',
  '## 시험 구간을 보고 골랐다면(과최적화 확인)', '', '| 전략 | 변형 수 | 시험 구간 최고 변형 평균 | 미리 고른 변형 평균 |', '| --- | ---: | ---: | ---: |', ...bestTest.map((b) => `| ${families[b.fam].name} | ${b.nVariants} | ${pc(b.test)} | ${pc(b.chosen)} |`),
].join('\n');
await writeFile(join(OUT, 'strategies.md'), md + '\n');
console.log(md);
log('done');
