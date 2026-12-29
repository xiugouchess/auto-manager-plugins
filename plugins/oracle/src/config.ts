import {
  AmError,
  DescribeResponse,
  ModuleDefinition,
  QuickFillRequest,
  QuickFillResponse,
  RuntimeRequirements,
  TaskNodeRegistration,
  TaskTypeDefinition,
  WorkflowDefinition,
} from '@am/sdk';
import {
  CAPABILITY,
  EXECUTION_KIND,
  OBSERVATION_SOURCE,
  POOL,
  PROGRESS_LOG_PROJECTION,
  PROGRESS_LOG_SCOPE,
  SETTING_BLOCK,
  SETTING_CONTROL,
  STATS_AGGREGATION_STRATEGY,
  SettingOption,
  TaskConfig,
  TaskSettingItem,
  TaskSettingSection,
  VISIBILITY_OP,
  configHelpers,
  nodeDefinition,
  normalizeCommonConfig,
  observation,
  settingsField,
  settingsSection,
  workflowTransitions,
} from '@am/compat';
import {
  ACCOUNT_SELECTION_AUTO,
  ACCOUNT_SOURCE_MANUAL,
  DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
  HANDLER_CHECK_RESULT,
  HANDLER_CLOSE_PAYMENT,
  HANDLER_COMPLETE,
  HANDLER_DIAGNOSTIC_COMPLETE,
  HANDLER_DIAGNOSTIC_FILL_IDENTITY,
  HANDLER_DIAGNOSTIC_INITIALIZE,
  HANDLER_DIAGNOSTIC_OPEN_SIGNUP,
  HANDLER_DIAGNOSTIC_SOLVE_CAPTCHA,
  HANDLER_FILL_ACCOUNT,
  HANDLER_FILL_ADDRESS,
  HANDLER_FILL_IDENTITY,
  HANDLER_FILL_PAYMENT,
  HANDLER_INITIALIZE,
  HANDLER_LAUNCH_ACQUIRE_PROXY,
  HANDLER_LAUNCH_COMPLETE,
  HANDLER_LAUNCH_CREATE_INSTANCE,
  HANDLER_LAUNCH_DISCOVER_RESOURCES,
  HANDLER_LAUNCH_INITIALIZE,
  HANDLER_OPEN_PAYMENT,
  HANDLER_OPEN_SIGNUP,
  HANDLER_OPEN_VERIFICATION,
  HANDLER_READ_VERIFICATION,
  HANDLER_SELECT_HOME_REGION,
  HANDLER_SEND_VERIFICATION,
  HANDLER_SOLVE_CAPTCHA,
  HANDLER_SUBMIT_REGISTRATION,
  HANDLER_WAIT_FOR_INSPECTION,
  LAUNCH_DEFAULT_ARM_MEMORY_GB,
  LAUNCH_DEFAULT_ARM_OCPUS,
  LAUNCH_DEFAULT_BOOT_VOLUME_GB,
  LAUNCH_DEFAULT_MULTI_AD_DELAY_MAX_SECONDS,
  LAUNCH_DEFAULT_MULTI_AD_DELAY_MIN_SECONDS,
  LAUNCH_DEFAULT_RETRY_MAX_SECONDS,
  LAUNCH_DEFAULT_RETRY_MIN_SECONDS,
  LAUNCH_OS_UBUNTU_24_04_MINIMAL,
  LAUNCH_SHAPE_TYPE_AMD,
  LAUNCH_SHAPE_TYPE_ARM,
  MODULE_ORACLE,
  MODULE_ORACLE_REGISTRATION_DIAGNOSTIC,
  MODULE_SETTING_ADDRESS1,
  MODULE_SETTING_BILLING_COUNTRY,
  MODULE_SETTING_CARD_CVN,
  MODULE_SETTING_CARD_NUMBER,
  MODULE_SETTING_CARD_TYPE,
  MODULE_SETTING_CITY,
  MODULE_SETTING_DEPARTMENT_NAME,
  MODULE_SETTING_EXPIRY_MONTH,
  MODULE_SETTING_EXPIRY_YEAR,
  MODULE_SETTING_FIRST_NAME,
  MODULE_SETTING_HOME_REGION,
  MODULE_SETTING_JOB_TITLE,
  MODULE_SETTING_LAST_NAME,
  MODULE_SETTING_LAUNCH_AD,
  MODULE_SETTING_LAUNCH_BOOT_VOLUME_GB,
  MODULE_SETTING_LAUNCH_DISPLAY_NAME,
  MODULE_SETTING_LAUNCH_IMAGE_ID,
  MODULE_SETTING_LAUNCH_MEMORY_GB,
  MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED,
  MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS,
  MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS,
  MODULE_SETTING_LAUNCH_OCPUS,
  MODULE_SETTING_LAUNCH_OS_PRESET,
  MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS,
  MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS,
  MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS,
  MODULE_SETTING_LAUNCH_SHAPE_TYPE,
  MODULE_SETTING_LAUNCH_SSH_PRIVATE_KEY,
  MODULE_SETTING_LAUNCH_SSH_PUBLIC_KEY,
  MODULE_SETTING_LAUNCH_SUBNET_ID,
  MODULE_SETTING_OCI_COMPARTMENT_ID,
  MODULE_SETTING_OCI_FINGERPRINT,
  MODULE_SETTING_OCI_PRIVATE_KEY,
  MODULE_SETTING_OCI_REGION,
  MODULE_SETTING_OCI_TENANCY,
  MODULE_SETTING_OCI_USER,
  MODULE_SETTING_PASSWORD,
  MODULE_SETTING_PHONE_NUMBER,
  MODULE_SETTING_POSTAL_CODE,
  MODULE_SETTING_PROVINCE,
  NODE_CHECK_RESULT,
  NODE_CLOSE_PAYMENT,
  NODE_COMPLETE,
  NODE_DIAGNOSTIC_COMPLETE,
  NODE_DIAGNOSTIC_FILL_IDENTITY,
  NODE_DIAGNOSTIC_INITIALIZE,
  NODE_DIAGNOSTIC_OPEN_SIGNUP,
  NODE_DIAGNOSTIC_SOLVE_CAPTCHA,
  NODE_FILL_ACCOUNT,
  NODE_FILL_ADDRESS,
  NODE_FILL_IDENTITY,
  NODE_FILL_PAYMENT,
  NODE_INITIALIZE,
  NODE_LAUNCH_ACQUIRE_PROXY,
  NODE_LAUNCH_COMPLETE,
  NODE_LAUNCH_CREATE_INSTANCE,
  NODE_LAUNCH_DISCOVER_RESOURCES,
  NODE_LAUNCH_INITIALIZE,
  NODE_OPEN_PAYMENT,
  NODE_OPEN_SIGNUP,
  NODE_OPEN_VERIFICATION,
  NODE_READ_VERIFICATION,
  NODE_SELECT_HOME_REGION,
  NODE_SEND_VERIFICATION,
  NODE_SOLVE_CAPTCHA,
  NODE_SUBMIT_REGISTRATION,
  NODE_WAIT_FOR_INSPECTION,
  QUICK_FILL_OCI_CONFIG,
  RESULT_CODE_ALREADY_LAUNCHED,
  SIGNAL_ALREADY_LAUNCHED,
  SIGNAL_EMAIL_VERIFICATION_FAILED,
  SIGNAL_POSSIBLE_SUCCESS,
  SIGNAL_REGISTRATION_REJECTED,
  SIGNAL_RETRY_LATER,
  TASK_TYPE_ORACLE,
  TASK_TYPE_ORACLE_REGISTRATION_DIAGNOSTIC,
  WORKFLOW_LAUNCH_INSTANCE,
  WORKFLOW_REGISTRATION,
  WORKFLOW_REGISTRATION_DIAGNOSTIC,
} from './contract.ts';
import { LAUNCH_OS_PRESETS } from './launch.ts';
import { ociConfigToQuickFillValues } from './oci_config_parser.ts';
import { billingCountryOptions, homeRegionOptions } from './options.ts';

export { MODULE_ORACLE_REGISTRATION_DIAGNOSTIC } from './contract.ts';

export const ORACLE_ACCOUNT_POOLS: string[] = [
  POOL.OUTLOOK,
  POOL.OUTLOOK_ALIAS,
  POOL.QQ,
  POOL.QQ_ALIAS,
  POOL.GOOGLE,
  POOL.CLOUDFLARE,
  POOL.ICLOUD,
];

function oracleTaskObservations() {
  return [
    observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['oracle_signup']),
    observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node', 'hcaptcha']),
    observation(OBSERVATION_SOURCE.REMOTE_API, ['mailbox', 'proxy_binding', 'oci_api']),
    observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['oracle_registration', 'oracle_launch']),
  ];
}

export function taskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_ORACLE,
    label: 'Oracle',
    accountPluginId: TASK_TYPE_ORACLE,
    accountPluginPools: [...ORACLE_ACCOUNT_POOLS],
    persistenceNamespace: TASK_TYPE_ORACLE,
    observations: oracleTaskObservations(),
  };
}

function settingItem(
  key: string,
  label: string,
  controlType: string,
  width: string,
  row: number,
  options?: SettingOption[],
): TaskSettingItem {
  return settingsField({
    key: `module.${key}`,
    label,
    flowLabel: label,
    controlType,
    width,
    ...(options ? { options } : {}),
    meta: { row },
  });
}

export function registrationSettingsSchema(): TaskSettingSection[] {
  const billingCountry = settingItem(
    MODULE_SETTING_BILLING_COUNTRY,
    '账单国家/地区',
    SETTING_CONTROL.SELECT,
    'medium',
    1,
    billingCountryOptions(),
  );
  billingCountry.meta = {
    ...(billingCountry.meta ?? {}),
    searchable: true,
    searchPlaceholder: '搜索国家',
  };

  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      layout: 'inline',
      items: [
        settingsField({
          key: 'account.source',
          label: '账号来源',
          controlType: SETTING_CONTROL.SELECT,
          capability: CAPABILITY.ACCOUNT_POOL,
          options: [
            { value: POOL.OUTLOOK, label: 'Outlook' },
            { value: POOL.OUTLOOK_ALIAS, label: 'Outlook 别名' },
            { value: POOL.QQ, label: 'QQ' },
            { value: POOL.QQ_ALIAS, label: 'QQ 别名' },
            { value: POOL.GOOGLE, label: 'Google' },
            { value: POOL.CLOUDFLARE, label: 'Cloudflare' },
            { value: POOL.ICLOUD, label: 'iCloud' },
            { value: ACCOUNT_SOURCE_MANUAL, label: '手动填写' },
          ],
        }),
      ],
    }),
    settingsSection({
      id: 'proxy',
      label: '代理设置',
      block: SETTING_BLOCK.PROXY,
    }),
    settingsSection({
      id: 'oracle_identity',
      label: '注册资料',
      layout: 'grouped-inline',
      items: [
        billingCountry,
        settingItem(MODULE_SETTING_FIRST_NAME, 'First Name', SETTING_CONTROL.INPUT, 'medium', 1),
        settingItem(MODULE_SETTING_LAST_NAME, 'Last Name', SETTING_CONTROL.INPUT, 'medium', 1),
        settingItem(MODULE_SETTING_PASSWORD, '注册密码', SETTING_CONTROL.SECRET, 'wide', 2),
        settingItem(MODULE_SETTING_HOME_REGION, '主区域', SETTING_CONTROL.SELECT, 'medium', 2, homeRegionOptions()),
        settingItem(MODULE_SETTING_DEPARTMENT_NAME, '部门名称（日本必填）', SETTING_CONTROL.INPUT, 'medium', 3),
        settingItem(MODULE_SETTING_JOB_TITLE, '职位（日本，可选）', SETTING_CONTROL.INPUT, 'medium', 3),
      ],
    }),
    settingsSection({
      id: 'oracle_address',
      label: '地址资料',
      layout: 'grouped-inline',
      items: [
        settingItem(MODULE_SETTING_ADDRESS1, '地址1', SETTING_CONTROL.INPUT, 'wide', 1),
        settingItem(MODULE_SETTING_CITY, '城市', SETTING_CONTROL.INPUT, 'medium', 2),
        settingItem(MODULE_SETTING_PROVINCE, '省份', SETTING_CONTROL.INPUT, 'medium', 2),
        settingItem(MODULE_SETTING_POSTAL_CODE, '邮编', SETTING_CONTROL.INPUT, 'medium', 2),
        settingItem(MODULE_SETTING_PHONE_NUMBER, '电话号码（不含国家区号）', SETTING_CONTROL.INPUT, 'medium', 3),
      ],
    }),
    settingsSection({
      id: 'oracle_payment',
      label: '支付资料',
      layout: 'grouped-inline',
      items: [
        settingItem(MODULE_SETTING_CARD_TYPE, '卡类型', SETTING_CONTROL.SELECT, 'medium', 1, [
          { value: 'visa', label: 'Visa' },
          { value: 'mastercard', label: 'Mastercard' },
          { value: 'amex', label: 'American Express' },
        ]),
        settingItem(MODULE_SETTING_CARD_NUMBER, '卡号', SETTING_CONTROL.SECRET, 'wide', 1),
        settingItem(MODULE_SETTING_EXPIRY_MONTH, '有效期月份', SETTING_CONTROL.INPUT, 'small', 2),
        settingItem(MODULE_SETTING_EXPIRY_YEAR, '有效期年份', SETTING_CONTROL.INPUT, 'small', 2),
        settingItem(MODULE_SETTING_CARD_CVN, 'CVN', SETTING_CONTROL.SECRET, 'small', 2),
      ],
    }),
  ];
}

const WORKFLOW_NODES = [
  { id: NODE_INITIALIZE, handler: HANDLER_INITIALIZE },
  { id: NODE_OPEN_SIGNUP, handler: HANDLER_OPEN_SIGNUP },
  { id: NODE_FILL_IDENTITY, handler: HANDLER_FILL_IDENTITY },
  { id: NODE_SOLVE_CAPTCHA, handler: HANDLER_SOLVE_CAPTCHA },
  { id: NODE_SEND_VERIFICATION, handler: HANDLER_SEND_VERIFICATION },
  { id: NODE_READ_VERIFICATION, handler: HANDLER_READ_VERIFICATION },
  { id: NODE_OPEN_VERIFICATION, handler: HANDLER_OPEN_VERIFICATION },
  { id: NODE_FILL_ACCOUNT, handler: HANDLER_FILL_ACCOUNT },
  { id: NODE_SELECT_HOME_REGION, handler: HANDLER_SELECT_HOME_REGION },
  { id: NODE_FILL_ADDRESS, handler: HANDLER_FILL_ADDRESS },
  { id: NODE_OPEN_PAYMENT, handler: HANDLER_OPEN_PAYMENT },
  { id: NODE_FILL_PAYMENT, handler: HANDLER_FILL_PAYMENT },
  { id: NODE_CLOSE_PAYMENT, handler: HANDLER_CLOSE_PAYMENT },
  { id: NODE_SUBMIT_REGISTRATION, handler: HANDLER_SUBMIT_REGISTRATION },
  { id: NODE_CHECK_RESULT, handler: HANDLER_CHECK_RESULT },
  { id: NODE_WAIT_FOR_INSPECTION, handler: HANDLER_WAIT_FOR_INSPECTION },
  { id: NODE_COMPLETE, handler: HANDLER_COMPLETE },
] as const;

function laterBusinessNodes(index: number): string[] {
  return WORKFLOW_NODES.slice(index + 1, WORKFLOW_NODES.length - 1).map((n) => n.id);
}

export function registrationWorkflow(): WorkflowDefinition {
  const statistics = [{ code: 'failure', label: '失败', resultCodes: ['failure'] }];
  const transitionList: Array<Record<string, unknown>> = [];

  for (let i = 0; i < WORKFLOW_NODES.length; i += 1) {
    const node = WORKFLOW_NODES[i];
    if (node.id === NODE_COMPLETE) {
      transitionList.push({ from: node.id, signal: 'default', endFlow: true });
      transitionList.push({ from: node.id, signal: 'failed', endFlow: true, failFlow: true });
      continue;
    }
    const failureTransition = {
      from: node.id,
      to: NODE_COMPLETE,
      signal: 'failed',
      intent: 'failed',
      skipNodeIds: laterBusinessNodes(i),
      failFlow: true,
    };
    if (node.id === NODE_CHECK_RESULT) {
      transitionList.push(failureTransition);
      transitionList.push({ ...failureTransition, signal: 'default' });
      transitionList.push({ ...failureTransition, signal: SIGNAL_EMAIL_VERIFICATION_FAILED });
      transitionList.push({ ...failureTransition, signal: SIGNAL_REGISTRATION_REJECTED });
      transitionList.push({
        from: NODE_CHECK_RESULT,
        to: NODE_WAIT_FOR_INSPECTION,
        signal: SIGNAL_POSSIBLE_SUCCESS,
        intent: 'normal',
      });
      continue;
    }
    transitionList.push({ from: node.id, to: WORKFLOW_NODES[i + 1].id, signal: 'default' });
    transitionList.push(failureTransition);
  }

  return {
    id: WORKFLOW_REGISTRATION,
    moduleId: MODULE_ORACLE,
    name: '注册',
    label: '注册',
    executionKind: EXECUTION_KIND.BROWSER,
    webSessionPersistenceModes: ['task', 'account'],
    defaultWebSessionPersistenceMode: 'task',
    runtimeRequirements: {
      accountPool: true,
      browser: true,
      hcaptchaSolver: true,
      mail: true,
      proxy: true,
    },
    settingsSchema: registrationSettingsSchema(),
    nodes: WORKFLOW_NODES.map((n) => ({ id: n.id, handler: n.handler })),
    lifecycle: {
      initializeNodeId: NODE_INITIALIZE,
      finalizeNodeId: NODE_COMPLETE,
    },
    transitions: workflowTransitions(transitionList as never),
    runStatistics: statistics,
    runInfo: statistics.map((stat) => ({ code: stat.code, label: stat.label })),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
      progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.REPLACE_BY_SLOT,
      progressLogScope: PROGRESS_LOG_SCOPE.TASK_RUN,
    },
  };
}

export function registrationDiagnosticSettingsSchema(): TaskSettingSection[] {
  const billingCountry = settingItem(
    MODULE_SETTING_BILLING_COUNTRY,
    '账单国家/地区',
    SETTING_CONTROL.SELECT,
    'medium',
    1,
    billingCountryOptions(),
  );
  billingCountry.meta = {
    ...(billingCountry.meta ?? {}),
    searchable: true,
    searchPlaceholder: '搜索国家',
  };
  return [
    settingsSection({
      id: 'account',
      label: '账号',
      block: SETTING_BLOCK.ACCOUNT,
      layout: 'inline',
      items: [
        settingsField({
          key: 'account.source',
          label: '账号来源',
          controlType: SETTING_CONTROL.SELECT,
          capability: CAPABILITY.ACCOUNT_POOL,
          options: [
            { value: POOL.OUTLOOK, label: 'Outlook' },
            { value: POOL.OUTLOOK_ALIAS, label: 'Outlook 别名' },
            { value: POOL.QQ, label: 'QQ' },
            { value: POOL.QQ_ALIAS, label: 'QQ 别名' },
            { value: POOL.GOOGLE, label: 'Google' },
            { value: POOL.CLOUDFLARE, label: 'Cloudflare' },
            { value: POOL.ICLOUD, label: 'iCloud' },
            { value: ACCOUNT_SOURCE_MANUAL, label: '手动填写' },
          ],
        }),
      ],
    }),
    settingsSection({
      id: 'proxy',
      label: '代理设置',
      block: SETTING_BLOCK.PROXY,
    }),
    settingsSection({
      id: 'oracle_diagnostic_identity',
      label: '注册资料',
      layout: 'grouped-inline',
      items: [
        billingCountry,
        settingItem(MODULE_SETTING_FIRST_NAME, 'First Name', SETTING_CONTROL.INPUT, 'medium', 1),
        settingItem(MODULE_SETTING_LAST_NAME, 'Last Name', SETTING_CONTROL.INPUT, 'medium', 1),
      ],
    }),
  ];
}

const REGISTRATION_DIAGNOSTIC_NODES = [
  { id: NODE_DIAGNOSTIC_INITIALIZE, handler: HANDLER_DIAGNOSTIC_INITIALIZE },
  { id: NODE_DIAGNOSTIC_OPEN_SIGNUP, handler: HANDLER_DIAGNOSTIC_OPEN_SIGNUP },
  { id: NODE_DIAGNOSTIC_FILL_IDENTITY, handler: HANDLER_DIAGNOSTIC_FILL_IDENTITY },
  { id: NODE_DIAGNOSTIC_SOLVE_CAPTCHA, handler: HANDLER_DIAGNOSTIC_SOLVE_CAPTCHA },
  { id: NODE_DIAGNOSTIC_COMPLETE, handler: HANDLER_DIAGNOSTIC_COMPLETE },
] as const;

export function registrationDiagnosticWorkflow(): WorkflowDefinition {
  const transitionList: Array<Record<string, unknown>> = [];
  for (let i = 0; i < REGISTRATION_DIAGNOSTIC_NODES.length; i += 1) {
    const node = REGISTRATION_DIAGNOSTIC_NODES[i];
    if (node.id === NODE_DIAGNOSTIC_COMPLETE) {
      transitionList.push({ from: node.id, signal: 'default', endFlow: true });
      transitionList.push({ from: node.id, signal: 'failed', endFlow: true, failFlow: true });
      continue;
    }
    transitionList.push({ from: node.id, to: REGISTRATION_DIAGNOSTIC_NODES[i + 1].id, signal: 'default' });
    transitionList.push({
      from: node.id,
      to: NODE_DIAGNOSTIC_COMPLETE,
      signal: 'failed',
      intent: 'failed',
      skipNodeIds: REGISTRATION_DIAGNOSTIC_NODES.slice(i + 1, -1).map((n) => n.id),
      failFlow: true,
    });
  }
  const statistics = [
    { code: 'success', label: '成功', resultCodes: ['success'] },
    { code: 'failure', label: '失败', resultCodes: ['failure'] },
  ];
  return {
    id: WORKFLOW_REGISTRATION_DIAGNOSTIC,
    moduleId: MODULE_ORACLE_REGISTRATION_DIAGNOSTIC,
    name: '3X3测试(Oracle)',
    label: '3X3测试(Oracle)',
    executionKind: EXECUTION_KIND.BROWSER,
    runtimeRequirements: {
      accountPool: true,
      browser: true,
      hcaptchaSolver: true,
      proxy: true,
    },
    settingsSchema: registrationDiagnosticSettingsSchema(),
    nodes: REGISTRATION_DIAGNOSTIC_NODES.map((n) => ({ id: n.id, handler: n.handler })),
    lifecycle: {
      initializeNodeId: NODE_DIAGNOSTIC_INITIALIZE,
      finalizeNodeId: NODE_DIAGNOSTIC_COMPLETE,
    },
    transitions: workflowTransitions(transitionList as never),
    runStatistics: statistics,
    runInfo: statistics.map((stat) => ({ code: stat.code, label: stat.label })),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
      progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.REPLACE_BY_SLOT,
      progressLogScope: PROGRESS_LOG_SCOPE.TASK_RUN,
    },
  };
}

export function registrationDiagnosticTaskTypeDefinition(): TaskTypeDefinition {
  return {
    id: TASK_TYPE_ORACLE_REGISTRATION_DIAGNOSTIC,
    label: 'hCAPTCHA',
    accountPluginId: TASK_TYPE_ORACLE_REGISTRATION_DIAGNOSTIC,
    accountPluginPools: [...ORACLE_ACCOUNT_POOLS],
    persistenceNamespace: MODULE_ORACLE_REGISTRATION_DIAGNOSTIC,
    observations: oracleTaskObservations(),
  };
}

export function launchInstanceSettingsSchema(): TaskSettingSection[] {
  const armOnlyVisibility = {
    all: [{ key: `module.${MODULE_SETTING_LAUNCH_SHAPE_TYPE}`, op: VISIBILITY_OP.IN, values: [LAUNCH_SHAPE_TYPE_ARM] }],
  };
  const multiAdDelayVisibility = {
    all: [
      {
        key: `module.${MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED}`,
        op: VISIBILITY_OP.IN,
        values: ['true'],
      },
    ],
  };
  const retryUntilSuccessVisibility = {
    all: [
      {
        key: `module.${MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS}`,
        op: VISIBILITY_OP.IN,
        values: ['true'],
      },
    ],
  };
  const privateKeyField = settingsField({
    key: `module.${MODULE_SETTING_OCI_PRIVATE_KEY}`,
    label: 'API 私钥 (PEM)',
    flowLabel: 'API 私钥',
    controlType: SETTING_CONTROL.TEXTAREA,
    width: 'wide',
    meta: {
      row: 3,
      splitMode: 'raw',
      placeholder: '粘贴无密码保护的 PEM 私钥',
    },
  });
  const sshKeyField = settingsField({
    key: `module.${MODULE_SETTING_LAUNCH_SSH_PUBLIC_KEY}`,
    label: 'SSH 公钥（留空自动生成）',
    flowLabel: 'SSH 公钥',
    controlType: SETTING_CONTROL.TEXTAREA,
    width: 'wide',
    meta: {
      row: 2,
      splitMode: 'raw',
      placeholder: 'ssh-ed25519 AAAA...（留空自动生成，开机成功后回灌）',
    },
  });
  const sshPrivateKeyField = settingsField({
    key: `module.${MODULE_SETTING_LAUNCH_SSH_PRIVATE_KEY}`,
    label: 'SSH 私钥（自动生成回灌）',
    flowLabel: 'SSH 私钥',
    controlType: SETTING_CONTROL.TEXTAREA,
    width: 'wide',
    meta: {
      row: 2,
      splitMode: 'raw',
      placeholder: '开机成功且自动生成密钥后回灌到此处（可直接查看/复制）',
    },
  });

  return [
    settingsSection({
      id: 'proxy',
      label: '代理设置',
      block: SETTING_BLOCK.PROXY,
    }),
    settingsSection({
      id: 'oracle_oci_credentials',
      label: 'Oracle API 凭据',
      layout: 'grouped-inline',
      quickFills: [
        {
          id: QUICK_FILL_OCI_CONFIG,
          label: '一键填写',
          title: '识别 Oracle API 配置',
          placeholder:
            '[DEFAULT]\nuser=ocid1.user.oc1..xxxx\nfingerprint=xx:xx:...\ntenancy=ocid1.tenancy.oc1..xxxx\nregion=us-sanjose-1',
          submitLabel: '识别并填写',
          row: 1,
        },
      ],
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_OCI_USER}`,
          label: '用户 OCID (user)',
          flowLabel: '用户 OCID',
          controlType: SETTING_CONTROL.INPUT,
          width: 'wide',
          placeholder: 'ocid1.user.oc1..',
          meta: { row: 1 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_OCI_REGION}`,
          label: '区域 (region)',
          flowLabel: '区域',
          controlType: SETTING_CONTROL.INPUT,
          width: 'medium',
          placeholder: 'us-sanjose-1',
          meta: { row: 1 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_OCI_FINGERPRINT}`,
          label: '指纹 (fingerprint)',
          flowLabel: '指纹',
          controlType: SETTING_CONTROL.INPUT,
          width: 'wide',
          placeholder: 'xx:xx:...',
          meta: { row: 2 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_OCI_TENANCY}`,
          label: '租户 OCID (tenancy)',
          flowLabel: '租户 OCID',
          controlType: SETTING_CONTROL.INPUT,
          width: 'wide',
          placeholder: 'ocid1.tenancy.oc1..',
          meta: { row: 2 },
        }),
        privateKeyField,
        settingsField({
          key: `module.${MODULE_SETTING_OCI_COMPARTMENT_ID}`,
          label: '区间 OCID（可选）',
          flowLabel: '区间 OCID',
          controlType: SETTING_CONTROL.INPUT,
          width: 'medium',
          placeholder: '留空默认同 Tenancy',
          meta: { row: 3 },
        }),
      ],
    }),
    settingsSection({
      id: 'oracle_instance_spec',
      label: '实例配置',
      layout: 'grouped-inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_LAUNCH_SHAPE_TYPE}`,
          label: '免费机型',
          flowLabel: '免费机型',
          controlType: SETTING_CONTROL.SELECT,
          options: [
            { value: LAUNCH_SHAPE_TYPE_ARM, label: 'ARM 免费机型 (A1.Flex)' },
            { value: LAUNCH_SHAPE_TYPE_AMD, label: 'AMD 免费机型 (E2.1.Micro)' },
          ],
          meta: { row: 1 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LAUNCH_OCPUS}`,
          label: '核心数 (1-4)',
          flowLabel: '核心数',
          controlType: SETTING_CONTROL.NUMBER,
          width: 'small',
          visibility: armOnlyVisibility,
          meta: { row: 1 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LAUNCH_MEMORY_GB}`,
          label: '内存 GB (6-24)',
          flowLabel: '内存 GB',
          controlType: SETTING_CONTROL.NUMBER,
          width: 'small',
          visibility: armOnlyVisibility,
          meta: { row: 1 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LAUNCH_BOOT_VOLUME_GB}`,
          label: '硬盘 GB (50-200)',
          flowLabel: '硬盘 GB',
          controlType: SETTING_CONTROL.NUMBER,
          width: 'small',
          meta: { row: 1 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LAUNCH_OS_PRESET}`,
          label: '系统镜像',
          flowLabel: '系统镜像',
          controlType: SETTING_CONTROL.SELECT,
          options: LAUNCH_OS_PRESETS.map((preset) => ({ value: preset.id, label: preset.label })),
          meta: { row: 2 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LAUNCH_DISPLAY_NAME}`,
          label: '实例名称（可选）',
          flowLabel: '实例名称',
          controlType: SETTING_CONTROL.INPUT,
          width: 'medium',
          placeholder: '留空自动命名',
          meta: { row: 2 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED}`,
          label: '多区域防并发',
          flowLabel: '多区域防并发',
          controlType: SETTING_CONTROL.SWITCH,
          meta: { row: 3 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS}`,
          label: '随机最小秒数',
          flowLabel: '最小间隔(秒)',
          controlType: SETTING_CONTROL.NUMBER,
          width: 'small',
          visibility: multiAdDelayVisibility,
          meta: { row: 3 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS}`,
          label: '随机最大秒数',
          flowLabel: '最大间隔(秒)',
          controlType: SETTING_CONTROL.NUMBER,
          width: 'small',
          visibility: multiAdDelayVisibility,
          meta: { row: 3 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS}`,
          label: '持续重试开机',
          flowLabel: '持续重试开机',
          controlType: SETTING_CONTROL.SWITCH,
          meta: { row: 4 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS}`,
          label: '轮次最小间隔(秒)',
          flowLabel: '轮次最小间隔(秒)',
          controlType: SETTING_CONTROL.NUMBER,
          width: 'small',
          visibility: retryUntilSuccessVisibility,
          meta: { row: 4 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS}`,
          label: '轮次最大间隔(秒)',
          flowLabel: '轮次最大间隔(秒)',
          controlType: SETTING_CONTROL.NUMBER,
          width: 'small',
          visibility: retryUntilSuccessVisibility,
          meta: { row: 4 },
        }),
      ],
    }),
    settingsSection({
      id: 'oracle_instance_advanced',
      label: '资源覆盖（可选）',
      layout: 'grouped-inline',
      items: [
        settingsField({
          key: `module.${MODULE_SETTING_LAUNCH_AD}`,
          label: '指定可用区 AD',
          flowLabel: '可用区 AD',
          controlType: SETTING_CONTROL.INPUT,
          width: 'medium',
          placeholder: '留空自动探测，开机成功后回灌',
          meta: { row: 1 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LAUNCH_SUBNET_ID}`,
          label: '指定子网 OCID',
          flowLabel: '子网 OCID',
          controlType: SETTING_CONTROL.INPUT,
          width: 'wide',
          placeholder: '留空自动查首个公网子网，开机成功后回灌',
          meta: { row: 1 },
        }),
        settingsField({
          key: `module.${MODULE_SETTING_LAUNCH_IMAGE_ID}`,
          label: '指定镜像 OCID',
          flowLabel: '镜像 OCID',
          controlType: SETTING_CONTROL.INPUT,
          width: 'wide',
          placeholder: '留空按系统与机型拉取，开机成功后回灌',
          meta: { row: 1 },
        }),
        sshKeyField,
        sshPrivateKeyField,
      ],
    }),
  ];
}

const LAUNCH_WORKFLOW_NODES = [
  { id: NODE_LAUNCH_INITIALIZE, handler: HANDLER_LAUNCH_INITIALIZE },
  { id: NODE_LAUNCH_ACQUIRE_PROXY, handler: HANDLER_LAUNCH_ACQUIRE_PROXY },
  { id: NODE_LAUNCH_DISCOVER_RESOURCES, handler: HANDLER_LAUNCH_DISCOVER_RESOURCES },
  { id: NODE_LAUNCH_CREATE_INSTANCE, handler: HANDLER_LAUNCH_CREATE_INSTANCE },
  { id: NODE_LAUNCH_COMPLETE, handler: HANDLER_LAUNCH_COMPLETE },
] as const;

export function launchInstanceWorkflow(): WorkflowDefinition {
  const statistics = [
    { code: 'success', label: '开机成功', resultCodes: ['success'] },
    { code: RESULT_CODE_ALREADY_LAUNCHED, label: '已开机跳过', resultCodes: [RESULT_CODE_ALREADY_LAUNCHED] },
    { code: 'failure', label: '失败', resultCodes: ['failure'] },
  ];

  const transitions = workflowTransitions([
    { from: NODE_LAUNCH_INITIALIZE, to: NODE_LAUNCH_ACQUIRE_PROXY, signal: 'default', intent: 'normal' },
    {
      from: NODE_LAUNCH_INITIALIZE,
      to: NODE_LAUNCH_COMPLETE,
      signal: SIGNAL_ALREADY_LAUNCHED,
      intent: 'jump',
      skipNodeIds: [NODE_LAUNCH_ACQUIRE_PROXY, NODE_LAUNCH_DISCOVER_RESOURCES, NODE_LAUNCH_CREATE_INSTANCE],
    },
    {
      from: NODE_LAUNCH_INITIALIZE,
      to: NODE_LAUNCH_COMPLETE,
      signal: 'failed',
      intent: 'failed',
      skipNodeIds: [NODE_LAUNCH_ACQUIRE_PROXY, NODE_LAUNCH_DISCOVER_RESOURCES, NODE_LAUNCH_CREATE_INSTANCE],
      failFlow: true,
    },
    { from: NODE_LAUNCH_ACQUIRE_PROXY, to: NODE_LAUNCH_DISCOVER_RESOURCES, signal: 'default', intent: 'normal' },
    {
      from: NODE_LAUNCH_ACQUIRE_PROXY,
      to: NODE_LAUNCH_COMPLETE,
      signal: 'failed',
      intent: 'failed',
      skipNodeIds: [NODE_LAUNCH_DISCOVER_RESOURCES, NODE_LAUNCH_CREATE_INSTANCE],
      failFlow: true,
    },
    { from: NODE_LAUNCH_DISCOVER_RESOURCES, to: NODE_LAUNCH_CREATE_INSTANCE, signal: 'default', intent: 'normal' },
    {
      from: NODE_LAUNCH_DISCOVER_RESOURCES,
      to: NODE_LAUNCH_COMPLETE,
      signal: 'failed',
      intent: 'failed',
      skipNodeIds: [NODE_LAUNCH_CREATE_INSTANCE],
      failFlow: true,
    },
    { from: NODE_LAUNCH_CREATE_INSTANCE, to: NODE_LAUNCH_COMPLETE, signal: 'default', intent: 'normal' },
    {
      from: NODE_LAUNCH_CREATE_INSTANCE,
      to: NODE_LAUNCH_CREATE_INSTANCE,
      signal: SIGNAL_RETRY_LATER,
      intent: 'retry',
      resetNodeIds: [NODE_LAUNCH_CREATE_INSTANCE],
    },
    {
      from: NODE_LAUNCH_CREATE_INSTANCE,
      to: NODE_LAUNCH_COMPLETE,
      signal: 'failed',
      intent: 'failed',
      failFlow: true,
    },
    { from: NODE_LAUNCH_COMPLETE, signal: 'default', endFlow: true },
    { from: NODE_LAUNCH_COMPLETE, signal: 'failed', endFlow: true, failFlow: true },
  ]);

  return {
    id: WORKFLOW_LAUNCH_INSTANCE,
    moduleId: MODULE_ORACLE,
    name: '实例开机',
    label: '实例开机',
    executionKind: EXECUTION_KIND.API,
    runtimeRequirements: {
      proxy: true,
    },
    settingsSchema: launchInstanceSettingsSchema(),
    nodes: LAUNCH_WORKFLOW_NODES.map((n) => ({ id: n.id, handler: n.handler })),
    lifecycle: {
      initializeNodeId: NODE_LAUNCH_INITIALIZE,
      finalizeNodeId: NODE_LAUNCH_COMPLETE,
    },
    transitions,
    runStatistics: statistics,
    runInfo: statistics.map((stat) => ({ code: stat.code, label: stat.label })),
    runPolicy: {
      statsAggregationStrategy: STATS_AGGREGATION_STRATEGY.RESULT_CODE,
      progressLogProjectionStrategy: PROGRESS_LOG_PROJECTION.REPLACE_BY_SLOT,
      progressLogScope: PROGRESS_LOG_SCOPE.TASK_RUN,
    },
  };
}

export function modules(): ModuleDefinition[] {
  const tt = taskTypeDefinition();
  const diagnosticTT = registrationDiagnosticTaskTypeDefinition();
  return [
    {
      id: MODULE_ORACLE,
      name: 'Oracle',
      type: tt.id,
      typeDefinition: tt,
      defaultWorkflow: WORKFLOW_REGISTRATION,
      workflows: [registrationWorkflow(), launchInstanceWorkflow()],
    },
    {
      id: MODULE_ORACLE_REGISTRATION_DIAGNOSTIC,
      name: 'hCAPTCHA',
      type: diagnosticTT.id,
      typeDefinition: diagnosticTT,
      defaultWorkflow: WORKFLOW_REGISTRATION_DIAGNOSTIC,
      workflows: [registrationDiagnosticWorkflow()],
    },
  ];
}

function makeOracleNodeDef(id: string, name: string, handler: string): TaskNodeRegistration {
  let capabilities: string[] = [];
  const observations = [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['oracle_registration'])];

  if (id === NODE_INITIALIZE || id === NODE_COMPLETE) {
    capabilities = [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER, CAPABILITY.PROXY, CAPABILITY.WEB_SESSION];
    observations.push(observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node']));
  } else if (id === NODE_READ_VERIFICATION) {
    capabilities = [CAPABILITY.MAIL];
    observations.push(observation(OBSERVATION_SOURCE.REMOTE_API, ['mailbox']));
  } else {
    capabilities = [CAPABILITY.BROWSER];
    observations.push(observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['oracle_signup']));
  }

  return nodeDefinition({
    id,
    taskType: TASK_TYPE_ORACLE,
    name,
    group: 'Oracle 注册',
    handler,
    capabilities,
    observations,
    dataContract: {
      resultCodes: [{ code: 'failure', label: '失败' }],
    },
  });
}

function launchNodes(): TaskNodeRegistration[] {
  const launchResultCodes = [
    { code: 'success', label: '开机成功' },
    { code: RESULT_CODE_ALREADY_LAUNCHED, label: '已开机跳过' },
    { code: 'failure', label: '失败' },
  ];
  return [
    nodeDefinition({
      id: NODE_LAUNCH_INITIALIZE,
      taskType: TASK_TYPE_ORACLE,
      name: '检查本地开机记录与参数',
      group: 'Oracle 开机',
      handler: HANDLER_LAUNCH_INITIALIZE,
      capabilities: [],
      observations: [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['oracle_launch'])],
      dataContract: {
        resultCodes: launchResultCodes,
        dataFields: [
          { key: 'instanceId', label: '实例 ID' },
          { key: 'publicIp', label: '公网 IP' },
        ],
      },
    }),
    nodeDefinition({
      id: NODE_LAUNCH_ACQUIRE_PROXY,
      taskType: TASK_TYPE_ORACLE,
      name: '获取代理',
      group: 'Oracle 开机',
      handler: HANDLER_LAUNCH_ACQUIRE_PROXY,
      capabilities: [CAPABILITY.PROXY],
      observations: [observation(OBSERVATION_SOURCE.REMOTE_API, ['proxy_binding'])],
      dataContract: { resultCodes: launchResultCodes },
    }),
    nodeDefinition({
      id: NODE_LAUNCH_DISCOVER_RESOURCES,
      taskType: TASK_TYPE_ORACLE,
      name: '探测并缓存区域资源',
      group: 'Oracle 开机',
      handler: HANDLER_LAUNCH_DISCOVER_RESOURCES,
      capabilities: [CAPABILITY.PROXY],
      observations: [observation(OBSERVATION_SOURCE.REMOTE_API, ['oci_api'])],
      dataContract: { resultCodes: launchResultCodes },
    }),
    nodeDefinition({
      id: NODE_LAUNCH_CREATE_INSTANCE,
      taskType: TASK_TYPE_ORACLE,
      name: '创建免费实例',
      group: 'Oracle 开机',
      handler: HANDLER_LAUNCH_CREATE_INSTANCE,
      capabilities: [CAPABILITY.PROXY],
      observations: [observation(OBSERVATION_SOURCE.REMOTE_API, ['oci_api'])],
      dataContract: {
        resultCodes: launchResultCodes,
        dataFields: [
          { key: 'instanceId', label: '实例 ID' },
          { key: 'publicIp', label: '公网 IP' },
        ],
      },
    }),
    nodeDefinition({
      id: NODE_LAUNCH_COMPLETE,
      taskType: TASK_TYPE_ORACLE,
      name: '结束开机并归还代理',
      group: 'Oracle 开机',
      handler: HANDLER_LAUNCH_COMPLETE,
      capabilities: [CAPABILITY.PROXY],
      observations: [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['oracle_launch'])],
      dataContract: { resultCodes: launchResultCodes },
    }),
  ];
}

export function nodes(): TaskNodeRegistration[] {
  return [
    makeOracleNodeDef(NODE_INITIALIZE, '初始化注册', HANDLER_INITIALIZE),
    makeOracleNodeDef(NODE_OPEN_SIGNUP, '打开注册页', HANDLER_OPEN_SIGNUP),
    makeOracleNodeDef(NODE_FILL_IDENTITY, '选择账单国家并填写姓名、邮箱', HANDLER_FILL_IDENTITY),
    makeOracleNodeDef(NODE_SOLVE_CAPTCHA, '完成 hCaptcha 验证', HANDLER_SOLVE_CAPTCHA),
    makeOracleNodeDef(NODE_SEND_VERIFICATION, '发送验证邮件', HANDLER_SEND_VERIFICATION),
    makeOracleNodeDef(NODE_READ_VERIFICATION, '读取 Oracle 验证邮件', HANDLER_READ_VERIFICATION),
    makeOracleNodeDef(NODE_OPEN_VERIFICATION, '打开邮箱验证链接', HANDLER_OPEN_VERIFICATION),
    makeOracleNodeDef(NODE_FILL_ACCOUNT, '填写英文全名、密码并选择个人客户', HANDLER_FILL_ACCOUNT),
    makeOracleNodeDef(NODE_SELECT_HOME_REGION, '选择主区域并确认继续', HANDLER_SELECT_HOME_REGION),
    makeOracleNodeDef(NODE_FILL_ADDRESS, '填写地址、电话并继续', HANDLER_FILL_ADDRESS),
    makeOracleNodeDef(NODE_OPEN_PAYMENT, '添加信用卡验证方式', HANDLER_OPEN_PAYMENT),
    makeOracleNodeDef(NODE_FILL_PAYMENT, '填写并提交信用卡验证', HANDLER_FILL_PAYMENT),
    makeOracleNodeDef(NODE_CLOSE_PAYMENT, '关闭支付验证浮窗', HANDLER_CLOSE_PAYMENT),
    makeOracleNodeDef(NODE_SUBMIT_REGISTRATION, '同意协议并开始免费试用', HANDLER_SUBMIT_REGISTRATION),
    makeOracleNodeDef(NODE_CHECK_RESULT, '检查邮箱验证失败、ABC 错误及注册结果', HANDLER_CHECK_RESULT),
    makeOracleNodeDef(NODE_WAIT_FOR_INSPECTION, '疑似成功，保留现场等待手动停止', HANDLER_WAIT_FOR_INSPECTION),
    makeOracleNodeDef(NODE_COMPLETE, '结束注册', HANDLER_COMPLETE),
    ...launchNodes(),
    nodeDefinition({
      id: NODE_DIAGNOSTIC_INITIALIZE,
      taskType: TASK_TYPE_ORACLE_REGISTRATION_DIAGNOSTIC,
      name: '初始化 Oracle 注册诊断',
      group: '运行诊断',
      handler: HANDLER_DIAGNOSTIC_INITIALIZE,
      capabilities: [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER, CAPABILITY.PROXY],
      observations: [observation(OBSERVATION_SOURCE.BROWSER_STATE, ['control_node'])],
      dataContract: { resultCodes: [{ code: 'failure', label: '失败' }] },
    }),
    nodeDefinition({
      id: NODE_DIAGNOSTIC_OPEN_SIGNUP,
      taskType: TASK_TYPE_ORACLE_REGISTRATION_DIAGNOSTIC,
      name: '打开 Oracle 注册页',
      group: '运行诊断',
      handler: HANDLER_DIAGNOSTIC_OPEN_SIGNUP,
      capabilities: [CAPABILITY.BROWSER],
      observations: [observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['oracle_signup'])],
      dataContract: { resultCodes: [{ code: 'failure', label: '失败' }] },
    }),
    nodeDefinition({
      id: NODE_DIAGNOSTIC_FILL_IDENTITY,
      taskType: TASK_TYPE_ORACLE_REGISTRATION_DIAGNOSTIC,
      name: '填写注册身份',
      group: '运行诊断',
      handler: HANDLER_DIAGNOSTIC_FILL_IDENTITY,
      capabilities: [CAPABILITY.BROWSER],
      observations: [observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['oracle_signup'])],
      dataContract: { resultCodes: [{ code: 'failure', label: '失败' }] },
    }),
    nodeDefinition({
      id: NODE_DIAGNOSTIC_SOLVE_CAPTCHA,
      taskType: TASK_TYPE_ORACLE_REGISTRATION_DIAGNOSTIC,
      name: '通过 hCaptcha 并拿到 token',
      group: '运行诊断',
      handler: HANDLER_DIAGNOSTIC_SOLVE_CAPTCHA,
      capabilities: [CAPABILITY.BROWSER],
      observations: [
        observation(OBSERVATION_SOURCE.BROWSER_PAGE, ['oracle_signup']),
        observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['oracle_registration']),
      ],
      dataContract: {
        resultCodes: [
          { code: 'success', label: '拿到 token' },
          { code: 'failure', label: '失败' },
        ],
        dataFields: [
          { key: 'phase', label: '阶段' },
          { key: 'tokenLength', label: 'token 长度' },
        ],
      },
    }),
    nodeDefinition({
      id: NODE_DIAGNOSTIC_COMPLETE,
      taskType: TASK_TYPE_ORACLE_REGISTRATION_DIAGNOSTIC,
      name: '结束 Oracle 注册诊断',
      group: '运行诊断',
      handler: HANDLER_DIAGNOSTIC_COMPLETE,
      capabilities: [CAPABILITY.ACCOUNT_POOL, CAPABILITY.BROWSER, CAPABILITY.PROXY],
      observations: [observation(OBSERVATION_SOURCE.INTERNAL_CALCULATION, ['finalize_runtime'])],
      dataContract: {
        resultCodes: [
          { code: 'success', label: '成功' },
          { code: 'failure', label: '失败' },
        ],
      },
    }),
  ];
}

export function describe(): DescribeResponse {
  return {
    modules: modules(),
    taskTypes: [taskTypeDefinition(), registrationDiagnosticTaskTypeDefinition()],
    workflows: [registrationWorkflow(), launchInstanceWorkflow(), registrationDiagnosticWorkflow()],
    nodes: nodes(),
  };
}

export function defaultLaunchModule(): Record<string, unknown> {
  return {
    [MODULE_SETTING_OCI_USER]: '',
    [MODULE_SETTING_OCI_FINGERPRINT]: '',
    [MODULE_SETTING_OCI_TENANCY]: '',
    [MODULE_SETTING_OCI_REGION]: '',
    [MODULE_SETTING_OCI_PRIVATE_KEY]: '',
    [MODULE_SETTING_OCI_COMPARTMENT_ID]: '',
    [MODULE_SETTING_LAUNCH_SHAPE_TYPE]: LAUNCH_SHAPE_TYPE_ARM,
    [MODULE_SETTING_LAUNCH_OCPUS]: LAUNCH_DEFAULT_ARM_OCPUS,
    [MODULE_SETTING_LAUNCH_MEMORY_GB]: LAUNCH_DEFAULT_ARM_MEMORY_GB,
    [MODULE_SETTING_LAUNCH_BOOT_VOLUME_GB]: LAUNCH_DEFAULT_BOOT_VOLUME_GB,
    [MODULE_SETTING_LAUNCH_OS_PRESET]: LAUNCH_OS_UBUNTU_24_04_MINIMAL,
    [MODULE_SETTING_LAUNCH_DISPLAY_NAME]: '',
    [MODULE_SETTING_LAUNCH_AD]: '',
    [MODULE_SETTING_LAUNCH_SUBNET_ID]: '',
    [MODULE_SETTING_LAUNCH_IMAGE_ID]: '',
    [MODULE_SETTING_LAUNCH_SSH_PUBLIC_KEY]: '',
    [MODULE_SETTING_LAUNCH_SSH_PRIVATE_KEY]: '',
    [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED]: false,
    [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS]: LAUNCH_DEFAULT_MULTI_AD_DELAY_MIN_SECONDS,
    [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS]: LAUNCH_DEFAULT_MULTI_AD_DELAY_MAX_SECONDS,
    [MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS]: false,
    [MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS]: LAUNCH_DEFAULT_RETRY_MIN_SECONDS,
    [MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS]: LAUNCH_DEFAULT_RETRY_MAX_SECONDS,
  };
}

export function defaultModule(): Record<string, string> {
  return {
    [MODULE_SETTING_BILLING_COUNTRY]: 'Japan',
    [MODULE_SETTING_FIRST_NAME]: '',
    [MODULE_SETTING_LAST_NAME]: '',
    [MODULE_SETTING_PASSWORD]: '',
    [MODULE_SETTING_DEPARTMENT_NAME]: '',
    [MODULE_SETTING_JOB_TITLE]: '',
    [MODULE_SETTING_HOME_REGION]: '',
    [MODULE_SETTING_ADDRESS1]: '',
    [MODULE_SETTING_CITY]: '',
    [MODULE_SETTING_PROVINCE]: '',
    [MODULE_SETTING_POSTAL_CODE]: '',
    [MODULE_SETTING_PHONE_NUMBER]: '',
    [MODULE_SETTING_CARD_TYPE]: '',
    [MODULE_SETTING_CARD_NUMBER]: '',
    [MODULE_SETTING_EXPIRY_MONTH]: '',
    [MODULE_SETTING_EXPIRY_YEAR]: '',
    [MODULE_SETTING_CARD_CVN]: '',
  };
}

export function defaultConfig(): TaskConfig {
  return {
    runtime: {
      workflow: WORKFLOW_REGISTRATION,
      executionRange: 'full',
    },
    account: {
      source: POOL.OUTLOOK,
      accountSelectionMode: ACCOUNT_SELECTION_AUTO,
      statusFilters: ['normal'],
      emailCodeTimeoutSeconds: DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
    },
    proxy: {
      source: 'none',
      rotationInterval: 1,
    },
    webSession: {
      persistenceMode: 'task',
    },
    module: defaultModule(),
  };
}

export function defaultDiagnosticConfig(): TaskConfig {
  return {
    runtime: {
      workflow: WORKFLOW_REGISTRATION_DIAGNOSTIC,
      executionRange: 'full',
    },
    account: {
      source: POOL.OUTLOOK,
      accountSelectionMode: ACCOUNT_SELECTION_AUTO,
      statusFilters: ['normal'],
      emailCodeTimeoutSeconds: DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS,
    },
    proxy: {
      source: 'none',
      rotationInterval: 1,
    },
    webSession: {
      persistenceMode: 'temporary',
    },
    module: {
      [MODULE_SETTING_BILLING_COUNTRY]: 'Japan',
      [MODULE_SETTING_FIRST_NAME]: '',
      [MODULE_SETTING_LAST_NAME]: '',
    },
  };
}

function selectedWorkflowId(rawObj: Record<string, unknown>): string {
  const runtime =
    rawObj.runtime && typeof rawObj.runtime === 'object' && !Array.isArray(rawObj.runtime)
      ? (rawObj.runtime as Record<string, unknown>)
      : {};
  const wf = typeof runtime.workflow === 'string' ? runtime.workflow.trim().toLowerCase() : '';
  return wf || WORKFLOW_REGISTRATION;
}

function normalizeMultilineText(val: unknown): string {
  if (typeof val !== 'string') return '';
  return val.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
}

function normalizeNumberSetting(val: unknown, fallback: number): number {
  if (val === undefined || val === null || val === '') {
    return fallback;
  }
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : fallback;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return fallback;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

export function normalizeConfig(rawCfg: unknown, moduleId?: string): TaskConfig {
  const rawObj =
    rawCfg && typeof rawCfg === 'object' && !Array.isArray(rawCfg) ? (rawCfg as Record<string, unknown>) : {};
  const rawMod =
    rawObj.module && typeof rawObj.module === 'object' && !Array.isArray(rawObj.module)
      ? (rawObj.module as Record<string, unknown>)
      : {};
  const workflow = selectedWorkflowId(rawObj);

  const requestedModule = String(moduleId ?? rawObj.moduleId ?? '').trim();
  if (requestedModule === MODULE_ORACLE_REGISTRATION_DIAGNOSTIC || workflow === WORKFLOW_REGISTRATION_DIAGNOSTIC) {
    const cfg = normalizeCommonConfig(rawCfg, defaultDiagnosticConfig());
    cfg.runtime = { ...(cfg.runtime ?? {}), workflow: WORKFLOW_REGISTRATION_DIAGNOSTIC };
    const moduleOut: Record<string, unknown> = {
      [MODULE_SETTING_BILLING_COUNTRY]: 'Japan',
      [MODULE_SETTING_FIRST_NAME]: '',
      [MODULE_SETTING_LAST_NAME]: '',
    };
    for (const key of Object.keys(moduleOut)) {
      if (rawMod[key] !== undefined) {
        const v = rawMod[key];
        moduleOut[key] = typeof v === 'string' ? v.trim() : v;
      }
    }
    cfg.module = moduleOut;
    return cfg;
  }

  if (workflow === WORKFLOW_LAUNCH_INSTANCE) {
    const launchDefault: TaskConfig = {
      runtime: {
        workflow: WORKFLOW_LAUNCH_INSTANCE,
        executionRange: 'full',
      },
      proxy: {
        source: 'none',
        rotationInterval: 1,
      },
      module: defaultLaunchModule(),
    };
    const cfg = normalizeCommonConfig(rawCfg, launchDefault);
    delete cfg.account;
    delete cfg.webSession;
    cfg.runtime = {
      ...(cfg.runtime ?? {}),
      workflow: WORKFLOW_LAUNCH_INSTANCE,
    };

    const moduleOut: Record<string, unknown> = defaultLaunchModule();
    const multilineKeys = new Set<string>([
      MODULE_SETTING_OCI_PRIVATE_KEY,
      MODULE_SETTING_LAUNCH_SSH_PUBLIC_KEY,
      MODULE_SETTING_LAUNCH_SSH_PRIVATE_KEY,
    ]);
    const numericDefaults: Record<string, number> = {
      [MODULE_SETTING_LAUNCH_OCPUS]: LAUNCH_DEFAULT_ARM_OCPUS,
      [MODULE_SETTING_LAUNCH_MEMORY_GB]: LAUNCH_DEFAULT_ARM_MEMORY_GB,
      [MODULE_SETTING_LAUNCH_BOOT_VOLUME_GB]: LAUNCH_DEFAULT_BOOT_VOLUME_GB,
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MIN_SECONDS]: LAUNCH_DEFAULT_MULTI_AD_DELAY_MIN_SECONDS,
      [MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_MAX_SECONDS]: LAUNCH_DEFAULT_MULTI_AD_DELAY_MAX_SECONDS,
      [MODULE_SETTING_LAUNCH_RETRY_MIN_SECONDS]: LAUNCH_DEFAULT_RETRY_MIN_SECONDS,
      [MODULE_SETTING_LAUNCH_RETRY_MAX_SECONDS]: LAUNCH_DEFAULT_RETRY_MAX_SECONDS,
    };
    for (const key of Object.keys(moduleOut)) {
      if (rawMod[key] === undefined) {
        continue;
      }
      if (
        key === MODULE_SETTING_LAUNCH_MULTI_AD_DELAY_ENABLED ||
        key === MODULE_SETTING_LAUNCH_RETRY_UNTIL_SUCCESS
      ) {
        moduleOut[key] = configHelpers.getBool(rawMod, key, false);
      } else if (key in numericDefaults) {
        moduleOut[key] = normalizeNumberSetting(rawMod[key], numericDefaults[key]);
      } else if (multilineKeys.has(key)) {
        moduleOut[key] = normalizeMultilineText(rawMod[key]);
      } else if (key === MODULE_SETTING_OCI_REGION || key === MODULE_SETTING_LAUNCH_SHAPE_TYPE) {
        moduleOut[key] = typeof rawMod[key] === 'string' ? rawMod[key].trim().toLowerCase() : rawMod[key];
      } else {
        const v = rawMod[key];
        moduleOut[key] = typeof v === 'string' ? v.trim() : v;
      }
    }
    if (moduleOut[MODULE_SETTING_LAUNCH_SHAPE_TYPE] === '') {
      moduleOut[MODULE_SETTING_LAUNCH_SHAPE_TYPE] = LAUNCH_SHAPE_TYPE_ARM;
    }
    if (moduleOut[MODULE_SETTING_LAUNCH_OS_PRESET] === '') {
      moduleOut[MODULE_SETTING_LAUNCH_OS_PRESET] = LAUNCH_OS_UBUNTU_24_04_MINIMAL;
    }
    cfg.module = moduleOut;
    return cfg;
  }

  const cfg = normalizeCommonConfig(rawCfg, defaultConfig());
  const acc = (cfg.account ?? {}) as Record<string, unknown>;
  const timeout = configHelpers.getInt(acc, 'emailCodeTimeoutSeconds', 0);
  cfg.account = {
    ...acc,
    emailCodeTimeoutSeconds: timeout <= 0 ? DEFAULT_EMAIL_CODE_TIMEOUT_SECONDS : timeout,
  };

  const webSessionRaw =
    rawObj.webSession && typeof rawObj.webSession === 'object' && !Array.isArray(rawObj.webSession)
      ? (rawObj.webSession as Record<string, unknown>)
      : {};
  const persistenceMode = configHelpers.getString(webSessionRaw, 'persistenceMode', 'task').toLowerCase() || 'task';
  cfg.webSession = {
    ...webSessionRaw,
    persistenceMode,
  };

  const moduleOut: Record<string, unknown> = defaultModule();
  for (const key of Object.keys(moduleOut)) {
    if (rawMod[key] !== undefined) {
      const v = rawMod[key];
      moduleOut[key] = typeof v === 'string' ? v.trim() : v;
    }
  }
  cfg.module = moduleOut;
  return cfg;
}

export function validateConfig(rawCfg: unknown, moduleId?: string): void {
  const rawObj =
    rawCfg && typeof rawCfg === 'object' && !Array.isArray(rawCfg) ? (rawCfg as Record<string, unknown>) : {};
  const cfg = normalizeConfig(rawObj, moduleId);
  if (!cfg.module || typeof cfg.module !== 'object') {
    throw new AmError('MISSING_MODULE_CONFIG', 'Oracle 模块配置缺失');
  }
}

export function quickFill(req: QuickFillRequest): QuickFillResponse {
  if (String(req?.quickFillId ?? '').trim() !== QUICK_FILL_OCI_CONFIG) {
    return { handled: false, values: {} };
  }
  return {
    handled: true,
    values: ociConfigToQuickFillValues(String(req?.text ?? '')),
  };
}

export function settingConfigValues(
  cfg: Record<string, unknown>,
  key: string,
): { values: string[]; handled: boolean } {
  const trimmed = String(key ?? '').trim();
  if (!trimmed.startsWith('module.')) {
    return { values: [], handled: false };
  }
  const moduleCfg = (cfg?.module as Record<string, unknown> | undefined) ?? {};
  const fieldKey = trimmed.slice('module.'.length);
  const raw = moduleCfg[fieldKey];
  if (raw === undefined || raw === null) {
    return { values: [], handled: true };
  }
  return { values: [String(raw).trim()], handled: true };
}

export function runtimeRequirements(
  rawCfg?: unknown,
  moduleId?: string,
): { requirements: RuntimeRequirements; handled: boolean } {
  const cfg =
    rawCfg && typeof rawCfg === 'object' && !Array.isArray(rawCfg) ? (rawCfg as Record<string, unknown>) : {};
  const workflow = selectedWorkflowId(cfg);
  const requestedModule = String(moduleId ?? cfg.moduleId ?? '').trim();
  if (requestedModule === MODULE_ORACLE_REGISTRATION_DIAGNOSTIC || workflow === WORKFLOW_REGISTRATION_DIAGNOSTIC) {
    return {
      requirements: {
        accountPool: true,
        browser: true,
        hcaptchaSolver: true,
        proxy: true,
      },
      handled: true,
    };
  }
  if (workflow === WORKFLOW_LAUNCH_INSTANCE) {
    return {
      requirements: {
        proxy: true,
      },
      handled: true,
    };
  }
  const ws = (cfg.webSession as Record<string, unknown> | undefined) ?? {};
  const mode = String(ws.persistenceMode ?? 'task').trim().toLowerCase() || 'task';
  return {
    requirements: {
      accountPool: true,
      browser: true,
      hcaptchaSolver: true,
      mail: true,
      proxy: true,
      ...(mode !== 'temporary' ? { webSession: true } : {}),
    },
    handled: true,
  };
}
