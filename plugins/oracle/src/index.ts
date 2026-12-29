import { registerPlugin, type QuickFillRequest } from '@am/sdk';
import {
  defaultDiagnosticConfig,
  defaultConfig,
  describe,
  MODULE_ORACLE_REGISTRATION_DIAGNOSTIC,
  normalizeConfig,
  quickFill,
  runtimeRequirements,
  settingConfigValues,
  validateConfig,
} from './config.ts';
import { executeNode } from './handlers.ts';
import { resetLaunchTaskState } from './launch.ts';

export const oraclePlugin = registerPlugin({
  describe() {
    return describe();
  },
  defaultConfig(req) {
    const moduleId = String((req as { module?: unknown } | undefined)?.module ?? '').trim();
    if (moduleId === MODULE_ORACLE_REGISTRATION_DIAGNOSTIC) {
      return defaultDiagnosticConfig();
    }
    return defaultConfig();
  },
  normalizeConfig(req) {
    const payload = req as { config?: unknown; module?: unknown } | undefined;
    return normalizeConfig(payload?.config, String(payload?.module ?? ''));
  },
  validateConfig(req) {
    const payload = req as { config?: unknown; module?: unknown } | undefined;
    validateConfig(payload?.config, String(payload?.module ?? ''));
    return null;
  },
  settingConfigValues(req) {
    const payload = req as { config?: Record<string, unknown>; key?: string } | undefined;
    return settingConfigValues(payload?.config ?? {}, payload?.key ?? '');
  },
  runtimeRequirements(req) {
    const payload = req as { config?: unknown; module?: unknown } | undefined;
    return runtimeRequirements(payload?.config, String(payload?.module ?? ''));
  },
  quickFill(req) {
    return quickFill(req as QuickFillRequest);
  },
  resetTaskState() {
    return resetLaunchTaskState();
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
export * from './oci_config_parser.ts';
export * from './ssh_key.ts';
export * from './oci_client.ts';
export * from './launch.ts';
export * from './handlers.ts';
