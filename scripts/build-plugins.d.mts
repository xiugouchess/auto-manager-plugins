export const REPO_ROOT: string;
export const MAX_BUNDLE_BYTES: number;
export const MAX_BUNDLE_FILES: number;

export interface OfficialPluginSpec {
  dir: string;
  id: string;
  uiDir?: string;
}

export const OFFICIAL_PLUGINS: OfficialPluginSpec[];

export function crc32(bytes: Uint8Array): number;
export function validateBundlePath(rawName: string): string;
export function validateAssetPath(rawName: string): string;
export function validateUIPath(rawName: string): string;
export function validateManifest(manifest: unknown, expectedId?: string): void;
export function packAmpluginZip(
  rawEntries: Array<{ name: string; data: Uint8Array | Buffer | string }>,
): Buffer;
export interface BundlePluginOptions {
  repoRoot?: string;
  distDir?: string;
  rebuildUi?: boolean;
  channel?: 'latest' | 'beta' | '';
  runCommand?: (
    command: string,
    args: string[],
    options: { cwd: string; stdio: 'inherit'; shell: boolean },
  ) => void;
}

export function ensureUiBuilt(
  uiDirAbs: string,
  rebuildUi?: boolean,
  runCommand?: BundlePluginOptions['runCommand'],
): void;
export function compilePluginEntry(entryPath: string, repoRoot?: string): Promise<Buffer>;
export function bundlePlugin(
  spec: OfficialPluginSpec,
  options?: BundlePluginOptions,
): Promise<{
  id: string;
  dir: string;
  outPath: string;
  sizeBytes: number;
  entryCount: number;
}>;
