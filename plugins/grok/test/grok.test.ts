import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import type { WorkflowDefinition } from '@am/sdk';
import { withMockAm, type MockHandlers } from '@am/sdk/testing';
import grokPlugin from '../src/index.ts';
import {
  ACCOUNT_FIELD_PASSWORD,
  ACCOUNT_FIELD_PROXY_IDENTITY,
  ACCOUNT_FIELD_PROXY_SOURCE,
  ACCOUNT_FIELD_REGISTRATION_COUNTRY,
  ACCOUNT_FIELD_REGISTRATION_IP,
  ACCOUNT_FIELD_REGISTRATION_IP_SOURCE,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FIELD_REGISTRATION_TIME,
  ACCOUNT_FIELD_SSO,
  ACCOUNT_REGISTRATION_FAILED,
  ACCOUNT_REGISTRATION_NO_MAIL,
  ACCOUNT_REGISTRATION_PENDING,
  ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION,
  ACCOUNT_REGISTRATION_REGISTERED,
  HANDLER_AUTHORIZE_PLATFORM,
  HANDLER_BROWSER_COMPLETE_REGISTRATION,
  HANDLER_BROWSER_INITIALIZE,
  HANDLER_PROTOCOL_COMPLETE,
  HANDLER_PROTOCOL_INITIALIZE,
  HANDLER_PROTOCOL_PERSIST_REGISTRATION,
  HANDLER_TURNSTILE_DIAGNOSTIC_COMPLETE,
  HANDLER_TURNSTILE_DIAGNOSTIC_INITIALIZE,
  HANDLER_TURNSTILE_DIAGNOSTIC_RUN,
  NODE_AUTHORIZE_PLATFORM,
  NODE_BROWSER_COMPLETE,
  NODE_BROWSER_INITIALIZE,
  NODE_PROTOCOL_COMPLETE,
  NODE_PROTOCOL_INITIALIZE,
  NODE_TURNSTILE_DIAGNOSTIC_COMPLETE,
  NODE_TURNSTILE_DIAGNOSTIC_INITIALIZE,
  NODE_TURNSTILE_DIAGNOSTIC_RUN,
  SIGNAL_PENDING_AUTHORIZATION,
  WORKFLOW_GROK_REGISTRATION,
  WORKFLOW_GROK_REGISTRATION_BROWSER,
  WORKFLOW_TURNSTILE_TOKEN_DIAGNOSTIC,
} from '../src/contract.ts';
import { extractGrokCode, grokMailMatches, grokMailSender, waitForGrokEmailCode } from '../src/email.ts';
import { grokExtractTurnstileSiteKey, grokLoadTurnstileSiteKey } from '../src/signup_context.ts';
import { grokAccountPoolRequestForTask } from '../src/nodes/account_request.ts';
import { grokSignupNavigationFailure, grokSignupPageReady, grokSnapshotSSO } from '../src/nodes/browser_flow.ts';
import { authorizeGrokSSO } from '../src/platform_client.ts';

function baseRuntimeHandlers(extra: MockHandlers = {}): MockHandlers {
  const stateMap = new Map<string, string>();
  return {
    'runtime.stateGet': (params) => {
      const key = String((params as { key?: string })?.key ?? '');
      return stateMap.has(key) ? { value: stateMap.get(key)!, exists: true } : { value: '', exists: false };
    },
    'runtime.stateSet': (params) => {
      const p = (params ?? {}) as { key?: string; value?: string };
      stateMap.set(String(p.key ?? ''), String(p.value ?? ''));
      return {};
    },
    'runtime.logEvent': () => ({}),
    'runtime.reportIssue': () => ({}),
    'runtime.setRunAccount': () => ({}),
    'runtime.setRunProxy': () => ({}),
    'runtime.now': () => ({ unixMs: 1_700_000_000_000, offsetMinutes: 480 }),
    'runtime.sleep': () => ({ sleptMs: 0 }),
    'crypto.randomBytes': (params) => {
      const p = (params ?? {}) as { size?: number; encoding?: 'hex' | 'base64' };
      const buf = crypto.randomBytes(p.size ?? 16);
      const encoding = p.encoding ?? 'hex';
      return { data: buf.toString(encoding), encoding, size: buf.length };
    },
    ...extra,
  };
}

test('grok describe exposes 3 workflows, 15 nodes, and 7 accountFields without workflow webSession requirement', () => {
  const desc = grokPlugin.describe();
  assert.equal(desc.taskTypes?.length, 1);
  assert.equal(desc.modules?.length, 1);
  assert.equal(desc.workflows?.length, 3);
  assert.equal(desc.nodes?.length, 15);
  assert.equal(desc.accountFields?.length, 7);

  for (const modWf of desc.modules![0].workflows!) {
    assert.equal((modWf as WorkflowDefinition).runtimeRequirements?.webSession, undefined);
  }
  const protoWf = desc.workflows!.find((w) => w.id === WORKFLOW_GROK_REGISTRATION)!;
  const browserWf = desc.workflows!.find((w) => w.id === WORKFLOW_GROK_REGISTRATION_BROWSER)!;
  const diagWf = desc.workflows!.find((w) => w.id === WORKFLOW_TURNSTILE_TOKEN_DIAGNOSTIC)!;
  assert.equal((protoWf.lifecycle as Record<string, unknown>).initializeNodeId, NODE_PROTOCOL_INITIALIZE);
  assert.equal((protoWf.lifecycle as Record<string, unknown>).finalizeNodeId, NODE_PROTOCOL_COMPLETE);
  assert.equal((browserWf.lifecycle as Record<string, unknown>).initializeNodeId, NODE_BROWSER_INITIALIZE);
  assert.equal((browserWf.lifecycle as Record<string, unknown>).finalizeNodeId, NODE_BROWSER_COMPLETE);
  assert.equal((diagWf.lifecycle as Record<string, unknown>).initializeNodeId, NODE_TURNSTILE_DIAGNOSTIC_INITIALIZE);
  assert.equal((diagWf.lifecycle as Record<string, unknown>).finalizeNodeId, NODE_TURNSTILE_DIAGNOSTIC_COMPLETE);

  const protoJump = (protoWf.transitions as Array<{ from: string; signal?: string; to?: string; skipNodeIds?: string[] }>).find(
    (t) => t.from === NODE_PROTOCOL_INITIALIZE && t.signal === SIGNAL_PENDING_AUTHORIZATION,
  );
  assert.equal(protoJump?.to, NODE_AUTHORIZE_PLATFORM);
  assert.deepEqual(protoJump?.skipNodeIds, ['protocol-complete-registration']);

  const browserJump = (browserWf.transitions as Array<{ from: string; signal?: string; to?: string; skipNodeIds?: string[] }>).find(
    (t) => t.from === NODE_BROWSER_INITIALIZE && t.signal === SIGNAL_PENDING_AUTHORIZATION,
  );
  assert.equal(browserJump?.to, NODE_AUTHORIZE_PLATFORM);
  assert.deepEqual(browserJump?.skipNodeIds, [
    'browser-open-signup',
    'browser-submit-email',
    'browser-verify-email-code',
    'browser-submit-profile',
  ]);
});

test('grok config normalize, validate, and settingConfigValues match strict contract', () => {
  const norm = grokPlugin.normalizeConfig!({
    module: 'grok',
    config: {
      runtime: { workflow: WORKFLOW_GROK_REGISTRATION },
      module: {
        authPlatform: ' CODEX2API ',
        authPlatformUrl: ' https://auth.example.com ',
        authPlatformAdminKey: ' key1 ',
        verificationTimeoutSeconds: '120',
        statusFilterMode: ' EXCLUDE ',
        registrationStatusFilters: [' NO_MAIL ', 'FAILED'],
      },
    },
  }) as Record<string, unknown>;
  assert.equal((norm.module as Record<string, unknown>).authPlatform, 'codex2api');
  assert.equal((norm.module as Record<string, unknown>).authPlatformUrl, 'https://auth.example.com');
  assert.equal((norm.module as Record<string, unknown>).authPlatformAdminKey, 'key1');
  assert.equal((norm.module as Record<string, unknown>).verificationTimeoutSeconds, 120);
  assert.equal((norm.module as Record<string, unknown>).statusFilterMode, 'exclude');
  assert.deepEqual((norm.module as Record<string, unknown>).registrationStatusFilters, [
    ACCOUNT_REGISTRATION_NO_MAIL,
    ACCOUNT_REGISTRATION_FAILED,
  ]);
  grokPlugin.validateConfig!({ module: 'grok', config: norm });

  const defaultModuleNorm = grokPlugin.normalizeConfig!({
    module: 'grok',
    config: { runtime: { workflow: WORKFLOW_GROK_REGISTRATION } },
  }) as Record<string, unknown>;
  assert.equal((defaultModuleNorm.module as Record<string, unknown>).authPlatform, 'codex2api');
  const defCfg = grokPlugin.defaultConfig!({ module: 'grok' }) as Record<string, unknown>;
  assert.deepEqual(
    (defCfg.module as Record<string, unknown>).registrationStatusFilters,
    [ACCOUNT_REGISTRATION_PENDING, ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION],
  );
  assert.throws(() =>
    grokPlugin.validateConfig!({
      module: 'grok',
      config: { module: { verificationTimeoutSeconds: 0 } },
    }),
  );
  assert.throws(() =>
    grokPlugin.validateConfig!({
      module: 'grok',
      config: { module: { verificationTimeoutSeconds: 601 } },
    }),
  );
  assert.throws(() =>
    grokPlugin.validateConfig!({
      module: 'grok',
      config: { module: { verificationTimeoutSeconds: 'abc' } },
    }),
  );

  const diagNorm = grokPlugin.normalizeConfig!({
    module: 'grok',
    config: {
      runtime: { workflow: WORKFLOW_TURNSTILE_TOKEN_DIAGNOSTIC },
      module: { turnstileClickMethod: 'INVALID', turnstileTimeoutSeconds: 5 },
    },
  }) as Record<string, unknown>;
  assert.equal((diagNorm.module as Record<string, unknown>).turnstileClickMethod, 'native');
  assert.equal((diagNorm.module as Record<string, unknown>).turnstileTimeoutSeconds, 60);
  grokPlugin.validateConfig!({ module: 'grok', config: diagNorm });

  assert.throws(() =>
    grokPlugin.validateConfig!({
      module: 'grok',
      config: { module: { authPlatform: 'invalid' } },
    }),
  );
  assert.throws(() =>
    grokPlugin.validateConfig!({
      module: 'grok',
      config: {
        runtime: { workflow: WORKFLOW_TURNSTILE_TOKEN_DIAGNOSTIC },
        module: { turnstileClickMethod: 'native', turnstileTimeoutSeconds: 999 },
      },
    }),
  );

  assert.deepEqual(
    grokPlugin.settingConfigValues!({ module: 'grok', config: norm, key: 'module.statusFilterMode' }),
    { values: ['exclude'], handled: true },
  );
});

test('email matching supports direct xAI sender and iCloud relay aliases', () => {
  assert.equal(grokMailSender('noreply@x.ai'), true);
  assert.equal(grokMailSender('noreply_at_x_ai_abc123@icloud.com'), true);
  assert.equal(grokMailSender('noreply_at_x_ai_@icloud.com'), false);
  assert.equal(grokMailSender('other@example.com'), false);

  const msg = {
    from: 'xAI <noreply_at_x_ai_xyz@icloud.com>',
    subject: 'Grok confirmation code: A1B-2C3',
    timestamp: 1_700_000_010_000,
  };
  assert.equal(grokMailMatches(msg, 1_700_000_000_000), true);
  assert.equal(extractGrokCode(msg), 'A1B2C3');
  assert.equal(grokMailMatches(msg, 1_700_000_020_000), false);
});

test('Grok Sub2API authorization uses the Sub2API SSO endpoint and response envelope', async () => {
  await withMockAm({
    'http.request': (params) => {
      const request = params as { url?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number };
      assert.equal(request.url, 'https://auth.example.com/api/v1/admin/grok/sso-to-oauth');
      assert.equal(request.headers?.['x-api-key'], 'admin-key');
      assert.equal(request.timeoutMs, 180000);
      assert.deepEqual(JSON.parse(request.body ?? '{}'), { sso_tokens: ['sso-token'] });
      return { status: 200, headers: {}, finalUrl: request.url ?? '', bodyBase64: Buffer.from(JSON.stringify({ code: 0, data: { created: [{ email: 'USER@example.com', account: { id: 52 } }], failed: [] } })).toString('base64') };
    },
  }, () => {
    assert.deepEqual(authorizeGrokSSO({ platform: 'sub2api', url: 'https://auth.example.com', adminKey: 'admin-key' }, { sso: ' sso-token ' }), { accountId: 52, email: 'user@example.com' });
  });
});

test('signup context extracts Turnstile sitekey from inline HTML and Next.js chunks', async () => {
  assert.equal(
    grokExtractTurnstileSiteKey('<div data-sitekey="0x4AAAAAABBBBBCCCC"></div>'),
    '0x4AAAAAABBBBBCCCC',
  );
  await withMockAm(
    baseRuntimeHandlers({
      'protocol.request': () => ({
        status: 200,
        headers: {},
        bodyBase64: Buffer.from('const key = "0x4AAAAAACHUNK1234";', 'utf8').toString('base64'),
      }),
    }),
    () => {
      const key = grokLoadTurnstileSiteKey('h1', {
        statusCode: 200,
        url: 'https://accounts.x.ai/sign-up?redirect=grok-com',
        body: '<script src="/_next/static/chunks/app-123.js"></script>',
      });
      assert.equal(key, '0x4AAAAAACHUNK1234');
    },
  );
});

test('account request filters, browser state checks, and sso extraction work accurately', () => {
  const req = grokAccountPoolRequestForTask({
    id: 't1',
    moduleId: 'grok',
    executionId: 'exec_1',
    config: {
      account: { source: 'outlook', accountSelectionMode: 'auto' },
      module: {
        statusFilterMode: 'include',
        registrationStatusFilters: [ACCOUNT_REGISTRATION_PENDING],
      },
    },
  });
  assert.equal(req.leaseScope, 'exec_1');
  assert.equal(req.filterMode, 'include');

  assert.equal(
    grokSignupPageReady({
      url: 'https://accounts.x.ai/sign-up?redirect=grok-com',
      pendingUrl: '',
      readyState: 'interactive',
      lastNavigationError: '',
      lastNavigationErrorUrl: '',
    }),
    true,
  );
  assert.ok(
    grokSignupNavigationFailure({
      url: '',
      pendingUrl: '',
      readyState: '',
      lastNavigationError: 'ERR_CONNECTION_RESET',
      lastNavigationErrorUrl: 'https://accounts.x.ai/sign-up',
    }).includes('ERR_CONNECTION_RESET'),
  );

  assert.equal(
    grokSnapshotSSO(
      {
        cookies: {
          'https://grok.com/': [
            { name: 'sso', value: 'sso_secret_1', domain: '.grok.com', expires: 0 },
          ],
        },
      },
      1_700_000_000,
    ),
    'sso_secret_1',
  );
});

test('protocol_registration workflow runs initialize -> browser complete -> authorize -> persist -> complete', async () => {
  const pluginWrites: Array<Record<string, string>> = [];
  let savedSession = false;
  let finalizeCalled = false;
  let browserReleased = false;
  let proxyReleased = false;
  let exportCalls = 0;

  const handlers = baseRuntimeHandlers({
    'accountPool.resolvePool': () => ({
      pool: 'outlook',
      account: { id: 'acc_g1', pool: 'outlook', email: 'g1@outlook.com', status: 'normal', pluginData: {} },
    }),
    'accountPool.setPluginData': (params) => {
      pluginWrites.push((params as { values: Record<string, string> }).values);
      return {};
    },
    'accountPool.releaseTaskAccounts': () => ({}),
    'proxy.resolveBrowser': () => ({
      enabled: true,
      source: 'resin',
      identity: 'res-us-9',
      ipAddress: '1.2.3.4',
      countryCode: 'US',
    }),
    'proxy.releaseLease': () => {
      proxyReleased = true;
      return {};
    },
    'proxy.releaseTask': () => ({}),
    'controlNodes.initBrowserProtocol': () => ({
      node: { id: 'node_p1' },
      session: { id: 'sess_p1' },
      webSessionKey: 'account/outlook/acc_g1/profile',
      persistenceMode: 'account',
      snapshot: { cookies: {} },
    }),
    'controlNodes.borrowBrowserForProtocol': () => ({ id: 'node_p1' }),
    'controlNodes.releaseBrowser': () => {
      browserReleased = true;
      return { released: true };
    },
    'controlNodes.finalizeProtocol': () => {
      finalizeCalled = true;
      return {};
    },
    'webSession.save': () => {
      savedSession = true;
      return {};
    },
    'webSession.saveWithRemovedSites': () => ({}),
    'browser.openURLNoWait': () => ({}),
    'browser.getState': () => ({
      url: 'https://accounts.x.ai/sign-up?redirect=grok-com',
      readyState: 'complete',
    }),
    'browser.queryElements': (params) => {
      const q = (params as { query: { selector?: string } }).query;
      if (q.selector?.includes('maxlength="1"')) {
        return { elements: [{ selector: 'input[name="code"]' }] };
      }
      return { elements: [] };
    },
    'browser.click': () => ({}),
    'browser.fillFirst': () => ({}),
    'browser.fillCode': () => ({}),
    'browser.fill': () => ({}),
    'browser.solveTurnstile': () => ({ ok: true, solved: true, token: 'tok_ts' }),
    'browser.exportWebSession': () => {
      exportCalls++;
      if (exportCalls <= 1) return { cookies: {} };
      return {
        cookies: {
          'https://grok.com/': [{ name: 'sso', value: 'sso_new_cookie', domain: '.grok.com' }],
        },
      };
    },
    'mail.listMessages': () => [
      {
        id: 'm1',
        from: 'noreply@x.ai',
        subject: 'Grok confirmation code: X9Y-8Z7',
        timestamp: 1_700_000_001_000,
      },
    ],
    'http.request': (params) => {
      const request = params as { url?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number };
      assert.equal(request.url, 'https://auth.example.com/api/admin/accounts/grok/sso/import');
      assert.equal(request.headers?.['X-Admin-Key'], 'admin_1');
      assert.equal(request.timeoutMs, 180000);
      assert.deepEqual(JSON.parse(request.body ?? '{}'), { tokens: 'sso_new_cookie' });
      return { status: 200, headers: {}, finalUrl: request.url ?? '', bodyBase64: Buffer.from(JSON.stringify({ total: 1, imported: 1, failed: 0, items: [{ id: 42, email: 'user@example.com', ok: true }] })).toString('base64') };
    },
  });

  const task = {
    id: 'task_g1',
    moduleId: 'grok',
    executionId: 'task_g1',
    workerId: 'task_g1',
    parentTaskId: 'task_g1',
    config: {
      runtime: { workflow: WORKFLOW_GROK_REGISTRATION },
      account: { source: 'outlook', emailCodeTimeoutSeconds: 30 },
      proxy: { source: 'resin' },
      module: {
        authPlatform: 'codex2api',
        authPlatformUrl: 'https://auth.example.com',
        authPlatformAdminKey: 'admin_1',
        registrationStatusFilters: [ACCOUNT_REGISTRATION_PENDING],
        statusFilterMode: 'include',
        verificationTimeoutSeconds: 30,
      },
    },
  };

  await withMockAm(handlers, () => {
    assert.equal(
      grokPlugin.executeNode!({ task, nodeId: NODE_PROTOCOL_INITIALIZE, handler: HANDLER_PROTOCOL_INITIALIZE }).status,
      'complete',
    );
    assert.equal(
      grokPlugin.executeNode!({ task, nodeId: 'protocol-complete-registration', handler: HANDLER_BROWSER_COMPLETE_REGISTRATION }).status,
      'complete',
    );
    assert.equal(browserReleased, true);

    assert.equal(
      grokPlugin.executeNode!({ task, nodeId: 'authorize-platform', handler: HANDLER_AUTHORIZE_PLATFORM }).status,
      'complete',
    );
    assert.equal(
      grokPlugin.executeNode!({ task, nodeId: 'protocol-persist-registration', handler: HANDLER_PROTOCOL_PERSIST_REGISTRATION }).status,
      'complete',
    );
    const completeOut = grokPlugin.executeNode!({
      task,
      nodeId: NODE_PROTOCOL_COMPLETE,
      handler: HANDLER_PROTOCOL_COMPLETE,
    });
    assert.equal(completeOut.resultCode, 'success');
    assert.equal(finalizeCalled, true);
    assert.equal(savedSession, true);
    assert.equal(proxyReleased, true);

    assert.equal(pluginWrites.length, 1);
    assert.equal(pluginWrites[0][ACCOUNT_FIELD_REGISTRATION_STATUS], ACCOUNT_REGISTRATION_REGISTERED);
    assert.equal(pluginWrites[0][ACCOUNT_FIELD_SSO], 'sso_new_cookie');
    assert.ok(pluginWrites[0][ACCOUNT_FIELD_PASSWORD]?.startsWith('Gk1!'));
    assert.equal(pluginWrites[0][ACCOUNT_FIELD_REGISTRATION_IP], '1.2.3.4');
    assert.equal(pluginWrites[0][ACCOUNT_FIELD_REGISTRATION_COUNTRY], 'US');
    assert.equal(pluginWrites[0][ACCOUNT_FIELD_REGISTRATION_IP_SOURCE], 'resin');
    assert.ok(pluginWrites[0][ACCOUNT_FIELD_REGISTRATION_TIME]);
    assert.equal(pluginWrites[0][ACCOUNT_FIELD_PROXY_SOURCE], 'resin');
    assert.equal(pluginWrites[0][ACCOUNT_FIELD_PROXY_IDENTITY], 'res-us-9');
  });
});

test('turnstile diagnostic workflow parses live sitekey and reports telemetry', async () => {
  const diagSnapshot = {
    identity: { seed: 'diag-seed', deviceId: 'diag-dev', createdAt: 1, generatorVersion: 1, hardware: {} },
    complete: true,
  };
  let openedParams: Record<string, unknown> | null = null;
  const handlers = baseRuntimeHandlers({
    'controlNodes.initBrowserProtocol': () => ({
      node: { id: 'diag_node', runtimeMode: 'local', agentId: 'ag_1' },
      session: { environment: { timezone: 'UTC', locale: 'en-US' } },
      snapshot: diagSnapshot,
    }),
    'protocol.open': (params) => {
      openedParams = params as Record<string, unknown>;
      return { handle: 'h_diag' };
    },
    'protocol.request': () => ({
      status: 200,
      finalUrl: 'https://accounts.x.ai/sign-up?redirect=grok-com',
      headers: {},
      bodyBase64: Buffer.from('<div data-sitekey="0x4AAAAAABBBBBCCCC"></div>', 'utf8').toString('base64'),
    }),
    'protocol.close': () => ({ closed: true }),
    'browser.openURL': () => ({}),
    'browser.getEnvironmentDiagnostics': () => ({
      agentSource: 'local',
      agentTransport: 'stdio',
      browserName: 'Camoufox',
      webdriver: false,
    }),
    'browser.solveTurnstile': () => ({
      ok: true,
      solved: true,
      phase: 'token_ready',
      classification: 'ok',
      acceptance: 'accepted',
      token: '0'.repeat(60),
      tokenLength: 60,
    }),
    'controlNodes.finalizeProtocol': () => ({}),
    'controlNodes.releaseBrowser': () => ({ released: true }),
  });

  const task = {
    id: 'task_diag',
    moduleId: 'grok',
    executionId: 'exec_diag',
    workerId: 'worker_diag',
    parentTaskId: 'task_diag',
    config: {
      runtime: { workflow: WORKFLOW_TURNSTILE_TOKEN_DIAGNOSTIC },
      proxy: { source: 'none' },
      module: { turnstileClickMethod: 'native', turnstileTimeoutSeconds: 60 },
    },
  };

  await withMockAm(handlers, () => {
    assert.equal(
      grokPlugin.executeNode!({
        task,
        nodeId: NODE_TURNSTILE_DIAGNOSTIC_INITIALIZE,
        handler: HANDLER_TURNSTILE_DIAGNOSTIC_INITIALIZE,
      }).status,
      'complete',
    );
    const runOut = grokPlugin.executeNode!({
      task,
      nodeId: NODE_TURNSTILE_DIAGNOSTIC_RUN,
      handler: HANDLER_TURNSTILE_DIAGNOSTIC_RUN,
    });
    assert.equal(runOut.resultCode, 'success');
    assert.ok(runOut.resultMessage?.includes('token长度60'));
    assert.deepEqual((openedParams as Record<string, unknown> | null)?.snapshot, diagSnapshot);
    const doneOut = grokPlugin.executeNode!({
      task,
      nodeId: NODE_TURNSTILE_DIAGNOSTIC_COMPLETE,
      handler: HANDLER_TURNSTILE_DIAGNOSTIC_COMPLETE,
    });
    assert.equal(doneOut.resultCode, 'success');
  });
});

test('task identity helpers require execution, worker, and parent identities', async () => {
  const runtime = await import('../src/runtime.ts');
  const task = { id: 'task' } as Parameters<typeof runtime.taskExecutionId>[0];
  assert.throws(() => runtime.taskExecutionId(task), /missing required task identity: executionId/);
  assert.throws(() => runtime.taskWorkerId(task), /missing required task identity: workerId/);
  assert.throws(() => runtime.parentTaskId(task), /missing required task identity: parentTaskId/);
});

test('pending_authorization resumes directly at authorize-platform and backfills missing registrationTime', async () => {
  const handlers = baseRuntimeHandlers({
    'accountPool.resolvePool': () => ({
      pool: 'outlook',
      account: {
        id: 'acc_pa',
        pool: 'outlook',
        email: 'pa@outlook.com',
        status: 'normal',
        pluginData: {
          grok: {
            [ACCOUNT_FIELD_REGISTRATION_STATUS]: ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION,
            [ACCOUNT_FIELD_SSO]: 'sso_saved_1',
            [ACCOUNT_FIELD_PASSWORD]: 'Gk1!saved',
          },
        },
      },
    }),
    'controlNodes.initBrowserProtocol': () => ({
      node: { id: 'node_pa' },
      session: { id: 'sess_pa' },
      webSessionKey: 'account/outlook/acc_pa/profile',
      persistenceMode: 'account',
      snapshot: { cookies: {} },
    }),
    'controlNodes.initBrowser': () => ({
      node: { id: 'node_b_pa' },
      session: { id: 'sess_b_pa' },
      webSessionKey: 'account/outlook/acc_pa/profile',
      persistenceMode: 'account',
    }),
  });

  const taskProto = {
    id: 't_pa_p',
    moduleId: 'grok',
    executionId: 't_pa_p',
    workerId: 't_pa_p',
    parentTaskId: 't_pa_p',
    config: {
      runtime: { workflow: WORKFLOW_GROK_REGISTRATION },
      account: { source: 'outlook' },
      proxy: { source: 'none' },
      module: {
        authPlatform: 'codex2api',
        authPlatformUrl: 'https://auth.example.com',
        authPlatformAdminKey: 'admin_1',
        statusFilterMode: 'include',
        registrationStatusFilters: [ACCOUNT_REGISTRATION_PENDING, ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION],
        verificationTimeoutSeconds: 180,
      },
    },
  };

  await withMockAm(handlers, () => {
    const out = grokPlugin.executeNode!({
      task: taskProto,
      nodeId: NODE_PROTOCOL_INITIALIZE,
      handler: HANDLER_PROTOCOL_INITIALIZE,
    });
    assert.equal(out.signal, SIGNAL_PENDING_AUTHORIZATION);
    const saved = JSON.parse(am.runtime.stateGet({ key: 'grok.registration' }).value) as Record<string, string>;
    assert.equal(saved.sso, 'sso_saved_1');
    assert.ok(saved.registrationTime);

    const outBrowser = grokPlugin.executeNode!({
      task: { ...taskProto, config: { ...taskProto.config, runtime: { workflow: WORKFLOW_GROK_REGISTRATION_BROWSER } } },
      nodeId: NODE_BROWSER_INITIALIZE,
      handler: HANDLER_BROWSER_INITIALIZE,
    });
    assert.equal(outBrowser.signal, SIGNAL_PENDING_AUTHORIZATION);
  });
});

test('protocolPersistRegistration rejects unauthorized state and protocolComplete preserves pending_authorization credentials', async () => {
  const writes: Array<Record<string, string>> = [];
  await withMockAm(
    baseRuntimeHandlers({
      'accountPool.setPluginData': (params) => {
        writes.push((params as { values: Record<string, string> }).values);
        return {};
      },
      'accountPool.releaseTaskAccounts': () => ({}),
    }),
    () => {
      am.runtime.stateSet({
        key: 'grok.runtime.account',
        value: JSON.stringify({
          pool: 'outlook',
          account: { id: 'acc_u', pool: 'outlook', email: 'u@outlook.com' },
        }),
      });
      am.runtime.stateSet({
        key: 'grok.registration',
        value: JSON.stringify({
          sso: 'sso_unauth',
          password: 'Gk1!pw',
          registrationStatus: ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION,
          registrationTime: '2026-01-01 00:00:00',
        }),
      });
      const persistOut = grokPlugin.executeNode!({
        task: { id: 't_u', moduleId: 'grok', executionId: 't_u', workerId: 't_u', parentTaskId: 't_u' },
        nodeId: 'protocol-persist-registration',
        handler: HANDLER_PROTOCOL_PERSIST_REGISTRATION,
      });
      assert.equal(persistOut.status, 'failed');
      assert.match(String(persistOut.resultMessage ?? ''), /平台授权/);

      am.runtime.stateSet({
        key: 'grok.registration',
        value: JSON.stringify({
          sso: 'sso_unauth',
          password: 'Gk1!pw',
          registrationStatus: ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION,
          registrationTime: '2026-01-01 00:00:00',
          failed: true,
          failureMessage: 'platform down',
        }),
      });
      const completeOut = grokPlugin.executeNode!({
        task: { id: 't_u', moduleId: 'grok', executionId: 't_u', workerId: 't_u', parentTaskId: 't_u' },
        nodeId: NODE_PROTOCOL_COMPLETE,
        handler: HANDLER_PROTOCOL_COMPLETE,
      });
      assert.equal(completeOut.resultCode, 'failure');
      assert.equal(writes.length, 1);
      assert.equal(writes[0][ACCOUNT_FIELD_REGISTRATION_STATUS], ACCOUNT_REGISTRATION_PENDING_AUTHORIZATION);
      assert.equal(writes[0][ACCOUNT_FIELD_SSO], 'sso_unauth');
      assert.equal(writes[0][ACCOUNT_FIELD_PASSWORD], 'Gk1!pw');
    },
  );
});

test('waitForGrokEmailCode retries transient errors and fails fast on permanent errors', async () => {
  let calls = 0;
  let nowMs = 1_700_000_000_000;
  await withMockAm(
    baseRuntimeHandlers({
      'runtime.now': () => ({ unixMs: nowMs, offsetMinutes: 480 }),
      'runtime.sleep': () => {
        nowMs += 1000;
        return { sleptMs: 1000 };
      },
      'mail.listMessages': () => {
        calls++;
        if (calls === 1) throw new Error('temporary imap error');
        return [
          {
            id: 'm1',
            from: 'noreply@x.ai',
            subject: 'Grok confirmation code: ABC-DEF',
            timestamp: 1_700_000_001_000,
          },
        ];
      },
    }),
    () => {
      const code = waitForGrokEmailCode({ pool: 'outlook', id: 'acc_1' }, 1_700_000_000_000, 10);
      assert.equal(code, 'ABCDEF');
      assert.equal(calls, 2);
    },
  );

  let permCalls = 0;
  await withMockAm(
    baseRuntimeHandlers({
      'mail.listMessages': () => {
        permCalls++;
        throw new Error('CAPABILITY_UNAVAILABLE: mail off');
      },
    }),
    () => {
      assert.throws(() => waitForGrokEmailCode({ pool: 'outlook', id: 'acc_1' }, 1_700_000_000_000, 10), /CAPABILITY_UNAVAILABLE/);
      assert.equal(permCalls, 1);
    },
  );
});

test('marks sso and grokPassword account fields as password-masked', () => {
  const fields = grokPlugin.describe().accountFields ?? [];
  const byKey = new Map(fields.map((f) => [f.key, f]));
  assert.equal(byKey.get(ACCOUNT_FIELD_SSO)?.defaultVisible, false);
  assert.equal((byKey.get(ACCOUNT_FIELD_SSO)?.display as { type?: string } | undefined)?.type, 'password');
  assert.equal(byKey.get(ACCOUNT_FIELD_PASSWORD)?.defaultVisible, false);
  assert.equal((byKey.get(ACCOUNT_FIELD_PASSWORD)?.display as { type?: string } | undefined)?.type, 'password');
});
