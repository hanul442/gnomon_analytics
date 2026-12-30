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
  await page.getByText('9일 평균 수익').first().waitFor({ timeout: 180000 });
  await page.screenshot({ path: join(out, `${tag}-4-builder.png`), fullPage: tag === 'pc' });
  await page.getByRole('button', { name: '+ 신호 추가' }).click();
  await page.getByRole('button', { name: '+ 양봉 잉태형' }).click();
  await page.waitForTimeout(400);
  await page.getByText('방금 바꾸기 전보다').waitFor({ timeout: 180000 });
  await page.getByRole('button', { name: '자세히 보기' }).click();
  await writeFile(join(out, `${tag}-batch.txt`), (await page.locator('table.brakes-t').innerText()) + '\n\n' + (await page.locator('table.bt:not(.brakes-t)').innerText()));
  await page.locator('section.live').screenshot({ path: join(out, `${tag}-5-live.png`) });
  await page.locator('section.builder').screenshot({ path: join(out, `${tag}-5-builder-after.png`) });
  await page.getByRole('button', { name: '지금 규칙(추세+외국인)' }).click();
  await page.getByRole('tab', { name: '거래실' }).click();
  await page.getByRole('button', { name: '시작' }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(out, `${tag}-6-trade.png`), fullPage: true });
  await page.close();
}
await browser.close();
await writeFile(join(out, 'errors.txt'), errors.join('\n') || '오류 없음');
console.log(errors.length ? errors.join('\n') : 'no console errors');
