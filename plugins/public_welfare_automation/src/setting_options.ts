import { isErrorCode } from '@am/sdk';
import {
  getString,
  httpRequest,
  proxyReleaseLease,
  proxyReleaseTask,
  proxyResolveBrowser,
  type SettingOption,
  type TaskConfig,
  type TaskSettingItem,
} from '@am/compat';
import {
  KEYRUO_SUB2API_PROXY_OPTIONS_SOURCE,
  MODULE_PUBLIC_WELFARE_AUTOMATION,
  MODULE_SETTING_ANY_KEEPALIVE_API_KEY,
  MODULE_SETTING_ANY_KEEPALIVE_PLATFORM_URL,
  PLATFORM_SUB2API,
} from './contract.ts';
import { isPlainRecord, normalizeRawText, normalizeSingleLineText, normalizeTextList } from './config.ts';
import { MODEL_OPTIONS_SOURCE } from './keepalive_profile.ts';

const ANY_KEEPALIVE_MODELS_RESPONSE_MAX_BYTES = 2 * 1024 * 1024;

export function normalizeAnyKeepAliveAPIKey(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length > 'Bearer '.length && trimmed.slice(0, 7).toLowerCase() === 'bearer ') {
    return trimmed.slice(7).trim();
  }
  return trimmed;
}

export function anyKeepAliveModelsEndpoint(rawInput: string): string {
  let raw = rawInput.trim();
  if (raw === '') {
    throw new Error('平台地址不能为空');
  }
  if (!raw.includes('://')) {
    raw = `https://${raw}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch (err) {
    throw new Error(`平台地址无效: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('平台地址仅支持 http/https');
  }
  if (parsed.host.trim() === '') {
    throw new Error('平台地址缺少主机');
  }
  let path = parsed.pathname.replace(/\/+$/, '');
  for (const suffix of ['/v1/responses', '/v1/messages', '/v1/models']) {
    if (path.endsWith(suffix)) {
      path = path.slice(0, path.length - suffix.length);
      break;
    }
  }
  parsed.pathname = path.endsWith('/v1') ? `${path}/models` : `${path}/v1/models`;
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

function keyruoSub2APIProxyOptions(taskConfig: TaskConfig): SettingOption[] {
  const authPlatform = isPlainRecord(taskConfig?.authPlatform) ? taskConfig.authPlatform : {};
  const url = getString(authPlatform, 'url');
  const adminKey = getString(authPlatform, 'adminKey');
  const proxies = am.platformApi.listProxies({
    config: {
      platform: PLATFORM_SUB2API,
      url,
      adminKey,
    },
  }) as Array<{ id?: number; name?: string }>;
  const options: SettingOption[] = [{ value: '', label: '不使用代理' }];
  for (const item of proxies ?? []) {
    const id = typeof item.id === 'number' ? Math.trunc(item.id) : 0;
    if (id <= 0) {
      throw new Error('Sub2API 代理池 ID 无效');
    }
    const label = String(item.name ?? '').trim();
    if (label === '') {
      throw new Error(`Sub2API 代理池名称为空: ${id}`);
    }
    options.push({ value: String(id), label });
  }
  return options;
}

function buildTempProxyRequest(scope: string, taskConfig: TaskConfig): Record<string, unknown> {
  const proxyCfg = isPlainRecord(taskConfig?.proxy) ? taskConfig.proxy : {};
  const src = String(proxyCfg.source ?? '').trim().toLowerCase();
  return {
    enabled: src !== '' && src !== 'none',
    taskId: scope,
    parentTaskId: scope,
    workerId: scope,
    source: src,
    manualMode: proxyCfg.manualMode,
    manualProxy: proxyCfg.manualProxy,
    manualTimezone: proxyCfg.manualTimezone,
    manualProxies: proxyCfg.manualProxies,
    resinCountryCode: proxyCfg.resinCountryCode,
    resinRegionPlaceId: proxyCfg.resinRegionPlaceId,
    resinCityPlaceId: proxyCfg.resinCityPlaceId,
    resinSubscriptionIds: proxyCfg.resinSubscriptionIds,
    resinResidentialOnly: proxyCfg.resinResidentialOnly,
    resinSelectedIp: proxyCfg.resinSelectedIp,
    nexCountryCode: proxyCfg.nexCountryCode,
    rotationInterval: proxyCfg.rotationInterval,
    cooldownMinutes: proxyCfg.cooldownMinutes,
    stickyEnabled: proxyCfg.stickyEnabled,
  };
}

function anyKeepAliveModelOptions(taskConfig: TaskConfig): SettingOption[] {
  const moduleCfg = isPlainRecord(taskConfig?.module) ? taskConfig.module : {};
  const endpoint = anyKeepAliveModelsEndpoint(
    normalizeSingleLineText(moduleCfg[MODULE_SETTING_ANY_KEEPALIVE_PLATFORM_URL]),
  );
  const apiKeys = normalizeTextList(
    normalizeRawText(moduleCfg[MODULE_SETTING_ANY_KEEPALIVE_API_KEY]),
  );
  if (apiKeys.length === 0) {
    throw new Error('API Key 不能为空');
  }
  if (apiKeys.length > 1) {
    throw new Error('any保活仅支持一个 API Key；请为其它 API Key 新建任务');
  }

  const proxyCfg = isPlainRecord(taskConfig?.proxy) ? taskConfig.proxy : {};
  const proxySource = String(proxyCfg.source ?? '').trim().toLowerCase();
  let scope = '';
  let binding: Record<string, unknown> | undefined;

  try {
    if (proxySource !== '' && proxySource !== 'none') {
      const randRes = am.crypto.randomBytes({ size: 12, encoding: 'hex' });
      scope = `any-keepalive-models-${randRes.data}`;
      const resolved = proxyResolveBrowser(buildTempProxyRequest(scope, taskConfig));
      if (!resolved || resolved.enabled !== true) {
        throw new Error('代理调度器未返回可用代理');
      }
      binding = resolved;
    }

    let resp;
    try {
      resp = httpRequest({
        method: 'GET',
        url: endpoint,
        headers: {
          Authorization: `Bearer ${normalizeAnyKeepAliveAPIKey(apiKeys[0])}`,
          Accept: 'application/json',
          'User-Agent': 'auto-manager/any-keepalive-model-sync',
        },
        proxy: binding?.enabled ? String(binding.url ?? '').trim() || undefined : undefined,
        timeoutMs: 30_000,
      });
    } catch (err) {
      if (isErrorCode(err, 'CANCELED') || isErrorCode(err, 'DEADLINE_EXCEEDED')) {
        throw err;
      }
      throw new Error(`同步上游模型失败: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (resp.bodyBytes.length > ANY_KEEPALIVE_MODELS_RESPONSE_MAX_BYTES) {
      throw new Error('同步上游模型失败: 模型列表响应过大');
    }
    if (resp.status < 200 || resp.status >= 300) {
      let preview = resp.text().trim();
      if (preview.length > 240) {
        preview = `${preview.slice(0, 240)}...`;
      }
      if (preview === '') {
        throw new Error(`同步上游模型失败: HTTP ${resp.status}`);
      }
      throw new Error(`同步上游模型失败: HTTP ${resp.status}: ${preview}`);
    }

    let parsed: { data?: Array<{ id?: string }> };
    try {
      parsed = JSON.parse(resp.text()) as { data?: Array<{ id?: string }> };
    } catch (err) {
      throw new Error(
        `同步上游模型失败: 解析模型列表失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const seen = new Set<string>();
    const models: string[] = [];
    for (const entry of parsed.data ?? []) {
      const model = String(entry?.id ?? '').trim();
      if (model === '' || seen.has(model)) {
        continue;
      }
      seen.add(model);
      models.push(model);
    }
    if (models.length === 0) {
      throw new Error('同步上游模型失败: 上游未返回可用模型');
    }
    models.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return models.map((model) => ({ value: model, label: model }));
  } finally {
    if (scope !== '') {
      try {
        proxyReleaseLease(scope);
      } catch {
        // ignore cleanup error
      }
      try {
        proxyReleaseTask(scope);
      } catch {
        // ignore cleanup error
      }
    }
  }
}

export function settingOptions(
  _moduleID: string,
  taskConfig: TaskConfig,
  item: TaskSettingItem,
): { options: SettingOption[]; handled: boolean } {
  const source = String(item?.optionsSource ?? '').trim();
  switch (source) {
    case MODEL_OPTIONS_SOURCE:
      return { options: anyKeepAliveModelOptions(taskConfig), handled: true };
    case KEYRUO_SUB2API_PROXY_OPTIONS_SOURCE:
      return { options: keyruoSub2APIProxyOptions(taskConfig), handled: true };
    default:
      return { options: [], handled: false };
  }
}

export const MODULE_ID = MODULE_PUBLIC_WELFARE_AUTOMATION;
