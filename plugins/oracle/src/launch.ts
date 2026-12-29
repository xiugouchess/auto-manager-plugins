import { AmError, NodeOutcome, outcomeComplete, outcomeFailed, outcomeSignal } from '@am/sdk';
import {
  buildProxyRequest as buildCommonProxyRequest,
  configHelpers,
  persistentDataGet,
  persistentDataUpdate,
  proxyReleaseLease,
  proxyReleaseTask,
  proxyReportResult,
  proxyResolveBrowser,
  randomHex,
  runtimeExportLine,
  runtimeLog,
  runtimeLogEvent,
  runtimeNow,
  runtimePatchModuleSettings,
  runtimeSetLastProxy,
  runtimeSetRunProxy,
  runtimeSleep,
} from '@am/compat';
import {
  LAUNCH_MAX_ARM_MEMORY_GB,
  LAUNCH_MAX_ARM_OCPUS,
  LAUNCH_MAX_BOOT_VOLUME_GB,
  LAUNCH_MAX_MULTI_AD_DELAY_SECONDS,
  LAUNCH_MAX_RETRY_SECONDS,
  LAUNCH_MIN_ARM_MEMORY_GB,
  LAUNCH_MIN_ARM_OCPUS,
  LAUNCH_MIN_BOOT_VOLUME_GB,
  LAUNCH_MIN_MULTI_AD_DELAY_SECONDS,
  LAUNCH_MIN_RETRY_SECONDS,
  LAUNCH_OS_DEBIAN_12,
  LAUNCH_OS_ORACLE_LINUX_8,
  LAUNCH_OS_ORACLE_LINUX_9,
  LAUNCH_OS_UBUNTU_22_04,
  LAUNCH_OS_UBUNTU_22_04_MINIMAL,
  LAUNCH_OS_UBUNTU_24_04,
  LAUNCH_OS_UBUNTU_24_04_MINIMAL,
  LAUNCH_SHAPE_TYPE_AMD,
  LAUNCH_SHAPE_TYPE_ARM,
  MODULE_SETTING_LAUNCH_AD,
  MODULE_SETTING_LAUNCH_BOOT_VOLUME_GB,
  MODULE_SETTING_LAUNCH_DISPLAY_NAME,
  MODULE_SETTING_LAUNCH_IMAGE_ID,
  MODULE_SETTING_LAUNCH_MEMORY_GB,
  MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED,
  MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS,
  MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS,
  MODULE_SETTING_LAUNCH_OCPUS,
  MODULE_SETTING_LAUNCH_OS_PRESET,
  MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS,
  MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS,
  MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS,
  MODULE_SETTING_LAUNCH_SHAPE_TYPE,
  MODULE_SETTING_LAUNCH_SSH_PRIVATE_KEY,
  MODULE_SETTING_LAUNCH_SSH_PUBLIC_KEY,
  MODULE_SETTING_LAUNCH_SUBNET_ID,
  MODULE_SETTING_OCI_COMPARTMENT_ID,
  MODULE_SETTING_OCI_FINGERPRINT,
  MODULE_SETTING_OCI_PRIVATE_KEY,
  MODULE_SETTING_OCI_REGION,
  MODULE_SETTING_OCI_TENANCY,
  MODULE_SETTING_OCI_USER,
  OCI_SHAPE_AMD_FREE,
  OCI_SHAPE_ARM_FREE,
  PERSISTENT_KEY_CACHED_RESOURCES,
  PERSISTENT_KEY_LAUNCHED_INSTANCE,
  PERSISTENT_KEY_PENDING_LAUNCH,
  RESULT_CODE_ALREADY_LAUNCHED,
  RUNTIME_STATE_FAILURE,
  RUNTIME_STATE_LAUNCH_ALREADY_DONE,
  RUNTIME_STATE_LAUNCH_ATTEMPT_COUNT,
  RUNTIME_STATE_LAUNCH_RESOURCES,
  RUNTIME_STATE_LAUNCH_SUCCEEDED,
  RUNTIME_STATE_PROXY,
  SIGNAL_ALREADY_LAUNCHED,
  SIGNAL_RETRY_LATER,
} from './contract.ts';
import { OciApiError, OciCredentials, normalizePrivateKeyPem, ociRequest } from './oci_client.ts';
import {
  ProxyBinding,
  TaskLike,
  clearRuntimeResources,
  errorMessageOf,
  loadRuntimeProxy,
  moduleBool,
  moduleNumber,
  moduleString,
  parentTaskId,
  saveRuntimeProxy,
  stateGet,
  stateSet,
  taskExecutionId,
  taskWorkerId,
} from './runtime.ts';
import { generateOpenSshEd25519KeyPair } from './ssh_key.ts';

export interface OsPresetSpec {
  id: string;
  label: string;
  operatingSystem: string;
  operatingSystemVersion: string;
  baseVersion: string;
  minimal: boolean;
  sshUsername: string;
}

export const LAUNCH_OS_PRESETS: ReadonlyArray<OsPresetSpec> = [
  {
    id: LAUNCH_OS_UBUNTU_24_04_MINIMAL,
    label: 'Ubuntu 24.04 Minimal',
    operatingSystem: 'Canonical Ubuntu',
    operatingSystemVersion: '24.04 Minimal',
    baseVersion: '24.04',
    minimal: true,
    sshUsername: 'ubuntu',
  },
  {
    id: LAUNCH_OS_UBUNTU_24_04,
    label: 'Ubuntu 24.04',
    operatingSystem: 'Canonical Ubuntu',
    operatingSystemVersion: '24.04',
    baseVersion: '24.04',
    minimal: false,
    sshUsername: 'ubuntu',
  },
  {
    id: LAUNCH_OS_UBUNTU_22_04_MINIMAL,
    label: 'Ubuntu 22.04 Minimal',
    operatingSystem: 'Canonical Ubuntu',
    operatingSystemVersion: '22.04 Minimal',
    baseVersion: '22.04',
    minimal: true,
    sshUsername: 'ubuntu',
  },
  {
    id: LAUNCH_OS_UBUNTU_22_04,
    label: 'Ubuntu 22.04',
    operatingSystem: 'Canonical Ubuntu',
    operatingSystemVersion: '22.04',
    baseVersion: '22.04',
    minimal: false,
    sshUsername: 'ubuntu',
  },
  {
    id: LAUNCH_OS_ORACLE_LINUX_9,
    label: 'Oracle Linux 9',
    operatingSystem: 'Oracle Linux',
    operatingSystemVersion: '9',
    baseVersion: '9',
    minimal: false,
    sshUsername: 'opc',
  },
  {
    id: LAUNCH_OS_ORACLE_LINUX_8,
    label: 'Oracle Linux 8',
    operatingSystem: 'Oracle Linux',
    operatingSystemVersion: '8',
    baseVersion: '8',
    minimal: false,
    sshUsername: 'opc',
  },
  {
    id: LAUNCH_OS_DEBIAN_12,
    label: 'Debian 12',
    operatingSystem: 'Debian',
    operatingSystemVersion: '12',
    baseVersion: '12',
    minimal: false,
    sshUsername: 'debian',
  },
];

export interface ValidatedLaunchInput {
  credentials: OciCredentials;
  shapeType: 'arm' | 'amd';
  shape: string;
  ocpus?: number;
  memoryInGBs?: number;
  bootVolumeSizeInGBs: number;
  osPreset: OsPresetSpec;
  displayName: string;
  manualAd: string;
  manualSubnetId: string;
  manualImageId: string;
  sshPublicKey: string;
  multiAdDelayEnabled: boolean;
  multiAdDelayMinSeconds: number;
  multiAdDelayMaxSeconds: number;
  retryUntilSuccess: boolean;
  retryMinSeconds: number;
  retryMaxSeconds: number;
}

export const LAUNCH_RESOURCE_REFRESH_COOLDOWN_MS = 10 * 60 * 1000;
export const LAUNCH_PENDING_RECONCILE_CLEAR_GRACE_MS = 60 * 1000;
export const LAUNCH_LOOP_PROGRESS_SLOT = 'oracle-launch-loop';
export const LAUNCH_RETRY_BATCH_ROUNDS = 50;
const MAX_SINGLE_SLEEP_MS = 600_000;

export interface CachedLaunchResources {
  fingerprint: string;
  availabilityDomains: string[];
  subnetId: string;
  imageId: string;
  imageName: string;
  cachedAt: number;
  lastRefreshAt?: number;
}

interface RuntimeLaunchResources extends CachedLaunchResources {
  fromCache?: boolean;
}

const LAUNCH_INTENT_TAG_KEY = 'autoManagerLaunchIntent';

export type PendingPatchSource = 'availabilityDomain' | 'subnetId' | 'imageId' | 'sshKeyPair';
const VALID_PENDING_PATCH_SOURCES: ReadonlySet<string> = new Set<PendingPatchSource>([
  'availabilityDomain',
  'subnetId',
  'imageId',
  'sshKeyPair',
]);

export interface PendingLaunchRecord {
  intentId: string;
  createdAt: number;
  region: string;
  tenancy: string;
  compartmentId: string;
  availabilityDomain: string;
  displayName: string;
  shape: string;
  ocpus?: number;
  memoryInGBs?: number;
  bootVolumeSizeInGBs: number;
  imageId: string;
  imageName?: string;
  subnetId: string;
  sshUsername: string;
  sshPublicKey: string;
  sshPrivateKey?: string;
  pendingPatchSources: PendingPatchSource[];
}

export interface LaunchedInstanceRecord {
  launched: true;
  instanceId: string;
  displayName: string;
  region: string;
  availabilityDomain: string;
  shape: string;
  ocpus?: number;
  memoryInGBs?: number;
  bootVolumeSizeInGBs: number;
  publicIp?: string;
  imageId: string;
  imageName?: string;
  subnetId: string;
  sshUsername: string;
  sshPublicKey: string;
  sshPrivateKey?: string;
  launchedAt: number;
  pendingPatchSources?: PendingPatchSource[];
  pendingPublicIpLookup?: boolean;
  tenancy?: string;
  compartmentId?: string;
}

export function resolveOsPreset(presetId: string): OsPresetSpec | undefined {
  return LAUNCH_OS_PRESETS.find((item) => item.id === presetId);
}

function nonEmptyString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function readPendingLaunchRecord(pd: Record<string, unknown> | undefined | null): PendingLaunchRecord | null {
  if (!pd || !(PERSISTENT_KEY_PENDING_LAUNCH in pd)) {
    return null;
  }
  const raw = pd[PERSISTENT_KEY_PENDING_LAUNCH];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AmError(
      'MALFORMED_PENDING_LAUNCH',
      '检测到损坏的待确认开机记录，已保留原状并停止；请先在 Oracle 控制台核实实例后再决定是否重置',
    );
  }
  const obj = raw as Record<string, unknown>;
  const intentId = nonEmptyString(obj.intentId);
  const region = nonEmptyString(obj.region).toLowerCase();
  const tenancy = nonEmptyString(obj.tenancy);
  const compartmentId = nonEmptyString(obj.compartmentId);
  const availabilityDomain = nonEmptyString(obj.availabilityDomain);
  const displayName = nonEmptyString(obj.displayName);
  const shape = nonEmptyString(obj.shape);
  const imageId = nonEmptyString(obj.imageId);
  const subnetId = nonEmptyString(obj.subnetId);
  const sshUsername = nonEmptyString(obj.sshUsername);
  const sshPublicKey = nonEmptyString(obj.sshPublicKey);
  const sshPrivateKey = nonEmptyString(obj.sshPrivateKey);
  const bootVolumeSizeInGBs = Number(obj.bootVolumeSizeInGBs);
  const createdAt = Number(obj.createdAt);
  const rawPatchSources = obj.pendingPatchSources;
  const patchSourcesValid =
    rawPatchSources === undefined ||
    (Array.isArray(rawPatchSources) &&
      rawPatchSources.every((item) => typeof item === 'string' && VALID_PENDING_PATCH_SOURCES.has(item.trim())));
  const normalizedPatchSources: PendingPatchSource[] = Array.isArray(rawPatchSources)
    ? rawPatchSources.map((item) => String(item).trim() as PendingPatchSource)
    : [];
  const sshProjectionMissing = normalizedPatchSources.includes('sshKeyPair') && !sshPrivateKey;

  if (
    !intentId ||
    !region ||
    !tenancy ||
    !compartmentId ||
    !availabilityDomain ||
    !displayName ||
    !shape ||
    !imageId ||
    !subnetId ||
    !sshUsername ||
    !sshPublicKey ||
    !Number.isFinite(bootVolumeSizeInGBs) ||
    bootVolumeSizeInGBs <= 0 ||
    !Number.isFinite(createdAt) ||
    createdAt <= 0 ||
    !patchSourcesValid ||
    sshProjectionMissing
  ) {
    throw new AmError(
      'MALFORMED_PENDING_LAUNCH',
      '检测到缺失关键字段的待确认开机记录，已保留原状并停止；请先在 Oracle 控制台核实实例后再决定是否重置',
    );
  }

  return {
    intentId,
    createdAt,
    region,
    tenancy,
    compartmentId,
    availabilityDomain,
    displayName,
    shape,
    ...(typeof obj.ocpus === 'number' && Number.isFinite(obj.ocpus) ? { ocpus: obj.ocpus } : {}),
    ...(typeof obj.memoryInGBs === 'number' && Number.isFinite(obj.memoryInGBs) ? { memoryInGBs: obj.memoryInGBs } : {}),
    bootVolumeSizeInGBs,
    imageId,
    ...(nonEmptyString(obj.imageName) ? { imageName: nonEmptyString(obj.imageName) } : {}),
    subnetId,
    sshUsername,
    sshPublicKey,
    ...(nonEmptyString(obj.sshPrivateKey) ? { sshPrivateKey: String(obj.sshPrivateKey) } : {}),
    pendingPatchSources: normalizedPatchSources,
  };
}

export function readLaunchedInstanceRecord(pd: Record<string, unknown> | undefined | null): LaunchedInstanceRecord | null {
  const raw = pd?.[PERSISTENT_KEY_LAUNCHED_INSTANCE];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (obj.launched !== true || typeof obj.instanceId !== 'string' || obj.instanceId.trim() === '') {
    return null;
  }
  return obj as unknown as LaunchedInstanceRecord;
}

export function readCachedLaunchResources(pd: Record<string, unknown> | undefined | null): CachedLaunchResources | null {
  const raw = pd?.[PERSISTENT_KEY_CACHED_RESOURCES];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const ads = Array.isArray(obj.availabilityDomains)
    ? obj.availabilityDomains.map((v) => String(v ?? '').trim()).filter(Boolean)
    : [];
  const fingerprint = typeof obj.fingerprint === 'string' ? obj.fingerprint.trim() : '';
  const subnetId = typeof obj.subnetId === 'string' ? obj.subnetId.trim() : '';
  const imageId = typeof obj.imageId === 'string' ? obj.imageId.trim() : '';
  if (!fingerprint || ads.length === 0 || !subnetId || !imageId) {
    return null;
  }
  const lastRefreshAt = Number(obj.lastRefreshAt ?? 0) || 0;
  return {
    fingerprint,
    availabilityDomains: ads,
    subnetId,
    imageId,
    imageName: typeof obj.imageName === 'string' ? obj.imageName.trim() : '',
    cachedAt: Number(obj.cachedAt ?? 0) || 0,
    ...(lastRefreshAt > 0 ? { lastRefreshAt } : {}),
  };
}

export function computeLaunchResourceFingerprint(input: ValidatedLaunchInput): string {
  const payload = JSON.stringify({
    tenancy: input.credentials.tenancy,
    compartmentId: input.credentials.compartmentId,
    region: input.credentials.region,
    shape: input.shape,
    osPreset: input.osPreset.id,
    manualAd: input.manualAd,
    manualSubnetId: input.manualSubnetId,
    manualImageId: input.manualImageId,
  });
  return am.crypto.hash({ algorithm: 'sha256', data: payload, outputEncoding: 'hex' }).digest;
}

function isValidOpenSshPublicKey(key: string): boolean {
  const firstLine = key.split(/\r?\n/)[0]?.trim() ?? '';
  return /^(ssh-(ed25519|rsa|dss)|ecdsa-sha2-nistp(256|384|521)|sk-(ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com)\s+[A-Za-z0-9+/=]+/.test(
    firstLine,
  );
}

export function validateLaunchInput(task: TaskLike): ValidatedLaunchInput {
  const user = moduleString(task, MODULE_SETTING_OCI_USER);
  if (!user) throw new AmError('MISSING_INPUT', '请填写 Oracle 用户 OCID（user）');

  const fingerprint = moduleString(task, MODULE_SETTING_OCI_FINGERPRINT);
  if (!fingerprint) throw new AmError('MISSING_INPUT', '请填写 Oracle API 密钥指纹（fingerprint）');

  const tenancy = moduleString(task, MODULE_SETTING_OCI_TENANCY);
  if (!tenancy) throw new AmError('MISSING_INPUT', '请填写 Oracle 租户 OCID（tenancy）');

  const region = moduleString(task, MODULE_SETTING_OCI_REGION).toLowerCase();
  if (!region) throw new AmError('MISSING_INPUT', '请填写 Oracle 区域（region，如 us-sanjose-1）');
  if (!/^[a-z0-9-]+$/.test(region)) {
    throw new AmError('INVALID_REGION', `Oracle 区域格式无效: ${region}`);
  }

  const privateKeyPem = normalizePrivateKeyPem(moduleString(task, MODULE_SETTING_OCI_PRIVATE_KEY));
  const compartmentId = moduleString(task, MODULE_SETTING_OCI_COMPARTMENT_ID) || tenancy;

  const shapeTypeRaw = moduleString(task, MODULE_SETTING_LAUNCH_SHAPE_TYPE).toLowerCase();
  if (shapeTypeRaw !== LAUNCH_SHAPE_TYPE_ARM && shapeTypeRaw !== LAUNCH_SHAPE_TYPE_AMD) {
    throw new AmError('INVALID_SHAPE_TYPE', `不支持的实例机型类型: ${shapeTypeRaw || '(空)'}`);
  }
  const shapeType = shapeTypeRaw as 'arm' | 'amd';
  const shape = shapeType === LAUNCH_SHAPE_TYPE_ARM ? OCI_SHAPE_ARM_FREE : OCI_SHAPE_AMD_FREE;

  let ocpus: number | undefined;
  let memoryInGBs: number | undefined;
  if (shapeType === LAUNCH_SHAPE_TYPE_ARM) {
    const rawOcpus = moduleNumber(task, MODULE_SETTING_LAUNCH_OCPUS);
    if (!Number.isInteger(rawOcpus) || rawOcpus < LAUNCH_MIN_ARM_OCPUS || rawOcpus > LAUNCH_MAX_ARM_OCPUS) {
      throw new AmError(
        'INVALID_ARM_OCPUS',
        `ARM 免费机型核心数必须为 ${LAUNCH_MIN_ARM_OCPUS}–${LAUNCH_MAX_ARM_OCPUS} 之间的整数`,
      );
    }
    const rawMem = moduleNumber(task, MODULE_SETTING_LAUNCH_MEMORY_GB);
    if (!Number.isInteger(rawMem) || rawMem < LAUNCH_MIN_ARM_MEMORY_GB || rawMem > LAUNCH_MAX_ARM_MEMORY_GB) {
      throw new AmError(
        'INVALID_ARM_MEMORY',
        `ARM 免费机型内存必须为 ${LAUNCH_MIN_ARM_MEMORY_GB}–${LAUNCH_MAX_ARM_MEMORY_GB} GB 之间的整数`,
      );
    }
    ocpus = rawOcpus;
    memoryInGBs = rawMem;
  }

  const bootVolumeSizeInGBs = moduleNumber(task, MODULE_SETTING_LAUNCH_BOOT_VOLUME_GB);
  if (
    !Number.isInteger(bootVolumeSizeInGBs) ||
    bootVolumeSizeInGBs < LAUNCH_MIN_BOOT_VOLUME_GB ||
    bootVolumeSizeInGBs > LAUNCH_MAX_BOOT_VOLUME_GB
  ) {
    throw new AmError(
      'INVALID_BOOT_VOLUME',
      `引导卷硬盘大小必须为 ${LAUNCH_MIN_BOOT_VOLUME_GB}–${LAUNCH_MAX_BOOT_VOLUME_GB} GB 之间的整数`,
    );
  }

  const osPresetId = moduleString(task, MODULE_SETTING_LAUNCH_OS_PRESET);
  const osPreset = resolveOsPreset(osPresetId);
  if (!osPreset) {
    throw new AmError('INVALID_OS_PRESET', `不支持的系统镜像预设: ${osPresetId || '(空)'}`);
  }

  const manualAd = moduleString(task, MODULE_SETTING_LAUNCH_AD);
  const manualSubnetId = moduleString(task, MODULE_SETTING_LAUNCH_SUBNET_ID);
  const manualImageId = moduleString(task, MODULE_SETTING_LAUNCH_IMAGE_ID);
  const sshPublicKey = moduleString(task, MODULE_SETTING_LAUNCH_SSH_PUBLIC_KEY);
  if (sshPublicKey !== '' && !isValidOpenSshPublicKey(sshPublicKey)) {
    throw new AmError('INVALID_SSH_PUBLIC_KEY', 'SSH 公钥格式无效，需以 ssh-ed25519 / ssh-rsa / ecdsa-sha2- 开头');
  }

  const customName = moduleString(task, MODULE_SETTING_LAUNCH_DISPLAY_NAME);
  const defaultName =
    shapeType === LAUNCH_SHAPE_TYPE_ARM
      ? `oracle-arm-${ocpus}c${memoryInGBs}g`
      : 'oracle-amd-micro';

  const multiAdDelayEnabled = moduleBool(task, MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED);
  const multiAdDelayMinSeconds = moduleNumber(task, MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS);
  const multiAdDelayMaxSeconds = moduleNumber(task, MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS);
  if (multiAdDelayEnabled) {
    if (
      !Number.isFinite(multiAdDelayMinSeconds) ||
      multiAdDelayMinSeconds < LAUNCH_MIN_MULTI_AD_DELAY_SECONDS ||
      multiAdDelayMinSeconds > LAUNCH_MAX_MULTI_AD_DELAY_SECONDS
    ) {
      throw new AmError(
        'INVALID_MULTI_AD_DELAY',
        `多区域防并发最小间隔秒数必须为 ${LAUNCH_MIN_MULTI_AD_DELAY_SECONDS}–${LAUNCH_MAX_MULTI_AD_DELAY_SECONDS} 之间的有效数字`,
      );
    }
    if (
      !Number.isFinite(multiAdDelayMaxSeconds) ||
      multiAdDelayMaxSeconds <= 0 ||
      multiAdDelayMaxSeconds > LAUNCH_MAX_MULTI_AD_DELAY_SECONDS
    ) {
      throw new AmError(
        'INVALID_MULTI_AD_DELAY',
        `多区域防并发最大间隔秒数必须为大于 0 且不超过 ${LAUNCH_MAX_MULTI_AD_DELAY_SECONDS} 的有效数字`,
      );
    }
    if (multiAdDelayMaxSeconds < multiAdDelayMinSeconds) {
      throw new AmError('INVALID_MULTI_AD_DELAY', '多区域防并发最大间隔秒数不能小于最小间隔秒数');
    }
  }

  const retryUntilSuccess = moduleBool(task, MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS);
  const retryMinSeconds = moduleNumber(task, MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS);
  const retryMaxSeconds = moduleNumber(task, MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS);
  if (retryUntilSuccess) {
    if (
      !Number.isFinite(retryMinSeconds) ||
      retryMinSeconds < LAUNCH_MIN_RETRY_SECONDS ||
      retryMinSeconds > LAUNCH_MAX_RETRY_SECONDS
    ) {
      throw new AmError(
        'INVALID_RETRY_INTERVAL',
        `持续重试轮次最小间隔必须为 ${LAUNCH_MIN_RETRY_SECONDS}–${LAUNCH_MAX_RETRY_SECONDS} 之间的有效数字`,
      );
    }
    if (
      !Number.isFinite(retryMaxSeconds) ||
      retryMaxSeconds < LAUNCH_MIN_RETRY_SECONDS ||
      retryMaxSeconds > LAUNCH_MAX_RETRY_SECONDS
    ) {
      throw new AmError(
        'INVALID_RETRY_INTERVAL',
        `持续重试轮次最大间隔必须为 ${LAUNCH_MIN_RETRY_SECONDS}–${LAUNCH_MAX_RETRY_SECONDS} 之间的有效数字`,
      );
    }
    if (retryMaxSeconds < retryMinSeconds) {
      throw new AmError('INVALID_RETRY_INTERVAL', '持续重试轮次最大间隔不能小于最小间隔');
    }
  }

  return {
    credentials: {
      user,
      fingerprint,
      tenancy,
      region,
      privateKeyPem,
      compartmentId,
    },
    shapeType,
    shape,
    ocpus,
    memoryInGBs,
    bootVolumeSizeInGBs,
    osPreset,
    displayName: customName || defaultName,
    manualAd,
    manualSubnetId,
    manualImageId,
    sshPublicKey,
    multiAdDelayEnabled,
    multiAdDelayMinSeconds: Number.isFinite(multiAdDelayMinSeconds) ? multiAdDelayMinSeconds : 0,
    multiAdDelayMaxSeconds: Number.isFinite(multiAdDelayMaxSeconds) ? multiAdDelayMaxSeconds : 0,
    retryUntilSuccess,
    retryMinSeconds: Number.isFinite(retryMinSeconds) ? retryMinSeconds : 0,
    retryMaxSeconds: Number.isFinite(retryMaxSeconds) ? retryMaxSeconds : 0,
  };
}

export function pickRandomDelayMs(minSeconds: number, maxSeconds: number): number {
  const minMs = Math.max(0, Math.round(minSeconds * 1000));
  const maxMs = Math.max(0, Math.round(maxSeconds * 1000));
  if (maxMs <= minMs) {
    return minMs;
  }
  const span = maxMs - minMs + 1;
  const hex = am.crypto.randomBytes({ size: 4, encoding: 'hex' }).data;
  const rand = Number.parseInt(hex.slice(0, 8), 16) >>> 0;
  return minMs + (rand % span);
}

export function sleepChunked(totalMs: number): void {
  let remaining = Math.max(0, Math.round(totalMs));
  while (remaining > 0) {
    const step = Math.min(remaining, MAX_SINGLE_SLEEP_MS);
    runtimeSleep(step);
    remaining -= step;
  }
}

function formatDelaySeconds(ms: number): string {
  const sec = ms / 1000;
  return Number.isInteger(sec) ? String(sec) : sec.toFixed(1);
}

function logLaunchProgress(level: 'info' | 'warn' | 'error', message: string): void {
  runtimeLogEvent({
    level,
    message,
    kind: 'progress',
    slot: LAUNCH_LOOP_PROGRESS_SLOT,
    overviewMessage: message,
  });
}

function readLaunchAttemptCount(): number {
  const raw = stateGet(RUNTIME_STATE_LAUNCH_ATTEMPT_COUNT);
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function saveLaunchAttemptCount(count: number): void {
  stateSet(RUNTIME_STATE_LAUNCH_ATTEMPT_COUNT, String(Math.max(0, Math.trunc(count))));
}

function saveLaunchResources(res: RuntimeLaunchResources): void {
  stateSet(RUNTIME_STATE_LAUNCH_RESOURCES, JSON.stringify(res));
}

function loadLaunchResources(): RuntimeLaunchResources | undefined {
  const raw = stateGet(RUNTIME_STATE_LAUNCH_RESOURCES);
  if (!raw) return undefined;
  return JSON.parse(raw) as RuntimeLaunchResources;
}

function launchResourcesEqual(a: CachedLaunchResources, b: CachedLaunchResources): boolean {
  return (
    a.subnetId === b.subnetId &&
    a.imageId === b.imageId &&
    a.availabilityDomains.length === b.availabilityDomains.length &&
    a.availabilityDomains.every((ad, idx) => ad === b.availabilityDomains[idx])
  );
}

function exportLaunchedInstanceInfo(record: LaunchedInstanceRecord): string {
  const armSpec =
    record.ocpus && record.memoryInGBs ? ` (${record.ocpus}C/${record.memoryInGBs}G)` : '';
  const summaryLine =
    `Oracle开机成功 | id=${record.instanceId} | name=${record.displayName} | region=${record.region} | ad=${record.availabilityDomain} | ` +
    `shape=${record.shape}${armSpec} | disk=${record.bootVolumeSizeInGBs}GB | user=${record.sshUsername} | ip=${record.publicIp || '分配中'}`;
  runtimeExportLine(summaryLine);
  if (record.sshPrivateKey) {
    runtimeExportLine(`Oracle自动生成SSH公钥(${record.instanceId}): ${record.sshPublicKey}`);
    runtimeExportLine(`Oracle自动生成SSH私钥(${record.instanceId}):\n${record.sshPrivateKey}`);
  }
  return summaryLine;
}

export function executeLaunchInitialize(task: TaskLike): NodeOutcome {
  clearRuntimeResources();

  const pd = persistentDataGet();
  const pending = readPendingLaunchRecord(pd);
  if (pending) {
    const input = validateLaunchInput(task);
    ensureSameLaunchSource(input.credentials, pending.region, pending.tenancy, pending.compartmentId, '待确认开机记录');
    runtimeLog(
      'info',
      `检测到待确认开机记录（intent=${pending.intentId}，区域=${pending.region}，AD=${pending.availabilityDomain}），将跳过资源探测并只读对账，绝不重发创建。`,
    );
    return outcomeComplete();
  }

  const existing = readLaunchedInstanceRecord(pd);
  if (existing) {
    const hasPendingIp = Boolean(existing.pendingPublicIpLookup);
    const hasPendingPatch = Boolean(existing.pendingPatchSources && existing.pendingPatchSources.length > 0);
    if (!hasPendingIp && !hasPendingPatch) {
      stateSet(RUNTIME_STATE_LAUNCH_ALREADY_DONE, 'true');
      const specText =
        existing.ocpus && existing.memoryInGBs ? ` (${existing.ocpus}C/${existing.memoryInGBs}G)` : '';
      const ipText = existing.publicIp ? `，公网IP: ${existing.publicIp}` : '';
      const summary = `已存在本地开机记录，跳过远端开机：实例=${existing.instanceId}，机型=${existing.shape}${specText}，区域=${existing.region}，AD=${existing.availabilityDomain}${ipText}`;
      runtimeLog('info', summary);
      exportLaunchedInstanceInfo(existing);
      return outcomeSignal(
        SIGNAL_ALREADY_LAUNCHED,
        { instanceId: existing.instanceId, publicIp: existing.publicIp ?? '' },
        { resultCode: RESULT_CODE_ALREADY_LAUNCHED, resultMessage: summary },
      );
    }

    if (hasPendingIp) {
      const input = validateLaunchInput(task);
      const srcRegion = nonEmptyString(existing.region).toLowerCase();
      const srcTenancy = nonEmptyString(existing.tenancy);
      const srcCompartment = nonEmptyString(existing.compartmentId);
      if (!srcRegion || !srcTenancy || !srcCompartment) {
        throw new AmError(
          'LAUNCH_RECOVERY_SOURCE_MISSING',
          '成功开机记录仍有公网 IP 查询待办，但缺少来源 region/tenancy/compartmentId，已保留待办并停止',
        );
      }
      ensureSameLaunchSource(input.credentials, srcRegion, srcTenancy, srcCompartment, '待补查公网 IP 记录');
      runtimeLog('info', `检测到已完成开机但公网 IP 尚未补查（实例=${existing.instanceId}），将按本轮代理只读补查并补写设置。`);
      return outcomeComplete();
    }

    // Only config patch backfill remains: pure local operation, zero proxy acquisition needed.
    const completed = finishLaunchedInstanceRecord(existing, undefined, undefined);
    stateSet(RUNTIME_STATE_LAUNCH_ALREADY_DONE, 'true');
    const summary = `已存在本地开机记录并完成待补配置写入，跳过远端开机：实例=${completed.instanceId}`;
    runtimeLog('info', summary);
    exportLaunchedInstanceInfo(completed);
    return outcomeSignal(
      SIGNAL_ALREADY_LAUNCHED,
      { instanceId: completed.instanceId, publicIp: completed.publicIp ?? '' },
      { resultCode: RESULT_CODE_ALREADY_LAUNCHED, resultMessage: summary },
    );
  }

  const input = validateLaunchInput(task);
  const specText =
    input.shapeType === LAUNCH_SHAPE_TYPE_ARM
      ? `${input.shape} (${input.ocpus}C/${input.memoryInGBs}G)`
      : input.shape;
  const delayText = input.multiAdDelayEnabled
    ? `，多区域防并发=开启(${input.multiAdDelayMinSeconds}–${input.multiAdDelayMaxSeconds}秒)`
    : '';
  const retryText = input.retryUntilSuccess
    ? `，持续重试=开启(${input.retryMinSeconds}–${input.retryMaxSeconds}秒)`
    : '';
  runtimeLog(
    'info',
    `初始化 Oracle 开机参数：区域=${input.credentials.region}，机型=${specText}，硬盘=${input.bootVolumeSizeInGBs}GB，系统=${input.osPreset.label}${delayText}${retryText}`,
  );
  return outcomeComplete();
}

export function executeLaunchAcquireProxy(task: TaskLike): NodeOutcome {
  const proxyCfg = (task.config?.proxy as Record<string, unknown> | undefined) ?? {};
  const proxySource = configHelpers.getString(proxyCfg, 'source', 'none').toLowerCase() || 'none';
  if (proxySource === 'none') {
    runtimeLog('info', '代理来源为关闭，使用默认出网通道访问 Oracle API。');
    return outcomeComplete();
  }

  const workerId = taskWorkerId(task);
  const pId = parentTaskId(task) || workerId;
  const execId = taskExecutionId(task);
  const req = buildCommonProxyRequest({
    taskId: workerId,
    parentTaskId: pId,
    workerId,
    runId: execId,
    allocationScope: pId,
    proxyConfig: proxyCfg,
    lastProxy: task.lastProxy ?? null,
  });
  const binding = proxyResolveBrowser(req) as ProxyBinding;
  if (!binding.enabled) {
    throw new AmError('MISSING_PROXY', 'Oracle 开机未获取到可用代理');
  }
  saveRuntimeProxy(binding);
  runtimeSetRunProxy(binding as Record<string, unknown>);
  return outcomeComplete();
}

interface OciAvailabilityDomainItem {
  name?: string;
}

interface OciSubnetItem {
  id?: string;
  displayName?: string;
  lifecycleState?: string;
  prohibitPublicIpOnVnic?: boolean;
}

interface OciImageItem {
  id?: string;
  displayName?: string;
  operatingSystem?: string;
  operatingSystemVersion?: string;
  lifecycleState?: string;
}

export function selectPublicSubnet(subnets: OciSubnetItem[]): OciSubnetItem | undefined {
  const candidates = subnets.filter((item) => {
    if (!item?.id) return false;
    const state = String(item.lifecycleState ?? '').toUpperCase();
    if (state && state !== 'AVAILABLE') return false;
    return item.prohibitPublicIpOnVnic !== true;
  });
  if (candidates.length === 0) return undefined;
  const preferred = candidates.find((item) => !/private/i.test(String(item.displayName ?? '')));
  return preferred ?? candidates[0];
}

export function selectBestImage(images: OciImageItem[], preset: OsPresetSpec): OciImageItem | undefined {
  const available = images.filter((item) => {
    if (!item?.id) return false;
    const state = String(item.lifecycleState ?? '').toUpperCase();
    return !state || state === 'AVAILABLE';
  });
  if (available.length === 0) return undefined;
  const baseVer = preset.baseVersion.toLowerCase();
  const osLower = preset.operatingSystem.toLowerCase();
  const matching = available.filter((item) => {
    const itemOs = String(item.operatingSystem ?? '').toLowerCase();
    const itemVer = String(item.operatingSystemVersion ?? '').toLowerCase();
    const displayName = String(item.displayName ?? '');
    const displayLower = displayName.toLowerCase();
    const osOk = itemOs === osLower || itemOs.includes(osLower);
    const verOk =
      itemVer === baseVer ||
      itemVer.startsWith(`${baseVer}.`) ||
      itemVer.startsWith(`${baseVer} `) ||
      itemVer.startsWith(`${baseVer}-`) ||
      displayLower.includes(`-${baseVer}-`) ||
      displayLower.includes(` ${baseVer} `);
    if (!osOk || !verOk) {
      return false;
    }
    const isMinimal = /\bminimal\b/i.test(itemVer) || /\bminimal\b/i.test(displayName);
    return isMinimal === preset.minimal;
  });
  if (matching.length === 0) {
    return undefined;
  }
  const general = matching.find((item) => {
    const combined = `${String(item.displayName ?? '')} ${String(item.operatingSystemVersion ?? '')}`;
    return !/\b(gpu|hpc|ml|ai|oke|cuda|rocm)\b/i.test(combined);
  });
  return general ?? matching[0];
}

function discoverAndCacheLaunchResources(
  input: ValidatedLaunchInput,
  fingerprint: string,
  proxy: ProxyBinding | undefined,
  lastRefreshAt?: number,
): CachedLaunchResources {
  const { credentials } = input;

  let availabilityDomains: string[];
  if (input.manualAd) {
    availabilityDomains = [input.manualAd];
  } else {
    const adResp = ociRequest<OciAvailabilityDomainItem[]>({
      credentials,
      method: 'GET',
      service: 'identity',
      path: `/20160918/availabilityDomains?compartmentId=${encodeURIComponent(credentials.tenancy)}`,
      proxy,
    });
    availabilityDomains = (Array.isArray(adResp.data) ? adResp.data : [])
      .map((item) => String(item?.name ?? '').trim())
      .filter(Boolean);
    if (availabilityDomains.length === 0) {
      throw new AmError('NO_AVAILABILITY_DOMAINS', `区域 ${credentials.region} 未查询到任何可用区（AD）`);
    }
  }

  let subnetId = input.manualSubnetId;
  if (!subnetId) {
    const subnetResp = ociRequest<OciSubnetItem[]>({
      credentials,
      method: 'GET',
      service: 'iaas',
      path: `/20160918/subnets?compartmentId=${encodeURIComponent(credentials.compartmentId)}`,
      proxy,
    });
    const chosen = selectPublicSubnet(Array.isArray(subnetResp.data) ? subnetResp.data : []);
    if (!chosen?.id) {
      throw new AmError(
        'NO_PUBLIC_SUBNET',
        `未在区域 ${credentials.region} 找到可用公网子网，请先在 Oracle Cloud 控制台创建 VCN/公网子网或手动填写子网 OCID`,
      );
    }
    subnetId = chosen.id;
  }

  let imageId = input.manualImageId;
  let imageName = input.manualImageId ? '自定义镜像' : '';
  if (!imageId) {
    const queryBase =
      `/20160918/images?compartmentId=${encodeURIComponent(credentials.compartmentId)}` +
      `&operatingSystem=${encodeURIComponent(input.osPreset.operatingSystem)}` +
      `&shape=${encodeURIComponent(input.shape)}` +
      `&sortBy=TIMECREATED&sortOrder=DESC`;

    const exactResp = ociRequest<OciImageItem[]>({
      credentials,
      method: 'GET',
      service: 'iaas',
      path: `${queryBase}&operatingSystemVersion=${encodeURIComponent(input.osPreset.operatingSystemVersion)}&limit=20`,
      proxy,
    });
    let chosenImage = selectBestImage(Array.isArray(exactResp.data) ? exactResp.data : [], input.osPreset);
    if (!chosenImage) {
      const relaxedResp = ociRequest<OciImageItem[]>({
        credentials,
        method: 'GET',
        service: 'iaas',
        path: `${queryBase}&limit=50`,
        proxy,
      });
      chosenImage = selectBestImage(Array.isArray(relaxedResp.data) ? relaxedResp.data : [], input.osPreset);
    }

    if (!chosenImage?.id) {
      throw new AmError(
        'NO_COMPATIBLE_IMAGE',
        `未找到兼容 ${input.shape} 的 ${input.osPreset.label} 官方镜像，请切换系统预设或手动填写镜像 OCID`,
      );
    }
    imageId = chosenImage.id;
    imageName = String(chosenImage.displayName ?? '').trim() || input.osPreset.label;
  }

  const now = runtimeNow().unixMs;
  const resolved: CachedLaunchResources = {
    fingerprint,
    availabilityDomains,
    subnetId,
    imageId,
    imageName,
    cachedAt: now,
    ...(lastRefreshAt && lastRefreshAt > 0 ? { lastRefreshAt } : {}),
  };
  persistentDataUpdate({ set: { [PERSISTENT_KEY_CACHED_RESOURCES]: resolved } });
  saveLaunchResources({ ...resolved, fromCache: false });
  return resolved;
}

export function executeLaunchDiscoverResources(task: TaskLike): NodeOutcome {
  const pd = persistentDataGet();
  if (readPendingLaunchRecord(pd) || readLaunchedInstanceRecord(pd)) {
    runtimeLog('info', '当前处于开机恢复或已开机补查阶段，跳过资源探测。');
    return outcomeComplete();
  }
  const input = validateLaunchInput(task);
  const fingerprint = computeLaunchResourceFingerprint(input);
  const cached = readCachedLaunchResources(pd);
  if (cached && cached.fingerprint === fingerprint) {
    saveLaunchResources({ ...cached, fromCache: true });
    runtimeLog(
      'info',
      `复用本地缓存的 Oracle 资源（跳过远端查询）：AD=${cached.availabilityDomains.join(', ')}，子网=${cached.subnetId}，镜像=${cached.imageName || cached.imageId}`,
    );
    return outcomeComplete();
  }

  const proxy = loadRuntimeProxy();
  const resolved = discoverAndCacheLaunchResources(input, fingerprint, proxy);
  runtimeLog(
    'info',
    `已探测并持久化缓存 Oracle 资源：AD=${resolved.availabilityDomains.join(', ')}，子网=${resolved.subnetId}，镜像=${resolved.imageName || resolved.imageId}`,
  );
  return outcomeComplete();
}

interface OciInstanceResponse {
  id?: string;
  displayName?: string;
  availabilityDomain?: string;
  shape?: string;
  lifecycleState?: string;
}

interface OciVnicAttachment {
  vnicId?: string;
  lifecycleState?: string;
}

interface OciVnic {
  publicIp?: string;
}

function tryFetchInstancePublicIp(
  credentials: OciCredentials,
  instanceId: string,
  proxy: ProxyBinding | undefined,
): string {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt > 0) {
      runtimeSleep(1500);
    }
    try {
      const attResp = ociRequest<OciVnicAttachment[]>({
        credentials,
        method: 'GET',
        service: 'iaas',
        path:
          `/20160918/vnicAttachments?compartmentId=${encodeURIComponent(credentials.compartmentId)}` +
          `&instanceId=${encodeURIComponent(instanceId)}`,
        proxy,
        timeoutMs: 15_000,
      });
      const list = Array.isArray(attResp.data) ? attResp.data : [];
      const attached = list.find((item) => item?.vnicId) ?? list[0];
      const vnicId = String(attached?.vnicId ?? '').trim();
      if (!vnicId) continue;

      const vnicResp = ociRequest<OciVnic>({
        credentials,
        method: 'GET',
        service: 'iaas',
        path: `/20160918/vnics/${encodeURIComponent(vnicId)}`,
        proxy,
        timeoutMs: 15_000,
      });
      const publicIp = String(vnicResp.data?.publicIp ?? '').trim();
      if (publicIp) {
        return publicIp;
      }
    } catch (err) {
      runtimeLog('warn', `开机后查询公网 IP 暂未就绪（不影响已成功开机状态）: ${errorMessageOf(err)}`);
    }
  }
  return '';
}

function ensureSameLaunchSource(
  credentials: OciCredentials,
  expectedRegion: string,
  expectedTenancy: string,
  expectedCompartmentId: string,
  label: string,
): void {
  if (
    credentials.region.toLowerCase() !== expectedRegion.toLowerCase() ||
    credentials.tenancy !== expectedTenancy ||
    credentials.compartmentId !== expectedCompartmentId
  ) {
    throw new AmError(
      'LAUNCH_SOURCE_MISMATCH',
      `${label}与当前 OCI 来源（region/tenancy/compartmentId）不一致，已保留状态并停止`,
    );
  }
}

function readNextPageHeader(headers: Record<string, string[]> | undefined): string {
  if (!headers) return '';
  for (const [key, values] of Object.entries(headers)) {
    if (key.toLowerCase() === 'opc-next-page') {
      const first = Array.isArray(values) ? values[0] : '';
      return String(first ?? '').trim();
    }
  }
  return '';
}

function isDefiniteLaunchRejection(err: unknown): boolean {
  if (!(err instanceof OciApiError) || !err.ociCode) {
    return false;
  }
  if (
    err.status === 400 ||
    err.status === 401 ||
    err.status === 403 ||
    err.status === 404 ||
    err.status === 409 ||
    err.status === 412 ||
    err.status === 429
  ) {
    return true;
  }
  const trimmedMessage = err.ociMessage.trim();
  if (
    err.status === 500 &&
    err.ociCode === 'InternalError' &&
    (trimmedMessage === 'Out of host capacity' || trimmedMessage === 'Out of host capacity.')
  ) {
    return true;
  }
  return false;
}

function isAbortAllAdsError(err: OciApiError): boolean {
  return (
    Boolean(err.ociCode) &&
    (err.status === 400 ||
      err.status === 401 ||
      err.status === 403 ||
      err.status === 404 ||
      err.status === 409 ||
      err.status === 412 ||
      err.status === 429)
  );
}

export function isCachedResourceError(err: OciApiError): boolean {
  if (!err.ociCode) {
    return false;
  }
  if (err.status === 404) {
    return true;
  }
  if (err.status === 400) {
    const code = err.ociCode.toLowerCase();
    if (code === 'limitexceeded' || code === 'quotaexceeded') {
      return false;
    }
    const text = `${err.ociCode} ${err.ociMessage}`.toLowerCase();
    return (
      code === 'relatedresourcenotauthorizedornotfound' ||
      /\b(subnet|image|availability\s*domain|vnic|source)\b/.test(text)
    );
  }
  return false;
}

interface OciListedInstanceItem extends OciInstanceResponse {
  compartmentId?: string;
  freeformTags?: Record<string, unknown>;
}

function reconcilePendingLaunch(
  credentials: OciCredentials,
  pending: PendingLaunchRecord,
  proxy: ProxyBinding | undefined,
): OciInstanceResponse | null {
  ensureSameLaunchSource(credentials, pending.region, pending.tenancy, pending.compartmentId, '待确认开机记录');

  const seenPages = new Set<string>();
  let page = '';
  const matches: OciInstanceResponse[] = [];

  for (;;) {
    const query =
      `/20160918/instances?compartmentId=${encodeURIComponent(pending.compartmentId)}` +
      (page ? `&page=${encodeURIComponent(page)}` : '');
    const resp = ociRequest<OciListedInstanceItem[]>({
      credentials,
      method: 'GET',
      service: 'iaas',
      path: query,
      proxy,
    });
    if (!Array.isArray(resp.data)) {
      throw new AmError('PENDING_LAUNCH_RECONCILE_BAD_PAGE', '对账列表响应不是数组，已保留待确认记录并停止');
    }
    for (const item of resp.data) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new AmError('PENDING_LAUNCH_RECONCILE_BAD_PAGE', '对账列表包含损坏条目，已保留待确认记录并停止');
      }
      const tagValue =
        item.freeformTags && typeof item.freeformTags === 'object' && !Array.isArray(item.freeformTags)
          ? item.freeformTags[LAUNCH_INTENT_TAG_KEY]
          : undefined;
      if (tagValue !== pending.intentId) continue;
      const itemCompartment = nonEmptyString(item.compartmentId);
      if (itemCompartment !== pending.compartmentId) {
        throw new AmError('PENDING_LAUNCH_RECONCILE_BAD_PAGE', '对账命中标签但 compartmentId 缺失或不一致，已保留待确认记录并停止');
      }
      const itemAd = nonEmptyString(item.availabilityDomain);
      if (itemAd !== pending.availabilityDomain) {
        throw new AmError('PENDING_LAUNCH_RECONCILE_BAD_PAGE', '对账命中标签但 availabilityDomain 缺失或不一致，已保留待确认记录并停止');
      }
      const id = nonEmptyString(item.id);
      if (!id) {
        throw new AmError('PENDING_LAUNCH_RECONCILE_BAD_PAGE', '对账命中标签但实例 ID 缺失或无效，已保留待确认记录并停止');
      }
      matches.push(item);
    }
    const nextPage = readNextPageHeader(resp.headers);
    if (!nextPage) {
      break;
    }
    if (seenPages.has(nextPage) || nextPage === page) {
      throw new AmError('PENDING_LAUNCH_RECONCILE_BAD_PAGE', '对账分页返回重复页码，已保留待确认记录并停止');
    }
    seenPages.add(nextPage);
    page = nextPage;
  }

  if (matches.length === 0) {
    const elapsedMs = runtimeNow().unixMs - pending.createdAt;
    if (elapsedMs < LAUNCH_PENDING_RECONCILE_CLEAR_GRACE_MS) {
      const graceSeconds = Math.round(LAUNCH_PENDING_RECONCILE_CLEAR_GRACE_MS / 1000);
      const remainingSeconds = Math.max(
        1,
        Math.ceil((LAUNCH_PENDING_RECONCILE_CLEAR_GRACE_MS - Math.max(0, elapsedMs)) / 1000),
      );
      throw new AmError(
        'PENDING_LAUNCH_NOT_FOUND',
        `未查到匹配 intent=${pending.intentId} 的实例，距发起尚不足 ${graceSeconds} 秒保护期（剩余约 ${remainingSeconds} 秒），暂保留待确认记录并停止（绝不重发创建）`,
      );
    }
    return null;
  }
  if (matches.length > 1) {
    throw new AmError(
      'PENDING_LAUNCH_AMBIGUOUS',
      `查到 ${matches.length} 个匹配 intent=${pending.intentId} 的实例，已保留待确认记录并停止`,
    );
  }
  return matches[0];
}

function commitLaunchedRecordFromPending(
  pending: PendingLaunchRecord,
  created: OciInstanceResponse,
): LaunchedInstanceRecord {
  const instanceId = nonEmptyString(created.id);
  if (!instanceId) {
    throw new AmError('EMPTY_INSTANCE_RESPONSE', 'Oracle 开机接口返回成功但缺少有效实例 ID');
  }
  const record: LaunchedInstanceRecord = {
    launched: true,
    instanceId,
    displayName: nonEmptyString(created.displayName) || pending.displayName,
    region: pending.region,
    availabilityDomain: nonEmptyString(created.availabilityDomain) || pending.availabilityDomain,
    shape: pending.shape,
    ...(pending.ocpus !== undefined ? { ocpus: pending.ocpus } : {}),
    ...(pending.memoryInGBs !== undefined ? { memoryInGBs: pending.memoryInGBs } : {}),
    bootVolumeSizeInGBs: pending.bootVolumeSizeInGBs,
    imageId: pending.imageId,
    ...(pending.imageName ? { imageName: pending.imageName } : {}),
    subnetId: pending.subnetId,
    sshUsername: pending.sshUsername,
    sshPublicKey: pending.sshPublicKey,
    ...(pending.sshPrivateKey ? { sshPrivateKey: pending.sshPrivateKey } : {}),
    launchedAt: runtimeNow().unixMs,
    ...(pending.pendingPatchSources.length > 0 ? { pendingPatchSources: [...pending.pendingPatchSources] } : {}),
    pendingPublicIpLookup: true,
    tenancy: pending.tenancy,
    compartmentId: pending.compartmentId,
  };
  persistentDataUpdate({
    set: { [PERSISTENT_KEY_LAUNCHED_INSTANCE]: record },
    delete: [PERSISTENT_KEY_PENDING_LAUNCH],
  });
  return record;
}

function buildPendingPatchGroups(record: LaunchedInstanceRecord): Array<Record<string, unknown>> {
  const rawSources = record.pendingPatchSources ?? [];
  const sources = new Set<PendingPatchSource>();
  for (const src of rawSources) {
    if (!VALID_PENDING_PATCH_SOURCES.has(src)) {
      throw new AmError('MALFORMED_LAUNCH_RECOVERY', '成功开机记录包含未知待补字段来源，已保留待办并停止');
    }
    sources.add(src);
  }
  const groups: Array<Record<string, unknown>> = [];
  if (sources.has('availabilityDomain')) {
    if (!nonEmptyString(record.availabilityDomain)) {
      throw new AmError('MALFORMED_LAUNCH_RECOVERY', '待补 availabilityDomain 缺少有效值，已保留待办并停止');
    }
    groups.push({ [MODULE_SETTING_LAUNCH_AD]: record.availabilityDomain });
  }
  if (sources.has('subnetId')) {
    if (!nonEmptyString(record.subnetId)) {
      throw new AmError('MALFORMED_LAUNCH_RECOVERY', '待补 subnetId 缺少有效值，已保留待办并停止');
    }
    groups.push({ [MODULE_SETTING_LAUNCH_SUBNET_ID]: record.subnetId });
  }
  if (sources.has('imageId')) {
    if (!nonEmptyString(record.imageId)) {
      throw new AmError('MALFORMED_LAUNCH_RECOVERY', '待补 imageId 缺少有效值，已保留待办并停止');
    }
    groups.push({ [MODULE_SETTING_LAUNCH_IMAGE_ID]: record.imageId });
  }
  if (sources.has('sshKeyPair')) {
    if (!nonEmptyString(record.sshPublicKey) || !nonEmptyString(record.sshPrivateKey)) {
      throw new AmError('MALFORMED_LAUNCH_RECOVERY', '待补 sshKeyPair 缺少完整密钥对，已保留待办并停止');
    }
    groups.push({
      [MODULE_SETTING_LAUNCH_SSH_PUBLIC_KEY]: record.sshPublicKey,
      [MODULE_SETTING_LAUNCH_SSH_PRIVATE_KEY]: record.sshPrivateKey,
    });
  }
  return groups;
}

function finishLaunchedInstanceRecord(
  initial: LaunchedInstanceRecord,
  credentials: OciCredentials | undefined,
  proxy: ProxyBinding | undefined,
): LaunchedInstanceRecord {
  let current: LaunchedInstanceRecord = { ...initial };

  if (current.pendingPublicIpLookup) {
    const srcRegion = nonEmptyString(current.region).toLowerCase();
    const srcTenancy = nonEmptyString(current.tenancy);
    const srcCompartment = nonEmptyString(current.compartmentId);
    if (!credentials || !srcRegion || !srcTenancy || !srcCompartment) {
      throw new AmError(
        'LAUNCH_RECOVERY_SOURCE_MISSING',
        '成功开机记录仍有公网 IP 查询待办，但缺少来源 region/tenancy/compartmentId，已保留待办并停止',
      );
    }
    ensureSameLaunchSource(credentials, srcRegion, srcTenancy, srcCompartment, '待补查公网 IP 记录');
    const publicIp = tryFetchInstancePublicIp(credentials, current.instanceId, proxy);
    const next: LaunchedInstanceRecord = { ...current };
    if (publicIp) {
      next.publicIp = publicIp;
    }
    delete next.pendingPublicIpLookup;
    delete next.tenancy;
    delete next.compartmentId;
    persistentDataUpdate({ set: { [PERSISTENT_KEY_LAUNCHED_INSTANCE]: next } });
    current = next;
  }

  if (current.pendingPatchSources && current.pendingPatchSources.length > 0) {
    const fillIfEmpty = buildPendingPatchGroups(current);
    if (fillIfEmpty.length > 0) {
      runtimePatchModuleSettings({ fillIfEmpty });
    }
    const next: LaunchedInstanceRecord = { ...current };
    delete next.pendingPatchSources;
    persistentDataUpdate({ set: { [PERSISTENT_KEY_LAUNCHED_INSTANCE]: next } });
    current = next;
  }

  return current;
}

const FATAL_RECONCILE_ERROR_CODES: ReadonlySet<string> = new Set([
  'MALFORMED_PENDING_LAUNCH',
  'LAUNCH_SOURCE_MISMATCH',
  'PENDING_LAUNCH_AMBIGUOUS',
  'PENDING_LAUNCH_RECONCILE_BAD_PAGE',
  'MISSING_PROXY',
  'MISSING_INPUT',
  'INVALID_REGION',
  'INVALID_PRIVATE_KEY',
  'CAPABILITY_UNAVAILABLE',
  'FORBIDDEN',
]);

function isCancellationOrHostAbortError(err: unknown): boolean {
  if (err instanceof AmError) {
    const code = err.code.toUpperCase();
    if (
      code === 'HOST_CALL_LIMIT' ||
      code === 'CANCELED' ||
      code === 'CANCELLED' ||
      code === 'CONTEXT_CANCELED' ||
      code === 'TASK_STOPPED' ||
      code === 'STOPPED'
    ) {
      return true;
    }
  }
  const msg = errorMessageOf(err).toLowerCase();
  return (
    msg.includes('context canceled') ||
    msg.includes('host call limit') ||
    msg.includes('task stopped') ||
    msg.includes('interrupted')
  );
}

function isRetryableRateLimitError(err: unknown): boolean {
  return err instanceof OciApiError && Boolean(err.ociCode) && err.status === 429;
}

function isTransientReconcileError(err: unknown): boolean {
  if (isCancellationOrHostAbortError(err)) {
    return false;
  }
  if (err instanceof OciApiError) {
    return !err.ociCode || err.status === 429 || err.status >= 500;
  }
  if (err instanceof AmError && FATAL_RECONCILE_ERROR_CODES.has(err.code)) {
    return false;
  }
  return true;
}

interface LaunchAttemptResult {
  created: OciInstanceResponse | null;
  pending: PendingLaunchRecord | null;
  chosenAd: string;
  adErrors: string[];
  resourceError?: OciApiError;
  rateLimitError?: OciApiError;
  unknownError?: unknown;
}

function tryLaunchAcrossAds(
  input: ValidatedLaunchInput,
  resources: CachedLaunchResources,
  sshPublicKey: string,
  sshPrivateKey: string,
  pendingPatchSources: PendingPatchSource[],
  proxy: ProxyBinding | undefined,
  roundNumber = 0,
): LaunchAttemptResult {
  let created: OciInstanceResponse | null = null;
  let matchedPending: PendingLaunchRecord | null = null;
  let chosenAd = '';
  const adErrors: string[] = [];
  const ads = resources.availabilityDomains;
  const isMultiAd = ads.length > 1;
  const useProgressLog = roundNumber > 0;
  const roundPrefix = useProgressLog ? `第 ${roundNumber} 轮：` : '';
  const emitLog = (level: 'info' | 'warn', message: string): void => {
    if (useProgressLog) {
      logLaunchProgress(level, message);
    } else {
      runtimeLog(level, message);
    }
  };

  for (let i = 0; i < ads.length; i += 1) {
    const ad = ads[i];
    const intentId = randomHex(16);
    const pending: PendingLaunchRecord = {
      intentId,
      createdAt: runtimeNow().unixMs,
      region: input.credentials.region.toLowerCase(),
      tenancy: input.credentials.tenancy,
      compartmentId: input.credentials.compartmentId,
      availabilityDomain: ad,
      displayName: input.displayName,
      shape: input.shape,
      ...(input.shapeType === LAUNCH_SHAPE_TYPE_ARM
        ? { ocpus: input.ocpus, memoryInGBs: input.memoryInGBs }
        : {}),
      bootVolumeSizeInGBs: input.bootVolumeSizeInGBs,
      imageId: resources.imageId,
      ...(resources.imageName ? { imageName: resources.imageName } : {}),
      subnetId: resources.subnetId,
      sshUsername: input.osPreset.sshUsername,
      sshPublicKey,
      ...(sshPrivateKey ? { sshPrivateKey } : {}),
      pendingPatchSources: [...pendingPatchSources],
    };

    const body: Record<string, unknown> = {
      compartmentId: input.credentials.compartmentId,
      availabilityDomain: ad,
      displayName: input.displayName,
      shape: input.shape,
      createVnicDetails: {
        subnetId: resources.subnetId,
        assignPublicIp: true,
      },
      sourceDetails: {
        sourceType: 'image',
        imageId: resources.imageId,
        bootVolumeSizeInGBs: input.bootVolumeSizeInGBs,
      },
      metadata: {
        ssh_authorized_keys: sshPublicKey,
      },
      freeformTags: {
        [LAUNCH_INTENT_TAG_KEY]: intentId,
      },
    };
    if (input.shapeType === LAUNCH_SHAPE_TYPE_ARM) {
      body.shapeConfig = {
        ocpus: input.ocpus,
        memoryInGBs: input.memoryInGBs,
      };
    }

    // Persist intent OUTSIDE the request catch block so write failures abort with zero POST.
    persistentDataUpdate({ set: { [PERSISTENT_KEY_PENDING_LAUNCH]: pending } });

    let resp: ReturnType<typeof ociRequest<OciInstanceResponse>>;
    try {
      emitLog('info', `${roundPrefix}正在尝试在可用区 ${ad} 创建 Oracle 实例（${input.shape}）...`);
      resp = ociRequest<OciInstanceResponse>({
        credentials: input.credentials,
        method: 'POST',
        service: 'iaas',
        path: '/20160918/instances',
        body,
        proxy,
        retryToken: intentId,
      });
    } catch (err) {
      if (!isDefiniteLaunchRejection(err)) {
        // Unknown outcome (network drop, unstructured 4xx, unknown 5xx, etc.): keep pending and stop this attempt.
        if (input.retryUntilSuccess && !isCancellationOrHostAbortError(err)) {
          return { created: null, pending: null, chosenAd: '', adErrors, unknownError: err };
        }
        throw err;
      }
      // Definite rejection: clear pending BEFORE continuing or throwing; clear failure aborts immediately.
      persistentDataUpdate({ delete: [PERSISTENT_KEY_PENDING_LAUNCH] });
      const msg = errorMessageOf(err);
      adErrors.push(`${ad}: ${msg}`);
      if (err instanceof OciApiError) {
        if (isCachedResourceError(err)) {
          return { created: null, pending: null, chosenAd: '', adErrors, resourceError: err };
        }
        if (isRetryableRateLimitError(err)) {
          if (input.retryUntilSuccess) {
            return { created: null, pending: null, chosenAd: '', adErrors, rateLimitError: err };
          }
          throw err;
        }
        if (isAbortAllAdsError(err)) {
          throw err;
        }
      }
      emitLog('warn', `${roundPrefix}可用区 ${ad} 开机未成功: ${msg}`);
      if (isMultiAd && input.multiAdDelayEnabled && i < ads.length - 1) {
        const delayMs = pickRandomDelayMs(input.multiAdDelayMinSeconds, input.multiAdDelayMaxSeconds);
        if (delayMs > 0) {
          const nextAd = ads[i + 1];
          emitLog(
            'info',
            `${roundPrefix}检测到多可用区（共 ${ads.length} 个 AD），多区域防并发随机等待 ${(delayMs / 1000).toFixed(1)} 秒后继续尝试 ${nextAd}...`,
          );
          sleepChunked(delayMs);
        }
      }
      continue;
    }

    const instanceId = nonEmptyString(resp.data?.id);
    if (!instanceId) {
      // 2xx with invalid JSON or missing/empty instance ID: keep pending and stop this attempt.
      const emptyErr = new AmError(
        'EMPTY_INSTANCE_RESPONSE',
        'Oracle 开机接口返回成功但缺少有效实例 ID，已保留待确认记录',
      );
      if (input.retryUntilSuccess) {
        return { created: null, pending: null, chosenAd: '', adErrors, unknownError: emptyErr };
      }
      throw emptyErr;
    }
    created = resp.data;
    matchedPending = pending;
    chosenAd = nonEmptyString(resp.data?.availabilityDomain) || ad;
    break;
  }

  return { created, pending: matchedPending, chosenAd, adErrors };
}

function requireEffectiveProxyForManual(task: TaskLike, proxy: ProxyBinding | undefined): ProxyBinding | undefined {
  const proxyCfg = (task.config?.proxy as Record<string, unknown> | undefined) ?? {};
  const proxySource = configHelpers.getString(proxyCfg, 'source', 'none').toLowerCase() || 'none';
  if (proxySource !== 'none' && !proxy?.enabled) {
    throw new AmError('MISSING_PROXY', 'Oracle 开机未获取到当前有效代理');
  }
  return proxy;
}

function completeLaunchedFromPending(
  pending: PendingLaunchRecord,
  created: OciInstanceResponse,
  credentials: OciCredentials,
  proxy: ProxyBinding | undefined,
): NodeOutcome {
  // Persist launched record and clear pending atomically BEFORE any IP lookup, export, or settings patch.
  const committed = commitLaunchedRecordFromPending(pending, created);
  const finished = finishLaunchedInstanceRecord(committed, credentials, proxy);
  stateSet(RUNTIME_STATE_LAUNCH_SUCCEEDED, 'true');

  const summaryLine = exportLaunchedInstanceInfo(finished);
  runtimeLog('info', summaryLine);

  return outcomeComplete(
    { instanceId: finished.instanceId, publicIp: finished.publicIp ?? '' },
    { resultCode: 'success', resultMessage: summaryLine },
  );
}

function completeExistingLaunched(task: TaskLike, existing: LaunchedInstanceRecord): NodeOutcome {
  let completed = existing;
  if (existing.pendingPublicIpLookup) {
    const input = validateLaunchInput(task);
    const proxy = requireEffectiveProxyForManual(task, loadRuntimeProxy());
    completed = finishLaunchedInstanceRecord(existing, input.credentials, proxy);
  } else if (existing.pendingPatchSources && existing.pendingPatchSources.length > 0) {
    completed = finishLaunchedInstanceRecord(existing, undefined, undefined);
  }
  stateSet(RUNTIME_STATE_LAUNCH_ALREADY_DONE, 'true');
  const summaryLine = exportLaunchedInstanceInfo(completed);
  runtimeLog('info', summaryLine);
  return outcomeComplete(
    { instanceId: completed.instanceId, publicIp: completed.publicIp ?? '' },
    { resultCode: RESULT_CODE_ALREADY_LAUNCHED, resultMessage: summaryLine },
  );
}

function ensureLaunchResourcesLoaded(
  input: ValidatedLaunchInput,
  proxy: ProxyBinding | undefined,
): RuntimeLaunchResources {
  const loaded = loadLaunchResources();
  if (loaded && loaded.availabilityDomains.length > 0 && loaded.subnetId && loaded.imageId) {
    return loaded;
  }
  if (!input.retryUntilSuccess) {
    throw new AmError('MISSING_LAUNCH_RESOURCES', 'Oracle 开机资源尚未初始化');
  }
  const fingerprint = computeLaunchResourceFingerprint(input);
  const cached = readCachedLaunchResources(persistentDataGet());
  if (cached && cached.fingerprint === fingerprint) {
    const hydrated: RuntimeLaunchResources = { ...cached, fromCache: true };
    saveLaunchResources(hydrated);
    return hydrated;
  }
  const discovered = discoverAndCacheLaunchResources(input, fingerprint, proxy);
  return { ...discovered, fromCache: false };
}

function attemptWithControlledResourceRefresh(
  input: ValidatedLaunchInput,
  resources: RuntimeLaunchResources,
  sshPublicKey: string,
  generatedPrivateKey: string,
  pendingPatchSources: PendingPatchSource[],
  proxy: ProxyBinding | undefined,
  roundNumber: number,
): { attempt: LaunchAttemptResult; resources: RuntimeLaunchResources } {
  const useProgressLog = roundNumber > 0;
  const roundPrefix = useProgressLog ? `第 ${roundNumber} 轮：` : '';
  const emitLog = (level: 'info' | 'warn', message: string): void => {
    if (useProgressLog) {
      logLaunchProgress(level, message);
    } else {
      runtimeLog(level, message);
    }
  };

  let currentResources = resources;
  let attempt = tryLaunchAcrossAds(
    input,
    currentResources,
    sshPublicKey,
    generatedPrivateKey,
    pendingPatchSources,
    proxy,
    roundNumber,
  );

  if (attempt.resourceError) {
    const err = attempt.resourceError;
    const hasAutoDiscovered = !input.manualAd || !input.manualSubnetId || !input.manualImageId;
    if (!hasAutoDiscovered) {
      throw err;
    }
    const now = runtimeNow().unixMs;
    if (!currentResources.fromCache) {
      const cooled: CachedLaunchResources = {
        fingerprint: currentResources.fingerprint,
        availabilityDomains: currentResources.availabilityDomains,
        subnetId: currentResources.subnetId,
        imageId: currentResources.imageId,
        imageName: currentResources.imageName,
        cachedAt: currentResources.cachedAt,
        lastRefreshAt: now,
      };
      persistentDataUpdate({ set: { [PERSISTENT_KEY_CACHED_RESOURCES]: cooled } });
      throw err;
    }
    if (currentResources.lastRefreshAt && now - currentResources.lastRefreshAt < LAUNCH_RESOURCE_REFRESH_COOLDOWN_MS) {
      throw new AmError(
        err.ociCode || 'RESOURCE_ERROR',
        `${err.message}（近期已重新探测过资源，冷却期内跳过重复探测以防刷接口）`,
      );
    }

    emitLog('warn', `${roundPrefix}使用缓存资源开机报资源错误（${err.message}），正在重新探测一次 Oracle 资源...`);
    const refreshed = discoverAndCacheLaunchResources(input, currentResources.fingerprint, proxy, now);
    if (launchResourcesEqual(currentResources, refreshed)) {
      throw new AmError(
        err.ociCode || 'RESOURCE_ERROR',
        `${err.message}（已重新探测一次资源，结果与缓存一致，不再重复尝试）`,
      );
    }

    emitLog(
      'info',
      `${roundPrefix}检测到 Oracle 资源已变化，使用新资源重试一次开机：AD=${refreshed.availabilityDomains.join(', ')}，子网=${refreshed.subnetId}，镜像=${refreshed.imageName || refreshed.imageId}`,
    );
    currentResources = { ...refreshed, fromCache: false };
    attempt = tryLaunchAcrossAds(
      input,
      currentResources,
      sshPublicKey,
      generatedPrivateKey,
      pendingPatchSources,
      proxy,
      roundNumber,
    );
    if (attempt.resourceError) {
      throw attempt.resourceError;
    }
  }

  return { attempt, resources: currentResources };
}

function runContinuousLaunchLoop(
  task: TaskLike,
  input: ValidatedLaunchInput,
  proxy: ProxyBinding | undefined,
): NodeOutcome {
  let attemptCount = readLaunchAttemptCount();
  let turnsInBatch = 0;
  let sshKeyPrepared = false;
  let sshPublicKey = input.sshPublicKey;
  let generatedPrivateKey = '';
  const pendingPatchSources: PendingPatchSource[] = [];

  const ensureSshKeyPrepared = (): void => {
    if (sshKeyPrepared) return;
    if (!sshPublicKey) {
      const generated = generateOpenSshEd25519KeyPair('oracle-auto');
      sshPublicKey = generated.publicKey;
      generatedPrivateKey = generated.privateKey;
    }
    pendingPatchSources.length = 0;
    if (!input.manualAd) pendingPatchSources.push('availabilityDomain');
    if (!input.manualSubnetId) pendingPatchSources.push('subnetId');
    if (!input.manualImageId) pendingPatchSources.push('imageId');
    if (!input.sshPublicKey && generatedPrivateKey) pendingPatchSources.push('sshKeyPair');
    sshKeyPrepared = true;
  };

  for (;;) {
    const pd = persistentDataGet();

    // 1) Pending launch reconciliation always takes top priority (zero POST while pending exists).
    const pending = readPendingLaunchRecord(pd);
    if (pending) {
      let matched: OciInstanceResponse | null;
      try {
        matched = reconcilePendingLaunch(input.credentials, pending, proxy);
      } catch (err) {
        if (err instanceof AmError && err.code === 'PENDING_LAUNCH_NOT_FOUND') {
          turnsInBatch += 1;
          const elapsedMs = runtimeNow().unixMs - pending.createdAt;
          const waitMs = Math.max(1000, LAUNCH_PENDING_RECONCILE_CLEAR_GRACE_MS - Math.max(0, elapsedMs));
          logLaunchProgress(
            'warn',
            `待确认开机记录（intent=${pending.intentId}）尚在保护期内，${formatDelaySeconds(waitMs)} 秒后继续只读对账...`,
          );
          sleepChunked(waitMs);
          if (turnsInBatch >= LAUNCH_RETRY_BATCH_ROUNDS) {
            saveLaunchAttemptCount(attemptCount);
            return outcomeSignal(SIGNAL_RETRY_LATER);
          }
          continue;
        }
        if (isTransientReconcileError(err)) {
          turnsInBatch += 1;
          const delayMs = pickRandomDelayMs(input.retryMinSeconds, input.retryMaxSeconds);
          logLaunchProgress(
            'warn',
            `待确认开机记录（intent=${pending.intentId}）只读对账暂失败（${errorMessageOf(err)}），${formatDelaySeconds(delayMs)} 秒后继续只读对账...`,
          );
          sleepChunked(delayMs);
          if (turnsInBatch >= LAUNCH_RETRY_BATCH_ROUNDS) {
            saveLaunchAttemptCount(attemptCount);
            return outcomeSignal(SIGNAL_RETRY_LATER);
          }
          continue;
        }
        throw err;
      }

      if (matched) {
        return completeLaunchedFromPending(pending, matched, input.credentials, proxy);
      }

      persistentDataUpdate({ delete: [PERSISTENT_KEY_PENDING_LAUNCH] });
      turnsInBatch += 1;
      logLaunchProgress(
        'info',
        `全分页只读对账确认远端未创建（intent=${pending.intentId}），已自动清除待确认记录，准备继续尝试开机...`,
      );
      if (turnsInBatch >= LAUNCH_RETRY_BATCH_ROUNDS) {
        saveLaunchAttemptCount(attemptCount);
        return outcomeSignal(SIGNAL_RETRY_LATER);
      }
      continue;
    }

    // 2) Existing launched record recovery.
    const existing = readLaunchedInstanceRecord(pd);
    if (existing) {
      return completeExistingLaunched(task, existing);
    }

    // 3) Fresh launch round.
    attemptCount += 1;
    turnsInBatch += 1;
    saveLaunchAttemptCount(attemptCount);

    const resources = ensureLaunchResourcesLoaded(input, proxy);
    ensureSshKeyPrepared();

    const { attempt } = attemptWithControlledResourceRefresh(
      input,
      resources,
      sshPublicKey,
      generatedPrivateKey,
      pendingPatchSources,
      proxy,
      attemptCount,
    );

    if (attempt.created?.id && attempt.pending) {
      return completeLaunchedFromPending(attempt.pending, attempt.created, input.credentials, proxy);
    }

    const retryDelayMs = pickRandomDelayMs(input.retryMinSeconds, input.retryMaxSeconds);
    if (attempt.unknownError) {
      const waitMs = Math.max(retryDelayMs, LAUNCH_PENDING_RECONCILE_CLEAR_GRACE_MS);
      logLaunchProgress(
        'warn',
        `第 ${attemptCount} 轮开机结果未知（${errorMessageOf(attempt.unknownError)}），已保留待确认记录，${formatDelaySeconds(waitMs)} 秒后只读对账...`,
      );
      sleepChunked(waitMs);
    } else if (attempt.rateLimitError) {
      logLaunchProgress(
        'warn',
        `第 ${attemptCount} 轮触发 OCI 限流（${errorMessageOf(attempt.rateLimitError)}），已中止本轮其余可用区，${formatDelaySeconds(retryDelayMs)} 秒后开始第 ${attemptCount + 1} 轮...`,
      );
      sleepChunked(retryDelayMs);
    } else {
      logLaunchProgress(
        'info',
        `第 ${attemptCount} 轮开机未成功（${attempt.adErrors.join(' | ')}），${formatDelaySeconds(retryDelayMs)} 秒后开始第 ${attemptCount + 1} 轮...`,
      );
      sleepChunked(retryDelayMs);
    }

    if (turnsInBatch >= LAUNCH_RETRY_BATCH_ROUNDS) {
      return outcomeSignal(SIGNAL_RETRY_LATER);
    }
  }
}

export function executeLaunchCreateInstance(task: TaskLike): NodeOutcome {
  const pd = persistentDataGet();

  // 1) Pending launch reconciliation takes top priority BEFORE any resource read, keygen, refresh, or POST.
  const pending = readPendingLaunchRecord(pd);
  if (pending) {
    const input = validateLaunchInput(task);
    const proxy = requireEffectiveProxyForManual(task, loadRuntimeProxy());
    if (input.retryUntilSuccess) {
      return runContinuousLaunchLoop(task, input, proxy);
    }
    const matched = reconcilePendingLaunch(input.credentials, pending, proxy);
    if (!matched) {
      persistentDataUpdate({ delete: [PERSISTENT_KEY_PENDING_LAUNCH] });
      const graceSeconds = Math.round(LAUNCH_PENDING_RECONCILE_CLEAR_GRACE_MS / 1000);
      const clearedMessage = `全分页只读对账确认远端未创建匹配 intent=${pending.intentId} 的实例（距发起已超过 ${graceSeconds} 秒），已自动清除待确认记录，下次运行将恢复正常开机`;
      runtimeLog('warn', clearedMessage);
      throw new AmError('PENDING_LAUNCH_CLEARED', clearedMessage);
    }
    return completeLaunchedFromPending(pending, matched, input.credentials, proxy);
  }

  // 2) Existing launched record recovery (IP lookup / fillIfEmpty backfill / already done).
  const existing = readLaunchedInstanceRecord(pd);
  if (existing) {
    return completeExistingLaunched(task, existing);
  }

  // 3) Fresh launch attempt (single-shot or continuous loop).
  const input = validateLaunchInput(task);
  const proxy = requireEffectiveProxyForManual(task, loadRuntimeProxy());
  if (input.retryUntilSuccess) {
    return runContinuousLaunchLoop(task, input, proxy);
  }

  const resources = ensureLaunchResourcesLoaded(input, proxy);

  let sshPublicKey = input.sshPublicKey;
  let generatedPrivateKey = '';
  if (!sshPublicKey) {
    const generated = generateOpenSshEd25519KeyPair('oracle-auto');
    sshPublicKey = generated.publicKey;
    generatedPrivateKey = generated.privateKey;
  }

  const pendingPatchSources: PendingPatchSource[] = [];
  if (!input.manualAd) pendingPatchSources.push('availabilityDomain');
  if (!input.manualSubnetId) pendingPatchSources.push('subnetId');
  if (!input.manualImageId) pendingPatchSources.push('imageId');
  if (!input.sshPublicKey && generatedPrivateKey) pendingPatchSources.push('sshKeyPair');

  const { attempt } = attemptWithControlledResourceRefresh(
    input,
    resources,
    sshPublicKey,
    generatedPrivateKey,
    pendingPatchSources,
    proxy,
    0,
  );

  const { created, pending: createdPending, adErrors } = attempt;
  if (!created?.id || !createdPending) {
    throw new AmError('LAUNCH_FAILED', `本次开机未成功：${adErrors.join(' | ')}`);
  }

  return completeLaunchedFromPending(createdPending, created, input.credentials, proxy);
}

export function executeLaunchComplete(task: TaskLike): NodeOutcome {
  const alreadyDone = stateGet(RUNTIME_STATE_LAUNCH_ALREADY_DONE) === 'true';
  const succeeded = stateGet(RUNTIME_STATE_LAUNCH_SUCCEEDED) === 'true';
  const failure = stateGet(RUNTIME_STATE_FAILURE);
  const cleanupErrors: string[] = [];

  try {
    const proxy = loadRuntimeProxy();
    if (proxy?.enabled) {
      const workerId = taskWorkerId(task);
      const pId = parentTaskId(task) || workerId;
      const proxyCfg = (task.config?.proxy as Record<string, unknown> | undefined) ?? {};
      const stickyEnabled = Boolean(proxyCfg.stickyEnabled);
      if (stickyEnabled && succeeded) {
        try {
          runtimeSetLastProxy(proxy as Record<string, unknown>);
        } catch (err) {
          cleanupErrors.push(`保存粘性代理失败: ${errorMessageOf(err)}`);
        }
      }
      try {
        proxyReportResult({
          taskId: workerId,
          parentTaskId: pId,
          workerId,
          allocationScope: pId,
          key: String(proxy.key ?? ''),
          skipUsage: false,
        });
      } catch (err) {
        cleanupErrors.push(`上报代理结果失败: ${errorMessageOf(err)}`);
      }
      try {
        proxyReleaseLease(workerId);
      } catch (err) {
        cleanupErrors.push(`释放代理租约失败: ${errorMessageOf(err)}`);
      }
      if (taskExecutionId(task) === pId) {
        try {
          proxyReleaseTask(workerId);
        } catch (err) {
          cleanupErrors.push(`释放任务代理失败: ${errorMessageOf(err)}`);
        }
      }
    }
  } finally {
    stateSet(RUNTIME_STATE_PROXY, '');
    clearRuntimeResources();
  }

  if (cleanupErrors.length > 0) {
    const cleanupMessage = cleanupErrors.join('; ');
    return outcomeFailed(failure ? `${failure}; ${cleanupMessage}` : cleanupMessage);
  }
  if (failure) {
    return outcomeComplete(undefined, { resultCode: 'failure', resultMessage: failure });
  }
  if (alreadyDone) {
    return outcomeComplete(undefined, {
      resultCode: RESULT_CODE_ALREADY_LAUNCHED,
      resultMessage: '已存在本地开机记录，跳过远端开机',
    });
  }
  return outcomeComplete(undefined, { resultCode: 'success', resultMessage: 'Oracle 实例开机成功' });
}

export function resetLaunchTaskState(): Record<string, unknown> {
  const pd = persistentDataGet();
  const toDelete: string[] = [];
  if (PERSISTENT_KEY_PENDING_LAUNCH in pd) {
    toDelete.push(PERSISTENT_KEY_PENDING_LAUNCH);
  }
  if (PERSISTENT_KEY_LAUNCHED_INSTANCE in pd) {
    toDelete.push(PERSISTENT_KEY_LAUNCHED_INSTANCE);
  }
  if (PERSISTENT_KEY_CACHED_RESOURCES in pd) {
    toDelete.push(PERSISTENT_KEY_CACHED_RESOURCES);
  }
  if (toDelete.length > 0) {
    persistentDataUpdate({ delete: toDelete });
  }
  return { clearedKeys: toDelete };
}
