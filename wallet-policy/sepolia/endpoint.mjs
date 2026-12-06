import { isIP } from 'node:net';

const originError = 'PILOT_SEPOLIA_PUBLIC_ORIGIN must be a public HTTPS hostname and optional port, without credentials, path, query, or fragment';
const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function pilotEndpoint(env = process.env) {
  const rawPort = env.PILOT_SEPOLIA_PORT ?? '8789';
  if (!/^\d{1,5}$/.test(rawPort) || Number(rawPort) < 1 || Number(rawPort) > 65535) {
    throw Error('PILOT_SEPOLIA_PORT must be an integer from 1 to 65535');
  }
  const port = Number(rawPort);
  const configured = env.PILOT_SEPOLIA_PUBLIC_ORIGIN;
  let origin = 'http://127.0.0.1:' + port;
  if (configured !== undefined) {
    // Validate the syntax before URL normalization can strip credentials or turn a path into "/".
    if (!/^https:\/\/[a-z0-9.-]+(?::\d{1,5})?\/?$/i.test(configured)) throw Error(originError);
    let parsed;
    try { parsed = new URL(configured); }
    catch { throw Error(originError); }
    const host = parsed.hostname;
    if (parsed.port === '0' || isIP(host) || host.length > 253 || !host.includes('.') || !host.split('.').every((part) => label.test(part)) ||
        /\.(?:localhost|local|internal|lan|home|test|invalid|example|onion)$/i.test(host)) throw Error(originError);
    origin = parsed.origin;
  }
  return { port, origin, resource: origin + '/reconcile' };
}
