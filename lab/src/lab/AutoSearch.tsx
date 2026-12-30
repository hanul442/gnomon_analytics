// 랩실 첫 화면: 자동 조합 찾기. 무작위 전략을 수백~수천 개 돌려 두 구간에서 모두 좋은 순으로 보여 줘요.
// 밤마다 GitHub에서 10년치로 돌린 결과(search/latest.json)가 있으면 그것도 같이 보여 줘요.
import { useEffect, useRef, useState } from 'react';
import type { Market } from '../engine/data';
import type { Config } from '../engine/engine';
import { judge, luckLine, nullSample, rng, sample, splitOf, type Found, forBars } from '../engine/search';
import { batch } from '../engine/stats';
import { DotOrb } from '../ui/DotOrb';
import { pct } from '../ui/format';
import { summary } from './describe';
import { readSaved, writeSaved } from './Builder';
import { uploadMine } from '../trade/store';

interface Night { built: string; n: number; seconds: number; period: [number, number]; split: number; luck: number; top: (Found & { note?: string })[] }
const COUNTS = [200, 1000, 3000, 10000];
const NULLS = 60;

export function AutoSearch({ m, base, onUse }: { m: Market; base: Config; onUse: (c: Config) => void }) {
  const [more, setMore] = useState(false);
  const [count, setCount] = useState(1000);
  const [state, setState] = useState<'idle' | 'run' | 'done'>('idle');
  const [done, setDone] = useState(0);
  const [found, setFound] = useState<Found[]>([]);
  const [luck, setLuck] = useState(NaN);
  const [labels, setLabels] = useState<[string, string]>(['앞', '뒤']);
  const [speed, setSpeed] = useState(0);
  const [night, setNight] = useState<Night | null>(null);
  const [saved, setSaved] = useState('');
  const stop = useRef(false);

  useEffect(() => { if (m.mul > 1) return; fetch('./search/latest.json').then((r) => (r.ok ? r.json() : null)).then(setNight).catch(() => setNight(null)); }, []);

  const start = () => {
    stop.current = false; setState('run'); setDone(0); setFound([]); setSaved('');
    const seed = (Date.now() % 1e9) | 0, r = rng(seed), seen = new Set<string>();
    const nulls: number[] = []; const top: Found[] = []; let i = 0, t0 = performance.now();
    const b0 = batch(m, base, { rivals: false }); setLabels(splitOf(m, b0).label);
    const step = () => {
      const tEnd = performance.now() + 120;
      while (performance.now() < tEnd && i < count + NULLS && !stop.current) {
        if (i < NULLS) { nulls.push(judge(m, forBars(nullSample(r, base), m.mul)).score); i++; continue; }
        const c = forBars(sample(r, base), m.mul), key = JSON.stringify(c);
        if (!seen.has(key)) { seen.add(key); const f = judge(m, c); if (f.score > -1) { top.push(f); top.sort((a, b) => b.score - a.score); if (top.length > 30) top.length = 30; } }
        i++;
      }
      setDone(Math.max(0, i - NULLS)); setFound([...top]); setSpeed((performance.now() - t0) / Math.max(1, i));
      if (i === NULLS) { setLuck(luckLine(nulls, count)); t0 = performance.now(); }
      if (i < count + NULLS && !stop.current) setTimeout(step, 0);
      else { setLuck(luckLine(nulls, Math.max(1, i - NULLS))); setState('done'); }
    };
    setTimeout(step, 30);
  };
  const keep = (f: Found, i: number) => { const n = `자동 찾기 ${new Date().toLocaleDateString('ko-KR').replace(/\s/g, '')} #${i + 1}`; writeSaved([...readSaved().filter((s) => s.name !== n), { name: n, config: f.c }]); setSaved(n); void uploadMine([{ name: n, config: f.c }]); };
  const eta = speed > 0 ? Math.round(((count + NULLS - done - NULLS) * speed) / 1000) : NaN;
  const mins = (s: number) => (s >= 90 ? `${Math.round(s / 60)}분` : `${Math.max(1, s)}초`);

  return (
    <section className="card auto">
      <div className="row between"><h2>자동으로 전략 찾기</h2>{state === 'run' && <DotOrb state="searching" className="orb-sm" />}</div>
      <p className="lead">무작위로 만든 전략을 한꺼번에 시험해서, <b>두 구간({labels[0]}·{labels[1]}) 모두에서</b> 9일 대회 평균이 좋은 순으로 보여 줘요.</p>

      {night && night.top.length > 0 && (
        <div className="night">
          <h3>밤마다 돌린 결과 <small>{night.n.toLocaleString('ko-KR')}개 · 10년치 · {night.built.slice(0, 10)}</small></h3>
          <p className="hint">{night.period[0]}~{night.period[1]}을 2023년 전과 후로 나눠 둘 다 봤어요. 아무 종목이나 사는 전략을 같은 수만큼 돌리면 운만으로도 두 구간 낮은 쪽이 <b>{pct(night.luck)}</b>까지 나와요. 이 선을 넘는 것만 눈여겨보세요.</p>
          <Table list={night.top.slice(0, 10)} luck={night.luck} labels={['2023 전', '2023~']} onUse={onUse} onKeep={keep} showFirst />
        </div>
      )}

      <div className="auto-run">
        <h3>지금 화면에서 돌리기</h3>
        <div className="row wrap">
          <div className="seg small" role="group">{COUNTS.map((n) => <button type="button" key={n} className={n === count ? 'on' : ''} aria-pressed={n === count} disabled={state === 'run'} onClick={() => setCount(n)}>{n.toLocaleString('ko-KR')}개</button>)}</div>
          {state === 'run' ? <button type="button" className="ghost" onClick={() => { stop.current = true; }}>멈추기</button> : <button type="button" className="primary" onClick={start}>{state === 'done' ? '다시 찾기' : '찾기 시작'}</button>}
        </div>
        <p className="hint">{m.mul > 1 ? '시간봉·분봉 결과는 일봉 순위와 따로예요. ' : ''}한 개에 보통 0.1~0.5초라 1,000개면 몇 분 걸려요. 폰은 더 느려요. 대회 길이·기간·비용은 지금 화면 전략 것을 써요. 수만 개는 밤마다 GitHub에서 돌려 위에 띄워요.</p>
        {state !== 'idle' && (<>
          <div className="progress"><span style={{ width: `${(done / count) * 100}%` }} /></div>
          <p className="facts-line">{done.toLocaleString('ko-KR')} / {count.toLocaleString('ko-KR')}개{state === 'run' && Number.isFinite(eta) ? ` · 남은 시간 약 ${mins(eta)}` : ''}{Number.isFinite(luck) ? ` · 운 선 ${pct(luck)}` : ''}</p>
          {Number.isFinite(luck) && <p className="hint">운 선: 아무 종목이나 사는 전략을 {NULLS}개 돌려 어림했어요. {done.toLocaleString('ko-KR')}개를 돌리면 운만으로도 두 구간 낮은 쪽이 이 정도까지 나와요.</p>}
          {found.length > 0 && <Table list={found.slice(0, more ? 15 : 5)} luck={luck} labels={labels} onUse={onUse} onKeep={keep} />}
          {found.length > 5 && <button type="button" className="ghost" onClick={() => setMore((v) => !v)}>{more ? '5개만 보기' : `${Math.min(15, found.length) - 5}개 더 보기`}</button>}
          {saved && <p className="ok-line">✓ "{saved}"로 저장했어요. 비교와 거래실에서 고를 수 있어요.</p>}
        </>)}
      </div>
    </section>
  );
}

function Table({ list, luck, labels, onUse, onKeep, showFirst }: { list: Found[]; luck: number; labels: [string, string]; onUse: (c: Config) => void; onKeep: (f: Found, i: number) => void; showFirst?: boolean }) {
  const [open, setOpen] = useState(-1);
  return (
    <ol className="found">
      {list.map((f, i) => {
        const over = !(f.score <= luck);
        return (
          <li key={f.key} className={over ? '' : 'luck'}>
            <button type="button" className="found-h" aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)}>
              <span className="rk">{i + 1}</span>
              <span className="fv"><small>{labels[0]}</small><b className={f.a >= 0 ? 'up' : 'down'}>{pct(f.a)}</b></span>
              <span className="fv"><small>{labels[1]}</small><b className={f.b >= 0 ? 'up' : 'down'}>{pct(f.b)}</b></span>
              {showFirst && f.first !== undefined && <span className="fv"><small>1등</small><b>{Math.round(f.first * 100)}%</b></span>}
              <span className="fv"><small>-5% 넘게 잃음</small><b>{Math.round(f.loss5 * 100)}%</b></span>
              {!over && <span className="tag">운 수준</span>}
            </button>
            {open === i && (
              <div className="found-b">
                <p className="cond-sum">{summary(f.c)}</p>
                <p className="hint">9일 대회 {f.n.toLocaleString('ko-KR')}번 · 대회당 매수 {f.trades.toFixed(1)}번</p>
                <div className="row"><button type="button" className="primary sm" onClick={() => onUse(f.c)}>이 전략 열어 보기</button><button type="button" className="ghost sm" onClick={() => onKeep(f, i)}>저장</button></div>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
