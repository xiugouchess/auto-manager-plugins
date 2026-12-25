import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';
import { isErrorCode } from '@am/sdk';
import { withMockAm } from '@am/sdk/testing';
import { decodeQRCodeFromImageBytes, parseOtpAuthSecret, parseTotpSecret } from '../src/qrcode.ts';

// --- Minimal standard QR Code (Version 5-L, Byte mode) generator for end-to-end PNG/BMP tests ---

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly: number[] = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return Uint8Array.from(poly);
}

function rsComputeEcc(data: Uint8Array, eccLen: number): Uint8Array {
  const gen = rsGeneratorPoly(eccLen);
  const res = new Uint8Array(data.length + eccLen);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

function encodeQrV5L(text: string): { size: number; modules: Uint8Array } {
  const payload = Buffer.from(text, 'utf8');
  // Version 5-L: 1 block of 108 data codewords + 26 EC codewords = 134 codewords; size = 37x37
  const dataCapacity = 108;
  assert.ok(payload.length <= 106, 'payload too long for QR V5-L');

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(payload.length, 8);
  for (const byte of payload) {
    pushBits(byte, 8);
  }
  pushBits(0, Math.min(4, dataCapacity * 8 - bits.length)); // Terminator
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(dataCapacity);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    data[byteIdx++] = b;
  }
  const padBytes = [0xec, 0x11];
  for (let p = 0; byteIdx < dataCapacity; p++) {
    data[byteIdx++] = padBytes[p % 2];
  }

  const ecc = rsComputeEcc(data, 26);
  const allCodewords = new Uint8Array(data.length + ecc.length);
  allCodewords.set(data);
  allCodewords.set(ecc, data.length);

  const size = 37;
  const modules = new Uint8Array(size * size);
  const isFunc = new Uint8Array(size * size);

  const setFunc = (x: number, y: number, dark: boolean) => {
    modules[y * size + x] = dark ? 1 : 0;
    isFunc[y * size + x] = 1;
  };

  const drawFinder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || x >= size || y < 0 || y >= size) continue;
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        setFunc(x, y, dist !== 2 && dist !== 4);
      }
    }
  };

  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);

  // Alignment pattern for V5 at (30, 30)
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      setFunc(30 + dx, 30 + dy, dist !== 1);
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(i, 6, i % 2 === 0);
    setFunc(6, i, i % 2 === 0);
  }

  // Dark module + reserve format info
  setFunc(8, size - 8, true);
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunc[8 * size + i] = 1;
      isFunc[i * size + 8] = 1;
    }
  }
  for (let i = size - 8; i < size; i++) {
    isFunc[8 * size + i] = 1;
    isFunc[i * size + 8] = 1;
  }

  // Place data bits (zig-zag upward/downward, skipping column 6)
  let bitCursor = 0;
  const totalBits = allCodewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunc[y * size + x]) {
          let dark = false;
          if (bitCursor < totalBits) {
            const cw = allCodewords[bitCursor >> 3];
            dark = ((cw >> (7 - (bitCursor & 7))) & 1) === 1;
          }
          bitCursor++;
          // Apply mask 0: (x + y) % 2 === 0
          if ((x + y) % 2 === 0) dark = !dark;
          modules[y * size + x] = dark ? 1 : 0;
        }
      }
    }
  }

  // Format bits for EC Level L (01) + Mask 0 (000) -> 5 bits = 01000
  // BCH(15, 5) + XOR 0x5412 => 0x77c4 (111011111000100)
  const formatBits = 0x77c4;
  for (let i = 0; i <= 5; i++) setFunc(8, i, ((formatBits >> i) & 1) === 1);
  setFunc(8, 7, ((formatBits >> 6) & 1) === 1);
  setFunc(8, 8, ((formatBits >> 7) & 1) === 1);
  setFunc(7, 8, ((formatBits >> 8) & 1) === 1);
  for (let i = 9; i < 15; i++) setFunc(14 - i, 8, ((formatBits >> i) & 1) === 1);

  for (let i = 0; i < 8; i++) setFunc(size - 1 - i, 8, ((formatBits >> i) & 1) === 1);
  for (let i = 8; i < 15; i++) setFunc(8, size - 15 + i, ((formatBits >> i) & 1) === 1);

  return { size, modules };
}

function renderQrRgba(text: string, scale = 4, quietZone = 4) {
  const qr = encodeQrV5L(text);
  const dim = (qr.size + quietZone * 2) * scale;
  const rgba = new Uint8Array(dim * dim * 4);
  for (let y = 0; y < dim; y++) {
    const my = Math.floor(y / scale) - quietZone;
    for (let x = 0; x < dim; x++) {
      const mx = Math.floor(x / scale) - quietZone;
      const dark =
        mx >= 0 && mx < qr.size && my >= 0 && my < qr.size && qr.modules[my * qr.size + mx] === 1;
      const val = dark ? 0 : 255;
      const idx = (y * dim + x) * 4;
      rgba[idx] = val;
      rgba[idx + 1] = val;
      rgba[idx + 2] = val;
      rgba[idx + 3] = 255;
    }
  }
  return { width: dim, height: dim, rgba };
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeRgbaAsPng(width: number, height: number, rgba: Uint8Array, filterMode = 1): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowBytes = width * 4;
  const raw = Buffer.alloc(height * (1 + rowBytes));
  for (let y = 0; y < height; y++) {
    const outStart = y * (1 + rowBytes);
    const filter = filterMode;
    raw[outStart] = filter;
    for (let i = 0; i < rowBytes; i++) {
      const cur = rgba[y * rowBytes + i];
      const left = i >= 4 ? rgba[y * rowBytes + i - 4] : 0;
      const up = y > 0 ? rgba[(y - 1) * rowBytes + i] : 0;
      if (filter === 0) raw[outStart + 1 + i] = cur;
      else if (filter === 1) raw[outStart + 1 + i] = (cur - left) & 0xff;
      else if (filter === 2) raw[outStart + 1 + i] = (cur - up) & 0xff;
      else raw[outStart + 1 + i] = (cur - ((left + up) >> 1)) & 0xff;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeRgbaAsBmp24(width: number, height: number, rgba: Uint8Array): Buffer {
  const rowStride = Math.floor((24 * width + 31) / 32) * 4;
  const pixelBytes = rowStride * height;
  const fileSize = 54 + pixelBytes;
  const buf = Buffer.alloc(fileSize);
  buf.write('BM', 0, 2, 'ascii');
  buf.writeUInt32LE(fileSize, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(0, 30);
  buf.writeUInt32LE(pixelBytes, 34);

  for (let y = 0; y < height; y++) {
    const srcY = height - 1 - y;
    const rowOff = 54 + y * rowStride;
    for (let x = 0; x < width; x++) {
      const idx = (srcY * width + x) * 4;
      buf[rowOff + x * 3] = rgba[idx + 2];
      buf[rowOff + x * 3 + 1] = rgba[idx + 1];
      buf[rowOff + x * 3 + 2] = rgba[idx];
    }
  }
  return buf;
}

test('decodeQRCodeFromImageBytes + parseOtpAuthSecret extracts UMGC secret from real PNG and BMP QR codes', async () => {
  const otpUri = 'otpauth://totp/UMGC:user@student.umgc.edu?secret=JBSWY3DPEHPK3PXP&issuer=UMGC';
  const { width, height, rgba } = renderQrRgba(otpUri, 4, 4);
  const pngBytes = new Uint8Array(encodeRgbaAsPng(width, height, rgba, 1));
  const bmpBytes = new Uint8Array(encodeRgbaAsBmp24(width, height, rgba));

  await withMockAm(
    {
      'compress.decompress': (params) => {
        const { algorithm, dataBase64 } = params as { algorithm: string; dataBase64: string };
        assert.equal(algorithm, 'zlib');
        const inflated = zlib.inflateSync(Buffer.from(dataBase64, 'base64'));
        return {
          dataBase64: inflated.toString('base64'),
          totalSize: inflated.length,
          rawSize: inflated.length,
          offset: 0,
          length: inflated.length,
          eof: true,
        };
      },
    },
    () => {
      const decodedFromPng = decodeQRCodeFromImageBytes(pngBytes);
      assert.equal(decodedFromPng, otpUri);
      assert.equal(parseOtpAuthSecret(decodedFromPng), 'JBSWY3DPEHPK3PXP');

      const decodedFromBmp = decodeQRCodeFromImageBytes(bmpBytes);
      assert.equal(decodedFromBmp, otpUri);
      assert.equal(parseOtpAuthSecret(decodedFromBmp), 'JBSWY3DPEHPK3PXP');
    },
  );
});

test('parseOtpAuthSecret validates URI and normalizes secret', () => {
  assert.equal(
    parseOtpAuthSecret('otpauth://totp/Test?secret=jbsw-y3dp ehpk 3pxp==&issuer=Test'),
    'JBSWY3DPEHPK3PXP',
  );
  assert.equal(
    parseOtpAuthSecret('Scan QR: otpauth://totp/Test?secret=jbsw-y3dp%20ehpk%203pxp==&issuer=Test'),
    'JBSWY3DPEHPK3PXP',
  );
  assert.throws(
    () => parseOtpAuthSecret('otpauth://hotp/Test?secret=JBSWY3DPEHPK3PXP'),
    (err: unknown) => isErrorCode(err, 'INVALID_OTPAUTH_URI'),
  );
  assert.throws(
    () => parseOtpAuthSecret('not a uri'),
    (err: unknown) => isErrorCode(err, 'INVALID_OTPAUTH_URI'),
  );
  // Invalid Base32 bit length / non-zero trailing padding bits must throw INVALID_OTPAUTH_URI.
  assert.throws(
    () => parseOtpAuthSecret('otpauth://totp/Test?secret=A&issuer=Test'),
    (err: unknown) => isErrorCode(err, 'INVALID_OTPAUTH_URI'),
  );
  assert.throws(
    () => parseOtpAuthSecret('otpauth://totp/Test?secret=AB&issuer=Test'),
    (err: unknown) => isErrorCode(err, 'INVALID_OTPAUTH_URI'),
  );
});

function makeMinimalPng(
  width: number,
  height: number,
  bitDepth: number,
  colorType: number,
  interlaceMethod: number,
  rawScanlines: Buffer,
): Uint8Array {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = interlaceMethod;
  const idat = zlib.deflateSync(rawScanlines);
  return new Uint8Array(
    Buffer.concat([
      sig,
      makePngChunk('IHDR', ihdr),
      makePngChunk('IDAT', idat),
      makePngChunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

function makeBmpHeader(width: number, rawHeight: number, bpp = 24, compression = 0): Uint8Array {
  const buf = Buffer.alloc(54);
  buf.write('BM', 0, 2, 'ascii');
  buf.writeUInt32LE(54, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(rawHeight, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(bpp, 28);
  buf.writeUInt32LE(compression, 30);
  return new Uint8Array(buf);
}

test('decodeQRCodeFromImageBytes enforces PNG/BMP dimensions, format, maxBytes, and EOF checks', async () => {
  // Invalid (colorType, bitDepth) pair (RGB with 4-bit depth)
  const badFormatPng = makeMinimalPng(2, 2, 4, 2, 0, Buffer.alloc(10));
  // Oversized dimension (> 8192)
  const hugeDimPng = makeMinimalPng(8193, 1, 8, 6, 0, Buffer.alloc(10));
  // Oversized pixel count (> 16_777_216) within dimension limit
  const hugePixelPng = makeMinimalPng(4097, 4097, 8, 6, 0, Buffer.alloc(10));
  // Valid 2x2 non-interlaced RGBA -> expectedLen = 2 * (1 + 8) = 18
  const validPng = makeMinimalPng(2, 2, 8, 6, 0, Buffer.alloc(18));
  // Valid 2x2 Adam7 interlaced RGBA:
  // Pass 1 (x0=0,y0=0,dx=8,dy=8): 1x1 -> 1*(1+4)=5
  // Pass 2 (x0=4,y0=0): 0
  // Pass 3 (x0=0,y0=4): 0
  // Pass 4 (x0=2,y0=0): 0
  // Pass 5 (x0=0,y0=2): 0
  // Pass 6 (x0=1,y0=0,dx=2,dy=2): 1x1 -> 1*(1+4)=5
  // Pass 7 (x0=0,y0=1,dx=1,dy=2): 2x1 -> 1*(1+8)=9
  // Total = 19
  const adam7Png = makeMinimalPng(2, 2, 8, 6, 1, Buffer.alloc(19));

  const seenMaxBytes: number[] = [];
  let forceEofFalse = false;
  let forceShort = false;

  await withMockAm(
    {
      'compress.decompress': (params) => {
        const { dataBase64, maxBytes } = params as { dataBase64: string; maxBytes?: number };
        seenMaxBytes.push(maxBytes ?? -1);
        const inflated = zlib.inflateSync(Buffer.from(dataBase64, 'base64'));
        const payload = forceShort ? inflated.subarray(0, inflated.length - 1) : inflated;
        return {
          dataBase64: payload.toString('base64'),
          totalSize: payload.length,
          rawSize: payload.length,
          offset: 0,
          length: payload.length,
          eof: !forceEofFalse,
        };
      },
    },
    () => {
      assert.throws(
        () => decodeQRCodeFromImageBytes(badFormatPng),
        (err: unknown) => isErrorCode(err, 'UNSUPPORTED_IMAGE'),
      );
      assert.throws(
        () => decodeQRCodeFromImageBytes(hugeDimPng),
        (err: unknown) => isErrorCode(err, 'IMAGE_TOO_LARGE'),
      );
      assert.throws(
        () => decodeQRCodeFromImageBytes(hugePixelPng),
        (err: unknown) => isErrorCode(err, 'IMAGE_TOO_LARGE'),
      );
      // None of the rejected headers should have triggered decompression.
      assert.equal(seenMaxBytes.length, 0);

      // Valid PNG passes exact expectedLen as maxBytes (then fails QR decode because blank image).
      assert.throws(
        () => decodeQRCodeFromImageBytes(validPng),
        (err: unknown) => isErrorCode(err, 'QR_DECODE_FAILED'),
      );
      assert.equal(seenMaxBytes[0], 18);

      // Adam7 interlaced PNG computes exact sum of pass scanline lengths.
      assert.throws(
        () => decodeQRCodeFromImageBytes(adam7Png),
        (err: unknown) => isErrorCode(err, 'QR_DECODE_FAILED'),
      );
      assert.equal(seenMaxBytes[1], 19);

      // Rejects non-EOF stream before allocating image buffer.
      forceEofFalse = true;
      assert.throws(
        () => decodeQRCodeFromImageBytes(validPng),
        (err: unknown) => isErrorCode(err, 'INVALID_IMAGE'),
      );
      forceEofFalse = false;

      // Rejects truncated scanline buffer.
      forceShort = true;
      assert.throws(
        () => decodeQRCodeFromImageBytes(validPng),
        (err: unknown) => isErrorCode(err, 'INVALID_IMAGE'),
      );
      forceShort = false;

      // BMP: reject INT32_MIN height and oversized dimensions.
      assert.throws(
        () => decodeQRCodeFromImageBytes(makeBmpHeader(2, -2147483648)),
        (err: unknown) => isErrorCode(err, 'INVALID_IMAGE'),
      );
      assert.throws(
        () => decodeQRCodeFromImageBytes(makeBmpHeader(8193, 1)),
        (err: unknown) => isErrorCode(err, 'IMAGE_TOO_LARGE'),
      );
      assert.throws(
        () => decodeQRCodeFromImageBytes(makeBmpHeader(4097, 4097)),
        (err: unknown) => isErrorCode(err, 'IMAGE_TOO_LARGE'),
      );
    },
  );
});

test('parseTotpSecret accepts both raw Base32 secrets and otpauth URIs', () => {
  assert.equal(parseTotpSecret('JBSWY3DPEHPK3PXP'), 'JBSWY3DPEHPK3PXP');
  assert.equal(parseTotpSecret('jbsw y3dp-ehpk 3pxp=='), 'JBSWY3DPEHPK3PXP');
  assert.equal(
    parseTotpSecret('otpauth://totp/Google:a@gmail.com?secret=jbsw-y3dp+ehpk+3pxp&issuer=Google'),
    'JBSWY3DPEHPK3PXP',
  );
  assert.throws(
    () => parseTotpSecret(''),
    (err: unknown) => isErrorCode(err, 'INVALID_TOTP_SECRET'),
  );
  assert.throws(
    () => parseTotpSecret('NOT!VALID!BASE32'),
    (err: unknown) => isErrorCode(err, 'INVALID_TOTP_SECRET'),
  );
  assert.throws(
    () => parseTotpSecret('AB'),
    (err: unknown) => isErrorCode(err, 'INVALID_TOTP_SECRET'),
  );
});
