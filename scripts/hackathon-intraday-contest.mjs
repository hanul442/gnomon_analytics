// Nine-session contests on hourly bars, 2024-2026: the trend + foreign-flow candidates bought the next morning
// (today's rule) against the same candidates bought only when an hourly or 4-hour order-block harami setup fires,
// and against the same candidates bought at random hours with the same frequency (luck check).
// Usage: node scripts/hackathon-intraday-contest.mjs <hourly dir> <daily cache dir> <out dir>
// Same contest rules as hackathon-strategies.mjs: 5 slots, account risk 2% per stop (one stock at most 20%),
// KOSPI above its 60-day line on the signal day, -2% day pauses the next day, -3% halves new buys, -5% stops them,
// fees, tax and slippage included. Only stocks with Yahoo hourly bars (today's most traded) can be traded.
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const [IN, DAILY, OUT] = process.argv.slice(2);
const WINDOW = 9, SLOTS = 5, RISK = 0.02, CAP = 0.2, KEEP = 15;
const FEE = Number(process.env.FEE ?? 0.00015), TAX = Number(process.env.TAX ?? 0.0018), SLIP = Number(process.env.SLIP ?? 0.001);
const UNIV = process.env.UNIV ?? '300', MINTV = Number(process.env.MINTV ?? 1e9);
const TOPN = UNIV === 'all' ? Infinity : 300, TOP100 = UNIV === 'all' ? Infinity : 100;

const t0 = Date.now();
const log = (...a) => console.error(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);
let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const sd = (a) => { const m = mean(a); return a.length > 1 ? Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)) : NaN; };

// ---------- daily data
const kd = JSON.parse(await readFile(join(DAILY, 'KOSPI.json'), 'utf8'));
const cal = kd.map((r) => r[0]), T = cal.length, at = new Map(cal.map((d, i) => [d, i]));
const KC = Float64Array.from(kd.map((r) => r[4]));
const KMA60 = new Float64Array(T).fill(NaN); { let s = 0; for (let t = 0; t < T; t++) { s += KC[t]; if (t >= 60) s -= KC[t - 60]; if (t >= 59) KMA60[t] = s / 60; } }

// hourly bars first, so the daily pass knows which names can be traded
const clean = (rows) => rows.filter((r) => { const h = r[0] % 100; return h >= 9 && h <= 15 && r[1] > 0 && r[4] > 0; }).sort((a, b) => a[0] - b[0]);
const toBars = (rows) => ({ K: rows.map((r) => r[0]), O: rows.map((r) => r[1]), H: rows.map((r) => r[2]), L: rows.map((r) => r[3]), C: rows.map((r) => r[4]) });
function to4h(rows) {
  const out = []; let cur = null;
  for (const r of rows) {
    const key = Math.floor(r[0] / 100) * 100 + (r[0] % 100 < 13 ? 9 : 13);
    if (!cur || cur[0] !== key) { if (cur) out.push(cur); cur = [key, r[1], r[2], r[3], r[4], r[5]]; } else { cur[2] = Math.max(cur[2], r[2]); cur[3] = Math.min(cur[3], r[3]); cur[4] = r[4]; cur[5] += r[5]; }
  }
  if (cur) out.push(cur);
  return out;
}
const kh = clean(JSON.parse(await readFile(join(IN, 'KOSPI.json'), 'utf8')));
const hoursOf = new Map(); for (const r of kh) { const d = Math.floor(r[0] / 100); if (!hoursOf.has(d)) hoursOf.set(d, []); hoursOf.get(d).push(r[0]); }
const H = new Map(); // sym -> { h1, h4, idx: Map key -> index in h1 }
for (const f of (await readdir(IN)).filter((x) => x.endsWith('.json') && x !== 'KOSPI.json')) {
  const rows = clean(JSON.parse(await readFile(join(IN, f), 'utf8'))); if (rows.length < 300) continue;
  const h1 = toBars(rows), h4 = toBars(to4h(rows));
  H.set(f.slice(0, -5), { h1, h4, idx: new Map(h1.K.map((k, i) => [k, i])) });
}
const firstDay = Math.min(...[...hoursOf.keys()]), lastDay = Math.max(...[...hoursOf.keys()]);
log('hourly stocks', H.size, firstDay, lastDay);

// daily features and candidate lists from the signal day before each session
const tFrom = Math.max(260, cal.findIndex((d) => d >= firstDay) - 2);
const D = new Map();
for (const f of (await readdir(join(DAILY, 'prices'))).filter((x) => x.endsWith('.json'))) {
  const raw = JSON.parse(await readFile(join(DAILY, 'prices', f), 'utf8')); if (raw.length < 260 || raw[raw.length - 1][0] < firstDay) continue;
  const C = new Float64Array(T).fill(NaN), V = new Float64Array(T).fill(NaN);
  for (const b of raw) { const i = at.get(b[0]); if (i !== undefined) { C[i] = b[4]; V[i] = b[5]; } }
  D.set(f.slice(0, -5), { C, V, n: raw.length });
}
for (const f of await readdir(join(DAILY, 'flows')).catch(() => [])) {
  const d = D.get(f.replace('.json', '')); if (!d) continue;
  const rows = JSON.parse(await readFile(join(DAILY, 'flows', f), 'utf8')); d.fn = new Float64Array(T).fill(NaN);
  for (const r of rows) { const i = at.get(r[0]); if (i !== undefined) d.fn[i] = r[1]; }
}
const lists = { tf: new Map(), tr: new Map() }; // day index -> ranked symbols
const trendRank = (u) => { const a = [...u].sort((x, y) => y.hi52 - x.hi52), b = [...u].sort((x, y) => y.r20 - x.r20); const sc = new Map(); a.forEach((x, i) => sc.set(x.sym, i)); b.forEach((x, i) => sc.set(x.sym, sc.get(x.sym) + i)); return [...u].sort((x, y) => sc.get(x.sym) - sc.get(y.sym)); };
for (let t = tFrom; t < T; t++) {
  const rows = [];
  for (const [sym, d] of D) {
    const { C, V } = d; if (Number.isNaN(C[t]) || C[t] < 1000 || Number.isNaN(C[t - 251])) continue;
    let tv = 0, vs = 0, ok = true; for (let k = t - 19; k <= t; k++) { if (Number.isNaN(C[k])) { ok = false; break; } tv += C[k] * V[k]; vs += V[k]; }
    if (!ok) continue;
    if (UNIV === 'all' && (tv / 20 < MINTV || !(V[t] > 0 && V[t - 1] > 0 && V[t - 2] > 0 && V[t - 3] > 0 && V[t - 4] > 0))) continue;
    let hi = 0; for (let k = t - 251; k <= t; k++) if (C[k] > hi) hi = C[k];
    let f20 = NaN; if (d.fn) { let s = 0, c = 0; for (let k = t - 19; k <= t; k++) if (!Number.isNaN(d.fn[k])) { s += d.fn[k]; c++; } if (c >= 15 && vs > 0) f20 = s / vs; }
    rows.push({ sym, tv, hi52: C[t] / hi, r20: C[t] / C[t - 20] - 1, f20 });
  }
  rows.sort((a, b) => b.tv - a.tv);
  const u300 = rows.slice(0, TOPN);
  lists.tr.set(t, trendRank(u300).map((x) => x.sym).filter((s) => H.has(s)).slice(0, KEEP));
  lists.tf.set(t, trendRank(u300.slice(0, TOP100)).filter((x) => x.f20 > 0).map((x) => x.sym).filter((s) => H.has(s)).slice(0, KEEP));
}
log('candidate lists', lists.tf.size);

// ---------- the order-block harami setup (same as hackathon-intraday.mjs)
function setups(b, body) {
  const { O, H: HH, L, C } = b, n = C.length, out = Array.from({ length: n }, () => []);
  const pc = new Float64Array(n + 1); for (let i = 0; i < n; i++) pc[i + 1] = pc[i] + C[i];
  const ma60 = (i) => (i >= 59 ? (pc[i + 1] - pc[i - 59]) / 60 : NaN);
  let zob = null; const live = [];
  for (let i = 1; i < n; i++) {
    for (const z of live) {
      if (z.dead) continue;
      if (i > z.until || C[i] < z.zlo) { z.dead = true; continue; }
      if (z.stage === 0 && C[i] > z.lvl) { if (z.mode === 'bo') { out[i].push(z.key); z.dead = true; continue; } z.stage = 1; z.bo = i; z.until = i + 5; continue; }
      if (z.stage === 1 && i > z.bo) { if (C[i] < z.lvl * 0.99) { z.dead = true; continue; } if (L[i] <= z.lvl * 1.01 && C[i] >= z.lvl) { out[i].push(z.key); z.dead = true; } }
    }
    for (let k = live.length - 1; k >= 0; k--) if (live[k].dead) live.splice(k, 1);
    if (i < 61) continue;
    if (zob && (i > zob.until || C[i] < zob.lo)) zob = null;
    let hh = 0; for (let k = i - 20; k < i; k++) if (HH[k] > hh) hh = HH[k];
    if (C[i] > hh && C[i - 1] <= hh) { for (let k = i - 1; k >= i - 10; k--) if (C[k] < O[k]) { zob = { lo: L[k], hi: HH[k], at: i, until: i + 30 }; break; } }
    const flatUp = ma60(i) >= ma60(i - 20) * 0.98, bear1 = O[i - 1] - C[i - 1];
    const harami = bear1 >= body * C[i - 1] && Math.max(O[i], C[i]) <= O[i - 1] && Math.min(O[i], C[i]) >= C[i - 1] && Math.abs(C[i] - O[i]) < bear1;
    if (zob && i > zob.at + 1 && flatUp && harami && Math.min(L[i - 1], L[i]) <= zob.hi && C[i] >= zob.lo) {
      for (const [lvl, tag] of [[HH[i - 1], 'hi'], [(O[i - 1] + C[i - 1]) / 2, 'mid']]) for (const mode of ['rt', 'bo']) live.push({ key: `${tag}_${mode}`, lvl, mode, stage: 0, until: i + 5, zlo: zob.lo });
    }
  }
  return out;
}
// entry keys: the hourly bar at whose open the setup buys (the bar after the signal bar)
const entries = {}; // name -> Map sym -> Set of hourly keys
const addEntries = (name, tf, keys, body) => {
  const m = new Map();
  for (const [sym, h] of H) {
    const b = h[tf], sig = setups(b, body), s = new Set();
    for (let i = 0; i < b.K.length - 1; i++) if (sig[i].some((k) => keys.includes(k))) s.add(b.K[i + 1]);
    m.set(sym, s);
  }
  entries[name] = m;
};
addEntries('h1_hi_rt', 'h1', ['hi_rt'], 0.01);
addEntries('h1_any', 'h1', ['hi_rt', 'mid_rt', 'hi_bo', 'mid_bo'], 0.01);
addEntries('h4_hi_rt', 'h4', ['hi_rt'], 0.015);
addEntries('h4_any', 'h4', ['hi_rt', 'mid_rt', 'hi_bo', 'mid_bo'], 0.015);
{ // random boost timing with the hourly 'any setup' frequency per stock
  const m = new Map();
  for (const [sym, h] of H) { const n = entries.h1_any.get(sym).size, keys = h.h1.K, sset = new Set(); const p = n / keys.length; for (const k of keys) if (rnd() < p) sset.add(k); m.set(sym, sset); }
  entries.rand = m;
}
log('setups');

// ---------- contest engine on hourly bars
const startIdx = []; for (let t = Math.max(tFrom + 1, 1); t + WINDOW - 1 < T; t++) if (cal[t] >= firstDay && cal[t + WINDOW - 1] <= lastDay && hoursOf.has(cal[t])) startIdx.push(t);
function contest(vr, s) {
  let cash = 1, pos = [], prevEq = 1, pausedDay = -1, trades = 0, boosts = 0;
  const lastPx = new Map();
  const end = s + WINDOW - 1;
  for (let t = s; t <= end; t++) {
    const keys = hoursOf.get(cal[t]) ?? [];
    const eqOpen = cash + pos.reduce((a, p) => a + p.q * (lastPx.get(p.sym) ?? p.px), 0);
    const draw = eqOpen - 1;
    const canBuy = t !== pausedDay && draw > -0.05 && KC[t - 1] > KMA60[t - 1];
    const scale = draw <= -0.03 ? 0.5 : 1, cap = vr.cap ?? CAP;
    const w = Math.min(CAP, (vr.risk ?? RISK) / vr.stop) * scale;
    const wBoost = vr.boost ? Math.min(cap, (vr.boostRisk) / vr.stop) * scale : 0;
    const bEnt = vr.boost ? entries[vr.boost] : null;
    const cands = canBuy ? (lists[vr.list].get(t - 1) ?? []) : [];
    const ent = vr.entry === 'daily' ? null : vr.entry.startsWith('rand') ? null : entries[vr.entry];
    for (let ki = 0; ki < keys.length; ki++) {
      const key = keys[ki];
      // buys at this bar's open
      if (cands.length && pos.length < SLOTS) {
        for (const sym of cands) {
          if (pos.length >= SLOTS) break;
          if (pos.some((p) => p.sym === sym)) continue;
          const want = vr.entry === 'daily' ? ki === 0 : vr.entry.startsWith('rand') ? rnd() < vr.p : ent.get(sym)?.has(key);
          if (!want) continue;
          const h = H.get(sym), i = h.idx.get(key); if (i === undefined) continue;
          const amt = Math.min(cash, w * eqOpen); if (amt <= 0.001) continue;
          const px = h.h1.O[i] * (1 + SLIP);
          cash -= amt; pos.push({ sym, q: amt * (1 - FEE) / px, px, stop: px * (1 - vr.stop) }); trades++;
        }
      }
      // mixed: a setup on a stock already held tops it up to the boosted weight once; a setup on a candidate
      // not yet held buys it at the boosted weight when a slot is free
      if (bEnt) {
        for (const p of pos) {
          if (p.boosted || !bEnt.get(p.sym)?.has(key) || !(t !== pausedDay && draw > -0.05)) continue;
          const h = H.get(p.sym), i = h.idx.get(key); if (i === undefined) continue;
          const amt = Math.min(cash, Math.max(0, wBoost - w) * eqOpen); if (amt <= 0.001) continue;
          const px = h.h1.O[i] * (1 + SLIP); cash -= amt; p.q += amt * (1 - FEE) / px; p.boosted = true; boosts++;
        }
        for (const sym of cands) {
          if (pos.length >= SLOTS) break;
          if (pos.some((p) => p.sym === sym) || !bEnt.get(sym)?.has(key)) continue;
          const h = H.get(sym), i = h.idx.get(key); if (i === undefined) continue;
          const amt = Math.min(cash, wBoost * eqOpen); if (amt <= 0.001) continue;
          const px = h.h1.O[i] * (1 + SLIP); cash -= amt; pos.push({ sym, q: amt * (1 - FEE) / px, px, stop: px * (1 - vr.stop), boosted: true }); trades++; boosts++;
        }
      }
      // stops on this bar
      const keep = [];
      for (const p of pos) {
        const h = H.get(p.sym), i = h.idx.get(key);
        if (i === undefined) { keep.push(p); continue; }
        if (h.h1.L[i] <= p.stop) { cash += p.q * Math.min(h.h1.O[i], p.stop) * (1 - SLIP) * (1 - FEE - TAX); continue; }
        lastPx.set(p.sym, h.h1.C[i]); keep.push(p);
      }
      pos = keep;
    }
    const eq = cash + pos.reduce((a, p) => a + p.q * (lastPx.get(p.sym) ?? p.px), 0);
    if (eq / prevEq - 1 <= -0.02) pausedDay = t + 1;
    prevEq = eq;
  }
  for (const p of pos) cash += p.q * (lastPx.get(p.sym) ?? p.px) * (1 - SLIP) * (1 - FEE - TAX);
  return { ret: cash - 1, kospi: KC[end] / KC[s - 1] - 1, trades, boosts };
}
// how often the setup fires on a candidate's bar, to match the random-timing check
function freq(list, name) {
  let hit = 0, all = 0;
  for (const t of startIdx) { const c = lists[list].get(t - 1) ?? []; for (const sym of c) for (const key of hoursOf.get(cal[t]) ?? []) { all++; if (entries[name].get(sym)?.has(key)) hit++; } }
  return all ? hit / all : 0;
}
const variants = [];
for (const list of ['tf', 'tr']) for (const stop of [0.07, 0.1]) {
  variants.push({ list, stop, entry: 'daily' });
  for (const e of Object.keys(entries).filter((x) => x !== 'rand')) { variants.push({ list, stop, entry: e }); variants.push({ list, stop, entry: `rand:${e}`, p: freq(list, e) }); }
}
// mixed variants (한서님 12/30 "섞어서 돌려"): buy the trend + foreign-flow list each morning as today, and put more
// weight on names where the setup fires. Within the 2% account-risk cap: base 1% -> 1.5% or 2%, base 1.33% -> 2%.
// Above the cap (marked): base 2% (one stock at most 20%) -> 3% or 4% on a setup, that stock up to 40%.
const mixVariants = [];
const SCHEMES = [
  { tag: '위험 1% → 신호 때 1.5%', risk: 0.01, boostRisk: 0.015 },
  { tag: '위험 1% → 신호 때 2%', risk: 0.01, boostRisk: 0.02 },
  { tag: '위험 1.33% → 신호 때 2%', risk: 0.0133, boostRisk: 0.02 },
  { tag: '위험 2% → 신호 때 3%(상한 넘음)', risk: 0.02, boostRisk: 0.03, cap: 0.4 },
  { tag: '위험 2% → 신호 때 4%(상한 넘음)', risk: 0.02, boostRisk: 0.04, cap: 0.4 },
];
for (const stop of [0.07, 0.1]) {
  mixVariants.push({ list: 'tf', stop, entry: 'daily', risk: 0.01, mixTag: '지금 규칙, 위험 1%' });
  mixVariants.push({ list: 'tf', stop, entry: 'daily', risk: 0.0133, mixTag: '지금 규칙, 위험 1.33%' });
  mixVariants.push({ list: 'tf', stop, entry: 'daily', risk: 0.02, mixTag: '지금 규칙, 위험 2%' });
  for (const b of Object.keys(entries).filter((x) => x !== 'rand')) for (const sc of SCHEMES) mixVariants.push({ list: 'tf', stop, entry: 'daily', boost: b, risk: sc.risk, boostRisk: sc.boostRisk, cap: sc.cap, mixTag: sc.tag });
  for (const sc of SCHEMES) mixVariants.push({ list: 'tf', stop, entry: 'daily', boost: 'rand', risk: sc.risk, boostRisk: sc.boostRisk, cap: sc.cap, mixTag: sc.tag });
}
const LIST = { tf: '추세+외국인 20일(상위 100)', tr: '추세 조합(상위 300)' };
const BOOST = { h1_hi_rt: '1시간봉 조합(고점 지지)', h1_any: '1시간봉 조합 4가지', h4_hi_rt: '4시간봉 조합(고점 지지)', h4_any: '4시간봉 조합 4가지', rand: '무작위 시간(1시간봉 조합 4가지와 같은 횟수)' };
const ENTRY = { daily: '다음 날 아침에 바로(지금 규칙)', h1_hi_rt: '1시간봉 조합(마더 고점 지지)', h1_any: '1시간봉 조합 4가지 아무거나', h4_hi_rt: '4시간봉 조합(마더 고점 지지)', h4_any: '4시간봉 조합 4가지 아무거나' };
const nameOf = (v) => (v.entry.startsWith('rand:') ? `무작위 시간에 사기(${ENTRY[v.entry.slice(5)]}와 같은 횟수)` : ENTRY[v.entry]);
const tstat = (rows) => { const pts = []; let next = -1; for (const r of rows) if (r.s >= next) { pts.push(r.ret - r.kospi); next = r.s + WINDOW; } const m = mean(pts), d = sd(pts); return pts.length > 2 && d > 0 ? m / (d / Math.sqrt(pts.length)) : NaN; };
const chain = (rows) => { let eq = 1, peak = 1, dd = 0, next = -1, n = 0; for (const r of rows) if (r.s >= next) { eq *= 1 + r.ret; peak = Math.max(peak, eq); dd = Math.min(dd, eq / peak - 1); next = r.s + WINDOW; n++; } const yrs = n * WINDOW / 245; return { cagr: yrs ? eq ** (1 / yrs) - 1 : NaN, dd }; };
const out = [];
for (const v of variants) {
  const reps = v.entry.startsWith('rand') ? 5 : 1;
  const rows = startIdx.map((s) => { const r = Array.from({ length: reps }, () => contest(v, s)); return { s, d: cal[s], ret: mean(r.map((x) => x.ret)), kospi: r[0].kospi, trades: mean(r.map((x) => x.trades)) }; });
  const byYear = {}; for (const r of rows) { const y = String(Math.floor(r.d / 10000)); (byYear[y] ??= []).push(r.ret); }
  out.push({ ...v, name: nameOf(v), n: rows.length, mean: mean(rows.map((r) => r.ret)), kospi: mean(rows.map((r) => r.kospi)), beat: rows.filter((r) => r.ret > r.kospi).length / rows.length, lossOver5: rows.filter((r) => r.ret <= -0.05).length / rows.length, noTrade: rows.filter((r) => r.trades === 0).length / rows.length, trades: mean(rows.map((r) => r.trades)), t: tstat(rows), byYear: Object.fromEntries(Object.entries(byYear).map(([y, a]) => [y, mean(a)])), ...chain(rows) });
}
const mixOut = [];
for (const v of mixVariants) {
  const rows = startIdx.map((s) => ({ s, d: cal[s], ...contest(v, s) }));
  const byYear = {}; for (const r of rows) { const y = String(Math.floor(r.d / 10000)); (byYear[y] ??= []).push(r.ret); }
  mixOut.push({ ...v, n: rows.length, mean: mean(rows.map((r) => r.ret)), kospi: mean(rows.map((r) => r.kospi)), beat: rows.filter((r) => r.ret > r.kospi).length / rows.length, lossOver5: rows.filter((r) => r.ret <= -0.05).length / rows.length, p10: [...rows.map((r) => r.ret)].sort((a, b) => a - b)[Math.floor(rows.length * 0.1)], boosts: mean(rows.map((r) => r.boosts)), boostTotal: rows.filter((r) => r.s % WINDOW === startIdx[0] % WINDOW).reduce((a, r) => a + r.boosts, 0), t: tstat(rows), byYear: Object.fromEntries(Object.entries(byYear).map(([y, a]) => [y, mean(a)])), ...chain(rows) });
}
log('contests', startIdx.length);
const pc = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(2)}%` : '-');
const years = [...new Set(out.flatMap((o) => Object.keys(o.byYear)))].sort();
const md = [`# 시간봉 진입 9일 대회 백테스트 (${new Date().toISOString().slice(0, 10)})`, '',
  `**종목 범위: ${UNIV === 'all' ? `전 종목 중 20일 평균 거래대금 ${(MINTV / 1e8).toFixed(0)}억 원 이상·최근 5일 매일 거래(후보 순위는 이 안에서, 지금 규칙의 상위 100 제한도 없앰)` : '그날 거래대금 상위 300종목(지금 규칙은 상위 100)'} · 비용: 왕복 ${((2 * FEE + TAX + 2 * SLIP) * 100).toFixed(2)}%**`, '',
  `${cal[startIdx[0]]}~${cal[startIdx[startIdx.length - 1]]}에 날마다 시작한 9거래일 대회 ${startIdx.length}번. 후보는 전날 종가 기준 상위 ${KEEP}종목(야후 1시간봉이 있는 지금 상장 종목만), 최대 ${SLOTS}종목, 거래당 위험 2%(한 종목 최대 20%), 코스피 60일선 위에서만, 브레이크·비용 포함, 마지막 날 종가에 모두 정리. '무작위 시간'은 조합 신호와 같은 빈도로 아무 시간에나 산 경우를 5번 돌린 평균이라, 조합 신호가 이것보다 나아야 타이밍 덕이에요. t값은 겹치지 않는 대회만 세서 코스피 대비로 계산했어요.`, '',
  `| 후보 | 손절 | 진입 | 9일 평균 | 코스피 | 코스피 이긴 비율 | -5%↓ | 매매 없는 대회 | 대회당 매수 | ${years.map((y) => `${y} 평균`).join(' | ')} | t | 연환산 | 낙폭 |`,
  `| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ${years.map(() => '---:').join(' | ')} | ---: | ---: | ---: |`,
  ...out.map((o) => `| ${LIST[o.list]} | ${Math.round(o.stop * 100)}% | ${o.name} | ${pc(o.mean)} | ${pc(o.kospi)} | ${pc(o.beat)} | ${pc(o.lossOver5)} | ${pc(o.noTrade)} | ${o.trades.toFixed(1)} | ${years.map((y) => pc(o.byYear[y])).join(' | ')} | ${Number.isFinite(o.t) ? o.t.toFixed(1) : '-'} | ${pc(o.cagr)} | ${pc(o.dd)} |`), ''];
md.push('## 섞기: 아침에 지금 규칙대로 사고, 조합 신호가 뜬 종목은 비중을 늘리기 (추세+외국인 후보)', '',
  `변형 ${mixVariants.length}개. '신호 때 비중 늘린 횟수'는 대회당 평균이고, 겹치지 않는 대회만 센 3년 합계도 같이 적었어요. '무작위 시간'은 같은 횟수로 아무 때나 비중을 늘린 경우라, 조합 신호가 이것보다 나아야 신호 덕이에요. 상한 넘음은 거래당 위험 2% 약속을 넘는 변형이에요.`, '',
  `| 손절 | 신호 | 비중 방식 | 9일 평균 | 하위 10% | -5%↓ | 코스피 이긴 비율 | 비중 늘린 횟수(대회당) | 3년 합계 | ${years.map((y) => `${y}`).join(' | ')} | t | 연환산 | 낙폭 |`,
  `| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ${years.map(() => '---:').join(' | ')} | ---: | ---: | ---: |`,
  ...mixOut.map((o) => `| ${Math.round(o.stop * 100)}% | ${o.boost ? BOOST[o.boost] : '-'} | ${o.mixTag} | ${pc(o.mean)} | ${pc(o.p10)} | ${pc(o.lossOver5)} | ${pc(o.beat)} | ${o.boosts.toFixed(2)} | ${o.boostTotal} | ${years.map((y) => pc(o.byYear[y])).join(' | ')} | ${Number.isFinite(o.t) ? o.t.toFixed(1) : '-'} | ${pc(o.cagr)} | ${pc(o.dd)} |`), '');
await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, 'intraday-contest.md'), md.join('\n') + '\n');
await writeFile(join(OUT, 'intraday-contest.json'), JSON.stringify({ method: 'gnm-hackathon-intraday-contest-v2', contests: startIdx.length, variants: out, mix: mixOut }));
console.log(md.join('\n'));
log('done');
