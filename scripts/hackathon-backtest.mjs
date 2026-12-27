// Hackathon backtest: mean-reversion entry variants on every stock in .cache/eval (delisted included), scored as
// nine-session contests (the Kiwoom mock-trading window is 9 sessions). Rules only, no AI, no network.
//
//   node --max-old-space-size=6000 scripts/hackathon-backtest.mjs [cacheDir] [outDir]
//
// Each contest starts with cash, buys at the next open after a close signal, holds at most 5 names, sizes each
// buy so a stop-out loses 1% of the account (capped at 15%), and applies the brakes: a -2% day pauses new buys
// for the next day, -3% from the start halves new buys, -5% stops new buys. Positions still open on the last day
// are sold at its close. Costs: 0.015% fee each side, 0.18% sell tax, 0.1% slippage each side.
// Variants are chosen on contests that start before 2023 and reported on contests from 2023 on.

import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const CACHE = process.argv[2] ?? '.cache/eval';
const OUT = process.argv[3] ?? 'data/eval/hackathon';
const WINDOW = 9, SLOTS = 5, UNIVERSE = 300, RISK = 0.01, CAP = 0.15;
const STOPS = [0.07, 0.10, 0.15];
const FEE = 0.00015, TAX = 0.0018, SLIP = 0.001;
const SPLIT = 20230101;

const t0 = Date.now();
const log = (...a) => console.error(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

// ---------- data
const kospi = JSON.parse(await readFile(join(CACHE, 'KOSPI.json'), 'utf8'));
const cal = kospi.map((b) => b[0]);
const T = cal.length;
const at = new Map(cal.map((d, i) => [d, i]));
const KC = Float64Array.from(kospi.map((b) => b[4]));
const files = (await readdir(join(CACHE, 'prices'))).filter((f) => f.endsWith('.json'));
const stocks = [];
for (const f of files) {
  const raw = JSON.parse(await readFile(join(CACHE, 'prices', f), 'utf8'));
  if (!raw.length || raw.length < 260) continue;
  const O = new Float32Array(T).fill(NaN), H = new Float32Array(T).fill(NaN), L = new Float32Array(T).fill(NaN), C = new Float32Array(T).fill(NaN), V = new Float32Array(T).fill(NaN);
  let last = -1;
  for (const b of raw) { const i = at.get(b[0]); if (i === undefined) continue; O[i] = b[1]; H[i] = b[2]; L[i] = b[3]; C[i] = b[4]; V[i] = b[5]; if (i > last) last = i; }
  stocks.push({ sym: f.slice(0, -5), O, H, L, C, V, last });
}
log('stocks', stocks.length, 'sessions', T, cal[0], cal[T - 1]);

// ---------- features (point in time)
const S = stocks.length;
for (const s of stocks) {
  const { C, V } = s;
  s.tv20 = new Float32Array(T).fill(NaN); s.ma20 = new Float32Array(T).fill(NaN); s.vr = new Float32Array(T).fill(NaN);
  s.vol60 = new Float32Array(T).fill(NaN); s.n = new Int32Array(T);
  let cnt = 0;
  for (let t = 0; t < T; t++) {
    if (!Number.isNaN(C[t])) cnt++;
    s.n[t] = cnt;
    if (t < 60) continue;
    let ok = true, tv = 0, ma = 0, vs = 0;
    for (let k = t - 19; k <= t; k++) { if (Number.isNaN(C[k])) { ok = false; break; } tv += C[k] * V[k]; ma += C[k]; }
    if (!ok) continue;
    for (let k = t - 20; k < t; k++) { if (Number.isNaN(V[k])) { ok = false; break; } vs += V[k]; }
    if (!ok) continue;
    s.tv20[t] = tv / 20; s.ma20[t] = ma / 20; s.vr[t] = vs > 0 ? V[t] / (vs / 20) : NaN;
    let m = 0, q = 0, c2 = 0;
    for (let k = t - 59; k <= t; k++) { if (Number.isNaN(C[k]) || Number.isNaN(C[k - 1])) continue; const r = Math.log(C[k] / C[k - 1]); m += r; q += r * r; c2++; }
    if (c2 > 40) { m /= c2; s.vol60[t] = Math.sqrt(Math.max(0, q / c2 - m * m)); }
  }
}
log('features');

// ---------- universe and candidate lists per day
const DROPS = [[5, 0.08], [10, 0.10], [10, 0.15]];
const VOLS = [0, 2, 3];
const CONFS = [false, true];
const keyOf = (d, v, c) => `${d}|${v}|${c ? 1 : 0}`;
const cand = Array.from({ length: T }, () => new Map()); // key -> {deep:[si...], lowvol:[si...]}
for (let t = 260; t < T; t++) {
  const live = [];
  for (let si = 0; si < S; si++) { const s = stocks[si]; if (s.n[t] >= 250 && s.C[t] >= 1000 && !Number.isNaN(s.tv20[t])) live.push(si); }
  live.sort((a, b) => stocks[b].tv20[t] - stocks[a].tv20[t]);
  const uni = live.slice(0, UNIVERSE);
  for (let di = 0; di < DROPS.length; di++) {
    const [n, x] = DROPS[di];
    const base = [];
    for (const si of uni) { const s = stocks[si]; const p = s.C[t - n]; if (Number.isNaN(p)) continue; const r = s.C[t] / p - 1; if (r <= -x) base.push([si, r]); }
    for (const v of VOLS) for (const c of CONFS) {
      const f = base.filter(([si]) => { const s = stocks[si]; if (v && !(s.vr[t] >= v)) return false; if (c && !(s.C[t] > s.O[t] && s.C[t] > s.C[t - 1])) return false; return true; });
      cand[t].set(keyOf(di, v, c), {
        deep: [...f].sort((a, b) => a[1] - b[1]).map((z) => z[0]),
        lowvol: [...f].sort((a, b) => (stocks[a[0]].vol60[t] || 9) - (stocks[b[0]].vol60[t] || 9)).map((z) => z[0]),
      });
    }
  }
}
log('candidates');

const kret = (t, n) => (t - n >= 0 ? KC[t] / KC[t - n] - 1 : 0);

// ---------- variants
const variants = [];
for (let di = 0; di < DROPS.length; di++) for (const v of VOLS) for (const c of CONFS) for (const hold of [3, 5, 9]) for (const rank of ['deep', 'lowvol']) for (const regime of [false, true]) for (const stop of STOPS)
  variants.push({ id: variants.length, drop: `${DROPS[di][0]}일 -${Math.round(DROPS[di][1] * 100)}%`, di, vol: v, conf: c, hold, rank, regime, stop });
const isBaseline = (vr) => vr.vol === 0 && !vr.conf && vr.rank === 'deep' && !vr.regime && vr.stop === 0.07;

// ---------- one contest: signals from close of start-1, trades sessions start..start+WINDOW-1
function contest(vr, start, trades) {
  const end = start + WINDOW - 1;
  let cash = 1, pos = [], queue = [], pausedUntil = -1, peakDay = 1, prevEq = 1, maxDD = 0, expo = 0;
  const sell = (p, px, t, why) => { const net = p.q * px * (1 - SLIP) * (1 - FEE - TAX); cash += net; trades?.push({ sym: stocks[p.si].sym, in: cal[p.t], out: cal[t], ret: net / p.cost - 1, why }); };
  const signals = (t, eq) => {
    if (t < 260 || t <= pausedUntil) return [];
    const draw = eq - 1;
    if (draw <= -0.05) return [];
    if (vr.regime && kret(t, 5) <= -0.05) return [];
    const list = cand[t].get(keyOf(vr.di, vr.vol, vr.conf))?.[vr.rank] ?? [];
    const held = new Set(pos.map((p) => p.si));
    const room = SLOTS - pos.length;
    const scale = draw <= -0.03 ? 0.5 : 1;
    return list.filter((si) => !held.has(si)).slice(0, Math.max(0, room)).map((si) => ({ si, w: Math.min(CAP, RISK / vr.stop) * scale }));
  };
  queue = signals(start - 1, 1);
  for (let t = start; t <= end; t++) {
    // buys at the open
    const eqOpen = cash + pos.reduce((a, p) => a + p.q * (Number.isNaN(stocks[p.si].C[t - 1]) ? p.px : stocks[p.si].C[t - 1]), 0);
    for (const b of queue) {
      const s = stocks[b.si]; const o = s.O[t];
      if (Number.isNaN(o) || o <= 0) continue;
      const amt = Math.min(cash, b.w * eqOpen);
      if (amt <= 0.001) continue;
      const px = o * (1 + SLIP);
      const q = amt * (1 - FEE) / px;
      cash -= amt; pos.push({ si: b.si, q, px, stop: px * (1 - vr.stop), t, cost: amt });
    }
    queue = [];
    // stops during the day, exits at the close
    const keep = [];
    for (const p of pos) {
      const s = stocks[p.si];
      if (Number.isNaN(s.C[t])) { if (s.last < t) { sell(p, s.C[s.last], t, 'delisted'); } else keep.push(p); continue; }
      if (s.L[t] <= p.stop) { sell(p, Math.min(s.O[t], p.stop), t, 'stop'); continue; }
      const held = t - p.t + 1;
      if (held >= 1 && s.C[t] >= s.ma20[t]) { sell(p, s.C[t], t, 'target'); continue; }
      if (held >= vr.hold) { sell(p, s.C[t], t, 'time'); continue; }
      keep.push(p);
    }
    pos = keep;
    const eq = cash + pos.reduce((a, p) => a + p.q * (Number.isNaN(stocks[p.si].C[t]) ? p.px : stocks[p.si].C[t]), 0);
    if (eq / prevEq - 1 <= -0.02) pausedUntil = t + 1; // no buys queued tonight, so tomorrow buys nothing
    expo += 1 - cash / eq;
    prevEq = eq; peakDay = Math.max(peakDay, eq); maxDD = Math.min(maxDD, eq / peakDay - 1);
    if (t < end) queue = signals(t, eq);
  }
  for (const p of pos) { const s = stocks[p.si]; const c = Number.isNaN(s.C[end]) ? (s.last < end ? s.C[s.last] : p.px) : s.C[end]; sell(p, c, end, 'end'); }
  return { ret: cash - 1, kospi: KC[end] / KC[start - 1] - 1, maxDD, expo: expo / WINDOW };
}

// ---------- every contest start
const starts = [];
for (let t = 262; t + WINDOW - 1 < T; t++) starts.push(t);
const q = (a, p) => { if (!a.length) return NaN; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.max(0, Math.floor(p * (b.length - 1))))]; };
const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
function summarize(rows) {
  const ex = rows.map((r) => r.ret - r.kospi), ret = rows.map((r) => r.ret);
  return { n: rows.length, meanRet: mean(ret), medianRet: q(ret, 0.5), p10: q(ret, 0.1), p90: q(ret, 0.9), meanEx: mean(ex), medianEx: q(ex, 0.5), beat: ex.filter((e) => e > 0).length / (ex.length || 1), lossOver5: ret.filter((r) => r <= -0.05).length / (ret.length || 1), meanMaxDD: mean(rows.map((r) => r.maxDD)), meanExpo: mean(rows.map((r) => r.expo ?? 1)), worst: ret.length ? Math.min(...ret) : NaN };
}
const results = [];
for (const vr of variants) {
  const train = [], test = [];
  for (const s of starts) { const r = contest(vr, s); (cal[s] < SPLIT ? train : test).push(r); }
  results.push({ ...vr, train: summarize(train), test: summarize(test) });
  if (vr.id % 12 === 11) log('variant', vr.id + 1, '/', variants.length);
}
const kospiRows = starts.map((s) => ({ ret: KC[s + WINDOW - 1] / KC[s - 1] - 1, kospi: KC[s + WINDOW - 1] / KC[s - 1] - 1, maxDD: 0, d: cal[s] }));

// choose on training contests only: best mean return, with no more than 10% of contests losing 5%+
const eligible = results.filter((r) => r.train.lossOver5 <= 0.1);
const pick = [...(eligible.length ? eligible : results)].sort((a, b) => b.train.meanRet - a.train.meanRet)[0];
const baseline = results.filter(isBaseline).sort((a, b) => b.train.meanEx - a.train.meanEx)[0];

// chained non-overlapping contests for an equity curve, plus every trade of the pick
function chain(vr, trades) {
  const pts = []; let eq = 1, k = 1, first = true;
  for (let s = 262; s + WINDOW - 1 < T; s += WINDOW) {
    const r = contest(vr, s, trades);
    if (first) { pts.push({ d: cal[s - 1], eq, k }); first = false; }
    eq *= 1 + r.ret; k *= 1 + r.kospi; pts.push({ d: cal[s + WINDOW - 1], eq, k });
  }
  return pts;
}
const pickTrades = [];
const curvePick = chain(pick, pickTrades);
const curveBase = chain(baseline);
const pickWindows = starts.map((s) => ({ d: cal[s], ...contest(pick, s) }));
const tradeStats = (tr) => { const by = {}; for (const x of tr) (by[x.why] ??= []).push(x.ret); return { n: tr.length, win: tr.filter((x) => x.ret > 0).length / (tr.length || 1), mean: mean(tr.map((x) => x.ret)), byExit: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, { n: v.length, mean: mean(v) }])) }; };


// ---------- diagnostics: signal-level forward returns (no stops, no sizing), open t+1 -> close t+5, vs universe average
const diag = {};
{
  const acc = {};
  const push = (k, x) => (acc[k] ??= []).push(x);
  for (let t = 262; t + 5 < T; t++) {
    const live = [];
    for (let si = 0; si < S; si++) { const s = stocks[si]; if (s.n[t] >= 250 && s.C[t] >= 1000 && !Number.isNaN(s.tv20[t])) live.push(si); }
    live.sort((a, b) => stocks[b].tv20[t] - stocks[a].tv20[t]);
    const uni = live.slice(0, UNIVERSE);
    const fr = (s) => { const o = s.O[t + 1], c = s.C[t + 5]; return (o > 0 && c > 0) ? c / o - 1 : NaN; };
    const rs = uni.map((si) => fr(stocks[si])).filter((x) => !Number.isNaN(x));
    if (rs.length < 50) continue;
    const avg = mean(rs);
    const per = cal[t] < SPLIT ? 'train' : 'test';
    const deep = uni.map((si) => [si, stocks[si].C[t] / stocks[si].C[t - 10] - 1]).filter(([, r]) => r <= -0.15).sort((a, b) => a[1] - b[1]).slice(0, SLOTS);
    for (const [si] of deep) { const r = fr(stocks[si]); if (!Number.isNaN(r)) push(`${per}|10일 -15% 중 가장 많이 빠진 5종목`, r - avg); }
    for (const si of uni) {
      const s = stocks[si]; const r = fr(s); if (Number.isNaN(r)) continue;
      const r10 = s.C[t] / s.C[t - 10] - 1, r5 = s.C[t] / s.C[t - 5] - 1;
      if (r10 <= -0.15) push(`${per}|10일 -15%`, r - avg);
      if (r5 <= -0.08) push(`${per}|5일 -8%`, r - avg);
      if (r10 <= -0.15 && s.vr[t] >= 3) push(`${per}|10일 -15% + 거래량 3배`, r - avg);
    }
  }
  for (const [k, v] of Object.entries(acc)) diag[k] = { n: v.length, meanEx: mean(v), medianEx: q(v, 0.5), beat: v.filter((x) => x > 0).length / v.length };
}
log('diagnostics');

// ---------- a second family for comparison: low volatility + near the 52-week high, top 5 bought at the first open, held to the end
function quality(start, stop, trades) {
  const t = start - 1, end = start + WINDOW - 1;
  const live = [];
  for (let si = 0; si < S; si++) { const s = stocks[si]; if (s.n[t] >= 250 && s.C[t] >= 1000 && !Number.isNaN(s.tv20[t]) && !Number.isNaN(s.vol60[t])) live.push(si); }
  live.sort((a, b) => stocks[b].tv20[t] - stocks[a].tv20[t]);
  const uni = live.slice(0, UNIVERSE);
  const hi = (s) => { let m = 0; for (let k = t - 249; k <= t; k++) if (s.C[k] > m) m = s.C[k]; return s.C[t] / m; };
  const rv = [...uni].sort((a, b) => stocks[a].vol60[t] - stocks[b].vol60[t]); const rh = [...uni].sort((a, b) => hi(stocks[b]) - hi(stocks[a]));
  const score = new Map(); rv.forEach((si, i) => score.set(si, i)); rh.forEach((si, i) => score.set(si, score.get(si) + i));
  const pickList = [...uni].sort((a, b) => score.get(a) - score.get(b)).slice(0, SLOTS);
  let cash = 1; const pos = [];
  const w = Math.min(CAP, RISK / stop);
  for (const si of pickList) { const s = stocks[si]; const o = s.O[start]; if (!(o > 0)) continue; const amt = w; const px = o * (1 + SLIP); cash -= amt; pos.push({ si, q: amt * (1 - FEE) / px, px, stop: px * (1 - stop), cost: amt, open: true }); }
  let peak = 1, maxDD = 0;
  for (let d = start; d <= end; d++) {
    let eq = cash;
    for (const p of pos) {
      if (!p.open) continue; const s = stocks[p.si];
      if (!Number.isNaN(s.L[d]) && s.L[d] <= p.stop) { const px = Math.min(s.O[d], p.stop); cash += p.q * px * (1 - SLIP) * (1 - FEE - TAX); p.open = false; trades?.push({ ret: px / p.px - 1, why: 'stop' }); continue; }
      eq += p.q * (Number.isNaN(s.C[d]) ? p.px : s.C[d]);
    }
    eq = cash + pos.filter((p) => p.open).reduce((a, p) => a + p.q * (Number.isNaN(stocks[p.si].C[d]) ? p.px : stocks[p.si].C[d]), 0);
    peak = Math.max(peak, eq); maxDD = Math.min(maxDD, eq / peak - 1);
  }
  for (const p of pos) if (p.open) { const s = stocks[p.si]; const c = Number.isNaN(s.C[end]) ? (s.last < end ? s.C[s.last] : p.px) : s.C[end]; cash += p.q * c * (1 - SLIP) * (1 - FEE - TAX); trades?.push({ ret: c / p.px - 1, why: 'end' }); }
  return { ret: cash - 1, kospi: KC[end] / KC[start - 1] - 1, maxDD, expo: SLOTS * w };
}
const qualityRows = {};
for (const st of STOPS) { const tr = [], te = []; for (const s of starts) { const r = quality(s, st); (cal[s] < SPLIT ? tr : te).push(r); } qualityRows[st] = { train: summarize(tr), test: summarize(te) }; }
log('quality family');

await mkdir(OUT, { recursive: true });
const out = {
  method: 'gnm-hackathon-mr-v1', madeAt: new Date().toISOString(), sessions: [cal[0], cal[T - 1]], stocks: S,
  params: { WINDOW, SLOTS, UNIVERSE, STOPS, RISK, CAP, FEE, TAX, SLIP, SPLIT },
  variantsTried: variants.length, pickId: pick.id, baselineId: baseline.id,
  kospi: { train: summarize(kospiRows.filter((r) => r.d < SPLIT)), test: summarize(kospiRows.filter((r) => r.d >= SPLIT)) },
  variants: results, curvePick, curveBase,
  pickWindows: pickWindows.map((w) => [w.d, +w.ret.toFixed(5), +w.kospi.toFixed(5), +w.maxDD.toFixed(5)]),
  diag, quality: qualityRows,
  pickTrades: { train: tradeStats(pickTrades.filter((x) => x.in < SPLIT)), test: tradeStats(pickTrades.filter((x) => x.in >= SPLIT)) },
};
await writeFile(join(OUT, 'result.json'), JSON.stringify(out));
const pc = (x) => `${(x * 100).toFixed(2)}%`;
const line = (name, s) => `| ${name} | ${s.n} | ${pc(s.meanRet)} | ${pc(s.medianRet)} | ${pc(s.p10)} | ${pc(s.p90)} | ${pc(s.meanEx)} | ${pc(s.beat)} | ${pc(s.lossOver5)} | ${pc(s.meanMaxDD)} | ${pc(s.meanExpo)} |`;
const desc = (v) => `${v.drop}, 손절 -${Math.round(v.stop * 100)}%, 거래량 ${v.vol ? v.vol + '배' : '조건 없음'}, 반등 확인 ${v.conf ? '있음' : '없음'}, 최대 ${v.hold}일, ${v.rank === 'deep' ? '많이 빠진 순' : '변동성 낮은 순'}, 시장 급락 쉬기 ${v.regime ? '있음' : '없음'}`;
const head = '| 대상 | 대회 수 | 평균 수익 | 중앙값 | 하위 10% | 상위 10% | 코스피 대비 평균 | 코스피를 이긴 비율 | -5% 넘게 잃은 비율 | 평균 최대 낙폭 | 평균 투자 비중 |\n| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |';
const md = [
  `# 해커톤 평균회귀 백테스트 (${out.madeAt.slice(0, 10)})`, '',
  `${S}종목(상장폐지 포함), ${cal[0]}~${cal[T - 1]}, 날마다 9거래일짜리 대회를 새로 시작해 채점했어요. 그날 거래대금(20일 평균) 상위 ${UNIVERSE}종목에서만 사고, 최대 ${SLOTS}종목, 손절 -7·10·15% 중 변형별, 손절 시 계좌 -1%, 한 종목 15% 상한, 하루 -2%면 다음 날 쉬기, -3%면 크기 절반, -5%면 신규 매수 중단. 비용은 수수료 0.015%씩, 매도세 0.18%, 슬리피지 0.1%씩.`, '',
  `변형 ${variants.length}개 중 2023년 전 대회의 평균 수익이 가장 높은 것(-5% 넘게 잃은 대회 10% 이하)을 골랐고, 2023년부터는 시험용이에요.`, '',
  `- 고른 변형: ${desc(pick)}`, `- 단순 하락 매수 기준: ${desc(baseline)}`, '',
  '## 시험 구간 (2023~)', '', head, line('고른 변형', pick.test), line('단순 하락 매수', baseline.test), line('코스피', out.kospi.test), '',
  '## 고른 구간 (~2022)', '', head, line('고른 변형', pick.train), line('단순 하락 매수', baseline.train), line('코스피', out.kospi.train), '',
  '## 비교: 낮은 변동성 + 52주 고가 근접 상위 5종목을 첫날 사서 끝까지 보유 (시험 구간)', '', head, ...Object.entries(qualityRows).map(([st, r]) => line(`손절 -${Math.round(st * 100)}%`, r.test)), '', '고른 구간:', '', head, ...Object.entries(qualityRows).map(([st, r]) => line(`손절 -${Math.round(st * 100)}%`, r.train)), '',
  '## 신호만 본 5거래일 수익 (손절·비용 없음, 그날 상위 300종목 평균 대비)', '', '| 구간·신호 | 건수 | 평균 | 중앙값 | 평균을 이긴 비율 |', '| --- | ---: | ---: | ---: | ---: |', ...Object.entries(diag).sort().map(([k, v]) => `| ${k} | ${v.n} | ${pc(v.meanEx)} | ${pc(v.medianEx)} | ${pc(v.beat)} |`), '',
  '## 거래', '', `시험 구간 ${out.pickTrades.test.n}건, 이긴 비율 ${pc(out.pickTrades.test.win)}, 평균 ${pc(out.pickTrades.test.mean)}. 청산 이유별: ${Object.entries(out.pickTrades.test.byExit).map(([k, v]) => `${k} ${v.n}건 ${pc(v.mean)}`).join(', ')}`, '',
  '## 변형별 (시험 구간 코스피 대비 평균 순)', '', '| 변형 | 고른 구간 대비 평균 | 시험 구간 대비 평균 | 시험 중앙값 | 시험 이긴 비율 |', '| --- | ---: | ---: | ---: | ---: |',
  ...[...results].sort((a, b) => b.test.meanEx - a.test.meanEx).slice(0, 40).map((r) => `| ${desc(r)} | ${pc(r.train.meanEx)} | ${pc(r.test.meanEx)} | ${pc(r.test.medianRet)} | ${pc(r.test.beat)} |`),
].join('\n');
await writeFile(join(OUT, 'result.md'), md + '\n');
console.log(md.split('## 거래')[0]);
log('done');
