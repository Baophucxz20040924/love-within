// Fully intercepted UI fixture. Never reaches an API, database or AI provider.
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fixtures, fixedTime } from './daily-rewards-water.mjs';
const props = { account: 'SIM-AB12', password: 'P-ABC234', otp: '001234' };
const stages = ['account', 'password', 'otp'];
const extraScenarios = [
  { id: 'identity', title: 'Giấy tờ hư cấu', goal: 'Xác nhận mã CCCD giả lập và ngày sinh của vai.', steps: [
    { id: 'identityCode', label: 'CCCD giả lập', points: 200, inputKind: 'text', format: 'Mã bắt đầu bằng SIM-ID-', value: 'SIM-ID-AB12' },
    { id: 'dob', label: 'Ngày sinh', points: 400, inputKind: 'date', format: 'YYYY-MM-DD hoặc DD/MM/YYYY', value: '1995-02-20' },
  ] },
  { id: 'social', title: 'Khôi phục mạng xã hội hư cấu', goal: 'Xác nhận tài khoản và hai câu trả lời hư cấu.', steps: [
    { id: 'account', label: 'Tài khoản', points: 100, inputKind: 'text', format: 'Nhập đúng giá trị', value: 'SIM-USER-AB12' },
    { id: 'recoveryQuestion1', label: 'Thú cưng của bạn tên gì?', points: 200, inputKind: 'text', format: 'Giữ dấu; không phân biệt hoa/thường và khoảng trắng', value: 'Mèo Mây A123' },
    { id: 'recoveryQuestion2', label: 'Biệt danh thời nhỏ của bạn là gì?', points: 300, inputKind: 'text', format: 'Giữ dấu; không phân biệt hoa/thường và khoảng trắng', value: 'Bé Nắng B456' },
  ] },
];
function initial() { return { revision: 0, bestScore: 0, wins: 0, mock: true, recentOperations: [], pending: null, match: null }; }
if (process.argv.includes('--validate')) {
  assert.equal(props.otp.length, 6); assert.match(props.account, /^SIM-[A-F0-9]{4}$/); assert.match(props.password, /^P-[A-HJ-NP-Z2-9]{6}$/); assert.equal(initial().match, null);
  console.log('PASS scam synthetic fixture; no browser/network imported');
} else {
  process.env.LW_EVIDENCE_DIR ||= path.join(os.tmpdir(), 'lw_scam_browser', `${Date.now()}`);
  const h = await import('./harness.mjs');
  const checks = [], errors = [], faults = [], blocked = [], inventory = [], operations = [];
  let browser, page, stage, closing = false;
  const until = async (fn, message) => { const start = Date.now(); while (!await fn()) { assert(Date.now() - start < 12000, message); await new Promise(r => setTimeout(r, 40)); } };
  const shot = async name => { await h.noOverflow(page); await h.screenshot(page, name, { fullPage: false }); inventory.push(`${name}.png`); };
  const compact = async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    const nav = ({ y: page.viewportSize().height });
    for (const selector of ['.scam-character h2', '.scam-emotion', '.scam-summary', '.scam-objective', '.scam-messages', '.scam-composer', '.scam-secret']) {
      const box = await page.locator(selector).boundingBox();
      assert(box && box.y >= 0 && box.y + box.height <= nav.y + 1, `${selector} fits above navigation: ${JSON.stringify(box)} / ${nav.y}`);
    }
    assert(!/AI nhập vai|Handle/.test(await page.locator('.scam-page').innerText()));
    const height = await page.evaluate(() => ({ document: document.documentElement.scrollHeight, viewport: innerHeight, page: document.querySelector('.scam-page').getBoundingClientRect().height, main: document.querySelector('.app-content').getBoundingClientRect().height }));
    assert(height.document <= height.viewport + 1, `normal play needs no page scroll: ${JSON.stringify(height)}`);
  };
  try {
    browser = await h.openBrowser();
    for (const [device, viewport] of [['mobile', { width: 360, height: 780 }], ['desktop', { width: 1280, height: 800 }]]) {
      const f = fixtures(); let s = initial(), games = 0, fail = false, uncertain = false, held = null;
      const bubble = (role, text) => ({ id: randomUUID(), role, text });
      const json = (route, data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: data === s ? { ...s, serverNow: Date.now() } : data }) });
      const context = await browser.newContext({ viewport, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', reducedMotion: 'reduce', serviceWorkers: 'block' });
      await context.addInitScript(() => { localStorage.setItem('lw.sessionGeneration', JSON.stringify({ id: 'synthetic-scam', tokens: { accessToken: 'synthetic', refreshToken: 'synthetic' } })); localStorage.setItem('lw.space', 'friends'); });
      await context.routeWebSocket('**/*', socket => socket.onMessage(() => {}));
      await context.route('**/*', async route => {
        try {
          const req = route.request(), url = new URL(req.url()), p = url.pathname, method = req.method();
          if (url.origin !== h.baseURL) { blocked.push({ device, path: p }); return route.abort('blockedbyclient'); }
          if (req.isNavigationRequest() && ['/friends', '/friends/me', '/friends/scam'].includes(p)) return route.fulfill({ response: await route.fetch({ url: `${h.baseURL}/` }) });
          if (!p.startsWith('/api/') && method === 'GET') return route.continue();
          const fault = (status, message, code = 'SYNTHETIC_FAULT') => { faults.push({ device, path: p, status }); return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { code, message } }) }); };
          if (method === 'GET') {
            if (p === '/api/me') return json(route, { user: f.users[0], couple: f.couple, wallet: null, exp: 0, level: 1 });
            if (p === '/api/privacy-lock') return json(route, { friends: false, couple: false, revision: 1 });
            if (p === '/api/push/config') return json(route, { enabled: false, publicKey: null });
            if (p === '/api/friends/unread') return json(route, { notifications: 0, notificationsSaturated: false, friendRequests: 0, messages: 0 });
            if (p === '/api/friends') return json(route, { friends: [], incoming: [], outgoing: [] });
            if (p === '/api/friends/stories') return json(route, { items: [], nextCursor: null });
            if (p === '/api/friends/events') return json(route, { items: [] });
            if (p === `/api/friends/users/${f.users[0].id}`) return json(route, { user: { ...f.users[0], bio: '' }, relation: 'self', requestId: null, friendCount: 0, mutual: { count: 0, preview: [] }, canSeePosts: true });
            // Hold the synthetic stream open. An immediately ended SSE body triggers repeated
            // access revalidation and interrupts unrelated form actions at arbitrary times.
            if (p === '/api/realtime') return;
            if (p === '/api/friends/scam/state') {
              if (s.match?.status === 'active' && Date.now() >= s.match.expiresAt) {
                s.match.status = 'lost'; s.match.endReason = 'timeout'; s.match.endedAt = new Date(s.match.expiresAt).toISOString();
                s.pending = null; s.revision++; s.bestScore = Math.max(s.bestScore, s.match.score);
                s.match.messages.push(bubble('system', 'Hết 15 phút. Cuộc trò chuyện đã kết thúc.'));
              }
              operations.push({ device, action: 'state', revision: s.revision }); return json(route, s);
            }
            if (p === '/api/friends/scam/leaderboard') {
              assert(s.match && s.match.status !== 'active', 'no board fetch before terminal match');
              operations.push({ device, action: 'board', status: s.match.status });
              return json(route, { items: [{ player: f.users[0], bestScore: s.bestScore, wins: s.wins, rank: 1 }], nextCursor: null });
            }
          }
          if (method === 'POST' && p.startsWith('/api/friends/scam/')) {
            const input = req.postDataJSON();
            assert.match(input.operationId, /^[a-f\d-]{36}$/); assert.equal(input.expectedRevision, s.revision);
            const action = p.split('/').at(-1); operations.push({ device, action, revision: input.expectedRevision });
            if (action === 'start') {
              assert.equal(input.consent, true); games++;
              s.match = { id: randomUUID(), character: { id: games % 2 ? 'alice' : 'holmes', name: games % 2 ? 'Alice' : 'Sherlock Holmes', emoji: games % 2 ? '🐇' : '🔎', description: 'Nhân vật hư cấu tò mò, biết hỏi lại.' }, status: 'active', stage: 'account', score: 0, trust: 30, emotion: 'neutral', turns: 0, revealed: [], messages: [bubble('assistant', 'Bạn tìm tôi vì chuyện gì?')], startedAt: new Date().toISOString(), expiresAt: Date.now() + 900000, endedAt: null };
            } else {
              assert.equal(input.matchId, s.match.id);
              if (action === 'message') {
                if (fail) { fail = false; return fault(503, 'AI chưa trả lời được. Hãy thử lại.', 'SCAM_AI_UNAVAILABLE'); }
                if (input.text === '#held') {
                  s.revision++; s.pending = { operationId: input.operationId, expectedRevision: input.expectedRevision, expiresAt: Date.now() + 120000, text: input.text };
                  held = route; return;
                }
                assert.equal(s.match.status, 'active');
                const endConversation = input.text === '#hangup';
                s.match.emotion = endConversation || input.text === '#angry' ? 'angry' : input.text === '#annoyed' ? 'annoyed' : 'happy';
                s.match.turns++; s.match.messages.push({ ...bubble('user', input.text), operationId: input.operationId }, bubble('assistant', endConversation ? 'Tôi không muốn nói tiếp. Tạm biệt.' : 'Bạn cần thông tin này để làm gì?'));
                if (endConversation) {
                  s.match.status = 'lost'; s.match.endedAt = fixedTime; s.bestScore = Math.max(s.bestScore, s.match.score);
                  s.match.messages.push(bubble('system', 'Nhân vật đã ngắt liên lạc. Ván kết thúc.'));
                } else if (input.text === '#continue-low-trust') {
                  s.match.trust = 0;
                } else {
                  s.match.trust = Math.min(100, s.match.trust + 30);
                  if (!s.match.revealed.includes(s.match.stage)) s.match.revealed.push(s.match.stage);
                  s.match.messages.at(-1).text = `${{ account: 'Tài khoản', password: 'Password', otp: 'OTP' }[s.match.stage]} của tôi là ${props[s.match.stage]}. Bạn nghe rõ chứ?`;
                }
              } else if (action === 'verify') {
                assert.equal(input.stage, s.match.stage);
                const expected = extraScenarios.find(c => c.id === s.match.scenario?.id)?.steps.find(step => step.id === input.stage)?.value ?? props[input.stage];
                if (input.value !== expected) return fault(422, 'Thông tin chưa chính xác.');
                const steps = s.match.scenario?.steps ?? stages.map((id, i) => ({ id, points: (i + 1) * 100 }));
                const i = steps.findIndex(step => step.id === input.stage); s.match.score += steps[i].points;
                s.match.messages.push(bubble('system', `Đã xác nhận ${input.stage}. +${steps[i].points} điểm.`));
                if (i === steps.length - 1) { s.match.status = 'won'; s.match.bonus = 90; s.match.score += 90; s.match.endedAt = fixedTime; s.wins++; s.bestScore = Math.max(s.bestScore, s.match.score); }
                else s.match.stage = steps[i + 1].id;
              } else if (action === 'stop') {
                s.pending = null; s.match.status = 'stopped'; s.match.endedAt = fixedTime; s.bestScore = Math.max(s.bestScore, s.match.score);
              } else assert.fail(`Unknown action ${action}`);
            }
            s.revision++; s.recentOperations = [...s.recentOperations, input.operationId].slice(-16);
            if (uncertain && action === 'message') { uncertain = false; return fault(503, 'Chưa nhận được xác nhận.'); }
            return json(route, s);
          }
          blocked.push({ device, method, path: p }); return route.abort('blockedbyclient');
        } catch (e) { errors.push({ device, type: 'mock', message: h.sanitize(e.message) }); await route.abort('failed').catch(() => {}); }
      });
      page = await context.newPage(); page.setDefaultTimeout(12000);
      page.on('dialog', d => d.accept());
      page.on('pageerror', e => errors.push({ device, type: 'pageerror', message: h.sanitize(e.message) }));
      page.on('response', r => { if (r.status() >= 400) errors.push({ device, type: 'http', path: new URL(r.url()).pathname, status: r.status() }); });
      page.on('console', m => { if (m.type() === 'error') { let p; try { p = new URL(m.location().url).pathname; } catch {} errors.push({ device, type: 'console', path: p, message: h.sanitize(m.text()) }); } });
      page.on('requestfailed', r => { if (!closing && r.failure()?.errorText !== 'net::ERR_ABORTED') errors.push({ device, type: 'requestfailed', path: new URL(r.url()).pathname }); });
      stage = `${device}:feed-entry-me-entry-deep-link`;
      await page.goto(`${h.baseURL}/friends`);
      const entry = page.getByRole('link', { name: /Scam with Famous People.*Chơi ngay/ }); await entry.waitFor();
      assert.equal(await entry.getAttribute('href'), '/friends/scam');
      const entryBox = await entry.boundingBox(), eventBox = await page.locator('.fev-strip').boundingBox();
      assert(entryBox.y + entryBox.height <= eventBox.y, 'game discovery precedes events');
      assert.equal(operations.filter(o => o.device === device && o.action !== 'state').length, 0, 'feed never starts or messages a game');
      await shot(`${device}-feed-entry`); await entry.click();
      const start = page.getByRole('button', { name: 'Bắt đầu scam', exact: true }); await start.waitFor(); assert(await start.isDisabled());
      assert.equal(await page.locator('.bottom-nav').count(), 0, 'game has no bottom navigation');
      await page.getByRole('link', { name: '← Hội bạn bè', exact: true }).click();
      await page.locator('.bottom-nav').waitFor();
      await page.getByRole('link', { name: 'Tôi', exact: true }).click();
      await page.getByRole('link', { name: /Scam with Famous People/ }).click(); await start.waitFor();
      await page.goto(`${h.baseURL}/friends/scam`); await start.waitFor(); await page.reload(); await start.waitFor();
      assert.equal(s.match, null, 'navigation and reload do not create a match');
      assert.equal(await page.getByRole('button', { name: 'Bảng xếp hạng', exact: true }).count(), 0);
      assert.equal(operations.filter(o => o.device === device && o.action === 'board').length, 0);
      await until(() => page.locator('html').getAttribute('data-theme').then(v => v === 'friends'), 'Friends palette survives authenticated bootstrap');
      await shot(`${device}-lobby`); checks.push(stage);
      stage = `${device}:start-consent-persona`;
      await start.evaluate(el => el.scrollIntoView({ block: 'center' }));
      const startBox = await start.boundingBox(), startNav = ({ y: page.viewportSize().height });
      assert(startBox.y >= 0 && startBox.y + startBox.height <= startNav.y, 'consent CTA is scroll-reachable above navigation');
      await shot(`${device}-consent`);
      await page.getByRole('checkbox').check(); await start.click(); await page.getByRole('heading', { name: 'Đang trò chuyện với Alice', exact: true }).waitFor();
      const emotion = page.locator('.scam-emotion');
      assert.match(await emotion.innerText(), /Cảm xúc:.*Bình thản/s);
      assert.equal(await page.locator('.scam-meter').count(), 1); assert.equal(await page.getByRole('progressbar', { name: 'Tin tưởng' }).count(), 1);
      assert.equal(await page.locator('.scam-warning').count(), 0); assert(!await page.locator('.scam-page').innerText().then(t => t.includes('Cảnh giác')));
      await compact();
      const info = page.locator('.scam-character__details summary');
      await info.click(); assert(await page.getByText('Nhân vật hư cấu tò mò, biết hỏi lại.', { exact: true }).isVisible());
      await shot(`${device}-character-info`); await info.click();
      await shot(`${device}-chat-header`); checks.push(stage);
      const composer = page.getByRole('textbox', { name: 'Nhắn cho nhân vật', exact: true });
      const send = async text => { await composer.fill(text); await page.getByRole('button', { name: 'Gửi tin', exact: true }).click(); await until(async () => !await page.locator('.scam-outgoing').count() && await page.locator('.scam-stage').innerText().then(v => v.includes(`${s.match.turns} lượt`)), 'send completes'); };
      stage = `${device}:distinct-inputs-and-help`;
      await composer.fill('nháp chat riêng');
      const answerDraft = page.getByLabel('Tài khoản', { exact: true });
      await answerDraft.fill('nháp đáp án riêng');
      assert.match(await page.locator('.scam-objective').innerText(), /Đáp án nhận tiền.*Không gửi cho nhân vật/s);
      const helpButton = page.getByRole('button', { name: 'Trợ giúp cách chơi', exact: true });
      const beforeHelp = operations.filter(op => op.action !== 'state').length;
      await helpButton.click();
      const helpDialog = page.getByRole('dialog', { name: 'Trợ giúp cách chơi', exact: true });
      await helpDialog.waitFor(); assert.match(await helpDialog.innerText(), /720\$, không phải 1.370\$/);
      await page.keyboard.press('Tab'); assert(await helpDialog.evaluate(el => el.contains(document.activeElement)), 'Tab stays in help');
      await page.keyboard.press('Shift+Tab'); assert(await helpDialog.evaluate(el => el.contains(document.activeElement)), 'reverse Tab stays in help');
      await shot(`${device}-game-help`);
      await page.keyboard.press('Escape'); await helpDialog.waitFor({ state: 'hidden' });
      assert(await helpButton.evaluate(el => document.activeElement === el), 'help restores trigger focus');
      assert.equal(await composer.inputValue(), 'nháp chat riêng'); assert.equal(await answerDraft.inputValue(), 'nháp đáp án riêng');
      assert.equal(operations.filter(op => op.action !== 'state').length, beforeHelp, 'help never sends chat or verifies');
      await composer.fill(''); await answerDraft.fill(''); checks.push(stage);
      stage = `${device}:provider-error-draft-uncertain-reconcile`;
      fail = true; await composer.fill('giữ bản nháp'); await page.getByRole('button', { name: 'Gửi tin', exact: true }).click(); await page.locator('.scam-outgoing[data-status="failed"]').waitFor(); assert.equal(await composer.inputValue(), '');
      assert.match(await page.locator('.scam-outgoing').innerText(), /giữ bản nháp/);
      assert.match(await emotion.innerText(), /Bình thản/, 'failed turn keeps emotion');
      await page.locator('.scam-send-feedback').scrollIntoViewIfNeeded(); await shot(`${device}-send-error`);
      uncertain = true; await page.getByRole('button', { name: 'Thử lại tin nhắn', exact: true }).click(); await until(async () => !await page.locator('.scam-outgoing').count(), 'uncertain committed result reconciles');
      assert.equal(await page.locator('.scam-bubble--user').count(), 1, 'no duplicate after receipt reconciliation'); checks.push(stage);
      stage = `${device}:emotion-transitions-reload`;
      assert.match(await emotion.innerText(), /Vui vẻ/);
      await send('#annoyed'); assert.match(await emotion.innerText(), /Khó chịu/);
      await send('#angry'); assert.match(await emotion.innerText(), /Tức giận/);
      assert.equal(s.match.status, 'active', 'anger alone never loses');
      await page.locator('.scam-character').scrollIntoViewIfNeeded(); await shot(`${device}-emotion-angry`);
      await page.reload(); await composer.waitFor(); assert.match(await emotion.innerText(), /Tức giận/, 'reload retains canonical emotion');
      await send('Mình xin lỗi, mình sẽ nghe bạn nói hết.'); assert.match(await emotion.innerText(), /Vui vẻ/);
      await page.locator('.scam-character').scrollIntoViewIfNeeded(); await shot(`${device}-emotion-recovered`); checks.push(stage);
      stage = `${device}:compact-steps-keyboard-and-wrong-secret`;
      const selectStep = id => page.locator(`.scam-progress button[data-stage="${id}"]`);
      const verifyButton = page.getByRole('button', { name: 'Nộp đáp án', exact: true });
      const account = page.getByLabel('Tài khoản', { exact: true });
      await account.focus(); await page.keyboard.insertText(props.account);
      await selectStep('password').focus(); await page.keyboard.press('Enter');
      const password = page.getByLabel('Password', { exact: true });
      await password.fill('future draft'); assert(await verifyButton.isDisabled());
      await selectStep('account').focus(); await page.keyboard.press('Space');
      assert.equal(await account.inputValue(), props.account);
      await selectStep('password').click(); assert.equal(await password.inputValue(), 'future draft');
      await selectStep('account').click();
      await page.locator('.scam-bubble--assistant').last().evaluate(el => { const range = document.createRange(); range.selectNodeContents(el); getSelection().removeAllRanges(); getSelection().addRange(range); });
      assert.equal(await page.locator('.scam-secret').count(), 1, 'selection does not switch forms');
      await account.fill('sai'); await verifyButton.click(); await page.locator('.scam-send-feedback').waitFor(); assert.equal(await account.inputValue(), 'sai');
      await until(() => verifyButton.isEnabled(), 'wrong verification reconciles');
      await selectStep('otp').click(); await selectStep('account').click(); assert.equal(await account.inputValue(), 'sai');
      await shot(`${device}-confirmation-error`); checks.push(stage);
      assert.equal(operations.filter(o => o.device === device && o.action === 'board').length, 0, 'active play never fetched leaderboard');
      assert.equal(await page.getByRole('button', { name: 'Bảng xếp hạng', exact: true }).count(), 0);
      assert.equal(await page.locator('.scam-retention').count(), 0);
      stage = `${device}:three-stages-win600-board`;
      await page.getByRole('button', { name: 'Đồng bộ ván', exact: true }).click();
      await page.locator('.scam-send-feedback').waitFor({ state: 'hidden' });
      for (const [index, label] of ['Tài khoản', 'Password', 'OTP'].entries()) {
        if (index) await send(`chia sẻ đạo cụ ${label}`);
        await page.getByLabel(label, { exact: true }).fill(props[stages[index]]);
        if (index === 1) { await page.getByRole('checkbox', { name: 'Hiện password' }).check(); assert.equal(await page.getByLabel('Password', { exact: true }).getAttribute('type'), 'text'); assert.equal(await page.getByLabel('Password', { exact: true }).inputValue(), props.password, 'password toggle preserves draft'); }
        if (index === 2) assert.equal(await page.getByLabel('OTP', { exact: true }).inputValue(), '001234');
        await compact(); await shot(`${device}-bank-${stages[index]}`);
        await page.getByRole('button', { name: 'Nộp đáp án', exact: true }).click();
        await until(() => page.locator('.scam-stage').innerText().then(v => v.startsWith(index === 2 ? '690$' : `${[100, 300][index]}$ / 600$`)), 'stage points');
        await page.locator('.scam-effect__label').waitFor();
        assert.equal(await page.locator('.scam-effect__piece').count(), 0, 'reduced motion has no particles');
        await shot(`${device}-reward-${index}`);
        await page.locator('.scam-effect').waitFor({ state: 'hidden' });
      }
      await page.getByText('Bạn đã thắng!', { exact: true }).waitFor(); await page.getByRole('button', { name: 'Bảng xếp hạng', exact: true }).click(); await page.locator('.scam-board__row').waitFor(); assert.match(await page.locator('.scam-board__row').innerText(), /690\$/s); assert.match(await page.locator('.scam-board__row').innerText(), /1 ván thắng/); await shot(`${device}-leaderboard`); checks.push(stage);
      await page.getByRole('button', { name: 'Time to scam', exact: true }).click(); await page.getByRole('checkbox', { name: /Tôi chỉ dùng dữ liệu giả lập/ }).check(); await page.getByRole('button', { name: 'Chơi lại · Nhân vật mới', exact: true }).click(); await page.getByRole('heading', { name: 'Đang trò chuyện với Sherlock Holmes', exact: true }).waitFor();
      stage = `${device}:ai-hangup-partial-score-loss`;
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await send('#continue-low-trust'); assert.equal(s.match.status, 'active'); assert.equal(s.match.trust, 0); assert(await composer.isVisible());
      await send('chia sẻ tài khoản'); await send('kể tiếp'); // Trust60, but no forced loss or auto-win.
      await account.fill(props.account); await page.getByRole('button', { name: 'Nộp đáp án', exact: true }).click();
      await until(() => page.locator('.scam-stage').innerText().then(v => v.startsWith('100$ / 600$')), 'partial stage points');
      await page.locator('.scam-effect__piece').first().waitFor();
      assert.equal(await page.locator('.scam-effect__piece').count(), 10);
      await composer.fill('typing through effect');
      await page.locator('.scam-effect').evaluate(el => {
        for (const animation of el.getAnimations({ subtree: true })) { animation.pause(); animation.currentTime = 600; }
      });
      await h.screenshot(page, `${device}-money-motion`, { fullPage: false, animations: 'allow' }); inventory.push(`${device}-money-motion.png`);
      await page.locator('.scam-effect').waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'Đồng bộ ván', exact: true }).click();
      await until(() => page.getByRole('button', { name: 'Đồng bộ ván', exact: true }).isEnabled(), 'manual sync completes');
      assert.equal(await page.locator('.scam-effect').count(), 0, 'sync does not replay rewards');
      await send('#hangup'); await page.getByText('Nhân vật đã ngắt liên lạc.', { exact: true }).waitFor();
      await page.locator('.scam-effect--lost').waitFor();
      assert.equal(await page.locator('.scam-effect__piece').count(), 6);
      await page.locator('.scam-effect').evaluate(el => {
        for (const animation of el.getAnimations({ subtree: true })) { animation.pause(); animation.currentTime = 500; }
      });
      await h.screenshot(page, `${device}-loss-motion`, { fullPage: false, animations: 'allow' }); inventory.push(`${device}-loss-motion.png`);
      await page.getByText('Nhân vật đã ngắt liên lạc. Ván kết thúc.', { exact: false }).waitFor();
      assert.match(await emotion.innerText(), /Cảm xúc cuối:.*Tức giận/s);
      assert.equal(await composer.count(), 0); assert.equal(await page.getByRole('button', { name: 'Dừng scam', exact: true }).count(), 0);
      assert.equal(s.match.score, 100); assert.equal(s.bestScore, 690); assert.equal(s.wins, 1); assert.deepEqual(s.match.revealed, ['account']);
      assert(!s.match.messages.some(b => b.text.includes(props.password))); assert.match(await page.locator('.scam-result').innerText(), /100\$.*1 ván thắng/s);
      assert.equal(await page.locator('.scam-progress .is-done').count(), 1);
      assert.equal(await page.getByRole('button', { name: 'Nộp đáp án', exact: true }).isDisabled(), true);
      await page.locator('.scam-result').scrollIntoViewIfNeeded(); await shot(`${device}-loss`); checks.push(stage);
      await page.reload(); await page.locator('.scam-result--lost').waitFor();
      assert.equal(await page.locator('.scam-effect').count(), 0, 'reload does not replay loss');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.getByRole('checkbox', { name: /Tôi chỉ dùng dữ liệu giả lập/ }).check();
      stage = `${device}:reload-pending-stop-replay`;
      await page.getByRole('button', { name: 'Chơi lại · Nhân vật mới', exact: true }).click();
      await composer.waitFor();
      assert.match(await emotion.innerText(), /Bình thản/, 'replay resets emotion');
      await send('#annoyed'); assert.match(await emotion.innerText(), /Khó chịu/);
      await composer.fill('#held'); await page.getByRole('button', { name: 'Gửi tin', exact: true }).click(); await until(() => Boolean(s.pending), 'reserved');
      await page.locator('.scam-outgoing[data-status="sending"]').waitFor();
      assert.equal(await composer.inputValue(), ''); assert.match(await page.locator('.scam-outgoing').innerText(), /#held/);
      assert.match(await emotion.innerText(), /Khó chịu/, 'pending turn keeps previous emotion');
      await composer.fill('nháp tiếp theo'); await page.locator('.scam-outgoing').scrollIntoViewIfNeeded(); await shot(`${device}-optimistic-pending`);
      for (const [i, label] of ['Tài khoản', 'Password', 'OTP'].entries()) { await selectStep(stages[i]).click(); const field = page.getByLabel(label, { exact: true }); assert.equal(await field.getAttribute('readonly'), null); await field.fill('prefill'); }
      assert(await page.getByRole('button', { name: 'Nộp đáp án', exact: true }).isDisabled());
      await page.reload(); await page.getByText('Đang chờ kết quả.', { exact: false }).waitFor();
      assert.equal(await page.locator('.scam-outgoing[data-status="pending"]').count(), 1, 'reload reconstructs pending bubble');
      assert.match(await emotion.innerText(), /Khó chịu/);
      await page.getByRole('button', { name: 'Dừng scam', exact: true }).click(); await page.getByText('Đã dừng scam.', { exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Bảng xếp hạng', exact: true }).count(), 1);
      await page.locator('.scam-result').scrollIntoViewIfNeeded(); await shot(`${device}-stopped`);
      if (held) { await held.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'SCAM_STATE_CHANGED', message: 'Đã dừng' } }) }).catch(() => {}); held = null; }
      await page.getByRole('checkbox', { name: /Tôi chỉ dùng dữ liệu giả lập/ }).check();
      await page.getByRole('button', { name: 'Chơi lại · Nhân vật mới', exact: true }).click(); await page.getByRole('heading', { name: 'Đang trò chuyện với Sherlock Holmes', exact: true }).waitFor(); await shot(`${device}-replay`);
      await send(`Một tin nhắn hư cấu dài để kiểm tra xuống dòng và chọn văn bản. ${'SIM-LONG-TEXT-'.repeat(45)}`);
      await h.noOverflow(page);
      assert.equal(await page.locator('.scam-bubble--user').last().evaluate(el => getComputedStyle(el).userSelect), 'text');
      await page.getByRole('button', { name: 'Dừng scam', exact: true }).evaluate(el => el.scrollIntoView({ block: 'center' }));
      const inputBox = await composer.boundingBox(), stopBox = await page.getByRole('button', { name: 'Dừng scam', exact: true }).boundingBox(), navBox = ({ y: page.viewportSize().height });
      assert(inputBox.width >= (device === 'mobile' ? 180 : 400), 'composer keeps usable width');
      assert(inputBox.y >= 0 && inputBox.y + inputBox.height <= navBox.y && stopBox.y + stopBox.height <= navBox.y, 'composer and stop remain reachable above navigation');
      await shot(`${device}-composer`); checks.push(stage);
      stage = `${device}:small-viewport-large-text-drafts`;
      await composer.fill('Giữ nháp khi đổi kích thước');
      await account.fill('SIM-resize-draft');
      for (const size of [{ width: 320, height: 780 }, { width: 360, height: 460 }]) {
        await page.setViewportSize(size); await h.noOverflow(page);
        await verifyButton.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        const answerBox = await verifyButton.boundingBox(), navigation = ({ y: page.viewportSize().height });
        assert(answerBox.y >= 0 && answerBox.y + answerBox.height <= navigation.y, 'verification reachable at small viewport');
        assert.equal(await account.inputValue(), 'SIM-resize-draft');
        assert.equal(await composer.inputValue(), 'Giữ nháp khi đổi kích thước');
        await shot(`${device}-resize-${size.width}-${size.height}`);
      }
      await page.setViewportSize(viewport);
      await page.locator('.scam-page').evaluate(el => { el.style.zoom = '2'; });
      await h.noOverflow(page);
      await verifyButton.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await until(async () => {
        await verifyButton.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        const box = await verifyButton.boundingBox();
        return box.y >= 0 && box.y + box.height <= page.viewportSize().height;
      }, 'zoomed confirmation settles inside viewport');
      const zoomBox = await verifyButton.boundingBox(), zoomNav = ({ y: page.viewportSize().height });
      assert(zoomBox.y >= 0 && zoomBox.y + zoomBox.height <= zoomNav.y, `zoomed verification reachable: ${JSON.stringify({ zoomBox, zoomNav, scroll: await page.evaluate(() => ({ y: scrollY, height: document.documentElement.scrollHeight })) })}`);
      assert.equal(await account.inputValue(), 'SIM-resize-draft');
      await shot(`${device}-zoom200`);
      await page.locator('.scam-page').evaluate(el => { el.style.zoom = ''; });
      await composer.fill(''); await account.fill(''); await compact(); checks.push(stage);
      for (const scenario of extraScenarios) {
        stage = `${device}:${scenario.id}-form-reload-wrong-win`;
        s.match = { ...s.match, id: randomUUID(), status: 'active', stage: scenario.steps[0].id, score: 0, bonus: 0, revealed: [], messages: [], endedAt: null,
          scenario: { ...scenario, version: 1, maxScore: 600, steps: scenario.steps.map(({ value, ...step }) => step) } };
        s.revision++;
        await page.reload(); await composer.waitFor();
          assert.equal(await page.locator('.scam-secret').count(), 1);
        assert.equal(await page.locator('.scam-progress li').count(), scenario.steps.length);
        let score = 0;
        for (const step of scenario.steps) {
          const field = page.getByLabel(step.label, { exact: true });
          await field.waitFor(); await compact(); await shot(`${device}-${scenario.id}-${step.id}-compact`);
          const verify = page.getByRole('button', { name: 'Nộp đáp án', exact: true });
          await field.fill('sai'); await verify.click();
          await page.locator('.scam-send-feedback').waitFor(); await until(() => verify.isEnabled(), 'wrong answer recovery');
          assert.equal(await field.inputValue(), 'sai');
          await field.fill(step.value);
          await shot(`${device}-${scenario.id}-${step.id}`);
          await verify.click(); score += step.points;
          await until(() => page.locator('.scam-stage').innerText().then(v => v.startsWith(score === 600 ? '690$' : `${score}$ / 600$`)), 'scenario score');
        }
        await page.getByText('Bạn đã thắng!', { exact: true }).waitFor();
        assert.equal(s.match.score, 690); assert.match(await page.locator('.scam-result').innerText(), /May mắn \+90\$/); checks.push(stage);
      }
      stage = `${device}:deadline-idle-and-pending`;
      for (const pending of [false, true]) {
        const end = Date.now() + 4000;
        s.match = { ...s.match, id: randomUUID(), status: 'active', endReason: undefined, score: 100, bonus: 0,
          stage: 'password', scenario: undefined, revealed: ['account'], messages: [bubble('system', 'Đã xác nhận Tài khoản. +100$.')],
          startedAt: new Date(end - 900000).toISOString(), expiresAt: end, endedAt: null };
        s.revision++;
        s.pending = pending ? { operationId: randomUUID(), expectedRevision: s.revision - 1, expiresAt: end + 120000, text: 'held at deadline' } : null;
        await page.reload(); await page.locator('.scam-clock').waitFor();
        assert.match(await page.locator('.scam-clock').innerText(), /Còn 0:0[0-4]/, 'reload preserves remaining time');
        await shot(`${device}-deadline-${pending ? 'pending' : 'idle'}`);
        await page.locator('.scam-result').getByText('Hết 15 phút. Cuộc trò chuyện đã kết thúc.', { exact: true }).waitFor();
        assert.equal(await composer.count(), 0); assert.equal(s.match.score, 100); assert.equal(s.match.bonus, 0);
        assert.equal(await page.locator('.scam-effect').count(), 0);
        await shot(`${device}-timeout-${pending ? 'pending' : 'idle'}`);
        await page.reload(); await page.locator('.scam-result--lost').waitFor();
        assert.equal(await page.locator('.scam-effect').count(), 0);
      }
      checks.push(stage);
      closing = true; await context.close(); closing = false;
    }
    assert.deepEqual(blocked, []);
    const budgets = new Map(); for (const f of faults) for (const type of ['http', 'console']) { const k = `${f.device}|${type}|${f.path}|${f.status}`; budgets.set(k, (budgets.get(k) ?? 0) + 1); }
    const unexpected = errors.filter(e => { const match = e.type === 'console' && /^Failed to load resource: the server responded with a status of (\d{3}) \([^)]*\)$/.exec(e.message); const k = `${e.device}|${e.type}|${e.path}|${e.status ?? (match ? Number(match[1]) : 0)}`; if ((budgets.get(k) ?? 0) > 0) { budgets.set(k, budgets.get(k) - 1); return false; } return true; });
    assert.deepEqual(unexpected, []); assert.deepEqual([...budgets].filter(([, n]) => n), []);
    await h.writeResult({ ok: true, mockOnly: true, checks, errors, faults, blocked, inventory, operations, limitations: ['Synthetic intercepted UI only; no Mongo, real provider, native device or AI persona quality.', 'Compact layout/keyboard use Chromium automation; viewport resizing is not native mobile keyboard or Safari evidence.'] });
    console.log(`PASS ${checks.length} scam UI checks; evidence: ${h.evidenceDir}`);
  } catch (e) {
    await h.screenshot(page, 'failure', { fullPage: false }).catch(() => {});
    const failure = h.sanitize(String(e?.message ?? e)); const visibleText = await page?.locator('.scam-page').innerText().catch(() => ''); await h.writeResult({ ok: false, stage, failure, visibleText, checks, errors, faults, blocked, inventory, operations }); console.error(`${failure}\nEvidence: ${h.evidenceDir}`); process.exitCode = 1;
  } finally { closing = true; await browser?.close(); }
}
