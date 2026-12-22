import type { NodeOutcome, NodeRequest } from '@am/sdk';
import { mailListMessages, runtimeNow } from '@am/compat';
import {
  MAX_TOKEN_EXPIRY_DAYS,
  MAX_TOKEN_REFRESH_ADVANCE_DAYS,
  MODULE_SETTING_TOKEN_EXPIRY_DAYS,
  MODULE_SETTING_TOKEN_REFRESH_ADVANCE_DAYS,
} from './contract.ts';
import { loadOutlookAccounts, type OutlookOAuthAccountInfo } from './oauth.ts';
import { appendLog, asTaskObj, failedOutcome, previousTaskFailure, type ParsedTask } from './runtime.ts';

export interface OutlookTokenRefreshSummary extends Record<string, unknown> {
  scanned: number;
  due: number;
  refreshed: number;
  unchanged: number;
  failed: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function positiveIntegerSetting(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value <= 0) {
    throw new Error('必须是正整数');
  }
  return value;
}

export function outlookRefreshDays(config: ParsedTask['config']): {
  expiryDays: number;
  advanceDays: number;
} {
  const mod = config?.module ?? {};
  let expiryDays: number;
  try {
    expiryDays = positiveIntegerSetting(mod[MODULE_SETTING_TOKEN_EXPIRY_DAYS]);
  } catch (err) {
    throw new Error(
      `Outlook 令牌过期天数${err instanceof Error ? err.message : String(err)}`,
    );
  }

  let advanceDays: number;
  try {
    advanceDays = positiveIntegerSetting(mod[MODULE_SETTING_TOKEN_REFRESH_ADVANCE_DAYS]);
  } catch (err) {
    throw new Error(
      `Outlook 令牌触发刷新天数${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (expiryDays > MAX_TOKEN_EXPIRY_DAYS) {
    throw new Error(`Outlook 令牌过期天数不能超过 ${MAX_TOKEN_EXPIRY_DAYS}`);
  }
  if (advanceDays > MAX_TOKEN_REFRESH_ADVANCE_DAYS) {
    throw new Error(`Outlook 令牌触发刷新天数不能超过 ${MAX_TOKEN_REFRESH_ADVANCE_DAYS}`);
  }
  if (advanceDays >= expiryDays) {
    throw new Error('Outlook 令牌触发刷新天数必须小于过期天数');
  }
  return { expiryDays, advanceDays };
}

export function outlookRefreshSummaryMessage(summary: OutlookTokenRefreshSummary): string {
  return `Outlook 令牌刷新完成：扫描=${summary.scanned}，待刷新=${summary.due}，已轮换=${summary.refreshed}，未轮换=${summary.unchanged}，失败=${summary.failed}。`;
}

export function executeOutlookRefreshToken(req: NodeRequest): NodeOutcome {
  let days: { expiryDays: number; advanceDays: number };
  try {
    days = outlookRefreshDays(asTaskObj(req).config);
  } catch (err) {
    return failedOutcome(err);
  }

  const thresholdDays = days.expiryDays - days.advanceDays;
  const nowMs = runtimeNow().unixMs;
  const cutoffMs = nowMs - thresholdDays * DAY_MS;

  const accounts = loadOutlookAccounts();
  const summary: OutlookTokenRefreshSummary = {
    scanned: accounts.length,
    due: 0,
    refreshed: 0,
    unchanged: 0,
    failed: 0,
  };

  const dueAccounts: OutlookOAuthAccountInfo[] = [];
  for (const acc of accounts) {
    if (acc.tokenRefreshedAt > 0 && acc.tokenRefreshedAt > cutoffMs) {
      continue;
    }
    dueAccounts.push(acc);
  }
  summary.due = dueAccounts.length;

  appendLog(
    'info',
    `Outlook 令牌刷新开始：过期天数=${days.expiryDays}，提前刷新天数=${days.advanceDays}，触发阈值=${thresholdDays}天，扫描账号=${summary.scanned}，待刷新=${summary.due}。`,
  );

  if (dueAccounts.length === 0) {
    const message = outlookRefreshSummaryMessage(summary);
    appendLog('info', message);
    return { status: 'complete', data: summary, resultMessage: message };
  }

  const failedIDs = new Set<string>();
  for (let i = 0; i < dueAccounts.length; i += 1) {
    const acc = dueAccounts[i];
    if (!acc.clientId.trim() || !acc.token.trim()) {
      summary.failed += 1;
      failedIDs.add(acc.id);
      appendLog('error', `Outlook 账号 ${acc.email} 缺少 client_id 或 refresh token，跳过刷新。`);
      continue;
    }
    appendLog('info', `刷新第${i + 1}/${dueAccounts.length}个 Outlook 账号：${acc.email}。`);
    try {
      mailListMessages({
        accountRef: { pool: acc.pool || 'outlook', id: acc.id },
        mailbox: 'INBOX',
        limit: 1,
        includeBody: false,
      });
    } catch (err) {
      summary.failed += 1;
      failedIDs.add(acc.id);
      appendLog(
        'error',
        `Outlook 账号 ${acc.email} 刷新失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const refreshedAccounts = loadOutlookAccounts();
  const refreshedById = new Map(refreshedAccounts.map((acc) => [acc.id, acc]));
  const unchangedEmails: string[] = [];
  for (const prev of dueAccounts) {
    if (failedIDs.has(prev.id)) {
      continue;
    }
    const curr = refreshedById.get(prev.id);
    if (curr && curr.token !== prev.token && curr.tokenRefreshedAt > prev.tokenRefreshedAt) {
      summary.refreshed += 1;
      continue;
    }
    summary.unchanged += 1;
    unchangedEmails.push(prev.email);
  }

  if (unchangedEmails.length > 0) {
    unchangedEmails.sort();
    appendLog(
      'warn',
      `以下账号完成取件但微软未返回不同的新 refresh token，刷新时间未更新：${unchangedEmails.join('、')}。`,
    );
  }

  const message = outlookRefreshSummaryMessage(summary);
  appendLog('info', message);
  if (summary.failed > 0) {
    const out = failedOutcome(new Error(`${summary.failed} 个 Outlook 账号刷新失败`));
    out.data = summary;
    out.resultMessage = message;
    return out;
  }
  return { status: 'complete', data: summary, resultMessage: message };
}

export function executeOutlookRefreshTokenComplete(req: NodeRequest): NodeOutcome {
  const prev = previousTaskFailure(req, req.nodeId ?? '');
  if (prev) {
    return prev;
  }
  return { status: 'complete', resultCode: 'success' };
}
