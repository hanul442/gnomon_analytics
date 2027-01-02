// 빠진 종목의 외국인·기관 일별 순매수(네이버, src/cli/evalFetch.ts의 flows와 같은 주소와 방식). 필요한 날짜 구간만 받아요.
import { readFile, writeFile } from 'node:fs/promises'; import { gzipSync } from 'node:zlib';
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; GnomonAnalytics/1.0; +https://hanul442.github.io/gnomon_analytics/)', Accept: 'application/json' };
const list = JSON.parse(await readFile('scripts/flow-stocks.json', 'utf8')), num = (s) => Number(String(s).replace(/[,+%]/g, '')) || 0, ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, ''), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = {}, stat = { calls: 0, bad: 0, empty: 0, blocked: 0 }; let k = 0, stop = false;
async function one([s, from, to]) {
  const m = new Map(); let biz = String(to);
  for (let p = 0; p < 60 && !stop; p++) {
    stat.calls++; const r = await fetch(`https://m.stock.naver.com/api/stock/${s}/trend?pageSize=60&bizdate=${biz}`, { headers: UA, signal: AbortSignal.timeout(20000) }).catch(() => null);
    if (!r || !r.ok) { stat.bad++; if (r && (r.status === 403 || r.status === 429)) { stat.blocked++; if (stat.blocked > 20) stop = true; } break; }
    const a = await r.json().catch(() => null); if (!Array.isArray(a) || !a.length) break;
    for (const x of a) m.set(+x.bizdate, [+x.bizdate, num(x.foreignerPureBuyQuant), num(x.organPureBuyQuant), num(x.accumulatedTradingVolume)]);
    const old = a.at(-1).bizdate; if (+old <= from || old === biz) break; const d = new Date(Date.UTC(+old.slice(0, 4), +old.slice(4, 6) - 1, +old.slice(6, 8)) - 86400000); biz = ymd(d); await sleep(60);
  }
  if (m.size) out[s] = [...m.values()].sort((a, b) => a[0] - b[0]); else stat.empty++;
}
await Promise.all(Array.from({ length: 5 }, async () => { while (k < list.length && !stop) { const x = list[k++]; await one(x); if (k % 100 === 0) console.log(k, JSON.stringify(stat)); } }));
await writeFile('flows-more.json.gz', gzipSync(JSON.stringify(out), { level: 9 })); await writeFile('summary-flows.json', JSON.stringify({ ...stat, asked: list.length, got: Object.keys(out).length, stop }));
