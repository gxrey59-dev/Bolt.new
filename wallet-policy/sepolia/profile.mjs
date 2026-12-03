import { join, resolve } from 'node:path';

export const NETWORK = 'eip155:84532';
export const ASSET = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
export const DEFAULT_KEYS_PATH = '/tmp/rise-sepolia-private/keys.json';
export const LEGACY_PROFILE = 'legacy-v1';
export const MEASUREMENT_PROFILE = 'measurement-v1';
export const MEASUREMENT_EVIDENCE_PROFILE = 'measurement-sepolia-v1';
const directory = '/tmp/rise-sepolia-private';
const contracts = {
  [LEGACY_PROFILE]: 'BaseSepoliaSingleBuyerPilot',
  [MEASUREMENT_PROFILE]: 'ConfiguredSingleBuyerPilot',
};

export function rehearsalProfile(name = LEGACY_PROFILE, outcome = 'pass') {
  const contract = Object.hasOwn(contracts, name) && contracts[name];
  if (!contract || !['pass', 'refund'].includes(outcome) || (name === LEGACY_PROFILE && outcome !== 'pass')) {
    throw Error('Expected a valid Sepolia rehearsal profile and pass/refund scenario');
  }
  const measurement = name === MEASUREMENT_PROFILE;
  const stake = measurement ? 440_000n : 200_000n;
  const reserve = stake * 20n;
  const feeFloor = measurement ? 20_000n : 0n;
  const feeBps = 250;
  const fee = (stake * BigInt(feeBps) / 10_000n) < feeFloor ? feeFloor : stake * BigInt(feeBps) / 10_000n;
  return Object.freeze({ name, outcome, measurement, contract, stake, reserve, feeFloor, feeBps, fee });
}

export function rehearsalSettings(env = process.env) {
  const profile = rehearsalProfile(env.PILOT_SEPOLIA_PROFILE, env.PILOT_SEPOLIA_OUTCOME);
  const root = resolve(env.PILOT_SEPOLIA_DIR || (profile.measurement ? join(directory, profile.name, profile.outcome) : directory));
  return {
    profile, directory: root, keysPath: env.PILOT_SEPOLIA_KEYS || DEFAULT_KEYS_PATH,
    manifestPath: resolve(env.PILOT_SEPOLIA_MANIFEST || join(root, 'deployment.json')),
    clientState: resolve(env.PILOT_SEPOLIA_CLIENT_STATE || join(root, 'client.json')),
    journalPath: join(root, 'journal.json'),
    artifactPath: env.PILOT_SEPOLIA_ARTIFACT || new URL('../out/' + profile.contract + '.sol/' + profile.contract + '.json', import.meta.url),
  };
}
