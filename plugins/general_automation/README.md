# 通用自动化（general_automation）插件

提供通用自动化采集能力，包含单一模块 `general_automation` 与工作流 `resin_ipinfo_collection`（IP信息采集）。

## 1. 设计结构

- **插件与模块**
  - 插件 ID：`general_automation`
  - 模块：`general_automation`（任务类型 `general_automation`，默认工作流 `resin_ipinfo_collection`）
    - 工作流 `resin_ipinfo_collection`（IP信息采集，支持并发）：`resin_ipinfo-collection-initialize` → `resin_ipinfo-collection-run` → `resin_ipinfo-collection-complete`；支持 `full`（补缺模式）与 `all`（全量重采）两种执行范围。

## 2. 运行与配置

- **所需宿主能力（`manifest.json`）**：`http`、`browser`、`controlNodes`、`proxy`、`runtime`。
- **关键配置项**：
  - `resin_ipinfo_collection`：`module.resinIPInfoBaseUrl`、密钥 `module.resinIPInfoApiKey`、`module.resinIPInfoLeaseLimit`（`1..100`，默认 `10`），及通用 `proxy` 块；采集初始化时强制开启资源屏蔽（`blockResources: true`）。

## 3. 节点与对外调用契约

| 节点 ID (`node.id`) | 处理器 (`handler`) | 主要输入 / 依赖状态 | 输出与产物 | 信号 (`signal`) |
| --- | --- | --- | --- | --- |
| `resin_ipinfo-collection-initialize` | `general_automation.resin_ipinfo.initialize` | `proxy` 配置 | 初始化代理与 `blockResources: true` 浏览器控制节点 | `default` / `failed` |
| `resin_ipinfo-collection-run` | `general_automation.resin_ipinfo.run` | Resin URL/Token、`executionRange` | 向 Resin 领取 IP、采集 `ippure`/`ping0` 并回传结果，最终释放租约 | `default` / `failed` |
| `resin_ipinfo-collection-complete` | `general_automation.resin_ipinfo.complete` | 浏览器与代理租约 | 释放控制节点与代理租约并清理运行态；若清理失败且前置存在失败，合并返回主失败原因与清理错误；结果码 `success`/`failure` | `default` / `failed` |
