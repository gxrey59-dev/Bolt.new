// The signer binds this adapter to its pinned, non-upgradeable rail wallet.
// The only cached decision is a refusal. Admission still executes inside the wallet transaction.
export async function openWalletPreflight(wallet, expected) {
  const provider = wallet.runner?.provider;
  if (!provider || !/^0x[0-9a-f]{40}$/i.test(expected.address) ||
      !/^0x(?:[0-9a-f]{2})+$/i.test(expected.runtimeCode)) throw Error('wallet_unverified');
  const [address, network, code] = await Promise.all([
    wallet.getAddress(), provider.getNetwork(), provider.getCode(expected.address),
  ]);
  if (BigInt(network.chainId) !== 8453n || address.toLowerCase() !== expected.address.toLowerCase() ||
      code.toLowerCase() !== expected.runtimeCode.toLowerCase()) throw Error('wallet_unverified');
  const [table, minimum] = await Promise.all([wallet.tableLimit(), wallet.MINIMUM_STAKE()]);
  if (typeof minimum !== 'bigint' || minimum <= 0n || typeof table !== 'bigint' || table < minimum || table >= 2n**96n) throw Error('invalid_table_limit');

  return async function check(buyer, stake) {
    if (typeof stake !== 'bigint' || stake < 0n || stake >= 2n**96n) return {reject:'invalid_amount'};
    if (stake > table) return {reject:'over_table_limit',max:table.toString(),requested:stake.toString()};
    if (!/^0x[0-9a-f]{40}$/i.test(buyer)) return {reject:'invalid_buyer'};
    try {
      const [encoded, max, requested] = await wallet.checkAdmission(buyer, stake);
      if (!/^0x[0-9a-f]{64}$/i.test(encoded)) return {reject:'wallet_unavailable'};
      if (/^0x0{64}$/.test(encoded)) return {preflight:'eligible'};
      const reason=String.fromCharCode(...encoded.slice(2).match(/../g).map(hex=>parseInt(hex,16))).replace(/\0+$/,'');
      return {reject:reason,max:max.toString(),requested:requested.toString()};
    } catch { return {reject:'wallet_unavailable'}; }
  };
}
