// 랩실(전략 시험)과 거래실(고른 전략을 매일 굴리기)을 나눠 보여 줘요. 데이터는 ./data/ 에서 해마다 받아요.
import { useEffect, useMemo, useState } from 'react';
import { Market, loadYears, type Meta } from './engine/data';
import { Lab } from './lab/Lab';
import { TradeRoom } from './trade/TradeRoom';
import { DotOrb } from './ui/DotOrb';

type Tab = 'lab' | 'trade';
// 처음엔 최근 몇 해만 받아요(첫해는 지표 계산용, 시험은 그다음 해부터). 폰(좁은 화면)은 3년, PC는 4년.
const RECENT = typeof window !== 'undefined' && window.innerWidth < 700 ? 3 : 4;

export function App() {
  const [tab, setTab] = useState<Tab>(() => (location.hash === '#trade' ? 'trade' : 'lab'));
  const [meta, setMeta] = useState<Meta | null>(null);
  const [err, setErr] = useState('');
  const [loaded, setLoaded] = useState(0); // 바뀔 때마다 다시 그리기
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const market = useMemo(() => (meta ? new Market(meta) : null), [meta]);

  useEffect(() => {
    fetch('./data/meta.json').then((r) => { if (!r.ok) throw new Error(`데이터를 못 받았어요 (${r.status})`); return r.json(); }).then(setMeta).catch((e) => setErr(String(e.message ?? e)));
  }, []);
  const load = async (years: number[]) => {
    if (!market) return;
    try {
      await loadYears(market, years, async (f) => { const r = await fetch(`./data/${f}`); if (!r.ok) throw new Error(`${f} ${r.status}`); return await r.arrayBuffer(); }, (d, n) => setProgress([d, n]));
      setLoaded((x) => x + 1);
    } catch (e) { setErr(`데이터를 못 받았어요: ${String((e as Error).message ?? e)}`); }
  };
  useEffect(() => { if (market) load(market.meta.chunks.map((c) => c.year).slice(-RECENT)); }, [market]);
  useEffect(() => { location.hash = tab === 'trade' ? '#trade' : ''; }, [tab]);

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
      {!ready && !err && (
        <div className="loading">
          <DotOrb state="searching" className="orb-md" />
          <p>과거 장 데이터 받는 중{progress[1] ? ` ${progress[0]}/${progress[1]}` : ''}</p>
          <p className="hint">전 종목 {RECENT}년치(약 {market ? market.mb(market.meta.chunks.map((c) => c.year).slice(-RECENT)).toFixed(0) : '-'}MB)라 처음엔 조금 걸려요.</p>
        </div>
      )}
      {ready && market && (tab === 'lab'
        ? <Lab key={loaded} m={market} allYears={allYears} onLoad={load} onSend={() => setTab('trade')} />
        : <TradeRoom key={loaded} m={market} onOpenLab={() => setTab('lab')} />)}
      <footer className="foot">
        과거 데이터로 돌린 결과예요. 앞으로도 같다는 보장은 없어요. 데이터 {market ? `${market.date(market.meta.partial ? market.T - 2 : market.T - 1)} 장 마감까지` : ''}{market?.meta.extraAsOf ? ` · 업종·시총·관리종목 ${market.meta.extraAsOf} 목록` : ''} · <a href="./third-party-notices.txt">함께 쓴 코드·글꼴</a>
      </footer>
    </div>
  );
}
