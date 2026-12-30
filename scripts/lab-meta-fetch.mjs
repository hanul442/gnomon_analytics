// Today's per-stock lists for the strategy lab: market, sector and listing date (KRX KIND), approximate shares
// outstanding (Naver market value / price) and administrative-issue designations with their start date (KIND).
// These are today's values, so using them for past days mixes in a little hindsight; the lab says so on screen.
//
//   node scripts/lab-meta-fetch.mjs [cacheDir]   → writes <cacheDir>/meta-extra.json (keeps the old file if a source fails)

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const CACHE = process.argv[2] ?? '.cache/eval';
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; gnomon-lab)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let old = {}; try { old = JSON.parse(await readFile(join(CACHE, 'meta-extra.json'), 'utf8')); } catch { /* none */ }
const out = { asOf: new Date().toISOString().slice(0, 10), market: {}, sector: {}, listed: {}, shares: {}, admin: {}, names: {}, nonStock: {} };

async function get(url, init = {}) {
  for (let k = 0; k < 3; k++) {
    try { const r = await fetch(url, { ...init, headers: { ...UA, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(30000) }); if (r.ok) return r; } catch { /* retry */ }
    await sleep(1500 * (k + 1));
  }
  throw new Error(`fetch failed ${url}`);
}
const euckr = async (r) => new TextDecoder('euc-kr').decode(await r.arrayBuffer());
const cells = (tr) => [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
const ymd = (s) => Number(String(s).replace(/[^0-9]/g, '').slice(0, 8)) || 0;

try {
  const html = await euckr(await get('https://kind.krx.co.kr/corpgeneral/corpList.do?method=download&searchType=13'));
  let n = 0;
  for (const tr of html.split(/<tr[^>]*>/).slice(1)) {
    const c = cells(tr); if (c.length < 6) continue;
    const code = c[2]; if (!/^[0-9A-Z]{6}$/.test(code)) continue;
    const mk = c[1].includes('유가') ? 'KOSPI' : c[1].includes('코스닥') ? 'KOSDAQ' : c[1].includes('코넥스') ? 'KONEX' : '';
    out.market[code] = mk; out.sector[code] = c[3]; out.listed[code] = ymd(c[5]); out.names[code] = c[0]; n++;
  }
  console.error('kind list', n);
} catch (e) { console.error('kind list failed', e.message); Object.assign(out, { market: old.market ?? {}, sector: old.sector ?? {}, listed: old.listed ?? {} }); }

try {
  const body = new URLSearchParams({ method: 'searchAdminIssueSub', currentPageSize: '3000', pageIndex: '1', orderMode: '1', orderStat: 'D', forward: 'adminissue_down' });
  const html = await euckr(await get('https://kind.krx.co.kr/investwarn/adminissue.do', { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }));
  let n = 0;
  for (const tr of html.split(/<tr[^>]*>/).slice(1)) { const c = cells(tr); if (c.length >= 3 && /^[0-9A-Z]{6}$/.test(c[1])) { out.admin[c[1]] = ymd(c[2]); n++; } }
  console.error('admin issues', n);
} catch (e) { console.error('admin list failed', e.message); out.admin = old.admin ?? {}; }

let shareCount = 0;
for (const mk of ['KOSPI', 'KOSDAQ']) {
  for (let page = 1; page <= 40; page++) {
    let d;
    try { d = await (await get(`https://m.stock.naver.com/api/stocks/marketValue/${mk}?page=${page}&pageSize=100`)).json(); } catch (e) { console.error('naver failed', mk, page, e.message); break; }
    for (const s of d.stocks ?? []) {
      // ETF·ETN 등은 종목이 아니라서 따로 적어 두고 랩실 범위에서 빼요
      if (s.stockEndType && s.stockEndType !== 'stock') { out.nonStock[s.itemCode] = s.stockEndType; continue; }
      const mv = Number(s.marketValueRaw), px = Number(s.closePriceRaw);
      if (mv > 0 && px > 0) { out.shares[s.itemCode] = Math.round(mv / px); shareCount++; }
    }
    if (!d.stocks?.length || page * 100 >= (d.totalCount ?? 0)) break;
    await sleep(250);
  }
}
console.error('shares', shareCount);
if (!shareCount) { out.shares = old.shares ?? {}; out.nonStock = old.nonStock ?? {}; }
console.error('non-stock (ETF/ETN …)', Object.keys(out.nonStock).length);
await writeFile(join(CACHE, 'meta-extra.json'), JSON.stringify(out));
