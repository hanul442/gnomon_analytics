// 전략 만들기: 조건을 블록처럼 위에서 아래로 쌓아요(종목 범위 → 순서 → 거르기 → 진입 신호 → 시장 → 매매 규칙).
// 거르기 블록은 모두 맞아야 하고, 진입 신호는 하나라도 나면 돼요. 만든 전략은 이름을 붙여 이 기기에 저장해요.
import { useState } from 'react';
import { CURRENT_RULE, FILTERS, PRESETS, RANKS, SIGNALS, type Config, type FilterKey, type SignalKey } from '../engine/engine';

export interface Saved { name: string; config: Config }
const KEY = 'gnomon-lab:strategies';
export const readSaved = (): Saved[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } };
const writeSaved = (l: Saved[]) => localStorage.setItem(KEY, JSON.stringify(l));
const same = (a: Config, b: Config) => JSON.stringify(a) === JSON.stringify(b);

function Pick<T extends string>({ items, onPick, onClose }: { items: { id: T; label: string; group: string }[]; onPick: (id: T) => void; onClose: () => void }) {
  const groups = items.reduce<Record<string, typeof items>>((a, x) => { (a[x.group] ??= []).push(x); return a; }, {});
  if (!items.length) return <p className="hint">더 넣을 조건이 없어요. <button className="link" onClick={onClose}>닫기</button></p>;
  return (
    <div className="picker">
      {Object.entries(groups).map(([g, l]) => (
        <div key={g} className="pick-g"><span className="g-lbl">{g}</span>
          {l.map((x) => <button key={x.id} className="chip add" onClick={() => onPick(x.id)}>+ {x.label}</button>)}
        </div>
      ))}
      <button className="link" onClick={onClose}>닫기</button>
    </div>
  );
}

function Sel<T extends string | number>({ value, options, onChange, fmt, label }: { value: T; options: T[]; onChange: (v: T) => void; fmt: (v: T) => string; label: string }) {
  return (
    <label className="sel"><span>{label}</span>
      <select value={String(value)} onChange={(e) => onChange(options.find((o) => String(o) === e.target.value)!)}>
        {options.map((o) => <option key={String(o)} value={String(o)}>{fmt(o)}</option>)}
      </select>
    </label>
  );
}

export function Builder({ c, onChange, capital, onCapital }: { c: Config; onChange: (c: Config) => void; capital: number; onCapital: (n: number) => void }) {
  const [saved, setSaved] = useState<Saved[]>(readSaved);
  const [name, setName] = useState('');
  const [adding, setAdding] = useState<'filter' | 'signal' | null>(null);
  const set = <K extends keyof Config>(k: K, v: Config[K]) => onChange({ ...c, [k]: v });
  const current = saved.find((s) => same(s.config, c)) ?? PRESETS.find((p) => same(p.config, c));
  const save = () => {
    const n = name.trim() || `내 전략 ${saved.length + 1}`;
    const l = [...saved.filter((s) => s.name !== n), { name: n, config: c }];
    writeSaved(l); setSaved(l); setName('');
  };
  const remove = (n: string) => { const l = saved.filter((s) => s.name !== n); writeSaved(l); setSaved(l); };
  const label = (id: string) => [...FILTERS, ...SIGNALS].find((x) => x.id === id)!.label;

  return (
    <section className="card builder">
      <div className="row between"><h2>전략 만들기</h2>{current && <span className="tag">{'name' in current ? current.name : current.label}</span>}</div>

      <div className="mine-list">
        {saved.map((s) => (
          <span key={s.name} className={`chip mine${same(s.config, c) ? ' on' : ''}`}>
            <button onClick={() => onChange(s.config)}>{s.name}</button>
            <button className="x" aria-label={`${s.name} 지우기`} onClick={() => remove(s.name)}>×</button>
          </span>
        ))}
        {PRESETS.map((p) => <button key={p.id} className={`chip ex${same(p.config, c) ? ' on' : ''}`} onClick={() => onChange(p.config)}>{p.label}</button>)}
      </div>

      <ol className="stack">
        <li className="blk">
          <span className="no">1</span>
          <div className="body">
            <p className="t">어떤 종목 중에서</p>
            <div className="seg small">{[100, 300].map((v) => <button key={v} className={c.universe === v ? 'on' : ''} onClick={() => set('universe', v)}>거래대금 상위 {v}</button>)}</div>
          </div>
        </li>
        <li className="blk">
          <span className="no">2</span>
          <div className="body">
            <p className="t">어떤 순서로 줄 세워서</p>
            <select className="wide-sel" value={c.rank} onChange={(e) => set('rank', e.target.value as Config['rank'])}>
              {RANKS.map((r) => <option key={r.id} value={r.id}>{r.label} — {r.hint}</option>)}
            </select>
          </div>
        </li>
        <li className="blk">
          <span className="no">3</span>
          <div className="body">
            <p className="t">거르기 <small>모두 맞아야 통과</small></p>
            <div className="chips">
              {c.filters.map((f) => <span key={f} className="chip on">{label(f)}<button className="x" aria-label={`${label(f)} 빼기`} onClick={() => set('filters', c.filters.filter((x) => x !== f))}>×</button></span>)}
              <button className="chip add" onClick={() => setAdding(adding === 'filter' ? null : 'filter')}>+ 거르기 추가</button>
            </div>
            {adding === 'filter' && <Pick items={FILTERS.filter((f) => !c.filters.includes(f.id))} onPick={(id: FilterKey) => set('filters', [...c.filters, id])} onClose={() => setAdding(null)} />}
          </div>
        </li>
        <li className="blk">
          <span className="no">4</span>
          <div className="body">
            <p className="t">진입 신호 <small>{c.signals.length ? '이 중 하나라도 나면 사요' : '없으면 순서대로 바로 사요'}</small></p>
            <div className="chips">
              {c.signals.map((s, i) => (
                <span key={s} className="sig">{i > 0 && <em>또는</em>}<span className="chip on">{label(s)}<button className="x" aria-label={`${label(s)} 빼기`} onClick={() => set('signals', c.signals.filter((x) => x !== s))}>×</button></span></span>
              ))}
              <button className="chip add" onClick={() => setAdding(adding === 'signal' ? null : 'signal')}>+ 신호 추가</button>
            </div>
            {adding === 'signal' && <Pick items={SIGNALS.filter((s) => !c.signals.includes(s.id))} onPick={(id: SignalKey) => set('signals', [...c.signals, id])} onClose={() => setAdding(null)} />}
            {c.signals.length > 0 && <div className="seg small">{[1, 3].map((v) => <button key={v} className={c.signalDays === v ? 'on' : ''} onClick={() => set('signalDays', v)}>{v === 1 ? '그날 난 신호만' : '최근 3일 안'}</button>)}</div>}
          </div>
        </li>
        <li className="blk">
          <span className="no">5</span>
          <div className="body">
            <p className="t">시장</p>
            <label className={`switch${c.regime ? ' on' : ''}`}><input type="checkbox" checked={c.regime} onChange={() => set('regime', !c.regime)} />코스피가 60일선 아래면 쉬기</label>
          </div>
        </li>
        <li className="blk">
          <span className="no">6</span>
          <div className="body">
            <p className="t">사고팔기</p>
            <div className="sels">
              <Sel label="최대 보유" value={c.hold} options={[3, 5, 9]} onChange={(v) => set('hold', v)} fmt={(v) => `${v}일`} />
              <Sel label="손절" value={c.stop} options={[0.05, 0.07, 0.1]} onChange={(v) => set('stop', v)} fmt={(v) => `-${Math.round(v * 100)}%`} />
              <Sel label="거래당 위험" value={c.risk} options={[0.01, 0.015, 0.02, 0.03]} onChange={(v) => set('risk', v)} fmt={(v) => `${v * 100}%`} />
              <Sel label="한 종목 최대" value={c.cap} options={[0.2, 0.4]} onChange={(v) => set('cap', v)} fmt={(v) => `${v * 100}%`} />
              <Sel label="동시 보유" value={c.slots} options={[3, 5, 8]} onChange={(v) => set('slots', v)} fmt={(v) => `${v}종목`} />
              <Sel label="시작 금액" value={capital} options={[10_000_000, 50_000_000, 100_000_000]} onChange={onCapital} fmt={(v) => (v >= 1e8 ? '1억' : `${v / 1e7}천만`)} />
            </div>
            <p className="hint">한 종목에 {Math.round(Math.min(c.cap, c.risk / c.stop) * 100)}%씩 사요(거래당 위험 ÷ 손절 폭).</p>
            <label className={`switch${c.brakes ? ' on' : ''}`}><input type="checkbox" checked={c.brakes} onChange={() => set('brakes', !c.brakes)} />브레이크 켜기</label>
            {c.brakes && (
              <div className="brake">
                <p className="hint">하루 -2%면 다음 날 쉬고, 누적 -3%면 비중을 절반으로 줄여요. 마지막 단계에서 새 매수를 멈추는 기준:</p>
                <div className="seg small">{[0.05, 0.07, 0.1].map((v) => <button key={v} className={(c.halt ?? 0.05) === v ? 'on' : ''} onClick={() => set('halt', v)}>누적 -{Math.round(v * 100)}%</button>)}</div>
              </div>
            )}
            <label className={`switch${c.fill ? ' on' : ''}`}><input type="checkbox" checked={c.fill} onChange={() => set('fill', !c.fill)} />남는 현금은 코스피에</label>
          </div>
        </li>
      </ol>

      <div className="save-row">
        <input className="name" placeholder="전략 이름" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} />
        <button className="primary" onClick={save}>내 전략으로 저장</button>
      </div>
      <p className="hint">시간대는 일봉이에요. 1시간·4시간봉과 AI 판단 모드는 다음 단계에서 붙여요.{!same(c, CURRENT_RULE) && <> <button className="link" onClick={() => onChange(CURRENT_RULE)}>지금 규칙으로 돌아가기</button></>}</p>
    </section>
  );
}
