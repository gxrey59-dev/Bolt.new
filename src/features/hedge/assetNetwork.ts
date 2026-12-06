export type AssetNetworkClassification = {
  symbol: string;
  venue: "Binance.US" | null;
  network: "exchange_spot" | "base_evm" | null;
  chainIntegration: "unsupported" | "not_applicable";
  status: "supported_exchange_symbol" | "unsupported_chain_asset" | "unknown";
  note: string;
};

/**
 * SEIUSDT is a Binance.US spot-market symbol in this application. It is not
 * evidence that the Sei blockchain, Sei RPCs, wallets, or Sei-chain transfers
 * are supported. Keep that distinction explicit and fail closed for chain work.
 */
export function classifyAssetNetwork(symbol: string): AssetNetworkClassification {
  const normalized = symbol.trim().toUpperCase();
  if (normalized === "SEIUSDT") {
    return {
      symbol: normalized,
      venue: "Binance.US",
      network: "exchange_spot",
      chainIntegration: "unsupported",
      status: "supported_exchange_symbol",
      note: "Binance.US spot symbol only; Sei-chain integration is not configured.",
    };
  }
  if (/^[A-Z0-9]{2,20}USDT$/.test(normalized)) {
    return {
      symbol: normalized,
      venue: "Binance.US",
      network: "exchange_spot",
      chainIntegration: "unsupported",
      status: "unknown",
      note: "Exchange spot symbol; chain network is not inferred from the ticker.",
    };
  }
  return {
    symbol: normalized,
    venue: null,
    network: null,
    chainIntegration: "unsupported",
    status: "unknown",
    note: "Network and venue are unresolved; no chain action is permitted.",
  };
}

export function canUseAsChainAsset(classification: AssetNetworkClassification): false {
  void classification;
  return false;
}
