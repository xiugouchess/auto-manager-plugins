import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  ACCOUNT_RISK_STATUS_NORMAL,
  FAMILY_EXECUTION_RANGE_DELETE,
  FAMILY_EXECUTION_RANGE_MEMBER,
  FAMILY_EXECUTION_RANGE_REMOVE,
  SIGNAL_COMPLETE_REQUIRED,
  SIGNAL_FAMILY_DELETE_REQUIRED,
  SIGNAL_FAMILY_MEMBER_ACCEPT_REQUIRED,
  SIGNAL_FAMILY_REMOVE_REQUIRED,
  SIGNAL_FAMILY_SETUP_REQUIRED,
  isGoogleFamilyWorkflow,
} from '../contract.ts';
import { familyExecutionRange } from '../config/manual_add_account.ts';
import {
  appendLog,
  asTask,
  failedOutcome,
  getBrowserNode,
  googleNextMaintenanceSignal,
  googleResumeMaintenanceSignal,
  saveGoogleBrowserLoginAccount,
  setGoogleRiskStatus,
  setStateString,
  taskModuleConfig,
  STATE_POST_LOGIN_FACE_SHOWN,
  STATE_WORKSPACE_CHECKOUT_LOGGED_IN,
} from '../runtime.ts';
import { GOOGLE_LOGIN_PAGE, waitGoogleLoginPage } from './login_page_probe.ts';

export function executeLoginSuccess(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const node = getBrowserNode();
  if (!node) return failedOutcome(new Error('Google 网站登录浏览器未初始化'));
  try {
    const { probe, page } = waitGoogleLoginPage(node);
    if (page !== GOOGLE_LOGIN_PAGE.COMPLETE && page !== GOOGLE_LOGIN_PAGE.WORKSPACE_CHECKOUT) {
      return failedOutcome(new Error(`Google 登录未完成: ${probe.url}`));
    }
    saveGoogleBrowserLoginAccount(task);
    setGoogleRiskStatus(ACCOUNT_RISK_STATUS_NORMAL);
    setStateString(STATE_POST_LOGIN_FACE_SHOWN, '');
    if (page === GOOGLE_LOGIN_PAGE.WORKSPACE_CHECKOUT) {
      setStateString(STATE_WORKSPACE_CHECKOUT_LOGGED_IN, '');
      appendLog('info', '检测到 Google Workspace 结账页，Google 网站登录已完成，跳过后续所有流程直接完成。');
      return {
        status: 'complete',
        resultCode: 'success',
        resultMessage: 'Google Workspace 结账页已完成登录（已跳过后续流程）',
        signal: SIGNAL_COMPLETE_REQUIRED,
      };
    }
    appendLog('info', 'Google 网站登录已完成。');
    const mod = taskModuleConfig(task);
    let nextSignal = googleNextMaintenanceSignal(mod);
    if (isGoogleFamilyWorkflow(String(task.config?.runtime?.workflow ?? ''))) {
      switch (familyExecutionRange((task.config ?? {}) as any)) {
        case FAMILY_EXECUTION_RANGE_MEMBER:
          nextSignal = SIGNAL_FAMILY_MEMBER_ACCEPT_REQUIRED;
          break;
        case FAMILY_EXECUTION_RANGE_REMOVE:
          nextSignal = SIGNAL_FAMILY_REMOVE_REQUIRED;
          break;
        case FAMILY_EXECUTION_RANGE_DELETE:
          nextSignal = SIGNAL_FAMILY_DELETE_REQUIRED;
          break;
        default:
          nextSignal = SIGNAL_FAMILY_SETUP_REQUIRED;
          break;
      }
    } else {
      const batch = (req.batchAccount ?? task.batchAccount) as { resumeFromNodeId?: string } | undefined;
      const resumeNodeId = String(batch?.resumeFromNodeId ?? '').trim();
      if (resumeNodeId) {
        const res = googleResumeMaintenanceSignal(mod, resumeNodeId);
        if (res.ok) {
          appendLog('info', `命中断点续跑：已跳过前置已完成阶段，直接从「${res.stageLabel}」继续执行。`);
          nextSignal = res.signal;
        }
      }
    }
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: 'Google 网站登录已完成',
      signal: nextSignal,
    };
  } catch (err) {
    return failedOutcome(err);
  }
}
