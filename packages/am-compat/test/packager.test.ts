import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import zlib from 'node:zlib';
import * as esbuild from 'esbuild';
import {
  REPO_ROOT,
  bundlePlugin,
  compilePluginEntry,
  crc32,
  ensureUiBuilt,
  packAmpluginZip,
  validateManifest,
} from '../../../scripts/build-plugins.mjs';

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

test('validateManifest enforces required fields, types, workbench pages, hooks, and audience normalization', () => {
  const valid = {
    schemaVersion: 1,
    id: 'sample',
    name: 'Sample Plugin',
    version: '1.0.0',
    description: 'desc',
    runtime: 'js',
    entry: 'plugin.js',
    audience: 'all',
    capabilities: ['runtime'],
    assets: ['assets/data.txt'],
    hooks: { tickIntervalSeconds: 0, onTaskFinished: false },
    workbench: {
      title: 'Sample',
      pages: [{ id: 'home', label: 'Home', entry: 'ui/index.html#home' }],
    },
  };
  assert.doesNotThrow(() => validateManifest(valid, 'sample'));
  assert.doesNotThrow(() => validateManifest({ ...valid, audience: '' }, 'sample'));
  assert.doesNotThrow(() => validateManifest({ ...valid, audience: 'admin_only' }, 'sample'));
  assert.doesNotThrow(() => validateManifest({ ...valid, audience: undefined }, 'sample'));

  // name / version
  assert.throws(() => validateManifest({ ...valid, name: '' }), /name/);
  assert.throws(() => validateManifest({ ...valid, name: '   ' }), /name/);
  assert.throws(() => validateManifest({ ...valid, name: undefined }), /name/);
  assert.throws(() => validateManifest({ ...valid, version: '' }), /version/);
  assert.throws(() => validateManifest({ ...valid, version: '  ' }), /version/);
  assert.throws(() => validateManifest({ ...valid, version: 123 }), /version/);

  // description / capabilities / assets
  assert.throws(() => validateManifest({ ...valid, description: 123 }), /description/);
  assert.throws(() => validateManifest({ ...valid, capabilities: ['ok', 42] }), /capabilities/);
  assert.throws(() => validateManifest({ ...valid, assets: 'assets/a.txt' }), /assets/);
  assert.throws(() => validateManifest({ ...valid, assets: [1] }), /assets/);

  // audience
  assert.throws(() => validateManifest({ ...valid, audience: 'public' }), /audience/);

  // workbench
  assert.throws(() => validateManifest({ ...valid, workbench: null }), /workbench/);
  assert.throws(() => validateManifest({ ...valid, workbench: { pages: [] } }), /workbench\.pages/);
  assert.throws(
    () =>
      validateManifest({
        ...valid,
        workbench: {
          pages: [
            { id: 'dup', label: 'A', entry: 'ui/index.html' },
            { id: 'dup', label: 'B', entry: 'ui/index.html' },
          ],
        },
      }),
    /Duplicate workbench page id/,
  );
  assert.throws(
    () =>
      validateManifest({
        ...valid,
        workbench: { pages: [{ id: 'p1', label: '', entry: 'ui/index.html' }] },
      }),
    /label/,
  );
  assert.throws(
    () =>
      validateManifest({
        ...valid,
        workbench: { pages: [{ id: 'p1', label: 'P1', entry: '' }] },
      }),
    /entry/,
  );

  // hooks
  assert.throws(() => validateManifest({ ...valid, hooks: 'bad' }), /hooks/);
  assert.throws(() => validateManifest({ ...valid, hooks: { tickIntervalSeconds: -1 } }), /tickIntervalSeconds/);
  assert.throws(() => validateManifest({ ...valid, hooks: { onTaskFinished: 'true' } }), /onTaskFinished/);
});

test('compilePluginEntry resolves entry relative to repoRoot even when cwd differs', async () => {
  const prevCwd = process.cwd();
  const otherCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'am-other-cwd-'));
  try {
    process.chdir(otherCwd);
    const compiled = await compilePluginEntry('plugins/workbuddy/src/index.ts', REPO_ROOT);
    assert.ok(compiled.length > 0);
  } finally {
    process.chdir(prevCwd);
    fs.rmSync(otherCwd, { recursive: true, force: true });
  }
});

test('ensureUiBuilt tracks fingerprints including nested src/dist and rejects stale dist on no-op build', () => {
  const uiDir = fs.mkdtempSync(path.join(os.tmpdir(), 'am-ui-build-test-'));
  try {
    fs.mkdirSync(path.join(uiDir, 'src', 'dist'), { recursive: true });
    fs.mkdirSync(path.join(uiDir, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(uiDir, 'package-lock.json'), '{"name":"ui","lockfileVersion":3}\n', 'utf8');
    fs.writeFileSync(path.join(uiDir, 'src', 'main.ts'), 'export const v = 1;\n', 'utf8');
    fs.writeFileSync(path.join(uiDir, 'src', 'dist', 'helper.txt'), 'v1\n', 'utf8');

    const calls: string[][] = [];
    const buildRunner = (_cmd: string, args: string[]) => {
      calls.push(args);
      if (args[0] === 'run' && args[1] === 'build') {
        fs.mkdirSync(path.join(uiDir, 'dist'), { recursive: true });
        fs.writeFileSync(path.join(uiDir, 'dist', 'index.html'), '<html>ok</html>\n', 'utf8');
      }
    };

    // Initial build runs install + build
    ensureUiBuilt(uiDir, false, buildRunner);
    assert.deepEqual(calls, [['ci'], ['run', 'build']]);
    assert.ok(fs.existsSync(path.join(uiDir, 'dist', '.build-stamp.json')));
    assert.ok(fs.existsSync(path.join(uiDir, 'node_modules', '.am-lock-sha256')));

    // Unchanged sources skip build
    calls.length = 0;
    ensureUiBuilt(uiDir, false, buildRunner);
    assert.deepEqual(calls, []);

    // Nested src/dist change triggers rebuild (B21)
    fs.writeFileSync(path.join(uiDir, 'src', 'dist', 'helper.txt'), 'v2\n', 'utf8');
    calls.length = 0;
    ensureUiBuilt(uiDir, false, buildRunner);
    assert.deepEqual(calls, [['run', 'build']]);

    // No-op build must NOT reuse stale dist/index.html and must restore old dist (B22)
    fs.writeFileSync(path.join(uiDir, 'src', 'main.ts'), 'export const v = 2;\n', 'utf8');
    assert.throws(
      () =>
        ensureUiBuilt(uiDir, false, () => {
          // intentional no-op build
        }),
      /UI build did not produce/,
    );
    assert.equal(
      fs.readFileSync(path.join(uiDir, 'dist', 'index.html'), 'utf8'),
      '<html>ok</html>\n',
      'failed build should restore previous dist directory',
    );

    // Lockfile change triggers npm ci again
    fs.writeFileSync(path.join(uiDir, 'package-lock.json'), '{"name":"ui","lockfileVersion":3,"rev":2}\n', 'utf8');
    calls.length = 0;
    ensureUiBuilt(uiDir, false, buildRunner);
    assert.deepEqual(calls, [['ci'], ['run', 'build']]);

    // Thenable runner is rejected
    assert.throws(
      () =>
        ensureUiBuilt(uiDir, true, () => Promise.resolve() as unknown as void),
      /Async UI build command runner is not supported/,
    );
  } finally {
    fs.rmSync(uiDir, { recursive: true, force: true });
  }
});

test('bundlePlugin rejects plugin with ui/ directory but missing manifest.workbench.pages', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'am-ui-manifest-test-'));
  try {
    const pluginDir = path.join(tmpRoot, 'plugins', 'demo');
    fs.mkdirSync(path.join(pluginDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(pluginDir, 'ui'), { recursive: true });
    fs.writeFileSync(
      path.join(pluginDir, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'demo',
        name: 'Demo',
        version: '1.0.0',
        description: 'Demo plugin',
        runtime: 'js',
        entry: 'plugin.js',
      }),
      'utf8',
    );
    fs.writeFileSync(path.join(pluginDir, 'src', 'index.ts'), 'am.register({ describe() { return {}; } });\n', 'utf8');

    await assert.rejects(
      () => bundlePlugin({ dir: 'demo', id: 'demo' }, { repoRoot: tmpRoot }),
      /manifest\.workbench\.pages/,
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
