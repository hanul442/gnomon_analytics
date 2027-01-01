// 랩실(전략 시험)과 거래실(고른 전략을 매일 굴리기)을 나눠 보여 줘요. 데이터는 ./data/ 에서 해마다 받아요.
import { useEffect, useMemo, useState } from 'react';
import { Market, loadYears, type Meta } from './engine/data';
import { Lab } from './lab/Lab';
import { TradeRoom } from './trade/TradeRoom';
import { DotOrb } from './ui/DotOrb';
import { Seg } from './ui/Num';

type Tab = 'lab' | 'trade';
// 처음엔 최근 몇 해만 받아요(첫해는 지표 계산용, 시험은 그다음 해부터). 폰(좁은 화면)은 3년, PC는 4년.
const RECENT = typeof window !== 'undefined' && window.innerWidth < 700 ? 3 : 4;

export type Tf = 'd' | '1h' | '5m';
const DIR: Record<Tf, string> = { d: './data/', '1h': './data/1h/', '5m': './data/5m/' };

export function App() {
  const [tab, setTab] = useState<Tab>(() => (location.hash === '#trade' ? 'trade' : 'lab'));
  const [tf, setTf] = useState<Tf>('d');
  const [metas, setMetas] = useState<Partial<Record<Tf, Meta | 'none'>>>({});
  const [err, setErr] = useState('');
  const [loaded, setLoaded] = useState(0); // 바뀔 때마다 다시 그리기
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const markets = useMemo(() => Object.fromEntries(Object.entries(metas).map(([k, v]) => [k, v && v !== 'none' ? new Market(v) : null])) as Partial<Record<Tf, Market | null>>, [metas]);
  const daily = markets.d ?? null;
  const want = tab === 'trade' ? 'd' : tf;
  const market = markets[want] ?? null;

  useEffect(() => {
    if (metas[want] !== undefined) return;
    fetch(`${DIR[want]}meta.json`).then((r) => { if (!r.ok) throw new Error(`데이터를 못 받았어요 (${r.status})`); return r.json(); })
      .then((x) => setMetas((o) => ({ ...o, [want]: x })))
      .catch((e) => { if (want === 'd') setErr(String(e.message ?? e)); else setMetas((o) => ({ ...o, [want]: 'none' })); });
  }, [want, metas]);
  const loadOn = async (mk: Market, dir: string, years: number[]) => {
    try {
      await loadYears(mk, years, async (f) => { const r = await fetch(`${dir}${f}`); if (!r.ok) throw new Error(`${f} ${r.status}`); return await r.arrayBuffer(); }, (d, n) => setProgress([d, n]));
      setLoaded((x) => x + 1);
    } catch (e) { setErr(`데이터를 못 받았어요: ${String((e as Error).message ?? e)}`); }
  };
  const load = (years: number[]) => { if (market) return loadOn(market, DIR[want], years); };
  useEffect(() => {
    if (!market || market.years.size) return;
    const all = market.meta.chunks.map((c) => c.year);
    loadOn(market, DIR[want], want === 'd' ? all.slice(-RECENT) : all);
  }, [market]);
  useEffect(() => { location.hash = tab === 'trade' ? '#trade' : ''; }, [tab]);
  void daily;
  const ready = market && market.years.size > 0;
  const allYears = market?.meta.chunks.map((c) => c.year) ?? [];
  return (
    <div className="app">
      <header className="top">
        <div className="brand">GNOMON <span>LAB</span></div>
        <nav className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'lab'} className={tab === 'lab' ? 'on' : ''} onClick={() => setTab('lab')}>랩실</button>
          <button role="tab" aria-selected={tab === 'trade'} className={tab === 'trade' ? 'on' : ''} onClick={() => setTab('trade')}>거래실</button>
        </nav>
      </header>
      {err && <p className="error">{err}</p>}
      {tab === 'lab' && (
        <div className="tf-switch">
          <Seg value={tf} options={[['d', '일봉'], ['1h', '1시간봉'], ['5m', '5분봉']]} onChange={(v) => { setTf(v); setErr(''); setProgress([0, 0]); }} />
        </div>
      )}
      {metas[want] === 'none' && <p className="empty pad">{want === '1h' ? '1시간봉' : '5분봉'} 자료가 아직 없어요. 매일 장 마감 뒤 받아서 쌓기 시작해요.</p>}
      {!ready && !err && metas[want] !== 'none' && (
        <div className="loading">
          <DotOrb state="searching" className="orb-md" />
          <p>과거 장 데이터 받는 중{progress[1] ? ` ${progress[0]}/${progress[1]}` : ''}</p>
          <p className="hint">{want === 'd' ? `전 종목 ${RECENT}년치` : want === '1h' ? '1시간봉' : '5분봉'}(약 {market ? market.mb(want === 'd' ? market.meta.chunks.map((c) => c.year).slice(-RECENT) : market.meta.chunks.map((c) => c.year)).toFixed(0) : '-'}MB)라 처음엔 조금 걸려요.</p>
        </div>
      )}
      {ready && market && (tab === 'lab'
        ? <Lab key={`${want}${loaded}`} tf={want} m={market} allYears={allYears} onLoad={load} onSend={() => setTab('trade')} />
        : <TradeRoom key={loaded} m={market} onOpenLab={() => setTab('lab')} />)}
      <footer className="foot">
        과거 데이터로 돌린 결과예요. 앞으로도 같다는 보장은 없어요. 데이터 {market ? `${market.date(market.meta.partial ? market.T - 2 : market.T - 1)} 장 마감까지` : ''}{market?.meta.extraAsOf ? ` · 업종·시총·관리종목 ${market.meta.extraAsOf} 목록` : ''} · <a href="./third-party-notices.txt">함께 쓴 코드·글꼴</a>
      </footer>
    </div>
  );
}
