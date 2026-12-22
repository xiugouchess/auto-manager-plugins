import { outcomeComplete, type NodeOutcome } from '@am/sdk';
import {
  httpRequest,
  NODE_RESULT,
  runtimeLog,
  runtimeSetLastProxy,
  runtimeSleep,
} from '@am/compat';
import {
  BORING_CLOUD_DEFAULT_PANEL_URL,
  MODULE_SETTING_BORING_CLOUD_ACCESS_HASH,
  MODULE_SETTING_BORING_CLOUD_PANEL_URL,
  MODULE_SETTING_BORING_CLOUD_SITE_DOMAIN,
} from '../contract.ts';
import {
  appendProgressLog,
  applyRunProxy,
  cleanupRuntimeResources,
  type ExecuteNodeRequest,
  failedOutcome,
  firstFailedNodeMessage,
  type ProxyBinding,
  proxyBindingLabel,
  proxyUrlForBinding,
  reportRuntimeIssue,
  resolveProxyForTask,
  RuntimeResourceStore,
  taskHasFailureBeforeNode,
  taskModuleConfig,
  taskProxyConfig,
} from '../runtime.ts';
import { isCanceledOrDeadline } from './browser_helpers.ts';

const BORING_CLOUD_PROBE_TIMEOUT_MS = 15_000;
const BORING_CLOUD_RESTART_TIMEOUT_MS = 60_000;
const BORING_CLOUD_PROGRESS_SLOT = 'boring-cloud-check-probe';
const BORING_CLOUD_RETRY_INTERVAL_MS = 30_000;
const BORING_CLOUD_RETRY_COUNT = 10;

export interface BoringCloudCheckConfig {
  siteDomain: string;
  panelUrl: string;
  accessHash: string;
}

export function boringCloudCheckConfigFromModule(
  moduleConfig: Record<string, unknown>,
): BoringCloudCheckConfig {
  return {
    siteDomain: String(moduleConfig[MODULE_SETTING_BORING_CLOUD_SITE_DOMAIN] ?? '').trim(),
    panelUrl: String(moduleConfig[MODULE_SETTING_BORING_CLOUD_PANEL_URL] ?? '').trim(),
    accessHash: String(moduleConfig[MODULE_SETTING_BORING_CLOUD_ACCESS_HASH] ?? '').trim(),
  };
}

export function normalizeBoringCloudTargetURL(rawInput: string): string {
  let trimmed = rawInput.trim();
  if (trimmed === '') {
    throw new Error('检测域名不能为空');
  }
  if (!trimmed.includes('://')) {
    trimmed = `https://${trimmed}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (err) {
    throw new Error(`检测域名格式无效: ${err instanceof Error ? err.message : String(err)}`);
  }
  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (scheme !== 'http' && scheme !== 'https') {
    throw new Error(`检测域名仅支持 http 或 https 协议: ${rawInput}`);
  }
  if (parsed.hostname.trim() === '') {
    throw new Error(`检测域名缺少有效主机名: ${rawInput}`);
  }
  return parsed.toString();
}

export function normalizeBoringCloudPanelURL(rawInput: string): string {
  let trimmed = rawInput.trim();
  if (trimmed === '') {
    trimmed = BORING_CLOUD_DEFAULT_PANEL_URL;
  }
  if (!trimmed.includes('://')) {
    trimmed = `https://${trimmed}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (err) {
    throw new Error(`控制台地址格式无效: ${err instanceof Error ? err.message : String(err)}`);
  }
  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (scheme !== 'http' && scheme !== 'https') {
    throw new Error(`控制台地址仅支持 http 或 https 协议: ${rawInput}`);
  }
  if (parsed.hostname.trim() === '') {
    throw new Error(`控制台地址缺少有效主机名: ${rawInput}`);
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function probeBoringCloudSite(
  targetURL: string,
  proxyBinding?: ProxyBinding,
): { ok: boolean; detail: string } {
  try {
    const resp = httpRequest({
      method: 'GET',
      url: targetURL,
      headers: { 'User-Agent': 'Mozilla/5.0' },
      proxy: proxyUrlForBinding(proxyBinding),
      timeoutMs: BORING_CLOUD_PROBE_TIMEOUT_MS,
    });
    if (resp.status === 200) {
      return { ok: true, detail: 'HTTP 200' };
    }
    return { ok: false, detail: `HTTP ${resp.status}` };
  } catch (err) {
    return {
      ok: false,
      detail: `请求异常: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function restartBoringCloudContainer(
  panelURL: string,
  accessHash: string,
  proxyBinding?: ProxyBinding,
): string {
  const endpoint = `${panelURL.replace(/\/+$/, '')}/api/container/action?action=restart`;
  let resp;
  try {
    resp = httpRequest({
      method: 'POST',
      url: endpoint,
      headers: {
        'X-Container-Hash': accessHash,
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0',
      },
      proxy: proxyUrlForBinding(proxyBinding),
      timeoutMs: BORING_CLOUD_RESTART_TIMEOUT_MS,
    });
  } catch (err) {
    throw new Error(
      `调用无聊云容器重启接口失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (resp.status !== 200) {
    throw new Error(`无聊云容器重启接口返回 HTTP ${resp.status}: ${resp.text().trim()}`);
  }
  let parsed: { code?: number; msg?: string; data?: unknown };
  try {
    parsed = JSON.parse(resp.text()) as { code?: number; msg?: string; data?: unknown };
  } catch (err) {
    throw new Error(
      `解析无聊云容器重启响应失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (parsed.code !== 200) {
    let msg = String(parsed.msg ?? '').trim();
    if (msg === '') {
      msg = String(parsed.data ?? '').trim();
    }
    throw new Error(`无聊云容器重启失败（code=${parsed.code}）: ${msg}`);
  }
  let detail = String(parsed.msg ?? '').trim();
  if (detail === '') {
    detail = 'restart ok';
  }
  return detail;
}

export function runBoringCloudCheck(
  targetURL: string,
  panelURL: string,
  accessHash: string,
  proxyBinding?: ProxyBinding,
  options?: { retryCount?: number; retryIntervalMs?: number },
): { restarted: boolean; restartDetail: string } {
  const first = probeBoringCloudSite(targetURL, proxyBinding);
  if (first.ok) {
    runtimeLog('info', `站点探测正常（${first.detail}）：${targetURL}。`);
    return { restarted: false, restartDetail: '' };
  }
  const retryCount = Math.max(0, options?.retryCount ?? BORING_CLOUD_RETRY_COUNT);
  const retryIntervalMs = options?.retryIntervalMs ?? BORING_CLOUD_RETRY_INTERVAL_MS;
  let lastDetail = first.detail;
  runtimeLog(
    'warn',
    `首次探测异常（${lastDetail}），将每 ${Math.round(retryIntervalMs / 1000)}s 复查一次，共复查 ${retryCount} 次。`,
  );

  for (let attempt = 1; attempt <= retryCount; attempt++) {
    if (retryIntervalMs > 0) {
      runtimeSleep(retryIntervalMs);
    }
    const probe = probeBoringCloudSite(targetURL, proxyBinding);
    lastDetail = probe.detail;
    if (probe.ok) {
      const msg = `第 ${attempt}/${retryCount} 次复查恢复正常（${probe.detail}），无需重启容器。`;
      appendProgressLog(BORING_CLOUD_PROGRESS_SLOT, 'info', msg);
      runtimeLog('info', msg);
      return { restarted: false, restartDetail: '' };
    }
    appendProgressLog(
      BORING_CLOUD_PROGRESS_SLOT,
      'warn',
      `第 ${attempt}/${retryCount} 次复查仍异常（${probe.detail}）。`,
    );
  }

  runtimeLog(
    'warn',
    `连续 ${retryCount} 次复查仍未返回 HTTP 200（最后状态：${lastDetail}），开始重启无聊云容器。`,
  );
  const restartDetail = restartBoringCloudContainer(panelURL, accessHash, proxyBinding);
  return { restarted: true, restartDetail };
}

export function boringCloudCheck(req: ExecuteNodeRequest): NodeOutcome {
  try {
    const cfg = boringCloudCheckConfigFromModule(taskModuleConfig(req));
    const targetURL = normalizeBoringCloudTargetURL(cfg.siteDomain);
    if (cfg.accessHash === '') {
      throw new Error('管理访问码不能为空');
    }
    const panelURL = normalizeBoringCloudPanelURL(cfg.panelUrl);

    const resources = RuntimeResourceStore.load();
    let proxyBinding: ProxyBinding = { enabled: false };
    const proxySrc = String(taskProxyConfig(req).source ?? '').trim().toLowerCase();
    if (proxySrc !== '' && proxySrc !== 'none') {
      try {
        proxyBinding = resolveProxyForTask(req);
      } catch (err) {
        reportRuntimeIssue(err);
        throw err;
      }
      if (!proxyBinding.enabled) {
        throw new Error('代理调度器未返回可用代理');
      }
      applyRunProxy(resources, proxyBinding);
      try {
        runtimeSetLastProxy(proxyBinding as unknown as Record<string, unknown>);
      } catch {
        // ignore if host defers lastProxy until complete
      }
      runtimeLog('info', `代理已准备:${proxyBindingLabel(proxyBinding)}。`);
      resources.flush();
    }

    runtimeLog('info', `无聊云检测开始：目标站点=${targetURL}，控制台=${panelURL}。`);
    const { restarted, restartDetail } = runBoringCloudCheck(
      targetURL,
      panelURL,
      cfg.accessHash,
      proxyBinding,
    );
    if (restarted) {
      runtimeLog('info', `无聊云容器已重启完成（${restartDetail}）。`);
    }
    return outcomeComplete();
  } catch (err) {
    if (isCanceledOrDeadline(err)) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    runtimeLog('error', `无聊云检测失败：${msg}`);
    return failedOutcome(err);
  }
}

export function boringCloudCheckComplete(req: ExecuteNodeRequest): NodeOutcome {
  const resources = RuntimeResourceStore.load();
  const previousFailed = taskHasFailureBeforeNode(req, req.nodeId);
  const cleanupErrs = cleanupRuntimeResources(req, resources, previousFailed);
  resources.clear();
  resources.flush();
  if (cleanupErrs.length > 0) {
    return failedOutcome(cleanupErrs.join('; '));
  }
  if (previousFailed) {
    return outcomeComplete(undefined, {
      resultCode: NODE_RESULT.FAILURE,
      resultMessage: firstFailedNodeMessage(req, req.nodeId),
    });
  }
  return outcomeComplete(undefined, { resultCode: NODE_RESULT.SUCCESS });
}
