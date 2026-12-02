export const NETWORK = 'eip155:8453';

export function publicReputation(value: unknown) {
  if (!value || typeof value !== 'object') throw Error('Invalid stats');
  const { verifiedCalls, uniqueBuyerWallets, repeatBuyerWallets, grossUsdcAtomic } =
    value as Record<string, unknown>;
  if (typeof verifiedCalls !== 'number' || !Number.isSafeInteger(verifiedCalls) || verifiedCalls < 0 ||
      typeof uniqueBuyerWallets !== 'number' || !Number.isSafeInteger(uniqueBuyerWallets) || uniqueBuyerWallets < 0 ||
      typeof repeatBuyerWallets !== 'number' || !Number.isSafeInteger(repeatBuyerWallets) || repeatBuyerWallets < 0 ||
      uniqueBuyerWallets > verifiedCalls || repeatBuyerWallets > uniqueBuyerWallets ||
      uniqueBuyerWallets + repeatBuyerWallets > verifiedCalls ||
      (uniqueBuyerWallets === 0 && verifiedCalls !== 0) ||
      typeof grossUsdcAtomic !== 'string' || !/^\d{1,30}$/.test(grossUsdcAtomic)) throw Error('Invalid stats');
  return { scope: 'all_recorded_verified_merchant_receipts', network: NETWORK, asset: 'USDC', assetDecimals: 6,
    verifiedCalls, uniqueBuyerWallets, repeatBuyerWallets,
    callsPerUniqueBuyerWallet: uniqueBuyerWallets ? Math.round(100 * verifiedCalls / uniqueBuyerWallets) / 100 : null,
    grossUsdcAtomic,
    limitations: 'Gross received, not profit or finality guarantee. Wallets are not verified agent identities; operator or demo wallets are not distinguishable here.' };
}
