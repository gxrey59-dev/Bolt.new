import { useCallback, useState } from 'react';
import { useVisibilityPolling } from '@/lib/useVisibilityPolling';

const manifest = import.meta.env.VITE_SUPABASE_URL + '/functions/v1/agent-merchant/manifest';

export function PaidJobStatus() {
  const [message, setMessage] = useState('Checking paid-job intake…');
  const refresh = useCallback(async () => {
    try {
      const response = await fetch(manifest, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw Error();
      const { verifiedJobs: terms } = await response.json();
      if (terms?.chainId !== 8453 || !['open', 'closed'].includes(terms.admission)) throw Error();
      if (terms.admission === 'closed') {
        const missing = [
          !terms.escrowWallet && 'escrow wallet',
          terms.costUpperBoundAtomic == null && 'verified cost bound',
        ].filter(Boolean);
        setMessage('Paid-job intake closed' + (missing.length ? ' · Missing ' + missing.join(' and ') : ''));
      } else {
        setMessage('Paid-job intake open · Fees accrue on verified settlement');
      }
    } catch {
      setMessage('Paid-job intake unavailable');
    }
  }, []);
  useVisibilityPolling(refresh, 60000);
  return <aside className="merchant-status"><strong>Verified job fees</strong><span>{message}</span><a href={manifest}>Live terms</a></aside>;
}
