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
// fold-out: 폴드 바깥 화면·펼쳐서 반 나눠 쓰기(좁음), fold-in: 펼친 안쪽(거의 정사각형)
for (const [tag, viewport, full] of [['phone360', { width: 360, height: 780 }, true], ['pc1366', { width: 1366, height: 768 }, true], ['pc1024', { width: 1024, height: 768 }, false], ['fold-out344', { width: 344, height: 820 }, 'panes'], ['fold-in700', { width: 700, height: 840 }, 'panes']]) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: tag.startsWith('phone') ? 2 : 1 });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${tag}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${tag}: ${e.message}`));
  const t0 = Date.now();
  const pane = async (l) => { const b = page.locator('.pane-bar button', { hasText: l }); if (await b.isVisible()) { await b.click(); await page.waitForTimeout(250); } };
  await page.goto(url);
  await page.getByRole('button', { name: '▶ 재생', includeHidden: true }).waitFor({ timeout: T, state: 'attached' });
  const tReady = Date.now();
  await page.getByText('일 대회 평균 수익').first().waitFor({ timeout: T, state: 'attached' });
  times.push(`${tag}: 화면 ${((tReady - t0) / 1000).toFixed(1)}초, 성적 ${((Date.now() - t0) / 1000).toFixed(1)}초`);
  await page.screenshot({ path: join(out, `${tag}-1-start.png`) });
  if (full === 'panes') {
    for (const [l, k] of [['만들기', 'make'], ['성적', 'score'], ['재생', 'play']]) { await pane(l); await page.waitForTimeout(500); await page.screenshot({ path: join(out, `${tag}-p-${k}.png`) }); }
    await page.getByRole('tab', { name: '거래실' }).click();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: join(out, `${tag}-p-trade.png`) });
    await pane('내 전략'); await page.waitForTimeout(800); await page.screenshot({ path: join(out, `${tag}-p-mine.png`) });
    await page.close(); continue;
  }
  // 자동 찾기 200개
  const au = page.locator('section.auto');
  await au.getByRole('button', { name: '200개' }).click();
  const ts0 = Date.now();
  await au.getByRole('button', { name: '찾기 시작' }).click();
  await au.getByRole('button', { name: '다시 찾기' }).waitFor({ timeout: 600000 });
  times.push(`${tag}: 자동 찾기 200개 ${((Date.now() - ts0) / 1000).toFixed(0)}초`);
  const first = au.locator('.found-h').first();
  if (await first.count()) await first.click();
  await au.screenshot({ path: join(out, `${tag}-1b-auto.png`) });
  if (!full) { await page.screenshot({ path: join(out, `${tag}-2-full.png`), fullPage: true }); await page.close(); continue; }
  await pane('재생');
  await page.getByRole('button', { name: '하루 넘기기' }).click();
  await page.getByRole('button', { name: '하루 넘기기' }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, `${tag}-2-day2.png`), fullPage: true });
  await page.getByRole('button', { name: '끝까지' }).click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, `${tag}-3-end.png`), fullPage: true });
  // 거래 하나 눌러 차트로 보기
  const tr = page.locator('.feed button.tr').first();
  if (await tr.count()) { await tr.click(); await page.waitForTimeout(300); await page.locator('.tchart').first().screenshot({ path: join(out, `${tag}-3b-trade-chart.png`) }); }
  // 전략 비교(지금 화면 + 지금 규칙 + 횡보 박스 + 눌림)
  const cmp = page.locator('section.compare');
  await cmp.getByRole('button', { name: '횡보 박스(40일 ±5%+60일선 위)' }).click();
  await cmp.getByRole('button', { name: '눌림(+10% 뒤 -3~8%, 양봉)' }).click();
  const tc = Date.now();
  await cmp.getByRole('button', { name: /개 비교하기/ }).click();
  await cmp.locator('table.cmp').waitFor({ timeout: T });
  times.push(`${tag}: 전략 4개 비교 ${((Date.now() - tc) / 1000).toFixed(1)}초`);
  await cmp.screenshot({ path: join(out, `${tag}-3c-compare.png`) });
  await writeFile(join(out, `${tag}-compare.txt`), await cmp.locator('table.cmp').innerText());
  // 손절 3~12% 범위로 돌리기
  const sw = page.locator('section.sweep');
  const ts = Date.now();
  await sw.getByRole('button', { name: /칸 돌리기/ }).click();
  await sw.locator('table.heat').waitFor({ timeout: T });
  times.push(`${tag}: 손절 10칸 ${((Date.now() - ts) / 1000).toFixed(1)}초`);
  await sw.screenshot({ path: join(out, `${tag}-3d-sweep.png`) });
  // 블록 다 펼친 모습
  // 질문 따라가기: 질문 1 → 끝까지 답하고 성적이 바뀌는지
  await pane('만들기');
  const wz = page.locator('.wizard');
  await wz.screenshot({ path: join(out, `${tag}-4a-ask-q1.png`) });
  const opt = (t) => wz.locator('.wz-opt', { hasText: t }).click();
  const next = () => wz.getByRole('button', { name: /다음|다 됐어요/ }).click();
  await opt('전 종목(하루 평균 10억 이상)'); await next();
  await next();
  await opt('120일선 위'); await wz.screenshot({ path: join(out, `${tag}-4b-ask-q3.png`) }); await next();
  await opt('오른 뒤 눌렸을 때'); await next();
  await next();
  const ta = Date.now();
  await wz.getByRole('button', { name: '-10%' }).click();
  await page.waitForTimeout(150);
  await page.waitForFunction(() => !document.body.innerText.includes('계산 중이에요'), null, { timeout: T });
  times.push(`${tag}: 질문 답한 뒤 다시 계산 ${((Date.now() - ta) / 1000).toFixed(1)}초`);
  await wz.screenshot({ path: join(out, `${tag}-4c-ask-sell.png`) });
  await opt('종목마다 알아서');
  await page.waitForTimeout(150);
  await page.waitForFunction(() => !document.body.innerText.includes('계산 중이에요'), null, { timeout: T });
  await wz.screenshot({ path: join(out, `${tag}-4c2-ask-sell-auto.png`) });
  await writeFile(join(out, `${tag}-auto.txt`), await page.locator('section.live').innerText());
  await next(); await next();
  await wz.locator('input.txtin').fill('질문 시험');
  await wz.getByRole('button', { name: '저장' }).click();
  await wz.locator('.ok-line').waitFor({ timeout: T });
  await page.screenshot({ path: join(out, `${tag}-4d-ask-done.png`), fullPage: true });
  await writeFile(join(out, `${tag}-ask.txt`), (await wz.locator('.cond-sum').innerText()) + '\n\n' + (await page.locator('section.live .facts').innerText()));
  await wz.getByRole('button', { name: '세부 숫자는 블록에서 고치기' }).click();
  await page.getByRole('button', { name: '지금 규칙으로 돌아가기' }).click();
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: '다 펼치기' }).click();
  await page.waitForTimeout(300);
  await page.locator('.builder').screenshot({ path: join(out, `${tag}-4-builder-open.png`) });
  // 진입 신호에 양봉 잉태형 더하기
  const t1 = Date.now();
  await page.locator('.blk', { hasText: '진입 신호' }).locator('.add-sel select').selectOption('harami');
  await page.getByText('방금 바꾸기 전보다').waitFor({ timeout: T, state: 'attached' });
  times.push(`${tag}: 신호 더한 뒤 다시 계산 ${((Date.now() - t1) / 1000).toFixed(1)}초`);
  await page.screenshot({ path: join(out, `${tag}-4e-make-mini.png`) });
  await pane('성적');
  await page.getByRole('button', { name: '자세히 보기' }).click();
  await writeFile(join(out, `${tag}-batch.txt`), (await page.locator('section.live .facts').innerText()) + '\n\n' + (await page.locator('table.brakes-t').innerText()) + '\n\n' + (await page.locator('section.live table.bt:not(.brakes-t)').innerText()));
  await page.locator('section.live').screenshot({ path: join(out, `${tag}-5-live.png`) });
  // 전 종목 + 연속 운용
  await pane('만들기');
  await page.getByRole('button', { name: '지금 규칙으로 돌아가기' }).click();
  await page.locator('.blk', { hasText: '종목 범위' }).getByRole('button', { name: '전 종목' }).click();
  await page.getByRole('button', { name: '연속 운용' }).click();
  const t2 = Date.now();
  await page.getByText('기간 전체 수익').waitFor({ timeout: T, state: 'attached' });
  await page.waitForTimeout(500);
  times.push(`${tag}: 전 종목 연속 운용 ${((Date.now() - t2) / 1000).toFixed(1)}초`);
  await pane('성적');
  await page.locator('section.live').screenshot({ path: join(out, `${tag}-6-continuous.png`) });
  await pane('만들기');
  await page.getByRole('button', { name: '다 접기' }).click();
  await page.getByRole('button', { name: '지금 규칙으로 돌아가기' }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, `${tag}-7-collapsed.png`), fullPage: true });
  await pane('찾기');
  for (const [tf, nm] of [['1h', '1시간봉'], ['5m', '5분봉']]) {
    await page.getByRole('button', { name: nm, exact: true }).click();
    await page.locator('.tf-note, .empty.pad').first().waitFor({ timeout: T });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: join(out, `${tag}-9-${tf}.png`) });
  }
  await page.getByRole('button', { name: '일봉', exact: true }).click();
  await page.getByRole('tab', { name: '거래실' }).click();
  await page.locator('section.book, .card h2').first().waitFor({ timeout: T });
  await page.screenshot({ path: join(out, `${tag}-8a-book.png`), fullPage: true });
  await pane('내 전략'); await page.waitForTimeout(800);
  await page.screenshot({ path: join(out, `${tag}-8b-mine.png`) });
  await pane('이 기기');
  await page.getByRole('button', { name: '+ 계좌 더하기' }).click();
  await page.locator('.add-acc select').selectOption({ label: '눌림(+10% 뒤 -3~8%, 양봉)' });
  await page.getByRole('button', { name: '계좌 만들기' }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(out, `${tag}-8-trade.png`), fullPage: true });
  await page.close();
}
await browser.close();
await writeFile(join(out, 'errors.txt'), errors.join('\n') || '오류 없음');
await writeFile(join(out, 'times.txt'), times.join('\n'));
console.log(times.join('\n'));
console.log(errors.length ? errors.join('\n') : 'no console errors');
