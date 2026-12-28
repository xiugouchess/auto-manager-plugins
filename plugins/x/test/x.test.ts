import assert from 'node:assert/strict';
import test from 'node:test';
import { loadPluginForTest, withMockAm } from '@am/sdk/testing';
import {
  ACCOUNT_FIELD_PASSWORD,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FIELD_USERNAME,
  ACCOUNT_REGISTRATION_FAILED,
  ACCOUNT_REGISTRATION_PENDING,
  ACCOUNT_REGISTRATION_REGISTERED,
  ACCOUNT_REGISTRATION_RISK_CONTROL,
  HANDLER_BIRTHDAY,
  HANDLER_CHECK_REGISTRATION,
  HANDLER_COMPLETE,
  HANDLER_CONFIRM_EMAIL,
  HANDLER_INITIALIZE,
  HANDLER_OPEN_SIGNUP,
  HANDLER_PERSIST_ACCOUNT,
  HANDLER_SUBMIT_EMAIL,
  MODULE_SETTING_PRIME_CLICK,
  MODULE_SETTING_REGISTRATION_STATUS_FILTERS,
  MODULE_SETTING_RUN_MODE,
  MODULE_SETTING_STATUS_FILTER_MODE,
  MODULE_SETTING_WORKBUDDY_HANDOFF,
  MODULE_X,
  NODE_BIRTHDAY,
  NODE_CHECK_REGISTRATION,
  NODE_COMPLETE,
  NODE_CONFIRM_EMAIL,
  NODE_FILL_PROFILE,
  NODE_FINISH_ONBOARDING,
  NODE_INITIALIZE,
  NODE_OPEN_SIGNUP,
  NODE_PERSIST_ACCOUNT,
  NODE_PRIVACY_PREFERENCES,
  NODE_SUBMIT_EMAIL,
  NODE_VERIFY_EMAIL_CODE,
  PROXY_SCOPE_PRIME,
  RUN_MODE_DUAL,
  RUN_MODE_ROTATE,
  RUN_MODE_SINGLE,
  RUNTIME_STATE_ACCOUNT,
  RUNTIME_STATE_BROWSER_NODE,
  RUNTIME_STATE_PROXY,
  RUNTIME_STATE_REGISTRATION,
  SIGNAL_ALREADY_REGISTERED,
  SIGNAL_EMAIL_CODE_REQUIRED,
  SIGNAL_EMAIL_CONFIRMATION,
  SIGNAL_PROBE_RETRY,
  SIGNAL_PROFILE_REQUIRED,
  TASK_TYPE_X,
  WORKFLOW_REGISTRATION,
  classifyXPage,
  defaultConfig,
  extractXEmailCode,
  isXMailFresh,
  isXMailSender,
  normalizeConfig,
  randomName,
  randomPassword,
  randomUsername,
  validateConfig,
  xAccountPluginDataForPersist,
  xAccountPoolRequestForTask,
  xPlugin,
} from '../src/index.ts';

test('describe exports x module, taskType, accountFields, 12 nodes, and transitions', () => {
  const { plugin } = loadPluginForTest(xPlugin);
  const described = plugin.describe();

  assert.equal(described.modules?.length, 1);
  assert.equal(described.modules?.[0].id, MODULE_X);
  assert.equal(described.taskTypes?.length, 1);
  assert.equal(described.taskTypes?.[0].id, TASK_TYPE_X);
  assert.equal(described.taskTypes?.[0].accountPluginId, TASK_TYPE_X);
  assert.equal(described.taskTypes?.[0].accountPluginPools?.length, 8);
  assert.deepEqual(described.taskTypes?.[0].runtimePolicy, {
    supportsConcurrency: true,
    sharedScopes: {
      accountLease: 'task_type',
      proxyAllocation: 'task_type',
    },
  });

  const fields = new Map(described.accountFields?.map((f) => [f.key, f]) ?? []);
  assert.equal(fields.size, 3);
  assert.equal(fields.get(ACCOUNT_FIELD_REGISTRATION_STATUS)?.defaultValue, ACCOUNT_REGISTRATION_PENDING);
  assert.equal((fields.get(ACCOUNT_FIELD_PASSWORD)?.display as { type?: string } | undefined)?.type, 'password');

  const wf = described.workflows?.[0];
  assert.ok(wf);
  assert.equal(wf.id, WORKFLOW_REGISTRATION);
  assert.equal(wf.runtimeRequirements?.webSession, undefined);
  assert.deepEqual(wf.runtimeRequirements, {
    accountPool: true,
    browser: true,
    mail: true,
    proxy: true,
  });

  assert.deepEqual(
    wf.nodes?.map((n) => n.id),
    [
      NODE_INITIALIZE,
      NODE_OPEN_SIGNUP,
      NODE_SUBMIT_EMAIL,
      NODE_CONFIRM_EMAIL,
      NODE_VERIFY_EMAIL_CODE,
      NODE_BIRTHDAY,
      NODE_FILL_PROFILE,
      NODE_PRIVACY_PREFERENCES,
      NODE_FINISH_ONBOARDING,
      NODE_CHECK_REGISTRATION,
      NODE_PERSIST_ACCOUNT,
      NODE_COMPLETE,
    ],
  );
  assert.equal(described.nodes?.length, 12);

  const transitions = wf.transitions as Array<{
    from?: string;
    to?: string;
    signal?: string;
    skipNodeIds?: string[];
  }>;
  const findTr = (from: string, signal: string) =>
    transitions.find((t) => t.from === from && t.signal === signal);

  assert.equal(findTr(NODE_SUBMIT_EMAIL, SIGNAL_EMAIL_CONFIRMATION)?.to, NODE_CONFIRM_EMAIL);
  assert.equal(findTr(NODE_SUBMIT_EMAIL, SIGNAL_EMAIL_CODE_REQUIRED)?.to, NODE_VERIFY_EMAIL_CODE);
  assert.deepEqual(findTr(NODE_SUBMIT_EMAIL, SIGNAL_EMAIL_CODE_REQUIRED)?.skipNodeIds, [NODE_CONFIRM_EMAIL]);
  assert.equal(findTr(NODE_SUBMIT_EMAIL, SIGNAL_PROFILE_REQUIRED)?.to, NODE_FILL_PROFILE);
  assert.equal(findTr(NODE_SUBMIT_EMAIL, SIGNAL_ALREADY_REGISTERED)?.to, NODE_PERSIST_ACCOUNT);
  assert.equal(findTr(NODE_SUBMIT_EMAIL, SIGNAL_PROBE_RETRY)?.to, NODE_OPEN_SIGNUP);
  assert.deepEqual(findTr(NODE_VERIFY_EMAIL_CODE, SIGNAL_PROFILE_REQUIRED)?.skipNodeIds, [NODE_BIRTHDAY]);
});

test('config normalization normalizes run mode and switches, and preserves primeProxy', () => {
  const { plugin } = loadPluginForTest(xPlugin);
  const def = defaultConfig();
  validateConfig(def);

  const single = normalizeConfig({
    module: {
      [MODULE_SETTING_RUN_MODE]: 'single',
      [MODULE_SETTING_REGISTRATION_STATUS_FILTERS]: [ACCOUNT_REGISTRATION_PENDING],
      [MODULE_SETTING_STATUS_FILTER_MODE]: 'include',
      [MODULE_SETTING_WORKBUDDY_HANDOFF]: 'false',
    },
  });
  validateConfig(single);
  assert.equal((single.module as Record<string, unknown>)[MODULE_SETTING_RUN_MODE], RUN_MODE_SINGLE);
  assert.equal((single.module as Record<string, unknown>)[MODULE_SETTING_WORKBUDDY_HANDOFF], false);
  assert.equal((single[PROXY_SCOPE_PRIME] as Record<string, unknown>).source, 'none');

  const rotate = normalizeConfig({
    module: {
      [MODULE_SETTING_RUN_MODE]: 'rotate',
      [MODULE_SETTING_PRIME_CLICK]: '1',
    },
  });
  validateConfig(rotate);
  assert.equal((rotate.module as Record<string, unknown>)[MODULE_SETTING_RUN_MODE], RUN_MODE_ROTATE);
  assert.equal((rotate.module as Record<string, unknown>)[MODULE_SETTING_PRIME_CLICK], true);

  const explicitDual = normalizeConfig({
    module: {
      [MODULE_SETTING_RUN_MODE]: 'dual',
    },
    [PROXY_SCOPE_PRIME]: { source: 'resin', rotationInterval: 0 },
  });
  validateConfig(explicitDual);
  assert.equal((explicitDual.module as Record<string, unknown>)[MODULE_SETTING_RUN_MODE], RUN_MODE_DUAL);
  assert.equal((explicitDual[PROXY_SCOPE_PRIME] as Record<string, unknown>).source, 'resin');
  assert.equal((explicitDual[PROXY_SCOPE_PRIME] as Record<string, unknown>).rotationInterval, 1);

  assert.throws(() => validateConfig({ module: { [MODULE_SETTING_RUN_MODE]: 'invalid' } }));
  assert.throws(() => validateConfig({ module: { [MODULE_SETTING_STATUS_FILTER_MODE]: 'unknown' } }));
  assert.throws(() => validateConfig({ [PROXY_SCOPE_PRIME]: { source: 'badproxy' } }));

  assert.deepEqual(
    plugin.settingConfigValues?.({ config: { module: { runMode: 'dual' } }, key: 'module.runMode' }),
    { values: ['dual'], handled: true },
  );
});

test('email parsing validates @x.com/@twitter.com sender, freshness, and confirmation code regex', () => {
  assert.equal(isXMailSender('X <verify@x.com>'), true);
  assert.equal(isXMailSender('info@twitter.com'), true);
  assert.equal(isXMailSender('phish@evil-x.com'), false);

  const requestedAt = 1_700_000_000_000;
  assert.equal(isXMailFresh({ timestamp: requestedAt - 25_000 }, requestedAt), true);
  assert.equal(isXMailFresh({ timestamp: requestedAt - 40_000 }, requestedAt), false);

  assert.equal(
    extractXEmailCode({
      from: 'X <info@x.com>',
      subject: 'Your X confirmation code',
      bodyHtml: '<p>Your confirmation code is <b>482910</b>.</p>',
    }),
    '482910',
  );
  assert.equal(
    extractXEmailCode({
      from: 'other@example.com',
      body: 'Your confirmation code is 482910',
    }),
    '',
  );
});

test('page classifier, pool filter builder, and random credential generators preserve invariants', async () => {
  assert.equal(
    classifyXPage({
      url: 'https://x.com/',
      title: 'X',
      readyState: 'complete',
      text: 'Enter your email or username to continue',
    }),
    'entry',
  );
  assert.equal(
    classifyXPage({
      url: 'https://x.com/i/flow/signup?username=a%40b.com',
      title: 'X',
      readyState: 'complete',
      text: 'Confirm your email address. Enter email or username',
    }),
    'email_confirmation',
  );
  assert.equal(
    classifyXPage({
      url: 'https://x.com/i/flow/signup',
      title: 'X',
      readyState: 'complete',
      text: 'Confirm your email by entering the verification code',
    }),
    'email_code',
  );
  assert.equal(
    classifyXPage({
      url: 'https://x.com/home',
      title: 'Home / X',
      readyState: 'complete',
      text: 'For you What is happening',
    }),
    'home',
  );

  const poolReq = xAccountPoolRequestForTask({
    id: 'task-x-1',
    runWorkerId: 'worker-x-1',
    parentTaskId: 'task-x-1',
    executionId: 'exec-x-1',
    moduleId: TASK_TYPE_X,
    config: {
      account: { source: 'outlook', accountSelectionMode: 'auto', statusFilters: ['normal'] },
      module: {
        statusFilterMode: 'include',
        registrationStatusFilters: [ACCOUNT_REGISTRATION_PENDING],
      },
    },
  });
  assert.equal(poolReq.filterMode, 'include');
  assert.deepEqual(poolReq.pluginDataFilters, [
    {
      pluginId: TASK_TYPE_X,
      key: ACCOUNT_FIELD_REGISTRATION_STATUS,
      operator: 'equal',
      values: [ACCOUNT_REGISTRATION_PENDING],
    },
  ]);

  let seq = 10;
  await withMockAm(
    {
      'am.crypto': () => ({}),
      'crypto.randomBytes': (raw) => {
        const size = Number((raw as { size?: number } | undefined)?.size ?? 16);
        const bytes: string[] = [];
        for (let i = 0; i < size; i += 1) {
          seq = (seq + 7) % 256;
          bytes.push(seq.toString(16).padStart(2, '0'));
        }
        return { hex: bytes.join('') };
      },
    },
    () => {
      const uname = randomUsername();
      assert.match(uname, /^x[A-Za-z0-9]{12}$/);
      const name = randomName();
      assert.match(name, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
      const pw = randomPassword('alice.smith@outlook.com');
      assert.equal(pw.length, 18);
      assert.ok(!pw.toLowerCase().includes('alicesmith'));
    },
  );
});

test('initialize skips already_registered accounts, and persist-account/complete manage secrets and status', async () => {
  const { plugin } = loadPluginForTest(xPlugin);
  const state = new Map<string, string>();
  const savedPluginData: Array<{ values: Record<string, string> }> = [];
  let webSessionSaved = 0;
  let webSessionFinalized = 0;

  const task = {
    id: 'task-x-already',
    runWorkerId: 'worker-x-already',
    parentTaskId: 'task-x-already',
    executionId: 'task-x-already',
    moduleId: MODULE_X,
    config: defaultConfig(),
  };

  await withMockAm(
    {
      'runtime.stateGet': (raw) => {
        const key = String((raw as { key?: string } | undefined)?.key ?? '');
        return { exists: state.has(key), value: state.get(key) ?? '' };
      },
      'runtime.stateSet': (raw) => {
        const payload = (raw as { key?: string; value?: string } | undefined) ?? {};
        state.set(String(payload.key ?? ''), String(payload.value ?? ''));
        return {};
      },
      'accountPool.resolvePool': () => ({
        pool: 'outlook',
        account: {
          id: 'acc-1',
          pool: 'outlook',
          email: 'registered@outlook.com',
          status: 'normal',
          pluginData: {
            [TASK_TYPE_X]: {
              [ACCOUNT_FIELD_REGISTRATION_STATUS]: ACCOUNT_REGISTRATION_REGISTERED,
              [ACCOUNT_FIELD_USERNAME]: 'existingUser',
              [ACCOUNT_FIELD_PASSWORD]: 'ExistingPass123456',
            },
          },
        },
      }),
      'runtime.reportIssue': () => ({}),
      'accountPool.setPluginData': (raw) => {
        savedPluginData.push({ values: (raw as { values: Record<string, string> }).values });
        return {};
      },
      'accountPool.releaseTaskAccounts': () => ({}),
      'runtime.setRunAccount': () => ({}),
      'controlNodes.initBrowser': () => ({ node: { id: 'bn-1' }, meta: {} }),
      'controlNodes.releaseBrowser': () => {
        webSessionFinalized += 1;
        return { released: true };
      },
    },
    () => {
      const initOut = plugin.executeNode!({ task, nodeId: NODE_INITIALIZE, handler: HANDLER_INITIALIZE });
      assert.equal(initOut.status, 'complete');
      assert.equal(initOut.signal, SIGNAL_ALREADY_REGISTERED);

      const doneOut = plugin.executeNode!({ task, nodeId: NODE_COMPLETE, handler: HANDLER_COMPLETE });
      assert.equal(doneOut.status, 'complete');
      assert.equal(doneOut.resultCode, 'success');
    },
  );

  assert.equal(webSessionFinalized, 1);
  assert.equal(state.get(RUNTIME_STATE_REGISTRATION), '');
  assert.equal(state.get(RUNTIME_STATE_BROWSER_NODE), '');

  // Also test persist-account with alreadyRegistered vs fresh, and secret redaction on failure
  assert.deepEqual(xAccountPluginDataForPersist({ alreadyRegistered: true, username: 'cand', password: 'pw' }), {
    [ACCOUNT_FIELD_REGISTRATION_STATUS]: ACCOUNT_REGISTRATION_REGISTERED,
  });

  state.clear();
  state.set(
    RUNTIME_STATE_REGISTRATION,
    JSON.stringify({
      username: 'newuser123',
      password: 'SecretPassword99',
      emailCode: '778899',
      registrationStatus: ACCOUNT_REGISTRATION_PENDING,
      runMode: RUN_MODE_SINGLE,
    }),
  );
  state.set(
    RUNTIME_STATE_ACCOUNT,
    JSON.stringify({
      pool: 'outlook',
      account: { id: 'acc-2', pool: 'outlook', email: 'new@outlook.com', status: 'normal' },
    }),
  );
  state.set(RUNTIME_STATE_BROWSER_NODE, JSON.stringify({ id: 'bn-2' }));
  state.set(
    RUNTIME_STATE_PROXY,
    JSON.stringify({ enabled: true, identity: 'proxy-1' }),
  );

  let releasedTaskProxy = 0;
  await withMockAm(
    {
      'runtime.stateGet': (raw) => {
        const key = String((raw as { key?: string } | undefined)?.key ?? '');
        return { exists: state.has(key), value: state.get(key) ?? '' };
      },
      'runtime.stateSet': (raw) => {
        const payload = (raw as { key?: string; value?: string } | undefined) ?? {};
        state.set(String(payload.key ?? ''), String(payload.value ?? ''));
        return {};
      },
      'accountPool.setPluginData': (raw) => {
        savedPluginData.push({ values: (raw as { values: Record<string, string> }).values });
        return {};
      },
      'accountPool.releaseTaskAccounts': () => ({}),
      'browser.exportWebSession': () => ({
        complete: true,
        cookies: { 'https://x.com': [{ name: 'auth_token', value: 'tok-1' }] },
      }),
      'webSession.save': (raw) => {
        const p = raw as { key?: string; snapshot?: Record<string, unknown> };
        assert.equal(p.key, 'account/outlook/acc-2/profile');
        assert.ok(p.snapshot);
        webSessionSaved += 1;
        return {};
      },
      'controlNodes.releaseBrowser': () => {
        webSessionFinalized += 1;
        return { released: true };
      },
      'proxy.releaseLease': () => ({}),
      'proxy.releaseTask': () => {
        releasedTaskProxy += 1;
        return {};
      },
    },
    () => {
      const persistTask = {
        ...task,
        config: {
          ...task.config,
          webSession: { persistenceMode: 'account' },
        },
      };
      const persistOut = plugin.executeNode!({
        task: persistTask,
        nodeId: NODE_PERSIST_ACCOUNT,
        handler: HANDLER_PERSIST_ACCOUNT,
      });
      assert.equal(persistOut.status, 'complete');
      const completeOut = plugin.executeNode!({ task: persistTask, nodeId: NODE_COMPLETE, handler: HANDLER_COMPLETE });
      assert.equal(completeOut.resultCode, 'success');
    },
  );

  assert.equal(webSessionSaved, 1);
  assert.equal(releasedTaskProxy, 1);
  assert.deepEqual(savedPluginData.slice(-2), [
    {
      values: {
        [ACCOUNT_FIELD_REGISTRATION_STATUS]: ACCOUNT_REGISTRATION_REGISTERED,
        [ACCOUNT_FIELD_USERNAME]: 'newuser123',
        [ACCOUNT_FIELD_PASSWORD]: 'SecretPassword99',
      },
    },
    { values: { lastProxyIdentity: 'proxy-1' } },
  ]);

  // Verify secret redaction & risk control mapping when birthday throws X_RISK_CONTROL
  state.clear();
  state.set(
    RUNTIME_STATE_REGISTRATION,
    JSON.stringify({
      password: 'VerySecretValue123',
      emailCode: '991122',
      registrationStatus: ACCOUNT_REGISTRATION_PENDING,
    }),
  );
  state.set(
    RUNTIME_STATE_ACCOUNT,
    JSON.stringify({
      pool: 'outlook',
      account: { id: 'acc-3', pool: 'outlook', email: 'fail@outlook.com', status: 'normal' },
    }),
  );
  state.set(RUNTIME_STATE_BROWSER_NODE, JSON.stringify({ id: 'bn-3' }));

  const failSaved: Array<Record<string, string>> = [];
  await withMockAm(
    {
      'runtime.stateGet': (raw) => {
        const key = String((raw as { key?: string } | undefined)?.key ?? '');
        return { exists: state.has(key), value: state.get(key) ?? '' };
      },
      'runtime.stateSet': (raw) => {
        const payload = (raw as { key?: string; value?: string } | undefined) ?? {};
        state.set(String(payload.key ?? ''), String(payload.value ?? ''));
        return {};
      },
      'browser.selectOption': () => {
        throw new Error('rejected Secret with VerySecretValue123 and code 991122');
      },
      'accountPool.setPluginData': (raw) => {
        failSaved.push((raw as { values: Record<string, string> }).values);
        return {};
      },
      'accountPool.releaseTaskAccounts': () => ({}),
      'webSession.saveWithRemovedSites': () => ({}),
      'controlNodes.releaseBrowser': () => ({}),
    },
    () => {
      const birthOut = plugin.executeNode!({ task, nodeId: NODE_BIRTHDAY, handler: HANDLER_BIRTHDAY });
      assert.equal(birthOut.status, 'failed');
      assert.ok(!birthOut.resultMessage?.includes('VerySecretValue123'));
      assert.ok(!birthOut.resultMessage?.includes('991122'));
      assert.ok(birthOut.resultMessage?.includes('[敏感信息]'));

      const doneOut = plugin.executeNode!({ task, nodeId: NODE_COMPLETE, handler: HANDLER_COMPLETE });
      assert.equal(doneOut.resultCode, 'failure');
    },
  );
  assert.deepEqual(failSaved, [{ [ACCOUNT_FIELD_REGISTRATION_STATUS]: ACCOUNT_REGISTRATION_FAILED }]);
});

test('executeNode forwards concurrent workerId/executionId/parentTaskId and avoids releasing global proxy for child worker', async () => {
  const { plugin } = loadPluginForTest(xPlugin);
  const desc = plugin.describe();
  assert.equal((desc.taskTypes?.[0] as Record<string, unknown> | undefined)?.accountPluginFields, undefined);

  const state = new Map<string, string>([
    [RUNTIME_STATE_REGISTRATION, JSON.stringify({ runMode: RUN_MODE_SINGLE })],
    [
      RUNTIME_STATE_ACCOUNT,
      JSON.stringify({ pool: 'outlook', account: { id: 'x-1', pool: 'outlook', email: 'x@outlook.com' } }),
    ],
    [RUNTIME_STATE_PROXY, JSON.stringify({ enabled: true, identity: 'px-child' })],
  ]);
  const releasedAccounts: unknown[] = [];
  let releasedLease = 0;
  let releasedTaskProxy = 0;

  await withMockAm(
    {
      'runtime.stateGet': (raw) => {
        const key = String((raw as { key?: string } | undefined)?.key ?? '');
        return { exists: state.has(key), value: state.get(key) ?? '' };
      },
      'runtime.stateSet': (raw) => {
        const payload = (raw as { key?: string; value?: string } | undefined) ?? {};
        state.set(String(payload.key ?? ''), String(payload.value ?? ''));
        return {};
      },
      'accountPool.setPluginData': () => ({}),
      'accountPool.releaseTaskAccounts': (raw) => {
        releasedAccounts.push(raw);
        return {};
      },
      'proxy.releaseLease': () => {
        releasedLease += 1;
        return {};
      },
      'proxy.releaseTask': () => {
        releasedTaskProxy += 1;
        return {};
      },
    },
    () => {
      const out = plugin.executeNode!({
        task: { id: 'task-x-parent', moduleId: MODULE_X, config: defaultConfig() },
        nodeId: NODE_COMPLETE,
        handler: HANDLER_COMPLETE,
        workerId: 'worker-x-2',
        executionId: 'exec-x-2',
        parentTaskId: 'task-x-parent',
        runGeneration: 3,
        runIndex: 1,
        batchAccount: { pool: 'outlook', id: 'acc-batch-1', email: 'batch@outlook.com' },
      });
      assert.equal(out.status, 'complete');
      assert.equal(out.resultCode, 'success');
    },
  );

  assert.equal(releasedLease, 1);
  assert.equal(releasedTaskProxy, 0);
  assert.equal(releasedAccounts.length, 1);
  assert.equal((releasedAccounts[0] as { taskId?: string }).taskId, 'worker-x-2');
});

test('task identity helpers require all top-level task identities', async () => {
  const runtime = await import('../src/runtime.ts');
  assert.throws(() => runtime.taskWorkerId({}), /missing required task identity: runWorkerId/);
  assert.throws(() => runtime.parentTaskId({}), /missing required task identity: parentTaskId/);
  assert.throws(() => runtime.taskExecutionId({}), /missing required task identity: executionId/);
});

test('open-signup preserves snapshot url from browser.queryElements', async () => {
  const { plugin } = loadPluginForTest(xPlugin);
  const state = new Map<string, string>([
    [RUNTIME_STATE_BROWSER_NODE, JSON.stringify({ id: 'bn-x-open' })],
    [RUNTIME_STATE_REGISTRATION, JSON.stringify({ runMode: RUN_MODE_SINGLE })],
  ]);
  let openedUrl = '';
  let nowMs = 1_700_000_000_000;
  let queryReply: Record<string, unknown> = {
    url: 'https://x.com/',
    title: 'X',
    elements: [{ selector: 'input[name="username_or_email"]', visible: true, enabled: true }],
  };

  await withMockAm(
    {
      'runtime.stateGet': (raw) => {
        const key = String((raw as { key?: string } | undefined)?.key ?? '');
        return { exists: state.has(key), value: state.get(key) ?? '' };
      },
      'runtime.stateSet': (raw) => {
        const payload = (raw as { key?: string; value?: string } | undefined) ?? {};
        state.set(String(payload.key ?? ''), String(payload.value ?? ''));
        return {};
      },
      'runtime.now': () => ({ unixMs: nowMs }),
      'runtime.sleep': (raw) => {
        nowMs += Number((raw as { ms?: number } | undefined)?.ms ?? 500);
        return { sleptMs: 500 };
      },
      'browser.openURL': (raw) => {
        openedUrl = String((raw as { url?: string } | undefined)?.url ?? '');
        return { url: openedUrl, status: 'complete' };
      },
      'browser.queryElements': () => queryReply,
    },
    () => {
      const okOut = plugin.executeNode!({
        task: { id: 'task-x-open', moduleId: MODULE_X, config: defaultConfig() },
        nodeId: NODE_OPEN_SIGNUP,
        handler: HANDLER_OPEN_SIGNUP,
        workerId: 'worker-x-open',
        executionId: 'exec-x-open',
        parentTaskId: 'task-x-open',
      });
      assert.equal(okOut.status, 'complete');
      assert.equal(openedUrl, 'https://x.com/');

      queryReply = {
        url: 'https://other.example.com/',
        title: 'Other',
        elements: [{ selector: 'input[name="username_or_email"]', visible: true, enabled: true }],
      };
      const badOriginOut = plugin.executeNode!({
        task: { id: 'task-x-open', moduleId: MODULE_X, config: defaultConfig() },
        nodeId: NODE_OPEN_SIGNUP,
        handler: HANDLER_OPEN_SIGNUP,
        workerId: 'worker-x-open',
        executionId: 'exec-x-open',
        parentTaskId: 'task-x-open',
      });
      assert.equal(badOriginOut.status, 'failed');
      assert.match(String(badOriginOut.resultMessage ?? ''), /等待 X 注册页就绪失败/);
    },
  );
});
