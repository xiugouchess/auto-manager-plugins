# Android 模拟器与后台生命周期

本章覆盖 Android 模拟器（MuMu）实例编排、大文件流式下载解压传输、随包静态资源读取、跨线程状态与分布式锁，以及插件后台巡检生命周期钩子。

## 1. Android 模拟器控制（`emulator`）

`executionKind: "emulator"` 工作流通过 `emulator.*` 操控宿主机连接的 MuMu 模拟器实例与 UI 自动化环境。`acquire` 返回实例句柄 `node`，后续所有实例操作均以 `{ node, ... }` 形式传回：

```ts
const task = req.task as {
  id?: string;
  config?: { proxy?: Record<string, unknown> };
} | undefined;
const taskId = task?.id ?? '';
const scopeId = `emu_${taskId}_w${req.workerId ?? '0'}`;

const proxyBinding = am.proxy.resolveBrowser({
  request: {
    taskId,
    workerId: req.workerId,
    ...(task?.config?.proxy ?? {}),
  },
});

// 1. 按作用域与配置获取或克隆模拟器实例
//    mode 仅支持 'clone_template' | 'reuse_instance' | 'create_fresh'
//    proxy.enabled 为 false 或省略时，宿主会调用 resolveImplicitDefaultProxy 尝试应用默认代理（acquire 默认转为 transparent 模式；setProxy 省略或关闭 binding 时同理）
const node = am.emulator.acquire({
  request: {
    scopeId,
    ownerId: taskId,
    mode: 'clone_template',
    templateIndex: 0,
    proxy: proxyBinding,
  },
});

try {
  // 2. 配置实例代理（传入 { node, binding, mode }）
  if (proxyBinding) {
    am.emulator.setProxy({
      node,
      binding: proxyBinding,
      mode: 'transparent',
    });
  }

  // 3. 检查并启动目标应用（hasPackage 返回 { hasPackage }）
  const pkg = am.emulator.hasPackage({
    node,
    packageName: 'com.google.android.apps.bard',
  });
  if (pkg.hasPackage) {
    am.emulator.launchApp({
      node,
      packageName: 'com.google.android.apps.bard',
    });
  }

  // 4. 基于 UI Accessibility 节点树等待与点击（selector 为结构化对象）
  const uiNode = am.emulator.waitNode({
    node,
    selector: { textContains: 'Sign in' },
    timeoutMs: 15000,
  });
  am.emulator.clickNode({
    node,
    selector: { textContains: uiNode.text || 'Sign in' },
    timeoutMs: 5000,
  });
} finally {
  // 5. 完成后释放作用域（release.action 仅支持 'keep_running' | 'shutdown_keep' | 'shutdown_delete'）
  am.emulator.releaseScope({
    scopeId,
    release: { action: 'shutdown_delete' },
  });
}
```

> **自动回收边界**：宿主机在单次迭代/运行代际回收时调用 `Emulator.ReleaseScope(taskID)`，**仅匹配 `scopeId === taskID`**。像上方 `emu_${taskId}_w${workerId}` 这类自定义 `scopeId` 实例不会被宿主机自动回收，必须由插件在 `finally` 或收尾节点显式调用 `emulator.releaseScope` 释放。完整三层自动回收说明见 [工作流、节点编排与多线程并发](../workflow-and-concurrency.md)。

---

## 2. 大体积二进制流式下载、转码解压与分片推送

受 `16 MiB` 单次 JSON 负载限制，插件不得把大体积 APK、Frida Server 或压缩包（如 `.xz` / `.tar`）一次性作为 Base64 字符串传入 JS 内存，应使用 **Blob 通道（单次调用容量上限 `64 MiB`）** 分片处理：

```ts
// 1. 直接将 HTTP 响应流式写入宿主机 Blob 池，返回 { status, blobId, size, sha256 }
const dl = am.http.request({
  method: 'GET',
  url: 'https://github.com/frida/frida/releases/download/16.5.2/frida-server-16.5.2-android-arm64.xz',
  responseMode: 'blob',
  timeoutMs: 120000,
});
if (dl.status < 200 || dl.status >= 300 || !dl.blobId) {
  throw new Error(`Download failed: HTTP ${dl.status}`);
}

const xzBlobId = dl.blobId;
let gzBlobId = '';

try {
  // 2. 解压 XZ 并转码为 GZIP（保持在 Blob 通道内），
  //    若设备端缺少 gunzip，也可直接传 outputFormat: 'raw', outputMode: 'blob' 解压为原始二进制
  const decompressed = am.compress.decompress({
    algorithm: 'xz',
    inputBlobId: xzBlobId,
    outputFormat: 'gzip',
    outputMode: 'blob',
  });
  gzBlobId = decompressed.blobId!;

  // 3. 按 limit <= 2 MiB 循环读取分片（返回 { data, length, eof, size, sha256 }）并推送至模拟器
  const chunkSize = 2 * 1024 * 1024;
  const remoteTmp = '/data/local/tmp/frida-server.gz';

  am.emulator.shell({
    node,
    command: `rm -f ${remoteTmp}`,
  });

  let offset = 0;
  while (true) {
    const chunk = am.blob.read({
      blobId: gzBlobId,
      offset,
      limit: chunkSize,
      encoding: 'base64',
    });
    if (chunk.length > 0 && chunk.data) {
      const partPath = `${remoteTmp}.part`;
      am.emulator.pushFile({
        node,
        remotePath: partPath,
        contentBase64: chunk.data,
      });
      am.emulator.shell({
        node,
        command: `cat ${partPath} >> ${remoteTmp} && rm -f ${partPath}`,
      });
      offset += chunk.length;
    }
    if (chunk.eof) {
      break;
    }
  }

  // 4. 在模拟器内解压并赋予可执行权限
  am.emulator.shell({
    node,
    command: `gunzip -f ${remoteTmp} && chmod 755 /data/local/tmp/frida-server`,
  });
} finally {
  // 5. 务必及时清理 Blob 释放配额
  if (xzBlobId) am.blob.delete({ blobId: xzBlobId });
  if (gzBlobId) am.blob.delete({ blobId: gzBlobId });
}
```

---

## 3. 随包静态资源读取（`manifest.assets` + `runtime.readAsset`）

当插件随 `.amplugin` 分发 JS 注入脚本、配置字典或预置 APK 时：

1. 在 `manifest.json` 的 `"assets"` 数组显式列出每个资源相对路径（如 `"assets/billing.js"`、`"assets/module_billing910.apk"`）。
2. 在运行时调用默认开放的 `am.runtime.readAsset` 读取（**默认 `encoding` 为 `'base64'`**；若直接读取文本文件，请显式传入 `encoding: 'utf8'` 与 `outputMode: 'utf8'`）：

```ts
// 读取小体积文本脚本（显式指定 utf8，默认 encoding 为 'base64'）
const scriptRes = am.runtime.readAsset({
  path: 'assets/billing.js',
  encoding: 'utf8',
  outputMode: 'utf8',
});
const scriptText = scriptRes.data ?? '';

// 读取大体积内置 APK（写入 Blob 池后通过 blob.read + emulator.pushFile 或 installAPK 传入设备）
const apkInfo = am.runtime.readAsset({
  path: 'assets/module_billing910.apk',
  outputMode: 'blob',
});
try {
  // apkInfo => { path, blobId, size, totalSize, sha256, offset, eof }
  const firstChunk = am.blob.read({
    blobId: apkInfo.blobId!,
    offset: 0,
    limit: 2 * 1024 * 1024,
    encoding: 'base64',
  });
} finally {
  if (apkInfo.blobId) am.blob.delete({ blobId: apkInfo.blobId });
}
```

---

## 4. 持久化存储、共享状态与分布式锁

由于每次节点/钩子调用不能依赖模块级全局变量持久化，跨步骤与跨并发线程的数据协调依赖以下接口：

| 机制 | 能力方法 | 参数与返回特征 |
|------|----------|--------------|
| 运行时单任务内暂存 | `runtime.stateGet` / `runtime.stateSet` | `stateGet({ key }) -> { value, exists }`，`stateSet({ key, value })`，绑定当前执行作用域 |
| 跨调用 KV、CAS 与锁 | `state.get` / `set` / `delete` / `cas` / `lock` / `unlock` | `get({ key }) -> { value, exists }`；`cas({ key, expected, next, ttlMs? }) -> { swapped }`；`lock({ key, ttlMs? }) -> { token, acquired }` |
| 结构化文档集合 | `documents.get` / `list` / `put` / `delete` | `get({ collection, key }) -> { value, exists }`、`put({ collection, key, value })`、`list({ collection })`、`delete({ collection, key }) -> { deleted }` |
| 通用持久化配置数据 | `persistentData.get` / `update` | `get({}) -> Record<string, unknown>`；`update({ set?, delete? })` 增量写入与删除持久键 |
| 后台编排任务接口 | `tasks.listGroups` / `createTask` / `getTask` / `startTask` / `stopTask` / `deleteTask` | 任务标识统一使用字符串 `id`（如 `getTask({ id })`）；普通新任务启动须显式传 `startTask({ id, options: { runCount: 1, concurrency: 1 } })`（`runCount` 范围 `1..10000`、`concurrency` 须为正整数）；`paused` 暂停态恢复走 `ResumeFromPause` 复用原运行，批量续跑由宿主重算 `runCount` 但仍须正整数 `concurrency` |

### 分布式互斥锁与 CAS 示例

```ts
const lock = am.state.lock({
  key: 'gemini_token_refresh_lock',
  ttlMs: 30000,
});
if (lock.acquired) {
  try {
    const cur = am.state.get({ key: 'token_counter' });
    const nextVal = Number(cur.exists ? cur.value : 0) + 1;
    // 键不存在时须省略 expected（或传 null）；仅当键已存在（如值为数字 0）时才传 expected: cur.value
    am.state.cas({
      key: 'token_counter',
      ...(cur.exists ? { expected: cur.value } : {}),
      next: nextVal,
      ttlMs: 60000,
    });
  } finally {
    am.state.unlock({
      key: 'gemini_token_refresh_lock',
      token: lock.token,
    });
  }
}
```

---

## 5. 后台生命周期钩子（`onTick` 与 `onTaskFinished`）

在 `manifest.json` 启用 `hooks` 后，宿主机自动调度后台生命周期函数：

```json
"hooks": {
  "tickIntervalSeconds": 5,
  "onTaskFinished": true
}
```

- **`onTick(req)`**：按 `tickIntervalSeconds` 周期触发，适合做设备回收巡检、未完成订单补偿或延迟同步队列消费。返回值为 `{ sleep?: boolean }`：当本轮无事可做时返回 `{ sleep: true }` 通知宿主机进入长休眠节能，有待处理工作或需按常规周期继续巡检时返回 `{ sleep: false }`（或空对象 `{}`）。
- **`onTaskFinished(req)`**：任务彻底结束（完成、失败或手动停止）后触发一次，常用于清理任务级外部资源、归集跨线程报表或向工作台写入终态记录。
