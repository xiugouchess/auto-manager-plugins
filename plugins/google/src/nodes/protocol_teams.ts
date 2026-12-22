import {
  runtimeSleep,
  type ProtocolClientHandle,
} from '@am/compat';
import { errorMessage } from '../runtime.ts';
import {
  ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED,
  extractGoogleWizPageContext,
  googleProtocolBatchExecuteAt,
  isWizValidForWrite,
  protocolIsAuthRedirect,
  protocolNavigate,
  type GoogleWizPageContext,
} from './protocol_client.ts';

const GOOGLE_PROTOCOL_ADMIN_BASE_URL = 'https://admin.google.com';
const WORKSPACE_SEAT_RELEASE_POLL_INTERVAL_MS = 3_000;

export interface WorkspaceTeamUser {
  uid: string;
  email: string;
  firstName?: string;
  lastName?: string;
  orgUnitId?: string;
  status?: string;
  lastSignIn?: string;
  isAdmin?: boolean;
}

export interface WorkspaceTeamSnapshot {
  adminEmail: string;
  customerId: string;
  domain: string;
  orgUnitId: string;
  planName: string;
  planSku: string;
  usedSeats: number;
  maxSeats: number;
  users: WorkspaceTeamUser[];
  wiz?: GoogleWizPageContext;
}

export interface WorkspaceCreateUserInput {
  email: string;
  firstName: string;
  lastName: string;
  password: string;
  changePasswordAtNextLogin: boolean;
}

function googleAdminIsAuthRedirect(rawURL: string): boolean {
  if (protocolIsAuthRedirect(rawURL)) return true;
  try {
    const parsed = new URL(String(rawURL ?? '').trim());
    const host = parsed.hostname.trim().toLowerCase();
    const path = parsed.pathname.trim().toLowerCase();
    if (host === 'admin.google.com' && (path.startsWith('/servicelogin') || path.includes('/reauth'))) {
      return true;
    }
  } catch {
    // ignore invalid url
  }
  return false;
}

function extractGoogleAdminInitData(rawHTML: string): Record<string, string> {
  const result: Record<string, string> = {};
  const re = /AF_initDataCallback\(\{key:\s*'([^']+)'[\s\S]*?data:(\[[\s\S]*?\]),\s*sideChannel:/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rawHTML)) !== null) {
    const key = (m[1] ?? '').trim();
    const raw = (m[2] ?? '').trim();
    if (key && raw) result[key] = raw;
  }
  return result;
}

function jsonStringAt(arr: unknown[], idx: number): string {
  if (idx < 0 || idx >= arr.length || arr[idx] == null) return '';
  return typeof arr[idx] === 'string' ? (arr[idx] as string).trim() : '';
}

function jsonIntAt(arr: unknown[], idx: number): number {
  if (idx < 0 || idx >= arr.length || arr[idx] == null) return 0;
  const v = arr[idx];
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === 'string') {
    const n = Number.parseInt(v.trim(), 10);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function parseWorkspaceUsersDS11(
  raw: string | undefined,
  adminEmail: string,
): { users: WorkspaceTeamUser[]; orgUnitId: string } {
  if (!raw) return { users: [], orgUnitId: '' };
  let root: unknown;
  try {
    root = JSON.parse(raw);
  } catch {
    return { users: [], orgUnitId: '' };
  }
  if (!Array.isArray(root) || root.length === 0 || !Array.isArray(root[0])) {
    return { users: [], orgUnitId: '' };
  }
  const rows = root[0];
  const adminLower = String(adminEmail ?? '').trim().toLowerCase();
  const users: WorkspaceTeamUser[] = [];
  let orgUnitId = '';

  for (const item of rows) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const uid = jsonStringAt(item, 0);
    const identity = Array.isArray(item[1]) ? item[1] : [];
    const email = jsonStringAt(identity, 0).toLowerCase();
    if (!uid || !email) continue;
    const firstName = jsonStringAt(identity, 1);
    const lastName = jsonStringAt(identity, 2);
    let rowOrgUnit = '';
    if (item.length > 2 && Array.isArray(item[2])) {
      rowOrgUnit = jsonStringAt(item[2], 6);
    }
    const status = jsonStringAt(item, 6);
    const lastSignIn = jsonStringAt(item, 12);
    const isAdmin = adminLower !== '' && email === adminLower;
    if (rowOrgUnit && (!orgUnitId || isAdmin)) {
      orgUnitId = rowOrgUnit;
    }
    users.push({
      uid,
      email,
      firstName,
      lastName,
      orgUnitId: rowOrgUnit,
      status,
      lastSignIn,
      isAdmin,
    });
  }
  return { users, orgUnitId };
}

function parseWorkspaceBulkAddDS0(raw: string | undefined): string {
  if (!raw) return '';
  try {
    const root = JSON.parse(raw);
    if (Array.isArray(root) && root.length > 0) {
      return jsonStringAt(root, 0).toLowerCase();
    }
  } catch {
    // ignore
  }
  return '';
}

function parseWorkspaceBulkAddDS3(raw: string | undefined): {
  planName: string;
  planSku: string;
  usedSeats: number;
  maxSeats: number;
} {
  let planName = '';
  let planSku = '';
  let usedSeats = 0;
  let maxSeats = 0;
  if (!raw) return { planName, planSku, usedSeats, maxSeats };
  let root: unknown;
  try {
    root = JSON.parse(raw);
  } catch {
    return { planName, planSku, usedSeats, maxSeats };
  }
  if (!Array.isArray(root)) return { planName, planSku, usedSeats, maxSeats };
  if (root.length > 6 && Array.isArray(root[6])) {
    for (const item of root[6]) {
      if (!Array.isArray(item) || item.length < 3) continue;
      const sku = jsonStringAt(item, 0);
      const capSeats = jsonIntAt(item, 1);
      const assigned = jsonIntAt(item, 2);
      const name = jsonStringAt(item, 7);
      const upper = sku.toUpperCase();
      if (sku && (!planSku || upper.includes('GEN_AI') || upper.includes('GEMINI'))) {
        planSku = sku;
        planName = name;
        if (capSeats > 0) maxSeats = capSeats;
        if (assigned > 0) usedSeats = assigned;
      }
    }
  }
  if (root.length > 7 && Array.isArray(root[7]) && root[7].length >= 2) {
    const summaryUsed = jsonIntAt(root[7], 0);
    const summaryMax = jsonIntAt(root[7], 1);
    if (summaryUsed > 0) usedSeats = summaryUsed;
    if (summaryMax > 0) maxSeats = summaryMax;
  }
  return { planName, planSku, usedSeats, maxSeats };
}

function parseWorkspaceSubscriptionsDS1(raw: string | undefined): {
  planName: string;
  planSku: string;
  usedSeats: number;
} {
  let planName = '';
  let planSku = '';
  let usedSeats = 0;
  if (!raw) return { planName, planSku, usedSeats };
  let root: unknown;
  try {
    root = JSON.parse(raw);
  } catch {
    return { planName, planSku, usedSeats };
  }
  if (!Array.isArray(root) || root.length === 0 || !Array.isArray(root[0])) {
    return { planName, planSku, usedSeats };
  }
  for (const item of root[0]) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const meta = item[1];
    if (!Array.isArray(meta)) continue;
    const sku = jsonStringAt(meta, 8);
    if (!sku || sku.toUpperCase() === 'GOOGLE.GDR') continue;
    const name = Array.isArray(meta[0]) ? jsonStringAt(meta[0], 1) : '';
    const assigned = item.length > 5 && Array.isArray(item[5]) ? jsonIntAt(item[5], 3) : 0;
    planSku = sku;
    planName = name;
    usedSeats = assigned;
    const upper = sku.toUpperCase();
    if (upper.includes('GEN_AI') || upper.includes('GEMINI')) break;
  }
  return { planName, planSku, usedSeats };
}

export function inspectWorkspaceTeam(
  client: ProtocolClientHandle,
  adminEmail: string,
): WorkspaceTeamSnapshot {
  const base = GOOGLE_PROTOCOL_ADMIN_BASE_URL.replace(/\/+$/, '');
  let usersResp;
  try {
    usersResp = protocolNavigate(client, `${base}/ac/users?hl=en`);
  } catch (err) {
    throw new Error(`协议打开 Google Admin 用户页失败: ${errorMessage(err)}`);
  }
  if (googleAdminIsAuthRedirect(usersResp.finalUrl) || usersResp.status === 401 || usersResp.status === 403) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (usersResp.status < 200 || usersResp.status >= 300) {
    throw new Error(`协议打开 Google Admin 用户页返回异常 HTTP ${usersResp.status}`);
  }
  const usersHTML = usersResp.text();
  let wiz = extractGoogleWizPageContext(usersHTML);
  if (!isWizValidForWrite(wiz)) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (!wiz.eptZe.trim() || wiz.eptZe === '/_/AccountSettingsUi/') {
    wiz.eptZe = '/_/DasherAdminConsoleUi/';
  }
  const custMatch = /"cf2O6c"\s*:\s*"([^"]+)"/.exec(usersHTML);
  let customerId = custMatch ? custMatch[1].trim() : '';
  const usersDS = extractGoogleAdminInitData(usersHTML);
  const { users, orgUnitId } = parseWorkspaceUsersDS11(usersDS['ds:11'], adminEmail);

  const normalizedAdmin = String(adminEmail ?? '').trim().toLowerCase();
  const atIdx = normalizedAdmin.indexOf('@');
  const snap: WorkspaceTeamSnapshot = {
    adminEmail: normalizedAdmin,
    customerId,
    domain: atIdx >= 0 ? normalizedAdmin.slice(atIdx + 1).trim() : '',
    orgUnitId,
    planName: '',
    planSku: '',
    usedSeats: users.length,
    maxSeats: 0,
    users,
    wiz,
  };

  try {
    const bulkResp = protocolNavigate(client, `${base}/ac/user/bulkadd?hl=en`);
    if (bulkResp.status >= 200 && bulkResp.status < 300 && !googleAdminIsAuthRedirect(bulkResp.finalUrl)) {
      const bulkHTML = bulkResp.text();
      const bulkWiz = extractGoogleWizPageContext(bulkHTML);
      if (isWizValidForWrite(bulkWiz)) {
        if (!bulkWiz.eptZe.trim() || bulkWiz.eptZe === '/_/AccountSettingsUi/') {
          bulkWiz.eptZe = '/_/DasherAdminConsoleUi/';
        }
        snap.wiz = bulkWiz;
      }
      if (!snap.customerId) {
        const m = /"cf2O6c"\s*:\s*"([^"]+)"/.exec(bulkHTML);
        if (m) snap.customerId = m[1].trim();
      }
      const bulkDS = extractGoogleAdminInitData(bulkHTML);
      const domain = parseWorkspaceBulkAddDS0(bulkDS['ds:0']);
      if (domain) snap.domain = domain;
      const bulkMeta = parseWorkspaceBulkAddDS3(bulkDS['ds:3']);
      if (bulkMeta.planName) snap.planName = bulkMeta.planName;
      if (bulkMeta.planSku) snap.planSku = bulkMeta.planSku;
      if (bulkMeta.usedSeats > 0) snap.usedSeats = bulkMeta.usedSeats;
      if (bulkMeta.maxSeats > 0) snap.maxSeats = bulkMeta.maxSeats;
    }
  } catch {
    // ignore bulkadd failure
  }

  if (!snap.planSku) {
    try {
      const subResp = protocolNavigate(client, `${base}/ac/billing/subscriptions?hl=en`);
      if (subResp.status >= 200 && subResp.status < 300 && !googleAdminIsAuthRedirect(subResp.finalUrl)) {
        const subDS = extractGoogleAdminInitData(subResp.text());
        const subMeta = parseWorkspaceSubscriptionsDS1(subDS['ds:1']);
        if (subMeta.planName) snap.planName = subMeta.planName;
        if (subMeta.planSku) snap.planSku = subMeta.planSku;
        if (subMeta.usedSeats > 0) snap.usedSeats = subMeta.usedSeats;
      }
    } catch {
      // ignore subscriptions failure
    }
  }

  return snap;
}

export function createWorkspaceTeamUser(
  client: ProtocolClientHandle,
  snap: WorkspaceTeamSnapshot,
  input: WorkspaceCreateUserInput,
): WorkspaceTeamUser {
  const email = String(input.email ?? '').trim().toLowerCase();
  const firstName = String(input.firstName ?? '').trim();
  const lastName = String(input.lastName ?? '').trim();
  const password = String(input.password ?? '').trim();
  if (!email || !email.includes('@')) throw new Error(`子号邮箱无效: ${JSON.stringify(input.email)}`);
  if (!firstName || !lastName) throw new Error('子号姓名不能为空');
  if (password.length < 8) throw new Error('子号密码长度不能少于 8 位');
  if (!snap.customerId.trim()) throw new Error('缺少 Google Workspace CustomerID，请先刷新团队信息');
  if (!snap.orgUnitId.trim()) throw new Error('缺少 Google Workspace OrgUnitID，请先刷新团队信息');
  if (!snap.wiz || !isWizValidForWrite(snap.wiz)) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }

  const payload = [
    null,
    null,
    null,
    [email, firstName, lastName],
    [password, null, Boolean(input.changePasswordAtNextLogin)],
    null,
    null,
    null,
    snap.customerId,
    null,
    null,
    [null, null, null, null, null, null, snap.orgUnitId],
    [[7, 1]],
    [[1, 2]],
  ];

  let rawResp: string;
  try {
    rawResp = googleProtocolBatchExecuteAt(
      client,
      GOOGLE_PROTOCOL_ADMIN_BASE_URL,
      snap.wiz,
      '/ac/user/bulkadd',
      'B4oHCe',
      payload,
      '',
    );
  } catch (err) {
    if (err === ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED) throw err;
    throw new Error(`创建 Workspace 子号 ${email} 失败: ${errorMessage(err)}`);
  }

  const created: WorkspaceTeamUser = {
    uid: '',
    email,
    firstName,
    lastName,
    orgUnitId: snap.orgUnitId,
    status: 'Active',
  };
  try {
    const parsed = JSON.parse(rawResp);
    if (Array.isArray(parsed) && parsed.length > 0 && Array.isArray(parsed[0])) {
      const uid = jsonStringAt(parsed[0], 0);
      if (uid) created.uid = uid;
      const status = jsonStringAt(parsed[0], 6);
      if (status) created.status = status;
    }
  } catch {
    // keep default
  }
  return created;
}

export function deleteWorkspaceTeamUsers(
  client: ProtocolClientHandle,
  snap: WorkspaceTeamSnapshot,
  uids: string[],
): void {
  const cleaned = uids.map((u) => String(u ?? '').trim()).filter(Boolean);
  if (cleaned.length === 0) throw new Error('未指定待删除的 Workspace 子号 UID');
  if (!snap.customerId.trim()) throw new Error('缺少 Google Workspace CustomerID，请先刷新团队信息');
  if (!snap.wiz || !isWizValidForWrite(snap.wiz)) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }

  const payload = [cleaned, snap.customerId];
  let rawResp: string;
  try {
    rawResp = googleProtocolBatchExecuteAt(
      client,
      GOOGLE_PROTOCOL_ADMIN_BASE_URL,
      snap.wiz,
      '/ac/users',
      'Yo0aWe',
      payload,
      '',
    );
  } catch (err) {
    if (err === ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED) throw err;
    throw new Error(`删除 Workspace 子号失败: ${errorMessage(err)}`);
  }
  try {
    const parsed = JSON.parse(rawResp);
    if (Array.isArray(parsed) && parsed.length > 0 && Array.isArray(parsed[0]) && parsed[0].length > 0) {
      throw new Error(`Google Admin 返回部分或全部子号删除失败: ${JSON.stringify(parsed[0])}`);
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('Google Admin 返回部分或全部子号删除失败')) {
      throw err;
    }
  }
}

export function waitWorkspaceTeamSeatsReleased(
  client: ProtocolClientHandle,
  adminEmail: string,
  deletedEmails: string[],
  expectedMaxUsedSeats: number,
  timeoutMs = 45_000,
): { snapshot: WorkspaceTeamSnapshot; released: boolean } {
  const effectiveTimeout = timeoutMs > 0 ? timeoutMs : 45_000;
  const deletedSet = new Set(
    deletedEmails.map((e) => String(e ?? '').trim().toLowerCase()).filter(Boolean),
  );
  const deadline = Date.now() + effectiveTimeout;
  let lastSnap!: WorkspaceTeamSnapshot;

  while (true) {
    const snap = inspectWorkspaceTeam(client, adminEmail);
    lastSnap = snap;
    const stillPresent = snap.users.some((u) =>
      deletedSet.has(String(u.email ?? '').trim().toLowerCase()),
    );
    const seatsOK = expectedMaxUsedSeats < 0 || snap.usedSeats <= expectedMaxUsedSeats;
    if (!stillPresent && seatsOK) {
      return { snapshot: snap, released: true };
    }
    if (Date.now() > deadline) {
      return { snapshot: lastSnap, released: false };
    }
    runtimeSleep(WORKSPACE_SEAT_RELEASE_POLL_INTERVAL_MS);
  }
}
