const LEGACY_LIVE_LABEL = 'LEGACY LIVE (UNVERIFIED)';

/** Historical audit text can predate the paper-only execution guard. Never present it as current live execution. */
export function displayAuditMessage(message: string): string {
  if (!/\bmode\s*:\s*live\b/i.test(message) && !/\blive execution\b/i.test(message)) return message;
  return message
    .replace(/\bmode\s*:\s*live\b/gi, `Mode: ${LEGACY_LIVE_LABEL}`)
    .replace(/\blive execution\b/gi, 'legacy live-execution text (unverified)');
}

export function verifiedTradingMode(config: { paperMode: boolean; killSwitch: boolean } | null): string {
  if (!config) return 'Unverified';
  if (config.killSwitch) return 'Halted';
  if (config.paperMode) return 'Paper';
  return 'Execution disabled';
}
