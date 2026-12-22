import { bridge } from './src/bridge';

export const notify = {
  success: (message: string) => void bridge.notify('success', message),
  info: (message: string) => void bridge.notify('info', message),
  warning: (message: string) => void bridge.notify('warning', message),
  error: (message: string) => void bridge.notify('error', message),
};
