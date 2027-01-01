// 내 전략 저장 공간 API(사이트 /api/*). 토큰만 이 기기에 남기고 비밀번호는 남기지 않아요.
import type { Config } from '../engine/engine';

export const TOK = 'gnomon-lab:store-token';
export const api = async (path: string, init: RequestInit = {}) => {
  const t = localStorage.getItem(TOK);
  const r = await fetch(`./api/${path}`, { ...init, headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}), ...(init.headers ?? {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error ?? `${r.status}`), { status: r.status });
  return j;
};
/** 로그인한 기기면 랩실 '저장'도 여기로 같이 올려요. */
export async function uploadMine(items: { name: string; config: Config }[]) {
  if (!localStorage.getItem(TOK)) return false;
  try { await api('strategies', { method: 'POST', body: JSON.stringify({ items }) }); return true; } catch { return false; }
}

