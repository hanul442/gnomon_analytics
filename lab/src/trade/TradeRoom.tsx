// 거래실: 고른 전략마다 종이 계좌를 따로 두고 실제 장 데이터로 매일 굴려 성적을 견줘요.
// 장 마감 뒤엔 계좌마다 내일 살 종목·수량·진입·손절·익절가와 팔 종목을 정리해요.
// 지금은 종이 매매(돈 안 듦)만 되고, 키움 모의투자는 연결 자리, 실전은 잠금. 해커톤 시험은 랩실에서 — 둘을 섞지 않아요.
import { useMemo, useState } from 'react';
import type { Market } from '../engine/data';
import { exitOf, FEE, PRESETS, run, slipOf, upgrade, type Config, type Run } from '../engine/engine';
import { Chart } from '../ui/Chart';
import { DotOrb } from '../ui/DotOrb';
import { dashed, dot, pct, qty, signedWon, toNum, tone, won } from '../ui/format';
import { TRADE_KEY } from '../lab/Lab';
import { readSaved } from '../lab/Builder';
import { summary } from '../lab/describe';
import { BROKERS } from './broker';
import { Book } from './Book';
import { MineStore } from './MineStore';
import type { BrokerId } from './broker/types';

const KEY = 'gnomon-lab:accounts';
interface Account { id: string; name: string; config: Config; start: number; capital: number }
const readAccounts = (): Account[] => {
  try {
    const l = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (Array.isArray(l)) return l.map((a: Account) => ({ ...a, config: upgrade(a.config) }));
    // 예전 한 계좌(gnomon-lab:paper + 보낸 조건)를 첫 계좌로 옮겨요
    const old = JSON.parse(localStorage.getItem('gnomon-lab:paper') ?? 'null');
    if (old) { const c = upgrade(JSON.parse(localStorage.getItem(TRADE_KEY) ?? 'null') ?? undefined); return [{ id: 'a1', name: '첫 종이 계좌', config: c, start: old.start, capital: old.capital }]; }
  } catch { /* 없음 */ }
  return [];
};
const writeAccounts = (l: Account[]) => localStorage.setItem(KEY, JSON.stringify(l));

interface Plan { side: 'buy' | 'sell'; id: number; qty: number; ref: number; stop?: number; tp?: number; amount: number; why: string }

/** 내일 할 일: 사기는 오늘 장 마감 신호(내일 시가), 팔기는 보유일을 채우는 종목(내일 종가). 손절·익절은 장 중 가격에 걸리면. */
function planOf(m: Market, a: Account, r: Run | null, hi: number): Plan[] {
  const c = a.config, out: Plan[] = [];
  const last = r?.days[r.days.length - 1];
  if (!last) return out;
  const slip = slipOf(c.cost);
  last.next.picks.forEach((id, i) => {
    const close = m.C_(id, hi), w = last.next.w?.[i] ?? Math.min(c.cap, 1 / c.slots), split = Math.max(1, Math.round(c.buySplit));
    const px = close * (1 + slip), q = Math.floor(((w / split) * last.equity) / (px * (1 + FEE)));
    const ex = exitOf(m, c, id, hi);
    if (q >= 1) out.push({ side: 'buy', id, qty: q, ref: close, stop: ex.stop > 0 ? px * (1 - ex.stop) : undefined, tp: ex.tp > 0 ? px * (1 + ex.tp) : undefined, amount: q * px, why: `내일 시가에 사요${split > 1 ? ` (${split}번 중 첫 번째)` : ''}` });
  });
  for (const h of r!.holdings) {
    const close = m.C_(h.id, hi), held = hi - h.t + 1;
    const due = c.hold > 0 && held + 1 >= c.hold;
    out.push({ side: 'sell', id: h.id, qty: h.qty, ref: close, stop: h.stop > 0 ? h.stop : undefined, tp: h.ex.tp > 0 && !h.tpDone ? h.px * (1 + h.ex.tp) : undefined, amount: h.qty * close,
      why: due ? `보유 ${c.hold}일을 채워 내일 종가에 팔아요` : `들고 있어요(${held}일째${c.hold > 0 ? `/${c.hold}일` : ''})${h.ex.trail > 0 ? ` · 고점 ${won(h.peak)}원에서 -${Math.round(h.ex.trail * 1000) / 10}%(${won(h.peak * (1 - h.ex.trail))}원) 밑이면 팔아요` : ''}` });
  }
  return out;
}

export function TradeRoom({ m, onOpenLab, onOpen }: { m: Market; onOpenLab: () => void; onOpen?: (c: Config) => void }) {
  const [tp, setTpS] = useState<'book' | 'mine' | 'device'>(() => { const v = localStorage.getItem('gnomon-lab:tpane'); return v === 'mine' || v === 'device' ? v : 'book'; });
  const setTp = (v: 'book' | 'mine' | 'device') => { setTpS(v); localStorage.setItem('gnomon-lab:tpane', v); window.scrollTo({ top: 0 }); };
  const [accs, setAccs] = useState<Account[]>(readAccounts);
  const [sel, setSel] = useState<string>(() => readAccounts()[0]?.id ?? '');
  const [mode, setMode] = useState<BrokerId>('paper');
  const [, hi] = m.span();
  const pending = (() => { try { const s = localStorage.getItem(TRADE_KEY); return s ? upgrade(JSON.parse(s)) : null; } catch { return null; } })();
  const saved = readSaved();
  const choices = [...(pending ? [{ id: 'pending', name: '랩실에서 보낸 전략', c: pending }] : []), ...PRESETS.map((p) => ({ id: `p:${p.id}`, name: p.label, c: p.config })), ...saved.map((s) => ({ id: `s:${s.name}`, name: s.name, c: s.config }))];
  const [form, setForm] = useState(() => ({ pick: choices[0]?.id ?? 'p:current', name: '', day: dashed(m.cal[Math.max(0, hi - 19)]), cap: 10_000_000 }));
  const [adding, setAdding] = useState(!!pending);
  const broker = BROKERS.find((b) => b.id === mode)!;

  const save = (l: Account[]) => { writeAccounts(l); setAccs(l); };
  const add = () => {
    const ch = choices.find((x) => x.id === form.pick) ?? choices[0];
    const a: Account = { id: `a${Date.now()}`, name: form.name.trim() || ch.name, config: ch.c, start: toNum(form.day), capital: form.cap };
    save([...accs, a]); setSel(a.id); setAdding(false);
    if (form.pick === 'pending') localStorage.removeItem(TRADE_KEY);
  };
  const remove = (id: string) => { const l = accs.filter((a) => a.id !== id); save(l); setSel(l[0]?.id ?? ''); };

  const runs = useMemo(() => accs.map((a) => { const st = m.indexOf(a.start); return st > 0 && st <= hi ? run(m, a.config, st, { window: hi - st + 1, capital: a.capital, whole: true, record: true, liquidate: false, rolling: true }) : null; }), [accs, m, hi]);
  const cur = accs.find((a) => a.id === sel) ?? accs[0];
  const ci = cur ? accs.indexOf(cur) : -1;
  const r = ci >= 0 ? runs[ci] : null;
  const last = r?.days[r.days.length - 1];
  const plans = cur ? planOf(m, cur, r, hi) : [];
  const equity = last?.equity ?? cur?.capital ?? 0, base = cur?.capital ?? 1;

  // 여러 계좌 수익 곡선: 가장 이른 시작일부터 같은 날짜 축으로
  const t0 = Math.min(...runs.filter(Boolean).map((x) => x!.start));
  const axis: number[] = []; if (Number.isFinite(t0)) for (let t = t0; t <= hi; t++) axis.push(t);
  const step = Math.max(1, Math.ceil(axis.length / 300));
  const ax = axis.filter((_, i) => i % step === 0 || i === axis.length - 1);
  const curveOf = (x: Run | null, cap: number) => ax.map((t) => { const d = x?.days.find((y) => y.t === t); return d ? d.equity / cap - 1 : 0; });

  return (
    <main className={`trade tpane-${tp}`}>
      <nav className="pane-bar" aria-label="거래실 칸">
        {([['book', '자동 계좌'], ['mine', '내 전략'], ['device', '이 기기']] as const).map(([v, l]) => (
          <button key={v} type="button" className={tp === v ? 'on' : ''} aria-pressed={tp === v} onClick={() => setTp(v)}>{l}</button>
        ))}
      </nav>
      <div className="t-book">
      <Book onOpen={(c) => { if (onOpen) onOpen(c); else { localStorage.setItem('gnomon-lab:config', JSON.stringify(c)); onOpenLab(); } }} />
      </div>
      <div className="t-mine">
      <MineStore onOpen={(c) => { if (onOpen) onOpen(c); else { localStorage.setItem('gnomon-lab:config', JSON.stringify(c)); onOpenLab(); } }} />
      </div>
      <div className="t-device">
      <section className="card">
        <div className="row between">
          <h2>이 기기 계좌 <small className="tag">직접 만든 전략</small></h2>
          <div className="row"><button type="button" className="ghost sm" onClick={() => setAdding(!adding)}>{adding ? '닫기' : '+ 계좌 더하기'}</button><button type="button" className="link" onClick={onOpenLab}>랩실로</button></div>
        </div>
        {adding && (
          <div className="add-acc">
            <label className="add-sel">어떤 전략으로<select value={form.pick} onChange={(e) => setForm({ ...form, pick: e.target.value })}>{choices.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            <div className="frow">
              <label className="num"><span className="num-l">계좌 이름</span><span className="num-box"><input className="txtin" value={form.name} placeholder={choices.find((x) => x.id === form.pick)?.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></span></label>
              <label className="num"><span className="num-l">시작일</span><span className="num-box"><input type="date" value={form.day} max={dashed(m.cal[hi])} onChange={(e) => setForm({ ...form, day: e.target.value })} /></span></label>
            </div>
            <div className="frow">
              <div className="seg small">{[10_000_000, 50_000_000, 100_000_000].map((v) => <button type="button" key={v} className={v === form.cap ? 'on' : ''} onClick={() => setForm({ ...form, cap: v })}>{v >= 1e8 ? '1억' : `${v / 1e7}천만`}</button>)}</div>
              <button type="button" className="primary" onClick={add}>계좌 만들기</button>
            </div>
            <p className="hint">시작일부터 이 전략대로 사고판 것으로 계산해요. 지난 날을 고르면 그날부터 지금까지를 바로 보여 줘요. 데이터가 매일 장 마감 뒤 새로 들어오면 계좌도 하루씩 늘어요.</p>
          </div>
        )}
        {accs.length > 0 && (<>
          <div className="tscroll"><table className="bt accs">
            <thead><tr><th>계좌</th><th>시작</th><th>평가금액</th><th>수익</th><th>코스피</th><th>내일</th></tr></thead>
            <tbody>{accs.map((a, i) => { const x = runs[i], d = x?.days[x.days.length - 1], ret = d ? d.equity / a.capital - 1 : 0, k = d ? d.kospi / a.capital - 1 : 0; const n = planOf(m, a, x, hi).filter((p) => p.side === 'buy' || p.why.startsWith('보유')).length; return (
              <tr key={a.id} className={a.id === cur?.id ? 'on' : ''} onClick={() => setSel(a.id)}>
                <th><button type="button" className={`link s${i}`} onClick={() => setSel(a.id)}>{a.name}</button></th>
                <td>{dot(a.start).slice(2)}</td><td>{won(d?.equity ?? a.capital)}원</td>
                <td className={tone(ret)}>{pct(ret)}</td><td className={tone(k)}>{pct(k)}</td><td>{n ? `주문 ${n}` : '-'}</td>
              </tr>); })}</tbody>
          </table></div>
          {ax.length > 1 && (<>
            <div className="legend multi">{accs.map((a, i) => <span key={a.id} className={`s${i}`}>{a.name}</span>)}</div>
            <Chart length={ax.length} upto={ax.length} labels={ax.map((t) => dot(m.cal[t]).slice(2))} series={accs.map((a, i) => ({ label: a.name, values: curveOf(runs[i], a.capital), className: `s${i}` }))} />
          </>)}
        </>)}
      </section>

      {cur && (<>
        <section className="hero card">
          <div className="hero-orb">
            <DotOrb state={plans.some((p) => p.side === 'buy') ? 'searching' : r?.holdings.length ? 'working' : 'breathing'} className="orb-lg" />
            <p className="orb-note">{last ? last.next.note : '첫 거래는 시작일 장 마감 신호로 정해요'}</p>
          </div>
          <div className="hero-num">
            <p className="cap">{cur.name} · {dot(cur.start)}부터 · {dot(m.cal[hi])} 장 마감</p>
            <p className={`big digit ${tone(equity - base)}`}>{signedWon(equity - base)}<small>원</small></p>
            <p className={`pct digit ${tone(equity - base)}`}>{pct(equity / base - 1)}</p>
            <dl className="kv">
              <div><dt>평가금액</dt><dd>{won(equity)}원</dd></div>
              <div><dt>코스피 같은 돈</dt><dd className={tone((last?.kospi ?? base) / base - 1)}>{pct((last?.kospi ?? base) / base - 1)}</dd></div>
              <div><dt>들고 있는 종목</dt><dd>{r?.holdings.length ?? 0}개</dd></div>
              <div><dt>거래</dt><dd>{r?.trades.length ?? 0}번</dd></div>
            </dl>
            <p className="cond-sum">{summary(cur.config)}</p>
            <button type="button" className="link" onClick={() => remove(cur.id)}>이 계좌 지우기</button>
          </div>
        </section>

        <section className="card">
          <h2>내일 계획 <small className="tag">{dot(m.cal[hi])} 장 마감 기준</small></h2>
          <p className="hint">사는 종목은 내일 시가에 사요. 수량·손절·익절가는 오늘 종가로 미리 잡은 값이라, 실제로는 내일 시가에 맞춰 조금 달라져요. {broker.ready ? '' : `${broker.label}은 아직 주문을 받지 않아요.`}</p>
          {!plans.length ? <p className="empty">내일은 할 일이 없어요</p> : (
            <div className="tscroll"><table className="bt plan">
              <thead><tr><th>종목</th><th>할 일</th><th>수량</th><th>오늘 종가</th><th>손절가</th><th>익절가</th><th>금액</th></tr></thead>
              <tbody>{plans.map((p, i) => (
                <tr key={i} className={p.side}>
                  <th>{m.name(p.id)}<small>{m.sym(p.id)}</small></th>
                  <td><span className="side">{p.side === 'buy' ? '매수' : p.why.startsWith('보유') ? '매도' : '보유'}</span></td>
                  <td>{qty(p.qty)}주</td><td>{won(p.ref)}</td><td className="down">{p.stop ? won(p.stop) : '-'}</td><td className="up">{p.tp ? won(p.tp) : '-'}</td><td>{won(p.amount)}원</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
          {plans.length > 0 && <ul className="plan-why">{plans.map((p, i) => <li key={i}><b>{m.name(p.id)}</b> {p.why}</li>)}</ul>}
          <div className="modes">
            {BROKERS.map((b) => (
              <button type="button" key={b.id} className={`mode${b.id === mode ? ' on' : ''}${b.ready ? '' : ' off'}`} onClick={() => setMode(b.id)}>
                <span className="t">{b.label}</span>
                <span className="s">{b.ready ? '쓸 수 있어요' : b.id === 'live' ? '잠김' : '연결 전'}</span>
              </button>
            ))}
          </div>
          <p className="hint">{broker.note}</p>
          {mode !== 'paper' && <button className="primary wide" disabled>주문 보내기 (연결 전)</button>}
        </section>

        {r && (
          <section className="card">
            <h2>{cur.name} 거래 내역</h2>
            {!r.trades.length ? <p className="empty">아직 거래가 없어요</p> : (
              <ol className="feed">
                {[...r.trades].reverse().slice(0, 80).map((t, i) => (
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
      </>)}

      </div>
      <details className="card note-card">
        <summary><h2>거래실 규칙</h2></summary>
        <p>데이터는 평일 장 마감 뒤(16:40쯤) 한 번 새로 들어와요. 그때 계좌마다 하루씩 늘고 내일 계획이 바뀌어요.</p>
        <p>브레이크를 켠 전략은 누적 손실이 멈춤 기준을 넘으면 5거래일 쉬고, 그날부터 다시 0으로 세요. 계좌가 영영 멈추지는 않아요.</p>
        <p>키움 앱키·계좌번호는 저장소와 이 화면에 저장하지 않아요. 키움 모의투자를 붙일 때 서버 비밀값으로만 넣어요.</p>
        <p>해커톤 시험은 랩실에서 해요. 해커톤은 실전 계좌를 쓰면 실격이라, 실전 주문은 대회가 끝난 뒤 따로 만들어요.</p>
      </details>
    </main>
  );
}
