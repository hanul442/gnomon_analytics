// Chart day-trading and short swing setups, each judged on its own (한서님 12/30: "차트 보고 거래하는 단타").
// Usage: node scripts/hackathon-daytrade.mjs <5-minute dir> <daily cache dir> <out dir>
// Part A, same-day: Yahoo 5-minute bars (last ~60 days, today's most traded stocks), exit at the day's last bar.
// Part B, 1-3 day swing: ten years of daily bars (delisted names included), the 300 most traded stocks each day.
// Every trade pays fees both ways (0.015%), the sell tax (0.18%) and slippage both ways (0.1%), about 0.41% a round trip.
// Each setup is compared with the KOSPI over the same window and with a random entry: same stock, same day,
// random time (same-day) or every stock-day in the universe (swing). Means are per trade; t-values average the
// trades of each day first, so one busy day does not count many times. Rules only, no AI, no paid data.
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const [IN5, DAILY, OUT] = process.argv.slice(2);
const FEE = Number(process.env.FEE ?? 0.00015), TAX = Number(process.env.TAX ?? 0.0018), SLIP = Number(process.env.SLIP ?? 0.001), SPLIT = 20230101;
const UNIV = process.env.UNIV ?? '300', MINTV = Number(process.env.MINTV ?? 1e9);
const TOPN = UNIV === 'all' ? Infinity : 300, TOP100 = UNIV === 'all' ? Infinity : 100;

const t0 = Date.now();
const log = (...a) => console.error(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);
let seed = 11; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const net = (inPx, outPx) => (outPx * (1 - SLIP) * (1 - FEE - TAX)) / (inPx * (1 + SLIP) * (1 + FEE)) - 1;
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const sd = (a) => { const m = mean(a); return a.length > 1 ? Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)) : NaN; };
const pc = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(2)}%` : '-');
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '-');
// accumulators: per trade return, KOSPI excess, random comparison, and per-day buckets for clustered t
const accs = {};
const acc = (k) => (accs[k] ??= { r: [], ex: [], rnd: [], hit: 0, days: new Map() });
function add(k, day, r, ex, rr) {
  const a = acc(k); a.r.push(r); if (Number.isFinite(ex)) a.ex.push(ex); if (Number.isFinite(rr)) a.rnd.push(rr); if (r > 0) a.hit++;
  const d = a.days.get(day) ?? { r: [], diff: [] }; d.r.push(r); if (Number.isFinite(rr)) d.diff.push(r - rr); a.days.set(day, d);
}
function stat(k) {
  const a = accs[k]; if (!a || !a.r.length) return null;
  const dr = [...a.days.values()].map((d) => mean(d.r)), dd = [...a.days.values()].filter((d) => d.diff.length).map((d) => mean(d.diff));
  const tOf = (x) => (x.length > 2 && sd(x) > 0 ? mean(x) / (sd(x) / Math.sqrt(x.length)) : NaN);
  return { n: a.r.length, days: a.days.size, mean: mean(a.r), hit: a.hit / a.r.length, ex: mean(a.ex), rnd: mean(a.rnd), diff: mean(a.r) - mean(a.rnd), tRet: tOf(dr), tDiff: tOf(dd) };
}

// ================= Part A: same-day setups on 5-minute bars
const A = {
  open_close: '시가에 사서 종가에 팔기(기준)',
  orb5: '시가 범위 돌파(첫 5분 고가), 손절 첫 5분 저가',
  orb15: '시가 범위 돌파(첫 15분 고가), 손절 첫 15분 저가',
  orb30: '시가 범위 돌파(첫 30분 고가), 손절 첫 30분 저가',
  gap_go: '갭 상승 2% 이상 + 첫 5분 양봉 → 다음 봉 매수, 손절 첫 봉 저가',
  gap_dn_rev: '갭 하락 2% 이상 + 첫 5분 양봉 → 반등 매수, 손절 첫 봉 저가',
  vwap_reclaim: 'VWAP 아래 30분 넘게 있다가 위로 회복(장 시작 1시간 뒤부터), 손절 -2%',
  vwap_pull: '장 초반 30분 VWAP 위 → VWAP까지 눌렸다 위에서 마감한 봉, 손절 -2%',
  pdh_break: '전일 고가를 종가로 돌파(9:05 이후 첫 번째), 손절 -2%',
  vol_surge: '첫 30분 거래량 평소 3배 + 30분 +1% 이상 → 9:30 매수, 손절 -3%',
  late_mom: '첫 30분까지 전일 대비 +1% 이상이면 마감 30분 전에 사서 종가에 팔기',
  ovn_all: '(종가 베팅 기준) 아무 종목이나 종가에 사서 다음 날 시가에 팔기',
  cb1515: '종가 베팅을 마감 25분 전에 판단(+5~29%, 고가 근처, 그 시각까지 거래량 2배) → 종가 매수, 다음 날 시가 매도',
  cb1515_at1515: '같은 신호, 그 시각 가격에 바로 매수(동시호가 못 탈 때)',
};
// keep every bar of the day: Yahoo's Korean 5-minute stamps can be shifted, so setups below count bars from the open, not clock times
const clean5 = (rows) => rows.filter((r) => { const h = Math.floor(r[0] / 100) % 100; return h >= 6 && h <= 17 && r[1] > 0 && r[4] > 0; }).sort((a, b) => a[0] - b[0]);
let partA = { stocks: 0, days: 0, from: null, to: null }; const lastHHMM = {}, firstHHMM = {}, barsPerDay = {};
if (IN5) {
  try {
    const kRows = clean5(JSON.parse(await readFile(join(IN5, 'KOSPI.json'), 'utf8')));
    const KI = new Map(kRows.map((r, i) => [r[0], i]));
    const kAt = (key, f) => { const i = KI.get(key); return i === undefined ? NaN : kRows[i][f]; };
    const files = (await readdir(IN5)).filter((x) => x.endsWith('.json') && x !== 'KOSPI.json');
    const allDays = new Set();
    for (const f of files) {
      const rows = clean5(JSON.parse(await readFile(join(IN5, f), 'utf8'))); if (rows.length < 300) continue;
      partA.stocks++;
      const byDay = []; let cur = null;
      for (const r of rows) { const d = Math.floor(r[0] / 10000); if (!cur || cur.d !== d) { cur = { d, b: [] }; byDay.push(cur); } cur.b.push(r); }
      const firstVol = []; const s5 = {};
      for (let di = 1; di < byDay.length; di++) {
        const { d, b } = byDay[di], prev = byDay[di - 1].b; if (b.length < 60 || prev.length < 60) { firstVol.push(NaN); continue; }
        allDays.add(d);
        const n = b.length, O = b.map((x) => x[1]), H = b.map((x) => x[2]), L = b.map((x) => x[3]), C = b.map((x) => x[4]), V = b.map((x) => x[5]), K = b.map((x) => x[0]);
        const pClose = prev[prev.length - 1][4]; let pHigh = 0; for (const x of prev) if (x[2] > pHigh) pHigh = x[2];
        const vwap = []; let pv = 0, vv = 0; for (let i = 0; i < n; i++) { const tp = (H[i] + L[i] + C[i]) / 3; pv += tp * V[i]; vv += V[i]; vwap.push(vv > 0 ? pv / vv : C[i]); }
        const v30 = V.slice(0, 6).reduce((x, y) => x + y, 0); const hist = firstVol.slice(-20).filter(Number.isFinite); firstVol.push(v30);
        const last = n - 1;
        // a trade: entry at bar e's open, structural stop price or pct stop, exit at the last bar's close
        const run = (e, stopPx) => {
          const inPx = O[e]; let out = C[last], outKey = K[last];
          for (let i = e; i <= last; i++) if (L[i] <= stopPx) { out = Math.min(O[i], stopPx); outKey = K[i]; break; }
          return { r: net(inPx, out), ex: net(inPx, out) - (kAt(outKey, 4) / kAt(K[e], 1) - 1), pct: 1 - stopPx / inPx };
        };
        const randomTrade = (pct) => { const e = 1 + Math.floor(rnd() * Math.max(1, last - 6)); return run(e, pct > 0 ? O[e] * (1 - pct) : 0).r; };
        const take = (k, e, stopPx) => { if (e === undefined || e < 0 || e > last - 1) return; const t = run(e, stopPx); add(`A|${k}`, d, t.r, t.ex, randomTrade(stopPx > 0 ? t.pct : 0)); };
        take('open_close', 0, 0);
        for (const [k, m] of [['orb5', 1], ['orb15', 3], ['orb30', 6]]) {
          let hi = 0, lo = Infinity; for (let i = 0; i < m; i++) { hi = Math.max(hi, H[i]); lo = Math.min(lo, L[i]); }
          for (let i = m; i < last - 1; i++) if (C[i] > hi) { take(k, i + 1, lo); break; }
        }
        const gap = O[0] / pClose - 1;
        if (gap >= 0.02 && C[0] > O[0]) take('gap_go', 1, L[0]);
        if (gap <= -0.02 && C[0] > O[0]) take('gap_dn_rev', 1, L[0]);
        let below = 0; for (let i = 0; i < last - 1; i++) { if (C[i] < vwap[i]) below++; else { if (below >= 6 && i >= 12) { take('vwap_reclaim', i + 1, O[i + 1] * 0.98); break; } below = 0; } }
        let above30 = true; for (let i = 0; i < 6; i++) if (C[i] < vwap[i]) above30 = false;
        if (above30) for (let i = 6; i < last - 1; i++) if (L[i] <= vwap[i] && C[i] > vwap[i]) { take('vwap_pull', i + 1, O[i + 1] * 0.98); break; }
        for (let i = 1; i < last - 1; i++) if (C[i] > pHigh) { take('pdh_break', i + 1, O[i + 1] * 0.98); break; }
        if (hist.length >= 10 && v30 >= 3 * mean(hist) && C[5] / O[0] - 1 >= 0.01) take('vol_surge', 6, O[6] * 0.97);
        if (C[5] / pClose - 1 >= 0.01) { const e = last - 6; if (e > 6) take('late_mom', e, 0); }
        // closing bet decided five bars before the last with what is known then, bought at the day's close, sold at the next day's first bar open
        const nxt = byDay[di + 1];
        if (nxt && nxt.b.length >= 60) {
          const e = last - 5; lastHHMM[K[last] % 10000] = (lastHHMM[K[last] % 10000] ?? 0) + 1; firstHHMM[K[0] % 10000] = (firstHHMM[K[0] % 10000] ?? 0) + 1; barsPerDay[n] = (barsPerDay[n] ?? 0) + 1;
          const nO = nxt.b[0][1], kNext = kRows[KI.get(nxt.b[0][0])]?.[1];
          if (e > 0 && nO > 0) {
            const r = net(C[last], nO), kx = Number.isFinite(kNext) ? r - (kNext / kAt(K[last], 4) - 1) : NaN;
            add('A|ovn_all', d, r, kx, NaN);
            let hiE = 0, cv = 0; for (let i = 0; i <= e; i++) { hiE = Math.max(hiE, H[i]); cv += V[i]; }
            const cvHist = (s5.cv ??= []); const hCv = cvHist.slice(-20).filter(Number.isFinite);
            const re = C[e] / pClose - 1;
            if (hCv.length >= 10 && re >= 0.05 && re < 0.29 && C[e] >= hiE * 0.98 && cv >= 2 * mean(hCv)) {
              add('A|cb1515', d, r, kx, NaN);
              add('A|cb1515_at1515', d, net(C[e], nO), kx, NaN);
            }
            cvHist.push(cv);
          }
        }
      }
    }
    const ds = [...allDays].sort(); partA = { ...partA, days: ds.length, from: ds[0], to: ds[ds.length - 1] };
    log('part A', partA, 'first', JSON.stringify(firstHHMM), 'last', JSON.stringify(lastHHMM), 'bars', JSON.stringify(barsPerDay));
  } catch (e) { log('no 5m', String(e).slice(0, 120)); }
}

// ================= Part B: 1-3 day swings on daily bars
const kd = JSON.parse(await readFile(join(DAILY, 'KOSPI.json'), 'utf8'));
const cal = kd.map((r) => r[0]), T = cal.length, at = new Map(cal.map((d, i) => [d, i]));
const KO = kd.map((r) => r[1]), KC = kd.map((r) => r[4]);
const D = [];
for (const f of (await readdir(join(DAILY, 'prices'))).filter((x) => x.endsWith('.json'))) {
  const raw = JSON.parse(await readFile(join(DAILY, 'prices', f), 'utf8')); if (raw.length < 260) continue;
  const O = new Float64Array(T).fill(NaN), H = new Float64Array(T).fill(NaN), L = new Float64Array(T).fill(NaN), C = new Float64Array(T).fill(NaN), V = new Float64Array(T).fill(NaN);
  for (const b of raw) { const i = at.get(b[0]); if (i !== undefined) { O[i] = b[1]; H[i] = b[2]; L[i] = b[3]; C[i] = b[4]; V[i] = b[5]; } }
  D.push({ O, H, L, C, V });
}
log('daily stocks', D.length);
const B = {
  base_open: '아무 종목이나 다음 날 시가에 사기(기준)',
  base_close: '아무 종목이나 그날 종가에 사기(종가 베팅 기준)',
  pdh: '전일 고가 돌파 매수(오늘 고가 근처 양봉 마감한 종목)',
  nr7: 'NR7(7일 중 가장 좁은 날) 다음 날 고가 돌파',
  inside: '안쪽 날(인사이드 데이) 다음 날 고가 돌파',
  box: '박스권(20일 폭 15% 이하) 위로 종가 돌파 → 다음 날 시가',
  gap_go: '갭 상승 3% + 양봉 마감 → 다음 날 시가',
  big_vol: '거래량 5배 + 7% 이상 장대양봉 → 다음 날 시가',
  limit_up: '상한가(+29% 이상) 마감 → 다음 날 시가(상따)',
  close_bet: '종가 베팅: +5% 이상, 고가 근처 마감, 거래량 2배 → 그날 종가',
  drop_bounce: '3일 -12% 이상 하락 후 양봉 → 다음 날 시가',
  dip3: '200일선 위 종목의 3일 연속 하락 → 다음 날 시가',
};
const HOLDS = [0, 1, 2, 3];
const CB = { cb3: [0.03, 0.29], cb5: [0.05, 0.29], cb7: [0.07, 0.29], cb10: [0.10, 0.29], cb5all: [0.05, 9] };
const cbYear = {}, cbDays = []; // per-year overnight results of cb5, and per-day picks for the contest
const addY = (y, r) => ((cbYear[y] ??= []).push(r)); // 0 = sell at the next open (overnight), only for buys at the close
for (let t = 261; t < T - 4; t++) {
  const rows = [];
  for (let si = 0; si < D.length; si++) {
    const s = D[si]; if (Number.isNaN(s.C[t]) || s.C[t] < 1000) continue;
    let tv = 0, ok = true; for (let k = t - 19; k <= t; k++) { if (Number.isNaN(s.C[k])) { ok = false; break; } tv += s.C[k] * s.V[k]; }
    if (ok && UNIV === 'all' && (tv / 20 < MINTV || !(s.V[t] > 0 && s.V[t - 1] > 0 && s.V[t - 2] > 0 && s.V[t - 3] > 0 && s.V[t - 4] > 0))) ok = false;
    if (ok) rows.push([si, tv]);
  }
  rows.sort((a, b) => b[1] - a[1]);
  const day = cal[t], per = day < SPLIT ? 'pre' : 'post';
  const base = { open: [], close: [] }; const dayPicks = [], dayAll = [];
  for (const [si] of rows.slice(0, TOPN)) {
    const s = D[si], { O, H, L, C, V } = s;
    if (Number.isNaN(C[t + 3]) || Number.isNaN(O[t + 1])) continue;
    let v20 = 0; for (let k = t - 20; k < t; k++) v20 += V[k]; v20 /= 20;
    const r1 = C[t] / C[t - 1] - 1;
    const sig = [];
    if (C[t] > O[t] && C[t] >= H[t] * 0.97) sig.push(['pdh', 'break', H[t]]);
    let nr = true; for (let k = t - 6; k < t; k++) if (H[k] - L[k] <= H[t] - L[t]) nr = false; if (nr) sig.push(['nr7', 'break', H[t]]);
    if (H[t] <= H[t - 1] && L[t] >= L[t - 1]) sig.push(['inside', 'break', H[t]]);
    let hh = 0, ll = Infinity; for (let k = t - 20; k < t; k++) { hh = Math.max(hh, H[k]); ll = Math.min(ll, L[k]); }
    if (hh / ll - 1 <= 0.15 && C[t] > hh) sig.push(['box', 'open']);
    if (O[t] >= C[t - 1] * 1.03 && C[t] > O[t]) sig.push(['gap_go', 'open']);
    if (r1 >= 0.07 && V[t] >= 5 * v20) sig.push(['big_vol', 'open']);
    if (r1 >= 0.29) sig.push(['limit_up', 'open']);
    if (r1 >= 0.05 && C[t] >= H[t] * 0.98 && V[t] >= 2 * v20) sig.push(['close_bet', 'close']);
    for (const [k, [lo, hi]] of Object.entries(CB)) if (r1 >= lo && r1 < hi && C[t] >= H[t] * 0.98 && V[t] >= 2 * v20) {
      const r = net(C[t], O[t + 1]); add(`C|${k}|${per}`, day, r, r - (KO[t + 1] / KC[t] - 1), NaN);
      if (k === 'cb5') { addY(Math.floor(day / 10000), r); dayPicks.push(r); }
    }
    dayAll.push(net(C[t], O[t + 1]));
    if (C[t] / C[t - 3] - 1 <= -0.12 && C[t] > O[t]) sig.push(['drop_bounce', 'open']);
    let ma200 = 0, ok200 = true; for (let k = t - 199; k <= t; k++) { if (Number.isNaN(C[k])) { ok200 = false; break; } ma200 += C[k]; } ma200 /= 200;
    if (ok200 && C[t] > ma200 && C[t] < C[t - 1] && C[t - 1] < C[t - 2] && C[t - 2] < C[t - 3]) sig.push(['dip3', 'open']);
    // returns for each hold: exits at the next open (hold 0, close buys only) or the close of day t+h
    const exits = (inPx, from) => HOLDS.map((h) => {
      if (h === 0) return from === 'close' ? { r: net(inPx, O[t + 1]), k: KO[t + 1] / KC[t] - 1 } : null;
      const out = C[t + h]; if (Number.isNaN(out)) return null;
      const k0 = from === 'close' ? KC[t] : KO[t + 1];
      return { r: net(inPx, out), k: KC[t + h] / k0 - 1 };
    });
    base.open.push(exits(O[t + 1], 'open')); base.close.push(exits(C[t], 'close'));
    for (const [k, how, lvl] of sig) {
      let inPx, from;
      if (how === 'open') { inPx = O[t + 1]; from = 'open'; }
      else if (how === 'close') { inPx = C[t]; from = 'close'; }
      else { if (!(H[t + 1] >= lvl)) continue; inPx = Math.max(O[t + 1], lvl); from = 'open'; }
      const ex = exits(inPx, from);
      HOLDS.forEach((h, j) => { if (ex[j]) add(`B|${k}|${h}|${per}`, day, ex[j].r, ex[j].r - ex[j].k, NaN); });
    }
  }
  cbDays.push({ day, picks: dayPicks.slice(0, 5), all: dayAll, k: KO[t + 1] / KC[t] - 1, kc: KC[t + 1] / KC[t] - 1 });
  // random entry baseline for the day, and its per-day mean to compare each setup against
  for (const [kind, list] of [['base_open', base.open], ['base_close', base.close]]) HOLDS.forEach((h, j) => { const xs = list.map((e) => e[j]).filter(Boolean); for (const x of xs) add(`B|${kind}|${h}|${per}`, day, x.r, x.r - x.k, NaN); });
}
log('part B');
// setup minus the same days' random entry (open buys against base_open, close buys against base_close)
function swingRow(k, h, per) {
  const s = stat(`B|${k}|${h}|${per}`); if (!s) return null;
  const baseKey = k === 'close_bet' || k === 'base_close' ? 'base_close' : 'base_open';
  const b = accs[`B|${baseKey}|${h}|${per}`], a = accs[`B|${k}|${h}|${per}`];
  const diffs = [...a.days.entries()].map(([d, v]) => { const bb = b?.days.get(d); return bb ? mean(v.r) - mean(bb.r) : NaN; }).filter(Number.isFinite);
  const tOf = (x) => (x.length > 2 && sd(x) > 0 ? mean(x) / (sd(x) / Math.sqrt(x.length)) : NaN);
  return { ...s, vsBase: mean(diffs), tVsBase: tOf(diffs) };
}

// nine-session contests: every evening buy up to five closing-bet picks (most traded first) at 20% each, sell at the next open.
// Unused slots stay in cash. Random rival: five random stocks of the universe bought at the close and sold at the next open.
function contests(sel) {
  const out = { pre: [], post: [] }, chain = { pre: [1], post: [1] };
  const daily = cbDays.map((d) => ({ day: d.day, r: sel(d) }));
  for (let i = 0; i + 9 <= daily.length; i += 9) { let v = 1; for (let j = i; j < i + 9; j++) v *= 1 + daily[j].r; out[daily[i].day < SPLIT ? 'pre' : 'post'].push(v - 1); }
  for (const d of daily) { const c = chain[d.day < SPLIT ? 'pre' : 'post']; c.push(c[c.length - 1] * (1 + d.r)); }
  const dd = (c) => { let pk = c[0], m = 0; for (const v of c) { pk = Math.max(pk, v); m = Math.min(m, v / pk - 1); } return m; };
  const cagr = (c) => c[c.length - 1] ** (250 / Math.max(1, c.length - 1)) - 1;
  const st = (x) => ({ n: x.length, mean: mean(x), lose5: x.filter((v) => v < -0.05).length / x.length, worst: Math.min(...x), best: Math.max(...x), t: mean(x) / (sd(x) / Math.sqrt(x.length)) });
  return { pre: { ...st(out.pre), cagr: cagr(chain.pre), dd: dd(chain.pre) }, post: { ...st(out.post), cagr: cagr(chain.post), dd: dd(chain.post) }, active: daily.filter((d) => d.r !== 0).length / daily.length };
}
const cbContest = contests((d) => d.picks.reduce((x, y) => x + 0.2 * y, 0));
const rndContest = contests((d) => { let s = 0; for (let i = 0; i < 5 && d.all.length; i++) s += 0.2 * d.all[Math.floor(rnd() * d.all.length)]; return s; });
const kospiContest = contests((d) => d.kc);
function cbRow(k, per) {
  const s = stat(`C|${k}|${per}`); if (!s) return null;
  const b = accs[`B|base_close|0|${per}`], a = accs[`C|${k}|${per}`];
  const diffs = [...a.days.entries()].map(([d, v]) => { const bb = b?.days.get(d); return bb ? mean(v.r) - mean(bb.r) : NaN; }).filter(Number.isFinite);
  return { ...s, vsBase: mean(diffs), tVsBase: diffs.length > 2 ? mean(diffs) / (sd(diffs) / Math.sqrt(diffs.length)) : NaN };
}
// ================= report
const md = [`# 단타·스윙 차트 기법 검사 (${new Date().toISOString().slice(0, 10)})`, '',
  `**종목 범위: ${UNIV === 'all' ? `전 종목 중 20일 평균 거래대금 ${(MINTV / 1e8).toFixed(0)}억 원 이상·최근 5일 매일 거래(일봉), 5분봉은 같은 기준으로 받은 ${partA.stocks}종목` : `일봉은 그날 거래대금 상위 300종목, 5분봉은 지금 거래대금 상위 ${partA.stocks}종목`} · 비용: 왕복 ${((2 * FEE + TAX + 2 * SLIP) * 100).toFixed(2)}%**`, '',
  `모든 거래에 수수료 ${(FEE * 100).toFixed(3)}%(양쪽)·매도세 ${(TAX * 100).toFixed(2)}%·슬리피지 ${(SLIP * 100).toFixed(2)}%(양쪽), 왕복 ${((2 * FEE + TAX + 2 * SLIP) * 100).toFixed(2)}%를 뺐어요. 평균은 거래당 수익이고, t값은 같은 날 거래를 먼저 평균 낸 뒤 날짜끼리 비교해 부풀지 않게 했어요. 2 근처면 약하고, 기법을 여러 개 봤으니 3은 넘어야 믿을 만해요.`, '',
  `## A. 당일 청산 (5분봉, ${partA.from ?? '-'}~${partA.to ?? '-'}, ${partA.days}거래일, 지금 상장된 거래대금 상위 ${partA.stocks}종목)`, '',
  `진입 뒤 그날 마지막 봉 종가에 팔아요(손절 걸리면 그때). '무작위'는 같은 종목·같은 날 아무 시간에 같은 손절 폭으로 산 경우예요. 거래일이 60일 남짓이라 증명력이 약해요.`, '',
  '| 기법 | 건수 | 거래일 | 거래당 평균(비용 뺀 뒤) | 이긴 비율 | 코스피 대비 | 무작위 시간 | 무작위 대비 | t(수익) | t(무작위 대비) |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...['open_close','orb5','orb15','orb30','gap_go','gap_dn_rev','vwap_reclaim','vwap_pull','pdh_break','vol_surge','late_mom'].map((k) => { const s = stat(`A|${k}`); return s ? `| ${A[k]} | ${s.n} | ${s.days} | ${pc(s.mean)} | ${pc(s.hit)} | ${pc(s.ex)} | ${pc(s.rnd)} | ${pc(s.diff)} | ${f1(s.tRet)} | ${f1(s.tDiff)} |` : `| ${A[k]} | 0 | | | | | | | | |`; }), '',
  `## B. 1~3일 스윙 (일봉 ${cal[261]}~${cal[T - 5]}, 상장폐지 포함, ${UNIV === 'all' ? '전 종목(거래대금 기준 위 참고)' : '그날 거래대금 상위 300종목'})`, '',
  '돌파 기법은 다음 날 고가가 기준선을 넘을 때 그 가격(갭이면 시가)에 사요. 0일 = 다음 날 시가에 팔기(종가 매수만), 1~3일 = 그 날 종가에 팔기. \'기준 대비\'는 같은 날 아무 종목이나 같은 방식(시가 또는 종가)으로 산 경우와의 차이예요.', '',
  '| 기법 | 보유 | 2023 전 건수 | 2023 전 평균 | 2023 전 기준 대비 | 2023~ 건수 | 2023~ 평균 | 2023~ 이긴 비율 | 2023~ 코스피 대비 | 2023~ 기준 대비 | t(기준 대비, 2023~) |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...[]]; const mdB = [
  ...Object.keys(B).flatMap((k) => HOLDS.map((h) => { const a = swingRow(k, h, 'pre'), b = swingRow(k, h, 'post'); if (!a && !b) return null; return `| ${B[k]} | ${h === 0 ? '다음 날 시가' : `${h}일`} | ${a?.n ?? 0} | ${pc(a?.mean)} | ${k.startsWith('base') ? '-' : pc(a?.vsBase)} | ${b?.n ?? 0} | ${pc(b?.mean)} | ${pc(b?.hit)} | ${pc(b?.ex)} | ${k.startsWith('base') ? '-' : pc(b?.vsBase)} | ${k.startsWith('base') ? '-' : f1(b?.tVsBase)} |`; }).filter(Boolean)), '',
  '## C. 종가 베팅 다시 확인 (종가 매수 → 다음 날 시가 매도)', '',
  '고가 근처(고가의 98% 이상) 마감, 거래량 20일 평균의 2배 이상은 같고, 그날 상승률 기준만 바꿨어요. 상한가(+29% 이상)는 종가에 사기 어려워 기본에서 뺐어요.', '',
  '| 그날 상승률 | 2023 전 건수 | 2023 전 평균 | 2023 전 기준 대비 | 2023~ 건수 | 2023~ 평균 | 이긴 비율 | 기준 대비 | t(기준 대비) |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...Object.entries({ cb3: '+3~29%', cb5: '+5~29%', cb7: '+7~29%', cb10: '+10~29%', cb5all: '+5% 이상(상한가 포함)' }).map(([k, lab]) => { const a = cbRow(k, 'pre'), b = cbRow(k, 'post'); return `| ${lab} | ${a?.n ?? 0} | ${pc(a?.mean)} | ${pc(a?.vsBase)} | ${b?.n ?? 0} | ${pc(b?.mean)} | ${pc(b?.hit)} | ${pc(b?.vsBase)} | ${f1(b?.tVsBase)} |`; }), '',
  '연도별(+5~29%): ' + Object.keys(cbYear).sort().map((y) => `${y} ${pc(mean(cbYear[y]))}(${cbYear[y].length}건)`).join(', '), '',
  '### 9거래일 대회 (매일 저녁 최대 5종목 20%씩, 다음 날 아침 시가에 전부 팔기, 빈 칸은 현금)', '',
  '| 방식 | 기간 | 대회 수 | 9일 평균 | -5% 넘게 잃은 대회 | 최악 | 최고 | 연 환산(이어 붙임) | 최대 낙폭 | t |',
  '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...[['종가 베팅 +5~29%', cbContest], ['무작위 5종목 종가→시가', rndContest], ['코스피 보유', kospiContest]].flatMap(([lab, c]) => ['pre', 'post'].map((p) => `| ${lab} | ${p === 'pre' ? '2017~2022' : '2023~'} | ${c[p].n} | ${pc(c[p].mean)} | ${pc(c[p].lose5)} | ${pc(c[p].worst)} | ${pc(c[p].best)} | ${pc(c[p].cagr)} | ${pc(c[p].dd)} | ${f1(c[p].t)} |`)), '',
  `종가 베팅 종목이 하나라도 있는 날은 전체의 ${pc(cbContest.active)}예요.`, ''];
md.push(...mdB);
md.splice(md.indexOf(`## B. 1~3일 스윙 (일봉 ${cal[261]}~${cal[T - 5]}, 상장폐지 포함, ${UNIV === 'all' ? '전 종목(거래대금 기준 위 참고)' : '그날 거래대금 상위 300종목'})`), 0,
  '### 5분봉으로 마감 25분 전에 판단한 종가 베팅 (다음 날 첫 봉 시가에 매도)', `야후 5분봉 시각(가장 흔한 것): 첫 봉 ${Object.entries(firstHHMM).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, v]) => `${k}(${v})`).join(', ')}, 마지막 봉 ${Object.entries(lastHHMM).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, v]) => `${k}(${v})`).join(', ')}, 하루 봉 수 ${Object.entries(barsPerDay).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, v]) => `${k}개(${v})`).join(', ')}. 시각이 밀려 있어도 신호는 첫 봉부터 센 순서로 판단해요.`, '', '',
  '| 방식 | 건수 | 거래일 | 거래당 평균 | 이긴 비율 | 코스피 대비 | t(수익) |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...['ovn_all', 'cb1515', 'cb1515_at1515'].map((k) => { const s = stat(`A|${k}`); return s ? `| ${A[k]} | ${s.n} | ${s.days} | ${pc(s.mean)} | ${pc(s.hit)} | ${pc(s.ex)} | ${f1(s.tRet)} |` : `| ${A[k]} | 0 | | | | | |`; }), '');
await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, 'daytrade.md'), md.join('\n') + '\n');
const dump = {}; for (const k of Object.keys(accs)) { const p = k.split('|'); dump[k] = p[0] === 'B' ? swingRow(p[1], +p[2], p[3]) : p[0] === 'C' ? cbRow(p[1], p[2]) : stat(k); }
dump.contest = { cbContest, rndContest, kospiContest, cbYear: Object.fromEntries(Object.entries(cbYear).map(([y, x]) => [y, { n: x.length, mean: mean(x) }])) };
await writeFile(join(OUT, 'daytrade.json'), JSON.stringify({ method: 'gnm-hackathon-daytrade-v1', partA, stats: dump }));
console.log(md.join('\n'));
log('done');
