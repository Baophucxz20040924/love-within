// Ember Duel browser smoke test on a phone-sized viewport against a real local backend (loopback MongoDB, mock providers).
// Spawns backend (port 4000) and the Vite dev server (port 5173), registers a throwaway account, then plays through
// onboarding → daily claim → collection → decks → packs → a whole match. Screenshots land in %TEMP%\lw_cards_screens.
// Usage (from repo root):  node frontend/tests/cards/browser.mjs --local-mock-runtime
// Add --spin-only to run the random pack smoke test with a separate local database and a 599 Ember starter balance.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv[2] !== '--local-mock-runtime') throw new Error('Explicit --local-mock-runtime opt-in required');
const spinOnly = process.argv.includes('--spin-only');
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const require = createRequire(import.meta.url);
const tooling = process.env.LW_PW_HOME || path.join(os.tmpdir(), 'lw_pw');
const { chromium } = createRequire(path.join(tooling, 'package.json'))('playwright-core');
const executablePath = process.env.CHROME || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe');
const API = 'http://127.0.0.1:4000/api';
const UI = 'http://localhost:5173';
const shots = path.join(os.tmpdir(), 'lw_cards_screens');
await mkdir(shots, { recursive: true });

const children = [];
const spinRuntime = spinOnly ? {
  PORT: '4000', MONGODB_URI: `mongodb://127.0.0.1:27017/lw_spin_browser_${Date.now()}`,
  AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', STORAGE_PROVIDER: 'memory',
  PUSH_PROVIDER: 'mock', BANK_PROVIDER: 'mock', SCHEDULER_ENABLED: 'false', CORS_ORIGIN: UI,
  CARD_GAME_BROWSER_TEST_STARTER_EMBER: '599',
} : {};
function run(cmd, args, cwd) {
  const child = spawn(cmd, args, { cwd, env: { ...process.env, BROWSER: 'none', NODE_ENV: 'test', CARD_GAME_BROWSER_TEST_STARTER_EMBER: '1200', ...spinRuntime }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.logs = '';
  child.stdout.on('data', d => { child.logs += d; });
  child.stderr.on('data', d => { child.logs += d; });
  children.push(child);
  return child;
}
function stopAll() {
  for (const child of children) {
    try { if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/f', '/t']); else child.kill('SIGTERM'); } catch { /* gone */ }
  }
}
async function waitFor(url, label, ms = 90_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* not yet */ }
    if (Date.now() > deadline) throw new Error(`${label} did not start`);
    await new Promise(r => setTimeout(r, 500));
  }
}

async function testRandomPackSpin(page, tokens, shot, takeAllThenClose) {
  const cards = '/friends/cards';
  const api = async (route, body) => {
    const response = await fetch(`${API}${cards}${route}`, {
      method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${tokens.accessToken}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await response.json();
    assert(response.ok, `${route}: ${response.status} ${JSON.stringify(json.error)}`);
    return json.data;
  };
  const initial = await api('/state');
  const { player: onboarded } = await api('/onboard', { operationId: randomUUID(), expectedRevision: initial.revision });
  const catalog = await api('/catalog');
  assert.equal(onboarded.ember, 599);
  assert.equal(onboarded.daily.freeSpinUsed, false);
  assert.equal(catalog.randomPackPrice, 300);

  const packs = [...new Map([...catalog.packs, catalog.randomPack].map(pack => [pack.id, pack])).values()];

  let spinRequests = 0;
  let releaseResponse;
  let releaseCatalog;
  let catalogRequested;
  const catalogHold = new Promise(resolve => { releaseCatalog = resolve; });
  const catalogRefresh = new Promise(resolve => { catalogRequested = resolve; });
  const refreshedTagline = `${catalog.packs[0].tagline} · Đã cập nhật`;
  const refreshedPackVersion = `${catalog.packVersion}-browser-refresh`;
  const spinRoute = '**/packs/spin-random';
  await page.route('**/cards/catalog', async route => {
    if (spinRequests !== 1) return route.continue();
    catalogRequested();
    await catalogHold;
    const response = await route.fetch();
    const json = await response.json();
    json.data.packVersion = refreshedPackVersion;
    json.data.packs[0].tagline = refreshedTagline;
    await route.fulfill({ response, json });
  });
  await page.route(spinRoute, async route => {
    spinRequests++;
    if (releaseResponse) await releaseResponse.promise;
    if (spinRequests !== 1) return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    assert.equal(response.status(), 200);
    json.data.player.packVersion = refreshedPackVersion;
    await route.fulfill({ response, json });
  });
  await page.goto(`${UI}${cards}`);
  const entry = page.getByRole('link', { name: /Quay pack/ });
  const dialog = page.getByRole('dialog', { name: 'Quay pack ngẫu nhiên' });
  const stage = dialog.locator('.pack-spin__stage');
  const reel = stage.locator('.pack-spin__viewport');
  const track = reel.locator('.pack-spin__track');
  const packList = dialog.getByRole('list', { name: 'Các loại pack có thể nhận' });
  const free = dialog.getByRole('button', { name: /Quay miễn phí/ });
  const paid = dialog.getByRole('button', { name: /Quay pack.*300/ });
  const repeat = dialog.getByRole('button', { name: /Quay tiếp.*300/ });
  const close = dialog.getByRole('button', { name: 'Đóng', exact: true });
  const preview = async button => {
    await entry.click();
    await dialog.waitFor();
    await track.locator('.pack-spin__item').first().waitFor();
    const [reelBox, buttonBox, listBox] = await Promise.all([reel.boundingBox(), button.boundingBox(), packList.boundingBox()]);
    assert(reelBox && buttonBox && listBox, 'the preview shows the reel, spin button and pack descriptions');
    assert(reelBox.y + reelBox.height <= buttonBox.y, 'the reel is above the spin button');
    assert(buttonBox.y + buttonBox.height <= listBox.y, 'the spin button is above the pack descriptions');
    assert.doesNotMatch(await dialog.innerText(), /\d+(?:[.,]\d+)?%/, 'the random pack preview hides selection rates');
  };
  const waitForArtwork = () => page.waitForFunction(packCount => {
    const images = [...document.querySelectorAll('.pack-spin__item .pack-wrapper__art')];
    return images.length >= packCount && images.every(image =>
      image.complete && image.naturalWidth > 0 && image.naturalHeight > 0);
  }, packs.length, { timeout: 10_000 });
  await preview(free);
  await waitForArtwork();
  const previewText = await packList.innerText();
  for (const pack of packs) {
    assert(previewText.includes(pack.name), `preview lists ${pack.name}`);
    assert(previewText.includes(pack.tagline), `preview describes ${pack.name}`);
  }
  const wrappers = await dialog.locator('.pack-spin__item .pack-wrapper, .cards-random-lobby__packs .pack-wrapper').evaluateAll(elements =>
    elements.map(wrapper => {
      const art = wrapper.querySelector('img.pack-wrapper__art');
      const style = getComputedStyle(wrapper);
      return {
        reel: Boolean(wrapper.closest('.pack-spin__item')),
        name: wrapper.querySelector('.pack-wrapper__name').textContent,
        src: art.currentSrc,
        colors: ['--pack-a', '--pack-b'].map(property => style.getPropertyValue(property).trim()),
        golden: wrapper.classList.contains('pack-wrapper--golden'),
      };
    }));
  const artworkByPack = new Map();
  for (const pack of packs) {
    const name = pack.name.replace(/^Pack /, '');
    const matching = wrappers.filter(wrapper => wrapper.name === name);
    assert(matching.some(wrapper => wrapper.reel) && matching.some(wrapper => !wrapper.reel), `${pack.name} has a wrapper in the reel and catalog`);
    const { src } = matching[0];
    assert.match(src, /^data:image\/svg\+xml[;,]/, `${pack.name} can render without waiting on an artwork request`);
    const originalSvg = await readFile(path.join(root, 'frontend', 'public', 'card-art', `${pack.art}.svg`), 'utf8');
    const embeddedSvg = await (await fetch(src)).text();
    const withoutPaint = svg => svg.replace(/^\uFEFF/, '').replace(/\b(?:fill|stroke)=(["'])[\s\S]*?\1/g, '');
    assert.equal(withoutPaint(embeddedSvg), withoutPaint(originalSvg), `${pack.name} preserves the shape of its original artwork`);
    artworkByPack.set(pack.id, src);
    const expected = { name, src, colors: pack.colors, golden: pack.id === 'golden-legendary' };
    for (const { reel, ...wrapper } of matching) assert.deepEqual(wrapper, expected);
  }
  const assertStationary = async label => {
    const positions = await reel.evaluate(async viewport => {
      const positions = [];
      for (let frame = 0; frame < 8; frame++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        positions.push(viewport.scrollLeft);
      }
      return positions;
    });
    assert.equal(new Set(positions).size, 1, label);
  };
  await assertStationary('the preview reel stays still until the spin button is clicked');
  const assertLanded = async pack => {
    const selected = await stage.evaluate(container => {
      const viewport = container.querySelector('.pack-spin__viewport');
      const viewportBounds = viewport.getBoundingClientRect();
      const marker = container.querySelector('.pack-spin__selector').getBoundingClientRect();
      const center = marker.left + marker.width / 2;
      const wrapper = [...viewport.querySelectorAll('.pack-spin__item .pack-wrapper')].find(item => {
        const bounds = item.getBoundingClientRect();
        return bounds.left <= center && center < bounds.right;
      });
      if (!wrapper) return null;
      const wrapperBounds = wrapper.getBoundingClientRect();
      const art = wrapper.querySelector('img.pack-wrapper__art');
      const bounds = art.getBoundingClientRect();
      return {
        name: wrapper.querySelector('.pack-wrapper__name').textContent,
        src: art.currentSrc,
        visible: art.complete && art.naturalWidth > 0 && bounds.width > 0 && bounds.height > 0
          && bounds.left >= viewportBounds.left && bounds.right <= viewportBounds.right
          && bounds.top >= viewportBounds.top && bounds.bottom <= viewportBounds.bottom
          && getComputedStyle(art).visibility === 'visible' && Number(getComputedStyle(art).opacity) > 0,
        centerX: wrapperBounds.left + wrapperBounds.width / 2 - center,
        centerY: wrapperBounds.top + wrapperBounds.height / 2 - viewportBounds.top - viewportBounds.height / 2,
      };
    });
    assert(selected, 'the selector points to a pack wrapper');
    const { centerX, centerY, ...wrapper } = selected;
    assert.deepEqual(wrapper, { name: pack.name.replace(/^Pack /, ''), src: artworkByPack.get(pack.id), visible: true },
      'the selector lands on the server-awarded pack with its artwork visible');
    assert(Math.abs(centerX) <= 1 && Math.abs(centerY) <= 1, `the award is centered on both axes (x=${centerX}, y=${centerY})`);
  };
  assert(await free.isEnabled());
  await close.click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(spinRequests, 0, 'visiting and closing the preview do not request a spin');
  assert.equal((await api('/state')).ember, 599);

  const spin = async (button, price, resultText, skip = false) => {
    const responsePromise = page.waitForResponse(response => response.url().endsWith('/packs/spin-random') && response.request().method() === 'POST');
    await button.click();
    const response = await responsePromise;
    assert.equal(response.status(), 200);
    const { data } = await response.json();
    const pack = packs.find(item => item.id === data.result.packId);
    assert.equal(data.result.emberSpent, price);
    if (skip) await dialog.getByRole('button', { name: 'Bỏ qua hiệu ứng' }).click();
    const result = dialog.locator('.pack-spin__result');
    await result.waitFor({ timeout: 15_000 });
    assert((await result.innerText()).includes(pack.name));
    assert.match(await result.innerText(), resultText);
    await assertStationary(skip ? 'the reel stays stopped after skipping' : 'the reel stays stopped after landing');
    await assertLanded(pack);
    assert.equal((await api('/state')).packs[pack.id], data.result.owned);
    return data;
  };

  await preview(free);
  await waitForArtwork();
  await shot('spin-preview');
  const previewDialog = await dialog.elementHandle();
  const previewTrack = await track.elementHandle();
  const assertSameReel = async () => {
    assert(await dialog.evaluate((el, previous) => el === previous, previewDialog), 'the original dialog stays mounted');
    assert(await track.evaluate((el, previous) => el === previous, previewTrack), 'the original reel track stays mounted');
  };
  let unblock;
  const hold = new Promise(resolve => { unblock = resolve; });
  releaseResponse = { promise: hold };
  const request = page.waitForRequest(request => request.url().endsWith('/packs/spin-random') && request.method() === 'POST');
  const freeSpin = spin(free, 0, /Đã dùng lượt quay miễn phí hôm nay/);
  // Observe errors even if a held-request assertion fails before awaiting the spin.
  void freeSpin.catch(() => {});
  try {
    await request;
    await assertSameReel();
    const frames = await reel.evaluate(async viewport => {
      const images = [...viewport.querySelectorAll('.pack-spin__item .pack-wrapper__art')];
      const samples = [];
      let previous = viewport.scrollLeft;
      for (let frame = 0; frame < 60 && samples.length < 6; frame++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const position = viewport.scrollLeft;
        if (position === previous) continue;
        previous = position;
        const bounds = viewport.getBoundingClientRect();
        let fullyVisible = 0;
        const loaded = images.every(image => {
          const rect = image.getBoundingClientRect();
          const style = getComputedStyle(image);
          if (rect.left >= bounds.left && rect.right <= bounds.right
            && rect.top >= bounds.top && rect.bottom <= bounds.bottom) fullyVisible++;
          return image.complete && image.naturalWidth > 0 && image.naturalHeight > 0
            && rect.width > 0 && rect.height > 0 && style.visibility === 'visible' && Number(style.opacity) > 0;
        });
        samples.push({
          position,
          loaded,
          fullyVisible,
        });
      }
      return samples;
    });
    assert.equal(new Set(frames.map(frame => frame.position)).size, 6, 'the held request produces six distinct motion frames');
    assert(frames.every(frame => frame.loaded && frame.fullyVisible > 0), 'reel artwork stays loaded and visible during motion');
    await shot('spin-moving');
    assert.equal(await dialog.locator('.pack-spin__result').count(), 0);
    assert.equal((await api('/state')).daily.freeSpinUsed, false);
  } finally {
    unblock();
    releaseResponse = undefined;
  }
  let freeResult;
  try {
    await Promise.race([
      catalogRefresh,
      freeSpin.then(() => assert.fail('the updated player pack version should request a catalog refresh')),
    ]);
    await assertSameReel();
    freeResult = await freeSpin;
    assert.equal(await packList.getByText(refreshedTagline, { exact: true }).count(), 0);
    await assertSameReel();
  } finally {
    releaseCatalog();
  }
  await packList.getByText(refreshedTagline, { exact: true }).waitFor();
  await assertSameReel();
  assert.equal(freeResult.player.ember, 599);
  await assertStationary('the completed reel does not replay when the catalog refreshes');
  await assertLanded(packs.find(pack => pack.id === freeResult.result.packId));
  assert.equal((await api('/state')).ember, 599, 'the free spin does not charge Ember');
  assert.equal(spinRequests, 1, 'landing does not trigger another spin');
  assert.equal(await free.count(), 0, 'the free action is replaced by the paid repeat');
  assert(await repeat.isEnabled());
  await shot('spin-result');
  const paidSpin = await spin(repeat, 300, /Đã trừ 300 Ember/, true);
  const paidPack = packs.find(pack => pack.id === paidSpin.result.packId);
  const originalViewport = page.viewportSize();
  const resize = async width => {
    await page.setViewportSize({ ...originalViewport, width });
    // Let the browser lay out the new viewport and deliver its ResizeObserver notification.
    await reel.evaluate(async () => {
      for (let frame = 0; frame < 3; frame++) await new Promise(resolve => requestAnimationFrame(resolve));
    });
  };
  try {
    await resize(originalViewport.width > 620 ? 610 : 320);
    await assertStationary('the reel stays stopped after resizing');
    await assertLanded(paidPack);
  } finally {
    await resize(originalViewport.width);
  }
  await assertStationary('the reel stays stopped after restoring the viewport');
  await assertLanded(paidPack);
  await assertSameReel();
  assert.equal(paidSpin.player.ember, 299);
  assert.equal((await api('/state')).ember, 299, 'the repeat spin charges exactly 300 Ember');
  assert.equal(spinRequests, 2);
  assert(await repeat.isDisabled(), 'repeating again is disabled at 299 Ember');
  const openPromise = page.waitForResponse(response => response.url().endsWith('/packs/open') && response.request().method() === 'POST');
  await dialog.getByRole('button', { name: 'Mở pack vừa nhận' }).click();
  const opened = await openPromise;
  assert.equal(opened.status(), 200);
  const { data: { result: openedPack } } = await opened.json();
  assert.equal(openedPack.packId, paidSpin.result.packId);
  assert.equal(openedPack.remaining, paidSpin.result.owned - 1);
  await page.locator('.pack-stack').waitFor();
  await dialog.waitFor({ state: 'detached' });
  await takeAllThenClose();
  await preview(paid);
  assert(await paid.isDisabled(), 'a paid spin is disabled at 299 Ember');
  assert.equal(await free.count(), 0);
  assert.equal((await api('/state')).ember, 299);
}

let browser;
try {
  const backend = run(process.execPath, [require.resolve('tsx/cli', { paths: [path.join(root, 'backend')] }), 'src/server.ts'], path.join(root, 'backend'));
  const vite = run(process.execPath, [path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--port', '5173', '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend').catch(e => { throw new Error(`${e.message}\n${backend.logs.slice(-1500)}`); });
  await waitFor(UI, 'vite').catch(e => { throw new Error(`${e.message}\n${vite.logs.slice(-1500)}`); });

  const email = `cards-ui-${Date.now()}@test.local`;
  let r = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'CardsUi!2026pass', displayName: 'UI Tester' }) });
  const registered = await r.json();
  assert.equal(r.status, 201, JSON.stringify(registered));
  const tokens = registered.data;
  r = await fetch(`${API}/friends/join`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens.accessToken}` }, body: '{}' });
  assert(r.status < 300, `join ${r.status}`);

  browser = await chromium.launch({ executablePath, headless: process.env.LW_HEADED !== '1' });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'vi-VN',
    // Spin interception must happen before its request can reach the backend.
    serviceWorkers: spinOnly ? 'block' : 'allow',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: false });
  const inViewport = async (locator) => { const box = await locator.boundingBox(); return Boolean(box && box.y >= 0 && box.y + box.height <= 844); };
  // The pack sheet's header button reads "Lấy hết" while cards remain and turns into "Đóng"; a tap within 500 ms of
  // "Lấy hết" is treated as the second half of a double tap, so the test waits like a person would.
  const takeAllThenClose = async (afterReveal) => {
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Lấy hết' }).click();
    await page.locator('.pack-open__summary').waitFor();
    assert.equal(await dialog.getByRole('button', { name: 'Lấy hết' }).count(), 0, '"Lấy hết" turns into "Đóng"');
    if (afterReveal) await afterReveal(dialog);
    await page.waitForTimeout(600);
    await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
  };

  await page.goto(`${UI}/login`);
  await page.evaluate((t) => {
    localStorage.setItem('lw.sessionGeneration', JSON.stringify({ id: crypto.randomUUID(), tokens: t }));
    localStorage.setItem('lw.accessToken', t.accessToken);
    localStorage.setItem('lw.refreshToken', t.refreshToken);
    localStorage.setItem('lw.space', 'friends');
  }, tokens);
  if (spinOnly) {
    await testRandomPackSpin(page, tokens, shot, takeAllThenClose);
    assert.deepEqual(errors, []);
    console.log('Random pack browser smoke passed');
  } else {
    await testCardGame();
  }

  async function testCardGame() {
  await page.goto(`${UI}/friends/cards`);
  await page.getByRole('button', { name: 'Nhận bộ khởi đầu' }).waitFor({ timeout: 30_000 });
  await shot('01-onboarding');
  await page.getByRole('button', { name: 'Nhận bộ khởi đầu' }).click();
  // Onboarding lands on the pack page with two sealed starter packs in the inventory.
  await page.getByText('2 pack chưa mở').waitFor({ timeout: 30_000 });
  await shot('02-pack-inventory');
  await page.getByRole('button', { name: /Mở 1 pack · 5 lá/ }).first().click();
  await page.getByRole('dialog', { name: /Mở Pack/ }).waitFor();
  const stack = page.locator('.pack-stack');
  await stack.waitFor();
  assert.equal(await page.locator('.pack-stack__back').count(), 4, 'four sealed cards wait under the top card');
  await shot('02b-pack-stack');
  for (let i = 0; i < 5; i++) {
    await page.locator('.pack-stack:not(.is-flying)').waitFor();
    await stack.click();
    await page.waitForTimeout(450);
  }
  await page.locator('.pack-open__summary').waitFor();
  assert.equal(await page.locator('.pack-open__got').count(), 5, 'all five cards collected');
  await shot('02c-pack-summary');
  const openNext = page.getByRole('button', { name: /Mở pack tiếp/ });
  assert(await inViewport(openNext), '"Mở pack tiếp" stays pinned on screen without scrolling');
  await openNext.click();
  await page.locator('.pack-stack').waitFor();
  await takeAllThenClose();
  await page.getByText('Chưa có pack nào').waitFor();
  await page.goto(`${UI}/friends/cards`);
  await page.getByText('Ember', { exact: true }).first().waitFor();
  assert.equal(await page.locator('.ember-pill strong').first().textContent(), '1.200');
  await page.locator('.cards-pvp').waitFor();
  assert.match(await page.locator('.cards-pvp').innerText(), /Đấu với bạn bè/);
  await shot('03-hub');
  const tileTops = await page.locator('.cards-tile').evaluateAll(tiles => tiles.map(tile => Math.round(tile.getBoundingClientRect().top)));
  assert.equal(new Set(tileTops).size, 1, 'the four shortcuts share one row on a phone');
  await page.setViewportSize({ width: 375, height: 667 });
  await shot('03b-hub-small-phone');
  await page.setViewportSize({ width: 1024, height: 800 });
  await shot('03c-hub-wide');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /\+40/ }).click();
  await page.locator('.ember-pill strong').filter({ hasText: '1.240' }).first().waitFor();
  await page.locator('.cards-quests li.is-done').first().waitFor();

  await page.goto(`${UI}/friends/cards/collection`);
  await page.locator('.cards-grid li').first().waitFor();
  assert.equal(await page.locator('.cards-grid li').count(), 129);
  // Artwork actually resolves: every visible glyph has its SVG mask URL and the file is served.
  const artUrl = await page.locator('.cards-grid .card-art').first().evaluate(el => getComputedStyle(el).getPropertyValue('--card-icon'));
  assert.match(artUrl, /card-art\/[a-z0-9-]+\.svg/);
  const artRes = await page.request.get(UI + artUrl.match(/\/card-art\/[a-z0-9-]+\.svg/)[0]);
  assert.equal(artRes.status(), 200);
  await page.locator('.cards-theme--alley').first().click();
  assert.equal(await page.locator('.cards-grid li').count(), 27, 'theme filter');
  await page.locator('.cards-theme--alley').first().click();
  await shot('04-collection');
  await page.locator('.cards-grid li button').first().click();
  await page.getByRole('dialog').waitFor();
  await page.getByRole('heading', { name: 'Ép thẻ' }).waitFor();
  await shot('05-card-detail');
  await page.getByRole('dialog').getByRole('button', { name: 'Đóng', exact: true }).click();

  for (const [name, label, help] of [
    ['Thợ săn đêm', 'Xông', /đánh ngay lượt vào sân.*chọn tướng/],
    ['Lính đánh thuê', 'Lao', /cả hai hàng từ lượt sau/],
    ['Bóng ma bến tàu', 'Hút máu', /70% sát thương thực tế/],
    ['Rắn hẻm', 'Độc', /cộng dồn gây 5 sát thương đầu lượt/],
    ['Cánh buồm rách', 'Lao', /cả hai hàng từ lượt sau/],
    ['Đèn lồng hộ thân', 'Khiên', /Chặn toàn bộ sát thương/],
  ]) {
    const card = page.locator('.cards-grid').getByRole('button', { name: new RegExp(`^${name},`) });
    assert.match(await card.getAttribute('aria-label'), help, `${name} announces its keyword rule`);
    await card.click();
    const detail = page.getByRole('dialog');
    const rule = detail.locator('.card-detail__keywords li').filter({ has: page.getByText(label, { exact: true }) });
    assert.match(await rule.innerText(), help);
    assert.doesNotMatch(await detail.locator('.cardface__text').innerText(), help, 'keyword help appears once in the visual detail sheet');
    await detail.getByRole('button', { name: 'Đóng', exact: true }).click();
  }

  await page.goto(`${UI}/friends/cards/decks`);
  await page.getByText('Bộ khởi đầu').waitFor();
  await page.getByText('Sẵn sàng').first().waitFor();
  await shot('06-decks');
  await page.getByRole('button', { name: 'Bộ mới' }).click();
  // Tap a card to add it, tap the tray row to remove it, then autofill.
  await page.locator('.deck-grid li .cardface').first().click();
  await page.locator('.deck-tray__count strong').filter({ hasText: '1' }).waitFor();
  await page.locator('.deck-entries__row').first().click();
  await page.locator('.deck-tray__count strong').filter({ hasText: '0' }).waitFor();
  await page.getByRole('button', { name: 'Tự điền cho đủ' }).click();
  await page.locator('.deck-tray__count strong').filter({ hasText: '20' }).waitFor();
  await page.getByText('Đủ 20 lá').waitFor();
  await shot('07-deck-builder');
  await page.getByRole('button', { name: 'Lưu', exact: true }).click();
  await page.getByText('Đã lưu bộ bài. Sẵn sàng đấu.').waitFor();

  await page.goto(`${UI}/friends/cards/packs`);
  await page.locator('.pack-shop__item').first().getByRole('button', { name: /Mua & mở 1 pack/ }).click();
  await page.locator('.ember-pill strong').filter({ hasText: '1.140' }).first().waitFor();
  await page.locator('.pack-stack').waitFor();
  assert.match(await page.locator('.pack-open__panel').innerText(), /Pack/i);
  await takeAllThenClose(async () => assert(await page.locator('.pack-open__card-name').count() >= 5, 'batch reveal list shows card names'));
  await page.locator('.pack-shop__item').first().getByRole('button', { name: /Mua & mở 10 pack/ }).click();
  await page.locator('.pack-open__panel').waitFor();
  const headAction = page.locator('.pack-open__head-action');
  assert(await inViewport(headAction), '"Lấy hết" is on screen as soon as the 10-pack sheet opens');
  await takeAllThenClose(async () => {
    assert.match(await page.locator('.pack-open__panel').innerText(), /Đã mở 10 pack · 50 lá/);
    assert.equal(await page.locator('.pack-open__got').count(), 50);
    await shot('08c-pack-batch-top');
    await page.locator('.pack-open__panel').evaluate(el => el.scrollTo({ top: el.scrollHeight }));
    await page.waitForTimeout(150);
    assert(await inViewport(headAction), '"Đóng" stays reachable at the bottom of a 50-card list');
    await shot('08d-pack-batch-bottom');
  });
  await page.goto(`${UI}/friends/cards/decks`); await page.getByText('Bộ khởi đầu').waitFor();
  await page.getByRole('link', { name: 'Sửa' }).first().click();
  await page.getByRole('button', { name: /Đội hình/ }).waitFor();
  await page.locator('input[aria-label="Tên đội hình"]').fill('Cân bằng UI');
  await page.getByRole('button', { name: 'Lưu', exact: true }).click();
  await page.getByText('Đã lưu bộ bài. Sẵn sàng đấu.').waitFor();
  await page.goto(`${UI}/friends/cards`);
  await page.locator('.match-formation__preset').nth(1).click();
  await page.locator('.match-formation__preset').nth(1).getAttribute('aria-pressed').then(value => assert.equal(value, 'true'));
  await page.getByRole('button', { name: /Bắt đầu trận/ }).click();
  await page.locator('.battle').waitFor();
  assert.equal(await page.locator('.battle-lane--frontline').count(), 2);
  assert.equal(await page.locator('.battle-lane--backline').count(), 2);
  await page.locator('.battle-lane--frontline').first().waitFor();
  await page.locator('.battle-lane--backline').first().waitFor();
  await page.locator('.battle__lane-phase').waitFor();
  assert.match(await page.locator('.battle__lane-phase').innerText(), /Đội hình|Main Phase/);
  await shot('08b-formation-lanes');
  await page.getByRole('link', { name: 'Rời' }).click();
  await page.goto(`${UI}/friends/cards/upgrade`); await page.locator('.merge-bench').waitFor();

  // Merge bench ("ép thẻ"): main card + one +0 copy of the same card; the ladder lists +0…+10 for that card; no odds anywhere.
  await page.goto(`${UI}/friends/cards/upgrade`);
  await page.locator('.merge-bench').waitFor();
  await page.locator('.upgrade-table tbody tr').first().waitFor();
  const rows = page.locator('.upgrade-table tbody tr');
  assert.equal(await rows.count(), 11, 'ladder rows +0…+10');
  assert.match(await rows.first().innerText(), /\+0[\s\S]*Giữ \+0/);
  assert.match(await rows.nth(1).innerText(), /\+1[\s\S]*Rớt về \+0/);
  assert.match(await rows.nth(7).innerText(), /\+7[\s\S]*Giữ \+7 hoặc rớt về \+0…\+6/);
  assert.match(await rows.last().innerText(), /\+10[\s\S]*Tối đa/);
  for (const sel of ['.merge-bench', '.upgrade-table', '.upgrade-picker']) assert.doesNotMatch(await page.locator(sel).innerText(), /\d\s?%/, `no odds in ${sel}`);
  await shot('09-upgrade');
  const go = page.locator('.merge-go');
  const mainCaption = () => page.locator('.merge-slot').first().locator('figcaption strong').innerText();
  let upgraded = null;
  if (await go.count()) {
    const mainLevel = Number((await mainCaption()).match(/\+(\d)/)[1]);
    await go.click();
    await page.locator('.upgrade-ritual').waitFor({ timeout: 15_000 });
    assert.equal(await page.locator('.ritual-card').count(), 2, 'ritual starts with only the two cards');
    assert.equal(await page.locator('.ritual-commit').count(), 1, 'ritual exposes the commit action before merging');
    assert.equal(await page.locator('.ritual-status[role="status"]').count(), 0, 'ritual has no progress status before committing');
    await page.locator('.ritual-commit').click();
    await page.locator('.upgrade-ritual.is-merging').waitFor({ timeout: 5_000 });
    assert.equal(await page.locator('.upgrade-ritual[aria-busy="true"]').count(), 1, 'ritual marks itself busy while merging');
    assert.equal(await page.locator('.ritual-status[role="status"]').count(), 1, 'ritual exposes merge progress status');
    assert.match(await page.locator('.ritual-status[role="status"]').innerText(), /Đang cộng hưởng/);
    assert.equal(await page.locator('.ritual-commit').count(), 0, 'commit action leaves the DOM while merging');
    assert.equal(await page.locator('.ritual-back[disabled]').count(), 1, 'back navigation is disabled while merging');
    await page.locator('.upgrade-ritual.is-done').waitFor({ timeout: 15_000 });
    const text = await page.locator('.upgrade-ritual').innerText();
    assert.doesNotMatch(text, /\d\s?%/, 'the result never reveals the odds');
    assert.equal(await page.locator('.ritual-status[role="status"]').count(), 0, 'merge progress status clears after completion');
    assert.equal(await page.locator('.ritual-reveal-tag').count(), 1, 'completion renders the upgrade celebration tag');
    assert.equal(await page.locator('.ritual-reveal-tag').innerText(), 'UPGRADE COMPLETE');
    assert.equal(await page.locator('.ritual-spark').count(), 1, 'completion renders the celebration spark');
    assert.equal(await page.locator('.ritual-back').count(), 0, 'completion uses the scene itself for return');
    upgraded = await page.locator('.ritual-card--merged').count() === 1;
    await shot('09b-upgrade-result');
    await page.locator('.upgrade-ritual.is-done').click();
    await page.locator('.merge-bench').waitFor();
    if (upgraded) assert.match(await mainCaption(), new RegExp(`\\+${mainLevel + 1}`), 'the bench follows the main card to its new level');
    await shot('09c-upgrade-after');
  }
  // The PvP fixture covers event timing. Advance this match without replay delays.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${UI}/friends/cards`);
  await page.locator('.cards-battle').waitFor({ timeout: 30_000 });
  const resume = page.locator('.cards-battle a.btn').first();
  if (await resume.count()) await resume.click(); else await page.locator('.cards-battle button.btn-primary').click();
  await page.locator('.battle').waitFor();
  await page.locator('.battle__hand .cardface').first().waitFor();
  await shot('09-battle-start');
  let turns = 0, ended = false, screenshotTaken = false, positionShot = false, sellSeen = false, summonSlotSeen = false, mainPhaseSeen = false, rulesSeen = false, enemyReadSeen = false;
  while (turns++ < 60) {
    if (await page.locator('.battle-end').count()) { ended = true; break; }
    await page.locator('.battle:not(.is-narrating)').waitFor({ timeout: 30_000 });
    await page.locator('.battle__end:not([disabled])').waitFor({ timeout: 30_000 }).catch(() => undefined);
    if (await page.locator('.battle-end').count()) { ended = true; break; }
    // Selling a board minion refunds half its mana cost.
    if (!sellSeen && !(await page.locator('.battle-end').count())) {
      const idle = page.locator('.battle-lane-wrap--player .minion').first();
      if (await idle.count()) {
        await idle.click();
        const sellButton = page.locator('.battle__sell').first();
        if (await sellButton.count() && await sellButton.isEnabled()) { await sellButton.click(); sellSeen = true; await page.locator('.battle:not([aria-busy="true"])').waitFor(); await shot('10c-battle-sell'); }
        else { const cancel = page.getByRole('button', { name: 'Hủy', exact: true }); if (await cancel.count()) await cancel.click(); }
      }
    }
    if (!mainPhaseSeen) {
      assert.equal(await page.locator('.battle__lane-phase strong').innerText(), 'Main Phase');
      mainPhaseSeen = true;
    }
    // One tap on an enemy minion shows what it does: no extra "Hiệu ứng" tap.
    if (!enemyReadSeen && await page.locator('.battle-lane-wrap--ai .minion').count()) {
      await page.locator('.battle-lane-wrap--ai .minion').first().click();
      const read = page.locator('.battle__selected--inspect .battle__rules');
      assert(await read.locator('p, li').first().isVisible(), 'an enemy minion shows its effects on the first tap');
      await shot('10d-battle-read-enemy');
      await page.locator('.battle__selected--inspect').getByRole('button', { name: 'Đóng', exact: true }).click();
      enemyReadSeen = true;
    }
    // Play every highlighted card, resolving targets by tapping the first glowing enemy.
    for (let guard = 0; guard < 8; guard++) {
      const card = page.locator('.battle__hand .cardface.is-highlight').first();
      if (!(await card.count())) break;
      await card.click();
      const rules = page.locator('.battle__rules');
      if (!rulesSeen && await rules.count()) {
        assert.equal(await rules.locator('summary').count(), 0, 'card effects need no extra "Hiệu ứng" tap');
        assert(await rules.locator('p, li').first().isVisible(), 'card effects are readable on mobile as soon as the card is tapped');
        assert(await page.locator('.battle__selected-info > strong').isVisible(), 'the card name remains visible next to its effects');
        rulesSeen = true;
      }
      const slotPicker = page.locator('.battle__slot-picker .battle__slot-buttons .chip').first();
      if (await slotPicker.count()) { summonSlotSeen = true; await slotPicker.click(); }
      const drop = page.getByRole('button', { name: /Triệu hồi vào ô đã chọn|Dùng phép|Úp bẫy/ });
      if (await drop.count()) await drop.click();
      else {
        const target = page.locator('.minion.is-targetable, .duel-hero.is-targetable .duel-hero__portrait').first();
        if (await target.count()) await target.click(); else { await page.getByRole('button', { name: 'Hủy' }).click(); break; }
      }
      await page.locator('.battle:not([aria-busy="true"])').waitFor();
      if (!screenshotTaken && await page.locator('.battle-lane-wrap--player .minion').count()) { screenshotTaken = true; await shot('10-battle-mid'); }
    }
    for (let guard = 0; guard < 6; guard++) {
      const attacker = page.locator('.battle-lane-wrap--player .minion.can-attack').first();
      if (!(await attacker.count()) || await page.locator('.battle-end').count()) break;
      await attacker.click();
      const target = page.locator('.duel-hero--ai.is-targetable .duel-hero__portrait, .battle-lane-wrap--ai .minion.is-targetable').first();
      if (await target.count()) { if (!positionShot) { positionShot = true; await shot('10b-battle-targeting'); } await target.click(); } else { await page.getByRole('button', { name: 'Hủy' }).click(); break; }
      await page.locator('.battle:not([aria-busy="true"])').waitFor();
    }
    if (await page.locator('.battle-end').count()) { ended = true; break; }
    const end = page.locator('.battle__end');
    if (await end.count() && await end.isEnabled()) await end.click();
    await page.locator('.battle:not([aria-busy="true"])').waitFor({ timeout: 60_000 });
  }
  assert(ended, 'the match ended within 60 turns');
  assert(mainPhaseSeen, 'Main Phase is visible');
  assert(sellSeen, 'Sell control is visible and usable');
  assert.equal(await page.getByRole('button', { name: /^(Move|Swap)/ }).count(), 0, 'Move and Swap controls are removed');
  assert(summonSlotSeen, 'summon slot picker is visible and usable');
  assert(rulesSeen, 'a selected card exposes its effects from the one-screen duel');
  await page.waitForTimeout(500); // let the overlay fade in before the screenshot
  await shot('11-battle-end');
  const outcome = await page.locator('#battle-end-title').textContent();
  await page.getByRole('button', { name: 'Về trang game' }).click();
  await page.getByRole('button', { name: /Bắt đầu trận/ }).waitFor();
  await shot('12-hub-after');
  const ember = await page.locator('.ember-pill strong').first().textContent();
  const fatal = errors.filter(e => !/favicon|sw\.js|manifest|ERR_CONNECTION|Failed to load resource/.test(e));
  console.log(JSON.stringify({ ok: true, outcome, ember, turns, upgraded, enemyRead: enemyReadSeen, screenshots: shots, consoleErrors: fatal }));
  assert.equal(fatal.length, 0, `console errors: ${fatal.join(' | ')}`);
  }
} finally {
  await browser?.close().catch(() => undefined);
  stopAll();
}
