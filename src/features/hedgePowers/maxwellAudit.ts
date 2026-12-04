import { evaluateMaxwell, MAXWELL_FRAMES, MAXWELL_POLICY } from './maxwell.ts';

export const MAXWELL_FIXTURE_TIP = '45b001a7c07272ccd89f874ef61b05797413df79fcf88f243f82ce6531a35566';
const domain = 'daemon-capital/maxwells-gate/audit/v1\n';
const genesis = '0'.repeat(64);
export function canonicalGateJson(value: unknown): string {
  if (typeof value === 'bigint') return value.toString();
  if (value === null || typeof value === 'boolean' || typeof value === 'string' ||
      (typeof value === 'number' && Number.isSafeInteger(value))) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalGateJson).join(',') + ']';
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
    return '{' + entries.map(([key, entry]) => JSON.stringify(key) + ':' + canonicalGateJson(entry)).join(',') + '}';
  }
  throw new Error('Invalid audit input');
}
async function digest(text: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}
export async function verifyMaxwellFixture(frames: readonly unknown[] = MAXWELL_FRAMES) {
  const policyHash = await digest(canonicalGateJson(MAXWELL_POLICY));
  let tip = genesis;
  const counts = { ALLOW: 0, VETO: 0, UNWIND_ONLY: 0 };
  for (const [i, frame] of frames.entries()) {
    const evaluated = evaluateMaxwell(frame);
    counts[evaluated.action] += 1;
    const decision = { ...evaluated, policy_sha256: policyHash, frame_sha256: await digest(canonicalGateJson(frame)) };
    tip = await digest(domain + canonicalGateJson({ index: i + 1, previous_hash: tip, decision }));
  }
  return { verified: tip === MAXWELL_FIXTURE_TIP, tip, counts, frames: frames.length };
}
