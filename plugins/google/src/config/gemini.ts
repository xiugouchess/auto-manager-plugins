import {
  DEFAULT_GEMINI_ADDON_SKU,
  DEFAULT_GEMINI_BASE_SKU,
  DEFAULT_GEMINI_CARD_ZIP,
  DEFAULT_GEMINI_EXPECT_AMOUNT,
  DEFAULT_GEMINI_TRIAL_SKU,
  DEFAULT_GEMINI_ULTRA_SKU,
  GEMINI_EXECUTION_RANGE_ACTIVATE,
  GEMINI_EXECUTION_RANGE_INSTALL,
  GEMINI_ROUTE_DIRECT18,
  GEMINI_ROUTE_DIRECT18B,
  GEMINI_ROUTE_DIRECT18C,
  GEMINI_ROUTE_STACK,
  GEMINI_ROUTE_STACK13,
  GEMINI_ROUTE_STACK13CHECK,
  GEMINI_ROUTE_US289,
  MODULE_SETTING_GEMINI_CARDS,
  MODULE_SETTING_GEMINI_EXPECT_AMOUNT,
  MODULE_SETTING_GEMINI_ROUTE,
  MODULE_SETTING_GEMINI_TRIAL_SKU,
} from '../contract.ts';
import type { TaskSettingSection } from './types.ts';

export interface GeminiCard {
  number: string;
  expiry: string;
  cvv: string;
  zip: string;
  name: string;
}

export function cardLast4(card: GeminiCard): string {
  const digits = digitsOnly(card.number);
  return digits.length <= 4 ? digits : digits.slice(-4);
}

export interface GeminiConfig {
  route: string;
  cards: GeminiCard[];
  trialSku: string;
  expectAmount: number;
  baseSku: string;
  addonSku: string;
  ultraSku: string;
}

export function digitsOnly(value: string): string {
  return String(value ?? '').replace(/\D+/g, '');
}

function settingStr(values: Record<string, unknown> | undefined, key: string): string {
  const v = values?.[key];
  return typeof v === 'string' ? v.trim() : '';
}

export function geminiExecutionRange(runtime: Record<string, unknown> | undefined): string {
  const raw = String(runtime?.executionRange ?? '').trim().toLowerCase();
  if (raw === GEMINI_EXECUTION_RANGE_INSTALL) return GEMINI_EXECUTION_RANGE_INSTALL;
  if (raw === GEMINI_EXECUTION_RANGE_ACTIVATE) return GEMINI_EXECUTION_RANGE_ACTIVATE;
  return 'full';
}

export function geminiRouteFromModuleConfig(values: Record<string, unknown> | undefined): string {
  const raw = settingStr(values, MODULE_SETTING_GEMINI_ROUTE).toLowerCase();
  return raw || GEMINI_ROUTE_US289;
}

export function isSupportedGeminiRoute(route: string): boolean {
  switch (String(route ?? '').trim().toLowerCase()) {
    case GEMINI_ROUTE_US289:
    case GEMINI_ROUTE_DIRECT18:
    case GEMINI_ROUTE_DIRECT18B:
    case GEMINI_ROUTE_DIRECT18C:
    case GEMINI_ROUTE_STACK:
    case GEMINI_ROUTE_STACK13:
    case GEMINI_ROUTE_STACK13CHECK:
      return true;
    default:
      return false;
  }
}

export function geminiCardLinesFromModuleConfig(
  values: Record<string, unknown> | undefined,
): string[] {
  if (!values) return [];
  const raw = values[MODULE_SETTING_GEMINI_CARDS];
  if (raw === undefined || raw === null) return [];
  let lines: string[];
  if (Array.isArray(raw)) {
    lines = raw.filter((it): it is string => typeof it === 'string');
  } else if (typeof raw === 'string') {
    lines = raw.replace(/\r\n/g, '\n').split('\n');
  } else {
    return [];
  }
  return lines.map((l) => l.trim()).filter(Boolean);
}

function splitGeminiCardFields(line: string): string[] {
  let parts: string[];
  if (line.includes('----')) parts = line.split('----');
  else if (line.includes('\t')) parts = line.split('\t');
  else if (line.includes('|')) parts = line.split('|');
  else parts = [line];
  return parts.map((p) => p.trim()).filter(Boolean);
}

export function parseGeminiCardLine(raw: string): GeminiCard {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    throw new Error('卡片信息为空');
  }
  const parts = splitGeminiCardFields(trimmed);
  if (parts.length < 3) {
    throw new Error('卡片格式无效，请使用 卡号----MM/YY----CVV[----邮编]');
  }
  for (const p of parts) {
    if (p.includes('@')) {
      throw new Error('卡片格式无效，包含邮箱字符');
    }
  }
  const number = digitsOnly(parts[0]);
  if (number.length < 12 || number.length > 19) {
    throw new Error('卡片卡号长度无效（需要 12-19 位数字）');
  }
  const expDigits = digitsOnly(parts[1]);
  let expiry: string;
  if (expDigits.length === 4) {
    expiry = `${expDigits.slice(0, 2)}/${expDigits.slice(2)}`;
  } else if (expDigits.length === 6) {
    expiry = `${expDigits.slice(0, 2)}/${expDigits.slice(4)}`;
  } else {
    throw new Error('卡片有效期格式无效，应为 MM/YY');
  }
  const cvv = digitsOnly(parts[2]);
  if (cvv.length < 3 || cvv.length > 4) {
    throw new Error('卡片 CVV 格式无效（需要 3-4 位数字）');
  }
  let zip = DEFAULT_GEMINI_CARD_ZIP;
  let name = '';
  if (parts.length > 3) {
    const z = digitsOnly(parts[3]);
    if (z) zip = z;
    else name = parts[3];
  }
  if (parts.length > 4 && !name) {
    name = parts[4];
  }
  return {
    number,
    expiry,
    cvv,
    zip,
    name: name.trim(),
  };
}

export function parseGeminiCards(lines: string[]): GeminiCard[] {
  const cards: GeminiCard[] = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = String(lines[i] ?? '').trim();
    if (!trimmed) continue;
    try {
      cards.push(parseGeminiCardLine(trimmed));
    } catch (err) {
      throw new Error(`第 ${i + 1} 行支付卡片无效: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return cards;
}

export function normalizeGeminiModuleConfig(
  values: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const normalized: Record<string, unknown> = {
    [MODULE_SETTING_GEMINI_ROUTE]: geminiRouteFromModuleConfig(values),
    [MODULE_SETTING_GEMINI_CARDS]: geminiCardLinesFromModuleConfig(values),
  };
  const sku = settingStr(values, MODULE_SETTING_GEMINI_TRIAL_SKU);
  if (sku) {
    normalized[MODULE_SETTING_GEMINI_TRIAL_SKU] = sku;
  }
  const expect = settingStr(values, MODULE_SETTING_GEMINI_EXPECT_AMOUNT) || DEFAULT_GEMINI_EXPECT_AMOUNT;
  normalized[MODULE_SETTING_GEMINI_EXPECT_AMOUNT] = expect;
  return normalized;
}

export function validateGeminiModuleConfig(values: Record<string, unknown> | undefined): void {
  const route = settingStr(values, MODULE_SETTING_GEMINI_ROUTE).toLowerCase();
  if (route && !isSupportedGeminiRoute(route)) {
    throw new Error(`Google Gemini 开通线路不受支持: ${route}`);
  }
  const expectRaw = settingStr(values, MODULE_SETTING_GEMINI_EXPECT_AMOUNT);
  if (expectRaw) {
    const val = Number(expectRaw);
    if (!Number.isFinite(val) || val <= 0) {
      throw new Error(`Google Gemini 预期金额无效: ${expectRaw}`);
    }
  }
}

export function geminiConfigFromModuleConfig(
  values: Record<string, unknown> | undefined,
  executionRange: string,
): GeminiConfig {
  const route = geminiRouteFromModuleConfig(values);
  if (!isSupportedGeminiRoute(route)) {
    throw new Error(`不支持的 Gemini 开通线路: ${route}`);
  }
  let expect = 2.89;
  const rawExpect = settingStr(values, MODULE_SETTING_GEMINI_EXPECT_AMOUNT);
  if (rawExpect) {
    const val = Number(rawExpect);
    if (!Number.isFinite(val) || val <= 0) {
      throw new Error(`Gemini 预期金额无效: ${rawExpect}`);
    }
    expect = val;
  }
  const trialSku = settingStr(values, MODULE_SETTING_GEMINI_TRIAL_SKU) || DEFAULT_GEMINI_TRIAL_SKU;
  const cardLines = geminiCardLinesFromModuleConfig(values);
  let cards: GeminiCard[] = [];
  try {
    cards = parseGeminiCards(cardLines);
  } catch (err) {
    if (executionRange !== GEMINI_EXECUTION_RANGE_INSTALL) {
      throw err;
    }
  }
  if (
    executionRange !== GEMINI_EXECUTION_RANGE_INSTALL &&
    route !== GEMINI_ROUTE_STACK13CHECK &&
    cards.length === 0
  ) {
    throw new Error(
      `当前开通线路（${route}）需要至少填写一张支付卡片（卡号----MM/YY----CVV[----邮编]）`,
    );
  }
  return {
    route,
    cards,
    trialSku,
    expectAmount: expect,
    baseSku: DEFAULT_GEMINI_BASE_SKU,
    addonSku: DEFAULT_GEMINI_ADDON_SKU,
    ultraSku: DEFAULT_GEMINI_ULTRA_SKU,
  };
}

export function defaultGeminiEmulatorConfig(): Record<string, unknown> {
  return {
    mode: 'create_fresh',
    androidVersion: '15',
    proxyMode: 'transparent',
    onSuccess: 'shutdown_delete',
    onFailure: 'shutdown_keep',
    onException: 'shutdown_keep',
  };
}

export function geminiSettingsSchema(): TaskSettingSection[] {
  return [
    {
      id: 'account',
      label: '账号配置',
      block: 'account',
      items: [
        {
          key: 'account.accountSelectionMode',
          label: '取号方式',
          controlType: 'select',
          options: [
            { value: 'auto', label: '从账号池获取' },
            { value: 'manual', label: '手动指定账号' },
          ],
        },
        {
          key: 'account.source',
          label: '账号来源',
          controlType: 'select',
          options: [
            { value: 'google', label: 'Google 账号池' },
            { value: 'manual', label: '手动输入' },
          ],
        },
      ],
    },
    { id: 'emulator', label: '模拟器设置', block: 'emulator', layout: 'inline', items: [] },
    { id: 'proxy', label: '代理服务', block: 'proxy', items: [] },
    geminiSettingSectionOnly(),
  ];
}

export function geminiSettingSectionOnly(): TaskSettingSection {
  const activateVisible = {
    all: [
      {
        key: 'runtime.executionRange',
        op: 'in',
        values: ['full', GEMINI_EXECUTION_RANGE_ACTIVATE],
      },
    ],
  };
  const trialSKUVisible = {
    all: [
      {
        key: 'runtime.executionRange',
        op: 'in',
        values: ['full', GEMINI_EXECUTION_RANGE_ACTIVATE],
      },
      {
        key: `module.${MODULE_SETTING_GEMINI_ROUTE}`,
        op: 'in',
        values: [GEMINI_ROUTE_DIRECT18, GEMINI_ROUTE_DIRECT18C],
      },
    ],
  };
  const expectAmountVisible = {
    all: [
      {
        key: 'runtime.executionRange',
        op: 'in',
        values: ['full', GEMINI_EXECUTION_RANGE_ACTIVATE],
      },
      {
        key: `module.${MODULE_SETTING_GEMINI_ROUTE}`,
        op: 'in',
        values: [GEMINI_ROUTE_US289],
      },
    ],
  };
  return {
    id: 'google_gemini',
    label: 'Gemini 开通',
    layout: 'inline',
    visibility: activateVisible,
    items: [
      {
        key: `module.${MODULE_SETTING_GEMINI_ROUTE}`,
        label: '开通线路',
        flowLabel: '开通线路',
        controlType: 'select',
        layout: 'medium',
        width: 'medium',
        visibility: activateVisible,
        options: [
          { value: GEMINI_ROUTE_US289, label: 'US$2.89（三步方案）' },
          { value: GEMINI_ROUTE_DIRECT18, label: '直切①（单 SKU 0 元试用）' },
          { value: GEMINI_ROUTE_DIRECT18B, label: '直切②（打包 0 元试用）' },
          { value: GEMINI_ROUTE_DIRECT18C, label: '直切③（单 SKU 允许付费）' },
          { value: GEMINI_ROUTE_STACK, label: '叠加①（打包 0 元试用不换 Ultra）' },
          { value: GEMINI_ROUTE_STACK13, label: '$13 打包（stack-6）' },
          { value: GEMINI_ROUTE_STACK13CHECK, label: '$13 核对（仅核对不付款）' },
        ],
      },
      {
        key: `module.${MODULE_SETTING_GEMINI_CARDS}`,
        label: '支付卡片',
        flowLabel: '支付卡片',
        controlType: 'textarea',
        layout: 'wide',
        width: 'wide',
        visibility: activateVisible,
        meta: {
          splitMode: 'lines',
          placeholder: '每行一张卡：卡号----MM/YY----CVV[----邮编]（默认邮编 10001；单行共用，多行轮询）',
        },
      },
      {
        key: `module.${MODULE_SETTING_GEMINI_TRIAL_SKU}`,
        label: '首单试用 SKU',
        flowLabel: '首单 SKU',
        controlType: 'text',
        layout: 'medium',
        width: 'medium',
        visibility: trialSKUVisible,
        meta: {
          placeholder: `留空默认 ${DEFAULT_GEMINI_TRIAL_SKU}`,
        },
      },
      {
        key: `module.${MODULE_SETTING_GEMINI_EXPECT_AMOUNT}`,
        label: '预期金额',
        flowLabel: '预期金额',
        controlType: 'text',
        layout: 'small',
        width: 'small',
        visibility: expectAmountVisible,
        meta: {
          placeholder: DEFAULT_GEMINI_EXPECT_AMOUNT,
        },
      },
    ],
  };
}
