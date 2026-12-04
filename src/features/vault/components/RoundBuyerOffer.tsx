import { useEffect, useState } from 'react';
import type { ArenaId } from '../types/game';

const catalog = import.meta.env.VITE_SUPABASE_URL + '/functions/v1/rise-buyer-catalog';
const productIds: Record<ArenaId, string> = {
  'vault-grid': 'rise-signature-series-graffiti-long-sleeve',
  'bullion-stacks': 'rise-r-series-printed-monogram-buckle-back-cap',
  'vault-lock': 'rise-strain-series-zkittlez-botanical-heavyweight-tee',
};

type Offer = { name: string; url: string; observedAt: string };

export function RoundBuyerOffer({ arena }: { arena: ArenaId }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [failed, setFailed] = useState(false);
  const [copy, setCopy] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    async function read() {
      setOffer(null);
      setFailed(false);
      setCopy('');
      try {
        const id = productIds[arena];
        const response = await fetch(catalog + '?id=' + encodeURIComponent(id), {
          cache: 'no-store', signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]),
        });
        if (!response.ok) throw Error();
        const { offer: item, retailObservedAt } = await response.json();
        const expectedPage = 'https://rise-streetwear-shop.fourthwall.com/products/' + id;
        if (item?.id !== id || item.channel !== 'retail_storefront' || item.productPage !== expectedPage
          || typeof item.name !== 'string' || !item.name.trim() || !Number.isFinite(Date.parse(retailObservedAt))) throw Error();
        const url = new URL(expectedPage);
        url.searchParams.set('utm_source', 'rise-strategy-table');
        url.searchParams.set('utm_medium', 'referral');
        url.searchParams.set('utm_campaign', arena);
        if (!abort.signal.aborted) setOffer({ name: item.name, url: url.href, observedAt: retailObservedAt });
      } catch { if (!abort.signal.aborted) setFailed(true); }
    }
    void read();
    return () => abort.abort();
  }, [arena, attempt]);
  return <section className="my-3 rounded-lg border border-emerald-700/50 p-3 text-sm text-zinc-200" aria-label="Buyer offer">
    <h3 className="font-semibold text-emerald-300">Buyer offer</h3>
    {offer ? <>
      <p className="my-2">{offer.name} · Catalog checked {new Date(offer.observedAt).toLocaleDateString()}. See checkout for current options.</p>
      <a href={offer.url} target="_blank" rel="noreferrer" className="underline">Open product on Fourthwall</a>
      <button type="button" className="ml-4 underline" onClick={async () => {
        try { await navigator.clipboard.writeText(offer.url); setCopy('Buyer link copied.'); }
        catch { setCopy('Copy the Fourthwall link above using your browser.'); }
      }}>Copy buyer link</button>
      {copy && <p role="status">{copy}</p>}
    </> : failed ? <p role="status">Catalog unavailable. <button type="button" className="underline" onClick={() => setAttempt(n => n + 1)}>Retry</button></p>
      : <p role="status">Checking the published buyer catalog…</p>}
  </section>;
}
