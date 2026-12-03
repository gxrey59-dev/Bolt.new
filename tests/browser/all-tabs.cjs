/* Production-build UI smoke check. All external traffic is replaced with fixtures. */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const tabs = [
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
const base=process.env.APP_URL || 'http://127.0.0.1:5174';
const delay = (ms) => new Promise(resolve => setTimeout(resolve,ms));

async function setup(page) {
  await page.routeWebSocket('**/*', socket => socket.close());
  const runtimeErrors = [], missingAuth = [], blockArguments = [];
  page.on('pageerror',error=>runtimeErrors.push(error.message));
  let historyRelease;
  let historyGate;
  const delayHistory = () => { historyGate = new Promise(resolve=>{ historyRelease=resolve; }); };
  const releaseHistory = () => { historyRelease?.(); historyGate=undefined; };
  await page.addInitScript(({jwt,uuid})=> {
    localStorage.setItem('sb-bydbweyercozwdxcbase-auth-token',JSON.stringify({
      access_token:jwt,refresh_token:'fixture',token_type:'bearer',
      expires_at:Math.floor(Date.now()/1000)+3600,user:{id:uuid,email:'operator@example.invalid'}
    }));
  },{jwt,uuid});
  await page.route('**/*',async route=>{
    const request=route.request(); const u=new URL(request.url()), p=u.pathname;
    if(u.hostname==='127.0.0.1'||u.hostname==='localhost') return route.continue();
    let body=[];
    const stamp = new Date().toISOString();
    const protectedPath = p.includes('/swarm-wallet') || p.endsWith('/omni-bullish-scan') || /\/functions\/v1\/binance-feed\/(config|positions|dashboard-data|sprint-data|account|intrusions)$/.test(p);
    if(protectedPath && request.method()!=='OPTIONS' && request.headers().authorization!=='Bearer '+jwt) missingAuth.push(p);
    if(p.endsWith('/rpc/is_app_operator')) body=true;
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
  return {runtimeErrors,missingAuth,delayHistory,releaseHistory,blockArguments};
}

(async()=>{
  for (const viewport of [{width:800,height:1280},{width:1280,height:800},{width:1440,height:900},{width:390,height:844}]) {
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--single-process']});
    try {
      const page=await browser.newPage({viewport,hasTouch:viewport.width===800 || viewport.width===1280});
      page.setDefaultTimeout(10000);
      const fx=await setup(page);
      await page.goto(base);
      await page.getByRole('heading',{name:'Pit Lane',exact:true,level:1}).waitFor();
      const nav=page.getByRole('navigation',{name:'Workspace'});
      const routes=nav.locator('.pit-grid button');
      assert.equal(await routes.count(),17);
      assert.equal(await routes.evaluateAll(buttons=>buttons.every(b=>b.offsetWidth>0 && b.getBoundingClientRect().right<=innerWidth)),true);
      assert.equal(await nav.getByRole('button',{name:'Pit Lane',exact:true}).getAttribute('aria-current'),'page');
      if(viewport.width===800 || viewport.width===1280){
        assert.equal(await routes.evaluateAll(buttons=>buttons.every(button=>{
          const r=button.getBoundingClientRect();
          return r.top>=0 && r.bottom<=innerHeight && r.height>=44;
        })),true,'all tablet controls fit and are touch-sized');
      }
      await page.locator('.mega-section').first().waitFor();
      assert.equal(await page.locator('.mega-section').count(),17,'all workspaces share one document');
      const stream = page.getByRole('region',{name:'Live Stream'});
      await stream.getByText('Verification pending · 3 locked constraints',{exact:true}).waitFor();
      assert.equal(await stream.getByText('No listed constraints',{exact:true}).count(),0);
      assert.equal(await stream.getByText('Transfer verified',{exact:true}).count(),0);
      await page.getByRole('button',{name:'Fixture Buyer',exact:true}).click();
      await stream.getByText('Verification pending · 3 locked constraints',{exact:true}).waitFor();
      await page.getByRole('button',{name:'Unrelated Seller',exact:true}).click();
      await stream.getByText('No matching entries for this agent.',{exact:true}).waitFor();
      assert.equal(await stream.getByText('Verification pending · 3 locked constraints',{exact:true}).count(),0);
      await page.getByRole('button',{name:'All feeds',exact:true}).click();
      if(viewport.width===800 || viewport.width===1280){
        // Bolt Hosting overlays its own 42px badge after the app mounts.
        await page.evaluate(()=>{
          const badge=document.createElement('div');
          badge.setAttribute('data-host-badge','');
          Object.assign(badge.style,{position:'fixed',right:'16px',bottom:'16px',height:'42px',width:'194px',zIndex:'2147483647'});
          document.body.append(badge);
        });
        await page.getByRole('button',{name:'Open Oracle'}).tap();
        await page.getByRole('textbox',{name:'Your direction'}).fill('status');
        await page.getByRole('button',{name:'Send',exact:true}).tap();
        await page.getByRole('log').getByText('Oracle Pit Lane',{exact:true}).waitFor();
        await page.getByRole('button',{name:'Hide Oracle'}).tap();
        await page.locator('[data-host-badge]').evaluate(badge=>badge.remove());
      }
      for (const [label,heading] of tabs) {
        if(label==='Live Execution') fx.delayHistory();
        try {
          await nav.getByRole('button',{name:label,exact:true}).click();
          const section=page.locator('.mega-section').filter({has:page.getByRole('heading',{name:label,exact:true}).and(page.locator('.mega-section-bar h2'))});
          await section.locator('.mega-section-body').getByRole('heading',{name:heading}).first().waitFor();
          await page.waitForFunction(label=>{
            const title=[...document.querySelectorAll('.mega-section-bar h2')].find(e=>e.textContent===label);
            const y=title?.getBoundingClientRect().top;
            return y>=0 && y<innerHeight/2;
          },label);
          if(label==='Overview') {
            await page.getByText('Reporting',{exact:true}).waitFor();
            await page.getByRole('heading',{name:'Live Binance.US quotes'}).waitFor();
          }
          if(label==='DeFi Swarms') {
            assert.equal(fx.blockArguments.length,0,'collapsed network panels should not poll on-chain');
            await page.getByRole('button',{name:/Aave V3 position/}).click();
            await page.getByText(/No open lending position/).waitFor();
            assert.ok(fx.blockArguments.length>=4);
            assert.ok(fx.blockArguments.every(value=>value==='0x12ab'));
          }
          if(label==='Revenue Vault') {
            await section.getByRole('button',{name:'God mode',exact:true}).click();
            await section.getByText(/Automatic paid-work scan scheduled|Paid-work scan queued|Paid-work scan completed/).waitFor();
            await page.getByText('Money stats unavailable. Retrying automatically.',{exact:true}).waitFor();
            assert.equal(await page.getByText('This panel hit a snag',{exact:true}).count(),0);
          }
          if(label==='Roadmap') {
            await page.getByText('$10 zillion',{exact:true}).waitFor();
            await page.getByRole('heading',{name:'Omni controller'}).waitFor();
            await page.getByText(/Last completed scan checked 9 listings/).waitFor();
            await page.getByRole('button',{name:'Run live checks'}).click();
            await page.getByText('2 of 2 feeds responded · no orders').waitFor();
            await page.getByText('Address matched · balance data loaded').waitFor();
            await page.getByText('$0.00 · 0 verified paid orders').waitFor();
          }
          if(label==='Live Execution') {
            await page.getByText('Balances are ready. Loading exchange order history…',{exact:true}).waitFor();
            assert.match(await page.getByRole('main').innerText(),/\$12\.50/);
            fx.releaseHistory();
            await page.getByText('Balances are ready. Loading exchange order history…',{exact:true}).waitFor({state:'hidden'});
          }
        } catch (error) { console.error(label, (await page.getByRole('main').innerText()).slice(0,450)); throw error; } finally { if(label==='Live Execution') fx.releaseHistory(); }
        await delay(120);
        assert.deepEqual(fx.runtimeErrors,[],label);
      }
      assert.deepEqual(fx.missingAuth,[]);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'page overflows viewport');
      await page.goto(base+'/#play');
      assert.equal(await page.getByRole('navigation',{name:'Workspace'}).locator('.pit-grid button').count(),17);
      const operatorEntry = page.getByRole('link',{name:'Operator workspace',exact:true});
      assert.equal(await operatorEntry.getAttribute('href'),'#pit-lane');
      console.log(`PASS ${viewport.width}px: ${tabs.length+1} tabs render, authenticated reads, balances render before delayed history, Polygon calls use a hex block, no browser errors`);
    } finally {await browser.close();}
  }
})().catch(error=>{console.error(error);process.exit(1);});
