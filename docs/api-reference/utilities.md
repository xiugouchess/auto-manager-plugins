# 内置通用工具与运行时配额参考

本文档涵盖**默认开放**的 6 个通用工具能力命名空间（共 **19 项**能力，无需在 `manifest.capabilities` 中申请）：`crypto` (8)、`compress` (2)、`blob` (3)、`html` (3)、`domain` (2)、`sandbox` (1)，以及内置 Web 全局对象与运行时调用配额。

---

## 1. `crypto` 命名空间（8 项，默认开放）

提供密码学随机字节、摘要、HMAC、非对称密钥对生成/RSA 加密/签名验证及 AES-GCM 对称加解密。

### `crypto.randomBytes`
- **能力名**：`crypto.randomBytes`
- **签名**：
  ```ts
  am.crypto.randomBytes(params: {
    size: number;
    encoding?: 'base64' | 'hex';
  }): {
    data: string;
    encoding: 'base64' | 'hex';
    size: number;
  }
  ```
- **说明**：`size` 范围为 `0..1048576` 字节；`encoding` 默认 `"base64"`（仅支持 `"base64"` 与 `"hex"`）。

### `crypto.hash`
- **能力名**：`crypto.hash`
- **签名**：
  ```ts
  am.crypto.hash(params: {
    algorithm?: 'sha256' | 'sha384' | 'sha512' | 'sha1' | 'md5';
    data?: string;
    dataBase64?: string;
    dataHex?: string;
    encoding?: string;
    inputEncoding?: 'utf8' | 'base64' | 'hex';
    outputEncoding?: 'hex' | 'base64';
  }): {
    algorithm: string;
    digest: string;
    encoding: 'hex' | 'base64';
  }
  ```
- **说明**：`algorithm` 默认 `"sha256"`（自动忽略 `-`）；输入优先读取 `dataBase64` / `dataHex`，否则按 `inputEncoding`（省略且未传 `dataBase64`/`dataHex` 时回退 `encoding`，默认 `"utf8"`）解码 `data`；`outputEncoding` 默认 `"hex"`。

### `crypto.hmac`
- **能力名**：`crypto.hmac`
- **签名**：
  ```ts
  am.crypto.hmac(params: {
    algorithm?: 'sha256' | 'sha384' | 'sha512' | 'sha1' | 'md5';
    key?: string;
    keyBase64?: string;
    keyHex?: string;
    keyEncoding?: 'utf8' | 'base64' | 'hex';
    data?: string;
    dataBase64?: string;
    dataHex?: string;
    encoding?: string;
    inputEncoding?: 'utf8' | 'base64' | 'hex';
    outputEncoding?: 'hex' | 'base64';
  }): {
    algorithm: string;
    digest: string;
    encoding: 'hex' | 'base64';
  }
  ```
- **说明**：`algorithm` 默认 `"sha256"`；`outputEncoding` 默认 `"hex"`。

### `crypto.generateKeyPair`
- **能力名**：`crypto.generateKeyPair`
- **签名**：
  ```ts
  am.crypto.generateKeyPair(params?: {
    algorithm?: 'ed25519' | 'ecdsa-p256' | 'rsa';
    modulusLength?: 2048 | 3072 | 4096;
  }): {
    algorithm: string;
    publicKeyPem: string;
    privateKeyPem: string;
  }
  ```
- **说明**：`algorithm` 默认 `"ed25519"`（`"ecdsa"`/`"p256"` 规范化为 `"ecdsa-p256"`）；RSA 默认 `modulusLength: 2048`。返回 PKIX 公钥 PEM 与 PKCS#8 私钥 PEM。

### `crypto.rsaEncrypt`
- **能力名**：`crypto.rsaEncrypt`
- **签名**：
  ```ts
  am.crypto.rsaEncrypt(params: {
    publicKeyPem: string;
    padding?: 'oaep-sha256' | 'oaep-sha1' | 'pkcs1v15';
    data?: string;
    dataBase64?: string;
    dataHex?: string;
    inputEncoding?: 'utf8' | 'base64' | 'hex';
    outputEncoding?: 'base64' | 'hex';
  }): {
    ciphertext: string;
    encoding: 'base64' | 'hex';
  }
  ```
- **说明**：`padding` 默认 `"oaep-sha256"`（`"oaep"` 等同 `"oaep-sha1"`）；`outputEncoding` 默认 `"base64"`。

### `crypto.sign`
- **能力名**：`crypto.sign`
- **签名**：
  ```ts
  am.crypto.sign(params: {
    algorithm?: string;
    privateKeyPem: string;
    data?: string;
    dataBase64?: string;
    dataHex?: string;
    inputEncoding?: 'utf8' | 'base64' | 'hex';
    outputEncoding?: 'base64' | 'hex';
  }): {
    signature: string;
    encoding: 'base64' | 'hex';
    algorithm: string;
  }
  ```
- **说明**：Ed25519 密钥默认 `"ed25519"`；ECDSA 密钥默认 `"ecdsa-sha256"`（支持 256/384/512）；RSA 密钥默认 `"rsa-sha256"`（含 `"pss"` 或 `"ps"` 前缀时使用 RSA-PSS，支持 256/384/512）；`outputEncoding` 默认 `"base64"`。

### `crypto.verify`
- **能力名**：`crypto.verify`
- **签名**：
  ```ts
  am.crypto.verify(params: {
    algorithm?: string;
    publicKeyPem: string;
    signature: string;
    signatureEncoding?: 'base64' | 'hex';
    data?: string;
    dataBase64?: string;
    dataHex?: string;
    inputEncoding?: 'utf8' | 'base64' | 'hex';
  }): {
    valid: boolean;
  }
  ```
- **说明**：`signatureEncoding` 默认 `"base64"`。

### `crypto.aesGcm`
- **能力名**：`crypto.aesGcm`
- **签名**：
  ```ts
  // 加密
  am.crypto.aesGcm(params: {
    action: 'encrypt';
    key?: string;
    keyBase64?: string;
    keyHex?: string;
    keyEncoding?: 'base64' | 'hex' | 'utf8';
    iv?: string;
    ivBase64?: string;
    nonce?: string;
    nonceBase64?: string;
    nonceEncoding?: 'base64' | 'hex' | 'utf8';
    aad?: string;
    aadBase64?: string;
    aadEncoding?: 'utf8' | 'base64' | 'hex';
    data?: string;
    plaintext?: string;
    dataBase64?: string;
    dataHex?: string;
    inputEncoding?: 'utf8' | 'base64' | 'hex';
    outputEncoding?: 'base64' | 'hex' | 'utf8';
  }): {
    ciphertext: string;
    iv: string;
    nonce: string;
    tag: string;
    encoding: string;
  }

  // 解密
  am.crypto.aesGcm(params: {
    action: 'decrypt';
    key?: string;
    keyBase64?: string;
    keyHex?: string;
    keyEncoding?: 'base64' | 'hex' | 'utf8';
    iv?: string;
    ivBase64?: string;
    nonce?: string;
    nonceBase64?: string;
    nonceEncoding?: 'base64' | 'hex' | 'utf8';
    aad?: string;
    aadBase64?: string;
    aadEncoding?: 'utf8' | 'base64' | 'hex';
    ciphertext?: string;
    data?: string;
    ciphertextBase64?: string;
    dataBase64?: string;
    dataHex?: string;
    tagBase64?: string;
    inputEncoding?: 'base64' | 'hex' | 'utf8';
    outputEncoding?: 'utf8' | 'base64' | 'hex';
  }): {
    data: string;
    plaintext: string;
    encoding: string;
  }
  ```
- **说明**：
  - 密钥须为 16 / 24 / 32 字节（AES-128/192/256）；仅传 `key` 时 `keyEncoding` 默认 `"base64"`。
  - Nonce/IV 长度固定为 12 字节；仅传 `nonce` / `iv` 时 `nonceEncoding` 默认 `"base64"`；`encrypt` 省略时自动随机生成 12 字节，`decrypt` 必传。
  - `encrypt` 默认 `inputEncoding: "utf8"`、`outputEncoding: "base64"`，返回的 `ciphertext` 包含密文与尾部 16 字节认证 Tag，`iv`/`nonce` 为同一编码后的 Nonce，`tag` 为分离的认证 Tag。
  - `decrypt` 默认 `inputEncoding: "base64"`、`outputEncoding: "utf8"`；若密文未拼接 Tag，可额外传 `tagBase64`；返回字段同时提供 `data` 与 `plaintext`。

- **常见错误码**：`INVALID_ARGUMENT`、`CRYPTO_DECRYPT_FAILED`

```ts
// 示例：生成随机字节并计算 SHA-256 摘要
const nonce = am.crypto.randomBytes({ size: 32, encoding: 'hex' }).data;
const digest = am.crypto.hash({ algorithm: 'sha256', data: nonce, outputEncoding: 'base64' }).digest;
```

---

## 2. `compress` 命名空间（2 项，默认开放）

支持 `gzip`、`zlib`、`deflate` 压缩与 `gzip`、`xz`、`zlib`、`deflate` 解压，支持纯内存（`outputMode: "base64"`）或宿主机 Blob 池（`outputMode: "blob"`）输出。

### `compress.compress`
- **能力名**：`compress.compress`
- **签名**：
  ```ts
  am.compress.compress(params: {
    algorithm?: 'gzip' | 'zlib' | 'deflate';
    data?: string;
    dataBase64?: string;
    inputBlobId?: string;
    outputMode?: 'base64' | 'blob';
    level?: number;
  }): {
    dataBase64?: string;
    blobId?: string;
    size: number;
    rawSize: number;
    sha256: string;
    algorithm: string;
  }
  ```
- **说明**：`algorithm` 默认 `"gzip"`；`outputMode` 默认 `"base64"`；`level` 为 `0` 或省略时使用默认压缩级别。

### `compress.decompress`
- **能力名**：`compress.decompress`
- **签名**：
  ```ts
  am.compress.decompress(params: {
    algorithm: 'gzip' | 'xz' | 'zlib' | 'deflate';
    dataBase64?: string;
    inputBlobId?: string;
    maxBytes?: number;
    outputFormat?: 'raw' | 'gzip';
    outputMode?: 'base64' | 'blob';
    offset?: number;
    limit?: number;
  }): {
    dataBase64?: string;
    blobId?: string;
    size?: number;
    totalSize: number;
    rawSize: number;
    sha256?: string;
    offset: number;
    length?: number;
    eof: boolean;
  }
  ```
- **说明**：
  - `maxBytes` 默认且上限为 `64 MiB`（`67108864`）。
  - `outputFormat` 默认 `"raw"`；设为 `"gzip"` 配合 `outputMode: "blob"` 可直接将 `.xz` 等格式转码为 `.gz` 并返回 `blobId`。
  - `outputMode: "base64"` 返回 `dataBase64`、`totalSize`、`rawSize`、`offset`、`length`、`eof`；`outputMode: "blob"` 返回 `blobId`、`size`、`totalSize`、`rawSize`、`sha256`、`offset: 0`、`eof: true`。
- **错误码**：`INVALID_ARGUMENT`、`BLOB_NOT_FOUND`、`PAYLOAD_TOO_LARGE`

---

## 3. `blob` 命名空间（3 项，默认开放）

管理单次调用周期内的临时二进制 Blob 存储（单次调用总容量上限 **64 MiB**，调用结束后自动释放）。

### `blob.read`
- **能力名**：`blob.read`
- **签名**：
  ```ts
  am.blob.read(params: {
    blobId: string;
    offset?: number;
    limit?: number;
    encoding?: 'base64' | 'hex' | 'utf8';
  }): {
    blobId: string;
    size: number;
    sha256: string;
    contentType: string;
    offset: number;
    length: number;
    eof: boolean;
    encoding: string;
    data: string;
  }
  ```
- **说明**：`encoding` 默认 `"base64"`；支持大文件分片读取（`offset`、`limit` 须为非负整数）。

### `blob.info`
- **能力名**：`blob.info`
- **签名**：
  ```ts
  am.blob.info(params: {
    blobId: string;
  }): {
    blobId: string;
    size: number;
    sha256: string;
    contentType: string;
  }
  ```

### `blob.delete`
- **能力名**：`blob.delete`
- **签名**：
  ```ts
  am.blob.delete(params: {
    blobId: string;
  }): {
    deleted: boolean;
  }
  ```

- **常见错误码**：`BLOB_NOT_FOUND`、`INVALID_ARGUMENT`、`CAPABILITY_UNAVAILABLE`

---

## 4. `html` 命名空间（3 项，默认开放）

提供基于标准 DOM 解析器与 CSS 选择器的 HTML 文档分析能力。

### `html.parse`
- **能力名**：`html.parse`
- **签名**：
  ```ts
  am.html.parse(params: {
    html: string;
    baseUrl?: string;
  }): {
    title: string;
    text: string;
    links: Array<{ text: string; href: string }>;
    meta: Array<{
      name?: string;
      property?: string;
      content?: string;
      httpEquiv?: string;
    }>;
    forms: Array<{
      id: string;
      name: string;
      action: string;
      method: string;
      enctype: string;
      fields: Array<Record<string, unknown>>;
      hiddenInputs: Record<string, string>;
    }>;
  }
  ```

### `html.query`
- **能力名**：`html.query`
- **签名**：
  ```ts
  am.html.query(params: {
    html: string;
    selector: string;
    limit?: number;
  }): {
    count: number;
    elements: Array<{
      tag: string;
      id: string;
      classes: string[];
      attrs: Record<string, string>;
      text: string;
      html: string;
    }>;
  }
  ```

### `html.extractForms`
- **能力名**：`html.extractForms`
- **签名**：
  ```ts
  am.html.extractForms(params: {
    html: string;
    baseUrl?: string;
  }): {
    forms: Array<{
      id: string;
      name: string;
      action: string;
      method: string;
      enctype: string;
      fields: Array<Record<string, unknown>>;
      hiddenInputs: Record<string, string>;
    }>;
  }
  ```

- **错误码**：`INVALID_ARGUMENT`（缺少或非法的 CSS 选择器）

---

## 5. `domain` 命名空间（2 项，默认开放）

基于内置 Public Suffix List（PSL）解析主机名，识别 `.co.uk`、`.com.cn`、`.edu.au` 等多级后缀。三个输入字段至少提供一个（解析优先级：`domain` -> `host` -> `url`）。

### `domain.publicSuffix`
- **能力名**：`domain.publicSuffix`
- **签名**：
  ```ts
  am.domain.publicSuffix(params: {
    domain?: string;
    host?: string;
    url?: string;
  }): {
    host: string;
    publicSuffix: string;
    icann: boolean;
  }
  ```

### `domain.effectiveTLDPlusOne`
- **能力名**：`domain.effectiveTLDPlusOne`
- **签名**：
  ```ts
  am.domain.effectiveTLDPlusOne(params: {
    domain?: string;
    host?: string;
    url?: string;
  }): {
    host: string;
    effectiveTLDPlusOne: string;
  }
  ```

- **错误码**：`INVALID_ARGUMENT`

---

## 6. `sandbox` 命名空间（1 项，默认开放）

提供受限独立 JS 执行沙箱，用于在独立纯净上下文顺序执行脚本并获取最后一个表达式结果。

### `sandbox.eval`
- **能力名**：`sandbox.eval`
- **签名**：
  ```ts
  am.sandbox.eval(params: {
    scripts?: string[];
    script?: string;
    globals?: Record<string, unknown>;
    timeoutMs?: number;
  }): {
    result: unknown;
  }
  ```
- **参数与约束**：
  - `scripts` 与 `script` 至少提供其一（若同时提供，`script` 会追加在 `scripts` 之后执行）；必须使用 `scripts` 或 `script`。
  - 默认超时 **`15,000 ms`**，最大允许 **`30,000 ms`**；最大调用栈深度 **1024 帧**。
  - 沙箱内置 Web 全局对象（`atob`、`btoa`、`TextEncoder`、`TextDecoder`、`URL`、`URLSearchParams`）及辅助函数 `__sandboxSHA256Base64(data, encoding?)`、`__sandboxRandomBase64(size?)`（`size` 范围 `0..65536`，默认 `16`）。
  - 返回值为最后一个表达式经过 `JSON.stringify` / `JSON.parse` 序列化后的 `result`（受 **16 MiB** JSON 大小限制；若返回未决 `Promise`，抛出 `SANDBOX_PENDING_PROMISE`）。
- **错误码**：`INVALID_ARGUMENT`、`SANDBOX_PENDING_PROMISE`、`PAYLOAD_TOO_LARGE`、`PLUGIN_ERROR`

```ts
// 示例：在隔离沙箱执行计算
const res = am.sandbox.eval({
  scripts: [
    'const digest = __sandboxSHA256Base64(seed + ":" + nonce);',
    '({ digest, ok: digest.startsWith("00") });',
  ],
  globals: { seed: 's_123', nonce: 42 },
  timeoutMs: 5000,
});
```

---

## 内置 Web 全局对象与运行时调用配额

### 运行时内建 Web 全局对象

除标准 ES2020 内建语法外，JS 运行时原生挂载了以下 Web API（在插件任意文件可直接使用，无需额外 polyfill）：

- `atob(encoded: string): string` / `btoa(raw: string): string`
- `TextEncoder` / `TextDecoder`（支持 UTF-8 与 Latin1/ISO-8859-1 编解码）
- `URL` / `URLSearchParams`（WHATWG URL 解析与查询串序列化）

> 同时 `@am/compat/encoding` 提供基于这些原生全局对象封装的 `utf8ToBytes`、`bytesToUtf8`、`bytesToBase64`、`base64ToBytes`、`bytesToHex`、`hexToBytes` 等辅助函数。

### 运行时调用配额

| 资源维度 | 限制阈值 | 超限表现 / 触发错误码 |
|----------|----------|-----------------------|
| 单次能力调用 JSON 请求/响应体 | **16 MiB** (`16 * 1024 * 1024` 字节) | `PAYLOAD_TOO_LARGE`（大二进制需改用 `blob` 通道） |
| 单次调用 Blob Pool 总内存 | **64 MiB** | `PAYLOAD_TOO_LARGE`（读取完毕可调用 `blob.delete` 释放） |
| 单次插件执行宿主能力调用次数 | **10,000 次** | `HOST_CALL_LIMIT`（避免无节制轮询，合理使用 `runtime.sleep`） |
| JS 虚拟机最大调用栈深度 | **1024 帧** | `RangeError: Maximum call stack size exceeded` |
| `sandbox.eval` 执行超时 | 默认 **15,000 ms** / 最大 **30,000 ms** | `PLUGIN_ERROR` / context deadline |
| 单个 `.amplugin` 安装包 | 最大 **64 MiB**、最多 **2048 个文件** | 构建/上传校验拒绝 |
