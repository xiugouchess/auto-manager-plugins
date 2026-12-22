import { AmError } from '@am/sdk';
import {
  BrowserElement,
  browserClick,
  browserFill,
  browserGetState,
  browserSelectOption,
} from '@am/compat';
import {
  MODULE_SETTING_CARD_CVN,
  MODULE_SETTING_CARD_NUMBER,
  MODULE_SETTING_CARD_TYPE,
  MODULE_SETTING_EXPIRY_MONTH,
  MODULE_SETTING_EXPIRY_YEAR,
  RUNTIME_STATE_PAYMENT_SUBMITTED,
  RUNTIME_STATE_PAYMENT_VERIFIED,
} from './contract.ts';
import {
  ORACLE_PAYMENT_ORIGIN,
  checkFormOrigin,
  clickFormButton,
  queryForm,
  requireSignupPage,
  waitFormElement,
} from './forms.ts';
import {
  ORACLE_PAGE_TIMEOUT_MS,
  OracleControlNode,
  TaskLike,
  moduleString,
  stateGet,
  stateSet,
  waitForCondition,
} from './runtime.ts';

const PAYMENT_SUCCESS_CLOSE_SELECTOR = '.payment-confirmation.success #ps-success-close-button';
const CARD_ORIGIN = 'https://secureacceptance.cybersource.com';
const CARD_TYPE_CODES: Record<string, string> = {
  visa: '001',
  mastercard: '002',
  amex: '003',
};

const PAYMENT_FAILURE_REASONS: ReadonlyArray<{ text: string; reason: string }> = [
  { text: 'invalid account number', reason: '卡号无效' },
  { text: "billing address doesn't match", reason: '账单地址与发卡行信息不符' },
  { text: 'credit card has expired', reason: '信用卡已过期' },
  { text: 'unable to process your transaction', reason: '交易无法处理' },
  { text: 'credit card has been declined', reason: '发卡行拒绝验证' },
  { text: 'session has expired', reason: '支付会话已过期' },
  { text: 'transaction was declined', reason: '交易被拒绝' },
  { text: 'error loading data', reason: '支付数据加载失败' },
  { text: 'request contain invalid data', reason: '支付资料无效' },
  { text: 'address fields contains invalid data', reason: '地址资料无效' },
  { text: 'maximum number of attempts', reason: '已达到验证次数上限' },
  { text: 'unexpected error occurred while rendering page', reason: '支付页面加载异常' },
];

export function expiryOption(
  options: Array<Pick<BrowserElement, 'value'>>,
  configured: string,
  isYear: boolean,
): string {
  const cleanConfigured = String(configured ?? '').trim();
  if (!/^-?\d+$/.test(cleanConfigured)) {
    throw new AmError('INVALID_EXPIRY', '信用卡有效期不是数字');
  }
  const number = Number.parseInt(cleanConfigured, 10);
  const matches: string[] = [];

  for (const opt of options) {
    const value = String(opt.value ?? '');
    if (!/^-?\d+$/.test(value)) {
      continue;
    }
    const actual = Number.parseInt(value, 10);
    const matched = isYear
      ? value.length === 4 &&
        (value === cleanConfigured || (cleanConfigured.length === 2 && value.endsWith(cleanConfigured)))
      : actual === number;
    if (matched) {
      matches.push(value);
    }
  }

  if (matches.length !== 1) {
    throw new AmError('EXPIRY_MISMATCH', '信用卡有效期未与支付页面的可用选项唯一匹配');
  }
  return matches[0];
}

export function checkPaymentVerificationError(text: string): void {
  const lower = String(text ?? '').toLowerCase();
  for (const failure of PAYMENT_FAILURE_REASONS) {
    if (lower.includes(failure.text)) {
      throw new AmError('PAYMENT_VERIFICATION_FAILED', `Oracle 信用卡验证失败：${failure.reason}`);
    }
  }
}

export function executeFillPayment(task: TaskLike): void {
  const baseNode = requireSignupPage();
  if (stateGet(RUNTIME_STATE_PAYMENT_SUBMITTED) === 'true') {
    return;
  }
  const node: OracleControlNode = {
    ...baseNode,
    frameOrigin: CARD_ORIGIN,
  };
  waitFormElement(node, { selector: '#card_number', enabledOnly: true });

  const cardTypeCode = CARD_TYPE_CODES[moduleString(task, MODULE_SETTING_CARD_TYPE)];
  if (!cardTypeCode) {
    throw new AmError('UNSUPPORTED_CARD_TYPE', '不支持的 Oracle 信用卡类型');
  }
  clickFormButton(node, `#card_type_${cardTypeCode}`, '');

  for (const field of [
    { selector: '#card_number', key: MODULE_SETTING_CARD_NUMBER },
    { selector: '#card_cvn', key: MODULE_SETTING_CARD_CVN },
  ]) {
    browserFill(field.selector, moduleString(task, field.key), node);
  }

  for (const field of [
    { selector: '#card_expiry_month', key: MODULE_SETTING_EXPIRY_MONTH, isYear: false },
    { selector: '#card_expiry_year', key: MODULE_SETTING_EXPIRY_YEAR, isYear: true },
  ]) {
    const options = queryForm(node, { selector: `${field.selector} option`, max: 100 });
    const value = expiryOption(options.elements, moduleString(task, field.key), field.isYear);
    browserSelectOption({ selector: field.selector, value, method: 'native' }, node);
  }

  const finishSelector = 'input[type="submit"][name="commit"]';
  waitFormElement(node, { selector: finishSelector, enabledOnly: true });
  stateSet(RUNTIME_STATE_PAYMENT_SUBMITTED, 'true');
  browserClick({ selector: finishSelector, method: 'native' }, node);
}

export function executeClosePayment(): void {
  const node = requireSignupPage();
  const frame: OracleControlNode = {
    ...node,
    frameOrigin: ORACLE_PAYMENT_ORIGIN,
    frameSelector: '#opayifrm',
  };

  const verifiedOk = waitForCondition(300_000, () => {
    const page = browserGetState(frame);
    checkFormOrigin(frame, String(page.url ?? ''));
    checkPaymentVerificationError(String(page.text ?? ''));
    const confirmation = queryForm(frame, {
      selector: PAYMENT_SUCCESS_CLOSE_SELECTOR,
      visibleOnly: true,
      enabledOnly: true,
      max: 2,
    });
    return confirmation.elements.length === 1;
  });
  if (!verifiedOk) {
    throw new AmError('PAYMENT_CONFIRM_TIMEOUT', '未确认 Oracle 信用卡验证成功');
  }

  clickFormButton(frame, PAYMENT_SUCCESS_CLOSE_SELECTOR, 'Close');

  const closedOk = waitForCondition(ORACLE_PAGE_TIMEOUT_MS, () => {
    const page = queryForm(node, { selector: '#opayifrm', visibleOnly: true, max: 1 });
    return page.elements.length === 0;
  });
  if (!closedOk) {
    throw new AmError('PAYMENT_MODAL_STILL_OPEN', 'Oracle 支付验证浮窗未关闭');
  }

  waitFormElement(node, { selector: '#startMyTrialBtn' });
  stateSet(RUNTIME_STATE_PAYMENT_VERIFIED, 'true');
}
