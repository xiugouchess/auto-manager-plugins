import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withMockAm } from '@am/sdk/testing';
import {
  googlePlugin,
  googleWorkflowControlNodeCapacityUnits,
  googleWorkflowRequiresRecaptchaGPU,
  KEEP_ALIVE_STICKY_PROXY_POLICY_KEEP_INITIAL,
  KEEP_ALIVE_STICKY_PROXY_POLICY_USE_LATEST,
  MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED,
  MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH,
  MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY,
  MODULE_SETTING_PASSWORD_CHANGE_MODE,
  MODULE_SETTING_QR_SWITCH_HK_PROXY,
  MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED,
  MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED,
  PASSWORD_CHANGE_MODE_AUTO,
  PASSWORD_CHANGE_MODE_MANUAL,
  PROXY_SCOPE_QR,
  MODULE_GOOGLE,
  MODULE_SETTING_WORKBUDDY_REGION,
  NODE_FILL_PASSWORD,
  NODE_WORKBUDDY_AUTHORIZE,
  OAUTH_CLIENT_OPTIONS_SOURCE,
  OAUTH_CLIENT_STATUS_NORMAL,
  WORKBUDDY_AUTHORIZE_NODE_REF,
  WORKFLOW_ANTIGRAVITY_APPEAL,
  WORKFLOW_BROWSER_LOGIN,
  WORKFLOW_FAMILY_PROTOCOL,
  WORKFLOW_FAMILY_SETUP,
  WORKFLOW_GEMINI,
  WORKFLOW_MUMU_LOGIN,
  WORKFLOW_PROTOCOL_LOGIN,
  WORKFLOW_WORK_ACCOUNT,
} from '../src/index.ts';

describe('google plugin describe & config contracts', () => {
  it('requires reCAPTCHA GPU only for configured login workflows', () => {
    for (const workflow of [WORKFLOW_PROTOCOL_LOGIN, WORKFLOW_BROWSER_LOGIN]) {
      assert.equal(
        googleWorkflowRequiresRecaptchaGPU(workflow, {
          runtime: {},
          module: { [MODULE_SETTING_PASSWORD_CHANGE_MODE]: ` ${PASSWORD_CHANGE_MODE_AUTO.toUpperCase()} ` },
        }),
        true,
      );
      assert.equal(
        googleWorkflowRequiresRecaptchaGPU(workflow, {
          runtime: {},
          module: { [MODULE_SETTING_PASSWORD_CHANGE_MODE]: PASSWORD_CHANGE_MODE_MANUAL },
        }),
        true,
      );
      for (const key of [MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED, MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED]) {
        assert.equal(googleWorkflowRequiresRecaptchaGPU(workflow, { runtime: {}, module: { [key]: true } }), true);
      }
      assert.equal(googleWorkflowRequiresRecaptchaGPU(workflow, { runtime: {}, module: {} }), false);
      assert.equal(
        googleWorkflowRequiresRecaptchaGPU(workflow, {
          runtime: {},
          module: { [MODULE_SETTING_PASSWORD_CHANGE_MODE]: PASSWORD_CHANGE_MODE_AUTO },
          account: { source: 'manual' },
        }),
        true,
      );
      assert.equal(
        googleWorkflowRequiresRecaptchaGPU(workflow, {
          runtime: {},
          module: { [MODULE_SETTING_TWO_FACTOR_CHANGE_ENABLED]: true },
          webSession: { persistenceMode: 'temporary' },
        }),
        true,
      );
      assert.equal(
        googleWorkflowRequiresRecaptchaGPU(workflow, { runtime: {}, module: {}, account: { source: 'manual' } }),
        false,
      );
      assert.equal(
        googleWorkflowRequiresRecaptchaGPU(workflow, {
          runtime: {},
          module: {},
          webSession: { persistenceMode: 'temporary' },
        }),
        false,
      );
    }
    for (const workflow of [WORKFLOW_FAMILY_PROTOCOL, WORKFLOW_FAMILY_SETUP, WORKFLOW_ANTIGRAVITY_APPEAL]) {
      assert.equal(
        googleWorkflowRequiresRecaptchaGPU(workflow, {
          runtime: {},
          module: { [MODULE_SETTING_PASSWORD_CHANGE_MODE]: PASSWORD_CHANGE_MODE_MANUAL },
        }),
        false,
      );
    }
  });

  it('declares controlNodeCapacityUnits=2 only when keepAliveYoutubeEnabled is enabled on login workflows', () => {
    for (const workflow of [WORKFLOW_PROTOCOL_LOGIN, WORKFLOW_BROWSER_LOGIN]) {
      assert.equal(
        googleWorkflowControlNodeCapacityUnits(workflow, {
          runtime: {},
          module: { [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED]: true },
        }),
        2,
      );
      assert.equal(
        googleWorkflowControlNodeCapacityUnits(workflow, {
          runtime: {},
          module: { [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED]: false },
        }),
        1,
      );
      assert.equal(googleWorkflowControlNodeCapacityUnits(workflow, { runtime: {}, module: {} }), 1);

      const enabledReqs = googlePlugin.runtimeRequirements?.({
        module: MODULE_GOOGLE,
        config: {
          runtime: { workflow },
          module: { [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED]: true },
        },
      }) as { requirements: Record<string, unknown>; handled: boolean };
      assert.equal(enabledReqs.handled, true);
      assert.equal(enabledReqs.requirements.controlNodeCapacityUnits, 2);

      const stringEnabledReqs = googlePlugin.runtimeRequirements?.({
        module: MODULE_GOOGLE,
        config: {
          runtime: { workflow },
          module: { [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED]: 'true' },
        },
      }) as { requirements: Record<string, unknown>; handled: boolean };
      assert.equal(stringEnabledReqs.handled, true);
      assert.equal(stringEnabledReqs.requirements.controlNodeCapacityUnits, 2);

      const disabledReqs = googlePlugin.runtimeRequirements?.({
        module: MODULE_GOOGLE,
        config: {
          runtime: { workflow },
          module: { [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED]: false },
        },
      }) as { requirements: Record<string, unknown>; handled: boolean };
      assert.equal(disabledReqs.handled, true);
      assert.equal(disabledReqs.requirements.controlNodeCapacityUnits, undefined);

      const omittedReqs = googlePlugin.runtimeRequirements?.({
        module: MODULE_GOOGLE,
        config: { runtime: { workflow } },
      }) as { requirements: Record<string, unknown>; handled: boolean };
      assert.equal(omittedReqs.handled, true);
      assert.equal(omittedReqs.requirements.controlNodeCapacityUnits, undefined);
    }

    for (const workflow of [
      WORKFLOW_GEMINI,
      WORKFLOW_FAMILY_PROTOCOL,
      WORKFLOW_FAMILY_SETUP,
      WORKFLOW_ANTIGRAVITY_APPEAL,
      WORKFLOW_MUMU_LOGIN,
      WORKFLOW_WORK_ACCOUNT,
    ]) {
      assert.equal(
        googleWorkflowControlNodeCapacityUnits(workflow, {
          runtime: {},
          module: { [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED]: true },
        }),
        1,
      );

      const otherReqs = googlePlugin.runtimeRequirements?.({
        module: MODULE_GOOGLE,
        config: {
          runtime: { workflow },
          module: { [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED]: true },
        },
      }) as { requirements: Record<string, unknown>; handled: boolean };
      assert.equal(otherReqs.handled, true);
      assert.equal(otherReqs.requirements.controlNodeCapacityUnits, undefined);
    }
  });
  it('describes all 8 workflows, absorbed public login nodes, workbuddy nodeRef, and 5-page workbench', () => {
    const desc = googlePlugin.describe();
    assert.equal(desc.taskTypes?.length, 1);
    assert.equal(desc.taskTypes?.[0]?.id, MODULE_GOOGLE);
    assert.equal(desc.modules?.length, 1);
    assert.equal(desc.modules?.[0]?.defaultWorkflow, WORKFLOW_PROTOCOL_LOGIN);

    const workflows = desc.workflows ?? [];
    const workflowIds = workflows.map((w) => w.id);
    assert.deepEqual(workflowIds, [
      WORKFLOW_PROTOCOL_LOGIN,
      WORKFLOW_MUMU_LOGIN,
      WORKFLOW_FAMILY_PROTOCOL,
      WORKFLOW_ANTIGRAVITY_APPEAL,
      WORKFLOW_BROWSER_LOGIN,
      WORKFLOW_FAMILY_SETUP,
      WORKFLOW_GEMINI,
      WORKFLOW_WORK_ACCOUNT,
    ]);

    for (const wf of workflows) {
      assert.equal(
        wf.runtimeRequirements?.webSession,
        undefined,
        `workflow ${wf.id} must not emit core-managed webSession`,
      );
      for (const nodeRef of wf.nodes ?? []) {
        assert.ok(
          !String(nodeRef.nodeRef ?? '').startsWith('googleauth:'),
          `workflow ${wf.id} still references googleauth: ${nodeRef.nodeRef}`,
        );
      }
    }

    for (const wfId of [WORKFLOW_PROTOCOL_LOGIN, WORKFLOW_BROWSER_LOGIN]) {
      const wf = workflows.find((w) => w.id === wfId);
      assert.ok(wf, `missing workflow ${wfId}`);
      const wbNode = (wf.nodes ?? []).find((n) => n.id === NODE_WORKBUDDY_AUTHORIZE);
      assert.ok(wbNode, `workflow ${wfId} missing workbuddy-authorize`);
      assert.equal(wbNode.nodeRef, WORKBUDDY_AUTHORIZE_NODE_REF);
      assert.equal(wbNode.onMissing, 'skip');
      assert.equal(wbNode.missingSignal, '');
      assert.equal(wbNode.inputMapping?.loginMethod, 'literal:google');
      assert.ok(wbNode.inputMapping?.gatewayUrl);
      assert.ok(wbNode.inputMapping?.region);
    }

    const exportedLoginNodes = (desc.nodes ?? []).filter((n) => n.exported === true);
    assert.equal(exportedLoginNodes.length, 6);
    assert.deepEqual(
      exportedLoginNodes.map((n) => n.publicId).sort(),
      [
        'google:fill-identifier',
        'google:fill-password',
        'google:handle-two-factor',
        'google:initialize',
        'google:login-success',
        'google:open-login-page',
      ],
    );

    const fields = desc.accountFields ?? [];
    assert.ok(fields.length > 0);
    assert.ok(fields.some((f) => f.key === 'antigravity_rt'));
    assert.ok(fields.some((f) => f.key === 'family_role'));

    assert.equal(desc.workbench?.title, '谷歌工作台');
    assert.deepEqual(
      (desc.workbench?.pages ?? []).map((p) => p.id),
      ['workbench', 'intake', 'families', 'teams', 'logs'],
    );
    assert.deepEqual(desc.workbench?.pages?.[0]?.hostSlot, {
      kind: 'accountPool',
      pool: 'google',
      placement: 'below',
    });
  });

  it('normalizes and validates task configurations properly', () => {
    const def = (googlePlugin.defaultConfig?.({}) as { config: Record<string, unknown> }).config;
    assert.ok(def);

    const norm = (
      googlePlugin.normalizeConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_PROTOCOL_LOGIN },
          module: {
            changeCountryEnabled: true,
            changeCountryCode: 'us',
            changeCountryState: 'ca',
            [MODULE_SETTING_WORKBUDDY_REGION]: 'sg',
          },
        },
      }) as { config: { module: Record<string, unknown> } }
    ).config;
    assert.equal(norm.module.changeCountryCode, 'US');
    assert.equal(norm.module.changeCountryState, 'CA');
    assert.equal(norm.module[MODULE_SETTING_WORKBUDDY_REGION], 'SG');

    assert.doesNotThrow(() =>
      googlePlugin.validateConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_PROTOCOL_LOGIN },
          account: { source: 'manual', manualAccounts: ['a@gmail.com'] },
          module: {
            changeCountryEnabled: true,
            changeCountryCode: 'US',
            changeCountryState: 'CA',
          },
        },
      }),
    );

    assert.throws(
      () =>
        googlePlugin.validateConfig?.({
          config: {
            runtime: { workflow: WORKFLOW_PROTOCOL_LOGIN },
            account: { source: 'manual', manualAccounts: ['a@gmail.com'] },
            module: {
              changeCountryEnabled: true,
              changeCountryCode: 'US',
              changeCountryState: '',
            },
          },
        }),
      /美国州/,
    );
  });

  it('defaults, normalizes, validates, and exposes visibility for YouTube keep-alive proxy failover settings', () => {
    const def = (googlePlugin.defaultConfig?.({}) as { config: { module: Record<string, unknown> } }).config;
    assert.equal(def.module[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH], false);
    assert.equal(
      def.module[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY],
      KEEP_ALIVE_STICKY_PROXY_POLICY_USE_LATEST,
    );

    for (const workflow of [WORKFLOW_PROTOCOL_LOGIN, WORKFLOW_BROWSER_LOGIN]) {
      const normDefault = (
        googlePlugin.normalizeConfig?.({
          config: {
            runtime: { workflow },
            module: {
              [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY]: '   ',
            },
          },
        }) as { config: { module: Record<string, unknown> } }
      ).config;
      assert.equal(normDefault.module[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH], false);
      assert.equal(
        normDefault.module[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY],
        KEEP_ALIVE_STICKY_PROXY_POLICY_USE_LATEST,
      );

      const normKeepInitial = (
        googlePlugin.normalizeConfig?.({
          config: {
            runtime: { workflow },
            module: {
              [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH]: 'true',
              [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY]: '  KEEP_INITIAL  ',
            },
          },
        }) as { config: { module: Record<string, unknown> } }
      ).config;
      assert.equal(normKeepInitial.module[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH], true);
      assert.equal(
        normKeepInitial.module[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY],
        KEEP_ALIVE_STICKY_PROXY_POLICY_KEEP_INITIAL,
      );

      // Invalid enum is preserved after trim/lower rather than silently coerced
      const normInvalid = (
        googlePlugin.normalizeConfig?.({
          config: {
            runtime: { workflow },
            module: {
              [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY]: '  INVALID_POLICY  ',
            },
          },
        }) as { config: { module: Record<string, unknown> } }
      ).config;
      assert.equal(
        normInvalid.module[MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY],
        'invalid_policy',
      );

      for (const validPolicy of [
        KEEP_ALIVE_STICKY_PROXY_POLICY_USE_LATEST,
        KEEP_ALIVE_STICKY_PROXY_POLICY_KEEP_INITIAL,
        '',
      ]) {
        assert.doesNotThrow(() =>
          googlePlugin.validateConfig?.({
            config: {
              runtime: { workflow },
              account: { source: 'manual', manualAccounts: ['a@gmail.com'] },
              module: {
                [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY]: validPolicy,
              },
            },
          }),
        );
      }

      assert.throws(
        () =>
          googlePlugin.validateConfig?.({
            config: {
              runtime: { workflow },
              account: { source: 'manual', manualAccounts: ['a@gmail.com'] },
              module: {
                [MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY]: 'invalid_policy',
              },
            },
          }),
        /粘性 IP 策略不受支持/,
      );
    }

    const desc = googlePlugin.describe();
    const moduleWorkflows = (desc.modules?.[0]?.workflows ?? []) as Array<{
      id: string;
      settingsSchema?: Array<{
        id: string;
        items?: Array<{
          key: string;
          options?: Array<{ value: string; label: string }>;
          visibility?: unknown;
        }>;
      }>;
    }>;
    for (const wfId of [WORKFLOW_PROTOCOL_LOGIN, WORKFLOW_BROWSER_LOGIN]) {
      const wf = moduleWorkflows.find((item) => item.id === wfId);
      assert.ok(wf, `missing module workflow ${wfId}`);
      const keepAliveSection = wf.settingsSchema?.find((sec) => sec.id === 'google_keep_alive');
      assert.ok(keepAliveSection, `missing google_keep_alive section in ${wfId}`);
      const switchItem = keepAliveSection.items?.find(
        (item) => item.key === `module.${MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH}`,
      );
      assert.ok(switchItem, `missing keepAliveYouTubeNetworkFaultSwitch item in ${wfId}`);
      assert.deepEqual(switchItem.visibility, {
        all: [{ key: `module.${MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED}`, op: 'in', values: ['true'] }],
      });
      const stickyItem = keepAliveSection.items?.find(
        (item) => item.key === `module.${MODULE_SETTING_KEEP_ALIVE_YOUTUBE_STICKY_PROXY_POLICY}`,
      );
      assert.ok(stickyItem, `missing keepAliveYouTubeStickyProxyPolicy item in ${wfId}`);
      assert.deepEqual(
        stickyItem.options?.map((o) => o.value),
        [KEEP_ALIVE_STICKY_PROXY_POLICY_USE_LATEST, KEEP_ALIVE_STICKY_PROXY_POLICY_KEEP_INITIAL],
      );
      assert.deepEqual(stickyItem.visibility, {
        all: [{ key: `module.${MODULE_SETTING_KEEP_ALIVE_YOUTUBE_ENABLED}`, op: 'in', values: ['true'] }],
        any: [
          { key: `module.${MODULE_SETTING_KEEP_ALIVE_YOUTUBE_NETWORK_FAULT_SWITCH}`, op: 'in', values: ['true'] },
          { key: 'proxy.networkFaultPolicy', op: 'in', values: ['auto_switch'] },
        ],
      });
    }
  });

  it('handles settingConfigValues, runtimeRequirements, settingOptions, preflight, and classifiers', async () => {
    const boolVal = googlePlugin.settingConfigValues?.({
      config: { module: { checkRegionEnabled: true } },
      key: 'module.checkRegionEnabled',
    }) as { values: string[]; handled: boolean };
    assert.deepEqual(boolVal, { values: ['true'], handled: true });

    const reqs = googlePlugin.runtimeRequirements?.({
      module: MODULE_GOOGLE,
      config: { runtime: { workflow: WORKFLOW_GEMINI } },
    }) as { requirements: Record<string, boolean>; handled: boolean };
    assert.equal(reqs.handled, true);
    assert.equal(reqs.requirements.emulator, true);
    const loginReqs = googlePlugin.runtimeRequirements?.({
      module: MODULE_GOOGLE,
      config: {
        runtime: { workflow: WORKFLOW_PROTOCOL_LOGIN },
        module: { [MODULE_SETTING_TWO_FACTOR_ENSURE_ENABLED]: true },
      },
    }) as { requirements: Record<string, boolean>; handled: boolean };
    assert.equal(loginReqs.requirements.recaptchaSolver, true);

    await withMockAm(
      {
        'accountPool.listOAuthClients': () => [
          {
            id: 'c1',
            projectName: 'Demo',
            clientId: '123.apps.googleusercontent.com',
            authorizedCount: 3,
            status: OAUTH_CLIENT_STATUS_NORMAL,
          },
          {
            id: 'c2',
            projectName: 'Disabled',
            clientId: '456',
            authorizedCount: 0,
            status: 'disabled',
          },
        ],
      },
      () => {
        const res = googlePlugin.settingOptions?.({
          config: {},
          item: { optionsSource: OAUTH_CLIENT_OPTIONS_SOURCE },
        }) as { options: Array<{ value: string; label: string }>; handled: boolean };
        assert.equal(res.handled, true);
        assert.equal(res.options.length, 1);
        assert.equal(res.options[0].value, 'c1');
        assert.match(res.options[0].label, /已授权 3/);
      },
    );

    const preflight = googlePlugin.preflightBatchAccounts?.({
      config: { runtime: { workflow: WORKFLOW_PROTOCOL_LOGIN } },
      rawLines: ['user1@gmail.com----Pass1234', 'invalid-line'],
    }) as { result: { valid: unknown[]; rejected: unknown[] }; handled: boolean };
    assert.equal(preflight.handled, true);
    assert.equal(preflight.result.valid.length, 1);
    assert.equal(preflight.result.rejected.length, 1);

    assert.deepEqual(
      googlePlugin.classifyBatchResume?.({
        iteration: {
          nodes: [
            { id: NODE_FILL_PASSWORD, status: 'failed', resultCode: 'failure', resultMessage: '账号已被停用' },
          ],
        },
      }),
      { skip: true },
    );
    assert.deepEqual(
      googlePlugin.classifyFailureSnapshot?.({
        outcome: { status: 'failed', resultMessage: '密码错误' },
      }),
      { skip: true },
    );
    assert.deepEqual(googlePlugin.resetTaskState?.({}), {});
  });

  it('handles protocol-/mumu- prefixed node IDs in resume signal, classifyBatchResume, and asTask(req) runGeneration forwarding', async () => {
    const { asTask, googleResumeMaintenanceSignal } = await import('../src/runtime.ts');
    const { SIGNAL_CHECK_REGION_REQUIRED } = await import('../src/contract.ts');

    assert.deepEqual(
      googleResumeMaintenanceSignal({ checkRegionEnabled: true }, 'protocol-check-region'),
      { signal: SIGNAL_CHECK_REGION_REQUIRED, stageLabel: '地区查询', ok: true },
    );

    assert.deepEqual(
      googlePlugin.classifyBatchResume?.({
        iteration: {
          nodes: [
            { id: `protocol-${NODE_FILL_PASSWORD}`, status: 'failed', resultCode: 'failure', resultMessage: '账号已被停用' },
          ],
        },
      }),
      { skip: true },
    );
    assert.deepEqual(
      googlePlugin.classifyBatchResume?.({
        iteration: {
          nodes: [
            { id: `mumu-${NODE_FILL_PASSWORD}`, status: 'failed', resultCode: 'failure', resultMessage: '密码错误' },
          ],
        },
      }),
      { skip: true },
    );

    const task = asTask({
      task: { id: 't-fam-1', config: {} },
      runGeneration: 7,
      parentTaskId: 't-fam-parent',
      executionId: 'exec-fam-7',
      workerId: 'w-fam-7',
      runIndex: 2,
      batchAccount: { id: 'acc-b' },
    });
    assert.equal(task.runGeneration, 7);
    assert.equal(task.parentTaskId, 't-fam-parent');
    assert.equal(task.executionId, 'exec-fam-7');
    assert.equal(task.runWorkerId, 'w-fam-7');
    assert.equal(task.runIndex, 2);
  });

  it('exposes qr_proxy secondary proxy block on 5 login workflows, defaults to none, upgrades legacy configs, and enforces B2 validation', () => {
    const desc = googlePlugin.describe();
    const moduleWorkflows = (desc.modules?.[0]?.workflows ?? []) as Array<{
      id: string;
      settingsSchema?: Array<{
        id: string;
        block?: string;
        configScope?: string;
        proxySettingsMode?: string;
        visibility?: unknown;
        items?: Array<{
          key: string;
          label: string;
          flowLabel?: string;
          options?: Array<{ value: string; label: string }>;
        }>;
      }>;
    }>;

    const qrSupportedWorkflows = [
      WORKFLOW_PROTOCOL_LOGIN,
      WORKFLOW_BROWSER_LOGIN,
      WORKFLOW_ANTIGRAVITY_APPEAL,
      WORKFLOW_FAMILY_PROTOCOL,
      WORKFLOW_FAMILY_SETUP,
    ];
    const qrUnsupportedWorkflows = [
      WORKFLOW_MUMU_LOGIN,
      WORKFLOW_GEMINI,
      WORKFLOW_WORK_ACCOUNT,
    ];

    for (const wfId of qrSupportedWorkflows) {
      const wf = moduleWorkflows.find((item) => item.id === wfId);
      assert.ok(wf, `missing workflow ${wfId}`);

      const loginSec = wf.settingsSchema?.find((sec) => sec.id === 'google_login');
      assert.ok(loginSec, `missing google_login section in ${wfId}`);
      const qrSwitchItem = loginSec.items?.find(
        (item) => item.key === `module.${MODULE_SETTING_QR_SWITCH_HK_PROXY}`,
      );
      assert.ok(qrSwitchItem, `missing qrSwitchHKProxy item in ${wfId}`);
      assert.equal(qrSwitchItem.label, '扫码切换临时代理');
      assert.equal(qrSwitchItem.flowLabel, '扫码切代理');

      const qrSec = wf.settingsSchema?.find((sec) => sec.id === 'qr_proxy');
      assert.ok(qrSec, `missing qr_proxy section in ${wfId}`);
      assert.equal(qrSec.block, 'proxy');
      assert.equal(qrSec.configScope, PROXY_SCOPE_QR);
      assert.equal(qrSec.proxySettingsMode, undefined);
      assert.deepEqual(qrSec.visibility, {
        all: [{ key: `module.${MODULE_SETTING_QR_SWITCH_HK_PROXY}`, op: 'in', values: ['true'] }],
      });

      const sourceItem = qrSec.items?.find((item) => item.key === `${PROXY_SCOPE_QR}.source`);
      assert.ok(sourceItem, `missing qrProxy.source item in ${wfId}`);
      assert.deepEqual(sourceItem.options, [
        { value: 'none', label: '默认（Resin 香港）' },
        { value: 'resin', label: 'Resin' },
        { value: 'resin_manual', label: 'Resin手选' },
        { value: 'manual', label: '手动填写' },
        { value: 'nex', label: 'Nex短效代理' },
      ]);
      assert.equal(
        sourceItem.options?.some((o) => o.value === 'pool'),
        false,
      );
    }

    for (const wfId of qrUnsupportedWorkflows) {
      const wf = moduleWorkflows.find((item) => item.id === wfId);
      assert.ok(wf, `missing workflow ${wfId}`);
      assert.equal(
        wf.settingsSchema?.some((sec) => sec.id === 'qr_proxy' || sec.configScope === PROXY_SCOPE_QR),
        false,
        `workflow ${wfId} must not expose qr_proxy`,
      );
    }

    // Default config keeps qrProxy.source='none' & rotationInterval=1 so ordinary users without Resin can save/start
    const def = (googlePlugin.defaultConfig?.({}) as { config: Record<string, unknown> }).config;
    assert.deepEqual(def[PROXY_SCOPE_QR], { source: 'none', rotationInterval: 1 });

    // Legacy config upgrade: only module.qrSwitchHKProxy=true, without qrProxy
    for (const wfId of qrSupportedWorkflows) {
      const legacyNorm = (
        googlePlugin.normalizeConfig?.({
          config: {
            runtime: { workflow: wfId },
            account: { source: 'manual', manualAccounts: ['a@gmail.com'] },
            module: { [MODULE_SETTING_QR_SWITCH_HK_PROXY]: true },
          },
        }) as { config: Record<string, unknown> }
      ).config;
      const qrCfg = legacyNorm[PROXY_SCOPE_QR] as Record<string, unknown>;
      assert.equal(qrCfg.source, 'none');
      assert.equal(qrCfg.rotationInterval, 1);
      assert.equal(qrCfg.manualMode, '');
      assert.equal(qrCfg.stickyEnabled, false);
      assert.equal('bridgeMode' in qrCfg, false);
      assert.equal('bridge' in qrCfg, false);
      assert.doesNotThrow(() => googlePlugin.validateConfig?.({ config: legacyNorm }));
    }

    // Normalization details: manualMode only for manual, resin hierarchy, deduped/sorted subs, strip on non-target workflows
    const normResin = (
      googlePlugin.normalizeConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_PROTOCOL_LOGIN },
          [PROXY_SCOPE_QR]: {
            source: ' RESIN ',
            manualMode: 'multiple',
            manualProxy: 'http://1.2.3.4:8080',
            resinCountryCode: 'jp',
            resinRegionPlaceId: 12,
            resinCityPlaceId: 34,
            resinSubscriptionIds: [' sub-b ', 'sub-a', 'sub-b', ''],
            resinResidentialOnly: 'true',
            resinSelectedIp: '1.2.3.4',
            nexCountryCode: 'us',
            rotationInterval: 0,
            stickyEnabled: true,
            bridgeMode: 'resin',
          },
        },
      }) as { config: Record<string, unknown> }
    ).config;
    assert.deepEqual(normResin[PROXY_SCOPE_QR], {
      source: 'resin',
      manualMode: '',
      manualProxy: '',
      manualProxies: [],
      manualTimezone: '',
      resinCountryCode: 'JP',
      resinRegionPlaceId: 12,
      resinCityPlaceId: 34,
      resinSubscriptionIds: ['sub-a', 'sub-b'],
      resinResidentialOnly: true,
      resinSelectedIp: '',
      nexCountryCode: '',
      rotationInterval: 1,
      stickyEnabled: false,
    });

    const normResinNoCountry = (
      googlePlugin.normalizeConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_PROTOCOL_LOGIN },
          [PROXY_SCOPE_QR]: {
            source: 'resin',
            resinCountryCode: '',
            resinRegionPlaceId: 12,
            resinCityPlaceId: 34,
          },
        },
      }) as { config: Record<string, unknown> }
    ).config[PROXY_SCOPE_QR] as Record<string, unknown>;
    assert.equal(normResinNoCountry.resinRegionPlaceId, 0);
    assert.equal(normResinNoCountry.resinCityPlaceId, 0);

    const normManual = (
      googlePlugin.normalizeConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_PROTOCOL_LOGIN },
          [PROXY_SCOPE_QR]: {
            source: 'manual',
            manualMode: 'multiple',
            manualProxies: [' http://1.1.1.1:8080 ', '', 'http://2.2.2.2:8080'],
            manualTimezone: ' Asia/Tokyo ',
            bridgeMode: 'resin',
          },
        },
      }) as { config: Record<string, unknown> }
    ).config[PROXY_SCOPE_QR] as Record<string, unknown>;
    assert.equal(normManual.manualMode, 'multiple');
    assert.deepEqual(normManual.manualProxies, ['http://1.1.1.1:8080', 'http://2.2.2.2:8080']);
    assert.equal(normManual.manualTimezone, 'Asia/Tokyo');
    assert.equal(normManual.bridgeMode, 'off');
    assert.equal('bridge' in normManual, false);

    for (const wfId of qrUnsupportedWorkflows) {
      const stripped = (
        googlePlugin.normalizeConfig?.({
          config: {
            runtime: { workflow: wfId },
            [PROXY_SCOPE_QR]: { source: 'resin', resinCountryCode: 'HK' },
          },
        }) as { config: Record<string, unknown> }
      ).config;
      assert.equal(Object.prototype.hasOwnProperty.call(stripped, PROXY_SCOPE_QR), false);
    }

    // B2 dual-layer validation rules
    const makeCfg = (
      workflow: string,
      qrEnabled: boolean,
      qrProxy: Record<string, unknown>,
    ) => ({
      config: {
        runtime: { workflow },
        account: { source: 'manual', manualAccounts: ['a@gmail.com'] },
        module: { [MODULE_SETTING_QR_SWITCH_HK_PROXY]: qrEnabled },
        [PROXY_SCOPE_QR]: qrProxy,
      },
    });

    // Valid configs when enabled
    for (const wfId of qrSupportedWorkflows) {
      for (const validQr of [
        { source: 'none' },
        { source: 'resin', resinCountryCode: '' },
        { source: 'resin', resinCountryCode: 'JP' },
        { source: 'resin_manual', resinSelectedIp: '198.51.100.10' },
        { source: 'manual', manualMode: 'single', manualProxy: 'http://198.51.100.1:8080' },
        { source: 'manual', manualMode: 'multiple', manualProxies: ['http://198.51.100.1:8080'] },
        { source: 'nex', nexCountryCode: 'US' },
      ]) {
        assert.doesNotThrow(() => googlePlugin.validateConfig?.(makeCfg(wfId, true, validQr)));
      }
    }

    // Enabled: missing required params rejected
    assert.throws(
      () => googlePlugin.validateConfig?.(makeCfg(WORKFLOW_PROTOCOL_LOGIN, true, { source: 'resin_manual', resinSelectedIp: '' })),
      /出口 IP/,
    );
    assert.throws(
      () => googlePlugin.validateConfig?.(makeCfg(WORKFLOW_PROTOCOL_LOGIN, true, { source: 'manual', manualMode: 'single', manualProxy: '' })),
      /代理地址/,
    );
    assert.throws(
      () => googlePlugin.validateConfig?.(makeCfg(WORKFLOW_PROTOCOL_LOGIN, true, { source: 'manual', manualMode: 'multiple', manualProxies: [] })),
      /代理列表/,
    );
    assert.throws(
      () => googlePlugin.validateConfig?.(makeCfg(WORKFLOW_PROTOCOL_LOGIN, true, { source: 'nex', nexCountryCode: '' })),
      /选择国家/,
    );

    // Disabled (qrSwitchHKProxy: false): incomplete required params NOT rejected
    for (const incompleteQr of [
      { source: 'resin_manual', resinSelectedIp: '' },
      { source: 'manual', manualMode: 'single', manualProxy: '' },
      { source: 'manual', manualMode: 'multiple', manualProxies: [] },
      { source: 'nex', nexCountryCode: '' },
    ]) {
      assert.doesNotThrow(() =>
        googlePlugin.validateConfig?.(makeCfg(WORKFLOW_PROTOCOL_LOGIN, false, incompleteQr)),
      );
    }

    // Source whitelist ALWAYS enforced regardless of switch state
    for (const qrEnabled of [true, false]) {
      for (const badSource of ['pool', 'unknown_src']) {
        assert.throws(
          () =>
            googlePlugin.validateConfig?.(
              makeCfg(WORKFLOW_PROTOCOL_LOGIN, qrEnabled, { source: badSource }),
            ),
          /不支持来源/,
        );
      }
    }
  });
});
