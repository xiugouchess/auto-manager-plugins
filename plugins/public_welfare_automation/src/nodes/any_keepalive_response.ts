import { CLIENT_CLAUDE_CODE, CLIENT_CODEX } from '../keepalive_profile.ts';

export interface AnyKeepAliveResponseResult {
  status: string;
  assistantItems: Array<Record<string, unknown>>;
  totalTokens: number;
  usageKnown: boolean;
  replayable: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function cloneMaps(values: Array<Record<string, unknown>> | undefined): Array<Record<string, unknown>> {
  if (!values || values.length === 0) return [];
  return values.map((v) => cloneMap(v));
}

export function cloneMap(value: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function strictMapSlice(value: unknown): { items: Array<Record<string, unknown>>; ok: boolean } {
  if (!Array.isArray(value)) {
    return { items: [], ok: false };
  }
  const items: Array<Record<string, unknown>> = [];
  for (const item of value) {
    if (!isRecord(item)) {
      return { items: [], ok: false };
    }
    items.push(cloneMap(item));
  }
  return { items, ok: true };
}

function stringMapValue(object: Record<string, unknown>, key: string): string {
  const val = object[key];
  return typeof val === 'string' ? val.trim() : '';
}

function stringMapValueWithFallback(
  object: Record<string, unknown>,
  key: string,
  fallback: string,
): string {
  const v = stringMapValue(object, key);
  return v !== '' ? v : fallback;
}

function safeInt(value: unknown): { num: number; ok: boolean } {
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return { num: value, ok: true };
  }
  return { num: 0, ok: false };
}

export function validateCodexReplayItem(item: Record<string, unknown>): void {
  if ('status' in item) {
    const text = item.status;
    if (typeof text !== 'string' || text.trim().toLowerCase() !== 'completed') {
      throw new Error(
        `Codex 输出项尚未完成: ${stringMapValueWithFallback(item, 'status', 'unknown')}`,
      );
    }
  }
  const itemType = stringMapValue(item, 'type');
  if (itemType === 'reasoning') {
    if (typeof item.encrypted_content !== 'string' || item.encrypted_content.trim() === '') {
      throw new Error('Codex reasoning 输出缺少 encrypted_content');
    }
    return;
  }
  if (itemType === 'message') {
    if (stringMapValue(item, 'role').toLowerCase() !== 'assistant') {
      throw new Error('Codex message 输出的 role 不是 assistant');
    }
    const { items: content, ok } = strictMapSlice(item.content);
    if (!ok || content.length === 0) {
      throw new Error('Codex message 输出缺少 content');
    }
    for (const block of content) {
      const bt = stringMapValue(block, 'type');
      if (bt === 'output_text') {
        if (typeof block.text !== 'string') {
          throw new Error('Codex output_text 输出缺少 text');
        }
      } else if (bt === 'refusal') {
        if (typeof block.refusal !== 'string') {
          throw new Error('Codex refusal 输出缺少 refusal');
        }
      } else {
        throw new Error(
          `Codex message 包含不可重放的内容块: ${stringMapValueWithFallback(block, 'type', 'unknown')}`,
        );
      }
    }
    return;
  }
  throw new Error(
    `Codex 包含不可重放的输出项: ${stringMapValueWithFallback(item, 'type', 'unknown')}`,
  );
}

function codexReplayItem(item: Record<string, unknown>): Record<string, unknown> {
  const result = cloneMap(item);
  delete result.id;
  delete result.status;
  return result;
}

export function validateClaudeReplayBlock(block: Record<string, unknown>): void {
  const bt = stringMapValue(block, 'type');
  if (bt === 'text') {
    if (typeof block.text !== 'string') {
      throw new Error('Claude text 内容块缺少 text');
    }
    return;
  }
  if (bt === 'thinking') {
    if (typeof block.thinking !== 'string') {
      throw new Error('Claude thinking 内容块缺少 thinking');
    }
    if (typeof block.signature !== 'string' || block.signature.trim() === '') {
      throw new Error('Claude thinking 内容块缺少 signature');
    }
    return;
  }
  if (bt === 'redacted_thinking') {
    if (typeof block.data !== 'string' || block.data.trim() === '') {
      throw new Error('Claude redacted_thinking 内容块缺少 data');
    }
    return;
  }
  if (bt === 'tool_use' || bt === 'server_tool_use') {
    throw new Error(`Claude 返回了未配置工具的 ${bt} 内容块`);
  }
  throw new Error(
    `Claude 包含不可重放的内容块: ${stringMapValueWithFallback(block, 'type', 'unknown')}`,
  );
}

export class AnyKeepAliveResponseCapture {
  readonly client: string;
  assistantItems: Array<Record<string, unknown>> = [];
  codexItems = new Map<number, Record<string, unknown>>();
  codexOutputPresent = false;
  claudeBlocks = new Map<number, Record<string, unknown>>();
  claudeOpenBlocks = new Map<number, string>();
  codexTotalTokens = 0;
  codexUsageKnown = false;
  claudeInputTokens = 0;
  claudeCacheRead = 0;
  claudeCacheCreate = 0;
  claudeOutputTokens = 0;
  claudeInputSeen = false;
  claudeCacheReadSeen = false;
  claudeCacheCreateSeen = false;
  claudeOutputSeen = false;
  claudeStarted = false;
  claudeStopped = false;
  claudeMessageDeltaSeen = false;
  claudeStopReasonSeen = false;
  claudeNextBlockIndex = 0;
  captureErr: Error | null = null;

  constructor(client: string) {
    this.client = client;
  }

  private fail(msg: string): void {
    if (this.captureErr === null) {
      this.captureErr = new Error(msg);
    }
  }

  observe(eventType: string, payload: Record<string, unknown>): void {
    if (this.client === CLIENT_CODEX) {
      this.observeCodex(eventType, payload);
    } else if (this.client === CLIENT_CLAUDE_CODE) {
      this.observeClaude(eventType, payload);
    }
  }

  observeFull(payload: Record<string, unknown>): void {
    if (this.client === CLIENT_CODEX) {
      this.observeCodex('', payload);
      return;
    }
    if (this.client === CLIENT_CLAUDE_CODE) {
      const message = isRecord(payload.message) ? payload.message : payload;
      const { items: content, ok } = strictMapSlice(message.content);
      if (!ok) {
        this.fail('Claude 完整响应的 content 不是对象数组');
        return;
      }
      for (const block of content) {
        try {
          validateClaudeReplayBlock(block);
        } catch (err) {
          this.fail(err instanceof Error ? err.message : String(err));
          return;
        }
      }
      this.assistantItems = content;
      this.observeClaudeUsage(message.usage);
    }
  }

  validateStreamTerminal(eventType: string, payload: Record<string, unknown>): void {
    if (this.client === CLIENT_CODEX) {
      if (eventType.trim().toLowerCase() !== 'response.completed') {
        throw new Error(`Codex 完成事件类型无效: ${eventType}`);
      }
      if (!isRecord(payload.response)) {
        throw new Error('Codex 完成事件缺少 response');
      }
      const response = payload.response;
      if (stringMapValue(response, 'status').toLowerCase() !== 'completed') {
        throw new Error(
          `Codex 响应未完成: ${stringMapValueWithFallback(response, 'status', 'unknown')}`,
        );
      }
      const { items: output, ok } = strictMapSlice(response.output);
      if (!ok) {
        throw new Error('Codex 完成事件的 output 不是对象数组');
      }
      if (this.captureErr) throw this.captureErr;
      if (output.length === 0) {
        for (let idx = 0; idx < this.codexItems.size; idx++) {
          if (!this.codexItems.has(idx)) {
            throw new Error(`Codex output_item.done 索引不连续，缺少 ${idx}`);
          }
        }
      }
      return;
    }
    if (this.client === CLIENT_CLAUDE_CODE) {
      if (eventType.trim().toLowerCase() !== 'message_stop') {
        throw new Error(`Claude 完成事件类型无效: ${eventType}`);
      }
      if (!this.claudeStarted) throw new Error('Claude 响应缺少 message_start');
      if (this.captureErr) throw this.captureErr;
      if (!this.claudeStopped) throw new Error('Claude 响应未进入 message_stop');
      if (this.claudeOpenBlocks.size !== 0) throw new Error('Claude 响应仍有未结束的内容块');
      if (!this.claudeStopReasonSeen) throw new Error('Claude 响应缺少 stop_reason');
      return;
    }
    throw new Error(`不支持的响应客户端: ${this.client}`);
  }

  validateFull(payload: Record<string, unknown>): void {
    if (this.client === CLIENT_CODEX) {
      const response = isRecord(payload.response) ? payload.response : payload;
      if (stringMapValue(response, 'status').toLowerCase() !== 'completed') {
        throw new Error(
          `Codex 响应未完成: ${stringMapValueWithFallback(response, 'status', 'unknown')}`,
        );
      }
      const { ok } = strictMapSlice(response.output);
      if (!ok) throw new Error('Codex 完整响应的 output 不是对象数组');
      if (this.captureErr) throw this.captureErr;
      return;
    }
    if (this.client === CLIENT_CLAUDE_CODE) {
      const message = isRecord(payload.message) ? payload.message : payload;
      if (
        stringMapValue(message, 'type').toLowerCase() !== 'message' ||
        stringMapValue(message, 'role').toLowerCase() !== 'assistant'
      ) {
        throw new Error('Claude 完整响应不是 assistant message');
      }
      if (stringMapValue(message, 'stop_reason') === '') {
        throw new Error('Claude 完整响应缺少 stop_reason');
      }
      if (this.captureErr) throw this.captureErr;
      return;
    }
    throw new Error(`不支持的响应客户端: ${this.client}`);
  }

  result(status: string): AnyKeepAliveResponseResult {
    const out: AnyKeepAliveResponseResult = {
      status,
      assistantItems: [],
      totalTokens: 0,
      usageKnown: false,
      replayable: false,
    };
    if (this.client === CLIENT_CODEX) {
      if (this.codexOutputPresent) {
        out.assistantItems = cloneMaps(this.assistantItems);
      } else {
        const indexes = Array.from(this.codexItems.keys()).sort((a, b) => a - b);
        for (const idx of indexes) {
          out.assistantItems.push(cloneMap(this.codexItems.get(idx)!));
        }
      }
      out.totalTokens = this.codexTotalTokens;
      out.usageKnown = this.codexUsageKnown;
      return out;
    }
    if (this.client === CLIENT_CLAUDE_CODE) {
      if (this.assistantItems.length > 0) {
        out.assistantItems = cloneMaps(this.assistantItems);
      } else {
        const indexes = Array.from(this.claudeBlocks.keys()).sort((a, b) => a - b);
        for (const idx of indexes) {
          out.assistantItems.push(cloneMap(this.claudeBlocks.get(idx)!));
        }
      }
      out.usageKnown =
        this.claudeInputSeen &&
        this.claudeCacheReadSeen &&
        this.claudeCacheCreateSeen &&
        this.claudeOutputSeen;
      if (out.usageKnown) {
        const sum =
          this.claudeInputTokens +
          this.claudeCacheRead +
          this.claudeCacheCreate +
          this.claudeOutputTokens;
        if (Number.isSafeInteger(sum)) {
          out.totalTokens = sum;
        } else {
          out.usageKnown = false;
        }
      }
    }
    return out;
  }

  private observeCodex(eventType: string, payload: Record<string, unknown>): void {
    if (eventType.trim().toLowerCase() === 'response.output_item.done') {
      const { num: idx, ok: idxOK } = safeInt(payload.output_index);
      const item = isRecord(payload.item) ? payload.item : null;
      if (!idxOK || idx < 0 || !item) {
        this.fail('Codex output_item.done 数据不完整');
      } else if (this.codexItems.has(idx)) {
        this.fail(`Codex output_index ${idx} 重复结束`);
      } else {
        try {
          validateCodexReplayItem(item);
          this.codexItems.set(idx, codexReplayItem(item));
        } catch (err) {
          this.fail(err instanceof Error ? err.message : String(err));
        }
      }
    }
    const response = isRecord(payload.response) ? payload.response : payload;
    const finalResponse =
      eventType.trim() === '' || eventType.trim().toLowerCase() === 'response.completed';
    if ('output' in response && finalResponse) {
      const { items: output, ok: validArray } = strictMapSlice(response.output);
      if (!validArray) {
        this.fail('Codex output 不是对象数组');
      } else if (output.length > 0) {
        this.codexOutputPresent = true;
        const replay: Array<Record<string, unknown>> = [];
        for (const item of output) {
          try {
            validateCodexReplayItem(item);
            replay.push(codexReplayItem(item));
          } catch (err) {
            this.fail(err instanceof Error ? err.message : String(err));
            break;
          }
        }
        if (this.captureErr === null) {
          this.assistantItems = replay;
        }
      }
    }
    if (!finalResponse) return;
    const usageValue = response.usage ?? payload.usage;
    if (isRecord(usageValue)) {
      const total = safeInt(usageValue.total_tokens);
      if (total.ok && total.num >= 0) {
        this.codexTotalTokens = total.num;
        this.codexUsageKnown = true;
      } else {
        const input = safeInt(usageValue.input_tokens);
        const output = safeInt(usageValue.output_tokens);
        if (
          input.ok &&
          output.ok &&
          input.num >= 0 &&
          output.num >= 0 &&
          Number.isSafeInteger(input.num + output.num)
        ) {
          this.codexTotalTokens = input.num + output.num;
          this.codexUsageKnown = true;
        }
      }
    }
  }

  private observeClaude(eventType: string, payload: Record<string, unknown>): void {
    switch (eventType.trim().toLowerCase()) {
      case 'message_start': {
        if (this.claudeStarted || this.claudeStopped) {
          this.fail('Claude message_start 重复');
          return;
        }
        const message = isRecord(payload.message) ? payload.message : null;
        if (
          !message ||
          stringMapValue(message, 'type').toLowerCase() !== 'message' ||
          stringMapValue(message, 'role').toLowerCase() !== 'assistant'
        ) {
          this.fail('Claude message_start 缺少 assistant message');
          return;
        }
        const { items: content, ok } = strictMapSlice(message.content);
        if (!ok || content.length !== 0) {
          this.fail('Claude message_start 的 content 必须为空数组');
          return;
        }
        this.claudeStarted = true;
        this.observeClaudeUsage(message.usage);
        break;
      }
      case 'content_block_start': {
        if (!this.claudeStarted || this.claudeStopped || this.claudeMessageDeltaSeen) {
          this.fail('Claude 内容块在有效消息生成阶段之外开始');
          return;
        }
        if (this.claudeOpenBlocks.size !== 0) {
          this.fail('Claude 上一个内容块尚未结束');
          return;
        }
        const { num: idx, ok: idxOK } = safeInt(payload.index);
        const block = isRecord(payload.content_block) ? cloneMap(payload.content_block) : null;
        if (!idxOK || idx < 0 || !block) {
          this.fail('Claude content_block_start 数据不完整');
          return;
        }
        if (idx !== this.claudeNextBlockIndex) {
          this.fail(`Claude 内容块索引不连续，期望 ${this.claudeNextBlockIndex}，实际 ${idx}`);
          return;
        }
        if (this.claudeBlocks.has(idx)) {
          this.fail(`Claude 内容块索引 ${idx} 重复`);
          return;
        }
        const blockType = stringMapValue(block, 'type');
        if (blockType === 'text') {
          if (!('text' in block)) block.text = '';
          else if (typeof block.text !== 'string') {
            this.fail('Claude text 内容块的 text 无效');
            return;
          }
        } else if (blockType === 'thinking') {
          if (!('thinking' in block)) block.thinking = '';
          else if (typeof block.thinking !== 'string') {
            this.fail('Claude thinking 内容块的 thinking 无效');
            return;
          }
          if (!('signature' in block)) block.signature = '';
          else if (typeof block.signature !== 'string') {
            this.fail('Claude thinking 内容块的 signature 无效');
            return;
          }
        } else if (blockType === 'redacted_thinking') {
          if (typeof block.data !== 'string' || block.data.trim() === '') {
            this.fail('Claude redacted_thinking 内容块缺少 data');
            return;
          }
        } else if (blockType === 'tool_use' || blockType === 'server_tool_use') {
          this.fail(`Claude 返回了未配置工具的 ${blockType} 内容块`);
          return;
        } else {
          this.fail(
            `Claude 包含不可重放的内容块: ${stringMapValueWithFallback(block, 'type', 'unknown')}`,
          );
          return;
        }
        this.claudeBlocks.set(idx, block);
        this.claudeOpenBlocks.set(idx, blockType);
        this.claudeNextBlockIndex++;
        break;
      }
      case 'content_block_delta': {
        if (!this.claudeStarted || this.claudeStopped || this.claudeMessageDeltaSeen) {
          this.fail('Claude 内容块增量出现在有效消息范围之外');
          return;
        }
        const { num: idx, ok: idxOK } = safeInt(payload.index);
        const delta = isRecord(payload.delta) ? payload.delta : null;
        if (!idxOK || idx < 0 || !delta) {
          this.fail('Claude content_block_delta 数据不完整');
          return;
        }
        this.applyClaudeDelta(idx, delta);
        break;
      }
      case 'content_block_stop': {
        if (this.claudeMessageDeltaSeen) {
          this.fail('Claude 内容块在 message_delta 之后结束');
          return;
        }
        const { num: idx, ok: idxOK } = safeInt(payload.index);
        if (!idxOK || idx < 0) {
          this.fail('Claude content_block_stop 缺少 index');
          return;
        }
        this.finishClaudeBlock(idx);
        break;
      }
      case 'message_delta': {
        if (!this.claudeStarted || this.claudeStopped || this.claudeOpenBlocks.size !== 0) {
          this.fail('Claude message_delta 出现在内容块结束之前或消息结束之后');
          return;
        }
        if (this.claudeStopReasonSeen) {
          this.fail('Claude 终止 message_delta 重复');
          return;
        }
        const delta = isRecord(payload.delta) ? payload.delta : null;
        if (!delta) {
          this.fail('Claude message_delta 缺少 delta');
          return;
        }
        this.claudeMessageDeltaSeen = true;
        if ('stop_reason' in delta) {
          if (typeof delta.stop_reason !== 'string' || delta.stop_reason.trim() === '') {
            this.fail('Claude message_delta 的 stop_reason 无效');
            return;
          }
          this.claudeStopReasonSeen = true;
        }
        this.observeClaudeUsage(payload.usage);
        break;
      }
      case 'message_stop': {
        if (!this.claudeStarted || this.claudeStopped) {
          this.fail('Claude message_stop 出现在无效位置');
          return;
        }
        if (this.claudeOpenBlocks.size !== 0) {
          this.fail('Claude message_stop 前仍有未结束的内容块');
          return;
        }
        if (!this.claudeStopReasonSeen) {
          this.fail('Claude message_stop 前缺少 stop_reason');
          return;
        }
        this.claudeStopped = true;
        break;
      }
    }
  }

  private applyClaudeDelta(idx: number, delta: Record<string, unknown>): void {
    const blockType = this.claudeOpenBlocks.get(idx);
    if (!blockType) {
      this.fail(`Claude 内容块索引 ${idx} 尚未开始或已经结束`);
      return;
    }
    const block = this.claudeBlocks.get(idx)!;
    const dt = stringMapValue(delta, 'type');
    if (dt === 'text_delta') {
      if (blockType !== 'text') {
        this.fail(`Claude text_delta 与 ${blockType} 内容块不匹配`);
        return;
      }
      if (typeof delta.text !== 'string') {
        this.fail('Claude text_delta 缺少 text');
        return;
      }
      block.type = 'text';
      block.text = String(block.text ?? '') + delta.text;
    } else if (dt === 'thinking_delta') {
      if (blockType !== 'thinking') {
        this.fail(`Claude thinking_delta 与 ${blockType} 内容块不匹配`);
        return;
      }
      if (typeof delta.thinking !== 'string') {
        this.fail('Claude thinking_delta 缺少 thinking');
        return;
      }
      block.type = 'thinking';
      block.thinking = String(block.thinking ?? '') + delta.thinking;
    } else if (dt === 'signature_delta') {
      if (blockType !== 'thinking') {
        this.fail(`Claude signature_delta 与 ${blockType} 内容块不匹配`);
        return;
      }
      if (typeof delta.signature !== 'string') {
        this.fail('Claude signature_delta 缺少 signature');
        return;
      }
      block.signature = String(block.signature ?? '') + delta.signature;
    } else if (dt === 'citations_delta') {
      if (blockType !== 'text') {
        this.fail(`Claude citations_delta 与 ${blockType} 内容块不匹配`);
        return;
      }
      if (!isRecord(delta.citation)) {
        this.fail('Claude citations_delta 缺少 citation');
        return;
      }
      const citations = Array.isArray(block.citations) ? block.citations : [];
      citations.push(cloneMap(delta.citation));
      block.citations = citations;
    } else if (dt === 'input_json_delta') {
      this.fail('Claude 返回了未配置工具的 input_json_delta');
    } else {
      this.fail(
        `Claude 包含未知的内容块增量: ${stringMapValueWithFallback(delta, 'type', 'unknown')}`,
      );
    }
  }

  private finishClaudeBlock(idx: number): void {
    if (!this.claudeOpenBlocks.has(idx)) {
      this.fail(`Claude 内容块索引 ${idx} 尚未开始或已经结束`);
      return;
    }
    const block = this.claudeBlocks.get(idx)!;
    try {
      validateClaudeReplayBlock(block);
    } catch (err) {
      this.fail(err instanceof Error ? err.message : String(err));
      return;
    }
    this.claudeOpenBlocks.delete(idx);
  }

  private observeClaudeUsage(value: unknown): void {
    if (!isRecord(value)) return;
    const fields: Array<[string, 'input' | 'cacheRead' | 'cacheCreate' | 'output']> = [
      ['input_tokens', 'input'],
      ['cache_read_input_tokens', 'cacheRead'],
      ['cache_creation_input_tokens', 'cacheCreate'],
      ['output_tokens', 'output'],
    ];
    for (const [key, which] of fields) {
      const { num, ok } = safeInt(value[key]);
      if (ok && num >= 0) {
        if (which === 'input') {
          this.claudeInputTokens = num;
          this.claudeInputSeen = true;
        } else if (which === 'cacheRead') {
          this.claudeCacheRead = num;
          this.claudeCacheReadSeen = true;
        } else if (which === 'cacheCreate') {
          this.claudeCacheCreate = num;
          this.claudeCacheCreateSeen = true;
        } else {
          this.claudeOutputTokens = num;
          this.claudeOutputSeen = true;
        }
      }
    }
  }
}

export function anyKeepAliveJSONResponseStatus(rawText: string): string {
  try {
    const payload = JSON.parse(rawText) as Record<string, unknown>;
    if (!isRecord(payload)) return '';
    if (isRecord(payload.response)) {
      const s = stringMapValue(payload.response, 'status');
      if (s) return s;
    }
    const s = stringMapValue(payload, 'status');
    return s || stringMapValue(payload, 'type');
  } catch {
    return '';
  }
}

export function anyKeepAliveErrorMessage(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (isRecord(value)) {
    const msg = stringMapValue(value, 'message');
    const code = stringMapValue(value, 'code');
    if (msg && code) return `${msg} (${code})`;
    return msg || code || '';
  }
  return '';
}

function payloadFailed(payload: Record<string, unknown>): boolean {
  const rt = stringMapValue(payload, 'type').toLowerCase();
  const st = stringMapValue(payload, 'status').toLowerCase();
  return rt === 'error' || rt === 'response.failed' || st === 'failed';
}

export function anyKeepAlivePayloadFailureMessage(payload: Record<string, unknown>): string {
  const response = isRecord(payload.response) ? payload.response : null;
  const err1 = anyKeepAliveErrorMessage(payload.error);
  if (err1) return err1;
  if (response) {
    const err2 = anyKeepAliveErrorMessage(response.error);
    if (err2) return err2;
  }
  if (payloadFailed(payload)) {
    const m = stringMapValue(payload, 'message');
    return m || stringMapValueWithFallback(payload, 'type', 'failed');
  }
  if (response && payloadFailed(response)) {
    const m = stringMapValue(response, 'message');
    return m || stringMapValueWithFallback(response, 'type', 'failed');
  }
  return '';
}
