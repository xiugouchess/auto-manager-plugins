/// <reference path="../amplugin.d.ts" />

import type { NodeOutcome, PluginDefinition } from '../amplugin.d.ts';

export type {
  JsonValue,
  NodeOutcome,
  NodeOutcomeSpec,
  FlowNodeRefMissingPolicy,
  TaskFlowNodeRef,
  TaskNodeRegistration,
  RuntimeRequirements,
  AccountFieldDefinition,
  TaskTypeDefinition,
  FlowTransition,
  FlowExecutionRange,
  WorkflowExecutionKind,
  WorkflowDefinition,
  ModuleDefinition,
  WorkbenchHostSlot,
  WorkbenchPageDescriptor,
  WorkbenchDescriptor,
  Manifest,
  TickResult,
  PluginDefinition,
  DescribeResponse,
  NodeRequest,
  ActionRequest,
  HttpCapability,
  ProtocolCapability,
  ProxyCapability,
  BrowserCapability,
  ControlNodesCapability,
  AccountPoolCapability,
  MailCapability,
  SmsCapability,
  TotpCapability,
  CaptchaVlmCapability,
  WebSessionCapability,
  PlatformApiCapability,
  DocumentsCapability,
  PersistentDataCapability,
  RuntimeCapability,
  TasksCapability,
  StateCapability,
  EmulatorCapability,
  NexbrowserCapability,
  WhatsappCapability,
  CryptoCapability,
  CompressCapability,
  BlobCapability,
  HtmlCapability,
  DomainCapability,
  SandboxCapability,
  AMCapabilities,
} from '../amplugin.d.ts';

/**
 * Error with an attached AutoManager host or plugin error code.
 */
export class AmError extends Error {
  readonly code: string;
  readonly cause?: unknown;

  constructor(code: string, message: string, cause?: unknown) {
    super(message);
    this.name = 'AmError';
    this.code = code;
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}

/**
 * Extract the error code from an unknown thrown value, if present.
 */
export function getErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') {
    return undefined;
  }
  const maybeCode = (err as { code?: unknown }).code;
  return typeof maybeCode === 'string' && maybeCode.length > 0 ? maybeCode : undefined;
}

/**
 * Check whether an unknown error carries the specified AutoManager error code.
 */
export function isErrorCode(err: unknown, code: string): boolean {
  return getErrorCode(err) === code;
}

/**
 * Register the plugin definition with the host runtime (`am.register` / `globalThis.plugin`).
 */
export function registerPlugin(definition: PluginDefinition): PluginDefinition {
  const hostAm = (globalThis as { am?: { register?: (def: PluginDefinition) => void } }).am;
  if (hostAm && typeof hostAm.register === 'function') {
    hostAm.register(definition);
  } else {
    (globalThis as { plugin?: PluginDefinition }).plugin = definition;
  }
  return definition;
}

export interface OutcomeOptions {
  signal?: string;
  resultCode?: string;
  resultMessage?: string;
}

/**
 * Construct a `complete` NodeOutcome.
 */
export function outcomeComplete(data?: Record<string, unknown>, options?: OutcomeOptions): NodeOutcome {
  const outcome: NodeOutcome = { status: 'complete' };
  if (options?.signal !== undefined && options.signal !== '') {
    outcome.signal = options.signal;
  }
  if (options?.resultCode !== undefined && options.resultCode !== '') {
    outcome.resultCode = options.resultCode;
  }
  if (options?.resultMessage !== undefined && options.resultMessage !== '') {
    outcome.resultMessage = options.resultMessage;
  }
  if (data !== undefined) {
    outcome.data = data;
  }
  return outcome;
}

/**
 * Construct a NodeOutcome that emits an explicit workflow transition signal.
 */
export function outcomeSignal(
  signal: string,
  data?: Record<string, unknown>,
  options?: { resultCode?: string; resultMessage?: string; status?: string },
): NodeOutcome {
  const outcome: NodeOutcome = {
    status: options?.status ?? 'complete',
    signal,
  };
  if (options?.resultCode !== undefined && options.resultCode !== '') {
    outcome.resultCode = options.resultCode;
  }
  if (options?.resultMessage !== undefined && options.resultMessage !== '') {
    outcome.resultMessage = options.resultMessage;
  }
  if (data !== undefined) {
    outcome.data = data;
  }
  return outcome;
}

/**
 * Construct a `failed` NodeOutcome.
 */
export function outcomeFailed(
  resultMessage: string,
  options?: { resultCode?: string; signal?: string; data?: Record<string, unknown> },
): NodeOutcome {
  const outcome: NodeOutcome = {
    status: 'failed',
    signal: options?.signal ?? 'failed',
    resultCode: options?.resultCode ?? 'failure',
    resultMessage,
  };
  if (options?.data !== undefined) {
    outcome.data = options.data;
  }
  return outcome;
}

/**
 * Construct a `skipped` NodeOutcome.
 */
export function outcomeSkipped(
  options?: OutcomeOptions & { data?: Record<string, unknown> },
): NodeOutcome {
  const outcome: NodeOutcome = { status: 'skipped' };
  if (options?.signal !== undefined && options.signal !== '') {
    outcome.signal = options.signal;
  }
  if (options?.resultCode !== undefined && options.resultCode !== '') {
    outcome.resultCode = options.resultCode;
  }
  if (options?.resultMessage !== undefined && options.resultMessage !== '') {
    outcome.resultMessage = options.resultMessage;
  }
  if (options?.data !== undefined) {
    outcome.data = options.data;
  }
  return outcome;
}
