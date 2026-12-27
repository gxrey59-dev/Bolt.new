import test from 'node:test';
import assert from 'node:assert/strict';
import { designOpportunities, fitOf, regionOpen, scoreListing } from '../scripts/opportunity-scout.mjs';

const NOW = Date.parse('2026-12-10T16:50:00Z');
// Shape and values from the live public feed on Dec 10, 2026 (trimmed).
const row = (slug, title, rewardAmount, deadline, submissions, extra = {}) => ({
  slug, title, rewardAmount, deadline, token: 'USDC', type: 'bounty', status: 'OPEN', isWinnersAnnounced: false,
  compensationType: 'fixed', agentAccess: 'HUMAN_ONLY', _count: { Submission: submissions }, sponsor: { name: 'Sponsor', isVerified: false }, ...extra,
});
const live = [
  row('the-raenest-global-bounty-writing-video-and-animation', 'The Raenest Global Bounty - Writing, Video & Animation Bounty', 13000, '2026-12-13T22:59:59.000Z', 593),
  row('multihopper-build-and-route-challenge', 'MultiHopper Build & Route Challenge | Up to $50,000 + Revenue Share', 5000, '2027-01-11T21:59:59.000Z', 99),
  row('write-the-best-x-thread-or-article-about-corium', 'Write the Best X Thread or Article About Corium', 350, '2026-12-14T22:59:59.000Z', 187),
  row('create-an-engaging-x-thread-introducing-anna-ai-messenger-1', 'Create an Engaging X Thread Introducing Anna AI Messenger', 250, '2026-12-14T22:59:59.999Z', 1129),
  row('build-station-winter-challenge-race-updates', 'Build Station: Winter Challenge | Race Updates', 1000, '2027-01-19T16:59:59.000Z', 28, { sponsor: { name: 'Superteam Vietnam', isVerified: true } }),
];

test('fit tiers favour visual design, then video, then writing; builds score zero', () => {
  assert.deepEqual(fitOf('Design a logo and brand kit'), { fit: 3, label: 'visual design' });
  assert.deepEqual(fitOf('Writing, Video & Animation Bounty'), { fit: 2, label: 'video & motion' });
  assert.deepEqual(fitOf('Write the Best X Thread'), { fit: 1, label: 'writing & content' });
  assert.deepEqual(fitOf('MultiHopper Build & Route Challenge'), { fit: 0, label: null });
  assert.deepEqual(fitOf('Uniswap upgrade'), { fit: 0, label: null }, 'whole words only: "ui" inside other words does not match');
});

test('score components are bounded and transparent', () => {
  assert.equal(scoreListing({ fit: 2, reward: 13000, submissions: 593, verified: false }), 24.1);
  assert.equal(scoreListing({ fit: 1, reward: 250, submissions: 1129, verified: false }), 6);
  assert.equal(scoreListing({ fit: 3, reward: 100, submissions: 0, verified: true }), 37);
});

test('live listings rank video and writing work and drop builds', () => {
  const ranked = designOpportunities(live, NOW);
  assert.deepEqual(ranked.map(o => [o.externalId, o.fit, o.score]), [
    ['the-raenest-global-bounty-writing-video-and-animation', 2, 24.1],
    ['write-the-best-x-thread-or-article-about-corium', 1, 14.5],
    ['create-an-engaging-x-thread-introducing-anna-ai-messenger-1', 1, 6],
  ]);
  assert.equal(ranked[0].url, 'https://superteam.fun/earn/listing/the-raenest-global-bounty-writing-video-and-animation');
});

test('closed, agent-only, variable-pay, near-deadline and malformed listings are excluded', () => {
  const base = row('poster-design', 'Poster design contest', 500, '2026-12-20T00:00:00Z', 10);
  assert.equal(designOpportunities([base], NOW).length, 1);
  for (const change of [{ status: 'CLOSED' }, { isWinnersAnnounced: true }, { agentAccess: 'AGENT_ONLY' }, { compensationType: 'range' },
    { deadline: '2026-12-11T10:00:00Z' }, { rewardAmount: 0 }, { slug: 'Bad Slug!' }, { token: '' }]) {
    assert.equal(designOpportunities([{ ...base, ...change }], NOW).length, 0, JSON.stringify(change));
  }
  assert.deepEqual(designOpportunities(null, NOW), []);
});

test('country-restricted listings are dropped; global, US and region-less listings stay', () => {
  for (const region of ['GLOBAL', 'Global', 'USA', 'united-states', undefined, null, '']) assert.equal(regionOpen(region), true, String(region));
  for (const region of ['MALAYSIA', 'VIETNAM', 'INDIA', 42, {}]) assert.equal(regionOpen(region), false, String(region));
  const meteora = row('write-a-twitter-thread-on-meteoramy-lp-strategy', 'Write a Twitter thread on MeteoraMY LP Strategy', 300, '2026-12-27T15:59:59Z', 2, { region: 'MALAYSIA' });
  const open = row('poster-design', 'Poster design contest', 500, '2026-12-27T00:00:00Z', 10, { region: 'GLOBAL' });
  assert.deepEqual(designOpportunities([meteora, open], NOW).map(o => o.externalId), ['poster-design']);
});
