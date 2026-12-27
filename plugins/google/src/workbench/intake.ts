import {
  browserExportWebSession,
  browserFill,
  browserGetState,
  browserImportWebSession,
  browserOpenURL,
  browserQueryElements,
  browserSolveTurnstile,
  browserSubmitForm,
  controlNodesAcquire,
  controlNodesRelease,
  documentDeleteWithTask,
  documentReplaceAndClearTaskProfile,
  openProtocolClient,
  runtimeSleep,
  stateCas,
  stateDelete,
  stateGet,
  stateSet,
  tasksCreateTask,
  tasksUpdateTask,
  webSessionAcquire,
  webSessionLoad,
  webSessionPrepare,
  webSessionRelease,
  webSessionSave,
  webSessionSyncIdentity,
  type BrowserState,
  type ControlNode,
  type ProtocolClientHandle,
} from '@am/compat';
import {
  ACCOUNT_FIELD_ANTIGRAVITY_RT,
  MODULE_GOOGLE,
  WORKFLOW_PROTOCOL_LOGIN,
} from '../contract.ts';
import { errorMessage, type GoogleAccountRecord } from '../runtime.ts';
import {
  COLLECTION_INTAKE_ASSIGNMENTS,
  COLLECTION_INTAKE_PUSHES,
  COLLECTION_INTAKE_SETTINGS,
  COLLECTION_INTAKE_SITES,
  DOC_KEY_INTAKE_AUTO_POLL,
  INTAKE_PROXY_STATUS_OCCUPIED,
  INTAKE_PUSH_STATUS_FAILED,
  INTAKE_PUSH_STATUS_PENDING,
  INTAKE_PUSH_STATUS_PUSHED,
  INTAKE_PUSH_STATUS_QUEUED,
  INTAKE_PUSH_STATUS_SKIPPED_NO_RT,
  INTAKE_SITE_STATUS_COOKIE_EXPIRED,
  INTAKE_SITE_STATUS_ERROR,
  INTAKE_SITE_STATUS_READY,
  INTAKE_SITE_STATUS_UNCHECKED,
  INTAKE_SITE_URL,
  INTAKE_TARGET_CHANNEL_NAME,
  type IntakeAssignmentDoc,
  type IntakeAssignmentSaveRequest,
  type IntakeAutoPollDoc,
  type IntakeProxyDoc,
  type IntakePushDoc,
  type IntakePushInput,
  type IntakeSiteAccountDoc,
  type IntakeSiteSaveRequest,
} from './types.ts';
import {
  acquireRenewableStateLock,
  docDelete,
  docGet,
  docList,
  docPut,
  ensureWorkbenchGroup,
  INTAKE_RUN_LOCK_TTL_MS,
  INTAKE_SITE_LOCK_TTL_MS,
  INTAKE_STATUS_TTL_MS,
  lookupGoogleAccount,
  newDocID,
  newIntakeUUID,
  normalizeIntakeEmail,
  nowUnixMs,
  parsePayload,
  recordOperationLog,
  snapshotHasSessionData,
  snapshotTasksList,
  STATE_KEY_INTAKE_COOLDOWN_KEYS,
  STATE_KEY_INTAKE_RUN_LOCK,
  STATE_KEY_INTAKE_STATUS,
  STATE_PREFIX_INTAKE_COOLDOWN,
  STATE_PREFIX_INTAKE_SITE_CHECK_AT,
  STATE_PREFIX_INTAKE_SITE_LOCK,
  taskConfigWithSections,
  TASK_STATUS_RUNNING,
  TASK_STATUS_STOPPING,
  taskWebSessionKey,
  workbenchActionError,
  type RenewableStateLockHandle,
  type StoredTaskRecord,
} from './helpers.ts';
import {
  effectiveIntakeProxyStatus,
  ensureAvailableProxiesForSite,
  intakeAssignmentKey,
  intakeProxyURL,
  intakePushKey,
  loadIntakeProxyDoc,
  loadIntakeProxyDocs,
  markIntakeProxyOccupied,
  reassignIntakeProxyForEmail,
} from './intake_proxies.ts';

const INTAKE_BROWSER_REFRESH_COOLDOWN_MS = 5 * 60 * 1000;
const STATE_KEY_INTAKE_SITE_URL = 'intake:site_url';

interface IntakeRuntimeStatus {
  running: boolean;
  lastRunAt: number;
  lastTickAt: number;
  lastSummary: string;
  lastError: string;
}

export interface IntakeChannelOption {
  channelKey: string;
  channelName: string;
  accepting: boolean;
  canCreate: boolean;
  gap: number;
  pauseReason: string;
  gapNote: string;
  credentialFormat: string;
  methods: string[];
  batch: { maxRows: number; methods: string[] };
  inflight: { limit: number; used: number; remaining: number };
  plans: Array<{ key: string; label: string; available: boolean; methods: string[] }>;
  fields: Array<{ key: string; required: boolean; type: string }>;
}

export interface IntakeOptionsPayload {
  channels: IntakeChannelOption[];
  selectedChannelKey: string;
  credentialFormat: string;
  methods: string[];
  batch: { maxRows: number; methods: string[] };
  inflight: { limit: number; used: number; remaining: number };
  plans: Array<{ key: string; label: string; available: boolean; methods: string[] }>;
  fields: Array<{ key: string; required: boolean; type: string }>;
}

class IntakeAuthError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(status === 0 ? 'site intake session is missing' : `site intake options requires login (HTTP ${status})`);
    this.status = status;
  }
}

class IntakeCooldownError extends Error {
  readonly baseMessage: string;
  readonly remainingMs: number;
  constructor(baseMessage: string, remainingMs: number) {
    super(`${baseMessage}（自动弹窗刷新冷却中，剩余 ${Math.floor(remainingMs / 1000) + 1}s）`);
    this.baseMessage = baseMessage;
    this.remainingMs = remainingMs;
  }
}

function isIntakeAuthError(err: unknown): err is IntakeAuthError {
  return err instanceof IntakeAuthError;
}

function intakeFixedTaskName(doc: IntakeSiteAccountDoc): string {
  const label = doc.name.trim() || doc.username.trim() || doc.id.trim();
  return `上号管理 · ${label}`;
}

function findIntakeSiteTask(doc: IntakeSiteAccountDoc): StoredTaskRecord | null {
  const tasks = snapshotTasksList();
  const uid = String(doc.taskSyncUid ?? '').trim();
  if (uid) {
    return (
      tasks.find(
        (t) => t.moduleId === MODULE_GOOGLE && String(t.syncUid ?? '').trim() === uid,
      ) ?? null
    );
  }
  const siteId = doc.id.trim();
  if (!siteId) return null;
  for (const item of tasks) {
    if (item.moduleId !== MODULE_GOOGLE || !item.persistentData) continue;
    if (String(item.persistentData.intakeSiteId ?? '').trim() === siteId) {
      return item;
    }
  }
  return null;
}

function ensureIntakeSiteTask(doc: IntakeSiteAccountDoc): StoredTaskRecord {
  if (!doc.id.trim()) throw new Error('上号站点账号 ID 不能为空');
  const groupId = ensureWorkbenchGroup();
  const taskName = intakeFixedTaskName(doc);
  const binding = resolveIntakeSiteTaskBinding(doc as unknown as Record<string, unknown>);
  if (binding.task) {
    const existing = binding.task;
    let cur = existing;
    if (existing.name !== taskName && existing.status !== TASK_STATUS_RUNNING && existing.status !== TASK_STATUS_STOPPING) {
      cur = tasksUpdateTask({
        id: existing.id,
        syncUid: existing.syncUid,
        name: taskName,
        moduleId: existing.moduleId,
        groupId: existing.groupId,
        config: existing.config,
      }) as unknown as StoredTaskRecord;
    }
    if (doc.taskSyncUid !== cur.syncUid) {
      doc.taskSyncUid = cur.syncUid;
      saveIntakeSiteDoc(doc);
    }
    return cur;
  }
  if (binding.expectedTaskSyncUid) {
    throw workbenchActionError(
      'CONFLICT',
      `上号站点 ${doc.id.trim()} 关联任务 ${binding.expectedTaskSyncUid} 不存在，禁止新建覆盖`,
    );
  }

  const fixedCfg = taskConfigWithSections({
    workflow: WORKFLOW_PROTOCOL_LOGIN,
    executionRange: 'full',
    executionMode: 'auto',
  });
  const created = tasksCreateTask({
    name: taskName,
    moduleId: MODULE_GOOGLE,
    groupId,
    config: fixedCfg,
  }) as unknown as StoredTaskRecord;
  doc.taskSyncUid = created.syncUid;
  saveIntakeSiteDoc(doc);
  return created;
}

function ensureIntakeSiteTaskAndSessionKey(siteId: string): { task: StoredTaskRecord; key: string } {
  const doc = loadIntakeSiteDoc(siteId);
  if (!doc) throw new Error('上号站点账号不存在');
  const task = ensureIntakeSiteTask(doc);
  return { task, key: taskWebSessionKey(task) };
}

function normalizeIntakeSiteDoc(raw: Record<string, unknown>): IntakeSiteAccountDoc {
  const doc = { ...raw } as unknown as IntakeSiteAccountDoc;
  if (!String(doc.targetChannelName ?? '').trim()) doc.targetChannelName = INTAKE_TARGET_CHANNEL_NAME;
  if (!String(doc.status ?? '').trim()) doc.status = INTAKE_SITE_STATUS_UNCHECKED;
  return doc;
}

function loadRawIntakeSiteDoc(id: string): Record<string, unknown> | null {
  const key = id.trim();
  if (!key) return null;
  const res = docGet<unknown>(key, COLLECTION_INTAKE_SITES);
  if (!res.exists || res.value == null) return null;
  if (typeof res.value !== 'object' || Array.isArray(res.value)) {
    throw workbenchActionError('CONFLICT', `上号站点文档 ${key} 不是有效 JSON 对象`);
  }
  const raw = res.value as Record<string, unknown>;
  const rawId = String(raw.id ?? '').trim();
  if (rawId !== key) {
    throw workbenchActionError('CONFLICT', `上号站点文档键 ${key} 与文档 id (${rawId}) 不一致`);
  }
  return raw;
}

function resolveIntakeSiteTaskBinding(rawDoc: Record<string, unknown>): {
  taskId: string;
  expectedTaskSyncUid: string;
  task: StoredTaskRecord | null;
} {
  const tasks = snapshotTasksList();
  const expectedSyncUid = String(rawDoc.taskSyncUid ?? '').trim();
  const siteId = String(rawDoc.id ?? '').trim();

  if (expectedSyncUid) {
    const matches = tasks.filter((t) => String(t.syncUid ?? '').trim() === expectedSyncUid);
    if (matches.length > 1) {
      throw workbenchActionError('CONFLICT', `上号站点 ${siteId} 的同步标识 ${expectedSyncUid} 匹配到多个任务`);
    }
    if (matches.length === 1) {
      const hit = matches[0];
      if (hit.moduleId !== MODULE_GOOGLE) {
        throw workbenchActionError('CONFLICT', `上号站点 ${siteId} 的同步标识 ${expectedSyncUid} 归属于其他模块`);
      }
      const localId = String(hit.id ?? '').trim();
      if (!localId) {
        throw workbenchActionError('CONFLICT', `上号站点 ${siteId} 的关联任务缺少本地 ID`);
      }
      return { taskId: localId, expectedTaskSyncUid: expectedSyncUid, task: hit };
    }
    // Existing taskSyncUid did not match any current task: do NOT fall back to legacy intakeSiteId or recreate;
    // pass empty taskId + original expectedTaskSyncUid so the host rejects the dangling binding.
    return { taskId: '', expectedTaskSyncUid: expectedSyncUid, task: null };
  }

  if (!siteId) {
    return { taskId: '', expectedTaskSyncUid: '', task: null };
  }
  const legacyMatches = tasks.filter(
    (t) =>
      t.moduleId === MODULE_GOOGLE &&
      t.persistentData &&
      String(t.persistentData.intakeSiteId ?? '').trim() === siteId,
  );
  if (legacyMatches.length > 1) {
    throw workbenchActionError('CONFLICT', `上号站点 ${siteId} 的旧关联匹配到多个任务`);
  }
  if (legacyMatches.length === 1) {
    const hit = legacyMatches[0];
    const localId = String(hit.id ?? '').trim();
    const syncUid = String(hit.syncUid ?? '').trim();
    if (!localId || !syncUid) {
      throw workbenchActionError('CONFLICT', `上号站点 ${siteId} 的旧关联任务缺少本地 ID 或同步标识`);
    }
    return { taskId: localId, expectedTaskSyncUid: syncUid, task: hit };
  }
  return { taskId: '', expectedTaskSyncUid: '', task: null };
}

function buildNextIntakeSiteDoc(
  siteId: string,
  req: IntakeSiteSaveRequest,
  existing: IntakeSiteAccountDoc | null,
): {
  doc: IntakeSiteAccountDoc;
  reqUser: string;
  reqPass: string;
  credentialsChanged: boolean;
  usernameChanged: boolean;
} {
  const reqUser = String(req.username ?? '').trim();
  const reqPass = String(req.password ?? '');
  const usernameChanged = Boolean(existing && existing.username !== reqUser);
  if (usernameChanged && !reqPass) {
    throw new Error('修改站点用户名时请填写对应口令');
  }
  const credentialsChanged = !existing || usernameChanged || (reqPass !== '' && reqPass !== existing.password);
  const doc: IntakeSiteAccountDoc = existing
    ? {
        ...existing,
        id: existing.id,
        name: String(req.name ?? ''),
        username: reqUser,
        taskSyncUid: existing.taskSyncUid,
      }
    : {
        id: siteId,
        name: String(req.name ?? ''),
        username: reqUser,
        password: '',
        enabled: true,
        targetChannelName: INTAKE_TARGET_CHANNEL_NAME,
        status: INTAKE_SITE_STATUS_UNCHECKED,
        createdAt: 0,
        updatedAt: 0,
      };
  if (reqPass) doc.password = reqPass;
  if (!doc.password.trim()) throw new Error('请填写站点登录口令');
  if (req.enabled !== undefined && req.enabled !== null) doc.enabled = req.enabled;
  if (!doc.name.trim()) doc.name = doc.username;
  if (!doc.username.trim()) throw new Error('站点用户名不能为空');
  doc.status = INTAKE_SITE_STATUS_UNCHECKED;
  doc.lastError = '';
  return { doc, reqUser, reqPass, credentialsChanged, usernameChanged };
}

export function loadIntakeSiteDoc(id: string): IntakeSiteAccountDoc | null {
  const raw = loadRawIntakeSiteDoc(id);
  if (!raw) return null;
  return normalizeIntakeSiteDoc(raw);
}

export function loadIntakeSiteDocs(): IntakeSiteAccountDoc[] {
  const docs = docList<IntakeSiteAccountDoc>(COLLECTION_INTAKE_SITES).map((item) => ({
    ...item,
    targetChannelName: String(item.targetChannelName ?? '').trim() || INTAKE_TARGET_CHANNEL_NAME,
    status: String(item.status ?? '').trim() || INTAKE_SITE_STATUS_UNCHECKED,
  }));
  docs.sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return String(a.id ?? '').localeCompare(String(b.id ?? ''));
  });
  return docs;
}

export function saveIntakeSiteDoc(doc: IntakeSiteAccountDoc): IntakeSiteAccountDoc {
  const now = nowUnixMs();
  const next: IntakeSiteAccountDoc = {
    ...doc,
    id: String(doc.id ?? '').trim() || newDocID('intake'),
    name: String(doc.name ?? '').trim() || String(doc.username ?? '').trim(),
    username: String(doc.username ?? '').trim(),
    targetChannelName: String(doc.targetChannelName ?? '').trim() || INTAKE_TARGET_CHANNEL_NAME,
    status: String(doc.status ?? '').trim() || INTAKE_SITE_STATUS_UNCHECKED,
  };
  if (!next.name || !next.username) throw new Error('站点名称和用户名不能为空');
  const existing = loadIntakeSiteDoc(next.id);
  if (existing && !next.createdAt) next.createdAt = existing.createdAt;
  if (!next.createdAt) next.createdAt = now;
  next.updatedAt = now;
  docPut(next.id, next, COLLECTION_INTAKE_SITES);
  return next;
}

export function loadIntakeAssignmentDocs(): IntakeAssignmentDoc[] {
  const items = docList<IntakeAssignmentDoc>(COLLECTION_INTAKE_ASSIGNMENTS);
  items.sort((a, b) => {
    if (a.groupId !== b.groupId) return String(a.groupId).localeCompare(String(b.groupId));
    return normalizeIntakeEmail(a.email).localeCompare(normalizeIntakeEmail(b.email));
  });
  return items;
}

export function loadIntakePushDocs(): IntakePushDoc[] {
  return docList<IntakePushDoc>(COLLECTION_INTAKE_PUSHES);
}

function saveIntakePushDoc(doc: IntakePushDoc): void {
  const siteAccountId = String(doc.siteAccountId ?? '').trim();
  const email = normalizeIntakeEmail(doc.email);
  const next: IntakePushDoc = {
    ...doc,
    siteAccountId,
    email,
    key: intakePushKey(siteAccountId, email),
    updatedAt: nowUnixMs(),
  };
  docPut(next.key, next, COLLECTION_INTAKE_PUSHES);
}

function loadIntakeAutoPollSettings(): IntakeAutoPollDoc {
  try {
    const res = docGet<IntakeAutoPollDoc>(DOC_KEY_INTAKE_AUTO_POLL, COLLECTION_INTAKE_SETTINGS);
    if (!res.exists || !res.value) return { enabled: false };
    return { enabled: Boolean(res.value.enabled) };
  } catch {
    return { enabled: false };
  }
}

function loadIntakeRuntimeStatus(): IntakeRuntimeStatus {
  try {
    const res = stateGet<IntakeRuntimeStatus>(STATE_KEY_INTAKE_STATUS);
    if (res.exists && res.value) return res.value;
  } catch {
    // ignore
  }
  return { running: false, lastRunAt: 0, lastTickAt: 0, lastSummary: '', lastError: '' };
}

function updateIntakeRuntimeStatus(mutate: (st: IntakeRuntimeStatus) => void): void {
  for (let attempt = 0; attempt < 8; attempt++) {
    const cur = stateGet<IntakeRuntimeStatus>(STATE_KEY_INTAKE_STATUS);
    const base: IntakeRuntimeStatus =
      cur.exists && cur.value
        ? { ...cur.value }
        : { running: false, lastRunAt: 0, lastTickAt: 0, lastSummary: '', lastError: '' };
    mutate(base);
    if (stateCas(STATE_KEY_INTAKE_STATUS, cur.exists ? cur.value : undefined, base, INTAKE_STATUS_TTL_MS)) {
      return;
    }
  }
}

function intakeSiteBaseURL(): string {
  try {
    const res = stateGet<string>(STATE_KEY_INTAKE_SITE_URL);
    if (res.exists && typeof res.value === 'string') {
      const custom = res.value.trim();
      if (custom) return custom.endsWith('/') ? custom : `${custom}/`;
    }
  } catch {
    // ignore
  }
  return INTAKE_SITE_URL;
}

function intakeSiteMatches(state: BrowserState): boolean {
  try {
    const parsed = new URL(String(state.url ?? '').trim());
    return parsed.protocol.toLowerCase() === 'https:' && parsed.hostname.toLowerCase() === 'agy.bykey.ai';
  } catch {
    return false;
  }
}

function intakeSiteLoggedIn(state: BrowserState): boolean {
  if (state.lastNavigationError || state.pendingUrl) return false;
  if (String(state.url ?? '').toLowerCase().includes('challenges.cloudflare.com')) return false;
  if (!intakeSiteMatches(state) || !String(state.title ?? '').includes('量序云')) return false;
  const text = String(state.text ?? '');
  if (text.includes('登录量序云') && text.includes('口令')) return false;
  return text.includes('可选站点') || text.includes('退出');
}

function intakeBrowserNodeForLogin(siteId: string): { node: ControlNode; cleanup: () => void } {
  const { task, key: sessionKey } = ensureIntakeSiteTaskAndSessionKey(siteId);
  const lease = webSessionAcquire(sessionKey);
  const releaseSession = () => {
    if (lease.leaseId) {
      try {
        webSessionRelease(lease.leaseId);
      } catch {
        // ignore
      }
    }
  };
  let snapshot: Record<string, unknown>;
  try {
    snapshot = webSessionPrepare(sessionKey);
  } catch (err) {
    releaseSession();
    throw err;
  }
  const hadSavedState = snapshotHasSessionData(snapshot) || (Array.isArray(snapshot.passkeys) && snapshot.passkeys.length > 0);
  const sessionCtx = (snapshot.sessionContext && typeof snapshot.sessionContext === 'object' ? snapshot.sessionContext : {}) as Record<string, unknown>;
  let node: ControlNode;
  try {
    node = controlNodesAcquire({
      name: task.name,
      scopeId: task.id,
      ownerId: task.id,
      startUrl: 'about:blank',
      session: {
        ...sessionCtx,
        cookies: snapshot.cookies,
        localStorage: snapshot.localStorage,
        sessionStorage: snapshot.sessionStorage,
        passkeys: snapshot.passkeys,
      },
    });
  } catch (err) {
    releaseSession();
    throw err;
  }

  let released = false;
  const cleanup = () => {
    if (released) return;
    released = true;
    try {
      controlNodesRelease(node);
    } catch {
      // ignore
    }
    releaseSession();
  };

  if (node.adoptedIdentity && typeof node.adoptedIdentity === 'object') {
    try {
      webSessionSyncIdentity(sessionKey, node.adoptedIdentity as Record<string, unknown>);
    } catch (err) {
      cleanup();
      throw new Error(`同步 Nimbo 档案硬件身份失败: ${errorMessage(err)}`);
    }
  }
  if (!node.nimboSessionReady && hadSavedState) {
    try {
      browserImportWebSession(snapshot, node);
    } catch (err) {
      cleanup();
      throw err;
    }
  }
  return { node, cleanup };
}

function intakeWaitPageReady(node: ControlNode): BrowserState {
  const deadline = nowUnixMs() + 20_000;
  let last = browserGetState(node);
  while (nowUnixMs() < deadline) {
    const state = browserGetState(node);
    last = state;
    if (state.url && state.url !== 'about:blank' && state.title && state.readyState === 'complete') {
      return state;
    }
    runtimeSleep(500);
  }
  return last;
}

function intakeWaitForLogin(node: ControlNode, beforeSubmitUrl: string): void {
  let deadline = nowUnixMs() + 30_000;
  let turnstileChecked = false;
  while (nowUnixMs() < deadline) {
    const state = browserGetState(node);
    if (intakeSiteLoggedIn(state)) return;
    const loginFormVisible = browserQueryElements({ selector: '#console-login-username', visibleOnly: true, max: 1 }, node).length > 0;
    const submitted = !loginFormVisible || String(state.url ?? '').trim() !== beforeSubmitUrl;
    if (submitted && !turnstileChecked) {
      turnstileChecked = true;
      if (solveIntakeTurnstileIfPresent(node)) {
        deadline = nowUnixMs() + 30_000;
        continue;
      }
    }
    runtimeSleep(500);
  }
  throw new Error('等待站点登录完成超时');
}

function solveIntakeTurnstileIfPresent(node: ControlNode): boolean {
  const result = browserSolveTurnstile(
    {
      mode: 'existing_page',
      presentation: 'embedded',
      allowNotPresent: true,
      clickMethod: 'native',
      timeoutMs: 120_000,
    },
    node,
  );
  const phase = String(result.phase ?? '');
  if (phase !== 'page_ready' && phase !== 'token_ready' && phase !== 'not_present') {
    throw new Error(`站点 Turnstile 验证未完成：phase=${phase}`);
  }
  return phase !== 'not_present';
}

function intakeSaveSiteSnapshot(siteAccountId: string, snapshot: Record<string, unknown>): void {
  if (!snapshot.complete) {
    throw new Error('browser returned an incomplete site WebSession');
  }
  const { key } = ensureIntakeSiteTaskAndSessionKey(siteAccountId);
  const current = webSessionPrepare(key);
  const merged = {
    ...snapshot,
    ...(current.sessionContext ? { sessionContext: current.sessionContext } : {}),
  };
  webSessionSave(key, merged);
}

function intakeSaveLoginSnapshot(siteId: string, node: ControlNode): void {
  const snapshot = browserExportWebSession(node);
  snapshot.updatedAt = nowUnixMs();
  intakeSaveSiteSnapshot(siteId, snapshot);
}

function intakeLoginSiteOnNode(siteId: string, node: ControlNode, passwordRaw: string): void {
  const site = loadIntakeSiteDoc(siteId);
  if (!site) throw new Error('上号站点账号不存在');
  if (!site.username.trim()) throw new Error('站点账号缺少用户名');
  const password = passwordRaw || site.password;
  const state0 = browserGetState(node);
  if (!intakeSiteMatches(state0) || state0.url === 'about:blank') {
    browserOpenURL(INTAKE_SITE_URL, node);
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const state = intakeWaitPageReady(node);
    if (intakeSiteLoggedIn(state)) {
      intakeSaveLoginSnapshot(site.id, node);
      return;
    }
    if (solveIntakeTurnstileIfPresent(node)) {
      runtimeSleep(700);
      continue;
    }
    const loginRes = browserQueryElements({ selector: '#console-login-username', visibleOnly: true, max: 1 }, node);
    if (loginRes.length > 0) {
      if (!password.trim()) throw new Error('站点配置缺少登录口令，请编辑该站点账号补充');
      browserFill('#console-login-username', site.username, node);
      browserFill('#console-login-password', password, node);
      const beforeSubmitUrl = String(browserGetState(node).url ?? '').trim();
      browserSubmitForm({ selector: 'form', method: 'native' }, node);
      intakeWaitForLogin(node, beforeSubmitUrl);
      intakeSaveLoginSnapshot(site.id, node);
      return;
    }
    runtimeSleep(800);
  }
  const finalState = browserGetState(node);
  throw new Error(`站点登录未完成（当前页面：${finalState.title ?? ''}）`);
}

function intakeLoginWithBrowser(siteId: string, password: string): void {
  const site = loadIntakeSiteDoc(siteId);
  if (!site) throw new Error('上号站点账号不存在');
  if (!site.username.trim()) throw new Error('站点账号缺少用户名');
  const { node, cleanup } = intakeBrowserNodeForLogin(site.id);
  try {
    browserOpenURL(intakeSiteBaseURL(), node);
    intakeLoginSiteOnNode(site.id, node, password);
  } finally {
    cleanup();
  }
}

function intakeAcquireProtocolClient(siteId: string): {
  client: ProtocolClientHandle | null;
  cleanup: () => void;
  hasSession: boolean;
} {
  const { key: sessionKey } = ensureIntakeSiteTaskAndSessionKey(siteId);
  const lease = webSessionAcquire(sessionKey);
  const releaseSession = () => {
    if (lease.leaseId) {
      try {
        webSessionRelease(lease.leaseId);
      } catch {
        // ignore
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
  const snap = loaded.snapshot ?? {};
  const cookies = snap.cookies as Record<string, unknown> | undefined;
  if (!loaded.found || !cookies || Object.keys(cookies).length === 0) {
    releaseSession();
    return { client: null, cleanup: () => {}, hasSession: false };
  }
  let client: ProtocolClientHandle;
  try {
    client = openProtocolClient({ snapshot: snap });
  } catch (err) {
    releaseSession();
    throw err;
  }
  return {
    client,
    hasSession: true,
    cleanup: () => {
      try {
        client.close();
      } catch {
        // ignore
      }
      releaseSession();
    },
  };
}

function intakeProtocolJSON(
  client: ProtocolClientHandle,
  method: string,
  relPath: string,
  bodyObj: unknown,
  timeoutMs: number,
): { status: number; bodyText: string; cookiesChanged: boolean } {
  const base = intakeSiteBaseURL();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Referer: base,
  };
  let body: string | undefined;
  if (bodyObj !== undefined && bodyObj !== null) {
    headers['Content-Type'] = 'application/json';
    headers.Origin = base.replace(/\/+$/, '');
    body = typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj);
  }
  const resp = client.request({
    kind: 'api',
    method,
    url: base + relPath.replace(/^\/+/, ''),
    headers,
    body,
    timeoutMs,
  });
  const cookiesChanged = resp.headerValues('set-cookie').length > 0;
  if (resp.status === 401 || resp.status === 403 || resp.status === 421) {
    throw new IntakeAuthError(resp.status);
  }
  const contentType = resp.header('content-type').toLowerCase();
  const text = resp.text();
  if (contentType.includes('text/html') || text.trimStart().startsWith('<')) {
    throw new IntakeAuthError(resp.status);
  }
  return { status: resp.status, bodyText: text, cookiesChanged };
}

export function parseIntakeOptions(raw: Record<string, unknown>): IntakeOptionsPayload {
  const channels = Array.isArray(raw.channels)
    ? raw.channels.map((ch) => {
        const c = (ch ?? {}) as Record<string, unknown>;
        const batch = (c.batch ?? {}) as Record<string, unknown>;
        const inflight = (c.inflight ?? {}) as Record<string, unknown>;
        return {
          channelKey: String(c.channelKey ?? ''),
          channelName: String(c.channelName ?? ''),
          accepting: Boolean(c.accepting),
          canCreate: Boolean(c.canCreate),
          gap: Number(c.gap ?? 0),
          pauseReason: String(c.pauseReason ?? ''),
          gapNote: String(c.gapNote ?? ''),
          credentialFormat: String(c.credentialFormat ?? ''),
          methods: Array.isArray(c.methods) ? c.methods.map(String) : [],
          batch: {
            maxRows: Number(batch.maxRows ?? 0),
            methods: Array.isArray(batch.methods) ? batch.methods.map(String) : [],
          },
          inflight: {
            limit: Number(inflight.limit ?? 0),
            used: Number(inflight.used ?? 0),
            remaining: Number(inflight.remaining ?? 0),
          },
          plans: Array.isArray(c.plans)
            ? c.plans.map((p) => {
                const pr = (p ?? {}) as Record<string, unknown>;
                return {
                  key: String(pr.key ?? ''),
                  label: String(pr.label ?? ''),
                  available: Boolean(pr.available),
                  methods: Array.isArray(pr.methods) ? pr.methods.map(String) : [],
                };
              })
            : [],
          fields: Array.isArray(c.fields)
            ? c.fields.map((f) => {
                const fr = (f ?? {}) as Record<string, unknown>;
                return {
                  key: String(fr.key ?? ''),
                  required: Boolean(fr.required),
                  type: String(fr.type ?? ''),
                };
              })
            : [],
        };
      })
    : [];
  const batch = (raw.batch ?? {}) as Record<string, unknown>;
  const inflight = (raw.inflight ?? {}) as Record<string, unknown>;
  return {
    channels,
    selectedChannelKey: String(raw.selectedChannelKey ?? ''),
    credentialFormat: String(raw.credentialFormat ?? ''),
    methods: Array.isArray(raw.methods) ? raw.methods.map(String) : [],
    batch: {
      maxRows: Number(batch.maxRows ?? 0),
      methods: Array.isArray(batch.methods) ? batch.methods.map(String) : [],
    },
    inflight: {
      limit: Number(inflight.limit ?? 0),
      used: Number(inflight.used ?? 0),
      remaining: Number(inflight.remaining ?? 0),
    },
    plans: Array.isArray(raw.plans)
      ? raw.plans.map((p) => {
          const pr = (p ?? {}) as Record<string, unknown>;
          return {
            key: String(pr.key ?? ''),
            label: String(pr.label ?? ''),
            available: Boolean(pr.available),
            methods: Array.isArray(pr.methods) ? pr.methods.map(String) : [],
          };
        })
      : [],
    fields: Array.isArray(raw.fields)
      ? raw.fields.map((f) => {
          const fr = (f ?? {}) as Record<string, unknown>;
          return {
            key: String(fr.key ?? ''),
            required: Boolean(fr.required),
            type: String(fr.type ?? ''),
          };
        })
      : [],
  };
}

function containsIntakeString(values: string[], want: string): boolean {
  const target = want.trim().toLowerCase();
  return values.some((v) => v.trim().toLowerCase() === target);
}

function intakeChannel(options: IntakeOptionsPayload, channelNameRaw: string): IntakeChannelOption {
  const channelName = channelNameRaw.trim();
  if (!channelName) throw new Error('target channel name is required');
  const matches = options.channels.filter((c) => c.channelName.trim() === channelName);
  if (matches.length === 0) throw new Error(`site intake options do not contain channel ${JSON.stringify(channelName)}`);
  if (matches.length > 1) throw new Error(`site intake options contain duplicate channel ${JSON.stringify(channelName)}`);
  const item = { ...matches[0] };
  if (item.plans.length === 0 && options.selectedChannelKey === item.channelKey && options.plans.length > 0) {
    item.plans = options.plans;
  }
  if (options.channels.length === 1) {
    if (item.plans.length === 0 && options.plans.length > 0) item.plans = options.plans;
    if (item.methods.length === 0 && options.methods.length > 0) item.methods = options.methods;
    if (item.fields.length === 0 && options.fields.length > 0) item.fields = options.fields;
    if (!item.credentialFormat) item.credentialFormat = options.credentialFormat;
    if (item.batch.maxRows === 0) item.batch = options.batch;
    if (item.inflight.limit === 0) item.inflight = options.inflight;
  }
  return item;
}

export function shouldSubmitIntake(
  options: IntakeOptionsPayload,
  channelName: string,
): { allowed: boolean; reason: string; channel: IntakeChannelOption | null } {
  let item: IntakeChannelOption;
  try {
    item = intakeChannel(options, channelName);
  } catch (err) {
    return { allowed: false, reason: errorMessage(err), channel: null };
  }
  if (item.gap <= 0) return { allowed: false, reason: 'no gap', channel: item };
  if (!item.accepting) return { allowed: false, reason: 'channel is not accepting', channel: item };
  if (!item.canCreate) {
    if (item.pauseReason.includes('缺口已满')) return { allowed: false, reason: 'gap is full', channel: item };
    if (item.pauseReason.trim()) return { allowed: false, reason: item.pauseReason, channel: item };
    return { allowed: false, reason: 'channel cannot create intake', channel: item };
  }
  if (item.pauseReason.trim()) return { allowed: false, reason: item.pauseReason, channel: item };
  if (!containsIntakeString(item.methods, 'json')) {
    return { allowed: false, reason: 'channel does not accept JSON intake', channel: item };
  }
  if (item.credentialFormat.trim() && item.credentialFormat.trim() !== 'refresh_token') {
    return { allowed: false, reason: 'channel JSON credential format is not refresh_token', channel: item };
  }
  if (item.inflight.limit > 0 && item.inflight.remaining <= 0) {
    return { allowed: false, reason: 'channel inflight slots are full', channel: item };
  }
  if (item.plans.length === 0) return { allowed: false, reason: 'channel has no intake plans', channel: item };
  const availablePlan = item.plans.some(
    (p) => p.available && (p.methods.length === 0 || containsIntakeString(p.methods, 'json')),
  );
  if (!availablePlan) return { allowed: false, reason: 'channel has no available JSON plan', channel: item };
  return { allowed: true, reason: '', channel: item };
}

function intakeFetchOptionsWithClient(client: ProtocolClientHandle): { options: IntakeOptionsPayload; cookiesChanged: boolean } {
  const res = intakeProtocolJSON(client, 'GET', 'api/intake/options', null, 20_000);
  if (res.status !== 200) throw new Error(`site intake options returned HTTP ${res.status}`);
  const raw = JSON.parse(res.bodyText) as Record<string, unknown>;
  return { options: parseIntakeOptions(raw), cookiesChanged: res.cookiesChanged };
}

function intakeFetchOptions(siteId: string): IntakeOptionsPayload {
  const acq = intakeAcquireProtocolClient(siteId);
  if (!acq.hasSession || !acq.client) throw new IntakeAuthError(0);
  try {
    const { options, cookiesChanged } = intakeFetchOptionsWithClient(acq.client);
    if (cookiesChanged) {
      try {
        intakeSaveSiteSnapshot(siteId, acq.client.snapshot());
      } catch {
        // ignore
      }
    }
    return options;
  } finally {
    acq.cleanup();
  }
}

function intakeRefreshCooldownRemaining(siteId: string): number {
  const key = siteId.trim();
  if (!key) return 0;
  try {
    const cur = stateGet<number>(STATE_PREFIX_INTAKE_COOLDOWN + key);
    if (!cur.exists || !cur.value || cur.value <= 0) return 0;
    const rem = cur.value - nowUnixMs();
    if (rem <= 0) {
      stateDelete(STATE_PREFIX_INTAKE_COOLDOWN + key);
      removeIntakeCooldownKey(key);
      return 0;
    }
    return rem;
  } catch {
    return 0;
  }
}

function addIntakeCooldownKey(siteId: string): void {
  for (let attempt = 0; attempt < 8; attempt++) {
    const cur = stateGet<string[]>(STATE_KEY_INTAKE_COOLDOWN_KEYS);
    const list = cur.exists && Array.isArray(cur.value) ? cur.value : [];
    if (list.includes(siteId)) return;
    if (stateCas(STATE_KEY_INTAKE_COOLDOWN_KEYS, cur.exists ? cur.value : undefined, [...list, siteId], 0)) {
      return;
    }
  }
}

function removeIntakeCooldownKey(siteId: string): void {
  for (let attempt = 0; attempt < 8; attempt++) {
    const cur = stateGet<string[]>(STATE_KEY_INTAKE_COOLDOWN_KEYS);
    if (!cur.exists || !Array.isArray(cur.value)) return;
    const next = cur.value.filter((k) => k !== siteId);
    if (next.length === cur.value.length) return;
    if (stateCas(STATE_KEY_INTAKE_COOLDOWN_KEYS, cur.value, next, 0)) return;
  }
}

function setIntakeRefreshCooldown(siteId: string, ms: number): void {
  const key = siteId.trim();
  if (!key || ms <= 0) return;
  stateSet(STATE_PREFIX_INTAKE_COOLDOWN + key, nowUnixMs() + ms, ms);
  addIntakeCooldownKey(key);
}

function clearIntakeRefreshCooldown(siteId: string): void {
  const key = siteId.trim();
  if (!key) return;
  stateDelete(STATE_PREFIX_INTAKE_COOLDOWN + key);
  removeIntakeCooldownKey(key);
}

function clearAllIntakeRefreshCooldowns(): void {
  const cur = stateGet<string[]>(STATE_KEY_INTAKE_COOLDOWN_KEYS);
  if (cur.exists && Array.isArray(cur.value)) {
    for (const id of cur.value) stateDelete(STATE_PREFIX_INTAKE_COOLDOWN + id);
  }
  stateDelete(STATE_KEY_INTAKE_COOLDOWN_KEYS);
}

function recordIntakeSiteCheckAt(siteId: string, ts: number): void {
  const key = siteId.trim();
  if (!key) return;
  try {
    stateSet(STATE_PREFIX_INTAKE_SITE_CHECK_AT + key, ts, INTAKE_STATUS_TTL_MS);
  } catch {
    // ignore
  }
}

function readIntakeSiteCheckAt(siteId: string): number {
  const key = siteId.trim();
  if (!key) return 0;
  try {
    const cur = stateGet<number>(STATE_PREFIX_INTAKE_SITE_CHECK_AT + key);
    if (cur.exists && typeof cur.value === 'number' && cur.value > 0) {
      return cur.value;
    }
  } catch {
    // ignore
  }
  return 0;
}

function intakePersistedErrorMessage(err: unknown): string {
  if (err instanceof IntakeCooldownError) {
    return `${err.baseMessage}（自动弹窗刷新冷却中）`;
  }
  return errorMessage(err);
}

function intakeSetCookieExpired(siteId: string, err: unknown): void {
  const doc = loadIntakeSiteDoc(siteId);
  if (!doc) return;
  const checkAt = nowUnixMs();
  recordIntakeSiteCheckAt(doc.id, checkAt);
  const nextStatus = INTAKE_SITE_STATUS_COOKIE_EXPIRED;
  const nextLastError = err ? errorMessage(err) : doc.lastError;
  if (doc.status === nextStatus && doc.lastError === nextLastError) {
    return;
  }
  doc.status = nextStatus;
  if (err) doc.lastError = nextLastError;
  doc.lastCheckAt = checkAt;
  saveIntakeSiteDoc(doc);
}

function intakeSetSiteError(siteId: string, err: unknown): void {
  const doc = loadIntakeSiteDoc(siteId);
  if (!doc) return;
  const checkAt = nowUnixMs();
  recordIntakeSiteCheckAt(doc.id, checkAt);
  const nextStatus = INTAKE_SITE_STATUS_ERROR;
  const nextLastError = err ? intakePersistedErrorMessage(err) : doc.lastError;
  if (doc.status === nextStatus && doc.lastError === nextLastError) {
    return;
  }
  doc.status = nextStatus;
  if (err) doc.lastError = nextLastError;
  doc.lastCheckAt = checkAt;
  saveIntakeSiteDoc(doc);
}

function intakeSetSiteUnchecked(siteId: string): void {
  const doc = loadIntakeSiteDoc(siteId);
  if (!doc) return;
  const checkAt = nowUnixMs();
  recordIntakeSiteCheckAt(doc.id, checkAt);
  const nextStatus = INTAKE_SITE_STATUS_UNCHECKED;
  const nextLastError = '';
  if (doc.status === nextStatus && doc.lastError === nextLastError) {
    return;
  }
  doc.status = nextStatus;
  doc.lastError = nextLastError;
  doc.lastCheckAt = checkAt;
  saveIntakeSiteDoc(doc);
}

function intakeSetSiteReady(siteId: string, channel: IntakeChannelOption | null, summary: string): void {
  const doc = loadIntakeSiteDoc(siteId);
  if (!doc) return;
  const checkAt = nowUnixMs();
  recordIntakeSiteCheckAt(doc.id, checkAt);
  const nextStatus = INTAKE_SITE_STATUS_READY;
  const nextSummary = summary.trim();
  const nextLastError = '';
  const nextGap = channel?.gap ?? 0;
  const nextInflightUsed = channel?.inflight.used ?? 0;
  const nextInflightLimit = channel?.inflight.limit ?? 0;
  if (
    doc.status === nextStatus &&
    (doc.lastSummary ?? '') === nextSummary &&
    (doc.lastError ?? '') === nextLastError &&
    (doc.lastGap ?? 0) === nextGap &&
    (doc.lastInflightUsed ?? 0) === nextInflightUsed &&
    (doc.lastInflightLimit ?? 0) === nextInflightLimit
  ) {
    return;
  }
  doc.status = nextStatus;
  doc.lastSummary = nextSummary;
  doc.lastError = nextLastError;
  doc.lastGap = nextGap;
  doc.lastInflightUsed = nextInflightUsed;
  doc.lastInflightLimit = nextInflightLimit;
  doc.lastCheckAt = checkAt;
  saveIntakeSiteDoc(doc);
}

function intakeRefreshSiteSession(site: IntakeSiteAccountDoc, cause: unknown): void {
  if (cause instanceof IntakeAuthError && cause.status > 0) {
    intakeSetCookieExpired(site.id, cause);
  }
  intakeLoginWithBrowser(site.id, site.password);
}

function intakeLoadSiteOptions(site: IntakeSiteAccountDoc): IntakeOptionsPayload {
  try {
    return intakeFetchOptions(site.id);
  } catch (err) {
    if (!isIntakeAuthError(err)) throw err;
    intakeRefreshSiteSession(site, err);
    return intakeFetchOptions(site.id);
  }
}

function intakeLoadSiteOptionsWithClient(site: IntakeSiteAccountDoc): {
  options: IntakeOptionsPayload;
  client: ProtocolClientHandle;
  cleanup: () => void;
  cookiesChanged: boolean;
} {
  const tryFetch = () => {
    const acq = intakeAcquireProtocolClient(site.id);
    if (!acq.hasSession || !acq.client) throw new IntakeAuthError(0);
    try {
      const { options, cookiesChanged } = intakeFetchOptionsWithClient(acq.client);
      return { options, client: acq.client, cleanup: acq.cleanup, cookiesChanged };
    } catch (err) {
      acq.cleanup();
      throw err;
    }
  };
  try {
    const res = tryFetch();
    clearIntakeRefreshCooldown(site.id);
    return res;
  } catch (err) {
    if (!isIntakeAuthError(err)) throw err;
    const rem = intakeRefreshCooldownRemaining(site.id);
    if (rem > 0) {
      throw new IntakeCooldownError(errorMessage(err), rem);
    }
    try {
      intakeRefreshSiteSession(site, err);
    } catch (refreshErr) {
      setIntakeRefreshCooldown(site.id, INTAKE_BROWSER_REFRESH_COOLDOWN_MS);
      throw refreshErr;
    }
    try {
      const res = tryFetch();
      clearIntakeRefreshCooldown(site.id);
      return res;
    } catch (err2) {
      if (isIntakeAuthError(err2)) {
        setIntakeRefreshCooldown(site.id, INTAKE_BROWSER_REFRESH_COOLDOWN_MS);
        throw new Error(`浏览器刷新会话后协议请求仍返回认证拒绝（${errorMessage(err2)}），已暂停自动弹窗 ${Math.floor(INTAKE_BROWSER_REFRESH_COOLDOWN_MS / 60_000)} 分钟`);
      }
      throw err2;
    }
  }
}

function intakeSiteAssignmentProgress(
  assignments: IntakeAssignmentDoc[],
  pushes: Map<string, IntakePushDoc>,
  siteId: string,
): { boundTotal: number; pushedTotal: number; unpushedTotal: number } {
  const sId = siteId.trim();
  if (!sId) return { boundTotal: 0, pushedTotal: 0, unpushedTotal: 0 };
  const seen = new Set<string>();
  let boundTotal = 0;
  let pushedTotal = 0;
  let unpushedTotal = 0;
  for (const a of assignments) {
    if (!a.enabled || String(a.siteAccountId ?? '').trim() !== sId) continue;
    const email = normalizeIntakeEmail(a.email);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    boundTotal++;
    const push = pushes.get(intakePushKey(sId, email));
    if (push && push.status === INTAKE_PUSH_STATUS_PUSHED) pushedTotal++;
    else unpushedTotal++;
  }
  return { boundTotal, pushedTotal, unpushedTotal };
}

function intakeSitePollSummary(
  boundTotal: number,
  pushedTotal: number,
  unpushedTotal: number,
  allowed: boolean,
  reason: string,
): string {
  if (boundTotal === 0) return '仅巡检（未配置待上号账号）';
  if (unpushedTotal === 0) return `仅巡检（${pushedTotal}/${boundTotal} 已上号）`;
  const r = reason.trim();
  if (!allowed && r) return `待上号 ${unpushedTotal}/${boundTotal}（${r}）`;
  return `待上号 ${unpushedTotal}/${boundTotal}`;
}

function loadIntakeSiteProgress(siteId: string): { boundTotal: number; pushedTotal: number; unpushedTotal: number } {
  const assignments = loadIntakeAssignmentDocs();
  const pushDocs = loadIntakePushDocs();
  const pushes = new Map<string, IntakePushDoc>(pushDocs.map((p) => [p.key, p]));
  return intakeSiteAssignmentProgress(assignments, pushes, siteId);
}

function intakeRefreshSiteSummary(siteId: string): void {
  const doc = loadIntakeSiteDoc(siteId);
  if (!doc || doc.status !== INTAKE_SITE_STATUS_READY) return;
  const { boundTotal, pushedTotal, unpushedTotal } = loadIntakeSiteProgress(siteId);
  const nextSummary =
    boundTotal === 0 || unpushedTotal === 0
      ? intakeSitePollSummary(boundTotal, pushedTotal, unpushedTotal, false, '')
      : `待上号 ${unpushedTotal}/${boundTotal}`;
  if (doc.lastSummary === nextSummary) return;
  doc.lastSummary = nextSummary;
  saveIntakeSiteDoc(doc);
}

function intakeRefreshSiteSummaryWithLock(siteId: string): void {
  const id = siteId.trim();
  if (!id) return;
  const siteLock = lockIntakeSite(id);
  try {
    intakeRefreshSiteSummary(id);
  } finally {
    siteLock.release();
  }
}

function lockIntakeSite(siteId: string, waitTimeoutMs = 5_000): RenewableStateLockHandle {
  const key = STATE_PREFIX_INTAKE_SITE_LOCK + siteId.trim();
  const handle = acquireRenewableStateLock(key, INTAKE_SITE_LOCK_TTL_MS, waitTimeoutMs);
  if (!handle.acquired) {
    throw workbenchActionError('CONFLICT', `站点 ${siteId.trim()} 正在执行其他操作，请稍后重试`);
  }
  return handle;
}

function isIntakeGapFullError(message: string): boolean {
  const lower = message.trim().toLowerCase();
  return (
    lower.includes('缺口') ||
    lower.includes('暂停') ||
    lower.includes('inflight') ||
    lower.includes('not accepting') ||
    lower.includes('capacity') ||
    lower.includes('quota')
  );
}

function isIntakeAccountAlreadyRecordedError(message: string): boolean {
  const msg = message.trim();
  return (msg.includes('该账号') && msg.includes('已录入')) || msg.includes('请勿重复提交');
}

function isIntakeProxyOccupiedError(message: string): boolean {
  const raw = message.trim();
  if (!raw) return false;
  const lower = raw.toLowerCase();
  if (raw.includes('入口主机') && (raw.includes('已录入') || raw.includes('已被录入') || raw.includes('占用') || raw.includes('重复'))) {
    return true;
  }
  if (
    raw.includes('代理') &&
    (raw.includes('已录入') ||
      raw.includes('已被录入') ||
      raw.includes('已占用') ||
      raw.includes('已被占用') ||
      raw.includes('已使用') ||
      raw.includes('已被使用') ||
      raw.includes('重复') ||
      raw.includes('更换'))
  ) {
    return true;
  }
  if (
    lower.includes('proxy') &&
    (lower.includes('already') ||
      lower.includes('occupied') ||
      lower.includes('in use') ||
      lower.includes('duplicate') ||
      lower.includes('used'))
  ) {
    return true;
  }
  return false;
}

function shouldRetryFailedIntakePush(doc: IntakePushDoc, currentProxyId: string): boolean {
  if (doc.authRetryable) return true;
  if (isIntakeAccountAlreadyRecordedError(doc.lastError ?? '')) return false;
  if (isIntakeGapFullError(doc.lastError ?? '')) return true;
  return String(currentProxyId ?? '').trim() !== String(doc.proxyId ?? '').trim();
}

export function buildIntakePushPlan(
  assignments: IntakeAssignmentDoc[],
  siteAccountId: string,
  pushes: Map<string, IntakePushDoc>,
  proxiesById: Map<string, IntakeProxyDoc>,
  lookup: (email: string) => GoogleAccountRecord | null,
): { selected: IntakePushInput[]; skipped: Record<string, string>; alreadyPushed: string[] } {
  const seen = new Set<string>();
  const skipped: Record<string, string> = {};
  const selected: IntakePushInput[] = [];
  const alreadyPushed: string[] = [];
  const sId = siteAccountId.trim();

  for (const a of assignments) {
    const email = normalizeIntakeEmail(a.email);
    if (!email || !a.enabled || String(a.siteAccountId ?? '').trim() !== sId) continue;
    if (seen.has(email)) continue;
    seen.add(email);
    const key = intakePushKey(sId, email);
    const existing = pushes.get(key);
    let retryRequestId = '';
    if (existing) {
      if (existing.status === INTAKE_PUSH_STATUS_PUSHED) {
        alreadyPushed.push(email);
        continue;
      }
      if (existing.status === INTAKE_PUSH_STATUS_QUEUED) {
        continue;
      }
      if (existing.status === INTAKE_PUSH_STATUS_PENDING) {
        if (String(existing.jobId ?? '').trim() !== '') {
          continue;
        }
        retryRequestId = String(existing.requestId ?? '').trim();
      } else if (existing.status === INTAKE_PUSH_STATUS_FAILED) {
        if (!shouldRetryFailedIntakePush(existing, a.proxyId ?? '')) {
          continue;
        }
        if (existing.authRetryable === true) {
          retryRequestId = String(existing.requestId ?? '').trim();
        }
      }
    }
    const account = lookup(email);
    if (!account || !account.id) {
      skipped[email] = '账号不存在';
      continue;
    }
    const rt = String(account.pluginData?.[MODULE_GOOGLE]?.[ACCOUNT_FIELD_ANTIGRAVITY_RT] ?? '').trim();
    if (!rt) {
      skipped[email] = '无 RT';
      continue;
    }
    const proxyId = String(a.proxyId ?? '').trim();
    let proxyUrl = '';
    if (proxyId) {
      const proxyDoc = proxiesById.get(proxyId);
      if (!proxyDoc || !proxyDoc.enabled) {
        skipped[email] = '所选代理不存在或已停用';
        continue;
      }
      if (effectiveIntakeProxyStatus(proxyDoc.status) === INTAKE_PROXY_STATUS_OCCUPIED) {
        skipped[email] = '所选代理已被占用';
        continue;
      }
      proxyUrl = intakeProxyURL(proxyDoc);
      if (!proxyUrl) {
        skipped[email] = '所选代理地址无效';
        continue;
      }
    }
    selected.push({
      email,
      rt,
      proxyId,
      proxyUrl,
      ...(retryRequestId ? { requestId: retryRequestId } : {}),
    });
  }
  alreadyPushed.sort();
  return { selected, skipped, alreadyPushed };
}

export function buildIntakeSingleJobPayload(
  channelKey: string,
  planKey: string,
  clientSubmissionId: string,
  input: IntakePushInput,
): Record<string, unknown> {
  const email = normalizeIntakeEmail(input.email);
  const rt = input.rt.trim();
  const fields: Record<string, string> = {};
  if (input.proxyUrl.trim()) fields.proxyUrl = input.proxyUrl.trim();
  const body: Record<string, unknown> = {
    planKey: planKey.trim(),
    method: 'json',
    email,
    credential: { email, refresh_token: rt },
    fields,
    clientSubmissionId: clientSubmissionId.trim(),
  };
  if (channelKey.trim()) body.channelKey = channelKey.trim();
  return body;
}

function recordIntakePushOutcome(
  doc: IntakePushDoc,
  status: string,
  jobId: string,
  pushId: string,
  lastError: string,
): IntakePushDoc {
  return {
    ...doc,
    status: status.trim(),
    authRetryable: undefined,
    jobId: jobId.trim() || doc.jobId,
    pushId: pushId.trim() || doc.pushId,
    lastError: lastError.trim(),
  };
}

function unwrapIntakeJobObject(raw: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.item && typeof raw.item === 'object') return raw.item as Record<string, unknown>;
  if (raw.job && typeof raw.job === 'object') return raw.job as Record<string, unknown>;
  return raw;
}

function intakeJobIdFromObject(obj: Record<string, unknown> | null): string {
  if (!obj) return '';
  for (const key of ['id', 'jobId']) {
    const val = obj[key];
    if (val !== undefined && val !== null) {
      const s = String(val).trim();
      if (s && s !== '<nil>') return s;
    }
  }
  return '';
}

function intakeJobDetailError(obj: Record<string, unknown>, fallback: string): string {
  for (const key of ['message', 'error', 'reason', 'detail', 'errorCode']) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return fallback;
}

function intakeJobOutcome(obj: Record<string, unknown> | null): { status: string; lastError: string; settled: boolean } {
  if (!obj) return { status: INTAKE_PUSH_STATUS_QUEUED, lastError: '', settled: false };
  for (const key of ['state', 'status', 'result', 'outcome']) {
    const rawVal = obj[key];
    if (typeof rawVal !== 'string') continue;
    const value = rawVal.trim().toLowerCase();
    if (['completed', 'succeeded', 'success', 'successful', 'completed_ok', '已入池', '入池成功', '上号成功'].includes(value)) {
      return { status: INTAKE_PUSH_STATUS_PUSHED, lastError: '', settled: true };
    }
    if (['failed', 'failure', 'rejected', 'cancelled', 'canceled', 'error'].includes(value)) {
      return { status: INTAKE_PUSH_STATUS_FAILED, lastError: intakeJobDetailError(obj, value), settled: true };
    }
    if (value === 'awaiting_confirmation') {
      return {
        status: INTAKE_PUSH_STATUS_PENDING,
        lastError: intakeJobDetailError(obj, '等待站点人工确认（重复交付）'),
        settled: true,
      };
    }
  }
  return { status: INTAKE_PUSH_STATUS_QUEUED, lastError: '', settled: false };
}

function intakeJobCanConfirmDuplicate(obj: Record<string, unknown> | null): boolean {
  if (!obj) return false;
  if (Array.isArray(obj.actions)) {
    for (const a of obj.actions) {
      if (typeof a === 'string' && a.trim().toLowerCase() === 'confirm_duplicate') return true;
    }
  }
  if (typeof obj.errorCode === 'string' && obj.errorCode.trim().toLowerCase() === 'duplicate_confirmation_required') {
    return true;
  }
  return false;
}

function intakeErrorMessageFromBody(status: number, bodyText: string, fallback: string): string {
  try {
    const raw = JSON.parse(bodyText) as Record<string, unknown>;
    if (raw && typeof raw === 'object') {
      for (const key of ['message', 'error', 'detail', 'reason']) {
        const msg = raw[key];
        if (typeof msg === 'string' && msg.trim()) {
          return `${fallback}（HTTP ${status}：${msg.trim()}）`;
        }
      }
    }
  } catch {
    // ignore
  }
  return status > 0 ? `${fallback}（HTTP ${status}）` : fallback;
}

function confirmDuplicateIntakeJob(
  client: ProtocolClientHandle | null,
  site: IntakeSiteAccountDoc,
  jobId: string,
): { jobObj: Record<string, unknown>; cookiesChanged: boolean } {
  const id = jobId.trim();
  if (!id) throw new Error('missing intake job id for duplicate confirmation');
  let acq: ReturnType<typeof intakeAcquireProtocolClient> | null = null;
  let activeClient = client;
  if (!activeClient) {
    acq = intakeAcquireProtocolClient(site.id);
    if (!acq.hasSession || !acq.client) throw new IntakeAuthError(0);
    activeClient = acq.client;
  }
  try {
    const res = intakeProtocolJSON(
      activeClient,
      'POST',
      `api/me/jobs/${encodeURIComponent(id)}/actions/confirm_duplicate`,
      {},
      20_000,
    );
    if (res.status < 200 || res.status >= 300) {
      throw new Error(intakeErrorMessageFromBody(res.status, res.bodyText, '确认重复交付失败'));
    }
    if (acq && res.cookiesChanged) {
      try {
        intakeSaveSiteSnapshot(site.id, activeClient.snapshot());
      } catch {
        // ignore
      }
    }
    try {
      if (res.bodyText.trim()) {
        const parsed = JSON.parse(res.bodyText) as Record<string, unknown>;
        return { jobObj: unwrapIntakeJobObject(parsed) ?? { id, state: 'queued' }, cookiesChanged: res.cookiesChanged };
      }
    } catch {
      // ignore
    }
    return { jobObj: { id, state: 'queued' }, cookiesChanged: res.cookiesChanged };
  } finally {
    acq?.cleanup();
  }
}

function pollIntakeJobOutcomeWithClient(
  client: ProtocolClientHandle | null,
  site: IntakeSiteAccountDoc,
  pushInput: IntakePushDoc,
  excludeIds?: Set<string>,
  excludeHosts?: Set<string>,
): { switchedProxy: IntakeProxyDoc | null; cookiesDirty: boolean } {
  const jobId = String(pushInput.jobId ?? '').trim();
  if (!jobId) return { switchedProxy: null, cookiesDirty: false };

  let acq: ReturnType<typeof intakeAcquireProtocolClient> | null = null;
  let activeClient = client;
  if (!activeClient) {
    acq = intakeAcquireProtocolClient(site.id);
    if (!acq.hasSession || !acq.client) throw new IntakeAuthError(0);
    activeClient = acq.client;
  }
  try {
    let push = { ...pushInput };
    const res = intakeProtocolJSON(activeClient, 'GET', `api/me/jobs/${encodeURIComponent(jobId)}`, null, 20_000);
    let cookiesDirty = res.cookiesChanged;
    if (res.status !== 200) {
      throw new Error(`site intake job ${jobId} returned HTTP ${res.status}`);
    }
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(res.bodyText) as Record<string, unknown>;
    } catch {
      throw new Error(`decode site intake job ${jobId} response`);
    }
    let jobObj = unwrapIntakeJobObject(raw);
    if (intakeJobCanConfirmDuplicate(jobObj)) {
      try {
        const conf = confirmDuplicateIntakeJob(activeClient, site, jobId);
        cookiesDirty = cookiesDirty || conf.cookiesChanged;
        recordOperationLog('account-intake/run', push.email, `上号任务 ${jobId} 命中重复交付，已自动确认顶掉`, 'ok', '', '');
        jobObj = conf.jobObj;
      } catch (confirmErr) {
        if (isIntakeAuthError(confirmErr)) throw confirmErr;
        push = recordIntakePushOutcome(push, INTAKE_PUSH_STATUS_PENDING, jobId, push.pushId ?? '', `自动确认重复交付失败：${errorMessage(confirmErr)}`);
        saveIntakePushDoc(push);
        recordOperationLog('account-intake/run', push.email, push.lastError ?? '', 'warn', '', '');
        return { switchedProxy: null, cookiesDirty };
      }
    }
    if (acq && cookiesDirty) {
      try {
        intakeSaveSiteSnapshot(site.id, activeClient.snapshot());
      } catch {
        // ignore
      }
    }
    const outcome = intakeJobOutcome(jobObj);
    if (!outcome.settled) {
      if (push.status !== INTAKE_PUSH_STATUS_QUEUED || push.lastError) {
        push = recordIntakePushOutcome(push, INTAKE_PUSH_STATUS_QUEUED, jobId, push.pushId ?? '', '');
        saveIntakePushDoc(push);
      }
      return { switchedProxy: null, cookiesDirty };
    }

    let detail = outcome.lastError;
    let switchedProxy: IntakeProxyDoc | null = null;
    if (outcome.status === INTAKE_PUSH_STATUS_FAILED && push.proxyId && isIntakeProxyOccupiedError(detail)) {
      markIntakeProxyOccupied(push.proxyId, detail);
      switchedProxy = reassignIntakeProxyForEmail(site.id, push.email, push.proxyId, detail, excludeIds, excludeHosts);
      if (!switchedProxy) detail += '（代理池无可用替代代理）';
    }
    push = recordIntakePushOutcome(push, outcome.status, jobId, push.pushId ?? '', detail);
    saveIntakePushDoc(push);
    if (outcome.status === INTAKE_PUSH_STATUS_PUSHED) {
      if (push.proxyId) markIntakeProxyOccupied(push.proxyId, `已用于 ${push.email}`);
      recordOperationLog('account-intake/run', push.email, `上号任务 ${jobId} 已入池`, 'ok', '', '');
    } else {
      recordOperationLog('account-intake/run', push.email, `上号任务 ${jobId} 状态：${outcome.status}（${detail}）`, 'warn', '', '');
    }
    return { switchedProxy, cookiesDirty };
  } finally {
    acq?.cleanup();
  }
}

function pollPendingIntakeJobsWithClient(
  client: ProtocolClientHandle | null,
  site: IntakeSiteAccountDoc,
  skipJobIds?: Set<string>,
): boolean {
  const pushes = loadIntakePushDocs();
  const jobs = pushes
    .filter((p) => p.siteAccountId === site.id && p.status === INTAKE_PUSH_STATUS_QUEUED && String(p.jobId ?? '').trim() !== '')
    .sort((a, b) => (a.updatedAt !== b.updatedAt ? a.updatedAt - b.updatedAt : a.email.localeCompare(b.email)));
  let cookiesDirty = false;
  for (const push of jobs) {
    if (skipJobIds?.has(String(push.jobId ?? '').trim())) continue;
    const res = pollIntakeJobOutcomeWithClient(client, site, push);
    cookiesDirty = cookiesDirty || res.cookiesDirty;
  }
  return cookiesDirty;
}

function reconcileIntakeSitePushesWithClient(
  client: ProtocolClientHandle | null,
  site: IntakeSiteAccountDoc,
  channelKeyRaw: string,
  includeUnpushedAssignments: boolean,
): { reconciled: number; cookiesDirty: boolean } {
  const assignments = loadIntakeAssignmentDocs();
  const pushDocs = loadIntakePushDocs();
  const pushByEmail = new Map<string, IntakePushDoc>();
  for (const p of pushDocs) {
    if (p.siteAccountId !== site.id) continue;
    const email = normalizeIntakeEmail(p.email);
    if (email) pushByEmail.set(email, p);
  }
  const assignedProxyByEmail: Record<string, string> = {};
  const targets = new Map<string, IntakePushDoc>();
  for (const a of assignments) {
    if (!a.enabled || String(a.siteAccountId ?? '').trim() !== site.id) continue;
    const email = normalizeIntakeEmail(a.email);
    if (!email) continue;
    if (a.proxyId?.trim()) assignedProxyByEmail[email] = a.proxyId.trim();
    const prev = pushByEmail.get(email);
    if (prev) {
      if (prev.status !== INTAKE_PUSH_STATUS_PUSHED) targets.set(email, prev);
    } else if (includeUnpushedAssignments) {
      targets.set(email, {
        key: intakePushKey(site.id, email),
        siteAccountId: site.id,
        email,
        status: '',
        proxyId: (a.proxyId ?? '').trim(),
        updatedAt: 0,
      });
    }
  }
  for (const [email, p] of pushByEmail.entries()) {
    if (p.status !== INTAKE_PUSH_STATUS_PUSHED && !targets.has(email)) {
      targets.set(email, p);
    }
  }
  if (targets.size === 0) return { reconciled: 0, cookiesDirty: false };

  let acq: ReturnType<typeof intakeAcquireProtocolClient> | null = null;
  let activeClient = client;
  if (!activeClient) {
    acq = intakeAcquireProtocolClient(site.id);
    if (!acq.hasSession || !acq.client) throw new IntakeAuthError(0);
    activeClient = acq.client;
  }
  try {
    const pageSize = 100;
    const maxPages = 20;
    const channelKey = channelKeyRaw.trim();
    let reconciled = 0;
    let cookiesDirty = false;

    for (let page = 1; page <= maxPages && targets.size > 0; page++) {
      const qs = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (channelKey) qs.set('channelKey', channelKey);
      const res = intakeProtocolJSON(activeClient, 'GET', `api/me/accounts?${qs.toString()}`, null, 20_000);
      cookiesDirty = cookiesDirty || res.cookiesChanged;
      if (res.status !== 200) throw new Error(`site intake accounts returned HTTP ${res.status}`);
      const pageData = JSON.parse(res.bodyText) as {
        items?: Array<{ id?: string; email?: string; channelKey?: string; deliveryState?: string; statusClass?: string }>;
        pageSize?: number;
        total?: number;
      };
      const items = Array.isArray(pageData.items) ? pageData.items : [];
      for (const item of items) {
        const ck = String(item.channelKey ?? '').trim();
        if (channelKey && ck && ck.toLowerCase() !== channelKey.toLowerCase()) continue;
        const delivered =
          String(item.deliveryState ?? '').trim().toUpperCase() === 'COMPLETED' ||
          String(item.statusClass ?? '').trim().toLowerCase() === 'active';
        if (!delivered) continue;
        const email = normalizeIntakeEmail(item.email);
        const doc = targets.get(email);
        if (!doc) continue;
        const nextProxyId = doc.proxyId || assignedProxyByEmail[email] || '';
        const updated = recordIntakePushOutcome(
          { ...doc, proxyId: nextProxyId },
          INTAKE_PUSH_STATUS_PUSHED,
          doc.jobId ?? '',
          String(item.id ?? ''),
          '',
        );
        saveIntakePushDoc(updated);
        if (updated.proxyId) markIntakeProxyOccupied(updated.proxyId, `已用于 ${email}`);
        targets.delete(email);
        reconciled++;
        recordOperationLog('account-intake/reconcile', email, '已从站点同步上号状态：已入池', 'ok', '', '');
      }
      const effSize = pageData.pageSize && pageData.pageSize > 0 ? pageData.pageSize : pageSize;
      if (items.length === 0 || page * effSize >= Number(pageData.total ?? 0)) break;
    }

    if (acq && cookiesDirty) {
      try {
        intakeSaveSiteSnapshot(site.id, activeClient.snapshot());
      } catch {
        // ignore
      }
    }
    return { reconciled, cookiesDirty };
  } finally {
    acq?.cleanup();
  }
}

function syncIntakeSitePushes(site: IntakeSiteAccountDoc, channelKey: string, includeUnpushedAssignments: boolean): void {
  const run = () => {
    pollPendingIntakeJobsWithClient(null, site);
    reconcileIntakeSitePushesWithClient(null, site, channelKey, includeUnpushedAssignments);
  };
  try {
    run();
  } catch (err) {
    if (isIntakeAuthError(err)) {
      intakeRefreshSiteSession(site, err);
      run();
      return;
    }
    throw err;
  }
}

function runIntakeJobsWithClient(
  sharedClient: ProtocolClientHandle,
  site: IntakeSiteAccountDoc,
  channel: IntakeChannelOption,
  onRenew?: () => void,
): { submittedJobIds: Set<string>; needReconcile: boolean; cookiesDirty: boolean; authErr: unknown } {
  const submittedJobIds = new Set<string>();
  let needReconcile = false;
  let cookiesDirty = false;

  try {
    onRenew?.();
    ensureAvailableProxiesForSite(site.id);
    const assignments = loadIntakeAssignmentDocs();
    const pushDocs = loadIntakePushDocs();
    const proxyDocs = loadIntakeProxyDocs();
    const pushes = new Map(pushDocs.map((p) => [p.key, p]));
    const proxiesById = new Map(proxyDocs.map((p) => [p.id, p]));
    const plan = buildIntakePushPlan(assignments, site.id, pushes, proxiesById, (email) => {
      try {
        return lookupGoogleAccount(email);
      } catch {
        return null;
      }
    });

    for (const [email, reason] of Object.entries(plan.skipped)) {
      saveIntakePushDoc({
        key: intakePushKey(site.id, email),
        siteAccountId: site.id,
        email,
        status: INTAKE_PUSH_STATUS_SKIPPED_NO_RT,
        lastError: reason,
        updatedAt: 0,
      });
    }
    if (plan.selected.length === 0) {
      recordOperationLog('account-intake/run', site.id, '有缺口，但没有可提交的待上号账号', 'ok', '', '');
      return { submittedJobIds, needReconcile, cookiesDirty, authErr: null };
    }
    const planObj = channel.plans.find((p) => p.available && (p.methods.length === 0 || containsIntakeString(p.methods, 'json')));
    if (!planObj) {
      recordOperationLog('account-intake/check', site.id, '暂不提交：没有可用 JSON 套餐', 'ok', '', '');
      return { submittedJobIds, needReconcile, cookiesDirty, authErr: null };
    }
    let selected = plan.selected;
    if (channel.inflight.limit > 0 && channel.inflight.remaining < selected.length) {
      selected = selected.slice(0, Math.max(0, channel.inflight.remaining));
    }

    const maxProxySwitchAttempts = 10;
    for (const item of selected) {
      const triedProxyIds = new Set<string>();
      const triedHosts = new Set<string>();
      for (let attempt = 0; attempt < maxProxySwitchAttempts; attempt++) {
        onRenew?.();
        const clientSubmissionId =
          attempt === 0 && item.requestId && item.requestId.trim()
            ? item.requestId.trim()
            : newIntakeUUID();
        const pendingDoc: IntakePushDoc = {
          key: intakePushKey(site.id, item.email),
          siteAccountId: site.id,
          email: item.email,
          status: INTAKE_PUSH_STATUS_PENDING,
          requestId: clientSubmissionId,
          proxyId: item.proxyId,
          updatedAt: 0,
        };
        saveIntakePushDoc(pendingDoc);
        const body = buildIntakeSingleJobPayload(channel.channelKey, planObj.key, clientSubmissionId, item);

        let status = 0;
        let respBody = '';
        let submitErr: unknown = null;
        try {
          const res = intakeProtocolJSON(sharedClient, 'POST', 'api/intake/jobs', body, 30_000);
          status = res.status;
          respBody = res.bodyText;
          cookiesDirty = cookiesDirty || res.cookiesChanged;
        } catch (err) {
          submitErr = err;
          if (err instanceof IntakeAuthError) status = err.status;
        }

        if (submitErr || status < 200 || status >= 300) {
          let message = submitErr ? errorMessage(submitErr) : intakeErrorMessageFromBody(status, respBody, '站点单条 JSON 上号提交失败');
          const authFailure = isIntakeAuthError(submitErr);
          let pushStatus = authFailure
            ? INTAKE_PUSH_STATUS_FAILED
            : status >= 400 && status < 500
              ? INTAKE_PUSH_STATUS_FAILED
              : INTAKE_PUSH_STATUS_PENDING;
          if (isIntakeAccountAlreadyRecordedError(message)) needReconcile = true;
          if (!submitErr && item.proxyId && isIntakeProxyOccupiedError(message)) {
            markIntakeProxyOccupied(item.proxyId, message);
            const nextProxy = reassignIntakeProxyForEmail(site.id, item.email, item.proxyId, message, triedProxyIds, triedHosts);
            if (nextProxy) {
              item.proxyId = nextProxy.id;
              item.proxyUrl = intakeProxyURL(nextProxy);
              continue;
            }
            message += '（代理池无可用替代代理）';
            pushStatus = INTAKE_PUSH_STATUS_FAILED;
          }
          pendingDoc.status = pushStatus;
          pendingDoc.lastError = message;
          pendingDoc.authRetryable = authFailure ? true : undefined;
          saveIntakePushDoc(pendingDoc);
          if (authFailure) {
            return { submittedJobIds, needReconcile, cookiesDirty, authErr: submitErr };
          }
          recordOperationLog('account-intake/run', item.email, message, 'error', '', '');
          if (isIntakeGapFullError(message)) {
            return { submittedJobIds, needReconcile, cookiesDirty, authErr: null };
          }
          break;
        }

        let jobObj: Record<string, unknown> | null = null;
        try {
          jobObj = unwrapIntakeJobObject(JSON.parse(respBody) as Record<string, unknown>);
        } catch {
          jobObj = null;
        }
        const jobId = intakeJobIdFromObject(jobObj);
        if (!jobId) {
          const message = '站点上号提交响应未返回任务 id';
          pendingDoc.status = INTAKE_PUSH_STATUS_PENDING;
          pendingDoc.lastError = message;
          pendingDoc.authRetryable = undefined;
          saveIntakePushDoc(pendingDoc);
          intakeSetSiteError(site.id, new Error(message));
          return { submittedJobIds, needReconcile, cookiesDirty, authErr: null };
        }
        submittedJobIds.add(jobId);
        let queuedDoc: IntakePushDoc = {
          key: intakePushKey(site.id, item.email),
          siteAccountId: site.id,
          email: item.email,
          status: INTAKE_PUSH_STATUS_QUEUED,
          requestId: clientSubmissionId,
          jobId,
          proxyId: item.proxyId,
          updatedAt: 0,
        };
        if (intakeJobCanConfirmDuplicate(jobObj)) {
          try {
            const conf = confirmDuplicateIntakeJob(sharedClient, site, jobId);
            cookiesDirty = cookiesDirty || conf.cookiesChanged;
            recordOperationLog('account-intake/run', item.email, `上号任务 ${jobId} 命中重复交付，已自动确认顶掉`, 'ok', '', '');
            jobObj = conf.jobObj;
          } catch (confirmErr) {
            if (isIntakeAuthError(confirmErr)) {
              saveIntakePushDoc(queuedDoc);
              return { submittedJobIds, needReconcile, cookiesDirty, authErr: confirmErr };
            }
            queuedDoc = recordIntakePushOutcome(queuedDoc, INTAKE_PUSH_STATUS_PENDING, jobId, queuedDoc.pushId ?? '', `自动确认重复交付失败：${errorMessage(confirmErr)}`);
            saveIntakePushDoc(queuedDoc);
            recordOperationLog('account-intake/run', item.email, queuedDoc.lastError ?? '', 'warn', '', '');
            break;
          }
        }
        const immediate = intakeJobOutcome(jobObj);
        if (immediate.settled) {
          let detail = immediate.lastError;
          if (immediate.status === INTAKE_PUSH_STATUS_FAILED && item.proxyId && isIntakeProxyOccupiedError(detail)) {
            markIntakeProxyOccupied(item.proxyId, detail);
            const nextProxy = reassignIntakeProxyForEmail(site.id, item.email, item.proxyId, detail, triedProxyIds, triedHosts);
            if (nextProxy) {
              item.proxyId = nextProxy.id;
              item.proxyUrl = intakeProxyURL(nextProxy);
              continue;
            }
            detail += '（代理池无可用替代代理）';
          }
          if (isIntakeAccountAlreadyRecordedError(detail)) needReconcile = true;
          queuedDoc = recordIntakePushOutcome(queuedDoc, immediate.status, jobId, queuedDoc.pushId ?? '', detail);
          saveIntakePushDoc(queuedDoc);
          if (immediate.status === INTAKE_PUSH_STATUS_PUSHED && queuedDoc.proxyId) {
            markIntakeProxyOccupied(queuedDoc.proxyId, `已用于 ${item.email}`);
          }
          const logLevel = immediate.status === INTAKE_PUSH_STATUS_PUSHED ? 'ok' : 'warn';
          const logMsg =
            immediate.status === INTAKE_PUSH_STATUS_PUSHED || !detail
              ? `单条 JSON 已提交（任务 ${jobId}，状态：${queuedDoc.status}）`
              : `单条 JSON 已提交（任务 ${jobId}，状态：${queuedDoc.status}：${detail}）`;
          recordOperationLog('account-intake/run', item.email, logMsg, logLevel, '', '');
          break;
        }
        saveIntakePushDoc(queuedDoc);
        recordOperationLog('account-intake/run', item.email, `单条 JSON 已提交到任务 ${jobId}`, 'ok', '', '');

        try {
          const polled = pollIntakeJobOutcomeWithClient(sharedClient, site, queuedDoc, triedProxyIds, triedHosts);
          cookiesDirty = cookiesDirty || polled.cookiesDirty;
          if (polled.switchedProxy) {
            item.proxyId = polled.switchedProxy.id;
            item.proxyUrl = intakeProxyURL(polled.switchedProxy);
            continue;
          }
        } catch (pollErr) {
          if (isIntakeAuthError(pollErr)) {
            return { submittedJobIds, needReconcile, cookiesDirty, authErr: pollErr };
          }
          intakeSetSiteError(site.id, pollErr);
          return { submittedJobIds, needReconcile, cookiesDirty, authErr: null };
        }
        break;
      }
    }
  } catch (err) {
    intakeSetSiteError(site.id, err);
  }
  return { submittedJobIds, needReconcile, cookiesDirty, authErr: null };
}

function runIntakeForSite(site: IntakeSiteAccountDoc, onRenew?: () => void): void {
  onRenew?.();
  let loaded: ReturnType<typeof intakeLoadSiteOptionsWithClient>;
  try {
    loaded = intakeLoadSiteOptionsWithClient(site);
  } catch (err) {
    intakeSetSiteError(site.id, err);
    return;
  }

  let cookiesDirty = loaded.cookiesChanged;
  let closed = false;
  const closeClient = () => {
    if (closed) return;
    closed = true;
    if (cookiesDirty) {
      try {
        intakeSaveSiteSnapshot(site.id, loaded.client.snapshot());
      } catch {
        // ignore
      }
    }
    loaded.cleanup();
  };

  try {
    const { allowed, reason, channel } = shouldSubmitIntake(loaded.options, site.targetChannelName);
    const hasOrphanPending = loadIntakePushDocs().some(
      (p) =>
        p.siteAccountId === site.id &&
        p.status === INTAKE_PUSH_STATUS_PENDING &&
        String(p.jobId ?? '').trim() === '',
    );
    if (hasOrphanPending) {
      onRenew?.();
      try {
        const preRec = reconcileIntakeSitePushesWithClient(
          loaded.client,
          site,
          channel?.channelKey ?? '',
          false,
        );
        cookiesDirty = cookiesDirty || preRec.cookiesDirty;
      } catch (recErr) {
        if (isIntakeAuthError(recErr)) {
          closeClient();
          try {
            intakeRefreshSiteSession(site, recErr);
            intakeSetSiteUnchecked(site.id);
          } catch (refreshErr) {
            intakeSetSiteError(site.id, refreshErr);
          }
          return;
        }
        recordOperationLog(
          'account-intake/reconcile',
          site.id,
          `对账待确认上号记录失败：${errorMessage(recErr)}`,
          'warn',
          '',
          '',
        );
      }
    }

    let { boundTotal, pushedTotal, unpushedTotal } = loadIntakeSiteProgress(site.id);

    let submittedJobIds: Set<string> | undefined;
    let needReconcile = false;
    if (allowed && channel && boundTotal > 0 && unpushedTotal > 0) {
      onRenew?.();
      const runRes = runIntakeJobsWithClient(loaded.client, site, channel, onRenew);
      submittedJobIds = runRes.submittedJobIds;
      needReconcile = runRes.needReconcile;
      cookiesDirty = cookiesDirty || runRes.cookiesDirty;
      if (runRes.authErr) {
        closeClient();
        try {
          intakeRefreshSiteSession(site, runRes.authErr);
          intakeSetSiteUnchecked(site.id);
        } catch (refreshErr) {
          intakeSetSiteError(site.id, refreshErr);
        }
        return;
      }
    }

    onRenew?.();
    try {
      const dirty = pollPendingIntakeJobsWithClient(loaded.client, site, submittedJobIds);
      cookiesDirty = cookiesDirty || dirty;
    } catch (pollErr) {
      if (isIntakeAuthError(pollErr)) {
        closeClient();
        try {
          intakeRefreshSiteSession(site, pollErr);
          pollPendingIntakeJobsWithClient(null, site);
        } catch (err2) {
          intakeSetSiteError(site.id, err2);
          return;
        }
      } else {
        intakeSetSiteError(site.id, pollErr);
        return;
      }
    }

    if (needReconcile && !closed && channel) {
      onRenew?.();
      try {
        const rec = reconcileIntakeSitePushesWithClient(loaded.client, site, channel.channelKey, true);
        cookiesDirty = cookiesDirty || rec.cookiesDirty;
      } catch {
        // ignore
      }
    }

    const after = loadIntakeSiteProgress(site.id);
    boundTotal = after.boundTotal;
    pushedTotal = after.pushedTotal;
    unpushedTotal = after.unpushedTotal;

    const summary = intakeSitePollSummary(boundTotal, pushedTotal, unpushedTotal, allowed, reason);
    const summaryChanged = String(site.lastSummary ?? '').trim() !== summary || site.status !== INTAKE_SITE_STATUS_READY;
    intakeSetSiteReady(site.id, channel, summary);
    if (boundTotal === 0 || unpushedTotal === 0) {
      if (summaryChanged) recordOperationLog('account-intake/check', site.id, summary, 'ok', '', '');
    } else if (!allowed && summaryChanged) {
      recordOperationLog('account-intake/check', site.id, `暂不提交：${reason}`, 'ok', '', '');
    }
  } finally {
    closeClient();
  }
}

function runIntakeOnce(onRunRenew?: () => void): void {
  let sites: IntakeSiteAccountDoc[];
  try {
    sites = loadIntakeSiteDocs();
  } catch (err) {
    updateIntakeRuntimeStatus((st) => {
      st.lastError = errorMessage(err);
    });
    return;
  }
  for (const site of sites) {
    if (!site.enabled) continue;
    onRunRenew?.();
    let siteLock: RenewableStateLockHandle;
    try {
      siteLock = lockIntakeSite(site.id, 0);
    } catch (err) {
      if (err instanceof Error && 'code' in err && String((err as { code?: unknown }).code ?? '') === 'CONFLICT') {
        continue;
      }
      throw err;
    }
    try {
      const latest = loadIntakeSiteDoc(site.id);
      if (!latest || !latest.enabled) continue;
      runIntakeForSite(latest, () => {
        onRunRenew?.();
        siteLock.renew();
      });
    } finally {
      siteLock.release();
    }
  }
  const nowMs = nowUnixMs();
  const enabledCount = sites.filter((s) => s.enabled).length;
  updateIntakeRuntimeStatus((st) => {
    st.lastRunAt = nowMs;
    st.lastTickAt = nowMs;
    st.lastError = '';
    st.lastSummary = `已巡检 ${enabledCount} 个启用站点账号`;
  });
}

export function runIntakeTickMode(automatic: boolean): boolean {
  if (!automatic) {
    clearAllIntakeRefreshCooldowns();
  }
  if (automatic) {
    try {
      const settings = loadIntakeAutoPollSettings();
      if (!settings.enabled) return false;
    } catch {
      return false;
    }
  }
  const lock = acquireRenewableStateLock(STATE_KEY_INTAKE_RUN_LOCK, INTAKE_RUN_LOCK_TTL_MS, 0);
  if (!lock.acquired) return true;
  try {
    updateIntakeRuntimeStatus((st) => {
      st.running = true;
    });
    try {
      runIntakeOnce(() => lock.renew());
    } finally {
      updateIntakeRuntimeStatus((st) => {
        st.running = false;
      });
    }
    return true;
  } finally {
    lock.release();
  }
}

export function intakeStateView(): Record<string, unknown> {
  let autoPollEnabled = false;
  try {
    autoPollEnabled = loadIntakeAutoPollSettings().enabled;
  } catch {
    autoPollEnabled = false;
  }
  const status = loadIntakeRuntimeStatus();
  return {
    running: status.running,
    autoPollEnabled,
    lastRunAt: status.lastRunAt,
    lastTickAt: status.lastTickAt,
    lastSummary: status.lastSummary,
    lastError: status.lastError,
  };
}

function safeIntakeSiteView(doc: IntakeSiteAccountDoc): Record<string, unknown> {
  let viewLastError = doc.lastError ?? '';
  if (doc.status === INTAKE_SITE_STATUS_ERROR) {
    const rem = intakeRefreshCooldownRemaining(doc.id);
    if (rem > 0) {
      const countdown = `剩余 ${Math.floor(rem / 1000) + 1}s`;
      if (viewLastError.includes('（自动弹窗刷新冷却中）')) {
        viewLastError = viewLastError.replace(
          '（自动弹窗刷新冷却中）',
          `（自动弹窗刷新冷却中，${countdown}）`,
        );
      } else if (!viewLastError.includes('自动弹窗刷新冷却中')) {
        viewLastError = `${viewLastError}（自动弹窗刷新冷却中，${countdown}）`;
      }
    }
  }
  const lastCheckAt = Math.max(Number(doc.lastCheckAt ?? 0), readIntakeSiteCheckAt(doc.id));
  const view: Record<string, unknown> = {
    id: doc.id,
    name: doc.name,
    username: doc.username,
    enabled: doc.enabled,
    targetChannelName: String(doc.targetChannelName ?? '').trim() || INTAKE_TARGET_CHANNEL_NAME,
    status: doc.status,
    lastSummary: doc.lastSummary ?? '',
    lastError: viewLastError,
    lastCheckAt,
    lastGap: doc.lastGap ?? 0,
    lastInflightUsed: doc.lastInflightUsed ?? 0,
    lastInflightLimit: doc.lastInflightLimit ?? 0,
    lastCheckedUrl: doc.lastCheckedUrl ?? '',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
  let hasSession = false;
  const task = findIntakeSiteTask(doc);
  if (task) {
    view.taskId = task.id;
    view.taskSyncUid = task.syncUid ?? '';
    const key = taskWebSessionKey(task);
    const loaded = webSessionLoad(key);
    if (loaded.found) hasSession = snapshotHasSessionData(loaded.snapshot);
  }
  view.hasSession = hasSession;
  return view;
}

export function handleIntakeSitesListWithState(): Record<string, unknown> {
  const docs = loadIntakeSiteDocs();
  const pushes = loadIntakePushDocs();
  const assignments = loadIntakeAssignmentDocs();
  const pushByKey = new Map(pushes.map((p) => [p.key, p]));

  const counts: Record<string, Record<string, number>> = {};
  for (const doc of docs) {
    counts[doc.id] = {
      [INTAKE_PUSH_STATUS_PENDING]: 0,
      [INTAKE_PUSH_STATUS_QUEUED]: 0,
      [INTAKE_PUSH_STATUS_PUSHED]: 0,
      [INTAKE_PUSH_STATUS_FAILED]: 0,
    };
  }
  for (const push of pushes) {
    if (counts[push.siteAccountId]) {
      counts[push.siteAccountId][push.status] = (counts[push.siteAccountId][push.status] ?? 0) + 1;
    }
  }

  const items = docs.map((doc) => {
    const view = safeIntakeSiteView(doc);
    const { boundTotal, pushedTotal, unpushedTotal } = intakeSiteAssignmentProgress(assignments, pushByKey, doc.id);
    view.boundTotal = boundTotal;
    view.pushedTotal = pushedTotal;
    view.unpushedTotal = unpushedTotal;
    view.pushCounts = counts[doc.id];

    const sitePushesByEmail: Record<string, Record<string, unknown>> = {};
    const pendingPushes: Array<Record<string, unknown>> = [];
    for (const a of assignments) {
      if (!a.enabled || String(a.siteAccountId ?? '').trim() !== doc.id) continue;
      const email = normalizeIntakeEmail(a.email);
      if (!email) continue;
      sitePushesByEmail[email] = {
        email,
        status: '',
        requestId: '',
        jobId: '',
        pushId: '',
        proxyId: a.proxyId ?? '',
        lastError: '',
        updatedAt: a.updatedAt,
        assigned: true,
      };
    }
    for (const push of pushes) {
      if (push.siteAccountId !== doc.id) continue;
      const email = normalizeIntakeEmail(push.email);
      const entry = sitePushesByEmail[email];
      const proxyId = push.proxyId || (entry ? String(entry.proxyId ?? '') : '');
      sitePushesByEmail[email] = {
        email,
        status: push.status,
        requestId: push.requestId ?? '',
        jobId: push.jobId ?? '',
        pushId: push.pushId ?? '',
        proxyId,
        lastError: push.lastError ?? '',
        updatedAt: push.updatedAt,
        assigned: Boolean(entry),
      };
      if (push.status === INTAKE_PUSH_STATUS_PENDING) {
        pendingPushes.push({
          email: push.email,
          requestId: push.requestId ?? '',
          jobId: push.jobId ?? '',
          lastError: push.lastError ?? '',
          updatedAt: push.updatedAt,
        });
      }
    }
    pendingPushes.sort((a, b) => String(a.email).localeCompare(String(b.email)));
    const sitePushes = Object.values(sitePushesByEmail).sort((a, b) =>
      String(a.email).localeCompare(String(b.email)),
    );
    view.pendingPushes = pendingPushes;
    view.pushes = sitePushes;
    return view;
  });

  return { items, state: intakeStateView() };
}

export function handleIntakeSitesSave(payload: unknown): Record<string, unknown> {
  const req = parsePayload<IntakeSiteSaveRequest>(payload);
  const siteId = String(req.id ?? '').trim() || newDocID('intake');
  const siteLock = lockIntakeSite(siteId);
  try {
    const rawExisting = loadRawIntakeSiteDoc(siteId);
    const existing = rawExisting ? normalizeIntakeSiteDoc(rawExisting) : null;
    const { doc: nextDoc, credentialsChanged, usernameChanged } = buildNextIntakeSiteDoc(siteId, req, existing);

    let doc: IntakeSiteAccountDoc;
    if (existing && usernameChanged) {
      const binding = resolveIntakeSiteTaskBinding(rawExisting!);
      const now = nowUnixMs();
      if (!nextDoc.createdAt) nextDoc.createdAt = existing.createdAt || now;
      nextDoc.updatedAt = now;
      const updated = documentReplaceAndClearTaskProfile({
        collection: COLLECTION_INTAKE_SITES,
        key: siteId,
        expected: rawExisting!,
        taskId: binding.taskId,
        expectedTaskSyncUid: binding.expectedTaskSyncUid,
        value: nextDoc as unknown as Record<string, unknown>,
      });
      if (!updated) {
        throw workbenchActionError('CONFLICT', `上号站点 ${siteId} 更新未生效，请重试`);
      }
      doc = nextDoc;
    } else if (existing) {
      const binding = resolveIntakeSiteTaskBinding(rawExisting!);
      if (binding.expectedTaskSyncUid && !binding.task) {
        throw workbenchActionError(
          'CONFLICT',
          `上号站点 ${siteId} 关联任务 ${binding.expectedTaskSyncUid} 不存在，禁止保存覆盖`,
        );
      }
      doc = saveIntakeSiteDoc(nextDoc);
    } else {
      doc = saveIntakeSiteDoc(nextDoc);
    }
    ensureIntakeSiteTask(doc);

    if (doc.enabled) {
      let options: IntakeOptionsPayload | null = null;
      let checkErr: unknown = null;
      try {
        if (credentialsChanged) {
          clearIntakeRefreshCooldown(doc.id);
          siteLock.renew();
          intakeLoginWithBrowser(doc.id, doc.password);
          siteLock.renew();
          options = intakeFetchOptions(doc.id);
        } else {
          siteLock.renew();
          options = intakeLoadSiteOptions(doc);
        }
      } catch (err) {
        checkErr = err;
      }
      if (checkErr || !options) {
        intakeSetSiteError(doc.id, checkErr);
        const latest = loadIntakeSiteDoc(doc.id) ?? doc;
        return { item: safeIntakeSiteView(latest), loginError: errorMessage(checkErr) };
      }
      const { allowed, reason, channel } = shouldSubmitIntake(options, doc.targetChannelName);
      try {
        siteLock.renew();
        syncIntakeSitePushes(doc, channel?.channelKey ?? '', true);
      } catch {
        // ignore push sync warning on save
      }
      const { boundTotal, pushedTotal, unpushedTotal } = loadIntakeSiteProgress(doc.id);
      intakeSetSiteReady(doc.id, channel, intakeSitePollSummary(boundTotal, pushedTotal, unpushedTotal, allowed, reason));
      doc = loadIntakeSiteDoc(doc.id) ?? doc;
    }
    return { item: safeIntakeSiteView(doc) };
  } finally {
    siteLock.release();
  }
}

export function handleIntakeSitesDelete(payload: unknown): Record<string, unknown> {
  const req = parsePayload<{ id?: string }>(payload);
  const id = String(req.id ?? '').trim();
  if (!id) throw new Error('站点账号 ID 不能为空');
  const siteLock = lockIntakeSite(id);
  try {
    const rawExisting = loadRawIntakeSiteDoc(id);
    const existing = rawExisting ? normalizeIntakeSiteDoc(rawExisting) : null;
    if (rawExisting) {
      const binding = resolveIntakeSiteTaskBinding(rawExisting);
      const deleted = documentDeleteWithTask({
        collection: COLLECTION_INTAKE_SITES,
        key: id,
        expected: rawExisting,
        taskId: binding.taskId,
        expectedTaskSyncUid: binding.expectedTaskSyncUid,
      });
      if (!deleted) {
        throw workbenchActionError('CONFLICT', `上号站点 ${id} 删除未生效，请重试`);
      }
      stateDelete(STATE_PREFIX_INTAKE_SITE_CHECK_AT + id);
      clearIntakeRefreshCooldown(id);
      recordOperationLog(
        'account-intake/sites/delete',
        existing?.name || id,
        '删除上号站点账号',
        'ok',
        '',
        '',
      );
      return { ok: true, deleted: true };
    }

    const deleted = documentDeleteWithTask({
      collection: COLLECTION_INTAKE_SITES,
      key: id,
      expected: null,
      taskId: '',
      expectedTaskSyncUid: '',
    });
    if (deleted) {
      throw workbenchActionError('CONFLICT', `上号站点 ${id} 删除状态异常，请刷新后重试`);
    }
    stateDelete(STATE_PREFIX_INTAKE_SITE_CHECK_AT + id);
    clearIntakeRefreshCooldown(id);
    recordOperationLog(
      'account-intake/sites/delete',
      id,
      '删除上号站点账号（目标已不存在）',
      'warn',
      '',
      '',
    );
    return { ok: true, deleted: false };
  } finally {
    siteLock.release();
  }
}

export function handleIntakeSitesCheck(payload: unknown): Record<string, unknown> {
  const req = parsePayload<{ id?: string }>(payload);
  const siteId = String(req.id ?? '').trim();
  if (!siteId) throw new Error('上号站点账号不存在');
  const siteLock = lockIntakeSite(siteId);
  try {
    let site = loadIntakeSiteDoc(siteId);
    if (!site || !site.id.trim()) throw new Error('上号站点账号不存在');
    let options: IntakeOptionsPayload;
    try {
      siteLock.renew();
      options = intakeLoadSiteOptions(site);
    } catch (err) {
      intakeSetSiteError(site.id, err);
      throw err;
    }
    const { allowed, reason, channel } = shouldSubmitIntake(options, site.targetChannelName);
    try {
      siteLock.renew();
      syncIntakeSitePushes(site, channel?.channelKey ?? '', true);
    } catch (err) {
      intakeSetSiteError(site.id, err);
      throw err;
    }
    const { boundTotal, pushedTotal, unpushedTotal } = loadIntakeSiteProgress(site.id);
    const summary = intakeSitePollSummary(boundTotal, pushedTotal, unpushedTotal, allowed, reason);
    intakeSetSiteReady(site.id, channel, summary);
    if (boundTotal === 0 || unpushedTotal === 0) {
      recordOperationLog('account-intake/check', site.id, summary, 'ok', '', '');
    } else {
      recordOperationLog('account-intake/check', site.id, `暂不提交：${reason}`, 'ok', '', '');
    }
    site = loadIntakeSiteDoc(site.id) ?? site;
    return { item: safeIntakeSiteView(site), reason, message: summary };
  } finally {
    siteLock.release();
  }
}

export function handleIntakeAutoPollSave(payload: unknown): Record<string, unknown> {
  const req = parsePayload<{ enabled?: boolean }>(payload);
  const current = loadIntakeAutoPollSettings();
  if (req.enabled !== undefined && req.enabled !== null) {
    current.enabled = Boolean(req.enabled);
  }
  docPut(DOC_KEY_INTAKE_AUTO_POLL, current, COLLECTION_INTAKE_SETTINGS);
  const summary = req.enabled !== undefined ? (current.enabled ? '开启上号自动轮询' : '关闭上号自动轮询') : '更新上号巡检配置';
  recordOperationLog('account-intake/auto-poll/save', 'account-intake', summary, 'ok', '', '');
  return { state: intakeStateView() };
}

export function handleIntakeAssignmentsList(): Record<string, unknown> {
  const assignments = loadIntakeAssignmentDocs();
  const pushes = loadIntakePushDocs();
  const pushByKey = new Map(pushes.map((p) => [p.key, p]));
  const items = assignments.map((item) => {
    const push = pushByKey.get(intakePushKey(item.siteAccountId, item.email));
    return {
      groupId: item.groupId,
      groupName: item.groupName ?? '',
      email: item.email,
      siteAccountId: item.siteAccountId,
      proxyId: item.proxyId ?? '',
      enabled: item.enabled,
      updatedAt: item.updatedAt,
      pushStatus: push?.status ?? '',
      jobId: push?.jobId ?? '',
      pushId: push?.pushId ?? '',
      lastError: push?.lastError ?? '',
      pushUpdatedAt: push?.updatedAt ?? 0,
    };
  });
  const sites = loadIntakeSiteDocs().map(safeIntakeSiteView);
  const proxies = loadIntakeProxyDocs().map((p) => ({
    id: p.id,
    name: p.name ?? '',
    protocol: p.protocol,
    host: p.host,
    port: p.port,
    enabled: p.enabled,
    status: effectiveIntakeProxyStatus(p.status),
    statusReason: p.statusReason ?? '',
  }));
  return { items, sites, proxies };
}

export function handleIntakeAssignmentsSave(payload: unknown): Record<string, unknown> {
  const req = parsePayload<IntakeAssignmentSaveRequest>(payload);
  const groupId = String(req.groupId ?? '').trim();
  const email = normalizeIntakeEmail(req.email);
  const siteAccountId = String(req.siteAccountId ?? '').trim();
  const proxyId = String(req.proxyId ?? '').trim();
  if (!groupId || !email) throw new Error('家庭组和家庭成员账号不能为空');
  if (!siteAccountId) throw new Error('请选择上号站点账号');
  if (!loadIntakeSiteDoc(siteAccountId)) throw workbenchActionError('NOT_FOUND', '上号站点账号不存在');
  if (proxyId && !loadIntakeProxyDoc(proxyId)) throw workbenchActionError('NOT_FOUND', '所选上号代理不存在');

  const prev = loadIntakeAssignmentDocs().find(
    (a) => a.groupId === groupId && normalizeIntakeEmail(a.email) === email,
  );
  const prevSiteId = prev ? String(prev.siteAccountId ?? '').trim() : '';

  const doc: IntakeAssignmentDoc = {
    groupId,
    groupName: String(req.groupName ?? '').trim(),
    email,
    siteAccountId,
    proxyId,
    enabled: req.enabled !== undefined && req.enabled !== null ? req.enabled : true,
    updatedAt: nowUnixMs(),
  };
  docPut(intakeAssignmentKey(doc.groupId, doc.email), doc, COLLECTION_INTAKE_ASSIGNMENTS);
  intakeRefreshSiteSummaryWithLock(doc.siteAccountId);
  if (prevSiteId && prevSiteId !== doc.siteAccountId) intakeRefreshSiteSummaryWithLock(prevSiteId);
  return { item: doc };
}

export function handleIntakeAssignmentsDelete(payload: unknown): Record<string, unknown> {
  const req = parsePayload<{ groupId?: string; email?: string }>(payload);
  const groupId = String(req.groupId ?? '').trim();
  const email = normalizeIntakeEmail(req.email);
  const prev = loadIntakeAssignmentDocs().find(
    (a) => a.groupId === groupId && normalizeIntakeEmail(a.email) === email,
  );
  const prevSiteId = prev ? String(prev.siteAccountId ?? '').trim() : '';
  const deleted = docDelete(intakeAssignmentKey(groupId, email), COLLECTION_INTAKE_ASSIGNMENTS);
  if (prevSiteId) intakeRefreshSiteSummaryWithLock(prevSiteId);
  recordOperationLog(
    'account-intake/assignments/delete',
    email || groupId,
    deleted ? '删除上号分配' : '删除上号分配（目标已不存在）',
    deleted ? 'ok' : 'warn',
    '',
    '',
  );
  return { ok: true, deleted };
}

export function handleIntakePushesUpdate(payload: unknown): Record<string, unknown> {
  const req = parsePayload<{ siteAccountId?: string; email?: string; status?: string }>(payload);
  const siteId = String(req.siteAccountId ?? '').trim();
  const email = normalizeIntakeEmail(req.email);
  if (!siteId || !email) throw new Error('站点账号和邮箱不能为空');

  const siteLock = lockIntakeSite(siteId);
  try {
    if (!loadIntakeSiteDoc(siteId)) throw workbenchActionError('NOT_FOUND', '上号站点账号不存在');
    const key = intakePushKey(siteId, email);
    const pushes = loadIntakePushDocs();
    const existing = pushes.find((p) => p.key === key) ?? {
      key,
      siteAccountId: siteId,
      email,
      status: '',
      updatedAt: 0,
    };
    const nextStatus = String(req.status ?? '').trim().toLowerCase();
    if (nextStatus === INTAKE_PUSH_STATUS_PUSHED) {
      if (!existing.proxyId) {
        const assign = loadIntakeAssignmentDocs().find(
          (a) => a.siteAccountId === siteId && normalizeIntakeEmail(a.email) === email && a.proxyId?.trim(),
        );
        if (assign?.proxyId) existing.proxyId = assign.proxyId.trim();
      }
      existing.status = INTAKE_PUSH_STATUS_PUSHED;
      existing.authRetryable = undefined;
      existing.lastError = '';
      saveIntakePushDoc(existing);
      if (existing.proxyId) markIntakeProxyOccupied(existing.proxyId, `已用于 ${email}`);
      intakeRefreshSiteSummary(siteId);
      recordOperationLog('account-intake/pushes/update', email, '手动标记为已上号', 'ok', '', '');
      return { item: existing };
    }
    if (nextStatus === '' || nextStatus === 'reset') {
      if (existing.status === INTAKE_PUSH_STATUS_QUEUED) {
        throw workbenchActionError('CONFLICT', '当前有处理中的上号任务，请等待站点回调完成后再重置');
      }
      const deleted = docDelete(intakePushKey(siteId, email), COLLECTION_INTAKE_PUSHES);
      intakeRefreshSiteSummary(siteId);
      recordOperationLog(
        'account-intake/pushes/update',
        email,
        deleted ? '重置上号状态为待上号' : '重置上号状态为待上号（目标已不存在）',
        deleted ? 'ok' : 'warn',
        '',
        '',
      );
      return { ok: true, deleted };
    }
    throw new Error(`不支持的上号状态 ${JSON.stringify(req.status ?? '')}（仅支持 pushed 或重置为空）`);
  } finally {
    siteLock.release();
  }
}

export function handleIntakeRun(): Record<string, unknown> {
  runIntakeTickMode(false);
  return { ok: true, state: intakeStateView() };
}
