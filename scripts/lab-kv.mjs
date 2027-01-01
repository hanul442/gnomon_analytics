// 랩실 저장 공간(KV)을 찾고 없으면 만들어서, 배포용 wrangler.json을 써요. Actions에서만 돌려요.
//   node scripts/lab-kv.mjs <lab 폴더>   → <lab>/wrangler.json, 표준 출력 마지막 줄 = 공간 id
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const lab = process.argv[2] ?? 'lab';
const TITLE = 'gnomon-lab-store';
const w = (...a) => execFileSync('npx', ['--yes', 'wrangler@4', ...a], { cwd: lab, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
let id = null;
try {
  const out = w('kv', 'namespace', 'list');
  const list = JSON.parse(out.slice(out.indexOf('[')));
  id = list.find((n) => n.title === TITLE)?.id ?? null;
  if (!id) {
    const made = w('kv', 'namespace', 'create', TITLE);
    id = (made.match(/[0-9a-f]{32}/) ?? [])[0] ?? null;
    console.log(`made ${TITLE}`);
  }
} catch (e) { console.log('KV not available:', String(e.message ?? e).split('\n')[0]); }
const base = JSON.parse((await readFile(join(lab, 'wrangler.jsonc'), 'utf8')).split('\n').filter((l) => !l.trim().startsWith('//')).join('\n'));
if (id) base.kv_namespaces = [{ binding: 'STORE', id }];
await writeFile(join(lab, 'wrangler.json'), JSON.stringify(base, null, 2));
console.log(id ?? 'none');
