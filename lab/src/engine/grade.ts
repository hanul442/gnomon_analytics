// 종목 성적표(임시): 그날 거래대금 상위 종목마다 조건을 몇 개 맞췄는지 점수(0~100)와 등급(S, A+·A0·A- … F)을 매겨요.
// 계산식은 임시예요. 등급이 실제로 수익을 가르는지 전략 조사에서 확인한 뒤 가중치를 바꿔요.
import { FLAG, type Market } from './data.ts';
import { FILTERS, SIGNALS, type Config, type FilterKey, type SignalKey } from './engine.ts';

export interface Check { id: string; label: string; ok: boolean | null } // null = 자료 없음
export interface Grade { id: number; score: number; grade: string; checks: Check[] }

const BANDS: [number, string][] = [[95, 'S'], [85, 'A+'], [78, 'A0'], [70, 'A-'], [62, 'B+'], [55, 'B0'], [48, 'B-'], [40, 'C+'], [33, 'C0'], [26, 'C-'], [18, 'D'], [10, 'E'], [0, 'F']];
export const gradeOf = (score: number) => BANDS.find(([s]) => score >= s)![1];

function check(m: Market, id: number, t: number, k: FilterKey | SignalKey, days: number): boolean | null {
  if (k === 'foreign20') { const f = m.f20(id, t); return Number.isNaN(f) ? null : f > 0; }
  if (k === 'noSpike') return !(m.max20(id, t) > 0.15);
  if (k === 'rsiUnder70') { const r = m.rsi14(id, t); return Number.isNaN(r) ? null : r < 70; }
  if (k in FLAG) { const bit = FLAG[k as keyof typeof FLAG]; for (let d = t; d > t - days && d >= 0; d--) if (m.flags(id, d) & bit) return true; return false; }
  return false;
}

/** 고른 조건(없으면 모든 조건)으로 점수를 매겨 높은 순으로. */
export function gradeBook(m: Market, t: number, c: Config): Grade[] {
  const keys: { id: FilterKey | SignalKey; label: string; signal: boolean }[] = [
    ...FILTERS.map((f) => ({ id: f.id, label: f.label, signal: false })),
    ...SIGNALS.map((s) => ({ id: s.id, label: s.label, signal: true })),
  ];
  const chosen = keys.filter((k) => (c.filters as string[]).includes(k.id) || (c.signals as string[]).includes(k.id));
  const use = chosen.length >= 3 ? chosen : keys; // 고른 조건이 3개보다 적으면 점수가 0점·100점으로만 갈려서 모든 조건으로 매겨요
  return m.universe(t, c.universe).map((id) => {
    const checks: Check[] = use.map((k) => ({ id: k.id, label: k.label, ok: check(m, id, t, k.id, k.signal ? Math.max(3, c.signalDays) : 1) }));
    const known = checks.filter((x) => x.ok !== null);
    const score = known.length ? Math.round((100 * known.filter((x) => x.ok).length) / known.length) : 0;
    return { id, score, grade: gradeOf(score), checks };
  }).sort((a, b) => b.score - a.score);
}
