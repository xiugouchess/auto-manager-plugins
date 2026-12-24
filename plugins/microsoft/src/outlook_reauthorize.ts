import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  POOL,
  browserClearCookies,
  browserFill,
  browserOpenURL,
  buildAccountPoolRequest,
  accountPoolListCloudflareDomains,
  accountPoolDeleteOutlookWithAliases,
  controlNodesInitBrowser,
  releaseTaskAccounts,
  resolveAccountPool,
  runtimeNow,
  runtimeSetLastProxy,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
  updateOutlookRecovery,
  type AccountRecord,
} from '@am/compat';
import {
  MODULE_SETTING_OUTLOOK_ALIAS_RECOVERY_DOMAIN,
  SIGNAL_OUTLOOK_REAUTHORIZE_ACCOUNT_DELETED,
  SIGNAL_OUTLOOK_REAUTHORIZE_CALLBACK_READY,
  SIGNAL_OUTLOOK_REAUTHORIZE_CONSENT_REQUIRED,
  SIGNAL_OUTLOOK_REAUTHORIZE_EMAIL_REQUIRED,
  SIGNAL_OUTLOOK_REAUTHORIZE_KEEP_SIGNED_IN,
  SIGNAL_OUTLOOK_REAUTHORIZE_PASSWORD_REQUIRED,
  SIGNAL_OUTLOOK_REAUTHORIZE_VERIFY_REQUIRED,
  TASK_TYPE_MICROSOFT,
} from './contract.ts';
import {
  isMicrosoftCallbackURL,
  microsoftAuthorizationCodeFromURL,
  microsoftAuthorizationURLForAccount,
  reauthorizeOutlookAccountWithCode,
} from './oauth.ts';
import {
  OUTLOOK_ALIAS_CODE_LOOKBACK_MS,
  PAGE,
  STATE_REAUTH_CODE,
  STATE_REAUTH_DELETED_ACCOUNT,
  STATE_REAUTH_SESSION_RESET,
  appendLog,
  asTaskObj,
  deriveRecoveryEmail,
  emailDomain,
  failedOutcome,
  getStateString,
  getStoredAccount,
  getStoredBrowserNode,
  getStoredProxyBinding,
  logDetectedPage,
  outlookAcceptPrivacyNotice,
  outlookChooseProof,
  outlookClick,
  outlookDeclinePasskey,
  outlookKeepSignedIn,
  outlookOpenURL,
  outlookSelectEmailProofOption,
  outlookSelectEmailProofTile,
  outlookSignInPageForProbe,
  outlookSkipProof,
  outlookProbeRejectsVerificationEmail,
  outlookSubmitLoginCode,
  outlookSubmitSecurityCode,
  outlookSubmitSignInEmail,
  outlookSubmitSignInPassword,
  outlookURLPath,
  previousTaskFailure,
  probeCurrentPage,
  proxyURLFromBinding,
  recordProxyUsageOnAccount,
  releaseStoredBrowserNode,
  resolveTaskProxy,
  runActionTransition,
  runPageAction,
  runTransition,
  setStateString,
  setStoredAccount,
  setStoredBrowserNode,
  setStoredProxyBinding,
  taskLeaseID,
  transitionTimeoutError,
  waitAndSubmitEmailCode,
  finalizeTaskProxy,
  type OutlookPage,
  type OutlookPageProbe,
} from './runtime.ts';
import { VerificationEmailMismatchError, resolveVerificationEmailForAccount } from './outlook_alias.ts';

export const OUTLOOK_REAUTHORIZE_MAX_STEPS = 24;
export const OUTLOOK_REAUTHORIZE_CAPTURE_TEXT_LIMIT = 600;
export const OUTLOOK_REAUTHORIZE_CONSENT_ACCEPT_SELECTOR =
  'button[data-testid="appConsentPrimaryButton"]';

const REAUTH_SIGN_IN_DOMAINS = [
  'https://login.live.com/',
  'https://login.microsoftonline.com/',
  'https://account.live.com/',
];

const REAUTH_CONSENT_MARKERS = ['let this app access your info', 'needs your permission to'];
const EMAIL_DOMAIN_PATTERN =
  /@([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)/i;

export type ReauthorizeSpecialPage = '' | 'consent' | 'callback';

export class OutlookExternalRecoveryDeletedError extends Error {
  readonly email: string;
  readonly recoveryDomain: string;
  readonly deletedAliases: number;
  constructor(input: { email: string; recoveryDomain: string; deletedAliases: number }) {
    super(`Outlook account recovery domain is external: ${input.recoveryDomain}`);
    this.name = 'OutlookExternalRecoveryDeletedError';
    this.email = input.email;
    this.recoveryDomain = input.recoveryDomain;
    this.deletedAliases = input.deletedAliases;
  }
}

function checkExternalRecoveryDomain(account: AccountRecord, probe: OutlookPageProbe): OutlookExternalRecoveryDeletedError | null {
  let domains: string[];
  try {
    domains = accountPoolListCloudflareDomains().domains;
  } catch (err) {
    if (String(err instanceof Error ? err.message : err).includes('cloudflare domains are not configured')) return null;
    throw err;
  }
  if (domains.length === 0) return null;
  const match = outlookReauthorizeExternalRecoveryDomain(probe, domains, account.email);
  if (!match.external) return null;
  const deleted = accountPoolDeleteOutlookWithAliases(account.id);
  setStateString(STATE_REAUTH_DELETED_ACCOUNT, account.email);
  return new OutlookExternalRecoveryDeletedError({ email: account.email, recoveryDomain: match.domain, deletedAliases: deleted.deletedAliases });
}

export function outlookReauthorizePageForProbe(probe: OutlookPageProbe): ReauthorizeSpecialPage {
  if (isMicrosoftCallbackURL(probe.url)) {
    return 'callback';
  }
  const lower = probe.lowerText || `${probe.url}\n${probe.title}\n${probe.text}`.toLowerCase();
  const path = outlookURLPath(probe.url);
  if (
    !path.includes('/consent/update') &&
    !path.includes('/oauth20_authorize.srf') &&
    !path.includes('/oauth2/v2.0/authorize')
  ) {
    return '';
  }
  for (const marker of REAUTH_CONSENT_MARKERS) {
    if (lower.includes(marker)) {
      return 'consent';
    }
  }
  return '';
}

function callbackHasOutcome(rawURL: string): boolean {
  if (!isMicrosoftCallbackURL(rawURL)) {
    return false;
  }
  try {
    const parsed = new URL(rawURL.trim());
    return Boolean(parsed.searchParams.get('code')?.trim() || parsed.searchParams.get('error')?.trim());
  } catch {
    return false;
  }
}

export function outlookReauthorizeLatestCallbackURL(history: string[], currentURL: string): string {
  if (callbackHasOutcome(currentURL)) {
    return currentURL.trim();
  }
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const entry = history[i].trim();
    if (isMicrosoftCallbackURL(entry)) {
      return entry;
    }
  }
  if (isMicrosoftCallbackURL(currentURL)) {
    return currentURL.trim();
  }
  return '';
}

export function outlookReauthorizeCodeFromProbe(probe: OutlookPageProbe): {
  code: string;
  found: boolean;
} {
  const entry = outlookReauthorizeLatestCallbackURL(probe.navigationHistory, probe.url);
  if (!entry) {
    return { code: '', found: false };
  }
  try {
    return microsoftAuthorizationCodeFromURL(entry);
  } catch {
    return { code: '', found: false };
  }
}

export function outlookReauthorizeErrorFromProbe(probe: OutlookPageProbe): Error | null {
  const entry = outlookReauthorizeLatestCallbackURL(probe.navigationHistory, probe.url);
  if (!entry) {
    return null;
  }
  try {
    microsoftAuthorizationCodeFromURL(entry);
    return null;
  } catch (err) {
    return err instanceof Error ? err : new Error(String(err));
  }
}

export function outlookReauthorizeHasCallback(probe: OutlookPageProbe): boolean {
  return outlookReauthorizeLatestCallbackURL(probe.navigationHistory, probe.url) !== '';
}

/**
 * Pure domain extraction helper matching Go `outlookReauthorizeExternalRecoveryDomain`.
 * Only returns a unique external domain when explicit configured domains are provided
 * and unambiguous (excluding the account's own email domain).
 */
export function outlookReauthorizeExternalRecoveryDomain(
  probe: OutlookPageProbe,
  configuredDomains: string[],
  accountEmail: string,
): { domain: string; external: boolean } {
  const known = new Set(
    configuredDomains.map((d) => d.trim().toLowerCase()).filter(Boolean),
  );
  if (known.size === 0) {
    return { domain: '', external: false };
  }
  const accountDom = emailDomain(accountEmail);
  const candidates: string[] = [];
  const seen = new Set<string>();
  const globalRe = new RegExp(EMAIL_DOMAIN_PATTERN.source, 'gi');
  let m: RegExpExecArray | null;
  while ((m = globalRe.exec(probe.text)) !== null) {
    const dom = m[1].trim().toLowerCase();
    if (!dom || dom === accountDom || seen.has(dom)) {
      continue;
    }
    seen.add(dom);
    candidates.push(dom);
  }
  if (candidates.length !== 1) {
    return { domain: '', external: false };
  }
  const target = candidates[0];
  if (known.has(target)) {
    return { domain: '', external: false };
  }
  return { domain: target, external: true };
}

function capturePage(probe: OutlookPageProbe, reason: string): void {
  let text = probe.text.replace(/\s+/g, ' ').trim();
  if (text.length > OUTLOOK_REAUTHORIZE_CAPTURE_TEXT_LIMIT) {
    text = text.slice(0, OUTLOOK_REAUTHORIZE_CAPTURE_TEXT_LIMIT);
  }
  appendLog(
    'warn',
    `Microsoft 授权页面捕获(${reason}): url=${probe.url} 标题=${probe.title} 就绪=${probe.readyState} 正文=${text}`,
  );
}

function knownMicrosoftPage(probe: OutlookPageProbe): boolean {
  if (outlookReauthorizeHasCallback(probe)) {
    return true;
  }
  return (
    outlookReauthorizePageForProbe(probe) !== '' || outlookSignInPageForProbe(probe) !== PAGE.UNKNOWN
  );
}

function waitForKnownPage(): OutlookPageProbe {
  const tr = runTransition(null, (probe) => (knownMicrosoftPage(probe) ? 'reached' : 'pending'));
  if (!tr.matched) {
    capturePage(tr.observation, '等待可识别页面超时');
    throw transitionTimeoutError(tr.observation);
  }
  return tr.observation;
}

function runReauthInterstitial(page: OutlookPage, action: () => void): void {
  runPageAction(page, action, true);
}

function resetSignInSession(): void {
  const node = getStoredBrowserNode();
  for (const domain of REAUTH_SIGN_IN_DOMAINS) {
    browserClearCookies(domain, node);
  }
  appendLog('info', '已清理 Microsoft 登录 Cookie，准备重新登录。');
}

function restartAfterRejection(): void {
  resetSignInSession();
  const account = getStoredAccount();
  const { authorizeUrl } = microsoftAuthorizationURLForAccount(account.id, account.email);
  const node = getStoredBrowserNode();
  browserOpenURL('about:blank', node);
  appendLog('info', '重新打开 Microsoft 授权页。');
  outlookOpenURL(authorizeUrl, '重新打开 Microsoft 授权页');
}

function retryAfterRejectedConsent(probe: OutlookPageProbe): NodeOutcome | null {
  if (outlookReauthorizeCodeFromProbe(probe).found) {
    return null;
  }
  const rejection = outlookReauthorizeErrorFromProbe(probe);
  if (!rejection) {
    return null;
  }
  if (getStateString(STATE_REAUTH_SESSION_RESET).trim() !== '') {
    throw rejection;
  }
  setStateString(STATE_REAUTH_SESSION_RESET, '1');
  appendLog(
    'warn',
    `Microsoft 同意授权后未签发授权码(${rejection.message})，清掉登录态重走一次登录。`,
  );
  restartAfterRejection();
  const signal = reauthorizeNextSignal();
  return { status: 'complete', signal };
}

function reauthorizeNextSignal(): string {
  for (let step = 0; step < OUTLOOK_REAUTHORIZE_MAX_STEPS; step += 1) {
    const probe = waitForKnownPage();
    if (outlookReauthorizePageForProbe(probe) === 'callback') {
      return SIGNAL_OUTLOOK_REAUTHORIZE_CALLBACK_READY;
    }
    if (outlookReauthorizeHasCallback(probe)) {
      return SIGNAL_OUTLOOK_REAUTHORIZE_CALLBACK_READY;
    }
    if (outlookReauthorizePageForProbe(probe) === 'consent') {
      return SIGNAL_OUTLOOK_REAUTHORIZE_CONSENT_REQUIRED;
    }
    const page = outlookSignInPageForProbe(probe);
    logDetectedPage(page);
    switch (page) {
      case PAGE.PASSKEY:
        runReauthInterstitial(page, outlookDeclinePasskey);
        break;
      case PAGE.PRIVACY_NOTICE:
        runReauthInterstitial(page, outlookAcceptPrivacyNotice);
        break;
      case PAGE.SIGN_IN_EMAIL:
        return SIGNAL_OUTLOOK_REAUTHORIZE_EMAIL_REQUIRED;
      case PAGE.SIGN_IN_PASSWORD:
        return SIGNAL_OUTLOOK_REAUTHORIZE_PASSWORD_REQUIRED;
      case PAGE.KEEP_SIGNED_IN:
        return SIGNAL_OUTLOOK_REAUTHORIZE_KEEP_SIGNED_IN;
      case PAGE.SET_RECOVERY_EMAIL:
      case PAGE.PROOF_TILES:
      case PAGE.VERIFY_EMAIL:
      case PAGE.LOGIN_CODE:
      case PAGE.PROOF_CHOICE:
      case PAGE.SECURITY_CODE:
        return SIGNAL_OUTLOOK_REAUTHORIZE_VERIFY_REQUIRED;
      default:
        capturePage(probe, '无法识别');
        throw new Error(`无法识别 Microsoft 授权页面: ${probe.url} 标题:${probe.title}`);
    }
  }
  throw new Error(`Microsoft 授权页面流转未在 ${OUTLOOK_REAUTHORIZE_MAX_STEPS} 步内取得授权码`);
}

function advanceReauthorize(
  owned: Partial<Record<OutlookPage, () => void>>,
  ownsConsent = false,
): NodeOutcome {
  for (let step = 0; step < OUTLOOK_REAUTHORIZE_MAX_STEPS; step += 1) {
    const probe = waitForKnownPage();
    const page = outlookSignInPageForProbe(probe);
    const handler = owned[page];
    if (!handler) {
      break;
    }
    logDetectedPage(page);
    const transition = runPageAction(page, handler, false);
    if (!transition.matched) {
      capturePage(transition.observation, '页面动作后未推进');
      throw transitionTimeoutError(transition.observation);
    }
  }

  if (ownsConsent) {
    const probe = probeCurrentPage();
    if (outlookReauthorizePageForProbe(probe) === 'consent') {
      const transition = runActionTransition(
        () => outlookClick(OUTLOOK_REAUTHORIZE_CONSENT_ACCEPT_SELECTOR, '授权同意按钮'),
        (p) => outlookReauthorizePageForProbe(p) !== 'consent',
        (p) => outlookReauthorizePageForProbe(p) === 'consent',
      );
      if (!transition.matched) {
        throw transitionTimeoutError(transition.observation);
      }
      const retried = retryAfterRejectedConsent(transition.observation);
      if (retried) {
        return retried;
      }
    }
  }

  const signal = reauthorizeNextSignal();
  return { status: 'complete', signal };
}

function provisionMailbox(req: NodeRequest, domain: string, email: string): AccountRecord {
  const at = email.lastIndexOf('@');
  if (at <= 0) {
    throw new Error(`恢复邮箱无效: ${email}`);
  }
  const leaseId = taskLeaseID(req);
  const leaseScope = String(asTaskObj(req).id ?? '').trim() || leaseId;
  const bound = resolveAccountPool({
    taskType: TASK_TYPE_MICROSOFT,
    taskId: leaseId,
    leaseScope,
    pool: POOL.CLOUDFLARE,
    accountDomain: domain,
    accountSelectionMode: 'generate',
    generatedAccountName: email.slice(0, at),
  });
  return bound.account;
}

export function executeOutlookReauthorizeInitialize(req: NodeRequest): NodeOutcome {
  try {
    setStateString(STATE_REAUTH_CODE, '');
    setStateString(STATE_REAUTH_SESSION_RESET, '');
    setStateString(STATE_REAUTH_DELETED_ACCOUNT, '');

    const task = asTaskObj(req);
    const accountCfg = (task.config?.account ?? {}) as Record<string, unknown>;
    const source = String(accountCfg.source ?? POOL.OUTLOOK).trim() || POOL.OUTLOOK;
    const mode = String(accountCfg.accountSelectionMode ?? 'auto').trim().toLowerCase() || 'auto';
    const statusFilters =
      Array.isArray(accountCfg.statusFilters) && accountCfg.statusFilters.length > 0
        ? accountCfg.statusFilters
        : mode === 'auto' && source !== 'manual'
          ? ['invalid']
          : [];
    const leaseId = taskLeaseID(req);
    const leaseScope = String(task.id ?? '').trim() || leaseId;

    const bound = resolveAccountPool(
      buildAccountPoolRequest({
        taskType: TASK_TYPE_MICROSOFT,
        taskId: leaseId,
        leaseScope,
        accountConfig: {
          ...accountCfg,
          source: mode === 'manual' ? 'manual' : source,
          statusFilters,
        },
        runIndex: task.runIndex,
        batchAccount: (req.batchAccount ?? null) as Record<string, unknown> | null,
        manualAccountPools: [POOL.OUTLOOK],
      }),
    );
    const account = bound.account;
    setStoredAccount(account);
    runtimeSetRunAccount({ pool: account.pool, id: account.id }, account.email);

    const proxyBinding = resolveTaskProxy(req);
    if (proxyBinding.enabled) {
      setStoredProxyBinding(proxyBinding);
      runtimeSetRunProxy(proxyBinding);
      runtimeSetLastProxy(proxyBinding);
    }

    const initRes = controlNodesInitBrowser({
      persistenceMode: task.config?.webSession?.persistenceMode || 'account',
      accountRef: { pool: account.pool, id: account.id },
      ...(proxyBinding.enabled ? { proxy: proxyBinding } : {}),
    });
    setStoredBrowserNode(initRes.node);
    appendLog('info', `Outlook 重新授权账号已选定:${account.email}。`);
    return { status: 'complete' };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOutlookReauthorizeOpenAuthorize(_req: NodeRequest): NodeOutcome {
  try {
    const account = getStoredAccount();
    const { authorizeUrl } = microsoftAuthorizationURLForAccount(account.id, account.email);
    outlookOpenURL(authorizeUrl, '打开 Microsoft 授权页');
    return advanceReauthorize({});
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOutlookReauthorizeFillEmail(_req: NodeRequest): NodeOutcome {
  try {
    const account = getStoredAccount();
    return advanceReauthorize({
      [PAGE.SIGN_IN_EMAIL]: () => outlookSubmitSignInEmail(account.email),
    });
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOutlookReauthorizeFillPassword(_req: NodeRequest): NodeOutcome {
  try {
    const account = getStoredAccount();
    return advanceReauthorize({
      [PAGE.SIGN_IN_PASSWORD]: () => outlookSubmitSignInPassword(account.password ?? ''),
    });
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOutlookReauthorizeVerifyIdentity(req: NodeRequest): NodeOutcome {
  try {
    const account = getStoredAccount();
    const rawModule = (
      (req.task as { config?: { module?: Record<string, unknown> } } | undefined)?.config?.module ?? {}
    ) as Record<string, unknown>;
    const configuredRecoveryDomain = String(rawModule[MODULE_SETTING_OUTLOOK_ALIAS_RECOVERY_DOMAIN] ?? '')
      .trim()
      .toLowerCase();
    const derivedRecoveryEmail = configuredRecoveryDomain
      ? deriveRecoveryEmail(account.email, configuredRecoveryDomain)
      : '';
    let verificationEmail = '';
    let mailbox: AccountRecord | null = null;
    let codeRequestedAtMs = 0;
    let proofSkipAttempted = false;

    const getVerificationEmail = (): string => {
      if (!verificationEmail) {
        verificationEmail = resolveVerificationEmailForAccount(account, derivedRecoveryEmail);
      }
      return verificationEmail;
    };

    const getMailbox = (): AccountRecord => {
      if (!mailbox) {
        const target = getVerificationEmail();
        mailbox = provisionMailbox(req, emailDomain(target), target);
      }
      return mailbox;
    };

    try {
      return advanceReauthorize({
        [PAGE.PROOF_TILES]: () => outlookSelectEmailProofTile(),
        [PAGE.VERIFY_EMAIL]: () => {
          const externalRecovery = checkExternalRecoveryDomain(account, probeCurrentPage());
          if (externalRecovery) throw externalRecovery;
          const target = getVerificationEmail();
          codeRequestedAtMs = runtimeNow().unixMs;
          const node = getStoredBrowserNode();
            browserFill('#proof-confirmation-email-input', target, node);
            appendLog('info', `输入验证恢复邮箱:${target}。`);
            let rejected = false;
            const tr = runTransition(
              () => outlookClick('button[data-testid="primaryButton"]', '发送验证码按钮'),
              (p) => {
                if (outlookSignInPageForProbe(p) !== PAGE.VERIFY_EMAIL) {
                  return 'reached';
                }
                if (outlookProbeRejectsVerificationEmail(p)) {
                  rejected = true;
                  return 'reached';
                }
                return 'pending';
              },
            );
            if (rejected) {
              throw new VerificationEmailMismatchError(target, tr.observation);
            }
            if (!tr.matched) {
              throw transitionTimeoutError(tr.observation);
            }
        },
        [PAGE.LOGIN_CODE]: () => {
          const reqAt = codeRequestedAtMs || runtimeNow().unixMs;
          const box = getMailbox();
          waitAndSubmitEmailCode(
            req,
            { pool: box.pool, id: box.id, email: box.email },
            reqAt,
            OUTLOOK_ALIAS_CODE_LOOKBACK_MS,
            (code) => outlookSubmitLoginCode(code),
          );
          codeRequestedAtMs = 0;
        },
        [PAGE.SET_RECOVERY_EMAIL]: () => {
          if (!derivedRecoveryEmail) {
            throw new Error('Outlook 重新授权设置恢复邮箱需先在任务设置中选择恢复邮箱域名');
          }
          codeRequestedAtMs = runtimeNow().unixMs;
          outlookSelectEmailProofOption(derivedRecoveryEmail);
          updateOutlookRecovery(account.id, derivedRecoveryEmail);
          appendLog('info', `恢复邮箱已记录:${derivedRecoveryEmail}。`);
          verificationEmail = derivedRecoveryEmail;
          mailbox = null;
        },
        [PAGE.PROOF_CHOICE]: () => {
          if (!proofSkipAttempted) {
            proofSkipAttempted = true;
            try {
              outlookSkipProof();
              return;
            } catch {
              appendLog('info', '验证安全信息页未提供跳过链接，改为邮箱验证。');
            }
          }
          codeRequestedAtMs = runtimeNow().unixMs;
          outlookChooseProof();
        },
        [PAGE.SECURITY_CODE]: () => {
          const reqAt = codeRequestedAtMs || runtimeNow().unixMs;
          const box = getMailbox();
          waitAndSubmitEmailCode(
            req,
            { pool: box.pool, id: box.id, email: box.email },
            reqAt,
            OUTLOOK_ALIAS_CODE_LOOKBACK_MS,
            (code) => outlookSubmitSecurityCode(code),
          );
          codeRequestedAtMs = 0;
        },
      });
    } catch (err) {
      if (err instanceof OutlookExternalRecoveryDeletedError) {
        return { status: 'complete', signal: SIGNAL_OUTLOOK_REAUTHORIZE_ACCOUNT_DELETED, data: { email: err.email, recoveryDomain: err.recoveryDomain, deletedAliases: err.deletedAliases } };
      }
      if (err instanceof VerificationEmailMismatchError) {
        capturePage(err.probe, '恢复邮箱不匹配');
        const externalRecovery = checkExternalRecoveryDomain(account, err.probe);
        if (externalRecovery) return { status: 'complete', signal: SIGNAL_OUTLOOK_REAUTHORIZE_ACCOUNT_DELETED, data: { email: externalRecovery.email, recoveryDomain: externalRecovery.recoveryDomain, deletedAliases: externalRecovery.deletedAliases } };
        return failedOutcome(err);
      }
      throw err;
    }
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOutlookReauthorizeKeepSignedIn(_req: NodeRequest): NodeOutcome {
  try {
    return advanceReauthorize({
      [PAGE.KEEP_SIGNED_IN]: () => outlookKeepSignedIn(),
    });
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOutlookReauthorizeConsent(_req: NodeRequest): NodeOutcome {
  try {
    return advanceReauthorize({}, true);
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOutlookReauthorizeCallback(_req: NodeRequest): NodeOutcome {
  try {
    let code = '';
    const transition = runTransition(null, (probe) => {
      const fromProbe = outlookReauthorizeCodeFromProbe(probe);
      if (fromProbe.found && fromProbe.code) {
        code = fromProbe.code;
        return 'reached';
      }
      const err = outlookReauthorizeErrorFromProbe(probe);
      if (err) {
        throw err;
      }
      return 'pending';
    });
    if (!transition.matched || !code) {
      throw transitionTimeoutError(transition.observation);
    }
    setStateString(STATE_REAUTH_CODE, code);
    appendLog('info', '已取得 Microsoft 授权码。');
    return { status: 'complete' };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOutlookReauthorizeExchange(_req: NodeRequest): NodeOutcome {
  try {
    const account = getStoredAccount();
    const code = getStateString(STATE_REAUTH_CODE).trim();
    if (!code) {
      throw new Error('Microsoft 授权码未提取');
    }
    const proxyUrl = proxyURLFromBinding(getStoredProxyBinding());
    const result = reauthorizeOutlookAccountWithCode({
      account: { pool: account.pool, id: account.id, email: account.email },
      authorizationCode: code,
      ...(proxyUrl ? { proxy: proxyUrl } : {}),
    });
    if (!result.updated) {
      throw new Error(`Outlook 账号不存在: ${account.email}`);
    }
    setStateString(STATE_REAUTH_CODE, '');
    appendLog('info', `Outlook 刷新令牌已更新并恢复账号正常状态:${account.email}。`);
    return { status: 'complete', data: { email: account.email } };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOutlookReauthorizeComplete(req: NodeRequest): NodeOutcome {
  const prev = previousTaskFailure(req, req.nodeId ?? '');
  const previousFailed = prev !== null;
  const cleanupErrors: string[] = [];

  try {
    const deletedAccount = getStateString(STATE_REAUTH_DELETED_ACCOUNT).trim();
    const rawAccount = getStateString('microsoft.runtime.account_record') ? getStoredAccount() : null;
    if (rawAccount && !deletedAccount) {
      recordProxyUsageOnAccount(rawAccount, getStoredProxyBinding(), !previousFailed);
    }
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }

  try {
    releaseStoredBrowserNode();
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }

  try {
    finalizeTaskProxy(req, !previousFailed);
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }

  try {
    releaseTaskAccounts(taskLeaseID(req));
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }

  if (cleanupErrors.length > 0) {
    return failedOutcome(new Error(cleanupErrors.join('; ')));
  }
  if (prev) {
    return prev;
  }

  const deletedAccount = getStateString(STATE_REAUTH_DELETED_ACCOUNT).trim();
  if (deletedAccount) {
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: `已删除恢复邮箱非本系统的账号:${deletedAccount}。`,
    };
  }
  const email = (() => {
    try {
      return getStoredAccount().email;
    } catch {
      return '';
    }
  })();
  return {
    status: 'complete',
    resultCode: 'success',
    ...(email ? { resultMessage: `Outlook 重新授权完成:${email}。` } : {}),
  };
}

export { SIGNAL_OUTLOOK_REAUTHORIZE_ACCOUNT_DELETED };
