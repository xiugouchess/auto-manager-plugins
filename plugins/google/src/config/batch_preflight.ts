import { AmError } from '@am/sdk';
import {
  POOL,
  findGoogleByEmail,
  listAccounts,
  parseTotpSecret,
} from '@am/compat';
import {
  FAMILY_EXECUTION_RANGE_MEMBER,
  NODE_FILL_IDENTIFIER,
  NODE_FILL_PASSWORD,
  NODE_HANDLE_TWO_FACTOR,
  NODE_OPEN_LOGIN_PAGE,
  WORKFLOW_ANTIGRAVITY_APPEAL,
  WORKFLOW_GEMINI,
  WORKFLOW_MUMU_LOGIN,
  WORKFLOW_WORK_ACCOUNT,
  isGoogleAccountWorkflow,
  isGoogleFamilyWorkflow,
} from '../contract.ts';
import { familyExecutionRange, normalizeGoogleEmail, type ManualAddAccount } from './manual_add_account.ts';
import type { TaskConfig } from './types.ts';

export interface BatchAccountRejected {
  line: number;
  raw: string;
  reason: string;
}

export interface BatchAccountItem {
  line: number;
  raw: string;
  email: string;
  mode: 'inline' | 'pool';
  payload?: ManualAddAccount;
}

export interface BatchAccountPreflightResult {
  total: number;
  valid: BatchAccountItem[];
  rejected?: BatchAccountRejected[];
}

export interface GoogleAccountInput {
  email: string;
  password: string;
  clientId?: string;
  clientSecret?: string;
  token?: string;
  twoFactorSecret?: string;
  twoFactorSource?: string;
  twoFactorUrlHintMissed?: string;
  phoneNumber?: string;
  phoneCodeUrl?: string;
  recoveryEmail?: string;
}

function splitColonImportFields(line: string): string[] {
  const raw = line.split(':');
  if (raw.length <= 1) return raw;
  const parts: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const seg = raw[i];
    const scheme = seg.trim().toLowerCase();
    if ((scheme === 'http' || scheme === 'https') && i + 1 < raw.length && raw[i + 1].startsWith('//')) {
      let merged = `${seg}:${raw[i + 1]}`;
      i++;
      const afterScheme = raw[i].slice(2);
      if (!/[/?#]/.test(afterScheme) && i + 1 < raw.length && startsWithPortDigits(raw[i + 1])) {
        merged += `:${raw[i + 1]}`;
        i++;
      }
      parts.push(merged);
      continue;
    }
    if (scheme === 'otpauth' && i + 1 < raw.length && raw[i + 1].startsWith('//')) {
      let merged = `${seg}:${raw[i + 1]}`;
      i++;
      if (!merged.includes('?') && i + 1 < raw.length && raw[i + 1].includes('?')) {
        merged += `:${raw[i + 1]}`;
        i++;
      }
      parts.push(merged);
      continue;
    }
    parts.push(seg);
  }
  return parts;
}

function startsWithPortDigits(segment: string): boolean {
  if (!segment) return false;
  let digits = 0;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (ch >= '0' && ch <= '9') {
      digits++;
      continue;
    }
    return digits > 0 && digits <= 5 && (ch === '/' || ch === '?' || ch === '#');
  }
  return digits > 0 && digits <= 5;
}

export function splitImportLine(line: string): string[] {
  if (line.includes('----')) return line.split('----');
  if (line.includes('|')) return line.split('|');
  if (line.includes(':')) return splitColonImportFields(line);
  return [line];
}

export function hasImportFieldSeparator(line: string): boolean {
  if (line.includes('----') || line.includes('|')) return true;
  return splitColonImportFields(line).length > 1;
}

function isValidTotpSecretInput(value: string): boolean {
  try {
    const secret = parseTotpSecret(value);
    return secret.length >= 16;
  } catch {
    return false;
  }
}

function normalizeTotpSecret(value: string): string {
  try {
    return parseTotpSecret(value);
  } catch {
    return '';
  }
}

function hasGoogleTwoFactorURLHint(parsed: URL): boolean {
  let combined = `${parsed.hostname}/${parsed.pathname}`.toLowerCase();
  if (combined.includes('2fa') || combined.includes('totp') || combined.includes('authenticator')) {
    return true;
  }
  combined = combined.replace(/[.\-_/]/g, ' ');
  return combined.split(/\s+/).some((w) => w === 'otp');
}

function isGoogleTwoFactorSecret(value: string): boolean {
  const compact = value.replace(/[-\s]+/g, '');
  return compact.length >= 16 && /[a-zA-Z]/.test(compact) && isValidTotpSecretInput(compact);
}

function normalizeURLTwoFactorCandidate(raw: string): { normalized: string; valid: boolean } {
  const trimmed = raw.trim();
  if (!trimmed || !isGoogleTwoFactorSecret(trimmed)) {
    return { normalized: '', valid: false };
  }
  const normalized = normalizeTotpSecret(trimmed);
  if (normalized.length < 16) {
    return { normalized: '', valid: false };
  }
  return { normalized, valid: true };
}

function extractGoogleTwoFactorFromURL(raw: string): { secret: string; source: string; ok: boolean } {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (!lower.startsWith('http://') && !lower.startsWith('https://')) {
    return { secret: '', source: '', ok: false };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { secret: '', source: '', ok: false };
  }
  const host = parsed.hostname.trim().toLowerCase();
  if (!host) {
    return { secret: '', source: '', ok: false };
  }
  const formatSource = (rule: string, normalized: string) =>
    `host=${host} rule=${rule} len=${normalized.length}`;

  let frag = parsed.hash.replace(/^#/, '').trim();
  if (frag) {
    try {
      const unescaped = decodeURIComponent(frag).trim();
      if (unescaped) frag = unescaped;
    } catch {
      // keep raw
    }
    if (frag.toLowerCase().startsWith('otpauth://')) {
      const norm = normalizeTotpSecret(frag);
      if (norm.length >= 16) {
        return { secret: norm, source: formatSource('fragment_otpauth', norm), ok: true };
      }
    }
    const direct = frag.replace(/^\/+|\/+$/g, '');
    const directCand = normalizeURLTwoFactorCandidate(direct);
    if (directCand.valid) {
      return { secret: directCand.normalized, source: formatSource('fragment', directCand.normalized), ok: true };
    }
    if (frag.includes('=')) {
      let qStr = frag.replace(/^\/+/, '').replace(/^\?/, '');
      const qIdx = frag.indexOf('?');
      if (qIdx >= 0) qStr = frag.slice(qIdx + 1);
      const q = new URLSearchParams(qStr);
      for (const key of ['secret', 'key', 'totp', 'code', 's']) {
        const val = (q.get(key) ?? '').trim();
        if (!val) continue;
        if (val.toLowerCase().startsWith('otpauth://')) {
          const norm = normalizeTotpSecret(val);
          if (norm.length >= 16) {
            return { secret: norm, source: formatSource(`fragment_param:${key}`, norm), ok: true };
          }
        }
        const cand = normalizeURLTwoFactorCandidate(val);
        if (cand.valid) {
          return { secret: cand.normalized, source: formatSource(`fragment_param:${key}`, cand.normalized), ok: true };
        }
      }
    }
  }

  for (const [key, val] of parsed.searchParams.entries()) {
    const t = val.trim();
    if (t.toLowerCase().startsWith('otpauth://')) {
      const norm = normalizeTotpSecret(t);
      if (norm.length >= 16) {
        return { secret: norm, source: formatSource(`query_otpauth:${key}`, norm), ok: true };
      }
    }
  }

  if (hasGoogleTwoFactorURLHint(parsed)) {
    for (const key of ['secret', 'key', 'totp', 'code', 's']) {
      const cand = normalizeURLTwoFactorCandidate(parsed.searchParams.get(key) ?? '');
      if (cand.valid) {
        return { secret: cand.normalized, source: formatSource(`query:${key}`, cand.normalized), ok: true };
      }
    }
    const pathTrimmed = parsed.pathname.trim().replace(/^\/+|\/+$/g, '');
    if (pathTrimmed) {
      const segments = pathTrimmed.split('/');
      let lastSeg = segments[segments.length - 1].trim();
      try {
        const unescaped = decodeURIComponent(lastSeg).trim();
        if (unescaped) lastSeg = unescaped;
      } catch {
        // keep
      }
      const cand = normalizeURLTwoFactorCandidate(lastSeg);
      if (cand.valid && (cand.normalized.length >= 24 || /[2-7]/.test(cand.normalized))) {
        return { secret: cand.normalized, source: formatSource('path', cand.normalized), ok: true };
      }
    }
  }

  return { secret: '', source: '', ok: false };
}

function suspectedMissedGoogleTwoFactorURL(raw: string): string {
  try {
    const parsed = new URL(raw.trim());
    if (!hasGoogleTwoFactorURLHint(parsed)) return '';
    const host = parsed.hostname.trim().toLowerCase();
    let path = parsed.pathname.trim();
    if (path.length > 48) path = `${path.slice(0, 48)}...`;
    return `host=${host} path=${path} hasQuery=${parsed.search !== ''} hasFragment=${parsed.hash !== ''}`;
  } catch {
    return '';
  }
}

function isGoogleRecoveryEmail(value: string): boolean {
  if (!value || /\s/.test(value)) return false;
  const parts = value.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  const domain = parts[1];
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!label || label.startsWith('-') || label.endsWith('-')) return false;
    if (!/^[a-zA-Z0-9-]+$/.test(label)) return false;
  }
  const tld = labels[labels.length - 1];
  return /^[a-zA-Z]{2,}$/.test(tld);
}

function isGooglePhoneNumber(value: string): boolean {
  let compact = value.replace(/[\s\-()]/g, '');
  if (compact.startsWith('+')) compact = compact.slice(1);
  return compact.length >= 7 && compact.length <= 16 && /^\d+$/.test(compact);
}

type GoogleImportField =
  | ''
  | 'invalid'
  | 'clientId'
  | 'clientSecret'
  | 'token'
  | 'twoFactorSecret'
  | 'phoneNumber'
  | 'phoneCodeUrl'
  | 'recoveryEmail';

function classifyGoogleImportField(value: string): GoogleImportField {
  const lowerValue = value.toLowerCase();
  if (lowerValue.startsWith('otpauth://')) {
    return isValidTotpSecretInput(value) ? 'twoFactorSecret' : 'invalid';
  }
  if (lowerValue.startsWith('http://') || lowerValue.startsWith('https://')) {
    try {
      const parsed = new URL(value);
      if (parsed.hostname) {
        if (extractGoogleTwoFactorFromURL(value).ok) return 'twoFactorSecret';
        return 'phoneCodeUrl';
      }
    } catch {
      // fall through
    }
    return 'invalid';
  }
  if (lowerValue.endsWith('.apps.googleusercontent.com')) {
    const id = lowerValue.slice(0, -'.apps.googleusercontent.com'.length);
    return id ? 'clientId' : 'invalid';
  }
  if (value.startsWith('GOCSPX-')) {
    return value.slice('GOCSPX-'.length) ? 'clientSecret' : 'invalid';
  }
  if (value.startsWith('1//')) {
    return value.slice('1//'.length) ? 'token' : 'invalid';
  }
  if (isGoogleRecoveryEmail(value)) return 'recoveryEmail';
  if (isGoogleTwoFactorSecret(value)) return 'twoFactorSecret';
  if (isGooglePhoneNumber(value)) return 'phoneNumber';
  return '';
}

export function parseGoogleAccountQuickFill(content: string): GoogleAccountInput {
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '').trim();
    if (!line) continue;
    const parts = splitImportLine(line).map((p) => p.trim());
    if (parts.length < 2) {
      throw new AmError(
        'INVALID_IMPORT_CONTENT',
        `import line ${i + 1}: expected email----password, email|password, or email:password followed by optional fields`,
      );
    }
    if (!parts[0]) {
      throw new AmError('INVALID_IMPORT_CONTENT', `import line ${i + 1}: email is required`);
    }
    if (!parts[1]) {
      throw new AmError('INVALID_IMPORT_CONTENT', `import line ${i + 1}: password is required`);
    }
    const input: GoogleAccountInput = {
      email: parts[0].toLowerCase(),
      password: parts[1],
    };
    let rest = parts.slice(2);
    if (rest.length === 3 && !rest[0] && !rest[1] && !rest[2]) {
      rest = [];
    }
    for (const rawValue of rest) {
      let value = rawValue;
      if (!value) continue;
      const field = classifyGoogleImportField(value);
      if (!field || field === 'invalid') continue;
      if (input[field]) continue;
      if (field === 'recoveryEmail') {
        value = value.toLowerCase();
      }
      if (field === 'twoFactorSecret') {
        const extracted = extractGoogleTwoFactorFromURL(value);
        if (extracted.ok) {
          value = extracted.secret;
          input.twoFactorSource = extracted.source;
        }
      } else if (field === 'phoneCodeUrl') {
        const missed = suspectedMissedGoogleTwoFactorURL(value);
        if (missed && !input.twoFactorUrlHintMissed) {
          input.twoFactorUrlHintMissed = missed;
        }
      }
      input[field] = value;
    }
    return input;
  }
  throw new AmError('INVALID_IMPORT_CONTENT', '请粘贴要识别的账号信息');
}

function validateGoogleBatchOptionalFields(input: GoogleAccountInput): string {
  const recovery = (input.recoveryEmail ?? '').trim();
  if (recovery && !isGoogleRecoveryEmail(recovery)) {
    return '格式无效：辅助邮箱无效';
  }
  const secret = (input.twoFactorSecret ?? '').trim();
  if (secret && !isValidTotpSecretInput(secret)) {
    return '格式无效：2FA 密钥无效';
  }
  const codeURL = (input.phoneCodeUrl ?? '').trim();
  if (codeURL) {
    try {
      const parsed = new URL(codeURL);
      if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.host.trim()) {
        return '格式无效：手机验证码获取地址无效';
      }
    } catch {
      return '格式无效：手机验证码获取地址无效';
    }
  }
  return '';
}

export function parseFamilyMemberEmailsFromLines(rawLines: string[]): { emails: string[]; invalid: string[] } {
  const seen = new Set<string>();
  const emails: string[] = [];
  const invalid: string[] = [];
  for (const raw of rawLines) {
    const line = raw.trim();
    if (!line) continue;
    let candidate = line;
    if (line.includes('----') || line.includes('|') || line.includes(':')) {
      try {
        const parsed = parseGoogleAccountQuickFill(line);
        if (parsed.email.trim()) {
          candidate = parsed.email;
        }
      } catch {
        const idxDash = line.indexOf('----');
        const idxPipe = line.indexOf('|');
        const idxColon = line.indexOf(':');
        if (idxDash > 0) candidate = line.slice(0, idxDash);
        else if (idxPipe > 0) candidate = line.slice(0, idxPipe);
        else if (idxColon > 0) candidate = line.slice(0, idxColon);
      }
    }
    const normalized = normalizeGoogleEmail(candidate);
    if (!normalized) {
      invalid.push(line);
      continue;
    }
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    emails.push(normalized);
  }
  return { emails, invalid };
}

export function preflightGoogleBatchLines(rawLines: string[]): BatchAccountPreflightResult {
  let poolEmails: Set<string> | null = null;
  const lookupPoolEmail = (email: string): boolean => {
    try {
      const found = findGoogleByEmail(email);
      return Boolean(found?.found);
    } catch (err) {
      const msg = String(err);
      if (msg.includes('ambiguous') || msg.includes('多个账号')) {
        throw err;
      }
      if (!poolEmails) {
        const accounts = listAccounts({
          pool: POOL.GOOGLE,
          includeUnavailableAccounts: true,
        });
        poolEmails = new Set<string>();
        for (const acc of accounts) {
          const norm = normalizeGoogleEmail(acc.email);
          if (norm) poolEmails.add(norm);
        }
      }
      return poolEmails.has(email);
    }
  };

  const result: BatchAccountPreflightResult = {
    total: rawLines.length,
    valid: [],
    rejected: [],
  };
  const seen = new Map<string, number>();

  for (let index = 0; index < rawLines.length; index++) {
    const line = rawLines[index];
    const lineNo = index + 1;
    if (hasImportFieldSeparator(line)) {
      let parsed: GoogleAccountInput;
      try {
        parsed = parseGoogleAccountQuickFill(line);
      } catch {
        result.rejected!.push({
          line: lineNo,
          raw: line,
          reason: '格式无效：需至少包含邮箱和密码（----、| 或 : 分隔）',
        });
        continue;
      }
      const email = normalizeGoogleEmail(parsed.email);
      if (!email) {
        result.rejected!.push({
          line: lineNo,
          raw: line,
          reason: '格式无效：邮箱地址无效',
        });
        continue;
      }
      const reason = validateGoogleBatchOptionalFields(parsed);
      if (reason) {
        result.rejected!.push({ line: lineNo, raw: line, reason });
        continue;
      }
      const firstLine = seen.get(email);
      if (firstLine !== undefined) {
        result.rejected!.push({
          line: lineNo,
          raw: line,
          reason: `重复账号（与第 ${firstLine} 行重复）`,
        });
        continue;
      }
      seen.set(email, lineNo);
      result.valid.push({
        line: lineNo,
        raw: line,
        email,
        mode: 'inline',
        payload: {
          email,
          password: parsed.password.trim(),
          recoveryEmail: (parsed.recoveryEmail ?? '').trim().toLowerCase(),
          twoFactorSecret: (parsed.twoFactorSecret ?? '').trim(),
          twoFactorSource: (parsed.twoFactorSource ?? '').trim(),
          twoFactorURLHintMissed: (parsed.twoFactorUrlHintMissed ?? '').trim(),
          phoneNumber: (parsed.phoneNumber ?? '').trim(),
          phoneCodeURL: (parsed.phoneCodeUrl ?? '').trim(),
        },
      });
      continue;
    }

    const email = normalizeGoogleEmail(line);
    if (!email) {
      result.rejected!.push({
        line: lineNo,
        raw: line,
        reason: '格式无效：单账号必须为有效邮箱，多字段请使用 ----、| 或 : 分隔',
      });
      continue;
    }
    const firstLine = seen.get(email);
    if (firstLine !== undefined) {
      result.rejected!.push({
        line: lineNo,
        raw: line,
        reason: `重复账号（与第 ${firstLine} 行重复）`,
      });
      continue;
    }
    let found = false;
    try {
      found = lookupPoolEmail(email);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('ambiguous') || msg.includes('多个')) {
        result.rejected!.push({ line: lineNo, raw: line, reason: msg });
        continue;
      }
      throw err;
    }
    if (!found) {
      result.rejected!.push({ line: lineNo, raw: line, reason: '不在 Google 账号池中' });
      continue;
    }
    seen.set(email, lineNo);
    result.valid.push({ line: lineNo, raw: line, email, mode: 'pool' });
  }
  return result;
}

export function preflightBatchAccounts(
  config: TaskConfig,
  rawLines: string[],
): { result: BatchAccountPreflightResult; handled: boolean } {
  const workflow = String(config.runtime?.workflow ?? '').trim();
  if (isGoogleFamilyWorkflow(workflow) && familyExecutionRange(config) === FAMILY_EXECUTION_RANGE_MEMBER) {
    return { result: { total: 0, valid: [] }, handled: false };
  }
  if (
    workflow !== '' &&
    !isGoogleAccountWorkflow(workflow) &&
    !isGoogleFamilyWorkflow(workflow) &&
    workflow !== WORKFLOW_MUMU_LOGIN &&
    workflow !== WORKFLOW_GEMINI &&
    workflow !== WORKFLOW_ANTIGRAVITY_APPEAL &&
    workflow !== WORKFLOW_WORK_ACCOUNT
  ) {
    return { result: { total: 0, valid: [] }, handled: false };
  }
  return { result: preflightGoogleBatchLines(rawLines), handled: true };
}

function isGoogleLoginFailureNode(nodeID: string): boolean {
  const raw = nodeID.trim();
  const trimmed = raw.startsWith('protocol-')
    ? raw.slice('protocol-'.length)
    : raw.startsWith('mumu-')
      ? raw.slice('mumu-'.length)
      : raw;
  return (
    trimmed === NODE_OPEN_LOGIN_PAGE ||
    trimmed === NODE_FILL_IDENTIFIER ||
    trimmed === NODE_FILL_PASSWORD ||
    trimmed === NODE_HANDLE_TWO_FACTOR
  );
}

const HUMAN_TOKENS = ['人机验证', 'recaptcha', 'captcha', '验证码未完成'];
const TERMINAL_LOGIN_TOKENS = [
  '密码错误',
  '账号不存在',
  '找不到',
  '账号已被停用',
  '账号已停用',
  '已封禁',
  '2fa 验证码被拒绝',
  '2fa 验证码连续验证被拒绝',
  '身份验证器验证码不可用',
  '未配置 2fa',
  '需要 2fa 验证码',
  '登录触发登录风控',
  '登录风控',
  '仅支持扫码',
  '扫码验证',
  '人脸验证',
  '需要人脸',
  '需要原手机',
  '需原手机',
  '需原始手机',
  '原始手机号',
  '需要原邮箱',
  '需要新手机号验证',
  '手机号验证',
  '需要人工确认',
  '因异常活动触发风控',
  '无法验证您的身份',
  '无法证明是您本人',
];

export function shouldSkipBatchResumeOnIteration(iteration: Record<string, unknown>): boolean {
  const nodes = Array.isArray(iteration?.nodes) ? (iteration.nodes as Array<Record<string, unknown>>) : [];
  for (const node of nodes) {
    const status = String(node.status ?? '').trim();
    const resultCode = String(node.resultCode ?? '').trim();
    if (status !== 'failed' && resultCode !== 'failure') continue;
    if (!isGoogleLoginFailureNode(String(node.id ?? ''))) continue;
    const msg = String(node.resultMessage ?? '').trim().toLowerCase();
    if (!msg) continue;
    if (HUMAN_TOKENS.some((t) => msg.includes(t))) continue;
    if (TERMINAL_LOGIN_TOKENS.some((t) => msg.includes(t))) return true;
  }
  return false;
}

const UNKNOWN_SNAPSHOT_HINTS = [
  '无法识别',
  '不可识别',
  '解析',
  '图片文字验证码',
  '页面缺少',
  '未找到',
  '找不到按钮',
  '找不到元素',
  '超时',
];

const KNOWN_TERMINAL_SNAPSHOT_HINTS = [
  '密码错误',
  '账号不存在',
  '找不到您的 google 账号',
  '账号已被停用',
  '账号已停用',
  '已封禁',
  '2fa 验证码被拒绝',
  '2fa 验证码连续验证被拒绝',
  '身份验证器验证码不可用',
  '未配置 2fa',
  '需要 2fa 验证码',
  '登录触发登录风控',
  '登录风控',
  '仅支持扫码',
  '扫码验证',
  '人脸验证',
  '需要人脸',
  '需要原手机',
  '需原手机',
  '需原始手机',
  '原始手机',
  '已绑定手机验证',
  '需要原邮箱',
  '需要新手机号验证',
  '需要人工确认',
  '因异常活动触发风控',
  '无法验证您的身份',
  '无法证明是您本人',
];

export function shouldSkipFailureHTMLSnapshot(outcome: { status?: string; resultMessage?: string }): boolean {
  if (outcome.status !== 'failed') return true;
  const msg = (outcome.resultMessage ?? '').trim();
  if (!msg) return false;
  const lower = msg.toLowerCase();
  if (UNKNOWN_SNAPSHOT_HINTS.some((h) => lower.includes(h))) return false;
  return KNOWN_TERMINAL_SNAPSHOT_HINTS.some((h) => lower.includes(h));
}
