import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserClick,
  browserQueryElements,
  type ControlNode,
} from '@am/compat';
import { MODULE_SETTING_REVOKE_ANTIGRAVITY_ENABLED, NODE_REVOKE_ANTIGRAVITY } from '../contract.ts';
import {
  appendLog,
  asTask,
  clearGoogleAntigravityRevokedState,
  errorMessage,
  failedOutcome,
  googleModuleBool,
  googleNextMaintenanceSignalAfter,
  taskModuleConfig,
} from '../runtime.ts';
import {
  GOOGLE_LOGIN_PAGE,
  classifyGoogleLoginPage,
  isGoogleIdentityVerificationRequired,
  probeGoogleLoginPage,
  type GoogleLoginPageProbe,
} from './login_page_probe.ts';
import {
  googleIdentityExceptionOutcome,
  isGoogleMaintenanceChallengePage,
  openGoogleMaintenancePage,
  resolveGoogleMaintenanceIdentityChallenge,
} from './maintenance.ts';
import { getGoogleBrowserState } from './navigation_error.ts';
import {
  BROWSER_TRANSITION_PENDING,
  BROWSER_TRANSITION_REACHED,
  runBrowserTransition,
} from './transition.ts';

export const GOOGLE_CONNECTIONS_URL = 'https://myaccount.google.com/connections?hl=en';
export const GOOGLE_ANTIGRAVITY_APP_NAME = 'Google Antigravity';
const GOOGLE_REVOKE_ANTIGRAVITY_DELETE_SELECTOR = '[role="button"][data-name="Google Antigravity"]';
const GOOGLE_REVOKE_ANTIGRAVITY_OK_SELECTOR = '[role="dialog"] button[data-mdc-dialog-action="ok"]';

function isGoogleConnectionsURL(rawURL: string): boolean {
  try {
    const parsed = new URL(rawURL.trim());
    if (parsed.hostname.trim().toLowerCase() !== 'myaccount.google.com') return false;
    const path = parsed.pathname.trim().toLowerCase();
    return path === '/connections' || path.startsWith('/connections/');
  } catch {
    return false;
  }
}

function isGoogleLinkedAppOverviewURL(rawURL: string): boolean {
  try {
    const parsed = new URL(rawURL.trim());
    if (parsed.hostname.trim().toLowerCase() !== 'myaccount.google.com') return false;
    return parsed.pathname.trim().toLowerCase().startsWith('/linkedapps/overview');
  } catch {
    return false;
  }
}

function waitGoogleConnectionsAntigravityPresence(node: ControlNode): boolean {
  const navRefreshed = { done: false };
  try {
    const transition = runBrowserTransition<{ ready: boolean; hasApp: boolean }>(
      { timeoutMs: 15_000, pollIntervalMs: 500 },
      null,
      () => {
        const state = getGoogleBrowserState(node, navRefreshed);
        if (!isGoogleConnectionsURL(String(state.url ?? ''))) {
          return { ready: false, hasApp: false };
        }
        const elements = browserQueryElements(
          { selector: 'a', visibleOnly: true, enabledOnly: false, max: 200 },
          node,
        );
        for (const el of elements) {
          if (String(el.text ?? '').trim().toLowerCase().includes(GOOGLE_ANTIGRAVITY_APP_NAME.toLowerCase())) {
            return { ready: true, hasApp: true };
          }
        }
        if (
          String(state.readyState ?? '').trim().toLowerCase() === 'complete' &&
          String(state.text ?? '').trim() !== ''
        ) {
          return { ready: true, hasApp: false };
        }
        return { ready: false, hasApp: false };
      },
      (obs) => (obs.ready ? BROWSER_TRANSITION_REACHED : BROWSITION_PENDING),
    );
    return transition.observation.hasApp;
  } catch (err) {
    throw new Error(`等待 Google 第三方应用关联页面加载失败: ${errorMessage(err)}`);
  }
}

const BROWSITION_PENDING = BROWSER_TRANSITION_PENDING;

export interface AntigravityDeleteButtonObservation {
  ready: boolean;
  challenge: boolean;
  probe?: GoogleLoginPageProbe;
  page?: string;
}

export type AntigravityDeleteButtonDecision =
  | { action: 'ready' }
  | { action: 'challenge'; probe: GoogleLoginPageProbe; page: string };

export function classifyAntigravityDeleteButtonTransition(transition: {
  matched: boolean;
  observation: AntigravityDeleteButtonObservation;
}): AntigravityDeleteButtonDecision {
  const obs = transition.observation;
  if (transition.matched && obs.ready) {
    return { action: 'ready' };
  }
  if (!transition.matched || !obs.challenge || !obs.probe || !obs.page) {
    const url = obs.probe?.url?.trim() || 'unknown';
    throw new Error(`等待 Google Antigravity 删除关联按钮超时或页面未就绪（url=${url}）`);
  }
  return { action: 'challenge', probe: obs.probe, page: obs.page };
}

function waitGoogleAntigravityDeleteButton(node: ControlNode): boolean {
  for (let attempts = 0; attempts < 3; attempts++) {
    let transition;
    try {
      transition = runBrowserTransition<AntigravityDeleteButtonObservation>(
        { timeoutMs: 15_000, pollIntervalMs: 500 },
        null,
        () => {
          const probe = probeGoogleLoginPage(node);
          const page = classifyGoogleLoginPage(probe);
          if (isGoogleIdentityVerificationRequired(probe) || isGoogleMaintenanceChallengePage(page)) {
            return { ready: false, challenge: true, probe, page };
          }
          if (!isGoogleLinkedAppOverviewURL(probe.url)) {
            return { ready: false, challenge: false, probe, page };
          }
          const ready = probe.readyState.trim();
          if (ready && ready.toLowerCase() !== 'complete') {
            return { ready: false, challenge: false, probe, page };
          }
          const elements = browserQueryElements(
            {
              selector: GOOGLE_REVOKE_ANTIGRAVITY_DELETE_SELECTOR,
              visibleOnly: true,
              enabledOnly: false,
              max: 5,
            },
            node,
          );
          if (elements.length > 0) {
            return { ready: true, challenge: false, probe, page };
          }
          return { ready: false, challenge: false, probe, page };
        },
        (obs) => (obs.ready || obs.challenge ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
      );
    } catch (err) {
      throw new Error(`等待 Google Antigravity 删除关联按钮失败: ${errorMessage(err)}`);
    }
    const decision = classifyAntigravityDeleteButtonTransition(transition);
    if (decision.action === 'ready') {
      return false;
    }
    const resolved = resolveGoogleMaintenanceIdentityChallenge(
      node,
      decision.probe,
      decision.page,
    );
    if (resolved.identityException) {
      return true;
    }
  }
  throw new Error('进入 Google Antigravity 关联详情后未找到删除按钮');
}

export function waitGoogleVisibleSelector(
  node: ControlNode,
  selector: string,
  timeoutMs: number,
): void {
  const transition = runBrowserTransition<boolean>(
    { timeoutMs, pollIntervalMs: 500 },
    null,
    () =>
      browserQueryElements({ selector, visibleOnly: true, enabledOnly: false, max: 5 }, node)
        .length > 0,
    (found) => (found ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
  );
  if (!transition.matched) {
    throw new Error(`等待元素 ${selector} 可见超时`);
  }
}

export function waitGoogleSelectorGone(
  node: ControlNode,
  selector: string,
  timeoutMs: number,
): void {
  const transition = runBrowserTransition<boolean>(
    { timeoutMs, pollIntervalMs: 500 },
    null,
    () =>
      browserQueryElements({ selector, visibleOnly: true, enabledOnly: false, max: 5 }, node)
        .length === 0,
    (gone) => (gone ? BROWSER_TRANSITION_REACHED : BROWSER_TRANSITION_PENDING),
  );
  if (!transition.matched) {
    throw new Error(`等待元素 ${selector} 消失超时`);
  }
}

export function executeRevokeAntigravity(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  if (!googleModuleBool(taskModuleConfig(task), MODULE_SETTING_REVOKE_ANTIGRAVITY_ENABLED)) {
    return failedOutcome(new Error('反重力客户端下线未启用'));
  }
  try {
    let { node, probe, page } = openGoogleMaintenancePage(GOOGLE_CONNECTIONS_URL);
    let resolved = resolveGoogleMaintenanceIdentityChallenge(node, probe, page);
    probe = resolved.probe;
    page = resolved.page;
    if (resolved.identityException) {
      return googleIdentityExceptionOutcome(task, NODE_REVOKE_ANTIGRAVITY, '反重力客户端下线');
    }
    if (page !== GOOGLE_LOGIN_PAGE.COMPLETE) {
      return failedOutcome(new Error(`无法识别 Google 第三方应用关联页面: ${probe.url}`));
    }

    const hasApp = waitGoogleConnectionsAntigravityPresence(node);
    if (!hasApp) {
      clearGoogleAntigravityRevokedState();
      appendLog('info', 'Google 账号未关联 Google Antigravity 客户端，跳过下线。');
      return {
        status: 'complete',
        signal: googleNextMaintenanceSignalAfter(task, NODE_REVOKE_ANTIGRAVITY),
      };
    }

    try {
      browserClick({ selector: 'a', text: GOOGLE_ANTIGRAVITY_APP_NAME, method: 'dom' }, node);
    } catch (err) {
      return failedOutcome(new Error(`打开 Google Antigravity 关联详情失败: ${errorMessage(err)}`));
    }

    const identityException = waitGoogleAntigravityDeleteButton(node);
    if (identityException) {
      return googleIdentityExceptionOutcome(task, NODE_REVOKE_ANTIGRAVITY, '反重力客户端下线');
    }

    try {
      browserClick({ selector: GOOGLE_REVOKE_ANTIGRAVITY_DELETE_SELECTOR, method: 'native' }, node);
    } catch (err) {
      return failedOutcome(new Error(`点击删除 Google Antigravity 关联按钮失败: ${errorMessage(err)}`));
    }

    try {
      waitGoogleVisibleSelector(node, GOOGLE_REVOKE_ANTIGRAVITY_OK_SELECTOR, 15_000);
    } catch (err) {
      return failedOutcome(new Error(`等待 Google Antigravity 下线确认弹窗失败: ${errorMessage(err)}`));
    }

    try {
      browserClick({ selector: GOOGLE_REVOKE_ANTIGRAVITY_OK_SELECTOR, method: 'native' }, node);
    } catch (err) {
      return failedOutcome(new Error(`确认下线 Google Antigravity 失败: ${errorMessage(err)}`));
    }

    try {
      waitGoogleSelectorGone(node, GOOGLE_REVOKE_ANTIGRAVITY_DELETE_SELECTOR, 20_000);
    } catch (err) {
      return failedOutcome(new Error(`等待 Google Antigravity 下线生效失败: ${errorMessage(err)}`));
    }

    const reopened = openGoogleMaintenancePage(GOOGLE_CONNECTIONS_URL);
    node = reopened.node;
    resolved = resolveGoogleMaintenanceIdentityChallenge(node, reopened.probe, reopened.page);
    probe = resolved.probe;
    page = resolved.page;
    if (resolved.identityException) {
      return googleIdentityExceptionOutcome(task, NODE_REVOKE_ANTIGRAVITY, '反重力客户端下线');
    }
    if (page !== GOOGLE_LOGIN_PAGE.COMPLETE) {
      return failedOutcome(new Error(`下线后无法回到 Google 第三方应用关联页面: ${probe.url}`));
    }
    const stillPresent = waitGoogleConnectionsAntigravityPresence(node);
    if (stillPresent) {
      return failedOutcome(new Error('Google Antigravity 客户端下线后仍在已关联应用列表中'));
    }
    clearGoogleAntigravityRevokedState();
    appendLog('info', 'Google Antigravity 客户端已下线并同步状态。');
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_REVOKE_ANTIGRAVITY),
    };
  } catch (err) {
    return failedOutcome(err);
  }
}
