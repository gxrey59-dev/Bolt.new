export const MASTER_WALLET_BASE = 1_250_000;
export const TOTAL_BOTS = 50_000;
export const CONCURRENT_BOTS = 500;
export const ACTIVE_WINDOW_MIN = 5;
export const ROTATION_CYCLE_HOURS = 8;
export const SWEEP_INTERVAL_HOURS = 6;
export const FACTION_LOSS_THRESHOLD = 0.04;
export const GLOBAL_LOSS_THRESHOLD = 0.05;

export const TOKENS = ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'DOGE', 'AVAX', 'LINK', 'DOT'] as const;

export const TRADING_PAIRS = ['BTCUSDT', 'DOGEUSDT', 'LINKUSDT', 'ADAUSDT', 'IMXUSDT', 'SEIUSDT', 'MANAUSDT', 'TIAUSDT', 'FILUSDT', 'ATOMUSDT', 'SANDUSDT', 'AXSUSDT', 'BCHUSDT', 'LTCUSDT'] as const;

export const SIGNAL_TYPES = ['buy', 'sell', 'arbitrage', 'liquidation', 'bridge', 'stake', 'unstake'] as const;

export interface FactionMeta {
  id: string;
  name: string;
  member: string;
  persona: string;
  color: string;
  iconName: string;
}

export const FACTIONS: FactionMeta[] = [
  { id: 'rza', name: 'Signal Forge', member: 'Coordinator', persona: 'Coordinates strategy monitoring', color: 'amber', iconName: 'Crown' },
  { id: 'gza', name: 'Glass Circuit', member: 'Analytics', persona: 'Precision analytics and data checks', color: 'blue', iconName: 'Brain' },
  { id: 'suicideboys', name: 'Night Relay', member: 'Momentum', persona: 'Monitors high-volatility movement', color: 'slate', iconName: 'Skull' },
  { id: 'methodman', name: 'Redline', member: 'Execution', persona: 'Tracks short-term market changes', color: 'red', iconName: 'Zap' },
  { id: 'ghostface', name: 'Pink Static', member: 'Screening', persona: 'Filters candidate assets and signals', color: 'pink', iconName: 'Ghost' },
  { id: 'raekwon', name: 'Breakwater', member: 'Risk', persona: 'Tracks medium-horizon exposure', color: 'green', iconName: 'ChefHat' },
  { id: 'inspectah', name: 'Countercurrent', member: 'Defense', persona: 'Monitors hedges and sentiment reversals', color: 'purple', iconName: 'Shield' },
  { id: 'ugod', name: 'Bridgewatch', member: 'Networks', persona: 'Tracks cross-network signals', color: 'cyan', iconName: 'ArrowLeftRight' },
  { id: 'mastakilla', name: 'Longshadow', member: 'Research', persona: 'Monitors longer holding periods', color: 'lime', iconName: 'Hourglass' },
];

export const MANAGERS = [
  { id: 'abbot', name: 'Signal Forge Lead', role: 'Supreme Commander', trigger_type: 'heartbeat' },
  { id: 'meth-manager', name: 'Redline Lead', role: 'Operations Lead', trigger_type: 'signal_volume' },
  { id: 'rae-manager', name: 'Breakwater Lead', role: 'Risk Manager', trigger_type: 'loss_threshold' },
  { id: 'ghost-manager', name: 'Pink Static Lead', role: 'Revenue Officer', trigger_type: 'sweep_trigger' },
];

export const strategyName = (id: string | null | undefined) => FACTIONS.find(f => f.id === id)?.name ?? 'Other strategy';
