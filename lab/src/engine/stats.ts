// 같은 조건을 모든 시작일로 돌려 9일 대회 성적을 모아요. 무작위로 고르는 상대 9팀과 견줘 1등 확률도 봐요.
import { candidates, indexReturn, reseed, run, type Config, type Run } from './engine.ts';
import type { Market } from './data.ts';

export const SPLIT = 20230101;
export const RIVALS = 9;

export interface Summary {
  n: number; meanRet: number; medianRet: number; p10: number; p90: number;
  beatKospi: number; lossOver5: number; meanMaxDD: number; meanExpo: number;
  first: number; top3: number; tradesPer: number;
}
export interface Batch {
  from: number; to: number; starts: number[];
  mine: { all: Summary; pre: Summary; post: Summary };
  rows: { s: number; ret: number; kospi: number; idx: number; rank: number }[];
  index: { all: Summary; pre: Summary; post: Summary };
  note: string;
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

/** 무작위 상대 팀: 같은 브레이크, 손절 7%, 9일 보유(전략 조사의 '손절형' 상대). */
const RIVAL: Config = { rank: 'random', universe: 300, filters: [], signals: [], signalDays: 1, regime: false, hold: 9, stop: 0.07, risk: 0.01, cap: 0.2, slots: 5, brakes: true, fill: false };

/**
 * from~to(yyyymmdd) 안에서 매일 시작하는 9일 대회를 다 돌려요. 불러온 해 안에서만 돌아요.
 * 외국인 수급 조건이 있으면 수급 자료가 있는 날(meta.flowsFrom)부터예요.
 */
export function batch(m: Market, c: Config, from: number, to: number, opts: { rivals?: boolean; onProgress?: (p: number) => void } = {}): Batch {
  const [lo, hi] = m.span();
  const flowFrom = c.filters.includes('foreign20') ? m.meta.flowsFrom : 0;
  const starts: number[] = [];
  for (let s = Math.max(lo + 1, m.meta.from + 9); s + 8 <= hi; s++) { const d = m.cal[s]; if (d >= from && d <= to && d >= flowFrom) starts.push(s); }
  // 후보는 날짜·조건에만 달려 있어서 한 번만 계산해요(무작위 순위는 매번 새로)
  const cache = new Map<number, number[]>();
  const candidatesOf = c.rank === 'random' ? undefined : (t: number) => { let l = cache.get(t); if (!l) { l = candidates(m, t, c); cache.set(t, l); } return l; };
  reseed(42);
  const rows: { s: number; ret: number; kospi: number; idx: number; rank: number; maxDD: number; expo: number; trades: number }[] = [];
  starts.forEach((s, i) => {
    const r: Run = run(m, c, s, { window: 9, capital: 1, whole: false, record: false, candidatesOf });
    let rank = 1;
    if (opts.rivals !== false) for (let k = 0; k < RIVALS; k++) { const o = run(m, RIVAL, s, { window: 9, capital: 1, whole: false, record: false }); if (o.ret > r.ret) rank++; }
    rows.push({ s, ret: r.ret, kospi: r.kospi, idx: indexReturn(m, s), rank, maxDD: r.maxDD, expo: r.expo, trades: r.trades.filter((x) => x.side === 'buy').length });
    if (i % 50 === 0) opts.onProgress?.(i / starts.length);
  });
  const pre = rows.filter((x) => m.cal[x.s] < SPLIT), post = rows.filter((x) => m.cal[x.s] >= SPLIT);
  const idxRows = (l: typeof rows) => l.map((x) => ({ ret: x.idx, kospi: x.kospi }));
  return {
    from, to, starts,
    mine: { all: summarize(rows), pre: summarize(pre), post: summarize(post) },
    index: { all: summarize(idxRows(rows)), pre: summarize(idxRows(pre)), post: summarize(idxRows(post)) },
    rows: rows.map(({ s, ret, kospi, idx, rank }) => ({ s, ret, kospi, idx, rank })),
    note: flowFrom ? '외국인 수급 조건이 있어서 2020년 3월 뒤 대회만 봐요' : '',
  };
}
