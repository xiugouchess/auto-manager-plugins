import {
  accountWebSessionKey,
  findGoogleByEmail,
  openProtocolClient,
  runtimeNow,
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
  getProxyBinding,
  googleAccountRef,
  googleFamilyInviteBlockReason,
  parentTaskId,
  TASK_TYPE_GOOGLE as _,
  taskExecutionId,
  taskModuleConfig,
  type GoogleAccountRecord,
  type RuntimeTask,
} from '../runtime.ts';
import { protocolPreflightFamilyMemberInvite } from './protocol_family_overview.ts';

void GEMINI_EXECUTION_RANGE_INSTALL;
void _;

export interface GoogleFamilyMemberCandidate {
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

class GoogleFamilyMemberQueue {
  private initialized = false;
  private items: BatchAccountItem[] = [];
  private cursor = 0;
  private readonly claimed = new Set<string>();

  private ensureInitialized(task: RuntimeTask): void {
    if (this.initialized) return;
    const rawLines = familyMemberAccountsFromModuleConfig(taskModuleConfig(task));
    if (rawLines.length === 0) {
      this.items = [];
      this.initialized = true;
      return;
    }
    const preflight = preflightGoogleBatchLines(rawLines);
    const rejectedList = preflight.rejected ?? [];
    for (const rejected of rejectedList) {
      appendLog('warn', `家庭组建子号列表跳过第 ${rejected.line} 行（${rejected.raw}）: ${rejected.reason}`);
    }
    this.items = preflight.valid;
    this.initialized = true;
    appendLog(
      'info',
      `家庭组建子号队列已就绪：有效 ${preflight.valid.length} 个，跳过无效 ${rejectedList.length} 行。`,
    );
  }

  claimNext(
    task: RuntimeTask,
    excludeEmail: string,
  ): { candidate: GoogleFamilyMemberCandidate | null; hasNext: boolean } {
    this.ensureInitialized(task);
    const excludeLower = String(excludeEmail ?? '').trim().toLowerCase();

    while (this.cursor < this.items.length) {
      const item = this.items[this.cursor];
      this.cursor++;

      const email = String(item.email ?? '').trim().toLowerCase();
      if (!email || email === excludeLower || this.claimed.has(email)) continue;
      this.claimed.add(email);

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
        if (familyExecutionRange((task.config ?? {}) as any) !== 'member') {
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

      const candidate: GoogleFamilyMemberCandidate = {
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
          appendLog('warn', `跳过子号 ${email}：未在 Google 账号池中找到。`);
          continue;
        }
        candidate.password = String(existingAccount.password ?? '').trim();
        candidate.recoveryEmail = String(existingAccount.recoveryEmail ?? '').trim();
        candidate.twoFactorSecret = String(existingAccount.twoFactorSecret ?? '').trim();
        candidate.phoneNumber = String(existingAccount.phoneNumber ?? '').trim();
        candidate.phoneCodeUrl = String(existingAccount.phoneCodeUrl ?? '').trim();
      }
      return { candidate, hasNext: true };
    }
    return { candidate: null, hasNext: false };
  }

  hasRemaining(): boolean {
    return this.cursor < this.items.length;
  }
}

const familyQueues = new Map<string, GoogleFamilyMemberQueue>();
const familyRunPlans = new Map<string, GoogleFamilyRunPlan>();

function familyQueueKey(task: RuntimeTask): string {
  const parentId = parentTaskId(task).trim();
  const gen = Number((task as { runGeneration?: number }).runGeneration ?? 0);
  const startedAt = Number((task as { startedAt?: number }).startedAt ?? 0);
  return `${parentId}#${gen}#${startedAt}`;
}

export function getOrCreateFamilyMemberQueue(task: RuntimeTask): GoogleFamilyMemberQueue {
  const parentId = parentTaskId(task).trim();
  const key = familyQueueKey(task);
  const prefix = `${parentId}#`;

  const existing = familyQueues.get(key);
  if (existing) return existing;

  for (const k of Array.from(familyQueues.keys())) {
    if (k.startsWith(prefix) && k !== key) {
      familyQueues.delete(k);
    }
  }
  const queue = new GoogleFamilyMemberQueue();
  familyQueues.set(key, queue);
  return queue;
}

export function setFamilyRunPlan(task: RuntimeTask, plan: GoogleFamilyRunPlan): void {
  const key = taskExecutionId(task).trim();
  if (!key) return;
  familyRunPlans.set(key, plan);
}

export function takeFamilyRunPlan(task: RuntimeTask): GoogleFamilyRunPlan | null {
  const key = taskExecutionId(task).trim();
  if (!key) return null;
  const plan = familyRunPlans.get(key) ?? null;
  familyRunPlans.delete(key);
  return plan;
}

export function clearFamilyRunPlan(task: RuntimeTask): void {
  const key = taskExecutionId(task).trim();
  if (!key) return;
  familyRunPlans.delete(key);
}

export function resetFamilyQueuesForTesting(): void {
  familyQueues.clear();
  familyRunPlans.clear();
}
