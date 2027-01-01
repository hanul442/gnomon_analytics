// 수익 곡선: 내 계좌와 같은 돈을 코스피에 넣었을 때를 % 로 겹쳐 그려요. upto 까지만 그려서 재생하는 느낌을 줘요.
export interface Series { label: string; values: number[]; className: string }

export function Chart({ series, length, upto, labels, height = 180 }: { series: Series[]; length: number; upto: number; labels?: string[]; height?: number }) {
  const W = 640, H = height, P = { l: 44, r: 12, t: 12, b: 22 };
  const all = series.flatMap((s) => s.values.slice(0, Math.max(1, upto)));
  let lo = Math.min(0, ...all), hi = Math.max(0, ...all);
  if (hi - lo < 0.02) { const c = (hi + lo) / 2; lo = c - 0.01; hi = c + 0.01; }
  const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
  const n = Math.max(2, length);
  const x = (i: number) => P.l + (i / (n - 1)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
  const ticks = niceTicks(lo, hi, 4);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={series.map((s) => `${s.label} ${((s.values[upto - 1] ?? 0) * 100).toFixed(2)}%`).join(', ')}>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} className={v === 0 ? 'zero' : 'grid'} />
          <text x={P.l - 6} y={y(v) + 4} textAnchor="end">{`${v > 0 ? '+' : ''}${(v * 100).toFixed(Math.abs(hi - lo) < 0.06 ? 1 : 0)}%`}</text>
        </g>
      ))}
      {labels && [0, Math.floor((n - 1) / 2), n - 1].map((i) => labels[i] ? <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>{labels[i]}</text> : null)}
      {series.map((s) => {
        const pts = s.values.slice(0, Math.max(1, upto)).map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
        const last = s.values[Math.max(0, upto - 1)];
        return (
          <g key={s.label} className={s.className}>
            <polyline points={pts.join(' ')} fill="none" />
            {upto > 0 && last !== undefined && <circle cx={x(Math.max(0, upto - 1))} cy={y(last)} r={4} />}
          </g>
        );
      })}
    </svg>
  );
}

function niceTicks(lo: number, hi: number, k: number) {
  const raw = (hi - lo) / k;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(Math.round(v / step) * step);
  if (!out.some((v) => Math.abs(v) < 1e-12)) out.push(0);
  return out;
}
