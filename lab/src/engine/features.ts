// 지표 계산. 모든 값은 종목(row)마다 D일짜리 Float32Array 한 줄로, 한 번 계산하면 Market.cache에 보관해요.
// 정의는 scripts/hackathon-strategies.mjs(전략 조사)와 같아요. 기간(n)만 바꿀 수 있게 일반화했어요.
import type { Market } from './data.ts';

type F = Float32Array;
const nanArr = (m: Market) => new Float32Array(m.R * m.D).fill(NaN);

/** n일 단순 이동평균(창 안에 빠진 날이 있으면 NaN). */
export function ma(m: Market, n: number): F {
  return m.memo(`ma:${n}`, () => {
    const out = nanArr(m), { C, D } = m;
    for (let r = 0; r < m.R; r++) {
      const b = r * D; let s = 0, miss = 0;
      for (let d = 0; d < D; d++) {
        const c = C[b + d]; if (Number.isNaN(c)) miss++; else s += c;
        if (d >= n) { const o = C[b + d - n]; if (Number.isNaN(o)) miss--; else s -= o; }
        if (d >= n - 1 && miss === 0) out[b + d] = s / n;
      }
    }
    return out;
  });
}
/** 창 안 최고·최저 종가(빠진 날은 건너뜀). 창이 불러온 범위를 넘으면 NaN. */
function rollExt(m: Market, n: number, max: boolean, src: F, key: string): F {
  return m.memo(key, () => {
    const out = nanArr(m), { D } = m;
    const q = new Int32Array(D);
    for (let r = 0; r < m.R; r++) {
      const b = r * D; let h = 0, t = 0;
      for (let d = 0; d < D; d++) {
        const v = src[b + d];
        if (!Number.isNaN(v)) { while (t > h && (max ? src[b + q[t - 1]] <= v : src[b + q[t - 1]] >= v)) t--; q[t++] = d; }
        while (t > h && q[h] <= d - n) h++;
        if (d >= n - 1 && t > h) out[b + d] = src[b + q[h]];
      }
    }
    return out;
  });
}
export const hiC = (m: Market, n: number) => rollExt(m, n, true, m.C, `hiC:${n}`);
export const loC = (m: Market, n: number) => rollExt(m, n, false, m.C, `loC:${n}`);
export const hiH = (m: Market, n: number) => rollExt(m, n, true, m.H, `hiH:${n}`);
export const loL = (m: Market, n: number) => rollExt(m, n, false, m.L, `loL:${n}`);

/** 하루 전 값(배열을 하루 밀기). */
export function lag(m: Market, src: F, key: string, k = 1): F {
  return m.memo(`lag${k}:${key}`, () => {
    const out = nanArr(m), { D } = m;
    for (let r = 0; r < m.R; r++) { const b = r * D; out.set(src.subarray(b, b + D - k), b + k); }
    return out;
  });
}

export function rsi(m: Market, n: number): F {
  return m.memo(`rsi:${n}`, () => {
    const out = nanArr(m), { C, D } = m;
    for (let r = 0; r < m.R; r++) {
      const b = r * D; let ag = NaN, al = NaN, g0 = 0, l0 = 0, k = 0;
      for (let d = 1; d < D; d++) {
        const c = C[b + d], p = C[b + d - 1];
        if (Number.isNaN(c) || Number.isNaN(p)) continue;
        const x = c - p, g = Math.max(0, x), l = Math.max(0, -x);
        if (Number.isNaN(ag)) { g0 += g; l0 += l; k++; if (k === n) { ag = g0 / n; al = l0 / n; } else continue; } else { ag = (ag * (n - 1) + g) / n; al = (al * (n - 1) + l) / n; }
        out[b + d] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
      }
    }
    return out;
  });
}

/** 한 종목·하루 계산식을 모든 칸에 적용. need = 앞에 필요한 날 수. */
function each(m: Market, key: string, need: number, f: (b: number, d: number) => number): F {
  return m.memo(key, () => {
    const out = nanArr(m), { D } = m;
    for (let r = 0; r < m.R; r++) { const b = r * D; for (let d = need; d < D; d++) out[b + d] = f(b, d); }
    return out;
  });
}

export type FeatKey = 'ret' | 'hi' | 'lo' | 'gap' | 'slope' | 'rsi' | 'vol' | 'tv' | 'vr' | 'frn' | 'inst' | 'spike' | 'day' | 'body' | 'opengap' | 'cap' | 'price' | 'age';

/** 값 하나짜리 지표(비율은 0.05 = 5%). */
export function feature(m: Market, k: FeatKey, n: number): F {
  const { C, O, V } = m;
  switch (k) {
    case 'ret': return each(m, `ret:${n}`, n, (b, d) => C[b + d] / C[b + d - n] - 1);
    case 'hi': { const h = hiC(m, n); return each(m, `hi:${n}`, n - 1, (b, d) => C[b + d] / h[b + d] - 1); }
    case 'lo': { const l = loC(m, n); return each(m, `lo:${n}`, n - 1, (b, d) => C[b + d] / l[b + d] - 1); }
    case 'gap': { const a = ma(m, n); return each(m, `gap:${n}`, n - 1, (b, d) => C[b + d] / a[b + d] - 1); }
    case 'slope': { const a = ma(m, n); return each(m, `slope:${n}`, n + 4, (b, d) => a[b + d] / a[b + d - 5] - 1); }
    case 'rsi': return rsi(m, n);
    case 'vol': return m.memo(`vol:${n}`, () => {
      // 창 안(오늘 포함 n개)의 하루 로그 수익(이틀 다 있는 날만) 표준편차, 3분의 2 넘게 있어야
      const out = nanArr(m), { D } = m, need = Math.floor((n * 2) / 3), L = new Float64Array(D), ok = new Uint8Array(D);
      for (let r = 0; r < m.R; r++) {
        const b = r * D; let s = 0, q = 0, c2 = 0;
        for (let d = 1; d < D; d++) {
          const a = C[b + d], p = C[b + d - 1];
          if (!Number.isNaN(a) && !Number.isNaN(p)) { const l = Math.log(a / p); L[d] = l; ok[d] = 1; s += l; q += l * l; c2++; } else ok[d] = 0;
          const o = d - n; if (o >= 1 && ok[o]) { s -= L[o]; q -= L[o] * L[o]; c2--; }
          if (d >= n && c2 > need) { const mu = s / c2; out[b + d] = Math.sqrt(Math.max(0, q / c2 - mu * mu)); }
        }
      }
      return out;
    });
    case 'tv': return m.memo(`tv:${n}`, () => {
      const out = nanArr(m), { D } = m;
      for (let r = 0; r < m.R; r++) {
        const b = r * D; let s = 0, miss = 0;
        for (let d = 0; d < D; d++) {
          const v = C[b + d] * V[b + d]; if (Number.isNaN(v)) miss++; else s += v;
          if (d >= n) { const o = C[b + d - n] * V[b + d - n]; if (Number.isNaN(o)) miss--; else s -= o; }
          if (d >= n - 1 && miss === 0) out[b + d] = s / n;
        }
      }
      return out;
    });
    case 'vr': return m.memo(`vr:${n}`, () => {
      // 오늘 거래량 ÷ 어제까지 n일 평균(빠진 날이 있으면 NaN)
      const out = nanArr(m), { D } = m;
      for (let r = 0; r < m.R; r++) {
        const b = r * D; let s = 0, miss = 0;
        for (let d = 0; d < D; d++) {
          if (d >= n) { const v = V[b + d], pv = s; if (miss === 0 && pv > 0) out[b + d] = v / (pv / n); }
          const add = V[b + d]; if (Number.isNaN(add)) miss++; else s += add;
          if (d - n >= 0) { const o = V[b + d - n]; if (Number.isNaN(o)) miss--; else s -= o; }
        }
      }
      return out;
    });
    case 'frn': case 'inst': return m.memo(`${k}:${n}`, () => {
      const out = nanArr(m), { D } = m, src = k === 'frn' ? m.FN : m.IN, need = Math.ceil(n * 0.75);
      for (let r = 0; r < m.R; r++) {
        const fr = m.flowRow[r]; if (fr < 0) continue;
        const b = r * D, fb = fr * D; let f = 0, cnt = 0, vs = 0, missC = 0;
        for (let d = 0; d < D; d++) {
          const c = C[b + d]; if (Number.isNaN(c)) missC++; else vs += V[b + d];
          const y = src[fb + d]; if (!Number.isNaN(y)) { f += y; cnt++; }
          const o = d - n;
          if (o >= 0) { if (Number.isNaN(C[b + o])) missC--; else vs -= V[b + o]; const z = src[fb + o]; if (!Number.isNaN(z)) { f -= z; cnt--; } }
          if (d >= n - 1 && missC === 0 && cnt >= need && vs > 0) out[b + d] = f / vs;
        }
      }
      return out;
    });
    case 'spike': return m.memo(`spike:${n}`, () => {
      // 창 안(오늘 포함 n개) 하루 상승 중 가장 큰 것(없으면 0)
      const out = nanArr(m), { D } = m, L = new Float64Array(D), q = new Int32Array(D);
      for (let r = 0; r < m.R; r++) {
        const b = r * D; let h = 0, t = 0;
        for (let d = 1; d < D; d++) {
          const a = C[b + d], p = C[b + d - 1];
          if (!Number.isNaN(a) && !Number.isNaN(p)) { L[d] = Math.log(a / p); while (t > h && L[q[t - 1]] <= L[d]) t--; q[t++] = d; }
          while (t > h && q[h] <= d - n) h++;
          if (d >= n) out[b + d] = Math.exp(t > h ? Math.max(0, L[q[h]]) : 0) - 1;
        }
      }
      return out;
    });
    case 'day': return each(m, 'day', 1, (b, d) => C[b + d] / C[b + d - 1] - 1);
    case 'body': return each(m, 'body', 0, (b, d) => C[b + d] / O[b + d] - 1);
    case 'opengap': return each(m, 'opengap', 1, (b, d) => O[b + d] / C[b + d - 1] - 1);
    case 'cap': return m.memo('cap', () => { const out = nanArr(m), { D } = m; for (let r = 0; r < m.R; r++) { const sh = m.meta.shares[m.ids[r]]; if (!sh) continue; const b = r * D; for (let d = 0; d < D; d++) out[b + d] = (C[b + d] * sh) / 1e8; } return out; });
    case 'price': return C;
    case 'age': return m.memo('age', () => { const out = nanArr(m); for (let i = 0; i < out.length; i++) out[i] = m.age[i]; return out; });
  }
}

/** 지수 n일선(1 코스피, 2 코스닥). */
const idxCache = new WeakMap<Market, Map<string, Float64Array>>();
export function indexMA(m: Market, idx: number, n: number): Float64Array {
  let c = idxCache.get(m); if (!c) { c = new Map(); idxCache.set(m, c); }
  const hit = c.get(`${idx}:${n}`); if (hit) return hit;
  const v = indexMAnow(m, idx, n); c.set(`${idx}:${n}`, v); return v;
}
function indexMAnow(m: Market, idx: number, n: number): Float64Array {
  const src = idx === 2 ? m.QC : m.KC, out = new Float64Array(m.T).fill(NaN);
  let s = 0;
  for (let t = 0; t < m.T; t++) { s += src[t]; if (t >= n) s -= src[t - n]; if (t >= n - 1) out[t] = s / n; }
  return out;
}

/** 출렁임: N일 평균 진폭(ATR)을 종가로 나눈 값(0.03 = 하루에 3%쯤 움직임). */
export function atrPct(m: Market, n: number): F {
  return m.memo(`atrp:${n}`, () => {
    const out = nanArr(m), { H, L, C, D } = m;
    for (let r = 0; r < m.R; r++) {
      const b = r * D; let s = 0, cnt = 0;
      const tr = (d: number) => { const h = H[b + d], l = L[b + d], pc = C[b + d - 1]; if (Number.isNaN(h) || Number.isNaN(l) || Number.isNaN(pc)) return NaN; return Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)); };
      for (let d = 1; d < D; d++) {
        const x = tr(d); if (Number.isNaN(x)) { s = 0; cnt = 0; continue; }
        s += x; cnt++;
        if (cnt > n) { const y = tr(d - n); if (!Number.isNaN(y)) s -= y; cnt = n; }
        if (cnt === n && C[b + d] > 0) out[b + d] = s / n / C[b + d];
      }
    }
    return out;
  });
}
