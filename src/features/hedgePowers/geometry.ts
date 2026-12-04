import { runHedgeScenario } from '../hedge/model.ts';
import type { HedgeContext, HedgePower, HedgeReading } from './types.ts';

const mathWorld = 'https://mathworld.wolfram.com/';
const goldenRatio = (1 + Math.sqrt(5)) / 2;
type Vertex = readonly [number, number, number];
const signs = [-1, 1] as const;
const cube: Vertex[] = [];
const octahedron: Vertex[] = [];
const icosahedron: Vertex[] = [];
const dodecahedron: Vertex[] = [];

// Cyclic permutations put the same three signed coordinates on each principal axis.
function rotations(x: number, y: number, z: number): Vertex[] {
  return [[x, y, z], [z, x, y], [y, z, x]];
}
for (const a of signs) {
  octahedron.push(...rotations(a, 0, 0));
  for (const b of signs) {
    icosahedron.push(...rotations(0, a, b * goldenRatio));
    dodecahedron.push(...rotations(0, a / goldenRatio, b * goldenRatio));
    for (const c of signs) cube.push([a, b, c]);
  }
}
dodecahedron.push(...cube);

const solids = [
  { name: 'Tetrahedron', vertices: cube.filter(([x, y, z]) => x * y * z === 1) },
  { name: 'Cube', vertices: cube },
  { name: 'Octahedron', vertices: octahedron },
  { name: 'Dodecahedron', vertices: dodecahedron },
  { name: 'Icosahedron', vertices: icosahedron },
] as const;

type Point = readonly [number, number];

// Coordinates are divided by the outer radius so the outermost point has radius one.
function hexLattice(rings: 1 | 2): Point[] {
  const points: Point[] = [];
  for (let q = -rings; q <= rings; q++) {
    for (let r = -rings; r <= rings; r++) {
      if (Math.abs(q + r) > rings) continue;
      points.push([(q + r / 2) / rings, (Math.sqrt(3) * r) / (2 * rings)]);
    }
  }
  return points;
}

const seed = hexLattice(1);
const flower = hexLattice(2);
const metatron: Point[] = [[0, 0]];
for (const radius of [0.5, 1]) {
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i;
    metatron.push([radius * Math.cos(angle), radius * Math.sin(angle)]);
  }
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const percent = (decimal: number) => (decimal * 100).toFixed(3) + '%';
const unavailable = (detail: string): HedgeReading => ({ value: 'Unavailable', detail, signal: null });
function reading(value: string, detail: string, signal: number): HedgeReading {
  if (!Number.isFinite(signal)) return unavailable('This calculation exceeds the supported numeric range.');
  return { value, detail, signal: Math.min(1_000_000, Math.round(Math.abs(signal))) };
}
function goldenSection({ market }: HedgeContext): HedgeReading {
  const { btcVariance, ethVariance, covariance } = market.statistics;
  const longer = 1 / goldenRatio;
  const shorter = 1 - longer;
  const vol = (a: number, b: number) => Math.sqrt(Math.max(0, a * a * btcVariance + 2 * a * b * covariance + b * b * ethVariance));
  const volatility = vol(longer, shorter);
  const reversed = vol(shorter, longer);
  return reading(percent(volatility), 'Hourly volatility at 61.8% BTC and 38.2% ETH. Reversing the weights gives ' +
    percent(reversed) + ' over the same observed returns.', volatility * 10_000);
}
function fibonacci({ market }: HedgeContext): HedgeReading {
  const bars = market.bars;
  const end = bars[bars.length - 1];
  let worst = Infinity;
  let worstSpan = 0;
  let count = 0;
  for (let span = 1, next = 2; span < bars.length; [span, next] = [next, span + next]) {
    const start = bars[bars.length - 1 - span];
    const change = ((end.btc.close / start.btc.close - 1) + (end.eth.close / start.eth.close - 1)) / 2;
    if (change < worst) { worst = change; worstSpan = span; }
    count++;
  }
  if (!count) return unavailable('At least two aligned hourly closes are required.');
  return reading(percent(worst), 'Lowest observed equal-weight buy-and-hold return across ' + count +
    ' trailing Fibonacci windows. The lowest was the ' + worstSpan + '-hour window.', worst * 10_000);
}
function vesica({ market }: HedgeContext): HedgeReading {
  let both = 0;
  let either = 0;
  for (const { btc, eth } of market.returns) {
    if (btc < 0 || eth < 0) either++;
    if (btc < 0 && eth < 0) both++;
  }
  if (!either) return unavailable('Neither asset fell over any observed hour. Loss overlap has a zero denominator.');
  return reading(percent(both / either), both + ' hours with losses in both assets, out of ' + either +
    ' hours with a loss in either asset. The overlap is an observed proportion.', both / either * 10_000);
}

// The shared desk model validates the scenario and estimates the one-off conversion cost.
// Stress each marked asset independently after moving the same fraction of free exposure to cash.
function stressSurface(ctx: HedgeContext) {
  const { market, portfolio, scenario } = ctx;
  const modeled = runHedgeScenario(portfolio, scenario);
  if (!modeled.ok) return null;
  const retained = (asset: string) => {
    const row = portfolio.positions.find(p => p.asset === asset);
    if (row?.valueUsd == null || row.freeValueUsd == null) return NaN;
    return row.valueUsd - row.freeValueUsd * (modeled.reductionPct / 100);
  };
  const btc = retained('BTC');
  const eth = retained('ETH');
  const btcVol = Math.sqrt(market.statistics.btcVariance);
  const ethVol = Math.sqrt(market.statistics.ethVariance);
  const common = Math.abs(modeled.shockPct) / 100;
  if (![btc, eth, btcVol, ethVol, common].every(Number.isFinite)) return null;
  return (x: number, y: number, z = 0) => btc * Math.max(-1, x * btcVol + z * common) +
    eth * Math.max(-1, y * ethVol + z * common) - modeled.conversionCostUsd;
}
function planar(ctx: HedgeContext, mode: 'seed' | 'flower' | 'metatron'): HedgeReading {
  const surface = stressSurface(ctx);
  if (!surface) return unavailable('Valid stress settings and marked BTC and ETH positions are required.');
  const points = mode === 'seed' ? seed : mode === 'flower' ? flower : metatron;
  const outcomes = points.map(([x, y]) => surface(x, y));
  const worst = Math.min(...outcomes);
  const best = Math.max(...outcomes);
  const axes = ' Axes scale BTC and ETH shocks by their observed hourly volatility, after the selected cash reduction and fee.';
  if (mode === 'seed') {
    return reading(usd.format(worst), 'Lowest modeled P&L across the center and six neighboring points. The best is ' +
      usd.format(best) + '.' + axes, worst * 100);
  }
  if (mode === 'flower') {
    const rms = Math.sqrt(outcomes.reduce((sum, pnl) => sum + pnl * pnl, 0) / outcomes.length);
    return reading(usd.format(rms), 'Root-mean-square modeled P&L across 19 equally weighted lattice points. The range is ' +
      usd.format(worst) + ' to ' + usd.format(best) + '.' + axes, rms * 100);
  }
  let sum = 0;
  let pairs = 0;
  for (let i = 0; i < outcomes.length; i++) {
    for (let j = i + 1; j < outcomes.length; j++) {
      sum += Math.abs(outcomes[i] - outcomes[j]);
      pairs++;
    }
  }
  const meanGap = sum / pairs;
  return reading(usd.format(meanGap), 'Mean absolute difference in modeled P&L across all 78 pairs of the 13 centers.' +
    axes, meanGap * 100);
}
function sriYantra(ctx: HedgeContext): HedgeReading {
  const surface = stressSurface(ctx);
  if (!surface) return unavailable('Valid stress settings and marked BTC and ETH positions are required.');
  const up = [1, 2, 3, 4].map(step => surface(0, 0, step / 4));
  const down = [1, 2, 3, 4, 5].map(step => surface(0, 0, -step / 5));
  const average = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;
  const downside = average(down);
  return reading(usd.format(downside), 'Mean modeled P&L over five evenly spaced downside shocks. Four evenly spaced upside shocks average ' +
    usd.format(average(up)) + '. Both ladders reach the entered shock magnitude of ' + Math.abs(ctx.scenario.shockPct) +
    '% and include the modeled conversion fee.', downside * 100);
}
function solidStress(ctx: HedgeContext, vertices: readonly Vertex[]): HedgeReading {
  const surface = stressSurface(ctx);
  if (!surface) return unavailable('Valid stress settings and marked BTC and ETH positions are required.');
  const outcomes = vertices.map(([x, y, z]) => {
    const norm = Math.hypot(x, y, z);
    return surface(x / norm, y / norm, z / norm);
  });
  const worst = Math.min(...outcomes);
  const best = Math.max(...outcomes);
  return reading(usd.format(worst), 'Lowest modeled P&L over ' + vertices.length + ' unit-radius vertices. The best is ' + usd.format(best) +
    '. Axes are BTC hourly volatility, ETH hourly volatility, and a shared move of up to ' + Math.abs(ctx.scenario.shockPct) +
    '%. Cash reduction and fees use the desk settings. Asset declines stop at 100%.', worst * 100);
}

export const geometryPowers: readonly HedgePower[] = [
  { id: 'geometry-golden-section', name: 'Golden section', basis: 'The longer section is 1/φ of the whole.',
    hedgeTerm: 'Two-asset weighted volatility', arena: 'adapt', source: mathWorld + 'GoldenRatio.html', evaluate: goldenSection },
  { id: 'geometry-fibonacci', name: 'Fibonacci sequence', basis: 'Each term is the sum of the previous two.',
    hedgeTerm: 'Trailing return comparison', arena: 'trace', source: mathWorld + 'FibonacciNumber.html', evaluate: fibonacci },
  { id: 'geometry-vesica', name: 'Vesica piscis', basis: 'Two equal disks overlap when their centers are one radius apart.',
    hedgeTerm: 'Joint downside overlap', arena: 'link', source: mathWorld + 'VesicaPiscis.html', evaluate: vesica },
  { id: 'geometry-seed', name: 'Seed of Life', basis: 'Six circles surround a central circle on a triangular lattice.',
    hedgeTerm: 'Seven-point downside stress', arena: 'shield', source: mathWorld + 'SeedofLife.html', evaluate: ctx => planar(ctx, 'seed') },
  { id: 'geometry-flower', name: 'Flower of Life', basis: 'Nineteen circle centers form two rings around a center on a triangular lattice.',
    hedgeTerm: 'Nineteen-point stress magnitude', arena: 'focus', source: mathWorld + 'FlowerofLife.html', evaluate: ctx => planar(ctx, 'flower') },
  { id: 'geometry-metatron', name: 'Metatron’s cube', basis: 'Every pair of thirteen centers is connected, giving 78 segments.',
    hedgeTerm: 'Pairwise scenario dispersion', arena: 'route', source: mathWorld + 'MetatronsCube.html', evaluate: ctx => planar(ctx, 'metatron') },
  { id: 'geometry-sri-yantra', name: 'Sri Yantra', basis: 'Its central figure interweaves four upward and five downward primary triangles.',
    hedgeTerm: 'Asymmetric stress ladder', arena: 'sense', source: 'https://insa.nic.in/writereaddata/UpLoadedFiles/IJHS/Vol42_2_4_RCGupta.pdf',
    evaluate: sriYantra },
  ...solids.map(({ name, vertices }, index): HedgePower => ({
    id: 'geometry-' + name.toLowerCase(), name, basis: name + ' has ' + vertices.length + ' equally distant vertices from its center.',
    hedgeTerm: vertices.length + '-direction stress envelope', arena: (['charge', 'focus', 'shield', 'adapt', 'route'] as const)[index],
    source: mathWorld + 'PlatonicSolid.html', evaluate: ctx => solidStress(ctx, vertices),
  })),
];
