import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserQueryElements,
  findGoogleByEmail,
  type ControlNode,
} from '@am/compat';
import {
  MODULE_SETTING_CHECK_PLAY_REGION_ENABLED,
  MODULE_SETTING_CHECK_REGION_ENABLED,
  MODULE_SETTING_CHECK_REGION_FAIL_ON_CHINA,
  NODE_CHECK_REGION,
  ACCOUNT_FIELD_ACCOUNT_REGION,
  TASK_TYPE_GOOGLE,
} from '../contract.ts';
import { lookupCountry, normalizeISO2 } from '../country.ts';
import {
  appendLog,
  asTask,
  errorMessage,
  failedOutcome,
  getAccountBinding,
  googleModuleBool,
  googleModuleBoolDefault,
  googleNextMaintenanceSignalAfter,
  requireBrowserNode,
  setGoogleAccountRegion,
  setGooglePlayRegion,
  setGooglePlayRegionNone,
  taskModuleConfig,
} from '../runtime.ts';
import { runBrowserTransition } from './transition.ts';
import {
  getGoogleBrowserState,
  openGoogleURLWithNetworkProtocolRetry,
} from './navigation_error.ts';
import { decodeSimpleHTMLEntities, stripSimpleHTMLTags } from './protocol_client.ts';
import { googleCountryDisplay, inspectGooglePlayRegion } from './family_payments.ts';

const GOOGLE_COUNTRY_ASSOCIATION_URL =
  'https://policies.google.com/country-association-form?hl=en&source=policies-site';
const GOOGLE_COUNTRY_ASSOCIATION_REGION_SELECTOR = 'a[jsname="zfkP9b"] + div';
const GOOGLE_COUNTRY_ASSOCIATION_CLASS_SELECTOR = 'div.pmGs6e';

export function extractGoogleAssociatedRegionFromText(pageText: string): string {
  const lower = String(pageText ?? '').toLowerCase();
  const marker = 'your account is associated with:';
  const idx = lower.indexOf(marker);
  if (idx < 0) return '';
  const rest = String(pageText ?? '').slice(idx + marker.length);
  for (const line of rest.split('\n')) {
    const trimmed = line.trim();
    if (trimmed) return trimmed;
  }
  return '';
}

export function extractGoogleRegionFromHTML(rawHTML: string): string {
  const divRe = /<div[^>]*class="[^"]*\bpmGs6e\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i;
  const match = divRe.exec(rawHTML);
  if (match && match[1]) {
    const cleaned = decodeSimpleHTMLEntities(stripSimpleHTMLTags(match[1])).trim();
    if (cleaned) return cleaned;
  }
  return extractGoogleAssociatedRegionFromText(rawHTML);
}

export function isGoogleChinaRegionName(region: string): boolean {
  const norm = String(region ?? '').trim().toLowerCase();
  return (
    norm === 'china' ||
    norm === 'cn' ||
    norm === 'china mainland' ||
    norm === 'mainland china' ||
    norm === "people's republic of china" ||
    norm === '中国' ||
    norm === '中国大陆'
  );
}

function lookupGoogleAccountRegionExactISO2(region: string): string {
  const trimmed = String(region ?? '').trim();
  if (!trimmed) return '';
  if (isGoogleChinaRegionName(trimmed)) return 'CN';
  const item = lookupCountry(trimmed);
  return item?.iso2 ?? '';
}

export function resolveGoogleAccountRegionISO2(region: string): string {
  const trimmed = String(region ?? '').trim();
  if (!trimmed) return '';
  const exact = lookupGoogleAccountRegionExactISO2(trimmed);
  if (exact) return exact;
  const lower = trimmed.toLowerCase();
  if (lower === 'congo - kinshasa' || lower === 'congo – kinshasa' || lower === 'congo (kinshasa)') {
    return 'CD';
  }
  if (lower === 'congo - brazzaville' || lower === 'congo – brazzaville' || lower === 'congo (brazzaville)') {
    return 'CG';
  }
  for (const sep of [' - ', ' – ', ' — ', ' (', '（']) {
    const idx = trimmed.indexOf(sep);
    if (idx > 0) {
      const code = lookupGoogleAccountRegionExactISO2(trimmed.slice(0, idx));
      if (code) return code;
    }
  }
  return '';
}

function existingGoogleAccountRegion(): string {
  let email = '';
  const binding = getAccountBinding();
  if (binding) {
    email = String(binding.account.email ?? '').trim().toLowerCase();
    const cached = normalizeISO2(binding.account.pluginData?.[TASK_TYPE_GOOGLE]?.[ACCOUNT_FIELD_ACCOUNT_REGION] ?? '');
    if (cached) return cached;
  }
  if (!email) return '';
  try {
    const res = findGoogleByEmail(email);
    if (res.found && res.account?.pluginData) {
      return normalizeISO2(res.account.pluginData[TASK_TYPE_GOOGLE]?.[ACCOUNT_FIELD_ACCOUNT_REGION] ?? '');
    }
  } catch {
    // ignore
  }
  return '';
}

export function evaluateCachedGoogleAccountRegion(failOnChina: boolean): { summary: string; cached: boolean } {
  const cachedISO2 = existingGoogleAccountRegion();
  if (!cachedISO2) return { summary: '', cached: false };
  const display = googleCountryDisplay(cachedISO2);
  if (cachedISO2 === 'CN') {
    if (failOnChina) {
      appendLog('error', `账号池已记录 Google 账号地区为 ${display}，不符合非中国地区要求（跳过重复查询）。`);
      throw new Error(`Google 账号关联地区为 ${display}，不符合非中国地区要求`);
    }
    appendLog('info', `账号池已记录 Google 账号地区为 ${display}（已关闭中国地区视为失败），跳过重复查询。`);
    return { summary: `Google 账号关联地区:${display}（已缓存未拦截）`, cached: true };
  }
  appendLog('info', `账号池已记录 Google 账号地区:${display}，跳过重复查询。`);
  return { summary: `Google 账号关联地区:${display}（已缓存）`, cached: true };
}

export function finalizeGoogleAccountRegionResult(
  region: string,
  failOnChina: boolean,
  viaProtocol: boolean,
): string {
  const resolvedISO2 = resolveGoogleAccountRegionISO2(region);
  if (resolvedISO2) {
    try {
      setGoogleAccountRegion(resolvedISO2);
    } catch (saveErr) {
      appendLog('warn', `写入 Google 账号地区失败: ${errorMessage(saveErr)}`);
    }
  }
  if (resolvedISO2 === 'CN') {
    if (failOnChina) {
      appendLog('error', `Google 账号关联地区为 ${region}，不符合非中国地区要求。`);
      throw new Error(`Google 账号关联地区为 ${region}，不符合非中国地区要求`);
    }
    appendLog('info', `Google 账号关联地区为 ${region}，已关闭中国地区视为失败，继续执行后续流程。`);
    return `Google 账号关联地区:${region}（未拦截）`;
  }
  if (viaProtocol) {
    appendLog('info', `Google 账号关联地区协议查询通过:${region}（未启动浏览器）。`);
  } else {
    appendLog('info', `Google 账号关联地区查询通过:${region}。`);
  }
  return `Google 账号关联地区:${region}`;
}

export function finalizeGooglePlayRegionResult(
  iso2: string,
  hasProfile: boolean,
  failOnChina: boolean,
  viaProtocol: boolean,
): string {
  const normalized = normalizeISO2(iso2);
  if (!hasProfile || !normalized) {
    try {
      setGooglePlayRegionNone();
    } catch (saveErr) {
      appendLog('warn', `写入 Google Play 地区（无付款资料）失败: ${errorMessage(saveErr)}`);
    }
    if (viaProtocol) {
      appendLog('info', 'Google Play 地区协议查询结果：无（未启动浏览器）。');
    } else {
      appendLog('info', 'Google Play 地区查询结果：无。');
    }
    return 'Google Play 地区:无';
  }
  try {
    setGooglePlayRegion(normalized);
  } catch (saveErr) {
    appendLog('warn', `写入 Google Play 地区失败: ${errorMessage(saveErr)}`);
  }
  const display = googleCountryDisplay(normalized);
  if (normalized === 'CN') {
    if (failOnChina) {
      appendLog('error', `Google Play 地区为 ${display}，不符合非中国地区要求。`);
      throw new Error(`Google Play 地区为 ${display}，不符合非中国地区要求`);
    }
    appendLog('info', `Google Play 地区为 ${display}，已关闭中国地区视为失败，继续执行后续流程。`);
    return `Google Play 地区:${display}（未拦截）`;
  }
  if (viaProtocol) {
    appendLog('info', `Google Play 地区协议查询通过:${display}（未启动浏览器）。`);
  } else {
    appendLog('info', `Google Play 地区查询通过:${display}。`);
  }
  return `Google Play 地区:${display}`;
}

function queryGoogleAssociatedRegionElement(node: ControlNode): string {
  let els;
  try {
    els = browserQueryElements(
      {
        selectors: [GOOGLE_COUNTRY_ASSOCIATION_REGION_SELECTOR, GOOGLE_COUNTRY_ASSOCIATION_CLASS_SELECTOR],
        visibleOnly: true,
        enabledOnly: false,
        max: 4,
      },
      node,
    );
  } catch {
    return '';
  }
  for (const selector of [GOOGLE_COUNTRY_ASSOCIATION_REGION_SELECTOR, GOOGLE_COUNTRY_ASSOCIATION_CLASS_SELECTOR]) {
    for (const el of els) {
      if (el.selector !== selector) continue;
      const text = String(el.text ?? '').trim();
      if (text) return text;
    }
  }
  return '';
}

function waitGoogleAssociatedRegion(node: ControlNode): string {
  const navRefreshed = { value: false };
  interface RegionObs {
    url: string;
    region: string;
    loginBlocked: boolean;
  }
  let res;
  try {
    res = runBrowserTransition<RegionObs>(
      { timeoutMs: 20_000 },
      () => {
        const state = getGoogleBrowserState(node, navRefreshed);
        const curURL = String(state.url ?? '').trim();
        if (String(state.pendingUrl ?? '').trim()) {
          return { url: curURL, region: '', loginBlocked: false };
        }
        try {
          const parsed = new URL(curURL);
          const host = parsed.hostname.trim().toLowerCase();
          if (host === 'accounts.google.com') {
            return { url: curURL, region: '', loginBlocked: true };
          }
          if (
            host !== 'policies.google.com' ||
            !parsed.pathname.trim().toLowerCase().startsWith('/country-association-form')
          ) {
            return { url: curURL, region: '', loginBlocked: false };
          }
        } catch {
          return { url: curURL, region: '', loginBlocked: false };
        }
        const byElem = queryGoogleAssociatedRegionElement(node);
        if (byElem) return { url: curURL, region: byElem, loginBlocked: false };
        const byText = extractGoogleAssociatedRegionFromText(String(state.text ?? ''));
        if (byText) return { url: curURL, region: byText, loginBlocked: false };
        return { url: curURL, region: '', loginBlocked: false };
      },
      (obs: RegionObs) => (obs.loginBlocked || obs.region ? 'reached' : 'pending'),
    );
  } catch (err) {
    throw new Error(`查询 Google 账号关联地区失败: ${errorMessage(err)}`);
  }
  if (res.observation.loginBlocked) {
    throw new Error(`打开 Google 地区查询页需要重新登录: ${res.observation.url}`);
  }
  const region = res.observation.region.trim();
  if (!region) {
    throw new Error(`无法提取 Google 账号关联地区: ${res.observation.url}`);
  }
  return region;
}

export function checkGoogleAccountRegionInBrowser(failOnChina: boolean): string {
  const cached = evaluateCachedGoogleAccountRegion(failOnChina);
  if (cached.cached) return cached.summary;
  const node = requireBrowserNode();
  appendLog('info', '正在查询 Google 账号关联地区。');
  try {
    openGoogleURLWithNetworkProtocolRetry(node, GOOGLE_COUNTRY_ASSOCIATION_URL);
  } catch (err) {
    throw new Error(`打开 Google 地区查询页失败: ${errorMessage(err)}`);
  }
  const region = waitGoogleAssociatedRegion(node);
  return finalizeGoogleAccountRegionResult(region, failOnChina, false);
}

export function checkGooglePlayRegionInBrowser(failOnChina: boolean): string {
  appendLog('info', '正在查询 Google Play 付款地区。');
  let state;
  try {
    state = inspectGooglePlayRegion();
  } catch (err) {
    throw new Error(`查询 Google Play 地区失败: ${errorMessage(err)}`);
  }
  return finalizeGooglePlayRegionResult(state.countryIso2, state.hasActiveProfile, failOnChina, false);
}

export function executeCheckRegion(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  const cfg = taskModuleConfig(task);
  const wantAccountRegion = googleModuleBool(cfg, MODULE_SETTING_CHECK_REGION_ENABLED);
  const wantPlayRegion = googleModuleBool(cfg, MODULE_SETTING_CHECK_PLAY_REGION_ENABLED);
  if (!wantAccountRegion && !wantPlayRegion) {
    return {
      status: 'complete',
      signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_REGION),
    };
  }
  const failOnChina = googleModuleBoolDefault(cfg, MODULE_SETTING_CHECK_REGION_FAIL_ON_CHINA, true);
  const summaries: string[] = [];
  try {
    if (wantAccountRegion) {
      summaries.push(checkGoogleAccountRegionInBrowser(failOnChina));
    }
    if (wantPlayRegion) {
      summaries.push(checkGooglePlayRegionInBrowser(failOnChina));
    }
  } catch (err) {
    return failedOutcome(err);
  }
  return {
    status: 'complete',
    resultMessage: summaries.join('，'),
    signal: googleNextMaintenanceSignalAfter(task, NODE_CHECK_REGION),
  };
}
