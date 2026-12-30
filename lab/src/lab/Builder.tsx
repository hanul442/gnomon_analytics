// 전략 만들기: 7개 블록을 위에서 아래로(종목 범위 → 줄세우기 → 거르기 → 진입 신호 → 시장 → 사고팔기 → 시험 기간).
// 블록마다 닫으면 한 줄 요약만 보여요. 숫자는 다 직접 넣을 수 있고, 기본값은 지금 규칙이에요.
// 거르기는 모두 맞아야 하고, 진입 신호는 하나라도 나면 돼요. 만든 전략은 이름을 붙여 이 기기에 저장해요.
import { useState, type ReactNode } from 'react';
import { ATR_DEF, CURRENT_RULE, FEAT_BY, FEATS, PRESETS, upgrade, type Cond, type Config, type RankItem } from '../engine/engine';
import type { FeatKey } from '../engine/features';
import { BOOL_BY, BOOLS, SIG_BY, SIGS, type BoolKey, type SigKey } from '../engine/signals';
import { Num, Seg } from '../ui/Num';
import { filterText, marketText, periodText, rangeText, rankText, signalText, tradeText } from './describe';
import { dashed, toNum } from '../ui/format';
import { uploadMine } from '../trade/store';

export interface Saved { name: string; config: Config }
const KEY = 'gnomon-lab:strategies';
export const readSaved = (): Saved[] => { try { return (JSON.parse(localStorage.getItem(KEY) ?? '[]') as Saved[]).map((s) => ({ name: s.name, config: upgrade(s.config) })); } catch { return []; } };
export const writeSaved = (l: Saved[]) => localStorage.setItem(KEY, JSON.stringify(l));
// 저장 모양(칸 순서·빠진 칸)이 달라도 같은 조건이면 같다고 봐요
const canon = (x: unknown): unknown => Array.isArray(x) ? x.map(canon) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x as Record<string, unknown>).filter(([, v]) => v !== undefined && v !== false).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canon(v)])) : x;
export const same = (a: Config, b: Config) => JSON.stringify(canon(upgrade(a))) === JSON.stringify(canon(upgrade(b)));
const OPEN_KEY = 'gnomon-lab:open';

function Block({ id, no, title, sum, open, onToggle, children, note }: { id: string; no: number; title: string; sum: string; open: boolean; onToggle: (id: string) => void; children: ReactNode; note?: string }) {
  return (
    <section className={`blk${open ? ' open' : ''}`}>
      <button type="button" className="blk-h" aria-expanded={open} onClick={() => onToggle(id)}>
        <span className="no">{no}</span>
        <span className="blk-t"><b>{title}</b><span className="blk-s">{sum}</span></span>
        <span className="chev" aria-hidden>{open ? '−' : '+'}</span>
      </button>
      {open && <div className="blk-b">{note && <p className="hint">{note}</p>}{children}</div>}
    </section>
  );
}

const groupsOf = <T extends { group: string }>(l: T[]) => l.reduce<Record<string, T[]>>((a, x) => { (a[x.group] ??= []).push(x); return a; }, {});
function FeatSelect({ value, onChange, withBools }: { value: string; onChange: (k: string) => void; withBools?: boolean }) {
  return (
    <select className="fsel" value={value} onChange={(e) => onChange(e.target.value)} aria-label="지표">
      {Object.entries(groupsOf(FEATS)).map(([g, l]) => <optgroup key={g} label={g}>{l.map((f) => <option key={f.k} value={f.k}>{f.label}</option>)}</optgroup>)}
      {withBools && Object.entries(groupsOf(BOOLS)).map(([g, l]) => <optgroup key={`b${g}`} label={`${g}(예/아니오)`}>{l.map((f) => <option key={f.k} value={f.k}>{f.label}</option>)}</optgroup>)}
    </select>
  );
}
const newCond = (k: string): Cond => {
  const f = FEAT_BY[k as FeatKey];
  if (f) return { k: f.k, n: f.n ?? 0, op: f.k === 'spike' || f.k === 'vol' || f.k === 'rsi' ? 'lt' : 'gt', v: f.k === 'rsi' ? 70 : f.k === 'spike' ? 15 : f.k === 'tv' ? 10 : f.k === 'vr' ? 1.5 : f.k === 'hi' ? -10 : 0 };
  const b = BOOL_BY[k as BoolKey];
  return { k: b.k, n: b.n?.def ?? 0, op: 'is', v: 0, p: b.p?.def };
};

function CondRow({ f, onChange, onRemove }: { f: Cond; onChange: (f: Cond) => void; onRemove: () => void }) {
  const fd = FEAT_BY[f.k as FeatKey], bd = BOOL_BY[f.k as BoolKey];
  return (
    <div className="crow">
      <FeatSelect value={f.k} withBools onChange={(k) => onChange(newCond(k))} />
      {fd ? (<>
        {fd.n !== undefined && <Num label="기간" value={f.n} unit="일" min={1} max={1000} onChange={(n) => onChange({ ...f, n: Math.round(n) })} />}
        <Seg small value={f.op} options={[['gt', '보다 큼'], ['lt', '보다 작음']]} onChange={(op) => onChange({ ...f, op })} />
        <Num label="값" value={f.v} unit={fd.unit} onChange={(v) => onChange({ ...f, v })} hint={fd.hint} />
      </>) : (<>
        {bd.n && <Num label={bd.n.label} value={f.n} unit={bd.n.unit} min={bd.n.min ?? 1} onChange={(n) => onChange({ ...f, n: Math.round(n) })} />}
        {bd.p && <Num label={bd.p.label} value={f.p ?? bd.p.def} unit={bd.p.unit} onChange={(p) => onChange({ ...f, p })} />}
        <Seg small value={f.op} options={[['is', '맞음'], ['not', '아님']]} onChange={(op) => onChange({ ...f, op })} />
      </>)}
      <button type="button" className="x" aria-label="이 조건 빼기" onClick={onRemove}>×</button>
    </div>
  );
}
function RankRow({ r, multi, onChange, onRemove }: { r: RankItem; multi: boolean; onChange: (r: RankItem) => void; onRemove: () => void }) {
  const fd = FEAT_BY[r.k];
  return (
    <div className="crow">
      <FeatSelect value={r.k} onChange={(k) => { const f = FEAT_BY[k as FeatKey]; onChange({ k: f.k, n: f.n ?? 0, desc: r.desc, w: r.w }); }} />
      {fd.n !== undefined && <Num label="기간" value={r.n} unit="일" min={1} max={1000} onChange={(n) => onChange({ ...r, n: Math.round(n) })} />}
      <Seg small value={r.desc} options={[[true, '높은 순'], [false, '낮은 순']]} onChange={(desc) => onChange({ ...r, desc })} />
      {multi && <Num label="가중치" value={r.w} min={0} max={10} step={0.5} onChange={(w) => onChange({ ...r, w })} />}
      <button type="button" className="x" aria-label="이 기준 빼기" onClick={onRemove}>×</button>
    </div>
  );
}

export function Builder({ c, onChange, capital, onCapital, sectors, span }: { c: Config; onChange: (c: Config) => void; capital: number; onCapital: (n: number) => void; sectors: string[]; span: [number, number] }) {
  const [saved, setSaved] = useState<Saved[]>(readSaved);
  const [name, setName] = useState('');
  const [secQ, setSecQ] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem(OPEN_KEY) ?? '') ?? {}; } catch { return {}; } });
  const toggle = (id: string) => { const o = { ...open, [id]: !open[id] }; setOpen(o); localStorage.setItem(OPEN_KEY, JSON.stringify(o)); };
  const allOpen = ['range', 'rank', 'filter', 'signal', 'market', 'trade', 'period'].every((k) => open[k]);
  const setAll = (v: boolean) => { const o = Object.fromEntries(['range', 'rank', 'filter', 'signal', 'market', 'trade', 'period'].map((k) => [k, v])); setOpen(o); localStorage.setItem(OPEN_KEY, JSON.stringify(o)); };
  const set = (p: Partial<Config>) => onChange({ ...c, ...p });
  const r = c.range, setR = (p: Partial<Config['range']>) => set({ range: { ...r, ...p } });
  const K = { ...ATR_DEF, ...(c.atr ?? {}) }, setK = (p: Partial<typeof ATR_DEF>) => set({ atr: { ...K, ...p } });
  const current = saved.find((s) => same(s.config, c)) ?? PRESETS.find((p) => same(p.config, c));
  const save = () => {
    const n = name.trim() || `내 전략 ${saved.length + 1}`;
    const l = [...saved.filter((s) => s.name !== n), { name: n, config: c }];
    writeSaved(l); setSaved(l); setName('');
    void uploadMine([{ name: n, config: c }]);
  };
  const remove = (n: string) => { const l = saved.filter((s) => s.name !== n); writeSaved(l); setSaved(l); };
  const secShown = sectors.map((s, i) => [s, i] as const).filter(([s, i]) => r.sectors.includes(i) || (secQ && s.includes(secQ))).slice(0, 40);

  return (
    <div className="builder">
      <div className="row between">
        <h2>전략 만들기</h2>
        <button type="button" className="link" onClick={() => setAll(!allOpen)}>{allOpen ? '다 접기' : '다 펼치기'}</button>
      </div>
      <p className="now">지금: <b>{current ? ('label' in current ? current.label : current.name) : '직접 만든 조합'}</b>{!same(c, CURRENT_RULE) && <button type="button" className="link" onClick={() => onChange(CURRENT_RULE)}>지금 규칙으로 돌아가기</button>}</p>
      <div className="chips presets">
        {PRESETS.map((p) => <button type="button" key={p.id} className={`chip${same(p.config, c) ? ' on' : ''}`} onClick={() => onChange(p.config)}>{p.label}</button>)}
      </div>

      <Block id="range" no={1} title="종목 범위" sum={rangeText(c, sectors)} open={!!open.range} onToggle={toggle} note="매일 이 범위 안에서 골라요. 시총·업종·관리종목은 지금 목록 기준이라 과거엔 조금 다를 수 있어요.">
        <div className="frow">
          <Num label="거래대금 상위" value={r.top} unit="종목" min={0} onChange={(v) => setR({ top: Math.round(v) })} hint="0이면 전 종목" />
          <div className="chips">{[[100, '100'], [300, '300'], [1000, '1,000'], [0, '전 종목']].map(([v, l]) => <button type="button" key={v} className={`chip${r.top === v ? ' on' : ''}`} onClick={() => setR({ top: v as number })}>{l}</button>)}</div>
        </div>
        <div className="frow">
          <Num label="평균 거래대금 최소" value={r.minTv} unit="억" min={0} onChange={(v) => setR({ minTv: v })} hint="0이면 안 봐요" />
          <Num label="거래대금 평균 기간" value={r.tvDays} unit="일" min={1} max={250} onChange={(v) => setR({ tvDays: Math.round(v) })} />
        </div>
        <div className="frow">
          <span className="flbl">시장</span>
          <Seg small value={r.market} options={[[0, '전체'], [1, '코스피'], [2, '코스닥']]} onChange={(v) => setR({ market: v })} />
        </div>
        <div className="frow">
          <Num label="시총 최소" value={r.capMin} unit="억" min={0} onChange={(v) => setR({ capMin: v })} />
          <Num label="시총 최대" value={r.capMax} unit="억" min={0} onChange={(v) => setR({ capMax: v })} hint="0이면 위 제한 없음" />
        </div>
        <div className="frow">
          <Num label="주가 최소" value={r.minPrice} unit="원" min={0} onChange={(v) => setR({ minPrice: v })} />
          <Num label="상장 후 최소" value={r.minAge} unit="거래일" min={0} onChange={(v) => setR({ minAge: Math.round(v) })} />
        </div>
        <label className="tog"><input type="checkbox" checked={r.noAdmin} onChange={(e) => setR({ noAdmin: e.target.checked })} /> 관리종목 빼기 <span className="hint">(지금 지정된 종목을 지정일부터)</span></label>
        <div className="sec">
          <span className="flbl">업종 {r.sectors.length ? `${r.sectors.length}개 고름` : '전부'}</span>
          {sectors.length ? <>
            <input className="txt" placeholder="업종 이름으로 찾기(예: 반도체)" value={secQ} onChange={(e) => setSecQ(e.target.value)} />
            <div className="chips">{secShown.map(([s, i]) => <button type="button" key={i} className={`chip${r.sectors.includes(i) ? ' on' : ''}`} onClick={() => setR({ sectors: r.sectors.includes(i) ? r.sectors.filter((x) => x !== i) : [...r.sectors, i] })}>{s}</button>)}</div>
            {r.sectors.length > 0 && <button type="button" className="link" onClick={() => setR({ sectors: [] })}>업종 다 풀기</button>}
          </> : <p className="hint">업종 목록이 아직 없어요(다음 데이터 갱신 때 들어와요).</p>}
        </div>
      </Block>

      <Block id="rank" no={2} title="줄세우기" sum={rankText(c)} open={!!open.rank} onToggle={toggle} note="기준이 여러 개면 기준마다 줄 세운 자리에 가중치를 곱해 더해요. 위에서부터 사요.">
        {!c.random && c.rank.map((x, i) => <RankRow key={i} r={x} multi={c.rank.length > 1} onChange={(v) => set({ rank: c.rank.map((y, j) => (j === i ? v : y)) })} onRemove={() => set({ rank: c.rank.filter((_, j) => j !== i) })} />)}
        {!c.random && c.rank.length === 0 && <p className="hint">기준이 없으면 거래대금 많은 순이에요.</p>}
        <div className="row">
          {!c.random && <button type="button" className="ghost sm" onClick={() => set({ rank: [...c.rank, { k: 'ret', n: 20, desc: true, w: 1 }] })}>+ 기준 더하기</button>}
          <label className="tog"><input type="checkbox" checked={!!c.random} onChange={(e) => set({ random: e.target.checked })} /> 무작위(운 비교용)</label>
        </div>
      </Block>

      <Block id="filter" no={3} title="거르기 (모두 맞아야)" sum={filterText(c)} open={!!open.filter} onToggle={toggle}>
        {c.filters.map((f, i) => <CondRow key={i} f={f} onChange={(v) => set({ filters: c.filters.map((y, j) => (j === i ? v : y)) })} onRemove={() => set({ filters: c.filters.filter((_, j) => j !== i) })} />)}
        {!c.filters.length && <p className="hint">거르는 조건이 없어요.</p>}
        <label className="add-sel">+ 조건 더하기
          <select value="" onChange={(e) => { if (e.target.value) set({ filters: [...c.filters, newCond(e.target.value)] }); }}>
            <option value="">고르기</option>
            {Object.entries(groupsOf(FEATS)).map(([g, l]) => <optgroup key={g} label={g}>{l.map((f) => <option key={f.k} value={f.k}>{f.label}</option>)}</optgroup>)}
            {Object.entries(groupsOf(BOOLS)).map(([g, l]) => <optgroup key={`b${g}`} label={`${g}(예/아니오)`}>{l.map((f) => <option key={f.k} value={f.k}>{f.label}</option>)}</optgroup>)}
          </select>
        </label>
      </Block>

      <Block id="signal" no={4} title="진입 신호 (하나라도)" sum={signalText(c)} open={!!open.signal} onToggle={toggle} note="신호가 없으면 거르기를 통과한 종목을 순위대로 사요.">
        {c.signals.map((s, i) => {
          const d = SIG_BY[s.k];
          return (
            <div key={i} className="crow sig">
              <span className="sig-n" title={d.hint}><b>{d.label}</b><small>{d.group} · {d.hint}</small></span>
              {d.params.map((p, j) => <Num key={j} label={p.label} value={s.p[j] ?? p.def} unit={p.unit} min={p.min} max={p.max} step={p.step} onChange={(v) => set({ signals: c.signals.map((y, k) => (k === i ? { ...y, p: y.p.map((z, q) => (q === j ? v : z)) } : y)) })} />)}
              <button type="button" className="x" aria-label="이 신호 빼기" onClick={() => set({ signals: c.signals.filter((_, k) => k !== i) })}>×</button>
            </div>
          );
        })}
        <div className="frow">
          <label className="add-sel">+ 신호 더하기
            <select value="" onChange={(e) => { const k = e.target.value as SigKey; if (k) set({ signals: [...c.signals, { k, p: SIG_BY[k].params.map((x) => x.def) }] }); }}>
              <option value="">고르기</option>
              {Object.entries(groupsOf(SIGS)).map(([g, l]) => <optgroup key={g} label={g}>{l.map((s) => <option key={s.k} value={s.k}>{s.label}</option>)}</optgroup>)}
            </select>
          </label>
          {c.signals.length > 0 && <Num label="신호를 볼 기간" value={c.signalDays} unit="일 안" min={1} max={60} onChange={(v) => set({ signalDays: Math.round(v) })} />}
        </div>
      </Block>

      <Block id="market" no={5} title="시장" sum={marketText(c)} open={!!open.market} onToggle={toggle}>
        <label className="tog"><input type="checkbox" checked={c.regime.on} onChange={(e) => set({ regime: { ...c.regime, on: e.target.checked } })} /> 지수가 이평선 위일 때만 새로 사기</label>
        {c.regime.on && <div className="frow">
          <Seg small value={c.regime.idx} options={[[1, '코스피'], [2, '코스닥']]} onChange={(idx) => set({ regime: { ...c.regime, idx } })} />
          <Num label="이평선" value={c.regime.n} unit="일" min={2} max={500} onChange={(n) => set({ regime: { ...c.regime, n: Math.round(n) } })} />
        </div>}
      </Block>

      <Block id="trade" no={6} title="사고팔기" sum={tradeText(c)} open={!!open.trade} onToggle={toggle}>
        <div className="frow">
          <span className="flbl">파는 방식</span>
          <Seg small value={c.exit ?? 'fixed'} options={[['fixed', '숫자 직접'], ['atr', '종목마다 자동']]} onChange={(exit) => set(exit === 'atr' ? { exit, atr: c.atr ?? ATR_DEF } : { exit: undefined, atr: undefined })} />
        </div>
        <div className="frow">
          <Num label="최대 보유" value={c.hold} unit="거래일" min={0} max={2000} onChange={(v) => set({ hold: Math.round(v) })} hint="0이면 제한 없음" />
          {c.exit !== 'atr' && <Num label="손절" value={c.stop} unit="%" scale={0.01} min={0} max={90} onChange={(v) => set({ stop: v })} hint="0이면 손절 안 함" />}
        </div>
        {c.exit === 'atr' ? (<>
          <p className="hint">종목마다 산 전날의 출렁임(최근 {K.n}일 하루 평균 움직임 폭)에 배수를 곱해 손절·익절·꺾임 폭을 정해요. 하루 3% 움직이는 종목에 손절 2배면 -6%, 하루 6%면 -12%예요. 손절은 3~20% 안에서만 잡아요.</p>
          <div className="frow">
            <Num label="손절" value={K.stopK} unit="배" min={0} max={10} step={0.5} onChange={(v) => setK({ stopK: v })} hint="0이면 손절 안 함" />
            <Num label="익절" value={K.tpK} unit="배" min={0} max={20} step={0.5} onChange={(v) => setK({ tpK: v })} hint="0이면 안 함" />
            {K.tpK > 0 && <Num label="익절 때 파는 양" value={K.tpPart} unit="%" scale={0.01} min={5} max={100} onChange={(v) => setK({ tpPart: v })} />}
          </div>
          <div className="frow">
            <Num label="고점에서 꺾이면 팔기" value={K.trailK} unit="배" min={0} max={20} step={0.5} onChange={(v) => setK({ trailK: v })} hint="오르는 동안 들고 가다 고점에서 이만큼 내려오면 팔아요. 0이면 안 함" />
            <Num label="출렁임 기간" value={K.n} unit="일" min={2} max={120} onChange={(v) => setK({ n: Math.round(v) })} />
          </div>
        </>) : (
          <div className="frow">
            <Num label="익절" value={c.tp} unit="%" scale={0.01} min={0} max={500} onChange={(v) => set({ tp: v })} hint="0이면 안 함" />
            {c.tp > 0 && <Num label="익절 때 파는 양" value={c.tpPart} unit="%" scale={0.01} min={5} max={100} onChange={(v) => set({ tpPart: v })} />}
            <Num label="고점 대비 내려오면 팔기" value={c.trail} unit="%" scale={0.01} min={0} max={90} onChange={(v) => set({ trail: v })} hint="0이면 안 함(트레일링 스톱)" />
          </div>
        )}
        <div className="frow">
          <Num label="나눠 사기" value={c.buySplit} unit="번" min={1} max={10} onChange={(v) => set({ buySplit: Math.round(v) })} hint="2번이면 첫날 절반, 다음 날 절반" />
          <Num label="동시에 들 종목" value={c.slots} unit="종목" min={1} max={50} onChange={(v) => set({ slots: Math.round(v) })} />
        </div>
        <div className="frow">
          <span className="flbl">비중</span>
          <Seg small value={c.weight} options={[['risk', '손절 기준 위험'], ['equal', '같은 비중'], ['rank', '순위 높을수록 많이']]} onChange={(weight) => set({ weight })} />
        </div>
        <div className="frow">
          {c.weight === 'risk' && <Num label="거래당 위험" value={c.risk} unit="%" scale={0.01} min={0.1} max={20} step={0.5} onChange={(v) => set({ risk: v })} hint="손절 한 번에 잃는 계좌 비율" />}
          <Num label="한 종목 최대" value={c.cap} unit="%" scale={0.01} min={1} max={100} onChange={(v) => set({ cap: v })} />
          <Num label="시작 돈" value={capital} unit="원" min={100000} onChange={(v) => onCapital(Math.round(v))} />
        </div>
        <div className="frow">
          <span className="flbl">비용(왕복)</span>
          <div className="chips">{[0.23, 0.41, 0.9].map((v) => <button type="button" key={v} className={`chip${c.cost === v ? ' on' : ''}`} onClick={() => set({ cost: v })}>{v}%</button>)}</div>
          <Num value={c.cost} unit="%" min={0} max={10} step={0.01} onChange={(v) => set({ cost: v })} />
        </div>
        <p className="hint">0.41% = 수수료 0.015%×2 + 세금 0.18% + 미끄러짐 0.1%×2(지금 규칙).</p>
        <label className="tog"><input type="checkbox" checked={c.brakes} onChange={(e) => set({ brakes: e.target.checked })} /> 브레이크(하루 -2%면 다음 날 쉼, 누적 -3%면 비중 절반, 누적 손실이 아래 값이면 새로 안 삼)</label>
        {c.brakes && <div className="frow">
          <div className="chips">{[0.05, 0.07, 0.1].map((v) => <button type="button" key={v} className={`chip${c.halt === v ? ' on' : ''}`} onClick={() => set({ halt: v })}>-{Math.round(v * 100)}%</button>)}</div>
          <Num label="멈춤 기준" value={c.halt} unit="%" scale={0.01} min={1} max={50} onChange={(v) => set({ halt: v })} />
        </div>}
        <label className="tog"><input type="checkbox" checked={c.fill} onChange={(e) => set({ fill: e.target.checked })} /> 남는 현금은 코스피에</label>
      </Block>

      <Block id="period" no={7} title="시험 기간" sum={periodText(c)} open={!!open.period} onToggle={toggle}>
        <div className="frow">
          <span className="flbl">방식</span>
          <Seg small value={c.continuous} options={[[false, '대회 여러 번'], [true, '연속 운용']]} onChange={(continuous) => set({ continuous })} />
        </div>
        {!c.continuous && <div className="frow">
          <div className="chips">{[9, 20, 60, 120].map((v) => <button type="button" key={v} className={`chip${c.window === v ? ' on' : ''}`} onClick={() => set({ window: v })}>{v}일</button>)}</div>
          <Num label="대회 길이" value={c.window} unit="거래일" min={1} max={1000} onChange={(v) => set({ window: Math.round(v) })} />
        </div>}
        <p className="hint">{c.continuous ? '시작일부터 끝날까지 한 계좌로 쭉 굴려요. 누적 손실로 멈추면 5거래일 쉬고 다시 세요.' : '기간 안 모든 날을 시작일로 대회를 돌려 평균을 봐요.'}</p>
        <div className="frow">
          <label className="num"><span className="num-l">시작일</span><span className="num-box"><input type="date" value={c.from ? dashed(c.from) : ''} min={dashed(span[0])} max={dashed(span[1])} onChange={(e) => set({ from: e.target.value ? toNum(e.target.value) : 0 })} /></span></label>
          <label className="num"><span className="num-l">끝날</span><span className="num-box"><input type="date" value={c.to ? dashed(c.to) : ''} min={dashed(span[0])} max={dashed(span[1])} onChange={(e) => set({ to: e.target.value ? toNum(e.target.value) : 0 })} /></span></label>
          {(c.from || c.to) ? <button type="button" className="link" onClick={() => set({ from: 0, to: 0 })}>전체로</button> : null}
        </div>
      </Block>

      <div className="save">
        <input className="txt" placeholder="이 조합에 이름 붙이기" value={name} onChange={(e) => setName(e.target.value)} aria-label="전략 이름" />
        <button type="button" className="ghost" onClick={save}>저장</button>
      </div>
      {saved.length > 0 && (
        <div className="chips saved">
          {saved.map((s) => (
            <span key={s.name} className={`chip${same(s.config, c) ? ' on' : ''}`}>
              <button type="button" className="link" onClick={() => onChange(s.config)}>{s.name}</button>
              <button type="button" className="x" aria-label={`${s.name} 지우기`} onClick={() => remove(s.name)}>×</button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
