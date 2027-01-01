// 거래 하나를 그 종목 일봉 위에 그려요: 산 자리(▲), 판 자리(▼), 손절선·익절선·산 값.
import type { Market } from '../engine/data';
import { exitOf, type Config, type Trade } from '../engine/engine';
import { dot, pct, won } from './format';

export function TradeChart({ m, c, buy, sells }: { m: Market; c: Config; buy: Trade; sells: Trade[] }) {
  const [lo0, hi0] = m.span();
  const endT = sells.length ? sells[sells.length - 1].t : Math.min(hi0, buy.t + c.hold);
  const a = Math.max(lo0, buy.t - 40), b = Math.min(hi0, endT + 10);
  const days: { t: number; o: number; h: number; l: number; c: number }[] = [];
  for (let t = a; t <= b; t++) { const o = m.O_(buy.id, t), h = m.H_(buy.id, t), l = m.L_(buy.id, t), cl = m.C_(buy.id, t); if (!Number.isNaN(cl)) days.push({ t, o, h, l, c: cl }); }
  if (days.length < 2) return <p className="empty">이 종목은 그 기간 차트가 없어요</p>;
  const ex = exitOf(m, c, buy.id, buy.t - 1);
  const entry = buy.px, stop = ex.stop > 0 ? entry * (1 - ex.stop) : NaN, tp = ex.tp > 0 ? entry * (1 + ex.tp) : NaN;
  const levels = [entry, stop, tp].filter((x) => Number.isFinite(x));
  let lo = Math.min(...days.map((d) => d.l), ...levels), hi = Math.max(...days.map((d) => d.h), ...levels);
  const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
  const W = 640, H = 280, P = { l: 58, r: 10, t: 14, b: 24 };
  const n = days.length, bw = (W - P.l - P.r) / n;
  const x = (i: number) => P.l + bw * (i + 0.5);
  const y = (v: number) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
  const idx = (t: number) => days.findIndex((d) => d.t >= t);
  const bi = idx(buy.t);
  const line = (v: number, cls: string, label: string) => Number.isFinite(v) ? (
    <g className={`lvl ${cls}`}>
      <line x1={x(Math.max(0, bi)) - bw / 2} x2={W - P.r} y1={y(v)} y2={y(v)} />
      <text x={P.l - 6} y={y(v) + 4} textAnchor="end">{label}</text>
    </g>
  ) : null;
  const total = sells.reduce((s, t) => s + (t.pnl ?? 0), 0), cost = sells.reduce((s, t) => s + t.amount - (t.pnl ?? 0), 0);
  return (
    <figure className="tchart">
      <figcaption>
        <b>{m.name(buy.id)}</b> <small>{m.sym(buy.id)}</small>
        <span>{dot(m.cal[buy.t])} 매수 {won(buy.px)}원{sells.length ? ` → ${dot(m.cal[sells[sells.length - 1].t])} 매도` : ' · 아직 들고 있음'}</span>
        {sells.length > 0 && <span className={total >= 0 ? 'up' : 'down'}>{pct(total / (cost || 1))}</span>}
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${m.name(buy.id)} 일봉과 매수·매도 자리`}>
        {[0, 0.5, 1].map((f) => { const v = lo + (hi - lo) * f; return <g key={f}><line className="grid" x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} /><text className="ax" x={W - P.r} y={y(v) - 3} textAnchor="end">{won(v)}</text></g>; })}
        {days.map((d, i) => (
          <g key={d.t} className={d.c >= d.o ? 'cu' : 'cd'}>
            <line x1={x(i)} x2={x(i)} y1={y(d.h)} y2={y(d.l)} />
            <rect x={x(i) - bw * 0.35} width={Math.max(1, bw * 0.7)} y={y(Math.max(d.o, d.c))} height={Math.max(1, Math.abs(y(d.o) - y(d.c)))} />
          </g>
        ))}
        {line(entry, 'entry', '산 값')}
        {line(stop, 'stop', '손절')}
        {line(tp, 'tp', '익절')}
        {bi >= 0 && <g className="mk buy"><path d={`M${x(bi)},${y(days[bi].l) + 6} l-7,12 h14 z`} /><text x={x(bi)} y={Math.min(H - 4, y(days[bi].l) + 30)} textAnchor="middle">매수</text></g>}
        {sells.map((s, k) => { const i = idx(s.t); if (i < 0) return null; return <g key={k} className="mk sell"><path d={`M${x(i)},${y(days[i].h) - 6} l-7,-12 h14 z`} /><text x={x(i)} y={Math.max(12, y(days[i].h) - 22)} textAnchor="middle">매도</text></g>; })}
        <text className="ax" x={P.l} y={H - 6}>{dot(m.cal[days[0].t]).slice(2)}</text>
        <text className="ax" x={W - P.r} y={H - 6} textAnchor="end">{dot(m.cal[days[n - 1].t]).slice(2)}</text>
      </svg>
      <p className="hint">{buy.why}{sells.map((s) => ` · ${s.why}`).join('')}</p>
    </figure>
  );
}

/** 거래 목록에서 하나를 고르면 그 매수와 이어진 매도들을 찾아요. */
export function roundTrip(trades: Trade[], pick: Trade): { buy: Trade; sells: Trade[] } | null {
  const pi = trades.indexOf(pick);
  // 고른 거래에서 거꾸로 가며 이 종목을 처음 산 거래(그 전엔 들고 있지 않던 때)를 찾아요
  let start = -1, held = 0;
  for (let i = pi; i >= 0; i--) {
    const t = trades[i]; if (t.id !== pick.id) continue;
    if (t.side === 'sell' && i !== pi) break;
    if (t.side === 'buy') start = i;
  }
  if (start < 0) return null;
  const sells: Trade[] = [];
  for (let i = start; i < trades.length; i++) {
    const t = trades[i]; if (t.id !== pick.id) continue;
    if (t.side === 'buy') held += t.qty; else { held -= t.qty; sells.push(t); if (held <= 1e-9) break; }
  }
  return { buy: trades[start], sells };
}
