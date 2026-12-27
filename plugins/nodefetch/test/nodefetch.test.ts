import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { withMockAm } from '@am/sdk/testing';
import type { TaskConfig } from '@am/compat';
import {
  ACCOUNT_FIELD_NEXBROWSER_ACTIVITY_CLAIMED,
  ACCOUNT_FIELD_NEXBROWSER_REGISTRATION_STATUS,
  ACCOUNT_FIELD_NEXBROWSER_QUOTA_TOTAL,
  ACCOUNT_FIELD_NEXBROWSER_QUOTA_USED,
  ACCOUNT_FIELD_PROXYSCRAPE_REGISTRATION_STATUS,
  EXECUTION_RANGE_CLAIM_ONLY,
  EXECUTION_RANGE_EXTRACT_ONLY,
  EXECUTION_RANGE_REGISTER_AND_CLAIM,
  EXECUTION_RANGE_REGISTER_ONLY,
  HANDLER_NEX_EXTRACT_PROXIES,
  HANDLER_NEX_PREPARE_SESSION,
  HANDLER_NEX_PUBLISH_RESULT,
  HANDLER_NEX_SYNC_ENTITLEMENT,
  MODULE_NODE_FETCH,
  MODULE_SETTING_API_BASE_URL,
  MODULE_SETTING_APP_VERSION,
  MODULE_SETTING_CAPTCHA_USE_REQUEST_PROXY,
  MODULE_SETTING_COUNTRY_CODE,
  MODULE_SETTING_NUM_PER_ACCOUNT,
  MODULE_SETTING_ORDER_POLL_SECONDS,
  MODULE_SETTING_ORDER_TIMEOUT_SECONDS,
  MODULE_SETTING_PROXYSCRAPE_REGISTRATION_STATUS_FILTERS,
  MODULE_SETTING_RESIN_PLATFORM_TOKEN,
  MODULE_SETTING_RESIN_PLATFORM_URL,
  MODULE_SETTING_STATUS_FILTER_MODE,
  NEXBROWSER_ACTIVITY_CLAIMED,
  NEXBROWSER_REGISTRATION_PENDING,
  NEXBROWSER_REGISTRATION_REGISTERED,
  NEXBROWSER_REGISTRATION_RISK,
  PERSISTENT_DATA_KEY_NEXBROWSER,
  RUNTIME_STATE_SHORT_IP,
  SIGNAL_CLAIM_COMPLETE,
  SIGNAL_REGISTRATION_COMPLETE,
  SIGNAL_REGISTRATION_NOT_REQUIRED,
  WORKFLOW_PROXYSCRAPE_REGISTRATION,
  WORKFLOW_SHORT_IP,
  extractProxyScrapeVerificationCodeFromText,
  initializeAccountRoute,
  needsRegistrationCaptchaResources,
  nexAccountFromPool,
  nexAccountPluginDataFilters,
  nodeFetchPlugin,
  proxyScrapeAccountIDFromUserData,
  proxyScrapeCredentialsFromOverview,
  proxyScrapePasswordForAccount,
  proxyScrapeProxyLines,
  registrationCaptchaProxy,
  resinSubscriptionContent,
  socks5URL,
  validateShortIPConfig,
} from '../src/index.ts';

describe('node_fetch manifest, describe & config', () => {
  it('exposes manifest with audience=all and js runtime', () => {
    const manifestPath = path.resolve(import.meta.dirname, '../manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      id: string;
      runtime: string;
      entry: string;
      audience: string;
      description: string;
      capabilities: string[];
    };
    assert.equal(manifest.id, 'node_fetch');
    assert.equal(manifest.runtime, 'js');
    assert.equal(manifest.entry, 'plugin.js');
    assert.equal(manifest.audience, 'all');
    assert.ok(!manifest.description.includes('管理员专属'));
    assert.ok(manifest.capabilities.includes('nexbrowser'));
    assert.ok(manifest.capabilities.includes('persistentData'));
    assert.ok(manifest.capabilities.includes('crypto'));
  });

  it('describes 1 module, 2 workflows, 20 nodes, and 16 account fields across two groups', () => {
    const desc = nodeFetchPlugin.describe();
    assert.equal(desc.modules?.length, 1);
    assert.equal(desc.modules?.[0].id, MODULE_NODE_FETCH);
    assert.equal(desc.workflows?.length, 2);
    assert.deepEqual(
      desc.workflows?.map((w) => w.id),
      [WORKFLOW_PROXYSCRAPE_REGISTRATION, WORKFLOW_SHORT_IP],
    );
    assert.equal(desc.nodes?.length, 20);
    assert.equal(desc.accountFields?.length, 16);

    const regField = desc.accountFields?.find(
      (f) => f.key === ACCOUNT_FIELD_NEXBROWSER_REGISTRATION_STATUS,
    );
    assert.equal(regField?.group, 'NexBrowser');
    assert.equal(regField?.qualifiedLabel, 'NexBrowser注册状态');
    assert.equal(regField?.valueLabels?.[NEXBROWSER_REGISTRATION_RISK], '风控');

    const psField = desc.accountFields?.find(
      (f) => f.key === ACCOUNT_FIELD_PROXYSCRAPE_REGISTRATION_STATUS,
    );
    assert.equal(psField?.group, '获取节点');
    assert.deepEqual(psField?.valueOrder, ['pending', 'pending_verification', 'registered']);
  });

  it('normalizes configs, validates status filters, and computes range-based runtimeRequirements', () => {
    const normPS = nodeFetchPlugin.normalizeConfig!({
      moduleId: MODULE_NODE_FETCH,
      config: {
        runtime: { workflow: WORKFLOW_PROXYSCRAPE_REGISTRATION, executionRange: 'full' },
        module: {
          [MODULE_SETTING_RESIN_PLATFORM_URL]: ' http://127.0.0.1:8080/ ',
          [MODULE_SETTING_RESIN_PLATFORM_TOKEN]: ' secret-tok ',
        },
      },
    }) as { config: TaskConfig };
    assert.equal(normPS.config.module[MODULE_SETTING_RESIN_PLATFORM_URL], 'http://127.0.0.1:8080');
    assert.equal(normPS.config.module[MODULE_SETTING_RESIN_PLATFORM_TOKEN], 'secret-tok');

    assert.throws(
      () =>
        nodeFetchPlugin.validateConfig!({
          moduleId: MODULE_NODE_FETCH,
          config: {
            runtime: { workflow: WORKFLOW_PROXYSCRAPE_REGISTRATION, executionRange: 'full' },
            module: { [MODULE_SETTING_PROXYSCRAPE_REGISTRATION_STATUS_FILTERS]: ['failed'] },
          },
        }),
      /unsupported ProxyScrape registration status filter/,
    );

    const shortReqFull = nodeFetchPlugin.runtimeRequirements!({
      moduleId: MODULE_NODE_FETCH,
      config: {
        runtime: { workflow: WORKFLOW_SHORT_IP, executionRange: 'full' },
        module: {},
      },
    }) as { requirements: Record<string, unknown> };
    assert.deepEqual(shortReqFull.requirements, {
      accountPool: true,
      proxy: true,
      browser: true,
      recaptchaSolver: true,
    });

    const shortReqExtract = nodeFetchPlugin.runtimeRequirements!({
      moduleId: MODULE_NODE_FETCH,
      config: {
        runtime: { workflow: WORKFLOW_SHORT_IP, executionRange: EXECUTION_RANGE_EXTRACT_ONLY },
        module: {},
      },
    }) as { requirements: Record<string, unknown> };
    assert.deepEqual(shortReqExtract.requirements, { accountPool: true, proxy: true });
  });
});

it('task identity helpers require execution, worker, and parent identities', async () => {
  const runtime = await import('../src/runtime.ts');
  const request = {} as Parameters<typeof runtime.taskExecutionID>[0];
  assert.throws(() => runtime.taskExecutionID(request), /missing required task identity: executionId/);
  assert.throws(() => runtime.taskWorkerID(request), /missing required task identity: workerId/);
  assert.throws(() => runtime.parentTaskID(request), /missing required task identity: parentTaskId/);
});

describe('proxyscrape pure parsers, credential formatting & resin content', () => {
  it('generates CSPRNG password and extracts accountId/credentials/proxies', async () => {
    let seq = 0;
    await withMockAm(
      {
        'crypto.randomBytes': () => {
          seq += 1;
          return { data: seq === 1 ? '0123456789abcdef0123456789abcdef' : 'fedcba9876543210fedcba9876543210', encoding: 'hex', size: 16 };
        },
      },
      () => {
        const pw1 = proxyScrapePasswordForAccount({ pool: 'outlook', id: '1', email: 'A@b.com' });
        const pw2 = proxyScrapePasswordForAccount({ pool: 'outlook', id: '1', email: 'a@b.com' });
        assert.notEqual(pw1, pw2);
        assert.match(pw1, /^Ps[0-9a-f]{20}!9$/);
        assert.match(pw2, /^Ps[0-9a-f]{20}!9$/);
        assert.throws(() => proxyScrapePasswordForAccount({}), /注册账号身份为空/);
      },
    );

    const code = extractProxyScrapeVerificationCodeFromText(
      '<p>Hello,</p><div>Your Verification Code: <b>AB12CD34</b> &amp; thanks</div>',
    );
    assert.equal(code, 'AB12CD34');

    assert.equal(
      proxyScrapeAccountIDFromUserData({ associatedSubaccounts: [{ accountId: 'sub-99' }] }),
      'sub-99',
    );

    assert.deepEqual(
      proxyScrapeCredentialsFromOverview({
        data: {
          services: {
            datacenter_shared: { proxy_username: 'u1', proxy_password: 'p1' },
          },
        },
      }),
      { username: 'u1', password: 'p1' },
    );

    const lines = proxyScrapeProxyLines('u1', 'p1', '1.2.3.4:80\n1.2.3.4:80\ninvalid\n5.6.7.8:8080\n');
    assert.deepEqual(lines, ['u1:p1@1.2.3.4:80', 'u1:p1@5.6.7.8:8080']);
    assert.equal(
      resinSubscriptionContent(lines),
      'http://u1:p1@1.2.3.4:80\nhttp://u1:p1@5.6.7.8:8080',
    );
  });
});

describe('nexbrowser routing, validation, filters & runtime nodes', () => {
  it('routes all executionRange combinations cleanly', () => {
    const reg = { ref: { pool: 'outlook', id: '1' }, registrationStatus: NEXBROWSER_REGISTRATION_REGISTERED, token: 'tok' };
    const claimed = { ...reg, activityClaimed: true };

    assert.equal(
      initializeAccountRoute(EXECUTION_RANGE_REGISTER_ONLY, reg),
      SIGNAL_REGISTRATION_NOT_REQUIRED,
    );
    assert.throws(
      () =>
        initializeAccountRoute(EXECUTION_RANGE_CLAIM_ONLY, {
          ref: { pool: 'outlook', id: '1' },
          registrationStatus: NEXBROWSER_REGISTRATION_PENDING,
        }),
      /仅领取需要已注册/,
    );
    assert.throws(() => initializeAccountRoute(EXECUTION_RANGE_EXTRACT_ONLY, reg), /活动未领取/);
    assert.equal(initializeAccountRoute(EXECUTION_RANGE_EXTRACT_ONLY, claimed), 'account_ready');
    assert.throws(
      () => initializeAccountRoute(EXECUTION_RANGE_REGISTER_AND_CLAIM, claimed),
      /活动已领取/,
    );

    assert.equal(
      needsRegistrationCaptchaResources(EXECUTION_RANGE_REGISTER_ONLY, {
        ref: { pool: 'outlook', id: '1' },
        registrationStatus: NEXBROWSER_REGISTRATION_PENDING,
      }),
      true,
    );
    assert.equal(needsRegistrationCaptchaResources(EXECUTION_RANGE_CLAIM_ONLY, reg), false);
  });

  it('validates short_ip config, filters, captcha proxy & persistentData merge', () => {
    validateShortIPConfig({
      task: {
        id: 't1',
        moduleId: MODULE_NODE_FETCH,
        config: {
          runtime: { workflow: WORKFLOW_SHORT_IP, executionRange: 'full' },
          module: {
            [MODULE_SETTING_API_BASE_URL]: 'https://api.nexbrowser.com',
            [MODULE_SETTING_APP_VERSION]: '2.0.7',
            [MODULE_SETTING_COUNTRY_CODE]: 'US',
            [MODULE_SETTING_NUM_PER_ACCOUNT]: 10,
            [MODULE_SETTING_ORDER_TIMEOUT_SECONDS]: 120,
            [MODULE_SETTING_ORDER_POLL_SECONDS]: 3,
          },
        },
      },
      nodeId: 'initialize',
      handler: 'nexbrowser.short_ip.initialize',
      input: {},
      stepOutputs: {},
    });

    assert.throws(
      () =>
        validateShortIPConfig({
          task: {
            id: 't1',
            moduleId: MODULE_NODE_FETCH,
            config: {
              runtime: { workflow: WORKFLOW_SHORT_IP, executionRange: 'full' },
              module: {
                [MODULE_SETTING_API_BASE_URL]: 'https://api.nexbrowser.com',
                [MODULE_SETTING_APP_VERSION]: '2.0.7',
                [MODULE_SETTING_COUNTRY_CODE]: 'us',
              },
            },
          },
          nodeId: 'initialize',
          handler: 'nexbrowser.short_ip.initialize',
          input: {},
          stepOutputs: {},
        }),
      /国家码必须是大写英文字母/,
    );

    const parsedAccount = nexAccountFromPool({
      id: 'a1',
      pool: 'outlook',
      email: 'n1@outlook.com',
      status: 'normal',
      pluginData: {
        node_fetch: {
          [ACCOUNT_FIELD_NEXBROWSER_REGISTRATION_STATUS]: 'registered',
          [ACCOUNT_FIELD_NEXBROWSER_ACTIVITY_CLAIMED]: 'true',
          [ACCOUNT_FIELD_NEXBROWSER_QUOTA_TOTAL]: '5',
          [ACCOUNT_FIELD_NEXBROWSER_QUOTA_USED]: '2',
        },
      },
    });
    assert.equal(parsedAccount.activityClaimed, true);
    assert.equal(parsedAccount.quotaTotal, 5);
    assert.equal(parsedAccount.quotaUsed, 2);

    const filters = nexAccountPluginDataFilters({
      task: {
        id: 't1',
        moduleId: MODULE_NODE_FETCH,
        config: {
          runtime: { workflow: WORKFLOW_SHORT_IP, executionRange: 'full' },
          account: { source: 'outlook', accountSelectionMode: 'auto' },
          module: {
            nexbrowserRegistrationStatusFilters: ['pending', 'registered'],
            nexbrowserActivityClaimedFilters: ['false'],
          },
        },
      },
      nodeId: 'initialize',
      handler: 'nexbrowser.short_ip.initialize',
      input: {},
      stepOutputs: {},
    });
    assert.equal(filters.length, 2);

    assert.equal(
      registrationCaptchaProxy({}, { enabled: true, ipAddress: '198.51.100.10' }).enabled,
      false,
    );
    assert.equal(
      registrationCaptchaProxy(
        { [MODULE_SETTING_CAPTCHA_USE_REQUEST_PROXY]: true },
        { enabled: true, ipAddress: '198.51.100.10' },
      ).ipAddress,
      '198.51.100.10',
    );

    assert.equal(
      socks5URL({ host: 'new.test', port: 1081, username: 'u2', password: 'p2', protocol: 'socks5' }),
      'socks5://u2:p2@new.test:1081',
    );
  });

  it('delegates prepareSession, syncEntitlement, extractProxies & publishResult through am.nexbrowser and persistentData', async () => {
    const stateMap = new Map<string, string>([
      [
        RUNTIME_STATE_SHORT_IP,
        JSON.stringify({
          account: { ref: { pool: 'outlook', id: 'a1' }, email: 'u1@outlook.com' },
          countryCode: 'US',
          clientConfig: { apiBaseUrl: 'https://api.nexbrowser.com', appVersion: '2.0.7' },
        }),
      ],
    ]);
    let persistentStore: Record<string, unknown> = {
      otherRoot: { keep: true },
      [PERSISTENT_DATA_KEY_NEXBROWSER]: {
        proxies: [{ host: 'existing.example.test', port: 1080, username: 'old', password: 'old', protocol: 'socks5' }],
        unknownSibling: 'keep-me',
      },
    };
    let getCalls = 0;
    const updateCalls: Array<Record<string, unknown>> = [];
    const exportedLines: string[] = [];
    const logs: string[] = [];

    await withMockAm(
      {
        'runtime.exportLine': (params) => {
          exportedLines.push(String((params as { line?: string }).line ?? ''));
          return null;
        },
        'runtime.log': (params) => {
          logs.push(String((params as { message?: string }).message ?? ''));
          return null;
        },
        'runtime.stateGet': (params) => {
          const key = String((params as { key?: string }).key ?? '');
          return { value: stateMap.get(key) ?? '', exists: stateMap.has(key) };
        },
        'runtime.stateSet': (params) => {
          const { key, value } = params as { key?: string; value?: string };
          stateMap.set(String(key), String(value));
        },
        'runtime.now': () => ({ unixMs: 1700000005000, timezone: 'UTC' }),
        'nexbrowser.prepareAccount': (params) => {
          const request = (params as { request: { account: Record<string, unknown> } }).request;
          return { ...request.account, token: 'fresh-tok' };
        },
        'nexbrowser.syncEntitlement': (params) => {
          const r = (params as { request: { account: Record<string, unknown>; orderTimeout: number; orderPoll: number } }).request;
          assert.equal(r.orderTimeout, 60 * 1_000_000_000);
          assert.equal(r.orderPoll, 3 * 1_000_000_000);
          return { account: { ...r.account, activityClaimed: true, lastOrderId: 88 } };
        },
        'nexbrowser.extract': (params) => {
          const r = (params as { request: { account: Record<string, unknown>; requestedCount: number } }).request;
          assert.equal(r.requestedCount, 10);
          return {
            account: r.account,
            proxies: [
              { host: 'proxy.example.test', port: 1080, username: 'usr', password: 'pwd', protocol: 'socks5' },
            ],
          };
        },
        'persistentData.get': () => {
          getCalls += 1;
          return persistentStore;
        },
        'persistentData.update': (params) => {
          const p = params as {
            append?: { key: string; field: string; items: unknown[]; set?: Record<string, unknown> };
          };
          updateCalls.push(params as Record<string, unknown>);
          assert.ok(p.append, 'expected atomic append request');
          assert.equal(p.append.key, PERSISTENT_DATA_KEY_NEXBROWSER);
          assert.equal(p.append.field, 'proxies');
          const prev = (persistentStore[p.append.key] as Record<string, unknown>) ?? {};
          const prevItems = Array.isArray(prev[p.append.field]) ? (prev[p.append.field] as unknown[]) : [];
          persistentStore = {
            ...persistentStore,
            [p.append.key]: {
              ...prev,
              ...(p.append.set ?? {}),
              [p.append.field]: [...prevItems, ...p.append.items],
            },
          };
          return persistentStore;
        },
      },
      () => {
      const prep = nodeFetchPlugin.executeNode!({
        task: {
          id: 't1',
          moduleId: MODULE_NODE_FETCH,
          config: { runtime: { workflow: WORKFLOW_SHORT_IP, executionRange: EXECUTION_RANGE_REGISTER_ONLY }, module: {} },
        },
        nodeId: 'prepare-session',
        handler: HANDLER_NEX_PREPARE_SESSION,
        input: {},
        stepOutputs: {},
      });
      assert.equal(prep.signal, SIGNAL_REGISTRATION_COMPLETE);

      const sync = nodeFetchPlugin.executeNode!({
        task: {
          id: 't1',
          moduleId: MODULE_NODE_FETCH,
          config: {
            runtime: { workflow: WORKFLOW_SHORT_IP, executionRange: EXECUTION_RANGE_CLAIM_ONLY },
            module: { [MODULE_SETTING_ORDER_TIMEOUT_SECONDS]: 60, [MODULE_SETTING_ORDER_POLL_SECONDS]: 3 },
          },
        },
        nodeId: 'sync-entitlement',
        handler: HANDLER_NEX_SYNC_ENTITLEMENT,
        input: {},
        stepOutputs: {},
      });
      assert.equal(sync.signal, SIGNAL_CLAIM_COMPLETE);

      const ext = nodeFetchPlugin.executeNode!({
        task: {
          id: 't1',
          moduleId: MODULE_NODE_FETCH,
          config: {
            runtime: { workflow: WORKFLOW_SHORT_IP, executionRange: 'full' },
            module: {
              [MODULE_SETTING_NUM_PER_ACCOUNT]: 10,
              [MODULE_SETTING_ORDER_TIMEOUT_SECONDS]: 60,
              [MODULE_SETTING_ORDER_POLL_SECONDS]: 3,
            },
          },
        },
        nodeId: 'extract-proxies',
        handler: HANDLER_NEX_EXTRACT_PROXIES,
        input: {},
        stepOutputs: {},
      });
      assert.equal(ext.status, 'complete');

      const pub = nodeFetchPlugin.executeNode!({
        task: {
          id: 't1',
          moduleId: MODULE_NODE_FETCH,
          config: { runtime: { workflow: WORKFLOW_SHORT_IP, executionRange: 'full' }, module: {} },
        },
        nodeId: 'publish-result',
        handler: HANDLER_NEX_PUBLISH_RESULT,
        input: {},
        stepOutputs: {},
      });
      assert.equal(pub.status, 'complete');
      assert.equal(getCalls, 0);
      assert.equal(updateCalls.length, 1);
      assert.deepEqual(updateCalls[0], {
        append: {
          key: PERSISTENT_DATA_KEY_NEXBROWSER,
          field: 'proxies',
          items: [
            {
              host: 'proxy.example.test',
              port: 1080,
              username: 'usr',
              password: 'pwd',
              protocol: 'socks5',
              countryCode: 'US',
              sourceEmail: 'u1@outlook.com',
              pulledAtUnixMilli: 1700000005000,
            },
          ],
          set: { updatedAtUnixMilli: 1700000005000 },
        },
      });
      const savedObj = persistentStore[PERSISTENT_DATA_KEY_NEXBROWSER] as {
        proxies: Array<{ host: string }>;
        unknownSibling?: string;
        updatedAtUnixMilli?: number;
      };
      assert.equal(savedObj.proxies.length, 2);
      assert.equal(savedObj.proxies[0].host, 'existing.example.test');
      assert.equal(savedObj.proxies[1].host, 'proxy.example.test');
      assert.equal(savedObj.unknownSibling, 'keep-me');
      assert.equal(savedObj.updatedAtUnixMilli, 1700000005000);
      assert.deepEqual(persistentStore.otherRoot, { keep: true });
      assert.deepEqual(exportedLines, ['socks5://usr:pwd@proxy.example.test:1080']);
      assert.ok(logs.some((m) => m.includes('socks5://proxy.example.test:1080')));
      assert.ok(logs.every((m) => !m.includes('usr:pwd')));
    });
  });

  it('fails publish-result without exporting or logging success when persistentData.update fails', async () => {
    const stateMap = new Map<string, string>([
      [
        RUNTIME_STATE_SHORT_IP,
        JSON.stringify({
          account: { ref: { pool: 'outlook', id: 'a1' }, email: 'u1@outlook.com' },
          countryCode: 'US',
          clientConfig: { apiBaseUrl: 'https://api.nexbrowser.com', appVersion: '2.0.7' },
          proxies: [{ host: 'fail.example.test', port: 1080, username: 'usr', password: 'pwd', protocol: 'socks5' }],
        }),
      ],
    ]);
    const existingRoot = {
      [PERSISTENT_DATA_KEY_NEXBROWSER]: {
        proxies: [{ host: 'kept.example.test', port: 1080, username: 'k', password: 'k', protocol: 'socks5' }],
      },
    };
    const exportedLines: string[] = [];
    const logs: string[] = [];
    let getCalls = 0;
    let updateCalls = 0;

    await withMockAm(
      {
        'runtime.exportLine': (params) => {
          exportedLines.push(String((params as { line?: string }).line ?? ''));
          return null;
        },
        'runtime.log': (params) => {
          logs.push(String((params as { message?: string }).message ?? ''));
          return null;
        },
        'runtime.stateGet': (params) => {
          const key = String((params as { key?: string }).key ?? '');
          return { value: stateMap.get(key) ?? '', exists: stateMap.has(key) };
        },
        'runtime.stateSet': (params) => {
          const { key, value } = params as { key?: string; value?: string };
          stateMap.set(String(key), String(value));
          return null;
        },
        'runtime.now': () => ({ unixMs: 1700000009000, timezone: 'UTC' }),
        'persistentData.get': () => {
          getCalls += 1;
          return existingRoot;
        },
        'persistentData.update': () => {
          updateCalls += 1;
          throw new Error('persist failed');
        },
      },
      () => {
        const pub = nodeFetchPlugin.executeNode!({
          task: {
            id: 't1',
            moduleId: MODULE_NODE_FETCH,
            config: { runtime: { workflow: WORKFLOW_SHORT_IP, executionRange: 'full' }, module: {} },
          },
          nodeId: 'publish-result',
          handler: HANDLER_NEX_PUBLISH_RESULT,
          input: {},
          stepOutputs: {},
        });
        assert.equal(pub.status, 'failed');
        assert.match(String(pub.resultMessage ?? ''), /persist failed/);
      },
    );
    assert.equal(getCalls, 0);
    assert.equal(updateCalls, 1);
    const savedState = JSON.parse(stateMap.get(RUNTIME_STATE_SHORT_IP) ?? '{}') as {
      failed?: boolean;
      failureMessage?: string;
    };
    assert.equal(savedState.failed, true);
    assert.match(String(savedState.failureMessage ?? ''), /persist failed/);
    assert.equal(exportedLines.length, 0);
    assert.equal(logs.filter((m) => m.includes('已保存') || m.includes('SOCKS5(已脱敏)')).length, 0);
    assert.equal((existingRoot[PERSISTENT_DATA_KEY_NEXBROWSER].proxies as Array<{ host: string }>).length, 1);
    assert.equal(existingRoot[PERSISTENT_DATA_KEY_NEXBROWSER].proxies[0].host, 'kept.example.test');
  });
});
