// 거래실 자동 기록: 전략마다 종이 계좌를 정해진 날부터 매일 굴려 저장소에 남겨요(어느 기기에서나 같은 기록).
// 지난 기록은 고정: 이미 적힌 날의 수익·거래는 다시 계산해도 바꾸지 않고, 새 날만 이어 붙여요.
//   node --experimental-strip-types scripts/ledger.ts <데이터 폴더> <기록 폴더>
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Market, loadYears, type Meta } from '../src/engine/data.ts';
import { PRESETS, run, upgrade, type Config } from '../src/engine/engine.ts';
import { planOf } from '../src/engine/plan.ts';

const [dir = 'public/data', book = '../data/lab'] = process.argv.slice(2);
const START = 20261230, CAPITAL = 10_000_000, MAX_AUTO = 30;
const meta: Meta = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'));
const m = new Market(meta);
const years = meta.chunks.map((c) => c.year).filter((y) => y >= 2024);
await loadYears(m, years, async (f) => { const b = await readFile(join(dir, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; });
const [, hi] = m.span(), today = meta.cal[hi];
const readJson = async <T>(f: string, d: T): Promise<T> => { try { return JSON.parse(await readFile(join(book, f), 'utf8')) as T; } catch { return d; } };

interface Acc { id: string; name: string; source: 'preset' | 'auto' | 'mine'; added: number; config: Config; capital: number; note?: string; night?: string }
const accs = await readJson<Acc[]>('accounts.json', []);
// 처음: 기본 5개(12월 30일 장 마감에 시작 → 다음 거래일 아침 첫 매매)
for (const id of ['current', 'trendAll', 'boxIn', 'pull', 'combo']) {
  if (accs.some((a) => a.id === `p-${id}`)) continue;
  const p = PRESETS.find((x) => x.id === id)!;
  accs.push({ id: `p-${id}`, name: p.label, source: 'preset', added: START, config: p.config, capital: CAPITAL, note: p.note });
}
// 자동으로 찾은 상위 전략: 운 선을 넘은 것만, 들어온 날 장 마감부터(지난 날로 거슬러 올리지 않아요)
const night = await readJson<{ built: string; luck: number; top: { c: Config; score: number; a: number; b: number }[] } | null>('search/latest.json', null);
if (night && !accs.some((a) => a.night === night.built)) { // 같은 밤 결과는 한 번만
  const have = new Set(accs.map((a) => JSON.stringify(a.config)));
  let k = accs.filter((a) => a.source === 'auto').length;
  // 운 선을 넘은 게 드물어서, 두 구간 모두 플러스인 상위(밤마다 최대 10개)도 실제 장에서 시험해요. 운 선 아래는 이름에 표시해요.
  let tonight = 0;
  for (const f of night.top) {
    if (k >= MAX_AUTO || tonight >= 10) break;
    if (!(f.score > 0) || have.has(JSON.stringify(f.c))) continue;
    tonight++;
    k++; have.add(JSON.stringify(f.c));
    accs.push({ id: `a-${today}-${k}`, name: `자동 찾기 #${k}${f.score > night.luck ? '' : ' (운 선 아래)'}`, source: 'auto', added: today, night: night.built, config: f.c, capital: CAPITAL, note: `${night.built.slice(0, 10)} 밤 찾기 · 2023 전 ${(f.a * 100).toFixed(2)}% · 2023~ ${(f.b * 100).toFixed(2)}%(9일 평균)` });
  }
}
// 한서님이 직접 만든 전략(사이트 저장 공간): 올린 날 장 마감부터, 들어올 때 전략을 고정해요.
// 시간봉·분봉 전략은 일봉 계좌로 못 굴려서 빼요(봉 자료엔 외국인 자료도 없어요).
const MAX_MINE = 100;
const mine = await readJson<{ id: string; name: string; config: Config & { window?: number }; at: string }[]>('mine.json', []);
if (Array.isArray(mine)) {
  const have = new Set(accs.map((a) => JSON.stringify(a.config)));
  for (const s of mine) {
    if (accs.filter((a) => a.source === 'mine').length >= MAX_MINE) break;
    const id = `m-${String(s.id).replace(/[^0-9a-f]/g, '').slice(0, 12)}`;
    if (!s?.config || accs.some((a) => a.id === id) || have.has(JSON.stringify(s.config))) continue;
    if ((s.config.window ?? 9) > 40) continue; // 시간봉·분봉용(63·72봉)은 일봉 계좌에 안 맞아요
    have.add(JSON.stringify(s.config));
    accs.push({ id, name: `내 전략: ${String(s.name).replace(/[<>\\]/g, '').slice(0, 40)}`, source: 'mine', added: today, config: upgrade(s.config), capital: CAPITAL, note: `${String(s.at).slice(0, 10)} 저장` });
  }
}
await mkdir(book, { recursive: true });
await writeFile(join(book, 'accounts.json'), JSON.stringify(accs, null, 1));

interface Rec { id: string; upto: number; days: [number, number, number][]; trades: unknown[]; holdings: unknown[]; plan: unknown[]; nextNote: string; fixedNote?: string }
const prev = await readJson<{ updated: number; recs: Rec[] }>('ledger.json', { updated: 0, recs: [] });
const recs: Rec[] = [];
const sym = (id: number) => m.sym(id), nm = (id: number) => m.name(id);
for (const a of accs) {
  const old = prev.recs.find((x) => x.id === a.id);
  const start = today <= a.added ? hi + 1 : m.indexOf(a.added + 1); // 시작일 다음 거래일 아침부터(아직 없으면 내일)
  const t0 = Date.now();
  const r = run(m, a.config, start, { window: Math.max(0, hi - start + 1), capital: a.capital, whole: true, record: true, liquidate: false, rolling: true });
  const k0 = m.KO[start] > 0 ? m.KO[start] : m.KC[start - 1];
  const days: [number, number, number][] = r.days.map((d) => [meta.cal[d.t], Math.round(d.equity), Math.round(a.capital * (m.KC[d.t] / k0))]);
  const trades = r.trades.map((t) => ({ d: meta.cal[t.t], side: t.side, sym: sym(t.id), name: nm(t.id), qty: t.qty, px: Math.round(t.px), pnl: t.pnl === undefined ? undefined : Math.round(t.pnl), ret: t.ret, why: t.why }));
  const upto = old?.upto ?? 0;
  const keepDays = old ? old.days.filter((d) => d[0] <= upto) : [];
  const keepTrades = old ? (old.trades as { d: number }[]).filter((t) => t.d <= upto) : [];
  const newDays = days.filter((d) => d[0] > upto), newTrades = trades.filter((t) => t.d > upto);
  const drift = old && old.days.length && days.find((d) => d[0] === old.days[old.days.length - 1][0]);
  const fixedNote = drift && Math.abs(drift[1] - old!.days[old!.days.length - 1][1]) > 1 ? '지난 기록은 고정했고, 새로 계산한 값과 조금 달라요(자료가 고쳐진 날이 있어요)' : old?.fixedNote;
  const plan = planOf(m, a.config, r, hi).map((p) => ({ ...p, sym: sym(p.id), name: nm(p.id), id: undefined }));
  const holdings = r.holdings.map((h) => { const cl = m.C_(h.id, hi); return { sym: sym(h.id), name: nm(h.id), qty: h.qty, px: Math.round(h.px), close: cl, ret: (h.qty * cl) / h.cost - 1, since: meta.cal[h.t] }; });
  const last = r.days[r.days.length - 1];
  recs.push({ id: a.id, upto: today, days: [...keepDays, ...newDays], trades: [...keepTrades, ...newTrades], holdings, plan, nextNote: last ? last.next.note : r.first.note, fixedNote });
  console.log(`${a.name}: ${r.days.length}일 · 거래 ${r.trades.length} · ${Date.now() - t0}ms`);
}
await writeFile(join(book, 'ledger.json'), JSON.stringify({ updated: today, start: START, recs }));
console.log(`기록 ${accs.length}개, ${today} 장 마감까지`);
