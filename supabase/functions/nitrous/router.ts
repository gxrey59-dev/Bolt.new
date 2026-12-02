type Term = [number, number, number];
export type Job = { variables: number; terms: Term[]; locks: [number, 0 | 1][]; targetEnergy?: number };
const integer = (x: unknown, max: number) => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= max;
export function parseJob(raw: unknown): Job {
  if (!raw || typeof raw !== 'object') throw Error('Job must be an object.');
  const j = raw as Job;
  if (!integer(j.variables, 32) || !j.variables || !Array.isArray(j.terms) || j.terms.length < 1 || j.terms.length > 300 ||
      !Array.isArray(j.locks) || j.locks.length > j.variables ||
      (j.targetEnergy !== undefined && !Number.isSafeInteger(j.targetEnergy))) throw Error('Invalid QUBO dimensions or target.');
  const seen = new Set<number>();
  for (const lock of j.locks) {
    if (!Array.isArray(lock) || lock.length !== 2) throw Error('Fixed bits must be [index, bit] pairs.');
    const [i,v] = lock;
    if (!integer(i, j.variables - 1) || (v !== 0 && v !== 1) || seen.has(i)) throw Error('Invalid or duplicate fixed bit.');
    seen.add(i);
  }
  for (const t of j.terms) {
    if (!Array.isArray(t) || t.length !== 3 || !integer(t[0], j.variables - 1) || !integer(t[1], j.variables - 1) ||
        t[0] > t[1] || !Number.isInteger(t[2]) || Math.abs(t[2]) > 10_000) throw Error('Use [i,j,integer weight] terms with i ≤ j.');
  }
  return { variables: j.variables, terms: j.terms, locks: j.locks, targetEnergy: j.targetEnergy };
}
const energy = (x: number[], terms: Term[]) => terms.reduce((n, [i,j,w]) => n + x[i]*x[j]*w, 0);
export function solve(j: Job, random = Math.random) {
  const fixed = new Map(j.locks);
  const free = Array.from({ length: j.variables }, (_, i) => i).filter(i => !fixed.has(i));
  const initial = Array.from({ length: j.variables }, (_, i) => fixed.get(i) ?? 0);
  const exact = free.length <= 16 && (2 ** free.length) * j.terms.length <= 3_000_000;
  const backend = exact ? 'classical-exact' : 'classical-simulated-annealing';
  const started = performance.now();
  let bits = initial.slice(), best = energy(bits, j.terms), evaluations = 1;
  if (exact) {
    const x = initial.slice();
    for (let mask = 1; mask < 2 ** free.length; mask++) {
      free.forEach((i, k) => x[i] = ((mask >> k) & 1) === 0 ? 0 : 1);
      const next = energy(x, j.terms);
      if (next < best) { bits = x.slice(); best = next; }
      evaluations++;
    }
  } else {
    const startTemp = Math.max(1, j.terms.reduce((m, t) => Math.max(m, Math.abs(t[2])), 0));
    for (let round = 0; round < 4; round++) {
      const x = initial.slice();
      free.forEach(i => x[i] = random() < .5 ? 0 : 1);
      let current = energy(x, j.terms);
      evaluations++;
      if (current < best) { bits = x.slice(); best = current; }
      for (let i = 0; i < 700; i++) {
        const k = free[Math.floor(random() * free.length)];
        x[k] ^= 1;
        const next = energy(x, j.terms);
        evaluations++;
        if (next <= current || random() < Math.exp((current - next) / (startTemp * Math.pow(.004, i / 699)))) {
          current = next;
          if (next < best) { bits = x.slice(); best = next; }
        } else x[k] ^= 1;
      }
    }
  }
  const retained = j.locks.filter(([i,v]) => bits[i] === v).length;
  return { backend, quantum: false, optimalityProven: exact, bits, energy: best, evaluations,
    latencyMs: performance.now() - started, externalComputeCostUsd: 0,
    constraints: { retained, required: j.locks.length },
    targetMet: j.targetEnergy === undefined ? null : best <= j.targetEnergy,
    reason: exact ? 'Exhaustive search within CPU evaluation budget' : 'Search space exceeds exhaustive CPU budget' };
}
