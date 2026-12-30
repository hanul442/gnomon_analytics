// 조건 고르기 시트. 순위 → 종목 범위 → 걸러내기 → 신호 → 시장 → 매매 → 브레이크 순서로 골라요.
import { FILTERS, PRESETS, RANKS, SIGNALS, type Config, type FilterKey, type SignalKey } from '../engine/engine';

const groupBy = <T extends { group: string }>(l: T[]) => l.reduce<Record<string, T[]>>((a, x) => { (a[x.group] ??= []).push(x); return a; }, {});

function Seg<T extends string | number>({ value, options, onChange, fmt }: { value: T; options: T[]; onChange: (v: T) => void; fmt?: (v: T) => string }) {
  return (
    <div className="seg">
      {options.map((o) => <button key={String(o)} className={o === value ? 'on' : ''} onClick={() => onChange(o)}>{fmt ? fmt(o) : String(o)}</button>)}
    </div>
  );
}

export function Conditions({ c, onChange, capital, onCapital, onClose }: { c: Config; onChange: (c: Config) => void; capital: number; onCapital: (n: number) => void; onClose: () => void }) {
  const set = <K extends keyof Config>(k: K, v: Config[K]) => onChange({ ...c, [k]: v });
  const toggle = <T extends string>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  return (
    <div className="sheet-back" onClick={onClose}>
      <section className="sheet" onClick={(e) => e.stopPropagation()} aria-label="조건 고르기">
        <div className="sheet-head">
          <h2>조건</h2>
          <button className="ghost" onClick={onClose}>닫기</button>
        </div>

        <h3>바로 쓰기</h3>
        <div className="chips">
          {PRESETS.map((p) => <button key={p.id} className="chip" onClick={() => onChange(p.config)}>{p.label}</button>)}
        </div>

        <h3>시간대</h3>
        <div className="seg">
          <button className="on">일봉</button>
          <button disabled title="야후 무료 자료가 2년치뿐이라 다음 단계에서 따로 붙여요">4시간</button>
          <button disabled title="야후 무료 자료가 2년치뿐이라 다음 단계에서 따로 붙여요">1시간</button>
        </div>
        <p className="hint">1시간·4시간봉은 다음 단계에서 붙여요. 무료 자료가 2년치뿐이라 따로 묶어야 해요.</p>

        <h3>종목 순서</h3>
        <div className="radios">
          {RANKS.map((r) => (
            <label key={r.id} className={c.rank === r.id ? 'on' : ''}>
              <input type="radio" name="rank" checked={c.rank === r.id} onChange={() => set('rank', r.id)} />
              <span>{r.label}</span><small>{r.hint}</small>
            </label>
          ))}
        </div>

        <h3>종목 범위</h3>
        <Seg value={c.universe} options={[100, 300]} onChange={(v) => set('universe', v)} fmt={(v) => `거래대금 상위 ${v}`} />

        <h3>걸러내기 <small>모두 맞아야 해요</small></h3>
        {Object.entries(groupBy(FILTERS)).map(([g, l]) => (
          <div key={g} className="checks"><span className="g">{g}</span>
            {l.map((f) => <label key={f.id} className={c.filters.includes(f.id) ? 'on' : ''}><input type="checkbox" checked={c.filters.includes(f.id)} onChange={() => set('filters', toggle<FilterKey>(c.filters, f.id))} />{f.label}</label>)}
          </div>
        ))}

        <h3>진입 신호 <small>하나라도 나면 사요</small></h3>
        {Object.entries(groupBy(SIGNALS)).map(([g, l]) => (
          <div key={g} className="checks"><span className="g">{g}</span>
            {l.map((f) => <label key={f.id} className={c.signals.includes(f.id) ? 'on' : ''}><input type="checkbox" checked={c.signals.includes(f.id)} onChange={() => set('signals', toggle<SignalKey>(c.signals, f.id))} />{f.label}</label>)}
          </div>
        ))}
        <Seg value={c.signalDays} options={[1, 3]} onChange={(v) => set('signalDays', v)} fmt={(v) => (v === 1 ? '그날 난 신호만' : '최근 3일 안')} />

        <h3>시장</h3>
        <label className={`switch${c.regime ? ' on' : ''}`}><input type="checkbox" checked={c.regime} onChange={() => set('regime', !c.regime)} />코스피가 60일선 아래면 새로 사지 않기</label>

        <h3>매매</h3>
        <div className="grid2">
          <div><span className="lbl">최대 보유</span><Seg value={c.hold} options={[3, 5, 9]} onChange={(v) => set('hold', v)} fmt={(v) => `${v}일`} /></div>
          <div><span className="lbl">손절</span><Seg value={c.stop} options={[0.05, 0.07, 0.1]} onChange={(v) => set('stop', v)} fmt={(v) => `-${Math.round(v * 100)}%`} /></div>
          <div><span className="lbl">거래당 위험</span><Seg value={c.risk} options={[0.01, 0.015, 0.02, 0.03]} onChange={(v) => set('risk', v)} fmt={(v) => `${v * 100}%`} /></div>
          <div><span className="lbl">한 종목 최대</span><Seg value={c.cap} options={[0.2, 0.4]} onChange={(v) => set('cap', v)} fmt={(v) => `${v * 100}%`} /></div>
          <div><span className="lbl">동시 보유</span><Seg value={c.slots} options={[3, 5, 8]} onChange={(v) => set('slots', v)} fmt={(v) => `${v}종목`} /></div>
          <div><span className="lbl">시작 금액</span><Seg value={capital} options={[10_000_000, 50_000_000, 100_000_000]} onChange={onCapital} fmt={(v) => (v >= 1e8 ? '1억' : `${v / 1e7}천만`)} /></div>
        </div>
        <p className="hint">한 종목 비중 = 거래당 위험 ÷ 손절 폭, 한 종목 최대를 넘지 않게. 지금은 {Math.round(Math.min(c.cap, c.risk / c.stop) * 100)}%씩 사요.</p>

        <h3>안전장치</h3>
        <label className={`switch${c.brakes ? ' on' : ''}`}><input type="checkbox" checked={c.brakes} onChange={() => set('brakes', !c.brakes)} />브레이크 4단계 (하루 -2% 다음 날 쉼, 누적 -3% 비중 절반, 누적 -5% 새 매수 멈춤)</label>
        <label className={`switch${c.fill ? ' on' : ''}`}><input type="checkbox" checked={c.fill} onChange={() => set('fill', !c.fill)} />남는 현금은 코스피(ETF)에 넣어 두기</label>

        <h3>AI 판단</h3>
        <p className="hint">나중에 AI가 후보를 보고 고르는 모드를 여기에 붙여요. 지금은 규칙만 돌아가고 AI 비용은 들지 않아요.</p>
        <button className="primary wide" onClick={onClose}>이 조건으로 돌리기</button>
      </section>
    </div>
  );
}
