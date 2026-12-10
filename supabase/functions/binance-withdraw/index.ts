// Retired Dec 10, 2026: the exchange moved to Coinbase (read-only) and Binance
// withdrawals and sweeps are permanently off. This stub holds no exchange
// credentials and cannot move funds; every route answers 410 Gone.
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
  "Cache-Control": "no-store",
};

Deno.serve((req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  return Response.json({ error: "Binance withdrawals are retired. No funds can be moved through this endpoint." }, { status: 410, headers });
});
