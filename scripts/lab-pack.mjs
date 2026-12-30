// Data pack for the strategy lab (lab/), version 2: raw daily bars for every listed stock, one gzip file per year.
// The browser works out every indicator itself, so the lab can offer any period or threshold the user types.
// Each year file holds every stock with at least one bar that year: open/high/low/close, volume, foreign and
// institution net buying (where the cache has it), filing flags, and how many bars each stock had before the year.
// meta.json adds the calendar, the KOSPI/KOSDAQ index, names, market, sector, approximate shares and
// administrative-issue dates (from scripts/lab-meta-fetch.mjs, today's lists only). Rules only, no AI, no API keys.
//
//   node --max-old-space-size=6000 scripts/lab-pack.mjs [cacheDir] [outDir]

import { readFile, readdir, writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const CACHE = process.argv[2] ?? '.cache/eval';
const OUT = process.argv[3] ?? 'lab/public/data';
const MISSING = -2147483648;
const t0 = Date.now();
const log = (...a) => console.error(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

const kospi = JSON.parse(await readFile(join(CACHE, 'KOSPI.json'), 'utf8'));
const cal = kospi.map((b) => b[0]);
const T = cal.length;
const at = new Map(cal.map((d, i) => [d, i]));
let KD = []; try { KD = JSON.parse(await readFile(join(CACHE, 'KOSDAQ.json'), 'utf8')); } catch { /* none */ }
const qo = new Array(T).fill(0), qc = new Array(T).fill(0);
for (const b of KD) { const i = at.get(b[0]); if (i !== undefined) { qo[i] = b[1]; qc[i] = b[4]; } }

// 오늘 목록(scripts/lab-meta-fetch.mjs). ETF·ETN, 우선주, 코넥스는 빼요(전략 조사도 코스피·코스닥 보통주만 썼어요).
let extra = {};
try { extra = JSON.parse(await readFile(join(CACHE, 'meta-extra.json'), 'utf8')); } catch { /* none */ }
const knownCommon = new Set(Object.keys(extra.listed ?? {}));
try { for (const r of JSON.parse(await readFile('data/universe/stocks.json', 'utf8'))) knownCommon.add(r.symbol); } catch { /* none */ }
// 보통주 코드는 끝자리가 0이에요(우선주는 5·7·9·K 등)
const skip = (sym) => !!extra.nonStock?.[sym] || extra.market?.[sym] === 'KONEX' || !sym.endsWith('0');
void knownCommon;
const files = (await readdir(join(CACHE, 'prices'))).filter((f) => f.endsWith('.json') && !skip(f.slice(0, -5))).sort();
const stocks = [];
for (const f of files) {
  let raw; try { raw = JSON.parse(await readFile(join(CACHE, 'prices', f), 'utf8')); } catch { continue; }
  if (!Array.isArray(raw) || !raw.length) continue;
  const O = new Int32Array(T), H = new Int32Array(T), L = new Int32Array(T), C = new Int32Array(T), V = new Uint32Array(T);
  let last = -1, first = T;
  for (const b of raw) {
    const i = at.get(b[0]); if (i === undefined || !(b[4] > 0)) continue;
    const c = Math.round(b[4]);
    O[i] = Math.round(b[1]) || c; H[i] = Math.round(b[2]) || c; L[i] = Math.round(b[3]) || c; C[i] = c;
    V[i] = Math.min(4294967295, Math.max(0, Math.round(b[5] || 0)));
    if (i > last) last = i; if (i < first) first = i;
  }
  if (last < 0) continue;
  stocks.push({ sym: f.slice(0, -5), O, H, L, C, V, last, first });
}
const bySym = new Map(stocks.map((s, i) => [s.sym, i]));
log('stocks', stocks.length, 'sessions', T, cal[0], cal[T - 1]);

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
      s.fn = new Int32Array(T).fill(MISSING); s.inn = new Int32Array(T).fill(MISSING);
      for (const r of rows) { const i = at.get(r[0]); if (i === undefined) continue; if (Number.isFinite(r[1])) s.fn[i] = Math.round(r[1]); if (Number.isFinite(r[2])) s.inn[i] = Math.round(r[2]); }
      flowCount++;
    } else {
      s.ev = new Uint8Array(T);
      for (const [d, k] of rows) {
        let i = at.get(d); if (i === undefined) { i = cal.findIndex((x) => x > d); if (i < 0) continue; } // a filing on a holiday counts for the next session
        if (k === 'earnings') s.ev[i] |= 1; else if (k === 'buyback' || k === 'contract') s.ev[i] |= 2;
      }
      eventCount++;
    }
  }
}
log('flows', flowCount, 'filings', eventCount);

// ---------- per stock extras from today's lists (approximate for the past)
let names = {};
try { names = JSON.parse(await readFile(join(CACHE, 'names.json'), 'utf8')); } catch { /* none */ }
const market = {};
try { for (const r of JSON.parse(await readFile('data/universe/stocks.json', 'utf8'))) { if (!names[r.symbol]) names[r.symbol] = r.name; market[r.symbol] = r.market; } } catch { /* none */ }
for (const [k, v] of Object.entries(extra.market ?? {})) market[k] = v;
for (const [k, v] of Object.entries(extra.names ?? {})) if (!names[k]) names[k] = v;

await mkdir(OUT, { recursive: true });
for (const f of await readdir(OUT)) if (/^y\d{4}\.bin\.gz$/.test(f)) await rm(join(OUT, f)); // version 1 files
const years = [...new Set(cal.map((d) => Math.floor(d / 10000)))];
const chunks = [];
for (const y of years) {
  let a = -1, b = -1;
  for (let t = 0; t < T; t++) if (Math.floor(cal[t] / 10000) === y) { if (a < 0) a = t; b = t; }
  const list = [];
  for (let si = 0; si < stocks.length; si++) { const s = stocks[si]; if (s.first > b || s.last < a) continue; let any = false; for (let t = a; t <= b && !any; t++) any = s.C[t] > 0; if (any) list.push(si); }
  const flowList = list.filter((si) => stocks[si].fn);
  const nD = b - a + 1, nS = list.length, N = nS * nD, NF = flowList.length * nD;
  const F = {
    n0: new Int32Array(nS), last: new Int32Array(nS), dC: new Int32Array(N), dO: new Int32Array(N), dH: new Int32Array(N), dL: new Int32Array(N), V: new Uint32Array(N),
    FN: new Int32Array(NF), IN: new Int32Array(NF), ev: new Uint8Array(N),
  };
  list.forEach((si, i) => {
    const s = stocks[si];
    let n0 = 0; for (let t = 0; t < a; t++) if (s.C[t] > 0) n0++;
    F.n0[i] = n0; F.last[i] = s.last;
    let prev = 0;
    for (let d = 0; d < nD; d++) {
      const t = a + d, k = i * nD + d, c = s.C[t];
      F.dC[k] = c - prev; prev = c; // a missing bar is stored as close 0
      if (c > 0) { F.dO[k] = s.O[t] - c; F.dH[k] = s.H[t] - c; F.dL[k] = s.L[t] - c; F.V[k] = s.V[t]; }
      if (s.ev) F.ev[k] = s.ev[t];
    }
  });
  flowList.forEach((si, j) => { const s = stocks[si]; for (let d = 0; d < nD; d++) { F.FN[j * nD + d] = s.fn[a + d]; F.IN[j * nD + d] = s.inn[a + d]; } });
  const head = Buffer.from(JSON.stringify({ v: 2, year: y, t0: a, nDays: nD, nStocks: nS, ids: list, flowIds: flowList, fields: Object.entries(F).map(([name, arr]) => ({ name, type: arr.constructor.name, length: arr.length })) }));
  const pad = (4 - ((4 + head.length) % 4)) % 4;
  const parts = [Buffer.from(Uint32Array.of(head.length).buffer), head, Buffer.alloc(pad)];
  for (const arr of Object.values(F)) parts.push(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength));
  const raw = Buffer.concat(parts), gz = gzipSync(raw, { level: 9 });
  const file = `v2-${y}.bin.gz`;
  await writeFile(join(OUT, file), gz);
  chunks.push({ year: y, file, t0: a, nDays: nD, nStocks: nS, bytes: gz.length, rawBytes: raw.length });
  log('year', y, 'stocks', nS, 'flows', flowList.length, 'days', nD, (gz.length / 1e6).toFixed(1), 'MB');
}

const unescape = (x) => String(x).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const symbols = stocks.map((s) => s.sym);
const sectorNames = [...new Set(symbols.map((x) => extra.sector?.[x]).filter(Boolean))].sort();
const sectorIdx = new Map(sectorNames.map((x, i) => [x, i]));
// 장 중에 만들면 오늘 봉은 아직 끝나지 않은 값이에요. 화면이 그날을 '장 마감'으로 쓰지 않게 표시해 둬요.
const kst = new Date(Date.now() + 9 * 3600_000);
const todayKst = kst.getUTCFullYear() * 10000 + (kst.getUTCMonth() + 1) * 100 + kst.getUTCDate();
const partial = cal[T - 1] === todayKst && kst.getUTCHours() * 60 + kst.getUTCMinutes() < 16 * 60;
const meta = {
  v: 2, partial, built: new Date().toISOString(), method: 'scripts/lab-pack.mjs v2 (raw bars; indicators are computed in the browser)',
  cal, ko: kospi.map((b) => b[1]), kc: kospi.map((b) => b[4]), qo, qc, flowCount, eventCount, flowsFrom: 20200301,
  extraAsOf: extra.asOf ?? null,
  symbols, names: symbols.map((x) => unescape(names[x] ?? x)),
  market: symbols.map((x) => (market[x] === 'KOSPI' ? 1 : market[x] === 'KOSDAQ' ? 2 : 0)),
  sectors: sectorNames, sector: symbols.map((x) => (extra.sector?.[x] ? sectorIdx.get(extra.sector[x]) : -1)),
  shares: symbols.map((x) => extra.shares?.[x] ?? 0),
  admin: symbols.map((x) => extra.admin?.[x] ?? 0),
  chunks,
};
await writeFile(join(OUT, 'meta.json'), JSON.stringify(meta));
{ // 마지막 해에 거래된 종목을 시장별로 세어 봐요(시장 모름 = 상장폐지·우선주 등)
  const last = chunks.at(-1), cnt = [0, 0, 0], unk = [];
  const lastIds = new Set(); for (let si = 0; si < stocks.length; si++) if (stocks[si].last >= T - 5) lastIds.add(si);
  for (const si of lastIds) { const mk = meta.market[si]; cnt[mk]++; if (!mk && unk.length < 25) unk.push(`${symbols[si]} ${meta.names[si]}`); }
  log('trading in the last week by market (unknown, KOSPI, KOSDAQ):', cnt.join(' / '), '· unknown e.g.', unk.join(', '), '· last chunk stocks', last?.nStocks);
}
log('done', chunks.length, 'files', (chunks.reduce((x, c) => x + c.bytes, 0) / 1e6).toFixed(1), 'MB');
