/// <reference path="../amplugin.d.ts" />

import { AsyncLocalStorage } from 'node:async_hooks';
import type { AMCapabilities, PluginDefinition } from '../amplugin.d.ts';

export type MockHandler = (params: unknown, cap: string) => unknown;
export type MockHandlers = Record<string, MockHandler>;

export interface MockLogEntry {
  level: 'info' | 'warn' | 'error';
  message: string;
  fields?: unknown;
}

export interface MockCallEntry {
  cap: string;
  params: unknown;
}

export interface MockAmOptions {
  /** Optional fallback invoked when no explicit handler matches `cap`. */
  fallback?: MockHandler;
  /** Maximum host calls allowed before throwing HOST_CALL_LIMIT (default: 10000). */
  maxHostCalls?: number;
}

export interface MockAmController {
  readonly am: Readonly<AMCapabilities> & { register(def: PluginDefinition): void };
  readonly calls: MockCallEntry[];
  readonly logs: MockLogEntry[];
  getPlugin(): PluginDefinition | undefined;
  install(): () => void;
}

// Canonical host capability namespaces and method names.
const NAMESPACE_METHODS: Record<string, string[]> = {
  http: ['request'],
  protocol: ['open', 'request', 'snapshot', 'replaceWebSession', 'close'],
  proxy: [
    'resolveBrowser',
    'releaseTask',
    'releaseLease',
    'reportResult',
    'cooldownExit',
    'listCandidates',
    'switchWorker',
    'resolveEphemeralResin',
    'listResinCountries',
    'listResinSubscriptions',
    'probe',
    'failover',
    'runtimeState',
  ],
  browser: [
    'openURL',
    'openURLNoWait',
    'goBack',
    'click',
    'clickAndFollow',
    'captureFollowContext',
    'restoreFollowContext',
    'fill',
    'append',
    'fillFirst',
    'getElement',
    'queryElements',
    'fillCode',
    'selectOption',
    'submitForm',
    'getState',
    'getNetworkState',
    'getNetworkRequests',
    'getEnvironmentDiagnostics',
    'getHTML',
    'screenshot',
    'pageFetch',
    'fetchJSON',
    'setCookie',
    'clearCookies',
    'removeLocalStorage',
    'exportWebSession',
    'importWebSession',
    'exportBrowserPlaces',
    'waitControlNodeReady',
    'ensureLoopbackPage',
    'prepareChallengePageContext',
    'setProxy',
    'clearProxy',
    'executeAction',
    'clickPoint',
    'hoverPoint',
    'wheel',
    'locateElement',
    'prepareTurnstile',
    'solveTurnstile',
    'prepareRecaptchaV2',
    'getRecaptchaToken',
    'clickRecaptchaCheckbox',
    'captureRecaptchaGrid',
    'clickRecaptchaGridCells',
    'reloadRecaptchaGrid',
    'solveRecaptchaV2',
    'getHcaptchaToken',
    'hcaptchaStatus',
    'captureHcaptchaChallenge',
    'refreshHcaptchaChallenge',
    'solveHcaptcha',
    'inspectHcaptcha',
    'frames.inspect',
    'frames.click',
    'frames.query',
    'frames.screenshot',
    'frames.fetch',
    'networkCapture.start',
    'networkCapture.list',
    'networkCapture.readChunk',
    'networkCapture.release',
    'evalMainWorld',
    'addons.call',
  ],
  controlNodes: [
    'acquire',
    'release',
    'releaseScope',
    'initBrowser',
    'initBrowserProtocol',
    'initProtocol',
    'borrowBrowserForProtocol',
    'finalizeProtocol',
    'releaseBrowser',
    'recaptchaReady',
    'recognizeRecaptchaGrid',
    'recognizeRecaptchaGridBatch',
  ],
  accountPool: [
    'listCloudflareDomains',
    'deleteOutlookWithAliases',
    'resolvePool',
    'listAccounts',
    'listOutlookAccounts',
    'listGroups',
    'claimAccount',
    'releaseTaskAccounts',
    'setStatus',
    'setPluginData',
    'touchAccount',
    'findGoogleByEmail',
    'upsertGoogle',
    'saveUMGC',
    'findUMGC',
    'listOAuthClients',
    'findOAuthClient',
    'incrementOAuthClientAuthorizedCount',
    'listICloudReceivers',
    'createOutlookAlias',
    'outlookAliasParentCandidates',
    'outlookAliasCount',
    'markOutlookAliasRoundCompleted',
    'outlookRecoveryEmail',
    'updateOutlookRecovery',
    'updateOutlookToken',
    'recordProfileLaunch',
  ],
  mail: ['listMessages', 'getMessage'],
  sms: ['enabled', 'acquirePhone', 'waitCode', 'prepareAdditionalCode', 'reportUsage'],
  totp: ['generate'],
  captchaVlm: ['availableFor', 'configurationError', 'recognizeHcaptcha', 'recognizeRecaptchaGrid'],
  webSession: [
    'acquire',
    'tryAcquire',
    'prepare',
    'load',
    'save',
    'saveWithRemovedSites',
    'create',
    'exists',
    'syncIdentity',
    'delete',
  ],
  documents: ['get', 'list', 'put', 'delete', 'deleteWithTask', 'replaceAndClearTaskProfile'],
  persistentData: ['get', 'update'],
  runtime: [
    'log',
    'logEvent',
    'exportLine',
    'reportIssue',
    'setRunAccount',
    'setRunProxy',
    'setLastProxy',
    'setPhoneVerification',
    'addSummaryCounter',
    'saveDebugArtifact',
    'patchModuleSettings',
    'waitSignal',
    'stateGet',
    'stateSet',
    'stepOutputGet',
    'claimRunIndex',
    'now',
    'sleep',
    'readAsset',
  ],
  tasks: [
    'listGroups',
    'createGroup',
    'createTask',
    'getTask',
    'updateTask',
    'deleteTask',
    'startTask',
    'stopTask',
    'forceStopTask',
    'snapshot',
    'runtimeLogs',
  ],
  state: ['get', 'set', 'delete', 'cas', 'lock', 'unlock'],
  emulator: [
    'listAgents',
    'listReadyAgents',
    'listInstances',
    'manageInstance',
    'acquire',
    'release',
    'releaseScope',
    'executeAction',
    'dumpUI',
    'queryNodes',
    'waitNode',
    'waitAny',
    'clickNode',
    'fillNode',
    'scrollToNode',
    'screenshot',
    'tap',
    'swipe',
    'keyEvent',
    'inputText',
    'launchApp',
    'stopApp',
    'installAPK',
    'hasPackage',
    'currentForeground',
    'pushFile',
    'pullFile',
    'shell',
    'setProxy',
    'clearProxy',
    'probeNetwork',
  ],
  nexbrowser: ['ensureIdentity', 'prepareAccount', 'syncEntitlement', 'extract'],
  whatsapp: ['health', 'probePhoneSMS', 'startRegistration', 'submitRegistrationOTP', 'checkLoginState'],
  fs: ['mkdir', 'writeFile', 'appendFile', 'stat'],
  crypto: ['randomBytes', 'hash', 'hmac', 'generateKeyPair', 'rsaEncrypt', 'sign', 'verify', 'aesGcm'],
  compress: ['compress', 'decompress'],
  blob: ['read', 'info', 'delete'],
  html: ['parse', 'query', 'extractForms'],
  domain: ['publicSuffix', 'effectiveTLDPlusOne'],
  sandbox: ['eval'],
};

const ALL_CAPABILITY_NAMES = new Set<string>();
for (const [ns, methods] of Object.entries(NAMESPACE_METHODS)) {
  for (const method of methods) {
    ALL_CAPABILITY_NAMES.add(`${ns}.${method}`);
  }
}

function makeCodedError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

function deepFreeze<T>(value: T): T {
  if (value && (typeof value === 'object' || typeof value === 'function')) {
    for (const name of Object.getOwnPropertyNames(value)) {
      const child = (value as Record<string, unknown>)[name];
      if (child && (typeof child === 'object' || typeof child === 'function')) {
        deepFreeze(child);
      }
    }
    Object.freeze(value);
  }
  return value;
}

function roundTripJson(value: unknown): unknown {
  if (value === undefined) {
    return null;
  }
  return JSON.parse(JSON.stringify(value));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

function swallowThenableRejection(value: PromiseLike<unknown>): void {
  try {
    value.then(undefined, () => {});
  } catch {
    // Ignore synchronous throws from hostile thenables.
  }
}

function assertSyncReturn(value: unknown, label: string): unknown {
  if (isThenable(value)) {
    swallowThenableRejection(value);
    throw makeCodedError(
      'ASYNC_MOCK_UNSUPPORTED',
      `${label} returned a Promise/thenable; mock host handlers must be synchronous`,
    );
  }
  return value;
}

interface MockInstallFrame {
  am: Readonly<AMCapabilities> & { register(def: PluginDefinition): void };
  getPlugin: () => PluginDefinition | undefined;
  setPlugin: (def: PluginDefinition | undefined) => void;
  active: boolean;
  parentAsyncFrame?: MockInstallFrame;
}

const asyncScopeStorage = new AsyncLocalStorage<MockInstallFrame>();
const syncInstallStack: MockInstallFrame[] = [];
const controllerFrameFactories = new WeakMap<MockAmController, () => MockInstallFrame>();
let activeRefCount = 0;
let originalAmDesc: PropertyDescriptor | undefined;
let originalPluginDesc: PropertyDescriptor | undefined;
let fallbackPluginValue: PluginDefinition | undefined;
let accessorsInstalled = false;

function readOriginalProperty(desc: PropertyDescriptor | undefined): unknown {
  if (!desc) {
    return undefined;
  }
  if ('get' in desc && typeof desc.get === 'function') {
    return desc.get.call(globalThis);
  }
  return desc.value;
}

function getActiveFrame(): MockInstallFrame | undefined {
  const asyncFrame = asyncScopeStorage.getStore();
  for (let i = syncInstallStack.length - 1; i >= 0; i--) {
    const syncFrame = syncInstallStack[i];
    if (!syncFrame.active) {
      continue;
    }
    if (asyncFrame && syncFrame.parentAsyncFrame === asyncFrame) {
      return syncFrame;
    }
    if (!asyncFrame && !syncFrame.parentAsyncFrame) {
      return syncFrame;
    }
  }
  return asyncFrame && asyncFrame.active ? asyncFrame : undefined;
}

function acquireGlobalAccessors(): void {
  if (activeRefCount === 0 && !accessorsInstalled) {
    originalAmDesc = Object.getOwnPropertyDescriptor(globalThis, 'am');
    originalPluginDesc = Object.getOwnPropertyDescriptor(globalThis, 'plugin');
    fallbackPluginValue = readOriginalProperty(originalPluginDesc) as PluginDefinition | undefined;

    Object.defineProperty(globalThis, 'am', {
      configurable: true,
      enumerable: true,
      get() {
        const active = getActiveFrame();
        if (active) {
          return active.am;
        }
        return readOriginalProperty(originalAmDesc);
      },
    });

    Object.defineProperty(globalThis, 'plugin', {
      configurable: true,
      enumerable: true,
      get() {
        const active = getActiveFrame();
        if (active) {
          return active.getPlugin();
        }
        return fallbackPluginValue;
      },
      set(val: PluginDefinition | undefined) {
        const active = getActiveFrame();
        if (active) {
          active.setPlugin(val);
        } else {
          fallbackPluginValue = val;
        }
      },
    });

    accessorsInstalled = true;
  }
  activeRefCount += 1;
}

function releaseGlobalAccessors(): void {
  if (activeRefCount <= 0) {
    return;
  }
  activeRefCount -= 1;
  if (activeRefCount === 0 && accessorsInstalled) {
    const amDesc = originalAmDesc;
    const pluginDesc = originalPluginDesc;
    originalAmDesc = undefined;
    originalPluginDesc = undefined;
    fallbackPluginValue = undefined;
    accessorsInstalled = false;

    if (amDesc) {
      Object.defineProperty(globalThis, 'am', amDesc);
    } else {
      delete (globalThis as { am?: unknown }).am;
    }
    if (pluginDesc) {
      Object.defineProperty(globalThis, 'plugin', pluginDesc);
    } else {
      delete (globalThis as { plugin?: unknown }).plugin;
    }
  }
}

/**
 * Create a frozen mock `am` runtime matching host capability semantics for Node unit tests.
 */
export function createMockAm(handlers: MockHandlers = {}, options: MockAmOptions = {}): MockAmController {
  const calls: MockCallEntry[] = [];
  const logs: MockLogEntry[] = [];
  const maxHostCalls = options.maxHostCalls ?? 10_000;
  let callCount = 0;
  let registeredPlugin: PluginDefinition | undefined;

  const amObj: Record<string, unknown> = {
    call(cap: string, params?: unknown): unknown {
      callCount += 1;
      if (callCount > maxHostCalls) {
        throw makeCodedError('HOST_CALL_LIMIT', 'plugin exceeded host call limit');
      }
      if (!ALL_CAPABILITY_NAMES.has(cap)) {
        throw makeCodedError('UNKNOWN_CAPABILITY', `unknown capability: ${cap}`);
      }
      let rawParamsJson: string;
      try {
        rawParamsJson = JSON.stringify(params === undefined ? {} : params);
      } catch (err) {
        throw makeCodedError(
          'INVALID_PARAMS',
          `failed to serialize params for ${cap}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (rawParamsJson === undefined) {
        rawParamsJson = '{}';
      }
      const parseParams = (): unknown => JSON.parse(rawParamsJson);
      calls.push({ cap, params: parseParams() });

      const handler = handlers[cap];
      if (handler) {
        try {
          const result = assertSyncReturn(handler(parseParams(), cap), `mock handler for ${cap}`);
          return roundTripJson(result);
        } catch (err) {
          const code =
            err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string'
              ? (err as { code: string }).code
              : 'PLUGIN_ERROR';
          const msg = err instanceof Error ? err.message : String(err);
          throw makeCodedError(code, msg);
        }
      }

      if (cap === 'runtime.log') {
        const logParams = parseParams() as { level?: string; message?: string; fields?: unknown };
        const level =
          logParams.level === 'warn' || logParams.level === 'error' ? logParams.level : 'info';
        logs.push({
          level,
          message: String(logParams.message ?? ''),
          ...(logParams.fields !== undefined ? { fields: logParams.fields } : {}),
        });
        return null;
      }

      if (options.fallback) {
        try {
          const result = assertSyncReturn(options.fallback(parseParams(), cap), `mock fallback for ${cap}`);
          return roundTripJson(result);
        } catch (err) {
          const code =
            err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string'
              ? (err as { code: string }).code
              : 'PLUGIN_ERROR';
          const msg = err instanceof Error ? err.message : String(err);
          throw makeCodedError(code, msg);
        }
      }

      throw makeCodedError('CAPABILITY_UNAVAILABLE', `host capability is unavailable: ${cap}`);
    },
    register(def: PluginDefinition): void {
      registeredPlugin = def;
    },
  };

  for (const [namespace, methods] of Object.entries(NAMESPACE_METHODS)) {
    const nsObj: Record<string, unknown> = {};
    for (const method of methods) {
      const parts = method.split('.');
      let target = nsObj;
      for (let i = 0; i < parts.length - 1; i++) {
        const part = parts[i];
        if (!target[part] || typeof target[part] !== 'object') {
          target[part] = {};
        }
        target = target[part] as Record<string, unknown>;
      }
      const capName = `${namespace}.${method}`;
      target[parts[parts.length - 1]] = (params?: unknown) =>
        (amObj.call as (cap: string, p?: unknown) => unknown)(capName, params);
    }
    amObj[namespace] = nsObj;
  }

  amObj.log = {
    info: (message: string, fields?: unknown) =>
      (amObj.call as (cap: string, p?: unknown) => unknown)('runtime.log', {
        level: 'info',
        message,
        fields,
      }),
    warn: (message: string, fields?: unknown) =>
      (amObj.call as (cap: string, p?: unknown) => unknown)('runtime.log', {
        level: 'warn',
        message,
        fields,
      }),
    error: (message: string, fields?: unknown) =>
      (amObj.call as (cap: string, p?: unknown) => unknown)('runtime.log', {
        level: 'error',
        message,
        fields,
      }),
  };

  const frozenAm = deepFreeze(amObj) as Readonly<AMCapabilities> & {
    register(def: PluginDefinition): void;
  };

  const createFrame = (): MockInstallFrame => ({
    am: frozenAm,
    getPlugin: () => registeredPlugin,
    setPlugin: (def) => {
      registeredPlugin = def;
    },
    active: true,
    parentAsyncFrame: asyncScopeStorage.getStore(),
  });

  function install(): () => void {
    const frame = createFrame();
    acquireGlobalAccessors();
    syncInstallStack.push(frame);
    let uninstalled = false;

    return () => {
      if (uninstalled) {
        return;
      }
      uninstalled = true;
      frame.active = false;
      const idx = syncInstallStack.lastIndexOf(frame);
      if (idx >= 0) {
        syncInstallStack.splice(idx, 1);
      }
      releaseGlobalAccessors();
    };
  }

  const controller: MockAmController = {
    am: frozenAm,
    calls,
    logs,
    getPlugin: () => registeredPlugin,
    install,
  };
  controllerFrameFactories.set(controller, createFrame);
  return controller;
}

/**
 * Run `fn` with a frozen mock `globalThis.am` installed, restoring globals afterwards.
 */
export async function withMockAm<T>(
  handlers: MockHandlers,
  fn: (ctrl: MockAmController) => T | Promise<T>,
  options?: MockAmOptions,
): Promise<T> {
  const ctrl = createMockAm(handlers, options);
  const frameFactory = controllerFrameFactories.get(ctrl)!;
  const frame = frameFactory();
  acquireGlobalAccessors();
  try {
    return await asyncScopeStorage.run(frame, () => fn(ctrl));
  } finally {
    frame.active = false;
    releaseGlobalAccessors();
  }
}

/**
 * Execute a plugin registration callback (or return a PluginDefinition) under a mock `am`
 * and return the registered `PluginDefinition`.
 */
export function loadPluginForTest(
  registerFn: (() => PluginDefinition | void) | PluginDefinition,
  handlers: MockHandlers = {},
  options?: MockAmOptions,
): { plugin: PluginDefinition; mock: MockAmController } {
  const ctrl = createMockAm(handlers, options);
  const frameFactory = controllerFrameFactories.get(ctrl)!;
  const frame = frameFactory();
  acquireGlobalAccessors();
  try {
    return asyncScopeStorage.run(frame, () => {
      if (typeof registerFn === 'function') {
        const returned = registerFn();
        if (isThenable(returned)) {
          swallowThenableRejection(returned);
          throw makeCodedError(
            'ASYNC_PLUGIN_UNSUPPORTED',
            'Plugin registration callback returned a Promise/thenable; registration must be synchronous',
          );
        }
        const resolved = ctrl.getPlugin() ?? returned;
        if (!isPlainObject(resolved) || typeof (resolved as PluginDefinition).describe !== 'function') {
          throw new Error(
            'Plugin registration must yield a plain PluginDefinition object with a describe() method',
          );
        }
        const def = resolved as PluginDefinition;
        if (!ctrl.getPlugin()) {
          ctrl.am.register(def);
        }
        return { plugin: def, mock: ctrl };
      }
      if (isThenable(registerFn)) {
        swallowThenableRejection(registerFn);
        throw makeCodedError(
          'ASYNC_PLUGIN_UNSUPPORTED',
          'Plugin definition cannot be a Promise/thenable',
        );
      }
      if (!isPlainObject(registerFn) || typeof (registerFn as PluginDefinition).describe !== 'function') {
        throw new Error(
          'Plugin definition must be a plain object with a describe() method',
        );
      }
      ctrl.am.register(registerFn);
      return { plugin: registerFn, mock: ctrl };
    });
  } finally {
    frame.active = false;
    releaseGlobalAccessors();
  }
}
