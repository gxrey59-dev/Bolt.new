import { createPublicClient, http, isAddress, keccak256, parseAbi, type Address, type Hex } from "npm:viem@2.21.55";

import { quoteEvidence, reserveEvidence } from "./evidence.ts";

const env = (key: string) => Deno.env.get(key);
const headers = {
  "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "authorization, apikey, content-type",
};
const reply = (value: unknown, status = 200) => Response.json(value, { status, headers });
const usdc: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const abi = parseAbi([
  "function asset() view returns (address)", "function paused() view returns (bool)",
  "function laneHeld(uint8) view returns (bool)", "function reserve() view returns (address)",
  "function tableLimit() view returns (uint256)", "function dailyWalletLimit() view returns (uint256)",
  "function outstanding() view returns (uint256)", "function costBound() view returns (uint256)",
  "function costExpires() view returns (uint64)", "function costEvidence() view returns (bytes32)",
  "function wallet() view returns (address)", "function treasury() view returns (address)",
  "function controller() view returns (address)", "function costProvider() view returns (address)",
  "function quoteSequence() view returns (uint64)", "function COST_TERMS_HASH() view returns (bytes32)",
  "function MAX_COMPONENT_COST() view returns (uint96)",
  "function balanceOf(address) view returns (uint256)",
]);
const numberOrNull = (value: bigint) => value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;

async function inspect(address: Address, expectedHash: Hex) {
  const client = createPublicClient({ transport: http(env("AUTOCASH_BASE_RPC_URL") || "https://mainnet.base.org", { retryCount: 0, timeout: 3500 }) });
  const [chain, block] = await Promise.all([client.getChainId(), client.getBlock({ blockTag: "latest" })]);
  const fresh = () => { const age = Date.now() / 1000 - Number(block.timestamp); return age >= -5 && age < 60; };
  if (chain !== 8453 || !fresh()) throw Error("Base head unavailable");
  const blockNumber = block.number;
  const code = await client.getBytecode({ address, blockNumber });
  if (!code || code === "0x" || keccak256(code) !== expectedHash) throw Error("Code mismatch");
  const contract = { abi, address, blockNumber } as const;
  const [asset, paused, cage, limit, daily, outstanding, cost, expiry, evidence, holds] = await Promise.all([
    client.readContract({ ...contract, functionName: "asset" }), client.readContract({ ...contract, functionName: "paused" }), client.readContract({ ...contract, functionName: "reserve" }), client.readContract({ ...contract, functionName: "tableLimit" }), client.readContract({ ...contract, functionName: "dailyWalletLimit" }), client.readContract({ ...contract, functionName: "outstanding" }),
    client.readContract({ ...contract, functionName: "costBound" }), client.readContract({ ...contract, functionName: "costExpires" }), client.readContract({ ...contract, functionName: "costEvidence" }),
    Promise.all([0, 1, 2, 3].map(lane => client.readContract({ ...contract, functionName: "laneHeld", args: [lane] }))),
  ]);
  if (asset.toLowerCase() !== usdc.toLowerCase()) throw Error("Wrong asset");
  const cageContract = { ...contract, address: cage };
  const [balance, cageWallet, cageAsset, cageTreasury, treasury, controller, provider, sequence, policy, perComponent] = await Promise.all([
    client.readContract({ abi, address: usdc, blockNumber, functionName: "balanceOf", args: [cage] }),
    client.readContract({ ...cageContract, functionName: "wallet" }), client.readContract({ ...cageContract, functionName: "asset" }),
    client.readContract({ ...cageContract, functionName: "treasury" }), client.readContract({ ...contract, functionName: "treasury" }),
    client.readContract({ ...contract, functionName: "controller" }), client.readContract({ ...contract, functionName: "costProvider" }),
    client.readContract({ ...contract, functionName: "quoteSequence" }),
    client.readContract({ ...contract, functionName: "COST_TERMS_HASH" }).catch(() => null),
    client.readContract({ ...contract, functionName: "MAX_COMPONENT_COST" }).catch(() => null),
  ]);
  const reserve = reserveEvidence(address, cage, cageWallet, usdc, cageAsset, treasury, cageTreasury, balance, limit, outstanding);
  if ((await client.getBlock({ blockNumber })).hash !== block.hash || !fresh()) throw Error("Stale readback");
  const quote = quoteEvidence({ policy, perComponent, digest: evidence, provider, controller, treasury,
    sequence, expires: expiry, cost }, BigInt(Math.floor(Date.now() / 1000)));
  return {
    status: "bound", address, blockHash: block.hash, observedAt: new Date(Number(block.timestamp) * 1000).toISOString(),
    verification: { reserve: reserve.status, requiredReserveAtomic: reserve.required?.toString() ?? null,
      costQuote: quote, quoteSequence: sequence.toString(), costExpires: expiry.toString() },
    paused: Object.fromEntries(["intake","settlement","queue","payouts"].map((name, i) => [name, paused || holds[i]])),
    house: { tableLimitAtomic: numberOrNull(limit), walletLimitAtomic: numberOrNull(daily), exposureAtomic: numberOrNull(outstanding),
      reserveAtomic: reserve.balance === null ? null : numberOrNull(reserve.balance), costAtomic: quote === "signed" ? numberOrNull(cost) : null,
      remainingAtomic: null, autoRefundEnabled: null },
  };
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "GET") return reply({ error: "Use GET" }, 405);
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return reply({ error: "Sign in required" }, 401);
  try {
    const gate = await fetch(env("SUPABASE_URL") + "/rest/v1/rpc/is_app_operator", {
      method: "POST", headers: { authorization, apikey: env("SUPABASE_ANON_KEY")!, "Content-Type": "application/json" },
      body: "{}", signal: AbortSignal.timeout(3000),
    });
    if (!gate.ok || await gate.json() !== true) return reply({ error: "Operator required" }, 403);
    const address = env("RISE_ESCROW_ADDRESS"), hash = env("RISE_ESCROW_RUNTIME_HASH");
    if (!address && !hash) return reply({ status: "unbound", verification: {
      reserve: "no_bound_escrow", requiredReserveAtomic: null, costQuote: "no_bound_escrow",
    } });
    if (!address || !isAddress(address) || !hash || !/^0x[0-9a-f]{64}$/i.test(hash)) throw Error("Incomplete binding");
    return reply(await inspect(address, hash.toLowerCase() as Hex));
  } catch {
    return reply({ status: "unverified" }, 503);
  }
});
