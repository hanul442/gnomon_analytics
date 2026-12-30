// 진입 신호와 예/아니오 조건. 신호마다 숫자(기간·폭)를 바꿀 수 있고, 같은 숫자면 한 번만 계산해요.
// 기본 숫자는 전략 조사(scripts/hackathon-strategies.mjs)의 정의와 같아요.
import type { Market } from './data.ts';
import { feature, hiC, hiH, lag, loL, ma, rsi } from './features.ts';

export interface Param { label: string; def: number; unit?: string; min?: number; max?: number; step?: number }
export interface SigDef { k: SigKey; label: string; group: string; hint: string; params: Param[] }
export type SigKey = 'harami' | 'engulf' | 'hammer' | 'mstar' | 'fvg' | 'ob' | 'sweep' | 'cross' | 'maBounce' | 'support' | 'breakout' | 'box' | 'boxIn' | 'pull' | 'combo' | 'rsiUp' | 'rsiDip' | 'gapUp';

const SLIDE: Param[] = [{ label: '앞서 빠진 폭', def: 3, unit: '%' }, { label: '빠진 기간', def: 5, unit: '일', min: 2 }];
export const SIGS: SigDef[] = [
  { k: 'harami', label: '양봉 잉태형', group: '캔들', hint: '빠지던 중 큰 음봉 안에 작은 양봉', params: [...SLIDE, { label: '음봉 크기', def: 2, unit: '%' }] },
  { k: 'engulf', label: '상승 장악형', group: '캔들', hint: '빠지던 중 양봉이 전날 음봉을 다 덮음', params: [...SLIDE] },
  { k: 'hammer', label: '망치형', group: '캔들', hint: '빠지던 중 아래꼬리가 긴 캔들', params: [...SLIDE, { label: '아래꼬리', def: 60, unit: '%' }, { label: '윗꼬리 최대', def: 15, unit: '%' }] },
  { k: 'mstar', label: '샛별형', group: '캔들', hint: '큰 음봉 → 작은 캔들 → 양봉', params: [...SLIDE, { label: '음봉 크기', def: 2, unit: '%' }] },
  { k: 'gapUp', label: '갭 상승 후 지킴', group: '캔들', hint: '시가가 전날보다 높게 떠서 양봉으로 마감', params: [{ label: '갭 크기', def: 2, unit: '%' }] },
  { k: 'fvg', label: 'FVG 되돌림', group: 'ICT', hint: '급등이 남긴 빈 가격대로 내려왔다가 지킴', params: [{ label: '급등 캔들', def: 3, unit: '%' }, { label: '유효 기간', def: 20, unit: '일', min: 1 }] },
  { k: 'ob', label: '오더블록 되돌림', group: 'ICT', hint: '돌파 직전 마지막 음봉 자리로 되돌림', params: [{ label: '돌파 기준 기간', def: 20, unit: '일', min: 2 }, { label: '유효 기간', def: 30, unit: '일', min: 1 }, { label: '음봉 찾는 범위', def: 10, unit: '일', min: 1 }] },
  { k: 'sweep', label: '유동성 사냥', group: 'ICT', hint: 'N일 저점을 잠깐 깼다가 양봉으로 회복', params: [{ label: '저점 기간', def: 20, unit: '일', min: 2 }] },
  { k: 'cross', label: '골든크로스', group: '이평선', hint: '짧은 선이 긴 선을 위로 뚫음', params: [{ label: '짧은 선', def: 5, unit: '일', min: 1 }, { label: '긴 선', def: 20, unit: '일', min: 2 }, { label: '긴 선 오름 조건(1=켬)', def: 1, min: 0, max: 1 }] },
  { k: 'maBounce', label: '이평선 지지 반등', group: '이평선', hint: '오르는 N일선에 닿고 양봉', params: [{ label: '이평선', def: 20, unit: '일', min: 2 }, { label: '닿는 폭', def: 1, unit: '%' }, { label: '그 위에 있어야 할 선(0=안 봄)', def: 60, unit: '일', min: 0 }] },
  { k: 'support', label: '지지선 지킴', group: '지지·저항', hint: 'N일 저점 근처에서 반등', params: [{ label: '저점 기간', def: 60, unit: '일', min: 2 }, { label: '닿는 폭', def: 2, unit: '%' }] },
  { k: 'breakout', label: '고점 돌파+거래량', group: '지지·저항', hint: 'N일 고점을 종가로 뚫음', params: [{ label: '고점 기간', def: 60, unit: '일', min: 2 }, { label: '거래량 배수(0=안 봄)', def: 1.5, unit: '배', min: 0, step: 0.1 }] },
  { k: 'boxIn', label: '횡보 박스 안', group: '횡보·눌림', hint: 'N일 고가·저가 폭이 좁은 박스 안에 있음', params: [{ label: '박스 기간', def: 40, unit: '일', min: 3 }, { label: '폭 ±', def: 5, unit: '%' }, { label: '위치(0=어디든, 1=아래쪽 절반)', def: 0, min: 0, max: 1 }] },
  { k: 'box', label: '횡보 박스 위로 돌파', group: '횡보·눌림', hint: '어제까지 N일 박스 고가를 종가로 뚫음', params: [{ label: '박스 기간', def: 40, unit: '일', min: 3 }, { label: '폭 ±', def: 5, unit: '%' }, { label: '거래량 배수(0=안 봄)', def: 0, unit: '배', min: 0, step: 0.1 }] },
  { k: 'pull', label: '오른 뒤 눌림', group: '횡보·눌림', hint: '최근 10일 고점이 그 전 20일 동안 오른 뒤, 고점에서 조금 내려옴', params: [{ label: '앞서 오른 폭', def: 10, unit: '%' }, { label: '고점 대비 하락 최소', def: 3, unit: '%' }, { label: '하락 최대', def: 8, unit: '%' }, { label: '확인(0=바로, 1=양봉, 5·20·60·120=그 이평선 지지)', def: 1, min: 0 }] },
  { k: 'combo', label: '한서님 조합(오더블록+잉태형+마더 돌파)', group: 'ICT', hint: '오더블록 안 양봉 잉태형 → 마더 캔들 선 돌파 → (지지 확인)', params: [{ label: '마더 음봉 크기', def: 2, unit: '%' }, { label: '기준선(0=마더 고점, 1=몸통 절반)', def: 0, min: 0, max: 1 }, { label: '들어가는 때(0=지지 확인, 1=돌파 때)', def: 0, min: 0, max: 1 }] },
  { k: 'rsiUp', label: 'RSI 회복', group: 'RSI', hint: 'RSI가 기준선을 아래에서 위로', params: [{ label: 'RSI 기간', def: 14, unit: '일', min: 2 }, { label: '기준선', def: 30 }] },
  { k: 'rsiDip', label: 'RSI 짧은 눌림', group: 'RSI', hint: 'RSI가 아주 낮지만 긴 이평선 위', params: [{ label: 'RSI 기간', def: 2, unit: '일', min: 2 }, { label: '기준선', def: 10 }, { label: '이평선', def: 200, unit: '일', min: 2 }] },
];
export const SIG_BY = Object.fromEntries(SIGS.map((s) => [s.k, s])) as Record<SigKey, SigDef>;

/** 신호가 난 날 1. p는 SIGS의 params 순서대로(%는 그대로 숫자, 예: 3 = 3%). */
export function signal(m: Market, k: SigKey, p: number[]): Uint8Array {
  return m.memo(`sig:${k}:${p.join(',')}`, () => {
    const { O, H, L, C, D, R } = m, out = new Uint8Array(R * D);
    const pct = (x: number) => x / 100;
    const ok = (b: number, d: number, back: number) => { if (d - back < 0) return false; for (let x = d - back; x <= d; x++) if (Number.isNaN(C[b + x]) || Number.isNaN(O[b + x])) return false; return true; };
    if (k === 'harami' || k === 'engulf' || k === 'hammer' || k === 'mstar') {
      const drop = pct(p[0]), days = Math.max(2, Math.round(p[1]));
      for (let r = 0; r < R; r++) {
        const b = r * D;
        for (let d = days + 2; d < D; d++) {
          if (!ok(b, d, days + 2)) continue;
          const i = b + d, dn = C[i - 1] / C[i - 1 - days] - 1, bear1 = O[i - 1] - C[i - 1], body = C[i] - O[i], rng = H[i] - L[i];
          let hit = false;
          if (k === 'harami') hit = dn <= -drop && bear1 >= pct(p[2]) * C[i - 1] && body > 0 && O[i] >= C[i - 1] && C[i] <= O[i - 1] && body < bear1;
          else if (k === 'engulf') hit = dn <= -drop && bear1 > 0 && body > 0 && O[i] <= C[i - 1] && C[i] >= O[i - 1] && body > bear1;
          else if (k === 'hammer') hit = dn <= -drop && rng > 0 && Math.min(O[i], C[i]) - L[i] >= pct(p[2]) * rng && H[i] - Math.max(O[i], C[i]) <= pct(p[3]) * rng;
          else { const bear2 = O[i - 2] - C[i - 2]; hit = C[i - 2] / C[i - 2 - days] - 1 <= -drop && bear2 >= pct(p[2]) * C[i - 2] && Math.abs(C[i - 1] - O[i - 1]) <= 0.4 * bear2 && Math.max(O[i - 1], C[i - 1]) <= C[i - 2] * 1.005 && body > 0 && C[i] >= (O[i - 2] + C[i - 2]) / 2; }
          if (hit) out[i] = 1;
        }
      }
    } else if (k === 'gapUp') {
      for (let r = 0; r < R; r++) { const b = r * D; for (let d = 1; d < D; d++) { const i = b + d; if (O[i] / C[i - 1] - 1 >= pct(p[0]) && C[i] > O[i] && L[i] > C[i - 1]) out[i] = 1; } }
    } else if (k === 'fvg' || k === 'ob' || k === 'sweep') {
      const n = Math.max(2, Math.round(k === 'fvg' ? 20 : p[0]));
      for (let r = 0; r < R; r++) {
        const b = r * D; let z: { lo: number; hi: number; at: number; until: number } | null = null;
        for (let d = n + 1; d < D; d++) {
          const i = b + d;
          if (!ok(b, d, 7)) continue;
          const body = C[i] - O[i];
          if (k === 'fvg') {
            if (z && (d > z.until || C[i] < z.lo)) z = null;
            if (z && d > z.at && L[i] <= z.hi && C[i] > z.lo) { out[i] = 1; z = null; }
            if (L[i] > H[i - 2] && C[i - 1] - O[i - 1] >= pct(p[0]) * O[i - 1]) z = { lo: H[i - 2], hi: L[i], at: d, until: d + Math.round(p[1]) };
          } else if (k === 'ob') {
            if (z && (d > z.until || C[i] < z.lo)) z = null;
            if (z && d > z.at + 1 && L[i] <= z.hi && C[i] >= z.lo) { out[i] = 1; z = null; }
            let hh = 0; for (let x = d - n; x < d; x++) if (H[b + x] > hh) hh = H[b + x];
            if (C[i] > hh && C[i - 1] <= hh) { for (let x = d - 1; x >= d - Math.round(p[2]); x--) if (C[b + x] < O[b + x]) { z = { lo: L[b + x], hi: H[b + x], at: d, until: d + Math.round(p[1]) }; break; } }
          } else {
            let ll = Infinity; for (let x = d - n; x < d; x++) if (L[b + x] < ll) ll = L[b + x];
            if (L[i] < ll && C[i] > ll && body > 0) out[i] = 1;
          }
        }
      }
    } else if (k === 'cross') {
      const f = ma(m, Math.round(p[0])), s = ma(m, Math.round(p[1]));
      for (let r = 0; r < R; r++) { const b = r * D; for (let d = 5; d < D; d++) { const i = b + d; if (f[i] > s[i] && f[i - 1] <= s[i - 1] && (!p[2] || s[i] > s[i - 5])) out[i] = 1; } }
    } else if (k === 'maBounce') {
      const a = ma(m, Math.round(p[0])), up = p[2] > 0 ? ma(m, Math.round(p[2])) : null;
      for (let r = 0; r < R; r++) { const b = r * D; for (let d = 5; d < D; d++) { const i = b + d; if ((up ? a[i] > up[i] : true) && a[i] > a[i - 5] && C[i] > a[i] && L[i] <= a[i] * (1 + pct(p[1])) && C[i] - O[i] > 0) out[i] = 1; } }
    } else if (k === 'support') {
      const lo = lag(m, loL(m, Math.round(p[0])), `loL:${Math.round(p[0])}`);
      for (let r = 0; r < R; r++) { const b = r * D; for (let d = 1; d < D; d++) { const i = b + d; if (L[i] <= lo[i] * (1 + pct(p[1])) && L[i] >= lo[i] * 0.99 && C[i] - O[i] > 0 && C[i] > C[i - 1]) out[i] = 1; } }
    } else if (k === 'breakout') {
      const n = Math.round(p[0]), hh = lag(m, hiH(m, n), `hiH:${n}`), vr = feature(m, 'vr', 20), vmin = p[1];
      for (let r = 0; r < R; r++) { const b = r * D; for (let d = 1; d < D; d++) { const i = b + d; if (C[i] > hh[i] && C[i - 1] <= hh[i] && (vmin <= 0 || vr[i] >= vmin)) out[i] = 1; } }
    } else if (k === 'box' || k === 'boxIn') {
      // 박스 = N일 동안의 고가 최고·저가 최저(빠진 날 없이), 폭 = (고-저)/가운데 ≤ 2×폭(±%). 전략 조사(scripts/lib-setups.mjs)와 같아요.
      const n = Math.max(3, Math.round(p[0])), w = pct(p[1]), vr = feature(m, 'vr', 20);
      for (let r = 0; r < R; r++) {
        const b = r * D;
        for (let d = n; d < D; d++) {
          const i = b + d, from = k === 'box' ? d - n : d - n + 1, to = k === 'box' ? d - 1 : d;
          let hi = -Infinity, lo = Infinity, okk = true;
          for (let x = from; x <= to; x++) { const h = H[b + x], l = L[b + x]; if (Number.isNaN(h) || Number.isNaN(l)) { okk = false; break; } if (h > hi) hi = h; if (l < lo) lo = l; }
          if (!okk || Number.isNaN(C[i]) || Number.isNaN(C[i - 1]) || (hi - lo) / ((hi + lo) / 2) > 2 * w) continue;
          if (k === 'box') { if (C[i] > hi && (p[2] <= 0 || vr[i] >= p[2])) out[i] = 1; }
          else if (!p[2] || C[i] <= (hi + lo) / 2) out[i] = 1;
        }
      }
    } else if (k === 'pull') {
      // 고점 = 어제까지 10일 중 가장 높은 종가, 그 고점이 20일 전보다 r% 넘게 오른 상태에서 오늘 종가가 고점보다 d~d2% 아래
      const r0 = pct(p[0]), d1 = pct(p[1]), d2 = pct(p[2]), how = Math.round(p[3]);
      const sup = how >= 2 ? ma(m, how) : null;
      for (let r = 0; r < R; r++) {
        const b = r * D;
        for (let d = 31; d < D; d++) {
          const i = b + d; if (Number.isNaN(C[i]) || Number.isNaN(C[i - 1])) continue;
          let pk = -1, v = -Infinity; for (let x = d - 10; x < d; x++) if (C[b + x] > v) { v = C[b + x]; pk = x; }
          if (pk < 20 || Number.isNaN(C[b + pk - 20]) || !(v > 0) || !(v / C[b + pk - 20] - 1 >= r0)) continue;
          const dd = C[i] / v - 1; if (!(dd <= -d1 && dd > -d2)) continue;
          if (how === 0) out[i] = 1;
          else if (how === 1) { if (C[i] > O[i] && C[i] > C[i - 1]) out[i] = 1; }
          else if (sup) { const mm = sup[i]; if (mm > 0 && L[i] <= mm * 1.01 && C[i] >= mm) out[i] = 1; }
        }
      }
    } else if (k === 'combo') {
      // 한서님 조합(scripts/hackathon-intraday.mjs의 setups와 같아요): 20일 고점 돌파 직전 음봉 = 오더블록,
      // 그 안에서 양봉 잉태형(60일선이 20일 전보다 2% 넘게 꺾이지 않았을 때) → 마더 캔들 기준선을 5봉 안에 종가로 돌파 → (5봉 안에 그 선 지지 확인)
      const body = pct(p[0]), useMid = p[1] >= 0.5, bo = p[2] >= 0.5, m60 = ma(m, 60);
      for (let r = 0; r < R; r++) {
        const b = r * D;
        let zob: { lo: number; hi: number; at: number; until: number } | null = null;
        let live: { lvl: number; stage: number; until: number; zlo: number; bo: number }[] = [];
        for (let d = 1; d < D; d++) {
          const i = b + d;
          if (Number.isNaN(C[i])) continue;
          for (const z of live) {
            if (z.stage < 0) continue;
            if (d > z.until || C[i] < z.zlo) { z.stage = -1; continue; }
            if (z.stage === 0 && C[i] > z.lvl) { if (bo) { out[i] = 1; z.stage = -1; continue; } z.stage = 1; z.bo = d; z.until = d + 5; continue; }
            if (z.stage === 1 && d > z.bo) { if (C[i] < z.lvl * 0.99) { z.stage = -1; continue; } if (L[i] <= z.lvl * 1.01 && C[i] >= z.lvl) { out[i] = 1; z.stage = -1; } }
          }
          live = live.filter((z) => z.stage >= 0);
          if (d < 61) continue;
          if (zob && (d > zob.until || C[i] < zob.lo)) zob = null;
          let hh = 0; for (let x = d - 20; x < d; x++) if (H[b + x] > hh) hh = H[b + x];
          if (C[i] > hh && C[i - 1] <= hh) { for (let x = d - 1; x >= d - 10; x--) if (C[b + x] < O[b + x]) { zob = { lo: L[b + x], hi: H[b + x], at: d, until: d + 30 }; break; } }
          const flatUp = m60[i] >= m60[i - 20] * 0.98, bear1 = O[i - 1] - C[i - 1];
          const harami = bear1 >= body * C[i - 1] && Math.max(O[i], C[i]) <= O[i - 1] && Math.min(O[i], C[i]) >= C[i - 1] && Math.abs(C[i] - O[i]) < bear1;
          if (zob && d > zob.at + 1 && flatUp && harami && Math.min(L[i - 1], L[i]) <= zob.hi && C[i] >= zob.lo) {
            live.push({ lvl: useMid ? (O[i - 1] + C[i - 1]) / 2 : H[i - 1], stage: 0, until: d + 5, zlo: zob.lo, bo: -1 });
          }
        }
      }
    } else if (k === 'rsiUp') {
      const x = rsi(m, Math.round(p[0]));
      for (let i = 1; i < out.length; i++) if (x[i - 1] < p[1] && x[i] >= p[1] && i % D !== 0) out[i] = 1;
    } else if (k === 'rsiDip') {
      const x = rsi(m, Math.round(p[0])), a = ma(m, Math.round(p[2]));
      for (let i = 0; i < out.length; i++) if (x[i] < p[1] && C[i] > a[i]) out[i] = 1;
    }
    return out;
  });
}

// ---------- 예/아니오 조건
export type BoolKey = 'up' | 'nearMA' | 'aboveMA' | 'newHigh' | 'earn' | 'news' | 'maOrder' | 'belowMA';
export interface BoolDef { k: BoolKey; label: string; group: string; n?: Param; p?: Param }
export const BOOLS: BoolDef[] = [
  { k: 'up', label: '그날 양봉으로 오름', group: '캔들' },
  { k: 'aboveMA', label: 'N일선 위', group: '이평선', n: { label: '이평선', def: 20, unit: '일', min: 2 } },
  { k: 'belowMA', label: 'N일선 아래', group: '이평선', n: { label: '이평선', def: 20, unit: '일', min: 2 } },
  { k: 'nearMA', label: 'N일선 근처까지 눌림', group: '이평선', n: { label: '이평선', def: 20, unit: '일', min: 2 }, p: { label: '닿는 폭', def: 2, unit: '%' } },
  { k: 'maOrder', label: '정배열(5>20>60>120)', group: '이평선' },
  { k: 'newHigh', label: '오랜만의 신고가', group: '차트', n: { label: '신고가 기간', def: 252, unit: '일', min: 20 }, p: { label: '앞선 신고가와 간격', def: 60, unit: '일' } },
  { k: 'earn', label: '실적 발표 반응 좋음', group: '공시', n: { label: '최근 며칠', def: 60, unit: '일', min: 1 }, p: { label: '코스피보다 더 오름', def: 2, unit: '%' } },
  { k: 'news', label: '자사주·공급계약 공시', group: '공시', n: { label: '최근 며칠', def: 3, unit: '일', min: 1 } },
];
export const BOOL_BY = Object.fromEntries(BOOLS.map((s) => [s.k, s])) as Record<BoolKey, BoolDef>;

export function boolFeature(m: Market, k: BoolKey, n: number, p: number): Uint8Array {
  return m.memo(`bool:${k}:${n}:${p}`, () => {
    const { O, L, C, D, R, ev, KC, A } = m, out = new Uint8Array(R * D);
    if (k === 'up') { for (let r = 0; r < R; r++) { const b = r * D; for (let d = 1; d < D; d++) { const i = b + d; if (C[i] > O[i] && C[i] > C[i - 1]) out[i] = 1; } } }
    else if (k === 'aboveMA' || k === 'belowMA') { const a = ma(m, n); for (let i = 0; i < out.length; i++) if (k === 'aboveMA' ? C[i] > a[i] : C[i] < a[i]) out[i] = 1; }
    else if (k === 'nearMA') { const a = ma(m, n); for (let i = 0; i < out.length; i++) if (L[i] <= a[i] * (1 + p / 100)) out[i] = 1; }
    else if (k === 'maOrder') { const a = ma(m, 5), b2 = ma(m, 20), c = ma(m, 60), e = ma(m, 120); for (let i = 0; i < out.length; i++) if (a[i] > b2[i] && b2[i] > c[i] && c[i] > e[i]) out[i] = 1; }
    else if (k === 'newHigh') {
      const hc = lag(m, hiC(m, n - 1), `hiC:${n - 1}`);
      for (let r = 0; r < R; r++) {
        const b = r * D; let lastNH = -9999;
        for (let d = n; d < D; d++) { const i = b + d; if (C[i] > hc[i]) { if (lastNH < d - p) out[i] = 1; lastNH = d; } }
      }
    } else if (k === 'earn') {
      for (let r = 0; r < R; r++) {
        const b = r * D;
        for (let d = 2; d < D; d++) {
          for (let x = d - 1; x >= d - n && x > 1; x--) if (ev[b + x] & 1) { if (C[b + x + 1] / C[b + x - 1] - KC[A + x + 1] / KC[A + x - 1] > p / 100) out[b + d] = 1; break; }
        }
      }
    } else if (k === 'news') {
      for (let r = 0; r < R; r++) {
        const b = r * D;
        for (let d = 1; d < D; d++) for (let x = d; x >= d - n && x > 0; x--) { if (!(ev[b + x] & 2)) continue; if (C[b + d] / C[b + x - 1] - KC[A + d] / KC[A + x - 1] > 0) out[b + d] = 1; break; }
      }
    }
    return out;
  });
}
