/* Local fixture build only. Every off-origin request is intercepted. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { setOperatorSession } = require('./operator-session.cjs');

const app = new URL(process.env.APP_URL || 'http://127.0.0.1:5174');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(app.hostname));
const receipt = {
  scope: 'all_recorded_verified_merchant_receipts', network: 'eip155:8453', asset: 'USDC', assetDecimals: 6,
  verifiedCalls: 3, uniqueBuyerWallets: 2, repeatBuyerWallets: 1, grossUsdcAtomic: '1250000',
};
const manifest = {
  verifiedJobs: { version: 'rise-verified-job/v1', chainId: 8453, assetDecimals: 6,
    asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', admission: 'closed', minimumStakeAtomic: '440000' },
  links: { reputation: 'https://example.test/functions/v1/agent-merchant/reputation' },
};

async function intercept(page, operator) {
  page.setDefaultTimeout(8000);
  const privateReads = [];
  const publicReads = [];
  const failures = [];
  const unexpectedWrites = [];
  let old = false;
  page.on('pageerror', error => failures.push(error.message));
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*', async route => {
    const req = route.request();
    const target = new URL(req.url());
    if (target.origin === app.origin) return route.continue();
    const p = target.pathname, now = Date.now();
    const iso = mins => new Date(now + mins * 60_000).toISOString();
    let body = [];
    if (req.method() !== 'OPTIONS') {
      if (p.endsWith('/rpc/is_app_operator')) body = operator;
      else if (p.endsWith('/rpc/rise_omni_control')) {
        privateReads.push(req.postDataJSON());
        body = {
          pending: false, failures: 0, latestOutcome: 'complete', nextRunAt: iso(20), lastSuccessAt: iso(old ? -181 : -5),
          latestEvidence: { listingsChecked: 5, reviewCandidates: [{ title: 'Fixture lead', slug: 'fixture-lead', deadline: iso(60) }], humanReviewCandidates: [] },
          headlessBridge: { source: 'moltjobs', mode: 'discovery_only', submissionsEnabled: false, outcome: 'complete',
            lastCompletedAt: iso(old ? -180 : -2), nextRunAt: iso(58),
            report: { checked: 10, notClientBid: 2, invalid: 0, duplicateRows: 1, unfunded: 4, providerFunded: 3 } },
        };
      } else if (p.endsWith('/agent-merchant/reputation') || p.endsWith('/agent-merchant/manifest')) {
        publicReads.push(req.method() + ' ' + p);
        body = p.endsWith('/manifest') ? manifest : receipt;
      } else if (p.endsWith('/rpc/rise_console_snapshot')) body = {
        lanes: Object.fromEntries(['intake','settlement','queue','payouts'].map(id => [id, { held:false, state:'running' }])),
        agents: [], alerts: [], recordedJobs: 0, asOf: iso(0),
      };
      else if (!['GET','HEAD'].includes(req.method())) unexpectedWrites.push(req.method() + ' ' + p);
    }
    return route.fulfill({ json: body, headers: {
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'OPTIONS,GET,HEAD,POST',
    } });
  });
  return { privateReads, publicReads, failures, unexpectedWrites, age: () => { old = true; } };
}

async function publicRoster(browser) {
  const page = await browser.newPage({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });
  try {
    const fx = await intercept(page, false);
    await page.goto(new URL('#play', app).href);
    const trigger = page.getByRole('button', { name: 'Use X-Men powers', exact: true });
    await trigger.focus();
    await trigger.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'X-Men powers' });
    await dialog.waitFor();
    const search = dialog.getByRole('searchbox', { name: 'Search roster' });
    await dialog.getByLabel('Team or lineup').selectOption('Original X-Men');
    await search.fill('Scott beams');
    await dialog.getByRole('heading', { name: 'Cyclops', exact: true }).waitFor();
    assert.equal(await dialog.getByLabel('Member', { exact: true }).inputValue(), 'cyclops');
    const memberAction = dialog.getByRole('button', { name: /Read the minimum job stake/ });
    assert.match(await memberAction.textContent(), /Plays one move/);
    await memberAction.click();
    await dialog.getByRole('region', { name: 'Operation result' }).getByText('Verified', { exact: true }).waitFor();
    // A complete lineup still uses the whole team when the search points at one member.
    const publicCount = fx.publicReads.length;
    await dialog.getByRole('button', { name: /Run team operation/i }).click();
    await dialog.getByText(/All \d+ team readings verified/).waitFor();
    assert.ok(fx.publicReads.length > publicCount, 'the team must perform a fresh operation');
    const combo = dialog.getByRole('button', { name: 'Fastball Special', exact: true });
    assert.equal(await combo.count(), 0, 'the original lineup lacks the required duo');
    await dialog.getByLabel('Team or lineup').selectOption('Giant-Size rescue squad (1975)');
    await combo.click();
    await dialog.getByText(/Fastball Special · All 3 team readings verified/).waitFor();
    assert.ok(fx.publicReads.every(read => read.startsWith('GET ')));
    assert.deepEqual(fx.privateReads, []);
    await search.fill('zz-no-such-x-man');
    await dialog.getByText('No members match these filters.').waitFor();
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
    await trigger.press('Enter');
    await page.getByRole('button', { name: 'Close X-Men powers' }).click();
    assert.deepEqual(fx.unexpectedWrites, []);
    assert.deepEqual(fx.failures, []);
  } finally { await page.close(); }
}

async function operatorRoster(browser) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 } });
  try {
    await page.addInitScript(setOperatorSession);
    const fx = await intercept(page, true);
    await page.goto(new URL('#x-men', app).href);
    const station = page.getByRole('region', { name: 'X-Men powers' });
    await station.getByRole('searchbox').fill('Cyclops');
    await station.getByRole('heading', { name: 'Cyclops', exact: true }).waitFor();
    const activate = station.getByRole('button', { name: 'Prioritize a deadline' });
    await activate.click();
    const result = station.getByRole('region', { name: 'Operation result' });
    await result.getByText('Verified', { exact: true }).waitFor();
    fx.age();
    await activate.click();
    await result.getByText('Historical', { exact: true }).waitFor();
    assert.deepEqual(fx.privateReads, [{ run_now:false },{ run_now:false }]);
    assert.deepEqual(fx.unexpectedWrites, []);
    assert.deepEqual(fx.failures, []);
  } finally { await page.close(); }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox','--disable-dev-shm-usage'] });
  try {
    await publicRoster(browser);
    await operatorRoster(browser);
    console.log('PASS X-Men roster: public team and single operations, mobile filters, dialog focus, operator verified and stale results.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
