export const WORKBENCH_GROUP_NAME = '谷歌工作台';
export const COLLECTION_FAMILY_GROUPS = 'family_groups';
export const COLLECTION_WORKSPACE_TEAMS = 'workspace_teams';
export const COLLECTION_OPERATION_LOGS = 'operation_logs';
export const COLLECTION_WORKBENCH_SETTINGS = 'workbench_settings';
export const DOC_KEY_FAMILY_JOIN_SETTINGS = 'family_join_settings';

export const FAMILY_PROXY_SOURCE_OFF = 'off';
export const FAMILY_PROXY_SOURCE_RESIN = 'resin';
export const FAMILY_PROXY_SOURCE_MANUAL = 'manual';

export const TOTAL_FAMILY_SLOTS = 6;

export const COLLECTION_INTAKE_PROXIES = 'intake_proxies';
export const INTAKE_PROXY_PROTOCOL_SOCKS5 = 'socks5';
export const INTAKE_PROXY_PROTOCOL_HTTP = 'http';
export const INTAKE_PROXY_STATUS_AVAILABLE = 'available';
export const INTAKE_PROXY_STATUS_OCCUPIED = 'occupied';

export const COLLECTION_INTAKE_SITES = 'intake_site_accounts';
export const COLLECTION_INTAKE_ASSIGNMENTS = 'intake_assignments';
export const COLLECTION_INTAKE_PUSHES = 'intake_pushes';
export const COLLECTION_INTAKE_SETTINGS = 'intake_settings';
export const DOC_KEY_INTAKE_AUTO_POLL = 'auto_poll';
export const INTAKE_TARGET_CHANNEL_NAME = '量序·氢';
export const INTAKE_SITE_URL = 'https://agy.bykey.ai/';

export const INTAKE_SITE_STATUS_UNCHECKED = 'unchecked';
export const INTAKE_SITE_STATUS_READY = 'ready';
export const INTAKE_SITE_STATUS_COOKIE_EXPIRED = 'cookie_expired';
export const INTAKE_SITE_STATUS_ERROR = 'error';

export const INTAKE_PUSH_STATUS_PENDING = 'pending';
export const INTAKE_PUSH_STATUS_SKIPPED_NO_RT = 'skipped_no_rt';
export const INTAKE_PUSH_STATUS_QUEUED = 'queued';
export const INTAKE_PUSH_STATUS_PUSHED = 'pushed';
export const INTAKE_PUSH_STATUS_FAILED = 'failed';

export interface FamilyProxySourceConfig {
  mode: string;
  resinResidentialOnly: boolean;
  manualProxy: string;
}

export interface FamilyJoinSettingsConfig {
  autoProxy: FamilyProxySourceConfig;
  regionMismatchMode: string;
  regionChangeProxy: FamilyProxySourceConfig;
  precheckAntigravity: boolean;
}

export interface JobSubmitRequest {
  mode?: string;
  name?: string;
  accountsText?: string;
  checkRegion?: boolean;
  checkGcp?: boolean;
  checkFamily?: boolean;
  skipAccountVerification?: boolean;
  familyMode?: string;
  managerLine?: string;
  membersText?: string;
  familyMemberAccounts?: string[];
  familyJoinFailureMode?: string;
  familyPaymentCard?: string;
  proxyMode?: string;
  proxyLinesText?: string;
  proxyUseLimit?: number;
  resinCountry?: string;
  resinRegion?: string;
  resinCity?: string;
}

export interface JobIDsRequest {
  id?: string;
  ids?: string[];
  force?: boolean;
}

export interface FamilyMemberDoc {
  id: string;
  email: string;
  password?: string;
  recoveryEmail?: string;
  twoFactor?: string;
  kind: string;
  status: string;
  displayStatus?: 'failed';
  antigravityStatus?: string;
  isManager?: boolean;
  inviteLink?: string;
  proxyMode?: string;
  proxyLine?: string;
  lastTaskId?: string;
  lastSessionId?: string;
  activeTaskId?: string;
  activeTaskStatus?: string;
  lastError?: string;
  updatedAt: number;
}

export interface FamilyRemovedMemberDoc {
  id: string;
  email: string;
  kind?: string;
  reason?: string;
  removedAt: number;
}

export interface FamilyGroupDoc {
  id: string;
  name: string;
  managerEmail: string;
  managerPassword?: string;
  managerRecovery?: string;
  managerTwoFactor?: string;
  status: string;
  familyPlan: string;
  region?: string;
  regionLabel?: string;
  proxyRegion?: string;
  proxyRegionLabel?: string;
  playRegion?: string;
  playRegionLabel?: string;
  antigravityStatus?: string;
  planSku?: string;
  planStorage?: string;
  familyJoinedAt?: string;
  familyHistory?: string;
  googleOneShared?: boolean;
  usedSlots: number;
  remainingSlots: number;
  members: FamilyMemberDoc[];
  removedMembers?: FamilyRemovedMemberDoc[];
  cardLine?: string;
  proxyMode?: string;
  proxyLine?: string;
  lastTaskId?: string;
  lastSessionId?: string;
  lastRefreshedAt?: number;
  managerCookieExpired?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface FamilyCountryOption {
  value: string;
  label: string;
  searchText?: string;
}

export interface FamilyGroupSaveRequest {
  id?: string;
  name?: string;
  status?: string;
  region?: string | null;
  managerLine?: string;
  membersText?: string;
  memberProxyText?: string;
  cardLine?: string;
  proxyMode?: string;
  proxyLine?: string;
}

export interface FamilyStageMembersRequest {
  groupId?: string;
  membersText?: string;
  memberProxyText?: string;
}

export interface FamilyMemberUpdateRequest {
  groupId?: string;
  memberId?: string;
  email?: string;
  memberLine?: string;
  memberProxyText?: string;
  proxyMode?: string;
  proxyLine?: string;
  inviteLink?: string;
  status?: string;
}

export interface FamilyMemberStatusRequest {
  groupId?: string;
  memberId?: string;
  email?: string;
  status?: string;
}

export interface FamilyGroupStateRequest {
  groupId?: string;
  status?: string;
}

export interface FamilyActionRequest {
  groupId?: string;
  memberId?: string;
  memberEmail?: string;
  memberKind?: string;
  membersText?: string;
  memberEmails?: string[];
  memberProxyText?: string;
  includeStaged?: boolean;
  rapt?: string;
  proxyMode?: string;
  proxyLine?: string;
}

export interface FamilyConfirmInviteRequest {
  groupId?: string;
  email?: string;
  memberLine?: string;
  memberProxyText?: string;
  inviteLink?: string;
  proxyMode?: string;
  proxyLine?: string;
}

export interface FamilyQueueTaskRequest {
  groupId?: string;
  operation?: string;
  executionRange?: string;
  memberEmail?: string;
  memberEmails?: string[];
  membersText?: string;
  failureMode?: string;
  cardLine?: string;
  proxyMode?: string;
  proxyLine?: string;
  targetEmail?: string;
  targetInviteUrl?: string;
}

export interface OperationLogDoc {
  id: string;
  action: string;
  target: string;
  summary: string;
  status: string;
  taskId?: string;
  sessionId?: string;
  createdAt: number;
}

export interface OperationLogListRequest {
  search?: string;
  action?: string;
  page?: number;
  pageSize?: number;
}

export interface OperationLogListResponse {
  items: OperationLogDoc[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  actions: string[];
}

export interface WorkspaceTeamMemberDoc {
  uid: string;
  email: string;
  firstName?: string;
  lastName?: string;
  status?: string;
  lastSignIn?: string;
  isAdmin?: boolean;
  accountId?: string;
  poolStatus?: string;
  antigravityStatus?: string;
  hasRefreshToken?: boolean;
  updatedAt: number;
}

export interface WorkspaceTeamDoc {
  id: string;
  name: string;
  adminEmail: string;
  domain?: string;
  customerId?: string;
  orgUnitId?: string;
  planName?: string;
  planSku?: string;
  usedSeats: number;
  maxSeats: number;
  proxyMode?: string;
  proxyLine?: string;
  adminCookieExpired?: boolean;
  members: WorkspaceTeamMemberDoc[];
  lastRefreshedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceTeamSaveRequest {
  id?: string;
  name?: string;
  adminEmail?: string;
  proxyMode?: string;
  proxyLine?: string;
}

export interface WorkspaceTeamActionRequest {
  teamId?: string;
  proxyMode?: string;
  proxyLine?: string;
}

export interface WorkspaceTeamCreateUserItem {
  email?: string;
  firstName?: string;
  lastName?: string;
  password?: string;
}

export interface WorkspaceTeamCreateUsersRequest {
  teamId?: string;
  users?: WorkspaceTeamCreateUserItem[];
  prefix?: string;
  count?: number;
  password?: string;
  changePasswordAtNextLogin?: boolean;
  syncToPool?: boolean | null;
  proxyMode?: string;
  proxyLine?: string;
}

export interface WorkspaceTeamDeleteUsersRequest {
  teamId?: string;
  uids?: string[];
  emails?: string[];
  waitSeatRelease?: boolean | null;
  proxyMode?: string;
  proxyLine?: string;
}

export interface WorkspaceTeamQueueLoginRequest {
  teamId?: string;
  emails?: string[];
  antigravityAuth?: boolean | null;
  loginAllowSms?: boolean | null;
  proxyMode?: string;
  proxyLine?: string;
  resinCountryCode?: string;
  resinSubscriptionIds?: string[];
  smsProvider?: string;
  smsCountry?: string;
  smsMaxPrice?: string;
  smsReuseLimit?: number | null;
  concurrency?: number;
}

export interface IntakeProxyDoc {
  id: string;
  name?: string;
  protocol: string;
  host: string;
  port: number;
  username?: string;
  password?: string;
  enabled: boolean;
  status?: string;
  statusReason?: string;
  createdAt: number;
  updatedAt: number;
}

export interface IntakeProxySaveRequest {
  id?: string;
  name?: string;
  protocol?: string;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  line?: string;
  lines?: string;
  enabled?: boolean | null;
  status?: string | null;
  statusReason?: string | null;
}

export interface IntakeSiteAccountDoc {
  id: string;
  name: string;
  username: string;
  password: string;
  enabled: boolean;
  targetChannelName: string;
  taskSyncUid?: string;
  status: string;
  lastSummary?: string;
  lastError?: string;
  lastCheckAt?: number;
  lastGap?: number;
  lastInflightUsed?: number;
  lastInflightLimit?: number;
  lastCheckedUrl?: string;
  createdAt: number;
  updatedAt: number;
}

export interface IntakeAssignmentDoc {
  groupId: string;
  groupName?: string;
  email: string;
  siteAccountId: string;
  proxyId?: string;
  enabled: boolean;
  updatedAt: number;
}

export interface IntakeAutoPollDoc {
  enabled: boolean;
}

export interface IntakePushDoc {
  key: string;
  siteAccountId: string;
  email: string;
  status: string;
  authRetryable?: boolean;
  requestId?: string;
  jobId?: string;
  proxyId?: string;
  pushId?: string;
  lastError?: string;
  updatedAt: number;
}

export interface IntakeSiteSaveRequest {
  id?: string;
  name?: string;
  username?: string;
  password?: string;
  enabled?: boolean | null;
}

export interface IntakeAssignmentSaveRequest {
  groupId?: string;
  groupName?: string;
  email?: string;
  siteAccountId?: string;
  proxyId?: string;
  enabled?: boolean | null;
}

export interface IntakePushInput {
  email: string;
  rt: string;
  proxyId: string;
  proxyUrl: string;
  requestId?: string;
}
