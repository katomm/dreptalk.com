import type { CardanoNetwork } from '@/lib/config/network.js';

// Canonical ada display helpers. Lovelace in, human ada out, always with the ₳
// symbol so the whole site reads the same. `formatAda` is the full form
// ("39,558,963 ₳", rounded to whole ada; UIs never do sub-ada accounting);
// `formatAdaCompact` abbreviates large amounts ("39.6M ₳", "950K ₳") for tight
// spots like sidebars, voter lists and turnout bars. Both return null when the
// value is absent or non-numeric, so each caller decides whether to hide the
// amount or fall back to "0 ₳".

const SYMBOL = '₳';

function toAda(lovelace: string | number | null | undefined): number | null {
  if (lovelace === null || lovelace === undefined || lovelace === '') return null;
  const n = Number(lovelace);
  if (!Number.isFinite(n)) return null;
  return n / 1_000_000;
}

/**
 * Full ada from lovelace: "100,000 ₳" (rounded). Null when absent/non-numeric.
 * Pass a symbol for another token with six decimals.
 */
export function formatAda(lovelace: string | number | null | undefined, symbol = SYMBOL): string | null {
  const ada = toAda(lovelace);
  if (ada === null) return null;
  return `${Math.round(ada).toLocaleString('en-US')} ${symbol}`;
}

/**
 * The unit word the submission flow writes after a plain amount: "tADA" for
 * test ada on preprod, "ada" on mainnet.
 */
export function adaUnit(network: CardanoNetwork): 'tADA' | 'ada' {
  return network === 'preprod' ? 'tADA' : 'ada';
}

/**
 * Plain ada from lovelace, with no symbol and up to two decimals: "1,005",
 * "99,435.5". For copy that writes the unit itself (see adaUnit). Never null:
 * the callers pass an exact lovelace amount they already hold.
 */
export function formatAdaPlain(lovelace: bigint | string | number): string {
  const value = typeof lovelace === 'bigint' ? lovelace : BigInt(lovelace);
  return (Number(value) / 1_000_000).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/**
 * Compact ada from lovelace: "3.21B ₳" / "39.6M ₳" / "950K ₳". Null when
 * absent/non-numeric. Defaults to one fraction digit; pass 2 where the extra
 * resolution matters (e.g. comparing turnout totals in the billions).
 */
export function formatAdaCompact(
  lovelace: string | number | null | undefined,
  maximumFractionDigits = 1,
  symbol = SYMBOL,
): string | null {
  const ada = toAda(lovelace);
  if (ada === null) return null;
  const short = new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits,
  }).format(ada);
  return `${short} ${symbol}`;
}

/**
 * Exact ada from lovelace as a plain decimal string, no symbol and no rounding:
 * "39558963", "1.234567", "1.2", "0". For data exports (CSV) where every digit
 * must be exact. Treasury sums run past Number's safe-integer range, so the
 * `Number(lovelace) / 1e6` shortcut silently drops precision on large amounts;
 * this stays in BigInt. Trailing fraction zeros are trimmed and a whole amount
 * carries no decimal point, matching the shortcut's output on values that fit.
 */
export function lovelaceToAdaDecimal(lovelace: bigint): string {
  const negative = lovelace < 0n;
  const abs = negative ? -lovelace : lovelace;
  const whole = abs / 1_000_000n;
  const frac = abs % 1_000_000n;
  const sign = negative ? '-' : '';
  if (frac === 0n) return `${sign}${whole}`;
  const fracStr = frac.toString().padStart(6, '0').replace(/0+$/, '');
  return `${sign}${whole}.${fracStr}`;
}
