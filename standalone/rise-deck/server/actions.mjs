const definitions = {
  operator: {
    execute: ['stop-all', 'resume-all', 'stop-intake', 'resume-intake', 'stop-settlement', 'resume-settlement',
      'stop-queue', 'resume-queue', 'stop-payouts', 'resume-payouts', 'register-agent', 'pause-agent', 'resume-agent',
      'set-agent-cap', 'set-house-limits', 'select-rail', 'set-queue-policy', 'retry-job', 'release-lease', 'set-predicate',
      'ack-alert', 'set-escalation', 'record-incident', 'close-incident'],
    verify: ['inspect-job', 'replay-verdict', 'verify-ledger'],
    immediate: ['register-agent', 'record-incident'],
  },
  base: { verify: ['verify-receipt', 'verify-wallet', 'verify-payment'] },
  stripe: { execute: ['purchase-credits', 'configure-auto-topup'], verify: ['verify-credit-purchase'] },
  music: { execute: ['submit-music', 'deliver-music'], verify: ['check-music'] },
  nft: { execute: ['mint-nft', 'list-nft', 'set-royalties'], verify: ['verify-sale'] },
  publisher: { execute: ['publish-contract', 'publish-reputation'], verify: ['verify-reputation'] },
};

export const actions = new Map();
for (const [adapter, definition] of Object.entries(definitions)) {
  for (const method of ['execute', 'verify']) {
    for (const id of definition[method] ?? []) {
      actions.set(id, { adapter, method, destructive: method === 'execute' && !(definition.immediate ?? []).includes(id) });
    }
  }
}
