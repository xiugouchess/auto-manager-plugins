# UMGC (`umgc`)

UMGC（University of Maryland Global Campus）学生账号申请、开户邮件状态同步、门户选课与 Outlook 自动转发插件（Pure ES2020 JS 运行时，基于本地二维码解码与本地 TOTP）。

---

## 一、设计结构

### 1. 模块与工作流总览

插件注册单一任务类型 `umgc` 与模块 `umgc`，提供 **4 条工作流**，统一启用 `statsAggregationStrategy: "result_code"` 与 `progressLogProjectionStrategy: "replace_by_slot"`：

| 工作流 ID | 名称 / 用途 | 执行模式 (`executionKind`) | 会话持久化模式 |
|---|---|---|---|
| `umgc_apply` *(默认)* | 填报申请意向、验证邮箱验证码并提交免申请费申请 | `browser` | `account` |
| `umgc_update_status` | 批量扫描收件箱开户邮件，自动入库学生账号与初始密码 | `api` | `—` |
| `umgc_select_course` | 登录学生门户（Entra ID + 本地 TOTP），完善居住州并选课注册 | `browser` | `account` |
| `umgc_set_forwarding` | 登录学生 Outlook 网页版，开启转发至原申请邮箱并保留副本 | `browser` | `account` |

### 2. 节点流转与信号契约

1. **`umgc_apply`**：
   - `initialize` ▶ `fetch-identity` ▶ `resolve-entry`
   - `resolve-entry` 依据侧载 `umgcApplyStatus` 跳转：
     - `pending` / 空 ▶ `entry_interest_form` (`submit-interest`)
     - `failed` ▶ 直接报错拒收（避免重复提交撞 `Existing Application Found`）
     - `applied` / `approved` / `enrolled` / `forwarded` / `mailbox_unavailable` ▶ `entry_already_applied` (`complete`)
     - `registered` ▶ 打开 `/admissions-form` 自动恢复：会话失效发 `entry_email_verify` (`verify-email-code`)，否则发对应表单步骤信号 (`entry_location` / `entry_personal_profile` / `entry_permanent_address` / `entry_employer` / `entry_study_plan` / `entry_tuition` / `entry_review` / `entry_acknowledgment` / `entry_await_submission`)
   - 提交收尾：`submit-application` ▶ `await-submission` ▶ `persist-apply` ▶ `complete`（只有页面明确显示申请费豁免才记 `applied`，未豁免则记 `failed` 并标记运行失败）。

2. **`umgc_update_status`**：
   - `initialize` (`umgc.update_status.initialize`)：列表无符合条件账号时发 `update_status_no_accounts` 跳至 `complete`；否则存入 `umgc.update_status.queue`。
   - `process-welcome-mail`：单次遍历队列账号，通过 `mail.listMessages` / `mail.getMessage`（含垃圾箱）提取开户邮件中的学生邮箱、初始密码与学号，写回原邮箱账号侧载并 `saveUMGC` 写入 `umgc` 学生池；单号出错不阻断后续账号。

3. **`umgc_select_course`** 与 **`umgc_set_forwarding`**：
   - 共用 Entra ID 登录段（`sign-in`、`setup-authenticator`），支持页面驱动信号互跳：`portal_needs_sign_in`、`portal_needs_authenticator`、`portal_needs_profile`、`portal_ready`。
   - **本地二维码识别与 TOTP 验证**：进入 `setup-authenticator` 扫码页（`auth_qrcode`）时，插件通过 `browser.getHTML` 截取内联 base64 二维码字节，在本地调用 PNG/BMP 解码提取 `otpauth://totp/...` 中的 Base32 `secret`，写入 `umgc` 账号侧载 `totp_secret` 与临时运行状态；随后的绑定确认（`auth_enter_otp`）及后续轮次登录（`signin_otc`）直接读取账号 `totp_secret` 并调用 `am.totp.generate` 生成 6 位动态口令。
   - `umgc_select_course` 在搜课前检测购物车角标，已有待结课则发 `portal_cart_ready` 直接跳转 `register-classes`；发现资料校验遮罩则发 `portal_needs_profile` 回跳 `complete-profile`（最多 3 次防死循环）。
   - `umgc_set_forwarding` 读取 `umgc` 账号的 `applyEmail` 作为转发目标；若 Outlook 返回 `Something went wrong`（无邮箱许可），先写回 `umgcApplyStatus = "mailbox_unavailable"` 再失败退出。

### 3. 账号侧载字段（`accountFields`）

全部声明在 `pluginId = "umgc"`，挂载到 `outlook`、`outlook_alias`、`google`、`cloudflare`、`icloud`、`umgc` 账号池：

| 字段 Key | 显示名称 | 分组 | 默认可见 | 类型/值含义 |
|---|---|---|---|---|
| `umgcApplyStatus` | 申请状态 | `UMGC` | 是 | badge：`pending` 未申请、`registered` 已注册、`applied` 已申请、`approved` 已通过、`enrolled` 已选课程、`forwarded` 已转发、`mailbox_unavailable` 未开通邮箱、`failed` 申请失败 |
| `umgcFirstName` | 名 | `UMGC` | 是 | 申请人名 |
| `umgcLastName` | 姓 | `UMGC` | 是 | 申请人姓 |
| `umgcPhone` | 电话 | `UMGC` | 否 | 美国 10 位号码（无 `+1`） |
| `umgcPostalCode` | 邮编 | `UMGC` | 否 | 美国邮编 |
| `umgcStreet` | 街道地址 | `UMGC` | 否 | 美国街道地址 |
| `umgcCity` | 城市 | `UMGC` | 否 | 城市名 |
| `umgcState` | 州 | `UMGC` | 否 | 州全称 |
| `umgcBirthdate` | 生日 | `UMGC` | 否 | `M/D/YYYY` 格式（2000–2007 年随机生成） |
| `umgcNationalId` | SSN | `UMGC` | 否 | 密码框隐藏，合法美国 SSN |
| `umgcAppliedAtUnixMilli` | 申请时间 | `UMGC` | 否 | 提交申请的 Unix 毫秒时间戳 |
| `umgcStudentEmail` | 学生邮箱 | `UMGC` | 是 | 门户开户下发的 `@student.umgc.edu` 邮箱 |
| `umgcStudentPassword` | 学生密码 | `UMGC` | 否 | 密码框隐藏，开户初始密码 |
| `totp_secret` | TOTP密钥 | `UMGC` | 否 | 密码框隐藏，本地解码并持久化保存的 Entra ID 验证器 Base32 密钥 |
| `umgcStudentId` | 学号 | `UMGC` | 否 | UMGC EmplID |
| `umgcApprovedAtUnixMilli` | 通过时间 | `UMGC` | 否 | 开户审核通过写入 Unix 毫秒时间戳 |
| `umgcEnrolledClass` | 已选课程 | `UMGC` | 否 | 已注册课程班号 |
| `umgcEnrolledAtUnixMilli` | 选课时间 | `UMGC` | 否 | 完成选课注册 Unix 毫秒时间戳 |
| `umgcForwardedAtUnixMilli` | 转发时间 | `UMGC` | 否 | Outlook 转发保存成功 Unix 毫秒时间戳 |

---

## 二、运行与配置

### 1. 任务设置项说明

- **公共筛选段**：`module.statusFilterMode`（`include` 正向 / `exclude` 反向）与 `module.umgcApplyStatusFilters`。归一化时按工作流自动给默认状态筛选：`umgc_apply -> [pending, registered]`、`umgc_update_status -> [applied]`、`umgc_select_course -> [approved]`、`umgc_set_forwarding -> [enrolled]`。
- **`umgc_apply` 专属**：
  - `module.umgcIdentityApiUrl`（默认 `https://www.meiguodizhi.com/api/v1/dz`）、`module.umgcSubmissionTimeoutSeconds`（1–3600 秒，默认 300）。
  - `module.umgcTuitionRate`：`exemption`（州外豁免）/ `out_of_state` / `in_state`。
  - `module.umgcFinanceOption`：`self_pay` / `financial_aid` / `monthly_payment_plans` / `unsure`（最多选 2 项）。
  - `module.umgcDegreeLevel` / `umgcLearningProgram` / `umgcHighSchoolType` / `umgcInterestDegree` / `umgcInterestAcademicArea`（校验拦截研究生与博士级别以保证豁免资格）。
- **`umgc_select_course` / `umgc_set_forwarding`**：
  - 账号来源限定 `umgc` 学生账号池或 `manual`（必须在 `umgc` 池存在对应记录）。
  - `umgc_select_course` 支持 `module.umgcCourseKeyword`（默认 `cyber`）与 `module.umgcClassFormat`（`online` / `onsite`）。

### 2. 外部依赖与测试验证

- 能力声明（`manifest.json`）：`http`、`browser`、`controlNodes`、`accountPool`、`proxy`、`webSession`、`mail`、`totp`、`runtime`。
- 运行单测与构建打包：

```bash
npm run typecheck
node --import tsx --test "plugins/umgc/test/**/*.test.ts"
node ./scripts/build-plugins.mjs umgc
```

---

## 三、节点与对外调用契约

所有节点通过 `NodeRequest` 接收 `handler` 与 `task` 配置，使用 `runtime.stateGet/stateSet` 键 `umgc.apply.runtime`、`umgc.update_status.queue`、`umgc.update_status.tally`、`umgc.select_course.runtime`、`umgc.set_forwarding.runtime` 与 `umgc.portal_login.runtime` 传递跨节点运行态。

| 节点 ID | Handler 标识 (`handler`) | 声明能力 | 输出信号 (`signal`) | 结果码 (`resultCode`) |
|---|---|---|---|---|
| `umgc:initialize` (`umgc_apply`) | `umgc.apply.initialize` | `account_pool`, `browser`, `proxy`, `web_session` | `default` / `failed` | `failure` |
| `umgc:fetch-identity` | `umgc.apply.fetch_identity` | `—` | `default` / `failed` | `failure` |
| `umgc:resolve-entry` | `umgc.apply.resolve_entry` | `browser` | `entry_*`（12 类跳转）/ `failed` | `failure` |
| `umgc:submit-interest` | `umgc.apply.submit_interest` | `browser` | `default` / `failed` | `failure` |
| `umgc:verify-email-code` | `umgc.apply.verify_email_code` | `account_pool`, `browser`, `mail` | `entry_*` / `failed` | `failure` |
| `umgc:submit-location` | `umgc.apply.submit_location` | `browser` | `default` / `failed` | `failure` |
| `umgc:submit-personal-profile` | `umgc.apply.submit_personal_profile` | `browser` | `default` / `failed` | `failure` |
| `umgc:submit-permanent-address` | `umgc.apply.submit_permanent_address` | `browser` | `default` / `failed` | `failure` |
| `umgc:submit-employer` | `umgc.apply.submit_employer` | `browser` | `default` / `failed` | `failure` |
| `umgc:submit-study-plan` | `umgc.apply.submit_study_plan` | `browser` | `default` / `failed` | `failure` |
| `umgc:submit-tuition` | `umgc.apply.submit_tuition` | `browser` | `default` / `failed` | `failure` |
| `umgc:confirm-review` | `umgc.apply.confirm_review` | `browser` | `default` / `failed` | `failure` |
| `umgc:submit-application` | `umgc.apply.submit_application` | `browser` | `default` / `failed` | `failure` |
| `umgc:await-submission` | `umgc.apply.await_submission` | `browser` | `default` / `failed` | `failure` |
| `umgc:persist-apply` | `umgc.apply.persist_apply` | `account_pool` | `default` / `failed` | `failure` |
| `umgc:complete` (`umgc_apply`) | `umgc.apply.complete` | `account_pool`, `browser`, `proxy`, `web_session` | `default` / `failed` | `success` / `failure` |
| `umgc:initialize` (`umgc_update_status`) | `umgc.update_status.initialize` | `account_pool` | `default` / `update_status_no_accounts` / `failed` | `failure` |
| `umgc:process-welcome-mail` | `umgc.update_status.process_welcome_mail` | `mail`, `account_pool` | `default` / `failed` | `failure` |
| `umgc:complete` (`umgc_update_status`) | `umgc.update_status.complete` | `account_pool` | `default` / `failed` | `success` / `failure` |
| `umgc:initialize` (`umgc_select_course`) | `umgc.select_course.initialize` | `account_pool`, `browser`, `proxy`, `web_session` | `default` / `failed` | `failure` |
| `umgc:resolve-portal-entry` | `umgc.select_course.resolve_portal_entry` | `browser` | `portal_ready` / `portal_needs_profile` / `portal_needs_sign_in` / `failed` | `failure` |
| `umgc:sign-in` | `umgc.select_course.sign_in` | `browser` | `portal_ready` / `portal_needs_profile` / `portal_needs_authenticator` / `failed` | `failure` |
| `umgc:setup-authenticator` | `umgc.select_course.setup_authenticator` | `browser`, `account_pool` | `portal_ready` / `portal_needs_profile` / `portal_needs_sign_in` / `failed` | `failure` |
| `umgc:complete-profile` | `umgc.select_course.complete_profile` | `browser` | `default` / `failed` | `failure` |
| `umgc:search-classes` | `umgc.select_course.search_classes` | `browser` | `default` / `portal_cart_ready` / `portal_needs_profile` / `failed` | `failure` |
| `umgc:add-to-cart` | `umgc.select_course.add_to_cart` | `browser` | `default` / `failed` | `failure` |
| `umgc:register-classes` | `umgc.select_course.register_classes` | `browser` | `default` / `failed` | `failure` |
| `umgc:persist-enrolled` | `umgc.select_course.persist_enrolled` | `account_pool` | `default` / `failed` | `failure` |
| `umgc:complete` (`umgc_select_course`) | `umgc.select_course.complete` | `account_pool`, `browser`, `proxy`, `web_session` | `default` / `failed` | `success` / `failure` |
| `umgc:initialize` (`umgc_set_forwarding`) | `umgc.set_forwarding.initialize` | `account_pool`, `browser`, `proxy`, `web_session` | `default` / `failed` | `failure` |
| `umgc:resolve-outlook-entry` | `umgc.set_forwarding.resolve_outlook_entry` | `browser` | `portal_ready` / `portal_needs_sign_in` / `failed` | `failure` |
| `umgc:open-forwarding-settings` | `umgc.set_forwarding.open_forwarding_settings` | `browser` | `default` / `failed` | `failure` |
| `umgc:submit-forwarding` | `umgc.set_forwarding.submit_forwarding` | `browser` | `default` / `failed` | `failure` |
| `umgc:persist-forwarded` | `umgc.set_forwarding.persist_forwarded` | `account_pool` | `default` / `failed` | `failure` |
| `umgc:complete` (`umgc_set_forwarding`) | `umgc.set_forwarding.complete` | `account_pool`, `browser`, `proxy`, `web_session` | `default` / `failed` | `success` / `failure` |
