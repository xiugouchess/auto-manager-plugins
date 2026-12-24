import test from 'node:test';
import assert from 'node:assert/strict';
import { createMockAm } from '@am/sdk/testing';
import {
  accountWebSessionKey,
  browserQueryElements,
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
  platformBatchCreateAPIKeyAccounts,
  platformBulkSetAccountsSchedulable,
  platformFindAccountByEmail,
  platformFindAbnormalAccountByEmail,
  platformFindAbnormalCleanupCandidate,
  platformDeleteAccountsByEmail,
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
  assert.equal(byCap.size, 20);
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

test('new accountPool and platformApi wrappers preserve wire contracts', () => {
  const config = { platform: 'sub2api', url: 'https://api.example.com', adminKey: 'secret' };
  const account = {
    id: 42,
    email: 'user@example.com',
    chatgptAccountId: 'cg-1',
    status: 'active',
    errorMessage: '',
    atOnly: false,
    groupIds: [1],
    createdAt: '2026-01-01T00:00:00Z',
  };
  const mock = createMockAm({
    'accountPool.incrementOAuthClientAuthorizedCount': () => null,
    'accountPool.outlookAliasParentCandidates': () => ({ ids: ['p-1', 'p-2'] }),
    'accountPool.outlookAliasCount': () => ({ count: 3 }),
    'accountPool.markOutlookAliasRoundCompleted': () => null,
    'accountPool.outlookRecoveryEmail': () => ({ recoveryEmail: 'rec@example.com' }),
    'platformApi.batchCreateAPIKeyAccounts': () => [{ id: 101, name: 'k1', platform: 'openai' }],
    'platformApi.bulkSetAccountsSchedulable': () => null,
    'platformApi.findAccountByEmail': () => ({ account, found: true }),
    'platformApi.findAbnormalAccountByEmail': () => ({ account, found: true }),
    'platformApi.findAbnormalCleanupCandidate': () => ({ account, reason: 'banned', found: true }),
    'platformApi.deleteAccountsByEmail': () => [account],
  });
  const restore = mock.install();
  try {
    accountPoolIncrementOAuthClientAuthorizedCount('client-1');
    assert.deepEqual(accountPoolOutlookAliasParentCandidates(5, 1700000000), { ids: ['p-1', 'p-2'] });
    assert.deepEqual(accountPoolOutlookAliasCount('outlook-1'), { count: 3 });
    accountPoolMarkOutlookAliasRoundCompleted('outlook-1', 1700001000);
    assert.deepEqual(accountPoolOutlookRecoveryEmail('outlook-1'), { recoveryEmail: 'rec@example.com' });

    const created = platformBatchCreateAPIKeyAccounts(config, [{ name: 'k1', platform: 'openai', baseUrl: 'https://x.test', apiKey: 'sk-1' }]);
    assert.deepEqual(created, [{ id: 101, name: 'k1', platform: 'openai' }]);
    platformBulkSetAccountsSchedulable(config, [1, 2], false);
    assert.equal(platformFindAccountByEmail(config, 'user@example.com').found, true);
    assert.equal(platformFindAbnormalAccountByEmail(config, 'user@example.com').found, true);
    assert.equal(platformFindAbnormalCleanupCandidate(config, 'user@example.com').reason, 'banned');
    assert.equal(platformDeleteAccountsByEmail(config, 'user@example.com').length, 1);
  } finally {
    restore();
  }

  const byCap = new Map(mock.calls.map((c) => [c.cap, c.params]));
  assert.deepEqual(byCap.get('accountPool.incrementOAuthClientAuthorizedCount'), { clientId: 'client-1' });
  assert.deepEqual(byCap.get('accountPool.outlookAliasParentCandidates'), { maxAliasCount: 5, generatedBefore: 1700000000 });
  assert.deepEqual(byCap.get('accountPool.outlookAliasCount'), { accountId: 'outlook-1' });
  assert.deepEqual(byCap.get('accountPool.markOutlookAliasRoundCompleted'), { accountId: 'outlook-1', generatedAt: 1700001000 });
  assert.deepEqual(byCap.get('accountPool.outlookRecoveryEmail'), { accountId: 'outlook-1' });
  assert.deepEqual(byCap.get('platformApi.bulkSetAccountsSchedulable'), { config, accountIds: [1, 2], schedulable: false });
  assert.deepEqual(byCap.get('platformApi.findAccountByEmail'), { config, email: 'user@example.com' });
  assert.deepEqual(byCap.get('platformApi.findAbnormalAccountByEmail'), { config, email: 'user@example.com' });
  assert.deepEqual(byCap.get('platformApi.findAbnormalCleanupCandidate'), { config, email: 'user@example.com' });
  assert.deepEqual(byCap.get('platformApi.deleteAccountsByEmail'), { config, email: 'user@example.com' });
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
