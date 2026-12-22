import { emulatorCurrentForeground, emulatorShell, runtimeNow, runtimeSleep } from '@am/compat';
import {
  ACCOUNT_RISK_STATUS_FACE_VERIFICATION,
  SIGNAL_IDENTIFIER_REQUIRED,
  SIGNAL_LOGGED_IN,
  SIGNAL_PASSWORD_REQUIRED,
  SIGNAL_TWO_FACTOR_REQUIRED,
} from '../contract.ts';
import { PACKAGE_GMS, PACKAGE_VENDING } from '../gemini/assets.ts';
import { DumpUITree, UITree, type EmulatorUINode } from '../gemini/ui.ts';
import type { EmulatorNode } from '../gemini/frida.ts';
import {
  GOOGLE_ERROR_CODE,
  errorMessage,
  failedOutcome,
  googleErrorWithCode,
  googleFailedOutcome,
} from '../runtime.ts';
import {
  GOOGLE_LOGIN_PAGE,
  containsAny,
  googleLoginPageLabel,
  googlePasswordRejectedText,
} from './login_page_probe.ts';
import type { NodeOutcome } from '@am/sdk';

export const MUMU_LOGIN_PAGE = {
  ADD_ACCOUNT_CHOOSER: 'mumu_add_account_chooser',
  CHECKING_INFO: 'mumu_checking_info',
  TERMS: 'mumu_terms',
  GOOGLE_SERVICES: 'mumu_google_services',
  ADD_PHONE_PROMPT: 'mumu_add_phone_prompt',
  POST_LOGIN_PROMPT: 'mumu_post_login_prompt',
  EXTERNAL_APP: 'mumu_external_app',
} as const;

export const MUMU_LOGIN_PAGE_POLL_INTERVAL_MS = 300;
export const MUMU_LOGIN_PAGE_WAIT_TIMEOUT_MS = 25_000;

const MUMU_DUMPSYS_GOOGLE_ACCT_RE = /Account\s*\{[^}]*name=([^,}\s]+)[^}]*type=com\.google\b/gi;
const GOOGLE_MASKED_PHONE_RE = /(?:\+?\d[\d\s\-]{0,4})?[•*·xX]{2,}[\d\s\-•*·xX]*\d{2,4}/;

export interface MuMuLoginPageProbe {
  foregroundPackage: string;
  foregroundFocus: string;
  packages: string[];
  tree: UITree;
  texts: string[];
  joinedText: string;
  editNodes: EmulatorUINode[];
  passwordNode: EmulatorUINode | null;
  nonPasswordEdit: EmulatorUINode | null;
  identifierInput: boolean;
  passwordInput: boolean;
  totpInput: boolean;
  recoveryEmailInput: boolean;
  codeInput: boolean;
  phoneInput: boolean;
  humanVerification: boolean;
  maskedPhoneText: string;
  loadingSpinner: boolean;
  inAuthFlow: boolean;
  targetAccountPresent: boolean;
  deviceGoogleEmails: string[];
}

export function mumuProbeSummary(p: MuMuLoginPageProbe): string {
  const pkg = p.foregroundPackage.trim() || (p.packages.length > 0 ? p.packages.join(',') : '空');
  const snippet: string[] = [];
  for (const t of p.texts) {
    const clean = t.trim();
    if (!clean) continue;
    snippet.push(clean.length > 36 ? `${clean.slice(0, 36)}…` : clean);
    if (snippet.length >= 8) break;
  }
  return `pkg=${pkg} focus=${JSON.stringify(p.foregroundFocus.trim())} edits=${p.editNodes.length} pw=${p.passwordInput} acct=${p.targetAccountPresent} texts=${JSON.stringify(snippet.join(' | '))}`;
}

export function parseGoogleEmailsFromDumpsysAccount(out: string): string[] {
  const seen = new Set<string>();
  const emails: string[] = [];
  MUMU_DUMPSYS_GOOGLE_ACCT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MUMU_DUMPSYS_GOOGLE_ACCT_RE.exec(String(out ?? ''))) !== null) {
    const email = String(m[1] ?? '').trim().toLowerCase();
    if (!email || seen.has(email)) continue;
    seen.add(email);
    emails.push(email);
  }
  emails.sort();
  return emails;
}

export function queryMuMuDeviceGoogleEmails(node: EmulatorNode): string[] {
  try {
    const out = emulatorShell(node, 'dumpsys account');
    return parseGoogleEmailsFromDumpsysAccount(out);
  } catch {
    return [];
  }
}

export function mumuEmailsContain(emails: string[], target: string): boolean {
  const cleanTarget = String(target ?? '').trim().toLowerCase();
  if (!cleanTarget) return false;
  return emails.some((e) => e.trim().toLowerCase() === cleanTarget);
}

export function isMuMuSystemUINode(n: EmulatorUINode): boolean {
  return n.packageName.trim().toLowerCase() === 'com.android.systemui';
}

function collectMuMuProbeTexts(tree: UITree): string[] {
  if (tree.empty()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw: string): void => {
    const txt = raw.trim();
    if (!txt || seen.has(txt)) return;
    seen.add(txt);
    out.push(txt);
  };
  for (const n of tree.nodes) {
    if (isMuMuSystemUINode(n)) continue;
    add(n.text);
    add(n.contentDesc);
    add(n.hint);
  }
  return out;
}

function isMuMuAuthPackage(pkg: string): boolean {
  const p = pkg.trim().toLowerCase();
  if (!p) return false;
  if (
    p === PACKAGE_GMS ||
    p === 'com.google.android.gms.ui' ||
    p === 'com.android.settings' ||
    p === PACKAGE_VENDING ||
    p === 'com.google.android.gsf' ||
    p === 'com.google.android.setupwizard' ||
    p === 'com.google.android.apps.restore' ||
    p === 'com.android.chrome' ||
    p === 'com.android.webview'
  ) {
    return true;
  }
  return p.startsWith('com.google.android.gms');
}

export function isMuMuEditNode(n: EmulatorUINode): boolean {
  const cls = n.className.trim().toLowerCase();
  return cls.includes('edittext') || cls.includes('autocompletetextview');
}

function isMuMuProgressNode(n: EmulatorUINode): boolean {
  return n.className.trim().toLowerCase().includes('progressbar');
}

function mumuNodeHintBlob(n: EmulatorUINode): string {
  return [n.resourceId, n.text, n.contentDesc, n.hint].join(' ').toLowerCase();
}

export function buildMuMuLoginPageProbe(
  fg: { package?: string; focus?: string },
  tree: UITree,
  deviceEmails: string[],
  targetEmail: string,
): MuMuLoginPageProbe {
  const texts = collectMuMuProbeTexts(tree);
  const joinedText = texts.join('\n').toLowerCase().replace(/\u2019/g, "'");
  const pkgs = tree.packages();

  const probe: MuMuLoginPageProbe = {
    foregroundPackage: String(fg.package ?? '').trim(),
    foregroundFocus: String(fg.focus ?? '').trim(),
    packages: pkgs,
    tree,
    texts,
    joinedText,
    editNodes: [],
    passwordNode: null,
    nonPasswordEdit: null,
    identifierInput: false,
    passwordInput: false,
    totpInput: false,
    recoveryEmailInput: false,
    codeInput: false,
    phoneInput: false,
    humanVerification: false,
    maskedPhoneText: '',
    loadingSpinner: false,
    inAuthFlow: false,
    targetAccountPresent: mumuEmailsContain(deviceEmails, targetEmail),
    deviceGoogleEmails: deviceEmails,
  };

  if (
    isMuMuAuthPackage(probe.foregroundPackage) ||
    containsAny(
      probe.foregroundFocus.toLowerCase(),
      'com.google.android.gms',
      'com.android.settings/.accounts',
      'com.android.settings.accounts',
    )
  ) {
    probe.inAuthFlow = true;
  } else {
    for (const p of pkgs) {
      if (isMuMuAuthPackage(p)) {
        probe.inAuthFlow = true;
        break;
      }
    }
  }

  let hasProgress = false;
  for (const n of tree.nodes) {
    if (isMuMuSystemUINode(n)) continue;
    if (isMuMuProgressNode(n)) hasProgress = true;
    const resID = n.resourceId.trim().toLowerCase();
    const blob = mumuNodeHintBlob(n);
    if (resID.includes('captcha') || resID.includes('recaptcha')) {
      probe.humanVerification = true;
    }
    if (!isMuMuEditNode(n) || !n.enabled) continue;
    probe.editNodes.push(n);

    const isPW =
      n.password ||
      resID.includes('passwd') ||
      resID.includes('password') ||
      containsAny(blob, 'enter your password', '输入您的密码', 'current-password');
    if (isPW) {
      if (!probe.passwordNode) probe.passwordNode = n;
      probe.passwordInput = true;
      continue;
    }
    if (!probe.nonPasswordEdit) probe.nonPasswordEdit = n;
    if (resID.includes('identifierid')) {
      probe.identifierInput = true;
    } else if (resID.includes('totppin')) {
      probe.totpInput = true;
      probe.codeInput = true;
    } else if (resID.includes('knowledge-preregistered-email')) {
      probe.recoveryEmailInput = true;
    } else if (resID.includes('phonenumberid') || resID.includes('phone')) {
      probe.phoneInput = true;
    } else if (resID.includes('idvanyphonepin') || resID.includes('pin') || resID.includes('code')) {
      probe.codeInput = true;
    } else if (resID.includes('captcha') || resID === 'ca') {
      probe.humanVerification = true;
    }
  }

  const maskedMatch = GOOGLE_MASKED_PHONE_RE.exec(joinedText);
  if (maskedMatch?.[0]) {
    probe.maskedPhoneText = maskedMatch[0];
  }

  if (probe.nonPasswordEdit) {
    if (!probe.totpInput && mumuIsTOTPPageText(joinedText)) {
      probe.totpInput = true;
      probe.codeInput = true;
    }
    if (!probe.recoveryEmailInput && mumuIsRecoveryEmailText(joinedText)) {
      probe.recoveryEmailInput = true;
    }
    if (!probe.phoneInput && (mumuIsNewPhoneText(joinedText) || mumuIsOriginalPhoneText(joinedText))) {
      probe.phoneInput = true;
    }
    if (!probe.codeInput && mumuIsCodeEntryText(joinedText)) {
      probe.codeInput = true;
    }
    if (
      !probe.identifierInput &&
      !probe.passwordInput &&
      !probe.totpInput &&
      !probe.recoveryEmailInput &&
      !probe.phoneInput &&
      !probe.codeInput &&
      !probe.humanVerification &&
      mumuIsIdentifierPageText(joinedText)
    ) {
      probe.identifierInput = true;
    }
  }

  if (hasProgress && probe.editNodes.length === 0 && !mumuHasActionButton(texts)) {
    probe.loadingSpinner = true;
  }

  return probe;
}

export function probeMuMuLoginPage(node: EmulatorNode, targetEmail: string): MuMuLoginPageProbe {
  let fg: { package?: string; focus?: string } = {};
  try {
    fg = emulatorCurrentForeground(node);
  } catch {
    fg = {};
  }
  const tree = DumpUITree(node);
  const emails = queryMuMuDeviceGoogleEmails(node);
  return buildMuMuLoginPageProbe(fg, tree, emails, targetEmail);
}

export function waitMuMuLoginPage(
  node: EmulatorNode,
  targetEmail: string,
  timeoutMs = MUMU_LOGIN_PAGE_WAIT_TIMEOUT_MS,
  ...ignorePages: string[]
): { probe: MuMuLoginPageProbe; page: string } {
  const effectiveTimeout = timeoutMs > 0 ? timeoutMs : MUMU_LOGIN_PAGE_WAIT_TIMEOUT_MS;
  const ignore = new Set<string>([GOOGLE_LOGIN_PAGE.UNKNOWN, MUMU_LOGIN_PAGE.CHECKING_INFO]);
  for (const p of ignorePages) {
    if (p) ignore.add(p);
  }

  const deadline = runtimeNow().unixMs + effectiveTimeout;
  let lastProbe: MuMuLoginPageProbe | null = null;
  let lastPage = '';
  while (true) {
    const probe = probeMuMuLoginPage(node, targetEmail);
    const page = classifyMuMuLoginPage(probe);
    lastProbe = probe;
    lastPage = page;
    if (!ignore.has(page)) {
      return { probe, page };
    }
    if (runtimeNow().unixMs >= deadline) {
      return { probe: lastProbe, page: lastPage };
    }
    runtimeSleep(MUMU_LOGIN_PAGE_POLL_INTERVAL_MS);
  }
}

function mumuHasAnyExact(texts: string[], ...keys: string[]): boolean {
  const keySet = new Set(keys.map((k) => k.trim().toLowerCase()).filter(Boolean));
  for (const t of texts) {
    if (keySet.has(t.trim().toLowerCase())) return true;
  }
  return false;
}

function mumuHasSkipButton(texts: string[]): boolean {
  return mumuHasAnyExact(
    texts,
    'skip',
    'not now',
    'no thanks',
    'no, thanks',
    'cancel',
    'later',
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
  );
}

function mumuHasActionButton(texts: string[]): boolean {
  return mumuHasAnyExact(
    texts,
    'next',
    '下一步',
    '继续',
    'continue',
    'i agree',
    '我同意',
    '同意',
    'agree',
    'accept',
    '接受',
    'more',
    '更多',
    'skip',
    '跳过',
    'not now',
    '以后再说',
    'no thanks',
    'no, thanks',
    '不用了',
    'confirm',
    '确认',
    'done',
    '完成',
    'ok',
    '确定',
    'try another way',
    '试试其他方式',
    '尝试其他方式',
  );
}

function mumuIsIdentifierPageText(pageText: string): boolean {
  return containsAny(
    pageText,
    'email or phone',
    'sign in',
    'use your google account',
    'with your google account',
    'forgot email',
    'create account',
    '电子邮件地址或电话号码',
    '电子邮箱或电话号码',
    '邮箱或电话号码',
    '郵箱或電話號碼',
    '電子郵件地址或電話號碼',
    '使用您的 google 账号',
    '使用您的 google 帐号',
    '使用您的 google 帳戶',
    '忘记了邮箱',
    '忘記了電子郵件地址',
    '忘记了电子邮件地址',
    '忘記電子郵件地址',
    '创建账号',
    '建立帳戶',
    'メールアドレスまたは電話番号',
    '이메일 또는 휴대전화',
  );
}

function mumuIsTOTPPageText(pageText: string): boolean {
  return containsAny(
    pageText,
    'enter the code from your authenticator app',
    'get a verification code from the google authenticator app',
    'google authenticator',
    'authenticator app',
    '输入身份验证器应用中的验证码',
    '从 google 身份验证器应用获取验证码',
    '从身份验证器应用获取验证码',
    '身份验证器应用',
    '驗證器應用程式',
    '認証システム アプリ',
  );
}

function mumuIsRecoveryEmailText(pageText: string): boolean {
  return (
    containsAny(
      pageText,
      'confirm your recovery email',
      'enter the recovery email address',
      'enter your recovery email',
      '确认您的辅助邮箱',
      '输入您的辅助邮箱',
      '確認您的備援電子郵件',
      '再設定用のメールアドレスを確認',
    ) && !containsAny(pageText, 'verification code', 'get a code', 'sent a code', '验证码', '驗證碼', '確認コード')
  );
}

function mumuIsOriginalPhoneText(pageText: string): boolean {
  return containsAny(
    pageText,
    'confirm your recovery phone number',
    'confirm the phone number you added to your account',
    'enter the phone number you provided',
    'enter your recovery phone number',
    '确认您的辅助电话号码',
    '确认您添加到账号中的电话号码',
    '输入您提供的电话号码',
    '输入您的辅助电话号码',
    '確認您的備援電話號碼',
    '再設定用の電話番号を確認',
  );
}

function mumuIsBoundPhoneText(pageText: string): boolean {
  return containsAny(
    pageText,
    'code was sent to your phone',
    'code sent to your phone',
    'verification code was just sent to',
    'will send a verification code to',
    'sent a verification code to',
    'text message to',
    'send a text message',
    'get a verification code at',
    'get a verification code sent to',
    'phone number ending in',
    '验证码已发送到您的手机',
    '已向以下号码发送验证码',
    '短信发送至',
    '向您的手机发送短信',
    '获取验证码，发送至',
    '末尾为',
  );
}

function mumuIsNewPhoneText(pageText: string): boolean {
  return containsAny(
    pageText,
    'enter a phone number to get a verification code',
    'enter a phone number to get a text message with a verification code',
    'enter a phone number to get a code',
    'verify your phone number',
    'provide a phone number to continue',
    '输入电话号码以接收验证码',
    '输入手机号码以接收验证码',
    '验证您的电话号码',
    '通过电话号码验证',
    '電話番号を確認',
  );
}

function mumuIsCodeEntryText(pageText: string): boolean {
  return containsAny(
    pageText,
    'enter code',
    'enter the code',
    'verification code',
    '输入验证码',
    '輸入驗證碼',
    '输入代码',
    'g-',
  );
}

function mumuIsPhoneRateLimitedText(pageText: string): boolean {
  return containsAny(
    pageText,
    'too many failed attempts',
    'unavailable because of too many failed attempts',
    'this phone number cannot be used for verification',
    'this phone number has been used too many times',
    'there was a problem verifying your phone number',
    '失败次数过多',
    '尝试次数过多',
    '此电话号码无法用于进行验证',
    '此电话号码的使用次数过多',
    '此電話號碼無法用於驗證',
  );
}

function mumuIsTermsInterstitial(probe: MuMuLoginPageProbe): boolean {
  if (probe.editNodes.length > 0) return false;
  if (!mumuHasAnyExact(probe.texts, 'i agree', 'agree', '我同意', '同意')) return false;
  return containsAny(
    probe.joinedText,
    'terms of service',
    'privacy policy',
    'by continuing, you agree',
    'google terms',
    'welcome',
    '服务条款',
    '服務條款',
    '隐私权政策',
    '隱私權政策',
    '继续即表示您同意',
    '欢迎',
    '歡迎',
  );
}

function mumuIsGoogleServicesInterstitial(probe: MuMuLoginPageProbe): boolean {
  if (probe.editNodes.length > 0) return false;
  if (!mumuHasAnyExact(probe.texts, 'more', 'accept', 'i agree', '更多', '接受', '同意')) return false;
  return containsAny(
    probe.joinedText,
    'google services',
    'google 服务',
    'google 服務',
    'back up to google drive',
    'backup to google drive',
    '备份到 google 云端硬盘',
    '備份到 google 雲端硬碟',
    'use location',
    'allow scanning',
    'send usage and diagnostic data',
    '发送使用情况和诊断数据',
    'google play',
  );
}

function mumuIsAddPhoneOptionalPrompt(probe: MuMuLoginPageProbe): boolean {
  if (!mumuHasSkipButton(probe.texts)) return false;
  return containsAny(
    probe.joinedText,
    'add phone number',
    'get more from your number',
    "yes, i'm in",
    '添加电话号码',
    '新增電話號碼',
    '充分利用您的电话号码',
    '是，我要启用',
    '是，我要啟用',
  );
}

function mumuIsPasskeyEnrollmentPrompt(probe: MuMuLoginPageProbe): boolean {
  if (!mumuHasSkipButton(probe.texts)) return false;
  return containsAny(
    probe.joinedText,
    'simplify your sign-in',
    'sign in faster',
    'with passkeys',
    'create a passkey',
    'use your screen lock',
    '简化登录流程',
    '使用通行密钥',
    '创建通行密钥',
    '更快地登录',
  );
}

function mumuIsRecoveryOptionsPrompt(probe: MuMuLoginPageProbe): boolean {
  if (probe.editNodes.length > 0) return false;
  if (!mumuHasAnyExact(probe.texts, 'confirm', 'done', 'not now', 'skip', '确认', '完成', '以后再说', '跳过')) {
    return false;
  }
  return containsAny(
    probe.joinedText,
    'protect your account',
    'keep your account',
    'recovery options',
    'make sure you can always sign in',
    '保护您的账号',
    '确保您始终能够登录',
    '恢复选项',
    '确认恢复信息',
    '更新恢复信息',
  );
}

function mumuIsHomeAddressPrompt(probe: MuMuLoginPageProbe): boolean {
  return mumuHasSkipButton(probe.texts) && containsAny(probe.joinedText, 'add a home address', 'home address', '添加家庭住址', '家庭住址');
}

function mumuIsProfilePicturePrompt(probe: MuMuLoginPageProbe): boolean {
  return mumuHasSkipButton(probe.texts) && containsAny(probe.joinedText, 'add a profile picture', 'profile picture', '添加个人资料照片', '选择个人资料照片');
}

function mumuIsSelfiePrecollectionPrompt(probe: MuMuLoginPageProbe): boolean {
  return mumuHasSkipButton(probe.texts) && containsAny(probe.joinedText, 'selfie', '自拍');
}

function mumuIsBirthdayPrompt(probe: MuMuLoginPageProbe): boolean {
  return containsAny(
    probe.joinedText,
    'confirm your birthday',
    'enter your birthday',
    'update your birthday',
    'add your birthday',
    '确认您的生日',
    '输入您的生日',
    '补充您的生日',
  );
}

function mumuIsCheckingInfoPage(probe: MuMuLoginPageProbe): boolean {
  if (containsAny(probe.joinedText, '无法确定, 正在加载', '無法確定, 正在載入', 'indeterminate, loading')) {
    return true;
  }
  if (
    containsAny(
      probe.foregroundFocus.toLowerCase(),
      'unpackingredirectactivity',
      'accountintroactivity',
      'wrappercontrolledactivity',
      'preaddaccountactivity',
    )
  ) {
    return true;
  }
  if (probe.editNodes.length > 0) return false;
  if (probe.loadingSpinner) return true;
  if (mumuHasActionButton(probe.texts)) return false;
  return containsAny(
    probe.joinedText,
    'checking info',
    'just a sec',
    'getting account info',
    'signing in',
    'loading',
    '正在核对信息',
    '正在检查信息',
    '请稍候',
    '請稍候',
    '正在获取账号信息',
    '正在登录',
    '正在加载',
  );
}

function mumuIsAddAccountChooser(probe: MuMuLoginPageProbe): boolean {
  if (probe.editNodes.length > 0) return false;
  if (!mumuHasAnyExact(probe.texts, 'google', 'google llc')) return false;
  if (probe.foregroundPackage.toLowerCase() === 'com.android.settings') return true;
  return containsAny(probe.joinedText, 'add an account', 'add account', '添加账号', '添加账户', '新增帳戶');
}

function mumuIsPostLoginDismissiblePrompt(probe: MuMuLoginPageProbe): boolean {
  if (probe.editNodes.length > 0 || !probe.inAuthFlow) return false;
  if (
    !mumuHasAnyExact(
      probe.texts,
      'no thanks',
      'no, thanks',
      'not now',
      'skip',
      'got it',
      'done',
      'ok',
      '不用了',
      '以后再说',
      '跳过',
      '知道了',
      '完成',
      '确定',
    )
  ) {
    return false;
  }
  return containsAny(
    probe.joinedText,
    'google one',
    'back up',
    'backup',
    'sync',
    'turn on',
    'welcome',
    '备份',
    '同步',
    '开启',
    '欢迎',
  );
}

export function classifyMuMuLoginPage(probe: MuMuLoginPageProbe): string {
  const pageText = probe.joinedText;

  if (
    containsAny(
      pageText,
      'your account has been disabled',
      'account has been disabled',
      'account is disabled',
      "couldn't sign you in because your account has been disabled",
      '账号已被停用',
      '帐号已被停用',
      '账号已停用',
      '帳戶已停用',
      'アカウントが無効',
    )
  ) {
    return GOOGLE_LOGIN_PAGE.DISABLED;
  }
  if (
    containsAny(
      pageText,
      "couldn't find your google account",
      'could not find your google account',
      "couldn't find your account",
      'could not find your account',
      "couldn't find that account",
      "account doesn't exist",
      'enter a valid email or phone number',
      '找不到您的 google 账号',
      '找不到您的 google 帐号',
      '找不到您的 google 帳戶',
      '找不到此账号',
      '找不到此帐号',
      '找不到此帳戶',
      '找不到这个账号',
      '找不到這個帳戶',
      '请输入有效的电子邮件地址或电话号码',
      '请输入有效的邮箱或电话号码',
      'google アカウントが見つかりません',
    )
  ) {
    return GOOGLE_LOGIN_PAGE.INVALID;
  }
  if (googlePasswordRejectedText(pageText)) {
    return GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED;
  }
  if (
    containsAny(
      pageText,
      'we noticed unusual activity in your google account',
      'to keep your account safe, you were signed out',
      'unusual activity in your google account',
      '检测到您的 google 账号存在异常活动',
      '检测到您的 google 帐号存在异常活动',
      '为确保账号安全，我们已将您退出登录',
      '为了保证您的账号安全，系统已将您退出登录',
      'google アカウントで不審なアクティビティが検出されました',
      'アカウントを保護するため、ログアウトされました',
    )
  ) {
    return GOOGLE_LOGIN_PAGE.UNUSUAL_ACTIVITY;
  }
  if (
    containsAny(
      pageText,
      'this browser or app may not be secure',
      "couldn't verify it's you",
      "could not verify it's you",
      "couldn't verify that it's you",
      "we couldn't verify it's you",
      '此浏览器或应用可能不安全',
      '该浏览器或应用可能不安全',
      '无法验证您的身份',
      '我们无法验证您的身份',
      '无法证明是您本人',
      '本人確認ができませんでした',
    )
  ) {
    return GOOGLE_LOGIN_PAGE.IDENTITY_REJECTED;
  }
  if (mumuIsPhoneRateLimitedText(pageText)) {
    return GOOGLE_LOGIN_PAGE.PHONE_RATE_LIMITED;
  }

  if (mumuIsTermsInterstitial(probe)) return MUMU_LOGIN_PAGE.TERMS;
  if (mumuIsGoogleServicesInterstitial(probe)) return MUMU_LOGIN_PAGE.GOOGLE_SERVICES;
  if (mumuIsAddPhoneOptionalPrompt(probe)) return MUMU_LOGIN_PAGE.ADD_PHONE_PROMPT;
  if (mumuIsPasskeyEnrollmentPrompt(probe)) return GOOGLE_LOGIN_PAGE.PASSKEY_ENROLLMENT;
  if (mumuIsRecoveryOptionsPrompt(probe)) return GOOGLE_LOGIN_PAGE.RECOVERY_OPTIONS;
  if (mumuIsHomeAddressPrompt(probe)) return GOOGLE_LOGIN_PAGE.HOME_ADDRESS;
  if (mumuIsProfilePicturePrompt(probe)) return GOOGLE_LOGIN_PAGE.PROFILE_PICTURE;
  if (mumuIsSelfiePrecollectionPrompt(probe)) return GOOGLE_LOGIN_PAGE.SELFIE_PRECOLLECTION;
  if (mumuIsBirthdayPrompt(probe)) return GOOGLE_LOGIN_PAGE.BIRTHDAY;

  if (probe.targetAccountPresent) {
    if (mumuIsPostLoginDismissiblePrompt(probe)) return MUMU_LOGIN_PAGE.POST_LOGIN_PROMPT;
    if (mumuIsCheckingInfoPage(probe)) return MUMU_LOGIN_PAGE.CHECKING_INFO;
    return GOOGLE_LOGIN_PAGE.COMPLETE;
  }

  if (mumuIsAddAccountChooser(probe)) return MUMU_LOGIN_PAGE.ADD_ACCOUNT_CHOOSER;
  const chooseAccountText =
    containsAny(pageText, 'choose an account', '选择账号', '选择帐号', '選擇帳戶', 'アカウントを選択', '계정 선택') &&
    containsAny(
      pageText,
      'use another account',
      'add another account',
      'add account',
      '使用其他账号',
      '使用其他帐号',
      '添加其他账号',
      '添加账号',
      '添加账户',
      '使用其他帳戶',
      '別のアカウントを使用',
    );
  if (chooseAccountText) return GOOGLE_LOGIN_PAGE.CHOOSE_ACCOUNT;
  if (mumuIsCheckingInfoPage(probe)) return MUMU_LOGIN_PAGE.CHECKING_INFO;

  const humanText = containsAny(
    pageText,
    "verify you're not a robot",
    "confirm you're not a robot",
    "i'm not a robot",
    'type the text you hear or see',
    'unusual traffic from your computer network',
    '验证您不是机器人',
    '确认您不是机器人',
    '证明您不是自动程序',
    '我不是机器人',
    '输入您听到或看到的文字',
    '检测到异常流量',
    'ロボットではないことを確認',
  );
  if (probe.humanVerification || humanText) {
    if (probe.phoneInput || mumuIsNewPhoneText(pageText)) {
      return GOOGLE_LOGIN_PAGE.NEW_PHONE;
    }
    return GOOGLE_LOGIN_PAGE.HUMAN_VERIFY;
  }
  if (
    containsAny(
      pageText,
      'protect your account access with a selfie',
      'take a short video of your face',
      'recording this selfie video',
      '通过自拍视频保护您的账号',
      '拍摄一段面部短视频',
      '自拍视频',
    )
  ) {
    return GOOGLE_LOGIN_PAGE.FACE_VERIFICATION;
  }
  if (
    containsAny(
      pageText,
      'g.co/verify/',
      'scan the qr code with your phone',
      '用手机扫描二维码',
      '使用手机扫描二维码',
      'スマートフォンで qr コードをスキャン',
    )
  ) {
    return GOOGLE_LOGIN_PAGE.QR_CODE;
  }
  if (
    containsAny(
      pageText,
      'service unavailable; try again later',
      'service unavailable, try again later',
      'something went wrong',
      "couldn't sign in",
      "couldn't communicate with google servers",
      'there was a problem communicating with google servers',
      '服务暂时不可用',
      '与 google 服务器通信时出现问题',
      '出错了',
    ) ||
    (containsAny(pageText, '无法登录') && !containsAny(pageText, '不用再担心无法登录'))
  ) {
    return GOOGLE_LOGIN_PAGE.SERVICE_UNAVAILABLE;
  }

  if (
    probe.passwordInput ||
    (probe.editNodes.length > 0 &&
      containsAny(pageText, 'enter your password', '输入您的密码', '輸入密碼', 'show password', '显示密码', '顯示密碼', 'パスワードを入力'))
  ) {
    return GOOGLE_LOGIN_PAGE.PASSWORD;
  }
  if (probe.totpInput || mumuIsTOTPPageText(pageText)) return GOOGLE_LOGIN_PAGE.TWO_FA;
  if (probe.recoveryEmailInput || (mumuIsRecoveryEmailText(pageText) && !probe.codeInput)) {
    return GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL;
  }
  if (
    !probe.recoveryEmailInput &&
    containsAny(
      pageText,
      'an email with a verification code was just sent to',
      '已向以下邮箱发送了一封包含验证码的电子邮件',
      '向以下地址发送了包含验证码的电子邮件',
      '確認コードが記載されたメールを送信しました',
    )
  ) {
    return GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL;
  }
  if (mumuIsOriginalPhoneText(pageText) || (probe.phoneInput && probe.maskedPhoneText !== '')) {
    return GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE;
  }
  if (mumuIsNewPhoneText(pageText) && probe.phoneInput) return GOOGLE_LOGIN_PAGE.NEW_PHONE;
  if (mumuIsBoundPhoneText(pageText) && !mumuIsNewPhoneText(pageText)) return GOOGLE_LOGIN_PAGE.BOUND_PHONE;
  if (mumuIsNewPhoneText(pageText)) return GOOGLE_LOGIN_PAGE.NEW_PHONE;
  if (
    containsAny(
      pageText,
      'choose how you want to sign in',
      'choose a way to verify',
      'choose another verification method',
      '选择登录方式',
      '选择验证方式',
      '選擇驗證方式',
      '確認方法を選択',
    )
  ) {
    return GOOGLE_LOGIN_PAGE.SELECTION;
  }
  if (
    containsAny(
      pageText,
      'tap yes on your',
      'check your phone',
      'check your ',
      'open the gmail app',
      'open the youtube app',
      '在手机上点按',
      '点按“是”',
      '点按「是」',
      '点按是',
      '查看您的手机',
      '检查您的手机',
    ) &&
    containsAny(pageText, 'yes', 'notification', 'prompt', '是', '通知', '提示', '2-step', '两步验证', 'verify', '验证')
  ) {
    return GOOGLE_LOGIN_PAGE.DEVICE_PROMPT;
  }
  if (containsAny(pageText, 'g.co/sc', 'get a security code', 'security code from your phone', '获取安全码', '从手机获取安全码', 'セキュリティ コード')) {
    return GOOGLE_LOGIN_PAGE.SECURITY_CODE;
  }
  if (containsAny(pageText, 'enter one of your 8-digit backup codes', 'enter a backup code', '输入一个 8 位数备用验证码', '输入备用验证码', 'バックアップ コード')) {
    return GOOGLE_LOGIN_PAGE.BACKUP_CODE;
  }
  if (containsAny(pageText, 'use your security key', 'use a passkey', 'insert your security key', '使用安全密钥', '使用通行密钥', 'セキュリティ キー', 'パスキー')) {
    return GOOGLE_LOGIN_PAGE.SECURITY_KEY;
  }
  if (probe.identifierInput || (probe.nonPasswordEdit && mumuIsIdentifierPageText(pageText))) {
    return GOOGLE_LOGIN_PAGE.IDENTIFIER;
  }
  if (!probe.inAuthFlow) return MUMU_LOGIN_PAGE.EXTERNAL_APP;
  if (
    probe.editNodes.length === 0 &&
    containsAny(pageText, "verify it's you", "confirm it's you", '验证是您本人') &&
    mumuHasAnyExact(probe.texts, 'next', '下一步', 'continue', '继续')
  ) {
    return GOOGLE_LOGIN_PAGE.CONFIRM_IDENTIFIER;
  }
  if (probe.nonPasswordEdit && probe.inAuthFlow) {
    return probe.codeInput ? GOOGLE_LOGIN_PAGE.BOUND_PHONE : GOOGLE_LOGIN_PAGE.IDENTIFIER;
  }
  return GOOGLE_LOGIN_PAGE.UNKNOWN;
}

export function mumuQRCodeHasAlternateOption(probe: MuMuLoginPageProbe): boolean {
  return containsAny(
    probe.joinedText,
    'try another way',
    'choose another option',
    'use another method',
    '尝试其他方式',
    '试试其他方式',
    '选择其他方式',
    '换一种方式',
    '別の方法',
    'ลองวิธีอื่น',
  );
}

export function mumuLoginPageLabel(page: string): string {
  switch (page) {
    case MUMU_LOGIN_PAGE.ADD_ACCOUNT_CHOOSER:
      return '系统添加账号选择页';
    case MUMU_LOGIN_PAGE.CHECKING_INFO:
      return '核对信息加载页';
    case MUMU_LOGIN_PAGE.TERMS:
      return '服务条款同意页';
    case MUMU_LOGIN_PAGE.GOOGLE_SERVICES:
      return 'Google 服务同意页';
    case MUMU_LOGIN_PAGE.ADD_PHONE_PROMPT:
      return '可选添加手机号引导页';
    case MUMU_LOGIN_PAGE.POST_LOGIN_PROMPT:
      return '登录后提示弹窗';
    case MUMU_LOGIN_PAGE.EXTERNAL_APP:
      return '非登录前台应用';
    default:
      return googleLoginPageLabel(page);
  }
}

export function mumuLoginRouteOutcome(probe: MuMuLoginPageProbe, page: string): NodeOutcome {
  let signal = '';
  switch (page) {
    case GOOGLE_LOGIN_PAGE.IDENTIFIER:
      signal = SIGNAL_IDENTIFIER_REQUIRED;
      break;
    case GOOGLE_LOGIN_PAGE.PASSWORD:
      signal = SIGNAL_PASSWORD_REQUIRED;
      break;
    case GOOGLE_LOGIN_PAGE.TWO_FA:
    case GOOGLE_LOGIN_PAGE.RECOVERY_EMAIL:
    case GOOGLE_LOGIN_PAGE.ORIGINAL_EMAIL:
    case GOOGLE_LOGIN_PAGE.HUMAN_VERIFY:
    case GOOGLE_LOGIN_PAGE.RECOVERY_OPTIONS:
    case GOOGLE_LOGIN_PAGE.HOME_ADDRESS:
    case GOOGLE_LOGIN_PAGE.PROFILE_PICTURE:
    case GOOGLE_LOGIN_PAGE.PASSKEY_ENROLLMENT:
    case GOOGLE_LOGIN_PAGE.SELFIE_PRECOLLECTION:
    case GOOGLE_LOGIN_PAGE.BIRTHDAY:
    case GOOGLE_LOGIN_PAGE.NEW_PHONE:
    case GOOGLE_LOGIN_PAGE.ORIGINAL_PHONE:
    case GOOGLE_LOGIN_PAGE.BOUND_PHONE:
    case GOOGLE_LOGIN_PAGE.DEVICE_PROMPT:
    case GOOGLE_LOGIN_PAGE.SECURITY_CODE:
    case GOOGLE_LOGIN_PAGE.BACKUP_CODE:
    case GOOGLE_LOGIN_PAGE.SECURITY_KEY:
    case GOOGLE_LOGIN_PAGE.SELECTION:
    case GOOGLE_LOGIN_PAGE.UNSUPPORTED:
    case GOOGLE_LOGIN_PAGE.SERVICE_UNAVAILABLE:
    case MUMU_LOGIN_PAGE.TERMS:
    case MUMU_LOGIN_PAGE.GOOGLE_SERVICES:
    case MUMU_LOGIN_PAGE.ADD_PHONE_PROMPT:
    case MUMU_LOGIN_PAGE.POST_LOGIN_PROMPT:
      signal = SIGNAL_TWO_FACTOR_REQUIRED;
      break;
    case GOOGLE_LOGIN_PAGE.FACE_VERIFICATION:
      return googleFailedOutcome(
        googleErrorWithCode(GOOGLE_ERROR_CODE.FACE_VERIFICATION_REQUIRED, 'Google 模拟器登录需要人脸识别'),
      );
    case GOOGLE_LOGIN_PAGE.QR_CODE:
      if (mumuQRCodeHasAlternateOption(probe)) {
        signal = SIGNAL_TWO_FACTOR_REQUIRED;
      } else {
        return googleFailedOutcome(
          googleErrorWithCode(
            GOOGLE_ERROR_CODE.LOGIN_RISK_CONTROLLED,
            `Google 模拟器登录触发登录风控（仅支持扫码验证）: ${mumuProbeSummary(probe)}`,
          ),
        );
      }
      break;
    case GOOGLE_LOGIN_PAGE.COMPLETE:
      signal = SIGNAL_LOGGED_IN;
      break;
    case GOOGLE_LOGIN_PAGE.INVALID:
      return googleFailedOutcome(googleErrorWithCode(GOOGLE_ERROR_CODE.ACCOUNT_INVALID, 'Google 账号不存在或已失效'));
    case GOOGLE_LOGIN_PAGE.DISABLED:
      return googleFailedOutcome(googleErrorWithCode(GOOGLE_ERROR_CODE.ACCOUNT_BANNED, 'Google 账号已被封禁'));
    case GOOGLE_LOGIN_PAGE.PASSWORD_REJECTED:
      return googleFailedOutcome(googleErrorWithCode(GOOGLE_ERROR_CODE.PASSWORD_REJECTED, 'Google 账号密码错误'));
    case GOOGLE_LOGIN_PAGE.UNUSUAL_ACTIVITY:
      return failedOutcome(new Error(`Google 账号因异常活动触发风控（已被强制登出）: ${mumuProbeSummary(probe)}`));
    case GOOGLE_LOGIN_PAGE.IDENTITY_REJECTED:
      if (
        containsAny(
          probe.joinedText,
          'this browser or app may not be secure',
          '此浏览器或应用可能不安全',
          '该浏览器或应用可能不安全',
        )
      ) {
        return failedOutcome(new Error(`Google 判定当前环境或应用不安全: ${mumuProbeSummary(probe)}`));
      }
      return failedOutcome(new Error(`Google 无法验证您的身份: ${mumuProbeSummary(probe)}`));
    case GOOGLE_LOGIN_PAGE.PHONE_RATE_LIMITED:
      return failedOutcome(new Error(`Google 手机验证触发限流（失败次数过多）: ${mumuProbeSummary(probe)}`));
    default:
      return googleFailedOutcome(
        googleErrorWithCode(
          GOOGLE_ERROR_CODE.LOGIN_PAGE_UNRECOGNIZED,
          `无法识别 Google 模拟器登录页面（${mumuLoginPageLabel(page)}）: ${mumuProbeSummary(probe)}`,
        ),
      );
  }
  return { status: 'complete', signal };
}

void ACCOUNT_RISK_STATUS_FACE_VERIFICATION;
void errorMessage;
