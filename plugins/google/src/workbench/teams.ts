import {
  proxyListResinSubscriptions,
  tasksCreateTask,
  upsertGoogleAccount,
} from '@am/compat';
import {
  ACCOUNT_ANTIGRAVITY_STATUS_UNKNOWN,
  ACCOUNT_FIELD_ANTIGRAVITY_RT,
  ACCOUNT_FIELD_ANTIGRAVITY_STATUS,
  MODULE_GOOGLE,
  MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED,
  MODULE_SETTING_LOGIN_ALLOW_SMS,
  WORKFLOW_BROWSER_LOGIN,
} from '../contract.ts';
import { errorMessage, type GoogleAccountRecord } from '../runtime.ts';
import { isGoogleProtocolAuthRequiredError } from '../nodes/protocol_client.ts';
import {
  createWorkspaceTeamUser,
  deleteWorkspaceTeamUsers,
  inspectWorkspaceTeam,
  waitWorkspaceTeamSeatsReleased,
  type WorkspaceCreateUserInput,
  type WorkspaceTeamSnapshot,
  type WorkspaceTeamUser,
} from '../nodes/protocol_teams.ts';
import {
  COLLECTION_WORKSPACE_TEAMS,
  type WorkspaceTeamActionRequest,
  type WorkspaceTeamCreateUsersRequest,
  type WorkspaceTeamDeleteUsersRequest,
  type WorkspaceTeamDoc,
  type WorkspaceTeamMemberDoc,
  type WorkspaceTeamQueueLoginRequest,
  type WorkspaceTeamSaveRequest,
} from './types.ts';
import {
  acquireAccounts,
  acquireProtocolClientForEmail,
  checkWorkbenchProxySelection,
  docDelete,
  docGet,
  docList,
  docPut,
  ensureWorkbenchGroup,
  latestTaskSessionID,
  lookupGoogleAccount,
  newDocID,
  nowUnixMs,
  parseOrResolveAccountLine,
  parsePayload,
  recordOperationLog,
  resolveWorkbenchProxyConfig,
  taskConfigWithSections,
  workbenchActionError,
  type StoredTaskRecord,
} from './helpers.ts';

function isAuthErrorLike(err: unknown): boolean {
  if (!err) return false;
  if (isGoogleProtocolAuthRequiredError(err)) return true;
  if (err instanceof Error && 'code' in err) {
    const code = String((err as { code?: unknown }).code ?? '');
    return code === 'AUTH_REQUIRED' || code === 'ADMIN_AUTH_REQUIRED';
  }
  return false;
}

function adminAuthRequiredError(email: string): Error {
  return workbenchActionError(
    'ADMIN_AUTH_REQUIRED',
    '管理员 Cookie 已失效，请先重新登录管理员账号',
    { email },
  );
}

function listWorkspaceTeamDocs(): WorkspaceTeamDoc[] {
  const teams = docList<WorkspaceTeamDoc>(COLLECTION_WORKSPACE_TEAMS);
  teams.sort((a, b) => {
    if (a.updatedAt === b.updatedAt) return (b.createdAt ?? 0) - (a.createdAt ?? 0);
    return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
  });
  return teams;
}

function loadWorkspaceTeamDoc(id: string): WorkspaceTeamDoc {
  const trimmed = String(id ?? '').trim();
  if (!trimmed) throw new Error('team id is required');
  const res = docGet<WorkspaceTeamDoc>(trimmed, COLLECTION_WORKSPACE_TEAMS);
  if (!res.exists || !res.value) {
    throw workbenchActionError('NOT_FOUND', 'Workspace Teams 团队不存在');
  }
  return res.value;
}

function saveWorkspaceTeamDoc(doc: WorkspaceTeamDoc): WorkspaceTeamDoc {
  const now = nowUnixMs();
  const next: WorkspaceTeamDoc = {
    ...doc,
    updatedAt: now,
    createdAt: doc.createdAt || now,
  };
  docPut(next.id, next, COLLECTION_WORKSPACE_TEAMS);
  return next;
}

function findWorkspaceTeamByAdminEmail(email: string): WorkspaceTeamDoc | null {
  const norm = String(email ?? '').trim().toLowerCase();
  if (!norm) return null;
  for (const t of listWorkspaceTeamDocs()) {
    if (String(t.adminEmail ?? '').trim().toLowerCase() === norm) return t;
  }
  return null;
}

function enrichWorkspaceTeamDoc(doc: WorkspaceTeamDoc): void {
  for (const m of doc.members) {
    const email = String(m.email ?? '').trim().toLowerCase();
    if (!email) continue;
    if (!String(m.antigravityStatus ?? '').trim()) {
      m.antigravityStatus = ACCOUNT_ANTIGRAVITY_STATUS_UNKNOWN;
    }
    try {
      const acct = lookupGoogleAccount(email);
      if (!acct || !acct.id) continue;
      m.accountId = acct.id;
      m.poolStatus = acct.status;
      const pd = acct.pluginData?.[MODULE_GOOGLE];
      if (pd) {
        const st = String(pd[ACCOUNT_FIELD_ANTIGRAVITY_STATUS] ?? '').trim();
        if (st) m.antigravityStatus = st;
        if (String(pd[ACCOUNT_FIELD_ANTIGRAVITY_RT] ?? '').trim()) {
          m.hasRefreshToken = true;
        }
      }
    } catch {
      // ignore lookup error
    }
  }
}

function applyWorkspaceSnapshotToTeamDoc(doc: WorkspaceTeamDoc, snap: WorkspaceTeamSnapshot): void {
  const now = nowUnixMs();
  if (snap.domain) doc.domain = snap.domain;
  if (snap.customerId) doc.customerId = snap.customerId;
  if (snap.orgUnitId) doc.orgUnitId = snap.orgUnitId;
  if (snap.planName) doc.planName = snap.planName;
  if (snap.planSku) doc.planSku = snap.planSku;
  doc.usedSeats = snap.usedSeats;
  if (snap.maxSeats > 0) doc.maxSeats = snap.maxSeats;
  doc.adminCookieExpired = false;
  doc.lastRefreshedAt = now;

  const adminLower = String(doc.adminEmail ?? '').trim().toLowerCase();
  const members: WorkspaceTeamMemberDoc[] = snap.users.map((u) => ({
    uid: u.uid,
    email: String(u.email ?? '').trim().toLowerCase(),
    firstName: u.firstName,
    lastName: u.lastName,
    status: u.status,
    lastSignIn: u.lastSignIn,
    isAdmin: Boolean(u.isAdmin) || String(u.email ?? '').trim().toLowerCase() === adminLower,
    updatedAt: now,
  }));
  members.sort((a, b) => {
    if (Boolean(a.isAdmin) !== Boolean(b.isAdmin)) return a.isAdmin ? -1 : 1;
    return a.email.localeCompare(b.email);
  });
  doc.members = members;
}

function generateWorkspaceTeamPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbol = '!@#$%^&*';
  const all = upper + lower + digits + symbol;
  const { data } = am.crypto.randomBytes({ size: 32, encoding: 'hex' });
  const randByte = (idx: number) => Number.parseInt(data.slice(idx * 2, idx * 2 + 2), 16) & 0xff;
  const chars: string[] = [
    upper[randByte(0) % upper.length],
    lower[randByte(1) % lower.length],
    digits[randByte(2) % digits.length],
    symbol[randByte(3) % symbol.length],
  ];
  for (let i = 4; i < 16; i++) {
    chars.push(all[randByte(i) % all.length]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randByte(16 + i) % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

function resolveTeamCreateUsersPlan(
  domainRaw: string,
  existingEmails: Set<string>,
  req: WorkspaceTeamCreateUsersRequest,
  syncToPool: boolean,
): WorkspaceCreateUserInput[] {
  const domain = domainRaw.trim().toLowerCase();
  if (!domain) throw new Error('未获取到 Workspace 主域名，请先刷新团队信息');
  const plan: WorkspaceCreateUserInput[] = [];
  const seen = new Set<string>(Array.from(existingEmails, (e) => e.trim().toLowerCase()));

  if (Array.isArray(req.users) && req.users.length > 0) {
    for (let idx = 0; idx < req.users.length; idx++) {
      const item = req.users[idx];
      let rawEmail = String(item.email ?? '').trim().toLowerCase();
      if (!rawEmail) throw new Error(`第 ${idx + 1} 行子号邮箱不能为空`);
      if (!rawEmail.includes('@')) rawEmail = `${rawEmail}@${domain}`;
      if (!rawEmail.endsWith(`@${domain}`)) {
        throw new Error(`子号邮箱 ${rawEmail} 与团队主域名 ${domain} 不一致`);
      }
      if (seen.has(rawEmail)) throw new Error(`子号邮箱 ${rawEmail} 已存在或重复`);
      seen.add(rawEmail);
      const localPart = rawEmail.split('@')[0];
      const first = String(item.firstName ?? '').trim() || 'Team';
      const last =
        String(item.lastName ?? '').trim() ||
        localPart.slice(0, 1).toUpperCase() + localPart.slice(1);
      const explicitPw =
        String(item.password ?? '').trim() ||
        String(req.password ?? '').trim();
      if (!syncToPool && !explicitPw) {
        throw workbenchActionError(
          'INVALID_ARGUMENT',
          `未启用自动入池时必须为子号 ${rawEmail} 指定明确密码（或填写统一密码）`,
        );
      }
      const pw = explicitPw || generateWorkspaceTeamPassword();
      plan.push({
        email: rawEmail,
        firstName: first,
        lastName: last,
        password: pw,
        changePasswordAtNextLogin: Boolean(req.changePasswordAtNextLogin),
      });
    }
    return plan;
  }

  const count = Number(req.count ?? 0);
  if (count <= 0) throw new Error('请填写待创建子号列表或指定创建数量（>= 1）');
  const sharedPw = String(req.password ?? '').trim();
  if (!syncToPool && !sharedPw) {
    throw workbenchActionError(
      'INVALID_ARGUMENT',
      '未启用自动入池时必须填写明确密码，避免随机密码丢失',
    );
  }
  let prefix = String(req.prefix ?? '').trim().toLowerCase() || 'team';
  prefix = prefix.replace(/[^a-z0-9._-]/g, '').replace(/^[._-]+|[._-]+$/g, '');
  if (!prefix) throw new Error(`子号前缀 ${JSON.stringify(req.prefix ?? '')} 无效，请使用字母或数字`);
  const titlePrefix = prefix.slice(0, 1).toUpperCase() + prefix.slice(1);

  for (let num = 1; plan.length < count && num <= 999; num++) {
    const email = `${prefix}${num}@${domain}`;
    if (seen.has(email)) continue;
    seen.add(email);
    const pw = sharedPw || generateWorkspaceTeamPassword();
    plan.push({
      email,
      firstName: titlePrefix,
      lastName: String(num),
      password: pw,
      changePasswordAtNextLogin: Boolean(req.changePasswordAtNextLogin),
    });
  }
  if (plan.length < count) {
    throw new Error('无法生成足够数量的不重复子号邮箱');
  }
  return plan;
}

export function handleTeamsList(): Record<string, unknown> {
  const teams = listWorkspaceTeamDocs();
  for (const t of teams) {
    enrichWorkspaceTeamDoc(t);
  }
  return { teams, total: teams.length };
}

export function handleTeamCreate(payload: unknown): Record<string, unknown> {
  const req = parsePayload<WorkspaceTeamSaveRequest>(payload);
  const { email } = parseOrResolveAccountLine(req.adminEmail ?? '', false);
  const proxyCfg = resolveWorkbenchProxyConfig(req.proxyMode ?? '', req.proxyLine ?? '', '', '', '');
  const existing = findWorkspaceTeamByAdminEmail(email);
  if (existing) {
    throw workbenchActionError('CONFLICT', `管理员账号 ${existing.adminEmail} 已存在于 Teams 管理中`);
  }
  const atIdx = email.indexOf('@');
  const domain = atIdx >= 0 ? email.slice(atIdx + 1) : '';
  const name = String(req.name ?? '').trim() || domain || email;
  const now = nowUnixMs();
  const doc: WorkspaceTeamDoc = {
    id: newDocID('team'),
    name,
    adminEmail: email,
    domain,
    usedSeats: 0,
    maxSeats: 0,
    proxyMode: proxyCfg.source,
    proxyLine: proxyCfg.manualProxy ?? '',
    members: [],
    createdAt: now,
    updatedAt: now,
  };

  let refreshed = false;
  let warning = '';
  try {
    const acquired = acquireProtocolClientForEmail(doc.adminEmail, doc.proxyMode ?? '', doc.proxyLine ?? '');
    let inspectErr: unknown;
    try {
      const snap = inspectWorkspaceTeam(acquired.client, doc.adminEmail);
      applyWorkspaceSnapshotToTeamDoc(doc, snap);
      refreshed = true;
    } catch (err) {
      inspectErr = err;
      if (isGoogleProtocolAuthRequiredError(err)) doc.adminCookieExpired = true;
      warning = errorMessage(err);
    } finally {
      acquired.cleanup(inspectErr);
    }
  } catch (err) {
    if (isAuthErrorLike(err)) doc.adminCookieExpired = true;
    warning = errorMessage(err);
  }

  saveWorkspaceTeamDoc(doc);
  enrichWorkspaceTeamDoc(doc);
  recordOperationLog(
    'teams.create',
    doc.adminEmail,
    `添加 Teams 团队 ${doc.name}（席位 ${doc.usedSeats}/${doc.maxSeats}）`,
    'ok',
    '',
    '',
  );
  return { team: doc, refreshed, warning };
}

export function handleTeamUpdate(payload: unknown): Record<string, unknown> {
  const req = parsePayload<WorkspaceTeamSaveRequest>(payload);
  const doc = loadWorkspaceTeamDoc(req.id ?? '');
  if (String(req.name ?? '').trim()) doc.name = String(req.name).trim();
  const nextMode =
    req.proxyMode !== undefined && req.proxyMode !== ''
      ? String(req.proxyMode).trim().toLowerCase()
      : String(doc.proxyMode ?? 'none').trim().toLowerCase();
  let nextLine = req.proxyLine !== undefined ? String(req.proxyLine).trim() : String(doc.proxyLine ?? '').trim();
  if (nextMode !== 'manual') {
    nextLine = '';
  }
  checkWorkbenchProxySelection(nextMode, nextLine);
  doc.proxyMode = nextMode;
  doc.proxyLine = nextLine;
  const saved = saveWorkspaceTeamDoc(doc);
  return { team: saved };
}

export function handleTeamDelete(payload: unknown): Record<string, unknown> {
  const req = parsePayload<WorkspaceTeamActionRequest>(payload);
  const id = String(req.teamId ?? '').trim();
  if (!id) throw new Error('team id is required');
  const existing = docGet<WorkspaceTeamDoc>(id, COLLECTION_WORKSPACE_TEAMS);
  const target = existing.exists && existing.value?.adminEmail ? existing.value.adminEmail : id;
  const name = existing.exists && existing.value?.name ? existing.value.name : id;
  const deleted = docDelete(id, COLLECTION_WORKSPACE_TEAMS);
  recordOperationLog(
    'teams.delete',
    target,
    deleted ? `从工作台移除 Teams 记录 ${name}` : `从工作台移除 Teams 记录 ${name}（目标已不存在）`,
    deleted ? 'ok' : 'warn',
    '',
    '',
  );
  return { ok: true, deleted };
}

export function handleTeamRefresh(payload: unknown): Record<string, unknown> {
  const req = parsePayload<WorkspaceTeamActionRequest>(payload);
  const doc = loadWorkspaceTeamDoc(req.teamId ?? '');
  const release = acquireAccounts(doc.adminEmail);
  try {
    let proxyMode = String(req.proxyMode ?? '').trim().toLowerCase();
    let proxyLine = String(req.proxyLine ?? '').trim();
    if (!proxyMode && !proxyLine) {
      proxyMode = String(doc.proxyMode ?? '').trim().toLowerCase();
      proxyLine = String(doc.proxyLine ?? '').trim();
    }
    if (!proxyMode && proxyLine) proxyMode = 'manual';
    if (proxyMode !== 'manual') proxyLine = '';
    checkWorkbenchProxySelection(proxyMode, proxyLine);
    let acquired: ReturnType<typeof acquireProtocolClientForEmail>;
    try {
      acquired = acquireProtocolClientForEmail(doc.adminEmail, proxyMode, proxyLine);
    } catch (err) {
      if (isAuthErrorLike(err)) {
        doc.adminCookieExpired = true;
        saveWorkspaceTeamDoc(doc);
        throw adminAuthRequiredError(doc.adminEmail);
      }
      throw err;
    }
    let opErr: unknown;
    try {
      const snap = inspectWorkspaceTeam(acquired.client, doc.adminEmail);
      applyWorkspaceSnapshotToTeamDoc(doc, snap);
    } catch (err) {
      opErr = err;
      if (isAuthErrorLike(err)) {
        doc.adminCookieExpired = true;
        saveWorkspaceTeamDoc(doc);
        throw adminAuthRequiredError(doc.adminEmail);
      }
      throw err;
    } finally {
      acquired.cleanup(opErr);
    }
    const saved = saveWorkspaceTeamDoc(doc);
    enrichWorkspaceTeamDoc(saved);
    recordOperationLog(
      'teams.refresh',
      saved.adminEmail,
      `刷新 Teams 成员与席位：${saved.usedSeats}/${saved.maxSeats}（${saved.planName ?? ''}）`,
      'ok',
      '',
      '',
    );
    return { team: saved };
  } finally {
    release();
  }
}

export function handleTeamCreateUsers(payload: unknown): Record<string, unknown> {
  const req = parsePayload<WorkspaceTeamCreateUsersRequest>(payload);
  const doc = loadWorkspaceTeamDoc(req.teamId ?? '');
  const release = acquireAccounts(doc.adminEmail);
  try {
    let proxyMode = String(req.proxyMode ?? '').trim().toLowerCase();
    let proxyLine = String(req.proxyLine ?? '').trim();
    if (!proxyMode && !proxyLine) {
      proxyMode = String(doc.proxyMode ?? '').trim().toLowerCase();
      proxyLine = String(doc.proxyLine ?? '').trim();
    }
    if (!proxyMode && proxyLine) proxyMode = 'manual';
    if (proxyMode !== 'manual') proxyLine = '';
    checkWorkbenchProxySelection(proxyMode, proxyLine);
    let acquired: ReturnType<typeof acquireProtocolClientForEmail>;
    try {
      acquired = acquireProtocolClientForEmail(doc.adminEmail, proxyMode, proxyLine);
    } catch (err) {
      if (isAuthErrorLike(err)) {
        doc.adminCookieExpired = true;
        saveWorkspaceTeamDoc(doc);
        throw adminAuthRequiredError(doc.adminEmail);
      }
      throw err;
    }

    let opErr: unknown;
    try {
      let snap: WorkspaceTeamSnapshot;
      try {
        snap = inspectWorkspaceTeam(acquired.client, doc.adminEmail);
      } catch (err) {
        if (isAuthErrorLike(err)) {
          doc.adminCookieExpired = true;
          saveWorkspaceTeamDoc(doc);
          throw adminAuthRequiredError(doc.adminEmail);
        }
        throw err;
      }

      const syncToPool = req.syncToPool !== undefined && req.syncToPool !== null ? req.syncToPool : true;
      const existingEmails = new Set<string>();
      for (const u of snap.users) existingEmails.add(u.email.trim().toLowerCase());
      for (const m of doc.members) existingEmails.add(m.email.trim().toLowerCase());
      const plan = resolveTeamCreateUsersPlan(snap.domain, existingEmails, req, syncToPool);

      let effectiveUsed = snap.usedSeats;
      if (snap.users.length > effectiveUsed) effectiveUsed = snap.users.length;
      if (doc.usedSeats > effectiveUsed) effectiveUsed = doc.usedSeats;
      const maxSeats = snap.maxSeats > 0 ? snap.maxSeats : doc.maxSeats;
      if (maxSeats > 0 && effectiveUsed + plan.length > maxSeats) {
        throw new Error(
          `席位不足：当前已用 ${effectiveUsed}/${maxSeats}，准备创建 ${plan.length} 个将超出席位上限（${maxSeats}），已阻止创建`,
        );
      }

      const created: Array<Record<string, unknown>> = [];
      const createdUsers: WorkspaceTeamUser[] = [];
      const errs: string[] = [];

      for (const item of plan) {
        try {
          const user = createWorkspaceTeamUser(acquired.client, snap, item);
          createdUsers.push(user);
          let poolSynced = false;
          let poolSyncError = '';
          if (syncToPool) {
            try {
              upsertGoogleAccount({
                email: item.email,
                password: item.password,
                status: 'normal',
              });
              poolSynced = true;
            } catch (syncErr) {
              poolSynced = false;
              poolSyncError = errorMessage(syncErr);
              errs.push(`${item.email} 入池失败: ${poolSyncError}`);
            }
          }
          created.push({
            uid: user.uid,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
            poolSynced,
            ...(poolSyncError ? { poolSyncError } : {}),
          });
        } catch (err) {
          errs.push(`${item.email}: ${errorMessage(err)}`);
        }
      }

      try {
        const refreshedSnap = inspectWorkspaceTeam(acquired.client, doc.adminEmail);
        applyWorkspaceSnapshotToTeamDoc(doc, refreshedSnap);
      } catch {
        applyWorkspaceSnapshotToTeamDoc(doc, snap);
      }

      const presentEmails = new Set(doc.members.map((m) => m.email.trim().toLowerCase()));
      const now = nowUnixMs();
      for (const u of createdUsers) {
        const em = u.email.trim().toLowerCase();
        if (presentEmails.has(em)) continue;
        presentEmails.add(em);
        doc.members.push({
          uid: u.uid,
          email: em,
          firstName: u.firstName,
          lastName: u.lastName,
          status: u.status,
          updatedAt: now,
        });
      }
      if (effectiveUsed + createdUsers.length > doc.usedSeats) {
        doc.usedSeats = effectiveUsed + createdUsers.length;
      }
      saveWorkspaceTeamDoc(doc);
      enrichWorkspaceTeamDoc(doc);

      if (created.length === 0 && errs.length > 0) {
        opErr = new Error(errs.join('; '));
        recordOperationLog('teams.create-users', doc.adminEmail, `创建子号全部失败（${errs.length} 个）：${errs[0]}`, 'failed', '', '');
        throw new Error(errs.join('; '));
      }
      recordOperationLog(
        'teams.create-users',
        doc.adminEmail,
        `创建子号：成功 ${created.length} 个，失败 ${errs.length} 个（当前席位 ${doc.usedSeats}/${doc.maxSeats}）`,
        errs.length > 0 ? 'warn' : 'ok',
        '',
        '',
      );
      return { team: doc, created, errors: errs };
    } catch (err) {
      opErr = err;
      throw err;
    } finally {
      acquired.cleanup(opErr);
    }
  } finally {
    release();
  }
}

export function handleTeamDeleteUsers(payload: unknown): Record<string, unknown> {
  const req = parsePayload<WorkspaceTeamDeleteUsersRequest>(payload);
  const doc = loadWorkspaceTeamDoc(req.teamId ?? '');
  const release = acquireAccounts(doc.adminEmail);
  try {
    let proxyMode = String(req.proxyMode ?? '').trim().toLowerCase();
    let proxyLine = String(req.proxyLine ?? '').trim();
    if (!proxyMode && !proxyLine) {
      proxyMode = String(doc.proxyMode ?? '').trim().toLowerCase();
      proxyLine = String(doc.proxyLine ?? '').trim();
    }
    if (!proxyMode && proxyLine) proxyMode = 'manual';
    if (proxyMode !== 'manual') proxyLine = '';
    checkWorkbenchProxySelection(proxyMode, proxyLine);
    let acquired: ReturnType<typeof acquireProtocolClientForEmail>;
    try {
      acquired = acquireProtocolClientForEmail(doc.adminEmail, proxyMode, proxyLine);
    } catch (err) {
      if (isAuthErrorLike(err)) {
        doc.adminCookieExpired = true;
        saveWorkspaceTeamDoc(doc);
        throw adminAuthRequiredError(doc.adminEmail);
      }
      throw err;
    }

    let opErr: unknown;
    try {
      let snap: WorkspaceTeamSnapshot;
      try {
        snap = inspectWorkspaceTeam(acquired.client, doc.adminEmail);
      } catch (err) {
        if (isAuthErrorLike(err)) {
          doc.adminCookieExpired = true;
          saveWorkspaceTeamDoc(doc);
          throw adminAuthRequiredError(doc.adminEmail);
        }
        throw err;
      }

      const wantUids = new Set((req.uids ?? []).map((u) => String(u ?? '').trim()).filter(Boolean));
      const wantEmails = new Set((req.emails ?? []).map((e) => String(e ?? '').trim().toLowerCase()).filter(Boolean));
      const targetUids: string[] = [];
      const targetEmails: string[] = [];

      for (const u of snap.users) {
        const matchUid = wantUids.has(u.uid);
        const matchEmail = wantEmails.has(u.email.trim().toLowerCase());
        if (!matchUid && !matchEmail) continue;
        if (u.isAdmin || u.email.trim().toLowerCase() === doc.adminEmail.trim().toLowerCase()) {
          throw new Error(`禁止删除管理员账号 ${u.email}`);
        }
        targetUids.push(u.uid);
        targetEmails.push(u.email);
      }
      if (targetUids.length === 0) throw new Error('未匹配到可删除的 Workspace 子号');

      deleteWorkspaceTeamUsers(acquired.client, snap, targetUids);
      const waitSeatRelease = req.waitSeatRelease !== undefined && req.waitSeatRelease !== null ? req.waitSeatRelease : true;
      let seatReleased = false;
      const expectedMaxUsed = Math.max(1, snap.usedSeats - targetUids.length);
      if (waitSeatRelease) {
        try {
          const waitRes = waitWorkspaceTeamSeatsReleased(
            acquired.client,
            doc.adminEmail,
            targetEmails,
            expectedMaxUsed,
            45_000,
          );
          applyWorkspaceSnapshotToTeamDoc(doc, waitRes.snapshot);
          seatReleased = waitRes.released;
        } catch {
          // ignore poll failure
        }
      } else {
        try {
          const updatedSnap = inspectWorkspaceTeam(acquired.client, doc.adminEmail);
          applyWorkspaceSnapshotToTeamDoc(doc, updatedSnap);
        } catch {
          // ignore
        }
      }

      saveWorkspaceTeamDoc(doc);
      enrichWorkspaceTeamDoc(doc);
      recordOperationLog(
        'teams.delete-users',
        doc.adminEmail,
        `删除子号 ${targetEmails.length} 个（席位已释放:${seatReleased}，当前席位 ${doc.usedSeats}/${doc.maxSeats}）`,
        'ok',
        '',
        '',
      );
      return { team: doc, deleted: targetEmails, seatReleased };
    } catch (err) {
      opErr = err;
      throw err;
    } finally {
      acquired.cleanup(opErr);
    }
  } finally {
    release();
  }
}

export function handleTeamQueueLogin(payload: unknown): Record<string, unknown> {
  const req = parsePayload<WorkspaceTeamQueueLoginRequest>(payload);
  const doc = loadWorkspaceTeamDoc(req.teamId ?? '');
  const emails: string[] = [];
  if (Array.isArray(req.emails) && req.emails.length > 0) {
    for (const em of req.emails) {
      const norm = String(em ?? '').trim().toLowerCase();
      if (norm) emails.push(norm);
    }
  } else {
    for (const m of doc.members) {
      if (m.isAdmin || m.email.trim().toLowerCase() === doc.adminEmail.trim().toLowerCase()) continue;
      emails.push(m.email.trim().toLowerCase());
    }
  }
  if (emails.length === 0) throw new Error('当前团队没有可执行的子号');

  const groupId = ensureWorkbenchGroup();
  const antigravityAuth = req.antigravityAuth !== undefined && req.antigravityAuth !== null ? req.antigravityAuth : true;
  const loginAllowSms = req.loginAllowSms !== undefined && req.loginAllowSms !== null ? req.loginAllowSms : true;

  const proxyCfg = resolveWorkbenchProxyConfig(
    req.proxyMode ?? '',
    req.proxyLine ?? '',
    req.resinCountryCode ?? '',
    '',
    '',
  );
  if (proxyCfg.source === 'resin') {
    if (Array.isArray(req.resinSubscriptionIds) && req.resinSubscriptionIds.length > 0) {
      proxyCfg.resinSubscriptionIds = [...req.resinSubscriptionIds];
    }
    if (!String(proxyCfg.resinCountryCode ?? '').trim()) {
      proxyCfg.resinCountryCode = 'JP';
    }
  }

  const reuseLimit = req.smsReuseLimit !== undefined && req.smsReuseLimit !== null && req.smsReuseLimit >= 0 ? req.smsReuseLimit : 1;
  const smsCfg: Record<string, unknown> = {
    enabled: loginAllowSms,
    provider: String(req.smsProvider ?? '').trim(),
    countryMode: 'normal',
    maxPrice: String(req.smsMaxPrice ?? '').trim(),
    resendLimit: 3,
    timeoutSeconds: 120,
    pollInterval: 5,
    reuseLimit,
  };
  const c = String(req.smsCountry ?? '').trim().toUpperCase();
  if (c) {
    smsCfg.country = c;
    smsCfg.countryOrder = [c];
  }

  const cfg = taskConfigWithSections({
    workflow: WORKFLOW_BROWSER_LOGIN,
    executionRange: 'full',
    executionMode: 'auto',
    autoErrorAction: 'none',
    module: {
      [MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED]: antigravityAuth,
      [MODULE_SETTING_LOGIN_ALLOW_SMS]: loginAllowSms,
    },
    account: { source: 'manual', manualAccounts: emails },
    proxy: proxyCfg,
    sms: smsCfg,
    webSession: { persistenceMode: 'account' },
  });

  let concurrency = Number(req.concurrency ?? 0);
  if (concurrency <= 0) concurrency = 2;
  if (concurrency > emails.length) concurrency = emails.length;

  const created = tasksCreateTask({
    groupId,
    name: `Teams 子号登录取RT · ${doc.name} (${emails.length})`,
    moduleId: MODULE_GOOGLE,
    config: cfg,
  }) as unknown as StoredTaskRecord;
  const started = am.tasks.startTask({
    id: created.id,
    options: { runCount: emails.length, concurrency },
  }) as StoredTaskRecord;
  const sessionId = latestTaskSessionID(started.id);
  recordOperationLog('teams.queue-login', doc.adminEmail, `启动 Teams 子号登录任务（${emails.length} 个子号）`, 'ok', started.id, sessionId);
  return { taskId: started.id, sessionId, emails };
}

export function handleTeamResinSubscriptions(): Record<string, unknown> {
  const raw = proxyListResinSubscriptions() as unknown;
  if (Array.isArray(raw)) {
    return { subscriptions: raw };
  }
  if (raw && typeof raw === 'object') {
    const subs = (raw as { subscriptions?: unknown }).subscriptions;
    if (Array.isArray(subs)) return { subscriptions: subs };
  }
  return { subscriptions: [] };
}
