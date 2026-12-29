# 通用自动化与运行诊断（general_automation）插件

提供通用自动化采集与全链路浏览器/验证码运行诊断能力，包含两个独立模块：`general_automation`（Resin IP 信息采集）与 `browser_probe`（运行诊断）。

## 1. 设计结构

- **插件与模块**
  - 插件 ID：`general_automation`
  - 模块 1：`general_automation`（任务类型 `general_automation`，默认工作流 `resin_ipinfo_collection`，支持并发）
    - 工作流 `resin_ipinfo_collection`（IP信息采集）：`resin_ipinfo-collection-initialize` → `resin_ipinfo-collection-run` → `resin_ipinfo-collection-complete`；支持 `full`（补缺模式）与 `all`（全量重采）两种执行范围。
    - 工作流 `hcaptcha_dataset_collection`（hCaptcha 数据集采集，`adminOnly: true` 管理员专属工作流）：`hcaptcha-dataset-collection-initialize` → `hcaptcha-dataset-collection-login` → `hcaptcha-dataset-collection-run` → `hcaptcha-dataset-collection-complete`；通过单一「目标网站」配置（`linuxdo` / `demo_a`）选择采集入口：选择 `linuxdo` 时，唤醒节点在打开 `https://linux.do/login` 前启动 `browser.networkCapture.start` 并将 `captureId` 写入运行态，完成同构的 Linux.do 账号密码填写/点击登录（或手动登录）与必要的 Turnstile 处理后，按 `browser.hcaptchaStatus` 观测状态（遇到 `pending_click` 复选框时自动触发 `click_hcaptcha_checkbox`）并等待 hCAPTCHA 题目唤醒即交接（不依赖公益站节点、不打开签到站点、不求解或提交验证码、不确认弹窗、不等待登录跳转；异常时主动释放捕获并清理运行态），采集节点直接复用运行态交接的 `captureId` 与已唤醒的 challenge iframe；选择 `demo_a` 时，唤醒节点直接跳过，采集节点启动捕获后打开 `https://accounts.hcaptcha.com/demo` 并点击 `#checkbox` 采集；结束或异常均在 `finally` 中释放捕获与清理运行态。采集期间通过 `browser.networkCapture.*`（list/readChunk/release）与 `browser.frames.query`/`screenshot`/`fetch`（`credentials: 'omit'`）读取 challenge iframe 题面、题图并补抓 `/getcaptcha/`、`hsw.js` 与 `imgs` 原始媒体，加密 payload 优先直接调用 challenge iframe 内已就绪的 `globalThis.hsw`（缺失时再通过 `preloadCapture` 加载捕获到的 `hsw.js`）解密并解码 msgpack；对带示例图的题目额外等待 `.challenge-example` 定位完成并读取 DOM 雪碧图帧偏移写入 `meta.json`（`kind: "vertical_sprite"`、`frame_count`、`frame_size`、`sprite_frame_index`）；通过 `fs` 能力的 `am.fs.writeFile`（`createParents: true, atomic: true`）以统一扁平目录结构（`schema_version: 2`，短路径相对样本目录）落盘至 `<saveDir>/<requestType>/<normalized_prompt>/<payload_sha256_16>/`：单轮直接写入 `question.png`、`captcha.json`、`meta.json` 及原始媒体（`background.*`/`video.*`/`entities/*`/`example.*`），多轮按轮次追加 `-1`/`-2` 后缀（`question-1.png`、`background-1.*`/`video-1.*`/`entities-1/*`/`example-1.*` 等），全样本仍共用单一 `captcha.json` 与 `meta.json`。
  - 模块 2：`browser_probe`（任务类型 `browser_probe`，默认工作流 `browser_probe`，支持并发）
    1. `browser_probe`（打开网址测试）：`browser-probe-initialize` → `browser-probe-open-url` → `browser-probe-complete`
    2. `control_node_probe`（仅控制节点）：`browser-probe-initialize` → `resource-probe` → `browser-probe-complete`
    3. `gpu_control_node_probe`（reCAPTCHA GPU+控制节点）：`browser-probe-initialize` → `resource-probe` → `browser-probe-complete`
    4. `recaptcha_inspection`（识别 reCAPTCHA）：`browser-probe-initialize` → `recaptcha-inspect` → `browser-probe-complete`
    5. `recaptcha_solve`（reCAPTCHA 解题）：`browser-probe-initialize` → `recaptcha-solve` → `browser-probe-complete`
    6. `recaptcha_queue`（reCAPTCHA GPU 队列）：`browser-probe-initialize` → `recaptcha-queue` → `browser-probe-complete`
    7. `turnstile_diagnostic`（Cloudflare验证诊断）：`browser-probe-initialize` → `turnstile-diagnostic-open-seekai` → `turnstile-diagnostic-run` → `browser-probe-complete`
    8. `captcha_diagnostic`（验证码诊断）：`browser-probe-initialize` → `captcha-diagnostic` → `browser-probe-complete`
    9. `browser_capability_check`（浏览器能力验证）：`browser-probe-initialize` → `browser-capability-check` → `browser-probe-complete`
    10. `protocol_session_check`（混合会话验证）：`protocol-session-initialize` → `protocol-session-check` → `browser-probe-complete`

## 2. 运行与配置

- **所需宿主能力（`manifest.json`）**：`http`、`protocol`、`browser`、`controlNodes`、`fs`、`proxy`、`webSession`、`runtime`。
- **关键配置项**：
  - `resin_ipinfo_collection`：`module.resinIPInfoBaseUrl`、密钥 `module.resinIPInfoApiKey`、`module.resinIPInfoLeaseLimit`（`1..100`，默认 `10`），及通用 `proxy` 块；采集初始化时强制开启资源屏蔽（`blockResources: true`）。
  - `browser_probe`：`module.browserProbeUrls`（多行 URL 列表）、`module.browserProbeWaitSeconds`（`0..3600`，默认 `60`）、`module.browserProbeFailOnOpen`（布尔开关，默认 `false`，开启后打开目标 URL 即返回失败并跳过等待）。
  - `recaptcha_solve`：`module.recaptchaSolveCompletionMode`（`fixed_rounds` / `token`）、`module.recaptchaSolveRoundLimit`（`1..15`，默认 `3`）。
  - `turnstile_diagnostic`：`module.turnstileClickMethod`（`dom`/`native`/`human`/`vnc`）、`module.turnstileTimeoutSeconds`（`20..300`，默认 `60`）。
  - `captcha_diagnostic`：`module.captchaPageUrl`、`module.captchaType`（`hcaptcha`/`recaptcha_v2`）、`module.captchaMode`（`inspect`/`solve`）、`module.captchaSamples`（`1..100`）、`module.captchaSiteKey`。当 `captchaMode == "solve"` 时动态要求对应求解器能力（`hcaptchaSolver` 或 `recaptchaSolver`）。
  - `hcaptcha_dataset_collection`：`module.hcaptchaDatasetTargetSite`（`linuxdo` / `demo_a`，`demo_a` 对应 `https://accounts.hcaptcha.com/demo`）、`module.hcaptchaDatasetSaveDir`、`module.hcaptchaDatasetLoops`、`module.hcaptchaDatasetRunningTimeSeconds`、`module.hcaptchaDatasetRequestTypes`；选择 `linuxdo` 时额外配置 `module.linuxDoLoginMethod`（`password`/`manual`）、`module.linuxDoUsername`、`module.linuxDoPassword`；空题型列表表示采集三种登记题型。
- **GPU 队列并发诊断（`recaptcha-queue`）**：通过单次宿主调用 `am.controlNodes.recognizeRecaptchaGridBatch` 并发投递 6 条网格识别命令，汇总 `workerCount`、`pendingAtSubmit`/`Start`、`runningAtSubmit`/`Start` 与 `queueWaitMs` 并校验重叠队列证据。

## 3. 节点与对外调用契约

| 节点 ID (`node.id`) | 处理器 (`handler`) | 主要输入 / 依赖状态 | 输出与产物 | 信号 (`signal`) |
| --- | --- | --- | --- | --- |
| `resin_ipinfo-collection-initialize` | `general_automation.resin_ipinfo.initialize` | `proxy` 配置 | 初始化代理与 `blockResources: true` 浏览器控制节点 | `default` / `failed` |
| `resin_ipinfo-collection-run` | `general_automation.resin_ipinfo.run` | Resin URL/Token、`executionRange` | 向 Resin 领取 IP、采集 `ippure`/`ping0` 并回传结果，最终释放租约 | `default` / `failed` |
| `resin_ipinfo-collection-complete` | `general_automation.resin_ipinfo.complete` | 浏览器与代理租约 | 释放控制节点与代理租约并清理运行态；若清理失败且前置存在失败，合并返回主失败原因与清理错误；结果码 `success`/`failure` | `default` / `failed` |
| `hcaptcha-dataset-collection-initialize` | `general_automation.hcaptcha_dataset.initialize` | `proxy` 配置 | 初始化代理与常规浏览器控制节点 | `default` / `failed` |
| `hcaptcha-dataset-collection-login` | `general_automation.hcaptcha_dataset.login` | `module.hcaptchaDatasetTargetSite`、`module.linuxDoLoginMethod` / 账号密码 | 目标网站为 `linuxdo` 时提前启动 `browser.networkCapture.start` 并写入运行态 `captureId`，打开 `https://linux.do/login` 填写登录表单、处理必要 Turnstile 并等待 hCAPTCHA 题目唤醒后直接交接（不求解/提交验证码、不等待登录跳转；失败时释放捕获并清理状态）；目标网站为 `demo_a` 时直接跳过 | `default` / `failed` |
| `hcaptcha-dataset-collection-run` | `general_automation.hcaptcha_dataset.run` | `hcaptchaDataset*` 配置、运行态交接 `captureId`、`fs` 能力 | `linuxdo` 路径直接复用已交接网络捕获与 challenge iframe（不重复开页、不重复点击 `#checkbox`），`demo_a` 路径启动捕获并打开 `https://accounts.hcaptcha.com/demo` 点击复选框，结束或异常均在 `finally` 释放捕获并清理状态；通过 `am.fs.writeFile`（`createParents: true, atomic: true`）以统一 `schema_version: 2` 扁平结构写入 `<saveDir>/<requestType>/<normalized_prompt>/<payload_sha256_16>/`（单轮：`question.png`、`background.*`/`video.*`/`entities/*`/`example.*`；多轮带 `-1`/`-2` 后缀；全样本固定单一 `captcha.json` + `meta.json`） | `default` / `failed` |
| `hcaptcha-dataset-collection-complete` | `general_automation.hcaptcha_dataset.complete` | 浏览器与代理租约 | 释放控制节点与代理租约并清理运行态；若清理失败且前置存在失败，合并返回主失败原因与清理错误；结果码 `success`/`failure` | `default` / `failed` |
| `browser-probe-initialize` | `general_automation.browser_probe.initialize` | `proxy`、`webSession` | 初始化代理与常规浏览器控制节点 | `default` / `failed` |
| `browser-probe-open-url` | `general_automation.browser_probe.open_url` | `browserProbeUrls`、`browserProbeWaitSeconds` | 打开目标 URL、摘录页面文本并等待指定秒数 | `default` / `failed` |
| `resource-probe` | `general_automation.browser_probe.resource_probe` | 控制节点与代理状态 | 输出资源耗时；`gpu_control_node_probe` 额外调用 GPU 空白网格探针 | `default` / `failed` |
| `recaptcha-inspect` | `general_automation.browser_probe.inspect_recaptcha` | 浏览器控制节点 | 取 NexBrowser siteKey 并检查 loopback 题型 | `default` / `failed` |
| `recaptcha-solve` | `general_automation.browser_probe.solve_recaptcha` | `recaptchaSolveCompletionMode`/`RoundLimit` | 执行 reCAPTCHA v2 解题并输出结构化汇总 | `default` / `failed` |
| `turnstile-diagnostic-open-seekai` | `general_automation.browser_probe.open_turnstile_diagnostic` | 浏览器控制节点 | 打开 `https://seekai.cc/sign-up` 并校验地址 | `default` / `failed` |
| `turnstile-diagnostic-run` | `general_automation.browser_probe.run_turnstile_diagnostic` | `turnstileClickMethod`/`TimeoutSeconds` | 执行 Turnstile 诊断并记录环境与阶段事件（不回传明文 token） | `default` / `failed` |
| `recaptcha-queue` | `general_automation.browser_probe.test_recaptcha_queue` | 浏览器控制节点、`controlNodes` | 取网格题后通过 `recognizeRecaptchaGridBatch` 并发投递 6 条识别请求并汇总 | `default` / `failed` |
| `captcha-diagnostic` | `general_automation.browser_probe.captcha_diagnostic` | `captcha*` 系列配置 | 采样 hCaptcha/reCAPTCHA 并保存脱敏诊断产物（剥离 `token`） | `default` / `failed` |
| `browser-capability-check` | `general_automation.browser_probe.capability_check` | 宿主夹具服务与控制节点 | 顺序执行全量浏览器行为自检并写入 `browser-capability.json` | `default` / `failed` |
| `protocol-session-initialize` | `general_automation.browser_probe.protocol_session_initialize` | `proxy`、`webSession` | 通过 `initBrowserProtocol` 初始化混合会话运行时 | `default` / `failed` |
| `protocol-session-check` | `general_automation.browser_probe.protocol_session_check` | 协议会话与借用浏览器 | 验证 `protocol -> browser -> protocol` 状态往返并保存 `protocol-session.json` | `default` / `failed` |
| `browser-probe-complete` | `general_automation.browser_probe.complete` | 浏览器、协议、代理租约 | 保存持久会话（如需要）、释放资源并清理运行态；若清理失败且前置存在失败，合并返回主失败原因与清理错误；结果码 `success`/`failure` | `default` / `failed` |
