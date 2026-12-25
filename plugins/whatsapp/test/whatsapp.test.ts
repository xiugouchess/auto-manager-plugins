import assert from 'node:assert/strict';
import test from 'node:test';
import { loadPluginForTest, withMockAm } from '@am/sdk/testing';
import {
  BLOCKED_PHONE_REASON,
  DEFAULT_BASE_URL,
  HANDLER_ACQUIRE_CODE,
  HANDLER_ACQUIRE_PHONE,
  HANDLER_COMPLETE,
  HANDLER_INITIALIZE,
  HANDLER_REQUEST_SMS,
  HANDLER_SUBMIT_CODE,
  HANDLER_SUBMIT_PHONE,
  HANDLER_VERIFY_LOGIN,
  INVALID_PHONE_NUMBER_FORMAT_REASON,
  MODULE_WHATSAPP,
  NODE_ACQUIRE_CODE,
  NODE_ACQUIRE_PHONE,
  NODE_COMPLETE,
  NODE_INITIALIZE,
  NODE_REQUEST_SMS,
  NODE_SUBMIT_CODE,
  NODE_SUBMIT_PHONE,
  NODE_VERIFY_LOGIN,
  NO_VALIDATION_ROUTE_REASON,
  RUNTIME_STATE_REGISTRATION,
  SIGNAL_PHONE_REJECTED,
  SMS_CHANNEL_COOLDOWN_REASON,
  SMS_COOLDOWN_REASON,
  TASK_TYPE_WHATSAPP,
  WORKFLOW_REGISTRATION,
  classifyPhoneProbeResponse,
  defaultConfig,
  normalizeConfig,
  phoneProbeRejectionReasonFromError,
  shortSmsProbeCooldownSeconds,
  smsRequestRejectionReasonFromError,
  smsRequestRejectionReasonFromResponse,
  validateConfig,
  whatsappPlugin,
  whatsappProxyBindingLabel,
  whatsappProxyUrl,
} from '../src/index.ts';

test('describe exposes whatsapp module, workflow, transitions, and runtimeRequirements', () => {
  const { plugin } = loadPluginForTest(whatsappPlugin);
  const described = plugin.describe();

  assert.equal(described.modules?.length, 1);
  assert.equal(described.modules?.[0].id, MODULE_WHATSAPP);
  assert.equal(described.taskTypes?.length, 1);
  assert.equal(described.taskTypes?.[0].id, TASK_TYPE_WHATSAPP);
  assert.equal(described.accountFields?.length ?? 0, 0);

  const wf = described.workflows?.[0];
  assert.ok(wf);
  assert.equal(wf.id, WORKFLOW_REGISTRATION);
  assert.deepEqual(wf.runtimeRequirements, {
    proxy: true,
    sms: true,
    whatsapp: true,
  });

  const nodeIds = wf.nodes?.map((n) => n.id);
  assert.deepEqual(nodeIds, [
    NODE_INITIALIZE,
    NODE_ACQUIRE_PHONE,
    NODE_SUBMIT_PHONE,
    NODE_REQUEST_SMS,
    NODE_ACQUIRE_CODE,
    NODE_SUBMIT_CODE,
    NODE_VERIFY_LOGIN,
    NODE_COMPLETE,
  ]);

  assert.equal(wf.settingsSchema?.length, 3);
  assert.deepEqual(
    (wf.settingsSchema as Array<{ id?: string }> | undefined)?.map((s) => s.id),
    ['wa_app', 'proxy', 'sms'],
  );

  const transitions = wf.transitions as Array<{
    from?: string;
    to?: string;
    signal?: string;
    resetNodeIds?: string[];
  }>;
  const submitPhoneRetry = transitions.find(
    (t) => t.from === NODE_SUBMIT_PHONE && t.signal === SIGNAL_PHONE_REJECTED,
  );
  assert.ok(submitPhoneRetry);
  assert.equal(submitPhoneRetry.to, NODE_ACQUIRE_PHONE);
  assert.deepEqual(submitPhoneRetry.resetNodeIds, [
    NODE_ACQUIRE_PHONE,
    NODE_SUBMIT_PHONE,
    NODE_REQUEST_SMS,
    NODE_ACQUIRE_CODE,
    NODE_SUBMIT_CODE,
    NODE_VERIFY_LOGIN,
  ]);

  const requestSmsRetry = transitions.find(
    (t) => t.from === NODE_REQUEST_SMS && t.signal === SIGNAL_PHONE_REJECTED,
  );
  assert.equal(requestSmsRetry?.to, NODE_ACQUIRE_PHONE);

  assert.deepEqual(plugin.runtimeRequirements?.({}), {
    handled: true,
    requirements: {
      proxy: true,
      sms: true,
      whatsapp: true,
    },
  });
});

test('defaultConfig, normalizeConfig, and validateConfig enforce wa-app URL and SMS limits', () => {
  const { plugin } = loadPluginForTest(whatsappPlugin);
  const def = defaultConfig();
  assert.equal((def.module as Record<string, unknown>).baseUrl, DEFAULT_BASE_URL);
  assert.equal((def.module as Record<string, unknown>).basicAuthPassword, '');
  assert.equal((def.sms as Record<string, unknown>).acquireLimit, 0);

  validateConfig(def);

  const normalized = normalizeConfig({
    module: {
      baseUrl: ' http://127.0.0.1:8082/// ',
      basicAuthPassword: ' secret ',
    },
    sms: {
      enabled: true,
      service: 'wa',
      acquireLimit: 0,
      reuseLimit: 1,
      resendLimit: 2,
    },
  });
  assert.equal((normalized.module as Record<string, unknown>).baseUrl, DEFAULT_BASE_URL);
  assert.equal((normalized.module as Record<string, unknown>).basicAuthPassword, 'secret');
  assert.equal((normalized.sms as Record<string, unknown>).acquireLimit, 0);

  assert.throws(() => validateConfig({ module: { baseUrl: 'ftp://127.0.0.1:8082' } }));
  assert.throws(() => validateConfig({ module: { baseUrl: 'http://user:pass@127.0.0.1:8082' } }));
  assert.throws(() => validateConfig({ module: { baseUrl: 'http://127.0.0.1:8082?foo=1' } }));
  assert.throws(() => validateConfig({ module: { baseUrl: 'http://127.0.0.1:8082' }, sms: { acquireLimit: -1 } }));
  assert.throws(() => validateConfig({ module: { baseUrl: 'http://127.0.0.1:8082' }, sms: { reuseLimit: -1 } }));
  assert.throws(() => validateConfig({ module: { baseUrl: 'http://127.0.0.1:8082' }, sms: { resendLimit: -1 } }));

  assert.deepEqual(
    plugin.settingConfigValues?.({
      config: { module: { baseUrl: 'http://wa.local:8082', basicAuthPassword: 'pw' } },
      key: 'module.baseUrl',
    }),
    { values: ['http://wa.local:8082'], handled: true },
  );
  assert.deepEqual(
    plugin.settingConfigValues?.({
      config: { module: { baseUrl: 'http://wa.local:8082' } },
      key: 'proxy.source',
    }),
    { values: [], handled: false },
  );
});

test('proxy URL encoding and phone probe / SMS rejection classifiers preserve Go parity', () => {
  const url = whatsappProxyUrl({
    enabled: true,
    scheme: 'socks5h',
    host: 'proxy.example.test',
    port: 1080,
    username: 'wa user',
    password: 'p@ss:/word',
  });
  assert.equal(url, 'socks5h://wa%20user:p%40ss%3A%2Fword@proxy.example.test:1080');
  assert.throws(() => whatsappProxyUrl({ enabled: true, host: 'proxy.example.test', port: 1080 }));
  assert.equal(
    whatsappProxyBindingLabel({ host: 'proxy.example.test', port: 1080, identity: 'id-1' }),
    'proxy.example.test:1080',
  );

  assert.deepEqual(
    classifyPhoneProbeResponse({
      allowed: false,
      reject_reason: 'format_wrong',
      retry_after_seconds: 0,
    }),
    { allowed: false, reason: INVALID_PHONE_NUMBER_FORMAT_REASON },
  );

  assert.deepEqual(
    classifyPhoneProbeResponse({
      blocked: true,
    }),
    { allowed: false, reason: BLOCKED_PHONE_REASON },
  );

  assert.deepEqual(
    classifyPhoneProbeResponse({
      sms_wait_seconds: 45,
      message: 'sms_wait',
    }),
    { allowed: false, reason: `${SMS_CHANNEL_COOLDOWN_REASON}，剩余时间00:00:45` },
  );
  assert.equal(shortSmsProbeCooldownSeconds({ sms_wait_seconds: 45 }), 45);
  assert.equal(shortSmsProbeCooldownSeconds({ sms_wait_seconds: 180 }), undefined);

  assert.deepEqual(
    classifyPhoneProbeResponse({
      sms_wait_seconds: 240,
    }),
    { allowed: false, reason: `${SMS_CHANNEL_COOLDOWN_REASON}，剩余时间00:04:00` },
  );

  assert.deepEqual(
    classifyPhoneProbeResponse({
      reject_reason: 'no_routes',
    }),
    { allowed: false, reason: 'SMS通道不可用' },
  );

  assert.equal(
    phoneProbeRejectionReasonFromError(new Error('number is blocked by whatsapp')),
    BLOCKED_PHONE_REASON,
  );
  assert.equal(
    smsRequestRejectionReasonFromResponse({ ok: false, reject_reason: 'too_recent' }),
    SMS_COOLDOWN_REASON,
  );
  assert.equal(
    smsRequestRejectionReasonFromError(new Error('no_routes available')),
    NO_VALIDATION_ROUTE_REASON,
  );
});

test('workflow happy path executes initialize through complete and reports success', async () => {
  const { plugin } = loadPluginForTest(whatsappPlugin);
  const state = new Map<string, string>();
  const reportedUsage: Array<{ leaseId: string; result: string }> = [];
  const lastProxies: unknown[] = [];
  const phoneVerifications: Array<{ phone: string; code: string }> = [];

  const task = {
    id: 'task-wa-1',
    config: {
      module: { baseUrl: 'http://127.0.0.1:8082', basicAuthPassword: 'pass' },
      proxy: { enabled: true, source: 'manual' },
      sms: { enabled: true, service: 'wa' },
    },
    nodes: [] as Array<{ id: string; status: string; resultMessage?: string }>,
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
      'whatsapp.health': () => ({ ok: true }),
      'proxy.resolveBrowser': () => ({
        enabled: true,
        scheme: 'socks5',
        host: '127.0.0.1',
        port: 10808,
        identity: 'p1',
      }),
      'runtime.setRunProxy': () => ({}),
      'runtime.setLastProxy': (req) => {
        lastProxies.push(req);
        return {};
      },
      'proxy.releaseLease': () => ({}),
      'proxy.releaseTask': () => ({}),
      'runtime.setPhoneVerification': (req) => {
        phoneVerifications.push({
          phone: String((req as { phoneNumber?: string; phone?: string }).phoneNumber ?? (req as { phone?: string }).phone ?? ''),
          code: String((req as { code?: string }).code ?? ''),
        });
        return {};
      },
      'sms.acquirePhone': () => ({
        leaseId: 'lease-1',
        phoneNumber: '+14155550100',
        e164Number: '+14155550100',
        callingCode: '1',
        nationalNumber: '4155550100',
        countryCode: 'US',
      }),
      'whatsapp.probePhoneSMS': () => ({ can_register: true }),
      'whatsapp.startRegistration': () => ({
        success: true,
        wa_account_id: 'wa-acc-1',
        verification_request_id: 'vr-1',
        client_profile_id: 'cp-1',
      }),
      'sms.waitCode': () => ({ code: '654321' }),
      'whatsapp.submitRegistrationOTP': () => ({
        success: true,
        wa_account_id: 'wa-acc-1',
        registered_identity_id: 'ri-1',
        login_state_id: 'ls-1',
      }),
      'whatsapp.checkLoginState': () => ({ success: true, state: 'active' }),
      'sms.reportUsage': (req) => {
        const payload = req as { leaseId?: string; result?: string };
        reportedUsage.push({ leaseId: String(payload.leaseId), result: String(payload.result) });
        return {};
      },
    },
    () => {
      assert.equal(plugin.executeNode!({ task, nodeId: NODE_INITIALIZE, handler: HANDLER_INITIALIZE }).status, 'complete');
      assert.equal(plugin.executeNode!({ task, nodeId: NODE_ACQUIRE_PHONE, handler: HANDLER_ACQUIRE_PHONE }).status, 'complete');
      assert.equal(plugin.executeNode!({ task, nodeId: NODE_SUBMIT_PHONE, handler: HANDLER_SUBMIT_PHONE }).status, 'complete');
      assert.equal(plugin.executeNode!({ task, nodeId: NODE_REQUEST_SMS, handler: HANDLER_REQUEST_SMS }).status, 'complete');
      assert.equal(plugin.executeNode!({ task, nodeId: NODE_ACQUIRE_CODE, handler: HANDLER_ACQUIRE_CODE }).status, 'complete');
      assert.equal(plugin.executeNode!({ task, nodeId: NODE_SUBMIT_CODE, handler: HANDLER_SUBMIT_CODE }).status, 'complete');
      assert.equal(plugin.executeNode!({ task, nodeId: NODE_VERIFY_LOGIN, handler: HANDLER_VERIFY_LOGIN }).status, 'complete');
      const done = plugin.executeNode!({ task, nodeId: NODE_COMPLETE, handler: HANDLER_COMPLETE });
      assert.equal(done.status, 'complete');
      assert.equal(done.resultCode, 'success');
    },
  );

  assert.deepEqual(reportedUsage, [{ leaseId: 'lease-1', result: 'success' }]);
  assert.equal(lastProxies.length, 1);
  assert.deepEqual(phoneVerifications, [
    { phone: '+14155550100', code: '' },
    { phone: '+14155550100', code: '654321' },
  ]);
  assert.equal(state.get(RUNTIME_STATE_REGISTRATION), '');
  assert.equal(state.get('whatsapp.runtime.proxy'), '');
});

test('submit-phone retries short sms cooldown (<180s) via runtime.sleep and emits phone_rejected on block', async () => {
  const { plugin } = loadPluginForTest(whatsappPlugin);
  const state = new Map<string, string>();
  const sleeps: number[] = [];
  const reportedUsage: Array<{ leaseId: string; result: string }> = [];
  let probeCall = 0;

  const task = {
    id: 'task-wa-2',
    config: {
      module: { baseUrl: 'http://127.0.0.1:8082' },
      proxy: { enabled: false },
      sms: { enabled: true, service: 'wa' },
    },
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
      'runtime.sleep': (raw) => {
        sleeps.push(Number((raw as { ms?: number } | undefined)?.ms ?? 0));
        return {};
      },
      'runtime.setPhoneVerification': () => ({}),
      'whatsapp.health': () => ({ ok: true }),
      'sms.acquirePhone': () => ({
        leaseId: 'lease-2',
        phoneNumber: '+14155550101',
        e164Number: '+14155550101',
        callingCode: '1',
        nationalNumber: '4155550101',
        countryCode: 'US',
      }),
      'whatsapp.probePhoneSMS': () => {
        probeCall += 1;
        if (probeCall === 1) {
          return { allowed: false, sms_wait_seconds: 12 };
        }
        return { blocked: true };
      },
      'sms.reportUsage': (req) => {
        const payload = req as { leaseId?: string; result?: string };
        reportedUsage.push({ leaseId: String(payload.leaseId), result: String(payload.result) });
        return {};
      },
    },
    () => {
      assert.equal(plugin.executeNode!({ task, nodeId: NODE_INITIALIZE, handler: HANDLER_INITIALIZE }).status, 'complete');
      assert.equal(plugin.executeNode!({ task, nodeId: NODE_ACQUIRE_PHONE, handler: HANDLER_ACQUIRE_PHONE }).status, 'complete');
      const submitOut = plugin.executeNode!({ task, nodeId: NODE_SUBMIT_PHONE, handler: HANDLER_SUBMIT_PHONE });
      assert.equal(submitOut.signal, SIGNAL_PHONE_REJECTED);
      assert.equal(submitOut.resultMessage, BLOCKED_PHONE_REASON);
    },
  );

  assert.deepEqual(sleeps, [12000]);
  assert.equal(probeCall, 2);
  assert.deepEqual(reportedUsage, [{ leaseId: 'lease-2', result: 'rejected' }]);
});

test('executeNode isolates concurrent workerId and parentTaskId when resolving proxy', async () => {
  const { plugin } = loadPluginForTest(whatsappPlugin);
  const state = new Map<string, string>();
  const proxyCalls: Array<Record<string, unknown>> = [];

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
      'whatsapp.health': () => ({ ok: true }),
      'proxy.resolveBrowser': (raw) => {
        proxyCalls.push(raw as Record<string, unknown>);
        return { enabled: true, scheme: 'socks5', host: '127.0.0.1', port: 10809, identity: 'p-w2' };
      },
      'runtime.setRunProxy': () => ({}),
    },
    () => {
      const out = plugin.executeNode!({
        task: {
          id: 'task-wa-parent',
          config: {
            module: { baseUrl: 'http://127.0.0.1:8082' },
            proxy: { source: 'pool' },
            sms: { enabled: true, service: 'wa' },
          },
        },
        nodeId: NODE_INITIALIZE,
        handler: HANDLER_INITIALIZE,
        workerId: 'worker-wa-2',
        executionId: 'exec-wa-2',
        parentTaskId: 'task-wa-parent',
      });
      assert.equal(out.status, 'complete');
    },
  );

  assert.equal(proxyCalls.length, 1);
  const proxyReq = (proxyCalls[0].request ?? proxyCalls[0]) as Record<string, unknown>;
  assert.equal(proxyReq.workerId, 'worker-wa-2');
  assert.equal(proxyReq.parentTaskId, 'task-wa-parent');
});
