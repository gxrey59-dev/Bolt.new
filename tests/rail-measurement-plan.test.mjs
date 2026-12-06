import assert from 'node:assert/strict';
import test from 'node:test';
import { keccak256, parseAbi } from 'viem';
import { planMeasurement, PROXY_RUNTIME_HASH, simulateMeasurement } from '../wallet-policy/measurement-plan.mjs';

const roles = Object.fromEntries(['controller', 'treasury', 'verifier', 'costProvider', 'buyer']
  .map((key, i) => [key, '0x' + (i + 1).toString(16).padStart(40, '0')]));
const artifact = {
  abi: parseAbi(['constructor(address a,address b,address c,address d,address e,uint256 n,address f,uint96 g,uint16 h,uint96 i)']),
  bytecode: { object: '0x6000', linkReferences: {} },
};
const chainId = 8453;
const factoryRuntime = '0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3';

test('CREATE2 address and factory payload bind the constructor configuration', () => {
  assert.equal(keccak256(factoryRuntime), PROXY_RUNTIME_HASH);
  const a = planMeasurement({ artifact, chainId, roles });
  const b = planMeasurement({ artifact, chainId: 84532, roles });
  assert.equal(a.salt, b.salt);
  assert.notEqual(a.asset, b.asset);
  assert.notEqual(a.initCodeHash, b.initCodeHash);
  assert.notEqual(a.predictedEscrow, b.predictedEscrow);
  assert.equal(a.allowlist, 'not_supplied');
  const approvedDeployment = { chainId, address: a.predictedEscrow, initCodeHash: a.initCodeHash };
  assert.equal(planMeasurement({ artifact, chainId, roles, approvedDeployment }).allowlist, 'matched_supplied_entry');
  assert.throws(() => planMeasurement({ artifact, chainId, roles: { ...roles, buyer: roles.verifier } }), /independent/);
  assert.throws(() => planMeasurement({ artifact, chainId: 84532, roles, approvedDeployment }), /allowlist/);
});

test('dry run requires verified factory, empty target, six-decimal asset and correct return', async () => {
  const plan = planMeasurement({ artifact, chainId, roles });
  const client = {
    getChainId: async () => chainId,
    getBlock: async () => ({ number: 100n, hash: 'fixture-block', baseFeePerGas: 72n }),
    getBytecode: async ({ address, blockNumber }) => {
      assert.equal(blockNumber, 100n);
      return address === plan.factory ? factoryRuntime : '0x';
    },
    readContract: async () => 6,
    call: async () => ({ data: plan.predictedEscrow }),
    estimateGas: async () => 123n,
  };
  assert.deepEqual(await simulateMeasurement(plan, client, roles.controller), {
    blockNumber: '100', blockHash: 'fixture-block', estimateGas: '123', l2BaseFeePerGasWei: '72',
    tokenDecimals: 6, factoryRuntimeVerified: true, deployed: false, submitted: false,
  });
  await assert.rejects(simulateMeasurement(plan, { ...client, getChainId: async () => 84532 }, roles.controller), /RPC chain/);
  await assert.rejects(simulateMeasurement(plan, { ...client, getBytecode: async () => '0x01' }, roles.controller), /factory runtime/);
  await assert.rejects(simulateMeasurement(plan, { ...client, readContract: async () => 18 }, roles.controller), /six-decimal/);
  await assert.rejects(simulateMeasurement(plan, { ...client, call: async () => ({ data: '0x' }) }, roles.controller), /unexpected escrow/);
});
