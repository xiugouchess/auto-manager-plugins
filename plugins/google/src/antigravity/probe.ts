import {
  ANTIGRAVITY_OAUTH_TOKEN_ENDPOINT,
  ANTIGRAVITY_OAUTH_USERINFO_ENDPOINT,
  buildAntigravityAuthURL,
  exchangeOAuthCode,
  fetchOAuthUserInfoEmail,
  generateOAuthState,
  generatePKCEPair,
  refreshOAuthAccessToken,
} from './oauth.ts';
import {
  DEFAULT_CLOUD_CODE_BASE_URL,
  probeCloudCodeEligibility,
  type VerificationStatus,
} from './cloudcode.ts';

export interface AntigravityResult {
  refreshToken: string;
  email: string;
  status: VerificationStatus | '';
  verificationURL: string;
}

export interface AntigravityAuthorizationOptions {
  proxy?: string;
  tokenEndpoint?: string;
  userInfoEndpoint?: string;
  cloudCodeBaseURL?: string;
}

/**
 * Authorization session for exchanging an Antigravity OAuth code and probing eligibility.
 */
export class AntigravityAuthorization {
  readonly authURL: string;
  private readonly codeVerifier: string;
  private readonly proxy?: string;
  private readonly tokenEndpoint: string;
  private readonly userInfoEndpoint: string;
  private readonly cloudCodeBaseURL: string;

  constructor(authURL: string, codeVerifier: string, options?: AntigravityAuthorizationOptions) {
    this.authURL = authURL;
    this.codeVerifier = codeVerifier;
    this.proxy = options?.proxy;
    this.tokenEndpoint = (options?.tokenEndpoint ?? '').trim() || ANTIGRAVITY_OAUTH_TOKEN_ENDPOINT;
    this.userInfoEndpoint =
      (options?.userInfoEndpoint ?? '').trim() || ANTIGRAVITY_OAUTH_USERINFO_ENDPOINT;
    this.cloudCodeBaseURL = (options?.cloudCodeBaseURL ?? '').trim() || DEFAULT_CLOUD_CODE_BASE_URL;
  }

  /**
   * Exchange the authorization code for a refresh token and probe Cloud Code eligibility.
   * Returns `{ result, probeError }` so callers always keep the obtained refreshToken even if probing fails.
   */
  completeOAuthAndVerify(
    code: string,
    _skipVerification = false,
  ): { result: AntigravityResult; probeError?: Error } {
    const tokenRes = exchangeOAuthCode(this.tokenEndpoint, code, this.codeVerifier, this.proxy);
    let email = tokenRes.email;
    if (!email && tokenRes.accessToken) {
      try {
        const fetched = fetchOAuthUserInfoEmail(this.userInfoEndpoint, tokenRes.accessToken, this.proxy);
        if (fetched) {
          email = fetched;
        }
      } catch {
        // best-effort fallback
      }
    }
    try {
      const probe = probeCloudCodeEligibility(this.cloudCodeBaseURL, tokenRes.accessToken, this.proxy);
      return {
        result: {
          refreshToken: tokenRes.refreshToken,
          email,
          status: probe.status,
          verificationURL: probe.validationURL,
        },
      };
    } catch (err) {
      return {
        result: {
          refreshToken: tokenRes.refreshToken,
          email,
          status: '',
          verificationURL: '',
        },
        probeError: err instanceof Error ? err : new Error(String(err)),
      };
    }
  }
}

export function beginAntigravityOAuth(options?: AntigravityAuthorizationOptions): AntigravityAuthorization {
  const { verifier, challenge } = generatePKCEPair();
  const state = generateOAuthState();
  return new AntigravityAuthorization(buildAntigravityAuthURL(state, challenge), verifier, options);
}

export function verifyAntigravityRefreshToken(
  refreshToken: string,
  options?: AntigravityAuthorizationOptions,
): AntigravityResult {
  const tokenEndpoint = (options?.tokenEndpoint ?? '').trim() || ANTIGRAVITY_OAUTH_TOKEN_ENDPOINT;
  const userInfoEndpoint =
    (options?.userInfoEndpoint ?? '').trim() || ANTIGRAVITY_OAUTH_USERINFO_ENDPOINT;
  const cloudCodeBaseURL = (options?.cloudCodeBaseURL ?? '').trim() || DEFAULT_CLOUD_CODE_BASE_URL;

  const tokenRes = refreshOAuthAccessToken(tokenEndpoint, refreshToken, options?.proxy);
  let email = tokenRes.email;
  if (!email) {
    try {
      const fetched = fetchOAuthUserInfoEmail(userInfoEndpoint, tokenRes.accessToken, options?.proxy);
      if (fetched) {
        email = fetched;
      }
    } catch {
      // best-effort fallback
    }
  }
  const probe = probeCloudCodeEligibility(cloudCodeBaseURL, tokenRes.accessToken, options?.proxy);
  return {
    refreshToken: tokenRes.refreshToken,
    email,
    status: probe.status,
    verificationURL: probe.validationURL,
  };
}
