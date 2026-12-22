import { AmError } from '@am/sdk';
import { POOL, listOAuthClients } from '@am/compat';
import { OAUTH_CLIENT_OPTIONS_SOURCE, OAUTH_CLIENT_STATUS_NORMAL } from '../contract.ts';
import type { SettingOption, TaskConfig, TaskSettingItem } from './types.ts';

export function settingOptions(
  _config: TaskConfig,
  item: TaskSettingItem,
): { options: SettingOption[]; handled: boolean } {
  if ((item.optionsSource ?? '').trim() !== OAUTH_CLIENT_OPTIONS_SOURCE) {
    return { options: [], handled: false };
  }
  let clients: Array<Record<string, unknown>>;
  try {
    clients = listOAuthClients(POOL.GOOGLE);
  } catch (err) {
    throw new AmError('ACCOUNT_POOL_ERROR', `读取 OAuth 客户端列表失败: ${String(err)}`);
  }
  const options: SettingOption[] = [];
  for (const client of clients) {
    if (String(client.status ?? '').trim() !== OAUTH_CLIENT_STATUS_NORMAL) {
      continue;
    }
    const id = String(client.id ?? '').trim();
    const projectName = String(client.projectName ?? '').trim();
    const clientID = String(client.clientId ?? client.clientID ?? '').trim();
    const authorizedCount = Number(client.authorizedCount ?? 0) || 0;
    options.push({
      value: id,
      label: `${projectName} · ${clientID}（已授权 ${authorizedCount}）`,
    });
  }
  return { options, handled: true };
}
