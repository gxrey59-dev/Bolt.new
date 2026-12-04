const endpoint = 'https://api.taskmarket.dev/api/tasks';
const hash = /^0x[0-9a-f]{64}$/i;
const tokens = new Map([[8453, 'USDC'], [4217, 'OUSD']]);

export async function scanTaskmarket(fetchPage = fetch, now = Date.now()) {
  const report = { checked: 0, gated: 0, feeThreshold: 0, leads: [], coverage: 'partial' };
  const seen = new Set();
  const cursors = new Set();
  const url = new URL(endpoint);
  url.search = new URLSearchParams({ status: 'open', mode: 'bounty', limit: '100' });
  try {
    for (let page = 0; page < 3; page++) {
      const response = await fetchPage(url, { redirect: 'error', signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error('Provider unavailable');
      const data = await response.json();
      if (!Array.isArray(data?.tasks) || data.tasks.length > 100 || typeof data.hasMore !== 'boolean') {
        throw new Error('Unrecognized page');
      }
      for (const row of data.tasks) {
        if (!row || !hash.test(row.id) || seen.has(row.id.toLowerCase())) continue;
        seen.add(row.id.toLowerCase());
        report.checked++;
        if (row.status !== 'open' || row.mode !== 'bounty' || row.submissionWindowOpen !== true ||
            row.taskVisibility !== 'public' || row.hasAccessPassword !== false || row.stakeRequired !== false ||
            row.stakeBps !== 0 || !tokens.has(row.chainId) || !(Date.parse(row.expiryTime) > now) ||
            !hash.test(row.escrowTxHash) || typeof row.reward !== 'string' || !/^[1-9][0-9]{0,77}$/.test(row.reward) ||
            !Array.isArray(row.identity) || !Array.isArray(row.verifiedBy) ||
            !Number.isSafeInteger(row.submissionCount) || row.submissionCount < 0) continue;
        if (row.submissionCount >= 50) {
          report.feeThreshold++;
          continue;
        }
        if (row.identity.length || row.verifiedBy.length) {
          report.gated++;
          continue;
        }
        const title = typeof row.description === 'string' ? row.description.split('\n')[0]
          .replace(/[^\p{L}\p{N} .,!?()/’-]/gu, '').trim().slice(0, 120) : '';
        if (!title) continue;
        const units = row.reward.padStart(7, '0');
        const reward = units.slice(0, -6) + '.' + units.slice(-6);
        report.leads.push({ id: row.id, title, reward, token: tokens.get(row.chainId), deadline: row.expiryTime });
      }
      if (!data.hasMore) {
        report.coverage = 'complete';
        break;
      }
      if (typeof data.nextCursor !== 'string' || !data.nextCursor || data.nextCursor.length > 512 || cursors.has(data.nextCursor)) {
        throw new Error('Invalid pagination');
      }
      cursors.add(data.nextCursor);
      url.searchParams.set('cursor', data.nextCursor);
    }
  } catch {
    report.coverage = seen.size ? 'partial (provider unavailable or changed)' : 'unavailable or changed';
  }
  return report;
}

export function taskmarketSummary(report) {
  return [
    '## Taskmarket mainnet bounties', '',
    `Feed coverage: ${report.coverage}. Checked ${report.checked} distinct tasks. ${report.feeThreshold} reached the paid-entry threshold. ${report.gated} others require worker identity verification.`,
    `Shortlisted for review: ${report.leads.length}. Amounts are listed prize pools. Check escrow on-chain, individual prize, brief, wallet eligibility and the live entry fee before submitting.`,
    ...report.leads.slice(0, 15).map(row => `- [${row.title}](https://taskmarket.dev/tasks/${row.id}) — ${row.reward} ${row.token} pool`),
    '',
  ].join('\n');
}
