import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkflowDefinition } from '@am/sdk';
import { withMockAm, type MockHandlers } from '@am/sdk/testing';
import openaiPlugin from '../src/index.ts';
import {
  ACCOUNT_AUTHORIZATION_AUTHORIZED,
  ACCOUNT_FIELD_AUTHORIZATION_STATUS,
  ACCOUNT_FIELD_AUTHORIZED_WORKSPACES,
  ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS,
  ACCOUNT_FIELD_FREE_REFRESH_DAYS,
  ACCOUNT_FIELD_JOINED_WORKSPACES,
  ACCOUNT_FIELD_PHONE_BINDING_STATUS,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_REGISTRATION_BANNED,
  ACCOUNT_REGISTRATION_PENDING,
  MODULE_OPENAI,
  OPENAI_AT_LINK_PROXY_MODE_FIXED,
  OPENAI_AT_LINK_PROXY_MODE_ROTATE,
  OPENAI_AT_LINK_PROXY_SCOPE,
  OPENAI_AT_LINK_SETTING_ATTEMPTS,
  OPENAI_AT_LINK_SETTING_PROXY_MODE,
  OPENAI_EXECUTION_RANGE_AUTHORIZATION_ONLY,
  OPENAI_EXECUTION_RANGE_FULL,
  OPENAI_EXECUTION_RANGE_PAYPAL_FULL,
  OPENAI_EXECUTION_RANGE_REGISTRATION_ONLY,
  OPENAI_EXECUTION_RANGE_SHORT_LINK,
  OPENAI_EXECUTION_RANGE_TEAM_AUTHORIZATION,
  OPENAI_LOGIN_MODE_SSO,
  OPENAI_PAYPAL_SETTING_PAYMENT_ENABLED,
  TASK_TYPE_OPENAI,
  WORKFLOW_OPENAI_AT_OPERATIONS,
  WORKFLOW_OPENAI_AT_OPERATIONS_BROWSER,
  WORKFLOW_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS,
  WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK,
  WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION,
  WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_BROWSER,
  WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_V2,
} from '../src/contract.ts';

function baseHandlers(extra: MockHandlers = {}): MockHandlers {
  return {
    'accountPool.listAccounts': () => [],
    'accountPool.setPluginData': () => ({}),
    ...extra,
  };
}

test('openai describe exposes module, all 7 workflows without webSession requirement, nodes, and 16 account fields', () => {
  const desc = openaiPlugin.describe();
  assert.equal(desc.taskTypes?.length, 1);
  assert.equal(desc.taskTypes?.[0]?.id, TASK_TYPE_OPENAI);
  assert.equal(desc.modules?.length, 1);
  assert.equal(desc.modules?.[0]?.id, MODULE_OPENAI);

  assert.equal(desc.workflows?.length, 7);
  const wfIds = new Set(desc.workflows!.map((w) => w.id));
  for (const expected of [
    WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION,
    WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_V2,
    WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_BROWSER,
    WORKFLOW_OPENAI_AT_OPERATIONS,
    WORKFLOW_OPENAI_AT_OPERATIONS_BROWSER,
    WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK,
    WORKFLOW_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS,
  ]) {
    assert.ok(wfIds.has(expected), `missing workflow ${expected}`);
  }

  for (const wf of desc.modules![0].workflows ?? []) {
    const w = wf as WorkflowDefinition;
    assert.equal(
      w.runtimeRequirements?.webSession,
      undefined,
      `workflow ${w.id} must not declare core-managed runtimeRequirements.webSession`,
    );
  }

  assert.equal(desc.accountFields?.length, 16);
  const fieldKeys = new Set(desc.accountFields!.map((f) => f.key));
  assert.ok(fieldKeys.has(ACCOUNT_FIELD_REGISTRATION_STATUS));
  assert.ok(fieldKeys.has(ACCOUNT_FIELD_AUTHORIZATION_STATUS));
  assert.ok(fieldKeys.has(ACCOUNT_FIELD_AUTHORIZED_WORKSPACES));
  assert.ok(fieldKeys.has(ACCOUNT_FIELD_JOINED_WORKSPACES));
  assert.ok(fieldKeys.has(ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS));
  assert.ok(fieldKeys.has(ACCOUNT_FIELD_FREE_REFRESH_DAYS));
  assert.ok((desc.nodes?.length ?? 0) >= 60);
});

test('openai defaultConfig, normalizeConfig, validateConfig, settingConfigValues, and runtimeRequirements', () => {
  const def = openaiPlugin.defaultConfig!({}) as Record<string, unknown>;
  assert.equal(
    (def.runtime as Record<string, unknown>).workflow,
    WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION,
  );
  assert.equal(
    (def.runtime as Record<string, unknown>).executionRange,
    OPENAI_EXECUTION_RANGE_FULL,
  );

  // PayPal / link operations config normalization preserves attempts validation semantics
  const normalizedPayPal = openaiPlugin.normalizeConfig!({
    config: {
      runtime: {
        workflow: WORKFLOW_OPENAI_AT_OPERATIONS,
        executionRange: OPENAI_EXECUTION_RANGE_PAYPAL_FULL,
      },
      account: {
        source: 'outlook',
        manualAccountEmails: [
          'User1@example.com',
          'user1@example.com',
          '  user2@example.com  ',
        ],
      },
      module: {
        [OPENAI_AT_LINK_SETTING_PROXY_MODE]: 'ROTATE',
        [OPENAI_AT_LINK_SETTING_ATTEMPTS]: ' 3 ',
        [OPENAI_PAYPAL_SETTING_PAYMENT_ENABLED]: true,
      },
      [OPENAI_AT_LINK_PROXY_SCOPE]: { source: 'manual', enabled: true },
    },
  }) as Record<string, unknown>;

  const modPayPal = normalizedPayPal.module as Record<string, unknown>;
  assert.equal(
    modPayPal[OPENAI_AT_LINK_SETTING_PROXY_MODE],
    OPENAI_AT_LINK_PROXY_MODE_ROTATE,
  );
  assert.equal(modPayPal[OPENAI_AT_LINK_SETTING_ATTEMPTS], 3);
  assert.equal(modPayPal[OPENAI_PAYPAL_SETTING_PAYMENT_ENABLED], true);
  assert.deepEqual(
    (normalizedPayPal.account as Record<string, unknown>).manualAccountEmails,
    ['User1@example.com', 'user2@example.com'],
  );
  assert.equal(
    (normalizedPayPal[OPENAI_AT_LINK_PROXY_SCOPE] as Record<string, unknown>)
      .source,
    'manual',
  );

  // Validation accepts valid AT operation without authPlatform for short_link / paypal
  openaiPlugin.validateConfig!({ config: normalizedPayPal });

  // Validation rejects registration_only with SSO loginMode
  assert.throws(
    () =>
      openaiPlugin.validateConfig!({
        config: {
          runtime: {
            workflow: WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION,
            executionRange: OPENAI_EXECUTION_RANGE_REGISTRATION_ONLY,
          },
          module: {
            statusFilterMode: 'include',
            loginMode: OPENAI_LOGIN_MODE_SSO,
            ssoLoginMethod: 'password',
            workspaceMode: 'direct_confirm',
            workspaceOnError: 'direct_confirm',
            authPlatform: 'codex2api',
          },
        },
      }),
    /does not support SSO/,
  );

  // Validation rejects authSuccessActions=[move_group] when authSuccessGroupIds is empty
  assert.throws(
    () =>
      openaiPlugin.validateConfig!({
        config: {
          runtime: {
            workflow: WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION,
            executionRange: OPENAI_EXECUTION_RANGE_AUTHORIZATION_ONLY,
          },
          module: {
            statusFilterMode: 'include',
            loginMode: 'email',
            ssoLoginMethod: 'password',
            workspaceMode: 'direct_confirm',
            workspaceOnError: 'direct_confirm',
            authPlatform: 'codex2api',
            authPlatformAuthSuccessActions: ['move_group'],
            authPlatformAuthSuccessGroupIds: [],
          },
        },
      }),
    /requires group ids/,
  );

  // Deactivated account check forces accountSelectionMode=auto and strips manualAccounts
  const deactNorm = openaiPlugin.normalizeConfig!({
    config: {
      runtime: { workflow: WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK },
      account: {
        source: 'outlook',
        accountSelectionMode: 'manual',
        manualAccounts: [{ id: '1' }],
      },
      module: {
        deactivationCheckStatusFilters: ['unchecked'],
      },
    },
  }) as Record<string, unknown>;
  assert.equal(
    (deactNorm.account as Record<string, unknown>).accountSelectionMode,
    'auto',
  );
  assert.equal(
    (deactNorm.account as Record<string, unknown>).manualAccounts,
    undefined,
  );

  // settingConfigValues exposes module.*, account.source, account.accountSelectionMode
  const svLogin = openaiPlugin.settingConfigValues!({
    config: { module: { loginMode: 'sso' } },
    key: 'module.loginMode',
  }) as { values: string[]; ok?: boolean; handled?: boolean };
  assert.deepEqual(svLogin.values, ['sso']);
  assert.equal(svLogin.handled ?? svLogin.ok, true);

  const svOther = openaiPlugin.settingConfigValues!({
    config: {},
    key: 'unknown.key',
  }) as { values: string[]; handled?: boolean };
  assert.equal(svOther.handled, false);

  // runtimeRequirements adjusts browser and protocol requirements per execution range for at_operations
  const reqShortLink = openaiPlugin.runtimeRequirements!({
    config: {
      runtime: {
        workflow: WORKFLOW_OPENAI_AT_OPERATIONS,
        executionRange: OPENAI_EXECUTION_RANGE_SHORT_LINK,
      },
      module: {},
      [OPENAI_AT_LINK_PROXY_SCOPE]: {
        source: 'resin',
        enabled: true,
      },
    },
  }) as { handled: boolean; requirements: Record<string, unknown> };
  assert.equal(reqShortLink.handled, true);
  assert.equal(reqShortLink.requirements.sms, false);
  assert.equal(reqShortLink.requirements.proxy, true);
  assert.equal(reqShortLink.requirements.protocol, true);

  // Dead short-link payment settings must not exist in describe, defaultConfig, or normalizeConfig
  const deadEnabledKey = ['shortLink', 'PaymentEnabled'].join('');
  const deadProxyKey = ['shortLink', 'PaymentProxy'].join('');
  const descJson = JSON.stringify(openaiPlugin.describe());
  assert.equal(descJson.includes(deadEnabledKey), false);
  assert.equal(descJson.includes(deadProxyKey), false);
  const defJson = JSON.stringify(def);
  assert.equal(defJson.includes(deadEnabledKey), false);
  assert.equal(defJson.includes(deadProxyKey), false);
  const normShortLink = openaiPlugin.normalizeConfig!({
    config: {
      runtime: {
        workflow: WORKFLOW_OPENAI_AT_OPERATIONS,
        executionRange: OPENAI_EXECUTION_RANGE_SHORT_LINK,
      },
      module: {},
    },
  });
  const normShortLinkJson = JSON.stringify(normShortLink);
  assert.equal(normShortLinkJson.includes(deadEnabledKey), false);
  assert.equal(normShortLinkJson.includes(deadProxyKey), false);

  const reqTeam = openaiPlugin.runtimeRequirements!({
    config: {
      runtime: {
        workflow: WORKFLOW_OPENAI_AT_OPERATIONS,
        executionRange: OPENAI_EXECUTION_RANGE_TEAM_AUTHORIZATION,
      },
      module: {},
    },
  }) as { handled: boolean; requirements: Record<string, unknown> };
  assert.equal(reqTeam.handled, true);
  assert.equal(reqTeam.requirements.protocol, true);

  const reqBrowserShort = openaiPlugin.runtimeRequirements!({
    config: {
      runtime: {
        workflow: WORKFLOW_OPENAI_AT_OPERATIONS_BROWSER,
        executionRange: OPENAI_EXECUTION_RANGE_SHORT_LINK,
      },
      module: {},
    },
  }) as { handled: boolean; requirements: Record<string, unknown> };
  assert.equal(reqBrowserShort.handled, true);
  assert.equal(reqBrowserShort.requirements.browser, true);
  assert.equal(reqBrowserShort.requirements.protocol, true);
});

test('openai mergeAccountField merges workspace JSON maps and falls back cleanly for scalar fields', () => {
  const merged = openaiPlugin.mergeAccountField!({
    pluginId: TASK_TYPE_OPENAI,
    key: ACCOUNT_FIELD_AUTHORIZED_WORKSPACES,
    current: JSON.stringify({ ws_1: 'Personal', ws_2: 'Team A' }),
    incoming: JSON.stringify({ ws_2: 'Team Alpha', ws_3: 'Team B' }),
  }) as { value: string };
  assert.deepEqual(JSON.parse(merged.value), {
    ws_1: 'Personal',
    ws_2: 'Team Alpha',
    ws_3: 'Team B',
  });

  const cleared = openaiPlugin.mergeAccountField!({
    pluginId: TASK_TYPE_OPENAI,
    key: ACCOUNT_FIELD_JOINED_WORKSPACES,
    current: JSON.stringify({ ws_1: 'Team' }),
    incoming: '   ',
  }) as { value: string };
  assert.equal(cleared.value, '');

  const scalar = openaiPlugin.mergeAccountField!({
    pluginId: TASK_TYPE_OPENAI,
    key: ACCOUNT_FIELD_REGISTRATION_STATUS,
    current: ACCOUNT_REGISTRATION_PENDING,
    incoming: ACCOUNT_REGISTRATION_BANNED,
  }) as { value: string };
  assert.equal(scalar.value, ACCOUNT_REGISTRATION_BANNED);
});

test('openai resetTaskState clears non-empty deactivationCheckStatus only when eligible', async () => {
  const updatedCalls: unknown[] = [];
  await withMockAm(
    baseHandlers({
      'accountPool.listAccounts': () => [
        {
          id: 'acc-1',
          pool: 'outlook',
          email: 'a@outlook.com',
          pluginData: {
            openai: {
              [ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS]: 'normal',
              [ACCOUNT_FIELD_AUTHORIZATION_STATUS]:
                ACCOUNT_AUTHORIZATION_AUTHORIZED,
              [ACCOUNT_FIELD_PHONE_BINDING_STATUS]: 'unbound',
            },
          },
        },
        {
          id: 'acc-2',
          pool: 'outlook',
          email: 'b@outlook.com',
          pluginData: { openai: {} },
        },
      ],
      'accountPool.setPluginData': (params) => {
        updatedCalls.push(params);
        return {};
      },
    }),
    async () => {
      openaiPlugin.resetTaskState!({
        task: {
          moduleId: MODULE_OPENAI,
          config: {
            runtime: { workflow: WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK },
            account: { source: 'outlook', statusFilters: ['normal'] },
            module: {
              statusFilterMode: 'include',
              registrationStatusFilters: ['registered'],
            },
          },
        },
      });
      assert.equal(updatedCalls.length, 1);
      assert.deepEqual(updatedCalls[0], {
        account: { pool: 'outlook', id: 'acc-1' },
        pluginId: TASK_TYPE_OPENAI,
        values: { [ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS]: '' },
      });

      // Skipped when deactivationCheckStatusFilters is explicitly specified
      openaiPlugin.resetTaskState!({
        task: {
          moduleId: MODULE_OPENAI,
          config: {
            runtime: { workflow: WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK },
            module: { deactivationCheckStatusFilters: ['banned'] },
          },
        },
      });
      assert.equal(updatedCalls.length, 1);
    },
  );
  assert.equal(OPENAI_AT_LINK_PROXY_MODE_FIXED, 'fixed');
});
import {
  cleanPlatformAbnormalAccountsSettingsSchema,
  normalizeConfig,
} from '../src/config.ts';

test('clean platform schema and normalization preserve base fields and option dependencies', () => {
  const clean = cleanPlatformAbnormalAccountsSettingsSchema()[0] as any;
  const workflows = openaiPlugin.describe().modules![0].workflows as any[]; const auth = workflows.find((w: any) => w.id === 'registration_authorization');
  assert.equal(clean.block, undefined);
  assert.equal(auth?.block, undefined);
  const keys = clean.items.map((item: any) => item.key);
  assert.deepEqual(keys, ['module.authPlatform', 'module.authPlatformUrl', 'module.authPlatformAdminKey']);
  const normalized = normalizeConfig({ runtime: { workflow: WORKFLOW_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS }, module: { authPlatform: 'codex2api', authPlatformUrl: 'https://auth.example.com/', authPlatformAdminKey: 'k1' } }) as any;
  assert.deepEqual(normalized.module, { authPlatform: 'codex2api', authPlatformUrl: 'https://auth.example.com', authPlatformAdminKey: 'k1' });
  const reg = normalizeConfig({ runtime: { workflow: WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION }, module: { authPlatform: 'codex2api' } }) as any;
  assert.deepEqual(reg.module.authPlatformAccountStatusFilters, ['abnormal']);
  const explicit = normalizeConfig({ runtime: { workflow: WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION }, module: { authPlatform: 'codex2api', authPlatformAccountStatusFilters: [] } }) as any;
  assert.deepEqual(explicit.module.authPlatformAccountStatusFilters, []);
  openaiPlugin.validateConfig!({ runtime: { workflow: WORKFLOW_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS }, module: { authPlatform: 'codex2api', authPlatformUrl: 'https://auth.example.com', authPlatformAdminKey: 'k1' } });
  const groupItems = (workflows.flatMap((w: any) => (w.settingsSchema ?? []).flatMap((s: any) => s.items ?? [])) as any[]).filter((i) => i.optionsSource === 'openaiAuthPlatformAccountGroup');
  assert.ok(groupItems.length >= 3);
  for (const item of groupItems) { assert.equal(item.width, '142px'); assert.equal(item.meta?.width, undefined); assert.deepEqual(item.meta?.optionsDependsOn, ['module.authPlatform', 'module.authPlatformUrl', 'module.authPlatformAdminKey']); }
});

test('settingOptions validates and sorts authorization platform groups', async () => {
  await withMockAm(baseHandlers({ 'http.request': () => ({ status: 200, headers: {}, bodyBase64: Buffer.from(JSON.stringify({ groups: [{ id: 2, name: 'B', sort_order: 1 }, { id: 1, name: 'A', sort_order: 1 }, { id: 3, name: 'A', sort_order: 0 }] })).toString('base64') }) }), async () => {
    const result = openaiPlugin.settingOptions!({ item: { optionsSource: 'openaiAuthPlatformAccountGroup' }, config: { module: { authPlatform: 'codex2api', authPlatformUrl: 'https://auth.example.com', authPlatformAdminKey: 'k1' } } }) as any;
    assert.equal(result.handled, true);
    assert.deepEqual(result.options, [{ value: '3', label: 'A' }, { value: '1', label: 'A' }, { value: '2', label: 'B' }]);
  });
  await withMockAm(baseHandlers({ 'http.request': () => ({ status: 200, headers: {}, bodyBase64: Buffer.from(JSON.stringify({ groups: [] })).toString('base64') }) }), async () => {
    assert.throws(() => openaiPlugin.settingOptions!({ item: { optionsSource: 'openaiAuthPlatformAccountGroup' }, config: { module: { authPlatform: 'codex2api', authPlatformUrl: '' , authPlatformAdminKey: '' } } }));
  });
});

test('PayPal card and captcha secret settings use standard secret controlType', () => {
  const workflows = openaiPlugin.describe().modules![0].workflows as any[];
  const items = workflows.flatMap((w: any) => (w.settingsSchema ?? []).flatMap((s: any) => s.items ?? [])) as any[];
  for (const key of ['module.cardNumber', 'module.cardExpiration', 'module.cardSecurityCode', 'module.captchaApiKey']) {
    const matches = items.filter((item) => item.key === key);
    assert.ok(matches.length > 0, `expected setting ${key}`);
    for (const item of matches) {
      assert.equal(item.controlType, 'secret', `${key} should use secret controlType`);
    }
  }
});
