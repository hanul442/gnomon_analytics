// 종목 성적표(임시): 그날 종목 범위 안 종목마다 조건을 몇 개 맞췄는지 점수(0~100)와 등급(S, A+·A0·A- … F)을 매겨요.
// 계산식은 임시예요. 등급이 실제로 수익을 가르는지 전략 조사에서 확인한 뒤 가중치를 바꿔요.
import type { Market } from './data.ts';
import { condLabel, condTest, rangeRows, sigLabel, type Cond, type Config, type Sig } from './engine.ts';
import { signal, SIG_BY } from './signals.ts';

export interface Check { id: string; label: string; ok: boolean | null } // null = 자료 없음
export interface Grade { id: number; score: number; grade: string; checks: Check[] }

const BANDS: [number, string][] = [[95, 'S'], [85, 'A+'], [78, 'A0'], [70, 'A-'], [62, 'B+'], [55, 'B0'], [48, 'B-'], [40, 'C+'], [33, 'C0'], [26, 'C-'], [18, 'D'], [10, 'E'], [0, 'F']];
export const gradeOf = (score: number) => BANDS.find(([s]) => score >= s)![1];

/** 고른 조건이 3개보다 적을 때 쓰는 기본 점검 목록. */
const DEFAULT_CONDS: Cond[] = [
  { k: 'frn', n: 20, op: 'gt', v: 0 }, { k: 'spike', n: 20, op: 'lt', v: 15 }, { k: 'rsi', n: 14, op: 'lt', v: 70 }, { k: 'up', n: 0, op: 'is', v: 0 },
  { k: 'aboveMA', n: 20, op: 'is', v: 0 }, { k: 'aboveMA', n: 60, op: 'is', v: 0 }, { k: 'maOrder', n: 0, op: 'is', v: 0 }, { k: 'hi', n: 252, op: 'gt', v: -10 }, { k: 'ret', n: 20, op: 'gt', v: 0 },
];
const DEFAULT_SIGS: Sig[] = (['harami', 'engulf', 'hammer', 'fvg', 'ob', 'cross', 'maBounce', 'breakout', 'box'] as const).map((k) => ({ k, p: SIG_BY[k].params.map((x) => x.def) }));

/** 고른 조건(적으면 기본 목록)으로 점수를 매겨 높은 순으로. */
export function gradeBook(m: Market, t: number, c: Config): Grade[] {
  const few = c.filters.length + c.signals.length < 3; // 고른 조건이 적으면 점수가 0점·100점으로만 갈려서 기본 목록으로 매겨요
  const conds = few ? DEFAULT_CONDS : c.filters, sigs = few ? DEFAULT_SIGS : c.signals;
  const days = Math.max(3, c.signalDays), d = t - m.A;
  const tests = conds.map((f) => ({ label: condLabel(f), f: condTest(m, f), flow: f.k === 'frn' || f.k === 'inst' }));
  const sarr = sigs.map((s) => ({ label: sigLabel(s), a: signal(m, s.k, s.p) }));
  return rangeRows(m, t, c.range).map((row) => {
    const k = row * m.D + d;
    const checks: Check[] = [
      ...tests.map((x, i) => ({ id: `c${i}`, label: x.label, ok: x.flow && m.flowRow[row] < 0 ? null : x.f(k) })),
      ...sarr.map((x, i) => { let ok = false; for (let y = 0; y < days && d - y >= 0; y++) if (x.a[k - y]) { ok = true; break; } return { id: `s${i}`, label: `${x.label}(최근 ${days}일)`, ok }; }),
    ];
    const known = checks.filter((x) => x.ok !== null);
    const score = known.length ? Math.round((100 * known.filter((x) => x.ok).length) / known.length) : 0;
    return { id: m.ids[row], score, grade: gradeOf(score), checks };
  }).sort((a, b) => b.score - a.score);
}
