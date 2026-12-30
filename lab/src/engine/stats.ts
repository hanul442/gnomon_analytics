// 같은 조건을 시험 기간 안 모든 시작일로 돌려 대회 성적을 모아요. 무작위로 고르는 상대 9팀과 견줘 1등 확률도 봐요.
// 연속 운용이면 기간 전체를 한 번에 돌려요.
import { candidates, CURRENT_RANGE, CURRENT_RULE, indexReturn, needsFlow, reseed, run, type Config, type Run } from './engine.ts';
import type { Market } from './data.ts';

export const SPLIT = 20230101;
export const RIVALS = 9;

export interface Summary {
  n: number; meanRet: number; medianRet: number; p10: number; p90: number;
  beatKospi: number; lossOver5: number; meanMaxDD: number; meanExpo: number;
  first: number; top3: number; tradesPer: number;
}
export interface Batch {
  from: number; to: number; starts: number[]; window: number; bars?: boolean;
  mine: { all: Summary; pre: Summary; post: Summary };
  rows: { s: number; ret: number; kospi: number; idx: number; rank: number }[];
  index: { all: Summary; pre: Summary; post: Summary };
  note: string;
}
export interface Continuous {
  start: number; end: number; ret: number; kospi: number; cagr: number; maxDD: number; expo: number;
  buys: number; wins: number; sells: number; curve: { t: number; equity: number; kospi: number }[];
}

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const q = (a: number[], p: number) => { if (!a.length) return NaN; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.max(0, Math.floor(p * (b.length - 1))))]; };

function summarize(rows: { ret: number; kospi: number; maxDD?: number; expo?: number; rank?: number; trades?: number }[]): Summary {
  const r = rows.map((x) => x.ret);
  return {
    n: rows.length, meanRet: mean(r), medianRet: q(r, 0.5), p10: q(r, 0.1), p90: q(r, 0.9),
    beatKospi: rows.filter((x) => x.ret > x.kospi).length / (rows.length || 1),
    lossOver5: r.filter((x) => x <= -0.05).length / (rows.length || 1),
    meanMaxDD: mean(rows.map((x) => x.maxDD ?? 0)), meanExpo: mean(rows.map((x) => x.expo ?? 1)),
    first: rows.filter((x) => x.rank === 1).length / (rows.length || 1),
    top3: rows.filter((x) => (x.rank ?? 99) <= 3).length / (rows.length || 1),
    tradesPer: mean(rows.map((x) => x.trades ?? 0)),
  };
}

/** 무작위 상대 팀: 거래대금 상위 300 안에서 아무거나, 손절 7%, 9일 보유(전략 조사의 '손절형' 상대). */
export const RIVAL: Config = { ...CURRENT_RULE, range: { ...CURRENT_RANGE, top: 300 }, random: true, rank: [], filters: [], signals: [], regime: { on: false, idx: 1, n: 60 }, hold: 9, stop: 0.07, risk: 0.01, cap: 0.2, slots: 5, brakes: true, cost: 0.41 };

/** 시험할 수 있는 첫날·마지막 날(t). 조건과 불러온 해, 시험 기간 설정을 다 따져요. */
export function testSpan(m: Market, c: Config): [number, number, string] {
  const [, hi] = m.span();
  let lo = m.warm() + 9;
  let note = '';
  if (needsFlow(c)) { const f = m.indexOf(m.meta.flowsFrom); if (f > lo) { lo = f; note = '외국인·기관 수급 조건이 있어서 2020년 3월 뒤만 봐요'; } }
  let a = lo, b = hi;
  if (c.from) a = Math.max(lo, m.indexOf(c.from));
  if (c.to) b = Math.min(hi, m.indexOf(c.to + 1) - 1);
  return [a, b, note];
}

/** 시험 기간 안에서 매일 시작하는 대회를 다 돌려요. */
export function batch(m: Market, c: Config, opts: { rivals?: boolean } = {}): Batch {
  m.trim();
  const [a, b, note] = testSpan(m, c);
  const w = Math.max(1, Math.round(c.window));
  const starts: number[] = [];
  // 시간봉·분봉은 날마다 장 시작 봉에서만 대회를 시작해요(봉마다 하면 너무 느리고 겹쳐요)
  const mul = m.mul, day = (t: number) => Math.floor(m.cal[t] / mul);
  for (let s = a; s + w - 1 <= b; s++) if (mul === 1 || day(s) !== day(s - 1)) starts.push(s);
  // 후보는 날짜·조건에만 달려 있어서 한 번만 계산해요(무작위 순위는 매번 새로)
  const cache = new Map<number, number[]>();
  const candidatesOf = c.random ? undefined : (t: number) => { let l = cache.get(t); if (!l) { l = candidates(m, t, c); cache.set(t, l); } return l; };
  reseed(42);
  const rows: { s: number; ret: number; kospi: number; idx: number; rank: number; maxDD: number; expo: number; trades: number }[] = [];
  const rivalW = { ...RIVAL, window: w };
  for (const s of starts) {
    const r: Run = run(m, c, s, { window: w, capital: 1, whole: false, record: false, candidatesOf });
    let rank = 1;
    if (opts.rivals !== false) for (let k = 0; k < RIVALS; k++) { const o = run(m, rivalW, s, { window: w, capital: 1, whole: false, record: false }); if (o.ret > r.ret) rank++; }
    rows.push({ s, ret: r.ret, kospi: r.kospi, idx: indexReturn(m, s, w), rank, maxDD: r.maxDD, expo: r.expo, trades: r.trades.filter((x) => x.side === 'buy').length });
  }
  const pre = rows.filter((x) => m.cal[x.s] < SPLIT), post = rows.filter((x) => m.cal[x.s] >= SPLIT);
  const idxRows = (l: typeof rows) => l.map((x) => ({ ret: x.idx, kospi: x.kospi }));
  return {
    bars: m.mul > 1,
    from: starts.length ? m.cal[starts[0]] : 0, to: starts.length ? m.cal[starts[starts.length - 1] + w - 1] : 0, starts, window: w,
    mine: { all: summarize(rows), pre: summarize(pre), post: summarize(post) },
    index: { all: summarize(idxRows(rows)), pre: summarize(idxRows(pre)), post: summarize(idxRows(post)) },
    rows: rows.map(({ s, ret, kospi, idx, rank }) => ({ s, ret, kospi, idx, rank })),
    note,
  };
}

/** 시험 기간 전체를 한 계좌로 쭉 돌려요(연속 운용). */
export function continuous(m: Market, c: Config): Continuous | null {
  m.trim();
  const [a, b] = testSpan(m, c);
  if (b <= a) return null;
  const r = run(m, c, a, { window: b - a + 1, capital: 1, whole: false, record: true, rolling: true });
  const sells = r.trades.filter((x) => x.side === 'sell');
  const years = (b - a + 1) / 245;
  const kospi = indexReturn(m, a, b - a + 1);
  return {
    start: a, end: b, ret: r.ret, kospi, cagr: (1 + r.ret) ** (1 / Math.max(years, 1 / 245)) - 1, maxDD: r.maxDD, expo: r.expo,
    buys: r.trades.filter((x) => x.side === 'buy').length, sells: sells.length, wins: sells.filter((x) => (x.ret ?? 0) > 0).length,
    curve: r.days.map((d) => ({ t: d.t, equity: d.equity, kospi: d.kospi })),
  };
}

/** 과최적화·운 경고. 숫자를 믿기 어려운 이유를 짧게. */
export function warnings(b: Batch | null, cont?: Continuous | null): { level: 'warn' | 'info'; text: string }[] {
  const out: { level: 'warn' | 'info'; text: string }[] = [];
  if (cont) {
    if (cont.buys < 30) out.push({ level: 'warn', text: `기간 전체 매수가 ${cont.buys}번뿐이라 운에 크게 흔들려요` });
    if (cont.maxDD < -0.3) out.push({ level: 'warn', text: `중간에 ${Math.round(-cont.maxDD * 100)}%까지 빠진 적이 있어요` });
  }
  if (!b || !b.mine.all.n) return out;
  const a = b.mine.all, pre = b.mine.pre, post = b.mine.post;
  const buys = a.tradesPer * a.n;
  if (a.tradesPer < 0.5) out.push({ level: 'warn', text: `대회당 매수가 ${a.tradesPer.toFixed(1)}번이에요. 거의 쉬는 전략이라 평균이 몇 번의 거래로 정해져요` });
  else if (buys < 150) out.push({ level: 'warn', text: `시험 기간 매수가 모두 ${Math.round(buys)}번 정도라 숫자를 믿기 어려워요` });
  if (!pre.n && b.mine.all.n && b.bars) out.push({ level: 'info', text: '시간봉·분봉은 2023년 전 자료가 없어요. 위 자동 찾기는 앞 절반·뒤 절반으로 나눠 견줘요' });
  else if (!pre.n) out.push({ level: 'info', text: '2023년 전 자료를 안 불러와서 2023년 전후를 못 견줘요. 아래에서 더 오래된 해를 불러오면 같이 보여요' });
  else if (post.n) {
    const x = pre.meanRet, y = post.meanRet;
    if (Math.sign(x) !== Math.sign(y) && Math.abs(x - y) > 0.002) out.push({ level: 'warn', text: `2023년 전(${(x * 100).toFixed(2)}%)과 후(${(y * 100).toFixed(2)}%) 성적이 반대예요. 한 시기에만 맞춘 조건일 수 있어요` });
    else if (x > 0 && y > 0 && Math.max(x, y) > 3 * Math.min(x, y)) out.push({ level: 'info', text: `2023년 전후 둘 다 플러스지만 한쪽(${x > y ? '2023년 전' : '2023년부터'})이 훨씬 좋아요` });
  }
  if (a.first < 0.12) out.push({ level: 'info', text: '1등 확률이 운으로 고른 팀(10%)과 거의 같아요' });
  return out;
}
