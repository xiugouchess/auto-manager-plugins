# auto-manager-plugins

AutoManager 官方 TypeScript 插件开发仓库，包含插件 SDK（`@am/sdk`）、兼容辅助库（`@am/compat`）、15 个官方自动化插件源码、跨平台打包器与完整的插件开发者文档库。

## 仓库结构

- `packages/am-sdk/`：核心插件 SDK 类型声明与运行时入口（`amplugin.d.ts`、`src/index.ts`、`src/testing.ts`），提供 `registerPlugin`、`AmError`、`outcome*` 结果构造器以及单元测试模拟运行时 `withMockAm` / `createMockAm`。
- `packages/am-compat/`：高层任务编排与业务封装库（`task.ts`、`account.ts`、`browser.ts`、`http.ts`、`services.ts`、`encoding.ts`、`qrcode.ts`），封装节点信号常量、设置项构造、协议客户端、代理、二维码解码与账号池操作。
- `plugins/<dir>/`：15 个官方 TypeScript 插件独立源码与资源目录（`manifest.json`、`src/`、`test/`、`assets/`、`ui/`）。
- `scripts/build-plugins.mjs`：跨平台插件编译与打包脚本，基于 `esbuild` 编译为 ES2020 IIFE 并生成确定性 `.amplugin` ZIP 包。
- `scripts/verify-contracts.mjs`：全仓语义契约门禁脚本，校验全部官方插件的唯一性、工作流闭环、步骤 `handler`、`settingsSchema`、`inputMapping`、能力声明与浏览器动作白名单。
- `build-plugins.sh`：调用 `scripts/build-plugins.mjs` 打包全部（或按参数过滤的）官方插件的 Shell 包装入口（不执行 `typecheck` 或 `npm test`）。
- `docs/`：完整的插件开发者文档库，详见 [文档中心](docs/README.md)。
- `dist/`：`.amplugin` 构建产物输出目录（Git 忽略）。

## 快速命令

```bash
# 安装工作区依赖
npm ci

# TypeScript 类型检查
npm run typecheck

# 运行全量插件单元测试，并自动执行 verify-contracts 语义契约门禁
npm test

# 构建并打包全部 15 个官方插件到 dist/*.amplugin
bash ./build-plugins.sh

# 仅打包指定插件（使用位置参数，可传目录名或 pluginId，多插件空格分隔）
node scripts/build-plugins.mjs google
node scripts/build-plugins.mjs openai microsoft --rebuild-ui
# 强制重新编译所有带 ui/ 目录的插件前端并打包全部插件
node scripts/build-plugins.mjs --rebuild-ui
```

## 官方插件列表（15 个）

| # | 目录 | 插件 ID | 产物 | 说明 | 文档 |
|---|------|---------|------|------|------|
| 1 | `plugins/workbuddy` | `workbuddy` | `dist/workbuddy.amplugin` | WorkBuddy 授权工作流与可复用授权节点 | [README](plugins/workbuddy/README.md) |
| 2 | `plugins/whatsapp` | `whatsapp` | `dist/whatsapp.amplugin` | WhatsApp 自动化注册工作流 | [README](plugins/whatsapp/README.md) |
| 3 | `plugins/x` | `x` | `dist/x.amplugin` | X 自动化注册与代理切换工作流 | [README](plugins/x/README.md) |
| 4 | `plugins/oracle` | `oracle` | `dist/oracle.amplugin` | Oracle 云账号注册与免费实例（AMD/ARM）API 自动开机、防重复开机与多区域防并发工作流 | [README](plugins/oracle/README.md) |
| 5 | `plugins/wool_zone` | `wool_zone` | `dist/wool_zone.amplugin` | 羊毛专区：Intern 账号注册、邮箱激活与 API Key 提取工作流 | [README](plugins/wool_zone/README.md) |
| 6 | `plugins/mirasim` | `mirasim` | `dist/mirasim.amplugin` | Mirasim 账号注册、邮箱验证与平台授权 | [README](plugins/mirasim/README.md) |
| 7 | `plugins/grok` | `grok` | `dist/grok.amplugin` | Grok / xAI 注册、SSO 授权与 Turnstile 诊断 | [README](plugins/grok/README.md) |
| 8 | `plugins/microsoft` | `microsoft` | `dist/microsoft.amplugin` | Microsoft / Outlook 令牌刷新、别名创建与重授权 | [README](plugins/microsoft/README.md) |
| 9 | `plugins/nodefetch` | `node_fetch` | `dist/node_fetch.amplugin` | 代理节点获取、Resin 同步与 NexBrowser 提取 | [README](plugins/nodefetch/README.md) |
| 10 | `plugins/general_automation` | `general_automation` | `dist/general_automation.amplugin` | 通用自动化：Resin IP 信息采集工作流 | [README](plugins/general_automation/README.md) |
| 11 | `plugins/runtime_diagnostics` | `runtime_diagnostics` | `dist/runtime_diagnostics.amplugin` | 运行诊断：浏览器与控制节点探测、GPU 队列、能力验证、混合会话验证、验证码诊断、hCaptcha 数据集采集与 hCaptcha 测试 3X3 | [README](plugins/runtime_diagnostics/README.md) |
| 12 | `plugins/public_welfare_automation` | `public_welfare_automation` | `dist/public_welfare_automation.amplugin` | 公益站签到：多站点公益签到、ChatFlows 签到、Casa 签到与兼容 API 保活 | [README](plugins/public_welfare_automation/README.md) |
| 13 | `plugins/umgc` | `umgc` | `dist/umgc.amplugin` | UMGC 校园账号申请、本地 TOTP 绑定与选课流程 | [README](plugins/umgc/README.md) |
| 14 | `plugins/openai` | `openai` | `dist/openai.amplugin` | OpenAI 注册、Sentinel 授权、工作空间与订阅维护 | [README](plugins/openai/README.md) |
| 15 | `plugins/google` | `google` | `dist/google.amplugin` | Google 登录、协议维护、家庭组、Gemini 开通与 5 页工作台 | [README](plugins/google/README.md) |

## 文档导航

从 [AutoManager 插件开发文档中心](docs/README.md) 开始，查阅：
- [插件严格契约与加载校验规范](docs/plugin-specification.md)
- [快速开始与插件清单](docs/quick-start.md)
- [工作流、节点编排与多线程并发](docs/workflow-and-concurrency.md)
- [任务设置与运行仪表盘](docs/settings-and-dashboard.md)
- [场景指南](docs/README.md#开发指南) 与 [主机能力 API 参考](docs/README.md#主机能力-api-参考)
- [工作台 UI 开发](docs/workbench-ui.md)、[本地测试与在线调试](docs/debugging-and-testing.md)、[常见错误排查](docs/troubleshooting-errors.md) 与 [构建打包发布](docs/packaging-and-release.md)
