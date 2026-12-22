import {
  runtimeSleep,
  type ProtocolClientHandle,
} from '@am/compat';
import { errorMessage } from '../runtime.ts';
import {
  ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED,
  extractGoogleInitDataArray,
  GOOGLE_FAMILY_EMAIL_TEXT_RE,
  GOOGLE_PROTOCOL_MAIL_BASE_URL,
  GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL,
  protocolIsAuthRedirect,
  protocolNavigate,
  stripSimpleHTMLTags,
} from './protocol_client.ts';

export const ERR_GOOGLE_GMAIL_BANNED = new Error('账号 Gmail 服务已被 Google 封禁');
export const ERR_GOOGLE_NO_PENDING_FAMILY_INVITATION = new Error('待接受家庭邀请列表未找到对应邀请');

const GOOGLE_PROTOCOL_GMAIL_POLL_ATTEMPTS = 4;
const GOOGLE_PROTOCOL_GMAIL_POLL_INTERVAL_MS = 3_000;
const GOOGLE_PROTOCOL_PENDING_INVITE_POLL_ATTEMPTS = 2;
const GOOGLE_PROTOCOL_PENDING_INVITE_POLL_INTERVAL_MS = 2_000;

export class GoogleFamilyInviteRef {
  token: string;
  isPendingToken: boolean;
  managerEmail: string;

  constructor(params: { token?: string; isPendingToken?: boolean; managerEmail?: string } = {}) {
    this.token = String(params.token ?? '');
    this.isPendingToken = Boolean(params.isPendingToken);
    this.managerEmail = String(params.managerEmail ?? '');
  }

  valid(): boolean {
    return this.token.trim() !== '';
  }

  joinPath(): string {
    const token = this.token.trim();
    if (!token) return '';
    return this.isPendingToken ? `/family/join/t/${token}` : `/family/join/${token}`;
  }

  joinURL(baseURL: string): string {
    const path = this.joinPath();
    if (!path) return '';
    return `${String(baseURL ?? '').replace(/\/+$/, '')}${path}`;
  }

  sz903dPayload(familyHeader: unknown[]): unknown[] {
    const token = this.token.trim();
    if (this.isPendingToken) {
      return [familyHeader, null, null, null, token];
    }
    return [familyHeader, token, null, null, null, true];
  }
}

function googleProtocolBaseHost(rawBase: string): string {
  try {
    return new URL(String(rawBase ?? '').trim()).hostname.trim().toLowerCase();
  } catch {
    return '';
  }
}

function isGoogleAccountsOrMyAccountHost(host: string): { isAccounts: boolean; isMyAccount: boolean } {
  const h = String(host ?? '').trim().toLowerCase();
  if (!h) return { isAccounts: false, isMyAccount: false };
  const isAccounts =
    h === 'accounts.google.com' || h === googleProtocolBaseHost(GOOGLE_PROTOCOL_MAIL_BASE_URL);
  const isMyAccount =
    h === 'myaccount.google.com' || h === googleProtocolBaseHost(GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL);
  return { isAccounts, isMyAccount };
}

export function isGoogleGmailBannedURL(rawURL: string): boolean {
  const trimmed = String(rawURL ?? '').trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  const { isAccounts, isMyAccount } = isGoogleAccountsOrMyAccountHost(parsed.hostname);
  const path = parsed.pathname.trim().replace(/\/+$/, '').toLowerCase();
  if (isAccounts && path.includes('/info/servicerestricted')) {
    return true;
  }
  if (isMyAccount && (path.endsWith('/restrictions/54') || path.includes('/restrictions/54/'))) {
    return true;
  }
  return false;
}

export function isGoogleGmailBannedResponse(rawURL: string, rawHTML: string): boolean {
  if (isGoogleGmailBannedURL(rawURL)) return true;
  let parsed: URL;
  try {
    parsed = new URL(String(rawURL ?? '').trim());
  } catch {
    return false;
  }
  const { isMyAccount } = isGoogleAccountsOrMyAccountHost(parsed.hostname);
  const path = parsed.pathname.trim().toLowerCase();
  if (isMyAccount && path.includes('/restrictions/')) {
    try {
      const ds0 = extractGoogleInitDataArray(rawHTML, 'ds:0');
      if (ds0.trim().startsWith('[[54,') || ds0.includes('"Gmail"')) {
        return true;
      }
    } catch {
      // ignore missing ds:0
    }
  }
  return false;
}

export function protocolExtractFamilyInviteRefFromURL(rawURL: string): GoogleFamilyInviteRef {
  const trimmed = String(rawURL ?? '').trim();
  if (!trimmed) return new GoogleFamilyInviteRef();
  const candidates = [trimmed];
  try {
    const decoded = decodeURIComponent(trimmed.replace(/\+/g, ' '));
    if (decoded !== trimmed) candidates.unshift(decoded);
  } catch {
    // keep raw trimmed
  }
  for (const candidate of candidates) {
    const m = /\/(?:join\/promo|family\/join(?:\/error)?)\/t\/([A-Za-z0-9_-]+)/i.exec(candidate);
    if (m && m[1]) {
      return new GoogleFamilyInviteRef({ token: m[1].trim(), isPendingToken: true });
    }
  }
  for (const candidate of candidates) {
    const m = /\/(?:join\/promo|family\/join(?:\/error)?)\/([A-Za-z0-9_-]+)/i.exec(candidate);
    if (m && m[1]) {
      const tok = m[1].trim();
      const lower = tok.toLowerCase();
      if (!tok || lower === 't' || lower === 'error' || lower === 'success') {
        continue;
      }
      return new GoogleFamilyInviteRef({ token: tok, isPendingToken: false });
    }
  }
  return new GoogleFamilyInviteRef();
}

export function protocolExtractFamilyInviteTokenFromURL(rawURL: string): string {
  return protocolExtractFamilyInviteRefFromURL(rawURL).token;
}

function extractEmailFromNestedAny(v: unknown): string {
  if (typeof v === 'string') {
    const trimmed = v.trim().toLowerCase();
    if (trimmed.includes('@') && !/[\s/\\]/.test(trimmed)) {
      return trimmed;
    }
    return '';
  }
  if (Array.isArray(v)) {
    for (const item of v) {
      const email = extractEmailFromNestedAny(item);
      if (email) return email;
    }
  }
  return '';
}

function decodeHtmlEntitiesMinimal(raw: string): string {
  return String(raw ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'");
}

export function parseGooglePendingFamilyInvitations(rawHTML: string): GoogleFamilyInviteRef[] {
  const invites: GoogleFamilyInviteRef[] = [];
  const seen = new Set<string>();

  try {
    const ds0 = extractGoogleInitDataArray(rawHTML, 'ds:0');
    const root = JSON.parse(ds0);
    if (Array.isArray(root) && root.length >= 2 && Array.isArray(root[1])) {
      for (const entry of root[1]) {
        if (!Array.isArray(entry) || entry.length === 0) continue;
        const inv = entry[0];
        if (!Array.isArray(inv) || inv.length < 3) continue;
        let managerEmail = '';
        const profile = inv[2];
        if (Array.isArray(profile)) {
          if (profile.length > 3 && typeof profile[3] === 'string' && profile[3].includes('@')) {
            managerEmail = profile[3].trim().toLowerCase();
          }
          if (!managerEmail) {
            managerEmail = extractEmailFromNestedAny(profile);
          }
        }
        if (!managerEmail && inv.length > 9) {
          managerEmail = extractEmailFromNestedAny(inv[9]);
        }
        let token = '';
        if (inv.length > 10 && typeof inv[10] === 'string') {
          token = inv[10].trim();
        }
        if (!token) {
          for (let i = inv.length - 1; i >= 3; i--) {
            const s = inv[i];
            if (typeof s !== 'string') continue;
            const trimmed = s.trim();
            if (trimmed.length >= 12 && !/[\s@/]/.test(trimmed) && trimmed.toLowerCase() !== 'googleaccount') {
              token = trimmed;
              break;
            }
          }
        }
        if (!token || seen.has(token)) continue;
        seen.add(token);
        invites.push(
          new GoogleFamilyInviteRef({
            token,
            isPendingToken: true,
            managerEmail,
          }),
        );
      }
    }
  } catch {
    // ignore and fallback to regex on raw HTML
  }

  if (invites.length === 0) {
    const unescaped = decodeHtmlEntitiesMinimal(rawHTML);
    const re = /\/(?:join\/promo|family\/join(?:\/error)?)\/t\/([A-Za-z0-9_-]+)/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(unescaped)) !== null && invites.length < 10) {
      const token = (m[1] ?? '').trim();
      if (!token || seen.has(token)) continue;
      seen.add(token);
      invites.push(new GoogleFamilyInviteRef({ token, isPendingToken: true }));
    }
  }
  return invites;
}

export function protocolFindFamilyInviteFromPendingInvitations(
  client: ProtocolClientHandle,
  managerEmail: string,
): GoogleFamilyInviteRef {
  const managerLower = String(managerEmail ?? '').trim().toLowerCase();
  const pendingURL = `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '')}/family/pendinginvitations`;

  for (let attempt = 0; attempt < GOOGLE_PROTOCOL_PENDING_INVITE_POLL_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      runtimeSleep(GOOGLE_PROTOCOL_PENDING_INVITE_POLL_INTERVAL_MS);
    }
    let resp;
    try {
      resp = protocolNavigate(client, pendingURL);
    } catch (err) {
      throw new Error(`协议打开待接受家庭邀请页失败: ${errorMessage(err)}`);
    }
    if (protocolIsAuthRedirect(resp.finalUrl) || resp.status === 401 || resp.status === 403) {
      throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
    }
    if (resp.status < 200 || resp.status >= 300) continue;

    const invites = parseGooglePendingFamilyInvitations(resp.text());
    if (invites.length === 0) continue;
    if (!managerLower) return invites[0];

    for (const inv of invites) {
      if (inv.managerEmail.trim().toLowerCase() === managerLower) {
        return inv;
      }
    }
    if (invites.length === 1 && !invites[0].managerEmail.trim()) {
      invites[0].managerEmail = managerLower;
      return invites[0];
    }
  }
  throw ERR_GOOGLE_NO_PENDING_FAMILY_INVITATION;
}

export function protocolExtractGmailIK(rawHTML: string): string {
  const globalsMatch = /var\s+GLOBALS\s*=\s*\[([^\n]{1,600})/.exec(rawHTML);
  if (globalsMatch) {
    const parts = globalsMatch[1].split(',');
    if (parts.length > 9) {
      const ik = parts[9].trim().replace(/^["']|["']$/g, '');
      if (ik) return ik;
    }
  }
  const ikMatch = /"ik"\s*:\s*"([a-f0-9]+)"/.exec(rawHTML);
  return ikMatch ? ikMatch[1].trim() : '';
}

export function protocolCollectCandidateGmailMsgIDs(rawHTML: string, limit = 12): string[] {
  const cap = limit > 0 ? limit : 12;
  const allMatches = rawHTML.match(/msg-f:\d+/g) ?? [];
  const seen = new Set<string>();
  const prioritized: string[] = [];
  const others: string[] = [];
  const lowerHTML = rawHTML.toLowerCase();

  for (const id of allMatches) {
    if (prioritized.length + others.length >= cap * 3) break;
    if (seen.has(id)) continue;
    seen.add(id);
    const pos = rawHTML.indexOf(id);
    let isFamilyNear = false;
    if (pos >= 0) {
      const end = Math.min(pos + 600, lowerHTML.length);
      const win = lowerHTML.slice(pos, end);
      if (win.includes('families-noreply@google.com') || win.includes('families')) {
        isFamilyNear = true;
      }
    }
    if (isFamilyNear) {
      prioritized.push(id);
    } else {
      others.push(id);
    }
  }
  return [...prioritized, ...others].slice(0, cap);
}

export function protocolExtractGmailInviteCTAURL(rawHTML: string): string {
  const re = /<a[^>]*style="[^"]*background[^"]*"[^>]*href="([^"]+)"|<a[^>]*href="([^"]+)"[^>]*style="[^"]*background[^"]*"/gi;
  let m: RegExpExecArray | null;
  let count = 0;
  while ((m = re.exec(rawHTML)) !== null && count < 5) {
    count++;
    let candidate = String(m[1] ?? '').trim();
    if (!candidate && m[2]) candidate = m[2].trim();
    if (!candidate) continue;
    candidate = decodeHtmlEntitiesMinimal(candidate).trim();
    if (/^https?:\/\//i.test(candidate)) return candidate;
  }
  return '';
}

function protocolDetectManagerEmailFromInviteBody(rawHTML: string, memberLower: string): string {
  const stripped = stripSimpleHTMLTags(rawHTML);
  const re = new RegExp(GOOGLE_FAMILY_EMAIL_TEXT_RE.source, 'gi');
  const matches = stripped.match(re) ?? [];
  for (const candidate of matches.slice(0, 30)) {
    const lower = candidate.trim().toLowerCase();
    if (!lower || lower === memberLower || lower.includes('noreply@') || lower.endsWith('@google.com')) {
      continue;
    }
    return lower;
  }
  return '';
}

function protocolResolveInviteRefFromCTA(
  client: ProtocolClientHandle,
  ctaURL: string,
): GoogleFamilyInviteRef {
  const direct = protocolExtractFamilyInviteRefFromURL(ctaURL);
  if (direct.valid()) return direct;

  let current = ctaURL;
  for (let hop = 0; hop < 5; hop++) {
    const resp = client.request({
      kind: 'document',
      method: 'GET',
      url: current,
      followRedirects: false,
    });
    const loc = String(resp.headers['location'] ?? resp.headers['Location'] ?? '').trim();
    if (!loc) {
      const fromURL = protocolExtractFamilyInviteRefFromURL(resp.finalUrl);
      if (fromURL.valid()) return fromURL;
      break;
    }
    const fromLoc = protocolExtractFamilyInviteRefFromURL(loc);
    if (fromLoc.valid()) return fromLoc;
    try {
      current = new URL(loc, current).toString();
    } catch {
      break;
    }
  }
  throw new Error('未从邀请链接重定向中提取到家庭加入 token');
}

export function protocolFindFamilyInviteFromGmail(
  client: ProtocolClientHandle,
  managerEmail: string,
  memberEmail: string,
): { invite: GoogleFamilyInviteRef; detectedManager: string } {
  const managerLower = String(managerEmail ?? '').trim().toLowerCase();
  const memberLower = String(memberEmail ?? '').trim().toLowerCase();
  const mailBase = GOOGLE_PROTOCOL_MAIL_BASE_URL.replace(/\/+$/, '');

  for (let attempt = 0; attempt < GOOGLE_PROTOCOL_GMAIL_POLL_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      runtimeSleep(GOOGLE_PROTOCOL_GMAIL_POLL_INTERVAL_MS);
    }
    const inboxURL = `${mailBase}/mail/u/0/`;
    let resp;
    try {
      resp = protocolNavigate(client, inboxURL);
    } catch (err) {
      throw new Error(`协议打开子号 Gmail 收件箱失败: ${errorMessage(err)}`);
    }
    const inboxHTML = resp.text();
    if (isGoogleGmailBannedResponse(resp.finalUrl, inboxHTML)) {
      throw ERR_GOOGLE_GMAIL_BANNED;
    }
    if (protocolIsAuthRedirect(resp.finalUrl) || resp.status === 401 || resp.status === 403) {
      throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
    }
    if (resp.status < 200 || resp.status >= 300) continue;

    const ik = protocolExtractGmailIK(inboxHTML);
    if (!ik) continue;
    const msgIDs = protocolCollectCandidateGmailMsgIDs(inboxHTML, 10);
    for (const msgID of msgIDs) {
      const ptURL = `${mailBase}/mail/u/0/?ui=2&ik=${encodeURIComponent(ik)}&view=pt&search=all&permmsgid=${encodeURIComponent(
        msgID,
      )}&simpl=${encodeURIComponent(msgID)}`;
      let ptResp;
      try {
        ptResp = protocolNavigate(client, ptURL);
      } catch {
        continue;
      }
      if (ptResp.status !== 200 || protocolIsAuthRedirect(ptResp.finalUrl)) continue;
      const ptBody = ptResp.text();
      const lowerBody = ptBody.toLowerCase();
      if (!lowerBody.includes('families-noreply@google.com')) continue;
      if (managerLower && !lowerBody.includes(managerLower)) continue;

      const ctaURL = protocolExtractGmailInviteCTAURL(ptBody);
      if (!ctaURL) continue;
      let resolved: GoogleFamilyInviteRef;
      try {
        resolved = protocolResolveInviteRefFromCTA(client, ctaURL);
      } catch {
        continue;
      }
      if (!resolved.valid()) continue;

      let detected = managerLower;
      if (!detected) {
        detected = protocolDetectManagerEmailFromInviteBody(ptBody, memberLower);
      }
      resolved.managerEmail = detected;
      return { invite: resolved, detectedManager: detected };
    }
  }
  throw new Error('HTTP 协议未在子号 Gmail 收件箱首页找到家庭邀请邮件');
}
