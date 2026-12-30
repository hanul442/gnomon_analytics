// 랩실 매일 갱신: 10년 가격 캐시(.cache/eval)에 최근 봉만 덧붙여요. 코스피·코스닥 지수와, 최근 20일 거래대금 상위 종목의
// 일봉(최근 30개)과 외국인·기관 수급(최근 60일)을 네이버에서 받아 합쳐요. 겹치는 날 종가가 1% 넘게 다르면(액면분할·병합으로
// 과거 가격이 바뀐 것) 그 종목은 10년치를 다시 받아요. 규칙만, AI·API 키 없음.
//
//   node scripts/lab-refresh.mjs [cacheDir] [topN]

import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const DIR = process.argv[2] ?? '.cache/eval';
const TOP = Number(process.argv[3] ?? 600);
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
const pick = rank.filter((x) => x[2] >= lastDay - 100).sort((a, b) => b[1] - a[1]).slice(0, TOP).map((x) => x[0]);
let refetched = 0, updated = 0, flowsUpdated = 0;
await pool(pick, 8, async (sym) => {
  const p = join(DIR, 'prices', `${sym}.json`);
  const old = JSON.parse(await readFile(p, 'utf8'));
  // 캐시가 오래돼서 최근 30개 봉으로 이어지지 않으면 10년치를 다시 받아요
  const gap = !old.length || old.at(-1)[0] < (recentDays[5] ?? 0);
  let add = await chart(sym, gap ? 2700 : 30);
  if (gap) { await writeFile(p, JSON.stringify(add)); refetched++; updated++; return; }
  // 캐시의 마지막 날은 장 중에 받은 값일 수 있어서 비교에서 빼요
  const byDay = new Map(old.slice(0, -1).map((b) => [b[0], b[4]]));
  const off = add.some((b) => byDay.has(b[0]) && Math.abs(b[4] / byDay.get(b[0]) - 1) > 0.01);
  if (gap) { refetched++; await writeFile(p, JSON.stringify(add)); } else if (off) { add = await chart(sym, 2700); refetched++; await writeFile(p, JSON.stringify(add)); } else { await writeFile(p, JSON.stringify(merge(old, add))); }
  updated++;
  const fp = join(DIR, 'flows', `${sym}.json`);
  let fl = null;
  try { fl = JSON.parse(await readFile(fp, 'utf8')); } catch { /* 수급 자료가 없던 종목은 그대로 */ }
  if (fl) { await writeFile(fp, JSON.stringify(merge(fl, await flowsPage(sym)))); flowsUpdated++; }
});
console.error(`prices ${updated}/${pick.length} (full refetch ${refetched}), flows ${flowsUpdated}`);
