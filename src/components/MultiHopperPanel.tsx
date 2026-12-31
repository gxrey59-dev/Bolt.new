import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  ExternalLink,
  Loader2,
  RefreshCw,
  Route,
  Send,
  Trophy,
  Wallet,
  XCircle,
} from 'lucide-react';
import { operatorFetch } from '@/lib/operatorAuth';
import { useVisibilityPolling } from '@/lib/useVisibilityPolling';

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const QUALIFYING_VOLUME_USD = 100000;

interface ChallengeFacts {
  deadlineUtc: string;
  guaranteedPoolUsd: number;
  maxPoolUsd: number;
  qualifyingVolumeUsd: number;
  integratorShareBps: number;
  listingUrl: string;
  measurementWindow?: string;
  measurementWindowClosed?: boolean;
}

interface UsageSummary {
  totalTransfers?: number;
  completedTransfers?: number;
  totalVolumeRaw?: string;
  totalFlatFeeEarned?: number;
  isTestMode?: boolean;
}

interface StatusResponse {
  configured: boolean;
  mode: 'test' | 'live' | 'unconfigured';
  usage: UsageSummary | null;
  usageError?: string | null;
  challenge: ChallengeFacts;
  setup?: string[];
}

interface RouteRow {
  id: string;
  external_id: string;
  transfer_id: number | null;
  mode: string;
  token_mint: string;
  token_symbol: string | null;
  amount_raw: string;
  amount_tokens: string;
  source_owner: string;
  recipient_wallet: string | null;
  destinations: { wallet: string; amountRaw: string }[] | null;
  hops: number;
  status: string;
  created_at: string;
}

interface EstimateResult {
  source: 'live' | 'local';
  mode?: string;
  estimate: Record<string, unknown>;
}

function lamportsToSol(raw: string | undefined): number {
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n / 1e9 : 0;
}

function shortAddr(addr: string | null | undefined): string {
  if (!addr) return '—';
  return addr.length > 12 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;
}

export default function MultiHopperPanel() {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [statusError, setStatusError] = useState('');
  const [routes, setRoutes] = useState<RouteRow[]>([]);
  const [routesError, setRoutesError] = useState('');

  const [token, setToken] = useState<'SOL' | 'USDC'>('SOL');
  const [amount, setAmount] = useState('0.1');
  const [hops, setHops] = useState(3);
  const [destCount, setDestCount] = useState(1);
  const [estimate, setEstimate] = useState<EstimateResult | null>(null);
  const [estimateError, setEstimateError] = useState('');
  const [estimating, setEstimating] = useState(false);

  // CoinGecko execution-quality price check (Long Tail hackathon: CoinGecko
  // data is core to routed payouts — the estimate is checked against the
  // CoinGecko mid price, on demand only, free tier).
  const [priceCheck, setPriceCheck] = useState<Record<string, unknown> | null>(null);
  const [priceCheckError, setPriceCheckError] = useState('');
  const [priceChecking, setPriceChecking] = useState(false);
  const quoteRevision = useRef(0);

  const [sourceOwner, setSourceOwner] = useState('');
  const [recipient, setRecipient] = useState('');
  const [destInputs, setDestInputs] = useState([{ wallet: '', amount: '' }]);
  const [multiDest, setMultiDest] = useState(false);
  const [arrivalHours, setArrivalHours] = useState(1);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [created, setCreated] = useState<{ transfer: Record<string, unknown>; route: RouteRow } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [prepareResult, setPrepareResult] = useState<Record<string, unknown> | null>(null);

  const load = useCallback(async () => {
    // Status and routes are independent — fetch concurrently instead of
    // sequentially (was 2 × round-trip on every mount and 60s refresh).
    const [statusRes, routesRes] = await Promise.allSettled([
      operatorFetch('multihopper?action=status'),
      operatorFetch('multihopper?action=list'),
    ]);
    if (statusRes.status === 'fulfilled') {
      try {
        const res = statusRes.value;
        if (!res.ok) throw new Error('Status could not be loaded.');
        const body: unknown = await res.json().catch(() => null);
        // The panel reads status.challenge directly; reject a body without it rather than crash the panel.
        if (typeof body !== 'object' || body === null || typeof (body as { challenge?: unknown }).challenge !== 'object' || (body as { challenge?: unknown }).challenge === null) {
          throw new Error('Status response was malformed.');
        }
        setStatus(body as StatusResponse);
        setStatusError('');
      } catch (e) {
        setStatusError(e instanceof Error ? e.message : 'Status failed.');
      }
    } else {
      setStatusError(statusRes.reason instanceof Error ? statusRes.reason.message : 'Status failed.');
    }
    if (routesRes.status === 'fulfilled') {
      try {
        const res = routesRes.value;
        if (!res.ok) throw new Error('Routes could not be loaded.');
        const data = await res.json();
        setRoutes(Array.isArray(data.routes) ? data.routes : []);
        setRoutesError('');
      } catch (e) {
        setRoutesError(e instanceof Error ? e.message : 'Routes failed.');
      }
    } else {
      setRoutesError(routesRes.reason instanceof Error ? routesRes.reason.message : 'Routes failed.');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useVisibilityPolling(load, 60_000);

  const decimals = token === 'SOL' ? 9 : 6;
  const amountRaw = (() => {
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) return '';
    return BigInt(Math.round(n * 10 ** decimals)).toString();
  })();

  function clearQuote() {
    // Edits and fresh estimates both supersede all in-flight quote work.
    quoteRevision.current += 1;
    setEstimate(null);
    setEstimateError('');
    setEstimating(false);
    setPriceCheck(null);
    setPriceCheckError('');
    setPriceChecking(false);
    return quoteRevision.current;
  }

  async function runEstimate() {
    const revision = clearQuote();
    if (!amountRaw || amountRaw === '0') {
      setEstimateError('Enter a positive amount supported by this token.');
      return;
    }
    setEstimating(true);
    try {
      const res = await operatorFetch('multihopper?action=estimate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tokenMint: token === 'SOL' ? SOL_MINT : USDC_MINT,
          amountRaw,
          hops,
          destinationCount: destCount,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      if (revision === quoteRevision.current) setEstimate(data as EstimateResult);
    } catch (e) {
      if (revision === quoteRevision.current) setEstimateError(e instanceof Error ? e.message : 'Estimate failed.');
    } finally {
      if (revision === quoteRevision.current) setEstimating(false);
    }
  }

  async function runPriceCheck() {
    const revision = quoteRevision.current;
    const est = estimate?.estimate as { percentFeeRaw?: string; hopAmountRaw?: string } | undefined;
    const amt = Number(amount);
    if (!est?.hopAmountRaw || !amountRaw || !Number.isFinite(amt) || amt <= 0) {
      setPriceCheckError('Run an estimate first.');
      return;
    }
    // Total fee = amount − received, in base units. That includes the flat
    // per-hop charge on live estimates; passing percentFeeRaw alone
    // understated the fee by the flat charge (and made the CoinGecko
    // "fee vs 0.5%" deviation look like an error instead of the hop fees).
    let feeTokens: number;
    let receivedTokens: number;
    try {
      feeTokens = Number(BigInt(amountRaw) - BigInt(est.hopAmountRaw)) / 10 ** decimals;
      receivedTokens = Number(BigInt(est.hopAmountRaw)) / 10 ** decimals;
    } catch {
      setPriceCheckError('Estimate amounts could not be read — run the estimate again.');
      return;
    }
    setPriceChecking(true);
    setPriceCheck(null);
    setPriceCheckError('');
    try {
      const res = await operatorFetch('coingecko-price?action=route-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          amount: amt,
          fee: feeTokens,
          received: receivedTokens,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      if (revision === quoteRevision.current) setPriceCheck(data as Record<string, unknown>);
    } catch (e) {
      if (revision === quoteRevision.current) setPriceCheckError(e instanceof Error ? e.message : 'Price check failed.');
    } finally {
      if (revision === quoteRevision.current) setPriceChecking(false);
    }
  }

  async function createRoute() {
    setCreateError('');
    setCreated(null);
    setPrepareResult(null);
    if (!amountRaw) { setCreateError('Enter a positive amount.'); return; }
    if (!sourceOwner) { setCreateError('Enter the source wallet that will sign.'); return; }
    const destinations = multiDest
      ? destInputs.filter((d) => d.wallet || d.amount)
      : null;
    if (multiDest && (!destinations || destinations.length === 0)) {
      setCreateError('Add at least one destination.');
      return;
    }
    if (!multiDest && !recipient) { setCreateError('Enter a recipient wallet.'); return; }
    setCreating(true);
    try {
      // Validate destination amounts up front: Number('') is 0 and
      // BigInt(NaN) throws, so an empty or garbage amount used to reach
      // the API call and fail there with a generic "Create failed."
      const destRaw = multiDest
        ? destinations!.map((d) => {
          const n = Number(d.amount);
          if (!d.wallet.trim()) throw new Error('Every destination needs a wallet address.');
          if (!Number.isFinite(n) || n <= 0) throw new Error(`Destination ${d.wallet.trim()} needs a positive amount.`);
          return {
            wallet: d.wallet.trim(),
            amountRaw: BigInt(Math.round(n * 10 ** decimals)).toString(),
          };
        })
        : undefined;
      if (destRaw) {
        const shareSum = destRaw.reduce((s, d) => s + BigInt(d.amountRaw), 0n);
        if (shareSum !== BigInt(amountRaw)) {
          throw new Error('Destination shares must sum to the amount exactly.');
        }
      }
      const res = await operatorFetch('multihopper?action=create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tokenMint: token === 'SOL' ? SOL_MINT : USDC_MINT,
          tokenSymbol: token,
          tokenDecimals: decimals,
          amountRaw,
          sourceOwner: sourceOwner.trim(),
          ...(multiDest ? { destinations: destRaw } : { recipientWallet: recipient.trim() }),
          hops,
          arrivalSeconds: arrivalHours * 3600,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setCreated(data as { transfer: Record<string, unknown>; route: RouteRow });
      await load();
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : 'Create failed.');
    } finally {
      setCreating(false);
    }
  }

  async function prepareRoute(transferId: number) {
    setPreparing(true);
    setPrepareResult(null);
    try {
      const res = await operatorFetch('multihopper?action=prepare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transferId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setPrepareResult(data as Record<string, unknown>);
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : 'Prepare failed.');
    } finally {
      setPreparing(false);
    }
  }

  const mode = status?.mode ?? 'unconfigured';
  const modeBadge = mode === 'live'
    ? <span className="rounded-full bg-red-500/15 px-3 py-1 text-[11px] font-semibold text-red-400">Live mainnet</span>
    : mode === 'test'
      ? <span className="rounded-full bg-blue-500/15 px-3 py-1 text-[11px] font-semibold text-blue-400">Testnet · devnet</span>
      : <span className="rounded-full bg-amber-500/15 px-3 py-1 text-[11px] font-semibold text-amber-400">Not configured</span>;

  const volumeSol = lamportsToSol(status?.usage?.totalVolumeRaw);
  const feesEarnedSol = ((status?.usage?.totalFlatFeeEarned ?? 0) / 1e9).toFixed(6);
  const windowClosed = status?.challenge?.measurementWindowClosed === true;

  const est = estimate?.estimate as Record<string, unknown> | undefined;
  const fee = est as { percentFeeRaw?: string; integratorPercentShare?: string; hopAmountRaw?: string; percentFeeBps?: number; flatFeeNote?: string } | undefined;

  return (
    <section>
      <div className="mb-4 flex items-center gap-2">
        <Route className="h-5 w-5 text-cyan-400" />
        <h2 className="text-base font-semibold text-zinc-200">MultiHopper Routes</h2>
        <span className="ml-auto">{modeBadge}</span>
      </div>

      {statusError && <p className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">{statusError}</p>}

      <div className="space-y-4">
        {/* Challenge card */}
        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
          <div className="mb-2 flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-zinc-200">Build &amp; Route Challenge</h3>
            <a className="ml-auto flex items-center gap-1 text-[11px] text-cyan-400" href={status?.challenge?.listingUrl ?? 'https://superteam.fun/earn/listing/multihopper-build-and-route-challenge-up-to-dollar50000-revenue-share-1/'} target="_blank" rel="noopener noreferrer">
              Superteam Earn <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <div className="grid grid-cols-3 gap-3 text-center">
            <div><p className="text-[11px] uppercase text-zinc-500">Prize pool</p><p className="font-mono text-sm text-zinc-200">$5k → $50k</p></div>
            <div><p className="text-[11px] uppercase text-zinc-500">Deadline</p><p className="font-mono text-sm text-zinc-200">Jan 11, 2027</p></div>
            <div><p className="text-[11px] uppercase text-zinc-500">Your share</p><p className="font-mono text-sm text-zinc-200">0.25% / route</p></div>
          </div>
          <div className="mt-3">
            <div className="flex justify-between text-[11px] text-zinc-500">
              <span>Routed to date: {volumeSol.toFixed(4)} SOL</span>
              <span>{feesEarnedSol} SOL earned</span>
            </div>
            <p className="mt-1 text-[11px] text-zinc-500">
              {windowClosed
                ? `The challenge measurement window (${status?.challenge?.measurementWindow ?? 'Oct 21–Nov 30, 2026'}) is closed — volume routed now does not count toward the $${QUALIFYING_VOLUME_USD.toLocaleString()} prize bar, and the prize is out of reach at $0 window volume. What still pays is the 0.25% integrator share on every route, which MultiHopper measures from collected fees.`
                : `${volumeSol.toFixed(4)} SOL routed. The prize needs real users routing real money, and that bar is not manufactured.`}
            </p>
          </div>
        </div>

        {/* Setup card */}
        {mode === 'unconfigured' && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
            <div className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-amber-400" /><h3 className="text-sm font-semibold text-amber-300">Not connected yet</h3></div>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs text-zinc-300">
              <li>Register at business.multihopper.com/developers for an API key (Tier 1, first 500 developers).</li>
              <li>Add it as a Supabase secret named MULTIHOPPER_API_KEY — mh_test_* for devnet, mh_live_* for mainnet.</li>
              <li>Live mainnet routing also needs MULTIHOPPER_LIVE_ENABLED set to &quot;true&quot;.</li>
            </ol>
            <p className="mt-2 text-[11px] text-zinc-500">Until then the estimator below runs on exact local fee math (0.5% fee, 0.25% to you) and clearly says so — hop fees are priced only by the live estimate.</p>
          </div>
        )}

        {/* Estimator */}
        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
          <h3 className="mb-2 text-sm font-semibold text-zinc-200">Fee estimator</h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="text-xs text-zinc-400">Token
              <select className="mt-1 w-full rounded bg-zinc-800 px-2 py-1.5 text-zinc-200" value={token} onChange={(e) => { clearQuote(); setToken(e.target.value as 'SOL' | 'USDC'); }}>
                <option value="SOL">SOL</option>
                <option value="USDC">USDC</option>
              </select>
            </label>
            <label className="text-xs text-zinc-400">Amount
              <input className="mt-1 w-full rounded bg-zinc-800 px-2 py-1.5 text-zinc-200" value={amount} onChange={(e) => { clearQuote(); setAmount(e.target.value); }} inputMode="decimal" />
            </label>
            <label className="text-xs text-zinc-400">Hops (3–10)
              <input className="mt-1 w-full rounded bg-zinc-800 px-2 py-1.5 text-zinc-200" type="number" min={3} max={10} value={hops} onChange={(e) => { clearQuote(); setHops(Number(e.target.value)); }} />
            </label>
            <label className="text-xs text-zinc-400">Destinations
              <input className="mt-1 w-full rounded bg-zinc-800 px-2 py-1.5 text-zinc-200" type="number" min={1} max={20} value={destCount} onChange={(e) => { clearQuote(); setDestCount(Number(e.target.value)); }} />
            </label>
          </div>
          <button className="mt-2 rounded bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50" disabled={estimating} onClick={() => void runEstimate()}>
            {estimating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Estimate fees'}
          </button>
          {estimateError && <p className="mt-2 text-xs text-red-300">{estimateError}</p>}
          {estimate && fee && (
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div><p className="text-zinc-500">Source</p><p className="font-mono text-zinc-200">{estimate.source === 'live' ? `Live · ${estimate.mode}` : 'Local math'}</p></div>
              <div><p className="text-zinc-500">Fee (0.5%)</p><p className="font-mono text-zinc-200">{fee.percentFeeRaw ? `${(Number(fee.percentFeeRaw) / 10 ** decimals).toFixed(decimals === 9 ? 6 : 2)} ${token}` : '—'}</p></div>
              <div><p className="text-zinc-500">Your share (0.25%)</p><p className="font-mono text-emerald-400">{fee.integratorPercentShare ? `${(Number(fee.integratorPercentShare) / 10 ** decimals).toFixed(decimals === 9 ? 6 : 2)} ${token}` : '—'}</p></div>
              <div><p className="text-zinc-500">Recipient receives</p><p className="font-mono text-zinc-200">{fee.hopAmountRaw ? `${(Number(fee.hopAmountRaw) / 10 ** decimals).toFixed(decimals === 9 ? 6 : 2)} ${token}` : '—'}</p></div>
              {fee.flatFeeNote && <p className="col-span-2 text-[11px] text-zinc-500 sm:col-span-4">{String(fee.flatFeeNote)}</p>}
            </div>
          )}
        </div>

        {/* CoinGecko price check — Long Tail hackathon */}
        {estimate && (
          <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
            <h3 className="mb-1 text-sm font-semibold text-zinc-200">CoinGecko price check</h3>
            <p className="text-[11px] text-zinc-500">Execution quality for this route, priced at the CoinGecko mid — the Long Tail (CoinGecko × Superteam) entry point. Free public API, on demand only.</p>
            <button className="mt-2 rounded bg-zinc-700 px-3 py-1.5 text-xs font-semibold text-zinc-100 disabled:opacity-50" disabled={priceChecking} onClick={() => void runPriceCheck()}>
              {priceChecking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Check price with CoinGecko'}
            </button>
            {priceCheckError && <p className="mt-2 text-xs text-red-300">{priceCheckError}</p>}
            {priceCheck && (() => {
              const check = priceCheck.check as Record<string, number> | undefined;
              if (!check) return null;
              return (
                <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                  <div><p className="text-zinc-500">{token} mid (CoinGecko)</p><p className="font-mono text-zinc-200">${Number(priceCheck.midUsd).toFixed(token === 'USDC' ? 4 : 2)}</p></div>
                  <div><p className="text-zinc-500">Routed value</p><p className="font-mono text-zinc-200">${check.amountUsd.toFixed(2)}</p></div>
                  <div><p className="text-zinc-500">Fee in USD</p><p className="font-mono text-zinc-200">${check.feeUsd.toFixed(4)} ({check.feePctOfValue.toFixed(2)}% of value)</p></div>
                  <div><p className="text-zinc-500">Flat hop fees (above 0.5%)</p><p className={`font-mono ${Number(check.flatFeeUsd ?? check.feeDeviationUsd) < 0.01 ? 'text-emerald-400' : 'text-amber-300'}`}>${Number(check.flatFeeUsd ?? check.feeDeviationUsd).toFixed(4)}</p></div>
                  <p className="col-span-2 text-[11px] text-zinc-500 sm:col-span-4">Recipient receives ${check.receivedUsd.toFixed(2)} ({check.receivedPctOfValue.toFixed(2)}% of value) · priced {typeof priceCheck.fetchedAt === 'string' ? new Date(priceCheck.fetchedAt).toLocaleTimeString() : '—'}</p>
                </div>
              );
            })()}
          </div>
        )}

        {/* Route builder */}
        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
          <div className="mb-2 flex items-center gap-2">
            <Send className="h-4 w-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-zinc-200">Plan a routed payout</h3>
            <span className="ml-auto flex items-center gap-1.5 rounded-full bg-cyan-500/15 px-3 py-1 text-[11px] font-semibold text-cyan-400"><Coins className="h-3 w-3" /> Nothing moves until you sign</span>
          </div>
          <div className="space-y-2">
            <label className="block text-xs text-zinc-400">Source wallet (signs the route)
              <input className="mt-1 w-full rounded bg-zinc-800 px-2 py-1.5 font-mono text-zinc-200" value={sourceOwner} onChange={(e) => setSourceOwner(e.target.value)} placeholder="Solana wallet address" />
            </label>
            <label className="flex items-center gap-2 text-xs text-zinc-300">
              <input type="checkbox" checked={multiDest} onChange={(e) => setMultiDest(e.target.checked)} /> Multi-destination (up to 20 wallets, one route)
            </label>
            {!multiDest ? (
              <label className="block text-xs text-zinc-400">Recipient wallet
                <input className="mt-1 w-full rounded bg-zinc-800 px-2 py-1.5 font-mono text-zinc-200" value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="Solana wallet address" />
              </label>
            ) : (
              <div className="space-y-1">
                {destInputs.map((d, i) => (
                  <div key={i} className="flex gap-2">
                    <input className="min-w-0 flex-1 rounded bg-zinc-800 px-2 py-1.5 font-mono text-xs text-zinc-200" value={d.wallet} placeholder="Wallet" onChange={(e) => setDestInputs((rows) => rows.map((r, j) => (j === i ? { ...r, wallet: e.target.value } : r)))} />
                    <input className="w-24 rounded bg-zinc-800 px-2 py-1.5 text-xs text-zinc-200" value={d.amount} placeholder={`Amount ${token}`} inputMode="decimal" onChange={(e) => setDestInputs((rows) => rows.map((r, j) => (j === i ? { ...r, amount: e.target.value } : r)))} />
                  </div>
                ))}
                <button className="text-xs text-cyan-400" disabled={destInputs.length >= 20} onClick={() => setDestInputs((rows) => [...rows, { wallet: '', amount: '' }])}>+ Add destination</button>
                <p className="text-[11px] text-zinc-500">Shares must sum to the amount exactly.</p>
              </div>
            )}
            <label className="block text-xs text-zinc-400">Arrival in (hours)
              <input className="mt-1 w-24 rounded bg-zinc-800 px-2 py-1.5 text-zinc-200" type="number" min={1} max={720} value={arrivalHours} onChange={(e) => setArrivalHours(Number(e.target.value))} />
            </label>
          </div>
          <button
            className="mt-3 rounded bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            disabled={creating || mode === 'unconfigured'}
            onClick={() => void createRoute()}
          >
            {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : mode === 'unconfigured' ? 'Connect MultiHopper to plan routes' : 'Create route (plans only — no funds move)'}
          </button>
          {createError && <p className="mt-2 text-xs text-red-300">{createError}</p>}
          {created && (
            <div className="mt-3 rounded border border-emerald-500/30 bg-emerald-500/10 p-2 text-xs text-emerald-200">
              <p className="flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" /> Route planned — transfer #{String((created.transfer as Record<string, unknown>).id ?? '?')} · {String((created.transfer as Record<string, unknown>).status ?? 'created')}</p>
              <p className="mt-1 text-zinc-300">Next: prepare the unsigned bundle, sign it with the source wallet, broadcast in order, then confirm. This server never signs.</p>
              <button className="mt-2 rounded bg-zinc-800 px-2 py-1 text-xs text-zinc-200 disabled:opacity-50" disabled={preparing || typeof (created.transfer as Record<string, unknown>).id !== 'number'} onClick={() => void prepareRoute((created.transfer as Record<string, unknown>).id as number)}>
                {preparing ? 'Preparing…' : 'Prepare unsigned bundle'}
              </button>
              {prepareResult && (
                <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-zinc-950 p-2 font-mono text-[11px] text-zinc-300">{JSON.stringify(prepareResult, null, 2).slice(0, 2000)}</pre>
              )}
            </div>
          )}
        </div>

        {/* Routes */}
        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
          <div className="mb-2 flex items-center gap-2">
            <Wallet className="h-4 w-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-zinc-200">Routes</h3>
            <button className="ml-auto text-zinc-400" title="Refresh" onClick={() => void load()}><RefreshCw className="h-4 w-4" /></button>
          </div>
          {routesError && <p className="text-xs text-red-300">{routesError}</p>}
          {routes.length === 0 ? (
            <p className="text-xs text-zinc-500">No routes yet. Plan one above — it records here and on MultiHopper.</p>
          ) : (
            <div className="space-y-1">
              {routes.map((r) => (
                <div key={r.id} className="flex items-center justify-between rounded-lg px-2 py-1.5 text-xs hover:bg-zinc-800/40">
                  <span className="flex items-center gap-1.5">
                    {r.status === 'completed' ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" /> : r.status === 'failed' ? <XCircle className="h-3.5 w-3.5 text-red-400" /> : <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />}
                    <span className="font-mono text-zinc-300">#{r.transfer_id ?? '—'} · {r.amount_tokens} {r.token_symbol ?? ''} · {r.destinations ? `${r.destinations.length} dest` : shortAddr(r.recipient_wallet)}</span>
                  </span>
                  <span className="flex items-center gap-2 text-zinc-500">
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5">{r.mode}</span>
                    <span>{r.status}</span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
