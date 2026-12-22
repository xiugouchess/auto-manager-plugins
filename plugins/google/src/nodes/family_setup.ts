import type { NodeOutcome, NodeRequest } from '@am/sdk';
type NodeHandler = (req: NodeRequest) => NodeOutcome;
import {
  browserClick,
  browserExecuteAction,
  browserFill,
  browserGetHTML,
  browserQueryElements,
  type BrowserElement,
  type BrowserState,
  type ControlNode,
} from '@am/compat';
import { parseFamilyMemberEmailsFromLines } from '../config/batch_preflight.ts';
import {
  familyExecutionRange,
  familyJoinFailureModeFromModuleConfig,
  familyMemberAccountsFromModuleConfig,
} from '../config/manual_add_account.ts';
import {
  ACCOUNT_FAMILY_ROLE_MANAGER,
  ACCOUNT_FAMILY_ROLE_MEMBER,
  ACCOUNT_GMAIL_STATUS_BANNED,
  ACCOUNT_RISK_STATUS_NORMAL,
  FAMILY_EXECUTION_RANGE_MANAGER,
  FAMILY_JOIN_FAILURE_MODE_OFF,
  MAX_FAMILY_MEMBER_COUNT,
  NODE_FILL_IDENTIFIER,
  NODE_FILL_PASSWORD,
  NODE_HANDLE_TWO_FACTOR,
  NODE_LOGIN_SUCCESS,
  NODE_OPEN_LOGIN_PAGE,
  POOL,
  SIGNAL_COMPLETE_REQUIRED,
  SIGNAL_FAILED,
  SIGNAL_FAMILY_MEMBERS_JOIN_REQUIRED,
  SIGNAL_IDENTIFIER_REQUIRED,
  SIGNAL_LOGGED_IN,
  SIGNAL_PASSWORD_REQUIRED,
  SIGNAL_RETRY_LOGIN_REQUIRED,
  SIGNAL_TWO_FACTOR_REQUIRED,
} from '../contract.ts';
import {
  appendLog,
  asTask,
  clearRuntimeResources,
  errorMessage,
  failedOutcome,
  finalizeProxy,
  firstNonEmptyString,
  getAccountBinding,
  googleAccountRef,
  googleAccountRuntime,
  initGoogleBrowserNode,
  requireBrowserNode,
  resolveProxyForTask,
  saveAndReleaseBrowser,
  saveGoogleBrowserLoginAccount,
  setAccountBinding,
  setBrowserNode,
  setGoogleFamilyState,
  setGoogleFamilyStateWithOptions,
  setGoogleGmailStatus,
  setGoogleRiskStatus,
  setProxyBinding,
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
  taskModuleConfig,
  withScopedRuntimeState,
  type AccountPoolBinding,
  type RuntimeTask,
} from '../runtime.ts';
import { firstPresentSelector } from './login_challenge_actions.ts';
import {
  GOOGLE_LOGIN_PAGE,
  isGoogleAccountsHost,
  waitGoogleLoginPage,
} from './login_page_probe.ts';
import {
  openGoogleMaintenancePage,
  resolveGoogleMaintenanceIdentityChallenge,
  waitGoogleMaintenanceNavigationCommitted,
} from './maintenance.ts';
import { getGoogleBrowserState, openGoogleURLWithNetworkProtocolRetry } from './navigation_error.ts';
import { executeOpenLoginPage } from './open_login_page.ts';
import { executeFillIdentifier } from './fill_identifier.ts';
import { executeFillPassword } from './fill_password.ts';
import { executeHandleTwoFactor } from './handle_two_factor.ts';
import { ERR_GOOGLE_GMAIL_BANNED, isGoogleGmailBannedURL } from './protocol_family_gmail.ts';
import {
  GOOGLE_FAMILY_PAGE,
  parseGoogleFamilyInvitationCompleteHTML,
  summarizeGoogleFamilyRejectedInvites,
  type GoogleFamilyDetailsKind,
} from './protocol_family_overview.ts';
import {
  familyRoleDisplayLabel,
  filterGoogleFamilyInviteBlockedEmails,
  getOrCreateFamilyMemberQueue,
  setFamilyRunPlan,
  takeFamilyRunPlan,
  type GoogleFamilyMemberCandidate,
  type GoogleFamilyRunPlan,
} from './family_queue.ts';
import {
  ensureManagerPlayRegionRecorded,
  lookupGoogleAccountPlayRegion,
  normalizeCachedFamilyJoinURL,
  recoverAndRetryGoogleFamilyJoin,
} from './family_payments.ts';
import { runBrowserTransition } from './transition.ts';

const GOOGLE_FAMILY_DETAILS_URL = 'https://myaccount.google.com/family/details';
const GOOGLE_FAMILY_CREATE_URL = 'https://myaccount.google.com/family/create';
const GOOGLE_FAMILY_CREATE_CONFIRM_URL = 'https://myaccount.google.com/family/createconfirmation';
const GOOGLE_FAMILY_INVITE_MEMBERS_URL = 'https://myaccount.google.com/family/invitemembers';
const GOOGLE_GMAIL_FAMILY_SEARCH_URL = 'https://mail.google.com/mail/u/0/#search/from:families-noreply@google.com';

const GOOGLE_FAMILY_INVITE_OPTION_WAIT_MS = 2_000;
const GOOGLE_FAMILY_INVITE_CHIP_WAIT_MS = 2_000;

export interface GoogleFamilyDetailsState {
  kind: GoogleFamilyDetailsKind;
  remainingSlots: number;
  memberCount: number;
  hasInviteLink: boolean;
  onInvitePage: boolean;
  url: string;
}

export interface GoogleFamilyMemberJoinResult {
  alreadyInFamily: boolean;
  detectedRole: string;
}

const GOOGLE_FAMILY_SUBMIT_BUTTON_SELECTORS = [
  'form:not([role="search"]) button[type="submit"]',
  'main button[type="submit"]',
  '[role="main"] button[type="submit"]',
  'button[type="submit"]',
];

export function queryVisibleAlertText(node: ControlNode): string {
  try {
    const els = browserQueryElements({ selector: '[role="alert"]', visibleOnly: true, max: 5 }, node);
    return els.map((el) => String(el.text ?? '').trim()).filter(Boolean).join(' | ');
  } catch {
    return '';
  }
}

export function queryGoogleFamilyRejectionEvidence(node: ControlNode): string {
  try {
    const dlgEls = browserQueryElements(
      { selector: '[role="dialog"], [role="alertdialog"]', visibleOnly: true, max: 3 },
      node,
    );
    if (dlgEls.length > 0) {
      const text = String(dlgEls[0].text ?? '').trim();
      return text || 'Google 弹出拒绝提示对话框';
    }
  } catch {
    // ignore
  }
  const alertText = queryVisibleAlertText(node);
  return alertText || '';
}

export function findVisibleGoogleFamilySubmitSelector(node: ControlNode): string {
  const els = browserQueryElements(
    { selectors: GOOGLE_FAMILY_SUBMIT_BUTTON_SELECTORS, visibleOnly: true, enabledOnly: true, max: 10 },
    node,
  );
  return firstPresentSelector(els, ...GOOGLE_FAMILY_SUBMIT_BUTTON_SELECTORS);
}

export function extractGoogleFamilyInlineRejectionEvidence(
  node: ControlNode,
  state: BrowserState,
): string {
  const evidence = queryGoogleFamilyRejectionEvidence(node);
  if (evidence) return evidence;
  try {
    const headings = browserQueryElements(
      { selector: 'main h1, main h2, [role="main"] h1, [role="main"] h2, h1, h2', visibleOnly: true, max: 5 },
      node,
    );
    if (headings.length > 0) {
      const seen = new Set<string>();
      const parts: string[] = [];
      for (const el of headings) {
        const text = String(el.text ?? '').trim();
        if (!text || seen.has(text)) continue;
        seen.add(text);
        parts.push(text);
      }
      if (parts.length > 0) return parts.join(' | ');
    }
  } catch {
    // ignore
  }
  const text = String(state.text ?? '').trim().split(/\s+/).join(' ');
  return text.length > 240 ? `${text.slice(0, 240)}...` : text;
}

function extractRemainingFamilySlots(inviteElements: BrowserElement[], memberCount: number): number {
  if (inviteElements.length === 0) return 0;
  for (const elem of inviteElements) {
    for (const candidate of [String(elem.ariaLabel ?? ''), String(elem.text ?? '')]) {
      const m = /\((\d+)/.exec(candidate);
      if (m && m[1]) {
        const n = Number.parseInt(m[1], 10);
        if (Number.isFinite(n) && n >= 0) return n;
      }
    }
  }
  const otherMembers = Math.max(0, memberCount - 1);
  return Math.max(0, MAX_FAMILY_MEMBER_COUNT - otherMembers);
}

export function probeGoogleFamilyDetailsOnce(
  node: ControlNode,
  navRefreshed: { value: boolean },
): GoogleFamilyDetailsState {
  const browserState = getGoogleBrowserState(node, navRefreshed);
  const curURL = String(browserState.url ?? '');
  if (String(browserState.pendingUrl ?? '').trim()) {
    return {
      kind: GOOGLE_FAMILY_PAGE.UNKNOWN,
      remainingSlots: 0,
      memberCount: 0,
      hasInviteLink: false,
      onInvitePage: false,
      url: curURL,
    };
  }
  if (curURL.toLowerCase().includes('/family/create')) {
    return {
      kind: GOOGLE_FAMILY_PAGE.UNJOINED,
      remainingSlots: 0,
      memberCount: 0,
      hasInviteLink: false,
      onInvitePage: false,
      url: curURL,
    };
  }

  const deleteEls = browserQueryElements({ selector: 'a[href*="family/delete"]', visibleOnly: true, max: 5 }, node);
  const leaveEls = browserQueryElements({ selector: 'a[href*="family/leave"]', visibleOnly: true, max: 5 }, node);
  const createEls = browserQueryElements({ selector: 'a[href*="family/create"]', visibleOnly: true, max: 5 }, node);
  const memberEls = browserQueryElements({ selector: 'a[href*="family/member"]', visibleOnly: true, max: 10 }, node);
  const inviteEls = browserQueryElements(
    { selector: 'a[href*="family/invitemembers"]', visibleOnly: true, max: 5 },
    node,
  );

  const result: GoogleFamilyDetailsState = {
    kind: GOOGLE_FAMILY_PAGE.UNKNOWN,
    remainingSlots: 0,
    memberCount: memberEls.length,
    hasInviteLink: inviteEls.length > 0,
    onInvitePage: false,
    url: curURL,
  };

  const hasExistingFamily = deleteEls.length > 0 || leaveEls.length > 0 || memberEls.length > 0;
  if (!hasExistingFamily) {
    if (createEls.length > 0) result.kind = GOOGLE_FAMILY_PAGE.UNJOINED;
    return result;
  }
  if (deleteEls.length > 0) {
    result.kind = GOOGLE_FAMILY_PAGE.MANAGER;
    result.remainingSlots = extractRemainingFamilySlots(inviteEls, result.memberCount);
    return result;
  }
  result.kind = GOOGLE_FAMILY_PAGE.MEMBER;
  return result;
}

export function inspectGoogleFamilyDetails(): GoogleFamilyDetailsState {
  const { node, probe, page } = openGoogleMaintenancePage(GOOGLE_FAMILY_DETAILS_URL);
  if (page !== GOOGLE_LOGIN_PAGE.COMPLETE) {
    const { identityException: blocked } = resolveGoogleMaintenanceIdentityChallenge(node, probe, page);
    if (blocked) {
      throw new Error('打开 Google 家庭组页面触发身份验证拦截');
    }
    try {
      openGoogleURLWithNetworkProtocolRetry(node, GOOGLE_FAMILY_DETAILS_URL);
    } catch (err) {
      throw new Error(`重新打开 Google 家庭组页面失败: ${errorMessage(err)}`);
    }
    waitGoogleMaintenanceNavigationCommitted(node, GOOGLE_FAMILY_DETAILS_URL);
  }
  const navRefreshed = { value: false };
  const transition = runBrowserTransition<GoogleFamilyDetailsState>(
    { timeoutMs: 20_000 },
    () => probeGoogleFamilyDetailsOnce(node, navRefreshed),
    (state) => (state.kind !== GOOGLE_FAMILY_PAGE.UNKNOWN ? 'reached' : 'pending'),
  );
  return transition.observation;
}

export function createGoogleFamilyGroup(): GoogleFamilyDetailsState {
  const node = requireBrowserNode();
  const navRefreshed = { value: false };
  let curState: BrowserState;
  try {
    curState = getGoogleBrowserState(node, navRefreshed);
  } catch (err) {
    throw new Error(`读取创建家庭组前页面状态失败: ${errorMessage(err)}`);
  }
  if (!String(curState.url ?? '').toLowerCase().includes('/family/create')) {
    try {
      openGoogleURLWithNetworkProtocolRetry(node, GOOGLE_FAMILY_CREATE_URL);
    } catch (err) {
      throw new Error(`打开创建家庭组介绍页失败: ${errorMessage(err)}`);
    }
    waitGoogleMaintenanceNavigationCommitted(node, GOOGLE_FAMILY_CREATE_URL);
  }

  let confirmLinkRes;
  try {
    confirmLinkRes = runBrowserTransition<boolean>(
      { timeoutMs: 8_000 },
      () => {
        const st = getGoogleBrowserState(node, navRefreshed);
        if (String(st.url ?? '').toLowerCase().includes('/family/createconfirmation')) return true;
        return (
          browserQueryElements(
            { selector: 'a[href*="createconfirmation"]', visibleOnly: true, enabledOnly: true, max: 3 },
            node,
          ).length > 0
        );
      },
      (ready) => (ready ? 'reached' : 'pending'),
    );
  } catch (err) {
    throw new Error(`等待创建家庭组入口链接失败: ${errorMessage(err)}`);
  }

  try {
    curState = getGoogleBrowserState(node, navRefreshed);
  } catch (err) {
    throw new Error(`读取创建家庭组介绍页状态失败: ${errorMessage(err)}`);
  }

  if (!String(curState.url ?? '').toLowerCase().includes('/family/createconfirmation')) {
    const waitConfirmURL = (timeoutMs: number): boolean => {
      const res = runBrowserTransition<boolean>(
        { timeoutMs },
        () => {
          const st = getGoogleBrowserState(node, navRefreshed);
          if (String(st.pendingUrl ?? '').trim()) return false;
          return String(st.url ?? '').toLowerCase().includes('/family/createconfirmation');
        },
        (reached) => (reached ? 'reached' : 'pending'),
      );
      return Boolean(res.matched && res.observation);
    };

    let reachedConfirm = false;
    if (confirmLinkRes.observation) {
      try {
        browserClick({ selector: 'a[href*="createconfirmation"]', method: 'human' }, node);
        reachedConfirm = waitConfirmURL(6_000);
      } catch {
        reachedConfirm = false;
      }
    }
    if (!reachedConfirm) {
      try {
        openGoogleURLWithNetworkProtocolRetry(node, GOOGLE_FAMILY_CREATE_CONFIRM_URL);
      } catch (err) {
        throw new Error(`打开创建家庭组确认页失败: ${errorMessage(err)}`);
      }
      try {
        reachedConfirm = waitConfirmURL(15_000);
      } catch (err) {
        throw new Error(`等待创建家庭组确认页提交失败: ${errorMessage(err)}`);
      }
      if (!reachedConfirm) {
        let latestURL = '';
        try {
          latestURL = String(getGoogleBrowserState(node, navRefreshed).url ?? '');
        } catch {
          latestURL = '';
        }
        throw new Error(`未能进入创建家庭组确认页（当前页面:${latestURL}）`);
      }
    }
  }

  interface ConfirmBtnObs {
    selector: string;
    rejected: string;
  }
  let btnRes;
  try {
    btnRes = runBrowserTransition<ConfirmBtnObs>(
      { timeoutMs: 25_000 },
      () => {
        getGoogleBrowserState(node, navRefreshed);
        const reason = queryGoogleFamilyRejectionEvidence(node);
        if (reason) return { selector: '', rejected: reason };
        return { selector: findVisibleGoogleFamilySubmitSelector(node), rejected: '' };
      },
      (obs) => (obs.rejected || obs.selector ? 'reached' : 'pending'),
    );
  } catch (err) {
    throw new Error(`等待创建家庭组确认按钮就绪失败: ${errorMessage(err)}`);
  }
  if (btnRes.observation.rejected) {
    throw new Error(`创建家庭组被 Google 拒绝: ${btnRes.observation.rejected}`);
  }
  if (!btnRes.observation.selector) {
    throw new Error('创建家庭组确认页未出现可点击的提交按钮');
  }
  try {
    browserClick({ selector: btnRes.observation.selector, method: 'human' }, node);
  } catch (err) {
    throw new Error(`点击确认创建家庭组失败: ${errorMessage(err)}`);
  }

  interface CreateConfirmResult {
    done: boolean;
    landedUrl: string;
    dialogError: string;
  }
  const confirmNavRefreshed = { value: false };
  let confirmRes;
  try {
    confirmRes = runBrowserTransition<CreateConfirmResult>(
      { timeoutMs: 25_000 },
      () => {
        const state = getGoogleBrowserState(node, confirmNavRefreshed);
        if (String(state.pendingUrl ?? '').trim()) return { done: false, landedUrl: '', dialogError: '' };
        const curURL = String(state.url ?? '');
        if (!curURL.toLowerCase().includes('/family/createconfirmation')) {
          return { done: true, landedUrl: curURL, dialogError: '' };
        }
        const reason = queryGoogleFamilyRejectionEvidence(node);
        if (reason) return { done: true, landedUrl: '', dialogError: reason };
        return { done: false, landedUrl: '', dialogError: '' };
      },
      (res) => (res.done ? 'reached' : 'pending'),
    );
  } catch (err) {
    throw new Error(`等待创建家庭组确认结果失败: ${errorMessage(err)}`);
  }
  if (confirmRes.observation.dialogError) {
    throw new Error(`创建家庭组被 Google 拒绝: ${confirmRes.observation.dialogError}`);
  }
  if (confirmRes.observation.landedUrl.toLowerCase().includes('/family/invitemembers')) {
    return {
      kind: GOOGLE_FAMILY_PAGE.MANAGER,
      remainingSlots: MAX_FAMILY_MEMBER_COUNT,
      memberCount: 1,
      hasInviteLink: true,
      onInvitePage: true,
      url: confirmRes.observation.landedUrl,
    };
  }
  if (!confirmRes.observation.landedUrl.trim()) {
    throw new Error('提交创建家庭组确认按钮后页面未跳转离开确认页');
  }

  let details: GoogleFamilyDetailsState;
  try {
    details = inspectGoogleFamilyDetails();
  } catch (err) {
    throw new Error(`创建家庭组后复查状态失败: ${errorMessage(err)}`);
  }
  if (details.kind !== GOOGLE_FAMILY_PAGE.MANAGER) {
    throw new Error(`提交创建家庭组后仍未成为管理员（当前状态:${details.kind}，页面:${details.url}）`);
  }
  return details;
}

interface GoogleFamilyPageInviteResult {
  sent: string[];
  rejected: Record<string, string>;
  perEmailKnown: boolean;
  rejectReason: string;
}

function inviteGoogleFamilyMembersOnPageDetailed(
  memberEmails: string[],
  alreadyOnInvitePage: boolean,
): { result: GoogleFamilyPageInviteResult; fatalErr?: unknown } {
  if (memberEmails.length === 0) {
    return { result: { sent: [], rejected: {}, perEmailKnown: false, rejectReason: '' } };
  }
  let node: ControlNode;
  if (alreadyOnInvitePage) {
    node = requireBrowserNode();
  } else {
    const opened = openGoogleMaintenancePage(GOOGLE_FAMILY_INVITE_MEMBERS_URL);
    node = opened.node;
    if (opened.page !== GOOGLE_LOGIN_PAGE.COMPLETE) {
      const { identityException: blocked } = resolveGoogleMaintenanceIdentityChallenge(node, opened.probe, opened.page);
      if (blocked) throw new Error('打开邀请成员页面触发身份验证拦截');
      try {
        openGoogleURLWithNetworkProtocolRetry(node, GOOGLE_FAMILY_INVITE_MEMBERS_URL);
      } catch (err) {
        throw new Error(`重新打开邀请成员页面失败: ${errorMessage(err)}`);
      }
      waitGoogleMaintenanceNavigationCommitted(node, GOOGLE_FAMILY_INVITE_MEMBERS_URL);
    }
  }

  const recipientInputSelector = '[role="listbox"] input[role="combobox"]';
  try {
    runBrowserTransition<boolean>(
      { timeoutMs: 15_000 },
      () => browserQueryElements({ selector: recipientInputSelector, visibleOnly: true, max: 3 }, node).length > 0,
      (ready) => (ready ? 'reached' : 'pending'),
    );
  } catch (err) {
    throw new Error(`等待家庭邀请邮箱输入框失败: ${errorMessage(err)}`);
  }

  const readComboboxValue = (): string => {
    try {
      const els = browserQueryElements({ selector: recipientInputSelector, visibleOnly: true, max: 3 }, node);
      return els.length > 0 ? String(els[0].value ?? '').trim() : '';
    } catch {
      return '';
    }
  };

  for (const memberEmail of memberEmails) {
    if (readComboboxValue()) {
      try {
        browserFill(recipientInputSelector, '', node);
      } catch {
        // ignore
      }
    }
    try {
      browserClick({ selector: recipientInputSelector, method: 'human' }, node);
    } catch (err) {
      throw new Error(`聚焦家庭邀请邮箱输入框失败: ${errorMessage(err)}`);
    }
    try {
      browserExecuteAction('type_text', { text: memberEmail }, 15_000, node);
    } catch {
      try {
        browserFill(recipientInputSelector, memberEmail, node);
      } catch (err) {
        throw new Error(`填写家庭邀请邮箱失败: ${errorMessage(err)}`);
      }
    }

    interface InviteDetectObs {
      hasOption: boolean;
      inputCleared: boolean;
    }
    let optObs: InviteDetectObs = { hasOption: false, inputCleared: false };
    try {
      optObs = runBrowserTransition<InviteDetectObs>(
        { timeoutMs: GOOGLE_FAMILY_INVITE_OPTION_WAIT_MS },
        () => {
          const opts = browserQueryElements({ selector: '[role="option"]', visibleOnly: true, max: 3 }, node);
          return { hasOption: opts.length > 0, inputCleared: readComboboxValue() === '' };
        },
        (obs) => (obs.hasOption || obs.inputCleared ? 'reached' : 'pending'),
      ).observation;
    } catch {
      // ignore timeout
    }

    if (!optObs.inputCleared || optObs.hasOption) {
      if (optObs.hasOption) {
        try {
          browserClick({ selector: '[role="option"]', method: 'human' }, node);
        } catch {
          // ignore
        }
      } else {
        try {
          browserExecuteAction('press_key', { key: 'Enter' }, 10_000, node);
        } catch {
          // ignore
        }
      }
      let retriedEnter = false;
      let retriedOptionClick = optObs.hasOption;
      try {
        runBrowserTransition<boolean>(
          { timeoutMs: GOOGLE_FAMILY_INVITE_CHIP_WAIT_MS },
          () => {
            const opts = browserQueryElements({ selector: '[role="option"]', visibleOnly: true, max: 3 }, node);
            const curVal = readComboboxValue();
            if (opts.length === 0 && curVal === '') return true;
            if (opts.length > 0 && !retriedOptionClick) {
              try {
                browserClick({ selector: '[role="option"]', method: 'human' }, node);
              } catch {
                // ignore
              }
              retriedOptionClick = true;
              return false;
            }
            if (curVal && !retriedEnter) {
              try {
                browserExecuteAction('press_key', { key: 'Enter' }, 10_000, node);
              } catch {
                // ignore
              }
              retriedEnter = true;
              return false;
            }
            return false;
          },
          (committed) => (committed ? 'reached' : 'pending'),
        );
      } catch {
        // ignore timeout
      }
    }
  }

  let optionClicked = false;
  let submitSelector = '';
  try {
    submitSelector = runBrowserTransition<string>(
      { timeoutMs: 8_000 },
      () => {
        const sel = findVisibleGoogleFamilySubmitSelector(node);
        if (sel) return sel;
        if (!optionClicked) {
          try {
            const opts = browserQueryElements({ selector: '[role="option"]', visibleOnly: true, max: 5 }, node);
            if (opts.length > 0) {
              browserClick({ selector: '[role="option"]', method: 'human' }, node);
              optionClicked = true;
            }
          } catch {
            // ignore
          }
        }
        return '';
      },
      (sel) => (sel ? 'reached' : 'pending'),
    ).observation;
  } catch {
    submitSelector = '';
  }

  if (!submitSelector) {
    const alertText = queryVisibleAlertText(node);
    return {
      result: {
        sent: [],
        rejected: {},
        perEmailKnown: false,
        rejectReason: alertText || '邀请提交按钮未启用（邮箱未被收件人组件确认）',
      },
    };
  }

  try {
    browserClick({ selector: submitSelector, method: 'human' }, node);
  } catch (err) {
    throw new Error(`点击发送家庭邀请按钮失败: ${errorMessage(err)}`);
  }

  const allNormalized = memberEmails.map((a) => String(a ?? '').trim().toLowerCase());
  interface InviteOutcome {
    done: boolean;
    result: GoogleFamilyPageInviteResult;
    fatalErr?: unknown;
  }
  const inviteNavRefreshed = { value: false };
  let outcomeRes;
  try {
    outcomeRes = runBrowserTransition<InviteOutcome>(
      { timeoutMs: 20_000 },
      () => {
        const state = getGoogleBrowserState(node, inviteNavRefreshed);
        if (String(state.pendingUrl ?? '').trim()) {
          return {
            done: false,
            result: { sent: [], rejected: {}, perEmailKnown: false, rejectReason: '' },
          };
        }
        const lowerURL = String(state.url ?? '').toLowerCase();
        if (lowerURL.includes('/family/invitationcomplete')) {
          const pageHTML = browserGetHTML(0, node);
          if (!pageHTML.trim()) {
            return {
              done: true,
              result: { sent: allNormalized, rejected: {}, perEmailKnown: false, rejectReason: '' },
            };
          }
          const parsed = parseGoogleFamilyInvitationCompleteHTML(pageHTML);
          if (!parsed.mounted) {
            return {
              done: false,
              result: { sent: [], rejected: {}, perEmailKnown: false, rejectReason: '' },
            };
          }
          const rejected = { ...parsed.rejected };
          if (parsed.unattributedReason && Object.keys(rejected).length === 0) {
            for (const addr of allNormalized) rejected[addr] = parsed.unattributedReason;
          }
          const sent = allNormalized.filter((addr) => !(addr in rejected));
          const res: GoogleFamilyPageInviteResult = {
            sent,
            rejected,
            perEmailKnown: true,
            rejectReason: Object.keys(rejected).length > 0 ? summarizeGoogleFamilyRejectedInvites(rejected) : '',
          };
          return { done: true, result: res, fatalErr: parsed.limitErr ?? undefined };
        }
        if (!lowerURL.includes('/family/invitemembers')) {
          return {
            done: true,
            result: { sent: allNormalized, rejected: {}, perEmailKnown: false, rejectReason: '' },
          };
        }
        const alertText = queryVisibleAlertText(node);
        if (alertText) {
          return {
            done: true,
            result: { sent: [], rejected: {}, perEmailKnown: false, rejectReason: alertText },
          };
        }
        try {
          const dlgs = browserQueryElements(
            { selector: '[role="dialog"], [role="alertdialog"]', visibleOnly: true, max: 3 },
            node,
          );
          if (dlgs.length > 0) {
            const reason = String(dlgs[0].text ?? '').trim() || 'Google 拒绝发送家庭邀请';
            return {
              done: true,
              result: { sent: [], rejected: {}, perEmailKnown: false, rejectReason: reason },
            };
          }
        } catch {
          // ignore
        }
        return {
          done: false,
          result: { sent: [], rejected: {}, perEmailKnown: false, rejectReason: '' },
        };
      },
      (res) => (res.done ? 'reached' : 'pending'),
    );
  } catch (err) {
    throw new Error(`等待发送家庭邀请结果超时: ${errorMessage(err)}`);
  }

  return {
    result: outcomeRes.observation.result,
    fatalErr: outcomeRes.observation.fatalErr,
  };
}

export function inviteGoogleFamilyEmailsBatch(
  managerEmail: string,
  targetEmails: string[],
  alreadyOnInvitePage: boolean,
): { sent: string[]; rejected: Record<string, string> } {
  if (targetEmails.length === 0) return { sent: [], rejected: {} };
  const rejected: Record<string, string> = {};
  appendLog(
    'info',
    `母号 ${managerEmail} 正在一次性向 ${targetEmails.length} 个子号发送家庭邀请：${targetEmails.join(', ')}。`,
  );
  const { result: pageRes, fatalErr } = inviteGoogleFamilyMembersOnPageDetailed(
    targetEmails,
    alreadyOnInvitePage,
  );
  for (const [addr, reason] of Object.entries(pageRes.rejected)) {
    rejected[addr] = reason;
    appendLog('warn', `向子号 ${addr} 发送家庭邀请被拒绝（${reason}）。`);
  }
  if (fatalErr) throw fatalErr;
  if (pageRes.perEmailKnown) return { sent: pageRes.sent, rejected };
  if (pageRes.sent.length === targetEmails.length) {
    return { sent: [...targetEmails], rejected };
  }
  if (targetEmails.length === 1) {
    const addr = targetEmails[0].trim().toLowerCase();
    rejected[addr] = pageRes.rejectReason;
    appendLog('warn', `向子号 ${targetEmails[0]} 发送家庭邀请被拒绝（${pageRes.rejectReason}）。`);
    return { sent: [], rejected };
  }

  appendLog(
    'warn',
    `一次性向 ${targetEmails.length} 个子号发送家庭邀请被拒绝（${pageRes.rejectReason}），回退逐个发送以剔除异常子号。`,
  );
  const succeeded: string[] = [];
  for (const email of targetEmails) {
    appendLog('info', `正在逐个向子号 ${email} 发送家庭邀请。`);
    const single = inviteGoogleFamilyMembersOnPageDetailed([email], false);
    for (const [addr, reason] of Object.entries(single.result.rejected)) {
      rejected[addr] = reason;
    }
    if (single.fatalErr) throw single.fatalErr;
    if (single.result.sent.length === 0) {
      const addr = email.trim().toLowerCase();
      const reason =
        single.result.rejectReason || rejected[addr] || 'Google 拒绝发送家庭邀请';
      rejected[addr] = reason;
      appendLog('warn', `向子号 ${email} 发送家庭邀请被拒绝（${reason}），已跳过。`);
      continue;
    }
    succeeded.push(email);
  }
  return { sent: succeeded, rejected };
}

function inviteGoogleFamilyMembersBatch(
  task: RuntimeTask,
  queue: ReturnType<typeof getOrCreateFamilyMemberQueue>,
  managerEmail: string,
  targetCount: number,
  alreadyOnInvitePage: boolean,
): GoogleFamilyMemberCandidate[] {
  const invited: GoogleFamilyMemberCandidate[] = [];
  let onInvitePage = alreadyOnInvitePage;

  while (invited.length < targetCount) {
    const need = targetCount - invited.length;
    const batch: GoogleFamilyMemberCandidate[] = [];
    while (batch.length < need) {
      const claimed = queue.claimNext(task, managerEmail);
      if (!claimed.hasNext || !claimed.candidate) break;
      batch.push(claimed.candidate);
    }
    if (batch.length === 0) {
      appendLog(
        'info',
        `子号队列已消耗完毕，母号 ${managerEmail} 本轮共邀请 ${invited.length}/${targetCount} 个子号。`,
      );
      break;
    }
    const emails = batch.map((c) => c.email);
    const byEmail = new Map(batch.map((c) => [c.email.trim().toLowerCase(), c]));
    appendLog('info', `正在一次性向 ${batch.length} 个子号发送家庭邀请：${emails.join(', ')}。`);
    const { result: pageRes, fatalErr } = inviteGoogleFamilyMembersOnPageDetailed(emails, onInvitePage);
    onInvitePage = false;
    if (fatalErr) throw fatalErr;

    if (pageRes.perEmailKnown) {
      for (const [addr, reason] of Object.entries(pageRes.rejected)) {
        appendLog('warn', `向子号 ${addr} 发送家庭邀请被拒绝（${reason}），跳过并顺延补位。`);
      }
      for (const sentAddr of pageRes.sent) {
        const cand = byEmail.get(sentAddr.trim().toLowerCase());
        if (cand) invited.push(cand);
      }
      if (pageRes.sent.length > 0) {
        appendLog(
          'info',
          `已向 ${pageRes.sent.length}/${batch.length} 个子号发送家庭邀请（进度 ${invited.length}/${targetCount}）。`,
        );
      }
      continue;
    }
    if (pageRes.sent.length === batch.length) {
      invited.push(...batch);
      appendLog(
        'info',
        `已一次性向 ${batch.length} 个子号发送家庭邀请（进度 ${invited.length}/${targetCount}）。`,
      );
      continue;
    }
    if (batch.length === 1) {
      appendLog('warn', `向子号 ${batch[0].email} 发送家庭邀请被拒绝（${pageRes.rejectReason}），跳过并顺延补位。`);
      continue;
    }

    appendLog(
      'warn',
      `一次性向 ${batch.length} 个子号发送家庭邀请被拒绝（${pageRes.rejectReason}），回退逐个发送以剔除异常子号。`,
    );
    for (const candidate of batch) {
      appendLog('info', `正在逐个向子号 ${candidate.email} 发送家庭邀请。`);
      const single = inviteGoogleFamilyMembersOnPageDetailed([candidate.email], false);
      if (single.fatalErr) throw single.fatalErr;
      if (single.result.sent.length === 0) {
        const reason =
          single.result.rejectReason || summarizeGoogleFamilyRejectedInvites(single.result.rejected);
        appendLog('warn', `向子号 ${candidate.email} 发送家庭邀请被拒绝（${reason}），跳过并顺延补位。`);
        continue;
      }
      invited.push(candidate);
      appendLog('info', `已向子号 ${candidate.email} 发送家庭邀请（进度 ${invited.length}/${targetCount}）。`);
    }
  }
  return invited;
}

export function snapshotManagerAccountState(): Record<string, string> {
  const keys = [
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
  ];
  const snap: Record<string, string> = {};
  for (const key of keys) {
    const val = stateValue(key);
    if (val) snap[key] = val;
  }
  return snap;
}

export function buildMemberAccountBinding(member: GoogleFamilyMemberCandidate): AccountPoolBinding {
  let binding: AccountPoolBinding;
  if (member.existing && member.existingAccount && googleAccountRef(member.existingAccount).id) {
    const runtimeAccount = googleAccountRuntime(member.existingAccount);
    if (member.password) runtimeAccount.password = member.password;
    binding = {
      pool: POOL,
      account: runtimeAccount,
    };
    if (member.fromInline) {
      setStateString(STATE_MANUAL_ADD_MODE, 'true');
      setStateString(STATE_MANUAL_ADD_EXISTING, 'true');
      setStateString(STATE_DB_PASSWORD, String(member.existingAccount.password ?? '').trim());
      setStateString(STATE_DB_TWO_FACTOR_SECRET, String(member.existingAccount.twoFactorSecret ?? '').trim());
      setStateString(STATE_DB_RECOVERY_EMAIL, String(member.existingAccount.recoveryEmail ?? '').trim());
      setStateString(STATE_DB_PHONE_NUMBER, String(member.existingAccount.phoneNumber ?? '').trim());
      setStateString(STATE_DB_PHONE_CODE_URL, String(member.existingAccount.phoneCodeUrl ?? '').trim());
    }
  } else {
    binding = {
      pool: POOL,
      account: {
        id: '',
        pool: POOL,
        email: member.email,
        password: member.password,
        status: '',
      },
    };
    setStateString(STATE_MANUAL_ADD_MODE, 'true');
  }
  setStateString(STATE_RECOVERY_EMAIL, member.recoveryEmail);
  setStateString(STATE_TWO_FACTOR_SECRET, member.twoFactorSecret);
  setStateString(STATE_PHONE_NUMBER, member.phoneNumber);
  setStateString(STATE_PHONE_CODE_URL, member.phoneCodeUrl);
  return binding;
}

export function runLoginLoop(
  req: NodeRequest,
  stepHandlers: Record<string, NodeHandler>,
  confirmLogin: () => void,
): void {
  let nodeId: string = NODE_OPEN_LOGIN_PAGE;
  for (let step = 0; step < 12; step++) {
    if (nodeId === NODE_LOGIN_SUCCESS) {
      confirmLogin();
      return;
    }
    const handler = stepHandlers[nodeId];
    if (!handler) {
      throw new Error(`不支持的登录步骤: ${nodeId}`);
    }
    const outcome = handler({ ...req, nodeId });
    if (outcome.status === 'failed' || outcome.signal === SIGNAL_FAILED) {
      const msg = String(outcome.resultMessage ?? '').trim();
      throw new Error(msg || `登录节点 ${nodeId} 失败`);
    }
    if (outcome.status && outcome.status !== 'complete') {
      throw new Error(`登录需要人工干预（${outcome.resultMessage ?? ''}）`);
    }
    switch (outcome.signal) {
      case SIGNAL_IDENTIFIER_REQUIRED:
        nodeId = NODE_FILL_IDENTIFIER;
        break;
      case SIGNAL_PASSWORD_REQUIRED:
        nodeId = NODE_FILL_PASSWORD;
        break;
      case SIGNAL_TWO_FACTOR_REQUIRED:
        nodeId = NODE_HANDLE_TWO_FACTOR;
        break;
      case SIGNAL_RETRY_LOGIN_REQUIRED:
        nodeId = NODE_OPEN_LOGIN_PAGE;
        break;
      case SIGNAL_LOGGED_IN:
        nodeId = NODE_LOGIN_SUCCESS;
        break;
      default:
        throw new Error(`登录节点 ${nodeId} 返回未预期信号: ${outcome.signal ?? ''}`);
    }
  }
  throw new Error('登录流转次数超限');
}

function runGoogleMemberBrowserLogin(req: NodeRequest, task: RuntimeTask): void {
  runLoginLoop(
    req,
    {
      [NODE_OPEN_LOGIN_PAGE]: executeOpenLoginPage,
      [NODE_FILL_IDENTIFIER]: executeFillIdentifier,
      [NODE_FILL_PASSWORD]: executeFillPassword,
      [NODE_HANDLE_TWO_FACTOR]: executeHandleTwoFactor,
    },
    () => {
      const node = requireBrowserNode();
      const { probe, page } = waitGoogleLoginPage(node);
      if (page !== GOOGLE_LOGIN_PAGE.COMPLETE) {
        throw new Error(`子号 Google 登录未完成: ${probe.url}`);
      }
      saveGoogleBrowserLoginAccount(task);
      setGoogleRiskStatus(ACCOUNT_RISK_STATUS_NORMAL);
    },
  );
}

function pickFamilyManagerEmailFromLinks(elements: BrowserElement[], memberEmail: string): string {
  const memberLower = String(memberEmail ?? '').trim().toLowerCase();
  for (const elem of elements) {
    const raw = String(elem.text ?? '').trim();
    if (!raw || !raw.includes('@') || /\s/.test(raw)) continue;
    const m = /([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/i.exec(raw);
    if (!m) continue;
    const cand = m[1].trim().toLowerCase();
    if (!cand || cand === memberLower || cand === 'families-noreply@google.com') continue;
    return cand;
  }
  return '';
}

function extractFamilyManagerEmailFromGmail(node: ControlNode, memberEmail: string): string {
  try {
    const els = browserQueryElements(
      { selector: '[role="listitem"]:last-of-type .a3s a, .a3s a', visibleOnly: true, max: 15 },
      node,
    );
    return pickFamilyManagerEmailFromLinks(els, memberEmail);
  } catch {
    return '';
  }
}

export function openFamilyJoinLinkFromGmail(
  node: ControlNode,
  managerEmail: string,
  memberEmail: string,
): { joinUrl: string; detectedManager: string } {
  const trimmedManager = String(managerEmail ?? '').trim().toLowerCase();
  const searchURL = trimmedManager
    ? `https://mail.google.com/mail/u/0/#search/from:families-noreply@google.com+${encodeURIComponent(trimmedManager)}+newer_than:1d`
    : `${GOOGLE_GMAIL_FAMILY_SEARCH_URL}+newer_than:1d`;
  appendLog(
    'info',
    trimmedManager
      ? `正在子号 Gmail 中查找来自 ${trimmedManager} 的家庭邀请邮件。`
      : '正在子号 Gmail 中查找最新 Google 家庭邀请邮件。',
  );
  try {
    openGoogleURLWithNetworkProtocolRetry(node, searchURL);
  } catch (err) {
    throw new Error(`打开子号 Gmail 搜索家庭邀请失败: ${errorMessage(err)}`);
  }

  const inviteCTASelector = '[role="listitem"]:last-of-type .a3s a[style*="background"], .a3s a[style*="background"]';
  const mailNavRefreshed = { value: false };
  let foundKind = '';
  try {
    foundKind = runBrowserTransition<string>(
      { timeoutMs: 30_000 },
      () => {
        const state = getGoogleBrowserState(node, mailNavRefreshed);
        if (String(state.pendingUrl ?? '').trim()) return '';
        if (isGoogleGmailBannedURL(String(state.url ?? ''))) {
          throw ERR_GOOGLE_GMAIL_BANNED;
        }
        try {
          if (browserQueryElements({ selector: inviteCTASelector, visibleOnly: true, max: 3 }, node).length > 0) {
            return 'cta';
          }
        } catch {
          // ignore
        }
        try {
          if (browserQueryElements({ selector: 'tr.zA', visibleOnly: true, max: 5 }, node).length > 0) {
            return 'row';
          }
        } catch {
          // ignore
        }
        return '';
      },
      (kind) => (kind ? 'reached' : 'pending'),
    ).observation;
  } catch (err) {
    if (err === ERR_GOOGLE_GMAIL_BANNED) throw err;
    throw new Error(`未在子号 Gmail 中找到 Google 家庭邀请邮件: ${errorMessage(err)}`);
  }

  if (foundKind === 'row') {
    try {
      browserClick({ selector: 'tr.zA', method: 'dom' }, node);
    } catch (err) {
      throw new Error(`打开子号家庭邀请邮件失败: ${errorMessage(err)}`);
    }
    try {
      runBrowserTransition<boolean>(
        { timeoutMs: 15_000 },
        () => browserQueryElements({ selector: inviteCTASelector, visibleOnly: true, max: 3 }, node).length > 0,
        (found) => (found ? 'reached' : 'pending'),
      );
    } catch (err) {
      throw new Error(`打开邀请邮件后未找到接受邀请主按钮: ${errorMessage(err)}`);
    }
  }

  const detectedManager = trimmedManager || extractFamilyManagerEmailFromGmail(node, memberEmail);

  const topNode: ControlNode = { ...node, frameOrigin: undefined, frameSelector: undefined };
  let followed = false;
  try {
    const ctxRes = browserExecuteAction('capture_follow_context', {}, 20_000, topNode) as
      | { result?: Record<string, unknown> }
      | Record<string, unknown>
      | undefined;
    const raw =
      ctxRes && typeof ctxRes === 'object' && 'result' in ctxRes && ctxRes.result
        ? (ctxRes.result as Record<string, unknown>)
        : ((ctxRes ?? {}) as Record<string, unknown>);
    browserClick({ selector: inviteCTASelector, method: 'human' }, node);
    browserExecuteAction('wait_follow', { ...raw, timeoutMs: 15_000 }, 16_000, topNode);
    followed = true;
  } catch {
    followed = false;
  }
  if (!followed) {
    try {
      browserClick({ selector: inviteCTASelector, method: 'human' }, node);
    } catch (clickErr) {
      throw new Error(`点击家庭邀请加入按钮失败: ${errorMessage(clickErr)}`);
    }
  }

  const joinNavRefreshed = { value: false };
  let landedURL = '';
  try {
    landedURL = runBrowserTransition<string>(
      { timeoutMs: 25_000 },
      () => {
        const state = getGoogleBrowserState(node, joinNavRefreshed);
        if (String(state.pendingUrl ?? '').trim()) return '';
        const raw = String(state.url ?? '').trim();
        const lower = raw.toLowerCase();
        if (!lower || lower === 'about:blank' || lower.includes('mail.google.com') || lower.includes('notifications.google.com')) {
          return '';
        }
        return raw;
      },
      (u) => (u ? 'reached' : 'pending'),
    ).observation;
  } catch (err) {
    throw new Error(`等待家庭加入页面加载超时: ${errorMessage(err)}`);
  }
  return {
    joinUrl: normalizeCachedFamilyJoinURL(landedURL),
    detectedManager,
  };
}

export function attemptGoogleFamilyJoinOnCurrentPage(node: ControlNode): {
  joined: boolean;
  rejected: boolean;
  rejectReason: string;
} {
  const joinStepNavRefreshed = { value: false };
  let submitted = false;

  for (let step = 0; step < 3; step++) {
    let state: BrowserState;
    try {
      state = getGoogleBrowserState(node, joinStepNavRefreshed);
    } catch (err) {
      throw new Error(`读取家庭加入页面状态失败: ${errorMessage(err)}`);
    }
    const lowerURL = String(state.url ?? '').toLowerCase();
    if (lowerURL.includes('/family/join/success')) {
      return { joined: true, rejected: false, rejectReason: '' };
    }
    if (lowerURL.includes('/family/join/error')) {
      const evidence = extractGoogleFamilyInlineRejectionEvidence(node, state) || String(state.url ?? '');
      return { joined: false, rejected: true, rejectReason: evidence };
    }
    if (lowerURL.includes('/family/details')) {
      try {
        const details = probeGoogleFamilyDetailsOnce(node, joinStepNavRefreshed);
        if (details.kind === GOOGLE_FAMILY_PAGE.MEMBER) {
          return { joined: true, rejected: false, rejectReason: '' };
        }
      } catch {
        // ignore
      }
    }

    const reasonNow = queryGoogleFamilyRejectionEvidence(node);
    if (reasonNow) {
      return { joined: false, rejected: true, rejectReason: reasonNow };
    }

    if (isGoogleAccountsHost(String(state.url ?? ''))) {
      try {
        const { probe, page } = waitGoogleLoginPage(node);
        if (page !== GOOGLE_LOGIN_PAGE.COMPLETE && page !== '') {
          const { identityException: blocked } = resolveGoogleMaintenanceIdentityChallenge(node, probe, page);
          if (blocked) {
            throw new Error('子号接受家庭邀请触发身份验证拦截');
          }
          continue;
        }
      } catch (err) {
        if (errorMessage(err).includes('拦截') || errorMessage(err).includes('身份验证')) throw err;
      }
    }

    interface JoinBtnObs {
      selector: string;
      success: boolean;
      rejected: string;
      lastUrl: string;
      state: BrowserState;
    }
    let btnRes;
    try {
      btnRes = runBrowserTransition<JoinBtnObs>(
        { timeoutMs: 10_000 },
        () => {
          const st = getGoogleBrowserState(node, joinStepNavRefreshed);
          const u = String(st.url ?? '');
          if (String(st.pendingUrl ?? '').trim()) {
            return { selector: '', success: false, rejected: '', lastUrl: u, state: st };
          }
          const lower = u.toLowerCase();
          if (lower.includes('/family/join/success')) {
            return { selector: '', success: true, rejected: '', lastUrl: u, state: st };
          }
          if (lower.includes('/family/join/error')) {
            const reason = extractGoogleFamilyInlineRejectionEvidence(node, st) || u;
            return { selector: '', success: false, rejected: reason, lastUrl: u, state: st };
          }
          const reason = queryGoogleFamilyRejectionEvidence(node);
          if (reason) {
            return { selector: '', success: false, rejected: reason, lastUrl: u, state: st };
          }
          const sel = findVisibleGoogleFamilySubmitSelector(node);
          return { selector: sel, success: false, rejected: '', lastUrl: u, state: st };
        },
        (obs) => (obs.success || obs.rejected || obs.selector ? 'reached' : 'pending'),
      );
    } catch (err) {
      throw new Error(`等待接受家庭邀请确认按钮失败: ${errorMessage(err)}`);
    }

    if (btnRes.observation.success) {
      return { joined: true, rejected: false, rejectReason: '' };
    }
    if (btnRes.observation.rejected) {
      return { joined: false, rejected: true, rejectReason: btnRes.observation.rejected };
    }
    if (!btnRes.observation.selector) {
      if (!submitted && btnRes.observation.lastUrl.toLowerCase().includes('/family/join')) {
        const evidence =
          extractGoogleFamilyInlineRejectionEvidence(node, btnRes.observation.state) ||
          `页面未出现确认提交按钮: ${btnRes.observation.lastUrl}`;
        return { joined: false, rejected: true, rejectReason: evidence };
      }
      break;
    }
    try {
      browserClick({ selector: btnRes.observation.selector, method: 'human' }, node);
    } catch (err) {
      throw new Error(`点击接受家庭邀请确认按钮失败: ${errorMessage(err)}`);
    }
    submitted = true;

    interface JoinConfirmRes {
      done: boolean;
      success: boolean;
      detailsPage: boolean;
      dialogError: string;
    }
    let res;
    try {
      res = runBrowserTransition<JoinConfirmRes>(
        { timeoutMs: 20_000 },
        () => {
          const st = getGoogleBrowserState(node, joinStepNavRefreshed);
          if (String(st.pendingUrl ?? '').trim()) {
            return { done: false, success: false, detailsPage: false, dialogError: '' };
          }
          const lower = String(st.url ?? '').toLowerCase();
          if (lower.includes('/family/join/success')) {
            return { done: true, success: true, detailsPage: false, dialogError: '' };
          }
          if (lower.includes('/family/join/error')) {
            const reason = extractGoogleFamilyInlineRejectionEvidence(node, st) || String(st.url ?? '');
            return { done: true, success: false, detailsPage: false, dialogError: reason };
          }
          if (lower.includes('/family/details')) {
            return { done: true, success: false, detailsPage: true, dialogError: '' };
          }
          const reason = queryGoogleFamilyRejectionEvidence(node);
          if (reason) {
            return { done: true, success: false, detailsPage: false, dialogError: reason };
          }
          return { done: false, success: false, detailsPage: false, dialogError: '' };
        },
        (r) => (r.done ? 'reached' : 'pending'),
      );
    } catch (err) {
      throw new Error(`等待接受家庭邀请结果失败: ${errorMessage(err)}`);
    }
    if (res.observation.dialogError) {
      return { joined: false, rejected: true, rejectReason: res.observation.dialogError };
    }
    if (res.observation.success) {
      return { joined: true, rejected: false, rejectReason: '' };
    }
    if (res.observation.detailsPage) {
      try {
        const details = probeGoogleFamilyDetailsOnce(node, joinStepNavRefreshed);
        if (details.kind === GOOGLE_FAMILY_PAGE.MEMBER) {
          return { joined: true, rejected: false, rejectReason: '' };
        }
      } catch {
        // ignore
      }
    }
  }
  return { joined: false, rejected: false, rejectReason: '' };
}

function acceptGoogleFamilyInvitationWithRecovery(
  task: RuntimeTask,
  managerEmail: string,
  targetRegion: string,
): { confirmed: boolean; detectedManager: string } {
  const node = requireBrowserNode();
  const binding = getAccountBinding();
  const memberEmail = String(binding?.account?.email ?? '').trim().toLowerCase();

  let joinResult: { joinUrl: string; detectedManager: string };
  try {
    joinResult = openFamilyJoinLinkFromGmail(node, managerEmail, memberEmail);
  } catch (err) {
    if (err === ERR_GOOGLE_GMAIL_BANNED) {
      try {
        setGoogleGmailStatus(ACCOUNT_GMAIL_STATUS_BANNED);
      } catch {
        // ignore
      }
    }
    throw err;
  }

  const cachedJoinURL = joinResult.joinUrl;
  const detectedManager = joinResult.detectedManager;
  if (cachedJoinURL) {
    appendLog('info', '已缓存家庭邀请加入链接，若需重试将直接打开无需重查邮件。');
  }

  const attempt = attemptGoogleFamilyJoinOnCurrentPage(node);
  if (attempt.joined) return { confirmed: true, detectedManager };
  if (!attempt.rejected) return { confirmed: false, detectedManager };

  const failureMode = familyJoinFailureModeFromModuleConfig(taskModuleConfig(task));
  if (failureMode === FAMILY_JOIN_FAILURE_MODE_OFF || !cachedJoinURL) {
    throw new Error(`子号加入家庭组被 Google 拒绝: ${attempt.rejectReason}`);
  }
  const effectiveTargetRegion =
    targetRegion || (detectedManager ? lookupGoogleAccountPlayRegion(detectedManager) : '');
  const retryJoined = recoverAndRetryGoogleFamilyJoin(
    task,
    failureMode,
    effectiveTargetRegion,
    cachedJoinURL,
    attempt.rejectReason,
  );
  return { confirmed: retryJoined, detectedManager };
}

export function releaseAccountBrowserWithOutcome(
  req: NodeRequest,
  task: RuntimeTask,
  successful: boolean,
): void {
  const errs: string[] = [];
  try {
    saveAndReleaseBrowser();
  } catch (err) {
    errs.push(errorMessage(err));
  }
  try {
    finalizeProxy(req, task, successful);
  } catch (err) {
    errs.push(errorMessage(err));
  }
  clearRuntimeResources(true);
  if (errs.length > 0) {
    throw new Error(errs.join('; '));
  }
}

function joinGoogleFamilyAsMember(
  req: NodeRequest,
  task: RuntimeTask,
  managerEmail: string,
  managerPlayRegion: string,
  member: GoogleFamilyMemberCandidate,
): GoogleFamilyMemberJoinResult {
  return withScopedRuntimeState(() => {
    const binding = buildMemberAccountBinding(member);
    setAccountBinding(binding);

    let proxyBinding;
    try {
      proxyBinding = resolveProxyForTask(req, task);
    } catch (err) {
      throw new Error(`获取子号代理失败: ${errorMessage(err)}`);
    }
    if (proxyBinding.enabled) setProxyBinding(proxyBinding);

    try {
      initGoogleBrowserNode(task, binding, proxyBinding);
    } catch (err) {
      try {
        finalizeProxy(req, task, false);
      } catch {
        // ignore
      }
      throw new Error(`初始化子号独立浏览器档案失败: ${errorMessage(err)}`);
    }

    let memberSuccess = false;
    try {
      try {
        runGoogleMemberBrowserLogin(req, task);
      } catch (err) {
        throw new Error(`子号登录失败: ${errorMessage(err)}`);
      }

      let details;
      try {
        details = inspectGoogleFamilyDetails();
      } catch (err) {
        throw new Error(`检查子号家庭状态失败: ${errorMessage(err)}`);
      }
      if (details.kind === GOOGLE_FAMILY_PAGE.MANAGER) {
        try {
          setGoogleFamilyState(ACCOUNT_FAMILY_ROLE_MANAGER, member.email);
        } catch {
          // ignore
        }
        memberSuccess = true;
        return { alreadyInFamily: true, detectedRole: ACCOUNT_FAMILY_ROLE_MANAGER };
      }
      if (details.kind === GOOGLE_FAMILY_PAGE.MEMBER) {
        try {
          setGoogleFamilyState(ACCOUNT_FAMILY_ROLE_MEMBER, '');
        } catch {
          // ignore
        }
        memberSuccess = true;
        return { alreadyInFamily: true, detectedRole: ACCOUNT_FAMILY_ROLE_MEMBER };
      }

      const acceptRes = acceptGoogleFamilyInvitationWithRecovery(task, managerEmail, managerPlayRegion);
      const effectiveManager = firstNonEmptyString(managerEmail, acceptRes.detectedManager);

      if (!acceptRes.confirmed) {
        let finalDetails;
        try {
          finalDetails = inspectGoogleFamilyDetails();
        } catch (err) {
          throw new Error(`接受邀请后核对家庭状态失败: ${errorMessage(err)}`);
        }
        if (finalDetails.kind !== GOOGLE_FAMILY_PAGE.MEMBER) {
          throw new Error(`子号接受邀请后仍未显示加入家庭（当前状态:${finalDetails.kind}，页面:${finalDetails.url}）`);
        }
      }

      try {
        setGoogleFamilyStateWithOptions({
          role: ACCOUNT_FAMILY_ROLE_MEMBER,
          familyGroup: effectiveManager,
          recordJoinNow: true,
        });
      } catch (err) {
        throw new Error(`写入子号家庭身份失败: ${errorMessage(err)}`);
      }
      memberSuccess = true;
      return { alreadyInFamily: false, detectedRole: ACCOUNT_FAMILY_ROLE_MEMBER };
    } finally {
      try {
        releaseAccountBrowserWithOutcome(req, task, memberSuccess);
      } catch (releaseErr) {
        appendLog('warn', `保存并释放子号 ${member.email} 独立档案失败: ${errorMessage(releaseErr)}`);
      }
    }
  });
}

function inviteBackfillFromManager(
  req: NodeRequest,
  task: RuntimeTask,
  plan: GoogleFamilyRunPlan,
  queue: ReturnType<typeof getOrCreateFamilyMemberQueue>,
  neededInput: number,
): GoogleFamilyMemberCandidate[] {
  return withScopedRuntimeState(() => {
    setAccountBinding(plan.managerBinding as AccountPoolBinding);
    for (const [k, v] of Object.entries(plan.managerRuntimeState)) {
      setStateString(k, v);
    }
    let proxyBinding;
    try {
      proxyBinding = resolveProxyForTask(req, task);
    } catch (err) {
      throw new Error(`重新获取母号代理失败: ${errorMessage(err)}`);
    }
    if (proxyBinding.enabled) setProxyBinding(proxyBinding);

    try {
      initGoogleBrowserNode(task, plan.managerBinding as AccountPoolBinding, proxyBinding);
    } catch (err) {
      try {
        finalizeProxy(req, task, false);
      } catch {
        // ignore
      }
      throw new Error(`重新拉起母号独立档案失败: ${errorMessage(err)}`);
    }

    let mgrSuccess = false;
    try {
      const details = inspectGoogleFamilyDetails();
      if (details.kind !== GOOGLE_FAMILY_PAGE.MANAGER || details.remainingSlots <= 0) {
        mgrSuccess = true;
        return [];
      }
      const needed = Math.min(details.remainingSlots, neededInput);
      const invited = inviteGoogleFamilyMembersBatch(task, queue, plan.managerEmail, needed, false);
      mgrSuccess = true;
      return invited;
    } finally {
      try {
        releaseAccountBrowserWithOutcome(req, task, mgrSuccess);
      } catch {
        // ignore
      }
    }
  });
}

export function executeFamilyManagerSetup(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const binding = getAccountBinding();
  if (!binding) return failedOutcome(new Error('Google 母号未绑定'));
  const managerEmail = String(binding.account.email ?? '').trim().toLowerCase();
  if (!managerEmail) return failedOutcome(new Error('Google 母号邮箱为空'));

  const execRange = familyExecutionRange((task.config ?? {}) as any);
  const memberLines = familyMemberAccountsFromModuleConfig(taskModuleConfig(task));
  appendLog('info', `开始检测母号 ${managerEmail} 的家庭组状态（子号列表行数:${memberLines.length}）。`);

  let details: GoogleFamilyDetailsState;
  try {
    details = inspectGoogleFamilyDetails();
  } catch (err) {
    return failedOutcome(err);
  }

  let createdNow = false;
  switch (details.kind) {
    case GOOGLE_FAMILY_PAGE.MEMBER:
      try {
        setGoogleFamilyState(ACCOUNT_FAMILY_ROLE_MEMBER, '');
      } catch {
        // ignore
      }
      return failedOutcome(new Error(`母号 ${managerEmail} 已是其他家庭组成员，无法创建或管理新家庭组`));
    case GOOGLE_FAMILY_PAGE.UNJOINED:
      appendLog('info', `母号 ${managerEmail} 尚未创建家庭组，正在创建家庭组。`);
      try {
        details = createGoogleFamilyGroup();
      } catch (err) {
        return failedOutcome(err);
      }
      createdNow = true;
      appendLog('info', `母号 ${managerEmail} 家庭组创建成功（剩余邀请名额:${details.remainingSlots}）。`);
      break;
    case GOOGLE_FAMILY_PAGE.MANAGER:
      appendLog(
        'info',
        `母号 ${managerEmail} 已是家庭管理员，跳过创建步骤（现有成员:${details.memberCount}，剩余邀请名额:${details.remainingSlots}）。`,
      );
      break;
    default:
      return failedOutcome(new Error(`无法识别母号 ${managerEmail} 的 Google 家庭组页面状态: ${details.url}`));
  }

  try {
    setGoogleFamilyStateWithOptions({
      role: ACCOUNT_FAMILY_ROLE_MANAGER,
      familyGroup: managerEmail,
      recordJoinNow: createdNow,
    });
  } catch (err) {
    return failedOutcome(new Error(`写入母号家庭身份失败: ${errorMessage(err)}`));
  }

  if (execRange === FAMILY_EXECUTION_RANGE_MANAGER && memberLines.length === 0) {
    ensureManagerPlayRegionRecorded(managerEmail);
    appendLog(
      'info',
      `母号模式未填写子号列表，母号 ${managerEmail} 已完成家庭组建（剩余邀请名额:${details.remainingSlots}）。`,
    );
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: '母号家庭组已就绪',
      signal: SIGNAL_COMPLETE_REQUIRED,
    };
  }

  if (details.remainingSlots <= 0) {
    ensureManagerPlayRegionRecorded(managerEmail);
    appendLog('info', `母号 ${managerEmail} 家庭组当前剩余邀请名额为 0，无需发送邀请。`);
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: '母号家庭组名额已满',
      signal: SIGNAL_COMPLETE_REQUIRED,
    };
  }

  if (execRange === FAMILY_EXECUTION_RANGE_MANAGER) {
    const parsed = parseFamilyMemberEmailsFromLines(memberLines);
    for (const bad of parsed.invalid) {
      appendLog('warn', `子号列表忽略无效行: ${bad}`);
    }
    const targetEmails: string[] = [];
    for (const email of parsed.emails) {
      if (email.toLowerCase() === managerEmail) {
        appendLog('warn', `子号列表跳过与母号相同的邮箱: ${email}`);
        continue;
      }
      targetEmails.push(email);
    }
    if (targetEmails.length === 0) {
      ensureManagerPlayRegionRecorded(managerEmail);
      appendLog('info', `子号列表无可邀请邮箱，母号 ${managerEmail} 已完成家庭组建。`);
      return {
        status: 'complete',
        resultCode: 'success',
        resultMessage: '母号家庭组已就绪',
        signal: SIGNAL_COMPLETE_REQUIRED,
      };
    }
    const totalRequested = targetEmails.length;
    const filtered = filterGoogleFamilyInviteBlockedEmails(targetEmails);
    let inviteList = filtered.allowed;
    if (inviteList.length === 0) {
      return failedOutcome(
        new Error(
          `母号 ${managerEmail} 发送家庭邀请全部被拒绝（0/${totalRequested}）：${summarizeGoogleFamilyRejectedInvites(
            filtered.rejected,
          )}`,
        ),
      );
    }
    if (inviteList.length > details.remainingSlots) {
      appendLog(
        'warn',
        `子号列表共 ${inviteList.length} 个有效邮箱，超出当前剩余邀请名额 ${details.remainingSlots}，本轮按名额上限发送前 ${details.remainingSlots} 个。`,
      );
      inviteList = inviteList.slice(0, details.remainingSlots);
    }

    let sentEmails: string[];
    let rejected: Record<string, string>;
    try {
      ({ sent: sentEmails, rejected } = inviteGoogleFamilyEmailsBatch(
        managerEmail,
        inviteList,
        details.onInvitePage,
      ));
    } catch (err) {
      return failedOutcome(err);
    }
    const mergedRejected = { ...filtered.rejected, ...rejected };
    const totalAttempted = inviteList.length + Object.keys(filtered.rejected).length;
    if (sentEmails.length === 0) {
      return failedOutcome(
        new Error(
          `母号 ${managerEmail} 发送家庭邀请全部被拒绝（0/${totalAttempted}）：${summarizeGoogleFamilyRejectedInvites(
            mergedRejected,
          )}`,
        ),
      );
    }
    ensureManagerPlayRegionRecorded(managerEmail);
    appendLog(
      'info',
      `母号模式已完成：母号 ${managerEmail} 本轮共发送 ${sentEmails.length}/${totalAttempted} 个家庭邀请（不执行子号接受步骤）。`,
    );
    if (Object.keys(mergedRejected).length > 0) {
      return {
        status: 'complete',
        resultCode: 'exception',
        resultMessage: `母号模式已发送 ${sentEmails.length}/${totalAttempted} 个家庭邀请（被拒 ${
          Object.keys(mergedRejected).length
        } 个）`,
        signal: SIGNAL_COMPLETE_REQUIRED,
      };
    }
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: `母号模式已发送 ${sentEmails.length} 个家庭邀请`,
      signal: SIGNAL_COMPLETE_REQUIRED,
    };
  }

  const queue = getOrCreateFamilyMemberQueue(task);
  let invited: GoogleFamilyMemberCandidate[];
  try {
    invited = inviteGoogleFamilyMembersBatch(
      task,
      queue,
      managerEmail,
      details.remainingSlots,
      details.onInvitePage,
    );
  } catch (err) {
    return failedOutcome(err);
  }

  const managerPlayRegion = ensureManagerPlayRegionRecorded(managerEmail);
  const managerSnapshot = snapshotManagerAccountState();
  try {
    releaseAccountBrowserWithOutcome(req, task, true);
  } catch (err) {
    return failedOutcome(new Error(`保存并释放母号独立档案失败: ${errorMessage(err)}`));
  }

  if (invited.length === 0) {
    appendLog('info', `母号 ${managerEmail} 未分配到可邀请子号（子号队列已无可用账号），本组结束。`);
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: '母号家庭已就绪，无可邀请子号',
      signal: SIGNAL_COMPLETE_REQUIRED,
    };
  }

  setFamilyRunPlan(task, {
    managerEmail,
    managerPlayRegion,
    managerBinding: binding as unknown as GoogleFamilyRunPlan['managerBinding'],
    managerRuntimeState: managerSnapshot,
    targetMembers: invited.length,
    invited,
  });
  appendLog(
    'info',
    `母号 ${managerEmail} 已完成邀请发送（本轮邀请 ${invited.length} 个子号），母号独立档案已保存，准备依次登录子号接受邀请。`,
  );
  return {
    status: 'complete',
    resultCode: 'success',
    resultMessage: `母号已发送 ${invited.length} 个家庭邀请`,
    signal: SIGNAL_FAMILY_MEMBERS_JOIN_REQUIRED,
  };
}

export function executeFamilyMembersJoin(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const plan = takeFamilyRunPlan(task);
  if (!plan || plan.invited.length === 0) {
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: '无待加入子号',
      signal: SIGNAL_COMPLETE_REQUIRED,
    };
  }

  const queue = getOrCreateFamilyMemberQueue(task);
  let pending = [...plan.invited];
  let joined = 0;
  let skipped = 0;
  let failed = 0;

  for (let round = 0; round < 3 && pending.length > 0; round++) {
    let nextBackfillNeeded = 0;
    for (const member of pending) {
      appendLog('info', `开始使用独立档案登录子号 ${member.email} 并接受 ${plan.managerEmail} 的家庭邀请。`);
      try {
        const result = joinGoogleFamilyAsMember(req, task, plan.managerEmail, plan.managerPlayRegion, member);
        if (result.alreadyInFamily) {
          skipped++;
          nextBackfillNeeded++;
          appendLog(
            'info',
            `子号 ${member.email} 实测已加入家庭（身份:${familyRoleDisplayLabel(result.detectedRole)}），已跳过并记录顺延补位。`,
          );
          continue;
        }
        joined++;
        appendLog(
          'info',
          `子号 ${member.email} 已成功加入 ${plan.managerEmail} 的家庭组并保存独立档案（进度 ${joined}/${plan.targetMembers}）。`,
        );
      } catch (err) {
        failed++;
        appendLog('warn', `子号 ${member.email} 加入家庭失败: ${errorMessage(err)}`);
      }
    }

    pending = [];
    let gap = plan.targetMembers - joined;
    if (nextBackfillNeeded <= 0 || gap <= 0 || !queue.hasRemaining()) break;
    if (nextBackfillNeeded < gap) gap = nextBackfillNeeded;
    appendLog('info', `本组尚需顺延补位 ${gap} 个子号，正在重新拉起母号 ${plan.managerEmail} 的独立档案补发邀请。`);
    try {
      pending = inviteBackfillFromManager(req, task, plan, queue, gap);
    } catch (err) {
      failed++;
      appendLog('warn', `母号 ${plan.managerEmail} 顺延补发邀请失败: ${errorMessage(err)}`);
      break;
    }
  }

  const summary = `家庭组建完成：母号=${plan.managerEmail}，成功加入=${joined}/${plan.targetMembers}，跳过已有家庭=${skipped}，失败=${failed}`;
  appendLog('info', `${summary}。`);
  if (failed > 0 && joined === 0) return failedOutcome(new Error(summary));
  if (failed > 0) {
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

export function executeFamilyMemberAccept(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const binding = getAccountBinding();
  if (!binding) return failedOutcome(new Error('Google 母号未绑定'));
  const managerEmail = String(binding.account.email ?? '').trim().toLowerCase();
  if (!managerEmail) return failedOutcome(new Error('Google 母号邮箱为空'));

  const targetRegion = lookupGoogleAccountPlayRegion(managerEmail);
  const queue = getOrCreateFamilyMemberQueue(task);
  const members: GoogleFamilyMemberCandidate[] = [];
  try {
    while (true) {
      const claimed = queue.claimNext(task, managerEmail);
      if (!claimed.hasNext || !claimed.candidate) break;
      members.push(claimed.candidate);
    }
  } catch (err) {
    return failedOutcome(err);
  }
  if (members.length === 0) {
    return failedOutcome(new Error('子号模式下「子号列表」中没有待加入的有效子号'));
  }

  let joined = 0;
  let skipped = 0;
  let failed = 0;
  for (const member of members) {
    appendLog('info', `子号模式：开始使用独立档案登录子号 ${member.email} 并接受 ${managerEmail} 的家庭邀请。`);
    try {
      const result = joinGoogleFamilyAsMember(req, task, managerEmail, targetRegion, member);
      if (result.alreadyInFamily) {
        skipped++;
        appendLog(
          'info',
          `子号 ${member.email} 实测已加入家庭（身份:${familyRoleDisplayLabel(result.detectedRole)}），已写回身份并跳过。`,
        );
        continue;
      }
      joined++;
      appendLog(
        'info',
        `子号 ${member.email} 已成功加入 ${managerEmail} 的家庭组并保存独立档案（进度 ${joined}/${members.length}）。`,
      );
    } catch (err) {
      failed++;
      appendLog('warn', `子号 ${member.email} 加入家庭失败: ${errorMessage(err)}`);
    }
  }

  const summary = `子号模式完成：母号=${managerEmail}，成功加入=${joined}/${members.length}，跳过已有家庭=${skipped}，失败=${failed}`;
  appendLog('info', `${summary}。`);
  if (failed > 0 && joined === 0 && skipped === 0) return failedOutcome(new Error(summary));
  if (failed > 0) {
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
