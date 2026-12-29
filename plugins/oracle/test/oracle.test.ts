import assert from 'node:assert/strict';
import test from 'node:test';
import { loadPluginForTest, withMockAm } from '@am/sdk/testing';
import {
  HANDLER_COMPLETE,
  HANDLER_DIAGNOSTIC_INITIALIZE,
  HANDLER_DIAGNOSTIC_SOLVE_CAPTCHA,
  HANDLER_FILL_PAYMENT,
  HANDLER_INITIALIZE,
  HANDLER_OPEN_SIGNUP,
  MODULE_ORACLE,
  MODULE_ORACLE_REGISTRATION_DIAGNOSTIC,
  MODULE_SETTING_BILLING_COUNTRY,
  MODULE_SETTING_CARD_CVN,
  MODULE_SETTING_CARD_NUMBER,
  MODULE_SETTING_CARD_TYPE,
  MODULE_SETTING_HOME_REGION,
  MODULE_SETTING_PASSWORD,
  NODE_CHECK_RESULT,
  NODE_COMPLETE,
  NODE_FILL_PAYMENT,
  NODE_INITIALIZE,
  NODE_OPEN_SIGNUP,
  NODE_WAIT_FOR_INSPECTION,
  RUNTIME_STATE_BROWSER_NODE,
  RUNTIME_STATE_FAILURE,
  RUNTIME_STATE_VERIFICATION_URL,
  SIGNAL_EMAIL_VERIFICATION_FAILED,
  SIGNAL_POSSIBLE_SUCCESS,
  SIGNAL_REGISTRATION_REJECTED,
  TASK_TYPE_ORACLE,
  TASK_TYPE_ORACLE_REGISTRATION_DIAGNOSTIC,
  WORKFLOW_REGISTRATION,
  WORKFLOW_REGISTRATION_DIAGNOSTIC,
  billingCountryOptions,
  checkFormOrigin,
  checkPaymentVerificationError,
  defaultConfig,
  defaultDiagnosticConfig,
  expiryOption,
  homeRegionOptions,
  normalizeConfig,
  oracleMailMatches,
  oraclePlugin,
  registrationDiagnosticWorkflow,
  possibleRegistrationPage,
  queryElementSnapshot,
  redactOracleSecrets,
  registrationFailure,
  validateConfig,
  validVerificationUrl,
  verificationLink,
} from '../src/index.ts';

test('diagnostic workflow stops after hcaptcha token and has no mail or payment stages', () => {
  const workflow = registrationDiagnosticWorkflow();
  assert.equal(workflow.id, WORKFLOW_REGISTRATION_DIAGNOSTIC);
  assert.equal(workflow.moduleId, MODULE_ORACLE_REGISTRATION_DIAGNOSTIC);
  assert.equal(workflow.nodes?.length, 5);
  assert.equal(workflow.runtimeRequirements?.mail, undefined);
  assert.equal(workflow.runtimeRequirements?.hcaptchaSolver, true);
  const ids = (workflow.nodes ?? []).map((n) => n.id);
  assert.deepEqual(ids, [
    'diagnostic-initialize',
    'diagnostic-open-signup',
    'diagnostic-fill-identity',
    'diagnostic-solve-captcha',
    'diagnostic-complete',
  ]);
  assert.ok(!ids.some((id) => id.includes('payment') || id.includes('verification')));

  const cfg = defaultDiagnosticConfig();
  assert.equal(cfg.runtime?.workflow, WORKFLOW_REGISTRATION_DIAGNOSTIC);
  assert.equal(Object.keys(cfg.module as Record<string, unknown>).length, 3);
});

test('diagnostic solve returns token success without waiting for page completion', async () => {
  const { plugin } = loadPluginForTest(oraclePlugin);
  const state = new Map<string, string>([
    [
      'oracle.runtime.browserNode',
      JSON.stringify({ id: 'bn-diag-1' }),
    ],
  ]);
  await withMockAm(
    {
      'runtime.stateGet': (p) => {
        const key = String((p as { key?: string }).key ?? '');
        return state.has(key) ? { exists: true, value: state.get(key)! } : { exists: false, value: '' };
      },
      'runtime.stateSet': (p) => {
        const { key, value } = p as { key: string; value: string };
        state.set(key, value);
        return {};
      },
      'browser.getState': () => ({ url: 'https://signup.cloud.oracle.com/', text: '' }),
      'browser.solveHcaptcha': () => ({
        phase: 'passed',
        token: 'diagnostic-token-abc',
        rounds: 1,
        attempts: 1,
        durationMs: 1234,
        type: 'hcaptcha',
      }),
    },
    () => {
      const out = plugin.executeNode!({
        task: { id: 'diag-task', moduleId: TASK_TYPE_ORACLE_REGISTRATION_DIAGNOSTIC, config: {} },
        nodeId: 'diagnostic-solve-captcha',
        handler: HANDLER_DIAGNOSTIC_SOLVE_CAPTCHA,
        workerId: 'diag-worker',
        executionId: 'diag-task',
        parentTaskId: 'diag-task',
      });
      assert.equal(out.status, 'complete');
      assert.equal(out.resultCode, 'success');
      assert.equal(out.data?.tokenLength, 'diagnostic-token-abc'.length);
      assert.equal(out.data?.phase, 'passed');
      assert.match(String(out.resultMessage ?? ''), /token/);
      assert.equal(out.signal, undefined);
    },
  );
});

test('diagnostic initialize only requires identity fields, not payment data', async () => {
  const { plugin } = loadPluginForTest(oraclePlugin);
  const state = new Map<string, string>();
  let initCalls = 0;
  await withMockAm(
    {
      'runtime.stateGet': (p) => {
        const key = String((p as { key?: string }).key ?? '');
        return state.has(key) ? { exists: true, value: state.get(key)! } : { exists: false, value: '' };
      },
      'runtime.stateSet': (p) => {
        const { key, value } = p as { key: string; value: string };
        state.set(key, value);
        return {};
      },
      'runtime.log': () => null,
      'runtime.setRunAccount': () => ({}),
      'accountPool.resolvePool': () => ({
        pool: 'outlook',
        account: { id: 'acc-1', pool: 'outlook', email: 'taro@outlook.com' },
      }),
      'controlNodes.initBrowser': () => {
        initCalls += 1;
        return { node: { id: 'bn-diag-init' }, meta: {} };
      },
    },
    () => {
      const out = plugin.executeNode!({
        task: {
          id: 'diag-init-task',
          moduleId: TASK_TYPE_ORACLE_REGISTRATION_DIAGNOSTIC,
          config: {
            account: { source: 'outlook' },
            proxy: { source: 'none' },
            module: { billingCountry: 'United States', firstName: 'Alice', lastName: 'Chen' },
          },
        },
        nodeId: 'diagnostic-initialize',
        handler: HANDLER_DIAGNOSTIC_INITIALIZE,
        workerId: 'diag-init-worker',
        executionId: 'diag-init-task',
        parentTaskId: 'diag-init-task',
      });
      assert.equal(out.status, 'complete');
      assert.equal(initCalls, 1);
      assert.ok(state.get(RUNTIME_STATE_BROWSER_NODE)?.includes('bn-diag-init'));
    },
  );
});

test('describe exports oracle module, registration (17) + launch_instance (5) nodes, diagnostic (5) nodes, option counts (205/41/3), and transitions', () => {
  const { plugin } = loadPluginForTest(oraclePlugin);
  const described = plugin.describe();

  assert.equal(described.modules?.length, 2);
  assert.equal(described.modules?.[0].id, MODULE_ORACLE);
  assert.equal(described.modules?.[1].id, 'oracle_registration_diagnostic');
  assert.equal(described.taskTypes?.length, 2);
  assert.equal(described.taskTypes?.[0].id, TASK_TYPE_ORACLE);
  assert.equal(described.taskTypes?.[0].accountPluginPools?.length, 7);

  assert.equal(described.workflows?.length, 3);
  const wf = described.workflows?.find((w) => w.id === WORKFLOW_REGISTRATION);
  assert.ok(wf);
  assert.equal(wf.id, WORKFLOW_REGISTRATION);
  assert.equal(wf.defaultWebSessionPersistenceMode, 'task');
  assert.equal(wf.runtimeRequirements?.webSession, undefined);
  assert.deepEqual(wf.runtimeRequirements, {
    accountPool: true,
    browser: true,
    hcaptchaSolver: true,
    mail: true,
    proxy: true,
  });

  assert.equal(wf.nodes?.length, 17);
  assert.equal(described.nodes?.length, 27);

  const diagnostic = described.workflows?.find((w) => w.id === 'registration_diagnostic');
  assert.ok(diagnostic);
  assert.equal(diagnostic.moduleId, 'oracle_registration_diagnostic');
  assert.equal(diagnostic.nodes?.length, 5);
  assert.equal(diagnostic.nodes?.[0].id, 'diagnostic-initialize');
  assert.equal(diagnostic.nodes?.[4].id, 'diagnostic-complete');
  assert.equal(diagnostic.runtimeRequirements?.mail, undefined);

  assert.equal(billingCountryOptions().length, 205);
  assert.equal(homeRegionOptions().length, 41);
  const japanOpt = billingCountryOptions().find((o) => o.value === 'Japan');
  assert.deepEqual(japanOpt, { value: 'Japan', label: '日本', searchText: 'JP JPN' });

  const schemaItems = new Map<string, { meta?: Record<string, unknown>; options?: Array<{ value: string }> }>();
  for (const section of (wf.settingsSchema ?? []) as Array<{ items?: Array<{ key: string; meta?: Record<string, unknown>; options?: Array<{ value: string }> }> }>) {
    for (const item of section.items ?? []) {
      schemaItems.set(item.key, item);
    }
  }
  assert.equal(schemaItems.get(`module.${MODULE_SETTING_BILLING_COUNTRY}`)?.options?.length, 205);
  assert.equal(schemaItems.get(`module.${MODULE_SETTING_BILLING_COUNTRY}`)?.meta?.searchable, true);
  assert.equal(schemaItems.get(`module.${MODULE_SETTING_HOME_REGION}`)?.options?.length, 41);
  assert.equal(schemaItems.get(`module.${MODULE_SETTING_CARD_TYPE}`)?.options?.length, 3);

  const transitions = wf.transitions as Array<{
    from?: string;
    to?: string;
    signal?: string;
    failFlow?: boolean;
    skipNodeIds?: string[];
  }>;
  const possibleSuccessTr = transitions.find(
    (t) => t.from === NODE_CHECK_RESULT && t.signal === SIGNAL_POSSIBLE_SUCCESS,
  );
  assert.equal(possibleSuccessTr?.to, NODE_WAIT_FOR_INSPECTION);
  for (const failSig of ['default', 'failed', SIGNAL_EMAIL_VERIFICATION_FAILED, SIGNAL_REGISTRATION_REJECTED]) {
    const tr = transitions.find((t) => t.from === NODE_CHECK_RESULT && t.signal === failSig);
    assert.equal(tr?.to, NODE_COMPLETE);
    assert.equal(tr?.failFlow, true);
    assert.deepEqual(tr?.skipNodeIds, [NODE_WAIT_FOR_INSPECTION]);
  }
});

test('config defaults, normalization, validation, and dynamic runtimeRequirements', () => {
  const { plugin } = loadPluginForTest(oraclePlugin);
  const def = defaultConfig();
  assert.equal((def.module as Record<string, unknown>)[MODULE_SETTING_BILLING_COUNTRY], 'Japan');
  assert.equal(Object.keys(def.module as Record<string, unknown>).length, 17);
  validateConfig(def);

  const normalized = normalizeConfig({
    module: {
      billingCountry: ' United States ',
      firstName: ' Alice ',
      unknownExtraKey: 'should-drop',
    },
    webSession: { persistenceMode: 'temporary' },
  });
  assert.equal((normalized.module as Record<string, unknown>).billingCountry, 'United States');
  assert.equal((normalized.module as Record<string, unknown>).firstName, 'Alice');
  assert.equal((normalized.module as Record<string, unknown>).unknownExtraKey, undefined);

  assert.deepEqual(plugin.runtimeRequirements?.({ config: { webSession: { persistenceMode: 'task' } } }), {
    handled: true,
    requirements: {
      accountPool: true,
      browser: true,
      hcaptchaSolver: true,
      mail: true,
      proxy: true,
      webSession: true,
    },
  });
  assert.deepEqual(plugin.runtimeRequirements?.({ config: { webSession: { persistenceMode: 'temporary' } } }), {
    handled: true,
    requirements: {
      accountPool: true,
      browser: true,
      hcaptchaSolver: true,
      mail: true,
      proxy: true,
    },
  });
});

test('verification mail matcher, HTML parser, expiry option matcher, and result classifiers preserve Go parity', async () => {
  const requestedAt = 1_700_000_000_450;
  const account = { id: 'acc-1', email: 'OracleUser@Example.com' };

  assert.equal(
    oracleMailMatches(
      {
        accountId: 'acc-1',
        from: 'Oracle Cloud <noreply@oracle.com>',
        to: 'User <oracleuser@example.com>',
        timestamp: 1_700_000_000_000,
      },
      account,
      requestedAt,
    ),
    true,
  );
  assert.equal(
    oracleMailMatches(
      {
        accountId: 'acc-2',
        from: 'Oracle Cloud <noreply@oracle.com>',
        to: 'oracleuser@example.com',
        timestamp: 1_700_000_001_000,
      },
      account,
      requestedAt,
    ),
    false,
  );

  const goodUrl = 'https://signup.cloud.oracle.com/?verify_email=tok123&tenant=abc';
  assert.equal(validVerificationUrl(goodUrl), true);
  assert.equal(validVerificationUrl('https://signup.cloud.oracle.com/other?verify_email=tok123'), false);
  assert.equal(validVerificationUrl('https://evil.example.com/?verify_email=tok123'), false);

  await withMockAm(
    {
      'html.parse': () => ({
        title: 'Verify Email',
        text: 'Verify your email',
        links: [{ text: '', href: goodUrl }],
        meta: [],
        forms: [],
      }),
    },
    () => {
      assert.equal(verificationLink({ bodyHtml: `<a href="${goodUrl}"></a>` }), goodUrl);
      assert.equal(verificationLink({ bodyHtml: '', body: `Link: ${goodUrl}` }), goodUrl);
    },
  );

  assert.equal(
    expiryOption([{ value: '01' }, { value: '09' }, { value: '12' }], '9', false),
    '09',
  );
  assert.equal(
    expiryOption([{ value: '2026' }, { value: '2028' }], '28', true),
    '2028',
  );
  assert.throws(() => expiryOption([{ value: '2026' }], '29', true));

  assert.throws(() => checkPaymentVerificationError('Your credit card has been declined by bank'));
  assert.throws(() => checkFormOrigin({ id: 'bn-test', frameOrigin: 'https://shop.oracle.com' }, 'https://evil.com/pay'));
  checkFormOrigin({ id: 'bn-test', frameOrigin: 'https://shop.oracle.com' }, 'https://shop.oracle.com/iframe');

  assert.equal(registrationFailure("We're unable to complete your sign up").signal, SIGNAL_REGISTRATION_REJECTED);
  assert.equal(registrationFailure('Email verification unsuccessful').signal, SIGNAL_EMAIL_VERIFICATION_FAILED);

  assert.equal(
    possibleRegistrationPage(
      {
        url: 'https://cloud.oracle.com/getting-started',
        title: 'Oracle Cloud',
        readyState: 'complete',
        text: 'Welcome to Oracle Cloud',
      },
      false,
    ),
    true,
  );
  assert.equal(
    possibleRegistrationPage(
      {
        url: 'https://signup.cloud.oracle.com/',
        title: 'Oracle',
        readyState: 'complete',
        text: 'By clicking Start My Free Trial you agree...',
      },
      false,
    ),
    false,
  );
});

test('initialize validation, secret redaction wrapper, and complete cleanup execute cleanly', async () => {
  const { plugin } = loadPluginForTest(oraclePlugin);
  const state = new Map<string, string>();
  const link = 'https://signup.cloud.oracle.com/?verify_email=SECRET_TOKEN_XYZ';
  state.set(RUNTIME_STATE_VERIFICATION_URL, link);

  const task = {
    id: 'task-oracle-1',
    runWorkerId: 'worker-oracle-1',
    executionId: 'exec-oracle-1',
    parentTaskId: 'task-oracle-1',
    moduleId: TASK_TYPE_ORACLE,
    config: {
      account: { source: 'outlook' },
      proxy: { source: 'none' },
      webSession: { persistenceMode: 'task' },
      module: {
        billingCountry: 'Japan',
        firstName: 'Taro',
        lastName: 'Yamada',
        departmentName: 'Engineering',
        password: 'OracleSecretPassword!1',
        homeRegion: 'ap-tokyo-1',
        address1: '1-1 Marunouchi',
        city: 'Tokyo',
        province: 'Tokyo',
        postalCode: '100-0005',
        phoneNumber: '9012345678',
        cardType: 'visa',
        cardNumber: '4111222233334444',
        expiryMonth: '05',
        expiryYear: '2029',
        cardCVN: '789',
      },
    },
  };

  let webSessionFinalized = 0;
  let accountsReleased = 0;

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
      'runtime.setRunAccount': () => ({}),
      'accountPool.resolvePool': () => ({
        pool: 'outlook',
        account: { id: 'acc-1', pool: 'outlook', email: 'taro@outlook.com', status: 'normal' },
      }),
      'accountPool.releaseTaskAccounts': () => {
        accountsReleased += 1;
        return {};
      },
      'controlNodes.initBrowser': () => ({ node: { id: 'bn-ora-1' }, meta: {} }),
      'controlNodes.releaseBrowser': () => {
        webSessionFinalized += 1;
        return { released: true };
      },
    },
    () => {
      const redacted = redactOracleSecrets(
        task,
        `err password=OracleSecretPassword!1 card=4111222233334444 cvn=789 url=${link}`,
      );
      assert.ok(!redacted.includes('OracleSecretPassword!1'));
      assert.ok(!redacted.includes('4111222233334444'));
      assert.ok(!redacted.includes('789'));
      assert.ok(!redacted.includes('SECRET_TOKEN_XYZ'));
      assert.ok(redacted.includes('[敏感资料]'));
      assert.ok(redacted.includes('[Oracle 验证链接]'));

      // Missing departmentName when Japan should fail before calling capabilities
      const missingDept = plugin.executeNode!({
        task: {
          ...task,
          config: {
            ...task.config,
            module: { ...task.config.module, departmentName: '' },
          },
        },
        nodeId: NODE_INITIALIZE,
        handler: HANDLER_INITIALIZE,
      });
      assert.equal(missingDept.status, 'failed');
      assert.match(missingDept.resultMessage ?? '', /部门名称/);

      state.set(RUNTIME_STATE_FAILURE, '');
      const initOut = plugin.executeNode!({ task, nodeId: NODE_INITIALIZE, handler: HANDLER_INITIALIZE });
      assert.equal(initOut.status, 'complete');

      // Simulate fillPayment failing due to unsupported page -> secrets redacted in failure state
      const failPay = plugin.executeNode!({ task, nodeId: NODE_FILL_PAYMENT, handler: HANDLER_FILL_PAYMENT });
      assert.equal(failPay.status, 'failed');

      state.set(RUNTIME_STATE_FAILURE, 'payment error');
      const completeOut = plugin.executeNode!({ task, nodeId: NODE_COMPLETE, handler: HANDLER_COMPLETE });
      assert.equal(completeOut.status, 'complete');
      assert.equal(completeOut.resultCode, 'failure');
      assert.equal(completeOut.resultMessage, 'payment error');
    },
  );

  assert.equal(webSessionFinalized, 1);
  assert.equal(accountsReleased, 1);
  assert.equal(state.get(RUNTIME_STATE_BROWSER_NODE), '');
});

test('executeNode forwards top-level workerId and batchAccount', async () => {
  const { plugin } = loadPluginForTest(oraclePlugin);
  const state = new Map<string, string>([
    [
      'oracle.runtime.account',
      JSON.stringify({ pool: 'outlook', account: { id: 'ora-1', pool: 'outlook', email: 'ora@outlook.com' } }),
    ],
  ]);
  const releasedAccounts: unknown[] = [];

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
      'accountPool.releaseTaskAccounts': (raw) => {
        releasedAccounts.push(raw);
        return {};
      },
    },
    () => {
      const out = plugin.executeNode!({
        task: { id: 'task-oracle-parent', moduleId: TASK_TYPE_ORACLE, config: {} },
        nodeId: NODE_COMPLETE,
        handler: HANDLER_COMPLETE,
        workerId: 'worker-ora-2',
        executionId: 'exec-ora-2',
        parentTaskId: 'task-oracle-parent',
        runGeneration: 2,
        runIndex: 1,
        batchAccount: { pool: 'outlook', id: 'ora-batch-1', email: 'ora@outlook.com' },
      });
      assert.equal(out.status, 'complete');
    },
  );

  assert.equal(releasedAccounts.length, 1);
  assert.equal((releasedAccounts[0] as { taskId?: string }).taskId, 'worker-ora-2');
});

test('task identity helpers require execution, worker, and parent identities', async () => {
  const runtime = await import('../src/runtime.ts');
  const task = {} as Parameters<typeof runtime.taskExecutionId>[0];
  assert.throws(() => runtime.taskExecutionId(task), /missing required task identity: executionId/);
  assert.throws(() => runtime.taskWorkerId(task), /missing required task identity: runWorkerId/);
  assert.throws(() => runtime.parentTaskId(task), /missing required task identity: parentTaskId/);
});

test('complete records last proxy on success before releasing lease and task proxy', async () => {
  const { plugin } = loadPluginForTest(oraclePlugin);
  const state = new Map<string, string>([
    ['oracle.runtime.proxy', JSON.stringify({ enabled: true, scheme: 'http', host: '127.0.0.1', port: 8080 })],
    ['oracle.runtime.failure', ''],
  ]);
  const callOrder: string[] = [];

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
      'runtime.setLastProxy': () => {
        callOrder.push('setLastProxy');
        return {};
      },
      'proxy.releaseLease': () => {
        callOrder.push('releaseLease');
        return {};
      },
      'proxy.releaseTask': () => {
        callOrder.push('releaseTask');
        return {};
      },
    },
    () => {
      const out = plugin.executeNode!({
        task: { id: 'task-ora-root', moduleId: TASK_TYPE_ORACLE, config: {} },
        nodeId: NODE_COMPLETE,
        handler: HANDLER_COMPLETE,
        workerId: 'worker-ora-root',
        executionId: 'task-ora-root',
        parentTaskId: 'task-ora-root',
      });
      assert.equal(out.status, 'complete');
    },
  );
  assert.deepEqual(callOrder, ['setLastProxy', 'releaseLease', 'releaseTask']);
});

test('complete always clears runtime resources and preserves upstream failure with cleanup errors', async () => {
  const { plugin } = loadPluginForTest(oraclePlugin);
  const state = new Map<string, string>([
    ['oracle.runtime.proxy', JSON.stringify({ enabled: true, key: 'k-ora' })],
    ['oracle.failure', 'primary failure'],
  ]);
  await withMockAm(
    {
      'runtime.stateGet': (p) => {
        const key = String((p as { key?: string }).key ?? '');
        return state.has(key) ? { exists: true, value: state.get(key)! } : { exists: false, value: '' };
      },
      'runtime.stateSet': (p) => {
        const { key, value } = p as { key: string; value: string };
        state.set(key, value);
        return {};
      },
      'proxy.releaseLease': () => {
        throw new Error('lease release failed');
      },
      'proxy.releaseTask': () => ({}),
    },
    () => {
      const out = plugin.executeNode!({
        task: { id: 'task-ora-err', moduleId: TASK_TYPE_ORACLE, config: {} },
        nodeId: NODE_COMPLETE,
        handler: HANDLER_COMPLETE,
        workerId: 'worker-ora-err',
        executionId: 'task-ora-err',
        parentTaskId: 'task-ora-err',
      });
      assert.equal(out.status, 'failed');
      assert.match(String(out.resultMessage ?? ''), /primary failure/);
      assert.match(String(out.resultMessage ?? ''), /lease release failed/);
      assert.equal(state.get('oracle.runtime.proxy'), '');
      assert.equal(state.get('oracle.failure'), '');
    },
  );
});

test('open-signup preserves snapshot url and metadata from browser.queryElements', async () => {
  const { plugin } = loadPluginForTest(oraclePlugin);
  const state = new Map<string, string>([
    [RUNTIME_STATE_BROWSER_NODE, JSON.stringify({ id: 'bn-ora-open' })],
  ]);
  let openedUrl = '';
  let nowMs = 1_700_000_000_000;
  let queryReply: Record<string, unknown> = {
    url: 'https://signup.cloud.oracle.com/',
    title: 'Oracle Cloud Free Tier Signup',
    extraMeta: 'preserved',
    elements: [
      { id: 'firstName', visible: true },
      { id: 'lastName', visible: true },
      { id: 'email', visible: true },
    ],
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
      const snap = queryElementSnapshot({ selectors: ['#firstName', '#lastName', '#email'] }, { id: 'bn-ora-open' });
      assert.equal(snap.url, 'https://signup.cloud.oracle.com/');
      assert.equal(snap.title, 'Oracle Cloud Free Tier Signup');
      assert.equal(snap.extraMeta, 'preserved');
      assert.equal(snap.elements.length, 3);

      const okOut = plugin.executeNode!({
        task: { id: 'task-ora-open', moduleId: TASK_TYPE_ORACLE, config: {} },
        nodeId: NODE_OPEN_SIGNUP,
        handler: HANDLER_OPEN_SIGNUP,
        workerId: 'worker-ora-open',
        executionId: 'exec-ora-open',
        parentTaskId: 'task-ora-open',
      });
      assert.equal(okOut.status, 'complete');
      assert.equal(openedUrl, 'https://signup.cloud.oracle.com/');

      queryReply = {
        url: 'https://other.example.com/',
        title: 'Other',
        elements: [
          { id: 'firstName', visible: true },
          { id: 'lastName', visible: true },
          { id: 'email', visible: true },
        ],
      };
      const badOriginOut = plugin.executeNode!({
        task: { id: 'task-ora-open', moduleId: TASK_TYPE_ORACLE, config: {} },
        nodeId: NODE_OPEN_SIGNUP,
        handler: HANDLER_OPEN_SIGNUP,
        workerId: 'worker-ora-open',
        executionId: 'exec-ora-open',
        parentTaskId: 'task-ora-open',
      });
      assert.equal(badOriginOut.status, 'failed');
      assert.match(String(badOriginOut.resultMessage ?? ''), /等待 Oracle 注册表单失败/);
    },
  );
});
