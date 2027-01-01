// 밤마다 자동 조합 찾기: 무작위 전략 수천~수만 개를 10년치로 돌려 2023 전·후 둘 다 좋은 순으로 남겨요.
//   SEARCH_N=10000 SEARCH_MINUTES=150 node --experimental-strip-types scripts/search.ts <데이터 폴더> <결과.json>
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Market, loadYears, type Meta } from '../src/engine/data.ts';
import { CURRENT_RULE } from '../src/engine/engine.ts';
import { judge, luckLine, nullSample, rng, sample, type Found } from '../src/engine/search.ts';
import { SPLIT } from '../src/engine/stats.ts';

const [dir = 'public/data', out = 'search.json'] = process.argv.slice(2);
const N = Number(process.env.SEARCH_N ?? 10000), MIN = Number(process.env.SEARCH_MINUTES ?? 150), SEED = Number(process.env.SEARCH_SEED ?? Date.now() % 1e9);
const meta: Meta = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'));
const m = new Market(meta);
await loadYears(m, meta.chunks.map((c) => c.year), async (f) => { const b = await readFile(join(dir, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; });
const t0 = Date.now(), r = rng(SEED);
const nulls: number[] = [];
for (let i = 0; i < 200; i++) nulls.push(judge(m, nullSample(r)).score);
const seen = new Set<string>(); let top: Found[] = []; let n = 0;
while (n < N && Date.now() - t0 < MIN * 60e3) {
  const c = sample(r), key = JSON.stringify(c);
  n++;
  if (seen.has(key)) continue; seen.add(key);
  const f = judge(m, c);
  if (f.score > -1) { top.push(f); if (top.length > 400) { top.sort((a, b) => b.score - a.score); top = top.slice(0, 200); } }
  if (n % 500 === 0) console.log(`${n} 개 · ${((Date.now() - t0) / 60e3).toFixed(1)}분 · 최고 ${(top.reduce((a, x) => Math.max(a, x.score), -1) * 100).toFixed(2)}%`);
}
top.sort((a, b) => b.score - a.score);
// 거의 같은 조합은 하나만(범위·줄세우기·거르기·신호·파는 방식 모양이 같으면 같은 것으로)
const shape = (f: Found) => JSON.stringify([f.c.range.top, f.c.range.market, f.c.rank.map((x) => x.k + x.n), f.c.filters.map((x) => x.k + x.op).sort(), f.c.signals.map((x) => x.k), f.c.exit ?? 'fixed', f.c.regime.on]);
const shapes = new Set<string>(), keep: Found[] = [];
for (const f of top) { const s = shape(f); if (shapes.has(s)) continue; shapes.add(s); keep.push(f); if (keep.length >= 40) break; }
const final = keep.map((f) => ({ ...judge(m, f.c, true) }));
final.sort((a, b) => b.score - a.score);
const luck = luckLine(nulls, n);
const [lo, hi] = m.span();
const res = { built: new Date().toISOString(), n, seed: SEED, seconds: Math.round((Date.now() - t0) / 1000), period: [meta.cal[m.warm() + 9] ?? meta.cal[lo], meta.cal[hi]], split: SPLIT, luck, base: CURRENT_RULE.window,
  top: final.map((f, i) => ({ key: String(i), c: f.c, a: f.a, b: f.b, all: f.all, score: f.score, loss5: f.loss5, trades: f.trades, n: f.n, first: f.first })) };
await mkdir(dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(res));
console.log(`끝: ${n}개, ${res.seconds}초, 운 선 ${(luck * 100).toFixed(2)}%, 1등 ${(final[0]?.score * 100).toFixed(2)}%`);
