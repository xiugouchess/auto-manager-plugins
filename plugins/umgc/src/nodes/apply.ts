import type { NodeOutcome } from '@am/sdk';
import { resolveAccountPool } from '@am/compat';
import {
  ACCOUNT_FIELD_APPLIED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_APPLY_STATUS,
  SIGNAL_ENTRY_ACKNOWLEDGMENT,
  SIGNAL_ENTRY_ALREADY_APPLIED,
  SIGNAL_ENTRY_AWAIT_SUBMISSION,
  SIGNAL_ENTRY_EMAIL_VERIFY,
  SIGNAL_ENTRY_EMPLOYER,
  SIGNAL_ENTRY_INTEREST_FORM,
  SIGNAL_ENTRY_LOCATION,
  SIGNAL_ENTRY_PERMANENT_ADDRESS,
  SIGNAL_ENTRY_PERSONAL_PROFILE,
  SIGNAL_ENTRY_REVIEW,
  SIGNAL_ENTRY_STUDY_PLAN,
  SIGNAL_ENTRY_TUITION,
  UMGC_APPLY_APPLIED,
  UMGC_APPLY_APPROVED,
  UMGC_APPLY_ENROLLED,
  UMGC_APPLY_FAILED,
  UMGC_APPLY_FORWARDED,
  UMGC_APPLY_MAILBOX_UNAVAILABLE,
  UMGC_APPLY_PENDING,
  UMGC_APPLY_REGISTERED,
} from '../contract.ts';
import {
  collapseSpaces,
  generateBirthdate,
  IdentityClient,
  splitFullName,
} from '../client.ts';
import {
  financeOptions,
  identityAPIURL,
  interestChoice,
  studyPlanChoice,
  submissionTimeoutSeconds,
  tuitionRate,
} from '../config.ts';
import {
  accountDisplayName,
  applyRunProxy,
  bindRunAccount,
  completeCleanup,
  completionOutcomeForTask,
  type ExecuteNodeRequest,
  failedOutcome,
  identityAccountValues,
  initializeBrowserNode,
  loadIdentityState,
  loadRuntimeState,
  proxyBindingLabel,
  proxyBindingURL,
  reportRuntimeIssue,
  resolveProxyForTask,
  runBrowserTransition,
  runtimeAccount,
  runtimeLog,
  runtimeNow,
  RuntimeResourceStore,
  saveAccountPluginData,
  saveRuntimeState,
  signalOutcome,
  successOutcome,
  taskAccountConfig,
  taskModuleConfig,
  UMGCBrowserRuntime,
  type UMGCApplyRuntimeState,
  umgcAccountPoolRequestForTask,
  umgcURLMatchesPath,
} from '../runtime.ts';
import { waitForUMGCEmailCode } from './email.ts';

// --- Selectors & Constants ---

export const UMGC_APPLY_URL = 'https://apply.umgc.edu/';
export const UMGC_LOGIN_PATH = '/login';
export const UMGC_ADMISSIONS_FORM_URL = 'https://apply.umgc.edu/admissions-form';
export const UMGC_ADMISSIONS_PATH = '/admissions-form';

const UMGC_INTEREST_FIRST_NAME_SELECTOR = 'lightning-input[data-field="FirstName"] input';
const UMGC_INTEREST_LAST_NAME_SELECTOR = 'lightning-input[data-field="LastName"] input';
const UMGC_INTEREST_EMAIL_SELECTOR = 'input[data-field="SuppliedEmail"]';
const UMGC_INTEREST_PHONE_SELECTOR = 'input[data-id="phone"]';
const UMGC_INTEREST_POSTAL_CODE_SELECTOR = 'lightning-input[data-field="PostalCode"] input';
const UMGC_INTEREST_NEXT_SELECTOR = 'button.button-next';

const UMGC_INTEREST_DEGREE_FIELD = 'lightning-combobox[data-field="DegreeOfInterest"]';
const UMGC_INTEREST_ACADEMIC_AREA_FIELD = 'lightning-combobox[data-field="AcademicAreaOfInterest"]';
const UMGC_INTEREST_MILITARY_FIELD = 'lightning-combobox[data-field="MilitaryAffiliation"]';
const UMGC_INTEREST_MILITARY_OPTION = 'No Military Affiliation';

const UMGC_LOGIN_EMAIL_RADIO_SELECTOR = 'input[type="radio"][name="login-method"][value="email"]';
const UMGC_LOGIN_EMAIL_INPUT_SELECTOR = 'input[type="email"][name="email"]';
const UMGC_LOGIN_SEND_CODE_SELECTOR = 'button[aria-label="SEND CODE"]';
const UMGC_LOGIN_VERIFY_SELECTOR = 'button[aria-label="VERIFY ONE-TIME PASSWORD"]';
const UMGC_LOGIN_CODE_INPUT_SELECTOR = 'input[maxlength="1"][data-index="0"]';

const UMGC_SECTION_START_SELECTOR = 'button.next-btn';
const UMGC_FOOTER_NEXT_SELECTOR = 'button[data-action="Next"]';
const UMGC_REVIEW_NEXT_SELECTOR = 'button.button-submit';
const UMGC_FINISH_SUBMIT_SELECTOR = 'button.button-next';

const UMGC_CAMPUS_UNITED_STATES_SELECTOR = 'input[type="radio"][name="campus"][value="ADLPH"]';
const UMGC_MILITARY_ID_NO_SELECTOR =
  'lightning-radio-group[data-field="MilitaryID"] input[type="radio"][value="No"]';

const UMGC_BIRTHDATE_SELECTOR = 'lightning-input[data-field="Birthdate"] input';
const UMGC_DATEPICKER_PANEL_SELECTOR = '.slds-datepicker';
const UMGC_DATEPICKER_YEAR_SELECTOR = '.slds-datepicker select';
const UMGC_DATEPICKER_MONTH_SELECTOR = '.slds-datepicker h2';
const UMGC_DATEPICKER_PREV_MONTH_PATTERN = '^\\s*Previous Month\\s*$';
const UMGC_DATEPICKER_NEXT_MONTH_PATTERN = '^\\s*Next Month\\s*$';
const UMGC_DATEPICKER_MONTH_BUTTONS = '.slds-datepicker button';
const UMGC_DATEPICKER_DAY_SELECTOR =
  '.slds-datepicker td[role="gridcell"]:not(.slds-day_adjacent-month) span.slds-day';
const UMGC_CITIZENSHIP_FIELD = 'lightning-record-picker[data-field="PrimaryCitizenshipId"]';
const UMGC_CITIZENSHIP_INPUT =
  'lightning-record-picker[data-field="PrimaryCitizenshipId"] input[role="combobox"]';
const UMGC_NATIONAL_ID_SELECTOR = 'lightning-input[data-field="NationalIdentityNumber"] input';
const UMGC_CITIZENSHIP_OPTION = 'United States of America';

const UMGC_ADDRESS_COUNTRY_FIELD = 'lightning-picklist[data-field="country"]';
const UMGC_ADDRESS_STATE_FIELD = 'lightning-picklist[data-field="province"]';
const UMGC_ADDRESS_STREET_SELECTOR = 'input[name="street"]';
const UMGC_ADDRESS_CITY_SELECTOR = 'input[name="city"]';
const UMGC_ADDRESS_POSTAL_CODE_SELECTOR = 'input[name="postalCode"]';
const UMGC_MAILING_SAME_YES_SELECTOR =
  'input[type="radio"][name="mailingSameAsPermanentAddress"][value="Yes"]';
const UMGC_ADDRESS_COUNTRY_OPTION = 'United States of America';

const UMGC_EMPLOYER_NO_SELECTOR =
  'lightning-radio-group[data-field="EmployerUMGCEmployee"] input[type="radio"][value="No"]';

const UMGC_DEGREE_LEVEL_FIELD = 'lightning-combobox[data-field="DegreeLevel"]';
const UMGC_ACADEMIC_TERM_FIELD = 'lightning-combobox[data-field="AcademicTerm"]';
const UMGC_DEGREE_CERTIFICATE_FIELD = 'lightning-combobox[data-field="LearningProgram"]';
const UMGC_START_SESSION_FIELD = 'lightning-combobox[data-field="SessionStartDate"]';
const UMGC_HIGH_SCHOOL_TYPE_FIELD = 'lightning-combobox[data-field="TypeOfHighSchool"]';
const UMGC_DEGREE_LEVEL_SELECTOR = 'button[role="combobox"][name="DegreeLevel"]';

const UMGC_TUITION_EXEMPTION_VALUE =
  'Exemption to the out-of-state tuition rate under the Maryland Dream Act';
const UMGC_TUITION_EXEMPTION_SELECTOR = `input[type="radio"][name="tuitionRate"][value="${UMGC_TUITION_EXEMPTION_VALUE}"]`;
const UMGC_TUITION_OUT_OF_STATE_SELECTOR =
  'input[type="radio"][name="tuitionRate"][value="Out-of-state tuition rate"]';
const UMGC_TUITION_IN_STATE_SELECTOR =
  'input[type="radio"][name="tuitionRate"][value="In-state tuition rate"]';
const UMGC_TUITION_RATE_SELECTOR = 'input[type="radio"][name="tuitionRate"]';

const UMGC_FINANCE_SELF_PAY_SELECTOR =
  'input[type="checkbox"][name="tuitionFinanceOptions"][value="Self-Pay"]';
const UMGC_FINANCE_FINANCIAL_AID_SELECTOR =
  'input[type="checkbox"][name="tuitionFinanceOptions"][value="Financial Aid"]';
const UMGC_FINANCE_MONTHLY_PLAN_SELECTOR =
  'input[type="checkbox"][name="tuitionFinanceOptions"][value="Monthly Payment Plans"]';
const UMGC_FINANCE_UNSURE_SELECTOR =
  'input[type="checkbox"][name="tuitionFinanceOptions"][value="Unsure, would like to learn more about my options"]';

const UMGC_RESIDENCY_MARYLAND_GROUP_SELECTOR =
  'lightning-radio-group[data-field="ResidencyMarylandPermanentAddress"]';
const UMGC_TUITION_FINANCIAL_STATUS_GROUP =
  'lightning-radio-group[data-field="TuitionFinancialStatus"]';
const UMGC_RESIDENCY_12_MONTHS_GROUP =
  'lightning-radio-group[data-field="ResidencyMarylandResidency12Months"]';
const UMGC_RESIDENCY_POSSESSION_GROUP =
  'lightning-radio-group[data-field="ResidencyAllPossessionsInMaryland"]';
const UMGC_DRIVERS_LICENCE_GROUP = 'lightning-radio-group[data-field="DriversLicencePossessValidDL"]';
const UMGC_VEHICLE_GROUP = 'lightning-radio-group[data-field="VehicleLeaseOrOwnMotorVehicle"]';
const UMGC_PERMANENT_ADDRESS_YEARS = 'lightning-combobox[data-field="PermanentAddressYears"]';
const UMGC_PERMANENT_ADDRESS_MONTHS = 'lightning-combobox[data-field="PermanentAddressMonths"]';

const UMGC_ACKNOWLEDGE_FEE_SELECTOR =
  'lightning-input[data-field="AcknowledgeAppFeeforSubmission"] input[type="checkbox"]';
const UMGC_ACKNOWLEDGE_REVIEWED_SELECTOR =
  'lightning-input[data-field="AcknowledgeReviewedAppInformation"] input[type="checkbox"]';
const UMGC_ACKNOWLEDGE_TRANSCRIPTS_SELECTOR =
  'lightning-input[data-field="ConsenttoReviewTranscripts"] input[type="checkbox"]';

const UMGC_SUBMISSION_PENDING_SELECTOR = 'c-e-app-application-confirmation .loading-container';
const UMGC_SUBMISSION_SUCCESS_SELECTOR = 'c-e-app-application-confirmation .success-container';
const UMGC_SUBMISSION_FEE_TEXT_SELECTOR =
  'c-e-app-application-confirmation lightning-formatted-rich-text div, c-e-app-application-confirmation p';

const UMGC_MODAL_DIALOG_SELECTOR =
  'c-e-app-modal-popup section[role="dialog"], div.slds-modal.slds-fade-in-open';
const UMGC_MODAL_ACTION_SELECTOR =
  'c-e-app-modal-popup section[role="dialog"] button, div.slds-modal.slds-fade-in-open button';
const UMGC_MODAL_CONTINUE_PATTERN =
  '(?i)^\\s*(continue|ok|okay|got it|yes|proceed|resume|next|start|close|dismiss|确定|继续|好的|关闭)\\s*$';

export const UMGC_EXISTING_APPLICATION_KEYWORDS = ['existing application', 'already an in progress'];
export const UMGC_PHONE_REJECTION_KEYWORDS = [
  'valid phone',
  'valid mobile',
  'phone number is not valid',
];
export const UMGC_RECAPTCHA_FAILURE_KEYWORDS = [
  'recaptcha failed',
  'recaptcha verification failed',
];

const UMGC_FIELD_ERROR_SELECTOR = '.slds-form-element__help, [role="alert"]';
const UMGC_TOAST_SELECTOR = '.slds-notify_toast';
const UMGC_INTEREST_SUBMIT_ATTEMPTS = 5;

const UMGC_COMBOBOX_TRIGGER_BUTTON = 'button[role="combobox"]';
const UMGC_COMBOBOX_TRIGGER_INPUT = 'input[role="combobox"]';

const UMGC_STEP_SECTION_START = 'section_start';
const UMGC_STEP_LOCATION = 'location';
const UMGC_STEP_PERSONAL_BASIC = 'personal_basic';
const UMGC_STEP_PERSONAL_ADDR = 'personal_address';
const UMGC_STEP_PERSONAL_EMP = 'personal_employer';
const UMGC_STEP_PERSONAL_STUDY = 'personal_study';
const UMGC_STEP_TUITION_RATE = 'tuition_rate';
const UMGC_STEP_REVIEW = 'review';
const UMGC_STEP_ACKNOWLEDGMENT = 'acknowledgment';

const UMGC_STEP_MARKERS: Array<{ step: string; selector: string }> = [
  { step: UMGC_STEP_LOCATION, selector: UMGC_CAMPUS_UNITED_STATES_SELECTOR },
  { step: UMGC_STEP_PERSONAL_BASIC, selector: UMGC_BIRTHDATE_SELECTOR },
  { step: UMGC_STEP_PERSONAL_ADDR, selector: UMGC_ADDRESS_POSTAL_CODE_SELECTOR },
  { step: UMGC_STEP_PERSONAL_EMP, selector: UMGC_EMPLOYER_NO_SELECTOR },
  { step: UMGC_STEP_PERSONAL_STUDY, selector: UMGC_DEGREE_LEVEL_SELECTOR },
  { step: UMGC_STEP_TUITION_RATE, selector: UMGC_TUITION_RATE_SELECTOR },
  { step: UMGC_STEP_ACKNOWLEDGMENT, selector: UMGC_ACKNOWLEDGE_FEE_SELECTOR },
  { step: UMGC_STEP_REVIEW, selector: UMGC_REVIEW_NEXT_SELECTOR },
  { step: UMGC_STEP_SECTION_START, selector: UMGC_SECTION_START_SELECTOR },
];

const UMGC_STEP_ENTRY_SIGNALS: Record<string, string> = {
  [UMGC_STEP_LOCATION]: SIGNAL_ENTRY_LOCATION,
  [UMGC_STEP_PERSONAL_BASIC]: SIGNAL_ENTRY_PERSONAL_PROFILE,
  [UMGC_STEP_PERSONAL_ADDR]: SIGNAL_ENTRY_PERMANENT_ADDRESS,
  [UMGC_STEP_PERSONAL_EMP]: SIGNAL_ENTRY_EMPLOYER,
  [UMGC_STEP_PERSONAL_STUDY]: SIGNAL_ENTRY_STUDY_PLAN,
  [UMGC_STEP_TUITION_RATE]: SIGNAL_ENTRY_TUITION,
  [UMGC_STEP_REVIEW]: SIGNAL_ENTRY_REVIEW,
  [UMGC_STEP_ACKNOWLEDGMENT]: SIGNAL_ENTRY_ACKNOWLEDGMENT,
};

// --- Pure helpers ---

export const UMGC_DATEPICKER_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export interface ParsedUMGCDate {
  year: number;
  month: number;
  day: number;
}

export function parseUMGCDate(value: string): ParsedUMGCDate {
  const trimmed = String(value ?? '').trim();
  if (trimmed === '') {
    throw new Error('日期为空');
  }
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (!m) {
    throw new Error(`日期 ${JSON.stringify(trimmed)} 不是 M/D/YYYY 格式`);
  }
  const month = Number.parseInt(m[1], 10);
  const day = Number.parseInt(m[2], 10);
  const year = Number.parseInt(m[3], 10);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() + 1 !== month ||
    d.getUTCDate() !== day
  ) {
    throw new Error(`日期 ${JSON.stringify(trimmed)} 不是 M/D/YYYY 格式`);
  }
  return { year, month, day };
}

export function datepickerStepsBackward(currentMonth: number, targetMonth: number): boolean {
  return currentMonth > targetMonth;
}

export type UMGCEntryKind = 'interest_form' | 'resume' | 'already_done' | 'rejected';

const UMGC_PORTAL_ENROLLED_STATUSES = new Set([
  UMGC_APPLY_APPLIED,
  UMGC_APPLY_APPROVED,
  UMGC_APPLY_ENROLLED,
  UMGC_APPLY_FORWARDED,
  UMGC_APPLY_MAILBOX_UNAVAILABLE,
]);

export function umgcEntryKindForStatus(status: string): UMGCEntryKind {
  const trimmed = String(status ?? '').trim();
  if (UMGC_PORTAL_ENROLLED_STATUSES.has(trimmed)) {
    return 'already_done';
  }
  if (trimmed === UMGC_APPLY_FAILED) {
    return 'rejected';
  }
  if (trimmed === UMGC_APPLY_REGISTERED) {
    return 'resume';
  }
  if (trimmed === '' || trimmed === UMGC_APPLY_PENDING) {
    return 'interest_form';
  }
  throw new Error(`UMGC 申请状态 ${JSON.stringify(trimmed)} 未纳入入口判定`);
}

export type UMGCInterestRetry = '' | 'identity' | 'recaptcha';

export function nextInterestAttempt(
  attempt: number,
  retry: UMGCInterestRetry,
): { nextAttempt: number; canRetry: boolean } {
  if (!retry) {
    return { nextAttempt: attempt, canRetry: false };
  }
  const nextAttempt = attempt + 1;
  return { nextAttempt, canRetry: nextAttempt <= UMGC_INTEREST_SUBMIT_ATTEMPTS };
}

export type UMGCBeFeeWaiverState = 'waived' | 'charged' | 'unknown';
const UMGC_FEE_WAIVED_KEYWORD = 'fee has been waived';
const UMGC_FEE_CHARGED_KEYWORD = 'fee will be processed';
const UMGC_FEE_TEXT_REPORT_LIMIT = 600;

export function umgcFeeWaiverFromText(text: string): UMGCBeFeeWaiverState {
  const lower = collapseSpaces(String(text ?? '')).toLowerCase();
  if (lower.includes(UMGC_FEE_CHARGED_KEYWORD)) {
    return 'charged';
  }
  if (lower.includes(UMGC_FEE_WAIVED_KEYWORD)) {
    return 'waived';
  }
  return 'unknown';
}

export function umgcFeeTextForReport(text: string): string {
  const flat = collapseSpaces(text);
  if (flat === '') {
    return '（页面上没有读到任何文案）';
  }
  const chars = Array.from(flat);
  if (chars.length > UMGC_FEE_TEXT_REPORT_LIMIT) {
    return `${chars.slice(0, UMGC_FEE_TEXT_REPORT_LIMIT).join('')}…（已截断）`;
  }
  return flat;
}

export function umgcTuitionChoice(rate: string): { selector: string; label: string } {
  switch (rate) {
    case 'exemption':
      return { selector: UMGC_TUITION_EXEMPTION_SELECTOR, label: '州外学费豁免选项' };
    case 'out_of_state':
      return { selector: UMGC_TUITION_OUT_OF_STATE_SELECTOR, label: '州外学费选项' };
    case 'in_state':
      return { selector: UMGC_TUITION_IN_STATE_SELECTOR, label: '州内学费选项' };
    default:
      throw new Error(`UMGC 学费档位 ${JSON.stringify(rate)} 无法对应页面选项`);
  }
}

export function umgcFinanceChoice(option: string): { selector: string; label: string } {
  switch (option) {
    case 'self_pay':
      return { selector: UMGC_FINANCE_SELF_PAY_SELECTOR, label: 'Self-Pay 选项' };
    case 'financial_aid':
      return { selector: UMGC_FINANCE_FINANCIAL_AID_SELECTOR, label: 'Financial Aid 选项' };
    case 'monthly_payment_plans':
      return { selector: UMGC_FINANCE_MONTHLY_PLAN_SELECTOR, label: 'Monthly Payment Plans 选项' };
    case 'unsure':
      return { selector: UMGC_FINANCE_UNSURE_SELECTOR, label: 'Unsure 选项' };
    default:
      throw new Error(`UMGC 付费方式 ${JSON.stringify(option)} 无法对应页面选项`);
  }
}

// --- Internal Browser Operations for Apply Workflow ---

function dismissModal(rt: UMGCBrowserRuntime): void {
  const snap = rt.queryElements({
    selector: UMGC_MODAL_DIALOG_SELECTOR,
    visibleOnly: true,
    max: 1,
  });
  if (snap.elements.length === 0) return;
  try {
    rt.clickByText(UMGC_MODAL_ACTION_SELECTOR, UMGC_MODAL_CONTINUE_PATTERN, '继续确认弹窗');
    runtimeLog('info', 'UMGC 申请表弹窗已关闭。');
  } catch {
    // ignore modal click failures
  }
}

function currentStep(rt: UMGCBrowserRuntime): string {
  dismissModal(rt);
  const selectors = UMGC_STEP_MARKERS.map((m) => m.selector);
  const snap = rt.queryElements({ selectors, max: selectors.length });
  const present = new Set<string>(snap.elements.map((e) => String(e.selector ?? '')));
  for (const m of UMGC_STEP_MARKERS) {
    if (present.has(m.selector)) {
      return m.step;
    }
  }
  return '';
}

function waitForAnyStep(rt: UMGCBrowserRuntime): string {
  const tr = runBrowserTransition<string>(
    {},
    null,
    () => currentStep(rt),
    (s) => (s !== '' ? 'reached' : 'pending'),
  );
  if (!tr.matched) {
    throw new Error('等待 UMGC 申请表渲染失败');
  }
  return tr.observation;
}

function waitForStep(rt: UMGCBrowserRuntime, targetStep: string): void {
  const tr = runBrowserTransition<string>(
    {},
    null,
    () => currentStep(rt),
    (s) => (s === targetStep ? 'reached' : 'pending'),
  );
  if (!tr.matched) {
    throw new Error(`UMGC 申请表未进入步骤 ${targetStep}，当前步骤=${JSON.stringify(tr.observation)}`);
  }
}

function startSection(rt: UMGCBrowserRuntime, nextStep: string): void {
  const step = waitForAnyStep(rt);
  if (step === nextStep) return;
  waitForStep(rt, UMGC_STEP_SECTION_START);
  rt.click(UMGC_SECTION_START_SELECTOR, '章节 START');
  waitForStep(rt, nextStep);
}

function nextStepPage(rt: UMGCBrowserRuntime, label: string, nextStep: string): void {
  rt.click(UMGC_FOOTER_NEXT_SELECTOR, `${label} NEXT`);
  waitForStep(rt, nextStep);
}

function clickChoice(rt: UMGCBrowserRuntime, selector: string, label: string): void {
  rt.waitForElement(selector, label);
  const snap = rt.queryElements({ selector, max: 1 });
  if (snap.elements.length === 0) {
    throw new Error(`UMGC ${label} 不存在`);
  }
  const inputID = String(snap.elements[0].id ?? '').trim();
  if (inputID === '') {
    throw new Error(`UMGC ${label} 没有 id，无法定位它的 label`);
  }
  rt.click(`label[for="${inputID}"]`, label);
  const checkedSnap = rt.queryElements({ selector: `${selector}:checked`, max: 1 });
  if (checkedSnap.elements.length === 0) {
    throw new Error(`UMGC ${label} 点击后仍未被勾选`);
  }
}

function selectedValue(
  rt: UMGCBrowserRuntime,
  field: string,
  trigger: string,
  label: string,
): string {
  const snap = rt.queryElements({ selector: `${field} ${trigger}`, max: 1 });
  if (snap.elements.length === 0) {
    throw new Error(`UMGC ${label} 下拉不存在`);
  }
  const el = snap.elements[0];
  return trigger === UMGC_COMBOBOX_TRIGGER_INPUT
    ? String(el.value ?? '').trim()
    : String(el.text ?? '').trim();
}

function assertSelectedValue(
  rt: UMGCBrowserRuntime,
  field: string,
  trigger: string,
  option: string,
  label: string,
): void {
  const selected = selectedValue(rt, field, trigger, label);
  if (collapseSpaces(selected).toLowerCase() !== collapseSpaces(option).toLowerCase()) {
    throw new Error(`UMGC ${label} 选中的是 ${JSON.stringify(selected)}，期望 ${JSON.stringify(option)}`);
  }
}

function clickOptionByTitle(
  rt: UMGCBrowserRuntime,
  field: string,
  option: string,
  label: string,
): void {
  const optionSelector = `${field} lightning-base-combobox-item span[title="${option}"]`;
  rt.waitForVisibleElement(optionSelector, `${label}选项 ${option}`);
  rt.click(optionSelector, `${label}选项 ${option}`);
}

function selectCombobox(
  rt: UMGCBrowserRuntime,
  field: string,
  option: string,
  label: string,
): void {
  rt.click(`${field} ${UMGC_COMBOBOX_TRIGGER_BUTTON}`, `${label}下拉`);
  clickOptionByTitle(rt, field, option, label);
  assertSelectedValue(rt, field, UMGC_COMBOBOX_TRIGGER_BUTTON, option, label);
}

function selectPicklist(
  rt: UMGCBrowserRuntime,
  field: string,
  option: string,
  label: string,
): void {
  rt.click(`${field} ${UMGC_COMBOBOX_TRIGGER_INPUT}`, `${label}下拉`);
  clickOptionByTitle(rt, field, option, label);
  assertSelectedValue(rt, field, UMGC_COMBOBOX_TRIGGER_INPUT, option, label);
}

function selectLookup(
  rt: UMGCBrowserRuntime,
  field: string,
  input: string,
  option: string,
  label: string,
): void {
  rt.fill(input, option, label);
  clickOptionByTitle(rt, field, option, label);
  assertSelectedValue(rt, field, UMGC_COMBOBOX_TRIGGER_INPUT, option, label);
}

function selectComboboxByPosition(
  rt: UMGCBrowserRuntime,
  field: string,
  position: number,
  label: string,
): string {
  if (position < 1) {
    throw new Error(`UMGC ${label} 选项位置必须大于 0`);
  }
  rt.click(`${field} ${UMGC_COMBOBOX_TRIGGER_BUTTON}`, `${label}下拉`);
  const positionLabel = `${label}第 ${position} 个选项`;
  const optionSelector = `${field} lightning-base-combobox-item:nth-of-type(${position}) span[title]`;
  rt.waitForVisibleElement(optionSelector, positionLabel);
  rt.click(optionSelector, positionLabel);
  const selected = selectedValue(rt, field, UMGC_COMBOBOX_TRIGGER_BUTTON, label);
  if (selected === '') {
    throw new Error(`UMGC ${label} 第 ${position} 个选项点击后仍未选中任何取值`);
  }
  return selected;
}

function pickDate(rt: UMGCBrowserRuntime, selector: string, value: string, label: string): void {
  const target = parseUMGCDate(value);
  rt.click(selector, `${label}日期框`);
  rt.waitForVisibleElement(UMGC_DATEPICKER_PANEL_SELECTOR, `${label}日历`);
  rt.selectOption(UMGC_DATEPICKER_YEAR_SELECTOR, String(target.year), `${label}年份`);

  let monthMatched = false;
  for (let attempt = 0; attempt <= UMGC_DATEPICKER_MONTHS.length; attempt++) {
    const snap = rt.queryElements({
      selector: UMGC_DATEPICKER_MONTH_SELECTOR,
      visibleOnly: true,
      max: 1,
    });
    if (snap.elements.length === 0) {
      throw new Error(`UMGC ${label} 日历月份标题未出现`);
    }
    const title = String(snap.elements[0].text ?? '').trim();
    const monthIndex = UMGC_DATEPICKER_MONTHS.findIndex(
      (name) => name.toLowerCase() === title.toLowerCase(),
    );
    if (monthIndex < 0) {
      throw new Error(`UMGC ${label} 日历月份无法识别: ${JSON.stringify(title)}`);
    }
    const currentMonth = monthIndex + 1;
    if (currentMonth === target.month) {
      monthMatched = true;
      break;
    }
    const pattern = datepickerStepsBackward(currentMonth, target.month)
      ? UMGC_DATEPICKER_PREV_MONTH_PATTERN
      : UMGC_DATEPICKER_NEXT_MONTH_PATTERN;
    rt.clickByText(UMGC_DATEPICKER_MONTH_BUTTONS, pattern, `${label}日历月份`);
  }
  if (!monthMatched) {
    throw new Error(`UMGC ${label} 日历未能翻到 ${target.month} 月`);
  }

  rt.clickByText(
    UMGC_DATEPICKER_DAY_SELECTOR,
    `^\\s*${target.day}\\s*$`,
    `${label}日期 ${target.day}`,
  );
  const verifySnap = rt.queryElements({ selector, max: 1 });
  if (verifySnap.elements.length === 0) {
    throw new Error(`UMGC ${label} 日期框未出现`);
  }
  const picked = parseUMGCDate(String(verifySnap.elements[0].value ?? ''));
  if (
    picked.year !== target.year ||
    picked.month !== target.month ||
    picked.day !== target.day
  ) {
    throw new Error(
      `UMGC ${label} 选中的是 ${picked.year}-${picked.month}-${picked.day}，期望 ${target.year}-${target.month}-${target.day}`,
    );
  }
}

function waitForPath(rt: UMGCBrowserRuntime, path: string, label: string): void {
  const tr = runBrowserTransition<string>(
    {},
    null,
    () => rt.getState().url,
    (url) => (umgcURLMatchesPath(url, path) ? 'reached' : 'pending'),
  );
  if (!tr.matched) {
    throw new Error(`UMGC ${label} 未出现，当前地址=${JSON.stringify(tr.observation.trim())}`);
  }
}

function waitForEitherElement(
  rt: UMGCBrowserRuntime,
  first: string,
  second: string,
): boolean {
  const tr = runBrowserTransition<number>(
    {},
    null,
    () => {
      if (rt.hasElement(first)) return 1;
      if (rt.hasElement(second)) return 2;
      return 0;
    },
    (which) => (which === 0 ? 'pending' : 'reached'),
  );
  return tr.matched && tr.observation === 1;
}

function resolveAdmissionsEntry(rt: UMGCBrowserRuntime): { signal: string; reason: string } {
  let step = waitForAnyStep(rt);
  if (step === UMGC_STEP_SECTION_START) {
    rt.click(UMGC_SECTION_START_SELECTOR, '章节 START');
    step = waitForAnyStep(rt);
  }
  const sig = UMGC_STEP_ENTRY_SIGNALS[step];
  if (sig) {
    return { signal: sig, reason: `当前步骤 ${step}` };
  }
  if (rt.hasVisibleElement(UMGC_SUBMISSION_SUCCESS_SELECTOR)) {
    return { signal: SIGNAL_ENTRY_ALREADY_APPLIED, reason: '门户已显示提交成功' };
  }
  if (rt.hasVisibleElement(UMGC_SUBMISSION_PENDING_SELECTOR)) {
    return { signal: SIGNAL_ENTRY_AWAIT_SUBMISSION, reason: '门户正在处理提交' };
  }
  throw new Error(`无法识别 UMGC 申请表当前步骤，当前步骤=${JSON.stringify(step)}`);
}

// --- Node Handlers ---

export function fetchIdentityInto(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
  runState: UMGCApplyRuntimeState,
): UMGCApplyRuntimeState {
  const mod = taskModuleConfig(req);
  const client = new IdentityClient(identityAPIURL(mod), runState.proxyUrl ?? '');
  const identity = client.fetchIdentity();
  const { firstName, lastName } = splitFullName(identity.fullName);
  const birthdate = generateBirthdate();
  const updated: UMGCApplyRuntimeState = {
    ...runState,
    firstName,
    lastName,
    phone: identity.telephone,
    postalCode: identity.zipCode,
    street: identity.address,
    city: identity.city,
    state: identity.stateName,
    birthdate,
    nationalId: identity.socialSecurityNumber,
  };
  saveRuntimeState(resources, updated);
  return updated;
}

export function initialize(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  resources.clear();
  const mod = taskModuleConfig(req);
  submissionTimeoutSeconds(mod);
  if (identityAPIURL(mod) === '') {
    throw new Error('UMGC 身份信息接口地址为空');
  }

  const poolReq = umgcAccountPoolRequestForTask(req);
  let binding;
  try {
    binding = resolveAccountPool(poolReq);
  } catch (err) {
    reportRuntimeIssue(err);
    throw err;
  }
  resources.data.account = binding;
  bindRunAccount(binding.account);

  let proxyBinding;
  try {
    proxyBinding = resolveProxyForTask(req, resources);
  } catch (err) {
    reportRuntimeIssue(err);
    throw err;
  }
  const proxyURL = proxyBinding.enabled ? proxyBindingURL(proxyBinding) : '';
  if (proxyBinding.enabled) {
    applyRunProxy(resources, proxyBinding);
  }

  initializeBrowserNode(req, resources, proxyBinding, {
    pool: binding.account.pool,
    id: binding.account.id,
  });

  saveRuntimeState(resources, {
    accountEmail: binding.account.email,
    proxyUrl: proxyURL,
  });
  let msg = `UMGC 申请账号已准备:${accountDisplayName(binding)}。`;
  const label = proxyBindingLabel(proxyBinding);
  if (label !== '') {
    msg += ` 代理已准备:${label}。`;
  }
  runtimeLog('info', msg);
  return successOutcome();
}

export function fetchIdentity(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const runState = loadRuntimeState(resources);
  const updated = fetchIdentityInto(req, resources, runState);
  runtimeLog('info', `UMGC 申请身份信息已获取:${updated.firstName} ${updated.lastName}。`);
  return successOutcome();
}

export function resolveEntry(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  const binding = runtimeAccount(resources);
  const status = String(binding.account.pluginData?.umgc?.[ACCOUNT_FIELD_APPLY_STATUS] ?? '').trim();
  const kind = umgcEntryKindForStatus(status);
  if (kind === 'rejected') {
    throw new Error(`UMGC 账号上一次申请已失败，不再重复申请:${binding.account.email}`);
  }
  if (kind === 'already_done') {
    runtimeLog(
      'info',
      `UMGC 申请已提交过，无需重复申请:${binding.account.email}，当前状态:${status}。`,
    );
    return signalOutcome(SIGNAL_ENTRY_ALREADY_APPLIED);
  }
  if (kind === 'interest_form') {
    runtimeLog('info', `UMGC 账号未申请，从申请意向表单开始:${binding.account.email}。`);
    return signalOutcome(SIGNAL_ENTRY_INTEREST_FORM);
  }

  runtimeLog('info', `UMGC 账号已注册，跳过意向表单直接续做:${binding.account.email}。`);
  rt.openURL(UMGC_ADMISSIONS_FORM_URL, '申请表页面');
  const landingTr = runBrowserTransition<'admissions' | 'login' | ''>(
    {},
    null,
    () => {
      const url = rt.getState().url;
      if (umgcURLMatchesPath(url, UMGC_ADMISSIONS_PATH)) return 'admissions';
      if (umgcURLMatchesPath(url, UMGC_LOGIN_PATH)) return 'login';
      return '';
    },
    (v) => (v !== '' ? 'reached' : 'pending'),
  );
  if (!landingTr.matched) {
    throw new Error('UMGC 打开申请表后既没到申请表也没到登录页');
  }
  if (landingTr.observation === 'login') {
    runtimeLog('info', `UMGC 会话已过期，需要重新登录:${binding.account.email}。`);
    return signalOutcome(SIGNAL_ENTRY_EMAIL_VERIFY);
  }
  const entry = resolveAdmissionsEntry(rt);
  runtimeLog('info', `UMGC 申请续做:${entry.reason}。`);
  return signalOutcome(entry.signal);
}

export function submitInterest(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  const binding = runtimeAccount(resources);
  let runState = loadIdentityState(resources);
  const mod = taskModuleConfig(req);
  const { degree, area } = interestChoice(mod);

  let attempt = 1;
  while (true) {
    rt.openURL(UMGC_APPLY_URL, '申请首页');
    rt.waitForElement(UMGC_INTEREST_FIRST_NAME_SELECTOR, '申请首页表单');
    rt.fill(UMGC_INTEREST_FIRST_NAME_SELECTOR, runState.firstName!, 'First Name');
    rt.fill(UMGC_INTEREST_LAST_NAME_SELECTOR, runState.lastName!, 'Last Name');
    rt.fill(UMGC_INTEREST_EMAIL_SELECTOR, binding.account.email, 'E-mail');
    rt.fill(UMGC_INTEREST_PHONE_SELECTOR, runState.phone!, 'Phone');
    rt.fill(UMGC_INTEREST_POSTAL_CODE_SELECTOR, runState.postalCode!, 'Postal/ZIP Code');

    selectCombobox(rt, UMGC_INTEREST_DEGREE_FIELD, degree, 'Degree of Interest');
    selectCombobox(rt, UMGC_INTEREST_ACADEMIC_AREA_FIELD, area, 'Academic Area of Interest');
    selectCombobox(rt, UMGC_INTEREST_MILITARY_FIELD, UMGC_INTEREST_MILITARY_OPTION, 'Military Affiliation');

    const requestedAtMs = runtimeNow().unixMs;
    rt.click(UMGC_INTEREST_NEXT_SELECTOR, '申请首页 NEXT');

    const outcomeTr = runBrowserTransition<string>(
      {},
      null,
      () => {
        if (umgcURLMatchesPath(rt.getState().url, UMGC_LOGIN_PATH)) return 'login';
        const modalText = rt.visibleText(UMGC_MODAL_DIALOG_SELECTOR, 3);
        if (modalText && UMGC_EXISTING_APPLICATION_KEYWORDS.some((kw) => modalText.includes(kw))) {
          return 'existing';
        }
        const toastText = rt.visibleText(UMGC_TOAST_SELECTOR, 4);
        if (toastText && UMGC_RECAPTCHA_FAILURE_KEYWORDS.some((kw) => toastText.includes(kw))) {
          return 'recaptcha';
        }
        const fieldText = rt.visibleText(UMGC_FIELD_ERROR_SELECTOR, 12);
        if (fieldText && UMGC_PHONE_REJECTION_KEYWORDS.some((kw) => fieldText.includes(kw))) {
          return 'rejected';
        }
        return '';
      },
      (v) => (v !== '' ? 'reached' : 'pending'),
    );
    if (!outcomeTr.matched) {
      throw new Error('UMGC 申请首页提交后既没跳登录页，也没出现弹窗或字段提示');
    }

    const persistRegistered = () => {
      runState.emailCodeRequestedAtUnixMilli = requestedAtMs;
      saveRuntimeState(resources, runState);
      saveAccountPluginData(binding, {
        ...identityAccountValues(runState),
        [ACCOUNT_FIELD_APPLY_STATUS]: UMGC_APPLY_REGISTERED,
      });
    };

    if (outcomeTr.observation === 'existing') {
      dismissModal(rt);
      waitForPath(rt, UMGC_LOGIN_PATH, '登录页');
      persistRegistered();
      runtimeLog('info', `UMGC 邮箱已有申请，转为登录续做:${binding.account.email}。`);
      return successOutcome();
    }
    if (outcomeTr.observation === 'login') {
      persistRegistered();
      runtimeLog('info', `UMGC 申请信息已提交:${binding.account.email}。`);
      return successOutcome();
    }

    const retryKind: UMGCInterestRetry =
      outcomeTr.observation === 'recaptcha' ? 'recaptcha' : 'identity';
    const next = nextInterestAttempt(attempt, retryKind);
    if (!next.canRetry) {
      throw new Error(
        retryKind === 'recaptcha'
          ? `UMGC 申请首页表单连续 ${UMGC_INTEREST_SUBMIT_ATTEMPTS} 次 reCAPTCHA 校验失败`
          : `UMGC 申请首页表单连续 ${UMGC_INTEREST_SUBMIT_ATTEMPTS} 次身份信息被门户拒收`,
      );
    }
    attempt = next.nextAttempt;
    if (retryKind === 'recaptcha') {
      runtimeLog('warn', 'UMGC 申请首页 reCAPTCHA 校验失败，刷新后重填。');
      continue;
    }
    runtimeLog('warn', `UMGC 拒收了身份接口给的电话:${runState.phone}。`);
    runState = fetchIdentityInto(req, resources, runState);
    runtimeLog('info', 'UMGC 已更换身份信息后重填申请首页表单。');
  }
}

export function verifyEmailCode(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  const binding = runtimeAccount(resources);
  const runState = loadIdentityState(resources);

  clickChoice(rt, UMGC_LOGIN_EMAIL_RADIO_SELECTOR, '邮箱验证方式');
  if (rt.hasVisibleElement(UMGC_LOGIN_EMAIL_INPUT_SELECTOR)) {
    rt.fill(UMGC_LOGIN_EMAIL_INPUT_SELECTOR, binding.account.email, '登录邮箱');
  }
  const requestedAtMs = runtimeNow().unixMs;
  rt.click(UMGC_LOGIN_SEND_CODE_SELECTOR, 'SEND CODE');
  runState.emailCodeRequestedAtUnixMilli = requestedAtMs;
  saveRuntimeState(resources, runState);

  rt.waitForElement(UMGC_LOGIN_CODE_INPUT_SELECTOR, '验证码输入框');
  const timeoutSec = Number(taskAccountConfig(req).emailCodeTimeoutSeconds ?? 120);
  const code = waitForUMGCEmailCode(
    { pool: binding.account.pool, id: binding.account.id },
    requestedAtMs,
    timeoutSec,
  );
  rt.fillCode(code);
  rt.click(UMGC_LOGIN_VERIFY_SELECTOR, 'VERIFY ONE-TIME PASSWORD');
  waitForPath(rt, UMGC_ADMISSIONS_PATH, '申请表页面');

  saveAccountPluginData(binding, {
    ...identityAccountValues(runState),
    [ACCOUNT_FIELD_APPLY_STATUS]: UMGC_APPLY_REGISTERED,
  });
  runtimeLog('info', `UMGC 邮箱验证已完成，账号已注册:${binding.account.email}。`);

  const entry = resolveAdmissionsEntry(rt);
  runtimeLog('info', `UMGC 申请从${entry.reason}继续。`);
  return signalOutcome(entry.signal);
}

export function submitLocation(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  startSection(rt, UMGC_STEP_LOCATION);
  clickChoice(rt, UMGC_CAMPUS_UNITED_STATES_SELECTOR, '居住地选项');
  clickChoice(rt, UMGC_MILITARY_ID_NO_SELECTOR, '军人 ID 选项 No');
  nextStepPage(rt, '居住地信息', UMGC_STEP_SECTION_START);
  runtimeLog('info', 'UMGC 居住地信息已提交。');
  return successOutcome();
}

export function submitPersonalProfile(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  const runState = loadIdentityState(resources);
  startSection(rt, UMGC_STEP_PERSONAL_BASIC);
  pickDate(rt, UMGC_BIRTHDATE_SELECTOR, runState.birthdate!, 'Date of Birth');
  selectLookup(
    rt,
    UMGC_CITIZENSHIP_FIELD,
    UMGC_CITIZENSHIP_INPUT,
    UMGC_CITIZENSHIP_OPTION,
    'Country of Citizenship',
  );
  rt.fill(UMGC_NATIONAL_ID_SELECTOR, runState.nationalId!, 'SSN');
  nextStepPage(rt, '个人基本信息', UMGC_STEP_PERSONAL_ADDR);
  runtimeLog('info', 'UMGC 个人基本信息已提交。');
  return successOutcome();
}

export function submitPermanentAddress(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  const runState = loadIdentityState(resources);
  selectPicklist(rt, UMGC_ADDRESS_COUNTRY_FIELD, UMGC_ADDRESS_COUNTRY_OPTION, 'Country');
  rt.fill(UMGC_ADDRESS_STREET_SELECTOR, runState.street!, 'Street Address');
  rt.fill(UMGC_ADDRESS_CITY_SELECTOR, runState.city!, 'City');
  selectPicklist(rt, UMGC_ADDRESS_STATE_FIELD, runState.state!, 'State');
  rt.fill(UMGC_ADDRESS_POSTAL_CODE_SELECTOR, runState.postalCode!, 'Postal/ZIP Code');
  clickChoice(rt, UMGC_MAILING_SAME_YES_SELECTOR, '邮寄地址同永久地址 Yes');
  nextStepPage(rt, '永久地址', UMGC_STEP_PERSONAL_EMP);
  runtimeLog('info', 'UMGC 永久地址已提交。');
  return successOutcome();
}

export function submitEmployer(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  clickChoice(rt, UMGC_EMPLOYER_NO_SELECTOR, 'UMGC 雇员选项 No');
  nextStepPage(rt, '雇主信息', UMGC_STEP_PERSONAL_STUDY);
  runtimeLog('info', 'UMGC 雇主信息已提交。');
  return successOutcome();
}

export function submitStudyPlan(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  const { degreeLevel, program, highSchool } = studyPlanChoice(taskModuleConfig(req));
  selectCombobox(rt, UMGC_DEGREE_LEVEL_FIELD, degreeLevel, 'Degree Level');
  const term = selectComboboxByPosition(
    rt,
    UMGC_ACADEMIC_TERM_FIELD,
    1,
    'When do you plan to start classes',
  );
  selectCombobox(rt, UMGC_DEGREE_CERTIFICATE_FIELD, program, 'Degree/Certificate');

  let session = '(本层级不问)';
  if (rt.hasElement(UMGC_START_SESSION_FIELD)) {
    session = selectComboboxByPosition(rt, UMGC_START_SESSION_FIELD, 1, 'Start Session');
  }
  let highSchoolResolved = '(本层级不问)';
  if (rt.hasElement(UMGC_HIGH_SCHOOL_TYPE_FIELD)) {
    selectCombobox(rt, UMGC_HIGH_SCHOOL_TYPE_FIELD, highSchool, 'Type of High School Education');
    highSchoolResolved = highSchool;
  }
  nextStepPage(rt, '学业计划', UMGC_STEP_SECTION_START);
  runtimeLog(
    'info',
    `UMGC 学业计划已提交，学位=${degreeLevel}，专业=${program}，高中类型=${highSchoolResolved}，开学学期=${term}，开课时间=${session}。`,
  );
  return successOutcome();
}

export function submitTuition(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  const mod = taskModuleConfig(req);
  const rate = tuitionRate(mod);
  const tuition = umgcTuitionChoice(rate);
  const financeOpts = financeOptions(mod);

  startSection(rt, UMGC_STEP_TUITION_RATE);
  clickChoice(rt, tuition.selector, tuition.label);
  const financeLabels: string[] = [];
  for (const opt of financeOpts) {
    const choice = umgcFinanceChoice(opt);
    clickChoice(rt, choice.selector, choice.label);
    financeLabels.push(choice.label);
  }

  const followUps: Array<{ group: string; answer: string; label: string }> = [
    { group: UMGC_RESIDENCY_MARYLAND_GROUP_SELECTOR, answer: 'No', label: '永久地址是否在马里兰' },
    { group: UMGC_TUITION_FINANCIAL_STATUS_GROUP, answer: 'Financially Independent', label: '财务状况' },
  ];
  for (const f of followUps) {
    if (!rt.hasElement(f.group)) continue;
    clickChoice(rt, `${f.group} input[type="radio"][value="${f.answer}"]`, f.label);
    runtimeLog('info', `UMGC 学费页补答:${f.label}=${f.answer}。`);
  }

  rt.click(UMGC_FOOTER_NEXT_SELECTOR, '学费与居住地 NEXT');
  if (waitForEitherElement(rt, UMGC_RESIDENCY_12_MONTHS_GROUP, UMGC_REVIEW_NEXT_SELECTOR)) {
    runtimeLog('info', 'UMGC 学费页之后出现居住证明页，按不在马里兰作答。');
    const evidenceGroups: Array<[string, string]> = [
      [UMGC_RESIDENCY_12_MONTHS_GROUP, '过去12个月是否连续住在马里兰'],
      [UMGC_RESIDENCY_POSSESSION_GROUP, '财产是否都在马里兰'],
      [UMGC_DRIVERS_LICENCE_GROUP, '是否持有有效驾照'],
      [UMGC_VEHICLE_GROUP, '是否拥有或租赁车辆'],
    ];
    for (const [sel, lbl] of evidenceGroups) {
      if (rt.hasElement(sel)) {
        clickChoice(rt, `${sel} input[type="radio"][value="No"]`, lbl);
      }
    }
    const combos: Array<[string, string]> = [
      [UMGC_PERMANENT_ADDRESS_YEARS, '在永久地址居住年数'],
      [UMGC_PERMANENT_ADDRESS_MONTHS, '在永久地址居住月数'],
    ];
    for (const [field, lbl] of combos) {
      if (rt.hasElement(field)) {
        selectComboboxByPosition(rt, field, 1, lbl);
      }
    }
    rt.click(UMGC_FOOTER_NEXT_SELECTOR, '居住证明 NEXT');
  }

  waitForStep(rt, UMGC_STEP_REVIEW);
  runtimeLog(
    'info',
    `UMGC 学费与居住地已提交，学费档位:${tuition.label}，付费方式:${financeLabels.join('+')}。`,
  );
  return successOutcome();
}

export function confirmReview(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  rt.click(UMGC_REVIEW_NEXT_SELECTOR, '复核页 NEXT');
  waitForStep(rt, UMGC_STEP_ACKNOWLEDGMENT);
  runtimeLog('info', 'UMGC 申请复核已通过。');
  return successOutcome();
}

export function submitApplication(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  clickChoice(rt, UMGC_ACKNOWLEDGE_FEE_SELECTOR, '申请费确认');
  clickChoice(rt, UMGC_ACKNOWLEDGE_REVIEWED_SELECTOR, '信息复核确认');
  clickChoice(rt, UMGC_ACKNOWLEDGE_TRANSCRIPTS_SELECTOR, '成绩单授权确认');
  rt.click(UMGC_FINISH_SUBMIT_SELECTOR, 'FINISH & SUBMIT');
  runtimeLog('info', 'UMGC 申请已提交，等待门户处理。');
  return successOutcome();
}

export function awaitSubmission(
  req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const rt = UMGCBrowserRuntime.require(resources);
  const runState = loadRuntimeState(resources);
  const timeoutSec = submissionTimeoutSeconds(taskModuleConfig(req));

  const tr = runBrowserTransition<{
    successVisible: boolean;
    fee: UMGCBeFeeWaiverState;
    feeText: string;
  }>(
    { timeoutMs: timeoutSec * 1000 },
    null,
    () => {
      const snap = rt.queryElements({
        selectors: [UMGC_SUBMISSION_SUCCESS_SELECTOR, UMGC_SUBMISSION_PENDING_SELECTOR],
        visibleOnly: true,
        max: 2,
      });
      const successVisible = snap.elements.some(
        (e) => e.selector === UMGC_SUBMISSION_SUCCESS_SELECTOR,
      );
      if (!successVisible) {
        return { successVisible: false, fee: 'unknown', feeText: '' };
      }
      const feeText = rt.visibleTextRaw(UMGC_SUBMISSION_FEE_TEXT_SELECTOR, 12);
      return { successVisible: true, fee: umgcFeeWaiverFromText(feeText), feeText };
    },
    (obs) => (obs.fee === 'waived' || obs.fee === 'charged' ? 'reached' : 'pending'),
  );
  if (!tr.matched) {
    if (tr.observation.successVisible) {
      throw new Error(
        `UMGC 申请提交成功页已出现，但 ${timeoutSec} 秒内没有读到申请费结论，页面文案=${JSON.stringify(umgcFeeTextForReport(tr.observation.feeText))}`,
      );
    }
    throw new Error(`UMGC 申请在 ${timeoutSec} 秒内没有出现提交成功页`);
  }
  runState.appliedAtUnixMilli = runtimeNow().unixMs;
  runState.feeWaived = tr.observation.fee === 'waived';
  saveRuntimeState(resources, runState);
  if (!runState.feeWaived) {
    runtimeLog('warn', 'UMGC 申请已提交，但申请费未被豁免：门户提示申请费将在两到三个工作日内扣款。');
  } else {
    runtimeLog('info', 'UMGC 申请已提交成功，申请费已豁免。');
  }
  return successOutcome();
}

export function applyAccountValues(runState: UMGCApplyRuntimeState): Record<string, string> {
  return {
    ...identityAccountValues(runState),
    [ACCOUNT_FIELD_APPLY_STATUS]: runState.feeWaived ? UMGC_APPLY_APPLIED : UMGC_APPLY_FAILED,
    [ACCOUNT_FIELD_APPLIED_AT_UNIX_MILLI]: String(runState.appliedAtUnixMilli ?? 0),
  };
}

export function persistApply(
  _req: ExecuteNodeRequest,
  resources: RuntimeResourceStore,
): NodeOutcome {
  const binding = runtimeAccount(resources);
  const runState = loadRuntimeState(resources);
  if (!runState.appliedAtUnixMilli || runState.appliedAtUnixMilli <= 0) {
    throw new Error('UMGC 申请完成时间不存在');
  }
  const values = applyAccountValues(runState);
  const proxyBinding = resources.data.proxy;
  if (proxyBinding?.enabled) {
    if (proxyBinding.source) values.lastProxySource = String(proxyBinding.source);
    if (proxyBinding.key) values.lastProxyIdentity = String(proxyBinding.key);
  }
  saveAccountPluginData(binding, values);
  if (!runState.feeWaived) {
    throw new Error(
      'UMGC 申请费未被豁免：门户提示申请费将在两到三个工作日内扣款，账号状态已记为申请失败',
    );
  }
  runtimeLog('info', 'UMGC 申请状态已保存。');
  return successOutcome();
}

export function complete(req: ExecuteNodeRequest): NodeOutcome {
  const resources = RuntimeResourceStore.load();
  const { failed, message } = completionOutcomeForTask(req, resources);
  return completeCleanup(req, resources, failed, message, 'UMGC 申请失败');
}
