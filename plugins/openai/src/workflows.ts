import type {
  FlowExecutionRange,
  FlowTransition,
  TaskFlowNodeRef,
  WorkflowDefinition,
  WorkflowExecutionKind,
} from '@am/sdk';
import {
  NODE_RESULT,
  NODE_SIGNAL,
  PROGRESS_LOG_PROJECTION,
  PROGRESS_LOG_SCOPE,
  STATS_AGGREGATION_STRATEGY,
  workflowTransitions,
} from '@am/compat';
import {
  HANDLER_OPENAI_BROWSER_AT_OPERATIONS_INITIALIZE,
  HANDLER_OPENAI_BROWSER_AT_OPERATIONS_REGISTRATION_SUCCESS,
  HANDLER_OPENAI_BROWSER_COMPLETE,
  HANDLER_OPENAI_BROWSER_CONFIRM_OAUTH_WORKSPACE,
  HANDLER_OPENAI_BROWSER_FILL_AUTHORIZATION_LOGIN,
  HANDLER_OPENAI_BROWSER_FILL_AUTHORIZATION_REGISTRATION,
  HANDLER_OPENAI_BROWSER_FILL_LOGIN_INFORMATION,
  HANDLER_OPENAI_BROWSER_FILL_REGISTRATION_INFORMATION,
  HANDLER_OPENAI_BROWSER_IDENTITY_AUTHORIZATION,
  HANDLER_OPENAI_BROWSER_INITIALIZE,
  HANDLER_OPENAI_BROWSER_K12_AUTHORIZATION,
  HANDLER_OPENAI_BROWSER_K12_JOIN,
  HANDLER_OPENAI_BROWSER_K12_SESSION,
  HANDLER_OPENAI_BROWSER_OPEN_REGISTRATION,
  HANDLER_OPENAI_BROWSER_PHONE_VERIFICATION,
  HANDLER_OPENAI_BROWSER_PLATFORM_CALLBACK_VERIFICATION,
  HANDLER_OPENAI_BROWSER_PREPARE_AT,
  HANDLER_OPENAI_BROWSER_REFRESH_OAUTH_URL,
  HANDLER_OPENAI_BROWSER_REGISTRATION_SUCCESS,
  HANDLER_OPENAI_BROWSER_SELECT_AUTHORIZATION_ACCOUNT,
  HANDLER_OPENAI_BROWSER_SUBMIT_AUTHORIZATION_EMAIL,
  HANDLER_OPENAI_BROWSER_SUBMIT_REGISTRATION_EMAIL,
  HANDLER_OPENAI_BROWSER_TEAM_AUTHORIZATION,
  HANDLER_OPENAI_BROWSER_TEAM_CREATE_CODEX_TOKEN,
  HANDLER_OPENAI_BROWSER_TEAM_JOIN,
  HANDLER_OPENAI_BROWSER_TEAM_SESSION,
  HANDLER_OPENAI_CHECK_ACCESS_DEACTIVATED_MAIL,
  HANDLER_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS,
  HANDLER_OPENAI_CLEAN_PLATFORM_ABNORMAL_COMPLETE,
  HANDLER_OPENAI_DEACTIVATED_CHECK_COMPLETE,
  HANDLER_OPENAI_EXTRACT_SHORT_LINK,
  HANDLER_OPENAI_FREE_REFRESH_DAYS,
  HANDLER_OPENAI_PAYPAL_AUTHORIZE,
  HANDLER_OPENAI_PAYPAL_BOOTSTRAP,
  HANDLER_OPENAI_PAYPAL_EXTRACT_LINK,
  HANDLER_OPENAI_PAYPAL_GENERATE_STRIPE_LINK,
  HANDLER_OPENAI_PAYPAL_PHONE_VERIFICATION,
  HANDLER_OPENAI_PAYPAL_PREPARE_LINK_PROXY,
  HANDLER_OPENAI_PAYPAL_RETURN,
  HANDLER_OPENAI_PAYPAL_SIGNUP,
  HANDLER_OPENAI_PAYPAL_VERIFY,
  HANDLER_OPENAI_PLATFORM_ACCOUNT_PROCESSING,
  HANDLER_OPENAI_PREPARE_LINK_PROXY,
  HANDLER_OPENAI_PROTOCOL_AT_OPERATIONS_INITIALIZE,
  HANDLER_OPENAI_PROTOCOL_AT_OPERATIONS_REGISTRATION_SUCCESS,
  HANDLER_OPENAI_PROTOCOL_COMPLETE,
  HANDLER_OPENAI_PROTOCOL_CONFIRM_OAUTH_WORKSPACE,
  HANDLER_OPENAI_PROTOCOL_FILL_AUTHORIZATION_LOGIN,
  HANDLER_OPENAI_PROTOCOL_FILL_AUTHORIZATION_REGISTRATION,
  HANDLER_OPENAI_PROTOCOL_FILL_LOGIN_INFORMATION,
  HANDLER_OPENAI_PROTOCOL_FILL_REGISTRATION_INFORMATION,
  HANDLER_OPENAI_PROTOCOL_IDENTITY_AUTHORIZATION,
  HANDLER_OPENAI_PROTOCOL_INITIALIZE,
  HANDLER_OPENAI_PROTOCOL_K12_AUTHORIZATION,
  HANDLER_OPENAI_PROTOCOL_K12_JOIN,
  HANDLER_OPENAI_PROTOCOL_K12_SESSION,
  HANDLER_OPENAI_PROTOCOL_OPEN_REGISTRATION,
  HANDLER_OPENAI_PROTOCOL_PHONE_VERIFICATION,
  HANDLER_OPENAI_PROTOCOL_PLATFORM_CALLBACK_VERIFICATION,
  HANDLER_OPENAI_PROTOCOL_PREPARE_AT,
  HANDLER_OPENAI_PROTOCOL_PRO_PRICE_CHECK,
  HANDLER_OPENAI_PROTOCOL_REFRESH_OAUTH_URL,
  HANDLER_OPENAI_PROTOCOL_REGISTRATION_SUCCESS,
  HANDLER_OPENAI_PROTOCOL_SELECT_AUTHORIZATION_ACCOUNT,
  HANDLER_OPENAI_PROTOCOL_SUBMIT_AUTHORIZATION_EMAIL,
  HANDLER_OPENAI_PROTOCOL_SUBMIT_REGISTRATION_EMAIL,
  HANDLER_OPENAI_PROTOCOL_TEAM_AUTHORIZATION,
  HANDLER_OPENAI_PROTOCOL_TEAM_CREATE_CODEX_TOKEN,
  HANDLER_OPENAI_PROTOCOL_TEAM_JOIN,
  HANDLER_OPENAI_PROTOCOL_TEAM_SESSION,
  HANDLER_OPENAI_PROTOCOL_V2_FILL_LOGIN_INFORMATION,
  HANDLER_OPENAI_PROTOCOL_V2_FILL_REGISTRATION_INFORMATION,
  HANDLER_OPENAI_PROTOCOL_V2_OPEN_REGISTRATION,
  HANDLER_OPENAI_PROTOCOL_V2_REGISTRATION_SUCCESS,
  HANDLER_OPENAI_PROTOCOL_V2_SUBMIT_REGISTRATION_EMAIL,
  HANDLER_OPENAI_SELECT_DEACTIVATED_CHECK_ACCOUNT,
  HANDLER_OPENAI_TARGET_WORKSPACE_PLATFORM_ACCOUNT_RESOLVE,
  MODULE_OPENAI,
  NODE_OPENAI_BROWSER_AT_OPERATIONS_INITIALIZE,
  NODE_OPENAI_BROWSER_AT_OPERATIONS_REGISTRATION_SUCCESS,
  NODE_OPENAI_BROWSER_COMPLETE,
  NODE_OPENAI_BROWSER_CONFIRM_OAUTH_WORKSPACE,
  NODE_OPENAI_BROWSER_FILL_AUTHORIZATION_LOGIN,
  NODE_OPENAI_BROWSER_FILL_AUTHORIZATION_REGISTRATION,
  NODE_OPENAI_BROWSER_FILL_LOGIN_INFORMATION,
  NODE_OPENAI_BROWSER_FILL_REGISTRATION_INFORMATION,
  NODE_OPENAI_BROWSER_IDENTITY_AUTHORIZATION,
  NODE_OPENAI_BROWSER_INITIALIZE,
  NODE_OPENAI_BROWSER_K12_AUTHORIZATION,
  NODE_OPENAI_BROWSER_K12_JOIN,
  NODE_OPENAI_BROWSER_K12_SESSION,
  NODE_OPENAI_BROWSER_OPEN_REGISTRATION,
  NODE_OPENAI_BROWSER_PHONE_VERIFICATION,
  NODE_OPENAI_BROWSER_PLATFORM_CALLBACK_VERIFICATION,
  NODE_OPENAI_BROWSER_PREPARE_AT,
  NODE_OPENAI_BROWSER_REFRESH_OAUTH_URL,
  NODE_OPENAI_BROWSER_REGISTRATION_SUCCESS,
  NODE_OPENAI_BROWSER_SELECT_AUTHORIZATION_ACCOUNT,
  NODE_OPENAI_BROWSER_SUBMIT_AUTHORIZATION_EMAIL,
  NODE_OPENAI_BROWSER_SUBMIT_REGISTRATION_EMAIL,
  NODE_OPENAI_BROWSER_TEAM_AUTHORIZATION,
  NODE_OPENAI_BROWSER_TEAM_CREATE_CODEX_TOKEN,
  NODE_OPENAI_BROWSER_TEAM_JOIN,
  NODE_OPENAI_BROWSER_TEAM_SESSION,
  NODE_OPENAI_CHECK_ACCESS_DEACTIVATED_MAIL,
  NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS,
  NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_COMPLETE,
  NODE_OPENAI_DEACTIVATED_CHECK_COMPLETE,
  NODE_OPENAI_EXTRACT_SHORT_LINK,
  NODE_OPENAI_FREE_REFRESH_DAYS,
  NODE_OPENAI_PAYPAL_AUTHORIZE,
  NODE_OPENAI_PAYPAL_BOOTSTRAP,
  NODE_OPENAI_PAYPAL_EXTRACT_LINK,
  NODE_OPENAI_PAYPAL_GENERATE_STRIPE_LINK,
  NODE_OPENAI_PAYPAL_PHONE_VERIFICATION,
  NODE_OPENAI_PAYPAL_PREPARE_LINK_PROXY,
  NODE_OPENAI_PAYPAL_RETURN,
  NODE_OPENAI_PAYPAL_SIGNUP,
  NODE_OPENAI_PAYPAL_VERIFY,
  NODE_OPENAI_PLATFORM_ACCOUNT_PROCESSING,
  NODE_OPENAI_PREPARE_LINK_PROXY,
  NODE_OPENAI_PROTOCOL_AT_OPERATIONS_INITIALIZE,
  NODE_OPENAI_PROTOCOL_AT_OPERATIONS_REGISTRATION_SUCCESS,
  NODE_OPENAI_PROTOCOL_COMPLETE,
  NODE_OPENAI_PROTOCOL_CONFIRM_OAUTH_WORKSPACE,
  NODE_OPENAI_PROTOCOL_FILL_AUTHORIZATION_LOGIN,
  NODE_OPENAI_PROTOCOL_FILL_AUTHORIZATION_REGISTRATION,
  NODE_OPENAI_PROTOCOL_FILL_LOGIN_INFORMATION,
  NODE_OPENAI_PROTOCOL_FILL_REGISTRATION_INFORMATION,
  NODE_OPENAI_PROTOCOL_IDENTITY_AUTHORIZATION,
  NODE_OPENAI_PROTOCOL_INITIALIZE,
  NODE_OPENAI_PROTOCOL_K12_AUTHORIZATION,
  NODE_OPENAI_PROTOCOL_K12_JOIN,
  NODE_OPENAI_PROTOCOL_K12_SESSION,
  NODE_OPENAI_PROTOCOL_OPEN_REGISTRATION,
  NODE_OPENAI_PROTOCOL_PHONE_VERIFICATION,
  NODE_OPENAI_PROTOCOL_PLATFORM_CALLBACK_VERIFICATION,
  NODE_OPENAI_PROTOCOL_PREPARE_AT,
  NODE_OPENAI_PROTOCOL_PRO_PRICE_CHECK,
  NODE_OPENAI_PROTOCOL_REFRESH_OAUTH_URL,
  NODE_OPENAI_PROTOCOL_REGISTRATION_SUCCESS,
  NODE_OPENAI_PROTOCOL_SELECT_AUTHORIZATION_ACCOUNT,
  NODE_OPENAI_PROTOCOL_SUBMIT_AUTHORIZATION_EMAIL,
  NODE_OPENAI_PROTOCOL_SUBMIT_REGISTRATION_EMAIL,
  NODE_OPENAI_PROTOCOL_TEAM_AUTHORIZATION,
  NODE_OPENAI_PROTOCOL_TEAM_CREATE_CODEX_TOKEN,
  NODE_OPENAI_PROTOCOL_TEAM_JOIN,
  NODE_OPENAI_PROTOCOL_TEAM_SESSION,
  NODE_OPENAI_PROTOCOL_V2_FILL_LOGIN_INFORMATION,
  NODE_OPENAI_PROTOCOL_V2_FILL_REGISTRATION_INFORMATION,
  NODE_OPENAI_PROTOCOL_V2_OPEN_REGISTRATION,
  NODE_OPENAI_PROTOCOL_V2_REGISTRATION_SUCCESS,
  NODE_OPENAI_PROTOCOL_V2_SUBMIT_REGISTRATION_EMAIL,
  NODE_OPENAI_SELECT_DEACTIVATED_CHECK_ACCOUNT,
  NODE_OPENAI_TARGET_WORKSPACE_PLATFORM_ACCOUNT_RESOLVE,
  OPENAI_EXECUTION_RANGE_AUTHORIZATION_ONLY,
  OPENAI_EXECUTION_RANGE_FULL,
  OPENAI_EXECUTION_RANGE_IDENTITY_AUTHORIZATION,
  OPENAI_EXECUTION_RANGE_PAYPAL_FULL,
  OPENAI_EXECUTION_RANGE_PAYPAL_STRIPE_LINK,
  OPENAI_EXECUTION_RANGE_REGISTRATION_ONLY,
  OPENAI_EXECUTION_RANGE_REGISTRATION_PRO_PRICE,
  OPENAI_EXECUTION_RANGE_SHORT_LINK,
  OPENAI_EXECUTION_RANGE_TEAM_AUTHORIZATION,
  OPENAI_EXECUTION_RANGE_UPDATE_FREE_REFRESH_DAYS,
  OPENAI_SIGNAL_ACCOUNT_REGISTERED,
  OPENAI_SIGNAL_AT_INVALID,
  OPENAI_SIGNAL_AT_READY,
  OPENAI_SIGNAL_AUTHORIZATION_EMAIL_REQUIRED,
  OPENAI_SIGNAL_AUTHORIZATION_LOGIN_REQUIRED,
  OPENAI_SIGNAL_AUTHORIZATION_REGISTRATION_REQUIRED,
  OPENAI_SIGNAL_LINK_RETRY,
  OPENAI_SIGNAL_NO_DEACTIVATED_CHECK_ACCOUNT,
  OPENAI_SIGNAL_OAUTH_SESSION_INVALID,
  OPENAI_SIGNAL_OAUTH_WORKSPACE_CYCLE_DETECTED,
  OPENAI_SIGNAL_OAUTH_WORKSPACE_REQUIRED,
  OPENAI_SIGNAL_PAYPAL_PAYMENT_SKIPPED,
  OPENAI_SIGNAL_PAYPAL_RELOGIN,
  OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED,
  OPENAI_SIGNAL_PLATFORM_ACCOUNT_STATE_READY,
  OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING,
  OPENAI_SIGNAL_REGISTRATION_NOT_REQUIRED,
  OPENAI_SIGNAL_REGISTRATION_SESSION_INVALID,
  WORKFLOW_OPENAI_AT_OPERATIONS,
  WORKFLOW_OPENAI_AT_OPERATIONS_BROWSER,
  WORKFLOW_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS,
  WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK,
  WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION,
  WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_BROWSER,
  WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_V2,
  openAIExecutionRangeSpecFor,
} from './contract.ts';

function runInfoMetricsForStatistics(statistics: Array<{ code: string; label: string }>) {
  const iconFor = (code: string) =>
    code === 'success' || code === 'failure' || code === 'exception' || code === 'second_factor' ? code : 'stat';
  return [
    ...statistics.map((s) => ({
      code: `stat_${s.code}`,
      label: s.label,
      icon: iconFor(s.code),
      value: 'stat',
      statCode: s.code,
    })),
    { code: 'completed', label: '完成数', icon: 'complete', value: 'completed' },
    { code: 'threads', label: '当前运行线程', icon: 'threads', value: 'threads', visibility: 'concurrent' },
    { code: 'average', label: '平均耗时', icon: 'average', value: 'average' },
  ];
}

function nodeIDsBetween(nodeIDs: string[], fromNode: string, toNode: string): string[] {
  const out: string[] = [];
  let record = false;
  for (const id of nodeIDs) {
    if (id === fromNode) {
      record = true;
      continue;
    }
    if (id === toNode) {
      return out;
    }
    if (record) {
      out.push(id);
    }
  }
  return out;
}

function nodeIDsFrom(nodeIDs: string[], fromNode: string, toNode: string): string[] {
  const out: string[] = [];
  let record = false;
  for (const id of nodeIDs) {
    if (id === fromNode) {
      record = true;
    }
    if (record) {
      out.push(id);
    }
    if (record && id === toNode) {
      return out;
    }
  }
  return out;
}

// --- Registration Authorization Workflows ---

interface RegAuthNodeSet {
  initialize: string;
  openRegistration: string;
  submitRegistrationEmail: string;
  fillLoginInformation: string;
  fillRegistrationInformation: string;
  registrationSuccess: string;
  refreshOAuthURL: string;
  selectAuthorizationAccount: string;
  submitAuthorizationEmail: string;
  fillAuthorizationLogin: string;
  fillAuthorizationRegistration: string;
  phoneVerification: string;
  confirmOAuthWorkspace: string;
  platformCallbackVerification: string;
  proPriceCheck?: string;
  platformAccountProcessing: string;
  complete: string;
}

function protocolRegAuthNodeSet(): RegAuthNodeSet {
  return {
    initialize: NODE_OPENAI_PROTOCOL_INITIALIZE,
    openRegistration: NODE_OPENAI_PROTOCOL_OPEN_REGISTRATION,
    submitRegistrationEmail: NODE_OPENAI_PROTOCOL_SUBMIT_REGISTRATION_EMAIL,
    fillLoginInformation: NODE_OPENAI_PROTOCOL_FILL_LOGIN_INFORMATION,
    fillRegistrationInformation: NODE_OPENAI_PROTOCOL_FILL_REGISTRATION_INFORMATION,
    registrationSuccess: NODE_OPENAI_PROTOCOL_REGISTRATION_SUCCESS,
    refreshOAuthURL: NODE_OPENAI_PROTOCOL_REFRESH_OAUTH_URL,
    selectAuthorizationAccount: NODE_OPENAI_PROTOCOL_SELECT_AUTHORIZATION_ACCOUNT,
    submitAuthorizationEmail: NODE_OPENAI_PROTOCOL_SUBMIT_AUTHORIZATION_EMAIL,
    fillAuthorizationLogin: NODE_OPENAI_PROTOCOL_FILL_AUTHORIZATION_LOGIN,
    fillAuthorizationRegistration: NODE_OPENAI_PROTOCOL_FILL_AUTHORIZATION_REGISTRATION,
    phoneVerification: NODE_OPENAI_PROTOCOL_PHONE_VERIFICATION,
    confirmOAuthWorkspace: NODE_OPENAI_PROTOCOL_CONFIRM_OAUTH_WORKSPACE,
    platformCallbackVerification: NODE_OPENAI_PROTOCOL_PLATFORM_CALLBACK_VERIFICATION,
    proPriceCheck: NODE_OPENAI_PROTOCOL_PRO_PRICE_CHECK,
    platformAccountProcessing: NODE_OPENAI_PLATFORM_ACCOUNT_PROCESSING,
    complete: NODE_OPENAI_PROTOCOL_COMPLETE,
  };
}

function protocolV2RegAuthNodeSet(): RegAuthNodeSet {
  return {
    ...protocolRegAuthNodeSet(),
    openRegistration: NODE_OPENAI_PROTOCOL_V2_OPEN_REGISTRATION,
    submitRegistrationEmail: NODE_OPENAI_PROTOCOL_V2_SUBMIT_REGISTRATION_EMAIL,
    fillLoginInformation: NODE_OPENAI_PROTOCOL_V2_FILL_LOGIN_INFORMATION,
    fillRegistrationInformation: NODE_OPENAI_PROTOCOL_V2_FILL_REGISTRATION_INFORMATION,
    registrationSuccess: NODE_OPENAI_PROTOCOL_V2_REGISTRATION_SUCCESS,
  };
}

function browserRegAuthNodeSet(): RegAuthNodeSet {
  return {
    initialize: NODE_OPENAI_BROWSER_INITIALIZE,
    openRegistration: NODE_OPENAI_BROWSER_OPEN_REGISTRATION,
    submitRegistrationEmail: NODE_OPENAI_BROWSER_SUBMIT_REGISTRATION_EMAIL,
    fillLoginInformation: NODE_OPENAI_BROWSER_FILL_LOGIN_INFORMATION,
    fillRegistrationInformation: NODE_OPENAI_BROWSER_FILL_REGISTRATION_INFORMATION,
    registrationSuccess: NODE_OPENAI_BROWSER_REGISTRATION_SUCCESS,
    refreshOAuthURL: NODE_OPENAI_BROWSER_REFRESH_OAUTH_URL,
    selectAuthorizationAccount: NODE_OPENAI_BROWSER_SELECT_AUTHORIZATION_ACCOUNT,
    submitAuthorizationEmail: NODE_OPENAI_BROWSER_SUBMIT_AUTHORIZATION_EMAIL,
    fillAuthorizationLogin: NODE_OPENAI_BROWSER_FILL_AUTHORIZATION_LOGIN,
    fillAuthorizationRegistration: NODE_OPENAI_BROWSER_FILL_AUTHORIZATION_REGISTRATION,
    phoneVerification: NODE_OPENAI_BROWSER_PHONE_VERIFICATION,
    confirmOAuthWorkspace: NODE_OPENAI_BROWSER_CONFIRM_OAUTH_WORKSPACE,
    platformCallbackVerification: NODE_OPENAI_BROWSER_PLATFORM_CALLBACK_VERIFICATION,
    platformAccountProcessing: NODE_OPENAI_PLATFORM_ACCOUNT_PROCESSING,
    complete: NODE_OPENAI_BROWSER_COMPLETE,
  };
}

function regAuthTransitions(nodeIDs: string[], ns: RegAuthNodeSet): FlowTransition[] {
  const failToComplete = (fromNode: string): FlowTransition => ({
    from: fromNode,
    signal: NODE_SIGNAL.FAILED,
    intent: 'failed',
    to: ns.complete,
    skipNodeIds: nodeIDsBetween(nodeIDs, fromNode, ns.complete),
    failFlow: true,
  });
  const postRegReset = [ns.registrationSuccess, ...nodeIDsBetween(nodeIDs, ns.registrationSuccess, ns.complete)];
  const regComplete = (fromNode: string, signal: string): FlowTransition => ({
    from: fromNode,
    signal,
    intent: 'jump',
    to: ns.registrationSuccess,
    skipNodeIds: nodeIDsBetween(nodeIDs, fromNode, ns.registrationSuccess),
    resetNodeIds: postRegReset,
  });
  const regRetry = (fromNode: string, signal: string): FlowTransition => ({
    from: fromNode,
    signal,
    intent: 'retry',
    to: ns.openRegistration,
    resetNodeIds: nodeIDsFrom(nodeIDs, ns.openRegistration, ns.registrationSuccess),
  });
  const oauthInvalidRetry = (fromNode: string): FlowTransition => ({
    from: fromNode,
    signal: OPENAI_SIGNAL_OAUTH_SESSION_INVALID,
    intent: 'retry',
    to: ns.refreshOAuthURL,
    resetNodeIds: nodeIDsFrom(nodeIDs, ns.refreshOAuthURL, ns.platformAccountProcessing),
  });
  const platformReadyJump = (fromNode: string): FlowTransition => ({
    from: fromNode,
    signal: OPENAI_SIGNAL_PLATFORM_ACCOUNT_STATE_READY,
    intent: 'jump',
    to: ns.platformAccountProcessing,
    skipNodeIds: nodeIDsBetween(nodeIDs, fromNode, ns.platformAccountProcessing),
  });

  const edges: FlowTransition[] = [
    // Initialize
    { from: ns.initialize, signal: NODE_SIGNAL.DEFAULT, to: ns.openRegistration },
    regComplete(ns.initialize, OPENAI_SIGNAL_ACCOUNT_REGISTERED),
    failToComplete(ns.initialize),

    // OpenRegistration
    { from: ns.openRegistration, signal: NODE_SIGNAL.DEFAULT, to: ns.submitRegistrationEmail },
    regComplete(ns.openRegistration, OPENAI_SIGNAL_ACCOUNT_REGISTERED),
    {
      from: ns.openRegistration,
      signal: OPENAI_SIGNAL_REGISTRATION_NOT_REQUIRED,
      intent: 'jump',
      to: ns.refreshOAuthURL,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.openRegistration, ns.refreshOAuthURL),
    },
    failToComplete(ns.openRegistration),

    // SubmitRegistrationEmail
    { from: ns.submitRegistrationEmail, signal: NODE_SIGNAL.DEFAULT, to: ns.fillLoginInformation },
    regComplete(ns.submitRegistrationEmail, OPENAI_SIGNAL_ACCOUNT_REGISTERED),
    {
      from: ns.submitRegistrationEmail,
      signal: OPENAI_SIGNAL_REGISTRATION_NOT_REQUIRED,
      intent: 'jump',
      to: ns.refreshOAuthURL,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.submitRegistrationEmail, ns.refreshOAuthURL),
    },
    regRetry(ns.submitRegistrationEmail, OPENAI_SIGNAL_REGISTRATION_SESSION_INVALID),
    failToComplete(ns.submitRegistrationEmail),

    // FillLoginInformation
    { from: ns.fillLoginInformation, signal: NODE_SIGNAL.DEFAULT, to: ns.fillRegistrationInformation },
    regComplete(ns.fillLoginInformation, OPENAI_SIGNAL_ACCOUNT_REGISTERED),
    regComplete(ns.fillLoginInformation, OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED),
    regRetry(ns.fillLoginInformation, OPENAI_SIGNAL_REGISTRATION_SESSION_INVALID),
    failToComplete(ns.fillLoginInformation),

    // FillRegistrationInformation
    { from: ns.fillRegistrationInformation, signal: NODE_SIGNAL.DEFAULT, to: ns.registrationSuccess },
    regComplete(ns.fillRegistrationInformation, OPENAI_SIGNAL_ACCOUNT_REGISTERED),
    regComplete(ns.fillRegistrationInformation, OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED),
    regRetry(ns.fillRegistrationInformation, OPENAI_SIGNAL_REGISTRATION_SESSION_INVALID),
    failToComplete(ns.fillRegistrationInformation),

    // RegistrationSuccess
    { from: ns.registrationSuccess, signal: NODE_SIGNAL.DEFAULT, to: ns.refreshOAuthURL },
    {
      from: ns.registrationSuccess,
      signal: OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED,
      intent: 'jump',
      to: ns.phoneVerification,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.registrationSuccess, ns.phoneVerification),
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.phoneVerification, ns.platformAccountProcessing),
    },
    {
      from: ns.registrationSuccess,
      signal: OPENAI_SIGNAL_OAUTH_WORKSPACE_REQUIRED,
      intent: 'jump',
      to: ns.confirmOAuthWorkspace,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.registrationSuccess, ns.confirmOAuthWorkspace),
    },
    platformReadyJump(ns.registrationSuccess),
    failToComplete(ns.registrationSuccess),

    // RefreshOAuthURL
    { from: ns.refreshOAuthURL, signal: NODE_SIGNAL.DEFAULT, to: ns.selectAuthorizationAccount },
    {
      from: ns.refreshOAuthURL,
      signal: OPENAI_SIGNAL_AUTHORIZATION_EMAIL_REQUIRED,
      intent: 'jump',
      to: ns.submitAuthorizationEmail,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.refreshOAuthURL, ns.submitAuthorizationEmail),
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.submitAuthorizationEmail, ns.platformAccountProcessing),
    },
    {
      from: ns.refreshOAuthURL,
      signal: OPENAI_SIGNAL_AUTHORIZATION_LOGIN_REQUIRED,
      intent: 'jump',
      to: ns.fillAuthorizationLogin,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.refreshOAuthURL, ns.fillAuthorizationLogin),
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.fillAuthorizationLogin, ns.platformAccountProcessing),
    },
    {
      from: ns.refreshOAuthURL,
      signal: OPENAI_SIGNAL_AUTHORIZATION_REGISTRATION_REQUIRED,
      intent: 'jump',
      to: ns.fillAuthorizationRegistration,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.refreshOAuthURL, ns.fillAuthorizationRegistration),
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.fillAuthorizationRegistration, ns.platformAccountProcessing),
    },
    {
      from: ns.refreshOAuthURL,
      signal: OPENAI_SIGNAL_OAUTH_WORKSPACE_REQUIRED,
      intent: 'jump',
      to: ns.confirmOAuthWorkspace,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.refreshOAuthURL, ns.confirmOAuthWorkspace),
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.confirmOAuthWorkspace, ns.platformAccountProcessing),
    },
    {
      from: ns.refreshOAuthURL,
      signal: OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING,
      intent: 'jump',
      to: ns.platformCallbackVerification,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.refreshOAuthURL, ns.platformCallbackVerification),
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.platformCallbackVerification, ns.platformAccountProcessing),
    },
    {
      from: ns.refreshOAuthURL,
      signal: OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED,
      intent: 'jump',
      to: ns.phoneVerification,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.refreshOAuthURL, ns.phoneVerification),
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.phoneVerification, ns.platformAccountProcessing),
    },
    oauthInvalidRetry(ns.refreshOAuthURL),
    platformReadyJump(ns.refreshOAuthURL),
    failToComplete(ns.refreshOAuthURL),

    // SelectAuthorizationAccount
    { from: ns.selectAuthorizationAccount, signal: NODE_SIGNAL.DEFAULT, to: ns.submitAuthorizationEmail },
    {
      from: ns.selectAuthorizationAccount,
      signal: OPENAI_SIGNAL_AUTHORIZATION_EMAIL_REQUIRED,
      intent: 'jump',
      to: ns.submitAuthorizationEmail,
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.submitAuthorizationEmail, ns.platformAccountProcessing),
    },
    {
      from: ns.selectAuthorizationAccount,
      signal: OPENAI_SIGNAL_OAUTH_WORKSPACE_REQUIRED,
      intent: 'jump',
      to: ns.confirmOAuthWorkspace,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.selectAuthorizationAccount, ns.confirmOAuthWorkspace),
    },
    {
      from: ns.selectAuthorizationAccount,
      signal: OPENAI_SIGNAL_AUTHORIZATION_LOGIN_REQUIRED,
      intent: 'jump',
      to: ns.fillAuthorizationLogin,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.selectAuthorizationAccount, ns.fillAuthorizationLogin),
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.fillAuthorizationLogin, ns.platformAccountProcessing),
    },
    {
      from: ns.selectAuthorizationAccount,
      signal: OPENAI_SIGNAL_AUTHORIZATION_REGISTRATION_REQUIRED,
      intent: 'jump',
      to: ns.fillAuthorizationRegistration,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.selectAuthorizationAccount, ns.fillAuthorizationRegistration),
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.fillAuthorizationRegistration, ns.platformAccountProcessing),
    },
    {
      from: ns.selectAuthorizationAccount,
      signal: OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING,
      intent: 'jump',
      to: ns.platformCallbackVerification,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.selectAuthorizationAccount, ns.platformCallbackVerification),
    },
    {
      from: ns.selectAuthorizationAccount,
      signal: OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED,
      intent: 'jump',
      to: ns.phoneVerification,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.selectAuthorizationAccount, ns.phoneVerification),
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.phoneVerification, ns.platformAccountProcessing),
    },
    oauthInvalidRetry(ns.selectAuthorizationAccount),
    platformReadyJump(ns.selectAuthorizationAccount),
    failToComplete(ns.selectAuthorizationAccount),

    // SubmitAuthorizationEmail
    {
      from: ns.submitAuthorizationEmail,
      signal: OPENAI_SIGNAL_AUTHORIZATION_LOGIN_REQUIRED,
      intent: 'jump',
      to: ns.fillAuthorizationLogin,
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.fillAuthorizationLogin, ns.platformAccountProcessing),
    },
    {
      from: ns.submitAuthorizationEmail,
      signal: OPENAI_SIGNAL_OAUTH_WORKSPACE_REQUIRED,
      intent: 'jump',
      to: ns.confirmOAuthWorkspace,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.submitAuthorizationEmail, ns.confirmOAuthWorkspace),
    },
    {
      from: ns.submitAuthorizationEmail,
      signal: OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING,
      intent: 'jump',
      to: ns.platformCallbackVerification,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.submitAuthorizationEmail, ns.platformCallbackVerification),
    },
    {
      from: ns.submitAuthorizationEmail,
      signal: OPENAI_SIGNAL_AUTHORIZATION_REGISTRATION_REQUIRED,
      intent: 'jump',
      to: ns.fillAuthorizationRegistration,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.submitAuthorizationEmail, ns.fillAuthorizationRegistration),
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.fillAuthorizationRegistration, ns.platformAccountProcessing),
    },
    {
      from: ns.submitAuthorizationEmail,
      signal: OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED,
      intent: 'jump',
      to: ns.phoneVerification,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.submitAuthorizationEmail, ns.phoneVerification),
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.phoneVerification, ns.platformAccountProcessing),
    },
    oauthInvalidRetry(ns.submitAuthorizationEmail),
    platformReadyJump(ns.submitAuthorizationEmail),
    failToComplete(ns.submitAuthorizationEmail),

    // FillAuthorizationLogin
    {
      from: ns.fillAuthorizationLogin,
      signal: OPENAI_SIGNAL_OAUTH_WORKSPACE_REQUIRED,
      intent: 'jump',
      to: ns.confirmOAuthWorkspace,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.fillAuthorizationLogin, ns.confirmOAuthWorkspace),
    },
    {
      from: ns.fillAuthorizationLogin,
      signal: OPENAI_SIGNAL_AUTHORIZATION_REGISTRATION_REQUIRED,
      intent: 'jump',
      to: ns.fillAuthorizationRegistration,
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.fillAuthorizationRegistration, ns.platformAccountProcessing),
    },
    {
      from: ns.fillAuthorizationLogin,
      signal: OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING,
      intent: 'jump',
      to: ns.platformCallbackVerification,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.fillAuthorizationLogin, ns.platformCallbackVerification),
    },
    {
      from: ns.fillAuthorizationLogin,
      signal: OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED,
      intent: 'jump',
      to: ns.phoneVerification,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.fillAuthorizationLogin, ns.phoneVerification),
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.phoneVerification, ns.platformAccountProcessing),
    },
    oauthInvalidRetry(ns.fillAuthorizationLogin),
    platformReadyJump(ns.fillAuthorizationLogin),
    failToComplete(ns.fillAuthorizationLogin),

    // FillAuthorizationRegistration
    {
      from: ns.fillAuthorizationRegistration,
      signal: OPENAI_SIGNAL_OAUTH_WORKSPACE_REQUIRED,
      intent: 'jump',
      to: ns.confirmOAuthWorkspace,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.fillAuthorizationRegistration, ns.confirmOAuthWorkspace),
    },
    {
      from: ns.fillAuthorizationRegistration,
      signal: OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING,
      intent: 'jump',
      to: ns.platformCallbackVerification,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.fillAuthorizationRegistration, ns.platformCallbackVerification),
    },
    {
      from: ns.fillAuthorizationRegistration,
      signal: OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED,
      intent: 'jump',
      to: ns.phoneVerification,
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.phoneVerification, ns.platformAccountProcessing),
    },
    oauthInvalidRetry(ns.fillAuthorizationRegistration),
    platformReadyJump(ns.fillAuthorizationRegistration),
    failToComplete(ns.fillAuthorizationRegistration),

    // PhoneVerification
    { from: ns.phoneVerification, signal: NODE_SIGNAL.DEFAULT, to: ns.confirmOAuthWorkspace },
    { from: ns.phoneVerification, signal: OPENAI_SIGNAL_ACCOUNT_REGISTERED, intent: 'jump', to: ns.registrationSuccess },
    {
      from: ns.phoneVerification,
      signal: OPENAI_SIGNAL_AUTHORIZATION_LOGIN_REQUIRED,
      intent: 'jump',
      to: ns.fillAuthorizationLogin,
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.fillAuthorizationLogin, ns.platformAccountProcessing),
    },
    {
      from: ns.phoneVerification,
      signal: OPENAI_SIGNAL_AUTHORIZATION_REGISTRATION_REQUIRED,
      intent: 'jump',
      to: ns.fillAuthorizationRegistration,
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.fillAuthorizationRegistration, ns.platformAccountProcessing),
    },
    {
      from: ns.phoneVerification,
      signal: OPENAI_SIGNAL_OAUTH_WORKSPACE_REQUIRED,
      intent: 'jump',
      to: ns.confirmOAuthWorkspace,
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.confirmOAuthWorkspace, ns.platformAccountProcessing),
    },
    {
      from: ns.phoneVerification,
      signal: OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING,
      intent: 'jump',
      to: ns.platformCallbackVerification,
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.platformCallbackVerification, ns.platformAccountProcessing),
    },
    oauthInvalidRetry(ns.phoneVerification),
    platformReadyJump(ns.phoneVerification),
    regRetry(ns.phoneVerification, OPENAI_SIGNAL_REGISTRATION_SESSION_INVALID),
    failToComplete(ns.phoneVerification),

    // ConfirmOAuthWorkspace
    { from: ns.confirmOAuthWorkspace, signal: NODE_SIGNAL.DEFAULT, to: ns.platformCallbackVerification },
    {
      from: ns.confirmOAuthWorkspace,
      signal: OPENAI_SIGNAL_PLATFORM_CALLBACK_PENDING,
      intent: 'jump',
      to: ns.platformCallbackVerification,
    },
    oauthInvalidRetry(ns.confirmOAuthWorkspace),
    platformReadyJump(ns.confirmOAuthWorkspace),
    failToComplete(ns.confirmOAuthWorkspace),

    // PlatformCallbackVerification
    { from: ns.platformCallbackVerification, signal: NODE_SIGNAL.DEFAULT, to: ns.platformAccountProcessing },
    {
      from: ns.platformCallbackVerification,
      signal: OPENAI_SIGNAL_OAUTH_WORKSPACE_CYCLE_DETECTED,
      intent: 'retry',
      to: ns.refreshOAuthURL,
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.refreshOAuthURL, ns.platformAccountProcessing),
    },
    oauthInvalidRetry(ns.platformCallbackVerification),
    failToComplete(ns.platformCallbackVerification),

    // PlatformAccountProcessing
    { from: ns.platformAccountProcessing, signal: NODE_SIGNAL.DEFAULT, to: ns.complete },
    { from: ns.platformAccountProcessing, signal: NODE_SIGNAL.FAILED, to: ns.complete, failFlow: true },

    // Complete
    { from: ns.complete, signal: NODE_SIGNAL.DEFAULT, endFlow: true },
    { from: ns.complete, signal: NODE_SIGNAL.FAILED, endFlow: true, failFlow: true },
  ];

  if (ns.proPriceCheck) {
    edges.push(
      { from: ns.proPriceCheck, signal: NODE_SIGNAL.DEFAULT, to: ns.platformAccountProcessing },
      failToComplete(ns.proPriceCheck),
    );
  }
  return workflowTransitions(edges);
}

function regAuthExecutionRanges(ns: RegAuthNodeSet): FlowExecutionRange[] {
  const regNodes = [
    ns.openRegistration,
    ns.submitRegistrationEmail,
    ns.fillLoginInformation,
    ns.fillRegistrationInformation,
    ns.registrationSuccess,
  ];
  const regOnlyNodes = [...regNodes, ns.platformAccountProcessing];
  const authNodes = [
    ns.refreshOAuthURL,
    ns.selectAuthorizationAccount,
    ns.submitAuthorizationEmail,
    ns.fillAuthorizationLogin,
    ns.fillAuthorizationRegistration,
    ns.phoneVerification,
    ns.confirmOAuthWorkspace,
    ns.platformCallbackVerification,
    ns.platformAccountProcessing,
  ];
  const labelOf = (id: string) => {
    const spec = openAIExecutionRangeSpecFor(id);
    if (!spec) throw new Error(`unsupported OpenAI execution range option: ${id}`);
    return spec.label;
  };
  const ranges: FlowExecutionRange[] = [
    { id: OPENAI_EXECUTION_RANGE_FULL, label: labelOf(OPENAI_EXECUTION_RANGE_FULL), nodeIds: [...regNodes, ...authNodes] },
    { id: OPENAI_EXECUTION_RANGE_AUTHORIZATION_ONLY, label: labelOf(OPENAI_EXECUTION_RANGE_AUTHORIZATION_ONLY), nodeIds: authNodes },
    { id: OPENAI_EXECUTION_RANGE_REGISTRATION_ONLY, label: labelOf(OPENAI_EXECUTION_RANGE_REGISTRATION_ONLY), nodeIds: regOnlyNodes },
  ];
  if (ns.proPriceCheck) {
    ranges.push({
      id: OPENAI_EXECUTION_RANGE_REGISTRATION_PRO_PRICE,
      label: labelOf(OPENAI_EXECUTION_RANGE_REGISTRATION_PRO_PRICE),
      nodeIds: [...regNodes, ns.proPriceCheck, ns.platformAccountProcessing],
    });
  }
  return ranges;
}

function buildRegAuthWorkflow(
  executionKind: WorkflowExecutionKind,
  workflow: string,
  nodes: TaskFlowNodeRef[],
  ns: RegAuthNodeSet,
): WorkflowDefinition {
  const statistics = [
    { code: 'success', label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: 'failure', label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const nodeIDs = nodes.map((n) => n.id);
  return {
    id: workflow,
    moduleId: MODULE_OPENAI,
    name: workflow,
    executionKind,
    webSessionPersistenceModes: ['task', 'account'],
    nodes,
    lifecycle: {
      initializeNodeId: ns.initialize,
      finalizeNodeId: ns.complete,
    },
    transitions: regAuthTransitions(nodeIDs, ns),
    executionRanges: regAuthExecutionRanges(ns),
    runStatistics: statistics,
    runSummary: {
      template: '封禁:{banned}，限流:{rateLimited}',
      includePhoneVerification: true,
    },
    runInfo: runInfoMetricsForStatistics(statistics),
    runPolicy: {
      progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.REPLACE_BY_SLOT,
      progressLogScope: PROGRESS_LOG_SCOPE.NODE_RUN,
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
    },
  };
}

// --- AT Operations Workflows ---

interface ATOpsNodeSet {
  initialize: string;
  openRegistration: string;
  submitRegistrationEmail: string;
  fillLoginInformation: string;
  fillRegistrationInformation: string;
  registrationSuccess: string;
  phoneVerification: string;
  prepareAT: string;
  k12Join: string;
  k12Session: string;
  k12Authorization: string;
  targetWorkspacePlatformAccountResolve: string;
  teamJoin: string;
  teamSession: string;
  teamCreateCodexToken: string;
  teamAuthorization: string;
  identityAuthorization: string;
  freeRefreshDays: string;
  prepareLinkProxy: string;
  extractShortLink: string;
  payPalPrepareLinkProxy?: string;
  payPalGenerateStripeLink?: string;
  payPalExtractLink?: string;
  payPalBootstrap?: string;
  payPalPhoneVerification?: string;
  payPalSignup?: string;
  payPalAuthorize?: string;
  payPalReturn?: string;
  payPalVerify?: string;
  platformAccountProcessing: string;
  complete: string;
}

function protocolATOpsNodeSet(): ATOpsNodeSet {
  return {
    initialize: NODE_OPENAI_PROTOCOL_AT_OPERATIONS_INITIALIZE,
    openRegistration: NODE_OPENAI_PROTOCOL_OPEN_REGISTRATION,
    submitRegistrationEmail: NODE_OPENAI_PROTOCOL_SUBMIT_REGISTRATION_EMAIL,
    fillLoginInformation: NODE_OPENAI_PROTOCOL_FILL_LOGIN_INFORMATION,
    fillRegistrationInformation: NODE_OPENAI_PROTOCOL_FILL_REGISTRATION_INFORMATION,
    registrationSuccess: NODE_OPENAI_PROTOCOL_AT_OPERATIONS_REGISTRATION_SUCCESS,
    phoneVerification: NODE_OPENAI_PROTOCOL_PHONE_VERIFICATION,
    prepareAT: NODE_OPENAI_PROTOCOL_PREPARE_AT,
    k12Join: NODE_OPENAI_PROTOCOL_K12_JOIN,
    k12Session: NODE_OPENAI_PROTOCOL_K12_SESSION,
    k12Authorization: NODE_OPENAI_PROTOCOL_K12_AUTHORIZATION,
    targetWorkspacePlatformAccountResolve: NODE_OPENAI_TARGET_WORKSPACE_PLATFORM_ACCOUNT_RESOLVE,
    teamJoin: NODE_OPENAI_PROTOCOL_TEAM_JOIN,
    teamSession: NODE_OPENAI_PROTOCOL_TEAM_SESSION,
    teamCreateCodexToken: NODE_OPENAI_PROTOCOL_TEAM_CREATE_CODEX_TOKEN,
    teamAuthorization: NODE_OPENAI_PROTOCOL_TEAM_AUTHORIZATION,
    identityAuthorization: NODE_OPENAI_PROTOCOL_IDENTITY_AUTHORIZATION,
    freeRefreshDays: NODE_OPENAI_FREE_REFRESH_DAYS,
    prepareLinkProxy: NODE_OPENAI_PREPARE_LINK_PROXY,
    extractShortLink: NODE_OPENAI_EXTRACT_SHORT_LINK,
    payPalPrepareLinkProxy: NODE_OPENAI_PAYPAL_PREPARE_LINK_PROXY,
    payPalGenerateStripeLink: NODE_OPENAI_PAYPAL_GENERATE_STRIPE_LINK,
    payPalExtractLink: NODE_OPENAI_PAYPAL_EXTRACT_LINK,
    payPalBootstrap: NODE_OPENAI_PAYPAL_BOOTSTRAP,
    payPalPhoneVerification: NODE_OPENAI_PAYPAL_PHONE_VERIFICATION,
    payPalSignup: NODE_OPENAI_PAYPAL_SIGNUP,
    payPalAuthorize: NODE_OPENAI_PAYPAL_AUTHORIZE,
    payPalReturn: NODE_OPENAI_PAYPAL_RETURN,
    payPalVerify: NODE_OPENAI_PAYPAL_VERIFY,
    platformAccountProcessing: NODE_OPENAI_PLATFORM_ACCOUNT_PROCESSING,
    complete: NODE_OPENAI_PROTOCOL_COMPLETE,
  };
}

function browserATOpsNodeSet(): ATOpsNodeSet {
  return {
    initialize: NODE_OPENAI_BROWSER_AT_OPERATIONS_INITIALIZE,
    openRegistration: NODE_OPENAI_BROWSER_OPEN_REGISTRATION,
    submitRegistrationEmail: NODE_OPENAI_BROWSER_SUBMIT_REGISTRATION_EMAIL,
    fillLoginInformation: NODE_OPENAI_BROWSER_FILL_LOGIN_INFORMATION,
    fillRegistrationInformation: NODE_OPENAI_BROWSER_FILL_REGISTRATION_INFORMATION,
    registrationSuccess: NODE_OPENAI_BROWSER_AT_OPERATIONS_REGISTRATION_SUCCESS,
    phoneVerification: NODE_OPENAI_BROWSER_PHONE_VERIFICATION,
    prepareAT: NODE_OPENAI_BROWSER_PREPARE_AT,
    k12Join: NODE_OPENAI_BROWSER_K12_JOIN,
    k12Session: NODE_OPENAI_BROWSER_K12_SESSION,
    k12Authorization: NODE_OPENAI_BROWSER_K12_AUTHORIZATION,
    targetWorkspacePlatformAccountResolve: NODE_OPENAI_TARGET_WORKSPACE_PLATFORM_ACCOUNT_RESOLVE,
    teamJoin: NODE_OPENAI_BROWSER_TEAM_JOIN,
    teamSession: NODE_OPENAI_BROWSER_TEAM_SESSION,
    teamCreateCodexToken: NODE_OPENAI_BROWSER_TEAM_CREATE_CODEX_TOKEN,
    teamAuthorization: NODE_OPENAI_BROWSER_TEAM_AUTHORIZATION,
    identityAuthorization: NODE_OPENAI_BROWSER_IDENTITY_AUTHORIZATION,
    freeRefreshDays: NODE_OPENAI_FREE_REFRESH_DAYS,
    prepareLinkProxy: NODE_OPENAI_PREPARE_LINK_PROXY,
    extractShortLink: NODE_OPENAI_EXTRACT_SHORT_LINK,
    platformAccountProcessing: NODE_OPENAI_PLATFORM_ACCOUNT_PROCESSING,
    complete: NODE_OPENAI_BROWSER_COMPLETE,
  };
}

function atOpsTransitions(nodeIDs: string[], ns: ATOpsNodeSet): FlowTransition[] {
  const hasPayPal = Boolean(ns.payPalGenerateStripeLink);
  const failToComplete = (fromNode: string): FlowTransition => ({
    from: fromNode,
    signal: NODE_SIGNAL.FAILED,
    intent: 'failed',
    to: ns.complete,
    skipNodeIds: nodeIDsBetween(nodeIDs, fromNode, ns.complete),
    failFlow: true,
  });
  const postRegReset = [ns.registrationSuccess, ...nodeIDsBetween(nodeIDs, ns.registrationSuccess, ns.complete)];
  const regComplete = (fromNode: string, signal: string): FlowTransition => ({
    from: fromNode,
    signal,
    intent: 'jump',
    to: ns.registrationSuccess,
    skipNodeIds: nodeIDsBetween(nodeIDs, fromNode, ns.registrationSuccess),
    resetNodeIds: postRegReset,
  });
  const regRetry = (fromNode: string, signal: string): FlowTransition => ({
    from: fromNode,
    signal,
    intent: 'retry',
    to: ns.openRegistration,
    resetNodeIds: nodeIDsFrom(nodeIDs, ns.openRegistration, ns.registrationSuccess),
  });

  const edges: FlowTransition[] = [
    // Initialize
    { from: ns.initialize, signal: NODE_SIGNAL.DEFAULT, to: ns.openRegistration },
    regComplete(ns.initialize, OPENAI_SIGNAL_ACCOUNT_REGISTERED),
    {
      from: ns.initialize,
      signal: OPENAI_SIGNAL_AT_READY,
      intent: 'jump',
      to: ns.prepareAT,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.initialize, ns.prepareAT),
    },
    failToComplete(ns.initialize),

    // OpenRegistration
    { from: ns.openRegistration, signal: NODE_SIGNAL.DEFAULT, to: ns.submitRegistrationEmail },
    regComplete(ns.openRegistration, OPENAI_SIGNAL_ACCOUNT_REGISTERED),
    failToComplete(ns.openRegistration),

    // SubmitRegistrationEmail
    { from: ns.submitRegistrationEmail, signal: NODE_SIGNAL.DEFAULT, to: ns.fillLoginInformation },
    regComplete(ns.submitRegistrationEmail, OPENAI_SIGNAL_ACCOUNT_REGISTERED),
    regRetry(ns.submitRegistrationEmail, OPENAI_SIGNAL_REGISTRATION_SESSION_INVALID),
    failToComplete(ns.submitRegistrationEmail),

    // FillLoginInformation
    { from: ns.fillLoginInformation, signal: NODE_SIGNAL.DEFAULT, to: ns.fillRegistrationInformation },
    regComplete(ns.fillLoginInformation, OPENAI_SIGNAL_ACCOUNT_REGISTERED),
    regComplete(ns.fillLoginInformation, OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED),
    regRetry(ns.fillLoginInformation, OPENAI_SIGNAL_REGISTRATION_SESSION_INVALID),
    failToComplete(ns.fillLoginInformation),

    // FillRegistrationInformation
    { from: ns.fillRegistrationInformation, signal: NODE_SIGNAL.DEFAULT, to: ns.registrationSuccess },
    regComplete(ns.fillRegistrationInformation, OPENAI_SIGNAL_ACCOUNT_REGISTERED),
    regComplete(ns.fillRegistrationInformation, OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED),
    regRetry(ns.fillRegistrationInformation, OPENAI_SIGNAL_REGISTRATION_SESSION_INVALID),
    failToComplete(ns.fillRegistrationInformation),

    // RegistrationSuccess
    { from: ns.registrationSuccess, signal: NODE_SIGNAL.DEFAULT, to: ns.prepareAT },
    {
      from: ns.registrationSuccess,
      signal: OPENAI_SIGNAL_PLATFORM_ACCOUNT_STATE_READY,
      intent: 'jump',
      to: ns.platformAccountProcessing,
      skipNodeIds: nodeIDsBetween(nodeIDs, ns.registrationSuccess, ns.platformAccountProcessing),
    },
    failToComplete(ns.registrationSuccess),

    // PrepareAT & K12 & Team & Identity & FreeRefreshDays & ShortLink
    { from: ns.prepareAT, signal: NODE_SIGNAL.DEFAULT, to: ns.k12Join },
    failToComplete(ns.prepareAT),

    { from: ns.k12Join, signal: NODE_SIGNAL.DEFAULT, to: ns.k12Session },
    failToComplete(ns.k12Join),

    { from: ns.k12Session, signal: NODE_SIGNAL.DEFAULT, to: ns.k12Authorization },
    failToComplete(ns.k12Session),

    { from: ns.k12Authorization, signal: NODE_SIGNAL.DEFAULT, to: ns.targetWorkspacePlatformAccountResolve },
    failToComplete(ns.k12Authorization),

    { from: ns.targetWorkspacePlatformAccountResolve, signal: NODE_SIGNAL.DEFAULT, to: ns.platformAccountProcessing },
    failToComplete(ns.targetWorkspacePlatformAccountResolve),

    { from: ns.teamJoin, signal: NODE_SIGNAL.DEFAULT, to: ns.teamSession },
    failToComplete(ns.teamJoin),

    { from: ns.teamSession, signal: NODE_SIGNAL.DEFAULT, to: ns.teamCreateCodexToken },
    failToComplete(ns.teamSession),

    { from: ns.teamCreateCodexToken, signal: NODE_SIGNAL.DEFAULT, to: ns.teamAuthorization },
    failToComplete(ns.teamCreateCodexToken),

    { from: ns.teamAuthorization, signal: NODE_SIGNAL.DEFAULT, to: ns.targetWorkspacePlatformAccountResolve },
    failToComplete(ns.teamAuthorization),

    { from: ns.identityAuthorization, signal: NODE_SIGNAL.DEFAULT, to: ns.platformAccountProcessing },
    failToComplete(ns.identityAuthorization),

    { from: ns.freeRefreshDays, signal: NODE_SIGNAL.DEFAULT, to: ns.complete },
    {
      from: ns.freeRefreshDays,
      signal: OPENAI_SIGNAL_AT_INVALID,
      intent: 'retry',
      to: ns.initialize,
      resetNodeIds: nodeIDsFrom(nodeIDs, ns.initialize, ns.freeRefreshDays),
    },
    failToComplete(ns.freeRefreshDays),

    { from: ns.prepareLinkProxy, signal: NODE_SIGNAL.DEFAULT, to: ns.extractShortLink },
    failToComplete(ns.prepareLinkProxy),

    { from: ns.extractShortLink, signal: NODE_SIGNAL.DEFAULT, to: ns.complete },
    {
      from: ns.extractShortLink,
      signal: OPENAI_SIGNAL_LINK_RETRY,
      intent: 'retry',
      to: ns.prepareLinkProxy,
      resetNodeIds: [ns.prepareLinkProxy, ns.extractShortLink],
    },
    failToComplete(ns.extractShortLink),

    { from: ns.platformAccountProcessing, signal: NODE_SIGNAL.DEFAULT, to: ns.complete },
    { from: ns.platformAccountProcessing, signal: NODE_SIGNAL.FAILED, to: ns.complete, failFlow: true },

    { from: ns.complete, signal: NODE_SIGNAL.DEFAULT, endFlow: true },
    { from: ns.complete, signal: NODE_SIGNAL.FAILED, endFlow: true, failFlow: true },
  ];

  if (hasPayPal && ns.payPalPrepareLinkProxy && ns.payPalGenerateStripeLink && ns.payPalExtractLink && ns.payPalBootstrap && ns.payPalPhoneVerification && ns.payPalSignup && ns.payPalAuthorize && ns.payPalReturn && ns.payPalVerify) {
    edges.push(
      {
        from: ns.registrationSuccess,
        signal: OPENAI_SIGNAL_PHONE_VERIFICATION_REQUIRED,
        intent: 'jump',
        to: ns.phoneVerification,
        skipNodeIds: nodeIDsBetween(nodeIDs, ns.registrationSuccess, ns.phoneVerification),
      },
      { from: ns.phoneVerification, signal: NODE_SIGNAL.DEFAULT, to: ns.prepareAT },
      { from: ns.phoneVerification, signal: OPENAI_SIGNAL_ACCOUNT_REGISTERED, intent: 'jump', to: ns.registrationSuccess },
      {
        from: ns.phoneVerification,
        signal: OPENAI_SIGNAL_OAUTH_WORKSPACE_REQUIRED,
        intent: 'jump',
        to: ns.prepareAT,
        skipNodeIds: nodeIDsBetween(nodeIDs, ns.phoneVerification, ns.prepareAT),
      },
      {
        from: ns.phoneVerification,
        signal: OPENAI_SIGNAL_REGISTRATION_SESSION_INVALID,
        intent: 'retry',
        to: ns.openRegistration,
        resetNodeIds: nodeIDsFrom(nodeIDs, ns.openRegistration, ns.phoneVerification),
      },
      failToComplete(ns.phoneVerification),

      { from: ns.payPalPrepareLinkProxy, signal: NODE_SIGNAL.DEFAULT, to: ns.payPalGenerateStripeLink },
      failToComplete(ns.payPalPrepareLinkProxy),

      { from: ns.payPalGenerateStripeLink, signal: NODE_SIGNAL.DEFAULT, to: ns.payPalExtractLink },
      {
        from: ns.payPalGenerateStripeLink,
        signal: OPENAI_SIGNAL_LINK_RETRY,
        intent: 'retry',
        to: ns.payPalPrepareLinkProxy,
        resetNodeIds: [ns.payPalPrepareLinkProxy, ns.payPalGenerateStripeLink, ns.payPalExtractLink],
      },
      {
        from: ns.payPalGenerateStripeLink,
        signal: OPENAI_SIGNAL_PAYPAL_RELOGIN,
        intent: 'retry',
        to: ns.openRegistration,
        resetNodeIds: nodeIDsFrom(nodeIDs, ns.openRegistration, ns.payPalExtractLink),
      },
      failToComplete(ns.payPalGenerateStripeLink),

      { from: ns.payPalExtractLink, signal: NODE_SIGNAL.DEFAULT, to: ns.payPalBootstrap },
      {
        from: ns.payPalExtractLink,
        signal: OPENAI_SIGNAL_PAYPAL_PAYMENT_SKIPPED,
        intent: 'jump',
        to: ns.complete,
        skipNodeIds: [
          ns.payPalBootstrap,
          ns.payPalPhoneVerification,
          ns.payPalSignup,
          ns.payPalAuthorize,
          ns.payPalReturn,
          ns.payPalVerify,
        ],
      },
      {
        from: ns.payPalExtractLink,
        signal: OPENAI_SIGNAL_LINK_RETRY,
        intent: 'retry',
        to: ns.payPalPrepareLinkProxy,
        resetNodeIds: [ns.payPalPrepareLinkProxy, ns.payPalGenerateStripeLink, ns.payPalExtractLink],
      },
      failToComplete(ns.payPalExtractLink),

      { from: ns.payPalBootstrap, signal: NODE_SIGNAL.DEFAULT, to: ns.payPalPhoneVerification },
      failToComplete(ns.payPalBootstrap),

      { from: ns.payPalPhoneVerification, signal: NODE_SIGNAL.DEFAULT, to: ns.payPalSignup },
      failToComplete(ns.payPalPhoneVerification),

      { from: ns.payPalSignup, signal: NODE_SIGNAL.DEFAULT, to: ns.payPalAuthorize },
      failToComplete(ns.payPalSignup),

      { from: ns.payPalAuthorize, signal: NODE_SIGNAL.DEFAULT, to: ns.payPalReturn },
      failToComplete(ns.payPalAuthorize),

      { from: ns.payPalReturn, signal: NODE_SIGNAL.DEFAULT, to: ns.payPalVerify },
      failToComplete(ns.payPalReturn),

      { from: ns.payPalVerify, signal: NODE_SIGNAL.DEFAULT, to: ns.complete },
      failToComplete(ns.payPalVerify),
    );
  }
  return workflowTransitions(edges);
}

function atOpsExecutionRanges(ns: ATOpsNodeSet): FlowExecutionRange[] {
  const regNodes = [
    ns.openRegistration,
    ns.submitRegistrationEmail,
    ns.fillLoginInformation,
    ns.fillRegistrationInformation,
    ns.registrationSuccess,
  ];
  const k12Nodes = [
    ...regNodes,
    ns.prepareAT,
    ns.k12Join,
    ns.k12Session,
    ns.k12Authorization,
    ns.targetWorkspacePlatformAccountResolve,
    ns.platformAccountProcessing,
  ];
  const identityNodes = [...regNodes, ns.prepareAT, ns.identityAuthorization, ns.platformAccountProcessing];
  const teamNodes = [
    ...regNodes,
    ns.prepareAT,
    ns.teamJoin,
    ns.teamSession,
    ns.teamCreateCodexToken,
    ns.teamAuthorization,
    ns.targetWorkspacePlatformAccountResolve,
    ns.platformAccountProcessing,
  ];
  const refreshDaysNodes = [...regNodes, ns.prepareAT, ns.freeRefreshDays];
  const shortLinkNodes = [...regNodes, ns.prepareAT, ns.prepareLinkProxy, ns.extractShortLink];
  const ranges: FlowExecutionRange[] = [
    { id: OPENAI_EXECUTION_RANGE_UPDATE_FREE_REFRESH_DAYS, label: '更新刷新天数', nodeIds: refreshDaysNodes },
  ];
  if (
    !ns.payPalGenerateStripeLink ||
    !ns.payPalPrepareLinkProxy ||
    !ns.payPalExtractLink ||
    !ns.payPalBootstrap ||
    !ns.payPalPhoneVerification ||
    !ns.payPalSignup ||
    !ns.payPalAuthorize ||
    !ns.payPalReturn ||
    !ns.payPalVerify
  ) {
    ranges.push(
      { id: OPENAI_EXECUTION_RANGE_FULL, label: 'K12', nodeIds: k12Nodes },
      { id: OPENAI_EXECUTION_RANGE_TEAM_AUTHORIZATION, label: 'team授权', nodeIds: teamNodes },
      { id: OPENAI_EXECUTION_RANGE_IDENTITY_AUTHORIZATION, label: 'identity授权', nodeIds: identityNodes },
      { id: OPENAI_EXECUTION_RANGE_SHORT_LINK, label: '提取短链', nodeIds: shortLinkNodes },
    );
    return ranges;
  }
  const regAndStripeNodes = [
    ...regNodes,
    ns.phoneVerification,
    ns.prepareAT,
    ns.payPalPrepareLinkProxy,
    ns.payPalGenerateStripeLink,
  ];
  const payPalNodes = [
    ...regAndStripeNodes,
    ns.payPalExtractLink,
    ns.payPalBootstrap,
    ns.payPalPhoneVerification,
    ns.payPalSignup,
    ns.payPalAuthorize,
    ns.payPalReturn,
    ns.payPalVerify,
  ];
  ranges.push(
    { id: OPENAI_EXECUTION_RANGE_PAYPAL_STRIPE_LINK, label: '提取stripe长链', nodeIds: regAndStripeNodes },
    { id: OPENAI_EXECUTION_RANGE_PAYPAL_FULL, label: 'Paypal', nodeIds: payPalNodes },
    { id: OPENAI_EXECUTION_RANGE_FULL, label: 'K12', nodeIds: k12Nodes },
    { id: OPENAI_EXECUTION_RANGE_TEAM_AUTHORIZATION, label: 'team授权', nodeIds: teamNodes },
    { id: OPENAI_EXECUTION_RANGE_IDENTITY_AUTHORIZATION, label: 'identity授权', nodeIds: identityNodes },
    { id: OPENAI_EXECUTION_RANGE_SHORT_LINK, label: '提取短链', nodeIds: shortLinkNodes },
  );
  return ranges;
}

function buildATOpsWorkflow(
  executionKind: WorkflowExecutionKind,
  workflow: string,
  nodes: TaskFlowNodeRef[],
  ns: ATOpsNodeSet,
): WorkflowDefinition {
  const statistics = [
    { code: 'success', label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: 'failure', label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const nodeIDs = nodes.map((n) => n.id);
  return {
    id: workflow,
    moduleId: MODULE_OPENAI,
    name: workflow,
    executionKind,
    webSessionPersistenceModes: ['task', 'account'],
    nodes,
    lifecycle: {
      initializeNodeId: ns.initialize,
      finalizeNodeId: ns.complete,
    },
    transitions: atOpsTransitions(nodeIDs, ns),
    executionRanges: atOpsExecutionRanges(ns),
    runStatistics: statistics,
    runSummary: {
      template: '封禁:{banned}，限流:{rateLimited}',
      includePhoneVerification: true,
    },
    runInfo: runInfoMetricsForStatistics(statistics),
    runPolicy: {
      progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.REPLACE_BY_SLOT,
      progressLogScope: PROGRESS_LOG_SCOPE.NODE_RUN,
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
    },
  };
}

// --- All 7 Workflows ---

export function workflows(): WorkflowDefinition[] {
  const protoNS = protocolRegAuthNodeSet();
  const protoRegNodes: TaskFlowNodeRef[] = [
    { id: protoNS.initialize, handler: HANDLER_OPENAI_PROTOCOL_INITIALIZE },
    { id: protoNS.openRegistration, handler: HANDLER_OPENAI_PROTOCOL_OPEN_REGISTRATION },
    { id: protoNS.submitRegistrationEmail, handler: HANDLER_OPENAI_PROTOCOL_SUBMIT_REGISTRATION_EMAIL },
    { id: protoNS.fillLoginInformation, handler: HANDLER_OPENAI_PROTOCOL_FILL_LOGIN_INFORMATION },
    { id: protoNS.fillRegistrationInformation, handler: HANDLER_OPENAI_PROTOCOL_FILL_REGISTRATION_INFORMATION },
    { id: protoNS.registrationSuccess, handler: HANDLER_OPENAI_PROTOCOL_REGISTRATION_SUCCESS },
    { id: protoNS.refreshOAuthURL, handler: HANDLER_OPENAI_PROTOCOL_REFRESH_OAUTH_URL },
    { id: protoNS.selectAuthorizationAccount, handler: HANDLER_OPENAI_PROTOCOL_SELECT_AUTHORIZATION_ACCOUNT },
    { id: protoNS.submitAuthorizationEmail, handler: HANDLER_OPENAI_PROTOCOL_SUBMIT_AUTHORIZATION_EMAIL },
    { id: protoNS.fillAuthorizationLogin, handler: HANDLER_OPENAI_PROTOCOL_FILL_AUTHORIZATION_LOGIN },
    { id: protoNS.fillAuthorizationRegistration, handler: HANDLER_OPENAI_PROTOCOL_FILL_AUTHORIZATION_REGISTRATION },
    { id: protoNS.phoneVerification, handler: HANDLER_OPENAI_PROTOCOL_PHONE_VERIFICATION },
    { id: protoNS.confirmOAuthWorkspace, handler: HANDLER_OPENAI_PROTOCOL_CONFIRM_OAUTH_WORKSPACE },
    { id: protoNS.platformCallbackVerification, handler: HANDLER_OPENAI_PROTOCOL_PLATFORM_CALLBACK_VERIFICATION },
    { id: protoNS.proPriceCheck!, handler: HANDLER_OPENAI_PROTOCOL_PRO_PRICE_CHECK },
    { id: protoNS.platformAccountProcessing, handler: HANDLER_OPENAI_PLATFORM_ACCOUNT_PROCESSING },
    { id: protoNS.complete, handler: HANDLER_OPENAI_PROTOCOL_COMPLETE },
  ];

  const v2NS = protocolV2RegAuthNodeSet();
  const protoV2RegNodes: TaskFlowNodeRef[] = [
    { id: v2NS.initialize, handler: HANDLER_OPENAI_PROTOCOL_INITIALIZE },
    { id: v2NS.openRegistration, handler: HANDLER_OPENAI_PROTOCOL_V2_OPEN_REGISTRATION },
    { id: v2NS.submitRegistrationEmail, handler: HANDLER_OPENAI_PROTOCOL_V2_SUBMIT_REGISTRATION_EMAIL },
    { id: v2NS.fillLoginInformation, handler: HANDLER_OPENAI_PROTOCOL_V2_FILL_LOGIN_INFORMATION },
    { id: v2NS.fillRegistrationInformation, handler: HANDLER_OPENAI_PROTOCOL_V2_FILL_REGISTRATION_INFORMATION },
    { id: v2NS.registrationSuccess, handler: HANDLER_OPENAI_PROTOCOL_V2_REGISTRATION_SUCCESS },
    { id: v2NS.refreshOAuthURL, handler: HANDLER_OPENAI_PROTOCOL_REFRESH_OAUTH_URL },
    { id: v2NS.selectAuthorizationAccount, handler: HANDLER_OPENAI_PROTOCOL_SELECT_AUTHORIZATION_ACCOUNT },
    { id: v2NS.submitAuthorizationEmail, handler: HANDLER_OPENAI_PROTOCOL_SUBMIT_AUTHORIZATION_EMAIL },
    { id: v2NS.fillAuthorizationLogin, handler: HANDLER_OPENAI_PROTOCOL_FILL_AUTHORIZATION_LOGIN },
    { id: v2NS.fillAuthorizationRegistration, handler: HANDLER_OPENAI_PROTOCOL_FILL_AUTHORIZATION_REGISTRATION },
    { id: v2NS.phoneVerification, handler: HANDLER_OPENAI_PROTOCOL_PHONE_VERIFICATION },
    { id: v2NS.confirmOAuthWorkspace, handler: HANDLER_OPENAI_PROTOCOL_CONFIRM_OAUTH_WORKSPACE },
    { id: v2NS.platformCallbackVerification, handler: HANDLER_OPENAI_PROTOCOL_PLATFORM_CALLBACK_VERIFICATION },
    { id: v2NS.proPriceCheck!, handler: HANDLER_OPENAI_PROTOCOL_PRO_PRICE_CHECK },
    { id: v2NS.platformAccountProcessing, handler: HANDLER_OPENAI_PLATFORM_ACCOUNT_PROCESSING },
    { id: v2NS.complete, handler: HANDLER_OPENAI_PROTOCOL_COMPLETE },
  ];

  const browserRegNS = browserRegAuthNodeSet();
  const browserRegNodes: TaskFlowNodeRef[] = [
    { id: browserRegNS.initialize, handler: HANDLER_OPENAI_BROWSER_INITIALIZE },
    { id: browserRegNS.openRegistration, handler: HANDLER_OPENAI_BROWSER_OPEN_REGISTRATION },
    { id: browserRegNS.submitRegistrationEmail, handler: HANDLER_OPENAI_BROWSER_SUBMIT_REGISTRATION_EMAIL },
    { id: browserRegNS.fillLoginInformation, handler: HANDLER_OPENAI_BROWSER_FILL_LOGIN_INFORMATION },
    { id: browserRegNS.fillRegistrationInformation, handler: HANDLER_OPENAI_BROWSER_FILL_REGISTRATION_INFORMATION },
    { id: browserRegNS.registrationSuccess, handler: HANDLER_OPENAI_BROWSER_REGISTRATION_SUCCESS },
    { id: browserRegNS.refreshOAuthURL, handler: HANDLER_OPENAI_BROWSER_REFRESH_OAUTH_URL },
    { id: browserRegNS.selectAuthorizationAccount, handler: HANDLER_OPENAI_BROWSER_SELECT_AUTHORIZATION_ACCOUNT },
    { id: browserRegNS.submitAuthorizationEmail, handler: HANDLER_OPENAI_BROWSER_SUBMIT_AUTHORIZATION_EMAIL },
    { id: browserRegNS.fillAuthorizationLogin, handler: HANDLER_OPENAI_BROWSER_FILL_AUTHORIZATION_LOGIN },
    { id: browserRegNS.fillAuthorizationRegistration, handler: HANDLER_OPENAI_BROWSER_FILL_AUTHORIZATION_REGISTRATION },
    { id: browserRegNS.phoneVerification, handler: HANDLER_OPENAI_BROWSER_PHONE_VERIFICATION },
    { id: browserRegNS.confirmOAuthWorkspace, handler: HANDLER_OPENAI_BROWSER_CONFIRM_OAUTH_WORKSPACE },
    { id: browserRegNS.platformCallbackVerification, handler: HANDLER_OPENAI_BROWSER_PLATFORM_CALLBACK_VERIFICATION },
    { id: browserRegNS.platformAccountProcessing, handler: HANDLER_OPENAI_PLATFORM_ACCOUNT_PROCESSING },
    { id: browserRegNS.complete, handler: HANDLER_OPENAI_BROWSER_COMPLETE },
  ];

  const protoATNS = protocolATOpsNodeSet();
  const protoATNodes: TaskFlowNodeRef[] = [
    { id: protoATNS.initialize, handler: HANDLER_OPENAI_PROTOCOL_AT_OPERATIONS_INITIALIZE },
    { id: protoATNS.openRegistration, handler: HANDLER_OPENAI_PROTOCOL_OPEN_REGISTRATION },
    { id: protoATNS.submitRegistrationEmail, handler: HANDLER_OPENAI_PROTOCOL_SUBMIT_REGISTRATION_EMAIL },
    { id: protoATNS.fillLoginInformation, handler: HANDLER_OPENAI_PROTOCOL_FILL_LOGIN_INFORMATION },
    { id: protoATNS.fillRegistrationInformation, handler: HANDLER_OPENAI_PROTOCOL_FILL_REGISTRATION_INFORMATION },
    { id: protoATNS.registrationSuccess, handler: HANDLER_OPENAI_PROTOCOL_AT_OPERATIONS_REGISTRATION_SUCCESS },
    { id: protoATNS.phoneVerification, handler: HANDLER_OPENAI_PROTOCOL_PHONE_VERIFICATION },
    { id: protoATNS.prepareAT, handler: HANDLER_OPENAI_PROTOCOL_PREPARE_AT },
    { id: protoATNS.k12Join, handler: HANDLER_OPENAI_PROTOCOL_K12_JOIN },
    { id: protoATNS.k12Session, handler: HANDLER_OPENAI_PROTOCOL_K12_SESSION },
    { id: protoATNS.k12Authorization, handler: HANDLER_OPENAI_PROTOCOL_K12_AUTHORIZATION },
    { id: protoATNS.teamJoin, handler: HANDLER_OPENAI_PROTOCOL_TEAM_JOIN },
    { id: protoATNS.teamSession, handler: HANDLER_OPENAI_PROTOCOL_TEAM_SESSION },
    { id: protoATNS.teamCreateCodexToken, handler: HANDLER_OPENAI_PROTOCOL_TEAM_CREATE_CODEX_TOKEN },
    { id: protoATNS.teamAuthorization, handler: HANDLER_OPENAI_PROTOCOL_TEAM_AUTHORIZATION },
    { id: protoATNS.targetWorkspacePlatformAccountResolve, handler: HANDLER_OPENAI_TARGET_WORKSPACE_PLATFORM_ACCOUNT_RESOLVE },
    { id: protoATNS.identityAuthorization, handler: HANDLER_OPENAI_PROTOCOL_IDENTITY_AUTHORIZATION },
    { id: protoATNS.freeRefreshDays, handler: HANDLER_OPENAI_FREE_REFRESH_DAYS },
    { id: protoATNS.prepareLinkProxy, handler: HANDLER_OPENAI_PREPARE_LINK_PROXY },
    { id: protoATNS.extractShortLink, handler: HANDLER_OPENAI_EXTRACT_SHORT_LINK },
    { id: protoATNS.payPalPrepareLinkProxy!, handler: HANDLER_OPENAI_PAYPAL_PREPARE_LINK_PROXY },
    { id: protoATNS.payPalGenerateStripeLink!, handler: HANDLER_OPENAI_PAYPAL_GENERATE_STRIPE_LINK },
    { id: protoATNS.payPalExtractLink!, handler: HANDLER_OPENAI_PAYPAL_EXTRACT_LINK },
    { id: protoATNS.payPalBootstrap!, handler: HANDLER_OPENAI_PAYPAL_BOOTSTRAP },
    { id: protoATNS.payPalPhoneVerification!, handler: HANDLER_OPENAI_PAYPAL_PHONE_VERIFICATION },
    { id: protoATNS.payPalSignup!, handler: HANDLER_OPENAI_PAYPAL_SIGNUP },
    { id: protoATNS.payPalAuthorize!, handler: HANDLER_OPENAI_PAYPAL_AUTHORIZE },
    { id: protoATNS.payPalReturn!, handler: HANDLER_OPENAI_PAYPAL_RETURN },
    { id: protoATNS.payPalVerify!, handler: HANDLER_OPENAI_PAYPAL_VERIFY },
    { id: protoATNS.platformAccountProcessing, handler: HANDLER_OPENAI_PLATFORM_ACCOUNT_PROCESSING },
    { id: protoATNS.complete, handler: HANDLER_OPENAI_PROTOCOL_COMPLETE },
  ];

  const browserATNS = browserATOpsNodeSet();
  const browserATNodes: TaskFlowNodeRef[] = [
    { id: browserATNS.initialize, handler: HANDLER_OPENAI_BROWSER_AT_OPERATIONS_INITIALIZE },
    { id: browserATNS.openRegistration, handler: HANDLER_OPENAI_BROWSER_OPEN_REGISTRATION },
    { id: browserATNS.submitRegistrationEmail, handler: HANDLER_OPENAI_BROWSER_SUBMIT_REGISTRATION_EMAIL },
    { id: browserATNS.fillLoginInformation, handler: HANDLER_OPENAI_BROWSER_FILL_LOGIN_INFORMATION },
    { id: browserATNS.fillRegistrationInformation, handler: HANDLER_OPENAI_BROWSER_FILL_REGISTRATION_INFORMATION },
    { id: browserATNS.registrationSuccess, handler: HANDLER_OPENAI_BROWSER_AT_OPERATIONS_REGISTRATION_SUCCESS },
    { id: browserATNS.prepareAT, handler: HANDLER_OPENAI_BROWSER_PREPARE_AT },
    { id: browserATNS.k12Join, handler: HANDLER_OPENAI_BROWSER_K12_JOIN },
    { id: browserATNS.k12Session, handler: HANDLER_OPENAI_BROWSER_K12_SESSION },
    { id: browserATNS.k12Authorization, handler: HANDLER_OPENAI_BROWSER_K12_AUTHORIZATION },
    { id: browserATNS.teamJoin, handler: HANDLER_OPENAI_BROWSER_TEAM_JOIN },
    { id: browserATNS.teamSession, handler: HANDLER_OPENAI_BROWSER_TEAM_SESSION },
    { id: browserATNS.teamCreateCodexToken, handler: HANDLER_OPENAI_BROWSER_TEAM_CREATE_CODEX_TOKEN },
    { id: browserATNS.teamAuthorization, handler: HANDLER_OPENAI_BROWSER_TEAM_AUTHORIZATION },
    { id: browserATNS.targetWorkspacePlatformAccountResolve, handler: HANDLER_OPENAI_TARGET_WORKSPACE_PLATFORM_ACCOUNT_RESOLVE },
    { id: browserATNS.identityAuthorization, handler: HANDLER_OPENAI_BROWSER_IDENTITY_AUTHORIZATION },
    { id: browserATNS.freeRefreshDays, handler: HANDLER_OPENAI_FREE_REFRESH_DAYS },
    { id: browserATNS.prepareLinkProxy, handler: HANDLER_OPENAI_PREPARE_LINK_PROXY },
    { id: browserATNS.extractShortLink, handler: HANDLER_OPENAI_EXTRACT_SHORT_LINK },
    { id: browserATNS.platformAccountProcessing, handler: HANDLER_OPENAI_PLATFORM_ACCOUNT_PROCESSING },
    { id: browserATNS.complete, handler: HANDLER_OPENAI_BROWSER_COMPLETE },
  ];

  const deactStats = [
    { code: 'success', label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: 'failure', label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const deactivatedWorkflow: WorkflowDefinition = {
    id: WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK,
    moduleId: MODULE_OPENAI,
    name: WORKFLOW_OPENAI_DEACTIVATED_ACCOUNT_CHECK,
    executionKind: 'api',
    nodes: [
      { id: NODE_OPENAI_SELECT_DEACTIVATED_CHECK_ACCOUNT, handler: HANDLER_OPENAI_SELECT_DEACTIVATED_CHECK_ACCOUNT },
      { id: NODE_OPENAI_CHECK_ACCESS_DEACTIVATED_MAIL, handler: HANDLER_OPENAI_CHECK_ACCESS_DEACTIVATED_MAIL },
      { id: NODE_OPENAI_DEACTIVATED_CHECK_COMPLETE, handler: HANDLER_OPENAI_DEACTIVATED_CHECK_COMPLETE },
    ],
    lifecycle: {
      initializeNodeId: NODE_OPENAI_SELECT_DEACTIVATED_CHECK_ACCOUNT,
      finalizeNodeId: NODE_OPENAI_DEACTIVATED_CHECK_COMPLETE,
    },
    transitions: workflowTransitions([
      { from: NODE_OPENAI_SELECT_DEACTIVATED_CHECK_ACCOUNT, signal: NODE_SIGNAL.DEFAULT, to: NODE_OPENAI_CHECK_ACCESS_DEACTIVATED_MAIL },
      {
        from: NODE_OPENAI_SELECT_DEACTIVATED_CHECK_ACCOUNT,
        signal: OPENAI_SIGNAL_NO_DEACTIVATED_CHECK_ACCOUNT,
        intent: 'exit',
        to: NODE_OPENAI_DEACTIVATED_CHECK_COMPLETE,
        skipNodeIds: [NODE_OPENAI_CHECK_ACCESS_DEACTIVATED_MAIL],
      },
      {
        from: NODE_OPENAI_SELECT_DEACTIVATED_CHECK_ACCOUNT,
        signal: NODE_SIGNAL.FAILED,
        to: NODE_OPENAI_DEACTIVATED_CHECK_COMPLETE,
        skipNodeIds: [NODE_OPENAI_CHECK_ACCESS_DEACTIVATED_MAIL],
        failFlow: true,
      },
      {
        from: NODE_OPENAI_CHECK_ACCESS_DEACTIVATED_MAIL,
        signal: NODE_SIGNAL.DEFAULT,
        to: NODE_OPENAI_SELECT_DEACTIVATED_CHECK_ACCOUNT,
        resetNodeIds: [NODE_OPENAI_SELECT_DEACTIVATED_CHECK_ACCOUNT, NODE_OPENAI_CHECK_ACCESS_DEACTIVATED_MAIL],
      },
      { from: NODE_OPENAI_CHECK_ACCESS_DEACTIVATED_MAIL, signal: NODE_SIGNAL.FAILED, to: NODE_OPENAI_DEACTIVATED_CHECK_COMPLETE, failFlow: true },
      { from: NODE_OPENAI_DEACTIVATED_CHECK_COMPLETE, signal: NODE_SIGNAL.DEFAULT, endFlow: true },
      { from: NODE_OPENAI_DEACTIVATED_CHECK_COMPLETE, signal: NODE_SIGNAL.FAILED, endFlow: true, failFlow: true },
    ]),
    runStatistics: deactStats,
    runInfo: runInfoMetricsForStatistics(deactStats),
    runPolicy: { statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE },
  };

  const cleanStats = [
    { code: 'success', label: '成功', resultCodes: [NODE_RESULT.SUCCESS] },
    { code: 'failure', label: '失败', resultCodes: [NODE_RESULT.FAILURE] },
  ];
  const cleanWorkflow: WorkflowDefinition = {
    id: WORKFLOW_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS,
    moduleId: MODULE_OPENAI,
    name: WORKFLOW_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS,
    executionKind: 'api',
    nodes: [
      { id: NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS, handler: HANDLER_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS },
      { id: NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_COMPLETE, handler: HANDLER_OPENAI_CLEAN_PLATFORM_ABNORMAL_COMPLETE },
    ],
    lifecycle: {
      initializeNodeId: NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS,
      finalizeNodeId: NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_COMPLETE,
    },
    transitions: workflowTransitions([
      { from: NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS, signal: NODE_SIGNAL.DEFAULT, to: NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_COMPLETE },
      { from: NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_ACCOUNTS, signal: NODE_SIGNAL.FAILED, to: NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_COMPLETE, failFlow: true },
      { from: NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_COMPLETE, signal: NODE_SIGNAL.DEFAULT, endFlow: true },
      { from: NODE_OPENAI_CLEAN_PLATFORM_ABNORMAL_COMPLETE, signal: NODE_SIGNAL.FAILED, endFlow: true, failFlow: true },
    ]),
    runStatistics: cleanStats,
    runInfo: runInfoMetricsForStatistics(cleanStats),
    runPolicy: { statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE },
  };

  return [
    buildRegAuthWorkflow('protocol', WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION, protoRegNodes, protoNS),
    buildRegAuthWorkflow('protocol', WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_V2, protoV2RegNodes, v2NS),
    buildRegAuthWorkflow('browser', WORKFLOW_OPENAI_REGISTRATION_AUTHORIZATION_BROWSER, browserRegNodes, browserRegNS),
    buildATOpsWorkflow('protocol', WORKFLOW_OPENAI_AT_OPERATIONS, protoATNodes, protoATNS),
    buildATOpsWorkflow('browser', WORKFLOW_OPENAI_AT_OPERATIONS_BROWSER, browserATNodes, browserATNS),
    deactivatedWorkflow,
    cleanWorkflow,
  ];
}
