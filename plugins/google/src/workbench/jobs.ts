import {
  tasksCreateTask,
  tasksForceStopTask,
  tasksStopTask,
} from '@am/compat';
import {
  FAMILY_EXECUTION_RANGE_DELETE,
  FAMILY_EXECUTION_RANGE_MANAGER,
  FAMILY_EXECUTION_RANGE_MEMBER,
  FAMILY_EXECUTION_RANGE_REMOVE,
  MODULE_GOOGLE,
  MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED,
  MODULE_SETTING_ANTIGRAVITY_SKIP_ACCOUNT_VERIFICATION,
  MODULE_SETTING_CHECK_FAMILY_ENABLED,
  MODULE_SETTING_CHECK_GCP_ENABLED,
  MODULE_SETTING_CHECK_REGION_ENABLED,
  MODULE_SETTING_CHECK_REGION_FAIL_ON_CHINA,
  MODULE_SETTING_FAMILY_JOIN_FAILURE_MODE,
  MODULE_SETTING_FAMILY_MEMBER_ACCOUNTS,
  MODULE_SETTING_FAMILY_PAYMENT_CARD,
  WORKFLOW_FAMILY_PROTOCOL,
  WORKFLOW_PROTOCOL_LOGIN,
} from '../contract.ts';
import { errorMessage } from '../runtime.ts';
import { ensureFamilyGroupForTask } from './families.ts';
import {
  checkWorkbenchProxySelection,
  ensureWorkbenchGroup,
  latestTaskSessionID,
  parseOrResolveAccountLine,
  parsePayload,
  recordOperationLog,
  resolveWorkbenchProxyConfig,
  runSafeTasksGet,
  splitNonEmptyLines,
  taskConfigWithSections,
  validateProxyAddress,
  workbenchActionError,
  type StoredTaskRecord,
} from './helpers.ts';
import type { JobIDsRequest, JobSubmitRequest } from './types.ts';

function resolveIDs(req: JobIDsRequest): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  const first = String(req.id ?? '').trim();
  if (first) {
    seen.add(first);
    ids.push(first);
  }
  for (const raw of req.ids ?? []) {
    const id = String(raw ?? '').trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

export function handleJobsSubmit(payload: unknown): Record<string, unknown> {
  const req = parsePayload<JobSubmitRequest>(payload);
  checkWorkbenchProxySelection('');
  const groupId = ensureWorkbenchGroup();
  const mode = String(req.mode ?? '').trim().toLowerCase() || 'antigravity_rt';

  if (mode === 'antigravity_rt') {
    const lines = splitNonEmptyLines(req.accountsText);
    if (lines.length === 0) {
      throw new Error('请输入至少一条 Google 账号');
    }
    const proxyLines = splitNonEmptyLines(req.proxyLinesText);
    for (const proxyLine of proxyLines) {
      validateProxyAddress(proxyLine);
    }
    const limit = req.proxyUseLimit && req.proxyUseLimit > 0 ? req.proxyUseLimit : 1;
    const created: StoredTaskRecord[] = [];
    for (let idx = 0; idx < lines.length; idx++) {
      const { email } = parseOrResolveAccountLine(lines[idx], false);
      let manualProxy = '';
      if (String(req.proxyMode ?? '').trim().toLowerCase() === 'manual' && proxyLines.length > 0) {
        manualProxy = proxyLines[Math.floor(idx / limit) % proxyLines.length];
      }
      const taskName = String(req.name ?? '').trim() || `反重力提RT · ${email}`;
      const proxyCfg = resolveWorkbenchProxyConfig(
        req.proxyMode ?? '',
        manualProxy,
        req.resinCountry ?? '',
        req.resinRegion ?? '',
        req.resinCity ?? '',
      );
      const cfg = taskConfigWithSections({
        workflow: WORKFLOW_PROTOCOL_LOGIN,
        module: {
          [MODULE_SETTING_CHECK_REGION_ENABLED]: Boolean(req.checkRegion),
          [MODULE_SETTING_CHECK_REGION_FAIL_ON_CHINA]: true,
          [MODULE_SETTING_CHECK_GCP_ENABLED]: Boolean(req.checkGcp),
          [MODULE_SETTING_CHECK_FAMILY_ENABLED]: Boolean(req.checkFamily),
          [MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED]: true,
          [MODULE_SETTING_ANTIGRAVITY_SKIP_ACCOUNT_VERIFICATION]: Boolean(req.skipAccountVerification),
        },
        account: {
          source: 'manual',
          manualAccounts: [email],
        },
        proxy: proxyCfg,
      });

      const t = tasksCreateTask({
        groupId,
        name: taskName,
        moduleId: MODULE_GOOGLE,
        config: cfg,
      }) as unknown as StoredTaskRecord;
      const started = am.tasks.startTask({ id: t.id, options: { runCount: 1, concurrency: 1 } }) as StoredTaskRecord;
      const sessionId = latestTaskSessionID(started.id);
      recordOperationLog('jobs/submit', email, '提交反重力授权任务', 'ok', started.id, sessionId);
      created.push(started);
    }
    return { tasks: created, groupId };
  }

  if (mode === 'family') {
    const familyMode = String(req.familyMode ?? '').trim().toLowerCase() || 'full';
    let execRange = '';
    if (
      familyMode === 'manager' ||
      familyMode === 'member' ||
      familyMode === 'remove' ||
      familyMode === 'delete'
    ) {
      execRange = familyMode;
    } else if (familyMode === 'full') {
      execRange = '';
    } else {
      throw new Error(`不支持的家庭组作业模式: ${req.familyMode ?? ''}`);
    }

    const mgrLine = String(req.managerLine ?? '').trim();
    if (!mgrLine) {
      throw new Error('请输入家庭管理员（母号）账号');
    }
    const { email: mgrEmail } = parseOrResolveAccountLine(
      mgrLine,
      familyMode === FAMILY_EXECUTION_RANGE_MEMBER,
    );

    const memberLines =
      Array.isArray(req.familyMemberAccounts) && req.familyMemberAccounts.length > 0
        ? req.familyMemberAccounts
        : splitNonEmptyLines(req.membersText);
    const memberAllowNotInPool =
      familyMode === FAMILY_EXECUTION_RANGE_MANAGER ||
      familyMode === FAMILY_EXECUTION_RANGE_REMOVE ||
      familyMode === FAMILY_EXECUTION_RANGE_DELETE;

    const memberEmails: string[] = [];
    for (const mLine of memberLines) {
      const { email: mEmail } = parseOrResolveAccountLine(mLine, memberAllowNotInPool);
      memberEmails.push(mEmail);
    }

    const proxyLines = splitNonEmptyLines(req.proxyLinesText);
    const manualProxy = proxyLines.length > 0 ? proxyLines[0] : '';
    if (manualProxy) {
      validateProxyAddress(manualProxy);
    }
    const taskName = String(req.name ?? '').trim() || `家庭组作业 · ${mgrEmail}`;
    const proxyCfg = resolveWorkbenchProxyConfig(
      req.proxyMode ?? '',
      manualProxy,
      req.resinCountry ?? '',
      req.resinRegion ?? '',
      req.resinCity ?? '',
    );
    const cfg = taskConfigWithSections({
      workflow: WORKFLOW_FAMILY_PROTOCOL,
      executionRange: execRange,
      module: {
        [MODULE_SETTING_FAMILY_MEMBER_ACCOUNTS]: memberEmails,
        [MODULE_SETTING_FAMILY_JOIN_FAILURE_MODE]: String(req.familyJoinFailureMode ?? '').trim(),
        [MODULE_SETTING_FAMILY_PAYMENT_CARD]: String(req.familyPaymentCard ?? '').trim(),
      },
      account: {
        source: 'manual',
        manualAccounts: [mgrEmail],
      },
      proxy: proxyCfg,
    });

    const t = tasksCreateTask({
      groupId,
      name: taskName,
      moduleId: MODULE_GOOGLE,
      config: cfg,
    }) as unknown as StoredTaskRecord;
    const started = am.tasks.startTask({ id: t.id, options: { runCount: 1, concurrency: 1 } }) as StoredTaskRecord;
    const sessionId = latestTaskSessionID(started.id);
    try {
      ensureFamilyGroupForTask(
        mgrEmail,
        memberEmails,
        req.familyPaymentCard ?? '',
        req.proxyMode ?? '',
        manualProxy,
        started.id,
        sessionId,
      );
    } catch {
      // non-fatal family doc mirror
    }
    recordOperationLog('jobs/submit', mgrEmail, `提交家庭组批量作业(${familyMode})`, 'ok', started.id, sessionId);
    return { tasks: [started], groupId };
  }

  throw new Error(`不支持的工作台任务模式: ${req.mode ?? ''}`);
}

export function handleJobsStop(payload: unknown): Record<string, unknown> {
  const req = parsePayload<JobIDsRequest>(payload);
  const ids = resolveIDs(req);
  if (ids.length === 0) {
    throw new Error('task id is required');
  }
  const stopped: StoredTaskRecord[] = [];
  for (const id of ids) {
    const existing = runSafeTasksGet(id);
    if (!existing) {
      throw workbenchActionError('NOT_FOUND', `任务不存在: ${id}`);
    }
    try {
      const t = (req.force ? tasksForceStopTask(id) : tasksStopTask(id)) as StoredTaskRecord;
      recordOperationLog('jobs/stop', t.id || id, '停止任务', 'ok', t.id || id, '');
      stopped.push(t);
    } catch (err) {
      throw new Error(errorMessage(err));
    }
  }
  return { tasks: stopped };
}
