import { persistentDataGet, persistentDataUpdate, runtimeNow } from '@am/compat';
import { ANY_KEEPALIVE_SESSION_MODE_PERSISTENT } from '../contract.ts';
import { CLIENT_CLAUDE_CODE, CLIENT_CODEX } from '../keepalive_profile.ts';
import {
  anyKeepAliveUserHistoryItem,
  type AnyKeepAliveClientProfile,
  type AnyKeepAliveTurnRequest,
} from './any_keepalive_adapters.ts';
import { cloneMaps, type AnyKeepAliveResponseResult } from './any_keepalive_response.ts';

export const ANY_KEEPALIVE_PERSISTENT_DATA_KEY = 'anyKeepAliveSession';
export const ANY_KEEPALIVE_SESSION_STATE_VERSION = 1;
export const ANY_KEEPALIVE_SESSION_TOKEN_LIMIT = 100_000;

export interface AnyKeepAliveSessionState {
  version: number;
  sessionId: string;
  deviceId: string;
  client: string;
  fingerprint: string;
  generation: number;
  tokenCount: number;
  history?: Array<Record<string, unknown>>;
}

export function normalizeBearerAPIKey(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length > 7 && trimmed.slice(0, 7).toLowerCase() === 'bearer ') {
    return trimmed.slice(7).trim();
  }
  return trimmed;
}

function bytesFromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function newAnyKeepAliveSessionID(client: string): string {
  const hex = am.crypto.randomBytes({ size: 16, encoding: 'hex' }).data;
  const raw = bytesFromHex(hex);
  if (client === CLIENT_CODEX) {
    const ms = Math.floor(runtimeNow().unixMs);
    raw[0] = Math.floor(ms / 2 ** 40) & 0xff;
    raw[1] = Math.floor(ms / 2 ** 32) & 0xff;
    raw[2] = Math.floor(ms / 2 ** 24) & 0xff;
    raw[3] = Math.floor(ms / 2 ** 16) & 0xff;
    raw[4] = Math.floor(ms / 2 ** 8) & 0xff;
    raw[5] = ms & 0xff;
    raw[6] = (raw[6] & 0x0f) | 0x70;
  } else {
    raw[6] = (raw[6] & 0x0f) | 0x40;
  }
  raw[8] = (raw[8] & 0x3f) | 0x80;
  const encoded = bytesToHex(raw);
  return `${encoded.slice(0, 8)}-${encoded.slice(8, 12)}-${encoded.slice(12, 16)}-${encoded.slice(16, 20)}-${encoded.slice(20, 32)}`;
}

export function newAnyKeepAliveDeviceID(): string {
  return am.crypto.randomBytes({ size: 32, encoding: 'hex' }).data;
}

export function anyKeepAliveSessionFingerprint(
  profile: AnyKeepAliveClientProfile,
  apiKey: string,
): string {
  const keyHash = am.crypto.hash({
    algorithm: 'sha256',
    data: normalizeBearerAPIKey(apiKey),
    outputEncoding: 'hex',
  }).digest;
  const payload = JSON.stringify({
    client: profile.client,
    model: profile.model,
    agent: profile.agent,
    endpoint: profile.endpoint,
    apiKeyHash: keyHash,
    claude1M: profile.claude1M,
  });
  return am.crypto.hash({
    algorithm: 'sha256',
    data: payload,
    outputEncoding: 'hex',
  }).digest;
}

export function decodeAnyKeepAliveSessionState(
  value: unknown,
): { state: AnyKeepAliveSessionState; found: boolean } {
  if (value === undefined || value === null) {
    return {
      state: {
        version: 0,
        sessionId: '',
        deviceId: '',
        client: '',
        fingerprint: '',
        generation: 0,
        tokenCount: 0,
      },
      found: false,
    };
  }
  const s = value as Partial<AnyKeepAliveSessionState>;
  if (typeof s !== 'object' || Array.isArray(s)) {
    throw new Error('解析单会话缓存失败: 非对象');
  }
  if (s.version !== ANY_KEEPALIVE_SESSION_STATE_VERSION) {
    throw new Error(`不支持的单会话缓存版本: ${s.version}`);
  }
  if (
    String(s.sessionId ?? '').trim() === '' ||
    String(s.deviceId ?? '').trim() === '' ||
    String(s.client ?? '').trim() === '' ||
    String(s.fingerprint ?? '').trim() === '' ||
    typeof s.generation !== 'number' ||
    s.generation < 1
  ) {
    throw new Error('单会话缓存数据不完整');
  }
  return {
    state: {
      version: s.version,
      sessionId: s.sessionId!,
      deviceId: s.deviceId!,
      client: s.client!,
      fingerprint: s.fingerprint!,
      generation: s.generation,
      tokenCount: Number(s.tokenCount ?? 0),
      history: Array.isArray(s.history) ? cloneMaps(s.history) : undefined,
    },
    found: true,
  };
}

function estimateAnyKeepAliveTokens(
  profile: AnyKeepAliveClientProfile,
  history: Array<Record<string, unknown>>,
): number {
  const reqBody = profile.adapter.requestBody(profile.model, {
    sessionId: '00000000-0000-4000-8000-000000000000',
    deviceId: '0'.repeat(64),
    message: '',
    history,
  });
  return new TextEncoder().encode(JSON.stringify(reqBody)).length + 256;
}

export class AnyKeepAliveConversation {
  readonly persistent: boolean;
  state: AnyKeepAliveSessionState;

  constructor(persistent: boolean, state: AnyKeepAliveSessionState) {
    this.persistent = persistent;
    this.state = state;
  }

  static prepare(
    profile: AnyKeepAliveClientProfile,
    apiKey: string,
    mode: string,
  ): AnyKeepAliveConversation {
    if (mode !== ANY_KEEPALIVE_SESSION_MODE_PERSISTENT) {
      return new AnyKeepAliveConversation(false, {
        version: ANY_KEEPALIVE_SESSION_STATE_VERSION,
        sessionId: newAnyKeepAliveSessionID(profile.client),
        deviceId: newAnyKeepAliveDeviceID(),
        client: profile.client,
        fingerprint: '',
        generation: 1,
        tokenCount: 0,
      });
    }
    const fingerprint = anyKeepAliveSessionFingerprint(profile, apiKey);
    const data = persistentDataGet();
    const { state, found } = decodeAnyKeepAliveSessionState(
      data[ANY_KEEPALIVE_PERSISTENT_DATA_KEY],
    );
    if (found && state.client === profile.client && state.fingerprint === fingerprint) {
      return new AnyKeepAliveConversation(true, state);
    }
    const fresh: AnyKeepAliveSessionState = {
      version: ANY_KEEPALIVE_SESSION_STATE_VERSION,
      sessionId: newAnyKeepAliveSessionID(profile.client),
      deviceId: newAnyKeepAliveDeviceID(),
      client: profile.client,
      fingerprint,
      generation: 1,
      tokenCount: 0,
    };
    persistentDataUpdate({ set: { [ANY_KEEPALIVE_PERSISTENT_DATA_KEY]: fresh } });
    return new AnyKeepAliveConversation(true, fresh);
  }

  turn(message: string): AnyKeepAliveTurnRequest {
    return {
      sessionId: this.state.sessionId,
      deviceId: this.state.deviceId,
      message,
      history: cloneMaps(this.state.history),
    };
  }

  commit(
    profile: AnyKeepAliveClientProfile,
    message: string,
    result: AnyKeepAliveResponseResult,
  ): { tokenCount: number; rotated: boolean } {
    if (!this.persistent) {
      return { tokenCount: 0, rotated: false };
    }
    if (!result.replayable) {
      throw new Error('单会话响应未完成严格协议校验');
    }
    const history = [
      ...cloneMaps(this.state.history),
      anyKeepAliveUserHistoryItem(profile.client, message),
    ];
    if (profile.client === CLIENT_CODEX) {
      history.push(...cloneMaps(result.assistantItems));
    } else if (profile.client === CLIENT_CLAUDE_CODE && result.assistantItems.length > 0) {
      history.push({
        role: 'assistant',
        content: cloneMaps(result.assistantItems),
      });
    }
    const tokenCount = result.usageKnown
      ? result.totalTokens
      : estimateAnyKeepAliveTokens(profile, history);

    this.state.history = history;
    this.state.tokenCount = tokenCount;
    const rotated = tokenCount >= ANY_KEEPALIVE_SESSION_TOKEN_LIMIT;
    if (rotated) {
      this.state.sessionId = newAnyKeepAliveSessionID(this.state.client);
      this.state.generation++;
      this.state.tokenCount = 0;
      this.state.history = undefined;
    }
    persistentDataUpdate({ set: { [ANY_KEEPALIVE_PERSISTENT_DATA_KEY]: this.state } });
    return { tokenCount, rotated };
  }
}
