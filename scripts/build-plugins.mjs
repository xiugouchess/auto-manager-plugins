import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');

export const MAX_BUNDLE_BYTES = 64 * 1024 * 1024;
export const MAX_BUNDLE_FILES = 2048;

const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const DOS_TIME_ZERO = 0x0000;
const DOS_DATE_2020_01_01 = ((2020 - 1980) << 9) | (1 << 5) | 1; // 0x5021
const UNIX_REGULAR_FILE_ATTRS = (0o100644 << 16) >>> 0;

/**
 * Canonical 14 official plugins (`dir -> id`, plus optional `uiDir`).
 */
export const OFFICIAL_PLUGINS = [
  { dir: 'workbuddy', id: 'workbuddy' },
  { dir: 'whatsapp', id: 'whatsapp' },
  { dir: 'x', id: 'x' },
  { dir: 'oracle', id: 'oracle' },
  { dir: 'intern', id: 'intern' },
  { dir: 'mirasim', id: 'mirasim' },
  { dir: 'grok', id: 'grok' },
  { dir: 'microsoft', id: 'microsoft' },
  { dir: 'nodefetch', id: 'node_fetch' },
  { dir: 'general_automation', id: 'general_automation' },
  { dir: 'public_welfare_automation', id: 'public_welfare_automation' },
  { dir: 'umgc', id: 'umgc' },
  { dir: 'openai', id: 'openai' },
  { dir: 'google', id: 'google', uiDir: 'plugins/google/ui' },
];

// Standard IEEE 802.3 CRC-32 lookup table.
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function validateBundlePath(rawName) {
  if (typeof rawName !== 'string' || rawName === '' || /[\\:\0]/.test(rawName) || rawName.startsWith('/')) {
    throw new Error(`Invalid bundle path: ${JSON.stringify(rawName)}`);
  }
  const parts = rawName.split('/');
  for (const part of parts) {
    if (part === '..') {
      throw new Error(`Bundle path traversal is not allowed: ${JSON.stringify(rawName)}`);
    }
  }
  const clean = path.posix.normalize(rawName);
  if (clean === '.' || clean === '' || clean.startsWith('../') || clean === '..') {
    throw new Error(`Invalid bundle path after normalization: ${JSON.stringify(rawName)}`);
  }
  return clean;
}

export function validateAssetPath(rawName) {
  const clean = validateBundlePath(String(rawName ?? '').trim());
  if (!clean.startsWith('assets/') || clean === 'assets') {
    throw new Error(`Asset path must be inside assets/: ${JSON.stringify(rawName)}`);
  }
  return clean;
}

export function validateUIPath(rawName) {
  const noHash = String(rawName ?? '').split('#')[0];
  const noQuery = noHash.split('?')[0];
  const decoded = decodeURIComponent(noQuery);
  const clean = validateBundlePath(decoded);
  if (!clean.startsWith('ui/')) {
    throw new Error(`UI path must be inside ui/: ${JSON.stringify(rawName)}`);
  }
  return clean;
}

export function validateManifest(manifest, expectedId) {
  if (!manifest || typeof manifest !== 'object') {
    throw new Error('manifest.json must be a JSON object');
  }
  if (manifest.schemaVersion !== 1) {
    throw new Error(`Unsupported manifest schemaVersion: ${manifest.schemaVersion}`);
  }
  if (typeof manifest.id !== 'string' || !PLUGIN_ID_PATTERN.test(manifest.id)) {
    throw new Error(`Invalid plugin id in manifest.json: ${JSON.stringify(manifest.id)}`);
  }
  if (expectedId && manifest.id !== expectedId) {
    throw new Error(`Manifest id ${JSON.stringify(manifest.id)} does not match expected ${JSON.stringify(expectedId)}`);
  }
  if (manifest.runtime !== 'js') {
    throw new Error(`Unsupported runtime ${JSON.stringify(manifest.runtime)}: only "js" is supported`);
  }
  if (manifest.entry !== 'plugin.js') {
    throw new Error(`Unsupported entry ${JSON.stringify(manifest.entry)}: expected "plugin.js"`);
  }
  if (manifest.audience !== undefined && manifest.audience !== 'all' && manifest.audience !== 'admin_only') {
    throw new Error(`Invalid audience ${JSON.stringify(manifest.audience)}`);
  }
}

/**
 * Pack deterministic standard ZIP (.amplugin) bytes purely in Node using raw deflate + CRC-32.
 * @param {Array<{ name: string, data: Uint8Array | Buffer | string }>} rawEntries
 * @returns {Buffer}
 */
export function packAmpluginZip(rawEntries) {
  if (!Array.isArray(rawEntries)) {
    throw new Error('entries must be an array');
  }
  if (rawEntries.length > MAX_BUNDLE_FILES) {
    throw new Error(`Bundle exceeds ${MAX_BUNDLE_FILES} files`);
  }

  const seen = new Set();
  let totalUncompressed = 0;
  const prepared = [];

  for (const entry of rawEntries) {
    const cleanName = validateBundlePath(entry.name);
    if (seen.has(cleanName)) {
      throw new Error(`Duplicate bundle entry: ${cleanName}`);
    }
    seen.add(cleanName);

    const dataBuf =
      typeof entry.data === 'string'
        ? Buffer.from(entry.data, 'utf8')
        : Buffer.isBuffer(entry.data)
          ? entry.data
          : Buffer.from(entry.data);

    if (dataBuf.length > MAX_BUNDLE_BYTES - totalUncompressed) {
      throw new Error('Bundle uncompressed contents exceed 64 MiB');
    }
    totalUncompressed += dataBuf.length;

    const nameBuf = Buffer.from(cleanName, 'utf8');
    const compressed = zlib.deflateRawSync(dataBuf);
    const sum = crc32(dataBuf);

    prepared.push({
      nameBuf,
      uncompressedSize: dataBuf.length >>> 0,
      compressed,
      compressedSize: compressed.length >>> 0,
      crc: sum,
    });
  }

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const item of prepared) {
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // Deflate
    localHeader.writeUInt16LE(DOS_TIME_ZERO, 10);
    localHeader.writeUInt16LE(DOS_DATE_2020_01_01, 12);
    localHeader.writeUInt32LE(item.crc, 14);
    localHeader.writeUInt32LE(item.compressedSize, 18);
    localHeader.writeUInt32LE(item.uncompressedSize, 22);
    localHeader.writeUInt16LE(item.nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, item.nameBuf, item.compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(0x0314, 4); // Unix + v2.0
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    centralHeader.writeUInt16LE(8, 10); // Deflate
    centralHeader.writeUInt16LE(DOS_TIME_ZERO, 12);
    centralHeader.writeUInt16LE(DOS_DATE_2020_01_01, 14);
    centralHeader.writeUInt32LE(item.crc, 16);
    centralHeader.writeUInt32LE(item.compressedSize, 20);
    centralHeader.writeUInt32LE(item.uncompressedSize, 24);
    centralHeader.writeUInt16LE(item.nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(UNIX_REGULAR_FILE_ATTRS, 38); // external attrs (regular file 0644)
    centralHeader.writeUInt32LE(offset >>> 0, 42);

    centralParts.push(centralHeader, item.nameBuf);
    offset += 30 + item.nameBuf.length + item.compressedSize;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(prepared.length, 8);
  eocd.writeUInt16LE(prepared.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length >>> 0, 12);
  eocd.writeUInt32LE(offset >>> 0, 16);
  eocd.writeUInt16LE(0, 20);

  const zipBuf = Buffer.concat([...localParts, centralDirBuf, eocd]);
  if (zipBuf.length > MAX_BUNDLE_BYTES) {
    throw new Error(`Output bundle exceeds 64 MiB (${zipBuf.length} bytes)`);
  }
  return zipBuf;
}

function assertRegularFileNoSymlink(filePath, rootDir) {
  const stat = fs.lstatSync(filePath);
  if (stat.isSymbolicLink()) {
    throw new Error(`Symbolic link is not allowed in bundle: ${filePath}`);
  }
  if (!stat.isFile()) {
    throw new Error(`Expected regular file in bundle: ${filePath}`);
  }
  if (rootDir) {
    const realRoot = fs.realpathSync(rootDir);
    const realFile = fs.realpathSync(filePath);
    if (realFile !== realRoot && !realFile.startsWith(realRoot + path.sep)) {
      throw new Error(`Path escapes plugin directory: ${filePath}`);
    }
  }
}

function walkRegularFiles(dirPath, baseDir = dirPath) {
  const out = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) {
      throw new Error(`Symbolic link in UI directory: ${full}`);
    }
    if (stat.isDirectory()) {
      out.push(...walkRegularFiles(full, baseDir));
    } else if (stat.isFile()) {
      const rel = path.relative(baseDir, full).split(path.sep).join('/');
      out.push({ full, rel });
    } else {
      throw new Error(`Non-regular file in UI directory: ${full}`);
    }
  }
  out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return out;
}

function ensureUiBuilt(uiDirAbs, rebuildUi) {
  const uiDistIndex = path.join(uiDirAbs, 'dist', 'index.html');
  if (!rebuildUi && fs.existsSync(uiDistIndex)) {
    return;
  }
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const nodeModules = path.join(uiDirAbs, 'node_modules');
  const lockFile = path.join(uiDirAbs, 'package-lock.json');
  console.log(`[ui] Building workbench UI in ${path.relative(REPO_ROOT, uiDirAbs)}...`);
  if (!fs.existsSync(nodeModules)) {
    execFileSync(npmCmd, [fs.existsSync(lockFile) ? 'ci' : 'install'], {
      cwd: uiDirAbs,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
  }
  execFileSync(npmCmd, ['run', 'build'], {
    cwd: uiDirAbs,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (!fs.existsSync(uiDistIndex)) {
    throw new Error(`UI build did not produce ${uiDistIndex}`);
  }
}

export async function compilePluginEntry(entryPath, repoRoot = REPO_ROOT) {
  const result = await esbuild.build({
    entryPoints: [entryPath],
    bundle: true,
    format: 'iife',
    target: 'es2020',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    write: false,
    minifySyntax: true,
    alias: {
      '@am/sdk': path.join(repoRoot, 'packages', 'am-sdk', 'src', 'index.ts'),
      '@am/compat': path.join(repoRoot, 'packages', 'am-compat', 'src', 'index.ts'),
    },
  });
  if (!result.outputFiles || result.outputFiles.length === 0) {
    throw new Error(`esbuild produced no output for ${entryPath}`);
  }
  const bytes = Buffer.from(result.outputFiles[0].contents);
  if (bytes.length === 0) {
    throw new Error(`Compiled plugin.js is empty for ${entryPath}`);
  }
  return bytes;
}

export async function bundlePlugin(spec, options = {}) {
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const distDir = options.distDir ?? path.join(repoRoot, 'dist');
  const rebuildUi = Boolean(options.rebuildUi);
  const channel = normalizeChannel(options.channel);

  const pluginDir = path.join(repoRoot, 'plugins', spec.dir);
  const manifestPath = path.join(pluginDir, 'manifest.json');
  const entryPath = path.join(pluginDir, 'src', 'index.ts');

  assertRegularFileNoSymlink(manifestPath, pluginDir);
  assertRegularFileNoSymlink(entryPath, pluginDir);

  const manifestBytes = fs.readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  validateManifest(manifest, spec.id);

  const packagedManifestBytes = channel
    ? Buffer.from(JSON.stringify({ ...manifest, channel }, null, 2) + '\n', 'utf8')
    : manifestBytes;

  const pluginJs = await compilePluginEntry(entryPath, repoRoot);

  const entries = [
    { name: 'manifest.json', data: packagedManifestBytes },
    { name: 'plugin.js', data: pluginJs },
  ];

  // Collect declared assets
  if (Array.isArray(manifest.assets)) {
    const seenAssets = new Set();
    const sortedAssets = manifest.assets.map((a) => validateAssetPath(a)).sort();
    for (const cleanAsset of sortedAssets) {
      if (seenAssets.has(cleanAsset)) {
        throw new Error(`Duplicate asset in manifest.assets: ${cleanAsset}`);
      }
      seenAssets.add(cleanAsset);
      const assetAbs = path.join(pluginDir, ...cleanAsset.split('/'));
      assertRegularFileNoSymlink(assetAbs, pluginDir);
      entries.push({ name: cleanAsset, data: fs.readFileSync(assetAbs) });
    }
  }

  // Collect workbench UI files if declared
  if (manifest.workbench && Array.isArray(manifest.workbench.pages) && manifest.workbench.pages.length > 0) {
    const uiDirRel = spec.uiDir ?? path.posix.join('plugins', spec.dir, 'ui');
    const uiDirAbs = path.resolve(repoRoot, uiDirRel);
    ensureUiBuilt(uiDirAbs, rebuildUi);
    const uiDistDir = path.join(uiDirAbs, 'dist');
    const uiStat = fs.lstatSync(uiDistDir);
    if (uiStat.isSymbolicLink() || !uiStat.isDirectory()) {
      throw new Error(`UI dist directory is invalid: ${uiDistDir}`);
    }
    const uiFiles = walkRegularFiles(uiDistDir);
    const packedUiPaths = new Set();
    for (const file of uiFiles) {
      const zipRel = validateBundlePath(`ui/${file.rel}`);
      packedUiPaths.add(zipRel);
      entries.push({ name: zipRel, data: fs.readFileSync(file.full) });
    }
    for (const page of manifest.workbench.pages) {
      const uiEntry = validateUIPath(page.entry);
      if (!packedUiPaths.has(uiEntry)) {
        throw new Error(`Workbench page entry ${JSON.stringify(page.entry)} (${uiEntry}) not found in UI dist`);
      }
    }
  }

  const zipBytes = packAmpluginZip(entries);
  fs.mkdirSync(distDir, { recursive: true });
  const outPath = path.join(distDir, `${spec.id}.amplugin`);
  const tmpPath = `${outPath}.tmp`;
  fs.writeFileSync(tmpPath, zipBytes);
  fs.renameSync(tmpPath, outPath);

  return {
    id: spec.id,
    dir: spec.dir,
    outPath,
    sizeBytes: zipBytes.length,
    entryCount: entries.length,
  };
}

function normalizeChannel(raw) {
  if (raw === undefined || raw === null || raw === '') return '';
  const value = String(raw).trim().toLowerCase();
  if (value !== 'latest' && value !== 'beta') {
    throw new Error(`Invalid channel ${JSON.stringify(raw)} (expected "latest" or "beta")`);
  }
  return value;
}

function parseCliArgs(argv) {
  let rebuildUi = false;
  let channel = '';
  const filters = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--rebuild-ui') {
      rebuildUi = true;
    } else if (arg.startsWith('--channel=')) {
      channel = normalizeChannel(arg.slice('--channel='.length));
    } else if (arg === '--channel') {
      channel = normalizeChannel(argv[++i]);
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      filters.push(arg);
    }
  }
  return { rebuildUi, channel, filters };
}

function selectPlugins(filters) {
  if (filters.length === 0) {
    return OFFICIAL_PLUGINS;
  }
  const selected = [];
  const seen = new Set();
  for (const token of filters) {
    const match = OFFICIAL_PLUGINS.find((p) => p.dir === token || p.id === token);
    if (!match) {
      const known = OFFICIAL_PLUGINS.map((p) => (p.dir === p.id ? p.id : `${p.dir}(${p.id})`)).join(', ');
      throw new Error(`Unknown plugin ${JSON.stringify(token)}. Known plugins: ${known}`);
    }
    if (!seen.has(match.id)) {
      seen.add(match.id);
      selected.push(match);
    }
  }
  return selected;
}

async function main() {
  const { rebuildUi, channel, filters } = parseCliArgs(process.argv.slice(2));
  const targets = selectPlugins(filters);
  const channelLabel = channel ? ` [channel=${channel}]` : '';
  console.log(`[build] Building and packing ${targets.length} plugin(s)${channelLabel}...`);
  for (const spec of targets) {
    const res = await bundlePlugin(spec, { rebuildUi, channel });
    console.log(`  -> ${res.dir} (${res.id}): dist/${res.id}.amplugin (${res.sizeBytes} bytes, ${res.entryCount} entries)`);
  }
  console.log(`[done] Built ${targets.length} plugin(s) successfully.`);
}

const isEntrypoint =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isEntrypoint) {
  main().catch((err) => {
    console.error(`[error] ${err?.stack || err}`);
    process.exit(1);
  });
}
