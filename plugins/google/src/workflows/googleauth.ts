import type { FlowTransition, TaskFlowNodeRef, WorkflowDefinition } from '@am/sdk';
import { NODE_SIGNAL, workflowTransitions } from '@am/compat';
import {
  NODE_COMPLETE,
  NODE_FILL_IDENTIFIER,
  NODE_FILL_PASSWORD,
  NODE_HANDLE_TWO_FACTOR,
  NODE_INITIALIZE,
  NODE_LOGIN_SUCCESS,
  NODE_OPEN_LOGIN_PAGE,
  SIGNAL_IDENTIFIER_REQUIRED,
  SIGNAL_LOGGED_IN,
  SIGNAL_PASSWORD_REQUIRED,
  SIGNAL_RETRY_LOGIN_REQUIRED,
  SIGNAL_TWO_FACTOR_REQUIRED,
} from '../contract.ts';

export interface LoginHandlerIDs {
  initialize: string;
  openLoginPage: string;
  fillIdentifier: string;
  fillPassword: string;
  handleTwoFactor: string;
  loginSuccess: string;
}

export interface TransitionSpec {
  intent?: string;
  nextNode?: string;
  skipNodeIds?: string[];
  resetNodeIds?: string[];
  endFlow?: boolean;
  failFlow?: boolean;
}

export type TransitionMap = Record<string, Record<string, TransitionSpec>>;

export function nodeIDsBetween(nodeIDs: string[], fromNode: string, toNode: string): string[] {
  const result: string[] = [];
  let record = false;
  for (const nodeID of nodeIDs) {
    if (nodeID === fromNode) {
      record = true;
      continue;
    }
    if (nodeID === toNode) {
      return result;
    }
    if (record) {
      result.push(nodeID);
    }
  }
  return result;
}

export function jumpTransition(nodeIDs: string[], fromNode: string, toNode: string): TransitionSpec {
  return {
    intent: 'jump',
    nextNode: toNode,
    skipNodeIds: nodeIDsBetween(nodeIDs, fromNode, toNode),
  };
}

export function failureTransition(nodeIDs: string[], fromNode: string, toNode: string): TransitionSpec {
  return {
    intent: 'failed',
    nextNode: toNode,
    skipNodeIds: nodeIDsBetween(nodeIDs, fromNode, toNode),
    failFlow: true,
  };
}

export function googleLoginNodeRefs(handlers: LoginHandlerIDs): TaskFlowNodeRef[] {
  return [
    { id: NODE_INITIALIZE, handler: handlers.initialize },
    { id: NODE_OPEN_LOGIN_PAGE, handler: handlers.openLoginPage },
    { id: NODE_FILL_IDENTIFIER, handler: handlers.fillIdentifier },
    { id: NODE_FILL_PASSWORD, handler: handlers.fillPassword },
    { id: NODE_HANDLE_TWO_FACTOR, handler: handlers.handleTwoFactor },
    { id: NODE_LOGIN_SUCCESS, handler: handlers.loginSuccess },
  ];
}

export function coreLoginStepNodeIDs(): string[] {
  return [
    NODE_OPEN_LOGIN_PAGE,
    NODE_FILL_IDENTIFIER,
    NODE_FILL_PASSWORD,
    NODE_HANDLE_TWO_FACTOR,
    NODE_LOGIN_SUCCESS,
  ];
}

export function coreLoginTransitions(nodeIDs: string[]): TransitionMap {
  return {
    [NODE_INITIALIZE]: {
      [NODE_SIGNAL.DEFAULT]: { nextNode: NODE_OPEN_LOGIN_PAGE },
      [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_INITIALIZE, NODE_COMPLETE),
    },
    [NODE_OPEN_LOGIN_PAGE]: {
      [SIGNAL_IDENTIFIER_REQUIRED]: { intent: 'normal', nextNode: NODE_FILL_IDENTIFIER },
      [SIGNAL_PASSWORD_REQUIRED]: jumpTransition(nodeIDs, NODE_OPEN_LOGIN_PAGE, NODE_FILL_PASSWORD),
      [SIGNAL_TWO_FACTOR_REQUIRED]: jumpTransition(nodeIDs, NODE_OPEN_LOGIN_PAGE, NODE_HANDLE_TWO_FACTOR),
      [SIGNAL_LOGGED_IN]: jumpTransition(nodeIDs, NODE_OPEN_LOGIN_PAGE, NODE_LOGIN_SUCCESS),
      [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_OPEN_LOGIN_PAGE, NODE_COMPLETE),
    },
    [NODE_FILL_IDENTIFIER]: {
      [SIGNAL_PASSWORD_REQUIRED]: { intent: 'normal', nextNode: NODE_FILL_PASSWORD },
      [SIGNAL_TWO_FACTOR_REQUIRED]: jumpTransition(nodeIDs, NODE_FILL_IDENTIFIER, NODE_HANDLE_TWO_FACTOR),
      [SIGNAL_LOGGED_IN]: jumpTransition(nodeIDs, NODE_FILL_IDENTIFIER, NODE_LOGIN_SUCCESS),
      [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_FILL_IDENTIFIER, NODE_COMPLETE),
    },
    [NODE_FILL_PASSWORD]: {
      [SIGNAL_TWO_FACTOR_REQUIRED]: { intent: 'normal', nextNode: NODE_HANDLE_TWO_FACTOR },
      [SIGNAL_LOGGED_IN]: jumpTransition(nodeIDs, NODE_FILL_PASSWORD, NODE_LOGIN_SUCCESS),
      [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_FILL_PASSWORD, NODE_COMPLETE),
    },
    [NODE_HANDLE_TWO_FACTOR]: {
      [SIGNAL_LOGGED_IN]: { intent: 'normal', nextNode: NODE_LOGIN_SUCCESS },
      [SIGNAL_RETRY_LOGIN_REQUIRED]: {
        intent: 'retry',
        nextNode: NODE_OPEN_LOGIN_PAGE,
        resetNodeIds: [
          NODE_OPEN_LOGIN_PAGE,
          NODE_FILL_IDENTIFIER,
          NODE_FILL_PASSWORD,
          NODE_HANDLE_TWO_FACTOR,
        ],
      },
      [NODE_SIGNAL.FAILED]: failureTransition(nodeIDs, NODE_HANDLE_TWO_FACTOR, NODE_COMPLETE),
    },
    [NODE_COMPLETE]: {
      [NODE_SIGNAL.DEFAULT]: { endFlow: true },
      [NODE_SIGNAL.FAILED]: { endFlow: true, failFlow: true },
    },
  };
}

export function flattenTransitions(tMap: TransitionMap): FlowTransition[] {
  const edges: FlowTransition[] = [];
  for (const [from, signals] of Object.entries(tMap)) {
    for (const [signal, spec] of Object.entries(signals)) {
      const edge: FlowTransition = {
        from,
        signal,
      };
      if (spec.nextNode !== undefined) edge.to = spec.nextNode;
      if (spec.intent !== undefined) edge.intent = spec.intent;
      if (spec.skipNodeIds !== undefined) edge.skipNodeIds = [...spec.skipNodeIds];
      if (spec.resetNodeIds !== undefined) edge.resetNodeIds = [...spec.resetNodeIds];
      if (spec.endFlow !== undefined) edge.endFlow = spec.endFlow;
      if (spec.failFlow !== undefined) edge.failFlow = spec.failFlow;
      edges.push(edge);
    }
  }
  return workflowTransitions(edges);
}

export function remapWorkflowNodeIds(
  wf: WorkflowDefinition,
  resolveId: (node: TaskFlowNodeRef) => string,
): WorkflowDefinition {
  const idMap = new Map<string, string>();
  const nodes = (wf.nodes ?? []).map((node) => {
    const nextId = resolveId(node);
    idMap.set(node.id, nextId);
    return nextId === node.id ? node : { ...node, id: nextId };
  });
  const mapId = (id: string): string => idMap.get(id) ?? id;
  const mapInputRef = (val: string): string => {
    const m = /^step\.([^.]+)\.(.+)$/.exec(val);
    if (!m) return val;
    const mapped = mapId(m[1]);
    return mapped === m[1] ? val : `step.${mapped}.${m[2]}`;
  };
  const remappedNodes = nodes.map((node) => {
    if (!node.inputMapping) return node;
    const nextMapping: Record<string, string> = {};
    for (const [k, v] of Object.entries(node.inputMapping)) {
      nextMapping[k] = typeof v === 'string' ? mapInputRef(v) : v;
    }
    return { ...node, inputMapping: nextMapping };
  });
  const rawTransitions = Array.isArray(wf.transitions) ? wf.transitions : [];
  const transitions = rawTransitions.map((edge) => ({
    ...edge,
    from: mapId(edge.from),
    ...(edge.to !== undefined ? { to: mapId(edge.to) } : {}),
    ...(edge.skipNodeIds ? { skipNodeIds: edge.skipNodeIds.map(mapId) } : {}),
    ...(edge.resetNodeIds ? { resetNodeIds: edge.resetNodeIds.map(mapId) } : {}),
  }));
  const rawLifecycle = wf.lifecycle as { initializeNodeId?: string; finalizeNodeId?: string } | undefined;
  const lifecycle = rawLifecycle?.initializeNodeId && rawLifecycle?.finalizeNodeId
    ? {
        initializeNodeId: mapId(rawLifecycle.initializeNodeId),
        finalizeNodeId: mapId(rawLifecycle.finalizeNodeId),
      }
    : undefined;
  const executionRanges = wf.executionRanges?.map((range) => ({
    ...range,
    nodeIds: (range.nodeIds ?? []).map(mapId),
  }));
  return {
    ...wf,
    nodes: remappedNodes,
    transitions,
    ...(lifecycle ? { lifecycle } : {}),
    ...(executionRanges ? { executionRanges } : {}),
  };
}

export function prefixGoogleWorkflowNodeId(node: TaskFlowNodeRef): string {
  const h = String(node.handler ?? '');
  if (h.startsWith('google.protocol_login.') || h === 'google.antigravity_appeal.submit') return `protocol-${node.id}`;
  if (h.startsWith('google.family_protocol.')) return `family-protocol-${node.id}`;
  if (h.startsWith('google.mumu_login.')) return `mumu-${node.id}`;
  return node.id;
}
