import assert from 'node:assert/strict';
import test from 'node:test';
import { isErrorCode } from '@am/sdk';
import { withMockAm } from '@am/sdk/testing';
import {
  base64ToBytes,
  base64UrlDecode,
  base64UrlEncode,
  bytesToBase64,
  bytesToHex,
  bytesToUtf8,
  hexToBytes,
  randomHex,
  randomInt,
  utf8ToBytes,
} from '../src/encoding.ts';

test('UTF-8 round-trip preserves ASCII, CJK, and emoji', () => {
  const input = 'Hello 世界 🔑🚀 café';
  const bytes = utf8ToBytes(input);
  assert.ok(bytes instanceof Uint8Array);
  assert.equal(bytesToUtf8(bytes), input);
});

test('Base64 round-trip handles empty, binary 0..255, and large buffers', () => {
  assert.equal(bytesToBase64(new Uint8Array(0)), '');
  assert.deepEqual(base64ToBytes(''), new Uint8Array(0));

  const allBytes = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    allBytes[i] = i;
  }
  const b64 = bytesToBase64(allBytes);
  assert.deepEqual(base64ToBytes(b64), allBytes);

  // Unpadded base64 should also decode cleanly.
  assert.deepEqual(base64ToBytes(b64.replace(/=+$/g, '')), allBytes);

  // > 64 KiB buffer to verify chunked encoding never overflows call stack.
  const large = new Uint8Array(100_000);
  for (let i = 0; i < large.length; i++) {
    large[i] = (i * 31) & 0xff;
  }
  assert.deepEqual(base64ToBytes(bytesToBase64(large)), large);
});

test('Base64URL round-trip avoids +, /, = and preserves payload', () => {
  const raw = new Uint8Array([0xfb, 0xff, 0xbf, 0x3e, 0x00, 0x01]);
  const encoded = base64UrlEncode(raw);
  assert.ok(!encoded.includes('+'));
  assert.ok(!encoded.includes('/'));
  assert.ok(!encoded.includes('='));
  assert.deepEqual(base64UrlDecode(encoded), raw);

  const text = '{"alg":"RS256","typ":"JWT"}🔑';
  assert.equal(bytesToUtf8(base64UrlDecode(base64UrlEncode(text))), text);
});

test('Hex round-trip works and rejects odd-length or non-hex input', () => {
  const bytes = new Uint8Array([0x00, 0x0f, 0xab, 0xff]);
  assert.equal(bytesToHex(bytes), '000fabff');
  assert.deepEqual(hexToBytes('000FABff'), bytes);
  assert.deepEqual(hexToBytes('0x000fabff'), bytes);
  assert.throws(
    () => hexToBytes('abc'),
    (err: unknown) => isErrorCode(err, 'INVALID_ARGUMENT'),
  );
  assert.throws(
    () => hexToBytes('1g'),
    (err: unknown) => isErrorCode(err, 'INVALID_ARGUMENT'),
  );
  assert.throws(
    () => hexToBytes('0x12zz'),
    (err: unknown) => isErrorCode(err, 'INVALID_ARGUMENT'),
  );
});

test('base64ToBytes rejects strings whose unpadded length mod 4 equals 1', () => {
  assert.throws(
    () => base64ToBytes('a'),
    (err: unknown) => isErrorCode(err, 'INVALID_ARGUMENT'),
  );
  assert.throws(
    () => base64ToBytes('abcde'),
    (err: unknown) => isErrorCode(err, 'INVALID_ARGUMENT'),
  );
});

test('randomHex and randomInt call am.crypto.randomBytes cleanly', async () => {
  let seq = 0;
  const mockValues = ['0000000a', '00000005', 'ffffffff', '00000003'];
  await withMockAm(
    {
      'crypto.randomBytes': (params) => {
        const { size, encoding } = params as { size: number; encoding?: string };
        assert.equal(encoding, 'hex');
        if (size === 8) {
          return { data: '0123456789abcdef', encoding: 'hex', size: 8 };
        }
        const data = mockValues[seq % mockValues.length];
        seq += 1;
        return { data, encoding: 'hex', size };
      },
    },
    () => {
      assert.equal(randomHex(8), '0123456789abcdef');
      assert.equal(randomInt(100), 10);
      assert.equal(randomInt(50, 60), 55);
      // Third value 0xffffffff should be rejected when span=10 (limit = 4294967290) and retry to 3.
      assert.equal(randomInt(10), 3);
    },
  );
});
