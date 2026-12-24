/** Unified AutoManager plugin SDK types. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type NodeOutcome = { status: string; signal?: string; resultCode?: string; resultMessage?: string; data?: Record<string, unknown> };
export type NodeOutcomeSpec = { signal: string; label?: string; description?: string; resultCodes?: string[]; outputFields?: string[] };
export type FlowNodeRefMissingPolicy = 'fail' | 'skip';
export type TaskFlowNodeRef = { id: string; handler?: string; nodeId?: string; nodeRef?: string; inputMapping?: Record<string, string>; outputPrefix?: string; onMissing?: FlowNodeRefMissingPolicy; missingSignal?: string };
export type TaskNodeRegistration = { taskType?: string; id: string; name: string; group?: string; handler?: string; capabilities?: string[]; observations?: unknown[]; dataContract?: unknown; exported?: boolean; publicId?: string; description?: string; inputFields?: string[]; outcomes?: NodeOutcomeSpec[] };
export type RuntimeRequirements = { capabilities?: string[]; accountPool?: boolean; platformAccount?: boolean; workspaceInvite?: boolean; browser?: boolean; emulator?: boolean; recaptchaSolver?: boolean; recaptchaGPUOnly?: boolean; hcaptchaSolver?: boolean; mail?: boolean; sms?: boolean; captchaVlm?: boolean; proxy?: boolean; protocol?: boolean; webSession?: boolean; nexbrowser?: boolean; whatsapp?: boolean; controlNodes?: boolean };
export type AccountFieldDefinition = { pool?: string; pools?: string[]; pluginId?: string; key: string; label: string; qualifiedLabel?: string; group?: string; type?: string; defaultValue?: string; defaultVisible?: boolean; valueLabels?: Record<string, string>; valueOrder?: string[]; display?: unknown; hasMerge?: boolean };
export type TaskTypeDefinition = { id: string; name?: string; label?: string; description?: string; accountPluginId?: string; accountPluginPools?: string[]; persistenceNamespace?: string; runtimePolicy?: unknown; observations?: unknown[]; accountPluginFields?: AccountFieldDefinition[]; configSchema?: unknown };
export type FlowTransition = { from: string; to?: string; signal?: string; resultCode?: string; intent?: string; skipNodeIds?: string[]; resetNodeIds?: string[]; endFlow?: boolean; failFlow?: boolean };
export type FlowExecutionRange = { id?: string; label?: string; nodeIds?: string[]; segments?: unknown[]; start?: string; end?: string };
export type WorkflowExecutionKind = 'browser' | 'protocol' | 'api' | 'emulator';
export type WorkflowDefinition = { id: string; moduleId?: string; name?: string; label?: string; executionKind?: WorkflowExecutionKind | string; adminOnly?: boolean; webSessionPersistenceModes?: string[]; defaultWebSessionPersistenceMode?: string; nodes?: TaskFlowNodeRef[]; lifecycle?: unknown; transitions?: FlowTransition[] | Record<string, Record<string, unknown>>; executionRanges?: FlowExecutionRange[]; runtimePolicy?: unknown; runtimeRequirements?: RuntimeRequirements; settingsSchema?: unknown[]; runtimeActions?: unknown[]; runStatistics?: unknown[]; runSummary?: unknown; runInfo?: unknown[]; runPolicy?: unknown };
export type ModuleDefinition = { id: string; name: string; description?: string; type?: string; typeDefinition?: TaskTypeDefinition; defaultWorkflow?: string; workflows?: (WorkflowDefinition | Record<string, unknown>)[]; taskTypes?: TaskTypeDefinition[] };
export type WorkbenchHostSlot = { kind: 'accountPool'; pool: string; placement: 'below' | 'above' };
export type WorkbenchPageDescriptor = { id: string; label: string; entry: string; hostSlot?: WorkbenchHostSlot };
export type WorkbenchDescriptor = { title: string; icon?: string; pages: WorkbenchPageDescriptor[] };
export type Manifest = { schemaVersion: 1; id: string; name: string; version: string; description: string; runtime: 'js'; entry: string; audience?: 'all' | 'admin_only'; capabilities?: string[]; assets?: string[]; workbench?: WorkbenchDescriptor; hooks?: { tickIntervalSeconds?: number; onTaskFinished?: boolean } };
export type TickResult = { sleep?: boolean };
export type PluginDefinition = { describe(): DescribeResponse; executeNode?(request: NodeRequest): NodeOutcome; action?(request: ActionRequest): unknown; defaultConfig?(request: unknown): unknown; normalizeConfig?(request: unknown): unknown; validateConfig?(request: unknown): unknown; settingConfigValues?(request: unknown): unknown; runtimeRequirements?(request: unknown): unknown; settingOptions?(request: unknown): unknown; preflightBatchAccounts?(request: unknown): unknown; classifyBatchResume?(request: unknown): unknown; classifyFailureSnapshot?(request: unknown): unknown; resetTaskState?(request: unknown): unknown; mergeAccountField?(request: unknown): unknown; onTick?(request: ActionRequest): TickResult | void | Promise<TickResult | void>; onTaskFinished?(request: ActionRequest): unknown };
export type DescribeResponse = { taskTypes?: TaskTypeDefinition[]; modules?: ModuleDefinition[]; workflows?: WorkflowDefinition[]; nodes?: TaskNodeRegistration[]; accountFields?: AccountFieldDefinition[]; metadata?: Record<string, unknown>; workbench?: WorkbenchDescriptor };
export type NodeRequest = { task?: unknown; nodeId?: string; definitionNodeId?: string; handler?: string; input?: Record<string, unknown>; stepOutputs?: Record<string, unknown>; batchAccount?: unknown; parentTaskId?: string; executionId?: string; workerId?: string; runGeneration?: number; runIndex?: number };
export type ActionRequest = { action: string; payload?: unknown; task?: Record<string, unknown> };

export interface HttpCapability {
  request(params?: {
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
export interface ProtocolCapability {
  open(params?: Record<string, unknown>): unknown;
  request(params?: Record<string, unknown>): unknown;
  snapshot(params?: Record<string, unknown>): unknown;
  replaceWebSession(params?: Record<string, unknown>): unknown;
  close(params?: Record<string, unknown>): unknown;
}
export interface ProxyCapability {
  resolveBrowser(params?: Record<string, unknown>): unknown;
  releaseTask(params?: Record<string, unknown>): unknown;
  releaseLease(params?: Record<string, unknown>): unknown;
  reportResult(params?: Record<string, unknown>): unknown;
  cooldownExit(params?: Record<string, unknown>): unknown;
  listCandidates(params?: Record<string, unknown>): unknown;
  switchWorker(params?: Record<string, unknown>): unknown;
  resolveEphemeralResin(params?: Record<string, unknown>): unknown;
  listResinCountries(params?: Record<string, unknown>): unknown;
  listResinSubscriptions(params?: Record<string, unknown>): unknown;
}
export interface BrowserEnvironmentDiagnostics {
  url: string;
  browserName?: string;
  browserVersion?: string;
  browserProject?: string;
  browserBinarySha256?: string;
  browserBinaryPath?: string;
  runtimeSource?: string;
  runtimeArch?: string;
  agentSource?: string;
  agentArch?: string;
  agentTransport?: string;
  userAgent?: string;
  platform?: string;
  oscpu?: string;
  language?: string;
  languages?: string[];
  timezone?: string;
  hardwareConcurrency?: number;
  deviceMemory?: number;
  screenWidth?: number;
  screenHeight?: number;
  viewportWidth?: number;
  viewportHeight?: number;
  devicePixelRatio?: number;
  colorDepth?: number;
  webdriver: boolean;
  webglVendor?: string;
  webglRenderer?: string;
  webglVersion?: string;
  availableFonts?: string[];
  runtimeError?: string;
}
export interface BrowserFollowContext {
  sourceTabId: string;
  beforeUrl: string;
}
export interface BrowserLoopbackPageResult {
  url?: string;
  origin?: string;
  opened?: boolean;
  address?: string;
  status?: string;
}
export interface BrowserChallengePageContextResult {
  pageMode: string;
  requestedUrl: string;
  currentUrl: string;
  origin: string;
  status: string;
}
export interface BrowserRecaptchaPrepareResult {
  url?: string;
  status?: string;
  apiLoadAttempt?: number;
}
export interface BrowserRecaptchaTokenResult {
  url?: string;
  token?: string;
  tokenLength?: number;
  frameCount?: number;
  challengeFrameCount?: number;
  selector?: string;
}
export interface BrowserRecaptchaActionTiming {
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
}
export interface BrowserRecaptchaCheckboxResult {
  url?: string;
  frameUrl?: string;
  state?: string;
  clicked?: boolean;
  frameCount?: number;
  timing?: BrowserRecaptchaActionTiming;
}
export interface BrowserRecaptchaGridChallenge {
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
}
export interface BrowserRecaptchaGridClickResult {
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
}
export interface HcaptchaTokenState {
  url: string;
  token: string;
  checked: boolean;
  present: boolean;
  challengeVisible: boolean;
}
export interface HcaptchaChallenge {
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
  imageWidth: number;
  imageHeight: number;
  rect: { x: number; y: number; width: number; height: number };
  submitLabel: string;
  crumbs: number;
  currentCrumb: number;
  errorText?: string;
  refresh?: { x: number; y: number };
  dynamic: boolean;
  frames?: string[];
  frameTimesMs?: number[];
}
export interface BrowserBookmark {
  guid: string;
  parentGuid: string;
  type: number;
  index: number;
  title?: string;
  url?: string;
  dateAdded: number;
  lastModified: number;
}
export interface BrowserHistoryEntry {
  id: string;
  url: string;
  title?: string;
  visitTime: number;
  visitType: number;
}
export interface BrowserPlacesSnapshot {
  bookmarks?: BrowserBookmark[];
  history?: BrowserHistoryEntry[];
}
export interface BrowserElementResult {
  url: string;
  tagName: string;
  id: string;
  name: string;
  text: string;
  value: string;
  valueLength: number;
}
export interface BrowserActionResult {
  url: string;
  title: string;
  status: string;
  followedContext: boolean;
}
export interface BrowserClickRequest {
  selector?: string;
  text?: string;
  pattern?: string;
  method?: 'dom' | 'native' | 'human' | 'vnc' | string;
}
export interface BrowserCapability {
  openURL(params?: Record<string, unknown>): unknown;
  openURLNoWait(params?: Record<string, unknown>): unknown;
  goBack(params?: Record<string, unknown>): unknown;
  click(params?: Record<string, unknown>): unknown;
  clickAndFollow(params: { node?: Record<string, unknown>; request: BrowserClickRequest; timeoutMs?: number }): BrowserActionResult;
  captureFollowContext(params?: { node?: Record<string, unknown> }): BrowserFollowContext;
  restoreFollowContext(params: { node?: Record<string, unknown>; source: BrowserFollowContext }): BrowserActionResult;
  fill(params?: Record<string, unknown>): unknown;
  append(params?: Record<string, unknown>): unknown;
  fillFirst(params?: Record<string, unknown>): unknown;
  getElement(params?: Record<string, unknown>): unknown;
  queryElements(params?: Record<string, unknown>): unknown;
  fillCode(params?: Record<string, unknown>): unknown;
  selectOption(params?: Record<string, unknown>): unknown;
  submitForm(params?: Record<string, unknown>): unknown;
  getState(params?: Record<string, unknown>): unknown;
  getNetworkState(params?: Record<string, unknown>): unknown;
  getNetworkRequests(params?: Record<string, unknown>): unknown;
  getEnvironmentDiagnostics(params?: { node?: Record<string, unknown> }): BrowserEnvironmentDiagnostics;
  getHTML(params?: Record<string, unknown>): unknown;
  screenshot(params?: Record<string, unknown>): unknown;
  pageFetch(params?: Record<string, unknown>): unknown;
  fetchJSON(params?: Record<string, unknown>): unknown;
  setCookie(params?: Record<string, unknown>): unknown;
  clearCookies(params?: Record<string, unknown>): unknown;
  removeLocalStorage(params?: Record<string, unknown>): unknown;
  exportWebSession(params?: Record<string, unknown>): unknown;
  importWebSession(params?: Record<string, unknown>): unknown;
  exportBrowserPlaces(params?: { node?: Record<string, unknown> }): BrowserPlacesSnapshot;
  waitControlNodeReady(params?: { node?: Record<string, unknown> }): null;
  ensureLoopbackPage(params: { node?: Record<string, unknown>; url: string }): BrowserLoopbackPageResult;
  prepareChallengePageContext(params?: { node?: Record<string, unknown>; pageMode?: string; url?: string }): BrowserChallengePageContextResult;
  setProxy(params?: Record<string, unknown>): unknown;
  clearProxy(params?: Record<string, unknown>): unknown;
  executeAction(params?: Record<string, unknown>): unknown;
  clickPoint(params?: Record<string, unknown>): unknown;
  hoverPoint(params?: Record<string, unknown>): unknown;
  wheel(params?: Record<string, unknown>): unknown;
  locateElement(params?: Record<string, unknown>): unknown;
  prepareTurnstile(params: { node?: Record<string, unknown>; siteKey: string }): null;
  solveTurnstile(params?: Record<string, unknown>): unknown;
  prepareRecaptchaV2(params: { node?: Record<string, unknown>; siteKey: string }): BrowserRecaptchaPrepareResult;
  getRecaptchaToken(params?: { node?: Record<string, unknown> }): BrowserRecaptchaTokenResult;
  clickRecaptchaCheckbox(params?: { node?: Record<string, unknown> }): BrowserRecaptchaCheckboxResult;
  captureRecaptchaGrid(params?: { node?: Record<string, unknown> }): BrowserRecaptchaGridChallenge;
  clickRecaptchaGridCells(params: { node?: Record<string, unknown>; challenge: BrowserRecaptchaGridChallenge; cells: number[]; clickVerify?: boolean; dynamic?: boolean }): BrowserRecaptchaGridClickResult;
  reloadRecaptchaGrid(params: { node?: Record<string, unknown>; challenge: BrowserRecaptchaGridChallenge }): BrowserRecaptchaGridClickResult;
  solveRecaptchaV2(params?: Record<string, unknown>): unknown;
  getHcaptchaToken(params?: { node?: Record<string, unknown> }): HcaptchaTokenState;
  captureHcaptchaChallenge(params?: { node?: Record<string, unknown> }): HcaptchaChallenge;
  refreshHcaptchaChallenge(params: { node?: Record<string, unknown>; challengeId: string }): { refreshed: boolean };
  solveHcaptcha(params?: Record<string, unknown>): unknown;
  inspectHcaptcha(params?: Record<string, unknown>): unknown;
  frames: {
    inspect(params?: Record<string, unknown>): unknown;
    click(params?: Record<string, unknown>): unknown;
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
  evalMainWorld(params: {
    node?: Record<string, unknown>;
    request: {
      targetId?: string;
      script: string;
      args?: unknown;
      preloadCapture?: { captureId: string; resourceId: string };
    };
  }): { targetId: string; value: unknown };
  addons: {
    call(params?: Record<string, unknown>): unknown;
  };
}
export interface ControlNodesCapability {
  acquire(params?: Record<string, unknown>): unknown;
  release(params?: Record<string, unknown>): unknown;
  releaseScope(params?: Record<string, unknown>): unknown;
  initBrowser(params?: Record<string, unknown>): unknown;
  initBrowserProtocol(params?: Record<string, unknown>): unknown;
  initProtocol(params?: Record<string, unknown>): unknown;
  borrowBrowserForProtocol(params?: Record<string, unknown>): unknown;
  finalizeProtocol(params?: Record<string, unknown>): unknown;
  releaseBrowser(params?: Record<string, unknown>): unknown;
  recaptchaReady(params?: Record<string, unknown>): unknown;
  recognizeRecaptchaGrid(params?: Record<string, unknown>): unknown;
  recognizeRecaptchaGridBatch(params: { profile?: Record<string, unknown>; requests: Record<string, unknown>[] }): {
    durationMs: number;
    results: Array<{ index: number; result?: Record<string, unknown>; error?: string }>;
  };
}
export interface AccountPoolCapability {
  listCloudflareDomains(params?: Record<string, unknown>): { domains: string[] };
  deleteOutlookWithAliases(params: { accountId: string }): { deleted: boolean; deletedAliases: number };
  resolvePool(params?: Record<string, unknown>): unknown;
  listAccounts(params?: Record<string, unknown>): unknown;
  listOutlookAccounts(params?: Record<string, unknown>): unknown;
  listGroups(params?: Record<string, unknown>): unknown;
  claimAccount(params?: Record<string, unknown>): unknown;
  releaseTaskAccounts(params?: Record<string, unknown>): unknown;
  setStatus(params?: Record<string, unknown>): unknown;
  setPluginData(params?: Record<string, unknown>): unknown;
  touchAccount(params?: Record<string, unknown>): unknown;
  findGoogleByEmail(params?: Record<string, unknown>): unknown;
  upsertGoogle(params?: Record<string, unknown>): unknown;
  saveUMGC(params?: Record<string, unknown>): unknown;
  findUMGC(params?: Record<string, unknown>): unknown;
  listOAuthClients(params?: Record<string, unknown>): unknown;
  findOAuthClient(params?: Record<string, unknown>): unknown;
  incrementOAuthClientAuthorizedCount(params: { clientId: string }): null;
  listICloudReceivers(params?: Record<string, unknown>): unknown;
  createOutlookAlias(params?: Record<string, unknown>): unknown;
  outlookAliasParentCandidates(params: { maxAliasCount: number; generatedBefore: number }): { ids: string[] };
  outlookAliasCount(params: { accountId: string }): { count: number };
  markOutlookAliasRoundCompleted(params: { accountId: string; generatedAt: number }): null;
  outlookRecoveryEmail(params: { accountId: string }): { recoveryEmail: string };
  updateOutlookRecovery(params?: Record<string, unknown>): unknown;
  updateOutlookToken(params: { ref?: { pool: string; id: string }; account?: { pool: string; id: string }; refreshToken: string }): { updated: boolean };
  recordProfileLaunch(params?: Record<string, unknown>): unknown;
}
export interface MailCapability {
  listMessages(params?: Record<string, unknown>): unknown;
  getMessage(params?: Record<string, unknown>): unknown;
}
export interface SmsCapability {
  enabled(params?: Record<string, unknown>): unknown;
  acquirePhone(params?: Record<string, unknown>): unknown;
  waitCode(params?: Record<string, unknown>): unknown;
  prepareAdditionalCode(params?: Record<string, unknown>): unknown;
  reportUsage(params?: Record<string, unknown>): unknown;
}
export interface TotpCapability {
  generate(params?: Record<string, unknown>): unknown;
}
export interface CaptchaVlmCapability {
  availableFor(params?: Record<string, unknown>): unknown;
  configurationError(params?: Record<string, unknown>): unknown;
  recognizeHcaptcha(params?: Record<string, unknown>): unknown;
  recognizeRecaptchaGrid(params?: Record<string, unknown>): unknown;
}
export interface WebSessionCapability {
  acquire(params?: Record<string, unknown>): unknown;
  tryAcquire(params?: Record<string, unknown>): unknown;
  prepare(params?: Record<string, unknown>): unknown;
  load(params?: Record<string, unknown>): unknown;
  save(params?: Record<string, unknown>): unknown;
  saveWithRemovedSites(params?: Record<string, unknown>): unknown;
  create(params?: Record<string, unknown>): unknown;
  exists(params?: Record<string, unknown>): unknown;
  syncIdentity(params?: Record<string, unknown>): unknown;
  delete(params?: Record<string, unknown>): unknown;
}
export interface PlatformAPIConfig {
  platform: string;
  url: string;
  adminKey: string;
}
export interface PlatformAccount {
  id: number;
  email: string;
  chatgptAccountId: string;
  status: string;
  errorMessage: string;
  atOnly: boolean;
  groupIds: number[];
  createdAt: string;
}
export interface PlatformCreateAPIKeyAccountRequest {
  name: string;
  platform: string;
  baseUrl: string;
  apiKey: string;
  proxyId?: number | null;
  concurrency?: number;
  priority?: number;
  rateMultiplier?: number | null;
}
export interface PlatformCreateAPIKeyAccountResponse {
  id: number;
  name: string;
  platform: string;
}
export interface PlatformApiCapability {
  generateOAuthAuthURL(params?: Record<string, unknown>): unknown;
  exchangeOAuthCallback(params?: Record<string, unknown>): unknown;
  authorizeGrokSSO(params?: Record<string, unknown>): unknown;
  importAccounts(params?: Record<string, unknown>): unknown;
  batchCreateAPIKeyAccounts(params: { config: PlatformAPIConfig; requests: PlatformCreateAPIKeyAccountRequest[] }): PlatformCreateAPIKeyAccountResponse[];
  listAccounts(params?: Record<string, unknown>): unknown;
  listAccountGroups(params?: Record<string, unknown>): unknown;
  updateAccount(params?: Record<string, unknown>): unknown;
  bulkSetAccountsSchedulable(params: { config: PlatformAPIConfig; accountIds: number[]; schedulable: boolean }): null;
  findAccountByEmail(params: { config: PlatformAPIConfig; email: string }): { account: PlatformAccount; found: boolean };
  findAbnormalAccountByEmail(params: { config: PlatformAPIConfig; email: string }): { account: PlatformAccount; found: boolean };
  findAbnormalCleanupCandidate(params: { config: PlatformAPIConfig; email: string }): { account: PlatformAccount; reason: string; found: boolean };
  deleteAccount(params?: Record<string, unknown>): unknown;
  deleteAccountsByEmail(params: { config: PlatformAPIConfig; email: string }): PlatformAccount[];
  mirasimLogin(params?: Record<string, unknown>): unknown;
  listProxies(params?: Record<string, unknown>): unknown;
}
export interface DocumentsCapability {
  get(params?: Record<string, unknown>): unknown;
  list(params?: Record<string, unknown>): unknown;
  put(params?: Record<string, unknown>): unknown;
  delete(params?: Record<string, unknown>): unknown;
}
export interface PersistentDataCapability {
  get(params?: Record<string, unknown>): unknown;
  update(params?: Record<string, unknown>): unknown;
}
export interface RuntimeCapability {
  log(params?: Record<string, unknown>): unknown;
  logEvent(params?: Record<string, unknown>): unknown;
  exportLine(params?: Record<string, unknown>): unknown;
  reportIssue(params?: Record<string, unknown>): unknown;
  setRunAccount(params?: Record<string, unknown>): unknown;
  setRunProxy(params?: Record<string, unknown>): unknown;
  setLastProxy(params?: Record<string, unknown>): unknown;
  setPhoneVerification(params?: Record<string, unknown>): unknown;
  addSummaryCounter(params?: Record<string, unknown>): unknown;
  saveDebugArtifact(params: { name: string; extension: string; payloadBase64: string }): { fileName: string; scopeId: string; url: string };
  waitSignal(params?: Record<string, unknown>): unknown;
  stateGet(params?: Record<string, unknown>): unknown;
  stateSet(params?: Record<string, unknown>): unknown;
  stepOutputGet(params?: Record<string, unknown>): unknown;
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
  listGroups(params?: Record<string, unknown>): unknown;
  createGroup(params?: Record<string, unknown>): unknown;
  createTask(params?: Record<string, unknown>): unknown;
  getTask(params?: Record<string, unknown>): unknown;
  updateTask(params?: Record<string, unknown>): unknown;
  deleteTask(params?: Record<string, unknown>): unknown;
  startTask(params?: Record<string, unknown>): unknown;
  stopTask(params?: Record<string, unknown>): unknown;
  forceStopTask(params?: Record<string, unknown>): unknown;
  snapshot(params?: Record<string, unknown>): unknown;
  runtimeLogs(params?: Record<string, unknown>): unknown;
}
export interface StateCapability {
  get(params?: Record<string, unknown>): unknown;
  set(params?: Record<string, unknown>): unknown;
  delete(params?: Record<string, unknown>): unknown;
  cas(params?: Record<string, unknown>): unknown;
  lock(params?: Record<string, unknown>): unknown;
  unlock(params?: Record<string, unknown>): unknown;
}
export interface EmulatorCapability {
  listAgents(params?: Record<string, unknown>): unknown;
  listReadyAgents(params?: Record<string, unknown>): unknown;
  listInstances(params?: Record<string, unknown>): unknown;
  manageInstance(params?: Record<string, unknown>): unknown;
  acquire(params?: Record<string, unknown>): unknown;
  release(params?: Record<string, unknown>): unknown;
  releaseScope(params?: Record<string, unknown>): unknown;
  executeAction(params?: Record<string, unknown>): unknown;
  dumpUI(params?: Record<string, unknown>): unknown;
  queryNodes(params?: Record<string, unknown>): unknown;
  waitNode(params?: Record<string, unknown>): unknown;
  waitAny(params?: Record<string, unknown>): unknown;
  clickNode(params?: Record<string, unknown>): unknown;
  fillNode(params?: Record<string, unknown>): unknown;
  scrollToNode(params?: Record<string, unknown>): unknown;
  screenshot(params?: Record<string, unknown>): unknown;
  tap(params?: Record<string, unknown>): unknown;
  swipe(params?: Record<string, unknown>): unknown;
  keyEvent(params?: Record<string, unknown>): unknown;
  inputText(params?: Record<string, unknown>): unknown;
  launchApp(params?: Record<string, unknown>): unknown;
  stopApp(params?: Record<string, unknown>): unknown;
  installAPK(params?: Record<string, unknown>): unknown;
  hasPackage(params?: Record<string, unknown>): unknown;
  currentForeground(params?: Record<string, unknown>): unknown;
  pushFile(params?: Record<string, unknown>): unknown;
  pullFile(params?: Record<string, unknown>): unknown;
  shell(params?: Record<string, unknown>): unknown;
  setProxy(params?: Record<string, unknown>): unknown;
  clearProxy(params?: Record<string, unknown>): unknown;
  probeNetwork(params?: Record<string, unknown>): unknown;
}
export interface NexbrowserCapability {
  ensureIdentity(params?: Record<string, unknown>): unknown;
  prepareAccount(params?: Record<string, unknown>): unknown;
  syncEntitlement(params?: Record<string, unknown>): unknown;
  extract(params?: Record<string, unknown>): unknown;
}
export interface WhatsappCapability {
  health(params?: Record<string, unknown>): unknown;
  probePhoneSMS(params?: Record<string, unknown>): unknown;
  startRegistration(params?: Record<string, unknown>): unknown;
  submitRegistrationOTP(params?: Record<string, unknown>): unknown;
  checkLoginState(params?: Record<string, unknown>): unknown;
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
  generateKeyPair(params: { algorithm: 'ed25519' | 'ecdsa-p256' | 'rsa'; modulusLength?: number }): { algorithm: string; publicKeyPem: string; privateKeyPem: string };
  rsaEncrypt(params: { publicKeyPem: string; padding?: 'pkcs1v15' | 'oaep-sha256' | 'oaep-sha1'; data?: string; dataBase64?: string; dataHex?: string; inputEncoding?: string; outputEncoding?: 'base64' | 'hex' }): { ciphertext: string; encoding: string };
  sign(params: { algorithm?: string; privateKeyPem: string; data?: string; dataBase64?: string; dataHex?: string; inputEncoding?: string; outputEncoding?: 'base64' | 'hex' }): { signature: string; encoding: string; algorithm: string };
  verify(params: { algorithm?: string; publicKeyPem: string; signature: string; signatureEncoding?: 'base64' | 'hex'; data?: string; dataBase64?: string; dataHex?: string; inputEncoding?: string }): { valid: boolean };
  aesGcm(params: Record<string, unknown>): Record<string, unknown>;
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
  eval(params: { scripts: string[]; globals?: Record<string, unknown>; timeoutMs?: number }): { result: unknown };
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
  readonly platformApi: PlatformApiCapability;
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
