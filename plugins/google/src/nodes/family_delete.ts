import type { NodeOutcome, NodeRequest } from '@am/sdk';
import { browserClick, type ControlNode } from '@am/compat';
import {
  ACCOUNT_FAMILY_PLAN_UNKNOWN,
  ACCOUNT_FAMILY_ROLE_UNJOINED,
  SIGNAL_COMPLETE_REQUIRED,
} from '../contract.ts';
import {
  appendLog,
  errorMessage,
  failedOutcome,
  getAccountBinding,
  requireBrowserNode,
  setGoogleFamilyStateWithOptions,
} from '../runtime.ts';
import { GOOGLE_LOGIN_PAGE, isGoogleAccountsHost, waitGoogleLoginPage } from './login_page_probe.ts';
import { resolveGoogleMaintenanceIdentityChallenge } from './maintenance.ts';
import { getGoogleBrowserState, openGoogleURLWithNetworkProtocolRetry } from './navigation_error.ts';
import {
  appendGoogleQueryParam,
  GOOGLE_FAMILY_LINK_KIND,
  GOOGLE_FAMILY_PAGE,
  protocolInspectFamilyOverview,
  protocolRPCDeleteFamily,
  type GoogleProtocolFamilyOverview,
} from './protocol_family_overview.ts';
import {
  ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED,
  googleProtocolHasBrowser,
  googleProtocolSyncedClient,
  googleProtocolSyncedClientKeepBrowser,
  googleProtocolWrapBrowserNode,
  isGoogleProtocolAuthRequiredError,
  withBorrowedBrowserForProtocol,
} from './protocol_client.ts';
import {
  captureGoogleRAPTFromURL,
  resetRemovedGoogleFamilyMemberState,
  waitGoogleFamilyReturnToDetails,
} from './family_remove.ts';
import {
  findVisibleGoogleFamilySubmitSelector,
  inspectGoogleFamilyDetails,
  queryGoogleFamilyRejectionEvidence,
} from './family_setup.ts';
import { runBrowserTransition } from './transition.ts';

const GOOGLE_FAMILY_DELETE_URL = 'https://myaccount.google.com/family/delete?hl=en';
const GOOGLE_FAMILY_LEAVE_URL = 'https://myaccount.google.com/family/leave?hl=en';

function collectProtocolOverviewMemberEmails(
  overview: GoogleProtocolFamilyOverview,
  managerEmail: string,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const managerLower = managerEmail.trim().toLowerCase();
  for (const m of overview.members) {
    const email = String(m.email ?? '').trim().toLowerCase();
    if (!email || m.isManager || email === managerLower || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

function resetDissolvedGoogleFamilyState(managerEmail: string, memberEmails: string[]): void {
  try {
    setGoogleFamilyStateWithOptions({
      role: ACCOUNT_FAMILY_ROLE_UNJOINED,
      plan: ACCOUNT_FAMILY_PLAN_UNKNOWN,
      fallbackExitGroup: managerEmail,
    });
  } catch (err) {
    appendLog('warn', `回写已解散母号 ${managerEmail} 的账号池家庭状态失败: ${errorMessage(err)}`);
  }
  for (const email of memberEmails) {
    resetRemovedGoogleFamilyMemberState(email, managerEmail);
  }
}

function resetLeftGoogleFamilyMemberState(memberEmail: string, fallbackGroup: string): void {
  try {
    setGoogleFamilyStateWithOptions({
      role: ACCOUNT_FAMILY_ROLE_UNJOINED,
      plan: ACCOUNT_FAMILY_PLAN_UNKNOWN,
      fallbackExitGroup: String(fallbackGroup ?? '').trim().toLowerCase(),
    });
  } catch (err) {
    appendLog('warn', `回写已退组成员 ${memberEmail} 的账号池家庭状态失败: ${errorMessage(err)}`);
  }
}

function resolveGoogleFamilyExitReauthIfNeeded(
  node: ControlNode,
  raptRef: { value: string },
  baseURL: string,
  pathFragment: string,
  actionLabel: string,
): boolean {
  interface NavObs {
    done: boolean;
    onConfirm: boolean;
    alreadyGone: boolean;
    needsReauth: boolean;
    rejected: string;
    url: string;
  }
  const navRefreshed = { value: false };
  let navRes;
  try {
    navRes = runBrowserTransition<NavObs>(
      { timeoutMs: 25_000 },
      () => {
        const st = getGoogleBrowserState(node, navRefreshed);
        if (String(st.pendingUrl ?? '').trim()) {
          return { done: false, onConfirm: false, alreadyGone: false, needsReauth: false, rejected: '', url: '' };
        }
        const curURL = String(st.url ?? '').trim();
        const lowerURL = curURL.toLowerCase();
        if (lowerURL.includes(pathFragment)) {
          return { done: true, onConfirm: true, alreadyGone: false, needsReauth: false, rejected: '', url: curURL };
        }
        if (lowerURL.includes('/family/create')) {
          return { done: true, onConfirm: false, alreadyGone: true, needsReauth: false, rejected: '', url: curURL };
        }
        if (isGoogleAccountsHost(curURL)) {
          return { done: true, onConfirm: false, alreadyGone: false, needsReauth: true, rejected: '', url: curURL };
        }
        const reason = queryGoogleFamilyRejectionEvidence(node);
        if (reason) {
          return { done: true, onConfirm: false, alreadyGone: false, needsReauth: false, rejected: reason, url: curURL };
        }
        return { done: false, onConfirm: false, alreadyGone: false, needsReauth: false, rejected: '', url: '' };
      },
      (obs) => (obs.done ? 'reached' : 'pending'),
    );
  } catch (err) {
    throw new Error(`等待进入${actionLabel}确认页失败: ${errorMessage(err)}`);
  }

  if (navRes.observation.rejected) {
    throw new Error(`${actionLabel}被 Google 拒绝: ${navRes.observation.rejected}`);
  }
  if (navRes.observation.alreadyGone) return true;
  if (navRes.observation.onConfirm) {
    const r = captureGoogleRAPTFromURL(navRes.observation.url);
    if (r) raptRef.value = r;
    return false;
  }
  if (!navRes.observation.needsReauth) {
    throw new Error(`打开${actionLabel}页面后未进入确认页或二次验证`);
  }

  let probe;
  let page;
  try {
    ({ probe, page } = waitGoogleLoginPage(node));
  } catch (err) {
    throw new Error(`等待${actionLabel}二次验证页面失败: ${errorMessage(err)}`);
  }
  if (page !== GOOGLE_LOGIN_PAGE.COMPLETE) {
    let landedProbe;
    let blocked;
    try {
      ({ probe: landedProbe, identityException: blocked } = resolveGoogleMaintenanceIdentityChallenge(node, probe, page));
    } catch (err) {
      throw new Error(`${actionLabel}二次验证失败: ${errorMessage(err)}`);
    }
    if (blocked) {
      throw new Error(`${actionLabel}触发 Google 身份验证拦截（无法验证您的身份）`);
    }
    const r = captureGoogleRAPTFromURL(landedProbe.url);
    if (r) raptRef.value = r;
  }

  const st = getGoogleBrowserState(node, navRefreshed);
  const stURL = String(st.url ?? '');
  const r = captureGoogleRAPTFromURL(stURL);
  if (r) raptRef.value = r;
  const lowerURL = stURL.toLowerCase();
  if (lowerURL.includes('/family/create')) return true;
  if (!lowerURL.includes(pathFragment)) {
    let reopenURL = baseURL;
    if (raptRef.value.trim()) {
      reopenURL = appendGoogleQueryParam(reopenURL, 'rapt', raptRef.value.trim());
    }
    try {
      openGoogleURLWithNetworkProtocolRetry(node, reopenURL);
    } catch (err) {
      throw new Error(`重新打开${actionLabel}确认页失败: ${errorMessage(err)}`);
    }
  }
  return false;
}

function confirmGoogleFamilyExitPage(
  node: ControlNode,
  raptRef: { value: string },
  pathFragment: string,
  actionLabel: string,
): void {
  interface ConfirmBtnObs {
    done: boolean;
    alreadyGone: boolean;
    selector: string;
    rejected: string;
    url: string;
  }
  const navRefreshed = { value: false };
  let btnRes;
  try {
    btnRes = runBrowserTransition<ConfirmBtnObs>(
      { timeoutMs: 20_000 },
      () => {
        const st = getGoogleBrowserState(node, navRefreshed);
        if (String(st.pendingUrl ?? '').trim()) {
          return { done: false, alreadyGone: false, selector: '', rejected: '', url: '' };
        }
        const curURL = String(st.url ?? '').trim();
        if (curURL.toLowerCase().includes('/family/create')) {
          return { done: true, alreadyGone: true, selector: '', rejected: '', url: curURL };
        }
        const reason = queryGoogleFamilyRejectionEvidence(node);
        if (reason) {
          return { done: true, alreadyGone: false, selector: '', rejected: reason, url: curURL };
        }
        const sel = findVisibleGoogleFamilySubmitSelector(node);
        if (sel) {
          return { done: true, alreadyGone: false, selector: sel, rejected: '', url: curURL };
        }
        return { done: false, alreadyGone: false, selector: '', rejected: '', url: '' };
      },
      (obs) => (obs.done ? 'reached' : 'pending'),
    );
  } catch (err) {
    throw new Error(`等待${actionLabel}确认按钮失败: ${errorMessage(err)}`);
  }

  if (btnRes.observation.rejected) {
    throw new Error(`${actionLabel}确认页报错: ${btnRes.observation.rejected}`);
  }
  if (btnRes.observation.alreadyGone) return;
  const r = captureGoogleRAPTFromURL(btnRes.observation.url);
  if (r) raptRef.value = r;
  if (!btnRes.observation.selector) {
    throw new Error(`${actionLabel}确认页未出现可点击的提交按钮`);
  }
  try {
    browserClick({ selector: btnRes.observation.selector, method: 'human' }, node);
  } catch (err) {
    throw new Error(`点击确认${actionLabel}按钮失败: ${errorMessage(err)}`);
  }
  waitGoogleFamilyReturnToDetails(node, pathFragment);
}

function confirmGoogleFamilyExitActionInBrowser(
  node: ControlNode,
  raptRef: { value: string },
  baseURL: string,
  pathFragment: string,
  actionLabel: string,
): void {
  let targetURL = baseURL;
  if (raptRef.value.trim()) {
    targetURL = appendGoogleQueryParam(targetURL, 'rapt', raptRef.value.trim());
  }
  try {
    openGoogleURLWithNetworkProtocolRetry(node, targetURL);
  } catch (err) {
    throw new Error(`打开${actionLabel}确认页失败: ${errorMessage(err)}`);
  }
  const alreadyGone = resolveGoogleFamilyExitReauthIfNeeded(
    node,
    raptRef,
    baseURL,
    pathFragment,
    actionLabel,
  );
  if (alreadyGone) return;
  confirmGoogleFamilyExitPage(node, raptRef, pathFragment, actionLabel);
}

export function deleteGoogleFamilyInBrowser(node: ControlNode, raptRef: { value: string }): void {
  confirmGoogleFamilyExitActionInBrowser(
    node,
    raptRef,
    GOOGLE_FAMILY_DELETE_URL,
    '/family/delete',
    '解散家庭组',
  );
}

export function leaveGoogleFamilyInBrowser(node: ControlNode, raptRef: { value: string }): void {
  confirmGoogleFamilyExitActionInBrowser(
    node,
    raptRef,
    GOOGLE_FAMILY_LEAVE_URL,
    '/family/leave',
    '退出家庭组',
  );
}

export function executeFamilyManagerDelete(_req: NodeRequest): NodeOutcome {
  const binding = getAccountBinding();
  if (!binding) return failedOutcome(new Error('Google 母号未绑定'));
  const managerEmail = String(binding.account.email ?? '').trim().toLowerCase();
  if (!managerEmail) return failedOutcome(new Error('Google 母号邮箱为空'));

  let node: ControlNode;
  try {
    node = requireBrowserNode();
  } catch (err) {
    return failedOutcome(err);
  }

  let details;
  try {
    details = inspectGoogleFamilyDetails();
  } catch (err) {
    return failedOutcome(err);
  }

  switch (details.kind) {
    case GOOGLE_FAMILY_PAGE.UNJOINED:
      resetDissolvedGoogleFamilyState(managerEmail, []);
      appendLog('info', `母号 ${managerEmail} 当前未加入家庭组，无需解散。`);
      return {
        status: 'complete',
        resultCode: 'success',
        resultMessage: '母号当前未加入家庭组，无需解散',
        signal: SIGNAL_COMPLETE_REQUIRED,
      };
    case GOOGLE_FAMILY_PAGE.MEMBER: {
      const raptRef = { value: '' };
      try {
        leaveGoogleFamilyInBrowser(node, raptRef);
      } catch (err) {
        return failedOutcome(err);
      }
      resetLeftGoogleFamilyMemberState(managerEmail, '');
      const summary = `成员账号 ${managerEmail} 已退出家庭组`;
      appendLog('info', `${summary}。`);
      return {
        status: 'complete',
        resultCode: 'success',
        resultMessage: summary,
        signal: SIGNAL_COMPLETE_REQUIRED,
      };
    }
    case GOOGLE_FAMILY_PAGE.MANAGER:
      break;
    default:
      return failedOutcome(new Error(`无法识别母号 ${managerEmail} 的 Google 家庭组页面状态: ${details.url}`));
  }

  let memberEmails: string[] = [];
  const client = googleProtocolSyncedClientKeepBrowser();
  if (client) {
    try {
      const overview = protocolInspectFamilyOverview(client, managerEmail);
      memberEmails = collectProtocolOverviewMemberEmails(overview, managerEmail);
    } catch {
      memberEmails = [];
    }
  }

  const raptRef = { value: '' };
  try {
    deleteGoogleFamilyInBrowser(node, raptRef);
  } catch (err) {
    return failedOutcome(err);
  }

  resetDissolvedGoogleFamilyState(managerEmail, memberEmails);
  let summary = `已解散母号 ${managerEmail} 的家庭组`;
  if (memberEmails.length > 0) {
    summary += `（同步重置 ${memberEmails.length} 名成员状态）`;
  }
  appendLog('info', `${summary}。`);
  return {
    status: 'complete',
    resultCode: 'success',
    resultMessage: summary,
    signal: SIGNAL_COMPLETE_REQUIRED,
  };
}

export function executeProtocolFamilyManagerDelete(req: NodeRequest): NodeOutcome {
  const binding = getAccountBinding();
  if (!binding) return failedOutcome(new Error('Google 母号未绑定'));
  const managerEmail = String(binding.account.email ?? '').trim().toLowerCase();
  if (!managerEmail) return failedOutcome(new Error('Google 母号邮箱为空'));

  const client = googleProtocolSyncedClient();
  if (!client) {
    return failedOutcome(new Error('Google 协议客户端未初始化'));
  }

  let overview;
  try {
    overview = protocolInspectFamilyOverview(client, managerEmail);
  } catch (err) {
    if (isGoogleProtocolAuthRequiredError(err)) {
      return googleProtocolWrapBrowserNode(() => executeFamilyManagerDelete(req));
    }
    return failedOutcome(new Error(`检查账号家庭组状态失败: ${errorMessage(err)}`));
  }

  switch (overview.kind) {
    case GOOGLE_FAMILY_PAGE.UNJOINED:
      resetDissolvedGoogleFamilyState(managerEmail, []);
      appendLog('info', `账号 ${managerEmail} 当前未加入家庭组，无需解散或退出。`);
      return {
        status: 'complete',
        resultCode: 'success',
        resultMessage: '账号当前未加入家庭组，无需解散或退出',
        signal: SIGNAL_COMPLETE_REQUIRED,
      };
    case GOOGLE_FAMILY_PAGE.MEMBER: {
      if (!googleProtocolHasBrowser()) {
        appendLog('info', `账号 ${managerEmail} 当前为家庭组成员，启动浏览器执行退出家庭组。`);
      }
      const raptRef = { value: '' };
      try {
        withBorrowedBrowserForProtocol((node) => {
          leaveGoogleFamilyInBrowser(node, raptRef);
        });
      } catch (err) {
        return failedOutcome(err);
      }
      resetLeftGoogleFamilyMemberState(managerEmail, overview.managerEmail);
      const summary = `成员账号 ${managerEmail} 已退出家庭组`;
      appendLog('info', `${summary}。`);
      return {
        status: 'complete',
        resultCode: 'success',
        resultMessage: summary,
        signal: SIGNAL_COMPLETE_REQUIRED,
      };
    }
    case GOOGLE_FAMILY_PAGE.MANAGER:
      break;
    default:
      return failedOutcome(new Error(`无法识别账号 ${managerEmail} 的 Google 家庭组页面状态: ${overview.url}`));
  }

  const memberEmails = collectProtocolOverviewMemberEmails(overview, managerEmail);
  appendLog('info', `正在尝试解散母号 ${managerEmail} 的家庭组（当前成员 ${memberEmails.length} 人）。`);

  try {
    protocolRPCDeleteFamily(client, overview.wiz, '');
  } catch (err) {
    if (isGoogleProtocolAuthRequiredError(err)) {
      appendLog('info', '解散家庭组触发 Google 二次验证（rapt），转入浏览器完成验证并解散。');
      const raptRef = { value: '' };
      try {
        withBorrowedBrowserForProtocol((node) => {
          deleteGoogleFamilyInBrowser(node, raptRef);
        });
      } catch (borrowErr) {
        return failedOutcome(borrowErr);
      }
    } else {
      return failedOutcome(err);
    }
  }

  resetDissolvedGoogleFamilyState(managerEmail, memberEmails);
  let summary = `已解散母号 ${managerEmail} 的家庭组`;
  if (memberEmails.length > 0) {
    summary += `（同步重置 ${memberEmails.length} 名成员状态）`;
  }
  appendLog('info', `${summary}。`);
  return {
    status: 'complete',
    resultCode: 'success',
    resultMessage: summary,
    signal: SIGNAL_COMPLETE_REQUIRED,
  };
}

void GOOGLE_FAMILY_LINK_KIND;
void ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
