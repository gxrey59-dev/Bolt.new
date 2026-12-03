import { publicStatus } from './status.ts';
const endpoint = new URL('/rest/v1/rpc/rise_public_receipt_status',Deno.env.get('SUPABASE_URL'));
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
Deno.serve(publicStatus(async () => {
  const response = await fetch(endpoint,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'content-type':'application/json'},
    body:'{}',signal:AbortSignal.timeout(4000),redirect:'error'});
  if (!response.ok) throw Error('Settlement read unavailable');
  return await response.json();
}));
