import { AmError } from '@am/sdk';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8');

const HEX_DIGITS = '0123456789abcdef';

/**
 * Encode a UTF-8 string into a Uint8Array.
 */
export function utf8ToBytes(value: string): Uint8Array {
  return textEncoder.encode(value);
}

/**
 * Decode a Uint8Array as UTF-8 text.
 */
export function bytesToUtf8(bytes: Uint8Array): string {
  return textDecoder.decode(bytes);
}

/**
 * Encode raw bytes as standard Base64 without blowing the JS call stack on large buffers.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) {
    return '';
  }
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const end = Math.min(i + chunkSize, bytes.length);
    let chunk = '';
    for (let j = i; j < end; j++) {
      chunk += String.fromCharCode(bytes[j]);
    }
    parts.push(chunk);
  }
  return btoa(parts.join(''));
}

/**
 * Decode a standard Base64 string (tolerating whitespace and missing trailing padding) to bytes.
 */
export function base64ToBytes(base64: string): Uint8Array {
  const cleaned = String(base64 ?? '').replace(/[\t\n\f\r ]+/g, '');
  if (cleaned === '') {
    return new Uint8Array(0);
  }
  if (cleaned.length % 4 === 1) {
    throw new AmError('INVALID_ARGUMENT', 'Invalid Base64 string length');
  }
  const padded = cleaned.length % 4 === 0 ? cleaned : cleaned + '='.repeat(4 - (cleaned.length % 4));
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Encode bytes to lowercase hexadecimal string.
 */
export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    out += HEX_DIGITS[(b >>> 4) & 0x0f] + HEX_DIGITS[b & 0x0f];
  }
  return out;
}

/**
 * Decode a hexadecimal string into bytes.
 */
export function hexToBytes(hex: string): Uint8Array {
  const clean = String(hex ?? '').trim().replace(/^0x/i, '');
  if (clean.length % 2 !== 0) {
    throw new AmError('INVALID_ARGUMENT', 'Hex string must have an even length');
  }
  if (!/^[0-9a-fA-F]*$/.test(clean)) {
    throw new AmError('INVALID_ARGUMENT', 'Hex string contains invalid characters');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Encode bytes or a UTF-8 string into unpadded URL-safe Base64 (`base64url`).
 */
export function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? utf8ToBytes(input) : input;
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Decode an unpadded or padded `base64url` string into bytes.
 */
export function base64UrlDecode(input: string): Uint8Array {
  const standard = String(input ?? '').trim().replace(/-/g, '+').replace(/_/g, '/');
  return base64ToBytes(standard);
}

/**
 * Generate `byteLength` cryptographically random bytes formatted as lowercase hex via `am.crypto.randomBytes`.
 */
export function randomHex(byteLength: number): string {
  if (!Number.isInteger(byteLength) || byteLength < 0) {
    throw new AmError('INVALID_ARGUMENT', 'byteLength must be a non-negative integer');
  }
  if (byteLength === 0) {
    return '';
  }
  return am.crypto.randomBytes({ size: byteLength, encoding: 'hex' }).data;
}

/**
 * Generate an unbiased cryptographically random integer in `[0, maxExclusive)`
 * or `[minInclusive, maxExclusive)`.
 */
export function randomInt(minOrMax: number, maxExclusive?: number): number {
  const min = maxExclusive === undefined ? 0 : minOrMax;
  const max = maxExclusive === undefined ? minOrMax : maxExclusive;
  if (!Number.isInteger(min) || !Number.isInteger(max) || max <= min) {
    throw new AmError('INVALID_ARGUMENT', `Invalid randomInt bounds [${min}, ${max})`);
  }
  const span = max - min;
  if (span === 1) {
    return min;
  }
  if (span > 0x100000000) {
    throw new AmError('INVALID_ARGUMENT', 'randomInt range must not exceed 2^32');
  }
  const limit = Math.floor(0x100000000 / span) * span;
  while (true) {
    const hex = am.crypto.randomBytes({ size: 4, encoding: 'hex' }).data;
    const value = parseInt(hex, 16) >>> 0;
    if (value < limit) {
      return min + (value % span);
    }
  }
}
