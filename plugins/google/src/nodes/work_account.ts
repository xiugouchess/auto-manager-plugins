import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserClick,
  browserExecuteAction,
  browserFill,
  browserGetState,
  browserQueryElements,
  runtimeSleep,
  type BrowserElement,
  type BrowserState,
  type ControlNode,
} from '@am/compat';
import {
  MODULE_SETTING_WORK_ACCOUNT_COUNTRY,
  MODULE_SETTING_WORK_ACCOUNT_DOMAIN,
  MODULE_SETTING_WORK_ACCOUNT_DOMAIN_MODE,
  MODULE_SETTING_WORK_ACCOUNT_PASSWORD,
  MODULE_SETTING_WORK_ACCOUNT_USERNAME,
  MODULE_SETTING_WORK_ACCOUNT_WHOIS_DISTRICT,
  MODULE_SETTING_WORK_ACCOUNT_WHOIS_PHONE_NUMBER,
  MODULE_SETTING_WORK_ACCOUNT_WHOIS_POSTAL_CODE,
  MODULE_SETTING_WORK_ACCOUNT_WHOIS_PROVINCE,
  MODULE_SETTING_WORK_ACCOUNT_WHOIS_STREET_ADDRESS,
  WORK_ACCOUNT_DOMAIN_MODE_EXISTING,
  WORK_ACCOUNT_DOMAIN_MODE_NEW,
} from '../contract.ts';
import { normalizeCountry } from '../country.ts';
import {
  appendLog,
  asTask,
  errorMessage,
  failedOutcome,
  getAccountBinding,
  googleModuleString,
  requireBrowserNode,
  taskModuleConfig,
  type RuntimeTask,
} from '../runtime.ts';
import { executeComplete } from './complete.ts';
import { executeInitialize } from './initialize.ts';
import { openGoogleURLWithNetworkProtocolRetry, recoverGoogleNavigationError } from './navigation_error.ts';

const WORK_ACCOUNT_HOME_URL = 'https://workspace.google.com/';
const WORK_ACCOUNT_HERO_GET_STARTED_SELECTOR = 'a[data-uj-def="hero_5050_hero"]';
const WORK_ACCOUNT_CREATE_NEW_ACCOUNT_SELECTOR = 'button[jsname="WO4al"]';
const WORK_ACCOUNT_CREATE_NEW_ACCOUNT_FALLBACK = 'button[aria-label="Create a new account"]';
const WORK_ACCOUNT_EMPLOYEE_JUST_YOU_SELECTOR = 'input[type="radio"][aria-label="One"]';
const WORK_ACCOUNT_EMPLOYEE_JUST_YOU_FALLBACK = 'input[type="radio"]';
const WORK_ACCOUNT_WELCOME_REGION_COMBOBOX = 'div[role="combobox"][aria-haspopup="listbox"]';
const WORK_ACCOUNT_WELCOME_REGION_LIST = 'ul[aria-label="Region List"]';
const WORK_ACCOUNT_WELCOME_NEXT_BUTTON = 'button[jsname="OCpkoe"]';
const WORK_ACCOUNT_WELCOME_NEXT_BUSY = 'button[jsname="OCpkoe"][aria-busy="true"]';
const WORK_ACCOUNT_WELCOME_NEXT_PROGRESS_HOST =
  'button[jsname="OCpkoe"] [jsname="VU2lue"]:not([aria-hidden="true"])';
const WORK_ACCOUNT_NEW_CUSTOM_DOMAIN_OPTION = '[role="option"][aria-label="Get a new custom domain"]';
const WORK_ACCOUNT_EXISTING_DOMAIN_OPTION =
  '[role="option"][aria-label="Set up using your existing domain"]';
const WORK_ACCOUNT_SELECT_DOMAIN_SEARCH_INPUT = 'input[role="combobox"]';
const WORK_ACCOUNT_SEARCH_DOMAIN_BUTTON = 'button[aria-label="Search domain names"]';
const WORK_ACCOUNT_SELECT_THIS_DOMAIN_TEXT = 'Select this domain';
const WORK_ACCOUNT_AGREE_AND_CONTINUE_TEXT = 'Agree and continue';
const WORK_ACCOUNT_USE_THIS_DOMAIN_TEXT = 'Use this domain';
const WORK_ACCOUNT_WHOIS_PROVINCE_CONTAINER = '#qjD4af-1';
const WORK_ACCOUNT_WHOIS_PROVINCE_COMBOBOX = '#qjD4af-1 [role="combobox"]';
const WORK_ACCOUNT_WHOIS_PROVINCE_OPTION = '#qjD4af-1 [role="option"]';
const WORK_ACCOUNT_POLL_INTERVAL_MS = 700;
const WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS = 45_000;
const WORK_ACCOUNT_PAGE_WAIT_TIMEOUT_MS = 25_000;
const WORK_ACCOUNT_ADMIN_CREATE_WAIT_TIMEOUT_MS = 60_000;
const WORK_ACCOUNT_DEFAULT_ADMIN_LAST_NAME = 'Admin';

interface WorkAccountSettings {
  domainMode: string;
  country: string;
  domain: string;
  username: string;
  password: string;
  whoisStreetAddress: string;
  whoisPostalCode: string;
  whoisDistrict: string;
  whoisProvince: string;
  whoisPhoneNumber: string;
}

function workAccountSettingsFromTask(task: RuntimeTask): WorkAccountSettings {
  const cfg = taskModuleConfig(task);
  const rawCountry = googleModuleString(cfg, MODULE_SETTING_WORK_ACCOUNT_COUNTRY);
  let domain = googleModuleString(cfg, MODULE_SETTING_WORK_ACCOUNT_DOMAIN)
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '')
    .trim();
  domain = domain.replace(/^www\./, '');
  const parsed: WorkAccountSettings = {
    domainMode: googleModuleString(cfg, MODULE_SETTING_WORK_ACCOUNT_DOMAIN_MODE).trim().toLowerCase(),
    country: normalizeCountry(rawCountry),
    domain,
    username: googleModuleString(cfg, MODULE_SETTING_WORK_ACCOUNT_USERNAME),
    password: googleModuleString(cfg, MODULE_SETTING_WORK_ACCOUNT_PASSWORD),
    whoisStreetAddress: googleModuleString(cfg, MODULE_SETTING_WORK_ACCOUNT_WHOIS_STREET_ADDRESS),
    whoisPostalCode: googleModuleString(cfg, MODULE_SETTING_WORK_ACCOUNT_WHOIS_POSTAL_CODE),
    whoisDistrict: googleModuleString(cfg, MODULE_SETTING_WORK_ACCOUNT_WHOIS_DISTRICT),
    whoisProvince: googleModuleString(cfg, MODULE_SETTING_WORK_ACCOUNT_WHOIS_PROVINCE),
    whoisPhoneNumber: googleModuleString(cfg, MODULE_SETTING_WORK_ACCOUNT_WHOIS_PHONE_NUMBER),
  };
  if (
    parsed.domainMode !== WORK_ACCOUNT_DOMAIN_MODE_EXISTING &&
    parsed.domainMode !== WORK_ACCOUNT_DOMAIN_MODE_NEW
  ) {
    throw new Error(`不支持的域名方式: ${parsed.domainMode}`);
  }
  if (!rawCountry.trim()) throw new Error('请选择注册国家');
  if (!parsed.country) throw new Error(`不支持的注册国家: ${rawCountry}`);
  if (!parsed.domain) throw new Error('请填写注册域名');
  if (!parsed.username) throw new Error('请填写管理员用户名');
  if (!parsed.password) throw new Error('请填写管理员密码');
  if (parsed.domainMode === WORK_ACCOUNT_DOMAIN_MODE_NEW) {
    if (!parsed.whoisStreetAddress) throw new Error('请填写 WHOIS 街道地址');
    if (!parsed.whoisPostalCode) throw new Error('请填写 WHOIS 邮编');
    if (!parsed.whoisDistrict) throw new Error('请填写 WHOIS 区/城市');
    if (!parsed.whoisProvince) throw new Error('请填写 WHOIS 省/州');
    if (!parsed.whoisPhoneNumber) throw new Error('请填写 WHOIS 手机号');
  }
  return parsed;
}

function workAccountDomainLabel(domain: string): string {
  const label = domain.trim().toLowerCase();
  return label.endsWith('.com') ? label.slice(0, -4) : label;
}

function workAccountDisplayName(label: string): string {
  if (!label) return '';
  return label[0].toUpperCase() + label.slice(1);
}

function workAccountPoll(timeoutMs: number, probe: () => boolean): void {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (probe()) return;
    if (Date.now() > deadline) {
      throw new Error('等待超时');
    }
    runtimeSleep(WORK_ACCOUNT_POLL_INTERVAL_MS);
  }
}

function workAccountWaitElementsWithID(
  node: ControlNode,
  selector: string,
  minCount: number,
  timeoutMs: number,
): BrowserElement[] {
  let matched: BrowserElement[] = [];
  const refreshed = { done: false };
  try {
    workAccountPoll(timeoutMs, () => {
      const state = browserGetState(node);
      if (String(state.lastNavigationError ?? '').trim()) {
        recoverGoogleNavigationError(
          node,
          String(state.lastNavigationError ?? ''),
          String(state.lastNavigationErrorUrl ?? ''),
          refreshed,
        );
        return false;
      }
      const els = browserQueryElements({ selector, visibleOnly: true, enabledOnly: true, max: 10 }, node);
      const filtered = els.filter((el) => String(el.id ?? '').trim() !== '');
      if (filtered.length >= minCount) {
        matched = filtered;
        return true;
      }
      return false;
    });
    return matched;
  } catch (err) {
    throw new Error(`等待元素 ${selector}（至少 ${minCount} 个）可见失败: ${errorMessage(err)}`);
  }
}

function workAccountWaitVisible(node: ControlNode, selector: string, timeoutMs: number): void {
  const refreshed = { done: false };
  try {
    workAccountPoll(timeoutMs, () => {
      const state = browserGetState(node);
      if (String(state.lastNavigationError ?? '').trim()) {
        recoverGoogleNavigationError(
          node,
          String(state.lastNavigationError ?? ''),
          String(state.lastNavigationErrorUrl ?? ''),
          refreshed,
        );
        return false;
      }
      const els = browserQueryElements({ selector, visibleOnly: true, enabledOnly: true, max: 5 }, node);
      return els.length > 0;
    });
  } catch (err) {
    throw new Error(`等待元素 ${selector} 可见失败: ${errorMessage(err)}`);
  }
}

function workAccountWaitState(
  node: ControlNode,
  timeoutMs: number,
  description: string,
  ready: (state: BrowserState) => boolean,
): BrowserState {
  let last: BrowserState = { url: '', title: '' };
  const refreshed = { done: false };
  try {
    workAccountPoll(timeoutMs, () => {
      const state = browserGetState(node);
      last = state;
      if (String(state.lastNavigationError ?? '').trim()) {
        recoverGoogleNavigationError(
          node,
          String(state.lastNavigationError ?? ''),
          String(state.lastNavigationErrorUrl ?? ''),
          refreshed,
        );
        return false;
      }
      return ready(state);
    });
    return last;
  } catch (err) {
    throw new Error(`${description}: ${errorMessage(err)}（当前地址: ${String(last.url ?? '')}）`);
  }
}

function workAccountClickTextNative(node: ControlNode, text: string): void {
  browserClick({ text, method: 'native' }, node);
}

function workAccountClickSelectorNative(node: ControlNode, selector: string): void {
  browserClick({ selector, method: 'native' }, node);
}

function workAccountClickSelectorDOM(node: ControlNode, selector: string): void {
  browserClick({ selector, method: 'dom' }, node);
}

function workAccountExecuteAction(
  node: ControlNode,
  action: string,
  params: Record<string, unknown>,
): void {
  try {
    browserExecuteAction(action, params, 15_000, node);
  } catch (err) {
    throw new Error(`${action} 失败: ${errorMessage(err)}`);
  }
}

function workAccountIsSelectDomainPage(state: BrowserState): boolean {
  const url = String(state.url ?? '');
  const text = String(state.text ?? '');
  return (
    url.includes('/business/signup/selectdomain') ||
    text.includes('Choose your business email') ||
    text.includes("Let's find a domain for your business") ||
    text.includes('Let’s find a domain for your business')
  );
}

function workAccountIsBuyPage(state: BrowserState): boolean {
  const url = String(state.url ?? '');
  const text = String(state.text ?? '');
  return (
    url.includes('/business/signup/buy') ||
    text.includes('Let’s find a domain name for your business') ||
    text.includes("Let's find a domain name for your business")
  );
}

function workAccountIsBringPage(state: BrowserState): boolean {
  const url = String(state.url ?? '');
  const text = String(state.text ?? '');
  return (
    (url.includes('/business/signup/bring') && !url.includes('/business/signup/bringconfirm')) ||
    text.includes("What's your business's domain name?")
  );
}

function workAccountIsBringConfirmPage(state: BrowserState): boolean {
  const url = String(state.url ?? '');
  const text = String(state.text ?? '');
  return (
    url.includes('/business/signup/bringconfirm') ||
    text.includes('Use this domain to set up the account?')
  );
}

function workAccountIsSignupTypeSelectPage(state: BrowserState): boolean {
  return (
    String(state.url ?? '').includes('/business/signup/signuptypeselect') ||
    String(state.text ?? '').includes('Choose a way to set up your account')
  );
}

function workAccountIsWhoisPage(state: BrowserState): boolean {
  return (
    String(state.url ?? '').includes('/business/signup/whois') ||
    String(state.text ?? '').includes('Enter your business information')
  );
}

function workAccountIsUsernamePage(state: BrowserState): boolean {
  return (
    String(state.url ?? '').includes('/business/signup/username') ||
    String(state.text ?? '').includes('Create a username')
  );
}

function workAccountShowsUseThisDomain(state: BrowserState): boolean {
  const text = String(state.text ?? '');
  return text.toLowerCase().includes('do you already own') || text.includes(WORK_ACCOUNT_USE_THIS_DOMAIN_TEXT);
}

function workAccountShowsSelectThisDomain(state: BrowserState): boolean {
  return String(state.text ?? '').includes(WORK_ACCOUNT_SELECT_THIS_DOMAIN_TEXT);
}

function workAccountShowsDomainSearchError(state: BrowserState): boolean {
  const lower = String(state.text ?? '').toLowerCase();
  return (
    lower.includes("couldn't complete the domain name search") ||
    lower.includes('could not complete the domain name search')
  );
}

function workAccountShowsCountryMismatchError(state: BrowserState): boolean {
  const lower = String(state.text ?? '').toLowerCase();
  return (
    lower.includes("your ip address suggests you're in a different country") ||
    lower.includes('your ip address suggests you’re in a different country')
  );
}

function workAccountWelcomeNextIsLoading(node: ControlNode, state: BrowserState): boolean {
  if (String(state.pendingUrl ?? '').trim() !== '') return true;
  try {
    const els = browserQueryElements(
      { selector: WORK_ACCOUNT_WELCOME_NEXT_BUTTON, visibleOnly: true, enabledOnly: false, max: 1 },
      node,
    );
    if (els.length > 0 && els[0].enabled === false) return true;
  } catch {
    // ignore
  }
  try {
    const busy = browserQueryElements(
      {
        selectors: [WORK_ACCOUNT_WELCOME_NEXT_BUSY, WORK_ACCOUNT_WELCOME_NEXT_PROGRESS_HOST],
        visibleOnly: true,
        enabledOnly: false,
        max: 1,
      },
      node,
    );
    if (busy.length > 0) return true;
  } catch {
    // ignore
  }
  return false;
}

function workAccountSelectWelcomeRegion(node: ControlNode, countryCode: string): void {
  const optionSel = `${WORK_ACCOUNT_WELCOME_REGION_LIST} li[role="option"][data-value=${JSON.stringify(countryCode)}]`;
  const selectedSel = `${WORK_ACCOUNT_WELCOME_REGION_LIST} li[role="option"][data-value=${JSON.stringify(countryCode)}][aria-selected="true"]`;
  const expandedSel = `${WORK_ACCOUNT_WELCOME_REGION_COMBOBOX}[aria-expanded="true"]`;

  try {
    workAccountWaitVisible(node, WORK_ACCOUNT_WELCOME_REGION_COMBOBOX, WORK_ACCOUNT_PAGE_WAIT_TIMEOUT_MS);
  } catch (err) {
    throw new Error(`未找到注册国家下拉框: ${errorMessage(err)}`);
  }
  let existsEls: BrowserElement[] = [];
  try {
    existsEls = browserQueryElements({ selector: optionSel, visibleOnly: false, enabledOnly: false, max: 1 }, node);
  } catch (err) {
    throw new Error(`查询注册国家选项 ${countryCode} 失败: ${errorMessage(err)}`);
  }
  if (existsEls.length === 0) {
    throw new Error(`Google Workspace 地区列表未找到国家 ${countryCode}`);
  }

  const selectOnce = (): void => {
    const expanded = browserQueryElements(
      { selector: expandedSel, visibleOnly: true, enabledOnly: false, max: 1 },
      node,
    );
    if (expanded.length === 0) {
      try {
        workAccountClickSelectorNative(node, WORK_ACCOUNT_WELCOME_REGION_COMBOBOX);
      } catch {
        try {
          workAccountClickSelectorDOM(node, WORK_ACCOUNT_WELCOME_REGION_COMBOBOX);
        } catch (clickErr) {
          throw new Error(`展开注册国家下拉框失败: ${errorMessage(clickErr)}`);
        }
      }
      try {
        workAccountWaitVisible(node, WORK_ACCOUNT_WELCOME_REGION_LIST, 5_000);
      } catch (waitErr) {
        throw new Error(`等待注册国家下拉列表展开失败: ${errorMessage(waitErr)}`);
      }
      runtimeSleep(200);
    }
    try {
      workAccountClickSelectorDOM(node, optionSel);
    } catch (err) {
      throw new Error(`选择注册国家 ${countryCode} 失败: ${errorMessage(err)}`);
    }
  };

  const verifySelected = (): void => {
    workAccountPoll(2500, () => {
      const selEls = browserQueryElements(
        { selector: selectedSel, visibleOnly: false, enabledOnly: false, max: 1 },
        node,
      );
      if (selEls.length === 0) return false;
      const expEls = browserQueryElements(
        { selector: expandedSel, visibleOnly: true, enabledOnly: false, max: 1 },
        node,
      );
      return expEls.length === 0;
    });
  };

  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      selectOnce();
      verifySelected();
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (lastErr) {
    throw new Error(`确认选择注册国家 ${countryCode} 失败: ${errorMessage(lastErr)}`);
  }
  appendLog('info', `已在 welcome 页选择注册国家: ${countryCode}。`);
}

function workAccountSubmitWelcomeAndWaitContact(node: ControlNode, countryCode: string): void {
  try {
    workAccountClickSelectorNative(node, WORK_ACCOUNT_WELCOME_NEXT_BUTTON);
  } catch {
    try {
      workAccountClickTextNative(node, 'Next');
    } catch (textErr) {
      throw new Error(`提交公司信息失败: ${errorMessage(textErr)}`);
    }
  }
  let sawLoading = false;
  let idleMismatchTicks = 0;
  const refreshed = { done: false };
  let last: BrowserState = { url: '', title: '' };
  try {
    workAccountPoll(WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS, () => {
      const state = browserGetState(node);
      last = state;
      if (String(state.lastNavigationError ?? '').trim()) {
        recoverGoogleNavigationError(
          node,
          String(state.lastNavigationError ?? ''),
          String(state.lastNavigationErrorUrl ?? ''),
          refreshed,
        );
        return false;
      }
      const curURL = String(state.url ?? '');
      if (curURL.includes('/business/signup/contact')) return true;
      if (workAccountWelcomeNextIsLoading(node, state)) {
        sawLoading = true;
        idleMismatchTicks = 0;
        return false;
      }
      if (curURL.includes('/business/signup/welcome') && workAccountShowsCountryMismatchError(state)) {
        idleMismatchTicks++;
        if ((sawLoading && idleMismatchTicks >= 2) || idleMismatchTicks >= 5) {
          throw new Error(
            `提交公司与国家信息失败：Google 拒绝所选注册国家 ${countryCode}（Your IP address suggests you're in a different country；地址: ${curURL}）`,
          );
        }
        return false;
      }
      idleMismatchTicks = 0;
      return false;
    });
  } catch (err) {
    if (errorMessage(err).includes('Your IP address suggests')) throw err;
    throw new Error(`等待联系信息页: ${errorMessage(err)}（当前地址: ${String(last.url ?? '')}）`);
  }
}

function workAccountFoldLocaleText(value: string): string {
  return value
    .replace(/İ|I|ı/g, 'i')
    .replace(/[Şş]/g, 's')
    .replace(/[Ğğ]/g, 'g')
    .replace(/[Üü]/g, 'u')
    .replace(/[Öö]/g, 'o')
    .replace(/[Çç]/g, 'c')
    .trim()
    .toLowerCase();
}

function workAccountWaitFirstVisibleSelector(
  node: ControlNode,
  selectors: string[],
  timeoutMs: number,
): string {
  let matched = '';
  try {
    workAccountPoll(timeoutMs, () => {
      for (const sel of selectors) {
        const els = browserQueryElements({ selector: sel, visibleOnly: true, enabledOnly: true, max: 1 }, node);
        if (els.length > 0) {
          matched = sel;
          return true;
        }
      }
      return false;
    });
    return matched;
  } catch (err) {
    throw new Error(`等待表单字段 ${JSON.stringify(selectors)} 可见失败: ${errorMessage(err)}`);
  }
}

function workAccountFillWhoisForm(node: ControlNode, parsed: WorkAccountSettings): void {
  appendLog(
    'info',
    `注册新域名模式：正在填写域名 WHOIS 企业信息（${parsed.whoisDistrict}，${parsed.whoisProvince}）。`,
  );
  const streetSel = workAccountWaitFirstVisibleSelector(
    node,
    ['input[aria-label="Street address"]', '#qjD4af-4-1'],
    WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS,
  );
  browserFill(streetSel, parsed.whoisStreetAddress, node);

  const postalSel = workAccountWaitFirstVisibleSelector(
    node,
    ['input[aria-label="Postal code"]', 'input[aria-label="ZIP code"]', '#qjD4af-7'],
    WORK_ACCOUNT_PAGE_WAIT_TIMEOUT_MS,
  );
  browserFill(postalSel, parsed.whoisPostalCode, node);

  const districtSel = workAccountWaitFirstVisibleSelector(
    node,
    ['input[aria-label="District"]', 'input[aria-label="City"]', '#qjD4af-2'],
    WORK_ACCOUNT_PAGE_WAIT_TIMEOUT_MS,
  );
  browserFill(districtSel, parsed.whoisDistrict, node);

  const provinceCombobox = browserQueryElements(
    { selector: WORK_ACCOUNT_WHOIS_PROVINCE_COMBOBOX, visibleOnly: true, enabledOnly: true, max: 1 },
    node,
  );
  if (provinceCombobox.length > 0) {
    workAccountClickSelectorDOM(node, WORK_ACCOUNT_WHOIS_PROVINCE_COMBOBOX);
    workAccountWaitVisible(node, WORK_ACCOUNT_WHOIS_PROVINCE_OPTION, WORK_ACCOUNT_PAGE_WAIT_TIMEOUT_MS);
    const directSel = `${WORK_ACCOUNT_WHOIS_PROVINCE_CONTAINER} li[data-value=${JSON.stringify(parsed.whoisProvince)}]`;
    try {
      workAccountClickSelectorDOM(node, directSel);
    } catch {
      const opts = browserQueryElements(
        { selector: WORK_ACCOUNT_WHOIS_PROVINCE_OPTION, visibleOnly: true, max: 100 },
        node,
      );
      const wantFolded = workAccountFoldLocaleText(parsed.whoisProvince);
      let matchedText = '';
      for (const opt of opts) {
        if (workAccountFoldLocaleText(String(opt.text ?? '')) === wantFolded) {
          matchedText = String(opt.text ?? '').trim();
          break;
        }
      }
      if (!matchedText) {
        throw new Error(`WHOIS 省/州选项未匹配到 ${JSON.stringify(parsed.whoisProvince)}`);
      }
      const matchedSel = `${WORK_ACCOUNT_WHOIS_PROVINCE_CONTAINER} li[data-value=${JSON.stringify(matchedText)}]`;
      try {
        workAccountClickSelectorDOM(node, matchedSel);
      } catch {
        workAccountClickTextNative(node, matchedText);
      }
    }
    runtimeSleep(400);
  }

  const phoneSel = workAccountWaitFirstVisibleSelector(
    node,
    ['#phone-input', 'input[aria-label="Phone number"]'],
    WORK_ACCOUNT_PAGE_WAIT_TIMEOUT_MS,
  );
  browserFill(phoneSel, parsed.whoisPhoneNumber, node);
  workAccountClickTextNative(node, 'Next');
  workAccountWaitState(
    node,
    WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS,
    '等待 WHOIS 提交后进入创建管理员页面',
    workAccountIsUsernamePage,
  );
}

function workAccountChooseExistingDomainOnBring(
  node: ControlNode,
  parsed: WorkAccountSettings,
  initialState: BrowserState,
): void {
  let state = initialState;
  if (workAccountIsBringPage(state)) {
    const inputs = workAccountWaitElementsWithID(
      node,
      'input[type="text"]',
      1,
      WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS,
    );
    browserFill(`#${inputs[0].id}`, parsed.domain, node);
    appendLog('info', `现有域名模式：已填写域名 ${parsed.domain}，提交验证。`);
    workAccountClickTextNative(node, 'Next');
    const next = workAccountWaitState(
      node,
      WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS,
      '等待现有域名确认页',
      (st) => {
        const lower = String(st.text ?? '').toLowerCase();
        return (
          workAccountIsBringConfirmPage(st) ||
          workAccountIsUsernamePage(st) ||
          lower.includes('already in use') ||
          lower.includes('already been used')
        );
      },
    );
    const lowerText = String(next.text ?? '').toLowerCase();
    if (
      !workAccountIsBringConfirmPage(next) &&
      !workAccountIsUsernamePage(next) &&
      (lowerText.includes('already in use') || lowerText.includes('already been used'))
    ) {
      throw new Error(`域名 ${parsed.domain} 已被其他 Google Workspace 账号占用（地址: ${String(next.url ?? '')}）`);
    }
    state = next;
  }
  if (workAccountIsBringConfirmPage(state)) {
    appendLog('info', `现有域名模式：确认使用域名 ${parsed.domain}。`);
    workAccountClickTextNative(node, 'Next');
  }
  workAccountWaitState(
    node,
    WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS,
    '等待创建管理员页面',
    workAccountIsUsernamePage,
  );
}

function workAccountChooseDomainOnSelectDomain(
  node: ControlNode,
  parsed: WorkAccountSettings,
): void {
  const inputs = workAccountWaitElementsWithID(
    node,
    'input[type="text"]',
    1,
    WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS,
  );
  let domainSel = `#${inputs[0].id}`;
  if (inputs.length >= 2) {
    browserFill(`#${inputs[0].id}`, parsed.username, node);
    domainSel = `#${inputs[1].id}`;
  }
  browserFill(domainSel, parsed.domain, node);
  try {
    workAccountClickSelectorNative(node, WORK_ACCOUNT_SEARCH_DOMAIN_BUTTON);
  } catch {
    try {
      workAccountClickSelectorDOM(node, WORK_ACCOUNT_SEARCH_DOMAIN_BUTTON);
    } catch {
      workAccountClickSelectorNative(node, domainSel);
      workAccountExecuteAction(node, 'press_key', { key: 'Enter' });
    }
  }
  const selectBtnSelector = `button[aria-label="Select ${parsed.domain}"]`;
  const availRowSelector = `tr[data-punycode-domain="${parsed.domain}"][data-availability="true"]`;
  let foundSelectThisDomain = false;
  let foundBuyableRow = false;
  let foundSearchErr = false;
  const state = workAccountWaitState(
    node,
    WORK_ACCOUNT_PAGE_WAIT_TIMEOUT_MS,
    '等待域名查询结果',
    (st) => {
      if (workAccountShowsDomainSearchError(st)) {
        foundSearchErr = true;
        return true;
      }
      if (workAccountShowsSelectThisDomain(st)) {
        foundSelectThisDomain = true;
        return true;
      }
      const els = browserQueryElements(
        { selectors: [selectBtnSelector, availRowSelector], visibleOnly: true, enabledOnly: true, max: 5 },
        node,
      );
      if (els.length > 0) {
        foundBuyableRow = true;
        return true;
      }
      return workAccountShowsUseThisDomain(st) || String(st.text ?? '').includes('Unavailable');
    },
  );
  if (foundSearchErr) {
    throw new Error(
      `Google 域名搜索服务返回错误（We couldn't complete the domain name search；地址: ${String(state.url ?? '')}）`,
    );
  }
  if (parsed.domainMode === WORK_ACCOUNT_DOMAIN_MODE_NEW) {
    if (!foundSelectThisDomain && !foundBuyableRow) {
      throw new Error(
        `注册新域名模式：域名 ${parsed.domain} 不可新购（域名可能已被注册，页面仅提示现有域名或 Unavailable；地址: ${String(state.url ?? '')}）`,
      );
    }
    appendLog('info', `注册新域名模式：域名 ${parsed.domain} 可购买，正在确认选择。`);
    if (foundSelectThisDomain) {
      workAccountClickTextNative(node, WORK_ACCOUNT_SELECT_THIS_DOMAIN_TEXT);
    } else {
      try {
        workAccountClickSelectorDOM(node, selectBtnSelector);
      } catch {
        workAccountClickSelectorDOM(node, `${availRowSelector} button`);
      }
    }
    const nextState = workAccountWaitState(
      node,
      WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS,
      '等待选中新域名后进入 WHOIS 或创建管理员页',
      (st) => workAccountIsWhoisPage(st) || workAccountIsUsernamePage(st),
    );
    if (workAccountIsWhoisPage(nextState)) {
      workAccountFillWhoisForm(node, parsed);
    }
    return;
  }
  if (!workAccountShowsUseThisDomain(state)) {
    throw new Error(
      `现有域名模式：域名 ${parsed.domain} 未出现 Use this domain 确认（地址: ${String(state.url ?? '')}）`,
    );
  }
  appendLog('info', `现有域名模式：已提交企业域名 ${parsed.domain}，准备点击 Use this domain。`);
  workAccountClickTextNative(node, WORK_ACCOUNT_USE_THIS_DOMAIN_TEXT);
  workAccountWaitState(
    node,
    WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS,
    '等待创建管理员页面',
    workAccountIsUsernamePage,
  );
}

function workAccountChooseNewDomainOnBuy(node: ControlNode, parsed: WorkAccountSettings): void {
  let searchInputs: BrowserElement[];
  try {
    searchInputs = workAccountWaitElementsWithID(
      node,
      WORK_ACCOUNT_SELECT_DOMAIN_SEARCH_INPUT,
      1,
      WORK_ACCOUNT_PAGE_WAIT_TIMEOUT_MS,
    );
  } catch {
    searchInputs = workAccountWaitElementsWithID(
      node,
      'input[type="text"]',
      1,
      WORK_ACCOUNT_PAGE_WAIT_TIMEOUT_MS,
    );
  }
  const searchSel = `#${searchInputs[0].id}`;
  browserFill(searchSel, parsed.domain, node);
  workAccountClickSelectorNative(node, searchSel);
  workAccountExecuteAction(node, 'press_key', { key: 'Enter' });

  const selectBtnSelector = `button[aria-label="Select ${parsed.domain}"]`;
  const availRowSelector = `tr[data-punycode-domain="${parsed.domain}"][data-availability="true"]`;
  const unavailRowSelector = `tr[data-punycode-domain="${parsed.domain}"][data-availability="false"]`;

  let foundAvailable = false;
  let foundUnavailable = false;
  let foundSearchErr = false;
  const lastState = workAccountWaitState(
    node,
    WORK_ACCOUNT_PAGE_WAIT_TIMEOUT_MS,
    '等待新域名搜索结果',
    (cur) => {
      if (workAccountIsSelectDomainPage(cur)) return true;
      if (workAccountShowsDomainSearchError(cur)) {
        foundSearchErr = true;
        return true;
      }
      const avail = browserQueryElements(
        { selectors: [selectBtnSelector, availRowSelector], visibleOnly: true, enabledOnly: true, max: 5 },
        node,
      );
      if (avail.length > 0) {
        foundAvailable = true;
        return true;
      }
      const unavail = browserQueryElements(
        { selector: unavailRowSelector, visibleOnly: true, max: 3 },
        node,
      );
      if (unavail.length > 0 || String(cur.text ?? '').includes('Unavailable')) {
        foundUnavailable = true;
        return true;
      }
      return false;
    },
  );
  if (workAccountIsSelectDomainPage(lastState)) {
    workAccountChooseDomainOnSelectDomain(node, parsed);
    return;
  }
  if (foundSearchErr) {
    throw new Error(
      `注册新域名模式：Google 域名搜索服务返回错误（We couldn't complete the domain name search；地址: ${String(lastState.url ?? '')}）`,
    );
  }
  if (foundUnavailable || !foundAvailable) {
    throw new Error(
      `注册新域名模式：域名 ${parsed.domain} 搜索返回 Unavailable（域名已被注册或不可新购；地址: ${String(lastState.url ?? '')}）`,
    );
  }
  appendLog('info', `注册新域名模式：域名 ${parsed.domain} 可购买，正在点击 Select ${parsed.domain}。`);
  try {
    workAccountClickSelectorDOM(node, selectBtnSelector);
  } catch {
    workAccountClickSelectorDOM(node, `${availRowSelector} button`);
  }
  const nextState = workAccountWaitState(
    node,
    WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS,
    '等待选中新域名后进入 WHOIS 或创建管理员页',
    (st) => workAccountIsWhoisPage(st) || workAccountIsUsernamePage(st),
  );
  if (workAccountIsWhoisPage(nextState)) {
    workAccountFillWhoisForm(node, parsed);
  }
}

export function executeWorkAccountInitialize(req: NodeRequest): NodeOutcome {
  try {
    workAccountSettingsFromTask(asTask(req));
  } catch (err) {
    return failedOutcome(err);
  }
  return executeInitialize(req);
}

export function executeWorkAccountSignupInfo(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  try {
    const node = requireBrowserNode();
    const parsed = workAccountSettingsFromTask(task);
    const label = workAccountDomainLabel(parsed.domain);
    const displayName = workAccountDisplayName(label);
    const accountEmail = String(getAccountBinding()?.account?.email ?? '').trim();
    if (!accountEmail) {
      return failedOutcome(new Error('账号邮箱为空，无法作为注册联系邮箱'));
    }
    appendLog('info', `打开 Google Workspace 首页，开始注册工作账号（域名 ${parsed.domain}，联系邮箱 ${accountEmail}）。`);
    openGoogleURLWithNetworkProtocolRetry(node, WORK_ACCOUNT_HOME_URL);
    workAccountWaitVisible(node, WORK_ACCOUNT_HERO_GET_STARTED_SELECTOR, WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS);
    workAccountClickSelectorNative(node, WORK_ACCOUNT_HERO_GET_STARTED_SELECTOR);

    let welcomeInputs: BrowserElement[] = [];
    const landingRefreshed = { done: false };
    workAccountPoll(WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS, () => {
      const state = browserGetState(node);
      if (String(state.lastNavigationError ?? '').trim()) {
        recoverGoogleNavigationError(
          node,
          String(state.lastNavigationError ?? ''),
          String(state.lastNavigationErrorUrl ?? ''),
          landingRefreshed,
        );
        return false;
      }
      const curURL = String(state.url ?? '');
      if (curURL.includes('/business/signup/accountselect')) {
        if (String(state.text ?? '').includes('No thanks')) {
          try {
            workAccountClickTextNative(node, 'No thanks');
          } catch {
            // optional
          }
        }
        try {
          workAccountClickSelectorDOM(node, WORK_ACCOUNT_CREATE_NEW_ACCOUNT_SELECTOR);
        } catch {
          try {
            workAccountClickSelectorDOM(node, WORK_ACCOUNT_CREATE_NEW_ACCOUNT_FALLBACK);
          } catch {
            // keep polling
          }
        }
        return false;
      }
      if (!curURL.includes('/business/signup/welcome')) return false;
      const els = browserQueryElements(
        { selector: 'input[type="text"]', visibleOnly: true, enabledOnly: true, max: 10 },
        node,
      );
      welcomeInputs = els.filter((el) => String(el.id ?? '').trim() !== '');
      return welcomeInputs.length > 0;
    });

    try {
      const st = browserGetState(node);
      if (String(st.text ?? '').includes('No thanks')) {
        workAccountClickTextNative(node, 'No thanks');
      }
    } catch {
      // optional
    }

    browserFill(`#${welcomeInputs[0].id}`, displayName, node);
    try {
      workAccountClickSelectorDOM(node, WORK_ACCOUNT_EMPLOYEE_JUST_YOU_SELECTOR);
    } catch {
      workAccountClickSelectorDOM(node, WORK_ACCOUNT_EMPLOYEE_JUST_YOU_FALLBACK);
    }
    workAccountSelectWelcomeRegion(node, parsed.country);
    workAccountSubmitWelcomeAndWaitContact(node, parsed.country);

    const contactTextInputs = workAccountWaitElementsWithID(
      node,
      'input[type="text"]',
      2,
      WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS,
    );
    const contactEmailInputs = workAccountWaitElementsWithID(
      node,
      'input[type="email"]',
      1,
      WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS,
    );
    browserFill(`#${contactTextInputs[0].id}`, displayName, node);
    browserFill(`#${contactTextInputs[1].id}`, WORK_ACCOUNT_DEFAULT_ADMIN_LAST_NAME, node);
    browserFill(`#${contactEmailInputs[0].id}`, accountEmail, node);
    workAccountClickTextNative(node, 'Next');

    const nextState = workAccountWaitState(
      node,
      WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS,
      '等待建号方式或域名选择页',
      (st) =>
        workAccountIsSignupTypeSelectPage(st) ||
        workAccountIsSelectDomainPage(st) ||
        workAccountIsBuyPage(st) ||
        workAccountIsBringPage(st),
    );
    if (workAccountIsSignupTypeSelectPage(nextState)) {
      const optionSel =
        parsed.domainMode === WORK_ACCOUNT_DOMAIN_MODE_NEW
          ? WORK_ACCOUNT_NEW_CUSTOM_DOMAIN_OPTION
          : WORK_ACCOUNT_EXISTING_DOMAIN_OPTION;
      workAccountWaitVisible(node, optionSel, WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS);
      workAccountClickSelectorDOM(node, optionSel);
      runtimeSleep(500);
      workAccountClickTextNative(node, 'Continue');
      workAccountWaitState(
        node,
        WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS,
        '等待域名输入或搜索页',
        (st) =>
          workAccountIsBringPage(st) ||
          workAccountIsBuyPage(st) ||
          workAccountIsSelectDomainPage(st),
      );
    }
    return { status: 'complete' };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeWorkAccountChooseDomain(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  try {
    const node = requireBrowserNode();
    const parsed = workAccountSettingsFromTask(task);
    const state = browserGetState(node);
    if (workAccountIsUsernamePage(state)) {
      return { status: 'complete' };
    }
    if (workAccountIsWhoisPage(state)) {
      workAccountFillWhoisForm(node, parsed);
    } else if (workAccountIsBringPage(state) || workAccountIsBringConfirmPage(state)) {
      workAccountChooseExistingDomainOnBring(node, parsed, state);
    } else if (workAccountIsSelectDomainPage(state)) {
      workAccountChooseDomainOnSelectDomain(node, parsed);
    } else if (workAccountIsBuyPage(state)) {
      workAccountChooseNewDomainOnBuy(node, parsed);
    } else {
      return failedOutcome(new Error(`域名选择阶段处于未知页面（地址: ${String(state.url ?? '')}）`));
    }
    return { status: 'complete' };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeWorkAccountCreateAdmin(req: NodeRequest): NodeOutcome {
  const task = asTask(req);
  try {
    const node = requireBrowserNode();
    const parsed = workAccountSettingsFromTask(task);
    const textInputs = workAccountWaitElementsWithID(
      node,
      'input[type="text"]',
      1,
      WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS,
    );
    const passwordInputs = workAccountWaitElementsWithID(
      node,
      'input[type="password"]',
      2,
      WORK_ACCOUNT_ELEMENT_WAIT_TIMEOUT_MS,
    );
    browserFill(`#${textInputs[0].id}`, parsed.username, node);
    browserFill(`#${passwordInputs[0].id}`, parsed.password, node);
    browserFill(`#${passwordInputs[1].id}`, parsed.password, node);
    workAccountClickTextNative(node, WORK_ACCOUNT_AGREE_AND_CONTINUE_TEXT);
    const state = workAccountWaitState(
      node,
      WORK_ACCOUNT_ADMIN_CREATE_WAIT_TIMEOUT_MS,
      '等待管理员账号创建完成',
      (st) => {
        const u = String(st.url ?? '');
        return (
          u.includes('accounts.google.com/v3/signin/identifier') ||
          u.includes('workspace.google.com/checkout')
        );
      },
    );
    appendLog(
      'info',
      `工作账号管理员 ${parsed.username}@${parsed.domain} 已创建，当前地址: ${String(state.url ?? '')}`,
    );
    return { status: 'complete' };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeWorkAccountComplete(req: NodeRequest): NodeOutcome {
  const outcome = executeComplete(req);
  if (outcome.resultCode === 'success') {
    outcome.resultMessage = 'Google 工作账号管理已完成';
  } else if (outcome.resultCode === 'failure') {
    outcome.resultMessage = 'Google 工作账号管理流程失败';
  }
  return outcome;
}
