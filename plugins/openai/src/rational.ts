export interface BigRational {
  num: bigint;
  den: bigint;
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

export function normalizeRational(num: bigint, den: bigint): BigRational {
  if (den === 0n) {
    throw new Error('division by zero in rational');
  }
  let n = num;
  let d = den;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  if (n === 0n) {
    return { num: 0n, den: 1n };
  }
  const g = gcdBigInt(n, d);
  return { num: n / g, den: d / g };
}

export function parseRational(raw: string): BigRational | null {
  const s = raw.trim();
  if (!s) {
    return null;
  }
  if (s.includes('/')) {
    const parts = s.split('/');
    if (parts.length !== 2) {
      return null;
    }
    const numStr = parts[0].trim();
    const denStr = parts[1].trim();
    if (!/^[+-]?\d+$/.test(numStr) || !/^[+-]?\d+$/.test(denStr)) {
      return null;
    }
    const den = BigInt(denStr);
    if (den === 0n) {
      return null;
    }
    return normalizeRational(BigInt(numStr), den);
  }

  const m = s.match(/^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/);
  if (!m) {
    return null;
  }
  const sign = m[1] === '-' ? -1n : 1n;
  const intPart = m[2] ?? '';
  const fracPart = m[3] ?? m[4] ?? '';
  const exp = m[5] ? Number.parseInt(m[5], 10) : 0;
  if (!Number.isFinite(exp) || Math.abs(exp) > 1000) {
    return null;
  }
  const digits = (intPart + fracPart).replace(/^0+(?=\d)/, '') || '0';
  let num = BigInt(digits) * sign;
  let pow10 = exp - fracPart.length;
  let den = 1n;
  if (pow10 > 0) {
    num *= 10n ** BigInt(pow10);
  } else if (pow10 < 0) {
    den *= 10n ** BigInt(-pow10);
  }
  return normalizeRational(num, den);
}

export function isZeroRational(r: BigRational): boolean {
  return r.num === 0n;
}

export function addRationals(a: BigRational, b: BigRational): BigRational {
  return normalizeRational(a.num * b.den + b.num * a.den, a.den * b.den);
}

export function formatRationalDecimal(r: BigRational, maxPrecision = 6): string {
  const n = normalizeRational(r.num, r.den);
  if (n.num === 0n) {
    return '0';
  }
  const neg = n.num < 0n;
  let num = neg ? -n.num : n.num;
  const den = n.den;
  const intPart = num / den;
  let rem = num % den;
  if (rem === 0n) {
    return `${neg ? '-' : ''}${intPart.toString()}`;
  }
  let frac = '';
  for (let i = 0; i < maxPrecision && rem !== 0n; i += 1) {
    rem *= 10n;
    const digit = rem / den;
    rem %= den;
    frac += digit.toString();
  }
  frac = frac.replace(/0+$/, '');
  if (!frac) {
    return `${neg ? '-' : ''}${intPart.toString()}`;
  }
  return `${neg ? '-' : ''}${intPart.toString()}.${frac}`;
}
