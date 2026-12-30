// 랩실·거래실 Worker: 화면 파일은 그대로 내보내고, /api/* 만 받아요.
// 한서님이 직접 만든 전략을 Cloudflare KV(STORE)에 모아 모든 기기·거래실 자동 계좌가 같이 써요.
//
// 비밀번호를 다른 사람이 먼저 차지하지 못하게:
//   1) 사이트에서 비밀번호를 정하면 "후보"로만 남고(하루 뒤 사라짐), 확인 글자 6개를 보여 줘요.
//   2) 한서님이 그 6글자를 채팅으로 알려 주면, GitHub Actions(lab-store-activate)가 그 후보만 켜요.
//   남이 먼저 후보를 만들어도 확인 글자가 달라서 켜지지 않아요. 비밀번호 자체는 어디에도 그대로 남지 않아요(PBKDF2).
//
// KV 키: auth = {salt, hash} · pending:<확인 글자> = {salt, hash} · tok:<토큰> = 1 · strat = [{id, name, config, at}]
//        fail:<ip> = 실패 횟수(한 시간)

const J = (x, s = 200) => new Response(JSON.stringify(x), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const rand = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const ITER = 100000;

async function derive(pw, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: ITER }, key, 256);
  return hex(bits);
}
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const ip = (req) => req.headers.get('cf-connecting-ip') ?? 'x';

async function tooMany(env, req) { return Number((await env.STORE.get(`fail:${ip(req)}`)) ?? 0) >= 10; }
async function failed(env, req) { const k = `fail:${ip(req)}`; const n = Number((await env.STORE.get(k)) ?? 0) + 1; await env.STORE.put(k, String(n), { expirationTtl: 3600 }); }
async function authed(env, req) {
  const t = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  return /^[0-9a-f]{64}$/.test(t) && (await env.STORE.get(`tok:${t}`)) === '1';
}
const MAX = 200; // 전략 수 한도(무료 범위·화면 생각해서)
const clean = (s, n) => String(s ?? '').replace(/[<>\\]/g, '').trim().slice(0, n);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (!env.STORE) return J({ error: '저장 공간이 아직 없어요' }, 503);
    const path = url.pathname.slice(5), m = req.method;
    try {
      if (path === 'status' && m === 'GET') return J({ active: !!(await env.STORE.get('auth')) });
      if (path === 'strategies' && m === 'GET') return J(JSON.parse((await env.STORE.get('strat')) ?? '[]'));
      if (path === 'setup' && m === 'POST') {
        if (await env.STORE.get('auth')) return J({ error: '비밀번호가 이미 있어요' }, 409);
        if (await tooMany(env, req)) return J({ error: '잠시 뒤 다시 해 주세요' }, 429);
        const { password } = await req.json();
        if (typeof password !== 'string' || password.length < 8 || password.length > 200) return J({ error: '8자 이상으로 정해 주세요' }, 400);
        const salt = rand(16), hash = await derive(password, salt);
        const fp = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`fp:${hash}`))).slice(0, 6);
        await env.STORE.put(`pending:${fp}`, JSON.stringify({ salt, hash, at: Date.now() }), { expirationTtl: 86400 });
        await failed(env, req); // 후보 만들기도 한 시간 10번까지
        return J({ fp });
      }
      if (path === 'login' && m === 'POST') {
        if (await tooMany(env, req)) return J({ error: '잠시 뒤 다시 해 주세요' }, 429);
        const a = JSON.parse((await env.STORE.get('auth')) ?? 'null');
        if (!a) return J({ error: '아직 비밀번호가 켜지지 않았어요' }, 409);
        const { password } = await req.json();
        if (typeof password !== 'string' || !same(await derive(password, a.salt), a.hash)) { await failed(env, req); return J({ error: '비밀번호가 달라요' }, 401); }
        const t = rand(32);
        await env.STORE.put(`tok:${t}`, '1', { expirationTtl: 90 * 86400 });
        return J({ token: t });
      }
      if (path === 'strategies' && (m === 'POST' || m === 'DELETE')) {
        if (!(await authed(env, req))) return J({ error: '다시 로그인해 주세요' }, 401);
        const list = JSON.parse((await env.STORE.get('strat')) ?? '[]');
        const b = await req.json();
        if (m === 'DELETE') {
          const next = list.filter((s) => s.id !== b.id);
          await env.STORE.put('strat', JSON.stringify(next));
          return J(next);
        }
        const items = Array.isArray(b.items) ? b.items : [b];
        for (const it of items) {
          const name = clean(it.name, 60), cfg = it.config;
          if (!name || !cfg || typeof cfg !== 'object') continue;
          const body = JSON.stringify(cfg);
          if (body.length > 20000) continue;
          if (list.some((s) => JSON.stringify(s.config) === body)) continue; // 같은 전략은 한 번만
          if (list.length >= MAX) break;
          list.push({ id: rand(6), name, config: cfg, at: new Date().toISOString() });
        }
        await env.STORE.put('strat', JSON.stringify(list));
        return J(list);
      }
      if (path === 'logout' && m === 'POST') {
        const t = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
        if (/^[0-9a-f]{64}$/.test(t)) await env.STORE.delete(`tok:${t}`);
        return J({ ok: true });
      }
      return J({ error: '없는 주소예요' }, 404);
    } catch {
      return J({ error: '요청을 못 읽었어요' }, 400);
    }
  },
};
