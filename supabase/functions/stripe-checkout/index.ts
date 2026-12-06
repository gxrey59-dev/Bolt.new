// The legacy collectible catalog no longer accepts new orders.
// Stripe webhook processing and historical records are unchanged.
Deno.serve((req: Request) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
    'Cache-Control': 'no-store',
  };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  return Response.json({ error: 'This collectible storefront is retired.' }, { status: 410, headers });
});
