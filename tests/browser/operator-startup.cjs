// Headless startup failure/recovery test. All non-local HTTP is intercepted.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { setOperatorSession } = require('./operator-session.cjs');

async function main() {
  const base = new URL(process.env.APP_URL || 'http://127.0.0.1:5194');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname));
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.addInitScript(setOperatorSession);
    let roleCalls = 0;
    let roleAvailable = false;
    await page.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === base.origin) return route.continue();
      const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (!url.pathname.endsWith('/rpc/is_app_operator')) return route.fulfill({ status: 404, headers });
      roleCalls++;
      if (!roleAvailable) return; // The backend never responds to the first role check.
      return route.fulfill({ status: 200, headers, json: true });
    });
    const response = await page.goto(base.href);
    assert.equal(response.status(), 200);
    await page.getByRole('alert').getByText('Operator verification is unavailable').waitFor({ timeout: 11_000 });
    assert.equal(await page.getByRole('heading', { name: 'RISE PIT LANE', exact: true }).count(), 0);
    assert.equal(roleCalls, 1, 'initial session should issue one role request');

    roleAvailable = true;
    await page.getByRole('button', { name: 'Retry verification' }).click();
    await page.getByRole('heading', { name: 'RISE PIT LANE', exact: true }).waitFor({ timeout: 8_000 });
    assert.ok(roleCalls >= 2, 'retry must request a fresh role decision');
    assert.deepEqual(errors, []);
    console.log('operator startup: stalled role check times out, stays locked, and recovers on retry');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
