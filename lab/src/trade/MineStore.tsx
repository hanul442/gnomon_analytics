// 내 전략 저장 공간(모든 기기 공통): 여기 올린 전략은 다음 장 마감 뒤 거래실 자동 계좌가 돼요.
// 비밀번호는 한서님이 이 화면에서 정하고, 확인 글자 6개를 채팅으로 알려 주면 켜져요(남이 먼저 못 차지하게).
import { useEffect, useState } from 'react';
import { upgrade, type Config } from '../engine/engine';
import { readSaved, same } from '../lab/Builder';
import { summary } from '../lab/describe';

import { api, TOK } from './store';
interface Item { id: string; name: string; config: Config; at: string }

export function MineStore({ onOpen }: { onOpen: (c: Config) => void }) {
  const [state, setState] = useState<'load' | 'none' | 'setup' | 'login' | 'in' | 'off'>('load');
  const [list, setList] = useState<Item[]>([]);
  const [pw, setPw] = useState(''), [pw2, setPw2] = useState('');
  const [fp, setFp] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const refresh = async () => {
    try {
      const s = await api('status');
      setList((await api('strategies') as Item[]).map((x) => ({ ...x, config: upgrade(x.config) })));
      setState(!s.active ? 'setup' : localStorage.getItem(TOK) ? 'in' : 'login');
    } catch (e) { setState((e as { status?: number }).status === 503 ? 'off' : 'none'); }
  };
  useEffect(() => { refresh(); }, []);
  const go = async (f: () => Promise<void>) => { setBusy(true); setMsg(''); try { await f(); } catch (e) { setMsg((e as Error).message); if ((e as { status?: number }).status === 401 && state === 'in') { localStorage.removeItem(TOK); setState('login'); } } setBusy(false); };

  const local = readSaved().filter((s) => !list.some((x) => same(x.config, s.config)));
  if (state === 'load') return null;
  if (state === 'none') return <section className="card mine"><h2>내 전략 <small className="tag">모든 기기</small></h2><p className="empty">저장 공간에 연결하지 못했어요. 잠시 뒤 다시 열어 주세요.</p><button type="button" className="ghost sm" onClick={refresh}>다시 시도</button></section>;
  return (
    <section className="card mine">
      <div className="row between">
        <h2>내 전략 <small className="tag">모든 기기</small></h2>
        {state === 'in' && <button type="button" className="link" onClick={() => go(async () => { await api('logout', { method: 'POST', body: '{}' }); localStorage.removeItem(TOK); setState('login'); })}>이 기기 로그아웃</button>}
      </div>
      <p className="hint">여기 올린 전략은 다음 장 마감 뒤(평일 16:40쯤) 위 자동 시험 계좌에 들어가고, 그날부터 기록이 쌓여요. 올린 뒤엔 전략이 고정돼요.</p>
      {state === 'off' && <p className="empty">저장 공간을 준비하는 중이에요.</p>}
      {state === 'setup' && (fp ? (
        <div className="mine-fp">
          <p>확인 글자 <b className="digit">{fp}</b></p>
          <p className="hint">이 6글자를 채팅으로 알려 주세요. 그러면 이 비밀번호를 켜요. 비밀번호는 채팅에 보내지 마세요. 하루 안에 켜지 않으면 사라져요.</p>
        </div>
      ) : (
        <form className="mine-form" onSubmit={(e) => { e.preventDefault(); if (pw.length < 8) { setMsg('8자 이상으로 정해 주세요'); return; } if (pw !== pw2) { setMsg('두 칸이 달라요'); return; } go(async () => { const r = await api('setup', { method: 'POST', body: JSON.stringify({ password: pw }) }); setFp(r.fp); setPw(''); setPw2(''); }); }}>
          <p>처음이에요. 이 기기에서 비밀번호를 정해 주세요(8자 이상).</p>
          <label>비밀번호<input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
          <label>한 번 더<input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>
          <button type="submit" className="primary" disabled={busy}>정하기</button>
        </form>
      ))}
      {state === 'login' && (
        <form className="mine-form" onSubmit={(e) => { e.preventDefault(); go(async () => { const r = await api('login', { method: 'POST', body: JSON.stringify({ password: pw }) }); localStorage.setItem(TOK, r.token); setPw(''); setState('in'); }); }}>
          <label>비밀번호<input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
          <button type="submit" className="primary" disabled={busy}>이 기기 로그인</button>
          <p className="hint">로그인하면 이 기기에서 전략을 올리고 뺄 수 있어요(90일 유지).</p>
        </form>
      )}
      {state === 'in' && local.length > 0 && (
        <div className="row mine-up">
          <span>이 기기에만 있는 전략 {local.length}개</span>
          <button type="button" className="primary" disabled={busy} onClick={() => go(async () => { const r = await api('strategies', { method: 'POST', body: JSON.stringify({ items: local }) }); setList(r.map((x: Item) => ({ ...x, config: upgrade(x.config) }))); })}>모두 올리기</button>
        </div>
      )}
      {msg && <p className="error">{msg}</p>}
      {list.length > 0 ? (
        <>
          <button type="button" className="ghost sm" onClick={() => setOpen(!open)}>{open ? '접기' : `올린 전략 ${list.length}개 보기`}</button>
          {open && (
            <ul className="mine-list">
              {list.map((x) => (
                <li key={x.id}>
                  <b>{x.name}</b> <small className="hint">{x.at.slice(0, 10)}</small>
                  <p className="hint">{summary(x.config)}</p>
                  <div className="row">
                    <button type="button" className="link" onClick={() => onOpen(x.config)}>랩실에서 열기</button>
                    {state === 'in' && <button type="button" className="link danger" disabled={busy} onClick={() => go(async () => { const r = await api('strategies', { method: 'DELETE', body: JSON.stringify({ id: x.id }) }); setList(r.map((y: Item) => ({ ...y, config: upgrade(y.config) }))); })}>빼기</button>}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {state === 'in' && <p className="hint">빼도 이미 시작한 거래실 계좌 기록은 남아요.</p>}
        </>
      ) : state === 'in' && !local.length ? <p className="empty">아직 올린 전략이 없어요. 랩실에서 만들고 저장하면 같이 올라가요.</p> : null}
    </section>
  );
}
