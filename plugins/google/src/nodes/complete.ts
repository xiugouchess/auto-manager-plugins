import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  FAMILY_EXECUTION_RANGE_DELETE,
  FAMILY_EXECUTION_RANGE_REMOVE,
  NODE_CHANGE_PASSWORD,
  NODE_CHANGE_TWO_FACTOR,
  NODE_CLEAR_SECURITY_ALERTS,
  NODE_ENSURE_TWO_FACTOR_ENABLED,
  NODE_KEEP_ALIVE,
  NODE_REVOKE_ANTIGRAVITY,
  NODE_SIGNOUT_MOBILE_DEVICES,
  isGoogleFamilyWorkflow,
} from '../contract.ts';
import { familyExecutionRange } from '../config/manual_add_account.ts';
import {
  asTask,
  clearRuntimeResources,
  clearRuntimeResourcesExceptBrowser,
  errorMessage,
  failedOutcome,
  finalizeProxy,
  getBrowserNode,
  googleCompletedExceptionMessage,
  googleDeviceSignoutStageLabel,
  releaseTaskAccountLeases,
  saveAndReleaseBrowser,
  setStateString,
  taskHasExceptionBeforeNode,
  taskHasFailureBeforeNode,
  taskModuleConfig,
  STATE_ANTIGRAVITY_REFRESH_TOKEN,
  STATE_ANTIGRAVITY_VERIFICATION_SKIPPED,
  STATE_COLAB_REFRESH_TOKEN,
  STATE_WORKSPACE_CHECKOUT_LOGGED_IN,
  type RuntimeTask,
  type TaskNodeItem,
} from '../runtime.ts';
import { clearFamilyRunPlan } from './family_queue.ts';

export function googleExceptionStageSummary(task: RuntimeTask, node: TaskNodeItem): string {
  const id = String(node.id ?? '').trim();
  const msg = String(node.resultMessage ?? '').trim();
  switch (id) {
    case NODE_CHANGE_PASSWORD:
      return msg.startsWith('修改密码需要') ? msg : '修改密码异常';
    case NODE_CHANGE_TWO_FACTOR:
      return msg.startsWith('修改2FA需要') ? msg : '修改2FA异常';
    case NODE_ENSURE_TWO_FACTOR_ENABLED:
      return msg.startsWith('开启2FA遇到账号风控') || msg.startsWith('开启2FA需要') ? msg : '检测2FA异常';
    case NODE_CLEAR_SECURITY_ALERTS:
      return msg.includes('2FA') ? msg : '处理安全警报异常';
    case NODE_REVOKE_ANTIGRAVITY:
      return '反重力下线异常';
    case NODE_SIGNOUT_MOBILE_DEVICES:
      return `${googleDeviceSignoutStageLabel(taskModuleConfig(task))}异常`;
    case NODE_KEEP_ALIVE:
      return msg.startsWith('保活') ? msg : '保活异常';
    default: {
      const name = String(node.name ?? '').trim();
      if (name) return name.endsWith('异常') ? name : `${name}异常`;
      return '维护步骤异常';
    }
  }
}

export function executeComplete(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const nodeId = String(req.nodeId ?? '').trim();
  const previousFailed = taskHasFailureBeforeNode(task, nodeId);

  setStateString(STATE_ANTIGRAVITY_REFRESH_TOKEN, '');
  setStateString(STATE_ANTIGRAVITY_VERIFICATION_SKIPPED, '');
  setStateString(STATE_COLAB_REFRESH_TOKEN, '');
  setStateString(STATE_WORKSPACE_CHECKOUT_LOGGED_IN, '');
  clearFamilyRunPlan(task);

  const cleanupErrs: string[] = [];
  try {
    saveAndReleaseBrowser();
  } catch (err) {
    cleanupErrs.push(errorMessage(err));
  }
  try {
    finalizeProxy(req, task, !previousFailed);
  } catch (err) {
    cleanupErrs.push(errorMessage(err));
  }
  try {
    releaseTaskAccountLeases(req, task);
  } catch (err) {
    cleanupErrs.push(errorMessage(err));
  }

  if (getBrowserNode()) {
    clearRuntimeResourcesExceptBrowser();
  } else {
    clearRuntimeResources(true);
  }

  if (cleanupErrs.length > 0) {
    return failedOutcome(new Error(cleanupErrs.join('; ')));
  }

  if (previousFailed) {
    let msg = 'Google 网站登录流程失败';
    if (isGoogleFamilyWorkflow(String(task.config?.runtime?.workflow ?? ''))) {
      switch (familyExecutionRange((task.config ?? {}) as any)) {
        case FAMILY_EXECUTION_RANGE_REMOVE:
          msg = 'Google 家庭成员移除流程失败';
          break;
        case FAMILY_EXECUTION_RANGE_DELETE:
          msg = 'Google 家庭组解散流程失败';
          break;
        default:
          msg = 'Google 家庭管理流程失败';
          break;
      }
    }
    return { status: 'complete', resultCode: 'failure', resultMessage: msg };
  }

  if (taskHasExceptionBeforeNode(task, nodeId)) {
    return {
      status: 'complete',
      resultCode: 'exception',
      resultMessage: googleCompletedExceptionMessage(task, nodeId, googleExceptionStageSummary),
    };
  }

  let msg = 'Google 网站登录已完成';
  if (isGoogleFamilyWorkflow(String(task.config?.runtime?.workflow ?? ''))) {
    switch (familyExecutionRange((task.config ?? {}) as any)) {
      case FAMILY_EXECUTION_RANGE_REMOVE:
        msg = 'Google 家庭成员移除已完成';
        break;
      case FAMILY_EXECUTION_RANGE_DELETE:
        msg = 'Google 家庭组解散已完成';
        break;
      default:
        msg = 'Google 家庭管理已完成';
        break;
    }
  }
  return { status: 'complete', resultCode: 'success', resultMessage: msg };
}
