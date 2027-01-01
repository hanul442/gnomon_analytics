// 종목 성적표(임시). 등급 순 목록, 누르면 어떤 조건을 맞췄는지.
import { useMemo, useState } from 'react';
import type { Market } from '../engine/data';
import type { Config } from '../engine/engine';
import { gradeBook } from '../engine/grade';
import { rangeText } from './describe';
import { dot } from '../ui/format';

export function GradeBook({ m, t, c }: { m: Market; t: number; c: Config }) {
  const book = useMemo(() => gradeBook(m, t, c), [m, t, c]);
  const [open, setOpen] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const counts = book.reduce<Record<string, number>>((a, g) => { a[g.grade[0]] = (a[g.grade[0]] ?? 0) + 1; return a; }, {});
  return (
    <section className="card">
      <h2>종목 성적표 <small className="tag">임시</small></h2>
      <p className="hint">{dot(m.cal[t])} 장 마감, {rangeText(c)} {book.length.toLocaleString('ko-KR')}종목. {c.filters.length + c.signals.length >= 3 ? '고른 조건' : '기본 점검 18가지(고른 조건이 3개보다 적어서)'}을 몇 개 맞췄는지로 점수를 매겼어요. 등급이 실제로 수익을 가르는지는 확인 중이라 계산식은 바뀔 수 있어요.</p>
      <p className="grades">{['S', 'A', 'B', 'C', 'D', 'E', 'F'].map((g) => <span key={g} className={`g g-${g}`}>{g} {counts[g] ?? 0}</span>)}</p>
      <ul className="book">
        {book.slice(0, more ? 100 : 15).map((g) => (
          <li key={g.id}>
            <button className="row-btn" onClick={() => setOpen(open === g.id ? null : g.id)} aria-expanded={open === g.id}>
              <span className={`g g-${g.grade[0]}`}>{g.grade}</span>
              <span className="nm">{m.name(g.id)}<small>{m.sym(g.id)}</small></span>
              <span className="digit-s">{g.score}점</span>
            </button>
            {open === g.id && (
              <ul className="checks-list">
                {g.checks.map((k) => <li key={k.id} className={k.ok === null ? 'na' : k.ok ? 'ok' : 'no'}>{k.ok === null ? '–' : k.ok ? '✓' : '✗'} {k.label}{k.ok === null ? ' (자료 없음)' : ''}</li>)}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {!more && book.length > 15 && <button className="link" onClick={() => setMore(true)}>더 보기</button>}
    </section>
  );
}
