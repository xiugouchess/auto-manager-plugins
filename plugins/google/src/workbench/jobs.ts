import {
  runtimeSleep,
  tasksCreateTask,
  tasksDeleteTask,
  tasksForceStopTask,
  tasksStopTask,
  upsertGoogleAccount,
} from '@am/compat';
import { parseGoogleAccountQuickFill } from '../config/batch_preflight.ts';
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
import { errorMessage, type GoogleAccountRecord } from '../runtime.ts';
import { ensureFamilyGroupForTask } from './families.ts';
import {
  ensureWorkbenchGroup,
  isCredentialLine,
  latestTaskSessionID,
  lookupGoogleAccount,
  parseOrResolveAccountLine,
  parsePayload,
  parsePureEmail,
  recordOperationLog,
  resolveWorkbenchProxyConfig,
  runSafeTasksGet,
  splitNonEmptyLines,
  taskConfigWithSections,
  TASK_STATUS_RUNNING,
  TASK_STATUS_STOPPING,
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
  const groupId = ensureWorkbenchGroup();
  const mode = String(req.mode ?? '').trim().toLowerCase() || 'antigravity_rt';

  if (mode === 'antigravity_rt') {
    const lines = splitNonEmptyLines(req.accountsText);
    if (lines.length === 0) {
      throw new Error('请输入至少一条 Google 账号');
    }
    const proxyLines = splitNonEmptyLines(req.proxyLinesText);
    if (String(req.proxyMode ?? '').trim().toLowerCase() === 'manual' && proxyLines.length === 0) {
      throw new Error('手动代理模式下请填写至少一条代理地址');
    }
    for (const proxyLine of proxyLines) {
      validateProxyAddress(proxyLine);
    }
    const limit = req.proxyUseLimit && req.proxyUseLimit > 0 ? req.proxyUseLimit : 1;

    // Phase 1: Pure validation of all accounts and proxies before any mutation.
    const preparedAccounts: Array<{
      email: string;
      upsertPayload?: Record<string, unknown>;
      taskName: string;
      proxyCfg: ReturnType<typeof resolveWorkbenchProxyConfig>;
    }> = [];
    for (let idx = 0; idx < lines.length; idx++) {
      const trimmed = String(lines[idx] ?? '').trim();
      if (!trimmed) {
        throw new Error('账号不能为空');
      }
      let email = '';
      let upsertPayload: Record<string, unknown> | undefined;
      if (isCredentialLine(trimmed)) {
        const parsed = parseGoogleAccountQuickFill(trimmed);
        email = String(parsed.email ?? '').trim().toLowerCase();
        upsertPayload = {
          email: parsed.email,
          password: parsed.password,
          recoveryEmail: parsed.recoveryEmail ?? '',
          twoFactorSecret: parsed.twoFactorSecret ?? '',
          phoneNumber: parsed.phoneNumber ?? '',
          phoneCodeUrl: parsed.phoneCodeUrl ?? '',
          status: 'normal',
        };
      } else {
        const pureEmail = parsePureEmail(trimmed);
        const found = lookupGoogleAccount(pureEmail);
        if (!found || !String(found.email ?? '').trim()) {
          throw new Error(`账号 ${pureEmail} 不在账号池中，请按 邮箱----密码 格式提供完整凭据`);
        }
        email = String(found.email ?? pureEmail).trim().toLowerCase();
      }
      let manualProxy = '';
      if (String(req.proxyMode ?? '').trim().toLowerCase() === 'manual' && proxyLines.length > 0) {
        manualProxy = proxyLines[Math.floor(idx / limit) % proxyLines.length];
      }
      const proxyCfg = resolveWorkbenchProxyConfig(
        req.proxyMode ?? '',
        manualProxy,
        req.resinCountry ?? '',
        req.resinRegion ?? '',
        req.resinCity ?? '',
      );
      preparedAccounts.push({
        email,
        upsertPayload,
        taskName: String(req.name ?? '').trim() || `反重力提RT · ${email}`,
        proxyCfg,
      });
    }

    // Persist validated credential lines only after the whole batch passes validation.
    for (const item of preparedAccounts) {
      if (item.upsertPayload) {
        const saved = upsertGoogleAccount(item.upsertPayload) as GoogleAccountRecord;
        item.email = String(saved.email ?? item.email).trim().toLowerCase();
        if (!String(req.name ?? '').trim()) {
          item.taskName = `反重力提RT · ${item.email}`;
        }
      }
    }

    // Phase 2A: Create all tasks first; rollback all created tasks if any create fails.
    const createdTasks: Array<{ email: string; task: StoredTaskRecord }> = [];
    const createdIds: string[] = [];
    const rollbackTasks = (startedIds: Set<string>): string[] => {
      const residualIds: string[] = [];
      for (const id of createdIds) {
        try {
          if (startedIds.has(id)) {
            tasksForceStopTask(id);
            let stopped = false;
            for (let poll = 0; poll < 25; poll++) {
              const cur = runSafeTasksGet(id);
              if (!cur || (cur.status !== TASK_STATUS_RUNNING && cur.status !== TASK_STATUS_STOPPING)) {
                stopped = true;
                break;
              }
              runtimeSleep(20);
            }
            if (!stopped) {
              residualIds.push(id);
              continue;
            }
          }
          tasksDeleteTask(id);
        } catch {
          residualIds.push(id);
        }
      }
      return residualIds;
    };

    for (const item of preparedAccounts) {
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
          manualAccounts: [item.email],
        },
        proxy: item.proxyCfg,
      });
      try {
        const t = tasksCreateTask({
          groupId,
          name: item.taskName,
          moduleId: MODULE_GOOGLE,
          config: cfg,
        }) as unknown as StoredTaskRecord;
        if (t?.id) createdIds.push(t.id);
        createdTasks.push({ email: item.email, task: t });
      } catch (err) {
        const residualIds = rollbackTasks(new Set());
        if (residualIds.length > 0) {
          throw new Error(`${errorMessage(err)}（回滚失败，残留任务: ${residualIds.join(', ')}）`);
        }
        throw err;
      }
    }

    // Phase 2B: Start all created tasks; rollback unstarted (delete) and started (forceStop + poll + delete) on failure.
    const startedIds = new Set<string>();
    const created: StoredTaskRecord[] = [];
    for (const item of createdTasks) {
      try {
        const started = am.tasks.startTask({
          id: item.task.id,
          options: { runCount: 1, concurrency: 1 },
        }) as StoredTaskRecord;
        startedIds.add(item.task.id);
        const sessionId = latestTaskSessionID(started.id);
        recordOperationLog('jobs/submit', item.email, '提交反重力授权任务', 'ok', started.id, sessionId);
        created.push(started);
      } catch (err) {
        const residualIds = rollbackTasks(startedIds);
        if (residualIds.length > 0) {
          throw new Error(`${errorMessage(err)}（回滚失败，残留任务: ${residualIds.join(', ')}）`);
        }
        throw err;
      }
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
