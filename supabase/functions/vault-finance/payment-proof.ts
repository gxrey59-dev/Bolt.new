export const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
export const AWAITING_FINALITY = 'Payment is not finalized yet. Retry with the same hash.';
export const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const address = /^0x[0-9a-f]{40}$/;
const word = /^0x[0-9a-f]{64}$/;
const hex = /^0x[0-9a-f]+$/;
const zero = '0x' + '0'.repeat(40);
export function sweepUnits(input: string): number | null {
  if (!/^(?:0|[1-9][0-9]{0,6})(?:\.[0-9]{1,6})?$/.test(input)) return null;
  const [whole, fraction = ''] = input.split('.');
  const units = Number(whole) * 1_000_000 + Number(fraction.padEnd(6, '0'));
  return units > 0 ? units : null;
}
export const normalizeHash = (input: string) => input.trim().toLowerCase();
export function validRecipient(value: string): boolean {
  return address.test(value) && value !== zero && value !== BASE_USDC;
}

interface Invoice {
  id: string;
  slug: string;
  offer_title: string;
  price_cents: number;
  recipient: string;
  payer: string;
  amount: number;
  created_at: number;
  prospect_name: string;
  prospect_contact: string;
  tx_hash: string | null;
}
interface Receipt {
  transactionHash?: string;
  blockHash?: string;
  blockNumber?: string;
  status?: string;
  logs?: Array<{ address: string; topics: string[]; data: string; removed?: boolean }>;
}
interface Block { hash?: string; number?: string; timestamp?: string }
export type Rpc = <T>(method: string, params?: unknown[]) => Promise<T | null>;

const topicAddress = (value: string) => '0x' + value.slice(2).padStart(64, '0');

export async function verifyPayment(
  rpc: Rpc, invoice: Pick<Invoice, 'payer' | 'recipient' | 'amount' | 'created_at'>, txHash: string, internalSenders: string[] = [],
): Promise<string | null> {
  if (!word.test(txHash)) return 'Enter a valid Base transaction hash.';
  const [chain, receipt, finalized] = await Promise.all([
    rpc<string>('eth_chainId'),
    rpc<Receipt>('eth_getTransactionReceipt', [txHash]),
    rpc<Block>('eth_getBlockByNumber', ['finalized', false]),
  ]);
  if (chain !== '0x2105') throw new Error('RPC is not Base mainnet');
  if (!receipt) return 'Transaction not found yet. Retry after Base finality.';
  if (receipt.status !== '0x1' || receipt.transactionHash?.toLowerCase() !== txHash ||
      !word.test(receipt.blockHash?.toLowerCase() ?? '') || !hex.test(receipt.blockNumber ?? '')) {
    return 'Transaction failed or has no valid receipt.';
  }
  if (!hex.test(finalized?.number ?? '')) throw new Error('Finalized block unavailable');
  const awaitingFinality = BigInt(receipt.blockNumber!) > BigInt(finalized!.number!);
  const block = await rpc<Block>('eth_getBlockByNumber', [receipt.blockNumber, false]);
  if (block?.hash?.toLowerCase() !== receipt.blockHash?.toLowerCase() ||
      block?.number !== receipt.blockNumber || !hex.test(block?.timestamp ?? '')) {
    return 'Transaction is not in the finalized canonical chain.';
  }
  if (BigInt(block!.timestamp!) < BigInt(Math.ceil(invoice.created_at / 1000))) {
    return 'Transaction predates this invoice.';
  }
  const excluded = new Set([zero, invoice.recipient, ...internalSenders.map(a => a.toLowerCase())]);
  const matching = (receipt.logs ?? []).filter(log => {
    const from = log.topics?.[1]?.toLowerCase() ?? '';
    return !log.removed && log.address?.toLowerCase() === BASE_USDC &&
      log.topics?.length === 3 && log.topics[0].toLowerCase() === TRANSFER &&
      /^0x0{24}[0-9a-f]{40}$/.test(from) && from === topicAddress(invoice.payer) && !excluded.has(invoice.payer) &&
      log.topics[2].toLowerCase() === topicAddress(invoice.recipient) &&
      word.test(log.data?.toLowerCase() ?? '') && BigInt(log.data) === BigInt(invoice.amount);
  });
  return matching.length === 1 ? (awaitingFinality ? AWAITING_FINALITY : null) : 'No unique USDC transfer matches this invoice, amount and recipient.';
}
