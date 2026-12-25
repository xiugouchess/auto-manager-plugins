import { runtimeStateGet, runtimeStateSet } from '@am/compat';

export const RUNTIME_STATE_PROXY_BINDING = 'workbuddy.runtime.proxy_binding';

export interface WorkBuddyProxyBinding {
  enabled?: boolean;
  [key: string]: unknown;
}

export function saveRuntimeProxyBinding(binding: WorkBuddyProxyBinding): void {
  runtimeStateSet(RUNTIME_STATE_PROXY_BINDING, JSON.stringify(binding));
}

export function loadRuntimeProxyBinding(): WorkBuddyProxyBinding | undefined {
  const res = runtimeStateGet(RUNTIME_STATE_PROXY_BINDING);
  if (!res.exists || !res.value || res.value.trim() === '') {
    return undefined;
  }
  try {
    const parsed = JSON.parse(res.value) as WorkBuddyProxyBinding;
    return parsed && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function clearRuntimeProxyBinding(): void {
  runtimeStateSet(RUNTIME_STATE_PROXY_BINDING, '');
}
