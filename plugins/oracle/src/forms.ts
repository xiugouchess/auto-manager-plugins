import { AmError } from '@am/sdk';
import {
  BrowserElement,
  BrowserElementQuery,
  browserAppend,
  browserClick,
  browserFill,
  browserGetState,
} from '@am/compat';
import {
  MODULE_SETTING_ADDRESS1,
  MODULE_SETTING_BILLING_COUNTRY,
  MODULE_SETTING_CITY,
  MODULE_SETTING_DEPARTMENT_NAME,
  MODULE_SETTING_FIRST_NAME,
  MODULE_SETTING_HOME_REGION,
  MODULE_SETTING_JOB_TITLE,
  MODULE_SETTING_LAST_NAME,
  MODULE_SETTING_PASSWORD,
  MODULE_SETTING_PHONE_NUMBER,
  MODULE_SETTING_POSTAL_CODE,
  MODULE_SETTING_PROVINCE,
} from './contract.ts';
import { homeRegionName } from './options.ts';
import {
  ORACLE_PAGE_TIMEOUT_MS,
  ORACLE_SIGNUP_URL,
  OracleControlNode,
  TaskLike,
  checkEmailVerificationError,
  isSignupOrigin,
  moduleString,
  queryElementSnapshot,
  requireBrowserNode,
  waitForCondition,
} from './runtime.ts';

export const ORACLE_PAYMENT_ORIGIN = 'https://shop.oracle.com';
export const ORACLE_COUNTRY_OPTION_SELECTOR = '[id^="react-select-"][id*="-option-"]';

export function requireSignupPage(): OracleControlNode {
  const node = requireBrowserNode();
  const page = browserGetState(node);
  const lastErr = String((page as { lastNavigationError?: string }).lastNavigationError ?? '');
  if (!isSignupOrigin(String(page.url ?? '')) || lastErr !== '') {
    throw new AmError('INVALID_SIGNUP_PAGE', '当前页面不是可用的 Oracle 注册页面');
  }
  checkEmailVerificationError(String(page.text ?? ''));
  return node;
}

export function checkFormOrigin(node: OracleControlNode, rawUrl: string): void {
  const expected = node.frameOrigin && node.frameOrigin !== '' ? node.frameOrigin : ORACLE_SIGNUP_URL.replace(/\/+$/, '');
  let actual = '';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username !== '' || parsed.password !== '' || /^https?:\/\/[^/]*@/.test(rawUrl)) {
      throw new AmError('ORIGIN_MISMATCH', 'Oracle 表单来源不匹配');
    }
    actual = `${parsed.protocol}//${parsed.host}`;
  } catch {
    throw new AmError('ORIGIN_MISMATCH', 'Oracle 表单来源不匹配');
  }
  if (actual !== expected) {
    throw new AmError('ORIGIN_MISMATCH', 'Oracle 表单来源不匹配');
  }
}

export function queryForm(
  node: OracleControlNode,
  query: BrowserElementQuery,
): { url: string; elements: BrowserElement[] } {
  const page = queryElementSnapshot(query, node);
  checkFormOrigin(node, page.url);
  return page;
}

export function waitFormElement(node: OracleControlNode, query: BrowserElementQuery): void {
  const scopedQuery: BrowserElementQuery = {
    ...query,
    visibleOnly: true,
    max: 2,
  };
  const ok = waitForCondition(ORACLE_PAGE_TIMEOUT_MS, () => {
    const page = queryForm(node, scopedQuery);
    if (page.elements.length > 1) {
      throw new AmError('NON_UNIQUE_ELEMENT', `Oracle 表单元素不唯一: ${String(query.selector ?? '')}`);
    }
    return page.elements.length === 1;
  });
  if (!ok) {
    throw new AmError('FORM_ELEMENT_TIMEOUT', `等待 Oracle 表单元素失败: ${String(query.selector ?? '')}`);
  }
}

export function clickFormButton(node: OracleControlNode, selector: string, text: string): void {
  try {
    waitFormElement(node, { selector, text, enabledOnly: true });
  } catch (err) {
    throw new AmError('BUTTON_WAIT_FAILED', `等待 Oracle 按钮 ${selector} ${text} 失败: ${String(err)}`);
  }
  browserClick({ selector, text, method: 'native' }, node);
}

export function checkConsent(node: OracleControlNode, container: string): void {
  const selector = `${container} input[type="checkbox"]`;
  const initial = queryForm(node, { selector: `${selector}:checked`, max: 2 });
  if (initial.elements.length === 0) {
    clickFormButton(node, `${container} label:has(input[type="checkbox"]:enabled) .checkmark`, '');
  }
  const ok = waitForCondition(ORACLE_PAGE_TIMEOUT_MS, () => {
    const checked = queryForm(node, { selector: `${selector}:checked`, max: 2 });
    return checked.elements.length === 1;
  });
  if (!ok) {
    throw new AmError('CONSENT_TIMEOUT', `等待 Oracle 勾选框完成失败: ${container}`);
  }
}

export function executeFillAccount(task: TaskLike): void {
  const node = requireSignupPage();
  const fullName = `${moduleString(task, MODULE_SETTING_FIRST_NAME)} ${moduleString(task, MODULE_SETTING_LAST_NAME)}`;
  const password = moduleString(task, MODULE_SETTING_PASSWORD);
  for (const field of [
    { selector: '#alternateName', value: fullName },
    { selector: 'input[name="password"]', value: password },
    { selector: 'input[name="matchPassword"]', value: password },
  ]) {
    browserFill(field.selector, field.value, node);
  }
  clickFormButton(node, '#individual-customer-radio', '');
  waitFormElement(node, { selector: '#individual-customer-radio:checked' });

  if (moduleString(task, MODULE_SETTING_BILLING_COUNTRY) === 'Japan') {
    for (const key of [MODULE_SETTING_DEPARTMENT_NAME, MODULE_SETTING_JOB_TITLE]) {
      browserFill(`input[name="${key}"]`, moduleString(task, key), node);
    }
  }
}

export function executeSelectHomeRegion(task: TaskLike): void {
  const node = requireSignupPage();
  const regionName = homeRegionName(moduleString(task, MODULE_SETTING_HOME_REGION));
  if (!regionName) {
    throw new AmError('INVALID_HOME_REGION', 'Oracle 主区域未配置或不存在');
  }
  const labelSelector = 'label.redwoodSelect:has(#react-select-3-input)';
  clickFormButton(node, labelSelector, '');
  clickFormButton(node, ORACLE_COUNTRY_OPTION_SELECTOR, regionName);
  waitFormElement(node, { selector: labelSelector, text: regionName });
  checkConsent(node, '.homeRegionAck');
  clickFormButton(node, 'button', 'Continue');
  waitFormElement(node, { selector: '#address1', enabledOnly: true });
}

function fillProvince(node: OracleControlNode, value: string): void {
  const field = queryForm(node, { selector: '#province', visibleOnly: true, max: 2 });
  if (field.elements.length === 1) {
    browserFill('#province', value, node);
    return;
  }
  const labelSelector = 'label.redwoodSelect:has(#react-select-4-input)';
  clickFormButton(node, labelSelector, '');
  const options = queryForm(node, { selector: ORACLE_COUNTRY_OPTION_SELECTOR, visibleOnly: true, max: 300 });
  const target = value.toLowerCase();
  const matches = options.elements.filter(
    (opt) => String(opt.text ?? '').trim().toLowerCase() === target && String(opt.id ?? '') !== '',
  );
  if (matches.length !== 1) {
    throw new AmError(
      'PROVINCE_MATCH_ERROR',
      `Oracle 省份选项必须与设置唯一匹配，实际匹配 ${matches.length} 项`,
    );
  }
  clickFormButton(node, `#${String(matches[0].id)}`, '');
  waitFormElement(node, { selector: labelSelector, text: String(matches[0].text ?? '') });
}

export function executeFillAddress(task: TaskLike): void {
  const node = requireSignupPage();
  for (const field of [
    { selector: '#address1', key: MODULE_SETTING_ADDRESS1 },
    { selector: '#city', key: MODULE_SETTING_CITY },
    { selector: '#postalcode', key: MODULE_SETTING_POSTAL_CODE },
  ]) {
    browserFill(field.selector, moduleString(task, field.key), node);
  }
  browserAppend('#phoneNumber', moduleString(task, MODULE_SETTING_PHONE_NUMBER), node);
  fillProvince(node, moduleString(task, MODULE_SETTING_PROVINCE));
  clickFormButton(node, 'button', 'Continue');
  waitFormElement(node, {
    selector: 'button',
    text: 'Add payment verification method',
    enabledOnly: true,
  });
}

export function executeOpenPayment(): void {
  const node = requireSignupPage();
  clickFormButton(node, 'button', 'Add payment verification method');
  waitFormElement(node, { selector: '#opayifrm' });
  const frame: OracleControlNode = {
    ...node,
    frameOrigin: ORACLE_PAYMENT_ORIGIN,
    frameSelector: '#opayifrm',
  };
  clickFormButton(frame, '#ps-cc-button', 'Credit Card');
  waitFormElement(frame, { selector: 'iframe[data-testid="paymentGateway"]' });
}
