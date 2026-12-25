import {
  COLLECTION_INTAKE_ASSIGNMENTS,
  COLLECTION_INTAKE_PROXIES,
  COLLECTION_INTAKE_PUSHES,
  INTAKE_PROXY_PROTOCOL_HTTP,
  INTAKE_PROXY_PROTOCOL_SOCKS5,
  INTAKE_PROXY_STATUS_AVAILABLE,
  INTAKE_PROXY_STATUS_OCCUPIED,
  INTAKE_PUSH_STATUS_PENDING,
  INTAKE_PUSH_STATUS_PUSHED,
  INTAKE_PUSH_STATUS_QUEUED,
  type IntakeAssignmentDoc,
  type IntakeProxyDoc,
  type IntakeProxySaveRequest,
  type IntakePushDoc,
} from './types.ts';
import {
  docDelete,
  docGet,
  docList,
  docPut,
  newDocID,
  normalizeIntakeEmail,
  nowUnixMs,
  parsePayload,
  recordOperationLog,
  redactProxyLineForError,
  sha256Hex,
} from './helpers.ts';

export function intakeAssignmentKey(groupId: string, email: string): string {
  const raw = `${groupId.trim()}\x00${normalizeIntakeEmail(email)}`;
  return `assign_${sha256Hex(raw).slice(0, 24)}`;
}

export function intakePushKey(siteAccountId: string, email: string): string {
  return `${siteAccountId.trim()}|${normalizeIntakeEmail(email)}`;
}

export function normalizeIntakeProxyProtocol(raw: string | undefined | null): string {
  switch (String(raw ?? '').trim().toLowerCase()) {
    case '':
    case 'socks5':
    case 'socks5h':
      return INTAKE_PROXY_PROTOCOL_SOCKS5;
    case 'http':
    case 'https':
      return INTAKE_PROXY_PROTOCOL_HTTP;
    default:
      throw new Error(`不支持的代理协议 ${JSON.stringify(raw)}（仅支持 socks5 或 http）`);
  }
}

export function normalizeIntakeProxyStatus(raw: string | undefined | null): string {
  switch (String(raw ?? '').trim().toLowerCase()) {
    case '':
    case INTAKE_PROXY_STATUS_AVAILABLE:
      return INTAKE_PROXY_STATUS_AVAILABLE;
    case INTAKE_PROXY_STATUS_OCCUPIED:
      return INTAKE_PROXY_STATUS_OCCUPIED;
    default:
      throw new Error(`不支持的代理状态 ${JSON.stringify(raw)}（仅支持 available 或 occupied）`);
  }
}

export function effectiveIntakeProxyStatus(raw: string | undefined | null): string {
  try {
    return normalizeIntakeProxyStatus(raw);
  } catch {
    return INTAKE_PROXY_STATUS_AVAILABLE;
  }
}

export function formatHostPort(host: string, port: number): string {
  const h = host.trim();
  if (h.includes(':') && !h.startsWith('[')) {
    return `[${h}]:${port}`;
  }
  return `${h}:${port}`;
}

export function intakeProxyEndpoint(doc: Pick<IntakeProxyDoc, 'host' | 'port'>): string {
  const host = String(doc.host ?? '').trim();
  if (!host || doc.port <= 0) return '';
  return formatHostPort(host, doc.port);
}

export function intakeProxyURL(doc: Pick<IntakeProxyDoc, 'protocol' | 'host' | 'port' | 'username' | 'password'>): string {
  let proto = INTAKE_PROXY_PROTOCOL_SOCKS5;
  try {
    proto = normalizeIntakeProxyProtocol(doc.protocol);
  } catch {
    proto = INTAKE_PROXY_PROTOCOL_SOCKS5;
  }
  const host = String(doc.host ?? '').trim();
  if (!host || doc.port <= 0 || doc.port > 65535) return '';
  const ep = formatHostPort(host, doc.port);
  const user = String(doc.username ?? '');
  const pass = String(doc.password ?? '');
  if (user || pass) {
    return `${proto}://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${ep}`;
  }
  return `${proto}://${ep}`;
}

export function intakeProxyDedupKey(doc: IntakeProxyDoc): string {
  let proto = INTAKE_PROXY_PROTOCOL_SOCKS5;
  try {
    proto = normalizeIntakeProxyProtocol(doc.protocol);
  } catch {
    // ignore
  }
  return `${proto}|${String(doc.host ?? '').trim().toLowerCase()}|${doc.port}|${String(doc.username ?? '').trim()}`;
}

export function parseIntakeProxyLine(raw: string, defaultProtocol: string): IntakeProxyDoc {
  const line = String(raw ?? '').trim();
  if (!line) throw new Error('代理内容为空');
  const proto = normalizeIntakeProxyProtocol(defaultProtocol);

  if (line.includes('://')) {
    let parsed: URL;
    try {
      parsed = new URL(line);
    } catch {
      throw new Error(`解析代理地址失败: ${redactProxyLineForError(line)}`);
    }
    const scheme = normalizeIntakeProxyProtocol(parsed.protocol.replace(/:$/, ''));
    const host = parsed.hostname.trim().replace(/^\[|\]$/g, '');
    const port = Number.parseInt(parsed.port.trim(), 10);
    if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new Error(`代理地址缺少有效主机或端口: ${JSON.stringify(redactProxyLineForError(line))}`);
    }
    return {
      id: '',
      protocol: scheme,
      host,
      port,
      username: parsed.username ? decodeURIComponent(parsed.username) : '',
      password: parsed.password ? decodeURIComponent(parsed.password) : '',
      enabled: true,
      createdAt: 0,
      updatedAt: 0,
    };
  }

  if (line.includes('@')) {
    return parseIntakeProxyLine(`${proto}://${line}`, proto);
  }

  const parts = line.split(':');
  if (parts.length === 2) {
    const host = parts[0].trim();
    const port = Number.parseInt(parts[1].trim(), 10);
    if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new Error(`代理格式无效（需要 host:port 或 host:port:user:pass）: ${JSON.stringify(redactProxyLineForError(line))}`);
    }
    return { id: '', protocol: proto, host, port, enabled: true, createdAt: 0, updatedAt: 0 };
  }
  if (parts.length === 4) {
    const host = parts[0].trim();
    const port = Number.parseInt(parts[1].trim(), 10);
    if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new Error(`代理格式无效（需要 host:port:user:pass）: ${JSON.stringify(redactProxyLineForError(line))}`);
    }
    return {
      id: '',
      protocol: proto,
      host,
      port,
      username: parts[2].trim(),
      password: parts[3].trim(),
      enabled: true,
      createdAt: 0,
      updatedAt: 0,
    };
  }

  const slashParts = line.split('/');
  if (slashParts.length === 4) {
    const host = slashParts[0].trim();
    const port = Number.parseInt(slashParts[1].trim(), 10);
    if (host && Number.isInteger(port) && port > 0 && port <= 65535) {
      return {
        id: '',
        protocol: proto,
        host,
        port,
        username: slashParts[2].trim(),
        password: slashParts[3].trim(),
        enabled: true,
        status: INTAKE_PROXY_STATUS_AVAILABLE,
        createdAt: 0,
        updatedAt: 0,
      };
    }
  }
  throw new Error(`代理格式无效（支持 socks5://、http://、host:port:user:pass 或 host/port/user/pass）: ${JSON.stringify(redactProxyLineForError(line))}`);
}

export function loadIntakeProxyDoc(id: string): IntakeProxyDoc | null {
  const key = id.trim();
  if (!key) return null;
  const res = docGet<IntakeProxyDoc>(key, COLLECTION_INTAKE_PROXIES);
  if (!res.exists || !res.value) return null;
  const doc = { ...res.value };
  try {
    doc.protocol = normalizeIntakeProxyProtocol(doc.protocol);
  } catch {
    // keep stored
  }
  doc.status = effectiveIntakeProxyStatus(doc.status);
  return doc;
}

export function loadIntakeProxyDocs(): IntakeProxyDoc[] {
  const docs = docList<IntakeProxyDoc>(COLLECTION_INTAKE_PROXIES).map((item) => {
    const copy = { ...item };
    try {
      copy.protocol = normalizeIntakeProxyProtocol(copy.protocol);
    } catch {
      // keep stored
    }
    copy.status = effectiveIntakeProxyStatus(copy.status);
    return copy;
  });
  docs.sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return String(a.id ?? '').localeCompare(String(b.id ?? ''));
  });
  return docs;
}

export function saveIntakeProxyDoc(doc: IntakeProxyDoc): IntakeProxyDoc {
  const now = nowUnixMs();
  const next: IntakeProxyDoc = {
    ...doc,
    id: String(doc.id ?? '').trim() || newDocID('intake_proxy'),
    protocol: normalizeIntakeProxyProtocol(doc.protocol),
    status: normalizeIntakeProxyStatus(doc.status),
    statusReason: String(doc.statusReason ?? '').trim(),
    name: String(doc.name ?? '').trim(),
    host: String(doc.host ?? '').trim(),
    username: String(doc.username ?? '').trim(),
  };
  if (next.status === INTAKE_PROXY_STATUS_AVAILABLE) {
    next.statusReason = '';
  }
  if (!next.host || next.port <= 0 || next.port > 65535) {
    throw new Error('代理主机和端口不能为空且端口必须在 1-65535 之间');
  }
  if (!next.name) {
    next.name = intakeProxyEndpoint(next);
  }
  const existing = loadIntakeProxyDoc(next.id);
  if (existing && !next.createdAt) {
    next.createdAt = existing.createdAt;
  }
  if (!next.createdAt) next.createdAt = now;
  next.updatedAt = now;
  docPut(next.id, next, COLLECTION_INTAKE_PROXIES);
  return next;
}

function loadAssignmentsRaw(): IntakeAssignmentDoc[] {
  const items = docList<IntakeAssignmentDoc>(COLLECTION_INTAKE_ASSIGNMENTS);
  items.sort((a, b) => {
    if (a.groupId !== b.groupId) return String(a.groupId).localeCompare(String(b.groupId));
    return normalizeIntakeEmail(a.email).localeCompare(normalizeIntakeEmail(b.email));
  });
  return items;
}

function intakeProxyBoundEmailsMap(): Record<string, string[]> {
  const assignments = loadAssignmentsRaw();
  const bound: Record<string, string[]> = {};
  for (const a of assignments) {
    const pid = String(a.proxyId ?? '').trim();
    const email = normalizeIntakeEmail(a.email);
    if (!pid || !email) continue;
    if (!bound[pid]) bound[pid] = [];
    bound[pid].push(email);
  }
  for (const pid of Object.keys(bound)) {
    bound[pid].sort();
  }
  return bound;
}

export function intakeProxyView(doc: IntakeProxyDoc, boundEmails?: string[]): Record<string, unknown> {
  return {
    id: doc.id,
    name: doc.name ?? '',
    protocol: doc.protocol,
    host: doc.host,
    port: doc.port,
    endpoint: intakeProxyEndpoint(doc),
    username: doc.username ?? '',
    hasPassword: Boolean(doc.password),
    enabled: doc.enabled,
    status: effectiveIntakeProxyStatus(doc.status),
    statusReason: doc.statusReason ?? '',
    boundEmails: boundEmails ?? [],
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export function intakeProxyViews(): Record<string, unknown>[] {
  const docs = loadIntakeProxyDocs();
  const bound = intakeProxyBoundEmailsMap();
  return docs.map((d) => intakeProxyView(d, bound[d.id]));
}

export function handleIntakeProxiesList(): Record<string, unknown> {
  return { items: intakeProxyViews() };
}

export function handleIntakeProxiesSave(payload: unknown): Record<string, unknown> {
  const req = parsePayload<IntakeProxySaveRequest>(payload);
  const enabled = req.enabled !== undefined && req.enabled !== null ? req.enabled : true;

  if (String(req.lines ?? '').trim()) {
    const defaultProto = normalizeIntakeProxyProtocol(req.protocol);
    const existingDocs = loadIntakeProxyDocs();
    const existingByKey = new Map<string, IntakeProxyDoc>();
    for (const d of existingDocs) {
      existingByKey.set(intakeProxyDedupKey(d), d);
    }
    const rawLines = String(req.lines ?? '').replace(/\r\n/g, '\n').split('\n');
    let created = 0;
    let updated = 0;
    let savedCount = 0;
    for (let idx = 0; idx < rawLines.length; idx++) {
      const trimmed = rawLines[idx].trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      let parsed: IntakeProxyDoc;
      try {
        parsed = parseIntakeProxyLine(trimmed, defaultProto);
      } catch (err) {
        throw new Error(`第 ${idx + 1} 行代理无效: ${err instanceof Error ? err.message : String(err)}`);
      }
      parsed.enabled = enabled;
      const key = intakeProxyDedupKey(parsed);
      const prev = existingByKey.get(key);
      if (prev) {
        prev.protocol = parsed.protocol;
        prev.host = parsed.host;
        prev.port = parsed.port;
        prev.username = parsed.username;
        if (parsed.password) prev.password = parsed.password;
        prev.enabled = enabled;
        const saved = saveIntakeProxyDoc(prev);
        existingByKey.set(key, saved);
        updated++;
      } else {
        const saved = saveIntakeProxyDoc(parsed);
        existingByKey.set(key, saved);
        created++;
      }
      savedCount++;
    }
    if (savedCount === 0) {
      throw new Error('未识别到有效代理行');
    }
    recordOperationLog('account-intake/proxies/save', 'account-intake', `批量保存上号代理：新增 ${created}，更新 ${updated}`, 'ok', '', '');
    return { items: intakeProxyViews(), created, updated };
  }

  let existing: IntakeProxyDoc | null = null;
  if (String(req.id ?? '').trim()) {
    existing = loadIntakeProxyDoc(String(req.id));
  }

  let doc: IntakeProxyDoc;
  if (String(req.line ?? '').trim()) {
    doc = parseIntakeProxyLine(String(req.line), req.protocol ?? '');
    if (String(req.name ?? '').trim()) {
      doc.name = String(req.name).trim();
    } else if (existing && existing.name && existing.name !== intakeProxyEndpoint(existing)) {
      doc.name = existing.name;
    }
  } else {
    const proto = normalizeIntakeProxyProtocol(req.protocol);
    doc = {
      id: '',
      name: String(req.name ?? '').trim(),
      protocol: proto,
      host: String(req.host ?? '').trim(),
      port: Number(req.port ?? 0),
      username: String(req.username ?? '').trim(),
      password: String(req.password ?? ''),
      enabled: true,
      createdAt: 0,
      updatedAt: 0,
    };
  }
  if (existing) {
    doc.id = existing.id;
    doc.createdAt = existing.createdAt;
    doc.status = existing.status;
    doc.statusReason = existing.statusReason;
    if (!doc.password && !req.password && !String(req.line ?? '').trim()) {
      doc.password = existing.password;
    }
  }
  if (req.status !== undefined && req.status !== null) {
    const normStatus = normalizeIntakeProxyStatus(req.status);
    doc.status = normStatus;
    if (normStatus === INTAKE_PROXY_STATUS_AVAILABLE) {
      doc.statusReason = '';
    }
  }
  if (req.statusReason !== undefined && req.statusReason !== null) {
    doc.statusReason = String(req.statusReason).trim();
  }
  if (req.enabled !== undefined && req.enabled !== null) {
    doc.enabled = req.enabled;
  } else if (existing) {
    doc.enabled = existing.enabled;
  } else {
    doc.enabled = true;
  }

  const saved = saveIntakeProxyDoc(doc);
  const bound = intakeProxyBoundEmailsMap();
  recordOperationLog(
    'account-intake/proxies/save',
    saved.id,
    `保存上号代理：${saved.protocol}://${intakeProxyEndpoint(saved)}`,
    'ok',
    '',
    '',
  );
  return { item: intakeProxyView(saved, bound[saved.id]) };
}

export function handleIntakeProxiesDelete(payload: unknown): Record<string, unknown> {
  const req = parsePayload<{ id?: string }>(payload);
  const id = String(req.id ?? '').trim();
  if (!id) throw new Error('代理 ID 不能为空');
  const deleted = docDelete(id, COLLECTION_INTAKE_PROXIES);
  if (deleted) {
    for (const a of loadAssignmentsRaw()) {
      if (String(a.proxyId ?? '').trim() === id) {
        a.proxyId = '';
        a.updatedAt = nowUnixMs();
        docPut(intakeAssignmentKey(a.groupId, a.email), a, COLLECTION_INTAKE_ASSIGNMENTS);
      }
    }
  }
  recordOperationLog(
    'account-intake/proxies/delete',
    id,
    deleted ? '删除上号代理' : '删除上号代理（目标已不存在）',
    deleted ? 'ok' : 'warn',
    '',
    '',
  );
  return { ok: true, deleted };
}

export function handleIntakeProxiesStatus(payload: unknown): Record<string, unknown> {
  const req = parsePayload<{ id?: string; status?: string; reason?: string }>(payload);
  const id = String(req.id ?? '').trim();
  if (!id) throw new Error('代理 ID 不能为空');
  const normStatus = normalizeIntakeProxyStatus(req.status);
  const doc = loadIntakeProxyDoc(id);
  if (!doc) throw new Error('上号代理不存在');
  doc.status = normStatus;
  if (normStatus === INTAKE_PROXY_STATUS_OCCUPIED) {
    if (String(req.reason ?? '').trim()) {
      doc.statusReason = String(req.reason).trim();
    } else if (!String(doc.statusReason ?? '').trim()) {
      doc.statusReason = '手动标记已占用';
    }
  } else {
    doc.statusReason = '';
  }
  const saved = saveIntakeProxyDoc(doc);
  const bound = intakeProxyBoundEmailsMap();
  const summary =
    saved.status === INTAKE_PROXY_STATUS_OCCUPIED
      ? `上号代理标记为已占用：${intakeProxyEndpoint(saved)}`
      : `上号代理标记为可用：${intakeProxyEndpoint(saved)}`;
  recordOperationLog('account-intake/proxies/status', saved.id, summary, 'ok', '', '');
  return { item: intakeProxyView(saved, bound[saved.id]) };
}

export function markIntakeProxyOccupied(proxyId: string, reason: string): IntakeProxyDoc | null {
  const id = String(proxyId ?? '').trim();
  if (!id) return null;
  const doc = loadIntakeProxyDoc(id);
  if (!doc) return null;
  const r = String(reason ?? '').trim();
  if (doc.status === INTAKE_PROXY_STATUS_OCCUPIED && (!r || doc.statusReason === r)) {
    return doc;
  }
  doc.status = INTAKE_PROXY_STATUS_OCCUPIED;
  if (r) doc.statusReason = r;
  return saveIntakeProxyDoc(doc);
}

export function selectAvailableIntakeProxy(
  proxies: IntakeProxyDoc[],
  assignments: IntakeAssignmentDoc[],
  excludeIds: Set<string>,
  excludeHosts: Set<string>,
): IntakeProxyDoc | null {
  const boundProxyIds = new Set<string>();
  for (const a of assignments) {
    if (!a.enabled) continue;
    const pid = String(a.proxyId ?? '').trim();
    if (pid) boundProxyIds.add(pid);
  }
  const occupiedHosts = new Set<string>();
  for (const host of excludeHosts) {
    const h = host.trim().toLowerCase();
    if (h) occupiedHosts.add(h);
  }
  for (const p of proxies) {
    if (effectiveIntakeProxyStatus(p.status) === INTAKE_PROXY_STATUS_OCCUPIED) {
      const h = String(p.host ?? '').trim().toLowerCase();
      if (h) occupiedHosts.add(h);
    }
  }
  const isEligible = (p: IntakeProxyDoc, avoidOccupiedHosts: boolean): boolean => {
    if (!p.enabled || effectiveIntakeProxyStatus(p.status) !== INTAKE_PROXY_STATUS_AVAILABLE) return false;
    if (!intakeProxyURL(p)) return false;
    if (excludeIds.has(p.id)) return false;
    if (boundProxyIds.has(p.id)) return false;
    const host = String(p.host ?? '').trim().toLowerCase();
    if (avoidOccupiedHosts) {
      if (occupiedHosts.has(host)) return false;
    } else if (excludeHosts.has(host)) {
      return false;
    }
    return true;
  };
  for (const p of proxies) {
    if (isEligible(p, true)) return p;
  }
  for (const p of proxies) {
    if (isEligible(p, false)) return p;
  }
  return null;
}

export function reassignIntakeProxyForEmail(
  siteId: string,
  email: string,
  failedProxyId: string,
  reason: string,
  excludeIds = new Set<string>(),
  excludeHosts = new Set<string>(),
): IntakeProxyDoc | null {
  const sId = siteId.trim();
  const em = normalizeIntakeEmail(email);
  const fPid = failedProxyId.trim();
  if (!sId || !em) return null;

  const proxies = loadIntakeProxyDocs();
  const assignments = loadAssignmentsRaw();
  let failedEndpoint = fPid;
  if (fPid) {
    excludeIds.add(fPid);
    for (const p of proxies) {
      if (p.id === fPid) {
        failedEndpoint = intakeProxyEndpoint(p);
        const h = String(p.host ?? '').trim().toLowerCase();
        if (h) excludeHosts.add(h);
        break;
      }
    }
  }
  const nextProxy = selectAvailableIntakeProxy(proxies, assignments, excludeIds, excludeHosts);
  if (!nextProxy) return null;

  let updatedCount = 0;
  for (const a of assignments) {
    if (!a.enabled || String(a.siteAccountId ?? '').trim() !== sId || normalizeIntakeEmail(a.email) !== em) {
      continue;
    }
    a.proxyId = nextProxy.id;
    a.updatedAt = nowUnixMs();
    docPut(intakeAssignmentKey(a.groupId, a.email), a, COLLECTION_INTAKE_ASSIGNMENTS);
    updatedCount++;
  }
  if (updatedCount === 0) return null;

  const msg = String(reason ?? '').trim()
    ? `代理 ${failedEndpoint} 不可用（${String(reason).trim()}），已自动切换为 ${intakeProxyEndpoint(nextProxy)}`
    : `代理 ${failedEndpoint} 已被占用，已自动切换为 ${intakeProxyEndpoint(nextProxy)}`;
  recordOperationLog('account-intake/proxies/switch', em, msg, 'ok', '', '');
  return nextProxy;
}

export function ensureAvailableProxiesForSite(siteId: string): void {
  const sId = siteId.trim();
  if (!sId) return;
  const assignments = loadAssignmentsRaw();
  const pushDocs = docList<IntakePushDoc>(COLLECTION_INTAKE_PUSHES);
  const proxyDocs = loadIntakeProxyDocs();
  const pushes = new Map<string, IntakePushDoc>();
  for (const p of pushDocs) pushes.set(p.key, p);
  const proxiesById = new Map<string, IntakeProxyDoc>();
  for (const p of proxyDocs) proxiesById.set(p.id, p);

  const seen = new Set<string>();
  for (const a of assignments) {
    if (!a.enabled || String(a.siteAccountId ?? '').trim() !== sId) continue;
    const email = normalizeIntakeEmail(a.email);
    if (!email || seen.has(email)) continue;
    seen.add(email);

    const push = pushes.get(intakePushKey(sId, email));
    if (
      push &&
      (push.status === INTAKE_PUSH_STATUS_PUSHED ||
        push.status === INTAKE_PUSH_STATUS_QUEUED ||
        push.status === INTAKE_PUSH_STATUS_PENDING)
    ) {
      continue;
    }
    const pid = String(a.proxyId ?? '').trim();
    if (!pid) continue;
    const proxyDoc = proxiesById.get(pid);
    if (proxyDoc && proxyDoc.enabled && effectiveIntakeProxyStatus(proxyDoc.status) === INTAKE_PROXY_STATUS_AVAILABLE) {
      continue;
    }
    let reason = '已占用';
    if (!proxyDoc) reason = '不存在';
    else if (!proxyDoc.enabled) reason = '已停用';
    else if (String(proxyDoc.statusReason ?? '').trim()) reason = String(proxyDoc.statusReason).trim();
    try {
      reassignIntakeProxyForEmail(sId, email, pid, reason);
    } catch {
      // ignore fallback failure
    }
  }
}
