// CREATE2 plan/readback only. Cannot access a signer, relay or send transactions.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import {
  concatHex, createPublicClient, encodeDeployData, getAddress, getCreate2Address,
  http, isAddress, keccak256, parseAbi, stringToHex,
} from 'viem';
import { base, baseSepolia } from 'viem/chains';

const networks = {
  8453: { chain: base, asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', rpc: 'https://base-rpc.publicnode.com' },
  84532: { chain: baseSepolia, asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', rpc: 'https://base-sepolia-rpc.publicnode.com' },
};
const usdcAbi = parseAbi(['function decimals() view returns (uint8)']);
export const CREATE2_PROXY = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
export const PROXY_RUNTIME_HASH = '0x2fa86add0aed31f33a762c9d88e807c475bd51d0f52bd0955754b2608f7e4989';
export const MEASUREMENT_SALT = keccak256(stringToHex('rise/configured-single-buyer-pilot/measurement-v1'));
const constructorTypes = 'address,address,address,address,address,uint256,address,uint96,uint16,uint96';
const names = ['controller', 'treasury', 'verifier', 'costProvider', 'buyer'];
const bytes32 = /^0x[0-9a-f]{64}$/i;
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
function address(value) {
  if (typeof value !== 'string' || !isAddress(value) || /^0x0{40}$/i.test(value)) throw Error('A nonzero, explicitly bound address is required');
  return getAddress(value);
}

export function planMeasurement({ artifact, chainId, roles, salt = MEASUREMENT_SALT, approvedDeployment }) {
  const env = networks[chainId];
  if (!env || !Number.isInteger(chainId)) throw Error('Only Base mainnet and Base Sepolia are supported');
  if (!bytes32.test(salt)) throw Error('CREATE2 salt must be bytes32');
  const [owner, beneficiary, verifier, issuer, buyer] = names.map(k => address(roles?.[k]));
  if ([owner, beneficiary, verifier, issuer].includes(buyer) ||
      [owner, beneficiary, issuer].includes(verifier) || [owner, beneficiary].includes(issuer)) {
    throw Error('Buyer, verifier and cost provider must be independent');
  }
  const constructor = artifact?.abi?.find(item => item.type === 'constructor');
  const bytecode = artifact?.bytecode?.object;
  if (constructor?.inputs?.map(x => x.type).join(',') !== constructorTypes ||
      !/^0x(?:[a-f\d]{2})+$/i.test(bytecode ?? '') || Object.keys(artifact.bytecode?.linkReferences ?? {}).length ||
      artifact.abi.some(item => item.type === 'function' && /batch/i.test(item.name))) {
    throw Error('Expected the unlinked configured single-buyer pilot artifact with no batch ABI');
  }
  const initCode = encodeDeployData({
    abi: artifact.abi, bytecode, args: [owner, beneficiary, verifier, issuer, buyer, BigInt(chainId), env.asset, 440_000n, 250, 20_000n],
  });
  const initCodeHash = keccak256(initCode);
  const predictedEscrow = getCreate2Address({ from: CREATE2_PROXY, salt, bytecodeHash: initCodeHash });
  if (approvedDeployment !== undefined &&
      (approvedDeployment?.chainId !== chainId || !same(approvedDeployment.address, predictedEscrow) ||
        !same(approvedDeployment.initCodeHash, initCodeHash))) throw Error('Predicted deployment does not match the supplied allowlist entry');
  return Object.freeze({
    chainId, asset: env.asset, factory: CREATE2_PROXY, salt, initCodeHash, predictedEscrow,
    factoryCalldata: concatHex([salt, initCode]),
    allowlist: approvedDeployment ? 'matched_supplied_entry' : 'not_supplied',
  });
}

export async function simulateMeasurement(plan, client, caller) {
  if (await client.getChainId() !== plan.chainId) throw Error('RPC chain does not match the deployment plan');
  const anchor = await client.getBlock({ blockTag: 'latest' });
  const blockNumber = anchor.number;
  const [factoryCode, targetCode, decimals] = await Promise.all([
    client.getBytecode({ address: plan.factory, blockNumber }),
    client.getBytecode({ address: plan.predictedEscrow, blockNumber }),
    client.readContract({ address: plan.asset, abi: usdcAbi, functionName: 'decimals', blockNumber }),
  ]);
  if (!factoryCode || !same(keccak256(factoryCode), PROXY_RUNTIME_HASH)) throw Error('Deterministic factory runtime not verified');
  if (targetCode && targetCode !== '0x') throw Error('Predicted deployment address already has bytecode');
  if (decimals !== 6) throw Error('USDC is not the expected six-decimal asset');
  const request = { account: address(caller), to: plan.factory, data: plan.factoryCalldata, value: 0n };
  const [simulation, gas] = await Promise.all([
    client.call({ ...request, blockNumber }),
    client.estimateGas({ ...request, blockNumber }),
  ]);
  if (!same(simulation.data, plan.predictedEscrow)) throw Error('Factory simulation returned an unexpected escrow address');
  return {
    blockNumber: String(blockNumber), blockHash: anchor.hash, estimateGas: String(gas),
    l2BaseFeePerGasWei: anchor.baseFeePerGas?.toString() ?? null, tokenDecimals: decimals,
    factoryRuntimeVerified: true, deployed: false, submitted: false,
  };
}

async function main() {
  const [mode, file] = process.argv.slice(2);
  const fixture = mode === '--fixture-base' || mode === '--fixture-sepolia';
  if ((!fixture && (mode !== '--config' || !file)) || (fixture && file) || process.argv.length > 4) {
    throw Error('Use --fixture-base, --fixture-sepolia, or --config <public deployment inputs JSON>');
  }
  const synthetic = n => '0x' + n.toString(16).padStart(40, '0');
  const config = fixture ? { chainId: mode === '--fixture-base' ? 8453 : 84532,
    roles: Object.fromEntries(names.map((k, i) => [k, synthetic(400 + i)])), caller: synthetic(405),
  } : JSON.parse(await readFile(file, 'utf8'));
  const artifact = JSON.parse(await readFile(new URL('./out/ConfiguredSingleBuyerPilot.sol/ConfiguredSingleBuyerPilot.json', import.meta.url), 'utf8'));
  const plan = planMeasurement({ ...config, artifact });
  const { factoryCalldata: calldata, ...summary } = plan;
  const network = networks[plan.chainId];
  const rpc = new URL(process.env.RISE_MEASUREMENT_PLAN_RPC || network.rpc);
  if (rpc.protocol !== 'https:' || rpc.username || rpc.password) throw Error('Use a public HTTPS RPC endpoint');
  const client = createPublicClient({ chain: network.chain, transport: http(rpc.href, { timeout: 18_000, retryCount: 1 }) });
  const result = await simulateMeasurement(plan, client, config.caller);
  console.log(JSON.stringify({ ...summary, calldataBytes: (calldata.length - 2) / 2, fixtureRoles: fixture, ...result }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch(error => {
    console.error(error.shortMessage ?? error.message);
    process.exitCode = 1;
  });
}
