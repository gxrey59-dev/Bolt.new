import test from 'node:test';
import { scanTaskmarket, taskmarketSummary } from './rise-soldiers-taskmarket.mjs';
import assert from 'node:assert/strict';
import { scout, WORKERS } from './rise-soldiers.mjs';

const valid = { slug: 'graphic-design', title: 'Art direction', token: 'USDC', rewardAmount: 250,
  deadline: '2099-01-01T05:00:00Z', agentAccess: 'AGENT_ALLOWED', status: 'OPEN', isWinnersAnnounced: false };
test('100 slots, capped and deduplicated; only eligible listings remain', () => {
  const r = scout([valid, {...valid}, {...valid, slug:'unpaid', rewardAmount:0},
    {...valid, slug:'closed', status:'CLOSED'}, {...valid, slug:'human-only', agentAccess:'HUMAN_ONLY'}]);
  assert.equal(WORKERS, 100);
  assert.equal(r.slots.length, WORKERS);
  assert.equal(r.slots.filter(s => s.state !== 'idle').length, 4);
  assert.equal(r.leads.length, 1);
  assert.equal(r.leads[0].reward, 250);
  assert.equal(scout(Array.from({length:200},(_,n)=>({...valid,slug:'listing-'+n}))).leads.length, 100);
});
test('missing fields, deadlines, and workflow commands never become trusted output', () => {
  const r = scout([{...valid, title:'::warning:: hello\n<script>'}, {...valid, slug:'past-due', deadline:'2000-01-01'}]);
  assert.equal(r.leads.length, 1);
  assert.doesNotMatch(r.leads[0].title, /[<:\n]/);
  assert.throws(() => scout({error:'unexpected'}), /listing array/);
});

const task = {
  id: '0x' + 'a'.repeat(64), escrowTxHash: '0x' + 'b'.repeat(64), reward: '10000', chainId: 8453,
  mode: 'bounty', status: 'open', taskVisibility: 'public', hasAccessPassword: false,
  stakeRequired: false, stakeBps: 0, verifiedBy: [], identity: [], submissionCount: 49,
  submissionWindowOpen: true, expiryTime: '2099-01-01', description: 'Proofread a launch note',
};
test('a penny and sub-cent pools qualify for review, with fees, credentials and network checked', async () => {
  const variants = [ {}, { reward:'1', chainId:4217 }, {submissionCount:50}, {verifiedBy:['tap:identity:verified']},
    {stakeRequired:true}, {chainId:84532}, {expiryTime:'2000-01-01'}, {reward:'0'}, {identity:null},
    {escrowTxHash:null}, {submissionWindowOpen:false}, {hasAccessPassword:true}, {taskVisibility:'private'} ];
  const tasks = variants.map((v,i) => ({...task,...v,id:'0x'+i.toString(16).padStart(64,'0')}));
  const report = await scanTaskmarket(async () => Response.json({tasks, hasMore:false}));
  assert.equal(report.coverage,'complete');
  assert.equal(report.gated,1);
  assert.equal(report.feeThreshold,1);
  assert.deepEqual(report.leads.map(x=>[x.reward,x.token]), [['0.010000','USDC'],['0.000001','OUSD']]);
  assert.match(taskmarketSummary(report), /listed prize pools/);
});
test('pagination deduplicates and preserves the usable page on repetition or failure', async () => {
  for (const broken of [true,false]) {
    let calls = 0;
    const report = await scanTaskmarket(async url => {
      assert.equal(url.origin,'https://api.taskmarket.dev');
      if (calls++ === 1) {
        assert.equal(url.searchParams.get('cursor'),'page 2');
        if (broken) return new Response('', {status:503});
      }
      return Response.json({tasks:[task],hasMore:true,nextCursor:'page 2'});
    });
    assert.match(report.coverage,/partial/);
    assert.equal(calls,2);
    assert.equal(report.checked,1);
    assert.equal(report.leads.length,1);
  }
  assert.match((await scanTaskmarket(async()=>Response.json({}))).coverage,/unavailable/);
});
