/* Headless practice only. All external requests are blocked. */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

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
    assert.ok(screens.length >= 17);
    for (const screen of screens) {
      assert.match(await send('open ' + screen), /^Opened /);
      assert.ok((await send('status')).startsWith(screen));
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
  } finally {
    await browser.close();
  }
}
play().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
