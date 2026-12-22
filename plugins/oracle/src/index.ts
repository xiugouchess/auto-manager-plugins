import { registerPlugin } from '@am/sdk';
import {
  defaultConfig,
  describe,
  normalizeConfig,
  runtimeRequirements,
  settingConfigValues,
  validateConfig,
} from './config.ts';
import { executeNode } from './handlers.ts';

export const oraclePlugin = registerPlugin({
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
  runtimeRequirements(req) {
    const payload = (req as { config?: unknown } | undefined)?.config;
    return runtimeRequirements(payload);
  },
  executeNode(req) {
    return executeNode(req);
  },
});

export * from './contract.ts';
export * from './options.ts';
export * from './config.ts';
export * from './runtime.ts';
export * from './email.ts';
export * from './forms.ts';
export * from './payment.ts';
export * from './handlers.ts';
