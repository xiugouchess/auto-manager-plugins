import assert from 'node:assert/strict';
import test from 'node:test';
import { withMockAm } from '@am/sdk/testing';
import type { ControlNode } from '@am/compat';
import { MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH } from '../src/contract.ts';
import {
  ERR_GOOGLE_KEEP_ALIVE_PAGE_LOAD_TIMEOUT,
  GoogleKeepAliveProxyFailover,
  cryptoRandInt,
  isGoogleKeepAliveAmbiguousTimeoutError,
  isGoogleKeepAliveDefiniteProxyError,
  isGoogleKeepAliveFailoverAllowed,
} from '../src/nodes/keep_alive.ts';
import {
  STATE_NAV_PROTOCOL_RETRIED_URL,
  isGoogleNetworkProtocolNavigationError,
} from '../src/nodes/navigation_error.ts';
import {
  STATE_PROXY_BINDING,
  googleProxyValidationTargets,
  type RuntimeTask,
} from '../src/runtime.ts';

const testNode = { id: 'keep-alive-node-1' } as ControlNode;

function makeKeepAliveTask(moduleCfg: Record<string, unknown> = {}): RuntimeTask {
  return {
    id: 'task-ka-1',
    parentTaskId: 'parent-ka-1',
    executionId: 'exec-ka-1',
    workerId: 'worker-ka-1',
    config: {
      runtime: { workflow: 'protocol_login' },
      module: moduleCfg,
    },
  } as unknown as RuntimeTask;
}

test('cryptoRandInt stays strictly within unsigned bounds even when top bit is set', () => {
  const prevAm = (globalThis as Record<string, unknown>).am;
  const samples = ['ffffffff', '80000000', 'deadbeef', '00000000', '7fffffff', 'fedcba98'];
  let idx = 0;
  (globalThis as Record<string, unknown>).am = {
    crypto: {
      randomBytes: () => ({ data: samples[idx++ % samples.length] }),
    },
  };
  try {
    for (let i = 0; i < samples.length; i++) {
      const waitSec = cryptoRandInt(20, 60);
      assert.ok(waitSec >= 20 && waitSec <= 60, `waitSec out of range: ${waitSec}`);
      const deltaY = cryptoRandInt(560, 820);
      assert.ok(deltaY >= 560 && deltaY <= 820, `deltaY out of range: ${deltaY}`);
    }
  } finally {
    if (prevAm === undefined) {
      delete (globalThis as Record<string, unknown>).am;
    } else {
      (globalThis as Record<string, unknown>).am = prevAm;
    }
  }
});

test('keep-alive error classifiers distinguish definite proxy faults, ambiguous timeouts, and business errors', () => {
  const definiteErrors = [
    new Error('Browser navigation failed: chrome-error://chromewebdata/ (net::ERR_SOCKS_CONNECTION_FAILED)'),
    new Error('Browser navigation failed: chrome-error://chromewebdata/ (net::ERR_PROXY_CONNECTION_FAILED)'),
    new Error('net::ERR_TUNNEL_CONNECTION_FAILED'),
    new Error('net::ERR_CONNECTION_RESET'),
    new Error('net::ERR_CONNECTION_TIMED_OUT'),
    new Error('net::ERR_TIMED_OUT'),
    new Error('net::ERR_EMPTY_RESPONSE'),
    new Error('net::ERR_NAME_NOT_RESOLVED'),
    new Error('about:neterror?e=proxyConnectFailure&u=https%3A//www.youtube.com/shorts'),
    new Error('about:neterror?e=connectionFailure&u=https%3A//www.youtube.com/shorts'),
    new Error('about:neterror?e=netTimeout&u=https%3A//www.youtube.com/shorts'),
    new Error('about:neterror?e=netReset&u=https%3A//www.youtube.com/shorts'),
    new Error('NS_ERROR_PROXY_CONNECTION_REFUSED'),
    new Error('NS_ERROR_NET_TIMEOUT'),
    new Error('socks connect tcp 127.0.0.1:1080->youtube.com:443: EOF'),
  ];
  for (const err of definiteErrors) {
    assert.equal(
      isGoogleKeepAliveDefiniteProxyError(err),
      true,
      `expected definite proxy error: ${err.message}`,
    );
    assert.equal(
      isGoogleKeepAliveAmbiguousTimeoutError(err),
      false,
      `definite error must not also be ambiguous: ${err.message}`,
    );
  }
  assert.equal(isGoogleNetworkProtocolNavigationError(definiteErrors[0].message), true);

  const ambiguousErrors = [
    new Error(ERR_GOOGLE_KEEP_ALIVE_PAGE_LOAD_TIMEOUT),
    new Error('browser.getState failed: get_state timed out after 30s'),
    new Error('navigation timed out: the page did not commit'),
    new Error('command timeout waiting for renderer'),
  ];
  for (const err of ambiguousErrors) {
    assert.equal(
      isGoogleKeepAliveDefiniteProxyError(err),
      false,
      `ambiguous timeout must not be definite: ${err.message}`,
    );
    assert.equal(
      isGoogleKeepAliveAmbiguousTimeoutError(err),
      true,
      `expected ambiguous timeout error: ${err.message}`,
    );
  }

  const nonFailoverErrors = [
    new Error('密码错误'),
    new Error('Google 账号已被停用'),
    new Error('net::ERR_CERT_AUTHORITY_INVALID'),
    new Error('about:certerror'),
    new Error('HTTP 407 Proxy Authentication Required'),
    new Error('context canceled'),
  ];
  for (const err of nonFailoverErrors) {
    assert.equal(
      isGoogleKeepAliveDefiniteProxyError(err),
      false,
      `business/non-proxy error must not be definite: ${err.message}`,
    );
    assert.equal(
      isGoogleKeepAliveAmbiguousTimeoutError(err),
      false,
      `business/non-proxy error must not be ambiguous: ${err.message}`,
    );
  }
});

test('isGoogleKeepAliveFailoverAllowed respects rotatable flag, task auto_switch, and independent switch', () => {
  assert.equal(isGoogleKeepAliveFailoverAllowed({}, null), false);
  assert.equal(
    isGoogleKeepAliveFailoverAllowed(
      { [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH]: false },
      { networkFaultPolicy: 'plugin_only', rotatable: true, faultSwitchCount: 0, switchedByFault: false, temporaryOverride: false },
    ),
    false,
  );
  assert.equal(
    isGoogleKeepAliveFailoverAllowed(
      { [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH]: true },
      { networkFaultPolicy: 'plugin_only', rotatable: true, faultSwitchCount: 0, switchedByFault: false, temporaryOverride: false },
    ),
    true,
  );
  assert.equal(
    isGoogleKeepAliveFailoverAllowed(
      { [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH]: false },
      { networkFaultPolicy: 'auto_switch', rotatable: true, faultSwitchCount: 0, switchedByFault: false, temporaryOverride: false },
    ),
    true,
  );
  assert.equal(
    isGoogleKeepAliveFailoverAllowed(
      { [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH]: true },
      { networkFaultPolicy: 'auto_switch', rotatable: false, faultSwitchCount: 0, switchedByFault: false, temporaryOverride: false },
    ),
    false,
  );
});

test('GoogleKeepAliveProxyFailover never calls proxy.failover when disabled under plugin_only or non-rotatable', async () => {
  for (const rtState of [
    { networkFaultPolicy: 'plugin_only', rotatable: true, faultSwitchCount: 0, switchedByFault: false, temporaryOverride: false },
    { networkFaultPolicy: 'auto_switch', rotatable: false, faultSwitchCount: 0, switchedByFault: false, temporaryOverride: false },
  ]) {
    await withMockAm(
      {
        'proxy.runtimeState': () => rtState,
        'proxy.failover': () => {
          throw new Error('proxy.failover must not be called');
        },
        'runtime.log': () => ({}),
      },
      (mock) => {
        const failover = new GoogleKeepAliveProxyFailover(
          makeKeepAliveTask({
            [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH]: rtState.rotatable ? false : true,
          }),
        );
        assert.equal(failover.allowKeepAliveFailover, false);
        assert.equal(
          failover.tryRecover(testNode, new Error('net::ERR_PROXY_CONNECTION_FAILED')),
          false,
        );
        assert.equal(
          failover.tryRecover(testNode, new Error(ERR_GOOGLE_KEEP_ALIVE_PAGE_LOAD_TIMEOUT)),
          false,
        );
        assert.equal(mock.calls.filter((c) => c.cap === 'proxy.failover').length, 0);
      },
    );
  }
});

test('GoogleKeepAliveProxyFailover handles definite error directly and probes first on ambiguous timeout', async () => {
  const nextProxy1 = {
    enabled: true,
    source: 'resin',
    identity: '203.0.113.11',
    ipAddress: '203.0.113.11',
    label: 'US-11',
  };
  const nextProxy2 = {
    enabled: true,
    source: 'resin',
    identity: '203.0.113.22',
    ipAddress: '203.0.113.22',
    label: 'US-22',
  };

  // Path 1: Definite proxy error -> proxy.failover without probeCurrentFirst
  {
    const state = new Map<string, string>([
      [STATE_NAV_PROTOCOL_RETRIED_URL, 'keep-alive-node-1|https://www.youtube.com/shorts'],
    ]);
    await withMockAm(
      {
        'proxy.runtimeState': () => ({
          networkFaultPolicy: 'plugin_only',
          rotatable: true,
          faultSwitchCount: 0,
          switchedByFault: false,
          temporaryOverride: false,
        }),
        'proxy.failover': (params) => {
          const rec = (params ?? {}) as Record<string, unknown>;
          assert.equal(rec.probeCurrentFirst, undefined);
          assert.deepEqual(rec.validationTargets, googleProxyValidationTargets());
          assert.match(String(rec.reason ?? ''), /ERR_PROXY_CONNECTION_FAILED/);
          return {
            switched: true,
            proxy: nextProxy1,
            faultSwitchCount: 1,
          };
        },
        'runtime.stateGet': (p) => {
          const key = String((p as Record<string, unknown>).key ?? '');
          return { exists: state.has(key), value: state.get(key) ?? '' };
        },
        'runtime.stateSet': (p) => {
          const rec = p as Record<string, unknown>;
          state.set(String(rec.key ?? ''), String(rec.value ?? ''));
          return {};
        },
        'runtime.log': () => ({}),
      },
      (mock) => {
        const failover = new GoogleKeepAliveProxyFailover(
          makeKeepAliveTask({ [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH]: true }),
        );
        assert.equal(failover.allowKeepAliveFailover, true);
        const recovered = failover.tryRecover(
          testNode,
          new Error('net::ERR_PROXY_CONNECTION_FAILED'),
        );
        assert.equal(recovered, true);
        assert.equal(failover.consecutive, 1);
        assert.equal(failover.total, 1);
        assert.deepEqual(JSON.parse(state.get(STATE_PROXY_BINDING) ?? '{}'), nextProxy1);
        assert.equal(state.get(STATE_NAV_PROTOCOL_RETRIED_URL), '');
        assert.equal(mock.calls.filter((c) => c.cap === 'proxy.failover').length, 1);
      },
    );
  }

  // Path 2A: Ambiguous timeout -> probeCurrentFirst: true -> probe reachable -> do not switch
  {
    const state = new Map<string, string>([
      [STATE_PROXY_BINDING, JSON.stringify(nextProxy1)],
    ]);
    const logs: string[] = [];
    await withMockAm(
      {
        'proxy.runtimeState': () => ({
          networkFaultPolicy: 'auto_switch',
          rotatable: true,
          faultSwitchCount: 1,
          switchedByFault: true,
          temporaryOverride: false,
        }),
        'proxy.failover': (params) => {
          const rec = (params ?? {}) as Record<string, unknown>;
          assert.equal(rec.probeCurrentFirst, true);
          assert.deepEqual(rec.validationTargets, googleProxyValidationTargets());
          return {
            switched: false,
            reason: 'current_proxy_healthy',
            probe: { reachable: true, statusCode: 204, latencyMs: 120 },
            faultSwitchCount: 1,
          };
        },
        'runtime.stateGet': (p) => {
          const key = String((p as Record<string, unknown>).key ?? '');
          return { exists: state.has(key), value: state.get(key) ?? '' };
        },
        'runtime.stateSet': (p) => {
          const rec = p as Record<string, unknown>;
          state.set(String(rec.key ?? ''), String(rec.value ?? ''));
          return {};
        },
        'runtime.log': (p) => {
          logs.push(String((p as Record<string, unknown>).message ?? ''));
          return {};
        },
      },
      () => {
        const failover = new GoogleKeepAliveProxyFailover(makeKeepAliveTask({}));
        const recovered = failover.tryRecover(testNode, new Error('get_state timed out after 30s'));
        assert.equal(recovered, false);
        assert.equal(failover.consecutive, 0);
        assert.deepEqual(JSON.parse(state.get(STATE_PROXY_BINDING) ?? '{}'), nextProxy1);
        assert.ok(
          logs.some((msg) =>
            msg.includes('YouTube 保活超时但当前代理探活连通正常，判定非代理故障，不切换代理'),
          ),
          `expected healthy probe log, got: ${JSON.stringify(logs)}`,
        );
      },
    );
  }

  // Path 2B: Ambiguous timeout -> probeCurrentFirst: true -> probe unreachable & switched -> update STATE_PROXY_BINDING
  {
    const state = new Map<string, string>([
      [STATE_PROXY_BINDING, JSON.stringify(nextProxy1)],
      [STATE_NAV_PROTOCOL_RETRIED_URL, 'keep-alive-node-1|https://www.youtube.com/shorts'],
    ]);
    await withMockAm(
      {
        'proxy.runtimeState': () => ({
          networkFaultPolicy: 'plugin_only',
          rotatable: true,
          faultSwitchCount: 1,
          switchedByFault: true,
          temporaryOverride: false,
        }),
        'proxy.failover': (params) => {
          const rec = (params ?? {}) as Record<string, unknown>;
          assert.equal(rec.probeCurrentFirst, true);
          assert.deepEqual(rec.validationTargets, googleProxyValidationTargets());
          return {
            switched: true,
            proxy: nextProxy2,
            probe: { reachable: false, latencyMs: 6000, error: 'dial timeout' },
            faultSwitchCount: 2,
          };
        },
        'runtime.stateGet': (p) => {
          const key = String((p as Record<string, unknown>).key ?? '');
          return { exists: state.has(key), value: state.get(key) ?? '' };
        },
        'runtime.stateSet': (p) => {
          const rec = p as Record<string, unknown>;
          state.set(String(rec.key ?? ''), String(rec.value ?? ''));
          return {};
        },
        'runtime.log': () => ({}),
      },
      () => {
        const failover = new GoogleKeepAliveProxyFailover(
          makeKeepAliveTask({ [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH]: true }),
        );
        const recovered = failover.tryRecover(
          testNode,
          new Error(ERR_GOOGLE_KEEP_ALIVE_PAGE_LOAD_TIMEOUT),
        );
        assert.equal(recovered, true);
        assert.equal(failover.consecutive, 1);
        assert.equal(failover.total, 2);
        assert.deepEqual(JSON.parse(state.get(STATE_PROXY_BINDING) ?? '{}'), nextProxy2);
        assert.equal(state.get(STATE_NAV_PROTOCOL_RETRIED_URL), '');
      },
    );
  }
});

test('GoogleKeepAliveProxyFailover enforces consecutive limit (3) and shared run limit (8)', async () => {
  let switchCalls = 0;
  await withMockAm(
    {
      'proxy.runtimeState': () => ({
        networkFaultPolicy: 'plugin_only',
        rotatable: true,
        faultSwitchCount: 0,
        switchedByFault: false,
        temporaryOverride: false,
      }),
      'proxy.failover': () => {
        switchCalls++;
        return {
          switched: true,
          proxy: {
            enabled: true,
            source: 'resin',
            identity: `203.0.113.${switchCalls}`,
            ipAddress: `203.0.113.${switchCalls}`,
          },
          faultSwitchCount: switchCalls,
        };
      },
      'runtime.stateGet': () => ({ exists: false, value: '' }),
      'runtime.stateSet': () => ({}),
      'runtime.log': () => ({}),
    },
    () => {
      const failover = new GoogleKeepAliveProxyFailover(
        makeKeepAliveTask({ [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH]: true }),
      );
      assert.equal(failover.tryRecover(testNode, new Error('net::ERR_CONNECTION_RESET')), true);
      assert.equal(failover.tryRecover(testNode, new Error('net::ERR_CONNECTION_RESET')), true);
      assert.equal(failover.tryRecover(testNode, new Error('net::ERR_CONNECTION_RESET')), true);
      assert.equal(failover.tryRecover(testNode, new Error('net::ERR_CONNECTION_RESET')), false);
      assert.equal(switchCalls, 3);

      failover.markHealthy();
      assert.equal(failover.tryRecover(testNode, new Error('net::ERR_CONNECTION_RESET')), true);
      assert.equal(switchCalls, 4);
    },
  );

  await withMockAm(
    {
      'proxy.runtimeState': () => ({
        networkFaultPolicy: 'auto_switch',
        rotatable: true,
        faultSwitchCount: 8,
        switchedByFault: true,
        temporaryOverride: false,
      }),
      'proxy.failover': () => {
        throw new Error('must not exceed shared run limit');
      },
      'runtime.log': () => ({}),
    },
    () => {
      const failover = new GoogleKeepAliveProxyFailover(makeKeepAliveTask({}));
      assert.equal(failover.tryRecover(testNode, new Error('net::ERR_CONNECTION_RESET')), false);
    },
  );
});
