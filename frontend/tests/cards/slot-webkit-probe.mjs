// Ember Slot on WebKit with the iPhone 14 Pro profile: taps Quay and records, every 100 ms, whether frames are
// painted (rAF ticks), how far the first strip has moved, the button state and the spin phase. Reproduces "tap does
// nothing until the app is backgrounded" on Safari-like engines. Diagnostic only.
// Usage (from repo root): node frontend/tests/cards/slot-webkit-probe.mjs --local-mock-runtime   (LW_PAGE=mist probes Sương Đen)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv[2] !== '--local-mock-runtime') throw new Error('Explicit --local-mock-runtime opt-in required');
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const require = createRequire(import.meta.url);
const tooling = process.env.LW_PW_WEBKIT_HOME || path.join(os.tmpdir(), 'lw_pw_webkit');
const { webkit, devices } = createRequire(path.join(tooling, 'package.json'))('playwright-core');
const { chromium } = createRequire(path.join(process.env.LW_PW_HOME || path.join(os.tmpdir(), 'lw_pw'), 'package.json'))('playwright-core');
const chromePath = process.env.CHROME || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe');
/** LW_ENGINE=chromium: same page at the same density, with Chromium's layer tree for layer count and memory. */
const useChromium = process.env.LW_ENGINE === 'chromium';
const API = 'http://127.0.0.1:4000/api';
const UI = 'http://localhost:5173';
const shots = path.join(os.tmpdir(), 'lw_slot_webkit');
await mkdir(shots, { recursive: true });

const children = [];
const runtime = {
  PORT: '4000', MONGODB_URI: `mongodb://127.0.0.1:27017/lw_slot_webkit_${Date.now()}`, NODE_ENV: 'test',
  AI_PROVIDER: 'mock', AI_CHAT_PROVIDER: 'mock', STORAGE_PROVIDER: 'memory', PUSH_PROVIDER: 'mock', BANK_PROVIDER: 'mock',
  SCHEDULER_ENABLED: 'false', CORS_ORIGIN: UI, CARD_GAME_BROWSER_TEST_STARTER_EMBER: '5000',
};
function run(cmd, args, cwd) {
  const child = spawn(cmd, args, { cwd, env: { ...process.env, BROWSER: 'none', ...runtime }, stdio: ['ignore', 'pipe', 'pipe'] });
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
async function waitFor(url, label, ms = 120_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* not yet */ }
    if (Date.now() > deadline) throw new Error(`${label} did not start`);
    await new Promise(r => setTimeout(r, 500));
  }
}

let browser;
try {
  const viteBin = path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js');
  if (process.env.LW_SLOT_PREVIEW === '1') {
    const build = run(process.execPath, [viteBin, 'build'], path.join(root, 'frontend'));
    await new Promise((resolve, reject) => build.on('exit', code => (code === 0 ? resolve() : reject(new Error(`vite build failed\n${build.logs.slice(-2000)}`)))));
  }
  run(process.execPath, [require.resolve('tsx/cli', { paths: [path.join(root, 'backend')] }), 'src/server.ts'], path.join(root, 'backend'));
  run(process.execPath, process.env.LW_SLOT_PREVIEW === '1' ? [viteBin, 'preview', '--port', '5173', '--strictPort'] : [viteBin, '--port', '5173', '--strictPort'], path.join(root, 'frontend'));
  await waitFor(`${API}/health`, 'backend');
  await waitFor(UI, 'vite');

  const email = `slot-webkit-${Date.now()}@test.local`;
  let r = await fetch(`${API}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'SlotWebkit!2026pass', displayName: 'iPhone' }) });
  const tokens = (await r.json()).data;
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${tokens.accessToken}` };
  await fetch(`${API}/friends/join`, { method: 'POST', headers, body: '{}' });
  const initial = await (await fetch(`${API}/friends/cards/state`, { headers })).json();
  await fetch(`${API}/friends/cards/onboard`, { method: 'POST', headers, body: JSON.stringify({ operationId: randomUUID(), expectedRevision: initial.data.revision }) });

  browser = useChromium ? await chromium.launch({ executablePath: chromePath, headless: true }) : await webkit.launch({ headless: process.env.LW_HEADED !== '1' });
  const dpr = Number(process.env.LW_DPR || devices['iPhone 14 Pro'].deviceScaleFactor);
  const { defaultBrowserType: _ignored, ...iphone } = devices['iPhone 14 Pro'];
  const context = await browser.newContext({ ...iphone, deviceScaleFactor: dpr, locale: 'vi-VN', serviceWorkers: 'block' });
  console.log('engine', useChromium ? 'chromium' : 'webkit', 'deviceScaleFactor', dpr);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
  await page.addInitScript(() => {
    window.__raf = 0;
    const tick = () => { window.__raf++; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    window.__ro = 0;
    const Native = window.ResizeObserver;
    window.ResizeObserver = class extends Native { constructor(callback) { super((entries, observer) => { window.__ro++; callback(entries, observer); }); } };
    window.__lag = 0;
    let last = performance.now();
    setInterval(() => { const now = performance.now(); window.__lag = Math.max(window.__lag, now - last - 50); last = now; }, 50);
  });
  await page.goto(`${UI}/login`);
  await page.evaluate(t => {
    localStorage.setItem('lw.sessionGeneration', JSON.stringify({ id: crypto.randomUUID(), tokens: t }));
    localStorage.setItem('lw.accessToken', t.accessToken);
    localStorage.setItem('lw.refreshToken', t.refreshToken);
    localStorage.setItem('lw.space', 'friends');
  }, tokens);
  await page.goto(`${UI}/friends/cards/slot/${process.env.LW_PAGE || 'forge'}`);
  await page.locator('.slot-spin').waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(shots, '00-idle.png') });
  const fps = async () => { const a = await page.evaluate(() => window.__raf); await page.waitForTimeout(1000); return (await page.evaluate(() => window.__raf)) - a; };
  if (useChromium) {
    // Composited layers and their backing memory (width x height x dpr^2 x 4 bytes), idle and mid-spin.
    const cdp = await context.newCDPSession(page);
    let layers = [];
    cdp.on('LayerTree.layerTreeDidChange', event => { if (event.layers) layers = event.layers; });
    await cdp.send('LayerTree.enable');
    const report = label => {
      const drawn = layers.filter(layer => layer.drawsContent);
      const bytes = drawn.reduce((sum, layer) => sum + layer.width * layer.height * dpr * dpr * 4, 0);
      const big = drawn.filter(layer => layer.width * layer.height * dpr * dpr * 4 > 4 * 1024 * 1024).length;
      console.log(`${label}: ${drawn.length} painted layers, ~${Math.round(bytes / 1048576)} MB backing, ${big} layers over 4 MB`);
      return drawn;
    };
    const describe = async drawn => {
      await cdp.send('DOM.enable').catch(() => {});
      const top = [...drawn].sort((a, b) => b.width * b.height - a.width * a.height).slice(0, 14);
      for (const layer of top) {
        let name = '(no node)';
        if (layer.backendNodeId) {
          const { node } = await cdp.send('DOM.describeNode', { backendNodeId: layer.backendNodeId }).catch(() => ({ node: null }));
          if (node) {
            const attrs = node.attributes ?? [];
            const cls = attrs[attrs.indexOf('class') + 1];
            name = `${node.nodeName.toLowerCase()}${attrs.includes('class') ? '.' + String(cls).split(' ').join('.') : ''}`;
          }
        }
        console.log(`  ${Math.round(layer.width)}x${Math.round(layer.height)} ~${(layer.width * layer.height * dpr * dpr * 4 / 1048576).toFixed(1)} MB ${name}`);
      }
      const byName = new Map();
      for (const layer of drawn) {
        if (!layer.backendNodeId) continue;
        const { node } = await cdp.send('DOM.describeNode', { backendNodeId: layer.backendNodeId }).catch(() => ({ node: null }));
        const attrs = node?.attributes ?? [];
        const key = attrs.includes('class') ? String(attrs[attrs.indexOf('class') + 1]).split(' ')[0] : node?.nodeName ?? '?';
        byName.set(key, (byName.get(key) ?? 0) + 1);
      }
      console.log('  layers by class:', [...byName.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(', '));
    };
    await page.waitForTimeout(1500);
    await describe(report('layers idle'));
    await page.locator('.slot-spin').tap();
    await page.waitForTimeout(600);
    await describe(report('layers mid-spin'));
    await page.waitForFunction(() => !document.querySelector('.slot-spin')?.classList.contains('is-busy'), null, { timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(800);
    report('layers after spin');
    throw Object.assign(new Error('layer report done'), { done: true });
  }
  if (process.env.LW_URLS) {
    // Compare other pages under the same engine and pixel density.
    for (const url of process.env.LW_URLS.split(',')) {
      await page.goto(`${UI}${url}`);
      await page.waitForTimeout(5000);
      console.log(`frames/s on ${url}:`, await fps(), await fps());
      await page.evaluate(() => { const d = document.createElement('div'); d.id = 'probe-spinner'; d.style.cssText = 'position:fixed;left:10px;top:200px;width:40px;height:40px;background:#f80;z-index:999'; d.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], { duration: 1000, iterations: Infinity }); document.body.append(d); });
      await page.waitForTimeout(500);
      console.log(`frames/s on ${url} + one small spinner:`, await fps(), await fps());
    }
    await page.goto(`${UI}/friends/cards/slot/${process.env.LW_PAGE || 'forge'}`);
    await page.locator('.slot-spin').waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1500);
  }
  const busy = async () => {
    const before = await page.evaluate(() => { window.__lag = 0; return { raf: window.__raf, ro: window.__ro, t: performance.now() }; });
    await page.waitForTimeout(1000);
    const after = await page.evaluate(() => ({ raf: window.__raf, ro: window.__ro, t: performance.now(), lag: window.__lag, animations: document.getAnimations().length }));
    return `frames ${after.raf - before.raf}, resizeObserver calls ${after.ro - before.ro}, worst timer lag ${Math.round(after.lag)} ms, running animations ${after.animations}`;
  };
  console.log('idle on slot:', await busy());
  if (process.env.LW_PAINT === '1') {
    // Keep exactly one tiny animation running, then remove one kind of paint at a time.
    await page.evaluate(() => document.getAnimations().forEach(a => { if (a.animationName !== 'slot-invite') a.pause(); }));
    const paints = {
      shadows: '.slot-page *,.slot-page *::before,.slot-page *::after{box-shadow:none!important;text-shadow:none!important}',
      gradients: '.slot-page *,.slot-page *::before,.slot-page *::after{background-image:none!important}',
      radius: '.slot-page *,.slot-page *::before,.slot-page *::after{border-radius:0!important}',
      filters: '.slot-page *{filter:none!important}',
      clip: '.slot-page *{overflow:visible!important}',
      svg: '.slot-page svg{display:none!important}',
      images: '.slot-page img{display:none!important}',
      canvas: '.slot-page canvas{display:none!important}',
      text: '.slot-plaque,.slot-bet__value,.slot-round small,.slot-spin__label,.slot-mult__value{visibility:hidden!important}',
      shell: '.app-shell,.page,body{background:#000!important}',
      clipround: '.slot-page *{overflow:visible!important;border-radius:0!important}',
      isolation: '.slot-page *{isolation:auto!important;contain:none!important}',
      clipiso: '.slot-page *{overflow:visible!important;border-radius:0!important;isolation:auto!important;contain:none!important}',
      allpaint: '.slot-page *,.slot-page *::before,.slot-page *::after{box-shadow:none!important;background-image:none!important;border-radius:0!important;filter:none!important;overflow:visible!important;isolation:auto!important;contain:none!important}.slot-page svg,.slot-page img,.slot-page canvas{display:none!important}',
      fixed: '.slot-page *{position:static!important}',
      willonly: '.slot-page *,.slot-page *::before,.slot-page *::after{will-change:auto!important}',
      cellwill: '.slot-cell,.slot-cell__glow{will-change:auto!important}',
      willpaint: '.slot-page *,.slot-page *::before,.slot-page *::after{will-change:auto!important;box-shadow:none!important;background-image:none!important;border-radius:0!important;filter:none!important;overflow:visible!important;isolation:auto!important;contain:none!important}.slot-page svg,.slot-page img,.slot-page canvas{display:none!important}',
    };
    for (const [name, rule] of Object.entries(paints)) {
      await page.evaluate(text => { let s = document.getElementById('probe-css'); if (!s) { s = document.createElement('style'); s.id = 'probe-css'; document.head.append(s); } s.textContent = text; }, rule);
      await page.waitForTimeout(300);
      console.log(`one animation, without ${name}:`, await fps(), await fps());
    }
    await page.evaluate(() => document.getElementById('probe-css')?.remove());
    await page.evaluate(() => document.getAnimations().forEach(a => a.play()));
  }
  if (process.env.LW_BY_ANIMATION === '1') {
    const names = await page.evaluate(() => [...new Set(document.getAnimations().map(a => a.animationName || a.id || 'waapi'))]);
    for (const name of names) {
      await page.evaluate(n => document.getAnimations().forEach(a => { if ((a.animationName || a.id || 'waapi') === n) a.pause(); }), name);
      await page.waitForTimeout(300);
      console.log(`idle frames/s with only ${name} paused:`, await fps(), await fps());
      await page.evaluate(n => document.getAnimations().forEach(a => { if ((a.animationName || a.id || 'waapi') === n) a.play(); }), name);
    }
    const all = await page.evaluate(() => document.getAnimations().map(a => `${a.animationName}@${a.effect?.target?.className?.baseVal ?? a.effect?.target?.className ?? '?'}`));
    console.log('running:', all.join(', '));
    // The other way round: everything paused except one kind.
    for (const name of names) {
      await page.evaluate(n => document.getAnimations().forEach(a => { if ((a.animationName || a.id || 'waapi') === n) a.play(); else a.pause(); }), name);
      await page.waitForTimeout(300);
      console.log(`idle frames/s with only ${name} running:`, await fps(), await fps());
    }
    await page.evaluate(() => document.getAnimations().forEach(a => a.pause()));
    await page.waitForTimeout(300);
    console.log('idle frames/s with every animation paused:', await fps(), await fps());
    await page.evaluate(() => document.getAnimations().forEach(a => a.play()));
  }
  console.log('idle frames/s on slot:', await fps());
  // Switch off one suspect at a time and measure again.
  const suspects = (process.env.LW_SUSPECTS || 'ash,scene,lamp,pit,glow,frame,cellfilter,will,contain,fx').split(',');
  const rules = {
    ash: '.slot-forge__ash{display:none!important}',
    scene: '.slot-scene{display:none!important}',
    lamp: '.slot-col__lamp{display:none!important}',
    pit: '.slot-col__pit{display:none!important}',
    glow: '.slot-cell__glow{display:none!important}',
    frame: '.slot-frame__flow{animation:none!important}',
    cellfilter: '.slot-cell__art,.slot-strip__item .slot-cell__art{filter:none!important}',
    will: '.slot-cell,.slot-strip,.slot-cell__glow{will-change:auto!important}',
    contain: '.slot-forge{contain:none!important}',
    fx: '.slot-fx{display:none!important}',
    forge: '.slot-forge{display:none!important}',
    mult: '.slot-mult{display:none!important}',
    controls: '.slot-controls,.slot-plaque{display:none!important}',
    sprite: '.slot-sprite{display:none!important}',
    slot: '.slot{display:none!important}',
    header: '.page-header{display:none!important}',
    shell: 'body *{animation:none!important;transition:none!important}',
    backdrop: '*{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}',
    flow: '.slot-frame__flow{display:none!important}',
    corners: '.slot-housing__corner{display:none!important}',
    frames: '.slot-cell__frame{display:none!important}',
    arts: '.slot-cell__art{display:none!important}',
    cells: '.slot-cell{display:none!important}',
    grid: '.slot-grid{display:none!important}',
    housingfx: '.slot-housing{box-shadow:none!important;background:#11162a!important}.slot-housing::before{display:none!important}',
    forgefx: '.slot-forge{box-shadow:none!important;border-radius:0!important;overflow:visible!important;isolation:auto!important}',
    skyline: '.slot-scene__skyline{display:none!important}',
    ground: '.slot-scene__ground{display:none!important}',
    moon: '.slot-scene__moon{display:none!important}',
    anims: '.slot *,.slot *::before,.slot *::after{animation:none!important}',
    filters: '.slot *{filter:none!important}',
    shadows: '.slot *{box-shadow:none!important;text-shadow:none!important}',
    layers: '.slot *{will-change:auto!important}',
    side: '.slot-side{display:none!important}',
    all3: '.slot *,.slot *::before,.slot *::after{animation:none!important;filter:none!important;will-change:auto!important}',
  };
  let css = '';
  for (const name of suspects) {
    css = process.env.LW_SINGLE === '1' ? (rules[name] ?? '') : css + (rules[name] ?? '');
    await page.evaluate(text => { let s = document.getElementById('probe-css'); if (!s) { s = document.createElement('style'); s.id = 'probe-css'; document.head.append(s); } s.textContent = text; }, css);
    await page.waitForTimeout(300);
    console.log(`idle frames/s without ${process.env.LW_SINGLE === '1' ? name : suspects.slice(0, suspects.indexOf(name) + 1).join('+')}:`, await fps(), await fps());
  }
  await page.evaluate(() => document.getElementById('probe-css')?.remove());

  const samples = [];
  const sample = label => page.evaluate(label => {
    const strip = document.querySelector('.slot-col[data-col="0"] .slot-strip');
    const cell = document.querySelector('.slot-col[data-col="0"] .slot-cell');
    const button = document.querySelector('.slot-spin');
    return {
      label, t: Math.round(performance.now()), raf: window.__raf,
      stripDisplay: strip ? getComputedStyle(strip).display : null,
      stripTransform: strip ? getComputedStyle(strip).transform : null,
      cellOpacity: cell ? getComputedStyle(cell).opacity : null,
      busy: button?.classList.contains('is-busy') ?? null,
      animations: document.getAnimations().length,
      spinning: document.querySelectorAll('.slot-col.is-spinning').length,
    };
  }, label);

  for (let spinIndex = 0; spinIndex < 3; spinIndex++) {
    samples.push(await sample(`before-${spinIndex}`));
    await page.locator('.slot-spin').tap();
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(100);
      samples.push(await sample(`spin${spinIndex}+${(i + 1) * 100}ms`));
      if (i === 4) await page.screenshot({ path: path.join(shots, `spin${spinIndex}-500ms.png`) });
    }
    await page.waitForFunction(() => !document.querySelector('.slot-spin')?.classList.contains('is-busy'), null, { timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(600);
  }
  await writeFile(path.join(shots, 'samples.json'), JSON.stringify(samples, null, 1));
  const framesDuring = samples.filter(s => s.label.startsWith('spin0+')).map(s => s.raf);
  const strips = samples.filter(s => s.label.startsWith('spin0+')).map(s => s.stripTransform);
  console.log('rAF during spin 0:', framesDuring.slice(0, 12).join(','));
  console.log('strip transforms during spin 0:', [...new Set(strips)].slice(0, 6).join(' | '));
  console.log('busy/spinning:', samples.filter(s => s.label.startsWith('spin0+')).slice(0, 12).map(s => `${s.busy ? 'B' : '-'}${s.spinning}`).join(' '));
  console.log('errors:', errors.length ? errors.join('\n') : 'none');
  assert(true);
} catch (error) {
  if (!error?.done) {
    console.error('WEBKIT PROBE FAILED:', error?.stack || error);
    process.exitCode = 1;
  }
} finally {
  await browser?.close().catch(() => {});
  stopAll();
}
