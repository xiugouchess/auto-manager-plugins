import type {
  AccountFieldDefinition,
  ModuleDefinition,
  RuntimeRequirements,
  TaskTypeDefinition,
} from '@am/sdk';
import {
  accountField,
  CAPABILITY,
  OBSERVATION_SOURCE,
  observation,
  OPTIONS_SOURCE,
  SETTING_BLOCK,
  SETTING_CONTROL,
  settingsField,
  settingsSection,
  VISIBILITY_OP,
  type SettingOption,
  type TaskConfig,
  type TaskSettingSection,
} from '@am/compat';
import {
  ACCOUNT_FILTER_MODE_EXCLUDE,
  ACCOUNT_FILTER_MODE_INCLUDE,
  ACCOUNT_FIELD_APPLIED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_APPLY_STATUS,
  ACCOUNT_FIELD_APPROVED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_BIRTHDATE,
  ACCOUNT_FIELD_CITY,
  ACCOUNT_FIELD_ENROLLED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_ENROLLED_CLASS,
  ACCOUNT_FIELD_FIRST_NAME,
  ACCOUNT_FIELD_FORWARDED_AT_UNIX_MILLI,
  ACCOUNT_FIELD_LAST_NAME,
  ACCOUNT_FIELD_NATIONAL_ID,
  ACCOUNT_FIELD_PHONE,
  ACCOUNT_FIELD_POSTAL_CODE,
  ACCOUNT_FIELD_STATE,
  ACCOUNT_FIELD_STREET,
  ACCOUNT_FIELD_STUDENT_EMAIL,
  ACCOUNT_FIELD_STUDENT_ID,
  ACCOUNT_FIELD_STUDENT_PASSWORD,
  ACCOUNT_FIELD_TOTP_SECRET,
  ACCOUNT_POOL_CLOUDFLARE,
  ACCOUNT_POOL_GOOGLE,
  ACCOUNT_POOL_ICLOUD,
  ACCOUNT_POOL_OUTLOOK,
  ACCOUNT_POOL_OUTLOOK_ALIAS,
  ACCOUNT_POOL_UMGC,
  ACCOUNT_SELECTION_AUTO,
  ACCOUNT_SELECTION_GENERATE,
  ACCOUNT_SOURCE_MANUAL,
  ACCOUNT_STATUS_NORMAL,
  CLASS_FORMAT_ONLINE,
  CLASS_FORMAT_ONSITE,
  DEFAULT_CLASS_FORMAT,
  DEFAULT_COURSE_KEYWORD,
  DEFAULT_DEGREE_LEVEL,
  DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
  DEFAULT_FINANCE_OPTION,
  DEFAULT_HIGH_SCHOOL_TYPE,
  DEFAULT_IDENTITY_API_URL,
  DEFAULT_INTEREST_ACADEMIC_AREA,
  DEFAULT_INTEREST_DEGREE,
  DEFAULT_LEARNING_PROGRAM,
  DEFAULT_SUBMISSION_TIMEOUT_SECONDS,
  DEFAULT_TUITION_RATE,
  FINANCE_OPTION_FINANCIAL_AID,
  FINANCE_OPTION_MONTHLY_PLAN,
  FINANCE_OPTION_SELF_PAY,
  FINANCE_OPTION_UNSURE,
  MODULE_SETTING_APPLY_STATUS_FILTERS,
  MODULE_SETTING_CLASS_FORMAT,
  MODULE_SETTING_COURSE_KEYWORD,
  MODULE_SETTING_DEGREE_LEVEL,
  MODULE_SETTING_FINANCE_OPTION,
  MODULE_SETTING_HIGH_SCHOOL_TYPE,
  MODULE_SETTING_IDENTITY_API_URL,
  MODULE_SETTING_INTEREST_ACADEMIC_AREA,
  MODULE_SETTING_INTEREST_DEGREE,
  MODULE_SETTING_LEARNING_PROGRAM,
  MODULE_SETTING_STATUS_FILTER_MODE,
  MODULE_SETTING_SUBMISSION_TIMEOUT_SECONDS,
  MODULE_SETTING_TUITION_RATE,
  MODULE_UMGC,
  TASK_TYPE_UMGC,
  TUITION_RATE_EXEMPTION,
  TUITION_RATE_IN_STATE,
  TUITION_RATE_OUT_OF_STATE,
  UMGC_APPLY_APPLIED,
  UMGC_APPLY_APPROVED,
  UMGC_APPLY_ENROLLED,
  UMGC_APPLY_FAILED,
  UMGC_APPLY_FORWARDED,
  UMGC_APPLY_MAILBOX_UNAVAILABLE,
  UMGC_APPLY_PENDING,
  UMGC_APPLY_REGISTERED,
  WORKFLOW_UMGC_APPLY,
  WORKFLOW_UMGC_SELECT_COURSE,
  WORKFLOW_UMGC_SET_FORWARDING,
  WORKFLOW_UMGC_UPDATE_STATUS,
} from './contract.ts';

export function umgcAccountPools(): string[] {
  return [
    ACCOUNT_POOL_OUTLOOK,
    ACCOUNT_POOL_OUTLOOK_ALIAS,
    ACCOUNT_POOL_GOOGLE,
    ACCOUNT_POOL_CLOUDFLARE,
    ACCOUNT_POOL_ICLOUD,
    ACCOUNT_POOL_UMGC,
  ];
}

export function accountPluginFieldDefinitions(): AccountFieldDefinition[] {
  const pools = umgcAccountPools();
  const defs: AccountFieldDefinition[] = [
    accountField({
      pluginId: TASK_TYPE_UMGC,
      key: ACCOUNT_FIELD_APPLY_STATUS,
      label: '申请状态',
      qualifiedLabel: 'UMGC申请状态',
      group: 'UMGC',
      defaultValue: UMGC_APPLY_PENDING,
      defaultVisible: true,
      valueLabels: {
        [UMGC_APPLY_PENDING]: '未申请',
        [UMGC_APPLY_REGISTERED]: '已注册',
        [UMGC_APPLY_APPLIED]: '已申请',
        [UMGC_APPLY_APPROVED]: '已通过',
        [UMGC_APPLY_FAILED]: '申请失败',
        [UMGC_APPLY_ENROLLED]: '已选课程',
        [UMGC_APPLY_FORWARDED]: '已转发',
        [UMGC_APPLY_MAILBOX_UNAVAILABLE]: '未开通邮箱',
      },
      valueOrder: [
        UMGC_APPLY_PENDING,
        UMGC_APPLY_REGISTERED,
        UMGC_APPLY_APPLIED,
        UMGC_APPLY_APPROVED,
        UMGC_APPLY_ENROLLED,
        UMGC_APPLY_FORWARDED,
        UMGC_APPLY_MAILBOX_UNAVAILABLE,
        UMGC_APPLY_FAILED,
      ],
      display: {
        type: 'badge',
        valueTones: {
          [UMGC_APPLY_PENDING]: 'muted',
          [UMGC_APPLY_REGISTERED]: 'info',
          [UMGC_APPLY_APPLIED]: 'success',
          [UMGC_APPLY_APPROVED]: 'success',
          [UMGC_APPLY_FAILED]: 'danger',
          [UMGC_APPLY_ENROLLED]: 'success',
          [UMGC_APPLY_FORWARDED]: 'success',
          [UMGC_APPLY_MAILBOX_UNAVAILABLE]: 'warning',
        },
      },
    }),
    accountField({ pluginId: TASK_TYPE_UMGC, key: ACCOUNT_FIELD_FIRST_NAME, label: '名', qualifiedLabel: 'UMGC名', group: 'UMGC', defaultVisible: true }),
    accountField({ pluginId: TASK_TYPE_UMGC, key: ACCOUNT_FIELD_LAST_NAME, label: '姓', qualifiedLabel: 'UMGC姓', group: 'UMGC', defaultVisible: true }),
    accountField({ pluginId: TASK_TYPE_UMGC, key: ACCOUNT_FIELD_PHONE, label: '电话', qualifiedLabel: 'UMGC电话', group: 'UMGC', defaultVisible: false }),
    accountField({ pluginId: TASK_TYPE_UMGC, key: ACCOUNT_FIELD_POSTAL_CODE, label: '邮编', qualifiedLabel: 'UMGC邮编', group: 'UMGC', defaultVisible: false }),
    accountField({ pluginId: TASK_TYPE_UMGC, key: ACCOUNT_FIELD_STREET, label: '街道地址', qualifiedLabel: 'UMGC街道地址', group: 'UMGC', defaultVisible: false }),
    accountField({ pluginId: TASK_TYPE_UMGC, key: ACCOUNT_FIELD_CITY, label: '城市', qualifiedLabel: 'UMGC城市', group: 'UMGC', defaultVisible: false }),
    accountField({ pluginId: TASK_TYPE_UMGC, key: ACCOUNT_FIELD_STATE, label: '州', qualifiedLabel: 'UMGC州', group: 'UMGC', defaultVisible: false }),
    accountField({ pluginId: TASK_TYPE_UMGC, key: ACCOUNT_FIELD_BIRTHDATE, label: '生日', qualifiedLabel: 'UMGC生日', group: 'UMGC', defaultVisible: false }),
    accountField({
      pluginId: TASK_TYPE_UMGC,
      key: ACCOUNT_FIELD_NATIONAL_ID,
      label: 'SSN',
      qualifiedLabel: 'UMGC SSN',
      group: 'UMGC',
      defaultVisible: false,
      display: { type: 'password' },
    }),
    accountField({ pluginId: TASK_TYPE_UMGC, key: ACCOUNT_FIELD_APPLIED_AT_UNIX_MILLI, label: '申请时间', qualifiedLabel: 'UMGC申请时间', group: 'UMGC', defaultVisible: false }),
    accountField({ pluginId: TASK_TYPE_UMGC, key: ACCOUNT_FIELD_STUDENT_EMAIL, label: '学生邮箱', qualifiedLabel: 'UMGC学生邮箱', group: 'UMGC', defaultVisible: true }),
    accountField({
      pluginId: TASK_TYPE_UMGC,
      key: ACCOUNT_FIELD_STUDENT_PASSWORD,
      label: '学生密码',
      qualifiedLabel: 'UMGC学生密码',
      group: 'UMGC',
      defaultVisible: false,
      display: { type: 'password' },
    }),
    accountField({
      pluginId: TASK_TYPE_UMGC,
      key: ACCOUNT_FIELD_TOTP_SECRET,
      label: 'TOTP密钥',
      qualifiedLabel: 'UMGC TOTP密钥',
      group: 'UMGC',
      defaultVisible: false,
      display: { type: 'password' },
    }),
    accountField({ pluginId: TASK_TYPE_UMGC, key: ACCOUNT_FIELD_STUDENT_ID, label: '学号', qualifiedLabel: 'UMGC学号', group: 'UMGC', defaultVisible: false }),
    accountField({ pluginId: TASK_TYPE_UMGC, key: ACCOUNT_FIELD_APPROVED_AT_UNIX_MILLI, label: '通过时间', qualifiedLabel: 'UMGC通过时间', group: 'UMGC', defaultVisible: false }),
    accountField({ pluginId: TASK_TYPE_UMGC, key: ACCOUNT_FIELD_ENROLLED_CLASS, label: '已选课程', qualifiedLabel: 'UMGC已选课程', group: 'UMGC', defaultVisible: false }),
    accountField({ pluginId: TASK_TYPE_UMGC, key: ACCOUNT_FIELD_ENROLLED_AT_UNIX_MILLI, label: '选课时间', qualifiedLabel: 'UMGC选课时间', group: 'UMGC', defaultVisible: false }),
    accountField({ pluginId: TASK_TYPE_UMGC, key: ACCOUNT_FIELD_FORWARDED_AT_UNIX_MILLI, label: '转发时间', qualifiedLabel: 'UMGC转发时间', group: 'UMGC', defaultVisible: false }),
  ];
  return defs.map((f) => ({ ...f, pools: [...pools] }));
}

export function taskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_UMGC,
    label: 'UMGC',
    accountPluginId: TASK_TYPE_UMGC,
    accountPluginPools: umgcAccountPools(),
    persistenceNamespace: TASK_TYPE_UMGC,
    runtimePolicy: {
      supportsConcurrency: true,
      sharedScopes: {
        accountLease: 'task_type',
        proxyAllocation: 'task_type',
      },
    },
    observations: [
      observation(OBSERVATION_SOURCE.BROWSER_PAGE, [
        'umgc_apply',
        'umgc_login',
        'umgc_admissions_form',
        'umgc_student_portal',
        'microsoft_sign_in',
        'outlook_web',
      ]),
      observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']),
      observation(OBSERVATION_SOURCE.REMOTE_API, ['identity_api', 'mailbox']),
      observation(OBSERVATION_SOURCE.DATABASE_STATE, ['account_plugin_data']),
      observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['umgc_apply_runtime']),
    ],
  };
}

function accountSourceSection(): TaskSettingSection {
  return settingsSection({
    id: 'account',
    label: '账号',
    block: SETTING_BLOCK.ACCOUNT,
    layout: 'inline',
    items: [
      settingsField({
        key: 'account.source',
        label: '账号来源',
        flowLabel: '账号来源',
        controlType: SETTING_CONTROL.SELECT,
        capability: CAPABILITY.ACCOUNT_POOL,
        options: [
          { value: ACCOUNT_POOL_OUTLOOK, label: 'Outlook' },
          { value: ACCOUNT_POOL_OUTLOOK_ALIAS, label: 'Outlook 别名' },
          { value: ACCOUNT_POOL_GOOGLE, label: 'Google' },
          { value: ACCOUNT_POOL_CLOUDFLARE, label: 'Cloudflare' },
          { value: ACCOUNT_POOL_ICLOUD, label: 'iCloud' },
          { value: ACCOUNT_SOURCE_MANUAL, label: '手动填写' },
        ],
      }),
    ],
  });
}

function selectCourseAccountSourceSection(): TaskSettingSection {
  return settingsSection({
    id: 'account',
    label: '账号',
    block: SETTING_BLOCK.ACCOUNT,
    layout: 'inline',
    items: [
      settingsField({
        key: 'account.source',
        label: '账号来源',
        flowLabel: '账号来源',
        controlType: SETTING_CONTROL.SELECT,
        capability: CAPABILITY.ACCOUNT_POOL,
        options: [
          { value: ACCOUNT_POOL_UMGC, label: 'UMGC' },
          { value: ACCOUNT_SOURCE_MANUAL, label: '手动填写' },
        ],
      }),
    ],
  });
}

function statusFilterSettingsSection(): TaskSettingSection {
  return settingsSection({
    id: 'umgc_status_filter',
    label: 'UMGC 状态筛选',
    layout: 'grouped-inline',
    visibility: {
      all: [
        { key: 'account.source', op: VISIBILITY_OP.NOT_IN, values: [ACCOUNT_SOURCE_MANUAL] },
        { key: 'account.accountSelectionMode', op: VISIBILITY_OP.NOT_IN, values: [ACCOUNT_SELECTION_GENERATE] },
      ],
    },
    items: [
      settingsField({
        key: `module.${MODULE_SETTING_STATUS_FILTER_MODE}`,
        label: '筛选作用',
        flowLabel: '筛选作用',
        controlType: SETTING_CONTROL.SELECT,
        capability: CAPABILITY.ACCOUNT_POOL,
        options: [
          { value: ACCOUNT_FILTER_MODE_INCLUDE, label: '正向' },
          { value: ACCOUNT_FILTER_MODE_EXCLUDE, label: '反向' },
        ],
        meta: { row: 1 },
      }),
      settingsField({
        key: `module.${MODULE_SETTING_APPLY_STATUS_FILTERS}`,
        label: '申请状态',
        flowLabel: 'UMGC申请状态',
        controlType: SETTING_CONTROL.MULTI_SELECT,
        optionsSource: OPTIONS_SOURCE.ACCOUNT_PLUGIN_FIELD,
        capability: CAPABILITY.ACCOUNT_POOL,
        meta: {
          row: 1,
          pluginFieldKey: ACCOUNT_FIELD_APPLY_STATUS,
          displayCountLabel: '状态',
          placeholder: '添加状态',
        },
      }),
    ],
  });
}

function umgcApplySettingsSchema(): TaskSettingSection[] {
  return [
    accountSourceSection(),
    statusFilterSettingsSection(),
    settingsSection({ id: 'proxy', label: '代理设置', block: SETTING_BLOCK.PROXY }),
    settingsSection({
      id: 'umgc',
      label: 'UMGC 申请',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_IDENTITY_API_URL}`,
          label: '身份信息接口',
          flowLabel: '身份信息接口',
          controlType: SETTING_CONTROL.INPUT,
          layout: 'wide',
          width: 'wide',
          placeholder: DEFAULT_IDENTITY_API_URL,
        }),
        settingsField({
          key: `module.${MODULE_SETTING_SUBMISSION_TIMEOUT_SECONDS}`,
          label: '提交等待(秒)',
          flowLabel: '提交等待(秒)',
          controlType: SETTING_CONTROL.NUMBER,
          layout: 'small',
          width: 'small',
          validation: { min: 1, max: 3600 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_TUITION_RATE}`,
          label: '学费档位',
          flowLabel: '学费档位',
          controlType: SETTING_CONTROL.SELECT,
          options: [
            { value: TUITION_RATE_EXEMPTION, label: '州外豁免' },
            { value: TUITION_RATE_OUT_OF_STATE, label: '州外' },
            { value: TUITION_RATE_IN_STATE, label: '州内' },
          ],
        }),
        settingsField({
          key: `module.${MODULE_SETTING_FINANCE_OPTION}`,
          label: '付费方式',
          flowLabel: '付费方式',
          controlType: SETTING_CONTROL.MULTI_SELECT,
          options: [
            { value: FINANCE_OPTION_SELF_PAY, label: '自费' },
            { value: FINANCE_OPTION_FINANCIAL_AID, label: '助学金' },
            { value: FINANCE_OPTION_MONTHLY_PLAN, label: '月付计划' },
            { value: FINANCE_OPTION_UNSURE, label: '尚未决定' },
          ],
        }),
        settingsField({
          key: `module.${MODULE_SETTING_DEGREE_LEVEL}`,
          label: '学位层级',
          flowLabel: '学位层级',
          controlType: SETTING_CONTROL.INPUT,
          placeholder: DEFAULT_DEGREE_LEVEL,
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LEARNING_PROGRAM}`,
          label: '专业/证书',
          flowLabel: '专业/证书',
          controlType: SETTING_CONTROL.INPUT,
          layout: 'wide',
          width: 'wide',
          placeholder: DEFAULT_LEARNING_PROGRAM,
        }),
        settingsField({
          key: `module.${MODULE_SETTING_HIGH_SCHOOL_TYPE}`,
          label: '高中教育类型',
          flowLabel: '高中教育类型',
          controlType: SETTING_CONTROL.INPUT,
          placeholder: DEFAULT_HIGH_SCHOOL_TYPE,
        }),
        settingsField({
          key: `module.${MODULE_SETTING_INTEREST_DEGREE}`,
          label: '意向学位',
          flowLabel: '意向学位',
          controlType: SETTING_CONTROL.INPUT,
          placeholder: DEFAULT_INTEREST_DEGREE,
        }),
        settingsField({
          key: `module.${MODULE_SETTING_INTEREST_ACADEMIC_AREA}`,
          label: '意向领域',
          flowLabel: '意向领域',
          controlType: SETTING_CONTROL.INPUT,
          layout: 'wide',
          width: 'wide',
          placeholder: DEFAULT_INTEREST_ACADEMIC_AREA,
        }),
      ],
    }),
  ];
}

function umgcUpdateStatusSettingsSchema(): TaskSettingSection[] {
  return [accountSourceSection(), statusFilterSettingsSection()];
}

function umgcSelectCourseSettingsSchema(): TaskSettingSection[] {
  return [
    selectCourseAccountSourceSection(),
    statusFilterSettingsSection(),
    settingsSection({ id: 'proxy', label: '代理设置', block: SETTING_BLOCK.PROXY }),
    settingsSection({
      id: 'umgc',
      label: 'UMGC 选课',
      layout: 'inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_COURSE_KEYWORD}`,
          label: '课程关键字',
          flowLabel: '课程关键字',
          controlType: SETTING_CONTROL.INPUT,
          placeholder: DEFAULT_COURSE_KEYWORD,
        }),
        settingsField({
          key: `module.${MODULE_SETTING_CLASS_FORMAT}`,
          label: '班级形式',
          flowLabel: '班级形式',
          controlType: SETTING_CONTROL.SELECT,
          options: [
            { value: CLASS_FORMAT_ONLINE, label: '在线' },
            { value: CLASS_FORMAT_ONSITE, label: '现场' },
          ],
        }),
      ],
    }),
  ];
}

function umgcSetForwardingSettingsSchema(): TaskSettingSection[] {
  return [
    selectCourseAccountSourceSection(),
    statusFilterSettingsSection(),
    settingsSection({ id: 'proxy', label: '代理设置', block: SETTING_BLOCK.PROXY }),
  ];
}

export function modules(): ModuleDefinition[] {
  const tt = taskTypeDefinition();
  return [
    {
      id: MODULE_UMGC,
      name: 'UMGC',
      type: tt.id,
      typeDefinition: tt,
      defaultWorkflow: WORKFLOW_UMGC_APPLY,
      workflows: [
        {
          id: WORKFLOW_UMGC_APPLY,
          label: 'umgc申请',
          runtimeRequirements: { accountPool: true, browser: true, mail: true, proxy: true },
          settingsSchema: umgcApplySettingsSchema(),
        },
        {
          id: WORKFLOW_UMGC_UPDATE_STATUS,
          label: '更新申请状态',
          runtimeRequirements: { accountPool: true, mail: true },
          settingsSchema: umgcUpdateStatusSettingsSchema(),
        },
        {
          id: WORKFLOW_UMGC_SELECT_COURSE,
          label: '选择课程',
          runtimeRequirements: { accountPool: true, browser: true, proxy: true },
          settingsSchema: umgcSelectCourseSettingsSchema(),
        },
        {
          id: WORKFLOW_UMGC_SET_FORWARDING,
          label: '设置转发邮箱',
          runtimeRequirements: { accountPool: true, browser: true, proxy: true },
          settingsSchema: umgcSetForwardingSettingsSchema(),
        },
      ],
    },
  ];
}

export function taskTypes(): TaskTypeDefinition[] {
  return [taskTypeDefinition()];
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function moduleString(values: Record<string, unknown> | null | undefined, key: string): string {
  if (!values || values[key] === undefined || values[key] === null) {
    return '';
  }
  return String(values[key]).trim();
}

export function moduleStringList(values: Record<string, unknown> | null | undefined, key: string): string[] {
  if (!values) return [];
  const raw = values[key];
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === 'string');
  }
  if (typeof raw === 'string') {
    return raw.trim() === '' ? [] : [raw];
  }
  return [];
}

export function defaultApplyStatusFiltersForWorkflow(workflow: string): string[] {
  switch (workflow.trim()) {
    case WORKFLOW_UMGC_UPDATE_STATUS:
      return [UMGC_APPLY_APPLIED];
    case WORKFLOW_UMGC_SELECT_COURSE:
      return [UMGC_APPLY_APPROVED];
    case WORKFLOW_UMGC_SET_FORWARDING:
      return [UMGC_APPLY_ENROLLED];
    default:
      return [UMGC_APPLY_PENDING, UMGC_APPLY_REGISTERED];
  }
}

function defaultModule(workflow: string): Record<string, unknown> {
  return {
    [MODULE_SETTING_STATUS_FILTER_MODE]: ACCOUNT_FILTER_MODE_INCLUDE,
    [MODULE_SETTING_APPLY_STATUS_FILTERS]: defaultApplyStatusFiltersForWorkflow(workflow),
    [MODULE_SETTING_IDENTITY_API_URL]: DEFAULT_IDENTITY_API_URL,
    [MODULE_SETTING_SUBMISSION_TIMEOUT_SECONDS]: DEFAULT_SUBMISSION_TIMEOUT_SECONDS,
    [MODULE_SETTING_CLASS_FORMAT]: DEFAULT_CLASS_FORMAT,
    [MODULE_SETTING_COURSE_KEYWORD]: DEFAULT_COURSE_KEYWORD,
    [MODULE_SETTING_TUITION_RATE]: DEFAULT_TUITION_RATE,
    [MODULE_SETTING_FINANCE_OPTION]: DEFAULT_FINANCE_OPTION,
    [MODULE_SETTING_DEGREE_LEVEL]: DEFAULT_DEGREE_LEVEL,
    [MODULE_SETTING_LEARNING_PROGRAM]: DEFAULT_LEARNING_PROGRAM,
    [MODULE_SETTING_HIGH_SCHOOL_TYPE]: DEFAULT_HIGH_SCHOOL_TYPE,
    [MODULE_SETTING_INTEREST_DEGREE]: DEFAULT_INTEREST_DEGREE,
    [MODULE_SETTING_INTEREST_ACADEMIC_AREA]: DEFAULT_INTEREST_ACADEMIC_AREA,
  };
}

export function defaultConfig(): TaskConfig {
  const mod = defaultModule('');
  delete mod[MODULE_SETTING_APPLY_STATUS_FILTERS];
  return {
    runtime: { workflow: WORKFLOW_UMGC_APPLY, executionRange: 'full' },
    module: mod,
    account: {
      source: ACCOUNT_POOL_OUTLOOK,
      accountSelectionMode: ACCOUNT_SELECTION_AUTO,
      statusFilters: [ACCOUNT_STATUS_NORMAL],
      emailCodeTimeoutSeconds: DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
    },
    proxy: {
      source: 'none',
      rotationInterval: 1,
    },
  };
}

function workflowUsesStudentAccount(workflow: string): boolean {
  const w = workflow.trim();
  return w === WORKFLOW_UMGC_SELECT_COURSE || w === WORKFLOW_UMGC_SET_FORWARDING;
}

function normalizePoolName(pool: string): string {
  const p = pool.trim().toLowerCase();
  if (p === 'hotmail') return ACCOUNT_POOL_OUTLOOK;
  if (p === 'gmail') return ACCOUNT_POOL_GOOGLE;
  return p;
}

function normalizeAccountSettings(
  raw: Record<string, unknown> | undefined,
  workflow: string,
): Record<string, unknown> {
  const acc = raw ? { ...raw } : {};
  let source = typeof acc.source === 'string' ? acc.source.trim().toLowerCase() : '';
  if (source !== '' && source !== ACCOUNT_SOURCE_MANUAL) {
    source = normalizePoolName(source);
  }
  if (workflowUsesStudentAccount(workflow) && source !== ACCOUNT_SOURCE_MANUAL) {
    source = ACCOUNT_POOL_UMGC;
  }
  if (source === '') {
    source = ACCOUNT_POOL_OUTLOOK;
  }
  acc.source = source;
  const mode =
    typeof acc.accountSelectionMode === 'string' &&
    acc.accountSelectionMode.trim().toLowerCase() === ACCOUNT_SELECTION_GENERATE
      ? ACCOUNT_SELECTION_GENERATE
      : ACCOUNT_SELECTION_AUTO;
  acc.accountSelectionMode = mode;
  if (Array.isArray(acc.statusFilters)) {
    acc.statusFilters = acc.statusFilters
      .map((v) => String(v ?? '').trim().toLowerCase())
      .filter((v, i, a) => v !== '' && a.indexOf(v) === i);
  }
  if (Array.isArray(acc.groupFilters)) {
    acc.groupFilters = acc.groupFilters
      .map((v) => String(v ?? '').trim())
      .filter((v, i, a) => v !== '' && a.indexOf(v) === i);
  }
  const timeout =
    typeof acc.emailCodeTimeoutSeconds === 'number'
      ? Math.trunc(acc.emailCodeTimeoutSeconds)
      : Number.parseInt(String(acc.emailCodeTimeoutSeconds ?? ''), 10);
  acc.emailCodeTimeoutSeconds =
    Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS;
  return acc;
}

function normalizeProxySettings(raw: Record<string, unknown> | undefined): Record<string, unknown> {
  const cfg = raw ? { ...raw } : {};
  const source = typeof cfg.source === 'string' ? cfg.source.trim().toLowerCase() : '';
  cfg.source = source || 'none';
  const interval = typeof cfg.rotationInterval === 'number' ? Math.trunc(cfg.rotationInterval) : 0;
  cfg.rotationInterval = interval <= 0 ? 1 : interval;
  return cfg;
}

function normalizeStatusFilterListValue(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return value;
    out.push(item.trim().toLowerCase());
  }
  return out;
}

function normalizeModule(input: Record<string, unknown> | undefined, workflow: string): Record<string, unknown> {
  const result = defaultModule(workflow);
  if (!input) return result;

  if (Object.prototype.hasOwnProperty.call(input, MODULE_SETTING_STATUS_FILTER_MODE)) {
    const val = input[MODULE_SETTING_STATUS_FILTER_MODE];
    result[MODULE_SETTING_STATUS_FILTER_MODE] =
      typeof val === 'string' ? val.trim().toLowerCase() : val;
  }
  if (Object.prototype.hasOwnProperty.call(input, MODULE_SETTING_APPLY_STATUS_FILTERS)) {
    result[MODULE_SETTING_APPLY_STATUS_FILTERS] = normalizeStatusFilterListValue(
      input[MODULE_SETTING_APPLY_STATUS_FILTERS],
    );
  }
  const identityURL = moduleString(input, MODULE_SETTING_IDENTITY_API_URL);
  if (identityURL !== '') {
    result[MODULE_SETTING_IDENTITY_API_URL] = identityURL;
  }
  const rawTimeout = moduleString(input, MODULE_SETTING_SUBMISSION_TIMEOUT_SECONDS);
  if (/^-?\d+$/.test(rawTimeout)) {
    result[MODULE_SETTING_SUBMISSION_TIMEOUT_SECONDS] = Number.parseInt(rawTimeout, 10);
  }
  const format = moduleString(input, MODULE_SETTING_CLASS_FORMAT).toLowerCase();
  if (format !== '') {
    result[MODULE_SETTING_CLASS_FORMAT] = format;
  }
  const keyword = moduleString(input, MODULE_SETTING_COURSE_KEYWORD);
  if (keyword !== '') {
    result[MODULE_SETTING_COURSE_KEYWORD] = keyword;
  }
  const rate = moduleString(input, MODULE_SETTING_TUITION_RATE).toLowerCase();
  if (rate !== '') {
    result[MODULE_SETTING_TUITION_RATE] = rate;
  }
  const financeOptions = moduleStringList(input, MODULE_SETTING_FINANCE_OPTION);
  if (financeOptions.length > 0) {
    result[MODULE_SETTING_FINANCE_OPTION] = financeOptions.map((o) => o.trim().toLowerCase());
  }
  for (const key of [
    MODULE_SETTING_DEGREE_LEVEL,
    MODULE_SETTING_LEARNING_PROGRAM,
    MODULE_SETTING_HIGH_SCHOOL_TYPE,
    MODULE_SETTING_INTEREST_DEGREE,
    MODULE_SETTING_INTEREST_ACADEMIC_AREA,
  ]) {
    const val = moduleString(input, key);
    if (val !== '') {
      result[key] = val;
    }
  }
  return result;
}

export function normalizeConfig(rawConfig: TaskConfig): TaskConfig {
  const runtimeRaw = isPlainRecord(rawConfig?.runtime) ? { ...rawConfig.runtime } : {};
  const workflow = typeof runtimeRaw.workflow === 'string' ? runtimeRaw.workflow.trim() : '';
  const moduleRaw = isPlainRecord(rawConfig?.module) ? rawConfig.module : undefined;
  return {
    ...(isPlainRecord(rawConfig) ? rawConfig : {}),
    runtime: {
      ...runtimeRaw,
      workflow: workflow || WORKFLOW_UMGC_APPLY,
      executionRange:
        typeof runtimeRaw.executionRange === 'string' && runtimeRaw.executionRange.trim() !== ''
          ? runtimeRaw.executionRange.trim().toLowerCase()
          : 'full',
    },
    account: normalizeAccountSettings(
      isPlainRecord(rawConfig?.account) ? rawConfig.account : undefined,
      workflow,
    ),
    proxy: normalizeProxySettings(isPlainRecord(rawConfig?.proxy) ? rawConfig.proxy : undefined),
    module: normalizeModule(moduleRaw, workflow),
  };
}

export function statusFilterValues(value: unknown): { values: string[]; ok: boolean } {
  if (!Array.isArray(value)) {
    return { values: [], ok: false };
  }
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      return { values: [], ok: false };
    }
    out.push(item);
  }
  return { values: out, ok: true };
}

const VALID_APPLY_STATUSES = new Set([
  UMGC_APPLY_PENDING,
  UMGC_APPLY_REGISTERED,
  UMGC_APPLY_APPLIED,
  UMGC_APPLY_APPROVED,
  UMGC_APPLY_ENROLLED,
  UMGC_APPLY_FORWARDED,
  UMGC_APPLY_MAILBOX_UNAVAILABLE,
  UMGC_APPLY_FAILED,
]);

function validateStatusFilterConfig(values: Record<string, unknown>): void {
  if (Object.prototype.hasOwnProperty.call(values, MODULE_SETTING_STATUS_FILTER_MODE)) {
    const rawMode = values[MODULE_SETTING_STATUS_FILTER_MODE];
    if (typeof rawMode !== 'string') {
      throw new Error('UMGC status filter mode must be a string');
    }
    if (rawMode !== ACCOUNT_FILTER_MODE_INCLUDE && rawMode !== ACCOUNT_FILTER_MODE_EXCLUDE) {
      throw new Error(`unsupported UMGC status filter mode: ${rawMode.trim()}`);
    }
  }
  if (Object.prototype.hasOwnProperty.call(values, MODULE_SETTING_APPLY_STATUS_FILTERS)) {
    const parsed = statusFilterValues(values[MODULE_SETTING_APPLY_STATUS_FILTERS]);
    if (!parsed.ok) {
      throw new Error('UMGC apply status filters must be a string list');
    }
    for (const val of parsed.values) {
      if (!VALID_APPLY_STATUSES.has(val)) {
        throw new Error(`unsupported UMGC apply status filter: ${val}`);
      }
    }
  }
}

export function submissionTimeoutSeconds(values: Record<string, unknown>): number {
  const raw = moduleString(values, MODULE_SETTING_SUBMISSION_TIMEOUT_SECONDS);
  if (!/^-?\d+$/.test(raw)) {
    throw new Error('UMGC 提交等待超时必须大于 0');
  }
  const seconds = Number.parseInt(raw, 10);
  if (seconds <= 0) {
    throw new Error('UMGC 提交等待超时必须大于 0');
  }
  return seconds;
}

export function identityAPIURL(values: Record<string, unknown>): string {
  return moduleString(values, MODULE_SETTING_IDENTITY_API_URL);
}

export function classFormat(values: Record<string, unknown>): string {
  const format = moduleString(values, MODULE_SETTING_CLASS_FORMAT).toLowerCase();
  if (format === CLASS_FORMAT_ONLINE || format === CLASS_FORMAT_ONSITE) {
    return format;
  }
  throw new Error(`UMGC 班级形式只能是 ${CLASS_FORMAT_ONLINE} 或 ${CLASS_FORMAT_ONSITE}`);
}

export function courseKeyword(values: Record<string, unknown>): string {
  const keyword = moduleString(values, MODULE_SETTING_COURSE_KEYWORD);
  if (keyword === '') {
    throw new Error('UMGC 课程关键字不能为空');
  }
  return keyword;
}

export function tuitionRate(values: Record<string, unknown>): string {
  const rate = moduleString(values, MODULE_SETTING_TUITION_RATE).toLowerCase();
  if (
    rate === TUITION_RATE_IN_STATE ||
    rate === TUITION_RATE_OUT_OF_STATE ||
    rate === TUITION_RATE_EXEMPTION
  ) {
    return rate;
  }
  throw new Error(
    `UMGC 学费档位只能是 ${TUITION_RATE_IN_STATE}、${TUITION_RATE_OUT_OF_STATE} 或 ${TUITION_RATE_EXEMPTION}`,
  );
}

const ALLOWED_FINANCE_OPTIONS = new Set([
  FINANCE_OPTION_SELF_PAY,
  FINANCE_OPTION_FINANCIAL_AID,
  FINANCE_OPTION_MONTHLY_PLAN,
  FINANCE_OPTION_UNSURE,
]);

export function financeOptions(values: Record<string, unknown>): string[] {
  const raw = moduleStringList(values, MODULE_SETTING_FINANCE_OPTION);
  if (raw.length === 0) {
    return [DEFAULT_FINANCE_OPTION];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const option = item.trim().toLowerCase();
    if (option === '') continue;
    if (!ALLOWED_FINANCE_OPTIONS.has(option)) {
      throw new Error(
        `UMGC 付费方式只能是 ${FINANCE_OPTION_SELF_PAY}、${FINANCE_OPTION_FINANCIAL_AID}、${FINANCE_OPTION_MONTHLY_PLAN} 或 ${FINANCE_OPTION_UNSURE}，收到 ${JSON.stringify(item)}`,
      );
    }
    if (seen.has(option)) continue;
    seen.add(option);
    result.push(option);
  }
  if (result.length === 0) {
    return [DEFAULT_FINANCE_OPTION];
  }
  if (result.length > 2) {
    throw new Error(`UMGC 付费方式最多勾 2 项，收到 ${result.length} 项`);
  }
  return result;
}

export function studyPlanChoice(values: Record<string, unknown>): {
  degreeLevel: string;
  program: string;
  highSchool: string;
} {
  let degreeLevel = moduleString(values, MODULE_SETTING_DEGREE_LEVEL);
  if (degreeLevel === '') degreeLevel = DEFAULT_DEGREE_LEVEL;
  const lower = degreeLevel.toLowerCase();
  if (lower.includes('graduate') && !lower.includes('undergraduate')) {
    throw new Error(`UMGC 学位层级不能选研究生: ${degreeLevel}`);
  }
  let program = moduleString(values, MODULE_SETTING_LEARNING_PROGRAM);
  if (program === '') program = DEFAULT_LEARNING_PROGRAM;
  let highSchool = moduleString(values, MODULE_SETTING_HIGH_SCHOOL_TYPE);
  if (highSchool === '') highSchool = DEFAULT_HIGH_SCHOOL_TYPE;
  return { degreeLevel, program, highSchool };
}

export function interestChoice(values: Record<string, unknown>): {
  degree: string;
  area: string;
} {
  let degree = moduleString(values, MODULE_SETTING_INTEREST_DEGREE);
  if (degree === '') degree = DEFAULT_INTEREST_DEGREE;
  const lower = degree.toLowerCase();
  if (lower === "graduate/master's" || lower === 'doctorate') {
    throw new Error(`UMGC 意向学位不能选研究生或博士: ${degree}`);
  }
  let area = moduleString(values, MODULE_SETTING_INTEREST_ACADEMIC_AREA);
  if (area === '') area = DEFAULT_INTEREST_ACADEMIC_AREA;
  return { degree, area };
}

export function validateConfig(rawConfig: TaskConfig): void {
  if (!isPlainRecord(rawConfig?.module)) {
    throw new Error('学生模块配置缺失');
  }
  const moduleCfg = rawConfig.module;
  validateStatusFilterConfig(moduleCfg);

  const workflow =
    isPlainRecord(rawConfig?.runtime) && typeof rawConfig.runtime.workflow === 'string'
      ? rawConfig.runtime.workflow.trim()
      : '';
  switch (workflow) {
    case WORKFLOW_UMGC_UPDATE_STATUS:
    case WORKFLOW_UMGC_SET_FORWARDING:
      return;
    case WORKFLOW_UMGC_SELECT_COURSE:
      classFormat(moduleCfg);
      courseKeyword(moduleCfg);
      return;
    default: {
      const identityURL = identityAPIURL(moduleCfg);
      let parsed: URL;
      try {
        parsed = new URL(identityURL);
      } catch (err) {
        throw new Error(
          `UMGC 身份信息接口地址无效: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (!parsed.protocol || !parsed.host) {
        throw new Error('UMGC 身份信息接口地址无效: 缺少 scheme 或 host');
      }
      submissionTimeoutSeconds(moduleCfg);
      tuitionRate(moduleCfg);
      financeOptions(moduleCfg);
      studyPlanChoice(moduleCfg);
      interestChoice(moduleCfg);
    }
  }
}

export function settingConfigValues(
  config: TaskConfig,
  key: string,
): { values: string[]; handled: boolean } {
  const trimmed = String(key ?? '').trim();
  if (!trimmed.startsWith('module.')) {
    return { values: [], handled: false };
  }
  const field = trimmed.slice('module.'.length);
  const moduleCfg = isPlainRecord(config?.module) ? config.module : {};
  const raw = moduleCfg[field];
  if (raw === undefined || raw === null) {
    return { values: [], handled: true };
  }
  if (typeof raw === 'boolean') {
    return { values: [raw ? 'true' : 'false'], handled: true };
  }
  if (Array.isArray(raw)) {
    return {
      values: raw.map((v) => String(v ?? '').trim()).filter((v) => v !== ''),
      handled: true,
    };
  }
  const text = String(raw).trim();
  return { values: text === '' ? [] : [text], handled: true };
}

export function runtimeRequirements(_config: TaskConfig): {
  requirements: RuntimeRequirements;
  handled: boolean;
} {
  return { requirements: {}, handled: false };
}

export type SettingOptionItem = SettingOption;
