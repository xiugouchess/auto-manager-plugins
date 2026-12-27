import {
  accountWebSessionKey,
  findGoogleByEmail,
  openProtocolClient,
  runtimeClaimRunIndex,
  runtimeNow,
  runtimeStateGet,
  setAccountPluginData,
  webSessionLoad,
} from '@am/compat';
import {
  preflightGoogleBatchLines,
  type BatchAccountItem,
} from '../config/batch_preflight.ts';
import {
  familyExecutionRange,
  familyMemberAccountsFromModuleConfig,
  type ManualAddAccount,
} from '../config/manual_add_account.ts';
import {
  ACCOUNT_FAMILY_ROLE_MANAGER,
  ACCOUNT_FAMILY_ROLE_MEMBER,
  ACCOUNT_FIELD_FAMILY_ROLE,
  GEMINI_EXECUTION_RANGE_INSTALL,
  TASK_TYPE_GOOGLE,
} from '../contract.ts';
import {
  appendLog,
  buildProtocolConfig,
  computeNextGoogleFamilyPluginValues,
  errorMessage,
  firstNonEmptyString,
  getAccountBinding,
  getProxyBinding,
  googleAccountRef,
  googleFamilyInviteBlockReason,
  restoreRuntimeResourceState,
  setAccountBinding,
  setStateJSON,
  setStateString,
  STATE_DB_PASSWORD,
  STATE_DB_PHONE_CODE_URL,
  STATE_DB_PHONE_NUMBER,
  STATE_DB_RECOVERY_EMAIL,
  STATE_DB_TWO_FACTOR_SECRET,
  STATE_MANUAL_ADD_EXISTING,
  STATE_MANUAL_ADD_MODE,
  STATE_PHONE_CODE_URL,
  STATE_PHONE_NUMBER,
  STATE_RECOVERY_EMAIL,
  STATE_TWO_FACTOR_SECRET,
  stateValue,
  TASK_TYPE_GOOGLE as _,
  taskModuleConfig,
  type AccountPoolBinding,
  type GoogleAccountRecord,
  type RuntimeTask,
} from '../runtime.ts';
import { protocolPreflightFamilyMemberInvite } from './protocol_family_overview.ts';

void GEMINI_EXECUTION_RANGE_INSTALL;
void _;

export const STATE_FAMILY_RUN_PLAN = 'google_family_run_plan';
const FAMILY_MEMBER_QUEUE_RUN_INDEX_KEY = 'google_family_member_queue';

export const MANAGER_ACCOUNT_STATE_KEYS = [
  STATE_RECOVERY_EMAIL,
  STATE_TWO_FACTOR_SECRET,
  STATE_PHONE_NUMBER,
  STATE_PHONE_CODE_URL,
  STATE_MANUAL_ADD_MODE,
  STATE_MANUAL_ADD_EXISTING,
  STATE_DB_PASSWORD,
  STATE_DB_TWO_FACTOR_SECRET,
  STATE_DB_RECOVERY_EMAIL,
  STATE_DB_PHONE_NUMBER,
  STATE_DB_PHONE_CODE_URL,
] as const;

export function snapshotManagerAccountState(): Record<string, string> {
  const snap: Record<string, string> = {};
  for (const key of MANAGER_ACCOUNT_STATE_KEYS) {
    const val = stateValue(key);
    if (val) snap[key] = val;
  }
  return snap;
}

export interface GoogleFamilyMemberCandidate {
  inputIndex: number;
  email: string;
  password: string;
  recoveryEmail: string;
  twoFactorSecret: string;
  phoneNumber: string;
  phoneCodeUrl: string;
  fromInline: boolean;
  existing: boolean;
  existingAccount?: GoogleAccountRecord;
}

export interface GoogleFamilyRunPlan {
  managerEmail: string;
  managerPlayRegion: string;
  managerBinding: {
    pool: string;
    account: Record<string, unknown>;
    accountRef?: { pool: string; id: string };
  };
  managerRuntimeState: Record<string, string>;
  targetMembers: number;
  invited: GoogleFamilyMemberCandidate[];
}

export function familyRoleDisplayLabel(role: string): string {
  switch (String(role ?? '').trim()) {
    case ACCOUNT_FAMILY_ROLE_MANAGER:
      return '管理员';
    case ACCOUNT_FAMILY_ROLE_MEMBER:
      return '成员';
    default:
      return '未加入';
  }
}

export function preflightGoogleFamilyMemberAccountForInvite(
  acct: GoogleAccountRecord,
  nowMs = runtimeNow().unixMs,
): { reason: string; blocked: boolean } {
  const localBlock = googleFamilyInviteBlockReason(acct.pluginData, nowMs);
  if (localBlock.blocked) {
    return localBlock;
  }
  const ref = googleAccountRef(acct);
  if (!ref.id) {
    return { reason: '', blocked: false };
  }
  const email = String(acct.email ?? '').trim().toLowerCase();
  const sessionKey = accountWebSessionKey(ref.pool, ref.id);
  let loaded;
  try {
    loaded = webSessionLoad(sessionKey);
  } catch {
    return { reason: '', blocked: false };
  }
  const cookies = (loaded.snapshot as { cookies?: Record<string, unknown[]> } | undefined)?.cookies;
  const hasCookies = Boolean(
    loaded.found &&
      cookies &&
      Object.values(cookies).some((list) => Array.isArray(list) && list.length > 0),
  );
  if (!hasCookies || !loaded.snapshot) {
    return { reason: '', blocked: false };
  }

  let client;
  try {
    client = openProtocolClient(buildProtocolConfig(getProxyBinding(), loaded.snapshot));
  } catch (err) {
    appendLog('warn', `子号 ${email} 协议预检初始化失败（${errorMessage(err)}），按既有流程继续。`);
    return { reason: '', blocked: false };
  }

  try {
    const pf = protocolPreflightFamilyMemberInvite(client, email);
    if (!pf.eligible) {
      if (pf.role === ACCOUNT_FAMILY_ROLE_MANAGER || pf.role === ACCOUNT_FAMILY_ROLE_MEMBER) {
        const prev = { ...(acct.pluginData?.[TASK_TYPE_GOOGLE] ?? {}) };
        const updates = computeNextGoogleFamilyPluginValues(
          prev,
          { role: pf.role, familyGroup: pf.familyGroup },
          nowMs,
        );
        try {
          setAccountPluginData(ref, TASK_TYPE_GOOGLE, updates);
        } catch {
          // ignore
        }
      }
      return { reason: pf.blockReason ?? '协议预检拒绝邀请', blocked: true };
    }
    appendLog('info', `子号 ${email} 协议预检通过：当前未入组且无家庭冷却期。`);
    return { reason: '', blocked: false };
  } catch (err) {
    appendLog('warn', `子号 ${email} 协议预检跳过（${errorMessage(err)}），按既有流程继续。`);
    return { reason: '', blocked: false };
  } finally {
    try {
      client.close();
    } catch {
      // ignore
    }
  }
}

export function filterGoogleFamilyInviteBlockedEmails(emails: string[]): {
  allowed: string[];
  rejected: Record<string, string>;
} {
  const rejected: Record<string, string> = {};
  if (emails.length === 0) return { allowed: [], rejected };
  const nowMs = runtimeNow().unixMs;
  const allowed: string[] = [];
  for (const email of emails) {
    const norm = String(email ?? '').trim().toLowerCase();
    if (!norm) continue;
    try {
      const res = findGoogleByEmail(norm);
      if (res.found && res.account) {
        const check = preflightGoogleFamilyMemberAccountForInvite(res.account as GoogleAccountRecord, nowMs);
        if (check.blocked) {
          rejected[norm] = check.reason;
          appendLog('warn', `拒绝邀请子号 ${norm}：${check.reason}。`);
          continue;
        }
      }
    } catch {
      // allow if account lookup unavailable
    }
    allowed.push(norm);
  }
  return { allowed, rejected };
}

interface GoogleFamilyRunPlanInvitedProjection {
  inputIndex: number;
  email: string;
  accountId?: string;
}

interface GoogleFamilyRunPlanProjection {
  managerEmail: string;
  managerPlayRegion: string;
  targetMembers: number;
  invited: GoogleFamilyRunPlanInvitedProjection[];
}

function loadValidFamilyMemberItems(task: RuntimeTask, logPreflight: boolean): BatchAccountItem[] {
  const rawLines = familyMemberAccountsFromModuleConfig(taskModuleConfig(task));
  if (rawLines.length === 0) {
    return [];
  }
  const preflight = preflightGoogleBatchLines(rawLines);
  if (logPreflight) {
    const rejectedList = preflight.rejected ?? [];
    for (const rejected of rejectedList) {
      appendLog('warn', `家庭组建子号列表跳过第 ${rejected.line} 行: ${rejected.reason}`);
    }
    appendLog(
      'info',
      `家庭组建子号队列已就绪：有效 ${preflight.valid.length} 个，跳过无效 ${rejectedList.length} 行。`,
    );
  }
  return preflight.valid;
}

function buildFamilyMemberCandidate(
  item: BatchAccountItem,
  inputIndex: number,
  email: string,
  existingAccount: GoogleAccountRecord | undefined,
  requirePoolExisting: boolean,
): GoogleFamilyMemberCandidate | null {
  const foundExisting = Boolean(existingAccount);
  const candidate: GoogleFamilyMemberCandidate = {
    inputIndex,
    email,
    password: '',
    recoveryEmail: '',
    twoFactorSecret: '',
    phoneNumber: '',
    phoneCodeUrl: '',
    fromInline: false,
    existing: foundExisting,
    existingAccount,
  };
  if (String(item.mode ?? '').trim().toLowerCase() === 'inline') {
    const inline = (item.payload ?? {}) as ManualAddAccount;
    if (!inline || typeof inline !== 'object' || !inline.email) {
      throw new Error(`家庭组建子号凭据结构无效: ${email}`);
    }
    candidate.fromInline = true;
    candidate.password = firstNonEmptyString(inline.password, existingAccount?.password);
    candidate.recoveryEmail = firstNonEmptyString(inline.recoveryEmail, existingAccount?.recoveryEmail);
    candidate.twoFactorSecret = firstNonEmptyString(inline.twoFactorSecret, existingAccount?.twoFactorSecret);
    candidate.phoneNumber = firstNonEmptyString(inline.phoneNumber, existingAccount?.phoneNumber);
    candidate.phoneCodeUrl = firstNonEmptyString(inline.phoneCodeURL, existingAccount?.phoneCodeUrl);
  } else {
    if (!foundExisting || !existingAccount) {
      if (requirePoolExisting) {
        throw new Error(`家庭组建子号账号池记录缺失: ${email}`);
      }
      appendLog('warn', `跳过子号 ${email}：未在 Google 账号池中找到。`);
      return null;
    }
    candidate.password = String(existingAccount.password ?? '').trim();
    candidate.recoveryEmail = String(existingAccount.recoveryEmail ?? '').trim();
    candidate.twoFactorSecret = String(existingAccount.twoFactorSecret ?? '').trim();
    candidate.phoneNumber = String(existingAccount.phoneNumber ?? '').trim();
    candidate.phoneCodeUrl = String(existingAccount.phoneCodeUrl ?? '').trim();
  }
  return candidate;
}

class GoogleFamilyMemberQueue {
  private readonly task: RuntimeTask;
  private initialized = false;
  private items: BatchAccountItem[] = [];

  constructor(task: RuntimeTask) {
    this.task = task;
  }

  private ensureInitialized(): void {
    if (this.initialized) return;
    this.items = loadValidFamilyMemberItems(this.task, true);
    this.initialized = true;
  }

  claimNext(
    excludeEmail: string,
  ): { candidate: GoogleFamilyMemberCandidate | null; hasNext: boolean } {
    this.ensureInitialized();
    if (this.items.length === 0) {
      return { candidate: null, hasNext: false };
    }
    const excludeLower = String(excludeEmail ?? '').trim().toLowerCase();

    while (true) {
      const inputIndex = runtimeClaimRunIndex(FAMILY_MEMBER_QUEUE_RUN_INDEX_KEY, this.items.length);
      if (inputIndex < 0 || inputIndex >= this.items.length) {
        return { candidate: null, hasNext: false };
      }
      const item = this.items[inputIndex];
      const email = String(item.email ?? '').trim().toLowerCase();
      if (!email || email === excludeLower) continue;

      let existingAccount: GoogleAccountRecord | undefined;
      let foundExisting = false;
      try {
        const res = findGoogleByEmail(email);
        if (res.found && res.account) {
          existingAccount = res.account as GoogleAccountRecord;
          foundExisting = true;
        }
      } catch (err) {
        throw new Error(`查询子号账号池信息失败（${email}）: ${errorMessage(err)}`);
      }

      if (foundExisting && existingAccount) {
        if (familyExecutionRange((this.task.config ?? {}) as any) !== 'member') {
          const check = preflightGoogleFamilyMemberAccountForInvite(existingAccount, runtimeNow().unixMs);
          if (check.blocked) {
            appendLog('warn', `跳过子号 ${email}：${check.reason}，顺延补位。`);
            continue;
          }
        } else {
          const role = String(existingAccount.pluginData?.[TASK_TYPE_GOOGLE]?.[ACCOUNT_FIELD_FAMILY_ROLE] ?? '').trim();
          if (role === ACCOUNT_FAMILY_ROLE_MANAGER || role === ACCOUNT_FAMILY_ROLE_MEMBER) {
            appendLog(
              'info',
              `跳过子号 ${email}：账号池已记录家庭身份（${familyRoleDisplayLabel(role)}），顺延补位。`,
            );
            continue;
          }
        }
      }

      const candidate = buildFamilyMemberCandidate(item, inputIndex, email, existingAccount, false);
      if (!candidate) continue;
      return { candidate, hasNext: true };
    }
  }

  hasRemaining(): boolean {
    this.ensureInitialized();
    if (this.items.length === 0) {
      return false;
    }
    const nextIdx = runtimeClaimRunIndex(FAMILY_MEMBER_QUEUE_RUN_INDEX_KEY, this.items.length, true);
    return nextIdx >= 0 && nextIdx < this.items.length;
  }
}

export function createFamilyMemberQueue(task: RuntimeTask): GoogleFamilyMemberQueue {
  return new GoogleFamilyMemberQueue(task);
}

export function setFamilyRunPlan(_task: RuntimeTask, plan: GoogleFamilyRunPlan): void {
  const managerEmail = String(plan.managerEmail ?? '').trim().toLowerCase();
  if (!managerEmail) {
    throw new Error('家庭组建执行计划缺少母号邮箱');
  }
  const managerPlayRegion = String(plan.managerPlayRegion ?? '').trim();
  const targetMembers = Number(plan.targetMembers ?? 0);
  if (!Number.isInteger(targetMembers) || targetMembers < 0) {
    throw new Error('家庭组建执行计划目标成员数无效');
  }
  const invitedList = Array.isArray(plan.invited) ? plan.invited : [];
  if (invitedList.length === 0 && targetMembers !== 0) {
    throw new Error('家庭组建执行计划空列表目标成员数无效');
  }
  if (invitedList.length > 0 && targetMembers <= 0) {
    throw new Error('家庭组建执行计划目标成员数必须大于 0');
  }

  const invitedProjection: GoogleFamilyRunPlanInvitedProjection[] = invitedList.map((cand) => {
    const inputIndex = Number(cand.inputIndex);
    if (!Number.isInteger(inputIndex) || inputIndex < 0) {
      throw new Error('家庭组建执行计划候选下标无效');
    }
    const email = String(cand.email ?? '').trim().toLowerCase();
    if (!email) {
      throw new Error('家庭组建执行计划候选邮箱为空');
    }
    const accountId = cand.existing && cand.existingAccount ? googleAccountRef(cand.existingAccount).id : '';
    return accountId ? { inputIndex, email, accountId } : { inputIndex, email };
  });

  if (plan.managerBinding && plan.managerBinding.account) {
    setAccountBinding(plan.managerBinding as AccountPoolBinding);
  }
  const managerStateToRestore: Record<string, string> = {};
  for (const key of MANAGER_ACCOUNT_STATE_KEYS) {
    const val = String(plan.managerRuntimeState?.[key] ?? '').trim();
    if (val) managerStateToRestore[key] = val;
  }
  if (Object.keys(managerStateToRestore).length > 0) {
    restoreRuntimeResourceState(managerStateToRestore);
  }

  const projection: GoogleFamilyRunPlanProjection = {
    managerEmail,
    managerPlayRegion,
    targetMembers,
    invited: invitedProjection,
  };
  setStateJSON(STATE_FAMILY_RUN_PLAN, projection);
}

export function takeFamilyRunPlan(task: RuntimeTask): GoogleFamilyRunPlan | null {
  const raw = runtimeStateGet(STATE_FAMILY_RUN_PLAN);
  if (!raw.exists || !String(raw.value ?? '').trim()) {
    return null;
  }
  setStateString(STATE_FAMILY_RUN_PLAN, '');

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.value);
  } catch {
    throw new Error('家庭组建执行计划损坏：JSON 解析失败');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('家庭组建执行计划损坏：结构无效');
  }

  const record = parsed as Partial<GoogleFamilyRunPlanProjection>;
  const managerEmail = String(record.managerEmail ?? '').trim().toLowerCase();
  if (!managerEmail) {
    throw new Error('家庭组建执行计划损坏：缺少母号标识');
  }
  const managerPlayRegion = String(record.managerPlayRegion ?? '').trim();
  const targetMembers = record.targetMembers;
  if (typeof targetMembers !== 'number' || !Number.isInteger(targetMembers) || targetMembers < 0) {
    throw new Error('家庭组建执行计划损坏：目标成员数无效');
  }
  if (!Array.isArray(record.invited)) {
    throw new Error('家庭组建执行计划损坏：邀请列表无效');
  }
  if (record.invited.length === 0 && targetMembers !== 0) {
    throw new Error('家庭组建执行计划损坏：空计划目标成员数不一致');
  }
  if (record.invited.length > 0 && targetMembers <= 0) {
    throw new Error('家庭组建执行计划损坏：目标成员数必须大于 0');
  }

  const binding = getAccountBinding();
  const bindingEmail = String(binding?.account?.email ?? '').trim().toLowerCase();
  if (!binding || !binding.account || bindingEmail !== managerEmail) {
    throw new Error('家庭组建执行计划母号身份缺失或不匹配');
  }
  const managerRuntimeState = snapshotManagerAccountState();

  setAccountBinding(null);
  for (const key of Object.keys(managerRuntimeState)) {
    setStateString(key, '');
  }

  if (record.invited.length === 0) {
    return {
      managerEmail,
      managerPlayRegion,
      managerBinding: binding as unknown as GoogleFamilyRunPlan['managerBinding'],
      managerRuntimeState,
      targetMembers: 0,
      invited: [],
    };
  }

  const validItems = loadValidFamilyMemberItems(task, false);
  const restoredInvited: GoogleFamilyMemberCandidate[] = [];
  for (const entry of record.invited) {
    if (!entry || typeof entry !== 'object') {
      throw new Error('家庭组建执行计划损坏：候选项结构无效');
    }
    const inputIndex = entry.inputIndex;
    if (
      typeof inputIndex !== 'number' ||
      !Number.isInteger(inputIndex) ||
      inputIndex < 0 ||
      inputIndex >= validItems.length
    ) {
      throw new Error('家庭组建执行计划候选下标越界或输入列表已变更');
    }
    const expectedEmail = String(entry.email ?? '').trim().toLowerCase();
    if (!expectedEmail) {
      throw new Error('家庭组建执行计划候选标识为空');
    }
    const item = validItems[inputIndex];
    const actualEmail = String(item.email ?? '').trim().toLowerCase();
    if (actualEmail !== expectedEmail) {
      throw new Error(`家庭组建执行计划候选索引与标识不一致（下标 ${inputIndex}）`);
    }

    const expectedAccountId = typeof entry.accountId === 'string' ? entry.accountId.trim() : '';
    const isInline = String(item.mode ?? '').trim().toLowerCase() === 'inline';
    let existingAccount: GoogleAccountRecord | undefined;
    if (expectedAccountId) {
      let res;
      try {
        res = findGoogleByEmail(expectedEmail);
      } catch (err) {
        throw new Error(`查询子号账号池信息失败（${expectedEmail}）: ${errorMessage(err)}`);
      }
      if (!res.found || !res.account) {
        throw new Error(`家庭组建执行计划子号账号池记录缺失: ${expectedEmail}`);
      }
      const acct = res.account as GoogleAccountRecord;
      if (googleAccountRef(acct).id !== expectedAccountId) {
        throw new Error(`家庭组建执行计划子号账号ID不匹配: ${expectedEmail}`);
      }
      existingAccount = acct;
    } else if (!isInline) {
      throw new Error(`家庭组建执行计划子号缺少稳定账号ID: ${expectedEmail}`);
    }

    const candidate = buildFamilyMemberCandidate(item, inputIndex, expectedEmail, existingAccount, true);
    if (!candidate) {
      throw new Error(`家庭组建执行计划子号复原失败: ${expectedEmail}`);
    }
    restoredInvited.push(candidate);
  }

  return {
    managerEmail,
    managerPlayRegion,
    managerBinding: binding as unknown as GoogleFamilyRunPlan['managerBinding'],
    managerRuntimeState,
    targetMembers,
    invited: restoredInvited,
  };
}

export function clearFamilyRunPlan(_task: RuntimeTask): void {
  setStateString(STATE_FAMILY_RUN_PLAN, '');
}
