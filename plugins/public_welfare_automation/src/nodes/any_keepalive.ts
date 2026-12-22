import { outcomeComplete, type NodeOutcome } from '@am/sdk';
import {
  httpRequest,
  NODE_RESULT,
  runtimeLog,
  runtimeNow,
  runtimeSetLastProxy,
  runtimeSleep,
} from '@am/compat';
import {
  ANY_KEEPALIVE_SESSION_MODE_NEW,
  ANY_KEEPALIVE_SESSION_MODE_PERSISTENT,
  MODULE_SETTING_ANY_KEEPALIVE_AGENT,
  MODULE_SETTING_ANY_KEEPALIVE_API_KEY,
  MODULE_SETTING_ANY_KEEPALIVE_CLAUDE_1M_CONTEXT,
  MODULE_SETTING_ANY_KEEPALIVE_MESSAGES,
  MODULE_SETTING_ANY_KEEPALIVE_MODEL,
  MODULE_SETTING_ANY_KEEPALIVE_PLATFORM_URL,
  MODULE_SETTING_ANY_KEEPALIVE_RANDOM_APPEND_TEXT,
  MODULE_SETTING_ANY_KEEPALIVE_RANDOM_MESSAGE,
  MODULE_SETTING_ANY_KEEPALIVE_SESSION_MODE,
  MODULE_SETTING_ANY_KEEPALIVE_TRY_UNTIL_SUCCESS,
} from '../contract.ts';
import { normalizeBoolValue, normalizeTextList } from '../config.ts';
import {
  appendProgressLog,
  applyRunProxy,
  cleanupRuntimeResources,
  cryptoRandInt,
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
import {
  type AnyKeepAliveClientAdapter,
  type AnyKeepAliveClientProfile,
  type AnyKeepAliveTurnRequest,
  resolveAnyKeepAliveProfile,
} from './any_keepalive_adapters.ts';
import {
  anyKeepAliveJSONResponseStatus,
  anyKeepAlivePayloadFailureMessage,
  AnyKeepAliveResponseCapture,
  type AnyKeepAliveResponseResult,
} from './any_keepalive_response.ts';
import { AnyKeepAliveConversation, normalizeBearerAPIKey } from './any_keepalive_session.ts';

const ANY_KEEPALIVE_HTTP_TIMEOUT_MS = 10 * 60_000;
const ANY_KEEPALIVE_RETRY_INTERVAL_MS = 3000;
const ANY_KEEPALIVE_APPEND_TEXT_MIN_CHARS = 200;
const ANY_KEEPALIVE_APPEND_TEXT_MAX_CHARS = 300;
const ANY_KEEPALIVE_PROGRESS_SLOT = 'any-keepalive-request';

export interface AnyKeepAliveConfig {
  platformUrl: string;
  apiKey: string;
  model: string;
  agent: string;
  claude1M: boolean;
  sessionMode: string;
  messages: string[];
  randomMessage: boolean;
  tryUntilSuccess: boolean;
  randomAppendText: string;
}

export function anyKeepAliveConfigFromModule(
  moduleConfig: Record<string, unknown>,
): AnyKeepAliveConfig {
  return {
    platformUrl: String(moduleConfig[MODULE_SETTING_ANY_KEEPALIVE_PLATFORM_URL] ?? '').trim(),
    apiKey: normalizeTextList(moduleConfig[MODULE_SETTING_ANY_KEEPALIVE_API_KEY]).join('\n'),
    model: String(moduleConfig[MODULE_SETTING_ANY_KEEPALIVE_MODEL] ?? '').trim(),
    agent: String(moduleConfig[MODULE_SETTING_ANY_KEEPALIVE_AGENT] ?? '').trim(),
    claude1M: normalizeBoolValue(moduleConfig[MODULE_SETTING_ANY_KEEPALIVE_CLAUDE_1M_CONTEXT]),
    sessionMode: String(moduleConfig[MODULE_SETTING_ANY_KEEPALIVE_SESSION_MODE] ?? '').trim(),
    messages: normalizeTextList(moduleConfig[MODULE_SETTING_ANY_KEEPALIVE_MESSAGES]),
    randomMessage: normalizeBoolValue(moduleConfig[MODULE_SETTING_ANY_KEEPALIVE_RANDOM_MESSAGE]),
    tryUntilSuccess: normalizeBoolValue(
      moduleConfig[MODULE_SETTING_ANY_KEEPALIVE_TRY_UNTIL_SUCCESS],
    ),
    randomAppendText: String(
      moduleConfig[MODULE_SETTING_ANY_KEEPALIVE_RANDOM_APPEND_TEXT] ?? '',
    ).trim(),
  };
}

function singleAPIKey(cfg: AnyKeepAliveConfig): string {
  const keys = normalizeTextList(cfg.apiKey);
  if (keys.length === 0) throw new Error('API Key 不能为空');
  if (keys.length > 1) throw new Error('any保活仅支持一个 API Key；请为其它 API Key 新建任务');
  return keys[0];
}

function resolveSessionMode(cfg: AnyKeepAliveConfig): string {
  const m = cfg.sessionMode.trim();
  if (m === '' || m === ANY_KEEPALIVE_SESSION_MODE_NEW) {
    return ANY_KEEPALIVE_SESSION_MODE_NEW;
  }
  if (m === ANY_KEEPALIVE_SESSION_MODE_PERSISTENT) {
    return ANY_KEEPALIVE_SESSION_MODE_PERSISTENT;
  }
  throw new Error(`不支持的会话模式: ${cfg.sessionMode}`);
}

export function randomAnyKeepAliveAppendText(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  const chars = Array.from(trimmed);
  if (chars.length <= ANY_KEEPALIVE_APPEND_TEXT_MAX_CHARS) {
    return trimmed;
  }
  const span = ANY_KEEPALIVE_APPEND_TEXT_MAX_CHARS - ANY_KEEPALIVE_APPEND_TEXT_MIN_CHARS + 1;
  const length = Math.min(chars.length, ANY_KEEPALIVE_APPEND_TEXT_MIN_CHARS + cryptoRandInt(span));
  const start = cryptoRandInt(chars.length - length + 1);
  return chars.slice(start, start + length).join('');
}

export function messageForCall(cfg: AnyKeepAliveConfig): string {
  if (cfg.messages.length === 0) return '';
  const base =
    !cfg.randomMessage || cfg.messages.length === 1
      ? cfg.messages[0]
      : cfg.messages[cryptoRandInt(cfg.messages.length)];
  const snippet = randomAnyKeepAliveAppendText(cfg.randomAppendText);
  if (!snippet) return base;
  return `${base.trim()}\n\n${snippet}`;
}

function firstNonEmptyStatus(...values: string[]): string {
  for (const v of values) {
    const trimmed = v.trim();
    if (trimmed !== '') return trimmed;
  }
  return '';
}

function classifyStreamEvent(
  adapter: AnyKeepAliveClientAdapter,
  eventName: string,
  dataStr: string,
): { status: 'continue' | 'completed' | 'failed'; responseStatus: string; message: string } {
  if (dataStr.trim() === '[DONE]') {
    return { status: 'completed', responseStatus: '[DONE]', message: '' };
  }
  const evName = eventName.trim().toLowerCase();
  let evType = '';
  try {
    const payload = JSON.parse(dataStr) as Record<string, unknown>;
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      evType = typeof payload.type === 'string' ? payload.type.trim().toLowerCase() : '';
      const failure = anyKeepAlivePayloadFailureMessage(payload);
      if (failure !== '') {
        return {
          status: 'failed',
          responseStatus: firstNonEmptyStatus(evType, evName),
          message: failure,
        };
      }
    }
  } catch {
    // ignore JSON error here; strict mode catches earlier
  }
  const typeStatus = adapter.streamEventStatus(evType);
  const nameStatus = adapter.streamEventStatus(evName);
  if (typeStatus === 'failed') {
    return {
      status: 'failed',
      responseStatus: firstNonEmptyStatus(evType, evName),
      message: evType,
    };
  }
  if (nameStatus === 'failed') {
    return {
      status: 'failed',
      responseStatus: firstNonEmptyStatus(evType, evName),
      message: evName,
    };
  }
  if (typeStatus === 'completed' || nameStatus === 'completed') {
    return {
      status: 'completed',
      responseStatus: firstNonEmptyStatus(evType, evName),
      message: '',
    };
  }
  return { status: 'continue', responseStatus: '', message: '' };
}

export function consumeAnyKeepAliveResponseText(
  rawResponseText: string,
  adapter: AnyKeepAliveClientAdapter,
  allowDone: boolean,
): AnyKeepAliveResponseResult {
  const capture = new AnyKeepAliveResponseCapture(adapter.client);
  const strictCompletion = !allowDone;
  let stream = false;
  let eventName = '';
  let dataLines: string[] = [];
  const bodyLines: string[] = [];

  const finishEvent = (): { done: boolean; result: AnyKeepAliveResponseResult } => {
    if (!stream || (eventName === '' && dataLines.length === 0)) {
      eventName = '';
      dataLines = [];
      return { done: false, result: capture.result('') };
    }
    const eventData = dataLines.join('\n');
    if (eventData.trim() === '[DONE]' && !allowDone) {
      eventName = '';
      dataLines = [];
      throw new Error('流式响应收到 [DONE]，但未收到完成事件');
    }
    let payload: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(eventData) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        payload = parsed as Record<string, unknown>;
      }
    } catch {
      payload = null;
    }
    if (strictCompletion && !payload) {
      eventName = '';
      dataLines = [];
      throw new Error('流式事件不是有效的 JSON 对象');
    }
    let eventType = eventName;
    if (payload) {
      const payloadType = typeof payload.type === 'string' ? payload.type.trim() : '';
      if (strictCompletion && payloadType === '') {
        eventName = '';
        dataLines = [];
        throw new Error('流式事件缺少 type');
      }
      if (
        strictCompletion &&
        eventName !== '' &&
        eventName.trim().toLowerCase() !== payloadType.toLowerCase()
      ) {
        eventName = '';
        dataLines = [];
        throw new Error('流式事件名称与 payload type 不一致');
      }
      eventType = firstNonEmptyStatus(payloadType, eventName);
      capture.observe(eventType, payload);
    }
    const classified = classifyStreamEvent(adapter, eventName, eventData);
    eventName = '';
    dataLines = [];
    if (classified.status === 'completed') {
      if (strictCompletion && payload) {
        capture.validateStreamTerminal(eventType, payload);
      }
      const res = capture.result(classified.responseStatus);
      res.replayable = strictCompletion;
      return { done: true, result: res };
    }
    if (classified.status === 'failed') {
      const err = new Error(`响应失败: ${classified.message}`) as Error & {
        responseStatus?: string;
      };
      err.responseStatus = classified.responseStatus;
      throw err;
    }
    return { done: false, result: capture.result('') };
  };

  const lines = rawResponseText.split(/\r?\n/);
  for (const line of lines) {
    if (line === '') {
      if (stream) {
        const ev = finishEvent();
        if (ev.done) return ev.result;
      }
    } else if (line.startsWith(':')) {
      stream = true;
      bodyLines.length = 0;
    } else if (line.startsWith('event:')) {
      stream = true;
      bodyLines.length = 0;
      eventName = line.slice('event:'.length).trim();
    } else if (line.startsWith('data:')) {
      stream = true;
      bodyLines.length = 0;
      dataLines.push(line.slice('data:'.length).trim());
    } else if (!stream) {
      bodyLines.push(line);
    }
  }

  const tail = finishEvent();
  if (tail.done) return tail.result;
  if (stream) {
    throw new Error('流式响应未收到完成事件');
  }
  const bodyText = bodyLines.join('\n').trim();
  if (bodyText === '') {
    throw new Error('响应为空');
  }
  const status = anyKeepAliveJSONResponseStatus(bodyText);
  let payload: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(bodyText) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>;
      const failure = anyKeepAlivePayloadFailureMessage(payload);
      if (failure !== '') {
        const err = new Error(`响应失败: ${failure}`) as Error & { responseStatus?: string };
        err.responseStatus = status;
        throw err;
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('响应失败:')) {
      throw err;
    }
    payload = null;
  }

  if (!payload) {
    if (strictCompletion) {
      throw new Error('完整响应不是有效的 JSON 对象');
    }
  } else {
    capture.observeFull(payload);
    if (strictCompletion) {
      capture.validateFull(payload);
    }
  }
  const res = capture.result(status);
  res.replayable = strictCompletion;
  return res;
}

export function sendAnyKeepAliveRequest(
  profile: AnyKeepAliveClientProfile,
  apiKey: string,
  turn: AnyKeepAliveTurnRequest,
  waitForCompletion: boolean,
  proxyBinding?: ProxyBinding,
): AnyKeepAliveResponseResult {
  const token = normalizeBearerAPIKey(apiKey);
  if (!token) throw new Error('API Key 不能为空');
  const message = turn.message.trim();
  if (!message) throw new Error('测试信息不能为空');
  if (!turn.sessionId.trim()) throw new Error('保活会话 ID 不能为空');
  if (profile.client === 'claude_code' && !turn.deviceId.trim()) {
    throw new Error('Claude 保活设备 ID 不能为空');
  }

  const reqTurn: AnyKeepAliveTurnRequest = { ...turn, message };
  const body = JSON.stringify(profile.adapter.requestBody(profile.model, reqTurn));
  const headers = profile.adapter.headers(profile.agent, token, reqTurn.sessionId);

  const resp = httpRequest({
    method: 'POST',
    url: profile.endpoint,
    headers,
    body,
    proxy: proxyUrlForBinding(proxyBinding),
    timeoutMs: ANY_KEEPALIVE_HTTP_TIMEOUT_MS,
  });

  const respText = resp.text();
  if (resp.status < 200 || resp.status >= 300) {
    throw profile.adapter.httpError(resp.status, respText);
  }
  const result = consumeAnyKeepAliveResponseText(
    respText,
    profile.adapter,
    !waitForCompletion,
  );
  if (waitForCompletion && result.assistantItems.length === 0) {
    throw new Error('完成事件缺少可重放的助手输出');
  }
  return result;
}

export function anyKeepAlive(req: ExecuteNodeRequest): NodeOutcome {
  try {
    const cfg = anyKeepAliveConfigFromModule(taskModuleConfig(req));
    const profile = resolveAnyKeepAliveProfile(cfg);
    const apiKey = singleAPIKey(cfg);
    if (cfg.messages.length === 0) {
      throw new Error('测试信息不能为空');
    }
    const sessionMode = resolveSessionMode(cfg);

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
        // ignore if deferred
      }
      runtimeLog('info', `代理已准备:${proxyBindingLabel(proxyBinding)}。`);
      resources.flush();
    }

    const conversation = AnyKeepAliveConversation.prepare(profile, apiKey, sessionMode);
    const message = messageForCall(cfg);
    const turn = conversation.turn(message);
    const boolStr = (v: boolean) => (v ? '是' : '否');
    const modeLabel =
      sessionMode === ANY_KEEPALIVE_SESSION_MODE_PERSISTENT ? '单会话缓存' : '每次运行新会话';
    runtimeLog(
      'info',
      `any保活开始：平台=${profile.endpoint}，模型=${profile.model}，客户端=${profile.client}，会话模式=${modeLabel}，随机信息=${boolStr(cfg.randomMessage)}，尝试至正常=${boolStr(cfg.tryUntilSuccess)}，随机附加文本=${boolStr(cfg.randomAppendText !== '')}。`,
    );

    const waitForCompletion = sessionMode === ANY_KEEPALIVE_SESSION_MODE_PERSISTENT;
    let attempts = 0;
    let result: AnyKeepAliveResponseResult;
    while (true) {
      attempts++;
      if (cfg.tryUntilSuccess) {
        appendProgressLog(ANY_KEEPALIVE_PROGRESS_SLOT, 'info', `第${attempts}次保活请求中。`);
      }
      try {
        result = sendAnyKeepAliveRequest(
          profile,
          apiKey,
          turn,
          waitForCompletion,
          proxyBinding,
        );
        if (cfg.tryUntilSuccess) {
          const stLabel = result.status.trim() || '已完成';
          appendProgressLog(
            ANY_KEEPALIVE_PROGRESS_SLOT,
            'info',
            `第${attempts}次保活成功，上游回复状态：${stLabel}。`,
          );
        } else if (result.status !== '') {
          runtimeLog('info', `上游回复状态：${result.status}。`);
        }
        break;
      } catch (err) {
        if (isCanceledOrDeadline(err)) {
          if (cfg.tryUntilSuccess) {
            appendProgressLog(
              ANY_KEEPALIVE_PROGRESS_SLOT,
              'error',
              `第${attempts}次保活失败：${err instanceof Error ? err.message : String(err)}。`,
            );
          }
          throw err;
        }
        const respStatus = (err as { responseStatus?: string }).responseStatus ?? '';
        if (!cfg.tryUntilSuccess) {
          if (respStatus !== '') {
            runtimeLog('error', `上游回复状态：${respStatus}。`);
          }
          runtimeLog(
            'error',
            `any保活失败：${err instanceof Error ? err.message : String(err)}`,
          );
          throw err;
        }
        appendProgressLog(
          ANY_KEEPALIVE_PROGRESS_SLOT,
          'warn',
          `第${attempts}次保活失败：${err instanceof Error ? err.message : String(err)}；${Math.round(ANY_KEEPALIVE_RETRY_INTERVAL_MS / 1000)}秒后重试。`,
        );
        runtimeSleep(ANY_KEEPALIVE_RETRY_INTERVAL_MS);
      }
    }

    const { tokenCount, rotated } = conversation.commit(profile, message, result);
    if (rotated) {
      runtimeLog('info', `单会话上下文达到 ${tokenCount} Token，已清理历史并建立下一会话。`);
    }
    if (attempts > 1) {
      runtimeLog('info', `any保活成功：共尝试 ${attempts} 次。`);
    } else {
      runtimeLog('info', 'any保活成功。');
    }
    return outcomeComplete();
  } catch (err) {
    if (isCanceledOrDeadline(err)) {
      throw err;
    }
    return failedOutcome(err);
  }
}

export function anyKeepAliveComplete(req: ExecuteNodeRequest): NodeOutcome {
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

void runtimeNow;
