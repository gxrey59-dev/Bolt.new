import { lstat, mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createPublicClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';
import { fetchLiveManifest, locked, requireOperationalGate } from './gate.mjs';
import { flywheelTick, newBook } from './engine.mjs';

const dir = resolve(process.env.RISE_FLYWHEEL_DIR || '.rise-flywheel');
const file = name => join(dir, name);
const output = data => process.stdout.write(JSON.stringify(data) + '\n');

async function safeDir(path) {
  const meta = await lstat(path);
  if (!meta.isDirectory() || meta.isSymbolicLink() || (meta.mode & 0o077)) locked('Flywheel directory must be private (0700)');
}
async function readPrivate(path, fallback, max = 64 * 1024) {
  try {
    const meta = await lstat(path);
    if (!meta.isFile() || meta.isSymbolicLink() || (meta.mode & 0o077) || meta.size > max) {
      locked('Flywheel input must be a bounded private file (0600)');
    }
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw error;
  }
}
async function persist(state) {
  const dest = file('book.json');
  const temp = dest + '.' + randomBytes(8).toString('hex') + '.tmp';
  try {
    const handle = await open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(state) + '\n');
      await handle.sync();
    } finally { await handle.close(); }
    await rename(temp, dest);
    const directory = await open(dir, 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  } finally { await unlink(temp).catch(() => {}); }
}

async function readInbox() {
  const folder = file('fees');
  try {
    await safeDir(folder);
    const names = (await readdir(folder)).filter(n => /^0x[0-9a-f]{64}\.json$/i.test(n)).sort();
    return await Promise.all(names.map(name => readPrivate(join(folder, name))));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function rpc() {
  const endpoint = new URL(process.env.RISE_FLYWHEEL_RPC || 'https://mainnet.base.org');
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) locked('Use an HTTPS Base archive RPC');
  return createPublicClient({ chain: base, transport: http(endpoint.href, { retryCount: 0, timeout: 15000 }) });
}

async function tick() {
  // A locally edited flag never opens this gate. Closed status touches no key, journal or RPC.
  const publicManifest = await fetchLiveManifest();
  if (publicManifest?.verifiedJobs?.admission !== 'open') {
    return { mainnetExecution: 'locked', reason: 'live_admission_closed', submitted: false };
  }
  await safeDir(dir);
  const lockPath = file('writer.lock');
  const lock = await open(lockPath, 'wx', 0o600);
  try {
    const client = rpc();
    const authorization = await readPrivate(file('authorization.json'));
    let gateReads = 0;
    return await flywheelTick({
      client,
      fetchGate: async () => requireOperationalGate({
        client, authorization, manifest: gateReads++ === 0 ? publicManifest : await fetchLiveManifest(),
      }),
      persist,
      book: await readPrivate(file('book.json'), newBook(), 64 * 1024 * 1024),
      feeAttestations: await readInbox(),
      inputSwapPrice: await readPrivate(file('swap-price.json'), null),
      getSigner: async () => {
        const key = await readPrivate(file('relayer-key.json'));
        if (typeof key?.privateKey !== 'string' || !/^0x[0-9a-f]{64}$/i.test(key.privateKey)) locked('Valid private relayer key required');
        return privateKeyToAccount(key.privateKey);
      },
    });
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

try {
  const [command = 'status', extra] = process.argv.slice(2);
  if (extra || !['status', 'run-once', 'watch', 'init-local'].includes(command)) {
    throw new Error('Use status, init-local, run-once or watch');
  }
  if (command === 'init-local') {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await safeDir(dir);
    await mkdir(file('fees'), { recursive: true, mode: 0o700 });
    // Do not create zero-ledger state, a signing key or an authorization placeholder.
    await safeDir(file('fees'));
    output({ filesPrepared: true, submitted: false });
  } else if (command === 'status') {
    const m = await fetchLiveManifest();
    output({ mainnetAdmission: m?.verifiedJobs?.admission ?? 'unknown',
      execution: 'read_only', swapThresholdAtomic: '1000000', submitted: false });
  } else if (command === 'run-once') {
    output(await tick());
  } else {
    // The supervisor should stop or restart this process on exit. A state/RPC error is never an automatic send retry.
    for (;;) {
      output(await tick());
      await delay(30000);
    }
  }
} catch (error) {
  // Third-party RPC errors can include signed calldata or credential-bearing URLs.
  const message = error.code === 'FLYWHEEL_LOCKED' ? error.message : 'Flywheel stopped. Review the private journal and service inputs before restarting.';
  process.stderr.write(JSON.stringify({ mainnetExecution: 'locked', error: message }) + '\n');
  process.exitCode = 1;
}
