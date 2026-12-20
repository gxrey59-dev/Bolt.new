// God-Mutant earning pipeline: scores human-eligible paid listings for RISE's
// design, art, video and writing skills. Discovery only — nothing here applies,
// submits or commits; a person approves every step after "found".

const SITE = 'https://superteam.fun/earn/listing/';
const DAY = 86_400_000;

// Fit tiers, strongest first. A listing takes the highest tier any keyword matches.
export const FIT_TIERS = [
  { fit: 3, label: 'visual design', words: ['design', 'designer', 'graphic', 'logo', 'brand', 'branding', 'illustration', 'illustrator', 'art', 'artist', 'artwork', 'poster', 'merch', 'sticker', 'meme', 'nft', 'visual', 'figma', 'ui', 'ux', 'mural', 'graffiti', 'thumbnail', 'banner', 'infographic'] },
  { fit: 2, label: 'video & motion', words: ['video', 'animation', 'animated', 'motion', 'reel', 'film', 'music', 'song', 'audio', 'podcast'] },
  { fit: 1, label: 'writing & content', words: ['writing', 'write', 'article', 'thread', 'content', 'story', 'blog', 'newsletter'] },
];

const clean = (value, max) => typeof value === 'string' ? value.replace(/[^\p{L}\p{N} .,!?'()&$/|:+-]/gu, '').trim().slice(0, max) : '';

export function fitOf(title) {
  const words = new Set(title.toLowerCase().split(/[^a-z0-9]+/));
  for (const tier of FIT_TIERS) if (tier.words.some(word => words.has(word))) return { fit: tier.fit, label: tier.label };
  return { fit: 0, label: null };
}

/**
 * Score = 10 × fit + reward points (0–10, log scale: $100 ≈ 5, $10k ≈ 10)
 *       − crowding (0–10, one point per 100 entries) + 2 if the sponsor is verified.
 * Transparent on purpose: every component is returned with the score.
 */
export function scoreListing({ fit, reward, submissions, verified }) {
  const rewardPoints = Math.min(10, Math.max(0, Math.log10(Math.max(reward, 1)) * 2.5));
  const crowding = Math.min(10, submissions / 100);
  return Math.round((fit * 10 + rewardPoints - crowding + (verified ? 2 : 0)) * 10) / 10;
}

const OPEN_REGIONS = new Set(['GLOBAL', 'USA', 'US', 'UNITED STATES', 'UNITED STATES OF AMERICA']);

/**
 * A listing restricted to another country (for example MALAYSIA) cannot be entered by RISE's operator, so it
 * must not be ranked. A missing or blank region is kept: the feed may omit it, and every listing is still
 * verified by a person before anything is submitted.
 */
export function regionOpen(region) {
  if (region === undefined || region === null) return true;
  if (typeof region !== 'string') return false;
  const value = region.trim().toUpperCase().replace(/[_-]+/g, ' ');
  return value === '' || OPEN_REGIONS.has(value);
}

/** Human-eligible, open, funded, fixed-reward listings with at least a day left that fit RISE skills. */
export function designOpportunities(rows, now = Date.now()) {
  if (!Array.isArray(rows)) return [];
  const seen = new Set();
  const out = [];
  for (const row of rows.slice(0, 100)) {
    if (!row || typeof row.slug !== 'string' || !/^[a-z0-9][a-z0-9-]{1,140}$/.test(row.slug) || seen.has(row.slug)) continue;
    seen.add(row.slug);
    const title = clean(row.title, 160);
    const token = clean(row.token, 12);
    const reward = Number(row.rewardAmount);
    const deadline = typeof row.deadline === 'string' ? Date.parse(row.deadline) : NaN;
    if (!title || !token || !(reward > 0) || !Number.isFinite(reward) || !(deadline - now >= DAY)) continue;
    if (row.status !== 'OPEN' || row.isWinnersAnnounced !== false || row.agentAccess === 'AGENT_ONLY') continue;
    if (row.compensationType && row.compensationType !== 'fixed') continue;
    if (!regionOpen(row.region)) continue;
    const { fit, label } = fitOf(title);
    if (fit === 0) continue;
    const submissions = Number.isSafeInteger(row._count?.Submission) && row._count.Submission >= 0 ? row._count.Submission : 0;
    const verified = row.sponsor?.isVerified === true;
    out.push({
      source: 'superteam', externalId: row.slug, url: SITE + row.slug, title, token, reward,
      sponsor: clean(row.sponsor?.name, 80) || null, deadline: new Date(deadline).toISOString(),
      submissions, fit, fitLabel: label, verified, score: scoreListing({ fit, reward, submissions, verified }),
    });
  }
  return out.sort((a, b) => b.score - a.score || a.deadline.localeCompare(b.deadline)).slice(0, 25);
}
