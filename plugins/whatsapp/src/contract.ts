export const TASK_TYPE_WHATSAPP = 'whatsapp';
export const MODULE_WHATSAPP = 'whatsapp';

export const WORKFLOW_REGISTRATION = 'registration';

export const NODE_INITIALIZE = 'initialize';
export const NODE_ACQUIRE_PHONE = 'acquire-phone';
export const NODE_SUBMIT_PHONE = 'submit-phone';
export const NODE_REQUEST_SMS = 'request-sms';
export const NODE_ACQUIRE_CODE = 'acquire-code';
export const NODE_SUBMIT_CODE = 'submit-code';
export const NODE_VERIFY_LOGIN = 'verify-login';
export const NODE_COMPLETE = 'complete';

export const SIGNAL_PHONE_REJECTED = 'phone_rejected';

export const HANDLER_INITIALIZE = 'whatsapp.registration.initialize';
export const HANDLER_ACQUIRE_PHONE = 'whatsapp.registration.acquire_phone';
export const HANDLER_SUBMIT_PHONE = 'whatsapp.registration.submit_phone';
export const HANDLER_REQUEST_SMS = 'whatsapp.registration.request_sms';
export const HANDLER_ACQUIRE_CODE = 'whatsapp.registration.acquire_code';
export const HANDLER_SUBMIT_CODE = 'whatsapp.registration.submit_code';
export const HANDLER_VERIFY_LOGIN = 'whatsapp.registration.verify_login';
export const HANDLER_COMPLETE = 'whatsapp.registration.complete';

export const MODULE_SETTING_BASE_URL = 'baseUrl';
export const MODULE_SETTING_BASIC_AUTH_PASSWORD = 'basicAuthPassword';

export const RUNTIME_STATE_REGISTRATION = 'whatsapp.registration.runtime';
export const RUNTIME_STATE_PROXY = 'whatsapp.runtime.proxy';

export const DEFAULT_BASE_URL = 'http://127.0.0.1:8082';

export function smsServiceCodes(): Record<string, string> {
  return {
    local: 'wa',
    '5sim': 'whatsapp',
    'hero-sms': 'wa',
    smsbower: 'wa',
    nexsms: 'wa',
    'nexsms-v2': 'wa',
    'nexsms-premium': 'wa',
  };
}
