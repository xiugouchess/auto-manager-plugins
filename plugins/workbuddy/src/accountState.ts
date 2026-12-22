import { AmError } from '@am/sdk';
import { setAccountPluginData } from '@am/compat';
import {
  ACCOUNT_FIELD_AUTHORIZATION_STATUS,
  ACCOUNT_FIELD_AUTHORIZED_AT,
  ACCOUNT_FIELD_REGION,
  ACCOUNT_FIELD_UID,
  ACCOUNT_PLUGIN_ID,
  AUTHORIZATION_STATUS_AUTHORIZED,
  AUTHORIZATION_STATUS_FAILED,
} from './contract.ts';
import { AuthPollResult, isAccountAuthorized } from './gateway.ts';

export interface AccountBinding {
  pool: string;
  accountId: string;
  email: string;
  pluginData: Record<string, Record<string, string>>;
}

export function accountRef(binding: AccountBinding): { pool: string; id: string } {
  return {
    pool: String(binding.pool ?? '').trim().toLowerCase(),
    id: String(binding.accountId ?? '').trim(),
  };
}

export function isValidBinding(binding: AccountBinding): boolean {
  const ref = accountRef(binding);
  return ref.pool !== '' && ref.id !== '';
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function formatAuthorizedAt(unixMs: number): string {
  const d = new Date(unixMs);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function buildAuthorizedAccountFields(
  result: AuthPollResult,
  unixMs?: number,
): Record<string, Record<string, string>> {
  const nowMs = unixMs ?? am.runtime.now().unixMs;
  const fields: Record<string, string> = {
    [ACCOUNT_FIELD_AUTHORIZATION_STATUS]: AUTHORIZATION_STATUS_AUTHORIZED,
    [ACCOUNT_FIELD_AUTHORIZED_AT]: formatAuthorizedAt(nowMs),
  };
  const uid = String(result.uid ?? '').trim();
  if (uid) {
    fields[ACCOUNT_FIELD_UID] = uid;
  }
  const region = String(result.region ?? '').trim().toUpperCase();
  if (region) {
    fields[ACCOUNT_FIELD_REGION] = region;
  }
  return { [ACCOUNT_PLUGIN_ID]: fields };
}

export function buildFailedAccountFields(
  binding: AccountBinding,
): { fields: Record<string, Record<string, string>>; shouldUpdate: boolean } {
  if (isAccountAuthorized(binding.pluginData)) {
    return { fields: {}, shouldUpdate: false };
  }
  return {
    fields: {
      [ACCOUNT_PLUGIN_ID]: {
        [ACCOUNT_FIELD_AUTHORIZATION_STATUS]: AUTHORIZATION_STATUS_FAILED,
      },
    },
    shouldUpdate: true,
  };
}

export function saveAccountAuthorization(binding: AccountBinding, result: AuthPollResult): void {
  if (!isValidBinding(binding)) {
    throw new AmError('UNBOUND_ACCOUNT', '账号未绑定，无法写入 WorkBuddy 授权状态');
  }
  const ref = accountRef(binding);
  const fields = buildAuthorizedAccountFields(result);
  try {
    setAccountPluginData(ref, ACCOUNT_PLUGIN_ID, fields[ACCOUNT_PLUGIN_ID]);
  } catch (err) {
    throw new AmError(
      'ACCOUNT_SAVE_FAILED',
      `写入 WorkBuddy 账号侧载数据失败: ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }
}

export function markAccountAuthorizationFailed(binding: AccountBinding): void {
  if (!isValidBinding(binding)) {
    return;
  }
  const { fields, shouldUpdate } = buildFailedAccountFields(binding);
  if (!shouldUpdate) {
    return;
  }
  const ref = accountRef(binding);
  setAccountPluginData(ref, ACCOUNT_PLUGIN_ID, fields[ACCOUNT_PLUGIN_ID]);
}
