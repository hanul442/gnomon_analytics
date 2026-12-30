// 조건(Config)으로 종목 후보를 고르고, 9거래일 대회(또는 더 긴 기간)를 하루씩 돌려요.
// 규칙은 scripts/hackathon-strategies.mjs 의 contest()와 같아요: 신호 다음 날 시가 매수, 손절·보유일·대회 끝 매도,
// 비용(수수료 0.015%, 세금 0.18%, 미끄러짐 0.1%), 브레이크 4단계(거래당 위험, 하루 -2% 다음 날 쉼, 누적 -3% 비중 절반, 누적 -5% 새 매수 멈춤).
import { FLAG, type FlagKey, type Market } from './data.ts';

export const FEE = 0.00015, TAX = 0.0018, SLIP = 0.001, ETF_SLIP = 0.0005, KEEP = 12;

export type RankKey = 'trend' | 'hi52' | 'mom20' | 'lowvol' | 'volume' | 'random';
export type FilterKey = 'foreign20' | 'noSpike' | 'rsiUnder70' | 'upDay' | 'nearMA20' | 'aboveMA20' | 'aboveMA60' | 'earnings' | 'goodNews' | 'newHigh';
export type SignalKey = 'harami' | 'engulf' | 'hammer' | 'mstar' | 'fvg' | 'ob' | 'sweep' | 'macross' | 'ma20b' | 'support' | 'resist' | 'rsi30' | 'rsi2';

export interface Config {
  rank: RankKey;
  universe: number; // 그날 거래대금 상위 몇 종목 안에서
  filters: FilterKey[];
  signals: SignalKey[]; // 하나라도 났을 때만(비우면 신호 조건 없음)
  signalDays: number; // 신호를 최근 며칠 안에서 볼지(1 = 그날만)
  regime: boolean; // 코스피가 60일선 위일 때만 새로 사기
  hold: number; // 최대 보유 거래일
  stop: number; // 손절 폭(0.07 = -7%)
  risk: number; // 손절 한 번에 잃는 계좌 비율(0.02 = 2%)
  cap: number; // 한 종목 최대 비중
  slots: number; // 동시에 들고 있을 종목 수
  brakes: boolean;
  halt?: number; // 브레이크 마지막 단계: 누적 손실이 이만큼이면 새 매수 멈춤(기본 0.05)
  fill: boolean; // 남는 현금은 코스피(ETF)에
}

export const RANKS: { id: RankKey; label: string; hint: string }[] = [
  { id: 'trend', label: '추세(52주 고가+20일 상승)', hint: '두 순위를 더해 높은 순' },
  { id: 'hi52', label: '52주 고가 근접', hint: '20일 상승한 종목 중 52주 고가에 가까운 순' },
  { id: 'mom20', label: '20일 상승률', hint: '최근 20일 많이 오른 순' },
  { id: 'lowvol', label: '낮은 변동성', hint: '60일 변동성 낮은 순' },
  { id: 'volume', label: '거래량 급증', hint: '20일 평균 대비 거래량 많은 순' },
  { id: 'random', label: '무작위(운 비교용)', hint: '아무렇게나' },
];
export const FILTERS: { id: FilterKey; label: string; group: string }[] = [
  { id: 'foreign20', label: '외국인 20일 순매수 플러스', group: '수급' },
  { id: 'noSpike', label: '급등주 제외(20일 안 하루 +15%)', group: '차트' },
  { id: 'rsiUnder70', label: 'RSI(14) 70 아래', group: '차트' },
  { id: 'upDay', label: '그날 양봉으로 오름', group: '캔들' },
  { id: 'nearMA20', label: '20일선 2% 안까지 눌림', group: '이평선' },
  { id: 'aboveMA20', label: '20일선 위', group: '이평선' },
  { id: 'aboveMA60', label: '60일선 위', group: '이평선' },
  { id: 'newHigh', label: '60일 만의 첫 52주 신고가', group: '차트' },
  { id: 'earnings', label: '최근 실적 발표 반응 +2%', group: '공시' },
  { id: 'goodNews', label: '3일 안 자사주·공급계약 공시', group: '공시' },
];
export const SIGNALS: { id: SignalKey; label: string; group: string }[] = [
  { id: 'harami', label: '양봉 잉태형', group: '캔들' },
  { id: 'engulf', label: '상승 장악형', group: '캔들' },
  { id: 'hammer', label: '망치형', group: '캔들' },
  { id: 'mstar', label: '샛별형', group: '캔들' },
  { id: 'fvg', label: 'FVG 되돌림', group: 'ICT' },
  { id: 'ob', label: '오더블록 되돌림', group: 'ICT' },
  { id: 'sweep', label: '유동성 사냥', group: 'ICT' },
  { id: 'macross', label: '5·20일선 골든크로스', group: '이평선' },
  { id: 'ma20b', label: '상승 20일선 지지 반등', group: '이평선' },
  { id: 'support', label: '60일 지지선 지킴', group: '지지·저항' },
  { id: 'resist', label: '60일 저항 돌파+거래량', group: '지지·저항' },
  { id: 'rsi30', label: 'RSI(14) 30 회복', group: 'RSI' },
  { id: 'rsi2', label: 'RSI(2) 10 아래+200일선 위', group: 'RSI' },
];
const LABEL: Record<string, string> = Object.fromEntries([...FILTERS, ...SIGNALS].map((x) => [x.id, x.label]));

/** 지금 규칙: 추세 + 외국인 20일 순매수, 그날 상위 100종목, 9일 보유, 손절 7%, 60일선, 거래당 위험 2% (전략 조사 v5). */
export const CURRENT_RULE: Config = {
  rank: 'trend', universe: 100, filters: ['foreign20'], signals: [], signalDays: 1, regime: true,
  hold: 9, stop: 0.07, risk: 0.02, cap: 0.2, slots: 5, brakes: true, halt: 0.05, fill: false,
};
export const PRESETS: { id: string; label: string; config: Config }[] = [
  { id: 'current', label: '지금 규칙(추세+외국인)', config: CURRENT_RULE },
  { id: 'trend', label: '추세만(300종목)', config: { ...CURRENT_RULE, universe: 300, filters: ['noSpike'], stop: 0.1 } },
  { id: 'harami', label: '양봉 잉태형', config: { ...CURRENT_RULE, rank: 'volume', universe: 300, filters: [], signals: ['harami'], regime: false, hold: 5 } },
  { id: 'ict', label: 'ICT 오더블록·FVG', config: { ...CURRENT_RULE, rank: 'volume', universe: 300, filters: [], signals: ['ob', 'fvg'], regime: false, hold: 5 } },
  { id: 'trendCandle', label: '추세+외국인+최근 3일 캔들', config: { ...CURRENT_RULE, signals: ['harami', 'engulf', 'hammer', 'mstar'], signalDays: 3 } },
];

let seed = 42;
export function reseed(s: number) { seed = s >>> 0; }
export const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

/** 순위 매기기. trend는 두 순위의 합(작을수록 위), 나머지는 값 순서. */
function ranked(m: Market, u: number[], t: number, rank: RankKey): number[] {
  if (rank === 'random') { const a = [...u]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  if (rank === 'trend') {
    const a = [...u].sort((x, y) => m.hi52(y, t) - m.hi52(x, t));
    const b = [...u].sort((x, y) => m.r20(y, t) - m.r20(x, t));
    const sc = new Map<number, number>();
    a.forEach((id, i) => sc.set(id, i));
    b.forEach((id, i) => sc.set(id, (sc.get(id) ?? 0) + i));
    return [...u].sort((x, y) => (sc.get(x) ?? 0) - (sc.get(y) ?? 0));
  }
  if (rank === 'hi52') return u.filter((id) => m.r20(id, t) > 0).sort((x, y) => m.hi52(y, t) - m.hi52(x, t));
  if (rank === 'mom20') return [...u].sort((x, y) => m.r20(y, t) - m.r20(x, t));
  if (rank === 'lowvol') return [...u].sort((x, y) => m.vol60(x, t) - m.vol60(y, t));
  return [...u].sort((x, y) => (m.vr(y, t) || 0) - (m.vr(x, t) || 0));
}

const FILTER_FLAG: Partial<Record<FilterKey, FlagKey>> = { upDay: 'upDay', nearMA20: 'nearMA20', aboveMA20: 'aboveMA20', aboveMA60: 'aboveMA60', earnings: 'earnings', goodNews: 'goodNews', newHigh: 'newHigh' };
function passes(m: Market, id: number, t: number, f: FilterKey): boolean {
  if (f === 'foreign20') return m.f20(id, t) > 0;
  if (f === 'noSpike') return !(m.max20(id, t) > 0.15);
  if (f === 'rsiUnder70') return m.rsi14(id, t) < 70;
  return (m.flags(id, t) & FLAG[FILTER_FLAG[f]!]) !== 0;
}
/** 최근 signalDays 안(그날 포함)에 고른 신호 중 하나가 난 날. 없으면 -1. */
function signalHit(m: Market, id: number, t: number, c: Config): { day: number; keys: SignalKey[] } | null {
  let mask = 0;
  for (const s of c.signals) mask |= FLAG[s];
  for (let d = t; d > t - c.signalDays && d >= 0; d--) {
    const f = m.flags(id, d) & mask;
    if (f) return { day: d, keys: c.signals.filter((s) => f & FLAG[s]) };
  }
  return null;
}

/** 신호일 t의 매수 후보(많아야 KEEP개), 순위 순. */
export function candidates(m: Market, t: number, c: Config): number[] {
  const u = m.universe(t, c.universe);
  if (!u.length) return [];
  let l = ranked(m, u, t, c.rank);
  const fs = c.filters.filter((f) => f !== 'noSpike');
  if (fs.length) l = l.filter((id) => fs.every((f) => passes(m, id, t, f)));
  if (c.signals.length) l = l.filter((id) => signalHit(m, id, t, c));
  if (c.filters.includes('noSpike')) l = l.filter((id) => passes(m, id, t, 'noSpike'));
  return l.slice(0, KEEP);
}

/** 왜 샀는지 한 줄. */
export function reason(m: Market, id: number, t: number, c: Config, place: number): string {
  const bits: string[] = [];
  const rl = RANKS.find((r) => r.id === c.rank)!.label.replace(/\(.*\)/, '');
  bits.push(c.rank === 'random' ? '무작위로 뽑힘' : `${rl} ${place + 1}위`);
  const h = m.hi52(id, t), r = m.r20(id, t);
  if (c.rank === 'trend' || c.rank === 'hi52') bits.push(`52주 고가의 ${(h * 100).toFixed(0)}%`);
  if (c.rank === 'trend' || c.rank === 'mom20' || c.rank === 'hi52') bits.push(`20일 ${r >= 0 ? '+' : ''}${(r * 100).toFixed(1)}%`);
  if (c.rank === 'volume') bits.push(`거래량 ${m.vr(id, t).toFixed(1)}배`);
  for (const f of c.filters) if (f !== 'noSpike') bits.push(LABEL[f]);
  if (c.signals.length) { const s = signalHit(m, id, t, c); if (s) bits.push(s.keys.map((k) => LABEL[k]).join('·') + (s.day < t ? ` (${t - s.day}일 전)` : '')); }
  return bits.join(' · ');
}

export type DayState = 'rest-regime' | 'rest-pause' | 'rest-halt' | 'scan' | 'none' | 'full' | 'end';
export interface Trade { side: 'buy' | 'sell'; t: number; id: number; qty: number; px: number; amount: number; pnl?: number; ret?: number; why: string }
export interface Holding { id: number; qty: number; px: number; cost: number; t: number; stop: number; why: string }
export interface Day {
  t: number;
  equity: number; // 장 마감 평가금액
  cash: number;
  kospi: number; // 같은 돈을 코스피에 넣었을 때
  holdings: { id: number; qty: number; px: number; close: number; value: number; ret: number }[];
  trades: Trade[];
  next: { state: DayState; picks: number[]; note: string }; // 장 끝나고 내일 무엇을 할지
}
export interface Run { start: number; end: number; capital: number; days: Day[]; trades: Trade[]; holdings: Holding[]; ret: number; kospi: number; maxDD: number; expo: number; first: { state: DayState; picks: number[]; note: string } }

export interface RunOpts {
  window: number; // 거래일 수(대회는 9)
  capital: number;
  whole: boolean; // 주식을 1주 단위로 살지(검증은 소수 주)
  record: boolean; // 화면용 하루 기록을 남길지
  allin?: boolean; // 무작위 상대 팀용: 20%씩, 브레이크 없음
  candidatesOf?: (t: number) => number[]; // 같은 조건을 여러 번 돌릴 때 후보를 미리 계산해 둔 것
  liquidate?: boolean; // 마지막 날 다 팔지(기본 예). 거래실 종이 매매는 들고 있는 채로 둬요
}

/** 한 번의 대회(start부터 window 거래일)를 돌려요. 신호는 start-1 장 마감 기준. */
export function run(m: Market, c: Config, start: number, o: RunOpts): Run {
  const end = Math.min(m.T - 1, start + o.window - 1);
  const K0 = o.capital;
  let lastEq = K0, cash = K0, pos: Holding[] = [], queue: { id: number; w: number; why: string }[] = [], pausedUntil = -1, peak = K0, prevEq = K0, maxDD = 0, expo = 0;
  const wBase = o.allin ? 0.2 : Math.min(c.cap, c.risk / c.stop);
  const trades: Trade[] = [], days: Day[] = [];
  let dayTrades: Trade[] = [];
  const cand = o.candidatesOf ?? ((t: number) => candidates(m, t, c));
  const sell = (p: Holding, px: number, t: number, why: string) => {
    const net = p.qty * px * (1 - SLIP) * (1 - FEE - TAX);
    cash += net;
    const tr: Trade = { side: 'sell', t, id: p.id, qty: p.qty, px: px * (1 - SLIP), amount: net, pnl: net - p.cost, ret: net / p.cost - 1, why };
    trades.push(tr); dayTrades.push(tr);
  };
  const plan = (t: number, eq: number) => {
    const draw = eq / K0 - 1;
    const none = (state: DayState, note: string) => ({ state, picks: [] as number[], note, list: [] as { id: number; w: number; why: string }[] });
    if (!o.allin && c.brakes && t <= pausedUntil) return none('rest-pause', '오늘 계좌가 -2% 넘게 빠져서 내일은 쉬어요');
    const halt = c.halt ?? 0.05;
    if (!o.allin && c.brakes && draw <= -halt) return none('rest-halt', `누적 -${Math.round(halt * 100)}%라 새로 사지 않아요`);
    if (c.regime && !(m.KC[t] > m.KMA60[t])) return none('rest-regime', '코스피가 60일선 아래라 쉬어요');
    const held = new Set(pos.map((p) => p.id));
    const room = c.slots - pos.length;
    if (room <= 0) return none('full', `${c.slots}종목을 다 들고 있어요`);
    const list = cand(t);
    const scale = !o.allin && c.brakes && draw <= -0.03 ? 0.5 : 1;
    const picks = list.map((id, i) => [id, i] as const).filter(([id]) => !held.has(id)).slice(0, room);
    if (!picks.length) return none('none', '조건에 맞는 종목이 없어요');
    const w = Math.min(c.cap, wBase) * scale;
    return {
      state: 'scan' as DayState, picks: picks.map(([id]) => id),
      note: `내일 ${picks.length}종목 사요${scale < 1 ? ' (누적 -3%라 비중 절반)' : ''}`,
      list: picks.map(([id, i]) => ({ id, w, why: o.record ? reason(m, id, t, c, i) : '' })),
    };
  };
  const first = plan(start - 1, K0);
  queue = first.list;
  const k0 = m.KO[start] > 0 ? m.KO[start] : m.KC[start - 1];
  for (let t = start; t <= end; t++) {
    dayTrades = [];
    const eqOpen = cash + pos.reduce((a, p) => { const pc = m.C(p.id, t - 1); return a + p.qty * (Number.isNaN(pc) ? p.px : pc); }, 0);
    for (const b of queue) {
      const op = m.O(b.id, t);
      if (Number.isNaN(op) || op <= 0) continue;
      const amt = Math.min(cash, b.w * eqOpen);
      if (amt <= 0.001 * K0) continue;
      const px = op * (1 + SLIP);
      let qty = amt * (1 - FEE) / px, spent = amt;
      if (o.whole) { qty = Math.floor(amt / (px * (1 + FEE))); if (qty < 1) continue; spent = qty * px * (1 + FEE); }
      if (c.fill) cash -= spent * (ETF_SLIP + FEE);
      cash -= spent;
      const h: Holding = { id: b.id, qty, px, cost: spent, t, stop: c.stop >= 1 ? -1 : px * (1 - c.stop), why: b.why };
      pos.push(h);
      const tr: Trade = { side: 'buy', t, id: b.id, qty, px, amount: spent, why: b.why };
      trades.push(tr); dayTrades.push(tr);
    }
    queue = [];
    if (c.fill) { const kk = t === start ? k0 * (1 + ETF_SLIP) : m.KC[t - 1]; cash *= m.KC[t] / kk; }
    const keep: Holding[] = [];
    for (const p of pos) {
      const cl = m.C(p.id, t);
      if (Number.isNaN(cl)) { const ls = m.last(p.id, t - 1); if (ls >= 0 && ls < t) sell(p, m.C(p.id, ls), t, '거래 정지·상장폐지'); else keep.push(p); continue; }
      if (m.L(p.id, t) <= p.stop) { sell(p, Math.min(m.O(p.id, t), p.stop), t, `손절 -${Math.round(c.stop * 100)}%`); continue; }
      if (t - p.t + 1 >= c.hold && (t < end || o.liquidate === false)) { sell(p, cl, t, `보유 ${c.hold}일 채움`); continue; }
      keep.push(p);
    }
    pos = keep;
    if (t === end && o.liquidate !== false) {
      for (const p of pos) { const cl = m.C(p.id, end); const ls = m.last(p.id, end); sell(p, Number.isNaN(cl) ? (ls >= 0 && ls < end ? m.C(p.id, ls) : p.px) : cl, end, o.window === 9 ? '대회 끝 정리' : '기간 끝 정리'); }
      pos = [];
      if (c.fill) cash *= 1 - ETF_SLIP - FEE;
    }
    const eq = cash + pos.reduce((a, p) => { const cl = m.C(p.id, t); return a + p.qty * (Number.isNaN(cl) ? p.px : cl); }, 0);
    if (c.brakes && eq / prevEq - 1 <= -0.02) pausedUntil = t + 1;
    expo += 1 - cash / eq;
    lastEq = eq; prevEq = eq; peak = Math.max(peak, eq); maxDD = Math.min(maxDD, eq / peak - 1);
    let next = { state: 'end' as DayState, picks: [] as number[], note: o.window === 9 ? '대회가 끝났어요' : '기간이 끝났어요' };
    if (t < end || o.liquidate === false) { const p = plan(t, eq); queue = p.list; next = { state: p.state, picks: p.picks, note: p.note }; }
    if (o.record) {
      days.push({
        t, equity: eq, cash, kospi: K0 * (m.KC[t] / k0) * (1 - ETF_SLIP) * (1 - FEE),
        holdings: pos.map((p) => { const cl = m.C(p.id, t); const close = Number.isNaN(cl) ? p.px : cl; return { id: p.id, qty: p.qty, px: p.px, close, value: p.qty * close, ret: (p.qty * close) / p.cost - 1 }; }),
        trades: dayTrades, next,
      });
    }
  }
  return { start, end, capital: K0, days, trades, ret: lastEq / K0 - 1, holdings: pos, kospi: m.KC[end] / m.KC[start - 1] - 1, maxDD, expo: expo / (end - start + 1), first: { state: first.state, picks: first.picks, note: first.note } };
}

/** 코스피 ETF를 첫날 시가에 사서 마지막 날 종가에 판 수익(비용 포함). */
export function indexReturn(m: Market, start: number, window = 9) {
  const end = Math.min(m.T - 1, start + window - 1);
  const o = m.KO[start] > 0 ? m.KO[start] : m.KC[start - 1];
  return (m.KC[end] / o) * (1 - ETF_SLIP) ** 2 * (1 - FEE) ** 2 - 1;
}
