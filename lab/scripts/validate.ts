// 랩실 계산 엔진이 전략 조사 백테스트(scripts/hackathon-strategies.mjs)와 같은 숫자를 내는지 확인해요.
//   node --experimental-strip-types scripts/validate.ts <데이터 폴더> <strategies.json> <결과.md>
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Market, loadYears, type Meta } from '../src/engine/data.ts';
import { CURRENT_RANGE, CURRENT_RULE, PRESETS, type Config } from '../src/engine/engine.ts';
const P = (id: string) => PRESETS.find((x) => x.id === id)!.config;
import { batch, continuous, SPLIT } from '../src/engine/stats.ts';
import { SIG_BY } from '../src/engine/signals.ts';

const [dir = 'public/data', ref = '', out = '', ref2 = ''] = process.argv.slice(2);
const meta: Meta = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'));
const m = new Market(meta);
await loadYears(m, meta.chunks.map((c) => c.year), async (f) => { const b = await readFile(join(dir, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; });
let table: { key: string; train: { meanRet: number; n: number }; test: { meanRet: number; n: number } }[] = [];
try { table = JSON.parse(await readFile(ref, 'utf8')).table; } catch { /* no reference */ }
let table2: typeof table = [];
try { table2 = JSON.parse(await readFile(ref2, 'utf8')).table; } catch { /* no reference */ }
const cases: { key: string; label: string; c: Config; t2?: boolean }[] = [
  { key: 'trendflow100~risk2', label: '지금 규칙(추세+외국인, 상위 100, 9일, 손절 7%, 60일선, 위험 2%)', c: CURRENT_RULE },
  { key: 'trend2', label: '추세(상위 300, 9일, 손절 10%, 60일선, 급등주 제외, 위험 1%)', c: { ...CURRENT_RULE, range: { ...CURRENT_RANGE, top: 300 }, filters: [{ k: 'spike', n: 20, op: 'lt', v: 15 }], stop: 0.1, risk: 0.01 } },
  { key: 'harami', label: '양봉 잉태형(거래량 순)', c: { ...CURRENT_RULE, range: { ...CURRENT_RANGE, top: 300 }, rank: [{ k: 'vr', n: 20, desc: true, w: 1 }], signals: [{ k: 'harami', p: SIG_BY.harami.params.map((x) => x.def) }], filters: [{ k: 'spike', n: 20, op: 'lt', v: 15 }], hold: 9, stop: 0.1, risk: 0.01 } },
  // 전 종목(10억+) 조사(setups/all-041)와 견주기: 랩실 미리 넣은 전략들
  { key: 'trendflow100~risk2', label: '[전 종목 상위 100] 추세+외국인(5일, 손절 7%, 위험 2%)', c: P('trendAll'), t2: true },
  { key: 'st690~risk2', label: '[전 종목] 횡보 40일 ±5% 박스 안+60일선 위(9일, 손절 5%, 위험 2%)', c: P('boxIn'), t2: true },
  { key: 'st1041~risk2', label: '[전 종목] 눌림 +10% 뒤 -3~8% 양봉+외국인·120일선·20일선 상승(9일, 손절 10%, 위험 2%)', c: P('pull'), t2: true },
];
const pc = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(2)}%` : '-');
const lines = ['# 랩실 엔진 검증', '', `데이터: ${meta.built}, 종목 ${meta.symbols.length}, 수급 ${meta.flowCount}, 공시 ${meta.eventCount}`, '', '| 조건 | 구간 | 랩실 대회 수 | 랩실 평균 | 조사 대회 수 | 조사 평균 | 차이 |', '| --- | --- | ---: | ---: | ---: | ---: | ---: |'];
for (const k of cases) {
  const t0 = Date.now();
  const b = batch(m, k.c, { rivals: true });
  const r = (k.t2 ? table2 : table).find((x) => x.key === k.key);
  for (const [name, mine, theirs] of [['2023 전', b.mine.pre, r?.train], ['2023~', b.mine.post, r?.test]] as const) {
    lines.push(`| ${k.label} | ${name} | ${mine.n} | ${pc(mine.meanRet)} | ${theirs?.n ?? '-'} | ${pc(theirs?.meanRet ?? NaN)} | ${theirs ? pc(mine.meanRet - theirs.meanRet) : '-'} |`);
  }
  lines.push(`| ↳ 1등 확률(무작위 9팀) | 2023~ | | ${pc(b.mine.post.first)} | | | |`);
  console.error(k.key, ((Date.now() - t0) / 1000).toFixed(1) + 's', pc(b.mine.post.meanRet), 'ref', pc(r?.test.meanRet ?? NaN));
}
// 새 설정들이 오류 없이 도는지(조사 숫자 없음)
lines.push('', '## 새 설정 시험(조사와 견줄 숫자 없음)', '', '| 조건 | 대회 수 | 평균 | 1등 | 걸린 시간 |', '| --- | ---: | ---: | ---: | ---: |');
const extra: { label: string; c: Config }[] = [
  ...PRESETS.filter((x) => ['combo', 'harami', 'ict'].includes(x.id)).map((x) => ({ label: x.label, c: x.config })),
  { label: '지금 규칙을 전 종목에서', c: { ...CURRENT_RULE, range: { ...CURRENT_RANGE, top: 0 } } },
  { label: '지금 규칙 + 익절 10%(절반)·트레일링 5%·2번 나눠 사기·20일 보유', c: { ...CURRENT_RULE, tp: 0.1, tpPart: 0.5, trail: 0.05, buySplit: 2, hold: 20, window: 20 } },
  { label: '지금 규칙, 코스닥만, 시총 1천억~1조, 관리종목 빼기, 같은 비중', c: { ...CURRENT_RULE, range: { ...CURRENT_RANGE, top: 0, market: 2, capMin: 1000, capMax: 10000, noAdmin: true }, weight: 'equal' } },
];
for (const k of extra) {
  const t0 = Date.now();
  const b = batch(m, k.c, { rivals: true });
  lines.push(`| ${k.label} | ${b.mine.all.n} | ${pc(b.mine.all.meanRet)} | ${pc(b.mine.all.first)} | ${((Date.now() - t0) / 1000).toFixed(1)}초 |`);
  console.error(k.label, ((Date.now() - t0) / 1000).toFixed(1) + 's');
}
{ const t0 = Date.now(); const r = continuous(m, { ...CURRENT_RULE, continuous: true, from: 20230101 }); if (r) lines.push(`| 지금 규칙 연속 운용(2023~) | 1 | ${pc(r.ret)} (코스피 ${pc(r.kospi)}, 최대 낙폭 ${pc(r.maxDD)}) | | ${((Date.now() - t0) / 1000).toFixed(1)}초 |`); }
lines.push('', `기준일 ${SPLIT}: 이전은 고른 구간, 이후는 시험 구간. 무작위 상대 팀 순서가 달라서 1등 확률은 조사와 조금 달라요.`);
if (out) await writeFile(out, lines.join('\n') + '\n'); else console.log(lines.join('\n'));
