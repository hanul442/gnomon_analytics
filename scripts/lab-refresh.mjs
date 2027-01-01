// 랩실 매일 갱신: 10년 가격 캐시(.cache/eval)에 최근 봉만 덧붙여요. 코스피·코스닥 지수와, 지금 상장된 모든 종목(최근 거래대금 순)의
// 일봉(최근 30개)과 외국인·기관 수급(최근 60일, 수급 파일이 있는 종목만)을 네이버에서 받아 합쳐요. 캐시에 없던 새 상장 종목은 처음부터 받아요. 겹치는 날 종가가 1% 넘게 다르면(액면분할·병합으로
// 과거 가격이 바뀐 것) 그 종목은 10년치를 다시 받아요. 규칙만, AI·API 키 없음.
// 2026-08 뒤의 일봉은 야후 정규장(KRX) 봉으로 바꿔요(scripts/lab-krx.mjs). 네이버 일봉엔 넥스트레이드 애프터마켓 값이 섞여서예요.
// 처음 한 번은 2026-08부터 다 바꾸고(종목별로 krx-fix.json에 적어 둠), 그 뒤로는 새로 받은 봉만 바꿔요.
//
//   node scripts/lab-refresh.mjs [cacheDir] [topN]

import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { KRX_FROM, fixBars, yahooDaily } from './lab-krx.mjs';

const DIR = process.argv[2] ?? '.cache/eval';
const TOP = Number(process.argv[3] ?? 5000);
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; GnomonAnalytics/1.0; +https://hanul442.github.io/gnomon_analytics/)' };

async function chart(symbol, count) {
  const r = await fetch(`https://fchart.stock.naver.com/sise.nhn?symbol=${symbol}&timeframe=day&count=${count}&requestType=0`, { headers: UA, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`chart ${symbol} ${r.status}`);
  const body = new TextDecoder('euc-kr').decode(await r.arrayBuffer());
  const bars = [];
  for (const m of body.matchAll(/item data="(\d{8})\|([^"]*)"/g)) {
    const [o, h, l, c, v] = m[2].split('|').map(Number);
    if (c > 0) bars.push([Number(m[1]), o || c, h || c, l || c, c, v || 0]);
  }
  return bars;
}
async function flowsPage(symbol) {
  const r = await fetch(`https://m.stock.naver.com/api/stock/${symbol}/trend?pageSize=60`, { headers: { ...UA, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) return [];
  const rows = await r.json();
  const num = (s) => Number(String(s).replace(/[,+%]/g, '')) || 0;
  return Array.isArray(rows) ? rows.map((x) => [Number(x.bizdate), num(x.foreignerPureBuyQuant), num(x.organPureBuyQuant), num(x.foreignerHoldRatio)]) : [];
}
async function pool(items, n, f) {
  let k = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (k < items.length) { const x = items[k++]; try { await f(x); } catch (e) { console.error(String(e).slice(0, 160)); } } }));
}
const merge = (old, add) => { const m = new Map(old.map((b) => [b[0], b])); for (const b of add) m.set(b[0], b); return [...m.values()].sort((a, b) => a[0] - b[0]); };

// 지수
let recentDays = [];
for (const ix of ['KOSPI', 'KOSDAQ']) {
  const p = join(DIR, `${ix}.json`);
  const old = JSON.parse(await readFile(p, 'utf8'));
  const add = await chart(ix, 30);
  await writeFile(p, JSON.stringify(merge(old, add)));
  if (ix === 'KOSPI') recentDays = add.map((b) => b[0]);
  console.error(ix, old.at(-1)?.[0], '->', add.at(-1)?.[0]);
}

// 최근 20일 거래대금 상위 종목
const files = (await readdir(join(DIR, 'prices'))).filter((f) => f.endsWith('.json'));
const rank = [];
for (const f of files) {
  const bars = JSON.parse(await readFile(join(DIR, 'prices', f), 'utf8'));
  if (bars.length < 20) continue;
  const tail = bars.slice(-20);
  rank.push([f.slice(0, -5), tail.reduce((a, b) => a + b[4] * b[5], 0) / 20, bars.at(-1)[0]]);
}
const lastDay = Math.max(...rank.map((x) => x[2]));
// 지금 상장된 종목(KIND 목록, 없으면 저장소의 종목표): 캐시가 오래됐거나 없어도 받아요
const listed = new Set();
let nonStock = {};
try { const ex = JSON.parse(await readFile(join(DIR, 'meta-extra.json'), 'utf8')); nonStock = ex.nonStock ?? {}; for (const [k, v] of Object.entries(ex.market ?? {})) if ((v === 'KOSPI' || v === 'KOSDAQ') && ex.listed?.[k]) listed.add(k); } catch { /* none */ }
if (!listed.size) try { for (const r of JSON.parse(await readFile('data/universe/stocks.json', 'utf8'))) listed.add(r.symbol); } catch { /* none */ }
const recent = rank.filter((x) => !nonStock[x[0]] && (x[2] >= lastDay - 100 || listed.has(x[0]))).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
const known = new Set(rank.map((x) => x[0]));
const pick = [...recent, ...[...listed].filter((x) => !known.has(x) && /^\d{5}[0-9A-Z]$/.test(x))].slice(0, TOP);
let refetched = 0, updated = 0, flowsUpdated = 0, krxBars = 0, yFail = 0, lastNaver = 0;
let market = {};
try { market = JSON.parse(await readFile(join(DIR, 'meta-extra.json'), 'utf8')).market ?? {}; } catch { /* 시장 모르면 .KS·.KQ 둘 다 시도 */ }
const krxDone = new Set();
try { const k = JSON.parse(await readFile(join(DIR, 'krx-fix.json'), 'utf8')); if (k.from === KRX_FROM) for (const x of k.symbols ?? []) krxDone.add(x); } catch { /* 처음 */ }
const today = recentDays.at(-1) ?? 0;
await pool(pick, 8, async (sym) => {
  const p = join(DIR, 'prices', `${sym}.json`);
  let old = [];
  try { old = JSON.parse(await readFile(p, 'utf8')); } catch { /* 새로 상장된 종목 */ }
  // 캐시가 오래돼서 최근 30개 봉으로 이어지지 않으면 10년치를 다시 받아요
  const gap = !old.length || old.at(-1)[0] < (recentDays[5] ?? 0);
  let add = await chart(sym, gap ? 2700 : 30);
  // 정규장 봉: 처음이거나 10년치를 새로 받으면 2026-08부터, 아니면 새로 받은 봉 날짜부터
  const done = krxDone.has(sym);
  let yFrom = !done || gap ? KRX_FROM : Math.max(KRX_FROM, add[0]?.[0] ?? KRX_FROM);
  let y = await yahooDaily(sym, yFrom, market[sym]);
  if (!y) yFail++;
  let fx = fixBars(add, y); add = fx.bars; krxBars += fx.changed;
  if (!done && !gap) { fx = fixBars(old, y); old = fx.bars; krxBars += fx.changed; }
  // 캐시의 마지막 날은 장 중에 받은 값일 수 있어서 비교에서 빼요
  const byDay = new Map(old.slice(0, -1).map((b) => [b[0], b[4]]));
  const off = add.some((b) => byDay.has(b[0]) && Math.abs(b[4] / byDay.get(b[0]) - 1) > 0.01);
  if (gap) { if (!add.length) return; refetched++; await writeFile(p, JSON.stringify(add)); } else if (off) {
    if (yFrom > KRX_FROM) { yFrom = KRX_FROM; y = await yahooDaily(sym, KRX_FROM, market[sym]); }
    fx = fixBars(await chart(sym, 2700), y); add = fx.bars; krxBars += fx.changed; refetched++; await writeFile(p, JSON.stringify(add));
  } else { await writeFile(p, JSON.stringify(merge(old, add))); }
  if (y && (done || yFrom === KRX_FROM)) krxDone.add(sym);
  if (add.at(-1)?.[0] === today && !y?.[today]) lastNaver++; // 오늘 봉을 야후에서 못 받아 네이버 값 그대로
  updated++;
  const fp = join(DIR, 'flows', `${sym}.json`);
  let fl = null;
  try { fl = JSON.parse(await readFile(fp, 'utf8')); } catch { /* 수급 자료가 없던 종목은 그대로 */ }
  if (fl) { await writeFile(fp, JSON.stringify(merge(fl, await flowsPage(sym)))); flowsUpdated++; }
});
await writeFile(join(DIR, 'krx-fix.json'), JSON.stringify({ from: KRX_FROM, at: new Date().toISOString(), symbols: [...krxDone].sort() }));
console.error(`krx: bars replaced ${krxBars}, yahoo missing ${yFail}/${pick.length}, today (${today}) left as Naver ${lastNaver}, fixed stocks ${krxDone.size}`);
console.error(`prices ${updated}/${pick.length} (full refetch ${refetched}), flows ${flowsUpdated}`);
