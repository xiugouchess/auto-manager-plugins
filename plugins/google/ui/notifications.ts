import { bridge } from './src/bridge';

export const notify = {
  success: (message: string) => void bridge.notify('success', message).catch(() => undefined),
  info: (message: string) => void bridge.notify('info', message).catch(() => undefined),
  warning: (message: string) => void bridge.notify('warning', message).catch(() => undefined),
  error: (message: string) => void bridge.notify('error', message).catch(() => undefined),
};
