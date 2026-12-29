export class ModuleActionError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(message: string, status = 0, code = '', details?: unknown) {
    super(message);
    this.name = 'ModuleActionError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type FamilyMode = 'full' | 'manager' | 'member' | 'remove' | 'delete';

export type FamilyMemberDoc = {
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
};

export type FamilyRemovedMemberDoc = {
  id: string;
  email: string;
  kind?: string;
  reason?: string;
  removedAt: number;
};

export type FamilyCountryOption = {
  value: string;
  label: string;
  searchText?: string;
};

export type FamilyGroupDoc = {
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
};

export type OperationLogDoc = {
  id: string;
  action: string;
  target: string;
  summary: string;
  status: string;
  taskId?: string;
  sessionId?: string;
  createdAt: number;
};

export type OperationLogListResponse = {
  items: OperationLogDoc[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  actions?: string[];
};

export type WorkspaceTeamMemberDoc = {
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
};

export type WorkspaceTeamDoc = {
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
};

export const FAMILY_MODES: Array<{ value: FamilyMode; label: string }> = [
  { value: 'full', label: '完整家庭（建组+发邀+接邀）' },
  { value: 'manager', label: '仅母号（建组+发邀）' },
  { value: 'member', label: '仅子号（接邀）' },
  { value: 'remove', label: '踢出成员 / 撤回邀请' },
  { value: 'delete', label: '解散家庭组' },
];

export const FAILURE_MODE_OPTIONS = [
  { value: 'off', label: '停止并报告' },
  { value: 'delete_payments', label: '删除付款资料后重试' },
  { value: 'switch_play_country', label: '切换 Play 国家后重试' },
];

export type FamilyProxySourceMode = 'off' | 'resin' | 'manual';
export type FamilyRegionMismatchMode = 'off' | 'delete_payments' | 'switch_play_country';

export type FamilyProxySourceConfig = {
  mode: FamilyProxySourceMode;
  resinResidentialOnly: boolean;
  manualProxy: string;
};

export type FamilyJoinSettingsConfig = {
  autoProxy: FamilyProxySourceConfig;
  regionMismatchMode: FamilyRegionMismatchMode;
  regionChangeProxy: FamilyProxySourceConfig;
  precheckAntigravity: boolean;
};

export const FAMILY_PROXY_SOURCE_OPTIONS: Array<{ value: FamilyProxySourceMode; label: string }> = [
  { value: 'off', label: '关闭' },
  { value: 'resin', label: 'Resin（跟随家庭组国家）' },
  { value: 'manual', label: '手动填写' },
];

export const REGION_CHANGE_PROXY_SOURCE_OPTIONS: Array<{ value: FamilyProxySourceMode; label: string }> = [
  { value: 'off', label: '关闭（沿用子号/自动代理）' },
  { value: 'resin', label: 'Resin（跟随家庭组国家）' },
  { value: 'manual', label: '手动填写' },
];

export const REGION_MISMATCH_MODE_OPTIONS: Array<{ value: FamilyRegionMismatchMode; label: string }> = [
  { value: 'off', label: '关闭' },
  { value: 'delete_payments', label: '删除付款资料后重试' },
  { value: 'switch_play_country', label: '切换 Play 国家后重试' },
];

export const PROXY_MODE_OPTIONS = [
  { value: 'none', label: '关闭' },
  { value: 'resin', label: 'Resin 代理' },
  { value: 'manual', label: '手动代理' },
];

export type DefaultOutboundProxyInfo = {
  regionLabel?: string;
  regionCode?: string;
  available?: boolean;
  applyToAdminWhenProxyOff?: boolean;
};

export function redactProxyLineForDisplay(raw: string | undefined | null): string {
  const line = String(raw ?? '').trim();
  if (!line) return '';
  if (line.includes('://')) {
    try {
      const parsed = new URL(line);
      const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
      const host = parsed.hostname || '<host>';
      const port = parsed.port ? `:${parsed.port}` : '';
      const hasAuth = Boolean(parsed.username || parsed.password);
      return hasAuth ? `${scheme}://***@${host}${port}` : `${scheme}://${host}${port}`;
    } catch {
      const schemeEnd = line.indexOf('://');
      const scheme = line.slice(0, schemeEnd).toLowerCase();
      const rest = line.slice(schemeEnd + 3).split(/[?#]/, 1)[0];
      const atIdx = rest.lastIndexOf('@');
      if (atIdx >= 0) {
        return `${scheme}://***@${rest.slice(atIdx + 1)}`;
      }
      return `${scheme}://${rest}`;
    }
  }
  if (line.startsWith('[')) {
    const bracketColonIdx = line.indexOf(']:');
    if (bracketColonIdx < 0) return '<redacted>';
    const host = line.slice(0, bracketColonIdx + 1);
    const rest = line.slice(bracketColonIdx + 2).split(/[?#]/, 1)[0];
    const restParts = rest.split(':');
    const port = restParts[0].trim();
    return restParts.length > 1 ? `${host}:${port}:***` : `${host}:${port}`;
  }
  const colonParts = line.split(':');
  if (colonParts.length >= 3 && !colonParts[0].includes('@') && !colonParts[1].includes('@')) {
    return `${colonParts[0].trim()}:${colonParts[1].trim()}:***`;
  }
  const slashParts = line.split('/');
  if (slashParts.length >= 3 && !slashParts[0].includes('@') && !slashParts[1].includes('@')) {
    return `${slashParts[0].trim()}/${slashParts[1].trim()}/***`;
  }
  if (line.includes('@')) {
    const clean = line.split(/[?#]/, 1)[0];
    const atIdx = clean.lastIndexOf('@');
    return `***@${clean.slice(atIdx + 1)}`;
  }
  if (colonParts.length === 2) {
    return `${colonParts[0].trim()}:${colonParts[1].split(/[?#]/, 1)[0].trim()}`;
  }
  if (slashParts.length === 2) {
    return `${slashParts[0].trim()}/${slashParts[1].split(/[?#]/, 1)[0].trim()}`;
  }
  return '<redacted>';
}

export function formatDefaultProxyOffHint(
  isAdmin: boolean,
  defaultOutboundProxy?: DefaultOutboundProxyInfo,
): string {
  const region = (defaultOutboundProxy?.regionLabel || defaultOutboundProxy?.regionCode || '').trim();
  if (!isAdmin) {
    if (defaultOutboundProxy?.available) {
      return region ? `关闭时将使用系统默认出网代理（地区：${region}）` : '关闭时将使用系统默认出网代理';
    }
    return '系统未配置默认代理，请切换为手动代理并填写代理地址';
  }
  if (defaultOutboundProxy?.available && defaultOutboundProxy?.applyToAdminWhenProxyOff) {
    return region ? `关闭时将使用全局默认出网代理（地区：${region}）` : '关闭时将使用全局默认出网代理';
  }
  return '';
}

export function familyPlanLabel(plan?: string): string {
  switch ((plan || '').toLowerCase()) {
    case 'ultra':
      return 'AI Ultra';
    case 'pro':
      return 'AI Pro';
    case 'storage':
      return '普通存储';
    case 'none':
      return '无套餐';
    default:
      return '未知套餐';
  }
}

export function familyPlanBadgeClass(plan?: string): string {
  switch ((plan || '').toLowerCase()) {
    case 'ultra':
      return 'plugin-field-badge tone-purple';
    case 'pro':
      return 'plugin-field-badge tone-info';
    default:
      return 'status-badge';
  }
}

export function antigravityStatusLabel(status?: string): string {
  switch ((status || '').toLowerCase()) {
    case 'not_banned':
      return '未封禁';
    case 'normal':
      return '正常';
    case 'risk_controlled':
      return '风控';
    case 'unverified':
      return '未过验证';
    case 'first_verification_required':
      return '需一验';
    case 'second_verification_required':
      return '需二验';
    case 'cannot_downgrade_verification':
      return '无法降级验证';
    case 'original_phone_login_required':
      return '需原手机登录';
    case 'family_manager_banned':
      return '家庭管理员封禁';
    case 'banned':
      return '封禁';
    case 'unknown':
    default:
      return '未知';
  }
}

export function antigravityStatusBadgeClass(status?: string): string {
  switch ((status || '').toLowerCase()) {
    case 'not_banned':
      return 'plugin-field-badge tone-info';
    case 'normal':
      return 'plugin-field-badge tone-success';
    case 'banned':
      return 'plugin-field-badge tone-danger';
    case 'risk_controlled':
    case 'unverified':
    case 'first_verification_required':
    case 'second_verification_required':
    case 'cannot_downgrade_verification':
    case 'original_phone_login_required':
    case 'family_manager_banned':
      return 'plugin-field-badge tone-warning';
    case 'unknown':
    default:
      return 'status-badge';
  }
}

export function familyStatusLabel(status?: string): string {
  switch ((status || '').toLowerCase()) {
    case 'created':
      return '已创建';
    case 'member':
      return '家庭成员';
    case 'unjoined':
      return '未加入';
    case 'pending':
    default:
      return '未知';
  }
}

export function familyStatusBadgeClass(status?: string): string {
  switch ((status || '').toLowerCase()) {
    case 'created':
      return 'plugin-field-badge tone-success';
    case 'member':
      return 'plugin-field-badge tone-info';
    case 'unjoined':
      return 'plugin-field-badge tone-warning';
    case 'pending':
    default:
      return 'status-badge';
  }
}

export function memberStatusLabel(status?: string): string {
  switch ((status || '').toLowerCase()) {
    case 'manager':
      return '管理员';
    case 'joined':
      return '已入组';
    case 'invited':
      return '待进入';
    case 'staged':
    case 'planned':
      return '待邀请';
    case 'failed':
      return '失败';
    case 'removed':
      return '已移除';
    default:
      return status || '未知';
  }
}
