// Exercise the public opening and normal controls with an isolated local build.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const app = new URL(process.env.APP_URL || 'http://127.0.0.1:5174/');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(app.hostname));
const stateKey = 'autocash_ruflo_persistent_vault_v3';
const manifest = { verifiedJobs: { version: 'rise-verified-job/v1', chainId: 8453, assetDecimals: 6,
  asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', admission: 'closed', minimumStakeAtomic: '1000000' } };
const arenas = [['Vault Grid', 'vault-grid'], ['Bullion Stacks', 'bullion-stacks'], ['Vault Lock', 'vault-lock']];

async function exercise(browser) {
  const page = await browser.newPage({ viewport: { width: 900, height: 950 } });
  const forbidden = [];
  let online = true;
  let delayed = null;
  let started = null;
  const received = [];
  await page.routeWebSocket('**/*', ws => ws.close());
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === app.origin) return route.continue();
    if (request.method() === 'GET' && url.origin === 'https://fonts.googleapis.com') return route.abort();
    if (request.method() !== 'GET' || !url.pathname.endsWith('/agent-merchant/manifest')) {
      forbidden.push(request.method() + ' ' + url.pathname);
      return route.abort();
    }
    received.push(url.pathname);
    if (started) started();
    if (delayed) await delayed;
    return route.fulfill({ status: online ? 200 : 503, json: online ? manifest : {},
      headers: { 'Access-Control-Allow-Origin': '*' } });
  });

  await page.goto(new URL('#play', app).href);
  const open = async () => {
    await page.getByRole('button', { name: 'Use X-Men powers' }).click();
    const dialog = page.getByRole('dialog', { name: 'X-Men powers' });
    await dialog.getByRole('searchbox', { name: 'Search roster' }).fill('Cyclops');
    return dialog;
  };
  const historyCount = (arena) => page.evaluate(([key, id]) => {
    const snapshot = JSON.parse(localStorage.getItem(key));
    return snapshot?.sessions[id].history.filter(row => row.actor === 'PLAYER').length || 0;
  }, [stateKey, arena]);

  for (const [label, arena] of arenas) {
    await page.getByRole('tab', { name: label, exact: true }).click();
    const dialog = await open(), before = await historyCount(arena);
    await dialog.getByRole('button', { name: /Read the minimum job stake/ }).click();
    await dialog.getByText(/Played the selected solver move/).waitFor();
    assert.equal(await historyCount(arena), before + 1, label);
    await dialog.getByRole('button', { name: 'Close X-Men powers' }).click();
  }

  await page.getByRole('button', { name: 'Deal New Board' }).click();
  const dialog = await open();
  online = false;
  await dialog.getByRole('button', { name: /Read the minimum job stake/ }).click();
  await dialog.getByText('Unavailable', { exact: true }).waitFor();
  assert.equal(await historyCount('vault-lock'), 0);

  online = true;
  let release;
  delayed = new Promise(resolve => { release = resolve; });
  const reading = new Promise(resolve => { started = resolve; });
  await dialog.getByRole('button', { name: /Read the minimum job stake/ }).click();
  await reading;
  // An independently paired controller can change the board during an operation.
  await page.getByRole('button', { name: 'Deal New Board', includeHidden: true }).evaluate(button => button.click());
  release();
  await dialog.getByText(/board changed before the operation finished/).waitFor();
  assert.equal(await historyCount('vault-lock'), 0);
  assert.ok(received.length >= 5);
  assert.deepEqual(forbidden, [], 'public powers only use the published manifest GET in this scenario');
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    await exercise(browser);
    console.log('PASS public verified operations advance one legal move on each arena; outages and changed turns do not replay.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
