import {
  browserClick,
  browserClickAndFollow,
  browserFill,
  browserQueryElements,
  browserSetProxy,
  findGoogleByEmail,
  proxyResolveBrowser,
  runtimeSetRunProxy,
  type BrowserClickRequest,
  type BrowserElement,
  type ControlNode,
} from '@am/compat';
import {
  familyPaymentCardFromModuleConfig,
  parseFamilyPaymentCard,
  type FamilyPaymentCard,
} from '../config/manual_add_account.ts';
import {
  ACCOUNT_FIELD_PLAY_REGION,
  ACCOUNT_PLAY_REGION_NONE,
  FAMILY_JOIN_FAILURE_MODE_DELETE_PAYMENTS,
  FAMILY_JOIN_FAILURE_MODE_SWITCH_PLAY_COUNTRY,
  PLUGIN_ID,
} from '../contract.ts';
import { lookupCountry, lookupCountryISO2, normalizeISO2 } from '../country.ts';
import {
  appendLog,
  asTask,
  errorMessage,
  finalizeProxy,
  firstNonEmptyString,
  getAccountBinding,
  getBrowserNode,
  getProxyBinding,
  proxyRequestForTask,
  replaceProtocolProxy,
  requireBrowserNode,
  setGooglePlayRegion,
  setGooglePlayRegionNone,
  setProxyBinding,
  stateValue,
  STATE_PROTOCOL_HANDLE,
  taskModuleConfig,
  type ProxyBinding,
  type RuntimeTask,
} from '../runtime.ts';
import { runBrowserTransition } from './transition.ts';
import { waitGoogleLoginPage } from './login_page_probe.ts';
import {
  getGoogleBrowserState,
  openGoogleURLWithNetworkProtocolRetry,
} from './navigation_error.ts';
import { resolveGoogleMaintenanceIdentityChallenge } from './maintenance.ts';
import { isGoogleAccountsHost } from './login_page_probe.ts';
import { attemptGoogleFamilyJoinOnCurrentPage } from './family_setup.ts';

void asTask;
void getProxyBinding;

const GOOGLE_PLAY_SETTINGS_URL = 'https://play.google.com/settings?hl=en';
const GOOGLE_PAYMENTS_SETTINGS_URL = 'https://payments.google.com/gp/w/home/settings?hl=en';
const GOOGLE_PAYMENTS_ORIGIN = 'https://payments.google.com';
const CLOUDFLARE_TRACE_URL = 'https://www.cloudflare.com/cdn-cgi/trace';
const GOOGLE_PAYMENTS_MAX_CLOSE_LOOP = 3;
const GOOGLE_FAMILY_RESIN_MAX_SWITCH = 2;
const GOOGLE_PLAY_REGION_LOAD_WAIT_MS = 60_000;
const GOOGLE_PLAY_SECTION_MISSING_WAIT_MS = 8_000;

export interface GooglePlayCountryState {
  loaded: boolean;
  loading: boolean;
  sectionFound: boolean;
  countryName: string;
  countryIso2: string;
  hasActiveProfile: boolean;
  canSwitchWithPaymentMethod: boolean;
  switchCountryName: string;
  switchCountryIso2: string;
}

export function effectivePlaySwitchISO2(s: GooglePlayCountryState): string {
  return s.switchCountryIso2 || s.countryIso2;
}

export function googleCountryDisplay(iso2: string): string {
  const norm = normalizeISO2(iso2);
  if (!norm) return '';
  const item = lookupCountryISO2(norm);
  if (item) {
    return `${item.chineseName}(${item.iso2})`;
  }
  return norm;
}

export function parseGooglePlayCountryState(
  pageText: string,
  hasAddCardBtn: boolean,
): GooglePlayCountryState {
  const rawLines = String(pageText ?? '').replace(/\r\n/g, '\n').split('\n');
  let start = -1;
  for (let i = 0; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();
    if (trimmed.toLowerCase() === 'country and profiles' || trimmed === '国家/地区和个人资料') {
      start = i + 1;
      break;
    }
  }
  if (start < 0) {
    return {
      loaded: false,
      loading: true,
      sectionFound: false,
      countryName: '',
      countryIso2: '',
      hasActiveProfile: false,
      canSwitchWithPaymentMethod: false,
      switchCountryName: '',
      switchCountryIso2: '',
    };
  }

  const section: string[] = [];
  for (let i = start; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (lower.startsWith('your play country determines') || trimmed === 'Google Play') {
      break;
    }
    section.push(trimmed);
  }
  if (section.length === 0) {
    return {
      loaded: false,
      loading: true,
      sectionFound: true,
      countryName: '',
      countryIso2: '',
      hasActiveProfile: false,
      canSwitchWithPaymentMethod: false,
      switchCountryName: '',
      switchCountryIso2: '',
    };
  }
  for (const line of section) {
    const lower = line.toLowerCase();
    if (lower === 'loading…' || lower === 'loading...' || lower === 'loading' || line === '正在加载…' || line === '正在加载...') {
      return {
        loaded: false,
        loading: true,
        sectionFound: true,
        countryName: '',
        countryIso2: '',
        hasActiveProfile: false,
        canSwitchWithPaymentMethod: false,
        switchCountryName: '',
        switchCountryIso2: '',
      };
    }
  }

  const state: GooglePlayCountryState = {
    loaded: true,
    loading: false,
    sectionFound: true,
    countryName: '',
    countryIso2: '',
    hasActiveProfile: false,
    canSwitchWithPaymentMethod: false,
    switchCountryName: '',
    switchCountryIso2: '',
  };
  let switchMarkerIndex = -1;

  for (let idx = 0; idx < section.length; idx++) {
    const line = section[idx];
    const lower = line.toLowerCase();
    if (lower.includes('add a payment method to switch') || lower === 'add credit or debit card') {
      state.canSwitchWithPaymentMethod = true;
      if (switchMarkerIndex < 0) switchMarkerIndex = idx;
      continue;
    }
    if (lower.startsWith('switch to the ') && lower.endsWith(' play store')) {
      const candidate = line.slice('Switch to the '.length, line.length - ' Play Store'.length).trim();
      const item = lookupCountry(candidate);
      if (item) {
        state.canSwitchWithPaymentMethod = true;
        state.switchCountryName = candidate;
        state.switchCountryIso2 = item.iso2;
        if (switchMarkerIndex < 0) switchMarkerIndex = idx;
      }
      continue;
    }
    const item = lookupCountry(line);
    if (item) {
      if (!state.countryIso2) {
        state.countryName = line;
        state.countryIso2 = item.iso2;
      } else if (!state.switchCountryIso2) {
        state.switchCountryName = line;
        state.switchCountryIso2 = item.iso2;
      }
    }
  }

  if (hasAddCardBtn) {
    state.canSwitchWithPaymentMethod = true;
  }

  if (state.canSwitchWithPaymentMethod) {
    if (!state.switchCountryIso2 && state.countryIso2) {
      state.switchCountryIso2 = state.countryIso2;
      state.switchCountryName = state.countryName;
    }
    state.hasActiveProfile = Boolean(state.countryIso2 && switchMarkerIndex >= 2);
  } else if (state.countryIso2) {
    state.hasActiveProfile = true;
  }

  return state;
}

export function waitGooglePlayCountryState(node: ControlNode): GooglePlayCountryState {
  const navRefreshed = { value: false };
  let reauthAttempted = false;
  let missingSectionSince = 0;
  try {
    const transition = runBrowserTransition<GooglePlayCountryState>(
      { timeoutMs: GOOGLE_PLAY_REGION_LOAD_WAIT_MS },
      () => {
        const state = getGoogleBrowserState(node, navRefreshed);
        if (String(state.pendingUrl ?? '').trim()) {
          missingSectionSince = 0;
          return {
            loaded: false,
            loading: true,
            sectionFound: false,
            countryName: '',
            countryIso2: '',
            hasActiveProfile: false,
            canSwitchWithPaymentMethod: false,
            switchCountryName: '',
            switchCountryIso2: '',
          };
        }
        const curURL = String(state.url ?? '').trim();
        if (isGoogleAccountsHost(curURL)) {
          missingSectionSince = 0;
          if (reauthAttempted) {
            throw new Error(`打开 Google Play 设置页仍停留在登录验证页: ${curURL}`);
          }
          reauthAttempted = true;
          const { probe, page } = waitGoogleLoginPage(node);
          if (page !== 'complete' && page !== '') {
            const { identityException: blocked } = resolveGoogleMaintenanceIdentityChallenge(node, probe, page);
            if (blocked) {
              throw new Error('打开 Google Play 设置页触发身份验证拦截');
            }
          }
          openGoogleURLWithNetworkProtocolRetry(node, GOOGLE_PLAY_SETTINGS_URL);
          return {
            loaded: false,
            loading: true,
            sectionFound: false,
            countryName: '',
            countryIso2: '',
            hasActiveProfile: false,
            canSwitchWithPaymentMethod: false,
            switchCountryName: '',
            switchCountryIso2: '',
          };
        }
        let host = '';
        try {
          host = new URL(curURL).hostname.trim().toLowerCase();
        } catch {
          host = '';
        }
        if (host !== 'play.google.com') {
          missingSectionSince = 0;
          return {
            loaded: false,
            loading: true,
            sectionFound: false,
            countryName: '',
            countryIso2: '',
            hasActiveProfile: false,
            canSwitchWithPaymentMethod: false,
            switchCountryName: '',
            switchCountryIso2: '',
          };
        }
        let hasAddCard = false;
        try {
          const els = browserQueryElements(
            { selector: 'button, [role="button"]', text: 'Add credit or debit card', visibleOnly: true, max: 2 },
            node,
          );
          hasAddCard = els.length > 0;
        } catch {
          hasAddCard = false;
        }
        const parsedState = parseGooglePlayCountryState(String(state.text ?? ''), hasAddCard);
        if (parsedState.loaded || parsedState.sectionFound) {
          missingSectionSince = 0;
          return parsedState;
        }
        const trimmedText = String(state.text ?? '').trim();
        const lowerText = trimmedText.toLowerCase();
        if (
          String(state.readyState ?? '').trim().toLowerCase() === 'complete' &&
          trimmedText !== '' &&
          !lowerText.includes('loading') &&
          !trimmedText.includes('正在加载')
        ) {
          if (missingSectionSince === 0) {
            missingSectionSince = Date.now();
          } else if (Date.now() - missingSectionSince >= GOOGLE_PLAY_SECTION_MISSING_WAIT_MS) {
            return {
              loaded: true,
              loading: false,
              sectionFound: false,
              countryName: '',
              countryIso2: '',
              hasActiveProfile: false,
              canSwitchWithPaymentMethod: false,
              switchCountryName: '',
              switchCountryIso2: '',
            };
          }
        } else {
          missingSectionSince = 0;
        }
        return parsedState;
      },
      (obs) => (obs.loaded ? 'reached' : 'pending'),
    );
    return transition.observation;
  } catch (err) {
    throw new Error(`等待 Google Play 地区加载超时（最多 60s）: ${errorMessage(err)}`);
  }
}

export function inspectGooglePlayRegion(): GooglePlayCountryState {
  const node = requireBrowserNode();
  try {
    openGoogleURLWithNetworkProtocolRetry(node, GOOGLE_PLAY_SETTINGS_URL);
  } catch (err) {
    throw new Error(`打开 Google Play 设置页失败: ${errorMessage(err)}`);
  }
  return waitGooglePlayCountryState(node);
}

export function lookupGoogleAccountPlayRegion(email: string): string {
  const norm = String(email ?? '').trim().toLowerCase();
  if (!norm) return '';
  try {
    const found = findGoogleByEmail(norm);
    if (!found.found || !found.account?.pluginData) return '';
    return normalizeISO2(found.account.pluginData[PLUGIN_ID]?.[ACCOUNT_FIELD_PLAY_REGION] ?? '');
  } catch {
    return '';
  }
}

export function existingGooglePlayRegion(email: string): string {
  const binding = getAccountBinding();
  const raw = String(binding?.account?.pluginData?.[PLUGIN_ID]?.[ACCOUNT_FIELD_PLAY_REGION] ?? '').trim();
  const code = normalizeISO2(raw);
  if (code) return code;
  if (raw === ACCOUNT_PLAY_REGION_NONE) return '';
  return lookupGoogleAccountPlayRegion(email);
}

export function isPaymentsSignupURL(rawURL: string): boolean {
  try {
    const parsed = new URL(String(rawURL ?? '').trim());
    return (
      parsed.hostname.trim().toLowerCase() === 'payments.google.com' &&
      parsed.pathname.toLowerCase().includes('/signup')
    );
  } catch {
    return false;
  }
}

function isPaymentsReauthPromptURL(rawURL: string): boolean {
  try {
    const parsed = new URL(String(rawURL ?? '').trim());
    return (
      parsed.hostname.trim().toLowerCase() === 'payments.google.com' &&
      parsed.pathname.toLowerCase().includes('/reauthprompt')
    );
  } catch {
    return false;
  }
}

function isPaymentsSettingsURL(rawURL: string): boolean {
  try {
    const parsed = new URL(String(rawURL ?? '').trim());
    return (
      parsed.hostname.trim().toLowerCase() === 'payments.google.com' &&
      parsed.pathname.toLowerCase().includes('/settings')
    );
  } catch {
    return false;
  }
}

function resolvePaymentsAccountsChallenge(node: ControlNode): void {
  const { probe, page } = waitGoogleLoginPage(node);
  if (page !== 'complete' && page !== '') {
    const { identityException: blocked } = resolveGoogleMaintenanceIdentityChallenge(node, probe, page);
    if (blocked) {
      throw new Error('Google 付款身份验证被拦截，无法继续关闭付款资料');
    }
  }
}

function handlePaymentsReauthPrompt(node: ControlNode): void {
  try {
    browserClick({ selector: 'button, [role="button"]', text: "Verify it's you", method: 'dom' }, node);
  } catch (err) {
    throw new Error(`点击付款设置 Verify it's you 按钮失败: ${errorMessage(err)}`);
  }
  const navRefreshed = { value: false };
  const res = runBrowserTransition<string>(
    { timeoutMs: 20_000 },
    () => {
      const state = getGoogleBrowserState(node, navRefreshed);
      if (String(state.pendingUrl ?? '').trim()) return '';
      if (!isPaymentsReauthPromptURL(String(state.url ?? ''))) {
        return String(state.url ?? '');
      }
      return '';
    },
    (nextURL) => (nextURL ? 'reached' : 'pending'),
  );
  if (isGoogleAccountsHost(res.observation)) {
    resolvePaymentsAccountsChallenge(node);
  }
}

function waitPaymentsSettingsRoute(node: ControlNode): string {
  const navRefreshed = { value: false };
  try {
    const res = runBrowserTransition<string>(
      { timeoutMs: 25_000 },
      () => {
        const state = getGoogleBrowserState(node, navRefreshed);
        if (String(state.pendingUrl ?? '').trim()) return '';
        const cur = String(state.url ?? '').trim();
        if (isPaymentsSignupURL(cur)) return 'signup';
        if (isPaymentsReauthPromptURL(cur)) return 'reauthprompt';
        if (isGoogleAccountsHost(cur)) return 'accounts';
        if (isPaymentsSettingsURL(cur)) {
          try {
            const els = browserQueryElements(
              { selector: 'a', text: 'Close payments profile', visibleOnly: true, max: 2 },
              node,
            );
            if (els.length > 0) return 'settings';
          } catch {
            // keep polling
          }
        }
        return '';
      },
      (route) => (route ? 'reached' : 'pending'),
    );
    return res.observation;
  } catch (err) {
    throw new Error(`等待 Google 付款设置页加载超时: ${errorMessage(err)}`);
  }
}

function clickWithFollow(node: ControlNode, clickReq: Record<string, unknown>, timeoutMs = 15_000): boolean {
  try {
    browserClickAndFollow(clickReq as BrowserClickRequest, timeoutMs, node);
    return true;
  } catch {
    return false;
  }
}

function closeSinglePaymentsProfileOnSettingsPage(node: ControlNode): void {
  const clickReq = { selector: 'a', text: 'Close payments profile', method: 'native' };
  const followed = clickWithFollow(node, clickReq);
  if (!followed) {
    try {
      browserClick(clickReq, node);
    } catch (err) {
      throw new Error(`点击 Close payments profile 失败: ${errorMessage(err)}`);
    }
  }

  const navRefreshed = { value: false };
  const stepRes = runBrowserTransition<string>(
    { timeoutMs: 25_000 },
    () => {
      const state = getGoogleBrowserState(node, navRefreshed);
      if (String(state.pendingUrl ?? '').trim()) return '';
      const cur = String(state.url ?? '');
      if (isGoogleAccountsHost(cur)) return 'accounts';
      if (isPaymentsSignupURL(cur)) return 'signup';
      try {
        const els = browserQueryElements(
          { selector: 'iframe[id^="popupWidget_"]', visibleOnly: true, max: 2 },
          node,
        );
        if (els.length > 0) return 'wipeout';
      } catch {
        // ignore
      }
      return '';
    },
    (kind) => (kind ? 'reached' : 'pending'),
  );

  if (stepRes.observation === 'signup') return;
  if (stepRes.observation === 'accounts') {
    appendLog('info', '关闭付款资料触发新窗口身份验证，正在自动完成校验。');
    resolvePaymentsAccountsChallenge(node);
    runBrowserTransition<boolean>(
      { timeoutMs: 25_000 },
      () => {
        const state = getGoogleBrowserState(node, navRefreshed);
        if (isGoogleAccountsHost(String(state.url ?? '')) || String(state.pendingUrl ?? '').trim()) {
          return false;
        }
        try {
          const els = browserQueryElements(
            { selector: 'iframe[id^="popupWidget_"]', visibleOnly: true, max: 2 },
            node,
          );
          return els.length > 0;
        } catch {
          return false;
        }
      },
      (ready) => (ready ? 'reached' : 'pending'),
    );
  }

  const frameNode: ControlNode = {
    ...node,
    frameOrigin: GOOGLE_PAYMENTS_ORIGIN,
    frameSelector: 'iframe[id^="popupWidget_"]',
  };
  runBrowserTransition<boolean>(
    { timeoutMs: 20_000 },
    () => {
      try {
        return browserQueryElements({ selector: '[role="listbox"]', visibleOnly: true, max: 2 }, frameNode).length > 0;
      } catch {
        return false;
      }
    },
    (ready) => (ready ? 'reached' : 'pending'),
  );

  try {
    browserClick({ selector: '[role="listbox"]', method: 'native' }, frameNode);
  } catch (err) {
    throw new Error(`展开关闭付款资料原因下拉框失败: ${errorMessage(err)}`);
  }
  try {
    browserClick({ selector: '[role="menuitem"]', pattern: 'give a reason', method: 'native' }, frameNode);
  } catch (err) {
    throw new Error(`选择关闭付款资料原因失败: ${errorMessage(err)}`);
  }
  try {
    browserClick({ selector: '[role="button"], button', text: 'Close payments profile', method: 'native' }, frameNode);
  } catch (err) {
    throw new Error(`点击最终 Close payments profile 确认按钮失败: ${errorMessage(err)}`);
  }

  runBrowserTransition<boolean>(
    { timeoutMs: 25_000 },
    () => {
      const state = getGoogleBrowserState(node, navRefreshed);
      if (String(state.pendingUrl ?? '').trim()) return false;
      return !isPaymentsSettingsURL(String(state.url ?? ''));
    },
    (closed) => (closed ? 'reached' : 'pending'),
  );
}

export function closeGooglePaymentsProfiles(): boolean {
  const node = requireBrowserNode();
  let closedCount = 0;

  for (let round = 0; round < GOOGLE_PAYMENTS_MAX_CLOSE_LOOP; round++) {
    try {
      openGoogleURLWithNetworkProtocolRetry(node, GOOGLE_PAYMENTS_SETTINGS_URL);
    } catch (err) {
      throw new Error(`打开 Google 付款设置页失败: ${errorMessage(err)}`);
    }
    let route = waitPaymentsSettingsRoute(node);
    if (route === 'signup') {
      if (closedCount > 0) {
        appendLog('info', `Google 付款资料已全部关闭（共关闭 ${closedCount} 个），复查已跳转 signup。`);
      } else {
        appendLog('info', 'Google 付款设置页已跳转 signup，当前账号无付款资料。');
      }
      return closedCount > 0;
    }
    if (route === 'reauthprompt') {
      appendLog('info', 'Google 付款设置触发身份验证提示（reauthprompt），正在点击验证身份。');
      handlePaymentsReauthPrompt(node);
      route = waitPaymentsSettingsRoute(node);
      if (route === 'signup') return closedCount > 0;
    }
    if (route === 'accounts') {
      resolvePaymentsAccountsChallenge(node);
      route = waitPaymentsSettingsRoute(node);
      if (route === 'signup') return closedCount > 0;
    }
    if (route !== 'settings') {
      throw new Error(`打开 Google 付款设置页状态未预期: ${route}`);
    }
    appendLog('info', `检测到账号存在 Google 付款资料，正在执行第 ${closedCount + 1} 次关闭。`);
    closeSinglePaymentsProfileOnSettingsPage(node);
    closedCount++;
  }

  openGoogleURLWithNetworkProtocolRetry(node, GOOGLE_PAYMENTS_SETTINGS_URL);
  const route = waitPaymentsSettingsRoute(node);
  if (route !== 'signup') {
    throw new Error(`已连续关闭 ${closedCount} 个付款资料，但付款设置页仍未跳转 signup（当前状态:${route}）`);
  }
  return closedCount > 0;
}

export function parseCloudflareTraceCountry(body: string): string {
  for (const line of String(body ?? '').replace(/\r\n/g, '\n').split('\n')) {
    const trimmed = line.trim();
    if (trimmed.toLowerCase().startsWith('loc=')) {
      return normalizeISO2(trimmed.slice(4).trim());
    }
  }
  return '';
}

function probeCloudflareTraceCountry(node: ControlNode): string {
  try {
    openGoogleURLWithNetworkProtocolRetry(node, CLOUDFLARE_TRACE_URL);
  } catch (err) {
    throw new Error(`打开 Cloudflare 探测地址失败: ${errorMessage(err)}`);
  }
  const navRefreshed = { value: false };
  try {
    const res = runBrowserTransition<string>(
      { timeoutMs: 20_000 },
      () => {
        const state = getGoogleBrowserState(node, navRefreshed);
        if (String(state.pendingUrl ?? '').trim()) return '';
        return parseCloudflareTraceCountry(String(state.text ?? ''));
      },
      (loc) => (loc ? 'reached' : 'pending'),
    );
    return res.observation;
  } catch (err) {
    throw new Error(`读取 Cloudflare 出口国家失败: ${errorMessage(err)}`);
  }
}

export function isResinProxyTask(task: RuntimeTask): boolean {
  const src = String((task.config?.proxy as Record<string, unknown> | undefined)?.source ?? '').trim();
  return src.toLowerCase() === 'resin';
}

function applyGoogleFamilySwitchedProxy(node: ControlNode, nextProxy: ProxyBinding): void {
  const targetNode = node.id ? node : getBrowserNode();
  if (targetNode?.id) {
    try {
      browserSetProxy(nextProxy as Record<string, unknown>, targetNode);
    } catch (err) {
      throw new Error(`更新浏览器代理失败: ${errorMessage(err)}`);
    }
  }
  if (stateValue(STATE_PROTOCOL_HANDLE) !== '') {
    try {
      replaceProtocolProxy({}, nextProxy);
    } catch (err) {
      throw new Error(`更新协议客户端代理失败: ${errorMessage(err)}`);
    }
  }
  setProxyBinding(nextProxy);
  try {
    runtimeSetRunProxy(nextProxy as Record<string, unknown>);
  } catch {
    // optional
  }
}

function switchGoogleFamilyResinProxy(task: RuntimeTask, targetRegion: string): void {
  if (!isResinProxyTask(task)) {
    throw new Error('当前代理来源不是 resin，不触发自动换代理');
  }
  const node = getBrowserNode();
  if (!node) {
    throw new Error('Google 浏览器未初始化');
  }
  try {
    finalizeProxy({} as never, task, false);
  } catch {
    // best effort release prior proxy
  }

  const req = proxyRequestForTask({} as never, task);
  req.stickyEnabled = false;
  req.preferredProxySource = '';
  req.preferredProxyIdentity = '';
  req.resinSelectedIp = '';
  const target = normalizeISO2(targetRegion);
  if (target && String(req.resinCountryCode ?? '').trim().toUpperCase() !== target.toUpperCase()) {
    req.resinCountryCode = target;
    req.resinRegionPlaceId = 0;
    req.resinCityPlaceId = 0;
  }

  let nextProxy: ProxyBinding;
  try {
    nextProxy = proxyResolveBrowser(req) as ProxyBinding;
  } catch (err) {
    throw new Error(`获取新的 Resin 代理失败: ${errorMessage(err)}`);
  }
  if (!nextProxy?.enabled) {
    throw new Error('新的 Resin 代理不可用');
  }
  applyGoogleFamilySwitchedProxy(node, nextProxy);
  setProxyBinding(nextProxy);
  try {
    runtimeSetRunProxy({ ...nextProxy, proxyId: nextProxy.proxyId });
  } catch {
    // optional
  }
  appendLog(
    'info',
    `已自动切换 Resin 代理（出口:${firstNonEmptyString(nextProxy.ipAddress, nextProxy.label, nextProxy.host)}）。`,
  );
}

const COUNTRY_POSTAL_CODES: Record<string, string> = {
  US: '19807',
  JP: '100-0001',
  GB: 'SW1A 1AA',
  CA: 'M5V 2T6',
  AU: '2000',
  DE: '10115',
  FR: '75001',
  SG: '018956',
  TW: '100',
  KR: '03141',
  NL: '1012 JS',
  IT: '00184',
  ES: '28001',
  BR: '01001-000',
  IN: '110001',
  MX: '01000',
  TR: '34000',
  ID: '10110',
  TH: '10100',
  MY: '50000',
  PH: '1000',
  VN: '100000',
  PL: '00-001',
  SE: '111 22',
  CH: '8001',
  NO: '0150',
  DK: '1050',
  FI: '00100',
  IE: 'D02 X285',
  NZ: '1010',
  ZA: '2000',
  IL: '6100001',
  AR: 'C1002',
  CL: '8320000',
  CO: '110111',
  PE: '15001',
  UA: '01001',
  CZ: '110 00',
  AT: '1010',
  BE: '1000',
  PT: '1100-148',
  GR: '105 57',
  HU: '1051',
  RO: '010011',
  BG: '1000',
  SK: '811 01',
  HR: '10000',
  RS: '11000',
  EG: '11511',
  NG: '100001',
  PK: '44000',
  BD: '1000',
  RU: '101000',
  KZ: '010000',
};

export function postalCodeForCountry(iso2: string): string {
  const code = normalizeISO2(iso2);
  return COUNTRY_POSTAL_CODES[code] ?? '10001';
}

function switchGooglePlayCountryWithCard(
  task: RuntimeTask,
  targetRegionInput: string,
  card: FamilyPaymentCard,
): string {
  const node = requireBrowserNode();
  const targetRegion = normalizeISO2(targetRegionInput);
  let playState!: GooglePlayCountryState;
  const maxAttempts = isResinProxyTask(task) ? 1 + GOOGLE_FAMILY_RESIN_MAX_SWITCH : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0) {
      switchGoogleFamilyResinProxy(task, targetRegion);
    }
    playState = inspectGooglePlayRegion();
    const switchISO = effectivePlaySwitchISO2(playState);
    if (playState.hasActiveProfile && (!targetRegion || playState.countryIso2 === targetRegion)) {
      setGooglePlayRegion(playState.countryIso2);
      appendLog('info', `Google Play 当前已是激活地区 ${googleCountryDisplay(playState.countryIso2)}，无需重复绑卡。`);
      return playState.countryIso2;
    }
    if (playState.canSwitchWithPaymentMethod && (!targetRegion || switchISO === targetRegion)) {
      break;
    }
    if (attempt + 1 < maxAttempts) {
      appendLog(
        'warn',
        `Google Play 当前可切换地区为 ${firstNonEmptyString(
          googleCountryDisplay(switchISO),
          '未知',
        )}（可绑卡:${playState.canSwitchWithPaymentMethod}），与目标地区 ${googleCountryDisplay(
          targetRegion,
        )} 不符，将切换 Resin 代理重试。`,
      );
      continue;
    }
    if (targetRegion && switchISO !== targetRegion) {
      throw new Error(
        `Google Play 可切换地区为 ${firstNonEmptyString(
          googleCountryDisplay(switchISO),
          '未知',
        )}，与目标地区 ${googleCountryDisplay(targetRegion)} 不一致`,
      );
    }
    if (!playState.canSwitchWithPaymentMethod) {
      throw new Error(
        `Google Play 设置页未提供添加信用卡切换地区入口（当前地区:${firstNonEmptyString(
          googleCountryDisplay(playState.countryIso2),
          '未知',
        )}）`,
      );
    }
  }

  const bindCountry = effectivePlaySwitchISO2(playState);
  appendLog(
    'info',
    `Google Play 可切换到 ${firstNonEmptyString(
      googleCountryDisplay(bindCountry),
      playState.countryName,
    )}，开始通过添加信用卡完成付款国家变更。`,
  );

  try {
    browserClick({ selector: 'button, [role="button"]', text: 'Add credit or debit card', method: 'dom' }, node);
  } catch (err) {
    throw new Error(`点击 Play Add credit or debit card 失败: ${errorMessage(err)}`);
  }

  const stepRes = runBrowserTransition<string>(
    { timeoutMs: 15_000 },
    () => {
      try {
        if (browserQueryElements({ selector: '#hnyNZeIframe', visibleOnly: true, max: 1 }, node).length > 0) {
          return 'iframe';
        }
      } catch {
        // ignore
      }
      try {
        if (
          browserQueryElements({ selector: '[role="dialog"] button, button', text: 'Continue', visibleOnly: true, max: 2 }, node)
            .length > 0
        ) {
          return 'continue';
        }
      } catch {
        // ignore
      }
      return '';
    },
    (kind) => (kind ? 'reached' : 'pending'),
  );
  if (stepRes.observation === 'continue') {
    try {
      browserClick({ selector: '[role="dialog"] button, button', text: 'Continue', method: 'dom' }, node);
    } catch (err) {
      throw new Error(`点击 Play 切换国家确认弹窗 Continue 失败: ${errorMessage(err)}`);
    }
    runBrowserTransition<boolean>(
      { timeoutMs: 20_000 },
      () => {
        try {
          return browserQueryElements({ selector: '#hnyNZeIframe', visibleOnly: true, max: 1 }, node).length > 0;
        } catch {
          return false;
        }
      },
      (ready) => (ready ? 'reached' : 'pending'),
    );
  }

  const frameNode: ControlNode = {
    ...node,
    frameOrigin: GOOGLE_PAYMENTS_ORIGIN,
    frameSelector: '#hnyNZeIframe',
  };
  const inputsRes = runBrowserTransition<BrowserElement[]>(
    { timeoutMs: 20_000 },
    () => {
      try {
        const els = browserQueryElements({ selector: 'input[inputmode="numeric"]', visibleOnly: true, max: 5 }, frameNode);
        return els.length >= 3 ? els : [];
      } catch {
        return [];
      }
    },
    (els) => (els.length >= 3 ? 'reached' : 'pending'),
  );

  const numericIds: string[] = [];
  for (let i = 0; i < 3; i++) {
    const id = String(inputsRes.observation[i]?.id ?? '').trim();
    if (!id) throw new Error(`绑卡表单第 ${i + 1} 个输入框缺少 id`);
    numericIds.push(`#${id}`);
  }
  browserFill(numericIds[0], card.number, frameNode);
  browserFill(numericIds[1], card.expiry, frameNode);
  browserFill(numericIds[2], card.cvv, frameNode);

  try {
    const zipEls = browserQueryElements(
      { selector: 'input[autocomplete="postal-code"]', visibleOnly: true, max: 2 },
      frameNode,
    );
    if (zipEls.length > 0) {
      const zipId = String(zipEls[0].id ?? '').trim();
      const zipSelector = zipId ? `#${zipId}` : 'input[autocomplete="postal-code"]';
      const postal = postalCodeForCountry(bindCountry);
      try {
        browserClick({ selector: zipSelector, method: 'dom' }, frameNode);
      } catch {
        // ignore
      }
      browserFill(zipSelector, postal, frameNode);
    }
  } catch {
    // ignore optional postal field
  }

  try {
    browserClick({ selector: 'button, [role="button"]', text: 'Save card', method: 'native' }, frameNode);
  } catch (err) {
    throw new Error(`点击 Save card 提交绑卡失败: ${errorMessage(err)}`);
  }

  interface SaveCardObs {
    closed: boolean;
    errAlert: string;
  }
  const saveRes = runBrowserTransition<SaveCardObs>(
    { timeoutMs: 25_000 },
    () => {
      try {
        if (browserQueryElements({ selector: '#hnyNZeIframe', visibleOnly: true, max: 1 }, node).length === 0) {
          return { closed: true, errAlert: '' };
        }
      } catch {
        // ignore
      }
      try {
        const alerts = browserQueryElements({ selector: '[role="alert"]', visibleOnly: true, max: 3 }, frameNode);
        const parts = alerts.map((el) => String(el.text ?? '').trim()).filter(Boolean);
        if (parts.length > 0) {
          return { closed: false, errAlert: parts.join(' | ') };
        }
      } catch {
        // ignore
      }
      return { closed: false, errAlert: '' };
    },
    (obs) => (obs.closed || obs.errAlert ? 'reached' : 'pending'),
  );
  if (saveRes.observation.errAlert) {
    throw new Error(`Play 绑卡被拒绝: ${saveRes.observation.errAlert}`);
  }

  const updatedState = waitGooglePlayCountryState(node);
  if (updatedState.hasActiveProfile && updatedState.countryIso2) {
    setGooglePlayRegion(updatedState.countryIso2);
    appendLog('info', `Google Play 付款国家变更成功，已确认并记录 Play 地区: ${googleCountryDisplay(updatedState.countryIso2)}。`);
    return updatedState.countryIso2;
  }
  return bindCountry;
}

export function ensureManagerPlayRegionRecorded(managerEmail: string): string {
  const existing = existingGooglePlayRegion(managerEmail);
  if (existing) return existing;
  appendLog('info', `母号 ${managerEmail} 尚未记录 Play 地区，正在查询 Google Play 设置页。`);
  let state: GooglePlayCountryState;
  try {
    state = inspectGooglePlayRegion();
  } catch (err) {
    appendLog('warn', `查询母号 ${managerEmail} Play 地区失败（不阻断建组流程）: ${errorMessage(err)}`);
    return '';
  }
  if (state.hasActiveProfile && state.countryIso2) {
    try {
      setGooglePlayRegion(state.countryIso2);
      appendLog('info', `已记录母号 ${managerEmail} Play 地区: ${googleCountryDisplay(state.countryIso2)}。`);
    } catch (saveErr) {
      appendLog('warn', `写入母号 ${managerEmail} Play 地区失败: ${errorMessage(saveErr)}`);
    }
    return state.countryIso2;
  }
  try {
    setGooglePlayRegionNone();
  } catch (saveErr) {
    appendLog('warn', `写入母号 ${managerEmail} Play 地区（无付款资料）失败: ${errorMessage(saveErr)}`);
  }
  appendLog(
    'info',
    `母号 ${managerEmail} 在 Google Play 设置页尚未建立正式付款地区（当前可切换:${firstNonEmptyString(
      googleCountryDisplay(effectivePlaySwitchISO2(state)),
      '未知',
    )}），已记录为无付款资料。`,
  );
  return '';
}

export function normalizeCachedFamilyJoinURL(rawURL: string): string {
  const trimmed = String(rawURL ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const lowerPath = parsed.pathname.toLowerCase();
    if (!lowerPath.includes('/family/join')) return '';
    if (lowerPath.includes('/family/join/success')) return '';
    const idx = lowerPath.indexOf('/family/join/error/');
    if (idx >= 0) {
      parsed.pathname =
        parsed.pathname.slice(0, idx) +
        '/family/join/' +
        parsed.pathname.slice(idx + '/family/join/error/'.length);
      return parsed.toString();
    }
    return trimmed;
  } catch {
    return trimmed;
  }
}

export function retryGoogleFamilyJoinWithCachedURL(
  node: ControlNode,
  cachedJoinURL: string,
): { joined: boolean; rejected: boolean; rejectReason: string } {
  try {
    openGoogleURLWithNetworkProtocolRetry(node, cachedJoinURL);
  } catch (err) {
    throw new Error(`重新打开已缓存的家庭邀请链接失败: ${errorMessage(err)}`);
  }
  return attemptGoogleFamilyJoinOnCurrentPage(node);
}

export function recoverAndRetryGoogleFamilyJoin(
  task: RuntimeTask,
  failureMode: string,
  targetRegionInput: string,
  cachedJoinURL: string,
  initialReasonInput: string,
): boolean {
  const node = requireBrowserNode();
  const targetRegion = normalizeISO2(targetRegionInput);
  let initialReason = initialReasonInput;

  if (failureMode === FAMILY_JOIN_FAILURE_MODE_DELETE_PAYMENTS) {
    appendLog('warn', `子号首次加入家庭被拒绝（${initialReason}），进入「删除付款资料重试」模式。`);
    let hadProfile = false;
    try {
      hadProfile = closeGooglePaymentsProfiles();
    } catch (err) {
      throw new Error(`关闭子号付款资料失败（首次拒绝:${initialReason}）: ${errorMessage(err)}`);
    }
    if (hadProfile) {
      appendLog('info', '已删除子号付款资料，正在使用已缓存的家庭邀请链接重试加入。');
      const retried = retryGoogleFamilyJoinWithCachedURL(node, cachedJoinURL);
      if (retried.joined) return true;
      if (!retried.rejected) return false;
      initialReason = retried.rejectReason;
      appendLog('warn', `删除付款资料后重试加入仍被拒绝（${retried.rejectReason}），继续通过 Cloudflare 探测代理出口地区。`);
    }

    let cfCountry = '';
    try {
      cfCountry = probeCloudflareTraceCountry(node);
    } catch (cfErr) {
      throw new Error(`子号无付款资料且 Cloudflare 探测代理地区失败（拒绝原因:${initialReason}）: ${errorMessage(cfErr)}`);
    }
    if (targetRegion) {
      appendLog(
        'info',
        `子号无付款资料，Cloudflare 探测代理出口国家:${googleCountryDisplay(cfCountry)}，目标地区:${googleCountryDisplay(targetRegion)}。`,
      );
    } else {
      appendLog('info', `子号无付款资料，Cloudflare 探测代理出口国家:${googleCountryDisplay(cfCountry)}。`);
    }

    if (isResinProxyTask(task) && (!targetRegion || cfCountry !== targetRegion)) {
      for (let attempt = 0; attempt < GOOGLE_FAMILY_RESIN_MAX_SWITCH; attempt++) {
        appendLog(
          'info',
          `代理来源为 resin，正在自动切换代理（第 ${attempt + 1}/${GOOGLE_FAMILY_RESIN_MAX_SWITCH} 次）并使用缓存邀请链接重试。`,
        );
        try {
          switchGoogleFamilyResinProxy(task, targetRegion);
        } catch (err) {
          throw new Error(
            `自动切换 Resin 代理失败（当前出口:${googleCountryDisplay(cfCountry)}，拒绝原因:${initialReason}）: ${errorMessage(err)}`,
          );
        }
        try {
          const nextCF = probeCloudflareTraceCountry(node);
          if (nextCF) {
            cfCountry = nextCF;
            appendLog('info', `切换 Resin 代理后 Cloudflare 探测出口国家:${googleCountryDisplay(cfCountry)}。`);
            if (targetRegion && cfCountry !== targetRegion && attempt + 1 < GOOGLE_FAMILY_RESIN_MAX_SWITCH) {
              continue;
            }
          }
        } catch {
          // ignore trace error
        }
        const retried = retryGoogleFamilyJoinWithCachedURL(node, cachedJoinURL);
        if (retried.joined) return true;
        if (!retried.rejected) return false;
        initialReason = retried.rejectReason;
      }
    }

    if (targetRegion && cfCountry !== targetRegion) {
      throw new Error(
        `子号加入家庭被拒绝（${initialReason}）：当前无付款资料，Cloudflare 探测代理出口为 ${googleCountryDisplay(
          cfCountry,
        )}，与母号地区 ${googleCountryDisplay(targetRegion)} 不一致`,
      );
    }
    throw new Error(
      `子号加入家庭被拒绝（${initialReason}）：当前无付款资料，Cloudflare 探测代理出口为 ${googleCountryDisplay(
        cfCountry,
      )}`,
    );
  }

  if (failureMode === FAMILY_JOIN_FAILURE_MODE_SWITCH_PLAY_COUNTRY) {
    const card = parseFamilyPaymentCard(familyPaymentCardFromModuleConfig(taskModuleConfig(task)));
    appendLog('warn', `子号首次加入家庭被拒绝（${initialReason}），进入「付款国家变更（绑卡切区重试）」模式。`);
    try {
      closeGooglePaymentsProfiles();
    } catch (closeErr) {
      throw new Error(`付款国家变更前关闭旧付款资料失败（首次拒绝:${initialReason}）: ${errorMessage(closeErr)}`);
    }
    const switchedCountry = switchGooglePlayCountryWithCard(task, targetRegion, card);
    appendLog(
      'info',
      `Google Play 已切换至 ${firstNonEmptyString(googleCountryDisplay(switchedCountry), switchedCountry)}，正在使用已缓存的家庭邀请链接重试加入。`,
    );
    const retried = retryGoogleFamilyJoinWithCachedURL(node, cachedJoinURL);
    if (retried.joined) return true;
    if (!retried.rejected) return false;
    throw new Error(
      `Google Play 绑卡切换至 ${firstNonEmptyString(googleCountryDisplay(switchedCountry), switchedCountry)} 后重试加入仍被拒绝: ${retried.rejectReason}`,
    );
  }

  throw new Error(`子号加入家庭组被 Google 拒绝: ${initialReason}`);
}
