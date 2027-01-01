// 바로 바뀌는 성적: 조건을 바꿀 때마다 시험 기간의 모든 날짜로 대회를 다시 돌려요(연속 운용이면 기간 전체를 한 번에).
// 첫 줄에 종목 범위·비용·기간을 보여 주고, 같은 기간·같은 길이로 돌린 지금 규칙과 견준 차이를 같이 보여 줘요.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Market } from '../engine/data';
import { costText, CURRENT_RULE, type Config } from '../engine/engine';
import { batch, continuous, warnings, type Batch, type Continuous } from '../engine/stats';
import { Chart } from '../ui/Chart';
import { DotOrb } from '../ui/DotOrb';
import { dot, pct, plainPct, tone } from '../ui/format';
import { rangeText } from './describe';

const pp = (x: number) => `${x > 0 ? '+' : ''}${(x * 100).toFixed(2)}%p`;

export function LiveScore({ m, c, more: moreYears, onScore }: { m: Market; c: Config; more: ReactNode; onScore?: (x: { mean: number; first: number; busy: boolean } | null) => void }) {
  const refCfg = useMemo(() => ({ ...CURRENT_RULE, window: c.window, from: c.from, to: c.to, continuous: c.continuous }), [c.window, c.from, c.to, c.continuous]);
  const refKey = JSON.stringify(refCfg);
  const ref = useMemo(() => (refCfg.continuous ? null : batch(m, refCfg)), [m, refKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const refC = useMemo(() => (refCfg.continuous ? continuous(m, refCfg) : null), [m, refKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [b, setB] = useState<Batch | null>(null);
  const [cc, setCc] = useState<Continuous | null>(null);
  const [alt, setAlt] = useState<Batch | null>(null); // 브레이크를 반대로 했을 때
  const [prev, setPrev] = useState<Batch | null>(null);
  const [busy, setBusy] = useState(true);
  const [more, setMore] = useState(false);
  const last = useRef<Batch | null>(null);
  useEffect(() => { onScore?.(b && b.mine.all.n ? { mean: b.mine.all.meanRet, first: b.mine.all.first, busy } : null); }, [b, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = JSON.stringify(c);
  useEffect(() => {
    setBusy(true);
    const id = window.setTimeout(() => {
      if (c.continuous) { setCc(continuous(m, c)); setB(null); setAlt(null); setBusy(false); return; }
      const r = batch(m, c);
      if (last.current && last.current.window !== r.window) last.current = null;
      setPrev(last.current); last.current = r; setB(r); setCc(null); setBusy(false);
      // 브레이크를 반대로 한 성적은 한 박자 늦게 계산해서 화면이 먼저 바뀌게
      window.setTimeout(() => setAlt(batch(m, { ...c, brakes: !c.brakes })), 30);
    }, 350);
    return () => window.clearTimeout(id);
  }, [key, m, ref]); // eslint-disable-line react-hooks/exhaustive-deps

  const s = b?.mine.all;
  const w = c.window;
  const period = b && b.starts.length ? `${dot(b.from)} ~ ${dot(b.to)}` : cc ? `${dot(m.cal[cc.start])} ~ ${dot(m.cal[cc.end])}` : '-';
  return (
    <section className="card live" aria-live="polite">
      <div className="row between">
        <h2>이 전략의 성적</h2>
        {busy && <DotOrb state="solving" className="orb-xs" />}
      </div>
      <p className="facts"><span><b>범위</b> {rangeText(c)}</span><span><b>비용</b> {costText(c.cost)}</span><span><b>기간</b> {period}{b ? ` · ${w}일 대회 ${b.mine.all.n.toLocaleString('ko-KR')}번` : cc ? ' · 연속 운용' : ''}</span></p>
      {c.continuous ? <ContinuousView m={m} r={cc} ref_={refC} busy={busy} /> : !s || !s.n ? <p className="empty">{busy ? '계산 중이에요' : '이 조건으로는 시험할 대회가 없어요. 기간을 넓히거나 더 오래된 해를 불러와 보세요.'}</p> : (
        <>
          <div className="live-top">
            <div>
              <span className="lbl">{w}일 대회 평균 수익</span>
              <span className={`big2 digit ${tone(s.meanRet)}`}>{pct(s.meanRet)}</span>
              {ref && <span className={`delta ${tone(s.meanRet - ref.mine.all.meanRet)}`}>지금 규칙보다 {pp(s.meanRet - ref.mine.all.meanRet)}</span>}
              {prev && prev !== b && <span className={`delta ${tone(s.meanRet - prev.mine.all.meanRet)}`}>방금 바꾸기 전보다 {pp(s.meanRet - prev.mine.all.meanRet)}</span>}
            </div>
            <div>
              <span className="lbl">1등 확률</span>
              <span className="big2 digit">{plainPct(s.first)}</span>
              <span className="delta flat">무작위 9팀과 견줌, 운만이면 10%</span>
            </div>
          </div>
          <dl className="kv">
            <div><dt>코스피보다 나은 대회</dt><dd>{plainPct(s.beatKospi)}</dd></div>
            <div><dt>-5% 넘게 잃은 대회</dt><dd>{plainPct(s.lossOver5)}</dd></div>
            <div><dt>2023년 전 평균</dt><dd className={tone(b.mine.pre.meanRet)}>{b.mine.pre.n ? pct(b.mine.pre.meanRet) : '-'}</dd></div>
            <div><dt>2023년부터 평균</dt><dd className={tone(b.mine.post.meanRet)}>{b.mine.post.n ? pct(b.mine.post.meanRet) : '-'}</dd></div>
          </dl>
          <Warnings list={warnings(b)} />
          {alt && alt.mine.all.n > 0 && <Brakes on={c.brakes ? b : alt} off={c.brakes ? alt : b} halt={c.halt ?? 0.05} using={c.brakes} w={w} />}
          {ref && <Hist mine={b.rows.map((r) => r.ret)} other={ref.rows.map((r) => r.ret)} />}
          <button type="button" className="link" onClick={() => setMore(!more)}>{more ? '접기' : '자세히 보기'}</button>
          {more && ref && <Table b={b} ref_={ref} w={w} />}
          {b.note && <p className="hint">{b.note}.</p>}
        </>
      )}
      {moreYears}
    </section>
  );
}

function ContinuousView({ m, r, ref_, busy }: { m: Market; r: Continuous | null; ref_: Continuous | null; busy: boolean }) {
  if (!r) return <p className="empty">{busy ? '계산 중이에요' : '이 기간으로는 돌릴 수 없어요'}</p>;
  const win = r.sells ? r.wins / r.sells : NaN;
  const step = Math.max(1, Math.ceil(r.curve.length / 400));
  const pts = r.curve.filter((_, i) => i % step === 0 || i === r.curve.length - 1);
  return (
    <>
      <div className="live-top">
        <div>
          <span className="lbl">기간 전체 수익</span>
          <span className={`big2 digit ${tone(r.ret)}`}>{pct(r.ret, 1)}</span>
          {ref_ && <span className={`delta ${tone(r.ret - ref_.ret)}`}>지금 규칙보다 {pp(r.ret - ref_.ret)}</span>}
        </div>
        <div>
          <span className="lbl">1년으로 치면</span>
          <span className={`big2 digit ${tone(r.cagr)}`}>{pct(r.cagr, 1)}</span>
          <span className={`delta ${tone(r.ret - r.kospi)}`}>코스피 {pct(r.kospi, 1)}</span>
        </div>
      </div>
      <dl className="kv">
        <div><dt>가장 크게 빠진 폭</dt><dd className="down">{pct(r.maxDD, 1)}</dd></div>
        <div><dt>매수</dt><dd>{r.buys.toLocaleString('ko-KR')}번</dd></div>
        <div><dt>수익 낸 매도</dt><dd>{plainPct(win)}</dd></div>
        <div><dt>평균 주식 비중</dt><dd>{plainPct(r.expo)}</dd></div>
      </dl>
      <Warnings list={warnings(null, r)} />
      <div className="legend"><span className="mine">내 계좌</span><span className="kospi">코스피</span></div>
      <Chart length={Math.max(2, pts.length)} upto={pts.length} labels={pts.map((p) => dot(m.cal[p.t]).slice(2))} series={[{ label: '코스피', values: pts.map((p) => p.kospi - 1), className: 'kospi' }, { label: '내 계좌', values: pts.map((p) => p.equity - 1), className: 'mine' }]} />
    </>
  );
}

/** 브레이크 켰을 때와 껐을 때(같은 조건) 나란히. */
function Brakes({ on, off, halt, using, w }: { on: Batch; off: Batch; halt: number; using: boolean; w: number }) {
  const rows: [string, (x: Batch) => string, (x: Batch) => number][] = [
    [`${w}일 평균`, (x) => pct(x.mine.all.meanRet), (x) => x.mine.all.meanRet],
    ['1등 확률', (x) => plainPct(x.mine.all.first), (x) => x.mine.all.first],
    ['-5% 넘게 잃은 대회', (x) => plainPct(x.mine.all.lossOver5), (x) => -x.mine.all.lossOver5],
    ['대회 중 가장 크게 빠진 폭', (x) => pct(x.mine.all.meanMaxDD), (x) => x.mine.all.meanMaxDD],
  ];
  return (
    <div className="tscroll"><table className="bt brakes-t">
      <thead><tr><th>브레이크</th><th className={using ? 'cur' : ''}>켬 (누적 -{Math.round(halt * 100)}%){using ? ' · 지금' : ''}</th><th className={using ? '' : 'cur'}>끔{using ? '' : ' · 지금'}</th></tr></thead>
      <tbody>{rows.map(([k, f, v]) => <tr key={k}><th>{k}</th><td className={v(on) > v(off) ? 'win' : ''}>{f(on)}</td><td className={v(off) > v(on) ? 'win' : ''}>{f(off)}</td></tr>)}</tbody>
    </table></div>
  );
}

/** 대회 수익 분포: 내 전략(밝은 막대)과 지금 규칙(어두운 선). */
function Hist({ mine, other }: { mine: number[]; other: number[] }) {
  const edges = [-0.1, -0.07, -0.05, -0.03, -0.01, 0.01, 0.03, 0.05, 0.07, 0.1];
  const bin = (l: number[]) => { const c = new Array(edges.length + 1).fill(0); for (const x of l) { let i = edges.findIndex((e) => x < e); if (i < 0) i = edges.length; c[i]++; } return c.map((v) => v / (l.length || 1)); };
  const a = bin(mine), o = bin(other);
  const top = Math.max(...a, ...o, 0.01);
  const W = 320, H = 90, n = a.length, bw = W / n;
  const labels = ['-10%↓', '', '-5%', '', '', '0', '', '+5%', '', '', '+10%↑'];
  return (
    <figure className="hist">
      <svg viewBox={`0 0 ${W} ${H + 16}`} role="img" aria-label="대회 수익 분포">
        {a.map((v, i) => <rect key={i} x={i * bw + 3} y={H - (v / top) * H} width={bw - 6} height={(v / top) * H} className={i < 5 ? 'neg' : i > 5 ? 'pos' : 'mid'} rx="2" />)}
        <polyline points={o.map((v, i) => `${i * bw + bw / 2},${H - (v / top) * H}`).join(' ')} className="ref" fill="none" />
        {labels.map((l, i) => l ? <text key={i} x={i * bw + bw / 2} y={H + 13} textAnchor="middle">{l}</text> : null)}
      </svg>
      <figcaption><span className="lg"><span className="sw mine" />내 전략</span><span className="lg"><span className="sw ref" />지금 규칙</span><span>대회마다 수익이 어디쯤 떨어졌는지</span></figcaption>
    </figure>
  );
}

function Table({ b, ref_, w }: { b: Batch; ref_: Batch; w: number }) {
  const rows: [string, (x: Batch) => string][] = [
    [`${w}일 평균 수익`, (x) => pct(x.mine.all.meanRet)],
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
    <div className="tscroll"><table className="bt">
      <thead><tr><th /><th>내 전략</th><th>지금 규칙</th><th>코스피 ETF</th></tr></thead>
      <tbody>
        {rows.map(([k, f]) => <tr key={k}><th>{k}</th><td>{f(b)}</td><td>{f(ref_)}</td><td>{k.endsWith('평균 수익') ? pct(b.index.all.meanRet) : k === '가운데 값' ? pct(b.index.all.medianRet) : k === '-5% 넘게 잃은 대회' ? plainPct(b.index.all.lossOver5) : '-'}</td></tr>)}
      </tbody>
    </table></div>
  );
}

function Warnings({ list }: { list: { level: 'warn' | 'info'; text: string }[] }) {
  if (!list.length) return <p className="ok-line">✓ 거래 수, 2023년 전후 성적에 눈에 띄는 문제는 없어요</p>;
  return <ul className="warns">{list.map((w, i) => <li key={i} className={w.level}>{w.level === 'warn' ? '⚠ ' : 'ⓘ '}{w.text}</li>)}</ul>;
}
