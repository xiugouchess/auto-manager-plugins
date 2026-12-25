import assert from 'node:assert/strict';
import test from 'node:test';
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
    items: [sampleFamilyGroup({ members: [sampleFamilyMember({ status: 'staged', displayStatus: 'failed' })] })],
    busyAccounts: ['manager@gmail.com'],
    autoMemberProxy: { mode: 'manual', resinResidentialOnly: false, manualProxy: 'http://127.0.0.1:8080' },
  });
  assert.equal(valid.items.length, 1);
  assert.equal(valid.items[0].members[0].displayStatus, 'failed');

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
