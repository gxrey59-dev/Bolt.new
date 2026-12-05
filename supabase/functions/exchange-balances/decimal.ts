export const DECIMAL_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;

export function normalizeDecimal(value: unknown): string | null {
  if (typeof value !== "string" || !DECIMAL_PATTERN.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const trimmedFraction = fraction.replace(/0+$/, "");
  return trimmedFraction ? `${whole}.${trimmedFraction}` : whole;
}

export function addDecimal(left: string, right: string): string {
  const a = normalizeDecimal(left);
  const b = normalizeDecimal(right);
  if (a === null || b === null) throw new Error("Cannot add an invalid decimal amount");
  const [aw, af = ""] = a.split(".");
  const [bw, bf = ""] = b.split(".");
  const scale = Math.max(af.length, bf.length);
  const ai = BigInt(`${aw}${af.padEnd(scale, "0")}`);
  const bi = BigInt(`${bw}${bf.padEnd(scale, "0")}`);
  const sum = (ai + bi).toString().padStart(scale + 1, "0");
  if (scale === 0) return sum;
  const split = sum.length - scale;
  return normalizeDecimal(`${sum.slice(0, split)}.${sum.slice(split)}`)!;
}

export function isDecimalAmount(value: unknown): value is string {
  return normalizeDecimal(value) !== null;
}
