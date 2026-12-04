/* Evidence-tab smoke. Use a local build with VITE_SUPABASE_ANON_KEY=fixture-only; all provider requests are intercepted. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const base = new URL(process.env.APP_URL || 'http://127.0.0.1:5174');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname));
const user = '00000000-0000-4000-8000-000000000001';
const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' + Buffer.from(JSON.stringify({ sub: user, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 7200 })).toString('base64url') + '.fixture';
const origin = 'https://bydbweyercozwdxcbase.supabase.co';
const stamp = new Date().toISOString();
const txHash = '0x' + '4'.repeat(64);
const job = (id, state, attempts) => ({ id, state, attempts, sellerId: 'fixture-seller', verifierId: 'fixture-verifier', priceMinor: 10_000, asset: 'USDC', deadline: stamp, createdAt: stamp });

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--single-process'] });
  try {
    const page = await browser.newPage({ viewport: { width: 600, height: 960 }, hasTouch: true });
    page.setDefaultTimeout(10_000);
    const errors = [], controls = [];
    let acknowledged = null;
    page.on('pageerror', err => errors.push(err.message));
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.addInitScript(({ jwt, user }) => {
      localStorage.setItem('sb-bydbweyercozwdxcbase-auth-token', JSON.stringify({ access_token: jwt, refresh_token: 'fixture', token_type: 'bearer', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, email: 'operator@example.invalid' } }));
      window.evidenceLinks = [];
      window.open = url => { window.evidenceLinks.push(url); return null; };
    }, { jwt, user });
    await page.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin === base.origin) return route.continue();
      const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Expose-Headers': 'Content-Range', 'Content-Range': '*/1' };
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (url.origin !== origin) return route.abort();
      let body;
      const path = url.pathname;
      if (path.endsWith('/is_app_operator')) body = true;
      else if (path.endsWith('/rise-wallet-state')) body = { status: 'unbound' };
      else if (path.endsWith('/rise_console_snapshot')) body = {
        asOf: stamp, recordedJobs: 1, agents: [],
        lanes: Object.fromEntries(['intake','settlement','queue','payouts'].map(l => [l,{ held: false, state: ['intake','queue'].includes(l) ? 'running' : 'unknown', changedAt: stamp }])),
        alerts: [{ id: 123, kind: 'lease_expired', message: 'Fixture alert', created_at: stamp, job_id: 'fixture-delivered-job', acknowledged_at: acknowledged }],
      };
      else if (path.endsWith('/rise_console_control')) {
        controls.push(req.postDataJSON());
        acknowledged = stamp;
        body = { recorded: true };
      }
      else if (path.endsWith('/rise_console_events')) body = [{ seq: 2, at: stamp, job: { id: 'fixture-delivered-job', state: 'executing', endpoint: 'reconcile', amountAtomic: 10_000, createdAt: stamp } }];
      else if (path.endsWith('/agent-merchant/manifest')) body = { verifiedJobs: { chainId: 8453, feeBps: 250, admission: 'closed', escrowWallet: null, minimumStakeAtomic: '440000', feeFloorAtomic: '20000' } };
      else if (path.endsWith('/agent-merchant/reputation')) body = { network: 'eip155:8453', asset: 'USDC', assetDecimals: 6, verifiedCalls: 1, uniqueBuyerWallets: 1, repeatBuyerWallets: 0, grossUsdcAtomic: '10000' };
      else if (path.endsWith('/nitrous') && req.method() === 'GET') body = {
        stopped: false, creditsAvailable: 0, pack: null, merchant: [], routerRuns: [],
        operations: {
          jobs: [job('fixture-delivered-job','delivered',2), job('fixture-leased-job','leased',1), job('fixture-queued-job','queued',0), job('fixture-proposed-job','proposed',0),
            ...Array.from({ length: 21 }, (_, i) => job('history-' + i,'verified',1)), job('outside-snapshot','queued',0)],
          messages: [{ jobId: 'fixture-leased-job', kind: 'lease', payload: { leaseUntil: stamp } }],
          roles: [{ id: 'fixture-seller', label: 'Fixture Seller' }, { id: 'fixture-verifier', label: 'Fixture Verifier' }], stats: { verified: 21, failed: 0, disputed: 0 },
        },
        ledger: { baseConfirmedMinor: 10_000, baseInternalProofMinor: 10_000, baseUnclassifiedMinor: 0, stripePackGrossCents: 500, refundedOrHeldPacks: 0,
          merchantReceipts: [{ transaction_hash: txHash, settled_at: stamp, amount_minor: 10_000, origin: 'internal_proof' }] },
      };
      if (body === undefined) return route.abort();
      return route.fulfill({ headers, json: body });
    });
    await page.goto(base.href);
    async function open(label) {
      await page.getByRole('tab', { name: label, exact: true }).tap();
      const panel = page.getByRole('tabpanel', { name: label, exact: true });
      await panel.waitFor();
      return panel;
    }
    const sales = await open('SALES');
    assert.equal(await sales.getByRole('link', { name: 'Shop RISE on Fourthwall' }).getAttribute('href'), 'https://rise-streetwear-shop.fourthwall.com');
    assert.equal(await sales.getByRole('link', { name: 'Open buyer catalog' }).getAttribute('href'), origin + '/functions/v1/rise-buyer-catalog');
    const wallet = await open('WALLETS');
    await wallet.getByText('NO DATA · Wallet custody is unconfirmed.').waitFor();
    assert.equal(await wallet.getByRole('button', { name: 'Copy operator wallet address', exact: true }).isDisabled(), true);
    const queue = await open('QUEUE');
    const delivery = queue.getByRole('listitem').filter({ hasText: 'fixture-delivered-job' });
    await delivery.getByText('awaiting verification', { exact: true }).waitFor();
    await delivery.getByText('Fixture Verifier', { exact: true }).waitFor();
    assert.match(await delivery.innerText(), /Lease attempts\s+2/);
    await queue.getByRole('listitem').filter({ hasText: 'fixture-leased-job' }).getByText('Lease expiry from recent messages').waitFor();
    assert.match(await queue.innerText(), /Jobs in this snapshot\s+25/);
    assert.match(await queue.innerText(), /Awaiting verification\s+1/);
    assert.equal(await queue.getByText('outside-snapshot').count(), 0);
    await queue.getByRole('button', { name: 'Open STREAM', exact: true }).tap();
    await page.getByRole('tabpanel', { name: 'STREAM' }).waitFor();
    const verifier = await open('VERIFIER');
    assert.equal(await verifier.getByRole('button', { name: 'Verify receipt signature' }).isDisabled(), true);
    const contracts = (await open('CONTRACTS')).getByRole('region', { name: 'Published contracts' });
    await contracts.getByText('CLOSED', { exact: true }).waitFor();
    assert.match(await contracts.innerText(), /Published fee floor · USDC\s+0\.02/);
    assert.match(await contracts.innerText(), /Fee at minimum stake · USDC\s+0\.02/);
    await contracts.getByRole('button', { name: 'Open discovery JSON' }).tap();
    await contracts.getByRole('button', { name: 'Open merchant manifest' }).tap();
    const reputation = await open('REPUTATION');
    await reputation.getByText('0.010000', { exact: true }).waitFor();
    await reputation.getByRole('button', { name: 'Open reputation JSON' }).tap();
    assert.deepEqual(await page.evaluate(() => window.evidenceLinks), ['/.well-known/agent.json', origin + '/functions/v1/agent-merchant/manifest', origin + '/functions/v1/agent-merchant/reputation']);
    const alerts = await open('ALERTS');
    const ack = alerts.getByRole('button', { name: 'Acknowledge alert 123' });
    await ack.tap();
    await alerts.getByText('Read', { exact: true }).waitFor();
    assert.equal(await ack.isDisabled(), true);
    await alerts.getByRole('button', { name: 'Search job fixture-delivered-job' }).tap();
    const stream = page.getByRole('tabpanel', { name: 'STREAM' });
    await stream.getByRole('textbox').waitFor();
    assert.equal(await stream.getByRole('textbox').inputValue(), 'fixture-delivered-job');
    const ledger = await open('LEDGER');
    await ledger.getByText('$5.00', { exact: true }).waitFor();
    assert.equal(await ledger.getByRole('link', { name: /Base receipt/ }).getAttribute('href'), 'https://basescan.org/tx/' + txHash);
    const runbook = await open('RUNBOOK');
    const download = page.waitForEvent('download');
    await runbook.getByRole('button', { name: 'Export scorecard CSV' }).tap();
    const csv = await download;
    assert.equal(csv.suggestedFilename(), 'rise-scorecard.csv');
    assert.match(require('node:fs').readFileSync(await csv.path(), 'utf8'), /Fee revenue · USDC,0.00,BASE_USDC/);
    assert.deepEqual(controls, [{ action: 'read_alert', args: { alertId: 123 } }]);
    assert.deepEqual(errors, []);
    console.log('PASS evidence fixture: unbound wallet, bounded queue and verifier wait, closed contracts, public reputation, alert acknowledgement/readback, Base and Stripe separation, and scorecard CSV');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
