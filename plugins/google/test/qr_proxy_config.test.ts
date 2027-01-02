import assert from 'node:assert/strict';
import test from 'node:test';
import { withMockAm } from '@am/sdk/testing';
import type { ControlNode } from '@am/compat';
import {
  MODULE_SETTING_QR_SWITCH_HK_PROXY,
  PROXY_SCOPE_QR,
} from '../src/contract.ts';
import {
  GOOGLE_QR_PROXY_PROBE_TIMEOUT_MS,
  buildGoogleQRTempLeaseIdentity,
  googleQRProxyConfigForTask,
  googleQRSwitchHKProxyEnabled,
  probeGoogleQRTemporaryProxy,
  resolveGoogleQRTemporaryProxy,
  syncGoogleQRProxyRuntimeState,
  tryGoogleQRSwitchHKProxy,
} from '../src/nodes/qr_hk_proxy.ts';
import {
  GOOGLE_LOGIN_PAGE,
  emptyGoogleLoginPageProbe,
} from '../src/nodes/login_page_probe.ts';
import { recoverGoogleNewPhonePage } from '../src/nodes/phone_verification.ts';
import {
  STATE_PROXY_BINDING,
  STATE_QR_PROXY_CONFIG,
  STATE_QR_PROXY_IDENTITY,
  STATE_QR_SWITCH_HK_PROXY,
  googleProxyValidationTargets,
  type ProxyBinding,
  type RuntimeTask,
} from '../src/runtime.ts';

const testNode = { id: 'qr-node-1' } as ControlNode;

const FORBIDDEN_POLLUTION_CAPS = [
  'proxy.resolveBrowser',
  'proxy.releaseLease',
  'proxy.reportResult',
  'proxy.cooldownExit',
  'runtime.setRunProxy',
  'runtime.setLastProxy',
];

function assertZeroPollution(calls: ReadonlyArray<{ cap: string }>): void {
  for (const cap of FORBIDDEN_POLLUTION_CAPS) {
    assert.equal(
      calls.filter((c) => c.cap === cap).length,
      0,
      `forbidden capability ${cap} must never be called by QR temp proxy flow`,
    );
  }
}

function makeStateHandlers(state: Map<string, string>) {
  return {
    'runtime.stateGet': (p: unknown) => {
      const key = String((p as Record<string, unknown>).key ?? '');
      return { exists: state.has(key), value: state.get(key) ?? '' };
    },
    'runtime.stateSet': (p: unknown) => {
      const rec = p as Record<string, unknown>;
      state.set(String(rec.key ?? ''), String(rec.value ?? ''));
      return {};
    },
    'runtime.log': () => ({}),
  };
}

function makeSelectionProbe(url = 'https://accounts.google.com/v3/signin/challenge/selection') {
  const probe = emptyGoogleLoginPageProbe();
  probe.url = url;
  probe.text = 'Choose how you want to sign in';
  return probe;
}

function makeQRTask(
  qrProxy: Record<string, unknown> | undefined,
  qrEnabled = true,
  overrides: Partial<RuntimeTask> = {},
): RuntimeTask {
  return {
    id: 'task-qr-1',
    parentTaskId: 'parent/task/1',
    runWorkerId: 'parent/task/1/worker/2',
    executionId: 'exec-qr-99',
    config: {
      runtime: { workflow: 'protocol_login' },
      module: { [MODULE_SETTING_QR_SWITCH_HK_PROXY]: qrEnabled },
      ...(qrProxy !== undefined ? { [PROXY_SCOPE_QR]: qrProxy } : {}),
    },
    ...overrides,
  } as RuntimeTask;
}

test('buildGoogleQRTempLeaseIdentity enforces slash-free isolated lease IDs distinct from parent and worker', async () => {
  const state = new Map<string, string>();
  await withMockAm(makeStateHandlers(state), () => {
    const task = makeQRTask({ source: 'manual', manualProxy: 'http://1.2.3.4:8080' });
    const req = {
      parentTaskId: 'root/parent/42',
      workerId: 'root/parent/42/w/7',
      executionId: 'exec-42',
    };
    const lease = buildGoogleQRTempLeaseIdentity(task, req);
    assert.equal(lease.tempTaskId.includes('/'), false);
    assert.equal(lease.tempParentId, lease.tempTaskId);
    assert.equal(lease.tempWorkerId, lease.tempTaskId);
    assert.notEqual(lease.tempTaskId, req.parentTaskId);
    assert.notEqual(lease.tempTaskId, req.workerId);
    assert.equal(lease.runId, 'exec-42');
    assert.equal(lease.tempTaskId, 'root_parent_42__qr_temp__root_parent_42_w_7');

    // Sync to runtime state and read back with empty task/req
    syncGoogleQRProxyRuntimeState(task, req);
    assert.equal(state.get(STATE_QR_SWITCH_HK_PROXY), 'true');
    assert.ok(state.get(STATE_QR_PROXY_CONFIG));
    assert.ok(state.get(STATE_QR_PROXY_IDENTITY));

    const fromState = buildGoogleQRTempLeaseIdentity({});
    assert.equal(fromState.tempTaskId, lease.tempTaskId);
    assert.equal(fromState.runId, 'exec-42');

    // Even when both task and state are empty, generates non-empty slash-free isolated ID
    state.clear();
    const fallback = buildGoogleQRTempLeaseIdentity({});
    assert.ok(fallback.tempTaskId.length > 0);
    assert.equal(fallback.tempTaskId.includes('/'), false);
    assert.ok(fallback.tempTaskId.includes('__qr_temp__'));
  });
});

test('syncGoogleQRProxyRuntimeState writes and reads back switch, normalized config, and identity', async () => {
  const state = new Map<string, string>();
  await withMockAm(makeStateHandlers(state), () => {
    const task = makeQRTask(
      {
        source: 'RESIN',
        resinCountryCode: 'jp',
        resinResidentialOnly: true,
        manualMode: 'multiple',
      },
      true,
    );
    syncGoogleQRProxyRuntimeState(task, {
      parentTaskId: 'p-1',
      workerId: 'p-1/w-0',
      executionId: 'exec-1',
    });

    assert.equal(googleQRSwitchHKProxyEnabled({}), true);
    const readBack = googleQRProxyConfigForTask({});
    assert.equal(readBack.source, 'resin');
    assert.equal(readBack.resinCountryCode, 'JP');
    assert.equal(readBack.resinResidentialOnly, true);
    assert.equal(readBack.manualMode, '');
    assert.equal(readBack.rotationInterval, 1);

    const identity = buildGoogleQRTempLeaseIdentity({});
    assert.equal(identity.tempTaskId, 'p-1__qr_temp__p-1_w-0');
    assert.equal(identity.runId, 'exec-1');
  });
});

test('source=none (G-D3=A) falls back to ephemeral Resin HK and gracefully skips on Resin forbidden/unavailable', async () => {
  // 1) Normal fallback succeeds without releaseTask or pollution
  {
    const state = new Map<string, string>();
    const origProxy: ProxyBinding = { enabled: true, source: 'manual', host: '10.0.0.1', port: 8080 };
    const hkProxy: ProxyBinding = { enabled: true, source: 'resin', ipAddress: '198.51.100.88', label: 'HK-88' };
    const setProxyCalls: Array<Record<string, unknown>> = [];

    await withMockAm(
      {
        ...makeStateHandlers(state),
        'proxy.resolveEphemeralResin': (p) => {
          const rec = p as Record<string, unknown>;
          assert.equal(rec.countryCode, 'HK');
          assert.deepEqual(rec.validationTargets, googleProxyValidationTargets());
          return hkProxy;
        },
        'proxy.runtimeState': () => ({ currentProxy: origProxy }),
        'browser.setProxy': (p) => {
          setProxyCalls.push((p as { proxy: Record<string, unknown> }).proxy);
          return {};
        },
        'browser.openURL': () => ({}),
        'browser.getState': () => ({
          url: 'https://accounts.google.com/v3/signin/challenge/iap',
          title: 'Verify phone',
          readyState: 'complete',
          text: 'Enter a phone number',
        }),
        'browser.queryElements': () => ({
          elements: [
            {
              selector:
                '#phoneNumberId, input[name="__reservedForPhoneNumberInput_tel"], input[name*="phone" i], input[autocomplete="tel"], input[aria-label*="phone number" i]',
              visible: true,
              enabled: true,
            },
          ],
        }),
        'runtime.now': () => ({ unixMs: 1_000 }),
      },
      (mock) => {
        const task = makeQRTask({ source: 'none' });
        const nextPage = tryGoogleQRSwitchHKProxy(
          testNode,
          makeSelectionProbe(),
          GOOGLE_LOGIN_PAGE.SELECTION,
          true,
          false,
          () => false,
          task,
        );
        assert.equal(nextPage, GOOGLE_LOGIN_PAGE.NEW_PHONE);
        assert.equal(setProxyCalls.length, 2);
        assert.deepEqual(setProxyCalls[0], hkProxy);
        assert.deepEqual(setProxyCalls[1], origProxy);
        assert.equal(mock.calls.filter((c) => c.cap === 'proxy.releaseTask').length, 0);
        assertZeroPollution(mock.calls);
      },
    );
  }

  // 2) Resin unavailable / forbidden -> graceful skip, no browser.setProxy
  for (const errMsg of ['FORBIDDEN: ordinary user cannot use resin', '当前账号未配置自有 Resin 服务']) {
    const state = new Map<string, string>();
    await withMockAm(
      {
        ...makeStateHandlers(state),
        'proxy.resolveEphemeralResin': () => {
          throw new Error(errMsg);
        },
        'browser.setProxy': () => {
          throw new Error('browser.setProxy must not be called when skipped');
        },
      },
      (mock) => {
        const task = makeQRTask({ source: 'none' });
        const nextPage = tryGoogleQRSwitchHKProxy(
          testNode,
          makeSelectionProbe(),
          GOOGLE_LOGIN_PAGE.QR_CODE,
          true,
          false,
          () => false,
          task,
        );
        assert.equal(nextPage, GOOGLE_LOGIN_PAGE.QR_CODE);
        assert.equal(mock.calls.filter((c) => c.cap === 'browser.setProxy').length, 0);
        assertZeroPollution(mock.calls);
      },
    );
  }
});

test('source=resin pure country takes ephemeral Resin fast path without listCandidates/releaseTask', async () => {
  const state = new Map<string, string>();
  const jpProxy: ProxyBinding = { enabled: true, source: 'resin', ipAddress: '203.0.113.55', label: 'JP-55' };
  await withMockAm(
    {
      ...makeStateHandlers(state),
      'proxy.resolveEphemeralResin': (p) => {
        const rec = p as Record<string, unknown>;
        assert.equal(rec.countryCode, 'JP');
        assert.deepEqual(rec.validationTargets, googleProxyValidationTargets());
        return jpProxy;
      },
      'proxy.listCandidates': () => {
        throw new Error('fast path must not call proxy.listCandidates');
      },
      'proxy.switchWorker': () => {
        throw new Error('fast path must not call proxy.switchWorker');
      },
    },
    (mock) => {
      const res = resolveGoogleQRTemporaryProxy(
        makeQRTask({ source: 'resin', resinCountryCode: 'jp' }),
      );
      assert.equal(res.skipped, undefined);
      assert.equal(res.releaseTaskId, '');
      assert.equal(res.sourceLabel, 'Resin(JP)');
      assert.deepEqual(res.binding, jpProxy);
      assertZeroPollution(mock.calls);
    },
  );
});

test('source=resin with advanced filters or empty country probes candidates (handling unreachable & RPC throw) and releases isolated lease', async () => {
  const state = new Map<string, string>();
  const origProxy: ProxyBinding = { enabled: true, source: 'resin', ipAddress: '198.51.100.1' };
  const switchedIps: string[] = [];
  const probedTimeouts: number[] = [];
  const releasedIds: string[] = [];
  let probeAttempt = 0;

  await withMockAm(
    {
      ...makeStateHandlers(state),
      'proxy.listCandidates': (p) => {
        const req = (p as { request: Record<string, unknown> }).request;
        assert.equal(req.source, 'resin');
        assert.equal(req.resinCountryCode, 'US');
        assert.equal(req.resinRegionPlaceId, 101);
        assert.deepEqual(req.resinSubscriptionIds, ['sub-1']);
        assert.equal(req.resinResidentialOnly, true);
        return [
          { source: 'resin', id: 'cand-1' },
          { source: 'resin', id: 'cand-2' },
          { source: 'resin', id: 'cand-3' },
        ];
      },
      'proxy.switchWorker': (p) => {
        const req = (p as { request: Record<string, unknown> }).request;
        const tid = String(req.taskId ?? '');
        assert.equal(tid.includes('/'), false);
        assert.equal(req.parentTaskId, tid);
        assert.equal(req.workerId, tid);
        assert.equal(req.allocationScope, tid);
        const candId = String((req.candidate as Record<string, unknown>).id ?? '');
        switchedIps.push(candId);
        return { enabled: true, source: 'resin', ipAddress: `198.51.100.${switchedIps.length}`, label: candId };
      },
      'proxy.probe': (p) => {
        const rec = p as Record<string, unknown>;
        probedTimeouts.push(Number(rec.timeoutMs ?? 0));
        assert.deepEqual(rec.targets, googleProxyValidationTargets());
        probeAttempt += 1;
        if (probeAttempt === 1) return { reachable: false, latencyMs: 100, error: 'dial timeout' };
        if (probeAttempt === 2) throw new Error('probe RPC transient error');
        return { reachable: true, statusCode: 204, latencyMs: 50 };
      },
      'proxy.runtimeState': () => ({ currentProxy: origProxy }),
      'proxy.releaseTask': (p) => {
        releasedIds.push(String((p as Record<string, unknown>).taskId ?? ''));
        return {};
      },
      'browser.setProxy': () => ({}),
      'browser.openURL': () => ({}),
      'browser.getState': () => ({
        url: 'https://accounts.google.com/v3/signin/challenge/iap',
        title: 'Phone',
        readyState: 'complete',
        text: 'Enter phone',
      }),
      'browser.queryElements': () => ({
        elements: [
          {
            selector:
              '#phoneNumberId, input[name="__reservedForPhoneNumberInput_tel"], input[name*="phone" i], input[autocomplete="tel"], input[aria-label*="phone number" i]',
            visible: true,
            enabled: true,
          },
        ],
      }),
      'runtime.now': () => ({ unixMs: 1_000 }),
    },
    (mock) => {
      const task = makeQRTask({
        source: 'resin',
        resinCountryCode: 'US',
        resinRegionPlaceId: 101,
        resinSubscriptionIds: ['sub-1'],
        resinResidentialOnly: true,
      });
      const nextPage = tryGoogleQRSwitchHKProxy(
        testNode,
        makeSelectionProbe(),
        GOOGLE_LOGIN_PAGE.SELECTION,
        true,
        false,
        () => false,
        task,
      );
      assert.equal(nextPage, GOOGLE_LOGIN_PAGE.NEW_PHONE);
      assert.deepEqual(switchedIps, ['cand-1', 'cand-2', 'cand-3']);
      assert.deepEqual(probedTimeouts, [
        GOOGLE_QR_PROXY_PROBE_TIMEOUT_MS,
        GOOGLE_QR_PROXY_PROBE_TIMEOUT_MS,
        GOOGLE_QR_PROXY_PROBE_TIMEOUT_MS,
      ]);
      assert.equal(releasedIds.length, 1);
      assert.equal(releasedIds[0], 'parent_task_1__qr_temp__parent_task_1_worker_2');
      assertZeroPollution(mock.calls);
    },
  );

  // Empty country resin also takes candidate path
  {
    const released: string[] = [];
    await withMockAm(
      {
        ...makeStateHandlers(state),
        'proxy.listCandidates': () => [{ source: 'resin', id: 'rand-1' }],
        'proxy.switchWorker': () => ({ enabled: true, source: 'resin', ipAddress: '203.0.113.9' }),
        'proxy.probe': () => ({ reachable: true, latencyMs: 20 }),
        'proxy.releaseTask': (p) => {
          released.push(String((p as Record<string, unknown>).taskId ?? ''));
          return {};
        },
      },
      (mock) => {
        const res = resolveGoogleQRTemporaryProxy(
          makeQRTask({ source: 'resin', resinCountryCode: '' }),
        );
        assert.equal(res.sourceLabel, 'Resin');
        assert.ok(res.releaseTaskId);
        assert.equal(released.length, 0);
        assertZeroPollution(mock.calls);
      },
    );
  }
});

test('source=resin_manual switches selected IP, probes with 10s timeout, and always releases temp lease on probe failure/throw', async () => {
  const state = new Map<string, string>();
  const task = makeQRTask({ source: 'resin_manual', resinSelectedIp: '198.51.100.77' });

  // 1) Probe reachable -> returns releaseTaskId
  await withMockAm(
    {
      ...makeStateHandlers(state),
      'proxy.switchWorker': (p) => {
        const req = (p as { request: Record<string, unknown> }).request;
        assert.deepEqual(req.candidate, {
          source: 'resin_manual',
          id: '198.51.100.77',
          label: '198.51.100.77',
        });
        return { enabled: true, source: 'resin_manual', ipAddress: '198.51.100.77' };
      },
      'proxy.probe': (p) => {
        assert.equal((p as Record<string, unknown>).timeoutMs, GOOGLE_QR_PROXY_PROBE_TIMEOUT_MS);
        return { reachable: true, latencyMs: 42 };
      },
    },
    (mock) => {
      const res = resolveGoogleQRTemporaryProxy(task);
      assert.equal(res.sourceLabel, 'Resin手选(198.51.100.77)');
      assert.equal(res.releaseTaskId, 'parent_task_1__qr_temp__parent_task_1_worker_2');
      assertZeroPollution(mock.calls);
    },
  );

  // 2) Probe returns unreachable or throws RPC error -> releases temp lease before throwing
  for (const mode of ['unreachable', 'throw'] as const) {
    const released: string[] = [];
    await withMockAm(
      {
        ...makeStateHandlers(state),
        'proxy.switchWorker': () => ({ enabled: true, source: 'resin_manual', ipAddress: '198.51.100.77' }),
        'proxy.probe': () => {
          if (mode === 'throw') throw new Error('probe rpc crashed');
          return { reachable: false, latencyMs: 1000, error: 'connection refused' };
        },
        'proxy.releaseTask': (p) => {
          released.push(String((p as Record<string, unknown>).taskId ?? ''));
          return {};
        },
      },
      (mock) => {
        assert.throws(() => resolveGoogleQRTemporaryProxy(task), /连通性探测失败/);
        assert.deepEqual(released, ['parent_task_1__qr_temp__parent_task_1_worker_2']);
        assertZeroPollution(mock.calls);
      },
    );
  }
});

test('source=manual (single & multiple), source=nex (cached & empty pool), and source=pool rejection', async () => {
  const state = new Map<string, string>();

  // Manual single & multiple
  for (const qrCfg of [
    { source: 'manual', manualMode: 'single', manualProxy: 'http://198.51.100.5:8080' },
    { source: 'manual', manualMode: 'multiple', manualProxies: ['http://198.51.100.5:8080', 'http://198.51.100.6:8080'] },
  ]) {
    const released: string[] = [];
    await withMockAm(
      {
        ...makeStateHandlers(state),
        'proxy.listCandidates': () => [{ source: 'manual', id: 'm-1' }],
        'proxy.switchWorker': () => ({ enabled: true, source: 'manual', host: '198.51.100.5', port: 8080 }),
        'proxy.probe': () => ({ reachable: true, latencyMs: 25 }),
        'proxy.runtimeState': () => ({ currentProxy: { enabled: false } }),
        'proxy.releaseTask': (p) => {
          released.push(String((p as Record<string, unknown>).taskId ?? ''));
          return {};
        },
        'browser.setProxy': () => ({}),
        'browser.clearProxy': () => ({}),
        'browser.openURL': () => ({}),
        'browser.getState': () => ({
          url: 'https://accounts.google.com/v3/signin/challenge/iap',
          title: 'Phone',
          readyState: 'complete',
          text: 'Enter phone',
        }),
        'browser.queryElements': () => ({
          elements: [
            {
              selector:
                '#phoneNumberId, input[name="__reservedForPhoneNumberInput_tel"], input[name*="phone" i], input[autocomplete="tel"], input[aria-label*="phone number" i]',
              visible: true,
              enabled: true,
            },
          ],
        }),
        'runtime.now': () => ({ unixMs: 1_000 }),
      },
      (mock) => {
        const nextPage = tryGoogleQRSwitchHKProxy(
          testNode,
          makeSelectionProbe(),
          GOOGLE_LOGIN_PAGE.SELECTION,
          true,
          false,
          () => false,
          makeQRTask(qrCfg),
        );
        assert.equal(nextPage, GOOGLE_LOGIN_PAGE.NEW_PHONE);
        assert.deepEqual(released, ['parent_task_1__qr_temp__parent_task_1_worker_2']);
        assertZeroPollution(mock.calls);
      },
    );
  }

  // Nex cached success
  await withMockAm(
    {
      ...makeStateHandlers(state),
      'proxy.listCandidates': (p) => {
        assert.equal((p as { request: Record<string, unknown> }).request.nexCountryCode, 'SG');
        return [{ source: 'nex', id: 'nex-sg-1' }];
      },
      'proxy.switchWorker': () => ({ enabled: true, source: 'nex', ipAddress: '203.0.113.101' }),
      'proxy.probe': () => ({ reachable: true, latencyMs: 30 }),
    },
    (mock) => {
      const res = resolveGoogleQRTemporaryProxy(makeQRTask({ source: 'nex', nexCountryCode: 'sg' }));
      assert.equal(res.sourceLabel, 'Nex(SG)');
      assert.ok(res.releaseTaskId);
      assertZeroPollution(mock.calls);
    },
  );

  // Nex empty pool throws clear error
  await withMockAm(
    {
      ...makeStateHandlers(state),
      'proxy.listCandidates': () => [],
    },
    (mock) => {
      assert.throws(
        () => resolveGoogleQRTemporaryProxy(makeQRTask({ source: 'nex', nexCountryCode: 'SG' })),
        /全局 Nex 池暂无可用缓存代理/,
      );
      assertZeroPollution(mock.calls);
    },
  );

  // Pool rejected immediately with zero RPC calls
  await withMockAm(
    {
      ...makeStateHandlers(state),
      'proxy.listCandidates': () => {
        throw new Error('must not list candidates for pool');
      },
      'proxy.switchWorker': () => {
        throw new Error('must not switchWorker for pool');
      },
    },
    (mock) => {
      assert.throws(
        () => resolveGoogleQRTemporaryProxy(makeQRTask({ source: 'pool', poolMode: 'single' })),
        /不支持来源: pool/,
      );
      assertZeroPollution(mock.calls);
    },
  );
});

test('finally fault matrix: setProxy failure, callback throw, pool/bridge & none restore, restore failure', async () => {
  const state = new Map<string, string>();
  const manualTask = makeQRTask({ source: 'manual', manualProxy: 'http://198.51.100.9:8080' });
  const tempBinding: ProxyBinding = { enabled: true, source: 'manual', host: '198.51.100.9', port: 8080 };

  const baseResolveHandlers = () => ({
    ...makeStateHandlers(state),
    'proxy.listCandidates': () => [{ source: 'manual', id: 'm-9' }],
    'proxy.switchWorker': () => tempBinding,
    'proxy.probe': () => ({ reachable: true, latencyMs: 10 }),
  });

  // 1) browserSetProxy(tempProxy) fails -> no redundant restore, STILL releases temp lease
  {
    const released: string[] = [];
    let setCalls = 0;
    let clearCalls = 0;
    await withMockAm(
      {
        ...baseResolveHandlers(),
        'proxy.runtimeState': () => ({ currentProxy: { enabled: true, source: 'pool', identity: 'pool-1' } }),
        'proxy.releaseTask': (p) => {
          released.push(String((p as Record<string, unknown>).taskId ?? ''));
          return {};
        },
        'browser.setProxy': () => {
          setCalls += 1;
          throw new Error('agent offline');
        },
        'browser.clearProxy': () => {
          clearCalls += 1;
          return {};
        },
      },
      (mock) => {
        assert.throws(
          () =>
            tryGoogleQRSwitchHKProxy(
              testNode,
              makeSelectionProbe(),
              GOOGLE_LOGIN_PAGE.SELECTION,
              true,
              false,
              () => false,
              manualTask,
            ),
          /临时切换浏览器到扫码临时代理/,
        );
        assert.equal(setCalls, 1);
        assert.equal(clearCalls, 0);
        assert.deepEqual(released, ['parent_task_1__qr_temp__parent_task_1_worker_2']);
        assertZeroPollution(mock.calls);
      },
    );
  }

  // 2) Business callback (browserOpenURL) throws -> restores orig pool/bridge proxy AND releases temp lease, rethrows business error
  {
    const origPoolProxy: ProxyBinding = {
      enabled: true,
      source: 'pool',
      identity: 'pool-route-42',
      bridge: true,
    };
    const setProxies: Array<Record<string, unknown>> = [];
    const released: string[] = [];
    await withMockAm(
      {
        ...baseResolveHandlers(),
        'proxy.runtimeState': () => ({ currentProxy: origPoolProxy }),
        'proxy.releaseTask': (p) => {
          released.push(String((p as Record<string, unknown>).taskId ?? ''));
          return {};
        },
        'browser.setProxy': (p) => {
          setProxies.push((p as { proxy: Record<string, unknown> }).proxy);
          return {};
        },
        'browser.openURL': () => {
          throw new Error('navigation crashed');
        },
      },
      (mock) => {
        assert.throws(
          () =>
            tryGoogleQRSwitchHKProxy(
              testNode,
              makeSelectionProbe(),
              GOOGLE_LOGIN_PAGE.SELECTION,
              true,
              false,
              () => false,
              manualTask,
            ),
          /navigation crashed/,
        );
        assert.equal(setProxies.length, 2);
        assert.deepEqual(setProxies[0], tempBinding);
        assert.deepEqual(setProxies[1], origPoolProxy);
        assert.deepEqual(released, ['parent_task_1__qr_temp__parent_task_1_worker_2']);
        assertZeroPollution(mock.calls);
      },
    );
  }

  // 3) Original proxy is none (disabled/null) -> calls browser.clearProxy
  {
    let clearCalls = 0;
    const released: string[] = [];
    await withMockAm(
      {
        ...baseResolveHandlers(),
        'proxy.runtimeState': () => ({ currentProxy: { enabled: false } }),
        'proxy.releaseTask': (p) => {
          released.push(String((p as Record<string, unknown>).taskId ?? ''));
          return {};
        },
        'browser.setProxy': () => ({}),
        'browser.clearProxy': () => {
          clearCalls += 1;
          return {};
        },
        'browser.openURL': () => {
          throw new Error('stop here');
        },
      },
      (mock) => {
        assert.throws(
          () =>
            tryGoogleQRSwitchHKProxy(
              testNode,
              makeSelectionProbe(),
              GOOGLE_LOGIN_PAGE.SELECTION,
              true,
              false,
              () => false,
              manualTask,
            ),
          /stop here/,
        );
        assert.equal(clearCalls, 1);
        assert.equal(released.length, 1);
        assertZeroPollution(mock.calls);
      },
    );
  }

  // 4) Restore itself throws -> STILL releases temp lease (even if releaseTask throws), and rethrows '切回原浏览器代理失败'
  {
    const released: string[] = [];
    let setCalls = 0;
    await withMockAm(
      {
        ...baseResolveHandlers(),
        'proxy.runtimeState': () => ({
          currentProxy: { enabled: true, source: 'manual', bridge: true, host: '10.0.0.2', port: 9000 },
        }),
        'proxy.releaseTask': (p) => {
          released.push(String((p as Record<string, unknown>).taskId ?? ''));
          throw new Error('release warning should not mask restore failure');
        },
        'browser.setProxy': () => {
          setCalls += 1;
          if (setCalls === 2) {
            throw new Error('restore route broken');
          }
          return {};
        },
        'browser.openURL': () => ({}),
        'browser.getState': () => ({
          url: 'https://accounts.google.com/v3/signin/challenge/iap',
          title: 'Phone',
          readyState: 'complete',
          text: 'Enter phone',
        }),
        'browser.queryElements': () => ({
          elements: [
            {
              selector:
                '#phoneNumberId, input[name="__reservedForPhoneNumberInput_tel"], input[name*="phone" i], input[autocomplete="tel"], input[aria-label*="phone number" i]',
              visible: true,
              enabled: true,
            },
          ],
        }),
        'runtime.now': () => ({ unixMs: 1_000 }),
      },
      (mock) => {
        assert.throws(
          () =>
            tryGoogleQRSwitchHKProxy(
              testNode,
              makeSelectionProbe(),
              GOOGLE_LOGIN_PAGE.SELECTION,
              true,
              false,
              () => false,
              manualTask,
            ),
          /切回原浏览器代理失败: restore route broken/,
        );
        assert.deepEqual(released, ['parent_task_1__qr_temp__parent_task_1_worker_2']);
        assertZeroPollution(mock.calls);
      },
    );
  }
});

test('probeGoogleQRTemporaryProxy wraps RPC throw safely without leaking exceptions', async () => {
  await withMockAm(
    {
      'proxy.probe': () => {
        throw new Error('probe rpc timeout');
      },
    },
    () => {
      const res = probeGoogleQRTemporaryProxy({ enabled: true, host: '1.2.3.4', port: 8080 });
      assert.deepEqual(res, { reachable: false, error: 'probe rpc timeout' });
    },
  );
});

test('phone_verification recoverGoogleNewPhonePage restores config from runtime state, rethrows restore failure (B3), and warns on ordinary failure', async () => {
  const qrUrl = 'https://accounts.google.com/v3/signin/challenge/iap/qrcode';
  const phoneUrl = 'https://accounts.google.com/v3/signin/challenge/iap';

  // Case A: B3 — restore failure MUST propagate out of recoverGoogleNewPhonePage
  {
    const state = new Map<string, string>();
    const released: string[] = [];
    let setCalls = 0;

    await withMockAm(
      {
        ...makeStateHandlers(state),
        'proxy.listCandidates': () => [{ source: 'manual', id: 'm-pv-1' }],
        'proxy.switchWorker': (p) => {
          const req = (p as { request: Record<string, unknown> }).request;
          assert.equal(req.taskId, 'pv_parent__qr_temp__pv_parent_w1');
          return { enabled: true, source: 'manual', host: '198.51.100.21', port: 8080 };
        },
        'proxy.probe': () => ({ reachable: true, latencyMs: 15 }),
        'proxy.runtimeState': () => ({
          currentProxy: { enabled: true, source: 'resin', ipAddress: '198.51.100.1' },
        }),
        'proxy.releaseTask': (p) => {
          released.push(String((p as Record<string, unknown>).taskId ?? ''));
          return {};
        },
        'browser.setProxy': () => {
          setCalls += 1;
          if (setCalls === 2) {
            throw new Error('restore failed during phone recovery');
          }
          return {};
        },
        'browser.click': () => ({}),
        'browser.getState': () => ({
          url: qrUrl,
          title: 'Verify it is you',
          readyState: 'complete',
          text: 'Scan the QR code with your phone',
        }),
        'browser.queryElements': () => ({ elements: [] }),
        'runtime.now': () => ({ unixMs: 1_000 }),
        'runtime.sleep': () => ({}),
      },
      (mock) => {
        // Sync runtime state as initialize/family_setup would
        syncGoogleQRProxyRuntimeState(
          makeQRTask({ source: 'manual', manualProxy: 'http://198.51.100.21:8080' }),
          { parentTaskId: 'pv/parent', workerId: 'pv/parent/w1', executionId: 'exec-pv-1' },
        );
        state.set(
          STATE_PROXY_BINDING,
          JSON.stringify({ enabled: true, source: 'resin', ipAddress: '198.51.100.1' }),
        );

        assert.throws(
          () => recoverGoogleNewPhonePage(testNode),
          /切回原浏览器代理失败: restore failed during phone recovery/,
        );
        assert.deepEqual(released, ['pv_parent__qr_temp__pv_parent_w1']);
        assertZeroPollution(mock.calls);
      },
    );
  }

  // Case B: Ordinary temporary proxy acquisition error logs warn and does not abort transition
  {
    const state = new Map<string, string>();
    const warnLogs: string[] = [];
    let pollStep = 0;
    let nowMs = 1_000;

    await withMockAm(
      {
        ...makeStateHandlers(state),
        'runtime.log': (p) => {
          const rec = p as Record<string, unknown>;
          if (rec.level === 'warn') warnLogs.push(String(rec.message ?? ''));
          return {};
        },
        'proxy.listCandidates': () => {
          throw new Error('temporary manual source unreachable');
        },
        'browser.click': () => ({}),
        'browser.getState': () => {
          // First 2 probes are initial probe in recoverGoogleNewPhonePage + first loop tick on QR page;
          // subsequent tick transitions to new phone page.
          const onPhonePage = pollStep >= 4;
          pollStep += 1;
          return {
            url: onPhonePage ? phoneUrl : qrUrl,
            title: onPhonePage ? 'Verify phone' : 'Verify it is you',
            readyState: 'complete',
            text: onPhonePage ? 'Enter a phone number' : 'Scan the QR code with your phone',
          };
        },
        'browser.queryElements': () => {
          if (pollStep >= 5) {
            return {
              elements: [
                {
                  selector:
                    '#phoneNumberId, input[name="__reservedForPhoneNumberInput_tel"], input[name*="phone" i], input[autocomplete="tel"], input[aria-label*="phone number" i]',
                  visible: true,
                  enabled: true,
                },
              ],
            };
          }
          return { elements: [] };
        },
        'runtime.now': () => {
          nowMs += 20;
          return { unixMs: nowMs };
        },
        'runtime.sleep': () => ({}),
      },
      (mock) => {
        syncGoogleQRProxyRuntimeState(
          makeQRTask({ source: 'manual', manualProxy: 'http://198.51.100.21:8080' }),
          { parentTaskId: 'pv/parent', workerId: 'pv/parent/w2', executionId: 'exec-pv-2' },
        );

        assert.doesNotThrow(() => recoverGoogleNewPhonePage(testNode));
        assert.ok(
          warnLogs.some((m) => m.includes('更换手机号返回扫码页后切换扫码临时代理失败')),
          `expected warn log, got: ${JSON.stringify(warnLogs)}`,
        );
        assertZeroPollution(mock.calls);
      },
    );
  }
});
