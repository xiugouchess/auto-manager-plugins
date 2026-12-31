import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserGetState,
  browserOpenURL,
  browserSolveTurnstile,
  runtimeNow,
} from '@am/compat';
import {
  MODULE_SETTING_TURNSTILE_CLICK_METHOD,
  MODULE_SETTING_TURNSTILE_TIMEOUT_SECONDS,
  TURNSTILE_DEFAULT_CLICK_METHOD,
  TURNSTILE_DEFAULT_TIMEOUT_SECONDS,
} from './contract.ts';
import {
  appendLog,
  asTaskObj,
  failedOutcome,
  getBrowserEnvironmentDiagnostics,
  getStoredBrowserNode,
  getStoredProxyBinding,
} from './runtime.ts';

export const TURNSTILE_DIAGNOSTIC_URL = 'https://seekai.cc/sign-up';

export function isTurnstileDiagnosticPageURL(rawURL: string): boolean {
  try {
    const parsed = new URL(rawURL.trim());
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'seekai.cc' &&
      parsed.pathname === '/sign-up'
    );
  } catch {
    return false;
  }
}

export function executeTurnstileOpen(_req: NodeRequest): NodeOutcome {
  try {
    const node = getStoredBrowserNode();
    appendLog('info', 'Cloudflare验证诊断：打开 SeekAi 注册页。');
    browserOpenURL(TURNSTILE_DIAGNOSTIC_URL, node);
    const state = browserGetState(node);
    const currentUrl = String(state.url ?? '').trim();
    if (!isTurnstileDiagnosticPageURL(currentUrl)) {
      return failedOutcome(new Error(`SeekAi 验证页地址异常: ${currentUrl}`));
    }
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: TURNSTILE_DIAGNOSTIC_URL,
    };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeTurnstileRun(req: NodeRequest): NodeOutcome {
  try {
    const node = getStoredBrowserNode();
    const mod = asTaskObj(req).config?.module ?? {};
    const rawMethod = String(mod[MODULE_SETTING_TURNSTILE_CLICK_METHOD] ?? '')
      .trim()
      .toLowerCase();
    const method = ['dom', 'human', 'vnc'].includes(rawMethod)
      ? rawMethod
      : TURNSTILE_DEFAULT_CLICK_METHOD;
    const rawSec = Number(
      mod[MODULE_SETTING_TURNSTILE_TIMEOUT_SECONDS] ?? TURNSTILE_DEFAULT_TIMEOUT_SECONDS,
    );
    const timeoutSeconds =
      Number.isInteger(rawSec) && rawSec >= 20 && rawSec <= 300
        ? rawSec
        : TURNSTILE_DEFAULT_TIMEOUT_SECONDS;

    appendLog('info', `Cloudflare验证诊断：点击方式=${method}，超时=${timeoutSeconds}秒。`);
    const environment = getBrowserEnvironmentDiagnostics(node);
    const proxyBinding = getStoredProxyBinding();
    const proxyMeta = {
      enabled: Boolean(proxyBinding?.enabled),
      ...(proxyBinding?.source ? { source: proxyBinding.source } : {}),
      ...(proxyBinding?.ipAddress ? { exitIp: proxyBinding.ipAddress } : {}),
      ...(environment.agentSource ? { agentSource: String(environment.agentSource) } : {}),
      ...(environment.agentTransport
        ? { agentTransport: String(environment.agentTransport) }
        : {}),
      ...(node.runtimeMode ? { runtimeMode: node.runtimeMode } : {}),
    };

    const startedAt = runtimeNow().unixMs;
    let result: Record<string, unknown> = {};
    let solveErr: string | null = null;
    try {
      result = browserSolveTurnstile(
        {
          mode: 'existing_page',
          clickMethod: method,
          timeoutMs: timeoutSeconds * 1000,
        },
        node,
      );
    } catch (err) {
      solveErr = err instanceof Error ? err.message : String(err);
    }

    const record = {
      classification: String(result.classification ?? ''),
      acceptance: String(result.acceptance ?? ''),
      consumerMode: 'browser_existing_page',
      requestedMethod: method,
      ...(result.actualInteraction ? { actualInteraction: result.actualInteraction } : {}),
      finalPhase: String(result.phase ?? ''),
      actionCompleted: Boolean(result.actionCompleted),
      verifyingObserved: Boolean(result.verifyingObserved),
      transitionObserved: Boolean(result.transitionObserved),
      ...(result.firstTransitionMs !== undefined
        ? { firstTransitionMs: result.firstTransitionMs }
        : {}),
      ...(result.tokenReadyMs !== undefined ? { tokenReadyMs: result.tokenReadyMs } : {}),
      phaseEvents: Array.isArray(result.phaseEvents) ? result.phaseEvents : [],
      clickAttempts: Number(result.clickAttempts ?? 0),
      effectiveClickAttempts: Number(result.effectiveClickAttempts ?? 0),
      rejectedCount: Number(result.rejectedCount ?? 0),
      generations: Number(result.generations ?? 0),
      frameCount: Number(result.frameCount ?? 0),
      tokenLength: Number(result.tokenLength ?? 0),
      durationMs: runtimeNow().unixMs - startedAt,
      pageUrl: String(result.url ?? ''),
      ...(node.runtimeMode ? { runtimeMode: node.runtimeMode } : {}),
      ...(node.agentId ? { agentId: node.agentId } : {}),
      environment,
      proxy: proxyMeta,
      ...(solveErr ? { error: solveErr } : {}),
    };
    appendLog('info', `Cloudflare验证诊断结果:${JSON.stringify(record)}`);

    if (solveErr) {
      return failedOutcome(new Error(`Cloudflare验证诊断失败: ${solveErr}`));
    }
    if (record.finalPhase !== 'token_ready' || record.tokenLength < 40) {
      return failedOutcome(new Error('Cloudflare验证诊断未取得有效通过状态'));
    }
    if (typeof result.token === 'string' && result.token !== '') {
      return failedOutcome(new Error('浏览器页面诊断不应向业务节点返回 Turnstile token'));
    }

    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: `${record.classification}，${record.acceptance}，点击${record.clickAttempts}次`,
    };
  } catch (err) {
    return failedOutcome(err);
  }
}
