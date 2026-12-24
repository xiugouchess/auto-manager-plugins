import test from 'node:test';
import assert from 'node:assert/strict';
import { createMockAm } from '@am/sdk/testing';
import {
  accountWebSessionKey,
  browserQueryElements,
  buildAccountPoolRequest,
  buildProxyRequest,
  openProtocolClient,
  resolveAccountPool,
  snapshotHasCookies,
  snapshotHasSessionData,
  taskWebSessionKey,
  accountPoolListCloudflareDomains,
  accountPoolDeleteOutlookWithAliases,
  fsMkdir,
  fsWriteFile,
} from '../src/index.ts';

test('browserQueryElements unwraps host BrowserElementSnapshot { url, title, elements }', () => {
  const mock = createMockAm({
    'browser.queryElements': () => ({
      url: 'https://accounts.google.com/',
      title: 'Sign in',
      elements: [
        { selector: 'input[type=email]', tagName: 'INPUT', id: 'identifierId', visible: true, enabled: true },
      ],
    }),
  });
  const restore = mock.install();
  try {
    const elements = browserQueryElements({ selector: 'input[type=email]', visibleOnly: true });
    assert.equal(elements.length, 1);
    assert.equal(elements[0]?.id, 'identifierId');
    assert.equal(elements[0]?.selector, 'input[type=email]');
  } finally {
    restore();
  }
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0]?.cap, 'browser.queryElements');
});

test('accountPool Cloudflare and Outlook cleanup helpers preserve wire contracts', () => {
  const calls: Array<{ cap: string; params: Record<string, unknown> }> = [];
  const mock = createMockAm({
    'accountPool.listCloudflareDomains': (params) => { calls.push({ cap: 'accountPool.listCloudflareDomains', params: params as Record<string, unknown> }); return { domains: ['example.test'] }; },
    'accountPool.deleteOutlookWithAliases': (params) => { calls.push({ cap: 'accountPool.deleteOutlookWithAliases', params: params as Record<string, unknown> }); return { deleted: true, deletedAliases: 2 }; },
  });
  const restore = mock.install();
  try {
    assert.deepEqual(accountPoolListCloudflareDomains(), { domains: ['example.test'] });
    assert.deepEqual(accountPoolDeleteOutlookWithAliases('outlook-1'), { deleted: true, deletedAliases: 2 });
  } finally { restore(); }
  assert.deepEqual(calls, [
    { cap: 'accountPool.listCloudflareDomains', params: {} },
    { cap: 'accountPool.deleteOutlookWithAliases', params: { accountId: 'outlook-1' } },
  ]);
});

test('fs helpers pass mkdir and writeFile parameters through', () => {
  const calls: Array<{ cap: string; params: Record<string, unknown> }> = [];
  const mock = createMockAm({
    'fs.mkdir': (params) => { calls.push({ cap: 'fs.mkdir', params: params as Record<string, unknown> }); return {}; },
    'fs.writeFile': (params) => { calls.push({ cap: 'fs.writeFile', params: params as Record<string, unknown> }); return {}; },
  });
  const restore = mock.install();
  try { fsMkdir('/dataset'); fsWriteFile({ path: '/dataset/meta.json', data: '{}', createParents: true, atomic: true }); }
  finally { restore(); }
  assert.deepEqual(calls, [
    { cap: 'fs.mkdir', params: { path: '/dataset' } },
    { cap: 'fs.writeFile', params: { path: '/dataset/meta.json', data: '{}', createParents: true, atomic: true } },
  ]);
});

test('buildAccountPoolRequest matches host AccountPoolRequest wire schema', () => {
  const autoReq = buildAccountPoolRequest({
    taskType: 'google',
    taskId: 'task_305/worker/1',
    leaseScope: 'task_305',
    accountConfig: {
      source: 'google',
      accountSelectionMode: 'auto',
      statusFilters: ['normal'],
      groupFilters: ['12'],
    },
    manualAccountPools: ['google'],
  });
  assert.equal(autoReq.taskType, 'google');
  assert.equal(autoReq.taskId, 'task_305/worker/1');
  assert.equal(autoReq.leaseScope, 'task_305');
  assert.equal(autoReq.pool, 'google');
  assert.equal(autoReq.accountSelectionMode, 'auto');
  assert.deepEqual(autoReq.accountStatusFilters, ['normal']);
  assert.deepEqual(autoReq.accountGroupFilters, ['12']);
  assert.equal(autoReq.filterMode, 'include');
  assert.equal(autoReq.includeUnavailableAccounts, false);

  const manualReq = buildAccountPoolRequest({
    taskType: 'google',
    taskId: 'task_305',
    leaseScope: 'task_305',
    accountConfig: {
      source: 'manual',
      manualAccounts: ['a@gmail.com', 'b@gmail.com'],
    },
    runIndex: 2,
    manualAccountPools: ['google'],
  });
  assert.equal(manualReq.pool, 'manual');
  assert.equal(manualReq.manualAccountEmail, 'b@gmail.com');
  assert.deepEqual(manualReq.manualAccountPools, ['google']);
  assert.equal(manualReq.includeUnavailableAccounts, true);

  const mock = createMockAm({
    'accountPool.resolvePool': (params) => {
      const p = params as { request?: Record<string, unknown> };
      assert.ok(p.request && typeof p.request === 'object', 'resolvePool must wrap { request } once');
      assert.equal(p.request.taskType, 'google');
      assert.equal(p.request.leaseScope, 'task_305');
      assert.equal((p.request as { request?: unknown }).request, undefined, 'must not double-wrap { request }');
      return { pool: 'google', account: { id: 'acct_1', pool: 'google', email: 'a@gmail.com', status: 'normal' } };
    },
  });
  const restore = mock.install();
  try {
    const bound = resolveAccountPool(autoReq);
    assert.equal(bound.account.email, 'a@gmail.com');
  } finally {
    restore();
  }
  assert.equal(mock.calls.length, 1);
});

test('buildProxyRequest converts cooldownMinutes to cooldownMillis and uses preferredProxy* keys', () => {
  const req = buildProxyRequest({
    taskId: 'task_1/worker/1',
    parentTaskId: 'task_1',
    workerId: 'task_1/worker/1',
    allocationScope: 'task_1',
    proxyConfig: {
      source: 'resin',
      resinCountryCode: 'JP',
      resinResidentialOnly: true,
      rotationInterval: 3,
      cooldownMinutes: 15,
      stickyEnabled: true,
    },
    preferredProxySource: 'resin',
    preferredProxyIdentity: '1.2.3.4',
    validationTargets: ['https://accounts.google.com/generate_204'],
  });
  assert.equal(req.enabled, true);
  assert.equal(req.allocationScope, 'task_1');
  assert.equal(req.resinCountryCode, 'JP');
  assert.equal(req.resinResidentialOnly, true);
  assert.equal(req.cooldownMillis, 900_000);
  assert.equal('cooldownMinutes' in req, false);
  assert.equal(req.preferredProxySource, 'resin');
  assert.equal(req.preferredProxyIdentity, '1.2.3.4');
  assert.deepEqual(req.validationTargets, ['https://accounts.google.com/generate_204']);
});

test('WebSession keys use canonical key formats and snapshotHasCookies handles map cookies', () => {
  assert.equal(accountWebSessionKey('google', 'acct_123'), 'account/google/acct_123/profile');
  assert.equal(taskWebSessionKey('google', 'task_305'), 'google/task/task_305/profile');
  assert.equal(
    snapshotHasCookies({ cookies: { 'https://accounts.google.com': [{ name: 'SID', value: 'x' }] } }),
    true,
  );
  assert.equal(snapshotHasCookies({ cookies: { 'https://accounts.google.com': [] } }), false);
  assert.equal(
    snapshotHasSessionData({ complete: false, cookies: { 'https://google.com': [{ name: 'A', value: '1' }] } }),
    true,
  );
  assert.equal(snapshotHasSessionData({ complete: false, cookies: {} }), false);
});

test('openProtocolClient forwards config.snapshot to protocol.open', () => {
  const calls: Array<{ cap: string; params: Record<string, unknown> }> = [];
  const snap = {
    identity: { seed: 'seed-1' },
    cookies: { 'https://myaccount.google.com': [{ name: 'SID', value: 'abc' }] },
  };
  const mock = createMockAm({
    'protocol.open': (params) => {
      calls.push({ cap: 'protocol.open', params: params as Record<string, unknown> });
      return { handle: 'proto_h1' };
    },
    'protocol.replaceWebSession': (params) => {
      calls.push({ cap: 'protocol.replaceWebSession', params: params as Record<string, unknown> });
      return {};
    },
  });
  const restore = mock.install();
  try {
    const client = openProtocolClient({ snapshot: snap });
    assert.equal(client.handle, 'proto_h1');
  } finally {
    restore();
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.cap, 'protocol.open');
  assert.equal((calls[0]?.params.config as Record<string, unknown>).snapshot, undefined);
  assert.deepEqual(calls[0]?.params.snapshot, snap);
});
