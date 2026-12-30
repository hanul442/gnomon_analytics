// 거래실: 랩실에서 보낸 조건 하나를 매일 굴려요. 지금은 종이 매매(돈 안 듦)만 되고,
// 키움 모의투자는 연결 자리, 실전은 잠금. 해커톤 시험은 랩실에서, 개인 운용은 여기서 — 둘을 섞지 않아요.
import { useMemo, useState } from 'react';
import type { Market } from '../engine/data';
import { candidates, FEE, run, slipOf, upgrade, type Config } from '../engine/engine';
import { indexMA } from '../engine/features';
import { Chart } from '../ui/Chart';
import { DotOrb } from '../ui/DotOrb';
import { dashed, dot, pct, qty, signedWon, toNum, tone, won } from '../ui/format';
import { loadConfig, TRADE_KEY } from '../lab/Lab';
import { summary } from '../lab/describe';
import { BROKERS } from './broker';
import type { BrokerId, OrderPlan } from './broker/types';

const ACC = 'gnomon-lab:paper';
interface Account { start: number; capital: number } // start = 시작 거래일(yyyymmdd)

const readConfig = (): Config => { try { const s = localStorage.getItem(TRADE_KEY); return s ? upgrade(JSON.parse(s)) : loadConfig(); } catch { return loadConfig(); } };
const readAcc = (): Account | null => { try { return JSON.parse(localStorage.getItem(ACC) ?? 'null'); } catch { return null; } };

export function TradeRoom({ m, onOpenLab }: { m: Market; onOpenLab: () => void }) {
  const [c] = useState<Config>(readConfig);
  const [acc, setAcc] = useState<Account | null>(readAcc);
  const [mode, setMode] = useState<BrokerId>('paper');
  const [, hi] = m.span();
  const [pickDay, setPickDay] = useState(dashed(m.cal[Math.max(0, hi - 19)]));
  const [cap, setCap] = useState(10_000_000);
  const broker = BROKERS.find((b) => b.id === mode)!;

  const begin = (startDay: number) => { const a = { start: startDay, capital: cap }; localStorage.setItem(ACC, JSON.stringify(a)); setAcc(a); };
  const reset = () => { localStorage.removeItem(ACC); setAcc(null); };

  const st = acc ? m.indexOf(acc.start) : -1;
  const r = useMemo(() => (acc && st <= hi && st > 0 ? run(m, c, st, { window: hi - st + 1, capital: acc.capital, whole: true, record: true, liquidate: false }) : null), [acc, st, hi, m, c]);
  const last = r?.days[r.days.length - 1];
  const equity = last?.equity ?? acc?.capital ?? cap;
  const base = acc?.capital ?? cap;

  // 내일(다음 거래일) 할 일: 사기는 오늘 장 마감 신호, 팔기는 보유일 다 찬 종목
  const orders: OrderPlan[] = useMemo(() => {
    const out: OrderPlan[] = [];
    const idx = c.regime.idx === 2 ? m.QC : m.KC;
    const picks = last ? last.next.picks : acc ? [] : (c.regime.on && !(idx[hi] > indexMA(m, c.regime.idx, c.regime.n)[hi]) ? [] : candidates(m, hi, c).slice(0, c.slots));
    const w = c.weight === 'risk' && c.stop > 0 && c.stop < 1 ? Math.min(c.cap, c.risk / c.stop) : Math.min(c.cap, 1 / c.slots);
    for (const id of picks) {
      const px = m.C_(id, hi) * (1 + slipOf(c.cost));
      const q = Math.floor((w * equity) / (px * (1 + FEE)));
      if (q >= 1) out.push({ day: m.cal[hi], side: 'buy', symbol: m.sym(id), name: m.name(id), qty: q, why: `내일 시가 매수${c.stop > 0 ? ` · 손절 -${Math.round(c.stop * 100)}%` : ''}${c.buySplit > 1 ? ` · ${c.buySplit}번 나눠 사기 중 첫 번째` : ''}` });
    }
    if (r) for (const h of r.holdings) if (c.hold > 0 && hi + 1 - h.t + 1 >= c.hold) out.push({ day: m.cal[hi], side: 'sell', symbol: m.sym(h.id), name: m.name(h.id), qty: h.qty, why: `보유 ${c.hold}일 채움 · 내일 종가` });
    return out;
  }, [last, acc, r, c, m, hi, equity]);

  return (
    <main className="trade">
      <section className="card">
        <div className="row between">
          <div>
            <h2>운용 중인 전략</h2>
            <p className="cond-sum">{summary(c)}</p>
          </div>
          <button className="ghost" onClick={onOpenLab}>랩실에서 바꾸기</button>
        </div>
        <div className="modes">
          {BROKERS.map((b) => (
            <button key={b.id} className={`mode${b.id === mode ? ' on' : ''}${b.ready ? '' : ' off'}`} onClick={() => setMode(b.id)}>
              <span className="t">{b.label}</span>
              <span className="s">{b.ready ? '쓸 수 있어요' : b.id === 'live' ? '잠김' : '연결 전'}</span>
            </button>
          ))}
        </div>
        <p className="hint">{broker.note}</p>
      </section>

      {mode === 'paper' && !acc && (
        <section className="card">
          <h2>종이 계좌 만들기</h2>
          <p className="hint">시작일부터 이 조건대로 사고판 것으로 계산해요. 지난 날을 고르면 그날부터 지금까지를 바로 보여 줘요.</p>
          <div className="row">
            <label className="field">시작일<input type="date" value={pickDay} max={dashed(m.cal[hi])} onChange={(e) => setPickDay(e.target.value)} /></label>
            <div className="seg small">{[10_000_000, 50_000_000, 100_000_000].map((v) => <button key={v} className={v === cap ? 'on' : ''} onClick={() => setCap(v)}>{v >= 1e8 ? '1억' : `${v / 1e7}천만`}</button>)}</div>
            <button className="primary" onClick={() => begin(toNum(pickDay))}>시작</button>
          </div>
        </section>
      )}

      {mode === 'paper' && acc && (
        <section className="hero card">
          <div className="hero-orb">
            <DotOrb state={orders.length ? 'searching' : r?.holdings.length ? 'working' : 'breathing'} className="orb-lg" />
            <p className="orb-note">{last ? last.next.note : '첫 거래는 시작일 장 마감 신호로 정해요'}</p>
          </div>
          <div className="hero-num">
            <p className="cap">종이 계좌 · {dot(acc.start)}부터 · {dot(m.cal[hi])} 장 마감</p>
            <p className={`big digit ${tone(equity - base)}`}>{signedWon(equity - base)}<small>원</small></p>
            <p className={`pct digit ${tone(equity - base)}`}>{pct(equity / base - 1)}</p>
            <dl className="kv">
              <div><dt>평가금액</dt><dd>{won(equity)}원</dd></div>
              <div><dt>코스피 같은 돈</dt><dd className={tone((last?.kospi ?? base) / base - 1)}>{pct((last?.kospi ?? base) / base - 1)}</dd></div>
              <div><dt>들고 있는 종목</dt><dd>{r?.holdings.length ?? 0}개</dd></div>
              <div><dt>거래</dt><dd>{r?.trades.length ?? 0}번</dd></div>
            </dl>
            <button className="link" onClick={reset}>종이 계좌 지우고 다시 시작</button>
          </div>
        </section>
      )}

      {mode === 'paper' && r && r.days.length > 1 && (
        <section className="card">
          <div className="legend"><span className="mine">종이 계좌</span><span className="kospi">코스피</span></div>
          <Chart length={r.days.length} upto={r.days.length} labels={r.days.map((d) => dot(m.cal[d.t]).slice(2))} series={[{ label: '코스피', values: r.days.map((d) => d.kospi / base - 1), className: 'kospi' }, { label: '종이 계좌', values: r.days.map((d) => d.equity / base - 1), className: 'mine' }]} />
        </section>
      )}

      <section className="card">
        <h2>다음 거래일 주문 계획</h2>
        <p className="hint">{dot(m.cal[hi])} 장 마감 데이터로 정했어요. {broker.ready ? '' : `${broker.label}은 아직 주문을 받지 않아요.`}</p>
        {!orders.length ? <p className="empty">내일은 할 주문이 없어요</p> : (
          <ul className="orders">
            {orders.map((o, i) => (
              <li key={i} className={o.side}>
                <span className="side">{o.side === 'buy' ? '매수' : '매도'}</span>
                <span className="nm">{o.name}<small>{o.symbol}</small></span>
                <span className="q">{qty(o.qty)}주</span>
                <span className="why">{o.why}</span>
              </li>
            ))}
          </ul>
        )}
        {mode !== 'paper' && <button className="primary wide" disabled>주문 보내기 (연결 전)</button>}
      </section>

      {mode === 'paper' && r && (
        <section className="card">
          <h2>종이 계좌 거래 내역</h2>
          {!r.trades.length ? <p className="empty">아직 거래가 없어요</p> : (
            <ol className="feed">
              {[...r.trades].reverse().slice(0, 60).map((t, i) => (
                <li key={i}>
                  <div className={`tr ${t.side}`}>
                    <span className="side">{t.side === 'buy' ? '매수' : '매도'}</span>
                    <span className="nm">{m.name(t.id)}</span>
                    <span className="q">{dot(m.cal[t.t])} · {qty(t.qty)}주 × {won(t.px)}원</span>
                    {t.side === 'sell' && <span className={`pl ${tone(t.pnl ?? 0)}`}>{signedWon(t.pnl ?? 0)}원 ({pct(t.ret ?? 0)})</span>}
                    <span className="why">{t.why}</span>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      <section className="card note-card">
        <h2>거래실 규칙</h2>
        <p>데이터는 장 마감 뒤 한 번 새로 들어와요. 매일 자동으로 새로 받는 건 배포할 때 같이 켜요.</p>
        <p>키움 앱키·계좌번호는 저장소와 이 화면에 저장하지 않아요. 붙일 때 서버 비밀값으로만 넣어요.</p>
        <p>해커톤 시험은 랩실에서 해요. 해커톤은 실전 계좌를 쓰면 실격이라, 실전 주문은 대회가 끝난 뒤 따로 만들어요.</p>
      </section>
    </main>
  );
}
