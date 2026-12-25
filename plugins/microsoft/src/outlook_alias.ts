import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  POOL,
  browserClick,
  browserFill,
  buildAccountPoolRequest,
  controlNodesInitBrowser,
  accountPoolMarkOutlookAliasRoundCompleted,
  createOutlookAlias,
  releaseTaskAccounts,
  resolveAccountPool,
  runtimeNow,
  runtimeSetLastProxy,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
  setAccountPluginData,
  updateOutlookRecovery,
  type AccountRecord,
} from '@am/compat';
import {
  MODULE_SETTING_OUTLOOK_ALIAS_RECOVERY_DOMAIN,
  SIGNAL_OUTLOOK_ALIAS_ADD_AGAIN,
  SIGNAL_OUTLOOK_ALIAS_ADD_PAGE_READY,
  SIGNAL_OUTLOOK_ALIAS_RECOVERY_EMAIL_NEEDED,
  SIGNAL_OUTLOOK_ALIAS_SIGN_IN_REQUIRED,
  TASK_TYPE_MICROSOFT,
} from './contract.ts';
import { findOutlookAccountInfo, loadOutlookAccounts, type OutlookOAuthAccountInfo } from './oauth.ts';
import {
  OUTLOOK_ALIAS_CODE_LOOKBACK_MS,
  PAGE,
  STATE_ALIAS_CREATED_COUNT,
  STATE_ALIAS_EMAIL,
  STATE_ALIAS_GENERATED_AT,
  STATE_ALIAS_LOCAL_PART,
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
  outlookProbeRejectsVerificationEmail,
  outlookSelectEmailProofOption,
  outlookSelectEmailProofTile,
  outlookSignInPageForProbe,
  outlookSkipProof,
  outlookSubmitLoginCode,
  outlookSubmitSecurityCode,
  outlookSubmitSignInEmail,
  outlookSubmitSignInPassword,
  previousTaskFailure,
  probeCurrentPage,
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
  type ParsedTask,
} from './runtime.ts';

export const OUTLOOK_ALIAS_ADD_ASSOC_ID_URL = 'https://account.live.com/AddAssocId';
export const OUTLOOK_ALIAS_DOMAIN = 'outlook.com';
export const OUTLOOK_ALIAS_MAX_PER_ACCOUNT = 10;
export const OUTLOOK_ALIAS_MIN_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const OUTLOOK_ALIAS_PER_RUN_LIMIT = 2;
export const OUTLOOK_ALIAS_MAX_STEPS = 24;
export const OUTLOOK_ALIAS_LOCAL_PART_DIGITS = 6;
export const OUTLOOK_ALIAS_SUBMIT_ATTEMPTS = 4;

export type OutlookAliasAddError = '' | 'taken' | 'rate_limit';

export class VerificationEmailMismatchError extends Error {
  readonly recoveryEmail: string;
  readonly probe: OutlookPageProbe;

  constructor(recoveryEmail: string, probe: OutlookPageProbe) {
    super(`Microsoft 提示当前恢复邮箱不属于 ${recoveryEmail}`);
    this.name = 'VerificationEmailMismatchError';
    this.recoveryEmail = recoveryEmail;
    this.probe = probe;
  }
}

export function outlookAliasRecoveryDomain(config: ParsedTask['config']): string {
  const raw = config?.module?.[MODULE_SETTING_OUTLOOK_ALIAS_RECOVERY_DOMAIN];
  const domain = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!domain) {
    throw new Error('恢复邮箱域名必填');
  }
  const at = `probe@${domain}`;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(at)) {
    throw new Error(`恢复邮箱域名无效: ${domain}`);
  }
  return domain;
}

export function outlookAliasValidLocalPart(value: string): boolean {
  const clean = value.trim().toLowerCase();
  if (!clean || clean.length > 64) {
    return false;
  }
  return /^[a-z0-9._-]+$/.test(clean);
}

export function outlookAliasEmailFromLocalPart(localPart: string): string {
  const clean = localPart.trim().toLowerCase();
  if (clean.includes('@') || !outlookAliasValidLocalPart(clean)) {
    throw new Error(`Outlook 别名前缀无效: ${clean}`);
  }
  return `${clean}@${OUTLOOK_ALIAS_DOMAIN}`;
}

export function isEligibleOutlookAliasParent(
  acc: OutlookOAuthAccountInfo,
  nowMs: number,
): boolean {
  if (acc.aliasCount >= OUTLOOK_ALIAS_MAX_PER_ACCOUNT) {
    return false;
  }
  const pluginStamp = Number(acc.pluginData?.[TASK_TYPE_MICROSOFT]?.lastAliasGeneratedAt ?? 0);
  const lastGen = Math.max(acc.lastAliasGeneratedAt || 0, Number.isFinite(pluginStamp) ? pluginStamp : 0);
  return lastGen <= nowMs - OUTLOOK_ALIAS_MIN_INTERVAL_MS;
}

export function outlookAliasAddError(probe: OutlookPageProbe): OutlookAliasAddError {
  const lower = probe.lowerText || `${probe.url}\n${probe.title}\n${probe.text}`.toLowerCase();
  if (lower.includes('email address is already taken')) {
    return 'taken';
  }
  if (lower.includes('limit how frequently you can add aliases')) {
    return 'rate_limit';
  }
  return '';
}

function outlookAliasCreatedCount(): number {
  const raw = getStateString(STATE_ALIAS_CREATED_COUNT);
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function outlookAliasProbeContainsAlias(probe: OutlookPageProbe, aliasEmail: string): boolean {
  const clean = aliasEmail.trim().toLowerCase();
  if (!clean) return false;
  return probe.text.toLowerCase().includes(clean) || probe.url.toLowerCase().includes(clean);
}

function resolveEligibleOutlookParent(req: NodeRequest): {
  account: AccountRecord;
  info: OutlookOAuthAccountInfo;
} {
  const task = asTaskObj(req);
  const accountCfg = (task.config?.account ?? {}) as Record<string, unknown>;
  const mode = String(accountCfg.accountSelectionMode ?? 'auto').trim().toLowerCase() || 'auto';
  const nowMs = runtimeNow().unixMs;
  const leaseId = taskLeaseID(req);
  const leaseScope = String(task.id ?? '').trim() || leaseId;
  const batchAccount = req.batchAccount as Record<string, unknown> | undefined;

  if (mode === 'manual' || String(accountCfg.source ?? '').trim().toLowerCase() === 'manual' || batchAccount) {
    const bound = resolveAccountPool(
      buildAccountPoolRequest({
        taskType: TASK_TYPE_MICROSOFT,
        taskId: leaseId,
        leaseScope,
        accountConfig: { ...accountCfg, source: 'manual' },
        runIndex: task.runIndex,
        batchAccount: batchAccount ?? null,
        manualAccountPools: [POOL.OUTLOOK],
      }),
    );
    const info = findOutlookAccountInfo(bound.account.id, bound.account.email);
    if (!info || !isEligibleOutlookAliasParent(info, nowMs)) {
      releaseTaskAccounts(leaseId);
      throw new Error(
        `别名数量已达 ${OUTLOOK_ALIAS_MAX_PER_ACCOUNT} 或距上次生成不足 24h0m0s: ${bound.account.email}`,
      );
    }
    return { account: bound.account, info };
  }

  const allOutlook = loadOutlookAccounts();
  const statusFilters = new Set(
    Array.isArray(accountCfg.statusFilters)
      ? accountCfg.statusFilters.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
      : [],
  );
  const groupFilters = new Set(
    Array.isArray(accountCfg.groupFilters)
      ? accountCfg.groupFilters.map((s) => String(s).trim()).filter(Boolean)
      : [],
  );
  const eligible = allOutlook.filter((acc) => {
    if (!isEligibleOutlookAliasParent(acc, nowMs)) {
      return false;
    }
    if (statusFilters.size > 0 && !statusFilters.has(acc.status.toLowerCase())) {
      return false;
    }
    if (statusFilters.size === 0 && acc.status.toLowerCase() !== 'normal' && acc.status !== '') {
      return false;
    }
    if (groupFilters.size > 0) {
      // Fall back to resolvePool if groups aren't known locally; keep simple here.
    }
    return true;
  });

  if (eligible.length === 0) {
    throw new Error(`没有符合条件（别名数量 < ${OUTLOOK_ALIAS_MAX_PER_ACCOUNT} 且间隔超过 24 小时）的 Outlook 母账号`);
  }

  let lastErr: unknown = null;
  for (const cand of eligible) {
    try {
      const bound = resolveAccountPool({
        taskType: TASK_TYPE_MICROSOFT,
        taskId: leaseId,
        leaseScope,
        pool: 'manual',
        accountSelectionMode: 'auto',
        manualAccountEmail: cand.email,
        manualAccountPools: [cand.pool || POOL.OUTLOOK],
        includeUnavailableAccounts: true,
        ...(cand.id ? { manualAccountRef: { pool: cand.pool || POOL.OUTLOOK, id: cand.id } } : {}),
      });
      return { account: bound.account, info: cand };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('没有可用的 Outlook 母账号');
}

function provisionRecoveryAccount(req: NodeRequest, domain: string, recoveryEmail: string): AccountRecord {
  const at = recoveryEmail.lastIndexOf('@');
  if (at <= 0) {
    throw new Error(`恢复邮箱无效: ${recoveryEmail}`);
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
    generatedAccountName: recoveryEmail.slice(0, at),
  });
  if (bound.account.email.trim().toLowerCase() !== recoveryEmail.trim().toLowerCase()) {
    throw new Error(`恢复邮箱与 Cloudflare 账号不一致: ${bound.account.email} != ${recoveryEmail}`);
  }
  return bound.account;
}

export function resolveVerificationEmailForAccount(
  account: AccountRecord,
  derivedEmail: string,
): string {
  const info = findOutlookAccountInfo(account.id, account.email);
  const stored = String(info?.recoveryEmail || account.recoveryEmail || '').trim().toLowerCase();
  if (!stored) {
    const cleanDerived = derivedEmail.trim().toLowerCase();
    if (!cleanDerived) {
      throw new Error(`Outlook 母账号未记录恢复邮箱，无法通过邮箱验证: ${account.email}`);
    }
    appendLog('warn', `母账号未记录恢复邮箱，按域名派生填写:${cleanDerived}。`);
    return cleanDerived;
  }
  return stored;
}

function submitVerifyEmailAddress(recoveryEmail: string): void {
  const node = getStoredBrowserNode();
  try {
    browserFill('#proof-confirmation-email-input', recoveryEmail, node);
    appendLog('info', `输入验证恢复邮箱:${recoveryEmail}。`);
  } catch (err) {
    throw new Error(
      `验证恢复邮箱输入框填写失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  let rejected = false;
  const transition = runTransition(
    () => outlookClick('button[data-testid="primaryButton"]', '发送验证码按钮'),
    (probe) => {
      if (outlookSignInPageForProbe(probe) !== PAGE.VERIFY_EMAIL) {
        return 'reached';
      }
      if (outlookProbeRejectsVerificationEmail(probe)) {
        rejected = true;
        return 'reached';
      }
      return 'pending';
    },
  );
  if (rejected) {
    throw new VerificationEmailMismatchError(recoveryEmail, transition.observation);
  }
  if (!transition.matched) {
    throw transitionTimeoutError(transition.observation);
  }
}

export function generateAliasLocalPart(): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const pick = (pool: string, count: number): string => {
    let out = '';
    for (let i = 0; i < count; i += 1) {
      out += pool[Math.floor(Math.random() * pool.length)];
    }
    return out;
  };
  let digits = '';
  for (let i = 0; i < OUTLOOK_ALIAS_LOCAL_PART_DIGITS; i += 1) {
    digits += String(Math.floor(Math.random() * 10));
  }
  const localPart = `${pick(letters, 5)}${pick(letters, 4)}${digits}`.toLowerCase();
  if (!outlookAliasValidLocalPart(localPart)) {
    throw new Error(`生成的 Outlook 别名前缀无效: ${localPart}`);
  }
  return localPart;
}

function fillAliasLocalPart(localPart: string): void {
  const node = getStoredBrowserNode();
  let filled = false;
  let optionSelected = false;
  const transition = runActionTransition(
    () => {
      if (!optionSelected) {
        try {
          browserClick({ selector: '#idLiveOption', method: 'dom' }, node);
        } catch (err) {
          throw new Error(
            `新建 Outlook 邮箱选项点击失败: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        optionSelected = true;
        appendLog('info', '点击新建 Outlook 邮箱选项。');
      }
      try {
        browserFill('#AssociatedIdLive', localPart, node);
      } catch (err) {
        throw new Error(
          `Outlook 别名前缀输入框填写失败: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      filled = true;
      appendLog('info', `输入Outlook 别名前缀:${localPart}。`);
    },
    () => filled,
    (probe) => outlookSignInPageForProbe(probe) === PAGE.ADD_ALIAS,
  );
  if (!transition.matched) {
    throw new Error('等待 Outlook 别名前缀输入框可用超时');
  }
}

function submitAliasOnPage(aliasEmail: string): OutlookPageProbe {
  const prefix = aliasEmail.trim().toLowerCase().replace(new RegExp(`@${OUTLOOK_ALIAS_DOMAIN}$`), '');
  if (!outlookAliasValidLocalPart(prefix)) {
    throw new Error(`Outlook 别名前缀无效: ${prefix}`);
  }
  fillAliasLocalPart(prefix);
  appendLog('info', `提交 Outlook 别名:${aliasEmail}。`);
  const transition = runActionTransition(
    () => outlookClick('#SubmitYes', 'Add username 按钮'),
    (probe) => {
      const page = outlookSignInPageForProbe(probe);
      if (page === PAGE.MANAGE_ALIASES) {
        return outlookAliasProbeContainsAlias(probe, aliasEmail);
      }
      if (page === PAGE.TEMPORARY_ERROR || page === PAGE.PRIVACY_NOTICE) {
        return true;
      }
      if (page === PAGE.ADD_ALIAS) {
        return outlookAliasAddError(probe) !== '';
      }
      return false;
    },
    (probe) => outlookSignInPageForProbe(probe) === PAGE.ADD_ALIAS,
  );
  return transition.observation;
}

function waitForManageAlias(aliasEmail: string): OutlookPageProbe {
  const transition = runTransition(null, (probe) => {
    const page = outlookSignInPageForProbe(probe);
    if (page === PAGE.TEMPORARY_ERROR) {
      throw new Error('Outlook 添加别名页临时不可用');
    }
    if (page === PAGE.MANAGE_ALIASES && outlookAliasProbeContainsAlias(probe, aliasEmail)) {
      return 'reached';
    }
    return 'pending';
  });
  if (!transition.matched) {
    throw transitionTimeoutError(transition.observation);
  }
  return transition.observation;
}

function aliasSignalForPage(page: OutlookPage): string {
  switch (page) {
    case PAGE.SIGN_IN_EMAIL:
    case PAGE.SIGN_IN_PASSWORD:
    case PAGE.PROOF_TILES:
    case PAGE.VERIFY_EMAIL:
    case PAGE.LOGIN_CODE:
      return SIGNAL_OUTLOOK_ALIAS_SIGN_IN_REQUIRED;
    case PAGE.SET_RECOVERY_EMAIL:
    case PAGE.PROOF_CHOICE:
    case PAGE.SECURITY_CODE:
      return SIGNAL_OUTLOOK_ALIAS_RECOVERY_EMAIL_NEEDED;
    case PAGE.ADD_ALIAS:
      return SIGNAL_OUTLOOK_ALIAS_ADD_PAGE_READY;
    default:
      return '';
  }
}

function runAliasInterstitial(page: OutlookPage, action: () => void): void {
  runPageAction(page, action, true);
}

function advanceAliasPages(owned: Partial<Record<OutlookPage, () => void>>): NodeOutcome {
  for (let step = 0; step < OUTLOOK_ALIAS_MAX_STEPS; step += 1) {
    const transition = runTransition(null, (probe) => {
      const p = outlookSignInPageForProbe(probe);
      if (p === PAGE.TEMPORARY_ERROR) {
        throw new Error('Outlook 添加别名页临时不可用');
      }
      return p !== PAGE.UNKNOWN ? 'reached' : 'pending';
    });
    if (!transition.matched) {
      throw transitionTimeoutError(transition.observation);
    }
    const probe = transition.observation;
    const page = outlookSignInPageForProbe(probe);
    const handler = owned[page];
    if (handler) {
      logDetectedPage(page);
      runPageAction(page, handler, false);
      continue;
    }
    if (page === PAGE.KEEP_SIGNED_IN) {
      logDetectedPage(page);
      runAliasInterstitial(page, outlookKeepSignedIn);
      continue;
    }
    if (page === PAGE.PASSKEY) {
      logDetectedPage(page);
      runAliasInterstitial(page, outlookDeclinePasskey);
      continue;
    }
    if (page === PAGE.PRIVACY_NOTICE) {
      logDetectedPage(page);
      runAliasInterstitial(page, outlookAcceptPrivacyNotice);
      continue;
    }
    const signal = aliasSignalForPage(page);
    if (signal) {
      logDetectedPage(page);
      return { status: 'complete', signal };
    }
    throw new Error(`Outlook 页面未进入预期状态: ${probe.url}`);
  }
  throw new Error(`Outlook 页面流转未在 ${OUTLOOK_ALIAS_MAX_STEPS} 步内进入目标页`);
}

function markAliasRoundCompleted(account: AccountRecord, generatedAt: number): void {
  accountPoolMarkOutlookAliasRoundCompleted(account.id, generatedAt);
  setAccountPluginData({ pool: account.pool, id: account.id }, TASK_TYPE_MICROSOFT, {
    lastAliasGeneratedAt: String(generatedAt),
  });
}

export function executeOutlookAliasInitialize(req: NodeRequest): NodeOutcome {
  try {
    const task = asTaskObj(req);
    const domain = outlookAliasRecoveryDomain(task.config);
    const { account } = resolveEligibleOutlookParent(req);
    setStoredAccount(account);
    runtimeSetRunAccount({ pool: account.pool, id: account.id }, account.email);

    const info = findOutlookAccountInfo(account.id, account.email);
    const aliasCount = info?.aliasCount ?? 0;
    if (aliasCount >= OUTLOOK_ALIAS_MAX_PER_ACCOUNT) {
      throw new Error(
        `Outlook 母账号 ${account.email} 别名数量已达上限 ${OUTLOOK_ALIAS_MAX_PER_ACCOUNT}`,
      );
    }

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
    appendLog(
      'info',
      `Outlook 母账号已选定:${account.email}(已有别名 ${aliasCount}/${OUTLOOK_ALIAS_MAX_PER_ACCOUNT}) 恢复域名:${domain}。`,
    );
    return { status: 'complete' };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOutlookAliasOpenAddPage(req: NodeRequest): NodeOutcome {
  try {
    outlookAliasRecoveryDomain(asTaskObj(req).config);
    const account = getStoredAccount();
    const localPart = generateAliasLocalPart();
    const aliasEmail = outlookAliasEmailFromLocalPart(localPart);
    setStateString(STATE_ALIAS_LOCAL_PART, localPart);
    setStateString(STATE_ALIAS_EMAIL, aliasEmail);
    setStateString(STATE_ALIAS_GENERATED_AT, '');
    setStateString(STATE_ALIAS_CREATED_COUNT, String(outlookAliasCreatedCount()));
    appendLog('info', `目标 Outlook 别名:${aliasEmail}(母账号 ${account.email})。`);

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      outlookOpenURL(OUTLOOK_ALIAS_ADD_ASSOC_ID_URL, '打开 Outlook 添加别名页');
      try {
        return advanceAliasPages({});
      } catch (err) {
        if (attempt === 1 && err instanceof Error && err.message.includes('临时不可用')) {
          appendLog('warn', 'Outlook 添加别名页返回临时错误，重开页面。');
          continue;
        }
        throw err;
      }
    }
    return failedOutcome(new Error('打开 Outlook 添加别名页失败'));
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOutlookAliasSignIn(req: NodeRequest): NodeOutcome {
  try {
    const account = getStoredAccount();
    const domain = outlookAliasRecoveryDomain(asTaskObj(req).config);
    const derivedEmail = deriveRecoveryEmail(account.email, domain);
    let verificationEmail = '';
    let mailbox: AccountRecord | null = null;
    let codeRequestedAtMs = 0;

    const getVerificationEmail = (): string => {
      if (!verificationEmail) {
        verificationEmail = resolveVerificationEmailForAccount(account, derivedEmail);
      }
      return verificationEmail;
    };

    const getMailbox = (): AccountRecord => {
      if (!mailbox) {
        const target = getVerificationEmail();
        mailbox = provisionRecoveryAccount(req, emailDomain(target), target);
      }
      return mailbox;
    };

    return advanceAliasPages({
      [PAGE.SIGN_IN_EMAIL]: () => outlookSubmitSignInEmail(account.email),
      [PAGE.SIGN_IN_PASSWORD]: () => outlookSubmitSignInPassword(account.password ?? ''),
      [PAGE.PROOF_TILES]: () => outlookSelectEmailProofTile(),
      [PAGE.VERIFY_EMAIL]: () => {
        const target = getVerificationEmail();
        codeRequestedAtMs = runtimeNow().unixMs;
        submitVerifyEmailAddress(target);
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
    });
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOutlookAliasSetRecoveryEmail(req: NodeRequest): NodeOutcome {
  try {
    const account = getStoredAccount();
    const domain = outlookAliasRecoveryDomain(asTaskObj(req).config);
    const recoveryEmail = deriveRecoveryEmail(account.email, domain);
    const mailbox = provisionRecoveryAccount(req, domain, recoveryEmail);
    let codeRequestedAtMs = 0;
    let proofSkipAttempted = false;

    const outcome = advanceAliasPages({
      [PAGE.SET_RECOVERY_EMAIL]: () => {
        codeRequestedAtMs = runtimeNow().unixMs;
        outlookSelectEmailProofOption(recoveryEmail);
        updateOutlookRecovery(account.id, recoveryEmail);
        appendLog('info', `恢复邮箱已记录:${recoveryEmail}。`);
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
        waitAndSubmitEmailCode(
          req,
          { pool: mailbox.pool, id: mailbox.id, email: mailbox.email },
          reqAt,
          OUTLOOK_ALIAS_CODE_LOOKBACK_MS,
          (code) => outlookSubmitSecurityCode(code),
        );
        codeRequestedAtMs = 0;
      },
    });
    return {
      ...outcome,
      data: { recoveryEmail },
    };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOutlookAliasCreate(req: NodeRequest): NodeOutcome {
  try {
    const account = getStoredAccount();
    outlookAliasRecoveryDomain(asTaskObj(req).config);

    let aliasEmail = getStateString(STATE_ALIAS_EMAIL).trim();
    if (!aliasEmail) {
      const localPart = generateAliasLocalPart();
      aliasEmail = outlookAliasEmailFromLocalPart(localPart);
      setStateString(STATE_ALIAS_LOCAL_PART, localPart);
      setStateString(STATE_ALIAS_EMAIL, aliasEmail);
    }

    let managed = false;
    for (let attempt = 1; attempt <= OUTLOOK_ALIAS_SUBMIT_ATTEMPTS; attempt += 1) {
      const probe = submitAliasOnPage(aliasEmail);
      const page = outlookSignInPageForProbe(probe);
      if (page === PAGE.MANAGE_ALIASES) {
        managed = true;
        break;
      }
      if (page === PAGE.PRIVACY_NOTICE) {
        logDetectedPage(page);
        runAliasInterstitial(page, outlookAcceptPrivacyNotice);
        waitForManageAlias(aliasEmail);
        managed = true;
        break;
      }
      if (page === PAGE.TEMPORARY_ERROR) {
        appendLog(
          'warn',
          `Outlook 添加别名页提交后返回临时错误，重开页面(${attempt}/${OUTLOOK_ALIAS_SUBMIT_ATTEMPTS})。`,
        );
        outlookOpenURL(OUTLOOK_ALIAS_ADD_ASSOC_ID_URL, '重开 Outlook 添加别名页');
        const tr = runTransition(null, (p) =>
          outlookSignInPageForProbe(p) === PAGE.ADD_ALIAS ? 'reached' : 'pending',
        );
        if (!tr.matched) {
          throw new Error('Outlook 添加别名页临时不可用');
        }
        continue;
      }
      const addErr = outlookAliasAddError(probe);
      if (addErr === 'taken') {
        const nextLocalPart = generateAliasLocalPart();
        const nextAlias = outlookAliasEmailFromLocalPart(nextLocalPart);
        appendLog(
          'warn',
          `Outlook 别名 ${aliasEmail} 已被占用，换名重试:${nextAlias}(${attempt}/${OUTLOOK_ALIAS_SUBMIT_ATTEMPTS})。`,
        );
        aliasEmail = nextAlias;
        setStateString(STATE_ALIAS_LOCAL_PART, nextLocalPart);
        setStateString(STATE_ALIAS_EMAIL, aliasEmail);
        continue;
      }
      if (addErr === 'rate_limit') {
        const nowMs = runtimeNow().unixMs;
        markAliasRoundCompleted(account, nowMs);
        throw new Error(`Outlook 母账号 ${account.email} 触发添加别名频率限制`);
      }
      throw new Error(`提交 Outlook 别名后未到达管理页: ${probe.url}`);
    }

    if (!managed) {
      throw new Error(`提交 Outlook 别名重试 ${OUTLOOK_ALIAS_SUBMIT_ATTEMPTS} 次后仍未成功`);
    }

    const generatedAt = runtimeNow().unixMs;
    createOutlookAlias({
      email: aliasEmail,
      parentAccountId: account.id,
      generatedAt,
      status: 'normal',
    });
    setStateString(STATE_ALIAS_GENERATED_AT, String(generatedAt));

    const createdCount = outlookAliasCreatedCount() + 1;
    setStateString(STATE_ALIAS_CREATED_COUNT, String(createdCount));
    const info = findOutlookAccountInfo(account.id, account.email);
    const totalCount = info?.aliasCount ?? createdCount;
    appendLog('info', `Outlook 别名已保存到账号池:${aliasEmail}(总别名 ${totalCount})。`);

    const reachedCap = totalCount >= OUTLOOK_ALIAS_MAX_PER_ACCOUNT;
    const hitRunLimit = createdCount >= OUTLOOK_ALIAS_PER_RUN_LIMIT;
    if (reachedCap || hitRunLimit) {
      markAliasRoundCompleted(account, generatedAt);
      if (reachedCap) {
        appendLog(
          'info',
          `Outlook 母账号 ${account.email} 已达别名上限 ${totalCount}/${OUTLOOK_ALIAS_MAX_PER_ACCOUNT}，本轮结束。`,
        );
      } else {
        appendLog('info', `Outlook 母账号 ${account.email} 本次已连续创建 ${createdCount} 个别名，本轮结束。`);
      }
    }

    const data = {
      email: aliasEmail,
      parentEmail: account.email,
      aliasCount: totalCount,
    };
    if (!reachedCap && !hitRunLimit) {
      appendLog('info', `继续为母账号 ${account.email} 创建下一个别名(本轮已完成 ${createdCount}/${OUTLOOK_ALIAS_PER_RUN_LIMIT})。`);
      return {
        status: 'complete',
        signal: SIGNAL_OUTLOOK_ALIAS_ADD_AGAIN,
        data,
      };
    }
    return { status: 'complete', data };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeOutlookAliasComplete(req: NodeRequest): NodeOutcome {
  const prev = previousTaskFailure(req, req.nodeId ?? '');
  const previousFailed = prev !== null;
  const cleanupErrors: string[] = [];

  try {
    const account = getStateString(STATE_ALIAS_EMAIL) ? getStoredAccount() : null;
    if (account) {
      recordProxyUsageOnAccount(account, getStoredProxyBinding(), !previousFailed);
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
  const aliasEmail = getStateString(STATE_ALIAS_EMAIL).trim();
  return {
    status: 'complete',
    resultCode: 'success',
    ...(aliasEmail ? { resultMessage: `Outlook 别名建立成功:${aliasEmail}。` } : {}),
  };
}
