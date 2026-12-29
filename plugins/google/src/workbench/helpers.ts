import { AmError } from '@am/sdk';
import {
  POOL,
  documentDelete,
  documentGet,
  documentList,
  documentPut,
  findGoogleByEmail,
  openProtocolClient,
  proxyReleaseLease,
  proxyReleaseTask,
  proxyResolveBrowser,
  runtimeNow,
  runtimeSleep,
  stateCas,
  stateDelete,
  stateGet,
  stateLock,
  stateSet,
  stateUnlock,
  tasksCreateGroup,
  tasksGetTask,
  tasksListGroups,
  tasksRuntimeLogs,
  tasksSnapshot,
  upsertGoogleAccount,
  webSessionLoad,
  webSessionSaveWithRemovedSites,
  webSessionTryAcquire,
  webSessionRelease,
  type ProtocolClientHandle,
} from '@am/compat';
import { parseGoogleAccountQuickFill, splitImportLine } from '../config/batch_preflight.ts';
import { MODULE_GOOGLE } from '../contract.ts';
import { errorMessage, type GoogleAccountRecord } from '../runtime.ts';
import { isGoogleProtocolAuthRequiredError } from '../nodes/protocol_client.ts';
import {
  COLLECTION_OPERATION_LOGS,
  WORKBENCH_GROUP_NAME,
  type OperationLogDoc,
  type OperationLogListRequest,
  type OperationLogListResponse,
} from './types.ts';

export const STATE_KEY_BUSY_ACCOUNTS = 'busy_accounts';
export const STATE_KEY_INTAKE_STATUS = 'intake:status';
export const STATE_KEY_INTAKE_COOLDOWN_KEYS = 'intake:cooldown_keys';
export const STATE_KEY_INTAKE_RUN_LOCK = 'intake:run';
export const STATE_PREFIX_INTAKE_COOLDOWN = 'intake:cooldown:';
export const STATE_PREFIX_INTAKE_SITE_LOCK = 'intake:site:';
export const STATE_PREFIX_INTAKE_SITE_CHECK_AT = 'intake:site_check_at:';
export const STATE_PREFIX_FAMILY_DOC_LOCK = 'doc:family_group:';

export const BUSY_ACCOUNT_LOCK_TTL_MS = 10 * 60 * 1000;
export const INTAKE_RUN_LOCK_TTL_MS = 5 * 60 * 1000;
export const INTAKE_SITE_LOCK_TTL_MS = 2 * 60 * 1000;
export const FAMILY_DOC_LOCK_TTL_MS = 30 * 1000;
export const INTAKE_STATUS_TTL_MS = 24 * 60 * 60 * 1000;

export const TASK_STATUS_RUNNING = 'running';
export const TASK_STATUS_STOPPING = 'stopping';
export const TASK_STATUS_DEBUG = 'debug';
export const TASK_STATUS_PAUSED = 'paused';
export const TASK_STATUS_COMPLETED = 'completed';

export interface StoredTaskRecord {
  id: string;
  syncUid?: string;
  name: string;
  moduleId: string;
  groupId: number;
  status: string;
  runAccountEmail?: string;
  config: Record<string, unknown>;
  persistentData?: Record<string, unknown>;
  nodes?: Array<{
    id?: string;
    name?: string;
    status?: string;
    resultCode?: string;
    resultMessage?: string;
  }>;
  runStats?: Record<string, number>;
  runSummaryCounters?: Record<string, number>;
}

export interface WorkbenchProxyConfig {
  source: string;
  rotationInterval: number;
  manualMode?: string;
  manualProxy?: string;
  resinCountryCode?: string;
  resinRegionPlaceId?: number;
  resinCityPlaceId?: number;
  resinResidentialOnly?: boolean;
  resinSubscriptionIds?: string[];
}

export interface WorkbenchProtocolProxySpec {
  mode: string;
  manualProxy: string;
  resinCountryCode?: string;
  resinResidentialOnly?: boolean;
}

export function workbenchActionError(
  code: string,
  message: string,
  details?: Record<string, unknown>,
): AmError {
  const err = new AmError(code, message);
  if (details !== undefined) {
    (err as AmError & { details?: Record<string, unknown> }).details = details;
  }
  return err;
}

export function nowUnixMs(): number {
  try {
    return runtimeNow().unixMs;
  } catch {
    return Date.now();
  }
}

export function newDocID(prefix: string): string {
  const { data } = am.crypto.randomBytes({ size: 8, encoding: 'hex' });
  return `${prefix}_${data}`;
}

export function newIntakeUUID(): string {
  const { data } = am.crypto.randomBytes({ size: 16, encoding: 'hex' });
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    bytes[i] = Number.parseInt(data.slice(i * 2, i * 2 + 2), 16) & 0xff;
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  let hex = '';
  for (let i = 0; i < 16; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function sha256Hex(raw: string): string {
  return am.crypto.hash({ algorithm: 'sha256', data: raw, outputEncoding: 'hex' }).digest;
}

export function parsePayload<T>(payload: unknown): T {
  if (!payload || typeof payload !== 'object') {
    return {} as T;
  }
  return payload as T;
}

export function parseStoredDocValue<T>(raw: unknown, docKeyHint?: string): T | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const docKey =
    typeof obj.docKey === 'string' && obj.docKey.trim()
      ? obj.docKey.trim()
      : typeof obj.key === 'string' && obj.key.trim()
        ? obj.key.trim()
        : (docKeyHint || '<unknown>');
  if (typeof obj.valueJson === 'string') {
    try {
      return JSON.parse(obj.valueJson) as T;
    } catch (err) {
      throw new Error(`存储文档 ${docKey} 的 JSON 数据已损坏: ${errorMessage(err)}`);
    }
  }
  if (obj.value !== undefined) {
    return obj.value as T;
  }
  return raw as T;
}

export function docGet<T>(key: string, collection: string): { value: T | null; exists: boolean } {
  const res = documentGet<unknown>(key, collection);
  if (!res.exists || res.value == null) {
    return { value: null, exists: false };
  }
  if (typeof res.value === 'string') {
    try {
      return { value: JSON.parse(res.value) as T, exists: true };
    } catch (err) {
      throw new Error(`存储文档 ${collection}/${key} 的 JSON 数据已损坏: ${errorMessage(err)}`);
    }
  }
  return { value: res.value as T, exists: true };
}

export function docList<T>(collection: string): T[] {
  const rawList = documentList<unknown>(collection);
  const out: T[] = [];
  for (const raw of rawList) {
    const parsed = parseStoredDocValue<T>(raw, collection);
    if (parsed !== null) {
      out.push(parsed);
    }
  }
  return out;
}

export function docPut(key: string, value: unknown, collection: string): void {
  documentPut(key, value, collection);
}

export function docDelete(key: string, collection: string): boolean {
  return documentDelete(key, collection);
}

export function splitNonEmptyLines(raw: string | undefined | null): string[] {
  const text = String(raw ?? '').replace(/\r\n/g, '\n');
  const out: string[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed) out.push(trimmed);
  }
  return out;
}

export function normalizeIntakeEmail(raw: string | undefined | null): string {
  return String(raw ?? '').trim().toLowerCase();
}

export function isCredentialLine(trimmed: string): boolean {
  return splitImportLine(trimmed).length >= 2;
}

export function parsePureEmail(trimmed: string): string {
  const raw = trimmed.trim();
  const angleMatch = /<([^<>]+)>/.exec(raw);
  const candidate = (angleMatch ? angleMatch[1] : raw).trim().toLowerCase();
  if (!candidate || !candidate.includes('@') || /[\s\t\r\n]/.test(candidate)) {
    throw new Error(`账号 ${JSON.stringify(trimmed)} 格式无效，请填写纯邮箱或 邮箱----密码 格式`);
  }
  const atIdx = candidate.indexOf('@');
  if (atIdx <= 0 || atIdx >= candidate.length - 1 || !candidate.slice(atIdx + 1).includes('.')) {
    throw new Error(`账号 ${JSON.stringify(trimmed)} 格式无效，请填写纯邮箱或 邮箱----密码 格式`);
  }
  return candidate;
}

export function lookupGoogleAccount(email: string): GoogleAccountRecord | null {
  const res = findGoogleByEmail(email);
  if (!res.found || !res.account || !res.account.id) return null;
  return res.account as GoogleAccountRecord;
}

export function parseOrResolveAccountLine(
  line: string,
  allowEmailOnlyNotInPool: boolean,
): { email: string; hasPassword: boolean } {
  const trimmed = String(line ?? '').trim();
  if (!trimmed) {
    throw new Error('账号不能为空');
  }
  if (isCredentialLine(trimmed)) {
    const parsed = parseGoogleAccountQuickFill(trimmed);
    const saved = upsertGoogleAccount({
      email: parsed.email,
      password: parsed.password,
      recoveryEmail: parsed.recoveryEmail ?? '',
      twoFactorSecret: parsed.twoFactorSecret ?? '',
      phoneNumber: parsed.phoneNumber ?? '',
      phoneCodeUrl: parsed.phoneCodeUrl ?? '',
      status: 'normal',
    }) as GoogleAccountRecord;
    return {
      email: String(saved.email ?? parsed.email).trim().toLowerCase(),
      hasPassword: String(saved.password ?? parsed.password ?? '').trim() !== '',
    };
  }
  const email = parsePureEmail(trimmed);
  const found = lookupGoogleAccount(email);
  if (found && String(found.email ?? '').trim()) {
    return {
      email: String(found.email ?? email).trim().toLowerCase(),
      hasPassword: String(found.password ?? '').trim() !== '',
    };
  }
  if (allowEmailOnlyNotInPool) {
    return { email, hasPassword: false };
  }
  throw new Error(`账号 ${email} 不在账号池中，请按 邮箱----密码 格式提供完整凭据`);
}

export function redactProxyLineForError(raw: string): string {
  const line = String(raw ?? '').trim();
  if (!line) return '';
  if (line.includes('://')) {
    try {
      const parsed = new URL(line);
      const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
      const host = parsed.hostname || '<host>';
      const port = parsed.port ? `:${parsed.port}` : '';
      const hasAuth = Boolean(parsed.username || parsed.password);
      return hasAuth ? `${scheme}://***@${host}${port}` : `${scheme}://${host}${port}`;
    } catch {
      const schemeEnd = line.indexOf('://');
      const scheme = line.slice(0, schemeEnd).toLowerCase();
      const rest = line.slice(schemeEnd + 3).split(/[?#]/, 1)[0];
      const atIdx = rest.lastIndexOf('@');
      if (atIdx >= 0) {
        return `${scheme}://***@${rest.slice(atIdx + 1)}`;
      }
      return `${scheme}://${rest}`;
    }
  }
  if (line.startsWith('[')) {
    const bracketColonIdx = line.indexOf(']:');
    if (bracketColonIdx < 0) return '<redacted>';
    const host = line.slice(0, bracketColonIdx + 1);
    const rest = line.slice(bracketColonIdx + 2).split(/[?#]/, 1)[0];
    const restParts = rest.split(':');
    const port = restParts[0].trim();
    return restParts.length > 1 ? `${host}:${port}:***` : `${host}:${port}`;
  }
  const colonParts = line.split(':');
  if (colonParts.length >= 3 && !colonParts[0].includes('@') && !colonParts[1].includes('@')) {
    return `${colonParts[0].trim()}:${colonParts[1].trim()}:***`;
  }
  const slashParts = line.split('/');
  if (slashParts.length >= 3 && !slashParts[0].includes('@') && !slashParts[1].includes('@')) {
    return `${slashParts[0].trim()}/${slashParts[1].trim()}/***`;
  }
  if (line.includes('@')) {
    const clean = line.split(/[?#]/, 1)[0];
    const atIdx = clean.lastIndexOf('@');
    return `***@${clean.slice(atIdx + 1)}`;
  }
  if (colonParts.length === 2) {
    return `${colonParts[0].trim()}:${colonParts[1].split(/[?#]/, 1)[0].trim()}`;
  }
  if (slashParts.length === 2) {
    return `${slashParts[0].trim()}/${slashParts[1].split(/[?#]/, 1)[0].trim()}`;
  }
  return '<redacted>';
}

export function validateProxyAddress(raw: string): void {
  const line = String(raw ?? '').trim();
  if (!line) return;
  let candidate = line;
  if (!candidate.includes('://')) {
    if (candidate.includes('@')) {
      candidate = `socks5://${candidate}`;
    } else {
      const colonParts = candidate.split(':');
      if (colonParts.length === 2 || colonParts.length === 4) {
        const host = colonParts[0].trim();
        const port = Number(colonParts[1].trim());
        if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
          throw new Error(`代理地址无效: ${redactProxyLineForError(line)}`);
        }
        return;
      }
      const slashParts = candidate.split('/');
      if (slashParts.length === 4) {
        const host = slashParts[0].trim();
        const port = Number(slashParts[1].trim());
        if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
          throw new Error(`代理地址无效: ${redactProxyLineForError(line)}`);
        }
        return;
      }
      throw new Error(`代理地址格式无效: ${redactProxyLineForError(line)}`);
    }
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`解析代理地址失败: ${redactProxyLineForError(line)}`);
  }
  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (scheme !== 'http' && scheme !== 'https' && scheme !== 'socks5' && scheme !== 'socks5h') {
    throw new Error(`不支持的代理协议: ${scheme}`);
  }
  const port = Number(parsed.port || '0');
  if (!parsed.hostname || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`代理地址缺少有效主机或端口: ${redactProxyLineForError(line)}`);
  }
}

export function buildWorkbenchProxyConfig(
  mode: string,
  manualLine: string,
  resinCountry: string,
  resinRegion: string,
  resinCity: string,
): WorkbenchProxyConfig {
  switch (mode.trim().toLowerCase()) {
    case 'resin': {
      const regionId = Number.parseInt(String(resinRegion ?? '').trim(), 10) || 0;
      const cityId = Number.parseInt(String(resinCity ?? '').trim(), 10) || 0;
      return {
        source: 'resin',
        rotationInterval: 1,
        resinCountryCode: String(resinCountry ?? '').trim(),
        ...(regionId > 0 ? { resinRegionPlaceId: regionId } : {}),
        ...(cityId > 0 ? { resinCityPlaceId: cityId } : {}),
      };
    }
    case 'manual':
      return {
        source: 'manual',
        rotationInterval: 1,
        manualMode: 'single',
        manualProxy: String(manualLine ?? '').trim(),
      };
    default:
      return {
        source: 'none',
        rotationInterval: 1,
      };
  }
}

export function checkWorkbenchProxySelection(mode: string, manualLine: string): void {
  const normMode = String(mode ?? '').trim().toLowerCase();
  const line = String(manualLine ?? '').trim();
  if (normMode === 'manual' && !line) {
    throw new Error('手动代理模式下请填写代理地址');
  }
  if (line) {
    validateProxyAddress(line);
  }
}

export function resolveWorkbenchProxyConfig(
  mode: string,
  manualLine: string,
  resinCountry: string,
  resinRegion: string,
  resinCity: string,
): WorkbenchProxyConfig {
  const normMode = String(mode ?? '').trim().toLowerCase();
  const line = String(manualLine ?? '').trim();
  checkWorkbenchProxySelection(normMode, line);
  return buildWorkbenchProxyConfig(normMode, line, resinCountry, resinRegion, resinCity);
}

export function taskConfigWithSections(params: {
  workflow: string;
  executionRange?: string;
  executionMode?: string;
  autoErrorAction?: string;
  module?: Record<string, unknown>;
  account?: Record<string, unknown>;
  proxy?: WorkbenchProxyConfig | Record<string, unknown>;
  sms?: Record<string, unknown>;
  webSession?: Record<string, unknown>;
}): Record<string, unknown> {
  const runtime: Record<string, unknown> = {
    workflow: params.workflow,
  };
  if (params.executionRange !== undefined) {
    runtime.executionRange = params.executionRange;
  }
  if (params.executionMode !== undefined) {
    runtime.executionMode = params.executionMode;
  }
  if (params.autoErrorAction !== undefined) {
    runtime.autoErrorAction = params.autoErrorAction;
  }
  return {
    runtime,
    module: params.module ?? {},
    ...(params.account ? { account: params.account } : {}),
    ...(params.proxy ? { proxy: params.proxy } : {}),
    ...(params.sms ? { sms: params.sms } : {}),
    ...(params.webSession ? { webSession: params.webSession } : {}),
  };
}

export function taskAccountSettings(cfg: Record<string, unknown> | undefined): {
  source?: string;
  manualAccounts?: string[];
} {
  if (!cfg || typeof cfg !== 'object') return {};
  const acc = cfg.account;
  if (!acc || typeof acc !== 'object') return {};
  const rec = acc as Record<string, unknown>;
  return {
    source: typeof rec.source === 'string' ? rec.source : undefined,
    manualAccounts: Array.isArray(rec.manualAccounts)
      ? rec.manualAccounts.map((x) => String(x ?? '').trim()).filter(Boolean)
      : undefined,
  };
}

export function taskRuntimeConfig(cfg: Record<string, unknown> | undefined): {
  workflow: string;
  executionRange: string;
} {
  const rt = cfg && typeof cfg.runtime === 'object' ? (cfg.runtime as Record<string, unknown>) : {};
  return {
    workflow: String(rt.workflow ?? '').trim(),
    executionRange: String(rt.executionRange ?? '').trim(),
  };
}

export function taskModuleMap(cfg: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!cfg || typeof cfg.module !== 'object' || cfg.module === null) return {};
  return cfg.module as Record<string, unknown>;
}

export function recordOperationLog(
  action: string,
  target: string,
  summary: string,
  status: string,
  taskId: string,
  sessionId: string,
): void {
  try {
    const doc: OperationLogDoc = {
      id: newDocID('oplog'),
      action: action.trim(),
      target: target.trim(),
      summary: summary.trim(),
      status: status.trim() || 'ok',
      ...(taskId.trim() ? { taskId: taskId.trim() } : {}),
      ...(sessionId.trim() ? { sessionId: sessionId.trim() } : {}),
      createdAt: nowUnixMs(),
    };
    docPut(doc.id, doc, COLLECTION_OPERATION_LOGS);
  } catch {
    // non-fatal operation logging
  }
}

export function handleOperationLogsList(payload: unknown): OperationLogListResponse {
  const req = parsePayload<OperationLogListRequest>(payload);
  const rawPageSize = Number(req.pageSize);
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize > 0
      ? Math.min(200, Math.max(1, Math.floor(rawPageSize)))
      : 20;
  const rawPage = Number(req.page);
  const requestedPage = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;
  const search = String(req.search ?? '').trim().toLowerCase();
  const actionFilter = String(req.action ?? '').trim().toLowerCase();

  const docs = docList<OperationLogDoc>(COLLECTION_OPERATION_LOGS);
  const actionSet = new Set<string>();
  const filtered: OperationLogDoc[] = [];
  for (const item of docs) {
    if (!item || typeof item !== 'object') continue;
    const actionName = String(item.action ?? '').trim();
    if (actionName) actionSet.add(actionName);
    if (actionFilter && actionName.toLowerCase() !== actionFilter) {
      continue;
    }
    if (search) {
      const haystack = `${item.action ?? ''} ${item.target ?? ''} ${item.summary ?? ''} ${item.taskId ?? ''}`.toLowerCase();
      if (!haystack.includes(search)) continue;
    }
    filtered.push(item);
  }
  filtered.sort((a, b) => {
    if (a.createdAt === b.createdAt) {
      return String(b.id ?? '').localeCompare(String(a.id ?? ''));
    }
    return b.createdAt - a.createdAt;
  });

  const actions = Array.from(actionSet).sort((a, b) => a.localeCompare(b));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const start = Math.min((page - 1) * pageSize, total);
  const end = Math.min(start + pageSize, total);
  return {
    items: filtered.slice(start, end),
    total,
    page,
    pageSize,
    totalPages,
    actions,
  };
}

export interface RenewableStateLockHandle {
  acquired: boolean;
  renew: (nextTtlMs?: number) => void;
  assertHeld: () => void;
  release: () => void;
}

interface RenewableStateLockRecord {
  token: string;
  expiresAt: number;
}

export function acquireStateLock(key: string, ttlMs: number): { release: () => void; acquired: boolean } {
  const res = stateLock(key, ttlMs);
  if (!res.acquired || !res.token) {
    return { release: () => {}, acquired: false };
  }
  let released = false;
  return {
    acquired: true,
    release: () => {
      if (released) return;
      released = true;
      try {
        stateUnlock(key, res.token);
      } catch {
        // ignore unlock failure
      }
    },
  };
}

export function waitStateLock(key: string, lockTtlMs: number, waitTimeoutMs = 5_000): () => void {
  const deadline = nowUnixMs() + Math.max(0, waitTimeoutMs);
  for (;;) {
    const attempt = acquireStateLock(key, lockTtlMs);
    if (attempt.acquired) {
      return attempt.release;
    }
    if (nowUnixMs() >= deadline) {
      throw workbenchActionError('CONFLICT', `等待锁超时（${key}），请稍后重试`);
    }
    runtimeSleep(10);
  }
}

export function acquireRenewableStateLock(
  key: string,
  ttlMs: number,
  waitTimeoutMs = 0,
): RenewableStateLockHandle {
  const effTtlMs = Math.max(1_000, ttlMs);
  const deadline = nowUnixMs() + Math.max(0, waitTimeoutMs);
  const token = am.crypto.randomBytes({ size: 16, encoding: 'hex' }).data;
  const noopHandle: RenewableStateLockHandle = {
    acquired: false,
    renew: () => {},
    assertHeld: () => {},
    release: () => {},
  };

  let currentExpiresAt = 0;
  for (;;) {
    const nowMs = nowUnixMs();
    const cur = stateGet<RenewableStateLockRecord>(key);
    const heldByOther =
      cur.exists &&
      cur.value !== null &&
      typeof cur.value === 'object' &&
      typeof cur.value.expiresAt === 'number' &&
      cur.value.expiresAt > nowMs;
    if (heldByOther) {
      if (waitTimeoutMs <= 0 || nowMs >= deadline) {
        return noopHandle;
      }
      runtimeSleep(10);
      continue;
    }
    const nextExpiresAt = nowMs + effTtlMs;
    const next: RenewableStateLockRecord = { token, expiresAt: nextExpiresAt };
    const expected = cur.exists ? cur.value : undefined;
    if (stateCas(key, expected, next, effTtlMs)) {
      currentExpiresAt = nextExpiresAt;
      break;
    }
    if (waitTimeoutMs > 0 && nowUnixMs() >= deadline) {
      return noopHandle;
    }
    runtimeSleep(10);
  }

  let held = true;
  let released = false;
  return {
    acquired: true,
    renew: (nextTtlMs?: number) => {
      if (released || !held) {
        throw workbenchActionError('CONFLICT', `锁已释放或丢失（${key}）`);
      }
      const nextDur = Math.max(1_000, nextTtlMs ?? effTtlMs);
      for (let attempt = 0; attempt < 4; attempt++) {
        const cur = stateGet<RenewableStateLockRecord>(key);
        if (!cur.exists || !cur.value || cur.value.token !== token) {
          held = false;
          throw workbenchActionError('CONFLICT', `锁已失效或被其他操作占用（${key}）`);
        }
        const nextExpiresAt = nowUnixMs() + nextDur;
        const next: RenewableStateLockRecord = { token, expiresAt: nextExpiresAt };
        if (stateCas(key, cur.value, next, nextDur)) {
          currentExpiresAt = nextExpiresAt;
          return;
        }
      }
      held = false;
      throw workbenchActionError('CONFLICT', `锁续租并发冲突（${key}）`);
    },
    assertHeld: () => {
      if (released || !held) {
        throw workbenchActionError('CONFLICT', `锁已释放或丢失（${key}）`);
      }
      const cur = stateGet<RenewableStateLockRecord>(key);
      if (
        !cur.exists ||
        !cur.value ||
        cur.value.token !== token ||
        typeof cur.value.expiresAt !== 'number' ||
        cur.value.expiresAt <= nowUnixMs()
      ) {
        held = false;
        throw workbenchActionError('CONFLICT', `锁已过期或被其他操作抢占（${key}），当前租约到期时间 ${currentExpiresAt}`);
      }
    },
    release: () => {
      if (released) return;
      released = true;
      held = false;
      try {
        for (let attempt = 0; attempt < 4; attempt++) {
          const cur = stateGet<RenewableStateLockRecord>(key);
          if (!cur.exists || !cur.value || cur.value.token !== token) {
            return;
          }
          if (stateCas(key, cur.value, { token: '', expiresAt: 0 }, 1)) {
            return;
          }
        }
      } catch {
        // ignore unlock failure so primary error is preserved
      }
    },
  };
}

interface BusyAccountEntry {
  expiresAt: number;
  token: string;
}

function pruneExpiredBusyAccounts(
  map: Record<string, BusyAccountEntry> | null | undefined,
  nowMs: number,
): Record<string, BusyAccountEntry> {
  const out: Record<string, BusyAccountEntry> = {};
  if (!map || typeof map !== 'object') return out;
  for (const [k, entry] of Object.entries(map)) {
    if (
      entry &&
      typeof entry === 'object' &&
      typeof entry.expiresAt === 'number' &&
      entry.expiresAt > nowMs &&
      typeof entry.token === 'string' &&
      entry.token.length > 0
    ) {
      out[k] = entry;
    }
  }
  return out;
}

export function acquireAccounts(...emails: string[]): () => void {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const raw of emails) {
    const norm = normalizeIntakeEmail(raw);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    keys.push(norm);
  }
  if (keys.length === 0) return () => {};

  const token = am.crypto.randomBytes({ size: 12, encoding: 'hex' }).data;
  for (let attempt = 0; attempt < 16; attempt++) {
    const nowMs = nowUnixMs();
    const cur = stateGet<Record<string, BusyAccountEntry>>(STATE_KEY_BUSY_ACCOUNTS);
    const active = pruneExpiredBusyAccounts(cur.value, nowMs);
    for (const k of keys) {
      if (active[k] !== undefined) {
        throw workbenchActionError('CONFLICT', `账号 ${k} 正在执行其他操作，请等待当前操作完成后再试`);
      }
    }
    const expiry = nowMs + BUSY_ACCOUNT_LOCK_TTL_MS;
    const next: Record<string, BusyAccountEntry> = { ...active };
    for (const k of keys) {
      next[k] = { expiresAt: expiry, token };
    }
    const expected = cur.exists ? cur.value : undefined;
    if (!stateCas(STATE_KEY_BUSY_ACCOUNTS, expected, next, BUSY_ACCOUNT_LOCK_TTL_MS)) {
      continue;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (let relAttempt = 0; relAttempt < 16; relAttempt++) {
        const latest = stateGet<Record<string, BusyAccountEntry>>(STATE_KEY_BUSY_ACCOUNTS);
        if (!latest.exists || !latest.value) return;
        const nextMap = pruneExpiredBusyAccounts(latest.value, nowUnixMs());
        let changed = false;
        for (const k of keys) {
          if (nextMap[k]?.token === token) {
            delete nextMap[k];
            changed = true;
          }
        }
        if (!changed) return;
        if (stateCas(STATE_KEY_BUSY_ACCOUNTS, latest.value, nextMap, BUSY_ACCOUNT_LOCK_TTL_MS)) {
          return;
        }
      }
    };
  }
  throw workbenchActionError('CONFLICT', '账号状态并发更新冲突，请稍后重试');
}

export function listBusyAccountsFromState(): string[] {
  try {
    const cur = stateGet<Record<string, BusyAccountEntry>>(STATE_KEY_BUSY_ACCOUNTS);
    if (!cur.exists || !cur.value) return [];
    const active = pruneExpiredBusyAccounts(cur.value, nowUnixMs());
    return Object.keys(active).sort();
  } catch {
    return [];
  }
}

export function ensureWorkbenchGroup(): number {
  const groups = tasksListGroups();
  for (const g of groups) {
    if (String(g.name ?? '').trim().toLowerCase() === WORKBENCH_GROUP_NAME.toLowerCase()) {
      const id = Number(g.id ?? 0);
      if (id > 0) return id;
    }
  }
  try {
    const created = tasksCreateGroup(WORKBENCH_GROUP_NAME);
    const id = Number(created.id ?? 0);
    if (id > 0) return id;
  } catch {
    const retryGroups = tasksListGroups();
    for (const g of retryGroups) {
      if (String(g.name ?? '').trim().toLowerCase() === WORKBENCH_GROUP_NAME.toLowerCase()) {
        const id = Number(g.id ?? 0);
        if (id > 0) return id;
      }
    }
  }
  throw new Error('创建谷歌工作台任务分组失败');
}

export function latestTaskSessionID(taskId: string): string {
  try {
    const view = tasksRuntimeLogs(taskId, '', 0);
    const sessions = Array.isArray(view.sessions) ? view.sessions : [];
    if (sessions.length === 0) return '';
    return String((sessions[0] as Record<string, unknown>).id ?? '').trim();
  } catch {
    return '';
  }
}

export function snapshotTasksList(): StoredTaskRecord[] {
  const snap = tasksSnapshot();
  const rawTasks = Array.isArray(snap.tasks) ? snap.tasks : [];
  return rawTasks.map((t) => t as StoredTaskRecord);
}

export function accountWebSessionKey(pool: string, accountId: string): string {
  const p = pool.trim().toLowerCase();
  const id = accountId.trim();
  if (!p || !id) {
    throw new Error('account pool and account id are required for account web session persistence');
  }
  return `account/${p}/${id}/profile`;
}

export function taskWebSessionKey(task: Pick<StoredTaskRecord, 'id' | 'moduleId' | 'config'>): string {
  const rt = task.config && typeof task.config.runtime === 'object' ? (task.config.runtime as Record<string, unknown>) : {};
  const parentId = String(rt.parentTaskId ?? '').trim() || String(task.id ?? '').trim();
  const ns = String(task.moduleId ?? '').trim() || MODULE_GOOGLE;
  if (!parentId) {
    throw new Error('task identity is required for task web session persistence');
  }
  return `${ns}/task/${parentId}/profile`;
}

export function siteDomain(value: string): string {
  let host = String(value ?? '').trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!host) return '';
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname.toLowerCase();
    } catch {
      return '';
    }
  }
  if (!host) return '';
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    return host;
  }
  try {
    const res = am.domain.effectiveTLDPlusOne({ host });
    if (res.effectiveTLDPlusOne) return res.effectiveTLDPlusOne;
  } catch {
    // fallback to raw host
  }
  return host;
}

interface SnapshotShape {
  currentUrl?: string;
  cookies?: Record<string, Array<{ domain?: string; [k: string]: unknown }>>;
  localStorage?: Record<string, Record<string, unknown>>;
  sessionStorage?: Record<string, Record<string, unknown>>;
  passkeys?: Array<{ rpId?: string; [k: string]: unknown }>;
  siteUpdatedAt?: Record<string, unknown>;
  [k: string]: unknown;
}

export function snapshotHasSessionData(snapshot: Record<string, unknown> | undefined | null): boolean {
  if (!snapshot || typeof snapshot !== 'object') return false;
  const s = snapshot as SnapshotShape;
  const hasCookies = Boolean(s.cookies && Object.keys(s.cookies).length > 0);
  const hasLS = Boolean(s.localStorage && Object.keys(s.localStorage).length > 0);
  const hasSS = Boolean(s.sessionStorage && Object.keys(s.sessionStorage).length > 0);
  return hasCookies || hasLS || hasSS;
}

export function loginSiteDomains(snapshot: SnapshotShape): string[] {
  const sites = new Set<string>();
  if (snapshot.cookies) {
    for (const [origin, list] of Object.entries(snapshot.cookies)) {
      const od = siteDomain(origin);
      if (od) sites.add(od);
      if (Array.isArray(list)) {
        for (const c of list) {
          if (c && typeof c.domain === 'string' && c.domain) {
            const cd = siteDomain(c.domain);
            if (cd) sites.add(cd);
          }
        }
      }
    }
  }
  for (const map of [snapshot.localStorage, snapshot.sessionStorage]) {
    if (map) {
      for (const origin of Object.keys(map)) {
        const od = siteDomain(origin);
        if (od) sites.add(od);
      }
    }
  }
  if (Array.isArray(snapshot.passkeys)) {
    for (const pk of snapshot.passkeys) {
      if (pk && typeof pk.rpId === 'string') {
        const rd = siteDomain(pk.rpId);
        if (rd) sites.add(rd);
      }
    }
  }
  sites.delete('');
  return Array.from(sites).sort();
}

function siteCookieCounts(snapshot: SnapshotShape): Record<string, number> {
  const counts: Record<string, number> = {};
  if (!snapshot.cookies) return counts;
  for (const [origin, list] of Object.entries(snapshot.cookies)) {
    if (!Array.isArray(list)) continue;
    for (const c of list) {
      const site = (c && typeof c.domain === 'string' ? siteDomain(c.domain) : '') || siteDomain(origin);
      if (site) counts[site] = (counts[site] ?? 0) + 1;
    }
  }
  return counts;
}

function siteStorageCounts(snapshot: SnapshotShape): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const map of [snapshot.localStorage, snapshot.sessionStorage]) {
    if (!map) continue;
    for (const [origin, vals] of Object.entries(map)) {
      const site = siteDomain(origin);
      if (site && vals && Object.keys(vals).length > 0) {
        counts[site] = (counts[site] ?? 0) + Object.keys(vals).length;
      }
    }
  }
  if (Array.isArray(snapshot.passkeys)) {
    for (const pk of snapshot.passkeys) {
      const site = pk && typeof pk.rpId === 'string' ? siteDomain(pk.rpId) : '';
      if (site) counts[site] = (counts[site] ?? 0) + 1;
    }
  }
  return counts;
}

export function removedLoginSites(prev: SnapshotShape, next: SnapshotShape): string[] {
  const removed: string[] = [];
  if (prev.cookies) {
    for (const [origin, prevCookies] of Object.entries(prev.cookies)) {
      const nextCookies = next.cookies?.[origin];
      if (Array.isArray(prevCookies) && prevCookies.length > 0 && (!Array.isArray(nextCookies) || nextCookies.length === 0)) {
        removed.push(origin);
      }
    }
  }
  return removed.sort();
}

export function filterEmptySitesForFailure(
  baseline: SnapshotShape,
  candidate: SnapshotShape,
): { snapshot: Record<string, unknown>; keep: boolean } {
  const baseCookies = siteCookieCounts(baseline);
  const candCookies = siteCookieCounts(candidate);
  const baseStorage = siteStorageCounts(baseline);
  const candStorage = siteStorageCounts(candidate);
  const wiped = new Set<string>();

  const checkSite = (site: string) => {
    if (!site) return;
    if ((baseCookies[site] ?? 0) > 0 && (candCookies[site] ?? 0) === 0) {
      wiped.add(site);
      return;
    }
    if ((baseCookies[site] ?? 0) === 0 && (baseStorage[site] ?? 0) > 0 && (candCookies[site] ?? 0) === 0 && (candStorage[site] ?? 0) === 0) {
      wiped.add(site);
    }
  };
  for (const site of loginSiteDomains(candidate)) checkSite(site);
  if (candidate.currentUrl) checkSite(siteDomain(candidate.currentUrl));

  const filtered = JSON.parse(JSON.stringify(candidate)) as SnapshotShape;
  if (wiped.size > 0) {
    if (filtered.cookies) {
      for (const [origin, cookies] of Object.entries(filtered.cookies)) {
        const kept = (cookies ?? []).filter((c) => {
          const s = (c && typeof c.domain === 'string' ? siteDomain(c.domain) : '') || siteDomain(origin);
          return !wiped.has(s);
        });
        if (kept.length === 0) delete filtered.cookies[origin];
        else filtered.cookies[origin] = kept;
      }
    }
    if (filtered.localStorage) {
      for (const origin of Object.keys(filtered.localStorage)) {
        if (wiped.has(siteDomain(origin))) delete filtered.localStorage[origin];
      }
    }
    if (filtered.sessionStorage) {
      for (const origin of Object.keys(filtered.sessionStorage)) {
        if (wiped.has(siteDomain(origin))) delete filtered.sessionStorage[origin];
      }
    }
    if (Array.isArray(filtered.passkeys)) {
      filtered.passkeys = filtered.passkeys.filter((pk) => !wiped.has(siteDomain(pk.rpId ?? '')));
    }
    if (filtered.siteUpdatedAt) {
      for (const site of Object.keys(filtered.siteUpdatedAt)) {
        if (wiped.has(siteDomain(site))) delete filtered.siteUpdatedAt[site];
      }
    }
    if (filtered.currentUrl && wiped.has(siteDomain(filtered.currentUrl))) {
      filtered.currentUrl = '';
    }
  }
  return { snapshot: filtered, keep: loginSiteDomains(filtered).length > 0 };
}

export function resolveWorkbenchProtocolProxy(
  email: string,
  spec: WorkbenchProtocolProxySpec,
): { binding: Record<string, unknown> | null; leaseId: string } {
  let normMode = String(spec.mode ?? '').trim().toLowerCase();
  const line = String(spec.manualProxy ?? '').trim();
  if (!normMode && line) normMode = 'manual';

  if (normMode === 'manual') {
    if (!line) {
      throw new Error('手动代理模式下请填写代理地址');
    }
    validateProxyAddress(line);
    const leaseId = `google-workbench-proxy:${normalizeIntakeEmail(email)}:${nowUnixMs()}`;
    let resolved: Record<string, unknown>;
    try {
      resolved = proxyResolveBrowser({
        taskId: leaseId,
        workerId: leaseId,
        enabled: true,
        source: 'manual',
        manualMode: 'single',
        manualProxy: line,
      });
    } catch (err) {
      throw new Error(`解析手动代理失败: ${errorMessage(err)}`);
    }
    if (!resolved.enabled) {
      throw new Error('手动代理不可用');
    }
    return { binding: resolved, leaseId };
  }

  if (normMode === 'resin') {
    const countryCode = String(spec.resinCountryCode ?? '').trim().toUpperCase();
    const leaseId = `google-workbench-resin:${normalizeIntakeEmail(email)}:${nowUnixMs()}`;
    let resolved: Record<string, unknown>;
    try {
      resolved = proxyResolveBrowser({
        taskId: leaseId,
        parentTaskId: 'google-workbench-family-confirm',
        workerId: leaseId,
        enabled: true,
        source: 'resin',
        resinCountryCode: countryCode,
        resinResidentialOnly: Boolean(spec.resinResidentialOnly),
        rotationInterval: 1,
        cooldownMillis: 60_000,
        warmTargetSize: 1,
      });
    } catch (err) {
      if (countryCode) {
        throw new Error(`获取 Resin 代理失败（地区:${countryCode}）: ${errorMessage(err)}`);
      }
      throw new Error(`获取 Resin 代理失败: ${errorMessage(err)}`);
    }
    return { binding: resolved, leaseId };
  }

  if (normMode === '' || normMode === 'none') {
    return { binding: null, leaseId: '' };
  }
  throw new Error(`不支持的代理模式: ${spec.mode}`);
}

export function acquireProtocolClientForEmail(
  email: string,
  proxyMode: string,
  proxyLine: string,
): { client: ProtocolClientHandle; proxyBinding: Record<string, unknown> | null; cleanup: (opErr?: unknown) => void } {
  return acquireProtocolClientWithProxy(email, { mode: proxyMode, manualProxy: proxyLine });
}

export function acquireProtocolClientWithProxy(
  email: string,
  spec: WorkbenchProtocolProxySpec,
): { client: ProtocolClientHandle; proxyBinding: Record<string, unknown> | null; cleanup: (opErr?: unknown) => void } {
  const acct = lookupGoogleAccount(email);
  if (!acct || !acct.id) {
    throw workbenchActionError('CREDENTIALS_REQUIRED', `账号池中未找到 ${email} 的凭据，请先补录`, { email });
  }
  const sessionKey = accountWebSessionKey(POOL.GOOGLE, acct.id);
  const lease = webSessionTryAcquire(sessionKey);
  if (!lease.acquired) {
    throw workbenchActionError('CONFLICT', `账号 ${email} 正在被其他任务使用，请稍后再试`);
  }
  const releaseSession = () => {
    if (lease.leaseId) {
      try {
        webSessionRelease(lease.leaseId);
      } catch {
        // ignore release error
      }
    }
  };

  let loaded: { snapshot: Record<string, unknown>; found: boolean };
  try {
    loaded = webSessionLoad(sessionKey);
  } catch (err) {
    releaseSession();
    throw err;
  }
  const snap = (loaded.snapshot ?? {}) as SnapshotShape;
  if (!loaded.found || !snap.cookies || Object.keys(snap.cookies).length === 0) {
    releaseSession();
    throw workbenchActionError('AUTH_REQUIRED', `账号 ${email} Cookie 已失效，是否使用任务运行`, { email });
  }

  let proxyBinding: Record<string, unknown> | null = null;
  let proxyLeaseId = '';
  try {
    const resolved = resolveWorkbenchProtocolProxy(email, spec);
    proxyBinding = resolved.binding;
    proxyLeaseId = resolved.leaseId;
  } catch (err) {
    releaseSession();
    throw err;
  }

  const releaseProxy = () => {
    if (!proxyLeaseId) return;
    try {
      proxyReleaseLease(proxyLeaseId);
    } catch {
      // ignore
    }
    try {
      proxyReleaseTask(proxyLeaseId);
    } catch {
      // ignore
    }
  };

  let client: ProtocolClientHandle;
  try {
    client = openProtocolClient(
      proxyBinding
        ? {
            proxy: proxyBinding,
            trustedProxy: Boolean(proxyBinding.trustedProxy),
            adminDefault: Boolean(proxyBinding.adminDefault),
            hideGatewayDetail: Boolean(proxyBinding.hideGatewayDetail),
            regionLabel: String(proxyBinding.sanitizedRegion ?? ''),
            snapshot: snap,
          }
        : { snapshot: snap },
    );
  } catch (err) {
    releaseProxy();
    releaseSession();
    throw err;
  }

  let cleaned = false;
  const cleanup = (opErr?: unknown) => {
    if (cleaned) return;
    cleaned = true;
    try {
      const updated = client.snapshot<SnapshotShape>();
      if (opErr && isGoogleProtocolAuthRequiredError(opErr)) {
        // keep stored session untouched
      } else if (opErr) {
        const filtered = filterEmptySitesForFailure(snap, updated);
        if (filtered.keep) {
          webSessionSaveWithRemovedSites(sessionKey, filtered.snapshot, []);
        }
      } else {
        webSessionSaveWithRemovedSites(sessionKey, updated as Record<string, unknown>, removedLoginSites(snap, updated));
      }
    } catch {
      // ignore snapshot persistence failure on cleanup
    }
    try {
      client.close();
    } catch {
      // ignore close failure
    }
    releaseProxy();
    releaseSession();
  };

  return { client, proxyBinding, cleanup };
}

export function runSafeTasksGet(id: string): StoredTaskRecord | null {
  try {
    return tasksGetTask(id) as unknown as StoredTaskRecord;
  } catch {
    return null;
  }
}
