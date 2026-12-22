import {
  emulatorDumpUI,
  emulatorKeyEvent,
  emulatorShell,
  emulatorSwipe,
  emulatorTap,
  runtimeNow,
} from '@am/compat';
import { cardLast4, type GeminiCard } from '../config/gemini.ts';
import {
  emitLog,
  shellSingleQuote,
  sleepMs,
  type BillingOffer,
  type EmulatorNode,
  type LogFunc,
} from './frida.ts';

export class RiskBlockedError extends Error {
  readonly text: string;
  constructor(text: string) {
    super(`风控停止：${text}`);
    this.name = 'RiskBlockedError';
    this.text = text;
  }
}

export class CardUnusableError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`无法使用卡片（${reason}）`);
    this.name = 'CardUnusableError';
    this.reason = reason;
  }
}

export class PasswordError extends Error {
  constructor(msg = '密码错误') {
    super(msg || '密码错误');
    this.name = 'PasswordError';
  }
}

export function isRiskOrCardError(err: unknown): { matched: boolean; message: string } {
  if (err instanceof RiskBlockedError || err instanceof CardUnusableError) {
    return { matched: true, message: err.message };
  }
  return { matched: false, message: '' };
}

export const TDialogBackup = [
  'Turn on backup payment methods?',
  '备用付款方式',
  '備用付款方式',
  '开启备用付款方式',
  '開啟備用付款方式',
  'backup payment method',
  'Backup payment',
];
export const TDialogOK = [
  'No, thanks',
  'OK',
  'Done',
  'Got it',
  'Not now',
  '不用了',
  '确定',
  '確定',
  '知道了',
  '稍後再說',
  '以后再说',
];
export const TSubscribe = ['Subscribe', '订阅', '訂閱', '訂購'];
export const TAddCard = ['Add card', '添加卡', '新增卡', '加入卡片'];
export const TAddCardForm = ['Add credit or debit card', '添加信用卡或借记卡', '新增信用卡或金融卡', '新增信用卡'];
export const TNeedCard = [...TAddCard, ...TAddCardForm];
export const TSaveCard = [
  '保存并付款',
  '保存并订阅',
  '儲存並付款',
  '儲存並訂閱',
  'Save and pay',
  'Save & pay',
  'Save and subscribe',
  'Save & subscribe',
  'Save card',
  '保存卡',
  '儲存卡片',
  '儲存',
];
export const TStartingToday = [
  'Starting today',
  '今天開始',
  '今日開始',
  '今天开始',
  '今日开始',
  '开始日期：今天',
  '開始日期：今天',
  '立即扣款',
];
export const TPaymentOK = ['Payment successful', '付款成功', '付款成功！'];
export const TFCard = ['Card number', '卡号', '卡號'];
export const TFExp = ['Expiration date', '失效日期', '有效期限'];
export const TFCVV = ['CVV', '安全码', '安全碼'];
export const TFZip = ['Billing zip code', '邮政编码', '郵遞區號', '郵編'];
export const TFName = ['Cardholder name', '持卡人姓名'];

export const T2FA = [
  '2-step verification',
  '2-Step Verification',
  'verification code',
  'verify it',
  '两步验证',
  '兩步驗證',
  '验证码',
  '驗證碼',
];
export const TCodeBox = [
  'authenticator',
  'verification code',
  '身份验证器',
  '驗證器',
  '验证器',
  '验证码',
  '驗證碼',
];
export const T2FAErr = [
  '验证码错误',
  '驗證碼錯誤',
  '代码错误',
  '代碼錯誤',
  '代码不正确',
  '代碼不正確',
  'Wrong code',
  'wrong code',
  'Invalid code',
  '验证码无效',
  '驗證碼無效',
  '请重试',
  '請重試',
  'Try again',
];
export const TPWErr = [
  '密码错误',
  '密碼錯誤',
  '密码不正确',
  '密碼不正確',
  'Wrong password',
  'wrong password',
  'Incorrect password',
];
export const TWelcome = ['Welcome', '欢迎', '歡迎', '已登录', '開始使用'];
export const TPaymentMethod = ['payment method', '付款方式', '支付方式', '新增付款'];
export const TFormErr = [
  'invalid',
  'is required',
  '无效',
  '無效',
  '请输入有效',
  '請輸入有效',
  '必须提供',
  '必須提供',
  '此卡未被接受',
  '无法验证',
  '無法驗證',
];
export const TFormHintIgnore = ['所有字段均为必填', '所有欄位均為必填', 'all fields are required'];
export const TRisk = [
  '无法购买您要买的商品',
  '無法購買您要買的商品',
  '无法购买',
  '無法購買',
  '无法完成交易',
  '無法完成交易',
  'OR-HDT',
  'OR-',
  '请使用其他付款方式',
  '請使用其他付款方式',
  '请尝试其他付款方式',
  '請嘗試其他付款方式',
  '尝试其他付款方式',
  '您的购买无法完成',
  '您的購買無法完成',
  '购买无法完成',
  '購買無法完成',
  "Couldn't complete your transaction",
  "Couldn't complete the transaction",
  "We couldn't complete your transaction",
  'use a different payment method',
  'Try a different payment method',
];
export const TCardVerify = [
  '需要验证',
  '需要驗證',
  '需验证',
  '需驗證',
  'Verification required',
  'Needs verification',
  'Verify card',
  'Verify your card',
  '验证卡片',
  '驗證卡片',
  '验证您的卡',
  '驗證您的卡',
  '此卡不可用',
  '卡片不可用',
  '无法使用此卡',
  '無法使用此卡',
  'Card unavailable',
  'Payment method unavailable',
  'Unavailable',
];
export const TCardVerifyPage = [
  'Verify your card',
  'Verify card',
  '验证您的卡',
  '驗證您的卡',
  '验证卡片',
  '驗證卡片',
  '无法使用此卡',
  '無法使用此卡',
  '此卡不可用',
];
export const TUltraTxt = ['AI Ultra', 'Ultra'];
export const TNext = ['NEXT', 'Next', '下一步', '继续', 'Continue', 'Weiter', 'Suivant'];
export const TAgree = ['I agree', 'AGREE', 'Accept', '我同意', '同意', '接受'];
export const TSkip = [
  'Cancel',
  'Skip',
  'Not now',
  'No thanks',
  'No, thanks',
  'Not Now',
  '取消',
  '跳过',
  '以后再说',
  '不用了',
  '稍后',
];
export const TReauthHints = [
  '忘记了密码',
  'Forgot password',
  '在此设备上记住',
  '在此設備上記住',
  'Remember me on this device',
];
export const TNotTrialWords = [
  '不符合免费试用条件',
  '不符合免費試用條件',
  '不符合试用条件',
  '不符合試用條件',
  'not eligible for the free trial',
  'not eligible for a free trial',
  'not eligible for this trial',
];
export const TFreeWords = [
  '免费试用',
  '免費試用',
  '免费',
  '免費',
  '無料',
  'free trial',
  '试用',
  '試用',
];

export const FX_PER_USD: Record<string, number> = {
  USD: 1.0,
  JPY: 150.0,
  TWD: 32.0,
  HKD: 7.8,
  EUR: 0.92,
  GBP: 0.79,
  CAD: 1.38,
  AUD: 1.53,
  SGD: 1.34,
  KRW: 1380.0,
  INR: 84.0,
  TRY: 34.0,
  BRL: 5.8,
  PHP: 58.0,
  IDR: 16000.0,
  VND: 25400.0,
  THB: 35.0,
  MYR: 4.4,
  MXN: 20.0,
  CNY: 7.25,
};

const MONTH_PRICE_RE =
  /([A-Za-z]{0,3}\s*[$¥￥€£₩₹₺₱₫฿]|R\$|RM|Rp)?\s*([\d,]+(?:\.\d+)?)\s*\/\s*(?:month|mo|月|か月|ヶ月)/i;
const ZERO_CURRENCY_CORE_RE =
  /(?:(?:US|NT|HK|CA|AU|MX|JP|CN|A|S)?\s*[$¥￥€£₩₹₺₱₫฿]|R\$|RM|Rp)\s*0(?:[.,]00)?/gi;
const ZERO_UNIT_CORE_RE = /0(?:[.,]00)?\s*(?:元|円)/g;
const CARD_BRAND_ROW_RE =
  /(?:Visa|Mastercard|Amex|American Express|Discover|JCB)[-\s]?(\d{4})|(?:信用卡|借记卡|金融卡).{0,8}(\d{4})/g;
const PAYMENT_LABEL_ENG_RE = /^(Visa|Mastercard|Amex|Discover|JCB|[A-Za-z ]+)[-\s]?\d{4}$/;
const PAYMENT_LABEL_CJK_RE = /(信用卡|借记卡|金融卡).{0,6}\d{4}/;
const CARD_LIST_ENG_RE = /^(Visa|Mastercard|Amex|American Express|Discover|JCB)[-\s]?(\d{4})$/;
const CARD_LIST_CJK_RE = /(信用卡|借记卡|金融卡).{0,8}\d{4}/;

export interface UIRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface EmulatorUINode {
  text: string;
  contentDesc: string;
  hint: string;
  resourceId: string;
  className: string;
  packageName: string;
  clickable: boolean;
  enabled: boolean;
  password: boolean;
  centerX: number;
  centerY: number;
  clickX: number;
  clickY: number;
  bounds: UIRect;
  clickableBounds?: UIRect;
  parentIndex: number;
  depth: number;
}

export interface UIPoint {
  x: number;
  y: number;
}

export interface InputField {
  label: string;
  hint: string;
  text: string;
  center: UIPoint;
}

function toRect(raw: unknown): UIRect {
  if (!raw || typeof raw !== 'object') return { left: 0, top: 0, right: 0, bottom: 0 };
  const r = raw as Record<string, unknown>;
  return {
    left: Number(r.left ?? 0) || 0,
    top: Number(r.top ?? 0) || 0,
    right: Number(r.right ?? 0) || 0,
    bottom: Number(r.bottom ?? 0) || 0,
  };
}

function toUINode(raw: Record<string, unknown>): EmulatorUINode {
  const cbRaw = raw.clickableBounds;
  return {
    text: String(raw.text ?? ''),
    contentDesc: String(raw.contentDesc ?? ''),
    hint: String(raw.hint ?? ''),
    resourceId: String(raw.resourceId ?? ''),
    className: String(raw.className ?? ''),
    packageName: String(raw.packageName ?? ''),
    clickable: Boolean(raw.clickable),
    enabled: Boolean(raw.enabled),
    password: Boolean(raw.password),
    centerX: Number(raw.centerX ?? 0) || 0,
    centerY: Number(raw.centerY ?? 0) || 0,
    clickX: Number(raw.clickX ?? 0) || 0,
    clickY: Number(raw.clickY ?? 0) || 0,
    bounds: toRect(raw.bounds),
    clickableBounds: cbRaw && typeof cbRaw === 'object' ? toRect(cbRaw) : undefined,
    parentIndex: Number(raw.parentIndex ?? 0) || 0,
    depth: Number(raw.depth ?? 0) || 0,
  };
}

function nodeOwnCenter(n: EmulatorUINode): UIPoint | null {
  if (n.centerX > 0 || n.centerY > 0) {
    return { x: n.centerX, y: n.centerY };
  }
  if (n.bounds.right > n.bounds.left && n.bounds.bottom > n.bounds.top) {
    return {
      x: Math.trunc((n.bounds.left + n.bounds.right) / 2),
      y: Math.trunc((n.bounds.top + n.bounds.bottom) / 2),
    };
  }
  return null;
}

function resolveNodeClickableCenter(
  nodes: EmulatorUINode[],
  idx: number,
): { pt: UIPoint | null; clickable: boolean } {
  const n = nodes[idx];
  if (n.clickableBounds) {
    if (n.clickX > 0 || n.clickY > 0) {
      return { pt: { x: n.clickX, y: n.clickY }, clickable: true };
    }
    const b = n.clickableBounds;
    if (b.right > b.left && b.bottom > b.top) {
      return {
        pt: { x: Math.trunc((b.left + b.right) / 2), y: Math.trunc((b.top + b.bottom) / 2) },
        clickable: true,
      };
    }
  }
  let visited = 0;
  let cur = idx;
  while (cur >= 0 && cur < nodes.length && visited <= nodes.length) {
    visited++;
    if (nodes[cur].clickable) {
      const pt = nodeOwnCenter(nodes[cur]);
      if (pt) return { pt, clickable: true };
    }
    const parent = nodes[cur].parentIndex;
    if (parent === cur || parent < 0 || parent >= nodes.length) break;
    if (parent === 0 && cur === 0) break;
    if (nodes[cur].depth > 0 && nodes[parent].depth >= nodes[cur].depth) break;
    cur = parent;
  }
  return { pt: nodeOwnCenter(n), clickable: false };
}

function isInputClass(cls: string): boolean {
  return cls.includes('EditText') || cls.includes('AutoCompleteTextView');
}

export class UITree {
  readonly nodes: EmulatorUINode[];

  constructor(nodes: EmulatorUINode[] = []) {
    this.nodes = nodes;
  }

  empty(): boolean {
    return this.nodes.length === 0;
  }

  texts(): string[] {
    if (this.nodes.length === 0) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const n of this.nodes) {
      const txt = n.text.trim();
      if (!txt || seen.has(txt)) continue;
      seen.add(txt);
      out.push(txt);
    }
    return out;
  }

  sortedTexts(): string[] {
    return [...this.texts()].sort();
  }

  packages(): string[] {
    if (this.nodes.length === 0) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const n of this.nodes) {
      const pkg = n.packageName.trim();
      if (!pkg || seen.has(pkg)) continue;
      seen.add(pkg);
      out.push(pkg);
    }
    out.sort();
    return out;
  }

  findKeysCenter(keys: string[]): UIPoint | null {
    if (this.nodes.length === 0 || keys.length === 0) return null;
    const exactClick: UIPoint[] = [];
    const containClick: UIPoint[] = [];
    const exactOnly: UIPoint[] = [];
    const containOnly: UIPoint[] = [];

    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      const label = n.text.trim() || n.contentDesc.trim();
      if (!label) continue;
      let exact = false;
      let contains = false;
      for (const k of keys) {
        if (!k) continue;
        if (label === k) {
          exact = true;
          contains = true;
          break;
        }
        if (label.includes(k)) contains = true;
      }
      if (!exact && !contains) continue;
      const { pt, clickable } = resolveNodeClickableCenter(this.nodes, i);
      if (!pt) continue;
      if (exact && clickable) exactClick.push(pt);
      else if (clickable) containClick.push(pt);
      else if (exact) exactOnly.push(pt);
      else containOnly.push(pt);
    }
    for (const pool of [exactClick, containClick, exactOnly, containOnly]) {
      if (pool.length > 0) return pool[0];
    }
    return null;
  }

  findExactClickableCenter(labels: string[]): UIPoint | null {
    if (this.nodes.length === 0 || labels.length === 0) return null;
    const wanted = new Set(
      labels.map((l) => l.trim().toLowerCase()).filter((l) => l !== ''),
    );
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      const label = n.text.trim() || n.contentDesc.trim();
      if (!label || !wanted.has(label.toLowerCase())) continue;
      const { pt, clickable } = resolveNodeClickableCenter(this.nodes, i);
      if (pt && clickable) return pt;
    }
    return null;
  }

  findTextCenter(text: string, exact: boolean): UIPoint | null {
    for (const n of this.nodes) {
      const label = n.text.trim();
      if ((exact && label === text) || (!exact && label.includes(text))) {
        const pt = nodeOwnCenter(n);
        if (pt) return pt;
      }
    }
    return null;
  }

  findSubscribeButton(): { pt: UIPoint; enabled: boolean } | null {
    for (const n of this.nodes) {
      const txt = n.text.trim();
      if (!n.className.includes('Button')) continue;
      if (TSubscribe.includes(txt)) {
        const pt = nodeOwnCenter(n);
        if (pt) return { pt, enabled: n.enabled };
      }
    }
    return null;
  }

  firstEdit(password?: boolean): { node: EmulatorUINode; center: UIPoint } | null {
    for (const n of this.nodes) {
      if (!isInputClass(n.className)) continue;
      if (password !== undefined && n.password !== password) continue;
      const pt = nodeOwnCenter(n);
      if (pt) return { node: n, center: pt };
    }
    return null;
  }

  inputFields(): InputField[] {
    const out: InputField[] = [];
    for (const n of this.nodes) {
      if (!isInputClass(n.className)) continue;
      const pt = nodeOwnCenter(n);
      if (!pt) continue;
      const hint = n.hint.trim();
      const text = n.text.trim();
      const desc = n.contentDesc.trim();
      const parts = [hint, text, desc].filter((p) => p !== '');
      out.push({
        label: parts.join(' '),
        hint,
        text,
        center: pt,
      });
    }
    return out;
  }
}

export function DumpUITree(node: EmulatorNode): UITree {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = emulatorDumpUI(node);
      const rawNodes = Array.isArray(res?.nodes) ? (res.nodes as Array<Record<string, unknown>>) : [];
      if (rawNodes.length > 0) {
        return new UITree(rawNodes.map(toUINode));
      }
    } catch {
      // retry transient dump errors
    }
    if (attempt < 2) sleepMs(150);
  }
  return new UITree([]);
}

export function HasAnyText(texts: string[], keys: string[]): boolean {
  for (const t of texts) {
    for (const k of keys) {
      if (k && t.includes(k)) return true;
    }
  }
  return false;
}

export function HasExactText(texts: string[], target: string): boolean {
  return texts.includes(target);
}

export function FindFirstTextHit(texts: string[], keys: string[]): string {
  for (const t of texts) {
    for (const k of keys) {
      if (k && t.includes(k)) return t;
    }
  }
  return '';
}

export function TapPoint(node: EmulatorNode, pt: UIPoint): void {
  emulatorTap(node, pt.x, pt.y);
}

export function TapKeys(
  node: EmulatorNode,
  keys: string[],
  tree?: UITree,
  _log?: LogFunc,
): boolean {
  const t = tree ?? DumpUITree(node);
  const pt = t.findKeysCenter(keys);
  if (!pt) return false;
  try {
    TapPoint(node, pt);
    return true;
  } catch {
    return false;
  }
}

export function TapText(
  node: EmulatorNode,
  text: string,
  exact: boolean,
  tree?: UITree,
): boolean {
  const t = tree ?? DumpUITree(node);
  const pt = t.findTextCenter(text, exact);
  if (!pt) return false;
  try {
    TapPoint(node, pt);
    return true;
  } catch {
    return false;
  }
}

export function PressBack(node: EmulatorNode): void {
  try {
    emulatorKeyEvent(node, 4);
  } catch {
    // ignore
  }
}

export function InputTextCmds(s: string): string[] {
  if (!s) return [];
  const parts: string[] = [];
  let buf = '';
  const flush = () => {
    if (buf.length > 0) {
      const seg = buf.replace(/ /g, '%s');
      parts.push(`input text ${shellSingleQuote(seg)}`);
      buf = '';
    }
  };
  for (let i = 0; i < s.length; ) {
    if (i + 1 < s.length && s[i] === '%' && s[i + 1] === 's') {
      buf += '%';
      flush();
      buf += 's';
      i += 2;
    } else {
      buf += s[i];
      i++;
    }
  }
  flush();
  return parts;
}

export function TapAndType(
  node: EmulatorNode,
  center: UIPoint,
  value: string,
  clearCount: number,
  submitCenter: UIPoint | null,
): void {
  const cmds: string[] = [`input tap ${center.x} ${center.y}`, 'sleep 0.1'];
  if (clearCount > 0) {
    const dels = Array.from({ length: clearCount }, () => '67').join(' ');
    cmds.push(`input keyevent 123; input keyevent ${dels}`);
  }
  cmds.push(...InputTextCmds(value));
  if (submitCenter) {
    cmds.push(`input tap ${submitCenter.x} ${submitCenter.y}`);
  }
  emulatorShell(node, cmds.join('; '));
}

export function WaitUntil(timeoutMs: number, intervalMs: number, fn: () => boolean): boolean {
  const iv = intervalMs > 0 ? intervalMs : 250;
  const deadline = runtimeNow().unixMs + timeoutMs;
  while (true) {
    const t0 = runtimeNow().unixMs;
    if (fn()) return true;
    const now = runtimeNow().unixMs;
    const rem = deadline - now;
    if (rem <= 0) return false;
    const gap = iv - (now - t0);
    if (gap > 0) {
      sleepMs(Math.min(gap, rem));
    }
  }
}

export function waitSlice(durMs: number, doneCheck?: () => boolean): boolean {
  if (durMs <= 0) return Boolean(doneCheck?.());
  const deadline = runtimeNow().unixMs + durMs;
  while (true) {
    if (doneCheck?.()) return true;
    const rem = deadline - runtimeNow().unixMs;
    if (rem <= 0) return false;
    sleepMs(Math.min(50, rem));
  }
}

const CURRENCY_MATCH_ORDER: Array<[string, string]> = [
  ['US$', 'USD'],
  ['USD', 'USD'],
  ['JP¥', 'JPY'],
  ['JP￥', 'JPY'],
  ['JPY', 'JPY'],
  ['CN¥', 'CNY'],
  ['CN￥', 'CNY'],
  ['CNY', 'CNY'],
  ['NT$', 'TWD'],
  ['TWD', 'TWD'],
  ['HK$', 'HKD'],
  ['HKD', 'HKD'],
  ['CA$', 'CAD'],
  ['CAD', 'CAD'],
  ['AU$', 'AUD'],
  ['AUD', 'AUD'],
  ['MX$', 'MXN'],
  ['MXN', 'MXN'],
  ['SGD', 'SGD'],
  ['BRL', 'BRL'],
  ['MYR', 'MYR'],
  ['IDR', 'IDR'],
  ['EUR', 'EUR'],
  ['GBP', 'GBP'],
  ['KRW', 'KRW'],
  ['INR', 'INR'],
  ['TRY', 'TRY'],
  ['PHP', 'PHP'],
  ['VND', 'VND'],
  ['THB', 'THB'],
  ['A$', 'AUD'],
  ['S$', 'SGD'],
  ['R$', 'BRL'],
  ['RM', 'MYR'],
  ['RP', 'IDR'],
  ['€', 'EUR'],
  ['£', 'GBP'],
  ['₩', 'KRW'],
  ['₹', 'INR'],
  ['₺', 'TRY'],
  ['₱', 'PHP'],
  ['₫', 'VND'],
  ['฿', 'THB'],
  ['¥', 'JPY'],
  ['￥', 'JPY'],
  ['$', 'USD'],
];

export function DetectCurrency(prefix: string, fullText: string): string {
  const src = prefix || fullText;
  const s = src.toUpperCase().replace(/ /g, '');
  for (const [pat, cur] of CURRENCY_MATCH_ORDER) {
    if (s.includes(pat)) return cur;
  }
  return 'USD';
}

export function MonthPrice(
  texts: string[],
): { raw: number; currency: string; approxUSD: number; found: boolean } {
  for (const t of texts) {
    const m = MONTH_PRICE_RE.exec(t);
    if (!m || m.length < 3) continue;
    const rawStr = (m[2] ?? '').replace(/,/g, '');
    const raw = Number.parseFloat(rawStr);
    if (!Number.isFinite(raw)) continue;
    const cur = DetectCurrency(m[1] ?? '', t);
    const rate = FX_PER_USD[cur] > 0 ? FX_PER_USD[cur] : 1.0;
    return { raw, currency: cur, approxUSD: raw / rate, found: true };
  }
  return { raw: 0, currency: '', approxUSD: 0, found: false };
}

export function PriceWithinLimit(
  raw: number,
  usd: number,
  ok: boolean,
  expect: number,
  maxUSD: number,
): boolean {
  if (!ok) return false;
  if (Math.abs(raw - expect) <= 0.011) return true;
  let capUSD = maxUSD;
  if (expect <= 10.0 && expect > capUSD) {
    capUSD = expect;
  }
  return usd <= capUSD + 0.011;
}

export function TrialIsFree(offers: BillingOffer[], sku: string): { ok: boolean; reason: string } {
  const matched = offers.filter((o) => o.productId === sku);
  if (matched.length === 0) {
    return { ok: false, reason: `没查到 ${sku}` };
  }
  for (const o of matched) {
    if (o.free) {
      const period = o.phases.length > 0 ? o.phases[0].period : '';
      const offerID = o.offerId || '-';
      return { ok: true, reason: `${sku} 首期 ${period} 免费（offerId=${offerID}）` };
    }
  }
  const prices = matched.filter((o) => o.phases.length > 0).map((o) => o.phases[0].price);
  return { ok: false, reason: `${sku} 首期不是 0 元（${prices.join(', ')}）` };
}

function isNumericBoundaryChar(ch: string): boolean {
  return (ch >= '0' && ch <= '9') || ch === '.' || ch === ',';
}

function hasBoundedRegexMatch(s: string, re: RegExp): boolean {
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (start > 0 && isNumericBoundaryChar(s[start - 1])) continue;
    if (end < s.length && isNumericBoundaryChar(s[end])) continue;
    return true;
  }
  return false;
}

export function PanelIsFree(texts: string[]): { ok: boolean; tag: string } {
  for (const t of texts) {
    const low = t.toLowerCase();
    for (const w of TNotTrialWords) {
      if (low.includes(w.toLowerCase())) {
        return { ok: false, tag: `不符合免费试用条件：${t}` };
      }
    }
  }
  for (const t of texts) {
    const low = t.toLowerCase();
    for (const w of TFreeWords) {
      if (low.includes(w.toLowerCase())) {
        return { ok: true, tag: t };
      }
    }
  }
  for (const t of texts) {
    const s = t.trim();
    if (
      s === '0' ||
      s === '0.00' ||
      s === '0,00' ||
      hasBoundedRegexMatch(s, ZERO_CURRENCY_CORE_RE) ||
      hasBoundedRegexMatch(s, ZERO_UNIT_CORE_RE)
    ) {
      return { ok: true, tag: t };
    }
  }
  return { ok: false, tag: '' };
}

export function RiskHit(texts: string[]): string {
  return FindFirstTextHit(texts, TRisk);
}

export function AssertNoRisk(node: EmulatorNode, log: LogFunc | undefined, stage: string): void {
  const ts = DumpUITree(node).texts();
  const hit = RiskHit(ts);
  if (hit) {
    emitLog(log, 'error', `风控（${stage}）：${hit}`);
    throw new RiskBlockedError(hit);
  }
}

export function CardWantedTail(card: GeminiCard | undefined | null): string {
  return card ? cardLast4(card) : '';
}

function matchesCardText(text: string, wantTail: string): string {
  CARD_BRAND_ROW_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CARD_BRAND_ROW_RE.exec(text)) !== null) {
    const tail = m[1] || m[2] || '';
    if (!wantTail || tail === wantTail) {
      return m[0].trim();
    }
  }
  return '';
}

export function CardUnusableReason(tree: UITree, wantTail: string): string {
  if (tree.nodes.length === 0) return '';
  for (const n of tree.nodes) {
    const desc = n.contentDesc.trim();
    if (!desc) continue;
    const cardLbl = matchesCardText(desc, wantTail);
    if (cardLbl) {
      for (const k of TCardVerify) {
        if (desc.includes(k)) return `${cardLbl} ${k}`;
      }
    }
  }

  const children: number[][] = Array.from({ length: tree.nodes.length }, () => []);
  for (let i = 0; i < tree.nodes.length; i++) {
    const n = tree.nodes[i];
    const p = n.parentIndex;
    if (p >= 0 && p < tree.nodes.length && p !== i) {
      if (n.depth === 0 || tree.nodes[p].depth < n.depth) {
        children[p].push(i);
      }
    }
  }

  const collectSubtree = (rootIdx: number, limit: number): number[] => {
    const stack = [rootIdx];
    const out: number[] = [];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      out.push(cur);
      if (out.length > limit) return out;
      for (const ch of children[cur]) {
        stack.push(ch);
      }
    }
    return out;
  };

  for (let i = 0; i < tree.nodes.length; i++) {
    const sub = collectSubtree(i, 10);
    if (sub.length < 2 || sub.length > 10) continue;
    const subTexts: string[] = [];
    for (const idx of sub) {
      const txt = tree.nodes[idx].text.trim();
      if (txt) subTexts.push(txt);
    }
    if (subTexts.length < 2) continue;
    const allCards = new Set<string>();
    let cardLbl = '';
    for (const st of subTexts) {
      CARD_BRAND_ROW_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = CARD_BRAND_ROW_RE.exec(st)) !== null) {
        allCards.add(m[0].trim());
      }
      if (!cardLbl) cardLbl = matchesCardText(st, wantTail);
    }
    if (allCards.size !== 1 || !cardLbl) continue;
    for (const st of subTexts) {
      for (const k of TCardVerify) {
        if (st.includes(k)) return `${cardLbl} ${k}`;
      }
    }
  }

  const ts = tree.texts();
  if (!HasAnyText(ts, ['忘记了密码', 'Forgot password', '在此设备上记住'])) {
    for (const t of ts) {
      for (const k of TCardVerifyPage) {
        if (t.includes(k)) return k;
      }
    }
  }
  return '';
}

export function CurrentPaymentLabel(texts: string[]): string {
  for (const raw of texts) {
    const t = raw.trim();
    if (PAYMENT_LABEL_ENG_RE.test(t) || PAYMENT_LABEL_CJK_RE.test(t)) {
      return t;
    }
  }
  return '';
}

export function CardsInList(texts: string[]): string[] {
  const out: string[] = [];
  for (const raw of texts) {
    const t = raw.trim();
    if (CARD_LIST_ENG_RE.test(t) || CARD_LIST_CJK_RE.test(t)) {
      out.push(t);
    }
  }
  return out;
}

export function IsBackupDialog(texts: string[]): boolean {
  return HasAnyText(texts, TDialogBackup);
}

export function IsReauthPage(tree: UITree, texts: string[]): boolean {
  if (tree.firstEdit(true)) return true;
  return HasAnyText(texts, TReauthHints);
}

function findDoneTag(texts: string[]): string {
  if (IsBackupDialog(texts)) return '备用付款方式';
  const hit = FindFirstTextHit(texts, TPaymentOK);
  if (hit) return hit;
  for (const d of TDialogOK) {
    if (HasExactText(texts, d)) return d;
  }
  return '';
}

export function HandleReauth(
  node: EmulatorNode,
  password: string,
  log: LogFunc | undefined,
  tree?: UITree,
): boolean {
  if (!password.trim()) return false;
  const t = tree ?? DumpUITree(node);
  if (t.empty()) return false;
  const ts = t.texts();
  let edit = t.firstEdit(true);
  if (!edit) {
    if (!HasAnyText(ts, ['忘记了密码', 'Forgot password', '验证', 'Verify'])) {
      return false;
    }
    edit = t.firstEdit(undefined);
  }
  if (!edit) return false;
  const verifyKeys = ['验证', 'Verify', '下一步', 'Next', '继续', 'Continue'];
  const submitPtr = t.findKeysCenter(verifyKeys);
  try {
    TapAndType(node, edit.center, password, 0, submitPtr);
  } catch {
    // best effort
  }
  emitLog(log, 'info', '订阅前密码验证：已填密码。');
  if (!submitPtr) {
    TapKeys(node, verifyKeys, undefined, log);
  }
  return true;
}

export function ScrollToPaymentRow(
  node: EmulatorNode,
  log: LogFunc | undefined,
  maxSwipes = 8,
  allowTap = true,
): string {
  const swipes = maxSwipes > 0 ? maxSwipes : 8;
  const tree = DumpUITree(node);
  const ts = tree.texts();
  const initialLbl = CurrentPaymentLabel(ts);
  if (initialLbl) {
    emitLog(log, 'info', `找到付款方式：${initialLbl}`);
    return initialLbl;
  }
  if (allowTap && HasAnyText(ts, TSubscribe)) {
    emitLog(log, 'info', '点一次「订阅」直达底部…');
    TapKeys(node, TSubscribe, tree, log);
    let found = '';
    if (
      WaitUntil(3_000, 200, () => {
        const lbl = CurrentPaymentLabel(DumpUITree(node).texts());
        if (lbl) {
          found = lbl;
          return true;
        }
        return false;
      })
    ) {
      emitLog(log, 'info', `找到付款方式：${found}`);
      return found;
    }
  }
  if (!allowTap) {
    const lbl = CurrentPaymentLabel(DumpUITree(node).texts());
    if (lbl) emitLog(log, 'info', `找到付款方式：${lbl}`);
    return lbl;
  }
  for (let i = 0; i < swipes; i++) {
    try {
      emulatorSwipe(node, 540, 1500, 540, 700, 250);
    } catch {
      // ignore
    }
    sleepMs(150);
    const lbl = CurrentPaymentLabel(DumpUITree(node).texts());
    if (lbl) {
      emitLog(log, 'info', `滑到底部找到付款方式：${lbl}`);
      return lbl;
    }
  }
  emitLog(log, 'warn', '到底后仍未看到付款方式行。');
  return '';
}

export function AddCard(
  node: EmulatorNode,
  card: GeminiCard | undefined | null,
  password: string,
  log: LogFunc | undefined,
  paidCheck?: () => boolean,
  paidIntervalMs = 800,
): { ok: boolean; why: string } {
  if (!card || !card.number || !card.expiry || !card.cvv) {
    return { ok: false, why: '缺少支付卡片信息（卡号/有效期/CVV）' };
  }
  const interval = paidIntervalMs > 0 ? paidIntervalMs : 800;
  const num = digitsOnlyUI(card.number);
  const exp = digitsOnlyUI(card.expiry);
  const cvv = digitsOnlyUI(card.cvv);
  const zipc = digitsOnlyUI(card.zip);
  if (!num || !exp || !cvv) {
    return { ok: false, why: '卡片信息缺少有效数字（卡号/有效期/CVV）' };
  }

  let opened = false;
  let openTree = new UITree([]);
  for (let i = 0; i < 10; i++) {
    const tree = DumpUITree(node);
    const ts = tree.texts();
    if (
      tree.firstEdit(false) &&
      (HasAnyText(ts, TAddCardForm) || HasAnyText(ts, TFCard) || HasAnyText(ts, TSaveCard))
    ) {
      opened = true;
      openTree = tree;
      break;
    }
    if (IsReauthPage(tree, ts)) {
      emitLog(log, 'info', '加卡前遇到密码验证，先过掉。');
      if (HandleReauth(node, password, log, tree)) continue;
    }
    if (HasAnyText(ts, TAddCardForm)) {
      emitLog(log, 'info', '打开加卡表单…');
      TapKeys(node, TAddCardForm, tree, log);
    } else {
      const subBtn = tree.findSubscribeButton();
      const addPos = tree.findKeysCenter(TAddCard);
      if (subBtn && addPos && !subBtn.enabled) {
        emitLog(log, 'info', '选中「添加卡」并点击「订阅」进入加卡表单…');
        try {
          emulatorShell(
            node,
            `input tap ${addPos.x} ${addPos.y}; sleep 0.15; input tap ${subBtn.pt.x} ${subBtn.pt.y}`,
          );
        } catch {
          // ignore
        }
      } else if (subBtn && subBtn.enabled && CurrentPaymentLabel(ts) === '') {
        emitLog(log, 'info', '点击「订阅」进入加卡表单…');
        try {
          TapPoint(node, subBtn.pt);
        } catch {
          // ignore
        }
      } else if (HasAnyText(ts, TNeedCard)) {
        emitLog(log, 'info', '打开加卡表单…');
        TapKeys(node, TNeedCard, tree, log);
      } else if (HasAnyText(ts, TPaymentMethod)) {
        emitLog(log, 'info', '付款方式页：寻找添加卡入口…');
        TapKeys(node, TNeedCard, tree, log);
      }
    }
  }
  if (!opened) {
    return { ok: false, why: '打不开加卡表单' };
  }
  emitLog(log, 'info', '加卡表单已开启。');

  const fillField = (match: string[], value: string, why: string, flist?: InputField[]): boolean => {
    const list = flist ?? DumpUITree(node).inputFields();
    for (const f of list) {
      if (!stringContainsAny(f.label, match)) continue;
      const cleanTxt = f.text.replace(/^[\u200e\u200f ]+/, '').trim();
      const hasVal = cleanTxt !== '' && cleanTxt !== f.hint && !stringEqualsAny(cleanTxt, match);
      const nDel = hasVal ? Math.min(30, Math.max(1, Array.from(cleanTxt).length)) : 0;
      try {
        TapAndType(node, f.center, value, nDel, null);
      } catch {
        // ignore
      }
      emitLog(log, 'info', `填写 ${why}`);
      return true;
    }
    emitLog(log, 'warn', `找不到表单字段：${why}`);
    return false;
  };

  const openFields = openTree.inputFields();
  let savePos = openTree.findKeysCenter(TSaveCard);
  fillField(TFCard, num, '卡号', openFields);

  let curFields: InputField[] = [];
  let curTree = new UITree([]);
  if (fieldsHaveAny(openFields, TFExp) && fieldsHaveAny(openFields, TFCVV)) {
    curFields = openFields;
    curTree = openTree;
  } else {
    WaitUntil(4_000, 200, () => {
      const r = DumpUITree(node);
      curTree = r;
      curFields = r.inputFields();
      return fieldsHaveAny(curFields, TFExp);
    });
    const sp = curTree.findKeysCenter(TSaveCard);
    if (sp) savePos = sp;
  }

  fillField(TFExp, exp, '有效期', curFields);
  fillField(TFCVV, cvv, 'CVV', curFields);

  let postFields: InputField[];
  if (fieldsHaveAny(curFields, TFZip)) {
    fillField(TFZip, zipc, `邮编 ${zipc}`, curFields);
    postFields = curFields;
  } else {
    const hasSavedAddr = curTree.nodes.some(
      (n) => n.contentDesc === '修改姓名和地址' || n.contentDesc === 'Edit name and address',
    );
    if (hasSavedAddr) {
      postFields = curFields;
      emitLog(log, 'info', '表单未显示邮编字段（账号已有地址）。');
    } else {
      const postTree = DumpUITree(node);
      postFields = postTree.inputFields();
      const sp = postTree.findKeysCenter(TSaveCard);
      if (sp) savePos = sp;
      if (fieldsHaveAny(postFields, TFZip)) {
        fillField(TFZip, zipc, `邮编 ${zipc}`, postFields);
      } else {
        emitLog(log, 'info', '未看到邮编字段（可能已自带）。');
      }
    }
  }

  if (card.name.trim() && fieldsHaveAny(postFields, TFName)) {
    fillField(TFName, card.name, '持卡人姓名', postFields);
  }

  emitLog(log, 'info', '点击 Save card / 保存并付款…');
  const want = CardWantedTail(card);
  let lastReauth = 0;
  let lastDB = 0;

  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt === 0 && savePos) {
      try {
        TapPoint(node, savePos);
      } catch {
        // ignore
      }
    } else if (!TapKeys(node, TSaveCard, undefined, log)) {
      WaitUntil(2_000, 200, () => HasAnyText(DumpUITree(node).texts(), TSaveCard));
      continue;
    }

    let end = runtimeNow().unixMs + 35_000;
    while (runtimeNow().unixMs < end) {
      const now = runtimeNow().unixMs;
      if (paidCheck && now - lastDB >= interval) {
        lastDB = now;
        if (paidCheck()) {
          emitLog(log, 'info', '保存并付款已成交。');
          return { ok: true, why: 'paid' };
        }
      }
      const tree = DumpUITree(node);
      if (paidCheck && paidCheck()) {
        emitLog(log, 'info', '保存并付款已成交。');
        return { ok: true, why: 'paid' };
      }
      const ts = tree.texts();
      const hit = RiskHit(ts);
      if (hit) throw new RiskBlockedError(hit);
      const bad = CardUnusableReason(tree, want);
      if (bad) {
        emitLog(log, 'error', `无法使用卡片（${bad}）`);
        throw new CardUnusableError(bad);
      }

      if (now - lastReauth >= 3_000 && IsReauthPage(tree, ts)) {
        if (HandleReauth(node, password, log, tree)) {
          lastReauth = runtimeNow().unixMs;
          emitLog(log, 'info', '已提交密码验证。');
          end = Math.max(end, runtimeNow().unixMs + 25_000);
          continue;
        }
      }

      const inForm = HasAnyText(ts, TAddCardForm);
      if (!inForm && HasAnyText(ts, TSubscribe)) {
        emitLog(log, 'info', '已回到收银台（加卡表单已关闭）。');
        return { ok: true, why: 'card added' };
      }
      if (want && CurrentPaymentLabel(ts).endsWith(want)) {
        return { ok: true, why: 'card added' };
      }
      const doneTag = findDoneTag(ts);
      if (doneTag && !inForm) {
        emitLog(log, 'info', `保存并付款完成（${doneTag}），等待落库同步…`);
        if (paidCheck) {
          const rem = Math.max(10_000, end - runtimeNow().unixMs);
          WaitUntil(rem, 300, paidCheck);
        }
        return { ok: true, why: 'paid' };
      }

      const formErrs: string[] = [];
      for (const n of tree.nodes) {
        const txt = n.text.trim();
        if (!txt) continue;
        const low = txt.toLowerCase();
        if (stringContainsAny(low, TFormHintIgnore)) continue;
        if (n.resourceId.endsWith('textinput_error') || stringContainsAny(low, TFormErr)) {
          formErrs.push(txt);
        }
      }
      if (formErrs.length > 0) {
        emitLog(log, 'warn', `表单提示：${formErrs.join(' / ')}`);
        break;
      }
    }

    const retryTree = DumpUITree(node);
    if (HasAnyText(retryTree.texts(), TAddCardForm)) {
      let filledZip = false;
      for (const f of retryTree.inputFields()) {
        if (!stringContainsAnyFold(f.label, TFZip)) continue;
        const clean = f.text.replace(/^[\u200e\u200f ]+/, '').trim();
        if (clean !== '' && clean !== f.hint) continue;
        try {
          TapAndType(node, f.center, zipc, 0, null);
        } catch {
          // ignore
        }
        emitLog(log, 'info', `重试时补填邮编 ${zipc}`);
        filledZip = true;
        break;
      }
      if (!filledZip) {
        let foundFields: InputField[] = [];
        if (
          WaitUntil(3_000, 300, () => {
            foundFields = DumpUITree(node).inputFields();
            return fieldsHaveAnyFold(foundFields, TFZip);
          })
        ) {
          for (const f of foundFields) {
            if (!stringContainsAnyFold(f.label, TFZip)) continue;
            try {
              TapAndType(node, f.center, zipc, 0, null);
            } catch {
              // ignore
            }
            emitLog(log, 'info', `重试时补填邮编 ${zipc}`);
            break;
          }
        }
      }
    }
  }
  return { ok: false, why: '存卡失败（表单提示必填，卡没加上）' };
}

export function EnsureOurCard(
  node: EmulatorNode,
  card: GeminiCard | undefined | null,
  password: string,
  log: LogFunc | undefined,
  initialLabel = '',
): { ok: boolean; why: string } {
  const want = CardWantedTail(card);
  if (!want) {
    return { ok: false, why: '缺少支付卡号，无法核对付款方式' };
  }
  const confirmKeys = ['确定', '確定', 'OK', 'Done', '完成', '更新', 'Update'];
  let selectedMine = false;

  for (let attempt = 0; attempt < 4; attempt++) {
    const tree = DumpUITree(node);
    const ts = tree.texts();
    const bad = CardUnusableReason(tree, want);
    if (bad) {
      emitLog(log, 'error', `无法使用卡片（${bad}）`);
      throw new CardUnusableError(bad);
    }
    let label = CurrentPaymentLabel(ts);
    if (!label && attempt === 0) label = initialLabel;
    if (label.endsWith(want)) {
      emitLog(log, 'info', `付款方式已是目标卡（${label}）。`);
      return { ok: true, why: 'already' };
    }
    if (!label && attempt === 0) {
      label = ScrollToPaymentRow(node, log, 8, true);
      if (label.endsWith(want)) {
        emitLog(log, 'info', `付款方式已是目标卡（${label}）。`);
        return { ok: true, why: 'already' };
      }
    }
    if (!label) {
      if (HasAnyText(ts, TNeedCard)) {
        emitLog(log, 'info', '当前无已绑付款卡，直接新增目标卡。');
        const addRes = AddCard(node, card, password, log);
        if (!addRes.ok) {
          return { ok: false, why: `新增目标卡失败：${addRes.why}` };
        }
        continue;
      }
      WaitUntil(3_000, 200, () => {
        const t = DumpUITree(node).texts();
        return CurrentPaymentLabel(t) !== '' || HasAnyText(t, TNeedCard);
      });
      continue;
    }

    emitLog(log, 'info', `当前付款方式为 ${label}，切换为目标卡（尾号 ${want}）…`);
    if (!TapKeys(node, [label], tree, log)) {
      emitLog(log, 'info', '未命中付款方式行，改点付款方式入口…');
      TapKeys(node, ['付款方式', 'Payment method', '更改', 'Change'], tree, log);
    }

    const listEnd = runtimeNow().unixMs + 12_000;
    while (runtimeNow().unixMs < listEnd) {
      const tList = DumpUITree(node);
      const tsList = tList.texts();
      const hit = RiskHit(tsList);
      if (hit) throw new RiskBlockedError(hit);
      const badList = CardUnusableReason(tList, want);
      if (badList) {
        emitLog(log, 'error', `无法使用卡片（${badList}）`);
        throw new CardUnusableError(badList);
      }
      const cards = CardsInList(tsList);
      let mine = '';
      const others: string[] = [];
      for (const c of cards) {
        if (c.trim().endsWith(want)) {
          if (!mine) mine = c;
        } else {
          others.push(c);
        }
      }
      if (mine) {
        emitLog(log, 'info', `选择目标卡：${mine}`);
        TapKeys(node, [mine], tList, log);
        const selEnd = runtimeNow().unixMs + 8_000;
        while (runtimeNow().unixMs < selEnd) {
          const t2 = DumpUITree(node);
          const ts2 = t2.texts();
          const bad2 = CardUnusableReason(t2, want);
          if (bad2) {
            emitLog(log, 'error', `无法使用卡片（${bad2}）`);
            throw new CardUnusableError(bad2);
          }
          const lbl2 = CurrentPaymentLabel(ts2);
          if (lbl2.endsWith(want) && HasAnyText(ts2, TSubscribe)) {
            emitLog(log, 'info', `付款方式已切换为目标卡（${lbl2}）。`);
            return { ok: true, why: 'switched' };
          }
          if (HasAnyText(ts2, TSubscribe) && CardsInList(ts2).length === 0) {
            selectedMine = true;
            break;
          }
          if (HasAnyText(ts2, confirmKeys)) {
            TapKeys(node, confirmKeys, t2, log);
            if (WaitUntil(5_000, 200, () => CurrentPaymentLabel(DumpUITree(node).texts()).endsWith(want))) {
              emitLog(log, 'info', `付款方式已切换为目标卡（尾号 ${want}）。`);
              return { ok: true, why: 'switched' };
            }
            selectedMine = true;
            break;
          }
        }
        selectedMine = true;
        break;
      }
      if (others.length > 0 || HasAnyText(tsList, TNeedCard)) {
        const msg = others.length > 0 ? `现有：${others.join(', ')}` : '当前无卡';
        emitLog(log, 'info', `付款方式清单里没有目标卡（${msg}），开始新增…`);
        const addRes = AddCard(node, card, password, log);
        if (!addRes.ok) {
          return { ok: false, why: `新增目标卡失败：${addRes.why}` };
        }
        selectedMine = true;
        break;
      }
    }
    if (selectedMine) break;
  }

  let label = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const finalTree = DumpUITree(node);
    const bad = CardUnusableReason(finalTree, want);
    if (bad) {
      emitLog(log, 'error', `无法使用卡片（${bad}）`);
      throw new CardUnusableError(bad);
    }
    label = CurrentPaymentLabel(finalTree.texts());
    if (label.endsWith(want)) {
      emitLog(log, 'info', `付款方式已切换为目标卡（${label}）。`);
      return { ok: true, why: 'switched' };
    }
    if (attempt === 0) {
      label = ScrollToPaymentRow(node, log, 8, true);
      if (label.endsWith(want)) {
        emitLog(log, 'info', `付款方式已切换为目标卡（${label}）。`);
        return { ok: true, why: 'switched' };
      }
    }
  }
  return { ok: false, why: `切换后付款方式仍是 ${label || '未知'}` };
}

export function Settle(
  node: EmulatorNode,
  success: () => boolean,
  log: LogFunc | undefined,
  timeoutMs: number,
  card: GeminiCard | undefined | null,
  password: string,
  allowUIDone: boolean,
  checkIntervalMs = 800,
): boolean {
  const to = timeoutMs > 0 ? timeoutMs : 120_000;
  const iv = checkIntervalMs > 0 ? checkIntervalMs : 800;
  const deadline = runtimeNow().unixMs + to;
  let taps = 0;
  let lastDB = 0;
  let lastUI = 0;
  let lastTap = 0;
  let lastReauth = 0;
  const wantTail = CardWantedTail(card);

  while (runtimeNow().unixMs < deadline) {
    const now = runtimeNow().unixMs;
    if (now - lastDB >= iv) {
      lastDB = now;
      if (success()) return true;
    }
    if (now - lastUI >= 500) {
      const tree = DumpUITree(node);
      lastUI = runtimeNow().unixMs;
      if (success()) return true;
      const ts = tree.texts();
      const hit = RiskHit(ts);
      if (hit) {
        emitLog(log, 'error', '风控：交易被 Google 拒绝，立即停止。');
        throw new RiskBlockedError(hit);
      }
      const bad = CardUnusableReason(tree, wantTail);
      if (bad) {
        emitLog(log, 'error', `无法使用卡片（${bad}）`);
        throw new CardUnusableError(bad);
      }
      if (runtimeNow().unixMs - lastReauth >= 3_000 && IsReauthPage(tree, ts)) {
        if (HandleReauth(node, password, log, tree)) {
          lastReauth = runtimeNow().unixMs;
          lastUI = lastReauth;
          emitLog(log, 'info', '已提交密码验证。');
          continue;
        }
      }
      if (taps > 0) {
        const doneTag = findDoneTag(ts);
        if (doneTag) {
          if (allowUIDone) {
            emitLog(log, 'info', `出现完成弹窗（${doneTag}），判定完成。`);
            return true;
          }
          emitLog(log, 'info', `出现完成弹窗（${doneTag}），等待落库同步…`);
          const rem = Math.max(500, deadline - runtimeNow().unixMs);
          return WaitUntil(rem, Math.min(300, iv), success);
        }
      }
      if (HasAnyText(ts, TSubscribe) && runtimeNow().unixMs - lastTap >= 3_500) {
        if (taps >= 8) {
          emitLog(log, 'warn', 'Subscribe 按多次仍未完成，停止。');
          return success();
        }
        taps++;
        lastTap = runtimeNow().unixMs;
        emitLog(log, 'info', `点击 Subscribe（第 ${taps} 次）…`);
        TapKeys(node, TSubscribe, tree, log);
        lastUI = runtimeNow().unixMs;
      }
    }
    sleepMs(Math.min(200, iv));
  }
  return success();
}

export function ApprovePanel(
  node: EmulatorNode,
  card: GeminiCard | undefined | null,
  password: string,
  phase: string,
  log: LogFunc | undefined,
  timeoutMs: number,
  doneCheck?: () => boolean,
  maxTaps = 8,
  tapCooldownMs = 2_000,
): { ok: boolean; why: string } {
  const to = timeoutMs > 0 ? timeoutMs : 60_000;
  const max = maxTaps > 0 ? maxTaps : 8;
  const cooldown = tapCooldownMs > 0 ? tapCooldownMs : 2_000;
  const deadline = runtimeNow().unixMs + to;
  let taps = 0;
  let lastReauth = 0;
  let lastTap = 0;
  const wantTail = CardWantedTail(card);

  while (runtimeNow().unixMs < deadline) {
    if (doneCheck?.()) return { ok: true, why: 'done' };
    const now = runtimeNow().unixMs;
    if (taps > 0 && lastTap > 0 && now - lastTap < 600) {
      const waitDur = Math.min(deadline - now, 600 - (now - lastTap));
      if (waitSlice(waitDur, doneCheck)) return { ok: true, why: 'done' };
    }
    const tree = DumpUITree(node);
    if (doneCheck?.()) return { ok: true, why: 'done' };
    const ts = tree.texts();
    const tNow = runtimeNow().unixMs;

    const hit = RiskHit(ts);
    if (hit) {
      emitLog(log, 'error', `风控/拒付：${hit}`);
      return { ok: false, why: `风控/拒付：${hit}` };
    }
    const bad = CardUnusableReason(tree, wantTail);
    if (bad) {
      emitLog(log, 'error', `无法使用卡片（${bad}）`);
      return { ok: false, why: `无法使用卡片（${bad}）` };
    }

    if (tNow - lastReauth >= 1_500 && IsReauthPage(tree, ts)) {
      if (HandleReauth(node, password, log, tree)) {
        lastReauth = runtimeNow().unixMs;
        lastTap = 0;
        continue;
      }
    }

    if (taps > 0) {
      const doneTag = findDoneTag(ts);
      if (doneTag) {
        emitLog(log, 'info', `出现完成提示（${doneTag}），交由 Frida 回调确认。`);
        return { ok: true, why: 'done' };
      }
    }

    if (HasAnyText(ts, TSubscribe)) {
      if (lastTap > 0 && tNow - lastTap < cooldown) {
        const waitDur = Math.min(deadline - tNow, cooldown - (tNow - lastTap));
        if (waitSlice(waitDur, doneCheck)) return { ok: true, why: 'done' };
        continue;
      }
      if (taps >= max) {
        emitLog(log, 'warn', `${phase}：订阅按 ${max} 次仍未提交，停止。`);
        return { ok: false, why: `订阅按 ${max} 次仍未提交` };
      }
      taps++;
      lastTap = runtimeNow().unixMs;
      emitLog(log, 'info', `${phase}：点击「订阅」（第 ${taps} 次）…`);
      TapKeys(node, TSubscribe, tree, log);
      continue;
    }

    if (taps > 0) {
      if (!doneCheck) {
        emitLog(log, 'info', `${phase}：收银台已关闭，等待 Frida 回调。`);
        return { ok: true, why: 'clicked' };
      }
      const waitDur = Math.min(deadline - runtimeNow().unixMs, 1_500);
      if (waitSlice(waitDur, doneCheck)) return { ok: true, why: 'done' };
    }
  }

  if (doneCheck?.()) return { ok: true, why: 'done' };
  if (taps > 0) return { ok: true, why: 'clicked' };
  return { ok: false, why: '收银台没有「订阅」按钮' };
}

export function WaitPanelValid(
  node: EmulatorNode,
  validator: ((text: string, labels: string[]) => boolean) | undefined,
  timeoutMs = 60_000,
  initialTree?: UITree,
): { ok: boolean; reason: string } {
  if (!validator) return { ok: true, reason: '未提供核对规则' };
  if (initialTree && !initialTree.empty()) {
    const labels = initialTree.sortedTexts();
    if (validator(labels.join(' '), labels)) {
      return { ok: true, reason: '商品齐全 + Ultra 试用期正常' };
    }
  }
  const to = timeoutMs > 0 ? timeoutMs : 60_000;
  const deadline = runtimeNow().unixMs + to;
  let last = '';
  while (runtimeNow().unixMs < deadline) {
    const tree = DumpUITree(node);
    const labels = tree.sortedTexts();
    const text = labels.join(' ');
    if (validator(text, labels)) {
      return { ok: true, reason: '商品齐全 + Ultra 试用期正常' };
    }
    last = truncateText(text, 200);
  }
  return { ok: false, reason: `超时未等到完整面板；面板文本片段：${last}` };
}

export function digitsOnlyUI(s: string): string {
  return s.replace(/\D+/g, '');
}

export function stringContainsAny(s: string, keys: string[]): boolean {
  return keys.some((k) => k !== '' && s.includes(k));
}

export function stringContainsAnyFold(s: string, keys: string[]): boolean {
  const low = s.toLowerCase();
  return keys.some((k) => k !== '' && low.includes(k.toLowerCase()));
}

export function stringEqualsAny(s: string, keys: string[]): boolean {
  return keys.includes(s);
}

export function fieldsHaveAny(fields: InputField[], keys: string[]): boolean {
  return fields.some((f) => stringContainsAny(f.label, keys));
}

export function fieldsHaveAnyFold(fields: InputField[], keys: string[]): boolean {
  return fields.some((f) => stringContainsAnyFold(f.label, keys));
}

function truncateText(s: string, maxLen: number): string {
  const t = s.trim();
  return t.length <= maxLen ? t : `${t.slice(0, maxLen)}...`;
}
