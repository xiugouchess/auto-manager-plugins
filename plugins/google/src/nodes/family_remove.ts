import type { NodeOutcome, NodeRequest } from '@am/sdk';
import { browserClick, browserGetHTML, browserQueryElements, type ControlNode } from '@am/compat';
import { parseFamilyMemberEmailsFromLines } from '../config/batch_preflight.ts';
import { familyMemberAccountsFromModuleConfig } from '../config/manual_add_account.ts';
import {
  ACCOUNT_FAMILY_PLAN_UNKNOWN,
  ACCOUNT_FAMILY_ROLE_MANAGER,
  ACCOUNT_FAMILY_ROLE_MEMBER,
  ACCOUNT_FAMILY_ROLE_UNJOINED,
  SIGNAL_COMPLETE_REQUIRED,
} from '../contract.ts';
import {
  appendLog,
  asTask,
  errorMessage,
  failedOutcome,
  firstNonEmptyString,
  getAccountBinding,
  requireBrowserNode,
  setGoogleFamilyState,
  taskModuleConfig,
  updateGoogleFamilyStateByEmail,
} from '../runtime.ts';
import { firstPresentSelector } from './login_challenge_actions.ts';
import { GOOGLE_LOGIN_PAGE, isGoogleAccountsHost, waitGoogleLoginPage } from './login_page_probe.ts';
import { resolveGoogleMaintenanceIdentityChallenge } from './maintenance.ts';
import { getGoogleBrowserState, openGoogleURLWithNetworkProtocolRetry } from './navigation_error.ts';
import {
  appendGoogleQueryParam,
  extractGoogleFamilyMemberDetailEmail,
  GOOGLE_FAMILY_LINK_KIND,
  GOOGLE_FAMILY_PAGE,
  parseGoogleFamilyMemberLinksFromHTML,
  type GoogleFamilyMemberLink,
  type GoogleFamilyMemberLinkKind,
} from './protocol_family_overview.ts';
import { runBrowserTransition } from './transition.ts';
import {
  findVisibleGoogleFamilySubmitSelector,
  inspectGoogleFamilyDetails,
  queryGoogleFamilyRejectionEvidence,
  queryVisibleAlertText,
} from './family_setup.ts';

const GOOGLE_FAMILY_REMOVE_MEMBER_BTN_SELECTOR = '[jsname="AoemZc"] button';
const GOOGLE_FAMILY_CANCEL_INVITATION_BTN_SELECTOR = '[jsname="et9Nh"] button';
const GOOGLE_FAMILY_REMOVE_ICON_BTN_SELECTOR = 'button[jsname="Pr7Yme"]:has(path[d*="11H7v-2h10v2z"])';

export interface GoogleFamilyMemberDetailInfo {
  kind: GoogleFamilyMemberLinkKind;
  email: string;
  isManagerSelf: boolean;
}

export function collectGoogleFamilyMemberLinks(node: ControlNode): GoogleFamilyMemberLink[] {
  const html = browserGetHTML(0, node);
  return parseGoogleFamilyMemberLinksFromHTML(html);
}

export function captureGoogleRAPTFromURL(rawURL: string): string {
  try {
    const parsed = new URL(String(rawURL ?? '').trim());
    return String(parsed.searchParams.get('rapt') ?? '').trim();
  } catch {
    return '';
  }
}

export function findVisibleGoogleFamilyRemoveButton(
  node: ControlNode,
  isInvitation: boolean,
): string {
  const selectors = isInvitation
    ? [GOOGLE_FAMILY_CANCEL_INVITATION_BTN_SELECTOR, GOOGLE_FAMILY_REMOVE_ICON_BTN_SELECTOR]
    : [GOOGLE_FAMILY_REMOVE_MEMBER_BTN_SELECTOR, GOOGLE_FAMILY_REMOVE_ICON_BTN_SELECTOR];
  const els = browserQueryElements(
    { selectors, visibleOnly: true, enabledOnly: true, max: 10 },
    node,
  );
  return firstPresentSelector(els, ...selectors);
}

export function inspectGoogleFamilyMemberDetail(
  node: ControlNode,
  link: GoogleFamilyMemberLink,
  managerEmail: string,
): GoogleFamilyMemberDetailInfo {
  try {
    openGoogleURLWithNetworkProtocolRetry(node, link.detailUrl);
  } catch (err) {
    throw new Error(`打开成员详情页失败: ${errorMessage(err)}`);
  }

  interface DetailReadyObs {
    ready: boolean;
    isManagerSelf: boolean;
    isInvitation: boolean;
    text: string;
  }
  const expectedPath = `/family/member/${
    link.kind === GOOGLE_FAMILY_LINK_KIND.INVITATION ? 'i/' : 'g/'
  }${link.id}`.toLowerCase();
  const navRefreshed = { value: false };
  let reopened = false;

  const res = runBrowserTransition<DetailReadyObs>(
    { timeoutMs: 20_000 },
    () => {
      const st = getGoogleBrowserState(node, navRefreshed);
      if (String(st.pendingUrl ?? '').trim()) {
        return { ready: false, isManagerSelf: false, isInvitation: false, text: '' };
      }
      const lowerURL = String(st.url ?? '').trim().toLowerCase();
      if (!lowerURL.includes(expectedPath)) {
        if (!reopened && String(st.readyState ?? '').trim().toLowerCase() === 'complete') {
          reopened = true;
          try {
            openGoogleURLWithNetworkProtocolRetry(node, link.detailUrl);
          } catch {
            // ignore
          }
        }
        return { ready: false, isManagerSelf: false, isInvitation: false, text: '' };
      }
      const els = browserQueryElements(
        {
          selectors: [
            GOOGLE_FAMILY_REMOVE_MEMBER_BTN_SELECTOR,
            GOOGLE_FAMILY_CANCEL_INVITATION_BTN_SELECTOR,
            GOOGLE_FAMILY_REMOVE_ICON_BTN_SELECTOR,
            'a[href*="family/delete"]',
          ],
          visibleOnly: true,
          max: 10,
        },
        node,
      );
      const hasRemove = firstPresentSelector(els, GOOGLE_FAMILY_REMOVE_MEMBER_BTN_SELECTOR) !== '';
      const hasCancelInvite =
        firstPresentSelector(els, GOOGLE_FAMILY_CANCEL_INVITATION_BTN_SELECTOR) !== '';
      const hasRemoveIcon =
        firstPresentSelector(els, GOOGLE_FAMILY_REMOVE_ICON_BTN_SELECTOR) !== '';
      const hasDeleteFamily = firstPresentSelector(els, 'a[href*="family/delete"]') !== '';
      const text = String(st.text ?? '');

      if (hasDeleteFamily && !hasRemove && !hasCancelInvite) {
        return { ready: true, isManagerSelf: true, isInvitation: false, text };
      }
      if (hasRemove || hasCancelInvite || hasRemoveIcon) {
        return {
          ready: true,
          isManagerSelf: false,
          isInvitation: hasCancelInvite || link.kind === GOOGLE_FAMILY_LINK_KIND.INVITATION,
          text,
        };
      }
      if (
        String(st.readyState ?? '').trim().toLowerCase() === 'complete' &&
        text.trim() !== '' &&
        text.toLowerCase().includes(managerEmail.trim().toLowerCase())
      ) {
        return { ready: true, isManagerSelf: true, isInvitation: false, text };
      }
      return { ready: false, isManagerSelf: false, isInvitation: false, text: '' };
    },
    (obs) => (obs.ready ? 'reached' : 'pending'),
  );

  if (!res.observation.ready) {
    throw new Error('等待成员详情页就绪超时');
  }
  if (res.observation.isManagerSelf) {
    return {
      kind: link.kind,
      email: managerEmail,
      isManagerSelf: true,
    };
  }
  let rawHTML = '';
  try {
    rawHTML = browserGetHTML(0, node);
  } catch {
    rawHTML = '';
  }
  const email = extractGoogleFamilyMemberDetailEmail(rawHTML, res.observation.text, managerEmail);
  if (email && email.toLowerCase() === managerEmail.trim().toLowerCase()) {
    return {
      kind: link.kind,
      email,
      isManagerSelf: true,
    };
  }
  const kind = res.observation.isInvitation ? GOOGLE_FAMILY_LINK_KIND.INVITATION : link.kind;
  return {
    kind,
    email,
    isManagerSelf: false,
  };
}

export function waitGoogleFamilyReturnToDetails(
  node: ControlNode,
  previousPathFragment: string,
): void {
  interface DoneObs {
    done: boolean;
    rejected: string;
  }
  const navRefreshed = { value: false };
  const prevLower = previousPathFragment.toLowerCase();
  let res;
  try {
    res = runBrowserTransition<DoneObs>(
      { timeoutMs: 25_000 },
      () => {
        const st = getGoogleBrowserState(node, navRefreshed);
        if (String(st.pendingUrl ?? '').trim()) return { done: false, rejected: '' };
        const lowerURL = String(st.url ?? '').trim().toLowerCase();
        if (!lowerURL.includes(prevLower)) {
          if (String(st.readyState ?? '').trim().toLowerCase() === 'complete') {
            return { done: true, rejected: '' };
          }
          return { done: false, rejected: '' };
        }
        const reason = queryGoogleFamilyRejectionEvidence(node);
        if (reason) return { done: true, rejected: reason };
        return { done: false, rejected: '' };
      },
      (obs) => (obs.done ? 'reached' : 'pending'),
    );
  } catch (err) {
    throw new Error(`等待移除成员提交结果失败: ${errorMessage(err)}`);
  }
  if (res.observation.rejected) {
    throw new Error(`提交移除成员被 Google 拒绝: ${res.observation.rejected}`);
  }
  if (!res.observation.done) {
    throw new Error('提交移除成员后页面未跳转离开确认页');
  }
}

export function resolveGoogleFamilyRemoveReauthIfNeeded(
  node: ControlNode,
  removeURL: string,
  raptRef: { value: string },
): void {
  interface NavObs {
    done: boolean;
    onRemove: boolean;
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
          return { done: false, onRemove: false, needsReauth: false, rejected: '', url: '' };
        }
        const curURL = String(st.url ?? '').trim();
        const lowerURL = curURL.toLowerCase();
        if (lowerURL.includes('/family/remove/')) {
          return { done: true, onRemove: true, needsReauth: false, rejected: '', url: curURL };
        }
        if (isGoogleAccountsHost(curURL)) {
          return { done: true, onRemove: false, needsReauth: true, rejected: '', url: curURL };
        }
        const reason = queryGoogleFamilyRejectionEvidence(node);
        if (reason) {
          return { done: true, onRemove: false, needsReauth: false, rejected: reason, url: curURL };
        }
        return { done: false, onRemove: false, needsReauth: false, rejected: '', url: '' };
      },
      (obs) => (obs.done ? 'reached' : 'pending'),
    );
  } catch (err) {
    throw new Error(`等待进入移除成员确认页失败: ${errorMessage(err)}`);
  }

  if (navRes.observation.rejected) {
    throw new Error(`移除成员被 Google 拒绝: ${navRes.observation.rejected}`);
  }
  if (navRes.observation.onRemove) {
    const r = captureGoogleRAPTFromURL(navRes.observation.url);
    if (r) raptRef.value = r;
    return;
  }
  if (!navRes.observation.needsReauth) {
    throw new Error('点击移除成员后未进入确认页或二次验证');
  }

  let probe;
  let page;
  try {
    ({ probe, page } = waitGoogleLoginPage(node));
  } catch (err) {
    throw new Error(`等待移除成员二次验证页面失败: ${errorMessage(err)}`);
  }
  if (page !== GOOGLE_LOGIN_PAGE.COMPLETE) {
    let landedProbe;
    let blocked;
    try {
      ({ probe: landedProbe, identityException: blocked } = resolveGoogleMaintenanceIdentityChallenge(node, probe, page));
    } catch (err) {
      throw new Error(`移除成员二次验证失败: ${errorMessage(err)}`);
    }
    if (blocked) {
      throw new Error('移除成员触发 Google 身份验证拦截（无法验证您的身份）');
    }
    const r = captureGoogleRAPTFromURL(landedProbe.url);
    if (r) raptRef.value = r;
  }

  const st = getGoogleBrowserState(node, navRefreshed);
  const stURL = String(st.url ?? '');
  const captured = captureGoogleRAPTFromURL(stURL);
  if (captured) raptRef.value = captured;

  const lowerStURL = stURL.toLowerCase();
  if (!lowerStURL.includes('/family/remove/') && !lowerStURL.includes('/family/details')) {
    let targetURL = removeURL;
    if (raptRef.value.trim()) {
      targetURL = appendGoogleQueryParam(removeURL, 'rapt', raptRef.value.trim());
    }
    try {
      openGoogleURLWithNetworkProtocolRetry(node, targetURL);
    } catch (err) {
      throw new Error(`重新打开移除成员确认页失败: ${errorMessage(err)}`);
    }
  }
}

export function confirmGoogleFamilyRemovePage(
  node: ControlNode,
  _removeURL: string,
  raptRef: { value: string },
): void {
  interface ConfirmBtnObs {
    done: boolean;
    alreadyLeft: boolean;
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
          return { done: false, alreadyLeft: false, selector: '', rejected: '', url: '' };
        }
        const curURL = String(st.url ?? '').trim();
        if (curURL.toLowerCase().includes('/family/details')) {
          return { done: true, alreadyLeft: true, selector: '', rejected: '', url: curURL };
        }
        const reason = queryGoogleFamilyRejectionEvidence(node);
        if (reason) {
          return { done: true, alreadyLeft: false, selector: '', rejected: reason, url: curURL };
        }
        const sel = findVisibleGoogleFamilySubmitSelector(node);
        if (sel) {
          return { done: true, alreadyLeft: false, selector: sel, rejected: '', url: curURL };
        }
        return { done: false, alreadyLeft: false, selector: '', rejected: '', url: '' };
      },
      (obs) => (obs.done ? 'reached' : 'pending'),
    );
  } catch (err) {
    throw new Error(`等待移除成员确认按钮失败: ${errorMessage(err)}`);
  }

  if (btnRes.observation.rejected) {
    throw new Error(`移除成员确认页报错: ${btnRes.observation.rejected}`);
  }
  if (btnRes.observation.alreadyLeft) return;
  const r = captureGoogleRAPTFromURL(btnRes.observation.url);
  if (r) raptRef.value = r;
  if (!btnRes.observation.selector) {
    throw new Error('移除成员确认页未出现可点击的提交按钮');
  }
  try {
    browserClick({ selector: btnRes.observation.selector, method: 'human' }, node);
  } catch (err) {
    throw new Error(`点击确认移除成员按钮失败: ${errorMessage(err)}`);
  }
  waitGoogleFamilyReturnToDetails(node, '/family/remove/');
}

export function removeGoogleFamilyJoinedMember(
  node: ControlNode,
  link: GoogleFamilyMemberLink,
  raptRef: { value: string },
): void {
  if (raptRef.value.trim()) {
    const targetURL = appendGoogleQueryParam(link.removeUrl, 'rapt', raptRef.value.trim());
    try {
      openGoogleURLWithNetworkProtocolRetry(node, targetURL);
    } catch (err) {
      throw new Error(`打开移除成员确认页失败: ${errorMessage(err)}`);
    }
  } else {
    let btnSel = '';
    try {
      btnSel = findVisibleGoogleFamilyRemoveButton(node, false);
    } catch (err) {
      throw new Error(`查找移除成员按钮失败: ${errorMessage(err)}`);
    }
    if (!btnSel) throw new Error('成员详情页未找到移除成员按钮');
    try {
      browserClick({ selector: btnSel, method: 'human' }, node);
    } catch (err) {
      throw new Error(`点击移除成员按钮失败: ${errorMessage(err)}`);
    }
  }
  resolveGoogleFamilyRemoveReauthIfNeeded(node, link.removeUrl, raptRef);
  confirmGoogleFamilyRemovePage(node, link.removeUrl, raptRef);
}

export function cancelGoogleFamilyPendingInvitation(
  node: ControlNode,
  link: GoogleFamilyMemberLink,
  raptRef: { value: string },
): void {
  let btnSel = '';
  try {
    btnSel = findVisibleGoogleFamilyRemoveButton(node, true);
  } catch (err) {
    throw new Error(`查找取消邀请按钮失败: ${errorMessage(err)}`);
  }
  if (!btnSel) throw new Error('邀请详情页未找到取消邀请按钮');
  try {
    browserClick({ selector: btnSel, method: 'human' }, node);
  } catch (err) {
    throw new Error(`点击取消邀请按钮失败: ${errorMessage(err)}`);
  }

  interface CancelObs {
    done: boolean;
    returnedList: boolean;
    onRemovePage: boolean;
    needsReauth: boolean;
    dialogBtn: string;
    rejected: string;
  }
  const navRefreshed = { value: false };
  const confirmDialogSelectors = [
    '[role="dialog"] button[data-mdc-dialog-action="ok"]',
    '[role="alertdialog"] button[data-mdc-dialog-action="ok"]',
    '[role="dialog"] button[data-mdc-dialog-button-default="true"]',
    '[role="alertdialog"] button[data-mdc-dialog-button-default="true"]',
  ];
  let res;
  try {
    res = runBrowserTransition<CancelObs>(
      { timeoutMs: 20_000 },
      () => {
        const st = getGoogleBrowserState(node, navRefreshed);
        if (String(st.pendingUrl ?? '').trim()) {
          return {
            done: false,
            returnedList: false,
            onRemovePage: false,
            needsReauth: false,
            dialogBtn: '',
            rejected: '',
          };
        }
        const curURL = String(st.url ?? '').trim();
        const lowerURL = curURL.toLowerCase();
        if (lowerURL.includes('/family/details')) {
          return {
            done: true,
            returnedList: true,
            onRemovePage: false,
            needsReauth: false,
            dialogBtn: '',
            rejected: '',
          };
        }
        if (lowerURL.includes('/family/remove/')) {
          return {
            done: true,
            returnedList: false,
            onRemovePage: true,
            needsReauth: false,
            dialogBtn: '',
            rejected: '',
          };
        }
        if (isGoogleAccountsHost(curURL)) {
          return {
            done: true,
            returnedList: false,
            onRemovePage: false,
            needsReauth: true,
            dialogBtn: '',
            rejected: '',
          };
        }
        try {
          const submitSel = findVisibleGoogleFamilySubmitSelector(node);
          if (submitSel) {
            return {
              done: true,
              returnedList: false,
              onRemovePage: false,
              needsReauth: false,
              dialogBtn: submitSel,
              rejected: '',
            };
          }
        } catch {
          // ignore
        }
        try {
          const dlgEls = browserQueryElements(
            { selectors: confirmDialogSelectors, visibleOnly: true, enabledOnly: true, max: 6 },
            node,
          );
          const sel = firstPresentSelector(dlgEls, ...confirmDialogSelectors);
          if (sel) {
            return {
              done: true,
              returnedList: false,
              onRemovePage: false,
              needsReauth: false,
              dialogBtn: sel,
              rejected: '',
            };
          }
        } catch {
          // ignore
        }
        const alertText = queryVisibleAlertText(node);
        if (alertText) {
          return {
            done: true,
            returnedList: false,
            onRemovePage: false,
            needsReauth: false,
            dialogBtn: '',
            rejected: alertText,
          };
        }
        return {
          done: false,
          returnedList: false,
          onRemovePage: false,
          needsReauth: false,
          dialogBtn: '',
          rejected: '',
        };
      },
      (obs) => (obs.done ? 'reached' : 'pending'),
    );
  } catch (err) {
    throw new Error(`等待取消家庭邀请结果失败: ${errorMessage(err)}`);
  }

  if (res.observation.rejected) {
    throw new Error(`取消家庭邀请被拒绝: ${res.observation.rejected}`);
  }
  if (res.observation.returnedList) return;
  if (res.observation.needsReauth) {
    resolveGoogleFamilyRemoveReauthIfNeeded(node, link.removeUrl, raptRef);
    confirmGoogleFamilyRemovePage(node, link.removeUrl, raptRef);
    return;
  }
  if (res.observation.onRemovePage) {
    confirmGoogleFamilyRemovePage(node, link.removeUrl, raptRef);
    return;
  }
  if (res.observation.dialogBtn) {
    try {
      browserClick({ selector: res.observation.dialogBtn, method: 'human' }, node);
    } catch (err) {
      throw new Error(`确认取消家庭邀请失败: ${errorMessage(err)}`);
    }
    waitGoogleFamilyReturnToDetails(node, '/family/member/i/');
    return;
  }
  throw new Error('点击取消邀请后页面未发生预期跳转');
}

export function resetRemovedGoogleFamilyMemberState(memberEmail: string, managerEmail: string): void {
  try {
    updateGoogleFamilyStateByEmail(memberEmail, {
      role: ACCOUNT_FAMILY_ROLE_UNJOINED,
      plan: ACCOUNT_FAMILY_PLAN_UNKNOWN,
      fallbackExitGroup: managerEmail,
    });
  } catch (err) {
    appendLog('warn', `回写已移除成员 ${memberEmail} 的账号池家庭状态失败: ${errorMessage(err)}`);
  }
}

export function executeFamilyManagerRemove(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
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

  const rawLines = familyMemberAccountsFromModuleConfig(taskModuleConfig(task));
  const parsed = parseFamilyMemberEmailsFromLines(rawLines);
  for (const bad of parsed.invalid) {
    appendLog('warn', `子号列表忽略无效行: ${bad}`);
  }
  const targetSet = new Set<string>();
  const targetOrder: string[] = [];
  for (const email of parsed.emails) {
    if (email.toLowerCase() === managerEmail) {
      appendLog('warn', `子号列表跳过与母号相同的邮箱: ${email}`);
      continue;
    }
    targetSet.add(email);
    targetOrder.push(email);
  }
  const removeAll = rawLines.length === 0;
  if (!removeAll && targetOrder.length === 0) {
    return failedOutcome(new Error('移除成员模式「子号列表」中没有有效的目标成员邮箱'));
  }

  if (removeAll) {
    appendLog('info', `开始检测母号 ${managerEmail} 的家庭组成员（子号列表为空，将移除全部成员与待接受邀请）。`);
  } else {
    appendLog(
      'info',
      `开始检测母号 ${managerEmail} 的家庭组成员（目标移除 ${targetOrder.length} 个指定子号：${targetOrder.join(', ')}）。`,
    );
  }

  let details;
  try {
    details = inspectGoogleFamilyDetails();
  } catch (err) {
    return failedOutcome(err);
  }
  switch (details.kind) {
    case GOOGLE_FAMILY_PAGE.UNJOINED:
      try {
        setGoogleFamilyState(ACCOUNT_FAMILY_ROLE_UNJOINED, '');
      } catch {
        // ignore
      }
      return failedOutcome(new Error(`母号 ${managerEmail} 尚未创建家庭组，无法移除成员`));
    case GOOGLE_FAMILY_PAGE.MEMBER:
      try {
        setGoogleFamilyState(ACCOUNT_FAMILY_ROLE_MEMBER, '');
      } catch {
        // ignore
      }
      return failedOutcome(new Error(`母号 ${managerEmail} 不是家庭管理员，无法移除成员`));
    case GOOGLE_FAMILY_PAGE.MANAGER:
      try {
        setGoogleFamilyState(ACCOUNT_FAMILY_ROLE_MANAGER, managerEmail);
      } catch (err) {
        return failedOutcome(new Error(`写入母号家庭身份失败: ${errorMessage(err)}`));
      }
      break;
    default:
      return failedOutcome(new Error(`无法识别母号 ${managerEmail} 的 Google 家庭组页面状态: ${details.url}`));
  }

  let links: GoogleFamilyMemberLink[];
  try {
    links = collectGoogleFamilyMemberLinks(node);
  } catch (err) {
    return failedOutcome(new Error(`读取家庭组成员列表失败: ${errorMessage(err)}`));
  }
  if (links.length === 0) {
    appendLog('info', `母号 ${managerEmail} 家庭组当前无可移除成员。`);
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: '家庭组无可移除成员',
      signal: SIGNAL_COMPLETE_REQUIRED,
    };
  }

  const removedMembers: string[] = [];
  const canceledInvites: string[] = [];
  const matchedTargets = new Set<string>();
  const failedItems: string[] = [];
  const raptRef = { value: '' };

  for (const link of links) {
    if (!removeAll && matchedTargets.size >= targetSet.size) break;
    let detailInfo: GoogleFamilyMemberDetailInfo;
    try {
      detailInfo = inspectGoogleFamilyMemberDetail(node, link, managerEmail);
    } catch (inspectErr) {
      failedItems.push(`${link.id}(${errorMessage(inspectErr)})`);
      appendLog('warn', `读取成员详情页 ${link.detailUrl} 失败: ${errorMessage(inspectErr)}`);
      continue;
    }
    if (detailInfo.isManagerSelf) continue;
    const memberLabel = firstNonEmptyString(detailInfo.email, link.id);
    if (!removeAll) {
      if (!detailInfo.email || !targetSet.has(detailInfo.email)) continue;
      matchedTargets.add(detailInfo.email);
    }
    if (detailInfo.kind === GOOGLE_FAMILY_LINK_KIND.INVITATION) {
      appendLog('info', `正在取消母号 ${managerEmail} 对 ${memberLabel} 的待接受家庭邀请。`);
      try {
        cancelGoogleFamilyPendingInvitation(node, link, raptRef);
      } catch (cancelErr) {
        failedItems.push(`${memberLabel}(${errorMessage(cancelErr)})`);
        appendLog('warn', `取消家庭邀请 ${memberLabel} 失败: ${errorMessage(cancelErr)}`);
        continue;
      }
      canceledInvites.push(memberLabel);
      appendLog('info', `已取消对 ${memberLabel} 的待接受家庭邀请。`);
      continue;
    }

    appendLog('info', `正在从母号 ${managerEmail} 的家庭组中移除成员 ${memberLabel}。`);
    try {
      removeGoogleFamilyJoinedMember(node, link, raptRef);
    } catch (removeErr) {
      failedItems.push(`${memberLabel}(${errorMessage(removeErr)})`);
      appendLog('warn', `移除家庭成员 ${memberLabel} 失败: ${errorMessage(removeErr)}`);
      continue;
    }
    removedMembers.push(memberLabel);
    if (detailInfo.email) {
      resetRemovedGoogleFamilyMemberState(detailInfo.email, managerEmail);
    }
    appendLog('info', `已从母号 ${managerEmail} 的家庭组中移除成员 ${memberLabel}。`);
  }

  const missingTargets: string[] = [];
  if (!removeAll) {
    for (const email of targetOrder) {
      if (!matchedTargets.has(email)) missingTargets.push(email);
    }
    if (missingTargets.length > 0) {
      appendLog(
        'warn',
        `以下目标子号未在母号 ${managerEmail} 的当前家庭组中找到（可能已不在组内）：${missingTargets.join(', ')}。`,
      );
    }
  }

  const totalRemoved = removedMembers.length + canceledInvites.length;
  const summary = `移除成员完成：母号=${managerEmail}，已移除成员=${removedMembers.length}，已取消邀请=${canceledInvites.length}，未找到=${missingTargets.length}，失败=${failedItems.length}`;
  appendLog('info', `${summary}。`);

  if (failedItems.length > 0 && totalRemoved === 0) {
    return failedOutcome(new Error(`${summary}（详情：${failedItems.join('; ')}）`));
  }
  if (failedItems.length > 0) {
    return {
      status: 'complete',
      resultCode: 'exception',
      resultMessage: summary,
      signal: SIGNAL_COMPLETE_REQUIRED,
    };
  }
  return {
    status: 'complete',
    resultCode: 'success',
    resultMessage: summary,
    signal: SIGNAL_COMPLETE_REQUIRED,
  };
}
