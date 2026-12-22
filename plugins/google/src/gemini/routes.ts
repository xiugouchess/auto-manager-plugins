import { runtimeNow } from '@am/compat';
import {
  DEFAULT_GEMINI_ADDON_SKU,
  DEFAULT_GEMINI_BASE_SKU,
  DEFAULT_GEMINI_TRIAL_SKU,
  DEFAULT_GEMINI_ULTRA_SKU,
  GEMINI_ROUTE_DIRECT18,
  GEMINI_ROUTE_DIRECT18B,
  GEMINI_ROUTE_DIRECT18C,
  GEMINI_ROUTE_STACK,
  GEMINI_ROUTE_STACK13,
  GEMINI_ROUTE_STACK13CHECK,
  GEMINI_ROUTE_US289,
} from '../contract.ts';
import type { GeminiCard } from '../config/gemini.ts';
import { BILLING_MODULE_REMOTE } from './assets.ts';
import { formatMillis, libraryRowsByProduct, newestToken, readLibraryDB, bestToken, type LibrarySubRow } from './db.ts';
import { ensureGoogleOneForeground, ensureVending } from './device.ts';
import {
  BILLING_CHAIN_ERROR_TERMINAL,
  BILLING_ERROR_TERMINAL,
  BillingSession,
  billingEventDetail,
  emitLog,
  isRetryableAttachFailure,
  runBilling,
  sleepMs,
  type BillingCFG,
  type BillingEvent,
  type BillingFlowItem,
  type BillingOffer,
  type BillingRunResult,
  type EmulatorNode,
  type LogFunc,
} from './frida.ts';
import {
  AddCard,
  ApprovePanel,
  CardUnusableError,
  CardUnusableReason,
  CardWantedTail,
  CurrentPaymentLabel,
  DumpUITree,
  EnsureOurCard,
  HasAnyText,
  MonthPrice,
  PanelIsFree,
  PressBack,
  PriceWithinLimit,
  RiskBlockedError,
  RiskHit,
  ScrollToPaymentRow,
  Settle,
  TNeedCard,
  TRisk,
  TStartingToday,
  TSubscribe,
  TUltraTxt,
  TrialIsFree,
  WaitPanelValid,
  WaitUntil,
  UITree,
} from './ui.ts';

export const MODE_WITHOUT_PRORATION = 3;
export const GLOBAL_DEFERRED_MODE = 5;
export const MODE_KEEP_EXISTING = 6;

export const EXCLUDED_TRIAL_MONTHS = 15.0;
export const MAX_TRIAL_MONTHS = 6.0;

export const STACK_100_SKU = 'g1.100gb.3months_eft';
export const STACK_200_ALT_SKU = 'g1.200gb.3months_eft';
export const STACK_100_ALT_SKU = 'g1.100gb.1month_eft';
export const STACK_200_SKU = 'g1.200gb.1month_eft';

export const CANDIDATE_SKUS: string[] = [
  'g1.2tb.ai.18months_eft',
  'g1.2tb.ai.12months_eft',
  'g1.2tb.ai.9months_eft',
  'g1.2tb.ai.6months_eft',
  'g1.2tb.ai.4months_eft',
  'g1.2tb.ai.3months_eft',
  'g1.2tb.ai.2months_eft',
  'g1.2tb.ai.1month_eft',
  'g1.2tb.ai.subs_variant',
  'g1.5tb.ai.12months_eft',
  'g1.5tb.ai.6months_eft',
  'g1.30tb.ai.12months_eft',
  'g1.play.2tb.ai',
  'g1.play.2tb.ai.student',
  'g1.play.ai',
  'g1.ai.2tb.12months_eft',
  'g1.ai.5tb.12months_eft',
  'g1.gemini.2tb.12months_eft',
];

export interface ProCandidateSpec {
  productId: string;
  offerId: string;
  period: string;
}

export const STACK_BASE_SKUS: string[] = [
  STACK_100_SKU,
  STACK_200_ALT_SKU,
  STACK_100_ALT_SKU,
  STACK_200_SKU,
];

function buildStack6ProCandidates(): ProCandidateSpec[] {
  const out: ProCandidateSpec[] = [];
  for (let i = 1; i <= 20; i++) {
    out.push({ productId: `g1.2tb.ai.12months_eft.${i}`, offerId: 'eft-12months', period: 'P1Y' });
  }
  for (let i = 1; i <= 26; i++) {
    out.push({ productId: `g1.2tb.ai.6months_eft.${i}`, offerId: 'eft-6months', period: 'P6M' });
  }
  for (let i = 1; i <= 30; i++) {
    out.push({ productId: `g1.2tb.ai.3months_eft.${i}`, offerId: 'eft-3months', period: 'P3M' });
  }
  return out;
}

export const STACK6_PRO_CANDIDATES: ProCandidateSpec[] = buildStack6ProCandidates();

export const STACK13_PRODUCTS: string[] = (() => {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (id: string) => {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  };
  for (const s of STACK_BASE_SKUS) add(s);
  for (const p of STACK6_PRO_CANDIDATES) add(p.productId);
  add(DEFAULT_GEMINI_ULTRA_SKU);
  return out;
})();

const ISO_PERIOD_RE = /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)D)?$/;

export function periodToMonths(period: string): number {
  const m = ISO_PERIOD_RE.exec(period.trim());
  if (!m || (!m[1] && !m[2] && !m[3])) return 0;
  const years = Number.parseInt(m[1] || '0', 10) || 0;
  const months = Number.parseInt(m[2] || '0', 10) || 0;
  const days = Number.parseInt(m[3] || '0', 10) || 0;
  return years * 12 + months + days / 30.0;
}

export function monthsLabel(months: number): string {
  const total = Math.round(months);
  const y = Math.trunc(total / 12);
  const m = total % 12;
  if (y > 0 && m > 0) return `${y} 年 ${m} 个月`;
  if (y > 0) return `${y} 年`;
  return `${m} 个月`;
}

export interface CollectedTrial {
  product: string;
  offerId: string;
  offerToken: string;
  period: string;
  months: number;
}

function parseMicros(raw: string): { val: number; ok: boolean } {
  const s = raw.trim();
  if (!s || !/^-?\d+$/.test(s)) return { val: 0, ok: false };
  const n = Number(s);
  return Number.isSafeInteger(n) ? { val: n, ok: true } : { val: 0, ok: false };
}

export function collectTrials(
  offers: BillingOffer[],
  candidates: string[],
  maxMonths = MAX_TRIAL_MONTHS,
): { trials: CollectedTrial[]; skipped: CollectedTrial[] } {
  const maxM = maxMonths > 0 ? maxMonths : MAX_TRIAL_MONTHS;
  const candSet = new Set(candidates);
  const skipped: CollectedTrial[] = [];
  const best = new Map<string, CollectedTrial>();

  for (const row of offers) {
    if (!row.productId || !row.token || !candSet.has(row.productId)) continue;
    if (!row.phases || row.phases.length === 0) continue;
    const { val, ok } = parseMicros(row.phases[0].micros);
    if (!ok || val !== 0) continue;
    const months = periodToMonths(row.phases[0].period);
    if (months <= 0) continue;
    const item: CollectedTrial = {
      product: row.productId,
      offerId: row.offerId,
      offerToken: row.token,
      period: row.phases[0].period,
      months,
    };
    if (Math.abs(months - EXCLUDED_TRIAL_MONTHS) < 0.01 || months > maxM + 0.01) {
      skipped.push(item);
      continue;
    }
    const cur = best.get(row.productId);
    if (!cur || months > cur.months) {
      best.set(row.productId, item);
    }
  }

  const trials = Array.from(best.values()).sort((a, b) => {
    if (a.months !== b.months) return a.months - b.months;
    return a.product < b.product ? -1 : a.product > b.product ? 1 : 0;
  });
  return { trials, skipped };
}

export interface Stack13Item {
  product: string;
  offerId: string;
  offerToken: string;
  price: string;
  period: string;
  label: string;
}

export function selectRegularOffer(offers: BillingOffer[], productId: string): BillingOffer {
  for (const row of offers) {
    if (row.productId !== productId || !row.token) continue;
    if (row.phases.length !== 1) continue;
    const p0 = row.phases[0];
    const { val, ok } = parseMicros(p0.micros);
    if (p0.period === 'P1M' && ok && val > 0) return row;
  }
  throw new Error(`${productId} 没有单阶段普通付费 P1M Offer`);
}

export function selectTrialOffer(
  offers: BillingOffer[],
  productId: string,
  offerId: string,
  period: string,
): BillingOffer {
  for (const row of offers) {
    if (row.productId !== productId || row.offerId !== offerId || !row.token) continue;
    if (row.phases.length === 0) continue;
    if (period && row.phases[0].period !== period) continue;
    const { val, ok } = parseMicros(row.phases[0].micros);
    if (ok && val === 0) return row;
  }
  const expected = period ? `${offerId}/${period}` : offerId;
  throw new Error(`${productId} 缺少免费 Offer ${expected}，停止叠加`);
}

export function selectStack6ProOffers(offers: BillingOffer[]): BillingOffer[] {
  const selected: BillingOffer[] = [];
  for (const spec of STACK6_PRO_CANDIDATES) {
    try {
      const offer = selectTrialOffer(offers, spec.productId, spec.offerId, spec.period);
      selected.push(offer);
      if (selected.length === 6) return selected;
    } catch {
      // keep scanning
    }
  }
  throw new Error(`独立 Pro 免费 SKU 不足 6 个（仅命中 ${selected.length} 个），停止叠加`);
}

function packStack13Item(offer: BillingOffer, label: string): Stack13Item {
  const price = offer.phases.length > 0 ? offer.phases[0].price : '';
  const period = offer.phases.length > 0 ? offer.phases[0].period : '';
  return {
    product: offer.productId,
    offerId: offer.offerId,
    offerToken: offer.token,
    price,
    period,
    label,
  };
}

export function buildStack13Items(
  offers: BillingOffer[],
  ultraSKU = DEFAULT_GEMINI_ULTRA_SKU,
): { items: Stack13Item[]; summary: string } {
  const resolvedUltra = ultraSKU || DEFAULT_GEMINI_ULTRA_SKU;
  const items: Stack13Item[] = [
    packStack13Item(selectTrialOffer(offers, STACK_100_SKU, 'freetrial', 'P13W1D'), '100GB 92 天免费'),
    packStack13Item(selectTrialOffer(offers, STACK_200_ALT_SKU, 'freetrial', 'P13W1D'), '200GB 92 天免费'),
    packStack13Item(selectTrialOffer(offers, STACK_100_ALT_SKU, 'freetrial', 'P1M'), '100GB 1 个月免费'),
    packStack13Item(selectRegularOffer(offers, STACK_200_SKU), '200GB 普通月付'),
  ];
  const pros = selectStack6ProOffers(offers);
  for (const pro of pros) {
    const period = pro.phases.length > 0 ? pro.phases[0].period : '';
    items.push(packStack13Item(pro, `Pro 免费 ${period}`));
  }
  items.push(packStack13Item(selectRegularOffer(offers, resolvedUltra), 'Ultra 30TB（账单锚点，末位）'));
  return {
    items,
    summary: `stack-6 结构齐备：4 存储 + 6 Pro + Ultra，共 ${items.length} 项`,
  };
}

export function stack13CheckoutProductLabel(product: string): string {
  if (product.startsWith('g1.100gb.')) return '100 GB';
  if (product.startsWith('g1.200gb.')) return '200 GB';
  if (product.startsWith('g1.2tb.ai.')) return 'Google AI Pro (5 TB)';
  if (product === DEFAULT_GEMINI_BASE_SKU) return '30 GB';
  if (product === DEFAULT_GEMINI_ADDON_SKU) return 'Gmail Professional Add On';
  return '';
}

const ULTRA_NEXT_PRODUCT_RE = /Google AI Pro \(5 TB\)|\b(?:100|200|30) GB\b|Gmail Professional Add On/;
const ULTRA_TRIAL_TWO_DAY_RE = /(?:2\s*天|2\s*days?|48\s*小时|48\s*hours?)/i;

export function ultraTrialValid(text: string): boolean {
  const label = 'Google AI Ultra (30 TB)';
  const start = text.indexOf(label);
  if (start < 0) return false;
  let segment = text.slice(start, Math.min(text.length, start + 160));
  const tail = segment.slice(label.length);
  const m = ULTRA_NEXT_PRODUCT_RE.exec(tail);
  if (m) {
    segment = segment.slice(0, label.length + m.index);
  }
  return ULTRA_TRIAL_TWO_DAY_RE.test(segment);
}

export function stack13CheckoutValid(
  items: Stack13Item[],
  text: string,
  labels?: string[],
): boolean {
  const required = new Map<string, number>();
  let totalReq = 0;
  for (const it of items) {
    if (it.product === DEFAULT_GEMINI_ULTRA_SKU) continue;
    const lbl = stack13CheckoutProductLabel(it.product);
    if (lbl) {
      required.set(lbl, (required.get(lbl) ?? 0) + 1);
      totalReq++;
    }
  }
  if (totalReq === 0) return false;
  for (const [lbl, need] of required.entries()) {
    let got = 0;
    if (!labels) {
      let idx = 0;
      while ((idx = text.indexOf(lbl, idx)) >= 0) {
        got++;
        idx += lbl.length;
      }
    } else {
      for (const nodeLabel of labels) {
        if (nodeLabel.includes(lbl)) got++;
      }
    }
    if (got < need) return false;
  }
  return ultraTrialValid(text);
}

export interface RouteParams {
  route?: string;
  baseSKU?: string;
  addonSKU?: string;
  ultraSKU?: string;
  trialSKU?: string;
  expectAmount?: number;
  password?: string;
  card?: GeminiCard | null;
  log?: LogFunc;
}

interface NormalizedRouteParams {
  route: string;
  baseSKU: string;
  addonSKU: string;
  ultraSKU: string;
  trialSKU: string;
  expectAmount: number;
  password: string;
  card?: GeminiCard | null;
  log?: LogFunc;
}

function normalizeRouteParams(p: RouteParams): NormalizedRouteParams {
  return {
    route: p.route || GEMINI_ROUTE_US289,
    baseSKU: p.baseSKU || DEFAULT_GEMINI_BASE_SKU,
    addonSKU: p.addonSKU || DEFAULT_GEMINI_ADDON_SKU,
    ultraSKU: p.ultraSKU || DEFAULT_GEMINI_ULTRA_SKU,
    trialSKU: p.trialSKU || DEFAULT_GEMINI_TRIAL_SKU,
    expectAmount: p.expectAmount && p.expectAmount > 0 ? p.expectAmount : 2.89,
    password: p.password ?? '',
    card: p.card,
    log: p.log,
  };
}

export function runRoute(node: EmulatorNode, params: RouteParams): string {
  const p = normalizeRouteParams(params);
  switch (p.route) {
    case GEMINI_ROUTE_US289:
      return runPlanA(node, p);
    case GEMINI_ROUTE_DIRECT18:
      return runDirect18(node, p, true);
    case GEMINI_ROUTE_DIRECT18C:
      return runDirect18(node, p, false);
    case GEMINI_ROUTE_DIRECT18B:
      return runDirect18B(node, p);
    case GEMINI_ROUTE_STACK:
      return runStack(node, p);
    case GEMINI_ROUTE_STACK13:
      return runStack13(node, p, false);
    case GEMINI_ROUTE_STACK13CHECK:
      return runStack13(node, p, true);
    default:
      throw new Error(`不支持的 Gemini 开通线路: ${p.route}`);
  }
}

function bootAppsForBilling(node: EmulatorNode, restartOne: boolean, log?: LogFunc): number {
  ensureVending(node, log);
  return ensureGoogleOneForeground(node, restartOne, log);
}

function logBillingOffers(res: BillingRunResult, log?: LogFunc): void {
  for (const o of res.offers) {
    let price = '-';
    let period = '';
    if (o.phases.length > 0) {
      price = o.phases[0].price || o.phases[0].micros;
      period = o.phases[0].period;
    }
    const offerTag = o.offerId || o.basePlanId || '-';
    const mark = o.free ? ' [0元]' : '';
    emitLog(log, 'info', `  报价：${o.productId} (${offerTag}) ${price} ${period}${mark}`);
  }
  for (const e of res.errors) {
    emitLog(log, 'warn', `  Billing 事件异常 ${e.ev}: ${billingEventDetail(e)}`);
  }
}

function runPlanA(node: EmulatorNode, p: NormalizedRouteParams): string {
  const log = p.log;
  emitLog(
    log,
    'info',
    `开始执行 US$${p.expectAmount.toFixed(2)} 三步方案（base=${p.baseSKU}, addon=${p.addonSKU}, ultra=${p.ultraSKU}）。`,
  );

  let rows: LibrarySubRow[] = [];
  try {
    rows = readLibraryDB(node);
  } catch (err) {
    emitLog(log, 'warn', `读取 library.db 失败（按空订阅处理）：${String(err)}`);
  }
  const cur = libraryRowsByProduct(rows);
  for (const r of rows) {
    emitLog(log, 'info', `已有订阅：${r.product} 到期 ${formatMillis(r.untilMillis)} 续订 ${r.autoRenew ? '开' : '关'}`);
  }

  const baseRow = cur[p.baseSKU];
  const baseIn = Boolean(baseRow);
  const ultraIn = Boolean(cur[p.ultraSKU]);

  let startStep = 1;
  if (ultraIn && baseRow && !baseRow.autoRenew) {
    emitLog(log, 'info', '已是 Ultra 终态（30GB 已停续订），无需再跑。');
    return '已是 Ultra 终态（30GB 已停续订）';
  } else if (ultraIn) {
    emitLog(log, 'info', 'Step 2 已完成（库里有 Ultra），从 Step 3 开始。');
    startStep = 3;
  } else if (baseIn) {
    emitLog(log, 'info', 'Step 1 已完成（库里有 30GB），从 Step 2 开始。');
    startStep = 2;
  } else if (rows.length > 0) {
    throw new Error('该账号已有其它订阅，Step 1 会变成叠加，拒绝执行（请使用干净账号）');
  }

  let pid = bootAppsForBilling(node, false, log);

  const readProducts = (): Record<string, LibrarySubRow> => {
    try {
      return libraryRowsByProduct(readLibraryDB(node));
    } catch {
      return {};
    }
  };

  if (startStep <= 1) {
    emitLog(log, 'info', `--- Step 1：${p.baseSKU} + ${p.addonSKU} ---`);
    const cfg1: BillingCFG = {
      products: [p.baseSKU, p.addonSKU],
      flow: [
        { product: p.baseSKU },
        { product: p.addonSKU, offerId: '', basePlanId: 'monthly' },
      ],
      globalUpdateMode: -1,
      module: BILLING_MODULE_REMOTE,
      queryOnly: false,
    };
    const r1 = runBilling(node, pid, cfg1, { waitMs: 30_000, log }, ensureGoogleOneForeground);
    const res1 = r1.result;
    pid = r1.pid;
    logBillingOffers(res1, log);

    const got = new Set(res1.offers.map((o) => o.productId));
    const missing = [p.baseSKU, p.addonSKU].filter((need) => !got.has(need));
    if (missing.length > 0) {
      throw new Error(`该账号 Play 商品目录缺少：${missing.join(', ')}（地区不支持该 add-on）`);
    }
    if (!res1.launched || (res1.launched.code ?? 0) !== 0) {
      if (res1.launched) {
        throw new Error(`Step 1 拉起收银台失败（code=${res1.launched.code} ${res1.launched.msg ?? ''}）`);
      }
      throw new Error('Step 1 未收到 launched 事件');
    }

    let readyTree = new UITree([]);
    WaitUntil(35_000, 250, () => {
      const r = DumpUITree(node);
      readyTree = r;
      const t = r.texts();
      const mp = MonthPrice(t);
      return mp.found || HasAnyText(t, TNeedCard) || HasAnyText(t, TRisk);
    });
    if (readyTree.empty()) readyTree = DumpUITree(node);
    let ts = readyTree.texts();
    const hit = RiskHit(ts);
    if (hit) throw new RiskBlockedError(hit);
    const bad = CardUnusableReason(readyTree, CardWantedTail(p.card));
    if (bad) throw new CardUnusableError(bad);

    const s1OK = () => {
      const pr = readProducts();
      return Boolean(pr[p.baseSKU] && pr[p.addonSKU]);
    };

    const mp1 = MonthPrice(ts);
    if (mp1.found) {
      emitLog(log, 'info', `Step 1 面板金额：${mp1.raw.toFixed(2)} ${mp1.currency}（约 US$${mp1.approxUSD.toFixed(2)}，上限 US$3.00）。`);
      if (!PriceWithinLimit(mp1.raw, mp1.approxUSD, true, p.expectAmount, 3.0)) {
        PressBack(node);
        throw new Error(`Step 1 今日金额超出上限：${mp1.raw.toFixed(2)} ${mp1.currency}（约 US$${mp1.approxUSD.toFixed(2)}）`);
      }
    }

    let step1Paid = false;
    if (CurrentPaymentLabel(ts) === '' && HasAnyText(ts, TNeedCard)) {
      emitLog(log, 'info', 'Step 1 需要先添加付款方式…');
      const addRes = AddCard(node, p.card, p.password, log, s1OK, 800);
      if (!addRes.ok) throw new Error(`Step 1 加卡失败：${addRes.why}`);
      if (addRes.why === 'paid') {
        step1Paid = true;
        emitLog(log, 'info', 'Step 1 完成（保存并付款已直接成交）。');
      } else {
        const wantTail = CardWantedTail(p.card);
        let postTree = new UITree([]);
        WaitUntil(20_000, 250, () => {
          const r = DumpUITree(node);
          postTree = r;
          if (CardUnusableReason(r, wantTail) !== '') return true;
          const t = r.texts();
          return HasAnyText(t, TSubscribe) && MonthPrice(t).found;
        });
        if (postTree.empty()) postTree = DumpUITree(node);
        const badPost = CardUnusableReason(postTree, wantTail);
        if (badPost) throw new CardUnusableError(badPost);
        ts = postTree.texts();
      }
    }

    if (!step1Paid) {
      const mp = MonthPrice(ts);
      if (mp.found) {
        emitLog(log, 'info', `Step 1 面板金额：${mp.raw.toFixed(2)} ${mp.currency}（约 US$${mp.approxUSD.toFixed(2)}，上限 US$3.00）。`);
      } else {
        emitLog(log, 'warn', `Step 1 面板未解析到月付金额：${truncateText(ts.join(' | '), 240)}`);
      }
      if (!PriceWithinLimit(mp.raw, mp.approxUSD, mp.found, p.expectAmount, 3.0)) {
        PressBack(node);
        if (mp.found) {
          throw new Error(`Step 1 今日金额不符：${mp.raw.toFixed(2)} ${mp.currency}（约 US$${mp.approxUSD.toFixed(2)}）`);
        }
        throw new Error('Step 1 今日金额未解析到');
      }
      if (!HasAnyText(ts, TSubscribe)) {
        throw new Error('Step 1 面板没有订阅按钮');
      }
      const cardRes = EnsureOurCard(node, p.card, p.password, log, '');
      if (!cardRes.ok) throw new Error(`Step 1 付款方式核对失败：${cardRes.why}`);
      if (cardRes.why !== 'already') {
        WaitUntil(10_000, 200, () => HasAnyText(DumpUITree(node).texts(), TSubscribe));
        const ts2 = DumpUITree(node).texts();
        const mp2 = MonthPrice(ts2);
        if (mp2.found && !PriceWithinLimit(mp2.raw, mp2.approxUSD, true, p.expectAmount, 3.0)) {
          PressBack(node);
          throw new Error(`Step 1 换卡后金额超出上限：${mp2.raw.toFixed(2)} ${mp2.currency}（约 US$${mp2.approxUSD.toFixed(2)}）`);
        }
      }
      emitLog(log, 'info', '开始订阅 Step 1…');
      if (!Settle(node, s1OK, log, 150_000, p.card, p.password, false, 800)) {
        throw new Error('Step 1 未落库');
      }
      emitLog(log, 'info', 'Step 1 完成。');
    }
  }

  if (startStep <= 2) {
    emitLog(log, 'info', `--- Step 2：保留 ${p.baseSKU}，${p.addonSKU} -> ${p.ultraSKU} ---`);
    const rows2 = readLibraryDB(node);
    if (rows2.length === 0) throw new Error('Step 2 库里没有 subs: 订阅记录（Step 1 未同步）');
    const token = bestToken(rows2, p.baseSKU, runtimeNow().unixMs);
    if (!token) throw new Error('Step 2 未读到有效 purchaseToken');

    let addonToReplace = p.addonSKU;
    const known = libraryRowsByProduct(rows2);
    if (!known[addonToReplace] && addonToReplace !== p.baseSKU) {
      for (const prod of Object.keys(known)) {
        if (prod !== p.baseSKU) {
          emitLog(log, 'warn', `library.db 中未见 ${addonToReplace}，改替换实际存在的 ${prod}。`);
          addonToReplace = prod;
          break;
        }
      }
    }

    pid = bootAppsForBilling(node, false, log);
    const cfg2: BillingCFG = {
      products: [p.baseSKU, p.ultraSKU],
      flow: [
        { product: p.baseSKU, replace: { oldProductId: p.baseSKU, mode: MODE_KEEP_EXISTING } },
        { product: p.ultraSKU, replace: { oldProductId: addonToReplace, mode: MODE_WITHOUT_PRORATION } },
      ],
      oldPurchaseToken: token,
      globalUpdateMode: -1,
      module: BILLING_MODULE_REMOTE,
      queryOnly: false,
    };
    const r2 = runBilling(node, pid, cfg2, { waitMs: 30_000, log }, ensureGoogleOneForeground);
    const res2 = r2.result;
    pid = r2.pid;
    logBillingOffers(res2, log);
    if (!res2.launched || (res2.launched.code ?? 0) !== 0) {
      if (res2.launched) {
        throw new Error(`Step 2 拉起收银台失败（code=${res2.launched.code} ${res2.launched.msg ?? ''}）`);
      }
      throw new Error('Step 2 未收到 launched 事件');
    }

    WaitUntil(25_000, 250, () => {
      const t = DumpUITree(node).texts();
      return HasAnyText(t, TUltraTxt) || HasAnyText(t, TSubscribe) || HasAnyText(t, TRisk);
    });
    const ts2 = DumpUITree(node).texts();
    const hit2 = RiskHit(ts2);
    if (hit2) throw new RiskBlockedError(hit2);
    if (!HasAnyText(ts2, TUltraTxt)) {
      PressBack(node);
      throw new Error('Step 2 面板没有 Ultra 字样，已中止');
    }
    if (HasAnyText(ts2, TStartingToday)) {
      PressBack(node);
      throw new Error('Step 2 今日要收费（出现 Starting today），已中止');
    }

    const s2OK = () => {
      const pr = readProducts();
      return Boolean(pr[p.ultraSKU] && !pr[addonToReplace]);
    };
    emitLog(log, 'info', '开始订阅 Step 2…');
    if (!Settle(node, s2OK, log, 180_000, p.card, p.password, false, 800)) {
      throw new Error('Step 2 未落库');
    }
    emitLog(log, 'info', 'Step 2 完成（add-on 已替换为 Ultra）。');
  }

  emitLog(log, 'info', `--- Step 3：移除 ${p.baseSKU}，仅保留 ${p.ultraSKU} ---`);
  const rows3 = readLibraryDB(node);
  const newest = newestToken(rows3);
  if (!newest.found || !newest.token) {
    throw new Error('Step 3 未拿到最新 purchaseToken');
  }
  emitLog(log, 'info', `Step 3 选中最新 token（来源：${newest.row!.product}，purchaseTime=${newest.row!.purchaseTime}）。`);

  pid = bootAppsForBilling(node, false, log);
  const cfg3: BillingCFG = {
    products: [p.ultraSKU],
    flow: [
      {
        product: p.ultraSKU,
        noToken: true,
        replace: { oldProductId: p.ultraSKU, mode: MODE_KEEP_EXISTING },
      },
    ],
    oldPurchaseToken: newest.token,
    globalUpdateMode: -1,
    module: BILLING_MODULE_REMOTE,
    queryOnly: false,
  };

  let res3: BillingRunResult = { events: [], offers: [], products: {}, errors: [], impl: '', done: false, aborted: false };
  let lastRunErr: unknown = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const r3 = runBilling(node, pid, cfg3, { waitMs: 30_000, log }, ensureGoogleOneForeground);
      res3 = r3.result;
      pid = r3.pid;
      lastRunErr = null;
    } catch (err) {
      lastRunErr = err;
    }
    const hasUltraOffer = res3.offers.some((o) => o.productId === p.ultraSKU);
    if (hasUltraOffer || res3.launched) {
      if (attempt > 1) emitLog(log, 'info', `Step 3 第 ${attempt} 次查询拉起成功。`);
      break;
    }
    emitLog(log, 'warn', `Step 3 第 ${attempt}/4 次未就绪（offers=${res3.offers.length} errors=${res3.errors.length}）。`);
    if (attempt < 4) sleepMs(600);
  }
  logBillingOffers(res3, log);
  if (lastRunErr && !res3.launched) {
    throw new Error(`Step 3 注入失败: ${String(lastRunErr)}`);
  }
  if (!res3.launched || (res3.launched.code ?? 0) !== 0) {
    if (res3.launched) {
      throw new Error(`Step 3 拉起收银台失败（code=${res3.launched.code} ${res3.launched.msg ?? ''}）`);
    }
    throw new Error('Step 3 未收到 launched 事件');
  }

  WaitUntil(25_000, 250, () => {
    const t = DumpUITree(node).texts();
    return HasAnyText(t, TUltraTxt) || HasAnyText(t, TSubscribe) || HasAnyText(t, TRisk);
  });
  const ts3 = DumpUITree(node).texts();
  const hit3 = RiskHit(ts3);
  if (hit3) throw new RiskBlockedError(hit3);
  if (!HasAnyText(ts3, TUltraTxt)) {
    PressBack(node);
    throw new Error('Step 3 面板没有 Ultra 字样，已中止');
  }
  if (HasAnyText(ts3, TStartingToday)) {
    PressBack(node);
    throw new Error('Step 3 今日要收费，已中止');
  }

  const s3OK = () => {
    const pr = readProducts();
    const baseR = pr[p.baseSKU];
    return Boolean(pr[p.ultraSKU] && (!baseR || !baseR.autoRenew));
  };
  emitLog(log, 'info', '开始订阅 Step 3…');
  if (!Settle(node, s3OK, log, 180_000, p.card, p.password, true, 800)) {
    throw new Error('Step 3 未落库');
  }

  const finalProds = readProducts();
  for (const [name, row] of Object.entries(finalProds)) {
    emitLog(log, 'info', `最终订阅：${name} 到期 ${formatMillis(row.untilMillis)} 续订 ${row.autoRenew ? '开' : '关'}`);
  }
  return `US$${p.expectAmount.toFixed(2)} 三步开通完成（仅保留 ${p.ultraSKU}）`;
}

function runDirect18(node: EmulatorNode, p: NormalizedRouteParams, requireFree: boolean): string {
  const log = p.log;
  const modeLabel = requireFree ? '直切①（0 元试用）' : '直切③（允许付费）';
  emitLog(log, 'info', `开始执行 ${modeLabel}：首单 ${p.trialSKU} -> 顶替 ${p.ultraSKU}。`);

  try {
    const rows = readLibraryDB(node);
    if (rows.length > 0) {
      for (const r of rows) {
        emitLog(log, 'warn', `已有订阅：${r.product} 到期 ${formatMillis(r.untilMillis)}`);
      }
      throw new Error('该账号已有订阅，直切要求干净账号');
    }
  } catch (err) {
    if (String(err).includes('直切要求干净账号')) throw err;
  }

  const pid = bootAppsForBilling(node, false, log);
  const cfg: BillingCFG = {
    products: [p.trialSKU],
    flow: [{ product: p.trialSKU }],
    globalUpdateMode: -1,
    module: BILLING_MODULE_REMOTE,
    queryOnly: false,
    followup: { product: p.ultraSKU, mode: GLOBAL_DEFERRED_MODE },
  };
  return runDirectCommon(node, {
    pid,
    cfg,
    ultraSKU: p.ultraSKU,
    card: p.card,
    password: p.password,
    requireFree,
    replace: true,
    log,
  });
}

function runDirect18B(node: EmulatorNode, p: NormalizedRouteParams): string {
  const log = p.log;
  emitLog(log, 'info', `开始执行直切②：扫描 ${CANDIDATE_SKUS.length} 个候选 SKU 并打包 0 元试用 -> 顶替 ${p.ultraSKU}。`);
  try {
    const rows = readLibraryDB(node);
    if (rows.length > 0) {
      for (const r of rows) emitLog(log, 'warn', `已有订阅：${r.product} 到期 ${formatMillis(r.untilMillis)}`);
      throw new Error('该账号已有订阅，直切②要求干净账号');
    }
  } catch (err) {
    if (String(err).includes('直切②要求干净账号')) throw err;
  }

  let pid = bootAppsForBilling(node, false, log);
  const probe: BillingCFG = {
    products: [...CANDIDATE_SKUS],
    flow: [],
    globalUpdateMode: -1,
    module: BILLING_MODULE_REMOTE,
    queryOnly: true,
  };
  const qres = runBilling(node, pid, probe, { waitMs: 45_000, log }, ensureGoogleOneForeground);
  pid = qres.pid;
  const { trials, skipped } = collectTrials(qres.result.offers, CANDIDATE_SKUS, MAX_TRIAL_MONTHS);
  if (skipped.length > 0) {
    emitLog(
      log,
      'info',
      `已剔除 ${skipped.length} 个超长/15 个月档：${skipped.map((s) => `${s.product}(${monthsLabel(s.months)})`).join(', ')}`,
    );
  }
  if (trials.length === 0) {
    throw new Error(`账号上没有可用的 0 元 Pro 试用（扫描返回 ${qres.result.offers.length} 条 offer）`);
  }

  const products: string[] = [];
  const flow: BillingFlowItem[] = [];
  for (const t of trials) {
    emitLog(log, 'info', `打包试用：${t.product} (${t.offerId}) ${monthsLabel(t.months)}`);
    products.push(t.product);
    flow.push({ product: t.product, offerToken: t.offerToken });
  }
  const cfg: BillingCFG = {
    products,
    flow,
    globalUpdateMode: -1,
    module: BILLING_MODULE_REMOTE,
    queryOnly: false,
    followup: { product: p.ultraSKU, mode: GLOBAL_DEFERRED_MODE },
  };
  return runDirectCommon(node, {
    pid,
    cfg,
    ultraSKU: p.ultraSKU,
    card: p.card,
    password: p.password,
    requireFree: true,
    replace: true,
    log,
  });
}

function runStack(node: EmulatorNode, p: NormalizedRouteParams): string {
  const log = p.log;
  emitLog(log, 'info', `开始执行叠加①：扫描 ${CANDIDATE_SKUS.length} 个候选 SKU 并打包 0 元试用（不做 Ultra 替换）。`);
  try {
    const rows = readLibraryDB(node);
    if (rows.length > 0) {
      for (const r of rows) emitLog(log, 'warn', `已有订阅：${r.product} 到期 ${formatMillis(r.untilMillis)}`);
      throw new Error('该账号已有订阅，叠加线路要求干净账号');
    }
  } catch (err) {
    if (String(err).includes('叠加线路要求干净账号')) throw err;
  }

  let pid = bootAppsForBilling(node, false, log);
  const probe: BillingCFG = {
    products: [...CANDIDATE_SKUS],
    flow: [],
    globalUpdateMode: -1,
    module: BILLING_MODULE_REMOTE,
    queryOnly: true,
  };
  const qres = runBilling(node, pid, probe, { waitMs: 45_000, log }, ensureGoogleOneForeground);
  pid = qres.pid;
  const { trials, skipped } = collectTrials(qres.result.offers, CANDIDATE_SKUS, MAX_TRIAL_MONTHS);
  if (skipped.length > 0) {
    emitLog(
      log,
      'info',
      `已剔除 ${skipped.length} 个超长档：${skipped.map((s) => `${s.product}(${monthsLabel(s.months)})`).join(', ')}`,
    );
  }
  if (trials.length === 0) throw new Error('账号上没有可用的 0 元试用');

  const products: string[] = [];
  const flow: BillingFlowItem[] = [];
  for (const t of trials) {
    emitLog(log, 'info', `将叠加试用：${t.product} (${t.offerId}) ${monthsLabel(t.months)}`);
    products.push(t.product);
    flow.push({ product: t.product, offerToken: t.offerToken });
  }
  const cfg: BillingCFG = {
    products,
    flow,
    globalUpdateMode: -1,
    module: BILLING_MODULE_REMOTE,
    queryOnly: false,
  };
  return runDirectCommon(node, {
    pid,
    cfg,
    card: p.card,
    password: p.password,
    requireFree: true,
    replace: false,
    log,
  });
}

function runStack13(node: EmulatorNode, p: NormalizedRouteParams, verifyOnly: boolean): string {
  const log = p.log;
  const title = verifyOnly
    ? '$13 核对（stack-6 仅核对不付款）'
    : '$13 打包（stack-6：4 存储 + 6 Pro + Ultra）';
  emitLog(log, 'info', `开始执行 ${title}。`);

  let pid = bootAppsForBilling(node, false, log);
  const probe: BillingCFG = {
    products: [...STACK13_PRODUCTS],
    flow: [],
    globalUpdateMode: -1,
    module: BILLING_MODULE_REMOTE,
    queryOnly: true,
  };
  emitLog(log, 'info', `查询 ${STACK13_PRODUCTS.length} 个 SKU（4 存储 + 76 Pro 候选 + Ultra）…`);

  let items: Stack13Item[] = [];
  let summary = '';
  let buildErr: unknown = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    let qresResult: BillingRunResult = { events: [], offers: [], products: {}, errors: [], impl: '', done: false, aborted: false };
    try {
      const r = runBilling(node, pid, probe, { waitMs: 60_000, log }, ensureGoogleOneForeground);
      qresResult = r.result;
      pid = r.pid;
    } catch (err) {
      if (attempt < 2) continue;
      throw new Error(`查询 stack-6 商品失败: ${String(err)}`);
    }
    emitLog(log, 'info', `查询返回 ${qresResult.offers.length} 条 offer（errors=${qresResult.errors.length}）。`);
    try {
      const built = buildStack13Items(qresResult.offers, p.ultraSKU);
      items = built.items;
      summary = built.summary;
      buildErr = null;
      break;
    } catch (err) {
      buildErr = err;
    }
    if (qresResult.offers.length > 0 && qresResult.errors.length === 0) break;
    if (attempt < 2) emitLog(log, 'warn', `第 ${attempt} 次查询未就绪，重查一次…`);
  }
  if (buildErr) throw buildErr;

  emitLog(log, 'info', summary);
  const products: string[] = [];
  const flow: BillingFlowItem[] = [];
  for (const it of items) {
    emitLog(log, 'info', `  ${it.product} (${it.offerId}) ${it.period} ${it.price} — ${it.label}`);
    products.push(it.product);
    flow.push({ product: it.product, offerToken: it.offerToken });
  }
  const cfg: BillingCFG = {
    products,
    flow,
    globalUpdateMode: -1,
    module: BILLING_MODULE_REMOTE,
    queryOnly: false,
  };
  return runDirectCommon(node, {
    pid,
    cfg,
    card: p.card,
    password: p.password,
    replace: false,
    autoPay: !verifyOnly,
    verifyOnly,
    panelValidator: (text, labels) => stack13CheckoutValid(items, text, labels),
    log,
  });
}

interface DirectCommonOptions {
  pid: number;
  cfg: BillingCFG;
  ultraSKU?: string;
  card?: GeminiCard | null;
  password: string;
  requireFree?: boolean;
  replace: boolean;
  autoPay?: boolean;
  verifyOnly?: boolean;
  panelValidator?: (text: string, labels: string[]) => boolean;
  log?: LogFunc;
}

function runDirectCommon(node: EmulatorNode, opts: DirectCommonOptions): string {
  const log = opts.log;
  const hasFollowup = Boolean(opts.replace && opts.cfg.followup);

  let offers: BillingOffer[] = [];
  let initialLaunched = false;
  let initialCB: BillingEvent | null = null;
  let followupLaunched = false;
  let followupCB: BillingEvent | null = null;
  let chainFailed = false;
  let failReason = '';
  let sessDone = false;
  let sess: BillingSession | null = null;

  const setFail = (reason: string) => {
    if (!failReason) failReason = reason;
    chainFailed = true;
  };

  const pollSession = () => {
    if (sess && !sessDone && sess.pollOnce()) {
      sessDone = true;
    }
  };

  const waitCond = (pred: () => boolean, timeoutMs: number): boolean => {
    const deadline = runtimeNow().unixMs + timeoutMs;
    while (true) {
      pollSession();
      if (pred()) return true;
      if (runtimeNow().unixMs > deadline) return false;
      sleepMs(200);
    }
  };

  const onEvent = (ev: BillingEvent) => {
    switch (ev.ev) {
      case 'offer':
        offers.push({
          productId: String(ev.pid ?? ''),
          offerId: String(ev.offerId ?? ''),
          basePlanId: String(ev.basePlanId ?? ''),
          token: String(ev.token ?? ''),
          phases: Array.isArray(ev.phases) ? ev.phases : [],
          free: Boolean(ev.free),
        });
        break;
      case 'launched':
        if ((ev.code ?? 0) === 0) initialLaunched = true;
        else setFail(`首单拉起失败（code=${ev.code} ${ev.msg ?? ''}）`);
        break;
      case 'purchase_cb':
        initialCB = { ...ev };
        emitLog(log, 'info', `收到首单 onPurchasesUpdated（code=${ev.code} n=${ev.n}）。`);
        if ((ev.code ?? 0) !== 0 || (ev.n ?? 0) === 0) {
          setFail(`首单回调未成功（code=${ev.code} n=${ev.n}）`);
        }
        break;
      case 'chain_query_done':
        emitLog(log, 'info', `回调后重查 ${opts.ultraSKU ?? ''}：${ev.ms ?? 0}ms，命中 ${ev.n ?? 0} 个。`);
        break;
      case 'chain_launched':
        emitLog(log, 'info', `链式第二步已拉起（code=${ev.code} ${ev.msg ?? ''}）。`);
        if ((ev.code ?? 0) === 0) followupLaunched = true;
        else setFail(`第二步拉起失败（code=${ev.code} ${ev.msg ?? ''}）`);
        break;
      case 'chain_purchase_cb':
        followupCB = { ...ev };
        emitLog(log, 'info', `收到第二步 onPurchasesUpdated（code=${ev.code} n=${ev.n}）。`);
        if ((ev.code ?? 0) !== 0 || (ev.n ?? 0) === 0) {
          setFail(`第二步回调未成功（code=${ev.code} n=${ev.n}）`);
        }
        break;
      default:
        if (BILLING_ERROR_TERMINAL.has(ev.ev) || BILLING_CHAIN_ERROR_TERMINAL.has(ev.ev)) {
          const detail = billingEventDetail(ev);
          setFail(detail ? `${ev.ev}: ${detail}` : ev.ev);
        }
        break;
    }
  };

  let curPID = opts.pid;
  for (let attempt = 1; attempt <= 3; attempt++) {
    offers = [];
    initialLaunched = false;
    initialCB = null;
    followupLaunched = false;
    followupCB = null;
    chainFailed = false;
    failReason = '';
    sessDone = false;

    try {
      sess = BillingSession.start(node, curPID, opts.cfg, {
        waitMs: 300_000,
        chained: hasFollowup,
        waitCB: !hasFollowup && !opts.verifyOnly,
        waitChainCB: hasFollowup,
        onEvent,
        log,
      });
    } catch (startErr) {
      if (attempt < 3) {
        emitLog(log, 'warn', `启动 Frida 会话失败（第 ${attempt}/3 次）：${String(startErr)}`);
        if (attempt === 2) {
          try {
            const nextPID = ensureGoogleOneForeground(node, true, log);
            if (nextPID > 0) curPID = nextPID;
          } catch {
            // ignore
          }
        }
        continue;
      }
      throw startErr;
    }

    waitCond(() => initialLaunched || chainFailed || sessDone, 45_000);
    if (initialLaunched && !chainFailed) break;

    const res = sess.result();
    sess.stop();
    sess = null;
    if (attempt < 3 && isRetryableAttachFailure(res)) {
      emitLog(log, 'warn', `直切 Frida 第 ${attempt}/3 次 attach 失败（${failReason}），重试…`);
      if (attempt === 2) {
        try {
          const nextPID = ensureGoogleOneForeground(node, true, log);
          if (nextPID > 0) curPID = nextPID;
        } catch {
          // ignore
        }
      } else {
        sleepMs(400);
      }
      continue;
    }
    throw new Error(failReason || '直切首单面板未弹出');
  }

  try {
    const offersSnap = [...offers];
    const trialSKU = opts.cfg.flow.length > 0 ? opts.cfg.flow[0].product : '';
    if (opts.requireFree && trialSKU) {
      const trialChk = TrialIsFree(offersSnap, trialSKU);
      emitLog(log, 'info', `首单报价：${trialChk.reason}`);
      if (!trialChk.ok) {
        PressBack(node);
        throw new Error(`首单非免费试用：${trialChk.reason}`);
      }
    }

    const wantTail = CardWantedTail(opts.card);
    let readyTree = new UITree([]);
    let readyTS: string[] = [];
    const isChainFailed = () => {
      pollSession();
      return chainFailed;
    };
    const phase1Done = () => {
      pollSession();
      return (initialCB as BillingEvent | null) !== null || followupLaunched || chainFailed;
    };

    WaitUntil(35_000, 250, () => {
      if (isChainFailed()) return true;
      const r = DumpUITree(node);
      const t = r.texts();
      readyTree = r;
      readyTS = t;
      return HasAnyText(t, TSubscribe) || HasAnyText(t, TNeedCard) || HasAnyText(t, TRisk) || CurrentPaymentLabel(t) !== '';
    });
    if (isChainFailed()) throw new Error(failReason || '首单阶段中断');

    let curTree = readyTree.empty() ? DumpUITree(node) : readyTree;
    let ts = readyTS.length > 0 ? readyTS : curTree.texts();
    const hit = RiskHit(ts);
    if (hit) {
      emitLog(log, 'error', `风控：首单面板被拒，停止（${hit}）`);
      throw new RiskBlockedError(hit);
    }
    const bad = CardUnusableReason(curTree, wantTail);
    if (bad) {
      emitLog(log, 'error', `无法使用卡片（${bad}）`);
      throw new CardUnusableError(bad);
    }

    let step1Paid = false;
    if (opts.verifyOnly && !opts.card && opts.panelValidator) {
      const v = WaitPanelValid(node, opts.panelValidator, 20_000, curTree);
      if (v.ok) {
        emitLog(log, 'info', `面板核对通过（${v.reason}；verifyOnly：不点订阅，已退出）。`);
        return '收银台拉起并核对通过（verifyOnly，未付款）';
      }
    }

    if (CurrentPaymentLabel(ts) === '' && HasAnyText(ts, TNeedCard)) {
      if (opts.requireFree) {
        const pf = PanelIsFree(ts);
        if (pf.ok) emitLog(log, 'info', `首单面板免费标识：${pf.tag}`);
        else if (HasAnyText(ts, TStartingToday)) {
          PressBack(node);
          throw new Error('首单面板显示今日扣款且无免费标识，已中止');
        }
      }
      if (!opts.card) throw new Error('当前收银台需要添加支付卡片，但任务未配置卡片');
      emitLog(log, 'info', '需要先添加付款方式…');
      const addRes = AddCard(node, opts.card, opts.password, log, phase1Done, 100);
      if (!addRes.ok) throw new Error(`加卡失败：${addRes.why}`);
      if (addRes.why === 'paid') {
        step1Paid = true;
        emitLog(log, 'info', '首单完成（保存并付款已提交）。');
      } else {
        let postTree = new UITree([]);
        WaitUntil(20_000, 250, () => {
          if (phase1Done()) return true;
          const r = DumpUITree(node);
          postTree = r;
          if (CardUnusableReason(r, wantTail) !== '') return true;
          const t = r.texts();
          return HasAnyText(t, TSubscribe) || HasAnyText(t, TRisk);
        });
        if (!phase1Done()) {
          curTree = postTree.empty() ? DumpUITree(node) : postTree;
          const badPost = CardUnusableReason(curTree, wantTail);
          if (badPost) throw new CardUnusableError(badPost);
          ts = curTree.texts();
        }
      }
    }

    if (!step1Paid && !phase1Done()) {
      if (opts.requireFree) {
        const pf = PanelIsFree(ts);
        if (!pf.ok) {
          emitLog(log, 'warn', `首单面板未见免费标识：${truncateText(ts.join(' | '), 240)}`);
          PressBack(node);
          throw new Error('首单面板未显示 0 元或免费试用，已中止');
        }
        emitLog(log, 'info', `首单面板免费校验通过：${pf.tag}`);
      }
      if (!HasAnyText(ts, TSubscribe)) throw new Error('首单面板没有 Subscribe 按钮');

      if (opts.panelValidator) {
        const v = WaitPanelValid(node, opts.panelValidator, 20_000, curTree);
        if (!v.ok) throw new Error(`面板核对未通过：${v.reason}`);
        emitLog(log, 'info', `面板核对通过（${v.reason}）。`);
        if (opts.verifyOnly) {
          emitLog(log, 'info', '面板核对通过（verifyOnly：不点订阅，已退出）。');
          return '收银台拉起并核对通过（verifyOnly，未付款）';
        }
      }

      let lblNow = CurrentPaymentLabel(ts);
      if (wantTail) {
        if (!lblNow) lblNow = ScrollToPaymentRow(node, log, 8, true);
        if (lblNow && lblNow.endsWith(wantTail)) {
          emitLog(log, 'info', `付款方式已是目标卡（${lblNow}），直接点击订阅。`);
        } else {
          const cardRes = EnsureOurCard(node, opts.card, opts.password, log, lblNow);
          if (!cardRes.ok) throw new Error(`付款方式不是目标卡：${cardRes.why}`);
          if (cardRes.why !== 'already') {
            WaitUntil(10_000, 200, () => HasAnyText(DumpUITree(node).texts(), TSubscribe) || phase1Done());
            if (!phase1Done() && opts.requireFree) {
              const pf2 = PanelIsFree(DumpUITree(node).texts());
              if (!pf2.ok) {
                PressBack(node);
                throw new Error('换卡后首单面板不再显示免费试用，已中止');
              }
            }
          }
        }
      }

      if (opts.verifyOnly) {
        emitLog(log, 'info', '面板核对通过（verifyOnly：不点订阅，已退出）。');
        return '收银台拉起并核对通过（verifyOnly，未付款）';
      }

      emitLog(log, 'info', '点击首单「订阅」；成交由 Frida 回调回报…');
      const approveTimeout = opts.autoPay ? 180_000 : 150_000;
      const app1 = ApprovePanel(node, opts.card, opts.password, 'initial', log, approveTimeout, phase1Done, 8, 2_000);
      if (!app1.ok && !phase1Done()) throw new Error(`首单未提交：${app1.why}`);
      waitCond(() => initialCB !== null || followupLaunched || chainFailed || sessDone, 90_000);
      if (initialCB === null && !followupLaunched) {
        throw new Error(failReason || '首单未收到成交回调');
      }
    }

    if (isChainFailed()) throw new Error(failReason || '首单回调异常');

    if (!opts.replace) {
      const cb1 = initialCB as BillingEvent | null;
      if (!cb1 || (cb1.code ?? 0) !== 0) {
        throw new Error('首单未收到成功成交回调');
      }
      emitLog(log, 'info', `叠加/打包完成（code=${cb1.code} n=${cb1.n}）。`);
      return '叠加/打包订阅完成';
    }

    emitLog(log, 'info', '等待链式第二步 Ultra 替换面板…');
    waitCond(() => followupLaunched || (followupCB as BillingEvent | null) !== null || chainFailed || sessDone, 45_000);
    if (isChainFailed()) throw new Error(failReason || '直切第二步异常中断');

    const phase2Done = () => {
      pollSession();
      return (followupCB as BillingEvent | null) !== null || chainFailed;
    };

    if ((followupCB as BillingEvent | null) === null && followupLaunched) {
      emitLog(log, 'info', '点击第二步「订阅」；成交由 Frida 回调回报…');
      const app2 = ApprovePanel(node, opts.card, opts.password, 'followup', log, 90_000, phase2Done, 4, 2_000);
      if (!app2.ok && !phase2Done()) throw new Error(`直切第二步未提交：${app2.why}`);
      waitCond(() => (followupCB as BillingEvent | null) !== null || chainFailed || sessDone, 90_000);
    }

    if (isChainFailed()) throw new Error(failReason || '直切第二步回调异常');
    const cb2 = followupCB as BillingEvent | null;
    if (!cb2 || (cb2.code ?? 0) !== 0) {
      throw new Error('直切第二步未收到成交回调');
    }
    emitLog(log, 'info', `直切完成（第二步回调 code=${cb2.code} n=${cb2.n}）。`);
    return '直切开通完成';
  } finally {
    sess?.stop();
  }
}

function truncateText(s: string, maxLen: number): string {
  const t = s.trim();
  return t.length <= maxLen ? t : `${t.slice(0, maxLen)}...`;
}
