import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import {
  CONFIGURED_BINANCE_US_DESTINATION,
  CONFIGURED_COINBASE_DESTINATION,
  SWEEP_NETWORK,
  validateSweepDestination,
  type SweepExchange,
} from '@/features/overseer/overseer';

/**
 * MANUAL sweep destination picker — operator-only, OUTSIDE God Mode.
 *
 * Nothing here moves money. The sweep itself still goes through the
 * existing manual flow (ManualRevenueSweep): the operator reviews and
 * signs in their own wallet, on Base, outside any simulation.
 *
 * Backend status: vault-finance `prepare` still pays only the secondary
 * EVM wallet. Until it accepts a validated destination, this picker
 * RECORDS the operator's chosen destination (server table when the
 * migration is applied, local record until then) — it does not change
 * where any sweep goes. Do not present it as wired until the backend
 * step in docs/OVERSEER.md is done.
 */
export function SweepDestinationPicker() {
  const [exchange, setExchange] = useState<SweepExchange>('binance-us');
  const [coinbaseAddress, setCoinbaseAddress] = useState('');
  const [message, setMessage] = useState('');

  const configured =
    exchange === 'binance-us'
      ? CONFIGURED_BINANCE_US_DESTINATION
      : CONFIGURED_COINBASE_DESTINATION;
  const address = exchange === 'binance-us' ? configured.address ?? '' : coinbaseAddress;

  async function record() {
    setMessage('');
    const check = validateSweepDestination({ exchange, address });
    if (!check.valid) {
      setMessage(check.errors.join(' '));
      return;
    }
    try {
      const { error } = await supabase.from('sweep_destinations').insert({
        exchange,
        address: address.toLowerCase(),
        network: 'base',
        asset: 'USDC',
        confirmed_by_owner: exchange === 'binance-us',
      });
      if (error) throw error;
      setMessage(
        exchange === 'binance-us'
          ? 'Binance.US destination recorded on the server. Still manual-only: sweeps are signed in your wallet, outside God Mode.'
          : 'Coinbase destination recorded on the server. Still manual-only: sweeps are signed in your wallet, outside God Mode.',
      );
    } catch {
      try {
        const key = 'overseer.sweepDestinations.v1';
        const existing = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown[];
        localStorage.setItem(
          key,
          JSON.stringify([...existing, { exchange, address: address.toLowerCase(), network: 'base', asset: 'USDC', at: new Date().toISOString() }]),
        );
        setMessage(
          'Server table not deployed yet — destination recorded locally only. It is NOT wired to any sweep until the backend step in docs/OVERSEER.md is done.',
        );
      } catch {
        setMessage('Could not record the destination. Nothing was changed.');
      }
    }
  }

  const input =
    'w-full rounded border border-[#E5C17B]/25 bg-[#0D2119] p-1.5 text-[#F5F1E6]';
  const button =
    'rounded border border-[#E5C17B]/35 px-2.5 py-1.5 text-[#F5F1E6] disabled:opacity-50';
  return (
    <details className="rounded-lg border border-[#E5C17B]/16 px-2.5 py-2 text-xs text-[#C2D1C8]">
      <summary className="cursor-pointer font-semibold">
        Sweep destination · manual only · {SWEEP_NETWORK.asset} on {SWEEP_NETWORK.name}
      </summary>
      <p className="mt-2">
        Pick where a manual sweep goes. Auto-sweep is off. The sweep itself is
        still signed in your wallet, outside God Mode — this picker only
        records the destination.
      </p>
      <p className="mt-1">
        Network: {SWEEP_NETWORK.name} (chain {SWEEP_NETWORK.chainId}). The
        sweep sends {SWEEP_NETWORK.asset} on {SWEEP_NETWORK.name} only. An
        address generated for another network will NOT be credited — check the
        network in the exchange app before pasting.
      </p>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          className={button + (exchange === 'binance-us' ? ' bg-[#D4A843]/20' : '')}
          onClick={() => setExchange('binance-us')}
        >
          Binance.US
        </button>
        <button
          type="button"
          className={button + (exchange === 'coinbase' ? ' bg-[#D4A843]/20' : '')}
          onClick={() => setExchange('coinbase')}
        >
          Coinbase
        </button>
      </div>
      {exchange === 'binance-us' ? (
        <p className="mt-2 break-all">
          Configured destination (confirmed by Popeye, USDC on Base):{' '}
          <code>{CONFIGURED_BINANCE_US_DESTINATION.address}</code>
        </p>
      ) : (
        <label className="mt-2 block">
          Coinbase USDC deposit address (Base network — copy it from inside
          your Coinbase account, with Base selected)
          <input
            className={input}
            autoComplete="off"
            placeholder="0x…"
            value={coinbaseAddress}
            onChange={(event) => setCoinbaseAddress(event.target.value)}
          />
        </label>
      )}
      <p className="mt-2">
        Status: destination recording only. The live sweep flow still pays the
        secondary wallet until the backend step in docs/OVERSEER.md is done.
      </p>
      <button type="button" className={button + ' mt-2'} onClick={() => void record()}>
        Record destination
      </button>
      {message && (
        <p className="mt-2" role="status">
          {message}
        </p>
      )}
    </details>
  );
}
