import { ModuleActionError } from './types';

export type ThemeTokens = Record<string, string | number | undefined>;

export type PluginContext = {
  role: string;
  ownerScope?: string;
  username?: string;
  resinAvailable?: boolean;
  defaultOutboundProxy?: { regionLabel?: string; regionCode?: string; available?: boolean; applyToAdminWhenProxyOff?: boolean };
  pageId: string;
  pluginId: string;
  moduleId: string;
  themeTokens?: ThemeTokens;
};

export type BridgeEventName = 'contextChanged' | 'pageChanged';
type Listener = (event: BridgeEventName, data: unknown) => void;

type RequestPayload = {
  bridge: 'am-plugin';
  id: string;
  method: string;
  params: Record<string, unknown>;
};

export type ParsedHostBridgeMessage =
  | { kind: 'event'; event: BridgeEventName; data: unknown }
  | {
      kind: 'response';
      id: string;
      ok: boolean;
      data: unknown;
      error: string;
      status: number;
      code: string;
      details?: unknown;
    };

type BridgeMessageEventLike = {
  source?: unknown;
  data?: unknown;
};

type HostParentLike = {
  postMessage: (message: unknown, targetOrigin: string) => void;
};

type HostWindowLike = {
  parent?: HostParentLike | HostWindowLike;
  postMessage?: (message: unknown, targetOrigin: string) => void;
  addEventListener: (type: 'message', listener: (event: BridgeMessageEventLike) => void) => void;
  setTimeout: (callback: () => void, ms: number) => unknown;
  clearTimeout: (timerId: unknown) => void;
};

type CryptoLike = {
  randomUUID?: () => string;
};

type GlobalScopeLike = {
  window?: HostWindowLike;
  crypto?: CryptoLike;
};

const HOST_TIMEOUT_MS = 15_000;
const ACTION_DEFAULT_TIMEOUT_MS = 60_000;
const PROTOCOL_ACTION_TIMEOUT_MS = 90_000;
const INTAKE_LONG_ACTION_TIMEOUT_MS = 240_000;

const TIMEOUT_ERROR_MESSAGE = '宿主响应超时，操作结果未知，请刷新确认';

const EVENT_ALLOWLIST = new Set<string>(['contextChanged', 'pageChanged']);

const INTAKE_LONG_ACTIONS = new Set<string>([
  'account-intake/sites/save',
  'account-intake/sites/check',
  'account-intake/run',
]);

const PROTOCOL_LONG_ACTIONS = new Set<string>([
  'teams/delete-users',
  'teams/create-users',
  'family-groups/refresh',
  'family-groups/protocol-create',
  'family-groups/protocol-invite',
  'family-groups/protocol-remove',
  'family-groups/confirm-invite',
  'family-groups/check-antigravity',
  'family-groups/dissolve',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function resolveBridgeTimeoutMs(method: string, action?: string): number {
  if (method.startsWith('host.')) {
    return HOST_TIMEOUT_MS;
  }
  if (method === 'plugin.action') {
    const normalizedAction = typeof action === 'string' ? action.trim() : '';
    if (INTAKE_LONG_ACTIONS.has(normalizedAction)) {
      return INTAKE_LONG_ACTION_TIMEOUT_MS;
    }
    if (PROTOCOL_LONG_ACTIONS.has(normalizedAction)) {
      return PROTOCOL_ACTION_TIMEOUT_MS;
    }
    return ACTION_DEFAULT_TIMEOUT_MS;
  }
  return HOST_TIMEOUT_MS;
}

export function parseHostBridgeMessage(
  event: BridgeMessageEventLike | null | undefined,
  expectedSource: unknown,
): ParsedHostBridgeMessage | null {
  if (!event || typeof event !== 'object') {
    return null;
  }
  if (expectedSource === null || expectedSource === undefined || event.source !== expectedSource) {
    return null;
  }
  const message = event.data;
  if (!isPlainObject(message)) {
    return null;
  }
  if (message.bridge !== 'am-plugin') {
    return null;
  }
  if ('event' in message && message.event !== undefined) {
    if (typeof message.event !== 'string' || !EVENT_ALLOWLIST.has(message.event)) {
      return null;
    }
    return {
      kind: 'event',
      event: message.event as BridgeEventName,
      data: message.data,
    };
  }
  if (typeof message.id !== 'string' || !message.id) {
    return null;
  }
  if (typeof message.ok !== 'boolean') {
    return null;
  }
  const error = typeof message.error === 'string' ? message.error : '';
  const status = typeof message.status === 'number' && Number.isFinite(message.status) ? message.status : 0;
  const code = typeof message.code === 'string' ? message.code : '';
  return {
    kind: 'response',
    id: message.id,
    ok: message.ok,
    data: message.data,
    error,
    status,
    code,
    details: message.details,
  };
}

function getGlobalScope(): GlobalScopeLike {
  return globalThis as unknown as GlobalScopeLike;
}

function getHostWindow(): HostWindowLike | null {
  const win = getGlobalScope().window;
  if (!win || typeof win !== 'object') {
    return null;
  }
  return win;
}

function createRequestId(): string {
  const cryptoApi = getGlobalScope().crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

const pending = new Map<
  string,
  { resolve: (data: unknown) => void; reject: (error: Error) => void; timer: unknown }
>();
const listeners = new Set<Listener>();

const hostWindow = getHostWindow();
if (hostWindow && hostWindow.parent && hostWindow.parent !== hostWindow) {
  const expectedParent = hostWindow.parent;
  hostWindow.addEventListener('message', (event: BridgeMessageEventLike) => {
    const parsed = parseHostBridgeMessage(event, expectedParent);
    if (!parsed) {
      return;
    }
    if (parsed.kind === 'event') {
      for (const listener of listeners) {
        listener(parsed.event, parsed.data);
      }
      return;
    }
    const pendingReq = pending.get(parsed.id);
    if (!pendingReq) {
      return;
    }
    pending.delete(parsed.id);
    hostWindow.clearTimeout(pendingReq.timer);
    if (parsed.ok) {
      pendingReq.resolve(parsed.data);
    } else {
      pendingReq.reject(
        new ModuleActionError(
          parsed.error || 'Plugin bridge request failed',
          parsed.status,
          parsed.code,
          parsed.details,
        ),
      );
    }
  });
}

function request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const win = getHostWindow();
  if (!win || !win.parent || win.parent === win) {
    return Promise.reject(new ModuleActionError('未检测到宿主工作台窗口，请重新打开页面'));
  }
  const id = createRequestId();
  const action = typeof params.action === 'string' ? params.action : undefined;
  const timeoutMs = resolveBridgeTimeoutMs(method, action);
  return new Promise<T>((resolve, reject) => {
    const timer = win.setTimeout(() => {
      pending.delete(id);
      reject(new ModuleActionError(TIMEOUT_ERROR_MESSAGE));
    }, timeoutMs);
    pending.set(id, { resolve: resolve as (data: unknown) => void, reject, timer });
    const message: RequestPayload = { bridge: 'am-plugin', id, method, params };
    (win.parent as HostParentLike).postMessage(message, '*');
  });
}

export const bridge = {
  pluginAction<T>(action: string, payload: unknown = {}): Promise<T> {
    return request<T>('plugin.action', { action, payload });
  },
  getContext(): Promise<PluginContext> {
    return request<PluginContext>('host.getContext');
  },
  notify(type: 'success' | 'info' | 'warning' | 'error', message: string): Promise<void> {
    return request<void>('host.notify', { type, message });
  },
  openTaskLog(taskId: string, workerIndex = 0): Promise<void> {
    return request<void>('host.openTaskLog', { taskId, workerIndex });
  },
  refreshAccountPool(): Promise<void> {
    return request<void>('host.refreshAccountPool');
  },
  onEvent(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
