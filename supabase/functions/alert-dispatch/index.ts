import { createClient } from 'npm:@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-cron-secret',
};

const db = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const BATCH = 20;

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== 'POST') {
    return Response.json({ error: 'Use POST' }, { status: 405, headers: corsHeaders });
  }

  const provided = req.headers.get('x-cron-secret') ?? '';
  if (!provided) return Response.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders });
  const { data: secret, error: secretError } = await db.from('internal_secrets')
    .select('value').eq('name', 'harvest_cron').maybeSingle();
  if (secretError || !secret || !timingSafeEqual(provided, secret.value)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders });
  }

  const apiKey = Deno.env.get('RESEND_API_KEY');
  const fromEmail = Deno.env.get('ALERT_FROM_EMAIL') ?? 'RISE Vault <onboarding@resend.dev>';
  const { data: ops, error: opsError } = await db.from('app_operators')
    .select('user_id').limit(50);
  if (opsError) return Response.json({ error: 'Recipient list unavailable' }, { status: 500, headers: corsHeaders });
  const recipientIds = (ops ?? []).map(o => o.user_id);

  // Operator email addresses live in the auth catalog, readable with the
  // service role via the Admin API.
  const recipients: string[] = [];
  for (const { user_id } of recipientIds) {
    const { data: userData } = await db.auth.admin.getUserById(user_id);
    const email = userData?.user?.email;
    if (email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) recipients.push(email);
  }

  const { data: pending, error: pendingError } = await db.from('operator_alerts')
    .select('id, kind, subject, body')
    .is('notified_at', null)
    .order('created_at')
    .limit(BATCH);
  if (pendingError) return Response.json({ error: 'Alert queue unavailable' }, { status: 500, headers: corsHeaders });
  if (!pending?.length) return Response.json({ sent: 0, queued: 0 }, { headers: corsHeaders });

  if (!apiKey) {
    return Response.json({ sent: 0, queued: pending.length, reason: 'RESEND_API_KEY not configured' }, { headers: corsHeaders });
  }
  if (recipients.length === 0) {
    return Response.json({ sent: 0, queued: pending.length, reason: 'No operator recipients' }, { headers: corsHeaders });
  }

  let sent = 0;
  for (const alert of pending) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: fromEmail,
          to: recipients,
          subject: alert.subject,
          text: alert.body,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        await db.from('operator_alerts').update({ notified_at: new Date().toISOString(), notify_error: null })
          .eq('id', alert.id);
        sent++;
      } else {
        const detail = await res.text().catch(() => '');
        await db.from('operator_alerts').update({ notify_error: `HTTP ${res.status}` })
          .eq('id', alert.id);
        console.error('Resend error', res.status, detail.slice(0, 200));
      }
    } catch (err) {
      await db.from('operator_alerts').update({ notify_error: 'Network error' }).eq('id', alert.id);
      console.error('Resend dispatch failed:', err instanceof Error ? err.message : err);
    }
  }

  return Response.json({ sent, queued: pending.length - sent }, { headers: corsHeaders });
});
