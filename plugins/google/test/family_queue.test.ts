import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NodeRequest } from '@am/sdk';
import { withMockAm, type MockHandlers } from '@am/sdk/testing';
import {
  ACCOUNT_FAMILY_ROLE_MANAGER,
  ACCOUNT_FAMILY_ROLE_MEMBER,
  ACCOUNT_FIELD_FAMILY_ROLE,
  FAMILY_EXECUTION_RANGE_MEMBER,
  MODULE_SETTING_FAMILY_MEMBER_ACCOUNTS,
  SIGNAL_COMPLETE_REQUIRED,
  TASK_TYPE_GOOGLE,
} from '../src/contract.ts';
import * as familyQueueModule from '../src/nodes/family_queue.ts';
import {
  STATE_FAMILY_RUN_PLAN,
  clearFamilyRunPlan,
  createFamilyMemberQueue,
  setFamilyRunPlan,
  snapshotManagerAccountState,
  takeFamilyRunPlan,
  type GoogleFamilyMemberCandidate,
  type GoogleFamilyRunPlan,
} from '../src/nodes/family_queue.ts';
import { executeComplete } from '../src/nodes/complete.ts';
import { executeFamilyMembersJoin } from '../src/nodes/family_setup.ts';
import { executeProtocolFamilyMembersJoin } from '../src/nodes/protocol_family_member.ts';
import { executeProtocolComplete } from '../src/nodes/protocol_login.ts';
import {
  STATE_ACCOUNT_BINDING,
  STATE_BROWSER_NODE,
  STATE_DB_PASSWORD,
  STATE_DB_PHONE_CODE_URL,
  STATE_DB_PHONE_NUMBER,
  STATE_DB_RECOVERY_EMAIL,
  STATE_DB_TWO_FACTOR_SECRET,
  STATE_MANUAL_ADD_EXISTING,
  STATE_MANUAL_ADD_MODE,
  STATE_PHONE_CODE_URL,
  STATE_PHONE_NUMBER,
  STATE_PROXY_BINDING,
  STATE_RECOVERY_EMAIL,
  STATE_TWO_FACTOR_SECRET,
  clearRuntimeResources,
  getAccountBinding,
  markGoogleEnteredLoginFlow,
  setAccountBinding,
  setStateString,
  type GoogleAccountRecord,
  type RuntimeTask,
} from '../src/runtime.ts';

const MANAGER_STATE_KEYS = new Set<string>([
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
]);

const FORBIDDEN_PROJECTION_KEYS = new Set<string>([
  'password',
  'recoveryEmail',
  'twoFactorSecret',
  'phoneNumber',
  'phoneCodeUrl',
  'phoneCodeURL',
  'managerBinding',
  'managerRuntimeState',
  'existingAccount',
  'raw',
  'rawLines',
  'browser',
  'browserNode',
  'proxy',
  'proxyBinding',
  'cookies',
  'snapshot',
]);

const ALLOWED_PLAN_TOP_KEYS = new Set<string>([
  'managerEmail',
  'managerPlayRegion',
  'targetMembers',
  'invited',
]);

const ALLOWED_PLAN_ITEM_KEYS = new Set<string>([
  'inputIndex',
  'email',
  'accountId',
]);

const PLACEHOLDER_SECRETS = [
  'PLACEHOLDER_PWD_MGR',
  'PLACEHOLDER_2FA_MGR',
  'placeholder-rec-mgr@example.test',
  '+10000000001',
  'https://placeholder.invalid/mgr-code',
  'PLACEHOLDER_PWD_INLINE_1',
  'AAAA2222BBBB3333',
  'placeholder-rec-inline1@example.test',
  '+10000000002',
  'https://placeholder.invalid/inline1-code',
  'PLACEHOLDER_PWD_POOL_1',
  'PLACEHOLDER_2FA_POOL_1',
  'PLACEHOLDER_PWD_POOL_2',
  'PLACEHOLDER_PWD_BADLINE',
];

interface SimulatedHostOptions {
  owner: string;
  parentTaskId: string;
  runGeneration?: number;
  executionId: string;
  workerId?: string;
}

class SimulatedFamilyHost {
  readonly cursors = new Map<string, number>();
  readonly execStates = new Map<string, Map<string, string>>();
  readonly accountsByOwner = new Map<string, Map<string, GoogleAccountRecord>>();
  readonly logs: string[] = [];
  readonly claimCalls: Array<{
    owner: string;
    parentTaskId: string;
    executionId: string;
    key: string;
    limit: number;
    peek?: boolean;
    result: number;
  }> = [];

  setAccount(owner: string, account: GoogleAccountRecord): void {
    let pool = this.accountsByOwner.get(owner);
    if (!pool) {
      pool = new Map();
      this.accountsByOwner.set(owner, pool);
    }
    pool.set(String(account.email ?? '').trim().toLowerCase(), account);
  }

  getExecutionState(owner: string, executionId: string): Map<string, string> {
    const scope = `${owner}::${executionId}`;
    let map = this.execStates.get(scope);
    if (!map) {
      map = new Map();
      this.execStates.set(scope, map);
    }
    return map;
  }

  stopParentRun(owner: string, parentTaskId: string): void {
    const prefix = `${owner}::${parentTaskId}::`;
    for (const key of Array.from(this.cursors.keys())) {
      if (key.startsWith(prefix)) {
        this.cursors.delete(key);
      }
    }
  }

  async withExecution<T>(
    ctx: SimulatedHostOptions,
    fn: () => T | Promise<T>,
    overrides: MockHandlers = {},
  ): Promise<T> {
    const stateMap = this.getExecutionState(ctx.owner, ctx.executionId);
    const runGen = ctx.runGeneration ?? 1;

    const handlers: MockHandlers = {
      'runtime.stateGet': (params) => {
        const key = String((params as { key?: string })?.key ?? '');
        if (!stateMap.has(key)) {
          return { value: '', exists: false };
        }
        return { value: stateMap.get(key) ?? '', exists: true };
      },
      'runtime.stateSet': (params) => {
        const { key, value } = (params ?? {}) as { key?: string; value?: string };
        const normKey = String(key ?? '');
        const normVal = String(value ?? '');
        if (normVal === '') {
          stateMap.delete(normKey);
        } else {
          stateMap.set(normKey, normVal);
        }
        return {};
      },
      'runtime.claimRunIndex': (params) => {
        const { key, limit, peek } = (params ?? {}) as {
          key?: string;
          limit?: number;
          peek?: boolean;
        };
        assert.equal(typeof key, 'string', 'claimRunIndex key must be string');
        assert.ok(String(key).trim().length > 0, 'claimRunIndex key must be non-empty');
        assert.equal(typeof limit, 'number', 'claimRunIndex limit must be number');
        const safeLimit = limit as number;
        assert.ok(Number.isInteger(safeLimit) && safeLimit >= 0, 'claimRunIndex limit must be non-negative integer');

        const cursorKey = `${ctx.owner}::${ctx.parentTaskId}::${runGen}::${key}`;
        const current = this.cursors.get(cursorKey) ?? 0;
        let result = -1;
        if (safeLimit > 0 && current < safeLimit) {
          result = current;
          if (!peek) {
            this.cursors.set(cursorKey, current + 1);
          }
        }
        this.claimCalls.push({
          owner: ctx.owner,
          parentTaskId: ctx.parentTaskId,
          executionId: ctx.executionId,
          key: String(key),
          limit: safeLimit,
          peek,
          result,
        });
        return result;
      },
      'runtime.now': () => ({ unixMs: 1_760_000_000_000 }),
      'runtime.log': (params) => {
        this.logs.push(JSON.stringify(params ?? {}));
        return {};
      },
      'runtime.logEvent': (params) => {
        this.logs.push(JSON.stringify(params ?? {}));
        return {};
      },
      'accountPool.findGoogleByEmail': (params) => {
        const email = String((params as { email?: string })?.email ?? '').trim().toLowerCase();
        const acct = this.accountsByOwner.get(ctx.owner)?.get(email);
        if (!acct) return { found: false };
        return { found: true, account: acct };
      },
      'webSession.load': () => ({ found: false, snapshot: {} }),
      'persistentData.update': () => {
        throw new Error('persistentData.update must not be called by family queue/plan handoff');
      },
      'state.set': () => {
        throw new Error('shared state.set must not be called by family queue/plan handoff');
      },
      'state.cas': () => {
        throw new Error('shared state.cas must not be called by family queue/plan handoff');
      },
      ...overrides,
    };

    return withMockAm(handlers, async () => fn());
  }
}

function makeTask(opts: {
  parentTaskId: string;
  executionId: string;
  workerId?: string;
  memberLines: string[];
  executionRange?: string;
}): RuntimeTask {
  return {
    id: opts.executionId,
    parentTaskId: opts.parentTaskId,
    executionId: opts.executionId,
    workerId: opts.workerId ?? opts.executionId,
    config: {
      module: {
        [MODULE_SETTING_FAMILY_MEMBER_ACCOUNTS]: opts.memberLines,
      },
      runtime: opts.executionRange ? { executionRange: opts.executionRange } : {},
    },
  };
}

function makeNodeRequest(task: RuntimeTask, nodeId = 'family-members-join'): NodeRequest {
  return {
    nodeId,
    task: task as unknown as Record<string, unknown>,
  } as NodeRequest;
}

function makePoolAccount(
  id: string,
  email: string,
  overrides: Partial<GoogleAccountRecord> = {},
): GoogleAccountRecord {
  return {
    id,
    pool: 'google',
    email,
    password: 'PLACEHOLDER_PWD_POOL_1',
    recoveryEmail: 'placeholder-pool-rec@example.test',
    twoFactorSecret: 'PLACEHOLDER_2FA_POOL_1',
    phoneNumber: '',
    phoneCodeUrl: '',
    status: 'active',
    pluginData: { [TASK_TYPE_GOOGLE]: {} },
    ...overrides,
  };
}

function makeManagerBinding(email = 'mgr-1@example.test', id = 'acct-mgr-1') {
  return {
    pool: 'google',
    account: {
      id,
      pool: 'google',
      email,
      password: 'PLACEHOLDER_PWD_MGR',
      status: 'active',
    },
    accountRef: { pool: 'google', id },
  };
}

function findPlanStateEntry(stateMap: Map<string, string>): [string, string] | null {
  for (const [key, value] of stateMap.entries()) {
    if (
      key === STATE_ACCOUNT_BINDING ||
      key === STATE_PROXY_BINDING ||
      key === STATE_BROWSER_NODE ||
      MANAGER_STATE_KEYS.has(key) ||
      key.startsWith('test.unrelated.')
    ) {
      continue;
    }
    if (value) return [key, value];
  }
  return null;
}

function assertNoForbiddenSecrets(text: string, context: string): void {
  for (const secret of PLACEHOLDER_SECRETS) {
    assert.equal(text.includes(secret), false, `${context} must not leak placeholder secret: ${secret}`);
  }
}

function assertPlanProjectionWhitelist(rawJson: string): Record<string, unknown> {
  assertNoForbiddenSecrets(rawJson, 'plan projection');
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  assert.equal(typeof parsed, 'object');
  assert.notEqual(parsed, null);

  for (const key of Object.keys(parsed)) {
    assert.equal(FORBIDDEN_PROJECTION_KEYS.has(key), false, `plan projection must not include forbidden field: ${key}`);
    assert.ok(ALLOWED_PLAN_TOP_KEYS.has(key), `unexpected top-level field in plan projection: ${key}`);
  }

  const invitedList = (Array.isArray(parsed.invited)
    ? parsed.invited
    : Array.isArray(parsed.items)
      ? parsed.items
      : []) as Array<Record<string, unknown>>;

  for (const item of invitedList) {
    for (const key of Object.keys(item)) {
      assert.equal(
        FORBIDDEN_PROJECTION_KEYS.has(key),
        false,
        `plan projection item must not include forbidden field: ${key}`,
      );
      assert.ok(ALLOWED_PLAN_ITEM_KEYS.has(key), `unexpected item field in plan projection: ${key}`);
    }
    assert.equal(typeof item.inputIndex, 'number', 'plan projection item must carry numeric inputIndex');
    assert.equal(typeof item.email, 'string', 'plan projection item must carry normalized email');
  }
  return parsed;
}

describe('O3 R36 family queue & execution run plan handoff', () => {
  it('O3.1 removes module-level legacy queue exports and uses local reader with fixed cursor key & peek', async () => {
    const exportsRecord = familyQueueModule as Record<string, unknown>;
    assert.equal(exportsRecord.getOrCreateFamilyMemberQueue, undefined);
    assert.equal(exportsRecord.resetFamilyQueuesForTesting, undefined);
    assert.equal(exportsRecord.familyQueues, undefined);
    assert.equal(exportsRecord.familyRunPlans, undefined);
    assert.equal(exportsRecord.familyQueueKey, undefined);

    const host = new SimulatedFamilyHost();
    host.setAccount('user-a', makePoolAccount('acct-pool-1', 'pool-1@example.test'));

    const task = makeTask({
      parentTaskId: 'parent-1',
      executionId: 'exec-1',
      memberLines: [
        'not-a-valid-line----PLACEHOLDER_PWD_BADLINE',
        'inline-1@example.test----PLACEHOLDER_PWD_INLINE_1----placeholder-rec-inline1@example.test----AAAA2222BBBB3333',
        'pool-1@example.test',
        'pool-1@example.test',
      ],
    });

    await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-1', executionId: 'exec-1' },
      () => {
        const freshQueue = createFamilyMemberQueue(task);
        assert.equal(freshQueue.hasRemaining(), true, 'hasRemaining on fresh VM must peek before any claim');
        assert.equal(host.claimCalls.length, 1);
        assert.equal(host.claimCalls[0]?.peek, true);
        assert.equal(host.claimCalls[0]?.limit, 2, 'limit must equal deduplicated preflight.valid length');
        assert.equal(host.claimCalls[0]?.key.includes('example.test'), false, 'cursor key must not include emails');
        assertNoForbiddenSecrets(host.claimCalls[0]?.key ?? '', 'claimRunIndex key');

        const first = freshQueue.claimNext('mgr-1@example.test');
        assert.equal(first.hasNext, true);
        assert.equal(first.candidate?.email, 'inline-1@example.test');
        assert.equal(first.candidate?.inputIndex, 0, 'inputIndex must be 0-based index in preflight.valid');
        assert.equal(first.candidate?.fromInline, true);

        const second = freshQueue.claimNext('mgr-1@example.test');
        assert.equal(second.hasNext, true);
        assert.equal(second.candidate?.email, 'pool-1@example.test');
        assert.equal(second.candidate?.inputIndex, 1);
        assert.equal(second.candidate?.existing, true);

        assert.equal(freshQueue.hasRemaining(), false, 'hasRemaining must return false when exhausted');
        const third = freshQueue.claimNext('mgr-1@example.test');
        assert.deepEqual(third, { candidate: null, hasNext: false });
      },
    );

    const allLogs = host.logs.join('\n');
    assertNoForbiddenSecrets(allLogs, 'preflight rejection logs');
  });

  it('O3.1 handles concurrent skipping, backfill, user isolation, and stop-restart cursor reset', async () => {
    const host = new SimulatedFamilyHost();
    host.setAccount(
      'user-a',
      makePoolAccount('acct-blocked', 'blocked@example.test', {
        pluginData: { [TASK_TYPE_GOOGLE]: { [ACCOUNT_FIELD_FAMILY_ROLE]: ACCOUNT_FAMILY_ROLE_MEMBER } },
      }),
    );
    host.setAccount('user-a', makePoolAccount('acct-m2', 'member-2@example.test'));
    host.setAccount('user-a', makePoolAccount('acct-m3', 'member-3@example.test'));
    host.setAccount('user-b', makePoolAccount('acct-b1', 'blocked@example.test'));
    host.setAccount('user-b', makePoolAccount('acct-b2', 'member-2@example.test'));

    const lines = [
      'mgr-1@example.test',
      'blocked@example.test',
      'member-2@example.test',
      'member-3@example.test',
    ];
    host.setAccount('user-a', makePoolAccount('acct-mgr', 'mgr-1@example.test'));
    host.setAccount('user-b', makePoolAccount('acct-bmgr', 'mgr-1@example.test'));

    const taskA1 = makeTask({
      parentTaskId: 'parent-conc',
      executionId: 'exec-a1',
      memberLines: lines,
      executionRange: FAMILY_EXECUTION_RANGE_MEMBER,
    });
    const taskA2 = makeTask({
      parentTaskId: 'parent-conc',
      executionId: 'exec-a2',
      memberLines: lines,
      executionRange: FAMILY_EXECUTION_RANGE_MEMBER,
    });
    const taskB1 = makeTask({
      parentTaskId: 'parent-conc',
      executionId: 'exec-b1',
      memberLines: lines,
      executionRange: FAMILY_EXECUTION_RANGE_MEMBER,
    });

    const claimedA1 = await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-conc', executionId: 'exec-a1' },
      () => createFamilyMemberQueue(taskA1).claimNext('mgr-1@example.test'),
    );
    assert.equal(claimedA1.candidate?.email, 'member-2@example.test', 'must skip manager & blocked member and backfill');
    assert.equal(claimedA1.candidate?.inputIndex, 2);

    const claimedA2 = await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-conc', executionId: 'exec-a2' },
      () => createFamilyMemberQueue(taskA2).claimNext('mgr-1@example.test'),
    );
    assert.equal(claimedA2.candidate?.email, 'member-3@example.test', 'concurrent worker must receive next unclaimed index');
    assert.equal(claimedA2.candidate?.inputIndex, 3);

    const exhaustedA = await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-conc', executionId: 'exec-a1' },
      () => createFamilyMemberQueue(taskA1).claimNext('mgr-1@example.test'),
    );
    assert.deepEqual(exhaustedA, { candidate: null, hasNext: false });

    const claimedB1 = await host.withExecution(
      { owner: 'user-b', parentTaskId: 'parent-conc', executionId: 'exec-b1' },
      () => createFamilyMemberQueue(taskB1).claimNext('mgr-1@example.test'),
    );
    assert.equal(claimedB1.candidate?.email, 'blocked@example.test', 'different user has independent cursor & pool');
    assert.equal(claimedB1.candidate?.inputIndex, 1);

    host.stopParentRun('user-a', 'parent-conc');
    const restartedA = await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-conc', runGeneration: 2, executionId: 'exec-a3' },
      () => createFamilyMemberQueue(taskA1).claimNext('mgr-1@example.test'),
    );
    assert.equal(restartedA.candidate?.email, 'member-2@example.test', 'new run after stop restarts cleanly from index 0');
    assert.equal(restartedA.candidate?.inputIndex, 2);
  });

  it('O3.2/O3.3 hands off minimal plan projection across two invocations, restores inline & existing items without re-claiming or re-filtering, and clears only handoff keys', async () => {
    const host = new SimulatedFamilyHost();
    const poolAccount = makePoolAccount('acct-pool-stable-1', 'pool-1@example.test', {
      password: 'PLACEHOLDER_PWD_POOL_1',
      twoFactorSecret: 'PLACEHOLDER_2FA_POOL_1',
    });
    host.setAccount('user-a', poolAccount);

    const memberLines = [
      'inline-1@example.test----PLACEHOLDER_PWD_INLINE_1----placeholder-rec-inline1@example.test----AAAA2222BBBB3333',
      'pool-1@example.test',
    ];
    const task = makeTask({
      parentTaskId: 'parent-handoff',
      executionId: 'exec-handoff-1',
      memberLines,
    });
    const managerBinding = makeManagerBinding('mgr-1@example.test', 'acct-mgr-1');

    let savedPlanKey = '';

    await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-handoff', executionId: 'exec-handoff-1' },
      () => {
        setAccountBinding(managerBinding);
        setStateString(STATE_RECOVERY_EMAIL, 'placeholder-rec-mgr@example.test');
        setStateString(STATE_TWO_FACTOR_SECRET, 'PLACEHOLDER_2FA_MGR');
        setStateString(STATE_PHONE_NUMBER, '+10000000001');
        setStateString(STATE_PHONE_CODE_URL, 'https://placeholder.invalid/mgr-code');
        setStateString(STATE_MANUAL_ADD_MODE, 'pool');
        setStateString(STATE_DB_PASSWORD, 'PLACEHOLDER_PWD_MGR');
        const managerSnapshot = snapshotManagerAccountState();
        assert.equal(managerSnapshot[STATE_RECOVERY_EMAIL], 'placeholder-rec-mgr@example.test');
        assert.equal(managerSnapshot[STATE_TWO_FACTOR_SECRET], 'PLACEHOLDER_2FA_MGR');
        assert.equal(managerSnapshot[STATE_MANUAL_ADD_MODE], 'pool');

        const queue = createFamilyMemberQueue(task);
        const c1 = queue.claimNext('mgr-1@example.test').candidate!;
        const c2 = queue.claimNext('mgr-1@example.test').candidate!;
        assert.equal(c1.inputIndex, 0);
        assert.equal(c2.inputIndex, 1);

        clearRuntimeResources(true);
        assert.equal(getAccountBinding(), null, 'release clears manager binding before handoff');

        setStateString('test.unrelated.marker', 'keep-me');
        setStateString(STATE_BROWSER_NODE, JSON.stringify({ id: 'unrelated-browser-handle' }));

        setFamilyRunPlan(task, {
          managerEmail: 'mgr-1@example.test',
          managerPlayRegion: 'US',
          managerBinding,
          managerRuntimeState: managerSnapshot,
          targetMembers: 2,
          invited: [c1, c2],
        });

        const stateMap = host.getExecutionState('user-a', 'exec-handoff-1');
        const planEntry = findPlanStateEntry(stateMap);
        assert.ok(planEntry, 'plan projection must be written to dedicated execution state key');
        assert.equal(planEntry[0], STATE_FAMILY_RUN_PLAN, 'plan projection must use STATE_FAMILY_RUN_PLAN');
        savedPlanKey = planEntry[0];
        assertPlanProjectionWhitelist(planEntry[1]);

        assert.equal(
          getAccountBinding()?.account.email,
          'mgr-1@example.test',
          'manager binding must be restored to original execution-level STATE_ACCOUNT_BINDING',
        );
      },
    );

    // Mutate pool account role AFTER planning to verify takeFamilyRunPlan does NOT re-filter selected items.
    host.setAccount(
      'user-a',
      makePoolAccount('acct-pool-stable-1', 'pool-1@example.test', {
        password: 'PLACEHOLDER_PWD_POOL_1',
        twoFactorSecret: 'PLACEHOLDER_2FA_POOL_1',
        pluginData: { [TASK_TYPE_GOOGLE]: { [ACCOUNT_FIELD_FAMILY_ROLE]: ACCOUNT_FAMILY_ROLE_MANAGER } },
      }),
    );

    const claimsBeforeTake = host.claimCalls.length;

    await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-handoff', executionId: 'exec-handoff-1' },
      () => {
        const restored = takeFamilyRunPlan(task);
        assert.ok(restored, 'consumer invocation must recover plan from execution state');
        assert.equal(restored.managerEmail, 'mgr-1@example.test');
        assert.equal(restored.managerPlayRegion, 'US');
        assert.equal(restored.targetMembers, 2);
        assert.equal(restored.managerBinding.account.email, 'mgr-1@example.test');
        assert.equal(restored.managerRuntimeState[STATE_RECOVERY_EMAIL], 'placeholder-rec-mgr@example.test');
        assert.equal(restored.managerRuntimeState[STATE_TWO_FACTOR_SECRET], 'PLACEHOLDER_2FA_MGR');

        assert.equal(restored.invited.length, 2);
        assert.equal(restored.invited[0]?.email, 'inline-1@example.test');
        assert.equal(restored.invited[0]?.fromInline, true);
        assert.equal(restored.invited[0]?.password, 'PLACEHOLDER_PWD_INLINE_1');
        assert.equal(restored.invited[0]?.twoFactorSecret, 'AAAA2222BBBB3333');
        assert.equal(restored.invited[0]?.inputIndex, 0);

        assert.equal(restored.invited[1]?.email, 'pool-1@example.test');
        assert.equal(restored.invited[1]?.existing, true);
        assert.equal(restored.invited[1]?.existingAccount?.id, 'acct-pool-stable-1');
        assert.equal(restored.invited[1]?.password, 'PLACEHOLDER_PWD_POOL_1');
        assert.equal(restored.invited[1]?.inputIndex, 1);

        assert.equal(host.claimCalls.length, claimsBeforeTake, 'takeFamilyRunPlan must not claim any new run index');

        const stateMap = host.getExecutionState('user-a', 'exec-handoff-1');
        assert.equal(stateMap.has(savedPlanKey), false, 'plan key must be cleared after take');
        assert.equal(stateMap.has(STATE_ACCOUNT_BINDING), false, 'handed-off manager binding must be cleared after take');
        assert.equal(stateMap.has(STATE_RECOVERY_EMAIL), false, 'handed-off manager state must be cleared after take');
        assert.equal(stateMap.get('test.unrelated.marker'), 'keep-me', 'unrelated state must remain untouched');
        assert.equal(
          stateMap.get(STATE_BROWSER_NODE),
          JSON.stringify({ id: 'unrelated-browser-handle' }),
          'unrelated browser handle must remain untouched',
        );

        const secondTake = takeFamilyRunPlan(task);
        assert.equal(secondTake, null, 'duplicate take must return null once consumed');
      },
    );

    assertNoForbiddenSecrets(host.logs.join('\n'), 'handoff logs');
  });

  it('O3.2 isolates plans across executions and rejects index drift, stable ID mismatch, or manager identity mismatch', async () => {
    const host = new SimulatedFamilyHost();
    host.setAccount('user-a', makePoolAccount('acct-old-id', 'pool-1@example.test'));

    const taskExec1 = makeTask({
      parentTaskId: 'parent-iso',
      executionId: 'exec-iso-1',
      memberLines: ['pool-1@example.test'],
    });
    const taskExec2 = makeTask({
      parentTaskId: 'parent-iso',
      executionId: 'exec-iso-2',
      memberLines: ['pool-1@example.test'],
    });
    const managerBinding = makeManagerBinding('mgr-1@example.test', 'acct-mgr-1');

    const candidate: GoogleFamilyMemberCandidate = {
      inputIndex: 0,
      email: 'pool-1@example.test',
      password: 'PLACEHOLDER_PWD_POOL_1',
      recoveryEmail: '',
      twoFactorSecret: '',
      phoneNumber: '',
      phoneCodeUrl: '',
      fromInline: false,
      existing: true,
      existingAccount: makePoolAccount('acct-old-id', 'pool-1@example.test'),
    };
    const plan: GoogleFamilyRunPlan = {
      managerEmail: 'mgr-1@example.test',
      managerPlayRegion: 'US',
      managerBinding,
      managerRuntimeState: {},
      targetMembers: 1,
      invited: [candidate],
    };

    await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-iso', executionId: 'exec-iso-1' },
      () => setFamilyRunPlan(taskExec1, plan),
    );

    // Different execution cannot see exec-iso-1's plan.
    await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-iso', executionId: 'exec-iso-2' },
      () => {
        assert.equal(takeFamilyRunPlan(taskExec2), null);
      },
    );

    // Stable ID mismatch: same email, different account ID must be rejected.
    host.setAccount('user-a', makePoolAccount('acct-new-id', 'pool-1@example.test'));
    await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-iso', executionId: 'exec-iso-1' },
      () => {
        assert.throws(() => takeFamilyRunPlan(taskExec1), /ID|id|匹配|不一致|账号|复原/);
      },
    );

    // Index change: restore original ID, re-save plan, then shift input lines so index 0 is a different email.
    host.setAccount('user-a', makePoolAccount('acct-old-id', 'pool-1@example.test'));
    host.setAccount('user-a', makePoolAccount('acct-other', 'other@example.test'));
    await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-iso', executionId: 'exec-iso-1' },
      () => setFamilyRunPlan(taskExec1, plan),
    );
    const driftedTask = makeTask({
      parentTaskId: 'parent-iso',
      executionId: 'exec-iso-1',
      memberLines: ['other@example.test', 'pool-1@example.test'],
    });
    await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-iso', executionId: 'exec-iso-1' },
      () => {
        assert.throws(() => takeFamilyRunPlan(driftedTask), /索引|邮箱|不一致|匹配|复原/);
      },
    );

    // Manager binding mismatch: overwrite STATE_ACCOUNT_BINDING with another manager email.
    await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-iso', executionId: 'exec-iso-1' },
      () => {
        setFamilyRunPlan(taskExec1, plan);
        setAccountBinding(makeManagerBinding('wrong-mgr@example.test', 'acct-wrong-mgr'));
        assert.throws(() => takeFamilyRunPlan(taskExec1), /母号|管理者|绑定|不一致|匹配/);
      },
    );
  });

  it('O3.4 distinguishes missing/corrupted plan (failedOutcome) from explicit valid empty plan (success) in both browser and protocol consumers', async () => {
    const host = new SimulatedFamilyHost();
    const task = makeTask({
      parentTaskId: 'parent-consumers',
      executionId: 'exec-consumer-1',
      memberLines: [],
    });
    const req = makeNodeRequest(task);
    const managerBinding = makeManagerBinding('mgr-1@example.test', 'acct-mgr-1');

    // 1. Missing plan -> both consumers return failedOutcome.
    await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-consumers', executionId: 'exec-consumer-1' },
      () => {
        const browserOutcome = executeFamilyMembersJoin(req);
        assert.equal(browserOutcome.status, 'failed');
        const protocolOutcome = executeProtocolFamilyMembersJoin(req);
        assert.equal(protocolOutcome.status, 'failed');
      },
    );

    // 2. Explicit valid empty plan -> browser consumer succeeds cleanly and clears plan.
    const emptyPlan: GoogleFamilyRunPlan = {
      managerEmail: 'mgr-1@example.test',
      managerPlayRegion: 'US',
      managerBinding,
      managerRuntimeState: {},
      targetMembers: 0,
      invited: [],
    };
    await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-consumers', executionId: 'exec-consumer-1' },
      () => {
        setFamilyRunPlan(task, emptyPlan);
        const outcome = executeFamilyMembersJoin(req);
        assert.equal(outcome.status, 'complete');
        assert.equal(outcome.resultCode, 'success');
        assert.equal(outcome.signal, SIGNAL_COMPLETE_REQUIRED);
        assert.equal(findPlanStateEntry(host.getExecutionState('user-a', 'exec-consumer-1')), null);
      },
    );

    // 3. Explicit valid empty plan -> protocol consumer succeeds cleanly and clears plan.
    await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-consumers', executionId: 'exec-consumer-1' },
      () => {
        setFamilyRunPlan(task, emptyPlan);
        const outcome = executeProtocolFamilyMembersJoin(req);
        assert.equal(outcome.status, 'complete');
        assert.equal(outcome.resultCode, 'success');
        assert.equal(outcome.signal, SIGNAL_COMPLETE_REQUIRED);
        assert.equal(findPlanStateEntry(host.getExecutionState('user-a', 'exec-consumer-1')), null);
      },
    );

    // 4. Corrupted plan (missing manager binding) -> both consumers return failedOutcome.
    await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-consumers', executionId: 'exec-consumer-1' },
      () => {
        setFamilyRunPlan(task, emptyPlan);
        setAccountBinding(null);
        const browserOutcome = executeFamilyMembersJoin(req);
        assert.equal(browserOutcome.status, 'failed');
        assertNoForbiddenSecrets(JSON.stringify(browserOutcome), 'browser failedOutcome');

        setFamilyRunPlan(task, emptyPlan);
        setAccountBinding(null);
        const protocolOutcome = executeProtocolFamilyMembersJoin(req);
        assert.equal(protocolOutcome.status, 'failed');
        assertNoForbiddenSecrets(JSON.stringify(protocolOutcome), 'protocol failedOutcome');
      },
    );
  });

  it('O3.3 clears residual family run plan in both executeComplete and executeProtocolComplete without prematurely wiping account binding, even when release fails', async () => {
    const host = new SimulatedFamilyHost();
    const managerBinding = makeManagerBinding('mgr-1@example.test', 'acct-mgr-1');
    const emptyPlan: GoogleFamilyRunPlan = {
      managerEmail: 'mgr-1@example.test',
      managerPlayRegion: 'US',
      managerBinding,
      managerRuntimeState: {},
      targetMembers: 0,
      invited: [],
    };

    // Direct clearFamilyRunPlan keeps STATE_ACCOUNT_BINDING intact for subsequent release steps.
    const taskDirect = makeTask({
      parentTaskId: 'parent-clear',
      executionId: 'exec-clear-direct',
      memberLines: [],
    });
    await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-clear', executionId: 'exec-clear-direct' },
      () => {
        setFamilyRunPlan(taskDirect, emptyPlan);
        assert.ok(findPlanStateEntry(host.getExecutionState('user-a', 'exec-clear-direct')));
        clearFamilyRunPlan(taskDirect);
        assert.equal(findPlanStateEntry(host.getExecutionState('user-a', 'exec-clear-direct')), null);
        assert.equal(
          getAccountBinding()?.account.email,
          'mgr-1@example.test',
          'clearFamilyRunPlan must not prematurely clear STATE_ACCOUNT_BINDING',
        );
      },
    );

    // Browser executeComplete: clears plan before release, preserves binding for finalizeProxy, and keeps plan cleared even if releaseTaskAccounts fails.
    const taskBrowser = makeTask({
      parentTaskId: 'parent-complete-b',
      executionId: 'exec-complete-b',
      memberLines: [],
    });
    let browserProxyPluginDataRecorded = false;
    await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-complete-b', executionId: 'exec-complete-b' },
      () => {
        setFamilyRunPlan(taskBrowser, emptyPlan);
        markGoogleEnteredLoginFlow();
        setStateString(
          STATE_PROXY_BINDING,
          JSON.stringify({ enabled: true, identity: 'proxy-1', source: 'manual' }),
        );
        const outcome = executeComplete(makeNodeRequest(taskBrowser, 'complete'));
        assert.equal(outcome.status, 'failed', 'release failure surfaces as failedOutcome');
        assert.equal(
          browserProxyPluginDataRecorded,
          true,
          'account binding must still be intact when finalizeProxy runs during executeComplete',
        );
        assert.equal(
          findPlanStateEntry(host.getExecutionState('user-a', 'exec-complete-b')),
          null,
          'executeComplete must clear residual family run plan even when release fails',
        );
      },
      {
        'accountPool.setPluginData': () => {
          browserProxyPluginDataRecorded = true;
          return {};
        },
        'proxy.releaseLease': () => ({}),
        'proxy.releaseTask': () => ({}),
        'accountPool.releaseTaskAccounts': () => {
          throw new Error('simulated release failure');
        },
      },
    );

    // Protocol executeProtocolComplete: clears plan before release, preserves binding for finalizeProxy, and keeps plan cleared even if releaseTaskAccounts fails.
    const taskProtocol = makeTask({
      parentTaskId: 'parent-complete-p',
      executionId: 'exec-complete-p',
      memberLines: [],
    });
    let protocolProxyPluginDataRecorded = false;
    await host.withExecution(
      { owner: 'user-a', parentTaskId: 'parent-complete-p', executionId: 'exec-complete-p' },
      () => {
        setFamilyRunPlan(taskProtocol, emptyPlan);
        markGoogleEnteredLoginFlow();
        setStateString(
          STATE_PROXY_BINDING,
          JSON.stringify({ enabled: true, identity: 'proxy-2', source: 'manual' }),
        );
        const outcome = executeProtocolComplete(makeNodeRequest(taskProtocol, 'protocol-complete'));
        assert.equal(outcome.status, 'failed', 'release failure surfaces as failedOutcome');
        assert.equal(
          protocolProxyPluginDataRecorded,
          true,
          'account binding must still be intact when finalizeProxy runs during executeProtocolComplete',
        );
        assert.equal(
          findPlanStateEntry(host.getExecutionState('user-a', 'exec-complete-p')),
          null,
          'executeProtocolComplete must clear residual family run plan even when release fails',
        );
      },
      {
        'controlNodes.finalizeProtocol': () => ({}),
        'accountPool.setPluginData': () => {
          protocolProxyPluginDataRecorded = true;
          return {};
        },
        'proxy.releaseLease': () => ({}),
        'proxy.releaseTask': () => ({}),
        'accountPool.releaseTaskAccounts': () => {
          throw new Error('simulated protocol release failure');
        },
      },
    );
  });
});
