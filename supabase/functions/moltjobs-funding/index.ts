import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import * as viem from 'npm:viem@2.21.55';
import { BASE_RPC, createMoltjobsFunding } from '../_shared/moltjobs-funding-core.mjs';
import { createFundingHandler } from './handler.mjs';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const client = viem.createPublicClient({ transport: viem.http(BASE_RPC, {
  retryCount: 0, timeout: 6000,
  fetchOptions: { redirect: 'error' },
}) });
const { readTerms, verifyFunding } = createMoltjobsFunding(viem);
const claim = async (ticket: string) => {
  const { data, error } = await db.rpc('rise_moltjobs_claim_funding', { p_ticket: ticket });
  if (error) throw new Error('Private scout authorization unavailable');
  return data;
};
Deno.serve(createFundingHandler({ claim, readTerms, verifyFunding, client }));
