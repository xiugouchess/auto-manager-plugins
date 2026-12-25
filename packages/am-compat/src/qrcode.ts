import { AmError } from '@am/sdk';
import jsQR from 'jsqr';
import { base64ToBytes, bytesToBase64 } from './encoding.ts';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_IMAGE_DIMENSION = 8192;
const MAX_IMAGE_PIXELS = 16_777_216;

const VALID_PNG_BIT_DEPTHS: Record<number, readonly number[]> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};

const ADAM7_PASSES: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

function isBmp(bytes: Uint8Array): boolean {
  return bytes.length >= 26 && bytes[0] === 0x42 && bytes[1] === 0x4d;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilterScanline(
  filterType: number,
  raw: Uint8Array,
  rawOffset: number,
  prior: Uint8Array | null,
  out: Uint8Array,
  outOffset: number,
  rowBytes: number,
  bpp: number,
): void {
  switch (filterType) {
    case 0: // None
      for (let i = 0; i < rowBytes; i++) {
        out[outOffset + i] = raw[rawOffset + i];
      }
      break;
    case 1: // Sub
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= bpp ? out[outOffset + i - bpp] : 0;
        out[outOffset + i] = (raw[rawOffset + i] + left) & 0xff;
      }
      break;
    case 2: // Up
      for (let i = 0; i < rowBytes; i++) {
        const up = prior ? prior[i] : 0;
        out[outOffset + i] = (raw[rawOffset + i] + up) & 0xff;
      }
      break;
    case 3: // Average
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= bpp ? out[outOffset + i - bpp] : 0;
        const up = prior ? prior[i] : 0;
        out[outOffset + i] = (raw[rawOffset + i] + ((left + up) >> 1)) & 0xff;
      }
      break;
    case 4: // Paeth
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= bpp ? out[outOffset + i - bpp] : 0;
        const up = prior ? prior[i] : 0;
        const upLeft = prior && i >= bpp ? prior[i - bpp] : 0;
        out[outOffset + i] = (raw[rawOffset + i] + paethPredictor(left, up, upLeft)) & 0xff;
      }
      break;
    default:
      throw new AmError('UNSUPPORTED_IMAGE', `Unsupported PNG scanline filter type: ${filterType}`);
  }
}

function channelCountForColorType(colorType: number): number {
  switch (colorType) {
    case 0:
      return 1; // Grayscale
    case 2:
      return 3; // RGB
    case 3:
      return 1; // Indexed (PLTE)
    case 4:
      return 2; // Grayscale + Alpha
    case 6:
      return 4; // RGBA
    default:
      throw new AmError('UNSUPPORTED_IMAGE', `Unsupported PNG color type: ${colorType}`);
  }
}

function readSample(
  row: Uint8Array,
  x: number,
  channelIndex: number,
  channels: number,
  bitDepth: number,
): number {
  if (bitDepth === 8) {
    return row[x * channels + channelIndex];
  }
  if (bitDepth === 16) {
    return row[(x * channels + channelIndex) * 2];
  }
  // Sub-byte bit depths (1, 2, 4) only apply to colorType 0 and 3 (channels === 1).
  const samplesPerByte = 8 / bitDepth;
  const byteIndex = Math.floor(x / samplesPerByte);
  const shift = 8 - bitDepth * ((x % samplesPerByte) + 1);
  const mask = (1 << bitDepth) - 1;
  return (row[byteIndex] >> shift) & mask;
}

function scaleGraySample(sample: number, bitDepth: number): number {
  if (bitDepth === 8 || bitDepth === 16) return sample;
  const maxVal = (1 << bitDepth) - 1;
  return Math.round((sample * 255) / maxVal);
}

function compositeOverWhite(r: number, g: number, b: number, a: number): [number, number, number, number] {
  if (a === 255) {
    return [r, g, b, 255];
  }
  const inv = 255 - a;
  return [
    Math.round((r * a + 255 * inv) / 255),
    Math.round((g * a + 255 * inv) / 255),
    Math.round((b * a + 255 * inv) / 255),
    255,
  ];
}

function writePngPixel(
  rgba: Uint8ClampedArray,
  pixelIndex: number,
  row: Uint8Array,
  x: number,
  colorType: number,
  bitDepth: number,
  channels: number,
  palette: Uint8Array | null,
  trns: Uint8Array | null,
): void {
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 255;

  if (colorType === 0) {
    const rawSample = readSample(row, x, 0, 1, bitDepth);
    const gray = scaleGraySample(rawSample, bitDepth);
    r = gray;
    g = gray;
    b = gray;
    if (trns && trns.length >= 2) {
      const trnsVal = (trns[0] << 8) | trns[1];
      if (bitDepth === 16) {
        const raw16 = (row[x * 2] << 8) | row[x * 2 + 1];
        if (raw16 === trnsVal) a = 0;
      } else if (rawSample === trnsVal) {
        a = 0;
      }
    }
  } else if (colorType === 2) {
    r = readSample(row, x, 0, 3, bitDepth);
    g = readSample(row, x, 1, 3, bitDepth);
    b = readSample(row, x, 2, 3, bitDepth);
    if (trns && trns.length >= 6) {
      if (bitDepth === 16) {
        const base = x * 6;
        const r16 = (row[base] << 8) | row[base + 1];
        const g16 = (row[base + 2] << 8) | row[base + 3];
        const b16 = (row[base + 4] << 8) | row[base + 5];
        const tr = (trns[0] << 8) | trns[1];
        const tg = (trns[2] << 8) | trns[3];
        const tb = (trns[4] << 8) | trns[5];
        if (r16 === tr && g16 === tg && b16 === tb) a = 0;
      } else if (r === trns[1] && g === trns[3] && b === trns[5]) {
        a = 0;
      }
    }
  } else if (colorType === 3) {
    if (!palette) {
      throw new AmError('INVALID_IMAGE', 'Indexed PNG is missing PLTE chunk');
    }
    const idx = readSample(row, x, 0, 1, bitDepth);
    const pOff = idx * 3;
    if (pOff + 2 >= palette.length) {
      throw new AmError('INVALID_IMAGE', `PNG palette index ${idx} out of range`);
    }
    r = palette[pOff];
    g = palette[pOff + 1];
    b = palette[pOff + 2];
    if (trns && idx < trns.length) {
      a = trns[idx];
    }
  } else if (colorType === 4) {
    const gray = readSample(row, x, 0, 2, bitDepth);
    a = readSample(row, x, 1, 2, bitDepth);
    r = gray;
    g = gray;
    b = gray;
  } else if (colorType === 6) {
    r = readSample(row, x, 0, 4, bitDepth);
    g = readSample(row, x, 1, 4, bitDepth);
    b = readSample(row, x, 2, 4, bitDepth);
    a = readSample(row, x, 3, 4, bitDepth);
  }

  const [cr, cg, cb, ca] = compositeOverWhite(r, g, b, a);
  const outIdx = pixelIndex * 4;
  rgba[outIdx] = cr;
  rgba[outIdx + 1] = cg;
  rgba[outIdx + 2] = cb;
  rgba[outIdx + 3] = ca;
}

function decodePngToRgba(bytes: Uint8Array): {
  width: number;
  height: number;
  data: Uint8ClampedArray;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlaceMethod = 0;
  let hasIHDR = false;

  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idatChunks: Uint8Array[] = [];

  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) {
      throw new AmError('INVALID_IMAGE', `Truncated PNG chunk ${type}`);
    }
    const chunkData = bytes.subarray(dataStart, dataEnd);

    if (type === 'IHDR') {
      if (length < 13) {
        throw new AmError('INVALID_IMAGE', 'Invalid PNG IHDR chunk');
      }
      width = view.getUint32(dataStart, false);
      height = view.getUint32(dataStart + 4, false);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
      const compressionMethod = bytes[dataStart + 10];
      const filterMethod = bytes[dataStart + 11];
      interlaceMethod = bytes[dataStart + 12];
      if (compressionMethod !== 0 || filterMethod !== 0) {
        throw new AmError('UNSUPPORTED_IMAGE', 'Unsupported PNG compression or filter method');
      }
      if (interlaceMethod !== 0 && interlaceMethod !== 1) {
        throw new AmError('UNSUPPORTED_IMAGE', `Unsupported PNG interlace method: ${interlaceMethod}`);
      }
      hasIHDR = true;
    } else if (type === 'PLTE') {
      palette = chunkData;
    } else if (type === 'tRNS') {
      trns = chunkData;
    } else if (type === 'IDAT') {
      idatChunks.push(chunkData);
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4;
  }

  if (!hasIHDR || width <= 0 || height <= 0) {
    throw new AmError('INVALID_IMAGE', 'PNG is missing valid IHDR');
  }
  if (
    width > MAX_IMAGE_DIMENSION ||
    height > MAX_IMAGE_DIMENSION ||
    width * height > MAX_IMAGE_PIXELS
  ) {
    throw new AmError(
      'IMAGE_TOO_LARGE',
      `PNG dimensions ${width}x${height} exceed limits (${MAX_IMAGE_DIMENSION}px / ${MAX_IMAGE_PIXELS} pixels)`,
    );
  }
  const allowedBitDepths = VALID_PNG_BIT_DEPTHS[colorType];
  if (!allowedBitDepths) {
    throw new AmError('UNSUPPORTED_IMAGE', `Unsupported PNG color type: ${colorType}`);
  }
  if (!allowedBitDepths.includes(bitDepth)) {
    throw new AmError(
      'UNSUPPORTED_IMAGE',
      `Unsupported PNG bit depth ${bitDepth} for color type ${colorType}`,
    );
  }
  if (idatChunks.length === 0) {
    throw new AmError('INVALID_IMAGE', 'PNG contains no IDAT chunks');
  }

  const channels = channelCountForColorType(colorType);
  const bpp = Math.max(1, Math.ceil((channels * bitDepth) / 8));
  let expectedLen = 0;
  if (interlaceMethod === 0) {
    const rowBytes = Math.ceil((width * channels * bitDepth) / 8);
    expectedLen = height * (1 + rowBytes);
  } else {
    for (const [x0, y0, dx, dy] of ADAM7_PASSES) {
      const passWidth = width > x0 ? Math.ceil((width - x0) / dx) : 0;
      const passHeight = height > y0 ? Math.ceil((height - y0) / dy) : 0;
      if (passWidth === 0 || passHeight === 0) continue;
      const rowBytes = Math.ceil((passWidth * channels * bitDepth) / 8);
      expectedLen += passHeight * (1 + rowBytes);
    }
  }

  let idatTotal = 0;
  for (const chunk of idatChunks) {
    idatTotal += chunk.length;
  }
  const idatBytes = new Uint8Array(idatTotal);
  let pos = 0;
  for (const chunk of idatChunks) {
    idatBytes.set(chunk, pos);
    pos += chunk.length;
  }

  const decompressed = am.compress.decompress({
    algorithm: 'zlib',
    dataBase64: bytesToBase64(idatBytes),
    outputMode: 'base64',
    maxBytes: expectedLen,
  });
  if (decompressed.eof === false) {
    throw new AmError('INVALID_IMAGE', 'Decompressed PNG IDAT stream did not reach EOF');
  }
  const scanlines = base64ToBytes(decompressed.dataBase64 ?? '');
  if (scanlines.length < expectedLen) {
    throw new AmError('INVALID_IMAGE', 'Decompressed PNG IDAT data is shorter than expected');
  }

  const rgba = new Uint8ClampedArray(width * height * 4);

  if (interlaceMethod === 0) {
    const rowBytes = Math.ceil((width * channels * bitDepth) / 8);
    let prior: Uint8Array | null = null;
    for (let y = 0; y < height; y++) {
      const lineStart = y * (1 + rowBytes);
      const filterType = scanlines[lineStart];
      const row = new Uint8Array(rowBytes);
      unfilterScanline(filterType, scanlines, lineStart + 1, prior, row, 0, rowBytes, bpp);
      for (let x = 0; x < width; x++) {
        writePngPixel(rgba, y * width + x, row, x, colorType, bitDepth, channels, palette, trns);
      }
      prior = row;
    }
  } else {
    let cursor = 0;
    for (const [x0, y0, dx, dy] of ADAM7_PASSES) {
      const passWidth = width > x0 ? Math.ceil((width - x0) / dx) : 0;
      const passHeight = height > y0 ? Math.ceil((height - y0) / dy) : 0;
      if (passWidth === 0 || passHeight === 0) continue;

      const rowBytes = Math.ceil((passWidth * channels * bitDepth) / 8);
      let prior: Uint8Array | null = null;
      for (let py = 0; py < passHeight; py++) {
        if (cursor + 1 + rowBytes > scanlines.length) {
          throw new AmError('INVALID_IMAGE', 'Truncated Adam7 PNG scanline');
        }
        const filterType = scanlines[cursor];
        const row = new Uint8Array(rowBytes);
        unfilterScanline(filterType, scanlines, cursor + 1, prior, row, 0, rowBytes, bpp);
        cursor += 1 + rowBytes;
        const y = y0 + py * dy;
        for (let px = 0; px < passWidth; px++) {
          const x = x0 + px * dx;
          writePngPixel(rgba, y * width + x, row, px, colorType, bitDepth, channels, palette, trns);
        }
        prior = row;
      }
    }
  }

  return { width, height, data: rgba };
}

function decodeBmpToRgba(bytes: Uint8Array): {
  width: number;
  height: number;
  data: Uint8ClampedArray;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pixelOffset = view.getUint32(10, true);
  const dibSize = view.getUint32(14, true);
  if (dibSize < 40 || bytes.length < 14 + dibSize) {
    throw new AmError('UNSUPPORTED_IMAGE', `Unsupported BMP DIB header size: ${dibSize}`);
  }
  const width = view.getInt32(18, true);
  const rawHeight = view.getInt32(22, true);
  const bitsPerPixel = view.getUint16(28, true);
  const compression = view.getUint32(30, true);

  if (width <= 0 || rawHeight === 0 || rawHeight === -2147483648) {
    throw new AmError('INVALID_IMAGE', 'Invalid BMP dimensions');
  }
  if (bitsPerPixel !== 24 && bitsPerPixel !== 32) {
    throw new AmError('UNSUPPORTED_IMAGE', `Unsupported BMP bit depth: ${bitsPerPixel}`);
  }
  if (compression !== 0 && !(bitsPerPixel === 32 && compression === 3)) {
    throw new AmError('UNSUPPORTED_IMAGE', `Unsupported BMP compression mode: ${compression}`);
  }

  const height = Math.abs(rawHeight);
  if (
    width > MAX_IMAGE_DIMENSION ||
    height > MAX_IMAGE_DIMENSION ||
    width * height > MAX_IMAGE_PIXELS
  ) {
    throw new AmError(
      'IMAGE_TOO_LARGE',
      `BMP dimensions ${width}x${height} exceed limits (${MAX_IMAGE_DIMENSION}px / ${MAX_IMAGE_PIXELS} pixels)`,
    );
  }
  const topDown = rawHeight < 0;
  const bytesPerPixel = bitsPerPixel / 8;
  const rowStride = Math.floor((bitsPerPixel * width + 31) / 32) * 4;
  if (pixelOffset + rowStride * height > bytes.length) {
    throw new AmError('INVALID_IMAGE', 'BMP pixel buffer is truncated');
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const srcY = topDown ? y : height - 1 - y;
    const rowStart = pixelOffset + srcY * rowStride;
    for (let x = 0; x < width; x++) {
      const px = rowStart + x * bytesPerPixel;
      const b = bytes[px];
      const g = bytes[px + 1];
      const r = bytes[px + 2];
      const outIdx = (y * width + x) * 4;
      rgba[outIdx] = r;
      rgba[outIdx + 1] = g;
      rgba[outIdx + 2] = b;
      rgba[outIdx + 3] = 255;
    }
  }

  return { width, height, data: rgba };
}

/**
 * Decode a QR code from raw PNG or uncompressed 24/32-bit BMP bytes in pure TypeScript
 * (using `am.compress.decompress` for PNG IDAT zlib decompression and `jsqr` for QR decoding).
 */
export function decodeQRCodeFromImageBytes(bytes: Uint8Array): string {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    throw new AmError('INVALID_IMAGE', 'Image bytes must be a non-empty Uint8Array');
  }

  let image: { width: number; height: number; data: Uint8ClampedArray };
  if (isPng(bytes)) {
    image = decodePngToRgba(bytes);
  } else if (isBmp(bytes)) {
    image = decodeBmpToRgba(bytes);
  } else {
    throw new AmError('UNSUPPORTED_IMAGE', 'Only PNG and 24/32-bit BMP images are supported');
  }

  const qr = jsQR(image.data, image.width, image.height, {
    inversionAttempts: 'attemptBoth',
  });
  if (!qr || !qr.data) {
    throw new AmError('QR_DECODE_FAILED', 'No QR code found in image');
  }
  return qr.data;
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function decodeBase32NoPadding(secret: string): Uint8Array {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < secret.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(secret[i]);
    if (idx < 0) {
      throw new AmError('INVALID_TOTP_SECRET', `invalid Base32 TOTP secret character: ${secret[i]}`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  if (bits >= 5 || (value & ((1 << bits) - 1)) !== 0) {
    throw new AmError('INVALID_TOTP_SECRET', 'invalid Base32 TOTP secret padding bits');
  }
  if (out.length === 0) {
    throw new AmError('INVALID_TOTP_SECRET', 'TOTP secret must not be empty');
  }
  return Uint8Array.from(out);
}

/**
 * Parse and normalize a TOTP secret from either a raw Base32 secret (with optional spaces/hyphens)
 * or an `otpauth://totp/...` URI.
 */
export function parseTotpSecret(rawInput: string): string {
  const raw = String(rawInput ?? '').trim();
  if (raw === '') {
    throw new AmError('INVALID_TOTP_SECRET', 'TOTP secret is required');
  }
  let secretPart = raw;
  if (raw.toLowerCase().startsWith('otpauth://')) {
    secretPart = parseOtpAuthSecret(raw);
  } else {
    secretPart = raw.toUpperCase().replace(/[\s-]+/g, '').replace(/=+$/g, '');
  }
  if (secretPart === '') {
    throw new AmError('INVALID_TOTP_SECRET', 'TOTP secret is required');
  }
  decodeBase32NoPadding(secretPart);
  return secretPart;
}

/**
 * Extract and normalize the Base32 TOTP secret from an `otpauth://totp/...?secret=...` URI
 * (or text containing one).
 */
export function parseOtpAuthSecret(uriOrText: string): string {
  const raw = String(uriOrText ?? '').trim();
  if (raw === '') {
    throw new AmError('INVALID_OTPAUTH_URI', 'otpauth URI or text is empty');
  }

  let candidate = raw;
  if (!candidate.toLowerCase().startsWith('otpauth://')) {
    const match = /otpauth:\/\/totp\/[^\s"'<>]+/i.exec(candidate);
    if (!match) {
      throw new AmError('INVALID_OTPAUTH_URI', 'No otpauth://totp/ URI found');
    }
    candidate = match[0];
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch (err) {
    throw new AmError(
      'INVALID_OTPAUTH_URI',
      `Failed to parse otpauth URI: ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }

  if (parsed.protocol.toLowerCase() !== 'otpauth:' || parsed.hostname.toLowerCase() !== 'totp') {
    throw new AmError('INVALID_OTPAUTH_URI', 'URI must be an otpauth://totp URI');
  }

  const rawSecret = parsed.searchParams.get('secret') ?? '';
  const normalized = rawSecret.toUpperCase().replace(/[\s-]+/g, '').replace(/=+$/g, '');
  if (normalized === '' || !/^[A-Z2-7]+$/.test(normalized)) {
    throw new AmError('INVALID_OTPAUTH_URI', 'otpauth URI is missing a valid Base32 secret');
  }
  try {
    decodeBase32NoPadding(normalized);
  } catch (err) {
    throw new AmError(
      'INVALID_OTPAUTH_URI',
      `otpauth URI contains an invalid Base32 secret: ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }
  return normalized;
}
