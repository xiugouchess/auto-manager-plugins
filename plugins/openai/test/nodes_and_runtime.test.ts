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
  executeComplete,
  setPersonalAccessTokenState,
  setPersonalWorkspaceId,
} from '../src/runtime.ts';

function toBase64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

function makeFakeJwt(accountId: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: accountId } }),
  ).toString('base64url');
  return `${header}.${payload}.sig`;
}

function mockStateHandlers(stateMap = new Map<string, string>(), extra: MockHandlers = {}): MockHandlers {
  return {
    'runtime.log': () => ({}),
    'runtime.logEvent': () => ({}),
    'runtime.reportIssue': () => ({}),
    'runtime.setRunAccount': () => ({}),
    'runtime.setRunProxy': () => ({}),
    'runtime.setLastProxy': () => ({}),
    'runtime.addSummaryCounter': () => ({}),
    'runtime.now': () => ({ unixMs: 1_720_000_000_000, offsetMinutes: 0, zoneName: 'UTC' }),
    'runtime.stateGet': (params) => {
      const key = String((params as { key?: string })?.key ?? '');
      return stateMap.has(key) ? { value: stateMap.get(key)!, exists: true } : { value: '', exists: false };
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
    <html data-build="prod-abcdef012345">
      <head><script src="/cdn/sentinel.js" data-build="prod-abcdef012345"></script></head>
      <body>
        <form action="/sso/submit" method="POST">
          <input type="hidden" name="csrf_token" value="tok_123" />
          <input type="text" name="email" value="test@example.com" />
        </form>
        <form action="/acc1"><button name="session_id" value="sess-first">other@example.com</button></form>
        <form action="/acc2"><button name="session_id" value="sess-match">Target User (target@example.com)</button></form>
        <label><input type="radio" name="workspace_id" value="ws-personal" kind="personal" /> Personal Workspace</label>
        <button type="submit" name="workspace_id" value="ws-team-1">Acme Corp</button>
      </body>
    </html>
  `;
  const forms = protocolHtmlForms(html);
  assert.equal(forms.length, 3);
  assert.equal(forms[0].values.get('csrf_token'), 'tok_123');
  assert.equal(forms[0].values.get('email'), 'test@example.com');

  assert.equal(protocolAccountChoiceSessionId(html, 'target@example.com'), 'sess-match');

  const wsOpts = protocolWorkspaceOptions(html);
  assert.equal(wsOpts.length, 2);
  const selected = selectLoginWorkspace(wsOpts);
  assert.equal(selected.selection.id, 'ws-personal');
  assert.equal(selected.selection.personal, true);

  const sentinelDoc = sentinelDocumentContextFromHtml('https://chatgpt.com/', html);
  assert.equal(sentinelDoc.documentBuild, 'prod-abcdef012345');
  assert.equal(sentinelDoc.scripts[0].src, 'https://chatgpt.com/cdn/sentinel.js');
});

test('free_refresh_days classifies 7d vs 30d usage windows and handles 401 as AT_INVALID', async () => {
  assert.equal(longestWhamResetAfter({ reset_after_seconds: 100 }, { reset_after_seconds: 700_000 }), 700_000);
  assert.equal(
    freeRefreshDaysFromUsage({ plan_type: 'free', rate_limit: { primary_window: { reset_after_seconds: 86400 } } }),
    ACCOUNT_FREE_REFRESH_DAYS_7D,
  );
  assert.equal(
    freeRefreshDaysFromUsage({ plan_type: 'free', rate_limit: { primary_window: { reset_after_seconds: 8 * 86400 } } }),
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
            ? JSON.stringify({ plan_type: 'free', rate_limit: { primary_window: { reset_after_seconds: 864000 } } })
            : JSON.stringify({ detail: 'Unauthorized' }),
        ),
      }),
    }),
    async () => {
      const rt = new OpenAIRuntimeSession({ task: { id: 'task-frd' }, nodeId: 'free-refresh-days' });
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
        values: { [ACCOUNT_FIELD_FREE_REFRESH_DAYS]: ACCOUNT_FREE_REFRESH_DAYS_30D },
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
    messagesContainAccessDeactivatedNotice([{ id: 'm1', subject: `Notice: ${ACCESS_DEACTIVATED_SUBJECT}` }]),
    true,
  );
  assert.equal(messagesContainAccessDeactivatedNotice([{ id: 'm2', subject: 'Welcome to OpenAI' }]), false);

  const stateMap = new Map<string, string>();
  const pluginUpdates: Array<{ values: Record<string, string> }> = [];
  const deletedPlatformIds: number[] = [];

  await withMockAm(
    mockStateHandlers(stateMap, {
      'accountPool.listAccounts': () => [
        { id: 'acc-in-use', pool: 'outlook', email: 'busy@outlook.com', status: 'normal', pluginData: {} },
        {
          id: 'acc-free',
          pool: 'outlook',
          email: 'deact@outlook.com',
          status: 'normal',
          pluginData: {
            [TASK_TYPE_OPENAI]: { [ACCOUNT_FIELD_REGISTRATION_STATUS]: ACCOUNT_REGISTRATION_BANNED },
          },
        },
      ],
      'accountPool.claimAccount': (params) => {
        const p = params as { request?: { accountRef?: { id?: string } }; accountRef?: { id?: string } };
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
      'mail.listMessages': () => [{ id: 'msg-1', subject: ACCESS_DEACTIVATED_SUBJECT }],
      'platformApi.listAccounts': () => [
        { id: 101, email: 'deact@outlook.com', status: 'error', groupIds: [7] },
        { id: 102, email: 'healthy@outlook.com', status: 'normal', groupIds: [7] },
      ],
      'platformApi.deleteAccount': (params) => {
        deletedPlatformIds.push(Number((params as { accountId?: number })?.accountId));
        return {};
      },
    }),
    async () => {
      const rt = new OpenAIRuntimeSession({
        task: {
          id: 'task-deact-1',
          account: { source: 'outlook' },
          authPlatform: {
            platform: 'codex2api',
            url: 'https://auth.example.com',
            adminKey: 'adm-key',
            accountFilterMode: 'include',
            accountStatusFilters: ['abnormal'],
            accountGroupIds: ['7'],
          },
          module: {},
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
      assert.equal(pluginUpdates[0].values[ACCOUNT_FIELD_DEACTIVATION_CHECK_STATUS], ACCOUNT_DEACTIVATION_CHECK_BANNED);
      assert.equal(pluginUpdates[0].values[ACCOUNT_FIELD_REGISTRATION_STATUS], ACCOUNT_REGISTRATION_BANNED);

      // Next select sees acc-free is processed and acc-in-use still fails claim -> exhausted signal
      const secondSelect = executeSelectDeactivatedCheckAccount(rt);
      assert.equal(secondSelect.status, 'complete');
      assert.equal(secondSelect.signal, OPENAI_SIGNAL_NO_DEACTIVATED_CHECK_ACCOUNT);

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
