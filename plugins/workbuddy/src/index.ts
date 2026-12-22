import { registerPlugin } from '@am/sdk';
import {
  defaultConfig,
  describe,
  normalizeConfig,
  runtimeRequirements,
  settingConfigValues,
  settingOptions,
  validateConfig,
} from './config.ts';
import { executeNode } from './handlers.ts';

export const workbuddyPlugin = registerPlugin({
  describe() {
    return describe();
  },
  defaultConfig() {
    return defaultConfig();
  },
  normalizeConfig(req) {
    const payload = (req as { config?: unknown } | undefined)?.config;
    return normalizeConfig(payload);
  },
  validateConfig(req) {
    const payload = (req as { config?: unknown } | undefined)?.config;
    validateConfig(payload);
    return null;
  },
  settingConfigValues(req) {
    const payload = req as { config?: Record<string, unknown>; key?: string } | undefined;
    return settingConfigValues(payload?.config ?? {}, payload?.key ?? '');
  },
  settingOptions(req) {
    const payload = req as { item?: { optionsSource?: string } } | undefined;
    return settingOptions(payload?.item?.optionsSource ?? '');
  },
  runtimeRequirements() {
    return runtimeRequirements();
  },
  executeNode(req) {
    return executeNode(req);
  },
});

export * from './contract.ts';
export * from './gateway.ts';
export * from './accountState.ts';
export * from './browserFlow.ts';
export * from './config.ts';
export * from './handlers.ts';
