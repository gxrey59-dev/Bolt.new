/* Headless practice only. All external requests are blocked. */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

const fixtureHost = 'a'.repeat(32);
const fixtureCode = 'b'.repeat(32);
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

async function until(test, name) {
  const deadline = Date.now() + 7000;
  do {
    if (test()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  } while (Date.now() < deadline);
  assert.fail(name);
}

async function testPairing(browser, url) {
  const page = await browser.newPage({ viewport: { width: 800, height: 1080 }, hasTouch: true });
  try {
    const errors = [];
    const room = { step: 0, pending: null, latest: null, acks: [], ended: false, expired: false, pairRequests: 0 };
    let blockPairing = true;
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(require('./operator-session.cjs').setOperatorSession);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        get: () => globalThis.testBlockClipboard ? undefined : {
          writeText: async value => { globalThis.testCopiedPrompt = value; },
        },
      });
    });
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.route('**/*', async route => {
      const request = route.request();
      const target = new URL(request.url());
      if (target.origin === url.origin) return route.continue();
      if (target.pathname.endsWith('/rpc/is_app_operator')) {
        return route.fulfill({ json: true, headers: corsHeaders });
      }
      const match = /\/functions\/v1\/oracle-workspace\/(pair|sync|end)$/.exec(target.pathname);
      if (!match) return route.abort();
      // A rejected CORS preflight surfaces to fetch as a network failure.
      if (blockPairing && match[1] === 'pair') return route.abort('failed');
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: corsHeaders });
      assert.equal(request.method(), 'POST');
      const json = (value, status = 200) => route.fulfill({ json: value, status, headers: corsHeaders });
      if (match[1] === 'pair') {
        room.pairRequests++;
        Object.assign(room, { step: 0, pending: null, latest: null, ended: false, expired: false });
        return json({ host: fixtureHost, code: fixtureCode, expiresIn: 1800 });
      }
      assert.equal(request.headers().authorization, 'Bearer ' + fixtureHost);
      if (match[1] === 'end') {
        room.ended = true;
        return json({ closed: true });
      }
      if (room.expired || room.ended) {
        return route.fulfill({ status: 410, body: 'Pairing unavailable', headers: corsHeaders });
      }
      room.latest = request.postDataJSON();
      if (room.latest.ack === room.step && room.pending) {
        room.acks.push(room.latest);
        room.pending = null;
      }
      return json({ step: room.step, pending: room.pending });
    });
    await page.goto(url.href + '#play');
    await page.getByRole('button', { name: 'Open Oracle' }).tap();
    const pair = page.getByRole('button', { name: 'Pair with my ChatGPT' });
    await pair.tap();
    const fallback = page.getByRole('link', { name: 'Open hosted Bolt dashboard' });
    await fallback.waitFor({ timeout: 4000 });
    assert.equal(await fallback.getAttribute('href'), 'https://wu-tang-financial-we-ktxe.bolt.host/');
    await page.getByText('Connection details', { exact: true }).tap();
    await page.getByText('Browser origin: ' + url.origin, { exact: true }).waitFor();
    await page.getByText('Pairing server: bydbweyercozwdxcbase.supabase.co', { exact: true }).waitFor();
    assert.equal(room.pairRequests, 0);
    blockPairing = false;
    const direction = page.getByRole('textbox', { name: 'Your direction' });
    const send = page.getByRole('button', { name: 'Send', exact: true });
    const log = page.getByRole('log', { name: 'Oracle conversation' });
    await direction.fill('Pair and optimize');
    await send.tap();
    const prompt = page.getByRole('textbox', { name: 'ChatGPT pairing prompt' });
    await prompt.waitFor();
    await fallback.waitFor({ state: 'detached' });
    assert.match(await prompt.inputValue(), new RegExp(fixtureCode));
    assert.match(await prompt.inputValue(), /direct_workspace/);
    await log.getByText(/Copy the pairing prompt below/).waitFor();
    await direction.fill('Pair with ChatGPT');
    await send.tap();
    await log.getByText(/A pairing room is already open/).waitFor();
    assert.equal(room.pairRequests, 1);
    const copy = page.getByRole('button', { name: 'Copy pairing prompt' });
    await copy.tap();
    assert.equal(await page.evaluate(() => globalThis.testCopiedPrompt), await prompt.inputValue());

    await page.evaluate(() => { globalThis.testBlockClipboard = true; });
    await copy.tap();
    await log.getByText(/Pairing prompt selected/).waitFor();
    assert.equal(await prompt.evaluate(el => el.selectionStart === 0 && el.selectionEnd === el.value.length), true);

    const question = 'How should I plan my next move?';
    await direction.fill(question);
    await send.tap();
    await log.getByText(/Queued for your Oracle chat/).waitFor();
    await until(() => room.latest?.question === question && room.latest?.questionId, 'Free-form question was not sent');
    const questionId = room.latest.questionId;
    const nextQuestion = 'What should I watch for?';
    await direction.fill(nextQuestion);
    await send.tap();
    await log.getByText(/Queued for your Oracle chat/).nth(1).waitFor();
    assert.equal(room.latest.questionId, questionId);
    room.step = 1;
    room.pending = { direction: 'open Overview', reply: 'Here is your test coaching reply.', questionId };
    await log.getByText(/Here is your test coaching reply/).waitFor();
    await log.getByText(/open Overview → Opened Overview/).waitFor();
    await page.getByText('ChatGPT connected', { exact: true }).waitFor();
    await until(() => room.acks.some(a => a.ack === 1 && a.question === nextQuestion && a.board.startsWith('Overview')), 'Expected acknowledgement with the next question and the real screen name');
    assert.notEqual(room.latest.questionId, questionId);
    room.step = 2;
    room.pending = { reply: 'All queued questions answered.', questionId: room.latest.questionId };
    await log.getByText(/All queued questions answered/).waitFor();
    await until(() => room.acks.some(a => a.ack === 2 && !a.questionId), 'Expected the answered queue to clear');

    await direction.fill('Please give me control.');
    await send.tap();
    await log.getByText(/Remote directions are disconnected/).waitFor();
    await until(() => room.ended, 'Taking control should end the paired room');
    await prompt.waitFor({ state: 'detached' });
    await pair.tap();
    await prompt.waitFor();
    room.expired = true;
    await page.getByText('Pairing expired', { exact: true }).waitFor();
    await pair.waitFor();
    assert.deepEqual(errors, []);
    console.log('Oracle blocked-preview recovery, pairing retry, clipboard fallback, queued replies, verified navigation, takeover and expiry passed with fixtures.');
  } finally {
    await page.close();
  }
}

async function play() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--single-process'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 1080 } });
    const url = new URL(process.env.APP_URL || 'http://127.0.0.1:5185');
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(require('./operator-session.cjs').setOperatorSession);
    await page.routeWebSocket('**/*', (socket) => socket.close());
    await page.route(
      '**/*',
      (route) => new URL(route.request().url()).origin === url.origin ? route.continue() : new URL(route.request().url()).pathname.endsWith('/rpc/is_app_operator') ? route.fulfill({json:true,headers:{'Access-Control-Allow-Origin':'*'}}) : route.abort(),
    );
    await page.goto(url.href + '#play');
    await page.getByRole('button', { name: 'Open Oracle' }).click();
    const log = page.getByRole('log', { name: 'Oracle conversation' });
    async function send(direction) {
      const last = log.locator('p').last();
      const input = page.getByRole('textbox', { name: 'Your direction' });
      await input.fill(direction);
      await input.press('Enter');
      await last.filter({ hasText: /^Oracle / }).waitFor();
      return (await last.innerText()).replace(/^Oracle /, '');
    }
    const screens = (await send('list tabs')).split(', ');
    assert.equal(screens.length, 17, 'Oracle should list the 17 visible operator tabs');
    for (const screen of screens) {
      assert.match(await send('open ' + screen), /^Opened /);
      await page.getByRole('tab', { name: screen, exact: true, selected: true }).waitFor();
      const status = await send('status');
      assert.ok(status.startsWith(screen === 'COMMAND' ? 'Pit Lane' : screen), `${screen} status was ${status}`);
    }
    for (const mode of ['guided mastery', 'God mode']) {
      const modeReply = await send(mode);
      assert.match(modeReply, mode === 'God mode' ? /God mode enabled/ : /Guided Mastery enabled/);
      assert.ok((await send('status')).includes(mode === 'God mode' ? 'God mode' : 'Guided Mastery'));
      const start = performance.now();
      const previous = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('autocash_ruflo_persistent_vault_v3')).stats.playerWins
      );
      assert.match(await send('play all three arenas'), /Playing Vault Grid/);
      await page.waitForFunction(
        (previous) => {
          const state = JSON.parse(localStorage.getItem('autocash_ruflo_persistent_vault_v3'));
          return state.activeArena === 'vault-lock' && state.gameState === 'ROUND_SUMMARY' &&
            state.stats.playerWins === previous + 3 && Object.values(state.sessions).every((s) =>
              s.completed && s.history.length > 0
            );
        },
        previous,
        { timeout: 90000 },
      );
      console.log(mode + ' three-arena tour ' + Math.round(performance.now() - start) + 'ms');
    }
    await page.reload();
    await page.getByRole('button', { name: 'Open Oracle' }).click();
    assert.match(await send('status'), /God mode/);
    await send('open Vault Grid');
    await send('next round');
    assert.match(await send('play E1'), /ROUND_SUMMARY/);
    assert.match(await send('status'), /God mode.*ROUND_SUMMARY/);
    await send('open Vault Lock');
    await send('next round');
    await send('autoplay');
    await page.getByRole('button', { name: 'Take control' }).click();
    const paused = await send('status');
    await page.waitForTimeout(1300);
    assert.equal(await send('status'), paused);
    const board = paused.split(' · ').find(part => /^[.XO]{9}$/.test(part));
    assert.ok(board?.includes('.'), 'paused Vault Lock round has an open chamber');
    const index = board.indexOf('.');
    const cell = String.fromCharCode(65 + Math.floor(index / 3)) + String(index % 3 + 1);
    assert.match(await send('play ' + cell), /moves|intercepted|opponent/);
    assert.deepEqual(errors, []);
    console.log(screens.length + ' screens navigated, six rounds completed, manual takeover passed.');
    await testPairing(browser, url);
  } finally {
    await browser.close();
  }
}
play().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
