import assert from 'node:assert/strict';
import test from 'node:test';
import { withMockAm, type MockHandlers } from '@am/sdk/testing';
import { taskWebSessionKey } from '../src/workbench/helpers.ts';
import {
  handleIntakePushesUpdate,
  handleIntakeSitesCheck,
  handleIntakeSitesDelete,
  handleIntakeSitesListWithState,
  handleIntakeSitesSave,
} from '../src/workbench/intake.ts';
import { WORKBENCH_GROUP_NAME } from '../src/workbench/types.ts';
import { parseHostBridgeMessage, resolveBridgeTimeoutMs } from '../ui/src/bridge.ts';
import {
  familyStatusBadgeClass,
  familyStatusLabel,
  formatDefaultProxyOffHint,
  ModuleActionError,
  redactProxyLineForDisplay,
} from '../ui/src/types.ts';
import {
  parseDeleteBooleanResponse,
  parseFamilyGroupResponse,
  parseFamilyGroupsListResponse,
  parseFamilyMemberResponse,
  parseIntakeAssignmentsListResponse,
  parseIntakeProxiesListResponse,
  parseIntakeProxyBatchSaveResponse,
  parseIntakeProxySingleSaveResponse,
  parseIntakeSiteCheckResponse,
  parseIntakeSiteSaveResponse,
  parseIntakeSitesListResponse,
  parseIntakeStateResponse,
  parseOperationLogsListResponse,
  parseProtocolInviteResponse,
  parseQueueTaskResponse,
  parseResinSubscriptionsResponse,
  parseTeamCreateUsersResponse,
  parseTeamDeleteUsersResponse,
  parseTeamQueueLoginResponse,
  parseTeamResponse,
  parseTeamsListResponse,
} from '../ui/src/viewData.ts';

function sampleFamilyMember(overrides: Record<string, unknown> = {}) {
  return {
    id: 'm_1',
    email: 'member@gmail.com',
    kind: 'member',
    status: 'joined',
    updatedAt: 1000,
    ...overrides,
  };
}

function sampleFamilyGroup(overrides: Record<string, unknown> = {}) {
  return {
    id: 'fg_1',
    name: 'Group 1',
    managerEmail: 'manager@gmail.com',
    status: 'created',
    familyPlan: 'pro',
    usedSlots: 1,
    remainingSlots: 5,
    members: [sampleFamilyMember()],
    createdAt: 1000,
    updatedAt: 2000,
    ...overrides,
  };
}

function sampleTeam(overrides: Record<string, unknown> = {}) {
  return {
    id: 'team_1',
    name: 'Team 1',
    adminEmail: 'admin@example.com',
    usedSeats: 2,
    maxSeats: 10,
    members: [
      { uid: 'u_1', email: 'admin@example.com', isAdmin: true, updatedAt: 1000 },
      { uid: 'u_2', email: 'child@example.com', isAdmin: false, updatedAt: 1000 },
    ],
    createdAt: 1000,
    updatedAt: 2000,
    ...overrides,
  };
}

test('ModuleActionError 4-arg constructor and defaults', () => {
  const err = new ModuleActionError('Cookie expired', 409, 'AUTH_REQUIRED', {
    email: 'manager@gmail.com',
    memberEmails: ['a@gmail.com'],
  });
  assert.ok(err instanceof Error);
  assert.ok(err instanceof ModuleActionError);
  assert.equal(err.name, 'ModuleActionError');
  assert.equal(err.message, 'Cookie expired');
  assert.equal(err.status, 409);
  assert.equal(err.code, 'AUTH_REQUIRED');
  assert.deepEqual(err.details, {
    email: 'manager@gmail.com',
    memberEmails: ['a@gmail.com'],
  });

  const minimal = new ModuleActionError('fail');
  assert.equal(minimal.name, 'ModuleActionError');
  assert.equal(minimal.status, 0);
  assert.equal(minimal.code, '');
  assert.equal(minimal.details, undefined);
});

test('parseHostBridgeMessage validates source, shape, events, and responses', () => {
  const expectedParent = { postMessage: () => undefined };
  const otherSource = { postMessage: () => undefined };

  assert.equal(parseHostBridgeMessage(null, expectedParent), null);
  assert.equal(parseHostBridgeMessage({ source: otherSource, data: { bridge: 'am-plugin', id: '1', ok: true } }, expectedParent), null);
  assert.equal(parseHostBridgeMessage({ source: expectedParent, data: { bridge: 'am-plugin', id: '1', ok: true } }, null), null);
  assert.equal(parseHostBridgeMessage({ source: expectedParent, data: null }, expectedParent), null);
  assert.equal(parseHostBridgeMessage({ source: expectedParent, data: [] }, expectedParent), null);
  assert.equal(parseHostBridgeMessage({ source: expectedParent, data: { bridge: 'other', id: '1', ok: true } }, expectedParent), null);

  // Events allowlist
  assert.deepEqual(
    parseHostBridgeMessage(
      { source: expectedParent, data: { bridge: 'am-plugin', event: 'contextChanged', data: { pageId: 'family' } } },
      expectedParent,
    ),
    { kind: 'event', event: 'contextChanged', data: { pageId: 'family' } },
  );
  assert.deepEqual(
    parseHostBridgeMessage(
      { source: expectedParent, data: { bridge: 'am-plugin', event: 'pageChanged', data: 'teams' } },
      expectedParent,
    ),
    { kind: 'event', event: 'pageChanged', data: 'teams' },
  );
  assert.equal(
    parseHostBridgeMessage(
      { source: expectedParent, data: { bridge: 'am-plugin', event: 'unknownEvent', data: {} } },
      expectedParent,
    ),
    null,
  );

  // Responses
  assert.deepEqual(
    parseHostBridgeMessage(
      { source: expectedParent, data: { bridge: 'am-plugin', id: 'req-1', ok: true, data: { items: [] } } },
      expectedParent,
    ),
    { kind: 'response', id: 'req-1', ok: true, data: { items: [] }, error: '', status: 0, code: '', details: undefined },
  );
  assert.deepEqual(
    parseHostBridgeMessage(
      {
        source: expectedParent,
        data: {
          bridge: 'am-plugin',
          id: 'req-2',
          ok: false,
          error: 'AUTH_REQUIRED',
          status: 409,
          code: 'AUTH_REQUIRED',
          details: { email: 'm@gmail.com' },
        },
      },
      expectedParent,
    ),
    {
      kind: 'response',
      id: 'req-2',
      ok: false,
      data: undefined,
      error: 'AUTH_REQUIRED',
      status: 409,
      code: 'AUTH_REQUIRED',
      details: { email: 'm@gmail.com' },
    },
  );
  assert.equal(
    parseHostBridgeMessage({ source: expectedParent, data: { bridge: 'am-plugin', id: '', ok: true } }, expectedParent),
    null,
  );
  assert.equal(
    parseHostBridgeMessage({ source: expectedParent, data: { bridge: 'am-plugin', id: '1', ok: 'yes' } }, expectedParent),
    null,
  );
});

test('resolveBridgeTimeoutMs tiers match contract', () => {
  assert.equal(resolveBridgeTimeoutMs('host.getContext'), 15_000);
  assert.equal(resolveBridgeTimeoutMs('host.notify'), 15_000);
  assert.equal(resolveBridgeTimeoutMs('plugin.action', 'family-groups/list'), 60_000);
  assert.equal(resolveBridgeTimeoutMs('plugin.action', 'operation-logs/list'), 60_000);
  assert.equal(resolveBridgeTimeoutMs('plugin.action', 'teams/delete-users'), 90_000);
  assert.equal(resolveBridgeTimeoutMs('plugin.action', 'teams/create-users'), 90_000);
  assert.equal(resolveBridgeTimeoutMs('plugin.action', 'family-groups/protocol-invite'), 90_000);
  assert.equal(resolveBridgeTimeoutMs('plugin.action', 'family-groups/protocol-remove'), 90_000);
  assert.equal(resolveBridgeTimeoutMs('plugin.action', 'family-groups/refresh'), 90_000);
  assert.equal(resolveBridgeTimeoutMs('plugin.action', 'family-groups/confirm-invite'), 90_000);
  assert.equal(resolveBridgeTimeoutMs('plugin.action', 'account-intake/sites/save'), 240_000);
  assert.equal(resolveBridgeTimeoutMs('plugin.action', 'account-intake/sites/check'), 240_000);
  assert.equal(resolveBridgeTimeoutMs('plugin.action', 'account-intake/run'), 240_000);
  assert.equal(resolveBridgeTimeoutMs('other.method'), 15_000);
});

test('familyStatusLabel and familyStatusBadgeClass cover unjoined', () => {
  assert.equal(familyStatusLabel('created'), '已创建');
  assert.equal(familyStatusLabel('member'), '家庭成员');
  assert.equal(familyStatusLabel('unjoined'), '未加入');
  assert.equal(familyStatusLabel('pending'), '未知');
  assert.equal(familyStatusLabel(undefined), '未知');

  assert.equal(familyStatusBadgeClass('created'), 'plugin-field-badge tone-success');
  assert.equal(familyStatusBadgeClass('member'), 'plugin-field-badge tone-info');
  assert.equal(familyStatusBadgeClass('unjoined'), 'plugin-field-badge tone-warning');
  assert.equal(familyStatusBadgeClass('pending'), 'status-badge');
});

test('viewData validates family responses strictly including displayStatus and R7-04 status', () => {
  const valid = parseFamilyGroupsListResponse({
    items: [sampleFamilyGroup({ proxyRegion: 'JP', proxyRegionLabel: '日本', members: [sampleFamilyMember({ status: 'staged', displayStatus: 'failed' })] })],
    busyAccounts: ['manager@gmail.com'],
    joinSettings: {
      autoProxy: { mode: 'manual', resinResidentialOnly: false, manualProxy: 'http://127.0.0.1:8080' },
      regionMismatchMode: 'delete_payments',
      regionChangeProxy: { mode: 'resin', resinResidentialOnly: true, manualProxy: '' },
      precheckAntigravity: true,
    },
  });
  assert.equal(valid.items.length, 1);
  assert.equal(valid.items[0].proxyRegion, 'JP');
  assert.equal(valid.items[0].proxyRegionLabel, '日本');
  assert.equal(valid.items[0].members[0].displayStatus, 'failed');
  assert.equal(valid.joinSettings?.autoProxy.mode, 'manual');
  assert.equal(valid.joinSettings?.regionMismatchMode, 'delete_payments');
  assert.equal(valid.joinSettings?.regionChangeProxy.mode, 'resin');
  assert.equal(valid.joinSettings?.precheckAntigravity, true);

  assert.deepEqual(parseFamilyGroupsListResponse({ items: [] }).items, []);

  assert.throws(() => parseFamilyGroupsListResponse({ items: 'bad' }));
  assert.throws(() =>
    parseFamilyGroupsListResponse({ items: [sampleFamilyGroup({ id: 'dup' }), sampleFamilyGroup({ id: 'dup' })] }),
  );
  assert.throws(() =>
    parseFamilyGroupsListResponse({
      items: [sampleFamilyGroup({ members: [sampleFamilyMember({ id: 'dup' }), sampleFamilyMember({ id: 'dup' })] })],
    }),
  );
  // R7-04: status / kind must not be objects, arrays, or numbers
  assert.throws(() => parseFamilyGroupResponse({ group: sampleFamilyGroup({ status: { bad: true } }) }));
  assert.throws(() => parseFamilyGroupResponse({ group: sampleFamilyGroup({ status: ['created'] }) }));
  assert.throws(() => parseFamilyGroupResponse({ group: sampleFamilyGroup({ status: 123 }) }));
  assert.throws(() => parseFamilyMemberResponse({ member: sampleFamilyMember({ kind: { bad: true } }) }));
  assert.throws(() => parseFamilyMemberResponse({ member: sampleFamilyMember({ displayStatus: 'other' }) }));

  // null/undefined status allowed and normalized to ''
  const nullStatus = parseFamilyGroupResponse({ group: sampleFamilyGroup({ status: null }) });
  assert.equal(nullStatus.group.status, '');

  const invite = parseProtocolInviteResponse({ group: sampleFamilyGroup(), sent: ['a@gmail.com'], rejected: { 'b@gmail.com': 'bad' } });
  assert.deepEqual(invite.sent, ['a@gmail.com']);
  assert.deepEqual(invite.rejected, { 'b@gmail.com': 'bad' });
  assert.throws(() => parseProtocolInviteResponse({ group: sampleFamilyGroup(), rejected: { 'b@gmail.com': 42 } }));
  assert.equal(parseQueueTaskResponse({ taskId: 't_1', sessionId: 's_1' }).taskId, 't_1');
  assert.throws(() => parseQueueTaskResponse({ taskId: '' }));
});

test('viewData validates teams responses including teams/delete-users array shape', () => {
  const list = parseTeamsListResponse({ teams: [sampleTeam()] });
  assert.equal(list.teams.length, 1);
  assert.throws(() => parseTeamsListResponse({ teams: [sampleTeam({ id: 'dup' }), sampleTeam({ id: 'dup' })] }));
  assert.throws(() => parseTeamResponse({ team: sampleTeam({ members: 'not-array' }) }));

  const created = parseTeamCreateUsersResponse({
    team: sampleTeam(),
    created: [{ email: 'new@example.com', poolSynced: false, poolSyncError: 'boom' }],
    errors: [],
  });
  assert.equal(created.created[0].poolSyncError, 'boom');

  const deleted = parseTeamDeleteUsersResponse({
    team: sampleTeam(),
    deleted: ['child@example.com'],
    seatReleased: true,
  });
  assert.deepEqual(deleted.deleted, ['child@example.com']);
  assert.equal(deleted.seatReleased, true);
  assert.throws(() => parseTeamDeleteUsersResponse({ team: sampleTeam(), deleted: true, seatReleased: true }));
  assert.throws(() => parseTeamDeleteUsersResponse({ team: sampleTeam(), deleted: ['a'] }));

  const login = parseTeamQueueLoginResponse({ taskId: 't_login', emails: ['child@example.com'] });
  assert.equal(login.taskId, 't_login');
  assert.deepEqual(parseResinSubscriptionsResponse({ subscriptions: [{ id: 's1', name: 'JP' }] }).subscriptions, [
    { id: 's1', name: 'JP' },
  ]);
});

test('viewData validates intake and delete boolean responses', () => {
  const sites = parseIntakeSitesListResponse({
    items: [{ id: 's1', name: 'Site 1', username: 'u1', enabled: true, status: 'ok' }],
    state: { autoPollEnabled: true, running: false },
  });
  assert.equal(sites.items.length, 1);
  assert.throws(() =>
    parseIntakeSitesListResponse({
      items: [
        { id: 's1', name: 'A', username: 'u1', enabled: true },
        { id: 's1', name: 'B', username: 'u2', enabled: true },
      ],
    }),
  );

  const proxies = parseIntakeProxiesListResponse({
    items: [{ id: 'p1', protocol: 'socks5', host: '1.2.3.4', port: 1080, endpoint: '1.2.3.4:1080', enabled: true }],
  });
  assert.equal(proxies.items[0].endpoint, '1.2.3.4:1080');
  assert.throws(() =>
    parseIntakeProxiesListResponse({
      items: [{ id: 'p1', protocol: 'socks5', host: '1.2.3.4', port: 1080, enabled: true }],
    }),
  );

  // assignments/list proxies omit endpoint; derived from host:port
  const assignments = parseIntakeAssignmentsListResponse({
    items: [{ groupId: 'fg_1', email: 'm@gmail.com', siteAccountId: 's1', enabled: true, updatedAt: 1 }],
    sites: [{ id: 's1', name: 'Site 1', username: 'u1', enabled: true }],
    proxies: [{ id: 'p1', protocol: 'http', host: '127.0.0.1', port: 8080, enabled: true, status: 'available' }],
  });
  assert.equal(assignments.proxies[0].endpoint, '127.0.0.1:8080');

  assert.equal(
    parseIntakeSiteSaveResponse({ item: { id: 's1', name: 'Site', username: 'u', enabled: true }, loginError: 'err' })
      .loginError,
    'err',
  );
  assert.equal(parseIntakeSiteCheckResponse({ message: 'checked' }).message, 'checked');
  assert.equal(parseIntakeStateResponse({ state: { autoPollEnabled: false } }).state.autoPollEnabled, false);
  assert.deepEqual(parseIntakeProxyBatchSaveResponse({ created: 2, updated: 1 }), { created: 2, updated: 1 });
  assert.equal(
    parseIntakeProxySingleSaveResponse({
      item: { id: 'p1', protocol: 'http', host: '127.0.0.1', port: 8080, endpoint: '127.0.0.1:8080', enabled: true },
    }).item.id,
    'p1',
  );

  assert.deepEqual(parseDeleteBooleanResponse({ deleted: true }), { deleted: true });
  assert.deepEqual(parseDeleteBooleanResponse({ deleted: false }), { deleted: false });
  assert.throws(() => parseDeleteBooleanResponse({ deleted: 'true' }));
  assert.throws(() => parseDeleteBooleanResponse({ ok: true }));
});

test('viewData validates operation logs including R7-01 nullable target and actions', () => {
  const logs = parseOperationLogsListResponse({
    items: [
      { id: 'l1', action: 'jobs/submit', target: null, summary: 'ok', status: 'ok', createdAt: 100 },
      { id: 'l2', action: 'teams/delete', target: undefined, summary: 'miss', status: 'warn', createdAt: 200 },
    ],
    total: 2,
    page: 1,
    pageSize: 20,
    totalPages: 1,
    actions: ['jobs/submit', 'teams/delete'],
  });
  assert.equal(logs.items[0].target, '');
  assert.equal(logs.items[1].target, '');
  assert.deepEqual(logs.actions, ['jobs/submit', 'teams/delete']);

  assert.throws(() =>
    parseOperationLogsListResponse({
      items: 'not-array',
      total: 0,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    }),
  );
  assert.throws(() =>
    parseOperationLogsListResponse({
      items: [
        { id: 'dup', action: 'a', target: '', summary: '', status: 'ok', createdAt: 1 },
        { id: 'dup', action: 'b', target: '', summary: '', status: 'ok', createdAt: 2 },
      ],
      total: 2,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    }),
  );
  assert.throws(() =>
    parseOperationLogsListResponse({
      items: [{ id: 'l1', action: 'a', target: '', summary: '', status: { bad: 1 }, createdAt: 1 }],
      total: 1,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    }),
  );
  assert.throws(() =>
    parseOperationLogsListResponse({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
      totalPages: 1,
      actions: [123],
    }),
  );
});

test('redactProxyLineForDisplay masks credentials, queries, and unknown strings (R6-12)', () => {
  assert.equal(redactProxyLineForDisplay('http://user:secretToken@resin.local:8080?key=abc'), 'http://***@resin.local:8080');
  assert.equal(redactProxyLineForDisplay('socks5://tok:pass@1.2.3.4:1080'), 'socks5://***@1.2.3.4:1080');
  assert.equal(redactProxyLineForDisplay('1.2.3.4:8080:user:pass'), '1.2.3.4:8080:***');
  assert.equal(redactProxyLineForDisplay('[2001:db8::1]:1080:u:p'), '[2001:db8::1]:1080:***');
  assert.equal(redactProxyLineForDisplay('host/8080/u/p'), 'host/8080/***');
  assert.equal(redactProxyLineForDisplay('raw-secret-token'), '<redacted>');
  assert.equal(redactProxyLineForDisplay(''), '');
});

test('formatDefaultProxyOffHint covers user and admin states', () => {
  // Normal user
  assert.equal(
    formatDefaultProxyOffHint(false, { available: true, regionLabel: '美国' }),
    '关闭时将使用系统默认出网代理（地区：美国）',
  );
  assert.equal(
    formatDefaultProxyOffHint(false, { available: true, regionCode: 'JP' }),
    '关闭时将使用系统默认出网代理（地区：JP）',
  );
  assert.equal(
    formatDefaultProxyOffHint(false, { available: true }),
    '关闭时将使用系统默认出网代理',
  );
  assert.equal(
    formatDefaultProxyOffHint(false, { available: false }),
    '系统未配置默认代理，请切换为手动代理并填写代理地址',
  );
  assert.equal(
    formatDefaultProxyOffHint(false, undefined),
    '系统未配置默认代理，请切换为手动代理并填写代理地址',
  );

  // Admin
  assert.equal(
    formatDefaultProxyOffHint(true, { available: true, applyToAdminWhenProxyOff: true, regionLabel: '日本' }),
    '关闭时将使用全局默认出网代理（地区：日本）',
  );
  assert.equal(
    formatDefaultProxyOffHint(true, { available: true, applyToAdminWhenProxyOff: true }),
    '关闭时将使用全局默认出网代理',
  );
  assert.equal(
    formatDefaultProxyOffHint(true, { available: true, applyToAdminWhenProxyOff: false, regionLabel: '日本' }),
    '',
  );
  assert.equal(
    formatDefaultProxyOffHint(true, { available: false, applyToAdminWhenProxyOff: true }),
    '',
  );
});

test('taskWebSessionKey uses local parentTaskId/id and rejects syncUid-only identity', () => {
  assert.equal(
    taskWebSessionKey({ id: 'local_1', moduleId: 'google', config: {} }),
    'google/task/local_1/profile',
  );
  assert.equal(
    taskWebSessionKey({
      id: 'local_1',
      moduleId: 'google',
      config: { runtime: { parentTaskId: 'parent_9' } },
    }),
    'google/task/parent_9/profile',
  );
  // Extra syncUid field at runtime must never be chosen over local id
  const withSyncUid = { id: 'local_2', syncUid: 'sync_99', moduleId: 'google', config: {} } as unknown as Parameters<
    typeof taskWebSessionKey
  >[0];
  assert.equal(taskWebSessionKey(withSyncUid), 'google/task/local_2/profile');
  const syncOnly = { id: '', syncUid: 'sync_only', moduleId: 'google', config: {} } as unknown as Parameters<
    typeof taskWebSessionKey
  >[0];
  assert.throws(() => taskWebSessionKey(syncOnly), /task identity is required/);
});

test('handleIntakeSitesListWithState uses taskSyncUid lookup, local key, real hasSession, and propagates errors', async () => {
  function baseHandlers(opts: {
    sites: Array<Record<string, unknown>>;
    tasks: Array<Record<string, unknown>>;
    snapshotError?: Error;
    loadResult?: (key: string) => { found: boolean; snapshot?: Record<string, unknown> };
    loadError?: Error;
  }): {
    handlers: MockHandlers;
    loadedKeys: string[];
    counters: { prepare: number; save: number; saveWithRemovedSites: number };
  } {
    const loadedKeys: string[] = [];
    const counters = { prepare: 0, save: 0, saveWithRemovedSites: 0 };
    const handlers: MockHandlers = {
      'documents.list': (params) => {
        const col = String((params as { collection?: string })?.collection ?? '');
        if (col === 'intake_site_accounts') {
          return opts.sites;
        }
        return [];
      },
      'documents.get': () => ({ exists: false, value: null }),
      'state.get': () => ({ exists: false, value: null }),
      'runtime.now': () => ({ unixMs: 1_700_000_000_000, offsetMinutes: 480 }),
      'tasks.snapshot': () => {
        if (opts.snapshotError) throw opts.snapshotError;
        return { tasks: opts.tasks };
      },
      'webSession.load': (params) => {
        const key = String((params as { key?: string })?.key ?? '');
        loadedKeys.push(key);
        if (opts.loadError) throw opts.loadError;
        const res = opts.loadResult ? opts.loadResult(key) : { found: false };
        return { key, found: res.found, snapshot: res.snapshot ?? {} };
      },
      'webSession.prepare': () => {
        counters.prepare++;
        return { found: false, snapshot: {} };
      },
      'webSession.save': () => {
        counters.save++;
        return {};
      },
      'webSession.saveWithRemovedSites': () => {
        counters.saveWithRemovedSites++;
        return {};
      },
    };
    return { handlers, loadedKeys, counters };
  }

  const sampleSite = (overrides: Record<string, unknown> = {}) => ({
    id: 'site_1',
    name: 'Site 1',
    username: 'u1',
    enabled: true,
    status: 'ready',
    taskSyncUid: 'sync_1',
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  });

  // 1) taskSyncUid matches google task; loads local id key; synthetic session => hasSession true
  {
    const mock = baseHandlers({
      sites: [sampleSite()],
      tasks: [{ id: 'local_1', syncUid: 'sync_1', moduleId: 'google', config: {} }],
      loadResult: () => ({
        found: true,
        snapshot: { cookies: { 'https://example.com': [{ name: 'sid', value: 'v1' }] } },
      }),
    });
    await withMockAm(mock.handlers, () => {
      const res = handleIntakeSitesListWithState() as { items: Array<Record<string, unknown>> };
      assert.equal(res.items.length, 1);
      assert.equal(res.items[0].taskId, 'local_1');
      assert.equal(res.items[0].taskSyncUid, 'sync_1');
      assert.equal(res.items[0].hasSession, true);
    });
    assert.deepEqual(mock.loadedKeys, ['google/task/local_1/profile']);
    assert.deepEqual(mock.counters, { prepare: 0, save: 0, saveWithRemovedSites: 0 });
  }

  // 2) Same syncUid in another module is ignored; no task match => hasSession false even when READY
  {
    const mock = baseHandlers({
      sites: [sampleSite()],
      tasks: [{ id: 'other_1', syncUid: 'sync_1', moduleId: 'other_module', config: {} }],
    });
    await withMockAm(mock.handlers, () => {
      const res = handleIntakeSitesListWithState() as { items: Array<Record<string, unknown>> };
      assert.equal(res.items[0].taskId, undefined);
      assert.equal(res.items[0].hasSession, false);
    });
    assert.deepEqual(mock.loadedKeys, []);
    assert.deepEqual(mock.counters, { prepare: 0, save: 0, saveWithRemovedSites: 0 });
  }

  // 3) No matching task and READY => hasSession false
  {
    const mock = baseHandlers({
      sites: [sampleSite({ taskSyncUid: '' })],
      tasks: [],
    });
    await withMockAm(mock.handlers, () => {
      const res = handleIntakeSitesListWithState() as { items: Array<Record<string, unknown>> };
      assert.equal(res.items[0].hasSession, false);
    });
    assert.deepEqual(mock.loadedKeys, []);
  }

  // 4) READY with missing profile (found: false) => hasSession false
  {
    const mock = baseHandlers({
      sites: [sampleSite()],
      tasks: [{ id: 'local_2', syncUid: 'sync_1', moduleId: 'google', config: {} }],
      loadResult: () => ({ found: false }),
    });
    await withMockAm(mock.handlers, () => {
      const res = handleIntakeSitesListWithState() as { items: Array<Record<string, unknown>> };
      assert.equal(res.items[0].hasSession, false);
    });
    assert.deepEqual(mock.loadedKeys, ['google/task/local_2/profile']);
    assert.deepEqual(mock.counters, { prepare: 0, save: 0, saveWithRemovedSites: 0 });
  }

  // 5) Initial environment only (empty cookies/localStorage/sessionStorage) => hasSession false
  {
    const mock = baseHandlers({
      sites: [sampleSite()],
      tasks: [{ id: 'local_3', syncUid: 'sync_1', moduleId: 'google', config: {} }],
      loadResult: () => ({
        found: true,
        snapshot: { cookies: {}, localStorage: {}, sessionStorage: {} },
      }),
    });
    await withMockAm(mock.handlers, () => {
      const res = handleIntakeSitesListWithState() as { items: Array<Record<string, unknown>> };
      assert.equal(res.items[0].hasSession, false);
    });
    assert.deepEqual(mock.loadedKeys, ['google/task/local_3/profile']);
  }

  // 6) Task list read error propagates (not swallowed)
  {
    const mock = baseHandlers({
      sites: [sampleSite()],
      tasks: [],
      snapshotError: new Error('synthetic task snapshot error'),
    });
    await withMockAm(mock.handlers, () => {
      assert.throws(() => handleIntakeSitesListWithState(), /synthetic task snapshot error/);
    });
  }

  // 7) webSession.load error propagates (not swallowed)
  {
    const mock = baseHandlers({
      sites: [sampleSite()],
      tasks: [{ id: 'local_4', syncUid: 'sync_1', moduleId: 'google', config: {} }],
      loadError: new Error('synthetic websession load error'),
    });
    await withMockAm(mock.handlers, () => {
      assert.throws(() => handleIntakeSitesListWithState(), /synthetic websession load error/);
    });
    assert.deepEqual(mock.counters, { prepare: 0, save: 0, saveWithRemovedSites: 0 });
  }
});

test('R40 handleIntakeSitesDelete uses bound deleteWithTask and handles errors, missing, and replay', async () => {
  function makeMock(opts: {
    rawDoc: Record<string, unknown> | null;
    tasks?: Array<Record<string, unknown>>;
    snapshotError?: Error;
    deleteResult?: boolean;
    deleteError?: Error;
  }) {
    const stateMap = new Map<string, unknown>();
    const deletedStateKeys: string[] = [];
    const deleteCalls: Array<Record<string, unknown>> = [];
    const logPuts: Array<Record<string, unknown>> = [];
    let legacyWebSessionDeletes = 0;
    let legacyTaskDeletes = 0;
    let legacyDocDeletes = 0;
    let tokenSeq = 0;

    const handlers: MockHandlers = {
      'crypto.randomBytes': () => ({
        data: `tok${++tokenSeq}`.padEnd(32, '0'),
        encoding: 'hex',
        size: 16,
      }),
      'runtime.now': () => ({ unixMs: 1_700_000_000_000, offsetMinutes: 480 }),
      'state.get': (params) => {
        const key = String((params as { key?: string })?.key ?? '');
        if (!stateMap.has(key)) return { exists: false, value: null };
        return { exists: true, value: stateMap.get(key) };
      },
      'state.cas': (params) => {
        const p = (params ?? {}) as { key: string; expected?: unknown; next: unknown };
        const hasKey = stateMap.has(p.key);
        const cur = hasKey ? stateMap.get(p.key) : undefined;
        if (JSON.stringify(cur) !== JSON.stringify(p.expected)) {
          return { swapped: false };
        }
        stateMap.set(p.key, p.next);
        return { swapped: true };
      },
      'state.delete': (params) => {
        const key = String((params as { key?: string })?.key ?? '');
        deletedStateKeys.push(key);
        const existed = stateMap.delete(key);
        return { deleted: existed };
      },
      'documents.get': (params) => {
        const p = (params ?? {}) as { collection?: string; key?: string };
        if (p.collection === 'intake_site_accounts' && opts.rawDoc) {
          return { exists: true, value: opts.rawDoc };
        }
        return { exists: false, value: null };
      },
      'documents.list': () => [],
      'documents.put': (params) => {
        const p = (params ?? {}) as { collection?: string; key?: string; value?: unknown };
        if (p.collection === 'operation_logs') {
          logPuts.push(p as Record<string, unknown>);
        }
        return { moduleId: 'google', collection: p.collection ?? '', docKey: p.key ?? '', valueJson: '{}', updatedAt: 1 };
      },
      'documents.delete': () => {
        legacyDocDeletes++;
        return { deleted: true };
      },
      'documents.deleteWithTask': (params) => {
        deleteCalls.push(params as Record<string, unknown>);
        if (opts.deleteError) throw opts.deleteError;
        return { deleted: opts.deleteResult ?? true };
      },
      'tasks.snapshot': () => {
        if (opts.snapshotError) throw opts.snapshotError;
        return { tasks: opts.tasks ?? [] };
      },
      'tasks.deleteTask': () => {
        legacyTaskDeletes++;
        return { deleted: true };
      },
      'webSession.delete': () => {
        legacyWebSessionDeletes++;
        return { deleted: true };
      },
    };
    return {
      handlers,
      deleteCalls,
      deletedStateKeys,
      logPuts,
      getLegacyCounts: () => ({ legacyWebSessionDeletes, legacyTaskDeletes, legacyDocDeletes }),
    };
  }

  const rawSite = (overrides: Record<string, unknown> = {}) => ({
    id: 'site_r40',
    name: 'Synthetic Disabled',
    username: 'u_old',
    password: 'pw',
    enabled: false,
    taskSyncUid: 'sync_r40',
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  });

  // 1) Task query failure propagates without calling deleteWithTask
  {
    const mock = makeMock({ rawDoc: rawSite(), snapshotError: new Error('task snapshot failed') });
    await withMockAm(mock.handlers, () => {
      assert.throws(() => handleIntakeSitesDelete({ id: 'site_r40' }), /task snapshot failed/);
    });
    assert.equal(mock.deleteCalls.length, 0);
    assert.equal(mock.logPuts.length, 0);
  }

  // 2) Active task / busy lease error propagates without clearing check/cooldown state or logging success
  for (const errMsg of ['task is running', 'task profile lease is busy']) {
    const mock = makeMock({
      rawDoc: rawSite(),
      tasks: [{ id: 't_1', syncUid: 'sync_r40', moduleId: 'google', config: {} }],
      deleteError: new Error(errMsg),
    });
    await withMockAm(mock.handlers, () => {
      assert.throws(() => handleIntakeSitesDelete({ id: 'site_r40' }), new RegExp(errMsg));
    });
    assert.equal(mock.deleteCalls.length, 1);
    assert.equal(mock.deletedStateKeys.includes('intake:site_check_at:site_r40'), false);
    assert.equal(mock.logPuts.length, 0);
    assert.deepEqual(mock.getLegacyCounts(), { legacyWebSessionDeletes: 0, legacyTaskDeletes: 0, legacyDocDeletes: 0 });
  }

  // 3) deleteWithTask returning false on existing doc throws and does not clear state
  {
    const mock = makeMock({
      rawDoc: rawSite(),
      tasks: [{ id: 't_1', syncUid: 'sync_r40', moduleId: 'google', config: {} }],
      deleteResult: false,
    });
    await withMockAm(mock.handlers, () => {
      assert.throws(() => handleIntakeSitesDelete({ id: 'site_r40' }), /删除未生效/);
    });
    assert.equal(mock.deletedStateKeys.includes('intake:site_check_at:site_r40'), false);
    assert.equal(mock.logPuts.length, 0);
  }

  // 4) Unbound doc (no taskSyncUid, no legacy task) passes empty taskId and syncUid, preserves raw expected without injected defaults
  {
    const rawUnbound = { id: 'site_r40', name: 'Unbound', username: 'u', password: 'pw', enabled: false };
    const mock = makeMock({ rawDoc: rawUnbound, tasks: [], deleteResult: true });
    await withMockAm(mock.handlers, () => {
      const res = handleIntakeSitesDelete({ id: 'site_r40' });
      assert.deepEqual(res, { ok: true, deleted: true });
    });
    assert.equal(mock.deleteCalls.length, 1);
    assert.deepEqual(mock.deleteCalls[0], {
      collection: 'intake_site_accounts',
      key: 'site_r40',
      expected: rawUnbound,
      taskId: '',
      expectedTaskSyncUid: '',
    });
    assert.equal(mock.deletedStateKeys.includes('intake:site_check_at:site_r40'), true);
    assert.equal(mock.logPuts.length, 1);
  }

  // 5) Legacy binding (no taskSyncUid, matched via persistentData.intakeSiteId)
  {
    const rawLegacy = { id: 'site_r40', name: 'Legacy', username: 'u', password: 'pw', enabled: false };
    const mock = makeMock({
      rawDoc: rawLegacy,
      tasks: [{ id: 'legacy_t1', syncUid: 'legacy_sync_1', moduleId: 'google', config: {}, persistentData: { intakeSiteId: 'site_r40' } }],
      deleteResult: true,
    });
    await withMockAm(mock.handlers, () => {
      const res = handleIntakeSitesDelete({ id: 'site_r40' });
      assert.deepEqual(res, { ok: true, deleted: true });
    });
    assert.equal(mock.deleteCalls[0].taskId, 'legacy_t1');
    assert.equal(mock.deleteCalls[0].expectedTaskSyncUid, 'legacy_sync_1');
  }

  // 6) Already deleted doc replays deleteWithTask with expected=null (success and failure)
  {
    const mockOk = makeMock({ rawDoc: null, deleteResult: false });
    await withMockAm(mockOk.handlers, () => {
      const res = handleIntakeSitesDelete({ id: 'site_r40' });
      assert.deepEqual(res, { ok: true, deleted: false });
    });
    assert.deepEqual(mockOk.deleteCalls[0], {
      collection: 'intake_site_accounts',
      key: 'site_r40',
      expected: null,
      taskId: '',
      expectedTaskSyncUid: '',
    });
    assert.equal(mockOk.deletedStateKeys.includes('intake:site_check_at:site_r40'), true);
    assert.equal(mockOk.logPuts.length, 1);

    const mockFail = makeMock({ rawDoc: null, deleteError: new Error('pending task log cleanup failed') });
    await withMockAm(mockFail.handlers, () => {
      assert.throws(() => handleIntakeSitesDelete({ id: 'site_r40' }), /pending task log cleanup failed/);
    });
    assert.equal(mockFail.deletedStateKeys.includes('intake:site_check_at:site_r40'), false);
    assert.equal(mockFail.logPuts.length, 0);
  }

  // 7) Dangling taskSyncUid with colliding legacy intakeSiteId MUST NOT fall back to legacy task
  {
    const rawDangling = rawSite({ taskSyncUid: 'sync_missing' });
    const mock = makeMock({
      rawDoc: rawDangling,
      tasks: [
        {
          id: 'colliding_legacy',
          syncUid: 'sync_other',
          moduleId: 'google',
          config: {},
          persistentData: { intakeSiteId: 'site_r40' },
        },
      ],
      deleteResult: true,
    });
    await withMockAm(mock.handlers, () => {
      const res = handleIntakeSitesDelete({ id: 'site_r40' });
      assert.deepEqual(res, { ok: true, deleted: true });
    });
    assert.equal(mock.deleteCalls.length, 1);
    assert.equal(mock.deleteCalls[0].taskId, '');
    assert.equal(mock.deleteCalls[0].expectedTaskSyncUid, 'sync_missing');
  }
});

test('R41 handleIntakeSitesSave uses atomic replace on rename, skips premature delete, and re-reads under lock', async () => {
  function makeSaveMock(opts: {
    rawDoc: Record<string, unknown> | null;
    tasks?: Array<Record<string, unknown>>;
    replaceResult?: boolean;
    replaceError?: Error;
  }) {
    const stateMap = new Map<string, unknown>();
    const replaceCalls: Array<Record<string, unknown>> = [];
    const docPuts: Array<Record<string, unknown>> = [];
    let webSessionDeletes = 0;
    let tokenSeq = 0;

    const handlers: MockHandlers = {
      'crypto.randomBytes': () => ({
        data: `rtk${++tokenSeq}`.padEnd(32, '0'),
        encoding: 'hex',
        size: 16,
      }),
      'runtime.now': () => ({ unixMs: 1_700_000_000_000, offsetMinutes: 480 }),
      'state.get': (params) => {
        const key = String((params as { key?: string })?.key ?? '');
        if (!stateMap.has(key)) return { exists: false, value: null };
        return { exists: true, value: stateMap.get(key) };
      },
      'state.cas': (params) => {
        const p = (params ?? {}) as { key: string; expected?: unknown; next: unknown };
        const hasKey = stateMap.has(p.key);
        const cur = hasKey ? stateMap.get(p.key) : undefined;
        if (JSON.stringify(cur) !== JSON.stringify(p.expected)) {
          return { swapped: false };
        }
        stateMap.set(p.key, p.next);
        return { swapped: true };
      },
      'state.delete': (params) => {
        const key = String((params as { key?: string })?.key ?? '');
        return { deleted: stateMap.delete(key) };
      },
      'documents.get': (params) => {
        const p = (params ?? {}) as { collection?: string };
        if (p.collection === 'intake_site_accounts' && opts.rawDoc) {
          return { exists: true, value: opts.rawDoc };
        }
        return { exists: false, value: null };
      },
      'documents.list': () => [],
      'documents.put': (params) => {
        const p = (params ?? {}) as { collection?: string; key?: string; value?: unknown };
        docPuts.push(p as Record<string, unknown>);
        return { moduleId: 'google', collection: p.collection ?? '', docKey: p.key ?? '', valueJson: '{}', updatedAt: 1 };
      },
      'documents.replaceAndClearTaskProfile': (params) => {
        replaceCalls.push(params as Record<string, unknown>);
        if (opts.replaceError) throw opts.replaceError;
        return { updated: opts.replaceResult ?? true };
      },
      'tasks.listGroups': () => [{ id: 1, name: WORKBENCH_GROUP_NAME }],
      'tasks.snapshot': () => ({ tasks: opts.tasks ?? [] }),
      'tasks.updateTask': (params) => (params as { task?: Record<string, unknown> }).task ?? {},
      'webSession.load': () => ({ found: false, snapshot: {} }),
      'webSession.delete': () => {
        webSessionDeletes++;
        return { deleted: true };
      },
    };
    return { handlers, replaceCalls, docPuts, getWebSessionDeletes: () => webSessionDeletes };
  }

  const baseRaw = {
    id: 'site_r41',
    name: 'Synthetic Disabled',
    username: 'old_user',
    password: 'old_password',
    enabled: false,
    taskSyncUid: 'sync_r41',
    createdAt: 1000,
    updatedAt: 1000,
  };
  const boundTask = {
    id: 'task_r41',
    name: '上号管理 · Synthetic Disabled',
    syncUid: 'sync_r41',
    moduleId: 'google',
    groupId: 1,
    status: 'stopped',
    config: {},
  };

  // 1) Empty username fails before any replace or premature delete
  {
    const mock = makeSaveMock({ rawDoc: baseRaw, tasks: [boundTask] });
    await withMockAm(mock.handlers, () => {
      assert.throws(
        () => handleIntakeSitesSave({ id: 'site_r41', name: 'Synthetic Disabled', username: '  ', password: 'new_password', enabled: false }),
        /站点用户名不能为空/,
      );
    });
    assert.equal(mock.replaceCalls.length, 0);
    assert.equal(mock.getWebSessionDeletes(), 0);
  }

  // 2) Rename without password fails before any replace or premature delete
  {
    const mock = makeSaveMock({ rawDoc: baseRaw, tasks: [boundTask] });
    await withMockAm(mock.handlers, () => {
      assert.throws(
        () => handleIntakeSitesSave({ id: 'site_r41', name: 'Synthetic Disabled', username: 'new_user', password: '', enabled: false }),
        /修改站点用户名时请填写对应口令/,
      );
    });
    assert.equal(mock.replaceCalls.length, 0);
    assert.equal(mock.getWebSessionDeletes(), 0);
  }

  // 3) Rename replace failure aborts without premature delete or follow-up writes
  {
    const mock = makeSaveMock({ rawDoc: baseRaw, tasks: [boundTask], replaceError: new Error('replace failed') });
    await withMockAm(mock.handlers, () => {
      assert.throws(
        () => handleIntakeSitesSave({ id: 'site_r41', name: 'Synthetic Disabled', username: 'new_user', password: 'new_password', enabled: false }),
        /replace failed/,
      );
    });
    assert.equal(mock.replaceCalls.length, 1);
    assert.equal(mock.docPuts.length, 0);
    assert.equal(mock.getWebSessionDeletes(), 0);
  }

  // 4) Rename success calls replaceAndClearTaskProfile with raw expected and bound task, keeps binding
  {
    const mock = makeSaveMock({ rawDoc: baseRaw, tasks: [boundTask], replaceResult: true });
    await withMockAm(mock.handlers, () => {
      const res = handleIntakeSitesSave({
        id: 'site_r41',
        name: 'Synthetic Disabled',
        username: 'new_user',
        password: 'new_password',
        enabled: false,
      }) as { item: Record<string, unknown> };
      assert.equal(res.item.username, 'new_user');
      assert.equal(res.item.taskSyncUid, 'sync_r41');
      assert.equal(res.item.hasSession, false);
    });
    assert.equal(mock.replaceCalls.length, 1);
    assert.equal(mock.replaceCalls[0].collection, 'intake_site_accounts');
    assert.equal(mock.replaceCalls[0].key, 'site_r41');
    assert.deepEqual(mock.replaceCalls[0].expected, baseRaw);
    assert.equal(mock.replaceCalls[0].taskId, 'task_r41');
    assert.equal(mock.replaceCalls[0].expectedTaskSyncUid, 'sync_r41');
    assert.equal(mock.getWebSessionDeletes(), 0);
  }

  // 5) Same username uses normal documents.put (does not call replaceAndClearTaskProfile)
  {
    const mock = makeSaveMock({ rawDoc: baseRaw, tasks: [boundTask] });
    await withMockAm(mock.handlers, () => {
      const res = handleIntakeSitesSave({
        id: 'site_r41',
        name: 'Renamed Label Only',
        username: 'old_user',
        password: '',
        enabled: false,
      }) as { item: Record<string, unknown> };
      assert.equal(res.item.name, 'Renamed Label Only');
    });
    assert.equal(mock.replaceCalls.length, 0);
    assert.equal(mock.docPuts.length, 1);
    assert.equal(mock.getWebSessionDeletes(), 0);
  }

  // 5b) Existing site with dangling taskSyncUid and colliding legacy task: same-username save rejects BEFORE any write
  {
    const rawDangling = { ...baseRaw, taskSyncUid: 'sync_missing' };
    const collidingLegacy = {
      id: 'colliding_legacy',
      name: 'Legacy',
      syncUid: 'sync_other',
      moduleId: 'google',
      groupId: 1,
      status: 'stopped',
      config: {},
      persistentData: { intakeSiteId: 'site_r41' },
    };
    const mock = makeSaveMock({ rawDoc: rawDangling, tasks: [collidingLegacy] });
    await withMockAm(mock.handlers, () => {
      assert.throws(
        () => handleIntakeSitesSave({ id: 'site_r41', name: 'Renamed Label Only', username: 'old_user', password: '', enabled: false }),
        /禁止保存覆盖/,
      );
    });
    assert.equal(mock.docPuts.length, 0);
    assert.equal(mock.replaceCalls.length, 0);
  }

  // 5c) Existing site with dangling taskSyncUid and colliding legacy task: rename passes empty taskId + original syncUid to N1
  {
    const rawDangling = { ...baseRaw, taskSyncUid: 'sync_missing' };
    const collidingLegacy = {
      id: 'colliding_legacy',
      name: 'Legacy',
      syncUid: 'sync_other',
      moduleId: 'google',
      groupId: 1,
      status: 'stopped',
      config: {},
      persistentData: { intakeSiteId: 'site_r41' },
    };
    const mock = makeSaveMock({
      rawDoc: rawDangling,
      tasks: [collidingLegacy],
      replaceError: new Error('dangling binding rejected by host'),
    });
    await withMockAm(mock.handlers, () => {
      assert.throws(
        () => handleIntakeSitesSave({ id: 'site_r41', name: 'Synthetic Disabled', username: 'new_user', password: 'new_password', enabled: false }),
        /dangling binding rejected by host/,
      );
    });
    assert.equal(mock.replaceCalls.length, 1);
    assert.equal(mock.replaceCalls[0].taskId, '');
    assert.equal(mock.replaceCalls[0].expectedTaskSyncUid, 'sync_missing');
    assert.equal(mock.docPuts.length, 0);
  }

  // 6) handleIntakeSitesCheck and handleIntakePushesUpdate re-read after acquiring lock and release lock via CAS
  {
    const stateMap = new Map<string, unknown>();
    let tokenSeq = 0;
    const events: string[] = [];
    const casRecords: Array<{ key: string; expected: unknown; next: unknown; ttlMs: number }> = [];
    const lockKey = 'intake:site:site_deleted';
    const handlers: MockHandlers = {
      'crypto.randomBytes': () => ({ data: `ctk${++tokenSeq}`.padEnd(32, '0'), encoding: 'hex', size: 16 }),
      'runtime.now': () => ({ unixMs: 1_700_000_000_000, offsetMinutes: 480 }),
      'state.get': (params) => {
        const key = String((params as { key?: string })?.key ?? '');
        if (!stateMap.has(key)) return { exists: false, value: null };
        return { exists: true, value: stateMap.get(key) };
      },
      'state.cas': (params) => {
        const p = (params ?? {}) as { key: string; expected?: unknown; next: unknown; ttlMs?: number };
        casRecords.push({ key: p.key, expected: p.expected, next: p.next, ttlMs: p.ttlMs ?? 0 });
        const hasKey = stateMap.has(p.key);
        const cur = hasKey ? stateMap.get(p.key) : undefined;
        if (JSON.stringify(cur) !== JSON.stringify(p.expected)) {
          return { swapped: false };
        }
        stateMap.set(p.key, p.next);
        const nextRec = p.next as { token?: string };
        events.push(nextRec?.token ? 'acquire' : 'release');
        return { swapped: true };
      },
      'documents.get': (params) => {
        const p = (params ?? {}) as { collection?: string; key?: string };
        if (p.collection === 'intake_site_accounts') {
          events.push('docGet');
        }
        return { exists: false, value: null };
      },
    };
    await withMockAm(handlers, () => {
      assert.throws(() => handleIntakeSitesCheck({ id: 'site_deleted' }), /上号站点账号不存在/);
      assert.throws(
        () => handleIntakePushesUpdate({ siteAccountId: 'site_deleted', email: 'a@example.com', status: 'pushed' }),
        /上号站点账号不存在/,
      );
    });
    assert.deepEqual(events, ['acquire', 'docGet', 'release', 'acquire', 'docGet', 'release']);
    assert.equal(casRecords.length, 4);
    for (const rec of casRecords) {
      assert.equal(rec.key, lockKey);
    }
    // Call 1: acquire then release
    assert.equal(casRecords[0].expected, undefined);
    assert.equal(casRecords[0].ttlMs, 120_000);
    assert.deepEqual(casRecords[0].next, { token: 'ctk1'.padEnd(32, '0'), expiresAt: 1_700_000_120_000 });
    assert.deepEqual(casRecords[1].expected, casRecords[0].next);
    assert.deepEqual(casRecords[1].next, { token: '', expiresAt: 0 });
    assert.equal(casRecords[1].ttlMs, 1);
    // Call 2: acquire over released record then release
    assert.deepEqual(casRecords[2].expected, { token: '', expiresAt: 0 });
    assert.equal(casRecords[2].ttlMs, 120_000);
    assert.deepEqual(casRecords[2].next, { token: 'ctk2'.padEnd(32, '0'), expiresAt: 1_700_000_120_000 });
    assert.deepEqual(casRecords[3].expected, casRecords[2].next);
    assert.deepEqual(casRecords[3].next, { token: '', expiresAt: 0 });
    assert.equal(casRecords[3].ttlMs, 1);
    assert.deepEqual(stateMap.get(lockKey), { token: '', expiresAt: 0 });
  }

  // 7) Under lock, if another request already renamed the disabled site, expected uses the latest raw value read under lock
  {
    const stateMap = new Map<string, unknown>();
    let tokenSeq = 0;
    const events: string[] = [];
    const casRecords: Array<{ key: string; expected: unknown; next: unknown; ttlMs: number }> = [];
    const replaceCalls: Array<Record<string, unknown>> = [];
    const renamedRaw = {
      ...baseRaw,
      username: 'renamed_by_other',
      password: 'other_password',
      updatedAt: 2000,
    };
    const handlers: MockHandlers = {
      'crypto.randomBytes': () => ({ data: `utk${++tokenSeq}`.padEnd(32, '0'), encoding: 'hex', size: 16 }),
      'runtime.now': () => ({ unixMs: 1_700_000_000_000, offsetMinutes: 480 }),
      'state.get': (params) => {
        const key = String((params as { key?: string })?.key ?? '');
        if (!stateMap.has(key)) return { exists: false, value: null };
        return { exists: true, value: stateMap.get(key) };
      },
      'state.cas': (params) => {
        const p = (params ?? {}) as { key: string; expected?: unknown; next: unknown; ttlMs?: number };
        casRecords.push({ key: p.key, expected: p.expected, next: p.next, ttlMs: p.ttlMs ?? 0 });
        const hasKey = stateMap.has(p.key);
        const cur = hasKey ? stateMap.get(p.key) : undefined;
        if (JSON.stringify(cur) !== JSON.stringify(p.expected)) {
          return { swapped: false };
        }
        stateMap.set(p.key, p.next);
        const nextRec = p.next as { token?: string };
        events.push(nextRec?.token ? 'acquire' : 'release');
        return { swapped: true };
      },
      'documents.get': (params) => {
        const p = (params ?? {}) as { collection?: string };
        if (p.collection === 'intake_site_accounts') {
          events.push('docGet');
          return { exists: true, value: renamedRaw };
        }
        return { exists: false, value: null };
      },
      'documents.list': () => [],
      'documents.replaceAndClearTaskProfile': (params) => {
        events.push('replace');
        replaceCalls.push(params as Record<string, unknown>);
        return { updated: true };
      },
      'tasks.listGroups': () => [{ id: 1, name: WORKBENCH_GROUP_NAME }],
      'tasks.snapshot': () => ({ tasks: [boundTask] }),
      'tasks.updateTask': (params) => (params as { task?: Record<string, unknown> }).task ?? {},
      'webSession.load': () => ({ found: false, snapshot: {} }),
    };
    await withMockAm(handlers, () => {
      const res = handleIntakeSitesSave({
        id: 'site_r41',
        name: 'Synthetic Disabled',
        username: 'final_user',
        password: 'final_password',
        enabled: false,
      }) as { item: Record<string, unknown> };
      assert.equal(res.item.username, 'final_user');
    });
    assert.deepEqual(events.slice(0, 3), ['acquire', 'docGet', 'replace']);
    assert.equal(events[events.length - 1], 'release');
    assert.equal(replaceCalls.length, 1);
    assert.deepEqual(replaceCalls[0].expected, renamedRaw);
    assert.equal(casRecords.length, 2);
    assert.deepEqual(casRecords[1].next, { token: '', expiresAt: 0 });
    assert.equal(casRecords[1].ttlMs, 1);
  }
});
