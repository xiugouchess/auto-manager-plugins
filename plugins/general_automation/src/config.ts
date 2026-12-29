import type {
  ModuleDefinition,
  RuntimeRequirements,
  TaskTypeDefinition,
} from '@am/sdk';
import {
  OBSERVATION_SOURCE,
  SETTING_BLOCK,
  SETTING_CONTROL,
  VISIBILITY_OP,
  normalizeCommonConfig,
  observation,
  settingsField,
  settingsSection,
  type TaskConfig,
  type TaskSettingSection,
  type TaskVisibility,
} from '@am/compat';
import {
  BROWSER_PROBE_DEFAULT_WAIT_SECONDS,
  MODULE_BROWSER_PROBE,
  MODULE_GENERAL_AUTOMATION,
  MODULE_SETTING_BROWSER_PROBE_FAIL_ON_OPEN,
  MODULE_SETTING_BROWSER_PROBE_URLS,
  MODULE_SETTING_BROWSER_PROBE_WAIT_SECONDS,
  MODULE_SETTING_CAPTCHA_MODE,
  MODULE_SETTING_CAPTCHA_SAMPLES,
  MODULE_SETTING_CAPTCHA_SITE_KEY,
  MODULE_SETTING_CAPTCHA_TYPE,
  MODULE_SETTING_CAPTCHA_URL,
  MODULE_SETTING_RECAPTCHA_SOLVE_COMPLETION_MODE,
  MODULE_SETTING_RECAPTCHA_SOLVE_ROUND_LIMIT,
  MODULE_SETTING_RESIN_IPINFO_API_KEY,
  MODULE_SETTING_RESIN_IPINFO_BASE_URL,
  MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT,
  MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE,
  MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR,
  MODULE_SETTING_HCAPTCHA_DATASET_LOOPS,
  MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS,
  MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES,
  MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_LOGIN_METHOD,
  MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_USERNAME,
  MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_PASSWORD,
  HCAPTCHA_DATASET_TARGET_LINUXDO,
  HCAPTCHA_DATASET_TARGET_DEMO_A,
  LINUXDO_LOGIN_PASSWORD,
  LINUXDO_LOGIN_MANUAL,
  HCAPTCHA_DATASET_DEFAULT_LOOPS,
  HCAPTCHA_DATASET_DEFAULT_RUNNING_TIME_SECONDS,
  MODULE_SETTING_TURNSTILE_CLICK_METHOD,
  MODULE_SETTING_TURNSTILE_TIMEOUT_SECONDS,
  RECAPTCHA_SOLVE_COMPLETION_FIXED_ROUNDS,
  RECAPTCHA_SOLVE_COMPLETION_TOKEN,
  RECAPTCHA_SOLVE_DEFAULT_ROUND_LIMIT,
  RECAPTCHA_SOLVE_MAX_ROUND_LIMIT,
  RESIN_IPINFO_DEFAULT_LEASE_LIMIT,
  TASK_TYPE_BROWSER_PROBE,
  TASK_TYPE_GENERAL_AUTOMATION,
  TURNSTILE_DEFAULT_CLICK_METHOD,
  TURNSTILE_DEFAULT_TIMEOUT_SECONDS,
  WORKFLOW_BROWSER_PROBE,
  WORKFLOW_CAPABILITY_CHECK,
  WORKFLOW_CAPTCHA_DIAGNOSTIC,
  WORKFLOW_CONTROL_NODE_PROBE,
  WORKFLOW_GPU_CONTROL_NODE_PROBE,
  WORKFLOW_PROTOCOL_SESSION_CHECK,
  WORKFLOW_RECAPTCHA_INSPECTION,
  WORKFLOW_RECAPTCHA_QUEUE,
  WORKFLOW_RECAPTCHA_SOLVE,
  WORKFLOW_RESIN_IPINFO_COLLECTION,
  WORKFLOW_HCAPTCHA_DATASET_COLLECTION,
  WORKFLOW_TURNSTILE_DIAGNOSTIC,
} from './contract.ts';
import {
  browserProbeWorkflowRegistrations,
  generalAutomationWorkflowRegistrations,
} from './workflows.ts';

const HCAPTCHA_DATASET_TYPES = ['image_drag_drop', 'image_label_area_select', 'image_label_binary'] as const;

function visibilityIn(key: string, ...values: string[]): TaskVisibility {
  return { all: [{ key, op: VISIBILITY_OP.IN, values }] };
}

export function diagnosticProxySettingsSchema(): TaskSettingSection[] {
  return [
    settingsSection({
      id: 'proxy',
      label: '代理设置',
      block: SETTING_BLOCK.PROXY,
    }),
  ];
}

export function resinIPInfoCollectionSettingsSchema(): TaskSettingSection[] {
  return [
    ...diagnosticProxySettingsSchema(),
    settingsSection({
      id: 'resin_ipinfo_collection',
      label: 'IP信息采集',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_RESIN_IPINFO_BASE_URL}`,
          label: 'Resin 地址',
          flowLabel: 'Resin 地址',
          controlType: SETTING_CONTROL.INPUT,
          layout: 'wide',
          width: 'wide',
          placeholder: 'https://resin.example.com',
        }),
        settingsField({
          key: `module.${MODULE_SETTING_RESIN_IPINFO_API_KEY}`,
          label: '管理员令牌',
          flowLabel: 'Resin 管理员令牌',
          controlType: SETTING_CONTROL.SECRET,
          layout: 'wide',
          width: 'wide',
          placeholder: 'Resin 管理员令牌',
        }),
        settingsField({
          key: `module.${MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT}`,
          label: '领取数量',
          flowLabel: '一次领取IP数量',
          controlType: SETTING_CONTROL.NUMBER,
          layout: 'small',
          width: 'small',
          validation: { min: 1, max: 100 },
        }),
      ],
    }),
  ];
}

export function hcaptchaDatasetCollectionSettingsSchema(): TaskSettingSection[] {
  return [
    ...diagnosticProxySettingsSchema(),
    settingsSection({
      id: 'hcaptcha_dataset_collection',
      label: 'hCaptcha 数据集采集',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE}`,
          label: '目标网站',
          flowLabel: '目标网站',
          controlType: SETTING_CONTROL.SELECT,
          layout: 'small',
          width: 'small',
          options: [
            { value: HCAPTCHA_DATASET_TARGET_LINUXDO, label: 'Linux.do' },
            { value: HCAPTCHA_DATASET_TARGET_DEMO_A, label: 'demo-A' },
          ],
        }),
        settingsField({ key: `module.${MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR}`, label: '数据集保存目录', flowLabel: 'backend 主机保存目录', controlType: SETTING_CONTROL.INPUT, layout: 'wide', width: 'wide', placeholder: '宿主机保存适配器使用的绝对路径', validation: { required: true } }),
        settingsField({ key: `module.${MODULE_SETTING_HCAPTCHA_DATASET_LOOPS}`, label: '成功样本数上限', flowLabel: '成功样本数上限', controlType: SETTING_CONTROL.NUMBER, layout: 'small', width: 'small', validation: { min: 1 } }),
        settingsField({ key: `module.${MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS}`, label: '运行时间上限（秒）', flowLabel: '运行时间上限（秒）', controlType: SETTING_CONTROL.NUMBER, layout: 'small', width: 'small', validation: { min: 1 } }),
        settingsField({ key: `module.${MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES}`, label: '题目类型', flowLabel: '空表示全部类型', controlType: SETTING_CONTROL.MULTI_SELECT, layout: 'wide', width: 'wide', options: [
          { value: 'image_drag_drop', label: 'image_drag_drop' },
          { value: 'image_label_area_select', label: 'image_label_area_select' },
          { value: 'image_label_binary', label: 'image_label_binary' },
        ] }),
        settingsField({
          key: `module.${MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_LOGIN_METHOD}`,
          label: 'Linux.do 登录方式',
          flowLabel: 'Linux.do 登录方式',
          controlType: SETTING_CONTROL.SELECT,
          layout: 'small',
          width: 'small',
          options: [
            { value: LINUXDO_LOGIN_PASSWORD, label: '账号密码登录' },
            { value: LINUXDO_LOGIN_MANUAL, label: '手动登录' },
          ],
          visibility: visibilityIn(`module.${MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE}`, HCAPTCHA_DATASET_TARGET_LINUXDO),
        }),
        settingsField({
          key: `module.${MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_USERNAME}`,
          label: 'Linux.do 账号',
          flowLabel: 'Linux.do 账号',
          controlType: SETTING_CONTROL.INPUT,
          width: 'medium',
          visibility: {
            all: [
              { key: `module.${MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE}`, op: VISIBILITY_OP.IN, values: [HCAPTCHA_DATASET_TARGET_LINUXDO] },
              { key: `module.${MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_LOGIN_METHOD}`, op: VISIBILITY_OP.IN, values: [LINUXDO_LOGIN_PASSWORD] },
            ],
          },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_PASSWORD}`,
          label: 'Linux.do 密码',
          flowLabel: 'Linux.do 密码',
          controlType: SETTING_CONTROL.SECRET,
          width: 'medium',
          visibility: {
            all: [
              { key: `module.${MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE}`, op: VISIBILITY_OP.IN, values: [HCAPTCHA_DATASET_TARGET_LINUXDO] },
              { key: `module.${MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_LOGIN_METHOD}`, op: VISIBILITY_OP.IN, values: [LINUXDO_LOGIN_PASSWORD] },
            ],
          },
        }),
      ],
    }),
  ];
}

export function browserProbeSettingsSchema(): TaskSettingSection[] {
  return [
    ...diagnosticProxySettingsSchema(),
    settingsSection({
      id: 'browser_probe',
      label: '运行诊断',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_BROWSER_PROBE_URLS}`,
          label: '网址',
          flowLabel: '测试网址',
          controlType: SETTING_CONTROL.TEXTAREA,
          layout: 'wide',
          width: 'wide',
          placeholder: '一行一个 URL，例如：https://example.com',
          meta: { splitMode: 'lines', editor: 'bulkText' },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_BROWSER_PROBE_WAIT_SECONDS}`,
          label: '等待秒数',
          flowLabel: '等待秒数',
          controlType: SETTING_CONTROL.NUMBER,
          layout: 'small',
          width: 'small',
          validation: { min: 0, max: 3600 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_BROWSER_PROBE_FAIL_ON_OPEN}`,
          label: '打开即失败',
          flowLabel: '打开即失败',
          controlType: SETTING_CONTROL.SWITCH,
        }),
      ],
    }),
  ];
}

export function recaptchaSolveSettingsSchema(): TaskSettingSection[] {
  return [
    ...diagnosticProxySettingsSchema(),
    settingsSection({
      id: 'recaptcha_solve',
      label: '解题设置',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_RECAPTCHA_SOLVE_COMPLETION_MODE}`,
          label: '结束条件',
          flowLabel: '结束条件',
          controlType: SETTING_CONTROL.SELECT,
          layout: 'small',
          width: 'small',
          options: [
            { value: RECAPTCHA_SOLVE_COMPLETION_FIXED_ROUNDS, label: '固定轮数' },
            { value: RECAPTCHA_SOLVE_COMPLETION_TOKEN, label: '获得 token' },
          ],
        }),
        settingsField({
          key: `module.${MODULE_SETTING_RECAPTCHA_SOLVE_ROUND_LIMIT}`,
          label: '题目轮数',
          flowLabel: '题目轮数',
          controlType: SETTING_CONTROL.NUMBER,
          layout: 'small',
          width: 'small',
          validation: { min: 1, max: RECAPTCHA_SOLVE_MAX_ROUND_LIMIT },
          visibility: {
            all: [
              {
                key: `module.${MODULE_SETTING_RECAPTCHA_SOLVE_COMPLETION_MODE}`,
                op: VISIBILITY_OP.IN,
                values: [RECAPTCHA_SOLVE_COMPLETION_FIXED_ROUNDS],
              },
            ],
          },
        }),
      ],
    }),
  ];
}

export function turnstileDiagnosticSettingsSchema(): TaskSettingSection[] {
  return [
    ...diagnosticProxySettingsSchema(),
    settingsSection({
      id: 'turnstile_diagnostic',
      label: 'Cloudflare验证诊断',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_TURNSTILE_CLICK_METHOD}`,
          label: '点击方式',
          flowLabel: '点击方式',
          controlType: SETTING_CONTROL.SELECT,
          layout: 'medium',
          width: 'medium',
          options: [
            { value: 'dom', label: 'DOM' },
            { value: 'native', label: '原生输入' },
            { value: 'human', label: '轨迹输入' },
            { value: 'vnc', label: 'VNC输入' },
          ],
        }),
        settingsField({
          key: `module.${MODULE_SETTING_TURNSTILE_TIMEOUT_SECONDS}`,
          label: '超时秒数',
          flowLabel: '超时秒数',
          controlType: SETTING_CONTROL.NUMBER,
          layout: 'small',
          width: 'small',
          validation: { min: 20, max: 300 },
        }),
      ],
    }),
  ];
}

export function captchaDiagnosticSettingsSchema(): TaskSettingSection[] {
  return [
    ...diagnosticProxySettingsSchema(),
    settingsSection({
      id: 'captcha_diagnostic',
      label: '验证码诊断',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_CAPTCHA_URL}`,
          label: '页面 URL',
          flowLabel: '页面 URL',
          controlType: SETTING_CONTROL.INPUT,
          layout: 'wide',
          width: 'wide',
        }),
        settingsField({
          key: `module.${MODULE_SETTING_CAPTCHA_TYPE}`,
          label: '验证码类型',
          flowLabel: '验证码类型',
          controlType: SETTING_CONTROL.SELECT,
          layout: 'medium',
          width: 'medium',
          options: [
            { value: 'hcaptcha', label: 'hCaptcha' },
            { value: 'recaptcha_v2', label: 'reCAPTCHA v2' },
          ],
        }),
        settingsField({
          key: `module.${MODULE_SETTING_CAPTCHA_MODE}`,
          label: '操作',
          flowLabel: '操作',
          controlType: SETTING_CONTROL.SELECT,
          layout: 'medium',
          width: 'medium',
          options: [
            { value: 'inspect', label: '仅取题' },
            { value: 'solve', label: '完整验证' },
          ],
        }),
        settingsField({
          key: `module.${MODULE_SETTING_CAPTCHA_SAMPLES}`,
          label: '采样次数',
          flowLabel: '每次重新打开页面',
          controlType: SETTING_CONTROL.NUMBER,
          layout: 'small',
          width: 'small',
          validation: { min: 1, max: 100 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_CAPTCHA_SITE_KEY}`,
          label: 'reCAPTCHA sitekey',
          flowLabel: 'sitekey',
          controlType: SETTING_CONTROL.INPUT,
          layout: 'wide',
          width: 'wide',
          visibility: {
            all: [
              {
                key: `module.${MODULE_SETTING_CAPTCHA_TYPE}`,
                op: VISIBILITY_OP.IN,
                values: ['recaptcha_v2'],
              },
            ],
          },
        }),
      ],
    }),
  ];
}

export function generalAutomationTaskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_GENERAL_AUTOMATION,
    label: '通用自动化',
    persistenceNamespace: TASK_TYPE_GENERAL_AUTOMATION,
    observations: [
      observation(OBSERVATION_SOURCE.REMOTE_API, ['proxy_binding', 'resin_ipinfo_collection']),
      observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['hcaptcha_dataset_collection', 'finalize_runtime']),
    ],
  };
}

export function browserProbeTaskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_BROWSER_PROBE,
    label: '运行诊断',
    persistenceNamespace: TASK_TYPE_BROWSER_PROBE,
    runtimePolicy: {
      supportsConcurrency: true,
    },
    observations: [
      observation(OBSERVATION_SOURCE.REMOTE_API, ['proxy_binding']),
      observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, [
        'browser_probe',
        'resource_probe',
        'recaptcha_inspection',
        'recaptcha_solve',
        'recaptcha_queue',
        'turnstile_diagnostic',
        'captcha_diagnostic',
        'finalize_runtime',
      ]),
    ],
  };
}

export function generalAutomationModuleDefinitions(): ModuleDefinition[] {
  const gaType = generalAutomationTaskTypeDefinition();
  const bpType = browserProbeTaskTypeDefinition();
  return [
    {
      id: MODULE_GENERAL_AUTOMATION,
      name: '通用自动化',
      type: gaType.id,
      typeDefinition: gaType,
      defaultWorkflow: WORKFLOW_RESIN_IPINFO_COLLECTION,
      workflows: generalAutomationWorkflowRegistrations().map((workflow) =>
        workflow.id === WORKFLOW_HCAPTCHA_DATASET_COLLECTION ? { ...workflow, adminOnly: true } : workflow,
      ),
    },
    {
      id: MODULE_BROWSER_PROBE,
      name: '运行诊断',
      type: bpType.id,
      typeDefinition: bpType,
      defaultWorkflow: WORKFLOW_BROWSER_PROBE,
      workflows: browserProbeWorkflowRegistrations(),
    },
  ];
}

export function generalAutomationDefaultConfig(moduleId: string): TaskConfig {
  const modId = moduleId.trim();
  const moduleCfg: Record<string, unknown> =
    modId === MODULE_BROWSER_PROBE
      ? {
          [MODULE_SETTING_BROWSER_PROBE_URLS]: [],
          [MODULE_SETTING_BROWSER_PROBE_WAIT_SECONDS]: BROWSER_PROBE_DEFAULT_WAIT_SECONDS,
          [MODULE_SETTING_BROWSER_PROBE_FAIL_ON_OPEN]: false,
        }
      : {
          [MODULE_SETTING_RESIN_IPINFO_BASE_URL]: '',
          [MODULE_SETTING_RESIN_IPINFO_API_KEY]: '',
          [MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT]: RESIN_IPINFO_DEFAULT_LEASE_LIMIT,
          [MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE]: HCAPTCHA_DATASET_TARGET_DEMO_A,
          [MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR]: '',
          [MODULE_SETTING_HCAPTCHA_DATASET_LOOPS]: HCAPTCHA_DATASET_DEFAULT_LOOPS,
          [MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS]: HCAPTCHA_DATASET_DEFAULT_RUNNING_TIME_SECONDS,
          [MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES]: [],
          [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_LOGIN_METHOD]: LINUXDO_LOGIN_PASSWORD,
          [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_USERNAME]: '',
          [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_PASSWORD]: '',
        };
  return {
    runtime: {
      workflow:
        modId === MODULE_BROWSER_PROBE ? WORKFLOW_BROWSER_PROBE : WORKFLOW_RESIN_IPINFO_COLLECTION,
      executionRange: 'full',
    },
    proxy: {
      source: 'none',
      rotationInterval: 1,
    },
    module: moduleCfg,
  };
}

function normalizeTextList(input: unknown): string[] {
  let values: string[] = [];
  if (Array.isArray(input)) {
    values = input.filter((v): v is string => typeof v === 'string');
  } else if (typeof input === 'string') {
    values = input.split('\n');
  }
  return values.map((v) => v.trim()).filter(Boolean);
}

function normalizeHcaptchaRequestTypes(input: unknown): string[] {
  const values = normalizeTextList(input);
  const known = ['image_drag_drop', 'image_label_area_select', 'image_label_binary'];
  const selected = new Set(values);
  return known.filter((value) => selected.has(value)).concat(values.filter((value) => !known.includes(value)).sort());
}

function normalizeRawText(input: unknown): string {
  if (typeof input === 'string') return input.trim();
  if (Array.isArray(input)) {
    return input
      .filter((v): v is string => typeof v === 'string')
      .join('\n')
      .trim();
  }
  return '';
}

function normalizeBoolValue(input: unknown, fallback = false): boolean {
  if (typeof input === 'boolean') return input;
  if (typeof input === 'string') {
    const trimmed = input.trim().toLowerCase();
    if (trimmed === 'true' || trimmed === '1') return true;
    if (trimmed === 'false' || trimmed === '0') return false;
  }
  return fallback;
}

function boundedInt(input: unknown, min: number, max: number, fallback: number): number {
  let n = Number.NaN;
  if (typeof input === 'number' && Number.isInteger(input)) {
    n = input;
  } else if (typeof input === 'string' && input.trim() !== '') {
    const parsed = Number.parseInt(input.trim(), 10);
    if (String(parsed) === input.trim()) {
      n = parsed;
    }
  }
  if (!Number.isFinite(n) || n < min || n > max) {
    return fallback;
  }
  return n;
}

export function generalAutomationNormalizeConfig(
  moduleId: string,
  rawConfig: unknown,
): TaskConfig {
  const defaultWf =
    moduleId.trim() === MODULE_BROWSER_PROBE
      ? WORKFLOW_BROWSER_PROBE
      : WORKFLOW_RESIN_IPINFO_COLLECTION;
  const base = normalizeCommonConfig(rawConfig, {
    runtime: { workflow: defaultWf, executionRange: 'full' },
    proxy: { source: 'none', rotationInterval: 1 },
    module: {},
  });
  const mod = base.module ?? {};

  if (moduleId.trim() === MODULE_BROWSER_PROBE) {
    const workflow = (base.runtime.workflow || WORKFLOW_BROWSER_PROBE).trim();
    switch (workflow) {
      case WORKFLOW_BROWSER_PROBE:
        return {
          ...base,
          module: {
            [MODULE_SETTING_BROWSER_PROBE_URLS]: normalizeTextList(
              mod[MODULE_SETTING_BROWSER_PROBE_URLS],
            ),
            [MODULE_SETTING_BROWSER_PROBE_WAIT_SECONDS]: boundedInt(
              mod[MODULE_SETTING_BROWSER_PROBE_WAIT_SECONDS],
              0,
              Number.MAX_SAFE_INTEGER,
              BROWSER_PROBE_DEFAULT_WAIT_SECONDS,
            ),
            [MODULE_SETTING_BROWSER_PROBE_FAIL_ON_OPEN]: normalizeBoolValue(
              mod[MODULE_SETTING_BROWSER_PROBE_FAIL_ON_OPEN],
              false,
            ),
          },
        };
      case WORKFLOW_RECAPTCHA_INSPECTION:
        return { ...base, module: {} };
      case WORKFLOW_RECAPTCHA_SOLVE: {
        const rawMode = String(mod[MODULE_SETTING_RECAPTCHA_SOLVE_COMPLETION_MODE] ?? '')
          .trim()
          .toLowerCase();
        const mode =
          rawMode === RECAPTCHA_SOLVE_COMPLETION_TOKEN
            ? RECAPTCHA_SOLVE_COMPLETION_TOKEN
            : RECAPTCHA_SOLVE_COMPLETION_FIXED_ROUNDS;
        const outMod: Record<string, unknown> = {
          [MODULE_SETTING_RECAPTCHA_SOLVE_COMPLETION_MODE]: mode,
        };
        if (mode === RECAPTCHA_SOLVE_COMPLETION_FIXED_ROUNDS) {
          outMod[MODULE_SETTING_RECAPTCHA_SOLVE_ROUND_LIMIT] = boundedInt(
            mod[MODULE_SETTING_RECAPTCHA_SOLVE_ROUND_LIMIT],
            1,
            RECAPTCHA_SOLVE_MAX_ROUND_LIMIT,
            RECAPTCHA_SOLVE_DEFAULT_ROUND_LIMIT,
          );
        }
        return { ...base, module: outMod };
      }
      case WORKFLOW_TURNSTILE_DIAGNOSTIC: {
        const rawMethod = String(mod[MODULE_SETTING_TURNSTILE_CLICK_METHOD] ?? '')
          .trim()
          .toLowerCase();
        const method = ['dom', 'native', 'human', 'vnc'].includes(rawMethod)
          ? rawMethod
          : TURNSTILE_DEFAULT_CLICK_METHOD;
        return {
          ...base,
          module: {
            [MODULE_SETTING_TURNSTILE_CLICK_METHOD]: method,
            [MODULE_SETTING_TURNSTILE_TIMEOUT_SECONDS]: boundedInt(
              mod[MODULE_SETTING_TURNSTILE_TIMEOUT_SECONDS],
              20,
              300,
              TURNSTILE_DEFAULT_TIMEOUT_SECONDS,
            ),
          },
        };
      }
      case WORKFLOW_CAPTCHA_DIAGNOSTIC: {
        const rawType = String(mod[MODULE_SETTING_CAPTCHA_TYPE] ?? '').trim();
        const rawMode = String(mod[MODULE_SETTING_CAPTCHA_MODE] ?? '').trim();
        return {
          ...base,
          module: {
            [MODULE_SETTING_CAPTCHA_URL]: String(mod[MODULE_SETTING_CAPTCHA_URL] ?? '').trim(),
            [MODULE_SETTING_CAPTCHA_TYPE]: rawType || 'hcaptcha',
            [MODULE_SETTING_CAPTCHA_MODE]: rawMode || 'inspect',
            [MODULE_SETTING_CAPTCHA_SAMPLES]: boundedInt(
              mod[MODULE_SETTING_CAPTCHA_SAMPLES],
              1,
              100,
              1,
            ),
            [MODULE_SETTING_CAPTCHA_SITE_KEY]: String(
              mod[MODULE_SETTING_CAPTCHA_SITE_KEY] ?? '',
            ).trim(),
          },
        };
      }
      default:
        return { ...base, module: {} };
    }
  }

  if (base.runtime.workflow === WORKFLOW_HCAPTCHA_DATASET_COLLECTION) {
    return {
      ...base,
      module: {
        [MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE]: normalizeHcaptchaTargetSite(
          mod[MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE],
        ),
        [MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR]: String(mod[MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR] ?? '').trim(),
        [MODULE_SETTING_HCAPTCHA_DATASET_LOOPS]: boundedInt(mod[MODULE_SETTING_HCAPTCHA_DATASET_LOOPS], 1, Number.MAX_SAFE_INTEGER, HCAPTCHA_DATASET_DEFAULT_LOOPS),
        [MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS]: boundedInt(mod[MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS], 1, Number.MAX_SAFE_INTEGER, HCAPTCHA_DATASET_DEFAULT_RUNNING_TIME_SECONDS),
        [MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES]: normalizeHcaptchaRequestTypes(mod[MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES]),
        [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_LOGIN_METHOD]: normalizeLinuxDoLoginMethod(
          mod[MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_LOGIN_METHOD],
        ),
        [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_USERNAME]: String(
          mod[MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_USERNAME] ?? '',
        ).trim(),
        [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_PASSWORD]: normalizeRawText(
          mod[MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_PASSWORD],
        ),
      },
    };
  }

  return {
    ...base,
    module: {
      [MODULE_SETTING_RESIN_IPINFO_BASE_URL]: String(
        mod[MODULE_SETTING_RESIN_IPINFO_BASE_URL] ?? '',
      ).trim(),
      [MODULE_SETTING_RESIN_IPINFO_API_KEY]: normalizeRawText(
        mod[MODULE_SETTING_RESIN_IPINFO_API_KEY],
      ),
      [MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT]: boundedInt(
        mod[MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT],
        1,
        100,
        RESIN_IPINFO_DEFAULT_LEASE_LIMIT,
      ),
    },
  };
}

export function generalAutomationSettingConfigValues(
  config: TaskConfig,
  key: string,
): { values: string[]; handled: boolean } {
  const trimmed = key.trim();
  if (!trimmed.startsWith('module.')) {
    return { values: [], handled: false };
  }
  const modKey = trimmed.slice('module.'.length);
  const val = config.module?.[modKey];
  if (val === undefined || val === null) {
    return { values: [], handled: true };
  }
  if (Array.isArray(val)) {
    return { values: val.map((v) => String(v).trim()).filter(Boolean), handled: true };
  }
  if (typeof val === 'boolean') {
    return { values: [val ? 'true' : 'false'], handled: true };
  }
  const text = String(val).trim();
  return { values: text ? [text] : [], handled: true };
}

function normalizeHcaptchaTargetSite(input: unknown): string {
  const value = String(input ?? '').trim().toLowerCase();
  if (value === HCAPTCHA_DATASET_TARGET_LINUXDO) {
    return HCAPTCHA_DATASET_TARGET_LINUXDO;
  }
  return HCAPTCHA_DATASET_TARGET_DEMO_A;
}

function normalizeLinuxDoLoginMethod(input: unknown): string {
  const value = String(input ?? '').trim().toLowerCase();
  if (value === LINUXDO_LOGIN_MANUAL) {
    return LINUXDO_LOGIN_MANUAL;
  }
  return LINUXDO_LOGIN_PASSWORD;
}

export function generalAutomationRuntimeRequirements(
  moduleId: string,
  config: TaskConfig,
): { requirements: RuntimeRequirements; handled: boolean } {
  if (moduleId.trim() === MODULE_GENERAL_AUTOMATION && config.runtime?.workflow === WORKFLOW_HCAPTCHA_DATASET_COLLECTION) {
    return { requirements: { browser: true, proxy: true }, handled: true };
  }
  if (
    moduleId.trim() !== MODULE_BROWSER_PROBE ||
    config.runtime?.workflow !== WORKFLOW_CAPTCHA_DIAGNOSTIC
  ) {
    if (
      moduleId.trim() === MODULE_BROWSER_PROBE &&
      (config.runtime?.workflow === WORKFLOW_GPU_CONTROL_NODE_PROBE ||
        config.runtime?.workflow === WORKFLOW_RECAPTCHA_QUEUE)
    ) {
      return {
        requirements: {
          browser: true,
          proxy: true,
          recaptchaSolver: true,
          recaptchaGPUOnly: true,
        },
        handled: true,
      };
    }
    if (
      moduleId.trim() === MODULE_BROWSER_PROBE &&
      config.runtime?.workflow === WORKFLOW_RECAPTCHA_SOLVE
    ) {
      return {
        requirements: {
          browser: true,
          proxy: true,
          recaptchaSolver: true,
        },
        handled: true,
      };
    }
    return { requirements: {}, handled: false };
  }
  const solve = config.module?.[MODULE_SETTING_CAPTCHA_MODE] === 'solve';
  const kind = config.module?.[MODULE_SETTING_CAPTCHA_TYPE];
  return {
    requirements: {
      browser: true,
      proxy: true,
      hcaptchaSolver: solve && kind === 'hcaptcha',
      recaptchaSolver: solve && kind === 'recaptcha_v2',
    },
    handled: true,
  };
}

export function validateConfig(rawConfig: unknown): void {
  const request = (rawConfig ?? {}) as { module?: string; moduleId?: string; config?: TaskConfig };
  const moduleId = String(request.module ?? request.moduleId ?? '').trim();
  const config = request.config ?? (rawConfig as TaskConfig);
  if ((moduleId && moduleId !== MODULE_GENERAL_AUTOMATION) || config?.runtime?.workflow !== WORKFLOW_HCAPTCHA_DATASET_COLLECTION) return;
  const module = config.module ?? {};
  const targetSite = String(module[MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE] ?? '').trim().toLowerCase();
  const saveDir = String(module[MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR] ?? '').trim();
  if (targetSite !== HCAPTCHA_DATASET_TARGET_LINUXDO && targetSite !== HCAPTCHA_DATASET_TARGET_DEMO_A) {
    throw new Error('hCaptcha target site must be linuxdo or demo_a');
  }
  if (!/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(saveDir)) throw new Error('hCaptcha save directory must be absolute');
  if (Number(module[MODULE_SETTING_HCAPTCHA_DATASET_LOOPS]) < 1 || Number(module[MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS]) < 1) throw new Error('hCaptcha loops/running time must be positive integers');
  const requestTypes = Array.isArray(module[MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES]) ? module[MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES].map(String) : [];
  if (requestTypes.some((value) => !(HCAPTCHA_DATASET_TYPES as readonly string[]).includes(value))) throw new Error('unknown hCaptcha request type');
}
export const ALL_GENERAL_AUTOMATION_WORKFLOWS = [
  WORKFLOW_RESIN_IPINFO_COLLECTION,
  WORKFLOW_HCAPTCHA_DATASET_COLLECTION,
  WORKFLOW_BROWSER_PROBE,
  WORKFLOW_CONTROL_NODE_PROBE,
  WORKFLOW_GPU_CONTROL_NODE_PROBE,
  WORKFLOW_RECAPTCHA_INSPECTION,
  WORKFLOW_RECAPTCHA_SOLVE,
  WORKFLOW_TURNSTILE_DIAGNOSTIC,
  WORKFLOW_RECAPTCHA_QUEUE,
  WORKFLOW_CAPTCHA_DIAGNOSTIC,
  WORKFLOW_CAPABILITY_CHECK,
  WORKFLOW_PROTOCOL_SESSION_CHECK,
];
