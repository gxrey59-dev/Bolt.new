import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { AWAITING_FINALITY, normalizeHash, validRecipient, verifyPayment, type Rpc } from './payment-proof.ts';

const json = (data: object, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const hash = /^0x[a-f0-9]{64}$/;
type Proof = Parameters<typeof verifyPayment>[1] & { tx_hash: string | null };

const rpc: Rpc = async <T>(method: string, params: unknown[] = []) => {
  const response = await fetch(Deno.env.get('AUTOCASH_BASE_RPC_URL') || 'https://mainnet.base.org', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) throw new Error('RPC unavailable');
  const data = await response.json() as { result?: T; error?: object };
  if (data.error || !('result' in data)) throw new Error('RPC unavailable');
  return data.result ?? null;
};

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return json({ message: 'Method not allowed.' }, 405);
  try {
    const raw = await request.text();
    if (raw.length > 3500) return json({ message: 'Request too large.' }, 413);
    const body = JSON.parse(raw);
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const run = async <T>(p_action: string, p_args: object) => {
      const { data, error } = await db.rpc('rise_paid_delivery', { p_action, p_args });
      if (error) throw new Error('Checkout unavailable');
      return data as T;
    };
    if (body?.action === 'issue') {
      const payer = typeof body.payer === 'string' ? body.payer.trim().toLowerCase() : '';
      const business_name = typeof body.businessName === 'string' ? body.businessName.trim() : '';
      const contact_email = typeof body.contactEmail === 'string' ? body.contactEmail.trim() : '';
      if (!validRecipient(payer) || business_name.length < 1 || business_name.length > 80
         || contact_email.length > 120 || !/^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(contact_email)) {
        return json({ message: 'Enter a Base wallet, business name and valid business contact email.' }, 400);
      }
      const invoice = await run<{id:string;amount:number;recipient:string;error?:string}>('issue',
        { id: crypto.randomUUID(), payer, business_name, contact_email });
      if (invoice.error === 'invalid_payer') return json({ message: 'Pay with a buyer wallet outside the RISE treasury.' }, 400);
      if (invoice.error) return json({ message: 'No invoice was issued. Try again later.' }, invoice.error === 'rate_limited' ? 429 : 503);
      return json({ id: invoice.id, recipient: invoice.recipient, amount: (invoice.amount / 1e6).toFixed(6) }, 201);
    }
    if (!['verify','download'].includes(body?.action) || typeof body.id !== 'string' || !uuid.test(body.id)
        || typeof body.txHash !== 'string' || !hash.test(normalizeHash(body.txHash))) return json({ message: 'Enter the invoice ID and Base transaction hash.' }, 400);
    const tx = normalizeHash(body.txHash);
    const args = { id: body.id, hash: tx };
    if (body.action === 'download') {
      const result = await run<object | null>('download', args);
      return result ? json(result) : json({ message: 'No fulfilled job matches this receipt.' }, 404);
    }
    const proof = await run<Proof | null>('proof', args);
    if (!proof) return json({ message: 'Invoice not found.' }, 404);
    if (proof.tx_hash && proof.tx_hash !== tx) return json({ message: 'That invoice has a different verified payment.' }, 409);
    if (!proof.tx_hash) {
      const failure = await verifyPayment(rpc, proof, tx);
      if (failure) {
        const pending = failure === AWAITING_FINALITY || failure.startsWith('Transaction not found');
        if (pending) await run('queue', args);
        return json({ message: failure }, pending ? 202 : 422);
      }
    }
    const product = await run<object | null>('fulfill', args);
    return product ? json({ state: 'fulfilled' }) : json({ message: 'Receipt already used or unable to fulfill. Do not pay again.' }, 409);
  } catch {
    return json({ message: 'Checkout temporarily unavailable. If already paid, keep the invoice ID and retry the same hash.' }, 503);
  }
});
