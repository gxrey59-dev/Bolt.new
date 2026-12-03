import type { ReactNode } from 'react';
import type { DeckSection } from './deckSections';
import type { Job, State } from './store';

type Props = {
  section: DeckSection;
  state: State;
  wallet: string | null;
  job?: Job;
  time: (value: string | null | undefined) => string;
  money: (value: number | null | undefined) => string;
  button: (id: string, body?: ReactNode) => ReactNode;
  badge: (value: string) => ReactNode;
};

const disconnects = {
  forge: { heading: 'Music creation jobs', action: 'Submit music job', keys: ['MUSIC_API_URL', 'MUSIC_API_KEY'] },
  mint: { heading: 'NFT mint', action: 'Prepare Base mint', keys: ['BASE_RPC', 'MARKETPLACE_API_URL', 'MARKETPLACE_API_KEY'] },
  sales: { heading: 'Marketplace sales', action: 'Verify marketplace sale', keys: ['BASE_RPC', 'MARKETPLACE_API_URL', 'MARKETPLACE_API_KEY'] },
} as const;

function Readout({ children, heading, actions }: { children: ReactNode; heading: string; actions?: ReactNode }) {
  return <section className="mc-secondary" aria-label={heading}>
    <header className="mc-zone"><span><h2>{heading}</h2></span>{actions}</header>
    <div className="mc-secondary-body">{children}</div>
  </section>;
}

const field = (label: string, value: ReactNode) => <div className="mc-datum"><dt>{label}</dt><dd>{value ?? '—'}</dd></div>;
const validHash = (hash: string | null | undefined) => typeof hash === 'string' && /^0x[0-9a-f]{64}$/i.test(hash);
const stripeUsd = (cents: number | undefined) => Number.isSafeInteger(cents) ?
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents! / 100) : '—';
function atomicDisplay(amount: string) {
  const padded = amount.padStart(7, '0');
  return BigInt(padded.slice(0, -6)).toString() + '.' + padded.slice(-6);
}

export default function DeckEvidence({ section, state, wallet, job, time, money, button, badge }: Props) {
  if (section === 'forge' || section === 'mint' || section === 'sales') {
    const config = disconnects[section];
    return <Readout heading={config.heading} actions={button(`blocked-${section}`, config.action)}>
      <p className="mc-integration">NOT_CONNECTED</p>
      <p>This adapter is not configured in Bolt. Server settings required</p>
      <ul className="mc-env">{config.keys.map(key => <li key={key}><code>{key}</code></li>)}</ul>
      <p>NO DATA</p>
    </Readout>;
  }
  if (section === 'wallets') {
    const fresh = state.stale ? null : state.snapshot;
    return <Readout heading="Wallets" actions={button('wallet')}>
      <dl>
        {field('Base owner wallet', fresh?.ownerWallet)}
        {field('Bound Base escrow', fresh?.escrowAddress)}
        {field('Base reserve · USDC', money(fresh?.house?.reserveAtomic))}
        {field('Merchant receive-only address', state.pit?.wallet)}
        {field('Stripe operator wallet', 'No balance readback')}
      </dl>
      {!wallet && <p>NO DATA · Wallet custody is unconfirmed.</p>}
      <p className="mc-muted">Base settlement and Stripe credit payments are separate rails.</p>
      {button('section-swarm-wallet', 'Open Swarm Wallet tools')}
    </Readout>;
  }
  if (section === 'queue') {
    const operation = state.pit?.operations;
    const active = operation?.jobs.filter(row => ['proposed', 'queued', 'leased'].includes(row.state));
    const laneState = !state.stale ? state.snapshot?.lanes.queue?.state : 'unknown';
    return <Readout heading="Private queue" actions={button('lane-queue')}>
      <dl>{field('Queue stop readback', (laneState ?? 'unknown').toUpperCase())}</dl>
      {!active?.length && <p>{operation ? 'No active private jobs in the returned queue.' : 'NO DATA · Queue snapshot unavailable.'}</p>}
      {!!active?.length && <ul className="mc-evidence-rows">
        {/* The service limits its operations snapshot; only this bounded window is represented. */}
        {active.slice(0, 50).map(row => <li key={row.id}>{badge(row.state)} <code>{row.id}</code> · Deadline {time(row.deadline)}</li>)}
      </ul>}
      <p className="mc-muted">Work records are not settled payments. Lease and retry controls are not available here.</p>
    </Readout>;
  }
  if (section === 'verifier') {
    const stats = state.pit?.operations?.stats;
    return <Readout heading="Verifier" actions={button('verify-receipt', 'Verify selected signed receipt')}>
      {job ? <dl>{field('Selected job', job.id)}{field('Predicate', job.predicate)}{field('Verdict', job.verifierVerdict)}</dl> :
        <p>No job selected. Open a job in the stream to inspect its recorded predicate and verdict.</p>}
      <dl>{field('Private queue verified', stats?.verified)}{field('Private queue failed', stats?.failed)}{field('Private queue disputed', stats?.disputed)}</dl>
      {button('deck-stream', 'Open stream')}
      {button('deck-dyno', 'Open signed receipts')}
    </Readout>;
  }
  if (section === 'contracts') {
    const terms = state.terms;
    return <Readout heading="Published contracts">
      <dl>
        {field('Paid job intake', terms?.admission?.toUpperCase())}
        {field('Base escrow', terms?.escrowWallet)}
        {field('Minimum stake · atomic USDC', terms?.minimumStakeAtomic)}
        {field('Published fee · bps', terms?.feeBps)}
      </dl>
      {button('open-discovery', 'Open discovery JSON')}
      {button('open-merchant-manifest', 'Open merchant manifest')}
      <p className="mc-muted">Publishing is not connected. Server settings required · <code>PUBLISHER_URL</code> and <code>PUBLISHER_KEY</code>.</p>
    </Readout>;
  }
  if (section === 'reputation') {
    const data = state.reputation;
    return <Readout heading="Merchant reputation" actions={button('open-public-reputation', 'Open reputation JSON')}>
      <dl>
        {field('Recorded verified merchant receipts', data?.verifiedCalls)}
        {field('Unique buyer wallets', data?.uniqueBuyerWallets)}
        {field('Repeat buyer wallets', data?.repeatBuyerWallets)}
        {field('Gross recorded receipts · USDC', data && atomicDisplay(data.grossUsdcAtomic))}
        {field('Signed reputation score', null)}
      </dl>
      <p className="mc-muted">This aggregate can include internal proofs. Wallets do not establish customer identities, and gross receipts are not external revenue.</p>
    </Readout>;
  }
  if (section === 'ledger') {
    const ledger = state.pit?.ledger;
    return <Readout heading="Ledger" actions={button('csv', 'Export scorecard')}>
      <dl>
        {field('Base gross recorded merchant receipts · USDC', money(ledger?.baseConfirmedMinor))}
        {field('Base internal proofs · USDC', money(ledger?.baseInternalProofMinor))}
        {field('Base buyer origin unclassified · USDC', money(ledger?.baseUnclassifiedMinor))}
        {field('Stripe operator credit gross · USD', stripeUsd(ledger?.stripePackGrossCents))}
        {field('Stripe refunded or held packs', ledger?.refundedOrHeldPacks)}
      </dl>
      {!ledger && <p>NO DATA · Journal readback unavailable.</p>}
      <ul className="mc-evidence-rows">
        {ledger?.merchantReceipts?.filter(row => row.settled_at && validHash(row.transaction_hash)).slice(0, 50).map(row =>
          <li key={row.transaction_hash}>
            <a href={`https://basescan.org/tx/${row.transaction_hash}`} target="_blank" rel="noopener noreferrer">Base receipt ↗</a> · {time(row.settled_at)} · {money(row.amount_minor)} USDC · {row.origin === 'internal_proof' ? 'Internal proof' : 'Buyer origin unclassified'}
          </li>)}
      </ul>
      <p className="mc-muted">Confirmed receipt totals and Stripe credits are reported separately. This readback does not expose raw journal entries.</p>
    </Readout>;
  }
  return null;
}
