import { createContext, useContext } from 'react';
import type { PluginContext } from './bridge';

export const HostContext = createContext<PluginContext>({ role: '', pageId: '', pluginId: '', moduleId: '' });

export function useHostContext(): PluginContext {
  return useContext(HostContext);
}
