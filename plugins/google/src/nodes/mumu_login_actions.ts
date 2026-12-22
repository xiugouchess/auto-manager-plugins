import {
  emulatorFillNode,
  emulatorInputText,
  emulatorKeyEvent,
  emulatorShell,
  emulatorSwipe,
  emulatorTap,
  runtimeNow,
  runtimeSetPhoneVerification,
  runtimeSleep,
} from '@am/compat';
import { DumpUITree, HasAnyText, T2FAErr, type EmulatorUINode, type UIPoint, type UITree } from '../gemini/ui.ts';
import type { EmulatorNode } from '../gemini/frida.ts';
import {
  STATE_DB_PASSWORD,
  STATE_DB_TWO_FACTOR_SECRET,
  STATE_LAST_PLATFORM_PHONE_CODE,
  STATE_TWO_FACTOR_SECRET,
  STATE_VERIFIED_PASSWORD,
  STATE_VERIFIED_TWO_FACTOR_SECRET,
  acquireGoogleSmsPhone,
  acquireLocalTwoFACode,
  appendLog,
  errorMessage,
  googleTwoFASecretsEqual,
  prepareAdditionalGoogleSmsCode,
  reportGoogleSmsUsage,
  setGoogleRuntimeAccountPassword,
  setStateString,
  stateValue,
  waitGoogleSmsCode,
} from '../runtime.ts';
import { GoogleConfirmIdentifierMismatchError } from './account_chooser.ts';
import { isGoogleEmptyIdentifierError } from './fill_identifier.ts';
import { GOOGLE_TWO_FA_STATUS, type GoogleTwoFAResult } from './login_challenge_actions.ts';
import { GOOGLE_LOGIN_PAGE, containsAny, extractGoogleEmails } from './login_page_probe.ts';
import {
  GooglePhoneReplacementError,
  isGooglePhoneRejectedError,
  pollGoogleAccountPhoneCode,
  resolveGoogleRuntimeAccountPhone,
  validateGooglePhoneCodeURL,
} from './phone_verification.ts';
import {
  MUMU_LOGIN_PAGE,
  MUMU_LOGIN_PAGE_POLL_INTERVAL_MS,
  MUMU_LOGIN_PAGE_WAIT_TIMEOUT_MS,
  classifyMuMuLoginPage,
  isMuMuEditNode,
  isMuMuSystemUINode,
  mumuProbeSummary,
  probeMuMuLoginPage,
  waitMuMuLoginPage,
  type MuMuLoginPageProbe,
} from './mumu_login_page.ts';

const GOOGLE_IDENTIFIER_EMPTY_RETRY_LIMIT = 1;
const GOOGLE_TWO_FA_MAX_ATTEMPTS_PER_SECRET = 2;

export const MUMU_NEXT_LABELS = [
  'Next',
  'NEXT',
  'Continue',
  'CONTINUE',
  'Verify',
  'Confirm',
  'Submit',
  '下一步',
  '继续',
  '繼續',
  '验证',
  '驗證',
  '确认',
  '確認',
  '提交',
  '次へ',
  '続行',
  '다음',
  '계속',
];

const MUMU_TRY_ANOTHER_WAY_LABELS = [
  'Try another way',
  'Try another way to sign in',
  'Choose another option',
  'Use another method',
  '试试其他方式',
  '尝试其他方式',
  '選擇其他方式',
  '嘗試其他方式',
  '其他验证方式',
  '其他方式',
  '换一种方式',
  '別の方法を試す',
  '別の方法',
];

const MUMU_AUTHENTICATOR_OPTION_LABELS = [
  'Get a verification code from the Google Authenticator app',
  'Google Authenticator',
  'Authenticator app',
  'Authenticator',
  '从 Google 身份验证器应用获取验证码',
  '从身份验证器应用获取验证码',
  'Google 身份验证器',
  '身份验证器应用',
  '身份验证器',
  '驗證器應用程式',
  '验证器',
  '認証システム アプリ',
];

const MUMU_RECOVERY_EMAIL_OPTION_LABELS = [
  'Confirm your recovery email',
  'Recovery email',
  '确认您的辅助邮箱',
  '确认辅助邮箱',
  '辅助邮箱',
  '備援電子郵件',
  '再設定用のメールアドレス',
];

const MUMU_AGREE_LABELS = ['I agree', 'I AGREE', 'AGREE', 'Agree', 'Accept', 'ACCEPT', '我同意', '同意', '接受'];
const MUMU_MORE_LABELS = ['More', 'MORE', '更多', '向下滚动'];
const MUMU_SKIP_LABELS = [
  'Skip',
  'SKIP',
  'Not now',
  'NOT NOW',
  'No thanks',
  'No, thanks',
  'Later',
  'Cancel',
  '跳过',
  '略過',
  '以后再说',
  '以後再說',
  '暂不',
  '暫不',
  '不用了',
  '稍后',
  '稍後',
  '取消',
];
const MUMU_CONFIRM_DISMISS_LABELS = [
  'Not now',
  'Skip',
  'Done',
  'Confirm',
  'Got it',
  'OK',
  'No thanks',
  'No, thanks',
  '以后再说',
  '跳过',
  '完成',
  '确认',
  '知道了',
  '确定',
  '不用了',
];
const MUMU_CHOOSER_OTHER_LABELS = [
  'Use another account',
  'Add another account',
  'Add account',
  '使用其他账号',
  '使用其他帐号',
  '添加其他账号',
  '添加账号',
  '添加账户',
  '使用其他帳戶',
];
const MUMU_PHONE_REJECTED_HINTS = [
  'this phone number cannot be used',
  'cannot be used for verification',
  'has been used too many times',
  'invalid phone number',
  'enter a valid phone number',
  'try a different number',
  '此电话号码无法用于进行验证',
  '此电话号码的使用次数过多',
  '电话号码无效',
  '请输入有效的电话号码',
  '请尝试其他号码',
];

function mumuNodePoint(n: EmulatorUINode): UIPoint {
  if (n.clickX > 0 || n.clickY > 0) return { x: n.clickX, y: n.clickY };
  return { x: n.centerX, y: n.centerY };
}

function mumuNodeLabelCandidates(n: EmulatorUINode): string[] {
  const out: string[] = [];
  const t = n.text.trim();
  const d = n.contentDesc.trim();
  if (t) out.push(t);
  if (d && d !== t) out.push(d);
  return out;
}

function mumuIsButtonLike(n: EmulatorUINode): boolean {
  return n.clickable || n.className.trim().toLowerCase().includes('button');
}

export function mumuFindButtonCenter(
  tree: UITree,
  exactLabels: string[],
  containsLabels: string[] | null,
): { pt: UIPoint; label: string; ok: boolean } {
  if (tree.empty()) return { pt: { x: 0, y: 0 }, label: '', ok: false };

  const findExact = (requireClickable: boolean): { pt: UIPoint; label: string; ok: boolean } | null => {
    for (const want of exactLabels) {
      const lw = want.trim().toLowerCase();
      if (!lw) continue;
      for (const n of tree.nodes) {
        if (!n.enabled) continue;
        if (requireClickable && !mumuIsButtonLike(n)) continue;
        for (const lbl of mumuNodeLabelCandidates(n)) {
          if (lbl.toLowerCase() === lw) {
            return { pt: mumuNodePoint(n), label: lbl, ok: true };
          }
        }
      }
    }
    return null;
  };

  const e1 = findExact(true) ?? findExact(false);
  if (e1) return e1;

  if (!containsLabels || containsLabels.length === 0) {
    return { pt: { x: 0, y: 0 }, label: '', ok: false };
  }
  const findContains = (requireClickable: boolean): { pt: UIPoint; label: string; ok: boolean } | null => {
    for (const want of containsLabels) {
      const lw = want.trim().toLowerCase();
      if (!lw) continue;
      for (const n of tree.nodes) {
        if (!n.enabled) continue;
        if (requireClickable && !mumuIsButtonLike(n)) continue;
        for (const lbl of mumuNodeLabelCandidates(n)) {
          if (lbl.toLowerCase().includes(lw)) {
            return { pt: mumuNodePoint(n), label: lbl, ok: true };
          }
        }
      }
    }
    return null;
  };

  return findContains(true) ?? findContains(false) ?? { pt: { x: 0, y: 0 }, label: '', ok: false };
}

function mumuSwipeDown(node: EmulatorNode): void {
  try {
    emulatorSwipe(node, 360, 960, 360, 320, 300);
  } catch {
    // ignore swipe errors
  }
}

export function mumuTapButtonWithScroll(
  node: EmulatorNode,
  initialTree: UITree | null,
  exactLabels: string[],
  containsLabels: string[] | null,
  maxSwipes: number,
): { label: string; ok: boolean } {
  let tree = initialTree && !initialTree.empty() ? initialTree : DumpUITree(node);
  for (let swipe = 0; swipe <= maxSwipes; swipe++) {
    const found = mumuFindButtonCenter(tree, exactLabels, containsLabels);
    if (found.ok) {
      try {
        emulatorTap(node, found.pt.x, found.pt.y);
        return { label: found.label, ok: true };
      } catch {
        // retry on next swipe if tap failed
      }
    }
    if (swipe === maxSwipes) break;
    mumuSwipeDown(node);
    runtimeSleep(250);
    tree = DumpUITree(node);
  }
  return { label: '', ok: false };
}

export function mumuLaunchAddGoogleAccount(node: EmulatorNode): void {
  try {
    emulatorShell(node, 'am start -a android.settings.ADD_ACCOUNT_SETTINGS --esa account_types com.google');
  } catch (err) {
    throw new Error(`拉起系统添加 Google 账号页失败: ${errorMessage(err)}`);
  }
}

function mumuIsPureASCII(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) return false;
  }
  return true;
}

function mumuEditNeedsClear(edit: EmulatorUINode, forceClear: boolean): number {
  const txt = edit.text.trim();
  const hint = edit.hint.trim();
  if (!forceClear && (!txt || txt === hint)) return 0;
  let n = Array.from(txt).length;
  if (n < 16) n = 16;
  if (n > 48) n = 48;
  return n;
}

function mumuFindMatchingEditNode(tree: UITree, target: EmulatorUINode): EmulatorUINode | null {
  const wantID = target.resourceId.trim().toLowerCase();
  if (wantID) {
    for (const n of tree.nodes) {
      if (isMuMuSystemUINode(n) || !isMuMuEditNode(n) || !n.enabled) continue;
      if (n.resourceId.trim().toLowerCase() === wantID) return n;
    }
  }
  for (const n of tree.nodes) {
    if (isMuMuSystemUINode(n) || !isMuMuEditNode(n) || !n.enabled) continue;
    if (n.password === target.password) return n;
  }
  return null;
}

function mumuEditTextMatches(cur: EmulatorUINode, want: string): boolean {
  const got = cur.text.trim();
  const cleanWant = want.trim();
  if (!got || got === cur.hint.trim()) return false;
  if (got.toLowerCase() === cleanWant.toLowerCase()) return true;
  const norm = (s: string): string => s.replace(/[^0-9+]/g, '');
  const strippedWant = cleanWant.replace(/[ -]/g, '');
  const nw = norm(cleanWant);
  if (nw.length >= 6 && nw.length === strippedWant.length) {
    return norm(got) === nw;
  }
  return false;
}

export function mumuFillEditAndSubmit(
  node: EmulatorNode,
  tree: UITree,
  edit: EmulatorUINode,
  rawValue: string,
  forceClear: boolean,
  clickNext: boolean,
): void {
  const value = rawValue.trim();
  if (!value) throw new Error('填写内容为空');

  let curEdit = edit;
  let center: UIPoint = { x: curEdit.centerX, y: curEdit.centerY };
  const nextFound = clickNext ? mumuFindButtonCenter(tree, MUMU_NEXT_LABELS, null) : { ok: false, pt: { x: 0, y: 0 } };
  const nextPtr = nextFound.ok ? nextFound.pt : null;

  const resID = curEdit.resourceId.trim();
  const sel: Record<string, unknown> = resID ? { resourceId: resID } : { className: curEdit.className };

  let filledOK = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    const useFillNode = attempt === 0 || !mumuIsPureASCII(value);
    let fillErr: unknown = null;
    if (useFillNode) {
      try {
        emulatorFillNode(node, sel, value, 5000);
      } catch (err) {
        fillErr = err;
      }
    }
    if (!useFillNode || fillErr) {
      if (!mumuIsPureASCII(value) && fillErr) {
        throw fillErr;
      }
      emulatorTap(node, center.x, center.y);
      runtimeSleep(350);
      const clearCount = mumuEditNeedsClear(curEdit, forceClear || attempt > 0);
      if (clearCount > 0) {
        const dels = Array(clearCount).fill('67').join(' ');
        try {
          emulatorShell(node, `input keyevent 123; input keyevent ${dels}`);
        } catch {
          // best effort
        }
        runtimeSleep(120);
      }
      emulatorInputText(node, value);
    }

    if (curEdit.password) {
      filledOK = true;
      break;
    }
    runtimeSleep(180);
    const checkTree = DumpUITree(node);
    const found = mumuFindMatchingEditNode(checkTree, curEdit);
    if (!found) {
      filledOK = true;
      break;
    }
    curEdit = found;
    center = { x: found.centerX, y: found.centerY };
    if (mumuEditTextMatches(found, value)) {
      filledOK = true;
      break;
    }
  }

  if (!filledOK) {
    throw new Error('模拟器输入框回读校验未通过，未能完整写入目标内容');
  }

  if (clickNext) {
    runtimeSleep(120);
    if (nextPtr) {
      try {
        emulatorTap(node, nextPtr.x, nextPtr.y);
        return;
      } catch {
        // fallback below
      }
    }
    if (!mumuTapButtonWithScroll(node, null, MUMU_NEXT_LABELS, null, 1).ok) {
      try {
        emulatorKeyEvent(node, 66);
      } catch {
        // ignore
      }
    }
  }
}

function waitMuMuIdentifierTransition(node: EmulatorNode, email: string): { probe: MuMuLoginPageProbe; page: string } {
  const deadline = runtimeNow().unixMs + MUMU_LOGIN_PAGE_WAIT_TIMEOUT_MS;
  const submittedAt = runtimeNow().unixMs;
  let lastProbe: MuMuLoginPageProbe | null = null;
  let lastPage = '';
  let retappedNext = false;

  while (true) {
    const probe = probeMuMuLoginPage(node, email);
    const page = classifyMuMuLoginPage(probe);
    lastProbe = probe;
    lastPage = page;

    if (
      page !== GOOGLE_LOGIN_PAGE.IDENTIFIER &&
      page !== MUMU_LOGIN_PAGE.CHECKING_INFO &&
      page !== GOOGLE_LOGIN_PAGE.UNKNOWN
    ) {
      return { probe, page };
    }
    if (
      page === GOOGLE_LOGIN_PAGE.IDENTIFIER &&
      isGoogleEmptyIdentifierError(probe.joinedText) &&
      runtimeNow().unixMs - submittedAt >= 1200
    ) {
      return { probe, page };
    }
    if (
      page === GOOGLE_LOGIN_PAGE.IDENTIFIER &&
      !probe.loadingSpinner &&
      !retappedNext &&
      runtimeNow().unixMs - submittedAt >= 4000
    ) {
      retappedNext = true;
      if (!mumuTapButtonWithScroll(node, probe.tree, MUMU_NEXT_LABELS, null, 0).ok) {
        try {
          emulatorKeyEvent(node, 4);
        } catch {
          // ignore
        }
        runtimeSleep(250);
        mumuTapButtonWithScroll(node, null, MUMU_NEXT_LABELS, null, 1);
      }
    }
    if (runtimeNow().unixMs >= deadline) {
      return { probe: lastProbe, page: lastPage };
    }
    runtimeSleep(MUMU_LOGIN_PAGE_POLL_INTERVAL_MS);
  }
}

export function mumuSubmitIdentifier(node: EmulatorNode, email: string): { probe: MuMuLoginPageProbe; page: string } {
  for (let attempt = 0; attempt <= GOOGLE_IDENTIFIER_EMPTY_RETRY_LIMIT; attempt++) {
    const { probe, page } = waitMuMuLoginPage(node, email, 12_000);
    if (page !== GOOGLE_LOGIN_PAGE.IDENTIFIER) {
      return { probe, page };
    }
    if (!probe.nonPasswordEdit) {
      throw new Error(`找不到 Google 账号输入框: ${mumuProbeSummary(probe)}`);
    }
    try {
      mumuFillEditAndSubmit(node, probe.tree, probe.nonPasswordEdit, email, attempt > 0, true);
    } catch (err) {
      throw new Error(`填写 Google 账号失败: ${errorMessage(err)}`);
    }
    if (attempt === 0) {
      appendLog('info', '模拟器已填写 Google 账号并点击下一步。');
    }

    const next = waitMuMuIdentifierTransition(node, email);
    if (
      next.page === GOOGLE_LOGIN_PAGE.IDENTIFIER &&
      isGoogleEmptyIdentifierError(next.probe.joinedText) &&
      attempt < GOOGLE_IDENTIFIER_EMPTY_RETRY_LIMIT
    ) {
      appendLog('warn', '模拟器账号输入框提交为空，重新填写并提交。');
      continue;
    }
    return next;
  }
  throw new Error('提交 Google 账号后仍停留在账号输入页面');
}

function mumuSubmitPasswordOnce(
  node: EmulatorNode,
  email: string,
  password: string,
  forceClear: boolean,
): { probe: MuMuLoginPageProbe; page: string } {
  const probe = probeMuMuLoginPage(node, email);
  const edit = probe.passwordNode ?? probe.nonPasswordEdit;
  if (!edit) {
    throw new Error(`找不到 Google 密码输入框: ${mumuProbeSummary(probe)}`);
  }
  try {
    mumuFillEditAndSubmit(node, probe.tree, edit, password, forceClear, true);
  } catch (err) {
    throw new Error(`填写 Google 密码失败: ${errorMessage(err)}`);
  }
  appendLog('info', '模拟器已填写 Google 密码并点击下一步。');

  const deadline = runtimeNow().unixMs + MUMU_LOGIN_PAGE_WAIT_TIMEOUT_MS;
  const submittedAt = runtimeNow().unixMs;
  let retappedNext = false;
  let lastProbe: MuMuLoginPageProbe = probe;
  let lastPage = classifyMuMuLoginPage(probe);

  while (true) {
    const cur = probeMuMuLoginPage(node, email);
    const curPage = classifyMuMuLoginPage(cur);
    lastProbe = cur;
    lastPage = curPage;

    if (curPage === GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED) {
      if (forceClear && runtimeNow().unixMs - submittedAt < 1500) {
        runtimeSleep(MUMU_LOGIN_PAGE_POLL_INTERVAL_MS);
        continue;
      }
      return { probe: cur, page: curPage };
    }
    if (
      curPage !== GOOGLE_LOGIN_PAGE.PASSWORD &&
      curPage !== MUMU_LOGIN_PAGE.CHECKING_INFO &&
      curPage !== GOOGLE_LOGIN_PAGE.UNKNOWN
    ) {
      return { probe: cur, page: curPage };
    }
    if (
      curPage === GOOGLE_LOGIN_PAGE.PASSWORD &&
      !cur.loadingSpinner &&
      !retappedNext &&
      runtimeNow().unixMs - submittedAt >= 4000
    ) {
      retappedNext = true;
      if (!mumuTapButtonWithScroll(node, cur.tree, MUMU_NEXT_LABELS, null, 0).ok) {
        try {
          emulatorKeyEvent(node, 4);
        } catch {
          // ignore
        }
        runtimeSleep(250);
        mumuTapButtonWithScroll(node, null, MUMU_NEXT_LABELS, null, 1);
      }
    }
    if (runtimeNow().unixMs >= deadline) {
      return { probe: lastProbe, page: lastPage };
    }
    runtimeSleep(MUMU_LOGIN_PAGE_POLL_INTERVAL_MS);
  }
}

export function mumuSubmitPasswordWithFallback(
  node: EmulatorNode,
  email: string,
  rawPrimaryPassword: string,
): { probe: MuMuLoginPageProbe; page: string } {
  const primaryPassword = rawPrimaryPassword.trim();
  let res = mumuSubmitPasswordOnce(node, email, primaryPassword, false);
  if (res.page === GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED || res.page === GOOGLE_LOGIN_PAGE.PASSWORD) {
    const fallbackPassword = stateValue(STATE_DB_PASSWORD);
    if (fallbackPassword && fallbackPassword !== primaryPassword) {
      appendLog('warn', '任务配置的 Google 密码验证失败，尝试使用账号池已有密码重试。');
      res = mumuSubmitPasswordOnce(node, email, fallbackPassword, true);
      if (
        res.page !== GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED &&
        res.page !== GOOGLE_LOGIN_PAGE.PASSWORD &&
        res.page !== GOOGLE_LOGIN_PAGE.IDENTIFIER
      ) {
        try {
          setGoogleRuntimeAccountPassword(fallbackPassword);
        } catch {
          // best effort
        }
        setStateString(STATE_VERIFIED_PASSWORD, fallbackPassword);
        appendLog('info', '已使用账号池已有密码通过模拟器验证。');
      }
      return res;
    }
    return res;
  }
  if (res.page !== GOOGLE_LOGIN_PAGE.IDENTIFIER && primaryPassword) {
    setStateString(STATE_VERIFIED_PASSWORD, primaryPassword);
  }
  return res;
}

export function mumuSubmitTOTPCode(
  node: EmulatorNode,
  email: string,
  code: string,
  forceClear: boolean,
): { rejected: boolean; errMsg: string } {
  const probe = probeMuMuLoginPage(node, email);
  if (!probe.nonPasswordEdit) {
    throw new Error(`找不到 Google 2FA 验证码输入框: ${mumuProbeSummary(probe)}`);
  }
  try {
    mumuFillEditAndSubmit(node, probe.tree, probe.nonPasswordEdit, code, forceClear, true);
  } catch (err) {
    throw new Error(`填写 Google 2FA 验证码失败: ${errorMessage(err)}`);
  }
  const submittedAt = runtimeNow().unixMs;
  const deadline = submittedAt + 15_000;
  while (runtimeNow().unixMs < deadline) {
    const cur = probeMuMuLoginPage(node, email);
    const curPage = classifyMuMuLoginPage(cur);
    if (
      curPage !== GOOGLE_LOGIN_PAGE.TWO_FA &&
      curPage !== MUMU_LOGIN_PAGE.CHECKING_INFO &&
      curPage !== GOOGLE_LOGIN_PAGE.UNKNOWN
    ) {
      return { rejected: false, errMsg: '' };
    }
    if (curPage === GOOGLE_LOGIN_PAGE.TWO_FA && HasAnyText(cur.texts, T2FAErr)) {
      if (forceClear && runtimeNow().unixMs - submittedAt < 1500) {
        runtimeSleep(MUMU_LOGIN_PAGE_POLL_INTERVAL_MS);
        continue;
      }
      return { rejected: true, errMsg: 'Google 2FA 验证码被拒绝' };
    }
    runtimeSleep(MUMU_LOGIN_PAGE_POLL_INTERVAL_MS);
  }
  throw new Error('提交 Google 2FA 验证码后页面未跳转');
}

function mumuTryTwoFAOnce(
  node: EmulatorNode,
  email: string,
  secret: string,
  forceClear: boolean,
): { status: string; reason: string } {
  const cleanSecret = secret.trim();
  if (!cleanSecret) {
    return { status: GOOGLE_TWO_FA_STATUS.UNAVAILABLE, reason: 'Google 账号未配置本地 2FA 密钥' };
  }
  let code = '';
  try {
    code = acquireLocalTwoFACode(cleanSecret).code.trim();
  } catch (err) {
    return { status: GOOGLE_TWO_FA_STATUS.ERROR, reason: `获取 Google 2FA 验证码失败: ${errorMessage(err)}` };
  }
  if (!code) {
    return { status: GOOGLE_TWO_FA_STATUS.UNAVAILABLE, reason: '2FA 返回空验证码' };
  }
  try {
    const submitRes = mumuSubmitTOTPCode(node, email, code, forceClear);
    if (submitRes.rejected) {
      return { status: GOOGLE_TWO_FA_STATUS.REJECTED, reason: submitRes.errMsg || '2FA 验证码错误' };
    }
    return { status: GOOGLE_TWO_FA_STATUS.SUBMITTED, reason: 'secret' };
  } catch (err) {
    return { status: GOOGLE_TWO_FA_STATUS.ERROR, reason: errorMessage(err) };
  }
}

function mumuTryTwoFAWithSecretAttempts(
  node: EmulatorNode,
  email: string,
  secret: string,
  maxAttempts: number,
): { status: string; reason: string } {
  const attempts = maxAttempts > 0 ? maxAttempts : 1;
  let lastReason = '';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const res = mumuTryTwoFAOnce(node, email, secret, attempt > 1);
    if (res.status === GOOGLE_TWO_FA_STATUS.SUBMITTED) {
      return res;
    }
    lastReason = res.reason;
    if (res.status !== GOOGLE_TWO_FA_STATUS.REJECTED) {
      return res;
    }
    if (attempt < attempts) {
      appendLog('warn', `模拟器 Google 2FA 验证码第 ${attempt} 次验证被拒绝（${res.reason}），等待重试。`);
    }
  }
  return { status: GOOGLE_TWO_FA_STATUS.REJECTED, reason: lastReason };
}

export function mumuTryTwoFA(node: EmulatorNode, email: string): GoogleTwoFAResult {
  const primarySecret = stateValue(STATE_TWO_FACTOR_SECRET);
  const res = mumuTryTwoFAWithSecretAttempts(node, email, primarySecret, GOOGLE_TWO_FA_MAX_ATTEMPTS_PER_SECRET);
  if (res.status === GOOGLE_TWO_FA_STATUS.SUBMITTED) {
    if (primarySecret) setStateString(STATE_VERIFIED_TWO_FACTOR_SECRET, primarySecret);
    return { status: GOOGLE_TWO_FA_STATUS.SUBMITTED, reason: res.reason };
  }
  if (res.status === GOOGLE_TWO_FA_STATUS.REJECTED) {
    const fallbackSecret = stateValue(STATE_DB_TWO_FACTOR_SECRET);
    if (fallbackSecret && !googleTwoFASecretsEqual(fallbackSecret, primarySecret)) {
      appendLog('warn', '任务配置的 Google 2FA 验证码连续验证失败，尝试使用账号池已有 2FA 密钥重试。');
      const fb = mumuTryTwoFAWithSecretAttempts(node, email, fallbackSecret, GOOGLE_TWO_FA_MAX_ATTEMPTS_PER_SECRET);
      if (fb.status === GOOGLE_TWO_FA_STATUS.SUBMITTED) {
        setStateString(STATE_TWO_FACTOR_SECRET, fallbackSecret);
        setStateString(STATE_VERIFIED_TWO_FACTOR_SECRET, fallbackSecret);
        appendLog('info', '已使用账号池已有 2FA 密钥通过模拟器验证。');
        return { status: GOOGLE_TWO_FA_STATUS.SUBMITTED, reason: fb.reason };
      }
      const fbReason = fb.reason.trim() || res.reason;
      if (fb.status === GOOGLE_TWO_FA_STATUS.ERROR) {
        return { status: GOOGLE_TWO_FA_STATUS.ERROR, reason: fbReason };
      }
      return { status: GOOGLE_TWO_FA_STATUS.REJECTED, reason: fbReason };
    }
  }
  return res;
}

export function mumuSubmitRecoveryEmail(node: EmulatorNode, targetEmail: string, recoveryEmail: string): void {
  const probe = probeMuMuLoginPage(node, targetEmail);
  if (!probe.nonPasswordEdit) {
    throw new Error(`找不到 Google 辅助邮箱输入框: ${mumuProbeSummary(probe)}`);
  }
  try {
    mumuFillEditAndSubmit(node, probe.tree, probe.nonPasswordEdit, recoveryEmail, false, true);
  } catch (err) {
    throw new Error(`填写 Google 辅助邮箱失败: ${errorMessage(err)}`);
  }
  waitMuMuLoginPage(node, targetEmail, 15_000, GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL);
}

function mumuTrySwitchChallengeOption(
  node: EmulatorNode,
  targetEmail: string,
  currentPage: string,
  optionLabels: string[],
  targetPage: string,
): boolean {
  if (currentPage !== GOOGLE_LOGIN_PAGE.SELECTION) {
    if (!mumuTapButtonWithScroll(node, null, MUMU_TRY_ANOTHER_WAY_LABELS, MUMU_TRY_ANOTHER_WAY_LABELS, 2).ok) {
      return false;
    }
    const { probe, page: nextPage } = waitMuMuLoginPage(node, targetEmail, 12_000, currentPage);
    if (nextPage === targetPage) return true;
    if (nextPage !== GOOGLE_LOGIN_PAGE.SELECTION) {
      if (mumuTapButtonWithScroll(node, probe.tree, optionLabels, optionLabels, 1).ok) {
        waitMuMuLoginPage(node, targetEmail, 12_000, nextPage);
        return true;
      }
      return false;
    }
  }
  if (!mumuTapButtonWithScroll(node, null, optionLabels, optionLabels, 2).ok) {
    return false;
  }
  waitMuMuLoginPage(node, targetEmail, 12_000, GOOGLE_LOGIN_PAGE.SELECTION);
  return true;
}

export function mumuTrySelectAuthenticator(node: EmulatorNode, targetEmail: string, currentPage: string): boolean {
  return mumuTrySwitchChallengeOption(
    node,
    targetEmail,
    currentPage,
    MUMU_AUTHENTICATOR_OPTION_LABELS,
    GOOGLE_LOGIN_PAGE.TWO_FA,
  );
}

export function mumuTrySelectRecoveryEmail(node: EmulatorNode, targetEmail: string, currentPage: string): boolean {
  return mumuTrySwitchChallengeOption(
    node,
    targetEmail,
    currentPage,
    MUMU_RECOVERY_EMAIL_OPTION_LABELS,
    GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL,
  );
}

export function mumuDismissInterstitial(
  node: EmulatorNode,
  probe: MuMuLoginPageProbe,
  page: string,
): { label: string; ok: boolean } {
  switch (page) {
    case MUMU_LOGIN_PAGE.TERMS:
      return mumuTapButtonWithScroll(node, probe.tree, MUMU_AGREE_LABELS, null, 2);
    case MUMU_LOGIN_PAGE.GOOGLE_SERVICES: {
      const acceptDirect = mumuTapButtonWithScroll(
        node,
        probe.tree,
        ['Accept', 'ACCEPT', '接受', 'I agree', '我同意'],
        null,
        0,
      );
      if (acceptDirect.ok) return acceptDirect;
      const more = mumuTapButtonWithScroll(node, probe.tree, MUMU_MORE_LABELS, null, 0);
      if (more.ok) {
        runtimeSleep(250);
        const acceptAfter = mumuTapButtonWithScroll(
          node,
          null,
          ['Accept', 'ACCEPT', '接受', 'I agree', '我同意'],
          null,
          2,
        );
        if (acceptAfter.ok) {
          return { label: `${more.label} -> ${acceptAfter.label}`, ok: true };
        }
        return more;
      }
      return mumuTapButtonWithScroll(node, probe.tree, ['Accept', 'ACCEPT', '接受', 'More', '更多'], null, 3);
    }
    case MUMU_LOGIN_PAGE.ADD_PHONE_PROMPT:
    case GOOGLE_LOGIN_PAGE.PASSKEY_ENROLLMENT:
    case GOOGLE_LOGIN_PAGE.HOME_ADDRESS:
    case GOOGLE_LOGIN_PAGE.PROFILE_PICTURE:
    case GOOGLE_LOGIN_PAGE.SELFIE_PRECOLLECTION:
      return mumuTapButtonWithScroll(node, probe.tree, MUMU_SKIP_LABELS, null, 2);
    case GOOGLE_LOGIN_PAGE.RECOVERY_OPTIONS:
    case MUMU_LOGIN_PAGE.POST_LOGIN_PROMPT:
      return mumuTapButtonWithScroll(node, probe.tree, MUMU_CONFIRM_DISMISS_LABELS, null, 2);
    default:
      return { label: '', ok: false };
  }
}

export function mumuHandleChooseAccount(node: EmulatorNode, probe: MuMuLoginPageProbe, targetEmail: string): void {
  if (targetEmail) {
    const matched = mumuTapButtonWithScroll(node, probe.tree, [targetEmail], [targetEmail], 1);
    if (matched.ok) {
      appendLog('info', `模拟器账号选择器已选择目标账号：${matched.label}`);
      return;
    }
  }
  const other = mumuTapButtonWithScroll(node, probe.tree, MUMU_CHOOSER_OTHER_LABELS, MUMU_CHOOSER_OTHER_LABELS, 2);
  if (other.ok) {
    appendLog('info', `模拟器账号选择器已点击：${other.label}`);
    return;
  }
  throw new Error(`模拟器账号选择器找不到目标账号或「使用其他账号」按钮: ${mumuProbeSummary(probe)}`);
}

export function mumuHandleConfirmIdentifier(node: EmulatorNode, probe: MuMuLoginPageProbe, targetEmail: string): void {
  const emails = extractGoogleEmails(probe.joinedText);
  if (emails.length === 1 && emails[0].toLowerCase() !== targetEmail.trim().toLowerCase()) {
    throw new GoogleConfirmIdentifierMismatchError(
      `页面账号 ${emails[0]} 与目标账号 ${targetEmail} 不一致`,
    );
  }
  if (!mumuTapButtonWithScroll(node, probe.tree, MUMU_NEXT_LABELS, null, 1).ok) {
    throw new Error(`模拟器账号确认页找不到下一步按钮: ${mumuProbeSummary(probe)}`);
  }
}

function mumuSubmitPhoneNumberAndWaitCode(
  node: EmulatorNode,
  targetEmail: string,
  phoneNumber: string,
): boolean {
  const probe = probeMuMuLoginPage(node, targetEmail);
  if (!probe.nonPasswordEdit) {
    throw new Error(`找不到 Google 手机号输入框: ${mumuProbeSummary(probe)}`);
  }
  try {
    mumuFillEditAndSubmit(node, probe.tree, probe.nonPasswordEdit, phoneNumber, true, true);
  } catch (err) {
    throw new Error(`填写 Google 验证手机号失败: ${errorMessage(err)}`);
  }
  const { probe: nextProbe, page: nextPage } = waitMuMuLoginPage(
    node,
    targetEmail,
    20_000,
    GOOGLE_LOGIN_PAGE.NEW_PHONE,
  );
  if (nextPage === GOOGLE_LOGIN_PAGE.PHONE_RATE_LIMITED) {
    throw new Error(`Google 手机验证触发限流: ${mumuProbeSummary(nextProbe)}`);
  }
  if (containsAny(nextProbe.joinedText, ...MUMU_PHONE_REJECTED_HINTS)) {
    throw new GooglePhoneReplacementError(`Google 拒绝当前手机号: ${mumuProbeSummary(nextProbe)}`);
  }
  if (nextPage === GOOGLE_LOGIN_PAGE.BOUND_PHONE || nextProbe.codeInput) {
    return true;
  }
  if (nextPage === GOOGLE_LOGIN_PAGE.NEW_PHONE) {
    throw new GooglePhoneReplacementError('提交手机号后仍停留在手机号输入页');
  }
  return false;
}

function mumuSubmitPhoneCode(node: EmulatorNode, targetEmail: string, code: string): void {
  const probe = probeMuMuLoginPage(node, targetEmail);
  if (!probe.nonPasswordEdit) {
    throw new Error(`找不到 Google 短信验证码输入框: ${mumuProbeSummary(probe)}`);
  }
  try {
    mumuFillEditAndSubmit(node, probe.tree, probe.nonPasswordEdit, code, true, true);
  } catch (err) {
    throw new Error(`填写 Google 短信验证码失败: ${errorMessage(err)}`);
  }
  const { probe: nextProbe, page: nextPage } = waitMuMuLoginPage(
    node,
    targetEmail,
    20_000,
    GOOGLE_LOGIN_PAGE.BOUND_PHONE,
  );
  if (HasAnyText(nextProbe.texts, T2FAErr) || nextPage === GOOGLE_LOGIN_PAGE.BOUND_PHONE) {
    throw new Error(`Google 短信验证码校验未通过: ${mumuProbeSummary(nextProbe)}`);
  }
}

function mumuVerifyPhoneViaURL(
  node: EmulatorNode,
  targetEmail: string,
  phoneNumber: string,
  phoneCodeURL: string,
): void {
  try {
    runtimeSetPhoneVerification(phoneNumber, '');
  } catch {
    // optional
  }
  const codeRequired = mumuSubmitPhoneNumberAndWaitCode(node, targetEmail, phoneNumber);
  if (!codeRequired) return;
  const excludeCode = stateValue(STATE_LAST_PLATFORM_PHONE_CODE);
  const code = pollGoogleAccountPhoneCode(phoneCodeURL, excludeCode);
  try {
    runtimeSetPhoneVerification(phoneNumber, code);
  } catch {
    // optional
  }
  mumuSubmitPhoneCode(node, targetEmail, code);
  setStateString(STATE_LAST_PLATFORM_PHONE_CODE, code);
}

function mumuVerifyPhoneViaSMSRuntime(node: EmulatorNode, targetEmail: string): boolean {
  for (let attempt = 0; attempt < 3; attempt++) {
    const lease = acquireGoogleSmsPhone();
    const leaseId = String(lease.leaseId ?? lease.id ?? '').trim();
    const phoneNumber = String(lease.phoneNumber ?? '').trim();
    if (!phoneNumber) {
      try {
        reportGoogleSmsUsage('failure', leaseId);
      } catch {
        // ignore
      }
      throw new Error('短信服务返回的 Google 验证手机号为空');
    }
    try {
      runtimeSetPhoneVerification(phoneNumber, '');
    } catch {
      // optional
    }

    let codeRequired = false;
    try {
      codeRequired = mumuSubmitPhoneNumberAndWaitCode(node, targetEmail, phoneNumber);
    } catch (err) {
      const rejected = isGooglePhoneRejectedError(err);
      try {
        reportGoogleSmsUsage(rejected ? 'rejected' : 'failure', leaseId);
      } catch {
        // ignore
      }
      if (rejected && attempt < 2) continue;
      throw err;
    }

    if (!codeRequired) {
      try {
        reportGoogleSmsUsage('success', leaseId);
      } catch {
        // ignore
      }
      return true;
    }

    let code = '';
    try {
      code = String(waitGoogleSmsCode(leaseId).code ?? '').trim();
    } catch (err) {
      try {
        reportGoogleSmsUsage('failure', leaseId);
      } catch {
        // ignore
      }
      throw new Error(`获取 Google 手机验证码失败: ${errorMessage(err)}`);
    }
    if (!code) {
      try {
        reportGoogleSmsUsage('failure', leaseId);
      } catch {
        // ignore
      }
      throw new Error('短信服务返回的 Google 手机验证码为空');
    }
    try {
      runtimeSetPhoneVerification(phoneNumber, code);
    } catch {
      // optional
    }
    try {
      mumuSubmitPhoneCode(node, targetEmail, code);
    } catch (err) {
      try {
        reportGoogleSmsUsage('failure', leaseId);
      } catch {
        // ignore
      }
      throw err;
    }
    try {
      reportGoogleSmsUsage('success', leaseId);
    } catch {
      // ignore
    }
    return true;
  }
  throw new Error('短信接码验证多次更换手机号仍失败');
}

export function mumuVerifyNewPhoneWithPolicy(
  node: EmulatorNode,
  targetEmail: string,
  allowSMSService: boolean,
): boolean {
  const { phoneNumber, phoneCodeURL } = resolveGoogleRuntimeAccountPhone();
  if (phoneNumber && phoneCodeURL) {
    validateGooglePhoneCodeURL(phoneCodeURL);
    appendLog('info', '检测到账号已配置平台手机号与收码地址，优先尝试在模拟器内完成 Google 手机验证。');
    try {
      mumuVerifyPhoneViaURL(node, targetEmail, phoneNumber, phoneCodeURL);
      return true;
    } catch (err) {
      if (!isGooglePhoneRejectedError(err) || !allowSMSService) {
        throw err;
      }
      appendLog('warn', `Google 拒绝平台手机号（${errorMessage(err)}），回退使用短信平台接码验证。`);
    }
  }
  if (!allowSMSService) return false;
  if (!am?.sms) throw new Error('未配置短信能力');
  return mumuVerifyPhoneViaSMSRuntime(node, targetEmail);
}

void prepareAdditionalGoogleSmsCode;
