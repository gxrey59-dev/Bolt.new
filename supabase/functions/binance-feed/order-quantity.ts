type Decimal = { units: bigint; places: number };

function decimal(value: number | string): Decimal | null {
  const input = String(value);
  if (input.length > 128) return null;
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(input);
  if (!match) return null;
  const fraction = match[2] ?? "";
  const places = fraction.length - Number(match[3] ?? 0);
  // Bound input sizes before exponentiating, including malformed exchange data.
  if (!Number.isInteger(places) || Math.abs(places) > 324) return null;
  const units = BigInt(match[1] + fraction);
  return places < 0 ? { units: units * 10n ** BigInt(-places), places: 0 } : { units, places };
}

/** Round down to whole exchange lots, then serialize without floating-point arithmetic. */
export function floorLotQuantity(value: number | string, lotStep: string): string | null {
  const quantity = decimal(value);
  const step = decimal(lotStep);
  if (!quantity || !step || step.units === 0n) return null;
  // LOT_SIZE often includes insignificant trailing zeroes. Keep only its useful precision.
  while (step.places > 0 && step.units % 10n === 0n) {
    step.units /= 10n;
    step.places--;
  }
  const places = Math.max(quantity.places, step.places);
  const scaled = quantity.units * 10n ** BigInt(places - quantity.places);
  const fullStep = step.units * 10n ** BigInt(places - step.places);
  const digits = ((scaled / fullStep) * step.units).toString().padStart(step.places + 1, "0");
  if (step.places === 0) return digits;
  return digits.slice(0, -step.places) + "." + digits.slice(-step.places);
}

export interface SymbolLotFilters {
  trading: boolean;
  minQty: number;
  stepSize: string;
  minNotional: number;
}

export function sizeMarketEntry(budget: number, price: number, filters?: SymbolLotFilters):
  { quantity: number } | { reason: string } {
  if (!filters?.trading || !Number.isFinite(filters.minNotional) || filters.minNotional <= 0
      || !Number.isFinite(filters.minQty) || filters.minQty <= 0) {
    return { reason: "Current exchange rules unavailable or pair paused" };
  }
  if (!Number.isFinite(budget) || budget <= 0 || !Number.isFinite(price) || price <= 0) {
    return { reason: "Invalid entry budget or price" };
  }
  const quantity = Number(floorLotQuantity(budget / price, filters.stepSize));
  if (!Number.isFinite(quantity) || quantity < filters.minQty || quantity * price < filters.minNotional) {
    return { reason: `Rounded allocation falls below the pair's lot or ${filters.minNotional} USDT minimum` };
  }
  return { quantity };
}
