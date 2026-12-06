import type { PowerId } from '../xmen/types.ts';
import type { HedgeContext, HedgePower, HedgeReading } from './types.ts';

type Asset = 'btc' | 'eth';
type Unit = '%' | ' pp' | ' bps' | ' hours' | ' USD' | '×' | ' BTC' | ' ETH' | '';
const wiki = 'https://dannyphantom.fandom.com/wiki/';
const character = 'Danny_Phantom_(character)#Powers_and_Abilities';
export const phantomScope = 'Danny Fenton in the aired Nickelodeon series. Named techniques and ghost physiology use the Danny Phantom Wiki inventory. Animation variants appear with their parent technique. Temporary, device-assisted and speculative entries are labeled. The final four entries are reference extensions for unshown or uncertain ideas. The Void and its Ecto-Vision belong to an unproduced idea. Clone size change and the alternate future fusion have separate labels. Clockwork controls time, Wulf opens portals and Nocturn controls dreams. The Thermos, Gauntlet and Time Medallion are equipment.';

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const move = (start: number, end: number) => end / start - 1;
const last = (values: readonly number[]) => values[values.length - 1];
const percentage = (fraction: number) => fraction * 100;
function median(values: readonly number[]) {
  const ordered = [...values].sort((a, b) => a - b);
  const midpoint = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[midpoint] : (ordered[midpoint - 1] + ordered[midpoint]) / 2;
}
function longestRun(values: readonly number[], matches: (value: number) => boolean) {
  let length = 0;
  let longest = 0;
  for (const value of values) {
    length = matches(value) ? length + 1 : 0;
    longest = Math.max(longest, length);
  }
  return longest;
}
function path(ctx: HedgeContext, asset: Asset) {
  const bars = ctx.market.bars.map(point => point[asset]);
  const prices = bars.map(bar => bar.close);
  const returns = ctx.market.returns.map(point => point[asset]);
  let peak = prices[0];
  let maximumDrawdown = 0;
  let recoveries = 0;
  let underwater = false;
  const drawdowns = prices.map(price => {
    peak = Math.max(peak, price);
    const depth = move(peak, price);
    if (depth === 0 && underwater) recoveries++;
    underwater = depth < 0;
    maximumDrawdown = Math.min(maximumDrawdown, depth);
    return depth;
  });
  return { bars, prices, returns, drawdowns, maximumDrawdown, recoveries, peak, first: prices[0], latest: last(prices) };
}
function inputs(ctx: HedgeContext) {
  const btc = path(ctx, 'btc');
  const eth = path(ctx, 'eth');
  // Historical buy-and-hold replay starts with $50 at each first close and assumes zero fees.
  const held = btc.prices.map((price, i) => 50 * (price / btc.first) + 50 * (eth.prices[i] / eth.first));
  return { btc, eth, held, pairs: ctx.market.returns, stats: ctx.market.statistics };
}
type Inputs = ReturnType<typeof inputs>;
type Measure = (inputs: Inputs, context: HedgeContext) => number | null;
const blocked: HedgeReading = { value: 'Unavailable', detail: 'This measure needs a defined denominator and a verified pair of hourly price histories.', signal: null };
const formatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });
const quantityFormat = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 7 });
function power(id: string, name: string, basis: string, hedgeTerm: string, page: string, arena: PowerId,
  detail: string, unit: Unit, measure: Measure): HedgePower {
  return { id: `phantom-${id}`, name, basis, hedgeTerm, source: wiki + page, arena,
    evaluate(context) {
      if (context.market.bars.length < 2 || context.market.returns.length !== context.market.bars.length - 1) return blocked;
      const value = measure(inputs(context), context);
      if (value === null || !Number.isFinite(value)) return blocked;
      const quantity = unit === ' BTC' || unit === ' ETH';
      const scale = quantity ? 1e6 : unit === ' hours' || unit === '' ? 1 : 100;
      const signal = Math.min(1_000_000, Math.round(Math.abs(value) * scale));
      return { value: (quantity ? quantityFormat : formatter).format(value || 0) + unit, detail, signal };
    },
  };
}

export const phantomPowers: readonly HedgePower[] = [
  power('going-ghost', 'Going Ghost', 'Core · Danny changes between human and ghost forms.', 'Cash-sleeve switch', 'Going_Ghost', 'phase',
    'Difference in $100 reference P&L if the latest paired hourly move repeats after the selected switch to cash. Includes the one-time conversion cost.', ' USD',
    ({ pairs }, ctx) => { const row = pairs[pairs.length - 1];
      return -ctx.scenario.reductionPct * ((row.btc + row.eth) / 2 + (ctx.scenario.costBps ?? 0) / 10_000); }),
  power('partial', 'Partial transformation', 'Core variant · Danny can phase a single body part or show his ghost eyes.', 'Single-sleeve switch', character, 'phase',
    'BTC units left when the selected reduction applies only to the $50 BTC sleeve at its latest verified close. The ETH sleeve stays fully exposed.', ' BTC',
    ({ btc }, ctx) => 50 * (1 - ctx.scenario.reductionPct / 100) / btc.latest),
  power('transformation-shock', 'Transformation shock', 'Learned variant · A ring-shaped pulse can break a ghost’s hold.', 'Shock break-even cost', character, 'shield',
    'Maximum one-time cost per converted dollar covered by a repeat of the latest 50/50 basket loss. An upward or flat hour supplies zero avoided loss.', ' bps',
    ({ pairs }) => { const row = pairs[pairs.length - 1]; return 10_000 * Math.max(0, -(row.btc + row.eth) / 2); }),
  power('phase', 'Intangibility', 'Core · Danny phases himself and can extend the effect through touch.', 'Exposure passed through', 'Intangibility', 'phase',
    'USD loss avoided by the chosen cash reduction if both sleeves repeat their worst observed simultaneous 50/50 hourly return. Excludes fees.', ' USD',
    ({ pairs }, ctx) => -ctx.scenario.reductionPct * Math.min(0, ...pairs.map(r => (r.btc + r.eth) / 2))),
  power('invisibility', 'Invisibility', 'Core · Danny can also conceal a touched person or object.', 'Hidden downside', 'Invisibility', 'trace',
    'Largest BTC intrabar decline from that hour’s open to its low. A closing-price-only summary can conceal it.', '%',
    ({ btc }) => percentage(Math.min(...btc.bars.map(bar => move(bar.open, bar.low))))),
  power('flight', 'Flight and ghost tail', 'Core · Danny flies, often with his legs tapering into a spectral tail.', 'Window climb', 'Flight', 'route',
    'BTC close-to-close change across the full observed window.', '%', ({ btc }) => percentage(move(btc.first, btc.latest))),
  power('wall-walk', 'Wall walking', 'Flight variant · Vertical surfaces become traversable.', 'Steepest hourly climb', character, 'route',
    'Largest positive BTC hourly close-to-close return. A zero means there were no advancing hours.', '%',
    ({ btc }) => percentage(Math.max(0, ...btc.returns))),
  power('back-slide', 'Back slide', 'Learned movement · Danny glides along a surface in Lucky in Love.', 'Consecutive sliding hours', character, 'trace',
    'Longest uninterrupted run of negative BTC hourly returns.', ' hours', ({ btc }) => longestRun(btc.returns, value => value < 0)),
  power('ray', 'Ghost ray', 'Learned · Ecto-energy takes beam, burst and projectile forms.', 'Single-asset shock', 'Ghost_Ray', 'focus',
    'Dollar change per BTC if only BTC receives the selected price shock at its latest close.', ' USD',
    ({ btc }, ctx) => btc.latest * ctx.scenario.shockPct / 100),
  power('repulsion', 'Repulsion field', 'Energy technique · Danny sends a pulse out in all directions.', 'Joint shock breadth', 'Ghost_Ray', 'shield',
    'Share of hourly pairs in which both closes moved down. An unchanged asset does not count as a joint decline.', '%',
    ({ pairs }) => percentage(pairs.filter(row => row.btc < 0 && row.eth < 0).length / pairs.length)),
  power('strike', 'Energy strike', 'Learned · Ecto-energy augments a close-range strike.', 'Largest combined impulse', 'Energy_Strike', 'charge',
    'Largest absolute one-hour move for a basket starting each hour 50% BTC and 50% ETH.', '%',
    ({ pairs }) => percentage(Math.max(...pairs.map(row => Math.abs((row.btc + row.eth) / 2))))),
  power('constructs', 'Ecto-energy constructs', 'Learned · Danny shapes energy into rings, discs, waves and spheres.', 'Observed BTC price corridor', 'Ecto-Energy_Constructs', 'route',
    'Width of the BTC high-to-low corridor across all observed hourly bars, in dollars per BTC.', ' USD',
    ({ btc }) => Math.max(...btc.bars.map(b => b.high)) - Math.min(...btc.bars.map(b => b.low))),
  power('shield', 'Ghost shield', 'Learned · A shield can deflect or reflect incoming energy.', 'Cash-buffer coverage', 'Ghost_Shields', 'shield',
    'Scenario cash proceeds after conversion cost divided by the residual loss if the worst observed 50/50 hour repeats. Undefined without a residual loss.', '×',
    ({ pairs }, ctx) => { const { reductionPct: reduced, costBps = 0 } = ctx.scenario;
      const loss = -(100 - reduced) * Math.min(0, ...pairs.map(r => (r.btc + r.eth) / 2));
      return loss > 0 ? reduced * (1 - costBps / 10_000) / loss : null; }),
  power('absorb-power', 'Power absorption', 'Temporary · Danny acquires Vortex’s weather ability through a shield in Torrent of Terror.', 'BTC sensitivity to ETH', 'Power_Absorption', 'link',
    'Sample covariance of hourly BTC and ETH returns divided by ETH variance. Undefined when ETH has zero variance.', '×',
    ({ stats }) => stats.btcBetaToEth),
  power('absorb-energy', 'Energy absorption', 'Learned · Danny takes in ghost energy and can redirect it.', 'Offset by the rising leg', 'Energy_Absorption', 'link',
    'Total gains offsetting losses in opposite-sign hours, in dollars per repeated $100 50/50 hourly basket. Each offset is capped at the smaller leg magnitude.', ' USD',
    ({ pairs }) => pairs.reduce((total, row) => total + (row.btc * row.eth < 0 ? 50 * Math.min(Math.abs(row.btc), Math.abs(row.eth)) : 0), 0)),
  power('augment', 'Power augmentation', 'Energy technique · Danny can briefly intensify his own abilities.', 'Volume expansion', 'Power_Augmentation', 'charge',
    'Latest hourly BTC base-asset volume divided by median BTC volume over the preceding bars.', '×',
    ({ btc }) => { const typical = median(btc.bars.slice(0, -1).map(b => b.volume)); return typical > 0 ? btc.bars[btc.bars.length - 1].volume / typical : null; }),
  power('stinger', 'Ghost stinger', 'Learned · Danny directs electricity in Public Enemies and Flirting with Disaster.', 'Latest return jolt', 'Ghost_Stinger', 'sense',
    'Difference in percentage points between the latest BTC hourly return and the preceding hourly return.', ' pp',
    ({ btc }) => btc.returns.length < 2 ? null : percentage(last(btc.returns) - btc.returns[btc.returns.length - 2])),
  power('light', 'Photokinesis', 'Learned · Danny lights dark surroundings and can emit a flash.', 'Close within the range', 'Photokinesis', 'sense',
    'Position of the latest ETH close between its hourly low (0%) and high (100%). A flat bar has no range.', '%',
    ({ eth }) => { const bar = eth.bars[eth.bars.length - 1]; return bar.high > bar.low ? percentage((bar.close - bar.low) / (bar.high - bar.low)) : null; }),
  power('fire', 'Pyrokinesis', 'Limited · The wiki groups Danny’s heat-producing ghost-ray feats under fire control.', 'Upside heat', character, 'charge',
    'Root mean square of positive BTC hourly returns, including zero contribution from declines.', '%',
    ({ btc }) => percentage(Math.sqrt(mean(btc.returns.map(value => Math.max(0, value) ** 2))))),
  power('wail', 'Ghostly wail', 'Learned · The Ultimate Enemy introduces Danny’s exhausting sonic attack.', 'Worst joint hour', 'Ghostly_Wail', 'shield',
    'Lowest observed hourly return of a 50/50 BTC–ETH basket. Both asset moves come from the same hour.', '%',
    ({ pairs }) => percentage(Math.min(...pairs.map(row => (row.btc + row.eth) / 2)))),
  power('ice', 'Cryokinesis', 'Learned · Frostbite helps Danny control his ice abilities in Urban Jungle.', 'Frozen-price mark', 'Cryokinesis', 'trace',
    'BTC per-unit dollar change since the first verified close, kept fixed as a reference mark.', ' USD',
    ({ btc }) => btc.latest - btc.first),
  power('sense', 'Ghost sense', 'Core · A chill warns Danny that a ghost is close. It foreshadows his ice ability.', 'Return anomaly reading', 'Ghost_Sense', 'sense',
    'Latest BTC hourly return minus the mean of the preceding returns, in units of their sample standard deviation. At least two prior returns with positive variance are needed.', '×',
    ({ btc }) => { const prior = btc.returns.slice(0, -1); if (prior.length < 2) return null;
      const average = mean(prior); const deviation = Math.sqrt(prior.reduce((sum, v) => sum + (v - average) ** 2, 0) / (prior.length - 1));
      return deviation > 0 ? (last(btc.returns) - average) / deviation : null; }),
  power('snowball', 'Explosive snowball', 'Combined technique · An ice projectile carries an ecto-energy charge.', 'Compounded two-hour shock', 'Cryokinesis', 'charge',
    'Worst compounded BTC return across overlapping two-hour close-to-close windows.', '%',
    ({ btc }) => btc.prices.length < 3 ? null : percentage(Math.min(...btc.prices.slice(2).map((p, i) => move(btc.prices[i], p))))),
  power('telekinesis', 'Telekinesis', 'Limited · Danny moves an object from a distance in a rare on-screen example.', 'Reference sleeve transfer', 'Telekinesis', 'route',
    'Additional ETH units represented by moving the selected share of the $50 BTC sleeve to ETH at its latest mark, after the selected one-time conversion cost.', ' ETH',
    ({ eth }, ctx) => 50 * ctx.scenario.reductionPct / 100 * (1 - (ctx.scenario.costBps ?? 0) / 10_000) / eth.latest),
  power('restoration', 'Restoration', 'Story-bound · Danny repairs gifts under Ghost Writer’s influence in The Fright Before Christmas.', 'Recovery to window peak', character, 'restore',
    'Gain the latest BTC close would need to reach the highest observed BTC close.', '%',
    ({ btc }) => percentage(move(btc.latest, btc.peak))),
  power('weather', 'Weather control', 'Temporary · Vortex’s power responds to Danny’s mood during Torrent of Terror.', 'Range-regime ratio', 'Power_Absorption', 'adapt',
    'Mean ETH high-low range relative to opening price in the second half of the window divided by its first-half mean. A flat first half has no ratio.', '×',
    ({ eth }) => { const widths = eth.bars.map(bar => (bar.high - bar.low) / bar.open); const middle = Math.floor(widths.length / 2);
      const early = mean(widths.slice(0, middle)); return early > 0 ? mean(widths.slice(middle)) / early : null; }),
  power('xray', 'Self X-ray glimpse', 'Limited · Memory Blank depicts Danny’s own skeleton during his return from the portal.', 'BTC candle body', character, 'sense',
    'Latest BTC open-to-close body as a share of that hour’s entire high-low range. A flat hour has no ratio.', '%',
    ({ btc }) => { const bar = btc.bars[btc.bars.length - 1]; return bar.high > bar.low ? percentage(Math.abs(bar.close - bar.open) / (bar.high - bar.low)) : null; }),
  power('overshadow', 'Overshadowing', 'Core · Danny learns to inhabit another person in Parental Bonding.', 'ETH-proxy residual', 'Overshadowing', 'link',
    'Latest BTC return minus its sample mean and the contribution of ETH’s deviation from its sample mean, using BTC-on-ETH beta fitted over the full observed window.', ' pp',
    ({ btc, eth, stats }) => stats.btcBetaToEth === null ? null : percentage(last(btc.returns) - mean(btc.returns) - stats.btcBetaToEth * (last(eth.returns) - mean(eth.returns)))),
  power('voice', 'Voice modulation', 'Limited overshadowing variant · The wiki notes ambiguity in the voice heard during possession.', 'Percentage-point spread', 'Overshadowing', 'link',
    'Latest BTC hourly return expressed relative to the simultaneous ETH return, in percentage points.', ' pp',
    ({ pairs }) => { const pair = pairs[pairs.length - 1]; return percentage(pair.btc - pair.eth); }),
  power('software', 'Software fusion', 'Device-assisted · The Fenton Helmet lets Danny inhabit a game avatar in Teacher of the Year.', 'Historical replay', character, 'adapt',
    'Closing dollar value of a $100 reference basket bought 50/50 at the first observed closes and held through the last closes, with no conversions or fees.', ' USD', ({ held }) => last(held)),
  power('exorcism', 'Exorcism', 'Learned · Danny separates a possessing ghost from a host.', 'ETH contribution removal', 'Overshadowing', 'phase',
    'Change in the latest hourly basket P&L if the $50 ETH sleeve alone had instead been cash at the hour’s start.', ' USD', ({ eth }) => -50 * last(eth.returns)),
  power('dream', 'Dream invasion', 'Learned · In Frightmare, Danny enters dreams by overshadowing sleeping people.', 'Historical stress replay', 'Dream_Invasion', 'trace',
    'Dollar value of today’s $100 50/50 reference after replaying the historical hour with the largest BTC loss. ETH takes the move observed in that same hour.', ' USD',
    ({ pairs }) => { const worst = pairs.reduce((a, b) => b.btc < a.btc ? b : a); return 100 + 50 * (worst.btc + worst.eth); }),
  power('fusion', 'Fusion', 'Conditional · Danny’s split halves involve the Ghost Catcher. The Danny–Vlad hybrid belongs to the alternate future.', 'Composite diversification', 'Fenton_Ghost_Catcher', 'link',
    'Weighted mean of the individual BTC and ETH hourly standard deviations minus the 50/50 hourly portfolio standard deviation, in percentage points.', ' pp',
    ({ stats }) => stats.btcVariance === null || stats.ethVariance === null || stats.equalWeightVolatility === null ? null :
      percentage((Math.sqrt(stats.btcVariance) + Math.sqrt(stats.ethVariance)) / 2 - stats.equalWeightVolatility)),
  power('grant', 'Power granting', 'Conditional · Valerie flies while overshadowed in Life Lessons. Dash’s example takes place in a dream.', 'Apply one asset’s move to its peer', 'Power_Granting', 'link',
    'Difference in last-hour reference P&L if ETH had shared BTC’s return instead of its own. Each starts with a $50 sleeve.', ' USD',
    ({ pairs }) => { const pair = pairs[pairs.length - 1]; return 50 * (pair.btc - pair.eth); }),
  power('duplicate', 'Duplication', 'Learned · After flawed attempts Danny produces unaided copies in Torrent of Terror.', 'Twin stress scenarios', 'Duplication', 'route',
    'Spread between opposite shocks of the chosen magnitude on the residual reference exposure, translated into ETH units at the latest mark. Equal fees cancel.', ' ETH',
    ({ eth }, ctx) => 2 * (100 - ctx.scenario.reductionPct) * Math.abs(ctx.scenario.shockPct) / 100 / eth.latest),
  power('body', 'Spectral body manipulation', 'Core · Danny can divide, contort and reshape his ghost form.', 'Body-to-wick split', 'Spectral_Body_Manipulation', 'phase',
    'Mean share of the ETH hourly high-low range occupied by upper and lower wicks. Flat candles are excluded.', '%',
    ({ eth }) => { const widths = eth.bars.filter(bar => bar.high > bar.low).map(bar => 1 - Math.abs(bar.close - bar.open) / (bar.high - bar.low));
      return widths.length ? percentage(mean(widths)) : null; }),
  power('elasticity', 'Elasticity and flexibility', 'Ghost physiology · Danny stretches and bends his form in Reality Trip.', 'ETH response to BTC', 'Spectral_Body_Manipulation', 'adapt',
    'Sample covariance of hourly returns divided by BTC variance, expressing ETH’s fitted response per unit BTC return.', '×', ({ stats }) => stats.ethBetaToBtc),
  power('strength', 'Enhanced strength', 'Ghost physiology · Danny can lift heavy objects.', 'Largest upward dollar move', 'Supernatural_Strength', 'charge',
    'Largest positive close-to-close BTC price change in dollars per BTC.', ' USD',
    ({ btc }) => Math.max(0, ...btc.prices.slice(1).map((price, i) => price - btc.prices[i]))),
  power('durability', 'Enhanced durability', 'Ghost physiology · Danny withstands impacts.', 'Maximum drawdown', 'Supernatural_Durability', 'shield',
    'Deepest percentage decline from a previous BTC closing peak to a later hourly close.', '%', ({ btc }) => percentage(btc.maximumDrawdown)),
  power('agility', 'Enhanced agility', 'Ghost physiology · Danny changes direction quickly.', 'Direction reversals', 'Supernatural_Agility', 'adapt',
    'Number of successive BTC hourly returns with opposite signs. Zero-return hours interrupt the comparison.', '',
    ({ btc }) => btc.returns.slice(1).filter((r, i) => r * btc.returns[i] < 0).length),
  power('speed', 'Enhanced speed', 'Ghost physiology · Flight speed is observed in Maternal Instinct.', 'BTC hourly move speed', 'Supernatural_Speed', 'route',
    'Mean absolute BTC hourly close-to-close return, in basis points.', ' bps', ({ btc }) => 10_000 * mean(btc.returns.map(Math.abs))),
  power('reflexes', 'Enhanced reflexes', 'Ghost physiology · Danny reacts quickly to moving objects.', 'Rebound frequency', 'Supernatural_Reflexes', 'sense',
    'Percentage of negative ETH hourly returns immediately followed by a positive return. The final observation has no successor.', '%',
    ({ eth }) => { const eligible = eth.returns.slice(0, -1).map((value, i) => ({ value, next: eth.returns[i + 1] })).filter(row => row.value < 0);
      return eligible.length ? percentage(eligible.filter(row => row.next > 0).length / eligible.length) : null; }),
  power('stamina', 'Enhanced stamina', 'Ghost physiology · Danny sustains prolonged exertion.', 'Positive streak', 'Supernatural_Stamina', 'charge',
    'Longest uninterrupted run of positive ETH hourly returns.', ' hours', ({ eth }) => longestRun(eth.returns, value => value > 0)),
  power('endurance', 'Enhanced endurance', 'Ghost physiology · Danny continues acting under strain.', 'Time under water', 'Supernatural_Endurance', 'shield',
    'Longest number of consecutive ETH hourly closes below their prior closing peak.', ' hours', ({ eth }) => longestRun(eth.drawdowns, depth => depth < 0)),
  power('equilibrium', 'Enhanced equilibrium', 'Ghost physiology · Danny can keep his balance in unusual positions.', 'Allocation drift', 'Supernatural_Equilibrium', 'focus',
    'BTC weight of a buy-and-hold 50/50 starting basket at the latest close, minus its initial 50% weight.', ' pp',
    ({ btc, held }) => percentage((50 * btc.latest / btc.first) / last(held)) - 50),
  power('heal', 'Accelerated healing', 'Ghost physiology · Danny recovers from injuries.', 'Completed drawdown recoveries', 'Accelerated_Healing_Factor', 'restore',
    'Number of BTC drawdown episodes that recover to their prior closing peak within the observed window.', '', ({ btc }) => btc.recoveries),
  power('reconstitute', 'Reconstitution', 'One-off · Danny reforms after Freakshow alters him in Reality Trip. The cause is ambiguous.', 'Rebalancing difference', 'Reconstitution', 'restore',
    'Rebuild equal BTC/ETH weights after each hourly close and compound the observed returns from $100. Report the dollar difference against holding the initial units through the same window, before fees.', ' USD',
    ({ pairs, held }) => pairs.reduce((balance, row) => balance * (1 + (row.btc + row.eth) / 2), 100) - last(held)),
  power('resistance', 'Paranormal resistance', 'Ghost physiology · Danny resists some supernatural effects. Amplified effects can overcome him.', 'Downside participation', 'Paranormal_Immunity', 'shield',
    'In hours BTC fell, sum of simultaneous ETH returns divided by sum of BTC returns. A negative ratio means ETH rose in aggregate during those hours.', '×',
    ({ pairs }) => { const down = pairs.filter(row => row.btc < 0); return down.length ? down.reduce((sum, r) => sum + r.eth, 0) / down.reduce((sum, r) => sum + r.btc, 0) : null; }),
  power('will', 'Resistance to overshadowing', 'Conditional · Danny resists possession or external influence in certain encounters.', 'Opposing market directions', 'Paranormal_Immunity', 'shield',
    'Share of the paired hours in which BTC and ETH closed in opposite directions.', '%',
    ({ pairs }) => percentage(pairs.filter(row => row.btc * row.eth < 0).length / pairs.length)),
  power('sustain', 'Self-sustenance', 'Ghost physiology · Danny functions underwater and in space. His precise need for air is unclear.', 'Cash-only survival floor', character, 'shield',
    'Cash left after cost if the remaining reference sleeves hypothetically lose all value, expressed in BTC units at the pre-shock market close.', ' BTC',
    ({ btc }, ctx) => ctx.scenario.reductionPct * (1 - (ctx.scenario.costBps ?? 0) / 10_000) / btc.latest),
  power('size', 'Size alteration', 'Clone-only evidence · A clone changes scale. The wiki treats Danny’s independent use as an inference.', 'Volume-adjusted sleeve size', character, 'adapt',
    'Hypothetical $50 BTC sleeve size scaled by latest hourly BTC volume divided by the mean volume across the observed bars. A replay diagnostic.', ' USD',
    ({ btc }) => { const volumes = btc.bars.map(b => b.volume); const average = mean(volumes); return average > 0 ? 50 * last(volumes) / average : null; }),
  power('teleport', 'Apparent teleportation', 'Unconfirmed · A disappear-and-reappear effect could also be invisible movement.', 'Opening price gap', character, 'trace',
    'Largest absolute percentage difference between a BTC hourly open and the preceding hourly close, using contiguous bars.', '%',
    ({ btc }) => percentage(Math.max(...btc.bars.slice(1).map((bar, i) => Math.abs(move(btc.prices[i], bar.open)))))),
  power('void', 'The Void', 'Creator concept · Proposed darkness ability for a hypothetical episode outside the aired series.', 'Simultaneous downside tail', 'The_Void', 'shield',
    'Empirical frequency of hours when both returns were at or below their own lower decile, using each asset’s nearest-rank 10th percentile.', '%',
    ({ pairs, btc, eth }) => { const rank = Math.ceil(pairs.length / 10) - 1;
      const limit = (values: readonly number[]) => [...values].sort((a, b) => a - b)[rank];
      const left = limit(btc.returns), right = limit(eth.returns);
      return percentage(pairs.filter(r => r.btc <= left && r.eth <= right).length / pairs.length); }),
  power('ecto-vision', 'Ecto-vision', 'Creator concept · A companion to The Void would let Danny see in his own darkness.', 'Intrahour tail visibility', 'The_Void', 'sense',
    'Share of BTC hours whose low fell below the open even though the final close finished flat or up.', '%',
    ({ btc }) => percentage(btc.bars.filter(bar => bar.low < bar.open && bar.close >= bar.open).length / btc.bars.length)),
];
