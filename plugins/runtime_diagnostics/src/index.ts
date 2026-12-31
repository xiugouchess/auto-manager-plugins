import type { NodeOutcome, NodeRequest, PluginDefinition } from '@am/sdk';
import { registerPlugin } from '@am/sdk';
import {
  HANDLER_BROWSER_PROBE_COMPLETE,
  HANDLER_BROWSER_PROBE_INIT,
  HANDLER_BROWSER_PROBE_OPEN,
  HANDLER_CAPABILITY_CHECK,
  HANDLER_CAPTCHA_DIAGNOSTIC,
  HANDLER_HCAPTCHA_3X3_COMPLETE,
  HANDLER_HCAPTCHA_3X3_FILL_IDENTITY,
  HANDLER_HCAPTCHA_3X3_INIT,
  HANDLER_HCAPTCHA_3X3_OPEN_SIGNUP,
  HANDLER_HCAPTCHA_3X3_SOLVE_CAPTCHA,
  HANDLER_HCAPTCHA_DATASET_COMPLETE,
  HANDLER_HCAPTCHA_DATASET_INIT,
  HANDLER_HCAPTCHA_DATASET_LOGIN,
  HANDLER_HCAPTCHA_DATASET_RUN,
  HANDLER_PROTOCOL_SESSION_CHECK,
  HANDLER_PROTOCOL_SESSION_INIT,
  HANDLER_RECAPTCHA_INSPECT,
  HANDLER_RECAPTCHA_QUEUE,
  HANDLER_RECAPTCHA_SOLVE,
  HANDLER_RESOURCE_PROBE,
  HANDLER_TURNSTILE_OPEN,
  HANDLER_TURNSTILE_RUN,
} from './contract.ts';
import {
  runtimeDiagnosticsDefaultConfig,
  runtimeDiagnosticsModuleDefinitions,
  runtimeDiagnosticsNormalizeConfig,
  runtimeDiagnosticsRuntimeRequirements,
  runtimeDiagnosticsSettingConfigValues,
  runtimeDiagnosticsTaskTypeDefinition,
  validateConfig,
} from './config.ts';
import { runtimeDiagnosticsNodeDefinitions } from './nodes_def.ts';
import { allWorkflowRegistrations } from './workflows.ts';
import { executeCompleteNode, initializeBrowserRuntime } from './runtime.ts';
import { executeBrowserProbeOpen, executeResourceProbe } from './browser_probe.ts';
import {
  executeRecaptchaInspect,
  executeRecaptchaQueue,
  executeRecaptchaSolve,
} from './recaptcha.ts';
import { executeTurnstileOpen, executeTurnstileRun } from './turnstile.ts';
import { executeCaptchaDiagnostic } from './captcha_diagnostic.ts';
import {
  executeCapabilityCheck,
  executeProtocolSessionCheck,
  executeProtocolSessionInit,
} from './capability_checks.ts';
import {
  executeHcaptchaDatasetCollection,
  executeHcaptchaDatasetInitialize,
  executeHcaptchaDatasetLinuxDoLogin,
} from './hcaptcha_dataset.ts';
import {
  executeHcaptcha3x3Complete,
  executeHcaptcha3x3FillIdentity,
  executeHcaptcha3x3Initialize,
  executeHcaptcha3x3OpenSignup,
  executeHcaptcha3x3SolveCaptcha,
} from './hcaptcha_3x3.ts';

type NodeHandler = (req: NodeRequest) => NodeOutcome;

const HANDLERS: Record<string, NodeHandler> = {
  [HANDLER_CAPTCHA_DIAGNOSTIC]: executeCaptchaDiagnostic,
  [HANDLER_CAPABILITY_CHECK]: executeCapabilityCheck,
  [HANDLER_PROTOCOL_SESSION_INIT]: executeProtocolSessionInit,
  [HANDLER_PROTOCOL_SESSION_CHECK]: executeProtocolSessionCheck,
  [HANDLER_BROWSER_PROBE_INIT]: (req) => initializeBrowserRuntime(req, false),
  [HANDLER_BROWSER_PROBE_OPEN]: executeBrowserProbeOpen,
  [HANDLER_RESOURCE_PROBE]: executeResourceProbe,
  [HANDLER_RECAPTCHA_INSPECT]: executeRecaptchaInspect,
  [HANDLER_RECAPTCHA_SOLVE]: executeRecaptchaSolve,
  [HANDLER_TURNSTILE_OPEN]: executeTurnstileOpen,
  [HANDLER_TURNSTILE_RUN]: executeTurnstileRun,
  [HANDLER_RECAPTCHA_QUEUE]: executeRecaptchaQueue,
  [HANDLER_BROWSER_PROBE_COMPLETE]: executeCompleteNode,
  [HANDLER_HCAPTCHA_DATASET_INIT]: executeHcaptchaDatasetInitialize,
  [HANDLER_HCAPTCHA_DATASET_LOGIN]: executeHcaptchaDatasetLinuxDoLogin,
  [HANDLER_HCAPTCHA_DATASET_RUN]: executeHcaptchaDatasetCollection,
  [HANDLER_HCAPTCHA_DATASET_COMPLETE]: executeCompleteNode,
  [HANDLER_HCAPTCHA_3X3_INIT]: executeHcaptcha3x3Initialize,
  [HANDLER_HCAPTCHA_3X3_OPEN_SIGNUP]: executeHcaptcha3x3OpenSignup,
  [HANDLER_HCAPTCHA_3X3_FILL_IDENTITY]: executeHcaptcha3x3FillIdentity,
  [HANDLER_HCAPTCHA_3X3_SOLVE_CAPTCHA]: executeHcaptcha3x3SolveCaptcha,
  [HANDLER_HCAPTCHA_3X3_COMPLETE]: executeHcaptcha3x3Complete,
};

export const runtimeDiagnosticsPlugin: PluginDefinition = {
  describe() {
    return {
      taskTypes: [runtimeDiagnosticsTaskTypeDefinition()],
      modules: runtimeDiagnosticsModuleDefinitions(),
      workflows: allWorkflowRegistrations(),
      nodes: runtimeDiagnosticsNodeDefinitions(),
    };
  },

  defaultConfig(req) {
    const r = (req ?? {}) as { module?: string; moduleId?: string };
    return {
      config: runtimeDiagnosticsDefaultConfig(String(r.module ?? r.moduleId ?? '')),
    };
  },

  normalizeConfig(req) {
    const r = (req ?? {}) as { module?: string; moduleId?: string; config?: unknown };
    return {
      config: runtimeDiagnosticsNormalizeConfig(
        String(r.module ?? r.moduleId ?? ''),
        r.config as Parameters<typeof runtimeDiagnosticsNormalizeConfig>[1],
      ),
    };
  },

  validateConfig(req) {
    validateConfig(req);
  },

  settingConfigValues(req) {
    const r = (req ?? {}) as { config?: unknown; key?: string };
    return runtimeDiagnosticsSettingConfigValues(
      (r.config ?? {}) as Parameters<typeof runtimeDiagnosticsSettingConfigValues>[0],
      String(r.key ?? ''),
    );
  },

  runtimeRequirements(req) {
    const r = (req ?? {}) as { module?: string; moduleId?: string; config?: unknown };
    return runtimeDiagnosticsRuntimeRequirements(
      String(r.module ?? r.moduleId ?? ''),
      (r.config ?? {}) as Parameters<typeof runtimeDiagnosticsRuntimeRequirements>[1],
    );
  },

  executeNode(req) {
    const handlerName = req.handler ?? '';
    const handler = HANDLERS[handlerName];
    if (!handler) {
      return {
        status: 'failed',
        signal: 'failed',
        resultCode: 'failure',
        resultMessage: `未注册的 runtime_diagnostics 节点处理器: ${handlerName}`,
      };
    }
    return handler(req);
  },
};

registerPlugin(runtimeDiagnosticsPlugin);

export * from './contract.ts';
export * from './billing_countries.ts';
export * from './config.ts';
export * from './nodes_def.ts';
export * from './workflows.ts';
export * from './runtime.ts';
export * from './browser_probe.ts';
export * from './recaptcha.ts';
export * from './turnstile.ts';
export * from './captcha_diagnostic.ts';
export * from './capability_checks.ts';
export * from './hcaptcha_dataset.ts';
export * from './hcaptcha_3x3.ts';
export default runtimeDiagnosticsPlugin;
