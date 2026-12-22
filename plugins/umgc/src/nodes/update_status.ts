import { outcomeComplete, type NodeOutcome } from '@am/sdk';
import {
  listAccounts,
  releaseTaskAccounts,
  saveUMGCAccount,
  type AccountRecord,
} from '@am/compat';
import {
  ACCOUNT_FIELD_APPLIED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_APPLY_STATUS,
  ACCOUNT_FIELD_APPROVED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_BIRTHDATE,
  ACCOUNT_FIELD_CITY,
  ACCOUNT_FIELD_FIRST_NAME,
  ACCOUNT_FIELD_LAST_NAME,
  ACCOUNT_FIELD_NATIONAL_ID,
  ACCOUNT_FIELD_PHONE,
  ACCOUNT_FIELD_POSTAL_CODE,
  ACCOUNT_FIELD_STATE,
  ACCOUNT_FIELD_STREET,
  ACCOUNT_FIELD_STUDENT_EMAIL,
  ACCOUNT_FIELD_STUDENT_ID,
  ACCOUNT_FIELD_STUDENT_PASSWORD,
  RUNTIME_STATE_UMGC_UPDATE_STATUS_QUEUE,
  RUNTIME_STATE_UMGC_UPDATE_STATUS_TALLY,
  SIGNAL_UPDATE_STATUS_NO_ACCOUNTS,
  TASK_TYPE_UMGC,
  UMGC_APPLY_APPROVED,
} from '../contract.ts';
import {
  type ExecuteNodeRequest,
  failedOutcome,
  logProgress,
  reportRuntimeIssue,
  runtimeLog,
  runtimeNow,
  RuntimeResourceStore,
  saveAccountPluginDataByRef,
  signalOutcome,
  successOutcome,
  taskLeaseId,
  umgcAccountPoolListRequestForTask,
} from '../runtime.ts';
import {
  extractUMGCStudentCredentials,
  getUMGCMailMessage,
  isStudentCredentialsComplete,
  listUMGCMailMessages,
  messageTimestampMs,
  type UMGCStudentCredentials,
  umgcWelcomeMailMatches,
} from './email.ts';

const UMGC_UPDATE_STATUS_SCAN_SLOT = 'umgc_update_status_scan';

export interface UMGCUpdateStatusQueueItem {
  ref: { pool: string; id: string };
  email: string;
  profile?: Record<string, string>;
}

export interface UMGCUpdateStatusQueue {
  accounts: UMGCUpdateStatusQueueItem[];
}

export interface UMGCUpdateStatusTally {
  total: number;
  approved: number;
  pending: number;
  failed: number;
  errored: number;
}

const UMGC_APPLICATION_PROFILE_FIELDS = [
  ACCOUNT_FIELD_FIRST_NAME,
  ACCOUNT_FIELD_LAST_NAME,
  ACCOUNT_FIELD_PHONE,
  ACCOUNT_FIELD_POSTAL_CODE,
  ACCOUNT_FIELD_STREET,
  ACCOUNT_FIELD_CITY,
  ACCOUNT_FIELD_STATE,
  ACCOUNT_FIELD_BIRTHDATE,
  ACCOUNT_FIELD_NATIONAL_ID,
  ACCOUNT_FIELD_APPLIED_AT_UNIX_MILLI,
];

export function applicationProfileValues(
  data: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!data) return undefined;
  const result: Record<string, string> = {};
  let count = 0;
  for (const key of UMGC_APPLICATION_PROFILE_FIELDS) {
    const val = String(data[key] ?? '').trim();
    if (val !== '') {
      result[key] = val;
      count++;
    }
  }
  return count > 0 ? result : undefined;
}

export function mergeStringMaps(
  base?: Record<string, string>,
  overrides?: Record<string, string>,
): Record<string, string> {
  return {
    ...(base ?? {}),
    ...(overrides ?? {}),
  };
}

export function saveUpdateStatusQueue(
  resources: RuntimeResourceStore,
  accounts: AccountRecord[],
): void {
  const items: UMGCUpdateStatusQueueItem[] = [];
  for (const acct of accounts) {
    if (!acct.pool || !acct.id) continue;
    items.push({
      ref: { pool: acct.pool, id: acct.id },
      email: acct.email,
      profile: applicationProfileValues(acct.pluginData?.[TASK_TYPE_UMGC]),
    });
  }
  resources.setStateValue(
    RUNTIME_STATE_UMGC_UPDATE_STATUS_QUEUE,
    JSON.stringify({ accounts: items }),
  );
}

export function loadUpdateStatusQueue(resources: RuntimeResourceStore): UMGCUpdateStatusQueue {
  const { value, exists } = resources.stateValue(RUNTIME_STATE_UMGC_UPDATE_STATUS_QUEUE);
  if (!exists) {
    throw new Error('UMGC 待查账号清单不存在');
  }
  try {
    return JSON.parse(value) as UMGCUpdateStatusQueue;
  } catch (err) {
    throw new Error(
      `解析 UMGC 待查账号清单失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function loadUpdateStatusTally(resources: RuntimeResourceStore): UMGCUpdateStatusTally {
  const { value, exists } = resources.stateValue(RUNTIME_STATE_UMGC_UPDATE_STATUS_TALLY);
  if (!exists) {
    return { total: 0, approved: 0, pending: 0, failed: 0, errored: 0 };
  }
  try {
    return JSON.parse(value) as UMGCUpdateStatusTally;
  } catch {
    return { total: 0, approved: 0, pending: 0, failed: 0, errored: 0 };
  }
}

export function saveUpdateStatusTally(
  resources: RuntimeResourceStore,
  tally: UMGCUpdateStatusTally,
): void {
  resources.setStateValue(RUNTIME_STATE_UMGC_UPDATE_STATUS_TALLY, JSON.stringify(tally));
}

export function updateStatusSummaryLine(resources: RuntimeResourceStore): string {
  const t = loadUpdateStatusTally(resources);
  return `UMGC 本轮扫描完成：共 ${t.total} 个账号，已通过 ${t.approved}，待开户 ${t.pending}，判失败 ${t.failed}，出错 ${t.errored}。`;
}

export function findUMGCWelcomeMail(
  accountRef: { pool: string; id: string },
): { credentials: UMGCStudentCredentials; found: boolean } {
  const messages = listUMGCMailMessages(accountRef)
    .slice()
    .sort((a, b) => messageTimestampMs(b) - messageTimestampMs(a));
  for (const message of messages) {
    if (!umgcWelcomeMailMatches(message)) continue;
    const inline = extractUMGCStudentCredentials(message);
    if (isStudentCredentialsComplete(inline)) {
      return { credentials: inline, found: true };
    }
    const fullRes = getUMGCMailMessage(accountRef, message.id, message.mailbox);
    if (!fullRes.found) continue;
    const fullCreds = extractUMGCStudentCredentials(fullRes.message);
    if (isStudentCredentialsComplete(fullCreds)) {
      return { credentials: fullCreds, found: true };
    }
  }
  return { credentials: { email: '', password: '', studentId: '' }, found: false };
}

export function persistUMGCCredentials(
  item: UMGCUpdateStatusQueueItem,
  credentials: UMGCStudentCredentials,
): void {
  const approvedAt = runtimeNow().unixMs;
  const values: Record<string, string> = {
    [ACCOUNT_FIELD_APPLY_STATUS]: UMGC_APPLY_APPROVED,
    [ACCOUNT_FIELD_STUDENT_EMAIL]: credentials.email,
    [ACCOUNT_FIELD_STUDENT_PASSWORD]: credentials.password,
    [ACCOUNT_FIELD_APPROVED_AT_UNIX_MILLI]: String(approvedAt),
  };
  const sid = credentials.studentId.trim();
  if (sid !== '') {
    values[ACCOUNT_FIELD_STUDENT_ID] = sid;
  }
  saveAccountPluginDataByRef(item.ref, values);
  const saved = saveUMGCAccount({
    email: credentials.email,
    password: credentials.password,
    applyEmail: item.email,
    studentId: credentials.studentId,
    pluginData: {
      [TASK_TYPE_UMGC]: mergeStringMaps(item.profile, values),
    },
  });
  runtimeLog('info', `UMGC 学生账号已存入账号池:${saved.email}。`);
}

export function updateStatusInitialize(req: ExecuteNodeRequest): NodeOutcome {
  const resources = RuntimeResourceStore.load();
  resources.clear();
  try {
    const listReq = umgcAccountPoolListRequestForTask(req);
    const accounts = listAccounts(listReq);
    if (accounts.length === 0) {
      runtimeLog('info', 'UMGC 没有待查开户邮件的账号，本轮无事可做。');
      resources.flush();
      return signalOutcome(SIGNAL_UPDATE_STATUS_NO_ACCOUNTS);
    }
    saveUpdateStatusQueue(resources, accounts);
    resources.flush();
    runtimeLog('info', `UMGC 待查开户邮件账号已取出 ${accounts.length} 个。`);
    return successOutcome();
  } catch (err) {
    reportRuntimeIssue(err);
    resources.flush();
    return failedOutcome(err);
  }
}

export function processWelcomeMailQueue(_req: ExecuteNodeRequest): NodeOutcome {
  const resources = RuntimeResourceStore.load();
  try {
    const queue = loadUpdateStatusQueue(resources);
    const tally: UMGCUpdateStatusTally = {
      total: queue.accounts.length,
      approved: 0,
      pending: 0,
      failed: 0,
      errored: 0,
    };
    for (let i = 0; i < queue.accounts.length; i++) {
      const item = queue.accounts[i];
      logProgress(
        UMGC_UPDATE_STATUS_SCAN_SLOT,
        `UMGC 正在查询账号(${i + 1}/${queue.accounts.length}):${item.email}。`,
      );
      try {
        const res = findUMGCWelcomeMail(item.ref);
        if (!res.found) {
          tally.pending++;
          continue;
        }
        persistUMGCCredentials(item, res.credentials);
        tally.approved++;
        runtimeLog(
          'info',
          `UMGC 申请状态已更新为已通过:${item.email}，学生邮箱:${res.credentials.email}。`,
        );
      } catch (err) {
        tally.errored++;
        runtimeLog(
          'warn',
          `UMGC 处理账号开户邮件失败:${item.email}，${err instanceof Error ? err.message : String(err)}。`,
        );
      }
    }
    saveUpdateStatusTally(resources, tally);
    resources.flush();
    return successOutcome();
  } catch (err) {
    resources.flush();
    return failedOutcome(err);
  }
}

export function updateStatusComplete(req: ExecuteNodeRequest): NodeOutcome {
  const resources = RuntimeResourceStore.load();
  runtimeLog('info', updateStatusSummaryLine(resources));
  let cleanupErr: unknown = null;
  try {
    releaseTaskAccounts(taskLeaseId(req));
  } catch (err) {
    cleanupErr = err;
  }
  resources.clear();
  resources.flush();
  if (cleanupErr) {
    return failedOutcome(cleanupErr);
  }
  return outcomeComplete(undefined, { resultCode: 'success' });
}
