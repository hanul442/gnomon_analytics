// 매도가 문제인지 보고(판 뒤 더 올랐나, 익절 전에 되돌렸나), 미리 넣은 전략마다 매수는 그대로 두고 파는 방식만 바꿔 견줘요.
//   node --experimental-strip-types scripts/exits.ts <데이터 폴더> <결과.md>
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Market, loadYears, type Meta } from '../src/engine/data.ts';
import { ATR_DEF, PRESETS, run, type Config, type Trade } from '../src/engine/engine.ts';
import { batch, continuous, SPLIT, testSpan } from '../src/engine/stats.ts';

const [dir = 'public/data', out = ''] = process.argv.slice(2);
const meta: Meta = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'));
const m = new Market(meta);
await loadYears(m, meta.chunks.map((c) => c.year), async (f) => { const b = await readFile(join(dir, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; });
const pc = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%` : '-');
const pp = (x: number) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : '-');
const split = m.indexOf(SPLIT);
const L: string[] = [];

// ── 1. 지금 파는 방식(숫자 직접)으로 판 거래를 뜯어보기: 겹치지 않는 9일 대회들 ──
function anatomy(c: Config) {
  const [a, b] = testSpan(m, c);
  type Rt = { pre: boolean; ret: number; mfe: number; why: string; after10: number; afterHi10: number };
  const rts: Rt[] = [];
  for (let s = a; s + c.window - 1 <= b; s += c.window) {
    const r = run(m, c, s, { window: c.window, capital: 1e8, whole: false, record: true });
    const open = new Map<number, { t: number; px: number; qty: number; cost: number; got: number; why: string; last: number }>();
    for (const tr of r.trades as Trade[]) {
      if (tr.side === 'buy') { const o = open.get(tr.id); if (o) { o.qty += tr.qty; o.cost += tr.amount; } else open.set(tr.id, { t: tr.t, px: tr.px, qty: tr.qty, cost: tr.amount, got: 0, why: '', last: tr.t }); continue; }
      const o = open.get(tr.id); if (!o) continue;
      o.got += tr.amount; o.qty -= tr.qty; o.why = tr.why; o.last = tr.t;
      if (o.qty > 1e-6) continue;
      open.delete(tr.id);
      let mfe = -1; for (let t = o.t; t <= o.last; t++) { const h = m.H_(tr.id, t); if (h > 0) mfe = Math.max(mfe, h / o.px - 1); }
      const sp = tr.px, t10 = Math.min(m.span()[1], o.last + 10);
      let hi10 = NaN; for (let t = o.last + 1; t <= t10; t++) { const h = m.H_(tr.id, t); if (h > 0) hi10 = Math.max(Number.isNaN(hi10) ? -1 : hi10, h / sp - 1); }
      const c10 = m.C_(tr.id, t10);
      rts.push({ pre: o.t < split, ret: o.got / o.cost - 1, mfe, why: o.why, after10: c10 > 0 && t10 > o.last ? c10 / sp - 1 : NaN, afterHi10: hi10 });
    }
  }
  return rts;
}
const kind = (w: string) => (w.startsWith('손절') ? '손절' : w.startsWith('보유') ? '보유일 채움' : w.startsWith('익절') ? '익절' : w.startsWith('고점') ? '꺾여 팔기' : w.includes('끝') ? '대회 끝 정리' : '기타');
const avg = (l: number[]) => { const v = l.filter(Number.isFinite); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : NaN; };
const share = (l: boolean[]) => (l.length ? l.filter(Boolean).length / l.length : NaN);

L.push('# 파는 방식 점검', '', `데이터 ${meta.cal[m.span()[0]]}~${meta.cal[m.span()[1]]} · 기준일 ${SPLIT}(이전=고른 구간, 이후=시험 구간) · 비용은 전략마다 적힌 왕복 비용`, '');
L.push('## 1. 지금 규칙의 거래를 뜯어보기(매수는 좋은데 매도가 별로인가?)', '', '겹치지 않는 9일 대회로 돌린 거래 하나하나를 봤어요. "최고 수익"은 들고 있는 동안 장중 고가 기준으로 가장 많이 올랐던 폭이에요.', '');
for (const p of [PRESETS.find((x) => x.id === 'current')!, PRESETS.find((x) => x.id === 'pull')!]) {
  const c = p.config;
  const all = anatomy(c);
  L.push(`### ${p.label} — ${p.note} · 왕복 ${c.cost}%`, '', '| 구간 | 거래 | 평균 수익 | 들고 있는 동안 최고 수익(평균) | +5% 넘게 갔다가 손해로 끝 | 판 뒤 10일 안에 +5% 넘게 더 오름 | 판 뒤 10일 종가(평균) |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const [nm, l] of [['2023 전', all.filter((r) => r.pre)], ['2023~', all.filter((r) => !r.pre)]] as const)
    L.push(`| ${nm} | ${l.length} | ${pc(avg(l.map((r) => r.ret)))} | ${pc(avg(l.map((r) => r.mfe)))} | ${pp(share(l.map((r) => r.mfe >= 0.05 && r.ret < 0)))} | ${pp(share(l.map((r) => r.afterHi10 >= 0.05)))} | ${pc(avg(l.map((r) => r.after10)))} |`);
  L.push('', '| 판 이유(2023~) | 거래 | 평균 수익 | 판 뒤 10일 종가(평균) | 판 뒤 10일 안 +5% 더 오름 |', '| --- | ---: | ---: | ---: | ---: |');
  const post = all.filter((r) => !r.pre), kinds = [...new Set(post.map((r) => kind(r.why)))];
  for (const k of kinds) { const l = post.filter((r) => kind(r.why) === k); L.push(`| ${k} | ${l.length} | ${pc(avg(l.map((r) => r.ret)))} | ${pc(avg(l.map((r) => r.after10)))} | ${pp(share(l.map((r) => r.afterHi10 >= 0.05)))} |`); }
  L.push('');
}

// ── 2. 매수는 그대로, 파는 방식만 바꿔 견주기 ──
L.push('## 2. 매수는 그대로, 파는 방식만 바꿔 견주기', '', `자동 = 손절 출렁임×${ATR_DEF.stopK}(3~20%), 익절 ×${ATR_DEF.tpK}에서 절반, 나머지는 고점에서 ×${ATR_DEF.trailK} 꺾이면 팔기. 출렁임 = 최근 ${ATR_DEF.n}일 하루 평균 움직임 폭. 9일 대회 평균, 1등 확률은 무작위 9팀과 견줌.`, '');
L.push('| 전략 | 파는 방식 | 2023 전 | 2023~ | 1등(전체) | -5% 넘게 잃음 | 대회당 매수 |', '| --- | --- | ---: | ---: | ---: | ---: | ---: |');
const t0 = Date.now();
for (const p of PRESETS) {
  const vs: [string, Config][] = [['숫자 직접(지금)', p.config], ['종목마다 자동', { ...p.config, exit: 'atr', atr: ATR_DEF }], ['자동 + 보유일 제한 없음', { ...p.config, exit: 'atr', atr: ATR_DEF, hold: 0 }]];
  for (const [nm, c] of vs) {
    const b = batch(m, c, { rivals: true });
    L.push(`| ${p.label} | ${nm} | ${pc(b.mine.pre.meanRet)} | ${pc(b.mine.post.meanRet)} | ${pp(b.mine.all.first)} | ${pp(b.mine.all.lossOver5)} | ${b.mine.all.tradesPer.toFixed(1)} |`);
  }
}
L.push('', '## 3. 연속 운용(기간 전체를 한 계좌로)', '', '| 전략 | 파는 방식 | 수익 | 최대 낙폭 |', '| --- | --- | ---: | ---: |');
for (const id of ['current', 'pull', 'trendAll']) {
  const p = PRESETS.find((x) => x.id === id)!;
  for (const [nm, c] of [['숫자 직접(지금)', { ...p.config, continuous: true }], ['종목마다 자동', { ...p.config, continuous: true, exit: 'atr' as const, atr: ATR_DEF }], ['자동 + 보유일 제한 없음', { ...p.config, continuous: true, exit: 'atr' as const, atr: ATR_DEF, hold: 0 }]] as const) {
    const r = continuous(m, c as Config);
    L.push(`| ${p.label} | ${nm} | ${r ? pc(r.ret) : '-'} | ${r ? pc(r.maxDD) : '-'} |`);
  }
}
L.push('', `계산 ${((Date.now() - t0) / 1000).toFixed(0)}초.`);
await writeFile(out || '/dev/stdout', L.join('\n') + '\n');
