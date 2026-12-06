import type { Job } from "./store";

const closedTopic =
  "0xba185d3522f44cb51ad2700c4e850468ce7e6741323c3540dc061c0bab3230c9";
const hash = /^0x[\da-f]{64}$/i;
type Log = {
  address: string;
  topics: string[];
  data: string;
  removed?: boolean;
};
type Receipt = {
  transactionHash: string;
  status: string;
  blockNumber: string;
  blockHash: string;
  logs: Log[];
};
interface Block {
  number: string;
  hash: string;
}

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const response = await fetch("https://mainnet.base.org", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!response.ok) throw Error("Base receipt service unavailable");
  const reply = await response.json();
  if (reply.error || reply.result == null)
    throw Error("Base has no confirmed result for this receipt");
  return reply.result as T;
}

// Closed is emitted only after BaseJobEscrow verifies the report and completes the USDC transfers.
export function matchesClosed(log: Log, job: Job, escrow: string) {
  if (
    log.removed ||
    log.address.toLowerCase() !== escrow.toLowerCase() ||
    log.topics[0] !== closedTopic ||
    log.topics[1]?.toLowerCase() !== job.id.toLowerCase() ||
    !/^0x[\da-f]{576}$/i.test(log.data) ||
    !job.executionHash ||
    !job.receiptSignature ||
    !["PASS", "FAIL"].includes(job.verifierVerdict ?? "") ||
    !Number.isSafeInteger(job.amountAtomic) ||
    !Number.isSafeInteger(job.feeAtomic)
  )
    return false;
  const data = log.data.slice(2).toLowerCase();
  const word = (n: number) => data.slice(n * 64, (n + 1) * 64);
  return (
    BigInt("0x" + word(0)) === (job.verifierVerdict === "PASS" ? 1n : 0n) &&
    BigInt("0x" + word(1)) === BigInt(job.amountAtomic!) &&
    BigInt("0x" + word(2)) === BigInt(job.feeAtomic!) &&
    "0x" + word(3) === job.executionHash.toLowerCase() &&
    BigInt("0x" + word(4)) === 160n &&
    BigInt("0x" + word(5)) === 65n &&
    "0x" + data.slice(384, 514) === job.receiptSignature.toLowerCase()
  );
}

export async function verifyReceipt(job: Job, escrow: string) {
  if (
    !/^0x[\da-f]{40}$/i.test(escrow) ||
    !hash.test(job.txHash ?? "") ||
    !hash.test(job.id)
  )
    throw Error("Escrow receipt evidence is incomplete");
  const [chain, receipt, finalized] = await Promise.all([
    rpc<string>("eth_chainId", []),
    rpc<Receipt>("eth_getTransactionReceipt", [job.txHash]),
    rpc<Block>("eth_getBlockByNumber", ["finalized", false]),
  ]);
  if (
    chain !== "0x2105" ||
    receipt.status !== "0x1" ||
    receipt.transactionHash.toLowerCase() !== job.txHash!.toLowerCase() ||
    BigInt(receipt.blockNumber) > BigInt(finalized.number)
  )
    throw Error("Transaction has not reached successful Base finality");
  const block = await rpc<Block>("eth_getBlockByNumber", [
    receipt.blockNumber,
    false,
  ]);
  if (
    block.hash !== receipt.blockHash ||
    !receipt.logs.some((log) => matchesClosed(log, job, escrow))
  )
    throw Error("Signed job does not match the canonical escrow receipt");
}
