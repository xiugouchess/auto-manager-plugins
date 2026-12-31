import type { FlowTransition, WorkflowDefinition } from '@am/sdk';
import {
  EXECUTION_KIND,
  EXECUTION_RANGE_FULL,
  NODE_RESULT,
  NODE_SIGNAL,
  STATS_AGGREGATION_STRATEGY,
  workflowTransitions,
} from '@am/compat';
import {
  HANDLER_RESIN_IPINFO_COMPLETE,
  HANDLER_RESIN_IPINFO_INIT,
  HANDLER_RESIN_IPINFO_RUN,
  MODULE_GENERAL_AUTOMATION,
  NODE_RESIN_IPINFO_COMPLETE,
  NODE_RESIN_IPINFO_INIT,
  NODE_RESIN_IPINFO_RUN,
  RESIN_IPINFO_RANGE_ALL,
  WORKFLOW_RESIN_IPINFO_COLLECTION,
} from './contract.ts';
import { resinIPInfoCollectionSettingsSchema } from './config.ts';

function statisticsAndInfo() {
  const runStatistics = [
    { code: NODE_RESULT.SUCCESS, label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: NODE_RESULT.FAILURE, label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const runInfo = runStatistics.map((s) => ({
    code: s.code,
    label: s.label,
    resultCodes: [...s.resultCodes],
  }));
  const runPolicy = {
    statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
  };
  return { runStatistics, runInfo, runPolicy };
}

function linearFailureTransitions(nodeIds: string[]): FlowTransition[] {
  const edges: FlowTransition[] = [];
  for (let i = 0; i < nodeIds.length; i += 1) {
    const id = nodeIds[i];
    if (i === nodeIds.length - 1) {
      edges.push({ from: id, signal: NODE_SIGNAL.DEFAULT, endFlow: true });
      edges.push({ from: id, signal: NODE_SIGNAL.FAILED, endFlow: true, failFlow: true });
    } else {
      const skip = nodeIds.slice(i + 1, nodeIds.length - 1);
      edges.push({ from: id, signal: NODE_SIGNAL.DEFAULT, to: nodeIds[i + 1] });
      edges.push({
        from: id,
        signal: NODE_SIGNAL.FAILED,
        to: nodeIds[nodeIds.length - 1],
        skipNodeIds: skip,
        failFlow: true,
      });
    }
  }
  return workflowTransitions(edges);
}

export function generalAutomationWorkflowRegistrations(): WorkflowDefinition[] {
  const stats = statisticsAndInfo();
  const resinNodes = [NODE_RESIN_IPINFO_INIT, NODE_RESIN_IPINFO_RUN, NODE_RESIN_IPINFO_COMPLETE];
  return [
    {
      id: WORKFLOW_RESIN_IPINFO_COLLECTION,
      moduleId: MODULE_GENERAL_AUTOMATION,
      label: 'IP信息采集',
      executionKind: EXECUTION_KIND.BROWSER,
      runtimePolicy: { supportsConcurrency: true },
      runtimeRequirements: { browser: true, proxy: true },
      settingsSchema: resinIPInfoCollectionSettingsSchema(),
      nodes: [
        { id: NODE_RESIN_IPINFO_INIT, handler: HANDLER_RESIN_IPINFO_INIT },
        { id: NODE_RESIN_IPINFO_RUN, handler: HANDLER_RESIN_IPINFO_RUN },
        { id: NODE_RESIN_IPINFO_COMPLETE, handler: HANDLER_RESIN_IPINFO_COMPLETE },
      ],
      lifecycle: {
        initializeNodeId: NODE_RESIN_IPINFO_INIT,
        finalizeNodeId: NODE_RESIN_IPINFO_COMPLETE,
      },
      transitions: linearFailureTransitions(resinNodes),
      executionRanges: [
        { id: EXECUTION_RANGE_FULL, label: '补缺模式', nodeIds: [NODE_RESIN_IPINFO_RUN] },
        { id: RESIN_IPINFO_RANGE_ALL, label: '全量重采', nodeIds: [NODE_RESIN_IPINFO_RUN] },
      ],
      ...stats,
    },
  ];
}

export function allWorkflowRegistrations(): WorkflowDefinition[] {
  return generalAutomationWorkflowRegistrations();
}
