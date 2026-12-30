// 질문 따라가기: 한 화면에 질문 하나씩(어디서 고를까 → 무엇부터 볼까 → 꼭 맞을 조건 → 언제 살까 → 시장 → 언제 팔까 → 몇 종목).
// 답을 누를 때마다 전략이 바로 바뀌고 오른쪽(폰은 아래) 성적이 다시 계산돼요. 처음 답은 지금 규칙과 같아요.
// 대회 길이·시험 기간·비용은 건드리지 않아요. 세부 숫자는 블록 화면에서 고쳐요.
import { useState } from 'react';
import { ALL10, ATR_DEF, CURRENT_RANGE, CURRENT_RULE, R300, sig, type Cond, type Config, type RankItem, type Sig } from '../engine/engine';
import { readSaved, same, writeSaved } from './Builder';
import { summary } from './describe';

interface Ans { where: string; first: string[]; must: string[]; buy: string[]; market: string; exit: 'fixed' | 'atr'; stop: number; tp: number; hold: number; slots: number; risk: number; brakes: boolean }
export const START: Ans = { where: 'top100', first: ['trend'], must: ['frn'], buy: ['now'], market: 'k60', exit: 'fixed', stop: 7, tp: 0, hold: 9, slots: 5, risk: 2, brakes: true };
const KEY = 'gnomon-lab:wizard';
const readAns = (): Ans => {
  try {
    const x = { ...START, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
    // 예전엔 '무엇부터 볼까'가 하나만이었어요
    if (!Array.isArray(x.first)) x.first = [String(x.first ?? 'trend')];
    return x;
  } catch { return START; }
};

type Opt = [string, string, string?]; // 값, 이름, 한 줄 설명
const WHERE: Opt[] = [
  ['top100', '거래대금 많은 100종목', '지금 규칙. 그날 돈이 가장 많이 몰린 종목들'],
  ['top300', '거래대금 많은 300종목', '조금 더 넓게'],
  ['all', '전 종목(하루 평균 10억 이상)', '조사에서 쓴 전 종목 범위'],
  ['kosdaq', '코스닥 중소형(시총 1천억~1조)', '작고 가벼운 종목'],
];
const FIRST: Opt[] = [
  ['trend', '오르는 종목', '52주 고점 가까이 + 20일 동안 많이 오른 순'],
  ['volume', '거래량이 갑자기 는 종목', '20일 평균보다 거래량이 많이 터진 순'],
  ['foreign', '외국인이 많이 산 종목', '20일 외국인 순매수가 많은 순'],
  ['dip', '많이 빠진 종목', '20일 동안 많이 내린 순'],
  ['calm', '덜 출렁이는 종목', '60일 동안 하루 움직임이 작은 순'],
  ['none', '순서 없이', '거래대금 많은 순으로만 봐요'],
];
const MUST: Opt[] = [
  ['frn', '외국인이 20일 동안 순매수', ''],
  ['ma60', '60일선 위', ''],
  ['ma120', '120일선 위', ''],
  ['slope', '20일선이 오르는 중', ''],
  ['nospike', '최근 하루 15% 넘게 오른 종목 빼기', ''],
  ['norsi', '과열(RSI 70 넘음) 빼기', ''],
];
const BUY: Opt[] = [
  ['now', '바로 사요', '순위대로 내일 시가에 사요'],
  ['pull', '오른 뒤 눌렸을 때', '20일 +10% 뒤 고점에서 -3~8%, 양봉'],
  ['boxIn', '좁은 횡보 박스 안에 있을 때', '40일 동안 ±5% 안에서 움직임'],
  ['breakout', '고점을 거래량 실어 뚫을 때', '60일 고점 돌파 + 거래량 1.5배'],
  ['maBounce', '20일선에 닿고 반등할 때', ''],
  ['harami', '양봉 잉태형이 나올 때', ''],
  ['ob', 'ICT 오더블록으로 되돌릴 때', ''],
  ['combo', '한서님 조합이 나올 때', '오더블록+잉태형+마더 돌파 뒤 지지(최근 3일)'],
];
const MARKET: Opt[] = [
  ['k60', '코스피가 60일선 아래면 새로 안 사요', '지금 규칙'],
  ['k20', '코스피가 20일선 아래면 새로 안 사요', '더 자주 쉬어요'],
  ['q60', '코스닥이 60일선 아래면 새로 안 사요', '코스닥 종목 위주일 때'],
  ['off', '시장은 안 봐요', ''],
];

const MUSTC: Record<string, Cond> = {
  frn: { k: 'frn', n: 20, op: 'gt', v: 0 }, ma60: { k: 'aboveMA', n: 60, op: 'is', v: 0 }, ma120: { k: 'aboveMA', n: 120, op: 'is', v: 0 },
  slope: { k: 'slope', n: 20, op: 'gt', v: 0 }, nospike: { k: 'spike', n: 20, op: 'lt', v: 15 }, norsi: { k: 'rsi', n: 14, op: 'lt', v: 70 },
};
const RANK: Record<string, RankItem[]> = {
  trend: CURRENT_RULE.rank, volume: [{ k: 'vr', n: 20, desc: true, w: 1 }], foreign: [{ k: 'frn', n: 20, desc: true, w: 1 }],
  dip: [{ k: 'ret', n: 20, desc: false, w: 1 }], calm: [{ k: 'vol', n: 60, desc: false, w: 1 }], none: [],
};
const SIGNAL: Record<string, () => Sig> = {
  pull: () => sig('pull', [10, 3, 8, 1]), boxIn: () => sig('boxIn', [40, 5, 0]), breakout: () => sig('breakout'), maBounce: () => sig('maBounce'),
  harami: () => sig('harami'), ob: () => sig('ob'), combo: () => sig('combo'),
};

/** 고른 기준들의 순위를 같은 무게로 더해요(같은 지표는 한 번만). */
const rankOf = (first: string[]): RankItem[] => {
  const out: RankItem[] = [];
  for (const f of first) for (const it of RANK[f] ?? []) if (!out.some((x) => x.k === it.k && x.n === it.n)) out.push(it);
  return out;
};
/** 서로 부딪히는 답 안내. */
function clashes(a: Ans): string[] {
  const w: string[] = [];
  if (a.first.includes('trend') && a.first.includes('dip')) w.push('"오르는 종목"과 "많이 빠진 종목"은 반대 방향이라 섞으면 순위가 흐려져요. 하나만 고르는 게 나아요.');
  if (a.first.includes('dip') && a.must.some((m) => m === 'ma60' || m === 'ma120' || m === 'slope')) w.push('"많이 빠진 종목"을 고르면서 이평선 위·20일선 상승을 꼭 맞추라고 하면 남는 종목이 거의 없을 수 있어요.');
  if (a.first.includes('trend') && a.buy.includes('boxIn')) w.push('"오르는 종목"과 "좁은 횡보 박스"는 잘 안 겹쳐요. 살 날이 드물 수 있어요.');
  if (a.where === 'kosdaq' && (a.market === 'k60' || a.market === 'k20')) w.push('코스닥 중소형만 보는데 시장은 코스피로 보고 있어요. "코스닥이 60일선 아래면"이 더 맞을 수 있어요.');
  if (a.first.includes('foreign') && a.must.includes('frn')) w.push('외국인 순매수를 순서에도, 꼭 맞을 조건에도 넣었어요. 괜찮지만 외국인을 두 번 보는 셈이에요.');
  return w;
}

/** 답 → 전략. 대회 길이·기간·비용·나눠 사기 같은 세부값은 지금 화면 전략 것을 그대로 둬요. */
export function build(a: Ans, keep: Config): Config {
  const range = a.where === 'top300' ? R300 : a.where === 'all' ? ALL10 : a.where === 'kosdaq' ? { ...ALL10, market: 2 as const, capMin: 1000, capMax: 10000 } : CURRENT_RANGE;
  const buy = a.buy.filter((b) => b !== 'now');
  return {
    ...keep,
    range, rank: rankOf(a.first), random: false,
    filters: a.must.map((k) => MUSTC[k]).filter(Boolean),
    signals: buy.map((b) => SIGNAL[b]()), signalDays: buy.includes('combo') ? 3 : 1,
    regime: a.market === 'off' ? { on: false, idx: 1, n: 60 } : { on: true, idx: a.market === 'q60' ? 2 : 1, n: a.market === 'k20' ? 20 : 60 },
    stop: a.stop / 100, tp: a.tp / 100, tpPart: 1, trail: 0, hold: a.hold,
    exit: a.exit === 'atr' ? 'atr' : undefined, atr: a.exit === 'atr' ? { ...ATR_DEF, ...(keep.atr ?? {}) } : undefined,
    slots: a.slots, weight: 'risk', risk: a.risk / 100, cap: Math.max(0.2, 1 / a.slots),
    brakes: a.brakes, halt: CURRENT_RULE.halt,
  };
}

const STEPS = ['where', 'first', 'must', 'buy', 'market', 'sell', 'size', 'done'] as const;
const Q: Record<(typeof STEPS)[number], string> = {
  where: '어디서 종목을 고를까요?', first: '그중에서 어떤 종목부터 볼까요?', must: '꼭 맞아야 하는 조건이 있나요?', buy: '언제 살까요?',
  market: '시장이 나쁠 때는 어떻게 할까요?', sell: '언제 팔까요?', size: '한 번에 몇 종목을, 얼마씩 살까요?', done: '전략이 만들어졌어요',
};
const NOTE: Partial<Record<(typeof STEPS)[number], string>> = {
  first: '여러 개 고를 수 있어요. 고른 기준마다 순위를 매겨 같은 무게로 더한 순서로 봐요.',
  must: '여러 개 고를 수 있어요. 고른 건 모두 맞아야 해요. 하나도 안 골라도 돼요.',
  buy: '여러 개 고르면 하나라도 나오면 사요. "바로 사요"를 고르면 신호 없이 순위대로 사요.',
  sell: '먼저 닿는 쪽으로 팔아요. 고르면 성적이 바로 다시 계산돼요.',
};

function Choices({ opts, value, multi, onPick }: { opts: Opt[]; value: string | string[]; multi?: boolean; onPick: (v: string) => void }) {
  const on = (v: string) => (Array.isArray(value) ? value.includes(v) : value === v);
  return (
    <div className="wz-opts" role={multi ? 'group' : 'radiogroup'}>
      {opts.map(([v, l, d]) => (
        <button type="button" key={v} className={`wz-opt${on(v) ? ' on' : ''}`} aria-pressed={on(v)} onClick={() => onPick(v)}>
          <span className="wz-mark" aria-hidden>{on(v) ? (multi ? '✓' : '●') : ''}</span>
          <span className="wz-l"><b>{l}</b>{d && <small>{d}</small>}</span>
        </button>
      ))}
    </div>
  );
}
function Pills({ label, opts, value, onPick }: { label: string; opts: [number, string][]; value: number; onPick: (v: number) => void }) {
  return (
    <div className="wz-pills"><span className="flbl">{label}</span>
      <div className="chips">{opts.map(([v, l]) => <button type="button" key={v} className={`chip${v === value ? ' on' : ''}`} aria-pressed={v === value} onClick={() => onPick(v)}>{l}</button>)}</div>
    </div>
  );
}

export function Wizard({ c, onChange, onBlocks }: { c: Config; onChange: (c: Config) => void; onBlocks: () => void }) {
  const [a, setA] = useState<Ans>(readAns);
  const [i, setI] = useState(0);
  const [name, setName] = useState('');
  const [savedAs, setSavedAs] = useState('');
  const step = STEPS[i];
  const put = (p: Partial<Ans>) => { const n = { ...a, ...p }; setA(n); localStorage.setItem(KEY, JSON.stringify(n)); onChange(build(n, c)); setSavedAs(''); };
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const pickBuy = (v: string) => {
    if (v === 'now') return put({ buy: ['now'] });
    const l = toggle(a.buy.filter((x) => x !== 'now'), v);
    put({ buy: l.length ? l : ['now'] });
  };
  const pickFirst = (v: string) => {
    if (v === 'none') return put({ first: ['none'] });
    const l = toggle(a.first.filter((x) => x !== 'none'), v);
    put({ first: l.length ? l : ['none'] });
  };
  const warn = clashes(a);
  const save = () => { const n = name.trim() || `내 전략 ${readSaved().length + 1}`; const l = [...readSaved().filter((s) => s.name !== n), { name: n, config: c }]; writeSaved(l); setSavedAs(n); setName(''); };

  return (
    <div className="wizard">
      <div className="wz-top">
        <span className="wz-count">{i < STEPS.length - 1 ? `질문 ${i + 1} / ${STEPS.length - 1}` : '끝'}</span>
        <div className="wz-bar" aria-hidden><span style={{ width: `${(i / (STEPS.length - 1)) * 100}%` }} /></div>
      </div>
      {!same(build(a, c), c) && (
        <p className="wz-diff">지금 화면 전략은 블록이나 프리셋에서 고친 거라 아래 답과 달라요. 답을 하나 누르거나 <button type="button" className="link" onClick={() => onChange(build(a, c))}>답대로 맞추기</button>를 누르면 답대로 바뀌어요.</p>
      )}
      <h3 className="wz-q">{Q[step]}</h3>
      {NOTE[step] && <p className="hint">{NOTE[step]}</p>}
      {warn.length > 0 && step !== 'done' && <ul className="wz-warn">{warn.map((x) => <li key={x}>{x}</li>)}</ul>}

      {step === 'where' && <Choices opts={WHERE} value={a.where} onPick={(v) => put({ where: v })} />}
      {step === 'first' && (<>
        <Choices multi opts={FIRST} value={a.first} onPick={pickFirst} />
        <p className="wz-how">지금 순서: {a.first.includes('none') ? '거래대금 많은 순' : a.first.map((f) => FIRST.find((o) => o[0] === f)?.[1]).join(' + ')}{a.first.length > 1 ? ' (순위를 같은 무게로 더해요)' : ''}</p>
      </>)}
      {step === 'must' && <Choices multi opts={MUST} value={a.must} onPick={(v) => put({ must: toggle(a.must, v) })} />}
      {step === 'buy' && <Choices multi opts={BUY} value={a.buy} onPick={pickBuy} />}
      {step === 'market' && <Choices opts={MARKET} value={a.market} onPick={(v) => put({ market: v })} />}
      {step === 'sell' && (<>
        <Choices opts={[['fixed', '내가 숫자로 정할게요', '모든 종목에 같은 손절·익절'], ['atr', '종목마다 알아서', '많이 출렁이는 종목은 넓게, 얌전한 종목은 좁게. 오르는 동안 들고 가다 꺾이면 팔아요']]} value={a.exit} onPick={(v) => put({ exit: v as Ans['exit'] })} />
        {a.exit === 'fixed' ? (<>
          <Pills label="얼마나 빠지면 손절할까요?" value={a.stop} opts={[[3, '-3%'], [5, '-5%'], [7, '-7%'], [10, '-10%'], [0, '안 해요']]} onPick={(v) => put({ stop: v })} />
          <Pills label="얼마나 오르면 익절할까요?" value={a.tp} opts={[[0, '안 해요'], [5, '+5%'], [10, '+10%'], [20, '+20%']]} onPick={(v) => put({ tp: v })} />
        </>) : (
          <p className="hint">산 전날 그 종목이 하루에 평균 얼마나 움직였는지(최근 14일)를 재서, 손절은 그 폭의 2배(3~20% 안), 익절은 3배에서 절반을 팔고, 나머지는 고점에서 2.5배만큼 내려오면 팔아요. 배수는 블록 화면에서 바꿀 수 있어요.</p>
        )}
        <Pills label="최대 며칠 들고 있을까요?" value={a.hold} opts={[[3, '3일'], [5, '5일'], [9, '9일'], [20, '20일'], [0, '제한 없음']]} onPick={(v) => put({ hold: v })} />
      </>)}
      {step === 'size' && (<>
        <Pills label="한 번에 들고 있을 종목 수" value={a.slots} opts={[[3, '3종목'], [5, '5종목'], [10, '10종목']]} onPick={(v) => put({ slots: v })} />
        <Pills label="한 번 거래에서 계좌의 몇 %까지 잃어도 될까요?" value={a.risk} opts={[[1, '1%'], [2, '2%'], [3, '3%']]} onPick={(v) => put({ risk: v })} />
        <Pills label="누적 -5%면 잠깐 새로 안 사는 브레이크" value={a.brakes ? 1 : 0} opts={[[1, '켜요'], [0, '꺼요']]} onPick={(v) => put({ brakes: v === 1 })} />
      </>)}
      {step === 'done' && (
        <div className="wz-done">
          <p className="cond-sum">{summary(c)}</p>
          <p className="hint">성적은 {window.innerWidth < 900 ? '아래' : '오른쪽'}에 바로 나와 있어요. 거래당 위험 {a.risk}%는 손절가까지 빠졌을 때 계좌에서 잃는 몫이라, 손절이 좁을수록 한 종목에 더 많이 사요.</p>
          <div className="save-row">
            <input className="txtin" value={name} placeholder="이 전략에 이름 붙이기" onChange={(e) => setName(e.target.value)} aria-label="전략 이름" />
            <button type="button" className="ghost sm" onClick={save}>저장</button>
          </div>
          {savedAs && <p className="ok-line">✓ "{savedAs}"로 저장했어요. 비교·거래실에서 고를 수 있어요.</p>}
          <div className="row"><button type="button" className="link" onClick={onBlocks}>세부 숫자는 블록에서 고치기</button><button type="button" className="link" onClick={() => setI(0)}>처음 질문부터 다시</button></div>
        </div>
      )}

      <div className="wz-nav">
        <button type="button" className="ghost" disabled={i === 0} onClick={() => setI(i - 1)}>← 이전</button>
        {i < STEPS.length - 1 && <button type="button" className="primary" onClick={() => setI(i + 1)}>{i === STEPS.length - 2 ? '다 됐어요' : '다음 →'}</button>}
      </div>
    </div>
  );
}
