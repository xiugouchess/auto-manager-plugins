import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { withMockAm } from '@am/sdk/testing';
import {
  HANDLER_ANY_KEEPALIVE,
  HANDLER_ANY_KEEPALIVE_DONE,
  HANDLER_BORING_CLOUD_CHECK,
  HANDLER_BORING_CLOUD_COMPLETE,
  HANDLER_CASA_CHECKIN,
  HANDLER_CASA_COMPLETE,
  HANDLER_KEYRUO_COMPLETE,
  HANDLER_KEYRUO_CREATE_API_KEYS,
  HANDLER_KEYRUO_INITIALIZE,
  HANDLER_KEYRUO_PERSIST,
  HANDLER_KEYRUO_PUSH_SUB2API,
  HANDLER_KEYRUO_REGISTER,
  KEYRUO_ACCOUNT_FIELD_CLAUDE_KEY,
  KEYRUO_ACCOUNT_FIELD_OPENAI_KEY,
  KEYRUO_ACCOUNT_FIELD_REGISTRATION_STATUS,
  KEYRUO_ACCOUNT_PLUGIN_ID,
  KEYRUO_REGISTRATION_FAILED,
  KEYRUO_REGISTRATION_REGISTERED,
  MODULE_PUBLIC_WELFARE_AUTOMATION,
  MODULE_SETTING_ANY_KEEPALIVE_AGENT,
  MODULE_SETTING_ANY_KEEPALIVE_API_KEY,
  MODULE_SETTING_ANY_KEEPALIVE_MESSAGES,
  MODULE_SETTING_ANY_KEEPALIVE_MODEL,
  MODULE_SETTING_ANY_KEEPALIVE_PLATFORM_URL,
  MODULE_SETTING_ANY_KEEPALIVE_SESSION_MODE,
  MODULE_SETTING_BORING_CLOUD_ACCESS_HASH,
  MODULE_SETTING_BORING_CLOUD_PANEL_URL,
  MODULE_SETTING_BORING_CLOUD_SITE_DOMAIN,
  MODULE_SETTING_CASA_EMAIL,
  MODULE_SETTING_CASA_PASSWORD,
  MODULE_SETTING_CHECKIN_PLAN_MODE,
  MODULE_SETTING_KEYRUO_PASSWORD,
  MODULE_SETTING_KEYRUO_SUB2API_ENABLED,
  MODULE_SETTING_KEYRUO_SUB2API_PROXY_ID,
  MODULE_SETTING_LINUXDO_LOGIN_METHOD,
  MODULE_SETTING_LINUXDO_PASSWORD,
  MODULE_SETTING_LINUXDO_USERNAME,
  NODE_ANY_KEEPALIVE_DONE,
  NODE_BORING_CLOUD_COMPLETE,
  NODE_CASA_CHECKIN,
  NODE_CASA_COMPLETE,
  NODE_KEYRUO_COMPLETE,
  WORKFLOW_ANY_KEEPALIVE,
  WORKFLOW_BORING_CLOUD_CHECK,
  WORKFLOW_CASA_CHECKIN,
  WORKFLOW_KEYRUO_REGISTRATION,
  publicWelfarePlugin,
} from '../src/index.ts';
import { resolveAnyKeepAliveProfile } from '../src/nodes/any_keepalive_adapters.ts';
import { consumeAnyKeepAliveResponseText } from '../src/nodes/any_keepalive.ts';
import {
  ANY_KEEPALIVE_SESSION_TOKEN_LIMIT,
  AnyKeepAliveConversation,
} from '../src/nodes/any_keepalive_session.ts';
import {
  normalizeBoringCloudPanelURL,
  normalizeBoringCloudTargetURL,
} from '../src/nodes/boring_cloud.ts';
import { formatCasaUSD } from '../src/nodes/casa_checkin.ts';
import {
  generateKeyruoPassword,
  generateKeyruoShortID,
  keyruoMatchTargetGroups,
} from '../src/nodes/keyruo.ts';
import {
  chatflowsBadgeState,
  classifyChatflowsLoginLanding,
  isChatflowsAuthExpiredMessage,
  cialloFirstBalanceAmount,
  parseChatflowsCheckInSnapshot,
  runAnyTimeLeadingZeroBits,
  solveRunAnyTimePow,
  submitAnyRouterPasswordLogin,
} from '../src/nodes/checkin_sites.ts';
import {
  DEFAULT_TURNSTILE_CLICK_METHOD,
  classifyTurnstileFrameText,
  isTurnstileInspectionRetryable,
  quotaCurrency,
  solveFullPageTurnstileChallenge,
  turnstileFrameSnapshot,
  turnstilePhaseMessage,
} from '../src/nodes/browser_helpers.ts';
import {
  authorizeLinuxDoOAuth,
  classifyLinuxDoOAuth,
  loginLinuxDo,
} from '../src/nodes/linuxdo_auth.ts';
import { handleSiteError } from '../src/runtime.ts';

function toBase64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

describe('public_welfare_automation workflows and pure logic', () => {
  it('validates SSE/JSON responses and rotates persistent any_keepalive conversation at 100K tokens', async () => {
    const sse = [
      'event: response.created',
      'data: {"type":"response.created","response":{"id":"resp_1"}}',
      '',
      'event: response.output_item.done',
      'data: {"type":"response.output_item.done","output_index":0,"item":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"OK"}]}}',
      '',
      'event: response.completed',
      'data: {"type":"response.completed","response":{"id":"resp_1","status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"OK"}]}],"usage":{"total_tokens":100500}}}',
      '',
    ].join('\n');

    const profile = resolveAnyKeepAliveProfile({
      platformUrl: 'https://relay.example.com',
      model: 'gpt-5.4',
      agent: 'codex_cli_rs/0.116.0',
      claude1M: false,
    });

    const parsed = consumeAnyKeepAliveResponseText(sse, profile.adapter, false);
    assert.equal(parsed.replayable, true);
    assert.equal(parsed.totalTokens, 100_500);
    assert.equal(parsed.assistantItems.length, 1);

    assert.throws(() =>
      consumeAnyKeepAliveResponseText(
        'event: response.created\ndata: {"type":"response.created"}\n\n',
        profile.adapter,
        false,
      ),
    );

    const pd: Record<string, unknown> = {};
    await withMockAm(
      {
        'runtime.now': () => ({ unixMs: 1_700_000_000_000 }),
        'crypto.hash': (p) => {
          const params = p as { data?: string };
          return {
            algorithm: 'sha256',
            digest: crypto.createHash('sha256').update(params.data ?? '').digest('hex'),
            encoding: 'hex',
          };
        },
        'crypto.randomBytes': (p) => {
          const size = (p as { size?: number }).size ?? 16;
          return { data: crypto.randomBytes(size).toString('hex'), encoding: 'hex', size };
        },
        'persistentData.get': () => pd,
        'persistentData.update': (p) => {
          const set = (p as { set?: Record<string, unknown> }).set ?? {};
          Object.assign(pd, set);
          return pd;
        },
      },
      () => {
        const conv = AnyKeepAliveConversation.prepare(profile, 'sk-1', 'persistent');
        assert.equal(conv.persistent, true);
        assert.equal(conv.state.generation, 1);
        const oldSession = conv.state.sessionId;
        const commit = conv.commit(profile, 'ping', parsed);
        assert.equal(commit.tokenCount, 100_500);
        assert.ok(ANY_KEEPALIVE_SESSION_TOKEN_LIMIT === 100_000);
        assert.equal(commit.rotated, true);
        assert.equal(conv.state.generation, 2);
        assert.notEqual(conv.state.sessionId, oldSession);
      },
    );
  });

  it('executes any_keepalive workflow end-to-end under mock am', async () => {
    const state = new Map<string, string>();
    const pd: Record<string, unknown> = {};
    await withMockAm(
      {
        'runtime.now': () => ({ unixMs: 1_700_000_000_000 }),
        'runtime.stateGet': (p) => {
          const key = (p as { key: string }).key;
          return { value: state.get(key) ?? '', exists: state.has(key) };
        },
        'runtime.stateSet': (p) => {
          const { key, value } = p as { key: string; value: string };
          state.set(key, value);
          return {};
        },
        'runtime.logEvent': () => ({}),
        'crypto.hash': (p) => ({
          algorithm: 'sha256',
          digest: crypto.createHash('sha256').update((p as { data?: string }).data ?? '').digest('hex'),
          encoding: 'hex',
        }),
        'crypto.randomBytes': (p) => {
          const size = (p as { size?: number }).size ?? 16;
          return { data: crypto.randomBytes(size).toString('hex'), encoding: 'hex', size };
        },
        'persistentData.get': () => pd,
        'persistentData.update': (p) => {
          Object.assign(pd, (p as { set?: Record<string, unknown> }).set ?? {});
          return pd;
        },
        'http.request': () => ({
          status: 200,
          headers: { 'content-type': ['text/event-stream'] },
          finalUrl: 'https://relay.example.com/v1/responses',
          bodyBase64: toBase64(
            [
              'event: response.output_item.done',
              'data: {"type":"response.output_item.done","output_index":0,"item":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"pong"}]}}',
              '',
              'event: response.completed',
              'data: {"type":"response.completed","response":{"id":"r1","status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"pong"}]}],"usage":{"total_tokens":42}}}',
              '',
            ].join('\n'),
          ),
        }),
      },
      () => {
        const task = {
          id: 't-keepalive',
          executionId: 'e-1',
          workerId: 'w-1',
          moduleId: MODULE_PUBLIC_WELFARE_AUTOMATION,
          config: {
            runtime: { workflow: WORKFLOW_ANY_KEEPALIVE },
            proxy: { source: 'none' },
            module: {
              [MODULE_SETTING_ANY_KEEPALIVE_PLATFORM_URL]: 'https://relay.example.com',
              [MODULE_SETTING_ANY_KEEPALIVE_API_KEY]: 'sk-live-1',
              [MODULE_SETTING_ANY_KEEPALIVE_MODEL]: 'gpt-5.4',
              [MODULE_SETTING_ANY_KEEPALIVE_AGENT]: 'codex_cli_rs/0.116.0',
              [MODULE_SETTING_ANY_KEEPALIVE_SESSION_MODE]: 'persistent',
              [MODULE_SETTING_ANY_KEEPALIVE_MESSAGES]: 'hello',
            },
          },
          runtime: { nodes: [] },
        };
        const out1 = publicWelfarePlugin.executeNode?.({
          handler: HANDLER_ANY_KEEPALIVE,
          nodeId: 'any-keepalive',
          task,
        });
        assert.equal(out1?.status, 'complete');

        const out2 = publicWelfarePlugin.executeNode?.({
          handler: HANDLER_ANY_KEEPALIVE_DONE,
          nodeId: NODE_ANY_KEEPALIVE_DONE,
          task,
        });
        assert.equal(out2?.resultCode, 'success');
      },
    );
  });

  it('normalizes boring_cloud URLs and executes check + complete flow', async () => {
    assert.equal(normalizeBoringCloudTargetURL('sub.example.com/path'), 'https://sub.example.com/path');
    assert.equal(normalizeBoringCloudPanelURL('https://panel.example.com/'), 'https://panel.example.com');

    const state = new Map<string, string>();
    await withMockAm(
      {
        'runtime.stateGet': (p) => {
          const key = (p as { key: string }).key;
          return { value: state.get(key) ?? '', exists: state.has(key) };
        },
        'runtime.stateSet': (p) => {
          const { key, value } = p as { key: string; value: string };
          state.set(key, value);
          return {};
        },
        'runtime.logEvent': () => ({}),
        'http.request': () => ({
          status: 200,
          headers: {},
          finalUrl: 'https://site.example.com',
          bodyBase64: toBase64('ok'),
        }),
      },
      () => {
        const task = {
          id: 't-boring',
          executionId: 'e-2',
          workerId: 'w-2',
          moduleId: MODULE_PUBLIC_WELFARE_AUTOMATION,
          config: {
            runtime: { workflow: WORKFLOW_BORING_CLOUD_CHECK },
            proxy: { source: 'none' },
            module: {
              [MODULE_SETTING_BORING_CLOUD_SITE_DOMAIN]: 'site.example.com',
              [MODULE_SETTING_BORING_CLOUD_PANEL_URL]: 'https://panel.example.com',
              [MODULE_SETTING_BORING_CLOUD_ACCESS_HASH]: 'hash-xyz',
            },
          },
          runtime: { nodes: [] },
        };
        const out1 = publicWelfarePlugin.executeNode?.({
          handler: HANDLER_BORING_CLOUD_CHECK,
          nodeId: 'boring-cloud-check',
          task,
        });
        assert.equal(out1?.status, 'complete');

        const out2 = publicWelfarePlugin.executeNode?.({
          handler: HANDLER_BORING_CLOUD_COMPLETE,
          nodeId: NODE_BORING_CLOUD_COMPLETE,
          task,
        });
        assert.equal(out2?.resultCode, 'success');
      },
    );
  });

  it('runs Keyruo helpers and full registration + Sub2API push pipeline', async () => {
    const state = new Map<string, string>();
    const pluginDataUpdates: Array<{ key: string; value: unknown }> = [];
    const sub2apiRequests: Array<{ url: string; body: unknown }> = [];

    await withMockAm(
      {
        'runtime.stateGet': (p) => {
          const key = (p as { key: string }).key;
          return { value: state.get(key) ?? '', exists: state.has(key) };
        },
        'runtime.stateSet': (p) => {
          const { key, value } = p as { key: string; value: string };
          state.set(key, value);
          return {};
        },
        'runtime.setRunAccount': () => ({}),
        'runtime.now': () => ({ unixMs: 1_700_000_000_000 }),
        'crypto.randomBytes': (p) => {
          const size = (p as { size?: number }).size ?? 4;
          return { data: crypto.randomBytes(size).toString('hex'), encoding: 'hex', size };
        },
        'accountPool.resolvePool': () => ({
          account: {
            id: 'g-1',
            pool: 'google',
            email: 'alice@example.com',
            pluginData: {},
          },
        }),
        'accountPool.setPluginData': (p) => {
          const req = p as { values?: Record<string, string> };
          for (const [k, v] of Object.entries(req.values ?? {})) {
            pluginDataUpdates.push({ key: k, value: v });
          }
          return {};
        },
        'accountPool.releaseTaskAccounts': () => ({}),
        'webSession.prepare': () => ({ snapshot: {} }),
        'webSession.save': () => ({}),
        'protocol.open': () => ({ handle: 'proto-1' }),
        'protocol.close': () => ({}),
        'protocol.snapshot': () => ({ snapshot: { cookies: [] } }),
        'protocol.replaceWebSession': () => ({}),
        'protocol.request': (p) => {
          const req = p as { url?: string };
          if (req.url?.endsWith('/api/v1/auth/register')) {
            return {
              status: 200,
              bodyBase64: toBase64(JSON.stringify({ code: 0, data: { access_token: 'tok-abc' } })),
            };
          }
          if (req.url?.endsWith('/api/v1/groups/available')) {
            return {
              status: 200,
              bodyBase64: toBase64(
                JSON.stringify({
                  code: 0,
                  data: [
                    { id: 101, name: 'OpenAI Default', platform: 'openai', status: 'active' },
                    { id: 202, name: 'Claude Default', platform: 'anthropic', status: 'active' },
                  ],
                }),
              ),
            };
          }
          if (req.url?.endsWith('/api/v1/keys')) {
            const body = JSON.parse(String((p as { body?: string }).body ?? '{}')) as { name?: string };
            return {
              status: 200,
              bodyBase64: toBase64(
                JSON.stringify({
                  code: 0,
                  data: {
                    key: body.name === 'openai' ? 'sk-keyruo-openai' : 'sk-keyruo-claude',
                  },
                }),
              ),
            };
          }
          return { status: 404, bodyBase64: toBase64('{}') };
        },
        'http.request': (p) => {
          const req = p as { url?: string; body?: string };
          sub2apiRequests.push({ url: req.url ?? '', body: JSON.parse(req.body ?? '{}') });
          if (req.url?.includes('/admin/accounts/batch')) {
            return {
              status: 200,
              headers: {},
              finalUrl: req.url,
              bodyBase64: toBase64(
                JSON.stringify({
                  code: 0,
                  data: {
                    success: 2,
                    failed: 0,
                    results: [
                      { id: 7001, name: 'keyruo-test', success: true },
                      { id: 7002, name: 'keyruo-test', success: true },
                    ],
                  },
                }),
              ),
            };
          }
          return {
            status: 200,
            headers: {},
            finalUrl: req.url ?? '',
            bodyBase64: toBase64(JSON.stringify({ code: 0, data: { failed: 0 } })),
          };
        },
      },
      () => {
        const pwd = generateKeyruoPassword();
        assert.equal(pwd.length, 16);
        assert.match(generateKeyruoShortID(), /^[a-z][a-z0-9]{7,9}$/);
        const matched = keyruoMatchTargetGroups([
          { id: 1, name: 'OAI', platform: 'openai', status: 'active' },
          { id: 2, name: 'ANT', platform: 'anthropic', status: 'active' },
        ]);
        assert.equal(matched.openai.id, 1);
        assert.equal(matched.claude.id, 2);

        const task = {
          id: 't-keyruo',
          executionId: 'e-k',
          workerId: 'w-k',
          moduleId: MODULE_PUBLIC_WELFARE_AUTOMATION,
          config: {
            runtime: { workflow: WORKFLOW_KEYRUO_REGISTRATION },
            account: { source: 'google', accountSelectionMode: 'auto' },
            proxy: { source: 'none' },
            authPlatform: { url: 'https://sub2api.example.com', adminKey: 'admin-key' },
            module: {
              [MODULE_SETTING_KEYRUO_PASSWORD]: 'Passw0rd123!',
              [MODULE_SETTING_KEYRUO_SUB2API_ENABLED]: 'true',
              [MODULE_SETTING_KEYRUO_SUB2API_PROXY_ID]: '12',
            },
          },
          runtime: { nodes: [] },
        };

        for (const handler of [
          HANDLER_KEYRUO_INITIALIZE,
          HANDLER_KEYRUO_REGISTER,
          HANDLER_KEYRUO_CREATE_API_KEYS,
          HANDLER_KEYRUO_PERSIST,
          HANDLER_KEYRUO_PUSH_SUB2API,
        ]) {
          const res = publicWelfarePlugin.executeNode?.({ handler, nodeId: 'n', task });
          assert.equal(res?.status, 'complete', `${handler} failed: ${res?.resultMessage}`);
        }
        const done = publicWelfarePlugin.executeNode?.({
          handler: HANDLER_KEYRUO_COMPLETE,
          nodeId: NODE_KEYRUO_COMPLETE,
          task,
        });
        assert.equal(done?.resultCode, 'success');
        assert.ok(pluginDataUpdates.some((u) => u.key === KEYRUO_ACCOUNT_FIELD_OPENAI_KEY && u.value === 'sk-keyruo-openai'));
        assert.ok(pluginDataUpdates.some((u) => u.key === KEYRUO_ACCOUNT_FIELD_CLAUDE_KEY && u.value === 'sk-keyruo-claude'));
        assert.ok(pluginDataUpdates.some((u) => u.key === KEYRUO_ACCOUNT_FIELD_REGISTRATION_STATUS && u.value === KEYRUO_REGISTRATION_REGISTERED));
        assert.equal(sub2apiRequests.length, 2);

        // Also validate account marked failed if prior node failed
        const taskFailed = {
          ...task,
          runtime: { nodes: [{ id: 'keyruo-register', order: 1, status: 'failed', resultCode: 'failure', resultMessage: 'boom' }] },
        };
        const initFailed = publicWelfarePlugin.executeNode?.({
          handler: HANDLER_KEYRUO_INITIALIZE,
          nodeId: 'keyruo-initialize',
          task: taskFailed,
        });
        assert.equal(initFailed?.status, 'complete');
        const doneFailed = publicWelfarePlugin.executeNode?.({
          handler: HANDLER_KEYRUO_COMPLETE,
          nodeId: NODE_KEYRUO_COMPLETE,
          task: taskFailed,
        });
        assert.equal(doneFailed?.resultCode, 'failure');
        assert.ok(pluginDataUpdates.some((u) => u.key === KEYRUO_ACCOUNT_FIELD_REGISTRATION_STATUS && u.value === KEYRUO_REGISTRATION_FAILED));
        assert.ok(KEYRUO_ACCOUNT_PLUGIN_ID === 'keyruo');
      },
    );
  });

  it('executes Casa pure-HTTP protocol check-in workflow across fresh check-in, already checked-in, disabled, and auth failure', async () => {
    assert.equal(formatCasaUSD(12.345), '$12.35');
    assert.equal(formatCasaUSD(0.0025), '$0.0025');

    // 1. Fresh check-in flow: login -> GET status -> POST checkin -> GET me -> complete
    const calls: string[] = [];
    const state = new Map<string, string>();
    await withMockAm(
      {
        'runtime.stateGet': (p) => {
          const k = String((p as { key?: string }).key ?? '');
          return state.has(k) ? { exists: true, value: state.get(k) } : { exists: false };
        },
        'runtime.stateSet': (p) => {
          const req = p as { key?: string; value?: string };
          state.set(String(req.key ?? ''), String(req.value ?? ''));
          return {};
        },
        'http.request': (p) => {
          const req = p as {
            method?: string;
            url?: string;
            headers?: Record<string, string>;
            body?: string;
          };
          calls.push(`${req.method} ${req.url}`);
          if (req.method === 'POST' && req.url === 'https://apikey.casa/api/v1/auth/login') {
            const body = JSON.parse(String(req.body ?? '{}')) as { email?: string; password?: string };
            assert.equal(body.email, 'user@example.com');
            assert.equal(body.password, 'casa-secret');
            return {
              status: 200,
              headers: {},
              finalUrl: req.url,
              bodyBase64: toBase64(
                JSON.stringify({
                  code: 0,
                  message: 'success',
                  data: { access_token: 'jwt-token-1', user: { balance: 10 } },
                }),
              ),
            };
          }
          assert.equal(req.headers?.Authorization, 'Bearer jwt-token-1');
          if (req.method === 'GET' && req.url === 'https://apikey.casa/api/v1/redeem/checkin?timezone=Asia%2FShanghai') {
            return {
              status: 200,
              headers: {},
              finalUrl: req.url,
              bodyBase64: toBase64(
                JSON.stringify({ code: 0, message: 'success', data: { checked_in: false, reward: 1.5 } }),
              ),
            };
          }
          if (req.method === 'POST' && req.url === 'https://apikey.casa/api/v1/redeem/checkin') {
            return {
              status: 200,
              headers: {},
              finalUrl: req.url,
              bodyBase64: toBase64(
                JSON.stringify({ code: 0, message: 'success', data: { checked_in: true, reward: 1.5 } }),
              ),
            };
          }
          if (req.method === 'GET' && req.url === 'https://apikey.casa/api/v1/auth/me?timezone=Asia%2FShanghai') {
            return {
              status: 200,
              headers: {},
              finalUrl: req.url,
              bodyBase64: toBase64(
                JSON.stringify({ code: 0, message: 'success', data: { balance: 11.5 } }),
              ),
            };
          }
          throw new Error(`unexpected Casa HTTP request: ${req.method} ${req.url}`);
        },
      },
      (ctrl) => {
        const task = {
          id: 't-casa-1',
          executionId: 'e-c1',
          workerId: 'w-c1',
          moduleId: MODULE_PUBLIC_WELFARE_AUTOMATION,
          config: {
            runtime: { workflow: WORKFLOW_CASA_CHECKIN },
            proxy: { source: 'none' },
            module: {
              [MODULE_SETTING_CASA_EMAIL]: 'user@example.com',
              [MODULE_SETTING_CASA_PASSWORD]: 'casa-secret',
            },
          },
          runtime: { nodes: [] },
        };
        const res = publicWelfarePlugin.executeNode?.({
          handler: HANDLER_CASA_CHECKIN,
          nodeId: NODE_CASA_CHECKIN,
          task,
        });
        assert.equal(res?.status, 'complete');
        const done = publicWelfarePlugin.executeNode?.({
          handler: HANDLER_CASA_COMPLETE,
          nodeId: NODE_CASA_COMPLETE,
          task,
        });
        assert.equal(done?.resultCode, 'success');
        assert.ok(ctrl.logs.some((l) => l.message.includes('Casa 签到成功（奖励:$1.50），余额:$11.50')));
      },
    );
    assert.deepEqual(calls, [
      'POST https://apikey.casa/api/v1/auth/login',
      'GET https://apikey.casa/api/v1/redeem/checkin?timezone=Asia%2FShanghai',
      'POST https://apikey.casa/api/v1/redeem/checkin',
      'GET https://apikey.casa/api/v1/auth/me?timezone=Asia%2FShanghai',
    ]);

    // 2. Already checked in skips POST /redeem/checkin and succeeds cleanly.
    const alreadyCalls: string[] = [];
    await withMockAm(
      {
        'runtime.stateGet': () => ({ exists: false }),
        'runtime.stateSet': () => ({}),
        'http.request': (p) => {
          const req = p as { method?: string; url?: string };
          alreadyCalls.push(`${req.method} ${req.url}`);
          if (req.url?.includes('/auth/login')) {
            return {
              status: 200,
              headers: {},
              finalUrl: req.url,
              bodyBase64: toBase64(JSON.stringify({ code: 0, data: { access_token: 'tok-2' } })),
            };
          }
          if (req.url?.includes('/redeem/checkin')) {
            return {
              status: 200,
              headers: {},
              finalUrl: req.url,
              bodyBase64: toBase64(JSON.stringify({ code: 0, data: { checked_in: true, reward: 1.5 } })),
            };
          }
          return {
            status: 200,
            headers: {},
            finalUrl: req.url,
            bodyBase64: toBase64(JSON.stringify({ code: 0, data: { balance: 15.25 } })),
          };
        },
      },
      (ctrl) => {
        const res = publicWelfarePlugin.executeNode?.({
          handler: HANDLER_CASA_CHECKIN,
          nodeId: NODE_CASA_CHECKIN,
          task: {
            id: 't-casa-2',
            config: {
              runtime: { workflow: WORKFLOW_CASA_CHECKIN },
              proxy: { source: 'none' },
              module: {
                [MODULE_SETTING_CASA_EMAIL]: 'user@example.com',
                [MODULE_SETTING_CASA_PASSWORD]: 'casa-secret',
              },
            },
          },
        });
        assert.equal(res?.status, 'complete');
        assert.ok(ctrl.logs.some((l) => l.message.includes('Casa 今日已签到，余额:$15.25')));
      },
    );
    assert.equal(
      alreadyCalls.some((c) => c.startsWith('POST https://apikey.casa/api/v1/redeem/checkin')),
      false,
    );

    // 3. Disabled check-in (reward <= 0) and bad credentials fail cleanly with secret redaction.
    await withMockAm(
      {
        'runtime.stateGet': () => ({ exists: false }),
        'runtime.stateSet': () => ({}),
        'http.request': (p) => {
          const req = p as { url?: string };
          if (req.url?.includes('/auth/login')) {
            return {
              status: 200,
              headers: {},
              finalUrl: req.url,
              bodyBase64: toBase64(JSON.stringify({ code: 0, data: { access_token: 'tok-3' } })),
            };
          }
          return {
            status: 200,
            headers: {},
            finalUrl: req.url,
            bodyBase64: toBase64(JSON.stringify({ code: 0, data: { checked_in: false, reward: 0 } })),
          };
        },
      },
      () => {
        const res = publicWelfarePlugin.executeNode?.({
          handler: HANDLER_CASA_CHECKIN,
          nodeId: NODE_CASA_CHECKIN,
          task: {
            id: 't-casa-3',
            config: {
              runtime: { workflow: WORKFLOW_CASA_CHECKIN },
              proxy: { source: 'none' },
              module: {
                [MODULE_SETTING_CASA_EMAIL]: 'user@example.com',
                [MODULE_SETTING_CASA_PASSWORD]: 'casa-secret',
              },
            },
          },
        });
        assert.equal(res?.status, 'failed');
        assert.match(String(res?.resultMessage ?? ''), /每日签到暂未开启/);
      },
    );

    await withMockAm(
      {
        'runtime.stateGet': () => ({ exists: false }),
        'runtime.stateSet': () => ({}),
        'http.request': (p) => {
          const req = p as { url?: string };
          return {
            status: 401,
            headers: {},
            finalUrl: req.url,
            bodyBase64: toBase64(
              JSON.stringify({ code: 401, message: 'invalid credentials super-secret-pw' }),
            ),
          };
        },
      },
      () => {
        const res = publicWelfarePlugin.executeNode?.({
          handler: HANDLER_CASA_CHECKIN,
          nodeId: NODE_CASA_CHECKIN,
          task: {
            id: 't-casa-4',
            config: {
              runtime: { workflow: WORKFLOW_CASA_CHECKIN },
              proxy: { source: 'none' },
              module: {
                [MODULE_SETTING_CASA_EMAIL]: 'user@example.com',
                [MODULE_SETTING_CASA_PASSWORD]: 'super-secret-pw',
              },
            },
          },
        });
        assert.equal(res?.status, 'failed');
        assert.doesNotMatch(String(res?.resultMessage ?? ''), /super-secret-pw/);
        assert.match(String(res?.resultMessage ?? ''), /HTTP 401/);
      },
    );
  });

  it('solves RunAnyTime PoW, parses Ciallo/ChatFlows balances, and emits site_exception in plan mode', async () => {
    assert.equal(quotaCurrency(500_000, '500000'), '$1.00');
    assert.equal(cialloFirstBalanceAmount('当前余额 ¥12.50 元'), '¥12.50');
    assert.equal(runAnyTimeLeadingZeroBits(Uint8Array.from([0x00, 0x0f]), 12), true);
    assert.equal(runAnyTimeLeadingZeroBits(Uint8Array.from([0x00, 0x10]), 12), false);

    assert.deepEqual(chatflowsBadgeState('可签到'), { checkedIn: false, canCheckIn: true, known: true });
    assert.deepEqual(chatflowsBadgeState('本轮已签到'), { checkedIn: true, canCheckIn: false, known: true });
    assert.equal(isChatflowsAuthExpiredMessage('未登录或登录已过期'), true);
    assert.equal(isChatflowsAuthExpiredMessage('请先登录'), true);
    assert.equal(isChatflowsAuthExpiredMessage('签到成功'), false);

    const baseState = {
      title: 'Dashboard - ChatflowsAI',
      text: '',
      ready: true,
      readyState: 'complete',
      loading: false,
      pendingUrl: '',
      lastNavigationError: '',
      lastNavigationErrorUrl: '',
    };
    assert.equal(
      classifyChatflowsLoginLanding(
        { ...baseState, url: 'https://ai.chatflowsai.com/dashboard' },
        () => false,
        () => true,
        true,
      ),
      'session_refreshed',
    );
    assert.equal(
      classifyChatflowsLoginLanding(
        { ...baseState, url: 'https://ai.chatflowsai.com/admin/dashboard' },
        () => false,
        () => true,
        true,
      ),
      'session_refreshed',
    );
    assert.equal(
      classifyChatflowsLoginLanding(
        { ...baseState, url: 'https://ai.chatflowsai.com/dashboard' },
        () => false,
        () => true,
        false,
      ),
      'pending',
    );
    assert.equal(
      classifyChatflowsLoginLanding(
        { ...baseState, url: 'https://ai.chatflowsai.com/login' },
        () => true,
        () => false,
        true,
      ),
      'login_form',
    );
    assert.equal(
      classifyChatflowsLoginLanding(
        { ...baseState, url: 'https://ai.chatflowsai.com/dashboard', pendingUrl: 'https://ai.chatflowsai.com/login' },
        () => false,
        () => true,
        true,
      ),
      'pending',
    );
    assert.throws(() =>
      classifyChatflowsLoginLanding(
        {
          ...baseState,
          url: 'about:neterror',
          lastNavigationError: 'netReset',
          lastNavigationErrorUrl: 'https://ai.chatflowsai.com/login',
        },
        () => false,
        () => false,
        true,
      ),
    );

    const snap = parseChatflowsCheckInSnapshot({
      url: 'https://ai.chatflowsai.com/checkin/',
      elements: [
        { id: 'statusBadge', text: '可签到' },
        { id: 'btn', text: '立即签到', enabled: true },
        { id: 'balance', text: '$2.50' },
        { id: 'msg', text: '' },
      ],
    });
    assert.equal(snap.ready, true);
    assert.equal(snap.state.balance, '$2.50');

    await withMockAm(
      {
        'crypto.hash': (p) => ({
          algorithm: 'sha256',
          digest: crypto.createHash('sha256').update((p as { data?: string }).data ?? '').digest('hex'),
          encoding: 'hex',
        }),
      },
      () => {
        const nonce = solveRunAnyTimePow('prefix-1', 4);
        assert.equal(nonce.length, 8);
        const digestHex = crypto.createHash('sha256').update(`prefix-1${nonce}`).digest('hex');
        assert.ok(digestHex.startsWith('0'));

        const outcome = handleSiteError(
          {
            handler: 'h',
            task: {
              config: {
                runtime: { workflow: 'public_welfare_checkin' },
                module: { [MODULE_SETTING_CHECKIN_PLAN_MODE]: true },
              },
            },
          },
          new Error('站点暂时维护'),
        );
        assert.equal(outcome.signal, 'site_exception');
        assert.equal(outcome.resultCode, 'exception');
      },
    );
  });

  it('fills LinuxDo username and password before submitting and handles hCaptcha by plan mode vs manual signal', async () => {
    const actions: Array<string> = [];

    // 1. Password login fills username, dismisses autocomplete, fills password, verifies both fields, then clicks submit once.
    let usernameFillCalls = 0;
    const fieldValues = new Map<string, string>();
    await withMockAm(
      {
        'runtime.sleep': () => ({}),
        'browser.fill': (p) => {
          const req = p as { selector?: string; value?: string };
          const sel = String(req.selector ?? '');
          const val = String(req.value ?? '');
          actions.push(`fill:${sel}=${val}`);
          if (sel === '#login-account-name') {
            usernameFillCalls++;
            // Simulate first attempt dropping trailing characters (e.g. 'ali' instead of 'alice').
            const actual = usernameFillCalls === 1 ? val.slice(0, 3) : val;
            fieldValues.set(sel, actual);
            return { valueLength: actual.length };
          }
          fieldValues.set(sel, val);
          return { valueLength: val.length };
        },
        'browser.getElement': (p) => {
          const sel = String((p as { selector?: string }).selector ?? '');
          const actual = fieldValues.get(sel) ?? '';
          return {
            value: sel === '#login-account-password' ? '' : actual,
            valueLength: actual.length,
          };
        },
        'browser.executeAction': (p) => {
          const req = p as { commandType?: string; params?: { key?: string } };
          actions.push(`${req.commandType}:${req.params?.key ?? ''}`);
          return { result: { action: req.commandType } };
        },
        'browser.click': (p) => {
          const req = (p as { request?: { pattern?: string } }).request ?? {};
          actions.push(`click:${req.pattern}`);
          return { clicked: true };
        },
      },
      () => {
        loginLinuxDo(
          {
            handler: 'h',
            task: {
              config: {
                runtime: { workflow: 'public_welfare_checkin' },
                module: {
                  [MODULE_SETTING_LINUXDO_LOGIN_METHOD]: 'password',
                  [MODULE_SETTING_LINUXDO_USERNAME]: 'alice',
                  [MODULE_SETTING_LINUXDO_PASSWORD]: 'secret-pass',
                },
              },
            },
          },
          { id: 'node-1' },
        );
      },
    );
    assert.deepEqual(actions, [
      'fill:#login-account-name=alice',
      'press_key:Escape',
      'fill:#login-account-name=alice',
      'press_key:Escape',
      'fill:#login-account-password=secret-pass',
      'click:^(登录|登陆|Log in|Sign in)$',
    ]);

    // 2. Plan mode enabled: hCaptcha throws immediately without waiting for manual signal.
    let waitSignalCalls = 0;
    await withMockAm(
      {
        'runtime.now': () => ({ unixMs: 1_700_000_000_000 }),
        'browser.getState': () => ({
          url: 'https://linux.do/login',
          title: 'LINUX DO',
          text: '请完成人机验证',
          ready: true,
          readyState: 'complete',
          loading: false,
          pendingUrl: '',
          lastNavigationError: '',
          lastNavigationErrorUrl: '',
        }),
        'browser.executeAction': () => ({ result: { present: true, checked: false, token: '' } }),
        'browser.queryElements': () => ({ elements: [], url: 'https://linux.do/login' }),
        'runtime.waitSignal': () => {
          waitSignalCalls++;
          return { signal: 'continue' };
        },
      },
      () => {
        assert.throws(
          () =>
            authorizeLinuxDoOAuth(
              {
                handler: 'h',
                task: {
                  config: {
                    runtime: { workflow: 'public_welfare_checkin' },
                    module: {
                      [MODULE_SETTING_CHECKIN_PLAN_MODE]: true,
                      [MODULE_SETTING_LINUXDO_LOGIN_METHOD]: 'password',
                    },
                  },
                },
              },
              { id: 'node-1' },
              {
                targetName: 'AnyRouter',
                openAuthorization: () => {},
                authenticated: () => false,
              },
            ),
          /LinuxDo 出现人机验证，需要人工处理，计划模式不等待人工处理/,
        );
        assert.equal(waitSignalCalls, 0);
      },
    );

    // 3. Plan mode disabled: hCaptcha waits for manual submit_information (continue) signal, then finishes.
    let manualCompleted = false;
    waitSignalCalls = 0;
    await withMockAm(
      {
        'runtime.now': () => ({ unixMs: 1_700_000_000_000 }),
        'browser.getState': () => ({
          url: manualCompleted ? 'https://anyrouter.top/profile' : 'https://linux.do/login',
          title: manualCompleted ? 'AnyRouter' : 'LINUX DO',
          text: manualCompleted ? '' : '请完成人机验证',
          ready: true,
          readyState: 'complete',
          loading: false,
          pendingUrl: '',
          lastNavigationError: '',
          lastNavigationErrorUrl: '',
        }),
        'browser.executeAction': () => ({ result: { present: !manualCompleted, checked: false, token: '' } }),
        'browser.queryElements': () => ({ elements: [], url: manualCompleted ? 'https://anyrouter.top/profile' : 'https://linux.do/login' }),
        'runtime.waitSignal': () => {
          waitSignalCalls++;
          manualCompleted = true;
          return { signal: 'continue' };
        },
      },
      () => {
        authorizeLinuxDoOAuth(
          {
            handler: 'h',
            task: {
              config: {
                runtime: { workflow: 'public_welfare_checkin' },
                module: {
                  [MODULE_SETTING_CHECKIN_PLAN_MODE]: false,
                  [MODULE_SETTING_LINUXDO_LOGIN_METHOD]: 'password',
                },
              },
            },
          },
          { id: 'node-1' },
          {
            targetName: 'AnyRouter',
            openAuthorization: () => {},
            authenticated: (state) => state.url.includes('anyrouter.top/profile'),
          },
        );
        assert.equal(waitSignalCalls, 1);
      },
    );
  });

  it('waits for AnyRouter sign-in form, verifies username/password fill with Escape, and submits Sign in', async () => {
    let nowMs = 1_700_000_000_000;
    let queryCount = 0;
    const actions: string[] = [];
    const values = new Map<string, string>();
    let userFillAttempts = 0;

    await withMockAm(
      {
        'runtime.now': () => ({ unixMs: nowMs }),
        'runtime.sleep': (p) => {
          nowMs += Number((p as { ms?: number }).ms ?? 0);
          return {};
        },
        'browser.getState': () => ({
          url: 'https://anyrouter.top/sign-in',
          title: 'Any Router',
          text: 'Sign in',
          ready: true,
          readyState: 'interactive',
          loading: false,
          pendingUrl: '',
          lastNavigationError: '',
          lastNavigationErrorUrl: '',
        }),
        'browser.queryElements': () => {
          queryCount++;
          // Simulate SPA form mounting after first poll.
          const mounted = queryCount >= 2;
          return {
            elements: mounted ? [{ visible: true, enabled: true }] : [],
            url: 'https://anyrouter.top/sign-in',
          };
        },
        'browser.fill': (p) => {
          const req = p as { selector?: string; value?: string };
          const sel = String(req.selector ?? '');
          const val = String(req.value ?? '');
          actions.push(`fill:${sel}=${val}`);
          if (sel === 'input[name="username"]') {
            userFillAttempts++;
            const actual = userFillAttempts === 1 ? val.slice(0, 2) : val;
            values.set(sel, actual);
            return { valueLength: actual.length };
          }
          values.set(sel, val);
          return { valueLength: val.length };
        },
        'browser.executeAction': (p) => {
          const req = p as { commandType?: string; params?: { key?: string } };
          actions.push(`${req.commandType}:${req.params?.key ?? ''}`);
          return { result: { action: req.commandType } };
        },
        'browser.getElement': (p) => {
          const sel = String((p as { selector?: string }).selector ?? '');
          const actual = values.get(sel) ?? '';
          return {
            value: sel.includes('password') ? '' : actual,
            valueLength: actual.length,
          };
        },
        'browser.click': (p) => {
          const req = (p as { request?: { pattern?: string } }).request ?? {};
          actions.push(`click:${req.pattern}`);
          return { clicked: true };
        },
      },
      () => {
        submitAnyRouterPasswordLogin({ id: 'node-1' }, 'alice', 'secret-pass');
      },
    );

    assert.ok(queryCount >= 3, 'expected transition polling until form mounts');
    assert.deepEqual(actions, [
      'fill:input[name="username"]=alice',
      'press_key:Escape',
      'fill:input[name="username"]=alice',
      'press_key:Escape',
      'fill:input[name="password"][type="password"]=secret-pass',
      'click:(?i)^(sign\\s+in|登录|登陆)$',
    ]);
  });

  it('waits for LinuxDo login form hydration before refreshing and avoids duplicate submit while waiting for hCaptcha', async () => {
    // 1. Login page starts in interactive/login_pending for 20s before rendering the form;
    //    after submit, stays on login for 2 polls before hCaptcha modal opens.
    let nowMs = 1_700_000_000_000;
    const startMs = nowMs;
    let refreshCalls = 0;
    let submitCount = 0;
    let submittedAtMs = 0;
    const fillCalls: string[] = [];

    await withMockAm(
      {
        'runtime.now': () => ({ unixMs: nowMs }),
        'runtime.sleep': (p) => {
          const ms = Number((p as { ms?: number }).ms ?? 0);
          nowMs += ms;
          return {};
        },
        'browser.openURL': () => {
          refreshCalls++;
          return { ok: true };
        },
        'browser.getState': () => ({
          url: 'https://linux.do/login',
          title: '登录 - LINUX DO',
          text: '',
          ready: true,
          readyState: 'interactive',
          loading: false,
          pendingUrl: '',
          lastNavigationError: '',
          lastNavigationErrorUrl: '',
        }),
        'browser.executeAction': (p) => {
          const req = p as { commandType?: string; params?: { key?: string } };
          if (req.commandType === 'press_key') {
            fillCalls.push(`press_key:${req.params?.key ?? ''}`);
            return { result: { action: 'press_key' } };
          }
          const captchaVisible = submitCount > 0 && nowMs - submittedAtMs >= 1_400;
          return { result: { present: captchaVisible, checked: false, token: '' } };
        },
        'browser.queryElements': (p) => {
          const q = (p as { query?: { selector?: string; selectors?: string[] } }).query ?? {};
          const formRendered = nowMs - startMs >= 20_000;
          if (q.selector === '#login-account-name, #login-account-password') {
            return {
              elements: formRendered
                ? [
                    { selector: '#login-account-name', visible: true, enabled: true },
                    { selector: '#login-account-password', visible: true, enabled: true },
                  ]
                : [],
              url: 'https://linux.do/login',
            };
          }
          return { elements: [], url: 'https://linux.do/login' };
        },
        'browser.locateElement': () => ({
          found: true,
          clickable: true,
          x: 100,
          y: 100,
          width: 120,
          height: 32,
        }),
        'browser.fill': (p) => {
          const req = p as { selector?: string; value?: string };
          const sel = String(req.selector ?? '');
          const val = String(req.value ?? '');
          fillCalls.push(`${sel}=${val}`);
          return { valueLength: val.length };
        },
        'browser.getElement': (p) => {
          const sel = String((p as { selector?: string }).selector ?? '');
          if (sel === '#login-account-name') {
            return { value: 'alice', valueLength: 5 };
          }
          if (sel === '#login-account-password') {
            return { value: '', valueLength: 'secret-pass'.length };
          }
          return { value: '', valueLength: 0 };
        },
        'browser.click': () => {
          submitCount++;
          submittedAtMs = nowMs;
          return { clicked: true };
        },
      },
      () => {
        assert.throws(
          () =>
            authorizeLinuxDoOAuth(
              {
                handler: 'h',
                task: {
                  config: {
                    runtime: { workflow: 'public_welfare_checkin' },
                    module: {
                      [MODULE_SETTING_CHECKIN_PLAN_MODE]: true,
                      [MODULE_SETTING_LINUXDO_LOGIN_METHOD]: 'password',
                      [MODULE_SETTING_LINUXDO_USERNAME]: 'alice',
                      [MODULE_SETTING_LINUXDO_PASSWORD]: 'secret-pass',
                    },
                  },
                },
              },
              { id: 'node-1' },
              {
                targetName: 'AnyRouter',
                openAuthorization: () => {},
                authenticated: () => false,
              },
            ),
          /LinuxDo 出现人机验证，需要人工处理，计划模式不等待人工处理/,
        );
      },
    );
    assert.equal(refreshCalls, 0);
    assert.equal(submitCount, 1);
    assert.deepEqual(fillCalls, [
      '#login-account-name=alice',
      'press_key:Escape',
      '#login-account-password=secret-pass',
    ]);

    // 2. If login_pending genuinely times out for the full 45s window, refreshes once and
    //    only throws if it times out again for another 45s after refreshing.
    nowMs = 1_700_000_000_000;
    refreshCalls = 0;
    const refreshTimes: number[] = [];
    await withMockAm(
      {
        'runtime.now': () => ({ unixMs: nowMs }),
        'runtime.sleep': (p) => {
          const ms = Number((p as { ms?: number }).ms ?? 0);
          nowMs += ms;
          return {};
        },
        'browser.openURL': () => {
          refreshCalls++;
          refreshTimes.push(nowMs - 1_700_000_000_000);
          return { ok: true };
        },
        'browser.getState': () => ({
          url: 'https://linux.do/login',
          title: '登录 - LINUX DO',
          text: '',
          ready: true,
          readyState: 'complete',
          loading: false,
          pendingUrl: '',
          lastNavigationError: '',
          lastNavigationErrorUrl: '',
        }),
        'browser.executeAction': () => ({ result: { present: false, checked: false, token: '' } }),
        'browser.queryElements': () => ({ elements: [], url: 'https://linux.do/login' }),
      },
      () => {
        assert.throws(
          () =>
            authorizeLinuxDoOAuth(
              {
                handler: 'h',
                task: {
                  config: {
                    runtime: { workflow: 'public_welfare_checkin' },
                    module: {
                      [MODULE_SETTING_CHECKIN_PLAN_MODE]: true,
                      [MODULE_SETTING_LINUXDO_LOGIN_METHOD]: 'password',
                      [MODULE_SETTING_LINUXDO_USERNAME]: 'alice',
                      [MODULE_SETTING_LINUXDO_PASSWORD]: 'secret-pass',
                    },
                  },
                },
              },
              { id: 'node-1' },
              {
                targetName: 'AnyRouter',
                openAuthorization: () => {},
                authenticated: () => false,
              },
            ),
          /LinuxDo 登录页刷新后仍未渲染登录框/,
        );
      },
    );
    assert.equal(refreshCalls, 1);
    assert.ok(refreshTimes[0] >= 45_000, `expected >= 45000ms wait before refresh, got ${refreshTimes[0]}`);
    assert.ok(nowMs - 1_700_000_000_000 >= 90_000, 'expected full 45s wait after refresh before failing');
  });

  it('classifies Turnstile frames, defaults click method to native, and completes full-page challenge via pageReady without token', async () => {
    assert.equal(DEFAULT_TURNSTILE_CLICK_METHOD, 'native');
    assert.equal(turnstilePhaseMessage('page_ready', 1), '验证后的页面已就绪。');
    assert.equal(turnstilePhaseMessage('awaiting_transition', 2), '第2次点击已完成。');
    assert.equal(isTurnstileInspectionRetryable(new Error('Execution context was destroyed')), true);
    assert.equal(isTurnstileInspectionRetryable(new Error('Actor destroyed before query')), true);
    assert.equal(isTurnstileInspectionRetryable(new Error('permission denied')), false);

    assert.equal(classifyTurnstileFrameText('verify you are human', false).phase, 'ready');
    assert.equal(classifyTurnstileFrameText('verifying...', false).phase, 'verifying');
    assert.equal(classifyTurnstileFrameText('challenge failed', false).phase, 'rejected');
    assert.equal(classifyTurnstileFrameText('expired', false).phase, 'expired');

    const missingSnap = turnstileFrameSnapshot({ url: 'https://connect.linux.do/oauth2/authorize', frameCount: 0, frames: [] });
    assert.equal(missingSnap.phase, 'not_present');

    const invisibleSnap = turnstileFrameSnapshot({
      url: 'https://connect.linux.do/oauth2/authorize',
      frameCount: 1,
      frames: [
        {
          url: 'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/g/turnstile/f/ov2/av0/rch',
          readable: false,
          text: '',
          matchedSelectors: [],
          viewportWidth: 1,
          viewportHeight: 1,
          targetFound: false,
          targetSelector: '',
        },
      ],
    });
    assert.equal(invisibleSnap.invisible, true);
    assert.equal(invisibleSnap.phase, 'unreadable');

    const geomSnap = turnstileFrameSnapshot({
      url: 'https://connect.linux.do/oauth2/authorize',
      frameCount: 1,
      frames: [
        {
          url: 'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/g/turnstile/f/ov2/av0/rch',
          readable: false,
          text: '',
          matchedSelectors: [],
          viewportWidth: 300,
          viewportHeight: 65,
          targetFound: false,
          targetSelector: '',
        },
      ],
    });
    assert.equal(geomSnap.phase, 'ready');
    assert.equal(geomSnap.geometryDerived, true);
    assert.equal(geomSnap.invisible, false);

    // Full-page challenge: click native -> page reloads into LinuxDo OAuth authorize page
    // with no cf-turnstile-response token and 0 CF frames -> returns page_ready immediately.
    let nowMs = 1_700_000_000_000;
    let clicks = 0;
    let loadingReads = 0;
    const clickMethods: string[] = [];
    const phases: string[] = [];

    await withMockAm(
      {
        'runtime.now': () => ({ unixMs: nowMs }),
        'runtime.sleep': (p) => {
          const ms = Number((p as { ms?: number }).ms ?? 0);
          nowMs += ms;
          return { sleptMs: ms };
        },
        'browser.getState': () => {
          if (clicks > 0) {
            loadingReads++;
            return {
              url: 'https://connect.linux.do/oauth2/authorize?client_id=test',
              title: 'LINUX DO Connect',
              readyState: loadingReads === 1 ? 'loading' : 'complete',
              pendingUrl: '',
              lastNavigationError: '',
              lastNavigationErrorUrl: '',
              text: '允许',
            };
          }
          return {
            url: 'https://connect.linux.do/oauth2/authorize?client_id=test',
            title: 'Just a moment...',
            readyState: 'complete',
            pendingUrl: '',
            lastNavigationError: '',
            lastNavigationErrorUrl: '',
            text: '',
          };
        },
        'browser.frames.inspect': () => {
          if (clicks > 0) {
            return { url: 'https://connect.linux.do/oauth2/authorize?client_id=test', frameCount: 0, frames: [] };
          }
          return {
            url: 'https://connect.linux.do/oauth2/authorize?client_id=test',
            frameCount: 1,
            frames: [
              {
                url: 'https://challenges.cloudflare.com/turnstile',
                readable: true,
                text: 'Verify you are human',
                matchedSelectors: ['input[type="checkbox"]'],
                viewportWidth: 300,
                viewportHeight: 65,
                targetFound: true,
                targetSelector: 'input[type="checkbox"]',
              },
            ],
          };
        },
        'browser.frames.click': (p) => {
          const req = (p as { request?: { method?: string } }).request ?? {};
          clickMethods.push(String(req.method ?? ''));
          clicks++;
          return { clicked: true, frameCount: 1 };
        },
      },
      () => {
        const res = solveFullPageTurnstileChallenge(
          { id: 'node-1' },
          {
            clickMethod: DEFAULT_TURNSTILE_CLICK_METHOD,
            timeoutMs: 10_000,
            pollIntervalMs: 100,
            transitionMs: 1000,
            pageReady: (state) => state.title === 'LINUX DO Connect',
            observe: (obs) => phases.push(obs.phase),
          },
        );
        assert.equal(res.phase, 'page_ready');
        assert.equal(res.clickAttempts, 1);
        assert.equal(res.effectiveClickAttempts, 1);
        assert.deepEqual(clickMethods, ['native']);
        assert.ok(phases.includes('page_ready'));
      },
    );

    // Exhausted clicks must fail loudly (not silently succeed), and auto-pass without clicks succeeds on pageReady.
    nowMs = 1_700_000_000_000;
    let exhaustedClicks = 0;
    await withMockAm(
      {
        'runtime.now': () => ({ unixMs: nowMs }),
        'runtime.sleep': (p) => {
          const ms = Number((p as { ms?: number }).ms ?? 0);
          nowMs += ms;
          return { sleptMs: ms };
        },
        'browser.getState': () => ({
          url: 'https://connect.linux.do/oauth2/authorize?client_id=test',
          title: 'Just a moment...',
          readyState: 'complete',
          pendingUrl: '',
          lastNavigationError: '',
          lastNavigationErrorUrl: '',
          text: '',
        }),
        'browser.frames.inspect': () => ({
          url: 'https://connect.linux.do/oauth2/authorize?client_id=test',
          frameCount: 1,
          frames: [
            {
              url: 'https://challenges.cloudflare.com/turnstile',
              readable: true,
              text: 'Verify you are human',
              matchedSelectors: ['input[type="checkbox"]'],
              viewportWidth: 300,
              viewportHeight: 65,
              targetFound: true,
              targetSelector: 'input[type="checkbox"]',
            },
          ],
        }),
        'browser.frames.click': () => {
          exhaustedClicks++;
          return { clicked: true, frameCount: 1 };
        },
      },
      () => {
        assert.throws(
          () =>
            solveFullPageTurnstileChallenge(
              { id: 'node-1' },
              {
                maxClicks: 2,
                timeoutMs: 30_000,
                pollIntervalMs: 100,
                transitionMs: 300,
                pageReady: () => false,
              },
            ),
          /Turnstile input did not change challenge state.*clicks=2/,
        );
        assert.equal(exhaustedClicks, 2);
      },
    );

    // classifyLinuxDoOAuth: authorization page with visible Allow button is classified as 'authorization'
    // even if a challenge script tag lingers, whereas a 'Just a moment...' title is always 'cloudflare'.
    await withMockAm(
      {
        'runtime.now': () => ({ unixMs: 1_700_000_000_000 }),
        'browser.executeAction': () => ({ result: { present: false, checked: false, token: '' } }),
        'browser.queryElements': (p) => {
          const q = (p as { query?: { selector?: string; pattern?: string } }).query ?? {};
          const sel = String(q.selector ?? '');
          if (sel.includes('chl_page')) {
            return { elements: [{ tag: 'script' }], url: 'https://connect.linux.do/oauth2/authorize' };
          }
          if (q.pattern && sel.includes('button')) {
            return { elements: [{ tag: 'button', text: '允许', enabled: true, visible: true }], url: 'https://connect.linux.do/oauth2/authorize' };
          }
          return { elements: [], url: 'https://connect.linux.do/oauth2/authorize' };
        },
      },
      () => {
        const authObs = classifyLinuxDoOAuth(
          { id: 'node-1' },
          {
            targetName: 'AnyRouter',
            openAuthorization: () => {},
            authenticated: () => false,
          },
          1_700_000_000_000,
          {
            url: 'https://connect.linux.do/oauth2/authorize?client_id=test',
            title: 'LINUX DO Connect',
            text: '授权应用访问',
            ready: true,
            readyState: 'complete',
            loading: false,
            pendingUrl: '',
            lastNavigationError: '',
            lastNavigationErrorUrl: '',
          },
        );
        assert.equal(authObs.page, 'authorization');

        const cfObs = classifyLinuxDoOAuth(
          { id: 'node-1' },
          {
            targetName: 'AnyRouter',
            openAuthorization: () => {},
            authenticated: () => false,
          },
          1_700_000_000_000,
          {
            url: 'https://connect.linux.do/oauth2/authorize?client_id=test',
            title: 'Just a moment...',
            text: '',
            ready: true,
            readyState: 'complete',
            loading: false,
            pendingUrl: '',
            lastNavigationError: '',
            lastNavigationErrorUrl: '',
          },
        );
        assert.equal(cfObs.page, 'cloudflare');
      },
    );
  });
});
