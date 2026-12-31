import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import type { WorkflowDefinition } from '@am/sdk';
import { withMockAm, type MockHandlers } from '@am/sdk/testing';
import woolZonePlugin from '../src/index.ts';
import {
  ACCOUNT_FIELD_API_KEY,
  ACCOUNT_FIELD_JWT,
  ACCOUNT_FIELD_KEY_ID,
  ACCOUNT_FIELD_KEY_IDEMPOTENCY_KEY,
  ACCOUNT_FIELD_PASSWORD,
  ACCOUNT_FIELD_REGISTRATION_REQUESTED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FIELD_SSO_UID,
  ACCOUNT_FIELD_USERNAME,
  HANDLER_ACTIVATE,
  HANDLER_CLAIM_GRANT,
  HANDLER_COMPLETE,
  HANDLER_CREATE_KEY,
  HANDLER_INITIALIZE,
  HANDLER_PERSIST_ACCOUNT,
  HANDLER_READ_ACTIVATION,
  HANDLER_REGISTER,
  INTERN_REGISTRATION_FAILED,
  INTERN_REGISTRATION_PENDING,
  INTERN_REGISTRATION_PENDING_ACTIVATION,
  INTERN_REGISTRATION_PENDING_LOGIN,
  INTERN_REGISTRATION_REGISTERED,
  MODULE_WOOL_ZONE,
  NODE_ACTIVATE,
  NODE_CLAIM_GRANT,
  NODE_COMPLETE,
  NODE_CREATE_KEY,
  NODE_INITIALIZE,
  NODE_OPEN_LOGIN,
  NODE_OPEN_REGISTER,
  NODE_PERSIST_ACCOUNT,
  NODE_READ_ACTIVATION,
  NODE_REGISTER,
  NODE_RESULT_QUOTA_BLOCKED,
  RUNTIME_STATE_ACCOUNT,
  RUNTIME_STATE_BROWSER_NODE,
  RUNTIME_STATE_PROXY,
  RUNTIME_STATE_REGISTRATION,
  SIGNAL_ALREADY_REGISTERED,
  SIGNAL_PENDING_ACTIVATION,
  SIGNAL_QUOTA_BLOCKED,
  TASK_TYPE_WOOL_ZONE,
  WORKFLOW_INTERN_REGISTRATION,
} from '../src/contract.ts';
import * as openxlab from '../src/openxlab.ts';
import { activationLink, activationMailMatches, usernameFromAccountEmail } from '../src/nodes/setup.ts';
import { loginJWTCandidates } from '../src/nodes/login.ts';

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
    'runtime.setLastProxy': () => ({}),
    'runtime.now': () => ({ unixMs: 1_700_000_000_000, offsetMinutes: 480 }),
    'runtime.sleep': () => ({ sleptMs: 0 }),
    'crypto.randomBytes': (params) => {
      const p = (params ?? {}) as { size?: number; encoding?: 'hex' | 'base64' };
      const buf = crypto.randomBytes(p.size ?? 16);
      const encoding = p.encoding ?? 'hex';
      return { data: buf.toString(encoding), encoding, size: buf.length };
    },
    'crypto.rsaEncrypt': (params) => {
      const p = (params ?? {}) as { publicKeyPem: string; data: string };
      const encrypted = crypto.publicEncrypt(
        { key: p.publicKeyPem, padding: crypto.constants.RSA_PKCS1_PADDING },
        Buffer.from(p.data, 'utf8'),
      );
      return { ciphertext: encrypted.toString('base64'), encoding: 'base64' };
    },
    ...extra,
  };
}

test('wool_zone manifest and describe expose contract, accountFields, and workflow transitions', () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.resolve(import.meta.dirname, '../manifest.json'), 'utf8'),
  ) as {
    id: string;
    name: string;
    audience: string;
    capabilities: string[];
  };
  assert.equal(manifest.id, 'wool_zone');
  assert.equal(manifest.name, '羊毛专区');
  assert.equal(manifest.audience, 'all');
  assert.deepEqual(manifest.capabilities, [
    'accountPool',
    'browser',
    'controlNodes',
    'mail',
    'proxy',
    'webSession',
    'runtime',
  ]);

  const desc = woolZonePlugin.describe();
  assert.equal(desc.metadata?.id, 'wool_zone');
  assert.equal(desc.metadata?.name, '羊毛专区');
  assert.equal(desc.taskTypes?.length, 1);
  assert.equal(desc.taskTypes![0].id, TASK_TYPE_WOOL_ZONE);
  assert.equal(desc.taskTypes![0].label, '羊毛专区');
  assert.equal(desc.taskTypes![0].accountPluginId, TASK_TYPE_WOOL_ZONE);
  assert.equal(desc.taskTypes![0].persistenceNamespace, TASK_TYPE_WOOL_ZONE);

  assert.equal(desc.modules?.length, 1);
  assert.equal(desc.modules![0].id, MODULE_WOOL_ZONE);
  assert.equal(desc.modules![0].name, '羊毛专区');
  assert.equal(desc.modules![0].defaultWorkflow, WORKFLOW_INTERN_REGISTRATION);

  assert.equal(desc.workflows?.length, 1);
  assert.equal(desc.nodes?.length, 13);
  assert.equal(desc.accountFields?.length, 10);

  for (const field of desc.accountFields!) {
    assert.equal(field.pluginId, 'wool_zone');
    assert.equal(field.group, 'Intern');
  }
  for (const node of desc.nodes!) {
    assert.equal(node.taskType, TASK_TYPE_WOOL_ZONE);
    assert.equal(node.group, 'Intern 注册');
    assert.ok(node.id.startsWith('intern-'));
    assert.ok(String(node.handler).startsWith('wool_zone.intern_registration.'));
  }

  const wf = desc.workflows![0];
  assert.equal(wf.id, WORKFLOW_INTERN_REGISTRATION);
  assert.equal(wf.moduleId, MODULE_WOOL_ZONE);
  assert.equal((wf as Record<string, unknown>).module, MODULE_WOOL_ZONE);
  assert.equal((wf as Record<string, unknown>).workflow, WORKFLOW_INTERN_REGISTRATION);
  assert.equal(wf.name, 'intern注册');
  assert.equal(wf.label, 'intern注册');
  assert.equal(wf.executionKind, 'browser');
  const lifecycle = wf.lifecycle as Record<string, unknown>;
  assert.equal(lifecycle.initializeNodeId, NODE_INITIALIZE);
  assert.equal(lifecycle.finalizeNodeId, NODE_COMPLETE);

  const modWf = desc.modules![0].workflows![0] as WorkflowDefinition;
  assert.equal(modWf.id, WORKFLOW_INTERN_REGISTRATION);
  assert.equal(modWf.name, 'intern注册');
  assert.equal(modWf.label, 'intern注册');
  const rr = modWf.runtimeRequirements!;
  assert.equal(rr.accountPool, true);
  assert.equal(rr.browser, true);
  assert.equal(rr.mail, true);
  assert.equal(rr.proxy, true);
  assert.equal(rr.webSession, undefined);

  const transitions = wf.transitions as Array<{ from: string; signal?: string; to?: string; skipNodeIds?: string[] }>;
  const pendingActJump = transitions.find(
    (t) => t.from === NODE_INITIALIZE && t.signal === SIGNAL_PENDING_ACTIVATION,
  );
  assert.equal(pendingActJump?.to, NODE_READ_ACTIVATION);
  assert.deepEqual(pendingActJump?.skipNodeIds, [NODE_OPEN_REGISTER, NODE_REGISTER]);

  const jumpEdge = transitions.find(
    (t) => t.from === NODE_INITIALIZE && t.signal === SIGNAL_ALREADY_REGISTERED,
  );
  assert.equal(jumpEdge?.to, NODE_OPEN_LOGIN);
  assert.deepEqual(jumpEdge?.skipNodeIds, [
    NODE_OPEN_REGISTER,
    NODE_REGISTER,
    NODE_READ_ACTIVATION,
    NODE_ACTIVATE,
  ]);
});

test('wool_zone config defaults, normalize, validate, and settingConfigValues', () => {
  const def = woolZonePlugin.defaultConfig!({ module: MODULE_WOOL_ZONE }) as Record<string, unknown>;
  assert.equal((def.runtime as Record<string, unknown>).workflow, WORKFLOW_INTERN_REGISTRATION);
  assert.equal((def.account as Record<string, unknown>).source, 'outlook');
  assert.equal((def.account as Record<string, unknown>).emailCodeTimeoutSeconds, 90);
  assert.deepEqual(
    (def.module as Record<string, unknown>).internRegistrationStatusFilters,
    [
      INTERN_REGISTRATION_PENDING,
      INTERN_REGISTRATION_PENDING_ACTIVATION,
      INTERN_REGISTRATION_PENDING_LOGIN,
    ],
  );

  const norm = woolZonePlugin.normalizeConfig!({
    module: MODULE_WOOL_ZONE,
    config: {
      module: {
        statusFilterMode: ' EXCLUDE ',
        internRegistrationStatusFilters: [' Pending_Login ', 'REGISTERED'],
      },
    },
  }) as Record<string, unknown>;
  assert.equal((norm.module as Record<string, unknown>).statusFilterMode, 'exclude');
  assert.deepEqual((norm.module as Record<string, unknown>).internRegistrationStatusFilters, [
    INTERN_REGISTRATION_PENDING_LOGIN,
    INTERN_REGISTRATION_REGISTERED,
  ]);
  woolZonePlugin.validateConfig!({ module: MODULE_WOOL_ZONE, config: norm });

  assert.throws(
    () => woolZonePlugin.validateConfig!({ module: MODULE_WOOL_ZONE, config: null }),
    /羊毛专区模块配置缺失/,
  );
  assert.throws(() =>
    woolZonePlugin.validateConfig!({
      module: MODULE_WOOL_ZONE,
      config: { module: { statusFilterMode: 'invalid' } },
    }),
  );
  assert.throws(() =>
    woolZonePlugin.validateConfig!({
      module: MODULE_WOOL_ZONE,
      config: { module: { internRegistrationStatusFilters: ['bogus'] } },
    }),
  );

  const vis = woolZonePlugin.settingConfigValues!({
    module: MODULE_WOOL_ZONE,
    config: norm,
    key: 'module.statusFilterMode',
  });
  assert.deepEqual(vis, { values: ['exclude'], handled: true });
  assert.deepEqual(
    woolZonePlugin.settingConfigValues!({ module: MODULE_WOOL_ZONE, config: norm, key: 'account.source' }),
    { values: [], handled: false },
  );

  assert.throws(
    () =>
      woolZonePlugin.executeNode!({
        task: { id: 't_unknown', moduleId: MODULE_WOOL_ZONE },
        nodeId: 'unknown',
        handler: 'wool_zone.unknown',
      }),
    /wool_zone 节点未注册处理函数/,
  );
});

test('openxlab protocol parsers, activation URL validation, and RSA encryption', async () => {
  assert.equal(openxlab.ssoOrigin('https://sso.openxlab.org.cn/register'), true);
  assert.equal(openxlab.ssoOrigin('https://evil.example.com/register'), false);
  assert.equal(openxlab.discoveryOrigin('https://discovery.intern-ai.org.cn/token-plan/home'), true);
  assert.equal(openxlab.discoveryOrigin('http://discovery.intern-ai.org.cn/'), false);

  const { token, sign } = openxlab.activationTokenSign(
    'https://sso.openxlab.org.cn/active?token=tok_123&sign=sig_456',
  );
  assert.equal(token, 'tok_123');
  assert.equal(sign, 'sig_456');
  assert.throws(() => openxlab.activationTokenSign('https://evil.com/active?token=a&sign=b'));
  assert.throws(() => openxlab.activationTokenSign('https://sso.openxlab.org.cn/active?token=a'));

  await withMockAm(baseRuntimeHandlers(), () => {
    const body = JSON.parse(
      openxlab.registerBody('alice', 'alice@example.com', 'Ab#123456789', 1700000000),
    ) as Record<string, string>;
    assert.equal(body.username, 'alice');
    assert.equal(body.clientId, openxlab.CLIENT_ID);
    assert.ok(body.password.length > 20);
  });

  const quotaEnv = openxlab.decodeEnvelope(
    JSON.stringify({ success: false, msgCode: 'B0000', msg: '请求频繁' }),
  );
  assert.equal(openxlab.envelopeQuotaBlocked(quotaEnv), true);

  assert.deepEqual(
    openxlab.decodeSSOUserInfo(
      200,
      JSON.stringify({ success: true, data: { email: ' u@example.com ', username: 'u' } }),
    ),
    { info: { email: 'u@example.com', username: 'u' }, authenticated: true },
  );
  assert.deepEqual(
    openxlab.decodeSSOUserInfo(200, JSON.stringify({ success: false, msgCode: 'A0202' })),
    { info: { email: '', username: '' }, authenticated: false },
  );
  assert.deepEqual(
    openxlab.decodeDiscoveryUserInfo(200, JSON.stringify({ code: '-10002', msg: 'unauth' })),
    { info: { email: '', username: '' }, authenticated: false },
  );
});

test('activation mail filtering and HTML link extraction', async () => {
  await withMockAm(
    baseRuntimeHandlers({
      'html.parse': (params) => {
        const html = String((params as { html: string }).html);
        if (html.includes('sso.openxlab.org.cn')) {
          return {
            title: '',
            text: '',
            links: [
              {
                text: '激活',
                href: 'https://sso.openxlab.org.cn/gw/uaa-be/api/v1/user/active?token=t1&sign=s1',
              },
            ],
            meta: [],
            forms: [],
          };
        }
        return { title: '', text: '', links: [], meta: [], forms: [] };
      },
    }),
    () => {
      assert.equal(
        activationMailMatches(
          {
            id: 'm1',
            accountId: 'acc1',
            from: 'OpenXLab <noreply@openxlab.org.cn>',
            to: 'Target User <Alice@Example.com>',
            timestamp: 1700000000000,
          },
          { id: 'acc1', email: 'alice@example.com' },
          1700000000500,
        ),
        true,
      );
      assert.equal(
        activationMailMatches(
          {
            id: 'm2',
            accountId: 'acc1',
            from: 'noreply@other.com',
            to: 'alice@example.com',
            timestamp: 1700000001000,
          },
          { id: 'acc1', email: 'alice@example.com' },
          1700000000000,
        ),
        false,
      );
      assert.equal(
        activationLink({
          bodyHtml:
            '<a href="https://sso.openxlab.org.cn/gw/uaa-be/api/v1/user/active?token=t1&amp;sign=s1">Go</a>',
          body: '',
        }),
        'https://sso.openxlab.org.cn/gw/uaa-be/api/v1/user/active?token=t1&sign=s1',
      );
    },
  );

  assert.equal(usernameFromAccountEmail('verylongusername123@outlook.com'), 'verylongus');
});

test('initialize, register quota_blocked, activation, persist, and complete lifecycle', async () => {
  let capturedProxyValidationTargets: string[] = [];
  let capturedProxyAllocationScope = '';
  let capturedFilterPluginId = '';
  const savedPluginData: Array<Record<string, string>> = [];
  let browserReleased = false;
  let accountReleased = false;

  const handlers = baseRuntimeHandlers({
    'accountPool.resolvePool': (params) => {
      const req = (params as { request?: { pluginDataFilters?: Array<{ pluginId?: string }> } }).request;
      capturedFilterPluginId = req?.pluginDataFilters?.[0]?.pluginId ?? '';
      return {
        pool: 'outlook',
        account: {
          id: 'acc_1',
          pool: 'outlook',
          email: 'alice123@outlook.com',
          status: 'normal',
          pluginData: {},
        },
      };
    },
    'proxy.resolveBrowser': (params) => {
      const req = (params as { request: { validationTargets?: string[]; allocationScope?: string } }).request;
      capturedProxyValidationTargets = req.validationTargets ?? [];
      capturedProxyAllocationScope = req.allocationScope ?? '';
      return {
        enabled: true,
        source: 'resin',
        identity: 'proxy-us-1',
        messages: ['proxy ready'],
      };
    },
    'controlNodes.initBrowser': () => ({
      node: { id: 'node_1', name: 'chrome' },
      session: { id: 'sess_1' },
      persistenceMode: 'account',
      webSessionKey: 'account/outlook/acc_1/profile',
    }),
    'browser.getState': () => ({
      url: 'https://sso.openxlab.org.cn/register',
      readyState: 'complete',
    }),
    'browser.pageFetch': (params) => {
      const req = (params as { request: { url: string } }).request;
      if (req.url === openxlab.PATH_CHECK_USERNAME) {
        return { status: 200, headers: {}, text: JSON.stringify({ success: true, data: true }) };
      }
      if (req.url === openxlab.PATH_REGISTER) {
        return {
          status: 200,
          headers: {},
          text: JSON.stringify({ success: false, msgCode: 'B0000', msg: '请求频繁' }),
        };
      }
      throw new Error(`unexpected URL: ${req.url}`);
    },
    'browser.exportWebSession': () => ({ cookies: [] }),
    'webSession.saveWithRemovedSites': () => ({}),
    'proxy.releaseLease': () => ({}),
    'proxy.releaseTask': () => ({}),
    'controlNodes.releaseBrowser': () => {
      browserReleased = true;
      return { released: true };
    },
    'accountPool.releaseTaskAccounts': () => {
      accountReleased = true;
      return {};
    },
    'accountPool.setPluginData': (params) => {
      savedPluginData.push((params as { values: Record<string, string> }).values);
      return {};
    },
  });

  const task = {
    id: 'task_1',
    moduleId: MODULE_WOOL_ZONE,
    executionId: 'task_1',
    workerId: 'task_1',
    parentTaskId: 'task_1',
    config: {
      runtime: { workflow: WORKFLOW_INTERN_REGISTRATION },
      module: {
        statusFilterMode: 'include',
        internRegistrationStatusFilters: [INTERN_REGISTRATION_PENDING],
      },
      account: { source: 'outlook', emailCodeTimeoutSeconds: 30 },
      proxy: { source: 'resin' },
    },
  };

  await withMockAm(handlers, () => {
    const initOut = woolZonePlugin.executeNode!({
      task,
      nodeId: NODE_INITIALIZE,
      handler: HANDLER_INITIALIZE,
    });
    assert.equal(initOut.status, 'complete');
    assert.equal(capturedFilterPluginId, 'wool_zone');
    assert.equal(capturedProxyAllocationScope, 'wool_zone');
    assert.deepEqual(capturedProxyValidationTargets, [
      'https://sso.openxlab.org.cn/login',
      openxlab.TOKEN_PLAN_URL,
      'https://res.wx.qq.com/connect/zh_CN/htmledition/js/wxLogin.js',
    ]);

    const regOut = woolZonePlugin.executeNode!({
      task,
      nodeId: NODE_REGISTER,
      handler: HANDLER_REGISTER,
    });
    assert.equal(regOut.signal, SIGNAL_QUOTA_BLOCKED);
    assert.equal(regOut.resultCode, NODE_RESULT_QUOTA_BLOCKED);
    assert.equal(savedPluginData.length, 0);

    const completeOut = woolZonePlugin.executeNode!({
      task,
      nodeId: NODE_COMPLETE,
      handler: HANDLER_COMPLETE,
    });
    assert.equal(completeOut.resultCode, NODE_RESULT_QUOTA_BLOCKED);
    assert.equal(browserReleased, true);
    assert.equal(accountReleased, true);
  });
});

test('initialize jumps to intern-open-login when account status is pending_login', async () => {
  await withMockAm(
    baseRuntimeHandlers({
      'accountPool.resolvePool': () => ({
        pool: 'outlook',
        account: {
          id: 'acc_2',
          pool: 'outlook',
          email: 'bob@outlook.com',
          status: 'normal',
          pluginData: {
            wool_zone: {
              [ACCOUNT_FIELD_REGISTRATION_STATUS]: INTERN_REGISTRATION_PENDING_LOGIN,
              [ACCOUNT_FIELD_USERNAME]: 'bob',
              [ACCOUNT_FIELD_PASSWORD]: 'Secret#12345',
              [ACCOUNT_FIELD_SSO_UID]: '10086',
            },
          },
        },
      }),
      'proxy.resolveBrowser': () => ({ enabled: false }),
      'controlNodes.initBrowser': () => ({
        node: { id: 'node_2' },
        session: { id: 'sess_2' },
        persistenceMode: 'account',
      }),
    }),
    () => {
      const out = woolZonePlugin.executeNode!({
        task: {
          id: 'task_2',
          moduleId: MODULE_WOOL_ZONE,
          executionId: 'task_2',
          workerId: 'task_2',
          parentTaskId: 'task_2',
          config: {
            module: {
              statusFilterMode: 'include',
              internRegistrationStatusFilters: [INTERN_REGISTRATION_PENDING_LOGIN],
            },
            account: { source: 'outlook' },
            proxy: { source: 'none' },
          },
        },
        nodeId: NODE_INITIALIZE,
        handler: HANDLER_INITIALIZE,
      });
      assert.equal(out.signal, SIGNAL_ALREADY_REGISTERED);
    },
  );
});

test('loginJWTCandidates filters expired and mismatched domain cookies', () => {
  const nowMs = 1_700_000_000_000;
  const candidates = loginJWTCandidates(
    {
      cookies: [
        { name: 'uaa-token', value: 'valid-jwt', domain: '.openxlab.org.cn', path: '/', expires: 1_800_000_000 },
        { name: 'uaa-token', value: 'expired-jwt', domain: '.openxlab.org.cn', path: '/', expires: 1_600_000_000 },
        { name: 'uaa-token', value: 'wrong-host', domain: 'evil.com', path: '/', expires: 0 },
      ],
    },
    nowMs,
  );
  assert.deepEqual(candidates, ['valid-jwt']);
});

test('activate, claim_grant, create_key, and persist_account save wool_zone pluginData accurately', async () => {
  const pluginWrites: Array<{ pluginId: string; values: Record<string, string> }> = [];
  const handlers = baseRuntimeHandlers({
    'accountPool.setPluginData': (params) => {
      const p = params as { pluginId: string; values: Record<string, string> };
      pluginWrites.push({ pluginId: p.pluginId, values: p.values });
      return {};
    },
    'html.parse': () => ({
      title: '',
      text: '',
      links: [
        {
          text: 'Activate',
          href: 'https://sso.openxlab.org.cn/active?token=tok1&sign=sig1',
        },
      ],
      meta: [],
      forms: [],
    }),
    'mail.listMessages': () => [
      {
        id: 'm1',
        accountId: 'acc_3',
        mailbox: 'INBOX',
        from: 'noreply@openxlab.org.cn',
        to: 'carol@outlook.com',
        timestamp: 1_700_000_001_000,
      },
    ],
    'mail.getMessage': () => ({
      found: true,
      message: {
        id: 'm1',
        accountId: 'acc_3',
        mailbox: 'INBOX',
        from: 'noreply@openxlab.org.cn',
        to: 'carol@outlook.com',
        timestamp: 1_700_000_001_000,
        body: 'https://sso.openxlab.org.cn/active?token=tok1&sign=sig1',
        bodyHtml: '',
      },
    }),
    'browser.getState': () => ({
      url: 'https://discovery.intern-ai.org.cn/token-plan/home',
      readyState: 'complete',
    }),
    'browser.pageFetch': (params) => {
      const req = (params as { request: { url: string } }).request;
      if (req.url === openxlab.PATH_FREE_GRANT_STATUS) {
        return { status: 200, headers: {}, text: JSON.stringify({ code: 0, data: { has_received: false } }) };
      }
      if (req.url === openxlab.PATH_FREE_GRANT) {
        return { status: 200, headers: {}, text: JSON.stringify({ code: 0, data: {} }) };
      }
      if (req.url === openxlab.PATH_BALANCE) {
        return { status: 200, headers: {}, text: JSON.stringify({ code: 0, data: { available_credits: '10.0', rpm_limit: 60 } }) };
      }
      if (req.url === openxlab.PATH_KEYS) {
        return { status: 200, headers: {}, text: JSON.stringify({ code: 0, data: { id: 'key_9', key: 'sk-real-key', masked_key: 'sk-****key' } }) };
      }
      return { status: 200, headers: {}, text: '{}' };
    },
  });

  await withMockAm(handlers, () => {
    am.runtime.stateSet({
      key: RUNTIME_STATE_ACCOUNT,
      value: JSON.stringify({
        pool: 'outlook',
        account: { id: 'acc_3', pool: 'outlook', email: 'carol@outlook.com', status: 'normal' },
      }),
    });
    am.runtime.stateSet({
      key: RUNTIME_STATE_PROXY,
      value: JSON.stringify({ enabled: true, source: 'resin', identity: 'res-jp-1' }),
    });
    am.runtime.stateSet({
      key: RUNTIME_STATE_BROWSER_NODE,
      value: JSON.stringify({ id: 'node_3' }),
    });
    am.runtime.stateSet({
      key: RUNTIME_STATE_REGISTRATION,
      value: JSON.stringify({
        accountEmail: 'carol@outlook.com',
        username: 'carol',
        password: 'Pw#123456789',
        ssoUid: 'u_3',
        registrationRequestedAtUnixMilli: 1_700_000_000_000,
        jwt: 'jwt_token_value',
      }),
    });

    const task = {
      id: 'task_3',
      moduleId: MODULE_WOOL_ZONE,
      config: { account: { emailCodeTimeoutSeconds: 30 } },
    };

    woolZonePlugin.executeNode!({ task, nodeId: NODE_READ_ACTIVATION, handler: HANDLER_READ_ACTIVATION });
    handlers['browser.getState'] = () => ({
      url: 'https://sso.openxlab.org.cn/register',
      readyState: 'complete',
    });
    handlers['browser.pageFetch'] = () => ({
      status: 200,
      headers: {},
      text: JSON.stringify({ success: true, data: {} }),
    });
    woolZonePlugin.executeNode!({ task, nodeId: NODE_ACTIVATE, handler: HANDLER_ACTIVATE });
    assert.equal(pluginWrites[0].pluginId, 'wool_zone');
    assert.equal(pluginWrites[0].values[ACCOUNT_FIELD_REGISTRATION_STATUS], INTERN_REGISTRATION_PENDING_LOGIN);

    handlers['browser.getState'] = () => ({
      url: 'https://discovery.intern-ai.org.cn/token-plan/home',
      readyState: 'complete',
    });
    handlers['browser.pageFetch'] = (params) => {
      const req = (params as { request: { url: string } }).request;
      if (req.url === openxlab.PATH_FREE_GRANT_STATUS) {
        return { status: 200, headers: {}, text: JSON.stringify({ code: 0, data: { has_received: false } }) };
      }
      if (req.url === openxlab.PATH_FREE_GRANT) {
        return { status: 200, headers: {}, text: JSON.stringify({ code: 0, data: {} }) };
      }
      if (req.url === openxlab.PATH_BALANCE) {
        return { status: 200, headers: {}, text: JSON.stringify({ code: 0, data: { available_credits: '10.0', rpm_limit: 60 } }) };
      }
      if (req.url === openxlab.PATH_KEYS) {
        return { status: 200, headers: {}, text: JSON.stringify({ code: 0, data: { id: 'key_9', key: 'sk-real-key', masked_key: 'sk-****key' } }) };
      }
      return { status: 200, headers: {}, text: '{}' };
    };

    woolZonePlugin.executeNode!({ task, nodeId: NODE_CLAIM_GRANT, handler: HANDLER_CLAIM_GRANT });
    woolZonePlugin.executeNode!({ task, nodeId: NODE_CREATE_KEY, handler: HANDLER_CREATE_KEY });
    assert.equal(pluginWrites[1].pluginId, 'wool_zone');
    assert.ok(pluginWrites[1].values[ACCOUNT_FIELD_KEY_IDEMPOTENCY_KEY]);
    woolZonePlugin.executeNode!({ task, nodeId: NODE_PERSIST_ACCOUNT, handler: HANDLER_PERSIST_ACCOUNT });

    assert.equal(pluginWrites[2].pluginId, 'wool_zone');
    assert.equal(pluginWrites[2].values[ACCOUNT_FIELD_REGISTRATION_STATUS], INTERN_REGISTRATION_REGISTERED);
    assert.equal(pluginWrites[2].values[ACCOUNT_FIELD_API_KEY], 'sk-real-key');
    assert.equal(pluginWrites[2].values[ACCOUNT_FIELD_KEY_ID], 'key_9');
    assert.equal(pluginWrites[2].values[ACCOUNT_FIELD_KEY_IDEMPOTENCY_KEY], '');
    assert.equal(pluginWrites[2].values[ACCOUNT_FIELD_JWT], 'jwt_token_value');
    assert.equal(pluginWrites[2].values.proxySource, 'resin');
    assert.equal(pluginWrites[2].values.proxyIdentity, 'res-jp-1');
  });

  assert.equal(INTERN_REGISTRATION_FAILED, 'failed');
});

test('task identity helpers require execution, worker, and parent identities', async () => {
  const runtime = await import('../src/runtime.ts');
  const task = { id: 'task' } as Parameters<typeof runtime.taskExecutionId>[0];
  assert.throws(() => runtime.taskExecutionId(task), /missing required task identity: executionId/);
  assert.throws(() => runtime.taskWorkerId(task), /missing required task identity: workerId/);
  assert.throws(() => runtime.parentTaskId(task), /missing required task identity: parentTaskId/);
});

test('register persists pending_activation and initialize resumes at intern-read-activation', async () => {
  const savedWrites: Array<Record<string, string>> = [];
  let openedRegister = false;
  const handlers = baseRuntimeHandlers({
    'accountPool.resolvePool': () => ({
      pool: 'outlook',
      account: {
        id: 'acc_pa',
        pool: 'outlook',
        email: 'pa@outlook.com',
        status: 'normal',
        pluginData: {},
      },
    }),
    'proxy.resolveBrowser': () => ({ enabled: false }),
    'controlNodes.initBrowser': () => ({
      node: { id: 'node_pa' },
      session: { id: 'sess_pa' },
      persistenceMode: 'account',
    }),
    'browser.getState': () => ({
      url: 'https://sso.openxlab.org.cn/register',
      readyState: 'complete',
    }),
    'browser.pageFetch': (params) => {
      const req = (params as { request: { url: string } }).request;
      if (req.url === openxlab.PATH_CHECK_USERNAME) {
        return { status: 200, headers: {}, text: JSON.stringify({ success: true, data: true }) };
      }
      if (req.url === openxlab.PATH_REGISTER) {
        return { status: 200, headers: {}, text: JSON.stringify({ success: true, data: { ssoUid: 'sso_999' } }) };
      }
      throw new Error(`unexpected URL: ${req.url}`);
    },
    'accountPool.setPluginData': (params) => {
      savedWrites.push((params as { values: Record<string, string> }).values);
      return {};
    },
  });

  const task = {
    id: 'task_pa',
    moduleId: MODULE_WOOL_ZONE,
    executionId: 'task_pa',
    workerId: 'task_pa',
    parentTaskId: 'task_pa',
    config: {
      module: {
        statusFilterMode: 'include',
        internRegistrationStatusFilters: [
          INTERN_REGISTRATION_PENDING,
          INTERN_REGISTRATION_PENDING_ACTIVATION,
        ],
      },
      account: { source: 'outlook' },
      proxy: { source: 'none' },
    },
  };

  await withMockAm(handlers, () => {
    woolZonePlugin.executeNode!({ task, nodeId: NODE_INITIALIZE, handler: HANDLER_INITIALIZE });
    woolZonePlugin.executeNode!({ task, nodeId: NODE_REGISTER, handler: HANDLER_REGISTER });
    assert.equal(savedWrites.length, 1);
    assert.equal(savedWrites[0][ACCOUNT_FIELD_REGISTRATION_STATUS], INTERN_REGISTRATION_PENDING_ACTIVATION);
    assert.equal(savedWrites[0][ACCOUNT_FIELD_SSO_UID], 'sso_999');
    assert.ok(Number(savedWrites[0][ACCOUNT_FIELD_REGISTRATION_REQUESTED_AT_UNIX_MILLI]) > 0);
  });

  await withMockAm(
    baseRuntimeHandlers({
      'accountPool.resolvePool': () => ({
        pool: 'outlook',
        account: {
          id: 'acc_pa',
          pool: 'outlook',
          email: 'pa@outlook.com',
          status: 'normal',
          pluginData: { wool_zone: savedWrites[0] },
        },
      }),
      'proxy.resolveBrowser': () => ({ enabled: false }),
      'controlNodes.initBrowser': () => ({
        node: { id: 'node_pa_2' },
        session: { id: 'sess_pa_2' },
        persistenceMode: 'account',
      }),
      'browser.getState': () => ({
        url: openedRegister ? 'https://sso.openxlab.org.cn/register' : 'about:blank',
        readyState: 'complete',
      }),
      'browser.openURLNoWait': () => {
        openedRegister = true;
        return {};
      },
      'browser.pageFetch': () => ({ status: 200, headers: {}, text: JSON.stringify({ success: true, data: {} }) }),
      'accountPool.setPluginData': () => ({}),
    }),
    () => {
      const initOut = woolZonePlugin.executeNode!({ task, nodeId: NODE_INITIALIZE, handler: HANDLER_INITIALIZE });
      assert.equal(initOut.signal, SIGNAL_PENDING_ACTIVATION);
      am.runtime.stateSet({
        key: RUNTIME_STATE_REGISTRATION,
        value: JSON.stringify({
          accountEmail: 'pa@outlook.com',
          username: 'pa',
          password: 'Pw#123456789',
          ssoUid: 'sso_999',
          activationUrl: 'https://sso.openxlab.org.cn/active?token=t1&sign=s1',
        }),
      });
      woolZonePlugin.executeNode!({ task, nodeId: NODE_ACTIVATE, handler: HANDLER_ACTIVATE });
      assert.equal(openedRegister, true);
    },
  );
});

test('readActivation retries transient mail errors and fails fast on permanent errors', async () => {
  let listCalls = 0;
  let nowMs = 1_700_000_000_000;
  await withMockAm(
    baseRuntimeHandlers({
      'runtime.now': () => ({ unixMs: nowMs, offsetMinutes: 480 }),
      'runtime.sleep': () => {
        nowMs += 500;
        return { sleptMs: 500 };
      },
      'mail.listMessages': () => {
        listCalls++;
        if (listCalls === 1) {
          throw new Error('temporary network timeout');
        }
        return [
          {
            id: 'm_ok',
            accountId: 'acc_m',
            mailbox: 'INBOX',
            from: 'noreply@openxlab.org.cn',
            to: 'm@outlook.com',
            timestamp: 1_700_000_001_000,
          },
        ];
      },
      'mail.getMessage': () => ({
        found: true,
        message: {
          id: 'm_ok',
          accountId: 'acc_m',
          mailbox: 'INBOX',
          from: 'noreply@openxlab.org.cn',
          to: 'm@outlook.com',
          timestamp: 1_700_000_001_000,
          body: 'https://sso.openxlab.org.cn/active?token=tok1&sign=sig1',
        },
      }),
    }),
    () => {
      am.runtime.stateSet({
        key: RUNTIME_STATE_ACCOUNT,
        value: JSON.stringify({ pool: 'outlook', account: { id: 'acc_m', pool: 'outlook', email: 'm@outlook.com' } }),
      });
      am.runtime.stateSet({
        key: RUNTIME_STATE_REGISTRATION,
        value: JSON.stringify({
          accountEmail: 'm@outlook.com',
          registrationRequestedAtUnixMilli: 1_700_000_000_000,
        }),
      });
      const out = woolZonePlugin.executeNode!({
        task: { id: 't_m', moduleId: MODULE_WOOL_ZONE, config: { account: { emailCodeTimeoutSeconds: 10 } } },
        nodeId: NODE_READ_ACTIVATION,
        handler: HANDLER_READ_ACTIVATION,
      });
      assert.equal(out.status, 'complete');
      assert.equal(listCalls, 2);
    },
  );

  let permCalls = 0;
  await withMockAm(
    baseRuntimeHandlers({
      'mail.listMessages': () => {
        permCalls++;
        throw new Error('ACCOUNT_MAIL_UNAVAILABLE: mailbox disabled');
      },
    }),
    () => {
      am.runtime.stateSet({
        key: RUNTIME_STATE_ACCOUNT,
        value: JSON.stringify({ pool: 'outlook', account: { id: 'acc_m', pool: 'outlook', email: 'm@outlook.com' } }),
      });
      am.runtime.stateSet({
        key: RUNTIME_STATE_REGISTRATION,
        value: JSON.stringify({
          accountEmail: 'm@outlook.com',
          registrationRequestedAtUnixMilli: 1_700_000_000_000,
        }),
      });
      const out = woolZonePlugin.executeNode!({
        task: { id: 't_m2', moduleId: MODULE_WOOL_ZONE, config: { account: { emailCodeTimeoutSeconds: 10 } } },
        nodeId: NODE_READ_ACTIVATION,
        handler: HANDLER_READ_ACTIVATION,
      });
      assert.equal(out.status, 'failed');
      assert.match(String(out.resultMessage ?? ''), /ACCOUNT_MAIL_UNAVAILABLE/);
      assert.equal(permCalls, 1);
    },
  );
});

test('createKey reuses persisted idempotency key from pluginData', async () => {
  const seenKeys: string[] = [];
  await withMockAm(
    baseRuntimeHandlers({
      'browser.getState': () => ({
        url: 'https://discovery.intern-ai.org.cn/token-plan/home',
        readyState: 'complete',
      }),
      'browser.pageFetch': (params) => {
        const req = (params as { request: { headers?: Record<string, string> } }).request;
        seenKeys.push(req.headers?.['Idempotency-Key'] ?? '');
        return {
          status: 200,
          headers: {},
          text: JSON.stringify({ code: 0, data: { id: 'key_r', key: 'sk-reused', masked_key: 'sk-***' } }),
        };
      },
      'accountPool.setPluginData': () => ({}),
    }),
    () => {
      am.runtime.stateSet({
        key: RUNTIME_STATE_ACCOUNT,
        value: JSON.stringify({ pool: 'outlook', account: { id: 'acc_k', pool: 'outlook', email: 'k@outlook.com' } }),
      });
      am.runtime.stateSet({
        key: RUNTIME_STATE_BROWSER_NODE,
        value: JSON.stringify({ id: 'node_k' }),
      });
      am.runtime.stateSet({
        key: RUNTIME_STATE_REGISTRATION,
        value: JSON.stringify({
          accountEmail: 'k@outlook.com',
          jwt: 'jwt_k',
          createKeyIdempotencyKey: 'fixed-idem-key-123',
        }),
      });
      const out = woolZonePlugin.executeNode!({
        task: { id: 't_k', moduleId: MODULE_WOOL_ZONE },
        nodeId: NODE_CREATE_KEY,
        handler: HANDLER_CREATE_KEY,
      });
      assert.equal(out.status, 'complete');
      assert.deepEqual(seenKeys, ['fixed-idem-key-123']);
    },
  );
});

test('marks internApiKey account field hidden by default with password display', () => {
  const fields = woolZonePlugin.describe().accountFields ?? [];
  const apiKeyField = fields.find((f) => f.key === 'internApiKey');
  assert.ok(apiKeyField);
  assert.equal(apiKeyField.pluginId, 'wool_zone');
  assert.equal(apiKeyField.group, 'Intern');
  assert.equal(apiKeyField.defaultVisible, false);
  assert.equal((apiKeyField.display as { type?: string } | undefined)?.type, 'password');
});

test('initialize always passes validationTargets for none, omitted, and explicit proxy modes', async () => {
  const expectedTargets = [
    'https://sso.openxlab.org.cn/login',
    openxlab.TOKEN_PLAN_URL,
    'https://res.wx.qq.com/connect/zh_CN/htmledition/js/wxLogin.js',
  ];

  const cases: Array<{
    name: string;
    proxyConfig?: Record<string, unknown>;
    resolveResult: Record<string, unknown>;
    expectEnabled: boolean;
    expectError?: RegExp;
    resolveError?: Error;
    expectReported?: string;
  }> = [
    {
      name: 'source=none with host default proxy',
      proxyConfig: { source: 'none' },
      resolveResult: { enabled: true, source: 'resin', identity: '1.2.3.4', adminDefault: true, messages: ['default ready'] },
      expectEnabled: true,
    },
    {
      name: 'source=none with direct return',
      proxyConfig: { source: 'none' },
      resolveResult: { enabled: false },
      expectEnabled: false,
    },
    {
      name: 'omitted proxy with host default proxy',
      proxyConfig: undefined,
      resolveResult: { enabled: true, source: 'resin', identity: '5.6.7.8', adminDefault: true, messages: ['default ready'] },
      expectEnabled: true,
    },
    {
      name: 'omitted proxy with direct return',
      proxyConfig: undefined,
      resolveResult: { enabled: false },
      expectEnabled: false,
    },
    {
      name: 'explicit proxy missing binding fails',
      proxyConfig: { source: 'resin' },
      resolveResult: { enabled: false },
      expectEnabled: false,
      expectError: /Intern 未获取到配置的代理/,
    },
    {
      name: 'resolveBrowser error reports issue and propagates',
      proxyConfig: { source: 'none' },
      resolveResult: { enabled: false },
      expectEnabled: false,
      resolveError: new Error('synthetic proxy resolve error'),
      expectError: /synthetic proxy resolve error/,
      expectReported: 'synthetic proxy resolve error',
    },
  ];

  for (const tc of cases) {
    let resolveCalls = 0;
    let capturedTargets: string[] = [];
    let setRunProxyCalls = 0;
    let storedProxyRaw = '';
    let initBrowserProxy: Record<string, unknown> | undefined;
    const reportedMessages: string[] = [];

    const stateMap = new Map<string, string>();
    const handlers = baseRuntimeHandlers({
      'runtime.stateGet': (params) => {
        const key = String((params as { key?: string })?.key ?? '');
        return stateMap.has(key) ? { value: stateMap.get(key)!, exists: true } : { value: '', exists: false };
      },
      'runtime.stateSet': (params) => {
        const p = (params ?? {}) as { key?: string; value?: string };
        stateMap.set(String(p.key ?? ''), String(p.value ?? ''));
        if (p.key === RUNTIME_STATE_PROXY) {
          storedProxyRaw = String(p.value ?? '');
        }
        return {};
      },
      'runtime.reportIssue': (params) => {
        reportedMessages.push(String((params as { message?: string })?.message ?? ''));
        return {};
      },
      'runtime.setRunProxy': () => {
        setRunProxyCalls++;
        return {};
      },
      'accountPool.resolvePool': () => ({
        pool: 'outlook',
        account: {
          id: 'acc_t',
          pool: 'outlook',
          email: 't@outlook.com',
          status: 'normal',
          pluginData: {},
        },
      }),
      'proxy.resolveBrowser': (params) => {
        resolveCalls++;
        const req = (params as { request: { validationTargets?: string[] } }).request;
        capturedTargets = req.validationTargets ?? [];
        if (tc.resolveError) {
          throw tc.resolveError;
        }
        return tc.resolveResult;
      },
      'controlNodes.initBrowser': (params) => {
        initBrowserProxy = (params as { request?: { proxy?: Record<string, unknown> } }).request?.proxy;
        return {
          node: { id: 'node_t' },
          session: { id: 'sess_t' },
          persistenceMode: 'account',
        };
      },
    });

    const config: Record<string, unknown> = {
      module: {
        statusFilterMode: 'include',
        internRegistrationStatusFilters: [INTERN_REGISTRATION_PENDING],
      },
      account: { source: 'outlook' },
    };
    if (tc.proxyConfig !== undefined) {
      config.proxy = tc.proxyConfig;
    }

    await withMockAm(handlers, () => {
      const out = woolZonePlugin.executeNode!({
        task: {
          id: 'task_t',
          moduleId: MODULE_WOOL_ZONE,
          executionId: 'task_t',
          workerId: 'task_t',
          parentTaskId: 'task_t',
          config,
        },
        nodeId: NODE_INITIALIZE,
        handler: HANDLER_INITIALIZE,
      });

      assert.equal(resolveCalls, 1, `${tc.name}: resolveBrowser call count`);
      assert.deepEqual(capturedTargets, expectedTargets, `${tc.name}: validationTargets`);

      if (tc.expectError) {
        assert.equal(out.status, 'failed', `${tc.name}: expected failed status`);
        assert.match(String(out.resultMessage ?? ''), tc.expectError, `${tc.name}: error message`);
        if (tc.expectReported) {
          assert.ok(reportedMessages.some((m) => m.includes(tc.expectReported!)), `${tc.name}: reportIssue`);
        }
        assert.equal(setRunProxyCalls, 0, `${tc.name}: setRunProxy should not run on failure`);
        assert.equal(storedProxyRaw, '', `${tc.name}: proxy state should not be stored on failure`);
        return;
      }

      assert.equal(out.status, 'complete', `${tc.name}: expected complete status`);
      if (tc.expectEnabled) {
        assert.equal(setRunProxyCalls, 1, `${tc.name}: setRunProxy call count`);
        assert.equal(Boolean(initBrowserProxy?.enabled), true, `${tc.name}: initBrowser proxy enabled`);
        assert.equal(JSON.parse(storedProxyRaw).identity, tc.resolveResult.identity, `${tc.name}: stored proxy`);
      } else {
        assert.equal(setRunProxyCalls, 0, `${tc.name}: direct must not call setRunProxy`);
        assert.deepEqual(initBrowserProxy, {}, `${tc.name}: direct passes empty proxy`);
        assert.equal(storedProxyRaw, '', `${tc.name}: direct must not store valid proxy`);
      }
    });
  }
});

test('persistAccount excludes proxy fields for adminDefault and records them for explicit proxy', async () => {
  for (const tc of [
    {
      name: 'adminDefault preserves personal preference',
      proxy: { enabled: true, source: 'resin', identity: 'admin-default-ip', adminDefault: true },
      expectProxyFields: false,
    },
    {
      name: 'explicit proxy records source and identity',
      proxy: { enabled: true, source: 'resin', identity: 'own-resin-ip', adminDefault: false },
      expectProxyFields: true,
    },
  ]) {
    const writes: Array<Record<string, string>> = [];
    await withMockAm(
      baseRuntimeHandlers({
        'accountPool.setPluginData': (params) => {
          writes.push((params as { values: Record<string, string> }).values);
          return {};
        },
      }),
      () => {
        am.runtime.stateSet({
          key: RUNTIME_STATE_ACCOUNT,
          value: JSON.stringify({
            pool: 'outlook',
            account: { id: 'acc_p', pool: 'outlook', email: 'p@outlook.com', status: 'normal' },
          }),
        });
        am.runtime.stateSet({
          key: RUNTIME_STATE_PROXY,
          value: JSON.stringify(tc.proxy),
        });
        am.runtime.stateSet({
          key: RUNTIME_STATE_REGISTRATION,
          value: JSON.stringify({
            accountEmail: 'p@outlook.com',
            username: 'puser',
            password: 'Pw#123456789',
            ssoUid: 'u_p',
            jwt: 'jwt_p',
            apiKey: 'sk-p',
            keyId: 'k_p',
          }),
        });
        const out = woolZonePlugin.executeNode!({
          task: { id: 't_p', moduleId: MODULE_WOOL_ZONE },
          nodeId: NODE_PERSIST_ACCOUNT,
          handler: HANDLER_PERSIST_ACCOUNT,
        });
        assert.equal(out.status, 'complete', tc.name);
        assert.equal(writes.length, 1, tc.name);
        assert.equal(writes[0][ACCOUNT_FIELD_REGISTRATION_STATUS], INTERN_REGISTRATION_REGISTERED, tc.name);
        assert.equal(writes[0][ACCOUNT_FIELD_API_KEY], 'sk-p', tc.name);
        if (tc.expectProxyFields) {
          assert.equal(writes[0].proxySource, 'resin', tc.name);
          assert.equal(writes[0].proxyIdentity, 'own-resin-ip', tc.name);
        } else {
          assert.equal('proxySource' in writes[0], false, tc.name);
          assert.equal('proxyIdentity' in writes[0], false, tc.name);
        }
      },
    );
  }
});
