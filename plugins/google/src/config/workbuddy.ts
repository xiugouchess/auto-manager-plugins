import { AmError } from '@am/sdk';
import type { SettingOption } from '@am/compat';

export const WORKBUDDY_DEFAULT_REGION = 'SG';

export interface WorkBuddyRegionOption {
  code: string;
  chineseName: string;
  englishName: string;
}

export const WORKBUDDY_INTERNATIONAL_REGIONS: WorkBuddyRegionOption[] = [
  { code: 'SG', chineseName: '新加坡', englishName: 'Singapore' },
  { code: 'HK', chineseName: '中国香港', englishName: 'Hong Kong, China' },
  { code: 'MO', chineseName: '中国澳门', englishName: 'Macao, China' },
  { code: 'TH', chineseName: '泰国', englishName: 'Thailand' },
  { code: 'PH', chineseName: '菲律宾', englishName: 'Philippines' },
  { code: 'MY', chineseName: '马来西亚', englishName: 'Malaysia' },
  { code: 'ID', chineseName: '印度尼西亚', englishName: 'Indonesia' },
];

export interface WorkBuddyGatewayConfig {
  gatewayURL: string;
  apiToken: string;
  region: string;
}

export function workbuddyInternationalRegionSettingOptions(): SettingOption[] {
  return WORKBUDDY_INTERNATIONAL_REGIONS.map((item) => ({
    value: item.code,
    label: `${item.chineseName} (${item.code})`,
    searchText: `${item.code} ${item.chineseName} ${item.englishName}`,
  }));
}

export function normalizeWorkBuddyRegionCode(raw: string): string {
  const upper = raw.trim().toUpperCase();
  if (!upper) {
    return '';
  }
  return WORKBUDDY_INTERNATIONAL_REGIONS.some((item) => item.code === upper) ? upper : '';
}

export function normalizeWorkBuddyRegionForConfig(raw: unknown): string {
  if (raw === null || raw === undefined) {
    return WORKBUDDY_DEFAULT_REGION;
  }
  const code = normalizeWorkBuddyRegionCode(typeof raw === 'string' ? raw : String(raw));
  return code || WORKBUDDY_DEFAULT_REGION;
}

export function parseWorkBuddyGatewayConfig(
  rawGatewayURL: string,
  rawAPIToken: string,
  rawRegion: string,
): WorkBuddyGatewayConfig {
  const gateway = rawGatewayURL.trim();
  if (!gateway) {
    throw new AmError('INVALID_CONFIG', 'WorkBuddy 授权需要填写网关地址');
  }
  let parsed: URL;
  try {
    parsed = new URL(gateway);
  } catch (err) {
    throw new AmError('INVALID_CONFIG', `WorkBuddy 网关地址无效: ${String(err)}`);
  }
  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if ((scheme !== 'http' && scheme !== 'https') || !parsed.host) {
    throw new AmError('INVALID_CONFIG', `WorkBuddy 网关地址无效: ${gateway}`);
  }
  const token = rawAPIToken.trim();
  if (!token) {
    throw new AmError('INVALID_CONFIG', 'WorkBuddy 授权需要填写访问令牌');
  }
  const regionInput = rawRegion.trim();
  const region = regionInput ? normalizeWorkBuddyRegionCode(regionInput) : WORKBUDDY_DEFAULT_REGION;
  if (!region) {
    throw new AmError('INVALID_CONFIG', `不支持的 WorkBuddy 注册地区: ${rawRegion.trim()}`);
  }
  return {
    gatewayURL: gateway.replace(/\/+$/, ''),
    apiToken: token,
    region,
  };
}
