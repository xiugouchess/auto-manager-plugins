import type { TaskFlowNodeRef, WorkflowDefinition } from '@am/sdk';
import {
  EXECUTION_KIND,
  EXECUTION_RANGE_FULL,
  NODE_SIGNAL,
  STATS_AGGREGATION_STRATEGY,
} from '@am/compat';
import {
  GEMINI_EXECUTION_RANGE_ACTIVATE,
  GEMINI_EXECUTION_RANGE_INSTALL,
  HANDLER_GEMINI_ACTIVATE,
  HANDLER_GEMINI_COMPLETE,
  HANDLER_GEMINI_INITIALIZE,
  HANDLER_GEMINI_INSTALL_APP,
  HANDLER_GEMINI_SETUP_DEVICE,
  HANDLER_GEMINI_SIGN_IN,
  MODULE_GOOGLE,
  NODE_GEMINI_ACTIVATE,
  NODE_GEMINI_COMPLETE,
  NODE_GEMINI_INITIALIZE,
  NODE_GEMINI_INSTALL_APP,
  NODE_GEMINI_SETUP_DEVICE,
  NODE_GEMINI_SIGN_IN,
  SIGNAL_COMPLETE_REQUIRED,
  SIGNAL_GEMINI_ACTIVATE_REQUIRED,
  SIGNAL_GEMINI_INSTALL_APP_REQUIRED,
  SIGNAL_GEMINI_SETUP_DEVICE_REQUIRED,
  SIGNAL_GEMINI_SIGN_IN_REQUIRED,
  WORKFLOW_GEMINI,
} from '../contract.ts';
import { manualAddStatistics } from './browser_login.ts';
import { failureTransition, flattenTransitions, jumpTransition, type TransitionMap } from './googleauth.ts';

function geminiTransitions(nodeIDs: string[]): TransitionMap {
  return {
    [NODE_GEMINI_INITIALIZE]: {
      [SIGNAL_GEMINI_SETUP_DEVICE_REQUIRED]: { intent: 'normal', nextNode: NODE_GEMINI_SETUP_DEVICE },
      [SIGNAL_GEMINI_ACTIVATE_REQUIRED]: jumpTransition(nodeIDs, NODE_GEMINI_INITIALIZE, NODE_GEMINI_ACTIVATE),
      [NODE_SIGNAL.DEFAULT]: { nextNode: NODE_GEMINI_SETUP_DEVICE },
      [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_GEMINI_INITIALIZE, NODE_GEMINI_COMPLETE),
    },
    [NODE_GEMINI_SETUP_DEVICE]: {
      [SIGNAL_GEMINI_SIGN_IN_REQUIRED]: { intent: 'normal', nextNode: NODE_GEMINI_SIGN_IN },
      [NODE_SIGNAL.DEFAULT]: { nextNode: NODE_GEMINI_SIGN_IN },
      [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_GEMINI_SETUP_DEVICE, NODE_GEMINI_COMPLETE),
    },
    [NODE_GEMINI_SIGN_IN]: {
      [SIGNAL_GEMINI_INSTALL_APP_REQUIRED]: { intent: 'normal', nextNode: NODE_GEMINI_INSTALL_APP },
      [NODE_SIGNAL.DEFAULT]: { nextNode: NODE_GEMINI_INSTALL_APP },
      [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_GEMINI_SIGN_IN, NODE_GEMINI_COMPLETE),
    },
    [NODE_GEMINI_INSTALL_APP]: {
      [SIGNAL_GEMINI_ACTIVATE_REQUIRED]: { intent: 'normal', nextNode: NODE_GEMINI_ACTIVATE },
      [SIGNAL_COMPLETE_REQUIRED]: jumpTransition(nodeIDs, NODE_GEMINI_INSTALL_APP, NODE_GEMINI_COMPLETE),
      [NODE_SIGNAL.DEFAULT]: { nextNode: NODE_GEMINI_ACTIVATE },
      [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_GEMINI_INSTALL_APP, NODE_GEMINI_COMPLETE),
    },
    [NODE_GEMINI_ACTIVATE]: {
      [SIGNAL_COMPLETE_REQUIRED]: { intent: 'normal', nextNode: NODE_GEMINI_COMPLETE },
      [NODE_SIGNAL.DEFAULT]: { nextNode: NODE_GEMINI_COMPLETE },
      [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_GEMINI_ACTIVATE, NODE_GEMINI_COMPLETE),
    },
    [NODE_GEMINI_COMPLETE]: {
      [NODE_SIGNAL.DEFAULT]: { endFlow: true },
      [NODE_SIGNAL.FAILED]: { endFlow: true, failFlow: true },
    },
  };
}

export function geminiWorkflow(settingsSchema: unknown[]): WorkflowDefinition {
  const nodes: TaskFlowNodeRef[] = [
    { id: NODE_GEMINI_INITIALIZE, handler: HANDLER_GEMINI_INITIALIZE },
    { id: NODE_GEMINI_SETUP_DEVICE, handler: HANDLER_GEMINI_SETUP_DEVICE },
    { id: NODE_GEMINI_SIGN_IN, handler: HANDLER_GEMINI_SIGN_IN },
    { id: NODE_GEMINI_INSTALL_APP, handler: HANDLER_GEMINI_INSTALL_APP },
    { id: NODE_GEMINI_ACTIVATE, handler: HANDLER_GEMINI_ACTIVATE },
    { id: NODE_GEMINI_COMPLETE, handler: HANDLER_GEMINI_COMPLETE },
  ];
  const nodeIDs = nodes.map((n) => n.id);
  return {
    id: WORKFLOW_GEMINI,
    moduleId: MODULE_GOOGLE,
    executionKind: EXECUTION_KIND.EMULATOR,
    nodes,
    lifecycle: {
      initializeNodeId: NODE_GEMINI_INITIALIZE,
      finalizeNodeId: NODE_GEMINI_COMPLETE,
    },
    executionRanges: [
      {
        id: EXECUTION_RANGE_FULL,
        label: '完整流程（安装登录+开通）',
        nodeIds: [
          NODE_GEMINI_SETUP_DEVICE,
          NODE_GEMINI_SIGN_IN,
          NODE_GEMINI_INSTALL_APP,
          NODE_GEMINI_ACTIVATE,
        ],
      },
      {
        id: GEMINI_EXECUTION_RANGE_INSTALL,
        label: '仅安装并登录',
        nodeIds: [
          NODE_GEMINI_SETUP_DEVICE,
          NODE_GEMINI_SIGN_IN,
          NODE_GEMINI_INSTALL_APP,
        ],
      },
      {
        id: GEMINI_EXECUTION_RANGE_ACTIVATE,
        label: '仅开通（跳过安装登录）',
        nodeIds: [NODE_GEMINI_ACTIVATE],
      },
    ],
    transitions: flattenTransitions(geminiTransitions(nodeIDs)),
    runStatistics: manualAddStatistics.map((s) => ({ ...s, resultCodes: [...s.resultCodes] })),
    runInfo: manualAddStatistics.map((s) => ({ ...s, resultCodes: [...s.resultCodes] })),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
    },
    settingsSchema,
  };
}
