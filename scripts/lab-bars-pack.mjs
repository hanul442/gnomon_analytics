// 쌓아 둔 1시간봉·5분봉(scripts/lab-bars.py)을 랩실 데이터 묶음으로 바꿔요(일봉과 같은 모양, 날짜 칸이 봉 시각).
//   node scripts/lab-bars-pack.mjs <쌓아 둔 폴더/간격> <일봉 캐시(.cache/eval)> <출력 폴더>
// 일봉 달력에 있는데 봉이 없는 날은 gaps 로 적어요(빠진 날 표시). 5분봉은 처음 받은 날을 splitAt 으로 적어,
// 그 뒤로 쌓인 날의 성적을 따로 볼 수 있게 해요.
import { readFile, readdir, writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';

const [store, daily = '.cache/eval', out] = process.argv.slice(2);
const files = (await readdir(store)).filter((f) => /^\d{8}\.json\.gz$/.test(f)).sort();
if (!files.length) { console.error('no bars in', store); process.exit(0); }
const per = new Map(); // sym -> rows
for (const f of files) {
  const by = JSON.parse(gunzipSync(await readFile(join(store, f))).toString());
  for (const [s, rows] of Object.entries(by)) { const l = per.get(s) ?? []; l.push(...rows); per.set(s, l); }
}
const tmp = join(out, '..', `.tmp-${Date.now()}`);
await mkdir(join(tmp, 'prices'), { recursive: true });
const ks = (per.get('^KS11') ?? []).sort((a, b) => a[0] - b[0]);
await writeFile(join(tmp, 'KOSPI.json'), JSON.stringify(ks));
for (const [s, rows] of per) if (s !== '^KS11') await writeFile(join(tmp, 'prices', `${s}.json`), JSON.stringify(rows.sort((a, b) => a[0] - b[0])));
for (const f of ['names.json', 'meta-extra.json']) { try { await writeFile(join(tmp, f), await readFile(join(daily, f))); } catch { /* none */ } }
await rm(out, { recursive: true, force: true });
execFileSync('node', ['scripts/lab-pack.mjs', tmp, out], { stdio: 'inherit' });
await rm(tmp, { recursive: true, force: true });
// 빠진 날, 처음 받은 날
const meta = JSON.parse(await readFile(join(out, 'meta.json'), 'utf8'));
const have = new Set(files.map((f) => Number(f.slice(0, 8))));
let dcal = []; try { dcal = JSON.parse(await readFile(join(daily, 'KOSPI.json'), 'utf8')).map((b) => b[0]); } catch { /* none */ }
const first = Math.min(...have), last = Math.max(...have);
meta.gaps = dcal.filter((d) => d >= first && d <= last && !have.has(d));
let info = {}; try { info = JSON.parse(await readFile(join(store, 'info.json'), 'utf8')); } catch { /* none */ }
meta.firstFetch = info.firstFetch ?? null; meta.days = have.size; meta.fromDay = first; meta.toDay = last;
await writeFile(join(out, 'meta.json'), JSON.stringify(meta));
console.error('bars', store, 'days', have.size, first, '~', last, 'gaps', meta.gaps.length, 'symbols', per.size - 1);
