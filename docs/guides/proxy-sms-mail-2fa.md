# 代理、短信、邮箱 OAuth 与本地 2FA

本章说明如何在插件中调用宿主机代理解析与 Resin 出口、短信接码、邮箱读取、Microsoft Outlook OAuth 令牌刷新、本地 TOTP/QR 解码，以及 VLM 与 GPU 批量图像识别。

## 1. 代理与 Resin 出口调用（`proxy`）

插件通过 `proxy.*` 调用统一代理能力，返回标准 `ProxyBinding` 代理绑定对象（包含 `key`、`scheme`、`host`、`port`、`source`、`ipAddress`、`countryCode` 等元数据）。

### 租约、轮换、冷却与切换机制

- **租约与释放（`releaseLease` vs `releaseTask`）**：`proxy.resolveBrowser` 按任务与工作线程上下文分配并持有代理租约：
  - **`proxy.releaseLease({ taskId: workerId })`**：仅释放当前 worker 的租约，并在此刻执行出口冷却（`cooldownTaskIP`）与轮换计数 `usage+1`（`markProxyResult`），除非已标记 `BypassCooldown` 或 `SkipUsage`。串行模式与每轮迭代结束时宿主机不会自动调用 `releaseLease`，需由插件显式调用。
  - **`proxy.releaseTask({ taskId })`**：剥离 `/worker/` 后清除整个父任务所有并发 worker 的内存租约/inflight/管理池/分配/计数，**不执行冷却与 `usage+1`**（DB 级持久化冷却/黑名单/搜索游标保留至任务删除）。并发子 worker 不应调用 `releaseTask`。
- **异常与跳过计数标记（`proxy.reportResult`）**：仅接受 `taskId`、`parentTaskId`、`workerId`、`allocationScope`、`key`、`skipUsage`、`blacklist` 字段（**无 `success` 字段**，未知字段会被 Go 静默忽略）。该接口仅在匹配活跃租约上标记 `blacklist: true` 或 `skipUsage: true`，**不推进轮换计数**（常规路径无需调用 `reportResult`）。
- **任务关闭、宿主直连、目标声明与隐式查询**：任务配置中 `proxy.source` 省略或为 `"none"` 不等于最终直连。若工作流已声明 `validationTargets`，初始化时仍应调用 `proxy.resolveBrowser` 透传该目标数组，由宿主机按当前用户策略决定返回启用绑定或直连（`enabled: false`）。仅当 `binding.enabled` 为真时才调用 `runtime.setRunProxy`、保存绑定并传给浏览器/协议；仅显式代理模式在 `enabled` 为假时报错。无绑定且未声明目标的 `controlNodes.acquire` / `protocol.open` 等调用才会走宿主机隐式默认查询。
- **粘性复用**：任务开启 `stickyEnabled` 并在 `resolveBrowser` 传入 `preferredProxySource` / `preferredProxyIdentity`（通常来自账号侧载记录的上次成功出口）时，优先复用原出口以降低账号风控概率。
- **出口冷却与切换**：遇目标站点限流、封禁或首跳持续失败时，调用 `proxy.cooldownExit` 将当前出口 IP 置入冷却期（按 `cooldownMinutes` / `cooldownMillis` 生效，冷却期内同一作用域自动跳过该出口）；随后可通过 `proxy.listCandidates` 获取可用候选列表，并调用 `proxy.switchWorker` 为当前工作线程切换新出口。
- **不透明代理引用**：非管理员上下文下，管理员默认代理（`adminDefault`）或受托管隐藏网关详情的代理（`hideGatewayDetail` / `trustedProxy`）会由宿主机密封为不透明引用串 `am-proxy-ref:...`（内存缓存 **TTL 为 30 分钟**、最大容量 **4096 条**，严格绑定签发时的 `ownerScope`，跨用户或过期返回 `INVALID_PROXY_REF`），不直接暴露网关地址与凭据。`http.request({ proxy })` 需传**字符串**（密封引用直接传 `binding.key`）；`protocol.open`、`browser.setProxy`、`runtime.setRunProxy` / `setLastProxy`、`emulator.setProxy` 传 `ProxyBinding` 对象。

```ts
const task = req.task as {
  id?: string;
  config?: { proxy?: Record<string, unknown> };
} | undefined;
const taskId = task?.id ?? '';

// 1. 根据任务上下文解析当前工作线程的浏览器/协议代理（传 { request }）
const binding = am.proxy.resolveBrowser({
  request: {
    taskId,
    workerId: req.workerId,
    ...(task?.config?.proxy ?? {}),
  },
}) as {
  key: string;
  source?: string;
  ipAddress?: string;
  countryCode?: string;
};

// 2. 上报到运行仪表盘（参数外层键为 binding）
am.runtime.setRunProxy({ binding });

try {
  // 执行业务请求...
  // 常规路径无需调用 reportResult；冷却与轮换计数 usage+1 在 releaseLease 时统一执行。
  // 若本次实际未发出业务请求，可标记 skipUsage: true：
  // am.proxy.reportResult({
  //   request: { taskId, workerId: req.workerId, key: binding.key, skipUsage: true },
  // });
} catch (err) {
  // 若业务判定当前出口不可再用，可标记 blacklist: true 加入当前任务黑名单
  am.proxy.reportResult({
    request: {
      taskId,
      workerId: req.workerId,
      key: binding.key,
      blacklist: true,
    },
  });
  // 若遇 IP 限流/风控，对当前出口执行冷却并可切换工作代理
  am.proxy.cooldownExit({
    request: {
      taskId,
      workerId: req.workerId,
      source: binding.source,
      ipAddress: binding.ipAddress ?? '',
      resinCountryCode: binding.countryCode,
    },
  });
} finally {
  // 释放当前 worker 租约（在此执行冷却与 usage+1）；任务整体退出时再由父任务调用 releaseTask
  am.proxy.releaseLease({ taskId: req.workerId || taskId });
}
```

### 动态申请临时 Resin 代理

对需要高并发、独立国家出口或按请求轮换出口 IP 的场景（如代理探活、多区域协议抓取）：

```ts
const subs = am.proxy.listResinSubscriptions({});
const countries = am.proxy.listResinCountries({});

const ephemeral = am.proxy.resolveEphemeralResin({
  countryCode: countries[0]?.country_code ?? 'US',
  validationTargets: ['https://api.ipify.org'],
});

// am.http.request 的 proxy 参数接收字符串：
// - 非管理员临时借用的管理员 Resin（HideGatewayDetail: true, AdminDefault: false）及 AdminDefault 代理会被密封为 am-proxy-ref:...（见 host_dispatcher.go:42、tenant_egress.go:2219-2240），必须直接传 ephemeral.key
// - 仅自有或管理员实际未密封绑定（包含真实 host/port）才按 scheme/host/port 与 URL 转义凭据拼装；禁止在日志或输出中打印凭据
const proxyParam = ephemeral.key.startsWith('am-proxy-ref:')
  ? ephemeral.key
  : `${ephemeral.scheme}://${ephemeral.username ? `${encodeURIComponent(ephemeral.username)}:${encodeURIComponent(ephemeral.password)}@` : ''}${ephemeral.host}:${ephemeral.port}`;
const check = am.http.request({
  method: 'GET',
  url: 'https://api.ipify.org?format=json',
  proxy: proxyParam,
  timeoutMs: 15000,
});
```

---

## 2. 短信接码流程（`sms`）

`sms.*` 从当前任务与系统配置自动读取短信服务商设置；取号后返回一个 `leaseId` 用于轮询验证码和上报结果：

```ts
if (!am.sms.enabled({}).enabled) {
  return outcomeFailed('当前系统未启用短信接码', { resultCode: 'failure' });
}

// 1. 取号（返回 leaseId、phoneNumber、e164Number、callingCode、countryCode 等）
const phone = am.sms.acquirePhone({});

// 在运行仪表盘显示当前手机号（参数为 { phoneNumber, code }）
am.runtime.setPhoneVerification({
  phoneNumber: phone.phoneNumber,
  code: '',
});

try {
  // 2. 在浏览器/协议提交手机号后等待验证码
  const codeRes = am.sms.waitCode({
    leaseId: phone.leaseId,
  });

  am.runtime.setPhoneVerification({
    phoneNumber: phone.phoneNumber,
    code: codeRes.code,
  });

  // 3. 若需要同一号码接收第二条验证短信，先调用 prepareAdditionalCode
  // am.sms.prepareAdditionalCode({ leaseId: phone.leaseId });

  // 4. 上报接码使用结果（'success' | 'failure' | 'rejected'）
  am.sms.reportUsage({
    leaseId: phone.leaseId,
    result: 'success',
  });
} catch (err) {
  am.sms.reportUsage({
    leaseId: phone.leaseId,
    result: 'failure',
  });
  throw err;
}
```

---

## 3. 邮箱收信与 Microsoft Outlook OAuth 刷新

### 读取邮箱邮件验证码

`mail.*` 统一抽象了已入库邮箱与接收通道，所有查询参数包裹在 `query` 对象中并通过 `accountRef: { pool, id }` 指定目标账号。返回消息的 `timestamp` 字段为 **UTC Unix 毫秒（`int64`）**，无时区邮件日期按 UTC 解析，`0` 表示缺失或无法解析；`listMessages` 按 `timestamp` 降序排列，`0` 排在末尾：

```ts
const messages = am.mail.listMessages({
  query: {
    accountRef: { pool: 'outlook', id: account.id },
    mailbox: 'INBOX',
    includeJunk: true,
    limit: 20,
    search: 'Verification',
    includeBody: true,
  },
});

if (messages.length > 0) {
  const detail = am.mail.getMessage({
    query: {
      accountRef: { pool: 'outlook', id: account.id },
      messageId: messages[0].id,
      mailbox: 'INBOX',
      includeBody: true,
    },
  });
  if (detail.found) {
    // 从 detail.message.body / detail.message.bodyHtml 解析验证码或激活链接
    const content = detail.message.body || detail.message.bodyHtml || '';
  }
}
```

### 在插件工作流中实现 Outlook OAuth 授权与 Token 刷新

当任务需要重新获取或刷新个人 Microsoft/Outlook 账号的 `refresh_token` 时，直接在插件工作流中完成授权 URL 构造、浏览器交互授权、`code -> refresh_token` 换取以及写回账号池：

```ts
import { base64ToBytes, bytesToUtf8 } from '@am/compat';

// 1. 生成 Microsoft OAuth 2.0 授权 URL（使用 consumers 端点与 nativeclient 回调）
const state = am.crypto.randomBytes({ size: 16, encoding: 'hex' }).data;
const redirectUri = 'https://login.microsoftonline.com/common/oauth2/nativeclient';
const scope = 'offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/User.Read';

const authParams = new URLSearchParams({
  client_id: clientId,
  response_type: 'code',
  redirect_uri: redirectUri,
  response_mode: 'query',
  scope,
  state,
  login_hint: account.email,
});
const authUrl = `https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?${authParams.toString()}`;

// 2. 在浏览器节点中打开 authUrl 完成登录与同意授权，截获包含 ?code=... 的回调 URL
am.browser.openURL({ node: browserNode, url: authUrl });
// ...完成交互并捕获重定向 URL...
const code = new URL(callbackUrl).searchParams.get('code') ?? '';

// 3. 使用 am.http.request 向 Microsoft Token 端点换取令牌
const tokenBody = new URLSearchParams({
  client_id: clientId,
  scope,
  code,
  redirect_uri: redirectUri,
  grant_type: 'authorization_code',
}).toString();

const tokenRes = am.http.request({
  method: 'POST',
  url: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: tokenBody,
  timeoutMs: 20000,
});
if (tokenRes.status < 200 || tokenRes.status >= 300) {
  throw new Error(`OAuth token exchange failed: HTTP ${tokenRes.status}`);
}
const tokens = JSON.parse(bytesToUtf8(base64ToBytes(tokenRes.bodyBase64 ?? '')));

// 4. 将最新 refreshToken 写回宿主机 Outlook 账号池（返回 { updated: boolean }）
const saved = am.accountPool.updateOutlookToken({
  ref: { pool: 'outlook', id: account.id },
  refreshToken: tokens.refresh_token,
});
```

> 也可直接使用 `@am/compat` 提供的 `httpRequest`（自动处理 `bodyBase64` 解码）与 `updateOutlookToken({ pool: 'outlook', id: account.id }, tokens.refresh_token)`。

---

## 4. 本地 TOTP 与 QR 二维码 2FA 绑定

宿主机提供无外部服务依赖的本地 RFC 6238 动态令牌生成器 `totp.generate`：

```ts
// 传入 Base32 密钥 { secret } 或完整 { uri: "otpauth://totp/..." }（可选 unix 时间戳）
const otp = am.totp.generate({
  secret: base32Secret,
});
// otp => { password: "482910", generatedAt: 1700000000, period: 30, remainingSeconds: 17 }
const code = otp.password;
```

### 在插件内结合页面抓取与本地解码绑定 QR 2FA（UMGC 模式）

当目标站点展示 2FA 绑定二维码（而非明文 Secret）时，推荐插件内部完成提取与解码：

1. 通过 `am.browser.getHTML({ node, maxLength })` 或 `am.browser.queryElements` 提取页面中的 `otpauth://totp/...` 链接、明文密钥或 `data:image/png;base64,...` 内联二维码图片。
2. 在插件本地使用 `base64ToBytes` 与本地 QR 解码器（例如参考 `plugins/umgc/src/nodes/portal.ts` 中的 `decodeQRCodeFromImageBytes` + `parseOtpAuthSecret`）从像素数据解析出 `otpauth://` URI 与 `secret` 参数，不依赖外部二维码识别服务。
3. 通过 `am.accountPool.setPluginData` 将 `secret` 持久化到账号侧载字段，并调用 `am.totp.generate({ secret }).password` 生成当前 6 位验证码填回页面完成绑定。

---

## 5. VLM 图像识别与 GPU 批量 reCAPTCHA 识别

宿主机内置视觉语言模型（VLM）接口与可选 GPU 网格打码管线：

```ts
// 检查当前系统是否已配置可用的 hCaptcha VLM 服务
if (am.captchaVlm.availableFor({ captchaType: 'hcaptcha' }).available) {
  const hRes = am.captchaVlm.recognizeHcaptcha({
    request: {
      kind: 'grid',
      prompt: questionText,
      rows: 3,
      cols: 3,
      imageBase64: gridImageBase64,
    },
  });
}

// 批量识别多个 reCAPTCHA 九宫格切片（单批并发加速）
if (am.controlNodes.recaptchaReady({}).ready) {
  const batchRes = am.controlNodes.recognizeRecaptchaGridBatch({
    profile: { provider: 'gpu' },
    requests: [
      {
        type: 'recaptcha_v2_image_grid',
        prompt: 'crosswalks',
        rows: 3,
        cols: 3,
        imageBase64: gridImg0,
      },
      {
        type: 'recaptcha_v2_image_grid',
        prompt: 'crosswalks',
        rows: 3,
        cols: 3,
        imageBase64: gridImg1,
      },
    ],
  });
  // batchRes => { durationMs, results: [{ index, result?, error? }] }
}
```
