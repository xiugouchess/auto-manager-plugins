# 工作台 UI 与宿主样式继承

插件可以打包内置 HTML5 单页应用作为独立工作台，或嵌入账号池管理页面充当快捷槽位面板。

## 1. 在 `manifest.json` 注册工作台页面

通过 `manifest.workbench` 声明工作台标题、图标与所有页面（若插件目录存在 `ui/`，打包器要求必须在 `manifest.workbench.pages` 中静态声明页面，否则构建会直接报错；若无 `ui/` 目录的动态工作台仍可通过 `describe().workbench` 返回同构对象）：

```json
"workbench": {
  "title": "谷歌工作台",
  "icon": "google",
  "pages": [
    {
      "id": "workbench",
      "label": "账号工作台",
      "entry": "ui/index.html#workbench",
      "hostSlot": {
        "kind": "accountPool",
        "pool": "google",
        "placement": "below"
      }
    },
    {
      "id": "intake",
      "label": "上号管理",
      "entry": "ui/index.html#intake"
    }
  ]
}
```

### 字段与 `hostSlot` 挂载规则

| 字段 | 类型 | 说明 |
|------|------|------|
| `workbench.title` | `string` | 工作台标题（省略时回退使用 `manifest.name` / `manifest.id`） |
| `workbench.icon` | `string` | 可选：导航图标标识 |
| `pages[].id` | `string` | 页面唯一标识 |
| `pages[].label` | `string` | 页面导航标签文本 |
| `pages[].entry` | `string` | `.amplugin` 包内静态 HTML 入口路径，必须位于 `ui/` 目录下（支持 `#hash` 子路由参数，宿主机通过 `/api/plugins/{pluginId}/ui/{path}` 提供服务） |
| `pages[].hostSlot` | `object` | 可选：将本页面嵌入宿主机账号池页面中一起渲染：<br>• `kind`: 目前固定为 `"accountPool"`<br>• `pool`: 目标账号池 ID（如 `"google"`）<br>• `placement`: 挂载位置：<br>&nbsp;&nbsp;- `"above"`：宿主 `AccountPoolPage` 渲染在插件 iframe **上方**（插件 iframe 在下方）<br>&nbsp;&nbsp;- `"below"`：宿主 `AccountPoolPage` 渲染在插件 iframe **下方**（插件 iframe 在上方） |

### 前端沙箱与通信约定

宿主机拉取 `/api/plugins/{pluginId}/ui/{entry}` 的 HTML 文本后，通过 `<iframe srcDoc={...} sandbox="allow-scripts allow-forms allow-downloads">`（不含 `allow-same-origin`）渲染；响应头 CSP 同时包含 `sandbox allow-scripts allow-forms allow-downloads; default-src 'self' 'unsafe-inline' data: blob:; connect-src 'none'`。因此工作台页面具有以下运行约束：

- 运行在 opaque `"null"` origin（`about:srcdoc`）：`location.hash` 为空，无 `localStorage` 与 cookie 访问能力；
- 不能直接发起宿主机或外部网络的 `fetch` / `XMLHttpRequest` 请求（`connect-src 'none'`）；
- 宿主机在接收消息时校验 `event.source === iframe.contentWindow` 且 `bridge === 'am-plugin'`。

页面与宿主机、后端动作的所有数据通信必须通过 `am-plugin` postMessage 桥接协议完成。

---

## 2. `am-plugin` 双向桥接协议

### Iframe -> Host RPC 请求与响应格式

Iframe 向 `window.parent` 发送请求对象，并监听同一 `id` 的回执：

```ts
// 请求格式
window.parent.postMessage(
  {
    bridge: 'am-plugin',
    id: 'req_1',
    method: 'plugin.action',
    params: { action: 'account-intake/sites/list', payload: {} },
  },
  '*'
);

// 响应格式（由宿主发回 iframe）
// 成功时：
{
  bridge: 'am-plugin',
  id: 'req_1',
  ok: true,
  data: unknown,
}
// 失败时：
{
  bridge: 'am-plugin',
  id: 'req_1',
  ok: false,
  error: string,
  status?: number,
  code?: string,
  details?: unknown,
}
```

#### 支持的全部 RPC `method`

| 方法名 | 参数 `params` | 行为与返回值（`data`） |
|--------|---------------|------------------------|
| `host.getContext` | 无 | 返回 `{ role, ownerScope, username, defaultOutboundProxy, resinAvailable, pageId, pluginId, moduleId, themeTokens }` |
| `host.notify` | `{ message: string; type?: 'success' \| 'info' \| 'warning' \| 'error' }` | 在宿主机全局顶部弹出 Toast 通知（未匹配类型回退 `'success'`），返回 `{ ok: true }` |
| `host.openTaskLog` | `{ taskId: string; workerIndex?: number }` | 通知宿主机打开指定任务的运行日志弹窗（`taskId` 为非空字符串），返回 `{ ok: true }` |
| `host.openAccountInbox` | `{ pool: string; accountId?: string; email?: string }` | 打开宿主机对应支持邮件的账号收件箱窗口，返回 `{ ok: true }` |
| `host.refreshAccountPool` | 无 | 通知嵌入式 `hostSlot` 所在的账号池父视图刷新列表数据，返回 `{ ok: true }` |
| `plugin.action` | `{ action: string; payload?: unknown }` | 由宿主机代为请求 `POST /api/module-actions/<moduleId>/<action>`（`action` 不可包含 `..`、前导 `/`、`?`、`#`、`\` 或编码斜杠/点）。动作返回 `null`/`undefined` 时响应 `{ ok: true }`；失败时桥接层转发 `error`、`status`、`code`（字符串时）及 `details`（非 `undefined` 时）。其中能力错误码 `CONFLICT`、`AUTH_REQUIRED`、`CREDENTIALS_REQUIRED`、`ADMIN_AUTH_REQUIRED` 映射为 HTTP `409`；父窗口仅在无 `code` 的 HTTP `401` 响应时（以及拉取 `/ui/...` 返回 `401` 时）触发 `auth:expired` |

### Host -> Iframe 主动推送事件

| `event` | `data` 结构 | 触发时机 |
|---------|-------------|----------|
| `pageChanged` | `{ pageId: string; hash: string }` | iframe `load` 事件触发时推送（`srcDoc` 下页面 `location.hash` 为空，路由依赖此处 `hash`） |
| `contextChanged` | `HostContext`（与 `host.getContext` 返回同构） | iframe `load` 事件触发时推送 |

> `pageChanged` 与 `contextChanged` 均在 iframe `load` 时推送。页面初始化时建议主动调用 `host.getContext` 获取初始上下文，并对主动拉取结果与 `pageChanged`/`contextChanged` 推送事件做好序次协调，避免乱序覆盖。

### `hostSlot` 自动高度撑开（`frameHeight`）

对于配置了 `hostSlot` 的嵌入式面板，宿主机注入尺寸监听脚本，内容高度变化时自动上报（也可通过 `postMessage` 主动上报）：

```json
{
  "bridge": "am-plugin",
  "event": "frameHeight",
  "data": { "height": 340 }
}
```

首次收到有效 `frameHeight` 前，嵌入式 iframe 初始高度为 **`360px`**；收到上报后自动钳制并调整在 **`120px ~ 4000px`** 范围内，避免内部出现双滚动条。

---

## 3. 宿主 CSS 样式继承规范

为确保所有插件工作台与平台具备统一的设计语言、配色和控件手感，工作台页面默认**自动继承宿主设计令牌（CSS Variables）与常用公共组件类**。

### 1. 自动继承的设计令牌（CSS Variables & `themeTokens`）

以下 CSS 自定义变量在 `:root` 中自动可用；`host.getContext().themeTokens` 导出全部 **11 项**计算值（`bg`、`white`、`ink`、`muted`、`soft`、`line`、`brand`、`brand-2`、`good`、`warn`、`danger`）：

| CSS 变量 | 生效基准值 | `themeTokens` 键 | 用途 |
|----------|------------|------------------|------|
| `--bg` | `#f4f7fe` | `bg` | 页面画布浅灰蓝背景 |
| `--white` | `#ffffff` | `white` | 卡片与面板纯白表面 |
| `--ink` | `#1b2559` | `ink` | 主标题与正文深靛文字 |
| `--muted` | `#8f9cbc` | `muted` | 次要辅助说明文字（生效 `:root` 覆盖值） |
| `--soft` | `#e9edf7` | `soft` | 柔和底色与浅色背景 |
| `--line` | `#e7edfb` | `line` | 边框与细分隔线颜色 |
| `--brand` | `#4318ff` | `brand` | 主品牌强调色与主按钮背景 |
| `--brand-2` | `#7551ff` | `brand-2` | 品牌渐变副色 |
| `--cyan` | `#39b8ff` | — | 辅助高亮信息色 |
| `--good` | `#05cd99` | `good` | 成功状态色 |
| `--warn` | `#ffb547` | `warn` | 警告/限流状态色 |
| `--danger` | `#ff4b55` | `danger` | 错误/封禁状态色 |
| `--shadow` | `0 14px 34px rgba(112, 144, 176, 0.12)` | — | 标准卡片投影（生效 `:root` 覆盖值） |

### 2. 可直接复用的宿主公共类名

插件前端 JSX/HTML 可直接使用宿主样式表中定义的标准卡片、按钮、徽章、工具栏与表格类：

- **容器与卡片**：`.card`、`.card-toolbar`、`.card-head-inline`
- **按钮**：`.pill-btn`（圆角药丸按钮，含 `:hover` / `:active` 状态）、`.icon-btn`
- **状态徽章**：`.status-badge` 及其语义修饰类 `.approved`、`.disable`、`.error`
- **账号池风格栏与表格**：`.pool-toolbar-row`、`.pool-muted`、`.pool-chip` / `.pool-chip.active`、`.pool-table-shell`、`.pool-table` / `.active-row`、`.pool-pagination`、`.pool-form-col`、`.pool-empty` / `.pool-empty-inline`
- **控制节点列表风格**：`.control-node-list`、`.control-node-item`、`.control-node-actions`

> 独立页默认采用满高弹性列布局；嵌入式 `hostSlot` 默认随内容高度自适应。

### 3. 插件隔离样式与彻底关闭继承（Opt-Out）

- **插件局部样式**：插件内部自定义布局与特有组件样式应使用插件语义前缀（如 `.gg-intake-grid`、`.myplugin-panel`），避免与宿主的 `.card` / `.pill-btn` / `.pool-*` 等全局公共类产生选择器冲突。
- **关闭宿主样式注入**：如果某个插件页面采用完全独立的自定义设计系统或独立主题，只需在 HTML `<head>` 中加入一行声明即可彻底禁用宿主样式注入：

```html
<meta name="am-host-styles" content="none" />
```
