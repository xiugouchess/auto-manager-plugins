import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  ACCOUNT_STATUS,
  POOL,
  accountWebSessionKey,
  browserExportWebSession,
  browserGetState,
  buildAccountPoolRequest,
  buildProxyRequest,
  controlNodesBorrowBrowserForProtocol,
  controlNodesFinalizeProtocol,
  controlNodesInitBrowser,
  controlNodesInitBrowserProtocol,
  controlNodesInitProtocol,
  controlNodesReleaseBrowser,
  findGoogleByEmail,
  findOAuthClient,
  listOAuthClients,
  openProtocolClient,
  parseTotpSecret,
  proxyReleaseLease,
  proxyReleaseTask,
  proxyResolveBrowser,
  proxyRuntimeState,
  releaseTaskAccounts,
  resolveAccountPool,
  runtimeLog,
  runtimeNow,
  runtimeSetRunAccount,
  runtimeSetRunProxy,
  runtimeSleep,
  runtimeStateGet,
  runtimeStateSet,
  setAccountPluginData,
  setAccountStatus,
  smsAcquirePhone,
  smsEnabled,
  smsPrepareAdditionalCode,
  smsReportUsage,
  smsWaitCode,
  snapshotHasSessionData,
  totpGenerate,
  upsertGoogleAccount,
  webSessionLoad,
  webSessionSave,
  type AccountPoolBinding,
  type AccountRecord,
  type AccountRef,
  type ControlNode,
  type ProtocolClientConfig,
  type ProtocolClientHandle,
  type ProxyRuntimeState,
  type SMSUsageResult,
} from '@am/compat';
import {
  ACCOUNT_ANTIGRAVITY_STATUS_CANNOT_DOWNGRADE,
  ACCOUNT_ANTIGRAVITY_STATUS_FIRST_REQUIRED,
  ACCOUNT_ANTIGRAVITY_STATUS_NORMAL,
  ACCOUNT_ANTIGRAVITY_STATUS_UNKNOWN,
  ACCOUNT_ANTIGRAVITY_STATUS_UNVERIFIED,
  ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_CANNOT_DOWNGRADE,
  ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_FIRST_REQUIRED,
  ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_FIRST_VERIFIED_SECOND_PENDING,
  ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_NORMAL,
  ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_UNKNOWN,
  ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_UNVERIFIED,
  ACCOUNT_FAMILY_PLAN_UNKNOWN,
  ACCOUNT_FAMILY_ROLE_MANAGER,
  ACCOUNT_FAMILY_ROLE_MEMBER,
  ACCOUNT_FAMILY_ROLE_UNJOINED,
  ACCOUNT_FIELD_ACCOUNT_PLAN,
  ACCOUNT_FIELD_ACCOUNT_REGION,
  ACCOUNT_FIELD_ANTIGRAVITY_APPEAL_SUBMITTED_AT,
  ACCOUNT_FIELD_ANTIGRAVITY_BAN_COUNT,
  ACCOUNT_FIELD_ANTIGRAVITY_BANNED_AT,
  ACCOUNT_FIELD_ANTIGRAVITY_RT,
  ACCOUNT_FIELD_ANTIGRAVITY_STATUS,
  ACCOUNT_FIELD_ANTIGRAVITY_VERIFICATION_STATUS,
  ACCOUNT_FIELD_COLAB_RT,
  ACCOUNT_FIELD_FAMILY_GROUP,
  ACCOUNT_FIELD_FAMILY_HISTORY,
  ACCOUNT_FIELD_FAMILY_JOINED_AT,
  ACCOUNT_FIELD_FAMILY_PLAN,
  ACCOUNT_FIELD_FAMILY_ROLE,
  ACCOUNT_FIELD_GCP_VERIFICATION_STATUS,
  ACCOUNT_FIELD_GMAIL_STATUS,
  ACCOUNT_FIELD_PLAY_REGION,
  ACCOUNT_FIELD_PROXY_IDENTITY,
  ACCOUNT_FIELD_PROXY_SOURCE,
  ACCOUNT_FIELD_RISK_STATUS,
  ACCOUNT_FIELD_SECURITY_RISK_STATUS,
  ACCOUNT_FIELD_SECURITY_STATUS,
  ACCOUNT_GCP_VERIFICATION_STATUS_UNKNOWN,
  ACCOUNT_GMAIL_STATUS_NORMAL,
  ACCOUNT_PLAY_REGION_NONE,
  ACCOUNT_RISK_STATUS_BANNED,
  ACCOUNT_RISK_STATUS_FACE_VERIFICATION,
  ACCOUNT_RISK_STATUS_LOGIN_RISK_CONTROLLED,
  ACCOUNT_RISK_STATUS_ORIGINAL_PHONE_REQUIRED,
  ACCOUNT_RISK_STATUS_PHONE_VERIFICATION,
  ACCOUNT_RISK_STATUS_POST_LOGIN_FACE,
  ACCOUNT_RISK_STATUS_RISK_CONTROLLED,
  FAMILY_EXECUTION_RANGE_DELETE,
  FAMILY_EXECUTION_RANGE_MEMBER,
  FAMILY_EXECUTION_RANGE_REMOVE,
  KEEP_ALIVE_STICKY_PROXY_POLICY_KEEP_INITIAL,
  MANUAL_ADD_OAUTH_MODE_AUTO,
  MANUAL_ADD_OAUTH_MODE_MANUAL,
  MANUAL_ADD_OAUTH_MODE_SELECT,
  MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED,
  MODULE_SETTING_ANTIGRAVITY_BAN_APPEAL_ENABLED,
  MODULE_SETTING_AUTO_PROVISION_ENABLED,
  MODULE_SETTING_CHANGE_COUNTRY_ENABLED,
  MODULE_SETTING_CHANGE_LANGUAGE_ENABLED,
  MODULE_SETTING_CHECK_ANTIGRAVITY_ENABLED,
  MODULE_SETTING_CHECK_FAMILY_COOLDOWN_ENABLED,
  MODULE_SETTING_CHECK_FAMILY_ENABLED,
  MODULE_SETTING_CHECK_GCP_ENABLED,
  MODULE_SETTING_CHECK_PERSONAL_PLAN_ENABLED,
  MODULE_SETTING_CHECK_PLAY_REGION_ENABLED,
  MODULE_SETTING_CHECK_REGION_ENABLED,
  MODULE_SETTING_CLEAR_SECURITY_ALERTS_ENABLED,
  MODULE_SETTING_COLAB_AUTH_ENABLED,
  MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED,
  MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY,
  MODULE_SETTING_NEW_PASSWORD,
  MODULE_SETTING_OAUTH_ENABLED,
  MODULE_SETTING_PASSWORD_CHANGE_MODE,
  MODULE_SETTING_REVOKE_ANTIGRAVITY_ENABLED,
  MODULE_SETTING_SIGNOUT_BROWSER_SESSIONS_ENABLED,
  MODULE_SETTING_SIGNOUT_MOBILE_DEVICES_ENABLED,
  MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED,
  MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED,
  MODULE_SETTING_WORKBUDDY_AUTH_ENABLED,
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
  NODE_KEEP_ALIVE,
  NODE_LOGIN_SUCCESS,
  NODE_OAUTH_CALLBACK,
  NODE_OAUTH_CHOOSE_ACCOUNT,
  NODE_OAUTH_CONSENT,
  NODE_OAUTH_EXCHANGE,
  NODE_OAUTH_OPEN_AUTHORIZATION,
  NODE_OAUTH_SAVE,
  NODE_OAUTH_WARNING,
  NODE_REVOKE_ANTIGRAVITY,
  NODE_SIGNOUT_MOBILE_DEVICES,
  NODE_WORKBUDDY_AUTHORIZE,
  PASSWORD_CHANGE_MODE_OFF,
  PROXY_SCOPE_QR,
  SIGNAL_ANTIGRAVITY_AUTH_REQUIRED,
  SIGNAL_AUTO_PROVISION_REQUIRED,
  SIGNAL_CHANGE_COUNTRY_REQUIRED,
  SIGNAL_CHANGE_LANGUAGE_REQUIRED,
  SIGNAL_CHANGE_PASSWORD_REQUIRED,
  SIGNAL_CHANGE_TWO_FACTOR_REQUIRED,
  SIGNAL_CHECK_ANTIGRAVITY_REQUIRED,
  SIGNAL_CHECK_FAMILY_REQUIRED,
  SIGNAL_CHECK_GCP_REQUIRED,
  SIGNAL_CHECK_REGION_REQUIRED,
  SIGNAL_CLEAR_SECURITY_ALERTS_REQUIRED,
  SIGNAL_COLAB_AUTH_REQUIRED,
  SIGNAL_COMPLETE_REQUIRED,
  SIGNAL_ENSURE_TWO_FACTOR_ENABLED_REQUIRED,
  SIGNAL_KEEP_ALIVE_REQUIRED,
  SIGNAL_OAUTH_REQUIRED,
  SIGNAL_REVOKE_ANTIGRAVITY_REQUIRED,
  SIGNAL_SIGNOUT_MOBILE_DEVICES_REQUIRED,
  SIGNAL_WORKBUDDY_AUTH_REQUIRED,
  TASK_TYPE_GOOGLE,
  WORKFLOW_ANTIGRAVITY_APPEAL,
  isGoogleAccountWorkflow,
  isGoogleFamilyWorkflow,
  resolveAntigravityBanHistoryUpdate,
  resolveAntigravityVerificationStatusUpdate,
} from './contract.ts';
import { normalizeISO2 } from './country.ts';
import {
  familyExecutionRange,
  oauthClientFromModuleConfig,
  type ManualAddAccount,
} from './config/manual_add_account.ts';
import {
  hasImportFieldSeparator,
  parseGoogleAccountQuickFill,
} from './config/batch_preflight.ts';
import { newOAuthState } from './oauth/oauth.ts';

// --- State Keys ---

export const STATE_ACCOUNT_BINDING = 'google.runtime.account_binding';
export const STATE_PROXY_BINDING = 'google.runtime.proxy_binding';
export const STATE_BROWSER_NODE = 'google.runtime.browser_node';
export const STATE_BROWSER_ASSISTING = 'google.runtime.browser_assisting';
export const STATE_PERSISTENCE_KEY = 'google.runtime.persistence_key';
export const STATE_PERSISTENCE_MODE = 'google.runtime.persistence_mode';
export const STATE_DISCARD_PERSISTENCE = 'google.runtime.discard_persistence';
export const STATE_PROTOCOL_HANDLE = 'google.runtime.protocol_handle';
export const STATE_PROTOCOL_SNAPSHOT = 'google.runtime.protocol_snapshot';
export const STATE_LOGIN_STATE_OWNER = 'google.runtime.login_state_owner';
export const STATE_SMS_LEASE = 'google.runtime.sms_lease';

export const STATE_TWO_FACTOR_SECRET = 'google_runtime_two_factor_secret';
export const STATE_PHONE_NUMBER = 'google_runtime_phone_number';
export const STATE_PHONE_CODE_URL = 'google_runtime_phone_code_url';
export const STATE_LAST_PLATFORM_PHONE_CODE = 'google_runtime_last_platform_phone_code';
export const STATE_RECOVERY_EMAIL = 'google_runtime_recovery_email';
export const STATE_MANUAL_ADD_MODE = 'google_runtime_manual_add_mode';
export const STATE_MANUAL_ADD_EXISTING = 'google_runtime_manual_add_existing';
export const STATE_DB_PASSWORD = 'google_runtime_db_password';
export const STATE_DB_TWO_FACTOR_SECRET = 'google_runtime_db_two_factor_secret';
export const STATE_DB_RECOVERY_EMAIL = 'google_runtime_db_recovery_email';
export const STATE_DB_PHONE_NUMBER = 'google_runtime_db_phone_number';
export const STATE_DB_PHONE_CODE_URL = 'google_runtime_db_phone_code_url';
export const STATE_VERIFIED_PASSWORD = 'google_runtime_verified_password';
export const STATE_VERIFIED_TWO_FACTOR_SECRET = 'google_runtime_verified_two_factor_secret';
export const STATE_VERIFIED_RECOVERY_EMAIL = 'google_runtime_verified_recovery_email';
export const STATE_ORIGINAL_EMAIL_LOGIN_RETRIED = 'google_runtime_original_email_login_retried';
export const STATE_SOMETHING_WENT_WRONG_RETRIES = 'google_runtime_something_went_wrong_retries';
export const STATE_APPEAL_CONTACT_DOMAIN = 'google_runtime_appeal_contact_domain';
export const STATE_QR_SWITCH_HK_PROXY = 'google_runtime_qr_switch_hk_proxy';
export const STATE_QR_PROXY_CONFIG = 'google_runtime_qr_proxy_config';
export const STATE_QR_PROXY_IDENTITY = 'google_runtime_qr_proxy_identity';
export const STATE_WORKSPACE_CHECKOUT_LOGGED_IN = 'google_runtime_workspace_checkout_logged_in';

export const STATE_MANUAL_ADD_OAUTH_STATE = 'google_manual_add_oauth_state';
export const STATE_MANUAL_ADD_OAUTH_CODE = 'google_manual_add_oauth_code';
export const STATE_MANUAL_ADD_REFRESH_TOKEN = 'google_manual_add_refresh_token';
export const STATE_MANUAL_ADD_CLIENT_ID = 'google_manual_add_client_id';
export const STATE_MANUAL_ADD_CLIENT_SECRET = 'google_manual_add_client_secret';
export const STATE_MANUAL_ADD_STORED_CLIENT_ID = 'google_manual_add_stored_client_id';

export const STATE_ANTIGRAVITY_REFRESH_TOKEN = 'google_antigravity_refresh_token';
export const STATE_ANTIGRAVITY_VERIFICATION_SKIPPED = 'google_antigravity_verification_skipped';
export const STATE_COLAB_REFRESH_TOKEN = 'google_colab_refresh_token';
export const STATE_POST_LOGIN_FACE_SHOWN = 'google_post_login_face_shown';

export const STATE_NAV_PROTOCOL_RETRIED_URL = 'google_nav_protocol_retried_url';
export const STATE_ENTERED_LOGIN_FLOW = 'google_runtime_entered_login_flow';

export const LOGIN_STATE_NONE = '';
export const LOGIN_STATE_BROWSER = 'browser';
export const LOGIN_STATE_PROTOCOL = 'protocol';

// --- Task & Resource Types ---

export interface ProxyBinding {
  enabled?: boolean;
  key?: string;
  identity?: string;
  source?: string;
  label?: string;
  scheme?: string;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  ipAddress?: string;
  country?: string;
  countryCode?: string;
  trustedProxy?: boolean;
  adminDefault?: boolean;
  hideGatewayDetail?: boolean;
  sanitizedRegion?: string;
  [key: string]: unknown;
}

export interface TaskNodeItem {
  id?: string;
  name?: string;
  order?: number;
  status?: string;
  resultCode?: string;
  resultMessage?: string;
  [key: string]: unknown;
}

export interface RuntimeTask {
  id?: string;
  syncUid?: string;
  groupId?: number;
  executionId?: string;
  runWorkerId?: string;
  runWorkerIndex?: number;
  parentTaskId?: string;
  ownerScope?: string;
  moduleId?: string;
  name?: string;
  status?: string;
  runAccountPool?: string;
  runAccountId?: string;
  runAccountEmail?: string;
  runIndex?: number;
  runGeneration?: number;
  startedAt?: number;
  lastProxy?: { source?: string; identity?: string };
  persistentData?: Record<string, unknown>;
  batchAccount?: {
    mode?: string;
    email?: string;
    pool?: string;
    id?: string;
    payload?: unknown;
    [key: string]: unknown;
  };
  nodes?: TaskNodeItem[];
  config?: {
    runtime?: {
      workflow?: string;
      executionRange?: string;
      concurrency?: number;
      pauseOnError?: boolean;
      errorAction?: string;
      [key: string]: unknown;
    };
    account?: Record<string, unknown>;
    proxy?: Record<string, unknown>;
    [PROXY_SCOPE_QR]?: Record<string, unknown>;
    sms?: Record<string, unknown>;
    emulator?: Record<string, unknown>;
    webSession?: {
      persistenceMode?: string;
      [key: string]: unknown;
    };
    module?: Record<string, unknown>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface GoogleAccountRecord extends AccountRecord {
  recoveryEmail?: string;
  twoFactorSecret?: string;
  phoneNumber?: string;
  phoneCodeUrl?: string;
  clientId?: string;
  clientSecret?: string;
  token?: string;
}

export interface SMSLease {
  id?: string;
  leaseId?: string;
  phoneNumber?: string;
  countryCode?: string;
  serviceCode?: string;
  provider?: string;
  [key: string]: unknown;
}

// --- State Accessors ---

export function getStateString(key: string): string {
  const res = runtimeStateGet(key);
  return res.exists ? String(res.value ?? '') : '';
}

export function stateValue(key: string): string {
  return getStateString(key).trim();
}

export function hasStateValue(key: string): [string, boolean] {
  const res = runtimeStateGet(key);
  return [String(res.value ?? ''), Boolean(res.exists)];
}

export function setStateString(key: string, value: string): void {
  runtimeStateSet(key, String(value ?? ''));
}

export function getStateJSON<T>(key: string): T | null {
  const res = runtimeStateGet(key);
  if (!res.exists || !res.value) {
    return null;
  }
  try {
    return JSON.parse(res.value) as T;
  } catch {
    return null;
  }
}

export function setStateJSON(key: string, value: unknown): void {
  if (value === null || value === undefined) {
    runtimeStateSet(key, '');
    return;
  }
  runtimeStateSet(key, JSON.stringify(value));
}

const RUNTIME_RESOURCE_KEYS = [
  STATE_ACCOUNT_BINDING,
  STATE_PROXY_BINDING,
  STATE_BROWSER_ASSISTING,
  STATE_PERSISTENCE_KEY,
  STATE_PERSISTENCE_MODE,
  STATE_DISCARD_PERSISTENCE,
  STATE_PROTOCOL_HANDLE,
  STATE_PROTOCOL_SNAPSHOT,
  STATE_LOGIN_STATE_OWNER,
  STATE_SMS_LEASE,
  STATE_TWO_FACTOR_SECRET,
  STATE_PHONE_NUMBER,
  STATE_PHONE_CODE_URL,
  STATE_LAST_PLATFORM_PHONE_CODE,
  STATE_RECOVERY_EMAIL,
  STATE_MANUAL_ADD_MODE,
  STATE_MANUAL_ADD_EXISTING,
  STATE_DB_PASSWORD,
  STATE_DB_TWO_FACTOR_SECRET,
  STATE_DB_RECOVERY_EMAIL,
  STATE_DB_PHONE_NUMBER,
  STATE_DB_PHONE_CODE_URL,
  STATE_VERIFIED_PASSWORD,
  STATE_VERIFIED_TWO_FACTOR_SECRET,
  STATE_VERIFIED_RECOVERY_EMAIL,
  STATE_ORIGINAL_EMAIL_LOGIN_RETRIED,
  STATE_SOMETHING_WENT_WRONG_RETRIES,
  STATE_APPEAL_CONTACT_DOMAIN,
  STATE_QR_SWITCH_HK_PROXY,
  STATE_QR_PROXY_CONFIG,
  STATE_QR_PROXY_IDENTITY,
  STATE_WORKSPACE_CHECKOUT_LOGGED_IN,
  STATE_MANUAL_ADD_OAUTH_STATE,
  STATE_MANUAL_ADD_OAUTH_CODE,
  STATE_MANUAL_ADD_REFRESH_TOKEN,
  STATE_MANUAL_ADD_CLIENT_ID,
  STATE_MANUAL_ADD_CLIENT_SECRET,
  STATE_MANUAL_ADD_STORED_CLIENT_ID,
  STATE_ANTIGRAVITY_REFRESH_TOKEN,
  STATE_ANTIGRAVITY_VERIFICATION_SKIPPED,
  STATE_COLAB_REFRESH_TOKEN,
  STATE_POST_LOGIN_FACE_SHOWN,
  STATE_NAV_PROTOCOL_RETRIED_URL,
  STATE_ENTERED_LOGIN_FLOW,
];

export function clearRuntimeResources(includeBrowser = true): void {
  for (const key of RUNTIME_RESOURCE_KEYS) {
    runtimeStateSet(key, '');
  }
  if (includeBrowser) {
    runtimeStateSet(STATE_BROWSER_NODE, '');
  }
}

export function clearRuntimeResourcesExceptBrowser(): void {
  clearRuntimeResources(false);
}

export function snapshotRuntimeResourceState(includeBrowser = true): Record<string, string> {
  const keys = includeBrowser ? [...RUNTIME_RESOURCE_KEYS, STATE_BROWSER_NODE] : [...RUNTIME_RESOURCE_KEYS];
  const snap: Record<string, string> = {};
  for (const key of keys) {
    snap[key] = getStateString(key);
  }
  return snap;
}

export function restoreRuntimeResourceState(snap: Record<string, string>): void {
  for (const [key, val] of Object.entries(snap)) {
    runtimeStateSet(key, val);
  }
}

export function withScopedRuntimeState<T>(fn: () => T): T {
  const saved = snapshotRuntimeResourceState(true);
  clearRuntimeResources(true);
  try {
    return fn();
  } finally {
    restoreRuntimeResourceState(saved);
  }
}

// --- Task Helpers ---

export function asTask(req: NodeRequest): RuntimeTask {
  const rawTask = (req.task && typeof req.task === 'object' ? req.task : {}) as RuntimeTask;
  return {
    ...rawTask,
    ...(req.runGeneration !== undefined ? { runGeneration: req.runGeneration } : {}),
    ...(req.parentTaskId !== undefined ? { parentTaskId: req.parentTaskId } : {}),
    ...(req.executionId !== undefined ? { executionId: req.executionId } : {}),
    ...(req.workerId !== undefined ? { runWorkerId: req.workerId } : {}),
    ...(req.runIndex !== undefined ? { runIndex: req.runIndex } : {}),
    ...(req.batchAccount !== undefined ? { batchAccount: req.batchAccount } : {}),
  } as RuntimeTask;
}

export function taskModuleConfig(task: RuntimeTask): Record<string, unknown> {
  return (task.config?.module && typeof task.config.module === 'object'
    ? task.config.module
    : {}) as Record<string, unknown>;
}

export function taskExecutionId(task: RuntimeTask, req?: NodeRequest): string {
  const exec = String(req?.executionId ?? task.executionId ?? '').trim();
  if (!exec) throw new Error('missing required task identity: executionId');
  return exec;
}

export function parentTaskId(task: RuntimeTask, req?: NodeRequest): string {
  const parent = String(req?.parentTaskId ?? task.parentTaskId ?? '').trim();
  if (!parent) throw new Error('missing required task identity: parentTaskId');
  return parent;
}

export function taskWorkerId(task: RuntimeTask, req?: NodeRequest): string {
  const worker = String(req?.workerId ?? task.runWorkerId ?? task.workerId ?? '').trim();
  if (!worker) throw new Error('missing required task identity: workerId');
  return worker;
}

export function taskWorkerIndex(task: RuntimeTask): number {
  return Number(task.runWorkerIndex ?? 0);
}

export function taskLeaseId(task: RuntimeTask, req?: NodeRequest): string {
  // Browser and proxy leases are isolated by concurrent worker identity.
  return taskWorkerId(task, req);
}

export function nodeOrder(nodes: TaskNodeItem[] | undefined, nodeId: string): number {
  if (!Array.isArray(nodes)) return 0;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (String(n.id ?? '') === nodeId) {
      return Number(n.order ?? 0) > 0 ? Number(n.order) : i + 1;
    }
  }
  return 0;
}

export function taskHasFailureBeforeNode(task: RuntimeTask, nodeId: string): boolean {
  const currentOrder = nodeOrder(task.nodes, nodeId);
  for (const node of task.nodes ?? []) {
    const ord = Number(node.order ?? 0);
    if (currentOrder > 0 && ord >= currentOrder) continue;
    if (node.status === 'failed' || node.resultCode === 'failure') {
      return true;
    }
  }
  return false;
}

export function taskHasExceptionBeforeNode(task: RuntimeTask, nodeId: string): boolean {
  const currentOrder = nodeOrder(task.nodes, nodeId);
  for (const node of task.nodes ?? []) {
    const ord = Number(node.order ?? 0);
    if (currentOrder > 0 && ord >= currentOrder) continue;
    if (node.resultCode === 'exception') {
      return true;
    }
  }
  return false;
}

// --- String / Module Setting Helpers ---

export function firstNonEmptyString(...values: Array<string | undefined | null>): string {
  for (const value of values) {
    const trimmed = String(value ?? '').trim();
    if (trimmed !== '') return trimmed;
  }
  return '';
}

export function googleTwoFASecretsEqual(left: string, right: string): boolean {
  const normalize = (v: string) =>
    String(v ?? '')
      .trim()
      .replace(/[\s-]+/g, '')
      .toUpperCase();
  return normalize(left) === normalize(right);
}

export function googleModuleString(values: Record<string, unknown> | undefined, key: string): string {
  if (!values) return '';
  const v = values[key];
  return typeof v === 'string' ? v.trim() : '';
}

export function googleModuleBool(values: Record<string, unknown> | undefined, key: string): boolean {
  return googleModuleBoolDefault(values, key, false);
}

export function googleModuleBoolDefault(
  values: Record<string, unknown> | undefined,
  key: string,
  defaultValue: boolean,
): boolean {
  if (!values) return defaultValue;
  const v = values[key];
  if (v === null || v === undefined) return defaultValue;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const trimmed = v.trim().toLowerCase();
    if (!trimmed) return defaultValue;
    return trimmed === 'true' || trimmed === '1';
  }
  return defaultValue;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message.trim();
  return String(err ?? '').trim();
}

export function appendLog(level: 'info' | 'warn' | 'error', message: string): void {
  try {
    runtimeLog(level, message);
  } catch {
    // Some lightweight unit tests run without runtimeLog mock.
  }
}

// --- Error Codes & Outcomes ---

export const GOOGLE_ERROR_CODE = {
  ACCOUNT_INVALID: 'google_account_invalid',
  ACCOUNT_BANNED: 'google_account_banned',
  PASSWORD_REJECTED: 'google_password_rejected',
  NEW_PHONE_REQUIRED: 'google_new_phone_required',
  ORIGINAL_PHONE_REQUIRED: 'google_original_phone_required',
  ORIGINAL_EMAIL_REQUIRED: 'google_original_email_required',
  AUTHENTICATOR_UNAVAILABLE: 'google_authenticator_unavailable',
  AUTHENTICATOR_SWITCH_FAILED: 'google_authenticator_switch_failed',
  LOGIN_PAGE_UNRECOGNIZED: 'google_login_page_unrecognized',
  TWO_FACTOR_PAGE_UNRECOGNIZED: 'google_two_factor_page_unrecognized',
  POST_AUTHENTICATOR_UNSUPPORTED: 'google_post_authenticator_unsupported',
  FACE_VERIFICATION_REQUIRED: 'google_face_verification_required',
  POST_LOGIN_FACE_REQUIRED: 'google_post_login_face_verification_required',
  LOGIN_RISK_CONTROLLED: 'google_login_risk_controlled',
  ACCOUNT_RISK_CONTROLLED: 'google_account_risk_controlled',
} as const;

export type GoogleErrorCode = (typeof GOOGLE_ERROR_CODE)[keyof typeof GOOGLE_ERROR_CODE] | string;

export class GoogleWorkflowError extends Error {
  readonly code: GoogleErrorCode;
  readonly causeError?: unknown;

  constructor(code: GoogleErrorCode, message: string, cause?: unknown) {
    const msg = String(message ?? '').trim() || (cause instanceof Error ? cause.message : String(cause ?? '')) || code;
    super(msg);
    this.name = 'GoogleWorkflowError';
    this.code = code;
    this.causeError = cause;
  }
}

export function googleErrorWithCode(
  code: GoogleErrorCode,
  message: string,
  cause?: unknown,
): GoogleWorkflowError {
  return new GoogleWorkflowError(code, message, cause);
}

export function googleErrorCodeFromError(err: unknown): GoogleErrorCode | '' {
  if (err instanceof GoogleWorkflowError && err.code) {
    return err.code;
  }
  if (err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string') {
    const c = (err as { code: string }).code;
    if (c.startsWith('google_')) return c;
  }
  return '';
}

export function googleAccountStatusFromError(err: unknown): string {
  const code = googleErrorCodeFromError(err);
  switch (code) {
    case GOOGLE_ERROR_CODE.ACCOUNT_INVALID:
    case GOOGLE_ERROR_CODE.ACCOUNT_BANNED:
      return ACCOUNT_STATUS.INVALID;
    default:
      return '';
  }
}

export function googleRiskStatusFromError(err: unknown): string {
  const code = googleErrorCodeFromError(err);
  switch (code) {
    case GOOGLE_ERROR_CODE.ACCOUNT_BANNED:
      return ACCOUNT_RISK_STATUS_BANNED;
    case GOOGLE_ERROR_CODE.NEW_PHONE_REQUIRED:
      return ACCOUNT_RISK_STATUS_PHONE_VERIFICATION;
    case GOOGLE_ERROR_CODE.ORIGINAL_PHONE_REQUIRED:
      return ACCOUNT_RISK_STATUS_ORIGINAL_PHONE_REQUIRED;
    case GOOGLE_ERROR_CODE.FACE_VERIFICATION_REQUIRED:
      return ACCOUNT_RISK_STATUS_FACE_VERIFICATION;
    case GOOGLE_ERROR_CODE.POST_LOGIN_FACE_REQUIRED:
      return ACCOUNT_RISK_STATUS_POST_LOGIN_FACE;
    case GOOGLE_ERROR_CODE.LOGIN_RISK_CONTROLLED:
      return ACCOUNT_RISK_STATUS_LOGIN_RISK_CONTROLLED;
    case GOOGLE_ERROR_CODE.ACCOUNT_RISK_CONTROLLED:
      return ACCOUNT_RISK_STATUS_RISK_CONTROLLED;
    default:
      return '';
  }
}

export function failedOutcome(err: unknown): NodeOutcome {
  return {
    status: 'failed',
    signal: 'failed',
    resultCode: 'failure',
    resultMessage: errorMessage(err),
  };
}

export function googleFailedOutcome(err: unknown): NodeOutcome {
  const acctStatus = googleAccountStatusFromError(err);
  if (acctStatus) {
    try {
      setGoogleAccountStatus(acctStatus);
    } catch (statusErr) {
      return failedOutcome(statusErr);
    }
  }
  const riskStatus = googleRiskStatusFromError(err);
  if (riskStatus) {
    try {
      setGoogleRiskStatus(riskStatus);
    } catch (statusErr) {
      return failedOutcome(statusErr);
    }
  }
  return failedOutcome(err);
}

// --- Maintenance Stage Routing ---

export function googleAnyRegionCheckEnabled(values: Record<string, unknown> | undefined): boolean {
  return (
    googleModuleBool(values, MODULE_SETTING_CHECK_REGION_ENABLED) ||
    googleModuleBool(values, MODULE_SETTING_CHECK_PLAY_REGION_ENABLED)
  );
}

export function googleAnyFamilyCheckEnabled(values: Record<string, unknown> | undefined): boolean {
  return (
    googleModuleBool(values, MODULE_SETTING_CHECK_PERSONAL_PLAN_ENABLED) ||
    googleModuleBool(values, MODULE_SETTING_CHECK_FAMILY_COOLDOWN_ENABLED) ||
    googleModuleBool(values, MODULE_SETTING_CHECK_FAMILY_ENABLED)
  );
}

export function googleAnyAntigravityCheckEnabled(values: Record<string, unknown> | undefined): boolean {
  return (
    googleModuleBool(values, MODULE_SETTING_CHECK_ANTIGRAVITY_ENABLED) ||
    googleModuleBool(values, MODULE_SETTING_ANTIGRAVITY_BAN_APPEAL_ENABLED)
  );
}

export function googleAnyDeviceSignoutEnabled(values: Record<string, unknown> | undefined): boolean {
  return (
    googleModuleBool(values, MODULE_SETTING_SIGNOUT_MOBILE_DEVICES_ENABLED) ||
    googleModuleBool(values, MODULE_SETTING_SIGNOUT_BROWSER_SESSIONS_ENABLED)
  );
}

export function googleAnyKeepAliveEnabled(values: Record<string, unknown> | undefined): boolean {
  return googleModuleBool(values, MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED);
}

export function googleDeviceSignoutStageLabel(values: Record<string, unknown> | undefined): string {
  const mobile = googleModuleBool(values, MODULE_SETTING_SIGNOUT_MOBILE_DEVICES_ENABLED);
  const browser = googleModuleBool(values, MODULE_SETTING_SIGNOUT_BROWSER_SESSIONS_ENABLED);
  if (mobile && browser) return '登出设备与会话';
  if (browser) return '登出浏览器会话';
  return '登出手机设备';
}

export function googleNextMaintenanceSignal(values: Record<string, unknown> | undefined): string {
  if (googleAnyRegionCheckEnabled(values)) return SIGNAL_CHECK_REGION_REQUIRED;
  if (googleModuleBool(values, MODULE_SETTING_CHANGE_LANGUAGE_ENABLED)) return SIGNAL_CHANGE_LANGUAGE_REQUIRED;
  if (googleModuleBool(values, MODULE_SETTING_CHANGE_COUNTRY_ENABLED)) return SIGNAL_CHANGE_COUNTRY_REQUIRED;
  if (googleAnyFamilyCheckEnabled(values)) return SIGNAL_CHECK_FAMILY_REQUIRED;
  if (googleAnyAntigravityCheckEnabled(values)) return SIGNAL_CHECK_ANTIGRAVITY_REQUIRED;
  if (googleModuleBool(values, MODULE_SETTING_CHECK_GCP_ENABLED)) return SIGNAL_CHECK_GCP_REQUIRED;
  if (googleModuleBool(values, MODULE_SETTING_CLEAR_SECURITY_ALERTS_ENABLED)) return SIGNAL_CLEAR_SECURITY_ALERTS_REQUIRED;
  if (googleModuleBool(values, MODULE_SETTING_REVOKE_ANTIGRAVITY_ENABLED)) return SIGNAL_REVOKE_ANTIGRAVITY_REQUIRED;
  if (googleAnyDeviceSignoutEnabled(values)) return SIGNAL_SIGNOUT_MOBILE_DEVICES_REQUIRED;
  if (googleModuleBool(values, MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED)) return SIGNAL_CHANGE_TWO_FACTOR_REQUIRED;
  if (googleModuleBool(values, MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED)) return SIGNAL_ENSURE_TWO_FACTOR_ENABLED_REQUIRED;
  const pwdMode = googleModuleString(values, MODULE_SETTING_PASSWORD_CHANGE_MODE);
  if (pwdMode && pwdMode !== PASSWORD_CHANGE_MODE_OFF) return SIGNAL_CHANGE_PASSWORD_REQUIRED;
  if (googleModuleBool(values, MODULE_SETTING_OAUTH_ENABLED)) return SIGNAL_OAUTH_REQUIRED;
  if (googleModuleBool(values, MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED)) return SIGNAL_ANTIGRAVITY_AUTH_REQUIRED;
  if (googleModuleBool(values, MODULE_SETTING_COLAB_AUTH_ENABLED)) return SIGNAL_COLAB_AUTH_REQUIRED;
  if (googleModuleBool(values, MODULE_SETTING_WORKBUDDY_AUTH_ENABLED)) return SIGNAL_WORKBUDDY_AUTH_REQUIRED;
  if (googleModuleBool(values, MODULE_SETTING_AUTO_PROVISION_ENABLED)) return SIGNAL_AUTO_PROVISION_REQUIRED;
  if (googleAnyKeepAliveEnabled(values)) return SIGNAL_KEEP_ALIVE_REQUIRED;
  return SIGNAL_COMPLETE_REQUIRED;
}

export function googleNextMaintenanceSignalAfter(task: RuntimeTask, completedNodeId: string): string {
  const mod = taskModuleConfig(task);
  const passwordMode = googleModuleString(mod, MODULE_SETTING_PASSWORD_CHANGE_MODE);
  const stages: Array<{ nodeId: string; enabled: boolean; signal: string }> = [
    { nodeId: NODE_CHECK_REGION, enabled: googleAnyRegionCheckEnabled(mod), signal: SIGNAL_CHECK_REGION_REQUIRED },
    { nodeId: NODE_CHANGE_LANGUAGE, enabled: googleModuleBool(mod, MODULE_SETTING_CHANGE_LANGUAGE_ENABLED), signal: SIGNAL_CHANGE_LANGUAGE_REQUIRED },
    { nodeId: NODE_CHANGE_COUNTRY, enabled: googleModuleBool(mod, MODULE_SETTING_CHANGE_COUNTRY_ENABLED), signal: SIGNAL_CHANGE_COUNTRY_REQUIRED },
    { nodeId: NODE_CHECK_FAMILY, enabled: googleAnyFamilyCheckEnabled(mod), signal: SIGNAL_CHECK_FAMILY_REQUIRED },
    { nodeId: NODE_CHECK_ANTIGRAVITY, enabled: googleAnyAntigravityCheckEnabled(mod), signal: SIGNAL_CHECK_ANTIGRAVITY_REQUIRED },
    { nodeId: NODE_CHECK_GCP, enabled: googleModuleBool(mod, MODULE_SETTING_CHECK_GCP_ENABLED), signal: SIGNAL_CHECK_GCP_REQUIRED },
    { nodeId: NODE_CLEAR_SECURITY_ALERTS, enabled: googleModuleBool(mod, MODULE_SETTING_CLEAR_SECURITY_ALERTS_ENABLED), signal: SIGNAL_CLEAR_SECURITY_ALERTS_REQUIRED },
    { nodeId: NODE_REVOKE_ANTIGRAVITY, enabled: googleModuleBool(mod, MODULE_SETTING_REVOKE_ANTIGRAVITY_ENABLED), signal: SIGNAL_REVOKE_ANTIGRAVITY_REQUIRED },
    { nodeId: NODE_SIGNOUT_MOBILE_DEVICES, enabled: googleAnyDeviceSignoutEnabled(mod), signal: SIGNAL_SIGNOUT_MOBILE_DEVICES_REQUIRED },
    { nodeId: NODE_CHANGE_TWO_FACTOR, enabled: googleModuleBool(mod, MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED), signal: SIGNAL_CHANGE_TWO_FACTOR_REQUIRED },
    { nodeId: NODE_ENSURE_TWO_FACTOR_ENABLED, enabled: googleModuleBool(mod, MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED), signal: SIGNAL_ENSURE_TWO_FACTOR_ENABLED_REQUIRED },
    { nodeId: NODE_CHANGE_PASSWORD, enabled: passwordMode !== '' && passwordMode !== PASSWORD_CHANGE_MODE_OFF, signal: SIGNAL_CHANGE_PASSWORD_REQUIRED },
    { nodeId: NODE_OAUTH_SAVE, enabled: googleModuleBool(mod, MODULE_SETTING_OAUTH_ENABLED), signal: SIGNAL_OAUTH_REQUIRED },
    { nodeId: NODE_ANTIGRAVITY_AUTHORIZE, enabled: googleModuleBool(mod, MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED), signal: SIGNAL_ANTIGRAVITY_AUTH_REQUIRED },
    { nodeId: NODE_COLAB_AUTHORIZE, enabled: googleModuleBool(mod, MODULE_SETTING_COLAB_AUTH_ENABLED), signal: SIGNAL_COLAB_AUTH_REQUIRED },
    { nodeId: NODE_WORKBUDDY_AUTHORIZE, enabled: googleModuleBool(mod, MODULE_SETTING_WORKBUDDY_AUTH_ENABLED), signal: SIGNAL_WORKBUDDY_AUTH_REQUIRED },
    { nodeId: NODE_AUTO_PROVISION, enabled: googleModuleBool(mod, MODULE_SETTING_AUTO_PROVISION_ENABLED), signal: SIGNAL_AUTO_PROVISION_REQUIRED },
    { nodeId: NODE_KEEP_ALIVE, enabled: googleAnyKeepAliveEnabled(mod), signal: SIGNAL_KEEP_ALIVE_REQUIRED },
  ];
  if (completedNodeId === NODE_LOGIN_SUCCESS) {
    return googleNextMaintenanceSignal(mod);
  }
  let found = false;
  for (const stage of stages) {
    if (!found) {
      if (stage.nodeId === completedNodeId) {
        found = true;
      }
      continue;
    }
    if (stage.enabled) {
      return stage.signal;
    }
  }
  return SIGNAL_COMPLETE_REQUIRED;
}

export function googleResumeMaintenanceSignal(
  mod: Record<string, unknown> | undefined,
  resumeNodeId: string,
): { signal: string; stageLabel: string; ok: boolean } {
  const rawId = String(resumeNodeId ?? '').trim();
  const id = rawId.startsWith('protocol-') ? rawId.slice('protocol-'.length) : rawId;
  if (!id) return { signal: '', stageLabel: '', ok: false };
  const passwordMode = googleModuleString(mod, MODULE_SETTING_PASSWORD_CHANGE_MODE);
  switch (id) {
    case NODE_CHECK_REGION:
      if (googleAnyRegionCheckEnabled(mod)) return { signal: SIGNAL_CHECK_REGION_REQUIRED, stageLabel: '地区查询', ok: true };
      break;
    case NODE_CHANGE_LANGUAGE:
      if (googleModuleBool(mod, MODULE_SETTING_CHANGE_LANGUAGE_ENABLED)) return { signal: SIGNAL_CHANGE_LANGUAGE_REQUIRED, stageLabel: '语言变更', ok: true };
      break;
    case NODE_CHANGE_COUNTRY:
      if (googleModuleBool(mod, MODULE_SETTING_CHANGE_COUNTRY_ENABLED)) return { signal: SIGNAL_CHANGE_COUNTRY_REQUIRED, stageLabel: '国家变更', ok: true };
      break;
    case NODE_CHECK_FAMILY:
      if (googleAnyFamilyCheckEnabled(mod)) return { signal: SIGNAL_CHECK_FAMILY_REQUIRED, stageLabel: '家庭与套餐查询', ok: true };
      break;
    case NODE_CHECK_ANTIGRAVITY:
      if (googleAnyAntigravityCheckEnabled(mod)) return { signal: SIGNAL_CHECK_ANTIGRAVITY_REQUIRED, stageLabel: '检查反重力', ok: true };
      break;
    case NODE_CHECK_GCP:
      if (googleModuleBool(mod, MODULE_SETTING_CHECK_GCP_ENABLED)) return { signal: SIGNAL_CHECK_GCP_REQUIRED, stageLabel: '查询 GCP', ok: true };
      break;
    case NODE_CLEAR_SECURITY_ALERTS:
      if (googleModuleBool(mod, MODULE_SETTING_CLEAR_SECURITY_ALERTS_ENABLED)) return { signal: SIGNAL_CLEAR_SECURITY_ALERTS_REQUIRED, stageLabel: '处理安全警报', ok: true };
      break;
    case NODE_REVOKE_ANTIGRAVITY:
      if (googleModuleBool(mod, MODULE_SETTING_REVOKE_ANTIGRAVITY_ENABLED)) return { signal: SIGNAL_REVOKE_ANTIGRAVITY_REQUIRED, stageLabel: '反重力客户端下线', ok: true };
      break;
    case NODE_SIGNOUT_MOBILE_DEVICES:
      if (googleAnyDeviceSignoutEnabled(mod)) return { signal: SIGNAL_SIGNOUT_MOBILE_DEVICES_REQUIRED, stageLabel: googleDeviceSignoutStageLabel(mod), ok: true };
      break;
    case NODE_CHANGE_TWO_FACTOR:
      if (googleModuleBool(mod, MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED)) return { signal: SIGNAL_CHANGE_TWO_FACTOR_REQUIRED, stageLabel: '修改 Google 2FA', ok: true };
      break;
    case NODE_ENSURE_TWO_FACTOR_ENABLED:
      if (googleModuleBool(mod, MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED)) return { signal: SIGNAL_ENSURE_TWO_FACTOR_ENABLED_REQUIRED, stageLabel: '检测并启用 Google 2FA', ok: true };
      break;
    case NODE_CHANGE_PASSWORD:
      if (passwordMode && passwordMode !== PASSWORD_CHANGE_MODE_OFF) return { signal: SIGNAL_CHANGE_PASSWORD_REQUIRED, stageLabel: '修改 Google 密码', ok: true };
      break;
    case NODE_OAUTH_OPEN_AUTHORIZATION:
    case NODE_OAUTH_CHOOSE_ACCOUNT:
    case NODE_OAUTH_WARNING:
    case NODE_OAUTH_CONSENT:
    case NODE_OAUTH_CALLBACK:
    case NODE_OAUTH_EXCHANGE:
    case NODE_OAUTH_SAVE:
      if (googleModuleBool(mod, MODULE_SETTING_OAUTH_ENABLED)) return { signal: SIGNAL_OAUTH_REQUIRED, stageLabel: 'OAuth 授权', ok: true };
      break;
    case NODE_ANTIGRAVITY_AUTHORIZE:
      if (googleModuleBool(mod, MODULE_SETTING_ANTIGRAVITY_AUTH_ENABLED)) return { signal: SIGNAL_ANTIGRAVITY_AUTH_REQUIRED, stageLabel: '反重力授权', ok: true };
      break;
    case NODE_COLAB_AUTHORIZE:
      if (googleModuleBool(mod, MODULE_SETTING_COLAB_AUTH_ENABLED)) return { signal: SIGNAL_COLAB_AUTH_REQUIRED, stageLabel: 'Colab 授权', ok: true };
      break;
    case NODE_WORKBUDDY_AUTHORIZE:
      if (googleModuleBool(mod, MODULE_SETTING_WORKBUDDY_AUTH_ENABLED)) return { signal: SIGNAL_WORKBUDDY_AUTH_REQUIRED, stageLabel: 'WorkBuddy 授权', ok: true };
      break;
    case NODE_AUTO_PROVISION:
      if (googleModuleBool(mod, MODULE_SETTING_AUTO_PROVISION_ENABLED)) return { signal: SIGNAL_AUTO_PROVISION_REQUIRED, stageLabel: '自动开通', ok: true };
      break;
    case NODE_KEEP_ALIVE:
      if (googleAnyKeepAliveEnabled(mod)) return { signal: SIGNAL_KEEP_ALIVE_REQUIRED, stageLabel: '保活', ok: true };
      break;
  }
  return { signal: '', stageLabel: '', ok: false };
}

// --- Account Binding & Plugin Data Helpers ---

export function getAccountBinding(): AccountPoolBinding | null {
  return getStateJSON<AccountPoolBinding>(STATE_ACCOUNT_BINDING);
}

export function requireAccountBinding(): AccountPoolBinding {
  const b = getAccountBinding();
  if (!b || !b.account) {
    throw new Error('Google 账号未绑定');
  }
  return b;
}

export function setAccountBinding(binding: AccountPoolBinding | null): void {
  setStateJSON(STATE_ACCOUNT_BINDING, binding);
}

export function accountRefValid(ref: { pool?: string; id?: string } | undefined | null): boolean {
  return Boolean(ref && String(ref.pool ?? '').trim() && String(ref.id ?? '').trim());
}

export function googleAccountRef(acct: { id?: string }): AccountRef {
  return { pool: POOL.GOOGLE, id: String(acct.id ?? '').trim() };
}

export function googleAccountRuntime(acct: GoogleAccountRecord): AccountRecord {
  return {
    id: String(acct.id ?? ''),
    pool: POOL.GOOGLE,
    email: String(acct.email ?? ''),
    password: String(acct.password ?? ''),
    status: String(acct.status ?? ''),
    groupIds: Array.isArray(acct.groupIds) ? [...acct.groupIds] : [],
    pluginData: acct.pluginData ?? {},
  };
}

export function setGoogleRuntimeAccountPassword(password: string): void {
  const binding = requireAccountBinding();
  binding.account.password = String(password ?? '').trim();
  setAccountBinding(binding);
}

export function googleRuntimeAccountDetails(): GoogleAccountRecord {
  const binding = requireAccountBinding();
  const ref = { pool: binding.account.pool || binding.pool, id: binding.account.id };
  if (!accountRefValid(ref)) {
    return {
      id: '',
      pool: POOL.GOOGLE,
      email: binding.account.email,
      password: binding.account.password,
      status: binding.account.status ?? '',
      groupIds: binding.account.groupIds ?? [],
      pluginData: binding.account.pluginData ?? {},
    };
  }
  const res = findGoogleByEmail(binding.account.email);
  if (!res.found || !res.account) {
    throw new Error(`Google 账号不在账号池中: ${binding.account.email}`);
  }
  return res.account as GoogleAccountRecord;
}

export function googleRuntimeAntigravityRtValue(): string {
  const cached = stateValue(STATE_ANTIGRAVITY_REFRESH_TOKEN);
  if (cached) return cached;
  const binding = getAccountBinding();
  if (!binding) return '';
  const fromPluginData = String(binding.account.pluginData?.[TASK_TYPE_GOOGLE]?.[ACCOUNT_FIELD_ANTIGRAVITY_RT] ?? '').trim();
  if (fromPluginData) {
    setStateString(STATE_ANTIGRAVITY_REFRESH_TOKEN, fromPluginData);
    return fromPluginData;
  }
  if (!accountRefValid({ pool: binding.account.pool || binding.pool, id: binding.account.id })) {
    return '';
  }
  try {
    const res = findGoogleByEmail(binding.account.email);
    if (!res.found || !res.account) return '';
    const rt = String(res.account.pluginData?.[TASK_TYPE_GOOGLE]?.[ACCOUNT_FIELD_ANTIGRAVITY_RT] ?? '').trim();
    if (rt) {
      setStateString(STATE_ANTIGRAVITY_REFRESH_TOKEN, rt);
    }
    return rt;
  } catch (err) {
    throw new Error(`读取 Google 账号反重力 RT 失败: ${errorMessage(err)}`);
  }
}

export function setGoogleAccountStatus(status: string): void {
  const binding = requireAccountBinding();
  const ref = { pool: binding.account.pool || binding.pool, id: binding.account.id };
  if (!accountRefValid(ref)) return;
  setAccountStatus(ref, status);
  binding.account.status = status;
  setAccountBinding(binding);
}

export function setGooglePluginFields(fields: Record<string, string>, persist = true): void {
  const binding = requireAccountBinding();
  const ref = { pool: binding.account.pool || binding.pool, id: binding.account.id };
  if (persist && accountRefValid(ref)) {
    setAccountPluginData(ref, TASK_TYPE_GOOGLE, fields);
  }
  if (!binding.account.pluginData) binding.account.pluginData = {};
  if (!binding.account.pluginData[TASK_TYPE_GOOGLE]) binding.account.pluginData[TASK_TYPE_GOOGLE] = {};
  for (const [k, v] of Object.entries(fields)) {
    binding.account.pluginData[TASK_TYPE_GOOGLE][k] = v;
  }
  setAccountBinding(binding);
}

export function setGooglePluginField(key: string, value: string): void {
  setGooglePluginFields({ [key]: value }, true);
}

export function setGoogleRiskStatus(status: string): void {
  setGooglePluginField(ACCOUNT_FIELD_RISK_STATUS, status);
}

export function setGoogleSecurityStatus(status: string): void {
  setGooglePluginField(ACCOUNT_FIELD_SECURITY_STATUS, String(status ?? '').trim());
}

export function setGoogleSecurityRiskStatus(status: string): void {
  setGooglePluginField(ACCOUNT_FIELD_SECURITY_RISK_STATUS, String(status ?? '').trim());
}

export function clearGoogleSecurityStatuses(securityStatus?: string, riskStatus?: string): void {
  const fields: Record<string, string> = {};
  if (securityStatus !== undefined) fields[ACCOUNT_FIELD_SECURITY_STATUS] = securityStatus;
  if (riskStatus !== undefined) fields[ACCOUNT_FIELD_SECURITY_RISK_STATUS] = riskStatus;
  if (Object.keys(fields).length > 0) {
    setGooglePluginFields(fields, true);
  }
}

export function googleSavedAntigravityVerificationStatus(): string {
  const binding = getAccountBinding();
  const s = String(binding?.account.pluginData?.[TASK_TYPE_GOOGLE]?.[ACCOUNT_FIELD_ANTIGRAVITY_VERIFICATION_STATUS] ?? '').trim();
  return s || ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_UNKNOWN;
}

export function setGoogleAntigravityStatus(status: string): void {
  setGoogleAntigravityStatusAndVerification(status, '');
}

export function setGoogleAntigravityStatusAndVerification(status: string, verificationStatus: string): void {
  const cleanStatus = String(status ?? '').trim();
  const binding = requireAccountBinding();
  const existing = binding.account.pluginData?.[TASK_TYPE_GOOGLE] ?? {};
  const prevStatus = String(existing[ACCOUNT_FIELD_ANTIGRAVITY_STATUS] ?? '').trim();
  const prevBanCount = String(existing[ACCOUNT_FIELD_ANTIGRAVITY_BAN_COUNT] ?? '').trim();
  const prevBannedAt = String(existing[ACCOUNT_FIELD_ANTIGRAVITY_BANNED_AT] ?? '').trim();

  const fields: Record<string, string> = {};
  if (cleanStatus) {
    fields[ACCOUNT_FIELD_ANTIGRAVITY_STATUS] = cleanStatus;
    const hist = resolveAntigravityBanHistoryUpdate(
      prevStatus,
      cleanStatus,
      prevBanCount,
      prevBannedAt,
      formatTimestampYMDHM(runtimeNow().unixMs),
    );
    if (hist.changed) {
      fields[ACCOUNT_FIELD_ANTIGRAVITY_BAN_COUNT] = hist.nextCount;
      fields[ACCOUNT_FIELD_ANTIGRAVITY_BANNED_AT] = hist.nextBannedAt;
    }
  }
  const cleanVerify = String(verificationStatus ?? '').trim();
  if (cleanVerify) {
    const [resolved, changed] = resolveAntigravityVerificationStatusUpdate(
      googleSavedAntigravityVerificationStatus(),
      cleanVerify,
    );
    if (changed) {
      fields[ACCOUNT_FIELD_ANTIGRAVITY_VERIFICATION_STATUS] = resolved;
    }
  }
  if (Object.keys(fields).length === 0) return;
  setGooglePluginFields(fields, true);
}

export function recordGoogleAntigravityAppealSubmittedAt(): string {
  const submittedAt = formatTimestampYMDHM(runtimeNow().unixMs);
  setGooglePluginField(ACCOUNT_FIELD_ANTIGRAVITY_APPEAL_SUBMITTED_AT, submittedAt);
  return submittedAt;
}

export function clearGoogleAntigravityRevokedState(): void {
  setGooglePluginFields(
    {
      [ACCOUNT_FIELD_ANTIGRAVITY_STATUS]: ACCOUNT_ANTIGRAVITY_STATUS_UNKNOWN,
      [ACCOUNT_FIELD_ANTIGRAVITY_RT]: '',
    },
    true,
  );
}

export function clearGoogleFirstVerificationRequiredIfNeeded(): void {
  const binding = getAccountBinding();
  if (!binding) return;
  const current = String(binding.account.pluginData?.[TASK_TYPE_GOOGLE]?.[ACCOUNT_FIELD_ANTIGRAVITY_STATUS] ?? '').trim();
  let nextAg = '';
  if (
    current === ACCOUNT_ANTIGRAVITY_STATUS_FIRST_REQUIRED ||
    current === ACCOUNT_ANTIGRAVITY_STATUS_CANNOT_DOWNGRADE ||
    current === ACCOUNT_ANTIGRAVITY_STATUS_UNVERIFIED
  ) {
    nextAg = ACCOUNT_ANTIGRAVITY_STATUS_UNKNOWN;
  }
  const curVerify = googleSavedAntigravityVerificationStatus();
  let nextVerify = '';
  if (
    curVerify === ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_FIRST_REQUIRED ||
    curVerify === ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_UNVERIFIED ||
    curVerify === ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_CANNOT_DOWNGRADE
  ) {
    nextVerify = ACCOUNT_ANTIGRAVITY_VERIFICATION_STATUS_FIRST_VERIFIED_SECOND_PENDING;
  }
  if (!nextAg && !nextVerify) return;
  try {
    setGoogleAntigravityStatusAndVerification(nextAg, nextVerify);
  } catch {
    // non-fatal cleanup
  }
}

export function googleSavedGcpVerificationStatus(): string {
  const binding = getAccountBinding();
  const s = String(binding?.account.pluginData?.[TASK_TYPE_GOOGLE]?.[ACCOUNT_FIELD_GCP_VERIFICATION_STATUS] ?? '').trim();
  return s || ACCOUNT_GCP_VERIFICATION_STATUS_UNKNOWN;
}

export function setGoogleGcpVerificationStatus(status: string): void {
  const s = String(status ?? '').trim() || ACCOUNT_GCP_VERIFICATION_STATUS_UNKNOWN;
  setGooglePluginField(ACCOUNT_FIELD_GCP_VERIFICATION_STATUS, s);
}

export function setGoogleGmailStatus(status: string): void {
  const s = String(status ?? '').trim() || ACCOUNT_GMAIL_STATUS_NORMAL;
  setGooglePluginField(ACCOUNT_FIELD_GMAIL_STATUS, s);
}

export function setGoogleAntigravityRt(refreshToken: string): void {
  setGooglePluginField(ACCOUNT_FIELD_ANTIGRAVITY_RT, String(refreshToken ?? '').trim());
}

export function googleSavedAntigravityRt(): string {
  const cached = stateValue(STATE_ANTIGRAVITY_REFRESH_TOKEN);
  if (cached) return cached;
  const binding = getAccountBinding();
  return String(binding?.account.pluginData?.[TASK_TYPE_GOOGLE]?.[ACCOUNT_FIELD_ANTIGRAVITY_RT] ?? '').trim();
}

export function setGoogleColabRt(refreshToken: string): void {
  setGooglePluginField(ACCOUNT_FIELD_COLAB_RT, String(refreshToken ?? '').trim());
}

export function googleSavedColabRt(): string {
  const cached = stateValue(STATE_COLAB_REFRESH_TOKEN);
  if (cached) return cached;
  const binding = getAccountBinding();
  return String(binding?.account.pluginData?.[TASK_TYPE_GOOGLE]?.[ACCOUNT_FIELD_COLAB_RT] ?? '').trim();
}

export function setGoogleAccountPlan(plan: string): void {
  const p = String(plan ?? '').trim();
  if (!p) return;
  setGooglePluginField(ACCOUNT_FIELD_ACCOUNT_PLAN, p);
}

export function setGooglePlayRegion(iso2: string): void {
  const normalized = normalizeISO2(iso2);
  if (!normalized) return;
  setGooglePluginField(ACCOUNT_FIELD_PLAY_REGION, normalized);
}

export function setGooglePlayRegionNone(): void {
  setGooglePluginField(ACCOUNT_FIELD_PLAY_REGION, ACCOUNT_PLAY_REGION_NONE);
}

export function setGoogleAccountRegion(iso2: string): void {
  const normalized = normalizeISO2(iso2);
  if (!normalized) return;
  setGooglePluginField(ACCOUNT_FIELD_ACCOUNT_REGION, normalized);
}

// --- Timestamp Formatting (local timezone like Go time.Local "2006-01-02 15:04") ---

export function formatTimestampYMDHM(unixMs: number): string {
  const d = new Date(unixMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// --- Family State & Cooldown Logic ---

export interface GoogleFamilyStateOptions {
  role: string;
  familyGroup?: string;
  plan?: string;
  joinedAt?: string;
  recordJoinNow?: boolean;
  recordJoinNowIfMissing?: boolean;
  cooldownDetected?: boolean;
  cooldownChecked?: boolean;
  fallbackExitGroup?: string;
}

export function parseGoogleFamilyJoinedAt(raw: string): Date | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  const ymdhm = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(trimmed);
  if (ymdhm) {
    const year = Number(ymdhm[1]);
    const month = Number(ymdhm[2]);
    const day = Number(ymdhm[3]);
    const hour = Number(ymdhm[4] ?? 0);
    const min = Number(ymdhm[5] ?? 0);
    const sec = Number(ymdhm[6] ?? 0);
    if (
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > 31 ||
      hour < 0 ||
      hour > 23 ||
      min < 0 ||
      min > 59 ||
      sec < 0 ||
      sec > 59
    ) {
      return null;
    }
    const d = new Date(year, month - 1, day, hour, min, sec);
    if (
      Number.isNaN(d.getTime()) ||
      d.getFullYear() !== year ||
      d.getMonth() !== month - 1 ||
      d.getDate() !== day ||
      d.getHours() !== hour ||
      d.getMinutes() !== min ||
      d.getSeconds() !== sec
    ) {
      return null;
    }
    return d;
  }
  const isoPrefix = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(trimmed);
  if (isoPrefix) {
    const year = Number(isoPrefix[1]);
    const month = Number(isoPrefix[2]);
    const day = Number(isoPrefix[3]);
    const hour = Number(isoPrefix[4] ?? 0);
    const min = Number(isoPrefix[5] ?? 0);
    const sec = Number(isoPrefix[6] ?? 0);
    if (
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > 31 ||
      hour < 0 ||
      hour > 23 ||
      min < 0 ||
      min > 59 ||
      sec < 0 ||
      sec > 59
    ) {
      return null;
    }
    const check = new Date(Date.UTC(year, month - 1, day, hour, min, sec));
    if (
      Number.isNaN(check.getTime()) ||
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day ||
      check.getUTCHours() !== hour ||
      check.getUTCMinutes() !== min ||
      check.getUTCSeconds() !== sec
    ) {
      return null;
    }
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function addOneYear(d: Date): Date {
  const out = new Date(d.getTime());
  out.setFullYear(out.getFullYear() + 1);
  return out;
}

export function computeNextGoogleFamilyPluginValues(
  prev: Record<string, string>,
  opts: GoogleFamilyStateOptions,
  nowMs = runtimeNow().unixMs,
): Record<string, string> {
  const nowDate = new Date(nowMs);
  const prevRole = String(prev[ACCOUNT_FIELD_FAMILY_ROLE] ?? '').trim();
  const prevGroup = String(prev[ACCOUNT_FIELD_FAMILY_GROUP] ?? '').trim().toLowerCase();
  const prevPlan = String(prev[ACCOUNT_FIELD_FAMILY_PLAN] ?? '').trim();
  const prevJoinedAt = String(prev[ACCOUNT_FIELD_FAMILY_JOINED_AT] ?? '').trim();
  const prevHistory = String(prev[ACCOUNT_FIELD_FAMILY_HISTORY] ?? '').trim().toLowerCase();

  const role = String(opts.role ?? '').trim();
  let group = String(opts.familyGroup ?? '').trim().toLowerCase();
  let plan = String(opts.plan ?? '').trim();
  let joinedAt = String(opts.joinedAt ?? '').trim();
  let history = prevHistory;

  if (role === ACCOUNT_FAMILY_ROLE_UNJOINED) {
    let exitGroup = prevGroup;
    if (!exitGroup) {
      exitGroup = String(opts.fallbackExitGroup ?? '').trim().toLowerCase();
    }
    if (exitGroup) {
      history = exitGroup;
    }
    group = '';
    if (!joinedAt) {
      if (opts.cooldownDetected) {
        const parsed = parseGoogleFamilyJoinedAt(prevJoinedAt);
        if (parsed && addOneYear(parsed).getTime() > nowMs) {
          joinedAt = prevJoinedAt;
        } else {
          joinedAt = formatTimestampYMDHM(nowDate.getTime());
        }
      } else if (opts.cooldownChecked) {
        joinedAt = '';
      } else {
        joinedAt = prevJoinedAt;
      }
    }
    if (!plan) {
      plan = prevPlan || ACCOUNT_FAMILY_PLAN_UNKNOWN;
    }
  } else {
    if (role === ACCOUNT_FAMILY_ROLE_MEMBER && !group && prevRole === ACCOUNT_FAMILY_ROLE_MEMBER && prevGroup) {
      group = prevGroup;
    }
    if (prevGroup && group && prevGroup.toLowerCase() !== group.toLowerCase()) {
      history = prevGroup;
    }
    if (!joinedAt) {
      if (opts.recordJoinNow) {
        if (prevJoinedAt && prevRole === role && (!group || prevGroup.toLowerCase() === group.toLowerCase())) {
          joinedAt = prevJoinedAt;
        } else {
          joinedAt = formatTimestampYMDHM(nowDate.getTime());
        }
      } else if (opts.recordJoinNowIfMissing) {
        if (prevGroup && group && prevGroup.toLowerCase() !== group.toLowerCase()) {
          joinedAt = formatTimestampYMDHM(nowDate.getTime());
        } else if (prevJoinedAt) {
          joinedAt = prevJoinedAt;
        } else {
          joinedAt = formatTimestampYMDHM(nowDate.getTime());
        }
      } else if (prevGroup && group && prevGroup.toLowerCase() !== group.toLowerCase()) {
        joinedAt = '';
      } else {
        joinedAt = prevJoinedAt;
      }
    }
    if (!plan) {
      plan = prevPlan || ACCOUNT_FAMILY_PLAN_UNKNOWN;
    }
  }

  return {
    [ACCOUNT_FIELD_FAMILY_ROLE]: role,
    [ACCOUNT_FIELD_FAMILY_GROUP]: group,
    [ACCOUNT_FIELD_FAMILY_PLAN]: plan,
    [ACCOUNT_FIELD_FAMILY_JOINED_AT]: joinedAt,
    [ACCOUNT_FIELD_FAMILY_HISTORY]: history,
  };
}

export function googleFamilyInviteBlockReason(
  pluginData: Record<string, Record<string, string>> | undefined,
  nowMs = runtimeNow().unixMs,
): { reason: string; blocked: boolean } {
  const pd = pluginData?.[TASK_TYPE_GOOGLE];
  if (!pd) return { reason: '', blocked: false };
  const role = String(pd[ACCOUNT_FIELD_FAMILY_ROLE] ?? '').trim();
  const group = String(pd[ACCOUNT_FIELD_FAMILY_GROUP] ?? '').trim();
  if (role === ACCOUNT_FAMILY_ROLE_MANAGER) {
    return {
      reason: group
        ? `账号数据已记录为家庭管理员（${group}），拒绝邀请以防浪费名额`
        : '账号数据已记录为家庭管理员，拒绝邀请以防浪费名额',
      blocked: true,
    };
  }
  if (role === ACCOUNT_FAMILY_ROLE_MEMBER || group) {
    return {
      reason: group
        ? `账号数据已记录已加入家庭组（${group}），拒绝邀请以防浪费名额`
        : '账号数据已记录已加入家庭组，拒绝邀请以防浪费名额',
      blocked: true,
    };
  }
  const rawJoinedAt = String(pd[ACCOUNT_FIELD_FAMILY_JOINED_AT] ?? '').trim();
  if (!rawJoinedAt) return { reason: '', blocked: false };
  const joinedAt = parseGoogleFamilyJoinedAt(rawJoinedAt);
  if (!joinedAt) return { reason: '', blocked: false };
  const cooldownUntil = addOneYear(joinedAt);
  if (cooldownUntil.getTime() > nowMs) {
    return {
      reason: `上次加入家庭时间（${rawJoinedAt}）未满一年（冷却至 ${formatTimestampYMDHM(cooldownUntil.getTime())}），拒绝邀请以防浪费名额`,
      blocked: true,
    };
  }
  return { reason: '', blocked: false };
}

export function setGoogleFamilyState(role: string, familyGroup: string): void {
  setGoogleFamilyStateWithOptions({ role, familyGroup });
}

export function setGoogleFamilyStateWithOptions(opts: GoogleFamilyStateOptions): void {
  const binding = requireAccountBinding();
  const prev: Record<string, string> = { ...(binding.account.pluginData?.[TASK_TYPE_GOOGLE] ?? {}) };
  if (accountRefValid({ pool: binding.account.pool || binding.pool, id: binding.account.id }) && binding.account.email) {
    try {
      const found = findGoogleByEmail(binding.account.email);
      if (found.found && found.account?.pluginData?.[TASK_TYPE_GOOGLE]) {
        Object.assign(prev, found.account.pluginData[TASK_TYPE_GOOGLE]);
      }
    } catch {
      // fallback to local binding pluginData
    }
  }
  const values = computeNextGoogleFamilyPluginValues(prev, opts, runtimeNow().unixMs);
  setGooglePluginFields(values, true);
}

export function updateGoogleFamilyStateByEmail(email: string, opts: GoogleFamilyStateOptions): void {
  try {
    const res = findGoogleByEmail(email);
    if (!res.found || !res.account?.id) return;
    const prev: Record<string, string> = { ...(res.account.pluginData?.[TASK_TYPE_GOOGLE] ?? {}) };
    const values = computeNextGoogleFamilyPluginValues(prev, opts, runtimeNow().unixMs);
    setAccountPluginData({ pool: POOL.GOOGLE, id: res.account.id }, TASK_TYPE_GOOGLE, values);
  } catch {
    // non-fatal peer sync
  }
}

// --- Manual Add / OAuth Helpers ---

export function googleTransientAccount(): boolean {
  const b = getAccountBinding();
  if (!b) return false;
  return !accountRefValid({ pool: b.account.pool || b.pool, id: b.account.id });
}

export function saveGoogleAccount(
  task: RuntimeTask,
  input: Record<string, unknown>,
): GoogleAccountRecord {
  const transient = googleTransientAccount();
  const saved = upsertGoogleAccount(input) as GoogleAccountRecord;
  setAccountBinding({
    pool: POOL.GOOGLE,
    account: googleAccountRuntime(saved),
  });
  try {
    runtimeSetRunAccount(googleAccountRef(saved), saved.email);
  } catch {
    // optional in unit mocks
  }
  if (transient) {
    const mode = String(task.config?.webSession?.persistenceMode ?? '').trim() || 'account';
    const ref = googleAccountRef(saved);
    const key = resolveRuntimeWebSessionPersistenceForAccount(mode, ref);
    if (key.persistent) {
      adoptRuntimeBrowserProfile(key.key, mode);
    }
  }
  appendLog('info', `Google 账号已写入账号池:${saved.email}。`);
  return saved;
}

export function saveGoogleBrowserLoginAccount(task: RuntimeTask): void {
  const transient = googleTransientAccount();
  const inlineMode = stateValue(STATE_MANUAL_ADD_MODE) === 'true';
  if (!transient && !inlineMode) return;
  const binding = requireAccountBinding();
  const input: Record<string, unknown> = { email: binding.account.email };
  if (stateValue(STATE_MANUAL_ADD_EXISTING) === 'true') {
    const verifiedPwd = stateValue(STATE_VERIFIED_PASSWORD);
    if (verifiedPwd) input.password = verifiedPwd;
    else if (!stateValue(STATE_DB_PASSWORD)) input.password = binding.account.password;

    const verifiedTwoFA = stateValue(STATE_VERIFIED_TWO_FACTOR_SECRET);
    if (verifiedTwoFA) input.twoFactorSecret = verifiedTwoFA;
    else if (!stateValue(STATE_DB_TWO_FACTOR_SECRET)) input.twoFactorSecret = stateValue(STATE_TWO_FACTOR_SECRET);

    const verifiedRecovery = stateValue(STATE_VERIFIED_RECOVERY_EMAIL);
    if (verifiedRecovery) input.recoveryEmail = verifiedRecovery;
    else if (!stateValue(STATE_DB_RECOVERY_EMAIL)) input.recoveryEmail = stateValue(STATE_RECOVERY_EMAIL);

    if (!stateValue(STATE_DB_PHONE_NUMBER)) input.phoneNumber = stateValue(STATE_PHONE_NUMBER);
    if (!stateValue(STATE_DB_PHONE_CODE_URL)) input.phoneCodeUrl = stateValue(STATE_PHONE_CODE_URL);

    if (!transient && !input.password && !input.twoFactorSecret && !input.recoveryEmail && !input.phoneNumber && !input.phoneCodeUrl) {
      return;
    }
  } else {
    input.password = firstNonEmptyString(stateValue(STATE_VERIFIED_PASSWORD), binding.account.password);
    input.recoveryEmail = firstNonEmptyString(stateValue(STATE_VERIFIED_RECOVERY_EMAIL), stateValue(STATE_RECOVERY_EMAIL));
    input.twoFactorSecret = firstNonEmptyString(stateValue(STATE_VERIFIED_TWO_FACTOR_SECRET), stateValue(STATE_TWO_FACTOR_SECRET));
    input.phoneNumber = stateValue(STATE_PHONE_NUMBER);
    input.phoneCodeUrl = stateValue(STATE_PHONE_CODE_URL);
  }
  const saved = saveGoogleAccount(task, input);
  if (saved.twoFactorSecret?.trim()) setStateString(STATE_TWO_FACTOR_SECRET, saved.twoFactorSecret.trim());
  if (saved.recoveryEmail?.trim()) setStateString(STATE_RECOVERY_EMAIL, saved.recoveryEmail.trim());
  if (saved.phoneNumber?.trim()) setStateString(STATE_PHONE_NUMBER, saved.phoneNumber.trim());
  if (saved.phoneCodeUrl?.trim()) setStateString(STATE_PHONE_CODE_URL, saved.phoneCodeUrl.trim());
}

export function incrementOAuthClientAuthorizedCountIfAvailable(clientId: string): void {
  const poolCap = am.accountPool as unknown as Record<string, unknown>;
  const fn = poolCap?.incrementOAuthClientAuthorizedCount;
  if (typeof fn === 'function') {
    (fn as (params: { clientId: string }) => unknown)({ clientId });
  }
}

export function findGoogleAccountClientId(email: string): string {
  const res = findGoogleByEmail(email);
  if (!res.found || !res.account) return '';
  return String((res.account as GoogleAccountRecord).clientId ?? '').trim();
}

export function resolveAutomaticGoogleManualAddOAuthClient(storedClientId: string): [string, string] {
  const clients = listOAuthClients(POOL.GOOGLE);
  const stored = String(storedClientId ?? '').trim();
  let selected: Record<string, unknown> | null = null;
  for (const client of clients) {
    if (String(client.provider ?? '') !== POOL.GOOGLE || String(client.status ?? '') !== 'normal') {
      continue;
    }
    if (String(client.clientId ?? '') === stored) {
      return [String(client.clientId ?? ''), String(client.clientSecret ?? '')];
    }
    if (!selected || Number(client.authorizedCount ?? 0) < Number(selected.authorizedCount ?? 0)) {
      selected = client;
    }
  }
  if (!selected) {
    throw new Error('没有可用的 Google OAuth 客户端');
  }
  return [String(selected.clientId ?? ''), String(selected.clientSecret ?? '')];
}

export function resolveGoogleManualAddOAuthClient(account: ManualAddAccount, storedClientId: string): [string, string] {
  switch (account.oauthMode) {
    case MANUAL_ADD_OAUTH_MODE_AUTO:
      return resolveAutomaticGoogleManualAddOAuthClient(storedClientId);
    case MANUAL_ADD_OAUTH_MODE_MANUAL:
      return [String(account.clientID ?? ''), String(account.clientSecret ?? '')];
    case MANUAL_ADD_OAUTH_MODE_SELECT:
      break;
    default:
      throw new Error(`不支持 OAuth 客户端模式: ${account.oauthMode}`);
  }
  const clientKey = String(account.oauthClientID ?? '');
  const res = findOAuthClient(clientKey);
  if (!res.found || !res.client) {
    throw new Error(`OAuth 客户端不存在: ${clientKey}`);
  }
  if (String(res.client.provider ?? '') !== POOL.GOOGLE) {
    throw new Error(`OAuth 客户端 ${clientKey} 不属于 Google`);
  }
  if (String(res.client.status ?? '') !== 'normal') {
    throw new Error(`OAuth 客户端已停用: ${String(res.client.clientId ?? res.client.clientID ?? '')}`);
  }
  return [String(res.client.clientId ?? res.client.clientID ?? ''), String(res.client.clientSecret ?? '')];
}

export function initializeGoogleOAuthClient(email: string, account: ManualAddAccount): void {
  const storedClientId = findGoogleAccountClientId(email);
  const [clientId, clientSecret] = resolveGoogleManualAddOAuthClient(account, storedClientId);
  setStateString(STATE_MANUAL_ADD_STORED_CLIENT_ID, storedClientId);
  setStateString(STATE_MANUAL_ADD_CLIENT_ID, clientId);
  setStateString(STATE_MANUAL_ADD_CLIENT_SECRET, clientSecret);
}

export function googleManualAddInput(task: RuntimeTask): ManualAddAccount {
  const account = oauthClientFromModuleConfig(taskModuleConfig(task));
  const binding = requireAccountBinding();
  account.email = String(binding.account.email ?? '');
  account.password = String(binding.account.password ?? '');
  const clientId = stateValue(STATE_MANUAL_ADD_CLIENT_ID);
  const clientSecret = stateValue(STATE_MANUAL_ADD_CLIENT_SECRET);
  if (!clientId) throw new Error('OAuth client_id 丢失');
  if (!clientSecret) throw new Error('OAuth client_secret 丢失');
  account.clientID = clientId;
  account.clientSecret = clientSecret;
  return account;
}

export function generateOAuthStateString(): string {
  return newOAuthState();
}

// --- Manual Inline Account Resolution ---

export function googleInlineManualAccountForRun(
  req: NodeRequest,
  task: RuntimeTask,
): { account: ManualAddAccount | null; isInline: boolean } {
  const acctCfg = (task.config?.account ?? {}) as Record<string, unknown>;
  const source = String(acctCfg.source ?? '').trim().toLowerCase();
  if (source !== 'manual') {
    return { account: null, isInline: false };
  }
  const batchItem = (req.batchAccount ?? task.batchAccount) as Record<string, unknown> | undefined;
  if (batchItem) {
    if (String(batchItem.mode ?? '').trim().toLowerCase() === 'inline') {
      const p = batchItem.payload;
      if (!p || typeof p !== 'object') {
        throw new Error('手动填写账号凭据结构无效');
      }
      return { account: p as ManualAddAccount, isInline: true };
    }
    return { account: null, isInline: false };
  }
  const lines = Array.isArray(acctCfg.manualAccounts) ? (acctCfg.manualAccounts as string[]) : [];
  let idx = Number(task.runIndex ?? 1) - 1;
  if (idx < 0) idx = 0;
  if (idx < lines.length && hasImportFieldSeparator(String(lines[idx] ?? ''))) {
    const parsed = parseGoogleAccountQuickFill(String(lines[idx]));
    return {
      account: {
        email: parsed.email.trim().toLowerCase(),
        password: parsed.password.trim(),
        recoveryEmail: String(parsed.recoveryEmail ?? '').trim().toLowerCase(),
        twoFactorSecret: String(parsed.twoFactorSecret ?? '').trim(),
        twoFactorSource: String(parsed.twoFactorSource ?? '').trim(),
        twoFactorURLHintMissed: String(parsed.twoFactorUrlHintMissed ?? '').trim(),
        phoneNumber: String(parsed.phoneNumber ?? '').trim(),
        phoneCodeURL: String(parsed.phoneCodeUrl ?? '').trim(),
        oauthMode: '',
        oauthClientID: '',
        clientID: '',
        clientSecret: '',
      },
      isInline: true,
    };
  }
  return { account: null, isInline: false };
}

export function accountPoolRequestForTask(req: NodeRequest, task: RuntimeTask): Record<string, unknown> {
  const acctCfg = (task.config?.account ?? {}) as Record<string, unknown>;
  const leaseId = taskLeaseId(task, req);
  const scope = parentTaskId(task) || leaseId;
  return buildAccountPoolRequest({
    taskType: String(task.moduleId ?? TASK_TYPE_GOOGLE).trim() || TASK_TYPE_GOOGLE,
    taskId: leaseId,
    leaseScope: scope,
    accountConfig: acctCfg,
    runIndex: task.runIndex,
    batchAccount: (req.batchAccount ?? task.batchAccount) as Record<string, unknown> | null | undefined,
    manualAccountPools: [POOL.GOOGLE],
  });
}

export function resolveGoogleAccountForRun(req: NodeRequest, task: RuntimeTask): AccountPoolBinding {
  const acctReq = accountPoolRequestForTask(req, task);
  const { account: inlineAcct, isInline } = googleInlineManualAccountForRun(req, task);
  if (isInline && inlineAcct) {
    try {
      const existing = findGoogleByEmail(inlineAcct.email);
      if (existing.found && existing.account) {
        const poolReq = {
          ...acctReq,
          pool: 'manual',
          manualAccountEmail: inlineAcct.email,
          manualAccountPools: [POOL.GOOGLE],
        };
        try {
          const resolved = resolveAccountPool(poolReq);
          if (accountRefValid({ pool: resolved.account?.pool || resolved.pool, id: resolved.account?.id })) {
            return resolved;
          }
        } catch {
          // fallback to existing record binding
        }
        return {
          pool: POOL.GOOGLE,
          account: googleAccountRuntime(existing.account as GoogleAccountRecord),
        };
      }
    } catch (err) {
      throw new Error(`查询账号池已有 Google 账号失败: ${errorMessage(err)}`);
    }
    return {
      pool: POOL.GOOGLE,
      account: {
        id: '',
        pool: POOL.GOOGLE,
        email: inlineAcct.email,
        password: inlineAcct.password,
        status: '',
        groupIds: [],
        pluginData: {},
      },
    };
  }

  try {
    const binding = resolveAccountPool(acctReq);
    if (binding.pool !== POOL.GOOGLE || binding.account.pool !== POOL.GOOGLE) {
      throw new Error('Google 浏览器工作流仅支持 Google 账号池');
    }
    return binding;
  } catch (err) {
    const acctCfg = (task.config?.account ?? {}) as Record<string, unknown>;
    if (
      isGoogleFamilyWorkflow(String(task.config?.runtime?.workflow ?? '')) &&
      familyExecutionRange((task.config ?? {}) as any) === FAMILY_EXECUTION_RANGE_MEMBER &&
      String(acctCfg.source ?? '').trim().toLowerCase() === 'manual'
    ) {
      const lines = Array.isArray(acctCfg.manualAccounts) ? (acctCfg.manualAccounts as string[]) : [];
      for (const raw of lines) {
        const trimmed = String(raw ?? '').trim().toLowerCase();
        if (trimmed && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
          return {
            pool: POOL.GOOGLE,
            account: {
              id: '',
              pool: POOL.GOOGLE,
              email: trimmed,
              password: '',
              status: '',
              groupIds: [],
              pluginData: {},
            },
          };
        }
      }
    }
    throw err;
  }
}

// --- Proxy & ControlNode & WebSession Lifecycle ---

export function googleProxyValidationTargets(): string[] {
  return ['https://accounts.google.com/generate_204'];
}

export function proxyRequestForTask(req: NodeRequest, task: RuntimeTask): Record<string, unknown> {
  const cfg = (task.config?.proxy ?? {}) as Record<string, unknown>;
  const workerId = taskWorkerId(task, req);
  const parentId = parentTaskId(task) || workerId;
  const runOptions = (task as unknown as { runOptions?: { concurrency?: number } }).runOptions;
  return buildProxyRequest({
    taskId: workerId,
    parentTaskId: parentId,
    workerId,
    runId: taskExecutionId(task, req),
    allocationScope: parentId,
    proxyConfig: cfg,
    lastProxy: task.lastProxy,
    warmTargetSize: Number(runOptions?.concurrency ?? 1) || 1,
  });
}

export function proxyRequestWithAccountLastProxy(
  reqPayload: Record<string, unknown>,
  account: AccountRecord | undefined,
  pluginId: string,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...reqPayload, preferredProxySource: '', preferredProxyIdentity: '' };
  if (!next.stickyEnabled || !account?.pluginData?.[pluginId]) {
    return next;
  }
  const fields = account.pluginData[pluginId];
  const src = String(fields[ACCOUNT_FIELD_PROXY_SOURCE] ?? '').trim().toLowerCase();
  const ident = String(fields[ACCOUNT_FIELD_PROXY_IDENTITY] ?? '').trim();
  if (src && ident) {
    next.preferredProxySource = src;
    next.preferredProxyIdentity = ident;
  }
  return next;
}

export function markGoogleEnteredLoginFlow(): void {
  setStateString(STATE_ENTERED_LOGIN_FLOW, 'true');
}

export function hasGoogleEnteredLoginFlow(): boolean {
  return stateValue(STATE_ENTERED_LOGIN_FLOW).toLowerCase() === 'true';
}

export function proxyRuntimeStateSafe(): ProxyRuntimeState | null {
  try {
    const state = proxyRuntimeState();
    return state && typeof state === 'object' ? state : null;
  } catch {
    return null;
  }
}

export function accountPluginProxyValues(binding: ProxyBinding | null | undefined): Record<string, string> {
  if (!binding?.enabled || binding.adminDefault) return {};
  const source = String(binding.source ?? '').trim().toLowerCase();
  if (!source || source === 'startup_env') return {};
  return {
    [ACCOUNT_FIELD_PROXY_SOURCE]: source,
    [ACCOUNT_FIELD_PROXY_IDENTITY]: String(binding.identity ?? '').trim(),
  };
}

export function getProxyBinding(): ProxyBinding | null {
  return getStateJSON<ProxyBinding>(STATE_PROXY_BINDING);
}

export function setProxyBinding(binding: ProxyBinding | null): void {
  setStateJSON(STATE_PROXY_BINDING, binding);
}

export function resolveProxyForTask(req: NodeRequest, task: RuntimeTask): ProxyBinding {
  let proxyReq = proxyRequestForTask(req, task);
  const acct = getAccountBinding();
  if (proxyReq.stickyEnabled && acct?.account) {
    proxyReq = proxyRequestWithAccountLastProxy(proxyReq, acct.account, TASK_TYPE_GOOGLE);
  }
  proxyReq.validationTargets = googleProxyValidationTargets();
  return proxyResolveBrowser(proxyReq) as ProxyBinding;
}

export function getBrowserNode(): ControlNode | null {
  const node = getStateJSON<ControlNode>(STATE_BROWSER_NODE);
  return node && node.id ? node : null;
}

export function requireBrowserNode(): ControlNode {
  const node = getBrowserNode();
  if (!node) {
    throw new Error('Google 浏览器控制节点未初始化');
  }
  return node;
}

export function setBrowserNode(node: ControlNode | null): void {
  setStateJSON(STATE_BROWSER_NODE, node);
}

export function resolveRuntimeWebSessionPersistenceForAccount(
  mode: string,
  ref: { pool?: string; id?: string } | undefined | null,
): { key: string; persistent: boolean } {
  const m = String(mode ?? '').trim().toLowerCase() || 'account';
  if (m === 'account' && ref) {
    const key = accountWebSessionKey(String(ref.pool ?? ''), String(ref.id ?? ''));
    if (key) {
      return {
        key,
        persistent: true,
      };
    }
  }
  return { key: '', persistent: false };
}

export function googleBrowserControlNodeInitRequest(
  task: RuntimeTask,
  binding: AccountPoolBinding,
  proxyBinding: ProxyBinding,
): Record<string, unknown> {
  let persistenceMode = String(task.config?.webSession?.persistenceMode ?? 'account').trim() || 'account';
  let accountRef: AccountRef = { pool: binding.account.pool || binding.pool, id: binding.account.id };
  if (!accountRefValid(accountRef) && persistenceMode === 'account') {
    accountRef = { pool: '', id: '' };
    persistenceMode = 'temporary';
  }
  return {
    persistenceMode,
    accountRef,
    proxy: proxyBinding,
  };
}

export function initGoogleBrowserNode(
  task: RuntimeTask,
  binding: AccountPoolBinding,
  proxyBinding: ProxyBinding,
): { node: ControlNode; session?: Record<string, unknown> } {
  const initReq = googleBrowserControlNodeInitRequest(task, binding, proxyBinding);
  const res = controlNodesInitBrowser(initReq);
  if (!res?.node) {
    throw new Error('初始化浏览器控制节点失败');
  }
  setBrowserNode(res.node);
  const p = resolveRuntimeWebSessionPersistenceForAccount(
    String(initReq.persistenceMode ?? 'account'),
    initReq.accountRef as AccountRef,
  );
  setStateString(STATE_PERSISTENCE_KEY, p.key);
  setStateString(STATE_PERSISTENCE_MODE, p.persistent ? 'account' : 'temporary');
  setStateString(STATE_DISCARD_PERSISTENCE, 'false');
  setStateString(STATE_LOGIN_STATE_OWNER, LOGIN_STATE_BROWSER);
  return res;
}

export function initGoogleBrowserProtocol(
  task: RuntimeTask,
  binding: AccountPoolBinding,
  proxyBinding: ProxyBinding,
): {
  node: ControlNode;
  session?: Record<string, unknown>;
  webSessionKey?: string;
  persistenceMode?: string;
  snapshot?: Record<string, unknown>;
} {
  const initReq = googleBrowserControlNodeInitRequest(task, binding, proxyBinding);
  const res = controlNodesInitBrowserProtocol(initReq);
  if (!res?.node) {
    throw new Error('初始化浏览器+协议控制节点失败');
  }
  setBrowserNode(res.node);
  setStateString(STATE_PERSISTENCE_KEY, String(res.webSessionKey ?? ''));
  setStateString(STATE_PERSISTENCE_MODE, String(res.persistenceMode ?? 'account'));
  setStateString(STATE_DISCARD_PERSISTENCE, 'false');
  if (res.snapshot) {
    setStateJSON(STATE_PROTOCOL_SNAPSHOT, res.snapshot);
  }
  setStateString(STATE_BROWSER_ASSISTING, 'true');
  setStateString(STATE_LOGIN_STATE_OWNER, LOGIN_STATE_PROTOCOL);
  return res;
}

export function initGoogleProtocol(
  task: RuntimeTask,
  binding: AccountPoolBinding,
  proxyBinding: ProxyBinding,
): {
  webSessionKey: string;
  persistenceMode: string;
  hadSavedState: boolean;
  snapshot: Record<string, unknown>;
} {
  const initReq = googleBrowserControlNodeInitRequest(task, binding, proxyBinding);
  const res = controlNodesInitProtocol(initReq);
  const webSessionKey = String(res?.webSessionKey ?? '');
  const persistenceMode = String(res?.persistenceMode ?? 'account');
  let snapshot = (res?.snapshot ?? {}) as Record<string, unknown>;
  if ((!snapshot || Object.keys(snapshot).length === 0) && webSessionKey && persistenceMode === 'account') {
    try {
      const loaded = webSessionLoad(webSessionKey);
      if (loaded.found && loaded.snapshot) snapshot = loaded.snapshot;
    } catch {
      // optional fallback
    }
  }
  setStateString(STATE_PERSISTENCE_KEY, webSessionKey);
  setStateString(STATE_PERSISTENCE_MODE, persistenceMode);
  setStateString(STATE_DISCARD_PERSISTENCE, 'false');
  setStateJSON(STATE_PROTOCOL_SNAPSHOT, snapshot);
  setStateString(STATE_LOGIN_STATE_OWNER, LOGIN_STATE_PROTOCOL);
  return {
    webSessionKey,
    persistenceMode,
    hadSavedState: Boolean(res?.hadSavedState),
    snapshot,
  };
}

export function adoptRuntimeBrowserProfile(key: string, mode: string): void {
  setStateString(STATE_PERSISTENCE_KEY, String(key ?? '').trim());
  setStateString(STATE_PERSISTENCE_MODE, String(mode ?? '').trim());
  setStateString(STATE_DISCARD_PERSISTENCE, 'false');
}

export function discardRuntimeProfilePersistence(): void {
  setStateString(STATE_DISCARD_PERSISTENCE, 'true');
}

// --- Protocol Client Handle Management Across Nodes ---

export function buildProtocolConfig(proxyBinding?: ProxyBinding | null, snapshot?: Record<string, unknown> | null): ProtocolClientConfig {
  const p = proxyBinding ?? getProxyBinding() ?? { enabled: false };
  const snap = snapshot ?? getStateJSON<Record<string, unknown>>(STATE_PROTOCOL_SNAPSHOT) ?? {};
  return {
    proxy: p.enabled ? (p as Record<string, unknown>) : undefined,
    trustedProxy: Boolean(p.trustedProxy),
    adminDefault: Boolean(p.adminDefault),
    hideGatewayDetail: Boolean(p.hideGatewayDetail),
    regionLabel: String(p.sanitizedRegion ?? '').trim(),
    snapshot: snap,
    identity: snap.identity,
    environment: snap.environment,
  };
}

export function openProtocolClientForTask(snapshotOverride?: Record<string, unknown>): ProtocolClientHandle {
  const cfg = buildProtocolConfig(getProxyBinding(), snapshotOverride);
  const client = openProtocolClient(cfg);
  setStateString(STATE_PROTOCOL_HANDLE, client.handle);
  if (snapshotOverride) {
    setStateJSON(STATE_PROTOCOL_SNAPSHOT, snapshotOverride);
  }
  return client;
}

export function requireProtocolClient(): ProtocolClientHandle {
  const handle = stateValue(STATE_PROTOCOL_HANDLE);
  const snap = getStateJSON<Record<string, unknown>>(STATE_PROTOCOL_SNAPSHOT);
  if (handle) {
    const client: ProtocolClientHandle = {
      handle,
      request(options) {
        try {
          return wrapProtocolRequest(handle, options);
        } catch (err) {
          if (errorMessage(err).includes('PROTOCOL_HANDLE_NOT_FOUND') || errorMessage(err).includes('not active')) {
            const reopened = openProtocolClientForTask(snap ?? {});
            return reopened.request(options);
          }
          throw err;
        }
      },
      snapshot<T = Record<string, unknown>>(): T {
        try {
          return am.protocol.snapshot({ handle }) as T;
        } catch (err) {
          if (errorMessage(err).includes('PROTOCOL_HANDLE_NOT_FOUND') || errorMessage(err).includes('not active')) {
            const reopened = openProtocolClientForTask(snap ?? {});
            return reopened.snapshot<T>();
          }
          throw err;
        }
      },
      replaceWebSession(nextSnap: unknown): void {
        try {
          am.protocol.replaceWebSession({ handle, snapshot: nextSnap as Record<string, unknown> });
        } catch (err) {
          if (errorMessage(err).includes('PROTOCOL_HANDLE_NOT_FOUND') || errorMessage(err).includes('not active')) {
            const reopened = openProtocolClientForTask(
              nextSnap && typeof nextSnap === 'object' ? (nextSnap as Record<string, unknown>) : (snap ?? {}),
            );
            reopened.replaceWebSession(nextSnap);
            return;
          }
          throw err;
        }
      },
      close(): void {
        try {
          am.protocol.close({ handle });
        } catch {
          // already closed or expired
        }
        setStateString(STATE_PROTOCOL_HANDLE, '');
      },
    };
    return client;
  }
  if (snap) {
    return openProtocolClientForTask(snap);
  }
  throw new Error('Google 协议客户端未初始化');
}

function wrapProtocolRequest(handle: string, options: Parameters<ProtocolClientHandle['request']>[0]) {
  const client = openProtocolClientRebind(handle);
  return client.request(options);
}

function openProtocolClientRebind(handle: string): ProtocolClientHandle {
  // Delegate to compat handle wrapper via small adapter calling am.protocol.request directly.
  return {
    handle,
    request(options) {
      let bodyBase64 = options.bodyBase64;
      let body = options.body;
      let headers = options.headers;
      if (options.json !== undefined) {
        body = JSON.stringify(options.json);
        headers = { 'Content-Type': 'application/json', ...(headers ?? {}) };
      }
      const raw = am.protocol.request({
        handle,
        request: {
          kind: options.kind,
          method: options.method ?? 'GET',
          url: options.url,
          headers,
          body,
          bodyBase64,
          followRedirects: options.followRedirects,
          cookieContext: options.cookieContext,
          timeoutMs: options.timeoutMs,
        },
      }) as {
        status: number;
        headers?: Record<string, string[]>;
        bodyBase64?: string;
        finalUrl?: string;
        cookies?: Array<Record<string, unknown>>;
      };
      const bytes = raw.bodyBase64 ? decodeBase64ToBytes(raw.bodyBase64) : new Uint8Array(0);
      const normHeaders: Record<string, string[]> = {};
      if (raw.headers) {
        for (const [k, v] of Object.entries(raw.headers)) {
          normHeaders[k] = Array.isArray(v) ? v.map(String) : [String(v)];
        }
      }
      return {
        status: Number(raw.status ?? 0),
        headers: normHeaders,
        bodyBytes: bytes,
        finalUrl: raw.finalUrl ?? options.url,
        cookies: Array.isArray(raw.cookies) ? (raw.cookies as any) : [],
        text() {
          return new TextDecoder().decode(bytes);
        },
        json<T = unknown>() {
          return JSON.parse(new TextDecoder().decode(bytes)) as T;
        },
        header(name: string) {
          const target = name.toLowerCase();
          for (const [k, v] of Object.entries(normHeaders)) {
            if (k.toLowerCase() === target) return v[0] ?? '';
          }
          return '';
        },
        headerValues(name: string) {
          const target = name.toLowerCase();
          for (const [k, v] of Object.entries(normHeaders)) {
            if (k.toLowerCase() === target) return v;
          }
          return [];
        },
      };
    },
    snapshot<T = Record<string, unknown>>(): T {
      return am.protocol.snapshot({ handle }) as T;
    },
    replaceWebSession(snapshot: unknown): void {
      am.protocol.replaceWebSession({ handle, snapshot: snapshot as Record<string, unknown> });
    },
    close(): void {
      am.protocol.close({ handle });
    },
  };
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function syncProtocolSnapshot(): Record<string, unknown> | null {
  try {
    const client = requireProtocolClient();
    const snap = client.snapshot();
    setStateJSON(STATE_PROTOCOL_SNAPSHOT, snap);
    return snap;
  } catch {
    return getStateJSON<Record<string, unknown>>(STATE_PROTOCOL_SNAPSHOT);
  }
}

export function replaceProtocolProxy(task: RuntimeTask, newProxy: ProxyBinding): void {
  let snapshot: Record<string, unknown> = {};
  if (stateValue(STATE_PROTOCOL_HANDLE) || getStateJSON(STATE_PROTOCOL_SNAPSHOT)) {
    try {
      const old = requireProtocolClient();
      snapshot = old.snapshot();
      old.close();
    } catch {
      snapshot = getStateJSON<Record<string, unknown>>(STATE_PROTOCOL_SNAPSHOT) ?? {};
    }
  }
  setProxyBinding(newProxy);
  const client = openProtocolClientForTask(snapshot);
  setStateString(STATE_PROTOCOL_HANDLE, client.handle);
  setStateJSON(STATE_PROTOCOL_SNAPSHOT, client.snapshot());
  void task;
}

export function borrowBrowserForProtocol(): ControlNode {
  const existing = getBrowserNode();
  if (existing) {
    setStateString(STATE_BROWSER_ASSISTING, 'true');
    return existing;
  }
  const node = controlNodesBorrowBrowserForProtocol();
  if (node?.id) {
    setBrowserNode(node);
  }
  setStateString(STATE_BROWSER_ASSISTING, 'true');
  return node;
}

export function clearBrowserAssistForProtocol(): void {
  setStateString(STATE_BROWSER_ASSISTING, 'false');
}

export function syncBrowserSessionToProtocolIfNeeded(): void {
  const assisting = stateValue(STATE_BROWSER_ASSISTING) === 'true';
  const node = getBrowserNode();
  if (!assisting || !node) return;
  const snap = browserExportWebSession(node);
  const existing = getStateJSON<Record<string, unknown>>(STATE_PROTOCOL_SNAPSHOT);
  if (!snap.identity && existing?.identity) {
    snap.identity = existing.identity;
  }
  if (!snap.environment && existing?.environment) {
    snap.environment = existing.environment;
  }
  setStateJSON(STATE_PROTOCOL_SNAPSHOT, snap);
  if (stateValue(STATE_PROTOCOL_HANDLE) || getStateJSON(STATE_PROTOCOL_SNAPSHOT)) {
    try {
      const client = requireProtocolClient();
      client.replaceWebSession(snap);
    } catch {
      // ignore if protocol client not opened yet
    }
  }
  setStateString(STATE_BROWSER_ASSISTING, 'false');
}

export function syncBrowserSessionToProtocolKeepAssist(): void {
  const node = getBrowserNode();
  if (!node) return;
  const snap = browserExportWebSession(node);
  const existing = getStateJSON<Record<string, unknown>>(STATE_PROTOCOL_SNAPSHOT);
  if (!snap.identity && existing?.identity) {
    snap.identity = existing.identity;
  }
  if (!snap.environment && existing?.environment) {
    snap.environment = existing.environment;
  }
  setStateJSON(STATE_PROTOCOL_SNAPSHOT, snap);
  try {
    const client = requireProtocolClient();
    client.replaceWebSession(snap);
  } catch {
    // ignore if protocol client not opened yet
  }
}

export function saveRuntimeProfile(): void {
  if (stateValue(STATE_DISCARD_PERSISTENCE) === 'true') return;
  const mode = stateValue(STATE_PERSISTENCE_MODE);
  const key = stateValue(STATE_PERSISTENCE_KEY);
  if (mode !== 'account' || !key) return;
  const node = getBrowserNode();
  const assisting = stateValue(STATE_BROWSER_ASSISTING) === 'true';
  let snapshot: Record<string, unknown> | null = null;
  if (node && (assisting || !stateValue(STATE_PROTOCOL_HANDLE))) {
    snapshot = browserExportWebSession(node);
  } else if (stateValue(STATE_PROTOCOL_HANDLE) || getStateJSON(STATE_PROTOCOL_SNAPSHOT)) {
    snapshot = syncProtocolSnapshot();
  }
  if (!snapshot) return;
  if (!snapshotHasSessionData(snapshot)) return;
  snapshot.updatedAt = Math.floor(runtimeNow().unixMs / 1000);
  webSessionSave(key, snapshot);
}

export function saveAndReleaseBrowser(): void {
  const node = getBrowserNode();
  if (!node) return;
  const errs: string[] = [];
  try {
    saveRuntimeProfile();
  } catch (err) {
    errs.push(errorMessage(err));
  }
  try {
    controlNodesReleaseBrowser(node);
  } catch (err) {
    errs.push(errorMessage(err));
  }
  if (errs.length > 0) {
    throw new Error(errs.join('; '));
  }
}

export function finalizeAndReleaseProtocolRuntime(): void {
  const errs: string[] = [];
  try {
    saveRuntimeProfile();
  } catch (err) {
    errs.push(errorMessage(err));
  }
  const node = getBrowserNode();
  if (node) {
    try {
      controlNodesReleaseBrowser(node);
    } catch (err) {
      errs.push(errorMessage(err));
    }
  }
  if (stateValue(STATE_PROTOCOL_HANDLE)) {
    try {
      am.protocol.close({ handle: stateValue(STATE_PROTOCOL_HANDLE) });
    } catch {
      // ignore close errors
    }
    setStateString(STATE_PROTOCOL_HANDLE, '');
  }
  try {
    controlNodesFinalizeProtocol();
  } catch {
    // host finalize best-effort when JS managed handle directly
  }
  if (errs.length > 0) {
    throw new Error(errs.join('; '));
  }
}

export function finalizeProxy(req: NodeRequest, task: RuntimeTask, successful: boolean): void {
  const rtState = proxyRuntimeStateSafe();
  const localBinding = getProxyBinding();
  const currentBinding =
    (rtState?.currentProxy?.enabled ? (rtState.currentProxy as ProxyBinding) : null) ?? localBinding;
  const initialBinding = rtState?.initialProxy?.enabled ? (rtState.initialProxy as ProxyBinding) : null;
  if (!currentBinding?.enabled && !initialBinding?.enabled) return;

  const errs: string[] = [];
  if (successful) {
    if (!hasGoogleEnteredLoginFlow()) {
      appendLog('info', '本次执行未进入登录流程，保留账号原有粘性代理配置。');
    } else {
      const acctBinding = getAccountBinding();
      const ref = acctBinding
        ? { pool: acctBinding.account.pool || acctBinding.pool, id: acctBinding.account.id }
        : null;
      if (acctBinding && accountRefValid(ref)) {
        const switchedByFault = Boolean(rtState?.switchedByFault);
        const mod = taskModuleConfig(task);
        const keepAliveEnabled = googleAnyKeepAliveEnabled(mod);
        const stickyPolicy = googleModuleString(
          mod,
          MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY,
        ).toLowerCase();
        let targetBinding: ProxyBinding | null = currentBinding;
        let policyNote = '（登录初始 IP）';
        if (switchedByFault) {
          if (
            keepAliveEnabled &&
            stickyPolicy === KEEP_ALIVE_STICKY_PROXY_POLICY_KEEP_INITIAL &&
            initialBinding?.enabled
          ) {
            targetBinding = initialBinding;
            policyNote = '（保留登录初始 IP）';
          } else {
            targetBinding = currentBinding;
            policyNote = '（使用热切后最新 IP）';
          }
        }
        const targetSource = String(targetBinding?.source ?? '').trim().toLowerCase();
        if (targetBinding?.enabled && !targetBinding.adminDefault && targetSource !== 'startup_env') {
          const proxyValues = accountPluginProxyValues(targetBinding);
          if (Object.keys(proxyValues).length > 0) {
            try {
              setAccountPluginData(ref!, TASK_TYPE_GOOGLE, proxyValues, { preserveProxyBinding: true });
              appendLog('info', `已写入账号粘性代理${policyNote}。`);
            } catch (err) {
              errs.push(`记录 Google 账号最后代理失败: ${errorMessage(err)}`);
            }
          }
        }
      }
    }
  }
  const workerId = taskWorkerId(task, req);
  try {
    proxyReleaseLease(workerId);
  } catch (err) {
    errs.push(errorMessage(err));
  }
  if (taskExecutionId(task, req) === parentTaskId(task)) {
    try {
      proxyReleaseTask(workerId);
    } catch (err) {
      errs.push(errorMessage(err));
    }
  }
  if (errs.length > 0) {
    throw new Error(errs.join('; '));
  }
}

export function releaseTaskAccountLeases(req: NodeRequest, task: RuntimeTask): void {
  releaseTaskAccounts(taskLeaseId(task, req));
}

// --- Local 2FA (Pure TOTP — No External 2FA Platform, with per-secret period cooldown) ---

const STATE_TWO_FA_COOLDOWN_PREFIX = 'google.runtime.twofa_next_ms.';
const DEFAULT_TWO_FA_PERIOD_SECONDS = 30;
const DEFAULT_TWO_FA_MIN_REMAINING_SECONDS = 4;

function normalizeTwoFASecretKey(secretOrUri: string): string {
  const clean = String(secretOrUri ?? '').trim();
  try {
    return parseTotpSecret(clean);
  } catch {
    return clean.toUpperCase().replace(/[\s-]+/g, '');
  }
}

function twoFAPeriodTargetMs(generatedAtSec: number, periodSec: number, periodsAhead = 1): number {
  const p = periodSec > 0 ? periodSec : DEFAULT_TWO_FA_PERIOD_SECONDS;
  const ahead = periodsAhead > 0 ? periodsAhead : 1;
  const nextPeriodSec = (Math.floor(generatedAtSec / p) + ahead) * p;
  const offsetMs = ahead >= 2 ? 2000 : 500;
  return nextPeriodSec * 1000 + offsetMs;
}

export function recordLocalTwoFACooldown(
  secretOrUri: string,
  generatedAtSec?: number,
  periodSec = DEFAULT_TWO_FA_PERIOD_SECONDS,
  periodsAhead = 1,
): void {
  const clean = String(secretOrUri ?? '').trim();
  if (!clean) return;
  const key = STATE_TWO_FA_COOLDOWN_PREFIX + normalizeTwoFASecretKey(clean);
  const nowSec = Math.floor(runtimeNow().unixMs / 1000);
  const baseSec = generatedAtSec && generatedAtSec > 0 ? generatedAtSec : nowSec;
  const targetMs = twoFAPeriodTargetMs(baseSec, periodSec, periodsAhead);
  const existing = Number(stateValue(key) || '0');
  if (!Number.isFinite(existing) || targetMs > existing) {
    setStateString(key, String(targetMs));
  }
}

export function acquireLocalTwoFACode(
  secretOrUri: string,
  minRemainingSeconds = DEFAULT_TWO_FA_MIN_REMAINING_SECONDS,
): {
  code: string;
  generatedAt: number;
  period: number;
  remainingSeconds: number;
  source: 'secret';
} {
  const clean = String(secretOrUri ?? '').trim();
  if (!clean) {
    throw new Error('Google 账号未配置本地 2FA 密钥');
  }
  // Fail fast on invalid secret before waiting.
  const probe = totpGenerate(clean);
  const period = Number(probe.period ?? DEFAULT_TWO_FA_PERIOD_SECONDS) || DEFAULT_TWO_FA_PERIOD_SECONDS;
  const minRem = minRemainingSeconds > 0 ? minRemainingSeconds : DEFAULT_TWO_FA_MIN_REMAINING_SECONDS;
  const key = STATE_TWO_FA_COOLDOWN_PREFIX + normalizeTwoFASecretKey(clean);
  const nowMs = runtimeNow().unixMs;
  const nextAvailMs = Number(stateValue(key) || '0');
  let slotMs = Number.isFinite(nextAvailMs) && nextAvailMs > nowMs ? nextAvailMs : nowMs;
  const slotSec = Math.floor(slotMs / 1000);
  const remSec = period - (slotSec % period);
  if (remSec < minRem) {
    slotMs = twoFAPeriodTargetMs(slotSec, period, 1);
  }
  const waitMs = slotMs - nowMs;
  if (waitMs > 0) {
    appendLog('info', `2FA 验证码冷却中，等待 ${(waitMs / 1000).toFixed(1)} 秒后获取下一周期新验证码。`);
    runtimeSleep(waitMs);
  }
  const res = waitMs > 0 ? totpGenerate(clean) : probe;
  const generatedAt = Number(res.generatedAt ?? Math.floor(runtimeNow().unixMs / 1000));
  const resPeriod = Number(res.period ?? period) || period;
  const nextSlotMs = twoFAPeriodTargetMs(generatedAt, resPeriod, 1);
  setStateString(key, String(nextSlotMs));
  return {
    code: String(res.password ?? ''),
    generatedAt,
    period: resPeriod,
    remainingSeconds: Number(res.remainingSeconds ?? 0),
    source: 'secret',
  };
}

// --- SMS Helpers ---

export function isGoogleSmsEnabled(): boolean {
  try {
    return smsEnabled();
  } catch {
    return false;
  }
}

export function getSmsLease(): SMSLease | null {
  return getStateJSON<SMSLease>(STATE_SMS_LEASE);
}

export function setSmsLease(lease: SMSLease | null): void {
  setStateJSON(STATE_SMS_LEASE, lease);
}

export function acquireGoogleSmsPhone(): SMSLease {
  if (!isGoogleSmsEnabled()) {
    throw new Error('未开启短信接码');
  }
  const lease = smsAcquirePhone() as SMSLease;
  setSmsLease(lease);
  return lease;
}

export function waitGoogleSmsCode(leaseId?: string): { code: string; receivedAt?: number } {
  const id = String(leaseId ?? getSmsLease()?.id ?? getSmsLease()?.leaseId ?? '').trim();
  if (!id) {
    throw new Error('SMS 租约 ID 丢失');
  }
  return smsWaitCode(id);
}

export function prepareAdditionalGoogleSmsCode(leaseId?: string): void {
  const id = String(leaseId ?? getSmsLease()?.id ?? getSmsLease()?.leaseId ?? '').trim();
  if (!id) {
    throw new Error('SMS 租约 ID 丢失');
  }
  smsPrepareAdditionalCode(id);
}

export function reportGoogleSmsUsage(result: SMSUsageResult, leaseId?: string): void {
  const id = String(leaseId ?? getSmsLease()?.id ?? getSmsLease()?.leaseId ?? '').trim();
  if (!id) return;
  smsReportUsage(id, result);
}

// --- Completion Message Helper ---

export function googleCompletedExceptionMessage(
  task: RuntimeTask,
  completeNodeId: string,
  stageSummaryFn?: (task: RuntimeTask, node: TaskNodeItem) => string,
): string {
  if (String(task.config?.runtime?.workflow ?? '') === WORKFLOW_ANTIGRAVITY_APPEAL) {
    return '完成，反重力申诉异常';
  }
  if (isGoogleFamilyWorkflow(String(task.config?.runtime?.workflow ?? ''))) {
    if (familyExecutionRange((task.config ?? {}) as any) === FAMILY_EXECUTION_RANGE_REMOVE) {
      return '完成，部分成员移除异常';
    }
    return '完成，部分子号加入异常';
  }
  const currentOrder = nodeOrder(task.nodes, completeNodeId);
  const seen = new Set<string>();
  const labels: string[] = [];
  const resolveStage =
    stageSummaryFn ??
    ((_t: RuntimeTask, n: TaskNodeItem): string => {
      const name = String(n.name ?? '').trim();
      return name ? (name.endsWith('异常') ? name : `${name}异常`) : '维护步骤异常';
    });
  for (const node of task.nodes ?? []) {
    const ord = Number(node.order ?? 0);
    if (currentOrder > 0 && ord >= currentOrder) continue;
    if (node.resultCode !== 'exception') continue;
    const label = resolveStage(task, node);
    if (!label || seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
  }
  if (labels.length === 0) return '完成，维护步骤异常';
  return '完成，' + labels.join('、');
}

export function proxyURLFromBinding(binding: ProxyBinding | null | undefined): string {
  if (!binding?.enabled) return '';
  const host = String(binding.host ?? '').trim();
  const port = Number(binding.port ?? 0);
  if (!host || port <= 0) return '';
  const scheme = String(binding.scheme ?? '').trim() || 'http';
  const username = String(binding.username ?? '').trim();
  const password = String(binding.password ?? '').trim();
  const auth = username
    ? `${encodeURIComponent(username)}${password ? `:${encodeURIComponent(password)}` : ''}@`
    : '';
  return `${scheme}://${auth}${host}:${port}`;
}

export { browserGetState, findGoogleByEmail, TASK_TYPE_GOOGLE, type AccountPoolBinding };
