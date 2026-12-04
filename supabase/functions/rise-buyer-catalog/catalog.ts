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
const offers = [pilot, ...products];
const catalog = {
  name: 'RISE buyer catalog', version: 1, url: endpoint, access: 'Public GET; no account required.',
  howToUse: 'Read all offers here or append ?id= followed by an offer ID. Follow the purchase or inquiry route for the chosen offer.',
  storefront: storeUrl, retailObservedAt: store.observedAt,
  priceNote: 'Retail prices and stock are dated observations in USD. Recheck the selected variant, shipping and tax on Fourthwall.',
  acceptsPaymentsAtThisEndpoint: false,
  merchantStatusUrl: 'https://bydbweyercozwdxcbase.supabase.co/functions/v1/agent-merchant/reconcile',
  offers,
};
const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'public, max-age=300' };

export function catalogResponse(req: Request): Response {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return Response.json({ error: 'Read-only catalog' }, { status: 405, headers: { ...headers, Allow: 'GET, HEAD, OPTIONS' } });
  }
  const id = new URL(req.url).searchParams.get('id');
  const offer = id === null ? undefined : offers.find(item => item.id === id);
  const status = id !== null && !offer ? 404 : 200;
  const data = id === null ? catalog : offer ? { offer, retailObservedAt: store.observedAt, priceNote: catalog.priceNote, catalogUrl: endpoint } : { error: 'Unknown offer' };
  return new Response(req.method === 'HEAD' ? null : JSON.stringify(data, null, 2), { status, headers });
}
