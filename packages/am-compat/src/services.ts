import { base64ToBytes, bytesToBase64 } from './encoding.ts';

export function fsMkdir(path: string): { path: string; created: boolean } {
  return am.fs.mkdir({ path });
}

export function fsWriteFile(params: { path: string; data?: string; dataBase64?: string; createParents?: boolean; atomic?: boolean }): { path: string; bytesWritten: number; sha256: string } {
  return am.fs.writeFile(params);
}

// --- Mail ---

export interface MailMessageSummary {
  id: string;
  threadId?: string;
  subject?: string;
  from?: string;
  date?: number;
  read?: boolean;
  [key: string]: unknown;
}

export interface MailMessage extends MailMessageSummary {
  to?: string;
  text?: string;
  html?: string;
  headers?: Record<string, string>;
}

export function mailListMessages(query: Record<string, unknown>): MailMessageSummary[] {
  return (am.mail.listMessages({ query }) as MailMessageSummary[]) ?? [];
}

export function mailGetMessage(
  query: Record<string, unknown>,
): { message: MailMessage; found: boolean } {
  return am.mail.getMessage({ query }) as { message: MailMessage; found: boolean };
}

// --- SMS ---

export type SMSUsageResult = 'success' | 'failure' | 'rejected';

export function smsEnabled(): boolean {
  const res = am.sms.enabled({}) as { enabled?: boolean } | null;
  return Boolean(res?.enabled);
}

export function smsAcquirePhone(): Record<string, unknown> {
  return am.sms.acquirePhone({}) as Record<string, unknown>;
}

export function smsWaitCode(leaseId: string): { code: string; receivedAt?: number; [key: string]: unknown } {
  return am.sms.waitCode({ leaseId }) as { code: string; receivedAt?: number; [key: string]: unknown };
}

export function smsPrepareAdditionalCode(leaseId: string): void {
  am.sms.prepareAdditionalCode({ leaseId });
}

export function smsReportUsage(leaseId: string, result: SMSUsageResult): void {
  am.sms.reportUsage({ leaseId, result });
}

// --- Proxy ---

export interface BuildProxyRequestInput {
  taskId: string;
  parentTaskId?: string;
  workerId?: string;
  runId?: string;
  allocationScope?: string;
  proxyConfig?: Record<string, unknown> | null;
  lastProxy?: { source?: string; identity?: string } | null;
  preferredProxySource?: string;
  preferredProxyIdentity?: string;
  exhaustionMode?: string;
  warmTargetSize?: number;
  validationTargets?: string[];
}

/**
 * Construct a wire-accurate `proxy` request payload.
 */
export function buildProxyRequest(input: BuildProxyRequestInput): Record<string, unknown> {
  const cfg = (input.proxyConfig ?? {}) as Record<string, unknown>;
  const source = String(cfg.source ?? '').trim().toLowerCase();
  const enabled = source !== '' && source !== 'none';
  const taskId = String(input.taskId ?? '').trim();
  const parentTaskId = String(input.parentTaskId ?? '').trim() || taskId;
  const workerId = String(input.workerId ?? '').trim() || taskId;
  const allocationScope = String(input.allocationScope ?? '').trim() || parentTaskId;
  const cooldownMinutesRaw = Number(cfg.cooldownMinutes ?? 0);
  const cooldownMillis =
    Number.isFinite(cooldownMinutesRaw) && cooldownMinutesRaw > 0
      ? Math.trunc(cooldownMinutesRaw) * 60 * 1000
      : 0;
  const rotationRaw = Number(cfg.rotationInterval ?? 0);
  const rotationInterval = Number.isFinite(rotationRaw) && rotationRaw > 0 ? Math.trunc(rotationRaw) : 1;
  const warmRaw = Number(input.warmTargetSize ?? 1);
  const warmTargetSize = Number.isFinite(warmRaw) && warmRaw > 0 ? Math.trunc(warmRaw) : 1;
  const stickyEnabled = Boolean(cfg.stickyEnabled);

  const req: Record<string, unknown> = {
    taskId,
    parentTaskId,
    workerId,
    runId: String(input.runId ?? '').trim(),
    allocationScope,
    enabled,
    source,
    manualTimezone: String(cfg.manualTimezone ?? '').trim(),
    manualMode: String(cfg.manualMode ?? '').trim(),
    manualProxy: String(cfg.manualProxy ?? '').trim(),
    manualProxies: Array.isArray(cfg.manualProxies)
      ? cfg.manualProxies.map((v) => String(v ?? '').trim()).filter(Boolean)
      : [],
    resinCountryCode: String(cfg.resinCountryCode ?? '').trim(),
    resinRegionPlaceId: Number(cfg.resinRegionPlaceId ?? 0) || 0,
    resinCityPlaceId: Number(cfg.resinCityPlaceId ?? 0) || 0,
    resinSubscriptionIds: Array.isArray(cfg.resinSubscriptionIds)
      ? cfg.resinSubscriptionIds.map((v) => String(v ?? '').trim()).filter(Boolean)
      : [],
    resinResidentialOnly: Boolean(cfg.resinResidentialOnly),
    resinSelectedIp: String(cfg.resinSelectedIp ?? '').trim(),
    nexCountryCode: String(cfg.nexCountryCode ?? '').trim(),
    rotationInterval,
    cooldownMillis,
    exhaustionMode: String(input.exhaustionMode ?? '').trim(),
    warmTargetSize,
    stickyEnabled,
  };

  const prefSrc = String(
    input.preferredProxySource ?? (stickyEnabled ? input.lastProxy?.source : '') ?? '',
  )
    .trim()
    .toLowerCase();
  const prefId = String(
    input.preferredProxyIdentity ?? (stickyEnabled ? input.lastProxy?.identity : '') ?? '',
  ).trim();
  if (stickyEnabled && prefSrc && prefId) {
    req.preferredProxySource = prefSrc;
    req.preferredProxyIdentity = prefId;
  }
  if (Array.isArray(input.validationTargets) && input.validationTargets.length > 0) {
    req.validationTargets = [...input.validationTargets];
  }
  return req;
}

export function proxyResolveBrowser(request: Record<string, unknown>): Record<string, unknown> {
  return am.proxy.resolveBrowser({ request }) as Record<string, unknown>;
}

export function proxyReleaseTask(taskId: string): void {
  am.proxy.releaseTask({ taskId });
}

export function proxyReleaseLease(taskId: string): void {
  am.proxy.releaseLease({ taskId });
}

export function proxyReportResult(request: Record<string, unknown>): void {
  am.proxy.reportResult({ request });
}

export function proxyCooldownExit(request: Record<string, unknown>): void {
  am.proxy.cooldownExit({ request });
}

export function proxyListCandidates(request: Record<string, unknown>): Array<Record<string, unknown>> {
  return (am.proxy.listCandidates({ request }) as Array<Record<string, unknown>>) ?? [];
}

export function proxySwitchWorker(request: Record<string, unknown>): Record<string, unknown> {
  return am.proxy.switchWorker({ request }) as Record<string, unknown>;
}

export function proxyResolveEphemeralResin(
  countryCode: string,
  validationTargets?: string[],
): Record<string, unknown> {
  return am.proxy.resolveEphemeralResin({ countryCode, validationTargets }) as Record<string, unknown>;
}

export function proxyListResinCountries(): Array<Record<string, unknown>> {
  return (am.proxy.listResinCountries({}) as Array<Record<string, unknown>>) ?? [];
}

export function proxyListResinSubscriptions(): Array<Record<string, unknown>> {
  return (am.proxy.listResinSubscriptions({}) as Array<Record<string, unknown>>) ?? [];
}

// --- TOTP ---

export interface TotpResult {
  password: string;
  generatedAt: number;
  period: number;
  remainingSeconds: number;
}

export function totpGenerate(secretOrUri: string, unixSeconds?: number): TotpResult {
  const isUri = secretOrUri.trim().toLowerCase().startsWith('otpauth://');
  return am.totp.generate({
    ...(isUri ? { uri: secretOrUri } : { secret: secretOrUri }),
    ...(unixSeconds !== undefined ? { unix: unixSeconds } : {}),
  }) as TotpResult;
}

// --- Captcha VLM ---

export function captchaVlmAvailableFor(captchaType: string): boolean {
  const res = am.captchaVlm.availableFor({ captchaType }) as { available?: boolean } | null;
  return Boolean(res?.available);
}

export function captchaVlmConfigurationError(): { configured: boolean; error: string } {
  return am.captchaVlm.configurationError({}) as { configured: boolean; error: string };
}

export function captchaVlmRecognizeHcaptcha(
  request: Record<string, unknown>,
): Record<string, unknown> {
  return am.captchaVlm.recognizeHcaptcha({ request }) as Record<string, unknown>;
}

export function captchaVlmRecognizeRecaptchaGrid(
  request: Record<string, unknown>,
): Record<string, unknown> {
  return am.captchaVlm.recognizeRecaptchaGrid({ request }) as Record<string, unknown>;
}

// --- WebSession ---

export function webSessionAcquire(key: string): { acquired: boolean; leaseId: string } {
  return am.webSession.acquire({ key }) as { acquired: boolean; leaseId: string };
}

export function webSessionTryAcquire(key: string): { acquired: boolean; leaseId: string } {
  return am.webSession.tryAcquire({ key }) as { acquired: boolean; leaseId: string };
}

export function webSessionRelease(leaseId: string): { released: boolean } {
  return am.webSession.acquire({ action: 'release', leaseId }) as { released: boolean };
}

export function webSessionPrepare(key: string): Record<string, unknown> {
  return am.webSession.prepare({ key }) as Record<string, unknown>;
}

export function webSessionLoad(
  key: string,
): { snapshot: Record<string, unknown>; found: boolean } {
  return am.webSession.load({ key }) as { snapshot: Record<string, unknown>; found: boolean };
}

export function webSessionSave(key: string, snapshot: Record<string, unknown>): void {
  am.webSession.save({ key, snapshot });
}

export function webSessionSaveWithRemovedSites(
  key: string,
  snapshot: Record<string, unknown>,
  removedSites: string[],
): void {
  am.webSession.saveWithRemovedSites({ key, snapshot, removedSites });
}

export function webSessionCreate(key: string, snapshot: Record<string, unknown>): void {
  am.webSession.create({ key, snapshot });
}

export function webSessionExists(key: string): boolean {
  const res = am.webSession.exists({ key }) as { exists?: boolean } | null;
  return Boolean(res?.exists);
}

export function webSessionSyncIdentity(key: string, identity: Record<string, unknown>): void {
  am.webSession.syncIdentity({ key, identity });
}

export function webSessionDelete(key: string): void {
  am.webSession.delete({ key });
}

// --- Platform API ---

export function platformGenerateOAuthAuthURL(
  config: Record<string, unknown>,
): Record<string, unknown> {
  return am.platformApi.generateOAuthAuthURL({ config }) as Record<string, unknown>;
}

export function platformExchangeOAuthCallback(
  config: Record<string, unknown>,
  request: Record<string, unknown>,
): Record<string, unknown> {
  return am.platformApi.exchangeOAuthCallback({ config, request }) as Record<string, unknown>;
}

export function platformAuthorizeGrokSSO(
  config: Record<string, unknown>,
  request: Record<string, unknown>,
): Record<string, unknown> {
  return am.platformApi.authorizeGrokSSO({ config, request }) as Record<string, unknown>;
}

export function platformImportAccounts(
  config: Record<string, unknown>,
  request: Record<string, unknown>,
): Record<string, unknown> {
  return am.platformApi.importAccounts({ config, request }) as Record<string, unknown>;
}

export function platformListAccounts(config: Record<string, unknown>): Array<Record<string, unknown>> {
  return (am.platformApi.listAccounts({ config }) as Array<Record<string, unknown>>) ?? [];
}

export function platformListAccountGroups(
  config: Record<string, unknown>,
): Array<Record<string, unknown>> {
  return (am.platformApi.listAccountGroups({ config }) as Array<Record<string, unknown>>) ?? [];
}

export function platformUpdateAccount(
  config: Record<string, unknown>,
  accountId: number,
  update: Record<string, unknown>,
): void {
  am.platformApi.updateAccount({ config, accountId, update });
}

export function platformDeleteAccount(
  config: Record<string, unknown>,
  accountId: number,
): void {
  am.platformApi.deleteAccount({ config, accountId });
}

export function platformMirasimLoginStart(
  config: Record<string, unknown>,
  proxy: string,
  email: string,
): Record<string, unknown> {
  return am.platformApi.mirasimLogin({
    action: 'start',
    config,
    proxy,
    email,
  }) as Record<string, unknown>;
}

export function platformMirasimLoginFinish(
  config: Record<string, unknown>,
  flowId: string,
  callback: string,
): Record<string, unknown> {
  return am.platformApi.mirasimLogin({
    action: 'finish',
    config,
    flowId,
    callback,
  }) as Record<string, unknown>;
}

export function platformListProxies(
  config: Record<string, unknown>,
): Array<Record<string, unknown>> {
  return (am.platformApi.listProxies({ config }) as Array<Record<string, unknown>>) ?? [];
}

export function platformBatchCreateAPIKeyAccounts(
  config: Record<string, unknown>,
  requests: Array<Record<string, unknown>>,
): Array<{ id: number; name: string; platform: string }> {
  return (
    am.platformApi.batchCreateAPIKeyAccounts({
      config: config as unknown as Parameters<typeof am.platformApi.batchCreateAPIKeyAccounts>[0]['config'],
      requests: requests as unknown as Parameters<typeof am.platformApi.batchCreateAPIKeyAccounts>[0]['requests'],
    }) ?? []
  );
}

export function platformBulkSetAccountsSchedulable(
  config: Record<string, unknown>,
  accountIds: number[],
  schedulable: boolean,
): void {
  am.platformApi.bulkSetAccountsSchedulable({
    config: config as unknown as Parameters<typeof am.platformApi.bulkSetAccountsSchedulable>[0]['config'],
    accountIds,
    schedulable,
  });
}

export function platformFindAccountByEmail(
  config: Record<string, unknown>,
  email: string,
): { account: Record<string, unknown>; found: boolean } {
  return am.platformApi.findAccountByEmail({
    config: config as unknown as Parameters<typeof am.platformApi.findAccountByEmail>[0]['config'],
    email,
  }) as unknown as { account: Record<string, unknown>; found: boolean };
}

export function platformFindAbnormalAccountByEmail(
  config: Record<string, unknown>,
  email: string,
): { account: Record<string, unknown>; found: boolean } {
  return am.platformApi.findAbnormalAccountByEmail({
    config: config as unknown as Parameters<typeof am.platformApi.findAbnormalAccountByEmail>[0]['config'],
    email,
  }) as unknown as { account: Record<string, unknown>; found: boolean };
}

export function platformFindAbnormalCleanupCandidate(
  config: Record<string, unknown>,
  email: string,
): { account: Record<string, unknown>; reason: string; found: boolean } {
  return am.platformApi.findAbnormalCleanupCandidate({
    config: config as unknown as Parameters<typeof am.platformApi.findAbnormalCleanupCandidate>[0]['config'],
    email,
  }) as unknown as { account: Record<string, unknown>; reason: string; found: boolean };
}

export function platformDeleteAccountsByEmail(
  config: Record<string, unknown>,
  email: string,
): Array<Record<string, unknown>> {
  return (
    (am.platformApi.deleteAccountsByEmail({
      config: config as unknown as Parameters<typeof am.platformApi.deleteAccountsByEmail>[0]['config'],
      email,
    }) as unknown as Array<Record<string, unknown>>) ?? []
  );
}

// --- Emulator ---

export function emulatorListAgents(): Array<Record<string, unknown>> {
  return (am.emulator.listAgents({}) as Array<Record<string, unknown>>) ?? [];
}

export function emulatorListReadyAgents(): Array<Record<string, unknown>> {
  return (am.emulator.listReadyAgents({}) as Array<Record<string, unknown>>) ?? [];
}

export function emulatorListInstances(targetAgentId = ''): Array<Record<string, unknown>> {
  return (am.emulator.listInstances({ targetAgentId }) as Array<Record<string, unknown>>) ?? [];
}

export function emulatorManageInstance(
  agentId: string,
  request: Record<string, unknown>,
): Record<string, unknown> {
  return am.emulator.manageInstance({ agentId, request }) as Record<string, unknown>;
}

export function emulatorAcquire(request: Record<string, unknown>): Record<string, unknown> {
  return am.emulator.acquire({ request }) as Record<string, unknown>;
}

export function emulatorRelease(
  node: Record<string, unknown>,
  release: { action: string },
): void {
  am.emulator.release({ node, release });
}

export function emulatorReleaseScope(
  scopeId: string,
  release: { action: string },
): { released: number } {
  return am.emulator.releaseScope({ scopeId, release }) as { released: number };
}

export function emulatorExecuteAction(
  node: Record<string, unknown>,
  request: Record<string, unknown>,
): Record<string, unknown> {
  return am.emulator.executeAction({ node, request }) as Record<string, unknown>;
}

export function emulatorDumpUI(node: Record<string, unknown>): Record<string, unknown> {
  return am.emulator.dumpUI({ node }) as Record<string, unknown>;
}

export function emulatorQueryNodes(
  node: Record<string, unknown>,
  selector: Record<string, unknown>,
): Array<Record<string, unknown>> {
  return (am.emulator.queryNodes({ node, selector }) as Array<Record<string, unknown>>) ?? [];
}

export function emulatorWaitNode(
  node: Record<string, unknown>,
  selector: Record<string, unknown>,
  timeoutMs: number,
): Record<string, unknown> {
  return am.emulator.waitNode({ node, selector, timeoutMs }) as Record<string, unknown>;
}

export function emulatorWaitAny(
  node: Record<string, unknown>,
  branches: Array<{ name: string; selector: Record<string, unknown> }>,
  timeoutMs: number,
): { branch: string; node: Record<string, unknown> } {
  return am.emulator.waitAny({ node, branches, timeoutMs }) as {
    branch: string;
    node: Record<string, unknown>;
  };
}

export function emulatorClickNode(
  node: Record<string, unknown>,
  selector: Record<string, unknown>,
  timeoutMs: number,
): Record<string, unknown> {
  return am.emulator.clickNode({ node, selector, timeoutMs }) as Record<string, unknown>;
}

export function emulatorFillNode(
  node: Record<string, unknown>,
  selector: Record<string, unknown>,
  text: string,
  timeoutMs: number,
): Record<string, unknown> {
  return am.emulator.fillNode({ node, selector, text, timeoutMs }) as Record<string, unknown>;
}

export function emulatorScrollToNode(
  node: Record<string, unknown>,
  selector: Record<string, unknown>,
  maxSwipes: number,
  direction = 'down',
): Record<string, unknown> {
  return am.emulator.scrollToNode({
    node,
    selector,
    maxSwipes,
    direction,
  }) as Record<string, unknown>;
}

export function emulatorScreenshot(
  node: Record<string, unknown>,
  options?: { method?: string; format?: string; quality?: number },
): Record<string, unknown> {
  return am.emulator.screenshot({ node, ...options }) as Record<string, unknown>;
}

export function emulatorTap(node: Record<string, unknown>, x: number, y: number): void {
  am.emulator.tap({ node, x, y });
}

export function emulatorSwipe(
  node: Record<string, unknown>,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  durationMs: number,
): void {
  am.emulator.swipe({ node, x1, y1, x2, y2, durationMs });
}

export function emulatorKeyEvent(node: Record<string, unknown>, keyCode: number): void {
  am.emulator.keyEvent({ node, keyCode });
}

export function emulatorInputText(node: Record<string, unknown>, text: string): void {
  am.emulator.inputText({ node, text });
}

export function emulatorLaunchApp(
  node: Record<string, unknown>,
  packageName: string,
  activity = '',
): void {
  am.emulator.launchApp({ node, packageName, activity });
}

export function emulatorStopApp(node: Record<string, unknown>, packageName: string): void {
  am.emulator.stopApp({ node, packageName });
}

export function emulatorInstallAPK(
  node: Record<string, unknown>,
  apkBytes: Uint8Array | string,
  grantPermissions = true,
): void {
  const apkBase64 = typeof apkBytes === 'string' ? apkBytes : bytesToBase64(apkBytes);
  am.emulator.installAPK({ node, apkBase64, grantPermissions });
}

export function emulatorHasPackage(node: Record<string, unknown>, packageName: string): boolean {
  const res = am.emulator.hasPackage({ node, packageName }) as { hasPackage?: boolean } | null;
  return Boolean(res?.hasPackage);
}

export function emulatorCurrentForeground(
  node: Record<string, unknown>,
): { package: string; focus: string } {
  return am.emulator.currentForeground({ node }) as { package: string; focus: string };
}

export function emulatorPushFile(
  node: Record<string, unknown>,
  remotePath: string,
  content: Uint8Array | string,
): void {
  const contentBase64 = typeof content === 'string' ? content : bytesToBase64(content);
  am.emulator.pushFile({ node, remotePath, contentBase64 });
}

export function emulatorPullFile(node: Record<string, unknown>, remotePath: string): Uint8Array {
  const res = am.emulator.pullFile({ node, remotePath }) as { contentBase64?: string } | null;
  return base64ToBytes(res?.contentBase64 ?? '');
}

export function emulatorShell(node: Record<string, unknown>, command: string): string {
  const res = am.emulator.shell({ node, command }) as { output?: string } | null;
  return String(res?.output ?? '');
}

export function emulatorSetProxy(
  node: Record<string, unknown>,
  binding: Record<string, unknown>,
  mode = 'transparent',
): Record<string, unknown> {
  return am.emulator.setProxy({ node, binding, mode }) as Record<string, unknown>;
}

export function emulatorClearProxy(node: Record<string, unknown>): Record<string, unknown> {
  return am.emulator.clearProxy({ node }) as Record<string, unknown>;
}

export function emulatorProbeNetwork(node: Record<string, unknown>, targetUrl: string): string {
  const res = am.emulator.probeNetwork({ node, targetUrl }) as { result?: string } | null;
  return String(res?.result ?? '');
}

// --- NexBrowser ---

export function nexbrowserEnsureIdentity(
  account: Record<string, unknown>,
): Record<string, unknown> {
  return am.nexbrowser.ensureIdentity({ account }) as Record<string, unknown>;
}

export function nexbrowserPrepareAccount(
  request: Record<string, unknown>,
): Record<string, unknown> {
  return am.nexbrowser.prepareAccount({ request }) as Record<string, unknown>;
}

export function nexbrowserSyncEntitlement(
  request: Record<string, unknown>,
): Record<string, unknown> {
  return am.nexbrowser.syncEntitlement({ request }) as Record<string, unknown>;
}

export function nexbrowserExtract(request: Record<string, unknown>): Record<string, unknown> {
  return am.nexbrowser.extract({ request }) as Record<string, unknown>;
}

// --- WhatsApp ---

export function whatsappHealth(config: Record<string, unknown>): Record<string, unknown> {
  return am.whatsapp.health({ config }) as Record<string, unknown>;
}

export function whatsappProbePhoneSMS(
  config: Record<string, unknown>,
  phone: Record<string, unknown>,
): Record<string, unknown> {
  return am.whatsapp.probePhoneSMS({ config, phone }) as Record<string, unknown>;
}

export function whatsappStartRegistration(
  config: Record<string, unknown>,
  phone: Record<string, unknown>,
): Record<string, unknown> {
  return am.whatsapp.startRegistration({ config, phone }) as Record<string, unknown>;
}

export function whatsappSubmitRegistrationOTP(
  config: Record<string, unknown>,
  waAccountId: string,
  verificationRequestId: string,
  otp: string,
): Record<string, unknown> {
  return am.whatsapp.submitRegistrationOTP({
    config,
    waAccountId,
    verificationRequestId,
    otp,
  }) as Record<string, unknown>;
}

export function whatsappCheckLoginState(
  config: Record<string, unknown>,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  return am.whatsapp.checkLoginState({ config, payload }) as Record<string, unknown>;
}

// --- Documents ---

export function documentGet<T = unknown>(
  key: string,
  collection = 'default',
): { value: T | null; exists: boolean } {
  return am.documents.get({ collection, key }) as { value: T | null; exists: boolean };
}

export function documentList<T = unknown>(collection = 'default'): T[] {
  return (am.documents.list({ collection }) as T[]) ?? [];
}

export function documentPut<T = unknown>(
  key: string,
  value: unknown,
  collection = 'default',
): T {
  return am.documents.put({ collection, key, value }) as T;
}

export function documentDelete(key: string, collection = 'default'): boolean {
  const res = am.documents.delete({ collection, key }) as { deleted?: boolean } | null;
  return Boolean(res?.deleted);
}

// --- PersistentData ---

export function persistentDataGet(): Record<string, unknown> {
  return (am.persistentData.get({}) as Record<string, unknown>) ?? {};
}

export function persistentDataUpdate(params: {
  set?: Record<string, unknown>;
  delete?: string[];
}): Record<string, unknown> {
  return (am.persistentData.update(params) as Record<string, unknown>) ?? {};
}

// --- State (ephemeral plugin partition + locks + CAS) ---

export function stateGet<T = unknown>(key: string): { value: T | null; exists: boolean } {
  return am.state.get({ key }) as { value: T | null; exists: boolean };
}

export function stateSet(key: string, value: unknown, ttlMs = 0): void {
  am.state.set({ key, value, ...(ttlMs > 0 ? { ttlMs } : {}) });
}

export function stateDelete(key: string): boolean {
  const res = am.state.delete({ key }) as { deleted?: boolean } | null;
  return Boolean(res?.deleted);
}

export function stateCas(
  key: string,
  expected: unknown,
  next: unknown,
  ttlMs = 0,
): boolean {
  const res = am.state.cas({
    key,
    expected,
    next,
    ...(ttlMs > 0 ? { ttlMs } : {}),
  }) as { swapped?: boolean } | null;
  return Boolean(res?.swapped);
}

export function stateLock(
  key: string,
  ttlMs = 0,
): { token: string; acquired: boolean } {
  return am.state.lock({ key, ...(ttlMs > 0 ? { ttlMs } : {}) }) as {
    token: string;
    acquired: boolean;
  };
}

export function stateUnlock(key: string, token: string): void {
  am.state.unlock({ key, token });
}

// --- Tasks ---

export function tasksListGroups(): Array<Record<string, unknown>> {
  return (am.tasks.listGroups({}) as Array<Record<string, unknown>>) ?? [];
}

export function tasksCreateGroup(name: string): Record<string, unknown> {
  return am.tasks.createGroup({ name }) as Record<string, unknown>;
}

export function tasksCreateTask(task: Record<string, unknown>): Record<string, unknown> {
  return am.tasks.createTask({ task }) as Record<string, unknown>;
}

export function tasksGetTask(id: string): Record<string, unknown> {
  return am.tasks.getTask({ id }) as Record<string, unknown>;
}

export function tasksUpdateTask(task: Record<string, unknown>): Record<string, unknown> {
  return am.tasks.updateTask({ task }) as Record<string, unknown>;
}

export function tasksDeleteTask(id: string): boolean {
  const res = am.tasks.deleteTask({ id }) as { deleted?: boolean } | null;
  return Boolean(res?.deleted);
}

export function tasksStartTask(id: string, options?: Record<string, unknown>): unknown {
  return am.tasks.startTask({ id, options });
}

export function tasksStopTask(id: string): unknown {
  return am.tasks.stopTask({ id });
}

export function tasksForceStopTask(id: string): unknown {
  return am.tasks.forceStopTask({ id });
}

export function tasksSnapshot(): Record<string, unknown> {
  return am.tasks.snapshot({}) as Record<string, unknown>;
}

export function tasksRuntimeLogs(
  id: string,
  sessionId = '',
  workerIndex = 0,
): Record<string, unknown> {
  return am.tasks.runtimeLogs({ id, sessionId, workerIndex }) as Record<string, unknown>;
}

// --- Runtime ---

export function runtimeLog(level: 'info' | 'warn' | 'error', message: string, fields?: unknown): void {
  am.log[level](message, fields);
}

export function runtimeLogEvent(event: {
  level: string;
  message: string;
  kind?: string;
  slot?: string;
  overviewMessage?: string;
}): void {
  am.runtime.logEvent(event);
}

export function runtimeExportLine(line: string): void {
  am.runtime.exportLine({ line });
}

export function runtimeReportIssue(issue: Record<string, unknown>): void {
  am.runtime.reportIssue(issue);
}

export function runtimeSetRunAccount(account: { pool: string; id: string }, email: string): void {
  am.runtime.setRunAccount({ account, email });
}

export function runtimeSetRunProxy(binding: Record<string, unknown>): void {
  am.runtime.setRunProxy({ binding });
}

export function runtimeSetLastProxy(binding: Record<string, unknown>): void {
  am.runtime.setLastProxy({ binding });
}

export function runtimeSetPhoneVerification(phoneNumber: string, code: string): void {
  am.runtime.setPhoneVerification({ phoneNumber, code });
}

export function runtimeAddSummaryCounter(counter: string, delta = 1): void {
  am.runtime.addSummaryCounter({ counter, delta });
}

export function runtimeSaveDebugArtifact(
  name: string,
  extension: string,
  payload: Uint8Array | string,
): { fileName: string; scopeId: string; url: string } {
  const payloadBase64 = typeof payload === 'string' ? payload : bytesToBase64(payload);
  const res = am.runtime.saveDebugArtifact({ name, extension, payloadBase64 });
  return {
    fileName: String(res?.fileName ?? ''),
    scopeId: String(res?.scopeId ?? ''),
    url: String(res?.url ?? ''),
  };
}

export function runtimeWaitSignal(): Record<string, unknown> {
  return am.runtime.waitSignal({}) as Record<string, unknown>;
}

export function runtimeStateGet(key: string): { value: string; exists: boolean } {
  return am.runtime.stateGet({ key }) as { value: string; exists: boolean };
}

export function runtimeStateSet(key: string, value: string): void {
  am.runtime.stateSet({ key, value });
}

export function runtimeStepOutputGet<T = unknown>(stepId: string): T {
  return am.runtime.stepOutputGet({ stepId }) as T;
}

export function runtimeNow(timezone?: string): {
  unixMs: number;
  timezone?: string;
  offsetMinutes?: number;
  zoneName?: string;
} {
  return am.runtime.now(timezone ? { timezone } : undefined);
}

export function runtimeSleep(ms: number): { sleptMs: number } {
  return am.runtime.sleep({ ms });
}

export function runtimeReadAsset(params: {
  path: string;
  encoding?: 'base64' | 'utf8';
  offset?: number;
  limit?: number;
  outputMode?: 'base64' | 'utf8' | 'blob';
}) {
  return am.runtime.readAsset(params);
}

export function runtimeReadAssetBytes(path: string): Uint8Array {
  const res = am.runtime.readAsset({ path, outputMode: 'base64' });
  return base64ToBytes(res.data ?? '');
}
