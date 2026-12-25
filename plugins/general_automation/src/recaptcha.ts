import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  base64ToBytes,
  browserSolveRecaptchaV2,
  controlNodesRecognizeRecaptchaGridBatch,
  runtimeNow,
} from '@am/compat';
import {
  MODULE_SETTING_RECAPTCHA_SOLVE_COMPLETION_MODE,
  MODULE_SETTING_RECAPTCHA_SOLVE_ROUND_LIMIT,
  NEXBROWSER_CAPTCHA_CHALLENGE_URL,
  NEXBROWSER_CAPTCHA_TIMEOUT_SECONDS,
  RECAPTCHA_SOLVE_COMPLETION_FIXED_ROUNDS,
  RECAPTCHA_SOLVE_COMPLETION_TOKEN,
  RECAPTCHA_SOLVE_MAX_ROUND_LIMIT,
} from './contract.ts';
import {
  appendLog,
  asTaskObj,
  failedOutcome,
  getStoredBrowserNode,
  getStoredProxyBinding,
  proxyBindingLabel,
  resolveNexRecaptchaDiagnosticSiteKey,
  taskExecutionID,
  taskWorkerID,
} from './runtime.ts';

export const RECAPTCHA_QUEUE_COMMAND_COUNT = 6;

export interface RecaptchaGridBatchItem {
  index: number;
  result?: Record<string, unknown>;
  error?: string;
}

export interface RecaptchaQueueCommandResult {
  index: number;
  error?: string;
  agentId?: string;
  workerCount?: number;
  runningAtSubmit?: number;
  runningAtStart?: number;
  pendingAtSubmit?: number;
  pendingAtStart?: number;
  queueWaitMs?: number;
  commandState?: string;
  device?: string;
  [key: string]: unknown;
}

export interface RecaptchaQueueAgentSummary {
  agentId: string;
  workerCount: number;
  commandCount: number;
  maxPending: number;
  maxRunning: number;
  maxQueueWaitMs: number;
}

export interface RecaptchaQueueSummary {
  agents: RecaptchaQueueAgentSummary[];
  commandCount: number;
  failedCount: number;
  maxPendingAtSubmit: number;
  maxRunningAtSubmit: number;
  maxPendingAtStart: number;
  maxRunningAtStart: number;
  maxWorkerCount: number;
  maxQueueWaitMs: number;
  durationMs: number;
  commands: RecaptchaQueueCommandResult[];
}

export function detectImageMimeType(raw: Uint8Array): string {
  if (raw.length >= 6) {
    const header6 = String.fromCharCode(...raw.slice(0, 6));
    if (header6 === 'GIF87a' || header6 === 'GIF89a') return 'image/gif';
  }
  if (raw.length >= 8) {
    if (
      raw[0] === 0x89 &&
      raw[1] === 0x50 &&
      raw[2] === 0x4e &&
      raw[3] === 0x47 &&
      raw[4] === 0x0d &&
      raw[5] === 0x0a &&
      raw[6] === 0x1a &&
      raw[7] === 0x0a
    ) {
      return 'image/png';
    }
  }
  if (raw.length >= 3 && raw[0] === 0xff && raw[1] === 0xd8 && raw[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    raw.length >= 12 &&
    String.fromCharCode(...raw.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...raw.slice(8, 12)) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return 'application/octet-stream';
}

export function recaptchaDiagnosticImageDataURL(encoded: string): string {
  const clean = encoded.trim();
  if (!clean) {
    throw new Error('reCAPTCHA 原图为空');
  }
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(clean);
  } catch (err) {
    throw new Error(
      `reCAPTCHA 原图 base64 无效: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const mime = detectImageMimeType(bytes);
  if (!['image/gif', 'image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
    throw new Error(`reCAPTCHA 原图格式无效: ${mime}`);
  }
  return `data:${mime};base64,${clean}`;
}

export function recaptchaSolveOptions(mod: Record<string, unknown> | undefined): {
  mode: string;
  roundLimit: number;
} {
  const mode = mod?.[MODULE_SETTING_RECAPTCHA_SOLVE_COMPLETION_MODE];
  if (typeof mode !== 'string') {
    throw new Error('reCAPTCHA 结束条件配置不是当前格式');
  }
  if (mode === RECAPTCHA_SOLVE_COMPLETION_TOKEN) {
    return { mode, roundLimit: 0 };
  }
  if (mode === RECAPTCHA_SOLVE_COMPLETION_FIXED_ROUNDS) {
    const limit = mod?.[MODULE_SETTING_RECAPTCHA_SOLVE_ROUND_LIMIT];
    if (
      typeof limit !== 'number' ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > RECAPTCHA_SOLVE_MAX_ROUND_LIMIT
    ) {
      throw new Error('reCAPTCHA 题目轮数配置不是当前格式');
    }
    return { mode, roundLimit: limit };
  }
  throw new Error(`reCAPTCHA 结束条件无效: ${mode}`);
}

function logDiagnosticProxy(): void {
  const binding = getStoredProxyBinding();
  if (!binding?.enabled) {
    appendLog('info', 'reCAPTCHA 诊断控制节点使用直连出口。');
    return;
  }
  const exit = (binding.ipAddress ?? '').trim() || proxyBindingLabel(binding);
  appendLog('info', `reCAPTCHA 诊断控制节点代理出口:${exit}。`);
}

export function summarizeRecaptchaGridBatch(
  batch: { durationMs: number; results: RecaptchaGridBatchItem[] },
): { summary: RecaptchaQueueSummary; errors: string[] } {
  const items = [...(batch.results ?? [])].sort((a, b) => a.index - b.index);
  const summary: RecaptchaQueueSummary = {
    agents: [],
    commandCount: items.length,
    failedCount: 0,
    maxPendingAtSubmit: 0,
    maxRunningAtSubmit: 0,
    maxPendingAtStart: 0,
    maxRunningAtStart: 0,
    maxWorkerCount: 0,
    maxQueueWaitMs: 0,
    durationMs: Number(batch.durationMs ?? 0),
    commands: [],
  };

  const errors: string[] = [];
  const agents = new Map<string, RecaptchaQueueAgentSummary>();

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const displayIndex = i + 1;
    const res = (item.result ?? {}) as Record<string, unknown>;
    const command: RecaptchaQueueCommandResult = {
      ...res,
      index: displayIndex,
      ...(item.error ? { error: item.error } : {}),
    };

    if (item.error) {
      summary.failedCount += 1;
      errors.push(`命令${displayIndex}: ${item.error}`);
    } else {
      const agentId = String(res.agentId ?? '');
      const workerCount = Number(res.workerCount ?? 0);
      const runningAtSubmit = Number(res.runningAtSubmit ?? 0);
      const runningAtStart = Number(res.runningAtStart ?? 0);
      const pendingAtSubmit = Number(res.pendingAtSubmit ?? 0);
      const pendingAtStart = Number(res.pendingAtStart ?? 0);
      const queueWaitMs = Number(res.queueWaitMs ?? 0);

      if (
        !agentId ||
        workerCount <= 0 ||
        runningAtSubmit < 0 ||
        runningAtStart < 0 ||
        runningAtSubmit > workerCount ||
        runningAtStart > workerCount
      ) {
        errors.push(`命令${displayIndex}: 无效的 Agent/workerCount/running 元数据`);
      } else {
        let agent = agents.get(agentId);
        if (!agent) {
          agent = {
            agentId,
            workerCount,
            commandCount: 0,
            maxPending: 0,
            maxRunning: 0,
            maxQueueWaitMs: 0,
          };
          agents.set(agentId, agent);
        } else if (agent.workerCount !== workerCount) {
          errors.push(`命令${displayIndex}: Agent workerCount 不一致`);
        }
        agent.commandCount += 1;
        agent.maxPending = Math.max(agent.maxPending, pendingAtSubmit, pendingAtStart);
        agent.maxRunning = Math.max(agent.maxRunning, runningAtSubmit, runningAtStart);
        agent.maxQueueWaitMs = Math.max(agent.maxQueueWaitMs, queueWaitMs);
      }

      summary.maxPendingAtSubmit = Math.max(summary.maxPendingAtSubmit, pendingAtSubmit);
      summary.maxRunningAtSubmit = Math.max(summary.maxRunningAtSubmit, runningAtSubmit);
      summary.maxPendingAtStart = Math.max(summary.maxPendingAtStart, pendingAtStart);
      summary.maxRunningAtStart = Math.max(summary.maxRunningAtStart, runningAtStart);
      summary.maxWorkerCount = Math.max(summary.maxWorkerCount, workerCount);
      summary.maxQueueWaitMs = Math.max(summary.maxQueueWaitMs, queueWaitMs);
    }

    summary.commands.push(command);
  }

  summary.agents = [...agents.values()].sort((a, b) => a.agentId.localeCompare(b.agentId));
  if (
    errors.length === 0 &&
    summary.maxPendingAtSubmit === 0 &&
    summary.maxPendingAtStart === 0 &&
    summary.maxQueueWaitMs === 0
  ) {
    errors.push('未形成 GPU 队列: 没有实际 pending/queueWait 证据');
  }
  return { summary, errors };
}

export function executeRecaptchaInspect(_req: NodeRequest): NodeOutcome {
  try {
    const node = getStoredBrowserNode();
    logDiagnosticProxy();
    let siteKey: string;
    try {
      siteKey = resolveNexRecaptchaDiagnosticSiteKey();
    } catch (err) {
      return failedOutcome(
        new Error(
          `读取 NexBrowser reCAPTCHA sitekey 失败: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
    }

    const res = browserSolveRecaptchaV2(
      {
        siteKey,
        pageMode: 'loopback_page',
        pageUrl: NEXBROWSER_CAPTCHA_CHALLENGE_URL,
        timeoutMs: NEXBROWSER_CAPTCHA_TIMEOUT_SECONDS * 1000,
        stopAfterRounds: 1,
      },
      {},
      node,
    );
    const inspection = (res.recaptcha ?? res) as Record<string, unknown>;
    if (inspection.checkboxOnly) {
      const durationSec = Number(inspection.durationMs ?? 0) / 1000;
      return {
        status: 'complete',
        resultCode: 'success',
        resultMessage: `checkbox-only，耗时 ${durationSec.toFixed(3)}s`,
      };
    }

    const rows = Number(inspection.rows ?? 0);
    const cols = Number(inspection.cols ?? 0);
    const prompt = String(inspection.prompt ?? '').replace(/\s+/g, ' ').trim();
    const imgWidth = Number(inspection.imageWidth ?? 0);
    const imgHeight = Number(inspection.imageHeight ?? 0);
    appendLog(
      'info',
      `reCAPTCHA 首题类型:${rows}x${cols}，题目:${prompt}，原图:${imgWidth}x${imgHeight}。`,
    );

    if (rows === 3 && cols === 3) {
      return {
        status: 'complete',
        resultCode: 'success',
        resultMessage: `3x3 ${prompt}`,
      };
    }

    const imageURL = recaptchaDiagnosticImageDataURL(String(inspection.imageBase64 ?? ''));
    appendLog('warn', `reCAPTCHA 异常原图:${imageURL}`);
    return failedOutcome(new Error(`识别到异常 reCAPTCHA 题型:${rows}x${cols}，原图已输出到日志`));
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeRecaptchaSolve(req: NodeRequest): NodeOutcome {
  try {
    const node = getStoredBrowserNode();
    logDiagnosticProxy();
    let siteKey: string;
    try {
      siteKey = resolveNexRecaptchaDiagnosticSiteKey();
    } catch (err) {
      return failedOutcome(
        new Error(
          `读取 NexBrowser reCAPTCHA sitekey 失败: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
    }
    const options = recaptchaSolveOptions(asTaskObj(req).config?.module);
    const stopAfterRounds =
      options.mode === RECAPTCHA_SOLVE_COMPLETION_FIXED_ROUNDS ? options.roundLimit : 0;
    const startedAt = runtimeNow().unixMs;

    const unified = browserSolveRecaptchaV2(
      {
        siteKey,
        pageMode: 'loopback_page',
        pageUrl: NEXBROWSER_CAPTCHA_CHALLENGE_URL,
        timeoutMs: NEXBROWSER_CAPTCHA_TIMEOUT_SECONDS * 1000,
        stopAfterRounds,
      },
      {},
      node,
    );

    const recaptcha = (unified.recaptcha ?? unified) as Record<string, unknown>;
    const token = String(recaptcha.token ?? unified.token ?? '').trim();
    const rounds = Number(recaptcha.rounds ?? unified.rounds ?? 0);
    const completionReason = String(recaptcha.completionReason ?? unified.completionReason ?? '');
    const phase = String(unified.phase ?? completionReason);

    const summaryPayload = {
      runID: taskExecutionID(req),
      taskID: String(asTaskObj(req).id ?? ''),
      workerID: taskWorkerID(req),
      completionMode: options.mode,
      completionReason,
      configuredRoundLimit: options.roundLimit,
      totalRounds: rounds,
      tokenState: token ? 'ready' : 'empty',
      durationMs: runtimeNow().unixMs - startedAt,
      pageDurationMs: Number(recaptcha.pageDurationMs ?? 0),
      prepareDurationMs: Number(recaptcha.prepareDurationMs ?? 0),
      inferenceDurationMs: Number(recaptcha.inferenceDurationMs ?? 0),
    };
    appendLog('info', `reCAPTCHA 诊断汇总:${JSON.stringify(summaryPayload)}`);

    if (unified.error && !(options.mode === RECAPTCHA_SOLVE_COMPLETION_FIXED_ROUNDS && phase === 'round_limit')) {
      return failedOutcome(new Error(`求解 reCAPTCHA 失败: ${String(unified.error)}`));
    }
    if (options.mode === RECAPTCHA_SOLVE_COMPLETION_TOKEN && !token) {
      return failedOutcome(
        new Error(
          `求解 reCAPTCHA 未获得 token（phase=${phase || 'unknown'}，结束原因:${completionReason || 'unknown'}）`,
        ),
      );
    }

    let message = `已完成 ${rounds} 轮题目，结束原因:${completionReason}`;
    if (token) {
      message += `，token 长度:${token.length}`;
    }
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: message,
    };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeRecaptchaQueue(_req: NodeRequest): NodeOutcome {
  try {
    const node = getStoredBrowserNode();
    logDiagnosticProxy();
    let siteKey: string;
    try {
      siteKey = resolveNexRecaptchaDiagnosticSiteKey();
    } catch (err) {
      return failedOutcome(
        new Error(
          `读取 NexBrowser reCAPTCHA sitekey 失败: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
    }

    const captured = browserSolveRecaptchaV2(
      {
        siteKey,
        pageMode: 'loopback_page',
        pageUrl: NEXBROWSER_CAPTCHA_CHALLENGE_URL,
        timeoutMs: NEXBROWSER_CAPTCHA_TIMEOUT_SECONDS * 1000,
        stopAfterRounds: 1,
      },
      {},
      node,
    );
    const inspection = (captured.recaptcha ?? captured) as Record<string, unknown>;
    if (inspection.checkboxOnly) {
      return failedOutcome(new Error('reCAPTCHA 本轮没有图片题，请重新运行队列诊断'));
    }

    const imageBase64 = String(inspection.imageBase64 ?? '');
    const imageURL = recaptchaDiagnosticImageDataURL(imageBase64);
    appendLog('info', `reCAPTCHA GPU队列诊断原图:${imageURL}`);

    const singleReq: Record<string, unknown> = {
      type: 'recaptcha_v2_image_grid',
      prompt: String(inspection.prompt ?? ''),
      rows: Number(inspection.rows ?? 3),
      cols: Number(inspection.cols ?? 3),
      imageBase64,
      imageSource: String(inspection.imageSource ?? ''),
      imageWidth: Number(inspection.imageWidth ?? 0),
      imageHeight: Number(inspection.imageHeight ?? 0),
      timeoutSeconds: 30,
    };
    const requests = Array.from({ length: RECAPTCHA_QUEUE_COMMAND_COUNT }, () => ({ ...singleReq }));

    const batchRes = controlNodesRecognizeRecaptchaGridBatch(requests, {
      provider: 'vision_ai_recaptcha_solver',
      device: 'cuda',
    });

    const { summary, errors } = summarizeRecaptchaGridBatch(batchRes);
    appendLog('info', `reCAPTCHA GPU队列诊断汇总:${JSON.stringify(summary)}`);

    if (errors.length > 0) {
      return failedOutcome(new Error(`reCAPTCHA GPU队列诊断失败: ${errors.join('; ')}`));
    }
    if (
      summary.maxPendingAtSubmit === 0 &&
      summary.maxPendingAtStart === 0 &&
      summary.maxQueueWaitMs === 0
    ) {
      return failedOutcome(
        new Error(
          `未形成 GPU 队列重叠:workerCount=${summary.maxWorkerCount} running=${summary.maxRunningAtStart} pending=${summary.maxPendingAtStart} queueWaitMs=${summary.maxQueueWaitMs}`,
        ),
      );
    }

    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: `${RECAPTCHA_QUEUE_COMMAND_COUNT} 条命令，最大并发 ${summary.maxRunningAtStart}，pending 峰值 ${summary.maxPendingAtStart}，最长排队 ${summary.maxQueueWaitMs}ms`,
    };
  } catch (err) {
    return failedOutcome(err);
  }
}
