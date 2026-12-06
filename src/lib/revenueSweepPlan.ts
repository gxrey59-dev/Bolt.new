export type BaseUsdcSweepInput = {
  sourceWallet: string;
  destination: string;
  amount: string;
};

export type BaseUsdcSweepPlan = {
  kind: 'base-usdc-revenue-sweep-plan';
  status: 'UNSUBMITTED / REVIEW ONLY';
  network: 'Base mainnet';
  asset: 'USDC';
  sourceWallet: string;
  destination: string;
  amount: string;
  amountUnit: 'USDC';
  validation: {
    sourceWallet: 'valid EVM address';
    destination: 'valid EVM address';
    amount: 'positive decimal, up to 6 places';
  };
  unresolved: string[];
  safety: {
    broadcast: false;
    signing: false;
    rpcWrites: false;
    privateKeysRead: false;
  };
};

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const USDC_AMOUNT = /^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,6})?$/;

function exactPositiveAmount(value: string): string {
  const amount = value.trim();
  if (!USDC_AMOUNT.test(amount) || /^0+(?:\.0{1,6})?$/.test(amount)) {
    throw new Error('Amount must be positive USDC with no more than 6 decimal places.');
  }
  return amount;
}

function validAddress(value: string, label: string): string {
  const address = value.trim();
  if (!EVM_ADDRESS.test(address)) throw new Error(`${label} must be a 0x-prefixed 20-byte EVM address.`);
  return address;
}

export function planBaseUsdcSweep(input: BaseUsdcSweepInput): BaseUsdcSweepPlan {
  const sourceWallet = validAddress(input.sourceWallet, 'Source wallet');
  const destination = validAddress(input.destination, 'Destination');
  if (sourceWallet.toLowerCase() === destination.toLowerCase()) {
    throw new Error('Source and destination wallets must be different.');
  }
  const amount = exactPositiveAmount(input.amount);

  return {
    kind: 'base-usdc-revenue-sweep-plan',
    status: 'UNSUBMITTED / REVIEW ONLY',
    network: 'Base mainnet',
    asset: 'USDC',
    sourceWallet,
    destination,
    amount,
    amountUnit: 'USDC',
    validation: {
      sourceWallet: 'valid EVM address',
      destination: 'valid EVM address',
      amount: 'positive decimal, up to 6 places',
    },
    unresolved: [
      'Source-wallet USDC balance and gas balance require a fresh read-only preflight.',
      'Token allowance, final wallet-screen verification, and destination ownership are not established.',
      'No transaction was signed, submitted, or broadcast by this planner.',
    ],
    safety: { broadcast: false, signing: false, rpcWrites: false, privateKeysRead: false },
  };
}
