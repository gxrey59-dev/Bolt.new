import { runHedgeScenario } from '../hedge/model.ts';
import type { HedgeReturn } from './market.ts';
import type { HedgeContext, HedgePower, HedgeReading } from './types.ts';

const unbreakable = 'https://en.wikipedia.org/wiki/Unbreakable_(film)#Plot';
const sequel = 'https://en.wikipedia.org/wiki/Glass_(2019_film)#Plot';
const gallery = 'https://research.usc.edu.au/esploro/outputs/journalArticle/Comic-Book-Mythology-Shyamalans-Unbreakable-and/99451203102621';
const studio = 'https://www.universalpicturesathome.com/press-release/glass-press-release';

export const glassScope = 'Elijah Price, also called Mr. Glass, is the comic-art dealer and theorist in Unbreakable and the strategist in Glass. Split refers back to Mr. Glass. His distinctive ability is his intellect. The films also portray his life with osteogenesis imperfecta. These readings adapt his reasoning, gallery work, planning and evidence handoff to the public BTC/USD and ETH/USD record. The $100 reference portfolio and $5 loss budget are Bolt model assumptions.';

const percent = (ratio: number) => (100 * ratio).toFixed(2) + '%';
const usd = (value: number) => (Number(value.toFixed(2)) || 0).toFixed(2) + ' USD';
const unavailable = (detail: string): HedgeReading => ({ value: 'Unavailable', detail, signal: null });
function reading(value: string, detail: string, magnitude: number): HedgeReading {
  if (!Number.isFinite(magnitude)) return unavailable('The result exceeds the supported numeric range.');
  return { value, detail, signal: Math.min(1_000_000, Math.round(Math.abs(magnitude))) };
}

function directions(rows: readonly HedgeReturn[]) {
  let same = 0, opposite = 0;
  for (const { btc, eth } of rows) {
    if (btc === 0 || eth === 0) continue;
    if (Math.sign(btc) === Math.sign(eth)) same++;
    else opposite++;
  }
  return { same, opposite, flat: rows.length - same - opposite };
}

function counterpart({ market }: HedgeContext): HedgeReading {
  const { same, opposite, flat } = directions(market.returns);
  if (!(same + opposite)) return unavailable('Every pair has at least one unchanged price. There is no directional comparison.');
  const share = opposite / (same + opposite);
  return reading(percent(share), opposite + ' opposite-direction hours support the idea that these assets offset each other. ' +
    same + ' same-direction hours contradict it. Excluded ' + flat + ' hours with at least one unchanged price.', share * 10_000);
}

function galleryIndex({ market }: HedgeContext): HedgeReading {
  const rows = market.returns;
  const up = rows.filter(r => r.btc > 0 && r.eth > 0).length;
  const down = rows.filter(r => r.btc < 0 && r.eth < 0).length;
  const { opposite, flat } = directions(rows);
  return reading(down + ' joint declines', 'The collection contains ' + rows.length + ' paired hours: ' + up +
    ' both up, ' + down + ' both down, ' + opposite + ' opposite, and ' + flat + ' with an unchanged price.', down);
}

function panelSequence({ market }: HedgeContext): HedgeReading {
  const bars = market.bars;
  const first = bars[0];
  let previous = 100, distance = 0;
  for (const bar of bars.slice(1)) {
    const next = 50 * (bar.btc.close / first.btc.close) + 50 * (bar.eth.close / first.eth.close);
    distance += Math.abs(next - previous);
    previous = next;
  }
  if (distance === 0) return unavailable('All portfolio closes have the same value. A path-efficiency ratio needs movement.');
  const efficiency = Math.abs(previous - 100) / distance;
  return reading(percent(efficiency), 'An initially equal-weight $100 basket moved ' + usd(Math.abs(previous - 100)) +
    ' from its opening value. Its absolute hour-to-hour changes totaled ' + usd(distance) + '. Units were held throughout.',
  efficiency * 10_000);
}

function heldOut({ market }: HedgeContext): HedgeReading {
  const rows = market.returns;
  if (rows.length <= 24) return unavailable('The test requires a training window followed by 24 held-out hours.');
  const training = directions(rows.slice(0, -24));
  if (training.same === training.opposite) return unavailable('The earlier sample has no majority direction relationship.');
  const consistent = training.same > training.opposite;
  const test = directions(rows.slice(-24));
  const eligible = test.same + test.opposite;
  if (eligible === 0) return unavailable('The 24 held-out hours contain no pair in which both prices moved.');
  const agreements = consistent ? test.same : test.opposite;
  const share = agreements / eligible;
  return reading(percent(share), 'The first ' + (rows.length - 24) + ' hours favored ' +
    (consistent ? 'matching' : 'opposing') + ' directions. The last 24 were set aside: ' + agreements + ' matched out of ' +
    eligible + ' eligible hours, with ' + test.flat + ' flat pairs omitted.', share * 10_000);
}

function lastException({ market }: HedgeContext): HedgeReading {
  const rows = market.returns;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i].btc < 0 && rows[i].eth < 0) {
      const elapsed = rows.length - 1 - i;
      return reading(elapsed + (elapsed === 1 ? ' hour' : ' hours'), 'The most recent hour with losses in both assets closed at ' +
        new Date(rows[i].closeTime).toISOString() + '. BTC returned ' + percent(rows[i].btc) + ' and ETH ' + percent(rows[i].eth) + '.', elapsed);
    }
  }
  return reading('At least ' + rows.length + ' hours', 'The full observation window contains no joint decline. Earlier hours are outside this record.', rows.length);
}

function worstHour(rows: readonly HedgeReturn[]) {
  return Math.min(...rows.map(({ btc, eth }) => (btc + eth) / 2));
}

function plans(ctx: HedgeContext): HedgeReading {
  const worst = worstHour(ctx.market.returns);
  const reductions = [0, ctx.scenario.reductionPct / 2, ctx.scenario.reductionPct];
  const outcomes = reductions.map(reductionPct => {
    const result = runHedgeScenario(ctx.portfolio, { reductionPct, costBps: ctx.scenario.costBps, shockPct: 0 });
    return result.ok ? result.remainingExposureUsd * worst - result.conversionCostUsd : NaN;
  });
  const spread = Math.max(...outcomes) - Math.min(...outcomes);
  const detail = reductions.map((reduction, i) => reduction + '% to cash → ' + usd(outcomes[i])).join(' · ');
  return reading(usd(spread), 'Difference between the highest and lowest modeled P&L if the worst observed basket hour (' +
    percent(worst) + ') recurs. ' + detail + '. Each alternative includes its one-time conversion cost.', spread * 100);
}

function riskBudget(ctx: HedgeContext): HedgeReading {
  const scenario = runHedgeScenario(ctx.portfolio, ctx.scenario);
  if (!scenario.ok) return unavailable(scenario.reason);
  const observed = Math.min(0, worstHour(ctx.market.returns));
  const realizedLossScenario = Math.max(0, -observed * scenario.remainingExposureUsd + scenario.conversionCostUsd);
  const enteredLossScenario = Math.max(0, -scenario.proposalPnlUsd);
  const loss = Math.max(realizedLossScenario, enteredLossScenario);
  const remaining = 5 - loss;
  return reading(usd(remaining), 'Headroom against a $5 model loss budget. Repeating the worst observed adverse hour gives a loss of ' +
    usd(realizedLossScenario) + '. The entered shock gives ' + usd(enteredLossScenario) +
    '. The larger loss consumes the budget. A negative result is a shortfall.', remaining * 100);
}

function evidenceHandoff({ market }: HedgeContext): HedgeReading {
  const latest = market.bars[market.bars.length - 1];
  const prior = market.bars[market.bars.length - 2];
  const btc = latest.btc.close / prior.btc.close - 1;
  const eth = latest.eth.close / prior.eth.close - 1;
  const spread = (btc - eth) * 100;
  const precise = (value: number) => String(value);
  return reading(spread.toFixed(3) + ' pp', 'BTC return minus ETH return at ' + market.observedAt +
    '. To reproduce the result, compare consecutive USD closes. BTC ' + precise(prior.btc.close) + ' → ' + precise(latest.btc.close) +
    ', ETH ' + precise(prior.eth.close) + ' → ' + precise(latest.eth.close) + '. Both series come from Binance.US.', spread * 100);
}

function attribution({ market }: HedgeContext): HedgeReading {
  const pair = market.returns[market.returns.length - 1];
  const btc = 50 * pair.btc, eth = 50 * pair.eth;
  return reading(usd(btc + eth), 'A reviewer can reconstruct the latest $100 basket P&L from its two contributions: BTC ' +
    usd(btc) + ' and ETH ' + usd(eth) + '. Each sleeve started the hour at $50. Displayed amounts are rounded individually.', (btc + eth) * 100);
}

function contingency({ market, scenario, portfolio }: HedgeContext): HedgeReading {
  const modeled = runHedgeScenario(portfolio, scenario);
  if (!modeled.ok) return unavailable(modeled.reason);
  const last = market.returns[market.returns.length - 1];
  const retained = modeled.remainingExposureUsd / 2;
  const shock = scenario.shockPct / 100;
  const btcCase = retained * (shock + last.eth) - modeled.conversionCostUsd;
  const ethCase = retained * (last.btc + shock) - modeled.conversionCostUsd;
  const lesser = Math.min(btcCase, ethCase);
  return reading(usd(lesser), 'Lower P&L across two fallback scenarios. Applying the entered shock to BTC gives ' +
    usd(btcCase) + '. Applying it to ETH gives ' + usd(ethCase) +
    '. In each case the other asset repeats its last observed hourly return, after the chosen cash reduction and fee.', lesser * 100);
}

function recall({ market }: HedgeContext): HedgeReading {
  const series = market.returns.map(row => (row.btc + row.eth) / 2);
  const latest = series[series.length - 1];
  const history = series.slice(0, -1);
  const lower = history.filter(value => value < latest).length;
  const tied = history.filter(value => value === latest).length;
  const rank = (lower + tied / 2) / history.length;
  return reading(percent(rank), 'Percentile rank of the latest basket hour among the preceding ' + history.length +
    ' observations. ' + lower + ' were lower and ' + tied + ' tied. Ties receive half weight.', rank * 10_000);
}

function reconstruction({ market }: HedgeContext): HedgeReading {
  const first = market.bars[0], last = market.bars[market.bars.length - 1];
  const drift = (asset: 'btc' | 'eth') => {
    const rebuilt = market.returns.reduce((value, row) => value * (1 + row[asset]), first[asset].close);
    return 10_000 * Math.abs(rebuilt / last[asset].close - 1);
  };
  const btc = drift('btc'), eth = drift('eth'), largest = Math.max(btc, eth);
  return reading(largest.toFixed(6) + ' bps', 'Rebuilt each final close from its opening close and the chain of hourly returns. ' +
    'Rounding residuals: BTC ' + btc.toFixed(6) + ' bps, ETH ' + eth.toFixed(6) +
    ' bps. This checks internal arithmetic within a single public source.', largest * 100);
}

export const glassPowers: readonly HedgePower[] = [
  { id: 'glass-counterpart', name: 'The counterpart theory', basis: 'Elijah proposes that the opposite of his physical experience might exist and asks David to examine the idea.',
    hedgeTerm: 'Opposite-direction frequency', source: unbreakable, arena: 'focus', evaluate: counterpart },
  { id: 'glass-gallery', name: 'Limited Edition gallery', basis: 'Elijah curates original comic art in his Philadelphia gallery, Limited Edition.',
    hedgeTerm: 'Market regime catalogue', source: gallery, arena: 'trace', evaluate: galleryIndex },
  { id: 'glass-panels', name: 'Comic-panel reading', basis: 'His knowledge of visual storytelling lets him interpret how one image relates to the larger story.',
    hedgeTerm: 'Portfolio path efficiency', source: gallery, arena: 'route', evaluate: panelSequence },
  { id: 'glass-hypothesis', name: 'Test the theory', basis: 'Elijah reads comics as evidence for a theory about extraordinary people. Here a separate sample challenges the first impression.',
    hedgeTerm: 'Held-out hypothesis check', source: unbreakable, arena: 'adapt', evaluate: heldOut },
  { id: 'glass-question', name: 'The mentor’s question', basis: 'Elijah asks David to recall the last time he was sick. A precise question sends David back to his own history.',
    hedgeTerm: 'Time since the last joint loss', source: unbreakable, arena: 'sense', evaluate: lastException },
  { id: 'glass-plans', name: 'Strategic planning', basis: 'Glass presents Elijah as a long-range planner who sees how several people and events fit together.',
    hedgeTerm: 'Three-plan downside comparison', source: studio, arena: 'focus', evaluate: plans },
  { id: 'glass-contingency', name: 'Contingency planning', basis: 'Elijah makes provision for more than one possible outcome in Glass.',
    hedgeTerm: 'Single-asset shock comparison', source: sequel, arena: 'phase', evaluate: contingency },
  { id: 'glass-risk-budget', name: 'A margin for error', basis: 'The film portrays Elijah living with fragile bones. Bolt’s loss budget is a separate analogy for respecting a limit.',
    hedgeTerm: 'Stress-budget headroom', source: unbreakable, arena: 'shield', evaluate: riskBudget },
  { id: 'glass-attribution', name: 'Explain the evidence', basis: 'At his gallery, Elijah talks a visitor through the meaning of a comic illustration. Each piece contributes to the reading.',
    hedgeTerm: 'Two-asset P&L attribution', source: gallery, arena: 'link', evaluate: attribution },
  { id: 'glass-recall', name: 'Encyclopedic recall', basis: 'The character wiki describes Elijah retaining and retrieving an extensive mental catalogue of comic history.',
    hedgeTerm: 'Historical return rank', source: 'https://unbreakablemovie.fandom.com/wiki/Mr._Glass#Powers_and_Abilities', arena: 'sense', evaluate: recall },
  { id: 'glass-reconstruction', name: 'Reconstruct the record', basis: 'Glass makes the recovery and interpretation of a technical record central to Elijah’s final evidence handoff.',
    hedgeTerm: 'Return-chain reconciliation', source: sequel, arena: 'restore', evaluate: reconstruction },
  { id: 'glass-handoff', name: 'The evidence handoff', basis: 'In Glass, Mrs. Price, Joseph and Casey receive the record and decide to share it.',
    hedgeTerm: 'Reproducible paired-close record', source: sequel, arena: 'trace', evaluate: evidenceHandoff },
];
