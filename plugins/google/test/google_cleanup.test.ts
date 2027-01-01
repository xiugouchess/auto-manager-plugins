import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withMockAm } from '@am/sdk/testing';
import {
  KEEP_ALIVE_STICKY_PROXY_POLICY_KEEP_INITIAL,
  KEEP_ALIVE_STICKY_PROXY_POLICY_USE_LATEST,
  MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED,
  MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY,
  RUNTIME_SIGNAL_CONTINUE,
} from '../src/contract.ts';
import { googlePasswordChanged } from '../src/nodes/change_password.ts';
import {
  GOOGLE_GCP_VERIFY_MAX_DURATION_MS,
  GOOGLE_GCP_VERIFY_MAX_LOADING_MS,
  GOOGLE_GCP_VERIFY_MAX_SELECTION_ATTEMPTS,
  advanceGcpVerifyLoopGuard,
} from '../src/nodes/check_gcp.ts';
import { isSignedInPage } from '../src/nodes/googleauth_compat.ts';
import { emulatorProxySpecFromBinding } from '../src/nodes/gemini.ts';
import { executeInitialize } from '../src/nodes/initialize.ts';
import {
  GOOGLE_LOGIN_PAGE,
  emptyGoogleLoginPageProbe,
  type GoogleLoginPageProbe,
} from '../src/nodes/login_page_probe.ts';
import { waitGoogleManualContinue } from '../src/nodes/login_challenge_actions.ts';
import { openGoogleURLWithNetworkProtocolRetry } from '../src/nodes/navigation_error.ts';
import {
  MAX_GOOGLE_SMS_PHONE_ATTEMPTS,
  checkGoogleNewPhoneLoopGuard,
  googlePhoneResultPageReady,
  isGooglePhoneLandingFailurePage,
} from '../src/nodes/phone_verification.ts';
import { classifyAntigravityDeleteButtonTransition } from '../src/nodes/revoke_antigravity.ts';
import {
  STATE_ACCOUNT_BINDING,
  STATE_ENTERED_LOGIN_FLOW,
  STATE_PROXY_BINDING,
  accountPluginProxyValues,
  finalizeProxy,
  googleProxyValidationTargets,
  parentTaskId,
  parseGoogleFamilyJoinedAt,
  resolveProxyForTask,
  taskExecutionId,
  taskLeaseId,
  taskWorkerId,
  type RuntimeTask,
} from '../src/runtime.ts';

const node = { id: 'google-test-node' };

describe('google cleanup pure logic', () => {
  it('retries openURLNoWait once for transient network protocol errors', async () => {
    let attempts = 0;
    await withMockAm(
      {
        'browser.openURLNoWait': () => {
          attempts += 1;
          if (attempts === 1) throw new Error('NS_ERROR_NET_RESET');
          return { accepted: true };
        },
      },
      (mock) => {
        const result = openGoogleURLWithNetworkProtocolRetry(node, 'https://example.test');
        assert.deepEqual(result, { accepted: true });
        const browserCalls = mock.calls.filter((call) => call.cap === 'browser.openURLNoWait');
        assert.equal(browserCalls.length, 2);
        assert.deepEqual(browserCalls.map((call) => call.cap), [
          'browser.openURLNoWait',
          'browser.openURLNoWait',
        ]);
      },
    );
  });

  it('does not retry or fall back for non-network navigation errors', async () => {
    await withMockAm(
      {
        'browser.openURLNoWait': () => {
          throw new Error('navigation failed');
        },
        'browser.openURL': () => ({ accepted: true }),
      },
      (mock) => {
        assert.throws(
          () => openGoogleURLWithNetworkProtocolRetry(node, 'https://example.test'),
          /navigation failed/,
        );
        assert.deepEqual(mock.calls.map((call) => call.cap), ['browser.openURLNoWait']);
      },
    );
  });

  it('waitGoogleManualContinue requests an unconstrained signal and returns continue payload', async () => {
    await withMockAm(
      {
        'runtime.waitSignal': (params) => {
          assert.deepEqual(params, {});
          return {
            actionId: 'action-1',
            signal: RUNTIME_SIGNAL_CONTINUE,
            value: 'resume-value',
            nodeId: 'node-1',
            submittedAt: 123,
          };
        },
      },
      (mock) => {
        assert.deepEqual(waitGoogleManualContinue(), {
          actionId: 'action-1',
          signal: RUNTIME_SIGNAL_CONTINUE,
          value: 'resume-value',
          nodeId: 'node-1',
          submittedAt: 123,
        });
        assert.deepEqual(mock.calls[0]?.params, {});
      },
    );
  });

  it('waitGoogleManualContinue rejects an unexpected signal', async () => {
    await withMockAm(
      { 'runtime.waitSignal': () => ({ signal: 'stop' }) },
      () => assert.throws(() => waitGoogleManualContinue(), /unexpected signal: stop/),
    );
  });

  it('waitGoogleManualContinue rejects a missing submittedAt', async () => {
    await withMockAm(
      { 'runtime.waitSignal': () => ({ signal: RUNTIME_SIGNAL_CONTINUE }) },
      () => assert.throws(() => waitGoogleManualContinue(), /invalid submittedAt/),
    );
  });

  it('strictly rejects missing task identity fields without task.id fallback', () => {
    const task = { id: 'legacy-task-id' } as RuntimeTask;
    assert.throws(() => taskExecutionId(task), /missing required task identity: executionId/);
    assert.throws(() => parentTaskId(task), /missing required task identity: parentTaskId/);
    assert.throws(() => taskWorkerId(task), /missing required task identity: workerId/);
    assert.throws(() => taskLeaseId(task), /missing required task identity: workerId/);
  });

  it('googlePasswordChanged requires explicit confirmation and rejects errors or broad fallback', () => {
    const makeProbe = (overrides: Partial<GoogleLoginPageProbe> = {}): GoogleLoginPageProbe => ({
      ...emptyGoogleLoginPageProbe(),
      url: 'https://myaccount.google.com/security',
      title: 'Security',
      text: 'Security settings',
      readyState: 'complete',
      ...overrides,
    });

    assert.equal(googlePasswordChanged(makeProbe()), false);
    assert.equal(
      googlePasswordChanged(
        makeProbe({
          url: 'https://myaccount.google.com/security-checkup-welcome',
          lastNavigationError: 'ERR_CONNECTION_RESET',
        }),
      ),
      false,
    );
    assert.equal(
      googlePasswordChanged(
        makeProbe({ url: 'https://myaccount.google.com/intro/security', text: 'Password changed' }),
      ),
      false,
    );
    assert.equal(
      googlePasswordChanged(
        makeProbe({
          url: 'https://myaccount.google.com/signinoptions/password',
          text: 'Your password was changed',
        }),
      ),
      true,
    );
    assert.equal(
      googlePasswordChanged(
        makeProbe({ url: 'https://myaccount.google.com/security-checkup-welcome' }),
      ),
      true,
    );
  });

  it('bounds phone replacement loop and classifies phone landing failure pages', () => {
    assert.equal(checkGoogleNewPhoneLoopGuard(0, 1000, 1000).stop, false);
    assert.equal(checkGoogleNewPhoneLoopGuard(MAX_GOOGLE_SMS_PHONE_ATTEMPTS, 1000, 2000).stop, true);
    assert.equal(checkGoogleNewPhoneLoopGuard(1, 1000, 1000 + 5 * 60_000).stop, true);

    assert.equal(isGooglePhoneLandingFailurePage(GOOGLE_LOGIN_PAGE.NAVIGATION_ERROR), true);
    assert.equal(isGooglePhoneLandingFailurePage(GOOGLE_LOGIN_PAGE.SOMETHING_WENT_WRONG), true);
    assert.equal(isGooglePhoneLandingFailurePage(GOOGLE_LOGIN_PAGE.COMPLETE), false);

    assert.equal(
      googlePhoneResultPageReady({
        ...emptyGoogleLoginPageProbe(),
        url: 'https://accounts.google.com/signin',
        readyState: 'complete',
        lastNavigationError: 'ERR_FAILED',
      }),
      false,
    );
  });

  it('isSignedInPage enforces myaccount host, signed-out prompt check, and expectedEmail', () => {
    assert.equal(isSignedInPage('https://accounts.google.com/', 'Welcome to Google'), false);
    assert.equal(isSignedInPage('https://myaccount.google.com/intro', 'Welcome'), false);
    assert.equal(
      isSignedInPage('https://myaccount.google.com/', 'Sign in to continue'),
      false,
    );
    assert.equal(
      isSignedInPage('https://myaccount.google.com/', 'Account: other@gmail.com', 'target@gmail.com'),
      false,
    );
    assert.equal(
      isSignedInPage('https://myaccount.google.com/', 'Account: target@gmail.com', 'target@gmail.com'),
      true,
    );
  });

  it('advanceGcpVerifyLoopGuard enforces loading, selection, unrecognized, and total budgets', () => {
    let state = { startedAtMs: 0, loadingSinceMs: 0, selectionAttempts: 0, unrecognizedSinceMs: 0 };
    state = advanceGcpVerifyLoopGuard(state, 'loading', 1_000, 'https://accounts.google.com/a');
    assert.throws(
      () =>
        advanceGcpVerifyLoopGuard(
          state,
          'loading',
          1_000 + GOOGLE_GCP_VERIFY_MAX_LOADING_MS,
          'https://accounts.google.com/a',
        ),
      /连续加载超时/,
    );

    state = { startedAtMs: 0, loadingSinceMs: 0, selectionAttempts: 0, unrecognizedSinceMs: 0 };
    for (let i = 0; i < GOOGLE_GCP_VERIFY_MAX_SELECTION_ATTEMPTS; i++) {
      state = advanceGcpVerifyLoopGuard(state, 'selection', i * 1_000, 'https://accounts.google.com/sel');
    }
    const afterProgress = advanceGcpVerifyLoopGuard(state, 'progress', 6_000, 'https://accounts.google.com/ok');
    assert.equal(afterProgress.selectionAttempts, 0);
    assert.throws(
      () => advanceGcpVerifyLoopGuard(state, 'selection', 6_000, 'https://accounts.google.com/sel'),
      /选择页连续点击超过上限/,
    );

    assert.throws(
      () =>
        advanceGcpVerifyLoopGuard(
          afterProgress,
          'progress',
          GOOGLE_GCP_VERIFY_MAX_DURATION_MS,
          'https://accounts.google.com/end',
        ),
      /总时长上限/,
    );
  });

  it('classifyAntigravityDeleteButtonTransition handles ready, challenge, and missing probe', () => {
    assert.deepEqual(
      classifyAntigravityDeleteButtonTransition({
        matched: true,
        observation: { ready: true, challenge: false },
      }),
      { action: 'ready' },
    );
    assert.throws(
      () =>
        classifyAntigravityDeleteButtonTransition({
          matched: false,
          observation: {
            ready: false,
            challenge: false,
            probe: { url: 'https://myaccount.google.com/connections' } as GoogleLoginPageProbe,
          },
        }),
      /connections/,
    );
  });

  it('parseGoogleFamilyJoinedAt strictly validates calendar dates', () => {
    assert.ok(parseGoogleFamilyJoinedAt('2024-02-29 12:30:00') instanceof Date);
    assert.equal(parseGoogleFamilyJoinedAt('2026-02-31'), null);
    assert.equal(parseGoogleFamilyJoinedAt('2025-02-29'), null);
    assert.equal(parseGoogleFamilyJoinedAt('2026-13-01'), null);
    assert.equal(parseGoogleFamilyJoinedAt('2026-01-01 25:00'), null);
    assert.equal(parseGoogleFamilyJoinedAt('2026-02-31T10:00:00Z'), null);
  });

  it('resolveProxyForTask always forwards validationTargets for none, omitted, explicit, and direct return', async () => {
    const wantTargets = googleProxyValidationTargets();
    const makeTask = (proxyCfg?: Record<string, unknown>): RuntimeTask =>
      ({
        id: 'task-g-1',
        parentTaskId: 'parent-g-1',
        executionId: 'exec-g-1',
        workerId: 'worker-g-1',
        config: {
          runtime: { workflow: 'browser_login' },
          module: {},
          ...(proxyCfg ? { proxy: proxyCfg } : {}),
        },
      }) as unknown as RuntimeTask;

    for (const tc of [
      { label: 'source=none', proxyCfg: { source: 'none' }, resp: { enabled: false } },
      { label: 'omitted proxy', proxyCfg: undefined, resp: { enabled: true, source: 'admin_default', adminDefault: true, key: 'sealed:1' } },
      { label: 'explicit manual', proxyCfg: { source: 'manual', manualMode: 'single', manualProxy: 'http://1.2.3.4:8080' }, resp: { enabled: true, source: 'manual', host: '1.2.3.4', port: 8080 } },
    ]) {
      const state = new Map<string, string>();
      await withMockAm(
        {
          'runtime.stateGet': (p) => {
            const key = String((p as Record<string, unknown>).key ?? '');
            return { exists: state.has(key), value: state.get(key) ?? '' };
          },
          'runtime.stateSet': (p) => {
            const rec = p as Record<string, unknown>;
            state.set(String(rec.key ?? ''), String(rec.value ?? ''));
            return {};
          },
          'proxy.resolveBrowser': (p) => {
            const req = ((p as Record<string, unknown>).request ?? {}) as Record<string, unknown>;
            assert.deepEqual(req.validationTargets, wantTargets, `${tc.label}: validationTargets mismatch`);
            assert.equal(req.parentTaskId, 'parent-g-1', `${tc.label}: parentTaskId`);
            assert.equal(req.workerId, 'worker-g-1', `${tc.label}: workerId`);
            return tc.resp;
          },
        },
        (mock) => {
          const binding = resolveProxyForTask({ task: makeTask(tc.proxyCfg) }, makeTask(tc.proxyCfg));
          assert.deepEqual(binding, tc.resp, `${tc.label}: binding mismatch`);
          const calls = mock.calls.filter((c) => c.cap === 'proxy.resolveBrowser');
          assert.equal(calls.length, 1, `${tc.label}: expected 1 proxy.resolveBrowser call`);
        },
      );
    }
  });

  it('executeInitialize succeeds on direct return without setRunProxy or proxyBinding persistence', async () => {
    const state = new Map<string, string>();
    const sampleAccount = {
      id: 'acc-1',
      pool: 'google',
      email: 'direct@example.test',
      password: 'pw',
      status: 'active',
      groupIds: [],
      pluginData: {},
    };
    const task = {
      id: 'task-init-direct',
      parentTaskId: 'parent-init-direct',
      executionId: 'parent-init-direct',
      workerId: 'parent-init-direct',
      config: {
        runtime: { workflow: 'browser_login' },
        module: {},
        account: { pool: 'google' },
        proxy: { source: 'none' },
      },
    } as unknown as RuntimeTask;
    await withMockAm(
      {
        'runtime.stateGet': (p) => {
          const key = String((p as Record<string, unknown>).key ?? '');
          return { exists: state.has(key), value: state.get(key) ?? '' };
        },
        'runtime.stateSet': (p) => {
          const rec = p as Record<string, unknown>;
          state.set(String(rec.key ?? ''), String(rec.value ?? ''));
          return {};
        },
        'accountPool.resolvePool': () => ({
          pool: 'google',
          account: sampleAccount,
        }),
        'accountPool.findGoogleByEmail': () => ({
          found: true,
          account: sampleAccount,
        }),
        'proxy.resolveBrowser': (p) => {
          const req = ((p as Record<string, unknown>).request ?? {}) as Record<string, unknown>;
          assert.deepEqual(req.validationTargets, googleProxyValidationTargets());
          assert.equal(req.parentTaskId, 'parent-init-direct');
          assert.equal(req.workerId, 'parent-init-direct');
          return { enabled: false };
        },
        'controlNodes.initBrowser': (p) => {
          const req = ((p as Record<string, unknown>).request ?? {}) as Record<string, unknown>;
          assert.ok(req, 'expected request payload on controlNodes.initBrowser');
          return { node: { id: 'cn-direct-1', name: 'DirectNode' } };
        },
        'runtime.setRunAccount': () => ({}),
        'runtime.setRunProxy': () => {
          throw new Error('must not call runtime.setRunProxy on direct binding');
        },
        'runtime.log': () => ({}),
      },
      (mock) => {
        const outcome = executeInitialize({ task });
        assert.equal(outcome.status, 'complete');
        assert.equal(mock.calls.filter((c) => c.cap === 'proxy.resolveBrowser').length, 1);
        assert.equal(mock.calls.filter((c) => c.cap === 'runtime.setRunProxy').length, 0);
        assert.equal(state.get(STATE_PROXY_BINDING) ?? '', '');
      },
    );
  });

  it('emulatorProxySpecFromBinding forwards sealed key and keeps adminDefault on mode=none', () => {
    assert.deepEqual(emulatorProxySpecFromBinding({ enabled: false }, 'transparent'), {});
    assert.deepEqual(
      emulatorProxySpecFromBinding({ enabled: true, source: 'manual', host: '1.2.3.4', port: 8080 }, 'none'),
      {},
    );
    const adminSpec = emulatorProxySpecFromBinding(
      { enabled: true, source: 'admin_default', adminDefault: true, key: 'sealed:abc', countryCode: 'JP' },
      'none',
    );
    assert.equal(adminSpec.enabled, true);
    assert.equal(adminSpec.mode, 'transparent');
    assert.equal(adminSpec.key, 'sealed:abc');
    assert.equal(adminSpec.countryCode, 'JP');
  });

  it('skips account proxy history write-back on adminDefault while still releasing leases', async () => {
    assert.deepEqual(
      accountPluginProxyValues({ enabled: true, source: 'admin_default', identity: 'secret-id', adminDefault: true }),
      {},
    );
    assert.deepEqual(
      accountPluginProxyValues({ enabled: true, source: 'resin', identity: 'ip-1' }),
      { proxySource: 'resin', proxyIdentity: 'ip-1' },
    );

    const makeFinalizeTest = async (binding: Record<string, unknown>, expectAccountWrite: boolean) => {
      const state = new Map<string, string>([
        [STATE_ENTERED_LOGIN_FLOW, 'true'],
        [STATE_PROXY_BINDING, JSON.stringify(binding)],
        [STATE_ACCOUNT_BINDING, JSON.stringify({ pool: 'google', account: { id: 'acc-1', pool: 'google', email: 'u@example.test' } })],
      ]);
      const task = {
        id: 't1',
        parentTaskId: 'p1',
        executionId: 'p1',
        workerId: 'p1',
        config: { runtime: { workflow: 'browser_login' }, module: {} },
      } as unknown as RuntimeTask;
      await withMockAm(
        {
          'runtime.stateGet': (p) => {
            const key = String((p as Record<string, unknown>).key ?? '');
            return { exists: state.has(key), value: state.get(key) ?? '' };
          },
          'runtime.stateSet': () => ({}),
          'accountPool.setPluginData': () => ({}),
          'proxy.releaseLease': () => ({}),
          'proxy.releaseTask': () => ({}),
          'runtime.log': () => ({}),
        },
        (mock) => {
          finalizeProxy({ task }, task, true);
          const writes = mock.calls.filter((c) => c.cap === 'accountPool.setPluginData');
          assert.equal(writes.length, expectAccountWrite ? 1 : 0);
          if (expectAccountWrite) {
            assert.equal((writes[0]?.params as Record<string, unknown>)?.preserveProxyBinding, true);
          }
          assert.equal(mock.calls.filter((c) => c.cap === 'proxy.releaseLease').length, 1);
          assert.equal(mock.calls.filter((c) => c.cap === 'proxy.releaseTask').length, 1);
        },
      );
    };

    await makeFinalizeTest({ enabled: true, source: 'admin_default', adminDefault: true, identity: 'hidden' }, false);
    await makeFinalizeTest({ enabled: true, source: 'resin', identity: '198.51.100.1' }, true);
  });

  it('finalizeProxy enforces STATE_ENTERED_LOGIN_FLOW gate, sticky policy on failover, and ignores temporary HK override', async () => {
    const initialProxy = { enabled: true, source: 'resin', identity: '198.51.100.10', ipAddress: '198.51.100.10' };
    const failoverProxy = { enabled: true, source: 'resin', identity: '198.51.100.20', ipAddress: '198.51.100.20' };
    const hkTempProxy = { enabled: true, source: 'resin', identity: '203.0.113.88', ipAddress: '203.0.113.88' };

    const runFinalizeCase = async (opts: {
      enteredLoginFlow: boolean;
      moduleCfg?: Record<string, unknown>;
      localProxy?: Record<string, unknown>;
      rtState: Record<string, unknown>;
    }) => {
      const state = new Map<string, string>([
        [
          STATE_ACCOUNT_BINDING,
          JSON.stringify({
            pool: 'google',
            account: { id: 'acc-1', pool: 'google', email: 'u@example.test' },
          }),
        ],
      ]);
      if (opts.enteredLoginFlow) {
        state.set(STATE_ENTERED_LOGIN_FLOW, 'true');
      }
      if (opts.localProxy) {
        state.set(STATE_PROXY_BINDING, JSON.stringify(opts.localProxy));
      }
      const task = {
        id: 't-fin-1',
        parentTaskId: 'p-fin-1',
        executionId: 'p-fin-1',
        workerId: 'p-fin-1',
        config: {
          runtime: { workflow: 'protocol_login' },
          module: opts.moduleCfg ?? {},
        },
      } as unknown as RuntimeTask;

      const setPluginDataCalls: Array<Record<string, unknown>> = [];
      const logs: string[] = [];
      await withMockAm(
        {
          'proxy.runtimeState': () => opts.rtState,
          'runtime.stateGet': (p) => {
            const key = String((p as Record<string, unknown>).key ?? '');
            return { exists: state.has(key), value: state.get(key) ?? '' };
          },
          'runtime.stateSet': () => ({}),
          'accountPool.setPluginData': (p) => {
            setPluginDataCalls.push((p ?? {}) as Record<string, unknown>);
            return {};
          },
          'proxy.releaseLease': () => ({}),
          'proxy.releaseTask': () => ({}),
          'runtime.log': (p) => {
            logs.push(String((p as Record<string, unknown>).message ?? ''));
            return {};
          },
        },
        (mock) => {
          finalizeProxy({ task }, task, true);
          assert.equal(mock.calls.filter((c) => c.cap === 'proxy.releaseLease').length, 1);
          assert.equal(mock.calls.filter((c) => c.cap === 'proxy.releaseTask').length, 1);
        },
      );
      return { setPluginDataCalls, logs };
    };

    // 1. Not entered login flow (e.g. reused WebSession): never writes sticky proxy even after failover
    {
      const { setPluginDataCalls, logs } = await runFinalizeCase({
        enteredLoginFlow: false,
        moduleCfg: { [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED]: true },
        localProxy: failoverProxy,
        rtState: {
          networkFaultPolicy: 'plugin_only',
          rotatable: true,
          initialProxy,
          currentProxy: failoverProxy,
          faultSwitchCount: 1,
          switchedByFault: true,
          temporaryOverride: false,
        },
      });
      assert.equal(setPluginDataCalls.length, 0);
      assert.ok(logs.some((m) => m.includes('未进入登录流程')));
    }

    // 2. Entered login flow without failover: writes login proxy with preserveProxyBinding: true
    {
      const { setPluginDataCalls } = await runFinalizeCase({
        enteredLoginFlow: true,
        localProxy: initialProxy,
        rtState: {
          networkFaultPolicy: 'plugin_only',
          rotatable: true,
          initialProxy,
          currentProxy: initialProxy,
          faultSwitchCount: 0,
          switchedByFault: false,
          temporaryOverride: false,
        },
      });
      assert.equal(setPluginDataCalls.length, 1);
      assert.equal(setPluginDataCalls[0]?.preserveProxyBinding, true);
      assert.deepEqual(setPluginDataCalls[0]?.values, {
        proxySource: 'resin',
        proxyIdentity: '198.51.100.10',
      });
    }

    // 3. Entered login flow + failover + keep_initial: writes initialProxy with preserveProxyBinding: true
    {
      const { setPluginDataCalls } = await runFinalizeCase({
        enteredLoginFlow: true,
        moduleCfg: {
          [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED]: true,
          [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY]:
            KEEP_ALIVE_STICKY_PROXY_POLICY_KEEP_INITIAL,
        },
        localProxy: failoverProxy,
        rtState: {
          networkFaultPolicy: 'plugin_only',
          rotatable: true,
          initialProxy,
          currentProxy: failoverProxy,
          faultSwitchCount: 1,
          switchedByFault: true,
          temporaryOverride: false,
        },
      });
      assert.equal(setPluginDataCalls.length, 1);
      assert.equal(setPluginDataCalls[0]?.preserveProxyBinding, true);
      assert.deepEqual(setPluginDataCalls[0]?.values, {
        proxySource: 'resin',
        proxyIdentity: '198.51.100.10',
      });
    }

    // 4. Entered login flow + failover + use_latest (default): writes currentProxy with preserveProxyBinding: true
    for (const policy of [KEEP_ALIVE_STICKY_PROXY_POLICY_USE_LATEST, undefined]) {
      const { setPluginDataCalls } = await runFinalizeCase({
        enteredLoginFlow: true,
        moduleCfg: {
          [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED]: true,
          ...(policy ? { [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY]: policy } : {}),
        },
        localProxy: failoverProxy,
        rtState: {
          networkFaultPolicy: 'plugin_only',
          rotatable: true,
          initialProxy,
          currentProxy: failoverProxy,
          faultSwitchCount: 1,
          switchedByFault: true,
          temporaryOverride: false,
        },
      });
      assert.equal(setPluginDataCalls.length, 1);
      assert.equal(setPluginDataCalls[0]?.preserveProxyBinding, true);
      assert.deepEqual(setPluginDataCalls[0]?.values, {
        proxySource: 'resin',
        proxyIdentity: '198.51.100.20',
      });
    }

    // 5. QR temporary HK proxy switch & restore (switchedByFault: false, currentProxy remains initialProxy): never writes HK proxy
    {
      const { setPluginDataCalls } = await runFinalizeCase({
        enteredLoginFlow: true,
        localProxy: hkTempProxy,
        rtState: {
          networkFaultPolicy: 'plugin_only',
          rotatable: true,
          initialProxy,
          currentProxy: initialProxy,
          faultSwitchCount: 0,
          switchedByFault: false,
          temporaryOverride: false,
        },
      });
      assert.equal(setPluginDataCalls.length, 1);
      assert.equal(setPluginDataCalls[0]?.preserveProxyBinding, true);
      assert.deepEqual(setPluginDataCalls[0]?.values, {
        proxySource: 'resin',
        proxyIdentity: '198.51.100.10',
      });
    }
  });
});
