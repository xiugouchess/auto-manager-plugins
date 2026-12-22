import type { NodeOutcome, NodeRequest } from '@am/sdk';
import { listAccounts, mailListMessages } from '@am/compat';
import {
  appendLog,
  asTaskObj,
  failedOutcome,
  isAccountMailUnavailableError,
  previousTaskFailure,
} from './runtime.ts';

export interface OutlookTokenCheckSummary extends Record<string, unknown> {
  scanned: number;
  valid: number;
  invalid: number;
  failed: number;
}

export function outlookTokenCheckListRequest(req: NodeRequest): Record<string, unknown> {
  const accountCfg = (asTaskObj(req).config?.account ?? {}) as Record<string, unknown>;
  const source = String(accountCfg.source ?? '').trim().toLowerCase();
  const usesFilters = source !== '' && source !== 'manual';
  const statusFilters =
    usesFilters && Array.isArray(accountCfg.statusFilters)
      ? accountCfg.statusFilters.map((v) => String(v).trim().toLowerCase()).filter(Boolean)
      : [];
  const groupFilters =
    usesFilters && Array.isArray(accountCfg.groupFilters)
      ? accountCfg.groupFilters.map((v) => String(v).trim()).filter(Boolean)
      : [];
  const accountDomain = String(accountCfg.accountDomain ?? '').trim().toLowerCase();

  return {
    pool: source,
    accountDomain,
    allowAnyAccountDomain: accountDomain === '',
    includeUnavailableAccounts: statusFilters.length === 0,
    accountStatusFilters: statusFilters,
    accountGroupFilters: groupFilters,
    filterMode: 'include',
  };
}

export function outlookTokenCheckSummaryMessage(summary: OutlookTokenCheckSummary): string {
  return `Outlook 令牌检测完成：检测=${summary.scanned}，有效=${summary.valid}，失效=${summary.invalid}，未完成=${summary.failed}。`;
}

export function executeOutlookTokenCheck(req: NodeRequest): NodeOutcome {
  const accounts = listAccounts(outlookTokenCheckListRequest(req));
  const summary: OutlookTokenCheckSummary = {
    scanned: accounts.length,
    valid: 0,
    invalid: 0,
    failed: 0,
  };
  appendLog('info', `Outlook 令牌检测开始：待检测账号=${summary.scanned}。`);

  for (let i = 0; i < accounts.length; i += 1) {
    const acc = accounts[i];
    appendLog('info', `检测第${i + 1}/${accounts.length}个账号：${acc.email}。`);
    try {
      mailListMessages({
        accountRef: { pool: acc.pool || 'outlook', id: acc.id },
        mailbox: 'INBOX',
        limit: 1,
        includeBody: false,
      });
      summary.valid += 1;
    } catch (err) {
      if (isAccountMailUnavailableError(err)) {
        summary.invalid += 1;
        appendLog(
          'warn',
          `账号 ${acc.email} 令牌已失效：${err instanceof Error ? err.message : String(err)}`,
        );
        continue;
      }
      summary.failed += 1;
      appendLog(
        'error',
        `账号 ${acc.email} 检测未完成：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const message = outlookTokenCheckSummaryMessage(summary);
  appendLog('info', message);
  if (summary.failed > 0) {
    const out = failedOutcome(new Error(`${summary.failed} 个账号检测未完成`));
    out.data = summary;
    out.resultMessage = message;
    return out;
  }
  return { status: 'complete', data: summary, resultMessage: message };
}

export function executeOutlookTokenCheckComplete(req: NodeRequest): NodeOutcome {
  const prev = previousTaskFailure(req, req.nodeId ?? '');
  if (prev) {
    return prev;
  }
  return { status: 'complete', resultCode: 'success' };
}
