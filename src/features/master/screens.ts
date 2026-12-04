import type { TabId } from "@/lib/types";
export const screens: Record<TabId | "play", string> = {
  "pit-lane": "Pit Lane",
  overview: "Overview",
  sprint: "24h Sprint",
  live: "Live Terminal",
  execution: "Live Execution",
  command: "Command Center",
  dashboard: "Dashboard",
  performance: "Performance",
  table: "Table View",
  operations: "Operations",
  vault: "Revenue Vault",
  "signals-pro": "Signals Pro",
  swarm: "DeFi Swarms",
  "swarm-wallet": "Swarm Wallet",
  revenue: "Revenue",
  withdrawal: "Withdrawal",
  roadmap: "Roadmap",
  wolverine: "Wolverine",
  "x-men": "X-Men",
  play: "Strategy Table",
};
export type Screen = keyof typeof screens;
