import { AmError } from '@am/sdk';
import {
  buildProxyRequest,
  configHelpers,
  proxyResolveBrowser,
  runtimeStateGet,
  runtimeStateSet,
} from '@am/compat';
import { RUNTIME_STATE_PROXY, RUNTIME_STATE_REGISTRATION } from './contract.ts';
import { WaClientConfig, clientConfigFromTaskConfig } from './config.ts';

export const INVALID_PHONE_NUMBER_FORMAT_REASON = '手机号位数不符合国家规则，请检查国家拨号码和手机号';
export const BLOCKED_PHONE_REASON = '号码被拒绝或封禁';
export const SMS_UNAVAILABLE_REASON = 'SMS通道不可用';
export const NO_VALIDATION_ROUTE_REASON = '暂无验证通道';
export const SMS_CHANNEL_COOLDOWN_REASON = 'SMS通道冷却中';
export const SMS_COOLDOWN_REASON = '号码在平台冷却中';

export interface PhoneTarget {
  e164_number?: string;
  country_calling_code?: string;
  national_number?: string;
  country_iso2?: string;
}

export interface SmsLease {
  leaseId: string;
  phoneNumber: string;
  e164Number?: string;
  callingCode?: string;
  nationalNumber?: string;
  countryCode?: string;
  countryName?: string;
  [key: string]: unknown;
}

export type WaWorkflowResponse = Record<string, unknown>;

export interface RegistrationRuntimeContext {
  phone: PhoneTarget;
  smsLease: SmsLease;
  smsAcquired: boolean;
  probeResponse?: WaWorkflowResponse;
  registrationResponse?: WaWorkflowResponse;
  submitResponse?: WaWorkflowResponse;
  loginCheckResponse?: WaWorkflowResponse;
  waAccountId?: string;
  verificationRequestId?: string;
  otp?: string;
  lastError?: string;
  loginVerified: boolean;
}

export interface ProxyBinding {
  enabled?: boolean;
  source?: string;
  scheme?: string;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  identity?: string;
  ipAddress?: string;
  label?: string;
  key?: string;
  country?: string;
  timezone?: string;
}

export interface TaskLike {
  id?: string;
  parentTaskId?: string;
  executionId?: string;
  runWorkerId?: string;
  runGeneration?: number;
  runIndex?: number;
  batchAccount?: unknown;
  moduleId?: string;
  config?: Record<string, unknown>;
  nodes?: Array<{
    id?: string;
    name?: string;
    order?: number;
    status?: string;
    resultCode?: string;
    resultMessage?: string;
  }>;
}

export function emptyRegistrationContext(): RegistrationRuntimeContext {
  return {
    phone: {},
    smsLease: { leaseId: '', phoneNumber: '' },
    smsAcquired: false,
    loginVerified: false,
  };
}

export function loadRegistrationRuntime(): RegistrationRuntimeContext {
  const res = runtimeStateGet(RUNTIME_STATE_REGISTRATION);
  if (!res.exists || !res.value || res.value.trim() === '') {
    return emptyRegistrationContext();
  }
  try {
    const parsed = JSON.parse(res.value) as Partial<RegistrationRuntimeContext>;
    return {
      ...emptyRegistrationContext(),
      ...parsed,
      phone: parsed.phone ?? {},
      smsLease: parsed.smsLease ?? { leaseId: '', phoneNumber: '' },
      smsAcquired: Boolean(parsed.smsAcquired),
      loginVerified: Boolean(parsed.loginVerified),
    };
  } catch (err) {
    throw new AmError(
      'DECODE_RUNTIME_ERROR',
      `decode Whatsapp registration runtime: ${err instanceof Error ? err.message : String(err)}`,
      err,
    );
  }
}

export function saveRegistrationRuntime(data: RegistrationRuntimeContext): void {
  runtimeStateSet(RUNTIME_STATE_REGISTRATION, JSON.stringify(data));
}

export function clearRegistrationRuntime(): void {
  runtimeStateSet(RUNTIME_STATE_REGISTRATION, '');
  runtimeStateSet(RUNTIME_STATE_PROXY, '');
}

export function loadRuntimeProxy(): ProxyBinding | undefined {
  const res = runtimeStateGet(RUNTIME_STATE_PROXY);
  if (!res.exists || !res.value || res.value.trim() === '') {
    return undefined;
  }
  try {
    const decoded = JSON.parse(res.value) as ProxyBinding;
    return decoded?.enabled ? decoded : undefined;
  } catch {
    return undefined;
  }
}

export function saveRuntimeProxy(binding: ProxyBinding): void {
  runtimeStateSet(RUNTIME_STATE_PROXY, JSON.stringify(binding));
}

export function errorMessageOf(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err ?? '');
}

export function phoneFormatRejectedReason(text: string): string | undefined {
  const trimmed = String(text ?? '').trim();
  const normalized = trimmed.toLowerCase();
  if (
    trimmed.includes('手机号位数不符合国家规则') ||
    normalized.includes('format_wrong') ||
    normalized.includes('length_short') ||
    normalized.includes('length_long')
  ) {
    return INVALID_PHONE_NUMBER_FORMAT_REASON;
  }
  return undefined;
}

export function normalizeRegistrationError(err: unknown): Error {
  const msg = errorMessageOf(err);
  const reason = phoneFormatRejectedReason(msg);
  if (reason) {
    return new AmError('PHONE_FORMAT_REJECTED', reason);
  }
  return err instanceof Error ? err : new AmError('WHATSAPP_ERROR', msg);
}

export function whatsappProxyUrl(binding: ProxyBinding): string {
  if (!binding.enabled) {
    return '';
  }
  const scheme = String(binding.scheme ?? '').trim().toLowerCase();
  if (!scheme) {
    throw new AmError('INVALID_PROXY', 'Whatsapp 代理协议为空');
  }
  if (scheme !== 'socks5' && scheme !== 'socks5h') {
    throw new AmError('INVALID_PROXY', `Whatsapp 不支持代理协议: ${scheme}`);
  }
  const host = String(binding.host ?? '').trim().replace(/^\[|\]$/g, '');
  const port = Number(binding.port ?? 0);
  if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new AmError('INVALID_PROXY', 'Whatsapp 代理地址无效');
  }
  const username = String(binding.username ?? '');
  const password = String(binding.password ?? '');
  let auth = '';
  if (username !== '' || password !== '') {
    auth = `${encodeURIComponent(username)}:${encodeURIComponent(password)}@`;
  }
  const hostPort = host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
  return `${scheme}://${auth}${hostPort}`;
}

export function whatsappProxyBindingAddress(binding: ProxyBinding): string {
  const host = String(binding.host ?? '').trim().replace(/^\[|\]$/g, '');
  const port = Number(binding.port ?? 0);
  if (!host || !Number.isInteger(port) || port <= 0) {
    return '';
  }
  return host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
}

export function whatsappProxyBindingLabel(binding: ProxyBinding): string {
  return whatsappProxyBindingAddress(binding);
}

export function resolveWhatsappProxyBinding(task: TaskLike): ProxyBinding {
  const proxyCfg = (task.config?.proxy as Record<string, unknown> | undefined) ?? {};
  const source = configHelpers.getString(proxyCfg, 'source', 'none').toLowerCase();
  if (!source || source === 'none') {
    return {};
  }
  const workerId = String(task.runWorkerId ?? '').trim() || String(task.id ?? '').trim();
  const parentTaskId = String(task.parentTaskId ?? '').trim() || String(task.id ?? '').trim();
  const binding = proxyResolveBrowser(
    buildProxyRequest({
      taskId: workerId,
      parentTaskId,
      workerId,
      allocationScope: parentTaskId || workerId,
      proxyConfig: proxyCfg,
    }),
  ) as ProxyBinding;
  if (!binding?.enabled) {
    throw new AmError('PROXY_UNAVAILABLE', '调度器未返回 Whatsapp 代理地址');
  }
  whatsappProxyUrl(binding);
  return binding;
}

export function whatsappRequestConfig(task: TaskLike, proxyBinding?: ProxyBinding): WaClientConfig {
  const clientCfg = clientConfigFromTaskConfig(task.config);
  const binding = proxyBinding ?? loadRuntimeProxy();
  if (!binding || !binding.enabled) {
    const proxyCfg = (task.config?.proxy as Record<string, unknown> | undefined) ?? {};
    const source = configHelpers.getString(proxyCfg, 'source', 'none').toLowerCase();
    if (source !== '' && source !== 'none') {
      throw new AmError('PROXY_NOT_READY', 'Whatsapp 注册代理未准备');
    }
    return clientCfg;
  }
  clientCfg.proxyUrl = whatsappProxyUrl(binding);
  return clientCfg;
}

export function phoneTargetFromLease(lease: Record<string, unknown>): PhoneTarget {
  const e164 = String(lease.e164Number ?? lease.e164_number ?? '').trim();
  const callingCode = String(lease.callingCode ?? lease.country_calling_code ?? '').trim();
  const nationalNumber = String(lease.nationalNumber ?? lease.national_number ?? '').trim();
  const countryIso2 = String(lease.countryCode ?? lease.country_iso2 ?? '').trim();
  if (!e164 || !callingCode || !nationalNumber) {
    throw new AmError('EMPTY_PHONE', '短信平台返回的手机号为空');
  }
  return {
    e164_number: e164,
    country_calling_code: callingCode,
    national_number: nationalNumber,
    country_iso2: countryIso2,
  };
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function textValue(value: unknown): string {
  if (value === undefined || value === null) return '';
  return String(value).trim();
}

export function fieldText(obj: Record<string, unknown> | undefined, key: string): string {
  return obj ? textValue(obj[key]) : '';
}

export function firstNonEmpty(...values: string[]): string {
  for (const val of values) {
    const trimmed = String(val ?? '').trim();
    if (trimmed !== '') return trimmed;
  }
  return '';
}

export function responseText(response: Record<string, unknown> | undefined, key: string, depth = 0): string {
  if (!response || depth > 4) return '';
  const direct = textValue(response[key]);
  if (direct) return direct;
  for (const nestedKey of ['login_state', 'registration', 'verification_request', 'data', 'account']) {
    const nested = asObject(response[nestedKey]);
    const found = responseText(nested, key, depth + 1);
    if (found) return found;
  }
  return '';
}

export function responseSucceeded(response: Record<string, unknown> | undefined): boolean {
  return response?.success === true;
}

function boolValue(obj: Record<string, unknown> | undefined, key: string): boolean | undefined {
  if (!obj) return undefined;
  const val = obj[key];
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const norm = val.trim().toLowerCase();
    if (norm === 'true' || norm === 'yes' || norm === '1') return true;
    if (norm === 'false' || norm === 'no' || norm === '0') return false;
  }
  return undefined;
}

export function responseMessage(response: Record<string, unknown> | undefined, fallback: string): string {
  const errObj = asObject(response?.error);
  const rawErr = typeof response?.error === 'string' ? response.error.trim() : '';
  return firstNonEmpty(
    responseText(response, 'error_message'),
    responseText(response, 'reject_reason'),
    responseText(response, 'message'),
    responseText(errObj, 'message'),
    rawErr,
    responseText(response, 'status'),
    fallback,
  );
}

function positiveSeconds(value: unknown): number {
  const text = textValue(value);
  if (!text) return 0;
  const num = Number(text);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.trunc(num);
}

export function formatRetryAfter(seconds: number): string {
  const safe = seconds < 0 ? 0 : Math.trunc(seconds);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}`;
}

function normalizeWaMethodName(value: string): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^verification_delivery_method_/, '')
    .replace(/^registration_login_method_/, '')
    .replace(/[-\s]+/g, '_');
}

function methodStatusMatches(status: Record<string, unknown>, selectedMethod: string): boolean {
  if (!selectedMethod) return false;
  for (const key of ['method', 'delivery_method', 'name', 'type']) {
    if (normalizeWaMethodName(fieldText(status, key)) === selectedMethod) {
      return true;
    }
  }
  return false;
}

function statusCooldownSeconds(status: Record<string, unknown>): number {
  for (const key of ['cooldown_seconds', 'wait_seconds', 'retry_after_seconds', 'remaining_seconds']) {
    const secs = positiveSeconds(status[key]);
    if (secs > 0) return secs;
  }
  return 0;
}

function methodStatusCooldownSeconds(value: unknown, selectedMethod: string): number {
  if (!Array.isArray(value)) return 0;
  const norm = normalizeWaMethodName(selectedMethod);
  if (!norm) return 0;
  for (const item of value) {
    const status = asObject(item);
    if (!status || !methodStatusMatches(status, norm)) continue;
    const secs = statusCooldownSeconds(status);
    if (secs > 0) return secs;
  }
  return 0;
}

function methodStatusAvailability(value: unknown, selectedMethod: string): boolean | undefined {
  if (!Array.isArray(value)) return undefined;
  const norm = normalizeWaMethodName(selectedMethod);
  if (!norm) return undefined;
  for (const item of value) {
    const status = asObject(item);
    if (!status || !methodStatusMatches(status, norm)) continue;
    return boolValue(status, 'available');
  }
  return undefined;
}

function textIndicatesNoValidationRoute(normalized: string): boolean {
  return normalized.includes('no_routes');
}

function textIndicatesSmsUnavailable(normalized: string): boolean {
  return (
    textIndicatesNoValidationRoute(normalized) ||
    normalized.includes('route_unavailable') ||
    normalized.includes('verification route is unavailable') ||
    normalized.includes('sms route unavailable')
  );
}

function textIndicatesCooldown(normalized: string): boolean {
  return (
    normalized.includes('verification request is cooling down') ||
    normalized.includes('reason=too_recent') ||
    normalized.includes('too_recent') ||
    normalized.includes('rate_limited') ||
    normalized.includes('otp_cooldown') ||
    normalized.includes('cooling down') ||
    normalized.includes('号码在平台冷却') ||
    normalized.includes('号码在平台中正在冷却')
  );
}

function textIndicatesBlocked(normalized: string): boolean {
  const norm = normalized.trim();
  return (
    norm === 'blocked' ||
    norm === 'fail_blocked' ||
    norm.includes('reason=blocked') ||
    norm.includes('reason:blocked') ||
    norm.includes('reason blocked') ||
    norm.includes('raw_reason blocked') ||
    norm.includes('verification_reason blocked') ||
    norm.includes('blocked: request') ||
    norm.includes('request was blocked') ||
    norm.includes('number is blocked') ||
    norm.includes('phone is blocked') ||
    norm.includes('号码被拒绝') ||
    norm.includes('号码被封禁')
  );
}

function responseIndicatesBlocked(response: WaWorkflowResponse): boolean {
  return (
    boolValue(response, 'blocked') === true ||
    boolValue(asObject(response.phone_status), 'blocked') === true ||
    boolValue(asObject(response.account_probe), 'blocked') === true
  );
}

function responseRejectionFieldsText(response: WaWorkflowResponse): string {
  const phoneStatus = asObject(response.phone_status);
  const smsProbe = asObject(response.sms_probe);
  const accountProbe = asObject(response.account_probe);
  const verificationRequest = asObject(response.verification_request);
  const errorObject = asObject(response.error);
  return [
    fieldText(response, 'reject_reason'),
    fieldText(response, 'error_message'),
    fieldText(response, 'status'),
    fieldText(response, 'registration_phase'),
    fieldText(errorObject, 'code'),
    fieldText(errorObject, 'message'),
    fieldText(phoneStatus, 'reject_reason'),
    fieldText(phoneStatus, 'account_raw_reason'),
    fieldText(phoneStatus, 'account_error'),
    fieldText(phoneStatus, 'verification_reason'),
    fieldText(phoneStatus, 'verification_outcome'),
    fieldText(smsProbe, 'raw_reason'),
    fieldText(smsProbe, 'raw_status'),
    fieldText(accountProbe, 'raw_reason'),
    fieldText(accountProbe, 'raw_status'),
    fieldText(verificationRequest, 'raw_reason'),
    fieldText(verificationRequest, 'raw_status'),
  ].join(' ');
}

function probeSmsChannel(response: WaWorkflowResponse): { available: boolean; cooldown: number; ok: boolean } {
  const phoneStatus = asObject(response.phone_status);
  const smsProbe = asObject(response.sms_probe);
  const accountProbe = asObject(response.account_probe);
  const candidates: Array<{
    source: Record<string, unknown> | undefined;
    availabilityKeys: string[];
    statusKeys: string[];
  }> = [
    { source: smsProbe, availabilityKeys: ['can_send_sms', 'success'], statusKeys: ['sms_status', 'status'] },
    { source: phoneStatus, availabilityKeys: ['sms_available'], statusKeys: ['sms_status'] },
    { source: accountProbe, availabilityKeys: ['can_send_sms'], statusKeys: ['sms_status'] },
    { source: response, availabilityKeys: ['sms_available', 'can_send_sms'], statusKeys: ['sms_status'] },
  ];

  for (const candidate of candidates) {
    if (!candidate.source) continue;
    for (const secKey of ['sms_wait_seconds', 'cooldown_seconds', 'wait_seconds']) {
      const secs = positiveSeconds(candidate.source[secKey]);
      if (secs > 0) return { available: false, cooldown: secs, ok: true };
    }
    const methodCooldown = methodStatusCooldownSeconds(candidate.source.method_statuses, 'sms');
    if (methodCooldown > 0) return { available: false, cooldown: methodCooldown, ok: true };

    for (const key of candidate.statusKeys) {
      if (fieldText(candidate.source, key).toUpperCase() === 'COOLDOWN') {
        return { available: false, cooldown: 0, ok: true };
      }
    }
    for (const key of candidate.availabilityKeys) {
      const val = boolValue(candidate.source, key);
      if (val !== undefined) return { available: val, cooldown: 0, ok: true };
    }
    for (const key of candidate.statusKeys) {
      const upper = fieldText(candidate.source, key).toUpperCase();
      if (upper === 'AVAILABLE') return { available: true, cooldown: 0, ok: true };
      if (upper === 'UNAVAILABLE') return { available: false, cooldown: 0, ok: true };
    }
    const methodAvail = methodStatusAvailability(candidate.source.method_statuses, 'sms');
    if (methodAvail !== undefined) return { available: methodAvail, cooldown: 0, ok: true };
  }
  return { available: false, cooldown: 0, ok: false };
}

export interface PhoneProbeClassification {
  allowed: boolean;
  reason: string;
  smsCooldownSeconds: number;
}

export function classifyPhoneProbe(response: WaWorkflowResponse): PhoneProbeClassification {
  const text = `${responseMessage(response, '')} ${responseRejectionFieldsText(response)}`.trim();
  const formatReason = phoneFormatRejectedReason(text);
  if (formatReason) {
    return { allowed: false, reason: formatReason, smsCooldownSeconds: 0 };
  }
  const normalized = text.toLowerCase();
  if (responseIndicatesBlocked(response) || textIndicatesBlocked(normalized)) {
    return { allowed: false, reason: BLOCKED_PHONE_REASON, smsCooldownSeconds: 0 };
  }
  if (textIndicatesSmsUnavailable(normalized)) {
    return { allowed: false, reason: SMS_UNAVAILABLE_REASON, smsCooldownSeconds: 0 };
  }
  const channel = probeSmsChannel(response);
  if (channel.ok) {
    if (channel.cooldown > 0) {
      return {
        allowed: false,
        reason: `${SMS_CHANNEL_COOLDOWN_REASON}，剩余时间${formatRetryAfter(channel.cooldown)}`,
        smsCooldownSeconds: channel.cooldown,
      };
    }
    if (!channel.available) {
      return { allowed: false, reason: SMS_UNAVAILABLE_REASON, smsCooldownSeconds: 0 };
    }
    return { allowed: true, reason: '', smsCooldownSeconds: 0 };
  }
  if (textIndicatesCooldown(normalized)) {
    return { allowed: false, reason: SMS_CHANNEL_COOLDOWN_REASON, smsCooldownSeconds: 0 };
  }
  const phoneStatusCanReg = boolValue(asObject(response.phone_status), 'can_register');
  if (phoneStatusCanReg !== undefined) {
    return { allowed: phoneStatusCanReg, reason: '', smsCooldownSeconds: 0 };
  }
  for (const key of ['can_register', 'passed', 'success']) {
    const val = boolValue(response, key);
    if (val !== undefined) return { allowed: val, reason: '', smsCooldownSeconds: 0 };
  }
  return { allowed: false, reason: '', smsCooldownSeconds: 0 };
}

export function classifyPhoneProbeResponse(response: WaWorkflowResponse): { allowed: boolean; reason: string } {
  const c = classifyPhoneProbe(response);
  return { allowed: c.allowed, reason: c.reason };
}

export function shortSmsProbeCooldownSeconds(response: WaWorkflowResponse): number | undefined {
  const c = classifyPhoneProbe(response);
  if (c.allowed || c.smsCooldownSeconds <= 0) return undefined;
  return c.smsCooldownSeconds < 180 ? c.smsCooldownSeconds : undefined;
}

export function phoneProbeRejectionReasonFromError(err: unknown): string | undefined {
  const text = errorMessageOf(err).trim();
  if (!text) return undefined;
  const formatReason = phoneFormatRejectedReason(text);
  if (formatReason) return formatReason;
  const normalized = text.toLowerCase();
  if (textIndicatesBlocked(normalized)) return BLOCKED_PHONE_REASON;
  if (textIndicatesSmsUnavailable(normalized)) return SMS_UNAVAILABLE_REASON;
  if (textIndicatesCooldown(normalized)) return SMS_CHANNEL_COOLDOWN_REASON;
  return undefined;
}

export function responseRetryAfterSeconds(response: WaWorkflowResponse): number {
  const phoneStatus = asObject(response.phone_status);
  const smsProbe = asObject(response.sms_probe);
  const verificationRequest = asObject(response.verification_request);

  const sources: Array<{ source: Record<string, unknown> | undefined; keys: string[] }> = [
    { source: response, keys: ['retry_after_seconds', 'cooldown_seconds', 'remaining_seconds'] },
    { source: verificationRequest, keys: ['retry_after_seconds', 'cooldown_seconds', 'remaining_seconds', 'retry_after', 'wait'] },
    { source: smsProbe, keys: ['retry_after_seconds', 'cooldown_seconds', 'remaining_seconds', 'retry_after', 'wait'] },
    { source: phoneStatus, keys: ['selected_method_wait_seconds', 'retry_after_seconds', 'cooldown_seconds', 'remaining_seconds', 'retry_after', 'wait'] },
  ];
  for (const candidate of sources) {
    if (!candidate.source) continue;
    for (const key of candidate.keys) {
      const secs = positiveSeconds(candidate.source[key]);
      if (secs > 0) return secs;
    }
  }

  const selectedMethod = firstNonEmpty(
    fieldText(response, 'method'),
    fieldText(response, 'delivery_method'),
    fieldText(phoneStatus, 'registration_method'),
    fieldText(phoneStatus, 'delivery_method'),
    fieldText(smsProbe, 'registration_method'),
    fieldText(smsProbe, 'delivery_method'),
    fieldText(verificationRequest, 'method'),
    fieldText(verificationRequest, 'delivery_method'),
  );
  for (const value of [
    response.method_statuses,
    phoneStatus?.method_statuses,
    smsProbe?.method_statuses,
    verificationRequest?.method_statuses,
  ]) {
    const secs = methodStatusCooldownSeconds(value, selectedMethod);
    if (secs > 0) return secs;
  }
  if (normalizeWaMethodName(selectedMethod) === 'sms') {
    for (const candidate of [
      { source: phoneStatus, keys: ['sms_wait_seconds'] },
      { source: smsProbe, keys: ['sms_wait_seconds', 'wait_seconds'] },
      { source: asObject(response.account_probe), keys: ['sms_wait_seconds'] },
    ]) {
      if (!candidate.source) continue;
      for (const key of candidate.keys) {
        const secs = positiveSeconds(candidate.source[key]);
        if (secs > 0) return secs;
      }
    }
  }
  return 0;
}

export function smsRequestRejectionReasonFromText(text: string): string | undefined {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return undefined;
  const normalized = trimmed.toLowerCase();
  if (textIndicatesBlocked(normalized)) return BLOCKED_PHONE_REASON;
  if (textIndicatesCooldown(normalized)) return SMS_COOLDOWN_REASON;
  if (textIndicatesNoValidationRoute(normalized)) return NO_VALIDATION_ROUTE_REASON;
  return undefined;
}

export function smsRequestRejectionReasonFromError(err: unknown): string | undefined {
  return smsRequestRejectionReasonFromText(errorMessageOf(err));
}

export function smsRequestRejectionReasonFromResponse(response: WaWorkflowResponse): string | undefined {
  const text = `${responseMessage(response, '')} ${responseRejectionFieldsText(response)}`.trim();
  const normalized = text.toLowerCase();
  if (responseIndicatesBlocked(response) || textIndicatesBlocked(normalized)) {
    return BLOCKED_PHONE_REASON;
  }
  const retryAfter = responseRetryAfterSeconds(response);
  if (textIndicatesCooldown(normalized) || retryAfter > 0) {
    return retryAfter > 0 ? `${SMS_COOLDOWN_REASON}，剩余时间${formatRetryAfter(retryAfter)}` : SMS_COOLDOWN_REASON;
  }
  if (textIndicatesNoValidationRoute(normalized)) {
    return NO_VALIDATION_ROUTE_REASON;
  }
  return undefined;
}

export function taskHasFailureBeforeNode(task: TaskLike, nodeId: string): boolean {
  const nodes = task.nodes ?? [];
  const currentIdx = nodes.findIndex((n) => n.id === nodeId);
  const currentOrder = currentIdx >= 0 ? (nodes[currentIdx].order && nodes[currentIdx].order! > 0 ? nodes[currentIdx].order! : currentIdx + 1) : 0;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const order = n.order && n.order > 0 ? n.order : i + 1;
    if (currentOrder > 0 && order >= currentOrder) continue;
    if (n.status === 'failed' || n.resultCode === 'failure') return true;
  }
  return false;
}

export function firstFailedNodeMessage(task: TaskLike, nodeId: string): string {
  const nodes = task.nodes ?? [];
  const currentIdx = nodes.findIndex((n) => n.id === nodeId);
  const currentOrder = currentIdx >= 0 ? (nodes[currentIdx].order && nodes[currentIdx].order! > 0 ? nodes[currentIdx].order! : currentIdx + 1) : 0;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const order = n.order && n.order > 0 ? n.order : i + 1;
    if (currentOrder > 0 && order >= currentOrder) continue;
    if (n.status !== 'failed' && n.resultCode !== 'failure') continue;
    return firstNonEmpty(n.resultMessage ?? '', n.name ? `${n.name}失败` : '', n.id ? `${n.id}失败` : '');
  }
  return '';
}
