import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeDeployData, keccak256 } from 'viem';

const NETWORKS = Object.freeze({
  base: Object.freeze({ chainId: 8453n, usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', url: 'https://mainnet.base.org' }),
  sepolia: Object.freeze({ chainId: 84532n, usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', url: 'https://sepolia.base.org' }),
});
const STAKE = 440_000n;
const FEE_BPS = 250;
const FLOOR = 20_000n;
const READ_ONLY = new Set(['eth_chainId', 'eth_getBlockByNumber', 'eth_getCode', 'eth_call', 'eth_estimateGas']);
const DEFAULT_ARTIFACT = fileURLToPath(new URL('./out/ConfiguredSingleBuyerPilot.sol/ConfiguredSingleBuyerPilot.json', import.meta.url));
const uint = (label, raw) => {
  if (!/^0x[\da-f]+$/i.test(raw)) throw new Error(`invalid ${label}`);
  return BigInt(raw);
};
const validCode = (raw) => /^0x(?:[\da-f]{2})+$/i.test(raw);
const fixtureAddress = (value) => `0x${value.toString(16).padStart(40, '0')}`;

function publicRpc(url) {
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) throw new Error('expected an HTTPS RPC URL without userinfo');
  return async (method, params = []) => {
    if (!READ_ONLY.has(method)) throw new Error('forbidden RPC method');
    let response;
    try {
      response = await fetch(endpoint, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new Error(`${method} connection failed`);
    }
    if (!response.ok) throw new Error(`${method} HTTP ${response.status}`);
    const result = await response.json();
    if (result.error) {
      const message = String(result.error.message);
      const reason = /^execution reverted(?:: [a-z\d _.-]{1,96})?$/i.test(message) ? message : `RPC error ${result.error.code}`;
      throw new Error(`${method}: ${reason}`);
    }
    if (!Object.hasOwn(result, 'result')) throw new Error(`${method} returned no result`);
    return result.result;
  };
}

/** Block-pinned public RPC probe. The optional creation transaction is fixture-only and never submitted. */
export async function measurementPreflight({ network, rpcUrl, simulateFixtures = false, artifactPath = DEFAULT_ARTIFACT }) {
  const chain = Object.hasOwn(NETWORKS, network) ? NETWORKS[network] : null;
  if (!chain) throw new Error('network must be base or sepolia');
  const rpc = publicRpc(rpcUrl ?? chain.url);
  const chainId = uint('chain ID', await rpc('eth_chainId'));
  if (chainId !== chain.chainId) throw new Error('RPC chain ID does not match the selected network');
  const block = await rpc('eth_getBlockByNumber', ['latest', false]);
  const blockNumber = uint('block number', block?.number);
  if (!/^0x[\da-f]{64}$/i.test(block.hash)) throw new Error('invalid snapshot block hash');
  const baseFee = uint('base fee', block.baseFeePerGas);
  const [code, decimalsEncoded, domain] = await Promise.all([
    rpc('eth_getCode', [chain.usdc, block.number]),
    rpc('eth_call', [{ to: chain.usdc, data: '0x313ce567' }, block.number]), // decimals()
    rpc('eth_call', [{ to: chain.usdc, data: '0x3644e515' }, block.number]), // DOMAIN_SEPARATOR()
  ]);
  if (!validCode(code) || uint('token decimals', decimalsEncoded) !== 6n || !/^0x[\da-f]{64}$/i.test(domain) || BigInt(domain) === 0n) {
    throw new Error('canonical USDC proxy failed its on-chain decimals or domain check');
  }
  const result = {
    network, chainId: Number(chainId), blockNumber: blockNumber.toString(), blockHash: block.hash,
    blockTimestamp: new Date(Number(uint('block timestamp', block.timestamp)) * 1_000).toISOString(),
    nativeUsdc: chain.usdc, nativeUsdcDecimals: 6, tokenDomainSeparator: domain,
    minStakeAtomic: STAKE.toString(), feeFloorAtomic: FLOOR.toString(), feeBps: FEE_BPS,
    liveBaseFeeWeiPerGas: baseFee.toString(), submitted: false, simulation: null,
  };
  if (!simulateFixtures) return result;
  const artifact = JSON.parse(await readFile(artifactPath, 'utf8'));
  const constructorTypes = artifact.abi?.find((entry) => entry.type === 'constructor')?.inputs.map((input) => input.type);
  const expected = ['address', 'address', 'address', 'address', 'address', 'uint256', 'address', 'uint96', 'uint16', 'uint96'];
  if (JSON.stringify(constructorTypes) !== JSON.stringify(expected) || !validCode(artifact.bytecode?.object)) {
    throw new Error('artifact is not the configured single-buyer pilot');
  }
  const args = [0xcf00, 0xcf01, 0xcf02, 0xcf03, 0xcf04].map(fixtureAddress);
  const initCode = encodeDeployData({ abi: artifact.abi, bytecode: artifact.bytecode.object, args: [...args, chainId, chain.usdc, STAKE, FEE_BPS, FLOOR] });
  const [runtime, estimate] = await Promise.all([
    rpc('eth_call', [{ data: initCode }, block.number]),
    rpc('eth_estimateGas', [{ data: initCode }, block.number]),
  ]);
  if (!validCode(runtime)) throw new Error('creation simulation did not return runtime code');
  const gas = uint('deployment gas estimate', estimate);
  if (gas === 0n) throw new Error('zero deployment estimate');
  const recheck = await rpc('eth_getBlockByNumber', [block.number, false]);
  if (recheck?.hash !== block.hash) throw new Error('simulation block was reorganized');
  result.simulation = {
    roleSource: 'fixture_only_not_approved_deployer', createdFixtureRuntimeBytes: (runtime.length - 2) / 2,
    initCodeKeccak256: keccak256(initCode), runtimeSha256: `0x${createHash('sha256').update(Buffer.from(runtime.slice(2), 'hex')).digest('hex')}`,
    estimatedDeployGas: gas.toString(), deployExecutionBaseFeeOnlyWei: (baseFee * gas).toString(),
    excludes: ['priority_fee', 'L1_security_fee', 'operator_fee_if_applicable'],
  };
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [network, option, artifactPath, ...extra] = process.argv.slice(2);
  if (!network || (option && option !== '--simulate-fixtures') || extra.length) {
    console.error('Usage: node --use-env-proxy wallet-policy/measurement-preflight.mjs base|sepolia [--simulate-fixtures [artifact.json]]');
    process.exitCode = 2;
  } else {
    const rpcUrl = network === 'base' ? process.env.RISE_MEASUREMENT_BASE_FORK_RPC : process.env.RISE_MEASUREMENT_SEPOLIA_FORK_RPC;
    try {
      console.log(JSON.stringify(await measurementPreflight({ network, rpcUrl, simulateFixtures: !!option, artifactPath })));
    } catch (error) {
      console.error(JSON.stringify({ network, submitted: false, error: error.message }));
      process.exitCode = 1;
    }
  }
}
