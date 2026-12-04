/** Formatting helpers that are safe to use in the browser and on the server. */

const TRONSCAN = 'https://tronscan.org';

export function addressUrl(address: string): string {
  return `${TRONSCAN}/address/${address}/transactions`;
}

export function txUrl(hash: string): string {
  return `${TRONSCAN}/transaction/${hash}/overview`;
}

export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

export function shortHash(hash: string): string {
  return `${hash.slice(0, 8)}…`;
}

/** Converts a whole-token decimal string to the smallest unit, without floats. */
export function toRaw(amount: string, decimals = 6): bigint {
  const negative = amount.startsWith('-');
  const [whole, fraction = ''] = (negative ? amount.slice(1) : amount).split('.');
  if (!/^\d+$/.test(whole) || !/^\d*$/.test(fraction) || fraction.length > decimals) {
    throw new Error(`Not a decimal amount with at most ${decimals} places: ${amount}`);
  }
  const raw = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0') || '0');
  return negative ? -raw : raw;
}

/** Converts the smallest unit back to a whole-token decimal string. */
export function fromRaw(raw: bigint, decimals = 6): string {
  const negative = raw < 0n;
  const digits = (negative ? -raw : raw).toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

export function sumAmounts(amounts: string[], decimals = 6): string {
  return fromRaw(
    amounts.reduce((total, amount) => total + toRaw(amount, decimals), 0n),
    decimals,
  );
}

/** 1234567.5 -> "1,234,567.50". Works on the string so no precision is lost. */
export function formatAmount(amount: string, places: number | 'full' = 2): string {
  const negative = amount.startsWith('-');
  const [wholeIn, fractionIn = ''] = (negative ? amount.slice(1) : amount).split('.');
  let whole = wholeIn;
  let fraction = fractionIn;
  if (places !== 'full') {
    if (fraction.length > places) {
      // Round half up on the digit string.
      const scaled = BigInt(whole + fraction.slice(0, places)) + (Number(fraction[places]) >= 5 ? 1n : 0n);
      const digits = scaled.toString().padStart(places + 1, '0');
      whole = digits.slice(0, digits.length - places);
      fraction = digits.slice(digits.length - places);
    } else {
      fraction = fraction.padEnd(places, '0');
    }
  }
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${grouped}${fraction ? `.${fraction}` : ''}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-04T16:24:15Z" -> "4 Dec 2026, 16:24:15 UTC". Fixed to UTC so server and browser agree. */
export function formatTime(iso: string, withSeconds = true): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  const clock = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${withSeconds ? `:${pad(d.getUTCSeconds())}` : ''}`;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${clock} UTC`;
}

export function formatDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
