// 조건(Config)으로 종목 후보를 고르고, 대회(기본 9거래일) 또는 연속 운용을 하루씩 돌려요.
// 기본값은 scripts/hackathon-strategies.mjs 의 contest()와 같아요: 신호 다음 날 시가 매수, 손절·보유일·대회 끝 매도,
// 비용(수수료 0.015%, 세금 0.18%, 미끄러짐 0.1%), 브레이크(하루 -2% 다음 날 쉼, 누적 -3% 비중 절반, 누적 -5% 새 매수 멈춤).
import type { Market } from './data.ts';
import { atrPct, feature, indexMA, type FeatKey } from './features.ts';
import { BOOL_BY, boolFeature, signal, SIG_BY, type BoolKey, type SigKey } from './signals.ts';

export const FEE = 0.00015, TAX = 0.0018, ETF_SLIP = 0.0005, KEEP = 12;

// ---------- 지표 목록(화면에 쓰는 이름·단위)
export interface FeatDef { k: FeatKey; label: string; unit: string; scale: number; n?: number; group: string; hint?: string }
export const FEATS: FeatDef[] = [
  { k: 'ret', label: 'N일 상승률', unit: '%', scale: 0.01, n: 20, group: '추세' },
  { k: 'hi', label: 'N일 최고가 대비', unit: '%', scale: 0.01, n: 252, group: '추세', hint: '0%면 최고가, -10%면 최고가보다 10% 아래(52주 = 252일)' },
  { k: 'lo', label: 'N일 최저가 대비 상승', unit: '%', scale: 0.01, n: 60, group: '추세' },
  { k: 'gap', label: '이격도(N일선 대비)', unit: '%', scale: 0.01, n: 20, group: '이평선', hint: '+5%면 N일선보다 5% 위' },
  { k: 'slope', label: 'N일선 기울기(5일 동안)', unit: '%', scale: 0.01, n: 20, group: '이평선' },
  { k: 'rsi', label: 'RSI(N)', unit: '', scale: 1, n: 14, group: '보조지표' },
  { k: 'vol', label: 'N일 변동성(하루 기준)', unit: '%', scale: 0.01, n: 60, group: '보조지표' },
  { k: 'spike', label: 'N일 중 하루 최대 상승', unit: '%', scale: 0.01, n: 20, group: '보조지표' },
  { k: 'tv', label: 'N일 평균 거래대금', unit: '억', scale: 1e8, n: 20, group: '거래' },
  { k: 'vr', label: '거래량 배수(N일 평균 대비)', unit: '배', scale: 1, n: 20, group: '거래' },
  { k: 'frn', label: '외국인 N일 순매수(거래량 대비)', unit: '%', scale: 0.01, n: 20, group: '수급', hint: '2020년 3월부터, 일부 종목만' },
  { k: 'inst', label: '기관 N일 순매수(거래량 대비)', unit: '%', scale: 0.01, n: 20, group: '수급', hint: '2020년 3월부터, 일부 종목만' },
  { k: 'day', label: '그날 등락', unit: '%', scale: 0.01, group: '그날' },
  { k: 'body', label: '그날 몸통(시가→종가)', unit: '%', scale: 0.01, group: '그날' },
  { k: 'opengap', label: '시가 갭', unit: '%', scale: 0.01, group: '그날' },
  { k: 'cap', label: '시가총액(대략)', unit: '억', scale: 1, group: '기본', hint: '지금 주식 수 × 그날 주가' },
  { k: 'price', label: '주가', unit: '원', scale: 1, group: '기본' },
  { k: 'age', label: '상장 후 거래일', unit: '일', scale: 1, group: '기본' },
];
export const FEAT_BY = Object.fromEntries(FEATS.map((f) => [f.k, f])) as Record<FeatKey, FeatDef>;

// ---------- 조건 모양
export interface RangeCfg {
  top: number; // 거래대금 상위 몇 종목(0 = 전부)
  tvDays: number; // 거래대금 평균 기간
  minTv: number; // 최소 평균 거래대금(억, 0 = 안 봄)
  minPrice: number; minAge: number;
  market: 0 | 1 | 2; // 0 전체, 1 코스피, 2 코스닥
  capMin: number; capMax: number; // 억(0 = 안 봄)
  sectors: number[]; // 비우면 전부
  noAdmin: boolean; // 관리종목 빼기(지금 목록, 지정일부터)
  active5?: boolean; // 최근 5거래일 매일 거래된 종목만(거래정지 대신)
}
export interface RankItem { k: FeatKey; n: number; desc: boolean; w: number }
export type CondKey = FeatKey | BoolKey;
export interface Cond { k: CondKey; n: number; op: 'gt' | 'lt' | 'is' | 'not'; v: number; p?: number }
export interface Sig { k: SigKey; p: number[] }
export interface Config {
  range: RangeCfg;
  rank: RankItem[]; random?: boolean;
  filters: Cond[];
  signals: Sig[]; signalDays: number;
  regime: { on: boolean; idx: 1 | 2; n: number };
  hold: number; // 최대 보유 거래일(0 = 제한 없음)
  stop: number; tp: number; tpPart: number; trail: number; // 0 = 안 씀
  /** 파는 방식: fixed = 위 숫자 그대로, atr = 종목마다 자동(출렁임 × 배수). */
  exit?: 'fixed' | 'atr';
  atr?: { n: number; stopK: number; tpK: number; tpPart: number; trailK: number };
  buySplit: number; // 나눠 사기 횟수(1 = 한 번에)
  slots: number; weight: 'risk' | 'equal' | 'rank'; risk: number; cap: number;
  brakes: boolean; halt: number; fill: boolean;
  cost: number; // 왕복 비용 %(0.41 = 지금 규칙)
  window: number; // 대회 길이(거래일)
  continuous: boolean; // 대회 대신 기간 전체를 한 번에
  from: number; to: number; // 시험 기간 yyyymmdd(0 = 불러온 처음·끝)
}

/** 종목마다 자동 기본값: 손절 = 출렁임×2, 익절 = 출렁임×3에서 절반, 나머지는 고점에서 출렁임×2.5 내려오면 팔기. */
export const ATR_DEF = { n: 14, stopK: 2, tpK: 3, tpPart: 0.5, trailK: 2.5 };
export const ATR_MIN = 0.03, ATR_MAX = 0.2;
export const CURRENT_RANGE: RangeCfg = { top: 100, tvDays: 20, minTv: 0, minPrice: 1000, minAge: 250, market: 0, capMin: 0, capMax: 0, sectors: [], noAdmin: false };
/** 지금 규칙: 추세 + 외국인 20일 순매수, 그날 거래대금 상위 100종목, 9일 보유, 손절 7%, 60일선, 거래당 위험 2% (전략 조사 v5). */
export const CURRENT_RULE: Config = {
  range: CURRENT_RANGE,
  rank: [{ k: 'hi', n: 252, desc: true, w: 1 }, { k: 'ret', n: 20, desc: true, w: 1 }],
  filters: [{ k: 'frn', n: 20, op: 'gt', v: 0 }],
  signals: [], signalDays: 1,
  regime: { on: true, idx: 1, n: 60 },
  hold: 9, stop: 0.07, tp: 0, tpPart: 1, trail: 0, buySplit: 1,
  slots: 5, weight: 'risk', risk: 0.02, cap: 0.2,
  brakes: true, halt: 0.05, fill: false, cost: 0.41,
  window: 9, continuous: false, from: 0, to: 0,
};
export const sig = (k: SigKey, p?: number[]): Sig => ({ k, p: p ?? SIG_BY[k].params.map((x) => x.def) });
export const R300 = { ...CURRENT_RANGE, top: 300 };
/** 전략 조사의 '전 종목' 범위: 20일 평균 거래대금 10억 원 이상, 최근 5일 매일 거래. */
export const ALL10: RangeCfg = { ...CURRENT_RANGE, top: 0, minTv: 10, active5: true };
const OFF = { on: false, idx: 1 as const, n: 60 };
export const PRESETS: { id: string; label: string; note: string; config: Config }[] = [
  { id: 'current', label: '지금 규칙(추세+외국인)', note: '거래대금 상위 100 · 52주 고가+20일 상승 순 · 외국인 20일 순매수 · 9일 · 손절 7%', config: CURRENT_RULE },
  { id: 'trendAll', label: '추세+외국인(전 종목, 5일 보유)', note: '조사 전 종목판(20일 평균 거래대금 10억 이상): 5일 보유 · 손절 7% · 위험 2%', config: { ...CURRENT_RULE, range: ALL10, hold: 5 } },
  { id: 'boxIn', label: '횡보 박스(40일 ±5%+60일선 위)', note: '조사 횡보 변형 중 시험 구간이 고른 편 · 9일 · 손절 5%', config: { ...CURRENT_RULE, range: ALL10, rank: [], filters: [{ k: 'aboveMA', n: 60, op: 'is', v: 0 }], signals: [sig('boxIn', [40, 5, 0])], hold: 9, stop: 0.05 } },
  { id: 'pull', label: '눌림(+10% 뒤 -3~8%, 양봉)', note: '외국인 순매수·120일선 위·20일선 상승·급등주 제외 · 9일 · 손절 10%', config: { ...CURRENT_RULE, range: ALL10, rank: [], filters: [{ k: 'frn', n: 20, op: 'gt', v: 0 }, { k: 'aboveMA', n: 120, op: 'is', v: 0 }, { k: 'slope', n: 20, op: 'gt', v: 0 }, { k: 'spike', n: 20, op: 'lt', v: 15 }], signals: [sig('pull', [10, 3, 8, 1])], hold: 9, stop: 0.1 } },
  { id: 'combo', label: '한서님 조합(일봉)', note: '지금 규칙 후보 안에서 오더블록+잉태형+마더 고점 돌파 뒤 지지(최근 3일). 조사에선 1시간봉이 더 좋았어요', config: { ...CURRENT_RULE, signals: [sig('combo')], signalDays: 3 } },
  { id: 'trend', label: '추세만(300종목)', note: '외국인 확인 없는 처음 추세 규칙', config: { ...CURRENT_RULE, range: R300, filters: [{ k: 'spike', n: 20, op: 'lt', v: 15 }], stop: 0.1 } },
  { id: 'harami', label: '양봉 잉태형', note: '거래량 순 · 5일 보유', config: { ...CURRENT_RULE, range: R300, rank: [{ k: 'vr', n: 20, desc: true, w: 1 }], filters: [], signals: [sig('harami')], regime: OFF, hold: 5 } },
  { id: 'ict', label: 'ICT 오더블록·FVG', note: '거래량 순 · 5일 보유', config: { ...CURRENT_RULE, range: R300, rank: [{ k: 'vr', n: 20, desc: true, w: 1 }], filters: [], signals: [sig('ob'), sig('fvg')], regime: OFF, hold: 5 } },
];

/** 예전(1판) 저장 조건을 새 모양으로 바꿔요. 이미 새 모양이면 빠진 칸만 채워요. */
export function upgrade(x: unknown): Config {
  const o = (x ?? {}) as Record<string, unknown>;
  if (o.range && Array.isArray(o.rank)) return { ...CURRENT_RULE, ...(o as unknown as Config), range: { ...CURRENT_RANGE, ...(o.range as RangeCfg) }, regime: { ...CURRENT_RULE.regime, ...((o.regime as object) ?? {}) } };
  const c: Config = { ...CURRENT_RULE, range: { ...CURRENT_RANGE, top: Number(o.universe) || 100 } };
  const rk = o.rank as string;
  c.rank = rk === 'hi52' ? [{ k: 'hi', n: 252, desc: true, w: 1 }] : rk === 'mom20' ? [{ k: 'ret', n: 20, desc: true, w: 1 }] : rk === 'lowvol' ? [{ k: 'vol', n: 60, desc: false, w: 1 }] : rk === 'volume' ? [{ k: 'vr', n: 20, desc: true, w: 1 }] : CURRENT_RULE.rank;
  c.random = rk === 'random';
  const F: Record<string, Cond> = {
    foreign20: { k: 'frn', n: 20, op: 'gt', v: 0 }, noSpike: { k: 'spike', n: 20, op: 'lt', v: 15 }, rsiUnder70: { k: 'rsi', n: 14, op: 'lt', v: 70 },
    upDay: { k: 'up', n: 0, op: 'is', v: 0 }, nearMA20: { k: 'nearMA', n: 20, op: 'is', v: 0, p: 2 }, aboveMA20: { k: 'aboveMA', n: 20, op: 'is', v: 0 }, aboveMA60: { k: 'aboveMA', n: 60, op: 'is', v: 0 },
    newHigh: { k: 'newHigh', n: 252, op: 'is', v: 0, p: 60 }, earnings: { k: 'earn', n: 60, op: 'is', v: 0, p: 2 }, goodNews: { k: 'news', n: 3, op: 'is', v: 0 },
  };
  c.filters = ((o.filters as string[]) ?? []).map((f) => F[f]).filter(Boolean);
  if (rk === 'hi52') c.filters.push({ k: 'ret', n: 20, op: 'gt', v: 0 });
  const S: Record<string, Sig> = { harami: sig('harami'), engulf: sig('engulf'), hammer: sig('hammer'), mstar: sig('mstar'), fvg: sig('fvg'), ob: sig('ob'), sweep: sig('sweep'), macross: sig('cross'), ma20b: sig('maBounce'), support: sig('support'), resist: sig('breakout'), rsi30: sig('rsiUp'), rsi2: sig('rsiDip') };
  c.signals = ((o.signals as string[]) ?? []).map((s) => S[s]).filter(Boolean);
  for (const k of ['signalDays', 'hold', 'stop', 'risk', 'cap', 'slots', 'brakes', 'halt', 'fill'] as const) if (o[k] !== undefined) (c as unknown as Record<string, unknown>)[k] = o[k];
  c.regime = { on: o.regime !== false, idx: 1, n: 60 };
  return c;
}

let seed = 42;
export function reseed(s: number) { seed = s >>> 0; }
export const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

/** 수급 자료가 필요한 조건인지(있으면 2020년 3월부터만 시험해요). */
export const needsFlow = (c: Config) => c.rank.some((r) => r.k === 'frn' || r.k === 'inst') || c.filters.some((f) => f.k === 'frn' || f.k === 'inst');

/** 그날 종목 범위(row 번호), 거래대금 많은 순. */
const rangeKey = new WeakMap<RangeCfg, string>();
export function rangeRows(m: Market, t: number, r: RangeCfg): number[] {
  let rk = rangeKey.get(r);
  if (!rk) { rk = JSON.stringify(r); rangeKey.set(r, rk); }
  const key = `${rk}@${t}`;
  const hit = m.lists.get(key);
  if (hit) return hit;
  if (m.lists.size > 30000) m.lists.clear();
  const l = rangeRowsNow(m, t, r);
  m.lists.set(key, l);
  return l;
}
function rangeRowsNow(m: Market, t: number, r: RangeCfg): number[] {
  const d = t - m.A;
  if (d < 0 || t > m.B || t < m.warm() - 1) return [];
  const tv = feature(m, 'tv', r.tvDays), vol = feature(m, 'vol', 60), cap = r.capMin || r.capMax ? feature(m, 'cap', 0) : null;
  const sec = r.sectors.length ? new Set(r.sectors) : null, day = m.cal[t], meta = m.meta;
  const out: number[] = [];
  for (let row = 0; row < m.R; row++) {
    const k = row * m.D + d, c = m.C[k];
    if (!(c >= r.minPrice) || m.age[k] < r.minAge || Number.isNaN(tv[k]) || Number.isNaN(vol[k])) continue;
    if (r.minTv && tv[k] < r.minTv * 1e8) continue;
    const id = m.ids[row];
    if (r.market && meta.market[id] !== r.market) continue;
    if (cap && ((r.capMin && !(cap[k] >= r.capMin)) || (r.capMax && !(cap[k] <= r.capMax)))) continue;
    if (sec && !sec.has(meta.sector[id])) continue;
    if (r.noAdmin && meta.admin[id] && day >= meta.admin[id]) continue;
    if (r.active5) { let ok = d >= 4; for (let x = 0; x < 5 && ok; x++) ok = m.V[k - x] > 0; if (!ok) continue; }
    out.push(row);
  }
  out.sort((x, y) => tv[y * m.D + d] - tv[x * m.D + d]);
  return r.top > 0 ? out.slice(0, r.top) : out;
}

/** 순위: 기준마다 줄 세운 자리(0부터)에 가중치를 곱해 더하고, 작은 순. */
function ranked(m: Market, u: number[], t: number, c: Config): number[] {
  if (c.random) {
    const a = [...u];
    // 거르기·신호가 없으면 앞 KEEP개만 섞으면 돼요(무작위 상대 팀이 수만 번 불러서)
    const upto = c.filters.length || c.signals.length ? a.length : Math.min(a.length, KEEP);
    for (let i = 0; i < upto; i++) { const j = i + Math.floor(rnd() * (a.length - i)); const x = a[i]; a[i] = a[j]; a[j] = x; }
    return a;
  }
  const items = c.rank.filter((x) => x.w > 0);
  if (!items.length) return u;
  const d = t - m.A, D = m.D;
  if (items.length === 1) { const v = feature(m, items[0].k, items[0].n); return [...u].sort(items[0].desc ? (x, y) => v[y * D + d] - v[x * D + d] : (x, y) => v[x * D + d] - v[y * D + d]); }
  const sc = new Map<number, number>();
  for (const it of items) {
    const v = feature(m, it.k, it.n);
    const a = [...u].sort(it.desc ? (x, y) => v[y * D + d] - v[x * D + d] : (x, y) => v[x * D + d] - v[y * D + d]);
    a.forEach((row, i) => sc.set(row, (sc.get(row) ?? 0) + i * it.w));
  }
  return [...u].sort((x, y) => (sc.get(x) ?? 0) - (sc.get(y) ?? 0));
}

/** 조건 하나가 맞는지 확인하는 함수(row, d). */
export function condTest(m: Market, f: Cond): (k: number) => boolean {
  const fd = FEAT_BY[f.k as FeatKey];
  if (fd) {
    const v = feature(m, fd.k, f.n), x = f.v * fd.scale;
    return f.op === 'lt' ? (k) => v[k] < x : (k) => v[k] > x;
  }
  const b = boolFeature(m, f.k as BoolKey, f.n, f.p ?? BOOL_BY[f.k as BoolKey]?.p?.def ?? 0);
  return f.op === 'not' ? (k) => b[k] === 0 : (k) => b[k] === 1;
}

/** 최근 signalDays 안(그날 포함)에 고른 신호 중 하나가 난 날과 그 신호들. */
export function signalHit(m: Market, row: number, t: number, c: Config): { day: number; keys: number[] } | null {
  const sigs = c.signals.map((s) => signal(m, s.k, s.p));
  for (let x = t; x > t - c.signalDays && x >= m.A; x--) {
    const k = row * m.D + (x - m.A);
    const keys = sigs.map((s, i) => (s[k] ? i : -1)).filter((i) => i >= 0);
    if (keys.length) return { day: x, keys };
  }
  return null;
}

/** 신호일 t의 매수 후보(많아야 KEEP개, 종목 번호), 순위 순. */
export function candidates(m: Market, t: number, c: Config): number[] {
  const u = rangeRows(m, t, c.range);
  if (!u.length) return [];
  let l = ranked(m, u, t, c);
  const d = t - m.A;
  const tests = c.filters.map((f) => condTest(m, f));
  if (tests.length) l = l.filter((row) => tests.every((f) => f(row * m.D + d)));
  if (c.signals.length) l = l.filter((row) => signalHit(m, row, t, c));
  return l.slice(0, KEEP).map((row) => m.ids[row]);
}

const fmtN = (x: number) => (Math.abs(x) >= 100 ? Math.round(x).toLocaleString('ko-KR') : String(Math.round(x * 10) / 10));
export function featLabel(k: FeatKey, n: number) { const f = FEAT_BY[k]; return f.n ? f.label.replace('N일', `${n}일`).replace('(N)', `(${n})`) : f.label; }
export function condLabel(f: Cond) {
  const fd = FEAT_BY[f.k as FeatKey];
  if (fd) return `${featLabel(fd.k, f.n)} ${f.op === 'lt' ? '<' : '>'} ${fmtN(f.v)}${fd.unit}`;
  const b = BOOL_BY[f.k as BoolKey];
  const s = b.label.replace('N일', `${f.n}일`) + (b.p && f.p !== undefined && f.k !== 'newHigh' ? ` ${f.p}${b.p.unit ?? ''}` : '');
  return f.op === 'not' ? `${s} 아님` : s;
}
export function sigLabel(s: Sig) { return SIG_BY[s.k].label; }

/** 왜 샀는지 한 줄. */
export function reason(m: Market, id: number, t: number, c: Config, place: number): string {
  const bits: string[] = [];
  bits.push(c.random ? '무작위로 뽑힘' : `순위 ${place + 1}위`);
  const row = m.rowOf[id], k = row * m.D + (t - m.A);
  for (const it of c.rank.slice(0, 3)) {
    const v = feature(m, it.k, it.n)[k], fd = FEAT_BY[it.k];
    if (!Number.isNaN(v)) bits.push(`${featLabel(it.k, it.n)} ${fmtN(v / fd.scale)}${fd.unit}`);
  }
  for (const f of c.filters) bits.push(condLabel(f));
  if (c.signals.length) { const s = signalHit(m, row, t, c); if (s) bits.push(s.keys.map((i) => sigLabel(c.signals[i])).join('·') + (s.day < t ? ` (${t - s.day}일 전)` : '')); }
  return bits.join(' · ');
}

// ---------- 돌리기
export type DayState = 'rest-regime' | 'rest-pause' | 'rest-halt' | 'scan' | 'none' | 'full' | 'end';
export interface Trade { side: 'buy' | 'sell'; t: number; id: number; qty: number; px: number; amount: number; pnl?: number; ret?: number; why: string }
export interface Holding { id: number; qty: number; px: number; cost: number; t: number; stop: number; why: string; peak: number; tpDone: boolean; todo: number; wT: number; ex: Exit }
export interface Day {
  t: number; equity: number; cash: number; kospi: number;
  holdings: { id: number; qty: number; px: number; close: number; value: number; ret: number }[];
  trades: Trade[];
  next: { state: DayState; picks: number[]; note: string; w?: number[] };
}
export interface Run { start: number; end: number; capital: number; days: Day[]; trades: Trade[]; holdings: Holding[]; ret: number; kospi: number; maxDD: number; expo: number; first: { state: DayState; picks: number[]; note: string }; next: { id: number; w: number; why: string; ex: Exit }[]; equity: number }
export interface RunOpts {
  window: number; capital: number; whole: boolean; record: boolean;
  allin?: boolean; // 무작위 상대 팀용: 20%씩, 브레이크 없음
  candidatesOf?: (t: number) => number[];
  liquidate?: boolean; // 마지막 날 다 팔지(기본 예)
  rolling?: boolean; // 연속 운용: 누적 손실로 멈추면 5거래일 쉬고 그날부터 다시 0으로 세요
}

/** 왕복 비용 %를 미끄러짐으로 바꿔요(수수료·세금은 그대로). 0.41% → 0.1%. */
export function slipOf(cost: number) { return Math.max(0, (cost / 100 - 2 * FEE - TAX) / 2); }
export function costText(cost: number) { return `왕복 ${cost}%`; }

/** 종목 하나의 팔기 기준(산 값 대비 비율). 자동이면 산 전날 장 마감의 출렁임으로 정해요. */
export interface Exit { stop: number; tp: number; part: number; trail: number; a: number }
export function exitOf(m: Market, c: Config, id: number, t: number): Exit {
  if (c.exit === 'atr') {
    const k = { ...ATR_DEF, ...(c.atr ?? {}) }, k0 = m.k(id, t);
    let a = k0 < 0 ? NaN : atrPct(m, k.n)[k0];
    if (!(a > 0)) a = 0.03;
    const cl = (x: number) => Math.min(ATR_MAX * 2, Math.max(ATR_MIN, x));
    return { stop: k.stopK > 0 ? Math.min(ATR_MAX, Math.max(ATR_MIN, k.stopK * a)) : 0, tp: k.tpK > 0 ? cl(k.tpK * a) : 0, part: k.tpPart, trail: k.trailK > 0 ? cl(k.trailK * a) : 0, a };
  }
  return { stop: c.stop > 0 && c.stop < 1 ? c.stop : 0, tp: c.tp, part: c.tpPart, trail: c.trail, a: NaN };
}
const pc1 = (x: number) => `${Math.round(x * 1000) / 10}%`;

export function run(m: Market, c: Config, start: number, o: RunOpts): Run {
  const end = Math.min(m.span()[1], start + o.window - 1);
  const K0 = o.capital, SLIP = slipOf(c.cost), tax = c.cost / 100 < 2 * FEE + TAX ? Math.max(0, c.cost / 100 - 2 * FEE) : TAX;
  const regimeMA = c.regime.on ? indexMA(m, c.regime.idx, c.regime.n) : null, IDX = c.regime.idx === 2 ? m.QC : m.KC;
  let lastEq = K0, cash = K0, pos: Holding[] = [], queue: { id: number; w: number; why: string; ex: Exit }[] = [], pausedUntil = -1, peak = K0, prevEq = K0, maxDD = 0, expo = 0;
  const halt = c.halt ?? 0.05;
  const baseW = (sd: number) => {
    if (o.allin) return 0.2;
    if (c.weight === 'equal' || !(sd > 0 && sd < 1)) return Math.min(c.cap, 1 / c.slots);
    return Math.min(c.cap, c.risk / sd);
  };
  const trades: Trade[] = [], days: Day[] = [];
  let dayTrades: Trade[] = [];
  const cand = o.candidatesOf ?? ((t: number) => candidates(m, t, c));
  const sell = (p: Holding, px: number, t: number, why: string, frac = 1) => {
    const q = p.qty * frac, net = q * px * (1 - SLIP) * (1 - FEE - tax), cost = p.cost * frac;
    cash += net;
    const tr: Trade = { side: 'sell', t, id: p.id, qty: q, px: px * (1 - SLIP), amount: net, pnl: net - cost, ret: net / cost - 1, why };
    trades.push(tr); dayTrades.push(tr);
    p.qty -= q; p.cost -= cost;
  };
  const buy = (id: number, t: number, amt0: number, why: string): { qty: number; spent: number; px: number } | null => {
    const op = m.O_(id, t);
    if (Number.isNaN(op) || op <= 0) return null;
    const amt = Math.min(cash, amt0);
    if (amt <= 0.001 * K0) return null;
    const px = op * (1 + SLIP);
    let qty = (amt * (1 - FEE)) / px, spent = amt;
    if (o.whole) { qty = Math.floor(amt / (px * (1 + FEE))); if (qty < 1) return null; spent = qty * px * (1 + FEE); }
    if (c.fill) cash -= spent * (ETF_SLIP + FEE);
    cash -= spent;
    const tr: Trade = { side: 'buy', t, id, qty, px, amount: spent, why };
    trades.push(tr); dayTrades.push(tr);
    return { qty, spent, px };
  };
  let base = K0, haltUntil = -1;
  const plan = (t: number, eq: number) => {
    const none = (state: DayState, note: string) => ({ state, picks: [] as number[], note, list: [] as { id: number; w: number; why: string; ex: Exit }[] });
    if (o.rolling && !o.allin && c.brakes) {
      if (t < haltUntil) return none('rest-halt', `누적 -${Math.round(halt * 100)}%라 쉬는 중이에요`);
      if (haltUntil >= 0) { base = eq; haltUntil = -1; }
    }
    const draw = eq / base - 1;
    if (!o.allin && c.brakes && t <= pausedUntil) return none('rest-pause', '오늘 계좌가 -2% 넘게 빠져서 내일은 쉬어요');
    if (!o.allin && c.brakes && draw <= -halt) {
      if (o.rolling) { haltUntil = t + 5; return none('rest-halt', `누적 -${Math.round(halt * 100)}%라 5거래일 쉬고 다시 세요`); }
      return none('rest-halt', `누적 -${Math.round(halt * 100)}%라 새로 사지 않아요`);
    }
    if (regimeMA && !(IDX[t] > regimeMA[t])) return none('rest-regime', `${c.regime.idx === 2 ? '코스닥' : '코스피'}가 ${c.regime.n}일선 아래라 쉬어요`);
    const held = new Set(pos.map((p) => p.id));
    const room = c.slots - pos.length;
    if (room <= 0) return none('full', `${c.slots}종목을 다 들고 있어요`);
    const list = cand(t);
    const scale = !o.allin && c.brakes && draw <= -0.03 ? 0.5 : 1;
    const picks = list.map((id, i) => [id, i] as const).filter(([id]) => !held.has(id)).slice(0, room);
    if (!picks.length) return none('none', '조건에 맞는 종목이 없어요');
    const exs = picks.map(([id]) => exitOf(m, c, id, t));
    const wOf = (j: number) => { const w0 = baseW(exs[j].stop) * scale; return c.weight === 'rank' && !o.allin && picks.length > 1 ? Math.min(c.cap, w0 * (1.5 - j / (picks.length - 1))) : w0; };
    return {
      state: 'scan' as DayState, picks: picks.map(([id]) => id),
      note: `내일 ${picks.length}종목 사요${scale < 1 ? ' (누적 -3%라 비중 절반)' : ''}`,
      list: picks.map(([id, i], j) => ({ id, w: wOf(j), why: o.record ? reason(m, id, t, c, i) : '', ex: exs[j] })),
    };
  };
  const first = plan(start - 1, K0);
  queue = first.list;
  const k0 = m.KO[start] > 0 ? m.KO[start] : m.KC[start - 1];
  const split = o.allin ? 1 : Math.max(1, Math.round(c.buySplit));
  for (let t = start; t <= end; t++) {
    dayTrades = [];
    const eqOpen = cash + pos.reduce((a, p) => { const pc = m.C_(p.id, t - 1); return a + p.qty * (Number.isNaN(pc) ? p.px : pc); }, 0);
    // 나눠 사는 중인 종목 더 사기
    for (const p of pos) {
      if (p.todo <= 0) continue;
      const b = buy(p.id, t, p.wT * eqOpen, p.why);
      if (!b) continue;
      p.todo--; p.qty += b.qty; p.cost += b.spent; p.px = (p.cost / p.qty) / (1 + FEE);
      if (p.ex.stop > 0) p.stop = p.px * (1 - p.ex.stop);
    }
    for (const q of queue) {
      const wT = q.w / split;
      const b = buy(q.id, t, wT * eqOpen, q.why);
      if (!b) continue;
      pos.push({ id: q.id, qty: b.qty, px: b.px, cost: b.spent, t, stop: q.ex.stop > 0 ? b.px * (1 - q.ex.stop) : -1, why: q.why, peak: b.px, tpDone: false, todo: split - 1, wT, ex: q.ex });
    }
    queue = [];
    if (c.fill) { const kk = t === start ? k0 * (1 + ETF_SLIP) : m.KC[t - 1]; cash *= m.KC[t] / kk; }
    const keep: Holding[] = [];
    for (const p of pos) {
      const cl = m.C_(p.id, t);
      if (Number.isNaN(cl)) { const ls = m.last(p.id); if (ls >= 0 && ls < t) sell(p, m.C_(p.id, ls), t, '거래 정지·상장폐지'); else keep.push(p); continue; }
      const op = m.O_(p.id, t), lo = m.L_(p.id, t), hi = m.H_(p.id, t);
      const ex = p.ex, auto = c.exit === 'atr';
      if (lo <= p.stop) { sell(p, Math.min(op, p.stop), t, auto ? `손절 -${pc1(ex.stop)}(출렁임 맞춤)` : `손절 -${Math.round(c.stop * 100)}%`); continue; }
      if (ex.trail > 0 && p.t < t) { const lv = p.peak * (1 - ex.trail); if (lo <= lv) { sell(p, Math.min(op, lv), t, auto ? `고점에서 -${pc1(ex.trail)} 꺾여 팔기` : `고점에서 -${Math.round(c.trail * 100)}% 내려와 팔기`); continue; } }
      if (ex.tp > 0 && !p.tpDone) {
        const lv = p.px * (1 + ex.tp);
        if (hi >= lv) {
          const part = Math.min(1, Math.max(0.05, ex.part));
          sell(p, Math.max(op, lv), t, `익절 +${auto ? pc1(ex.tp) : `${Math.round(c.tp * 100)}%`}${part < 1 ? ` (${Math.round(part * 100)}%만)` : ''}`, part);
          if (part >= 1 || p.qty <= 1e-9) continue;
          p.tpDone = true; p.todo = 0;
        }
      }
      if (c.hold > 0 && t - p.t + 1 >= c.hold && (t < end || o.liquidate === false)) { sell(p, cl, t, `보유 ${c.hold}일 채움`); continue; }
      p.peak = Math.max(p.peak, cl);
      keep.push(p);
    }
    pos = keep;
    if (t === end && o.liquidate !== false) {
      for (const p of pos) { const cl = m.C_(p.id, end); const ls = m.last(p.id); sell(p, Number.isNaN(cl) ? (ls >= 0 && ls < end ? m.C_(p.id, ls) : p.px) : cl, end, o.window === 9 ? '대회 끝 정리' : '기간 끝 정리'); }
      pos = [];
      if (c.fill) cash *= 1 - ETF_SLIP - FEE;
    }
    const eq = cash + pos.reduce((a, p) => { const cl = m.C_(p.id, t); return a + p.qty * (Number.isNaN(cl) ? p.px : cl); }, 0);
    // 하루 -2%면 다음 날 하루만 쉬어요: 오늘 저녁 계획(내일 시가 매수)만 막고, 내일 저녁 계획은 그대로 세워요.
    // (12/31까지는 t + 1이라 내일·모레 이틀을 쉬었어요.)
    if (c.brakes && eq / prevEq - 1 <= -0.02) pausedUntil = t;
    expo += 1 - cash / eq;
    lastEq = eq; prevEq = eq; peak = Math.max(peak, eq); maxDD = Math.min(maxDD, eq / peak - 1);
    let next: Day['next'] = { state: 'end', picks: [], note: o.window === 9 ? '대회가 끝났어요' : '기간이 끝났어요' };
    if (t < end || o.liquidate === false) { const p = plan(t, eq); queue = p.list; next = { state: p.state, picks: p.picks, note: p.note, w: p.list.map((x) => x.w) }; }
    if (o.record) {
      days.push({
        t, equity: eq, cash, kospi: K0 * (m.KC[t] / k0) * (1 - ETF_SLIP) * (1 - FEE),
        holdings: pos.map((p) => { const cl = m.C_(p.id, t); const close = Number.isNaN(cl) ? p.px : cl; return { id: p.id, qty: p.qty, px: p.px, close, value: p.qty * close, ret: (p.qty * close) / p.cost - 1 }; }),
        trades: dayTrades, next,
      });
    }
  }
  return { start, end, capital: K0, days, trades, ret: lastEq / K0 - 1, holdings: pos, kospi: m.KC[end] / m.KC[start - 1] - 1, maxDD, expo: expo / Math.max(1, end - start + 1), first: { state: first.state, picks: first.picks, note: first.note }, next: queue, equity: lastEq };
}

/** 코스피 ETF를 첫날 시가에 사서 마지막 날 종가에 판 수익(비용 포함). */
export function indexReturn(m: Market, start: number, window = 9) {
  const end = Math.min(m.span()[1], start + window - 1);
  const o = m.KO[start] > 0 ? m.KO[start] : m.KC[start - 1];
  return (m.KC[end] / o) * (1 - ETF_SLIP) ** 2 * (1 - FEE) ** 2 - 1;
}
