import store from './store.json' with { type: 'json' };

const endpoint = 'https://bydbweyercozwdxcbase.supabase.co/functions/v1/rise-buyer-catalog';
const storeUrl = 'https://rise-streetwear-shop.fourthwall.com';
const pilot = {
  id: 'daemon-capital-pilot',
  name: 'Daemon Capital · Maxwell’s Gate risk-policy replay',
  channel: 'business_inquiry',
  terms: 'Proposed fixed pilot fee for discussion',
  currency: 'USD',
  proposedPrice: 1500,
  scope: 'One team, one account, one liquid long-only linear strategy, up to 500 historical proposal frames.',
  deliveryTarget: 'Ten business days after usable exports and policy sign-off.',
  deliverables: ['Versioned risk policy', 'Decision log with pre- and post-trade measures', 'Review memo and walkthrough'],
  demo: 'https://wu-tang-financial-we-ktxe.bolt.host/#daemon-capital',
  inquiry: { method: 'Message RISE on Instagram', url: 'https://www.instagram.com/stay_loco/',
    subject: 'Daemon Capital pilot inquiry', requestedDetails: ['Strategy type', 'Approximate proposal count', 'Desired review date'] },
};
const products = store.products.map(product => ({ ...product, channel: 'retail_storefront',
  purchaseMethod: 'Select a variant on the retailer product page and complete checkout there.' }));
const blackbook = {
  id: 'rise-blackbook',
  name: 'RISE Blackbook: 100 Graffiti Coloring Pages',
  channel: 'digital_download',
  productPage: 'https://gxrey.gumroad.com/l/jnlkex?utm_source=bolt&utm_medium=referral&utm_campaign=buyer_catalog',
  currency: 'USD',
  observedPrice: 200,
  priceObservedAt: '2026-12-04T13:34:00Z',
  license: 'Personal use only',
  deliverables: ['Printable PDF with 100 pages', '100 individual PNG files'],
  purchaseMethod: 'Review the current price and any tax on Gumroad. Complete checkout there to receive the digital edition.',
};
const offers = [pilot, ...products, blackbook];
const gumroadCheckout = new URL(blackbook.productPage);
gumroadCheckout.searchParams.set('wanted', 'true');
const agentApi = endpoint + '/openapi.json';
const catalog = {
  name: 'RISE buyer catalog', version: 1, url: endpoint, access: 'Public GET; no account required.',
  howToUse: 'Read all offers here or append ?id= followed by an offer ID. Follow the purchase or inquiry route for the chosen offer.',
  storefront: storeUrl, retailObservedAt: store.observedAt, agentApi,
  priceNote: 'Prices and stock are dated observations in USD. Check the linked seller page for the current price, availability, tax and any shipping.',
  acceptsPaymentsAtThisEndpoint: false,
  merchantStatusUrl: 'https://bydbweyercozwdxcbase.supabase.co/functions/v1/agent-merchant/reconcile',
  offers,
};
function operation(operationId: string, summary: string, lookup = false) {
  const response = { description: summary, content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } } };
  return { get: { operationId, summary,
    parameters: lookup ? [{ name: 'id', in: 'query', required: true, schema: { type: 'string' }, description: 'Offer ID from listOffers' }] : [],
    responses: lookup ? { '200': response, '400': { description: 'Missing ID' }, '404': { description: 'Unknown ID' } } : { '200': response } } };
}
const api = {
  openapi: '3.1.0',
  info: { title: 'RISE buyer catalog', version: '1.1.0', description: 'Discover offers and obtain the next step for a buyer. The merchant handles final pricing, payment and delivery.' },
  servers: [{ url: endpoint }],
  paths: {
    '/offers': operation('listOffers', 'List current catalog entries, observed prices and offer IDs'),
    '/handoff': operation('getBuyerHandoff', 'Get a hosted checkout, a variant selection page, or inquiry instructions for one offer', true),
  },
};
function buyerHandoff(id: string | null) {
  if (!id) return { status: 400, data: { error: 'An offer ID is required' } };
  if (id === blackbook.id) return { status: 200, data: {
    offerId: id, action: 'review_hosted_checkout', url: gumroadCheckout.href, merchant: 'Gumroad',
    observedUnitPrice: blackbook.observedPrice, currency: blackbook.currency, license: blackbook.license,
    priceObservedAt: blackbook.priceObservedAt, buyerConfirmationRequired: true, paymentSubmitted: false,
  } };
  if (id === pilot.id) return { status: 200, data: { offerId: id, action: 'inquire', inquiry: pilot.inquiry, paymentSubmitted: false } };
  const product = products.find(item => item.id === id);
  if (!product) return { status: 404, data: { error: 'Unknown offer' } };
  return { status: 200, data: { offerId: id, action: 'select_variant', url: product.productPage,
    merchant: 'Fourthwall', currency: product.currency, observedLowPrice: product.observedLowPrice,
    observedHighPrice: product.observedHighPrice, priceObservedAt: store.observedAt, buyerConfirmationRequired: true, paymentSubmitted: false } };
}
const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*',
  Link: '<' + agentApi + '>; rel="service-desc"; type="application/json"',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'public, max-age=300' };

export function catalogResponse(req: Request): Response {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return Response.json({ error: 'Read-only catalog' }, { status: 405, headers: { ...headers, Allow: 'GET, HEAD, OPTIONS' } });
  }
  const url = new URL(req.url);
  const id = url.searchParams.get('id');
  const route = url.pathname.replace(/\/$/, '').split('/').pop();
  if (route === 'openapi.json' || route === 'handoff' || route === 'offers') {
    const { status, data } = route === 'handoff' ? buyerHandoff(id) : { status: 200, data: route === 'offers' ? catalog : api };
    return new Response(req.method === 'HEAD' ? null : JSON.stringify(data), { status, headers });
  }
  const offer = id === null ? undefined : offers.find(item => item.id === id);
  const status = id !== null && !offer ? 404 : 200;
  const data = id === null ? catalog : offer ? { offer, retailObservedAt: store.observedAt, priceNote: catalog.priceNote, catalogUrl: endpoint } : { error: 'Unknown offer' };
  return new Response(req.method === 'HEAD' ? null : JSON.stringify(data, null, 2), { status, headers });
}
