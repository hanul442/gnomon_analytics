// 바로 바뀌는 성적: 조건을 바꿀 때마다 불러온 기간의 모든 날짜로 9일 대회를 다시 돌려요.
// 지금 규칙과 견준 차이, 방금 바꾸기 전과 견준 차이, 9일 수익 분포를 같이 보여 줘요.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Market } from '../engine/data';
import { CURRENT_RULE, type Config } from '../engine/engine';
import { batch, type Batch } from '../engine/stats';
import { DotOrb } from '../ui/DotOrb';
import { pct, plainPct, tone } from '../ui/format';

const pp = (x: number) => `${x > 0 ? '+' : ''}${(x * 100).toFixed(2)}%p`;

export function LiveScore({ m, c, onLoadAll, canLoadAll }: { m: Market; c: Config; onLoadAll: () => void; canLoadAll: boolean }) {
  const ref = useMemo(() => batch(m, CURRENT_RULE, 0, 99999999), [m]);
  const [b, setB] = useState<Batch | null>(null);
  const [alt, setAlt] = useState<Batch | null>(null); // 브레이크를 반대로 했을 때
  const [prev, setPrev] = useState<Batch | null>(null);
  const [busy, setBusy] = useState(true);
  const [more, setMore] = useState(false);
  const last = useRef<Batch | null>(null);
  const key = JSON.stringify(c);
  useEffect(() => {
    setBusy(true);
    const id = window.setTimeout(() => {
      const r = key === JSON.stringify(CURRENT_RULE) ? ref : batch(m, c, 0, 99999999);
      setPrev(last.current); last.current = r; setB(r); setBusy(false);
      // 브레이크를 반대로 한 성적은 한 박자 늦게 계산해서 화면이 먼저 바뀌게
      window.setTimeout(() => setAlt(batch(m, { ...c, brakes: !c.brakes }, 0, 99999999)), 30);
    }, 350);
    return () => window.clearTimeout(id);
  }, [key, m, ref]);

  const s = b?.mine.all;
  const years = [...m.years].sort();
  return (
    <section className="card live" aria-live="polite">
      <div className="row between">
        <h2>이 전략의 성적</h2>
        {busy ? <DotOrb state="solving" className="orb-xs" /> : <span className="hint">{years[0]}~{years.at(-1)} · 9일 대회 {s?.n ?? 0}번</span>}
      </div>
      {!s || !s.n ? <p className="empty">{busy ? '계산 중이에요' : '이 조건으로는 시험할 대회가 없어요'}</p> : (
        <>
          <div className="live-top">
            <div>
              <span className="lbl">9일 평균 수익</span>
              <span className={`big2 digit ${tone(s.meanRet)}`}>{pct(s.meanRet)}</span>
              <span className={`delta ${tone(s.meanRet - ref.mine.all.meanRet)}`}>지금 규칙보다 {pp(s.meanRet - ref.mine.all.meanRet)}</span>
              {prev && prev !== b && <span className={`delta ${tone(s.meanRet - prev.mine.all.meanRet)}`}>방금 바꾸기 전보다 {pp(s.meanRet - prev.mine.all.meanRet)}</span>}
            </div>
            <div>
              <span className="lbl">1등 확률</span>
              <span className="big2 digit">{plainPct(s.first)}</span>
              <span className="delta flat">운만이면 10%</span>
            </div>
          </div>
          <dl className="kv">
            <div><dt>코스피보다 나은 대회</dt><dd>{plainPct(s.beatKospi)}</dd></div>
            <div><dt>-5% 넘게 잃은 대회</dt><dd>{plainPct(s.lossOver5)}</dd></div>
            <div><dt>2023년 전 평균</dt><dd className={tone(b.mine.pre.meanRet)}>{b.mine.pre.n ? pct(b.mine.pre.meanRet) : '-'}</dd></div>
            <div><dt>2023년부터 평균</dt><dd className={tone(b.mine.post.meanRet)}>{pct(b.mine.post.meanRet)}</dd></div>
          </dl>
          {alt && alt.mine.all.n > 0 && <Brakes on={c.brakes ? b : alt} off={c.brakes ? alt : b} halt={c.halt ?? 0.05} using={c.brakes} />}
          <Hist mine={b.rows.map((r) => r.ret)} other={ref.rows.map((r) => r.ret)} />
          <button className="link" onClick={() => setMore(!more)}>{more ? '접기' : '자세히 보기'}</button>
          {more && <Table b={b} ref_={ref} />}
          {(b.note || ref.note) && <p className="hint">{b.note || ref.note}.</p>}
        </>
      )}
      {canLoadAll && <p className="hint">지금은 {years[0]}년부터 불러왔어요. <button className="link" onClick={onLoadAll}>10년 다 불러오기</button></p>}
    </section>
  );
}

/** 브레이크 켰을 때와 껐을 때(같은 조건) 나란히. */
function Brakes({ on, off, halt, using }: { on: Batch; off: Batch; halt: number; using: boolean }) {
  const rows: [string, (x: Batch) => string, (x: Batch) => number][] = [
    ['9일 평균', (x) => pct(x.mine.all.meanRet), (x) => x.mine.all.meanRet],
    ['1등 확률', (x) => plainPct(x.mine.all.first), (x) => x.mine.all.first],
    ['-5% 넘게 잃은 대회', (x) => plainPct(x.mine.all.lossOver5), (x) => -x.mine.all.lossOver5],
    ['대회 중 가장 크게 빠진 폭', (x) => pct(x.mine.all.meanMaxDD), (x) => x.mine.all.meanMaxDD],
  ];
  return (
    <table className="bt brakes-t">
      <thead><tr><th>브레이크</th><th className={using ? 'cur' : ''}>켬 (누적 -{Math.round(halt * 100)}%){using ? ' · 지금' : ''}</th><th className={using ? '' : 'cur'}>끔{using ? '' : ' · 지금'}</th></tr></thead>
      <tbody>{rows.map(([k, f, v]) => <tr key={k}><th>{k}</th><td className={v(on) > v(off) ? 'win' : ''}>{f(on)}</td><td className={v(off) > v(on) ? 'win' : ''}>{f(off)}</td></tr>)}</tbody>
    </table>
  );
}

/** 9일 수익 분포: 내 전략(밝은 막대)과 지금 규칙(어두운 선). */
function Hist({ mine, other }: { mine: number[]; other: number[] }) {
  const edges = [-0.1, -0.07, -0.05, -0.03, -0.01, 0.01, 0.03, 0.05, 0.07, 0.1];
  const bin = (l: number[]) => { const c = new Array(edges.length + 1).fill(0); for (const x of l) { let i = edges.findIndex((e) => x < e); if (i < 0) i = edges.length; c[i]++; } return c.map((v) => v / (l.length || 1)); };
  const a = bin(mine), o = bin(other);
  const top = Math.max(...a, ...o, 0.01);
  const W = 320, H = 90, n = a.length, bw = W / n;
  const labels = ['-10%↓', '', '-5%', '', '', '0', '', '+5%', '', '', '+10%↑'];
  return (
    <figure className="hist">
      <svg viewBox={`0 0 ${W} ${H + 16}`} role="img" aria-label="9일 수익 분포">
        {a.map((v, i) => <rect key={i} x={i * bw + 3} y={H - (v / top) * H} width={bw - 6} height={(v / top) * H} className={i < 5 ? 'neg' : i > 5 ? 'pos' : 'mid'} rx="2" />)}
        <polyline points={o.map((v, i) => `${i * bw + bw / 2},${H - (v / top) * H}`).join(' ')} className="ref" fill="none" />
        {labels.map((l, i) => l ? <text key={i} x={i * bw + bw / 2} y={H + 13} textAnchor="middle">{l}</text> : null)}
      </svg>
      <figcaption><span className="lg"><span className="sw mine" />내 전략</span><span className="lg"><span className="sw ref" />지금 규칙</span><span>대회마다 9일 수익이 어디쯤 떨어졌는지</span></figcaption>
    </figure>
  );
}

function Table({ b, ref_ }: { b: Batch; ref_: Batch }) {
  const rows: [string, (x: Batch) => string][] = [
    ['9일 평균 수익', (x) => pct(x.mine.all.meanRet)],
    ['가운데 값', (x) => pct(x.mine.all.medianRet)],
    ['1등 확률', (x) => plainPct(x.mine.all.first)],
    ['3등 안 확률', (x) => plainPct(x.mine.all.top3)],
    ['코스피보다 나은 대회', (x) => plainPct(x.mine.all.beatKospi)],
    ['-5% 넘게 잃은 대회', (x) => plainPct(x.mine.all.lossOver5)],
    ['대회 중 가장 크게 빠진 폭(평균)', (x) => pct(x.mine.all.meanMaxDD)],
    ['대회당 매수', (x) => `${x.mine.all.tradesPer.toFixed(1)}번`],
    ['대회 수', (x) => `${x.mine.all.n}`],
  ];
  return (
    <table className="bt">
      <thead><tr><th /><th>내 전략</th><th>지금 규칙</th><th>코스피 ETF</th></tr></thead>
      <tbody>
        {rows.map(([k, f]) => <tr key={k}><th>{k}</th><td>{f(b)}</td><td>{f(ref_)}</td><td>{k === '9일 평균 수익' ? pct(b.index.all.meanRet) : k === '가운데 값' ? pct(b.index.all.medianRet) : k === '-5% 넘게 잃은 대회' ? plainPct(b.index.all.lossOver5) : '-'}</td></tr>)}
      </tbody>
    </table>
  );
}
