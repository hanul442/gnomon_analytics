// 랩실 계산 엔진이 전략 조사 백테스트(scripts/hackathon-strategies.mjs)와 같은 숫자를 내는지 확인해요.
//   node --experimental-strip-types scripts/validate.ts <데이터 폴더> <strategies.json> <결과.md>
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Market, loadYears, type Meta } from '../src/engine/data.ts';
import { CURRENT_RULE, type Config } from '../src/engine/engine.ts';
import { batch, SPLIT } from '../src/engine/stats.ts';

const [dir = 'public/data', ref = '', out = ''] = process.argv.slice(2);
const meta: Meta = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'));
const m = new Market(meta);
await loadYears(m, meta.chunks.map((c) => c.year), async (f) => { const b = await readFile(join(dir, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; });
let table: { key: string; train: { meanRet: number; n: number }; test: { meanRet: number; n: number } }[] = [];
try { table = JSON.parse(await readFile(ref, 'utf8')).table; } catch { /* no reference */ }
const cases: { key: string; label: string; c: Config }[] = [
  { key: 'trendflow100~risk2', label: '지금 규칙(추세+외국인, 상위 100, 9일, 손절 7%, 60일선, 위험 2%)', c: CURRENT_RULE },
  { key: 'trend2', label: '추세(상위 300, 9일, 손절 10%, 60일선, 급등주 제외, 위험 1%)', c: { ...CURRENT_RULE, universe: 300, filters: ['noSpike'], stop: 0.1, risk: 0.01 } },
  { key: 'harami', label: '양봉 잉태형(거래량 순)', c: { ...CURRENT_RULE, rank: 'volume', universe: 300, signals: ['harami'], filters: ['noSpike'], regime: true, hold: 9, stop: 0.1, risk: 0.01 } },
];
const pc = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(2)}%` : '-');
const lines = ['# 랩실 엔진 검증', '', `데이터: ${meta.built}, 종목 ${meta.symbols.length}, 수급 ${meta.flowCount}, 공시 ${meta.eventCount}`, '', '| 조건 | 구간 | 랩실 대회 수 | 랩실 평균 | 조사 대회 수 | 조사 평균 | 차이 |', '| --- | --- | ---: | ---: | ---: | ---: | ---: |'];
for (const k of cases) {
  const t0 = Date.now();
  const b = batch(m, k.c, 0, 99999999, { rivals: true });
  const r = table.find((x) => x.key === k.key);
  for (const [name, mine, theirs] of [['2023 전', b.mine.pre, r?.train], ['2023~', b.mine.post, r?.test]] as const) {
    lines.push(`| ${k.label} | ${name} | ${mine.n} | ${pc(mine.meanRet)} | ${theirs?.n ?? '-'} | ${pc(theirs?.meanRet ?? NaN)} | ${theirs ? pc(mine.meanRet - theirs.meanRet) : '-'} |`);
  }
  lines.push(`| ↳ 1등 확률(무작위 9팀) | 2023~ | | ${pc(b.mine.post.first)} | | | |`);
  console.error(k.key, ((Date.now() - t0) / 1000).toFixed(1) + 's', pc(b.mine.post.meanRet), 'ref', pc(r?.test.meanRet ?? NaN));
}
lines.push('', `기준일 ${SPLIT}: 이전은 고른 구간, 이후는 시험 구간. 무작위 상대 팀 순서가 달라서 1등 확률은 조사와 조금 달라요.`);
if (out) await writeFile(out, lines.join('\n') + '\n'); else console.log(lines.join('\n'));
