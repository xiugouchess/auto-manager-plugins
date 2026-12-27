# 账号池、取号与侧载数据块

AutoManager 统一维护核心账号池基础字段（邮箱、密码、恢复邮箱、状态、分组等），并将各插件独有的状态和业务字段通过 **账号侧载数据块（`accountFields` / `pluginData`）** 动态挂载到账号上。

## 账号来源与选号模式

任务运行配置 `config.account` 中的 `source` 为目标账号池 ID（如 `"google"`、`"outlook"`、`"umgc"`、`"cloudflare"`、`"icloud"` 等）或 `"manual"`；`accountSelectionMode` 仅支持 `"auto"`（自动获取）与 `"generate"`（自动生成，仅 `cloudflare` / `icloud` 账号源可用），典型取号方式如下：

1. **自动从账号池取号（`source` 为目标池 ID 如 `"google"` / `"outlook"` / `"umgc"`，`accountSelectionMode: "auto"`）**：按配置中的 `statusFilters`（对应取号请求的 `accountStatusFilters`，常规有效状态为 `"normal"`，支持 `"normal"` / `"disabled"` / `"invalid"`）与 `groupFilters`（对应 `accountGroupFilters`）自动选取可用账号，适合常规连续消费。
2. **结合插件侧载条件精确过滤（`accountSelectionMode: "auto"` + `pluginDataFilters`）**：在调用 `accountPool.resolvePool({ request })` 或 `accountPool.listAccounts({ request })` 时，除 `accountStatusFilters`、`accountGroupFilters` 外，还可由插件附加侧载字段过滤规则 `pluginDataFilters`（例如筛选未授权且已绑卡的账号）。
3. **手动批量录入（`source: "manual"`）**：从 `account.manualAccounts` 文本按行解析（常为 `email:password:secret` 等格式），配合插件实现的生命周期钩子 `preflightBatchAccounts?(request: unknown): unknown`（定义于 `PluginDefinition`，非 `@am/compat` 导出）在工作流初始化阶段完成格式检查、去重与账号定位。
4. **运行时新建账号（`accountSelectionMode: "generate"`，或节点内直接创建）**：使用 `cloudflare` / `icloud` 账号源并设置 `accountSelectionMode: "generate"` 自动生成注册邮箱，或在插件节点现场生成资料完成注册后调用对应的 `accountPool` 写入方法保存账号。

## 取号租约与生命周期操作

在任务节点中按条件解析候选池、认领租约、更新状态与侧载数据并释放锁的标准模式如下：

```ts
const task = req.task as {
  id?: string;
  config?: { account?: Record<string, unknown> };
} | undefined;
const taskId = task?.id ?? '';

// 1. 按任务配置与筛选条件解析可用账号绑定（返回 { pool, accountDomain, total, account }）
const binding = am.accountPool.resolvePool({
  request: {
    taskType: 'gemini',
    taskId,
    pool: 'google',
    accountSelectionMode: 'auto',
    accountStatusFilters: ['normal'],
    accountGroupFilters: ['batch-01'],
    includeUnavailableAccounts: false,
    pluginDataFilters: [
      { pluginId: 'google', key: 'geminiStatus', operator: 'eq', values: ['pending'] },
    ],
  },
});

const accountRef = { pool: binding.pool, id: binding.account.id };

// 2. 为当前任务显式认领该账号租约
am.accountPool.claimAccount({
  request: {
    taskType: 'gemini',
    taskId,
    accountRef,
  },
});

// 3. 向任务仪表盘报告当前执行账号（参数为 { account: { pool, id }, email }）
am.runtime.setRunAccount({
  account: accountRef,
  email: binding.account.email,
});

// 4. 更新账号核心状态（'normal' | 'disabled' | 'invalid'）与最近活跃时间
am.accountPool.setStatus({ account: accountRef, status: 'normal' });
am.accountPool.touchAccount({ account: accountRef });

// 5. 更新插件侧载字段（参数为 { account, pluginId, values }）
am.accountPool.setPluginData({
  account: accountRef,
  pluginId: 'google',
  values: { geminiStatus: 'subscribed', studentStatus: 'verified' },
});

// 6. 任务结束或失败时释放该任务持有的全部账号租约（宿主不会自动回收 claimAccount 租约）
am.accountPool.releaseTaskAccounts({ taskId });
```

> **资源回收边界**：`accountPool.claimAccount` 认领的账号租约不属于宿主自动回收范围，必须在收尾或异常路径显式调用 `accountPool.releaseTaskAccounts({ taskId })` 释放。完整三层自动回收表见 [工作流、节点编排与多线程并发](../workflow-and-concurrency.md)。

### `pluginDataFilters` 查询算子

通过 `accountPool.listAccounts({ request })` 或 `accountPool.resolvePool({ request })` 按侧载字段过滤时，每条规则为：

```ts
{
  pluginId: 'openai',
  key: 'registrationStatus',
  operator: 'eq' | 'neq' | 'in' | 'notIn' | 'empty' | 'nonEmpty',
  values: ['registered'],
}
```

> 若在节点中使用 `accountPool.listAccounts({ request })` 查询非常规状态（例如 `"disabled"` 或 `"invalid"`）的账号（如封禁、失效待申诉账号），应显式传入 `includeUnavailableAccounts: true` 与目标 `accountStatusFilters`；若需要分组列表，可调用 `am.accountPool.listGroups({ pool: 'google' })`。

### 专用账号池常用辅助能力

除通用的取号租约与侧载字段读写外，专用账号池还提供以下常用能力（完整签名见 [业务资源与自动化设备 API](../api-reference/resources.md)）：

- **Google OAuth 与 Outlook / Cloudflare 专用池能力**：`accountPool.incrementOAuthClientAuthorizedCount`（记录 OAuth 客户端授权次数用于均衡选型）、`accountPool.listCloudflareDomains`、`accountPool.outlookAliasParentCandidates`、`accountPool.outlookAliasCount`、`accountPool.markOutlookAliasRoundCompleted`、`accountPool.outlookRecoveryEmail`、`accountPool.deleteOutlookWithAliases`。
- **时间戳单位与 Outlook 别名轮次语义**：所有 `accountPool` 时间戳字段均为 **UTC Unix 毫秒（`int64`）**。`createOutlookAlias` 通过 SQLite 触发器自动重算母账号 `aliasCount`，但**不更新 `lastAliasGeneratedAt`**；`markOutlookAliasRoundCompleted` 是 `lastAliasGeneratedAt` 的唯一写入口（要求 `generatedAt > 0` 并按原值写入，避免未完成轮次提前触发 24h 节流）；`outlookAliasParentCandidates` 对 `alias_count < maxAliasCount` 与 `last_alias_generated_at < generatedBefore` 均采用严格 `<` 比较。

---

## 账号侧载数据块（`accountFields`）

插件通过 `describe()` 顶层返回的 `accountFields`（或各任务定义 `taskTypes[].accountPluginFields`）声明需要挂载到账号池上的扩展列、筛选器与详情分组，用于在账号池表格、筛选栏、导出预览及单账号详情弹窗中自动渲染与过滤。新增字段会自动补齐默认值；卸载插件或移除字段时界面隐藏对应列，已保存的历史 `pluginData` 键值会原样保留，升级或回滚版本不会丢失历史数据。

> **严格归属与唯一性规则**：
> - `field.pluginId` 必须是本插件的 `manifest.id` 或本插件某 `taskTypes[].accountPluginId`（`accountPluginId` 在同一 `ownerScope` 内必须全局唯一）。
> - 三元组 `(pluginId, pool, key)` 在同一 `ownerScope` 内必须全局唯一，不可在 `describe().accountFields` 与 `taskTypes[].accountPluginFields` 中重复声明同一字段（重复声明会触发加载期校验失败）。

### 多池挂载与多字段分组声明

单个插件可同时向**多个账号池**、声明**多个侧载字段**，并通过 `group` 将强关联字段归类到同一展示分组：

```ts
import { accountField } from '@am/compat';

const pools = ['openai', 'outlook'];

export function buildAccountFields() {
  return [
    accountField({
      pluginId: 'openai',
      key: 'registrationStatus',
      label: '账号状态',
      qualifiedLabel: 'OpenAI 账号状态',
      group: 'OpenAI 生命周期',
      pools, // 同时挂载到多个账号池
      type: 'badge',
      defaultValue: 'pending',
      defaultVisible: true,
      valueLabels: {
        pending: '未注册',
        registered: '已注册',
        banned: '封禁',
        rate_limited: '限流',
      },
      valueOrder: ['pending', 'registered', 'rate_limited', 'banned'],
      display: {
        type: 'badge',
        valueTones: {
          pending: 'muted',
          registered: 'success',
          rate_limited: 'warning',
          banned: 'danger',
        },
      },
    }),
    accountField({
      pluginId: 'openai',
      key: 'joinedWorkspaces',
      label: '已加入空间',
      group: 'OpenAI 工作空间',
      pool: 'openai',
      type: 'workspace_map',
      defaultValue: '',
      defaultVisible: false,
      hasMerge: true,
      display: {
        type: 'workspace_map',
      },
    }),
  ];
}
```

### `AccountFieldDefinition` 核心属性说明

| 属性 | 类型 | 说明 |
|------|------|------|
| `pluginId` | `string` | 字段归属的插件 ID（存入 `account.pluginData[pluginId][key]`） |
| `key` | `string` | 字段键名（同一 `pluginId` 下唯一） |
| `label` | `string` | 界面表格列头与筛选器名称 |
| `qualifiedLabel` | `string` | 可选：多插件同名列共存时用于区分的限定名称 |
| `group` | `string` | 可选：字段所属分组名称（用于账号导出与详情分组折叠） |
| `pool` / `pools` | `string` / `string[]` | 挂载目标池 ID（单个池用 `pool`，跨多个池声明时用数组 `pools`） |
| `display.type` | `string` | 宿主前端**仅读取 `display.type`**（忽略顶层 `type`）。具专门渲染分支的类型共 **5 种**：<br>• `"text"`：纯文本<br>• `"password"`：列表为空显示 `-`，非空默认遮罩显示 `••••••••` 且 `title` 仅为 `点击复制<字段标签>`（不暴露明文），通过 `copyText` 支持点击复制原值；编辑弹窗渲染密码框并支持显隐切换<br>• `"badge"`：单标签徽章<br>• `"multi_badge"`：逗号分隔 token 列表（**非 JSON**）渲染多个徽章<br>• `"workspace_map"`：JSON `{ id: name }` 映射（渲染为 `name (id)`，非法 JSON 时去首尾空白按原值展示，空对象显示 `-`）<br>未声明或其他值（如 `"url"`）统一按普通文本（`valueLabels[rawValue] \|\| rawValue \|\| "-"`）回退展示 |
| `defaultValue` | `string` | 字段缺省时的默认值（注意：业务查询逻辑不得假定所有历史记录都已补齐该值，写入侧应在入库或更新时显式设置） |
| `defaultVisible` | `boolean` | 是否在账号池表格默认列中展示（辅助诊断字段通常设 `false`） |
| `valueLabels` | `Record<string, string>` | 枚举值到可读中文标签的映射（用于下拉筛选和徽章显示） |
| `valueOrder` | `string[]` | 枚举值在筛选器与导出统计中的排序优先级 |
| `display.valueTones` | `Record<string, "neutral" \| "muted" \| "info" \| "success" \| "warning" \| "danger">` | 枚举值对应的视觉语义色调（共 6 项） |
| `hasMerge` | `boolean` | 为 `true` 时支持宿主机在导入或批量合并时调用插件 `mergeAccountField` 钩子进行增量合并 |

### 增量合并钩子 `mergeAccountField`

当字段包含 JSON 字典或集合（如多个已加入工作空间 `{"ws_1": "owner", "ws_2": "member"}`）且设置 `hasMerge: true` 时，在插件定义中实现 `mergeAccountField(req)` 决定旧值与新值如何合并：

```ts
mergeAccountField({ pool, pluginId, key, current, incoming }) {
  if (key === 'joinedWorkspaces') {
    const a = current ? JSON.parse(current) : {};
    const b = incoming ? JSON.parse(incoming) : {};
    const merged = { ...a, ...b };
    return { value: Object.keys(merged).length ? JSON.stringify(merged) : '' };
  }
  return { value: String(incoming ?? '') };
}
```

### 在节点中读写 `pluginData`

```ts
import { getPluginDataValue, setAccountPluginData, type AccountRecord } from '@am/compat';

// 从当前任务已解析并保存的运行时状态读取账号（或直接复用 resolvePool 返回的 binding.account）
const accountState = am.runtime.stateGet({ key: 'account' });
const account = JSON.parse(accountState.value) as AccountRecord;

// 读取（可直接使用 getPluginDataValue 辅助函数）
const status = getPluginDataValue(account, 'google', 'geminiStatus', 'pending');

// 局部更新单个或多个字段（不会擦除同插件或其他插件的未传字段）
const accountRef = { pool: account.pool, id: account.id };
am.accountPool.setPluginData({
  account: accountRef,
  pluginId: 'google',
  values: {
    geminiStatus: 'subscribed',
    lastError: '',
  },
});

// 或使用 @am/compat 辅助函数：
setAccountPluginData(accountRef, 'google', {
  geminiStatus: 'subscribed',
  lastError: '',
});
```
