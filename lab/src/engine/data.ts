// 데이터 묶음 2판(scripts/lab-pack.mjs가 만든 meta.json + 해마다 v2-2024.bin.gz)을 읽어 날짜·종목으로 찾는 곳.
// 묶음에는 모든 종목의 일봉 원자료만 있고, 지표는 브라우저가 그때그때 계산해요(engine/features.ts).
// 브라우저(fetch)와 Node(검증 스크립트) 둘 다에서 써요. 읽는 방법만 밖에서 넣어 줘요.

export interface ChunkInfo { year: number; file: string; t0: number; nDays: number; nStocks: number; bytes: number }
export interface Meta {
  v: number; built: string; partial?: boolean;
  cal: number[]; ko: number[]; kc: number[]; qo: number[]; qc: number[];
  flowCount: number; eventCount: number; flowsFrom: number; extraAsOf: string | null;
  symbols: string[]; names: string[];
  market: number[]; // 1 코스피, 2 코스닥, 0 모름(상장폐지 등)
  sectors: string[]; sector: number[]; // 지금 업종(-1 모름)
  shares: number[]; // 지금 상장 주식 수(대략, 0 모름)
  admin: number[]; // 지금 관리종목이면 지정일 yyyymmdd(0 아님)
  /** 시간봉·분봉 묶음만: 빠진 날, 처음 받은 날, 날 수. */
  gaps?: number[]; firstFetch?: number | null; days?: number; fromDay?: number; toDay?: number;
  chunks: ChunkInfo[];
}
interface Raw {
  year: number; t0: number; nDays: number; nStocks: number; ids: number[]; flowIds: number[];
  n0: Int32Array; last: Int32Array; dC: Int32Array; dO: Int32Array; dH: Int32Array; dL: Int32Array; V: Uint32Array;
  FN: Int32Array; IN: Int32Array; ev: Uint8Array;
}
const MISSING = -2147483648;
type Arr = Int32Array | Uint32Array | Uint8Array;
const CTOR: Record<string, new (b: ArrayBuffer, o: number, n: number) => Arr> = { Int32Array, Uint32Array, Uint8Array };

/** gzip이면 풀고, 이미 풀린 채로 왔으면 그대로 써요. */
export async function gunzipMaybe(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const b = new Uint8Array(buf);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  const ds = new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(ds).arrayBuffer();
}
function parseChunk(buf: ArrayBuffer): Raw {
  const dv = new DataView(buf);
  const hl = dv.getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
  let off = 4 + hl;
  off += (4 - (off % 4)) % 4;
  const out: Record<string, unknown> = { ...head };
  for (const f of head.fields as { name: string; type: string; length: number }[]) {
    const arr = new CTOR[f.type](buf, off, f.length);
    out[f.name] = arr; off += arr.byteLength;
  }
  return out as unknown as Raw;
}

/** 지표 계산이 이 날부터 믿을 만해요(52주 고가 등 1년치가 필요해서, 불러온 첫날 + 253거래일). */
export const WARM = 253;

/** 불러온 해들을 한데 모아 종목(row)·날짜(d = t - A)로 값을 꺼내요. t는 전체 거래일 번호. */
export class Market {
  meta: Meta; T: number; cal: number[];
  KO: Float64Array; KC: Float64Array; QO: Float64Array; QC: Float64Array;
  A = -1; B = -1; D = 0; R = 0;
  rowOf: Int32Array; ids = new Int32Array(0);
  O = new Float32Array(0); H = new Float32Array(0); L = new Float32Array(0); C = new Float32Array(0); V = new Float32Array(0);
  age = new Int16Array(0); ev = new Uint8Array(0); lastBar = new Int32Array(0);
  flowRow = new Int32Array(0); FN = new Float32Array(0); IN = new Float32Array(0);
  years = new Set<number>();
  /** 지표 보관함(조건이 바뀌어도 같은 지표는 다시 안 계산해요). */
  cache = new Map<string, Float32Array | Uint8Array>();
  cacheBytes = 0;
  /** 그날 종목 범위 목록 보관함(무작위 상대 팀이 같은 목록을 수천 번 써서). */
  lists = new Map<string, number[]>();
  version = 0;

  constructor(meta: Meta) {
    this.meta = meta; this.cal = meta.cal; this.T = meta.cal.length;
    this.KO = Float64Array.from(meta.ko); this.KC = Float64Array.from(meta.kc);
    this.QO = Float64Array.from(meta.qo ?? []); this.QC = Float64Array.from(meta.qc ?? []);
    this.rowOf = new Int32Array(meta.symbols.length).fill(-1);
  }

  /** 새 해들을 기존 것과 합쳐 배열을 다시 만들어요(해는 이어져 있어야 해요). */
  merge(raws: Raw[]) {
    if (!raws.length) return;
    const A2 = Math.min(this.A < 0 ? Infinity : this.A, ...raws.map((r) => r.t0));
    const B2 = Math.max(this.B, ...raws.map((r) => r.t0 + r.nDays - 1));
    const D2 = B2 - A2 + 1;
    const idSet = new Set<number>(this.ids);
    for (const r of raws) for (const g of r.ids) idSet.add(g);
    const ids2 = Int32Array.from([...idSet].sort((a, b) => a - b));
    const R2 = ids2.length, N2 = R2 * D2;
    const rowOf2 = new Int32Array(this.meta.symbols.length).fill(-1);
    ids2.forEach((g, i) => { rowOf2[g] = i; });
    const O = new Float32Array(N2).fill(NaN), H = new Float32Array(N2).fill(NaN), L = new Float32Array(N2).fill(NaN), C = new Float32Array(N2).fill(NaN), V = new Float32Array(N2).fill(NaN);
    const age = new Int16Array(N2), ev = new Uint8Array(N2), lastBar = new Int32Array(R2).fill(-1);
    const flowSet = new Set<number>();
    for (let r = 0; r < this.R; r++) if (this.flowRow[r] >= 0) flowSet.add(this.ids[r]);
    for (const r of raws) for (const g of r.flowIds) flowSet.add(g);
    const flowRow2 = new Int32Array(R2).fill(-1);
    let nf = 0; for (let i = 0; i < R2; i++) if (flowSet.has(ids2[i])) flowRow2[i] = nf++;
    const FN = new Float32Array(nf * D2).fill(NaN), IN = new Float32Array(nf * D2).fill(NaN);
    // 원래 있던 것 옮기기
    const sh = this.A >= 0 ? this.A - A2 : 0;
    for (let r = 0; r < this.R; r++) {
      const r2 = rowOf2[this.ids[r]], a = r * this.D, b = r2 * D2 + sh;
      O.set(this.O.subarray(a, a + this.D), b); H.set(this.H.subarray(a, a + this.D), b); L.set(this.L.subarray(a, a + this.D), b);
      C.set(this.C.subarray(a, a + this.D), b); V.set(this.V.subarray(a, a + this.D), b);
      age.set(this.age.subarray(a, a + this.D), b); ev.set(this.ev.subarray(a, a + this.D), b);
      lastBar[r2] = this.lastBar[r];
      const f = this.flowRow[r];
      if (f >= 0) { const f2 = flowRow2[r2]; FN.set(this.FN.subarray(f * this.D, (f + 1) * this.D), f2 * D2 + sh); IN.set(this.IN.subarray(f * this.D, (f + 1) * this.D), f2 * D2 + sh); }
    }
    // 새로 받은 해
    for (const ch of raws) {
      const off = ch.t0 - A2;
      ch.ids.forEach((g, i) => {
        const r2 = rowOf2[g], base = r2 * D2 + off;
        lastBar[r2] = ch.last[i];
        let c = 0, n = ch.n0[i];
        for (let d = 0; d < ch.nDays; d++) {
          const k = i * ch.nDays + d;
          c += ch.dC[k];
          if (c > 0) { n++; C[base + d] = c; O[base + d] = c + ch.dO[k]; H[base + d] = c + ch.dH[k]; L[base + d] = c + ch.dL[k]; V[base + d] = ch.V[k]; }
          age[base + d] = Math.min(32767, n);
          ev[base + d] = ch.ev[k];
        }
      });
      ch.flowIds.forEach((g, j) => {
        const f2 = flowRow2[rowOf2[g]], base = f2 * D2 + off;
        for (let d = 0; d < ch.nDays; d++) { const a = ch.FN[j * ch.nDays + d], b = ch.IN[j * ch.nDays + d]; if (a !== MISSING) FN[base + d] = a; if (b !== MISSING) IN[base + d] = b; }
      });
      this.years.add(ch.year);
    }
    Object.assign(this, { A: A2, B: B2, D: D2, R: R2, ids: ids2, rowOf: rowOf2, O, H, L, C, V, age, ev, lastBar, flowRow: flowRow2, FN, IN });
    this.cache.clear(); this.cacheBytes = 0; this.lists.clear(); this.version++;
  }

  /** 계산한 지표를 보관해요. 너무 커지면 오래된 것부터 버려요. */
  memo<X extends Float32Array | Uint8Array>(key: string, make: () => X): X {
    const hit = this.cache.get(key);
    if (hit) { this.cache.delete(key); this.cache.set(key, hit); return hit as X; }
    const v = make();
    this.cache.set(key, v); this.cacheBytes += v.byteLength;
    return v;
  }
  /** 계산 한 번이 끝난 뒤(다음 계산 전에) 오래 안 쓴 지표부터 버려요. 계산 도중에 버리면 같은 지표를 날마다 다시 만들어서 느려져요. */
  trim(limit = 240e6) {
    for (const [k, x] of this.cache) { if (this.cacheBytes <= limit) break; this.cache.delete(k); this.cacheBytes -= x.byteLength; }
  }

  /** 불러온 날 중 첫날·마지막 날(t). 장 중에 받은 마지막 날은 빼요. */
  span(): [number, number] {
    let b = this.B;
    if (this.meta.partial && b === this.T - 1) b--;
    return [this.A, b];
  }
  /** 지표가 믿을 만한 첫날(t). */
  warm() { return this.A < 0 ? Infinity : this.A + WARM; }

  k(id: number, t: number) { const r = this.rowOf[id]; return r < 0 || t < this.A || t > this.B ? -1 : r * this.D + (t - this.A); }
  O_(id: number, t: number) { const k = this.k(id, t); return k < 0 ? NaN : this.O[k]; }
  H_(id: number, t: number) { const k = this.k(id, t); return k < 0 ? NaN : this.H[k]; }
  L_(id: number, t: number) { const k = this.k(id, t); return k < 0 ? NaN : this.L[k]; }
  C_(id: number, t: number) { const k = this.k(id, t); return k < 0 ? NaN : this.C[k]; }
  /** 마지막으로 거래된 날(t). 상장폐지·거래정지 처리에 써요. */
  last(id: number) { const r = this.rowOf[id]; return r < 0 ? -1 : this.lastBar[r]; }

  name(id: number) { return (this.meta.names[id] ?? this.meta.symbols[id]).replace(/&amp;/g, '&'); }
  sym(id: number) { return this.meta.symbols[id]; }
  date(t: number) { const d = Math.floor(this.cal[t] / this.mul); return `${Math.floor(d / 10000)}-${String(Math.floor(d / 100) % 100).padStart(2, '0')}-${String(d % 100).padStart(2, '0')}`; }
  /** yyyymmdd 이후 첫 거래일 t. */
  /** 시간봉·분봉은 날짜 칸이 YYYYMMDDHH(MM)이에요. 날짜(YYYYMMDD)를 주면 그날 첫 봉부터로 맞춰요. */
  get mul() { const c = this.cal[0] ?? 0; return c >= 1e11 ? 10000 : c >= 1e9 ? 100 : 1; }
  indexOf(day: number) { if (day < 1e9 && this.mul > 1) day *= this.mul; let lo = 0, hi = this.T - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (this.cal[m] < day) lo = m + 1; else hi = m; } return lo; }
  /** 받은 해들의 크기(MB, 압축 기준). */
  mb(years: number[]) { return this.meta.chunks.filter((c) => years.includes(c.year)).reduce((a, c) => a + c.bytes, 0) / 1e6; }
}

/** 필요한 해만 받아 Market을 채워요. 해는 빈틈없이 이어서 받아요. read는 파일 이름을 받아 내용을 돌려줘요. */
export async function loadYears(market: Market, years: number[], read: (file: string) => Promise<ArrayBuffer>, onProgress?: (done: number, total: number) => void) {
  const all = market.meta.chunks.map((c) => c.year);
  const have = [...market.years];
  const lo = Math.min(...years, ...have), hi = Math.max(...years, ...have);
  const want = market.meta.chunks.filter((c) => c.year >= lo && c.year <= hi && all.includes(c.year) && !market.years.has(c.year));
  let done = 0;
  const raws = await Promise.all(want.map(async (c) => {
    const r = parseChunk(await gunzipMaybe(await read(c.file)));
    done++; onProgress?.(done, want.length);
    return r;
  }));
  market.merge(raws);
}
