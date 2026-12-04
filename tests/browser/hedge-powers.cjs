// Run against a local app with public exchange candles supplied by an isolated browser fixture.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const app = new URL(process.env.APP_URL || 'http://127.0.0.1:5198/');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(app.hostname));
const hour = 3_600_000;
const manifestPath = '/functions/v1/agent-merchant/manifest';
const stateKey = 'autocash_ruflo_persistent_vault_v3';
const arenas = [['Vault Grid', 'vault-grid'], ['Bullion Stacks', 'bullion-stacks'], ['Vault Lock', 'vault-lock']];

function candles(url, stale) {
  const q = url.searchParams;
  assert.deepEqual([q.get('limit'), q.get('interval')], ['169', '1h']);
  const symbol = q.get('symbol');
  assert.ok(['BTCUSD', 'ETHUSD'].includes(symbol));
  const boundary = Number(q.get('endTime')) + 1 - (stale ? 3 * hour : 0);
  assert.equal(boundary % hour, 0);
  const base = symbol === 'BTCUSD' ? 45_000 : 2_000;
  return Array.from({ length: 169 }, (_, i) => {
    const opened = boundary - (169 - i) * hour;
    const close = base + 20 * Math.sin(i / (symbol === 'BTCUSD' ? 4 : 7));
    return [opened, close.toFixed(4), (close + 10).toFixed(4), (close - 5).toFixed(4),
      close.toFixed(4), '100', opened + hour - 1, '10000', 20];
  });
}

async function run(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(12_000);
  const external = [], reads = [], errors = [];
  let stale = false;
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', ws => ws.close());
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === app.origin) return route.continue();
    if (['https://fonts.googleapis.com', 'https://fonts.gstatic.com'].includes(url.origin)) return route.abort();
    if (request.method() === 'GET' && url.origin === 'https://api.binance.us' && url.pathname === '/api/v3/klines') {
      reads.push(url.searchParams.get('symbol'));
      return route.fulfill({ status: 200, json: candles(url, stale), headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    // The existing public strategy table also reads the job-admission manifest.
    if (url.origin === 'https://bydbweyercozwdxcbase.supabase.co' && url.pathname === manifestPath && request.method() === 'GET') {
      return route.fulfill({ status: 200, json: { verifiedJobs: { admission: 'closed' } },
        headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    external.push(request.method() + ' ' + url.origin + url.pathname);
    return route.abort();
  });

  const byButton = (root, name) => root.getByRole('button', { name, exact: true });
  const lab = page.getByRole('region', { name: 'Hedge power lab', exact: true });
  const openGeometry = async name => {
    await byButton(lab, 'Sacred geometry').click();
    const power = lab.getByRole('combobox', { name: 'Power', exact: true });
    await power.selectOption({ label: name });
    assert.equal(await power.locator('option').count(), 12);
  };
  const runPower = async () => {
    await byButton(lab, 'Run power').click();
    const result = lab.getByRole('region', { name: 'Hedge power result' });
    await result.waitFor();
    return result;
  };
  const historyCount = id => page.evaluate(([key, arena]) =>
    JSON.parse(localStorage.getItem(key))?.sessions[arena].history.filter(row => row.actor === 'PLAYER').length || 0,
  [stateKey, id]);
  const phoneWidth = async () => {
    const widths = await page.evaluate(() => ({ content: document.documentElement.scrollWidth, screen: innerWidth }));
    assert.ok(widths.content <= widths.screen + 1, 'Hedge lab overflows its mobile viewport: ' + JSON.stringify(widths));
  };

  await page.goto(new URL('#hedge-powers', app).href);
  await lab.getByRole('heading', { name: 'Hedge power lab' }).waitFor();
  await openGeometry('Golden section');
  const value = await runPower();
  await value.getByText('Verified market inputs', { exact: true }).waitFor();
  assert.match(await value.innerText(), /61\.8% BTC/);
  await byButton(lab, 'Danny Phantom').click();
  await lab.getByRole('link', { name: /^Source for / }).waitFor();
  const ghost = await runPower();
  await ghost.getByText('Verified market inputs', { exact: true }).waitFor();
  await byButton(lab, 'Maxwell’s Gate').click();
  const gate = lab.getByRole('region', { name: 'Maxwell’s Gate replay' });
  await byButton(gate, 'Check current gate readiness').click();
  await gate.getByText('VETO · Gate held', { exact: true }).waitFor();
  await gate.getByText(/reconciled portfolio/).waitFor();
  const select = gate.getByLabel('Fixture case');
  for (const [index, expected] of [[0, 'ALLOW'], [1, 'VETO'], [6, 'UNWIND_ONLY']]) {
    await select.selectOption(String(index));
    await gate.getByText(expected, { exact: true }).first().waitFor();
  }
  await byButton(gate, 'Verify nine-case audit').click();
  await gate.getByText(/Verified all nine/).waitFor();
  await phoneWidth();
  assert.deepEqual([...reads].sort(), ['BTCUSD', 'ETHUSD'], 'reference data should be shared across powers');

  await page.getByRole('link', { name: 'Open Strategy Table' }).click();
  const launcher = byButton(page, 'Use hedge powers');
  const dialog = page.getByRole('dialog', { name: 'Hedge powers' });
  for (const [label, arena] of arenas) {
    await page.getByRole('tab', { name: label, exact: true }).click();
    const before = await historyCount(arena);
    await launcher.click();
    await dialog.waitFor();
    await openGeometry('Flower of Life');
    const result = await runPower();
    await result.getByText(/Played the selected solver move/).waitFor();
    assert.equal(await historyCount(arena), before + 1, label);
    const size = await dialog.boundingBox();
    assert.ok(size && size.x >= -1 && size.x + size.width <= 391, 'mobile modal fits the viewport');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await launcher.evaluate(button => button === document.activeElement), true);
  }

  stale = true;
  await page.reload(); // Clear the in-memory hourly cache while retaining game history.
  await page.getByRole('tab', { name: 'Vault Lock', exact: true }).click();
  await byButton(page, 'Deal New Board').click();
  const before = await historyCount('vault-lock');
  await launcher.click();
  await openGeometry('Flower of Life');
  const blocked = await runPower();
  await blocked.getByText('Market inputs unavailable', { exact: true }).waitFor();
  assert.match(await blocked.innerText(), /fresh, verified market inputs/);
  assert.equal(await historyCount('vault-lock'), before);
  assert.deepEqual(external, [], 'public hedge and game routes must only use their expected read endpoints');
  assert.deepEqual(errors, []);
  assert.deepEqual(reads.slice(2).sort(), ['BTCUSD', 'ETHUSD']);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    await run(browser);
    console.log('PASS public hedge powers, Maxwell replay, three arena moves, stale bars, keyboard focus and mobile layout.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
