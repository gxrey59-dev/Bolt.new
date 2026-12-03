import { createPublicClient, http, parseAbi } from 'viem';

export const requirements = Object.freeze({
  base: ['BASE_RPC', 'SETTLER_KEY'],
  stripe: ['STRIPE_KEY'],
  music: ['MUSIC_API_URL', 'MUSIC_API_KEY'],
  nft: ['BASE_RPC', 'MARKETPLACE_API_URL', 'MARKETPLACE_API_KEY'],
  publisher: ['PUBLISHER_URL', 'PUBLISHER_KEY'],
  operator: ['DECK_USER', 'DECK_PASSWORD', 'DECK_API_URL', 'DECK_API_TOKEN'],
});

export const mockEnabled = env => env.MOCK === 'true';
export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const blocked = message => ({ ok: false, state: 'BLOCKED', message });
const mock = () => ({ ok: true, state: 'MOCK', message: 'Simulation only. No external request was sent.' });
const verified = (message, data) => ({ ok: true, state: 'VERIFIED', message, data });
const status = (state, missing, detail) => ({ state, missing, detail });

export function serviceURL(value) {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && local)) || url.username || url.password || url.hash) {
    throw new Error('Use HTTPS or a local development endpoint.');
  }
  return url;
}

export async function readJson(response, max = 2_000_000) {
  if (!response.body) throw new Error('Response has no body.');
  const reader = response.body.getReader();
  let bytes = 0;
  const chunks = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > max) {
        await reader.cancel();
        throw new Error('Response too large.');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function upstream(url, token, path, payload) {
  const endpoint = serviceURL(url);
  if (endpoint.search) throw Error('Gateway URLs cannot contain a query.');
  endpoint.pathname = endpoint.pathname.replace(/\/$/, '') + path;
  const response = await fetch(endpoint, {
    ...(payload === undefined ? {} : { method: 'POST', body: JSON.stringify(payload) }),
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    redirect: 'error',
    signal: AbortSignal.timeout(6_000),
  });
  if (!response.ok) throw Error('Upstream rejected the request.');
  const data = await readJson(response);
  if (!isObject(data)) throw Error('Invalid upstream response.');
  return data;
}

const hex32 = /^0x[\da-f]{64}$/i;
const address = /^0x[\da-f]{40}$/i;
const baseUsdc = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const erc20 = parseAbi(['function balanceOf(address owner) view returns (uint256)']);

export function createAdapters(env, { fetchGateway = upstream, createClient = createPublicClient } = {}) {
  const simulation = mockEnabled(env);
  let base;
  let stripeReady = false;

  async function stripeGet(path) {
    const response = await fetch('https://api.stripe.com/v1' + path, {
      headers: { Authorization: 'Bearer ' + env.STRIPE_KEY },
      signal: AbortSignal.timeout(6_000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error('Stripe unavailable.');
    return readJson(response, 300_000);
  }

  async function baseConnect() {
    if (!hex32.test(env.SETTLER_KEY) || /^0x0{64}$/i.test(env.SETTLER_KEY)) throw Error('Invalid SETTLER_KEY.');
    base ??= createClient({ transport: http(serviceURL(env.BASE_RPC).href, { timeout: 5_000, retryCount: 0 }) });
    if (await base.getChainId() !== 8453) throw Error('Expected Base mainnet.');
  }

  async function baseVerify(action, input) {
    if (action === 'verify-wallet') {
      if (!address.test(input.address ?? '')) return blocked('Enter a Base address.');
      const block = await base.getBlock({ blockTag: 'finalized' });
      if (block.number === null) return blocked('No finalized Base block was available.');
      const balance = await base.readContract({ address: baseUsdc, abi: erc20, functionName: 'balanceOf',
        args: [input.address], blockNumber: block.number });
      if ((await base.getBlock({ blockNumber: block.number })).hash !== block.hash) return blocked('Base block changed during readback.');
      const units = balance.toString().padStart(7, '0');
      return verified(`Finalized Base balance: ${units.slice(0, -6)}.${units.slice(-6)} USDC at block ${block.number}. Wallet ownership is unverified.`,
        { address: input.address, chainId: 8453, balanceAtomic: balance.toString(), block: block.number.toString() });
    }
    if (action !== 'verify-payment' && action !== 'verify-receipt') return null;
    if (!hex32.test(input.hash ?? input.txHash ?? '')) return blocked('Enter a Base transaction hash.');
    const hash = input.hash ?? input.txHash;
    const [receipt, latest] = await Promise.all([base.getTransactionReceipt({ hash }), base.getBlock({ blockTag: 'finalized' })]);
    if (receipt.status !== 'success' || receipt.transactionHash.toLowerCase() !== hash.toLowerCase() ||
        latest.number === null || receipt.blockNumber > latest.number) {
      return blocked('No successful finalized Base transaction was verified.');
    }
    const block = await base.getBlock({ blockNumber: receipt.blockNumber });
    if (block.hash !== receipt.blockHash) return blocked('Receipt does not match the canonical block.');
    // TODO: The operator backend must validate the pinned escrow's event and terms before posting this transaction as a job fee.
    return verified('Base transaction finalized. Job association, fee, and verdict still require the operator ledger.',
      { hash, chainId: 8453, blockNumber: receipt.blockNumber.toString() });
  }

  const call = (path, payload) => fetchGateway(env.DECK_API_URL, env.DECK_API_TOKEN, path, payload);
  let operator;
  async function gatewayAction(id, action, input, override, requestId, method) {
    if ((await operator.status()).state !== 'READY') return blocked('Operator gateway unavailable. Check DECK_API_URL and DECK_API_TOKEN.');
    const result = await call('/action', { adapter: id, action, input, override, requestId, method });
    if (result.ok !== true || !['ACCEPTED', 'VERIFIED'].includes(result.state)) return blocked('Operator gateway did not confirm the request.');
    // Returned financial values never replace the authoritative snapshot.
    return { ok: true, state: result.state, message: result.state === 'VERIFIED' ? 'Operator verification returned.' : 'Request accepted by the operator gateway. Await confirmed state.', data: result.data };
  }

  function adapter(id, check, nativeVerify) {
    let cached;
    let pending;
    const connect = async () => {
      if (simulation) return status('MOCK', [], 'Simulation only. No provider calls are made.');
      const missing = requirements[id].filter(key => typeof env[key] !== 'string' || !env[key].trim());
      if (missing.length) return status('NOT_CONNECTED', missing, 'Runtime configuration required.');
      try {
        await check();
        return status('READY', [], 'Connection verified.');
      } catch {
        return status('UNAVAILABLE', [], 'Connection verification failed. Check runtime configuration and provider health.');
      }
    };
    const current = () => {
      if (cached && Date.now() < cached.until) return Promise.resolve(cached.value);
      if (!pending) {
        pending = connect().then(value => {
          cached = { value, until: Date.now() + 5_000 };
          return value;
        }).finally(() => { pending = undefined; });
      }
      return pending;
    };
    const operate = async (method, request) => {
      const connection = await current();
      if (connection.state === 'MOCK') return mock();
      if (connection.state !== 'READY') return blocked(connection.missing.join(', ') || connection.detail);
      try {
        const { action, input, override, requestId } = request;
        if (method === 'verify' && nativeVerify) {
          const result = await nativeVerify(action, input);
          if (result) return result;
        }
        return await gatewayAction(id, action, input, override, requestId, method);
      } catch {
        return blocked('The integration could not verify or accept the request.');
      }
    };
    return { connect, status: current, execute: request => operate('execute', request), verify: request => operate('verify', request) };
  }

  operator = adapter('operator', async () => {
    const health = await call('/status');
    if (health.ready !== true) throw Error('Operator gateway is not ready.');
  });
  const proxyConnect = (id, urls) => async () => {
    for (const key of urls) serviceURL(env[key]);
    if ((await operator.status()).state !== 'READY') throw Error('Operator gateway is not ready.');
    const health = await call('/status');
    if (health.adapters?.[id]?.ready !== true) throw Error('Provider readiness unverified.');
  };

  return {
    base: adapter('base', baseConnect, baseVerify),
    stripe: adapter('stripe', async () => {
      const account = await stripeGet('/account');
      stripeReady = typeof account.id === 'string' && account.id.startsWith('acct_');
      if (!stripeReady) throw Error('Stripe account unverified.');
    }, async (action, input) => {
      if (action !== 'verify-credit-purchase') return null;
      const { sessionId } = input;
      if (!stripeReady || !/^cs_live_[a-z0-9]+$/i.test(sessionId ?? '')) return blocked('A live operator-credit session is required.');
      const session = await stripeGet('/checkout/sessions/' + encodeURIComponent(sessionId));
      if (session.id !== sessionId || session.livemode !== true || session.payment_status !== 'paid' ||
          session.metadata?.rail !== 'operator_credits') return blocked('No paid operator-credit session was verified.');
      return verified('Stripe operator-credit payment verified. Credit posting is confirmed by the operator ledger.', { sessionId });
    }),
    music: adapter('music', proxyConnect('music', ['MUSIC_API_URL'])),
    // TODO VERIFY_ENDPOINT: select the Base marketplace, audited mint/list ABI and signed Coinbase Wallet flow with the operator.
    nft: adapter('nft', proxyConnect('nft', ['BASE_RPC', 'MARKETPLACE_API_URL'])),
    publisher: adapter('publisher', proxyConnect('publisher', ['PUBLISHER_URL'])),
    operator,
  };
}
