import test from 'node:test';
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
