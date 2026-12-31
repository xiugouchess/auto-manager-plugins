export const TASK_TYPE_RUNTIME_DIAGNOSTICS = 'runtime_diagnostics';
export const MODULE_RUNTIME_DIAGNOSTICS = 'runtime_diagnostics';

export const WORKFLOW_BROWSER_PROBE = 'browser_probe';
export const WORKFLOW_CONTROL_NODE_PROBE = 'control_node_probe';
export const WORKFLOW_GPU_CONTROL_NODE_PROBE = 'gpu_control_node_probe';
export const WORKFLOW_RECAPTCHA_INSPECTION = 'recaptcha_inspection';
export const WORKFLOW_RECAPTCHA_SOLVE = 'recaptcha_solve';
export const WORKFLOW_TURNSTILE_DIAGNOSTIC = 'turnstile_diagnostic';
export const WORKFLOW_RECAPTCHA_QUEUE = 'recaptcha_queue';
export const WORKFLOW_CAPTCHA_DIAGNOSTIC = 'captcha_diagnostic';
export const WORKFLOW_CAPABILITY_CHECK = 'browser_capability_check';
export const WORKFLOW_PROTOCOL_SESSION_CHECK = 'protocol_session_check';
export const WORKFLOW_HCAPTCHA_DATASET_COLLECTION = 'hcaptcha_dataset_collection';
export const WORKFLOW_HCAPTCHA_3X3_TEST = 'hcaptcha_3x3_test';

export const NODE_CAPABILITY_CHECK = 'browser-capability-check';
export const NODE_PROTOCOL_SESSION_INIT = 'protocol-session-initialize';
export const NODE_PROTOCOL_SESSION_CHECK = 'protocol-session-check';
export const NODE_CAPTCHA_DIAGNOSTIC = 'captcha-diagnostic';
export const NODE_BROWSER_PROBE_INIT = 'browser-probe-initialize';
export const NODE_BROWSER_PROBE_OPEN = 'browser-probe-open-url';
export const NODE_RESOURCE_PROBE = 'resource-probe';
export const NODE_RECAPTCHA_INSPECT = 'recaptcha-inspect';
export const NODE_RECAPTCHA_SOLVE = 'recaptcha-solve';
export const NODE_TURNSTILE_OPEN = 'turnstile-diagnostic-open-seekai';
export const NODE_TURNSTILE_RUN = 'turnstile-diagnostic-run';
export const NODE_RECAPTCHA_QUEUE = 'recaptcha-queue';
export const NODE_BROWSER_PROBE_COMPLETE = 'browser-probe-complete';

export const NODE_HCAPTCHA_DATASET_INIT = 'hcaptcha-dataset-collection-initialize';
export const NODE_HCAPTCHA_DATASET_LOGIN = 'hcaptcha-dataset-collection-login';
export const NODE_HCAPTCHA_DATASET_RUN = 'hcaptcha-dataset-collection-run';
export const NODE_HCAPTCHA_DATASET_COMPLETE = 'hcaptcha-dataset-collection-complete';

export const NODE_HCAPTCHA_3X3_INIT = 'hcaptcha-3x3-initialize';
export const NODE_HCAPTCHA_3X3_OPEN_SIGNUP = 'hcaptcha-3x3-open-signup';
export const NODE_HCAPTCHA_3X3_FILL_IDENTITY = 'hcaptcha-3x3-fill-identity';
export const NODE_HCAPTCHA_3X3_SOLVE_CAPTCHA = 'hcaptcha-3x3-solve-captcha';
export const NODE_HCAPTCHA_3X3_COMPLETE = 'hcaptcha-3x3-complete';

export const HANDLER_CAPABILITY_CHECK = 'runtime_diagnostics.browser_probe.capability_check';
export const HANDLER_PROTOCOL_SESSION_INIT =
  'runtime_diagnostics.browser_probe.protocol_session_initialize';
export const HANDLER_PROTOCOL_SESSION_CHECK =
  'runtime_diagnostics.browser_probe.protocol_session_check';
export const HANDLER_CAPTCHA_DIAGNOSTIC = 'runtime_diagnostics.browser_probe.captcha_diagnostic';
export const HANDLER_BROWSER_PROBE_INIT = 'runtime_diagnostics.browser_probe.initialize';
export const HANDLER_BROWSER_PROBE_OPEN = 'runtime_diagnostics.browser_probe.open_url';
export const HANDLER_RESOURCE_PROBE = 'runtime_diagnostics.browser_probe.resource_probe';
export const HANDLER_RECAPTCHA_INSPECT = 'runtime_diagnostics.browser_probe.inspect_recaptcha';
export const HANDLER_RECAPTCHA_SOLVE = 'runtime_diagnostics.browser_probe.solve_recaptcha';
export const HANDLER_TURNSTILE_OPEN = 'runtime_diagnostics.browser_probe.open_turnstile_diagnostic';
export const HANDLER_TURNSTILE_RUN = 'runtime_diagnostics.browser_probe.run_turnstile_diagnostic';
export const HANDLER_RECAPTCHA_QUEUE = 'runtime_diagnostics.browser_probe.test_recaptcha_queue';
export const HANDLER_BROWSER_PROBE_COMPLETE = 'runtime_diagnostics.browser_probe.complete';

export const HANDLER_HCAPTCHA_DATASET_INIT = 'runtime_diagnostics.hcaptcha_dataset.initialize';
export const HANDLER_HCAPTCHA_DATASET_LOGIN = 'runtime_diagnostics.hcaptcha_dataset.login';
export const HANDLER_HCAPTCHA_DATASET_RUN = 'runtime_diagnostics.hcaptcha_dataset.run';
export const HANDLER_HCAPTCHA_DATASET_COMPLETE = 'runtime_diagnostics.hcaptcha_dataset.complete';

export const HANDLER_HCAPTCHA_3X3_INIT = 'runtime_diagnostics.hcaptcha_3x3.initialize';
export const HANDLER_HCAPTCHA_3X3_OPEN_SIGNUP = 'runtime_diagnostics.hcaptcha_3x3.open_signup';
export const HANDLER_HCAPTCHA_3X3_FILL_IDENTITY = 'runtime_diagnostics.hcaptcha_3x3.fill_identity';
export const HANDLER_HCAPTCHA_3X3_SOLVE_CAPTCHA = 'runtime_diagnostics.hcaptcha_3x3.solve_captcha';
export const HANDLER_HCAPTCHA_3X3_COMPLETE = 'runtime_diagnostics.hcaptcha_3x3.complete';

export const MODULE_SETTING_CAPTCHA_URL = 'captchaPageUrl';
export const MODULE_SETTING_CAPTCHA_TYPE = 'captchaType';
export const MODULE_SETTING_CAPTCHA_MODE = 'captchaMode';
export const MODULE_SETTING_CAPTCHA_SAMPLES = 'captchaSamples';
export const MODULE_SETTING_CAPTCHA_SITE_KEY = 'captchaSiteKey';

export const MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE = 'hcaptchaDatasetTargetSite';
export const MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR = 'hcaptchaDatasetSaveDir';
export const MODULE_SETTING_HCAPTCHA_DATASET_LOOPS = 'hcaptchaDatasetLoops';
export const MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS =
  'hcaptchaDatasetRunningTimeSeconds';
export const MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES = 'hcaptchaDatasetRequestTypes';
export const MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_LOGIN_METHOD = 'linuxDoLoginMethod';
export const MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_USERNAME = 'linuxDoUsername';
export const MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_PASSWORD = 'linuxDoPassword';
export const HCAPTCHA_DATASET_TARGET_LINUXDO = 'linuxdo';
export const HCAPTCHA_DATASET_TARGET_DEMO_A = 'demo_a';
export const HCAPTCHA_DATASET_DEMO_A_URL = 'https://accounts.hcaptcha.com/demo';
export const LINUXDO_LOGIN_PASSWORD = 'password';
export const LINUXDO_LOGIN_MANUAL = 'manual';
export const RUNTIME_ACTION_SUBMIT_INFORMATION = 'submitInformation';
export const RUNTIME_SIGNAL_CONTINUE = 'continue';
export const HCAPTCHA_DATASET_DEFAULT_LOOPS = 10;
export const HCAPTCHA_DATASET_DEFAULT_RUNNING_TIME_SECONDS = 600;

export const MODULE_SETTING_BROWSER_PROBE_URLS = 'browserProbeUrls';
export const MODULE_SETTING_BROWSER_PROBE_WAIT_SECONDS = 'browserProbeWaitSeconds';
export const MODULE_SETTING_BROWSER_PROBE_FAIL_ON_OPEN = 'browserProbeFailOnOpen';
export const BROWSER_PROBE_DEFAULT_WAIT_SECONDS = 60;

export const MODULE_SETTING_TURNSTILE_CLICK_METHOD = 'turnstileClickMethod';
export const MODULE_SETTING_TURNSTILE_TIMEOUT_SECONDS = 'turnstileTimeoutSeconds';
export const TURNSTILE_DEFAULT_CLICK_METHOD = 'native';
export const TURNSTILE_DEFAULT_TIMEOUT_SECONDS = 60;

export const MODULE_SETTING_RECAPTCHA_SOLVE_COMPLETION_MODE = 'recaptchaSolveCompletionMode';
export const MODULE_SETTING_RECAPTCHA_SOLVE_ROUND_LIMIT = 'recaptchaSolveRoundLimit';
export const RECAPTCHA_SOLVE_COMPLETION_FIXED_ROUNDS = 'fixed_rounds';
export const RECAPTCHA_SOLVE_COMPLETION_TOKEN = 'token';
export const RECAPTCHA_SOLVE_DEFAULT_ROUND_LIMIT = 3;
export const RECAPTCHA_SOLVE_MAX_ROUND_LIMIT = 15;

export const MODULE_SETTING_BILLING_COUNTRY = 'billingCountry';
export const MODULE_SETTING_FIRST_NAME = 'firstName';
export const MODULE_SETTING_LAST_NAME = 'lastName';

export const DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS = 120;
export const ACCOUNT_SOURCE_MANUAL = 'manual';
export const ACCOUNT_SELECTION_AUTO = 'auto';

export const NEXBROWSER_DEFAULT_API_BASE_URL = 'https://api.nexbrowser.com';
export const NEXBROWSER_DEFAULT_APP_VERSION = '2.0.7';
export const NEXBROWSER_CAPTCHA_CHALLENGE_URL = 'http://127.0.0.1:45535/';
export const NEXBROWSER_CAPTCHA_TIMEOUT_SECONDS = 600;
