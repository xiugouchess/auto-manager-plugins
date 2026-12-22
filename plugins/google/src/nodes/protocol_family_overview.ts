import type { ProtocolClientHandle } from '@am/compat';
import {
  ACCOUNT_FAMILY_PLAN_NONE,
  ACCOUNT_FAMILY_PLAN_PRO,
  ACCOUNT_FAMILY_PLAN_STORAGE,
  ACCOUNT_FAMILY_PLAN_ULTRA,
  ACCOUNT_FAMILY_PLAN_UNKNOWN,
  ACCOUNT_FAMILY_ROLE_MANAGER,
  ACCOUNT_FAMILY_ROLE_MEMBER,
  ACCOUNT_FAMILY_ROLE_UNJOINED,
  MAX_FAMILY_MEMBER_COUNT,
} from '../contract.ts';
import { lookupCountry, normalizeISO2 } from '../country.ts';
import { errorMessage, updateGoogleFamilyStateByEmail } from '../runtime.ts';
import {
  decodeSimpleHTMLEntities,
  ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED,
  extractGoogleInitDataArray,
  extractGoogleWizPageContext,
  GOOGLE_FAMILY_EMAIL_TEXT_RE,
  GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL,
  GOOGLE_PROTOCOL_ONE_BASE_URL,
  GOOGLE_PROTOCOL_PLAY_BASE_URL,
  GoogleBatchExecuteError,
  googleDeviceJSONInt,
  googleProtocolBatchExecute,
  googleProtocolBatchExecuteAt,
  googleProtocolFamilyAPIHeader,
  isWizValidForWrite,
  protocolIsAuthRedirect,
  protocolNavigate,
  stripSimpleHTMLTags,
  type GoogleWizPageContext,
} from './protocol_client.ts';
import {
  GoogleFamilyInviteRef,
  protocolFindFamilyInviteFromGmail,
  protocolFindFamilyInviteFromPendingInvitations,
  protocolExtractFamilyInviteRefFromURL,
} from './protocol_family_gmail.ts';

export const GOOGLE_FAMILY_PAGE = {
  UNKNOWN: '',
  UNJOINED: 'unjoined',
  MANAGER: 'manager',
  MEMBER: 'member',
} as const;
export type GoogleFamilyDetailsKind = (typeof GOOGLE_FAMILY_PAGE)[keyof typeof GOOGLE_FAMILY_PAGE];

export const GOOGLE_FAMILY_LINK_KIND = {
  JOINED: 'member',
  INVITATION: 'invitation',
} as const;
export type GoogleFamilyMemberLinkKind =
  (typeof GOOGLE_FAMILY_LINK_KIND)[keyof typeof GOOGLE_FAMILY_LINK_KIND];

export interface GoogleFamilyMemberLink {
  kind: GoogleFamilyMemberLinkKind;
  id: string;
  detailUrl: string;
  removeUrl: string;
}

export interface GoogleProtocolFamilyMemberEntry {
  kind: GoogleFamilyMemberLinkKind;
  id: string;
  email: string;
  isManager: boolean;
}

export interface GoogleProtocolFamilyOverview {
  kind: GoogleFamilyDetailsKind;
  managerEmail: string;
  googleOneShared: boolean;
  remainingSlots: number;
  memberCount: number;
  members: GoogleProtocolFamilyMemberEntry[];
  links: GoogleFamilyMemberLink[];
  wiz: GoogleWizPageContext;
  url: string;
}

export interface GoogleProtocolOnePlanInfo {
  plan: string;
  sku: string;
  storage: string;
  familyShared: boolean;
  sharerEmail: string;
}

export interface FamilyMemberSnapshot {
  kind: 'member' | 'invitation';
  id: string;
  email: string;
  isManager?: boolean;
}

export interface FamilyOverviewSnapshot {
  role: string;
  managerEmail: string;
  googleOneShared: boolean;
  remainingSlots: number;
  memberCount: number;
  members: FamilyMemberSnapshot[];
  familyPlan: string;
  planSku?: string;
  planStorage?: string;
  familyShared?: boolean;
  sharerEmail?: string;
}

export interface FamilyMemberInvitePreflight {
  eligible: boolean;
  inCooldown?: boolean;
  role?: string;
  familyGroup?: string;
  blockReason?: string;
}

export const GOOGLE_BATCH_EXECUTE_FAILED_PRECONDITION = 9;
export const GOOGLE_FAMILY_INVITE_ERR_LIMIT_REACHED = 39;

export const ERR_GOOGLE_FAMILY_CREATE_REDIRECTED_TO_DETAILS = new Error(
  'google family createconfirmation redirected to family details',
);

export class GoogleFamilyInviteLimitError extends Error {
  readonly code: number;
  readonly detail: string;

  constructor(code: number, detail = '') {
    const trimmed = String(detail ?? '').trim();
    super(
      trimmed
        ? `母号已超出 Google 家庭组邀请次数限制，请稍后再试（错误码:${code}，${trimmed}）`
        : `母号已超出 Google 家庭组邀请次数限制，请稍后再试（错误码:${code}）`,
    );
    this.name = 'GoogleFamilyInviteLimitError';
    this.code = code;
    this.detail = trimmed;
  }
}

export function isFamilyInviteLimitError(err: unknown): boolean {
  return err instanceof GoogleFamilyInviteLimitError;
}

export function appendGoogleQueryParam(rawURL: string, key: string, value: string): string {
  try {
    const parsed = new URL(String(rawURL ?? '').trim());
    parsed.searchParams.set(key, value);
    return parsed.toString();
  } catch {
    return rawURL;
  }
}

export function parseGoogleFamilyMemberLinksFromHTML(rawHTML: string): GoogleFamilyMemberLink[] {
  const re = /href="(?:https:\/\/myaccount\.google\.com\/)?(?:\/)?family\/member\/(g|i)\/([^"?#&]+)"/g;
  const links: GoogleFamilyMemberLink[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = re.exec(rawHTML)) !== null) {
    const seg = String(match[1] ?? '').trim().toLowerCase();
    const id = String(match[2] ?? '').trim();
    if (!id) continue;
    const key = `${seg}/${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const kind = seg === 'i' ? GOOGLE_FAMILY_LINK_KIND.INVITATION : GOOGLE_FAMILY_LINK_KIND.JOINED;
    links.push({
      kind,
      id,
      detailUrl: `https://myaccount.google.com/family/member/${seg}/${id}`,
      removeUrl: `https://myaccount.google.com/family/remove/${seg}/${id}`,
    });
  }
  return links;
}

function parseEmailAddressCandidate(raw: string): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  const angle = /<([^>\s]+@[^>\s]+)>/.exec(trimmed);
  const candidate = (angle ? angle[1] : trimmed).trim().toLowerCase();
  if (/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(candidate)) {
    return candidate;
  }
  return '';
}

export function extractGoogleFamilyMemberDetailEmail(
  rawHTML: string,
  pageText: string,
  managerEmail: string,
): string {
  const managerLower = String(managerEmail ?? '').trim().toLowerCase();
  const tagRe = /<p[^>]*class="[^"]*\bhX6Oo\b[^"]*"[^>]*>([^<]+)<\/p>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(rawHTML)) !== null) {
    const email = parseEmailAddressCandidate(m[1]);
    if (email && email !== managerLower) return email;
  }
  const textMatches = String(pageText ?? '').match(new RegExp(GOOGLE_FAMILY_EMAIL_TEXT_RE.source, 'gi')) ?? [];
  for (const cand of textMatches) {
    const email = cand.trim().toLowerCase();
    if (email && email !== managerLower) return email;
  }
  return '';
}

export function extractFamilyMemberEmailFromDetailHTML(rawHTML: string, managerLower: string): string {
  const cleaned = String(rawHTML ?? '').replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const visible = decodeSimpleHTMLEntities(stripSimpleHTMLTags(cleaned));
  const matches = visible.match(new RegExp(GOOGLE_FAMILY_EMAIL_TEXT_RE.source, 'gi')) ?? [];
  for (const cand of matches) {
    const lower = cand.trim().toLowerCase();
    if (!lower || lower === managerLower || lower.includes('noreply@') || lower.endsWith('@google.com')) {
      continue;
    }
    return lower;
  }
  return '';
}

function estimateRemainingFamilySlots(memberCount: number): number {
  const other = Math.max(0, memberCount - 1);
  return Math.max(0, MAX_FAMILY_MEMBER_COUNT - other);
}

export function parseGoogleFamilyRosterArray(
  rawArray: string,
  fallbackManagerEmail: string,
): { members: GoogleProtocolFamilyMemberEntry[]; detectedManager: string; remainingSlots: number } {
  let root: unknown;
  try {
    root = JSON.parse(rawArray);
  } catch {
    return { members: [], detectedManager: '', remainingSlots: -1 };
  }
  if (!Array.isArray(root) || root.length === 0) {
    return { members: [], detectedManager: '', remainingSlots: -1 };
  }
  const remainingSlots = root.length >= 4 ? googleDeviceJSONInt(root[3]) : -1;
  const familyObj = root[0];
  if (!Array.isArray(familyObj) || familyObj.length < 2) {
    return { members: [], detectedManager: '', remainingSlots };
  }
  const memberList = familyObj[1];
  if (!Array.isArray(memberList)) {
    return { members: [], detectedManager: '', remainingSlots };
  }
  const managerLower = String(fallbackManagerEmail ?? '').trim().toLowerCase();
  let detectedManager = '';
  const entries: GoogleProtocolFamilyMemberEntry[] = [];

  for (const item of memberList) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const profile = item[0];
    if (!Array.isArray(profile) || profile.length < 2) continue;
    const oid = typeof profile[1] === 'string' ? profile[1].trim() : '';
    const pendingFlag = item.length >= 3 && item[2] != null ? googleDeviceJSONInt(item[2]) : 0;
    if (!oid || pendingFlag !== 0) continue;

    let email = '';
    if (profile.length >= 6 && typeof profile[5] === 'string') {
      email = profile[5].trim().toLowerCase();
    }
    if (!email) {
      for (const field of profile) {
        if (typeof field === 'string' && field.includes('@')) {
          const parsed = parseEmailAddressCandidate(field);
          if (parsed) {
            email = parsed;
            break;
          }
        }
      }
    }
    const roleCode = googleDeviceJSONInt(item[1]);
    if (roleCode === 1 && email) {
      detectedManager = email;
    }
    const isManager = roleCode === 1 || (managerLower !== '' && email === managerLower);
    entries.push({
      kind: GOOGLE_FAMILY_LINK_KIND.JOINED,
      id: oid,
      email,
      isManager,
    });
  }
  if (!detectedManager && managerLower) {
    detectedManager = managerLower;
  }
  return { members: entries, detectedManager, remainingSlots };
}

export function parseGoogleFamilyInviteDS1WithManager(
  rawHTML: string,
  managerEmail: string,
): { members: GoogleProtocolFamilyMemberEntry[]; detectedManager: string; remainingSlots: number } {
  try {
    const rawArray = extractGoogleInitDataArray(rawHTML, 'ds:1');
    return parseGoogleFamilyRosterArray(rawArray, managerEmail);
  } catch {
    return { members: [], detectedManager: '', remainingSlots: -1 };
  }
}

export function parseGoogleFamilyMemberDetailDS2(
  rawHTML: string,
  fallbackManagerEmail: string,
): { members: GoogleProtocolFamilyMemberEntry[]; detectedManager: string; remainingSlots: number } {
  try {
    const rawArray = extractGoogleInitDataArray(rawHTML, 'ds:2');
    return parseGoogleFamilyRosterArray(rawArray, fallbackManagerEmail);
  } catch {
    return { members: [], detectedManager: '', remainingSlots: -1 };
  }
}

function protocolPopulateFamilyOverviewFromMemberDetail(
  client: ProtocolClientHandle,
  overview: GoogleProtocolFamilyOverview,
  fallbackManagerEmail: string,
): void {
  for (const link of overview.links) {
    if (link.kind !== GOOGLE_FAMILY_LINK_KIND.JOINED || !link.detailUrl.trim()) continue;
    let targetURL = link.detailUrl;
    const baseMyAcc: string = GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL;
    if (targetURL.startsWith('https://myaccount.google.com') && baseMyAcc !== 'https://myaccount.google.com') {
      targetURL = baseMyAcc.replace(/\/+$/, '') + targetURL.slice('https://myaccount.google.com'.length);
    }
    targetURL = appendGoogleQueryParam(targetURL, 'hl', 'en');
    let resp;
    try {
      resp = protocolNavigate(client, targetURL);
    } catch {
      return;
    }
    if (resp.status !== 200 || protocolIsAuthRedirect(resp.finalUrl)) return;
    const { members, detectedManager, remainingSlots } = parseGoogleFamilyMemberDetailDS2(
      resp.text(),
      fallbackManagerEmail,
    );
    if (detectedManager) overview.managerEmail = detectedManager;
    if (members.length > 0) {
      overview.members = members;
      overview.memberCount = members.length;
    }
    if (remainingSlots >= 0 && overview.remainingSlots === 0) {
      overview.remainingSlots = remainingSlots;
    }
    return;
  }
}

export function protocolInspectFamilyOverview(
  client: ProtocolClientHandle,
  accountEmail: string,
): GoogleProtocolFamilyOverview {
  const accountLower = String(accountEmail ?? '').trim().toLowerCase();
  const baseMyAcc = GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '');
  const detailsURL = `${baseMyAcc}/family/details`;

  let resp;
  try {
    resp = protocolNavigate(client, detailsURL);
  } catch (err) {
    throw new Error(`协议打开 Google 家庭详情页失败: ${errorMessage(err)}`);
  }
  if (protocolIsAuthRedirect(resp.finalUrl) || resp.status === 401 || resp.status === 403) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`协议打开 Google 家庭详情页返回异常状态: HTTP ${resp.status}`);
  }

  const body = resp.text();
  const links = parseGoogleFamilyMemberLinksFromHTML(body);
  const overview: GoogleProtocolFamilyOverview = {
    kind: GOOGLE_FAMILY_PAGE.UNKNOWN,
    managerEmail: '',
    googleOneShared: body.includes('family/stopgoogleonesharing'),
    remainingSlots: 0,
    memberCount: links.length,
    members: [],
    links,
    wiz: extractGoogleWizPageContext(body),
    url: resp.finalUrl,
  };

  const lowerURL = resp.finalUrl.trim().toLowerCase();
  const hasDelete = body.includes('family/delete');
  const hasLeave = body.includes('family/leave');
  const hasCreate = body.includes('family/create');

  if (lowerURL.includes('/family/create')) {
    overview.kind = GOOGLE_FAMILY_PAGE.UNJOINED;
    return overview;
  }
  if (!hasDelete && !hasLeave && overview.links.length === 0 && hasCreate) {
    overview.kind = GOOGLE_FAMILY_PAGE.UNJOINED;
    return overview;
  }
  if (hasDelete) {
    overview.kind = GOOGLE_FAMILY_PAGE.MANAGER;
    overview.managerEmail = accountLower;
  } else if (hasLeave || overview.links.length > 0) {
    overview.kind = GOOGLE_FAMILY_PAGE.MEMBER;
    protocolPopulateFamilyOverviewFromMemberDetail(client, overview, '');
    return overview;
  } else {
    overview.kind = GOOGLE_FAMILY_PAGE.UNKNOWN;
    return overview;
  }

  const inviteURL = `${baseMyAcc}/family/invitemembers`;
  try {
    const invResp = protocolNavigate(client, inviteURL);
    if (invResp.status === 200 && !protocolIsAuthRedirect(invResp.finalUrl)) {
      const invBody = invResp.text();
      const invWiz = extractGoogleWizPageContext(invBody);
      if (isWizValidForWrite(invWiz)) {
        overview.wiz = invWiz;
      }
      const { members, detectedManager, remainingSlots: dsSlots } = parseGoogleFamilyInviteDS1WithManager(
        invBody,
        accountLower,
      );
      if (detectedManager) overview.managerEmail = detectedManager;
      if (members.length > 0) {
        overview.members = members;
        overview.memberCount = members.length;
      }
      const slotAttr = /data-free-slots-count="(\d+)"/.exec(invBody);
      if (slotAttr) {
        const n = Number.parseInt(slotAttr[1], 10);
        if (Number.isFinite(n) && n >= 0) overview.remainingSlots = n;
      } else if (dsSlots >= 0) {
        overview.remainingSlots = dsSlots;
      } else {
        overview.remainingSlots = estimateRemainingFamilySlots(overview.memberCount);
      }
    } else {
      overview.remainingSlots = estimateRemainingFamilySlots(overview.memberCount);
    }
  } catch {
    overview.remainingSlots = estimateRemainingFamilySlots(overview.memberCount);
  }
  if (overview.members.length === 0) {
    protocolPopulateFamilyOverviewFromMemberDetail(client, overview, accountLower);
  }
  return overview;
}

export function classifyGoogleOnePlanTier(sku: string, tierCode: string): string {
  const skuLower = String(sku ?? '').trim().toLowerCase();
  const tierUpper = String(tierCode ?? '').trim().toUpperCase();
  if (!skuLower && !tierUpper) return ACCOUNT_FAMILY_PLAN_NONE;
  if (tierUpper === 'GEN_AI_PRO' || skuLower === 'g1.ai.pro' || skuLower.includes('ultra')) {
    return ACCOUNT_FAMILY_PLAN_ULTRA;
  }
  if (tierUpper === 'GEN_AI_2_TB' || skuLower.includes('.ai.') || skuLower.includes('gemini')) {
    return ACCOUNT_FAMILY_PLAN_PRO;
  }
  return ACCOUNT_FAMILY_PLAN_STORAGE;
}

export function parseGoogleOneHomeDS2(rawHTML: string): { info: GoogleProtocolOnePlanInfo; ok: boolean } {
  let rawArray: string;
  try {
    rawArray = extractGoogleInitDataArray(rawHTML, 'ds:2');
  } catch {
    return {
      info: { plan: ACCOUNT_FAMILY_PLAN_NONE, sku: '', storage: '', familyShared: false, sharerEmail: '' },
      ok: false,
    };
  }
  let root: unknown;
  try {
    root = JSON.parse(rawArray);
  } catch {
    return {
      info: { plan: ACCOUNT_FAMILY_PLAN_NONE, sku: '', storage: '', familyShared: false, sharerEmail: '' },
      ok: false,
    };
  }
  if (!Array.isArray(root) || root.length === 0) {
    return {
      info: { plan: ACCOUNT_FAMILY_PLAN_NONE, sku: '', storage: '', familyShared: false, sharerEmail: '' },
      ok: false,
    };
  }

  let sku = '';
  let tierCode = '';
  let storage = '';
  if (Array.isArray(root[0]) && root[0].length > 0 && Array.isArray(root[0][0])) {
    const p0 = root[0][0];
    if (p0.length > 0 && typeof p0[0] === 'string') sku = p0[0].trim();
    if (p0.length > 5 && typeof p0[5] === 'string') tierCode = p0[5].trim();
    if (p0.length > 8 && typeof p0[8] === 'string') storage = p0[8].trim();
  }

  const info: GoogleProtocolOnePlanInfo = {
    plan: classifyGoogleOnePlanTier(sku, tierCode),
    sku,
    storage,
    familyShared: false,
    sharerEmail: '',
  };

  if (root.length > 1 && Array.isArray(root[1])) {
    const sharingWrap = root[1];
    if (sharingWrap.length > 0 && Array.isArray(sharingWrap[0]) && sharingWrap[0].length > 0) {
      const sharedSKU = sharingWrap[0][0];
      if (typeof sharedSKU === 'string' && sharedSKU.trim()) {
        info.familyShared = true;
      }
    }
    if (
      sharingWrap.length > 1 &&
      Array.isArray(sharingWrap[1]) &&
      sharingWrap[1].length > 3 &&
      Array.isArray(sharingWrap[1][3])
    ) {
      for (const item of sharingWrap[1][3]) {
        if (!Array.isArray(item) || item.length < 2) continue;
        if (typeof item[1] === 'string') {
          const parsed = parseEmailAddressCandidate(item[1]);
          if (parsed) {
            info.sharerEmail = parsed;
            info.familyShared = true;
            break;
          }
        }
      }
    }
  }
  return { info, ok: true };
}

export function protocolInspectGoogleOnePlan(client: ProtocolClientHandle): GoogleProtocolOnePlanInfo {
  const targetURL = `${GOOGLE_PROTOCOL_ONE_BASE_URL.replace(/\/+$/, '')}/home?hl=en`;
  let resp;
  try {
    resp = protocolNavigate(client, targetURL);
  } catch (err) {
    throw new Error(`协议打开 Google One 首页失败: ${errorMessage(err)}`);
  }
  if (protocolIsAuthRedirect(resp.finalUrl) || resp.status === 401 || resp.status === 403) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`协议打开 Google One 首页返回 HTTP ${resp.status}`);
  }
  const { info, ok } = parseGoogleOneHomeDS2(resp.text());
  if (!ok) {
    throw new Error('未能从 Google One 页面解析 ds:2 套餐数据');
  }
  return info;
}

export function protocolInspectFamilyMemberDetailEmail(
  client: ProtocolClientHandle,
  link: GoogleFamilyMemberLink,
  managerEmail: string,
): { email: string; isSelf: boolean; wiz: GoogleWizPageContext } {
  let targetURL = link.detailUrl;
  const baseMyAcc: string = GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL;
  if (targetURL.startsWith('https://myaccount.google.com') && baseMyAcc !== 'https://myaccount.google.com') {
    targetURL = baseMyAcc.replace(/\/+$/, '') + targetURL.slice('https://myaccount.google.com'.length);
  }
  let resp;
  try {
    resp = protocolNavigate(client, targetURL);
  } catch (err) {
    throw new Error(`协议打开成员详情页失败: ${errorMessage(err)}`);
  }
  if (protocolIsAuthRedirect(resp.finalUrl) || resp.status === 401 || resp.status === 403) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`协议打开成员详情页返回 HTTP ${resp.status}`);
  }
  const body = resp.text();
  const wiz = extractGoogleWizPageContext(body);
  const hasDelete = body.includes('family/delete');
  const hasRemove = body.includes('jsname="AoemZc"');
  const hasCancel = body.includes('jsname="et9Nh"');
  if (hasDelete && !hasRemove && !hasCancel) {
    return { email: String(managerEmail ?? '').trim().toLowerCase(), isSelf: true, wiz };
  }
  const email = extractGoogleFamilyMemberDetailEmail(body, stripSimpleHTMLTags(body), managerEmail);
  const isSelf = email !== '' && email.toLowerCase() === String(managerEmail ?? '').trim().toLowerCase();
  return { email, isSelf, wiz };
}

export function protocolRPCFetchCreateFamilyAuditToken(
  client: ProtocolClientHandle,
): { auditToken: string; wiz: GoogleWizPageContext } {
  const confirmURL = `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '')}/family/createconfirmation`;
  let resp;
  try {
    resp = protocolNavigate(client, confirmURL);
  } catch (err) {
    throw new Error(`协议打开创建家庭确认页失败: ${errorMessage(err)}`);
  }
  if (protocolIsAuthRedirect(resp.finalUrl) || resp.status === 401 || resp.status === 403) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`协议打开创建家庭确认页返回 HTTP ${resp.status}`);
  }
  if (resp.finalUrl.trim().toLowerCase().includes('/family/details')) {
    throw ERR_GOOGLE_FAMILY_CREATE_REDIRECTED_TO_DETAILS;
  }
  const wiz = extractGoogleWizPageContext(resp.text());
  if (!isWizValidForWrite(wiz)) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  const tokenRaw = googleProtocolBatchExecute(
    client,
    wiz,
    '/family/createconfirmation',
    'Wffnob',
    [googleProtocolFamilyAPIHeader()],
    '',
  );
  let tokenResp: unknown;
  try {
    tokenResp = JSON.parse(tokenRaw);
  } catch (err) {
    throw new Error(`解析建组审计令牌响应失败: ${errorMessage(err)}`);
  }
  const auditToken =
    Array.isArray(tokenResp) && tokenResp.length >= 4 && typeof tokenResp[3] === 'string'
      ? tokenResp[3].trim()
      : '';
  if (!auditToken) {
    throw new Error('建组审计令牌响应中未返回有效 token');
  }
  return { auditToken, wiz };
}

export function protocolPreflightFamilyMemberInvite(
  client: ProtocolClientHandle,
  memberEmail: string,
): FamilyMemberInvitePreflight {
  const overview = protocolInspectFamilyOverview(client, memberEmail);
  switch (overview.kind) {
    case GOOGLE_FAMILY_PAGE.MANAGER: {
      const group = (overview.managerEmail || memberEmail || '').trim().toLowerCase();
      return {
        eligible: false,
        role: ACCOUNT_FAMILY_ROLE_MANAGER,
        familyGroup: group,
        blockReason: group
          ? `协议预检：该账号已是家庭管理员（${group}），拒绝邀请以防浪费名额`
          : '协议预检：该账号已是家庭管理员，拒绝邀请以防浪费名额',
      };
    }
    case GOOGLE_FAMILY_PAGE.MEMBER: {
      const group = (overview.managerEmail || '').trim().toLowerCase();
      return {
        eligible: false,
        role: ACCOUNT_FAMILY_ROLE_MEMBER,
        familyGroup: group,
        blockReason: group
          ? `协议预检：该账号已加入家庭组（${group}），拒绝邀请以防浪费名额`
          : '协议预检：该账号已加入其他家庭组，拒绝邀请以防浪费名额',
      };
    }
    case GOOGLE_FAMILY_PAGE.UNJOINED:
      break;
    default:
      throw new Error(`协议预检未能识别账号 ${memberEmail} 的家庭状态（${overview.url}）`);
  }

  try {
    protocolRPCFetchCreateFamilyAuditToken(client);
  } catch (err) {
    if (err === ERR_GOOGLE_FAMILY_CREATE_REDIRECTED_TO_DETAILS) {
      return {
        eligible: false,
        role: ACCOUNT_FAMILY_ROLE_MEMBER,
        blockReason: '协议预检：该账号已在家庭组中，拒绝邀请以防浪费名额',
      };
    }
    if (err instanceof GoogleBatchExecuteError && err.statusCode === GOOGLE_BATCH_EXECUTE_FAILED_PRECONDITION) {
      return {
        eligible: false,
        inCooldown: true,
        role: ACCOUNT_FAMILY_ROLE_UNJOINED,
        blockReason:
          '协议预检：该账号处于 Google 家庭组 12 个月冷却期或不符合加入资格（Wffnob 错误码:9），拒绝邀请以防浪费名额',
      };
    }
    throw err;
  }

  return { eligible: true, role: ACCOUNT_FAMILY_ROLE_UNJOINED };
}

export function protocolRPCCreateFamilyGroup(client: ProtocolClientHandle): void {
  const { auditToken, wiz } = protocolRPCFetchCreateFamilyAuditToken(client);
  if (!wiz.thykhd.trim()) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  const createPayload = [
    googleProtocolFamilyAPIHeader(),
    [auditToken],
    [null, [wiz.thykhd]],
  ];
  googleProtocolBatchExecute(
    client,
    wiz,
    '/family/createconfirmation',
    'c5gch',
    createPayload,
    '',
  );
}

function extractGoogleFamilyInviteErrorCodes(raw: unknown): number[] {
  if (raw == null) return [];
  if (typeof raw === 'number' && Number.isFinite(raw)) return [Math.trunc(raw)];
  if (typeof raw === 'string') {
    const n = Number.parseInt(raw.trim(), 10);
    return Number.isFinite(n) ? [n] : [];
  }
  if (Array.isArray(raw)) {
    const codes: number[] = [];
    for (const item of raw) {
      codes.push(...extractGoogleFamilyInviteErrorCodes(item));
    }
    return codes;
  }
  return [];
}

function formatGoogleFamilyInviteRejectReason(
  rawCode: unknown,
  detail: string,
): { reason: string; isLimit: boolean } {
  const trimmed = String(detail ?? '').trim();
  const codes = extractGoogleFamilyInviteErrorCodes(rawCode);
  for (const code of codes) {
    if (code === GOOGLE_FAMILY_INVITE_ERR_LIMIT_REACHED) {
      return {
        reason: new GoogleFamilyInviteLimitError(GOOGLE_FAMILY_INVITE_ERR_LIMIT_REACHED, trimmed).message,
        isLimit: true,
      };
    }
  }
  if (codes.length === 1) {
    return {
      reason: trimmed
        ? `Google 拒绝发送邀请（错误码:${codes[0]}，${trimmed}）`
        : `Google 拒绝发送邀请（错误码:${codes[0]}）`,
      isLimit: false,
    };
  }
  if (rawCode != null) {
    const codeStr = JSON.stringify(rawCode);
    if (codeStr && codeStr !== 'null' && codeStr !== '[]') {
      return {
        reason: trimmed
          ? `Google 拒绝发送邀请（错误码:${codeStr}，${trimmed}）`
          : `Google 拒绝发送邀请（错误码:${codeStr}）`,
        isLimit: false,
      };
    }
  }
  return {
    reason: trimmed ? `Google 拒绝发送邀请（${trimmed}）` : 'Google 拒绝发送邀请',
    isLimit: false,
  };
}

function parseGoogleFamilyInviteFailedEntries(
  failedList: unknown[],
  detailByEmail?: Record<string, string>,
): {
  rejected: Record<string, string>;
  unattributedReason: string;
  limitErr: GoogleFamilyInviteLimitError | null;
} {
  const rejected: Record<string, string> = {};
  let unattributedReason = '';
  let limitErr: GoogleFamilyInviteLimitError | null = null;

  for (const item of failedList) {
    if (!Array.isArray(item) || item.length === 0) continue;
    const addr = typeof item[0] === 'string' ? item[0].trim().toLowerCase() : '';
    if (addr) {
      const rawCode = item.length >= 2 ? item[1] : undefined;
      const detail = detailByEmail?.[addr] ?? '';
      const { reason, isLimit } = formatGoogleFamilyInviteRejectReason(rawCode, detail);
      rejected[addr] = reason;
      if (isLimit && !limitErr) {
        limitErr = new GoogleFamilyInviteLimitError(GOOGLE_FAMILY_INVITE_ERR_LIMIT_REACHED, detail);
      }
      continue;
    }
    const { reason, isLimit } = formatGoogleFamilyInviteRejectReason(item, '');
    if (!unattributedReason) unattributedReason = reason;
    if (isLimit && !limitErr) {
      limitErr = new GoogleFamilyInviteLimitError(GOOGLE_FAMILY_INVITE_ERR_LIMIT_REACHED);
    }
  }
  return { rejected, unattributedReason, limitErr };
}

export function summarizeGoogleFamilyRejectedInvites(rejected: Record<string, string> | undefined): string {
  if (!rejected) return 'Google 拒绝发送家庭邀请';
  const keys = Object.keys(rejected).sort();
  if (keys.length === 0) return 'Google 拒绝发送家庭邀请';
  return keys.map((addr) => `${addr}: ${rejected[addr]}`).join('; ');
}

export interface GoogleFamilyInvitationCompleteParseResult {
  mounted: boolean;
  rejected: Record<string, string>;
  unattributedReason: string;
  limitErr: GoogleFamilyInviteLimitError | null;
}

export function parseGoogleFamilyInvitationCompleteHTML(
  rawHTML: string,
): GoogleFamilyInvitationCompleteParseResult {
  const res: GoogleFamilyInvitationCompleteParseResult = {
    mounted: false,
    rejected: {},
    unattributedReason: '',
    limitErr: null,
  };
  if (!String(rawHTML ?? '').trim()) return res;

  const cleanBody = rawHTML.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  const detailByEmail: Record<string, string> = {};
  const failedItemRe =
    /<div\b[^>]*\bclass="[^"]*\bmMsbvc\b[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<div\b[^>]*\bclass="[^"]*\bxsr7od\b[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;
  let fm: RegExpExecArray | null;
  while ((fm = failedItemRe.exec(cleanBody)) !== null) {
    const addr = decodeSimpleHTMLEntities(stripSimpleHTMLTags(fm[1])).trim().toLowerCase();
    if (!addr) continue;
    const detailHTML = fm[2].replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, '');
    const detail = decodeSimpleHTMLEntities(stripSimpleHTMLTags(detailHTML))
      .trim()
      .split(/\s+/)
      .join(' ');
    detailByEmail[addr] = detail;
  }

  const cwizTags = cleanBody.match(/<c-wiz\b[^>]*>/gi) ?? [];
  for (const tag of cwizTags) {
    const styleMatch = /\bstyle="([^"]*)"/i.exec(tag);
    if (styleMatch) {
      const lowerStyle = styleMatch[1].toLowerCase();
      if (
        lowerStyle.includes('display: none') ||
        lowerStyle.includes('display:none') ||
        lowerStyle.includes('visibility: hidden') ||
        lowerStyle.includes('visibility:hidden')
      ) {
        continue;
      }
    }
    const rMatch = /\bjsrenderer="([^"]*)"/i.exec(tag);
    const renderer = rMatch ? rMatch[1].trim() : '';
    const dpMatch = /\bdata-p="([^"]*)"/i.exec(tag);
    if (!dpMatch) continue;
    const decoded = decodeSimpleHTMLEntities(dpMatch[1]).trim();
    if (!decoded.startsWith('%.@.')) continue;
    const jsonPayload = `[${decoded.slice('%.@. '.length - 1)}`;
    let dataArr: unknown;
    try {
      dataArr = JSON.parse(jsonPayload);
    } catch {
      continue;
    }
    if (!Array.isArray(dataArr)) continue;
    if (renderer !== 'FQFbvc' && renderer !== 'WRilbc' && dataArr.length < 6) continue;
    res.mounted = true;
    if (dataArr.length > 0 && Array.isArray(dataArr[0]) && dataArr[0].length > 0) {
      const parsed = parseGoogleFamilyInviteFailedEntries(dataArr[0], detailByEmail);
      Object.assign(res.rejected, parsed.rejected);
      if (!res.unattributedReason && parsed.unattributedReason) {
        res.unattributedReason = parsed.unattributedReason;
      }
      if (!res.limitErr && parsed.limitErr) {
        res.limitErr = parsed.limitErr;
      }
    }
  }

  const lowerClean = cleanBody.toLowerCase();
  const hasFailureContainer =
    cleanBody.includes('btFaIb') ||
    cleanBody.includes('Z2xVec') ||
    lowerClean.includes('error_72dp');
  if (!res.mounted) {
    if (
      lowerClean.includes('family/details') ||
      Object.keys(detailByEmail).length > 0 ||
      hasFailureContainer ||
      cleanBody.includes('wt6zvc') ||
      cleanBody.includes('Ld2hnc') ||
      cleanBody.includes('spWqPd')
    ) {
      res.mounted = true;
    }
  }
  if (res.mounted && Object.keys(res.rejected).length === 0 && !res.unattributedReason) {
    if (Object.keys(detailByEmail).length > 0) {
      for (const [addr, detail] of Object.entries(detailByEmail)) {
        res.rejected[addr] = formatGoogleFamilyInviteRejectReason(undefined, detail).reason;
      }
    } else if (hasFailureContainer) {
      if (lowerClean.includes('support.google.com/families/answer/6286986')) {
        const limitErr = new GoogleFamilyInviteLimitError(GOOGLE_FAMILY_INVITE_ERR_LIMIT_REACHED);
        res.unattributedReason = limitErr.message;
        res.limitErr = limitErr;
      } else {
        res.unattributedReason = 'Google 拒绝发送家庭邀请';
      }
    }
  }
  return res;
}

export function protocolRPCInviteFamilyEmails(
  client: ProtocolClientHandle,
  wizInput: GoogleWizPageContext,
  emails: string[],
): { sent: string[]; rejected: Record<string, string>; limitErr?: GoogleFamilyInviteLimitError } {
  if (emails.length === 0) return { sent: [], rejected: {} };
  let wiz = wizInput;
  if (!isWizValidForWrite(wiz)) {
    const invURL = `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '')}/family/invitemembers`;
    let resp;
    try {
      resp = protocolNavigate(client, invURL);
    } catch (err) {
      throw new Error(`协议打开家庭邀请页失败: ${errorMessage(err)}`);
    }
    if (protocolIsAuthRedirect(resp.finalUrl) || resp.status === 401 || resp.status === 403) {
      throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`协议打开家庭邀请页返回 HTTP ${resp.status}`);
    }
    wiz = extractGoogleWizPageContext(resp.text());
  }

  const invitations = emails.map((email) => {
    const normalized = String(email ?? '').trim().toLowerCase();
    return [null, [normalized], null, 3, null, null, null, null, null, 1, normalized];
  });
  const rawResp = googleProtocolBatchExecute(
    client,
    wiz,
    '/family/invitemembers',
    'xN05r',
    [googleProtocolFamilyAPIHeader(), invitations],
    '',
  );

  let respArr: unknown;
  try {
    respArr = JSON.parse(rawResp);
  } catch (err) {
    throw new Error(`解析家庭邀请响应失败: ${errorMessage(err)}`);
  }

  let rejected: Record<string, string> = {};
  let unattributedReason = '';
  let limitErr: GoogleFamilyInviteLimitError | null = null;
  if (Array.isArray(respArr) && respArr.length >= 3 && Array.isArray(respArr[2])) {
    const parsed = parseGoogleFamilyInviteFailedEntries(respArr[2]);
    rejected = parsed.rejected;
    unattributedReason = parsed.unattributedReason;
    limitErr = parsed.limitErr;
  }
  if (unattributedReason && Object.keys(rejected).length === 0) {
    for (const email of emails) {
      rejected[String(email ?? '').trim().toLowerCase()] = unattributedReason;
    }
  }
  const sent: string[] = [];
  for (const email of emails) {
    const normalized = String(email ?? '').trim().toLowerCase();
    if (!(normalized in rejected)) sent.push(normalized);
  }
  if (limitErr) {
    return { sent, rejected, limitErr };
  }
  return { sent, rejected };
}

export function protocolRPCCancelFamilyInvitation(
  client: ProtocolClientHandle,
  wiz: GoogleWizPageContext,
  invitationID: string,
): void {
  const id = String(invitationID ?? '').trim();
  googleProtocolBatchExecute(
    client,
    wiz,
    `/family/member/i/${id}`,
    'fijTGe',
    [googleProtocolFamilyAPIHeader(), id],
    '',
  );
}

export function protocolRPCRemoveFamilyMember(
  client: ProtocolClientHandle,
  wiz: GoogleWizPageContext,
  memberOID: string,
  rapt = '',
): void {
  const oid = String(memberOID ?? '').trim();
  googleProtocolBatchExecute(
    client,
    wiz,
    `/family/remove/g/${oid}`,
    'Csu7b',
    [googleProtocolFamilyAPIHeader(), oid],
    rapt,
  );
}

export function protocolRPCDeleteFamily(
  client: ProtocolClientHandle,
  wiz: GoogleWizPageContext,
  rapt = '',
): void {
  const rawResp = googleProtocolBatchExecute(client, wiz, '/family/delete', 'hQih3e', [], rapt);
  const trimmed = String(rawResp ?? '').trim();
  if (!trimmed || trimmed === '[]' || trimmed === 'null') return;
  let respArr: unknown;
  try {
    respArr = JSON.parse(trimmed);
  } catch {
    return;
  }
  if (Array.isArray(respArr) && respArr.length >= 1) {
    const errCode = googleDeviceJSONInt(respArr[0]);
    if (errCode === 1) {
      throw new Error('无法解散家庭组：请先移除受 Family Link 监管的成员账号');
    }
    if (errCode !== 0) {
      throw new Error(`解散家庭组被 Google 拒绝（错误码 ${errCode}）`);
    }
  }
}

export function protocolRPCAcceptFamilyInvitation(
  client: ProtocolClientHandle,
  invite: GoogleFamilyInviteRef,
): { joined: boolean; rejected: boolean; rejectReason: string } {
  if (!invite.valid()) {
    throw new Error('家庭邀请 token 为空');
  }
  const joinURL = invite.joinURL(GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL);
  let resp;
  try {
    resp = protocolNavigate(client, joinURL);
  } catch (err) {
    throw new Error(`协议打开家庭加入页失败: ${errorMessage(err)}`);
  }
  if (protocolIsAuthRedirect(resp.finalUrl) || resp.status === 401 || resp.status === 403) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`协议打开家庭加入页返回 HTTP ${resp.status}`);
  }
  const lowerFinal = resp.finalUrl.trim().toLowerCase();
  if (lowerFinal.includes('/family/join/error')) {
    return { joined: false, rejected: true, rejectReason: `邀请加入页跳转错误页 (${resp.finalUrl})` };
  }
  if (lowerFinal.includes('/family/join/success')) {
    return { joined: true, rejected: false, rejectReason: '' };
  }

  const wiz = extractGoogleWizPageContext(resp.text());
  const rawResp = googleProtocolBatchExecute(
    client,
    wiz,
    invite.joinPath(),
    'SZ903d',
    invite.sz903dPayload(googleProtocolFamilyAPIHeader()),
    '',
  );
  try {
    const respArr = JSON.parse(rawResp);
    if (Array.isArray(respArr) && respArr.length >= 3) {
      const errCode = googleDeviceJSONInt(respArr[2]);
      if (errCode !== 0) {
        return {
          joined: false,
          rejected: true,
          rejectReason: `Google 拒绝加入家庭组（错误码:${errCode}）`,
        };
      }
    }
  } catch {
    // ignore parse failure on empty success
  }
  return { joined: true, rejected: false, rejectReason: '' };
}

function findPlayRegionFlagISO2(node: unknown): string {
  if (typeof node === 'string') {
    const m = /regionflags\/([a-z]{2})\.png/i.exec(node);
    return m ? normalizeISO2(m[1]) : '';
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      const code = findPlayRegionFlagISO2(child);
      if (code) return code;
    }
  }
  return '';
}

function findSelectedGooglePlayCountryInNode(node: unknown): { iso2: string; found: boolean } {
  if (!Array.isArray(node)) return { iso2: '', found: false };
  if (node.length >= 8) {
    const selText = typeof node[6] === 'string' ? node[6] : '';
    const selBool = node[7] === true;
    if (selText.trim().toLowerCase() === 'selected' && selBool) {
      const code = findPlayRegionFlagISO2(node[2]);
      if (code) return { iso2: code, found: true };
      if (typeof node[0] === 'string') {
        const byName = lookupCountry(node[0].trim());
        if (byName?.iso2) return { iso2: byName.iso2, found: true };
      }
    }
  }
  for (const child of node) {
    const hit = findSelectedGooglePlayCountryInNode(child);
    if (hit.found) return hit;
  }
  return { iso2: '', found: false };
}

export function parseGooglePlayCountrySettingsRPC(rawPayload: string): {
  iso2: string;
  hasProfile: boolean;
} {
  const trimmed = String(rawPayload ?? '').trim();
  if (!trimmed || trimmed === 'null' || trimmed === '[]') {
    return { iso2: '', hasProfile: false };
  }
  let root: unknown;
  try {
    root = JSON.parse(trimmed);
  } catch {
    return { iso2: '', hasProfile: false };
  }
  const hit = findSelectedGooglePlayCountryInNode(root);
  return { iso2: hit.iso2, hasProfile: hit.found };
}

export function protocolInspectGooglePlayRegion(client: ProtocolClientHandle): {
  iso2: string;
  hasProfile: boolean;
} {
  const baseURL = GOOGLE_PROTOCOL_PLAY_BASE_URL.replace(/\/+$/, '');
  let resp;
  try {
    resp = protocolNavigate(client, `${baseURL}/settings?hl=en`);
  } catch (err) {
    throw new Error(`协议打开 Google Play 设置页失败: ${errorMessage(err)}`);
  }
  if (protocolIsAuthRedirect(resp.finalUrl) || resp.status === 401 || resp.status === 403) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`协议打开 Google Play 设置页返回 HTTP ${resp.status}`);
  }
  const wiz = extractGoogleWizPageContext(resp.text());
  if (!isWizValidForWrite(wiz)) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  const cleanEpt = wiz.eptZe.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  if (!cleanEpt || cleanEpt === '_/accountsettingsui') {
    wiz.eptZe = '/_/PlayStoreUi/';
  }
  const rawResp = googleProtocolBatchExecuteAt(client, baseURL, wiz, '/settings', 'H1yFc', [], '');
  return parseGooglePlayCountrySettingsRPC(rawResp);
}

// --- High-level Workbench / Cross-module protocol wrappers (matching Go shared.go) ---

export function inspectFamilyOverview(
  client: ProtocolClientHandle,
  accountEmail: string,
  includePlan = false,
): FamilyOverviewSnapshot {
  const overview = protocolInspectFamilyOverview(client, accountEmail);
  let planInfo: GoogleProtocolOnePlanInfo | null = null;
  if (includePlan) {
    try {
      planInfo = protocolInspectGoogleOnePlan(client);
    } catch {
      planInfo = null;
    }
  }
  let role: string = ACCOUNT_FAMILY_ROLE_UNJOINED;
  if (overview.kind === GOOGLE_FAMILY_PAGE.MANAGER) role = ACCOUNT_FAMILY_ROLE_MANAGER;
  else if (overview.kind === GOOGLE_FAMILY_PAGE.MEMBER) role = ACCOUNT_FAMILY_ROLE_MEMBER;

  const members: FamilyMemberSnapshot[] = [];
  const seenKeys = new Set<string>();
  for (const m of overview.members) {
    const kind = m.kind === GOOGLE_FAMILY_LINK_KIND.INVITATION ? 'invitation' : 'member';
    const seg = kind === 'invitation' ? 'i' : 'g';
    const id = m.id.trim();
    if (id) {
      seenKeys.add(`${seg}:${id}`);
      seenKeys.add(id);
    }
    members.push({ kind, id: m.id, email: m.email, isManager: m.isManager });
  }
  const managerLower = (overview.managerEmail || accountEmail || '').trim().toLowerCase();
  for (const l of overview.links) {
    const id = l.id.trim();
    if (!id) continue;
    const kind = l.kind === GOOGLE_FAMILY_LINK_KIND.INVITATION ? 'invitation' : 'member';
    const seg = kind === 'invitation' ? 'i' : 'g';
    if (seenKeys.has(`${seg}:${id}`) || (seg === 'g' && seenKeys.has(id))) continue;
    seenKeys.add(`${seg}:${id}`);
    let email = '';
    const detailURL = `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '')}/family/member/${seg}/${id}`;
    try {
      const resp = protocolNavigate(client, detailURL);
      if (resp.status === 200 && !protocolIsAuthRedirect(resp.finalUrl)) {
        email = extractFamilyMemberEmailFromDetailHTML(resp.text(), managerLower);
      }
    } catch {
      // ignore
    }
    members.push({ kind, id, email });
  }

  return {
    role,
    managerEmail: overview.managerEmail,
    googleOneShared: overview.googleOneShared,
    remainingSlots: overview.remainingSlots,
    memberCount: overview.memberCount,
    members,
    familyPlan: planInfo?.plan?.trim() || ACCOUNT_FAMILY_PLAN_UNKNOWN,
    planSku: planInfo?.sku,
    planStorage: planInfo?.storage,
    familyShared: planInfo?.familyShared,
    sharerEmail: planInfo?.sharerEmail,
  };
}

export function inspectFamilyOverviewAndPlan(
  client: ProtocolClientHandle,
  accountEmail: string,
): FamilyOverviewSnapshot {
  return inspectFamilyOverview(client, accountEmail, true);
}

export function createFamilyGroupByProtocol(client: ProtocolClientHandle): void {
  protocolRPCCreateFamilyGroup(client);
}

export function inviteFamilyEmailsByProtocol(
  client: ProtocolClientHandle,
  emails: string[],
): { sent: string[]; rejected: Record<string, string>; limitErr?: GoogleFamilyInviteLimitError } {
  return protocolRPCInviteFamilyEmails(
    client,
    { at: '', fSid: '', bl: '', eptZe: '', thykhd: '' },
    emails,
  );
}

export function removeOrCancelFamilyMemberByProtocol(
  client: ProtocolClientHandle,
  kind: string,
  memberId: string,
  rapt = '',
): void {
  const cleanId = String(memberId ?? '').trim();
  if (!cleanId) throw new Error('成员或邀请 ID 不能为空');
  const isInvite = String(kind ?? '').trim().toLowerCase() === 'invitation';
  const targetPath = isInvite ? `/family/member/i/${cleanId}` : `/family/member/g/${cleanId}`;
  const resp = protocolNavigate(client, `${GOOGLE_PROTOCOL_MY_ACCOUNT_BASE_URL.replace(/\/+$/, '')}${targetPath}`);
  if (protocolIsAuthRedirect(resp.finalUrl) || resp.status === 401 || resp.status === 403) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  const wiz = extractGoogleWizPageContext(resp.text());
  if (!isWizValidForWrite(wiz)) {
    throw ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED;
  }
  if (isInvite) {
    protocolRPCCancelFamilyInvitation(client, wiz, cleanId);
  } else {
    protocolRPCRemoveFamilyMember(client, wiz, cleanId, rapt);
  }
}

export function acceptFamilyInvitationFromManagerByProtocol(
  client: ProtocolClientHandle,
  managerEmail: string,
  memberEmail: string,
  inviteLink = '',
): { joined: boolean; rejected: boolean; rejectReason: string } {
  const managerLower = String(managerEmail ?? '').trim().toLowerCase();
  let invite: GoogleFamilyInviteRef;
  const trimmedLink = String(inviteLink ?? '').trim();
  if (trimmedLink) {
    invite = protocolExtractFamilyInviteRefFromURL(trimmedLink);
    if (!invite.valid()) {
      invite = new GoogleFamilyInviteRef({ token: trimmedLink });
    }
  } else {
    try {
      invite = protocolFindFamilyInviteFromPendingInvitations(client, managerLower);
    } catch (err) {
      if (err === ERR_GOOGLE_PROTOCOL_AUTH_REQUIRED) throw err;
      invite = protocolFindFamilyInviteFromGmail(client, managerLower, memberEmail).invite;
    }
  }
  return protocolRPCAcceptFamilyInvitation(client, invite);
}

export function syncGoogleFamilyOverviewPeers(
  selfEmail: string,
  overview: GoogleProtocolFamilyOverview,
  sharedPlan: string,
): void {
  let managerEmail = String(overview.managerEmail ?? '').trim().toLowerCase();
  if (!managerEmail) {
    for (const m of overview.members) {
      if (m.kind === GOOGLE_FAMILY_LINK_KIND.JOINED && m.isManager && m.email) {
        managerEmail = m.email.trim().toLowerCase();
        break;
      }
    }
  }
  const selfLower = String(selfEmail ?? '').trim().toLowerCase();
  for (const m of overview.members) {
    if (m.kind !== GOOGLE_FAMILY_LINK_KIND.JOINED) continue;
    const peerEmail = String(m.email ?? '').trim().toLowerCase();
    if (!peerEmail || peerEmail === selfLower) continue;
    const peerRole =
      m.isManager || (managerEmail && peerEmail === managerEmail)
        ? ACCOUNT_FAMILY_ROLE_MANAGER
        : ACCOUNT_FAMILY_ROLE_MEMBER;
    updateGoogleFamilyStateByEmail(peerEmail, {
      role: peerRole,
      familyGroup: managerEmail,
      plan: sharedPlan,
      recordJoinNowIfMissing: true,
    });
  }
}

