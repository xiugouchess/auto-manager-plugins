import type { NodeOutcome, NodeRequest, PluginDefinition } from '@am/sdk';
import { registerPlugin } from '@am/sdk';
import {
  HANDLER_BROWSER_PROBE_COMPLETE,
  HANDLER_BROWSER_PROBE_INIT,
  HANDLER_BROWSER_PROBE_OPEN,
  HANDLER_CAPABILITY_CHECK,
  HANDLER_CAPTCHA_DIAGNOSTIC,
  HANDLER_PROTOCOL_SESSION_CHECK,
  HANDLER_PROTOCOL_SESSION_INIT,
  HANDLER_RECAPTCHA_INSPECT,
  HANDLER_RECAPTCHA_QUEUE,
  HANDLER_RECAPTCHA_SOLVE,
  HANDLER_RESIN_IPINFO_COMPLETE,
  HANDLER_RESIN_IPINFO_INIT,
  HANDLER_RESIN_IPINFO_RUN,
  HANDLER_HCAPTCHA_DATASET_INIT,
  HANDLER_HCAPTCHA_DATASET_LOGIN,
  HANDLER_HCAPTCHA_DATASET_RUN,
  HANDLER_HCAPTCHA_DATASET_COMPLETE,
  HANDLER_RESOURCE_PROBE,
  HANDLER_TURNSTILE_OPEN,
  HANDLER_TURNSTILE_RUN,
} from './contract.ts';
import {
  generalAutomationDefaultConfig,
  generalAutomationModuleDefinitions,
  generalAutomationNormalizeConfig,
  generalAutomationRuntimeRequirements,
  generalAutomationSettingConfigValues,
  generalAutomationTaskTypeDefinition,
  browserProbeTaskTypeDefinition,
  validateConfig,
} from './config.ts';
import { generalAutomationNodeDefinitions } from './nodes_def.ts';
import { allWorkflowRegistrations } from './workflows.ts';
import { executeCompleteNode, initializeBrowserRuntime } from './runtime.ts';
import { executeResinIPInfoCollection, executeResinIPInfoInitialize } from './resin_ipinfo.ts';
import {
  executeHcaptchaDatasetCollection,
  executeHcaptchaDatasetInitialize,
  executeHcaptchaDatasetLinuxDoLogin,
} from './hcaptcha_dataset.ts';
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

type NodeHandler = (req: NodeRequest) => NodeOutcome;

const HANDLERS: Record<string, NodeHandler> = {
  [HANDLER_CAPTCHA_DIAGNOSTIC]: executeCaptchaDiagnostic,
  [HANDLER_CAPABILITY_CHECK]: executeCapabilityCheck,
  [HANDLER_PROTOCOL_SESSION_INIT]: executeProtocolSessionInit,
  [HANDLER_PROTOCOL_SESSION_CHECK]: executeProtocolSessionCheck,
  [HANDLER_RESIN_IPINFO_INIT]: executeResinIPInfoInitialize,
  [HANDLER_RESIN_IPINFO_RUN]: executeResinIPInfoCollection,
  [HANDLER_RESIN_IPINFO_COMPLETE]: executeCompleteNode,
  [HANDLER_HCAPTCHA_DATASET_INIT]: executeHcaptchaDatasetInitialize,
  [HANDLER_HCAPTCHA_DATASET_LOGIN]: executeHcaptchaDatasetLinuxDoLogin,
  [HANDLER_HCAPTCHA_DATASET_RUN]: executeHcaptchaDatasetCollection,
  [HANDLER_HCAPTCHA_DATASET_COMPLETE]: executeCompleteNode,
  [HANDLER_BROWSER_PROBE_INIT]: (req) => initializeBrowserRuntime(req, false),
  [HANDLER_BROWSER_PROBE_OPEN]: executeBrowserProbeOpen,
  [HANDLER_RESOURCE_PROBE]: executeResourceProbe,
  [HANDLER_RECAPTCHA_INSPECT]: executeRecaptchaInspect,
  [HANDLER_RECAPTCHA_SOLVE]: executeRecaptchaSolve,
  [HANDLER_TURNSTILE_OPEN]: executeTurnstileOpen,
  [HANDLER_TURNSTILE_RUN]: executeTurnstileRun,
  [HANDLER_RECAPTCHA_QUEUE]: executeRecaptchaQueue,
  [HANDLER_BROWSER_PROBE_COMPLETE]: executeCompleteNode,
};

export const generalAutomationPlugin: PluginDefinition = {
  describe() {
    return {
      taskTypes: [
        generalAutomationTaskTypeDefinition(),
        browserProbeTaskTypeDefinition(),
      ],
      modules: generalAutomationModuleDefinitions(),
      workflows: allWorkflowRegistrations(),
      nodes: generalAutomationNodeDefinitions(),
    };
  },

  defaultConfig(req) {
    const r = (req ?? {}) as { module?: string; moduleId?: string };
    return { config: generalAutomationDefaultConfig(String(r.module ?? r.moduleId ?? '')) };
  },

  normalizeConfig(req) {
    const r = (req ?? {}) as { module?: string; moduleId?: string; config?: unknown };
    return {
      config: generalAutomationNormalizeConfig(
        String(r.module ?? r.moduleId ?? ''),
        r.config as Parameters<typeof generalAutomationNormalizeConfig>[1],
      ),
    };
  },

  validateConfig(req) {
    validateConfig(req);
  },

  settingConfigValues(req) {
    const r = (req ?? {}) as { config?: unknown; key?: string };
    return generalAutomationSettingConfigValues(
      (r.config ?? {}) as Parameters<typeof generalAutomationSettingConfigValues>[0],
      String(r.key ?? ''),
    );
  },

  runtimeRequirements(req) {
    const r = (req ?? {}) as { module?: string; moduleId?: string; config?: unknown };
    return generalAutomationRuntimeRequirements(
      String(r.module ?? r.moduleId ?? ''),
      (r.config ?? {}) as Parameters<typeof generalAutomationRuntimeRequirements>[1],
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
        resultMessage: `未注册的 general_automation 节点处理器: ${handlerName}`,
      };
    }
    return handler(req);
  },
};

registerPlugin(generalAutomationPlugin);

export * from './contract.ts';
export * from './config.ts';
export * from './runtime.ts';
export * from './resin_ipinfo.ts';
export * from './hcaptcha_dataset.ts';
export * from './browser_probe.ts';
export * from './recaptcha.ts';
export * from './turnstile.ts';
export * from './captcha_diagnostic.ts';
export * from './capability_checks.ts';
export default generalAutomationPlugin;
