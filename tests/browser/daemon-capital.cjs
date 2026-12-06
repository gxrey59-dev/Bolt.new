// Run on an isolated local build. All external HTTP and WebSocket traffic stays in this fixture.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');
const { setOperatorSession } = require('./operator-session.cjs');

const app = new URL(process.env.APP_URL || 'http://127.0.0.1:5199/');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(app.hostname));
const base = '/functions/v1/daemon-capital';
const supabase = 'https://bydbweyercozwdxcbase.supabase.co';
const CORS = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
};
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const fixtureReason = 'Operator fixture halt after reconciliation.';
const sentinel = 'fixture-private-PM-proposal';
const hash = letter => letter.repeat(64);

async function pageFixture(browser, signedIn = false) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(10_000);
  const daemonCalls = [], deniedExternal = [], pageErrors = [];
  let operator = signedIn;
  let corruptReceipt = false;
  let firstReview = true;
  let state = { mode: 'REVIEW', version: 2, heartbeatUntil: new Date(Date.now() + 120_000).toISOString(),
    reason: 'Reconciled fixture', executionEnabled: false };
  page.on('pageerror', e => pageErrors.push(e.message));
  await page.routeWebSocket('**/*', ws => ws.close());
  if (signedIn) await page.addInitScript(setOperatorSession);
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname, method = req.method();
    const reply = (json, status = 200) => route.fulfill({ status, json, headers: CORS });
    if (url.origin === app.origin && (method === 'GET' || method === 'HEAD')) return route.continue();
    if (method === 'OPTIONS' && url.origin === supabase) return route.fulfill({ status: 204, headers: CORS });
    if (url.origin === supabase && path === '/rest/v1/rpc/is_app_operator' && method === 'POST') return reply(operator);
    if (url.origin === supabase && path.startsWith(base + '/')) {
      const endpoint = path.slice(base.length);
      const auth = req.headers().authorization ?? '';
      const body = method === 'POST' ? req.postDataJSON() : null;
      daemonCalls.push({ endpoint, method, body, userToken: auth.startsWith('Bearer ') && auth.endsWith('.fixture') });
      if (endpoint === '/audit' && method === 'GET') {
        const seq = 1, kind = 'PROPOSAL', decision = 'VETO';
        const previousHash = hash('0'), commitment = hash('c');
        const recordedAt = new Date(Date.now() - 2 * 86_400_000).toISOString();
        const digest = createHash('sha256').update(['daemon.log.v1', seq, recordedAt, kind, decision, commitment, previousHash].join('|')).digest('hex');
        return reply({ delaySeconds: 86_400, nextAfter: null, receipts: [
          { seq, kind, decision, recordedAt, previousHash, hash: corruptReceipt ? hash('e') : digest, commitment, unexpectedPrivateField: sentinel },
        ] });
      }
      if (!operator || !auth.startsWith('Bearer ') || !auth.endsWith('.fixture')) return reply({ error: 'Operator required' }, 403);
      if (endpoint === '/status' && method === 'GET') return reply(state);
      if (endpoint === '/control' && method === 'POST') {
        assert.equal(body.expectedVersion, state.version);
        assert.match(body.requestId, /^[a-f0-9-]{36}$/i);
        assert.ok(['halt', 'restart', 'heartbeat'].includes(body.action));
        if (body.action === 'restart') assert.equal(body.reconciled, true);
        const halted = body.action === 'halt';
        state = { mode: halted ? 'HALTED' : 'REVIEW', version: state.version + 1,
          heartbeatUntil: halted ? null : new Date(Date.now() + 120_000).toISOString(),
          reason: body.reason || state.reason, executionEnabled: false };
        return reply(state);
      }
      if (endpoint === '/proposals' && method === 'POST') {
        assert.match(body.requestId, /^[a-f0-9-]{36}$/i);
        assert.equal(body.frame.origin, 'OPERATOR_ATTESTED');
        if (firstReview) { firstReview = false; return reply({ error: 'Ambiguous transport result' }, 503); }
        return reply({ decision: 'VETO', reasons: ['fixture_policy_veto'], metrics: null, executionEnabled: false,
          receipt: { seq: 42, previousHash: hash('b'), hash: hash('d') } });
      }
    }
    // The signed-in workspace shell makes reads unrelated to the Daemon panel.
    if (signedIn && url.origin === supabase && method === 'GET') return reply([]);
    if (signedIn && url.origin === supabase && method === 'POST' && path === '/rest/v1/rpc/rise_console_snapshot') return reply(null);
    if (!['font', 'stylesheet', 'image'].includes(req.resourceType())) deniedExternal.push(method + ' ' + url.origin + path);
    return route.abort();
  });
  return { page, daemonCalls, deniedExternal, pageErrors,
    revoke: () => { operator = false; }, corruptLog: () => { corruptReceipt = true; } };
}

async function fitsPhone(page) {
  const [viewport, content] = await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]);
  assert.ok(content <= viewport + 1, 'The risk desk overflows at phone width: ' + content);
}

async function publicChecks(browser) {
  const { page, daemonCalls, deniedExternal, pageErrors, corruptLog } = await pageFixture(browser);
  try {
    await page.goto(new URL('#daemon-capital', app).href);
    const desk = page.getByRole('region', { name: 'Daemon Capital risk desk' });
    await desk.getByRole('heading', { name: 'Daemon Capital', exact: true }).waitFor();
    assert.equal(await button(desk, 'Operator review').count(), 0);
    const select = desk.getByRole('combobox', { name: 'Replay case' });
    const run = button(desk, 'Run replay');
    const decision = desk.getByRole('region', { name: 'Replay decision' });
    for (const [scenario, expected] of Object.entries({
      allow: 'ALLOW', drawdown: 'VETO', liquidity: 'VETO', override: 'UNWIND_ONLY', partial: 'VETO',
    })) {
      await select.selectOption(scenario);
      await run.click();
      await decision.getByRole('heading', { name: expected, exact: true }).waitFor();
      if (scenario === 'allow') {
        const row = decision.getByRole('row').filter({ hasText: 'Expected shortfall' }).filter({ hasText: '97.5%' });
        assert.deepEqual(await row.getByRole('cell').allTextContents(), ['100 bp', '90 bp']);
      }
      if (scenario === 'partial') {
        const masks = decision.getByLabel('Fill combination');
        assert.equal(await masks.locator('option').count(), 3);
        await masks.selectOption({ label: 'Pending mask 0 · proposal mask 2' });
        const row = decision.getByRole('row').filter({ hasText: 'Gross exposure' });
        assert.deepEqual(await row.getByRole('cell').allTextContents(), ['$500.00', '$1,100.00']);
      }
      await fitsPhone(page);
    }
    await select.selectOption('allow');
    await desk.getByText('View or edit fixture JSON', { exact: true }).click();
    const input = desk.getByLabel('Local proposal JSON');
    const frame = JSON.parse(await input.inputValue());
    assert.equal(typeof frame.observedAt, 'string');
    frame.observedAt = '2000-01-01T00:00:00Z';
    await input.fill(JSON.stringify(frame));
    await run.click();
    await decision.getByText('VETO', { exact: true }).first().waitFor();
    assert.match(await decision.innerText(), /stale|fresh|clock|age/i);
    assert.ok(daemonCalls.every(call => call.method === 'GET' && call.endpoint === '/audit'), 'Fixture replay requires no proposal submissions');
    await button(desk, 'Public audit').click();
    await desk.getByText('#1 · VETO · PROPOSAL', { exact: true }).click();
    assert.match(await desk.innerText(), /24 hours/);
    assert.ok(daemonCalls.some(call => call.endpoint === '/audit'));
    assert.equal((await desk.innerText()).includes(sentinel), false, 'Unexpected private fields must never appear in the public log');
    const reads = daemonCalls.length;
    corruptLog();
    await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === base + '/audit'),
      button(desk, 'Refresh public audit').click(),
    ]);
    assert.ok(daemonCalls.length > reads);
    await desk.getByRole('alert').filter({ hasText: 'public receipt digest could not be reproduced' }).waitFor();
    await fitsPhone(page);
    assert.deepEqual(deniedExternal, []);
    assert.ok(daemonCalls.every(call => call.method === 'GET' && call.endpoint === '/audit' && !call.userToken));
    assert.deepEqual(pageErrors, []);
  } finally { await page.close(); }
}

async function operatorChecks(browser) {
  const { page, daemonCalls, deniedExternal, pageErrors, revoke } = await pageFixture(browser, true);
  try {
    const desk = page.getByRole('region', { name: 'Daemon Capital risk desk' });
    await page.goto(new URL('#daemon-capital', app).href);
    await desk.getByText('View or edit fixture JSON', { exact: true }).click();
    const replay = JSON.parse(await desk.getByLabel('Local proposal JSON').inputValue());
    const when = new Date().toISOString();
    const frame = { ...replay, origin: 'OPERATOR_ATTESTED', observedAt: when, asOf: when };
    const proposal = JSON.stringify(frame);
    await button(desk, 'Operator review').click();
    await button(desk, 'Renew heartbeat').click();
    await desk.getByText('Heartbeat renewed.', { exact: true }).waitFor();
    const reason = desk.getByLabel('Control reason');
    const halt = button(desk, 'Halt reviews');
    await reason.fill(fixtureReason);
    await halt.click();
    await desk.getByText('HALTED', { exact: true }).first().waitFor();
    const submission = daemonCalls.find(call => call.body?.action === 'halt');
    assert.equal(submission.body.action, 'halt');
    assert.equal(submission.body.reason, fixtureReason);
    assert.equal(submission.userToken, true);
    const restart = button(desk, 'Restart reviews');
    assert.ok(await restart.isDisabled(), 'Restart requires an explicit reconciliation confirmation');
    await reason.fill('Reconciled fixture after halt.');
    await desk.getByLabel('I have reconciled positions, cash and open orders.').check();
    await restart.click();
    await desk.getByText('REVIEW', { exact: true }).first().waitFor();

    await desk.getByLabel('Operator proposal JSON').fill(proposal);
    await button(desk, 'Review and record proposal').click();
    await desk.getByRole('alert').filter({ hasText: 'gate service is unavailable' }).waitFor();
    await button(desk, 'Review and record proposal').click();
    await desk.getByText(/fixture[ _]policy[ _]veto/i).first().waitFor();
    const [recorded, retry] = daemonCalls.filter(call => call.endpoint === '/proposals');
    assert.equal(retry.body.requestId, recorded.body.requestId, 'An ambiguous retry must address the same review');
    assert.equal(recorded.userToken, true);
    assert.deepEqual(recorded.body.frame, JSON.parse(proposal));

    // Leave the auth session in place and withdraw its server role, as an actual operator revocation would do.
    revoke();
    await button(desk, 'Refresh controls').click();
    await desk.getByRole('alert').filter({ hasText: 'Verified operator access is required' }).waitFor();
    assert.equal(await desk.getByLabel('Operator proposal JSON').inputValue(), '');
    assert.equal(await desk.getByRole('region', { name: 'Recorded decision' }).count(), 0);
    await page.reload();
    await desk.getByRole('heading', { name: 'Daemon Capital', exact: true }).waitFor();
    assert.equal(await button(desk, 'Operator review').count(), 0);
    assert.ok(!(await desk.innerText()).includes(fixtureReason));
    assert.deepEqual(daemonCalls.filter(call => call.method === 'POST').map(call => call.body.action ?? call.endpoint), ['heartbeat', 'halt', 'restart', '/proposals', '/proposals']);
    assert.deepEqual(deniedExternal.filter(x => x.startsWith('POST ')), []);
    assert.deepEqual(pageErrors, []);
  } finally { await page.close(); }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    await publicChecks(browser);
    await operatorChecks(browser);
    console.log('PASS Daemon Capital public replay, delayed redacted audit, operator controls, role revocation and mobile layout.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
