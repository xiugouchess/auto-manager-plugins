import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  parseFamilyMemberEmailsFromLines,
} from '../config/batch_preflight.ts';
import {
  familyExecutionRange,
  familyMemberAccountsFromModuleConfig,
} from '../config/manual_add_account.ts';
import {
  ACCOUNT_FAMILY_ROLE_MANAGER,
  ACCOUNT_FAMILY_ROLE_MEMBER,
  ACCOUNT_FAMILY_ROLE_UNJOINED,
  FAMILY_EXECUTION_RANGE_MANAGER,
  SIGNAL_COMPLETE_REQUIRED,
  SIGNAL_FAMILY_MEMBERS_JOIN_REQUIRED,
} from '../contract.ts';
import {
  appendLog,
  asTask,
  clearRuntimeResources,
  clearRuntimeResourcesExceptBrowser,
  errorMessage,
  failedOutcome,
  finalizeAndReleaseProtocolRuntime,
  finalizeProxy,
  firstNonEmptyString,
  getAccountBinding,
  getBrowserNode,
  requireProtocolClient,
  setGoogleFamilyState,
  setGoogleFamilyStateWithOptions,
  setGooglePlayRegion,
  taskModuleConfig,
  type RuntimeTask,
} from '../runtime.ts';
import {
  GOOGLE_FAMILY_LINK_KIND,
  GOOGLE_FAMILY_PAGE,
  protocolInspectFamilyOverview,
  protocolInspectFamilyMemberDetailEmail,
  protocolInspectGoogleOnePlan,
  protocolInspectGooglePlayRegion,
  protocolRPCCancelFamilyInvitation,
  protocolRPCCreateFamilyGroup,
  protocolRPCInviteFamilyEmails,
  protocolRPCRemoveFamilyMember,
  summarizeGoogleFamilyRejectedInvites,
  syncGoogleFamilyOverviewPeers,
  type GoogleFamilyMemberLink,
  type GoogleProtocolFamilyMemberEntry,
  type GoogleProtocolFamilyOverview,
} from './protocol_family_overview.ts';
import {
  googleProtocolHasBrowser,
  isGoogleProtocolAuthRequiredError,
  isWizValidForWrite,
  withBorrowedBrowserForProtocol,
  type GoogleWizPageContext,
} from './protocol_client.ts';
import {
  filterGoogleFamilyInviteBlockedEmails,
  getOrCreateFamilyMemberQueue,
  setFamilyRunPlan,
  type GoogleFamilyMemberCandidate,
  type GoogleFamilyRunPlan,
} from './family_queue.ts';
import {
  ensureManagerPlayRegionRecorded,
  existingGooglePlayRegion,
} from './family_payments.ts';
import {
  cancelGoogleFamilyPendingInvitation,
  inspectGoogleFamilyMemberDetail,
  removeGoogleFamilyJoinedMember,
  resetRemovedGoogleFamilyMemberState,
  type GoogleFamilyMemberDetailInfo,
} from './family_remove.ts';
import {
  createGoogleFamilyGroup,
  inspectGoogleFamilyDetails,
  inviteGoogleFamilyEmailsBatch,
  snapshotManagerAccountState,
} from './family_setup.ts';

export function finalizeAndReleaseProtocolAccountWithOutcome(
  req: NodeRequest,
  task: RuntimeTask,
  successful: boolean,
): void {
  const errs: string[] = [];
  try {
    finalizeAndReleaseProtocolRuntime();
  } catch (err) {
    errs.push(errorMessage(err));
  }
  try {
    finalizeProxy(req, task, successful);
  } catch (err) {
    errs.push(errorMessage(err));
  }
  if (getBrowserNode()?.id) {
    clearRuntimeResourcesExceptBrowser();
  } else {
    clearRuntimeResources(true);
  }
  if (errs.length > 0) {
    throw new Error(errs.join('; '));
  }
}

export function protocolInspectFamilyOverviewWithFallback(
  managerEmail: string,
): GoogleProtocolFamilyOverview {
  const client = requireProtocolClient();
  try {
    return protocolInspectFamilyOverview(client, managerEmail);
  } catch (err) {
    if (!isGoogleProtocolAuthRequiredError(err)) throw err;
  }
  appendLog('info', '读取家庭组状态触发 Google 验证，转入浏览器完成验证后同步 Cookie。');
  const browserDetails = withBorrowedBrowserForProtocol(() => inspectGoogleFamilyDetails());
  try {
    return protocolInspectFamilyOverview(requireProtocolClient(), managerEmail);
  } catch {
    return {
      kind: browserDetails.kind,
      managerEmail: '',
      googleOneShared: false,
      remainingSlots: browserDetails.remainingSlots,
      memberCount: browserDetails.memberCount,
      members: [],
      links: [],
      wiz: { at: '', fSid: '', bl: '', eptZe: '', thykhd: '' },
      url: browserDetails.url,
    };
  }
}

function protocolCreateFamilyGroupWithFallback(managerEmail: string): GoogleProtocolFamilyOverview {
  const client = requireProtocolClient();
  try {
    protocolRPCCreateFamilyGroup(client);
    const overview = protocolInspectFamilyOverview(client, managerEmail);
    if (overview.kind === GOOGLE_FAMILY_PAGE.MANAGER) return overview;
    throw new Error(`协议创建家庭组后仍未成为管理员（当前状态:${overview.kind}）`);
  } catch (err) {
    if (!isGoogleProtocolAuthRequiredError(err)) {
      throw new Error(`协议创建家庭组失败: ${errorMessage(err)}`);
    }
  }
  appendLog('info', '创建家庭组触发 Google 验证，转入浏览器完成建组。');
  const browserDetails = withBorrowedBrowserForProtocol(() => createGoogleFamilyGroup());
  try {
    return protocolInspectFamilyOverview(requireProtocolClient(), managerEmail);
  } catch {
    return {
      kind: browserDetails.kind,
      managerEmail: '',
      googleOneShared: false,
      remainingSlots: browserDetails.remainingSlots,
      memberCount: browserDetails.memberCount,
      members: [],
      links: [],
      wiz: { at: '', fSid: '', bl: '', eptZe: '', thykhd: '' },
      url: browserDetails.url,
    };
  }
}

function protocolInviteFamilyEmailsWithFallback(
  managerEmail: string,
  wiz: GoogleWizPageContext,
  targetEmails: string[],
): { sent: string[]; rejected: Record<string, string> } {
  const client = requireProtocolClient();
  appendLog(
    'info',
    `母号 ${managerEmail} 正在通过 HTTP 协议向 ${targetEmails.length} 个子号发送家庭邀请：${targetEmails.join(', ')}。`,
  );
  try {
    const rpcRes = protocolRPCInviteFamilyEmails(client, wiz, targetEmails);
    for (const [addr, reason] of Object.entries(rpcRes.rejected)) {
      appendLog('warn', `向子号 ${addr} 发送家庭邀请被拒绝（${reason}）。`);
    }
    if (!rpcRes.limitErr) {
      return { sent: rpcRes.sent, rejected: rpcRes.rejected };
    }
    throw rpcRes.limitErr;
  } catch (err) {
    if (!isGoogleProtocolAuthRequiredError(err)) throw err;
  }
  appendLog('info', '发送家庭邀请触发 Google 验证，转入浏览器发送邀请。');
  return withBorrowedBrowserForProtocol(() => inviteGoogleFamilyEmailsBatch(managerEmail, targetEmails, false));
}

export function protocolInviteFamilyMembersBatch(
  task: RuntimeTask,
  queue: ReturnType<typeof getOrCreateFamilyMemberQueue>,
  managerEmail: string,
  wiz: GoogleWizPageContext,
  targetCount: number,
): GoogleFamilyMemberCandidate[] {
  const invited: GoogleFamilyMemberCandidate[] = [];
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
    const { sent: sentEmails } = protocolInviteFamilyEmailsWithFallback(managerEmail, wiz, emails);
    for (const sentAddr of sentEmails) {
      const cand = byEmail.get(sentAddr.trim().toLowerCase());
      if (cand) invited.push(cand);
    }
    appendLog(
      'info',
      `本轮已成功发出 ${sentEmails.length}/${batch.length} 个家庭邀请（总进度 ${invited.length}/${targetCount}）。`,
    );
  }
  return invited;
}

export function executeProtocolFamilyManagerSetup(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const binding = getAccountBinding();
  if (!binding) return failedOutcome(new Error('Google 母号未绑定'));
  const managerEmail = String(binding.account.email ?? '').trim().toLowerCase();
  if (!managerEmail) return failedOutcome(new Error('Google 母号邮箱为空'));

  let client;
  try {
    client = requireProtocolClient();
  } catch (err) {
    return failedOutcome(err);
  }

  const execRange = familyExecutionRange((task.config ?? {}) as any);
  const memberLines = familyMemberAccountsFromModuleConfig(taskModuleConfig(task));
  appendLog(
    'info',
    `开始通过 HTTP 协议检测母号 ${managerEmail} 的家庭组状态（子号列表行数:${memberLines.length}）。`,
  );

  let overview: GoogleProtocolFamilyOverview;
  try {
    overview = protocolInspectFamilyOverviewWithFallback(managerEmail);
  } catch (err) {
    return failedOutcome(err);
  }

  let createdNow = false;
  switch (overview.kind) {
    case GOOGLE_FAMILY_PAGE.MEMBER:
      try {
        setGoogleFamilyState(ACCOUNT_FAMILY_ROLE_MEMBER, overview.managerEmail);
      } catch {
        // ignore
      }
      return failedOutcome(new Error(`母号 ${managerEmail} 已是其他家庭组成员，无法创建或管理新家庭组`));
    case GOOGLE_FAMILY_PAGE.UNJOINED:
      appendLog('info', `母号 ${managerEmail} 尚未创建家庭组，正在通过 HTTP 协议创建家庭组。`);
      try {
        overview = protocolCreateFamilyGroupWithFallback(managerEmail);
      } catch (err) {
        return failedOutcome(err);
      }
      createdNow = true;
      appendLog('info', `母号 ${managerEmail} 家庭组创建成功（剩余邀请名额:${overview.remainingSlots}）。`);
      break;
    case GOOGLE_FAMILY_PAGE.MANAGER:
      appendLog(
        'info',
        `母号 ${managerEmail} 已是家庭管理员，跳过创建步骤（现有成员:${overview.memberCount}，剩余邀请名额:${overview.remainingSlots}）。`,
      );
      break;
    default:
      return failedOutcome(new Error(`无法识别母号 ${managerEmail} 的 Google 家庭组状态: ${overview.url}`));
  }

  let detectedPlan = '';
  let sharedPlan = '';
  try {
    const oneInfo = protocolInspectGoogleOnePlan(client);
    detectedPlan = oneInfo.plan;
    if ((oneInfo.familyShared || overview.googleOneShared) && oneInfo.plan && oneInfo.plan !== 'none') {
      sharedPlan = oneInfo.plan;
    }
  } catch {
    // ignore optional plan check
  }

  try {
    setGoogleFamilyStateWithOptions({
      role: ACCOUNT_FAMILY_ROLE_MANAGER,
      familyGroup: managerEmail,
      plan: detectedPlan,
      recordJoinNow: createdNow,
    });
  } catch (err) {
    return failedOutcome(new Error(`写入母号家庭身份失败: ${errorMessage(err)}`));
  }
  syncGoogleFamilyOverviewPeers(managerEmail, overview, sharedPlan);

  if (execRange === FAMILY_EXECUTION_RANGE_MANAGER && memberLines.length === 0) {
    appendLog(
      'info',
      `母号模式未填写子号列表，母号 ${managerEmail} 已完成家庭管理（剩余邀请名额:${overview.remainingSlots}）。`,
    );
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: '母号家庭组已就绪',
      signal: SIGNAL_COMPLETE_REQUIRED,
    };
  }

  if (overview.remainingSlots <= 0) {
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
      appendLog('info', `子号列表无可邀请邮箱，母号 ${managerEmail} 已完成家庭管理。`);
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
    if (inviteList.length > overview.remainingSlots) {
      appendLog(
        'warn',
        `子号列表共 ${inviteList.length} 个有效邮箱，超出当前剩余邀请名额 ${overview.remainingSlots}，本轮按名额上限发送前 ${overview.remainingSlots} 个。`,
      );
      inviteList = inviteList.slice(0, overview.remainingSlots);
    }

    let sentEmails: string[];
    let rejected: Record<string, string>;
    try {
      ({ sent: sentEmails, rejected } = protocolInviteFamilyEmailsWithFallback(
        managerEmail,
        overview.wiz,
        inviteList,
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
    appendLog(
      'info',
      `母号模式（半协议）已完成：母号 ${managerEmail} 本轮共发送 ${sentEmails.length}/${totalAttempted} 个家庭邀请。`,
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
    invited = protocolInviteFamilyMembersBatch(
      task,
      queue,
      managerEmail,
      overview.wiz,
      overview.remainingSlots,
    );
  } catch (err) {
    return failedOutcome(err);
  }

  let managerPlayRegion = existingGooglePlayRegion(managerEmail);
  if (!managerPlayRegion) {
    try {
      const playRes = protocolInspectGooglePlayRegion(client);
      if (playRes.hasProfile && playRes.iso2) {
        managerPlayRegion = playRes.iso2;
        try {
          setGooglePlayRegion(playRes.iso2);
        } catch {
          // ignore
        }
      }
    } catch {
      if (googleProtocolHasBrowser()) {
        try {
          managerPlayRegion = withBorrowedBrowserForProtocol(() => ensureManagerPlayRegionRecorded(managerEmail));
        } catch {
          managerPlayRegion = '';
        }
      }
    }
  }

  const managerSnapshot = snapshotManagerAccountState();
  try {
    finalizeAndReleaseProtocolAccountWithOutcome(req, task, true);
  } catch (err) {
    return failedOutcome(new Error(`保存并释放母号会话失败: ${errorMessage(err)}`));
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
    `母号 ${managerEmail} 已完成邀请发送（本轮邀请 ${invited.length} 个子号），母号会话已保存，准备依次处理子号接受邀请。`,
  );
  return {
    status: 'complete',
    resultCode: 'success',
    resultMessage: `母号已发送 ${invited.length} 个家庭邀请`,
    signal: SIGNAL_FAMILY_MEMBERS_JOIN_REQUIRED,
  };
}

export function executeProtocolFamilyManagerRemove(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const binding = getAccountBinding();
  if (!binding) return failedOutcome(new Error('Google 母号未绑定'));
  const managerEmail = String(binding.account.email ?? '').trim().toLowerCase();
  if (!managerEmail) return failedOutcome(new Error('Google 母号邮箱为空'));

  let client;
  try {
    client = requireProtocolClient();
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
    appendLog(
      'info',
      `开始通过 HTTP 协议检测母号 ${managerEmail} 的家庭组成员（子号列表为空，将移除全部成员与待接受邀请）。`,
    );
  } else {
    appendLog(
      'info',
      `开始通过 HTTP 协议检测母号 ${managerEmail} 的家庭组成员（目标移除 ${targetOrder.length} 个指定子号：${targetOrder.join(
        ', ',
      )}）。`,
    );
  }

  let overview: GoogleProtocolFamilyOverview;
  try {
    overview = protocolInspectFamilyOverviewWithFallback(managerEmail);
  } catch (err) {
    return failedOutcome(err);
  }

  switch (overview.kind) {
    case GOOGLE_FAMILY_PAGE.UNJOINED:
      try {
        setGoogleFamilyState(ACCOUNT_FAMILY_ROLE_UNJOINED, '');
      } catch {
        // ignore
      }
      return failedOutcome(new Error(`母号 ${managerEmail} 尚未创建家庭组，无法移除成员`));
    case GOOGLE_FAMILY_PAGE.MEMBER:
      try {
        setGoogleFamilyState(ACCOUNT_FAMILY_ROLE_MEMBER, overview.managerEmail);
      } catch {
        // ignore
      }
      return failedOutcome(new Error(`母号 ${managerEmail} 不是家庭管理员，无法移除成员`));
    case GOOGLE_FAMILY_PAGE.MANAGER: {
      let detectedPlan = '';
      try {
        detectedPlan = protocolInspectGoogleOnePlan(client).plan;
      } catch {
        detectedPlan = '';
      }
      try {
        setGoogleFamilyStateWithOptions({
          role: ACCOUNT_FAMILY_ROLE_MANAGER,
          familyGroup: managerEmail,
          plan: detectedPlan,
        });
      } catch (err) {
        return failedOutcome(new Error(`写入母号家庭身份失败: ${errorMessage(err)}`));
      }
      break;
    }
    default:
      return failedOutcome(new Error(`无法识别母号 ${managerEmail} 的 Google 家庭组状态: ${overview.url}`));
  }

  const memberByID = new Map<string, GoogleProtocolFamilyMemberEntry>();
  for (const m of overview.members) memberByID.set(m.id, m);

  let links: GoogleFamilyMemberLink[] = [...overview.links];
  if (links.length === 0 && overview.members.length > 0) {
    links = overview.members.map((m) => ({
      kind: m.kind,
      id: m.id,
      detailUrl: `https://myaccount.google.com/family/member/g/${m.id}`,
      removeUrl: `https://myaccount.google.com/family/remove/g/${m.id}`,
    }));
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

  let wiz = overview.wiz;
  const removedMembers: string[] = [];
  const canceledInvites: string[] = [];
  const matchedTargets = new Set<string>();
  const failedItems: string[] = [];
  const raptRef = { value: '' };

  for (const link of links) {
    if (!removeAll && matchedTargets.size >= targetSet.size) break;

    let email = '';
    let isManagerSelf = false;
    const known = memberByID.get(link.id);
    if (known && link.kind === GOOGLE_FAMILY_LINK_KIND.JOINED) {
      email = known.email;
      isManagerSelf = known.isManager;
    } else {
      try {
        const det = protocolInspectFamilyMemberDetailEmail(client, link, managerEmail);
        email = det.email;
        isManagerSelf = det.isSelf;
        if (isWizValidForWrite(det.wiz)) wiz = det.wiz;
      } catch (detErr) {
        if (isGoogleProtocolAuthRequiredError(detErr)) {
          try {
            const info: GoogleFamilyMemberDetailInfo = withBorrowedBrowserForProtocol((node) =>
              inspectGoogleFamilyMemberDetail(node, link, managerEmail),
            );
            email = info.email;
            isManagerSelf = info.isManagerSelf;
          } catch (bErr) {
            failedItems.push(`${link.id}(${errorMessage(bErr)})`);
            appendLog('warn', `读取成员详情页 ${link.detailUrl} 失败: ${errorMessage(bErr)}`);
            continue;
          }
        } else {
          failedItems.push(`${link.id}(${errorMessage(detErr)})`);
          appendLog('warn', `读取成员详情页 ${link.detailUrl} 失败: ${errorMessage(detErr)}`);
          continue;
        }
      }
    }

    if (isManagerSelf) continue;
    const memberLabel = firstNonEmptyString(email, link.id);
    if (!removeAll) {
      if (!email || !targetSet.has(email)) continue;
      matchedTargets.add(email);
    }

    if (link.kind === GOOGLE_FAMILY_LINK_KIND.INVITATION) {
      appendLog('info', `正在通过 HTTP 协议取消母号 ${managerEmail} 对 ${memberLabel} 的待接受家庭邀请。`);
      try {
        protocolRPCCancelFamilyInvitation(client, wiz, link.id);
      } catch (cancelErr) {
        if (isGoogleProtocolAuthRequiredError(cancelErr)) {
          appendLog('info', `取消邀请 ${memberLabel} 触发验证，转入浏览器处理。`);
          try {
            withBorrowedBrowserForProtocol((node) => {
              inspectGoogleFamilyMemberDetail(node, link, managerEmail);
              cancelGoogleFamilyPendingInvitation(node, link, raptRef);
            });
          } catch (bErr) {
            failedItems.push(`${memberLabel}(${errorMessage(bErr)})`);
            appendLog('warn', `取消家庭邀请 ${memberLabel} 失败: ${errorMessage(bErr)}`);
            continue;
          }
        } else {
          failedItems.push(`${memberLabel}(${errorMessage(cancelErr)})`);
          appendLog('warn', `取消家庭邀请 ${memberLabel} 失败: ${errorMessage(cancelErr)}`);
          continue;
        }
      }
      canceledInvites.push(memberLabel);
      appendLog('info', `已取消对 ${memberLabel} 的待接受家庭邀请。`);
      continue;
    }

    appendLog('info', `正在通过 HTTP 协议从母号 ${managerEmail} 的家庭组中移除成员 ${memberLabel}。`);
    try {
      protocolRPCRemoveFamilyMember(client, wiz, link.id, raptRef.value);
    } catch (removeErr) {
      if (isGoogleProtocolAuthRequiredError(removeErr)) {
        appendLog('info', `移除成员 ${memberLabel} 触发 Google 二次验证，转入浏览器完成验证。`);
        try {
          withBorrowedBrowserForProtocol((node) => {
            if (!raptRef.value) {
              inspectGoogleFamilyMemberDetail(node, link, managerEmail);
            }
            removeGoogleFamilyJoinedMember(node, link, raptRef);
          });
          try {
            const refreshed = protocolInspectFamilyOverview(requireProtocolClient(), managerEmail);
            if (isWizValidForWrite(refreshed.wiz)) wiz = refreshed.wiz;
          } catch {
            // ignore
          }
        } catch (bErr) {
          failedItems.push(`${memberLabel}(${errorMessage(bErr)})`);
          appendLog('warn', `移除家庭成员 ${memberLabel} 失败: ${errorMessage(bErr)}`);
          continue;
        }
      } else {
        failedItems.push(`${memberLabel}(${errorMessage(removeErr)})`);
        appendLog('warn', `移除家庭成员 ${memberLabel} 失败: ${errorMessage(removeErr)}`);
        continue;
      }
    }
    removedMembers.push(memberLabel);
    if (email) resetRemovedGoogleFamilyMemberState(email, managerEmail);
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
