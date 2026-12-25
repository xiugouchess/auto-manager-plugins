import assert from 'node:assert/strict';
import test from 'node:test';
import { withMockAm, type MockHandlers } from '@am/sdk/testing';
import {
  ACCOUNT_DEACTIVATION_CHECK_BANNED,
  ACCOUNT_FIELD_AT,
  ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS,
  ACCOUNT_FIELD_FREE_REFRESH_DAYS,
  ACCOUNT_FIELD_PERSONAL_WORKSPACE_ID,
  ACCOUNT_FIELD_REGISTRATION_STATUS,
  ACCOUNT_FREE_REFRESH_DAYS_30D,
  ACCOUNT_FREE_REFRESH_DAYS_7D,
  ACCOUNT_REGISTRATION_BANNED,
  HANDLER_OPENAI_DEACTIVATED_CHECK_COMPLETE,
  NODE_OPENAI_DEACTIVATED_CHECK_COMPLETE,
  OPENAI_SIGNAL_AT_INVALID,
  OPENAI_SIGNAL_NO_DEACTIVATED_CHECK_ACCOUNT,
  TASK_TYPE_OPENAI,
} from '../src/contract.ts';
import {
  executeFreeRefreshDays,
  freeRefreshDaysFromUsage,
  longestWhamResetAfter,
} from '../src/nodes/free_refresh_days.ts';
import { executeNodeHandler } from '../src/nodes/index.ts';
import {
  ACCESS_DEACTIVATED_SUBJECT,
  executeCheckAccessDeactivatedMail,
  executeCleanPlatformAbnormalAccounts,
  executeSelectDeactivatedCheckAccount,
  messagesContainAccessDeactivatedNotice,
} from '../src/nodes/maintenance.ts';
import {
  protocolWorkspaceOptions,
  selectLoginWorkspace,
} from '../src/nodes/protocol_auth.ts';
import {
  protocolAccountChoiceSessionId,
  protocolHtmlForms,
  sentinelDocumentContextFromHtml,
} from '../src/nodes/protocol_html.ts';
import {
  OpenAIRuntimeSession,
  STATE_ACCOUNT_BINDING,
  completeRegistrationSuccessOutcome,
  executeComplete,
  maskVerificationCode,
  redactPaymentLogUrl,
  registrationFailureOutcome,
  setPersonalAccessTokenState,
  setPersonalWorkspaceId,
  validateLinkModuleConfig,
} from '../src/runtime.ts';
import { isBrowserRegistrationSuccessLandingProbe } from '../src/nodes/browser_auth.ts';
import { OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED } from '../src/contract.ts';

function toBase64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

function makeFakeJwt(accountId: string): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'none', typ: 'JWT' }),
  ).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      'https://api.openai.com/auth': { chatgpt_account_id: accountId },
    }),
  ).toString('base64url');
  return `${header}.${payload}.sig`;
}

function mockStateHandlers(
  stateMap = new Map<string, string>(),
  extra: MockHandlers = {},
): MockHandlers {
  return {
    'runtime.log': () => ({}),
    'runtime.logEvent': () => ({}),
    'runtime.reportIssue': () => ({}),
    'runtime.setRunAccount': () => ({}),
    'runtime.setRunProxy': () => ({}),
    'runtime.setLastProxy': () => ({}),
    'runtime.addSummaryCounter': () => ({}),
    'runtime.now': () => ({
      unixMs: 1_720_000_000_000,
      offsetMinutes: 0,
      zoneName: 'UTC',
    }),
    'runtime.stateGet': (params) => {
      const key = String((params as { key?: string })?.key ?? '');
      return stateMap.has(key)
        ? { value: stateMap.get(key)!, exists: true }
        : { value: '', exists: false };
    },
    'runtime.stateSet': (params) => {
      const p = (params ?? {}) as { key?: string; value?: string };
      stateMap.set(String(p.key ?? ''), String(p.value ?? ''));
      return {};
    },
    'accountPool.releaseTaskAccounts': () => ({}),
    'accountPool.setPluginData': () => ({}),
    ...extra,
  };
}

test('protocol_html extracts forms, account choice session_id, workspace options, and sentinel HTML context', () => {
  const html = `
    <html data-build='prod-abcdef012345'>
      <head><script src='/cdn/sentinel.js' data-build='prod-abcdef012345'></script></head>
      <body>
        <form action='/sso/submit' method='POST'>
          <input type='hidden' name='csrf_token' value='tok_123' />
          <input type='text' name='email' value='test@example.com' />
        </form>
        <form action='/acc1'><button name='session_id' value='sess-first'>other@example.com</button></form>
        <form action='/acc2'><button name='session_id' value='sess-match'>Target User (target@example.com)</button></form>
        <label><input type='radio' name='workspace_id' value='ws-personal' kind='personal' /> Personal Workspace</label>
        <button type='submit' name='workspace_id' value='ws-team-1'>Acme Corp</button>
      </body>
    </html>
  `;
  const forms = protocolHtmlForms(html);
  assert.equal(forms.length, 3);
  assert.equal(forms[0].values.get('csrf_token'), 'tok_123');
  assert.equal(forms[0].values.get('email'), 'test@example.com');

  assert.equal(
    protocolAccountChoiceSessionId(html, 'target@example.com'),
    'sess-match',
  );

  const wsOpts = protocolWorkspaceOptions(html);
  assert.equal(wsOpts.length, 2);
  const selected = selectLoginWorkspace(wsOpts);
  assert.equal(selected.selection.id, 'ws-personal');
  assert.equal(selected.selection.personal, true);

  const sentinelDoc = sentinelDocumentContextFromHtml(
    'https://chatgpt.com/',
    html,
  );
  assert.equal(sentinelDoc.documentBuild, 'prod-abcdef012345');
  assert.equal(
    sentinelDoc.scripts[0].src,
    'https://chatgpt.com/cdn/sentinel.js',
  );
});

test('free_refresh_days classifies 7d vs 30d usage windows and handles 401 as AT_INVALID', async () => {
  assert.equal(
    longestWhamResetAfter(
      { reset_after_seconds: 100 },
      { reset_after_seconds: 700_000 },
    ),
    700_000,
  );
  assert.equal(
    freeRefreshDaysFromUsage({
      plan_type: 'free',
      rate_limit: { primary_window: { reset_after_seconds: 86400 } },
    }),
    ACCOUNT_FREE_REFRESH_DAYS_7D,
  );
  assert.equal(
    freeRefreshDaysFromUsage({
      plan_type: 'free',
      rate_limit: { primary_window: { reset_after_seconds: 8 * 86400 } },
    }),
    ACCOUNT_FREE_REFRESH_DAYS_30D,
  );

  const stateMap = new Map<string, string>();
  const savedPluginData: unknown[] = [];
  const token = makeFakeJwt('ws-personal-1');
  let httpStatus = 200;

  await withMockAm(
    mockStateHandlers(stateMap, {
      'accountPool.setPluginData': (params) => {
        savedPluginData.push(params);
        return {};
      },
      'http.request': () => ({
        status: httpStatus,
        bodyBase64: toBase64(
          httpStatus === 200
            ? JSON.stringify({
                plan_type: 'free',
                rate_limit: { primary_window: { reset_after_seconds: 864000 } },
              })
            : JSON.stringify({ detail: 'Unauthorized' }),
        ),
      }),
    }),
    async () => {
      const rt = new OpenAIRuntimeSession({
        task: { id: 'task-frd' },
        nodeId: 'free-refresh-days',
      });
      rt.setAccountBinding({
        pool: 'outlook',
        total: 1,
        account: {
          id: 'acc-1',
          pool: 'outlook',
          email: 'user@outlook.com',
          status: 'normal',
          pluginData: {
            [TASK_TYPE_OPENAI]: {
              [ACCOUNT_FIELD_PERSONAL_WORKSPACE_ID]: 'ws-personal-1',
              [ACCOUNT_FIELD_AT]: token,
            },
          },
        },
      });
      setPersonalWorkspaceId(rt, 'ws-personal-1');
      setPersonalAccessTokenState(rt, token);

      const okOutcome = executeFreeRefreshDays(rt);
      assert.equal(okOutcome.status, 'complete');
      assert.equal(okOutcome.signal, undefined);
      assert.deepEqual(savedPluginData[0], {
        account: { pool: 'outlook', id: 'acc-1' },
        pluginId: TASK_TYPE_OPENAI,
        values: {
          [ACCOUNT_FIELD_FREE_REFRESH_DAYS]: ACCOUNT_FREE_REFRESH_DAYS_30D,
        },
      });

      httpStatus = 401;
      rt.setAccountBinding({
        pool: 'outlook',
        total: 1,
        account: {
          id: 'acc-2',
          pool: 'outlook',
          email: 'user2@outlook.com',
          status: 'normal',
          pluginData: {
            [TASK_TYPE_OPENAI]: {
              [ACCOUNT_FIELD_PERSONAL_WORKSPACE_ID]: 'ws-personal-1',
              [ACCOUNT_FIELD_AT]: token,
            },
          },
        },
      });
      const expiredOutcome = executeFreeRefreshDays(rt);
      assert.equal(expiredOutcome.status, 'complete');
      assert.equal(expiredOutcome.signal, OPENAI_SIGNAL_AT_INVALID);
      rt.close();
    },
  );
});

test('maintenance workflows handle in-use skip, deactivated notice scan, and abnormal account cleanup', async () => {
  assert.equal(
    messagesContainAccessDeactivatedNotice([
      { id: 'm1', subject: `Notice: ${ACCESS_DEACTIVATED_SUBJECT}` },
    ]),
    true,
  );
  assert.equal(
    messagesContainAccessDeactivatedNotice([
      { id: 'm2', subject: 'Welcome to OpenAI' },
    ]),
    false,
  );

  const stateMap = new Map<string, string>();
  const pluginUpdates: Array<{ values: Record<string, string> }> = [];
  const deletedPlatformIds: number[] = [];

  await withMockAm(
    mockStateHandlers(stateMap, {
      'accountPool.listAccounts': () => [
        {
          id: 'acc-in-use',
          pool: 'outlook',
          email: 'busy@outlook.com',
          status: 'normal',
          pluginData: {},
        },
        {
          id: 'acc-free',
          pool: 'outlook',
          email: 'deact@outlook.com',
          status: 'normal',
          pluginData: {
            [TASK_TYPE_OPENAI]: {
              [ACCOUNT_FIELD_REGISTRATION_STATUS]: ACCOUNT_REGISTRATION_BANNED,
            },
          },
        },
      ],
      'accountPool.claimAccount': (params) => {
        const p = params as {
          request?: { accountRef?: { id?: string } };
          accountRef?: { id?: string };
        };
        const ref = p?.request?.accountRef ?? p?.accountRef;
        assert.ok(p?.request, 'claimAccount must send { request } wrapper');
        if (ref?.id === 'acc-in-use') {
          throw new Error('account is currently in use');
        }
        return { claimed: true };
      },
      'accountPool.setPluginData': (params) => {
        pluginUpdates.push(params as { values: Record<string, string> });
        return {};
      },
      'mail.listMessages': () => [
        { id: 'msg-1', subject: ACCESS_DEACTIVATED_SUBJECT },
      ],
      'http.request': (params) => {
        const p = params as { method?: string; url?: string };
        if (p.method === 'GET')
          return {
            status: 200,
            headers: {},
            bodyBase64: Buffer.from(
              JSON.stringify({
                accounts: [
                  {
                    id: 101,
                    email: 'deact@outlook.com',
                    status: 'error',
                    group_ids: [7],
                  },
                  {
                    id: 102,
                    email: 'healthy@outlook.com',
                    status: 'normal',
                    group_ids: [7],
                  },
                ],
              }),
            ).toString('base64'),
          };
        deletedPlatformIds.push(Number((p.url ?? '').split('/').pop()));
        return {
          status: 200,
          headers: {},
          bodyBase64: Buffer.from('{}').toString('base64'),
        };
      },
    }),
    async () => {
      const rt = new OpenAIRuntimeSession({
        task: {
          id: 'task-deact-1',
          account: { source: 'outlook' },
          module: {
            authPlatform: 'codex2api',
            authPlatformUrl: 'https://auth.example.com',
            authPlatformAdminKey: 'adm-key',
            authPlatformAccountFilterMode: 'include',
            authPlatformAccountStatusFilters: ['abnormal'],
            authPlatformAccountGroupIds: ['7'],
          },
        },
        nodeId: 'select-deactivated',
      });

      // Skips acc-in-use and claims acc-free
      const selectOutcome = executeSelectDeactivatedCheckAccount(rt);
      assert.equal(selectOutcome.status, 'complete');
      assert.equal(rt.accountBinding()?.account.id, 'acc-free');

      // Checks deactivated mail & marks both deactivationCheckStatus and registrationStatus as banned
      const checkOutcome = executeCheckAccessDeactivatedMail(rt);
      assert.equal(checkOutcome.status, 'complete');
      assert.equal(pluginUpdates.length, 1);
      assert.equal(
        pluginUpdates[0].values[ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS],
        ACCOUNT_DEACTIVATION_CHECK_BANNED,
      );
      assert.equal(
        pluginUpdates[0].values[ACCOUNT_FIELD_REGISTRATION_STATUS],
        ACCOUNT_REGISTRATION_BANNED,
      );

      // Next select sees acc-free is processed and acc-in-use still fails claim -> exhausted signal
      const secondSelect = executeSelectDeactivatedCheckAccount(rt);
      assert.equal(secondSelect.status, 'complete');
      assert.equal(
        secondSelect.signal,
        OPENAI_SIGNAL_NO_DEACTIVATED_CHECK_ACCOUNT,
      );

      // Clean platform abnormal accounts deletes id 101 and updates banned status
      const cleanOutcome = executeCleanPlatformAbnormalAccounts(rt);
      assert.equal(cleanOutcome.status, 'complete');
      assert.deepEqual(deletedPlatformIds, [101]);

      // Node handler dispatcher routes valid & unknown handlers cleanly
      const unknownOutcome = executeNodeHandler({
        handler: 'openai.unknown.handler',
        task: { id: 't' },
        nodeId: 'n',
      });
      assert.equal(unknownOutcome.status, 'failed');

      const completeOutcome = executeNodeHandler({
        handler: HANDLER_OPENAI_DEACTIVATED_CHECK_COMPLETE,
        task: { id: 'task-deact-1' },
        nodeId: NODE_OPENAI_DEACTIVATED_CHECK_COMPLETE,
      });
      assert.equal(completeOutcome.status, 'complete');

      // Finalize releases remaining resources
      stateMap.delete(STATE_ACCOUNT_BINDING);
      const finalizeRes = executeComplete(rt);
      assert.equal(finalizeRes.status, 'complete');
      rt.close();
    },
  );
});
import {
  generateOAuthAuthURL,
  exchangeOAuthCallback,
  listAccounts,
  listAccountGroups,
  updateAccount,
  deleteAccount,
} from '../src/platform_client.ts';
import {
  authPlatformConfigForTask,
  moduleConfigFromTask,
  platformGroupIdsForTask,
  platformActionListForTask,
  executePlatformAccountProcessing,
  executeTargetWorkspacePlatformAccountResolve,
} from '../src/runtime.ts';

test('platform client HTTP contracts cover OAuth, listing, groups, updates, and deletion', async () => {
  const calls: any[] = [];
  await withMockAm(mockStateHandlers(new Map(), {
    'http.request': (params) => {
      calls.push(params);
      const url = String((params as any).url);
      let body: unknown = { accounts: [{ id: 9, email: 'a@example.com' }], total: 1 };
      if (url.includes('generate-auth-url')) body = { auth_url: 'https://auth.example.com/cb?state=s1', session_id: 'sid' };
      else if (url.includes('exchange-code')) body = { id: 9, email: 'User@Example.com' };
      else if (url.includes('accounts/groups') || url.includes('account-groups')) body = [{ id: 2, name: 'B', sort_order: 2 }, { id: 1, name: 'A', sort_order: 1 }];
      else if (url.includes('/accounts/9')) body = { success: true, failed: 0 };
      return { status: 200, headers: { 'Content-Type': ['application/json'] }, bodyBase64: Buffer.from(JSON.stringify(body)).toString('base64') };
    },
  }), async () => {
    const cfg = { platform: 'codex2api', url: 'https://auth.example.com', adminKey: 'k1' };
    assert.deepEqual(generateOAuthAuthURL(cfg), { authUrl: 'https://auth.example.com/cb?state=s1', sessionId: 'sid', state: 's1' });
    assert.equal(exchangeOAuthCallback(cfg, { sessionId: 'sid', callbackUrl: 'https://auth.example.com/cb?code=c1&state=s1', expectedState: 's1' }).id, 9);
    assert.equal(listAccounts(cfg).length, 1);
    assert.ok(Array.isArray(listAccountGroups(cfg)));
    assert.doesNotThrow(() => updateAccount(cfg, 9, { groupIds: [1] }));
    assert.doesNotThrow(() => deleteAccount(cfg, 9));
    assert.ok(calls.length >= 6);
  });
});

test('platform client regression contracts cover status, Sub2API fields, state, and no-op deletion', async () => {
  const cfg = { platform: 'sub2api', url: 'https://auth.example.com', adminKey: 'k1' };
  let importBody: any;
  await withMockAm(mockStateHandlers(new Map(), {
    'http.request': (params) => {
      const requestParams = params as any;
      const url = String(requestParams.url);
      const body = requestParams.bodyBase64 ? JSON.parse(Buffer.from(String(requestParams.bodyBase64), 'base64').toString()) : {};
      if (typeof body.content === 'string') importBody = JSON.parse(body.content);
      if (url.includes('generate-auth-url')) return { status: 200, headers: { 'Content-Type': ['application/json'] }, bodyBase64: Buffer.from(JSON.stringify({ code: 0, data: { auth_url: 'https://auth.example.com/cb', session_id: 'sid', state: 's1' } })).toString('base64') };
      if (url.includes('exchange-code')) return { status: 200, headers: { 'Content-Type': ['application/json'] }, bodyBase64: Buffer.from(JSON.stringify({ code: 0, data: { access_token: 'a', refresh_token: 'r', id_token: 'i', email: 'u@example.com', chatgpt_account_id: 'ca', chatgpt_user_id: 'cu', organization_id: 'org', plan_type: 'pro', client_id: 'cid', auth_mode: 'oauth', subscription_expires_at: '2030-01-01T00:00:00Z', privacy_mode: 'private', expires_at: 1893456000, chatgpt_account_is_fedramp: true } })).toString('base64') };
      if (url.includes('/accounts/import/codex-session')) { return { status: 200, headers: { 'Content-Type': ['application/json'] }, bodyBase64: Buffer.from(JSON.stringify({ code: 0, data: { items: [{ account_id: 7 }], total: 3 } })).toString('base64') }; }
      if (url.includes('create-from-codex-pat')) return { status: 200, headers: { 'Content-Type': ['application/json'] }, bodyBase64: Buffer.from(JSON.stringify({ code: 0, data: { message: 'created' } })).toString('base64') };
      return { status: 200, headers: { 'Content-Type': ['application/json'] }, bodyBase64: Buffer.from('{}').toString('base64') };
    },
  }), async () => {
    assert.throws(() => generateOAuthAuthURL(cfg), /auth platform auth_url is missing state/);
    const out = exchangeOAuthCallback(cfg, { sessionId: 'sid', callbackUrl: 'https://auth.example.com/cb?code=c1&state=s1' });
    assert.equal(out.id, 7);
    assert.equal(importBody.expires_at, '2030-01-01T00:00:00Z');
    assert.equal(importBody.chatgpt_account_is_fedramp, true);
    assert.equal(importBody.chatgpt_user_id, 'cu');
    assert.doesNotThrow(() => deleteAccount(cfg, 0));
  });
  await withMockAm(mockStateHandlers(new Map(), { 'http.request': () => ({ status: 502, headers: { 'Content-Type': ['text/html'] }, bodyBase64: Buffer.from('<html>Bad Gateway</html>').toString('base64') }) }), async () => {
    assert.throws(() => listAccounts(cfg), /auth platform HTTP 502: <html>Bad Gateway<\/html>/);
  });
});


test('moduleConfigFromTask supports nested Go tasks and flat configs for runtime platform actions', async () => {
  const nested: any = { id: 't1', module: 'OpenAI', config: { account: { source: 'oauth_platform' }, module: { authPlatform: 'codex2api', authPlatformUrl: 'https://auth.example.com', authPlatformAdminKey: 'k1', authPlatformAccountFilterMode: 'include', authPlatformAccountStatusFilters: ['abnormal'], authPlatformAccountGroupIds: ['7'], authPlatformBannedActions: [], authPlatformBannedGroupIds: [], authPlatformAuthSuccessActions: [], authPlatformAuthSuccessGroupIds: [] } } };
  assert.equal((moduleConfigFromTask(nested) as any).authPlatform, 'codex2api');
  assert.deepEqual(authPlatformConfigForTask(nested), { platform: 'codex2api', url: 'https://auth.example.com', adminKey: 'k1' });
  assert.deepEqual(platformGroupIdsForTask(nested, 'authPlatformAccountGroupIds'), [7]);
  assert.deepEqual(platformActionListForTask(nested, 'authPlatformBannedActions'), []);
  const flat: any = { module: { authPlatform: 'codex2api', authPlatformUrl: 'https://auth.example.com', authPlatformAdminKey: 'k1' } };
  assert.equal(authPlatformConfigForTask(flat).platform, 'codex2api');
  await withMockAm(mockStateHandlers(new Map(), { 'http.request': () => ({ status: 200, headers: { 'Content-Type': ['application/json'] }, bodyBase64: Buffer.from(JSON.stringify({ accounts: [] })).toString('base64') }) }), async () => {
    const rt = new OpenAIRuntimeSession({ task: nested, nodeId: 'platform' });
    const out = executePlatformAccountProcessing(rt);
    assert.equal(out.status, 'complete');
    const resolved = executeTargetWorkspacePlatformAccountResolve(rt);
    assert.equal(resolved.status, 'complete');
    rt.close();
  });
});

test('batch 1 helpers: validateLinkModuleConfig, maskVerificationCode, redactPaymentLogUrl', () => {
  assert.doesNotThrow(() => validateLinkModuleConfig({ country: 'US', attempts: 2, proxyMode: 'fixed' }));
  assert.throws(() => validateLinkModuleConfig({ country: 'ZZ_INVALID', attempts: 1 }));

  assert.equal(maskVerificationCode('123456'), '***56');
  assert.equal(maskVerificationCode('42'), '***');
  assert.equal(maskVerificationCode('   '), '-');

  assert.equal(
    redactPaymentLogUrl('https://checkout.stripe.com/c/pay/cs_live_a1b2c3d4?foo=bar#secret'),
    'https://checkout.stripe.com/c/pay/[redacted]',
  );
  assert.equal(
    redactPaymentLogUrl('https://chatgpt.com/checkout/oaics_xyz789?token=1#frag'),
    'https://chatgpt.com/checkout/[redacted]',
  );
  assert.equal(redactPaymentLogUrl('not-a-url'), '[redacted-url]');
});

test('batch 1 registration success short-circuits phone verification and rejects unknown landing pages', async () => {
  await withMockAm(mockStateHandlers(new Map()), async () => {
    const rt = new OpenAIRuntimeSession({ task: { id: 't-reg' }, nodeId: 'reg-success' });
    rt.setAccountBinding({
      pool: 'outlook',
      total: 1,
      account: { id: 'acc-reg', pool: 'outlook', email: 'r@outlook.com', status: 'normal', pluginData: {} },
    });

    const failOut = registrationFailureOutcome(rt, new Error('generic landing boom'));
    assert.equal(failOut.status, 'failed');
    assert.equal(failOut.signal, undefined);

    let ensured = false;
    let refreshed = false;
    const phoneOut = completeRegistrationSuccessOutcome(rt, {
      runLanding: () => OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED,
      ensureSession: () => {
        ensured = true;
      },
      persistRefreshDays: () => {
        refreshed = true;
      },
    });
    assert.equal(phoneOut.status, 'complete');
    assert.equal(phoneOut.signal, OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED);
    assert.equal(ensured, false);
    assert.equal(refreshed, false);

    const okOut = completeRegistrationSuccessOutcome(rt, {
      runLanding: () => '',
      ensureSession: () => {
        ensured = true;
      },
      persistRefreshDays: () => {
        refreshed = true;
      },
    });
    assert.equal(okOut.status, 'complete');
    assert.equal(ensured, true);
    assert.equal(refreshed, true);
    rt.close();
  });

  const makeProbe = (url: string, text = 'Ready') =>
    ({
      snapshot: {
        url,
        title: 'OpenAI',
        text,
        lowerText: text.toLowerCase(),
        readyState: 'complete',
        pendingUrl: '',
      },
      elements: [],
    }) as any;

  assert.equal(isBrowserRegistrationSuccessLandingProbe(makeProbe('https://example.com/weird')), false);
  assert.equal(
    isBrowserRegistrationSuccessLandingProbe(makeProbe('https://chatgpt.com/', 'Log in or sign up')),
    false,
  );
  assert.equal(isBrowserRegistrationSuccessLandingProbe(makeProbe('https://chatgpt.com/', 'Ready')), true);
  assert.equal(
    isBrowserRegistrationSuccessLandingProbe(makeProbe('https://chatgpt.com/api/auth/callback/openai?code=1')),
    true,
  );
  assert.equal(
    isBrowserRegistrationSuccessLandingProbe(makeProbe('https://auth.openai.com/add-phone')),
    true,
  );
});

test('executeComplete isolates persistence errors from proxy and account lease releases', async () => {
  const released: string[] = [];
  await withMockAm(
    mockStateHandlers(new Map(), {
      'runtime.setLastProxy': () => {
        throw new Error('last-proxy-fail');
      },
      'accountPool.setPluginData': () => {
        throw new Error('plugin-data-fail');
      },
      'proxy.releaseLease': () => {
        released.push('proxy.releaseLease');
        return {};
      },
      'proxy.releaseTask': () => {
        released.push('proxy.releaseTask');
        return {};
      },
      'accountPool.releaseTaskAccounts': () => {
        released.push('accountPool.releaseTaskAccounts');
        return {};
      },
    }),
    async () => {
      const rt = new OpenAIRuntimeSession({
        task: { id: 't-clean', executionId: 't-clean' },
        nodeId: 'complete',
      });
      rt.setAccountBinding({
        pool: 'outlook',
        total: 1,
        account: { id: 'acc-c', pool: 'outlook', email: 'c@outlook.com', status: 'normal', pluginData: {} },
      });
      rt.setProxy({ enabled: true, source: 'resin', identity: 'id-1', host: '127.0.0.1', port: 8080 } as any);
      const out = executeComplete(rt);
      assert.equal(out.status, 'failed');
      assert.ok(String(out.resultMessage).includes('last-proxy-fail'));
      assert.ok(String(out.resultMessage).includes('plugin-data-fail'));
      assert.deepEqual(released, ['proxy.releaseLease', 'proxy.releaseTask', 'accountPool.releaseTaskAccounts']);
      rt.close();
    },
  );
});
