import { AmError } from '@am/sdk';
import {
  MODULE_SETTING_OCI_COMPARTMENT_ID,
  MODULE_SETTING_OCI_FINGERPRINT,
  MODULE_SETTING_OCI_REGION,
  MODULE_SETTING_OCI_TENANCY,
  MODULE_SETTING_OCI_USER,
} from './contract.ts';

export interface ParsedOciConfig {
  user?: string;
  fingerprint?: string;
  tenancy?: string;
  region?: string;
  compartmentId?: string;
}

function stripInlineComment(value: string): string {
  const match = /\s+#.*$/.exec(value);
  return (match ? value.slice(0, match.index) : value).trim();
}

function stripQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    return value.slice(1, -1).trim();
  }
  return value;
}

/**
 * Parse an Oracle Cloud Infrastructure (OCI) API config snippet (`[DEFAULT]` INI block).
 */
export function parseOciConfigSnippet(rawText: string): ParsedOciConfig {
  const text = String(rawText ?? '').trim();
  if (!text) {
    throw new AmError('INVALID_OCI_CONFIG', '请粘贴 Oracle API 配置内容');
  }

  const parsed: ParsedOciConfig = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';') || (line.startsWith('[') && line.endsWith(']'))) {
      continue;
    }
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = line.slice(0, eqIndex).trim().toLowerCase();
    const value = stripQuotes(stripInlineComment(line.slice(eqIndex + 1)));
    if (!value) {
      continue;
    }
    switch (key) {
      case 'user':
        parsed.user = value;
        break;
      case 'fingerprint':
        parsed.fingerprint = value;
        break;
      case 'tenancy':
        parsed.tenancy = value;
        break;
      case 'region':
        parsed.region = value.toLowerCase();
        break;
      case 'compartment':
      case 'compartment_id':
      case 'compartmentid':
        parsed.compartmentId = value;
        break;
      default:
        break;
    }
  }

  if (!parsed.user && !parsed.fingerprint && !parsed.tenancy && !parsed.region && !parsed.compartmentId) {
    throw new AmError(
      'INVALID_OCI_CONFIG',
      '未识别到有效的 Oracle API 配置项，请粘贴包含 user、fingerprint、tenancy、region 的配置片段',
    );
  }
  return parsed;
}

export function ociConfigToQuickFillValues(rawText: string): Record<string, string> {
  const parsed = parseOciConfigSnippet(rawText);
  const values: Record<string, string> = {};
  if (parsed.user) values[`module.${MODULE_SETTING_OCI_USER}`] = parsed.user;
  if (parsed.fingerprint) values[`module.${MODULE_SETTING_OCI_FINGERPRINT}`] = parsed.fingerprint;
  if (parsed.tenancy) values[`module.${MODULE_SETTING_OCI_TENANCY}`] = parsed.tenancy;
  if (parsed.region) values[`module.${MODULE_SETTING_OCI_REGION}`] = parsed.region;
  if (parsed.compartmentId) values[`module.${MODULE_SETTING_OCI_COMPARTMENT_ID}`] = parsed.compartmentId;
  return values;
}
