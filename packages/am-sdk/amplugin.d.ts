/** Unified AutoManager plugin SDK types. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export type Account = {
  ownerScope: string;
  id: string;
  pool: string;
  email: string;
  password: string;
  provider: string;
  status: string;
  groupIds: number[];
  pluginData: Record<string, Record<string, string>>;
  createdAt: number;
  updatedAt: number;
}
export type AccountRef = {
  pool: string;
  id: string;
  }
export type AccountGroup = {
  id: number;
  name: string;
  description: string;
  color: string;
  sortOrder: number;
  memberCount: number;
  createdAt: number;
  updatedAt: number;
  }
export type OutlookAccount = Account & { clientId: string; token: string; tokenRefreshedAt: number; recoveryEmail: string; aliasCount: number; lastAliasGeneratedAt: number };
export type GoogleAccount = Account & { clientId: string; clientSecret: string; token: string; phoneCodeUrl: string; twoFactorSecret: string; phoneNumber: string; recoveryEmail: string };
export type UMGCAccount = Account & { applyEmail: string; studentId: string; twoFactorSecret: string; clientId: string; token: string; tokenRefreshedAt: number };
export type OutlookAliasAccount = { ownerScope: string; id: string; pool: string; email: string; parentAccountId: string; parentEmail: string; generatedAt: number; provider: string; status: string; pluginData: Record<string, Record<string, string>>; groupIds: number[]; createdAt: number; updatedAt: number };
export type ProfileMeta = { pool: string; accountId: string; note: string; lastLaunchAt: number; proxyHistory: Array<Record<string, unknown>>; sortKey?: string; sortUpdatedAt?: number; updatedAt: number };
export type CryptoAesGcmEncryptResult = { ciphertext: string; iv: string; nonce: string; tag: string; encoding: string };
export type CryptoAesGcmDecryptResult = { data: string; plaintext: string; encoding: string };
export type TaskRuntimeLogView = { sessions: TaskRuntimeLogSession[]; session?: TaskRuntimeLogSession; workers: TaskRuntimeLogWorker[]; selectedWorkerIndex: number; version: number; reset?: boolean; logs: TaskRuntimeLogEntry[]; exportedOutputs?: TaskRuntimeExportedOutput[] };
export type TaskRuntimeLogSession = { id: string; taskId: string; trigger: string; status: string; runCount: number; concurrency: number; maxWorkerCount: number; version: number; startedAt: number; finishedAt: number; updatedAt: number };
export type TaskRuntimeLogWorker = { workerIndex: number; workerId: string; status: string; runIndex: number; nodeId?: string; nodeName?: string; level?: string; message?: string; updatedAt: number };
export type TaskRuntimeExportedOutput = { sessionId: string; workerIndex?: number; runIndex?: number; line: string; createdAt: number };
export type OAuthClient = {
  ownerScope: string;
  id: string;
  projectName: string;
  clientId: string;
  clientSecret: string;
  provider: string;
  status: string;
  authorizedCount: number;
  createdAt: number;
  updatedAt: number;
  }
export type ICloudMailReceiver = {
  ownerScope: string;
  id: string;
  mailAccount: string;
  mailAppPassword: string;
  status: string;
  createdAt: number;
  updatedAt: number;
  }
export type ResolvePoolResult = {
  pool: string;
  accountDomain: string;
  total: number;
  account: Account;
}
export type MailMessage = {
  id: string;
  driver: string;
  accountId: string;
  direction: string;
  mailbox: string;
  from: string;
  to: string;
  subject: string;
  preview?: string;
  body: string;
  bodyHtml?: string;
  timestamp: number;
  }
export type SMSEnabledResult = {
  enabled: boolean;
  }
export type SMSPhoneLease = {
  leaseId: string;
  phoneNumber: string;
  e164Number: string;
  callingCode: string;
  nationalNumber: string;
  countryCode: string;
  countryName: string;
  reused: boolean;
  }
export type SMSCodeResult = {
  code: string;
  receivedAt: number;
  }
export type TOTPCode = {
  password: string;
  generatedAt: number;
  period: number;
  remainingSeconds: number;
  }
export type CaptchaAvailabilityResult = {
  available: boolean;
  }
export type CaptchaConfigurationError = {
  configured: boolean;
  error: string;
  }
export type HcaptchaRecognitionResult = {
  action: string;
  cells?: number[];
  points?: Array<{ x: number; y: number }>;
  drags?: Array<{ from: { x: number; y: number }; to: { x: number; y: number } }>;
  confidence?: number;
  multiFrame?: boolean;
  durationMs: number;
  }
export type WebSessionExistsResult = {
  exists: boolean;
  }
export type DocumentGetResult = {
  value: unknown;
  exists: boolean;
  }
export type PluginDocument = {
  ownerScope?: string;
  moduleId: string;
  collection: string;
  docKey: string;
  valueJson: string;
  updatedAt: number;
  }
export type DocumentDeleteResult = {
  deleted: boolean;
  }
export type DocumentReplaceResult = {
  updated: boolean;
  }
export type DocumentDeleteWithTaskParams = {
  collection: string;
  key: string;
  expected: Record<string, unknown> | null;
  taskId: string;
  expectedTaskSyncUid: string;
  }
export type DocumentReplaceAndClearTaskProfileParams = {
  collection: string;
  key: string;
  expected: Record<string, unknown>;
  taskId: string;
  expectedTaskSyncUid: string;
  value: Record<string, unknown>;
  }
export type TaskRuntimeSignal = {
  actionId: string;
  signal: string;
  value?: string;
  nodeId?: string;
  submittedAt: number;
  }
export type RuntimeStateGetResult = {
  exists: boolean;
  value: string;
  }
export type TaskGroup = {
  ownerScope?: string;
  isDefault?: boolean;
  id: number;
  name: string;
  sortOrder: number;
  taskCount: number;
  createdAt: number;
  updatedAt: number;
  }
export type TaskStartOptions = {
  runCount: number;
  concurrency: number;
  }
export type TaskRecord = {
  ownerScope?: string;
  queueState?: string;
  queuedWorkers?: number;
  activeWorkers?: number;
  id: string;
  name: string;
  status: string;
  syncUid: string;
  runnerNodeId: string;
  moduleId: string;
  module: string;
  config: Record<string, unknown>;
  persistentData?: Record<string, unknown>;
  batchResumeCompletedCount?: number;
  runOptions?: Record<string, unknown>;
  runtimeRequirements?: RuntimeRequirements;
  nodes: Array<Record<string, unknown>>;
  runAccountPool?: string;
  runAccountId?: string;
  runAccountEmail?: string;
  runPhoneNumber?: string;
  runPhoneCode?: string;
  runProxyId?: string;
  runProxyAddress?: string;
  lastProxy?: Record<string, unknown>;
  runStats: Record<string, unknown>;
  runSummaryCounters?: Record<string, unknown>;
  runDurationTotalMs?: number;
  runInfo: Record<string, unknown>;
  schedule?: Record<string, unknown>;
  pausedWorkerIndexes?: number[];
  threadNodes?: Array<Record<string, unknown>>;
  cursorOrder: number;
  runIndex: number;
  sortOrder: number;
  groupId: number;
  createdAt: number;
  updatedAt: number;
  startedAt: number;
  dispatchedAt?: number;
  stoppedAt: number;
  }
export type TaskSnapshot = { nodes: Array<Record<string, unknown>>; modules: ModuleDefinition[]; tasks: TaskRecord[]; groups: TaskGroup[] }
export type TaskRuntimeLogEntry = {
  id: string;
  nodeId: string;
  nodeName: string;
  level: string;
  message: string;
  channel?: string;
  workerIndex?: number;
  runIndex?: number;
  createdAt: number;
  }
export type StateGetResult = { value: unknown; exists: boolean };
export type StateCASResult = { swapped: boolean };
export type StateLockResult = { token: string; acquired: boolean };
export type EmulatorAgentInfo = {
  agentId: string;
  agentName: string;
  ownerScope?: string;
  source: string;
  status: string;
  enabled: boolean;
  capabilities?: string[];
  emulator: EmulatorHostStatus;
  activeNodes: number;
  reservedNodes: number;
  }
export type EmulatorInstanceInfo = {
  vmIndex: number;
  name: string;
  androidVersion?: string;
  running: boolean;
  androidStarted: boolean;
  adbPort?: number;
  diskSizeBytes?: number;
  managedNodeId?: string;
  ownerUpstream?: string;
  }
export type EmulatorAgentInstanceView = { agentId: string; agentName: string; instance: EmulatorInstanceInfo };
export type EmulatorHostStatus = {
  provider?: string;
  platformSupported?: boolean;
  installed?: boolean;
  installDir?: string;
  version?: string;
  ipcAvailable?: boolean;
  managerRunning?: boolean;
  enabled?: boolean;
  status?: string;
  scope?: string;
  maxNodes?: number;
  activeNodes?: number;
  maxConcurrentBoot?: number;
  runningInstances?: number;
  totalInstances?: number;
  instances?: EmulatorInstanceInfo[];
  lastError?: string;
  }
export type EmulatorManageResult = {
  agentId?: string;
  action: string;
  vmIndex: number;
  instance?: EmulatorInstanceInfo;
  }
export type EmulatorNodeStatus = {
  id: string;
  vmIndex: number;
  name: string;
  scopeId?: string;
  ownerId?: string;
  workerIndex?: number;
  runIndex?: number;
  adbSerial: string;
  ready: boolean;
  readyStatus?: string;
  running: boolean;
  status: string;
  ipcAvailable: boolean;
  u2Ready: boolean;
  streamAvailable: boolean;
  proxyMode?: string;
  proxyStatus?: string;
  proxyAddress?: string;
  proxyError?: string;
  createdAt?: string;
  startedAt?: string;
  }
export type EmulatorNode = EmulatorNodeStatus & { ownerScope?: string; agentId: string; agentName?: string; agentSource?: string };
export type NexbrowserAccount = { ref: AccountRef; email: string; password: string; registrationStatus: string; uid: string; teamId: string; token: string; deviceName: string; deviceId: string; activityClaimed: boolean; registeredAtUnix: number; lastOrderId: number; quotaTotal: number; quotaUsed: number; quotaTotalKnown: boolean; quotaUsedKnown: boolean; lastExtractedUnix: number };
export type NexbrowserOrder = { id?: number; state?: string; quantity?: number; quantitySuccess?: number; resources?: JsonValue };
export type NexbrowserProxy = { host?: string; port?: number; username?: string; password?: string; protocol?: string; expireAt?: string; countryCode?: string };
export type NexbrowserEntitlementResult = { account: NexbrowserAccount; order: NexbrowserOrder; alreadyClaimed: boolean };
export type NexbrowserExtractResult = { account: NexbrowserAccount; order: NexbrowserOrder; proxies: NexbrowserProxy[]; pullCount: number; reusedResources: boolean };
export type WhatsappWorkflowResponse = { ok?: boolean; success?: boolean; status?: string; state?: string; message?: string; can_register?: boolean; wa_account_id?: string; verification_request_id?: string; [key: string]: unknown };
export type Bounds = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  }
export type EmulatorUINode = {
  index: number;
  resourceId?: string;
  text?: string;
  contentDesc?: string;
  hint?: string;
  className?: string;
  packageName?: string;
  bounds: Bounds;
  centerX: number;
  centerY: number;
  clickable: boolean;
  enabled: boolean;
  focused: boolean;
  selected: boolean;
  checked: boolean;
  scrollable: boolean;
  password: boolean;
  clickableBounds?: Bounds;
  clickX: number;
  clickY: number;
  depth: number;
  parentIndex: number;
  }
export type EmulatorDumpUIResult = {
  nodes: EmulatorUINode[];
  count: number;
  durationMs: number;
  }
export type EmulatorWaitAnyResult = {
  branch: string;
  node: EmulatorUINode;
  }
export type EmulatorScreenshotResult = {
  format: string;
  method: string;
  width: number;
  height: number;
  imageBase64: string;
  durationMs: number;
  }
export type EmulatorForegroundResult = {
  package: string;
  focus?: string;
  }
export type NodeOutcome = { status: string;
  signal?: string;
  resultCode?: string;
  resultMessage?: string;
  data?: Record<string, unknown> };
export type NodeOutcomeSpec = { signal: string;
  label?: string;
  description?: string;
  resultCodes?: string[];
  outputFields?: string[] };
export type FlowNodeRefMissingPolicy = 'fail' | 'skip';
export type TaskFlowNodeRef = { id: string;
  handler?: string;
  nodeId?: string;
  nodeRef?: string;
  inputMapping?: Record<string, string>;
  outputPrefix?: string;
  onMissing?: FlowNodeRefMissingPolicy;
  missingSignal?: string };
export type TaskNodeRegistration = { taskType?: string;
  id: string;
  name: string;
  group?: string;
  handler?: string;
  capabilities?: string[];
  observations?: unknown[];
  dataContract?: unknown;
  exported?: boolean;
  publicId?: string;
  description?: string;
  inputFields?: string[];
  outcomes?: NodeOutcomeSpec[] };
export type RuntimeRequirements = { capabilities?: string[];
  accountPool?: boolean;
  workspaceInvite?: boolean;
  browser?: boolean;
  emulator?: boolean;
  recaptchaSolver?: boolean;
  recaptchaGPUOnly?: boolean;
  hcaptchaSolver?: boolean;
  mail?: boolean;
  sms?: boolean;
  captchaVlm?: boolean;
  proxy?: boolean;
  protocol?: boolean;
  webSession?: boolean;
  nexbrowser?: boolean;
  whatsapp?: boolean;
  controlNodes?: boolean;
  /** Number of Agent capacity units consumed by a single browser control node (1..16, default 1). */
  controlNodeCapacityUnits?: number };
export type AccountFieldDefinition = { pool?: string;
  pools?: string[];
  pluginId?: string;
  key: string;
  label: string;
  qualifiedLabel?: string;
  group?: string;
  type?: string;
  defaultValue?: string;
  defaultVisible?: boolean;
  valueLabels?: Record<string, string>;
  valueOrder?: string[];
  display?: unknown;
  hasMerge?: boolean };
export type TaskTypeDefinition = { id: string;
  name?: string;
  label?: string;
  description?: string;
  accountPluginId?: string;
  accountPluginPools?: string[];
  persistenceNamespace?: string;
  runtimePolicy?: unknown;
  observations?: unknown[];
  accountPluginFields?: AccountFieldDefinition[];
  configSchema?: unknown };
export type FlowTransition = { from: string;
  to?: string;
  signal?: string;
  resultCode?: string;
  intent?: string;
  skipNodeIds?: string[];
  resetNodeIds?: string[];
  endFlow?: boolean;
  failFlow?: boolean };
export type FlowExecutionRange = { id?: string;
  label?: string;
  nodeIds?: string[];
  segments?: unknown[];
  start?: string;
  end?: string };
export type WorkflowExecutionKind = 'browser' | 'protocol' | 'api' | 'emulator';
export type WorkflowDefinition = { id: string;
  moduleId?: string;
  name?: string;
  label?: string;
  adminOnly?: boolean;
  executionKind?: WorkflowExecutionKind | string;
  webSessionPersistenceModes?: string[];
  defaultWebSessionPersistenceMode?: string;
  nodes?: TaskFlowNodeRef[];
  lifecycle?: unknown;
  transitions?: FlowTransition[] | Record<string, Record<string, unknown>>;
  executionRanges?: FlowExecutionRange[];
  runtimePolicy?: unknown;
  runtimeRequirements?: RuntimeRequirements;
  settingsSchema?: unknown[];
  runtimeActions?: unknown[];
  runStatistics?: unknown[];
  runSummary?: unknown;
  runInfo?: unknown[];
  runPolicy?: unknown };
export type ModuleDefinition = { id: string;
  name: string;
  description?: string;
  type?: string;
  typeDefinition?: TaskTypeDefinition;
  defaultWorkflow?: string;
  workflows?: (WorkflowDefinition | Record<string, unknown>)[];
  taskTypes?: TaskTypeDefinition[] };
export type WorkbenchHostSlot = { kind: 'accountPool';
  pool: string;
  placement: 'below' | 'above' };
export type WorkbenchPageDescriptor = { id: string;
  label: string;
  entry: string;
  hostSlot?: WorkbenchHostSlot };
export type WorkbenchDescriptor = { title: string;
  icon?: string;
  pages: WorkbenchPageDescriptor[] };
export type Manifest = { schemaVersion: 1;
  id: string;
  name: string;
  version: string;
  channel?: 'latest' | 'beta';
  description: string;
  runtime: 'js';
  entry: string;
  audience?: 'all' | 'admin_only';
  capabilities?: string[];
  assets?: string[];
  workbench?: WorkbenchDescriptor;
  hooks?: { tickIntervalSeconds?: number;
  onTaskFinished?: boolean } };
export type TickResult = { sleep?: boolean };
export type TaskSettingQuickFill = {
  id: string;
  label: string;
  title?: string;
  placeholder?: string;
  submitLabel?: string;
  visibility?: Record<string, unknown>;
  row?: number;
};
export type QuickFillRequest = {
  module: string;
  workflow: string;
  quickFillId: string;
  text: string;
  config: Record<string, unknown>;
};
export type QuickFillResponse = {
  values: Record<string, unknown>;
  handled?: boolean;
};
export type PluginDefinition = { describe(): DescribeResponse;
  executeNode?(request: NodeRequest): NodeOutcome;
  action?(request: ActionRequest): unknown;
  defaultConfig?(request: unknown): unknown;
  normalizeConfig?(request: unknown): unknown;
  validateConfig?(request: unknown): unknown;
  settingConfigValues?(request: unknown): unknown;
  runtimeRequirements?(request: unknown): unknown;
  settingOptions?(request: unknown): unknown;
  quickFill?(request: QuickFillRequest): QuickFillResponse;
  preflightBatchAccounts?(request: unknown): unknown;
  classifyBatchResume?(request: unknown): unknown;
  classifyFailureSnapshot?(request: unknown): unknown;
  resetTaskState?(request: unknown): unknown;
  mergeAccountField?(request: unknown): unknown;
  onTick?(request: ActionRequest): TickResult | void | Promise<TickResult | void>;
  onTaskFinished?(request: ActionRequest): unknown };
export type DescribeResponse = { taskTypes?: TaskTypeDefinition[];
  modules?: ModuleDefinition[];
  workflows?: WorkflowDefinition[];
  nodes?: TaskNodeRegistration[];
  accountFields?: AccountFieldDefinition[];
  metadata?: Record<string, unknown>;
  workbench?: WorkbenchDescriptor };
export type NodeRequest = { task?: unknown;
  nodeId?: string;
  definitionNodeId?: string;
  parentTaskId?: string;
  runGeneration?: number;
  runIndex?: number;
  handler?: string;
  input?: Record<string, unknown>;
  stepOutputs?: Record<string, unknown>;
  batchAccount?: unknown;
  executionId?: string;
  workerId?: string };
export type ActionRequest = { action: string;
  payload?: unknown;
  task?: Record<string, unknown> };

export interface HttpCapability {
  request(params: {
    method?: string;
    url: string;
    headers?: Record<string, string | string[]>;
    body?: string;
    bodyBase64?: string;
    timeoutMs?: number;
    followRedirects?: boolean;
    proxy?: string;
    responseMode?: 'base64' | 'blob';
  }): {
    status: number;
    headers: Record<string, string[]>;
    bodyBase64?: string;
    blobId?: string;
    size?: number;
    sha256?: string;
    finalUrl: string;
  };
}
export type WebSessionSnapshot = { siteUpdatedAt?: Record<string, number>; currentUrl?: string; identity?: Record<string, unknown>; environment?: Record<string, unknown>; cookies?: Record<string, Cookie[]>; localStorage?: Record<string, Record<string, string>>; sessionStorage?: Record<string, Record<string, string>>; passkeys?: PasskeyCredential[]; updatedAt?: number; complete?: boolean };
export type KernelKind = 'camoufox' | 'chrome';
export type RuntimeConfig = {
  workflow: string;
  browserKernel?: KernelKind;
  executionRange?: string;
  executionMode?: string;
  autoErrorAction?: string;
  releaseScreenshot?: string;
  preferredAgentSource?: string;
  strictAgentSource?: boolean;
};
export type Cookie = { name: string; value: string; domain?: string; hostOnly?: boolean; path?: string; secure?: boolean; httpOnly?: boolean; sameSite?: string; session?: boolean; expirationDate?: number; storeId?: string; firstPartyDomain?: string; partitionKey?: { topLevelSite: string; hasCrossSiteAncestor?: boolean } };
export type PasskeyCredential = { credentialId: string; rpId: string; privateKey: string; userHandle?: string; userName?: string; isResidentCredential: boolean; signCount: number; createdAt?: number };
export type ProtocolRequestResult = { status: number; headers: Record<string,string[]>; bodyBase64: string; finalUrl: string; cookies: Cookie[] };
export interface ProtocolCapability {
  open(params?: { kernel?: KernelKind; config?: Record<string,unknown>; snapshot?: WebSessionSnapshot | Record<string, unknown> }): { handle: string };
  request(params?: { handle?: string; id?: string; kind?: string; method?: string; url?: string; headers?: Record<string,string|string[]>; body?: string; bodyBase64?: string; timeoutMs?: number; followRedirects?: boolean; cookieContext?: Record<string, unknown>; request?: Record<string, unknown> }): ProtocolRequestResult;
  snapshot(params?: { handle?: string; id?: string }): WebSessionSnapshot;
  replaceWebSession(params?: { handle?: string; id?: string; snapshot?: WebSessionSnapshot | Record<string, unknown> }): null;
  close(params?: { handle?: string; id?: string }): { closed: boolean };
}
export type ProxyBinding = { locationDisplayName?: string; asn?: string; ipType?: string; ipPureRiskScore?: number; ping0RiskScore?: number; fraudScore?: number; enabled: boolean; source: string; label: string; scheme: string; host: string; port: number; username: string; password: string; countryCode: string; regionPlaceId: string; cityPlaceId: string; manualTimezone: string; identity: string; ipAddress: string; key: string; messages: string[]; preferredProxySource: string; preferredProxyIdentity: string; preferredProxyUsed: boolean; trustedProxy: boolean; adminDefault: boolean; hideGatewayDetail: boolean; sanitizedRegion: string };
export type ProxyNetworkFaultPolicy = 'plugin_only' | 'auto_switch';
export type ProxyProbeParams = {
  targets?: string[];
  timeoutMs?: number;
  proxy?: BrowserProxy;
};
export type ProxyProbeResult = {
  reachable: boolean;
  target?: string;
  statusCode?: number;
  latencyMs: number;
  error?: string;
  proxyIdentity?: string;
};
export type ProxyFailoverParams = {
  reason?: string;
  validationTargets?: string[];
  probeCurrentFirst?: boolean;
  timeoutMs?: number;
};
export type ProxyFailoverResult = {
  switched: boolean;
  reason?: string;
  previousProxy?: ProxyBinding;
  proxy?: ProxyBinding;
  probe?: ProxyProbeResult;
  faultSwitchCount: number;
};
export type ProxyRuntimeState = {
  networkFaultPolicy: ProxyNetworkFaultPolicy;
  rotatable: boolean;
  initialProxy?: ProxyBinding;
  currentProxy?: ProxyBinding;
  faultSwitchCount: number;
  switchedByFault: boolean;
  temporaryOverride: boolean;
};
export type ResinCountry = { country_code: string; country_name: string; display_name: string; available_nodes: number };
export type ResinSubscription = { id: string; name: string; format: string; enabled: boolean; node_count: number; healthy_node_count: number };
export type ProxyCandidate = { source: string; id: string; label: string };
export interface ProxyCapability {
  resolveBrowser(params?: { request: Record<string,unknown> }): ProxyBinding;
  releaseTask(params: { taskId: string }): null;
  releaseLease(params: { taskId: string }): null;
  reportResult(params: { request: Record<string,unknown> }): null;
  cooldownExit(params: { request: Record<string,unknown> }): null;
  listCandidates(params: { request: Record<string,unknown> }): ProxyCandidate[];
  switchWorker(params: { request: Record<string,unknown> }): ProxyBinding;
  resolveEphemeralResin(params: { countryCode?: string;
  validationTargets?: string[] }): ProxyBinding;
  listResinCountries(params?: Record<string,unknown>): ResinCountry[];
  listResinSubscriptions(params?: Record<string,unknown>): ResinSubscription[];
  probe(params?: ProxyProbeParams): ProxyProbeResult;
  failover(params?: ProxyFailoverParams): ProxyFailoverResult;
  runtimeState(params?: Record<string,unknown>): ProxyRuntimeState;
}

export type BrowserNode = Partial<ControlNode> & Record<string, unknown>;
export type BrowserProxy = Partial<ProxyBinding> & Record<string, unknown>;
export type ControlNode = { kernel: KernelKind; environment: Record<string, unknown>; adoptedIdentity?: Record<string, unknown>; id: string; scopeId: string; ownerId: string; workerIndex: number; runIndex: number; serverUrl: string; agentId: string; runtimeMode: string; frameOrigin: string; frameSelector: string; acquireTiming: Record<string, unknown> };
export type BrowserElementInfo = { selector: string; index: number; tagName: string; id: string; name: string; type: string; text: string; value: string; placeholder: string; ariaLabel: string; title: string; visible: boolean; enabled: boolean };
export type BrowserElementSnapshot = { url: string; title: string; elements: BrowserElementInfo[] };
export type BrowserElementResult = { url: string; tagName: string; id: string; name: string; text: string; value: string; valueLength: number };
export type BrowserElementLocation = { url: string; viewportX: number; viewportY: number; viewportLeft: number; viewportTop: number; screenX: number; screenY: number; screenLeft: number; screenTop: number; width: number; height: number; visible: boolean; enabled: boolean; clickable: boolean; element?: BrowserElementResult };
export type BrowserHTML = { url: string; title: string; readyState: string; html: string; htmlLength: number; truncated: boolean };
export type BrowserScreenshot = { format: string; data: string };
export type BrowserHoverResult = { x: number; y: number };
export type BrowserWheelResult = { x: number; y: number; deltaX: number; deltaY: number };
export type BrowserCommand = { id: string; nodeId?: string; type: string; params: Record<string, unknown>; status: string; createdAt: number; startedAt?: number; completedAt?: number; result?: Record<string, unknown>; error?: string };
export type BrowserActionResult = { url: string; title: string; status: string; followedContext: boolean };
export type BrowserEnvironmentDiagnostics = { url:string;
  browserName?:string;
  browserVersion?:string;
  browserProject?:string;
  browserBinarySha256?:string;
  browserBinaryPath?:string;
  runtimeSource?:string;
  runtimeArch?:string;
  agentSource?:string;
  agentArch?:string;
  agentTransport?:string;
  userAgent?:string;
  platform?:string;
  oscpu?:string;
  language?:string;
  languages?:string[];
  timezone?:string;
  hardwareConcurrency?:number;
  deviceMemory?:number;
  screenWidth?:number;
  screenHeight?:number;
  viewportWidth?:number;
  viewportHeight?:number;
  devicePixelRatio?:number;
  colorDepth?:number;
  webdriver:boolean;
  webglVendor?:string;
  webglRenderer?:string;
  webglVersion?:string;
  availableFonts?:string[];
  runtimeError?:string };
export type BrowserState = {
  url: string;
  pendingUrl: string;
  title: string;
  readyState: string;
  text: string;
  lastNavigationError: string;
  lastNavigationErrorUrl: string;
  navigationHistory: string[];
};
export type BrowserNetworkRequest = {
  url: string;
  method: string;
  status: number;
  finished: boolean;
  failed: boolean;
};
export type BrowserNetworkState = {
  url: string;
  title: string;
  status: string;
  pendingRequests: number;
  idleForMs: number;
  idle: boolean;
  requests: BrowserNetworkRequest[];
};
export type BrowserPageFetchResult = {
  url: string;
  status: number;
  statusText: string;
  type: string;
  ok: boolean;
  redirected: boolean;
  headers: Record<string, string>;
  text: string;
  textLength: number;
  truncated: boolean;
  json: Record<string, unknown>;
};
export type BrowserFetchJSONResult = {
  url: string;
  statusCode: number;
  ok: boolean;
  body?: Record<string, unknown>;
  text?: string;
};
export type BrowserCookieResult = {
  url: string;
  name: string;
  value: string;
};
export type BrowserFrameInspection = {
  url: string;
  readable: boolean;
  text: string;
  matchedSelectors: string[];
  viewportWidth: number;
  viewportHeight: number;
  targetFound: boolean;
  targetSelector: string;
  targetX: number;
  targetY: number;
  targetWidth: number;
  targetHeight: number;
  targetId?: string;
  lifecycleId?: string;
};
export type BrowserFrameInspectionResult = {
  url: string;
  frameCount: number;
  frames: BrowserFrameInspection[];
};
export type BrowserFrameClickResult = {
  url: string;
  frameUrl: string;
  frameCount: number;
  clicked: boolean;
  targetFound: boolean;
  targetSelector: string;
  x: number;
  y: number;
  frameWidth: number;
  frameHeight: number;
};
export type BrowserFollowContext = {
  sourceTabId: string;
  beforeUrl: string;
};
export type BrowserLoopbackPageResult = {
  url?: string;
  origin?: string;
  opened?: boolean;
  address?: string;
  status?: string;
};
export type BrowserChallengePageContextResult = {
  pageMode: string;
  requestedUrl: string;
  currentUrl: string;
  origin: string;
  status: string;
};
export type BrowserPlacesSnapshot = {
  bookmarks?: BrowserBookmark[];
  history?: BrowserHistoryEntry[];
};
export type BrowserBookmark = {
  guid: string;
  parentGuid: string;
  type: number;
  index: number;
  title?: string;
  url?: string;
  dateAdded: number;
  lastModified: number;
};
export type BrowserHistoryEntry = {
  id: string;
  url: string;
  title?: string;
  visitTime: number;
  visitType: number;
};
export type BrowserTurnstilePhaseEvent = {
  phase: string;
  evidence?: string;
  attempt: number;
  generation: number;
  elapsedMs: number;
};
export type BrowserTurnstileResult = {
  url: string;
  token: string;
  tokenLength: number;
  phase: string;
  mode: string;
  classification: string;
  acceptance: string;
  requestedMethod: string;
  actualInteraction: string;
  interacted: boolean;
  frameCount: number;
  clickAttempts: number;
  effectiveClickAttempts: number;
  rejectedCount: number;
  generations: number;
  actionCompleted: boolean;
  verifyingObserved: boolean;
  transitionObserved: boolean;
  firstTransitionMs: number;
  tokenReadyMs: number;
  phaseEvents: BrowserTurnstilePhaseEvent[];
};
export type BrowserRecaptchaActionTiming = {
  durationMs?: number;
  frameLookupMs?: number;
  targetWaitMs?: number;
  postClickWaitMs?: number;
  imageMs?: number;
  cellClickMs?: number;
  cellPauseMs?: number;
  selectionWaitMs?: number;
  dynamicWaitMs?: number;
  verifyMs?: number;
  reloadMs?: number;
};
export type BrowserRecaptchaPrepareResult = {
  url?: string;
  status?: string;
  apiLoadAttempt?: number;
};
export type BrowserRecaptchaTokenResult = {
  url?: string;
  token?: string;
  tokenLength?: number;
  frameCount?: number;
  challengeFrameCount?: number;
  selector?: string;
};
export type BrowserRecaptchaCheckboxResult = {
  url?: string;
  frameUrl?: string;
  state?: string;
  clicked?: boolean;
  frameCount?: number;
  timing?: BrowserRecaptchaActionTiming;
};
export type BrowserRecaptchaGridChallenge = {
  found: boolean;
  status?: string;
  challengeId?: string;
  gridId?: string;
  tileURLs?: string[];
  url?: string;
  frameUrl?: string;
  prompt?: string;
  errorText?: string;
  errorType?: string;
  rows?: number;
  cols?: number;
  selected?: number;
  dynamic?: boolean;
  imageBase64?: string;
  imageSource?: string;
  imageWidth?: number;
  imageHeight?: number;
  timing?: BrowserRecaptchaActionTiming;
};
export type BrowserRecaptchaGridClickResult = {
  stale?: boolean;
  url?: string;
  frameUrl?: string;
  rows?: number;
  cols?: number;
  cells?: number[];
  clicked?: number;
  selected?: number;
  verifyClick?: boolean;
  reloadClick?: boolean;
  dynamicUpdated?: boolean;
  timing?: BrowserRecaptchaActionTiming;
};
export type BrowserRecaptchaV2ChallengeResult = {
  provider?: string;
  completionReason?: string;
  rejectReason?: string;
  message?: string;
  pageMode?: string;
  requestedUrl?: string;
  currentUrl?: string;
  currentOrigin?: string;
  token?: string;
  tokenLength?: number;
  interacted?: boolean;
  frameCount?: number;
  rounds?: number;
  attempts?: number;
  pageDurationMs?: number;
  prepareDurationMs?: number;
  inferenceDurationMs?: number;
  durationMs?: number;
  timing?: Record<string, unknown>;
};
export type HcaptchaTokenState = {
  url: string;
  token: string;
  checked: boolean;
  present: boolean;
  challengeVisible: boolean;
  status?: string;
};
export type HcaptchaStatus = {
  url: string;
  token: string;
  checked: boolean;
  present: boolean;
  challengeVisible: boolean;
  status: string;
};
export type HcaptchaChallenge = {
  found: boolean;
  status: string;
  challengeId: string;
  url: string;
  frameUrl: string;
  kind: string;
  prompt: string;
  rows: number;
  cols: number;
  imageBase64: string;
  imageHash?: string;
  exampleImageBase64?: string;
  exampleFrameCount?: number;
  exampleFrameIndex?: number;
  imageWidth: number;
  imageHeight: number;
  rect: { x: number;
  y: number;
  width: number;
  height: number };
  submitLabel: string;
  crumbs: number;
  currentCrumb: number;
  errorText?: string;
  refresh?: { x: number;
  y: number };
  dynamic: boolean;
  frames?: string[];
  frameTimesMs?: number[];
};
export type CaptchaChallengeResult = {
  type: string;
  phase: string;
  rejectReason?: string;
  token?: string;
  rounds: number;
  attempts: number;
  durationMs: number;
  message?: string;
};
export type RecaptchaGridResult = {
  provider?: string;
  status?: string;
  prompt?: string;
  cells?: number[];
  error?: string;
  confidence?: number;
  cellConfidences?: Array<{ cell: number;
  confidence: number }>;
  detections?: Array<{ classId: number;
  confidence: number;
  selected: boolean }>;
  durationMs?: number;
  queueWaitMs?: number;
  commandRunMs?: number;
  imageSource?: string;
  imageWidth?: number;
  imageHeight?: number;
  agentId?: string;
  commandState?: string;
  pendingAtSubmit?: number;
  runningAtSubmit?: number;
  pendingAtStart?: number;
  runningAtStart?: number;
  workerCount?: number;
  device?: string;
  gpuProof?: Record<string, unknown>;
  inferenceStats?: Record<string, unknown>;
};
export type BrowserAddonInfo = {
  id: string;
  name: string;
  version: string;
  type: string;
  enabled: boolean;
  isActive: boolean;
  userDisabled: boolean;
  appDisabled: boolean;
  softDisabled: boolean;
  temporarilyInstalled: boolean;
  isSystem: boolean;
  isBuiltin: boolean;
};
export interface BrowserCapability {
  openURL(params:{node?:BrowserNode;url:string}):BrowserActionResult;
  openURLNoWait(params:{node?:BrowserNode;url:string}):BrowserActionResult;
  goBack(params?:{node?:BrowserNode}):BrowserActionResult;
  click(params:{node?:BrowserNode;request:Record<string,unknown>}):BrowserElementResult;
  clickAndFollow(params:{node?:BrowserNode;request:Record<string,unknown>;timeoutMs?:number}):BrowserActionResult;
  fill(params:{node?:BrowserNode;selector:string;value:string}):BrowserElementResult;
  append(params:{node?:BrowserNode;selector:string;value:string}):BrowserElementResult;
  fillFirst(params:{node?:BrowserNode;selectors:string[];value:string}):BrowserElementResult;
  getElement(params:{node?:BrowserNode;selector:string}):BrowserElementResult;
  queryElements(params:{node?:BrowserNode;query:Record<string,unknown>}):BrowserElementSnapshot;
  fillCode(params:{node?:BrowserNode;code:string}):BrowserElementResult;
  selectOption(params:{node?:BrowserNode;request:Record<string,unknown>}):BrowserElementResult;
  submitForm(params:{node?:BrowserNode;request:Record<string,unknown>}):BrowserElementResult;
  getState(params?:{node?:BrowserNode}):BrowserState;
  getNetworkState(params?:{node?:BrowserNode;idleMs?:number}):BrowserNetworkState;
  getNetworkRequests(params?:{node?:BrowserNode;idleMs?:number;limit?:number}):BrowserNetworkState;
  getHTML(params?:{node?:BrowserNode;maxLength?:number}):BrowserHTML;
  getEnvironmentDiagnostics(params?:{node?:BrowserNode}):BrowserEnvironmentDiagnostics;
  screenshot(params?:{node?:BrowserNode}):BrowserScreenshot;
  pageFetch(params:{node?:BrowserNode;request:Record<string,unknown>}):BrowserPageFetchResult;
  fetchJSON(params:{node?:BrowserNode;request:Record<string,unknown>}):BrowserFetchJSONResult;
  setCookie(params:{node?:BrowserNode;name:string;value:string;maxAge?:number}):BrowserCookieResult;
  clearCookies(params:{node?:BrowserNode;url:string}):null;
  removeLocalStorage(params:{node?:BrowserNode;origin:string;key:string}):null;
  exportWebSession(params?:{node?:BrowserNode}):WebSessionSnapshot;
  importWebSession(params:{node?:BrowserNode;snapshot:WebSessionSnapshot | Record<string, unknown>}):null;
  exportBrowserPlaces(params?:{node?:BrowserNode}):BrowserPlacesSnapshot;
  setProxy(params:{node?:BrowserNode;proxy:BrowserProxy}):null;
  clearProxy(params?:{node?:BrowserNode}):null;
  executeAction(params:{node?:BrowserNode;commandType:string;params?:Record<string,unknown>;waitMs?:number}):BrowserCommand;
  clickPoint(params:{node?:BrowserNode;request:Record<string,unknown>}):BrowserActionResult;
  hoverPoint(params:{node?:BrowserNode;request:Record<string,unknown>}):BrowserHoverResult;
  wheel(params:{node?:BrowserNode;request:Record<string,unknown>}):BrowserWheelResult;
  locateElement(params:{node?:BrowserNode;query:Record<string,unknown>}):BrowserElementLocation;
  captureFollowContext(params?:{node?:BrowserNode}):BrowserFollowContext;
  restoreFollowContext(params:{node?:BrowserNode;source:BrowserFollowContext}):BrowserActionResult;
  ensureLoopbackPage(params:{node?:BrowserNode;url:string}):BrowserLoopbackPageResult;
  prepareChallengePageContext(params?:{node?:BrowserNode;pageMode?:string;url?:string}):BrowserChallengePageContextResult;
  prepareTurnstile(params:{node?:BrowserNode;siteKey:string}):null;
  solveTurnstile(params?:{node?:BrowserNode;request?:Record<string,unknown>}):BrowserTurnstileResult;
  prepareRecaptchaV2(params:{node?:BrowserNode;siteKey:string}):BrowserRecaptchaPrepareResult;
  getRecaptchaToken(params?:{node?:BrowserNode}):BrowserRecaptchaTokenResult;
  clickRecaptchaCheckbox(params?:{node?:BrowserNode}):BrowserRecaptchaCheckboxResult;
  captureRecaptchaGrid(params?:{node?:BrowserNode}):BrowserRecaptchaGridChallenge;
  clickRecaptchaGridCells(params:{node?:BrowserNode;challenge:BrowserRecaptchaGridChallenge|Record<string,unknown>;cells:number[];clickVerify?:boolean;dynamic?:boolean}):BrowserRecaptchaGridClickResult;
  reloadRecaptchaGrid(params:{node?:BrowserNode;challenge:BrowserRecaptchaGridChallenge|Record<string,unknown>}):BrowserRecaptchaGridClickResult;
  solveRecaptchaV2(params:Record<string,unknown>):BrowserRecaptchaV2ChallengeResult;
  getHcaptchaToken(params?:{node?:BrowserNode}):HcaptchaTokenState;
  hcaptchaStatus(params?:{node?:BrowserNode}):HcaptchaStatus;
  captureHcaptchaChallenge(params?:{node?:BrowserNode}):HcaptchaChallenge;
  refreshHcaptchaChallenge(params:{node?:BrowserNode;challengeId:string}):{refreshed:boolean};
  solveHcaptcha(params:Record<string,unknown>):CaptchaChallengeResult;
  inspectHcaptcha(params:Record<string,unknown>):{result:CaptchaChallengeResult;challenge:HcaptchaChallenge};
  waitControlNodeReady(params?:{node?:BrowserNode}):null;
  evalMainWorld(params: {
    node?: Record<string, unknown>;
    request: {
      targetId?: string;
      script: string;
      args?: unknown;
      preloadCapture?: { captureId: string; resourceId: string };
    };
  }): { targetId: string; value: unknown };
  frames: {
    inspect(params: { node?: BrowserNode | Record<string, unknown>; request: Record<string, unknown> }): BrowserFrameInspectionResult;
    click(params: { node?: BrowserNode | Record<string, unknown>; request: Record<string, unknown> }): BrowserFrameClickResult;
    query(params: {
      node?: Record<string, unknown>;
      request: {
        targetId: string;
        rootSelector?: string;
        selectors?: string[];
        mediaSelectors?: string[];
        includeResources?: boolean;
      };
    }): {
      targetId: string;
      found: boolean;
      url: string;
      baseUri: string;
      rect?: { x: number; y: number; width: number; height: number };
      text: string;
      selectorCounts: Record<string, number>;
      selectorTexts: Record<string, string>;
      media: Array<{ role: string; selector?: string; uri: string }>;
      resourceUrls?: string[];
    };
    screenshot(params: {
      node?: Record<string, unknown>;
      request: {
        targetId: string;
        selector?: string;
        x?: number;
        y?: number;
        width?: number;
        height?: number;
      };
    }): {
      targetId: string;
      format: string;
      data: string;
      width: number;
      height: number;
      bytes: number;
    };
    fetch(params: {
      node?: Record<string, unknown>;
      request: {
        targetId: string;
        url: string;
        credentials?: 'include' | 'same-origin' | 'omit';
      };
    }): {
      targetId: string;
      url: string;
      status: number;
      ok: boolean;
      contentType: string;
    };

  };
  networkCapture: {
    start(params: {
      node?: Record<string, unknown>;
      request: {
        rules: Array<{
          hostContains?: string;
          pathContains?: string;
          pathSuffixes?: string[];
          mimeTypes?: string[];
        }>;
        maxResources?: number;
        maxTotalBytes?: number;
      };
    }): { captureId: string };
    list(params: {
      node?: Record<string, unknown>;
      request: {
        captureId: string;
        stop?: boolean;
      };
    }): {
      captureId: string;
      active: boolean;
      error?: string;
      resources: Array<{
        resourceId: string;
        requestId: string;
        contextId: string;
        url: string;
        method: string;
        status: number;
        completed: boolean;
        mimeType: string;
        bytes: number;
      }>;
      failedUrls?: string[];
    };
    readChunk(params: {
      node?: Record<string, unknown>;
      request: {
        captureId: string;
        resourceId: string;
        offset: number;
        limit?: number;
      };
    }): {
      captureId: string;
      resourceId: string;
      offset: number;
      nextOffset: number;
      totalBytes: number;
      done: boolean;
      data: string;
    };
    release(params: { node?: Record<string, unknown>; captureId: string }): { released: boolean };
  };
  /** Executes a script in the browser page main world. Allowed for administrator global plugins or verified official-source plugins; rejected with FORBIDDEN for untrusted user plugins. */
  addons: {
    call(params: { node?: BrowserNode; action: string; types?: string[]; includeBuiltins?: boolean; addonId?: string; enabled?: boolean }): BrowserAddonInfo[] | BrowserAddonInfo;
  };
}
export type BrowserSessionContext = { identity:Record<string,unknown>;
  environment:Record<string,unknown>;
  environmentPolicy:Record<string,unknown> };
export interface ControlNodesCapability {
  acquire(params:{request:Record<string,unknown>&{kernel?:KernelKind}}):ControlNode;
  release(params:{node:{id:string}&Partial<ControlNode>}):null;
  releaseScope(params:{scopeId:string}):{released:number};
  initBrowser(params:{request:Record<string,unknown>&{kernel?:KernelKind}}):{node:ControlNode;session:BrowserSessionContext};
  initBrowserProtocol(params:{request:Record<string,unknown>&{kernel?:KernelKind}}):{node:ControlNode;session:BrowserSessionContext;webSessionKey:string;persistenceMode:string;snapshot:WebSessionSnapshot};
  initProtocol(params:{request:Record<string,unknown>&{kernel?:KernelKind}}):{webSessionKey:string;persistenceMode:string;hadSavedState:boolean;snapshot:WebSessionSnapshot};
  borrowBrowserForProtocol(params?:{kernel?:KernelKind}):ControlNode;
  finalizeProtocol(params?:Record<string,unknown>):null;
  releaseBrowser(params?:{node?:BrowserNode}):{released:boolean};
  recaptchaReady(params?:{profile?:Record<string,unknown>}):{ready:boolean};
  recognizeRecaptchaGrid(params:{profile?:Record<string,unknown>;request:Record<string,unknown>}):RecaptchaGridResult;
  recognizeRecaptchaGridBatch(params:{profile?:Record<string,unknown>;requests:Record<string,unknown>[]}):{durationMs:number;results:Array<{index:number;result?:RecaptchaGridResult;error?:string}>};
}
export interface AccountPoolCapability {
  listCloudflareDomains(params?: Record<string, unknown>): { domains: string[] };
  deleteOutlookWithAliases(params: { accountId: string }): { deleted: boolean; deletedAliases: number };
  resolvePool(params?: Record<string, unknown>): ResolvePoolResult;
  listAccounts(params?: Record<string, unknown>): Account[];
  listOutlookAccounts(params?: Record<string, unknown>): OutlookAccount[];
  listGroups(params?: Record<string, unknown>): AccountGroup[];
  claimAccount(params?: Record<string, unknown>): null;
  releaseTaskAccounts(params?: Record<string, unknown>): null;
  setStatus(params?: Record<string, unknown>): null;
  setPluginData(params?: { account?: AccountRef; pluginId?: string; values?: Record<string, string>; preserveProxyBinding?: boolean } & Record<string, unknown>): null;
  touchAccount(params?: Record<string, unknown>): null;
  findGoogleByEmail(params?: Record<string, unknown>): { account: GoogleAccount; found: boolean };
  upsertGoogle(params?: Record<string, unknown>): GoogleAccount;
  saveUMGC(params?: Record<string, unknown>): UMGCAccount;
  findUMGC(params?: Record<string, unknown>): { account: UMGCAccount; found: boolean };
  listOAuthClients(params?: Record<string, unknown>): OAuthClient[];
  findOAuthClient(params?: Record<string, unknown>): { client: OAuthClient; found: boolean };
  incrementOAuthClientAuthorizedCount(params: { clientId: string }): null;
  listICloudReceivers(params?: Record<string, unknown>): ICloudMailReceiver[];
  createOutlookAlias(params?: Record<string, unknown>): OutlookAliasAccount;
  outlookAliasParentCandidates(params: { maxAliasCount: number; generatedBefore: number }): { ids: string[] };
  outlookAliasCount(params: { accountId: string }): { count: number };
  markOutlookAliasRoundCompleted(params: { accountId: string; generatedAt: number }): null;
  updateOutlookRecovery(params?: Record<string, unknown>): null;
  outlookRecoveryEmail(params: { accountId: string }): { recoveryEmail: string };
  updateOutlookToken(params: { ref?: { pool: string; id: string }; account?: { pool: string; id: string }; refreshToken: string }): { updated: boolean };
  recordProfileLaunch(params?: Record<string, unknown>): ProfileMeta;
}
export interface MailCapability {
  listMessages(params?: Record<string, unknown>): MailMessage[];
  getMessage(params?: Record<string, unknown>): { message: MailMessage; found: boolean };
}
export interface SmsCapability {
  enabled(params?: Record<string, unknown>): { enabled: boolean };
  acquirePhone(params?: Record<string, unknown>): SMSPhoneLease;
  waitCode(params?: Record<string, unknown>): SMSCodeResult;
  prepareAdditionalCode(params?: Record<string, unknown>): null;
  reportUsage(params?: Record<string, unknown>): null;
}
export interface TotpCapability {
  generate(params?: Record<string, unknown>): TOTPCode;
}
export interface CaptchaVlmCapability {
  availableFor(params?: Record<string, unknown>): { available: boolean };
  configurationError(params?: Record<string, unknown>): { configured: boolean; error: string };
  recognizeHcaptcha(params?: Record<string, unknown>): HcaptchaRecognitionResult;
  recognizeRecaptchaGrid(params?: Record<string, unknown>): RecaptchaGridResult;
}
export interface WebSessionCapability {
  acquire(params?: Record<string, unknown>): { acquired: boolean; leaseId: string } | { released: boolean };
  tryAcquire(params?: Record<string, unknown>): { acquired: boolean; leaseId: string } | { released: boolean };
  prepare(params?: Record<string, unknown>): WebSessionSnapshot;
  load(params?: Record<string, unknown>): { snapshot: WebSessionSnapshot; found: boolean };
  save(params: { key: string; snapshot: WebSessionSnapshot | Record<string, unknown> }): null;
  saveWithRemovedSites(params: { key: string; snapshot: WebSessionSnapshot | Record<string, unknown>; removedSites: string[] }): null;
  create(params: { key: string; snapshot: WebSessionSnapshot | Record<string, unknown> }): null;
  exists(params?: Record<string, unknown>): { exists: boolean };
  syncIdentity(params?: Record<string, unknown>): null;
  delete(params?: Record<string, unknown>): null;
}
export interface DocumentsCapability {
  get(params?: Record<string, unknown>): DocumentGetResult;
  list(params?: Record<string, unknown>): PluginDocument[];
  put(params?: Record<string, unknown>): PluginDocument;
  delete(params?: Record<string, unknown>): DocumentDeleteResult;
  deleteWithTask(params: DocumentDeleteWithTaskParams): DocumentDeleteResult;
  replaceAndClearTaskProfile(params: DocumentReplaceAndClearTaskProfileParams): DocumentReplaceResult;
}
export type PersistentDataUpdateParams = {
  set?: Record<string, unknown>;
  delete?: string[];
  append?: {
    key: string;
    field: string;
    items: unknown[];
    set?: Record<string, unknown>;
  };
};
export interface PersistentDataCapability {
  get(params?: Record<string, unknown>): Record<string, unknown>;
  update(params?: PersistentDataUpdateParams): Record<string, unknown>;
}
export interface RuntimeCapability {
  log(params?: Record<string, unknown>): null;
  logEvent(params?: Record<string, unknown>): null;
  exportLine(params?: Record<string, unknown>): null;
  reportIssue(params?: Record<string, unknown>): null;
  setRunAccount(params?: Record<string, unknown>): null;
  setRunProxy(params: { binding: BrowserProxy }): null;
  setLastProxy(params: { binding: BrowserProxy; explicit?: boolean }): null;
  setPhoneVerification(params?: Record<string, unknown>): null;
  addSummaryCounter(params?: Record<string, unknown>): null;
  saveDebugArtifact(params: { name: string; extension: string; payloadBase64: string }): { fileName: string; scopeId: string; url: string };
  patchModuleSettings(params: { set?: Record<string, unknown>; delete?: string[]; fillIfEmpty?: Record<string, unknown>[] }): Record<string, unknown>;
  waitSignal(params?: Record<string, unknown>): TaskRuntimeSignal;
  stateGet(params?: Record<string, unknown>): RuntimeStateGetResult;
  stateSet(params?: Record<string, unknown>): null;
  stepOutputGet(params?: Record<string, unknown>): Record<string, unknown> | null;
  claimRunIndex(params: { key: string; limit: number; peek?: boolean }): number;
  now(params?: { timezone?: string }): { unixMs: number; timezone?: string; offsetMinutes?: number; zoneName?: string };
  sleep(params: { ms: number } | { durationMs: number }): { sleptMs: number };
  readAsset(params: { path: string; encoding?: 'base64' | 'utf8'; offset?: number; limit?: number; outputMode?: 'base64' | 'utf8' | 'blob' }): {
    path: string;
    encoding?: string;
    data?: string;
    blobId?: string;
    size: number;
    totalSize: number;
    sha256: string;
    offset: number;
    eof: boolean;
  };
}
export interface TasksCapability {
  listGroups(params?: Record<string, unknown>): TaskGroup[];
  createGroup(params?: Record<string, unknown>): TaskGroup;
  createTask(params?: Record<string, unknown>): TaskRecord;
  getTask(params?: Record<string, unknown>): TaskRecord;
  updateTask(params?: Record<string, unknown>): TaskRecord;
  deleteTask(params?: Record<string, unknown>): { deleted: boolean };
  startTask(params: { id: string; options: TaskStartOptions }): TaskRecord;
  stopTask(params?: Record<string, unknown>): TaskRecord;
  forceStopTask(params?: Record<string, unknown>): TaskRecord;
  snapshot(params?: Record<string, unknown>): TaskSnapshot;
  runtimeLogs(params?: Record<string, unknown>): TaskRuntimeLogView;
}
export interface StateCapability {
  get(params?: Record<string, unknown>): StateGetResult;
  set(params?: Record<string, unknown>): null;
  delete(params?: Record<string, unknown>): DocumentDeleteResult;
  cas(params?: Record<string, unknown>): StateCASResult;
  lock(params?: Record<string, unknown>): StateLockResult;
  unlock(params?: Record<string, unknown>): null;
}
export interface EmulatorCapability {
  listAgents(params?: Record<string, unknown>): EmulatorAgentInfo[];
  listReadyAgents(params?: Record<string, unknown>): EmulatorAgentInfo[];
  listInstances(params?: Record<string, unknown>): EmulatorAgentInstanceView[];
  manageInstance(params?: Record<string, unknown>): EmulatorManageResult;
  acquire(params?: Record<string, unknown>): EmulatorNode;
  release(params?: Record<string, unknown>): null;
  releaseScope(params?: Record<string, unknown>): { released: number };
  executeAction(params?: Record<string, unknown>): Record<string, unknown>;
  dumpUI(params?: Record<string, unknown>): EmulatorDumpUIResult;
  queryNodes(params?: Record<string, unknown>): EmulatorUINode[];
  waitNode(params?: Record<string, unknown>): EmulatorUINode;
  waitAny(params?: Record<string, unknown>): EmulatorWaitAnyResult;
  clickNode(params?: Record<string, unknown>): EmulatorUINode;
  fillNode(params?: Record<string, unknown>): EmulatorUINode;
  scrollToNode(params?: Record<string, unknown>): EmulatorUINode;
  screenshot(params?: Record<string, unknown>): EmulatorScreenshotResult;
  tap(params?: Record<string, unknown>): null;
  swipe(params?: Record<string, unknown>): null;
  keyEvent(params?: Record<string, unknown>): null;
  inputText(params?: Record<string, unknown>): null;
  launchApp(params?: Record<string, unknown>): null;
  stopApp(params?: Record<string, unknown>): null;
  installAPK(params?: Record<string, unknown>): null;
  hasPackage(params?: Record<string, unknown>): { hasPackage: boolean };
  currentForeground(params?: Record<string, unknown>): EmulatorForegroundResult;
  pushFile(params?: Record<string, unknown>): null;
  pullFile(params?: Record<string, unknown>): { contentBase64: string };
  shell(params?: Record<string, unknown>): { output: string };
  setProxy(params: { node: Partial<EmulatorNode> & Record<string, unknown>; binding: BrowserProxy; mode?: string }): EmulatorNode;
  clearProxy(params?: Record<string, unknown>): EmulatorNode;
  probeNetwork(params?: Record<string, unknown>): { result: string };
}
export interface NexbrowserCapability {
  ensureIdentity(params?: Record<string, unknown>): NexbrowserAccount;
  prepareAccount(params?: Record<string, unknown>): NexbrowserAccount;
  syncEntitlement(params?: Record<string, unknown>): NexbrowserEntitlementResult;
  extract(params?: Record<string, unknown>): NexbrowserExtractResult;
}
export interface WhatsappCapability {
  health(params?: Record<string, unknown>): WhatsappWorkflowResponse;
  probePhoneSMS(params?: Record<string, unknown>): WhatsappWorkflowResponse;
  startRegistration(params?: Record<string, unknown>): WhatsappWorkflowResponse;
  submitRegistrationOTP(params?: Record<string, unknown>): WhatsappWorkflowResponse;
  checkLoginState(params?: Record<string, unknown>): WhatsappWorkflowResponse;
}
export interface FsCapability {
  mkdir(params: { path: string }): { path: string; created: boolean };
  writeFile(params: { path: string; data?: string; dataBase64?: string; createParents?: boolean; atomic?: boolean }): { path: string; bytesWritten: number; sha256: string };
  appendFile(params: { path: string; data?: string; dataBase64?: string; createParents?: boolean }): { path: string; bytesWritten: number };
  stat(params: { path: string }): { path: string; exists: boolean; isDir: boolean; size: number; modTimeUnixMs: number };
}
export interface CryptoCapability {
  randomBytes(params: { size: number; encoding?: 'base64' | 'hex' }): { data: string; encoding: string; size: number };
  hash(params: { algorithm?: 'sha256' | 'sha384' | 'sha512' | 'sha1' | 'md5'; data?: string; dataBase64?: string; dataHex?: string; encoding?: string; inputEncoding?: string; outputEncoding?: 'hex' | 'base64' }): { algorithm: string; digest: string; encoding: string };
  hmac(params: { algorithm?: 'sha256' | 'sha384' | 'sha512' | 'sha1' | 'md5'; key?: string; keyBase64?: string; keyHex?: string; keyEncoding?: string; data?: string; dataBase64?: string; dataHex?: string; inputEncoding?: string; outputEncoding?: 'hex' | 'base64' }): { algorithm: string; digest: string; encoding: string };
  generateKeyPair(params: { algorithm?: 'ed25519' | 'ecdsa' | 'ecdsa-p256' | 'p256' | 'rsa'; modulusLength?: number }): { algorithm: string; publicKeyPem: string; privateKeyPem: string };
  rsaEncrypt(params: { publicKeyPem: string; padding?: 'pkcs1v15' | 'oaep-sha256' | 'oaep-sha1'; data?: string; dataBase64?: string; dataHex?: string; inputEncoding?: string; outputEncoding?: 'base64' | 'hex' }): { ciphertext: string; encoding: string };
  sign(params: { algorithm?: string; privateKeyPem: string; data?: string; dataBase64?: string; dataHex?: string; inputEncoding?: string; outputEncoding?: 'base64' | 'hex' }): { signature: string; encoding: string; algorithm: string };
  verify(params: { algorithm?: string; publicKeyPem: string; signature: string; signatureEncoding?: 'base64' | 'hex'; data?: string; dataBase64?: string; dataHex?: string; inputEncoding?: string }): { valid: boolean };
  aesGcm(params: Record<string, unknown>): CryptoAesGcmEncryptResult | CryptoAesGcmDecryptResult;
}
export interface CompressCapability {
  compress(params: { algorithm?: 'gzip' | 'zlib' | 'deflate'; data?: string; dataBase64?: string; inputBlobId?: string; outputMode?: 'base64' | 'blob'; level?: number }): { dataBase64?: string; blobId?: string; size: number; rawSize: number; sha256: string; algorithm: string };
  decompress(params: { algorithm: 'gzip' | 'xz' | 'zlib' | 'deflate'; dataBase64?: string; inputBlobId?: string; maxBytes?: number; outputFormat?: 'raw' | 'gzip'; outputMode?: 'base64' | 'blob'; offset?: number; limit?: number }): { dataBase64?: string; blobId?: string; size?: number; totalSize: number; rawSize: number; sha256?: string; offset: number; length?: number; eof: boolean };
}
export interface BlobCapability {
  read(params: { blobId: string; offset?: number; limit?: number; encoding?: 'base64' | 'hex' | 'utf8' }): { blobId: string; size: number; sha256: string; contentType: string; offset: number; length: number; eof: boolean; encoding: string; data: string };
  info(params: { blobId: string }): { blobId: string; size: number; sha256: string; contentType: string };
  delete(params: { blobId: string }): { deleted: boolean };
}
export interface HtmlCapability {
  parse(params: { html: string; baseUrl?: string }): { title: string; text: string; links: Array<{ text: string; href: string }>; meta: Array<Record<string, string>>; forms: Array<Record<string, unknown>> };
  query(params: { html: string; selector: string; limit?: number }): { count: number; elements: Array<{ tag: string; id: string; classes: string[]; attrs: Record<string, string>; text: string; html: string }> };
  extractForms(params: { html: string; baseUrl?: string }): { forms: Array<Record<string, unknown>> };
}
export interface DomainCapability {
  publicSuffix(params: { domain?: string; host?: string; url?: string }): { host: string; publicSuffix: string; icann: boolean };
  effectiveTLDPlusOne(params: { domain?: string; host?: string; url?: string }): { host: string; effectiveTLDPlusOne: string };
}
export interface SandboxCapability {
  eval(params: { scripts?: string[]; script?: string; globals?: Record<string, unknown>; timeoutMs?: number }): { result: unknown };
}

export type AMCapabilities = {
  readonly http: HttpCapability;
  readonly protocol: ProtocolCapability;
  readonly proxy: ProxyCapability;
  readonly browser: BrowserCapability;
  readonly controlNodes: ControlNodesCapability;
  readonly accountPool: AccountPoolCapability;
  readonly mail: MailCapability;
  readonly sms: SmsCapability;
  readonly totp: TotpCapability;
  readonly captchaVlm: CaptchaVlmCapability;
  readonly webSession: WebSessionCapability;
  readonly documents: DocumentsCapability;
  readonly persistentData: PersistentDataCapability;
  readonly runtime: RuntimeCapability;
  readonly tasks: TasksCapability;
  readonly state: StateCapability;
  readonly emulator: EmulatorCapability;
  readonly nexbrowser: NexbrowserCapability;
  readonly whatsapp: WhatsappCapability;
  readonly fs: FsCapability;
  readonly crypto: CryptoCapability;
  readonly compress: CompressCapability;
  readonly blob: BlobCapability;
  readonly html: HtmlCapability;
  readonly domain: DomainCapability;
  readonly sandbox: SandboxCapability;
  call(capability: string, params?: unknown): unknown;
  log: { info(message: string, fields?: unknown): unknown; warn(message: string, fields?: unknown): unknown; error(message: string, fields?: unknown): unknown };
};
declare global {
  const am: Readonly<AMCapabilities>;
  var plugin: PluginDefinition;
  function atob(data: string): string;
  function btoa(data: string): string;
  class TextEncoder {
    readonly encoding: string;
    encode(input?: string): Uint8Array;
    encodeInto(source: string, destination: Uint8Array): { read: number; written: number };
  }
  class TextDecoder {
    readonly encoding: string;
    readonly fatal: boolean;
    readonly ignoreBOM: boolean;
    constructor(label?: string, options?: { fatal?: boolean; ignoreBOM?: boolean });
    decode(input?: ArrayBuffer | ArrayBufferView): string;
  }
  class URLSearchParams {
    readonly size: number;
    constructor(init?: string | URLSearchParams | string[][] | Record<string, string>);
    append(name: string, value: string): void;
    delete(name: string, value?: string): void;
    get(name: string): string | null;
    getAll(name: string): string[];
    has(name: string, value?: string): boolean;
    set(name: string, value: string): void;
    sort(): void;
    toString(): string;
    entries(): IterableIterator<[string, string]>;
    keys(): IterableIterator<string>;
    values(): IterableIterator<string>;
    forEach(callbackfn: (value: string, key: string, parent: URLSearchParams) => void, thisArg?: unknown): void;
    [Symbol.iterator](): IterableIterator<[string, string]>;
  }
  class URL {
    href: string;
    readonly origin: string;
    protocol: string;
    username: string;
    password: string;
    host: string;
    hostname: string;
    port: string;
    pathname: string;
    search: string;
    readonly searchParams: URLSearchParams;
    hash: string;
    constructor(url: string, base?: string | URL);
    toString(): string;
    toJSON(): string;
  }
}
export {};
