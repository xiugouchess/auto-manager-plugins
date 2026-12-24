import { importAccounts, listAccounts, updateAccount, deleteAccount } from '../platform_client.ts';
import type { NodeOutcome } from '@am/sdk';
import {
  type MailMessage,
  type TaskConfig,
  mailListMessages,
  runtimeSetRunAccount,
} from '@am/compat';
import {
  ACCOUNT_AUTHORIZATION_FAILED,
  ACCOUNT_DEACTIVATION_CHECK_BANNED,
  ACCOUNT_DEACTIVATION_CHECK_FAILED,
  ACCOUNT_DEACTIVATION_CHECK_NORMAL,
  ACCOUNT_FIELD_AUTHORIZATION_STATUS,
  ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS,
  ACCOUNT_FIELD_FREE_REFRESH_DAYS,
  ACCOUNT_FIELD_PHONE_BINDING_STATUS,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_REGISTRATION_BANNED,
  MODULE_OPENAI,
  OPENAI_FILTER_MODE_EXCLUDE,
  OPENAI_FILTER_MODE_INCLUDE,
  OPENAI_SIGNAL_NO_DEACTIVATED_CHECK_ACCOUNT,
  TASK_TYPE_OPENAI,
  WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK,
} from '../contract.ts';
import {
  type Account,
  OpenAIRuntimeSession,
  executeComplete,
  normalizeStringList,
  outcomeFailed,
  authPlatformConfigForTask,
  setAccountPluginData,
} from '../runtime.ts';

export const ACCESS_DEACTIVATED_SUBJECT = 'OpenAI - Access Deactivated';
export const STATE_DEACTIVATED_CHECK_PROCESSED = 'openai.deactivated_check.processed_account_refs';
export const DEACTIVATED_NOTICE_SCAN_LIMIT = 50;

const ALL_LOCAL_POOLS = ['outlook', 'outlook_alias', 'qq', 'qq_alias', 'google', 'cloudflare', 'icloud'];

function accountRefKey(pool: string, id: string): string {
  const p = pool.trim().toLowerCase();
  const i = id.trim();
  return p && i ? `${p}/${i}` : '';
}

function processedAccountRefSet(rt: OpenAIRuntimeSession): Set<string> {
  const raw = rt.getStateValue(STATE_DEACTIVATED_CHECK_PROCESSED);
  const set = new Set<string>();
  for (const item of raw.split(/[,\n\r\t]+/)) {
    const trimmed = item.trim();
    if (trimmed) set.add(trimmed);
  }
  return set;
}

function markDeactivatedCheckAccountProcessed(rt: OpenAIRuntimeSession, pool: string, id: string): void {
  const key = accountRefKey(pool, id);
  if (!key) return;
  const processed = processedAccountRefSet(rt);
  if (processed.has(key)) return;
  const raw = rt.getStateValue(STATE_DEACTIVATED_CHECK_PROCESSED).trim();
  rt.setStateValue(STATE_DEACTIVATED_CHECK_PROCESSED, raw ? `${raw},${key}` : key);
}

function buildPluginDataFiltersForTask(task: TaskConfig): Array<Record<string, unknown>> {
  const m = (task.module ?? {}) as Record<string, unknown>;
  const filters: Array<Record<string, unknown>> = [];
  const mapping: Array<[string, string]> = [
    ['registrationStatusFilters', ACCOUNT_FIELD_REGISTRATION_STATUS],
    ['authorizationStatusFilters', ACCOUNT_FIELD_AUTHORIZATION_STATUS],
    ['phoneBindingStatusFilters', ACCOUNT_FIELD_PHONE_BINDING_STATUS],
    ['freeRefreshDaysFilters', ACCOUNT_FIELD_FREE_REFRESH_DAYS],
    ['deactivationCheckStatusFilters', ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS],
  ];
  for (const [settingKey, fieldKey] of mapping) {
    const vals = normalizeStringList(m[settingKey]);
    if (vals.length > 0) {
      filters.push({
        pluginId: TASK_TYPE_OPENAI,
        key: fieldKey,
        operator: 'eq',
        values: vals,
      });
    }
  }
  return filters;
}

function filterModeFromTask(task: TaskConfig): string {
  const mode = String(task.module?.statusFilterMode ?? '').trim().toLowerCase();
  return mode === OPENAI_FILTER_MODE_EXCLUDE ? OPENAI_FILTER_MODE_EXCLUDE : OPENAI_FILTER_MODE_INCLUDE;
}

function listDeactivatedAccounts(req: Record<string, unknown>): Account[] {
  const raw = am.accountPool.listAccounts({ request: req }) as { accounts?: Account[] } | Account[];
  return Array.isArray(raw) ? raw : raw.accounts ?? [];
}

function uncheckedDeactivatedCheckListRequest(task: TaskConfig): Record<string, unknown> {
  const acct = (task.account ?? {}) as Record<string, unknown>;
  const statusFilters = normalizeStringList(acct.statusFilters);
  const domain = String(acct.accountDomain ?? '').trim();
  return {
    pool: String(acct.source ?? '').trim(),
    accountDomain: domain,
    allowAnyAccountDomain: domain === '',
    includeUnavailableAccounts: statusFilters.length === 0,
    accountStatusFilters: statusFilters,
    accountGroupFilters: normalizeStringList(acct.groupFilters),
    filterMode: filterModeFromTask(task),
    pluginDataFilters: buildPluginDataFiltersForTask(task),
  };
}

function allDeactivatedCheckListRequest(task: TaskConfig): Record<string, unknown> {
  const acct = (task.account ?? {}) as Record<string, unknown>;
  const domain = String(acct.accountDomain ?? '').trim();
  return {
    pool: String(acct.source ?? '').trim(),
    accountDomain: domain,
    allowAnyAccountDomain: domain === '',
    includeUnavailableAccounts: true,
  };
}

export function executeSelectDeactivatedCheckAccount(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const processedRaw = rt.getStateValue(STATE_DEACTIVATED_CHECK_PROCESSED).trim();
    am.accountPool.releaseTaskAccounts({ taskId: rt.taskLeaseId() });
    rt.clearResourcesPreservingCandidates(false);
    if (processedRaw) {
      rt.setStateValue(STATE_DEACTIVATED_CHECK_PROCESSED, processedRaw);
    }

    const accounts = listDeactivatedAccounts(uncheckedDeactivatedCheckListRequest(rt.task));
    const processed = processedAccountRefSet(rt);
    let claimedAccount: Account | undefined;

    for (const acc of accounts) {
      if (!acc.pool || !acc.id) continue;
      if (processed.has(accountRefKey(acc.pool, acc.id))) continue;
      let claimRes: { claimed?: boolean; inUse?: boolean } | undefined;
      try {
        claimRes = am.accountPool.claimAccount({
          request: {
            taskType: TASK_TYPE_OPENAI,
            taskId: rt.taskLeaseId(),
            leaseScope: TASK_TYPE_OPENAI,
            accountRef: { pool: acc.pool, id: acc.id },
          },
        }) as { claimed?: boolean; inUse?: boolean } | undefined;
      } catch (claimErr) {
        const msg = (claimErr instanceof Error ? claimErr.message : String(claimErr)).toLowerCase();
        if (msg.includes('in use') || msg.includes('占用')) continue;
        throw claimErr;
      }
      if (claimRes && claimRes.inUse) continue;
      claimedAccount = acc;
      break;
    }

    if (!claimedAccount) {
      rt.appendLog('info', '没有待检测账号，准备输出检测汇总。');
      runtimeSetRunAccount({ pool: '', id: '' }, '');
      return { status: 'complete', signal: OPENAI_SIGNAL_NO_DEACTIVATED_CHECK_ACCOUNT };
    }

    rt.setAccountBinding({
      pool: claimedAccount.pool,
      total: accounts.length,
      account: claimedAccount,
    });
    runtimeSetRunAccount({ pool: claimedAccount.pool, id: claimedAccount.id }, claimedAccount.email);
    rt.appendLog('info', `账号已占用:${claimedAccount.email}。`);
    return { status: 'complete' };
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

export function messagesContainAccessDeactivatedNotice(messages: MailMessage[]): boolean {
  const target = ACCESS_DEACTIVATED_SUBJECT.toLowerCase();
  return messages.some((m) => String(m.subject ?? '').trim().toLowerCase().includes(target));
}

function checkMailboxForDeactivatedNotice(
  rt: OpenAIRuntimeSession,
  account: Account,
  mailbox: string,
  label: string,
): boolean {
  rt.appendLog('info', `获取${label}邮件，检查 OpenAI 账号禁用通知。`);
  const messages = mailListMessages({
    accountRef: { pool: account.pool, id: account.id },
    mailbox,
    limit: DEACTIVATED_NOTICE_SCAN_LIMIT,
    includeBody: false,
  }) as MailMessage[];
  return messagesContainAccessDeactivatedNotice(messages);
}

export function executeCheckAccessDeactivatedMail(rt: OpenAIRuntimeSession): NodeOutcome {
  const binding = rt.accountBinding();
  if (!binding) return outcomeFailed('账号绑定必填');
  const account: Account = {
    ...binding.account,
    email: String(binding.account.email ?? '').trim().toLowerCase(),
  };
  if (!account.email) return outcomeFailed('账号邮箱必填');
  if (!String(account.pool ?? '').trim()) return outcomeFailed('邮件检查需要账号池');

  const markFailed = (cause: unknown): NodeOutcome => {
    const msg = cause instanceof Error ? cause.message : String(cause);
    rt.appendLog('error', `账号检测失败:${msg}。`);
    try {
      setAccountPluginData(rt, {
        [ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS]: ACCOUNT_DEACTIVATION_CHECK_FAILED,
      });
    } catch (err) {
      return outcomeFailed(err instanceof Error ? err.message : String(err));
    }
    markDeactivatedCheckAccountProcessed(rt, account.pool, account.id);
    return { status: 'complete' };
  };

  let found = false;
  try {
    found = checkMailboxForDeactivatedNotice(rt, account, 'INBOX', '收件箱');
  } catch (err) {
    return markFailed(err);
  }
  if (!found) {
    rt.appendLog('info', `收件箱未发现 ${ACCESS_DEACTIVATED_SUBJECT} 邮件，继续检查垃圾箱。`);
    try {
      found = checkMailboxForDeactivatedNotice(rt, account, 'Junk', '垃圾箱');
    } catch (err) {
      return markFailed(err);
    }
  }
  if (!found) {
    rt.appendLog('info', `未发现 ${ACCESS_DEACTIVATED_SUBJECT} 邮件。`);
    try {
      setAccountPluginData(rt, {
        [ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS]: ACCOUNT_DEACTIVATION_CHECK_NORMAL,
      });
    } catch (err) {
      return outcomeFailed(err instanceof Error ? err.message : String(err));
    }
    markDeactivatedCheckAccountProcessed(rt, account.pool, account.id);
    return { status: 'complete' };
  }

  rt.appendLog('warn', '发现 OpenAI 账号禁用通知，标记账号为封禁。');
  try {
    setAccountPluginData(rt, {
      [ACCOUNT_FIELD_REGISTRATION_STATUS]: ACCOUNT_REGISTRATION_BANNED,
      [ACCOUNT_FIELD_AUTHORIZATION_STATUS]: ACCOUNT_AUTHORIZATION_FAILED,
      [ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS]: ACCOUNT_DEACTIVATION_CHECK_BANNED,
    });
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
  markDeactivatedCheckAccountProcessed(rt, account.pool, account.id);
  return { status: 'complete' };
}

export function deactivatedCheckSummaryMessage(accounts: Account[]): string {
  let normal = 0;
  let banned = 0;
  let failed = 0;
  for (const acc of accounts) {
    const status = String(acc.pluginData?.[TASK_TYPE_OPENAI]?.[ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS] ?? '').trim();
    if (status === ACCOUNT_DEACTIVATION_CHECK_NORMAL) normal += 1;
    else if (status === ACCOUNT_DEACTIVATION_CHECK_BANNED) banned += 1;
    else if (status === ACCOUNT_DEACTIVATION_CHECK_FAILED) failed += 1;
  }
  return `检测结果：正常:${normal} 封禁:${banned} 检测失败:${failed}`;
}

export function executeDeactivatedCheckComplete(rt: OpenAIRuntimeSession): NodeOutcome {
  let summary = '';
  let summaryErr: string | undefined;
  try {
    const accounts = listDeactivatedAccounts(allDeactivatedCheckListRequest(rt.task));
    summary = deactivatedCheckSummaryMessage(accounts);
    rt.appendLog('info', summary);
  } catch (err) {
    summaryErr = err instanceof Error ? err.message : String(err);
  }

  const outcome = executeComplete(rt);
  if (summaryErr) {
    return outcome.status === 'complete' ? outcomeFailed(summaryErr) : outcome;
  }
  if (outcome.status === 'complete' && outcome.resultCode === 'success') {
    return { ...outcome, resultMessage: summary };
  }
  return outcome;
}

// --- Clean Platform Abnormal Accounts ---

export interface CleanPlatformAbnormalSummary {
  platformTotal: number;
  abnormalTotal: number;
  abnormalEmailTotal: number;
  localMatchedTotal: number;
  localBannedTotal: number;
  deletedAccountTotal: number;
}

export function platformAccountIsAbnormal(status: string): boolean {
  const s = status.trim().toLowerCase();
  return s === 'error' || s === 'unauthorized';
}

export function cleanPlatformAbnormalSummaryMessage(summary: CleanPlatformAbnormalSummary): string {
  return `平台异常账号清理完成，平台账号:${summary.platformTotal}，异常账号:${summary.abnormalTotal}，异常邮箱:${summary.abnormalEmailTotal}，本地匹配:${summary.localMatchedTotal}，本地封禁:${summary.localBannedTotal}，已清理:${summary.deletedAccountTotal}`;
}

export function executeCleanPlatformAbnormalAccounts(rt: OpenAIRuntimeSession): NodeOutcome {
  try {
    const config = authPlatformConfigForTask(rt.task);
    const listRes = listAccounts(config) as
      | { accounts?: Array<{ id?: number; email?: string; status?: string }> }
      | Array<{ id?: number; email?: string; status?: string }>;
    const platformAccounts = Array.isArray(listRes) ? listRes : listRes.accounts ?? [];

    const abnormalEmails = new Set<string>();
    const accountsByEmail = new Map<string, Array<{ id?: number; email?: string; status?: string }>>();
    let abnormalTotal = 0;

    for (const acc of platformAccounts) {
      const email = String(acc.email ?? '').trim().toLowerCase();
      if (!email) continue;
      const list = accountsByEmail.get(email) ?? [];
      list.push(acc);
      accountsByEmail.set(email, list);
      if (platformAccountIsAbnormal(String(acc.status ?? ''))) {
        abnormalEmails.add(email);
        abnormalTotal += 1;
      }
    }

    const summary: CleanPlatformAbnormalSummary = {
      platformTotal: platformAccounts.length,
      abnormalTotal,
      abnormalEmailTotal: abnormalEmails.size,
      localMatchedTotal: 0,
      localBannedTotal: 0,
      deletedAccountTotal: 0,
    };

    if (abnormalEmails.size > 0) {
      const localAccounts: Account[] = [];
      const seenKeys = new Set<string>();
      for (const pool of ALL_LOCAL_POOLS) {
        const accounts = listDeactivatedAccounts({
          pool,
          allowAnyAccountDomain: true,
          includeUnavailableAccounts: true,
        });
        for (const acc of accounts) {
          const key = accountRefKey(acc.pool, acc.id);
          if (!key || seenKeys.has(key)) continue;
          seenKeys.add(key);
          localAccounts.push(acc);
        }
      }

      const localByEmail = new Map<string, Account[]>();
      for (const acc of localAccounts) {
        const email = String(acc.email ?? '').trim().toLowerCase();
        if (!email) continue;
        const arr = localByEmail.get(email) ?? [];
        arr.push(acc);
        localByEmail.set(email, arr);
      }

      for (const email of [...abnormalEmails].sort()) {
        const localMatched = localByEmail.get(email) ?? [];
        if (localMatched.length === 0) continue;
        summary.localMatchedTotal += 1;
        const anyBanned = localMatched.some(
          (a) => String(a.pluginData?.[TASK_TYPE_OPENAI]?.[ACCOUNT_FIELD_REGISTRATION_STATUS] ?? '').trim() === ACCOUNT_REGISTRATION_BANNED,
        );
        if (!anyBanned) continue;
        summary.localBannedTotal += 1;
        for (const pAcc of accountsByEmail.get(email) ?? []) {
          const pid = Number(pAcc.id ?? 0);
          if (pid <= 0) continue;
          deleteAccount(config, pid);
          summary.deletedAccountTotal += 1;
        }
      }
    }

    const message = cleanPlatformAbnormalSummaryMessage(summary);
    rt.appendLog('info', `${message}。`);
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: message,
    };
  } catch (err) {
    return outcomeFailed(err instanceof Error ? err.message : String(err));
  }
}

export function executeCleanPlatformAbnormalComplete(): NodeOutcome {
  return {
    status: 'complete',
    resultCode: 'success',
  };
}

// --- ResetTaskState Hook ---

export function resetOpenAITaskState(request: unknown): Record<string, unknown> {
  const req = (request && typeof request === 'object' ? request : {}) as {
    task?: Record<string, unknown>;
  };
  const taskObj = req.task ?? {};
  const moduleId = String(taskObj.moduleId ?? '').trim();
  const cfg = (taskObj.config ?? {}) as Record<string, unknown>;
  const rtCfg = (cfg.runtime ?? {}) as Record<string, unknown>;
  const workflow = String(rtCfg.workflow ?? '').trim();
  if (moduleId !== MODULE_OPENAI || workflow !== WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK) {
    return {};
  }
  const modCfg = (cfg.module ?? {}) as Record<string, unknown>;
  if (normalizeStringList(modCfg.deactivationCheckStatusFilters).length > 0) {
    return {};
  }
  const task = taskObj.config ? (cfg as unknown as TaskConfig) : ({ module: modCfg, account: cfg.account } as unknown as TaskConfig);
  const acct = ((taskObj.config as Record<string, unknown> | undefined)?.account ?? cfg.account ?? {}) as Record<string, unknown>;
  const domain = String(acct.accountDomain ?? '').trim();
  const statusFilters = normalizeStringList(acct.statusFilters);
  const pluginDataFilters: Array<Record<string, unknown>> = [];
  for (const [key, field] of [
    ['registrationStatusFilters', ACCOUNT_FIELD_REGISTRATION_STATUS],
    ['authorizationStatusFilters', ACCOUNT_FIELD_AUTHORIZATION_STATUS],
    ['phoneBindingStatusFilters', ACCOUNT_FIELD_PHONE_BINDING_STATUS],
    ['freeRefreshDaysFilters', ACCOUNT_FIELD_FREE_REFRESH_DAYS],
  ] as Array<[string, string]>) {
    const vals = normalizeStringList(modCfg[key]);
    if (vals.length > 0) {
      pluginDataFilters.push({ pluginId: TASK_TYPE_OPENAI, key: field, operator: 'eq', values: vals });
    }
  }
  const accounts = listDeactivatedAccounts({
    pool: String(acct.source ?? '').trim(),
    accountDomain: domain,
    allowAnyAccountDomain: domain === '',
    accountStatusFilters: statusFilters,
    accountGroupFilters: normalizeStringList(acct.groupFilters),
    filterMode: filterModeFromTask(task),
    includeUnavailableAccounts: statusFilters.length === 0,
    pluginDataFilters,
  });

  for (const acc of accounts) {
    const cur = String(acc.pluginData?.[TASK_TYPE_OPENAI]?.[ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS] ?? '').trim();
    if (!cur) continue;
    am.accountPool.setPluginData({
      account: { pool: acc.pool, id: acc.id },
      pluginId: TASK_TYPE_OPENAI,
      values: { [ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS]: '' },
    });
  }
  return {};
}
