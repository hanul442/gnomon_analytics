// 장 마감 뒤 내일 할 일: 살 종목(수량·손절·익절)과 들고 있는 종목(팔 날·꺾이면 팔 값). 거래실 화면과 매일 기록이 같이 써요.
import type { Market } from './data.ts';
import { FEE, slipOf, type Config, type Run } from './engine.ts';

export interface PlanRow { side: 'buy' | 'sell' | 'hold'; id: number; qty: number; ref: number; stop?: number; tp?: number; trailAt?: number; amount: number; why: string }

export function planOf(m: Market, c: Config, r: Run, hi: number): PlanRow[] {
  const out: PlanRow[] = [];
  const slip = slipOf(c.cost), split = Math.max(1, Math.round(c.buySplit)), eq = r.equity;
  for (const q of r.next) {
    const close = m.C_(q.id, hi); if (!(close > 0)) continue;
    const px = close * (1 + slip), n = Math.floor(((q.w / split) * eq) / (px * (1 + FEE)));
    if (n >= 1) out.push({ side: 'buy', id: q.id, qty: n, ref: close, stop: q.ex.stop > 0 ? px * (1 - q.ex.stop) : undefined, tp: q.ex.tp > 0 ? px * (1 + q.ex.tp) : undefined, amount: n * px, why: `내일 시가에 사요${split > 1 ? ` (${split}번 중 첫 번째)` : ''}` });
  }
  for (const h of r.holdings) {
    const close = m.C_(h.id, hi), held = hi - h.t + 1, due = c.hold > 0 && held + 1 >= c.hold;
    const trailAt = h.ex.trail > 0 ? h.peak * (1 - h.ex.trail) : undefined;
    out.push({ side: due ? 'sell' : 'hold', id: h.id, qty: h.qty, ref: close, stop: h.stop > 0 ? h.stop : undefined, tp: h.ex.tp > 0 && !h.tpDone ? h.px * (1 + h.ex.tp) : undefined, trailAt, amount: h.qty * close,
      why: due ? `보유 ${c.hold}일을 채워 내일 종가에 팔아요` : `들고 있어요(${held}일째${c.hold > 0 ? `/${c.hold}일` : ''})` });
  }
  return out;
}
