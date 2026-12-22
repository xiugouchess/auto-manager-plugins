import { bridge } from './src/bridge';

export class ModuleActionError extends Error {
  status = 0;
  code = '';
  details?: unknown;
}

export function googleAction<T>(action: string, payload: unknown = {}): Promise<T> {
  return bridge.pluginAction<T>(action, payload);
}

export function formatTime(timestamp?: number | string): string {
  if (!timestamp) return '—';
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN', { hour12: false });
}
