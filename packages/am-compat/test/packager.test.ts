import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import zlib from 'node:zlib';
import * as esbuild from 'esbuild';
import { REPO_ROOT, crc32, packAmpluginZip } from '../../../scripts/build-plugins.mjs';

function parseZipEntries(zipBuf: Buffer): Array<{
  name: string;
  data: Buffer;
  versionMadeBy: number;
  externalAttrs: number;
}> {
  // Locate End of Central Directory (EOCD)
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= 0; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  assert.ok(eocdOffset >= 0, 'EOCD signature not found');

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);

  const out: Array<{
    name: string;
    data: Buffer;
    versionMadeBy: number;
    externalAttrs: number;
  }> = [];

  let cursor = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    assert.equal(zipBuf.readUInt32LE(cursor), 0x02014b50);
    const versionMadeBy = zipBuf.readUInt16LE(cursor + 4);
    const method = zipBuf.readUInt16LE(cursor + 10);
    assert.equal(method, 8);
    const expectedCrc = zipBuf.readUInt32LE(cursor + 16);
    const compressedSize = zipBuf.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuf.readUInt32LE(cursor + 24);
    const nameLen = zipBuf.readUInt16LE(cursor + 28);
    const extraLen = zipBuf.readUInt16LE(cursor + 30);
    const commentLen = zipBuf.readUInt16LE(cursor + 32);
    const externalAttrs = zipBuf.readUInt32LE(cursor + 38);
    const localOffset = zipBuf.readUInt32LE(cursor + 42);
    const name = zipBuf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');

    assert.equal(zipBuf.readUInt32LE(localOffset), 0x04034b50);
    const lfhNameLen = zipBuf.readUInt16LE(localOffset + 26);
    const lfhExtraLen = zipBuf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lfhNameLen + lfhExtraLen;
    const compressedSlice = zipBuf.subarray(dataStart, dataStart + compressedSize);
    const inflated = zlib.inflateRawSync(compressedSlice);

    assert.equal(inflated.length, uncompressedSize);
    assert.equal(crc32(inflated), expectedCrc);

    out.push({ name, data: inflated, versionMadeBy, externalAttrs });
    cursor += 46 + nameLen + extraLen + commentLen;
  }

  return out;
}

test('packAmpluginZip writes deterministic valid ZIP archives with regular file attributes', () => {
  const manifest = JSON.stringify({
    schemaVersion: 1,
    id: 'sample',
    name: 'Sample',
    version: '1.0.0',
    description: 'Sample plugin',
    runtime: 'js',
    entry: 'plugin.js',
  });
  const pluginJs = 'am.register({ describe() { return {}; } });\n';
  const emptyAsset = Buffer.alloc(0);

  const zipA = packAmpluginZip([
    { name: 'manifest.json', data: manifest },
    { name: 'plugin.js', data: pluginJs },
    { name: 'assets/empty.txt', data: emptyAsset },
  ]);
  const zipB = packAmpluginZip([
    { name: 'manifest.json', data: manifest },
    { name: 'plugin.js', data: pluginJs },
    { name: 'assets/empty.txt', data: emptyAsset },
  ]);

  assert.ok(zipA.equals(zipB), 'ZIP output must be deterministic');

  const parsed = parseZipEntries(zipA);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].name, 'manifest.json');
  assert.equal(parsed[0].data.toString('utf8'), manifest);
  assert.equal(parsed[1].name, 'plugin.js');
  assert.equal(parsed[1].data.toString('utf8'), pluginJs);
  assert.equal(parsed[2].name, 'assets/empty.txt');
  assert.equal(parsed[2].data.length, 0);

  for (const entry of parsed) {
    assert.equal(entry.versionMadeBy >> 8, 3);
    assert.equal((entry.externalAttrs >>> 16) & 0o170000, 0o100000);
  }

  assert.throws(() => packAmpluginZip([{ name: '../evil.js', data: 'x' }]));
  assert.throws(() =>
    packAmpluginZip([
      { name: 'manifest.json', data: 'a' },
      { name: 'manifest.json', data: 'b' },
    ]),
  );
});

test('esbuild bundles sample plugin importing @am/sdk and @am/compat with zero Node built-ins', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-bundle-test-'));
  try {
    const entryFile = path.join(tmpDir, 'index.ts');
    fs.writeFileSync(
      entryFile,
      `
import { registerPlugin, outcomeComplete } from '@am/sdk';
import {
  bytesToBase64,
  base64ToBytes,
  decodeQRCodeFromImageBytes,
  parseOtpAuthSecret,
  settingsSection,
  settingsField,
  SETTING_CONTROL,
  httpRequest,
  waitUntil,
} from '@am/compat';

registerPlugin({
  describe() {
    return {
      modules: [{ id: 'sample', name: 'Sample', defaultWorkflow: 'main' }],
      workflows: [
        {
          id: 'main',
          moduleId: 'sample',
          settingsSchema: [
            settingsSection({
              id: 's1',
              label: 'S1',
              items: [settingsField({ key: 'module.k', label: 'K', controlType: SETTING_CONTROL.TEXT })],
            }),
          ],
          nodes: [{ id: 'step1' }],
        },
      ],
      nodes: [{ id: 'step1', name: 'Step 1' }],
    };
  },
  executeNode() {
    const b64 = bytesToBase64(new Uint8Array([1, 2, 3]));
    const round = base64ToBytes(b64);
    const secret = parseOtpAuthSecret('otpauth://totp/Test?secret=JBSWY3DPEHPK3PXP');
    return outcomeComplete({
      len: round.length,
      secret,
      hasQrFn: typeof decodeQRCodeFromImageBytes === 'function',
      hasHttpFn: typeof httpRequest === 'function',
      hasWaitFn: typeof waitUntil === 'function',
    });
  },
});
`,
      'utf8',
    );

    const buildRes = await esbuild.build({
      entryPoints: [entryFile],
      bundle: true,
      format: 'iife',
      target: 'es2020',
      platform: 'neutral',
      mainFields: ['module', 'main'],
      write: false,
      minifySyntax: true,
      alias: {
        '@am/sdk': path.join(REPO_ROOT, 'packages', 'am-sdk', 'src', 'index.ts'),
        '@am/compat': path.join(REPO_ROOT, 'packages', 'am-compat', 'src', 'index.ts'),
      },
    });

    assert.equal(buildRes.outputFiles.length, 1);
    const bundledCode = buildRes.outputFiles[0].text;
    assert.ok(bundledCode.length > 0);

    // Ensure zero Node built-ins / Node-only globals leaked into bundle
    for (const forbidden of ['node:fs', 'node:path', 'node:crypto', 'node:zlib', 'require(']) {
      assert.equal(
        bundledCode.includes(forbidden),
        false,
        `Bundled plugin.js must not contain ${forbidden}`,
      );
    }

    // Execute the compiled IIFE inside a clean VM context (no Node globals like Buffer/process/require)
    const sandbox: Record<string, unknown> = {
      TextEncoder,
      TextDecoder,
      URL,
      URLSearchParams,
      atob,
      btoa,
      Uint8Array,
      Uint8ClampedArray,
      DataView,
      ArrayBuffer,
      Math,
      JSON,
      Object,
      Array,
      String,
      Number,
      Boolean,
      Error,
      TypeError,
      RangeError,
      RegExp,
      Set,
      Map,
      am: {
        register(def: unknown) {
          sandbox.plugin = def;
        },
      },
    };
    vm.runInNewContext(bundledCode, sandbox);
    const plugin = sandbox.plugin as {
      describe(): { workflows: Array<{ settingsSchema: Array<{ label: string }> }> };
      executeNode(req: unknown): { status: string; data: Record<string, unknown> };
    };
    assert.ok(plugin);
    assert.equal(plugin.describe().workflows[0].settingsSchema[0].label, 'S1');
    const out = plugin.executeNode({});
    assert.equal(out.status, 'complete');
    assert.deepEqual(JSON.parse(JSON.stringify(out.data)), {
      len: 3,
      secret: 'JBSWY3DPEHPK3PXP',
      hasQrFn: true,
      hasHttpFn: true,
      hasWaitFn: true,
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
