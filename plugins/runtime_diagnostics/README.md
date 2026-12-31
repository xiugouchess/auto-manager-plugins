# 运行诊断（runtime_diagnostics）插件

提供全平台底座运行诊断与验证能力，包含浏览器与控制节点探测、GPU 队列诊断、浏览器能力验证、混合会话验证、Cloudflare Turnstile / reCAPTCHA / hCaptcha 验证码诊断、hCaptcha 数据集采集与 hCaptcha 测试 3X3。

## 1. 设计结构

- **插件与模块**
  - 插件 ID：`runtime_diagnostics`（展示名：`运行诊断`，`audience: "all"`）
  - 单一模块：`runtime_diagnostics`（任务类型 `runtime_diagnostics`，默认工作流 `browser_probe`，支持并发，`accountPluginId: "runtime_diagnostics"`，支持 7 个标准邮箱池：`outlook`、`outlook_alias`、`qq`、`qq_alias`、`google`、`cloudflare`、`icloud`）
  - 包含 **12 条工作流** 与 **22 个节点**（全部节点均归属 `taskType: "runtime_diagnostics"`、`group: "运行诊断"`）：
    1. `browser_probe`（打开网址测试）：`browser-probe-initialize` → `browser-probe-open-url` → `browser-probe-complete`
    2. `control_node_probe`（仅控制节点）：`browser-probe-initialize` → `resource-probe` → `browser-probe-complete`
    3. `gpu_control_node_probe`（reCAPTCHA GPU+控制节点）：`browser-probe-initialize` → `resource-probe` → `browser-probe-complete`
    4. `recaptcha_inspection`（识别 reCAPTCHA）：`browser-probe-initialize` → `recaptcha-inspect` → `browser-probe-complete`
    5. `recaptcha_solve`（reCAPTCHA 解题）：`browser-probe-initialize` → `recaptcha-solve` → `browser-probe-complete`
    6. `turnstile_diagnostic`（Cloudflare验证诊断）：`browser-probe-initialize` → `turnstile-diagnostic-open-seekai` → `turnstile-diagnostic-run` → `browser-probe-complete`
    7. `recaptcha_queue`（reCAPTCHA GPU 队列）：`browser-probe-initialize` → `recaptcha-queue` → `browser-probe-complete`
    8. `captcha_diagnostic`（验证码诊断）：`browser-probe-initialize` → `captcha-diagnostic` → `browser-probe-complete`
    9. `browser_capability_check`（浏览器能力验证）：`browser-probe-initialize` → `browser-capability-check` → `browser-probe-complete`
    10. `protocol_session_check`（混合会话验证）：`protocol-session-initialize` → `protocol-session-check` → `browser-probe-complete`
    11. `hcaptcha_dataset_collection`（hCaptcha 数据集采集，`adminOnly: true` 管理员专属工作流）：`hcaptcha-dataset-collection-initialize` → `hcaptcha-dataset-collection-login` → `hcaptcha-dataset-collection-run` → `hcaptcha-dataset-collection-complete`
    12. `hcaptcha_3x3_test`（hCaptcha测试3X3）：`hcaptcha-3x3-initialize` → `hcaptcha-3x3-open-signup` → `hcaptcha-3x3-fill-identity` → `hcaptcha-3x3-solve-captcha` → `hcaptcha-3x3-complete`

## 2. 运行与配置

- **所需宿主能力（`manifest.json`，9 项）**：`http`、`protocol`、`browser`、`controlNodes`、`accountPool`、`fs`、`proxy`、`webSession`、`runtime`。
- **关键配置项**：
  - `browser_probe`：`module.browserProbeUrls`（多行 URL 列表）、`module.browserProbeWaitSeconds`（`0..3600`，默认 `60`）、`module.browserProbeFailOnOpen`（布尔开关，默认 `false`，开启后打开目标 URL 即返回失败并跳过等待）。
  - `recaptcha_solve`：`module.recaptchaSolveCompletionMode`（`fixed_rounds` / `token`）、`module.recaptchaSolveRoundLimit`（`1..15`，默认 `3`）。
  - `turnstile_diagnostic`：`module.turnstileClickMethod`（`dom`/`native`/`human`/`vnc`）、`module.turnstileTimeoutSeconds`（`20..300`，默认 `60`）。
  - `captcha_diagnostic`：`module.captchaPageUrl`、`module.captchaType`（`hcaptcha`/`recaptcha_v2`）、`module.captchaMode`（`inspect`/`solve`）、`module.captchaSamples`（`1..100`）、`module.captchaSiteKey`。当 `captchaMode == "solve"` 时动态要求对应求解器能力（`hcaptchaSolver` 或 `recaptchaSolver`）。
  - `hcaptcha_dataset_collection`（`adminOnly: true`）：`module.hcaptchaDatasetTargetSite`（`linuxdo` / `demo_a`，`demo_a` 对应 `https://accounts.hcaptcha.com/demo`）、`module.hcaptchaDatasetSaveDir`（绝对路径）、`module.hcaptchaDatasetLoops`、`module.hcaptchaDatasetRunningTimeSeconds`、`module.hcaptchaDatasetRequestTypes`；选择 `linuxdo` 时额外配置 `module.linuxDoLoginMethod`（`password`/`manual`）、`module.linuxDoUsername`、`module.linuxDoPassword`；空题型列表表示采集全部三种登记题型。
  - `hcaptcha_3x3_test`：`account` 块（7 个标准邮箱池 + `manual`）、`proxy` 块、`module.billingCountry`（内置 205 国可搜索下拉）、`module.firstName`、`module.lastName`；填写 Oracle 注册页身份并求解 hCaptcha，拿到 token 即通过并释放浏览器、账号池与代理租约（不涉及邮件或支付阶段）。
- **GPU 队列并发诊断（`recaptcha-queue`）**：通过单次宿主调用 `am.controlNodes.recognizeRecaptchaGridBatch` 并发投递 6 条网格识别命令，汇总 `workerCount`、`pendingAtSubmit`/`Start`、`runningAtSubmit`/`Start` 与 `queueWaitMs` 并校验重叠队列证据。

## 3. 节点与对外调用契约（22 个节点）

| 节点 ID (`node.id`) | 处理器 (`handler`) | 主要输入 / 依赖状态 | 输出与产物 | 信号 (`signal`) |
| --- | --- | --- | --- | --- |
| `browser-probe-initialize` | `runtime_diagnostics.browser_probe.initialize` | `proxy`、`webSession` | 初始化代理与常规浏览器控制节点 | `default` / `failed` |
| `browser-probe-open-url` | `runtime_diagnostics.browser_probe.open_url` | `browserProbeUrls`、`browserProbeWaitSeconds`、`browserProbeFailOnOpen` | 打开目标 URL、摘录页面文本并等待指定秒数 | `default` / `failed` |
| `resource-probe` | `runtime_diagnostics.browser_probe.resource_probe` | 控制节点与代理状态 | 输出资源耗时；`gpu_control_node_probe` 额外调用 GPU 空白网格探针 | `default` / `failed` |
| `recaptcha-inspect` | `runtime_diagnostics.browser_probe.inspect_recaptcha` | 浏览器控制节点 | 取 NexBrowser siteKey 并检查 loopback 题型 | `default` / `failed` |
| `recaptcha-solve` | `runtime_diagnostics.browser_probe.solve_recaptcha` | `recaptchaSolveCompletionMode`/`RoundLimit` | 执行 reCAPTCHA v2 解题并输出结构化汇总 | `default` / `failed` |
| `turnstile-diagnostic-open-seekai` | `runtime_diagnostics.browser_probe.open_turnstile_diagnostic` | 浏览器控制节点 | 打开 `https://seekai.cc/sign-up` 并校验地址 | `default` / `failed` |
| `turnstile-diagnostic-run` | `runtime_diagnostics.browser_probe.run_turnstile_diagnostic` | `turnstileClickMethod`/`TimeoutSeconds` | 执行 Turnstile 诊断并记录环境与阶段事件（不回传明文 token） | `default` / `failed` |
| `recaptcha-queue` | `runtime_diagnostics.browser_probe.test_recaptcha_queue` | 浏览器控制节点、`controlNodes` | 取网格题后通过 `recognizeRecaptchaGridBatch` 并发投递 6 条识别请求并汇总 | `default` / `failed` |
| `captcha-diagnostic` | `runtime_diagnostics.browser_probe.captcha_diagnostic` | `captcha*` 系列配置 | 采样 hCaptcha/reCAPTCHA 并保存脱敏诊断产物（剥离 `token`） | `default` / `failed` |
| `browser-capability-check` | `runtime_diagnostics.browser_probe.capability_check` | 宿主夹具服务与控制节点 | 顺序执行全量浏览器行为自检并写入 `browser-capability.json` | `default` / `failed` |
| `protocol-session-initialize` | `runtime_diagnostics.browser_probe.protocol_session_initialize` | `proxy`、`webSession` | 通过 `initBrowserProtocol` 初始化混合会话运行时 | `default` / `failed` |
| `protocol-session-check` | `runtime_diagnostics.browser_probe.protocol_session_check` | 协议会话与借用浏览器 | 验证 `protocol -> browser -> protocol` 状态往返并保存 `protocol-session.json` | `default` / `failed` |
| `browser-probe-complete` | `runtime_diagnostics.browser_probe.complete` | 浏览器、协议、代理租约 | 保存持久会话（如需要）、释放资源并清理运行态；合并主失败原因与清理错误 | `default` / `failed` |
| `hcaptcha-dataset-collection-initialize` | `runtime_diagnostics.hcaptcha_dataset.initialize` | `proxy` 配置 | 初始化代理与常规浏览器控制节点 | `default` / `failed` |
| `hcaptcha-dataset-collection-login` | `runtime_diagnostics.hcaptcha_dataset.login` | `module.hcaptchaDatasetTargetSite`、`module.linuxDoLoginMethod` / 账号密码 | `linuxdo` 时启动网络捕获、登录并唤醒 hCAPTCHA 题目后交接 `captureId`；`demo_a` 时直接跳过 | `default` / `failed` |
| `hcaptcha-dataset-collection-run` | `runtime_diagnostics.hcaptcha_dataset.run` | `hcaptchaDataset*` 配置、运行态交接 `captureId`、`fs` 能力 | 采集 hCaptcha 题目与原始媒体，以 `schema_version: 2` 扁平目录落盘并在 `finally` 释放捕获 | `default` / `failed` |
| `hcaptcha-dataset-collection-complete` | `runtime_diagnostics.hcaptcha_dataset.complete` | 浏览器与代理租约 | 释放遗留网络捕获、控制节点与代理租约并清理运行态；合并主失败与清理错误 | `default` / `failed` |
| `hcaptcha-3x3-initialize` | `runtime_diagnostics.hcaptcha_3x3.initialize` | `account`、`proxy`、`billingCountry`/`firstName`/`lastName` | 校验身份必填项，占用邮箱账号池、解析代理并初始化临时会话浏览器 | `default` / `failed` |
| `hcaptcha-3x3-open-signup` | `runtime_diagnostics.hcaptcha_3x3.open_signup` | 浏览器控制节点 | 打开 `https://signup.cloud.oracle.com/` 并等待身份表单就绪 | `default` / `failed` |
| `hcaptcha-3x3-fill-identity` | `runtime_diagnostics.hcaptcha_3x3.fill_identity` | 运行态邮箱账号、`billingCountry`/`firstName`/`lastName` | 选择账单国家并填写姓名与邮箱 | `default` / `failed` |
| `hcaptcha-3x3-solve-captcha` | `runtime_diagnostics.hcaptcha_3x3.solve_captcha` | 浏览器控制节点、`hcaptchaSolver` | 调用 `browserSolveHcaptcha` 求解，校验 `phase === "passed"` 且返回非空 token | `default` / `failed` |
| `hcaptcha-3x3-complete` | `runtime_diagnostics.hcaptcha_3x3.complete` | 浏览器、账号池、代理租约 | 释放浏览器、归还账号池、成功时写入 `lastProxy` 并释放代理与任务配额、清理运行态并合并失败 | `default` / `failed` |
