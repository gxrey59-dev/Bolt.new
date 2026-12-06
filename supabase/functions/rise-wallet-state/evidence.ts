// SHA-256 of the exact versioned zero-operator-debit agreement offered to the provider.
export const costTermsHash = "0x3513a11d5c2fd36e6707d470eb805ddcd3d302d997444eb379edb833f86b7bea";
export const componentLimit = 1000n;
const zeroAddress = "0x" + "0".repeat(40);

export function reserveEvidence(wallet: string, cage: string, cageWallet: string, asset: string,
  cageAsset: string, treasury: string, cageTreasury: string, balance: bigint, limit: bigint, outstanding: bigint) {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (same(cage, wallet) || same(cage, zeroAddress) || !same(cageWallet, wallet) || !same(cageAsset, asset) ||
      same(treasury, zeroAddress) || !same(cageTreasury, treasury) || limit <= 0n) {
    return { status: "custody_unverified", balance: null, required: null };
  }
  const required = limit * 20n > outstanding ? limit * 20n : outstanding;
  return { status: balance >= required ? "covered" : "shortfall", balance, required };
}

export function quoteEvidence(input: { policy: string | null; perComponent: bigint | null; digest: string;
  provider: string; controller: string; treasury: string; sequence: bigint; expires: bigint; cost: bigint }, now: bigint) {
  const provider = input.provider.toLowerCase();
  if (!input.sequence) return "unsigned";
  if (input.expires <= now) return "expired";
  if (input.policy?.toLowerCase() !== costTermsHash || input.digest.toLowerCase() !== costTermsHash ||
      input.perComponent !== componentLimit || input.cost > 4n * componentLimit) return "terms_mismatch";
  if ([zeroAddress, input.controller.toLowerCase(), input.treasury.toLowerCase()].includes(provider)) return "issuer_mismatch";
  return "signed";
}
