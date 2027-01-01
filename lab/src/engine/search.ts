// 자동 조합 찾기: 무작위로 전략을 만들어 한꺼번에 시험해요. 브라우저와 GitHub 밤 실행이 같은 코드를 써요.
// 많이 돌릴수록 운으로 좋아 보이는 조합이 섞이니, (1) 두 구간에서 모두 좋은 것만 위로 올리고
// (2) "아무 종목이나 사는 전략"을 같은 수만큼 돌렸을 때 운만으로 나올 최고 점수(운 선)를 같이 보여 줘요.
import type { Market } from './data.ts';
import { ALL10, ATR_DEF, CURRENT_RANGE, CURRENT_RULE, type Cond, type Config, type RankItem, type RangeCfg } from './engine.ts';
import { SIGS } from './signals.ts';
import { batch, SPLIT, type Batch } from './stats.ts';

/** 같은 씨앗이면 같은 조합이 나와요. */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
const pick = <T>(r: () => number, l: readonly T[]): T => l[Math.floor(r() * l.length)];

const RANGES: [string, RangeCfg][] = [
  ['상위 100', CURRENT_RANGE], ['상위 300', { ...CURRENT_RANGE, top: 300 }], ['상위 1,000', { ...CURRENT_RANGE, top: 1000 }],
  ['전 종목 10억+', ALL10], ['코스닥 중소형', { ...ALL10, market: 2, capMin: 1000, capMax: 10000 }],
];
const RANKS: (() => RankItem)[] = [
  () => ({ k: 'hi', n: 252, desc: true, w: 1 }), () => ({ k: 'hi', n: 60, desc: true, w: 1 }),
  () => ({ k: 'ret', n: 20, desc: true, w: 1 }), () => ({ k: 'ret', n: 60, desc: true, w: 1 }), () => ({ k: 'ret', n: 5, desc: false, w: 1 }),
  () => ({ k: 'vr', n: 20, desc: true, w: 1 }), () => ({ k: 'frn', n: 20, desc: true, w: 1 }), () => ({ k: 'vol', n: 60, desc: false, w: 1 }),
  () => ({ k: 'slope', n: 20, desc: true, w: 1 }), () => ({ k: 'lo', n: 60, desc: true, w: 1 }),
];
const FILTERS: ((r: () => number) => Cond)[] = [
  () => ({ k: 'frn', n: 20, op: 'gt', v: 0 }), () => ({ k: 'inst', n: 20, op: 'gt', v: 0 }),
  (r) => ({ k: 'aboveMA', n: pick(r, [20, 60, 120]), op: 'is', v: 0 }), () => ({ k: 'slope', n: 20, op: 'gt', v: 0 }),
  (r) => ({ k: 'spike', n: 20, op: 'lt', v: pick(r, [10, 15, 20]) }), (r) => ({ k: 'rsi', n: 14, op: 'lt', v: pick(r, [65, 70, 80]) }),
  (r) => ({ k: 'rsi', n: 14, op: 'gt', v: pick(r, [40, 50, 60]) }), (r) => ({ k: 'vr', n: 20, op: 'gt', v: pick(r, [1.2, 1.5, 2]) }),
  (r) => ({ k: 'ret', n: 20, op: 'gt', v: pick(r, [0, 5, 10]) }), (r) => ({ k: 'hi', n: 252, op: 'gt', v: pick(r, [-5, -10, -20]) }),
  (r) => ({ k: 'gap', n: 20, op: 'lt', v: pick(r, [5, 10, 15]) }), () => ({ k: 'maOrder', n: 0, op: 'is', v: 0 }),
  () => ({ k: 'up', n: 0, op: 'is', v: 0 }), (r) => ({ k: 'vol', n: 60, op: 'lt', v: pick(r, [3, 4, 5]) }),
];
const SIG_KEYS = SIGS.map((s) => s.k);

/** 무작위 전략 하나. 대회 길이·비용·브레이크·기간은 기준 전략 것을 그대로 써요. */
/** 시간봉·분봉용으로 고치기: 외국인·기관 자료가 없어 빼고, 시장 이평선·보유 기간을 봉 수로 바꿔요. */
export function forBars(c: Config, mul: number): Config {
  if (mul <= 1) return c;
  const per = mul === 100 ? 7 : 72;
  const flow = (k: string) => k === 'frn' || k === 'inst';
  return {
    ...c,
    rank: c.rank.filter((x) => !flow(x.k)), filters: c.filters.filter((f) => !flow(f.k)),
    regime: per === 7 ? { ...c.regime, idx: 1, n: Math.min(c.regime.n, 120) * 7 } : { ...c.regime, on: false }, // 봉 자료엔 코스닥 지수가 없어 코스피로
    hold: c.hold > 0 ? Math.min(c.hold * (per === 7 ? 7 : 8), per === 7 ? 63 : 72) : 0,
    window: per === 7 ? 63 : 72,
    range: { ...c.range, minAge: 0, tvDays: Math.min(c.range.tvDays, 20) },
  };
}
export function sample(r: () => number, base: Config = CURRENT_RULE): Config {
  const [, range] = pick(r, RANGES);
  const nRank = r() < 0.15 ? 0 : r() < 0.6 ? 1 : 2;
  const rank: RankItem[] = []; const used = new Set<string>();
  while (rank.length < nRank) { const x = pick(r, RANKS)(); const key = `${x.k}${x.n}`; if (!used.has(key)) { used.add(key); rank.push(x); } }
  const nF = Math.floor(r() * 4);
  const filters: Cond[] = []; const fk = new Set<string>();
  while (filters.length < nF) { const f = pick(r, FILTERS)(r); const key = `${f.k}${f.op}`; if (!fk.has(key)) { fk.add(key); filters.push(f); } }
  const sigs = r() < 0.6 ? [] : [pick(r, SIG_KEYS)];
  const regime = r() < 0.3 ? { on: false, idx: 1 as const, n: 60 } : { on: true, idx: (r() < 0.8 ? 1 : 2) as 1 | 2, n: pick(r, [20, 60, 120]) };
  const atr = r() < 0.4;
  return {
    ...base,
    range, rank, random: false, filters,
    signals: sigs.map((k) => ({ k, p: SIGS.find((s) => s.k === k)!.params.map((p) => p.def) })), signalDays: sigs.length ? pick(r, [1, 3]) : 1,
    regime,
    hold: pick(r, [3, 5, 9, 15, 0]),
    exit: atr ? 'atr' : undefined,
    atr: atr ? { ...ATR_DEF, stopK: pick(r, [1.5, 2, 3, 4]), tpK: pick(r, [0, 2, 3, 5]), trailK: pick(r, [0, 2, 3, 4]) } : undefined,
    stop: pick(r, [0.03, 0.05, 0.07, 0.1, 0.15, 0]), tp: pick(r, [0, 0, 0.1, 0.2]), tpPart: pick(r, [1, 0.5]), trail: pick(r, [0, 0, 0.05, 0.1]),
    buySplit: 1, slots: pick(r, [3, 5, 8]), weight: 'risk', risk: pick(r, [0.01, 0.02, 0.03]), cap: 0.2,
  };
}
/** 비교용: 아무 종목이나 사는 전략(거래대금 상위 300 안에서 무작위, 조건 없음). 파는 방식은 무작위. */
export function nullSample(r: () => number, base: Config = CURRENT_RULE): Config {
  const s = sample(r, base);
  return { ...s, range: { ...CURRENT_RANGE, top: 300 }, rank: [], random: true, filters: [], signals: [], signalDays: 1 };
}

export interface Found {
  key: string; c: Config;
  a: number; b: number; all: number; // 두 구간 평균 수익(9일 대회), 전체
  score: number; // 두 구간 중 낮은 쪽
  loss5: number; trades: number; n: number;
  first?: number; // 1등 확률(마무리 계산 때만)
}
/** 구간 나누기: 2023년 전 자료가 있으면 2023 전/후, 없으면 불러온 기간의 앞 절반/뒤 절반. */
export function splitOf(m: Market, b: Batch): { at: number; label: [string, string] } {
  const ff = m.meta.firstFetch;
  if (ff && m.mul > 1) { const at = m.indexOf(ff + 1); const after = b.starts.filter((x) => x >= at).length; if (after >= 5 && after < b.starts.length - 5) return { at, label: ['처음 받은 60일', '그 뒤 쌓인 날'] }; }
  const s = m.indexOf(SPLIT);
  if (m.mul === 1 && b.starts.length && b.starts[0] < s - 60 && b.starts[b.starts.length - 1] > s + 60) return { at: s, label: ['2023 전', '2023~'] };
  const mid = b.starts[Math.floor(b.starts.length / 2)] ?? 0;
  return { at: mid, label: ['앞 절반', '뒤 절반'] };
}
const mean = (l: number[]) => (l.length ? l.reduce((x, y) => x + y, 0) / l.length : NaN);
export function judge(m: Market, c: Config, rivals = false): Found {
  const b = batch(m, c, { rivals });
  const { at } = splitOf(m, b);
  const a = mean(b.rows.filter((x) => x.s < at).map((x) => x.ret)), bb = mean(b.rows.filter((x) => x.s >= at).map((x) => x.ret));
  const ok = b.mine.all.tradesPer >= 0.5 && Number.isFinite(a) && Number.isFinite(bb);
  return { key: JSON.stringify(c), c, a, b: bb, all: b.mine.all.meanRet, score: ok ? Math.min(a, bb) : -1, loss5: b.mine.all.lossOver5, trades: b.mine.all.tradesPer, n: b.rows.length, first: rivals ? b.mine.all.first : undefined };
}
/** 운 선: 아무 종목이나 사는 전략 점수(두 구간 중 낮은 쪽)의 평균·흩어짐으로, N개 중 최고가 운만으로 어디까지 나오는지 어림해요. */
export function luckLine(scores: number[], n: number): number {
  const v = scores.filter(Number.isFinite);
  if (v.length < 5) return NaN;
  const mu = mean(v), sd = Math.sqrt(mean(v.map((x) => (x - mu) ** 2)));
  return mu + sd * Math.sqrt(2 * Math.log(Math.max(2, n)));
}
