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
  configHelpers,
  httpRequest,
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
