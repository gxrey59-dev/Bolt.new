/* Run with a dev server and Playwright installed: node scripts/browser-smoke.cjs.
   Every non-local request is intercepted; this suite never contacts live services. */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { setOperatorSession } = require('../tests/browser/operator-session.cjs');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport });
      page.setDefaultTimeout(15_000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      let offline = false;
      await page.routeWebSocket('**/*', socket => socket.close());
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (['127.0.0.1', 'localhost'].includes(url.hostname)) return route.continue();
        let body = [];
        let status = 200;
        if (url.pathname.endsWith('/rpc/is_app_operator')) body = true;
        if (url.pathname.endsWith('/rpc/rise_scanner_heartbeat')) {
          status = offline ? 503 : 200;
          body = offline ? { error: 'Fixture outage' } : { checkedAt: new Date().toISOString(), scanned: 3, halted: false };
        }
        if (url.pathname.includes('/functions/v1/')) {
          if (offline) { status = 503; body = { error: 'Fixture outage' }; }
          else if (url.pathname.endsWith('/config')) body = { paperMode: false, killSwitch: false, liveCapital: 10, dailyLossAccumulator: 0.4, maxDailyLossPct: 5 };
          else if (url.pathname.endsWith('/positions')) body = { openPositions: [] };
          else if (url.pathname.endsWith('/dashboard-data')) body = { factions: [], signals: [], sweeps: [], breakers: [], sentiment: null, audit: [{ id: 'fixture', event_type: 'strategy_scan', message: 'Fixture scan: 0 positions opened.', created_at: new Date().toISOString() }] };
          else if (url.pathname.endsWith('/sprint-data')) body = { trades: [], truncated: false, refreshedAt: new Date().toISOString() };
        }
        return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body), headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Expose-Headers': 'Content-Range', 'Content-Range': '*/0' } });
      });
      const base = process.env.APP_URL || 'http://127.0.0.1:5174';
      await page.goto(base + '/#overview');
      await page.getByRole('heading', { name: 'Operator access required' }).waitFor();
      // The locked gate must not render workspace navigation before operator verification.
      assert.equal(await page.getByRole('navigation', { name: 'Workspace' }).count(), 0);
      assert.equal(await page.getByText('REVENUE REPORTING').count(), 0);
      await page.evaluate(setOperatorSession);
      await page.reload();
      await page.getByText('REVENUE REPORTING').waitFor();
      assert.ok(await page.getByRole('heading', { name: 'Every position. Every payment. A clearer picture.' }).isVisible());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      await page.getByRole('button', { name: 'Open Live Execution' }).click();
      await page.getByRole('heading', { name: 'Live Execution', exact: true }).waitFor();
      await page.evaluate(() => { location.hash = '#overview'; });
      await page.reload();
      await page.getByText('REVENUE REPORTING').waitFor();
      await page.getByRole('button', { name: 'Review revenue', exact: true }).click();
      await page.getByRole('heading', { name: 'Revenue Command Center' }).waitFor();
      await page.getByText('0 verified closed trades', { exact: true }).waitFor();
      await page.evaluate(() => { location.hash = '#overview'; });
      await page.reload();
      offline = true;
      await page.getByRole('button', { name: 'Refresh overview' }).click();
      await page.getByRole('alert').filter({ hasText: 'Recorded positions could not be refreshed' }).waitFor();
      assert.ok(await page.getByText('REVENUE REPORTING').count() > 0);
      assert.equal(errors.length, 0, errors.join('\n'));
      await page.close();
      console.log(`PASS ${viewport.width}px: overview, mobile overflow, operator gate, execution, revenue, outage state`);
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
