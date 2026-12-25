import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { withMockAm } from '@am/sdk/testing';
import {
  ASSET_BILLING_MODULE_APK,
  ASSET_GOOGLE_INSTALLER_APK,
  BILLING_MODULE_EXPECTED_SHA,
  FRIDA_INJECT_REMOTE,
  FRIDA_VERSION,
  GOOGLE_INSTALLER_EXPECTED_SHA,
  readBillingJSAsset,
  readBillingModuleAPKBase64,
  readGoogleInstallerAPKBase64,
} from '../src/gemini/assets.ts';
import {
  ensureDeviceFridaInject,
  FRIDA_PUSH_CHUNK_BYTES,
  renderBillingJSSource,
  verifyELFBytes,
} from '../src/gemini/frida.ts';
import { bestToken, parseLibraryDBBytes } from '../src/gemini/db.ts';
import { assertCleanGeminiLibraryAccount } from '../src/gemini/routes.ts';

function encodeVarint(n: number): number[] {
  const bytes: number[] = [];
  let val = BigInt(n);
  if (val < 0n) {
    val = (1n << 64n) + val;
  }
  const chunks: number[] = [];
  chunks.push(Number(val & 0x7fn));
  val >>= 7n;
  while (val > 0n) {
    chunks.push(Number(val & 0x7fn) | 0x80);
    val >>= 7n;
  }
  for (let i = chunks.length - 1; i >= 0; i--) {
    bytes.push(chunks[i]);
  }
  return bytes;
}

function encodeSQLiteRecord(values: Array<string | number | null>): Uint8Array {
  const headerTypes: number[] = [];
  const bodies: number[] = [];
  for (const v of values) {
    if (v === null) {
      headerTypes.push(...encodeVarint(0));
    } else if (typeof v === 'string') {
      const utf8 = Buffer.from(v, 'utf8');
      headerTypes.push(...encodeVarint(utf8.length * 2 + 13));
      bodies.push(...utf8);
    } else if (v === 0) {
      headerTypes.push(...encodeVarint(8));
    } else if (v === 1) {
      headerTypes.push(...encodeVarint(9));
    } else if (v >= -128 && v <= 127) {
      headerTypes.push(...encodeVarint(1));
      bodies.push(v & 0xff);
    } else {
      headerTypes.push(...encodeVarint(6));
      const b = Buffer.alloc(8);
      b.writeBigInt64BE(BigInt(v));
      bodies.push(...b);
    }
  }
  const headerLenVarint = encodeVarint(1 + headerTypes.length);
  if (1 + headerTypes.length > 127) {
    throw new Error('header too large for helper');
  }
  return Uint8Array.from([...headerLenVarint, ...headerTypes, ...bodies]);
}

function buildTestLibraryDB(): Uint8Array {
  const pageSize = 1024;
  const db = new Uint8Array(pageSize * 2);

  // Page 1 header (100 bytes)
  const magic = Buffer.from('SQLite format 3\0', 'ascii');
  db.set(magic, 0);
  db[16] = (pageSize >> 8) & 0xff;
  db[17] = pageSize & 0xff;
  db[18] = 1;
  db[19] = 1;
  db[21] = 64;
  db[22] = 32;
  db[23] = 32;

  const schemaSql =
    'CREATE TABLE ownership (account TEXT, doc_id TEXT, inapp_purchase_data TEXT, subs_initiation_time INTEGER, subs_auto_renewing INTEGER, subs_valid_until_time INTEGER)';
  const schemaRec = encodeSQLiteRecord(['table', 'ownership', 'ownership', 2, schemaSql]);
  const schemaCell = Uint8Array.from([...encodeVarint(schemaRec.length), ...encodeVarint(1), ...schemaRec]);
  const schemaCellOff = pageSize - schemaCell.length;
  db.set(schemaCell, schemaCellOff);

  // B-tree leaf table header at offset 100 on page 1
  db[100] = 0x0d;
  db[103] = 0;
  db[104] = 1; // 1 cell
  db[105] = (schemaCellOff >> 8) & 0xff;
  db[106] = schemaCellOff & 0xff;
  db[108] = (schemaCellOff >> 8) & 0xff;
  db[109] = schemaCellOff & 0xff;

  // Page 2: ownership leaf table with 2 rows
  const page2Start = pageSize;
  const row1Rec = encodeSQLiteRecord([
    'user@gmail.com',
    'subs:com.google.android.apps.subscriptions.red:g1.basic.100gb',
    JSON.stringify({ purchaseToken: 'tok-basic', purchaseTime: 1700000000000, purchaseState: 0 }),
    1700000000000,
    1,
    1705000000000,
  ]);
  const row2Rec = encodeSQLiteRecord([
    'user@gmail.com',
    'subs:com.google.android.apps.subscriptions.red:g1.pro.2tb',
    JSON.stringify({ purchaseToken: 'tok-pro', purchaseTime: 1700001000000, purchaseState: 0 }),
    1700001000000,
    1,
    1710000000000,
  ]);
  const cell1 = Uint8Array.from([...encodeVarint(row1Rec.length), ...encodeVarint(1), ...row1Rec]);
  const cell2 = Uint8Array.from([...encodeVarint(row2Rec.length), ...encodeVarint(2), ...row2Rec]);

  const cell2Off = pageSize - cell2.length;
  const cell1Off = cell2Off - cell1.length;
  db.set(cell2, page2Start + cell2Off);
  db.set(cell1, page2Start + cell1Off);

  db[page2Start + 0] = 0x0d;
  db[page2Start + 3] = 0;
  db[page2Start + 4] = 2; // 2 cells
  db[page2Start + 5] = (cell1Off >> 8) & 0xff;
  db[page2Start + 6] = cell1Off & 0xff;
  db[page2Start + 8] = (cell1Off >> 8) & 0xff;
  db[page2Start + 9] = cell1Off & 0xff;
  db[page2Start + 10] = (cell2Off >> 8) & 0xff;
  db[page2Start + 11] = cell2Off & 0xff;

  return db;
}

describe('gemini binary pipeline, assets & SQLite B-tree parser', () => {
  it('validates ELF magic and machine architecture headers', () => {
    const validX64 = new Uint8Array(20);
    validX64.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]);
    validX64[18] = 62; // EM_X86_64
    assert.equal(verifyELFBytes(validX64, 'x86_64'), true);
    assert.equal(verifyELFBytes(validX64, 'arm64'), false);
    assert.equal(verifyELFBytes(validX64.slice(0, 10), 'x86_64'), false);
  });

  it('reads runtime assets via am.runtime.readAsset and verifies APK SHA-256 digests', async () => {
    const billingPayload = Buffer.from('console.log("ok");', 'utf8').toString('base64');
    const modPayload = Buffer.from('fake-billing-apk').toString('base64');
    const instPayload = Buffer.from('fake-installer-apk').toString('base64');

    await withMockAm(
      {
        'runtime.readAsset': (params) => {
          const p = (params as { path: string }).path;
          if (p === 'assets/billing.js') return { path: p, data: 'console.log("ok");', size: 18, totalSize: 18, sha256: '', offset: 0, eof: true };
          if (p === ASSET_BILLING_MODULE_APK) return { path: p, data: modPayload, size: 16, totalSize: 16, sha256: BILLING_MODULE_EXPECTED_SHA, offset: 0, eof: true };
          if (p === ASSET_GOOGLE_INSTALLER_APK) return { path: p, data: instPayload, size: 18, totalSize: 18, sha256: GOOGLE_INSTALLER_EXPECTED_SHA, offset: 0, eof: true };
          return { path: p, data: billingPayload, size: 0, totalSize: 0, sha256: '', offset: 0, eof: true };
        },
        'crypto.hash': (params) => {
          const p = params as { dataBase64?: string };
          if (p.dataBase64 === modPayload) return { algorithm: 'sha256', digest: BILLING_MODULE_EXPECTED_SHA, encoding: 'hex' };
          if (p.dataBase64 === instPayload) return { algorithm: 'sha256', digest: GOOGLE_INSTALLER_EXPECTED_SHA, encoding: 'hex' };
          return { algorithm: 'sha256', digest: '0000', encoding: 'hex' };
        },
      },
      () => {
        assert.equal(readBillingJSAsset(), 'console.log("ok");');
        assert.equal(readBillingModuleAPKBase64(), modPayload);
        assert.equal(readGoogleInstallerAPKBase64(), instPayload);
      },
    );

    await withMockAm(
      {
        'runtime.readAsset': () => ({ path: ASSET_BILLING_MODULE_APK, data: modPayload, size: 16, totalSize: 16, sha256: '', offset: 0, eof: true }),
        'crypto.hash': () => ({ algorithm: 'sha256', digest: 'deadbeef', encoding: 'hex' }),
      },
      () => {
        assert.throws(() => readBillingModuleAPKBase64(), /SHA-256 mismatch/);
      },
    );
  });

  it('downloads frida-inject as blob, transcodes xz->gzip, streams chunks, and always deletes blobs', async () => {
    const elfHead = new Uint8Array(20);
    elfHead.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]);
    elfHead[18] = 62;
    const gzChunk = Buffer.from('gzip-bytes-here').toString('base64');
    const deletedBlobs: string[] = [];
    const pushedFiles: Array<{ remotePath: string; contentBase64: string }> = [];

    await withMockAm(
      {
        'http.request': () => ({
          status: 200,
          headers: {},
          blobId: 'blob-xz-1',
          size: 512,
          finalUrl: 'https://example.invalid/frida.xz',
        }),
        'compress.decompress': (params) => {
          const p = params as { outputFormat?: string };
          if (p.outputFormat === 'gzip') {
            return { blobId: 'blob-gz-1', size: 15, totalSize: 15, rawSize: 2 * 1024 * 1024, offset: 0, eof: true };
          }
          return {
            dataBase64: Buffer.from(elfHead).toString('base64'),
            totalSize: 2 * 1024 * 1024,
            rawSize: 2 * 1024 * 1024,
            offset: 0,
            eof: true,
          };
        },
        'blob.read': () => ({
          blobId: 'blob-gz-1',
          size: 15,
          sha256: crypto.createHash('sha256').update('gzip-bytes-here').digest('hex'),
          contentType: 'application/gzip',
          offset: 0,
          length: 15,
          eof: true,
          encoding: 'base64',
          data: gzChunk,
        }),
        'blob.delete': (params) => {
          deletedBlobs.push((params as { blobId: string }).blobId);
          return { deleted: true };
        },
        'emulator.pushFile': (params) => {
          const p = params as { remotePath: string; contentBase64: string };
          pushedFiles.push({ remotePath: p.remotePath, contentBase64: p.contentBase64 });
          return { pushed: true };
        },
        'emulator.shell': (params) => {
          const cmd = (params as { command: string }).command;
          if (cmd === 'id' || cmd.includes('su -c id')) return { output: 'uid=0(root)\n' };
          if (cmd.includes('if [ -x')) return { output: '' };
          if (cmd.includes('command -v gzip')) return { output: 'YES\n' };
          if (cmd.includes(`${FRIDA_INJECT_REMOTE} --version`)) return { output: `${FRIDA_VERSION}\n` };
          return { output: '' };
        },
      },
      () => {
        ensureDeviceFridaInject({ id: 'emu-1' }, 'x86_64');
        assert.deepEqual(deletedBlobs.sort(), ['blob-gz-1', 'blob-xz-1']);
        assert.ok(pushedFiles.some((f) => f.contentBase64 === gzChunk));
      },
    );
  });

  it('falls back to single xz->raw blob decompression + chunked blob.read + blob.delete when device lacks gzip', async () => {
    const elfHead = new Uint8Array(20);
    elfHead.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]);
    elfHead[18] = 62;
    const chunk1 = Buffer.from('raw-chunk-1').toString('base64');
    const chunk2 = Buffer.from('raw-chunk-2').toString('base64');
    const rawTotal = FRIDA_PUSH_CHUNK_BYTES + 11;
    const decompressCalls: Array<{ outputFormat?: string; outputMode?: string; offset?: number; limit?: number }> = [];
    const blobReadOffsets: number[] = [];
    const deletedBlobs: string[] = [];
    const pushedFiles: Array<{ remotePath: string; contentBase64: string }> = [];

    await withMockAm(
      {
        'http.request': () => ({
          status: 200,
          headers: {},
          blobId: 'blob-xz-2',
          size: 512,
          finalUrl: 'https://example.invalid/frida.xz',
        }),
        'compress.decompress': (params) => {
          const p = params as { outputFormat?: string; outputMode?: string; offset?: number; limit?: number };
          decompressCalls.push(p);
          if (p.outputFormat === 'raw' && p.outputMode === 'blob') {
            return { blobId: 'blob-raw-1', size: rawTotal, totalSize: rawTotal, rawSize: rawTotal, offset: 0, eof: true };
          }
          return {
            dataBase64: Buffer.from(elfHead).toString('base64'),
            totalSize: rawTotal,
            rawSize: rawTotal,
            offset: 0,
            eof: true,
          };
        },
        'blob.read': (params) => {
          const p = params as { blobId: string; offset?: number; limit?: number; encoding?: string };
          assert.equal(p.blobId, 'blob-raw-1');
          assert.equal(p.limit, FRIDA_PUSH_CHUNK_BYTES);
          assert.equal(p.encoding, 'base64');
          const offset = p.offset ?? 0;
          blobReadOffsets.push(offset);
          if (offset === 0) {
            return {
              blobId: 'blob-raw-1',
              size: rawTotal,
              sha256: '',
              contentType: 'application/octet-stream',
              offset: 0,
              length: FRIDA_PUSH_CHUNK_BYTES,
              eof: false,
              encoding: 'base64',
              data: chunk1,
            };
          }
          return {
            blobId: 'blob-raw-1',
            size: rawTotal,
            sha256: '',
            contentType: 'application/octet-stream',
            offset,
            length: 11,
            eof: true,
            encoding: 'base64',
            data: chunk2,
          };
        },
        'blob.delete': (params) => {
          deletedBlobs.push((params as { blobId: string }).blobId);
          return { deleted: true };
        },
        'emulator.pushFile': (params) => {
          const p = params as { remotePath: string; contentBase64: string };
          pushedFiles.push({ remotePath: p.remotePath, contentBase64: p.contentBase64 });
          return { pushed: true };
        },
        'emulator.shell': (params) => {
          const cmd = (params as { command: string }).command;
          if (cmd === 'id' || cmd.includes('su -c id')) return { output: 'uid=0(root)\n' };
          if (cmd.includes('if [ -x')) return { output: '' };
          if (cmd.includes('command -v gzip')) return { output: '' };
          if (cmd.includes(`${FRIDA_INJECT_REMOTE} --version`)) return { output: `${FRIDA_VERSION}\n` };
          return { output: '' };
        },
      },
      () => {
        ensureDeviceFridaInject({ id: 'emu-1' }, 'x86_64');
        assert.equal(decompressCalls.length, 2);
        assert.equal(decompressCalls[0].limit, 20);
        assert.equal(decompressCalls[1].outputFormat, 'raw');
        assert.equal(decompressCalls[1].outputMode, 'blob');
        assert.deepEqual(blobReadOffsets, [0, FRIDA_PUSH_CHUNK_BYTES]);
        assert.deepEqual(deletedBlobs.sort(), ['blob-raw-1', 'blob-xz-2']);
        assert.deepEqual(
          pushedFiles.map((f) => f.contentBase64),
          [chunk1, chunk2],
        );
      },
    );
  });

  it('parses Play Store library.db SQLite B-tree ownership rows in pure TS', () => {
    const rawDB = buildTestLibraryDB();
    const rows = parseLibraryDBBytes(rawDB);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].product, 'g1.basic.100gb');
    assert.equal(rows[0].token, 'tok-basic');
    assert.equal(rows[1].product, 'g1.pro.2tb');
    assert.equal(rows[1].token, 'tok-pro');
    assert.equal(rows[1].autoRenew, true);
    assert.equal(bestToken(rows, 'pro', 1701000000000), 'tok-pro');

    assert.equal(parseLibraryDBBytes(rawDB, 'USER@gmail.com').length, 2);
    assert.equal(parseLibraryDBBytes(rawDB, 'other@gmail.com').length, 0);
  });

  it('replaces billing.js CFG declaration cleanly without double-adding semicolon offset', () => {
    const src = '/* header */\nvar CFG = { old: true };\nfunction run() { return 1; }\n';
    const rendered = renderBillingJSSource(src, {
      products: ['g1.pro.2tb'],
      flow: [],
      globalUpdateMode: -1,
      module: '/data/local/tmp/mod.apk',
      queryOnly: true,
    });
    assert.ok(rendered.includes('/* header */'));
    assert.ok(rendered.includes('"g1.pro.2tb"'));
    assert.ok(rendered.includes('function run() { return 1; }'));
    assert.ok(!rendered.includes('old: true'));
  });

  it('assertCleanGeminiLibraryAccount propagates reader errors and rejects existing rows', () => {
    assert.throws(
      () =>
        assertCleanGeminiLibraryAccount({ id: 'emu-1' }, '直切', 'a@gmail.com', undefined, () => {
          throw new Error('adb pull failed');
        }),
      /adb pull failed/,
    );
    assert.throws(
      () =>
        assertCleanGeminiLibraryAccount({ id: 'emu-1' }, '直切', 'a@gmail.com', undefined, () => [
          {
            account: 'a@gmail.com',
            docId: 'subs:pkg:p1',
            product: 'p1',
            initMillis: 0,
            untilMillis: 0,
            autoRenew: true,
            token: 't',
            purchaseTime: 0,
            productIds: [],
            orderId: '',
            state: 0,
          },
        ]),
      /已有订阅，直切要求干净账号/,
    );
  });
});
