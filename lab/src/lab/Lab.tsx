// 랩실: 조건을 고르고, 과거 장을 하루씩 재생하며 계좌가 움직이는 모습을 봐요. 전체 시험은 모든 시작일로 9일 대회를 돌려요.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Market } from '../engine/data';
import { CURRENT_RULE, FILTERS, RANKS, SIGNALS, run, type Config, type DayState } from '../engine/engine';
import { Chart } from '../ui/Chart';
import { DotOrb, type OrbState } from '../ui/DotOrb';
import { dashed, dot, pct, qty, signedWon, toNum, tone, won } from '../ui/format';
import { Builder } from './Builder';
import { LiveScore } from './LiveScore';
import { GradeBook } from './GradeBook';

const KEY = 'gnomon-lab:config';
export const loadConfig = (): Config => { try { const c = JSON.parse(localStorage.getItem(KEY) ?? ''); return { ...CURRENT_RULE, ...c }; } catch { return CURRENT_RULE; } };
const saveConfig = (c: Config) => localStorage.setItem(KEY, JSON.stringify(c));
export const TRADE_KEY = 'gnomon-lab:trade-config';

const WINDOWS = [9, 20, 60, 250];
const SPEEDS = [1, 2, 4, 8];
const ORB: Record<DayState, OrbState> = { 'rest-regime': 'breathing', 'rest-pause': 'breathing', 'rest-halt': 'breathing', scan: 'searching', none: 'listening', full: 'working', end: 'composing' };

export function summary(c: Config) {
  const bits = [RANKS.find((r) => r.id === c.rank)!.label.replace(/\(.*\)/, ''), `상위 ${c.universe}`];
  for (const f of c.filters) bits.push(FILTERS.find((x) => x.id === f)!.label.replace(/\(.*\)/, ''));
  if (c.signals.length) bits.push(c.signals.map((s) => SIGNALS.find((x) => x.id === s)!.label).join('·') + (c.signalDays > 1 ? ' 3일 안' : ''));
  if (c.regime) bits.push('60일선');
  bits.push(`${c.hold}일 보유`, `손절 ${Math.round(c.stop * 100)}%`, `위험 ${c.risk * 100}%`);
  if (!c.brakes) bits.push('브레이크 끔'); else if ((c.halt ?? 0.05) !== 0.05) bits.push(`누적 -${Math.round((c.halt ?? 0.05) * 100)}%에서 멈춤`);
  return bits.join(' · ');
}

export function Lab({ m, allYears, onLoadAll, onSend }: { m: Market; allYears: number[]; onLoadAll: () => void; onSend: () => void }) {
  const [c, setC] = useState<Config>(loadConfig);
  const [capital, setCapital] = useState(10_000_000);
  const [win, setWin] = useState(9);
  const [lo, hi] = m.span();
  const firstStart = Math.max(lo + 1, m.meta.from + 1);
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

  useEffect(() => saveConfig(c), [c]);
  const s = Math.min(Math.max(start, firstStart), lastStart);
  const r = useMemo(() => run(m, c, s, { window: win, capital, whole: true, record: true }), [m, c, s, win, capital]);
  useEffect(() => { setCursor(0); setPlaying(false); }, [r]);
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
    <main className="lab lab-grid">
      <aside className="side">
        <Builder c={c} onChange={setC} capital={capital} onCapital={setCapital} />
      </aside>
      <div className="live-area">
        <LiveScore m={m} c={c} onLoadAll={onLoadAll} canLoadAll={m.years.size < allYears.length} />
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
          <div className="seg small">{WINDOWS.map((w) => <button key={w} className={w === win ? 'on' : ''} onClick={() => setWin(w)}>{w === 9 ? '9일 대회' : w === 250 ? '1년' : `${w}일`}</button>)}</div>
        </div>
      </section>

      <section className="card">
        <div className="legend"><span className="mine">내 계좌</span><span className="kospi">코스피</span></div>
        <Chart length={Math.max(2, r.days.length)} upto={cursor} labels={labels} series={[{ label: '코스피', values: kcurve, className: 'kospi' }, { label: '내 계좌', values: curve, className: 'mine' }]} />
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
                    <div key={i} className={`tr ${t.side}`}>
                      <span className="side">{t.side === 'buy' ? '매수' : '매도'}</span>
                      <span className="nm">{m.name(t.id)}</span>
                      <span className="q">{qty(t.qty)}주 × {won(t.px)}원</span>
                      {t.side === 'sell' && <span className={`pl ${tone(t.pnl ?? 0)}`}>{signedWon(t.pnl ?? 0)}원 ({pct(t.ret ?? 0)})</span>}
                      <span className="why">{t.why}</span>
                    </div>
                  ))}
                  <p className="note">{d.next.note}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <GradeBook m={m} t={day ? day.t : s - 1} c={c} />

      <section className="card send">
        <p>이 조건을 거래실에서 매일 굴려 볼 수 있어요.</p>
        <button className="ghost" onClick={send}>{sent ? '거래실로 보냈어요' : '거래실로 보내기'}</button>
      </section>

      </div>
    </main>
  );
}

