// 랩실·거래실 화면을 폰 세로·사지방 PC 크기로 찍고, 콘솔 오류와 계산 시간을 모아요(GitHub Actions에서 돌려요).
//   node scripts/shots.mjs <주소> <저장 폴더>
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [url = 'http://127.0.0.1:4173/', out = 'shots'] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const errors = [], times = [];
const T = 240000;
for (const [tag, viewport, full] of [['phone360', { width: 360, height: 780 }, true], ['pc1366', { width: 1366, height: 768 }, true], ['pc1024', { width: 1024, height: 768 }, false]]) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: tag.startsWith('phone') ? 2 : 1 });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${tag}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${tag}: ${e.message}`));
  const t0 = Date.now();
  await page.goto(url);
  await page.getByRole('button', { name: '▶ 재생' }).waitFor({ timeout: T });
  const tReady = Date.now();
  await page.getByText('일 대회 평균 수익').first().waitFor({ timeout: T });
  times.push(`${tag}: 화면 ${((tReady - t0) / 1000).toFixed(1)}초, 성적 ${((Date.now() - t0) / 1000).toFixed(1)}초`);
  await page.screenshot({ path: join(out, `${tag}-1-start.png`) });
  if (!full) { await page.screenshot({ path: join(out, `${tag}-2-full.png`), fullPage: true }); await page.close(); continue; }
  await page.getByRole('button', { name: '하루 넘기기' }).click();
  await page.getByRole('button', { name: '하루 넘기기' }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, `${tag}-2-day2.png`), fullPage: true });
  await page.getByRole('button', { name: '끝까지' }).click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, `${tag}-3-end.png`), fullPage: true });
  // 블록 다 펼친 모습
  await page.getByRole('button', { name: '다 펼치기' }).click();
  await page.waitForTimeout(300);
  await page.locator('.builder').screenshot({ path: join(out, `${tag}-4-builder-open.png`) });
  // 진입 신호에 양봉 잉태형 더하기
  const t1 = Date.now();
  await page.locator('.blk', { hasText: '진입 신호' }).locator('.add-sel select').selectOption('harami');
  await page.getByText('방금 바꾸기 전보다').waitFor({ timeout: T });
  times.push(`${tag}: 신호 더한 뒤 다시 계산 ${((Date.now() - t1) / 1000).toFixed(1)}초`);
  await page.getByRole('button', { name: '자세히 보기' }).click();
  await writeFile(join(out, `${tag}-batch.txt`), (await page.locator('section.live .facts').innerText()) + '\n\n' + (await page.locator('table.brakes-t').innerText()) + '\n\n' + (await page.locator('table.bt:not(.brakes-t)').innerText()));
  await page.locator('section.live').screenshot({ path: join(out, `${tag}-5-live.png`) });
  // 전 종목 + 연속 운용
  await page.getByRole('button', { name: '지금 규칙으로 돌아가기' }).click();
  await page.locator('.blk', { hasText: '종목 범위' }).getByRole('button', { name: '전 종목' }).click();
  await page.getByRole('button', { name: '연속 운용' }).click();
  const t2 = Date.now();
  await page.getByText('기간 전체 수익').waitFor({ timeout: T });
  await page.waitForTimeout(500);
  times.push(`${tag}: 전 종목 연속 운용 ${((Date.now() - t2) / 1000).toFixed(1)}초`);
  await page.locator('section.live').screenshot({ path: join(out, `${tag}-6-continuous.png`) });
  await page.getByRole('button', { name: '다 접기' }).click();
  await page.getByRole('button', { name: '지금 규칙으로 돌아가기' }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, `${tag}-7-collapsed.png`), fullPage: true });
  await page.getByRole('tab', { name: '거래실' }).click();
  await page.getByRole('button', { name: '시작' }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(out, `${tag}-8-trade.png`), fullPage: true });
  await page.close();
}
await browser.close();
await writeFile(join(out, 'errors.txt'), errors.join('\n') || '오류 없음');
await writeFile(join(out, 'times.txt'), times.join('\n'));
console.log(times.join('\n'));
console.log(errors.length ? errors.join('\n') : 'no console errors');
