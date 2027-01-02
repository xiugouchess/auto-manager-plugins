import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { createMockAm, withMockAm } from '@am/sdk/testing';
import {
  accountWebSessionKey,
  browserQueryElements,
  browserQueryElementsSnapshot,
  browserFramesInspect,
  browserFramesClick,
  browserGetEnvironmentDiagnostics,
  browserClickAndFollow,
  browserCaptureFollowContext,
  browserRestoreFollowContext,
  browserEnsureLoopbackPage,
  browserPrepareChallengePageContext,
  browserPrepareTurnstile,
  browserPrepareRecaptchaV2,
  browserGetRecaptchaToken,
  browserClickRecaptchaCheckbox,
  browserCaptureRecaptchaGrid,
  browserClickRecaptchaGridCells,
  browserReloadRecaptchaGrid,
  browserGetHcaptchaToken,
  browserHcaptchaStatus,
  browserCaptureHcaptchaChallenge,
  browserRefreshHcaptchaChallenge,
  browserExportBrowserPlaces,
  browserWaitControlNodeReady,
  browserFramesQuery,
  browserFramesScreenshot,
  browserFramesFetch,
  browserNetworkCaptureStart,
  browserNetworkCaptureList,
  browserNetworkCaptureReadChunk,
  browserNetworkCaptureRelease,
  browserEvalMainWorld,
  buildAccountPoolRequest,
  buildProxyRequest,
  normalizeCommonConfig,
  openProtocolClient,
  resolveAccountPool,
  snapshotHasCookies,
  snapshotHasSessionData,
  taskWebSessionKey,
  accountPoolListCloudflareDomains,
  accountPoolDeleteOutlookWithAliases,
  accountPoolIncrementOAuthClientAuthorizedCount,
  accountPoolOutlookAliasParentCandidates,
  accountPoolOutlookAliasCount,
  accountPoolMarkOutlookAliasRoundCompleted,
  accountPoolOutlookRecoveryEmail,
  browserGetHTML,
  browserGetHTMLResult,
  documentDeleteWithTask,
  documentReplaceAndClearTaskProfile,
  fsMkdir,
  fsWriteFile,
  persistentDataUpdate,
  proxyFailover,
  proxyProbe,
  proxyReportResult,
  proxyRuntimeState,
  runtimeClaimRunIndex,
  runtimePatchModuleSettings,
  runtimeReadAssetBytes,
  runtimeSaveDebugArtifact,
  runtimeSetLastProxy,
  runtimeStepOutputGet,
  setAccountPluginData,
  smsWaitCode,
  tasksStartTask,
  type BrowserElementSnapshot,
  type BrowserState,
  type PreferredAgentSource,
  type ProxyBridgeMode,
  type ProxyEgressMode,
  type ProxyFailoverResult,
  type ProxyNetworkFaultPolicy,
  type ProxyPoolMode,
  type ProxyProbeResult,
  type ProxyResultRequest,
  type ProxyRuntimeState,
  type TaskProxyConfig,
  type TaskRuntimeConfig,
} from '../src/index.ts';
import type { RuntimeConfig, SMSCodeResult, TaskRecord, TaskStartOptions } from '@am/sdk';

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

test('browserQueryElementsSnapshot, browserGetHTMLResult, and runtimeSaveDebugArtifact preserve all host fields', () => {
  let queryReply: unknown = {
    url: 'https://signup.cloud.oracle.com/',
    title: 'Oracle Cloud Free Tier Signup',
    truncated: true,
    extraField: 'keep-me',
    elements: [
      { selector: '#firstName', tagName: 'INPUT', id: 'firstName', visible: true, enabled: true },
    ],
  };
  const mock = createMockAm({
    'browser.queryElements': () => queryReply,
    'browser.getHTML': () => ({
      html: '<html>ok</html>',
      url: 'https://example.test/page',
      title: 'Page',
      readyState: 'complete',
      htmlLength: 17,
      truncated: false,
      frameId: 'main-frame',
    }),
    'runtime.saveDebugArtifact': () => ({
      fileName: 'debug.json',
      scopeId: 'scope-1',
      url: '/artifacts/debug.json',
      sha256: 'abc123',
    }),
  });
  const restore = mock.install();
  try {
    const snap: BrowserElementSnapshot = browserQueryElementsSnapshot('#firstName', { id: 'bn-1' });
    assert.equal(snap.url, 'https://signup.cloud.oracle.com/');
    assert.equal(snap.title, 'Oracle Cloud Free Tier Signup');
    assert.equal(snap.truncated, true);
    assert.equal(snap.extraField, 'keep-me');
    assert.equal(snap.elements.length, 1);
    assert.equal(snap.elements[0]?.id, 'firstName');

    queryReply = [{ selector: '#legacy', id: 'legacy' }];
    const legacySnap = browserQueryElementsSnapshot('#legacy');
    assert.equal(legacySnap.url, '');
    assert.equal(legacySnap.title, '');
    assert.equal(legacySnap.elements.length, 1);

    queryReply = null;
    assert.deepEqual(browserQueryElementsSnapshot('#empty'), { url: '', title: '', elements: [] });

    const htmlRes = browserGetHTMLResult(0, { id: 'bn-1' });
    assert.equal(htmlRes.html, '<html>ok</html>');
    assert.equal(htmlRes.url, 'https://example.test/page');
    assert.equal(htmlRes.frameId, 'main-frame');

    const artifact = runtimeSaveDebugArtifact('debug', '.json', '{}');
    assert.equal(artifact.fileName, 'debug.json');
    assert.equal(artifact.scopeId, 'scope-1');
    assert.equal(artifact.url, '/artifacts/debug.json');
    assert.equal(artifact.sha256, 'abc123');
  } finally {
    restore();
  }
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
  assert.equal(snapshotHasSessionData({ complete: true, cookies: {} }), false);
  assert.equal(snapshotHasSessionData({ complete: false, cookies: {} }), false);
  assert.equal(snapshotHasSessionData({ complete: true, passkeys: [{ id: 'pk_1' }] }), true);
  assert.equal(
    snapshotHasSessionData({ complete: true, localStorage: { 'https://google.com': { k: 'v' } } }),
    true,
  );
  assert.equal(
    snapshotHasSessionData({ complete: true, sessionStorage: { 'https://google.com': { k: 'v' } } }),
    true,
  );
});

test('browserGetHTMLResult, BrowserState, buildProxyRequest, proxyReportResult, runtimeStepOutputGet, and runtimeReadAssetBytes', () => {
  const sampleState: BrowserState = {
    url: 'https://example.com',
    pendingUrl: '',
    title: 'Example',
    readyState: 'complete',
    text: 'hello',
    lastNavigationError: '',
    lastNavigationErrorUrl: '',
    navigationHistory: ['https://example.com'],
  };
  assert.equal(sampleState.readyState, 'complete');
  assert.equal('ready' in sampleState, false);

  const req: ProxyResultRequest = { taskId: 't1', blacklist: true, skipUsage: false };
  const chunks = [Buffer.from('hel').toString('base64'), Buffer.from('lo!').toString('base64')];
  const seenOffsets: number[] = [];

  const mock = createMockAm({
    'browser.getHTML': () => ({
      html: '<html>ok</html>',
      url: 'https://example.com',
      title: 'Example',
      readyState: 'complete',
      htmlLength: 100,
      truncated: true,
    }),
    'proxy.reportResult': () => null,
    'runtime.stepOutputGet': () => null,
    'runtime.readAsset': (params) => {
      const { offset = 0 } = params as { offset?: number };
      seenOffsets.push(offset);
      const idx = offset === 0 ? 0 : 1;
      return {
        path: 'a.bin',
        data: chunks[idx],
        size: 3,
        totalSize: 6,
        sha256: '',
        offset,
        eof: idx === 1,
      };
    },
  });
  const restore = mock.install();
  try {
    const htmlRes = browserGetHTMLResult(15);
    assert.deepEqual(htmlRes, {
      html: '<html>ok</html>',
      url: 'https://example.com',
      title: 'Example',
      readyState: 'complete',
      htmlLength: 100,
      truncated: true,
    });
    assert.equal(browserGetHTML(15), '<html>ok</html>');

    proxyReportResult(req);
    assert.equal(runtimeStepOutputGet<{ a: number }>('step_1'), null);

    const assetBytes = runtimeReadAssetBytes('a.bin');
    assert.equal(Buffer.from(assetBytes).toString('utf8'), 'hello!');
    assert.deepEqual(seenOffsets, [0, 3]);
  } finally {
    restore();
  }

  // Fractional cooldownMinutes / rotationInterval / warmTargetSize
  const proxyReq = buildProxyRequest({
    taskId: 't1',
    proxyConfig: { source: 'resin', cooldownMinutes: 0.5, rotationInterval: 0.5 },
    warmTargetSize: 0.2,
  });
  assert.equal(proxyReq.cooldownMillis, 30_000);
  assert.equal(proxyReq.rotationInterval, 1);
  assert.equal(proxyReq.warmTargetSize, 1);

  // Tiny positive cooldownMinutes clamps up to 1ms.
  const tinyProxyReq = buildProxyRequest({
    taskId: 't1',
    proxyConfig: { source: 'resin', cooldownMinutes: 0.000001 },
  });
  assert.equal(tinyProxyReq.cooldownMillis, 1);

  // runtimeReadAssetBytes error cases: no progress before EOF, invalid data, totalSize mismatch.
  const badMocks: Array<{ name: string; handler: () => unknown }> = [
    { name: 'invalid data', handler: () => ({ path: 'a.bin', eof: true }) },
    { name: 'no progress', handler: () => ({ path: 'a.bin', data: '', totalSize: 4, eof: false }) },
    { name: 'size mismatch', handler: () => ({ path: 'a.bin', data: Buffer.from('ab').toString('base64'), totalSize: 5, eof: true }) },
  ];
  for (const tc of badMocks) {
    const m = createMockAm({ 'runtime.readAsset': tc.handler });
    const r = m.install();
    try {
      assert.throws(() => runtimeReadAssetBytes('a.bin'), `expected throw for ${tc.name}`);
    } finally {
      r();
    }
  }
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

test('new browser wrappers and frame target/lifecycle IDs preserve wire contracts', () => {
  const node = { id: 'node-1', scopeId: 'scope-1' };
  const challenge = { found: true, challengeId: 'c-1', tileURLs: ['https://example.com/t1.png'] };
  const mock = createMockAm({
    'browser.getEnvironmentDiagnostics': () => ({ url: 'https://example.com', webdriver: false }),
    'browser.clickAndFollow': () => ({ url: 'https://example.com/next', title: 'Next', status: 'ok', followedContext: true }),
    'browser.captureFollowContext': () => ({ sourceTabId: 'tab-1', beforeUrl: 'https://example.com' }),
    'browser.restoreFollowContext': () => ({ url: 'https://example.com', title: 'Home', status: 'ok', followedContext: false }),
    'browser.ensureLoopbackPage': () => ({ url: 'http://127.0.0.1:8080/cb', origin: 'http://127.0.0.1:8080', opened: true }),
    'browser.prepareChallengePageContext': () => ({ pageMode: 'loopback_page', requestedUrl: '', currentUrl: 'http://127.0.0.1:8080', origin: 'http://127.0.0.1:8080', status: 'ready' }),
    'browser.prepareTurnstile': () => null,
    'browser.prepareRecaptchaV2': () => ({ url: 'https://example.com', status: 'ready', apiLoadAttempt: 1 }),
    'browser.getRecaptchaToken': () => ({ token: 'tok', tokenLength: 3 }),
    'browser.clickRecaptchaCheckbox': () => ({ clicked: true, state: 'challenge' }),
    'browser.captureRecaptchaGrid': () => challenge,
    'browser.clickRecaptchaGridCells': () => ({ clicked: 2, verifyClick: true }),
    'browser.reloadRecaptchaGrid': () => ({ reloadClick: true }),
    'browser.getHcaptchaToken': () => ({ url: 'https://example.com', token: 'htok', checked: true, present: true, challengeVisible: false }),
    'browser.hcaptchaStatus': () => ({ url: 'https://example.com', token: '', checked: false, present: true, challengeVisible: true, status: 'loading' }),
    'browser.captureHcaptchaChallenge': () => ({ found: true, challengeId: 'hc-1' }),
    'browser.refreshHcaptchaChallenge': () => ({ refreshed: true }),
    'browser.exportBrowserPlaces': () => ({ bookmarks: [], history: [] }),
    'browser.waitControlNodeReady': () => null,
    'browser.frames.inspect': () => ({
      url: 'https://example.com',
      frameCount: 1,
      frames: [{ url: 'https://challenges.cloudflare.com', targetId: 't-1', lifecycleId: 'l-1' }],
    }),
    'browser.frames.click': () => ({ clicked: true, targetFound: true }),
  });
  const restore = mock.install();
  try {
    assert.deepEqual(browserGetEnvironmentDiagnostics(node), { url: 'https://example.com', webdriver: false });
    assert.equal(browserClickAndFollow({ selector: 'a.next' }, 5000, node).followedContext, true);
    const followCtx = browserCaptureFollowContext(node);
    assert.deepEqual(followCtx, { sourceTabId: 'tab-1', beforeUrl: 'https://example.com' });
    assert.equal(browserRestoreFollowContext(followCtx, node).url, 'https://example.com');
    assert.equal(browserEnsureLoopbackPage('http://127.0.0.1:8080/cb', node).opened, true);
    assert.equal(browserPrepareChallengePageContext('loopback_page', 'http://127.0.0.1:8080', node).status, 'ready');
    browserPrepareTurnstile('site-key', node);
    assert.equal(browserPrepareRecaptchaV2('site-key', node).status, 'ready');
    assert.equal(browserGetRecaptchaToken(node).token, 'tok');
    assert.equal(browserClickRecaptchaCheckbox(node).clicked, true);
    assert.deepEqual(browserCaptureRecaptchaGrid(node).tileURLs, ['https://example.com/t1.png']);
    assert.equal(browserClickRecaptchaGridCells(challenge, [0, 3], { clickVerify: true, dynamic: false }, node).clicked, 2);
    assert.equal(browserReloadRecaptchaGrid(challenge, node).reloadClick, true);
    assert.equal(browserGetHcaptchaToken(node).token, 'htok');
    assert.equal(browserHcaptchaStatus(node).status, 'loading');
    assert.equal(browserCaptureHcaptchaChallenge(node).challengeId, 'hc-1');
    assert.deepEqual(browserRefreshHcaptchaChallenge('hc-1', node), { refreshed: true });
    assert.deepEqual(browserExportBrowserPlaces(node), { bookmarks: [], history: [] });
    browserWaitControlNodeReady(node);

    const inspectRes = browserFramesInspect(
      { hostname: 'challenges.cloudflare.com', targetIds: ['t-1'], excludedTargetIds: ['t-2'] },
      node,
    );
    const frames = inspectRes.frames as Array<{ targetId?: string; lifecycleId?: string }>;
    assert.equal(frames[0]?.targetId, 't-1');
    assert.equal(frames[0]?.lifecycleId, 'l-1');

    const clickRes = browserFramesClick(
      { hostname: 'challenges.cloudflare.com', method: 'native', targetIds: ['t-1'], excludedTargetIds: ['t-2'] },
      node,
    );
    assert.equal(clickRes.clicked, true);
  } finally {
    restore();
  }

  const byCap = new Map(mock.calls.map((c) => [c.cap, c.params as Record<string, unknown>]));
  assert.equal(byCap.size, 21);
  assert.deepEqual(byCap.get('browser.hcaptchaStatus'), { node });
  assert.deepEqual(byCap.get('browser.clickAndFollow'), { node, request: { selector: 'a.next' }, timeoutMs: 5000 });
  assert.deepEqual(byCap.get('browser.restoreFollowContext'), { node, source: { sourceTabId: 'tab-1', beforeUrl: 'https://example.com' } });
  assert.deepEqual(byCap.get('browser.ensureLoopbackPage'), { node, url: 'http://127.0.0.1:8080/cb' });
  assert.deepEqual(byCap.get('browser.prepareChallengePageContext'), { node, pageMode: 'loopback_page', url: 'http://127.0.0.1:8080' });
  assert.deepEqual(byCap.get('browser.prepareTurnstile'), { node, siteKey: 'site-key' });
  assert.deepEqual(byCap.get('browser.prepareRecaptchaV2'), { node, siteKey: 'site-key' });
  assert.deepEqual(byCap.get('browser.clickRecaptchaGridCells'), { node, challenge, cells: [0, 3], clickVerify: true, dynamic: false });
  assert.deepEqual(byCap.get('browser.reloadRecaptchaGrid'), { node, challenge });
  assert.deepEqual(byCap.get('browser.refreshHcaptchaChallenge'), { node, challengeId: 'hc-1' });
  assert.deepEqual(byCap.get('browser.waitControlNodeReady'), { node });
  assert.deepEqual((byCap.get('browser.frames.inspect')?.request as Record<string, unknown>).targetIds, ['t-1']);
  assert.deepEqual((byCap.get('browser.frames.inspect')?.request as Record<string, unknown>).excludedTargetIds, ['t-2']);
  assert.deepEqual((byCap.get('browser.frames.click')?.request as Record<string, unknown>).targetIds, ['t-1']);
  assert.deepEqual((byCap.get('browser.frames.click')?.request as Record<string, unknown>).excludedTargetIds, ['t-2']);
});

test('accountPool specialized helpers preserve wire contracts', () => {
  const mock = createMockAm({
    'accountPool.incrementOAuthClientAuthorizedCount': () => null,
    'accountPool.outlookAliasParentCandidates': () => ({ ids: ['p-1', 'p-2'] }),
    'accountPool.outlookAliasCount': () => ({ count: 3 }),
    'accountPool.markOutlookAliasRoundCompleted': () => null,
    'accountPool.outlookRecoveryEmail': () => ({ recoveryEmail: 'rec@example.com' }),
  });
  const restore = mock.install();
  try {
    accountPoolIncrementOAuthClientAuthorizedCount('client-1');
    assert.deepEqual(accountPoolOutlookAliasParentCandidates(5, 1700000000), { ids: ['p-1', 'p-2'] });
    assert.deepEqual(accountPoolOutlookAliasCount('outlook-1'), { count: 3 });
    accountPoolMarkOutlookAliasRoundCompleted('outlook-1', 1700001000);
    assert.deepEqual(accountPoolOutlookRecoveryEmail('outlook-1'), { recoveryEmail: 'rec@example.com' });
  } finally {
    restore();
  }

  const byCap = new Map(mock.calls.map((call) => [call.cap, call.params]));
  assert.deepEqual(byCap.get('accountPool.incrementOAuthClientAuthorizedCount'), { clientId: 'client-1' });
  assert.deepEqual(byCap.get('accountPool.outlookAliasParentCandidates'), { maxAliasCount: 5, generatedBefore: 1700000000 });
  assert.deepEqual(byCap.get('accountPool.outlookAliasCount'), { accountId: 'outlook-1' });
  assert.deepEqual(byCap.get('accountPool.markOutlookAliasRoundCompleted'), { accountId: 'outlook-1', generatedAt: 1700001000 });
  assert.deepEqual(byCap.get('accountPool.outlookRecoveryEmail'), { accountId: 'outlook-1' });
});

test('mock capability surface matches the host wire contract', () => {
  const mock = createMockAm();
  const namespaces = Object.keys(mock.am).filter((name) => name !== 'call' && name !== 'register' && name !== 'log');
  const countMethods = (value: unknown): number => {
    if (typeof value === 'function') return 1;
    if (!value || typeof value !== 'object') return 0;
    return Object.values(value).reduce<number>((count, child) => count + countMethods(child), 0);
  };
  const capabilityCount = namespaces.reduce((count, namespace) => {
    const methods = mock.am[namespace as keyof typeof mock.am];
    return count + countMethods(methods);
  }, 0);
  assert.equal(namespaces.length, 26);
  assert.equal(capabilityCount, 252);
  assert.equal('accountPool' in mock.am, true);
});

test('SDK declarations exactly cover the 26 mock capabilities and 252 methods', () => {
  const declarationPath = resolve(import.meta.dirname, '../../am-sdk/amplugin.d.ts');
  const source = ts.createSourceFile(
    declarationPath,
    readFileSync(declarationPath, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const interfaces = source.statements.filter(ts.isInterfaceDeclaration);
  assert.equal(interfaces.length, 26);
  assert.ok(interfaces.every((declaration) => declaration.name.text.endsWith('Capability')));

  const interfaceByName = new Map(interfaces.map((declaration) => [declaration.name.text, declaration]));
  const capabilitiesType = source.statements.find(
    (statement): statement is ts.TypeAliasDeclaration =>
      ts.isTypeAliasDeclaration(statement) && statement.name.text === 'AMCapabilities',
  );
  assert.ok(capabilitiesType && ts.isTypeLiteralNode(capabilitiesType.type));
  const declaredMethods = new Map<string, { returnType: string; typeNode: ts.TypeNode | undefined }>();
  const collectMethods = (members: readonly ts.TypeElement[], prefix: string): void => {
    for (const member of members) {
      if ((ts.isMethodSignature(member) || ts.isMethodDeclaration(member)) && member.name) {
        const methodName = member.name.getText(source).replace(/[\"']/g, '');
        const returnType = member.type?.getText(source) ?? 'void';
        declaredMethods.set(`${prefix}.${methodName}`, { returnType, typeNode: member.type });
      } else if (ts.isPropertySignature(member) && member.name && member.type) {
        const key = member.name.getText(source).replace(/[\"']/g, '');
        const typeName = ts.isTypeReferenceNode(member.type) ? member.type.typeName.getText(source) : '';
        const capability = interfaceByName.get(typeName);
        if (capability) collectMethods(capability.members, prefix ? `${prefix}.${key}` : key);
        else if (ts.isTypeLiteralNode(member.type)) collectMethods(member.type.members, `${prefix}.${key}`);
      }
    }
  };
  collectMethods(
    capabilitiesType.type.members.filter((member) =>
      ts.isPropertySignature(member) && member.type && ts.isTypeReferenceNode(member.type),
    ),
    '',
  );

  const mock = createMockAm();
  const runtimeMethods = new Set<string>();
  const collectRuntimeMethods = (value: unknown, prefix: string): void => {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (typeof child === 'function') runtimeMethods.add(path);
      else collectRuntimeMethods(child, path);
    }
  };
  collectRuntimeMethods(mock.am, '');
  runtimeMethods.delete('call');
  runtimeMethods.delete('register');
  runtimeMethods.delete('log.info');
  runtimeMethods.delete('log.warn');
  runtimeMethods.delete('log.error');
  assert.equal(declaredMethods.size, 252);
  assert.deepEqual([...declaredMethods.keys()].sort(), [...runtimeMethods].sort());

  const dynamicReturns = new Set([
    'persistentData.get',
    'persistentData.update',
    'runtime.patchModuleSettings',
    'runtime.stepOutputGet',
    'emulator.executeAction',
  ]);
  const expectedDynamicReturns = new Map([
    ['persistentData.get', 'Record<string, unknown>'],
    ['persistentData.update', 'Record<string, unknown>'],
    ['runtime.patchModuleSettings', 'Record<string, unknown>'],
    ['runtime.stepOutputGet', 'Record<string, unknown> | null'],
    ['emulator.executeAction', 'Record<string, unknown>'],
  ]);
  for (const [method, { returnType, typeNode }] of declaredMethods) {
    if (dynamicReturns.has(method)) {
      assert.equal(returnType, expectedDynamicReturns.get(method), `${method} has an unexpected dynamic return type`);
      continue;
    }
    assert.ok(typeNode, `${method} has no return type AST node`);
    let unwrappedType = typeNode;
    while (ts.isParenthesizedTypeNode(unwrappedType)) unwrappedType = unwrappedType.type;
    const branches = ts.isUnionTypeNode(unwrappedType) ? unwrappedType.types : [unwrappedType];
    for (const branch of branches) {
      let branchNode = branch;
      while (ts.isParenthesizedTypeNode(branchNode)) branchNode = branchNode.type;
      const normalizedType = branchNode.getText(source).replace(/\s+/g, ' ').trim();
      assert.notEqual(branchNode.kind, ts.SyntaxKind.UnknownKeyword, `${method} returns unknown`);
      assert.notEqual(branchNode.kind, ts.SyntaxKind.AnyKeyword, `${method} returns any`);
      assert.doesNotMatch(
        normalizedType,
        /^(?:unknown|any|JsonValue|SDKObject|Record\s*<\s*string\s*,\s*unknown\s*>|Record\s*<\s*string\s*,\s*unknown\s*>\s*\[\s*\]|Array\s*<\s*Record\s*<\s*string\s*,\s*unknown\s*>\s*>)(?:\s*\[\s*\])?$/,
        `${method} has an overly broad return branch`,
      );
      if (ts.isTypeLiteralNode(branchNode)) {
        assert.ok(
          branchNode.members.some((member) => ts.isPropertySignature(member) && member.name),
          `${method} returns an empty or index-only object`,
        );
      }
    }
  }
});

test('generic network capture, read-only frame primitives, and evalMainWorld preserve wire contracts', () => {
  const node = { id: 'node-2' };
  const mock = createMockAm({
    'browser.networkCapture.start': () => ({ captureId: 'cap-1' }),
    'browser.networkCapture.list': () => ({
      captureId: 'cap-1',
      active: false,
      resources: [
        {
          resourceId: 'res-1',
          requestId: 'req-1',
          contextId: 'ctx-1',
          url: 'https://example.test/hsw.js',
          method: 'GET',
          status: 200,
          completed: true,
          mimeType: 'application/javascript',
          bytes: 128,
        },
      ],
    }),
    'browser.networkCapture.readChunk': () => ({
      captureId: 'cap-1',
      resourceId: 'res-1',
      offset: 0,
      nextOffset: 4,
      totalBytes: 4,
      done: true,
      data: 'dGVzdA==',
    }),
    'browser.networkCapture.release': () => ({ released: true }),
    'browser.frames.query': () => ({
      targetId: 'ctx-1',
      found: true,
      url: 'https://example.test/frame',
      baseUri: 'https://example.test/frame',
      text: 'hello',
      selectorCounts: { '.prompt': 1 },
      selectorTexts: { '.prompt': 'hello' },
      media: [],
    }),
    'browser.frames.screenshot': () => ({
      targetId: 'ctx-1',
      format: 'png',
      data: 'iVBORw0=',
      width: 100,
      height: 80,
      bytes: 5,
    }),
    'browser.frames.fetch': () => ({
      targetId: 'ctx-1',
      url: 'https://example.test/img.png',
      status: 200,
      ok: true,
      contentType: 'image/png',
    }),
    'browser.evalMainWorld': () => ({ targetId: 'ctx-1', value: { ok: true } }),
  });
  const restore = mock.install();
  try {
    assert.equal(browserNetworkCaptureStart({ rules: [{ pathSuffixes: ['/hsw.js'] }] }, node).captureId, 'cap-1');
    assert.equal(browserNetworkCaptureList({ captureId: 'cap-1', stop: true }, node).resources.length, 1);
    assert.equal(browserNetworkCaptureReadChunk({ captureId: 'cap-1', resourceId: 'res-1', offset: 0 }, node).done, true);
    assert.equal(browserNetworkCaptureRelease('cap-1', node).released, true);
    assert.equal(browserFramesQuery({ targetId: 'ctx-1', selectors: ['.prompt'] }, node).found, true);
    assert.equal(browserFramesScreenshot({ targetId: 'ctx-1', selector: '.challenge-view' }, node).width, 100);
    assert.equal(browserFramesFetch({ targetId: 'ctx-1', url: 'https://example.test/img.png', credentials: 'include' }, node).ok, true);
    assert.deepEqual(
      browserEvalMainWorld(
        { targetId: 'ctx-1', script: 'return { ok: true };', preloadCapture: { captureId: 'cap-1', resourceId: 'res-1' } },
        node,
      ).value,
      { ok: true },
    );
  } finally {
    restore();
  }

  const byCap = new Map(mock.calls.map((c) => [c.cap, c.params]));
  assert.equal(byCap.size, 8);
  assert.deepEqual(byCap.get('browser.networkCapture.release'), { node, captureId: 'cap-1' });
  assert.deepEqual(byCap.get('browser.evalMainWorld'), {
    node,
    request: {
      targetId: 'ctx-1',
      script: 'return { ok: true };',
      preloadCapture: { captureId: 'cap-1', resourceId: 'res-1' },
    },
  });
});

test('tasksStartTask and smsWaitCode preserve strict wire contracts and compile-time types', () => {
  type SdkStartArgs = Parameters<typeof am.tasks.startTask>;
  type SdkStartParams = SdkStartArgs[0];
  type CompatStartParams = Parameters<typeof tasksStartTask>;
  type ValidSdkStart = { id: string; options: TaskStartOptions };
  type SdkSmsHasReceivedAt = ReturnType<typeof am.sms.waitCode> extends { receivedAt: number } ? true : false;
  type SdkStartReturnMatches = ReturnType<typeof am.tasks.startTask> extends TaskRecord ? true : false;
  const validStart: SdkStartParams = { id: 'task_1', options: { runCount: 1, concurrency: 1 } };
  const _validCompat: CompatStartParams = [validStart.id, validStart.options];
  const _validSdkAssign: ValidSdkStart = validStart;
  const _sdkSmsHasReceivedAt: SdkSmsHasReceivedAt = true;
  const _sdkStartReturnMatches: SdkStartReturnMatches = true;
  void [_validCompat, _validSdkAssign, _sdkSmsHasReceivedAt, _sdkStartReturnMatches];

  // @ts-expect-error SDK startTask requires request parameter
  const _sdkMissingRequest: SdkStartArgs = [];
  // @ts-expect-error SDK startTask requires options
  const _sdkMissingOptions: SdkStartParams = { id: 'task_1' };
  // @ts-expect-error SDK startTask requires id
  const _sdkMissingId: SdkStartParams = { options: { runCount: 1, concurrency: 1 } };
  // @ts-expect-error SDK startTask requires runCount
  const _sdkMissingRunCount: SdkStartParams = { id: 'task_1', options: { concurrency: 1 } };
  // @ts-expect-error SDK startTask requires concurrency
  const _sdkMissingConcurrency: SdkStartParams = { id: 'task_1', options: { runCount: 1 } };
  // @ts-expect-error compat tasksStartTask requires arguments
  const _compatMissingArgs: CompatStartParams = [];
  // @ts-expect-error compat tasksStartTask requires string id
  const _compatMissingId: CompatStartParams = [undefined, validStart.options];
  // @ts-expect-error compat tasksStartTask requires options
  const _compatMissingOptions: CompatStartParams = ['task_1'];
  // @ts-expect-error compat tasksStartTask requires runCount
  const _compatMissingRunCount: CompatStartParams = ['task_1', { concurrency: 1 }];
  // @ts-expect-error compat tasksStartTask requires concurrency
  const _compatMissingConcurrency: CompatStartParams = ['task_1', { runCount: 1 }];
  // @ts-expect-error SMSCodeResult requires receivedAt
  const _smsMissingReceivedAt: SMSCodeResult = { code: '123456' };
  void [_sdkMissingRequest, _sdkMissingOptions, _sdkMissingId, _sdkMissingRunCount, _sdkMissingConcurrency];
  void [_compatMissingArgs, _compatMissingId, _compatMissingOptions, _compatMissingRunCount, _compatMissingConcurrency];
  void _smsMissingReceivedAt;

  const taskResult = {
    id: 'task_1',
    name: 'demo',
    status: 'running',
    syncUid: '',
    runnerNodeId: '',
    moduleId: 'demo_mod',
    module: 'demo_mod',
    config: {},
    nodes: [],
    runStats: {},
    runInfo: {},
    cursorOrder: 0,
    runIndex: 1,
    sortOrder: 0,
    groupId: 1,
    createdAt: 1,
    updatedAt: 2,
    startedAt: 3,
    stoppedAt: 0,
  } satisfies TaskRecord;
  const smsResult = { code: '654321', receivedAt: 1700000001234 } satisfies SMSCodeResult;

  const mock = createMockAm({
    'tasks.startTask': () => taskResult,
    'sms.waitCode': () => smsResult,
  });
  const restore = mock.install();
  try {
    const started: TaskRecord = tasksStartTask('task_1', { runCount: 2, concurrency: 1 });
    assert.deepEqual(started, taskResult);
    const delivery: SMSCodeResult = smsWaitCode('lease_1');
    const receivedAt: number = delivery.receivedAt;
    assert.deepEqual(delivery, smsResult);
    assert.equal(typeof receivedAt, 'number');
    assert.equal(receivedAt, smsResult.receivedAt);
  } finally {
    restore();
  }

  assert.deepEqual(mock.calls, [
    { cap: 'tasks.startTask', params: { id: 'task_1', options: { runCount: 2, concurrency: 1 } } },
    { cap: 'sms.waitCode', params: { leaseId: 'lease_1' } },
  ]);
});

test('document bound transaction wrappers forward params and propagate errors', () => {
  const deleteParams = {
    collection: 'intake_site_accounts',
    key: 'site_1',
    expected: { id: 'site_1', username: 'old' },
    taskId: 'task_1',
    expectedTaskSyncUid: 'sync_1',
  };
  const replaceParams = {
    collection: 'intake_site_accounts',
    key: 'site_1',
    expected: { id: 'site_1', username: 'old' },
    taskId: 'task_1',
    expectedTaskSyncUid: 'sync_1',
    value: { id: 'site_1', username: 'new' },
  };
  const mock = createMockAm({
    'documents.deleteWithTask': () => ({ deleted: true }),
    'documents.replaceAndClearTaskProfile': () => ({ updated: true }),
  });
  const restore = mock.install();
  try {
    assert.equal(documentDeleteWithTask(deleteParams), true);
    assert.equal(documentReplaceAndClearTaskProfile(replaceParams), true);
  } finally {
    restore();
  }
  assert.deepEqual(mock.calls, [
    { cap: 'documents.deleteWithTask', params: deleteParams },
    { cap: 'documents.replaceAndClearTaskProfile', params: replaceParams },
  ]);

  const errMock = createMockAm({
    'documents.deleteWithTask': () => {
      throw new Error('delete conflict');
    },
    'documents.replaceAndClearTaskProfile': () => {
      throw new Error('replace conflict');
    },
  });
  const restoreErr = errMock.install();
  try {
    assert.throws(() => documentDeleteWithTask(deleteParams), /delete conflict/);
    assert.throws(() => documentReplaceAndClearTaskProfile(replaceParams), /replace conflict/);
  } finally {
    restoreErr();
  }
});

test('persistentDataUpdate forwards legacy set/delete, atomic append, return value, and errors', async () => {
  const calls: unknown[] = [];
  const legacyParams = { set: { cursor: 10 }, delete: ['oldKey'] };
  const appendParams = {
    append: {
      key: 'nexbrowser',
      field: 'proxies',
      items: [{ host: 'p1.example.test', port: 1080 }],
      set: { updatedAtUnixMilli: 1700000000000 },
    },
  };
  await withMockAm(
    {
      'persistentData.update': (params) => {
        calls.push(params);
        return { ok: true, count: calls.length };
      },
    },
    () => {
      assert.deepEqual(persistentDataUpdate(legacyParams), { ok: true, count: 1 });
      assert.deepEqual(persistentDataUpdate(appendParams), { ok: true, count: 2 });
    },
  );
  assert.deepEqual(calls, [legacyParams, appendParams]);

  await withMockAm(
    {
      'persistentData.update': () => {
        throw new Error('append conflict');
      },
    },
    () => {
      assert.throws(() => persistentDataUpdate(appendParams), /append conflict/);
    },
  );
});

test('runtimePatchModuleSettings forwards fillIfEmpty, set, delete, return value, and errors', async () => {
  const calls: unknown[] = [];
  const params = {
    fillIfEmpty: [
      { fieldA: 'a', fieldB: 'b' },
      { fieldC: 'c' },
    ],
    set: { explicitKey: 'v' },
    delete: ['obsoleteKey'],
  };
  await withMockAm(
    {
      'runtime.patchModuleSettings': (received) => {
        calls.push(received);
        return { fieldA: 'a', fieldB: 'b', fieldC: 'c', explicitKey: 'v' };
      },
    },
    () => {
      const result = runtimePatchModuleSettings(params);
      assert.deepEqual(result, { fieldA: 'a', fieldB: 'b', fieldC: 'c', explicitKey: 'v' });
    },
  );
  assert.deepEqual(calls, [params]);

  await withMockAm(
    {
      'runtime.patchModuleSettings': () => {
        throw new Error('patch failed');
      },
    },
    () => {
      assert.throws(() => runtimePatchModuleSettings(params), /patch failed/);
    },
  );
});

test('runtimeClaimRunIndex forwards params, preserves 0 and -1, supports peek, and propagates errors', async () => {
  const calls: unknown[] = [];
  const replies = [0, 1, -1, 1];
  await withMockAm(
    {
      'runtime.claimRunIndex': (received) => {
        calls.push(received);
        return replies.shift();
      },
    },
    () => {
      const first: number = runtimeClaimRunIndex('family_member_cursor', 2);
      const peeked: number = runtimeClaimRunIndex('family_member_cursor', 2, true);
      const exhausted: number = runtimeClaimRunIndex('family_member_cursor', 2);
      const explicitFalse: number = runtimeClaimRunIndex('family_member_cursor', 2, false);
      assert.equal(first, 0);
      assert.equal(peeked, 1);
      assert.equal(exhausted, -1);
      assert.equal(explicitFalse, 1);
    },
  );
  assert.deepEqual(calls, [
    { key: 'family_member_cursor', limit: 2 },
    { key: 'family_member_cursor', limit: 2, peek: true },
    { key: 'family_member_cursor', limit: 2 },
    { key: 'family_member_cursor', limit: 2, peek: false },
  ]);

  await withMockAm(
    {
      'runtime.claimRunIndex': () => {
        throw new Error('claim failed');
      },
    },
    () => {
      assert.throws(() => runtimeClaimRunIndex('family_member_cursor', 2), /claim failed/);
    },
  );
});

test('proxyProbe, proxyFailover, and proxyRuntimeState preserve wire contracts and types', async () => {
  const bindingOld = {
    enabled: true,
    source: 'resin',
    label: 'US-1',
    scheme: 'http',
    host: '127.0.0.1',
    port: 8080,
    username: '',
    password: '',
    countryCode: 'US',
    regionPlaceId: '',
    cityPlaceId: '',
    manualTimezone: '',
    identity: '1.1.1.1',
    ipAddress: '1.1.1.1',
    key: 'resin:1.1.1.1',
    messages: [],
    preferredProxySource: '',
    preferredProxyIdentity: '',
    preferredProxyUsed: false,
    trustedProxy: false,
    adminDefault: false,
    hideGatewayDetail: false,
    sanitizedRegion: '',
  };
  const bindingNew = {
    ...bindingOld,
    label: 'US-2',
    identity: '2.2.2.2',
    ipAddress: '2.2.2.2',
    key: 'resin:2.2.2.2',
  };
  const probeOk = {
    reachable: true,
    target: 'https://www.gstatic.com/generate_204',
    statusCode: 204,
    latencyMs: 42,
    proxyIdentity: '1.1.1.1',
  } satisfies ProxyProbeResult;
  const probeFailed = {
    reachable: false,
    target: 'https://www.gstatic.com/generate_204',
    latencyMs: 6000,
    error: 'dial timeout',
    proxyIdentity: '1.1.1.1',
  } satisfies ProxyProbeResult;
  const failoverSwitched = {
    switched: true,
    reason: 'connection_reset',
    previousProxy: bindingOld,
    proxy: bindingNew,
    probe: probeFailed,
    faultSwitchCount: 1,
  } satisfies ProxyFailoverResult;
  const failoverHealthy = {
    switched: false,
    reason: 'current_proxy_healthy',
    probe: probeOk,
    faultSwitchCount: 0,
  } satisfies ProxyFailoverResult;
  const policy: ProxyNetworkFaultPolicy = 'auto_switch';
  const runtimeStateReply = {
    networkFaultPolicy: policy,
    rotatable: true,
    initialProxy: bindingOld,
    currentProxy: bindingNew,
    faultSwitchCount: 1,
    switchedByFault: true,
    temporaryOverride: false,
  } satisfies ProxyRuntimeState;

  const calls: Array<{ cap: string; params: unknown }> = [];
  let failoverIdx = 0;
  await withMockAm(
    {
      'proxy.probe': (params) => {
        calls.push({ cap: 'proxy.probe', params });
        return probeOk;
      },
      'proxy.failover': (params) => {
        calls.push({ cap: 'proxy.failover', params });
        failoverIdx += 1;
        return failoverIdx === 1 ? failoverSwitched : failoverHealthy;
      },
      'proxy.runtimeState': (params) => {
        calls.push({ cap: 'proxy.runtimeState', params });
        return runtimeStateReply;
      },
    },
    () => {
      assert.deepEqual(proxyProbe(), probeOk);
      assert.deepEqual(
        proxyProbe({
          targets: ['https://www.gstatic.com/generate_204'],
          timeoutMs: 3000,
          proxy: { source: 'resin', identity: '1.1.1.1' },
        }),
        probeOk,
      );
      assert.deepEqual(proxyFailover(), failoverSwitched);
      assert.deepEqual(
        proxyFailover({
          reason: 'timeout',
          validationTargets: ['https://accounts.google.com/generate_204'],
          probeCurrentFirst: true,
          timeoutMs: 5000,
        }),
        failoverHealthy,
      );
      const state: ProxyRuntimeState = proxyRuntimeState();
      assert.deepEqual(state, runtimeStateReply);
    },
  );

  assert.deepEqual(calls, [
    { cap: 'proxy.probe', params: {} },
    {
      cap: 'proxy.probe',
      params: {
        targets: ['https://www.gstatic.com/generate_204'],
        timeoutMs: 3000,
        proxy: { source: 'resin', identity: '1.1.1.1' },
      },
    },
    { cap: 'proxy.failover', params: {} },
    {
      cap: 'proxy.failover',
      params: {
        reason: 'timeout',
        validationTargets: ['https://accounts.google.com/generate_204'],
        probeCurrentFirst: true,
        timeoutMs: 5000,
      },
    },
    { cap: 'proxy.runtimeState', params: {} },
  ]);

  await withMockAm(
    {
      'proxy.probe': () => {
        throw new Error('probe error');
      },
      'proxy.failover': () => {
        throw new Error('no alternative proxy');
      },
      'proxy.runtimeState': () => {
        throw new Error('runtime state unavailable');
      },
    },
    () => {
      assert.throws(() => proxyProbe(), /probe error/);
      assert.throws(() => proxyFailover({ reason: 'dead' }), /no alternative proxy/);
      assert.throws(() => proxyRuntimeState(), /runtime state unavailable/);
    },
  );
});

test('runtimeSetLastProxy and setAccountPluginData preserve default payloads and forward explicit/preserveProxyBinding options', async () => {
  const calls: Array<{ cap: string; params: Record<string, unknown> }> = [];
  const binding = { enabled: true, source: 'resin', identity: '1.2.3.4' };
  const account = { pool: 'google', id: 'acct_1' };
  const values = { proxySource: 'resin', proxyIdentity: '1.2.3.4' };

  await withMockAm(
    {
      'runtime.setLastProxy': (params) => {
        calls.push({ cap: 'runtime.setLastProxy', params: params as Record<string, unknown> });
        return null;
      },
      'accountPool.setPluginData': (params) => {
        calls.push({ cap: 'accountPool.setPluginData', params: params as Record<string, unknown> });
        return null;
      },
    },
    () => {
      runtimeSetLastProxy(binding);
      runtimeSetLastProxy(binding, {});
      runtimeSetLastProxy(binding, { explicit: true });
      runtimeSetLastProxy(binding, { explicit: false });

      setAccountPluginData(account, 'google', values);
      setAccountPluginData(account, 'google', values, {});
      setAccountPluginData(account, 'google', values, { preserveProxyBinding: true });
      setAccountPluginData(account, 'google', values, { preserveProxyBinding: false });
    },
  );

  assert.deepEqual(calls, [
    { cap: 'runtime.setLastProxy', params: { binding } },
    { cap: 'runtime.setLastProxy', params: { binding } },
    { cap: 'runtime.setLastProxy', params: { binding, explicit: true } },
    { cap: 'runtime.setLastProxy', params: { binding, explicit: false } },
    { cap: 'accountPool.setPluginData', params: { account, pluginId: 'google', values } },
    { cap: 'accountPool.setPluginData', params: { account, pluginId: 'google', values } },
    { cap: 'accountPool.setPluginData', params: { account, pluginId: 'google', values, preserveProxyBinding: true } },
    { cap: 'accountPool.setPluginData', params: { account, pluginId: 'google', values, preserveProxyBinding: false } },
  ]);
  assert.equal('explicit' in calls[0].params, false);
  assert.equal('explicit' in calls[1].params, false);
  assert.equal('preserveProxyBinding' in calls[4].params, false);
  assert.equal('preserveProxyBinding' in calls[5].params, false);
});

test('TaskProxyConfig, TaskRuntimeConfig, and RuntimeConfig expose aligned fields without legacy pool or boolean bridge keys', () => {
  const egressMode: ProxyEgressMode = 'node';
  const bridgeMode: ProxyBridgeMode = 'resin';
  const poolMode: ProxyPoolMode = 'single';
  const preferredAgentSource: PreferredAgentSource = 'colab';
  const faultPolicy: ProxyNetworkFaultPolicy = 'auto_switch';

  const proxyCfg = {
    source: 'pool',
    egressMode,
    bridgeMode,
    networkFaultPolicy: faultPolicy,
    poolMode,
    poolNodeId: 'node_hk_1',
  } satisfies TaskProxyConfig;
  const runtimeCfg = {
    workflow: 'browser_login',
    browserKernel: 'camoufox',
    preferredAgentSource,
    strictAgentSource: true,
  } satisfies TaskRuntimeConfig;
  const sdkRuntimeCfg = {
    workflow: 'browser_login',
    browserKernel: 'chrome',
    preferredAgentSource: 'kaggle',
    strictAgentSource: false,
  } satisfies RuntimeConfig;

  type HasPoolLocation = 'poolLocation' extends keyof TaskProxyConfig ? true : false;
  type HasPoolAgentId = 'poolAgentId' extends keyof TaskProxyConfig ? true : false;
  type HasLegacyBridge = 'bridge' extends keyof TaskProxyConfig ? true : false;
  const _noPoolLocation: HasPoolLocation = false;
  const _noPoolAgentId: HasPoolAgentId = false;
  const _noLegacyBridge: HasLegacyBridge = false;
  // @ts-expect-error legacy poolLocation must not exist on TaskProxyConfig
  const _legacyPoolLocation: TaskProxyConfig = { poolLocation: 'HK' };
  // @ts-expect-error legacy poolAgentId must not exist on TaskProxyConfig
  const _legacyPoolAgentId: TaskProxyConfig = { poolAgentId: 'agent_1' };
  // @ts-expect-error legacy boolean bridge must not exist on TaskProxyConfig
  const _legacyBridge: TaskProxyConfig = { bridge: true };
  void [_noPoolLocation, _noPoolAgentId, _noLegacyBridge, _legacyPoolLocation, _legacyPoolAgentId, _legacyBridge];

  assert.equal(proxyCfg.egressMode, 'node');
  assert.equal(proxyCfg.bridgeMode, 'resin');
  assert.equal(proxyCfg.networkFaultPolicy, 'auto_switch');
  assert.equal(proxyCfg.poolMode, 'single');
  assert.equal(proxyCfg.poolNodeId, 'node_hk_1');
  assert.equal(runtimeCfg.preferredAgentSource, 'colab');
  assert.equal(runtimeCfg.strictAgentSource, true);
  assert.equal(sdkRuntimeCfg.preferredAgentSource, 'kaggle');
  assert.equal(sdkRuntimeCfg.strictAgentSource, false);
});

test('normalizeCommonConfig normalizes runtime agent source and proxy egress/bridgeMode/pool fields without adding absent keys', () => {
  const minimal = normalizeCommonConfig({
    runtime: { workflow: 'login' },
    proxy: { source: 'resin', rotationInterval: 2 },
  });
  assert.equal('browserKernel' in minimal.runtime, false);
  assert.equal('preferredAgentSource' in minimal.runtime, false);
  assert.equal('strictAgentSource' in minimal.runtime, false);
  assert.equal('egressMode' in (minimal.proxy ?? {}), false);
  assert.equal('bridgeMode' in (minimal.proxy ?? {}), false);
  assert.equal('networkFaultPolicy' in (minimal.proxy ?? {}), false);
  assert.equal('poolMode' in (minimal.proxy ?? {}), false);
  assert.equal('poolNodeId' in (minimal.proxy ?? {}), false);

  const preferredColab = normalizeCommonConfig({
    runtime: {
      workflow: 'login',
      browserKernel: ' Chrome ',
      preferredAgentSource: ' Colab ',
      strictAgentSource: 'true',
    },
    proxy: {
      source: 'none',
      egressMode: ' Node ',
      bridgeMode: 'resin',
      networkFaultPolicy: ' Auto_Switch ',
    },
  });
  assert.equal(preferredColab.runtime.browserKernel, 'chrome');
  assert.equal(preferredColab.runtime.preferredAgentSource, 'colab');
  assert.equal(preferredColab.runtime.strictAgentSource, true);
  assert.equal(preferredColab.proxy?.egressMode, 'node');
  assert.equal(preferredColab.proxy?.bridgeMode, '');
  assert.equal(preferredColab.proxy?.networkFaultPolicy, 'auto_switch');

  const defaultPrefForcesNonStrict = normalizeCommonConfig({
    runtime: {
      workflow: 'login',
      preferredAgentSource: ' DEFAULT ',
      strictAgentSource: true,
    },
    proxy: {
      source: 'manual',
      egressMode: 'node',
      bridgeMode: '   ',
    },
  });
  assert.equal(defaultPrefForcesNonStrict.runtime.preferredAgentSource, '');
  assert.equal(defaultPrefForcesNonStrict.runtime.strictAgentSource, false);
  assert.equal(defaultPrefForcesNonStrict.proxy?.egressMode, '');
  assert.equal(defaultPrefForcesNonStrict.proxy?.bridgeMode, 'off');

  const missingPrefForcesNonStrict = normalizeCommonConfig({
    runtime: {
      workflow: 'login',
      strictAgentSource: true,
    },
    proxy: {
      source: 'pool',
      egressMode: 'default',
      bridgeMode: ' Resin ',
      poolMode: ' Multiple ',
      poolNodeId: ' Node-HK-01 ',
    },
  });
  assert.equal('preferredAgentSource' in missingPrefForcesNonStrict.runtime, false);
  assert.equal(missingPrefForcesNonStrict.runtime.strictAgentSource, false);
  assert.equal(missingPrefForcesNonStrict.proxy?.egressMode, '');
  assert.equal(missingPrefForcesNonStrict.proxy?.bridgeMode, 'resin');
  assert.equal(missingPrefForcesNonStrict.proxy?.poolMode, 'multiple');
  assert.equal(missingPrefForcesNonStrict.proxy?.poolNodeId, 'Node-HK-01');

  const manualMasterAndResinCleared = {
    manual: normalizeCommonConfig({ proxy: { source: 'manual', bridgeMode: ' Master ' } }),
    resin: normalizeCommonConfig({ proxy: { source: 'resin', bridgeMode: 'master' } }),
  };
  assert.equal(manualMasterAndResinCleared.manual.proxy?.bridgeMode, 'master');
  assert.equal(manualMasterAndResinCleared.resin.proxy?.bridgeMode, '');
});

test('buildProxyRequest forwards bridgeMode, poolMode, and poolNodeId and omits egressMode and legacy pool fields', () => {
  const manualBridgeResin = buildProxyRequest({
    taskId: 't_manual',
    proxyConfig: {
      source: 'manual',
      manualMode: 'single',
      manualProxy: 'http://1.2.3.4:8080',
      bridgeMode: ' Resin ',
      egressMode: 'node',
      poolLocation: 'HK',
      poolAgentId: 'legacy_agent',
    },
  });
  assert.equal(manualBridgeResin.bridgeMode, 'resin');
  assert.equal('bridge' in manualBridgeResin, false);
  assert.equal('egressMode' in manualBridgeResin, false);
  assert.equal('poolLocation' in manualBridgeResin, false);
  assert.equal('poolAgentId' in manualBridgeResin, false);
  assert.equal('poolMode' in manualBridgeResin, false);
  assert.equal('poolNodeId' in manualBridgeResin, false);

  const manualBridgeDefaultOff = buildProxyRequest({
    taskId: 't_manual_off',
    proxyConfig: {
      source: 'manual',
      bridgeMode: '   ',
    },
  });
  assert.equal(manualBridgeDefaultOff.bridgeMode, 'off');

  const poolReq = buildProxyRequest({
    taskId: 't_pool',
    proxyConfig: {
      source: 'pool',
      bridgeMode: ' Master ',
      poolMode: ' Manual ',
      poolNodeId: ' Node-JP-02 ',
      egressMode: 'default',
      poolLocation: 'JP',
      poolAgentId: 'agent_jp',
    },
  });
  assert.equal(poolReq.bridgeMode, 'master');
  assert.equal(poolReq.poolMode, 'manual');
  assert.equal(poolReq.poolNodeId, 'Node-JP-02');
  assert.equal('egressMode' in poolReq, false);
  assert.equal('poolLocation' in poolReq, false);
  assert.equal('poolAgentId' in poolReq, false);

  const resinReq = buildProxyRequest({
    taskId: 't_resin',
    proxyConfig: {
      source: 'resin',
      bridgeMode: 'resin',
      poolMode: '   ',
      poolNodeId: '   ',
    },
  });
  assert.equal(resinReq.bridgeMode, '');
  assert.equal('poolMode' in resinReq, false);
  assert.equal('poolNodeId' in resinReq, false);

  const noneReq = buildProxyRequest({
    taskId: 't_none',
    proxyConfig: {
      source: 'none',
      bridgeMode: 'master',
      egressMode: 'node',
    },
  });
  assert.equal(noneReq.bridgeMode, '');
  assert.equal('egressMode' in noneReq, false);
});
