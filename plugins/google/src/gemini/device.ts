import {
  base64ToBytes,
  emulatorHasPackage,
  emulatorInstallAPK,
  emulatorKeyEvent,
  emulatorShell,
  emulatorTap,
  runtimeNow,
} from '@am/compat';
import {
  PACKAGE_GMS,
  PACKAGE_GOOGLE_INSTALLER,
  PACKAGE_GOOGLE_ONE,
  PACKAGE_VENDING,
  readGoogleInstallerAPKBase64,
} from './assets.ts';
import {
  emitLog,
  parseFirstPositiveInt,
  shellSingleQuote,
  sleepMs,
  type EmulatorNode,
  type LogFunc,
} from './frida.ts';
import {
  AssertNoRisk,
  DumpUITree,
  HasAnyText,
  HasExactText,
  PasswordError,
  T2FA,
  T2FAErr,
  TAgree,
  TCodeBox,
  TNext,
  TPWErr,
  TSkip,
  TWelcome,
  TapAndType,
  TapKeys,
  TapPoint,
  TapText,
  WaitUntil,
  digitsOnlyUI,
  stringContainsAny,
  UITree,
  type UIPoint,
} from './ui.ts';

export interface SignInCredentials {
  email: string;
  password: string;
}

export type TwoFACodeFunc = (attempt: number, prevCode: string) => string;

export const ERR_NO_TWO_FA_SOURCE = '未配置本地 2FA 密钥';

export function hasPackage(node: EmulatorNode, pkg: string): boolean {
  const trimmed = pkg.trim();
  if (!trimmed) return false;
  try {
    return emulatorHasPackage(node, trimmed);
  } catch {
    return false;
  }
}

export function accountPresent(node: EmulatorNode, email: string): boolean {
  const trimmed = email.trim();
  if (!trimmed) return false;
  try {
    const out = emulatorShell(node, 'dumpsys account');
    return out.toLowerCase().includes(`name=${trimmed.toLowerCase()}`);
  } catch {
    return false;
  }
}

function googleAuthenticatorReady(node: EmulatorNode): boolean {
  try {
    const out = emulatorShell(node, 'dumpsys account');
    return out.includes('type=com.google');
  } catch {
    return false;
  }
}

export function currentFocus(node: EmulatorNode): string {
  try {
    return emulatorShell(node, "dumpsys window | grep -E 'mCurrentFocus'").trim();
  } catch {
    return '';
  }
}

export function googleOnePID(node: EmulatorNode): number {
  try {
    return parseFirstPositiveInt(emulatorShell(node, `pidof ${PACKAGE_GOOGLE_ONE}`));
  } catch {
    return 0;
  }
}

export function ensureGMS(node: EmulatorNode, log?: LogFunc): void {
  if (hasPackage(node, PACKAGE_GMS) && hasPackage(node, PACKAGE_VENDING)) {
    if (googleAuthenticatorReady(node)) {
      emitLog(log, 'info', 'GMS + Play 商店 + Google 认证器已就位。');
      return;
    }
    emitLog(log, 'info', 'GMS + Play 已存在，等待 Google 账号认证器注册…');
    if (WaitUntil(20_000, 500, () => googleAuthenticatorReady(node))) {
      emitLog(log, 'info', 'GMS + Play 商店 + Google 认证器就位。');
      return;
    }
  }

  emitLog(log, 'info', '设备缺少 GMS/Play 服务，开始通过谷歌安装器安装…');
  if (!hasPackage(node, PACKAGE_GOOGLE_INSTALLER)) {
    const apkB64 = readGoogleInstallerAPKBase64();
    const byteLen = base64ToBytes(apkB64).length;
    emitLog(log, 'info', `正在安装 MuMu 谷歌安装器（${Math.trunc(byteLen / 1024)} KB）…`);
    emulatorInstallAPK(node, apkB64, false);
    if (!hasPackage(node, PACKAGE_GOOGLE_INSTALLER)) {
      throw new Error(`谷歌安装器安装后未检测到包名 ${PACKAGE_GOOGLE_INSTALLER}`);
    }
    emitLog(log, 'info', '谷歌安装器已安装。');
  }

  emulatorShell(node, `am start -n ${PACKAGE_GOOGLE_INSTALLER}/.MainActivity`);

  let alreadyDone = false;
  const clickedDownload = WaitUntil(15_000, 300, () => {
    const tree = DumpUITree(node);
    if (tree.empty()) return false;
    const ts = tree.texts();
    if (HasAnyText(ts, ['已成功安装'])) {
      emitLog(log, 'info', '谷歌安装器显示已成功安装。');
      alreadyDone = true;
      return true;
    }
    const pt = tree.findKeysCenter(['一键下载', '下载']);
    if (pt) {
      TapPoint(node, pt);
      emitLog(log, 'info', '已点击「一键下载」。');
      return true;
    }
    return false;
  });
  if (!clickedDownload) {
    emitLog(log, 'warn', '15s 内未找到「一键下载」按钮，继续检查安装状态。');
  }

  if (!alreadyDone) {
    let lastTapMs = runtimeNow().unixMs;
    if (
      WaitUntil(180_000, 500, () => {
        const tree = DumpUITree(node);
        if (tree.empty()) return false;
        if (HasAnyText(tree.texts(), ['已成功安装'])) return true;
        if (runtimeNow().unixMs - lastTapMs >= 4_000) {
          const pt = tree.findKeysCenter(['一键下载', '下载']);
          if (pt) {
            TapPoint(node, pt);
            lastTapMs = runtimeNow().unixMs;
          }
        }
        return false;
      })
    ) {
      emitLog(log, 'info', '谷歌服务安装完成。');
    } else {
      emitLog(log, 'warn', '等待谷歌服务安装完成超时，继续检查重启与包状态。');
    }
  }

  const restartTree = DumpUITree(node);
  const restartPt = restartTree.findKeysCenter(['重启桌面', 'Restart']);
  if (restartPt) {
    TapPoint(node, restartPt);
    emitLog(log, 'info', '已点击「重启桌面」。');
  }

  if (
    WaitUntil(90_000, 500, () => {
      return (
        hasPackage(node, PACKAGE_GMS) &&
        hasPackage(node, PACKAGE_VENDING) &&
        googleAuthenticatorReady(node)
      );
    })
  ) {
    emitLog(log, 'info', 'GMS + Play 商店 + Google 认证器就位。');
    return;
  }
  throw new Error('GMS 或 Google 账号认证器未能在 90s 内就位');
}

function skipToEmail(node: EmulatorNode, log: LogFunc | undefined, timeoutMs: number): boolean {
  const authPkgs = new Set<string>([
    PACKAGE_GMS,
    'com.android.settings',
    PACKAGE_VENDING,
    'com.google.android.gsf',
  ]);
  const deadline = runtimeNow().unixMs + timeoutMs;
  let lastLaunch = runtimeNow().unixMs;

  const skipBtns = [...TSkip, 'SKIP', 'Skip'];
  const chooserBtns = [
    'Add another account',
    'Use another account',
    'Add account',
    '添加其他账号',
    '使用其他账号',
    '添加账号',
    '添加账户',
  ];

  while (runtimeNow().unixMs < deadline) {
    const tree = DumpUITree(node);
    if (tree.firstEdit(false)) return true;
    const pkgs = tree.packages();
    const inAuth = pkgs.some((p) => authPkgs.has(p));
    if (!inAuth && runtimeNow().unixMs - lastLaunch >= 2_500) {
      const cur = pkgs.join(',') || '空';
      emitLog(log, 'info', `登录页未在前台（当前 ${cur}），重新拉起…`);
      try {
        emulatorShell(node, 'am start -a android.settings.ADD_ACCOUNT_SETTINGS --esa account_types com.google');
      } catch {
        // best effort
      }
      lastLaunch = runtimeNow().unixMs;
      sleepMs(300);
      continue;
    }

    const ts = tree.texts();
    let moved = false;
    for (const lbl of TAgree) {
      if (HasExactText(ts, lbl)) {
        emitLog(log, 'info', `前置条款：${lbl}`);
        TapKeys(node, [lbl], tree, log);
        moved = true;
        break;
      }
    }
    if (moved) {
      sleepMs(150);
      continue;
    }
    for (const b of skipBtns) {
      if (HasExactText(ts, b)) {
        emitLog(log, 'info', `跳过前置页：${b}`);
        TapText(node, b, true, tree);
        moved = true;
        break;
      }
    }
    if (!moved) {
      for (const b of chooserBtns) {
        if (HasExactText(ts, b)) {
          emitLog(log, 'info', `账号选择器：${b}`);
          TapKeys(node, [b], tree, log);
          moved = true;
          break;
        }
      }
    }
    if (!moved) {
      for (const t of ts) {
        if (t === 'Google' || t === 'Google LLC') {
          emitLog(log, 'info', '添加账号页：选择 Google。');
          TapKeys(node, ['Google', 'Google LLC'], tree, log);
          moved = true;
          break;
        }
      }
    }
    sleepMs(moved ? 150 : 250);
  }
  return Boolean(DumpUITree(node).firstEdit(false));
}

function handleSignIn2FA(
  node: EmulatorNode,
  email: string,
  acquire2FA: TwoFACodeFunc | undefined,
  log: LogFunc | undefined,
  timeoutMs: number,
): void {
  const deadline = runtimeNow().unixMs + timeoutMs;
  const tAuth = ['Authenticator', '身份验证器', '驗證器', '验证器', '身份验证应用'];
  const tOther = ['try another way', 'Try another way', '试试其他方式', '嘗試其他方式', '其他方式', '其他验证方式'];
  const tRecoveryHints = ['account recovery', '账号恢复', '帳號復原', '辅助邮箱', '輔助電子郵件'];

  while (runtimeNow().unixMs < deadline) {
    if (email && accountPresent(node, email)) return;
    const tree = DumpUITree(node);
    const ts = tree.texts();
    const low = ts.join(' | ').toLowerCase();

    if (HasAnyText(ts, TPWErr)) {
      emitLog(log, 'error', '密码错误，停止登录。');
      throw new PasswordError('密码错误');
    }
    if (HasAnyText(ts, TAgree) || stringContainsAny(low, tRecoveryHints)) {
      return;
    }
    if (tree.firstEdit(false) && HasAnyText(ts, TCodeBox)) {
      break;
    }
    if (!HasAnyText(ts, T2FA)) {
      sleepMs(200);
      continue;
    }
    if (HasAnyText(ts, tAuth)) {
      emitLog(log, 'info', '2FA：选择「验证器」。');
      TapKeys(node, tAuth, tree, log);
      sleepMs(150);
      continue;
    }
    if (HasAnyText(ts, tOther)) {
      emitLog(log, 'info', '2FA：切换其他验证方式。');
      TapKeys(node, tOther, tree, log);
      sleepMs(150);
      continue;
    }
    sleepMs(200);
  }

  if (email && accountPresent(node, email)) return;
  if (!acquire2FA) {
    throw new Error(ERR_NO_TWO_FA_SOURCE);
  }

  const curTree = DumpUITree(node);
  if (!curTree.firstEdit(false)) {
    TapKeys(node, tOther, curTree, log);
    if (!WaitUntil(8_000, 200, () => Boolean(DumpUITree(node).firstEdit(false)))) {
      throw new Error('找不到 2FA 验证码输入框');
    }
  }

  let lastCode = '';
  const maxTries = 2;
  for (let attempt = 1; attempt <= maxTries; attempt++) {
    const code = acquire2FA(attempt, lastCode).trim();
    if (!code) {
      throw new Error('2FA 验证码为空');
    }
    lastCode = code;

    const tree = DumpUITree(node);
    const box = tree.firstEdit(false);
    if (!box) return;
    const nextPtr = tree.findKeysCenter(TNext);
    const curTxt = (box.node.text ?? '').trim();
    const curHint = (box.node.hint ?? '').trim();
    const needClear = attempt > 1 || (curTxt !== '' && curTxt !== curHint && digitsOnlyUI(curTxt) !== '');
    const clearCount = needClear ? 8 : 0;
    emitLog(log, 'info', `2FA：输入验证码（第 ${attempt}/${maxTries} 次）…`);
    TapAndType(node, box.center, code, clearCount, nextPtr);
    if (!nextPtr) {
      TapKeys(node, TNext, undefined, log);
    }

    const submittedAt = runtimeNow().unixMs;
    const chkEnd = submittedAt + 12_000;
    let passed = false;
    while (runtimeNow().unixMs < chkEnd) {
      if (email && accountPresent(node, email)) {
        passed = true;
        break;
      }
      const chkTree = DumpUITree(node);
      const chkTS = chkTree.texts();
      const stillBox = Boolean(chkTree.firstEdit(false));
      if (HasAnyText(chkTS, TAgree) || !stillBox || !HasAnyText(chkTS, TCodeBox)) {
        passed = true;
        break;
      }
      if (HasAnyText(chkTS, T2FAErr)) {
        if (attempt > 1 && runtimeNow().unixMs - submittedAt < 1_000) {
          continue;
        }
        emitLog(log, 'warn', `2FA 验证码错误（第 ${attempt}/${maxTries} 次）。`);
        break;
      }
    }
    if (passed) return;
    if (attempt >= maxTries) {
      throw new Error(`2FA 连续 ${maxTries} 次错误，已停止（请核对该账号 2FA 密钥）`);
    }
  }
  throw new Error('2FA 验证未通过');
}

export function signInGoogle(
  node: EmulatorNode,
  creds: SignInCredentials,
  acquire2FA: TwoFACodeFunc | undefined,
  log?: LogFunc,
): 'already' | 'added' {
  const email = creds.email.trim();
  const pw = creds.password;
  if (!email || !pw) {
    throw new Error('账号缺少邮箱或密码');
  }
  if (accountPresent(node, email)) {
    emitLog(log, 'info', `账号已在设备上：${email}`);
    return 'already';
  }

  emitLog(log, 'info', `开始在模拟器内登录 ${email}…`);
  try {
    emulatorShell(node, 'am start -a android.settings.ADD_ACCOUNT_SETTINGS --esa account_types com.google');
  } catch (err) {
    throw new Error(`拉起系统添加 Google 账号页失败: ${String(err)}`);
  }

  if (!skipToEmail(node, log, 45_000)) {
    throw new Error('找不到 email 输入框（登录前置页未通过）');
  }

  const emailTree = DumpUITree(node);
  const emailBox = emailTree.firstEdit(false);
  if (!emailBox) {
    throw new Error('找不到 email 输入框');
  }
  const emailNext = emailTree.findKeysCenter(TNext);
  emitLog(log, 'info', '填写邮箱…');
  TapAndType(node, emailBox.center, email, 0, emailNext);
  if (!emailNext) {
    TapKeys(node, TNext, undefined, log);
  }

  let pwTree = new UITree([]);
  WaitUntil(20_000, 200, () => {
    const r = DumpUITree(node);
    pwTree = r;
    return Boolean(r.firstEdit(true)) || HasAnyText(r.texts(), TWelcome);
  });
  if (pwTree.empty()) pwTree = DumpUITree(node);
  const pwBox = pwTree.firstEdit(true);
  if (!pwBox) {
    throw new Error('找不到密码输入框');
  }
  const pwNext = pwTree.findKeysCenter(TNext);
  emitLog(log, 'info', '填写密码…');
  TapAndType(node, pwBox.center, pw, 0, pwNext);
  if (!pwNext) {
    TapKeys(node, TNext, undefined, log);
  }

  handleSignIn2FA(node, email, acquire2FA, log, 80_000);

  const nextSaveKeys = [...TNext, 'Save', 'Done', '保存', '完成'];
  const confirmHints = ['Verification', 'Verify', 'code', 'Terms', 'agree', '验证', '驗證', '条款', '條款', '同意'];
  const deadline = runtimeNow().unixMs + 45_000;
  while (runtimeNow().unixMs < deadline) {
    if (accountPresent(node, email)) {
      emitLog(log, 'info', 'Google 账号已加入设备。');
      AssertNoRisk(node, log, '登录后');
      return 'added';
    }
    const tree = DumpUITree(node);
    const ts = tree.texts();
    if (HasAnyText(ts, T2FAErr)) {
      throw new Error('TOTP 验证码错误');
    }
    const joined = tree.sortedTexts().join(' | ');
    let moved = false;
    for (const b of TAgree) {
      if (HasExactText(ts, b)) {
        emitLog(log, 'info', `同意条款：${b}`);
        TapKeys(node, [b], tree, log);
        moved = true;
        break;
      }
    }
    if (!moved) {
      for (const b of TSkip) {
        if (HasExactText(ts, b)) {
          emitLog(log, 'info', `跳过引导：${b}`);
          TapKeys(node, [b], tree, log);
          moved = true;
          break;
        }
      }
    }
    if (!moved) {
      for (const b of nextSaveKeys) {
        if (
          HasExactText(ts, b) &&
          (HasAnyText(ts, T2FA) || HasAnyText(ts, TAgree) || stringContainsAny(joined, confirmHints))
        ) {
          TapKeys(node, [b], tree, log);
          moved = true;
          break;
        }
      }
    }
    sleepMs(moved ? 150 : 250);
  }

  if (accountPresent(node, email)) {
    AssertNoRisk(node, log, '登录后');
    return 'added';
  }
  throw new Error('Google 登录流程未在 45s 内完成');
}

function treeMentionsGoogleOne(tree: UITree): boolean {
  for (const n of tree.nodes) {
    if (
      n.text.toLowerCase().includes('google one') ||
      n.contentDesc.toLowerCase().includes('google one') ||
      n.text.includes(PACKAGE_GOOGLE_ONE) ||
      n.contentDesc.includes(PACKAGE_GOOGLE_ONE) ||
      n.resourceId.includes(PACKAGE_GOOGLE_ONE)
    ) {
      return true;
    }
  }
  return false;
}

export function installGoogleOne(
  node: EmulatorNode,
  onInstallClicked?: () => void,
  log?: LogFunc,
): boolean {
  if (hasPackage(node, PACKAGE_GOOGLE_ONE)) {
    emitLog(log, 'info', 'Google One 已安装（包名校验通过）。');
    return false;
  }

  emitLog(log, 'info', `打开 Google One Play 商店详情页：${PACKAGE_GOOGLE_ONE}`);
  const component = `${PACKAGE_VENDING}/com.google.android.finsky.activities.MarketDeepLinkHandlerActivity`;
  const uri = `market://details?id=${PACKAGE_GOOGLE_ONE}`;
  const launchCmd = `am start -W -n ${shellSingleQuote(component)} -a android.intent.action.VIEW -d ${shellSingleQuote(uri)}`;
  const out = emulatorShell(node, launchCmd);
  if (out.includes('Error:')) {
    throw new Error(`打开 Google One Play 详情失败: ${out.trim()}`);
  }

  const deadline = runtimeNow().unixMs + 90_000;
  let installClicked = false;
  let lastUIAfterClick = 0;
  const dismissLabels = ['以后再说', 'Not now', '知道了', 'Got it', '关闭', 'Dismiss'];
  const installLabels = ['安装', 'Install'];
  const openLabels = ['打开', 'Open'];

  while (runtimeNow().unixMs < deadline) {
    if (hasPackage(node, PACKAGE_GOOGLE_ONE)) {
      emitLog(log, 'info', 'Google One 安装完成（包名校验通过）。');
      return true;
    }
    if (installClicked && runtimeNow().unixMs - lastUIAfterClick < 4_000) {
      sleepMs(400);
      continue;
    }
    const tree = DumpUITree(node);
    if (installClicked) lastUIAfterClick = runtimeNow().unixMs;
    if (tree.empty()) {
      sleepMs(200);
      continue;
    }

    if (!installClicked) {
      const focus = emulatorShell(node, "dumpsys window | grep -E 'mCurrentFocus|mFocusedApp'");
      if (focus.includes('Unauthenticated')) {
        throw new Error('Play 商店未登录；请先完成设备登录再安装 Google One');
      }
    }

    const dismissPt = tree.findExactClickableCenter(dismissLabels);
    if (dismissPt) {
      TapPoint(node, dismissPt);
      emitLog(log, 'info', '已关闭 Play 首次运行提示。');
      continue;
    }

    if (treeMentionsGoogleOne(tree)) {
      const installPt = !installClicked ? tree.findExactClickableCenter(installLabels) : null;
      if (installPt) {
        TapPoint(node, installPt);
        installClicked = true;
        lastUIAfterClick = runtimeNow().unixMs;
        emitLog(log, 'info', '已点击 Google One「安装」按钮，等待下载…');
        onInstallClicked?.();
        continue;
      }
      if (tree.findExactClickableCenter(openLabels) && hasPackage(node, PACKAGE_GOOGLE_ONE)) {
        emitLog(log, 'info', 'Google One 已安装（详情页显示打开，包名校验通过）。');
        return true;
      }
    }
  }
  throw new Error(`Google One 安装超时：90 秒内未检测到包名 ${PACKAGE_GOOGLE_ONE}`);
}

export function launchGoogleOneOnboarding(node: EmulatorNode, log?: LogFunc): void {
  const homeKeywords = ['存储空间', 'Storage', '当前方案', 'Current plan', '首页', 'Home'];
  const startKeys = ['开始使用', 'Get started'];
  const contKeys = ['继续', 'Continue'];

  for (let round = 0; round < 2; round++) {
    try {
      emulatorShell(node, `monkey -p ${PACKAGE_GOOGLE_ONE} -c android.intent.category.LAUNCHER 1`);
    } catch {
      // ignore
    }
    const end = runtimeNow().unixMs + 8_000;
    while (runtimeNow().unixMs < end) {
      const focus = currentFocus(node);
      if (
        focus.includes(PACKAGE_GOOGLE_ONE) &&
        !focus.includes('Welcome') &&
        !focus.includes('Onboarding')
      ) {
        const tree = DumpUITree(node);
        if (tree.empty()) continue;
        const startPt = tree.findKeysCenter(startKeys);
        if (startPt) {
          TapPoint(node, startPt);
          continue;
        }
        const contPt = tree.findKeysCenter(contKeys);
        if (contPt) {
          TapPoint(node, contPt);
          continue;
        }
        emitLog(log, 'info', 'Google One 首页就绪。');
        return;
      }
      const tree = DumpUITree(node);
      if (tree.empty()) {
        sleepMs(200);
        continue;
      }
      if (HasAnyText(tree.texts(), homeKeywords)) {
        emitLog(log, 'info', 'Google One 首页就绪。');
        return;
      }
      const startPt = tree.findKeysCenter(startKeys);
      if (startPt) {
        TapPoint(node, startPt);
        continue;
      }
      const contPt = tree.findKeysCenter(contKeys);
      if (contPt) {
        TapPoint(node, contPt);
        continue;
      }
    }
  }
  emitLog(log, 'warn', 'Google One 欢迎页未确认到达首页（继续执行后续步骤）。');
}

export function ensureVending(node: EmulatorNode, log?: LogFunc): void {
  try {
    const out = emulatorShell(node, `pidof ${PACKAGE_VENDING}`);
    const pid = parseFirstPositiveInt(out);
    if (pid > 0) {
      emitLog(log, 'info', `Play 商店运行中（pid ${pid}）。`);
      return;
    }
  } catch {
    // try launch
  }

  const launchers = [
    { label: 'monkey', cmd: `monkey -p ${PACKAGE_VENDING} -c android.intent.category.LAUNCHER 1` },
    { label: 'am start', cmd: `am start -n ${PACKAGE_VENDING}/com.google.android.finsky.activities.MainActivity` },
    { label: 'am start -S', cmd: `am start -S -n ${PACKAGE_VENDING}/com.google.android.finsky.activities.MainActivity` },
  ];
  for (const l of launchers) {
    emitLog(log, 'info', `Play 商店未运行，尝试通过 ${l.label} 拉起…`);
    try {
      emulatorShell(node, l.cmd);
    } catch {
      // poll below
    }
    let gotPID = 0;
    if (
      WaitUntil(15_000, 250, () => {
        try {
          const p = parseFirstPositiveInt(emulatorShell(node, `pidof ${PACKAGE_VENDING}`));
          if (p > 0) {
            gotPID = p;
            return true;
          }
        } catch {
          // retry
        }
        return false;
      })
    ) {
      emitLog(log, 'info', `Play 商店已拉起（pid ${gotPID}，via ${l.label}）。`);
      WaitUntil(4_000, 250, () => currentFocus(node).includes(PACKAGE_VENDING));
      return;
    }
    emitLog(log, 'warn', `Play 商店通过 ${l.label} 拉起未成功，尝试下一种方式。`);
  }
  throw new Error('Play 商店进程无法启动，结算服务不可用');
}

export function ensureGoogleOneForeground(node: EmulatorNode, restart: boolean, log?: LogFunc): number {
  if (restart) {
    try {
      emulatorShell(node, `am force-stop ${PACKAGE_GOOGLE_ONE}`);
    } catch {
      // ignore
    }
    WaitUntil(5_000, 150, () => googleOnePID(node) === 0);
  }

  const existingPID = googleOnePID(node);
  if (existingPID > 0 && !restart) {
    if (!currentFocus(node).includes(PACKAGE_GOOGLE_ONE)) {
      try {
        emulatorShell(node, `monkey -p ${PACKAGE_GOOGLE_ONE} -c android.intent.category.LAUNCHER 1`);
      } catch {
        // ignore
      }
      WaitUntil(5_000, 250, () => currentFocus(node).includes(PACKAGE_GOOGLE_ONE));
    }
    emitLog(log, 'info', `Google One 运行中（pid ${existingPID}）。`);
    return existingPID;
  }

  const launchers = [
    { label: 'monkey', cmd: `monkey -p ${PACKAGE_GOOGLE_ONE} -c android.intent.category.LAUNCHER 1` },
    { label: 'LauncherActivity', cmd: `am start -n ${PACKAGE_GOOGLE_ONE}/com.google.android.apps.subscriptions.red.LauncherActivity` },
    { label: 'MainActivity', cmd: `am start -n ${PACKAGE_GOOGLE_ONE}/.MainActivity` },
  ];
  for (const l of launchers) {
    let out = '';
    try {
      out = emulatorShell(node, l.cmd);
    } catch {
      out = '';
    }
    const low = out.toLowerCase();
    if (
      low.includes('error:') ||
      low.includes('does not exist') ||
      low.includes('aborted') ||
      low.includes('no activities')
    ) {
      continue;
    }
    let gotPID = 0;
    if (
      WaitUntil(6_000, 250, () => {
        const p = googleOnePID(node);
        if (p > 0) {
          gotPID = p;
          return true;
        }
        return false;
      })
    ) {
      emitLog(log, 'info', `Google One 已启动（pid ${gotPID}，via ${l.label}）。`);
      if (!WaitUntil(8_000, 250, () => currentFocus(node).includes(PACKAGE_GOOGLE_ONE))) {
        emitLog(log, 'warn', `当前前台未确认切至 Google One：${currentFocus(node)}`);
      }
      return gotPID;
    }
  }
  throw new Error(`Google One 启动失败：请确认已安装 ${PACKAGE_GOOGLE_ONE}`);
}

export function pressBack(node: EmulatorNode): void {
  try {
    emulatorKeyEvent(node, 4);
  } catch {
    // ignore
  }
}

export function tapXY(node: EmulatorNode, pt: UIPoint): void {
  emulatorTap(node, pt.x, pt.y);
}
