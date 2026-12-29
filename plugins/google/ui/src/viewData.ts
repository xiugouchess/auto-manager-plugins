import type {
  FamilyCountryOption,
  FamilyGroupDoc,
  FamilyJoinSettingsConfig,
  FamilyMemberDoc,
  FamilyProxySourceConfig,
  FamilyProxySourceMode,
  FamilyRegionMismatchMode,
  FamilyRemovedMemberDoc,
  OperationLogDoc,
  OperationLogListResponse,
  WorkspaceTeamDoc,
  WorkspaceTeamMemberDoc,
} from './types';

export type IntakePushRecord = {
  email: string;
  status?: string;
  requestId?: string;
  jobId?: string;
  pushId?: string;
  proxyId?: string;
  lastError?: string;
  updatedAt?: number;
  assigned?: boolean;
};

export type IntakeSiteAccount = {
  id: string;
  name: string;
  username: string;
  enabled: boolean;
  hasSession?: boolean;
  status?: string;
  lastError?: string;
  lastCheckAt?: number;
  lastGap?: number;
  lastInflightUsed?: number;
  lastInflightLimit?: number;
  lastSummary?: string;
  boundTotal?: number;
  pushedTotal?: number;
  unpushedTotal?: number;
  pushCounts?: Partial<Record<'pending' | 'queued' | 'pushed' | 'failed', number>>;
  pendingPushes?: Array<{ email: string; requestId?: string; jobId?: string; lastError?: string; updatedAt?: number }>;
  pushes?: IntakePushRecord[];
};

export type IntakeProxy = {
  id: string;
  name?: string;
  protocol: 'socks5' | 'http';
  host: string;
  port: number;
  endpoint: string;
  username?: string;
  hasPassword?: boolean;
  enabled: boolean;
  status?: 'available' | 'occupied';
  statusReason?: string;
  boundEmails?: string[];
  createdAt?: number;
  updatedAt?: number;
};

export type IntakeState = {
  running?: boolean;
  autoPollEnabled?: boolean;
  lastRunAt?: number;
  lastTickAt?: number;
  lastSummary?: string;
  lastError?: string;
};

export type AutoPayAssignment = {
  groupId: string;
  groupName?: string;
  groupKey?: string;
  email: string;
  siteAccountId: string;
  proxyId?: string;
  enabled: boolean;
  updatedAt: number;
  pushStatus?: string;
  jobId?: string;
  pushId?: string;
  lastError?: string;
  pushUpdatedAt?: number;
};

export type CreatedTeamUserItem = {
  uid?: string;
  email: string;
  firstName?: string;
  lastName?: string;
  poolSynced?: boolean;
  poolSyncError?: string;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new Error(`响应格式无效：${label} 应为对象`);
  }
  return value;
}

function requireArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`响应格式无效：${label} 应为数组`);
  }
  return value;
}

function nullableString(value: unknown, label: string): string {
  if (value === undefined || value === null) {
    return '';
  }
  if (typeof value !== 'string') {
    throw new Error(`响应格式无效：${label} 应为字符串`);
  }
  return value;
}

function optionalString(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new Error(`响应格式无效：${label} 应为字符串`);
  }
  return value;
}

function requireNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`响应格式无效：${label} 必须为非空字符串`);
  }
  return value;
}

function requireBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') {
    throw new Error(`响应格式无效：${label} 应为布尔值`);
  }
  return value;
}

function optionalBoolean(value: unknown, label: string): boolean | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'boolean') {
    throw new Error(`响应格式无效：${label} 应为布尔值`);
  }
  return value;
}

function numberOrDefault(value: unknown, fallback: number, label: string): number {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`响应格式无效：${label} 应为有效数字`);
  }
  return value;
}

function optionalNumber(value: unknown, label: string): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`响应格式无效：${label} 应为有效数字`);
  }
  return value;
}

function requireNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`响应格式无效：${label} 应为有效数字`);
  }
  return value;
}

function stringArray(value: unknown, label: string): string[] {
  const arr = requireArray(value, label);
  return arr.map((item, idx) => {
    if (typeof item !== 'string') {
      throw new Error(`响应格式无效：${label}[${idx}] 应为字符串`);
    }
    return item;
  });
}

function optionalStringArray(value: unknown, label: string): string[] | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  return stringArray(value, label);
}

function assertUniqueIds(ids: string[], label: string): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) {
      throw new Error(`响应格式无效：${label} 存在重复 ID "${id}"`);
    }
    seen.add(id);
  }
}

function optionalStringRecord(value: unknown, label: string): Record<string, string> | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const obj = asRecord(value, label);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v !== 'string') {
      throw new Error(`响应格式无效：${label}.${k} 应为字符串`);
    }
    out[k] = v;
  }
  return out;
}

export function parseDeleteBooleanResponse(raw: unknown): { deleted: boolean } {
  const obj = asRecord(raw, 'delete');
  return { deleted: requireBoolean(obj.deleted, 'deleted') };
}

export function parseFamilyMemberDoc(raw: unknown, label = 'member'): FamilyMemberDoc {
  const obj = asRecord(raw, label);
  const id = requireNonEmptyString(obj.id, `${label}.id`);
  const displayStatusRaw = obj.displayStatus;
  let displayStatus: 'failed' | undefined;
  if (displayStatusRaw !== undefined && displayStatusRaw !== null) {
    if (displayStatusRaw !== 'failed') {
      throw new Error(`响应格式无效：${label}.displayStatus 仅允许 'failed'`);
    }
    displayStatus = 'failed';
  }
  return {
    id,
    email: nullableString(obj.email, `${label}.email`),
    password: optionalString(obj.password, `${label}.password`),
    recoveryEmail: optionalString(obj.recoveryEmail, `${label}.recoveryEmail`),
    twoFactor: optionalString(obj.twoFactor, `${label}.twoFactor`),
    kind: nullableString(obj.kind, `${label}.kind`),
    status: nullableString(obj.status, `${label}.status`),
    displayStatus,
    antigravityStatus: optionalString(obj.antigravityStatus, `${label}.antigravityStatus`),
    isManager: optionalBoolean(obj.isManager, `${label}.isManager`),
    inviteLink: optionalString(obj.inviteLink, `${label}.inviteLink`),
    proxyMode: optionalString(obj.proxyMode, `${label}.proxyMode`),
    proxyLine: optionalString(obj.proxyLine, `${label}.proxyLine`),
    lastTaskId: optionalString(obj.lastTaskId, `${label}.lastTaskId`),
    lastSessionId: optionalString(obj.lastSessionId, `${label}.lastSessionId`),
    activeTaskId: optionalString(obj.activeTaskId, `${label}.activeTaskId`),
    activeTaskStatus: optionalString(obj.activeTaskStatus, `${label}.activeTaskStatus`),
    lastError: optionalString(obj.lastError, `${label}.lastError`),
    updatedAt: numberOrDefault(obj.updatedAt, 0, `${label}.updatedAt`),
  };
}

export function parseFamilyRemovedMemberDoc(raw: unknown, label = 'removedMember'): FamilyRemovedMemberDoc {
  const obj = asRecord(raw, label);
  return {
    id: requireNonEmptyString(obj.id, `${label}.id`),
    email: nullableString(obj.email, `${label}.email`),
    kind: optionalString(obj.kind, `${label}.kind`),
    reason: optionalString(obj.reason, `${label}.reason`),
    removedAt: numberOrDefault(obj.removedAt, 0, `${label}.removedAt`),
  };
}

export function parseFamilyGroupDoc(raw: unknown, label = 'group'): FamilyGroupDoc {
  const obj = asRecord(raw, label);
  const id = requireNonEmptyString(obj.id, `${label}.id`);
  const membersRaw = requireArray(obj.members, `${label}.members`);
  const members = membersRaw.map((m, idx) => parseFamilyMemberDoc(m, `${label}.members[${idx}]`));
  assertUniqueIds(members.map((m) => m.id), `${label}.members`);

  let removedMembers: FamilyRemovedMemberDoc[] | undefined;
  if (obj.removedMembers !== undefined && obj.removedMembers !== null) {
    const rmRaw = requireArray(obj.removedMembers, `${label}.removedMembers`);
    removedMembers = rmRaw.map((m, idx) => parseFamilyRemovedMemberDoc(m, `${label}.removedMembers[${idx}]`));
    assertUniqueIds(removedMembers.map((m) => m.id), `${label}.removedMembers`);
  }

  return {
    id,
    name: nullableString(obj.name, `${label}.name`),
    managerEmail: nullableString(obj.managerEmail, `${label}.managerEmail`),
    managerPassword: optionalString(obj.managerPassword, `${label}.managerPassword`),
    managerRecovery: optionalString(obj.managerRecovery, `${label}.managerRecovery`),
    managerTwoFactor: optionalString(obj.managerTwoFactor, `${label}.managerTwoFactor`),
    status: nullableString(obj.status, `${label}.status`),
    familyPlan: nullableString(obj.familyPlan, `${label}.familyPlan`),
    region: optionalString(obj.region, `${label}.region`),
    regionLabel: optionalString(obj.regionLabel, `${label}.regionLabel`),
    proxyRegion: optionalString(obj.proxyRegion, `${label}.proxyRegion`),
    proxyRegionLabel: optionalString(obj.proxyRegionLabel, `${label}.proxyRegionLabel`),
    playRegion: optionalString(obj.playRegion, `${label}.playRegion`),
    playRegionLabel: optionalString(obj.playRegionLabel, `${label}.playRegionLabel`),
    antigravityStatus: optionalString(obj.antigravityStatus, `${label}.antigravityStatus`),
    planSku: optionalString(obj.planSku, `${label}.planSku`),
    planStorage: optionalString(obj.planStorage, `${label}.planStorage`),
    familyJoinedAt: optionalString(obj.familyJoinedAt, `${label}.familyJoinedAt`),
    familyHistory: optionalString(obj.familyHistory, `${label}.familyHistory`),
    googleOneShared: optionalBoolean(obj.googleOneShared, `${label}.googleOneShared`),
    usedSlots: numberOrDefault(obj.usedSlots, 0, `${label}.usedSlots`),
    remainingSlots: numberOrDefault(obj.remainingSlots, 0, `${label}.remainingSlots`),
    members,
    removedMembers,
    cardLine: optionalString(obj.cardLine, `${label}.cardLine`),
    proxyMode: optionalString(obj.proxyMode, `${label}.proxyMode`),
    proxyLine: optionalString(obj.proxyLine, `${label}.proxyLine`),
    lastTaskId: optionalString(obj.lastTaskId, `${label}.lastTaskId`),
    lastSessionId: optionalString(obj.lastSessionId, `${label}.lastSessionId`),
    lastRefreshedAt: optionalNumber(obj.lastRefreshedAt, `${label}.lastRefreshedAt`),
    managerCookieExpired: optionalBoolean(obj.managerCookieExpired, `${label}.managerCookieExpired`),
    createdAt: numberOrDefault(obj.createdAt, 0, `${label}.createdAt`),
    updatedAt: numberOrDefault(obj.updatedAt, 0, `${label}.updatedAt`),
  };
}

function parseFamilyProxySourceConfig(raw: unknown, label: string): FamilyProxySourceConfig {
  const obj = asRecord(raw, label);
  const modeRaw = nullableString(obj.mode, `${label}.mode`);
  const mode: FamilyProxySourceMode =
    modeRaw === 'resin' || modeRaw === 'manual' || modeRaw === 'off' ? modeRaw : 'off';
  return {
    mode,
    resinResidentialOnly: Boolean(optionalBoolean(obj.resinResidentialOnly, `${label}.resinResidentialOnly`)),
    manualProxy: nullableString(obj.manualProxy, `${label}.manualProxy`),
  };
}

function parseFamilyJoinSettingsConfig(raw: unknown, label = 'joinSettings'): FamilyJoinSettingsConfig {
  const obj = asRecord(raw, label);
  const mismatchRaw = nullableString(obj.regionMismatchMode, `${label}.regionMismatchMode`);
  const regionMismatchMode: FamilyRegionMismatchMode =
    mismatchRaw === 'delete_payments' || mismatchRaw === 'switch_play_country' ? mismatchRaw : 'off';
  return {
    autoProxy: obj.autoProxy
      ? parseFamilyProxySourceConfig(obj.autoProxy, `${label}.autoProxy`)
      : { mode: 'off', resinResidentialOnly: false, manualProxy: '' },
    regionMismatchMode,
    regionChangeProxy: obj.regionChangeProxy
      ? parseFamilyProxySourceConfig(obj.regionChangeProxy, `${label}.regionChangeProxy`)
      : { mode: 'off', resinResidentialOnly: false, manualProxy: '' },
    precheckAntigravity: Boolean(optionalBoolean(obj.precheckAntigravity, `${label}.precheckAntigravity`)),
  };
}

function parseCountryOption(raw: unknown, label: string): FamilyCountryOption {
  const obj = asRecord(raw, label);
  return {
    value: nullableString(obj.value, `${label}.value`),
    label: nullableString(obj.label, `${label}.label`),
    searchText: optionalString(obj.searchText, `${label}.searchText`),
  };
}

export function parseFamilyGroupsListResponse(raw: unknown): {
  items: FamilyGroupDoc[];
  joinSettings?: FamilyJoinSettingsConfig;
  busyAccounts?: string[];
  countryOptions?: FamilyCountryOption[];
} {
  const obj = asRecord(raw, 'family-groups/list');
  const itemsRaw = requireArray(obj.items, 'family-groups/list.items');
  const items = itemsRaw.map((g, idx) => parseFamilyGroupDoc(g, `items[${idx}]`));
  assertUniqueIds(items.map((g) => g.id), 'family-groups/list.items');

  const joinSettings =
    obj.joinSettings !== undefined && obj.joinSettings !== null
      ? parseFamilyJoinSettingsConfig(obj.joinSettings, 'family-groups/list.joinSettings')
      : undefined;
  const busyAccounts = optionalStringArray(obj.busyAccounts, 'family-groups/list.busyAccounts');
  let countryOptions: FamilyCountryOption[] | undefined;
  if (obj.countryOptions !== undefined && obj.countryOptions !== null) {
    const coRaw = requireArray(obj.countryOptions, 'family-groups/list.countryOptions');
    countryOptions = coRaw.map((c, idx) => parseCountryOption(c, `countryOptions[${idx}]`));
  }
  return { items, joinSettings, busyAccounts, countryOptions };
}

export function parseFamilyGroupResponse(raw: unknown, label = 'family-group'): { group: FamilyGroupDoc } {
  const obj = asRecord(raw, label);
  return { group: parseFamilyGroupDoc(obj.group, `${label}.group`) };
}

export function parseFamilyMemberResponse(raw: unknown): { member: FamilyMemberDoc } {
  const obj = asRecord(raw, 'family-groups/member-detail');
  return { member: parseFamilyMemberDoc(obj.member, 'family-groups/member-detail.member') };
}

export function parseFamilyJoinSettingsSaveResponse(raw: unknown): { config: FamilyJoinSettingsConfig } {
  const obj = asRecord(raw, 'family-groups/join-settings/save');
  return { config: parseFamilyJoinSettingsConfig(obj.config, 'family-groups/join-settings/save.config') };
}

export function parseProtocolInviteResponse(raw: unknown): {
  group: FamilyGroupDoc;
  sent?: string[];
  rejected?: Record<string, string>;
} {
  const obj = asRecord(raw, 'family-groups/protocol-invite');
  return {
    group: parseFamilyGroupDoc(obj.group, 'family-groups/protocol-invite.group'),
    sent: optionalStringArray(obj.sent, 'family-groups/protocol-invite.sent'),
    rejected: optionalStringRecord(obj.rejected, 'family-groups/protocol-invite.rejected'),
  };
}

export function parseConfirmInviteResponse(raw: unknown): {
  group: FamilyGroupDoc;
  joined?: boolean;
  acceptedViaProtocol?: boolean;
  usedAutoProxy?: boolean;
  regionChangeTriggered?: boolean;
  taskId?: string;
  sessionId?: string;
} {
  const obj = asRecord(raw, 'family-groups/confirm-invite');
  return {
    group: parseFamilyGroupDoc(obj.group, 'family-groups/confirm-invite.group'),
    joined: optionalBoolean(obj.joined, 'family-groups/confirm-invite.joined'),
    acceptedViaProtocol: optionalBoolean(obj.acceptedViaProtocol, 'family-groups/confirm-invite.acceptedViaProtocol'),
    usedAutoProxy: optionalBoolean(obj.usedAutoProxy, 'family-groups/confirm-invite.usedAutoProxy'),
    regionChangeTriggered: optionalBoolean(obj.regionChangeTriggered, 'family-groups/confirm-invite.regionChangeTriggered'),
    taskId: optionalString(obj.taskId, 'family-groups/confirm-invite.taskId'),
    sessionId: optionalString(obj.sessionId, 'family-groups/confirm-invite.sessionId'),
  };
}

export function parseCheckAntigravityResponse(raw: unknown): {
  group: FamilyGroupDoc;
  antigravityStatus?: string;
  banned?: boolean;
} {
  const obj = asRecord(raw, 'family-groups/check-antigravity');
  return {
    group: parseFamilyGroupDoc(obj.group, 'family-groups/check-antigravity.group'),
    antigravityStatus: optionalString(obj.antigravityStatus, 'family-groups/check-antigravity.antigravityStatus'),
    banned: optionalBoolean(obj.banned, 'family-groups/check-antigravity.banned'),
  };
}

export function parseDissolveFamilyResponse(raw: unknown): {
  group: FamilyGroupDoc;
  taskId?: string;
  sessionId?: string;
} {
  const obj = asRecord(raw, 'family-groups/dissolve');
  return {
    group: parseFamilyGroupDoc(obj.group, 'family-groups/dissolve.group'),
    taskId: optionalString(obj.taskId, 'family-groups/dissolve.taskId'),
    sessionId: optionalString(obj.sessionId, 'family-groups/dissolve.sessionId'),
  };
}

export function parseQueueTaskResponse(raw: unknown, label = 'queue-task'): {
  taskId: string;
  sessionId?: string;
} {
  const obj = asRecord(raw, label);
  return {
    taskId: requireNonEmptyString(obj.taskId, `${label}.taskId`),
    sessionId: optionalString(obj.sessionId, `${label}.sessionId`),
  };
}

export function parseWorkspaceTeamMemberDoc(raw: unknown, label = 'teamMember'): WorkspaceTeamMemberDoc {
  const obj = asRecord(raw, label);
  return {
    uid: requireNonEmptyString(obj.uid, `${label}.uid`),
    email: nullableString(obj.email, `${label}.email`),
    firstName: optionalString(obj.firstName, `${label}.firstName`),
    lastName: optionalString(obj.lastName, `${label}.lastName`),
    status: optionalString(obj.status, `${label}.status`),
    lastSignIn: optionalString(obj.lastSignIn, `${label}.lastSignIn`),
    isAdmin: optionalBoolean(obj.isAdmin, `${label}.isAdmin`),
    accountId: optionalString(obj.accountId, `${label}.accountId`),
    poolStatus: optionalString(obj.poolStatus, `${label}.poolStatus`),
    antigravityStatus: optionalString(obj.antigravityStatus, `${label}.antigravityStatus`),
    hasRefreshToken: optionalBoolean(obj.hasRefreshToken, `${label}.hasRefreshToken`),
    updatedAt: numberOrDefault(obj.updatedAt, 0, `${label}.updatedAt`),
  };
}

export function parseWorkspaceTeamDoc(raw: unknown, label = 'team'): WorkspaceTeamDoc {
  const obj = asRecord(raw, label);
  const id = requireNonEmptyString(obj.id, `${label}.id`);
  const membersRaw = requireArray(obj.members, `${label}.members`);
  const members = membersRaw.map((m, idx) => parseWorkspaceTeamMemberDoc(m, `${label}.members[${idx}]`));
  assertUniqueIds(members.map((m) => m.uid), `${label}.members`);
  return {
    id,
    name: nullableString(obj.name, `${label}.name`),
    adminEmail: nullableString(obj.adminEmail, `${label}.adminEmail`),
    domain: optionalString(obj.domain, `${label}.domain`),
    customerId: optionalString(obj.customerId, `${label}.customerId`),
    orgUnitId: optionalString(obj.orgUnitId, `${label}.orgUnitId`),
    planName: optionalString(obj.planName, `${label}.planName`),
    planSku: optionalString(obj.planSku, `${label}.planSku`),
    usedSeats: numberOrDefault(obj.usedSeats, 0, `${label}.usedSeats`),
    maxSeats: numberOrDefault(obj.maxSeats, 0, `${label}.maxSeats`),
    proxyMode: optionalString(obj.proxyMode, `${label}.proxyMode`),
    proxyLine: optionalString(obj.proxyLine, `${label}.proxyLine`),
    adminCookieExpired: optionalBoolean(obj.adminCookieExpired, `${label}.adminCookieExpired`),
    members,
    lastRefreshedAt: optionalNumber(obj.lastRefreshedAt, `${label}.lastRefreshedAt`),
    createdAt: numberOrDefault(obj.createdAt, 0, `${label}.createdAt`),
    updatedAt: numberOrDefault(obj.updatedAt, 0, `${label}.updatedAt`),
  };
}

export function parseTeamsListResponse(raw: unknown): { teams: WorkspaceTeamDoc[] } {
  const obj = asRecord(raw, 'teams/list');
  const teamsRaw = requireArray(obj.teams, 'teams/list.teams');
  const teams = teamsRaw.map((t, idx) => parseWorkspaceTeamDoc(t, `teams[${idx}]`));
  assertUniqueIds(teams.map((t) => t.id), 'teams/list.teams');
  return { teams };
}

export function parseTeamResponse(raw: unknown, label = 'team'): {
  team: WorkspaceTeamDoc;
  refreshed?: boolean;
  warning?: string;
} {
  const obj = asRecord(raw, label);
  return {
    team: parseWorkspaceTeamDoc(obj.team, `${label}.team`),
    refreshed: optionalBoolean(obj.refreshed, `${label}.refreshed`),
    warning: optionalString(obj.warning, `${label}.warning`),
  };
}

export function parseTeamCreateUsersResponse(raw: unknown): {
  team: WorkspaceTeamDoc;
  created: CreatedTeamUserItem[];
  errors?: string[];
} {
  const obj = asRecord(raw, 'teams/create-users');
  const team = parseWorkspaceTeamDoc(obj.team, 'teams/create-users.team');
  const createdRaw = requireArray(obj.created, 'teams/create-users.created');
  const created = createdRaw.map((item, idx) => {
    const rec = asRecord(item, `teams/create-users.created[${idx}]`);
    return {
      uid: optionalString(rec.uid, `created[${idx}].uid`),
      email: nullableString(rec.email, `created[${idx}].email`),
      firstName: optionalString(rec.firstName, `created[${idx}].firstName`),
      lastName: optionalString(rec.lastName, `created[${idx}].lastName`),
      poolSynced: optionalBoolean(rec.poolSynced, `created[${idx}].poolSynced`),
      poolSyncError: optionalString(rec.poolSyncError, `created[${idx}].poolSyncError`),
    };
  });
  const errors = optionalStringArray(obj.errors, 'teams/create-users.errors');
  return { team, created, errors };
}

export function parseTeamDeleteUsersResponse(raw: unknown): {
  team: WorkspaceTeamDoc;
  deleted: string[];
  seatReleased: boolean;
} {
  const obj = asRecord(raw, 'teams/delete-users');
  return {
    team: parseWorkspaceTeamDoc(obj.team, 'teams/delete-users.team'),
    deleted: stringArray(obj.deleted, 'teams/delete-users.deleted'),
    seatReleased: requireBoolean(obj.seatReleased, 'teams/delete-users.seatReleased'),
  };
}

export function parseTeamQueueLoginResponse(raw: unknown): {
  taskId: string;
  sessionId?: string;
  emails: string[];
} {
  const obj = asRecord(raw, 'teams/queue-login');
  return {
    taskId: requireNonEmptyString(obj.taskId, 'teams/queue-login.taskId'),
    sessionId: optionalString(obj.sessionId, 'teams/queue-login.sessionId'),
    emails: stringArray(obj.emails, 'teams/queue-login.emails'),
  };
}

export function parseResinSubscriptionsResponse(raw: unknown): {
  subscriptions: Array<{ id: string; name: string }>;
} {
  const obj = asRecord(raw, 'teams/resin-subscriptions');
  if (obj.subscriptions === undefined || obj.subscriptions === null) {
    return { subscriptions: [] };
  }
  const arr = requireArray(obj.subscriptions, 'teams/resin-subscriptions.subscriptions');
  const subscriptions: Array<{ id: string; name: string }> = [];
  for (let idx = 0; idx < arr.length; idx++) {
    const rec = asRecord(arr[idx], `subscriptions[${idx}]`);
    const id = nullableString(rec.id, `subscriptions[${idx}].id`).trim();
    const name = nullableString(rec.name, `subscriptions[${idx}].name`).trim();
    if (id) {
      subscriptions.push({ id, name: name || id });
    }
  }
  return { subscriptions };
}

export function parseIntakeState(raw: unknown, label = 'state'): IntakeState {
  if (raw === undefined || raw === null) {
    return {};
  }
  const obj = asRecord(raw, label);
  return {
    running: optionalBoolean(obj.running, `${label}.running`),
    autoPollEnabled: optionalBoolean(obj.autoPollEnabled, `${label}.autoPollEnabled`),
    lastRunAt: optionalNumber(obj.lastRunAt, `${label}.lastRunAt`),
    lastTickAt: optionalNumber(obj.lastTickAt, `${label}.lastTickAt`),
    lastSummary: optionalString(obj.lastSummary, `${label}.lastSummary`),
    lastError: optionalString(obj.lastError, `${label}.lastError`),
  };
}

function parseIntakePushRecord(raw: unknown, label: string): IntakePushRecord {
  const obj = asRecord(raw, label);
  return {
    email: nullableString(obj.email, `${label}.email`),
    status: optionalString(obj.status, `${label}.status`),
    requestId: optionalString(obj.requestId, `${label}.requestId`),
    jobId: optionalString(obj.jobId, `${label}.jobId`),
    pushId: optionalString(obj.pushId, `${label}.pushId`),
    proxyId: optionalString(obj.proxyId, `${label}.proxyId`),
    lastError: optionalString(obj.lastError, `${label}.lastError`),
    updatedAt: optionalNumber(obj.updatedAt, `${label}.updatedAt`),
    assigned: optionalBoolean(obj.assigned, `${label}.assigned`),
  };
}

export function parseIntakeSiteAccount(raw: unknown, label = 'site'): IntakeSiteAccount {
  const obj = asRecord(raw, label);
  const id = requireNonEmptyString(obj.id, `${label}.id`);
  let pushCounts: IntakeSiteAccount['pushCounts'];
  if (obj.pushCounts !== undefined && obj.pushCounts !== null) {
    const pc = asRecord(obj.pushCounts, `${label}.pushCounts`);
    pushCounts = {
      pending: optionalNumber(pc.pending, `${label}.pushCounts.pending`),
      queued: optionalNumber(pc.queued, `${label}.pushCounts.queued`),
      pushed: optionalNumber(pc.pushed, `${label}.pushCounts.pushed`),
      failed: optionalNumber(pc.failed, `${label}.pushCounts.failed`),
    };
  }
  let pendingPushes: IntakeSiteAccount['pendingPushes'];
  if (obj.pendingPushes !== undefined && obj.pendingPushes !== null) {
    const pp = requireArray(obj.pendingPushes, `${label}.pendingPushes`);
    pendingPushes = pp.map((item, idx) => {
      const rec = asRecord(item, `${label}.pendingPushes[${idx}]`);
      return {
        email: nullableString(rec.email, `${label}.pendingPushes[${idx}].email`),
        requestId: optionalString(rec.requestId, `${label}.pendingPushes[${idx}].requestId`),
        jobId: optionalString(rec.jobId, `${label}.pendingPushes[${idx}].jobId`),
        lastError: optionalString(rec.lastError, `${label}.pendingPushes[${idx}].lastError`),
        updatedAt: optionalNumber(rec.updatedAt, `${label}.pendingPushes[${idx}].updatedAt`),
      };
    });
  }
  let pushes: IntakePushRecord[] | undefined;
  if (obj.pushes !== undefined && obj.pushes !== null) {
    const pr = requireArray(obj.pushes, `${label}.pushes`);
    pushes = pr.map((item, idx) => parseIntakePushRecord(item, `${label}.pushes[${idx}]`));
  }
  return {
    id,
    name: nullableString(obj.name, `${label}.name`),
    username: nullableString(obj.username, `${label}.username`),
    enabled: requireBoolean(obj.enabled, `${label}.enabled`),
    hasSession: optionalBoolean(obj.hasSession, `${label}.hasSession`),
    status: optionalString(obj.status, `${label}.status`),
    lastError: optionalString(obj.lastError, `${label}.lastError`),
    lastCheckAt: optionalNumber(obj.lastCheckAt, `${label}.lastCheckAt`),
    lastGap: optionalNumber(obj.lastGap, `${label}.lastGap`),
    lastInflightUsed: optionalNumber(obj.lastInflightUsed, `${label}.lastInflightUsed`),
    lastInflightLimit: optionalNumber(obj.lastInflightLimit, `${label}.lastInflightLimit`),
    lastSummary: optionalString(obj.lastSummary, `${label}.lastSummary`),
    boundTotal: optionalNumber(obj.boundTotal, `${label}.boundTotal`),
    pushedTotal: optionalNumber(obj.pushedTotal, `${label}.pushedTotal`),
    unpushedTotal: optionalNumber(obj.unpushedTotal, `${label}.unpushedTotal`),
    pushCounts,
    pendingPushes,
    pushes,
  };
}

export function parseIntakeProxy(
  raw: unknown,
  label = 'proxy',
  options: { requireEndpoint?: boolean } = {},
): IntakeProxy {
  const obj = asRecord(raw, label);
  const id = requireNonEmptyString(obj.id, `${label}.id`);
  const protocolRaw = nullableString(obj.protocol, `${label}.protocol`).toLowerCase();
  if (protocolRaw !== 'socks5' && protocolRaw !== 'http') {
    throw new Error(`响应格式无效：${label}.protocol 应为 socks5 或 http`);
  }
  const host = nullableString(obj.host, `${label}.host`);
  const port = numberOrDefault(obj.port, 0, `${label}.port`);
  const endpointRaw = options.requireEndpoint
    ? requireNonEmptyString(obj.endpoint, `${label}.endpoint`)
    : optionalString(obj.endpoint, `${label}.endpoint`);
  const endpoint = endpointRaw || (host && port ? `${host}:${port}` : host);
  const statusRaw = optionalString(obj.status, `${label}.status`);
  let status: 'available' | 'occupied' | undefined;
  if (statusRaw !== undefined) {
    const lower = statusRaw.toLowerCase();
    if (lower !== 'available' && lower !== 'occupied' && lower !== '') {
      throw new Error(`响应格式无效：${label}.status 应为 available 或 occupied`);
    }
    status = lower === 'occupied' ? 'occupied' : lower === 'available' ? 'available' : undefined;
  }
  return {
    id,
    name: optionalString(obj.name, `${label}.name`),
    protocol: protocolRaw,
    host,
    port,
    endpoint,
    username: optionalString(obj.username, `${label}.username`),
    hasPassword: optionalBoolean(obj.hasPassword, `${label}.hasPassword`),
    enabled: requireBoolean(obj.enabled, `${label}.enabled`),
    status,
    statusReason: optionalString(obj.statusReason, `${label}.statusReason`),
    boundEmails: optionalStringArray(obj.boundEmails, `${label}.boundEmails`),
    createdAt: optionalNumber(obj.createdAt, `${label}.createdAt`),
    updatedAt: optionalNumber(obj.updatedAt, `${label}.updatedAt`),
  };
}

export function parseIntakeSitesListResponse(raw: unknown): {
  items: IntakeSiteAccount[];
  state: IntakeState;
} {
  const obj = asRecord(raw, 'account-intake/sites/list');
  const itemsRaw = requireArray(obj.items, 'account-intake/sites/list.items');
  const items = itemsRaw.map((item, idx) => parseIntakeSiteAccount(item, `sites[${idx}]`));
  assertUniqueIds(items.map((item) => item.id), 'account-intake/sites/list.items');
  return {
    items,
    state: parseIntakeState(obj.state, 'account-intake/sites/list.state'),
  };
}

export function parseIntakeProxiesListResponse(raw: unknown): { items: IntakeProxy[] } {
  const obj = asRecord(raw, 'account-intake/proxies/list');
  const itemsRaw = requireArray(obj.items, 'account-intake/proxies/list.items');
  const items = itemsRaw.map((item, idx) => parseIntakeProxy(item, `proxies[${idx}]`, { requireEndpoint: true }));
  assertUniqueIds(items.map((item) => item.id), 'account-intake/proxies/list.items');
  return { items };
}

export function parseIntakeAssignmentsListResponse(raw: unknown): {
  items: AutoPayAssignment[];
  sites: IntakeSiteAccount[];
  proxies: IntakeProxy[];
} {
  const obj = asRecord(raw, 'account-intake/assignments/list');
  const itemsRaw = requireArray(obj.items, 'account-intake/assignments/list.items');
  const items = itemsRaw.map((item, idx) => {
    const rec = asRecord(item, `assignments[${idx}]`);
    return {
      groupId: requireNonEmptyString(rec.groupId, `assignments[${idx}].groupId`),
      groupName: optionalString(rec.groupName, `assignments[${idx}].groupName`),
      groupKey: optionalString(rec.groupKey, `assignments[${idx}].groupKey`),
      email: nullableString(rec.email, `assignments[${idx}].email`),
      siteAccountId: nullableString(rec.siteAccountId, `assignments[${idx}].siteAccountId`),
      proxyId: optionalString(rec.proxyId, `assignments[${idx}].proxyId`),
      enabled: requireBoolean(rec.enabled, `assignments[${idx}].enabled`),
      updatedAt: numberOrDefault(rec.updatedAt, 0, `assignments[${idx}].updatedAt`),
      pushStatus: optionalString(rec.pushStatus, `assignments[${idx}].pushStatus`),
      jobId: optionalString(rec.jobId, `assignments[${idx}].jobId`),
      pushId: optionalString(rec.pushId, `assignments[${idx}].pushId`),
      lastError: optionalString(rec.lastError, `assignments[${idx}].lastError`),
      pushUpdatedAt: optionalNumber(rec.pushUpdatedAt, `assignments[${idx}].pushUpdatedAt`),
    };
  });
  const sites =
    obj.sites !== undefined && obj.sites !== null
      ? requireArray(obj.sites, 'account-intake/assignments/list.sites').map((item, idx) =>
          parseIntakeSiteAccount(item, `sites[${idx}]`),
        )
      : [];
  assertUniqueIds(sites.map((s) => s.id), 'account-intake/assignments/list.sites');

  const proxies =
    obj.proxies !== undefined && obj.proxies !== null
      ? requireArray(obj.proxies, 'account-intake/assignments/list.proxies').map((item, idx) =>
          parseIntakeProxy(item, `proxies[${idx}]`, { requireEndpoint: false }),
        )
      : [];
  assertUniqueIds(proxies.map((p) => p.id), 'account-intake/assignments/list.proxies');

  return { items, sites, proxies };
}

export function parseIntakeSiteSaveResponse(raw: unknown): {
  item: IntakeSiteAccount;
  loginError?: string;
} {
  const obj = asRecord(raw, 'account-intake/sites/save');
  return {
    item: parseIntakeSiteAccount(obj.item, 'account-intake/sites/save.item'),
    loginError: optionalString(obj.loginError, 'account-intake/sites/save.loginError'),
  };
}

export function parseIntakeSiteCheckResponse(raw: unknown): {
  item?: IntakeSiteAccount;
  message?: string;
} {
  const obj = asRecord(raw, 'account-intake/sites/check');
  return {
    item:
      obj.item !== undefined && obj.item !== null
        ? parseIntakeSiteAccount(obj.item, 'account-intake/sites/check.item')
        : undefined,
    message: optionalString(obj.message, 'account-intake/sites/check.message'),
  };
}

export function parseIntakeStateResponse(raw: unknown, label = 'intake-state'): { state: IntakeState } {
  const obj = asRecord(raw, label);
  return { state: parseIntakeState(obj.state, `${label}.state`) };
}

export function parseIntakeProxyBatchSaveResponse(raw: unknown): {
  created: number;
  updated: number;
} {
  const obj = asRecord(raw, 'account-intake/proxies/save');
  return {
    created: numberOrDefault(obj.created, 0, 'account-intake/proxies/save.created'),
    updated: numberOrDefault(obj.updated, 0, 'account-intake/proxies/save.updated'),
  };
}

export function parseIntakeProxySingleSaveResponse(raw: unknown): { item: IntakeProxy } {
  const obj = asRecord(raw, 'account-intake/proxies/save');
  return { item: parseIntakeProxy(obj.item, 'account-intake/proxies/save.item', { requireEndpoint: true }) };
}

export function parseOperationLogDoc(raw: unknown, label = 'operationLog'): OperationLogDoc {
  const obj = asRecord(raw, label);
  return {
    id: requireNonEmptyString(obj.id, `${label}.id`),
    action: nullableString(obj.action, `${label}.action`),
    target: nullableString(obj.target, `${label}.target`),
    summary: nullableString(obj.summary, `${label}.summary`),
    status: nullableString(obj.status, `${label}.status`),
    taskId: optionalString(obj.taskId, `${label}.taskId`),
    sessionId: optionalString(obj.sessionId, `${label}.sessionId`),
    createdAt: numberOrDefault(obj.createdAt, 0, `${label}.createdAt`),
  };
}

export function parseOperationLogsListResponse(raw: unknown): OperationLogListResponse {
  const obj = asRecord(raw, 'operation-logs/list');
  const itemsRaw = requireArray(obj.items, 'operation-logs/list.items');
  const items = itemsRaw.map((item, idx) => parseOperationLogDoc(item, `items[${idx}]`));
  assertUniqueIds(items.map((item) => item.id), 'operation-logs/list.items');
  return {
    items,
    total: requireNumber(obj.total, 'operation-logs/list.total'),
    page: requireNumber(obj.page, 'operation-logs/list.page'),
    pageSize: requireNumber(obj.pageSize, 'operation-logs/list.pageSize'),
    totalPages: requireNumber(obj.totalPages, 'operation-logs/list.totalPages'),
    actions: optionalStringArray(obj.actions, 'operation-logs/list.actions'),
  };
}
