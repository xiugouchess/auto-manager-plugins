import {
  CLIENT_CLAUDE_CODE,
  CLIENT_CODEX,
  codexVersionFromAgent,
  defaultAgentForClient,
  clientForModel,
  normalizeAgent,
} from '../keepalive_profile.ts';
import { cloneMaps } from './any_keepalive_response.ts';

export type AnyKeepAliveStreamEventStatus = 'continue' | 'completed' | 'failed';

export interface AnyKeepAliveTurnRequest {
  sessionId: string;
  deviceId: string;
  message: string;
  history: Array<Record<string, unknown>>;
}

export interface AnyKeepAliveClientAdapter {
  readonly client: string;
  endpoint(raw: string): string;
  requestBody(model: string, turn: AnyKeepAliveTurnRequest): Record<string, unknown>;
  headers(agent: string, apiKey: string, sessionId: string): Record<string, string>;
  httpError(status: number, bodyText: string): Error;
  streamEventStatus(eventType: string): AnyKeepAliveStreamEventStatus;
}

export interface AnyKeepAliveClientProfile {
  client: string;
  model: string;
  agent: string;
  endpoint: string;
  claude1M: boolean;
  adapter: AnyKeepAliveClientAdapter;
}

const CLAUDE_VERSION = '2023-06-01';
const CLAUDE_BETA =
  'claude-code-20250219,interleaved-thinking-2025-05-14,context-management-2025-06-27,prompt-caching-scope-2026-01-05,advisor-tool-2026-03-01';
const CLAUDE_1M_BETA = 'context-1m-2025-08-07';
const CLAUDE_MAX_TOKENS = 4096;
const CLAUDE_SYSTEM_PROMPT = "You are Claude Code, Anthropic's official CLI for Claude.";
const CLAUDE_BILLING_HEADER = 'x-anthropic-billing-header: cc_version=2.1.308; cc_entrypoint=cli;';

const CODEX_REASONING_EFFORT = 'high';
const CODEX_ORIGINATOR = 'codex-tui';

export function anyKeepAliveUserHistoryItem(
  client: string,
  message: string,
): Record<string, unknown> {
  return {
    role: 'user',
    content: [
      {
        type: client === CLIENT_CODEX ? 'input_text' : 'text',
        text: message,
      },
    ],
  };
}

function removeCacheControl(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) removeCacheControl(item);
    return;
  }
  if (value !== null && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    delete rec.cache_control;
    for (const k of Object.keys(rec)) {
      removeCacheControl(rec[k]);
    }
  }
}

export function compactResponsePreview(bodyText: string): string {
  const fields = bodyText.trim().split(/\s+/).filter(Boolean);
  if (fields.length === 0) return '';
  const joined = fields.join(' ');
  return joined.length > 240 ? `${joined.slice(0, 240)}...` : joined;
}

function defaultHTTPError(status: number, bodyText: string): Error {
  const preview = compactResponsePreview(bodyText);
  if (preview === '') return new Error(`HTTP ${status}`);
  return new Error(`HTTP ${status}: ${preview}`);
}

export function isInvalidCodexRequestPayload(code: string, message: string): boolean {
  const c = code.trim();
  const m = message.trim();
  const lower = m.toLowerCase();
  if (c.toLowerCase() === 'invalid_responses_request' && lower.includes('invalid codex request')) {
    return true;
  }
  return lower.includes('invalid_responses_request') && lower.includes('invalid codex request');
}

function isInvalidCodexRequestResponse(status: number, bodyText: string): boolean {
  if (status !== 400 || bodyText.trim() === '') return false;
  try {
    const parsed = JSON.parse(bodyText) as { error?: { code?: string; message?: string } };
    return isInvalidCodexRequestPayload(
      String(parsed?.error?.code ?? ''),
      String(parsed?.error?.message ?? ''),
    );
  } catch {
    return false;
  }
}

export function anyKeepAliveAPIEndpoint(
  rawInput: string,
  endpoint: string,
  query = '',
): string {
  let raw = rawInput.trim();
  if (raw === '') throw new Error('平台地址不能为空');
  if (!raw.includes('://')) raw = `https://${raw}`;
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
  parsed.pathname = path.endsWith('/v1') ? `${path}/${endpoint}` : `${path}/v1/${endpoint}`;
  parsed.search = query ? `?${query.replace(/^\?/, '')}` : '';
  parsed.hash = '';
  return parsed.toString();
}

export class AnyKeepAliveCodexAdapter implements AnyKeepAliveClientAdapter {
  readonly client = CLIENT_CODEX;

  endpoint(raw: string): string {
    return anyKeepAliveAPIEndpoint(raw, 'responses', '');
  }

  requestBody(model: string, turn: AnyKeepAliveTurnRequest): Record<string, unknown> {
    const input = [
      ...cloneMaps(turn.history),
      anyKeepAliveUserHistoryItem(CLIENT_CODEX, turn.message),
    ];
    return {
      model,
      input,
      stream: true,
      reasoning: {
        effort: CODEX_REASONING_EFFORT,
        summary: 'auto',
      },
      include: ['reasoning.encrypted_content'],
      store: false,
      prompt_cache_key: turn.sessionId,
    };
  }

  headers(agent: string, apiKey: string, sessionId: string): Record<string, string> {
    const out: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      'User-Agent': agent,
      Originator: CODEX_ORIGINATOR,
      'Session-Id': sessionId,
      'Thread-Id': sessionId,
      'X-Client-Request-Id': sessionId,
    };
    const version = codexVersionFromAgent(agent);
    if (version !== '') {
      out.Version = version;
    }
    return out;
  }

  httpError(status: number, bodyText: string): Error {
    if (!isInvalidCodexRequestResponse(status, bodyText)) {
      return defaultHTTPError(status, bodyText);
    }
    const preview = compactResponsePreview(bodyText);
    if (preview === '') {
      return new Error(
        `HTTP ${status}: Codex 请求形态不支持，请检查 User-Agent/Originator/Version/prompt_cache_key`,
      );
    }
    return new Error(
      `HTTP ${status}: Codex 请求形态不支持，请检查 User-Agent/Originator/Version/prompt_cache_key: ${preview}`,
    );
  }

  streamEventStatus(eventType: string): AnyKeepAliveStreamEventStatus {
    switch (eventType) {
      case 'response.completed':
        return 'completed';
      case 'response.failed':
      case 'response.incomplete':
      case 'error':
        return 'failed';
      default:
        return 'continue';
    }
  }
}

export class AnyKeepAliveClaudeCodeAdapter implements AnyKeepAliveClientAdapter {
  readonly client = CLIENT_CLAUDE_CODE;
  readonly context1M: boolean;

  constructor(context1M: boolean) {
    this.context1M = context1M;
  }

  endpoint(raw: string): string {
    return anyKeepAliveAPIEndpoint(raw, 'messages', 'beta=true');
  }

  requestBody(model: string, turn: AnyKeepAliveTurnRequest): Record<string, unknown> {
    const messages = cloneMaps(turn.history);
    for (const msg of messages) {
      removeCacheControl(msg.content);
    }
    const userMsg = anyKeepAliveUserHistoryItem(CLIENT_CLAUDE_CODE, turn.message);
    (userMsg.content as Array<Record<string, unknown>>)[0].cache_control = { type: 'ephemeral' };
    messages.push(userMsg);
    return {
      model,
      max_tokens: CLAUDE_MAX_TOKENS,
      system: [
        { type: 'text', text: CLAUDE_BILLING_HEADER },
        {
          type: 'text',
          text: CLAUDE_SYSTEM_PROMPT,
          cache_control: { type: 'ephemeral' },
        },
      ],
      messages,
      metadata: {
        user_id: JSON.stringify({
          device_id: turn.deviceId,
          account_uuid: '',
          session_id: turn.sessionId,
        }),
      },
      stream: true,
    };
  }

  headers(agent: string, apiKey: string, sessionId: string): Record<string, string> {
    const beta = this.context1M ? `${CLAUDE_BETA},${CLAUDE_1M_BETA}` : CLAUDE_BETA;
    return {
      'x-api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': agent,
      'x-claude-code-session-id': sessionId,
      'anthropic-version': CLAUDE_VERSION,
      'anthropic-beta': beta,
      'anthropic-dangerous-direct-browser-access': 'true',
      'X-App': 'cli',
    };
  }

  httpError(status: number, bodyText: string): Error {
    return defaultHTTPError(status, bodyText);
  }

  streamEventStatus(eventType: string): AnyKeepAliveStreamEventStatus {
    switch (eventType) {
      case 'message_stop':
        return 'completed';
      case 'error':
        return 'failed';
      default:
        return 'continue';
    }
  }
}

export function resolveAnyKeepAliveProfile(cfg: {
  platformUrl: string;
  model: string;
  agent: string;
  claude1M: boolean;
}): AnyKeepAliveClientProfile {
  const model = cfg.model.trim();
  if (model === '') throw new Error('模型不能为空');
  let agent = normalizeAgent(model, cfg.agent);
  const client = clientForModel(model);
  if (client === '') throw new Error(`不支持的模型客户端类型: ${model}`);
  if (agent.trim() === '') agent = defaultAgentForClient(client);
  if (agent.trim() === '') throw new Error('客户端 Agent 不能为空');
  const adapter =
    client === CLIENT_CODEX
      ? new AnyKeepAliveCodexAdapter()
      : new AnyKeepAliveClaudeCodeAdapter(cfg.claude1M);
  const endpoint = adapter.endpoint(cfg.platformUrl);
  return {
    client: adapter.client,
    model,
    agent,
    endpoint,
    claude1M: cfg.claude1M,
    adapter,
  };
}
