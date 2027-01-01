// 랩실: 조건을 고르고, 과거 장을 하루씩 재생하며 계좌가 움직이는 모습을 봐요. 전체 시험은 모든 시작일로 9일 대회를 돌려요.
import { forBars } from '../engine/search';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Market } from '../engine/data';
import { CURRENT_RULE, run, upgrade, type Config, type DayState } from '../engine/engine';
import { Chart } from '../ui/Chart';
import { DotOrb, type OrbState } from '../ui/DotOrb';
import { dashed, dot, pct, qty, signedWon, toNum, tone, won } from '../ui/format';
import { Num } from '../ui/Num';
import { roundTrip, TradeChart } from '../ui/TradeChart';
import { Compare } from './Compare';
import { Sweep } from './Sweep';
import type { Trade } from '../engine/engine';
import { Builder } from './Builder';
import { Wizard } from './Wizard';
import { AutoSearch } from './AutoSearch';
import { Seg } from '../ui/Num';
import { LiveScore } from './LiveScore';
import { GradeBook } from './GradeBook';

const KEY = 'gnomon-lab:config';
export const loadConfig = (): Config => { try { return upgrade(JSON.parse(localStorage.getItem(KEY) ?? '')); } catch { return CURRENT_RULE; } };
const saveConfig = (c: Config) => localStorage.setItem(KEY, JSON.stringify(c));
export const TRADE_KEY = 'gnomon-lab:trade-config';

const WINDOWS = [9, 20, 60, 250];
const SPEEDS = [1, 2, 4, 8];
const ORB: Record<DayState, OrbState> = { 'rest-regime': 'breathing', 'rest-pause': 'breathing', 'rest-halt': 'breathing', scan: 'searching', none: 'listening', full: 'working', end: 'composing' };

/** 시간봉·분봉은 따로 저장하고, 처음엔 9일 대회 = 63봉(1시간봉) / 하루 = 72봉(5분봉)으로 맞춰요. */
const keyOf = (tf: string) => (tf === 'd' ? KEY : `${KEY}:${tf}:v2`);
const loadFor = (tf: string): Config => {
  try { const s = localStorage.getItem(keyOf(tf)); if (s) return upgrade(JSON.parse(s)); } catch { /* none */ }
  const c = tf === 'd' ? loadConfig() : CURRENT_RULE;
  return tf === 'd' ? c : forBars(c, tf === '1h' ? 100 : 10000);
};

export function Lab({ m, tf = 'd', allYears, onLoad, onSend }: { m: Market; tf?: 'd' | '1h' | '5m'; allYears: number[]; onLoad: (years: number[]) => void; onSend: () => void }) {
  const [c, setC] = useState<Config>(() => loadFor(tf));
  // 폰·폴드(좁은 화면)는 한 번에 한 칸만: 찾기 · 만들기 · 성적 · 재생
  type Pane = 'find' | 'make' | 'score' | 'play';
  const [pane, setPaneS] = useState<Pane>(() => (['find', 'make', 'score', 'play'].includes(localStorage.getItem('gnomon-lab:pane') ?? '') ? localStorage.getItem('gnomon-lab:pane') as Pane : 'find'));
  const setPane = (p: Pane) => { setPaneS(p); localStorage.setItem('gnomon-lab:pane', p); window.scrollTo({ top: 0 }); };
  const [score, setScore] = useState<{ mean: number; first: number; busy: boolean } | null>(null);
  const [mode, setModeS] = useState<'ask' | 'blocks'>(() => (localStorage.getItem('gnomon-lab:mode') === 'blocks' ? 'blocks' : 'ask'));
  const setMode = (v: 'ask' | 'blocks') => { setModeS(v); localStorage.setItem('gnomon-lab:mode', v); };
  const [capital, setCapital] = useState(10_000_000);
  const [win, setWin] = useState(() => (c.window > 0 ? c.window : 9));
  const [, hi] = m.span();
  const firstStart = Math.min(m.warm() + 1, hi);
  const lastStart = Math.max(firstStart, hi - win + 1);
  // 처음 열 때는 이 조건으로 실제로 사고판 가장 최근 대회를 보여 줘요(쉬기만 한 대회는 볼 게 없어서)
  const [start, setStart] = useState(() => {
    for (let st = lastStart; st > Math.max(firstStart, lastStart - 400); st -= 3) if (run(m, c, st, { window: win, capital: 1, whole: false, record: false }).trades.length) return st;
    return lastStart;
  });
  const [cursor, setCursor] = useState(0); // 0 = 장 시작 전, k = k번째 날 장 마감
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [sent, setSent] = useState(false);
  const [pick, setPick] = useState<Trade | null>(null);

  useEffect(() => { if (tf === 'd') saveConfig(c); else localStorage.setItem(keyOf(tf), JSON.stringify(c)); }, [c, tf]);
  const s = Math.min(Math.max(start, firstStart), lastStart);
  const r = useMemo(() => run(m, c, s, { window: win, capital, whole: true, record: true }), [m, c, s, win, capital]);
  useEffect(() => { setCursor(0); setPlaying(false); setPick(null); }, [r]);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!playing) return;
    timer.current = window.setInterval(() => setCursor((k) => { if (k >= r.days.length) { setPlaying(false); return k; } return k + 1; }), 1100 / speed);
    return () => window.clearInterval(timer.current);
  }, [playing, speed, r]);

  const day = cursor > 0 ? r.days[cursor - 1] : null;
  const equity = day ? day.equity : capital;
  const pnl = equity - capital;
  const kospi = day ? day.kospi / capital - 1 : 0;
  const next = day ? day.next : r.first;
  const boughtToday = day?.trades.some((t) => t.side === 'buy');
  const orb: OrbState = !playing && cursor === 0 ? 'breathing' : boughtToday ? 'solving' : ORB[next.state];
  const done = r.trades.filter((t) => t.t <= (day?.t ?? -1));
  const sells = done.filter((t) => t.side === 'sell');
  const wins = sells.filter((t) => (t.pnl ?? 0) > 0).length;
  const curve = r.days.map((d) => d.equity / capital - 1);
  const kcurve = r.days.map((d) => d.kospi / capital - 1);
  const labels = r.days.map((d) => dot(m.cal[d.t]).slice(2));
  const status = cursor === 0 ? `${dot(m.cal[s])} 장 시작 전` : `${dot(m.cal[day!.t])} 장 마감 · ${cursor}/${r.days.length}일째`;

  const random = () => { setStart(firstStart + Math.floor(Math.random() * (lastStart - firstStart + 1))); };
  const send = () => { localStorage.setItem(TRADE_KEY, JSON.stringify(c)); setSent(true); onSend(); };

  return (
    <main className={`lab lab-grid pane-${pane}`}>
      <nav className="pane-bar" aria-label="랩실 칸">
        {([['find', '찾기'], ['make', '만들기'], ['score', '성적'], ['play', '재생']] as const).map(([v, l]) => (
          <button key={v} type="button" className={pane === v ? 'on' : ''} aria-pressed={pane === v} onClick={() => setPane(v)}>{l}</button>
        ))}
      </nav>
      <button type="button" className="mini-score" onClick={() => setPane('score')}>
        {score ? <><span>{c.window}일 대회 평균</span><b className={`digit ${tone(score.mean)}`}>{pct(score.mean)}</b><span>1등</span><b className="digit">{Math.round(score.first * 100)}%</b>{score.busy && <small>계산 중</small>}<span className="go">성적 보기 →</span></> : <span>성적 계산 중…</span>}
      </button>
      <div className="auto-area">
        {tf !== 'd' && (
          <div className="tf-note card">
            <b>{tf === '1h' ? '1시간봉' : '5분봉'}</b> · {dot(m.cal[0])} ~ {dot(m.cal[m.T - 1])} · {m.meta.days ?? '-'}일치 · 종목 {m.meta.symbols.length}개(오늘 거래대금 상위)
            <p className="hint">여기서는 화면의 "일"을 "봉"으로 읽어 주세요. {tf === '1h' ? '하루 7봉이라 9일 대회 = 63봉이에요.' : `하루 72봉(9:00~14:55, 15시 이후 봉은 야후에 없어요)이라 대회 하나 = 하루예요. 처음 받은 날(${m.meta.firstFetch ?? '-'}) 뒤로 매일 쌓여요.`} 2023년 전후 비교는 못 하고, 앞 절반·뒤 절반으로 나눠 봐요. 일봉 순위와 섞지 않아요.{m.meta.gaps?.length ? ` 빠진 날 ${m.meta.gaps.length}일: ${m.meta.gaps.slice(-5).map((d: number) => dot(d).slice(5)).join(', ')}` : ''}</p>
          </div>
        )}
        <AutoSearch m={m} base={c} onUse={(x) => { setC(x); setMode('blocks'); if (window.innerWidth < 900) setPane('score'); else setTimeout(() => document.querySelector('.live-area')?.scrollIntoView({ behavior: 'smooth' }), 50); }} />
      </div>
      <aside className="side">
        <h2 className="side-h">직접 만들기</h2>
        <div className="mode-switch"><Seg value={mode} options={[['ask', '질문으로 만들기'], ['blocks', '블록으로 만들기']]} onChange={setMode} /></div>
        {mode === 'ask' ? <Wizard c={c} onChange={setC} onBlocks={() => setMode('blocks')} /> : <Builder c={c} onChange={setC} capital={capital} onCapital={setCapital} sectors={m.meta.sectors ?? []} span={[m.cal[firstStart], m.cal[hi]]} />}
      </aside>
      <div className="live-area">
        <LiveScore m={m} c={c} onScore={setScore} more={<MoreYears m={m} allYears={allYears} onLoad={onLoad} />} />
      </div>
      <div className="stage">
      <section className="hero card">
        <div className="hero-orb">
          <DotOrb state={orb} className="orb-lg" />
          <p className="orb-note">{cursor === 0 ? r.first.note : next.note}</p>
        </div>
        <div className="hero-num">
          <p className="cap">{status}</p>
          <p className={`big digit ${tone(pnl)}`}>{signedWon(pnl)}<small>원</small></p>
          <p className={`pct digit ${tone(pnl)}`}>{pct(pnl / capital)}</p>
          <dl className="kv">
            <div><dt>평가금액</dt><dd>{won(equity)}원</dd></div>
            <div><dt>코스피 같은 돈</dt><dd className={tone(kospi)}>{pct(kospi)}</dd></div>
            <div><dt>코스피 대비</dt><dd className={tone(pnl / capital - kospi)}>{pct(pnl / capital - kospi)}</dd></div>
            <div><dt>매도 {sells.length}번</dt><dd>{sells.length ? `${wins}번 수익` : '-'}</dd></div>
          </dl>
        </div>
      </section>

      <section className="card controls">
        <div className="row">
          <button className="icon" aria-label="처음으로" onClick={() => { setCursor(0); setPlaying(false); }}>⏮</button>
          <button className="primary play" onClick={() => { if (cursor >= r.days.length) setCursor(0); setPlaying(!playing); }}>{playing ? '⏸ 멈춤' : cursor >= r.days.length ? '↺ 다시 보기' : '▶ 재생'}</button>
          <button className="icon" aria-label="하루 넘기기" onClick={() => setCursor((k) => Math.min(r.days.length, k + 1))}>⏭</button>
          <button className="icon" aria-label="끝까지" onClick={() => { setCursor(r.days.length); setPlaying(false); }}>⏩</button>
          <div className="seg small">{SPEEDS.map((v) => <button key={v} className={v === speed ? 'on' : ''} onClick={() => setSpeed(v)}>{v}x</button>)}</div>
        </div>
        <div className="row">
          <label className="field">시작일
            <input type="date" value={dashed(m.cal[s])} min={dashed(m.cal[firstStart])} max={dashed(m.cal[lastStart])} onChange={(e) => e.target.value && setStart(m.indexOf(toNum(e.target.value)))} />
          </label>
          <button className="ghost" onClick={random}>🎲 아무 날</button>
          <div className="seg small">{WINDOWS.map((w) => <button key={w} className={w === win ? 'on' : ''} onClick={() => setWin(w)}>{w === 9 ? '9일' : w === 250 ? '1년' : `${w}일`}</button>)}</div>
          <Num label="재생 길이" value={win} unit="거래일" min={1} max={2000} onChange={(v) => setWin(Math.round(v))} />
        </div>
      </section>

      <section className="card">
        <div className="legend"><span className="mine">내 계좌</span><span className="kospi">코스피</span></div>
        <Chart length={Math.max(2, r.days.length)} upto={cursor} labels={labels} series={[{ label: '코스피', values: kcurve, className: 'kospi' }, { label: '내 계좌', values: curve, className: 'mine' }]} />
      </section>


      <section className="card">
        <h2>거래를 차트로 보기</h2>
        {(() => {
          const shown = pick ?? r.trades.find((t) => t.t <= (day?.t ?? -1) && t.side === 'buy') ?? null;
          const rt = shown ? roundTrip(r.trades, shown) : null;
          return rt ? <TradeChart m={m} c={c} buy={rt.buy} sells={rt.sells.filter((x) => x.t <= (day?.t ?? r.end))} /> : <p className="empty">재생하다가 거래 내역에서 거래를 누르면 그 종목 차트에 산 자리·판 자리·손절·익절선이 나와요</p>;
        })()}
      </section>

      <div className="two">
        <section className="card">
          <h2>들고 있는 종목</h2>
          {!day || !day.holdings.length ? <p className="empty">{cursor === 0 ? '아직 아무것도 안 샀어요' : '지금은 현금만 있어요'}</p> : (
            <ul className="hold">
              {day.holdings.map((h) => (
                <li key={h.id}>
                  <span className="nm">{m.name(h.id)}<small>{m.sym(h.id)}</small></span>
                  <span className="q">{qty(h.qty)}주 · {won(h.value)}원</span>
                  <span className={`r digit-s ${tone(h.ret)}`}>{pct(h.ret)}</span>
                </li>
              ))}
              <li className="cash"><span className="nm">현금</span><span className="q">{won(day.cash)}원</span><span /></li>
            </ul>
          )}
        </section>

        <section className="card">
          <h2>거래 내역</h2>
          {cursor === 0 ? <p className="empty">재생하면 하루씩 쌓여요</p> : (
            <ol className="feed">
              {[...r.days.slice(0, cursor)].reverse().map((d) => (
                <li key={d.t}>
                  <p className="d">{dot(m.cal[d.t])}<span className={tone(d.equity / capital - 1)}>{pct(d.equity / capital - 1)}</span></p>
                  {d.trades.map((t, i) => (
                    <button type="button" key={i} className={`tr ${t.side}${pick === t ? ' sel' : ''}`} onClick={() => setPick(t)} aria-label={`${m.name(t.id)} ${t.side === 'buy' ? '매수' : '매도'} 차트 보기`}>
                      <span className="side">{t.side === 'buy' ? '매수' : '매도'}</span>
                      <span className="nm">{m.name(t.id)}</span>
                      <span className="q">{qty(t.qty)}주 × {won(t.px)}원</span>
                      {t.side === 'sell' && <span className={`pl ${tone(t.pnl ?? 0)}`}>{signedWon(t.pnl ?? 0)}원 ({pct(t.ret ?? 0)})</span>}
                      <span className="why">{t.why}</span>
                    </button>
                  ))}
                  <p className="note">{d.next.note}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <Compare m={m} current={c} />
      <Sweep m={m} c={c} onApply={setC} />
      <GradeBook m={m} t={day ? day.t : s - 1} c={c} />

      <section className="card send">
        <p>이 조건으로 거래실에 종이 계좌를 하나 더 만들어 매일 굴려 볼 수 있어요.</p>
        <button className="ghost" onClick={send}>{sent ? '거래실로 보냈어요' : '거래실로 보내기'}</button>
      </section>

      </div>
    </main>
  );
}

/** 더 오래된 해 불러오기. 받을 크기를 미리 보여 줘요. */
function MoreYears({ m, allYears, onLoad }: { m: Market; allYears: number[]; onLoad: (years: number[]) => void }) {
  const have = [...m.years].sort();
  if (have.length >= allYears.length) return <p className="hint">{have[0]}년부터 {have.at(-1)}년까지 다 불러왔어요(첫 1년은 지표 계산용).</p>;
  const last = allYears.at(-1)!;
  const opts = [6, 11].map((n) => allYears.filter((y) => y > last - n)).filter((ys) => ys.length > have.length);
  return (
    <div className="more-years">
      <p className="hint">지금은 {have[0]}년부터 불러왔어요(첫 1년은 지표 계산용이라 시험은 {have[0] + 1}년부터). 더 긴 기간을 보려면:</p>
      <div className="chips">
        {opts.map((ys) => { const add = ys.filter((y) => !m.years.has(y)); return <button type="button" key={ys[0]} className="chip" onClick={() => onLoad(ys)}>{ys[0] + 1}년부터 (+{m.mb(add).toFixed(0)}MB)</button>; })}
      </div>
      <p className="hint">폰에서는 10년치가 무거울 수 있어요. 그럴 땐 시험 기간을 짧게 골라 주세요.</p>
    </div>
  );
}
