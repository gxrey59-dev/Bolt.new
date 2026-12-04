/* Run against a local build with a fixture publishable key. All off-origin traffic is intercepted. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const app = new URL(process.env.APP_URL || 'http://127.0.0.1:5174/');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(app.hostname));
const userId = '00000000-0000-4000-8000-000000000001';
const jwt = ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({
  sub: userId, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600,
})).toString('base64url'), 'fixture'].join('.');

async function exercise(browser) {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.addInitScript(({ jwt, userId }) => {
    localStorage.setItem('sb-bydbweyercozwdxcbase-auth-token', JSON.stringify({
      access_token: jwt, refresh_token: 'fixture', token_type: 'bearer',
      expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: userId },
    }));
  }, { jwt, userId });
  let badQueue = true;
  let blockWorkspace = true;
  let blockEngineStatus = false;
  const controls = [];
  const scanRequests = [];
  const engineRequests = [];
  const unexpectedWrites = [];
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (url.origin === app.origin) {
      if (blockWorkspace && /\/WorkspacePanel(?:-[^/]+\.js|\.tsx)$/.test(path)) return route.abort('failed');
      return route.continue();
    }
    let result = [];
    let status = 200;
    if (req.method() !== 'OPTIONS') {
      if (path.endsWith('/rpc/is_app_operator')) result = true;
      else if (path.endsWith('/rpc/rise_engine_status')) {
        engineRequests.push(req.method());
        const checkedAt = new Date().toISOString();
        status = blockEngineStatus ? 503 : 200;
        result = { version: 1, checkedAt, engines: ['superteam','moltjobs','taskmarket','escrow_proof','pit_watchdog']
          .map(id => ({ id, outcome: id === 'escrow_proof' ? 'no_candidates' : 'complete', observedAt: checkedAt,
            clock: id === 'taskmarket' ? 'stale' : 'running', tickAt: checkedAt })) };
      }
      else if (path.endsWith('/rpc/rise_omni_control')) {
        scanRequests.push(req.postDataJSON());
        const stamp = new Date().toISOString();
        result = {
          pending: false, failures: 1, latestOutcome: 'retry', nextRunAt: stamp, lastSuccessAt: stamp,
          latestEvidence: { listingsChecked: 8, reviewCandidates: [] },
          headlessBridge: { outcome: 'complete', lastCompletedAt: stamp,
            report: { checked: 5, unfunded: 5, notClientBid: 0, invalid: 0, duplicateRows: 0, providerFunded: 0 } },
        };
      }
      else if (path.endsWith('/rpc/rise_console_snapshot')) result = {
        asOf: new Date().toISOString(), lanes: Object.fromEntries(['intake', 'settlement', 'queue', 'payouts']
          .map(key => [key, { held: false, state: 'running' }])), agents: [], alerts: [], recordedJobs: 0,
      };
      else if (path.endsWith('/rpc/rise_console_control')) controls.push(req.postDataJSON());
      else if (req.method() !== 'GET' && req.method() !== 'HEAD') unexpectedWrites.push([req.method(), path]);
      else if (path.endsWith('/nitrous')) result = { pack: null, operations: { jobs: badQueue ? [null] : [], roles: [] } };
      else if (path.endsWith('/rise-wallet-state')) result = { status: 'unbound' };
      else if (path.endsWith('/binance-feed/dashboard-data')) result = {
        factions: [], signals: [], sweeps: [], breakers: [], sentiment: null, audit: [],
      };
    }
    await route.fulfill({ status, json: result, headers: {
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET, POST, HEAD, OPTIONS',
    } });
  });

  await page.goto(app.href);
  const tabs = page.getByRole('tablist', { name: 'RISE Deck sections' });
  const pause = page.getByRole('button', { name: 'Pause all', exact: true });
  await pause.click();
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/rpc/rise_console_control') && response.request().method() === 'POST'),
    pause.click(),
  ]);
  assert.deepEqual(controls, [{ action: 'pause', args: { lane: 'all' } }]);

  await tabs.getByRole('tab', { name: 'QUEUE' }).click();
  const failure = page.getByRole('alert').filter({ hasText: 'QUEUE could not load' });
  await failure.waitFor();
  await page.getByRole('button', { name: 'Open Oracle' }).click();
  await page.getByRole('textbox', { name: 'Your direction' }).fill('status');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByRole('log').getByText(/Oracle QUEUE/i).waitFor();
  await page.getByRole('button', { name: 'Hide Oracle' }).click();
  await tabs.getByRole('tab', { name: 'RUNBOOK' }).click();
  await page.getByRole('heading', { name: 'Runbook', exact: true }).waitFor();
  await tabs.getByRole('tab', { name: 'QUEUE' }).click();
  await failure.waitFor();
  badQueue = false;
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/nitrous') && response.request().method() === 'GET'),
    page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))),
  ]);
  await failure.getByRole('button', { name: 'Rebuild view' }).click();
  await page.getByText('No active private jobs in this snapshot.').waitFor();

  await page.getByRole('button', { name: 'Open Strategy Table' }).click();
  const unavailable = page.getByRole('alert').filter({ hasText: 'Strategy Table could not load' });
  await unavailable.waitFor();
  await tabs.getByRole('tab', { name: 'LEDGER' }).click();
  await page.getByRole('heading', { name: 'Ledger', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Open Strategy Table' }).click();
  await unavailable.waitFor();
  blockWorkspace = false;
  await unavailable.getByRole('button', { name: 'Reload app' }).click();
  await page.getByRole('heading', { name: 'Strategy Table', exact: true }).last().waitFor();
  await page.getByRole('link', { name: 'Operator workspace' }).waitFor();
  assert.equal(new URL(page.url()).hash, '#play');
  await page.getByRole('button', { name: 'Open Oracle' }).click();
  await page.getByRole('textbox', { name: 'Your direction' }).fill('Use Wolverine self heal');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByRole('heading', { name: 'Wolverine recovery' }).waitFor();
  await page.getByText('Superteam · Provider unavailable · retry scheduled').waitFor();
  await page.getByText(/Last completed scan checked 8 listings. Historical report/).waitFor();
  await page.getByText(/^Latest report.*5 checked/).waitFor();
  await page.getByRole('heading', { name: 'Five headless engines' }).waitFor();
  const escrow = page.getByRole('listitem').filter({ hasText: 'Escrow proof' });
  await escrow.getByText('No candidates · Clock running').waitFor();
  await page.getByRole('listitem').filter({ hasText: 'TaskMarket scout' }).getByText('Complete · Clock stale').waitFor();
  blockEngineStatus = true;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.getByRole('alert').filter({ hasText: 'Showing stale data from the last successful read.' }).waitFor();
  await escrow.getByText('No candidates · Clock running').waitFor();
  assert.ok(engineRequests.length >= 2 && engineRequests.every(method => method === 'GET'));
  assert.ok(scanRequests.length > 0);
  assert.ok(scanRequests.every(row => row.run_now === false), 'opening Wolverine scheduled a job');
  assert.equal(controls.length, 1, 'recovery replayed a control operation');
  assert.deepEqual(unexpectedWrites, [], 'recovery issued a write');
  await page.close();
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    await exercise(browser);
    console.log('PASS Wolverine UI: panel recovery and five-engine GET status, with stale readback when refresh fails');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
