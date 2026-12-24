import type { NodeOutcomeSpec, TaskNodeRegistration } from '@am/sdk';
import {
  HANDLER_ANTIGRAVITY_AUTHORIZE,
  HANDLER_AUTO_PROVISION,
  HANDLER_CHANGE_COUNTRY,
  HANDLER_CHANGE_LANGUAGE,
  HANDLER_CHANGE_PASSWORD,
  HANDLER_CHANGE_TWO_FACTOR,
  HANDLER_CHECK_ANTIGRAVITY,
  HANDLER_CHECK_FAMILY,
  HANDLER_CHECK_GCP,
  HANDLER_CHECK_REGION,
  HANDLER_CLEAR_SECURITY_ALERTS,
  HANDLER_COLAB_AUTHORIZE,
  HANDLER_COMPLETE,
  HANDLER_ENSURE_TWO_FACTOR_ENABLED,
  HANDLER_FAMILY_MANAGER_DELETE,
  HANDLER_FAMILY_MANAGER_REMOVE,
  HANDLER_FAMILY_MANAGER_SETUP,
  HANDLER_FAMILY_MEMBER_ACCEPT,
  HANDLER_FAMILY_MEMBERS_JOIN,
  HANDLER_FILL_IDENTIFIER,
  HANDLER_FILL_PASSWORD,
  HANDLER_GEMINI_ACTIVATE,
  HANDLER_GEMINI_COMPLETE,
  HANDLER_GEMINI_INITIALIZE,
  HANDLER_GEMINI_INSTALL_APP,
  HANDLER_GEMINI_SETUP_DEVICE,
  HANDLER_GEMINI_SIGN_IN,
  HANDLER_HANDLE_TWO_FACTOR,
  HANDLER_INITIALIZE,
  HANDLER_KEEP_ALIVE,
  HANDLER_LOGIN_SUCCESS,
  HANDLER_MUMU_COMPLETE,
  HANDLER_MUMU_FILL_IDENTIFIER,
  HANDLER_MUMU_FILL_PASSWORD,
  HANDLER_MUMU_HANDLE_TWO_FACTOR,
  HANDLER_MUMU_INITIALIZE,
  HANDLER_MUMU_LOGIN_SUCCESS,
  HANDLER_MUMU_OPEN_LOGIN_PAGE,
  HANDLER_OAUTH_CALLBACK,
  HANDLER_OAUTH_CHOOSE_ACCOUNT,
  HANDLER_OAUTH_CONSENT,
  HANDLER_OAUTH_EXCHANGE,
  HANDLER_OAUTH_OPEN_AUTHORIZATION,
  HANDLER_OAUTH_SAVE,
  HANDLER_OAUTH_WARNING,
  HANDLER_OPEN_LOGIN_PAGE,
  HANDLER_PROTOCOL_ANTIGRAVITY_APPEAL,
  HANDLER_PROTOCOL_ANTIGRAVITY_AUTHORIZE,
  HANDLER_PROTOCOL_CHANGE_COUNTRY,
  HANDLER_PROTOCOL_CHANGE_LANGUAGE,
  HANDLER_PROTOCOL_CHANGE_PASSWORD,
  HANDLER_PROTOCOL_CHANGE_TWO_FACTOR,
  HANDLER_PROTOCOL_CHECK_ANTIGRAVITY,
  HANDLER_PROTOCOL_CHECK_FAMILY,
  HANDLER_PROTOCOL_CHECK_GCP,
  HANDLER_PROTOCOL_CHECK_REGION,
  HANDLER_PROTOCOL_CLEAR_SECURITY_ALERTS,
  HANDLER_PROTOCOL_COLAB_AUTHORIZE,
  HANDLER_PROTOCOL_COMPLETE,
  HANDLER_PROTOCOL_ENSURE_TWO_FACTOR_ENABLED,
  HANDLER_PROTOCOL_FAMILY_MANAGER_DELETE,
  HANDLER_PROTOCOL_FAMILY_MANAGER_REMOVE,
  HANDLER_PROTOCOL_FAMILY_MANAGER_SETUP,
  HANDLER_PROTOCOL_FAMILY_MEMBER_ACCEPT,
  HANDLER_PROTOCOL_FAMILY_MEMBERS_JOIN,
  HANDLER_PROTOCOL_FILL_IDENTIFIER,
  HANDLER_PROTOCOL_FILL_PASSWORD,
  HANDLER_PROTOCOL_HANDLE_TWO_FACTOR,
  HANDLER_PROTOCOL_INITIALIZE,
  HANDLER_PROTOCOL_KEEP_ALIVE,
  HANDLER_PROTOCOL_LOGIN_SUCCESS,
  HANDLER_PROTOCOL_OAUTH_CALLBACK,
  HANDLER_PROTOCOL_OAUTH_CHOOSE_ACCOUNT,
  HANDLER_PROTOCOL_OAUTH_CONSENT,
  HANDLER_PROTOCOL_OAUTH_OPEN_AUTHORIZATION,
  HANDLER_PROTOCOL_OAUTH_WARNING,
  HANDLER_PROTOCOL_OPEN_LOGIN_PAGE,
  HANDLER_PROTOCOL_REVOKE_ANTIGRAVITY,
  HANDLER_PROTOCOL_SIGNOUT_MOBILE_DEVICES,
  HANDLER_REVOKE_ANTIGRAVITY,
  HANDLER_SIGNOUT_MOBILE_DEVICES,
  HANDLER_WORK_ACCOUNT_CHOOSE_DOMAIN,
  HANDLER_WORK_ACCOUNT_COMPLETE,
  HANDLER_WORK_ACCOUNT_CREATE_ADMIN,
  HANDLER_WORK_ACCOUNT_INITIALIZE,
  HANDLER_WORK_ACCOUNT_SIGNUP_INFO,
  NODE_ANTIGRAVITY_APPEAL,
  NODE_ANTIGRAVITY_AUTHORIZE,
  NODE_AUTO_PROVISION,
  NODE_CHANGE_COUNTRY,
  NODE_CHANGE_LANGUAGE,
  NODE_CHANGE_PASSWORD,
  NODE_CHANGE_TWO_FACTOR,
  NODE_CHECK_ANTIGRAVITY,
  NODE_CHECK_FAMILY,
  NODE_CHECK_GCP,
  NODE_CHECK_REGION,
  NODE_CLEAR_SECURITY_ALERTS,
  NODE_COLAB_AUTHORIZE,
  NODE_COMPLETE,
  NODE_ENSURE_TWO_FACTOR_ENABLED,
  NODE_FAMILY_MANAGER_DELETE,
  NODE_FAMILY_MANAGER_REMOVE,
  NODE_FAMILY_MANAGER_SETUP,
  NODE_FAMILY_MEMBER_ACCEPT,
  NODE_FAMILY_MEMBERS_JOIN,
  NODE_FILL_IDENTIFIER,
  NODE_FILL_PASSWORD,
  NODE_GEMINI_ACTIVATE,
  NODE_GEMINI_COMPLETE,
  NODE_GEMINI_INITIALIZE,
  NODE_GEMINI_INSTALL_APP,
  NODE_GEMINI_SETUP_DEVICE,
  NODE_GEMINI_SIGN_IN,
  NODE_HANDLE_TWO_FACTOR,
  NODE_INITIALIZE,
  NODE_KEEP_ALIVE,
  NODE_LOGIN_SUCCESS,
  NODE_OAUTH_CALLBACK,
  NODE_OAUTH_CHOOSE_ACCOUNT,
  NODE_OAUTH_CONSENT,
  NODE_OAUTH_EXCHANGE,
  NODE_OAUTH_OPEN_AUTHORIZATION,
  NODE_OAUTH_SAVE,
  NODE_OAUTH_WARNING,
  NODE_OPEN_LOGIN_PAGE,
  NODE_REVOKE_ANTIGRAVITY,
  NODE_SIGNOUT_MOBILE_DEVICES,
  NODE_WORK_ACCOUNT_CHOOSE_DOMAIN,
  NODE_WORK_ACCOUNT_COMPLETE,
  NODE_WORK_ACCOUNT_CREATE_ADMIN,
  NODE_WORK_ACCOUNT_INITIALIZE,
  NODE_WORK_ACCOUNT_SIGNUP_INFO,
  SIGNAL_CONTINUE,
  SIGNAL_IDENTIFIER_REQUIRED,
  SIGNAL_LOGGED_IN,
  SIGNAL_PASSWORD_REQUIRED,
  SIGNAL_RETRY_LOGIN_REQUIRED,
  SIGNAL_TWO_FACTOR_REQUIRED,
  TASK_TYPE_GOOGLE,
} from '../contract.ts';

const CAP_ACCOUNT_POOL = 'account_pool';
const CAP_BROWSER = 'browser';
const CAP_PROXY = 'proxy';
const CAP_WEB_SESSION = 'web_session';
const CAP_PROTOCOL = 'protocol';
const CAP_EMULATOR = 'emulator';
const CAP_SMS = 'sms';

type DataContract = {
  resultCodes: Array<{ code: string; label: string }>;
  dataFields?: Array<{ key: string; label: string; type: string }>;
};

function failureDataContract(): DataContract {
  return { resultCodes: [{ code: 'failure', label: '失败' }] };
}

function exceptionFailureDataContract(): DataContract {
  return {
    resultCodes: [
      { code: 'exception', label: '异常' },
      { code: 'failure', label: '失败' },
    ],
  };
}

function successFailureDataContract(): DataContract {
  return {
    resultCodes: [
      { code: 'success', label: '成功' },
      { code: 'failure', label: '失败' },
    ],
  };
}

function allResultDataContract(): DataContract {
  return {
    resultCodes: [
      { code: 'success', label: '成功' },
      { code: 'exception', label: '异常' },
      { code: 'failure', label: '失败' },
    ],
  };
}

function nodeDefinition(
  id: string,
  name: string,
  handler: string,
  capabilities: string[],
  dataContract: DataContract,
  extra?: Partial<TaskNodeRegistration>,
): TaskNodeRegistration {
  return {
    taskType: TASK_TYPE_GOOGLE,
    id,
    name,
    group: '谷歌账号管理',
    handler,
    capabilities: [...capabilities],
    observations: [
      { source: 'browser_state', keys: ['google_browser_login'] },
      { source: 'database_state', keys: ['google_account_risk_status', 'web_session'] },
    ],
    dataContract,
    ...extra,
  };
}

function familySetupNodeDefinition(
  id: string,
  name: string,
  handler: string,
  capabilities: string[],
  dataContract: DataContract,
): TaskNodeRegistration {
  return {
    taskType: TASK_TYPE_GOOGLE,
    id,
    name,
    group: '家庭管理',
    handler,
    capabilities: [...capabilities],
    observations: [
      { source: 'browser_state', keys: ['google_browser_login'] },
      { source: 'database_state', keys: ['google_account_risk_status', 'web_session', 'google_account_pool'] },
    ],
    dataContract,
  };
}

function geminiNodeDefinition(
  id: string,
  name: string,
  handler: string,
  capabilities: string[],
  dataContract: DataContract,
): TaskNodeRegistration {
  return {
    taskType: TASK_TYPE_GOOGLE,
    id,
    name,
    group: 'Gemini',
    handler,
    capabilities: [...capabilities],
    observations: [
      { source: 'emulator_ui', keys: ['google_gemini_mumu'] },
      { source: 'database_state', keys: ['google_account_pool'] },
    ],
    dataContract,
  };
}

function workAccountNodeDefinition(
  id: string,
  name: string,
  handler: string,
  capabilities: string[],
  dataContract: DataContract,
): TaskNodeRegistration {
  return {
    taskType: TASK_TYPE_GOOGLE,
    id,
    name,
    group: '工作账号管理',
    handler,
    capabilities: [...capabilities],
    observations: [
      { source: 'browser_state', keys: ['google_work_account_signup'] },
      { source: 'database_state', keys: ['google_account_risk_status', 'web_session'] },
    ],
    dataContract,
  };
}

function mumuLoginNodeDefinition(
  id: string,
  name: string,
  handler: string,
  capabilities: string[],
  dataContract: DataContract,
): TaskNodeRegistration {
  return {
    taskType: TASK_TYPE_GOOGLE,
    id: `mumu-${id}`,
    name,
    group: '谷歌管理(mumu)',
    handler,
    capabilities: [...capabilities],
    observations: [
      { source: 'emulator_ui', keys: ['google_mumu_login'] },
      { source: 'database_state', keys: ['google_account_risk_status', 'google_account_pool'] },
    ],
    dataContract,
  };
}

function protocolNodeDefinition(
  id: string,
  name: string,
  handler: string,
  capabilities: string[],
  dataContract: DataContract,
): TaskNodeRegistration {
  return {
    taskType: TASK_TYPE_GOOGLE,
    id: `protocol-${id}`,
    name,
    group: '谷歌账号管理',
    handler,
    capabilities: [...capabilities],
    observations: [
      { source: 'remote_api', keys: ['google_protocol'] },
      { source: 'browser_state', keys: ['google_browser_login'] },
      { source: 'database_state', keys: ['google_account_risk_status', 'web_session'] },
    ],
    dataContract,
  };
}

function familyProtocolNodeDefinition(
  id: string,
  name: string,
  handler: string,
  capabilities: string[],
  dataContract: DataContract,
): TaskNodeRegistration {
  return {
    taskType: TASK_TYPE_GOOGLE,
    id: `family-protocol-${id}`,
    name,
    group: '家庭管理',
    handler,
    capabilities: [...capabilities],
    observations: [
      { source: 'remote_api', keys: ['google_protocol'] },
      { source: 'browser_state', keys: ['google_browser_login'] },
      { source: 'database_state', keys: ['google_account_risk_status', 'web_session', 'google_account_pool'] },
    ],
    dataContract,
  };
}

const INITIALIZE_OUTPUT_FIELDS = ['pool', 'accountId', 'email', 'accountEmail', 'pluginData'];
const SIGNAL_ACCOUNT_READY = 'account_ready';

function initializeDataContract(): DataContract {
  return {
    ...failureDataContract(),
    dataFields: [
      { key: 'pool', label: '账号池', type: 'string' },
      { key: 'accountId', label: '账号 ID', type: 'string' },
      { key: 'email', label: '邮箱', type: 'string' },
      { key: 'accountEmail', label: '账号邮箱', type: 'string' },
      { key: 'pluginData', label: '插件数据', type: 'object' },
    ],
  };
}

function publicLoginOutcomes(id: string): NodeOutcomeSpec[] {
  if (id === NODE_INITIALIZE) {
    return [
      { signal: 'default', label: 'default', resultCodes: ['success'], outputFields: [...INITIALIZE_OUTPUT_FIELDS] },
      { signal: SIGNAL_ACCOUNT_READY, label: SIGNAL_ACCOUNT_READY, resultCodes: ['success'], outputFields: [...INITIALIZE_OUTPUT_FIELDS] },
      { signal: SIGNAL_CONTINUE, label: SIGNAL_CONTINUE, resultCodes: ['success'], outputFields: [...INITIALIZE_OUTPUT_FIELDS] },
      { signal: 'failed', label: '登录失败', resultCodes: ['failure'], outputFields: ['error'] },
    ];
  }
  let signals: string[] = [SIGNAL_CONTINUE];
  switch (id) {
    case NODE_OPEN_LOGIN_PAGE:
      signals = [
        SIGNAL_IDENTIFIER_REQUIRED,
        SIGNAL_PASSWORD_REQUIRED,
        SIGNAL_TWO_FACTOR_REQUIRED,
        SIGNAL_LOGGED_IN,
      ];
      break;
    case NODE_FILL_IDENTIFIER:
      signals = [SIGNAL_PASSWORD_REQUIRED, SIGNAL_TWO_FACTOR_REQUIRED, SIGNAL_LOGGED_IN];
      break;
    case NODE_FILL_PASSWORD:
      signals = [SIGNAL_TWO_FACTOR_REQUIRED, SIGNAL_LOGGED_IN];
      break;
    case NODE_HANDLE_TWO_FACTOR:
      signals = [SIGNAL_LOGGED_IN, SIGNAL_RETRY_LOGIN_REQUIRED];
      break;
    case NODE_LOGIN_SUCCESS:
      signals = [SIGNAL_LOGGED_IN];
      break;
  }
  const outcomes: NodeOutcomeSpec[] = signals.map((signal) => ({
    signal,
    label: signal,
    resultCodes: ['success'],
    outputFields: signal === SIGNAL_LOGGED_IN ? ['email', 'url'] : [],
  }));
  outcomes.push({
    signal: 'failed',
    label: '登录失败',
    resultCodes: ['failure'],
    outputFields: ['error'],
  });
  return outcomes;
}

const PUBLIC_LOGIN_NODE_SPEC: Record<string, { description: string; inputFields: string[] }> = {
  [NODE_INITIALIZE]: {
    description: 'Google 登录初始化',
    inputFields: ['pool', 'accountId', 'email'],
  },
  [NODE_OPEN_LOGIN_PAGE]: {
    description: '打开 Google 登录页',
    inputFields: ['entryURL', 'email', 'mode'],
  },
  [NODE_FILL_IDENTIFIER]: {
    description: '填写 Google 账号',
    inputFields: ['email'],
  },
  [NODE_FILL_PASSWORD]: {
    description: '填写 Google 密码',
    inputFields: ['password'],
  },
  [NODE_HANDLE_TWO_FACTOR]: {
    description: '处理 Google 二步验证',
    inputFields: ['accountId', 'email', 'twoFactorSecret'],
  },
  [NODE_LOGIN_SUCCESS]: {
    description: '确认 Google 登录成功',
    inputFields: ['pool', 'accountId', 'email'],
  },
};

function loginNodeDefinitions(spec: {
  handlers: {
    initialize: string;
    openLoginPage: string;
    fillIdentifier: string;
    fillPassword: string;
    handleTwoFactor: string;
    loginSuccess: string;
  };
  initializeTitle: string;
  openPageTitle: string;
  build: typeof nodeDefinition;
  twoFactorContract?: DataContract;
  protocolMode?: boolean;
  emulatorMode?: boolean;
  exportPublicLogin?: boolean;
}): TaskNodeRegistration[] {
  let initCaps = [CAP_ACCOUNT_POOL, CAP_BROWSER, CAP_PROXY, CAP_WEB_SESSION];
  let stepCaps = [CAP_BROWSER];
  let twoFactorCaps = [CAP_ACCOUNT_POOL, CAP_BROWSER, CAP_SMS];
  let successCaps = [CAP_ACCOUNT_POOL, CAP_BROWSER, CAP_WEB_SESSION];
  if (spec.emulatorMode) {
    initCaps = [CAP_ACCOUNT_POOL, CAP_EMULATOR, CAP_PROXY];
    stepCaps = [CAP_EMULATOR];
    twoFactorCaps = [CAP_ACCOUNT_POOL, CAP_EMULATOR, CAP_SMS];
    successCaps = [CAP_ACCOUNT_POOL, CAP_EMULATOR];
  } else if (spec.protocolMode) {
    initCaps = [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_PROXY, CAP_WEB_SESSION];
    stepCaps = [CAP_PROTOCOL, CAP_BROWSER];
    twoFactorCaps = [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER, CAP_SMS];
    successCaps = [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER, CAP_WEB_SESSION];
  }

  const publicExtras = (id: string): Partial<TaskNodeRegistration> | undefined => {
    if (!spec.exportPublicLogin) return undefined;
    const pub = PUBLIC_LOGIN_NODE_SPEC[id];
    if (!pub) return undefined;
    return {
      exported: true,
      publicId: `google:${id}`,
      description: pub.description,
      inputFields: [...pub.inputFields],
      outcomes: publicLoginOutcomes(id),
    };
  };

  return [
    spec.build(NODE_INITIALIZE, spec.initializeTitle, spec.handlers.initialize, initCaps, initializeDataContract(), publicExtras(NODE_INITIALIZE)),
    spec.build(NODE_OPEN_LOGIN_PAGE, spec.openPageTitle, spec.handlers.openLoginPage, stepCaps, failureDataContract(), publicExtras(NODE_OPEN_LOGIN_PAGE)),
    spec.build(NODE_FILL_IDENTIFIER, '填写账号并下一步', spec.handlers.fillIdentifier, stepCaps, failureDataContract(), publicExtras(NODE_FILL_IDENTIFIER)),
    spec.build(NODE_FILL_PASSWORD, '填写密码并下一步', spec.handlers.fillPassword, stepCaps, failureDataContract(), publicExtras(NODE_FILL_PASSWORD)),
    spec.build(
      NODE_HANDLE_TWO_FACTOR,
      '处理二步验证',
      spec.handlers.handleTwoFactor,
      twoFactorCaps,
      spec.twoFactorContract ?? failureDataContract(),
      publicExtras(NODE_HANDLE_TWO_FACTOR),
    ),
    spec.build(
      NODE_LOGIN_SUCCESS,
      '登录成功',
      spec.handlers.loginSuccess,
      successCaps,
      successFailureDataContract(),
      publicExtras(NODE_LOGIN_SUCCESS),
    ),
  ];
}

export function googleNodeDefinitions(): TaskNodeRegistration[] {
  const twoFactorContract = exceptionFailureDataContract();
  return [
    // Browser login (exported as google:<nodeId> absorbing googleauth)
    ...loginNodeDefinitions({
      handlers: {
        initialize: HANDLER_INITIALIZE,
        openLoginPage: HANDLER_OPEN_LOGIN_PAGE,
        fillIdentifier: HANDLER_FILL_IDENTIFIER,
        fillPassword: HANDLER_FILL_PASSWORD,
        handleTwoFactor: HANDLER_HANDLE_TWO_FACTOR,
        loginSuccess: HANDLER_LOGIN_SUCCESS,
      },
      initializeTitle: '初始化网站登录浏览器',
      openPageTitle: '打开登录页',
      build: nodeDefinition,
      twoFactorContract,
      exportPublicLogin: true,
    }),
    nodeDefinition(NODE_CHECK_REGION, '地区查询', HANDLER_CHECK_REGION, [CAP_ACCOUNT_POOL, CAP_BROWSER], failureDataContract()),
    nodeDefinition(NODE_CHANGE_LANGUAGE, '语言变更', HANDLER_CHANGE_LANGUAGE, [CAP_ACCOUNT_POOL, CAP_BROWSER], failureDataContract()),
    nodeDefinition(NODE_CHANGE_COUNTRY, '国家变更', HANDLER_CHANGE_COUNTRY, [CAP_ACCOUNT_POOL, CAP_BROWSER], failureDataContract()),
    nodeDefinition(NODE_CHECK_FAMILY, '查询家庭与套餐', HANDLER_CHECK_FAMILY, [CAP_ACCOUNT_POOL, CAP_BROWSER], failureDataContract()),
    nodeDefinition(NODE_CHECK_ANTIGRAVITY, '检查反重力', HANDLER_CHECK_ANTIGRAVITY, [CAP_ACCOUNT_POOL, CAP_BROWSER], failureDataContract()),
    nodeDefinition(NODE_CHECK_GCP, '查询 GCP', HANDLER_CHECK_GCP, [CAP_ACCOUNT_POOL, CAP_BROWSER, CAP_SMS], failureDataContract()),
    nodeDefinition(NODE_CLEAR_SECURITY_ALERTS, '处理安全警报', HANDLER_CLEAR_SECURITY_ALERTS, [CAP_ACCOUNT_POOL, CAP_BROWSER], exceptionFailureDataContract()),
    nodeDefinition(NODE_REVOKE_ANTIGRAVITY, '下线反重力客户端', HANDLER_REVOKE_ANTIGRAVITY, [CAP_ACCOUNT_POOL, CAP_BROWSER], exceptionFailureDataContract()),
    nodeDefinition(NODE_SIGNOUT_MOBILE_DEVICES, '登出设备与会话', HANDLER_SIGNOUT_MOBILE_DEVICES, [CAP_ACCOUNT_POOL, CAP_BROWSER], exceptionFailureDataContract()),
    nodeDefinition(NODE_CHANGE_TWO_FACTOR, '修改 Google 2FA', HANDLER_CHANGE_TWO_FACTOR, [CAP_ACCOUNT_POOL, CAP_BROWSER], exceptionFailureDataContract()),
    nodeDefinition(NODE_ENSURE_TWO_FACTOR_ENABLED, '检测并启用 Google 2FA', HANDLER_ENSURE_TWO_FACTOR_ENABLED, [CAP_ACCOUNT_POOL, CAP_BROWSER], exceptionFailureDataContract()),
    nodeDefinition(NODE_CHANGE_PASSWORD, '修改 Google 密码', HANDLER_CHANGE_PASSWORD, [CAP_ACCOUNT_POOL, CAP_BROWSER], exceptionFailureDataContract()),
    nodeDefinition(NODE_OAUTH_OPEN_AUTHORIZATION, '打开 OAuth 授权页', HANDLER_OAUTH_OPEN_AUTHORIZATION, [CAP_ACCOUNT_POOL, CAP_BROWSER, CAP_SMS], failureDataContract()),
    nodeDefinition(NODE_OAUTH_CHOOSE_ACCOUNT, '选择 OAuth 授权账号', HANDLER_OAUTH_CHOOSE_ACCOUNT, [CAP_ACCOUNT_POOL, CAP_BROWSER, CAP_SMS], failureDataContract()),
    nodeDefinition(NODE_OAUTH_WARNING, '处理未验证应用提示', HANDLER_OAUTH_WARNING, [CAP_ACCOUNT_POOL, CAP_BROWSER], failureDataContract()),
    nodeDefinition(NODE_OAUTH_CONSENT, '确认 OAuth 授权', HANDLER_OAUTH_CONSENT, [CAP_ACCOUNT_POOL, CAP_BROWSER], failureDataContract()),
    nodeDefinition(NODE_OAUTH_CALLBACK, '获取 OAuth 回调', HANDLER_OAUTH_CALLBACK, [CAP_ACCOUNT_POOL, CAP_BROWSER], failureDataContract()),
    nodeDefinition(NODE_OAUTH_EXCHANGE, '换取并核对 OAuth 凭据', HANDLER_OAUTH_EXCHANGE, [], failureDataContract()),
    nodeDefinition(NODE_OAUTH_SAVE, '写入 OAuth 凭据', HANDLER_OAUTH_SAVE, [CAP_ACCOUNT_POOL], failureDataContract()),
    nodeDefinition(NODE_ANTIGRAVITY_AUTHORIZE, '反重力授权', HANDLER_ANTIGRAVITY_AUTHORIZE, [CAP_ACCOUNT_POOL, CAP_BROWSER, CAP_SMS], failureDataContract()),
    nodeDefinition(NODE_COLAB_AUTHORIZE, 'Colab 授权', HANDLER_COLAB_AUTHORIZE, [CAP_ACCOUNT_POOL, CAP_BROWSER, CAP_SMS], failureDataContract()),
    nodeDefinition(NODE_AUTO_PROVISION, '自动开通', HANDLER_AUTO_PROVISION, [CAP_ACCOUNT_POOL], failureDataContract()),
    nodeDefinition(NODE_KEEP_ALIVE, '保活', HANDLER_KEEP_ALIVE, [CAP_ACCOUNT_POOL, CAP_BROWSER, CAP_SMS], exceptionFailureDataContract()),
    nodeDefinition(NODE_COMPLETE, '完成', HANDLER_COMPLETE, [CAP_ACCOUNT_POOL, CAP_BROWSER, CAP_PROXY, CAP_SMS, CAP_WEB_SESSION], allResultDataContract()),

    // Family browser setup
    familySetupNodeDefinition(NODE_FAMILY_MANAGER_SETUP, '组建家庭并发送邀请', HANDLER_FAMILY_MANAGER_SETUP, [CAP_ACCOUNT_POOL, CAP_BROWSER, CAP_PROXY, CAP_WEB_SESSION], successFailureDataContract()),
    familySetupNodeDefinition(NODE_FAMILY_MEMBERS_JOIN, '子号登录并接受邀请', HANDLER_FAMILY_MEMBERS_JOIN, [CAP_ACCOUNT_POOL, CAP_BROWSER, CAP_PROXY, CAP_SMS, CAP_WEB_SESSION], allResultDataContract()),
    familySetupNodeDefinition(NODE_FAMILY_MEMBER_ACCEPT, '子号接受邀请', HANDLER_FAMILY_MEMBER_ACCEPT, [CAP_ACCOUNT_POOL, CAP_BROWSER, CAP_PROXY, CAP_SMS, CAP_WEB_SESSION], allResultDataContract()),
    familySetupNodeDefinition(NODE_FAMILY_MANAGER_REMOVE, '移除家庭成员', HANDLER_FAMILY_MANAGER_REMOVE, [CAP_ACCOUNT_POOL, CAP_BROWSER], allResultDataContract()),
    familySetupNodeDefinition(NODE_FAMILY_MANAGER_DELETE, '解散家庭组', HANDLER_FAMILY_MANAGER_DELETE, [CAP_ACCOUNT_POOL, CAP_BROWSER], successFailureDataContract()),

    // Gemini
    geminiNodeDefinition(NODE_GEMINI_INITIALIZE, '初始化模拟器与任务环境', HANDLER_GEMINI_INITIALIZE, [CAP_ACCOUNT_POOL, CAP_EMULATOR, CAP_PROXY], failureDataContract()),
    geminiNodeDefinition(NODE_GEMINI_SETUP_DEVICE, '设备提权与安装 GMS', HANDLER_GEMINI_SETUP_DEVICE, [CAP_EMULATOR], failureDataContract()),
    geminiNodeDefinition(NODE_GEMINI_SIGN_IN, '登录 Google 账号', HANDLER_GEMINI_SIGN_IN, [CAP_ACCOUNT_POOL, CAP_EMULATOR], failureDataContract()),
    geminiNodeDefinition(NODE_GEMINI_INSTALL_APP, '安装 Google One 与注入环境', HANDLER_GEMINI_INSTALL_APP, [CAP_EMULATOR], failureDataContract()),
    geminiNodeDefinition(NODE_GEMINI_ACTIVATE, '执行 Gemini 开通线路', HANDLER_GEMINI_ACTIVATE, [CAP_EMULATOR], failureDataContract()),
    geminiNodeDefinition(NODE_GEMINI_COMPLETE, '完成与释放资源', HANDLER_GEMINI_COMPLETE, [CAP_ACCOUNT_POOL, CAP_EMULATOR, CAP_PROXY], successFailureDataContract()),

    // Work account
    workAccountNodeDefinition(NODE_WORK_ACCOUNT_INITIALIZE, '初始化浏览器与任务环境', HANDLER_WORK_ACCOUNT_INITIALIZE, [CAP_ACCOUNT_POOL, CAP_BROWSER, CAP_PROXY, CAP_WEB_SESSION], failureDataContract()),
    workAccountNodeDefinition(NODE_WORK_ACCOUNT_SIGNUP_INFO, '填写公司信息与联系信息', HANDLER_WORK_ACCOUNT_SIGNUP_INFO, [CAP_BROWSER], failureDataContract()),
    workAccountNodeDefinition(NODE_WORK_ACCOUNT_CHOOSE_DOMAIN, '填写并选择注册域名', HANDLER_WORK_ACCOUNT_CHOOSE_DOMAIN, [CAP_BROWSER], failureDataContract()),
    workAccountNodeDefinition(NODE_WORK_ACCOUNT_CREATE_ADMIN, '创建管理员账号', HANDLER_WORK_ACCOUNT_CREATE_ADMIN, [CAP_BROWSER], failureDataContract()),
    workAccountNodeDefinition(NODE_WORK_ACCOUNT_COMPLETE, '完成与释放资源', HANDLER_WORK_ACCOUNT_COMPLETE, [CAP_ACCOUNT_POOL, CAP_BROWSER, CAP_PROXY, CAP_SMS, CAP_WEB_SESSION], successFailureDataContract()),

    // Protocol login + maintenance + appeal
    ...loginNodeDefinitions({
      handlers: {
        initialize: HANDLER_PROTOCOL_INITIALIZE,
        openLoginPage: HANDLER_PROTOCOL_OPEN_LOGIN_PAGE,
        fillIdentifier: HANDLER_PROTOCOL_FILL_IDENTIFIER,
        fillPassword: HANDLER_PROTOCOL_FILL_PASSWORD,
        handleTwoFactor: HANDLER_PROTOCOL_HANDLE_TWO_FACTOR,
        loginSuccess: HANDLER_PROTOCOL_LOGIN_SUCCESS,
      },
      initializeTitle: '初始化协议运行时',
      openPageTitle: '校验登录态',
      build: protocolNodeDefinition,
      twoFactorContract,
      protocolMode: true,
    }),
    protocolNodeDefinition(NODE_CHECK_REGION, '地区查询', HANDLER_PROTOCOL_CHECK_REGION, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER], failureDataContract()),
    protocolNodeDefinition(NODE_CHANGE_LANGUAGE, '语言变更', HANDLER_PROTOCOL_CHANGE_LANGUAGE, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER], failureDataContract()),
    protocolNodeDefinition(NODE_CHANGE_COUNTRY, '国家变更', HANDLER_PROTOCOL_CHANGE_COUNTRY, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER], failureDataContract()),
    protocolNodeDefinition(NODE_CHECK_FAMILY, '查询家庭与套餐', HANDLER_PROTOCOL_CHECK_FAMILY, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER], failureDataContract()),
    protocolNodeDefinition(NODE_CHECK_ANTIGRAVITY, '检查反重力', HANDLER_PROTOCOL_CHECK_ANTIGRAVITY, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER], failureDataContract()),
    protocolNodeDefinition(NODE_CHECK_GCP, '查询 GCP', HANDLER_PROTOCOL_CHECK_GCP, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER, CAP_SMS], failureDataContract()),
    protocolNodeDefinition(NODE_CLEAR_SECURITY_ALERTS, '处理安全警报', HANDLER_PROTOCOL_CLEAR_SECURITY_ALERTS, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER], exceptionFailureDataContract()),
    protocolNodeDefinition(NODE_REVOKE_ANTIGRAVITY, '下线反重力客户端', HANDLER_PROTOCOL_REVOKE_ANTIGRAVITY, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER], exceptionFailureDataContract()),
    protocolNodeDefinition(NODE_SIGNOUT_MOBILE_DEVICES, '登出设备与会话', HANDLER_PROTOCOL_SIGNOUT_MOBILE_DEVICES, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER], exceptionFailureDataContract()),
    protocolNodeDefinition(NODE_CHANGE_TWO_FACTOR, '修改 Google 2FA', HANDLER_PROTOCOL_CHANGE_TWO_FACTOR, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER], exceptionFailureDataContract()),
    protocolNodeDefinition(NODE_ENSURE_TWO_FACTOR_ENABLED, '检测并启用 Google 2FA', HANDLER_PROTOCOL_ENSURE_TWO_FACTOR_ENABLED, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER], exceptionFailureDataContract()),
    protocolNodeDefinition(NODE_CHANGE_PASSWORD, '修改 Google 密码', HANDLER_PROTOCOL_CHANGE_PASSWORD, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER], exceptionFailureDataContract()),
    protocolNodeDefinition(NODE_OAUTH_OPEN_AUTHORIZATION, '打开 OAuth 授权页', HANDLER_PROTOCOL_OAUTH_OPEN_AUTHORIZATION, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER, CAP_SMS], failureDataContract()),
    protocolNodeDefinition(NODE_OAUTH_CHOOSE_ACCOUNT, '选择 OAuth 授权账号', HANDLER_PROTOCOL_OAUTH_CHOOSE_ACCOUNT, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER, CAP_SMS], failureDataContract()),
    protocolNodeDefinition(NODE_OAUTH_WARNING, '处理未验证应用提示', HANDLER_PROTOCOL_OAUTH_WARNING, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER], failureDataContract()),
    protocolNodeDefinition(NODE_OAUTH_CONSENT, '确认 OAuth 授权', HANDLER_PROTOCOL_OAUTH_CONSENT, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER], failureDataContract()),
    protocolNodeDefinition(NODE_OAUTH_CALLBACK, '获取 OAuth 回调', HANDLER_PROTOCOL_OAUTH_CALLBACK, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER], failureDataContract()),
    protocolNodeDefinition(NODE_ANTIGRAVITY_AUTHORIZE, '反重力授权', HANDLER_PROTOCOL_ANTIGRAVITY_AUTHORIZE, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER, CAP_SMS], failureDataContract()),
    protocolNodeDefinition(NODE_COLAB_AUTHORIZE, 'Colab 授权', HANDLER_PROTOCOL_COLAB_AUTHORIZE, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER, CAP_SMS], failureDataContract()),
    protocolNodeDefinition(NODE_ANTIGRAVITY_APPEAL, '反重力申诉', HANDLER_PROTOCOL_ANTIGRAVITY_APPEAL, [CAP_ACCOUNT_POOL, CAP_PROTOCOL], successFailureDataContract()),
    protocolNodeDefinition(NODE_KEEP_ALIVE, '保活', HANDLER_PROTOCOL_KEEP_ALIVE, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER, CAP_SMS], exceptionFailureDataContract()),
    protocolNodeDefinition(NODE_COMPLETE, '完成', HANDLER_PROTOCOL_COMPLETE, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER, CAP_PROXY, CAP_SMS, CAP_WEB_SESSION], allResultDataContract()),

    // Family protocol
    familyProtocolNodeDefinition(NODE_FAMILY_MANAGER_SETUP, '组建家庭并发送邀请', HANDLER_PROTOCOL_FAMILY_MANAGER_SETUP, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER, CAP_PROXY, CAP_WEB_SESSION], successFailureDataContract()),
    familyProtocolNodeDefinition(NODE_FAMILY_MEMBERS_JOIN, '子号登录并接受邀请', HANDLER_PROTOCOL_FAMILY_MEMBERS_JOIN, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER, CAP_PROXY, CAP_SMS, CAP_WEB_SESSION], allResultDataContract()),
    familyProtocolNodeDefinition(NODE_FAMILY_MEMBER_ACCEPT, '子号接受邀请', HANDLER_PROTOCOL_FAMILY_MEMBER_ACCEPT, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER, CAP_PROXY, CAP_SMS, CAP_WEB_SESSION], allResultDataContract()),
    familyProtocolNodeDefinition(NODE_FAMILY_MANAGER_REMOVE, '移除家庭成员', HANDLER_PROTOCOL_FAMILY_MANAGER_REMOVE, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER], allResultDataContract()),
    familyProtocolNodeDefinition(NODE_FAMILY_MANAGER_DELETE, '解散家庭组', HANDLER_PROTOCOL_FAMILY_MANAGER_DELETE, [CAP_ACCOUNT_POOL, CAP_PROTOCOL, CAP_BROWSER], successFailureDataContract()),

    // MuMu login
    ...loginNodeDefinitions({
      handlers: {
        initialize: HANDLER_MUMU_INITIALIZE,
        openLoginPage: HANDLER_MUMU_OPEN_LOGIN_PAGE,
        fillIdentifier: HANDLER_MUMU_FILL_IDENTIFIER,
        fillPassword: HANDLER_MUMU_FILL_PASSWORD,
        handleTwoFactor: HANDLER_MUMU_HANDLE_TWO_FACTOR,
        loginSuccess: HANDLER_MUMU_LOGIN_SUCCESS,
      },
      initializeTitle: '初始化模拟器与任务环境',
      openPageTitle: '打开系统登录页',
      build: mumuLoginNodeDefinition,
      emulatorMode: true,
    }),
    mumuLoginNodeDefinition(NODE_COMPLETE, '完成与释放资源', HANDLER_MUMU_COMPLETE, [CAP_ACCOUNT_POOL, CAP_EMULATOR, CAP_PROXY, CAP_SMS], allResultDataContract()),
  ];
}
