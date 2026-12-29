import type { ActionRequest, TickResult } from '@am/sdk';
import {
  FAMILY_EXECUTION_RANGE_DELETE,
  FAMILY_EXECUTION_RANGE_REMOVE,
  MODULE_GOOGLE,
  WORKFLOW_FAMILY_PROTOCOL,
  WORKFLOW_PROTOCOL_LOGIN,
} from '../contract.ts';
import {
  findFamilyGroupByManagerEmail,
  handleFamilyGroupCheckAntigravity,
  handleFamilyGroupConfirmInvite,
  handleFamilyGroupCreate,
  handleFamilyGroupDelete,
  handleFamilyGroupDetail,
  handleFamilyGroupDissolve,
  handleFamilyGroupMemberDetail,
  handleFamilyGroupProtocolCreate,
  handleFamilyGroupProtocolInvite,
  handleFamilyGroupProtocolRemove,
  handleFamilyGroupQueueTask,
  handleFamilyGroupRefresh,
  handleFamilyGroupRemoveHistory,
  handleFamilyGroupRemoveMember,
  handleFamilyGroupStageMembers,
  handleFamilyGroupUpdate,
  handleFamilyGroupUpdateMember,
  handleFamilyGroupUpdateMemberStatus,
  handleFamilyGroupUpdateState,
  handleFamilyGroupsList,
  handleFamilyJoinSettingsGet,
  handleFamilyJoinSettingsSave,
  loadFamilyGroupDoc,
  mutateFamilyGroupDoc,
  recordRemovedMember,
  setManagerCookieExpired,
  taskMemberEmailsFromConfig,
  tryRefreshAccountFamilyCooldown,
  tryRefreshFamilyGroupDoc,
} from './families.ts';
import {
  handleOperationLogsList,
  latestTaskSessionID,
  taskAccountSettings,
  taskRuntimeConfig,
  TASK_STATUS_COMPLETED,
  workbenchActionError,
  type StoredTaskRecord,
} from './helpers.ts';
import { TOTAL_FAMILY_SLOTS } from './types.ts';
import {
  handleIntakeAssignmentsDelete,
  handleIntakeAssignmentsList,
  handleIntakeAssignmentsSave,
  handleIntakeAutoPollSave,
  handleIntakePushesUpdate,
  handleIntakeRun,
  handleIntakeSitesCheck,
  handleIntakeSitesDelete,
  handleIntakeSitesListWithState,
  handleIntakeSitesSave,
  runIntakeTickMode,
} from './intake.ts';
import {
  handleIntakeProxiesDelete,
  handleIntakeProxiesList,
  handleIntakeProxiesSave,
  handleIntakeProxiesStatus,
} from './intake_proxies.ts';
import { handleJobsStop, handleJobsSubmit } from './jobs.ts';
import {
  handleTeamCreate,
  handleTeamCreateUsers,
  handleTeamDelete,
  handleTeamDeleteUsers,
  handleTeamQueueLogin,
  handleTeamRefresh,
  handleTeamResinSubscriptions,
  handleTeamsList,
  handleTeamUpdate,
} from './teams.ts';

export function dispatchWorkbenchAction(req: ActionRequest): unknown {
  const payload = req.payload ?? {};
  switch (req.action) {
    case 'jobs/submit':
      return handleJobsSubmit(payload);
    case 'jobs/stop':
      return handleJobsStop(payload);

    case 'family-groups/list':
      return handleFamilyGroupsList();
    case 'family-groups/detail':
      return handleFamilyGroupDetail(payload);
    case 'family-groups/create':
      return handleFamilyGroupCreate(payload);
    case 'family-groups/update':
      return handleFamilyGroupUpdate(payload);
    case 'family-groups/delete':
      return handleFamilyGroupDelete(payload);
    case 'family-groups/update-group-state':
      return handleFamilyGroupUpdateState(payload);
    case 'family-groups/stage-members':
      return handleFamilyGroupStageMembers(payload);
    case 'family-groups/member-detail':
      return handleFamilyGroupMemberDetail(payload);
    case 'family-groups/update-member':
      return handleFamilyGroupUpdateMember(payload);
    case 'family-groups/remove-member':
      return handleFamilyGroupRemoveMember(payload);
    case 'family-groups/remove-history':
      return handleFamilyGroupRemoveHistory(payload);
    case 'family-groups/update-member-status':
      return handleFamilyGroupUpdateMemberStatus(payload);
    case 'family-groups/refresh':
      return handleFamilyGroupRefresh(payload);
    case 'family-groups/protocol-create':
      return handleFamilyGroupProtocolCreate(payload);
    case 'family-groups/protocol-invite':
      return handleFamilyGroupProtocolInvite(payload);
    case 'family-groups/protocol-remove':
      return handleFamilyGroupProtocolRemove(payload);
    case 'family-groups/confirm-invite':
      return handleFamilyGroupConfirmInvite(payload);
    case 'family-groups/check-antigravity':
      return handleFamilyGroupCheckAntigravity(payload);
    case 'family-groups/dissolve':
      return handleFamilyGroupDissolve(payload);
    case 'family-groups/queue-task':
      return handleFamilyGroupQueueTask(payload);
    case 'family-groups/join-settings/get':
      return handleFamilyJoinSettingsGet();
    case 'family-groups/join-settings/save':
      return handleFamilyJoinSettingsSave(payload);

    case 'teams/list':
      return handleTeamsList();
    case 'teams/create':
      return handleTeamCreate(payload);
    case 'teams/update':
      return handleTeamUpdate(payload);
    case 'teams/delete':
      return handleTeamDelete(payload);
    case 'teams/refresh':
      return handleTeamRefresh(payload);
    case 'teams/create-users':
      return handleTeamCreateUsers(payload);
    case 'teams/delete-users':
      return handleTeamDeleteUsers(payload);
    case 'teams/queue-login':
      return handleTeamQueueLogin(payload);
    case 'teams/resin-subscriptions':
      return handleTeamResinSubscriptions();

    case 'account-intake/sites/list':
      return handleIntakeSitesListWithState();
    case 'account-intake/sites/save':
      return handleIntakeSitesSave(payload);
    case 'account-intake/sites/delete':
      return handleIntakeSitesDelete(payload);
    case 'account-intake/sites/check':
      return handleIntakeSitesCheck(payload);
    case 'account-intake/auto-poll/save':
      return handleIntakeAutoPollSave(payload);
    case 'account-intake/assignments/list':
      return handleIntakeAssignmentsList();
    case 'account-intake/assignments/save':
      return handleIntakeAssignmentsSave(payload);
    case 'account-intake/assignments/delete':
      return handleIntakeAssignmentsDelete(payload);
    case 'account-intake/pushes/update':
      return handleIntakePushesUpdate(payload);
    case 'account-intake/proxies/list':
      return handleIntakeProxiesList();
    case 'account-intake/proxies/save':
      return handleIntakeProxiesSave(payload);
    case 'account-intake/proxies/status':
      return handleIntakeProxiesStatus(payload);
    case 'account-intake/proxies/delete':
      return handleIntakeProxiesDelete(payload);
    case 'account-intake/run':
      return handleIntakeRun();

    case 'operation-logs/list':
      return handleOperationLogsList(payload);
    default:
      throw workbenchActionError('UNKNOWN_ACTION', `unknown google workbench action: ${req.action}`);
  }
}

export function handleWorkbenchTick(): TickResult {
  const active = runIntakeTickMode(true);
  return { sleep: !active };
}

function taskCompletedCleanly(rawTask: Partial<StoredTaskRecord> | undefined | null): boolean {
  if (!rawTask || typeof rawTask !== 'object') return false;
  if (rawTask.status !== TASK_STATUS_COMPLETED) return false;
  const isFailureKey = (key: string): boolean => {
    const lower = key.trim().toLowerCase();
    return lower === 'failure' || lower === 'failed' || lower === 'exception' || lower === 'error';
  };
  for (const counters of [rawTask.runStats, rawTask.runSummaryCounters]) {
    if (!counters || typeof counters !== 'object') continue;
    for (const [k, v] of Object.entries(counters)) {
      if (isFailureKey(k) && typeof v === 'number' && v > 0) {
        return false;
      }
    }
  }
  if (Array.isArray(rawTask.nodes)) {
    for (const node of rawTask.nodes) {
      if (!node || typeof node !== 'object') continue;
      const status = String(node.status ?? '').trim().toLowerCase();
      const resultCode = String(node.resultCode ?? '').trim().toLowerCase();
      if (status === 'failed' || resultCode === 'failure' || resultCode === 'exception') {
        return false;
      }
    }
  }
  return true;
}

export function handleWorkbenchTaskFinished(req: ActionRequest): void {
  const rawTask = (req.task ?? (req.payload as { task?: unknown } | undefined)?.task ?? req.payload) as
    | Partial<StoredTaskRecord>
    | undefined;
  if (!rawTask || typeof rawTask !== 'object') return;
  if (String(rawTask.moduleId ?? '').trim() !== MODULE_GOOGLE) return;

  const rt = taskRuntimeConfig(rawTask.config);
  if (rt.workflow !== WORKFLOW_FAMILY_PROTOCOL && rt.workflow !== WORKFLOW_PROTOCOL_LOGIN) return;
  const completedCleanly = taskCompletedCleanly(rawTask);
  if (rt.workflow === WORKFLOW_PROTOCOL_LOGIN && !completedCleanly) return;

  const acc = taskAccountSettings(rawTask.config);
  let managerEmail = '';
  if (acc.manualAccounts && acc.manualAccounts.length > 0) {
    managerEmail = acc.manualAccounts[0].trim().toLowerCase();
  }
  if (!managerEmail) {
    managerEmail = String(rawTask.runAccountEmail ?? '').trim().toLowerCase();
  }
  if (!managerEmail) return;

  const group = findFamilyGroupByManagerEmail(managerEmail);
  if (!group) return;

  if (rt.workflow === WORKFLOW_PROTOCOL_LOGIN && completedCleanly) {
    setManagerCookieExpired(group.id, false);
  }
  const taskId = String(rawTask.id ?? '').trim();
  const sessionId = taskId ? latestTaskSessionID(taskId) : '';
  if (sessionId) {
    try {
      mutateFamilyGroupDoc(group.id, (doc) => {
        doc.lastTaskId = taskId;
        doc.lastSessionId = sessionId;
      });
    } catch {
      // ignore
    }
  }

  if (
    rt.workflow === WORKFLOW_FAMILY_PROTOCOL &&
    completedCleanly &&
    rt.executionRange === FAMILY_EXECUTION_RANGE_DELETE
  ) {
    const affectedMembers: Array<{ email: string; proxyMode: string; proxyLine: string }> = [];
    let groupProxyMode = '';
    let groupProxyLine = '';
    let mgrEmail = '';
    try {
      mutateFamilyGroupDoc(group.id, (doc) => {
        mgrEmail = String(doc.managerEmail ?? '').trim().toLowerCase();
        groupProxyMode = String(doc.proxyMode ?? '').trim();
        groupProxyLine = String(doc.proxyLine ?? '').trim();
        for (const m of doc.members) {
          const email = m.email.trim().toLowerCase();
          if (m.isManager || email === mgrEmail) continue;
          if (email) {
            recordRemovedMember(doc, email, m.kind, '解散家庭组');
            if (String(m.kind ?? '').trim().toLowerCase() !== 'invitation') {
              affectedMembers.push({
                email,
                proxyMode: String(m.proxyMode ?? '').trim() || groupProxyMode,
                proxyLine: String(m.proxyLine ?? '').trim() || groupProxyLine,
              });
            }
          }
        }
        doc.members = [];
        doc.status = 'pending';
        doc.familyHistory = doc.managerEmail;
        doc.usedSlots = 0;
        doc.remainingSlots = TOTAL_FAMILY_SLOTS;
        doc.managerCookieExpired = false;
      });
    } catch {
      // ignore
    }
    if (mgrEmail) {
      tryRefreshAccountFamilyCooldown(mgrEmail, groupProxyMode, groupProxyLine, mgrEmail);
    }
    for (const member of affectedMembers) {
      tryRefreshAccountFamilyCooldown(member.email, member.proxyMode, member.proxyLine, mgrEmail);
    }
    return;
  }

  const isRemoveTask =
    rt.workflow === WORKFLOW_FAMILY_PROTOCOL &&
    completedCleanly &&
    rt.executionRange === FAMILY_EXECUTION_RANGE_REMOVE;
  const beforeRemoveSnapshot = new Map<string, { email: string; kind: string; proxyMode: string; proxyLine: string }>();
  let removeGroupManager = '';
  let removeGroupProxyMode = '';
  let removeGroupProxyLine = '';
  if (isRemoveTask) {
    const targetSet = new Set(
      taskMemberEmailsFromConfig(rawTask.config)
        .map((em) => em.trim().toLowerCase())
        .filter(Boolean),
    );
    try {
      const preDoc = loadFamilyGroupDoc(group.id);
      removeGroupManager = String(preDoc.managerEmail ?? '').trim().toLowerCase();
      removeGroupProxyMode = String(preDoc.proxyMode ?? '').trim();
      removeGroupProxyLine = String(preDoc.proxyLine ?? '').trim();
      for (const m of preDoc.members) {
        const key = String(m.email ?? '').trim().toLowerCase();
        if (!key || !targetSet.has(key)) continue;
        if (m.isManager || key === removeGroupManager) continue;
        beforeRemoveSnapshot.set(key, {
          email: key,
          kind: String(m.kind ?? '').trim() || 'member',
          proxyMode: String(m.proxyMode ?? '').trim() || removeGroupProxyMode,
          proxyLine: String(m.proxyLine ?? '').trim() || removeGroupProxyLine,
        });
      }
    } catch {
      // ignore snapshot failure
    }
  }

  try {
    const refreshed = tryRefreshFamilyGroupDoc(group.id, '', '', false);
    if (isRemoveTask && beforeRemoveSnapshot.size > 0) {
      const presentRemoteEmails = new Set<string>();
      for (const m of refreshed.members) {
        const key = String(m.email ?? '').trim().toLowerCase();
        if (key && (m.status === 'joined' || m.status === 'invited' || m.status === 'manager')) {
          presentRemoteEmails.add(key);
        }
      }
      const confirmedRemoved: Array<{ email: string; kind: string; proxyMode: string; proxyLine: string }> = [];
      for (const [key, info] of beforeRemoveSnapshot.entries()) {
        if (!presentRemoteEmails.has(key)) {
          confirmedRemoved.push(info);
        }
      }
      if (confirmedRemoved.length > 0) {
        try {
          mutateFamilyGroupDoc(group.id, (doc) => {
            for (const item of confirmedRemoved) {
              const reason = item.kind.toLowerCase() === 'invitation' ? '撤回邀请' : '踢出';
              recordRemovedMember(doc, item.email, item.kind, reason);
            }
          });
        } catch {
          // ignore
        }
        for (const item of confirmedRemoved) {
          if (item.kind.toLowerCase() !== 'invitation') {
            tryRefreshAccountFamilyCooldown(item.email, item.proxyMode, item.proxyLine, removeGroupManager);
          }
        }
      }
    }
  } catch {
    // Do not fabricate joined/removed status when remote refresh fails.
  }
}
