import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserInspectHcaptcha,
  browserSolveHcaptcha,
  browserSolveRecaptchaV2,
} from '@am/compat';
import {
  MODULE_SETTING_CAPTCHA_MODE,
  MODULE_SETTING_CAPTCHA_SAMPLES,
  MODULE_SETTING_CAPTCHA_SITE_KEY,
  MODULE_SETTING_CAPTCHA_TYPE,
  MODULE_SETTING_CAPTCHA_URL,
} from './contract.ts';
import {
  appendLog,
  asTaskObj,
  failedOutcome,
  getStoredBrowserNode,
  saveDebugArtifactJSON,
} from './runtime.ts';

function stripTransientToken(value: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...value };
  delete copy.token;
  if (copy.recaptcha && typeof copy.recaptcha === 'object' && !Array.isArray(copy.recaptcha)) {
    const sub = { ...(copy.recaptcha as Record<string, unknown>) };
    delete sub.token;
    copy.recaptcha = sub;
  }
  return copy;
}

export function executeCaptchaDiagnostic(req: NodeRequest): NodeOutcome {
  try {
    const node = getStoredBrowserNode();
    const mod = asTaskObj(req).config?.module ?? {};
    const kind = String(mod[MODULE_SETTING_CAPTCHA_TYPE] ?? '');
    const mode = String(mod[MODULE_SETTING_CAPTCHA_MODE] ?? '');
    const pageUrl = String(mod[MODULE_SETTING_CAPTCHA_URL] ?? '').trim();
    const siteKey = String(mod[MODULE_SETTING_CAPTCHA_SITE_KEY] ?? '').trim();
    const count = Number(mod[MODULE_SETTING_CAPTCHA_SAMPLES] ?? 0);

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(pageUrl);
    } catch {
      return failedOutcome(new Error('验证码诊断需要有效的 HTTP(S) 页面 URL'));
    }
    if (
      !parsedUrl.host ||
      (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') ||
      parsedUrl.username ||
      parsedUrl.password
    ) {
      return failedOutcome(new Error('验证码诊断需要有效的 HTTP(S) 页面 URL'));
    }
    if (
      (kind !== 'hcaptcha' && kind !== 'recaptcha_v2') ||
      (mode !== 'inspect' && mode !== 'solve') ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > 100
    ) {
      return failedOutcome(new Error('验证码诊断类型、操作或采样次数无效'));
    }
    if (kind === 'recaptcha_v2' && !siteKey) {
      return failedOutcome(new Error('reCAPTCHA 诊断需要 sitekey'));
    }

    const save = (name: string, val: unknown): void => {
      const path = saveDebugArtifactJSON(name, val);
      appendLog('info', `验证码诊断产物:${path}`);
    };

    let passed = 0;
    const distribution: Record<string, number> = {};
    const phases: Record<string, number> = {};

    const classify = (challenge: Record<string, unknown> | undefined): void => {
      if (!challenge) return;
      const baseKind = String(challenge.kind ?? '');
      const label = challenge.dynamic ? `${baseKind}_dynamic` : baseKind;
      if (label) {
        distribution[label] = (distribution[label] ?? 0) + 1;
      }
    };

    for (let sample = 1; sample <= count; sample += 1) {
      if (mode === 'inspect') {
        const result =
          kind === 'hcaptcha'
            ? browserInspectHcaptcha({ pageMode: 'navigate_page', pageUrl }, node)
            : browserSolveRecaptchaV2(
                { pageMode: 'navigate_page', pageUrl, siteKey, stopAfterRounds: 1 },
                {},
                node,
              );
        const challenge = (result.challenge ?? result.hcaptcha) as
          | Record<string, unknown>
          | undefined;
        if (challenge?.found) classify(challenge);
        save(`captcha-${sample}-inspect`, result);
        const nestedResult = result.result as Record<string, unknown> | undefined;
        const phase = String(
          nestedResult?.phase ?? result.phase ?? result.completionReason ?? '',
        );
        if (phase) phases[phase] = (phases[phase] ?? 0) + 1;
        if (typeof result.error === 'string' && result.error.trim()) {
          return failedOutcome(new Error(result.error.trim()));
        }
        if (phase === 'captured' || phase === 'passed' || phase === 'token' || phase === 'round_limit') {
          passed += 1;
        }
      } else {
        let rawResult: Record<string, unknown>;
        try {
          rawResult =
            kind === 'hcaptcha'
              ? browserSolveHcaptcha({ pageMode: 'navigate_page', pageUrl }, node)
              : browserSolveRecaptchaV2({ pageMode: 'navigate_page', pageUrl, siteKey }, {}, node);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const message =
            kind === 'hcaptcha' && !msg.includes('hCaptcha') && msg.toLowerCase().includes('unavailable')
              ? `浏览器 hCaptcha 能力未配置: ${msg}`
              : msg;
          return failedOutcome(new Error(message));
        }
        const cleaned = stripTransientToken(rawResult);
        save(`captcha-${sample}-result`, cleaned);
        const phase = String(rawResult.phase ?? rawResult.completionReason ?? '');
        if (phase) phases[phase] = (phases[phase] ?? 0) + 1;
        const rawErr = typeof rawResult.error === 'string' ? rawResult.error.trim() : '';
        if (rawErr) {
          return failedOutcome(new Error(`CAPTCHA 失败: ${rawErr}`));
        }
        const token = String(rawResult.token ?? '').trim();
        if (phase === 'passed' || phase === 'token' || rawResult.passed || token) {
          passed += 1;
        }
      }
    }

    save('captcha-summary', {
      samples: count,
      successful: passed,
      mode,
      types: distribution,
      phases,
    });

    const message = `验证码诊断：${mode} ${passed}/${count}，详情见诊断产物`;
    if (passed < count) {
      return failedOutcome(new Error(message));
    }
    return {
      status: 'complete',
      resultCode: 'success',
      resultMessage: message,
    };
  } catch (err) {
    return failedOutcome(err);
  }
}
