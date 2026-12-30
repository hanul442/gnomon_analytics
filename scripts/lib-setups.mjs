// Sideways-box and pullback setups without the 52-week-high condition (한서님 12/30: "52주 고가가 너무 싫다,
// 횡보하거나 오르다 잠깐 떨어진 걸 사고 싶다", "variation 둬서 다 돌려봐", "이평선은 안보나").
// Shared by the screening pass and the contest pass of scripts/hackathon-strategies.mjs.
// Everything is decided at day t's close from data up to t; buying happens at the next open.

const MAS = [5, 20, 60, 120];
const BOX_N = [10, 20, 40];

export function prep(s, T) {
  const { C, H, L } = s;
  for (const n of MAS) {
    const a = new Float32Array(T).fill(NaN); let sum = 0, cnt = 0;
    for (let t = 0; t < T; t++) {
      if (Number.isNaN(C[t])) { sum = 0; cnt = 0; continue; }
      sum += C[t]; cnt++;
      if (cnt > n) { sum -= C[t - n]; cnt = n; }
      if (cnt === n) a[t] = sum / n;
    }
    s['ma' + n] = a;
  }
  for (const n of BOX_N) {
    const hi = new Float32Array(T).fill(NaN), lo = new Float32Array(T).fill(NaN);
    for (let t = n - 1; t < T; t++) {
      let h = -Infinity, l = Infinity, ok = true;
      for (let k = t - n + 1; k <= t; k++) { if (Number.isNaN(H[k]) || Number.isNaN(L[k])) { ok = false; break; } if (H[k] > h) h = H[k]; if (L[k] < l) l = L[k]; }
      if (ok) { hi[t] = h; lo[t] = l; }
    }
    s['bh' + n] = hi; s['bl' + n] = lo;
  }
  // the recent peak: highest close of the 10 sessions before today, and how much it rose over the 20 sessions before it
  s.pk = new Float32Array(T).fill(NaN); s.pkRise = new Float32Array(T).fill(NaN);
  for (let t = 31; t < T; t++) {
    let p = -1, v = -Infinity;
    for (let k = t - 10; k < t; k++) if (C[k] > v) { v = C[k]; p = k; }
    if (p < 20 || Number.isNaN(C[p - 20]) || !(v > 0)) continue;
    s.pk[t] = v; s.pkRise[t] = v / C[p - 20] - 1;
  }
}

// ---------- the variant grid
const BASES = [];
for (const n of BOX_N) for (const w of [0.05, 0.1, 0.15]) for (const entry of ['break', 'in', 'inlow']) BASES.push({ kind: 'box', n, w, entry });
for (const r of [0.1, 0.2, 0.3]) for (const d of [0.03, 0.05, 0.1, 0.15]) for (const entry of ['now', 'bull', 's5', 's20', 's60', 's120']) BASES.push({ kind: 'pb', r, d, entry });
export const OPTS = { flow: [0, 1], above: [0, 60, 120], slope: [0, 1], disp: [0, 0.03, 0.05] };
export const SETUPS = [];
for (let b = 0; b < BASES.length; b++) for (const flow of OPTS.flow) for (const above of OPTS.above) for (const slope of OPTS.slope) for (const disp of OPTS.disp) SETUPS.push({ id: SETUPS.length, b, ...BASES[b], flow, above, slope, disp });
export const setupId = (b, fi, ai, si, di) => (((b * 2 + fi) * 3 + ai) * 2 + si) * 3 + di;

const ENTRY = { break: '박스 위로 종가 돌파', in: '박스 안', inlow: '박스 아래쪽 절반', now: '바로', bull: '양봉 반등 확인', s5: '5일선 지지 확인', s20: '20일선 지지 확인', s60: '60일선 지지 확인', s120: '120일선 지지 확인' };
export function label(sp) {
  const base = sp.kind === 'box' ? `횡보 ${sp.n}일·폭 ±${Math.round(sp.w * 100)}%·${ENTRY[sp.entry]}` : `눌림: 20일 +${Math.round(sp.r * 100)}% 뒤 고점 -${Math.round(sp.d * 100)}~${Math.round((sp.d + 0.05) * 100)}%·${ENTRY[sp.entry]}`;
  const f = [sp.flow ? '외국인 순매수' : '', sp.above ? `${sp.above}일선 위` : '', sp.slope ? '20일선 상승' : '', sp.disp ? `20일선 ±${Math.round(sp.disp * 100)}% 안` : ''].filter(Boolean);
  return f.length ? `${base} + ${f.join('·')}` : base;
}

// which bases hold for stock s at day t (indexes into BASES)
export function basesAt(s, t) {
  const { O, C, L } = s, out = [];
  if (Number.isNaN(C[t]) || Number.isNaN(C[t - 1])) return out;
  for (let b = 0; b < BASES.length; b++) {
    const x = BASES[b];
    if (x.kind === 'box') {
      if (x.entry === 'break') {
        const hi = s['bh' + x.n][t - 1], lo = s['bl' + x.n][t - 1];
        if (!(hi > 0) || (hi - lo) / ((hi + lo) / 2) > 2 * x.w) continue;
        if (C[t] > hi) out.push(b);
      } else {
        const hi = s['bh' + x.n][t], lo = s['bl' + x.n][t];
        if (!(hi > 0) || (hi - lo) / ((hi + lo) / 2) > 2 * x.w) continue;
        if (x.entry === 'in' || C[t] <= (hi + lo) / 2) out.push(b);
      }
    } else {
      const pk = s.pk[t]; if (!(pk > 0) || !(s.pkRise[t] >= x.r)) continue;
      const dd = C[t] / pk - 1; if (!(dd <= -x.d && dd > -(x.d + 0.05))) continue;
      if (x.entry === 'now') out.push(b);
      else if (x.entry === 'bull') { if (C[t] > O[t] && C[t] > C[t - 1]) out.push(b); }
      else { const m = s['ma' + x.entry.slice(1)][t]; if (m > 0 && L[t] <= m * 1.01 && C[t] >= m) out.push(b); }
    }
  }
  return out;
}
// which filter options hold (index lists into OPTS)
export function optsAt(s, t) {
  const { C } = s, m20 = s.ma20[t];
  const fl = [0]; if (s.f20 && s.f20[t] > 0) fl.push(1);
  const ab = [0]; if (C[t] > s.ma60[t]) ab.push(1); if (C[t] > s.ma120[t]) ab.push(2);
  const sl = [0]; if (m20 > s.ma20[t - 5]) sl.push(1);
  const di = [0]; const dv = Math.abs(C[t] / m20 - 1); if (dv <= 0.03) di.push(1); if (dv <= 0.05) di.push(2);
  return [fl, ab, sl, di];
}
export function matches(s, t, sp) {
  if (!basesAt(s, t).includes(sp.b)) return false;
  const [fl, ab, sl, di] = optsAt(s, t);
  return fl.includes(OPTS.flow.indexOf(sp.flow)) && ab.includes(OPTS.above.indexOf(sp.above)) && sl.includes(OPTS.slope.indexOf(sp.slope)) && di.includes(OPTS.disp.indexOf(sp.disp));
}
// setups that differ from sp in exactly one setting (for the neighbour-stability check)
export function neighbours(sp) {
  return SETUPS.filter((x) => x.id !== sp.id && x.kind === sp.kind && ['n', 'w', 'entry', 'r', 'd', 'flow', 'above', 'slope', 'disp'].filter((k) => x[k] !== sp[k]).length === 1);
}
