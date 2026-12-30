// 랩실·거래실 화면을 폰 세로·PC 크기로 찍고, 콘솔 오류를 모아요(GitHub Actions에서 돌려요).
//   node scripts/shots.mjs <주소> <저장 폴더>
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [url = 'http://127.0.0.1:4173/', out = 'shots'] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const errors = [];
for (const [tag, viewport] of [['phone', { width: 412, height: 915 }], ['pc', { width: 1280, height: 900 }]]) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: tag === 'phone' ? 2 : 1 });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${tag}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${tag}: ${e.message}`));
  await page.goto(url);
  await page.getByRole('button', { name: '▶ 재생' }).waitFor({ timeout: 120000 });
  await page.screenshot({ path: join(out, `${tag}-1-start.png`) });
  await page.getByRole('button', { name: '하루 넘기기' }).click();
  await page.getByRole('button', { name: '하루 넘기기' }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, `${tag}-2-day2.png`), fullPage: true });
  await page.getByRole('button', { name: '끝까지' }).click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, `${tag}-3-end.png`), fullPage: true });
  await page.getByRole('button', { name: '조건 바꾸기' }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, `${tag}-4-conditions.png`) });
  await page.getByRole('button', { name: '이 조건으로 돌리기' }).click();
  await page.getByRole('button', { name: '돌리기', exact: true }).click();
  await page.getByText('내 조건 9일 평균').waitFor({ timeout: 180000 });
  const table = await page.locator('table.bt').innerText();
  await writeFile(join(out, `${tag}-batch.txt`), table);
  await page.locator('table.bt').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(out, `${tag}-5-batch.png`) });
  await page.getByRole('tab', { name: '거래실' }).click();
  await page.getByRole('button', { name: '시작' }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(out, `${tag}-6-trade.png`), fullPage: true });
  await page.close();
}
await browser.close();
await writeFile(join(out, 'errors.txt'), errors.join('\n') || '오류 없음');
console.log(errors.length ? errors.join('\n') : 'no console errors');
