// 전략 나란히 비교: 미리 넣은 전략·저장한 전략·지금 화면 전략 중 몇 개를 골라 같은 기간·같은 대회 길이로 돌려
// 연속 운용 수익 곡선을 한 그래프에 겹치고, 성적을 옆으로 견줘요.
import { useState } from 'react';
import type { Market } from '../engine/data';
import { PRESETS, type Config } from '../engine/engine';
import { batch, continuous, warnings, type Batch, type Continuous } from '../engine/stats';
import { Chart } from '../ui/Chart';
import { DotOrb } from '../ui/DotOrb';
import { dot, pct, plainPct, tone } from '../ui/format';
import { readSaved } from './Builder';

interface Row { name: string; c: Config; b: Batch; cc: Continuous | null; warn: number }

export function Compare({ m, current }: { m: Market; current: Config }) {
  const saved = readSaved();
  const opts: { id: string; name: string; c: Config }[] = [
    { id: 'now', name: '지금 화면 전략', c: current },
    ...PRESETS.map((p) => ({ id: `p:${p.id}`, name: p.label, c: p.config })),
    ...saved.map((s) => ({ id: `s:${s.name}`, name: s.name, c: s.config })),
  ];
  const [on, setOn] = useState<string[]>(['now', 'p:current']);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState<string>('');
  const toggle = (id: string) => setOn(on.includes(id) ? on.filter((x) => x !== id) : on.length >= 5 ? on : [...on, id]);
  const go = () => {
    const pick = opts.filter((o) => on.includes(o.id));
    const out: Row[] = [];
    let i = 0;
    const step = () => {
      if (i >= pick.length) { setRows(out); setBusy(''); return; }
      const o = pick[i++];
      setBusy(`${o.name} 돌리는 중 (${i}/${pick.length})`);
      window.setTimeout(() => {
        const c = { ...o.c, window: current.window, from: current.from, to: current.to, continuous: false };
        const b = batch(m, c), cc = continuous(m, { ...c, continuous: true });
        out.push({ name: o.name, c, b, cc, warn: warnings(b, cc).filter((w) => w.level === 'warn').length });
        step();
      }, 30);
    };
    step();
  };
  const w = current.window;
  const curves = rows?.filter((r) => r.cc && r.cc.curve.length > 1) ?? [];
  const len = Math.max(0, ...curves.map((r) => r.cc!.curve.length));
  const step = Math.max(1, Math.ceil(len / 400));
  const thin = <T,>(l: T[]) => l.filter((_, i) => i % step === 0 || i === l.length - 1);
  const base = curves[0]?.cc;
  return (
    <section className="card compare">
      <h2>전략 나란히 비교</h2>
      <p className="hint">최대 5개를 골라 같은 기간·같은 {w}일 대회로 돌려요. 수익 곡선은 기간 전체를 한 계좌로 굴린 결과예요.</p>
      <div className="chips">{opts.map((o) => <button type="button" key={o.id} className={`chip${on.includes(o.id) ? ' on' : ''}`} aria-pressed={on.includes(o.id)} onClick={() => toggle(o.id)}>{o.name}</button>)}</div>
      <div className="row">
        <button type="button" className="primary" disabled={!!busy || on.length < 1} onClick={go}>{busy ? '비교 중' : `${on.length}개 비교하기`}</button>
        {busy && <><DotOrb state="solving" className="orb-xs" /><span className="hint">{busy}</span></>}
      </div>
      {rows && rows.length > 0 && (<>
        {base && curves.length > 0 && (<>
          <div className="legend multi">{curves.map((r, i) => <span key={r.name} className={`s${i}`}>{r.name}</span>)}<span className="kospi">코스피</span></div>
          <Chart length={thin(base.curve).length} upto={thin(base.curve).length} labels={thin(base.curve).map((p) => dot(m.cal[p.t]).slice(2))}
            series={[{ label: '코스피', values: thin(base.curve).map((p) => p.kospi - 1), className: 'kospi' }, ...curves.map((r, i) => ({ label: r.name, values: thin(r.cc!.curve).map((p) => p.equity - 1), className: `s${i}` }))]} />
        </>)}
        <div className="tscroll"><table className="bt cmp">
          <thead><tr><th /> {rows.map((r, i) => <th key={r.name} className={`s${i}`}>{r.name}</th>)}</tr></thead>
          <tbody>
            {([
              [`${w}일 평균`, (r: Row) => pct(r.b.mine.all.meanRet), (r: Row) => r.b.mine.all.meanRet],
              ['1등 확률', (r: Row) => plainPct(r.b.mine.all.first), (r: Row) => r.b.mine.all.first],
              ['-5% 넘게 잃은 대회', (r: Row) => plainPct(r.b.mine.all.lossOver5), (r: Row) => -r.b.mine.all.lossOver5],
              ['2023년 전 평균', (r: Row) => (r.b.mine.pre.n ? pct(r.b.mine.pre.meanRet) : '-'), (r: Row) => r.b.mine.pre.meanRet],
              ['2023년부터 평균', (r: Row) => (r.b.mine.post.n ? pct(r.b.mine.post.meanRet) : '-'), (r: Row) => r.b.mine.post.meanRet],
              ['연속 운용 수익', (r: Row) => (r.cc ? pct(r.cc.ret, 1) : '-'), (r: Row) => r.cc?.ret ?? NaN],
              ['가장 크게 빠진 폭', (r: Row) => (r.cc ? pct(r.cc.maxDD, 1) : '-'), (r: Row) => r.cc?.maxDD ?? NaN],
              ['대회당 매수', (r: Row) => `${r.b.mine.all.tradesPer.toFixed(1)}번`, () => NaN],
              ['경고', (r: Row) => (r.warn ? `${r.warn}개` : '없음'), (r: Row) => -r.warn],
            ] as [string, (r: Row) => string, (r: Row) => number][]).map(([k, f, v]) => {
              const best = Math.max(...rows.map(v).filter(Number.isFinite));
              return <tr key={k}><th>{k}</th>{rows.map((r) => <td key={r.name} className={`${Number.isFinite(v(r)) && v(r) === best && rows.length > 1 ? 'win ' : ''}${k.includes('평균') || k.includes('수익') ? tone(v(r)) : ''}`}>{f(r)}</td>)}</tr>;
            })}
          </tbody>
        </table></div>
        <p className="hint">굵은 칸이 그 줄에서 가장 나은 값이에요. 경고는 거래가 너무 적거나 2023년 전후 성적이 갈리는 경우예요.</p>
      </>)}
    </section>
  );
}
