/* Local browser capacity drill. HTTP and WebSocket traffic are intercepted before leaving localhost. */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

const base = new URL(process.env.APP_URL || 'http://127.0.0.1:5186');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname));
const user = '00000000-0000-4000-8000-000000000001';
const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
  Buffer.from(JSON.stringify({ sub: user, role: 'authenticated', exp: Math.floor(Date.now()/1000) + 3600 })).toString('base64url') +
  '.fixture-only';
const idOf = n => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
const fleetSize = 101;
const feedSize = 8025;
const tab = (page, name) => page.getByRole('tab', { name, exact: true });
const button = (target, name) => target.getByRole('button', { name, exact: true });

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--single-process'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 1080 }, hasTouch: true });
    page.setDefaultTimeout(14000);
    const errors = [], calls = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('crash', () => errors.push('Chromium renderer crashed'));
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.addInitScript(({ jwt, user }) => {
      localStorage.setItem('sb-bydbweyercozwdxcbase-auth-token', JSON.stringify({
        access_token: jwt,
        refresh_token: 'fixture-only',
        token_type: 'bearer',
        expires_at: Math.floor(Date.now()/1000) + 3600,
        user: { id: user, email: 'operator@example.invalid' },
      }));
    }, { jwt, user });

    const ts = new Date().toISOString();
    const agents = Array.from({ length: fleetSize }, (_, i) => ({
      id: idOf(i + 1), name: 'Fixture agent ' + (i + 1), role: 'seller',
      paused: false, executing: false, spendAtomic: 0, capAtomic: 0,
      allowlist: ['reconcile'], lastSeenAt: ts,
    }));
    const event = seq => ({
      seq, at: ts, job: {
        id: seq === 1 ? 'rare-old-job' : 'recorded-job-' + seq,
        state: 'executing', endpoint: 'reconcile', amountAtomic: 440000,
        sellerAgentId: idOf(seq === 1 ? fleetSize : 1), createdAt: ts,
      },
    });
    let events = Array.from({ length: feedSize }, (_, i) => event(feedSize - i));
    let held = false;
    const headers = {
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Expose-Headers': 'Content-Range',
    };
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url()), path = url.pathname;
      if (url.origin === base.origin) return route.continue();
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      let data;
      if (path.endsWith('/rpc/is_app_operator')) data = true;
      else if (path.endsWith('/rise-wallet-state')) data = { status: 'unbound' };
      else if (path.endsWith('/rpc/rise_console_snapshot')) data = {
        asOf: ts,
        lanes: Object.fromEntries(['intake', 'settlement', 'queue', 'payouts'].map(lane => [
          lane, { held, state: ['intake', 'queue'].includes(lane) ? held ? 'paused' : 'running' : 'unknown', changedAt: ts },
        ])),
        agents, alerts: [], recordedJobs: events.length,
      };
      else if (path.endsWith('/rpc/rise_console_control')) {
        assert.equal(request.headers().authorization, 'Bearer ' + jwt);
        const call = request.postDataJSON();
        calls.push(call);
        if (call.action === 'pause' && call.args.lane === 'all') held = true;
        data = { recorded: true };
      }
      else if (path.endsWith('/rest/v1/rise_console_events')) {
        const before = Number(url.searchParams.get('seq')?.replace(/^lt\./, '') ?? Number.POSITIVE_INFINITY);
        data = events.filter(e => e.seq < before).slice(0, 500);
      }
      else if (path.endsWith('/agent-merchant/manifest')) data = {
        verifiedJobs: { chainId: 8453, feeBps: 250, admission: 'closed', escrowWallet: null, costUpperBoundAtomic: null },
      };
      else if (path.endsWith('/nitrous')) data = { pack: null };
      else return route.fulfill({ status: 404, headers, contentType: 'application/json', body: '{}' });
      return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(data) });
    });
    await page.goto(base.href);
    await page.getByRole('heading', { name: 'RISE PIT LANE', exact: true }).waitFor();

    const stopBar = page.locator('.mc-stops');
    await stopBar.getByText('running', { exact: true }).first().waitFor();
    await button(page, 'Pause all').tap();
    await page.getByText('CONFIRM PAUSE ALL', { exact: true }).waitFor();
    assert.deepEqual(calls, []);
    await button(page, 'Pause all').tap();
    await stopBar.getByText('HOLD REQUESTED', { exact: false }).first().waitFor();
    assert.deepEqual(calls.splice(0), [{ action: 'pause', args: { lane: 'all' } }]);
    assert.equal(await stopBar.getByText('paused', { exact: true }).count(), 2);
    assert.equal(await stopBar.getByText('No escrow bound', { exact: true }).count(), 2);
    for (const lane of ['settlement', 'payouts']) {
      const held = button(stopBar, 'Resume ' + lane);
      assert.match(await held.getAttribute('aria-description'), /No escrow bound.*App hold requested/);
      assert.match(await held.getAttribute('class'), /mc-unknown/);
    }
    assert.equal(await page.getByText(/^ALL STOPS ENGAGED/).count(), 0);
    console.log('PASS fixture COMMAND: Pause All submits one four-lane hold; both financial stops explain the unbound wallet without claiming confirmation');

    await tab(page, 'FLEET').tap();
    const fleet = page.getByRole('tabpanel', { name: 'FLEET', exact: true });
    await button(fleet, 'Open agent Fixture agent 101').waitFor();
    assert.equal(await fleet.getByRole('button', { name: /^Open agent Fixture agent / }).count(), fleetSize);
    await button(fleet, 'Register agent').tap();
    const save = button(fleet, 'Save agent registration');
    assert.equal(await save.isEnabled(), false);
    await fleet.getByLabel('Account ID', { exact: true }).fill('not-a-uuid');
    await fleet.getByLabel('Name', { exact: true }).fill('Fixture registration');
    await fleet.getByLabel('Spend cap · USDC / 24h', { exact: true }).fill('0');
    assert.equal(await save.isEnabled(), false);
    await fleet.getByLabel('Name', { exact: true }).press('Enter');
    assert.deepEqual(calls, []);
    await fleet.getByLabel('Account ID', { exact: true }).fill(idOf(fleetSize + 1));
    assert.equal(await save.isEnabled(), true);
    await save.tap();
    await fleet.getByText('CONFIRM SAVE AGENT REGISTRATION', { exact: true }).waitFor();
    await fleet.getByLabel('Spend cap · USDC / 24h', { exact: true }).fill('0.000003');
    assert.equal(await fleet.getByText('CONFIRM SAVE AGENT REGISTRATION', { exact: true }).count(), 0);
    await save.tap();
    assert.deepEqual(calls, []);
    await save.tap();
    await save.waitFor({ state: 'hidden' });
    assert.deepEqual(calls.splice(0), [{ action: 'register', args: {
      id: idOf(fleetSize + 1), name: 'Fixture registration', role: 'scout', cap: '3', allowlist: ['reconcile'],
    } }]);
    console.log('PASS fixture FLEET: 101 identities listed, invalid UUID makes no call, edits disarm confirmation, exact atomic amount made one request');

    const list = page.locator('.mc-events');
    await tab(page, 'STREAM').tap();
    await page.getByText('recorded', { exact: true }).first().waitFor();
    assert.equal(await list.getByText('rare-old-job', { exact: true }).count(), 0);
    await tab(page, 'FLEET').tap();
    await button(fleet, 'Open agent Fixture agent 101').tap();
    await button(fleet, 'Open job rare-old-job executing').tap();
    const stream = page.getByRole('tabpanel', { name: 'STREAM', exact: true });
    const detail = stream.getByText('rare-old-job', { exact: true });
    await detail.waitFor();
    assert.ok(await list.evaluate(el => el.scrollTop > 100000), 'the older job was revealed inside the virtual viewport');
    assert.ok(await list.getByRole('button').count() < 45, 'the full feed should not materialize in the browser DOM');
    await stream.getByLabel('Filter by job, wallet or agent').fill('recorded-job-' + (feedSize + 1));
    await stream.getByText('NO MATCHING EVENTS', { exact: true }).waitFor();
    await button(stream, 'Pause stream').tap();
    events = [event(feedSize + 1), ...events];
    const readout = stream.getByText('1 new events', { exact: true });
    await readout.waitFor();
    assert.equal(await stream.getByText('NO MATCHING EVENTS', { exact: true }).count(), 1);
    await readout.tap();
    await stream.locator('.mc-event').first().waitFor();
    assert.equal(await stream.locator('.mc-event').count(), 1);
    assert.deepEqual(errors, []);
    assert.deepEqual(calls, []);
    console.log('PASS fixture STREAM: 8,025 paged events, old Fleet link opens in virtual list, pause buffers the newer event and resume reveals it, no renderer error');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
