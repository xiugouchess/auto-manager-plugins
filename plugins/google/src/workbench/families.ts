import {
  POOL,
  setAccountPluginData,
  tasksCreateTask,
  tasksUpdateTask,
  type ProtocolClientHandle,
} from '@am/compat';
import {
  ACCOUNT_ANTIGRAVITY_STATUS_BANNED,
  ACCOUNT_ANTIGRAVITY_STATUS_FAMILY_MANAGER_BANNED,
  ACCOUNT_ANTIGRAVITY_STATUS_NORMAL,
  ACCOUNT_ANTIGRAVITY_STATUS_NOT_BANNED,
  ACCOUNT_ANTIGRAVITY_STATUS_UNKNOWN,
  ACCOUNT_FAMILY_PLAN_NONE,
  ACCOUNT_FAMILY_PLAN_UNKNOWN,
  ACCOUNT_FAMILY_ROLE_MANAGER,
  ACCOUNT_FAMILY_ROLE_MEMBER,
  ACCOUNT_FAMILY_ROLE_UNJOINED,
  ACCOUNT_FIELD_ANTIGRAVITY_BANNED_AT,
  ACCOUNT_FIELD_ANTIGRAVITY_BAN_COUNT,
  ACCOUNT_FIELD_ANTIGRAVITY_STATUS,
  ACCOUNT_FIELD_FAMILY_HISTORY,
  ACCOUNT_FIELD_FAMILY_JOINED_AT,
  ACCOUNT_FIELD_FAMILY_PLAN,
  ACCOUNT_FIELD_GMAIL_STATUS,
  ACCOUNT_FIELD_PLAY_REGION,
  ACCOUNT_GMAIL_STATUS_BANNED,
  ACCOUNT_PLAY_REGION_NONE,
  antigravityStatusLabel,
  FAMILY_EXECUTION_RANGE_DELETE,
  FAMILY_EXECUTION_RANGE_MANAGER,
  FAMILY_EXECUTION_RANGE_MEMBER,
  FAMILY_EXECUTION_RANGE_REMOVE,
  FAMILY_JOIN_FAILURE_MODE_DELETE_PAYMENTS,
  FAMILY_JOIN_FAILURE_MODE_OFF,
  FAMILY_JOIN_FAILURE_MODE_SWITCH_PLAY_COUNTRY,
  MAX_FAMILY_MEMBER_COUNT,
  MODULE_GOOGLE,
  MODULE_SETTING_CHECK_ANTIGRAVITY_ENABLED,
  MODULE_SETTING_CHECK_FAMILY_ENABLED,
  MODULE_SETTING_FAMILY_JOIN_FAILURE_MODE,
  MODULE_SETTING_FAMILY_MEMBER_ACCOUNTS,
  MODULE_SETTING_FAMILY_PAYMENT_CARD,
  MODULE_SETTING_FAMILY_TARGET_REGION,
  resolveAntigravityBanHistoryUpdate,
  resolveAntigravityCheckStatus,
  WORKFLOW_FAMILY_PROTOCOL,
  WORKFLOW_PROTOCOL_LOGIN,
} from '../contract.ts';
import { allCountries, lookupCountryISO2, normalizeISO2 } from '../country.ts';
import {
  computeNextGoogleFamilyPluginValues,
  errorMessage,
  googleFamilyInviteBlockReason,
  type GoogleAccountRecord,
  type GoogleFamilyStateOptions,
} from '../runtime.ts';
import {
  GOOGLE_PROTOCOL_CLOUDFLARE_TRACE_URL,
  GoogleBatchExecuteError,
  isGoogleProtocolAuthRequiredError,
  protocolNavigate,
} from '../nodes/protocol_client.ts';
import { parseCloudflareTraceCountry } from '../nodes/family_payments.ts';
import { protocolCheckAntigravityAppealStatus } from '../nodes/protocol_antigravity_appeal.ts';
import { ERR_GOOGLE_GMAIL_BANNED } from '../nodes/protocol_family_gmail.ts';
import {
  acceptFamilyInvitationFromManagerByProtocol,
  createFamilyGroupByProtocol,
  ERR_GOOGLE_FAMILY_CREATE_REDIRECTED_TO_DETAILS,
  GOOGLE_BATCH_EXECUTE_FAILED_PRECONDITION,
  inspectFamilyOverview,
  inspectFamilyOverviewAndPlan,
  inviteFamilyEmailsByProtocol,
  isFamilyInviteLimitError,
  protocolInspectGooglePlayRegion,
  protocolRPCFetchCreateFamilyAuditToken,
  removeOrCancelFamilyMemberByProtocol,
} from '../nodes/protocol_family_overview.ts';
import {
  COLLECTION_FAMILY_GROUPS,
  COLLECTION_WORKBENCH_SETTINGS,
  DOC_KEY_FAMILY_JOIN_SETTINGS,
  FAMILY_PROXY_SOURCE_MANUAL,
  FAMILY_PROXY_SOURCE_OFF,
  FAMILY_PROXY_SOURCE_RESIN,
  TOTAL_FAMILY_SLOTS,
  type FamilyActionRequest,
  type FamilyConfirmInviteRequest,
  type FamilyCountryOption,
  type FamilyGroupDoc,
  type FamilyGroupSaveRequest,
  type FamilyGroupStateRequest,
  type FamilyJoinSettingsConfig,
  type FamilyMemberDoc,
  type FamilyMemberStatusRequest,
  type FamilyMemberUpdateRequest,
  type FamilyProxySourceConfig,
  type FamilyQueueTaskRequest,
  type FamilyStageMembersRequest,
} from './types.ts';
import {
  acquireAccounts,
  acquireProtocolClientForEmail,
  acquireProtocolClientWithProxy,
  checkWorkbenchProxySelection,
  docDelete,
  docGet,
  docList,
  docPut,
  ensureWorkbenchGroup,
  FAMILY_DOC_LOCK_TTL_MS,
  latestTaskSessionID,
  listBusyAccountsFromState,
  lookupGoogleAccount,
  newDocID,
  nowUnixMs,
  parseOrResolveAccountLine,
  parsePayload,
  recordOperationLog,
  resolveWorkbenchProxyConfig,
  runSafeTasksGet,
  snapshotTasksList,
  splitNonEmptyLines,
  STATE_PREFIX_FAMILY_DOC_LOCK,
  taskAccountSettings,
  taskConfigWithSections,
  taskModuleMap,
  taskRuntimeConfig,
  TASK_STATUS_DEBUG,
  TASK_STATUS_PAUSED,
  TASK_STATUS_RUNNING,
  TASK_STATUS_STOPPING,
  validateProxyAddress,
  waitStateLock,
  workbenchActionError,
  type StoredTaskRecord,
  type WorkbenchProtocolProxySpec,
  type WorkbenchProxyConfig,
} from './helpers.ts';

function isAuthErrorLike(err: unknown): boolean {
  if (!err) return false;
  if (isGoogleProtocolAuthRequiredError(err)) return true;
  if (err instanceof Error && 'code' in err) {
    return String((err as { code?: unknown }).code ?? '') === 'AUTH_REQUIRED';
  }
  return false;
}

function isCredentialsRequiredErrorLike(err: unknown): boolean {
  if (!err || !(err instanceof Error) || !('code' in err)) return false;
  return String((err as { code?: unknown }).code ?? '') === 'CREDENTIALS_REQUIRED';
}

function cloneFamilyGroupForView(doc: FamilyGroupDoc): FamilyGroupDoc {
  return {
    ...doc,
    members: (doc.members ?? []).map((m) => ({
      ...m,
      displayStatus: undefined,
      activeTaskId: undefined,
      activeTaskStatus: undefined,
    })),
    ...(doc.removedMembers ? { removedMembers: doc.removedMembers.map((r) => ({ ...r })) } : {}),
  };
}

function formatYYYYMMDDHHMM(ms: number): string {
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

export function listFamilyGroupDocs(): FamilyGroupDoc[] {
  const groups = docList<FamilyGroupDoc>(COLLECTION_FAMILY_GROUPS);
  groups.sort((a, b) => {
    if (a.updatedAt === b.updatedAt) {
      return (b.createdAt ?? 0) - (a.createdAt ?? 0);
    }
    return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
  });
  return groups;
}

export function loadFamilyGroupDoc(id: string): FamilyGroupDoc {
  const trimmed = String(id ?? '').trim();
  if (!trimmed) {
    throw new Error('family group id is required');
  }
  const res = docGet<FamilyGroupDoc>(trimmed, COLLECTION_FAMILY_GROUPS);
  if (!res.exists || !res.value) {
    throw workbenchActionError('NOT_FOUND', '家庭组不存在');
  }
  return res.value;
}

export function saveFamilyGroupDoc(doc: FamilyGroupDoc): FamilyGroupDoc {
  const now = nowUnixMs();
  const next: FamilyGroupDoc = {
    ...doc,
    updatedAt: now,
    createdAt: doc.createdAt || now,
    members: (doc.members ?? []).map((m) => ({
      ...m,
      displayStatus: undefined,
      activeTaskId: undefined,
      activeTaskStatus: undefined,
    })),
  };
  docPut(next.id, next, COLLECTION_FAMILY_GROUPS);
  return next;
}

export function mutateFamilyGroupDoc(
  groupId: string,
  mutate: (doc: FamilyGroupDoc) => void,
): FamilyGroupDoc {
  const unlock = waitStateLock(STATE_PREFIX_FAMILY_DOC_LOCK + groupId.trim(), FAMILY_DOC_LOCK_TTL_MS);
  try {
    const doc = loadFamilyGroupDoc(groupId);
    mutate(doc);
    return saveFamilyGroupDoc(doc);
  } finally {
    unlock();
  }
}

export function findFamilyGroupByManagerEmail(email: string): FamilyGroupDoc | null {
  const norm = String(email ?? '').trim().toLowerCase();
  if (!norm) return null;
  for (const g of listFamilyGroupDocs()) {
    if (String(g.managerEmail ?? '').trim().toLowerCase() === norm) {
      return g;
    }
  }
  return null;
}

function isRealGoogleMemberID(id: string): boolean {
  const trimmed = id.trim();
  if (!trimmed) return false;
  return !trimmed.startsWith('fm_') && !trimmed.startsWith('mgr_');
}

function parseMemberProxyLines(raw: string | undefined, count: number): string[] {
  const proxyLines = splitNonEmptyLines(raw);
  if (proxyLines.length === 0 || count <= 0) return [];
  if (proxyLines.length === 1) {
    return new Array(count).fill(proxyLines[0]);
  }
  if (proxyLines.length === count) {
    return proxyLines;
  }
  throw new Error(`子号代理须留空、填写 1 条（全部共用）或与子号数量（${count}）一致`);
}

function normalizeMemberStatusAndKind(status: string | undefined, kind: string | undefined): { status: string; kind: string } {
  const s = String(status ?? '').trim().toLowerCase();
  let k = String(kind ?? '').trim().toLowerCase();
  switch (s) {
    case 'manager':
      return { status: 'manager', kind: 'member' };
    case 'joined':
      return { status: 'joined', kind: 'member' };
    case 'invited':
      return { status: 'invited', kind: 'invitation' };
    case 'staged':
    case 'planned':
    case '':
      return { status: 'staged', kind: 'planned' };
    case 'failed':
      if (k === 'invitation') return { status: 'invited', kind: 'invitation' };
      return { status: 'staged', kind: 'planned' };
    default:
      if (!k) k = 'planned';
      return { status: s, kind: k };
  }
}

export function taskMemberEmailsFromConfig(cfg: Record<string, unknown> | undefined): string[] {
  const mod = taskModuleMap(cfg);
  const raw = mod[MODULE_SETTING_FAMILY_MEMBER_ACCOUNTS];
  if (!Array.isArray(raw)) return [];
  return raw.map((x) => String(x ?? '').trim()).filter(Boolean);
}

function runningTaskAccountEmails(t: StoredTaskRecord): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw: string | undefined) => {
    const norm = String(raw ?? '').trim().toLowerCase();
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    out.push(norm);
  };
  if (t.moduleId !== MODULE_GOOGLE) return [];
  const accCfg = taskAccountSettings(t.config);
  const rt = taskRuntimeConfig(t.config);
  if (rt.workflow === WORKFLOW_FAMILY_PROTOCOL) {
    switch (rt.executionRange) {
      case FAMILY_EXECUTION_RANGE_MEMBER:
        for (const em of taskMemberEmailsFromConfig(t.config)) add(em);
        return out;
      case FAMILY_EXECUTION_RANGE_MANAGER:
      case FAMILY_EXECUTION_RANGE_REMOVE:
      case FAMILY_EXECUTION_RANGE_DELETE:
        if (accCfg.manualAccounts && accCfg.manualAccounts.length > 0) {
          add(accCfg.manualAccounts[0]);
        } else {
          add(t.runAccountEmail);
        }
        return out;
      default:
        if (accCfg.manualAccounts && accCfg.manualAccounts.length > 0) {
          add(accCfg.manualAccounts[0]);
        }
        add(t.runAccountEmail);
        for (const em of taskMemberEmailsFromConfig(t.config)) add(em);
        return out;
    }
  }
  add(t.runAccountEmail);
  if (accCfg.manualAccounts && accCfg.manualAccounts.length > 0) {
    add(accCfg.manualAccounts[0]);
  }
  return out;
}

export function runningTasksByEmail(): Record<string, StoredTaskRecord> {
  const res: Record<string, StoredTaskRecord> = {};
  try {
    for (const t of snapshotTasksList()) {
      if (
        t.status === TASK_STATUS_RUNNING ||
        t.status === TASK_STATUS_STOPPING ||
        t.status === TASK_STATUS_DEBUG ||
        t.status === TASK_STATUS_PAUSED
      ) {
        for (const em of runningTaskAccountEmails(t)) {
          if (!res[em]) res[em] = t;
        }
      }
    }
  } catch {
    // ignore snapshot read failure
  }
  return res;
}

export function busyAccountEmails(runningByEmail: Record<string, StoredTaskRecord>): string[] {
  const seen = new Set<string>(listBusyAccountsFromState());
  for (const em of Object.keys(runningByEmail)) {
    seen.add(em);
  }
  return Array.from(seen).sort();
}

export function normalizeFamilyGroupForView(
  docInput: FamilyGroupDoc,
  runningByEmail: Record<string, StoredTaskRecord>,
): FamilyGroupDoc {
  const doc: FamilyGroupDoc = cloneFamilyGroupForView(docInput);
  const status = String(doc.status ?? '').trim().toLowerCase();
  if (status === 'manager' || status === 'created') doc.status = 'created';
  else if (status === 'member') doc.status = 'member';
  else if (status === 'unjoined') doc.status = 'unjoined';
  else doc.status = 'pending';

  const isCreated = doc.status === 'created';
  doc.region = normalizeISO2(doc.region ?? '');
  const regionCountry = doc.region ? lookupCountryISO2(doc.region) : undefined;
  doc.regionLabel = regionCountry ? regionCountry.chineseName : '';

  doc.proxyRegion = normalizeISO2(doc.proxyRegion ?? '');
  const proxyRegionCountry = doc.proxyRegion ? lookupCountryISO2(doc.proxyRegion) : undefined;
  doc.proxyRegionLabel = proxyRegionCountry ? proxyRegionCountry.chineseName : '';

  if (String(doc.playRegion ?? '').trim().toLowerCase() === ACCOUNT_PLAY_REGION_NONE) {
    doc.playRegion = ACCOUNT_PLAY_REGION_NONE;
    doc.playRegionLabel = '无';
  } else {
    doc.playRegion = normalizeISO2(doc.playRegion ?? '');
    const playCountry = doc.playRegion ? lookupCountryISO2(doc.playRegion) : undefined;
    doc.playRegionLabel = playCountry ? playCountry.chineseName : '';
  }

  const mgrEmail = String(doc.managerEmail ?? '').trim().toLowerCase();
  const mgrStatus = isCreated ? 'created' : 'pending';
  let managerRow: FamilyMemberDoc | null = null;
  const nonManagers: FamilyMemberDoc[] = [];
  const seen = new Set<string>();

  for (const m of doc.members) {
    const email = String(m.email ?? '').trim().toLowerCase();
    if (m.isManager || (mgrEmail && email === mgrEmail)) {
      managerRow = {
        ...m,
        email: mgrEmail,
        kind: 'member',
        status: mgrStatus,
        antigravityStatus: String(doc.antigravityStatus ?? '').trim() || ACCOUNT_ANTIGRAVITY_STATUS_UNKNOWN,
        isManager: true,
        proxyMode: doc.proxyMode,
        proxyLine: doc.proxyLine,
      };
      continue;
    }
    if (email) {
      if (seen.has(email)) continue;
      seen.add(email);
    }
    const rawStatus = String(m.status ?? '').trim().toLowerCase();
    const norm = normalizeMemberStatusAndKind(m.status, m.kind);
    const active = email ? runningByEmail[email] : undefined;
    nonManagers.push({
      ...m,
      email,
      isManager: false,
      status: norm.status,
      kind: norm.kind,
      ...(rawStatus === 'failed' && norm.status !== 'joined' ? { displayStatus: 'failed' as const } : {}),
      antigravityStatus: String(m.antigravityStatus ?? '').trim() || ACCOUNT_ANTIGRAVITY_STATUS_UNKNOWN,
      ...(active ? { activeTaskId: active.id, activeTaskStatus: active.status } : {}),
    });
  }

  const outMembers: FamilyMemberDoc[] = [];
  if (mgrEmail) {
    const mgrAgStatus = String(doc.antigravityStatus ?? '').trim() || ACCOUNT_ANTIGRAVITY_STATUS_UNKNOWN;
    if (!managerRow) {
      managerRow = {
        id: `mgr_${doc.id}`,
        email: mgrEmail,
        kind: 'member',
        status: mgrStatus,
        antigravityStatus: mgrAgStatus,
        isManager: true,
        proxyMode: doc.proxyMode,
        proxyLine: doc.proxyLine,
        lastTaskId: doc.lastTaskId,
        lastSessionId: doc.lastSessionId,
        updatedAt: doc.updatedAt,
      };
    } else {
      managerRow.antigravityStatus = mgrAgStatus;
    }
    const mgrActive = runningByEmail[mgrEmail];
    if (mgrActive) {
      managerRow.activeTaskId = mgrActive.id;
      managerRow.activeTaskStatus = mgrActive.status;
    }
    outMembers.push(managerRow);
  }
  outMembers.push(...nonManagers);
  doc.members = outMembers;

  if (isCreated) {
    let used = 1;
    for (const m of nonManagers) {
      if (m.status === 'joined' || m.status === 'invited') used++;
    }
    if (used > TOTAL_FAMILY_SLOTS) used = TOTAL_FAMILY_SLOTS;
    doc.usedSlots = used;
    doc.remainingSlots = TOTAL_FAMILY_SLOTS - used;
  } else {
    doc.usedSlots = 0;
    doc.remainingSlots = TOTAL_FAMILY_SLOTS;
  }
  return doc;
}

export function upsertMemberInGroup(
  doc: FamilyGroupDoc,
  email: string,
  kind: string,
  status: string,
  inviteLink: string,
  taskId: string,
  sessionId: string,
): void {
  const norm = email.trim().toLowerCase();
  if (!norm || norm === String(doc.managerEmail ?? '').trim().toLowerCase()) return;
  const now = nowUnixMs();
  for (const m of doc.members) {
    if (String(m.email ?? '').trim().toLowerCase() === norm) {
      if (kind) m.kind = kind;
      if (status) m.status = status;
      if (inviteLink) m.inviteLink = inviteLink;
      if (taskId) m.lastTaskId = taskId;
      if (sessionId) m.lastSessionId = sessionId;
      m.updatedAt = now;
      return;
    }
  }
  doc.members.push({
    id: newDocID('fm'),
    email: norm,
    kind: kind || 'planned',
    status: status || 'staged',
    ...(inviteLink ? { inviteLink } : {}),
    ...(taskId ? { lastTaskId: taskId } : {}),
    ...(sessionId ? { lastSessionId: sessionId } : {}),
    updatedAt: now,
  });
}

function setMemberProxyInGroup(doc: FamilyGroupDoc, email: string, proxyMode: string, proxyLine: string): void {
  const norm = email.trim().toLowerCase();
  for (const m of doc.members) {
    if (String(m.email ?? '').trim().toLowerCase() === norm) {
      m.proxyMode = proxyMode.trim();
      m.proxyLine = proxyLine.trim();
      return;
    }
  }
}

export function setMemberErrorInGroup(doc: FamilyGroupDoc, email: string, errMsg: string): void {
  const norm = email.trim().toLowerCase();
  for (const m of doc.members) {
    if (String(m.email ?? '').trim().toLowerCase() === norm) {
      m.lastError = errMsg.trim();
      return;
    }
  }
}

export function recordRemovedMember(doc: FamilyGroupDoc, email: string, kind: string, reason: string): void {
  const norm = email.trim().toLowerCase();
  if (!norm) return;
  const effReason =
    reason.trim() || (kind.trim().toLowerCase() === 'invitation' ? '撤回邀请' : '踢出');
  const entry = {
    id: newDocID('fh'),
    email: norm,
    kind: kind.trim(),
    reason: effReason,
    removedAt: nowUnixMs(),
  };
  doc.removedMembers = [entry, ...(doc.removedMembers ?? [])];
}

export function ensureFamilyGroupForTask(
  mgrEmailRaw: string,
  memberEmails: string[],
  cardLine: string,
  proxyMode: string,
  proxyLine: string,
  taskId: string,
  sessionId: string,
): FamilyGroupDoc {
  const mgrEmail = mgrEmailRaw.trim().toLowerCase();
  let existing = findFamilyGroupByManagerEmail(mgrEmail);
  const now = nowUnixMs();
  if (!existing) {
    existing = {
      id: newDocID('fg'),
      name: mgrEmail,
      managerEmail: mgrEmail,
      status: 'pending',
      familyPlan: ACCOUNT_FAMILY_PLAN_UNKNOWN,
      usedSlots: 0,
      remainingSlots: TOTAL_FAMILY_SLOTS,
      members: [],
      createdAt: now,
      updatedAt: now,
    };
  }
  existing.managerPassword = undefined;
  existing.managerRecovery = undefined;
  existing.managerTwoFactor = undefined;
  if (cardLine.trim()) existing.cardLine = cardLine.trim();
  if (proxyMode.trim()) {
    existing.proxyMode = proxyMode.trim();
    existing.proxyLine = proxyLine.trim();
  }
  existing.lastTaskId = taskId;
  existing.lastSessionId = sessionId;
  for (const mEmail of memberEmails) {
    upsertMemberInGroup(existing, mEmail, 'planned', 'staged', '', taskId, sessionId);
  }
  return saveFamilyGroupDoc(existing);
}

function sanitizeFamilyGroupForList(doc: FamilyGroupDoc): FamilyGroupDoc {
  return {
    ...doc,
    managerPassword: undefined,
    managerRecovery: undefined,
    managerTwoFactor: undefined,
    cardLine: undefined,
    members: (doc.members ?? []).map((m) => ({
      ...m,
      password: undefined,
      recoveryEmail: undefined,
      twoFactor: undefined,
    })),
  };
}

function enrichFamilyGroupFromAccountPool(
  g: FamilyGroupDoc,
  cache?: Map<string, GoogleAccountRecord | null>,
): void {
  if (!String(g.antigravityStatus ?? '').trim()) {
    g.antigravityStatus = ACCOUNT_ANTIGRAVITY_STATUS_UNKNOWN;
  }
  const lookup = (email: string): GoogleAccountRecord | null => {
    const key = email.trim().toLowerCase();
    if (!key) return null;
    if (cache && cache.has(key)) {
      return cache.get(key) ?? null;
    }
    try {
      const acct = lookupGoogleAccount(key);
      const val = acct && acct.id ? acct : null;
      cache?.set(key, val);
      return val;
    } catch {
      cache?.set(key, null);
      return null;
    }
  };

  const mgr = lookup(g.managerEmail);
  const mgrPd = mgr?.pluginData?.[MODULE_GOOGLE];
  if (mgrPd) {
    const vPlan = String(mgrPd[ACCOUNT_FIELD_FAMILY_PLAN] ?? '').trim();
    if (vPlan) g.familyPlan = vPlan;
    const rawPlay = String(mgrPd[ACCOUNT_FIELD_PLAY_REGION] ?? '').trim();
    if (rawPlay) {
      if (rawPlay.toLowerCase() === ACCOUNT_PLAY_REGION_NONE) {
        g.playRegion = ACCOUNT_PLAY_REGION_NONE;
      } else {
        const iso = normalizeISO2(rawPlay);
        if (iso) g.playRegion = iso;
      }
    }
    const vAg = String(mgrPd[ACCOUNT_FIELD_ANTIGRAVITY_STATUS] ?? '').trim();
    if (vAg) g.antigravityStatus = vAg;
    const vJoined = String(mgrPd[ACCOUNT_FIELD_FAMILY_JOINED_AT] ?? '').trim();
    if (vJoined) g.familyJoinedAt = vJoined;
    const vHist = String(mgrPd[ACCOUNT_FIELD_FAMILY_HISTORY] ?? '').trim();
    if (vHist) g.familyHistory = vHist;
  }

  for (const m of g.members) {
    if (!String(m.antigravityStatus ?? '').trim()) {
      m.antigravityStatus = ACCOUNT_ANTIGRAVITY_STATUS_UNKNOWN;
    }
    if (m.isManager || String(m.email ?? '').trim().toLowerCase() === String(g.managerEmail ?? '').trim().toLowerCase()) {
      m.antigravityStatus = g.antigravityStatus;
      continue;
    }
    const sub = lookup(m.email);
    const subPd = sub?.pluginData?.[MODULE_GOOGLE];
    if (subPd) {
      const v = String(subPd[ACCOUNT_FIELD_ANTIGRAVITY_STATUS] ?? '').trim();
      if (v) m.antigravityStatus = v;
    }
  }
}

export function presentFamilyGroup(doc: FamilyGroupDoc): FamilyGroupDoc {
  const copy = cloneFamilyGroupForView(doc);
  enrichFamilyGroupFromAccountPool(copy);
  return sanitizeFamilyGroupForList(normalizeFamilyGroupForView(copy, runningTasksByEmail()));
}

function familyGroupCountryOptions(): FamilyCountryOption[] {
  return allCountries().map((entry) => ({
    value: entry.iso2,
    label: entry.chineseName,
    searchText: [entry.iso2, entry.chineseName, entry.englishName, ...entry.aliases].join(' ').trim(),
  }));
}

function normalizeFamilyProxySourceConfig(
  cfg: Partial<FamilyProxySourceConfig> | null | undefined,
): FamilyProxySourceConfig {
  let mode = String(cfg?.mode ?? '').trim().toLowerCase();
  if (mode !== FAMILY_PROXY_SOURCE_RESIN && mode !== FAMILY_PROXY_SOURCE_MANUAL) {
    mode = FAMILY_PROXY_SOURCE_OFF;
  }
  return {
    mode,
    resinResidentialOnly: Boolean(cfg?.resinResidentialOnly),
    manualProxy: String(cfg?.manualProxy ?? '').trim(),
  };
}

function normalizeRegionMismatchMode(raw: unknown): string {
  const low = String(raw ?? '').trim().toLowerCase();
  if (low === FAMILY_JOIN_FAILURE_MODE_DELETE_PAYMENTS) return FAMILY_JOIN_FAILURE_MODE_DELETE_PAYMENTS;
  if (low === FAMILY_JOIN_FAILURE_MODE_SWITCH_PLAY_COUNTRY) return FAMILY_JOIN_FAILURE_MODE_SWITCH_PLAY_COUNTRY;
  return FAMILY_JOIN_FAILURE_MODE_OFF;
}

function defaultFamilyJoinSettingsConfig(): FamilyJoinSettingsConfig {
  return {
    autoProxy: { mode: FAMILY_PROXY_SOURCE_OFF, resinResidentialOnly: false, manualProxy: '' },
    regionMismatchMode: FAMILY_JOIN_FAILURE_MODE_OFF,
    regionChangeProxy: { mode: FAMILY_PROXY_SOURCE_OFF, resinResidentialOnly: false, manualProxy: '' },
    precheckAntigravity: false,
  };
}

function normalizeFamilyJoinSettingsConfig(
  cfg: Partial<FamilyJoinSettingsConfig> | null | undefined,
): FamilyJoinSettingsConfig {
  if (!cfg || typeof cfg !== 'object') {
    return defaultFamilyJoinSettingsConfig();
  }
  return {
    autoProxy: normalizeFamilyProxySourceConfig(cfg.autoProxy),
    regionMismatchMode: normalizeRegionMismatchMode(cfg.regionMismatchMode),
    regionChangeProxy: normalizeFamilyProxySourceConfig(cfg.regionChangeProxy),
    precheckAntigravity: Boolean(cfg.precheckAntigravity),
  };
}

function loadFamilyJoinSettingsConfig(): FamilyJoinSettingsConfig {
  const res = docGet<FamilyJoinSettingsConfig>(DOC_KEY_FAMILY_JOIN_SETTINGS, COLLECTION_WORKBENCH_SETTINGS);
  if (!res.exists || !res.value) {
    return defaultFamilyJoinSettingsConfig();
  }
  return normalizeFamilyJoinSettingsConfig(res.value);
}

function validateFamilyProxySourceConfig(cfg: FamilyProxySourceConfig, label: string): void {
  if (cfg.mode === FAMILY_PROXY_SOURCE_MANUAL && !cfg.manualProxy) {
    throw new Error(`${label}为手动模式时请填写代理地址`);
  }
  if (cfg.manualProxy) {
    validateProxyAddress(cfg.manualProxy);
  }
}

function saveFamilyJoinSettingsConfig(cfg: Partial<FamilyJoinSettingsConfig>): FamilyJoinSettingsConfig {
  const normalized = normalizeFamilyJoinSettingsConfig(cfg);
  validateFamilyProxySourceConfig(normalized.autoProxy, '自动子号代理');
  if (normalized.regionMismatchMode !== FAMILY_JOIN_FAILURE_MODE_OFF) {
    validateFamilyProxySourceConfig(normalized.regionChangeProxy, '地区改区代理');
  } else if (normalized.regionChangeProxy.manualProxy) {
    validateProxyAddress(normalized.regionChangeProxy.manualProxy);
  }
  docPut(DOC_KEY_FAMILY_JOIN_SETTINGS, normalized, COLLECTION_WORKBENCH_SETTINGS);
  return normalized;
}

export function updateAccountFamilyPluginData(email: string, opts: GoogleFamilyStateOptions): void {
  if (!email.trim()) return;
  try {
    const acct = lookupGoogleAccount(email);
    if (!acct || !acct.id) return;
    const prev: Record<string, string> = { ...(acct.pluginData?.[MODULE_GOOGLE] ?? {}) };
    const values = computeNextGoogleFamilyPluginValues(prev, opts);
    setAccountPluginData({ pool: POOL.GOOGLE, id: acct.id }, MODULE_GOOGLE, values);
  } catch {
    // non-fatal mirror
  }
}

export function setManagerCookieExpired(groupId: string, expired: boolean): void {
  if (!groupId.trim()) return;
  try {
    mutateFamilyGroupDoc(groupId, (doc) => {
      doc.managerCookieExpired = expired;
    });
  } catch {
    // ignore
  }
}

function probeProtocolClientCountryISO2(
  client: ProtocolClientHandle,
  proxyBinding?: Record<string, unknown> | null,
): string {
  const bound = normalizeISO2(String(proxyBinding?.countryCode ?? proxyBinding?.country ?? '').trim());
  if (bound) return bound;
  try {
    const resp = protocolNavigate(client, GOOGLE_PROTOCOL_CLOUDFLARE_TRACE_URL);
    if (resp.status === 200) {
      const loc = parseCloudflareTraceCountry(resp.text());
      if (loc) return loc;
    }
  } catch {
    // non-fatal country probe
  }
  return '';
}

function resolveFamilyGroupRegionCode(doc: FamilyGroupDoc): string {
  const manual = normalizeISO2(doc.region ?? '');
  if (manual) return manual;
  const proxyCountry = normalizeISO2(doc.proxyRegion ?? '');
  if (proxyCountry) return proxyCountry;
  const docPlay = normalizeISO2(doc.playRegion ?? '');
  if (docPlay) return docPlay;
  if (String(doc.managerEmail ?? '').trim()) {
    try {
      const mgr = lookupGoogleAccount(doc.managerEmail);
      const rawPlay = String(mgr?.pluginData?.[MODULE_GOOGLE]?.[ACCOUNT_FIELD_PLAY_REGION] ?? '').trim();
      if (rawPlay && rawPlay.toLowerCase() !== ACCOUNT_PLAY_REGION_NONE) {
        const code = normalizeISO2(rawPlay);
        if (code) return code;
      }
    } catch {
      // ignore
    }
  }
  return '';
}

function buildFamilyProxyFromSource(
  doc: FamilyGroupDoc,
  cfgInput: FamilyProxySourceConfig,
): { spec: WorkbenchProtocolProxySpec; taskProxy: WorkbenchProxyConfig; label: string; ok: boolean } {
  const cfg = normalizeFamilyProxySourceConfig(cfgInput);
  if (cfg.mode === FAMILY_PROXY_SOURCE_RESIN) {
    const countryCode = resolveFamilyGroupRegionCode(doc);
    const parts = ['Resin'];
    if (countryCode) parts.push(countryCode);
    if (cfg.resinResidentialOnly) parts.push('家宽');
    return {
      spec: {
        mode: 'resin',
        manualProxy: '',
        resinCountryCode: countryCode,
        resinResidentialOnly: cfg.resinResidentialOnly,
      },
      taskProxy: {
        source: 'resin',
        rotationInterval: 1,
        resinCountryCode: countryCode,
        resinResidentialOnly: cfg.resinResidentialOnly,
      },
      label: parts.join('·'),
      ok: true,
    };
  }
  if (cfg.mode === FAMILY_PROXY_SOURCE_MANUAL && cfg.manualProxy) {
    return {
      spec: { mode: 'manual', manualProxy: cfg.manualProxy },
      taskProxy: {
        source: 'manual',
        rotationInterval: 1,
        manualMode: 'single',
        manualProxy: cfg.manualProxy,
      },
      label: '手动代理',
      ok: true,
    };
  }
  return {
    spec: { mode: '', manualProxy: '' },
    taskProxy: { source: 'none', rotationInterval: 1 },
    label: '',
    ok: false,
  };
}

export function tryRefreshAccountFamilyCooldown(
  emailRaw: string,
  proxyModeRaw: string,
  proxyLineRaw: string,
  fallbackExitGroup = '',
): boolean {
  const email = String(emailRaw ?? '').trim().toLowerCase();
  if (!email) return false;
  let proxyMode = String(proxyModeRaw ?? '').trim().toLowerCase();
  let proxyLine = String(proxyLineRaw ?? '').trim();
  if (!proxyMode && proxyLine) proxyMode = 'manual';
  if (proxyMode !== 'manual') proxyLine = '';

  let acquired: ReturnType<typeof acquireProtocolClientForEmail>;
  try {
    acquired = acquireProtocolClientForEmail(email, proxyMode, proxyLine);
  } catch {
    return false;
  }

  let opErr: unknown;
  try {
    const snap = inspectFamilyOverview(acquired.client, email, false);
    let role = snap.role;
    let familyGroup = role === ACCOUNT_FAMILY_ROLE_UNJOINED ? '' : snap.managerEmail || (role === ACCOUNT_FAMILY_ROLE_MANAGER ? email : '');
    let cooldownDetected = false;
    let cooldownChecked = false;
    if (role === ACCOUNT_FAMILY_ROLE_UNJOINED) {
      try {
        protocolRPCFetchCreateFamilyAuditToken(acquired.client);
        cooldownChecked = true;
      } catch (err) {
        if (err === ERR_GOOGLE_FAMILY_CREATE_REDIRECTED_TO_DETAILS) {
          role = ACCOUNT_FAMILY_ROLE_MEMBER;
        } else if (
          err instanceof GoogleBatchExecuteError &&
          err.statusCode === GOOGLE_BATCH_EXECUTE_FAILED_PRECONDITION
        ) {
          cooldownDetected = true;
          cooldownChecked = true;
        } else {
          throw err;
        }
      }
    }
    updateAccountFamilyPluginData(email, {
      role,
      familyGroup,
      plan: role === ACCOUNT_FAMILY_ROLE_UNJOINED ? ACCOUNT_FAMILY_PLAN_NONE : undefined,
      cooldownDetected,
      cooldownChecked,
      fallbackExitGroup,
    });
    return true;
  } catch (err) {
    opErr = err;
    return false;
  } finally {
    acquired.cleanup(opErr);
  }
}

function refreshFamilyGroupDocLocked(
  initial: FamilyGroupDoc,
  proxyModeRaw: string,
  proxyLineRaw: string,
  markAuthExpired: boolean,
): FamilyGroupDoc {
  let proxyMode = String(proxyModeRaw ?? '').trim().toLowerCase();
  let proxyLine = String(proxyLineRaw ?? '').trim();
  if (!proxyMode && !proxyLine) {
    proxyMode = String(initial.proxyMode ?? '').trim().toLowerCase();
    proxyLine = String(initial.proxyLine ?? '').trim();
  }
  if (!proxyMode && proxyLine) proxyMode = 'manual';
  if (proxyMode !== 'manual') proxyLine = '';
  checkWorkbenchProxySelection(proxyMode, proxyLine);

  let acquired: ReturnType<typeof acquireProtocolClientForEmail>;
  try {
    acquired = acquireProtocolClientForEmail(initial.managerEmail, proxyMode, proxyLine);
  } catch (err) {
    if (markAuthExpired && isAuthErrorLike(err)) {
      setManagerCookieExpired(initial.id, true);
    }
    throw err;
  }

  let opErr: unknown;
  try {
    const snap = inspectFamilyOverviewAndPlan(acquired.client, initial.managerEmail);
    let playRegionResult = '';
    let proxyRegionResult = '';
    if (snap.role === ACCOUNT_FAMILY_ROLE_MANAGER) {
      proxyRegionResult = probeProtocolClientCountryISO2(acquired.client, acquired.proxyBinding);
      try {
        const play = protocolInspectGooglePlayRegion(acquired.client);
        playRegionResult = play.hasProfile && play.iso2 ? play.iso2 : ACCOUNT_PLAY_REGION_NONE;
      } catch {
        // ignore Play region probe errors
      }
    }

    const now = nowUnixMs();
    const doc = mutateFamilyGroupDoc(initial.id, (cur) => {
      cur.managerCookieExpired = false;
      if (snap.role === ACCOUNT_FAMILY_ROLE_MANAGER) cur.status = 'created';
      else if (snap.role === ACCOUNT_FAMILY_ROLE_MEMBER) cur.status = 'member';
      else cur.status = 'unjoined';

      cur.googleOneShared = snap.googleOneShared;
      cur.remainingSlots = snap.remainingSlots;
      if (snap.familyPlan) cur.familyPlan = snap.familyPlan;
      cur.planSku = snap.planSku;
      cur.planStorage = snap.planStorage;
      cur.lastRefreshedAt = now;
      if (cur.status === 'created' && playRegionResult) {
        cur.playRegion = playRegionResult;
      }
      if (cur.status === 'created' && proxyRegionResult) {
        cur.proxyRegion = proxyRegionResult;
      }

      const prevByEmail = new Map<string, FamilyMemberDoc>();
      for (const prev of cur.members) {
        const key = String(prev.email ?? '').trim().toLowerCase();
        if (key) prevByEmail.set(key, prev);
      }

      const nextMembers: FamilyMemberDoc[] = [];
      const seen = new Set<string>();
      for (const m of snap.members) {
        const key = String(m.email ?? '').trim().toLowerCase();
        if (key) seen.add(key);
        let status = 'joined';
        if (m.kind === 'invitation') status = 'invited';
        else if (m.isManager) status = 'manager';

        const item: FamilyMemberDoc = {
          id: m.id,
          email: m.email,
          kind: m.kind,
          status,
          isManager: m.isManager,
          updatedAt: now,
        };
        const prev = prevByEmail.get(key);
        if (prev) {
          item.proxyMode = prev.proxyMode;
          item.proxyLine = prev.proxyLine;
          item.inviteLink = prev.inviteLink;
          item.lastTaskId = prev.lastTaskId;
          item.lastSessionId = prev.lastSessionId;
        }
        nextMembers.push(item);
      }
      for (const prev of cur.members) {
        const key = String(prev.email ?? '').trim().toLowerCase();
        if (prev.isManager || (key && seen.has(key))) continue;
        const norm = normalizeMemberStatusAndKind(prev.status, prev.kind);
        if (norm.status === 'staged') {
          nextMembers.push({ ...prev, status: norm.status, kind: norm.kind });
        }
      }
      cur.members = nextMembers;
    });

    const mgrFamilyGroup =
      snap.role === ACCOUNT_FAMILY_ROLE_MANAGER
        ? doc.managerEmail
        : snap.role === ACCOUNT_FAMILY_ROLE_MEMBER
          ? String(snap.managerEmail ?? '').trim()
          : '';
    updateAccountFamilyPluginData(doc.managerEmail, {
      role: snap.role,
      familyGroup: mgrFamilyGroup,
      plan: doc.familyPlan,
    });
    if (doc.status === 'created' && doc.playRegion) {
      try {
        const acct = lookupGoogleAccount(doc.managerEmail);
        if (acct && acct.id) {
          setAccountPluginData({ pool: POOL.GOOGLE, id: acct.id }, MODULE_GOOGLE, {
            [ACCOUNT_FIELD_PLAY_REGION]: doc.playRegion,
          });
        }
      } catch {
        // ignore
      }
    }
    if (doc.status === 'created') {
      const sharedPlan =
        (snap.familyShared || snap.googleOneShared) &&
        doc.familyPlan &&
        doc.familyPlan !== ACCOUNT_FAMILY_PLAN_NONE &&
        doc.familyPlan !== ACCOUNT_FAMILY_PLAN_UNKNOWN
          ? doc.familyPlan
          : '';
      for (const m of snap.members) {
        if (
          m.kind === 'invitation' ||
          m.isManager ||
          !m.email.trim() ||
          m.email.trim().toLowerCase() === doc.managerEmail.trim().toLowerCase()
        ) {
          continue;
        }
        updateAccountFamilyPluginData(m.email, {
          role: ACCOUNT_FAMILY_ROLE_MEMBER,
          familyGroup: doc.managerEmail,
          plan: sharedPlan,
        });
      }
    }
    return doc;
  } catch (err) {
    opErr = err;
    if (isGoogleProtocolAuthRequiredError(err)) {
      if (markAuthExpired) setManagerCookieExpired(initial.id, true);
      throw workbenchActionError('AUTH_REQUIRED', 'Google Cookie 已失效，是否使用任务运行', {
        email: initial.managerEmail,
      });
    }
    throw err;
  } finally {
    acquired.cleanup(opErr);
  }
}

export function tryRefreshFamilyGroupDoc(
  groupId: string,
  proxyMode: string,
  proxyLine: string,
  markAuthExpired: boolean,
): FamilyGroupDoc {
  const doc = loadFamilyGroupDoc(groupId);
  const release = acquireAccounts(doc.managerEmail);
  try {
    return refreshFamilyGroupDocLocked(doc, proxyMode, proxyLine, markAuthExpired);
  } finally {
    release();
  }
}

function appendUniqueEmail(dst: string[], seen: Set<string>, email: string): void {
  const norm = email.trim().toLowerCase();
  if (!norm || seen.has(norm)) return;
  seen.add(norm);
  dst.push(norm);
}

// --- Action handlers ---

export function handleFamilyGroupsList(): Record<string, unknown> {
  const groups = listFamilyGroupDocs();
  const runningByEmail = runningTasksByEmail();
  const cache = new Map<string, GoogleAccountRecord | null>();
  const items = groups.map((g) => {
    const copy = cloneFamilyGroupForView(g);
    enrichFamilyGroupFromAccountPool(copy, cache);
    return sanitizeFamilyGroupForList(normalizeFamilyGroupForView(copy, runningByEmail));
  });
  return {
    items,
    joinSettings: loadFamilyJoinSettingsConfig(),
    busyAccounts: busyAccountEmails(runningByEmail),
    countryOptions: familyGroupCountryOptions(),
  };
}

export function handleFamilyJoinSettingsGet(): Record<string, unknown> {
  return { config: loadFamilyJoinSettingsConfig() };
}

export function handleFamilyJoinSettingsSave(payload: unknown): Record<string, unknown> {
  const req = parsePayload<Partial<FamilyJoinSettingsConfig>>(payload);
  const saved = saveFamilyJoinSettingsConfig(req);
  const parts: string[] = [];
  if (saved.autoProxy.mode === FAMILY_PROXY_SOURCE_RESIN) {
    parts.push(saved.autoProxy.resinResidentialOnly ? '自动代理:Resin家宽' : '自动代理:Resin');
  } else if (saved.autoProxy.mode === FAMILY_PROXY_SOURCE_MANUAL) {
    parts.push('自动代理:手动');
  } else {
    parts.push('自动代理:关闭');
  }
  if (saved.regionMismatchMode === FAMILY_JOIN_FAILURE_MODE_DELETE_PAYMENTS) {
    parts.push('地区不符:删付款资料');
  } else if (saved.regionMismatchMode === FAMILY_JOIN_FAILURE_MODE_SWITCH_PLAY_COUNTRY) {
    parts.push('地区不符:切换Play国家');
  } else {
    parts.push('地区不符:关闭');
  }
  if (saved.precheckAntigravity) {
    parts.push('发邀前查反重力:开启');
  }
  recordOperationLog('family-groups/join-settings/save', 'family-groups', `保存家庭加入设置（${parts.join('，')}）`, 'ok', '', '');
  return { config: saved };
}

export function handleFamilyGroupDetail(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyActionRequest>(payload);
  let doc = cloneFamilyGroupForView(loadFamilyGroupDoc(req.groupId ?? ''));
  enrichFamilyGroupFromAccountPool(doc);
  doc = normalizeFamilyGroupForView(doc, runningTasksByEmail());
  try {
    const acct = lookupGoogleAccount(doc.managerEmail);
    if (acct && acct.id) {
      doc.managerPassword = acct.password;
      doc.managerRecovery = acct.recoveryEmail;
      doc.managerTwoFactor = acct.twoFactorSecret;
    }
  } catch {
    // ignore
  }
  return { group: doc };
}

export function handleFamilyGroupCreate(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyGroupSaveRequest>(payload);
  let proxyMode = String(req.proxyMode ?? '').trim().toLowerCase();
  let proxyLine = String(req.proxyLine ?? '').trim();
  if (!proxyMode && proxyLine) proxyMode = 'manual';
  if (!proxyMode) proxyMode = 'none';
  if (proxyMode !== 'manual') proxyLine = '';
  checkWorkbenchProxySelection(proxyMode, proxyLine);
  if (!String(req.managerLine ?? '').trim()) {
    throw new Error('请输入管理员（母号）邮箱或账号信息');
  }
  const { email: mgrEmail } = parseOrResolveAccountLine(req.managerLine ?? '', true);
  const existing = findFamilyGroupByManagerEmail(mgrEmail);
  if (existing) {
    throw new Error(`管理员 ${mgrEmail} 的家庭组已存在: ${existing.id}`);
  }
  const memberLines = splitNonEmptyLines(req.membersText);
  if (memberLines.length > MAX_FAMILY_MEMBER_COUNT) {
    throw new Error(`预存子号最多填写 ${MAX_FAMILY_MEMBER_COUNT} 个`);
  }
  const memberProxies = parseMemberProxyLines(req.memberProxyText, memberLines.length);

  const now = nowUnixMs();
  const name = String(req.name ?? '').trim() || mgrEmail;
  const region = req.region !== undefined && req.region !== null ? normalizeISO2(req.region) : '';

  const doc: FamilyGroupDoc = {
    id: newDocID('fg'),
    name,
    managerEmail: mgrEmail,
    status: 'pending',
    familyPlan: ACCOUNT_FAMILY_PLAN_UNKNOWN,
    region,
    usedSlots: 0,
    remainingSlots: TOTAL_FAMILY_SLOTS,
    members: [],
    cardLine: String(req.cardLine ?? '').trim(),
    proxyMode,
    proxyLine,
    createdAt: now,
    updatedAt: now,
  };

  for (let idx = 0; idx < memberLines.length; idx++) {
    const { email: mEmail } = parseOrResolveAccountLine(memberLines[idx], true);
    if (mEmail.toLowerCase() === mgrEmail.toLowerCase()) {
      throw new Error(`子号不能与管理员邮箱 ${mgrEmail} 相同`);
    }
    upsertMemberInGroup(doc, mEmail, 'planned', 'staged', '', '', '');
    if (memberProxies.length > idx && memberProxies[idx]) {
      setMemberProxyInGroup(doc, mEmail, 'manual', memberProxies[idx]);
    }
  }

  saveFamilyGroupDoc(doc);
  recordOperationLog('family-groups/create', mgrEmail, '新建家庭组', 'ok', '', '');
  return { group: presentFamilyGroup(doc) };
}

export function handleFamilyGroupUpdate(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyGroupSaveRequest>(payload);
  let proxyMode = String(req.proxyMode ?? '').trim().toLowerCase();
  let proxyLine = String(req.proxyLine ?? '').trim();
  if (!proxyMode && proxyLine) proxyMode = 'manual';
  if (!proxyMode) proxyMode = 'none';
  if (proxyMode !== 'manual') proxyLine = '';
  checkWorkbenchProxySelection(proxyMode, proxyLine);
  let mgrEmail = '';
  if (String(req.managerLine ?? '').trim()) {
    mgrEmail = parseOrResolveAccountLine(req.managerLine ?? '', true).email;
  }
  const doc = mutateFamilyGroupDoc(req.id ?? '', (cur) => {
    if (String(req.name ?? '').trim()) cur.name = String(req.name).trim();
    if (String(req.status ?? '').trim()) cur.status = String(req.status).trim();
    if (req.region !== undefined && req.region !== null) cur.region = normalizeISO2(req.region);
    if (mgrEmail) {
      if (cur.managerEmail.toLowerCase() !== mgrEmail.toLowerCase()) {
        cur.managerCookieExpired = false;
      }
      cur.managerEmail = mgrEmail;
    }
    cur.cardLine = String(req.cardLine ?? '').trim();
    cur.proxyMode = proxyMode;
    cur.proxyLine = proxyLine;
  });
  recordOperationLog('family-groups/update', doc.managerEmail, '更新家庭组信息', 'ok', '', '');
  return { group: presentFamilyGroup(doc) };
}

export function handleFamilyGroupDelete(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyActionRequest>(payload);
  const id = String(req.groupId ?? '').trim();
  if (!id) {
    throw new Error('family group id is required');
  }
  const existing = docGet<FamilyGroupDoc>(id, COLLECTION_FAMILY_GROUPS);
  const target = existing.exists && existing.value?.managerEmail ? existing.value.managerEmail : id;
  const deleted = docDelete(id, COLLECTION_FAMILY_GROUPS);
  recordOperationLog(
    'family-groups/delete',
    target,
    deleted ? '删除家庭组' : '删除家庭组（目标已不存在）',
    deleted ? 'ok' : 'warn',
    '',
    '',
  );
  return { ok: true, deleted };
}

export function handleFamilyGroupUpdateState(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyGroupStateRequest>(payload);
  const doc = mutateFamilyGroupDoc(req.groupId ?? '', (cur) => {
    cur.status = String(req.status ?? '').trim();
    const norm = normalizeFamilyGroupForView(cur, runningTasksByEmail());
    Object.assign(cur, norm);
  });
  return { group: presentFamilyGroup(doc) };
}

export function handleFamilyGroupStageMembers(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyStageMembersRequest>(payload);
  const lines = splitNonEmptyLines(req.membersText);
  if (lines.length === 0) throw new Error('请输入至少一条子号邮箱或账号信息');
  const memberProxies = parseMemberProxyLines(req.memberProxyText, lines.length);
  for (const line of memberProxies) {
    if (line.trim()) validateProxyAddress(line);
  }
  const parsedEmails = lines.map((line) => parseOrResolveAccountLine(line, true).email);
  const doc = mutateFamilyGroupDoc(req.groupId ?? '', (cur) => {
    for (let idx = 0; idx < parsedEmails.length; idx++) {
      const email = parsedEmails[idx];
      if (email.toLowerCase() === cur.managerEmail.toLowerCase()) {
        throw new Error(`子号不能与管理员邮箱 ${cur.managerEmail} 相同`);
      }
      const exists = cur.members.some((m) => {
        if (m.email.toLowerCase() === email.toLowerCase()) {
          m.updatedAt = nowUnixMs();
          return true;
        }
        return false;
      });
      if (!exists) {
        upsertMemberInGroup(cur, email, 'planned', 'staged', '', '', '');
      }
      if (memberProxies.length > idx && memberProxies[idx]) {
        setMemberProxyInGroup(cur, email, 'manual', memberProxies[idx]);
      }
    }
  });
  recordOperationLog('family-groups/stage-members', doc.managerEmail, `添加 ${lines.length} 个子号到家庭组`, 'ok', '', '');
  return { group: presentFamilyGroup(doc) };
}

export function handleFamilyGroupMemberDetail(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyMemberStatusRequest>(payload);
  const doc = loadFamilyGroupDoc(req.groupId ?? '');
  const target = doc.members.find(
    (m) =>
      (req.memberId && m.id === req.memberId) ||
      (req.email && m.email.toLowerCase() === req.email.toLowerCase()),
  );
  if (!target) {
    throw workbenchActionError('NOT_FOUND', '成员不存在');
  }
  const member = { ...target };
  if (member.email) {
    try {
      const acct = lookupGoogleAccount(member.email);
      if (acct && acct.id) {
        member.password = acct.password;
        member.recoveryEmail = acct.recoveryEmail;
        member.twoFactor = acct.twoFactorSecret;
      }
    } catch {
      // ignore
    }
  }
  return { member };
}

export function handleFamilyGroupUpdateMember(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyMemberUpdateRequest>(payload);
  const origEmail = String(req.email ?? '').trim().toLowerCase();
  let nextEmail = origEmail;
  if (String(req.memberLine ?? '').trim()) {
    nextEmail = parseOrResolveAccountLine(req.memberLine ?? '', true).email;
  }
  const proxyLines = splitNonEmptyLines(req.memberProxyText);
  if (proxyLines.length > 1) throw new Error('单个子号最多填写 1 条代理');
  let nextProxyMode = '';
  let nextProxyLine = '';
  if (proxyLines.length === 1) {
    validateProxyAddress(proxyLines[0]);
    nextProxyMode = 'manual';
    nextProxyLine = proxyLines[0];
  } else if (String(req.proxyMode ?? '').trim()) {
    nextProxyMode = String(req.proxyMode).trim().toLowerCase();
    nextProxyLine = nextProxyMode === 'manual' ? String(req.proxyLine ?? '').trim() : '';
    checkWorkbenchProxySelection(nextProxyMode, nextProxyLine);
  }

  const doc = mutateFamilyGroupDoc(req.groupId ?? '', (cur) => {
    if (nextEmail && nextEmail === cur.managerEmail.toLowerCase()) {
      throw new Error(`子号不能与管理员邮箱 ${cur.managerEmail} 相同`);
    }
    let updated = false;
    for (const m of cur.members) {
      if (
        (req.memberId && m.id === req.memberId) ||
        (origEmail && m.email.toLowerCase() === origEmail) ||
        (nextEmail && m.email.toLowerCase() === nextEmail)
      ) {
        if (nextEmail) m.email = nextEmail;
        if (req.inviteLink) m.inviteLink = req.inviteLink.trim();
        if (req.status) {
          const norm = normalizeMemberStatusAndKind(req.status, m.kind);
          m.status = norm.status;
          m.kind = norm.kind;
        }
        m.proxyMode = nextProxyMode;
        m.proxyLine = nextProxyLine;
        m.updatedAt = nowUnixMs();
        updated = true;
        break;
      }
    }
    if (!updated) throw workbenchActionError('NOT_FOUND', '成员不存在');
  });
  return { group: presentFamilyGroup(doc) };
}

export function handleFamilyGroupRemoveHistory(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyMemberStatusRequest>(payload);
  const doc = mutateFamilyGroupDoc(req.groupId ?? '', (cur) => {
    if (String(req.status ?? '').trim().toLowerCase() === 'clear_all') {
      cur.removedMembers = [];
      return;
    }
    cur.removedMembers = (cur.removedMembers ?? []).filter(
      (item) =>
        !(
          (req.memberId && item.id === req.memberId) ||
          (!req.memberId && req.email && item.email.toLowerCase() === req.email.toLowerCase())
        ),
    );
  });
  return { group: presentFamilyGroup(doc) };
}

export function handleFamilyGroupRemoveMember(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyMemberStatusRequest>(payload);
  const doc = mutateFamilyGroupDoc(req.groupId ?? '', (cur) => {
    cur.members = cur.members.filter(
      (m) =>
        !(
          (req.memberId && m.id === req.memberId) ||
          (req.email && m.email.toLowerCase() === req.email.toLowerCase())
        ),
    );
  });
  return { group: presentFamilyGroup(doc) };
}

export function handleFamilyGroupUpdateMemberStatus(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyMemberStatusRequest>(payload);
  const doc = mutateFamilyGroupDoc(req.groupId ?? '', (cur) => {
    for (const m of cur.members) {
      if (
        (req.memberId && m.id === req.memberId) ||
        (req.email && m.email.toLowerCase() === req.email.toLowerCase())
      ) {
        const norm = normalizeMemberStatusAndKind(req.status, m.kind);
        m.status = norm.status;
        m.kind = norm.kind;
        m.lastError = '';
        m.updatedAt = nowUnixMs();
        break;
      }
    }
  });
  return { group: presentFamilyGroup(doc) };
}

export function handleFamilyGroupRefresh(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyActionRequest>(payload);
  let reqProxyMode = String(req.proxyMode ?? '').trim().toLowerCase();
  let reqProxyLine = String(req.proxyLine ?? '').trim();
  if (reqProxyMode && reqProxyMode !== 'manual') reqProxyLine = '';
  checkWorkbenchProxySelection(reqProxyMode, reqProxyLine);
  const doc = tryRefreshFamilyGroupDoc(req.groupId ?? '', reqProxyMode, reqProxyLine, true);
  let summary = `刷新家庭组状态(${doc.status}/${doc.familyPlan})`;
  if (doc.status === 'created' && doc.playRegion) {
    summary =
      doc.playRegion === ACCOUNT_PLAY_REGION_NONE
        ? `刷新家庭组状态(${doc.status}/${doc.familyPlan}/无Play地区)`
        : `刷新家庭组状态(${doc.status}/${doc.familyPlan}/${doc.playRegion})`;
  }
  recordOperationLog('family-groups/refresh', doc.managerEmail, summary, 'ok', '', '');
  return { group: presentFamilyGroup(doc) };
}

export function handleFamilyGroupProtocolCreate(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyActionRequest>(payload);
  const doc = loadFamilyGroupDoc(req.groupId ?? '');
  const release = acquireAccounts(doc.managerEmail);
  try {
    let proxyMode = String(req.proxyMode ?? '').trim().toLowerCase();
    let proxyLine = String(req.proxyLine ?? '').trim();
    if (!proxyMode && !proxyLine) {
      proxyMode = String(doc.proxyMode ?? '').trim().toLowerCase();
      proxyLine = String(doc.proxyLine ?? '').trim();
    }
    if (!proxyMode && proxyLine) proxyMode = 'manual';
    if (proxyMode !== 'manual') proxyLine = '';
    checkWorkbenchProxySelection(proxyMode, proxyLine);
    let acquired: ReturnType<typeof acquireProtocolClientForEmail>;
    try {
      acquired = acquireProtocolClientForEmail(doc.managerEmail, proxyMode, proxyLine);
    } catch (err) {
      if (isAuthErrorLike(err)) setManagerCookieExpired(doc.id, true);
      throw err;
    }
    let opErr: unknown;
    let proxyRegionResult = '';
    try {
      createFamilyGroupByProtocol(acquired.client);
      proxyRegionResult = probeProtocolClientCountryISO2(acquired.client, acquired.proxyBinding);
    } catch (err) {
      opErr = err;
      if (isGoogleProtocolAuthRequiredError(err)) {
        setManagerCookieExpired(doc.id, true);
        throw workbenchActionError('AUTH_REQUIRED', 'Google Cookie 已失效，是否使用任务运行', {
          email: doc.managerEmail,
        });
      }
      throw err;
    } finally {
      acquired.cleanup(opErr);
    }
    updateAccountFamilyPluginData(doc.managerEmail, {
      role: ACCOUNT_FAMILY_ROLE_MANAGER,
      familyGroup: doc.managerEmail,
      recordJoinNow: true,
    });
    const updated = mutateFamilyGroupDoc(doc.id, (cur) => {
      cur.status = 'created';
      cur.managerCookieExpired = false;
      if (proxyRegionResult) cur.proxyRegion = proxyRegionResult;
    });
    recordOperationLog('family-groups/protocol-create', updated.managerEmail, '协议创建家庭组', 'ok', '', '');
    return { group: presentFamilyGroup(updated) };
  } finally {
    release();
  }
}

export function handleFamilyGroupProtocolInvite(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyActionRequest>(payload);
  let doc = loadFamilyGroupDoc(req.groupId ?? '');
  const release = acquireAccounts(doc.managerEmail);
  try {
    doc = loadFamilyGroupDoc(req.groupId ?? '');
    const seen = new Set<string>();
    const emails: string[] = [];
    const proxyByEmail: Record<string, string> = {};

    if (req.includeStaged) {
      for (const m of doc.members) {
        if (m.isManager || m.email.trim().toLowerCase() === doc.managerEmail.trim().toLowerCase()) continue;
        const norm = normalizeMemberStatusAndKind(m.status, m.kind);
        if (norm.status === 'staged' && m.email.trim()) {
          appendUniqueEmail(emails, seen, m.email);
        }
      }
    }
    for (const em of req.memberEmails ?? []) {
      const parsed = parseOrResolveAccountLine(em, true).email;
      appendUniqueEmail(emails, seen, parsed);
    }
    const rawLines = splitNonEmptyLines(req.membersText);
    const memberProxies = parseMemberProxyLines(req.memberProxyText, rawLines.length);
    for (let idx = 0; idx < rawLines.length; idx++) {
      const parsed = parseOrResolveAccountLine(rawLines[idx], true).email;
      if (parsed.toLowerCase() === doc.managerEmail.toLowerCase()) {
        throw new Error(`不能邀请管理员自身 ${doc.managerEmail}`);
      }
      appendUniqueEmail(emails, seen, parsed);
      if (memberProxies.length > idx && memberProxies[idx]) {
        proxyByEmail[parsed] = memberProxies[idx];
      }
    }
    if (emails.length === 0) throw new Error('请至少提供一个待邀请的成员邮箱');

    if (Object.keys(proxyByEmail).length > 0) {
      doc = mutateFamilyGroupDoc(doc.id, (cur) => {
        for (const [em, mp] of Object.entries(proxyByEmail)) {
          const exists = cur.members.some((m) => m.email.toLowerCase() === em.toLowerCase());
          if (!exists) upsertMemberInGroup(cur, em, 'planned', 'staged', '', '', '');
          setMemberProxyInGroup(cur, em, 'manual', mp);
        }
      });
    }

    const existingStatusByEmail: Record<string, string> = {};
    for (const m of doc.members) {
      if (m.isManager || m.email.trim().toLowerCase() === doc.managerEmail.trim().toLowerCase()) continue;
      const key = m.email.trim().toLowerCase();
      if (key) existingStatusByEmail[key] = normalizeMemberStatusAndKind(m.status, m.kind).status;
    }

    let proxyMode = String(req.proxyMode ?? '').trim().toLowerCase();
    let proxyLine = String(req.proxyLine ?? '').trim();
    if (!proxyMode && !proxyLine) {
      proxyMode = String(doc.proxyMode ?? '').trim().toLowerCase();
      proxyLine = String(doc.proxyLine ?? '').trim();
    }
    if (!proxyMode && proxyLine) proxyMode = 'manual';
    if (proxyMode !== 'manual') proxyLine = '';
    checkWorkbenchProxySelection(proxyMode, proxyLine);
    for (const line of memberProxies) {
      if (line.trim()) validateProxyAddress(line);
    }
    for (const line of Object.values(proxyByEmail)) {
      if (line.trim()) validateProxyAddress(line);
    }

    const joinSettings = loadFamilyJoinSettingsConfig();
    const autoProxyForPrecheck = buildFamilyProxyFromSource(doc, joinSettings.autoProxy);
    const preRejected: Record<string, string> = {};
    const allowedEmails: string[] = [];
    const precheckedAgStatus: Record<string, string> = {};
    const now = nowUnixMs();
    for (const em of emails) {
      const st = existingStatusByEmail[em];
      if (st === 'joined') {
        preRejected[em] = '该账号已在当前家庭组中，无需重复邀请';
        continue;
      }
      if (st === 'invited') {
        preRejected[em] = '该账号已有待接受邀请，无需重复邀请';
        continue;
      }
      let acct: GoogleAccountRecord | null = null;
      try {
        acct = lookupGoogleAccount(em);
        if (acct && acct.id) {
          const block = googleFamilyInviteBlockReason(acct.pluginData ?? {}, now);
          if (block.blocked) {
            preRejected[em] = block.reason;
            continue;
          }
        }
      } catch {
        // ignore lookup failure
      }
      if (joinSettings.precheckAntigravity) {
        const currentStatus = String(acct?.pluginData?.[MODULE_GOOGLE]?.[ACCOUNT_FIELD_ANTIGRAVITY_STATUS] ?? '').trim();
        if (
          currentStatus === ACCOUNT_ANTIGRAVITY_STATUS_BANNED ||
          currentStatus === ACCOUNT_ANTIGRAVITY_STATUS_FAMILY_MANAGER_BANNED
        ) {
          preRejected[em] = `反重力预检未通过（${antigravityStatusLabel(currentStatus)}），已拦截发邀`;
          continue;
        }
        const savedMember = doc.members.find((m) => m.email.trim().toLowerCase() === em);
        let memProxySpec: WorkbenchProtocolProxySpec;
        const explicitManual = proxyByEmail[em] ?? '';
        if (explicitManual) {
          memProxySpec = { mode: 'manual', manualProxy: explicitManual };
        } else if (savedMember && (savedMember.proxyMode?.trim() || savedMember.proxyLine?.trim())) {
          const mMode = (savedMember.proxyMode ?? '').trim().toLowerCase() || (savedMember.proxyLine?.trim() ? 'manual' : 'none');
          memProxySpec = { mode: mMode, manualProxy: mMode === 'manual' ? (savedMember.proxyLine ?? '').trim() : '' };
        } else if (proxyMode && proxyMode !== 'none') {
          memProxySpec = { mode: proxyMode, manualProxy: proxyLine };
        } else if (autoProxyForPrecheck.ok) {
          memProxySpec = autoProxyForPrecheck.spec;
        } else {
          memProxySpec = { mode: 'none', manualProxy: '' };
        }

        let precheckAcquired: ReturnType<typeof acquireProtocolClientWithProxy>;
        try {
          precheckAcquired = acquireProtocolClientWithProxy(em, memProxySpec);
        } catch (err) {
          preRejected[em] = `反重力预检失败（${errorMessage(err)}），已拦截发邀`;
          continue;
        }
        let precheckErr: unknown;
        let agRes: ReturnType<typeof protocolCheckAntigravityAppealStatus> | null = null;
        try {
          agRes = protocolCheckAntigravityAppealStatus(precheckAcquired.client);
        } catch (err) {
          precheckErr = err;
        } finally {
          precheckAcquired.cleanup(precheckErr);
        }
        if (precheckErr || !agRes) {
          preRejected[em] = `反重力预检失败（${errorMessage(precheckErr)}），已拦截发邀`;
          continue;
        }
        const [newStatus, changed] = resolveAntigravityCheckStatus(
          currentStatus,
          agRes.banned,
          Boolean(agRes.familyManagerRestricted),
        );
        precheckedAgStatus[em] = newStatus;
        if (acct && acct.id) {
          const updates: Record<string, string> = {};
          if (changed) updates[ACCOUNT_FIELD_ANTIGRAVITY_STATUS] = newStatus;
          const prevCount = String(acct.pluginData?.[MODULE_GOOGLE]?.[ACCOUNT_FIELD_ANTIGRAVITY_BAN_COUNT] ?? '').trim();
          const prevBannedAt = String(acct.pluginData?.[MODULE_GOOGLE]?.[ACCOUNT_FIELD_ANTIGRAVITY_BANNED_AT] ?? '').trim();
          const { nextCount, nextBannedAt, changed: banChanged } = resolveAntigravityBanHistoryUpdate(
            currentStatus,
            newStatus,
            prevCount,
            prevBannedAt,
            formatYYYYMMDDHHMM(nowUnixMs()),
          );
          if (banChanged) {
            updates[ACCOUNT_FIELD_ANTIGRAVITY_BAN_COUNT] = nextCount;
            updates[ACCOUNT_FIELD_ANTIGRAVITY_BANNED_AT] = nextBannedAt;
          }
          if (Object.keys(updates).length > 0) {
            setAccountPluginData({ pool: POOL.GOOGLE, id: acct.id }, MODULE_GOOGLE, updates);
          }
        }
        if (agRes.banned || agRes.familyManagerRestricted) {
          preRejected[em] = `反重力预检异常（${antigravityStatusLabel(newStatus)}，state=${agRes.state}），已拦截发邀`;
          continue;
        }
      }
      allowedEmails.push(em);
    }

    if (allowedEmails.length === 0) {
      doc = mutateFamilyGroupDoc(doc.id, (cur) => {
        for (const [em, st] of Object.entries(precheckedAgStatus)) {
          for (const m of cur.members) {
            if (m.email.trim().toLowerCase() === em) m.antigravityStatus = st;
          }
        }
        for (const [em, reason] of Object.entries(preRejected)) {
          setMemberErrorInGroup(cur, em, reason);
        }
      });
      recordOperationLog(
        'family-groups/protocol-invite',
        doc.managerEmail,
        `拒绝家庭邀请 ${Object.keys(preRejected).length} 人（不满足邀请条件）`,
        'error',
        '',
        '',
      );
      return { group: presentFamilyGroup(doc), sent: [], rejected: preRejected };
    }

    let acquired: ReturnType<typeof acquireProtocolClientForEmail>;
    const inviteAuthDetails = { email: doc.managerEmail, memberEmails: allowedEmails };
    try {
      acquired = acquireProtocolClientForEmail(doc.managerEmail, proxyMode, proxyLine);
    } catch (err) {
      if (isAuthErrorLike(err)) {
        setManagerCookieExpired(doc.id, true);
        throw workbenchActionError('AUTH_REQUIRED', errorMessage(err), inviteAuthDetails);
      }
      if (isCredentialsRequiredErrorLike(err)) {
        throw workbenchActionError('CREDENTIALS_REQUIRED', errorMessage(err), inviteAuthDetails);
      }
      throw err;
    }

    let createdGroup = false;
    let proxyRegionResult = '';
    let opErr: unknown;
    try {
      if (doc.status.trim().toLowerCase() !== 'created') {
        const snap = inspectFamilyOverview(acquired.client, doc.managerEmail, false);
        if (snap.role === ACCOUNT_FAMILY_ROLE_MEMBER) {
          throw new Error(`母号 ${doc.managerEmail} 已是其他家庭组成员，无法发送邀请`);
        }
        if (snap.role === ACCOUNT_FAMILY_ROLE_UNJOINED) {
          createFamilyGroupByProtocol(acquired.client);
          updateAccountFamilyPluginData(doc.managerEmail, {
            role: ACCOUNT_FAMILY_ROLE_MANAGER,
            familyGroup: doc.managerEmail,
            recordJoinNow: true,
          });
          createdGroup = true;
          proxyRegionResult = probeProtocolClientCountryISO2(acquired.client, acquired.proxyBinding);
        } else if (snap.role === ACCOUNT_FAMILY_ROLE_MANAGER) {
          createdGroup = true;
          proxyRegionResult = probeProtocolClientCountryISO2(acquired.client, acquired.proxyBinding);
        }
      }
      const res = inviteFamilyEmailsByProtocol(acquired.client, allowedEmails);
      const sent = res.sent ?? [];
      const rejected: Record<string, string> = { ...preRejected, ...(res.rejected ?? {}) };
      const limitErr = res.limitErr;

      doc = mutateFamilyGroupDoc(doc.id, (cur) => {
        if (createdGroup) cur.status = 'created';
        if (proxyRegionResult) cur.proxyRegion = proxyRegionResult;
        for (const [em, st] of Object.entries(precheckedAgStatus)) {
          for (const m of cur.members) {
            if (m.email.trim().toLowerCase() === em) m.antigravityStatus = st;
          }
        }
        for (const em of sent) {
          upsertMemberInGroup(cur, em, 'invitation', 'invited', '', '', '');
          setMemberErrorInGroup(cur, em, '');
          const mp = proxyByEmail[em.trim().toLowerCase()];
          if (mp) setMemberProxyInGroup(cur, em, 'manual', mp);
          if (precheckedAgStatus[em.trim().toLowerCase()]) {
            for (const m of cur.members) {
              if (m.email.trim().toLowerCase() === em.trim().toLowerCase()) {
                m.antigravityStatus = precheckedAgStatus[em.trim().toLowerCase()];
              }
            }
          }
        }
        for (const [em, reason] of Object.entries(rejected)) {
          setMemberErrorInGroup(cur, em, reason);
        }
        if (!limitErr) cur.managerCookieExpired = false;
      });

      if (sent.length > 0 && !limitErr) {
        try {
          const refreshed = inspectFamilyOverview(acquired.client, doc.managerEmail, false);
          if (refreshed.members.length > 0) {
            const remoteByEmail = new Map<string, { id: string; kind: string; isManager: boolean }>();
            for (const rm of refreshed.members) {
              const key = String(rm.email ?? '').trim().toLowerCase();
              if (key && rm.id.trim()) {
                remoteByEmail.set(key, { id: rm.id.trim(), kind: rm.kind, isManager: Boolean(rm.isManager) });
              }
            }
            doc = mutateFamilyGroupDoc(doc.id, (cur) => {
              for (const m of cur.members) {
                const remote = remoteByEmail.get(String(m.email ?? '').trim().toLowerCase());
                if (!remote || remote.isManager) continue;
                m.id = remote.id;
                m.kind = remote.kind;
                m.status = remote.kind === 'invitation' ? 'invited' : 'joined';
              }
            });
          }
        } catch {
          // best-effort refresh to replace synthetic fm_* ids
        }
      }

      if (limitErr && isFamilyInviteLimitError(limitErr)) {
        opErr = limitErr;
        recordOperationLog('family-groups/protocol-invite', doc.managerEmail, limitErr.message, 'error', '', '');
        throw workbenchActionError('CONFLICT', limitErr.message);
      }

      recordOperationLog('family-groups/protocol-invite', doc.managerEmail, `发送家庭邀请 ${sent.length} 人`, 'ok', '', '');
      return { group: presentFamilyGroup(doc), sent, rejected };
    } catch (err) {
      opErr = err;
      if (isGoogleProtocolAuthRequiredError(err)) {
        setManagerCookieExpired(doc.id, true);
        throw workbenchActionError('AUTH_REQUIRED', 'Google Cookie 已失效，是否使用任务运行', inviteAuthDetails);
      }
      throw err;
    } finally {
      acquired.cleanup(opErr);
    }
  } finally {
    release();
  }
}

export function handleFamilyGroupProtocolRemove(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyActionRequest>(payload);
  let doc = loadFamilyGroupDoc(req.groupId ?? '');
  const release = acquireAccounts(doc.managerEmail);
  try {
    doc = loadFamilyGroupDoc(req.groupId ?? '');
    let targetEmail = String(req.memberEmail ?? '').trim().toLowerCase();
    let targetId = String(req.memberId ?? '').trim();
    let targetKind = String(req.memberKind ?? '').trim();

    let targetMember: FamilyMemberDoc | undefined;
    for (const m of doc.members) {
      if ((targetId && m.id === targetId) || (targetEmail && m.email.toLowerCase() === targetEmail)) {
        targetMember = m;
        if (!targetEmail) targetEmail = m.email.trim().toLowerCase();
        if (!targetId) targetId = m.id.trim();
        if (!targetKind) targetKind = m.kind;
        break;
      }
    }

    const mgrEmailLower = String(doc.managerEmail ?? '').trim().toLowerCase();
    if (targetMember?.isManager || (targetEmail && targetEmail === mgrEmailLower)) {
      throw workbenchActionError('INVALID_ARGUMENT', '不能移除家庭组管理员自身');
    }
    if (!targetEmail && !targetId) {
      throw workbenchActionError('INVALID_ARGUMENT', '缺少待移除的成员标识');
    }

    let proxyMode = String(req.proxyMode ?? '').trim().toLowerCase();
    let proxyLine = String(req.proxyLine ?? '').trim();
    if (!proxyMode && !proxyLine) {
      proxyMode = String(doc.proxyMode ?? '').trim().toLowerCase();
      proxyLine = String(doc.proxyLine ?? '').trim();
    }
    if (!proxyMode && proxyLine) proxyMode = 'manual';
    if (proxyMode !== 'manual') proxyLine = '';
    checkWorkbenchProxySelection(proxyMode, proxyLine);

    const historyEmail = targetEmail || targetId;
    let removeReason = targetKind.trim().toLowerCase() === 'invitation' ? '撤回邀请' : '踢出';

    const removeLocal = (): Record<string, unknown> => {
      const updated = mutateFamilyGroupDoc(doc.id, (cur) => {
        cur.members = cur.members.filter(
          (m) => !((targetId && m.id === targetId) || (targetEmail && m.email.toLowerCase() === targetEmail)),
        );
        recordRemovedMember(cur, historyEmail, targetKind, removeReason);
      });
      recordOperationLog('family-groups/protocol-remove', updated.managerEmail, `本地移除成员: ${historyEmail}`, 'ok', '', '');
      return { group: presentFamilyGroup(updated), removedLocally: true };
    };

    const targetNormStatus = targetMember
      ? normalizeMemberStatusAndKind(targetMember.status, targetMember.kind).status
      : '';
    const isPureLocalStaged = Boolean(
      targetMember &&
        targetNormStatus === 'staged' &&
        !String(targetMember.inviteLink ?? '').trim() &&
        !isRealGoogleMemberID(targetId),
    );
    if (isPureLocalStaged) {
      return removeLocal();
    }

    const removeAuthDetails = {
      email: doc.managerEmail,
      ...(targetEmail ? { memberEmails: [targetEmail] } : {}),
    };
    let acquired: ReturnType<typeof acquireProtocolClientForEmail>;
    try {
      acquired = acquireProtocolClientForEmail(doc.managerEmail, proxyMode, proxyLine);
    } catch (err) {
      if (isAuthErrorLike(err)) {
        setManagerCookieExpired(doc.id, true);
        throw workbenchActionError('AUTH_REQUIRED', errorMessage(err), removeAuthDetails);
      }
      if (isCredentialsRequiredErrorLike(err)) {
        throw workbenchActionError('CREDENTIALS_REQUIRED', errorMessage(err), removeAuthDetails);
      }
      throw err;
    }

    let opErr: unknown;
    let returnedLocally: Record<string, unknown> | null = null;
    try {
      if (!isRealGoogleMemberID(targetId)) {
        const snap = inspectFamilyOverview(acquired.client, doc.managerEmail, false);
        let foundRemote = false;
        for (const m of snap.members) {
          if (targetEmail && m.email.toLowerCase() === targetEmail && m.id.trim()) {
            targetId = m.id.trim();
            targetKind = m.kind;
            removeReason = targetKind.trim().toLowerCase() === 'invitation' ? '撤回邀请' : '踢出';
            foundRemote = true;
            break;
          }
        }
        if (!foundRemote) {
          returnedLocally = removeLocal();
        }
      }
      if (returnedLocally) return returnedLocally;

      removeOrCancelFamilyMemberByProtocol(acquired.client, targetKind, targetId, req.rapt ?? '');
    } catch (err) {
      opErr = err;
      if (isGoogleProtocolAuthRequiredError(err)) {
        setManagerCookieExpired(doc.id, true);
        throw workbenchActionError('AUTH_REQUIRED', 'Google Cookie 已失效，是否使用任务运行', removeAuthDetails);
      }
      throw err;
    } finally {
      acquired.cleanup(opErr);
    }

    const updated = mutateFamilyGroupDoc(doc.id, (cur) => {
      cur.members = cur.members.filter(
        (m) => !((targetId && m.id === targetId) || (targetEmail && m.email.toLowerCase() === targetEmail)),
      );
      cur.managerCookieExpired = false;
      recordRemovedMember(cur, historyEmail, targetKind, removeReason);
    });
    if (targetKind.trim().toLowerCase() !== 'invitation' && targetEmail) {
      updateAccountFamilyPluginData(targetEmail, {
        role: ACCOUNT_FAMILY_ROLE_UNJOINED,
        plan: ACCOUNT_FAMILY_PLAN_UNKNOWN,
        fallbackExitGroup: updated.managerEmail,
      });
      const memberProxyMode = String(targetMember?.proxyMode ?? '').trim() || proxyMode;
      const memberProxyLine = String(targetMember?.proxyLine ?? '').trim() || proxyLine;
      tryRefreshAccountFamilyCooldown(targetEmail, memberProxyMode, memberProxyLine, updated.managerEmail);
    }
    recordOperationLog('family-groups/protocol-remove', updated.managerEmail, '协议移除成员/撤回邀请', 'ok', '', '');
    return { group: presentFamilyGroup(updated) };
  } finally {
    release();
  }
}

export function handleFamilyGroupConfirmInvite(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyConfirmInviteRequest>(payload);
  let doc = loadFamilyGroupDoc(req.groupId ?? '');
  let email = String(req.email ?? '').trim().toLowerCase();
  if (String(req.memberLine ?? '').trim()) {
    const parsedEmail = parseOrResolveAccountLine(req.memberLine ?? '', true).email;
    if (!email) email = parsedEmail;
    else if (email.toLowerCase() !== parsedEmail.toLowerCase()) {
      throw new Error(`补充的账号邮箱（${parsedEmail}）与当前子号（${email}）不一致`);
    }
  }
  if (!email) throw new Error('子号邮箱不能为空');
  if (email.toLowerCase() === doc.managerEmail.toLowerCase()) {
    throw new Error('不能对管理员账号执行确认邀请');
  }

  const release = acquireAccounts(email);
  try {
    doc = loadFamilyGroupDoc(req.groupId ?? '');
    const savedMember = doc.members.find((m) => m.email.toLowerCase() === email);
    if (savedMember) {
      const norm = normalizeMemberStatusAndKind(savedMember.status, savedMember.kind);
      if (norm.status === 'joined') throw new Error(`子号 ${email} 已加入家庭组，无需重复确认`);
      if (norm.status === 'staged') throw new Error(`子号 ${email} 尚未发出邀请，请先点击「邀请」`);
    }

    let effProxyMode = String(req.proxyMode ?? '').trim();
    let effProxyLine = String(req.proxyLine ?? '').trim();
    if (String(req.memberProxyText ?? '').trim()) {
      const proxyLines = splitNonEmptyLines(req.memberProxyText);
      if (proxyLines.length !== 1) throw new Error('单号确认邀请最多填写 1 条子号代理');
      effProxyMode = 'manual';
      effProxyLine = proxyLines[0];
      mutateFamilyGroupDoc(doc.id, (cur) => {
        setMemberProxyInGroup(cur, email, effProxyMode, effProxyLine);
      });
    } else if (!effProxyMode && !effProxyLine) {
      if (savedMember && (savedMember.proxyMode?.trim() || savedMember.proxyLine?.trim())) {
        effProxyMode = (savedMember.proxyMode ?? '').trim();
        effProxyLine = (savedMember.proxyLine ?? '').trim();
        if (!effProxyMode && effProxyLine) effProxyMode = 'manual';
      } else {
        effProxyMode = doc.proxyMode ?? '';
        effProxyLine = doc.proxyLine ?? '';
      }
    }

    const effModeLower = effProxyMode.trim().toLowerCase();
    if (effModeLower && effModeLower !== 'manual') effProxyLine = '';
    const hasMemberProxy =
      effModeLower !== '' && effModeLower !== 'none' && (effModeLower !== 'manual' || effProxyLine.trim() !== '');
    checkWorkbenchProxySelection(effModeLower, effProxyLine);

    const joinSettings = loadFamilyJoinSettingsConfig();
    const familyRegion = resolveFamilyGroupRegionCode(doc);
    const autoProxy = buildFamilyProxyFromSource(doc, joinSettings.autoProxy);
    const regionChangeProxy = buildFamilyProxyFromSource(doc, joinSettings.regionChangeProxy);

    const readCachedPlayRegion = (): string => {
      try {
        const acct = lookupGoogleAccount(email);
        const raw = String(acct?.pluginData?.[MODULE_GOOGLE]?.[ACCOUNT_FIELD_PLAY_REGION] ?? '').trim();
        if (!raw || raw.toLowerCase() === 'unknown') return '';
        if (raw.toLowerCase() === ACCOUNT_PLAY_REGION_NONE) return ACCOUNT_PLAY_REGION_NONE;
        return normalizeISO2(raw);
      } catch {
        return '';
      }
    };

    const saveProbedPlayRegion = (val: string): void => {
      if (!val) return;
      try {
        const acct = lookupGoogleAccount(email);
        if (acct && acct.id) {
          setAccountPluginData({ pool: POOL.GOOGLE, id: acct.id }, MODULE_GOOGLE, {
            [ACCOUNT_FIELD_PLAY_REGION]: val,
          });
        }
      } catch {
        // non-fatal
      }
    };

    let memberPlayRegion = readCachedPlayRegion();
    let playRegionFreshlyProbed = false;
    let initialMemberProxyCountry = '';
    let authOrCredBroken = false;
    let initialSpec: WorkbenchProtocolProxySpec = hasMemberProxy
      ? { mode: effProxyMode, manualProxy: effProxyLine }
      : autoProxy.ok
        ? autoProxy.spec
        : { mode: 'none', manualProxy: '' };
    let initialUsedAutoProxy = !hasMemberProxy && autoProxy.ok;

    // Probe sub-account Play region locally when unknown (or verify live if cached region mismatches familyRegion).
    const needInitialPlayProbe =
      !memberPlayRegion ||
      (Boolean(familyRegion) &&
        memberPlayRegion !== ACCOUNT_PLAY_REGION_NONE &&
        memberPlayRegion !== familyRegion);

    let reusedClient: ReturnType<typeof acquireProtocolClientWithProxy> | null = null;
    if (needInitialPlayProbe) {
      try {
        const probeAcquired = acquireProtocolClientWithProxy(email, initialSpec);
        let probeErr: unknown;
        try {
          const play = protocolInspectGooglePlayRegion(probeAcquired.client);
          memberPlayRegion = play.hasProfile && play.iso2 ? normalizeISO2(play.iso2) : ACCOUNT_PLAY_REGION_NONE;
          playRegionFreshlyProbed = true;
          saveProbedPlayRegion(memberPlayRegion);
          if (hasMemberProxy && memberPlayRegion === ACCOUNT_PLAY_REGION_NONE && familyRegion && autoProxy.ok) {
            initialMemberProxyCountry = probeProtocolClientCountryISO2(
              probeAcquired.client,
              probeAcquired.proxyBinding,
            );
          }
          reusedClient = probeAcquired;
        } catch (err) {
          probeErr = err;
          probeAcquired.cleanup(err);
          if (isAuthErrorLike(err) || isCredentialsRequiredErrorLike(err)) {
            authOrCredBroken = true;
          }
        }
        void probeErr;
      } catch (err) {
        if (err instanceof Error && err.message.includes('正在被其他任务使用')) {
          throw err;
        }
        if (isAuthErrorLike(err) || isCredentialsRequiredErrorLike(err)) {
          authOrCredBroken = true;
        }
      }
    }

    const releaseReusedClient = (opErr?: unknown) => {
      if (!reusedClient) return;
      const c = reusedClient;
      reusedClient = null;
      c.cleanup(opErr);
    };

    const startMemberJoinTask = (
      failureMode: string,
      proxyCfg: WorkbenchProxyConfig,
      taskName: string,
      logSummary: string,
      regionChangeTriggered: boolean,
    ): Record<string, unknown> => {
      const subAcct = lookupGoogleAccount(email);
      if (!subAcct || !String(subAcct.password ?? '').trim()) {
        throw workbenchActionError(
          'CREDENTIALS_REQUIRED',
          `子号 ${email} 尚未保存密码信息，请补充完整账号信息（邮箱----密码----2FA）`,
          { email },
        );
      }
      const groupId = ensureWorkbenchGroup();
      const moduleCfg: Record<string, unknown> = {
        [MODULE_SETTING_FAMILY_MEMBER_ACCOUNTS]: [email],
        [MODULE_SETTING_FAMILY_JOIN_FAILURE_MODE]: failureMode,
      };
      if (doc.cardLine?.trim()) {
        moduleCfg[MODULE_SETTING_FAMILY_PAYMENT_CARD] = doc.cardLine.trim();
      }
      if (familyRegion) {
        moduleCfg[MODULE_SETTING_FAMILY_TARGET_REGION] = familyRegion;
      }
      const cfg = taskConfigWithSections({
        workflow: WORKFLOW_FAMILY_PROTOCOL,
        executionRange: FAMILY_EXECUTION_RANGE_MEMBER,
        module: moduleCfg,
        account: {
          source: 'manual',
          manualAccounts: [doc.managerEmail],
        },
        proxy: proxyCfg,
      });

      const t = tasksCreateTask({
        groupId,
        name: taskName,
        moduleId: MODULE_GOOGLE,
        config: cfg,
      }) as unknown as StoredTaskRecord;
      const started = am.tasks.startTask({ id: t.id, options: { runCount: 1, concurrency: 1 } }) as StoredTaskRecord;
      const sessionId = latestTaskSessionID(started.id);
      doc = mutateFamilyGroupDoc(doc.id, (cur) => {
        upsertMemberInGroup(cur, email, 'invitation', 'invited', req.inviteLink ?? '', started.id, sessionId);
        setMemberErrorInGroup(cur, email, '');
      });
      recordOperationLog('family-groups/confirm-invite', email, logSummary, 'ok', started.id, sessionId);
      return {
        group: presentFamilyGroup(doc),
        joined: false,
        acceptedViaProtocol: false,
        regionChangeTriggered,
        taskId: started.id,
        sessionId,
      };
    };

    try {
      // Explicit region mismatch: member has a Play country different from family group's country.
      if (
        !authOrCredBroken &&
        familyRegion &&
        memberPlayRegion &&
        memberPlayRegion !== ACCOUNT_PLAY_REGION_NONE &&
        memberPlayRegion !== familyRegion
      ) {
        releaseReusedClient();
        if (joinSettings.regionMismatchMode !== FAMILY_JOIN_FAILURE_MODE_OFF) {
          const regionTaskProxy = regionChangeProxy.ok
            ? regionChangeProxy.taskProxy
            : autoProxy.ok
              ? autoProxy.taskProxy
              : hasMemberProxy
                ? resolveWorkbenchProxyConfig(effProxyMode, effProxyLine, '', '', '')
                : resolveWorkbenchProxyConfig('none', '', '', '', '');
          return startMemberJoinTask(
            joinSettings.regionMismatchMode,
            regionTaskProxy,
            `家庭改区加入 · ${email}`,
            `子号 Play 地区（${memberPlayRegion}）与家庭组地区（${familyRegion}）不一致，已启动自动改地区并加入任务`,
            true,
          );
        }
        const mismatchMsg = `子号 Play 地区（${memberPlayRegion}）与家庭组地区（${familyRegion}）不一致，请在「加入设置」开启「地区不符自动改地区」`;
        mutateFamilyGroupDoc(doc.id, (cur) => setMemberErrorInGroup(cur, email, mismatchMsg));
        throw new Error(`接受邀请失败: ${mismatchMsg}`);
      }

      const attempts: Array<{ spec: WorkbenchProtocolProxySpec; usedAutoProxy: boolean; canReuseInitial: boolean }> = [];
      if (!authOrCredBroken) {
        if (!hasMemberProxy) {
          attempts.push({
            spec: autoProxy.ok ? autoProxy.spec : { mode: 'none', manualProxy: '' },
            usedAutoProxy: autoProxy.ok,
            canReuseInitial: true,
          });
        } else if (
          memberPlayRegion === ACCOUNT_PLAY_REGION_NONE &&
          familyRegion &&
          autoProxy.ok &&
          initialMemberProxyCountry &&
          initialMemberProxyCountry !== familyRegion
        ) {
          // Member has no Play region, member proxy is in a different country, and autoProxy is enabled:
          // switch directly to autoProxy (family group country) without wasting an attempt on the wrong country.
          releaseReusedClient();
          attempts.push({ spec: autoProxy.spec, usedAutoProxy: true, canReuseInitial: false });
          attempts.push({
            spec: { mode: effProxyMode, manualProxy: effProxyLine },
            usedAutoProxy: false,
            canReuseInitial: false,
          });
        } else {
          attempts.push({
            spec: { mode: effProxyMode, manualProxy: effProxyLine },
            usedAutoProxy: false,
            canReuseInitial: !initialUsedAutoProxy,
          });
          if (autoProxy.ok) {
            attempts.push({ spec: autoProxy.spec, usedAutoProxy: true, canReuseInitial: false });
          }
        }
      }

      let lastRejectReason = '';
      let lastAutoProxyErr: Error | null = null;
      for (let idx = 0; idx < attempts.length; idx++) {
        const attempt = attempts[idx];
        const hasNext = idx + 1 < attempts.length;
        let acquired: ReturnType<typeof acquireProtocolClientWithProxy>;
        if (attempt.canReuseInitial && reusedClient) {
          acquired = reusedClient;
          reusedClient = null;
        } else {
          releaseReusedClient();
          try {
            acquired = acquireProtocolClientWithProxy(email, attempt.spec);
          } catch (err) {
            if (err instanceof Error && err.message.includes('正在被其他任务使用')) {
              throw err;
            }
            if (isAuthErrorLike(err) || isCredentialsRequiredErrorLike(err)) {
              break;
            }
            if (hasNext) continue;
            if (attempt.usedAutoProxy) lastAutoProxyErr = err instanceof Error ? err : new Error(String(err));
            break;
          }
        }

        let acceptErr: unknown;
        let res: { joined: boolean; rejected: boolean; rejectReason: string } | null = null;
        try {
          res = acceptFamilyInvitationFromManagerByProtocol(
            acquired.client,
            doc.managerEmail,
            email,
            req.inviteLink ?? '',
          );
        } catch (err) {
          acceptErr = err;
        } finally {
          acquired.cleanup(acceptErr);
        }

        if (!acceptErr && res && res.joined) {
          doc = mutateFamilyGroupDoc(doc.id, (cur) => {
            upsertMemberInGroup(cur, email, 'member', 'joined', req.inviteLink ?? '', '', '');
            setMemberErrorInGroup(cur, email, '');
          });
          updateAccountFamilyPluginData(email, {
            role: ACCOUNT_FAMILY_ROLE_MEMBER,
            familyGroup: doc.managerEmail,
            plan: doc.familyPlan,
            recordJoinNow: true,
          });
          const logSummary = attempt.usedAutoProxy
            ? `子号使用自动子号代理（${autoProxy.label}）协议直接确认加入家庭组`
            : '子号协议直接确认加入家庭组';
          recordOperationLog('family-groups/confirm-invite', email, logSummary, 'ok', '', '');
          return {
            group: presentFamilyGroup(doc),
            joined: true,
            acceptedViaProtocol: true,
            usedAutoProxy: attempt.usedAutoProxy,
          };
        }

        if (acceptErr === ERR_GOOGLE_GMAIL_BANNED) {
          try {
            const acct = lookupGoogleAccount(email);
            if (acct && acct.id) {
              setAccountPluginData({ pool: POOL.GOOGLE, id: acct.id }, MODULE_GOOGLE, {
                [ACCOUNT_FIELD_GMAIL_STATUS]: ACCOUNT_GMAIL_STATUS_BANNED,
              });
            }
          } catch {
            // ignore
          }
          mutateFamilyGroupDoc(doc.id, (cur) => setMemberErrorInGroup(cur, email, errorMessage(acceptErr)));
          throw new Error(`接受邀请失败: ${errorMessage(acceptErr)}`);
        }
        if (isGoogleProtocolAuthRequiredError(acceptErr)) break;
        if (res && res.rejected) {
          lastRejectReason = res.rejectReason;
          if (hasNext) continue;
          mutateFamilyGroupDoc(doc.id, (cur) => setMemberErrorInGroup(cur, email, res.rejectReason));
          throw new Error(`接受邀请失败: ${res.rejectReason}`);
        }
        if (acceptErr && hasNext) continue;
      }

      if (lastRejectReason) {
        const combined = lastAutoProxyErr
          ? `${lastRejectReason}（自动子号代理重试失败: ${lastAutoProxyErr.message}）`
          : lastRejectReason;
        mutateFamilyGroupDoc(doc.id, (cur) => setMemberErrorInGroup(cur, email, combined));
        throw new Error(`接受邀请失败: ${combined}`);
      }
      if (lastAutoProxyErr) {
        mutateFamilyGroupDoc(doc.id, (cur) => setMemberErrorInGroup(cur, email, lastAutoProxyErr!.message));
        throw new Error(`接受邀请失败: ${lastAutoProxyErr.message}`);
      }

      const fallbackProxyCfg = hasMemberProxy
        ? resolveWorkbenchProxyConfig(effProxyMode, effProxyLine, '', '', '')
        : autoProxy.ok
          ? autoProxy.taskProxy
          : resolveWorkbenchProxyConfig('none', '', '', '', '');

      return startMemberJoinTask(
        joinSettings.regionMismatchMode,
        fallbackProxyCfg,
        `家庭确认邀请 · ${email}`,
        playRegionFreshlyProbed
          ? `子号确认邀请已转后台任务（已探测 Play 地区:${memberPlayRegion}）`
          : '子号确认邀请已转后台任务',
        false,
      );
    } finally {
      releaseReusedClient();
    }
  } finally {
    release();
  }
}

export function handleFamilyGroupCheckAntigravity(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyActionRequest>(payload);
  let doc = loadFamilyGroupDoc(req.groupId ?? '');
  const email = (String(req.memberEmail ?? '').trim() || doc.managerEmail).trim().toLowerCase();
  if (!email) throw new Error('缺少待检查的账号邮箱');

  const release = acquireAccounts(email);
  try {
    doc = loadFamilyGroupDoc(req.groupId ?? '');
    const isManager = email === doc.managerEmail.trim().toLowerCase();
    let effProxyMode = String(req.proxyMode ?? '').trim();
    let effProxyLine = String(req.proxyLine ?? '').trim();
    if (!effProxyMode && !effProxyLine && !isManager) {
      for (const m of doc.members) {
        if (m.email.trim().toLowerCase() === email && (m.proxyLine?.trim() || m.proxyMode?.trim())) {
          effProxyMode = (m.proxyMode ?? '').trim();
          effProxyLine = (m.proxyLine ?? '').trim();
          break;
        }
      }
    }
    if (!effProxyMode && !effProxyLine) {
      effProxyMode = String(doc.proxyMode ?? '').trim().toLowerCase();
      effProxyLine = String(doc.proxyLine ?? '').trim();
    }
    effProxyMode = effProxyMode.trim().toLowerCase();
    if (!effProxyMode && effProxyLine) effProxyMode = 'manual';
    if (effProxyMode !== 'manual') effProxyLine = '';
    checkWorkbenchProxySelection(effProxyMode, effProxyLine);

    let acquired: ReturnType<typeof acquireProtocolClientForEmail>;
    try {
      acquired = acquireProtocolClientForEmail(email, effProxyMode, effProxyLine);
    } catch (err) {
      if (isManager && isAuthErrorLike(err)) setManagerCookieExpired(doc.id, true);
      throw err;
    }

    let opErr: unknown;
    let res: ReturnType<typeof protocolCheckAntigravityAppealStatus>;
    try {
      res = protocolCheckAntigravityAppealStatus(acquired.client);
    } catch (err) {
      opErr = err;
      if (isGoogleProtocolAuthRequiredError(err)) {
        if (isManager) setManagerCookieExpired(doc.id, true);
        throw workbenchActionError('AUTH_REQUIRED', `账号 ${email} Cookie 已失效，是否使用任务运行`, { email });
      }
      throw err;
    } finally {
      acquired.cleanup(opErr);
    }

    let currentStatus = '';
    const poolAcct = lookupGoogleAccount(email);
    if (poolAcct && poolAcct.id) {
      currentStatus = String(poolAcct.pluginData?.[MODULE_GOOGLE]?.[ACCOUNT_FIELD_ANTIGRAVITY_STATUS] ?? '').trim();
    }
    if (!currentStatus) {
      if (isManager) {
        currentStatus = String(doc.antigravityStatus ?? '').trim();
      } else {
        const match = doc.members.find((m) => m.email.trim().toLowerCase() === email);
        currentStatus = String(match?.antigravityStatus ?? '').trim();
      }
    }

    const [newStatus, changed] = resolveAntigravityCheckStatus(
      currentStatus,
      res.banned,
      Boolean(res.familyManagerRestricted),
    );
    const stateDetail = `state=${res.state}${res.displayText ? `，${res.displayText}` : ''}`;
    let summary: string;
    if (res.banned) {
      summary = `检查反重力状态：封禁（${stateDetail}）`;
    } else if (res.familyManagerRestricted) {
      summary = `检查反重力状态：家庭管理员封禁（非本账号封禁，${stateDetail}）`;
    } else if (changed && newStatus === ACCOUNT_ANTIGRAVITY_STATUS_NORMAL) {
      summary = `检查反重力状态：正常（原封禁已恢复，${stateDetail}）`;
    } else if (changed && newStatus === ACCOUNT_ANTIGRAVITY_STATUS_NOT_BANNED) {
      summary = `检查反重力状态：未封禁（${stateDetail}）`;
    } else {
      summary = `检查反重力状态：未被封禁（保持原状态：${antigravityStatusLabel(newStatus)}，${stateDetail}）`;
    }

    if (poolAcct && poolAcct.id) {
      const updates: Record<string, string> = {};
      if (changed) updates[ACCOUNT_FIELD_ANTIGRAVITY_STATUS] = newStatus;
      const prevCount = String(poolAcct.pluginData?.[MODULE_GOOGLE]?.[ACCOUNT_FIELD_ANTIGRAVITY_BAN_COUNT] ?? '').trim();
      const prevBannedAt = String(poolAcct.pluginData?.[MODULE_GOOGLE]?.[ACCOUNT_FIELD_ANTIGRAVITY_BANNED_AT] ?? '').trim();
      const { nextCount, nextBannedAt, changed: banChanged } = resolveAntigravityBanHistoryUpdate(
        currentStatus,
        newStatus,
        prevCount,
        prevBannedAt,
        formatYYYYMMDDHHMM(nowUnixMs()),
      );
      if (banChanged) {
        updates[ACCOUNT_FIELD_ANTIGRAVITY_BAN_COUNT] = nextCount;
        updates[ACCOUNT_FIELD_ANTIGRAVITY_BANNED_AT] = nextBannedAt;
      }
      if (Object.keys(updates).length > 0) {
        setAccountPluginData({ pool: POOL.GOOGLE, id: poolAcct.id }, MODULE_GOOGLE, updates);
      }
    }

    const updatedDoc = mutateFamilyGroupDoc(doc.id, (cur) => {
      if (isManager) {
        cur.managerCookieExpired = false;
        cur.antigravityStatus = newStatus;
      }
      for (const m of cur.members) {
        if (m.email.trim().toLowerCase() === email) {
          m.antigravityStatus = newStatus;
          m.lastError = '';
        }
      }
    });
    recordOperationLog('family-groups/check-antigravity', email, summary, 'ok', '', '');
    return {
      group: presentFamilyGroup(updatedDoc),
      email,
      antigravityStatus: newStatus,
      banned: res.banned,
      familyManagerRestricted: Boolean(res.familyManagerRestricted),
      state: res.state,
      displayText: res.displayText ?? '',
    };
  } finally {
    release();
  }
}

export function handleFamilyGroupDissolve(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyActionRequest>(payload);
  let doc = loadFamilyGroupDoc(req.groupId ?? '');
  const mgrEmail = String(doc.managerEmail ?? '').trim().toLowerCase();
  if (!mgrEmail) throw new Error('家庭组缺少管理员邮箱');

  const release = acquireAccounts(mgrEmail);
  try {
    const acct = lookupGoogleAccount(mgrEmail);
    if (!acct || !String(acct.password ?? '').trim()) {
      throw workbenchActionError(
        'CREDENTIALS_REQUIRED',
        `母号 ${mgrEmail} 尚未保存密码，解散家庭组需要 Google 二次验证，请先补录密码与 2FA`,
        { email: mgrEmail },
      );
    }
    const groupId = ensureWorkbenchGroup();
    let proxyMode = String(req.proxyMode ?? '').trim().toLowerCase();
    let proxyLine = String(req.proxyLine ?? '').trim();
    if (!proxyMode && !proxyLine) {
      proxyMode = String(doc.proxyMode ?? '').trim().toLowerCase();
      proxyLine = String(doc.proxyLine ?? '').trim();
    }
    if (!proxyMode && proxyLine) proxyMode = 'manual';
    if (proxyMode !== 'manual') proxyLine = '';
    checkWorkbenchProxySelection(proxyMode, proxyLine);
    const taskName = `解散家庭组 · ${mgrEmail}`;
    const proxyCfg = resolveWorkbenchProxyConfig(proxyMode, proxyLine, '', '', '');
    const cfg = taskConfigWithSections({
      workflow: WORKFLOW_FAMILY_PROTOCOL,
      executionRange: FAMILY_EXECUTION_RANGE_DELETE,
      module: {},
      account: { source: 'manual', manualAccounts: [mgrEmail] },
      proxy: proxyCfg,
    });

    let t: StoredTaskRecord | null = null;
    if (doc.lastTaskId) {
      const existing = runSafeTasksGet(doc.lastTaskId);
      if (
        existing &&
        existing.groupId === groupId &&
        existing.moduleId === MODULE_GOOGLE &&
        taskRuntimeConfig(existing.config).workflow === WORKFLOW_FAMILY_PROTOCOL &&
        existing.status !== TASK_STATUS_RUNNING &&
        existing.status !== TASK_STATUS_STOPPING
      ) {
        t = tasksUpdateTask({
          id: existing.id,
          groupId,
          name: taskName,
          moduleId: MODULE_GOOGLE,
          config: cfg,
        }) as unknown as StoredTaskRecord;
      }
    }
    if (!t) {
      t = tasksCreateTask({
        groupId,
        name: taskName,
        moduleId: MODULE_GOOGLE,
        config: cfg,
      }) as unknown as StoredTaskRecord;
    }

    const started = am.tasks.startTask({ id: t.id, options: { runCount: 1, concurrency: 1 } }) as StoredTaskRecord;
    const sessionId = latestTaskSessionID(started.id);
    doc = mutateFamilyGroupDoc(doc.id, (cur) => {
      cur.lastTaskId = started.id;
      cur.lastSessionId = sessionId;
      for (const m of cur.members) {
        if (m.isManager || m.email.toLowerCase() === mgrEmail) {
          m.lastTaskId = started.id;
          m.lastSessionId = sessionId;
        }
      }
    });
    recordOperationLog(
      'family-groups/dissolve',
      mgrEmail,
      '已启动解散家庭组任务（将执行 Google 二次验证）',
      'ok',
      started.id,
      sessionId,
    );
    return {
      task: started,
      taskId: started.id,
      sessionId,
      groupId,
      group: presentFamilyGroup(doc),
    };
  } finally {
    release();
  }
}

export function handleFamilyGroupQueueTask(payload: unknown): Record<string, unknown> {
  const req = parsePayload<FamilyQueueTaskRequest>(payload);
  let doc = loadFamilyGroupDoc(req.groupId ?? '');
  const groupId = ensureWorkbenchGroup();

  const op = String(req.operation ?? '').trim().toLowerCase() || 'full';
  const targetEmail = (String(req.targetEmail ?? '').trim() || doc.managerEmail).trim().toLowerCase();
  let proxyMode = String(req.proxyMode ?? '').trim();
  let proxyLine = String(req.proxyLine ?? '').trim();
  if (!proxyMode && !proxyLine && targetEmail !== doc.managerEmail.trim().toLowerCase()) {
    for (const m of doc.members) {
      if (m.email.trim().toLowerCase() === targetEmail && (m.proxyLine?.trim() || m.proxyMode?.trim())) {
        proxyMode = (m.proxyMode ?? '').trim();
        proxyLine = (m.proxyLine ?? '').trim();
        break;
      }
    }
  }
  if (!proxyMode && !proxyLine) {
    proxyMode = String(doc.proxyMode ?? '').trim().toLowerCase();
    proxyLine = String(doc.proxyLine ?? '').trim();
  }
  proxyMode = proxyMode.trim().toLowerCase();
  if (!proxyMode && proxyLine) proxyMode = 'manual';
  if (proxyMode !== 'manual') proxyLine = '';
  checkWorkbenchProxySelection(proxyMode, proxyLine);
  const cardLine = String(req.cardLine ?? '').trim() || (doc.cardLine ?? '');
  const isManagerTarget = targetEmail === doc.managerEmail.trim().toLowerCase();

  let cfg: Record<string, unknown>;
  let taskName: string;
  let execRange = '';
  const proxyCfg = resolveWorkbenchProxyConfig(proxyMode, proxyLine, '', '', '');

  if (op === 'check_antigravity') {
    taskName = `检查反重力 · ${targetEmail}`;
    cfg = taskConfigWithSections({
      workflow: WORKFLOW_PROTOCOL_LOGIN,
      module: { [MODULE_SETTING_CHECK_ANTIGRAVITY_ENABLED]: true },
      account: { source: 'manual', manualAccounts: [targetEmail] },
      proxy: proxyCfg,
    });
  } else if (op === 'login_refresh') {
    taskName = isManagerTarget ? `家庭母号登录刷新 · ${targetEmail}` : `账号登录刷新 · ${targetEmail}`;
    cfg = taskConfigWithSections({
      workflow: WORKFLOW_PROTOCOL_LOGIN,
      module: { [MODULE_SETTING_CHECK_FAMILY_ENABLED]: true },
      account: { source: 'manual', manualAccounts: [targetEmail] },
      proxy: proxyCfg,
    });
  } else {
    if (op === 'manager' || op === 'create' || op === 'invite') execRange = FAMILY_EXECUTION_RANGE_MANAGER;
    else if (op === 'member' || op === 'accept') execRange = FAMILY_EXECUTION_RANGE_MEMBER;
    else if (op === 'remove') execRange = FAMILY_EXECUTION_RANGE_REMOVE;
    else if (op === 'delete' || op === 'dissolve') execRange = FAMILY_EXECUTION_RANGE_DELETE;
    else if (op === 'full') execRange = 'full';
    else execRange = String(req.executionRange ?? '').trim() || 'full';

    const seen = new Set<string>();
    const memberEmails: string[] = [];
    for (const em of req.memberEmails ?? []) {
      appendUniqueEmail(memberEmails, seen, parseOrResolveAccountLine(em, true).email);
    }
    if (String(req.memberEmail ?? '').trim()) {
      appendUniqueEmail(memberEmails, seen, parseOrResolveAccountLine(req.memberEmail ?? '', true).email);
    }
    for (const line of splitNonEmptyLines(req.membersText)) {
      appendUniqueEmail(memberEmails, seen, parseOrResolveAccountLine(line, true).email);
    }
    if (memberEmails.length === 0 && targetEmail && targetEmail !== doc.managerEmail.toLowerCase()) {
      appendUniqueEmail(memberEmails, seen, targetEmail);
    }
    if (execRange === FAMILY_EXECUTION_RANGE_REMOVE && memberEmails.length === 0) {
      throw workbenchActionError('INVALID_ARGUMENT', '移除/撤回成员时必须指定目标成员邮箱');
    }
    if (op === 'invite' && memberEmails.length === 0) {
      throw workbenchActionError('INVALID_ARGUMENT', '发送家庭邀请时必须指定目标成员邮箱');
    }
    if (memberEmails.length === 0 && op !== 'create' && execRange !== FAMILY_EXECUTION_RANGE_DELETE) {
      for (const m of doc.members) {
        if (m.email && !m.isManager && m.email.toLowerCase() !== doc.managerEmail.toLowerCase()) {
          if (normalizeMemberStatusAndKind(m.status, m.kind).status === 'staged') {
            appendUniqueEmail(memberEmails, seen, m.email);
          }
        }
      }
    }
    taskName = `家庭组执行 · ${doc.managerEmail}`;
    cfg = taskConfigWithSections({
      workflow: WORKFLOW_FAMILY_PROTOCOL,
      executionRange: execRange,
      module: {
        [MODULE_SETTING_FAMILY_MEMBER_ACCOUNTS]: memberEmails,
        [MODULE_SETTING_FAMILY_JOIN_FAILURE_MODE]: String(req.failureMode ?? '').trim(),
        [MODULE_SETTING_FAMILY_PAYMENT_CARD]: cardLine,
      },
      account: { source: 'manual', manualAccounts: [doc.managerEmail] },
      proxy: proxyCfg,
    });
  }

  let reuseTaskId = doc.lastTaskId ?? '';
  if (!isManagerTarget && (op === 'check_antigravity' || op === 'login_refresh')) {
    reuseTaskId = '';
    for (const m of doc.members) {
      if (targetEmail && m.email.toLowerCase() === targetEmail) {
        reuseTaskId = m.lastTaskId ?? '';
        break;
      }
    }
  }

  let t: StoredTaskRecord | null = null;
  if (reuseTaskId) {
    const existing = runSafeTasksGet(reuseTaskId);
    if (
      existing &&
      existing.groupId === groupId &&
      existing.moduleId === MODULE_GOOGLE &&
      taskRuntimeConfig(existing.config).workflow === taskRuntimeConfig(cfg).workflow &&
      existing.status !== TASK_STATUS_RUNNING &&
      existing.status !== TASK_STATUS_STOPPING
    ) {
      t = tasksUpdateTask({
        id: existing.id,
        groupId,
        name: taskName,
        moduleId: MODULE_GOOGLE,
        config: cfg,
      }) as unknown as StoredTaskRecord;
    }
  }
  if (!t) {
    t = tasksCreateTask({
      groupId,
      name: taskName,
      moduleId: MODULE_GOOGLE,
      config: cfg,
    }) as unknown as StoredTaskRecord;
  }

  const started = am.tasks.startTask({ id: t.id, options: { runCount: 1, concurrency: 1 } }) as StoredTaskRecord;
  const sessionId = latestTaskSessionID(started.id);
  doc = mutateFamilyGroupDoc(doc.id, (cur) => {
    if (isManagerTarget || (op !== 'check_antigravity' && op !== 'login_refresh' && execRange !== FAMILY_EXECUTION_RANGE_MEMBER)) {
      cur.lastTaskId = started.id;
      cur.lastSessionId = sessionId;
    }
    for (const m of cur.members) {
      if (targetEmail && m.email.toLowerCase() === targetEmail) {
        m.lastTaskId = started.id;
        m.lastSessionId = sessionId;
      }
    }
  });
  recordOperationLog('family-groups/queue-task', targetEmail || doc.managerEmail, `转任务执行(${op})`, 'ok', started.id, sessionId);
  return {
    task: started,
    taskId: started.id,
    sessionId,
    groupId,
    group: presentFamilyGroup(doc),
  };
}
