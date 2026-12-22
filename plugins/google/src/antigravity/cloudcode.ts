import { AmError } from '@am/sdk';
import { httpRequest, runtimeSleep } from '@am/compat';
import {
  ERR_INVALID_REFRESH_TOKEN,
  isBannedError,
  isInvalidRefreshTokenError,
  isTransientHTTPStatus,
  isVerificationRequiredError,
} from './oauth.ts';

export type VerificationStatus =
  | 'normal'
  | 'first_verification_required'
  | 'second_verification_required'
  | 'banned';

export const VERIFICATION_STATUS = {
  NORMAL: 'normal' as VerificationStatus,
  FIRST_REQUIRED: 'first_verification_required' as VerificationStatus,
  SECOND_REQUIRED: 'second_verification_required' as VerificationStatus,
  BANNED: 'banned' as VerificationStatus,
} as const;

export const DEFAULT_CLOUD_CODE_BASE_URL = 'https://daily-cloudcode-pa.googleapis.com';
const CLOUD_CODE_LOAD_CODE_ASSIST_PATH = '/v1internal:loadCodeAssist';
const CLOUD_CODE_ONBOARD_USER_PATH = '/v1internal:onboardUser';
const CLOUD_CODE_FETCH_AVAILABLE_MODELS_PATH = '/v1internal:fetchAvailableModels';
const CLOUD_CODE_RETRIEVE_QUOTA_SUMMARY_PATH = '/v1internal:retrieveUserQuotaSummary';
const DEFAULT_CLOUD_CODE_IDE_VERSION = '2.25.0';
const DEFAULT_CLOUD_CODE_PLUGIN_VERSION = '4.3.0';
const DEFAULT_CLOUD_CODE_CL = '1003475615';
const DEFAULT_GOOGLE_API_NODEJS_CLIENT_VER = '10.3.0';
const DEFAULT_CLOUD_CODE_NODE_CLIENT_HEADER = 'gl-node/22.21.1';
const CLOUD_CODE_ONBOARD_POLL_DELAY_MS = 500;
const CLOUD_CODE_ONBOARD_MAX_POLL_ATTEMPTS = 15;
const CLOUD_CODE_FETCH_MODELS_MAX_ATTEMPTS = 2;
const CLOUD_CODE_FETCH_MODELS_RETRY_DELAY_MS = 1000;
const CLOUD_CODE_TIMEOUT_MS = 30_000;

interface GoogleAPIError {
  status: number;
  message: string;
  reason: string;
  validationURL: string;
}

interface CloudCodeAllowedTier {
  id?: string;
  isDefault?: boolean;
}

interface CloudCodeIneligibleTier {
  reasonCode?: string;
  reasonMessage?: string;
  tierId?: string;
  tierName?: string;
  validationErrorMessage?: string;
  validationUrl?: string;
}

interface LoadCodeAssistResponse {
  cloudaicompanionProject?: unknown;
  currentTier?: unknown;
  paidTier?: unknown;
  allowedTiers?: CloudCodeAllowedTier[];
  ineligibleTiers?: CloudCodeIneligibleTier[];
}

interface OnboardUserResponse {
  name?: string;
  done?: boolean;
  response?: {
    cloudaicompanionProject?: unknown;
  };
}

function resolveCloudCodeBaseURL(override: string): string {
  const trimmed = override.trim().replace(/\/+$/, '');
  return trimmed || DEFAULT_CLOUD_CODE_BASE_URL;
}

function buildLoadCodeAssistUserAgent(): string {
  return `antigravity/${DEFAULT_CLOUD_CODE_IDE_VERSION} linux/amd64 google-api-nodejs-client/${DEFAULT_GOOGLE_API_NODEJS_CLIENT_VER}`;
}

function buildCloudCodeUserAgent(): string {
  return `antigravity/${DEFAULT_CLOUD_CODE_IDE_VERSION} (aidev_client; os_type=linux; arch=amd64; cl=${DEFAULT_CLOUD_CODE_CL})`;
}

function buildCloudCodeMetadata(duetProject = ''): Record<string, unknown> {
  const meta: Record<string, unknown> = {
    ideName: 'antigravity',
    ideType: 'ANTIGRAVITY',
    ideVersion: DEFAULT_CLOUD_CODE_IDE_VERSION,
    pluginVersion: DEFAULT_CLOUD_CODE_PLUGIN_VERSION,
    platform: 'LINUX_AMD64',
    updateChannel: 'stable',
    pluginType: 'GEMINI',
  };
  const trimmed = duetProject.trim();
  if (trimmed) {
    meta.duetProject = trimmed;
  }
  return meta;
}

export function extractCloudCodeProjectID(raw: unknown): string {
  if (raw === null || raw === undefined) {
    return '';
  }
  if (typeof raw === 'string') {
    const id = raw.trim();
    return id && id !== 'aicode-consumers' ? id : '';
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const id = String((raw as { id?: unknown }).id ?? '').trim();
    return id && id !== 'aicode-consumers' ? id : '';
  }
  return '';
}

function pickOnboardTier(allowed: CloudCodeAllowedTier[] | undefined): string {
  const list = allowed ?? [];
  for (const tier of list) {
    if (tier.isDefault && (tier.id ?? '').trim()) {
      return (tier.id ?? '').trim();
    }
  }
  for (const tier of list) {
    if ((tier.id ?? '').trim()) {
      return (tier.id ?? '').trim();
    }
  }
  return list.length > 0 ? 'LEGACY' : '';
}

export function parseGoogleAPIError(status: number, bodyText: string): GoogleAPIError {
  const text = bodyText.trim();
  const parsed: GoogleAPIError = {
    status,
    message: text || `API returned status ${status}`,
    reason: '',
    validationURL: '',
  };
  try {
    const envelope = JSON.parse(bodyText) as {
      error?: {
        message?: string;
        details?: Array<{
          reason?: string;
          metadata?: Record<string, string>;
        }>;
      };
    };
    if (envelope.error) {
      const msg = (envelope.error.message ?? '').trim();
      if (msg) {
        parsed.message = msg;
      }
      for (const detail of envelope.error.details ?? []) {
        if (!parsed.reason && (detail.reason ?? '').trim()) {
          parsed.reason = (detail.reason ?? '').trim();
        }
        if (!parsed.validationURL && detail.metadata) {
          const u = (detail.metadata.validation_url ?? '').trim();
          if (u) {
            parsed.validationURL = u;
          }
        }
      }
    }
  } catch {
    // non-JSON body
  }
  if (!parsed.reason) {
    if (isVerificationRequiredError(parsed.message)) {
      parsed.reason = 'VALIDATION_REQUIRED';
    } else if (parsed.message.toLowerCase().includes('subscription required')) {
      parsed.reason = 'SUBSCRIPTION_REQUIRED';
    }
  }
  return parsed;
}

export function classifyGoogleAPIError(
  apiErr: GoogleAPIError,
): { status: VerificationStatus | ''; validationURL: string; matched: boolean } {
  const reasonUpper = apiErr.reason.trim().toUpperCase();
  const combined = `${apiErr.reason} ${apiErr.message}`.trim();
  if (isBannedError(combined)) {
    return { status: VERIFICATION_STATUS.BANNED, validationURL: apiErr.validationURL, matched: true };
  }
  if (
    reasonUpper === 'VALIDATION_REQUIRED' ||
    apiErr.validationURL !== '' ||
    isVerificationRequiredError(combined)
  ) {
    return { status: VERIFICATION_STATUS.SECOND_REQUIRED, validationURL: apiErr.validationURL, matched: true };
  }
  return { status: '', validationURL: apiErr.validationURL, matched: false };
}

function classifyIneligibleTiers(
  tiers: CloudCodeIneligibleTier[] | undefined,
): { status: VerificationStatus | ''; validationURL: string; matched: boolean } {
  for (const tier of tiers ?? []) {
    const reasonUpper = (tier.reasonCode ?? '').trim().toUpperCase();
    const verifyURL = (tier.validationUrl ?? '').trim();
    const combined = [tier.reasonCode ?? '', tier.reasonMessage ?? '', tier.validationErrorMessage ?? '']
      .join(' ')
      .trim();
    if (isBannedError(combined)) {
      return { status: VERIFICATION_STATUS.BANNED, validationURL: verifyURL, matched: true };
    }
    if (reasonUpper === 'VALIDATION_REQUIRED' || verifyURL !== '' || isVerificationRequiredError(combined)) {
      return { status: VERIFICATION_STATUS.SECOND_REQUIRED, validationURL: verifyURL, matched: true };
    }
  }
  return { status: '', validationURL: '', matched: false };
}

function doCloudCodeJSON(
  method: string,
  endpoint: string,
  accessToken: string,
  userAgent: string,
  xGoogAPIClient: string,
  payload?: unknown,
  proxy?: string,
): { status: number; bodyText: string } {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken.trim()}`,
    'Content-Type': 'application/json',
    Accept: '*/*',
  };
  if (userAgent) {
    headers['User-Agent'] = userAgent;
  }
  if (xGoogAPIClient) {
    headers['x-goog-api-client'] = xGoogAPIClient;
  }
  const resp = httpRequest({
    method,
    url: endpoint,
    headers,
    json: payload,
    timeoutMs: CLOUD_CODE_TIMEOUT_MS,
    proxy,
  });
  return { status: resp.status, bodyText: resp.text() };
}

function onboardCloudCodeUser(
  baseURL: string,
  accessToken: string,
  tierID: string,
  proxy?: string,
): { projectID: string; status: VerificationStatus | ''; validationURL: string } {
  const ua = buildLoadCodeAssistUserAgent();
  const payload = {
    tierId: tierID,
    metadata: buildCloudCodeMetadata(''),
  };
  let status: number;
  let bodyText: string;
  try {
    const res = doCloudCodeJSON('POST', `${baseURL}${CLOUD_CODE_ONBOARD_USER_PATH}`, accessToken, ua, '', payload, proxy);
    status = res.status;
    bodyText = res.bodyText;
  } catch (err) {
    throw new AmError('NETWORK_ERROR', `onboardUser 网络错误: ${String(err)}`);
  }
  if (status === 401) {
    throw new AmError('INVALID_REFRESH_TOKEN', `${ERR_INVALID_REFRESH_TOKEN}: onboardUser returned HTTP 401`);
  }
  if (status < 200 || status >= 300) {
    const apiErr = parseGoogleAPIError(status, bodyText);
    const classified = classifyGoogleAPIError(apiErr);
    if (classified.matched) {
      return { projectID: '', status: classified.status, validationURL: classified.validationURL };
    }
    throw new AmError('CLOUD_CODE_ERROR', `onboardUser 失败 (HTTP ${status}): ${apiErr.message}`);
  }

  let op: OnboardUserResponse;
  try {
    op = JSON.parse(bodyText) as OnboardUserResponse;
  } catch (err) {
    throw new AmError('PARSE_ERROR', `解析 onboardUser 响应失败: ${String(err)}`);
  }

  for (let poll = 0; poll < CLOUD_CODE_ONBOARD_MAX_POLL_ATTEMPTS; poll++) {
    if (op.done) {
      return {
        projectID: op.response ? extractCloudCodeProjectID(op.response.cloudaicompanionProject) : '',
        status: '',
        validationURL: '',
      };
    }
    const opName = (op.name ?? '').trim();
    if (!opName) {
      return { projectID: '', status: '', validationURL: '' };
    }
    runtimeSleep(CLOUD_CODE_ONBOARD_POLL_DELAY_MS);
    let pollRes: { status: number; bodyText: string };
    try {
      pollRes = doCloudCodeJSON('GET', `${baseURL}/v1internal/${opName}`, accessToken, ua, '', undefined, proxy);
    } catch (err) {
      throw new AmError('NETWORK_ERROR', `onboardUser 轮询网络错误: ${String(err)}`);
    }
    if (pollRes.status === 401) {
      throw new AmError('INVALID_REFRESH_TOKEN', `${ERR_INVALID_REFRESH_TOKEN}: onboardUser poll returned HTTP 401`);
    }
    if (pollRes.status < 200 || pollRes.status >= 300) {
      const apiErr = parseGoogleAPIError(pollRes.status, pollRes.bodyText);
      const classified = classifyGoogleAPIError(apiErr);
      if (classified.matched) {
        return { projectID: '', status: classified.status, validationURL: classified.validationURL };
      }
      throw new AmError('CLOUD_CODE_ERROR', `onboardUser 轮询失败 (HTTP ${pollRes.status}): ${apiErr.message}`);
    }
    try {
      op = JSON.parse(pollRes.bodyText) as OnboardUserResponse;
    } catch (err) {
      throw new AmError('PARSE_ERROR', `解析 onboardUser 轮询响应失败: ${String(err)}`);
    }
  }
  return { projectID: '', status: '', validationURL: '' };
}

/**
 * Perform the pure-HTTP Antigravity eligibility and quota probe via Cloud Code APIs.
 */
export function probeCloudCodeEligibility(
  baseURLInput: string,
  accessToken: string,
  proxy?: string,
): { status: VerificationStatus; validationURL: string } {
  const baseURL = resolveCloudCodeBaseURL(baseURLInput);
  const loadUA = buildLoadCodeAssistUserAgent();
  const loadPayload = {
    metadata: buildCloudCodeMetadata(''),
    mode: 'FULL_ELIGIBILITY_CHECK',
  };

  let loadRes: { status: number; bodyText: string };
  try {
    loadRes = doCloudCodeJSON(
      'POST',
      `${baseURL}${CLOUD_CODE_LOAD_CODE_ASSIST_PATH}`,
      accessToken,
      loadUA,
      DEFAULT_CLOUD_CODE_NODE_CLIENT_HEADER,
      loadPayload,
      proxy,
    );
  } catch (err) {
    throw new AmError('NETWORK_ERROR', `请求 Antigravity loadCodeAssist 失败: ${String(err)}`);
  }
  if (loadRes.status === 401) {
    throw new AmError('INVALID_REFRESH_TOKEN', `${ERR_INVALID_REFRESH_TOKEN}: loadCodeAssist returned HTTP 401`);
  }
  if (loadRes.status < 200 || loadRes.status >= 300) {
    const apiErr = parseGoogleAPIError(loadRes.status, loadRes.bodyText);
    const classified = classifyGoogleAPIError(apiErr);
    if (classified.matched && classified.status) {
      return { status: classified.status, validationURL: classified.validationURL };
    }
    throw new AmError(
      'CLOUD_CODE_ERROR',
      `Antigravity loadCodeAssist 失败 (HTTP ${loadRes.status}): ${apiErr.message}`,
    );
  }

  let loadResp: LoadCodeAssistResponse;
  try {
    loadResp = JSON.parse(loadRes.bodyText) as LoadCodeAssistResponse;
  } catch (err) {
    throw new AmError('PARSE_ERROR', `解析 Antigravity loadCodeAssist 响应失败: ${String(err)}`);
  }

  let projectID = extractCloudCodeProjectID(loadResp.cloudaicompanionProject);
  if (!projectID && !loadResp.currentTier && !loadResp.paidTier) {
    const classified = classifyIneligibleTiers(loadResp.ineligibleTiers);
    if (classified.matched && classified.status) {
      return { status: classified.status, validationURL: classified.validationURL };
    }
  }
  if (!projectID) {
    const tierID = pickOnboardTier(loadResp.allowedTiers);
    if (tierID) {
      try {
        const onboarded = onboardCloudCodeUser(baseURL, accessToken, tierID, proxy);
        if (onboarded.status) {
          return { status: onboarded.status, validationURL: onboarded.validationURL };
        }
        if (onboarded.projectID) {
          projectID = onboarded.projectID;
        }
      } catch (err) {
        if (isInvalidRefreshTokenError(String(err))) {
          throw err;
        }
      }
    }
  }

  const cloudCodeUA = buildCloudCodeUserAgent();
  const quotaPayload: Record<string, unknown> = {};
  if (projectID) {
    quotaPayload.project = projectID;
  }

  let modelsErr: GoogleAPIError | null = null;
  for (let attempt = 1; attempt <= CLOUD_CODE_FETCH_MODELS_MAX_ATTEMPTS; attempt++) {
    let mRes: { status: number; bodyText: string };
    try {
      mRes = doCloudCodeJSON(
        'POST',
        `${baseURL}${CLOUD_CODE_FETCH_AVAILABLE_MODELS_PATH}`,
        accessToken,
        cloudCodeUA,
        '',
        quotaPayload,
        proxy,
      );
    } catch (err) {
      if (attempt < CLOUD_CODE_FETCH_MODELS_MAX_ATTEMPTS) {
        runtimeSleep(CLOUD_CODE_FETCH_MODELS_RETRY_DELAY_MS);
        continue;
      }
      throw new AmError('NETWORK_ERROR', `请求 Antigravity fetchAvailableModels 失败: ${String(err)}`);
    }
    if (mRes.status === 401) {
      throw new AmError(
        'INVALID_REFRESH_TOKEN',
        `${ERR_INVALID_REFRESH_TOKEN}: fetchAvailableModels returned HTTP 401`,
      );
    }
    if (mRes.status === 403) {
      const apiErr = parseGoogleAPIError(mRes.status, mRes.bodyText);
      const classified = classifyGoogleAPIError(apiErr);
      if (classified.matched && classified.status) {
        return { status: classified.status, validationURL: classified.validationURL };
      }
      modelsErr = apiErr;
      break;
    }
    if (mRes.status < 200 || mRes.status >= 300) {
      if (isTransientHTTPStatus(mRes.status) && attempt < CLOUD_CODE_FETCH_MODELS_MAX_ATTEMPTS) {
        runtimeSleep(CLOUD_CODE_FETCH_MODELS_RETRY_DELAY_MS);
        continue;
      }
      const apiErr = parseGoogleAPIError(mRes.status, mRes.bodyText);
      throw new AmError(
        'CLOUD_CODE_ERROR',
        `Antigravity fetchAvailableModels 失败 (HTTP ${mRes.status}): ${apiErr.message}`,
      );
    }
    break;
  }

  let sRes: { status: number; bodyText: string } | null = null;
  let sErr: unknown = null;
  try {
    sRes = doCloudCodeJSON(
      'POST',
      `${baseURL}${CLOUD_CODE_RETRIEVE_QUOTA_SUMMARY_PATH}`,
      accessToken,
      cloudCodeUA,
      '',
      quotaPayload,
      proxy,
    );
  } catch (err) {
    sErr = err;
  }

  if (!sErr && sRes) {
    if (sRes.status === 401) {
      throw new AmError(
        'INVALID_REFRESH_TOKEN',
        `${ERR_INVALID_REFRESH_TOKEN}: retrieveUserQuotaSummary returned HTTP 401`,
      );
    }
    if (sRes.status < 200 || sRes.status >= 300) {
      const apiErr = parseGoogleAPIError(sRes.status, sRes.bodyText);
      const classified = classifyGoogleAPIError(apiErr);
      if (classified.matched && classified.status) {
        return { status: classified.status, validationURL: classified.validationURL };
      }
      if (modelsErr) {
        throw new AmError('CLOUD_CODE_ERROR', `Antigravity 账号配额被拒 (HTTP ${sRes.status}): ${apiErr.message}`);
      }
    }
  } else if (modelsErr) {
    throw new AmError(
      'CLOUD_CODE_ERROR',
      `Antigravity 账号不可用 (HTTP ${modelsErr.status}): ${modelsErr.message}`,
    );
  }

  return { status: VERIFICATION_STATUS.NORMAL, validationURL: '' };
}
