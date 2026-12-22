import {
  base64ToBytes,
  bytesToBase64,
  emulatorPushFile,
  emulatorShell,
  runtimeNow,
  runtimeSleep,
} from '@am/compat';
import {
  BILLING_MODULE_REMOTE,
  FRIDA_INJECT_REMOTE,
  FRIDA_VERSION,
  PACKAGE_GOOGLE_ONE,
  readBillingJSAsset,
  readBillingModuleAPKBase64,
  readBillingModuleSize,
} from './assets.ts';

const FRIDA_DOWNLOAD_DEFAULT_BASE_URL = `https://github.com/frida/frida/releases/download/${FRIDA_VERSION}`;
export const FRIDA_PUSH_CHUNK_BYTES = 2 * 1024 * 1024;
const GOOGLE_ONE_CACHE_DIR = `/data/user/0/${PACKAGE_GOOGLE_ONE}/cache`;
const FRIDA_EVENT_LINE_PREFIX = '__G1EV__';

export type LogFunc = (level: 'info' | 'warn' | 'error', message: string) => void;
export type EmulatorNode = Record<string, unknown>;

export function emitLog(log: LogFunc | undefined, level: 'info' | 'warn' | 'error', message: string): void {
  const trimmed = String(message ?? '').trim();
  if (log && trimmed) {
    log(level, trimmed);
  }
}

export function shortRandHex(nBytes: number): string {
  return String(am.crypto.randomBytes({ size: nBytes, encoding: 'hex' }).data ?? '');
}

export function sleepMs(ms: number): void {
  if (ms > 0) {
    runtimeSleep(ms);
  }
}

const rootModeCache = new Map<string, boolean>();

function nodeIdOf(node: EmulatorNode): string {
  return String(node?.id ?? '').trim();
}

export function clearRootModeCache(nodeId: string): void {
  const key = String(nodeId ?? '').trim();
  if (key) rootModeCache.delete(key);
}

export function shellSingleQuote(s: string): string {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

export function ensureRoot(node: EmulatorNode): boolean {
  const out = emulatorShell(node, 'id');
  const nid = nodeIdOf(node);
  if (out.includes('uid=0')) {
    if (nid) rootModeCache.set(nid, true);
    return true;
  }
  const suOut = emulatorShell(node, 'su -c id');
  if (suOut.includes('uid=0')) {
    if (nid) rootModeCache.set(nid, false);
    return false;
  }
  throw new Error(
    `模拟器未开启 Root 权限（id=${JSON.stringify(out.trim())}, su=${JSON.stringify(suOut.trim())}）；请在 MuMu 设置开启 ROOT 权限`,
  );
}

export function shellRoot(node: EmulatorNode, command: string): string {
  const nid = nodeIdOf(node);
  let adbdRoot = nid ? rootModeCache.get(nid) : undefined;
  if (adbdRoot === undefined) {
    adbdRoot = ensureRoot(node);
  }
  if (adbdRoot) {
    return emulatorShell(node, command);
  }
  return emulatorShell(node, `su -c ${shellSingleQuote(command)}`);
}

export function mapABIToFridaArch(abi: string): string {
  const trimmed = String(abi ?? '').trim().toLowerCase();
  if (trimmed === '' || trimmed.includes('x86_64') || trimmed.includes('amd64')) {
    return 'x86_64';
  }
  if (trimmed.includes('arm64') || trimmed.includes('aarch64')) {
    return 'arm64';
  }
  if (trimmed.includes('armeabi')) {
    return 'arm';
  }
  if (trimmed === 'x86' || trimmed.includes('i686')) {
    return 'x86';
  }
  throw new Error(`不支持的 Android ABI: ${JSON.stringify(abi)}`);
}

export function verifyELFBytes(head: Uint8Array, arch: string): boolean {
  if (!head || head.length < 20) return false;
  if (head[0] !== 0x7f || head[1] !== 0x45 || head[2] !== 0x4c || head[3] !== 0x46) {
    return false;
  }
  const is64 = head[4] === 2;
  const machine = head[18] | (head[19] << 8);
  switch (arch) {
    case 'x86_64':
      return is64 && machine === 62;
    case 'arm64':
      return is64 && machine === 183;
    case 'arm':
      return !is64 && machine === 40;
    case 'x86':
      return !is64 && machine === 3;
    default:
      return false;
  }
}

export function deviceABI(node: EmulatorNode): { rawABI: string; arch: string } {
  const out = emulatorShell(node, 'getprop ro.product.cpu.abi');
  const raw = out.trim() || 'x86_64';
  const arch = mapABIToFridaArch(raw);
  return { rawABI: raw, arch };
}

export function ensureDeviceFridaInject(
  node: EmulatorNode,
  arch: string,
  log?: LogFunc,
): void {
  let verOut = '';
  try {
    verOut = shellRoot(
      node,
      `if [ -x ${FRIDA_INJECT_REMOTE} ]; then ${FRIDA_INJECT_REMOTE} --version 2>/dev/null; fi`,
    );
  } catch {
    verOut = '';
  }
  if (verOut.trim() === FRIDA_VERSION) {
    emitLog(log, 'info', `设备端 frida-inject ${FRIDA_VERSION} 已就位。`);
    return;
  }

  const targetArch = String(arch ?? '').trim() || 'x86_64';
  const filename = `frida-inject-${FRIDA_VERSION}-android-${targetArch}`;
  const downloadURL = `${FRIDA_DOWNLOAD_DEFAULT_BASE_URL}/${filename}.xz`;
  emitLog(log, 'info', `设备缺少 ${filename}，正在下载官方组件: ${downloadURL}`);

  let xzBlobId = '';
  let gzBlobId = '';
  try {
    const httpRes = am.http.request({
      method: 'GET',
      url: downloadURL,
      headers: { 'User-Agent': 'auto-manager-gemini' },
      timeoutMs: 600_000,
      responseMode: 'blob',
    });
    const status = httpRes.status ?? 0;
    if (status < 200 || status >= 300) {
      throw new Error(`下载 frida-inject 返回 HTTP ${status} (${downloadURL})`);
    }
    xzBlobId = String(httpRes.blobId ?? '').trim();
    if (!xzBlobId) {
      throw new Error(`下载 frida-inject 未返回有效 blobId (${downloadURL})`);
    }

    const headRes = am.compress.decompress({
      algorithm: 'xz',
      inputBlobId: xzBlobId,
      offset: 0,
      limit: 20,
    });
    const headBytes = base64ToBytes(String(headRes.dataBase64 ?? ''));
    const totalRawSize = Number(headRes.totalSize ?? headRes.rawSize ?? 0);
    if (totalRawSize < 1 << 20 || !verifyELFBytes(headBytes, targetArch)) {
      throw new Error(`解压后的 frida-inject 不是有效的 ${targetArch} ELF（${totalRawSize} bytes）`);
    }
    emitLog(log, 'info', `frida-inject 已下载并校验 ELF 头: ${filename}（${totalRawSize} bytes）`);

    let hasGzipOut = '';
    try {
      hasGzipOut = shellRoot(
        node,
        'if command -v gzip >/dev/null 2>&1 || toybox gzip --help >/dev/null 2>&1; then echo YES; fi',
      );
    } catch {
      hasGzipOut = '';
    }
    const useGzip = hasGzipOut.includes('YES');
    const remoteTmp = useGzip
      ? '/data/local/tmp/_g1_frida_inject.gz'
      : '/data/local/tmp/_g1_frida_inject.raw';

    try {
      if (useGzip) {
        const gzRes = am.compress.decompress({
          algorithm: 'xz',
          inputBlobId: xzBlobId,
          outputFormat: 'gzip',
          outputMode: 'blob',
        });
        gzBlobId = String(gzRes.blobId ?? '').trim();
        if (!gzBlobId) {
          throw new Error('xz->gzip 转码未返回有效 blobId');
        }
        const gzTotal = Number(gzRes.size ?? gzRes.totalSize ?? 0);
        emitLog(
          log,
          'info',
          `推送 frida-inject ${FRIDA_VERSION} 到设备（${Math.floor(gzTotal / 1024)} KB，压缩=true）…`,
        );
        pushBlobChunked(node, gzBlobId, gzTotal, remoteTmp);
      } else {
        emitLog(
          log,
          'info',
          `推送 frida-inject ${FRIDA_VERSION} 到设备（${Math.floor(totalRawSize / 1024)} KB，压缩=false）…`,
        );
        pushDecompressedXZChunked(node, xzBlobId, remoteTmp);
      }

      const installCmd = useGzip
        ? `(gzip -dc ${remoteTmp} > ${FRIDA_INJECT_REMOTE}.new 2>/dev/null || toybox gzip -dc ${remoteTmp} > ${FRIDA_INJECT_REMOTE}.new) && mv ${FRIDA_INJECT_REMOTE}.new ${FRIDA_INJECT_REMOTE} && chmod 755 ${FRIDA_INJECT_REMOTE}`
        : `mv ${remoteTmp} ${FRIDA_INJECT_REMOTE} && chmod 755 ${FRIDA_INJECT_REMOTE}`;
      shellRoot(node, installCmd);
    } finally {
      try {
        shellRoot(node, `rm -f ${remoteTmp} /data/local/tmp/_g1_chunk.bin`);
      } catch {
        // best effort cleanup
      }
    }

    const checkOut = shellRoot(node, `${FRIDA_INJECT_REMOTE} --version 2>&1`).trim();
    if (checkOut !== FRIDA_VERSION) {
      throw new Error(
        `设备端 frida-inject 版本校验失败: got=${JSON.stringify(checkOut)} want=${JSON.stringify(FRIDA_VERSION)}`,
      );
    }
    emitLog(log, 'info', `设备端 frida-inject ${FRIDA_VERSION} 推送并校验完成。`);
  } finally {
    if (gzBlobId) {
      try {
        am.blob.delete({ blobId: gzBlobId });
      } catch {
        // best effort
      }
    }
    if (xzBlobId) {
      try {
        am.blob.delete({ blobId: xzBlobId });
      } catch {
        // best effort
      }
    }
  }
}

function pushBlobChunked(
  node: EmulatorNode,
  blobId: string,
  totalSize: number,
  remotePath: string,
): void {
  if (totalSize > 0 && totalSize <= FRIDA_PUSH_CHUNK_BYTES) {
    const chunk = am.blob.read({
      blobId,
      offset: 0,
      limit: FRIDA_PUSH_CHUNK_BYTES,
      encoding: 'base64',
    });
    emulatorPushFile(node, remotePath, String(chunk.data ?? ''));
    return;
  }
  const chunkPath = '/data/local/tmp/_g1_chunk.bin';
  shellRoot(node, `rm -f ${remotePath} ${chunkPath} && : > ${remotePath}`);
  let offset = 0;
  while (true) {
    const chunk = am.blob.read({
      blobId,
      offset,
      limit: FRIDA_PUSH_CHUNK_BYTES,
      encoding: 'base64',
    });
    const len = Number(chunk.length ?? 0);
    if (len > 0 && chunk.data) {
      emulatorPushFile(node, chunkPath, String(chunk.data));
      shellRoot(node, `cat ${chunkPath} >> ${remotePath}`);
      offset += len;
    }
    if (chunk.eof || len <= 0) {
      break;
    }
  }
  try {
    shellRoot(node, `rm -f ${chunkPath}`);
  } catch {
    // ignore
  }
}

function pushDecompressedXZChunked(
  node: EmulatorNode,
  xzBlobId: string,
  remotePath: string,
): void {
  let rawBlobId = '';
  try {
    const rawRes = am.compress.decompress({
      algorithm: 'xz',
      inputBlobId: xzBlobId,
      outputFormat: 'raw',
      outputMode: 'blob',
    });
    rawBlobId = String(rawRes.blobId ?? '').trim();
    if (!rawBlobId) {
      throw new Error('xz->raw 解压未返回有效 blobId');
    }
    const rawTotal = Number(rawRes.size ?? rawRes.totalSize ?? rawRes.rawSize ?? 0);
    pushBlobChunked(node, rawBlobId, rawTotal, remotePath);
  } finally {
    if (rawBlobId) {
      try {
        am.blob.delete({ blobId: rawBlobId });
      } catch {
        // best effort
      }
    }
  }
}

export function ensureDeviceBillingModule(node: EmulatorNode, log?: LogFunc): void {
  const expectedSize = readBillingModuleSize();
  let sizeOut = '';
  try {
    sizeOut = shellRoot(node, `stat -c %s ${BILLING_MODULE_REMOTE} 2>/dev/null || echo 0`);
  } catch {
    sizeOut = '0';
  }
  const gotSize = Number.parseInt(sizeOut.trim(), 10);
  if (Number.isFinite(gotSize) && gotSize === expectedSize && expectedSize > 0) {
    emitLog(log, 'info', `计费模块 module_billing910.apk 已就位（${gotSize} bytes）。`);
    return;
  }
  const apkBase64 = readBillingModuleAPKBase64();
  emulatorPushFile(node, BILLING_MODULE_REMOTE, apkBase64);
  shellRoot(node, `chmod 644 ${BILLING_MODULE_REMOTE}`);
  emitLog(log, 'info', `计费模块 module_billing910.apk 已推送（${expectedSize} bytes）。`);
}

export function ensureBaseEnv(node: EmulatorNode, log?: LogFunc): void {
  ensureRoot(node);
  const { rawABI, arch } = deviceABI(node);
  emitLog(log, 'info', `设备环境检查：root 就绪，ABI=${rawABI}（${arch}）。`);
  ensureDeviceFridaInject(node, arch, log);
  ensureDeviceBillingModule(node, log);
}

export function cleanupNodeFrida(node: EmulatorNode): void {
  const nid = nodeIdOf(node);
  if (!nid) return;
  try {
    shellRoot(
      node,
      "pkill -f '/data/local/tmp/frida-inject' 2>/dev/null || true; rm -f /data/local/tmp/g1_script_*.js /data/local/tmp/g1_frida_*.pid /data/local/tmp/g1_frida_*.log",
    );
  } catch {
    // best effort
  }
  clearRootModeCache(nid);
}

export interface BillingReplaceParams {
  oldProductId: string;
  mode: number;
}

export interface BillingFlowItem {
  product: string;
  offerId?: string;
  basePlanId?: string;
  offerToken?: string;
  micros?: string;
  noToken?: boolean;
  replace?: BillingReplaceParams;
}

export interface BillingFollowup {
  product: string;
  basePlanId?: string;
  offerId?: string;
  micros?: string;
  noToken?: boolean;
  mode: number;
}

export interface BillingCFG {
  products: string[];
  flow: BillingFlowItem[];
  oldPurchaseToken?: string;
  globalUpdateMode: number;
  module?: string;
  queryOnly?: boolean;
  impl?: string;
  followup?: BillingFollowup | null;
  eventFile?: string;
}

export interface BillingPricingPhase {
  micros: string;
  price: string;
  currency: string;
  period: string;
  count: number;
  mode: number;
}

export interface BillingOffer {
  productId: string;
  offerId: string;
  basePlanId: string;
  token: string;
  phases: BillingPricingPhase[];
  free: boolean;
}

export interface BillingEvent {
  _seq?: number;
  ev: string;
  code?: number;
  msg?: string;
  m?: string;
  why?: string;
  src?: string;
  n?: number;
  ms?: number;
  use?: string;
  what?: string;
  missing?: string[];
  pid?: string;
  title?: string;
  name?: string;
  offerId?: string;
  basePlanId?: string;
  token?: string;
  phases?: BillingPricingPhase[];
  free?: boolean;
  state?: number;
  len?: number;
  head?: string;
  products?: string;
  raw?: Record<string, unknown>;
}

export function billingEventDetail(e: BillingEvent): string {
  const m = String(e.m ?? '').trim();
  if (m) return m;
  const why = String(e.why ?? '').trim();
  if (why) return why;
  const msg = String(e.msg ?? '').trim();
  if (msg) return msg;
  if (Array.isArray(e.missing) && e.missing.length > 0) {
    return e.missing.join(',');
  }
  return '';
}

export interface BillingRunOptions {
  waitMs?: number;
  chained?: boolean;
  waitCB?: boolean;
  waitChainCB?: boolean;
  onEvent?: (ev: BillingEvent) => void;
  log?: LogFunc;
}

export interface BillingRunResult {
  events: BillingEvent[];
  offers: BillingOffer[];
  products: Record<string, BillingEvent>;
  launched?: BillingEvent;
  purchaseCB?: BillingEvent;
  tokenMeta?: BillingEvent;
  followupQuery?: BillingEvent;
  followup?: BillingEvent;
  followupLaunched?: BillingEvent;
  followupPurchaseCB?: BillingEvent;
  errors: BillingEvent[];
  impl: string;
  done: boolean;
  aborted: boolean;
}

export const BILLING_ERROR_TERMINAL = new Set([
  'no_activity',
  'no_offer',
  'query_err',
  'launch_err',
  'launch_outer_err',
  'boot_err',
  'api_missing',
  'no_flow_params',
  'js_error',
  'session_detached',
]);

export const BILLING_CHAIN_ERROR_TERMINAL = new Set([
  'chain_no_activity',
  'chain_launch_err',
  'chain_launch_outer_err',
  'chain_no_flow_params',
  'chain_err',
  'chain_skip',
]);

export function renderBillingJSSource(src: string, cfg: BillingCFG): string {
  const normalized: Record<string, unknown> = {
    products: cfg.products ?? [],
    flow: cfg.flow ?? [],
    oldPurchaseToken: cfg.oldPurchaseToken ?? '',
    globalUpdateMode: cfg.globalUpdateMode,
    module: cfg.module || BILLING_MODULE_REMOTE,
    queryOnly: Boolean(cfg.queryOnly),
    impl: cfg.impl || 'auto',
    followup: cfg.followup ?? null,
    eventFile: cfg.eventFile ?? '',
  };
  const payload = JSON.stringify(normalized);
  const marker = 'var CFG = {';
  const start = src.indexOf(marker);
  if (start < 0) {
    throw new Error('billing.js 缺少 CFG 声明');
  }
  let depth = 0;
  let j = start + marker.length - 1;
  let inString: string | null = null;
  let escaped = false;
  let foundBrace = false;
  while (j < src.length) {
    const ch = src[j];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inString) {
        inString = null;
      }
    } else if (ch === '"' || ch === "'") {
      inString = ch;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        foundBrace = true;
        break;
      }
    }
    j++;
  }
  if (!foundBrace) {
    throw new Error('billing.js CFG 括号不匹配');
  }
  const semiRel = src.indexOf(';', j);
  if (semiRel < 0) {
    throw new Error('billing.js CFG 缺少分号结尾');
  }
  const end = j + semiRel + 1;
  return `${src.slice(0, start)}var CFG = ${payload};${src.slice(end)}`;
}

export function renderBillingJS(cfg: BillingCFG): string {
  const src = readBillingJSAsset();
  return renderBillingJSSource(src, cfg);
}

const BILLING_POLL_MARK_EV = '<<<G1_EV_BEGIN>>>';
const BILLING_POLL_MARK_LOG = '<<<G1_LOG_BEGIN>>>';
const BILLING_POLL_MARK_ALIVE = '<<<G1_ALIVE_BEGIN>>>';
const BILLING_POLL_INTERVAL_MS = 200;

export class BillingSession {
  private readonly node: EmulatorNode;
  private readonly opts: BillingRunOptions;
  private readonly scriptPath: string;
  private readonly pidPath: string;
  private readonly logPath: string;
  private readonly eventPath: string;
  private readonly fridaPID: number;
  private readonly deadlineMs: number;

  private readonly seenSeqs = new Set<number>();
  private readonly seenNoSeq = new Set<string>();
  private stopped = false;
  private finishedFlag = false;
  private evLine = 1;
  private logLine = 1;
  private evRem = '';
  private logRem = '';
  private nonEventLogLines: string[] = [];
  private deadPolls = 0;
  private lastPollMs = 0;

  private readonly _result: BillingRunResult = {
    events: [],
    offers: [],
    products: {},
    errors: [],
    impl: '',
    done: false,
    aborted: false,
  };

  private constructor(
    node: EmulatorNode,
    opts: BillingRunOptions,
    paths: { scriptPath: string; pidPath: string; logPath: string; eventPath: string },
    fridaPID: number,
    deadlineMs: number,
  ) {
    this.node = node;
    this.opts = opts;
    this.scriptPath = paths.scriptPath;
    this.pidPath = paths.pidPath;
    this.logPath = paths.logPath;
    this.eventPath = paths.eventPath;
    this.fridaPID = fridaPID;
    this.deadlineMs = deadlineMs;
  }

  static start(
    node: EmulatorNode,
    googleOnePID: number,
    cfg: BillingCFG,
    opts: BillingRunOptions,
  ): BillingSession {
    if (googleOnePID <= 0) {
      throw new Error(`Google One PID 无效: ${googleOnePID}`);
    }
    const waitMs = opts.waitMs && opts.waitMs > 0 ? opts.waitMs : 45_000;
    const sid = shortRandHex(4);
    const eventFileName = `g1_ev_${sid}.jsonl`;
    const nextCfg: BillingCFG = {
      ...cfg,
      eventFile: eventFileName,
      module: cfg.module || BILLING_MODULE_REMOTE,
      impl: cfg.impl || 'auto',
    };
    const js = renderBillingJS(nextCfg);
    const scriptPath = `/data/local/tmp/g1_script_${sid}.js`;
    const pidPath = `/data/local/tmp/g1_frida_${sid}.pid`;
    const logPath = `/data/local/tmp/g1_frida_${sid}.log`;
    const eventPath = `${GOOGLE_ONE_CACHE_DIR}/${eventFileName}`;

    emulatorPushFile(node, scriptPath, bytesToBase64(new TextEncoder().encode(js)));
    shellRoot(node, `chmod 644 ${scriptPath} && rm -f ${pidPath} ${logPath} ${eventPath}`);
    const pidOut = shellRoot(
      node,
      `nohup ${FRIDA_INJECT_REMOTE} -p ${googleOnePID} -s ${scriptPath} >${logPath} 2>&1 </dev/null & echo $! > ${pidPath}; cat ${pidPath}`,
    );
    const fridaPID = parseFirstPositiveInt(pidOut);
    return new BillingSession(
      node,
      opts,
      { scriptPath, pidPath, logPath, eventPath },
      fridaPID,
      runtimeNow().unixMs + waitMs,
    );
  }

  finished(): boolean {
    return this.finishedFlag || this.stopped;
  }

  result(): BillingRunResult {
    return {
      ...this._result,
      events: [...this._result.events],
      offers: [...this._result.offers],
      errors: [...this._result.errors],
      products: { ...this._result.products },
    };
  }

  wait(): BillingRunResult {
    while (!this.pollOnce()) {
      sleepMs(BILLING_POLL_INTERVAL_MS);
    }
    return this.result();
  }

  stop(): void {
    this.stopped = true;
    if (!this._result.done) {
      this._result.aborted = true;
    }
    this.finish();
  }

  private finish(): void {
    if (this.finishedFlag) return;
    this.finishedFlag = true;
    this.cleanupRemote();
  }

  private cleanupRemote(): void {
    const killPart =
      this.fridaPID > 0
        ? `kill -INT ${this.fridaPID} 2>/dev/null; sleep 0.1; kill -9 ${this.fridaPID} 2>/dev/null || true; `
        : '';
    try {
      shellRoot(
        this.node,
        `${killPart}rm -f ${this.scriptPath} ${this.pidPath} ${this.logPath} ${this.eventPath}`,
      );
    } catch {
      // best effort
    }
  }

  pollOnce(): boolean {
    if (this.finished()) return true;
    const nowMs = runtimeNow().unixMs;
    if (nowMs > this.deadlineMs) {
      this.finish();
      return true;
    }
    if (this.lastPollMs > 0 && nowMs - this.lastPollMs < BILLING_POLL_INTERVAL_MS) {
      return false;
    }
    this.lastPollMs = nowMs;

    const aliveCmd =
      this.fridaPID > 0
        ? `if kill -0 ${this.fridaPID} 2>/dev/null; then echo ALIVE; else echo DEAD; fi`
        : 'echo DEAD';
    const cmd =
      `printf '${BILLING_POLL_MARK_EV}\\n'; if [ -f ${this.eventPath} ]; then tail -n +${this.evLine} ${this.eventPath} 2>/dev/null; fi; ` +
      `printf '${BILLING_POLL_MARK_LOG}\\n'; if [ -f ${this.logPath} ]; then tail -n +${this.logLine} ${this.logPath} 2>/dev/null; fi; ` +
      `printf '${BILLING_POLL_MARK_ALIVE}\\n'; ${aliveCmd}`;

    let out = '';
    try {
      out = shellRoot(this.node, cmd);
    } catch {
      return false;
    }

    const { evBody, logBody, alive } = splitFridaPollOutput(
      out,
      BILLING_POLL_MARK_EV,
      BILLING_POLL_MARK_LOG,
      BILLING_POLL_MARK_ALIVE,
    );

    if (evBody.length > 0) {
      const { lines, remainder } = splitCompleteLines(evBody);
      this.evLine += lines.length;
      this.evRem = remainder;
      for (const line of lines) {
        if (this.ingestEventLine(line)) {
          this.finish();
          return true;
        }
      }
    } else {
      this.evRem = '';
    }

    if (logBody.length > 0) {
      const { lines, remainder } = splitCompleteLines(logBody);
      this.logLine += lines.length;
      this.logRem = remainder;
      for (const line of lines) {
        const idx = line.indexOf(FRIDA_EVENT_LINE_PREFIX);
        if (idx >= 0) {
          const jsonPart = line.slice(idx + FRIDA_EVENT_LINE_PREFIX.length).trim();
          if (this.ingestEventLine(jsonPart)) {
            this.finish();
            return true;
          }
          continue;
        }
        const trimmed = line.trim();
        if (trimmed) {
          this.nonEventLogLines.push(trimmed);
          if (isFridaFatalLogLine(trimmed)) {
            this.recordTerminalEvent({
              ev: 'js_error',
              m: truncateText(trimmed, 300),
            });
            this.finish();
            return true;
          }
        }
      }
    } else {
      this.logRem = '';
    }

    if (!alive) {
      this.deadPolls++;
      if (this.deadPolls >= 2) {
        if (this.evRem.trim()) {
          if (this.ingestEventLine(this.evRem.trim())) {
            this.finish();
            return true;
          }
        }
        const logRemTrim = this.logRem.trim();
        if (logRemTrim) {
          const idx = logRemTrim.indexOf(FRIDA_EVENT_LINE_PREFIX);
          if (idx >= 0) {
            if (
              this.ingestEventLine(logRemTrim.slice(idx + FRIDA_EVENT_LINE_PREFIX.length).trim())
            ) {
              this.finish();
              return true;
            }
          } else {
            this.nonEventLogLines.push(logRemTrim);
          }
        }
        let reason = 'frida-inject exited';
        if (this.nonEventLogLines.length > 0) {
          reason = truncateText(this.nonEventLogLines.slice(-4).join(' | '), 300);
        }
        this.recordTerminalEvent({
          ev: 'session_detached',
          m: reason,
        });
        this.finish();
        return true;
      }
    }
    return false;
  }

  private ingestEventLine(line: string): boolean {
    const trimmed = line.trim();
    if (!trimmed || trimmed[0] !== '{') return false;
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return false;
    }
    const evName = String(raw.ev ?? '');
    if (!evName) return false;
    const ev: BillingEvent = { ...(raw as unknown as BillingEvent), ev: evName, raw };

    const seq = typeof ev._seq === 'number' ? ev._seq : 0;
    if (seq > 0) {
      if (this.seenSeqs.has(seq)) return false;
      this.seenSeqs.add(seq);
    } else {
      if (this.seenNoSeq.has(trimmed)) return false;
      this.seenNoSeq.add(trimmed);
    }

    this._result.events.push(ev);
    switch (ev.ev) {
      case 'impl':
        this._result.impl = String(ev.use ?? '');
        break;
      case 'offer':
        this._result.offers.push({
          productId: String(ev.pid ?? ''),
          offerId: String(ev.offerId ?? ''),
          basePlanId: String(ev.basePlanId ?? ''),
          token: String(ev.token ?? ''),
          phases: Array.isArray(ev.phases) ? ev.phases : [],
          free: Boolean(ev.free),
        });
        break;
      case 'product':
        if (ev.pid) this._result.products[ev.pid] = ev;
        break;
      case 'launched':
        this._result.launched = ev;
        break;
      case 'purchase_cb':
        this._result.purchaseCB = ev;
        break;
      case 'chain_token':
        this._result.tokenMeta = ev;
        break;
      case 'chain_query_sent':
      case 'chain_query_done':
        this._result.followupQuery = ev;
        break;
      case 'chain_begin':
        this._result.followup = ev;
        break;
      case 'chain_launched':
        this._result.followupLaunched = ev;
        break;
      case 'chain_purchase_cb':
        this._result.followupPurchaseCB = ev;
        break;
      default:
        if (BILLING_ERROR_TERMINAL.has(ev.ev) || BILLING_CHAIN_ERROR_TERMINAL.has(ev.ev)) {
          this._result.errors.push(ev);
        }
        break;
    }

    const terminal = this.isTerminalEvent(ev);
    if (terminal) {
      this._result.done = true;
    }
    this.opts.onEvent?.(ev);
    return terminal;
  }

  private isTerminalEvent(ev: BillingEvent): boolean {
    if (this.opts.chained) {
      if (BILLING_ERROR_TERMINAL.has(ev.ev) || BILLING_CHAIN_ERROR_TERMINAL.has(ev.ev)) {
        return true;
      }
      if (ev.ev === 'launched' && (ev.code ?? 0) !== 0) return true;
      if (ev.ev === 'chain_launched') return (ev.code ?? 0) !== 0 || !this.opts.waitChainCB;
      if (ev.ev === 'chain_purchase_cb') return true;
      return false;
    }
    if (this.opts.waitCB) {
      if (BILLING_ERROR_TERMINAL.has(ev.ev)) return true;
      if (ev.ev === 'launched' && (ev.code ?? 0) !== 0) return true;
      return ev.ev === 'purchase_cb';
    }
    if (BILLING_ERROR_TERMINAL.has(ev.ev)) return true;
    return ev.ev === 'launched' || ev.ev === 'query_only_done' || ev.ev === 'purchase_cb';
  }

  private recordTerminalEvent(ev: BillingEvent): void {
    if (this._result.done || this.stopped) return;
    this._result.events.push(ev);
    this._result.errors.push(ev);
    this._result.done = true;
    this.opts.onEvent?.(ev);
  }
}

export function runBilling(
  node: EmulatorNode,
  pid: number,
  cfg: BillingCFG,
  opts: BillingRunOptions,
  ensureGoogleOneForegroundFn: (node: EmulatorNode, restart: boolean, log?: LogFunc) => number,
): { result: BillingRunResult; pid: number } {
  let lastRes: BillingRunResult = {
    events: [],
    offers: [],
    products: {},
    errors: [],
    impl: '',
    done: false,
    aborted: false,
  };
  let lastErr: Error | null = null;
  let curPID = pid;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const sess = BillingSession.start(node, curPID, cfg, opts);
      const res = sess.wait();
      lastRes = res;
      if (!isRetryableAttachFailure(res)) {
        return { result: res, pid: curPID };
      }
      lastErr = new Error(`frida attach 失败: ${firstBillingError(res)}`);
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
    emitLog(opts.log, 'warn', `frida-inject 第 ${attempt}/3 次 attach 失败: ${lastErr.message}`);
    if (attempt === 2) {
      emitLog(opts.log, 'info', '重启 Google One 后重试 attach…');
      try {
        const nextPID = ensureGoogleOneForegroundFn(node, true, opts.log);
        if (nextPID > 0) curPID = nextPID;
      } catch {
        // ignore restart error and continue final attempt
      }
    } else if (attempt < 3) {
      sleepMs(400);
    }
  }
  throw lastErr ?? new Error('frida-inject attach 重试 3 次均失败');
}

export function isRetryableAttachFailure(res: BillingRunResult): boolean {
  if (res.offers.length > 0 || res.launched || res.purchaseCB) return false;
  for (const e of res.errors) {
    if (e.ev !== 'session_detached') continue;
    const low = billingEventDetail(e).toLowerCase();
    if (
      low.includes('timed out') ||
      low.includes('unable to find process') ||
      low.includes('failed to attach') ||
      low.includes('process not found')
    ) {
      return true;
    }
  }
  return false;
}

export function firstBillingError(res: BillingRunResult): string {
  for (const e of res.errors) {
    const d = billingEventDetail(e);
    if (d) return `${e.ev}: ${d}`;
    return e.ev;
  }
  return '';
}

export function splitFridaPollOutput(
  out: string,
  markEv: string,
  markLog: string,
  markAlive: string,
): { evBody: string; logBody: string; alive: boolean } {
  const normalized = out.replace(/\r\n/g, '\n');
  const evIdx = normalized.indexOf(markEv);
  const logIdx = normalized.indexOf(markLog);
  const aliveIdx = normalized.indexOf(markAlive);
  if (evIdx < 0 || logIdx < 0 || aliveIdx < 0 || !(evIdx < logIdx && logIdx < aliveIdx)) {
    return { evBody: '', logBody: '', alive: true };
  }
  const evBody = trimLeadingNewline(normalized.slice(evIdx + markEv.length, logIdx));
  const logBody = trimLeadingNewline(normalized.slice(logIdx + markLog.length, aliveIdx));
  const aliveBody = normalized.slice(aliveIdx + markAlive.length).trim();
  return { evBody, logBody, alive: aliveBody.includes('ALIVE') };
}

function trimLeadingNewline(s: string): string {
  if (s.startsWith('\r\n')) return s.slice(2);
  if (s.startsWith('\n')) return s.slice(1);
  return s;
}

export function splitCompleteLines(buf: string): { lines: string[]; remainder: string } {
  if (!buf) return { lines: [], remainder: '' };
  const parts = buf.split('\n');
  if (parts.length === 1) return { lines: [], remainder: buf };
  const lines = parts.slice(0, -1).map((p) => p.replace(/\r+$/, ''));
  return { lines, remainder: parts[parts.length - 1] ?? '' };
}

export function isFridaFatalLogLine(line: string): boolean {
  const low = line.toLowerCase();
  return (
    low.includes('referenceerror:') ||
    low.includes('syntaxerror:') ||
    low.includes('failed to load script:') ||
    low.includes('unable to load script:')
  );
}

export function parseFirstPositiveInt(s: string): number {
  for (const tok of String(s ?? '').trim().split(/\s+/)) {
    if (!tok) continue;
    if (/^\d+$/.test(tok)) {
      const n = Number.parseInt(tok, 10);
      if (n > 0) return n;
    }
  }
  return 0;
}

function truncateText(s: string, maxLen: number): string {
  const trimmed = s.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen)}...`;
}
