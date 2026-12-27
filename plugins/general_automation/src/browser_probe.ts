import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserGetState,
  browserOpenURL,
  controlNodesRecognizeRecaptchaGrid,
  runtimeNow,
  runtimeSleep,
} from '@am/compat';
import {
  BROWSER_PROBE_DEFAULT_WAIT_SECONDS,
  MODULE_SETTING_BROWSER_PROBE_FAIL_ON_OPEN,
  MODULE_SETTING_BROWSER_PROBE_URLS,
  MODULE_SETTING_BROWSER_PROBE_WAIT_SECONDS,
  WORKFLOW_GPU_CONTROL_NODE_PROBE,
} from './contract.ts';
import {
  appendLog,
  asTaskObj,
  failedOutcome,
  getStoredBrowserNode,
  getStoredProxyBinding,
  taskWorkerID,
} from './runtime.ts';

const RESOURCE_PROBE_GRID_IMAGE_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAADklEQVR42mP4DwMMWFgAk5ga5mMSp/oAAAAASUVORK5CYII=';

export function executeBrowserProbeOpen(req: NodeRequest): NodeOutcome {
  try {
    const node = getStoredBrowserNode();
    const task = asTaskObj(req);
    const mod = task.config?.module ?? {};
    const rawURLs = mod[MODULE_SETTING_BROWSER_PROBE_URLS];
    let urls: string[] = [];
    if (Array.isArray(rawURLs)) {
      urls = rawURLs.map((v) => String(v).trim()).filter(Boolean);
    } else if (typeof rawURLs === 'string') {
      urls = rawURLs
        .split('\n')
        .map((v) => v.trim())
        .filter(Boolean);
    }
    if (urls.length === 0) {
      return failedOutcome(new Error('运行诊断需要填写网址'));
    }

    const runIndex = Math.max(1, Number((req.task as Record<string, unknown>).runIndex ?? 1));
    const targetURL = urls[(runIndex - 1) % urls.length];
    appendLog(
      'info',
      `运行诊断：worker=${taskWorkerID(req)}，第${runIndex}次，控制节点=${node.id}，打开=${targetURL}。`,
    );

    browserOpenURL(targetURL, node);
    const state = browserGetState(node);
    const normalized = String(state.text ?? '')
      .trim()
      .replace(/\s+/g, ' ');
    const pageText =
      normalized.length > 300 ? normalized.slice(0, 300) : normalized;
    if (pageText) {
      appendLog('info', `运行诊断：页面文本=${pageText}。`);
    }

    const rawFailOnOpen = mod[MODULE_SETTING_BROWSER_PROBE_FAIL_ON_OPEN];
    const failOnOpen =
      rawFailOnOpen === true ||
      (typeof rawFailOnOpen === 'string' &&
        ['true', '1'].includes(rawFailOnOpen.trim().toLowerCase()));
    if (failOnOpen) {
      const msg = `运行诊断：已启用打开即失败（${targetURL}）`;
      appendLog('warn', `${msg}。`);
      return failedOutcome(new Error(msg));
    }

    const rawWait = Number(
      mod[MODULE_SETTING_BROWSER_PROBE_WAIT_SECONDS] ?? BROWSER_PROBE_DEFAULT_WAIT_SECONDS,
    );
    const waitSeconds =
      Number.isFinite(rawWait) && rawWait >= 0
        ? Math.trunc(rawWait)
        : BROWSER_PROBE_DEFAULT_WAIT_SECONDS;
    if (waitSeconds > 0) {
      appendLog('info', `运行诊断：等待${waitSeconds}秒。`);
      runtimeSleep(waitSeconds * 1000);
    }

    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: pageText ? `${targetURL} -> ${pageText}` : targetURL,
    };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeResourceProbe(req: NodeRequest): NodeOutcome {
  try {
    const node = getStoredBrowserNode();
    const startedAt = runtimeNow().unixMs;
    const state = browserGetState(node);

    const binding = getStoredProxyBinding();
    const proxySource = binding?.enabled ? String(binding.source ?? '').trim() : 'direct';
    const proxyExitIP = binding?.enabled ? String(binding.ipAddress ?? '').trim() : '';

    const acquireTiming = (node.acquireTiming && typeof node.acquireTiming === 'object' ? node.acquireTiming : {}) as {
      queueWaitMs?: unknown;
      agentStartupMs?: unknown;
      nodeCreateMs?: unknown;
      totalMs?: unknown;
    };
    const report: Record<string, unknown> = {
      workerID: taskWorkerID(req),
      runIndex: Number(asTaskObj(req).runIndex ?? 0),
      nodeID: node.id,
      agentID: node.agentId ?? '',
      runtimeMode: node.runtimeMode ?? '',
      queueWaitMs: acquireTiming.queueWaitMs ?? 0,
      agentStartupMs: acquireTiming.agentStartupMs ?? 0,
      nodeCreateMs: acquireTiming.nodeCreateMs ?? 0,
      acquireTotalMs: acquireTiming.totalMs ?? 0,
      proxySource,
      proxyExitIP,
      url: state.url ?? '',
      readyState: state.readyState ?? '',
      lastNavigationError: state.lastNavigationError ?? '',
    };

    let resultMessage = `控制节点:${node.id}，Agent:${node.agentId ?? ''}`;
    if (asTaskObj(req).config?.runtime?.workflow === WORKFLOW_GPU_CONTROL_NODE_PROBE) {
      const solverStartedAt = runtimeNow().unixMs;
      try {
        const result = controlNodesRecognizeRecaptchaGrid(
          {
            type: 'recaptcha_v2_image_grid',
            prompt: 'bicycles',
            rows: 3,
            cols: 3,
            imageBase64: RESOURCE_PROBE_GRID_IMAGE_BASE64,
            imageWidth: 3,
            imageHeight: 3,
            timeoutSeconds: 30,
          },
          {
            provider: 'vision_ai_recaptcha_solver',
            device: 'cuda',
          },
        );
        report.solverDurationMs = runtimeNow().unixMs - solverStartedAt;
        report.solverStatus = String(result.status ?? '');
        resultMessage += `，GPU 求解器:${String(result.status ?? '')}`;
      } catch (solveErr) {
        report.solverDurationMs = runtimeNow().unixMs - solverStartedAt;
        report.solverError = solveErr instanceof Error ? solveErr.message : String(solveErr);
        appendLog('info', `运行诊断资源状态:${JSON.stringify(report)}`);
        return failedOutcome(new Error(`GPU 求解器调用失败: ${report.solverError}`));
      }
    }

    report.durationMs = runtimeNow().unixMs - startedAt;
    appendLog('info', `运行诊断资源状态:${JSON.stringify(report)}`);
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage,
    };
  } catch (err) {
    return failedOutcome(err);
  }
}
