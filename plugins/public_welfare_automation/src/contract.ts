export const TASK_TYPE_PUBLIC_WELFARE_AUTOMATION = 'public_welfare_automation';
export const MODULE_PUBLIC_WELFARE_AUTOMATION = 'public_welfare_automation';
export const PERSISTENCE_NAMESPACE = 'general_automation';

export const WORKFLOW_PUBLIC_WELFARE_CHECKIN = 'public_welfare_checkin';
export const WORKFLOW_CHATFLOWS_CHECKIN = 'chatflows_checkin';
export const WORKFLOW_ANY_KEEPALIVE = 'any_keepalive';
export const WORKFLOW_CASA_CHECKIN = 'casa_checkin';

export const NODE_INITIALIZE = 'initialize';
export const NODE_CHECKIN = 'checkin';
export const NODE_HOTARU_CHECKIN = 'hotaru-checkin';
export const NODE_NHH_CHECKIN = 'nhh-checkin';
export const NODE_CIALLO_CHECKIN = 'ciallo-checkin';
export const NODE_RUNANYTIME_CHECKIN = 'runanytime-checkin';
export const NODE_AGENTROUTER_CHECKIN = 'agentrouter-checkin';
export const NODE_COMPLETE = 'complete';
export const NODE_CHATFLOWS_INITIALIZE = 'chatflows-initialize';
export const NODE_CHATFLOWS_CHECKIN = 'chatflows-checkin';
export const NODE_CHATFLOWS_COMPLETE = 'chatflows-complete';
export const NODE_ANY_KEEPALIVE = 'any-keepalive';
export const NODE_ANY_KEEPALIVE_DONE = 'any-keepalive-complete';
export const NODE_CASA_CHECKIN = 'casa-checkin';
export const NODE_CASA_COMPLETE = 'casa-complete';

export const HANDLER_INITIALIZE = 'public_welfare_automation.public_welfare_checkin.initialize';
export const HANDLER_CHECKIN = 'public_welfare_automation.public_welfare_checkin.anyrouter';
export const HANDLER_HOTARU_CHECKIN = 'public_welfare_automation.public_welfare_checkin.hotaru';
export const HANDLER_NHH_CHECKIN = 'public_welfare_automation.public_welfare_checkin.nhh';
export const HANDLER_CIALLO_CHECKIN = 'public_welfare_automation.public_welfare_checkin.ciallo';
export const HANDLER_RUNANYTIME_CHECKIN = 'public_welfare_automation.public_welfare_checkin.runanytime';
export const HANDLER_AGENTROUTER_CHECKIN = 'public_welfare_automation.public_welfare_checkin.agentrouter';
export const HANDLER_COMPLETE = 'public_welfare_automation.public_welfare_checkin.complete';
export const HANDLER_CHATFLOWS_INITIALIZE = 'public_welfare_automation.chatflows.initialize';
export const HANDLER_CHATFLOWS_CHECKIN = 'public_welfare_automation.chatflows.checkin';
export const HANDLER_CHATFLOWS_COMPLETE = 'public_welfare_automation.chatflows.complete';
export const HANDLER_ANY_KEEPALIVE = 'public_welfare_automation.any_keepalive.call';
export const HANDLER_ANY_KEEPALIVE_DONE = 'public_welfare_automation.any_keepalive.complete';
export const HANDLER_CASA_CHECKIN = 'public_welfare_automation.casa.checkin';
export const HANDLER_CASA_COMPLETE = 'public_welfare_automation.casa.complete';

export const RUNTIME_ACTION_SUBMIT_INFORMATION = 'submit_information';
export const RUNTIME_SIGNAL_CONTINUE = 'continue';

export const CHECKIN_SIGNAL_SITE_EXCEPTION = 'site_exception';

export const MODULE_SETTING_CHECKIN_PLAN_MODE = 'checkinPlanMode';

export const MODULE_SETTING_ANYROUTER_LOGIN_METHOD = 'anyRouterLoginMethod';
export const MODULE_SETTING_ANYROUTER_USERNAME = 'anyRouterUsername';
export const MODULE_SETTING_ANYROUTER_PASSWORD = 'anyRouterPassword';
export const ANYROUTER_LOGIN_DISABLED = 'disabled';
export const ANYROUTER_LOGIN_PASSWORD = 'password';
export const ANYROUTER_LOGIN_LINUXDO = 'linuxdo';
export const ANYROUTER_LOGIN_MANUAL = 'manual';

export const MODULE_SETTING_HOTARU_LOGIN_METHOD = 'hotaruLoginMethod';
export const MODULE_SETTING_HOTARU_USERNAME = 'hotaruUsername';
export const MODULE_SETTING_HOTARU_PASSWORD = 'hotaruPassword';
export const HOTARU_LOGIN_DISABLED = 'disabled';
export const HOTARU_LOGIN_PASSWORD = 'password';
export const HOTARU_LOGIN_LINUXDO = 'linuxdo';
export const HOTARU_LOGIN_MANUAL = 'manual';

export const MODULE_SETTING_NHH_LOGIN_METHOD = 'nhhLoginMethod';
export const MODULE_SETTING_NHH_USERNAME = 'nhhUsername';
export const MODULE_SETTING_NHH_PASSWORD = 'nhhPassword';
export const NHH_LOGIN_DISABLED = 'disabled';
export const NHH_LOGIN_PASSWORD = 'password';
export const NHH_LOGIN_LINUXDO = 'linuxdo';
export const NHH_LOGIN_MANUAL = 'manual';

export const MODULE_SETTING_CIALLO_LOGIN_METHOD = 'cialloLoginMethod';
export const MODULE_SETTING_CIALLO_TURNSTILE_TIMEOUT_SECONDS = 'cialloTurnstileTimeoutSeconds';
export const CIALLO_LOGIN_DISABLED = 'disabled';
export const CIALLO_LOGIN_LINUXDO = 'linuxdo';

export const MODULE_SETTING_RUNANYTIME_LOGIN_METHOD = 'runAnyTimeLoginMethod';
export const RUNANYTIME_LOGIN_DISABLED = 'disabled';
export const RUNANYTIME_LOGIN_LINUXDO = 'linuxdo';

export const MODULE_SETTING_AGENTROUTER_LOGIN_METHOD = 'agentRouterLoginMethod';
export const MODULE_SETTING_AGENTROUTER_USERNAME = 'agentRouterUsername';
export const MODULE_SETTING_AGENTROUTER_PASSWORD = 'agentRouterPassword';
export const AGENTROUTER_LOGIN_DISABLED = 'disabled';
export const AGENTROUTER_LOGIN_PASSWORD = 'password';

export const MODULE_SETTING_CHATFLOWS_USERNAME = 'chatflowsUsername';
export const MODULE_SETTING_CHATFLOWS_PASSWORD = 'chatflowsPassword';

export const MODULE_SETTING_CASA_EMAIL = 'casaEmail';
export const MODULE_SETTING_CASA_PASSWORD = 'casaPassword';
export const CASA_DEFAULT_BASE_URL = 'https://apikey.casa';

export const CHECKIN_TURNSTILE_DEFAULT_TIMEOUT_SECONDS = 60;

export const MODULE_SETTING_LINUXDO_LOGIN_METHOD = 'linuxDoLoginMethod';
export const MODULE_SETTING_LINUXDO_USERNAME = 'linuxDoUsername';
export const MODULE_SETTING_LINUXDO_PASSWORD = 'linuxDoPassword';
export const LINUXDO_LOGIN_DISABLED = 'disabled';
export const LINUXDO_LOGIN_PASSWORD = 'password';
export const LINUXDO_LOGIN_MANUAL = 'manual';

export const MODULE_SETTING_ANY_KEEPALIVE_PLATFORM_URL = 'anyKeepAlivePlatformUrl';
export const MODULE_SETTING_ANY_KEEPALIVE_API_KEY = 'anyKeepAliveApiKeys';
export const MODULE_SETTING_ANY_KEEPALIVE_MODEL = 'anyKeepAliveModel';
export const MODULE_SETTING_ANY_KEEPALIVE_AGENT = 'anyKeepAliveAgent';
export const MODULE_SETTING_ANY_KEEPALIVE_CLAUDE_1M_CONTEXT = 'anyKeepAliveClaude1MContext';
export const MODULE_SETTING_ANY_KEEPALIVE_SESSION_MODE = 'anyKeepAliveSessionMode';
export const MODULE_SETTING_ANY_KEEPALIVE_MESSAGES = 'anyKeepAliveMessages';
export const MODULE_SETTING_ANY_KEEPALIVE_RANDOM_MESSAGE = 'anyKeepAliveRandomMessage';
export const MODULE_SETTING_ANY_KEEPALIVE_TRY_UNTIL_SUCCESS = 'anyKeepAliveTryUntilSuccess';
export const MODULE_SETTING_ANY_KEEPALIVE_RANDOM_APPEND_TEXT = 'anyKeepAliveRandomAppendText';
export const ANY_KEEPALIVE_SESSION_MODE_NEW = 'per_run';
export const ANY_KEEPALIVE_SESSION_MODE_PERSISTENT = 'persistent';
