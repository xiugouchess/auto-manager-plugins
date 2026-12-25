import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AmError,
  isErrorCode,
  outcomeComplete,
  outcomeFailed,
  outcomeSignal,
  outcomeSkipped,
  registerPlugin,
} from '@am/sdk';
import { createMockAm, loadPluginForTest, withMockAm } from '@am/sdk/testing';
import {
  CAPABILITY,
  NODE_STATUS,
  OBSERVATION_SOURCE,
  SETTING_CONTROL,
  accountField,
  cloneConfigValue,
  configHelpers,
  httpRequest,
  isUnsafeKey,
  nodeDefinition,
  normalizeCommonConfig,
  observation,
  openProtocolClient,
  settingsField,
  settingsSection,
  waitUntil,
  workflowTransitions,
} from '../src/index.ts';

test('createMockAm freezes am, captures logs, and propagates error codes', async () => {
  await withMockAm(
    {
      'http.request': () => {
        throw new AmError('EGRESS_PROXY_REQUIRED', 'proxy required');
      },
    },
    (ctrl) => {
      assert.ok(Object.isFrozen(am));
      assert.ok(Object.isFrozen(am.http));

      am.log.info('starting', { step: 1 });
      am.log.warn('retrying');
      am.log.error('failed');
      assert.equal(ctrl.logs.length, 3);
      assert.equal(ctrl.logs[0].level, 'info');
      assert.equal(ctrl.logs[1].level, 'warn');
      assert.equal(ctrl.logs[2].level, 'error');

      assert.throws(
        () => am.http.request({ url: 'https://example.com' }),
        (err: unknown) => isErrorCode(err, 'EGRESS_PROXY_REQUIRED'),
      );

      assert.throws(
        () => am.sms.enabled({}),
        (err: unknown) => isErrorCode(err, 'CAPABILITY_UNAVAILABLE'),
      );

      assert.throws(
        () => am.call('twofa.listAccounts', {}),
        (err: unknown) => isErrorCode(err, 'UNKNOWN_CAPABILITY'),
      );
    },
  );
  assert.equal((globalThis as { am?: unknown }).am, undefined);
});

test('loadPluginForTest registers plugin via am.register and invokes describe/executeNode', () => {
  const { plugin } = loadPluginForTest(() =>
    registerPlugin({
      describe() {
        return {
          modules: [{ id: 'sample', name: 'Sample', defaultWorkflow: 'main' }],
          nodes: [
            nodeDefinition({
              id: 'check',
              name: 'Check',
              capabilities: [CAPABILITY.BROWSER, CAPABILITY.ACCOUNT_POOL],
              observations: [observation(OBSERVATION_SOURCE.HTTP_RESPONSE, ['ok', 'error'])],
            }),
          ],
        };
      },
      executeNode(req) {
        if (req.nodeId === 'skip_me') {
          return outcomeSkipped({ resultMessage: 'skipped' });
        }
        if (req.nodeId === 'fail_me') {
          return outcomeFailed('boom', { resultCode: 'exception' });
        }
        if (req.nodeId === 'jump') {
          return outcomeSignal('retry', { attempt: 2 });
        }
        return outcomeComplete({ ok: true });
      },
    }),
  );

  assert.equal(plugin.describe().modules?.[0].id, 'sample');
  assert.deepEqual(plugin.executeNode?.({ nodeId: 'a' }), {
    status: NODE_STATUS.COMPLETE,
    data: { ok: true },
  });
  assert.deepEqual(plugin.executeNode?.({ nodeId: 'skip_me' }), {
    status: NODE_STATUS.SKIPPED,
    resultMessage: 'skipped',
  });
  assert.deepEqual(plugin.executeNode?.({ nodeId: 'fail_me' }), {
    status: NODE_STATUS.FAILED,
    signal: 'failed',
    resultCode: 'exception',
    resultMessage: 'boom',
  });
  assert.deepEqual(plugin.executeNode?.({ nodeId: 'jump' }), {
    status: NODE_STATUS.COMPLETE,
    signal: 'retry',
    data: { attempt: 2 },
  });
});

test('createMockAm enforces maxHostCalls limit', () => {
  const ctrl = createMockAm(
    { 'runtime.now': () => ({ unixMs: 1234 }) },
    { maxHostCalls: 2 },
  );
  const uninstall = ctrl.install();
  try {
    assert.equal(am.runtime.now().unixMs, 1234);
    assert.equal(am.runtime.now().unixMs, 1234);
    assert.throws(
      () => am.runtime.now(),
      (err: unknown) => isErrorCode(err, 'HOST_CALL_LIMIT'),
    );
  } finally {
    uninstall();
  }
});

test('task builders emit canonical JSON shapes and normalizeCommonConfig works', () => {
  const section = settingsSection({
    id: 'custom',
    label: '自定义设置',
    items: [
      settingsField({
        key: 'module.apiToken',
        label: 'API Token',
        controlType: SETTING_CONTROL.SECRET,
      }),
    ],
  });
  assert.equal(section.label, '自定义设置');
  assert.equal('title' in section, false);
  assert.equal(section.items[0].controlType, 'secret');
  assert.equal('type' in section.items[0], false);

  const transitions = workflowTransitions([
    { from: 'init', to: 'run' },
    { from: 'run', signal: 'failed', failFlow: true, endFlow: true },
  ]);
  assert.equal(transitions[0].signal, 'default');
  assert.equal(transitions[1].failFlow, true);

  const field = accountField({
    key: 'tags',
    label: '标签',
    pools: ['google'],
    display: { type: 'multi_badge', valueTones: { pro: 'success' } },
  });
  assert.deepEqual(field.pools, ['google']);

  const cfg = normalizeCommonConfig(
    {
      runtime: { workflow: ' main ', executionMode: 'DEBUG' },
      account: { source: ' Google ', statusFilters: ['Normal', 'normal'] },
      proxy: { source: '', rotationInterval: 0 },
      module: { extra: 'keep' },
    },
    { module: { region: 'sg' } },
  );
  assert.equal(cfg.runtime.workflow, 'main');
  assert.equal(cfg.runtime.executionRange, 'full');
  assert.equal(cfg.runtime.executionMode, 'debug');
  assert.equal(cfg.account?.source, 'google');
  assert.deepEqual(cfg.account?.statusFilters, ['normal']);
  assert.equal(cfg.proxy?.source, 'none');
  assert.equal(cfg.proxy?.rotationInterval, 1);
  assert.equal(configHelpers.getString(cfg.module, 'region'), 'sg');
  assert.equal(configHelpers.getString(cfg.module, 'extra'), 'keep');
});

test('httpRequest, openProtocolClient, and waitUntil integrate cleanly with mock am', async () => {
  let tick = 0;
  await withMockAm(
    {
      'http.request': (params) => {
        const req = params as { url: string; body?: string; headers?: Record<string, string> };
        assert.equal(req.headers?.['Content-Type'], 'application/json');
        return {
          status: 200,
          headers: { 'X-Trace': ['abc'] },
          bodyBase64: Buffer.from(JSON.stringify({ echo: JSON.parse(req.body ?? '{}') })).toString(
            'base64',
          ),
          finalUrl: req.url,
        };
      },
      'protocol.open': () => ({ handle: 'h_1' }),
      'protocol.request': () => ({
        status: 201,
        headers: { 'Set-Cookie': ['sid=1'] },
        bodyBase64: Buffer.from('created').toString('base64'),
        finalUrl: 'https://api.test/done',
        cookies: [{ name: 'sid', value: '1' }],
      }),
      'protocol.close': () => ({ closed: true }),
      'runtime.now': () => ({ unixMs: 1000 + tick * 50 }),
      'runtime.sleep': () => {
        tick += 1;
        return { sleptMs: 50 };
      },
    },
    () => {
      const resp = httpRequest({ method: 'POST', url: 'https://api.test/post', json: { a: 1 } });
      assert.equal(resp.status, 200);
      assert.equal(resp.header('x-trace'), 'abc');
      assert.deepEqual(resp.json(), { echo: { a: 1 } });

      const client = openProtocolClient({ baseUrl: 'https://api.test' });
      const pResp = client.request({ method: 'POST', url: 'https://api.test/done', json: { ok: true } });
      assert.equal(pResp.status, 201);
      assert.equal(pResp.text(), 'created');
      assert.equal(pResp.cookies[0].name, 'sid');
      client.close();

      let attempts = 0;
      const value = waitUntil(500, 50, () => {
        attempts += 1;
        return attempts >= 3 ? 'ready' : null;
      });
      assert.equal(value, 'ready');
      assert.equal(attempts, 3);
    },
  );
});

test('task helpers defend against prototype pollution, shared references, invalid numbers, and sparse arrays', () => {
  assert.equal(isUnsafeKey('__proto__'), true);
  assert.equal(isUnsafeKey('constructor'), true);
  assert.equal(isUnsafeKey('prototype'), true);
  assert.equal(isUnsafeKey('safeKey'), false);

  const polluted = JSON.parse('{"__proto__":{"polluted":true},"nested":{"constructor":{"x":1},"prototype":{"y":2},"ok":1}}') as Record<string, unknown>;
  const merged = configHelpers.mergeDefaults(
    { arr: [{ a: 1 }], keptArr: [{ b: 2 }], nested: { base: true } },
    { ...polluted, arr: [{ c: 3 }] },
  );
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(merged, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(merged.nested as Record<string, unknown>, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(merged.nested as Record<string, unknown>, 'prototype'), false);
  assert.equal((merged.nested as Record<string, unknown>).ok, 1);
  assert.equal((merged.nested as Record<string, unknown>).base, true);
  assert.deepEqual(merged.arr, [{ c: 3 }]);

  // Mutating returned arrays/objects must not leak back to defaults or caller input.
  const defArr = [{ b: 2 }];
  const inArr = [{ c: 3 }];
  const merged2 = configHelpers.mergeDefaults({ keptArr: defArr, arr: [] }, { arr: inArr });
  (merged2.keptArr as Array<{ b: number }>)[0].b = 99;
  (merged2.arr as Array<{ c: number }>)[0].c = 88;
  assert.equal(defArr[0].b, 2);
  assert.equal(inArr[0].c, 3);

  const cloned = cloneConfigValue({ a: [{ x: 1 }], __proto__: undefined });
  assert.deepEqual(cloned, { a: [{ x: 1 }] });

  // Builder deep-cloning checks
  const vis = { all: [{ key: 'a', op: 'equals', values: ['1'] }] };
  const opts = [{ value: 'v1', label: 'L1', visibility: vis }];
  const val = { required: true, min: 1 };
  const meta = { nested: { tag: 'x' } };
  const item = settingsField({
    key: 'module.x',
    label: 'X',
    controlType: SETTING_CONTROL.TEXT,
    options: opts,
    visibility: vis,
    validation: val,
    meta,
  });
  const section = settingsSection({ id: 's', label: 'S', visibility: vis, items: [item] });
  vis.all[0].values![0] = 'mutated';
  val.min = 999;
  (meta.nested as { tag: string }).tag = 'mutated';
  assert.equal(item.visibility?.all?.[0].values?.[0], '1');
  assert.equal(item.options?.[0].visibility?.all?.[0].values?.[0], '1');
  assert.equal(item.validation?.min, 1);
  assert.equal((item.meta?.nested as { tag: string }).tag, 'x');
  assert.equal(section.items[0].validation?.min, 1);

  const display = { type: 'badge', valueTones: { ok: 'success' } };
  const field = accountField({ key: 'k', label: 'K', display });
  display.valueTones.ok = 'danger';
  assert.equal((field.display as { valueTones?: Record<string, string> })?.valueTones?.ok, 'success');

  const obs = [observation(OBSERVATION_SOURCE.HTTP_RESPONSE, ['s1'])];
  const contract = { resultCodes: [{ code: 'ok', label: 'OK' }] };
  const outcomes = [{ signal: 'default', label: 'Done' }];
  const node = nodeDefinition({ id: 'n', name: 'N', observations: obs, dataContract: contract, outcomes });
  obs[0].states![0] = 'mutated';
  contract.resultCodes[0].label = 'MUT';
  outcomes[0].label = 'MUT';
  assert.equal((node.observations as Array<{ states?: string[] }>)[0].states?.[0], 's1');
  assert.equal((node.dataContract as { resultCodes: Array<{ label: string }> }).resultCodes[0].label, 'OK');
  assert.equal((node.outcomes as Array<{ label: string }>)[0].label, 'Done');

  // getBool rejects NaN / +/-Infinity and handles finite numbers.
  assert.equal(configHelpers.getBool({ v: Number.NaN }, 'v', true), true);
  assert.equal(configHelpers.getBool({ v: Number.POSITIVE_INFINITY }, 'v', false), false);
  assert.equal(configHelpers.getBool({ v: Number.NEGATIVE_INFINITY }, 'v', true), true);
  assert.equal(configHelpers.getBool({ v: 0 }, 'v', true), false);
  assert.equal(configHelpers.getBool({ v: -3 }, 'v', false), true);

  // getInt validates finite safe integers and strict integer strings.
  assert.equal(configHelpers.getInt({ v: Number.NaN }, 'v', 7), 7);
  assert.equal(configHelpers.getInt({ v: Number.MAX_SAFE_INTEGER + 2 }, 'v', 7), 7);
  assert.equal(configHelpers.getInt({ v: 3.9 }, 'v', 7), 3);
  assert.equal(configHelpers.getInt({ v: ' -42 ' }, 'v', 7), -42);
  assert.equal(configHelpers.getInt({ v: '+15' }, 'v', 7), 15);
  assert.equal(configHelpers.getInt({ v: '12abc' }, 'v', 7), 7);
  assert.equal(configHelpers.getInt({ v: '3.14' }, 'v', 7), 7);
  assert.equal(configHelpers.getInt({ v: '9007199254740993' }, 'v', 7), 7);

  // normalizeStringList skips sparse array holes safely.
  const sparse: unknown[] = [];
  sparse[0] = ' Alpha ';
  sparse[2] = 'beta';
  sparse.length = 4;
  assert.deepEqual(configHelpers.normalizeStringList(sparse, { lowercase: true }), ['alpha', 'beta']);
});

test('httpRequest and openProtocolClient reject multiple request body options', async () => {
  await withMockAm(
    {
      'protocol.open': () => ({ handle: 'h_body' }),
      'protocol.close': () => null,
    },
    () => {
      assert.throws(
        () => httpRequest({ url: 'https://api.test', body: 'hi', json: { a: 1 } }),
        (err: unknown) => isErrorCode(err, 'INVALID_ARGUMENT'),
      );
      assert.throws(
        () =>
          httpRequest({
            url: 'https://api.test',
            bodyBytes: new Uint8Array([1, 2]),
            bodyBase64: 'AQI=',
          }),
        (err: unknown) => isErrorCode(err, 'INVALID_ARGUMENT'),
      );

      const client = openProtocolClient({ baseUrl: 'https://api.test' });
      try {
        assert.throws(
          () => client.request({ url: 'https://api.test/x', body: 'hi', bodyBase64: 'aGk=' }),
          (err: unknown) => isErrorCode(err, 'INVALID_ARGUMENT'),
        );
      } finally {
        client.close();
      }
    },
  );
});

test('withMockAm isolates concurrent async scopes and supports out-of-order idempotent uninstall', async () => {
  const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const [r1, r2] = await Promise.all([
    withMockAm({ 'runtime.now': () => ({ unixMs: 111 }) }, async () => {
      await delay(15);
      return am.runtime.now().unixMs;
    }),
    withMockAm({ 'runtime.now': () => ({ unixMs: 222 }) }, async () => {
      await delay(5);
      return am.runtime.now().unixMs;
    }),
  ]);
  assert.equal(r1, 111);
  assert.equal(r2, 222);
  assert.equal(Object.getOwnPropertyDescriptor(globalThis, 'am'), undefined);
  assert.equal(Object.getOwnPropertyDescriptor(globalThis, 'plugin'), undefined);

  // Preserve original descriptor across out-of-order and repeated uninstall() calls.
  const sentinelAm = { marker: 'original' };
  Object.defineProperty(globalThis, 'am', {
    value: sentinelAm,
    writable: true,
    configurable: true,
    enumerable: false,
  });
  try {
    const c1 = createMockAm({ 'runtime.now': () => ({ unixMs: 1 }) });
    const c2 = createMockAm({ 'runtime.now': () => ({ unixMs: 2 }) });
    const u1 = c1.install();
    const u2 = c2.install();

    assert.equal(am.runtime.now().unixMs, 2);
    // Out-of-order uninstall of c1 keeps c2 active.
    u1();
    u1(); // idempotent
    assert.equal(am.runtime.now().unixMs, 2);

    u2();
    const restoredDesc = Object.getOwnPropertyDescriptor(globalThis, 'am');
    assert.equal(restoredDesc?.value, sentinelAm);
    assert.equal(restoredDesc?.enumerable, false);
    assert.equal(restoredDesc?.writable, true);
  } finally {
    delete (globalThis as { am?: unknown }).am;
  }
});

test('createMockAm isolates cloned params, plugin scope, and rejects async handlers/registration', async () => {
  const samplePlugin = { describe: () => ({ modules: [] }) };
  const inactiveCtrl = createMockAm();

  await withMockAm(
    {
      'runtime.stateSet': (params) => {
        (params as { nested: { v: number } }).nested.v = 999;
        return null;
      },
      'runtime.now': () => Promise.resolve({ unixMs: 1 }),
      'sms.enabled': () => Promise.reject(new Error('boom')),
    },
    (ctrl) => {
      // Handler mutation must not affect recorded calls.
      am.runtime.stateSet({ nested: { v: 1 } } as unknown as Record<string, unknown>);
      assert.equal(((ctrl.calls[0].params as { nested: { v: number } }).nested).v, 1);

      // Log mutation must not affect recorded calls.
      am.log.info('hello', { meta: 'orig' });
      (ctrl.logs[0].fields as { meta: string }).meta = 'mutated';
      assert.equal(((ctrl.calls[1].params as { fields: { meta: string } }).fields).meta, 'orig');

      // Inactive controller must not overwrite active globalThis.plugin.
      ctrl.am.register(samplePlugin);
      assert.equal((globalThis as { plugin?: unknown }).plugin, samplePlugin);
      const otherPlugin = { describe: () => ({ modules: [{ id: 'other', name: 'Other', defaultWorkflow: 'w' }] }) };
      inactiveCtrl.am.register(otherPlugin);
      assert.equal(ctrl.getPlugin(), samplePlugin);
      assert.equal(inactiveCtrl.getPlugin(), otherPlugin);
      assert.equal((globalThis as { plugin?: unknown }).plugin, samplePlugin);

      // Thenable handler return rejected (including rejected promise without unhandled rejection).
      assert.throws(
        () => am.runtime.now(),
        (err: unknown) => isErrorCode(err, 'ASYNC_MOCK_UNSUPPORTED'),
      );
      assert.throws(
        () => am.sms.enabled({}),
        (err: unknown) => isErrorCode(err, 'ASYNC_MOCK_UNSUPPORTED'),
      );
    },
    {
      fallback: () => Promise.resolve({}),
    },
  );

  // Also test fallback returning thenable.
  await withMockAm(
    {},
    () => {
      assert.throws(
        () => am.sms.enabled({}),
        (err: unknown) => isErrorCode(err, 'ASYNC_MOCK_UNSUPPORTED'),
      );
    },
    {
      fallback: () => Promise.resolve({ enabled: true }),
    },
  );

  // loadPluginForTest records directly returned PluginDefinition and rejects invalid/thenable results.
  const directDef = { describe: () => ({ modules: [{ id: 'direct', name: 'Direct', defaultWorkflow: 'main' }] }) };
  const loaded = loadPluginForTest(() => directDef);
  assert.equal(loaded.plugin, directDef);
  assert.equal(loaded.mock.getPlugin(), directDef);

  assert.throws(
    () => loadPluginForTest(() => Promise.reject(new Error('async boom')) as unknown as void),
    (err: unknown) => isErrorCode(err, 'ASYNC_PLUGIN_UNSUPPORTED'),
  );
  assert.throws(
    () => loadPluginForTest(() => ({ notAPlugin: true }) as unknown as void),
    /describe\(\)/,
  );
  assert.equal(Object.getOwnPropertyDescriptor(globalThis, 'am'), undefined);
  assert.equal(Object.getOwnPropertyDescriptor(globalThis, 'plugin'), undefined);
});
