import type { NodeOutcome, NodeRequest } from '@am/sdk';
import { browserGetHTML, type ControlNode } from '@am/compat';
import {
  ACCOUNT_FAMILY_PLAN_NONE,
  ACCOUNT_FAMILY_PLAN_PRO,
  ACCOUNT_FAMILY_PLAN_STORAGE,
  ACCOUNT_FAMILY_PLAN_ULTRA,
  ACCOUNT_FAMILY_ROLE_MANAGER,
  ACCOUNT_FAMILY_ROLE_MEMBER,
  ACCOUNT_FAMILY_ROLE_UNJOINED,
  ACCOUNT_FIELD_FAMILY_GROUP,
  ACCOUNT_FIELD_FAMILY_PLAN,
  MODULE_SETTING_CHECK_FAMILY_COOLDOWN_ENABLED,
  MODULE_SETTING_CHECK_FAMILY_ENABLED,
  MODULE_SETTING_CHECK_PERSONAL_PLAN_ENABLED,
  NODE_CHECK_FAMILY,
  TASK_TYPE_GOOGLE,
} from '../contract.ts';
import {
  appendLog,
  asTask,
  errorMessage,
  failedOutcome,
  firstNonEmptyString,
  getAccountBinding,
  googleModuleBool,
  googleNextMaintenanceSignalAfter,
  requireBrowserNode,
  requireProtocolClient,
  setGoogleAccountPlan,
  setGoogleFamilyStateWithOptions,
  taskModuleConfig,
  type RuntimeTask,
} from '../runtime.ts';
import { openGoogleURLWithNetworkProtocolRetry } from './navigation_error.ts';
import {
  canRotateGoogleProxy,
  isGoogleProxySwitchableError,
  switchGoogleLoginProxy,
} from './open_login_page.ts';
import {
  ERR_GOOGLE_FAMILY_CREATE_REDIRECTED_TO_DETAILS,
  GOOGLE_BATCH_EXECUTE_FAILED_PRECONDITION,
  GOOGLE_FAMILY_LINK_KIND,
  GOOGLE_FAMILY_PAGE,
  parseGoogleFamilyMemberDetailDS2,
  parseGoogleOneHomeDS2,
  protocolInspectFamilyOverview,
  protocolInspectGoogleOnePlan,
  protocolRPCFetchCreateFamilyAuditToken,
  syncGoogleFamilyOverviewPeers,
  type GoogleProtocolFamilyOverview,
  type GoogleProtocolOnePlanInfo,
} from './protocol_family_overview.ts';
import {
  appendGoogleQueryParam,
} from './protocol_family_overview.ts';
import {
  GOOGLE_PROTOCOL_ONE_BASE_URL,
  GoogleBatchExecuteError,
  googleProtocolHasBrowser,
  googleProtocolSyncedClient,
  googleProtocolSyncedClientKeepBrowser,
  googleProtocolWrapBrowserNode,
} from './protocol_client.ts';
import { familyRoleDisplayLabel } from './family_queue.ts';
import { collectGoogleFamilyMemberLinks } from './family_remove.ts';
import { inspectGoogleFamilyDetails } from './family_setup.ts';

interface GoogleFamilyCheckOptions {
  personalPlan: boolean;
  cooldown: boolean;
  familyInfo: boolean;
}

function googleFamilyCheckOptionsFromTask(task: RuntimeTask): GoogleFamilyCheckOptions {
  const cfg = taskModuleConfig(task);
  return {
    personalPlan: googleModuleBool(cfg, MODULE_SETTING_CHECK_PERSONAL_PLAN_ENABLED),
    cooldown: googleModuleBool(cfg, MODULE_SETTING_CHECK_FAMILY_COOLDOWN_ENABLED),
    familyInfo: googleModuleBool(cfg, MODULE_SETTING_CHECK_FAMILY_ENABLED),
  };
}

function checkOptionsAny(o: GoogleFamilyCheckOptions): boolean {
  return o.personalPlan || o.cooldown || o.familyInfo;
}

function checkOptionsLabel(o: GoogleFamilyCheckOptions): string {
  const parts: string[] = [];
  if (o.personalPlan) parts.push('个人套餐');
  if (o.cooldown) parts.push('家庭冷却');
  if (o.familyInfo) parts.push('家庭信息');
  return parts.length > 0 ? parts.join('、') : '家庭与套餐';
}

export function resolveGooglePersonalPlan(
  info: GoogleProtocolOnePlanInfo,
  accountEmail: string,
): string {
  const sharer = String(info.sharerEmail ?? '').trim().toLowerCase();
  const self = String(accountEmail ?? '').trim().toLowerCase();
  if (sharer && sharer !== self) return ACCOUNT_FAMILY_PLAN_NONE;
  const plan = String(info.plan ?? '').trim();
  return plan || ACCOUNT_FAMILY_PLAN_NONE;
}

function familyPlanDisplayLabel(plan: string): string {
  switch (String(plan ?? '').trim()) {
    case ACCOUNT_FAMILY_PLAN_NONE:
      return '无套餐';
    case ACCOUNT_FAMILY_PLAN_PRO:
      return 'AI Pro';
    case ACCOUNT_FAMILY_PLAN_ULTRA:
      return 'AI Ultra';
    case ACCOUNT_FAMILY_PLAN_STORAGE:
      return '普通存储';
    default:
      return '未知';
  }
}

function formatGoogleFamilyCheckSummary(
  opts: GoogleFamilyCheckOptions,
  personalPlan: string,
  cooldownLabel: string,
  role: string,
  familyGroup: string,
  familyPlan: string,
): string {
  const parts: string[] = [];
  if (opts.personalPlan && personalPlan.trim()) {
    parts.push(`个人套餐=${familyPlanDisplayLabel(personalPlan)}`);
  }
  if (opts.cooldown && cooldownLabel.trim()) {
    parts.push(`家庭冷却=${cooldownLabel.trim()}`);
  }
  if (opts.familyInfo || (opts.cooldown && role)) {
    parts.push(`身份=${familyRoleDisplayLabel(role)}`);
    if (familyGroup.trim()) {
      parts.push(`家庭=${familyGroup.trim()}`);
    }
  }
  if (opts.familyInfo && familyPlan.trim()) {
    parts.push(`家庭套餐=${familyPlanDisplayLabel(familyPlan)}`);
  }
  return parts.join('，');
}

function inspectAndSaveGoogleFamilyByProtocol(
  client: ReturnType<typeof requireProtocolClient>,
  accountEmail: string,
  opts: GoogleFamilyCheckOptions,
): { summary: string; ok: boolean } {
  let overview: GoogleProtocolFamilyOverview | null = null;
  let role = '';
  let familyGroup = '';
  let oneInfo: GoogleProtocolOnePlanInfo | null = null;
  let personalPlan = '';
  let detectedFamilyPlan = '';
  let sharedPlan = '';
  let cooldownDetected = false;
  let cooldownLabel = '';

  if (opts.familyInfo || opts.cooldown) {
    overview = protocolInspectFamilyOverview(client, accountEmail);
    if (overview.kind === GOOGLE_FAMILY_PAGE.UNKNOWN) {
      return { summary: '', ok: false };
    }
    if (overview.kind === GOOGLE_FAMILY_PAGE.UNJOINED) {
      role = ACCOUNT_FAMILY_ROLE_UNJOINED;
      familyGroup = '';
    } else if (overview.kind === GOOGLE_FAMILY_PAGE.MANAGER) {
      role = ACCOUNT_FAMILY_ROLE_MANAGER;
      familyGroup = firstNonEmptyString(overview.managerEmail, accountEmail);
    } else if (overview.kind === GOOGLE_FAMILY_PAGE.MEMBER) {
      role = ACCOUNT_FAMILY_ROLE_MEMBER;
      familyGroup = overview.managerEmail;
    } else {
      return { summary: '', ok: false };
    }
  }

  if (opts.personalPlan || opts.familyInfo) {
    try {
      oneInfo = protocolInspectGoogleOnePlan(client);
    } catch (planErr) {
      if (opts.personalPlan) throw planErr;
      oneInfo = null;
    }
  }

  if (opts.personalPlan && oneInfo) {
    personalPlan = resolveGooglePersonalPlan(oneInfo, accountEmail);
    try {
      setGoogleAccountPlan(personalPlan);
    } catch (saveErr) {
      appendLog('warn', `写入 Google 账号套餐失败: ${errorMessage(saveErr)}`);
    }
  }

  if (opts.familyInfo) {
    if (role === ACCOUNT_FAMILY_ROLE_MEMBER && !familyGroup && oneInfo?.sharerEmail) {
      familyGroup = oneInfo.sharerEmail;
    }
    if (oneInfo) {
      if (role === ACCOUNT_FAMILY_ROLE_UNJOINED) {
        detectedFamilyPlan = ACCOUNT_FAMILY_PLAN_NONE;
      } else {
        detectedFamilyPlan = oneInfo.plan;
        if (
          (oneInfo.familyShared || overview?.googleOneShared) &&
          oneInfo.plan &&
          oneInfo.plan !== ACCOUNT_FAMILY_PLAN_NONE
        ) {
          sharedPlan = oneInfo.plan;
        }
      }
    }
  }

  if (opts.cooldown) {
    if (role === ACCOUNT_FAMILY_ROLE_UNJOINED) {
      try {
        protocolRPCFetchCreateFamilyAuditToken(client);
        cooldownLabel = '无冷却';
      } catch (err) {
        if (err === ERR_GOOGLE_FAMILY_CREATE_REDIRECTED_TO_DETAILS) {
          role = ACCOUNT_FAMILY_ROLE_MEMBER;
          cooldownLabel = '已在家庭中';
        } else if (
          err instanceof GoogleBatchExecuteError &&
          err.statusCode === GOOGLE_BATCH_EXECUTE_FAILED_PRECONDITION
        ) {
          cooldownDetected = true;
          cooldownLabel = '冷却中';
        } else {
          throw err;
        }
      }
    } else if (role === ACCOUNT_FAMILY_ROLE_MANAGER || role === ACCOUNT_FAMILY_ROLE_MEMBER) {
      cooldownLabel = '已在家庭中';
    }
  }

  if (opts.familyInfo || opts.cooldown) {
    if (overview && !overview.managerEmail && familyGroup) {
      overview.managerEmail = familyGroup;
    }
    try {
      setGoogleFamilyStateWithOptions({
        role,
        familyGroup,
        plan: detectedFamilyPlan,
        recordJoinNowIfMissing: true,
        cooldownDetected,
        cooldownChecked: opts.cooldown,
      });
    } catch (saveErr) {
      appendLog('warn', `写入 Google 家庭信息失败: ${errorMessage(saveErr)}`);
    }
    if (opts.familyInfo && overview && (role === ACCOUNT_FAMILY_ROLE_MANAGER || role === ACCOUNT_FAMILY_ROLE_MEMBER)) {
      syncGoogleFamilyOverviewPeers(accountEmail, overview, sharedPlan);
    }
  }

  let effectiveFamilyPlan = '';
  if (opts.familyInfo) {
    effectiveFamilyPlan = detectedFamilyPlan;
    if (!effectiveFamilyPlan) {
      effectiveFamilyPlan = String(
        getAccountBinding()?.account?.pluginData?.[TASK_TYPE_GOOGLE]?.[ACCOUNT_FIELD_FAMILY_PLAN] ?? '',
      ).trim();
    }
  }
  const summary = formatGoogleFamilyCheckSummary(
    opts,
    personalPlan,
    cooldownLabel,
    role,
    familyGroup,
    effectiveFamilyPlan,
  );
  return { summary, ok: true };
}

export function executeCheckFamily(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const opts = googleFamilyCheckOptionsFromTask(task);
  if (!checkOptionsAny(opts)) {
    return { status: 'complete', signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_FAMILY) };
  }
  const binding = getAccountBinding();
  if (!binding) return failedOutcome(new Error('Google 账号未绑定'));
  const accountEmail = String(binding.account.email ?? '').trim().toLowerCase();

  let details;
  if (opts.familyInfo || opts.cooldown) {
    try {
      details = inspectGoogleFamilyDetails();
    } catch (err) {
      return failedOutcome(err);
    }
  }

  const client = googleProtocolSyncedClientKeepBrowser();
  if (client) {
    try {
      const protoRes = inspectAndSaveGoogleFamilyByProtocol(client, accountEmail, opts);
      if (protoRes.ok) {
        appendLog('info', `Google ${checkOptionsLabel(opts)}查询完成：${protoRes.summary}。`);
        return {
          status: 'complete',
          resultMessage: protoRes.summary,
          signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_FAMILY),
        };
      }
    } catch {
      // fall through to browser inspection
    }
  }

  let personalPlan = '';
  if (opts.personalPlan) {
    let node;
    try {
      node = requireBrowserNode();
    } catch {
      return failedOutcome(new Error('Google 浏览器未初始化，无法查询个人套餐'));
    }
    const targetURL = `${GOOGLE_PROTOCOL_ONE_BASE_URL.replace(/\/+$/, '')}/home?hl=en`;
    try {
      openGoogleURLWithNetworkProtocolRetry(node, targetURL);
    } catch (navErr) {
      return failedOutcome(new Error(`打开 Google One 首页失败: ${errorMessage(navErr)}`));
    }
    let html: string;
    try {
      html = browserGetHTML(0, node);
    } catch (htmlErr) {
      return failedOutcome(new Error(`读取 Google One 页面失败: ${errorMessage(htmlErr)}`));
    }
    const { info, ok } = parseGoogleOneHomeDS2(html);
    if (!ok) {
      return failedOutcome(new Error('未能从 Google One 页面解析个人套餐数据'));
    }
    personalPlan = resolveGooglePersonalPlan(info, accountEmail);
    try {
      setGoogleAccountPlan(personalPlan);
    } catch (saveErr) {
      appendLog('warn', `写入 Google 账号套餐失败: ${errorMessage(saveErr)}`);
    }
  }

  let role = '';
  let familyGroup = '';
  let cooldownLabel = '';
  if (opts.familyInfo || opts.cooldown) {
    switch (details?.kind) {
      case GOOGLE_FAMILY_PAGE.UNJOINED:
        role = ACCOUNT_FAMILY_ROLE_UNJOINED;
        break;
      case GOOGLE_FAMILY_PAGE.MANAGER:
        role = ACCOUNT_FAMILY_ROLE_MANAGER;
        familyGroup = accountEmail;
        break;
      case GOOGLE_FAMILY_PAGE.MEMBER:
        role = ACCOUNT_FAMILY_ROLE_MEMBER;
        try {
          const node = requireBrowserNode();
          const links = collectGoogleFamilyMemberLinks(node);
          for (const link of links) {
            if (link.kind !== GOOGLE_FAMILY_LINK_KIND.JOINED) continue;
            try {
              openGoogleURLWithNetworkProtocolRetry(node, appendGoogleQueryParam(link.detailUrl, 'hl', 'en'));
              const html = browserGetHTML(0, node);
              const parsed = parseGoogleFamilyMemberDetailDS2(html, '');
              if (parsed.detectedManager) familyGroup = parsed.detectedManager;
            } catch {
              // ignore
            }
            break;
          }
        } catch {
          // ignore if no browser
        }
        break;
      default:
        return failedOutcome(new Error(`无法识别 Google 家庭组页面状态: ${details?.url ?? ''}`));
    }

    if (opts.cooldown) {
      if (role === ACCOUNT_FAMILY_ROLE_UNJOINED) {
        return failedOutcome(new Error('协议客户端不可用，无法通过只读预检确认未入组账号的家庭冷却状态'));
      }
      cooldownLabel = '已在家庭中';
    }

    try {
      setGoogleFamilyStateWithOptions({ role, familyGroup, recordJoinNowIfMissing: true });
    } catch (saveErr) {
      appendLog('warn', `写入 Google 家庭状态失败: ${errorMessage(saveErr)}`);
    }
  }

  const updatedBinding = getAccountBinding();
  const effectiveFamilyPlan = opts.familyInfo
    ? String(updatedBinding?.account?.pluginData?.[TASK_TYPE_GOOGLE]?.[ACCOUNT_FIELD_FAMILY_PLAN] ?? '').trim()
    : '';
  if (!familyGroup && (opts.familyInfo || opts.cooldown)) {
    familyGroup = String(
      updatedBinding?.account?.pluginData?.[TASK_TYPE_GOOGLE]?.[ACCOUNT_FIELD_FAMILY_GROUP] ?? '',
    ).trim();
  }
  const summary = formatGoogleFamilyCheckSummary(
    opts,
    personalPlan,
    cooldownLabel,
    role,
    familyGroup,
    effectiveFamilyPlan,
  );
  appendLog('info', `Google ${checkOptionsLabel(opts)}查询完成：${summary}。`);
  return {
    status: 'complete',
    resultMessage: summary,
    signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_FAMILY),
  };
}

export function executeProtocolCheckFamily(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const opts = googleFamilyCheckOptionsFromTask(task);
  if (!checkOptionsAny(opts)) {
    return { status: 'complete', signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_FAMILY) };
  }
  const binding = getAccountBinding();
  if (!binding) return failedOutcome(new Error('Google 账号未绑定'));
  const accountEmail = String(binding.account.email ?? '').trim().toLowerCase();

  let client = googleProtocolSyncedClient();
  if (!client) {
    return googleProtocolWrapBrowserNode(() => executeCheckFamily(req));
  }

  appendLog('info', `正在通过 HTTP 协议查询 Google ${checkOptionsLabel(opts)}。`);
  let res: { summary: string; ok: boolean } = { summary: '', ok: false };
  let inspectErr: unknown = null;
  try {
    res = inspectAndSaveGoogleFamilyByProtocol(client, accountEmail, opts);
  } catch (err) {
    inspectErr = err;
  }

  if (inspectErr && isGoogleProxySwitchableError(inspectErr) && canRotateGoogleProxy(task)) {
    try {
      const nextProxy = switchGoogleLoginProxy(req, task, { id: '' } as ControlNode);
      appendLog(
        'info',
        `HTTP 协议查询 Google ${checkOptionsLabel(opts)}遇到代理异常，已切换新代理（出口:${firstNonEmptyString(
          nextProxy.ipAddress,
          nextProxy.label,
          nextProxy.host,
        )}）并重试协议查询。`,
      );
      try {
        client = requireProtocolClient();
        res = inspectAndSaveGoogleFamilyByProtocol(client, accountEmail, opts);
        inspectErr = null;
      } catch (retryErr) {
        inspectErr = retryErr;
      }
    } catch (switchErr) {
      appendLog(
        'warn',
        `HTTP 协议查询 Google ${checkOptionsLabel(opts)}遇到代理异常，切换新代理失败: ${errorMessage(switchErr)}。`,
      );
    }
  }

  if (inspectErr || !res.ok) {
    if (inspectErr) {
      appendLog('info', `Google ${checkOptionsLabel(opts)}协议查询需要浏览器辅助（${errorMessage(inspectErr)}），转入浏览器复查。`);
    } else {
      appendLog('info', `HTTP 协议未能识别 Google ${checkOptionsLabel(opts)}页面状态，转入浏览器复查。`);
    }
    return googleProtocolWrapBrowserNode(() => executeCheckFamily(req));
  }

  if (!googleProtocolHasBrowser()) {
    appendLog('info', `Google ${checkOptionsLabel(opts)}协议查询完成：${res.summary}（未启动浏览器）。`);
  } else {
    appendLog('info', `Google ${checkOptionsLabel(opts)}协议查询完成：${res.summary}。`);
  }
  return {
    status: 'complete',
    resultMessage: res.summary,
    signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_FAMILY),
  };
}
