// Daily, hourly and 4-hour candle reversal and ICT signals on the most traded Korean stocks (Yahoo hourly bars, ~2 years).
// Usage: node scripts/hackathon-intraday.mjs <intraday dir> <daily cache dir> <out dir>
// Each signal fires at a bar's close; entry at the next bar's open; exit at the close h bars later.
// Returns are compared with the KOSPI over the same bars and with a baseline of every bar of the same stocks
// (random entry), so a bull market or the survivorship of today's listed names does not count as an edge.
// Rules only, no AI, no paid data.
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const [IN, DAILY, OUT, IN5] = process.argv.slice(2);
const FEE = Number(process.env.FEE ?? 0.00015), TAX = Number(process.env.TAX ?? 0.0018), SLIP = Number(process.env.SLIP ?? 0.001);
const UNIV = process.env.UNIV ?? '300', MINTV = Number(process.env.MINTV ?? 1e9);
const TOPN = UNIV === 'all' ? Infinity : 300, TOP100 = UNIV === 'all' ? Infinity : 100;
const COST = 2 * FEE + TAX + 2 * SLIP; // fees both ways + sell tax + slippage both ways, as in the daily backtest
const t0 = Date.now();
const log = (...a) => console.error(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

// ---------- daily context: trend candidates (top 15 by 52-week-high + 20-day-return rank sum in the top 300 by value)
const kd = JSON.parse(await readFile(join(DAILY, 'KOSPI.json'), 'utf8'));
const cal = kd.map((r) => r[0]); const at = new Map(cal.map((d, i) => [d, i])); const T = cal.length;
const daily = new Map();
for (const f of (await readdir(join(DAILY, 'prices'))).filter((x) => x.endsWith('.json'))) {
  const raw = JSON.parse(await readFile(join(DAILY, 'prices', f), 'utf8'));
  if (raw.length < 260) continue;
  const C = new Float64Array(T).fill(NaN), V = new Float64Array(T).fill(NaN);
  for (const b of raw) { const i = at.get(b[0]); if (i !== undefined) { C[i] = b[4]; V[i] = b[5]; } }
  daily.set(f.slice(0, -5), { C, V, raw });
}
const trendOn = new Map(); // date -> Set of trend candidate symbols at that day's close
const top300 = new Map(); // date -> Set of the 300 most traded symbols (daily study universe)
for (let t = 260; t < T; t++) {
  const rows = [];
  for (const [sym, { C, V }] of daily) {
    if (Number.isNaN(C[t]) || Number.isNaN(C[t - 20])) continue;
    let tv = 0, ok = true, hi = 0;
    for (let k = t - 19; k <= t; k++) { if (Number.isNaN(C[k])) { ok = false; break; } tv += C[k] * V[k]; }
    if (!ok) continue;
    if (UNIV === 'all' && (tv / 20 < MINTV || C[t] < 1000 || !(V[t] > 0 && V[t - 1] > 0 && V[t - 2] > 0 && V[t - 3] > 0 && V[t - 4] > 0))) continue;
    for (let k = t - 251; k <= t; k++) if (C[k] > hi) hi = C[k];
    rows.push({ sym, tv, hi52: C[t] / hi, r20: C[t] / C[t - 20] - 1 });
  }
  rows.sort((a, b) => b.tv - a.tv); const u = rows.slice(0, TOPN); top300.set(cal[t], new Set(u.map((x) => x.sym)));
  const ra = [...u].sort((a, b) => b.hi52 - a.hi52), rb = [...u].sort((a, b) => b.r20 - a.r20);
  const sc = new Map(); ra.forEach((x, i) => sc.set(x.sym, i)); rb.forEach((x, i) => sc.set(x.sym, sc.get(x.sym) + i));
  trendOn.set(cal[t], new Set([...u].sort((a, b) => sc.get(a.sym) - sc.get(b.sym)).slice(0, 15).map((x) => x.sym)));
}
// filings (2020~, the most traded ~740 stocks): a buyback or supply-contract filing in the last 20 sessions,
// or a positive earnings reaction (day after vs day before, over the KOSPI, > +2%) in the last 60 sessions
const KCd = kd.map((r) => r[4]);
const goodNews = new Map(); let eventStocks = 0;
try {
  for (const f of (await readdir(join(DAILY, 'events'))).filter((x) => x.endsWith('.json'))) {
    const sym = f.slice(0, -5), d = daily.get(sym); if (!d) continue;
    const rows = JSON.parse(await readFile(join(DAILY, 'events', f), 'utf8')); if (!Array.isArray(rows)) continue;
    const earn = new Uint8Array(T), good = new Uint8Array(T);
    for (const [dt, k] of rows) { let i = at.get(dt); if (i === undefined) { i = cal.findIndex((x) => x > dt); if (i < 0) continue; } if (k === 'earnings') earn[i] = 1; else if (k === 'buyback' || k === 'contract') good[i] = 1; }
    const ok = new Uint8Array(T);
    for (let t = 61; t < T; t++) {
      for (let k = t; k > t - 20; k--) if (good[k]) { ok[t] = 1; break; }
      if (!ok[t]) for (let k = t - 1; k > t - 60; k--) if (earn[k]) { if (d.C[k + 1] / d.C[k - 1] - KCd[k + 1] / KCd[k - 1] > 0.02) ok[t] = 1; break; }
    }
    goodNews.set(sym, ok); eventStocks++;
  }
} catch { /* no filings */ }
const newsOk = (sym, day) => { const o = goodNews.get(sym); const i = at.get(day); return !!(o && i !== undefined && o[i]); };
const prevDay = (d) => { const i = cal.findIndex((x) => x >= d); return i > 0 ? cal[i - 1] : null; };
log('daily context', daily.size, 'days', trendOn.size, 'filings', eventStocks);

// ---------- hourly bars, and 4-hour bars (morning 9-12h, afternoon 13-15h: the session is 6.5 hours)
const toBars = (rows) => ({ K: rows.map((r) => r[0]), O: rows.map((r) => r[1]), H: rows.map((r) => r[2]), L: rows.map((r) => r[3]), C: rows.map((r) => r[4]) });
function to4h(rows) {
  const out = []; let cur = null;
  for (const r of rows) {
    const day = Math.floor(r[0] / 100), hr = r[0] % 100, half = hr < 13 ? 9 : 13, key = day * 100 + half;
    if (!cur || cur[0] !== key) { if (cur) out.push(cur); cur = [key, r[1], r[2], r[3], r[4], r[5]]; } else { cur[2] = Math.max(cur[2], r[2]); cur[3] = Math.min(cur[3], r[3]); cur[4] = r[4]; cur[5] += r[5]; }
  }
  if (cur) out.push(cur);
  return out;
}
const clean = (rows, m = false) => rows.filter((r) => { const h = m ? Math.floor(r[0] / 100) % 100 : r[0] % 100; return h >= 9 && h <= 15 && r[1] > 0 && r[4] > 0; }).sort((a, b) => a[0] - b[0]);
const kRaw = clean(JSON.parse(await readFile(join(IN, 'KOSPI.json'), 'utf8')));
const KX = { '1d': toBars(kd), '1h': toBars(kRaw), '4h': toBars(to4h(kRaw)) };
for (const tf of Object.keys(KX)) KX[tf].at = new Map(KX[tf].K.map((k, i) => [k, i]));
const stocks = [];
for (const f of (await readdir(IN)).filter((x) => x.endsWith('.json') && x !== 'KOSPI.json')) {
  const rows = clean(JSON.parse(await readFile(join(IN, f), 'utf8')));
  if (rows.length < 300) continue;
  stocks.push({ sym: f.slice(0, -5), '1h': toBars(rows), '4h': toBars(to4h(rows)) });
}
if (IN5) {
  try {
    const k5 = clean(JSON.parse(await readFile(join(IN5, 'KOSPI.json'), 'utf8')), true);
    KX['5m'] = toBars(k5); KX['5m'].at = new Map(KX['5m'].K.map((k, i) => [k, i]));
    const bySym = new Map(stocks.map((s) => [s.sym, s]));
    for (const f of (await readdir(IN5)).filter((x) => x.endsWith('.json') && x !== 'KOSPI.json')) {
      const rows = clean(JSON.parse(await readFile(join(IN5, f), 'utf8')), true); const st = bySym.get(f.slice(0, -5));
      if (st && rows.length > 300) st['5m'] = toBars(rows);
    }
  } catch (e) { log('no 5m', String(e).slice(0, 80)); }
}
KX['1d'].at = new Map(KX['1d'].K.map((k, i) => [k, i]));
const dailyStocks = [...daily].map(([sym, d]) => ({ sym, '1d': toBars(d.raw) }));
log('stocks', stocks.length, 'kospi bars', KX['1h'].K.length, KX['1h'].K[0], KX['1h'].K[KX['1h'].K.length - 1]);

// ---------- signals: same definitions as the daily test, thresholds scaled to the bar length
const TF = {
  '5m': { name: '5분봉(최근 60일뿐)', dn: -0.008, body: 0.004, disp: 0.006, holds: [12, 78], holdName: ['1시간(12개 봉)', '약 1일(78개 봉)'] },
  '1d': { name: '일봉(2016~2026, 상장폐지 포함)', dn: -0.03, body: 0.02, disp: 0.03, holds: [1, 5], holdName: ['1일', '5일'] },
  '1h': { name: '1시간봉', dn: -0.015, body: 0.01, disp: 0.015, holds: [7, 35], holdName: ['약 1일(7개 봉)', '약 5일(35개 봉)'] },
  '4h': { name: '4시간봉(오전·오후)', dn: -0.025, body: 0.015, disp: 0.02, holds: [2, 10], holdName: ['약 1일(2개 봉)', '약 5일(10개 봉)'] },
};
const SIG = {
  su_stack: '조합(고점 지지) + 이평선 정배열 + RSI 40~70 + 위 저항까지 3% 여유',
  su_stack_ev: '위 조합 + 최근 호재 공시나 좋은 실적 반응(공시 자료 있는 종목만)',
  harami: '양봉 잉태형(하락 뒤)', engulf: '상승 장악형(하락 뒤)', hammer: '망치형(하락 뒤)', mstar: '샛별형(하락 뒤)', candle: '캔들 반전 4종 중 아무거나',
  fvg: 'ICT 상승 FVG 되돌림', ob: 'ICT 상승 오더블록 되돌림', lsweep: 'ICT 유동성 사냥(20개 봉 저가 깨고 회복)', ict: 'ICT 3종 중 아무거나', rsi30: 'RSI(14) 30 위로 회복',
  su_hi_rt: '조합: 오더블록 안 잉태형 → 마더 고점 돌파 → 고점 지지 확인',
  su_mid_rt: '조합: 오더블록 안 잉태형 → 마더 몸통 절반 돌파 → 그 선 지지 확인',
  su_hi_bo: '조합: 오더블록 안 잉태형 → 마더 고점 돌파 때 바로',
  su_mid_bo: '조합: 오더블록 안 잉태형 → 마더 몸통 절반 돌파 때 바로',
  su_any: '조합 4가지 중 아무거나',
};
// 한서님 제안(12/30): sideways or rising stock, pullback into a bullish order block, a harami there, close through the
// mother candle's level (its high, or the middle of its body), then a pullback that holds that level -> buy next bar.
function setups(b, p, out) {
  const { O, H, L, C } = b, n = C.length;
  const pc = new Float64Array(n + 1); for (let i = 0; i < n; i++) pc[i + 1] = pc[i] + C[i];
  const ma60 = (i) => (i >= 59 ? (pc[i + 1] - pc[i - 59]) / 60 : NaN);
  let zob = null; const live = [];
  for (let i = 1; i < n; i++) {
    for (const z of live) {
      if (z.dead) continue;
      if (i > z.until || C[i] < z.zlo) { z.dead = true; continue; }
      if (z.stage === 0 && C[i] > z.lvl) {
        if (z.mode === 'bo') { out[i].push(z.key); z.dead = true; continue; }
        z.stage = 1; z.bo = i; z.until = i + 5; continue;
      }
      if (z.stage === 1 && i > z.bo) {
        if (C[i] < z.lvl * 0.99) { z.dead = true; continue; }
        if (L[i] <= z.lvl * 1.01 && C[i] >= z.lvl) { out[i].push(z.key); z.dead = true; }
      }
    }
    for (let k = live.length - 1; k >= 0; k--) if (live[k].dead) live.splice(k, 1);
    if (i < 61) continue;
    if (zob && (i > zob.until || C[i] < zob.lo)) zob = null;
    let hh = 0; for (let k = i - 20; k < i; k++) if (H[k] > hh) hh = H[k];
    if (C[i] > hh && C[i - 1] <= hh) { for (let k = i - 1; k >= i - 10; k--) if (C[k] < O[k]) { zob = { lo: L[k], hi: H[k], at: i, until: i + 30 }; break; } }
    const flatUp = ma60(i) >= ma60(i - 20) * 0.98;
    const bear1 = O[i - 1] - C[i - 1];
    const harami = bear1 >= p.body * C[i - 1] && Math.max(O[i], C[i]) <= O[i - 1] && Math.min(O[i], C[i]) >= C[i - 1] && Math.abs(C[i] - O[i]) < bear1;
    if (zob && i > zob.at + 1 && flatUp && harami && Math.min(L[i - 1], L[i]) <= zob.hi && C[i] >= zob.lo) {
      const hi = H[i - 1], mid = (O[i - 1] + C[i - 1]) / 2;
      for (const [lvl, tag] of [[hi, 'hi'], [mid, 'mid']]) for (const mode of ['rt', 'bo']) live.push({ key: `su_${tag}_${mode}`, lvl, mode, stage: 0, until: i + 5, zlo: zob.lo });
    }
  }
  for (const s of out) if (s.some((x) => x.startsWith('su_'))) s.push('su_any');
}
function signals(b, p) {
  const { O, H, L, C } = b, n = C.length, out = Array.from({ length: n }, () => []);
  let fvg = null, ob = null, ag = NaN, al = NaN, g0 = 0, l0 = 0, n0 = 0, rsiPrev = NaN; const rsiArr = new Float64Array(n).fill(NaN);
  for (let i = 1; i < n; i++) {
    const d = C[i] - C[i - 1], g = Math.max(0, d), l = Math.max(0, -d);
    if (Number.isNaN(ag)) { g0 += g; l0 += l; n0++; if (n0 === 14) { ag = g0 / 14; al = l0 / 14; } } else { ag = (ag * 13 + g) / 14; al = (al * 13 + l) / 14; }
    const rsi = Number.isNaN(ag) ? NaN : al === 0 ? 100 : 100 - 100 / (1 + ag / al); rsiArr[i] = rsi;
    if (i >= 21) {
      const s = out[i], dn = C[i - 1] / C[i - 6] - 1, bear1 = O[i - 1] - C[i - 1], body = C[i] - O[i], rng = H[i] - L[i];
      let c = 0;
      if (dn <= p.dn && bear1 >= p.body * C[i - 1] && body > 0 && O[i] >= C[i - 1] && C[i] <= O[i - 1] && body < bear1) { s.push('harami'); c = 1; }
      if (dn <= p.dn && bear1 > 0 && body > 0 && O[i] <= C[i - 1] && C[i] >= O[i - 1] && body > bear1) { s.push('engulf'); c = 1; }
      if (dn <= p.dn && rng > 0 && Math.min(O[i], C[i]) - L[i] >= 0.6 * rng && H[i] - Math.max(O[i], C[i]) <= 0.15 * rng) { s.push('hammer'); c = 1; }
      const bear2 = O[i - 2] - C[i - 2];
      if (C[i - 2] / C[i - 7] - 1 <= p.dn && bear2 >= p.body * C[i - 2] && Math.abs(C[i - 1] - O[i - 1]) <= 0.4 * bear2 && Math.max(O[i - 1], C[i - 1]) <= C[i - 2] * 1.005 && body > 0 && C[i] >= (O[i - 2] + C[i - 2]) / 2) { s.push('mstar'); c = 1; }
      if (c) s.push('candle');
      let ic = 0;
      if (fvg && (i > fvg.until || C[i] < fvg.lo)) fvg = null;
      if (fvg && i > fvg.at && L[i] <= fvg.hi && C[i] > fvg.lo) { s.push('fvg'); ic = 1; fvg = null; }
      if (L[i] > H[i - 2] && C[i - 1] - O[i - 1] >= p.disp * O[i - 1]) fvg = { lo: H[i - 2], hi: L[i], at: i, until: i + 20 };
      if (ob && (i > ob.until || C[i] < ob.lo)) ob = null;
      if (ob && i > ob.at + 1 && L[i] <= ob.hi && C[i] >= ob.lo) { s.push('ob'); ic = 1; ob = null; }
      let hh = 0, ll = Infinity; for (let k = i - 20; k < i; k++) { if (H[k] > hh) hh = H[k]; if (L[k] < ll) ll = L[k]; }
      if (C[i] > hh && C[i - 1] <= hh) { for (let k = i - 1; k >= i - 10; k--) if (C[k] < O[k]) { ob = { lo: L[k], hi: H[k], at: i, until: i + 30 }; break; } }
      if (L[i] < ll && C[i] > ll && body > 0) { s.push('lsweep'); ic = 1; }
      if (ic) s.push('ict');
      if (rsiPrev < 30 && rsi >= 30) s.push('rsi30');
    }
    rsiPrev = rsi;
  }
  setups(b, p, out);
  // stacked filters on the order-block harami setup (mother high, support held)
  const pcs = new Float64Array(n + 1); for (let i = 0; i < n; i++) pcs[i + 1] = pcs[i] + C[i];
  const ma = (i, k) => (i >= k - 1 ? (pcs[i + 1] - pcs[i - k + 1]) / k : NaN);
  for (let i = 61; i < n; i++) {
    if (!out[i].includes('su_hi_rt')) continue;
    let hi60 = 0; for (let k = i - 60; k < i; k++) if (H[k] > hi60) hi60 = H[k];
    const roomOk = hi60 <= C[i] || hi60 >= C[i] * 1.03;
    if (C[i] > ma(i, 20) && ma(i, 20) > ma(i, 60) && rsiArr[i] >= 40 && rsiArr[i] <= 70 && roomOk) out[i].push('su_stack');
  }
  return out;
}

// ---------- event study
const newAcc = () => ({ n: 0, sum: 0, sq: 0, hit: 0 });
const add = (a, x) => { a.n++; a.sum += x; a.sq += x * x; if (x > 0) a.hit++; };
const res = {}; // tf|hold|group|year|sig -> acc  (sig 'all' = every bar, the baseline)
const acc = (k) => (res[k] ??= newAcc());
for (const tf of Object.keys(TF)) {
  const p = TF[tf], K = KX[tf]; if (!K) continue;
  const isD = tf === '1d';
  for (const st of isD ? dailyStocks : stocks) {
    const b = st[tf]; if (!b) continue; const sig = signals(b, p), n = b.C.length;
    for (let i = 21; i < n - 1; i++) {
      const day = isD ? b.K[i] : Math.floor(b.K[i] / (tf === '5m' ? 10000 : 100)), yr = isD ? (day < 20230101 ? '2023 전' : '2023~') : String(Math.floor(day / 10000));
      if (isD && !top300.get(day)?.has(st.sym)) continue;
      const pd = isD ? day : prevDay(day); const inTrend = pd && trendOn.get(pd)?.has(st.sym);
      const ki = K.at.get(b.K[i + 1]);
      for (let h = 0; h < p.holds.length; h++) {
        const j = i + p.holds[h]; if (j >= n || ki === undefined) continue;
        const kj = K.at.get(b.K[j]); if (kj === undefined) continue;
        const r = b.C[j] / b.O[i + 1] - 1; if (!Number.isFinite(r) || Math.abs(r) > 0.6) continue;
        const ex = r - (K.C[kj] / K.O[ki] - 1);
        const groups = inTrend ? ['all', 'trend'] : ['all'];
        for (const g of groups) for (const y of [String(yr), 'both']) {
          add(acc(`${tf}|${h}|${g}|${y}|all`), ex);
          for (const s of sig[i]) add(acc(`${tf}|${h}|${g}|${y}|${s}`), ex);
          if (sig[i].includes('su_stack') && newsOk(st.sym, isD ? day : pd)) add(acc(`${tf}|${h}|${g}|${y}|su_stack_ev`), ex);
        }
      }
    }
  }
  log('done', tf);
}
const yearsOf = (tf) => [...new Set(Object.keys(res).filter((k) => k.startsWith(tf + '|')).map((k) => k.split('|')[3]).filter((y) => y !== 'both'))].sort((a, b) => (a.includes('전') ? -1 : b.includes('전') ? 1 : a.localeCompare(b)));
const pc = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(2)}%` : '-');
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '-');
const stat = (a) => { if (!a || !a.n) return { n: 0 }; const m = a.sum / a.n, d = Math.sqrt(Math.max(0, a.sq / a.n - m * m)); return { n: a.n, mean: m, hit: a.hit / a.n, t: d > 0 ? m / (d / Math.sqrt(a.n)) : NaN }; };
const md = [`# 시간봉 캔들·ICT 신호 검사 (${new Date().toISOString().slice(0, 10)})`, '',
  `일봉은 그노몬 10년 자료(상장폐지 포함, 종목 범위는 맨 위 줄). 시간봉은 야후 1시간봉, 지금 상장된 거래대금 상위 ${stocks.length}종목(상장폐지 종목 없음), ${KX['1h'].K[0]}~${KX['1h'].K[KX['1h'].K.length - 1]}. 신호가 난 봉의 종가 다음 봉 시가에 사서 정한 봉 수 뒤 종가에 판 수익에서, 같은 봉 동안의 코스피 수익을 뺐어요. '기준선'은 같은 종목의 모든 봉에서 아무 때나 산 경우예요. 신호가 기준선보다 높아야 의미가 있고, 그 차이가 왕복 비용 약 ${pc(COST)}보다 커야 돈이 돼요. '추세 후보'는 전날 종가 기준 52주 고가 + 20일 상승률 상위 15종목에 들었던 경우만이에요. 같은 종목이 연달아 잡히면 t값이 부풀어 참고용이에요.`, ''];
md.splice(2, 0, `**종목 범위: ${UNIV === 'all' ? `전 종목 중 20일 평균 거래대금 ${(MINTV / 1e8).toFixed(0)}억 원 이상·최근 5일 매일 거래(일봉), 야후 시간봉·5분봉도 같은 기준으로 받은 ${stocks.length}종목` : `일봉은 그날 거래대금 상위 300종목, 야후 시간봉·5분봉은 지금 거래대금 상위 ${stocks.length}종목`} · 비용: 왕복 ${pc(COST)}**`, '');

for (const tf of Object.keys(TF).filter((x) => KX[x])) for (let h = 0; h < TF[tf].holds.length; h++) for (const g of ['all', 'trend']) {
  const years = yearsOf(tf);
  md.push(`## ${TF[tf].name}, 보유 ${TF[tf].holdName[h]}, ${g === 'all' ? '전체 종목' : '추세 후보 안에서만'}`, '');
  md.push(`| 신호 | ${years.map((y) => `${y} 건수 | ${y} 코스피 대비 | ${y} 기준선 대비`).join(' | ')} | 전체 건수 | 전체 기준선 대비 | 이긴 비율 | t |`);
  md.push(`| --- | ${years.map(() => '---: | ---: | ---:').join(' | ')} | ---: | ---: | ---: | ---: |`);
  for (const s of ['all', ...Object.keys(SIG)]) {
    const cells = years.map((y) => { const a = stat(res[`${tf}|${h}|${g}|${y}|${s}`]), base = stat(res[`${tf}|${h}|${g}|${y}|all`]); return `${a.n} | ${pc(a.mean)} | ${s === 'all' ? '-' : pc(a.mean - base.mean)}`; });
    const a = stat(res[`${tf}|${h}|${g}|both|${s}`]), base = stat(res[`${tf}|${h}|${g}|both|all`]);
    md.push(`| ${s === 'all' ? '기준선(아무 때나)' : SIG[s]} | ${cells.join(' | ')} | ${a.n} | ${s === 'all' ? '-' : pc(a.mean - base.mean)} | ${pc(a.hit)} | ${f1(a.t)} |`);
  }
  md.push('');
}
await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, 'intraday.md'), md.join('\n') + '\n');
await writeFile(join(OUT, 'intraday.json'), JSON.stringify({ method: 'gnm-hackathon-intraday-v1', stocks: stocks.length, range: [KX['1h'].K[0], KX['1h'].K[KX['1h'].K.length - 1]], cost: COST, stats: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, stat(v)])) }));
console.log(md.join('\n'));
log('done');
