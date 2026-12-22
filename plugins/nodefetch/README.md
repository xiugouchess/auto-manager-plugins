# 获取节点（node_fetch）插件

提供两套代理节点获取工作流：ProxyScrape 注册与 Resin 本地订阅推送（`proxyscrape_registration`），以及 NexBrowser / NexIP 注册、权益领取与短效 SOCKS5 代理提取（`short_ip`）。

## 1. 设计结构

- **模块与任务类型**
  - 插件 ID：`node_fetch`
  - 任务类型：`node_fetch`（支持并发执行，共享范围 `task_type`）
  - 模块 ID：`node_fetch`（默认工作流：`proxyscrape_registration`）
  - 支持账号池：`outlook`、`outlook_alias`、`qq`、`qq_alias`、`google`、`cloudflare`、`icloud`
- **工作流清单**
  1. `proxyscrape_registration`（`browser`，WebSession 模式：`account`）：ProxyScrape 注册
     - 节点链（7 个）：`initialize` → `register-proxyscrape` → `verify-proxyscrape-email` → `fetch-proxyscrape-nodes` → `create-resin-local-subscription` → `persist-registration` → `complete`
     - 任一前置节点失败均发出 `failed` 跳转到 `complete` 并标记中间节点为跳过。
  2. `short_ip`（`api`）：NexBrowser 注册
     - 节点链（13 个）：`initialize` → `submit-register` → `read-captcha-config` → `solve-register-captcha` → `confirm-register` → `save-register` → `release-captcha` → `prepare-session` → `sync-entitlement` → `extract-proxies` → `publish-result` → `mark-risk` → `complete`
     - 支持 5 种执行范围（`executionRanges`）：`full`（注册 + 领取 + 提取）、`register_only`（仅注册）、`claim_only`（仅领取）、`extract_only`（仅提取）、`register_and_claim`（注册 + 领取）。
     - 关键信号：`account_ready`、`registration_not_required`、`captcha_required`、`account_registered`、`registration_complete`、`claim_complete`、`account_risk`。
- **侧载账号字段（共 16 个，namespace `node_fetch`）**
  - `获取节点` 分组（3 个）：`proxyscrapeRegistrationStatus`（`pending`/`registered`）、`proxyscrapePassword`（密钥）、`proxyscrapeNodeFetchStatus`（`pending`/`fetched`）。
  - `NexBrowser` 分组（13 个）：`registration_status`（`pending`/`registered`/`risk`）、`password`、`token`、`uid`、`team_id`、`device_name`、`device_id`、`activity_claimed`（`false`/`true`）、`last_order_id`、`quota_total`、`quota_used`、`registered_at`、`last_extracted_at`。

## 2. 运行与配置

- **所需宿主能力（`manifest.json`）**：`http`、`browser`、`controlNodes`、`accountPool`、`mail`、`proxy`、`webSession`、`persistentData`、`runtime`、`nexbrowser`。
- **动态运行依赖（`short_ip`）**：
  - `full` / `register_only` / `register_and_claim` 需要 `{ accountPool, proxy, browser, recaptchaSolver }`；
  - `claim_only` / `extract_only` 仅需要 `{ accountPool, proxy }`。
- **任务配置项**：
  - `proxyscrape_registration`：
    - `module.statusFilterMode`（`include`/`exclude`）与 `module.proxyscrapeRegistrationStatusFilters`（仅允许 `pending`/`registered`）；
    - `module.resinPlatformUrl`、`module.resinPlatformToken`（推送 ProxyScrape 节点到 Resin `POST /api/v1/subscriptions`）；
    - 通用 `account`、`proxy` 块。
  - `short_ip`：
    - `module.statusFilterMode`、`module.nexbrowserRegistrationStatusFilters`、`module.nexbrowserActivityClaimedFilters`；
    - `module.apiBaseUrl`（默认 `https://api.nexbrowser.com`）、`module.appVersion`（默认 `2.0.7`）；
    - `module.countryCode`（默认 `US`）、`module.numPerAccount`（默认 `10`，范围 `1..100`）、`module.orderTimeoutSeconds`（默认 `120`，范围 `1..600`）、`module.orderPollSeconds`（默认 `3`，范围 `1..60`）；
    - `module.captchaUseRequestProxy`（`switch`，控制求解 reCAPTCHA 时是否继承任务出站代理）。

## 3. 节点与对外调用契约

| 节点 ID (`node_fetch:<nodeId>`) | 处理器 (`handler`) | 主要输入 / 依赖状态 | 输出与副作用 | 信号 (`signal`) |
| --- | --- | --- | --- | --- |
| `node_fetch:initialize` | `node_fetch.proxyscrape_registration.initialize` | `resinPlatformUrl`/`Token`、账号筛选、代理 | 选定账号与代理、初始化浏览器节点与运行态 | `default` / `failed` |
| `node_fetch:register-proxyscrape` | `node_fetch.proxyscrape_registration.register` | 浏览器控制节点 | 过 Turnstile 并调用 ProxyScrape 注册接口，保存 `accessToken` | `default` / `failed` |
| `node_fetch:verify-proxyscrape-email` | `node_fetch.proxyscrape_registration.verify_email` | 绑定邮箱、`accessToken` | 请求重发验证邮件，接码并提交 `verify-email` | `default` / `failed` |
| `node_fetch:fetch-proxyscrape-nodes` | `node_fetch.proxyscrape_registration.fetch_nodes` | `accessToken`、`accountId` | 拉取服务总览与 HTTP 节点列表并更新获取状态 | `default` / `failed` |
| `node_fetch:create-resin-local-subscription` | `node_fetch.proxyscrape_registration.create_resin_local_subscription` | `proxies`、Resin 配置 | 创建 Resin `local` 订阅，记录 `resinSubscriptionId` | `default` / `failed` |
| `node_fetch:persist-registration` | `node_fetch.proxyscrape_registration.persist_registration` | `resinSubscriptionId`、密码、代理元数据 | 写入账号侧载字段 | `default` / `failed` |
| `node_fetch:complete` | `node_fetch.proxyscrape_registration.complete` | 控制节点、代理、账号租约 | 释放资源与租约；结果码 `success`/`failure` | `default` / `failed` |
| `node_fetch:initialize` | `nexbrowser.short_ip.initialize` | `short_ip` 配置、账号筛选、代理 | 校参并准备设备身份、代理及按需启动 CAPTCHA 浏览器节点 | `default` / `account_ready` / `registration_not_required` / `failed` |
| `node_fetch:submit-register` | `nexbrowser.short_ip.submit_register` | 账号邮箱与密码 | 提交 NexBrowser 注册 | `account_registered` / `captcha_required` / `account_risk` / `failed` |
| `node_fetch:read-captcha-config` | `nexbrowser.short_ip.read_captcha_config` | `apiBaseUrl` | 请求 `/api/app/config` 解析 `siteKey` | `default` / `failed` |
| `node_fetch:solve-register-captcha` | `nexbrowser.short_ip.solve_register_captcha` | `siteKey`、浏览器节点 | 求解 loopback reCAPTCHA v2 | `default` / `failed` |
| `node_fetch:confirm-register` | `nexbrowser.short_ip.confirm_register` | `captchaToken` | 携带验证码重新提交注册 | `default` / `account_risk` / `failed` |
| `node_fetch:save-register` | `nexbrowser.short_ip.save_register` | 注册返回的 `token`/`uid` | 持久化已注册状态至账号侧载 | `default` / `failed` |
| `node_fetch:release-captcha` | `nexbrowser.short_ip.release_captcha` | 浏览器控制节点 | 提前释放注册期浏览器控制节点 | `default` / `failed` |
| `node_fetch:prepare-session` | `nexbrowser.short_ip.prepare_session` | `account`、`nexbrowser` 能力 | 准备 NexBrowser 会话与上报设备 | `default` / `registration_complete` / `failed` |
| `node_fetch:sync-entitlement` | `nexbrowser.short_ip.sync_entitlement` | `executionRange`、订单超时/轮询配置 | 同步或领取 NexIP 活动权益 | `default` / `claim_complete` / `failed` |
| `node_fetch:extract-proxies` | `nexbrowser.short_ip.extract_proxies` | `countryCode`、`numPerAccount` | 提取短效 SOCKS5 代理列表 | `default` / `failed` |
| `node_fetch:publish-result` | `nexbrowser.short_ip.publish_result` | `proxies`、`persistentData` | 追加代理到持久数据 `nexbrowser` 命名空间 | `default` / `failed` |
| `node_fetch:mark-risk` | `nexbrowser.short_ip.mark_risk` | `pendingRisk` 标记 | 将账号注册状态写为 `risk` 并终止流程 | `failed` |
| `node_fetch:complete` | `nexbrowser.short_ip.complete` | 浏览器、代理、账号租约 | 清理租约并输出最终状态；结果码 `success`/`failure` | `default` / `failed` |
