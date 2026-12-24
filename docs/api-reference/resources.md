# 业务资源与自动化设备 API 参考

本文档涵盖以下 9 个命名空间共 **95 项**主机能力：`accountPool` (27)、`mail` (2)、`sms` (5)、`totp` (1)、`captchaVlm` (4)、`platformApi` (16)、`emulator` (31)、`nexbrowser` (4)、`whatsapp` (5)。

---

## 1. `accountPool` 命名空间（27 项）

需在 `manifest.capabilities` 声明 `"accountPool"`。

### 通用池查询、认领与状态管理（9 项）
- `accountPool.resolvePool`：
  ```ts
  am.accountPool.resolvePool(params: {
    request: {
      taskType?: string;
      taskId?: string;
      leaseScope?: string;
      pool?: string;
      accountDomain?: string;
      manualAccountRef?: { pool: string; id: string };
      manualAccountEmail?: string;
      manualAccountPools?: string[];
      generatedAccountName?: string;
      generatedMailReceiverId?: string;
      accountSelectionMode?: string;
      accountStatusFilters?: string[];
      accountGroupFilters?: string[];
      filterMode?: string;
      includeUnavailableAccounts?: boolean;
      pluginDataFilters?: Array<{
        pluginId: string;
        key: string;
        operator: string;
        values: string[];
      }>;
    };
  }): {
    pool: string;
    accountDomain: string;
    total: number;
    account: Record<string, unknown>;
  }
  ```
- `accountPool.listAccounts`：
  ```ts
  am.accountPool.listAccounts(params: {
    request: {
      pool: string;
      accountEmail?: string;
      accountDomain?: string;
      allowAnyAccountDomain?: boolean;
      includeUnavailableAccounts?: boolean;
      accountStatusFilters?: string[];
      accountGroupFilters?: string[];
      filterMode?: string;
      pluginDataFilters?: Array<{
        pluginId: string;
        key: string;
        operator: string;
        values: string[];
      }>;
    };
  }): Array<{
    ownerScope?: string;
    id: string;
    pool: string;
    email: string;
    password?: string;
    provider?: string;
    status: string;
    groupIds?: number[];
    pluginData?: Record<string, Record<string, string>>;
    createdAt?: number;
    updatedAt?: number;
  }>
  ```
- `accountPool.listOutlookAccounts`：`am.accountPool.listOutlookAccounts(params?: Record<string, never>)` -> `OutlookAccount[]`
- `accountPool.listGroups`：`am.accountPool.listGroups(params: { pool: string })` -> `Array<{ id: number; name: string; description: string; color: string; sortOrder: number; memberCount: number; createdAt: number; updatedAt: number }>`
- `accountPool.claimAccount`：`am.accountPool.claimAccount({ request: { taskType: string; taskId: string; leaseScope?: string; accountRef: { pool: string; id: string } } })` -> `null`
- `accountPool.releaseTaskAccounts`：`am.accountPool.releaseTaskAccounts({ taskId: string })` -> `null`
- `accountPool.setStatus`：`am.accountPool.setStatus({ account: { pool: string; id: string }; status: string })` -> `null`
- `accountPool.setPluginData`：`am.accountPool.setPluginData({ account: { pool: string; id: string }; pluginId: string; values: Record<string, string> })` -> `null`
- `accountPool.touchAccount`：`am.accountPool.touchAccount({ account: { pool: string; id: string } })` -> `null`

### 专用池扩展读写（18 项）
- `accountPool.listCloudflareDomains`：`am.accountPool.listCloudflareDomains(params?: Record<string, unknown>)` -> `{ domains: string[] }`（获取当前已配置的 Cloudflare 邮箱域名列表）
- `accountPool.deleteOutlookWithAliases`：`am.accountPool.deleteOutlookWithAliases({ accountId: string })` -> `{ deleted: boolean; deletedAliases: number }`（删除指定 Outlook 账号及其关联别名；`accountId` 为空时返 `INVALID_ARGUMENT`）
- `accountPool.findGoogleByEmail`：`am.accountPool.findGoogleByEmail({ email: string })` -> `{ account: GoogleAccount; found: boolean }`
- `accountPool.upsertGoogle`：`am.accountPool.upsertGoogle({ input: { email: string; password?: string; clientId?: string; clientSecret?: string; token?: string; phoneCodeUrl?: string; twoFactorSecret?: string; twoFactorSource?: string; twoFactorUrlHintMissed?: string; phoneNumber?: string; recoveryEmail?: string; status?: string } })` -> `GoogleAccount`
- `accountPool.saveUMGC`：`am.accountPool.saveUMGC({ input: { email: string; password?: string; applyEmail?: string; studentId?: string; status?: string; pluginData?: Record<string, Record<string, string>> } })` -> `UMGCAccount`
- `accountPool.findUMGC`：`am.accountPool.findUMGC({ id: string })` -> `{ account: UMGCAccount; found: boolean }`
- `accountPool.listOAuthClients`：`am.accountPool.listOAuthClients({ provider?: string })` -> `Array<{ ownerScope: string; id: string; projectName: string; clientId: string; clientSecret: string; provider: string; status: string; authorizedCount: number; createdAt: number; updatedAt: number }>`
- `accountPool.findOAuthClient`：`am.accountPool.findOAuthClient({ id: string })` -> `{ client: OAuthClient; found: boolean }`
- `accountPool.incrementOAuthClientAuthorizedCount`：`am.accountPool.incrementOAuthClientAuthorizedCount({ clientId: string })` -> `null`
- `accountPool.listICloudReceivers`：`am.accountPool.listICloudReceivers({})` -> `Array<{ ownerScope: string; id: string; mailAccount: string; mailAppPassword: string; status: string; createdAt: number; updatedAt: number }>`
- `accountPool.createOutlookAlias`：`am.accountPool.createOutlookAlias({ input: { email: string; parentAccountId: string; generatedAt?: number; status?: string } })` -> `OutlookAliasAccount`
- `accountPool.outlookAliasParentCandidates`：`am.accountPool.outlookAliasParentCandidates({ maxAliasCount: number; generatedBefore: number })` -> `{ ids: string[] }`
- `accountPool.outlookAliasCount`：`am.accountPool.outlookAliasCount({ accountId: string })` -> `{ count: number }`
- `accountPool.markOutlookAliasRoundCompleted`：`am.accountPool.markOutlookAliasRoundCompleted({ accountId: string; generatedAt: number })` -> `null`
- `accountPool.outlookRecoveryEmail`：`am.accountPool.outlookRecoveryEmail({ accountId: string })` -> `{ recoveryEmail: string }`
- `accountPool.updateOutlookRecovery`：`am.accountPool.updateOutlookRecovery({ accountId: string; recoveryEmail: string })` -> `null`
- `accountPool.updateOutlookToken`：
  ```ts
  am.accountPool.updateOutlookToken(
    params:
      | { ref: { pool: string; id: string }; refreshToken: string }
      | { account: { pool: string; id: string }; refreshToken: string },
  ): { updated: boolean }
  ```
- `accountPool.recordProfileLaunch`：`am.accountPool.recordProfileLaunch({ account: { pool: string; id: string }; entry: { id: string; timestamp: number; source: 'manual' | 'task'; taskName?: string; proxyLabel?: string; proxySource?: string; ipAddress?: string; countryCode?: string; location?: string; ipType?: string; asn?: string; ipPureRisk?: number; ping0Risk?: number; fraudScore?: number } })` -> `{ pool: string; accountId: string; note: string; lastLaunchAt: number; proxyHistory: Array<Record<string, unknown>>; sortKey?: string; sortUpdatedAt?: number; updatedAt: number }`

- **常见错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`、`INVALID_ARGUMENT`

---

## 2. `mail` 命名空间（2 项）

需声明 `"mail"`。

- `mail.listMessages`：
  ```ts
  am.mail.listMessages(params: {
    query: {
      accountRef: { pool: string; id: string };
      mailbox?: string;
      includeJunk?: boolean;
      limit?: number;
      search?: string;
      includeBody?: boolean;
      messageId?: string;
    };
  }): Array<{
    id: string;
    driver: string;
    accountId: string;
    direction: string;
    mailbox: string;
    from: string;
    to: string;
    subject: string;
    preview?: string;
    body: string;
    bodyHtml?: string;
    timestamp: number;
  }>
  ```
- `mail.getMessage`：
  ```ts
  am.mail.getMessage(params: {
    query: {
      accountRef: { pool: string; id: string };
      messageId: string;
      mailbox?: string;
      includeBody?: boolean;
    };
  }): {
    message: Record<string, unknown>;
    found: boolean;
  }
  ```

- **常见错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

---

## 3. `sms` 命名空间（5 项）

需声明 `"sms"`。通过当前任务运行时 SMS 执行会话分配租约 `leaseId` 并接收验证码。

- `sms.enabled`：`am.sms.enabled(params?: Record<string, never>)` -> `{ enabled: boolean }`
- `sms.acquirePhone`：
  ```ts
  am.sms.acquirePhone(params?: Record<string, never>): {
    leaseId: string;
    phoneNumber: string;
    e164Number: string;
    callingCode: string;
    nationalNumber: string;
    countryCode: string;
    countryName: string;
    reused: boolean;
  }
  ```
- `sms.waitCode`：`am.sms.waitCode({ leaseId: string })` -> `{ code: string; receivedAt: number }`
- `sms.prepareAdditionalCode`：`am.sms.prepareAdditionalCode({ leaseId: string })` -> `null`
- `sms.reportUsage`：`am.sms.reportUsage({ leaseId: string; result: 'success' | 'failure' | 'rejected' })` -> `null`

- **常见错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

---

## 4. `totp` 命名空间（1 项）

需声明 `"totp"`。纯本地计算，无外部网络或服务依赖。

- `totp.generate`：
  ```ts
  am.totp.generate(params: {
    secret?: string;
    uri?: string;
    unix?: number;
  }): {
    password: string;
    generatedAt: number;
    period: number;
    remainingSeconds: number;
  }
  ```
- **说明**：传入 `uri`（`otpauth://totp/...`）时优先使用 `uri`（从中解析 `secret`、`algorithm`、`digits`、`period`），否则使用 `secret`（Base32 密钥，自动忽略空格与连字符）；`unix` 省略或传 `0` 时按当前时间计算。结果字段为 `password`、`generatedAt`、`period`、`remainingSeconds`。
- **错误码**：`CAPABILITY_DENIED`

```ts
const code = am.totp.generate({ secret: twoFactorSecret });
am.log.info('生成动态验证码', { password: code.password, ttl: code.remainingSeconds });
```

---

## 5. `captchaVlm` 命名空间（4 项）

需声明 `"captchaVlm"`。

- `captchaVlm.availableFor`：`am.captchaVlm.availableFor({ captchaType: 'recaptcha_v2' | 'hcaptcha' })` -> `{ available: boolean }`
- `captchaVlm.configurationError`：`am.captchaVlm.configurationError(params?: Record<string, never>)` -> `{ configured: boolean; error: string }`
- `captchaVlm.recognizeHcaptcha`：
  ```ts
  am.captchaVlm.recognizeHcaptcha(params: {
    request: {
      kind: string;
      prompt: string;
      rows: number;
      cols: number;
      imageBase64: string;
      exampleImageBase64?: string;
      imageWidth: number;
      imageHeight: number;
      frames?: string[];
    };
  }): {
    action: string;
    cells?: number[];
    points?: Array<{ x: number; y: number }>;
    drags?: Array<{ from: { x: number; y: number }; to: { x: number; y: number } }>;
    confidence?: number;
    multiFrame?: boolean;
    durationMs: number;
  }
  ```
- `captchaVlm.recognizeRecaptchaGrid`：
  ```ts
  am.captchaVlm.recognizeRecaptchaGrid(params: {
    request: {
      type?: string;
      prompt: string;
      rows?: number;
      cols?: number;
      imageBase64: string;
      imageSource?: string;
      imageWidth?: number;
      imageHeight?: number;
      candidateCells?: number[];
      timeoutSeconds?: number;
    };
  }): Record<string, unknown>
  ```

- **常见错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

---

## 6. `platformApi` 命名空间（16 项）

需声明 `"platformApi"`。与管理员或用户配置的外部授权平台（Codex2API / Sub2API 等）交互。`config` 为 `{ platform: string; url: string; adminKey: string }`。

- `platformApi.generateOAuthAuthURL`：`am.platformApi.generateOAuthAuthURL({ config })` -> `{ authUrl: string; sessionId: string; state: string }`
- `platformApi.exchangeOAuthCallback`：`am.platformApi.exchangeOAuthCallback({ config, request: { callbackUrl: string; sessionId?: string; expectedState?: string; accountEmail?: string; workspaceMode?: string } })` -> `{ id: number; email: string; planType: string; updated: boolean; message: string }`
- `platformApi.authorizeGrokSSO`：`am.platformApi.authorizeGrokSSO({ config, request: { sso: string } })` -> `{ accountId: number; email: string }`
- `platformApi.importAccounts`：`am.platformApi.importAccounts({ config, request: { kind: string; filename?: string; format?: string; name?: string; content: string; proxyUrl?: string; allowDuplicate?: boolean } })` -> `{ type?: string; account_id?: number; status?: string; result?: string; message?: string; current?: number; total?: number; success?: number; updated?: number; skipped?: number; duplicate?: number; failed?: number; imported?: number }`（`content` 为 Base64 编码字节内容）
- `platformApi.batchCreateAPIKeyAccounts`：`am.platformApi.batchCreateAPIKeyAccounts({ config, requests: Array<{ name: string; platform: string; baseUrl: string; apiKey: string; proxyId?: number | null; concurrency?: number; priority?: number; rateMultiplier?: number | null }> })` -> `Array<{ id: number; name: string; platform: string }>`
- `platformApi.listAccounts`：`am.platformApi.listAccounts({ config })` -> `Array<{ id: number; email: string; chatgptAccountId: string; status: string; errorMessage: string; atOnly: boolean; groupIds: number[]; createdAt: string }>`
- `platformApi.listAccountGroups`：`am.platformApi.listAccountGroups({ config })` -> `Array<{ id: number; name: string; description: string; color: string; sortOrder: number; memberCount: number; createdAt: string; updatedAt: string }>`
- `platformApi.updateAccount`：`am.platformApi.updateAccount({ config, accountId: number, update: { groupIds?: number[]; disable?: boolean } })` -> `null`
- `platformApi.bulkSetAccountsSchedulable`：`am.platformApi.bulkSetAccountsSchedulable({ config, accountIds: number[]; schedulable: boolean })` -> `null`
- `platformApi.findAccountByEmail`：`am.platformApi.findAccountByEmail({ config, email: string })` -> `{ account: PlatformAccount; found: boolean }`
- `platformApi.findAbnormalAccountByEmail`：`am.platformApi.findAbnormalAccountByEmail({ config, email: string })` -> `{ account: PlatformAccount; found: boolean }`
- `platformApi.findAbnormalCleanupCandidate`：`am.platformApi.findAbnormalCleanupCandidate({ config, email: string })` -> `{ account: PlatformAccount; reason: string; found: boolean }`
- `platformApi.deleteAccount`：`am.platformApi.deleteAccount({ config, accountId: number })` -> `null`
- `platformApi.deleteAccountsByEmail`：`am.platformApi.deleteAccountsByEmail({ config, email: string })` -> `PlatformAccount[]`
- `platformApi.mirasimLogin`：
  - 开始流程：`am.platformApi.mirasimLogin({ action: 'start', config, proxy?: string, email?: string })` -> `{ flowId: string; authorizeUrl: string; expiresAt: number }`
  - 完成回调：`am.platformApi.mirasimLogin({ action: 'finish', config, flowId: string, callback: string })` -> `{ status: string; accountId: string; email: string }`
- `platformApi.listProxies`：`am.platformApi.listProxies({ config })` -> `Array<{ id: number; name: string; protocol: string; host: string; port: number; status: string }>`

- **常见错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

---

## 7. `emulator` 命名空间（31 项）

需声明 `"emulator"`。运行期操作统一接收 `acquire` 返回的 `node` 对象（`emulator.Node`）。

### 节点与实例生命周期管理（7 项）
- `emulator.listAgents`：`am.emulator.listAgents(params?: Record<string, never>)` -> `AgentInfo[]`
- `emulator.listReadyAgents`：`am.emulator.listReadyAgents(params?: Record<string, never>)` -> `AgentInfo[]`
- `emulator.listInstances`：`am.emulator.listInstances({ targetAgentId?: string })` -> `Array<{ agentId: string; agentName: string; instance: InstanceInfo }>`
- `emulator.manageInstance`：`am.emulator.manageInstance({ agentId: string; request: { agentId?: string; action: string; vmIndex?: number; templateIndex?: number; name?: string; androidVersion?: string; miniDisk?: boolean; settings?: Record<string, string>; display?: Record<string, unknown>; identity?: Record<string, unknown> } })` -> `{ agentId?: string; action: string; vmIndex: number; instance?: InstanceInfo }`
- `emulator.acquire`：`am.emulator.acquire({ request: { ownerScope?: string; targetAgentId?: string; nodeId?: string; name?: string; scopeId?: string; ownerId?: string; workerIndex?: number; runIndex?: number; mode: 'clone_template' | 'reuse_instance' | 'create_fresh'; templateIndex?: number; vmIndex?: number; androidVersion?: string; display?: Record<string, unknown>; identity?: Record<string, unknown>; hideWindow?: boolean; proxy?: Record<string, unknown>; waitReadyTimeoutMs?: number } })` -> `EmulatorNode`
- `emulator.release`：`am.emulator.release({ node: EmulatorNode; release: { action?: 'keep_running' | 'shutdown_keep' | 'shutdown_delete' } })` -> `null`
- `emulator.releaseScope`：`am.emulator.releaseScope({ scopeId: string; release: { action?: 'keep_running' | 'shutdown_keep' | 'shutdown_delete' } })` -> `{ released: number }`

### UI 树检查与交互动作（13 项）
- `emulator.executeAction`：`am.emulator.executeAction({ node: EmulatorNode; request: { type: string; params?: Record<string, unknown>; waitMillis?: number } })` -> `Record<string, unknown>`
- `emulator.dumpUI`：`am.emulator.dumpUI({ node: EmulatorNode })` -> `{ nodes: UINode[]; count: number; durationMs: number }`
- `emulator.queryNodes`：`am.emulator.queryNodes({ node: EmulatorNode; selector: EmulatorSelector })` -> `UINode[]`
- `emulator.waitNode`：`am.emulator.waitNode({ node: EmulatorNode; selector: EmulatorSelector; timeoutMs?: number })` -> `UINode`
- `emulator.waitAny`：`am.emulator.waitAny({ node: EmulatorNode; branches: Array<{ name: string; selector: EmulatorSelector }>; timeoutMs?: number })` -> `{ branch: string; node: UINode }`
- `emulator.clickNode`：`am.emulator.clickNode({ node: EmulatorNode; selector: EmulatorSelector; timeoutMs?: number })` -> `UINode`
- `emulator.fillNode`：`am.emulator.fillNode({ node: EmulatorNode; selector: EmulatorSelector; text: string; timeoutMs?: number })` -> `UINode`
- `emulator.scrollToNode`：`am.emulator.scrollToNode({ node: EmulatorNode; selector: EmulatorSelector; maxSwipes?: number; direction?: string })` -> `UINode`
- `emulator.screenshot`：`am.emulator.screenshot({ node: EmulatorNode; method?: string; format?: string; quality?: number })` -> `{ format: string; method: string; width: number; height: number; imageBase64: string; durationMs: number }`
- `emulator.tap`：`am.emulator.tap({ node: EmulatorNode; x: number; y: number })` -> `null`
- `emulator.swipe`：`am.emulator.swipe({ node: EmulatorNode; x1: number; y1: number; x2: number; y2: number; durationMs?: number })` -> `null`
- `emulator.keyEvent`：`am.emulator.keyEvent({ node: EmulatorNode; keyCode: number })` -> `null`
- `emulator.inputText`：`am.emulator.inputText({ node: EmulatorNode; text: string })` -> `null`

### 应用、文件传输、Shell 与网络代理（11 项）
- `emulator.launchApp`：`am.emulator.launchApp({ node: EmulatorNode; packageName: string; activity?: string })` -> `null`
- `emulator.stopApp`：`am.emulator.stopApp({ node: EmulatorNode; packageName: string })` -> `null`
- `emulator.installAPK`：`am.emulator.installAPK({ node: EmulatorNode; apkBase64: string; grantPermissions?: boolean })` -> `null`
- `emulator.hasPackage`：`am.emulator.hasPackage({ node: EmulatorNode; packageName: string })` -> `{ hasPackage: boolean }`
- `emulator.currentForeground`：`am.emulator.currentForeground({ node: EmulatorNode })` -> `{ package: string; focus?: string }`
- `emulator.pushFile`：`am.emulator.pushFile({ node: EmulatorNode; remotePath: string; contentBase64: string })` -> `null`
- `emulator.pullFile`：`am.emulator.pullFile({ node: EmulatorNode; remotePath: string })` -> `{ contentBase64: string }`
- `emulator.shell`：`am.emulator.shell({ node: EmulatorNode; command: string })` -> `{ output: string }`
- `emulator.setProxy`：`am.emulator.setProxy({ node: EmulatorNode; binding: Record<string, unknown>; mode?: 'none' | 'transparent' | 'http_proxy' })` -> `EmulatorNode`
- `emulator.clearProxy`：`am.emulator.clearProxy({ node: EmulatorNode })` -> `EmulatorNode`
- `emulator.probeNetwork`：`am.emulator.probeNetwork({ node: EmulatorNode; targetUrl: string })` -> `{ result: string }`

- **常见错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`、`INVALID_PROXY_REF`

---

## 8. `nexbrowser` 命名空间（4 项）

需声明 `"nexbrowser"`。对接 NexBrowser 账号身份准备、订单权益同步及代理节点提取。

- `nexbrowser.ensureIdentity`：`am.nexbrowser.ensureIdentity({ account: NexBrowserAccount })` -> `NexBrowserAccount`
- `nexbrowser.prepareAccount`：`am.nexbrowser.prepareAccount({ request: { account: NexBrowserAccount; client: { apiBaseUrl?: string; appVersion?: string; proxyUrl?: string }; reportDevice?: boolean; requireDeviceReport?: boolean } })` -> `NexBrowserAccount`
- `nexbrowser.syncEntitlement`：`am.nexbrowser.syncEntitlement({ request: { account: NexBrowserAccount; client: { apiBaseUrl?: string; appVersion?: string; proxyUrl?: string }; allowClaim?: boolean; orderTimeout?: number; orderPoll?: number } })` -> `{ account: NexBrowserAccount; order: { id?: number; state?: string; quantity?: number; quantitySuccess?: number; resources?: unknown }; alreadyClaimed: boolean }`
- `nexbrowser.extract`：`am.nexbrowser.extract({ request: { account: NexBrowserAccount; client: { apiBaseUrl?: string; appVersion?: string; proxyUrl?: string }; countryCode?: string; requestedCount?: number; allowClaim?: boolean; reuseOrderResources?: boolean; fallbackToOrderResources?: boolean; reportDevice?: boolean; orderTimeout?: number; orderPoll?: number } })` -> `{ account: NexBrowserAccount; order: { id?: number; state?: string; quantity?: number; quantitySuccess?: number; resources?: unknown }; proxies: Array<{ host?: string; port?: number; username?: string; password?: string; protocol?: string; expireAt?: string; countryCode?: string }>; pullCount: number; reusedResources: boolean }`

- **常见错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`

---

## 9. `whatsapp` 命名空间（5 项）

需声明 `"whatsapp"`。对接后台 wa-app 服务控制 WhatsApp 注册与登录状态检查。`config` 为 `{ baseUrl: string; basicAuthPassword?: string; proxyUrl?: string }`。

- `whatsapp.health`：`am.whatsapp.health({ config })` -> `Record<string, unknown>`
- `whatsapp.probePhoneSMS`：`am.whatsapp.probePhoneSMS({ config, phone: { e164_number?: string; country_calling_code?: string; national_number?: string; country_iso2?: string } })` -> `Record<string, unknown>`
- `whatsapp.startRegistration`：`am.whatsapp.startRegistration({ config, phone: { e164_number?: string; country_calling_code?: string; national_number?: string; country_iso2?: string } })` -> `Record<string, unknown>`
- `whatsapp.submitRegistrationOTP`：`am.whatsapp.submitRegistrationOTP({ config, waAccountId: string; verificationRequestId: string; otp: string })` -> `Record<string, unknown>`
- `whatsapp.checkLoginState`：`am.whatsapp.checkLoginState({ config, payload: Record<string, unknown> })` -> `Record<string, unknown>`

- **常见错误码**：`CAPABILITY_DENIED`、`CAPABILITY_UNAVAILABLE`
