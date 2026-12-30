// 숫자 범위로 한 번에 돌리기: 설정 숫자 하나(또는 두 개)를 범위로 정해 칸마다 전체 시험을 돌리고 색깔 표로 보여 줘요.
// 칸을 누르면 그 숫자로 바뀌어요. 제일 좋은 칸 주변이 나쁘면 우연일 수 있다고 알려 줘요.
import { useMemo, useState } from 'react';
import type { Market } from '../engine/data';
import { ATR_DEF, FEAT_BY, featLabel, type Config } from '../engine/engine';
import type { FeatKey } from '../engine/features';
import { SIG_BY } from '../engine/signals';
import { batch, type Batch } from '../engine/stats';
import { DotOrb } from '../ui/DotOrb';
import { Num } from '../ui/Num';
import { pct, plainPct } from '../ui/format';

interface P { id: string; label: string; unit: string; get: (c: Config) => number; set: (c: Config, v: number) => Config; from: number; to: number; step: number }
function params(c: Config): P[] {
  const ak = (id: 'stopK' | 'tpK' | 'trailK', label: string, from: number, to: number): P => ({ id, label, unit: '배', get: (x) => ({ ...ATR_DEF, ...(x.atr ?? {}) })[id], set: (x, v) => ({ ...x, atr: { ...ATR_DEF, ...(x.atr ?? {}), [id]: v } }), from, to, step: 0.5 });
  const l: P[] = c.exit === 'atr' ? [ak('stopK', '자동 손절 배수(출렁임×)', 1, 4), ak('trailK', '자동 꺾이면 팔기 배수', 1.5, 5), ak('tpK', '자동 익절 배수', 1.5, 6)] : [];
  l.push(
    { id: 'stop', label: '손절', unit: '%', get: (x) => x.stop * 100, set: (x, v) => ({ ...x, stop: v / 100 }), from: 3, to: 12, step: 1 },
    { id: 'hold', label: '최대 보유', unit: '일', get: (x) => x.hold, set: (x, v) => ({ ...x, hold: Math.round(v) }), from: 3, to: 15, step: 2 },
    { id: 'tp', label: '익절', unit: '%', get: (x) => x.tp * 100, set: (x, v) => ({ ...x, tp: v / 100 }), from: 0, to: 25, step: 5 },
    { id: 'trail', label: '고점 대비 팔기', unit: '%', get: (x) => x.trail * 100, set: (x, v) => ({ ...x, trail: v / 100 }), from: 0, to: 15, step: 3 },
    { id: 'risk', label: '거래당 위험', unit: '%', get: (x) => x.risk * 100, set: (x, v) => ({ ...x, risk: v / 100 }), from: 1, to: 4, step: 0.5 },
    { id: 'slots', label: '동시에 들 종목', unit: '종목', get: (x) => x.slots, set: (x, v) => ({ ...x, slots: Math.round(v) }), from: 2, to: 8, step: 1 },
    { id: 'top', label: '거래대금 상위', unit: '종목', get: (x) => x.range.top, set: (x, v) => ({ ...x, range: { ...x.range, top: Math.round(v) } }), from: 50, to: 400, step: 50 },
    { id: 'minTv', label: '최소 거래대금', unit: '억', get: (x) => x.range.minTv, set: (x, v) => ({ ...x, range: { ...x.range, minTv: v } }), from: 0, to: 50, step: 10 },
    { id: 'regimeN', label: '시장 이평선', unit: '일', get: (x) => x.regime.n, set: (x, v) => ({ ...x, regime: { ...x.regime, on: true, n: Math.round(v) } }), from: 20, to: 120, step: 20 },
    { id: 'halt', label: '브레이크 멈춤 기준', unit: '%', get: (x) => x.halt * 100, set: (x, v) => ({ ...x, halt: v / 100 }), from: 3, to: 10, step: 1 },
    { id: 'window', label: '대회 길이', unit: '일', get: (x) => x.window, set: (x, v) => ({ ...x, window: Math.round(v) }), from: 5, to: 30, step: 5 },
  );
  if (c.exit === 'atr') for (const id of ['stop', 'tp', 'trail']) l.splice(l.findIndex((x) => x.id === id), 1);
  c.rank.forEach((r, i) => { if (FEAT_BY[r.k].n !== undefined) l.push({ id: `rank${i}`, label: `줄세우기: ${FEAT_BY[r.k].label} 기간`, unit: '일', get: (x) => x.rank[i]?.n ?? r.n, set: (x, v) => ({ ...x, rank: x.rank.map((y, j) => (j === i ? { ...y, n: Math.round(v) } : y)) }), from: Math.max(5, Math.round(r.n / 2)), to: r.n * 2, step: Math.max(1, Math.round(r.n / 4)) }); });
  c.filters.forEach((f, i) => {
    const fd = FEAT_BY[f.k as FeatKey];
    if (!fd) return;
    l.push({ id: `fv${i}`, label: `거르기: ${featLabel(fd.k, f.n)} 값`, unit: fd.unit, get: (x) => x.filters[i]?.v ?? f.v, set: (x, v) => ({ ...x, filters: x.filters.map((y, j) => (j === i ? { ...y, v } : y)) }), from: f.v - 10, to: f.v + 10, step: 5 });
    if (fd.n !== undefined) l.push({ id: `fn${i}`, label: `거르기: ${fd.label} 기간`, unit: '일', get: (x) => x.filters[i]?.n ?? f.n, set: (x, v) => ({ ...x, filters: x.filters.map((y, j) => (j === i ? { ...y, n: Math.round(v) } : y)) }), from: Math.max(2, Math.round(f.n / 2)), to: f.n * 2, step: Math.max(1, Math.round(f.n / 4)) });
  });
  c.signals.forEach((s, i) => SIG_BY[s.k].params.forEach((p, j) => l.push({ id: `s${i}p${j}`, label: `신호 ${SIG_BY[s.k].label}: ${p.label}`, unit: p.unit ?? '', get: (x) => x.signals[i]?.p[j] ?? p.def, set: (x, v) => ({ ...x, signals: x.signals.map((y, k) => (k === i ? { ...y, p: y.p.map((z, q) => (q === j ? v : z)) } : y)) }), from: Math.max(p.min ?? 0, p.def / 2), to: p.def * 2 || 1, step: Math.max(p.step ?? 1, Math.round(p.def / 4)) })));
  return l;
}
const range = (a: number, b: number, s: number) => { const out: number[] = []; if (!(s > 0)) return [a]; for (let v = a; v <= b + 1e-9 && out.length < 13; v += s) out.push(Math.round(v * 1000) / 1000); return out; };
type Metric = 'all' | 'pre' | 'post' | 'loss';
const METRICS: [Metric, string][] = [['all', '평균 수익'], ['post', '2023년부터'], ['pre', '2023년 전'], ['loss', '-5% 넘게 잃은 비율']];
const val = (b: Batch, k: Metric) => (k === 'loss' ? b.mine.all.lossOver5 : b.mine[k].n ? b.mine[k].meanRet : NaN);

export function Sweep({ m, c, onApply }: { m: Market; c: Config; onApply: (c: Config) => void }) {
  const ps = useMemo(() => params(c), [c]);
  const [ia, setIa] = useState('stop');
  const [ib, setIb] = useState('');
  const A = ps.find((p) => p.id === ia) ?? ps[0], B = ps.find((p) => p.id === ib && p.id !== A.id);
  const [ra, setRa] = useState<[number, number, number]>([A.from, A.to, A.step]);
  const [rb, setRb] = useState<[number, number, number]>([B?.from ?? 0, B?.to ?? 0, B?.step ?? 1]);
  const [metric, setMetric] = useState<Metric>('all');
  const [res, setRes] = useState<{ a: number[]; b: number[]; cells: Batch[][]; A: P; B?: P } | null>(null);
  const [busy, setBusy] = useState('');
  const pickA = (id: string) => { setIa(id); const p = ps.find((x) => x.id === id)!; setRa([p.from, p.to, p.step]); };
  const pickB = (id: string) => { setIb(id); const p = ps.find((x) => x.id === id); if (p) setRb([p.from, p.to, p.step]); };
  const av = range(...ra), bv = B ? range(...rb) : [NaN];
  const n = av.length * bv.length;
  const go = () => {
    const cells: Batch[][] = av.map(() => []);
    let k = 0;
    const step = () => {
      if (k >= n) { setRes({ a: av, b: bv, cells, A, B }); setBusy(''); return; }
      const i = Math.floor(k / bv.length), j = k % bv.length;
      setBusy(`${k + 1}/${n}칸`);
      window.setTimeout(() => {
        let x = A.set(c, av[i]); if (B) x = B.set(x, bv[j]);
        cells[i][j] = batch(m, x, { rivals: false });
        k++; step();
      }, 15);
    };
    step();
  };
  let warn = '';
  if (res) {
    let best = -Infinity, bi = 0, bj = 0;
    res.cells.forEach((row, i) => row.forEach((b, j) => { const v = val(b, metric) * (metric === 'loss' ? -1 : 1); if (v > best) { best = v; bi = i; bj = j; } }));
    const nb: number[] = [];
    for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) { const b = res.cells[bi + di]?.[bj + dj]; if (b) nb.push(val(b, metric) * (metric === 'loss' ? -1 : 1)); }
    const mean = nb.reduce((a, x) => a + x, 0) / (nb.length || 1);
    if (nb.length && Number.isFinite(best) && best - mean > Math.max(0.002, Math.abs(best) * 0.5)) warn = '제일 좋은 칸 바로 옆 칸들이 훨씬 나빠요. 그 숫자에 딱 맞춘 우연일 수 있어요.';
  }
  const all = res ? res.cells.flat().map((b) => val(b, metric)).filter(Number.isFinite) : [];
  const mx = Math.max(1e-6, ...all.map(Math.abs));
  const fmt = (v: number) => (metric === 'loss' ? plainPct(v) : pct(v));
  const color = (v: number) => { if (!Number.isFinite(v)) return {}; const s = metric === 'loss' ? -v : v; const a = Math.min(1, Math.abs(s) / (metric === 'loss' ? Math.max(...all) || 1 : mx)); return { background: s >= 0 ? `rgba(255,90,95,${0.12 + a * 0.6})` : `rgba(79,141,255,${0.12 + a * 0.6})` }; };
  const isCur = (i: number, j: number) => res && Math.abs(res.A.get(c) - res.a[i]) < 1e-9 && (!res.B || Math.abs(res.B.get(c) - res.b[j]) < 1e-9);
  return (
    <section className="card sweep">
      <h2>숫자 범위로 한 번에 돌리기</h2>
      <p className="hint">지금 화면 전략에서 숫자 하나나 두 개만 바꿔 가며 칸마다 전체 시험을 돌려요(빠르게 하려고 1등 확률은 빼요). 칸을 누르면 그 숫자로 바뀌어요.</p>
      <div className="frow">
        <label className="add-sel">바꿀 숫자 1<select value={A.id} onChange={(e) => pickA(e.target.value)}>{ps.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
      </div>
      <div className="frow">
        <Num label="부터" value={ra[0]} unit={A.unit} onChange={(v) => setRa([v, ra[1], ra[2]])} />
        <Num label="까지" value={ra[1]} unit={A.unit} onChange={(v) => setRa([ra[0], v, ra[2]])} />
        <Num label="간격" value={ra[2]} unit={A.unit} min={0.001} onChange={(v) => setRa([ra[0], ra[1], v])} />
      </div>
      <div className="frow">
        <label className="add-sel">바꿀 숫자 2(없어도 돼요)<select value={B?.id ?? ''} onChange={(e) => pickB(e.target.value)}><option value="">없음</option>{ps.filter((p) => p.id !== A.id).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
      </div>
      {B && <div className="frow">
        <Num label="부터" value={rb[0]} unit={B.unit} onChange={(v) => setRb([v, rb[1], rb[2]])} />
        <Num label="까지" value={rb[1]} unit={B.unit} onChange={(v) => setRb([rb[0], v, rb[2]])} />
        <Num label="간격" value={rb[2]} unit={B.unit} min={0.001} onChange={(v) => setRb([rb[0], rb[1], v])} />
      </div>}
      <div className="row">
        <button type="button" className="primary" disabled={!!busy || n > 60} onClick={go}>{busy ? '돌리는 중' : `${n}칸 돌리기`}</button>
        {busy && <><DotOrb state="solving" className="orb-xs" /><span className="hint">{busy}</span></>}
        {n > 60 && <span className="hint">칸이 60개를 넘어요. 간격을 넓혀 주세요.</span>}
      </div>
      {res && (<>
        <div className="row"><span className="flbl" style={{ width: 'auto' }}>색깔 기준</span>
          <div className="seg small">{METRICS.map(([k, l]) => <button type="button" key={k} className={metric === k ? 'on' : ''} onClick={() => setMetric(k)}>{l}</button>)}</div>
        </div>
        <div className="tscroll"><table className="heat">
          <thead><tr><th>{res.A.label}{res.B ? ` ↓ / ${res.B.label} →` : ''}</th>{res.B ? res.b.map((v) => <th key={v}>{v}{res.B!.unit}</th>) : <th>{METRICS.find((x) => x[0] === metric)![1]}</th>}</tr></thead>
          <tbody>{res.a.map((a, i) => (
            <tr key={a}><th>{a}{res.A.unit}</th>{res.cells[i].map((b, j) => (
              <td key={j}><button type="button" className={isCur(i, j) ? 'cur' : ''} style={color(val(b, metric))} onClick={() => { let x = res.A.set(c, a); if (res.B) x = res.B.set(x, res.b[j]); onApply(x); }} title={`매수 ${b.mine.all.tradesPer.toFixed(1)}번/대회`}>{fmt(val(b, metric))}</button></td>
            ))}</tr>
          ))}</tbody>
        </table></div>
        {warn && <p className="warn-line">⚠ {warn}</p>}
        <p className="hint">빨강은 좋고 파랑은 나빠요. 테두리 칸이 지금 숫자예요. 여러 칸을 돌릴수록 운 좋은 칸이 섞이기 쉬우니, 주변 칸도 고르게 좋은 곳을 고르세요.</p>
      </>)}
    </section>
  );
}
