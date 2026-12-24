import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { withMockAm } from '@am/sdk/testing';
import type { FlowTransition } from '@am/sdk';
import type { TaskConfig } from '@am/compat';
import {
  ACCOUNT_FIELD_FIRST_LOGIN_IP,
  ACCOUNT_FIELD_LAST_LOGIN_IP,
  DEFAULT_TOKEN_EXPIRY_DAYS,
  DEFAULT_TOKEN_REFRESH_ADVANCE_DAYS,
  HANDLER_OUTLOOK_REAUTHORIZE_EXCHANGE,
  HANDLER_OUTLOOK_REFRESH_TOKEN,
  HANDLER_OUTLOOK_TOKEN_CHECK,
  MICROSOFT_AUTHORIZE_ENDPOINT,
  MICROSOFT_REAUTHORIZATION_REDIRECT_URI,
  MICROSOFT_REAUTHORIZATION_SCOPES,
  MICROSOFT_TOKEN_ENDPOINT,
  MODULE_MICROSOFT,
  MODULE_SETTING_OUTLOOK_ALIAS_RECOVERY_DOMAIN,
  MODULE_SETTING_TOKEN_EXPIRY_DAYS,
  MODULE_SETTING_TOKEN_REFRESH_ADVANCE_DAYS,
  NODE_OUTLOOK_REAUTHORIZE_COMPLETE,
  NODE_OUTLOOK_REAUTHORIZE_CONSENT,
  NODE_OUTLOOK_REAUTHORIZE_FILL_EMAIL,
  NODE_OUTLOOK_REAUTHORIZE_FILL_PASSWORD,
  NODE_OUTLOOK_REAUTHORIZE_KEEP_SIGNED_IN,
  NODE_OUTLOOK_REAUTHORIZE_VERIFY_IDENTITY,
  PAGE,
  SIGNAL_OUTLOOK_REAUTHORIZE_ACCOUNT_DELETED,
  SIGNAL_OUTLOOK_REAUTHORIZE_CALLBACK_READY,
  SIGNAL_OUTLOOK_REAUTHORIZE_EMAIL_REQUIRED,
  WORKFLOW_OUTLOOK_AUTO_REFRESH_TOKEN,
  WORKFLOW_OUTLOOK_CREATE_ALIAS,
  WORKFLOW_OUTLOOK_REAUTHORIZE,
  WORKFLOW_OUTLOOK_TOKEN_CHECK,
  buildMicrosoftAuthorizationURL,
  exchangeMicrosoftAuthorizationCode,
  isEligibleOutlookAliasParent,
  microsoftAuthorizationCodeFromURL,
  microsoftAuthorizationURLForAccount,
  microsoftPlugin,
  outlookAliasAddError,
  outlookAliasEmailFromLocalPart,
  outlookReauthorizeCodeFromProbe,
  outlookReauthorizeErrorFromProbe,
  outlookReauthorizeExternalRecoveryDomain,
  OutlookExternalRecoveryDeletedError,
  outlookReauthorizePageForProbe,
  outlookSignInPageForProbe,
  reauthorizeOutlookAccountWithCode,
} from '../src/index.ts';

function encodeUTF8Base64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

describe('microsoft plugin describe & config', () => {
  it('exposes manifest with http capability and js runtime', () => {
    const manifestPath = path.resolve(import.meta.dirname, '../manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      id: string;
      runtime: string;
      entry: string;
      audience: string;
      capabilities: string[];
    };
    assert.equal(manifest.id, 'microsoft');
    assert.equal(manifest.runtime, 'js');
    assert.equal(manifest.entry, 'plugin.js');
    assert.equal(manifest.audience, 'all');
    assert.ok(manifest.capabilities.includes('http'));
    assert.ok(manifest.capabilities.includes('accountPool'));
    assert.ok(manifest.capabilities.includes('mail'));
  });

  it('describes 1 module, 4 workflows, 20 nodes, and 2 outlook account fields', () => {
    const desc = microsoftPlugin.describe();
    assert.equal(desc.modules?.length, 1);
    assert.equal(desc.modules?.[0].id, MODULE_MICROSOFT);
    assert.equal(desc.modules?.[0].defaultWorkflow, WORKFLOW_OUTLOOK_AUTO_REFRESH_TOKEN);
    assert.equal(desc.workflows?.length, 4);
    assert.equal(desc.nodes?.length, 20);
    assert.equal(desc.accountFields?.length, 2);
    assert.deepEqual(
      desc.accountFields?.map((f) => f.key),
      [ACCOUNT_FIELD_FIRST_LOGIN_IP, ACCOUNT_FIELD_LAST_LOGIN_IP],
    );

    const reauthWf = desc.workflows?.find((w) => w.id === WORKFLOW_OUTLOOK_REAUTHORIZE);
    assert.ok(reauthWf);
    assert.equal(reauthWf.executionKind, 'browser');
    const transitions = (reauthWf.transitions ?? []) as FlowTransition[];
    assert.ok(
      transitions.some(
        (t) =>
          t.from === NODE_OUTLOOK_REAUTHORIZE_VERIFY_IDENTITY &&
          t.signal === SIGNAL_OUTLOOK_REAUTHORIZE_ACCOUNT_DELETED &&
          t.to === NODE_OUTLOOK_REAUTHORIZE_COMPLETE &&
          t.intent === 'jump',
      ),
    );
    const consentRestart = transitions.find(
      (t) =>
        t.from === NODE_OUTLOOK_REAUTHORIZE_CONSENT &&
        t.signal === SIGNAL_OUTLOOK_REAUTHORIZE_EMAIL_REQUIRED,
    );
    assert.equal(consentRestart?.intent, 'retry');
    assert.deepEqual(consentRestart?.resetNodeIds, [
      NODE_OUTLOOK_REAUTHORIZE_FILL_EMAIL,
      NODE_OUTLOOK_REAUTHORIZE_FILL_PASSWORD,
      NODE_OUTLOOK_REAUTHORIZE_VERIFY_IDENTITY,
      NODE_OUTLOOK_REAUTHORIZE_KEEP_SIGNED_IN,
      NODE_OUTLOOK_REAUTHORIZE_CONSENT,
    ]);
  });

  it('normalizes defaults and validates workflow account source constraints', () => {
    const def = microsoftPlugin.defaultConfig!({ moduleId: MODULE_MICROSOFT }) as { config: TaskConfig };
    assert.equal(def.config.module[MODULE_SETTING_TOKEN_EXPIRY_DAYS], DEFAULT_TOKEN_EXPIRY_DAYS);
    assert.equal(
      def.config.module[MODULE_SETTING_TOKEN_REFRESH_ADVANCE_DAYS],
      DEFAULT_TOKEN_REFRESH_ADVANCE_DAYS,
    );

    const aliasNorm = microsoftPlugin.normalizeConfig!({
      moduleId: MODULE_MICROSOFT,
      config: {
        runtime: { workflow: WORKFLOW_OUTLOOK_CREATE_ALIAS, executionRange: 'full' },
        module: { [MODULE_SETTING_OUTLOOK_ALIAS_RECOVERY_DOMAIN]: ' EXAMPLE.COM ' },
      },
    }) as { config: TaskConfig };
    assert.equal(aliasNorm.config.account?.source, 'outlook');
    assert.equal(
      aliasNorm.config.module[MODULE_SETTING_OUTLOOK_ALIAS_RECOVERY_DOMAIN],
      'example.com',
    );
    assert.doesNotThrow(() =>
      microsoftPlugin.validateConfig!({ moduleId: MODULE_MICROSOFT, config: aliasNorm.config }),
    );

    assert.throws(
      () =>
        microsoftPlugin.validateConfig!({
          moduleId: MODULE_MICROSOFT,
          config: {
            runtime: { workflow: WORKFLOW_OUTLOOK_CREATE_ALIAS, executionRange: 'full' },
            account: { source: 'google' },
            module: {},
          },
        }),
      /仅支持 Outlook 母账号池/,
    );

    const reauthNorm = microsoftPlugin.normalizeConfig!({
      moduleId: MODULE_MICROSOFT,
      config: {
        runtime: { workflow: WORKFLOW_OUTLOOK_REAUTHORIZE, executionRange: 'full' },
        module: {},
      },
    }) as { config: TaskConfig };
    assert.deepEqual(reauthNorm.config.account?.statusFilters, ['invalid']);

    const req = microsoftPlugin.runtimeRequirements!({
      moduleId: MODULE_MICROSOFT,
      config: {
        runtime: { workflow: WORKFLOW_OUTLOOK_TOKEN_CHECK, executionRange: 'full' },
        module: {},
      },
    }) as { requirements: Record<string, unknown> };
    assert.deepEqual(req.requirements, { accountPool: true, mail: true });
  });
});

it('task identity helpers require execution, worker, and parent identities', async () => {
  const runtime = await import('../src/runtime.ts');
  const request = {} as Parameters<typeof runtime.taskExecutionID>[0];
  assert.throws(() => runtime.taskExecutionID(request), /missing required task identity: executionId/);
  assert.throws(() => runtime.taskWorkerID(request), /missing required task identity: workerId/);
  assert.throws(() => runtime.parentTaskID(request), /missing required task identity: parentTaskId/);
});

describe('outlook OAuth URL, callback parsing, HTTP exchange & persistence', () => {
  it('constructs exact Microsoft consumers authorize URL', () => {
    const authUrl = buildMicrosoftAuthorizationURL({ clientId: '9e5f94bc-e8a4-4e73-b8be-63364c29d753' });
    const parsed = new URL(authUrl);
    assert.equal(`${parsed.origin}${parsed.pathname}`, MICROSOFT_AUTHORIZE_ENDPOINT);
    assert.equal(parsed.searchParams.get('client_id'), '9e5f94bc-e8a4-4e73-b8be-63364c29d753');
    assert.equal(parsed.searchParams.get('response_type'), 'code');
    assert.equal(parsed.searchParams.get('redirect_uri'), MICROSOFT_REAUTHORIZATION_REDIRECT_URI);
    assert.equal(parsed.searchParams.get('scope'), MICROSOFT_REAUTHORIZATION_SCOPES);
    assert.equal(parsed.searchParams.get('response_mode'), 'query');
  });

  it('resolves account client_id from listOutlookAccounts for authorization URL', async () => {
    await withMockAm(
      {
        'accountPool.listOutlookAccounts': () => [
          {
            id: 'acc-1',
            pool: 'outlook',
            email: 'owner@outlook.com',
            clientId: 'cid-outlook-1',
            status: 'invalid',
          },
        ],
      },
      () => {
        const res = microsoftAuthorizationURLForAccount('acc-1', 'owner@outlook.com');
        assert.equal(res.clientId, 'cid-outlook-1');
        assert.ok(res.authorizeUrl.includes('client_id=cid-outlook-1'));
      },
    );
  });

  it('extracts code or throws OAuth error from nativeclient callback URL', () => {
    assert.deepEqual(
      microsoftAuthorizationCodeFromURL('https://login.microsoftonline.com/common/oauth2/nativeclient/?code=M.C501_CODE&state=1'),
      { code: 'M.C501_CODE', found: true },
    );
    assert.deepEqual(microsoftAuthorizationCodeFromURL('https://account.live.com/'), {
      code: '',
      found: false,
    });
    assert.throws(
      () =>
        microsoftAuthorizationCodeFromURL(
          'https://login.microsoftonline.com/common/oauth2/nativeclient?error=server_error&error_description=Temporary%20error',
        ),
      /server_error.*Temporary error/,
    );
  });

  it('prefers latest callback URL with outcome over stale error in navigation history', () => {
    const probe = {
      url: 'https://login.microsoftonline.com/common/wrongplace',
      title: 'Wrong place',
      readyState: 'complete',
      text: '',
      lowerText: '',
      navigationHistory: [
        'https://login.microsoftonline.com/common/oauth2/nativeclient?error=old_err',
        'https://login.microsoftonline.com/common/oauth2/nativeclient?code=FRESH_CODE',
      ],
    };
    assert.deepEqual(outlookReauthorizeCodeFromProbe(probe), { code: 'FRESH_CODE', found: true });
    assert.equal(outlookReauthorizeErrorFromProbe(probe), null);
  });

  it('exchanges authorization code via am.http.request and persists via accountPool.updateOutlookToken', async () => {
    const calls: Array<{ url: string; body?: string; update?: unknown }> = [];
    await withMockAm(
      {
        'http.request': (params) => {
          const req = params as { url?: string; body?: string };
          calls.push({ url: String(req.url ?? ''), body: String(req.body ?? '') });
          return {
            status: 200,
            headers: { 'Content-Type': ['application/json'] },
            finalUrl: MICROSOFT_TOKEN_ENDPOINT,
            bodyBase64: encodeUTF8Base64(
              JSON.stringify({
                refresh_token: 'M.R3_NEW_REFRESH',
                access_token: 'ACCESS_123',
              }),
            ),
          };
        },
        'accountPool.listOutlookAccounts': () => [
          {
            id: 'acc-9',
            pool: 'outlook',
            email: 'u9@outlook.com',
            clientId: 'cid-9',
            status: 'invalid',
          },
        ],
        'accountPool.updateOutlookToken': (params) => {
          calls.push({ url: 'updateOutlookToken', update: params });
          return { updated: true };
        },
        'runtime.stateGet': (params) => {
          const key = (params as { key?: string }).key;
          if (key === 'microsoft.runtime.account_record') {
            return {
              value: JSON.stringify({ id: 'acc-9', pool: 'outlook', email: 'u9@outlook.com' }),
              exists: true,
            };
          }
          if (key === 'microsoft.outlook_reauthorize.code') {
            return { value: 'AUTH_CODE_9', exists: true };
          }
          return { value: '', exists: false };
        },
        'runtime.stateSet': () => undefined,
      },
      () => {
        const outcome = microsoftPlugin.executeNode!({
          task: {
            id: 'task-reauth',
            moduleId: MODULE_MICROSOFT,
            config: { runtime: { workflow: WORKFLOW_OUTLOOK_REAUTHORIZE, executionRange: 'full' }, module: {} },
          },
          nodeId: 'outlook-reauthorize-exchange',
          handler: HANDLER_OUTLOOK_REAUTHORIZE_EXCHANGE,
          input: {},
          stepOutputs: {},
        });
        assert.equal(outcome.status, 'complete');
        assert.equal((outcome.data as { email: string }).email, 'u9@outlook.com');

        assert.equal(calls.length, 2);
        assert.equal(calls[0].url, MICROSOFT_TOKEN_ENDPOINT);
        const postedForm = new URLSearchParams(calls[0].body);
        assert.equal(postedForm.get('client_id'), 'cid-9');
        assert.equal(postedForm.get('grant_type'), 'authorization_code');
        assert.equal(postedForm.get('code'), 'AUTH_CODE_9');
        assert.equal(postedForm.get('redirect_uri'), MICROSOFT_REAUTHORIZATION_REDIRECT_URI);
        assert.equal(postedForm.get('scope'), MICROSOFT_REAUTHORIZATION_SCOPES);

        assert.deepEqual(calls[1].update, {
          ref: { pool: 'outlook', id: 'acc-9' },
          refreshToken: 'M.R3_NEW_REFRESH',
        });
      },
    );
  });

  it('rejects token exchange without refresh_token and preserves http error details', async () => {
    await withMockAm(
      {
        'http.request': () => ({
          status: 400,
          headers: {},
          finalUrl: MICROSOFT_TOKEN_ENDPOINT,
          bodyBase64: encodeUTF8Base64(
            JSON.stringify({ error: 'invalid_grant', error_description: 'Code expired' }),
          ),
        }),
      },
      () => {
        assert.throws(
          () => exchangeMicrosoftAuthorizationCode({ clientId: 'cid', code: 'bad-code' }),
          /invalid_grant.*Code expired/,
        );
      },
    );

    await withMockAm(
      {
        'http.request': () => ({
          status: 200,
          headers: {},
          finalUrl: MICROSOFT_TOKEN_ENDPOINT,
          bodyBase64: encodeUTF8Base64(JSON.stringify({ access_token: 'only-access' })),
        }),
      },
      () => {
        assert.throws(
          () => exchangeMicrosoftAuthorizationCode({ clientId: 'cid', code: 'ok-code' }),
          /offline_access/,
        );
      },
    );

    await withMockAm(
      {
        'accountPool.listOutlookAccounts': () => [],
      },
      () => {
        assert.throws(
          () =>
            reauthorizeOutlookAccountWithCode({
              account: { pool: 'outlook', id: 'missing', email: 'missing@outlook.com' },
              authorizationCode: 'code',
            }),
          /缺少 client_id/,
        );
      },
    );
  });
});

describe('outlook refresh token, token check & alias helpers', () => {
  it('deletes account before verification submission when recovery domain is external', async () => {
    const calls: string[] = [];
    await withMockAm(
      {
        'runtime.stateGet': (params) => {
          const key = String((params as { key?: string }).key ?? '');
          if (key === 'microsoft.runtime.account_record') return { value: JSON.stringify({ id: 'out-1', pool: 'outlook', email: '{{EMAIL_microsoft1}}', status: 'invalid' }), exists: true };
          if (key === 'microsoft.runtime.browser_node') return { value: JSON.stringify({ id: 'browser-1' }), exists: true };
          return { value: '', exists: false };
        },
        'runtime.stateSet': () => undefined,
        'runtime.now': () => ({ unixMs: 1_700_000_000_000 }),
        'accountPool.listCloudflareDomains': () => ({ domains: ['internal.example'] }),
        'accountPool.deleteOutlookWithAliases': (params) => { calls.push(String((params as { accountId: string }).accountId)); return { deleted: true, deletedAliases: 3 }; },
        'browser.getState': () => ({ url: 'https://login.live.com/verify', title: 'Verify your email', readyState: 'complete', text: 'Verify your email. To verify this is your email, enter it below. The correct email starts with x***@external.example', navigationHistory: [] }),
      },
      () => {
        const outcome = microsoftPlugin.executeNode!({ task: { id: 't-delete-1', moduleId: MODULE_MICROSOFT, config: { runtime: { workflow: WORKFLOW_OUTLOOK_REAUTHORIZE, executionRange: 'full' }, module: {} } }, handler: 'microsoft.outlook.reauthorize.verify_identity', input: {}, stepOutputs: {} });
        assert.equal(outcome.status, 'complete');
        assert.equal(outcome.signal, SIGNAL_OUTLOOK_REAUTHORIZE_ACCOUNT_DELETED);
        assert.deepEqual(outcome.data, { email: '{{EMAIL_microsoft1}}', recoveryDomain: 'external.example', deletedAliases: 3 });
        assert.deepEqual(calls, ['out-1']);
      },
    );
  });

  it('maps post-submit verification mismatch to the external recovery deletion signal', () => {
    const probe = { url: 'https://login.live.com/verify', title: 'Verify', readyState: 'complete', text: 'The correct email starts with x***@external.example', lowerText: 'the correct email starts with x***@external.example', navigationHistory: [] };
    const match = outlookReauthorizeExternalRecoveryDomain(probe, ['internal.example'], '{{EMAIL_microsoft2}}');
    assert.deepEqual(match, { domain: 'external.example', external: true });
    const control = new OutlookExternalRecoveryDeletedError({ email: '{{EMAIL_microsoft2}}', recoveryDomain: match.domain, deletedAliases: 2 });
    assert.equal(control.name, 'OutlookExternalRecoveryDeletedError');
    assert.equal(SIGNAL_OUTLOOK_REAUTHORIZE_ACCOUNT_DELETED, 'outlook_reauthorize_account_deleted');
  });

  it('keeps internal Cloudflare recovery domains and reports no external match', () => {
    const probe = { url: '', title: '', readyState: 'complete', text: 'The correct email starts with x***@internal.example', lowerText: 'the correct email starts with x***@internal.example', navigationHistory: [] };
    assert.deepEqual(outlookReauthorizeExternalRecoveryDomain(probe, ['internal.example'], '{{EMAIL_microsoft3}}'), { domain: '', external: false });
  });

  it('continues the normal flow when Cloudflare domains are empty or unconfigured', async () => {
    const probe = { url: '', title: '', readyState: 'complete', text: 'The correct email starts with x***@external.example', lowerText: 'the correct email starts with x***@external.example', navigationHistory: [] };
    assert.deepEqual(outlookReauthorizeExternalRecoveryDomain(probe, [], '{{EMAIL_microsoft4}}'), { domain: '', external: false });
    const deleteCalls: string[] = [];
    const fillCalls: unknown[] = [];
    await withMockAm(
      {
        'runtime.stateGet': (params) => {
          const key = String((params as { key?: string }).key ?? '');
          if (key === 'microsoft.runtime.account_record') {
            return { value: JSON.stringify({ id: 'out-unconf', pool: 'outlook', email: 'user@outlook.com', recoveryEmail: 'rec@external.example', status: 'invalid' }), exists: true };
          }
          if (key === 'microsoft.runtime.browser_node') return { value: JSON.stringify({ id: 'browser-1' }), exists: true };
          return { value: '', exists: false };
        },
        'runtime.stateSet': () => undefined,
        'runtime.now': () => ({ unixMs: 1_700_000_000_000 }),
        'accountPool.listOutlookAccounts': () => [
          { id: 'out-unconf', pool: 'outlook', email: 'user@outlook.com', recoveryEmail: 'rec@external.example', status: 'invalid' },
        ],
        'accountPool.listCloudflareDomains': () => {
          throw new Error('cloudflare domains are not configured');
        },
        'accountPool.deleteOutlookWithAliases': (params) => {
          deleteCalls.push(String((params as { accountId: string }).accountId));
          return { deleted: true, deletedAliases: 0 };
        },
        'browser.getState': () => ({
          url: 'https://login.live.com/verify',
          title: 'Verify your email',
          readyState: 'complete',
          text: 'Verify your email. To verify this is your email, enter it below. The correct email starts with x***@external.example',
          navigationHistory: [],
        }),
        'browser.fill': (params) => {
          fillCalls.push(params);
          return {};
        },
        'browser.click': () => {
          throw new Error('STOP_AFTER_SEND_ATTEMPT');
        },
      },
      () => {
        const outcome = microsoftPlugin.executeNode!({
          task: { id: 't-unconf', moduleId: MODULE_MICROSOFT, config: { runtime: { workflow: WORKFLOW_OUTLOOK_REAUTHORIZE, executionRange: 'full' }, module: {} } },
          handler: 'microsoft.outlook.reauthorize.verify_identity',
          input: {},
          stepOutputs: {},
        });
        assert.deepEqual(deleteCalls, []);
        assert.equal(fillCalls.length, 1);
        assert.notEqual(outcome.signal, SIGNAL_OUTLOOK_REAUTHORIZE_ACCOUNT_DELETED);
      },
    );
  });
  it('refreshes due Outlook accounts and detects rotation vs unchanged', async () => {
    const nowMs = Date.UTC(2026, 5, 15, 0, 0, 0);
    const dayMs = 24 * 60 * 60 * 1000;
    let listCallCount = 0;

    await withMockAm(
      {
        'runtime.now': () => ({ unixMs: nowMs, timezone: 'UTC' }),
        'accountPool.listOutlookAccounts': () => {
          listCallCount += 1;
          return [
            {
              id: 'fresh',
              pool: 'outlook',
              email: 'fresh@outlook.com',
              clientId: 'cid',
              token: 'rt-fresh',
              tokenRefreshedAt: nowMs - 5 * dayMs,
            },
            {
              id: 'rotated',
              pool: 'outlook',
              email: 'rotated@outlook.com',
              clientId: 'cid',
              token: listCallCount === 1 ? 'rt-old' : 'rt-new',
              tokenRefreshedAt: listCallCount === 1 ? nowMs - 25 * dayMs : nowMs,
            },
            {
              id: 'unchanged',
              pool: 'outlook',
              email: 'unchanged@outlook.com',
              clientId: 'cid',
              token: 'rt-same',
              tokenRefreshedAt: nowMs - 24 * dayMs,
            },
          ];
        },
        'mail.listMessages': () => [],
      },
      () => {
        const outcome = microsoftPlugin.executeNode!({
          task: {
            id: 't-refresh',
            moduleId: MODULE_MICROSOFT,
            config: {
              runtime: { workflow: WORKFLOW_OUTLOOK_AUTO_REFRESH_TOKEN, executionRange: 'full' },
              module: {
                [MODULE_SETTING_TOKEN_EXPIRY_DAYS]: 30,
                [MODULE_SETTING_TOKEN_REFRESH_ADVANCE_DAYS]: 7,
              },
            },
          },
          nodeId: 'outlook-refresh-token',
          handler: HANDLER_OUTLOOK_REFRESH_TOKEN,
          input: {},
          stepOutputs: {},
        });
        assert.equal(outcome.status, 'complete');
        assert.deepEqual(outcome.data, {
          scanned: 3,
          due: 2,
          refreshed: 1,
          unchanged: 1,
          failed: 0,
        });
      },
    );
  });

  it('distinguishes valid, mail_unavailable invalid, and transient failures in token check', async () => {
    await withMockAm(
      {
        'accountPool.listAccounts': () => [
          { id: '1', pool: 'outlook', email: 'ok@outlook.com', status: 'normal' },
          { id: '2', pool: 'outlook', email: 'bad@outlook.com', status: 'normal' },
        ],
        'mail.listMessages': (params) => {
          const ref = ((params as { query?: { accountRef?: { id?: string } } }).query?.accountRef) ?? {};
          if (ref.id === '2') {
            throw new Error('account_mail_unavailable: invalid_grant');
          }
          return [];
        },
      },
      () => {
        const outcome = microsoftPlugin.executeNode!({
          task: {
            id: 't-check',
            moduleId: MODULE_MICROSOFT,
            config: {
              runtime: { workflow: WORKFLOW_OUTLOOK_TOKEN_CHECK, executionRange: 'full' },
              account: { source: 'outlook' },
              module: {},
            },
          },
          nodeId: 'outlook-token-check',
          handler: HANDLER_OUTLOOK_TOKEN_CHECK,
          input: {},
          stepOutputs: {},
        });
        assert.equal(outcome.status, 'complete');
        assert.deepEqual(outcome.data, {
          scanned: 2,
          valid: 1,
          invalid: 1,
          failed: 0,
        });
      },
    );
  });

  it('classifies Outlook sign-in, alias, consent pages and external recovery domain cleanly', () => {
    assert.equal(
      outlookSignInPageForProbe({
        url: 'https://account.live.com/AddAssocId',
        title: 'Add an alias',
        readyState: 'complete',
        text: 'Create a new email address and add it as a username',
        lowerText: '',
        navigationHistory: [],
      }),
      PAGE.ADD_ALIAS,
    );
    assert.equal(
      outlookAliasAddError({
        url: 'https://account.live.com/AddAssocId',
        title: '',
        readyState: 'complete',
        text: 'This email address is already taken. Please try another.',
        lowerText: '',
        navigationHistory: [],
      }),
      'taken',
    );
    assert.equal(
      outlookReauthorizePageForProbe({
        url: 'https://account.live.com/Consent/Update',
        title: 'Let this app access your info?',
        readyState: 'complete',
        text: 'Let this app access your info? Thunderbird needs your permission to read mail',
        lowerText: '',
        navigationHistory: [],
      }),
      'consent',
    );
    assert.deepEqual(
      outlookReauthorizeExternalRecoveryDomain(
        {
          url: '',
          title: '',
          readyState: 'complete',
          text: 'Signed in as owner@outlook.com. The correct email starts with xk@external.example.com.',
          lowerText: '',
          navigationHistory: [],
        },
        ['recovery.example.com'],
        'owner@outlook.com',
      ),
      { domain: 'external.example.com', external: true },
    );

    const nowMs = Date.UTC(2026, 5, 15, 12, 0, 0);
    assert.equal(
      isEligibleOutlookAliasParent(
        {
          id: 'p1',
          pool: 'outlook',
          email: 'p1@outlook.com',
          clientId: '',
          recoveryEmail: '',
          aliasCount: 3,
          lastAliasGeneratedAt: nowMs - 25 * 3600 * 1000,
          token: '',
          tokenRefreshedAt: 0,
          status: 'normal',
        },
        nowMs,
      ),
      true,
    );
    assert.equal(outlookAliasEmailFromLocalPart('test_user01'), 'test_user01@outlook.com');
  });
});
