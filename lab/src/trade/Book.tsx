// 거래실 위쪽: 서버가 매일 장 마감 뒤 계산해 저장한 자동 시험 계좌들(어느 기기에서나 같은 기록).
// 기본 5개는 2026-12-30 장 마감부터, 자동으로 찾은 전략은 들어온 날부터예요. 지난 기록은 고정이에요.
import { useEffect, useMemo, useState } from 'react';
import type { Config } from '../engine/engine';
import { Chart } from '../ui/Chart';
import { dashed, dot, pct, qty, signedWon, tone, won } from '../ui/format';
import { summary } from '../lab/describe';

interface Acc { id: string; name: string; source: 'preset' | 'auto' | 'mine'; added: number; config: Config; capital: number; note?: string }
interface Tr { d: number; side: 'buy' | 'sell'; sym: string; name: string; qty: number; px: number; pnl?: number; ret?: number; why: string }
interface Pl { side: 'buy' | 'sell' | 'hold'; sym: string; name: string; qty: number; ref: number; stop?: number; tp?: number; trailAt?: number; amount: number; why: string }
interface Rec { id: string; upto: number; days: [number, number, number][]; trades: Tr[]; holdings: { sym: string; name: string; qty: number; px: number; close: number; ret: number; since: number }[]; plan: Pl[]; nextNote: string; fixedNote?: string }
interface Ledger { updated: number; start: number; recs: Rec[] }
const SRC: Record<Acc['source'], string> = { preset: '기본', auto: '자동 찾기', mine: '내 전략' };
const d8 = (n: number) => dot(n).slice(2);

export function Book({ onOpen }: { onOpen: (c: Config) => void }) {
  const [book, setBook] = useState<{ l: Ledger; a: Acc[] } | null | 'none'>(null);
  const [sel, setSel] = useState('');
  const [sort, setSort] = useState<'ret' | 'days' | 'name'>('ret');
  useEffect(() => {
    Promise.all([fetch('./book/ledger.json').then((r) => (r.ok ? r.json() : null)), fetch('./book/accounts.json').then((r) => (r.ok ? r.json() : null))])
      .then(([l, a]) => setBook(l && a ? { l, a } : 'none')).catch(() => setBook('none'));
  }, []);
  const rows = useMemo(() => {
    if (!book || book === 'none') return [];
    return book.a.map((a) => {
      const r = book.l.recs.find((x) => x.id === a.id);
      const last = r?.days[r.days.length - 1];
      return { a, r, ret: last ? last[1] / a.capital - 1 : 0, k: last ? last[2] / a.capital - 1 : 0, days: r?.days.length ?? 0, sells: r?.trades.filter((t) => t.side === 'sell').length ?? 0, buys: r?.plan.filter((p) => p.side === 'buy').length ?? 0 };
    }).sort((x, y) => (sort === 'ret' ? y.ret - x.ret : sort === 'days' ? y.days - x.days : x.a.name.localeCompare(y.a.name)));
  }, [book, sort]);
  if (book === null) return <section className="card"><h2>자동 시험 계좌</h2><p className="hint">불러오는 중이에요</p></section>;
  if (book === 'none') return <section className="card"><h2>자동 시험 계좌</h2><p className="hint">첫 기록은 다음 장 마감 계산 뒤에 생겨요.</p></section>;
  const cur = rows.find((x) => x.a.id === sel) ?? rows[0];
  const started = rows.filter((x) => x.days > 0).length;
  const maxDays = Math.max(0, ...rows.map((x) => x.days));
  return (<>
    <section className="card book">
      <div className="row between"><h2>자동 시험 계좌 <small className="tag">{rows.length}개</small></h2><span className="hint">{dashed(book.l.updated)} 장 마감까지</span></div>
      <p className="lead">전략마다 1천만 원짜리 종이 계좌를 두고 매일 장 마감 뒤 자동으로 굴려요. 어느 기기에서 열어도 같은 기록이에요. {started === 0 ? '12월 31일은 장이 쉬어서 첫 매매는 1월 4일 아침이에요.' : `가장 오래된 계좌가 ${maxDays}거래일째예요.`}{(() => { const rest = rows.filter((x) => !x.buys && /60일선/.test(x.r?.nextNote ?? '')).length; return rest ? ` 지금은 코스피가 60일선 아래라 ${rest}개가 쉬는 중이에요(그 조건을 넣은 전략만).` : ''; })()}</p>
      <p className="hint">전략이 많으면 실제 장에서도 운으로 앞서는 게 나와요. 지난 날 수와 판 횟수가 적을 땐 순위를 믿지 마세요. 기록은 고정이라 나중에 자료가 바뀌어도 지난 날은 안 바뀌어요.</p>
      <div className="seg small" role="group">{([['ret', '수익순'], ['days', '오래된 순'], ['name', '이름순']] as const).map(([v, l]) => <button key={v} type="button" className={sort === v ? 'on' : ''} onClick={() => setSort(v)}>{l}</button>)}</div>
      <div className="tscroll"><table className="bt accs">
        <thead><tr><th>계좌</th><th>수익</th><th>코스피</th><th>지난 날</th><th>판 횟수</th><th>내일 매수</th></tr></thead>
        <tbody>{rows.map((x) => (
          <tr key={x.a.id} className={x.a.id === cur?.a.id ? 'on' : ''} onClick={() => setSel(x.a.id)}>
            <th><button type="button" className="link" onClick={() => setSel(x.a.id)}>{x.a.name}</button><small className="src">{SRC[x.a.source]} · {d8(x.a.added)}~</small></th>
            <td className={tone(x.ret)}>{x.days ? pct(x.ret) : '-'}</td><td className={tone(x.k)}>{x.days ? pct(x.k) : '-'}</td>
            <td>{x.days}일</td><td>{x.sells}번</td><td title={x.r?.nextNote}>{x.buys ? `${x.buys}종목` : /쉬/.test(x.r?.nextNote ?? '') ? '쉬어요' : '없음'}</td>
          </tr>))}</tbody>
      </table></div>
    </section>
    {cur && <Detail x={cur} onOpen={onOpen} />}
  </>);
}

function Detail({ x, onOpen }: { x: { a: Acc; r?: Rec; ret: number; k: number; days: number }; onOpen: (c: Config) => void }) {
  const { a, r } = x;
  const days = r?.days ?? [];
  const eq = days.length ? days[days.length - 1][1] : a.capital;
  return (<>
    <section className="card">
      <p className="cap">{a.name} · {SRC[a.source]} · {dot(a.added)} 장 마감부터</p>
      <p className={`big digit ${tone(eq - a.capital)}`}>{signedWon(eq - a.capital)}<small>원</small></p>
      <p className={`pct digit ${tone(eq - a.capital)}`}>{pct(eq / a.capital - 1)}</p>
      <p className="cond-sum">{summary(a.config)}</p>
      {a.note && <p className="hint">{a.note}</p>}
      {r?.fixedNote && <p className="warn-line">{r.fixedNote}</p>}
      <p className="hint">{r?.nextNote}</p>
      {days.length > 1 && (<>
        <div className="legend"><span className="mine">이 계좌</span><span className="kospi">코스피</span></div>
        <Chart length={days.length} upto={days.length} labels={days.map((d) => d8(d[0]))} series={[{ label: '코스피', values: days.map((d) => d[2] / a.capital - 1), className: 'kospi' }, { label: a.name, values: days.map((d) => d[1] / a.capital - 1), className: 'mine' }]} />
      </>)}
      <button type="button" className="link" onClick={() => onOpen(a.config)}>랩실에서 이 전략 열기</button>
    </section>
    <section className="card">
      <h2>내일 계획 <small className="tag">{r ? `${dot(r.upto)} 장 마감 기준` : ''}</small></h2>
      {!r?.plan.length ? <p className="empty">내일은 할 일이 없어요</p> : (
        <div className="tscroll"><table className="bt plan">
          <thead><tr><th>종목</th><th>할 일</th><th>수량</th><th>오늘 종가</th><th>손절가</th><th>익절가</th><th>꺾이면 팔 값</th></tr></thead>
          <tbody>{r.plan.map((p, i) => (
            <tr key={i} className={p.side === 'buy' ? 'buy' : 'sell'}>
              <th>{p.name}<small>{p.sym}</small></th>
              <td><span className="side">{p.side === 'buy' ? '매수' : p.side === 'sell' ? '매도' : '보유'}</span></td>
              <td>{qty(p.qty)}주</td><td>{won(p.ref)}</td><td className="down">{p.stop ? won(p.stop) : '-'}</td><td className="up">{p.tp ? won(p.tp) : '-'}</td><td>{p.trailAt ? won(p.trailAt) : '-'}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      {r?.plan.length ? <ul className="plan-why">{r.plan.map((p, i) => <li key={i}><b>{p.name}</b> {p.why}</li>)}</ul> : null}
    </section>
    {r && r.trades.length > 0 && (
      <section className="card">
        <h2>거래 내역</h2>
        <ol className="feed">{[...r.trades].reverse().slice(0, 60).map((t, i) => (
          <li key={i}><div className={`tr ${t.side}`}>
            <span className="side">{t.side === 'buy' ? '매수' : '매도'}</span><span className="nm">{t.name}</span>
            <span className="q">{dot(t.d)} · {qty(t.qty)}주 × {won(t.px)}원</span>
            {t.side === 'sell' && <span className={`pl ${tone(t.pnl ?? 0)}`}>{signedWon(t.pnl ?? 0)}원 ({pct(t.ret ?? 0)})</span>}
            <span className="why">{t.why}</span>
          </div></li>))}</ol>
      </section>
    )}
  </>);
}
