export const POOL = {
  OUTLOOK: 'outlook',
  OUTLOOK_ALIAS: 'outlook_alias',
  QQ: 'qq',
  QQ_ALIAS: 'qq_alias',
  GOOGLE: 'google',
  CLOUDFLARE: 'cloudflare',
  ICLOUD: 'icloud',
  UMGC: 'umgc',
} as const;
export type AccountPoolName = (typeof POOL)[keyof typeof POOL];

export const ACCOUNT_STATUS = {
  NORMAL: 'normal',
  DISABLED: 'disabled',
  INVALID: 'invalid',
} as const;
export type AccountStatus = (typeof ACCOUNT_STATUS)[keyof typeof ACCOUNT_STATUS];

export interface AccountRef {
  pool: string;
  id: string;
}

export type PluginDataMap = Record<string, Record<string, string>>;

export interface AccountRecord {
  ownerScope?: string;
  id: string;
  pool: string;
  email: string;
  password?: string;
  provider?: string;
  status: string;
  groupIds?: number[];
  pluginData?: PluginDataMap;
  createdAt?: number;
  updatedAt?: number;
  [key: string]: unknown;
}

export interface AccountGroup {
  id: number;
  name: string;
  description?: string;
  color?: string;
  sortOrder?: number;
  memberCount?: number;
  createdAt?: number;
  updatedAt?: number;
}

export interface AccountPoolBinding {
  pool: string;
  accountDomain?: string;
  total?: number;
  account: AccountRecord;
}

export function accountRefOf(account: { pool?: string; id?: string }): AccountRef {
  return {
    pool: String(account.pool ?? '').trim().toLowerCase(),
    id: String(account.id ?? '').trim(),
  };
}

export function isAccountNormal(account: { status?: string } | null | undefined): boolean {
  return String(account?.status ?? '').trim().toLowerCase() === ACCOUNT_STATUS.NORMAL;
}

// --- PluginData helpers ---

export function getPluginDataMap(
  account: { pluginData?: PluginDataMap } | null | undefined,
  pluginId: string,
): Record<string, string> {
  const bucket = account?.pluginData?.[pluginId];
  return bucket && typeof bucket === 'object' ? { ...bucket } : {};
}

export function getPluginDataValue(
  account: { pluginData?: PluginDataMap } | null | undefined,
  pluginId: string,
  key: string,
  fallback = '',
): string {
  const val = account?.pluginData?.[pluginId]?.[key];
  if (typeof val !== 'string') {
    return fallback;
  }
  const trimmed = val.trim();
  return trimmed === '' && fallback !== '' ? fallback : trimmed;
}

export function hasPluginDataValue(
  account: { pluginData?: PluginDataMap } | null | undefined,
  pluginId: string,
  key: string,
): boolean {
  return getPluginDataValue(account, pluginId, key) !== '';
}

export function updatePluginData(
  account: AccountRef,
  pluginId: string,
  values: Record<string, string>,
): void {
  am.accountPool.setPluginData({ account, pluginId, values });
}

// --- AccountPool capability wrappers ---

export function resolveAccountPool(request: Record<string, unknown>): AccountPoolBinding {
  return am.accountPool.resolvePool({ request }) as AccountPoolBinding;
}

export function listAccounts(request: Record<string, unknown>): AccountRecord[] {
  return (am.accountPool.listAccounts({ request }) as AccountRecord[]) ?? [];
}

export function listOutlookAccounts(): AccountRecord[] {
  return (am.accountPool.listOutlookAccounts({}) as AccountRecord[]) ?? [];
}

export function listAccountGroups(pool: string): AccountGroup[] {
  return (am.accountPool.listGroups({ pool }) as AccountGroup[]) ?? [];
}

export function claimAccount(request: {
  taskType: string;
  taskId: string;
  leaseScope?: string;
  accountRef: AccountRef;
}): void {
  am.accountPool.claimAccount({ request });
}

export function releaseTaskAccounts(taskId: string): void {
  am.accountPool.releaseTaskAccounts({ taskId });
}

export function setAccountStatus(account: AccountRef, status: AccountStatus | string): void {
  am.accountPool.setStatus({ account, status });
}

export function setAccountPluginData(
  account: AccountRef,
  pluginId: string,
  values: Record<string, string>,
  options?: { preserveProxyBinding?: boolean },
): void {
  am.accountPool.setPluginData(
    options?.preserveProxyBinding === undefined
      ? { account, pluginId, values }
      : { account, pluginId, values, preserveProxyBinding: options.preserveProxyBinding },
  );
}

export function touchAccount(account: AccountRef): void {
  am.accountPool.touchAccount({ account });
}

export function findGoogleByEmail(
  email: string,
): { account: AccountRecord; found: boolean } {
  return am.accountPool.findGoogleByEmail({ email }) as {
    account: AccountRecord;
    found: boolean;
  };
}

export function upsertGoogleAccount(input: Record<string, unknown>): AccountRecord {
  return am.accountPool.upsertGoogle({ input }) as AccountRecord;
}

export function saveUMGCAccount(input: Record<string, unknown>): AccountRecord {
  return am.accountPool.saveUMGC({ input }) as AccountRecord;
}

export function findUMGCAccount(
  id: string,
): { account: AccountRecord; found: boolean } {
  return am.accountPool.findUMGC({ id }) as {
    account: AccountRecord;
    found: boolean;
  };
}

export function listOAuthClients(provider = ''): Array<Record<string, unknown>> {
  return (am.accountPool.listOAuthClients({ provider }) as Array<Record<string, unknown>>) ?? [];
}

export function findOAuthClient(
  id: string,
): { client: Record<string, unknown>; found: boolean } {
  return am.accountPool.findOAuthClient({ id }) as {
    client: Record<string, unknown>;
    found: boolean;
  };
}

export function listICloudReceivers(): Array<Record<string, unknown>> {
  return (am.accountPool.listICloudReceivers({}) as Array<Record<string, unknown>>) ?? [];
}

export function createOutlookAlias(input: Record<string, unknown>): AccountRecord {
  return am.accountPool.createOutlookAlias({ input }) as AccountRecord;
}

export function updateOutlookRecovery(accountId: string, recoveryEmail: string): void {
  am.accountPool.updateOutlookRecovery({ accountId, recoveryEmail });
}

export function updateOutlookToken(ref: AccountRef, refreshToken: string): { updated: boolean } {
  return am.accountPool.updateOutlookToken({ ref, refreshToken });
}

export function recordProfileLaunch(
  account: AccountRef,
  entry: Record<string, unknown>,
): Record<string, unknown> {
  return am.accountPool.recordProfileLaunch({ account, entry }) as Record<string, unknown>;
}

export function accountPoolListCloudflareDomains(params: Record<string, unknown> = {}): { domains: string[] } {
  return am.accountPool.listCloudflareDomains(params) as { domains: string[] };
}

export function accountPoolDeleteOutlookWithAliases(accountId: string): { deleted: boolean; deletedAliases: number } {
  return am.accountPool.deleteOutlookWithAliases({ accountId });
}

export function accountPoolIncrementOAuthClientAuthorizedCount(clientId: string): void {
  am.accountPool.incrementOAuthClientAuthorizedCount({ clientId });
}

export function accountPoolOutlookAliasParentCandidates(
  maxAliasCount: number,
  generatedBefore: number,
): { ids: string[] } {
  return am.accountPool.outlookAliasParentCandidates({ maxAliasCount, generatedBefore });
}

export function accountPoolOutlookAliasCount(accountId: string): { count: number } {
  return am.accountPool.outlookAliasCount({ accountId });
}

export function accountPoolMarkOutlookAliasRoundCompleted(
  accountId: string,
  generatedAt: number,
): void {
  am.accountPool.markOutlookAliasRoundCompleted({ accountId, generatedAt });
}

export function accountPoolOutlookRecoveryEmail(accountId: string): { recoveryEmail: string } {
  return am.accountPool.outlookRecoveryEmail({ accountId });
}

// --- WebSession persistence key & snapshot helpers ---

export function accountWebSessionKey(pool: string, accountId: string): string {
  const p = String(pool ?? '').trim().toLowerCase();
  const id = String(accountId ?? '').trim();
  if (!p || !id) {
    return '';
  }
  return `account/${p}/${id}/profile`;
}

export function taskWebSessionKey(namespace: string, taskIdentity: string): string {
  const ns = String(namespace ?? '').trim().toLowerCase();
  const id = String(taskIdentity ?? '').trim();
  if (!ns || !id) {
    return '';
  }
  return `${ns}/task/${id}/profile`;
}

export function snapshotHasCookies(snapshot: unknown): boolean {
  if (!snapshot || typeof snapshot !== 'object') {
    return false;
  }
  const cookies = (snapshot as { cookies?: unknown }).cookies;
  if (Array.isArray(cookies)) {
    return cookies.length > 0;
  }
  if (cookies && typeof cookies === 'object') {
    return Object.values(cookies as Record<string, unknown>).some(
      (list) => Array.isArray(list) && list.length > 0,
    );
  }
  return false;
}

export function snapshotHasSessionData(snapshot: unknown): boolean {
  if (!snapshot || typeof snapshot !== 'object') {
    return false;
  }
  const snap = snapshot as Record<string, unknown>;
  if (snapshotHasCookies(snap)) {
    return true;
  }
  if (Array.isArray(snap.passkeys) && snap.passkeys.length > 0) {
    return true;
  }
  for (const field of ['localStorage', 'sessionStorage']) {
    const store = snap[field];
    if (store && typeof store === 'object' && !Array.isArray(store)) {
      for (const entries of Object.values(store as Record<string, unknown>)) {
        if (entries && typeof entries === 'object' && Object.keys(entries as Record<string, unknown>).length > 0) {
          return true;
        }
      }
    }
  }
  return false;
}

export interface BuildAccountPoolRequestInput {
  taskType: string;
  taskId: string;
  leaseScope: string;
  accountConfig?: Record<string, unknown> | null;
  runIndex?: number;
  batchAccount?: Record<string, unknown> | null;
  manualAccountPools?: string[];
  filterMode?: string;
  includeUnavailableAccounts?: boolean;
  pluginDataFilters?: Array<Record<string, unknown>>;
}

/**
 * Construct a wire-accurate `accountPool` request payload.
 */
export function buildAccountPoolRequest(input: BuildAccountPoolRequestInput): Record<string, unknown> {
  const acc = (input.accountConfig ?? {}) as Record<string, unknown>;
  const rawPool = String(acc.source ?? '').trim().toLowerCase();
  const isManual = rawPool === 'manual';
  const rawSelectionMode = String(acc.accountSelectionMode ?? '').trim().toLowerCase();
  const selectionMode = rawSelectionMode === 'generate' ? 'generate' : 'auto';
  const statusFilters =
    !isManual && Array.isArray(acc.statusFilters)
      ? acc.statusFilters.map((v) => String(v ?? '').trim().toLowerCase()).filter(Boolean)
      : [];
  const groupFilters =
    !isManual && Array.isArray(acc.groupFilters)
      ? acc.groupFilters.map((v) => String(v ?? '').trim()).filter(Boolean)
      : [];

  const req: Record<string, unknown> = {
    taskType: String(input.taskType ?? '').trim(),
    taskId: String(input.taskId ?? '').trim(),
    leaseScope: String(input.leaseScope ?? '').trim(),
    pool: rawPool,
    accountDomain: String(acc.accountDomain ?? '').trim().toLowerCase(),
    generatedMailReceiverId: String(acc.mailReceiverId ?? '').trim(),
    accountSelectionMode: selectionMode,
    accountStatusFilters: statusFilters,
    accountGroupFilters: groupFilters,
    filterMode: String(input.filterMode ?? 'include').trim().toLowerCase() || 'include',
    includeUnavailableAccounts:
      input.includeUnavailableAccounts !== undefined
        ? Boolean(input.includeUnavailableAccounts)
        : isManual || statusFilters.length === 0,
  };

  if (isManual) {
    req.pool = 'manual';
    const batch = input.batchAccount;
    const batchPool = String(batch?.pool ?? '').trim().toLowerCase();
    const batchId = String(batch?.id ?? '').trim();
    const batchEmail = String(batch?.email ?? '').trim();
    if (batchPool && batchId) {
      req.manualAccountRef = { pool: batchPool, id: batchId };
    }
    if (batchEmail) {
      req.manualAccountEmail = batchEmail;
    } else if (!batchId) {
      const lines = Array.isArray(acc.manualAccounts)
        ? acc.manualAccounts.map((v) => String(v ?? '').trim()).filter(Boolean)
        : [];
      let idx = Number(input.runIndex ?? 1) - 1;
      if (!Number.isFinite(idx) || idx < 0) idx = 0;
      if (idx < lines.length) {
        req.manualAccountEmail = lines[idx];
      }
    }
    if (Array.isArray(input.manualAccountPools) && input.manualAccountPools.length > 0) {
      req.manualAccountPools = [...input.manualAccountPools];
    }
  }

  if (Array.isArray(input.pluginDataFilters) && input.pluginDataFilters.length > 0) {
    req.pluginDataFilters = input.pluginDataFilters;
  }

  return req;
}
