# Microsoft 插件

提供 Microsoft / Outlook 邮箱的令牌自动刷新、批量建立别名、交互式 OAuth2 重新授权与令牌有效性批量检测能力。

## 1. 设计结构

- **模块与任务类型**
  - 插件 ID：`microsoft`
  - 任务类型：`microsoft`（支持并发执行，`supportsConcurrency: true`）
  - 模块 ID：`microsoft`（默认工作流：`outlook_auto_refresh_token`）
  - 关联账号池：`outlook`
- **工作流清单**
  1. `outlook_auto_refresh_token`（`api`）：Outlook 自动刷新令牌
     - 节点链：`outlook-refresh-token` → `outlook-refresh-token-complete`
  2. `outlook_create_alias`（`browser`，WebSession 持久化支持 `account` / `task`，默认 `account`）：建立别名
     - 节点链：`outlook-alias-initialize` → `outlook-alias-open-add-page` → `outlook-alias-sign-in` → `outlook-alias-set-recovery-email` → `outlook-alias-create` → `outlook-alias-complete`
     - 关键信号流转：
       - `outlook-alias-open-add-page` / `outlook-alias-sign-in` 根据页面状态发出 `outlook_alias_sign_in_required`、`outlook_alias_recovery_email_needed`（Jump 跳过登录）或 `outlook_alias_add_page_ready`（Jump 直达创建页）。
       - `outlook-alias-create` 在单轮未达每轮上限（2 个）且母账号未达总上限（10 个）时发出 `outlook_alias_add_again`（Retry 重置步骤回到打开别名页）。
  3. `outlook_reauthorize`（`browser`，WebSession 持久化支持 `account` / `task`，默认 `account`）：重新授权
     - 节点链：`outlook-reauthorize-initialize` → `outlook-reauthorize-open-authorize` → `outlook-reauthorize-fill-email` → `outlook-reauthorize-fill-password` → `outlook-reauthorize-verify-identity` → `outlook-reauthorize-keep-signed-in` → `outlook-reauthorize-consent` → `outlook-reauthorize-callback` → `outlook-reauthorize-exchange` → `outlook-reauthorize-complete`
     - 关键信号流转：
       - 条件页信号：`outlook_reauthorize_email_required`、`outlook_reauthorize_password_required`、`outlook_reauthorize_verify_required`、`outlook_reauthorize_keep_signed_in`、`outlook_reauthorize_consent_required`、`outlook_reauthorize_callback_ready`（支持按当前页面任意前跳 Jump）。
       - 同意后被 Microsoft 拒发授权码时，`outlook-reauthorize-consent` 清理 Microsoft 登录 Cookie 后重新打开授权页，并通过 Retry 信号重置登录链节点状态。
       - `outlook_reauthorize_account_deleted`（检测到外部恢复邮箱域名时，通过 `am.accountPool.listCloudflareDomains` 比对域名池，命中外部域名后调用 `am.accountPool.deleteOutlookWithAliases` 删除母账号及其别名并 Jump 直达收尾）。
  4. `outlook_token_check`（`api`）：检测令牌有效性
     - 节点链：`outlook-token-check` → `outlook-token-check-complete`
- **侧载账号字段（挂载于 `outlook` 账号池，namespace `microsoft`）**
  - `firstLoginIp`：首次登录 IP（文本，默认隐藏，可排序/搜索）
  - `lastLoginIp`：最近登录 IP（文本，默认隐藏，可排序/搜索）
  - 内部扩展键值：`lastAliasGeneratedAt`、`lastProxyIdentity`、`lastProxySource`

## 2. 运行与配置

- **所需宿主能力（`manifest.json`）**：`accountPool`、`mail`、`browser`、`controlNodes`、`proxy`、`webSession`、`runtime`、`http`。
- **任务配置项**：
  - `outlook_auto_refresh_token`：
    - `module.outlookTokenExpiryDays`（`number`，默认 `30`，范围 `1..3650`）：令牌过期天数；
    - `module.outlookTokenRefreshAdvanceDays`（`number`，默认 `7`，范围 `1..3649`，必须小于过期天数）：提前触发刷新天数，运行时在 `outlook-refresh-token` 节点校验正整数及大小关系。
  - `outlook_create_alias`：
    - `account` 通用块：`account.source`（`outlook` 或 `manual`）；
    - `module.outlookAliasRecoveryDomain`（`select`，`cloudflareDomain` 来源，支持搜索）：用于派生恢复邮箱并从 Cloudflare 域名池开通接码邮箱，在 `outlook-alias-initialize` 节点校验必填与域名格式；
    - `proxy` 通用代理块。
  - `outlook_reauthorize`：
    - `account` 通用块：`account.source`（`outlook` 或 `manual`，未指定状态筛选时默认归一化为 `["invalid"]`）；
    - `module.outlookAliasRecoveryDomain`（`select`，可选，`cloudflareDomain` 来源）：当母账号未记录恢复邮箱或需要设置恢复邮箱时用于派生恢复邮箱；
    - `proxy` 通用代理块。
  - `outlook_token_check`：
    - `account` 通用块：`account.source`（`outlook` 或 `manual`）。
- **OAuth2 授权与换票细节**：
  - 授权端点：`https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize`
  - 换票端点：`https://login.microsoftonline.com/consumers/oauth2/v2.0/token`
  - 回调地址：`https://login.microsoftonline.com/common/oauth2/nativeclient`
  - 作用域：`offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/User.Read`
  - 换票成功后调用 `am.accountPool.updateOutlookToken` 持久化新的 `refreshToken` 并将母账号及其别名组状态恢复为 `normal`。
  - **外部恢复邮箱删号闭环**：在 `outlook_reauthorize` 验证身份阶段，插件调用 `am.accountPool.listCloudflareDomains` 获取已配置的 Cloudflare 域名池；若检测到当前账号绑定的恢复邮箱属于外部域名，立即调用 `am.accountPool.deleteOutlookWithAliases` 删除母账号及其关联别名，并发出 `outlook_reauthorize_account_deleted` 直达收尾。

## 3. 节点与对外调用契约

| 节点 ID (`node.id`) | 处理器 (`handler`) | 主要输入 / 依赖状态 | 输出字段 (`data`) 与结果码 | 信号 (`signal`) |
| --- | --- | --- | --- | --- |
| `outlook-refresh-token` | `microsoft.outlook.refresh_token` | `module.outlookTokenExpiryDays`、`module.outlookTokenRefreshAdvanceDays`、`accountPool`、`mail` | `scanned`、`due`、`refreshed`、`unchanged`、`failed`；`failure` | `default` / `failed` |
| `outlook-refresh-token-complete` | `microsoft.outlook.refresh_token.complete` | 任务历史节点结果 | 结果码 `success` / `failure` | `default` / `failed` |
| `outlook-alias-initialize` | `microsoft.outlook.alias.initialize` | `module.outlookAliasRecoveryDomain`、母账号筛选与代理配置 | `failure` | `default` / `failed` |
| `outlook-alias-open-add-page` | `microsoft.outlook.alias.open_add_page` | 浏览器控制节点 | `failure` | `outlook_alias_sign_in_required` / `outlook_alias_recovery_email_needed` / `outlook_alias_add_page_ready` / `failed` |
| `outlook-alias-sign-in` | `microsoft.outlook.alias.sign_in` | 母账号凭据、恢复邮箱接码 | `failure` | `outlook_alias_recovery_email_needed` / `outlook_alias_add_page_ready` / `failed` |
| `outlook-alias-set-recovery-email` | `microsoft.outlook.alias.set_recovery_email` | 派生恢复邮箱、Cloudflare 接码邮箱 | `recoveryEmail`；`failure` | `outlook_alias_add_page_ready` / `failed` |
| `outlook-alias-create` | `microsoft.outlook.alias.create` | 目标别名、已创建计数 | `email`、`parentEmail`、`aliasCount`；`failure` | `default` / `outlook_alias_add_again` / `failed` |
| `outlook-alias-complete` | `microsoft.outlook.alias.complete` | 代理与控制节点租约 | 结果码 `success` / `failure` | `default` / `failed` |
| `outlook-reauthorize-initialize` | `microsoft.outlook.reauthorize.initialize` | 失效 Outlook 账号、代理配置 | `failure` | `default` / `failed` |
| `outlook-reauthorize-open-authorize` | `microsoft.outlook.reauthorize.open_authorize` | 账号 `clientId` | `failure` | 6 种页面路由信号 / `failed` |
| `outlook-reauthorize-fill-email` | `microsoft.outlook.reauthorize.fill_email` | 母账号邮箱 | `failure` | 5 种后续页面信号 / `failed` |
| `outlook-reauthorize-fill-password` | `microsoft.outlook.reauthorize.fill_password` | 母账号密码 | `failure` | 4 种后续页面信号 / `failed` |
| `outlook-reauthorize-verify-identity` | `microsoft.outlook.reauthorize.verify_identity` | 恢复邮箱、Cloudflare 接码邮箱 | `email`、`recoveryDomain`、`deletedAliases`；`failure` | 4 种后续页面/删号信号 / `failed` |
| `outlook-reauthorize-keep-signed-in` | `microsoft.outlook.reauthorize.keep_signed_in` | 浏览器控制节点 | `failure` | `outlook_reauthorize_consent_required` / `outlook_reauthorize_callback_ready` / `failed` |
| `outlook-reauthorize-consent` | `microsoft.outlook.reauthorize.consent` | 授权同意页 DOM | `failure` | `outlook_reauthorize_callback_ready` / 5 种重启登录链信号 / `failed` |
| `outlook-reauthorize-callback` | `microsoft.outlook.reauthorize.callback` | 浏览器 URL 与 `navigationHistory` | 写入运行态授权码；`failure` | `default` / `failed` |
| `outlook-reauthorize-exchange` | `microsoft.outlook.reauthorize.exchange` | 运行态授权码、`clientId`、`http`、`accountPool` | `email`；更新账号 `refreshToken`；`failure` | `default` / `failed` |
| `outlook-reauthorize-complete` | `microsoft.outlook.reauthorize.complete` | 代理与控制节点租约 | 结果码 `success` / `failure` | `default` / `failed` |
| `outlook-token-check` | `microsoft.outlook.token_check` | 账号筛选条件、`mail` | `scanned`、`valid`、`invalid`、`failed`；`failure` | `default` / `failed` |
| `outlook-token-check-complete` | `microsoft.outlook.token_check.complete` | 任务历史节点结果 | 结果码 `success` / `failure` | `default` / `failed` |
