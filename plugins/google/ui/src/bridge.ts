export type ThemeTokens = Record<string, string | number | undefined>;

export type PluginContext = {
  role: string;
  ownerScope?: string;
  username?: string;
  resinAvailable?: boolean;
  defaultOutboundProxy?: { regionLabel?: string; regionCode?: string; available?: boolean };
  pageId: string;
  pluginId: string;
  moduleId: string;
  themeTokens?: ThemeTokens;
};

type EventName = 'contextChanged' | 'pageChanged';
type Listener = (event: EventName, data: unknown) => void;

type Request = {
  bridge: 'am-plugin';
  id: string;
  method: string;
  params: Record<string, unknown>;
};

const pending = new Map<string, { resolve: (data: unknown) => void; reject: (error: Error) => void; timer: number }>();
const listeners = new Set<Listener>();

window.addEventListener('message', (event: MessageEvent) => {
  const message = event.data;
  if (!message || message.bridge !== 'am-plugin') return;
  if (message.event) {
    for (const listener of listeners) listener(message.event, message.data);
    return;
  }
  const request = pending.get(message.id);
  if (!request) return;
  pending.delete(message.id);
  window.clearTimeout(request.timer);
  if (message.ok) request.resolve(message.data);
  else request.reject(new Error(message.error || 'Plugin bridge request failed'));
});

function request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const id = crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      reject(new Error('Plugin bridge request timed out'));
    }, 15000);
    pending.set(id, { resolve: resolve as (data: unknown) => void, reject, timer });
    const message: Request = { bridge: 'am-plugin', id, method, params };
    window.parent.postMessage(message, '*');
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
    return () => listeners.delete(listener);
  },
};
