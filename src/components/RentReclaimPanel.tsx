// RentReclaimPanel — Kora Automated Rent-Reclaim Bot.
//
// NEW FILE ONLY. Wiring (parent does this — do not edit the shared files):
//   import RentReclaimPanel from '@/components/RentReclaimPanel';
//   …then render <RentReclaimPanel /> in the chosen workspace screen.
// The panel talks to the `rent-reclaim-bot` edge function through
// operatorFetch (operator JWT). Scans are free public-RPC reads. Closing is
// per-item and operator-confirmed: the panel only ever asks the function
// for an UNSIGNED close transaction, which the operator signs in their own
// wallet. Nothing is closed, signed, or broadcast from here.

import { useState, type FormEvent } from 'react';
import { Coins, ScanSearch, AlertTriangle, CheckCircle2, XCircle, Clock, RefreshCw, FlaskConical } from 'lucide-react';
import { operatorFetch } from '@/lib/operatorAuth';

type Network = 'devnet' | 'mainnet';
type ReclaimStatus = 'eligible' | 'needs-review' | 'active' | 'already-closed';

interface ScannedAccount {
  address: string;
  program: string;
  owner: string;
  mint: string;
  tokenBalanceRaw: string;
  state: string;
  rentLamports: number;
  rentSol: number;
  lastActivityDaysAgo: number | null;
  status: ReclaimStatus;
  reason: string;
}

interface ScanSummary {
  wallet: string;
  network: Network;
  accountsFound: number;
  activeAccounts: number;
  eligibleAccounts: number;
  needsReviewAccounts: number;
  alreadyClosedAccounts: number;
  reclaimableLamports: number;
  reclaimableSol: number;
  lockedLamports: number;
  lockedSol: number;
}

interface ScanResult {
  summary: ScanSummary;
  solBalance: number;
  accounts: ScannedAccount[];
  truncated: boolean;
  persisted: boolean;
}

const STATUS_STYLE: Record<ReclaimStatus, string> = {
  eligible: 'bg-emerald-500/15 text-emerald-400',
  'needs-review': 'bg-amber-500/15 text-amber-400',
  active: 'bg-zinc-700/40 text-zinc-400',
  'already-closed': 'bg-zinc-700/40 text-zinc-500',
};

export default function RentReclaimPanel() {
  const [wallet, setWallet] = useState('');
  const [network, setNetwork] = useState<Network>('devnet');
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [scanError, setScanError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [closeResult, setCloseResult] = useState('');
  const [closeError, setCloseError] = useState('');
  const [transferId, setTransferId] = useState('');
  const [reclaimResult, setReclaimResult] = useState('');
  const [reclaimError, setReclaimError] = useState('');

  async function runScan(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setScanError('');
    setScan(null);
    setCloseResult('');
    setCloseError('');
    try {
      const res = await operatorFetch('rent-reclaim-bot?action=scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet: wallet.trim(), network }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Scan could not be run.');
      setScan(data as ScanResult);
    } catch (cause) {
      setScanError(cause instanceof Error ? cause.message : 'Scan could not be run.');
    } finally {
      setBusy(false);
    }
  }

  async function prepareClose(account: ScannedAccount) {
    setConfirming(account.address);
    setCloseError('');
    setCloseResult('');
    try {
      const res = await operatorFetch('rent-reclaim-bot?action=prepare-close', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wallet: wallet.trim(),
          account: account.address,
          destination: wallet.trim(),
          network,
          confirmClose: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Close could not be prepared.');
      setCloseResult(
        `Unsigned CloseAccount transaction ready for ${account.address} (${account.rentSol} SOL rent). ` +
          `Base64 (sign in your own wallet — nothing is broadcast from here):\n${String(data.transactionBase64 ?? '').slice(0, 120)}…`,
      );
    } catch (cause) {
      setCloseError(cause instanceof Error ? cause.message : 'Close could not be prepared.');
    } finally {
      setConfirming(null);
    }
  }

  async function reclaimPrepare() {
    setBusy(true);
    setReclaimError('');
    setReclaimResult('');
    try {
      const res = await operatorFetch('rent-reclaim-bot?action=reclaim-prepare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transferId: Number(transferId) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Reclaim could not be prepared.');
      setReclaimResult(`MultiHopper reclaim prepared for transfer ${transferId}. Sign the returned bundle with the source wallet, broadcast it, then confirm.`);
    } catch (cause) {
      setReclaimError(cause instanceof Error ? cause.message : 'Reclaim could not be prepared.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <div className="mb-4 flex items-center gap-2">
        <Coins className="h-5 w-5 text-emerald-400" />
        <h2 className="text-base font-semibold text-zinc-200">Rent-Reclaim Bot — Kora Operators</h2>
        <span className="ml-auto flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-[11px] font-semibold text-emerald-300">
          <FlaskConical className="h-3 w-3" />
          Simulation by default
        </span>
      </div>

      <div className="space-y-4">
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
          <p className="flex items-start gap-2 text-xs leading-relaxed text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              The Kora listing this bot was built for is <strong>concluded</strong> — winners were
              announced Feb 14, 2026. This is a working operator tool, not a live submission.
              Only the account owner (or close authority) can close a token account; the bot
              reports user-owned accounts as needs-review instead of touching them.
            </span>
          </p>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
          <div className="mb-3 flex items-center gap-2">
            <ScanSearch className="h-4 w-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-zinc-300">Scan a wallet for reclaimable rent</h3>
          </div>
          <form onSubmit={runScan} className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
            <label className="text-xs text-zinc-400">
              Wallet address (Kora fee payer / operator wallet)
              <input
                required
                value={wallet}
                onChange={(event) => setWallet(event.target.value)}
                placeholder="Solana wallet address"
                className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200"
              />
            </label>
            <label className="text-xs text-zinc-400">
              Network
              <select
                value={network}
                onChange={(event) => setNetwork(event.target.value as Network)}
                className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200"
              >
                <option value="devnet">Devnet</option>
                <option value="mainnet">Mainnet</option>
              </select>
            </label>
            <button
              type="submit"
              disabled={busy || !wallet.trim()}
              className="self-end rounded-lg border border-emerald-500/30 px-4 py-2 text-xs font-semibold text-emerald-300 disabled:opacity-50"
            >
              Scan (free read)
            </button>
          </form>
          {scanError && <p role="alert" className="mt-3 text-xs text-red-300">{scanError}</p>}
          {scan && (
            <div className="mt-4">
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
                  <p className="text-[11px] uppercase text-zinc-600">Reclaimable</p>
                  <p className="mt-1 font-mono text-lg font-bold tabular-nums text-emerald-400">
                    {scan.summary.reclaimableSol.toFixed(6)} SOL
                  </p>
                  <p className="text-[11px] text-zinc-500">{scan.summary.eligibleAccounts} eligible accounts</p>
                </div>
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
                  <p className="text-[11px] uppercase text-zinc-600">Still locked</p>
                  <p className="mt-1 font-mono text-lg font-bold tabular-nums text-amber-400">
                    {scan.summary.lockedSol.toFixed(6)} SOL
                  </p>
                  <p className="text-[11px] text-zinc-500">{scan.summary.activeAccounts} active · {scan.summary.needsReviewAccounts} to review</p>
                </div>
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
                  <p className="text-[11px] uppercase text-zinc-600">Wallet SOL</p>
                  <p className="mt-1 font-mono text-lg font-bold tabular-nums text-zinc-200">
                    {scan.solBalance.toFixed(4)} SOL
                  </p>
                  <p className="text-[11px] text-zinc-500">{scan.summary.network}</p>
                </div>
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
                  <p className="text-[11px] uppercase text-zinc-600">Accounts found</p>
                  <p className="mt-1 font-mono text-lg font-bold tabular-nums text-zinc-200">{scan.summary.accountsFound}</p>
                  <p className="text-[11px] text-zinc-500">{scan.truncated ? 'Scan capped at 100 accounts' : 'Full scan'}</p>
                </div>
              </div>

              {scan.accounts.length > 0 && (
                <div className="mt-4 space-y-2">
                  {scan.accounts.map((a) => (
                    <div key={a.address} className="rounded-lg border border-zinc-800/60 bg-zinc-950/40 p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`rounded px-2 py-0.5 text-[10px] font-semibold ${STATUS_STYLE[a.status]}`}>
                          {a.status}
                        </span>
                        {a.status === 'eligible' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                        ) : a.status === 'needs-review' ? (
                          <Clock className="h-3.5 w-3.5 text-amber-400" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 text-zinc-500" />
                        )}
                        <span className="font-mono text-[11px] text-zinc-300">{a.address.slice(0, 12)}…{a.address.slice(-6)}</span>
                        <span className="ml-auto font-mono text-[11px] tabular-nums text-emerald-300">{a.rentSol.toFixed(6)} SOL</span>
                      </div>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-500">
                        {a.program} · {a.state} · balance {a.tokenBalanceRaw}
                        {a.lastActivityDaysAgo !== null ? ` · idle ${a.lastActivityDaysAgo.toFixed(1)}d` : ' · last activity unknown'}
                      </p>
                      <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">{a.reason}</p>
                      {a.status === 'eligible' && (
                        <button
                          type="button"
                          onClick={() => prepareClose(a)}
                          disabled={confirming === a.address}
                          className="mt-2 rounded-lg border border-emerald-500/30 px-3 py-1.5 text-[11px] font-semibold text-emerald-300 disabled:opacity-50"
                        >
                          {confirming === a.address ? 'Preparing…' : 'Prepare close (unsigned — I sign it myself)'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {closeError && <p role="alert" className="mt-3 text-xs text-red-300">{closeError}</p>}
              {closeResult && (
                <pre className="mt-3 whitespace-pre-wrap break-all rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 font-mono text-[11px] text-zinc-300">{closeResult}</pre>
              )}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
          <div className="mb-3 flex items-center gap-2">
            <RefreshCw className="h-4 w-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-zinc-300">MultiHopper transfer rent reclaim</h3>
          </div>
          <p className="text-xs leading-relaxed text-zinc-400">
            For rent locked in a MultiHopper transfer's closed step accounts — not for arbitrary
            wallet accounts. Prepare returns an unsigned bundle; you sign and broadcast it, then
            confirm. Needs a MultiHopper API key (test key = devnet).
          </p>
          <form
            className="mt-3 flex flex-wrap items-end gap-3"
            onSubmit={(event) => { event.preventDefault(); reclaimPrepare(); }}
          >
            <label className="text-xs text-zinc-400">
              MultiHopper transfer ID
              <input
                required
                value={transferId}
                onChange={(event) => setTransferId(event.target.value)}
                placeholder="e.g. 123"
                inputMode="numeric"
                className="mt-1 w-40 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200"
              />
            </label>
            <button
              type="submit"
              disabled={busy || !transferId}
              className="rounded-lg border border-zinc-700 px-4 py-2 text-xs font-semibold text-zinc-300 disabled:opacity-50"
            >
              Prepare reclaim
            </button>
          </form>
          {reclaimError && <p role="alert" className="mt-3 text-xs text-red-300">{reclaimError}</p>}
          {reclaimResult && <p className="mt-3 text-xs text-emerald-300">{reclaimResult}</p>}
        </div>
      </div>
    </section>
  );
}
