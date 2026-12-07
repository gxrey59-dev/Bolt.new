import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

/**
 * VAULT OVERSEER — server-side gate.
 *
 * HARD RULE: this function can NEVER move real money. It validates the
 * operator, MFA/session freshness, and the requested capability, and it
 * REJECTS — before anything happens — any real_write, sign, pay, claim,
 * submit, broadcast, live Stripe write, USDC transfer, escrow claim, or
 * automatic sweep. Allowed capabilities: read, simulate, sandbox_write
 * (sandbox tables ONLY), game_god (client-side god game only).
 *
 * MFA: the JWT `aal` claim must be `aal2` for simulate / sandbox_write /
 * game_god. A session without MFA may only `read`. Sessions older than
 * 12 hours are rejected outright. Sweep destinations are recorded, never
 * executed, here — the sweep itself is signed in the operator's own
 * wallet, outside God Mode.
 *
 * NOT YET DEPLOYED. Deploy with:
 *   supabase functions deploy overseer
 * after applying supabase/migrations/20261206170000_overseer_sandbox_tables.sql
 * and supabase/migrations/20261206170100_sweep_destinations.sql
 * (see docs/OVERSEER.md). No secrets in VITE_; Stripe test mode only.
 */

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};

const reply = (data: object, status = 200) => Response.json(data, { status, headers });

const ALLOWED = new Set(['read', 'simulate', 'sandbox_write', 'game_god']);
const FORBIDDEN = new Set([
  'real_write', 'sign', 'pay', 'claim', 'submit', 'broadcast',
  'live_stripe_write', 'usdc_transfer', 'escrow_claim', 'escrow_submit',
  'escrow_pay', 'auto_sweep',
]);

const SANDBOX_TABLES = new Set([
  'sandbox_ledger', 'sandbox_payments', 'sandbox_wallets', 'sandbox_escrow',
]);

const SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return reply({ message: 'Method not allowed.' }, 405);
  const auth = req.headers.get('Authorization');
  if (!auth?.startsWith('Bearer ')) return reply({ message: 'Operator sign-in required.' }, 401);
  const token = auth.slice(7);

  const claims = decodeJwtPayload(token);
  if (claims) {
    const iat = typeof claims.iat === 'number' ? claims.iat : 0;
    if (Date.now() / 1000 - iat > SESSION_MAX_AGE_SECONDS) {
      return reply({ message: 'Session too old — sign in again (MFA).' }, 401);
    }
  }

  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: { user }, error } = await db.auth.getUser(token);
    if (error || !user) return reply({ message: 'Operator sign-in required.' }, 401);
    // Narrow once: `user` is `User | null` from getUser, and TS does not carry
    // the early-return narrowing into the `audit` closure below, so capture
    // the non-null user in a local const and use it everywhere after this.
    const authedUser = user;
    const operator = await db.from('app_operators').select('user_id').eq('user_id', authedUser.id).maybeSingle();
    if (operator.error || !operator.data) return reply({ message: 'Operator access required.' }, 403);

    const input = await req.json().catch(() => null) as
      | { capability?: unknown; action?: unknown; table?: unknown; row?: unknown }
      | null;
    if (!input || typeof input.capability !== 'string') {
      return reply({ message: 'Invalid request: capability is required.' }, 400);
    }
    const capability = input.capability;

    // Hard rule: forbidden capabilities are refused before anything happens.
    if (FORBIDDEN.has(capability)) {
      await db.from('overseer_audit_events').insert({
        user_id: authedUser.id, capability, action: 'denied',
        detail: `Forbidden capability refused: ${capability}`,
      });
      return reply({
        message: `Forbidden capability "${capability}": God Mode never moves real money.`,
      }, 403);
    }
    if (!ALLOWED.has(capability)) {
      return reply({ message: `Unknown capability "${capability}".` }, 400);
    }

    // MFA gate: only `read` is available without aal2.
    const aal = claims?.aal;
    if (capability !== 'read' && aal !== 'aal2') {
      return reply({
        message: 'MFA required: sign in with a second factor for simulate, sandbox_write, or game_god.',
      }, 403);
    }

    async function audit(action: string, detail: string) {
      await db.from('overseer_audit_events').insert({
        user_id: authedUser.id, capability, action, detail,
      });
    }

    if (capability === 'read') {
      await audit('read', 'Overseer read access granted (operator, session fresh).');
      return reply({ ok: true, capability, mfa: aal === 'aal2' });
    }
    if (capability === 'simulate' || capability === 'game_god') {
      await audit(capability, 'Simulation-only capability granted. No real state touched.');
      return reply({ ok: true, capability, simulation: true });
    }

    // sandbox_write: ONLY the isolated sandbox tables, never real tables.
    if (typeof input.table !== 'string' || !SANDBOX_TABLES.has(input.table)) {
      return reply({
        message: 'sandbox_write is limited to sandbox_ledger, sandbox_payments, sandbox_wallets, sandbox_escrow.',
      }, 400);
    }
    if (typeof input.row !== 'object' || input.row === null || Array.isArray(input.row)) {
      return reply({ message: 'sandbox_write requires a row object.' }, 400);
    }
    const action = typeof input.action === 'string' ? input.action : 'insert';
    if (action !== 'insert') return reply({ message: 'Only insert is allowed in the sandbox.' }, 400);
    const { error: insertError } = await db.from(input.table).insert({
      ...(input.row as Record<string, unknown>),
      created_by: authedUser.id,
    });
    if (insertError) return reply({ message: 'Sandbox write failed.' }, 503);
    await audit('sandbox_write', `Inserted sandbox row into ${input.table}.`);
    return reply({ ok: true, capability, table: input.table, simulation: true });
  } catch {
    return reply({ message: 'Overseer gate unavailable.' }, 503);
  }
});
