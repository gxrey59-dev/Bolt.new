/* Production-build UI smoke check. All external traffic is replaced with fixtures. */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const deckTabs = [
  ['COMMAND', 'command', /LIVE STREAM/i],
  ['FLEET', 'fleet', /NO AGENTS REGISTERED/i],
  ['STREAM', 'stream', /0 VERIFIED PAID CALLS — no live traffic/i],
  ['DYNO', 'dyno', /SETTLED JOBS · EXTERNAL/i],
  ['HOUSE', 'house', /TABLE LIMIT/i],
  ['THROTTLE', 'throttle', /STRIPE: PARKED/i],
  ['FORGE', 'forge', /^MUSIC_API_KEY$/],
  ['MINT', 'mint', /^MARKETPLACE_API_URL$/],
  ['SALES', 'sales', /^MARKETPLACE_API_KEY$/],
  ['WALLETS', 'wallets', /^Bound Base escrow$/],
  ['QUEUE', 'queue', /^fixture-queued-job$/],
  ['VERIFIER', 'verifier', /No job selected/i],
  ['CONTRACTS', 'contracts', /^Paid job intake$/],
  ['REPUTATION', 'reputation', /^Recorded verified merchant receipts$/],
  ['ALERTS', 'alerts', /^No alerts$/i],
  ['LEDGER', 'ledger', /^NO DATA · Journal readback unavailable\.$/],
  ['RUNBOOK', 'runbook', /PAUSE ALL REQUESTS FOUR HOLDS/i],
];
const workspaceTools = [
  ['Overview',/Every position/], ['24h Sprint',/Today's trading report/],
  ['Live Terminal',/Live Trading Terminal/], ['Live Execution',/^Live Execution$/],
  ['Command Center',/Faction Grid/], ['Dashboard',/Real Trading Results/],
  ['Performance',/Faction Performance/], ['Table View',/Revenue Collection/],
  ['Operations',/Binance Live Market Data/], ['Revenue Vault',/^Revenue Vault$/], ['Signals Pro',/^Signals Pro$/],
  ['DeFi Swarms',/Swarm Wallet Monitor/], ['Swarm Wallet',/Swarm Wallet/],
  ['Revenue',/Revenue Command Center/], ['Withdrawal',/OMNI Revenue Vault/],
  ['Roadmap',/Growth roadmap/],
];
const uuid='00000000-0000-4000-8000-000000000001';
const jwt = ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',Buffer.from(JSON.stringify({sub:uuid,role:'authenticated',exp:Math.floor(Date.now()/1000)+7200})).toString('base64url'),'fixture'].join('.');
const base = new URL(process.env.APP_URL || 'http://127.0.0.1:5174');
assert.ok(['127.0.0.1','localhost','[::1]'].includes(base.hostname), 'Point this fixture test at a local build, not production');

async function setup(page, { signedIn = true, isOperator = true } = {}) {
  await page.routeWebSocket('**/*', socket => socket.close());
  const runtimeErrors = [], missingAuth = [], blockArguments = [], protectedRequests = [];
  page.on('pageerror',error=>runtimeErrors.push(error.message));
  let historyRelease;
  let historyGate;
  const delayHistory = () => { historyGate = new Promise(resolve=>{ historyRelease=resolve; }); };
  const releaseHistory = () => { historyRelease?.(); historyGate=undefined; };
  if (signedIn) await page.addInitScript(({jwt,uuid})=> {
    localStorage.setItem('sb-bydbweyercozwdxcbase-auth-token',JSON.stringify({
      access_token:jwt,refresh_token:'fixture',token_type:'bearer',
      expires_at:Math.floor(Date.now()/1000)+3600,user:{id:uuid,email:'operator@example.invalid'}
    }));
  },{jwt,uuid});
  await page.route('**/*',async route=>{
    const request=route.request(); const u=new URL(request.url()), p=u.pathname;
    if(u.origin===base.origin) return route.continue();
    let body=[];
    const stamp = new Date().toISOString();
    const protectedPath = /\/(rise-wallet-state|rise_console_snapshot|rise_console_control|omni-bullish-scan)$/.test(p) || p.includes('/swarm-wallet') || /\/functions\/v1\/binance-feed\/(config|positions|dashboard-data|sprint-data|account|intrusions)$/.test(p);
    if(protectedPath && request.method()!=='OPTIONS') {
      protectedRequests.push(p);
      if(request.headers().authorization!=='Bearer '+jwt) missingAuth.push(p);
    }
    if(p.endsWith('/rpc/is_app_operator')) body=isOperator;
    else if(p.endsWith('/rise-wallet-state')) body={status:'unbound'};
    else if(p.endsWith('/rpc/rise_console_snapshot')) body={asOf:stamp,lanes:Object.fromEntries(['intake','settlement','queue','payouts'].map(k=>[k,{held:false,state:['intake','queue'].includes(k)?'running':'unknown',changedAt:stamp}])),agents:[],alerts:[],recordedJobs:0};
    else if(p.endsWith('/agent-merchant/manifest')) body={verifiedJobs:{chainId:8453,feeBps:250,admission:'closed',escrowWallet:null,costUpperBoundAtomic:null}};
    else if(p.endsWith('/functions/v1/nitrous')) body={stopped:false,wallet:'0xb4d70fcfe953b9a563dd96ee59d17082db253098',paidPackUnits:0,creditsAvailable:3,revokedPacks:0,pack:null,routerRuns:[],merchant:[],operations:{
      jobs:[{id:'fixture-queued-job',state:'queued',buyerId:'fixture-buyer',sellerId:'fixture-seller',verifierId:'fixture-verifier',priceMinor:10000,asset:'USDC',deadline:stamp,termsHash:'fixture-terms',retained:null,required:3,createdAt:stamp}],
      roles:[{id:'fixture-buyer',label:'Fixture Buyer',role:'buyer',paused:false,maxQueue:5},{id:'fixture-other',label:'Unrelated Seller',role:'seller',paused:false,maxQueue:5}],alerts:[],stats:{verified:0,failed:0,disputed:0,constraintsRetained:0,constraintsRequired:0},
    }};
    else if(p.endsWith('/rpc/rise_omni_control')) body={action:null,pending:false,nextRunAt:stamp,failures:0,lastSuccessAt:stamp,latestOutcome:'complete',latestEvidence:{listingsChecked:9,reviewCandidates:[]}};
    else if(p.endsWith('/rpc/rise_scanner_heartbeat')) body={checkedAt:stamp,scanned:7,halted:false};
    else if(p.endsWith('/binance-feed/config')) body={paperMode:false,killSwitch:false,liveCapital:12.5,dailyLossAccumulator:0,maxDailyLossPct:5,minWinRateThreshold:50,strategyWinRates:{}};
    else if(p.endsWith('/binance-feed/positions')) body={openPositions:[]};
    else if(p.endsWith('/binance-feed/dashboard-data')) body={factions:[],signals:[],sweeps:[],breakers:[],sentiment:null,audit:[]};
    else if(p.endsWith('/binance-feed/sprint-data')) body={trades:[],totalCount:0,truncated:false,refreshedAt:stamp};
    else if(p.endsWith('/binance-feed/account') || p.endsWith('/binance-withdraw/balance')) body={ok:true,balances:[{asset:'USDT',free:12.5,locked:0}],nonZeroBalances:[]};
    else if(p.endsWith('/binance-account/overview')) body={ok:true,balances:[{asset:'USDT',free:12.5,locked:0}],canTrade:true,symbols:['BTCUSDT'],omittedSymbols:[],openOrders:[],reconciliationCandidates:[],reconciliationChecked:true,warnings:[],fetchedAt:stamp};
    else if(p.endsWith('/binance-account/orders')) {
      if(historyGate) await historyGate;
      body={ok:true,symbols:[{symbol:'BTCUSDT',orders:[],trades:[]}],errors:[],fetchedAt:stamp};
    }
    else if(p.endsWith('/binance-feed/prices')) body={tickers:[{symbol:'BTCUSDT',price:100,priceChangePercent:0,volume:5,high:101,low:99}]};
    else if(p.includes('/swarm-wallet')) body={wallet:{address:'0xb4d70fcfe953b9a563dd96ee59d17082db253098',chain:'polygon',read_only:true},balances:[{symbol:'POL',amount:'0'}]};
    else if(u.hostname==='gateway.tenderly.co' && request.method()==='POST') {
      const payload=request.postDataJSON();
      const {method,params}=payload;
      let value;
      if(method==='eth_chainId') value='0x89';
      else if(method==='eth_getBlockByNumber') value={timestamp:'0x'+Math.floor(Date.now()/1000).toString(16),number:'0x12ab'};
      else if(method==='eth_getBalance') { blockArguments.push(params[1]); value='0x0'; }
      else if(method==='eth_call') {
        blockArguments.push(params[1]);
        if(params[0].data==='0x026b1d5f'||params[0].data==='0xfca513a8') value='0x'+'0'.repeat(24)+'a'.repeat(40);
        else if(params[0].data.startsWith('0xbf92857c')) value='0x'+'0'.repeat(384);
        else if(params[0].data==='0x8c89b64f') value='0x'+'5f5e100'.padStart(64,'0');
        else value='0x'+'0'.repeat(64);
      }
      body={jsonrpc:'2.0',id:payload.id,result:value};
    }
    else if(p.endsWith('/omni-bullish-scan')) body={mode:'read_only',ordersEnabled:false,results:[{symbol:'BTCUSDT',signal:'wait'},{symbol:'ETHUSDT',signal:'wait'}]};
    else if(p.endsWith('/vault-finance') && request.method()==='POST' && request.postDataJSON()?.action==='wallet-stats') body={wallets:[{assets:null}]};
    else if(p.endsWith('/vault-finance')) body={estimatedUsd:null,wallets:[],observedAt:stamp,verifiedOrdersCount:0,verifiedOrdersRevenueUsd:0};
    else if(p.endsWith('/binance-feed/intrusions')) body={events:[],totals:{last7Days:0,uniqueIps:0,byReason:{}}};
    await route.fulfill({contentType:'application/json',status:200,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Expose-Headers':'Content-Range','Content-Range':'*/0'},body:JSON.stringify(body)});
  });
  return {runtimeErrors,missingAuth,protectedRequests,delayHistory,releaseHistory,blockArguments};
}

const launch = () => chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--no-sandbox','--disable-dev-shm-usage','--single-process'],
});
const tablist = page => page.getByRole('tablist', { name:'RISE Deck sections', exact:true });
const tab = (page, label, selected) => tablist(page).getByRole('tab', { name:label, exact:true, selected });
const panel = (page, label) => page.getByRole('tabpanel', { name:label, exact:true });
const act = (locator, touch) => touch ? locator.tap() : locator.click();

async function expectNoOverflow(page, label) {
  const width = await page.evaluate(() => ({ viewport: window.innerWidth, rendered: document.documentElement.scrollWidth }));
  assert.ok(width.rendered <= width.viewport + 1, `${label}: page overflows ${width.viewport}px viewport to ${width.rendered}px`);
}

async function checkAccess() {
  for (const signedIn of [false, true]) {
    const browser = await launch();
    try {
      const page = await browser.newPage({ viewport:{ width:720,height:1080 }, hasTouch:true });
      const fx = await setup(page, { signedIn, isOperator:false });
      await page.goto(new URL(signedIn ? '#execution' : '#pit-lane', base).href);
      await page.getByRole('heading', { name:'Operator access required', exact:true }).waitFor();
      if (signedIn) await page.getByText(/this account does not have operator access/i).waitFor();
      assert.equal(await tablist(page).count(), 0);
      assert.equal(await page.getByRole('button', { name:'Pause all', exact:true }).count(), 0);
      assert.deepEqual(fx.protectedRequests, [], 'denied accounts must not request private dashboard data');
      assert.deepEqual(fx.runtimeErrors, []);
    } finally { await browser.close(); }
  }
  console.log('PASS access denial: signed-out and signed-in non-operator deep links issue no private reads');
}

async function checkTabs(page, touch, documentRequests) {
  const rail = tablist(page);
  await rail.waitFor();
  assert.deepEqual((await rail.getByRole('tab').allTextContents()).map(text => text.trim()), deckTabs.map(([label]) => label));
  assert.equal(await rail.getByRole('button', { name:/Strategy Table/i }).count(), 0);
  await tab(page, 'COMMAND', true).waitFor();
  const initialUrl = page.url();
  const initialDocument = await page.evaluate(() => performance.timeOrigin);
  const initialRequests = documentRequests.length;
  await rail.evaluate(element => {
    window.__riseSmokeFrames = {};
    element.addEventListener('click', event => {
      const clicked = event.target.closest('[role=tab]');
      if (!clicked) return;
      const started = performance.now();
      const measure = () => {
        const active = document.getElementById(clicked.getAttribute('aria-controls'));
        if (clicked.getAttribute('aria-selected') === 'true' && active && !active.hidden) {
          window.__riseSmokeFrames[clicked.id] = performance.now() - started;
        } else if (performance.now() - started < 1000) requestAnimationFrame(measure);
      };
      requestAnimationFrame(measure);
    }, { capture:true });
  });

  for (const [label, slug, marker] of deckTabs) {
    await act(tab(page, label), touch);
    const selected = tab(page, label, true);
    await selected.waitFor();
    assert.equal(await selected.getAttribute('id'), `rise-tab-${slug}`);
    assert.equal(await selected.getAttribute('aria-controls'), `rise-panel-${slug}`);
    const active = panel(page, label);
    await active.getByText(marker).first().waitFor();
    assert.equal(await active.getAttribute('id'), `rise-panel-${slug}`);
    assert.equal(await page.getByRole('tabpanel').count(), 1, `${label}: only the active panel should be exposed`);
    assert.equal(await rail.getByRole('tab', { selected:true }).count(), 1);
    assert.equal(await rail.getByRole('tab').count(), 17, `${label}: the rail disappeared on selection`);
    assert.ok(await page.getByRole('button', { name:/^(Open|Hide) Oracle$/ }).isVisible(), `${label} hid the Oracle`);
    assert.equal(page.url(), initialUrl, `${label} changed the page URL`);
    await expectNoOverflow(page, label);
  }
  assert.equal(await page.evaluate(() => performance.timeOrigin), initialDocument, 'tab switches reloaded the app');
  assert.equal(documentRequests.length, initialRequests, 'tab switches fetched a new document');
  assert.deepEqual((await rail.getByRole('tab').allTextContents()).map(text => text.trim()), deckTabs.map(([label]) => label));
  await page.waitForFunction(expected => Object.keys(window.__riseSmokeFrames).length === expected, deckTabs.length);
  return Math.round(await page.evaluate(() => Math.max(...Object.values(window.__riseSmokeFrames))));
}

async function checkKeyboard(page) {
  const rail = tablist(page);
  await tab(page, 'RUNBOOK').click();
  for (const [key, label] of [['ArrowRight','COMMAND'], ['ArrowLeft','RUNBOOK'], ['Home','COMMAND'], ['ArrowRight','FLEET'], ['End','RUNBOOK']]) {
    await page.keyboard.press(key);
    const selected = tab(page, label, true);
    await selected.waitFor();
    assert.equal(await selected.evaluate(el => document.activeElement === el), true, `${key} left focus outside ${label}`);
    assert.equal(await rail.locator('[role=tab][tabindex="0"]').count(), 1);
  }
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder('Find a command…').fill('open ledger');
  await page.keyboard.press('Enter');
  await tab(page, 'LEDGER', true).waitFor();
  await act(tab(page, 'STREAM'), false);
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder('Find a command…').fill('filter stream settled');
  await page.keyboard.press('Enter');
  const stream = panel(page, 'STREAM');
  await stream.getByText('NO MATCHING EVENTS', { exact:true }).waitFor();
  await stream.getByRole('button',{ name:'Filter stream all', exact:true }).click();
  await stream.getByText('0 VERIFIED PAID CALLS — no live traffic', { exact:true }).waitFor();
}

async function checkOracle(page, touch) {
  await act(tab(page, 'COMMAND'), touch);
  // Bolt Hosting overlays its own 42px badge after the app mounts.
  await page.evaluate(() => {
    const badge = document.createElement('div');
    badge.setAttribute('data-host-badge','');
    Object.assign(badge.style, { position:'fixed',right:'16px',bottom:'16px',height:'42px',width:'194px',zIndex:'2147483647' });
    document.body.append(badge);
  });
  const log = page.getByRole('log', { name:'Oracle conversation' });
  await act(page.getByRole('button', { name:'Open Oracle', exact:true }), touch);
  await page.getByRole('textbox', { name:'Your direction' }).fill('status');
  await act(page.getByRole('button', { name:'Send', exact:true }), touch);
  await log.getByText(/^Oracle (?:Pit Lane|Command)\b/i).waitFor();
  await page.getByRole('textbox', { name:'Your direction' }).fill('open wallets');
  await act(page.getByRole('button', { name:'Send', exact:true }), touch);
  await log.getByText(/^Oracle Opened Wallets\b/i).waitFor();
  await tab(page, 'WALLETS', true).waitFor();
  await expectNoOverflow(page, 'Oracle open');
  await act(page.getByRole('button', { name:'Hide Oracle', exact:true }), touch);
  await log.waitFor({ state:'hidden' });
  await page.locator('[data-host-badge]').evaluate(badge => badge.remove());
}

async function checkWorkspaceTools(page, fx) {
  for (const [label, heading] of workspaceTools) {
    if (label==='Live Execution') fx.delayHistory();
    try {
      await page.getByRole('button', { name:'Open workspace sections', exact:true }).click();
      await page.locator('.mc-sections').getByRole('button', { name:'Open '+label, exact:true }).click();
      const section = page.locator('.mc-workspace-panel');
      await section.locator('.mc-scroll').getByRole('heading', { name:heading }).first().waitFor();
      if (label==='Overview') {
        await page.getByText('Reporting', { exact:true }).waitFor();
        await page.getByRole('heading', { name:'Live Binance.US quotes' }).waitFor();
      }
      if (label==='DeFi Swarms') {
        assert.equal(fx.blockArguments.length,0,'collapsed network panels should not poll on-chain');
        await page.getByRole('button', { name:/Aave V3 position/ }).click();
        await page.getByText(/No open lending position/).waitFor();
        assert.ok(fx.blockArguments.length>=4);
        assert.ok(fx.blockArguments.every(value=>value==='0x12ab'));
      }
      if (label==='Revenue Vault') {
        await section.getByRole('button', { name:'God mode', exact:true }).click();
        await section.getByText(/Automatic paid-work scan scheduled|Paid-work scan queued|Paid-work scan completed/).waitFor();
        await page.getByText('Money stats unavailable. Retrying automatically.', { exact:true }).waitFor();
        assert.equal(await page.getByText('This panel hit a snag', { exact:true }).count(), 0);
      }
      if (label==='Roadmap') {
        await page.getByRole('heading', { name:'Omni controller' }).waitFor();
        await page.getByText(/Last completed scan checked 9 listings/).waitFor();
        await page.getByRole('button', { name:'Run live checks' }).click();
        await page.getByText('2 of 2 feeds responded · no orders').waitFor();
        await page.getByText('Address matched · balance data loaded').waitFor();
        await page.getByText('$0.00 · 0 verified paid orders').waitFor();
      }
      if (label==='Live Execution') {
        const loading = page.getByText('Balances are ready. Loading exchange order history…', { exact:true });
        await loading.waitFor();
        assert.match(await page.getByRole('main').innerText(), /\$12\.50/);
        fx.releaseHistory();
        await loading.waitFor({ state:'hidden' });
      }
      await expectNoOverflow(page, label);
      assert.deepEqual(fx.runtimeErrors, [], label);
    } catch (error) {
      console.error(label, (await page.getByRole('main').innerText()).slice(0,450));
      throw error;
    } finally { if (label==='Live Execution') fx.releaseHistory(); }
  }
  await page.getByRole('button', { name:'Open workspace sections', exact:true }).click();
  await page.locator('.mc-sections').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.mc-sections').waitFor({ state:'hidden' });
  const section = page.locator('.mc-workspace-panel');
  await section.getByRole('button', { name:'Open Pit Lane', exact:true }).click();
  await section.waitFor({ state:'hidden' });
  console.log(`PASS supplemental Workspace tools: ${workspaceTools.length} screens, including withheld history, lazy read-only Polygon checks and queued God mode response`);
}

(async () => {
  await checkAccess();
  const viewports = [
    { width:390, height:844, touch:true },
    { width:600, height:960, touch:true },
    { width:720, height:1080, touch:true },
    { width:800, height:1280, touch:true },
    { width:1280, height:800, touch:true },
    { width:1440, height:900, touch:false },
  ];
  for (const { width,height,touch } of viewports) {
    const browser = await launch();
    try {
      const page = await browser.newPage({ viewport:{ width,height }, hasTouch:touch });
      page.setDefaultTimeout(10000);
      const fx = await setup(page);
      const documentRequests = [];
      page.on('request', request => {
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documentRequests.push(request.url());
      });
      await page.goto(base.href);
      await page.getByRole('heading', { name:'RISE PIT LANE', exact:true }).waitFor();
      const switchMs = await checkTabs(page,touch,documentRequests);
      await checkOracle(page,touch);
      const stops = page.locator('.mc-stops');
      for (const lane of ['intake','settlement','queue','payouts']) {
        await stops.getByRole('button', { name:new RegExp(`\\b${lane}\\b`, 'i') }).waitFor();
      }
      await stops.getByText('No escrow bound', { exact:true }).first().waitFor();
      assert.equal(await stops.getByText('No escrow bound', { exact:true }).count(), 2);
      assert.equal(await page.getByText(/^ALL STOPS ENGAGED/).count(), 0, 'unbound financial stops must not render Pause All as confirmed');
      if (!touch) {
        await checkKeyboard(page);
        await checkWorkspaceTools(page,fx);
      }
      const beforeStrategy = page.url();
      const requestsBeforeStrategy = documentRequests.length;
      await act(page.getByRole('button', { name:'Open Strategy Table', exact:true }), touch);
      await page.getByRole('heading', { name:'Strategy Table', exact:true }).first().waitFor();
      assert.equal(await tablist(page).getByRole('tab').count(), 17, 'Strategy Table is separate from the 17 tabs');
      const operatorEntry = page.getByRole('button', { name:'Operator workspace', exact:true })
        .or(page.getByRole('link', { name:'Operator workspace', exact:true }));
      await act(operatorEntry,touch);
      await tab(page, 'COMMAND', true).waitFor();
      assert.equal(page.url(), beforeStrategy, 'Strategy Table round trip changed the URL');
      assert.equal(documentRequests.length, requestsBeforeStrategy, 'Strategy Table round trip fetched a new document');
      assert.deepEqual(fx.missingAuth, []);
      assert.deepEqual(fx.runtimeErrors, []);
      console.log(`PASS ${width}×${height} ${touch?'touch':'desktop'}: all 17 named tabs, separate Strategy Table, working Oracle, four stop indicators, no app reloads or viewport overflow (slowest click-to-active frame ${switchMs} ms)`);
    } finally { await browser.close(); }
  }
})().catch(error=>{ console.error(error); process.exit(1); });
