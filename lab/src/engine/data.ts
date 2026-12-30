// 데이터 묶음(scripts/lab-pack.mjs가 만든 meta.json + 해마다 y2024.bin.gz)을 읽어 날짜·종목으로 찾는 곳.
// 브라우저(fetch)와 Node(검증 스크립트, 파일) 둘 다에서 써요. 읽는 방법만 밖에서 넣어 줘요.

export interface ChunkInfo { year: number; file: string; t0: number; nDays: number; nStocks: number; bytes: number }
export interface Meta {
  built: string;
  cal: number[]; // 거래일 yyyymmdd
  ko: number[]; // 코스피 시가
  kc: number[]; // 코스피 종가
  from: number; // 이 날부터 종목 목록이 있어요
  universe: number;
  flowCount: number;
  eventCount: number;
  flowsFrom: number; // 외국인 수급 자료가 있는 첫날
  symbols: string[];
  names: string[];
  chunks: ChunkInfo[];
  partial?: boolean; // 마지막 날이 장 중에 받은 값이면 true(그날은 안 써요)
}

type Arr = Float32Array | Uint32Array | Int32Array | Uint16Array | Int16Array | Uint8Array;
export interface Chunk {
  year: number; t0: number; nDays: number; nStocks: number; universe: number;
  ids: number[]; // 이 묶음의 종목 → 전체 번호
  local: Int32Array; // 전체 번호 → 이 묶음 안 번호(-1 없음)
  O: Float32Array; H: Float32Array; L: Float32Array; C: Float32Array; flags: Uint32Array; last: Int32Array;
  hi52: Uint16Array; r20: Int16Array; vol60: Uint16Array; max20: Uint16Array; vr: Uint16Array; f20: Int16Array;
  uni: Int16Array; rsi14: Uint8Array;
}

const CTOR: Record<string, new (b: ArrayBuffer, o: number, n: number) => Arr> = {
  Float32Array, Uint32Array, Int32Array, Uint16Array, Int16Array, Uint8Array,
};

/** gzip이면 풀고, 이미 풀린 채로 왔으면 그대로 써요. */
export async function gunzipMaybe(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const b = new Uint8Array(buf);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  const ds = new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(ds).arrayBuffer();
}

export function parseChunk(buf: ArrayBuffer, symbolCount: number): Chunk {
  const dv = new DataView(buf);
  const hl = dv.getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
  let off = 4 + hl;
  off += (4 - (off % 4)) % 4;
  const out: Record<string, unknown> = { ...head };
  for (const f of head.fields as { name: string; type: string; length: number }[]) {
    const C = CTOR[f.type];
    const arr = new C(buf, off, f.length);
    out[f.name] = arr;
    off += arr.byteLength;
  }
  const local = new Int32Array(symbolCount).fill(-1);
  (head.ids as number[]).forEach((g, i) => { local[g] = i; });
  out.local = local;
  return out as unknown as Chunk;
}

export const FLAG = {
  harami: 1 << 0, engulf: 1 << 1, hammer: 1 << 2, mstar: 1 << 3,
  fvg: 1 << 4, ob: 1 << 5, sweep: 1 << 6,
  macross: 1 << 7, ma20b: 1 << 8, support: 1 << 9, resist: 1 << 10, rsi30: 1 << 11, rsi2: 1 << 12,
  nearMA20: 1 << 13, upDay: 1 << 14, aboveMA20: 1 << 15, aboveMA60: 1 << 16, newHigh: 1 << 17,
  earnings: 1 << 18, goodNews: 1 << 19,
} as const;
export type FlagKey = keyof typeof FLAG;

/** 불러온 해들을 한데 모아 날짜(t)·종목(id)으로 값을 꺼내요. */
export class Market {
  meta: Meta;
  T: number;
  cal: number[];
  KO: Float64Array;
  KC: Float64Array;
  KMA60: Float64Array;
  byT: (Chunk | null)[];
  years = new Set<number>();

  constructor(meta: Meta) {
    this.meta = meta;
    this.cal = meta.cal;
    this.T = meta.cal.length;
    this.KO = Float64Array.from(meta.ko);
    this.KC = Float64Array.from(meta.kc);
    this.KMA60 = new Float64Array(this.T).fill(NaN);
    let s = 0;
    for (let t = 0; t < this.T; t++) { s += this.KC[t]; if (t >= 60) s -= this.KC[t - 60]; if (t >= 59) this.KMA60[t] = s / 60; }
    this.byT = new Array(this.T).fill(null);
  }

  add(ch: Chunk) {
    for (let d = 0; d < ch.nDays; d++) this.byT[ch.t0 + d] = ch;
    this.years.add(ch.year);
  }

  /** 불러온 날 중 첫날·마지막 날(t). */
  span(): [number, number] {
    let a = -1, b = -1;
    for (let t = 0; t < this.T; t++) if (this.byT[t]) { if (a < 0) a = t; b = t; }
    if (this.meta.partial && b === this.T - 1) b--;
    return [a, b];
  }

  private k(id: number, t: number): [Chunk, number] | null {
    const ch = this.byT[t];
    if (!ch) return null;
    const li = ch.local[id];
    if (li < 0) return null;
    return [ch, li * ch.nDays + (t - ch.t0)];
  }
  O(id: number, t: number) { const r = this.k(id, t); return r ? r[0].O[r[1]] : NaN; }
  H(id: number, t: number) { const r = this.k(id, t); return r ? r[0].H[r[1]] : NaN; }
  L(id: number, t: number) { const r = this.k(id, t); return r ? r[0].L[r[1]] : NaN; }
  C(id: number, t: number) { const r = this.k(id, t); return r ? r[0].C[r[1]] : NaN; }
  flags(id: number, t: number) { const r = this.k(id, t); return r ? r[0].flags[r[1]] : 0; }
  hi52(id: number, t: number) { const r = this.k(id, t); return r ? r[0].hi52[r[1]] / 65535 : NaN; }
  r20(id: number, t: number) { const r = this.k(id, t); return r ? r[0].r20[r[1]] / 1000 : NaN; }
  vol60(id: number, t: number) { const r = this.k(id, t); return r ? r[0].vol60[r[1]] / 200000 : NaN; }
  max20(id: number, t: number) { const r = this.k(id, t); return r ? r[0].max20[r[1]] / 10000 : NaN; }
  vr(id: number, t: number) { const r = this.k(id, t); return r ? r[0].vr[r[1]] / 100 : NaN; }
  f20(id: number, t: number) { const r = this.k(id, t); if (!r) return NaN; const v = r[0].f20[r[1]]; return v === -32768 ? NaN : v / 30000; }
  rsi14(id: number, t: number) { const r = this.k(id, t); if (!r) return NaN; const v = r[0].rsi14[r[1]]; return v === 255 ? NaN : v; }
  /** 마지막으로 거래된 날(t). 상장폐지·거래정지 처리에 써요. */
  last(id: number, t: number) { const ch = this.byT[t]; if (!ch) return -1; const li = ch.local[id]; return li < 0 ? -1 : ch.last[li]; }

  /** 그날 거래대금 상위 종목(전체 번호), 많은 순. */
  universe(t: number, n = 300): number[] {
    const ch = this.byT[t];
    if (!ch) return [];
    const out: number[] = [];
    const base = (t - ch.t0) * ch.universe;
    for (let r = 0; r < Math.min(n, ch.universe); r++) { const li = ch.uni[base + r]; if (li < 0) break; out.push(ch.ids[li]); }
    return out;
  }

  name(id: number) { return (this.meta.names[id] ?? this.meta.symbols[id]).replace(/&amp;/g, '&'); }
  sym(id: number) { return this.meta.symbols[id]; }
  date(t: number) { const d = this.cal[t]; return `${Math.floor(d / 10000)}-${String(Math.floor(d / 100) % 100).padStart(2, '0')}-${String(d % 100).padStart(2, '0')}`; }
  /** yyyymmdd 이후 첫 거래일 t. */
  indexOf(day: number) { let lo = 0, hi = this.T - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (this.cal[m] < day) lo = m + 1; else hi = m; } return lo; }
}

/** 필요한 해만 받아 Market을 채워요. read는 파일 이름을 받아 내용을 돌려줘요. */
export async function loadYears(market: Market, years: number[], read: (file: string) => Promise<ArrayBuffer>, onProgress?: (done: number, total: number) => void) {
  const want = market.meta.chunks.filter((c) => years.includes(c.year) && !market.years.has(c.year));
  let done = 0;
  await Promise.all(want.map(async (c) => {
    const buf = await gunzipMaybe(await read(c.file));
    market.add(parseChunk(buf, market.meta.symbols.length));
    done++;
    onProgress?.(done, want.length);
  }));
}
