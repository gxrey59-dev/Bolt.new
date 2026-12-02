import { vaultCall } from '../api';
import { useState } from 'react';

type Pending = { id: string; amount: number; tx_hash: string | null };
type SweepStatus = { eligibleUnits: number; pending: Pending | null; from: string; to: string };
const usdc = (units: number) => (units / 1_000_000).toFixed(6);

export function ManualRevenueSweep() {
  const [amount, setAmount] = useState('');
  const [sweep, setSweep] = useState<SweepStatus | null>(null);
  const [hash, setHash] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    const status = await vaultCall<SweepStatus>('sweep-status');
    setSweep(status);
    setHash(status.pending?.tx_hash || '');
    return status;
  }

  async function signSweep() {
    const status = await load();
    if (status.pending) throw new Error('Reconcile the existing sweep first. Do not send again.');
    const wallet = (window as Window & {
      ethereum?: { request: (command: { method: string; params?: unknown[] }) => Promise<unknown> };
    }).ethereum;
    if (!wallet) throw new Error('Open this page in a browser with your primary wallet connected.');
    if (await wallet.request({ method: 'eth_chainId' }) !== '0x2105') {
      throw new Error('Switch your wallet to Base mainnet first.');
    }
    const accounts = await wallet.request({ method: 'eth_requestAccounts' });
    if (!Array.isArray(accounts) || String(accounts[0]).toLowerCase() !== status.from) {
      throw new Error('Select the primary checkout wallet to sign the sweep.');
    }
    const prepared = await vaultCall<{ pending: Pending; transaction: Record<string, string> }>('prepare', { amount });
    setSweep({ ...status, pending: prepared.pending });
    let txHash: unknown;
    try {
      txHash = await wallet.request({ method: 'eth_sendTransaction', params: [prepared.transaction] });
    } catch (error) {
      if ((error as { code?: number })?.code === 4001) {
        await vaultCall('cancel', { id: prepared.pending.id, walletRejected: true });
        await load();
        throw new Error('Canceled in wallet. No sweep submitted.');
      }
      throw new Error('Wallet result unclear. Check wallet activity and recover the hash before doing anything else.');
    }
    if (typeof txHash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
      throw new Error('No usable hash returned. Check wallet activity. Do not send again.');
    }
    setHash(txHash);
    const result = await vaultCall<{ message: string }>('confirm', { id: prepared.pending.id, txHash });
    setMessage(result.message);
    await load();
  }

  async function confirm() {
    if (!sweep?.pending) return;
    const result = await vaultCall<{ message: string }>('confirm', { id: sweep.pending.id, txHash: hash.trim() });
    setMessage(result.message);
    await load();
  }

  function perform(action: () => Promise<unknown>) {
    setBusy(true);
    setMessage('');
    void action().catch(error => setMessage(error instanceof Error ? error.message : 'Request failed.'))
      .finally(() => setBusy(false));
  }

  const button = 'rounded border border-[#E5C17B]/35 px-2.5 py-1.5 text-[#F5F1E6] disabled:opacity-50';
  const input = 'w-full rounded border border-[#E5C17B]/25 bg-[#0D2119] p-1.5 text-[#F5F1E6]';
  return (
    <details className="rounded-lg border border-[#E5C17B]/16 px-2.5 py-2 text-xs text-[#C2D1C8]">
      <summary className="cursor-pointer font-semibold">Manual revenue sweep · Base USDC</summary>
      <p className="mt-2">Auto-sweep is off. Only the owner can sign a manual sweep from the primary to the secondary EVM wallet.</p>
      <button className={button + ' mt-2'} disabled={busy} onClick={() => perform(load)}>Check eligibility</button>
      {sweep && <div className="mt-2 space-y-2">
        <p>Unswept checkout receipts {usdc(sweep.eligibleUnits)} USDC. The source wallet must also have funds and gas.</p>
        <p className="break-all">To <code>{sweep.to}</code></p>
        {sweep.pending ? <>
          <p>Pending sweep of {usdc(sweep.pending.amount)} USDC. Verify the existing transaction. Do not send again.</p>
          <label className="block">Transaction hash
            <input className={input} autoComplete="off" value={hash} readOnly={Boolean(sweep.pending.tx_hash)} onChange={e => setHash(e.target.value)} />
          </label>
          <button className={button} disabled={busy || !hash} onClick={() => perform(confirm)}>Check finality</button>
        </> : <>
          <label className="block">USDC amount
            <input className={input} value={amount} inputMode="decimal" onChange={e => setAmount(e.target.value)} />
          </label>
          <button className={button} disabled={busy || !amount || sweep.eligibleUnits <= 0} onClick={() => perform(signSweep)}>Review and sign in wallet</button>
        </>}
      </div>}
      {message && <p className="mt-2" role="status">{message}</p>}
    </details>
  );
}
