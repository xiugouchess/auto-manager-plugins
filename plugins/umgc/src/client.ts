import { httpRequest } from '@am/compat';

const BIRTHDATE_MIN_YEAR = 2000;
const BIRTHDATE_MAX_YEAR = 2007;

const IDENTITY_REQUEST_TIMEOUT_MS = 30_000;
const IDENTITY_FETCH_ATTEMPTS = 100;
const IDENTITY_REQUEST_USER_AGENT = 'AutoManager';
const IDENTITY_RESPONSE_STATUS_OK = 'ok';
const IDENTITY_REQUEST_PATH_PARAMETER = '/';
const IDENTITY_REQUEST_METHOD_ADDRESS = 'address';

export interface Identity {
  fullName: string;
  telephone: string;
  zipCode: string;
  address: string;
  city: string;
  stateCode: string;
  stateName: string;
  socialSecurityNumber: string;
}

export function cryptoRandomIntInRange(min: number, max: number): number {
  if (max < min) {
    throw new Error(`生成随机数的区间无效: [${min}, ${max}]`);
  }
  const span = max - min + 1;
  if (span <= 1) return min;
  const maxUint32 = 0x1_0000_0000;
  const threshold = maxUint32 - (maxUint32 % span);
  while (true) {
    const hex = am.crypto.randomBytes({ size: 4, encoding: 'hex' }).data;
    const val = Number.parseInt(hex, 16) >>> 0;
    if (val < threshold) {
      return min + (val % span);
    }
  }
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function generateBirthdate(): string {
  const year = cryptoRandomIntInRange(BIRTHDATE_MIN_YEAR, BIRTHDATE_MAX_YEAR);
  const month = cryptoRandomIntInRange(1, 12);
  const day = cryptoRandomIntInRange(1, daysInMonth(year, month));
  return `${month}/${day}/${year}`;
}

export function validUSPhoneNumber(value: string): boolean {
  const trimmed = String(value ?? '').trim();
  if (trimmed.startsWith('+')) {
    return false;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length !== 10) {
    return false;
  }
  return digits[0] >= '2' && digits[3] >= '2';
}

export function validSocialSecurityNumber(value: string): boolean {
  const parts = String(value ?? '').trim().split('-');
  if (parts.length !== 3) return false;
  const widths = [3, 2, 4];
  for (let i = 0; i < widths.length; i++) {
    if (parts[i].length !== widths[i] || !/^\d+$/.test(parts[i])) {
      return false;
    }
    if (Number.parseInt(parts[i], 10) === 0) {
      return false;
    }
  }
  const area = Number.parseInt(parts[0], 10);
  return area !== 666 && area < 900;
}

export function splitFullName(fullName: string): { firstName: string; lastName: string } {
  const collapsed = collapseSpaces(fullName);
  const idx = collapsed.lastIndexOf(' ');
  if (idx < 0) {
    return { firstName: collapsed, lastName: collapsed };
  }
  const first = collapsed.slice(0, idx).trim();
  const last = collapsed.slice(idx + 1).trim();
  if (first === '' || last === '') {
    return { firstName: collapsed, lastName: collapsed };
  }
  return { firstName: first, lastName: last };
}

export function collapseSpaces(value: string): string {
  return String(value ?? '')
    .trim()
    .split(/\s+/)
    .filter((p) => p !== '')
    .join(' ');
}

function truncateText(value: string, max: number): string {
  if (max <= 0 || value.length <= max) return value;
  return value.slice(0, max);
}

export function validateIdentity(i: Identity): void {
  if (!i.fullName) throw new Error('UMGC 身份信息缺少 Full_Name');
  if (!i.telephone) throw new Error('UMGC 身份信息缺少 Telephone');
  if (!i.zipCode) throw new Error('UMGC 身份信息缺少 Zip_Code');
  if (!i.address) throw new Error('UMGC 身份信息缺少 Address');
  if (!i.city) throw new Error('UMGC 身份信息缺少 City');
  if (!i.stateCode) throw new Error('UMGC 身份信息缺少 State');
  if (!i.stateName) throw new Error('UMGC 身份信息缺少 State_Full');
  if (!i.socialSecurityNumber) throw new Error('UMGC 身份信息缺少 Social_Security_Number');
  if (!validSocialSecurityNumber(i.socialSecurityNumber)) {
    throw new Error(`UMGC 身份信息的 Social_Security_Number 无效: ${i.socialSecurityNumber}`);
  }
  if (!validUSPhoneNumber(i.telephone)) {
    throw new Error(`UMGC 身份信息的 Telephone 无效: ${i.telephone}`);
  }
}

export class IdentityClient {
  readonly endpoint: string;
  readonly proxyURL: string;

  constructor(endpoint: string, proxyURL = '') {
    const trimmed = endpoint.trim();
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch (err) {
      throw new Error(
        `UMGC 身份信息接口地址无效: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!parsed.protocol || !parsed.host) {
      throw new Error('UMGC 身份信息接口地址无效: 缺少 scheme 或 host');
    }
    this.endpoint = trimmed;
    this.proxyURL = proxyURL.trim();
  }

  fetchIdentity(): Identity {
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= IDENTITY_FETCH_ATTEMPTS; attempt++) {
      try {
        return this.fetchIdentityOnce();
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? '获取 UMGC 身份信息失败'));
  }

  private fetchIdentityOnce(): Identity {
    const parsed = new URL(this.endpoint);
    const origin = `${parsed.protocol}//${parsed.host}`;
    const headers: Record<string, string> = {
      Accept: '*/*',
      'Content-Type': 'application/json',
      'User-Agent': IDENTITY_REQUEST_USER_AGENT,
      Origin: origin,
      Referer: `${origin}/`,
    };
    const resp = httpRequest({
      method: 'POST',
      url: this.endpoint,
      headers,
      json: {
        path: IDENTITY_REQUEST_PATH_PARAMETER,
        method: IDENTITY_REQUEST_METHOD_ADDRESS,
      },
      timeoutMs: IDENTITY_REQUEST_TIMEOUT_MS,
      followRedirects: true,
      proxy: this.proxyURL || undefined,
    });
    const text = resp.text();
    if (resp.status !== 200) {
      throw new Error(`UMGC 身份信息接口返回 HTTP ${resp.status}: ${truncateText(text, 200)}`);
    }
    let decoded: {
      status?: string;
      address?: {
        Address?: string;
        Telephone?: string;
        City?: string;
        Zip_Code?: string;
        State?: string;
        State_Full?: string;
        Full_Name?: string;
        Social_Security_Number?: string;
      };
    };
    try {
      decoded = JSON.parse(text) as typeof decoded;
    } catch (err) {
      throw new Error(
        `解析 UMGC 身份信息响应失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const status = String(decoded.status ?? '').trim();
    if (status.toLowerCase() !== IDENTITY_RESPONSE_STATUS_OK) {
      throw new Error(`UMGC 身份信息接口返回状态: ${truncateText(status, 200)}`);
    }
    const addr = decoded.address ?? {};
    const identity: Identity = {
      fullName: collapseSpaces(String(addr.Full_Name ?? '')),
      telephone: String(addr.Telephone ?? '').trim(),
      zipCode: String(addr.Zip_Code ?? '').trim(),
      address: collapseSpaces(String(addr.Address ?? '')),
      city: collapseSpaces(String(addr.City ?? '')),
      stateCode: String(addr.State ?? '').trim().toUpperCase(),
      stateName: collapseSpaces(String(addr.State_Full ?? '')),
      socialSecurityNumber: String(addr.Social_Security_Number ?? '').trim(),
    };
    validateIdentity(identity);
    return identity;
  }
}
