// Screenshot the Valorant room against the real local backend (Vite proxy to :4000) as a throwaway QA player:
// the LIVE tab, the upcoming tab, one match page and the bet slip.
//   node tests/esport/snapshot-real.mjs <email> <password> <outDir> [width]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const [email, password, outDir, widthArg] = process.argv.slice(2);
if (!email || !password || !outDir) throw new Error('usage: node tests/esport/snapshot-real.mjs <email> <password> <outDir> [width]');
mkdirSync(outDir, { recursive: true });
const width = Number(widthArg) || 390;
const tooling = process.env.LW_PW_HOME || path.join(os.tmpdir(), 'lw_sports_pw');
const { chromium } = createRequire(path.join(tooling, 'package.json'))('playwright-core');
const executablePath = process.env.CHROME || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe');

const login = await fetch('http://localhost:4000/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
if (!login.ok) throw new Error(`login failed: HTTP ${login.status}`);
const { data: tokens } = await login.json();

const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width, height: 844 }, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', isMobile: width < 500, hasTouch: width < 500, reducedMotion: 'reduce', serviceWorkers: 'block' });
await context.addInitScript(({ accessToken, refreshToken }) => {
  localStorage.setItem('lw.sessionGeneration', JSON.stringify({ id: 'qa-real', tokens: { accessToken, refreshToken } }));
  localStorage.setItem('lw.accessToken', accessToken); localStorage.setItem('lw.refreshToken', refreshToken); localStorage.setItem('lw.space', 'friends');
}, tokens);
const page = await context.newPage();
page.on('pageerror', error => console.log('pageerror', error.message));
const shot = name => page.screenshot({ path: path.join(outDir, `real-${width}-${name}.png`), fullPage: true });

await page.goto('http://127.0.0.1:5173/friends/sports/valorant', { waitUntil: 'load' });
await page.locator('.vlr-tabs').waitFor({ timeout: 20_000 });
await page.waitForTimeout(800);
await shot('1-live');
await page.getByRole('button', { name: /^Sắp diễn ra/ }).click();
await page.waitForTimeout(400);
await shot('2-upcoming');
const first = page.locator('.vlr-row .vlr-cell[data-col="w1"]').first();
if (await first.count()) { await first.click(); await page.waitForTimeout(400); await shot('3-slip'); await page.keyboard.press('Escape'); }
await page.getByRole('button', { name: /^LIVE/ }).click();
const more = page.locator('.vlr-row__more').first();
if (await more.count()) {
  await more.click();
  await page.locator('.vlr-detail').waitFor();
  await page.waitForTimeout(600);
  await shot('4-detail');
  console.log('detail:', (await page.locator('.vlr-detail').innerText()).replace(/\s+/g, ' ').slice(0, 400));
}
console.log('saved to', outDir);
await browser.close();
