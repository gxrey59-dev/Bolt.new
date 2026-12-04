import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogResponse } from '../supabase/functions/rise-buyer-catalog/catalog.ts';
const call = (suffix = '', method = 'GET') => catalogResponse(new Request('https://test.example/rise-buyer-catalog' + suffix, {method}));

test('all dated retail offers resolve by ID and point to the first-party storefront', async () => {
  const catalog = await call().json();
  assert.ok(Number.isFinite(Date.parse(catalog.retailObservedAt)));
  assert.equal(catalog.acceptsPaymentsAtThisEndpoint, false);
  assert.equal(new Set(catalog.offers.map(offer => offer.id)).size, catalog.offers.length);
  for (const offer of catalog.offers.filter(o => o.channel === 'retail_storefront')) {
    assert.equal(new URL(offer.productPage).origin, catalog.storefront);
    assert.ok(offer.observedLowPrice > 0 && offer.observedHighPrice >= offer.observedLowPrice);
    assert.ok(offer.observedAvailableVariants <= offer.observedTotalVariants);
    assert.deepEqual((await call('?id=' + offer.id).json()).offer, offer);
  }
});
test('Blackbook resolves to its licensed Gumroad download from both catalog routes', async () => {
  const {offer} = await call('?id=rise-blackbook').json();
  const page = new URL(offer.productPage);
  assert.equal(offer.channel, 'digital_download');
  assert.equal(offer.observedPrice, 200);
  assert.equal(offer.currency, 'USD');
  assert.equal(offer.license, 'Personal use only');
  assert.equal(page.origin + page.pathname, 'https://gxrey.gumroad.com/l/jnlkex');
  assert.equal(page.searchParams.get('utm_source'), 'bolt');
  assert.deepEqual((await call().json()).offers.find(item => item.id === offer.id), offer);
});
test('the pilot is an inquiry and the catalog refuses writes and unknown IDs', async () => {
  const {offer} = await call('?id=daemon-capital-pilot').json();
  assert.equal(offer.channel, 'business_inquiry');
  assert.equal(offer.proposedPrice, 1500);
  assert.equal(call('?id=no-such-offer').status, 404);
  assert.equal(call('', 'POST').status, 405);
  assert.equal(await call('', 'HEAD').text(), '');
});
