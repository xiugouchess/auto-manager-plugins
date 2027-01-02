import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  proxyResolveBrowser,
  runtimeSetRunProxy,
} from '@am/compat';
import {
  familyJoinFailureModeFromModuleConfig,
} from '../config/manual_add_account.ts';
import {
  ACCOUNT_FAMILY_PLAN_NONE,
  ACCOUNT_FAMILY_ROLE_MANAGER,
  ACCOUNT_FAMILY_ROLE_MEMBER,
  ACCOUNT_GMAIL_STATUS_BANNED,
  FAMILY_JOIN_FAILURE_MODE_DELETE_PAYMENTS,
  FAMILY_JOIN_FAILURE_MODE_OFF,
  FAMILY_JOIN_FAILURE_MODE_SWITCH_PLAY_COUNTRY,
  MODULE_SETTING_FAMILY_TARGET_REGION,
  NODE_FILL_IDENTIFIER,
  NODE_FILL_PASSWORD,
  NODE_HANDLE_TWO_FACTOR,
  NODE_LOGIN_SUCCESS,
  NODE_OPEN_LOGIN_PAGE,
  SIGNAL_COMPLETE_REQUIRED,
  SIGNAL_FAILED,
} from '../contract.ts';
import { normalizeISO2 } from '../country.ts';
import {
  appendLog,
  asTask,
  errorMessage,
  failedOutcome,
  finalizeProxy,
  firstNonEmptyString,
  getAccountBinding,
  getBrowserNode,
  initGoogleProtocol,
  openProtocolClientForTask,
  proxyRequestForTask,
  replaceProtocolProxy,
  requireProtocolClient,
  resolveProxyForTask,
  setAccountBinding,
  setGoogleFamilyStateWithOptions,
  setGoogleGmailStatus,
  setProxyBinding,
  setStateString,
  taskModuleConfig,
  withScopedRuntimeState,
  type AccountPoolBinding,
  type ProxyBinding,
  type RuntimeTask,
} from '../runtime.ts';
import {
  GOOGLE_PROTOCOL_CLOUDFLARE_TRACE_URL,
  GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL,
  GOOGLE_PROTOCOL_PAYMENTS_BASE_URL,
  isGoogleProtocolAuthRequiredError,
  protocolNavigate,
  withBorrowedBrowserForProtocol,
} from './protocol_client.ts';
import {
  ERR_GOOGLE_GMAIL_BANNED,
  GoogleFamilyInviteRef,
  protocolExtractFamilyInviteRefFromURL,
  protocolFindFamilyInviteFromGmail,
  protocolFindFamilyInviteFromPendingInvitations,
} from './protocol_family_gmail.ts';
import {
  GOOGLE_FAMILY_PAGE,
  protocolInspectFamilyOverview,
  protocolInspectGoogleOnePlan,
  protocolRPCAcceptFamilyInvitation,
  syncGoogleFamilyOverviewPeers,
} from './protocol_family_overview.ts';
import {
  createFamilyMemberQueue,
  familyRoleDisplayLabel,
  takeFamilyRunPlan,
  type GoogleFamilyMemberCandidate,
  type GoogleFamilyRunPlan,
} from './family_queue.ts';
import {
  closeGooglePaymentsProfiles,
  isPaymentsSignupURL,
  isResinProxyTask,
  lookupGoogleAccountPlayRegion,
  parseCloudflareTraceCountry,
  recoverAndRetryGoogleFamilyJoin,
  retryGoogleFamilyJoinWithCachedURL,
} from './family_payments.ts';
import {
  attemptGoogleFamilyJoinOnCurrentPage,
  buildMemberAccountBinding,
  openFamilyJoinLinkFromGmail,
  runLoginLoop,
  type GoogleFamilyMemberJoinResult,
} from './family_setup.ts';
import { syncGoogleQRProxyRuntimeState } from './qr_hk_proxy.ts';
import {
  finalizeAndReleaseProtocolAccountWithOutcome,
  protocolInspectFamilyOverviewWithFallback,
  protocolInviteFamilyMembersBatch,
} from './protocol_family_manager.ts';
import {
  executeProtocolFillIdentifier,
  executeProtocolFillPassword,
  executeProtocolHandleTwoFactor,
  executeProtocolLoginSuccess,
  executeProtocolOpenLoginPage,
} from './protocol_login.ts';

const GOOGLE_FAMILY_RESIN_MAX_SWITCH = 2;

function runGoogleMemberProtocolLogin(req: NodeRequest): void {
  runLoginLoop(
    req,
    {
      [NODE_OPEN_LOGIN_PAGE]: executeProtocolOpenLoginPage,
      [NODE_FILL_IDENTIFIER]: executeProtocolFillIdentifier,
      [NODE_FILL_PASSWORD]: executeProtocolFillPassword,
      [NODE_HANDLE_TWO_FACTOR]: executeProtocolHandleTwoFactor,
    },
    () => {
      const outcome = executeProtocolLoginSuccess({ ...req, nodeId: NODE_LOGIN_SUCCESS });
      if (outcome.status === 'failed' || outcome.signal === SIGNAL_FAILED) {
        const msg = String(outcome.resultMessage ?? '').trim();
        throw new Error(msg || '子号登录完成节点失败');
      }
    },
  );
}

function protocolProbeCloudflareTraceCountry(): string {
  try {
    const client = requireProtocolClient();
    const resp = protocolNavigate(client, GOOGLE_PROTOCOL_CLOUDFLARE_TRACE_URL);
    if (resp.status !== 200) return '';
    return parseCloudflareTraceCountry(resp.text());
  } catch {
    return '';
  }
}

function protocolSwitchFamilyResinProxy(
  req: NodeRequest,
  task: RuntimeTask,
  targetRegion: string,
): void {
  if (!isResinProxyTask(task)) {
    throw new Error('当前代理来源不是 resin，不触发自动换代理');
  }
  try {
    finalizeProxy(req, task, false);
  } catch {
    // ignore
  }
  const proxyReq = proxyRequestForTask(req, task);
  proxyReq.stickyEnabled = false;
  proxyReq.preferredProxySource = '';
  proxyReq.preferredProxyIdentity = '';
  proxyReq.resinSelectedIp = '';
  const target = normalizeISO2(targetRegion);
  if (target && String(proxyReq.resinCountryCode ?? '').trim().toUpperCase() !== target.toUpperCase()) {
    proxyReq.resinCountryCode = target;
    proxyReq.resinRegionPlaceId = 0;
    proxyReq.resinCityPlaceId = 0;
  }

  let nextProxy: ProxyBinding;
  try {
    nextProxy = proxyResolveBrowser(proxyReq) as ProxyBinding;
  } catch (err) {
    throw new Error(`获取新的 Resin 代理失败: ${errorMessage(err)}`);
  }
  if (!nextProxy?.enabled) {
    throw new Error('新的 Resin 代理不可用');
  }
  try {
    replaceProtocolProxy(task, nextProxy);
  } catch (err) {
    throw new Error(`切换协议客户端 Resin 代理失败: ${errorMessage(err)}`);
  }
  const node = getBrowserNode();
  if (node?.id) {
    try {
      am.browser.setProxy({ node, proxy: nextProxy });
    } catch (err) {
      throw new Error(`切换已借用浏览器 Resin 代理失败: ${errorMessage(err)}`);
    }
  }
  setProxyBinding(nextProxy);
  try {
    runtimeSetRunProxy({ ...nextProxy, proxyId: nextProxy.proxyId });
  } catch {
    // optional
  }
  appendLog(
    'info',
    `已自动切换协议 Resin 代理（出口:${firstNonEmptyString(nextProxy.ipAddress, nextProxy.label, nextProxy.host)}）。`,
  );
}

function protocolRecoverAndRetryFamilyJoin(
  req: NodeRequest,
  task: RuntimeTask,
  failureMode: string,
  targetRegion: string,
  invite: GoogleFamilyInviteRef,
  initialReasonInput: string,
): void {
  const cachedJoinURL = invite.joinURL(GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL);
  let initialReason = initialReasonInput;

  if (failureMode === FAMILY_JOIN_FAILURE_MODE_DELETE_PAYMENTS) {
    let client = requireProtocolClient();
    const paymentsCheckURL = `${GOOGLE_PROTOCOL_PAYMENTS_BASE_URL.replace(/\/+$/, '')}/gp/w/home/settings?hl=en`;
    let hasPaymentsProfile = true;
    try {
      const pResp = protocolNavigate(client, paymentsCheckURL);
      if (isPaymentsSignupURL(pResp.finalUrl)) {
        hasPaymentsProfile = false;
        appendLog('info', 'HTTP 协议预检：子号当前无 Google 付款资料（已跳转 /signup），免启浏览器进入代理地区检查。');
      }
    } catch {
      // keep hasPaymentsProfile = true
    }
    if (hasPaymentsProfile) {
      appendLog('info', '检测到子号可能存在付款资料，转入浏览器关闭付款资料后重试加入。');
      let closedAny = false;
      try {
        closedAny = withBorrowedBrowserForProtocol(() => closeGooglePaymentsProfiles());
      } catch (err) {
        throw new Error(`删除付款资料失败: ${errorMessage(err)}`);
      }
      if (closedAny) {
        client = requireProtocolClient();
        try {
          const retried = protocolRPCAcceptFamilyInvitation(client, invite);
          if (retried.joined) return;
          if (retried.rejected) initialReason = retried.rejectReason;
        } catch {
          // continue to proxy rotation check
        }
      }
    }

    const exitCountry = protocolProbeCloudflareTraceCountry();
    if (!isResinProxyTask(task)) {
      if (exitCountry) {
        throw new Error(`子号加入家庭组仍被拒绝（${initialReason}；当前出口地区:${exitCountry}，非 Resin 代理不自动切换）`);
      }
      throw new Error(`子号加入家庭组仍被拒绝: ${initialReason}`);
    }

    for (let attempt = 1; attempt <= GOOGLE_FAMILY_RESIN_MAX_SWITCH; attempt++) {
      protocolSwitchFamilyResinProxy(req, task, targetRegion);
      client = requireProtocolClient();
      let retried: { joined: boolean; rejected: boolean; rejectReason: string };
      try {
        retried = protocolRPCAcceptFamilyInvitation(client, invite);
      } catch (rErr) {
        if (isGoogleProtocolAuthRequiredError(rErr)) {
          retried = withBorrowedBrowserForProtocol((node) =>
            retryGoogleFamilyJoinWithCachedURL(node, cachedJoinURL),
          );
        } else {
          throw rErr;
        }
      }
      if (retried.joined) return;
      if (retried.rejected) initialReason = retried.rejectReason;
    }
    throw new Error(`切换 Resin 代理后子号加入家庭组仍被拒绝: ${initialReason}`);
  }

  if (failureMode === FAMILY_JOIN_FAILURE_MODE_SWITCH_PLAY_COUNTRY) {
    appendLog('info', '子号加入失败处理为「付款国家变更（绑卡切区重试）」，转入浏览器执行绑卡切区并重试。');
    const retryJoined = withBorrowedBrowserForProtocol(() =>
      recoverAndRetryGoogleFamilyJoin(task, failureMode, targetRegion, cachedJoinURL, initialReason),
    );
    if (!retryJoined) {
      throw new Error(`绑卡切区重试后仍未确认加入家庭组: ${initialReason}`);
    }
    return;
  }

  throw new Error(`子号加入家庭组被 Google 拒绝: ${initialReason}`);
}

function protocolAcceptFamilyInvitationWithRecovery(
  req: NodeRequest,
  task: RuntimeTask,
  managerEmail: string,
  targetRegion: string,
): string {
  const client = requireProtocolClient();
  const binding = getAccountBinding();
  const memberEmail = String(binding?.account?.email ?? '').trim().toLowerCase();

  appendLog('info', '正在通过 HTTP 协议查询子号待接受家庭邀请列表（/family/pendinginvitations）。');
  let invite: GoogleFamilyInviteRef;
  let detectedManager = '';
  try {
    invite = protocolFindFamilyInviteFromPendingInvitations(client, managerEmail);
    detectedManager = invite.managerEmail;
  } catch (pendingErr) {
    if (isGoogleProtocolAuthRequiredError(pendingErr)) throw pendingErr;
    appendLog(
      'info',
      `待接受家庭邀请列表未直接命中（${errorMessage(pendingErr)}），回退通过 HTTP 协议查收子号 Gmail 家庭邀请邮件。`,
    );
    try {
      const gmailRes = protocolFindFamilyInviteFromGmail(client, managerEmail, memberEmail);
      invite = gmailRes.invite;
      detectedManager = gmailRes.detectedManager;
    } catch (findErr) {
      if (findErr === ERR_GOOGLE_GMAIL_BANNED) {
        try {
          setGoogleGmailStatus(ACCOUNT_GMAIL_STATUS_BANNED);
        } catch {
          // ignore
        }
        throw findErr;
      }
      appendLog('info', `HTTP 协议查收家庭邀请邮件未直接命中（${errorMessage(findErr)}），转入浏览器打开 Gmail 查找。`);
      let browserRes: { joinUrl: string; detectedManager: string };
      try {
        browserRes = withBorrowedBrowserForProtocol((node) =>
          openFamilyJoinLinkFromGmail(node, managerEmail, memberEmail),
        );
      } catch (borrowErr) {
        if (borrowErr === ERR_GOOGLE_GMAIL_BANNED) {
          try {
            setGoogleGmailStatus(ACCOUNT_GMAIL_STATUS_BANNED);
          } catch {
            // ignore
          }
        }
        throw borrowErr;
      }
      detectedManager = browserRes.detectedManager;
      invite = protocolExtractFamilyInviteRefFromURL(browserRes.joinUrl);
      if (!invite.valid()) {
        const directRes = withBorrowedBrowserForProtocol((node) =>
          attemptGoogleFamilyJoinOnCurrentPage(node),
        );
        if (directRes.joined) return detectedManager;
        if (directRes.rejected) {
          throw new Error(`子号加入家庭组被 Google 拒绝: ${directRes.rejectReason}`);
        }
        return detectedManager;
      }
    }
  }

  appendLog('info', '已提取家庭邀请 token，正在通过 HTTP 协议接受家庭邀请。');
  let acceptRes: { joined: boolean; rejected: boolean; rejectReason: string };
  try {
    acceptRes = protocolRPCAcceptFamilyInvitation(client, invite);
  } catch (acceptErr) {
    if (isGoogleProtocolAuthRequiredError(acceptErr)) {
      appendLog('info', '接受家庭邀请触发 Google 验证，转入浏览器完成加入。');
      const cachedURL = invite.joinURL(GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL);
      acceptRes = withBorrowedBrowserForProtocol((node) =>
        retryGoogleFamilyJoinWithCachedURL(node, cachedURL),
      );
    } else {
      throw acceptErr;
    }
  }
  if (acceptRes.joined || !acceptRes.rejected) return detectedManager;

  const failureMode = familyJoinFailureModeFromModuleConfig(taskModuleConfig(task));
  if (failureMode === FAMILY_JOIN_FAILURE_MODE_OFF) {
    throw new Error(`子号加入家庭组被 Google 拒绝: ${acceptRes.rejectReason}`);
  }
  const effectiveTargetRegion =
    targetRegion || (detectedManager ? lookupGoogleAccountPlayRegion(detectedManager) : '');
  protocolRecoverAndRetryFamilyJoin(
    req,
    task,
    failureMode,
    effectiveTargetRegion,
    invite,
    acceptRes.rejectReason,
  );
  return detectedManager;
}

function protocolJoinFamilyAsMember(
  req: NodeRequest,
  task: RuntimeTask,
  managerEmail: string,
  managerPlayRegion: string,
  member: GoogleFamilyMemberCandidate,
): GoogleFamilyMemberJoinResult {
  return withScopedRuntimeState(() => {
    const binding = buildMemberAccountBinding(member);
    setAccountBinding(binding);
    syncGoogleQRProxyRuntimeState(task, req);

    let proxyBinding;
    try {
      proxyBinding = resolveProxyForTask(req, task);
    } catch (err) {
      throw new Error(`获取子号代理失败: ${errorMessage(err)}`);
    }
    if (proxyBinding.enabled) setProxyBinding(proxyBinding);

    try {
      const initRes = initGoogleProtocol(task, binding, proxyBinding);
      openProtocolClientForTask(initRes.snapshot);
    } catch (err) {
      try {
        finalizeProxy(req, task, false);
      } catch {
        // ignore
      }
      throw new Error(`初始化子号协议运行时失败: ${errorMessage(err)}`);
    }

    let memberSuccess = false;
    try {
      try {
        runGoogleMemberProtocolLogin(req);
      } catch (err) {
        throw new Error(`子号登录失败: ${errorMessage(err)}`);
      }

      let overview;
      try {
        overview = protocolInspectFamilyOverviewWithFallback(member.email);
      } catch (err) {
        throw new Error(`检查子号家庭状态失败: ${errorMessage(err)}`);
      }
      const client = requireProtocolClient();

      if (overview.kind === GOOGLE_FAMILY_PAGE.MANAGER) {
        let detectedPlan = '';
        let sharedPlan = '';
        try {
          const oneInfo = protocolInspectGoogleOnePlan(client);
          detectedPlan = oneInfo.plan;
          if ((oneInfo.familyShared || overview.googleOneShared) && oneInfo.plan && oneInfo.plan !== ACCOUNT_FAMILY_PLAN_NONE) {
            sharedPlan = oneInfo.plan;
          }
        } catch {
          // ignore
        }
        try {
          setGoogleFamilyStateWithOptions({
            role: ACCOUNT_FAMILY_ROLE_MANAGER,
            familyGroup: member.email,
            plan: detectedPlan,
          });
        } catch {
          // ignore
        }
        syncGoogleFamilyOverviewPeers(member.email, overview, sharedPlan);
        memberSuccess = true;
        return { alreadyInFamily: true, detectedRole: ACCOUNT_FAMILY_ROLE_MANAGER };
      }

      if (overview.kind === GOOGLE_FAMILY_PAGE.MEMBER) {
        let detectedPlan = '';
        let sharerEmail = '';
        let sharedPlan = '';
        try {
          const oneInfo = protocolInspectGoogleOnePlan(client);
          detectedPlan = oneInfo.plan;
          sharerEmail = oneInfo.sharerEmail;
          if (oneInfo.familyShared && oneInfo.plan && oneInfo.plan !== ACCOUNT_FAMILY_PLAN_NONE) {
            sharedPlan = oneInfo.plan;
          }
        } catch {
          // ignore
        }
        const existingMgr = firstNonEmptyString(overview.managerEmail, sharerEmail);
        if (!overview.managerEmail && existingMgr) overview.managerEmail = existingMgr;
        try {
          setGoogleFamilyStateWithOptions({
            role: ACCOUNT_FAMILY_ROLE_MEMBER,
            familyGroup: existingMgr,
            plan: detectedPlan,
          });
        } catch {
          // ignore
        }
        syncGoogleFamilyOverviewPeers(member.email, overview, sharedPlan);
        memberSuccess = true;
        return { alreadyInFamily: true, detectedRole: ACCOUNT_FAMILY_ROLE_MEMBER };
      }

      const detectedManager = protocolAcceptFamilyInvitationWithRecovery(
        req,
        task,
        managerEmail,
        managerPlayRegion,
      );
      const effectiveManager = firstNonEmptyString(managerEmail, detectedManager);
      let joinedPlan = '';
      try {
        joinedPlan = protocolInspectGoogleOnePlan(requireProtocolClient()).plan;
      } catch {
        joinedPlan = '';
      }

      try {
        setGoogleFamilyStateWithOptions({
          role: ACCOUNT_FAMILY_ROLE_MEMBER,
          familyGroup: effectiveManager,
          plan: joinedPlan,
          recordJoinNow: true,
        });
      } catch (err) {
        throw new Error(`写入子号家庭身份失败: ${errorMessage(err)}`);
      }
      memberSuccess = true;
      return { alreadyInFamily: false, detectedRole: ACCOUNT_FAMILY_ROLE_MEMBER };
    } finally {
      try {
        finalizeAndReleaseProtocolAccountWithOutcome(req, task, memberSuccess);
      } catch (releaseErr) {
        appendLog('warn', `保存并释放子号 ${member.email} 会话失败: ${errorMessage(releaseErr)}`);
      }
    }
  });
}

function protocolInviteBackfillFromManager(
  req: NodeRequest,
  task: RuntimeTask,
  plan: GoogleFamilyRunPlan,
  queue: ReturnType<typeof createFamilyMemberQueue>,
  needInput: number,
): GoogleFamilyMemberCandidate[] {
  if (needInput <= 0) return [];
  return withScopedRuntimeState(() => {
    setAccountBinding(plan.managerBinding as AccountPoolBinding);
    for (const [k, v] of Object.entries(plan.managerRuntimeState)) {
      setStateString(k, v);
    }
    syncGoogleQRProxyRuntimeState(task, req);
    let proxyBinding;
    try {
      proxyBinding = resolveProxyForTask(req, task);
    } catch (err) {
      throw new Error(`获取母号补位代理失败: ${errorMessage(err)}`);
    }
    if (proxyBinding.enabled) setProxyBinding(proxyBinding);

    try {
      const initRes = initGoogleProtocol(task, plan.managerBinding as AccountPoolBinding, proxyBinding);
      openProtocolClientForTask(initRes.snapshot);
    } catch (err) {
      try {
        finalizeProxy(req, task, false);
      } catch {
        // ignore
      }
      throw new Error(`初始化母号补位协议运行时失败: ${errorMessage(err)}`);
    }

    let mgrSuccess = false;
    try {
      try {
        runGoogleMemberProtocolLogin(req);
      } catch (err) {
        throw new Error(`母号补位登录失败: ${errorMessage(err)}`);
      }
      const overview = protocolInspectFamilyOverviewWithFallback(plan.managerEmail);
      if (overview.kind !== GOOGLE_FAMILY_PAGE.MANAGER || overview.remainingSlots <= 0) {
        mgrSuccess = true;
        return [];
      }
      const need = Math.min(needInput, overview.remainingSlots);
      const invited = protocolInviteFamilyMembersBatch(
        task,
        queue,
        plan.managerEmail,
        overview.wiz,
        need,
      );
      mgrSuccess = true;
      return invited;
    } finally {
      try {
        finalizeAndReleaseProtocolAccountWithOutcome(req, task, mgrSuccess);
      } catch {
        // ignore
      }
    }
  });
}

export function executeProtocolFamilyMembersJoin(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  let plan: GoogleFamilyRunPlan | null;
  try {
    plan = takeFamilyRunPlan(task);
  } catch (err) {
    return failedOutcome(err);
  }
  if (!plan) {
    return failedOutcome(new Error('家庭组建执行计划缺失，无法继续处理子号接受邀请'));
  }
  if (plan.invited.length === 0) {
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: '无待加入子号',
      signal: SIGNAL_COMPLETE_REQUIRED,
    };
  }

  const queue = createFamilyMemberQueue(task);
  let pending = [...plan.invited];
  let joined = 0;
  let skipped = 0;
  let failed = 0;

  for (let round = 0; round < 3 && pending.length > 0; round++) {
    let nextBackfillNeeded = 0;
    for (const member of pending) {
      appendLog('info', `开始以半协议模式处理子号 ${member.email} 接受 ${plan.managerEmail} 的家庭邀请。`);
      try {
        const result = protocolJoinFamilyAsMember(
          req,
          task,
          plan.managerEmail,
          plan.managerPlayRegion,
          member,
        );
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
          `子号 ${member.email} 已成功加入 ${plan.managerEmail} 的家庭组并保存登录态（进度 ${joined}/${plan.targetMembers}）。`,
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
    appendLog('info', `本组尚需顺延补位 ${gap} 个子号，正在重新加载母号 ${plan.managerEmail} 会话补发邀请。`);
    try {
      pending = protocolInviteBackfillFromManager(req, task, plan, queue, gap);
    } catch (err) {
      failed++;
      appendLog('warn', `母号 ${plan.managerEmail} 顺延补发邀请失败: ${errorMessage(err)}`);
      break;
    }
  }

  const summary = `家庭管理完成：母号=${plan.managerEmail}，成功加入=${joined}/${plan.targetMembers}，跳过已有家庭=${skipped}，失败=${failed}`;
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

export function executeProtocolFamilyMemberAccept(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const binding = getAccountBinding();
  if (!binding) return failedOutcome(new Error('Google 母号未绑定'));
  const managerEmail = String(binding.account.email ?? '').trim().toLowerCase();
  if (!managerEmail) return failedOutcome(new Error('Google 母号邮箱为空'));

  const configuredTargetRegion = normalizeISO2(
    String(taskModuleConfig(task)?.[MODULE_SETTING_FAMILY_TARGET_REGION] ?? '').trim(),
  );
  const targetRegion = configuredTargetRegion || lookupGoogleAccountPlayRegion(managerEmail);
  const queue = createFamilyMemberQueue(task);
  const members: GoogleFamilyMemberCandidate[] = [];
  try {
    while (true) {
      const claimed = queue.claimNext(managerEmail);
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
    appendLog('info', `子号模式（半协议）：开始处理子号 ${member.email} 接受 ${managerEmail} 的家庭邀请。`);
    try {
      const result = protocolJoinFamilyAsMember(req, task, managerEmail, targetRegion, member);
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
        `子号 ${member.email} 已成功加入 ${managerEmail} 的家庭组并保存登录态（进度 ${joined}/${members.length}）。`,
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
