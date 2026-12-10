/* Operator-only Hedge Desk browser regression. Every non-local HTTP and WebSocket request is intercepted. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const base = new URL(process.env.APP_URL || 'http://127.0.0.1:5197');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname), 'Point the fixture at a local Bolt build, not production');
const origin = new URL(process.env.FIXTURE_SUPABASE_URL || 'https://bydbweyercozwdxcbase.supabase.co').origin;
assert.notEqual(origin, base.origin, 'Fixture account and app origins must be distinct for isolation');
const projectRef = new URL(origin).hostname.split('.')[0];
const exchange = 'https://api.exchange.coinbase.com';
const user = '00000000-0000-4000-8000-000000000001';
const DAY = 86_400_000;
const usdPrices = { BTCUSD: 48_000, ETHUSD: 2_400 };
const stamp = new Date().toISOString();
const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' + Buffer.from(JSON.stringify({
  sub: user, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 7200,
})).toString('base64url') + '.fixture';
const deskViewport = { width: 1440, height: 960 };
const touchViewport = { width: 600, height: 960 };
const phoneViewport = { width: 390, height: 844 };
const screenshotDir = process.env.HEDGE_SCREENSHOTS;
const tab = (page, label, selected) => page.getByRole('tablist', { name: 'RISE Deck sections', exact: true })
  .getByRole('tab', { name: label, exact: true, ...(selected === undefined ? {} : { selected }) });
const panel = page => page.getByRole('tabpanel', { name: 'HOUSE', exact: true });
const btn = (scope, label) => scope.getByRole('button', { name: label, exact: true });
const fixtureBalances = [
  { asset: 'BTC', free: 0.25, locked: 0.125 },
  { asset: 'ETH', free: 2, locked: 0.5 },
  { asset: 'USD', free: 1000, locked: 0 },
  // A real-looking balance without a matching fixture USD quote, not a zero-value asset.
  { asset: 'SOL', free: 0.5, locked: 0.25 },
];
const lanes = Object.fromEntries(['intake', 'settlement', 'queue', 'payouts'].map(lane => [
  lane,
  { held: false, state: ['intake', 'queue'].includes(lane) ? 'running' : 'unknown', changedAt: stamp },
]));

/** Coinbase daily candles: [time(s), low, high, open, close, volume], newest first, including today's open candle. */
function candles(symbol, limit) {
  const recent = Math.floor(Date.now() / DAY) * DAY;
  const lastPrice = usdPrices[symbol] ?? 110;
  return Array.from({ length: limit }, (_, index) => {
    const start = recent - (limit - 1 - index) * DAY;
    const price = lastPrice * (0.87 + index * 0.0013 + 0.018 * Math.sin(index / 4));
    return [start / 1000, price * 0.99, price * 1.01, price * 0.998, price, 850];
  }).reverse();
}
const asDecimal = value => String(value);
const tickerProduct = endpoint => /^\/products\/([A-Z0-9]+)-USD\/ticker$/.exec(endpoint)?.[1];
const candleProduct = endpoint => /^\/products\/([A-Z0-9]+)-USD\/candles$/.exec(endpoint)?.[1];

async function fixture(browser, viewport, { linked = true, isOperator = true } = {}) {
  const page = await browser.newPage({ viewport, hasTouch: viewport.width <= 600, serviceWorkers: 'block' });
  page.setDefaultTimeout(10_000);
  let accountLinked = linked;
  const observed = { pageErrors: [], writes: [], account: [], balances: [], public: [], unexpected: [], decisions: [] };
  let oppStatus = 'found';
  page.on('pageerror', error => observed.pageErrors.push(error.message));
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.addInitScript(({ token, id, ref }) => {
    localStorage.setItem('sb-' + ref + '-auth-token', JSON.stringify({
      access_token: token, refresh_token: 'fixture', token_type: 'bearer',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id, email: 'operator@example.invalid' },
    }));
  }, { token: jwt, id: user, ref: projectRef });

  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    const endpoint = url.pathname;
    if (url.origin === base.origin && (method === 'GET' || method === 'HEAD')) return route.continue();
    const headers = {
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Expose-Headers': 'Content-Range',
      'Content-Range': '*/0',
    };
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const isReadOnlyRpc = url.origin === origin && /^\/rest\/v1\/rpc\/(is_app_operator|rise_console_snapshot)$/.test(endpoint);
    // The only allowed write: an operator's explicit decision on a God-Mutant opportunity (recorded and asserted).
    const isDecision = url.origin === origin && method === 'POST' && endpoint.endsWith('/functions/v1/god-mutant/opportunity');
    if (method !== 'GET' && !(isReadOnlyRpc && method === 'POST') && !isDecision) {
      observed.writes.push(method + ' ' + url.origin + endpoint);
      return route.abort();
    }
    const reply = (json, status = 200) => route.fulfill({ headers, json, status });

    if (url.origin === origin) {
      if (endpoint.endsWith('/rpc/is_app_operator')) return reply(isOperator);
      if (endpoint.endsWith('/rpc/rise_console_snapshot')) return reply({ asOf: stamp, recordedJobs: 0, agents: [], lanes, alerts: [] });
      if (endpoint.endsWith('/rise_console_events')) return reply([]);
      if (endpoint.endsWith('/rise-wallet-state')) return reply({ status: 'unbound' });
      if (endpoint.endsWith('/agent-merchant/manifest')) return reply({
        verifiedJobs: { chainId: 8453, admission: 'closed', escrowWallet: null, feeBps: 250, feeFloorAtomic: '20000', minimumStakeAtomic: '440000' },
      });
      if (endpoint.endsWith('/agent-merchant/reputation')) return reply({
        network: 'eip155:8453', asset: 'USDC', assetDecimals: 6, verifiedCalls: 0,
        uniqueBuyerWallets: 0, repeatBuyerWallets: 0, grossUsdcAtomic: '0',
      });
      if (endpoint.endsWith('/functions/v1/nitrous')) return reply({ stopped: false, pack: null, creditsAvailable: 0, merchant: [], routerRuns: [] });
    }

    if (url.origin === origin && endpoint.endsWith('/functions/v1/god-mutant/opportunity') && method === 'POST') {
      const body = JSON.parse(req.postData() || '{}');
      observed.decisions.push(body);
      if (body.status === 'approved') oppStatus = 'approved';
      return reply({ ok: true, id: body.id, status: body.status });
    }
    if (url.origin === origin && endpoint.endsWith('/functions/v1/god-mutant/status')) {
      return reply({ ok: true, fetchedAt: stamp, latest: { id: 'scout-494000', status: 'done', attempts: 1, error: null, updatedAt: stamp },
        leads: [{ slug: 'alpha-bounty', title: 'Alpha agent bounty', token: 'USDC', reward: 500, deadline: new Date(Date.now() + 5 * DAY).toISOString() }],
        samples: 6, forecast: { estimate: 1.6, rmse: 0.4, samples: 6 }, recent: [],
        ops: { health: 'healthy', lastRunAt: stamp, jobs: { done: 6, failed: 1, recovered: 1, windowHours: 6 }, opportunities: { found: 1, approved: 0, skipped: 2 },
          verifiedRevenue: {}, operatingCost: '$0 — public feed, no paid APIs or services' },
        opportunities: [{ id: '11111111-1111-4111-8111-111111111111', url: 'https://superteam.fun/earn/listing/poster-design', title: 'Poster design contest',
          sponsor: 'Sponsor', reward: 500, token: 'USDC', deadline: new Date(Date.now() + 9 * DAY).toISOString(), submissions: 40,
          fitLabel: 'visual design', score: 34.3, status: oppStatus, submissionUrl: null }] });
    }

    if (url.origin === origin && endpoint.endsWith('/functions/v1/exchange-balances/balances')) {
      // One read-only Coinbase readback serves both the portfolio and the balance panel.
      const call = { method, endpoint, authorized: req.headers().authorization === 'Bearer ' + jwt };
      observed.account.push(call);
      observed.balances.push(call);
      if (!accountLinked) return reply({ ok: false, error: 'Exchange balances are unavailable.' }, 503);
      const balances = fixtureBalances.map(({ asset, free, locked }) => ({
        exchange: 'coinbase', asset, free: asDecimal(free), locked: asDecimal(locked), total: asDecimal(free + locked),
      }));
      return reply({ ok: true, fetchedAt: stamp, exchanges: [{ exchange: 'coinbase', status: 'ready', balances }], balances });
    }

    if (url.origin === exchange) {
      observed.public.push({
        endpoint, query: url.search, authorization: req.headers().authorization ?? null, apikey: req.headers().apikey ?? null,
      });
      const tickerAsset = tickerProduct(endpoint);
      if (tickerAsset) {
        const lastPrice = usdPrices[tickerAsset + 'USD'];
        // SOL deliberately has no USD quote in this fixture, exercising the partial-mark path.
        return lastPrice ? reply({ price: String(lastPrice), time: new Date().toISOString() }) : reply({ message: 'NotFound' }, 404);
      }
      const candleAsset = candleProduct(endpoint);
      if (candleAsset && ['BTC', 'ETH', 'SOL'].includes(candleAsset) && url.searchParams.get('granularity') === '86400') {
        return reply(candles(candleAsset + 'USD', 91));
      }
    }

    if (!['font', 'stylesheet', 'image'].includes(req.resourceType())) observed.unexpected.push(method + ' ' + url.origin + endpoint);
    return route.abort();
  });

  await page.goto(base.href);
  return { page, observed, recoverAccount: () => { accountLinked = true; } };
}

async function openHouse(page, touch) {
  const command = tab(page, 'COMMAND', true);
  await command.waitFor();
  const rail = page.getByRole('tablist', { name: 'RISE Deck sections', exact: true });
  assert.equal(await rail.getByRole('tab').count(), 17);
  const initial = await page.evaluate(() => ({ href: location.href, timeOrigin: performance.timeOrigin }));
  if (touch) await tab(page, 'HOUSE').tap();
  else {
    await command.focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  }
  await tab(page, 'HOUSE', true).waitFor();
  await panel(page).waitFor();
  assert.deepEqual(await page.evaluate(() => ({ href: location.href, timeOrigin: performance.timeOrigin })), initial, 'House must stay in the original document and URL');
  return panel(page);
}

async function assertNoOverflow(page, label) {
  const { viewport, rendered } = await page.evaluate(() => ({
    viewport: window.innerWidth, rendered: document.documentElement.scrollWidth,
  }));
  assert.ok(rendered <= viewport + 1, label + ': horizontal document overflow');
}
function assertReadOnly(observed) {
  assert.deepEqual(observed.pageErrors, []);
  assert.deepEqual(observed.writes, [], 'Requests capable of mutating state are blocked and fail the fixture');
  assert.deepEqual(observed.unexpected, [], 'Only read-only allowlisted project and public market requests are expected');
  assert.ok(observed.account.every(call => call.method === 'GET' && call.authorized), 'Account reads must carry the operator session');
  assert.ok(observed.balances.every(call => call.method === 'GET' && call.authorized), 'Balance reads must carry the operator session');
  assert.ok(observed.public.every(call => call.authorization === null && call.apikey === null), 'Public market data cannot receive an operator header or app key');
}
async function capture(page, name) {
  if (!screenshotDir) return;
  await fs.mkdir(screenshotDir, { recursive: true });
  await page.screenshot({ path: path.join(screenshotDir, name + '.png'), animations: 'disabled' });
}

function regexLiteral(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function adjacentMetric(desk, label, amount) {
  const name = desk.getByText(label, { exact: true }).first();
  await name.waitFor();
  const absolute = Math.abs(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const amountPattern = new RegExp((amount < 0 ? '[-−]\\s*' : '(?:[+]\\s*)?') + '\\$\\s*' + regexLiteral(absolute) + '(?!\\d)');
  // A refresh re-reads the account asynchronously: wait for the readout to settle, then assert.
  const read = () => name.evaluate(node => node.closest('dt')?.nextElementSibling?.textContent ?? '');
  let readout = await read();
  for (const deadline = Date.now() + 8_000; !amountPattern.test(readout) && Date.now() < deadline;) {
    await new Promise(resolve => setTimeout(resolve, 100));
    readout = await read();
  }
  assert.match(readout, amountPattern, label + ' must reflect the fixture calculation');
}

async function verifyLinked(browser, viewport) {
  const { page, observed } = await fixture(browser, viewport);
  const touch = viewport.width <= 600;
  const section = await openHouse(page, touch);
  const desk = section.getByRole('region', { name: 'Hedge Desk', exact: true });
  await desk.getByRole('heading', { name: 'Hedge Desk', exact: true }).waitFor();
  assert.equal(await desk.getByRole('button', { name: /^(Buy|Sell|Place order|Withdraw|Execute hedge)\b/i }).count(), 0);
  for (const label of ['Market price history', 'Holdings', 'Asset allocation', 'Stress test']) {
    await desk.getByRole('heading', { name: label, exact: true }).waitFor();
  }
  assert.match(await desk.innerText(), /read.only/i);
  const legion = desk.getByRole('region', { name: 'Legion and Manhattan' });
  await legion.getByText('Legion worker scout-494000: done. Next-scan lead estimate 1.6 ± 0.4 from 6 scans.').waitFor();
  assert.match(await legion.getByRole('list', { name: 'Opportunity leads for human review' }).innerText(), /Alpha agent bounty — 500 USDC listed/);
  const opsMetrics = legion.getByLabel('God-Mutant operations');
  // textContent: narrow layouts hide the small notes by design; the figures must still be present.
  assert.match(await opsMetrics.evaluate(el => el.textContent.replace(/\s+/g, ' ')), /Worker health\s*Healthy[\s\S]*Jobs completed\s*6[\s\S]*1 recovered[\s\S]*Revenue received\s*0 — nothing verified paid yet[\s\S]*Operating cost\s*\$0/);
  const opps = legion.getByRole('list', { name: 'Paid opportunities for review' });
  assert.match(await opps.innerText(), /Poster design contest[\s\S]*500 USDC · Sponsor · 9 days left · 40 entries · visual design · score 34\.3 · found/);
  assert.deepEqual(observed.decisions, [], 'Nothing is decided without a click');
  await opps.getByRole('button', { name: 'Approve' }).click();
  await opps.getByText(/· approved$/).waitFor();
  assert.deepEqual(observed.decisions, [{ id: '11111111-1111-4111-8111-111111111111', status: 'approved' }]);
  await opps.getByRole('button', { name: 'Mark submitted' }).click();
  await opps.getByRole('alert').getByText('Paste the https link to your entry first.').waitFor();
  assert.equal(observed.decisions.length, 1, 'Submitted is never recorded without the entry link');
  await adjacentMetric(desk, 'Marked subtotal', 25_000);
  await desk.getByText('1 unpriced · excluded', { exact: true }).waitFor();
  const metricColumns = await desk.locator('.hd-metrics').evaluate(grid => getComputedStyle(grid).gridTemplateColumns.split(' ').length);
  assert.equal(metricColumns, viewport.width <= 600 ? 2 : 4, 'Portfolio metric layout must use the intended column count');
  const lineCounts = await desk.locator('.hd-metrics dd').evaluateAll(values => values.map(value => {
    const range = document.createRange();
    range.selectNodeContents(value);
    return range.getClientRects().length;
  }));
  assert.deepEqual(lineCounts, [1, 1, 1, 1], 'A currency figure must not break into multiple lines');
  assert.match(await desk.locator('.hd-holdings').getByRole('row', { name: /^SOL\b/ }).innerText(), /unpriced/i, 'Unquoted holdings must remain visible and labelled unpriced');
  assert.equal(await desk.getByText('Spot portfolio value', { exact: true }).count(), 0);
  const inspect = desk.getByRole('slider', { name: 'Inspect chart point', exact: true });
  await inspect.waitFor();
  assert.match(await desk.getByRole('region', { name: 'Market price history', exact: true }).innerText(), /not portfolio performance/i);
  if (viewport.width === 390) {
    const bounds = await desk.evaluate(element => ({
      closeBottom: element.querySelector('.hd-tape').getBoundingClientRect().bottom,
      lineTop: element.querySelector('.hd-price-line').getBoundingClientRect().top,
      lineBottom: element.querySelector('.hd-price-line').getBoundingClientRect().bottom,
      railTop: document.querySelector('.oracle-dock').getBoundingClientRect().top,
      viewportBottom: innerHeight,
    }));
    assert.ok(bounds.closeBottom < bounds.railTop && bounds.lineBottom <= bounds.railTop && bounds.railTop < bounds.viewportBottom,
      'Daily close and chart path must both be in the first 390px viewport above the Oracle rail: ' + JSON.stringify(bounds));
  }
  await capture(page, 'hedge-desk-' + viewport.width);

  const click = target => touch ? target.tap() : target.click();
  const candleReads = () => observed.public.filter(call => candleProduct(call.endpoint));
  const readsBeforeRange = candleReads().length;
  await click(btn(desk, '7D'));
  assert.equal(await btn(desk, '7D').getAttribute('aria-pressed'), 'true');
  await inspect.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  const inspected = Number(await inspect.inputValue());
  assert.ok(inspected >= 0 && inspected < 7, '7-day chart must allow keyboard inspection of only its visible points');
  await click(btn(desk, '90D'));
  assert.equal(await btn(desk, '90D').getAttribute('aria-pressed'), 'true');
  assert.equal(candleReads().length, readsBeforeRange, 'Range changes slice existing closed candles rather than refetching');
  const assetCandle = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.origin === exchange && url.pathname === '/products/ETH-USD/candles';
  });
  await click(btn(desk, 'ETH/USD'));
  await assetCandle;
  assert.equal(await btn(desk, 'ETH/USD').getAttribute('aria-pressed'), 'true');

  const input = name => desk.getByRole('spinbutton', { name, exact: true });
  await input('Exposure reduction (%)').fill('50');
  await input('Market shock (%)').fill('-10');
  await input('Estimated cost (bps)').fill('25');
  await adjacentMetric(desk, 'Baseline P&L', -2400);
  await adjacentMetric(desk, 'Scenario P&L', -1581);
  await adjacentMetric(desk, 'Exposure reduced', 8400);
  await adjacentMetric(desk, 'Estimated cost', 21);
  await adjacentMetric(desk, 'Scenario difference', 819);
  await input('Estimated cost (bps)').fill('1001');
  await desk.getByText(/whole conversion costs of 0–1,000 bps/i).waitFor();
  assert.equal(await desk.getByText('Scenario difference', { exact: true }).count(), 0, 'Out-of-range assumptions cannot leave a stale result visible');
  await input('Estimated cost (bps)').fill('25');
  await assertNoOverflow(page, viewport.width + 'px House panel');
  assert.ok(observed.account.length > 0 && observed.account.length < 3, 'Load the existing account read once, without a background loop');
  assert.ok(observed.public.filter(call => call.endpoint === '/products/BTC-USD/ticker').length === 1);
  const countsBeforeRefresh = { account: observed.account.length, tickers: observed.public.filter(call => call.endpoint === '/products/BTC-USD/ticker').length };
  const refreshedAccount = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/functions/v1/exchange-balances/balances'));
  const refreshedMarket = page.waitForResponse(response => new URL(response.url()).pathname === '/products/BTC-USD/ticker');
  await click(btn(desk, 'Refresh hedge data'));
  await Promise.all([refreshedAccount, refreshedMarket]);
  assert.equal(observed.account.length, countsBeforeRefresh.account + 1);
  assert.equal(observed.public.filter(call => call.endpoint === '/products/BTC-USD/ticker').length, countsBeforeRefresh.tickers + 1);
  await click(btn(desk, 'Rail policy'));
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Rail policy');
  await section.getByText('Published fee floor', { exact: true }).waitFor();
  const oracle = btn(page, 'Open Oracle');
  assert.equal(await oracle.evaluate(button => getComputedStyle(button.closest('aside')).position), touch ? 'relative' : 'fixed');
  await click(oracle);
  await page.getByRole('textbox', { name: 'Your direction', exact: true }).fill('open wallets');
  await click(btn(page, 'Send'));
  await tab(page, 'WALLETS', true).waitFor();
  await click(btn(page, 'Hide Oracle'));
  assertReadOnly(observed);
  console.log('PASS fixture Hedge Desk ' + viewport.width + 'px: partial USD mark, chart/range/keyboard, locked-capital scenario, refresh, rail-policy focus, zero writes, no document overflow');
}

async function verifyUnavailable(browser) {
  const { page, observed, recoverAccount } = await fixture(browser, touchViewport, { linked: false });
  const section = await openHouse(page, true);
  const desk = section.getByRole('region', { name: 'Hedge Desk', exact: true });
  await desk.getByRole('heading', { name: 'Hedge Desk', exact: true }).waitFor();
  await desk.getByText(/account unavailable|balances (?:are )?unavailable|not connected|account not linked|exchange unavailable|account could not be read/i).first().waitFor();
  const text = await desk.innerText();
  assert.doesNotMatch(text, /\$25,000|\$0\.00/, 'Missing balance snapshot never shows seeded or zero holdings');
  await desk.getByRole('heading', { name: 'Market price history', exact: true }).waitFor();
  await desk.getByRole('slider', { name: 'Inspect chart point', exact: true }).waitFor();
  assert.ok(observed.account.length > 0);
  await capture(page, 'hedge-desk-offline-600');
  recoverAccount();
  await btn(desk, 'Refresh hedge data').tap();
  await adjacentMetric(desk, 'Marked subtotal', 25_000);
  assertReadOnly(observed);
  console.log('PASS fixture Hedge Desk unavailable and recovery: no fake holdings when account read fails, quote chart remains usable, one read-only refresh recovers');
}

async function verifyDenied(browser) {
  const { page, observed } = await fixture(browser, touchViewport, { isOperator: false });
  await page.getByRole('heading', { name: 'Operator access required', exact: true }).waitFor();
  assert.equal(await tab(page, 'HOUSE').count(), 0);
  assert.deepEqual(observed.account, []);
  assert.deepEqual(observed.balances, []);
  assert.deepEqual(observed.public, []);
  assertReadOnly(observed);
  console.log('PASS fixture Hedge Desk denied: no protected account or market requests for non-operator');
}

async function run(test) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--single-process'],
  });
  try {
    await test(browser);
  } finally {
    await browser.close();
  }
}

(async () => {
  await run(browser => verifyLinked(browser, deskViewport));
  await run(browser => verifyLinked(browser, touchViewport));
  await run(browser => verifyLinked(browser, phoneViewport));
  await run(verifyUnavailable);
  await run(verifyDenied);
})().catch(error => { console.error(error); process.exitCode = 1; });
