import { useHostContext } from './src/context';

export function useCurrentUser() {
  const context = useHostContext();
  return {
    role: context.role,
    resinAvailable: context.resinAvailable,
    defaultOutboundProxy: context.defaultOutboundProxy,
  };
}
