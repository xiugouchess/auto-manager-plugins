import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { withMockAm } from '@am/sdk/testing';
import {
  ANYROUTER_LOGIN_DISABLED,
  ANYROUTER_LOGIN_PASSWORD,
  CHECKIN_SIGNAL_SITE_EXCEPTION,
  CIALLO_LOGIN_DISABLED,
  CIALLO_LOGIN_LINUXDO,
  LINUXDO_LOGIN_DISABLED,
  LINUXDO_LOGIN_PASSWORD,
  MODEL_OPTIONS_SOURCE,
  MODULE_PUBLIC_WELFARE_AUTOMATION,
  MODULE_SETTING_ANY_KEEPALIVE_AGENT,
  MODULE_SETTING_ANY_KEEPALIVE_API_KEY,
  MODULE_SETTING_ANY_KEEPALIVE_MODEL,
  MODULE_SETTING_ANY_KEEPALIVE_PLATFORM_URL,
  MODULE_SETTING_ANYROUTER_LOGIN_METHOD,
  MODULE_SETTING_CASA_EMAIL,
  MODULE_SETTING_CASA_PASSWORD,
  MODULE_SETTING_CHATFLOWS_PASSWORD,
  MODULE_SETTING_CHATFLOWS_USERNAME,
  MODULE_SETTING_CHECKIN_PLAN_MODE,
  MODULE_SETTING_CIALLO_LOGIN_METHOD,
  MODULE_SETTING_LINUXDO_LOGIN_METHOD,
  MODULE_SETTING_LINUXDO_PASSWORD,
  MODULE_SETTING_LINUXDO_USERNAME,
  NODE_CHECKIN,
  NODE_COMPLETE,
  NODE_HOTARU_CHECKIN,
  NODE_INITIALIZE,
  WORKFLOW_ANY_KEEPALIVE,
  WORKFLOW_CASA_CHECKIN,
  WORKFLOW_CHATFLOWS_CHECKIN,
  WORKFLOW_PUBLIC_WELFARE_CHECKIN,
  anyKeepAliveModelsEndpoint,
  codexVersionFromAgent,
  defaultConfig,
  normalizeAnyKeepAliveAPIKey,
  publicWelfarePlugin,
} from '../src/index.ts';
import { resolveAnyKeepAliveProfile } from '../src/nodes/any_keepalive_adapters.ts';

function readPluginSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...readPluginSourceFiles(full));
    } else if (entry.name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

describe('public_welfare_automation manifest, describe & config', () => {
  it('uses js runtime with 7 required capabilities, Chinese name, and pure ES2020 src', () => {
    const manifestPath = path.resolve(import.meta.dirname, '../manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      id: string;
      name: string;
      runtime: string;
      entry: string;
      audience: string;
      capabilities: string[];
    };
    assert.equal(manifest.id, MODULE_PUBLIC_WELFARE_AUTOMATION);
    assert.equal(manifest.name, '公益站签到');
    assert.equal(manifest.runtime, 'js');
    assert.equal(manifest.entry, 'plugin.js');
    assert.equal(manifest.audience, 'all');
    assert.deepEqual(manifest.capabilities, [
      'http',
      'browser',
      'controlNodes',
      'proxy',
      'webSession',
      'persistentData',
      'runtime',
    ]);
    assert.ok(!manifest.capabilities.includes('protocol'), 'unexpected protocol capability');
    assert.ok(!manifest.capabilities.includes('accountPool'), 'unexpected accountPool capability');
    assert.ok(!manifest.capabilities.includes('captchaVlm'), 'unexpected captchaVlm capability');

    const srcRoot = path.resolve(import.meta.dirname, '../src');
    for (const file of readPluginSourceFiles(srcRoot)) {
      const text = fs.readFileSync(file, 'utf8');
      assert.doesNotMatch(text, /from\s+['"]node:/, `forbidden node: import in ${file}`);
      assert.doesNotMatch(text, /\brequire\(['"]/, `forbidden require() in ${file}`);
      assert.doesNotMatch(text, /\bBuffer\./, `forbidden Buffer usage in ${file}`);
      assert.doesNotMatch(text, /\bprocess\./, `forbidden process usage in ${file}`);
    }
  });

  it('describes 1 module, 4 workflows, 15 nodes, no accountFields, and result_code stats', () => {
    const desc = publicWelfarePlugin.describe();
    assert.equal(desc.taskTypes?.length, 1);
    assert.equal(desc.taskTypes?.[0].label, '公益站签到');
    assert.equal(desc.taskTypes?.[0].accountPluginId, undefined);
    assert.equal(desc.taskTypes?.[0].accountPluginPools, undefined);
    assert.equal(desc.modules?.length, 1);
    assert.equal(desc.modules?.[0].id, MODULE_PUBLIC_WELFARE_AUTOMATION);
    assert.equal(desc.modules?.[0].name, '公益站签到');
    assert.equal(desc.modules?.[0].defaultWorkflow, WORKFLOW_PUBLIC_WELFARE_CHECKIN);
    assert.equal(desc.workflows?.length, 4);
    assert.equal(desc.nodes?.length, 15);
    assert.deepEqual(
      desc.workflows?.map((w) => w.id),
      [
        WORKFLOW_PUBLIC_WELFARE_CHECKIN,
        WORKFLOW_CHATFLOWS_CHECKIN,
        WORKFLOW_ANY_KEEPALIVE,
        WORKFLOW_CASA_CHECKIN,
      ],
    );
    const modWorkflowById = new Map((desc.modules?.[0].workflows ?? []).map((wf) => [wf.id, wf]));
    assert.equal(modWorkflowById.get(WORKFLOW_ANY_KEEPALIVE)?.label, 'any保活');
    assert.equal(
      (modWorkflowById.get(WORKFLOW_PUBLIC_WELFARE_CHECKIN)?.runtimeRequirements as { protocol?: boolean } | undefined)
        ?.protocol,
      undefined,
    );
    const byId = new Map((desc.workflows ?? []).map((wf) => [wf.id, wf]));
    for (const id of [WORKFLOW_PUBLIC_WELFARE_CHECKIN, WORKFLOW_CHATFLOWS_CHECKIN]) {
      assert.deepEqual(byId.get(id)?.webSessionPersistenceModes, ['task', 'bound_account'], `${id} persistence modes`);
    }
    for (const wf of desc.workflows ?? []) {
      assert.equal(
        (wf.runPolicy as { statsAggregationStrategy?: string } | undefined)?.statsAggregationStrategy,
        'result_code',
      );
    }

    const checkinWf = desc.workflows?.find((w) => w.id === WORKFLOW_PUBLIC_WELFARE_CHECKIN);
    assert.ok(checkinWf);
    assert.ok(
      Array.isArray(checkinWf.transitions) &&
        checkinWf.transitions.some(
          (t) =>
            t.from === NODE_CHECKIN &&
            t.signal === CHECKIN_SIGNAL_SITE_EXCEPTION &&
            t.to === NODE_HOTARU_CHECKIN &&
            t.intent === 'normal',
        ),
    );
    assert.ok(
      Array.isArray(checkinWf.transitions) &&
        checkinWf.transitions.some(
          (t) =>
            t.from === NODE_INITIALIZE &&
            t.signal === 'failed' &&
            t.to === NODE_COMPLETE &&
            t.failFlow === true &&
            Array.isArray(t.skipNodeIds) &&
            t.skipNodeIds.includes(NODE_CHECKIN),
        ),
    );

    assert.equal(desc.accountFields, undefined);
  });

  it('normalizes and validates each workflow configuration', () => {
    const def = defaultConfig();
    assert.equal(def.runtime.workflow, WORKFLOW_PUBLIC_WELFARE_CHECKIN);
    assert.equal('account' in def, false);
    assert.equal(def.module[MODULE_SETTING_ANYROUTER_LOGIN_METHOD], ANYROUTER_LOGIN_DISABLED);
    assert.ok(ANYROUTER_LOGIN_PASSWORD);

    const normalized = (
      publicWelfarePlugin.normalizeConfig?.({
        module: MODULE_PUBLIC_WELFARE_AUTOMATION,
        config: {
          runtime: { workflow: '  any_keepalive  ' },
          module: {
            [MODULE_SETTING_ANY_KEEPALIVE_PLATFORM_URL]: '  https://api.example.com \n ',
            [MODULE_SETTING_ANY_KEEPALIVE_API_KEY]: '  sk-test-1\nsk-test-2  ',
          },
        },
      }) as { config: ReturnType<typeof defaultConfig> }
    ).config;

    assert.equal(normalized.runtime.workflow, WORKFLOW_ANY_KEEPALIVE);
    assert.equal(normalized.module[MODULE_SETTING_ANY_KEEPALIVE_PLATFORM_URL], 'https://api.example.com');
    assert.equal(normalized.module[MODULE_SETTING_ANY_KEEPALIVE_API_KEY], 'sk-test-1\nsk-test-2');

    assert.equal(CIALLO_LOGIN_LINUXDO, 'linuxdo');
    assert.equal(CIALLO_LOGIN_DISABLED, 'disabled');
    assert.equal(LINUXDO_LOGIN_DISABLED, 'disabled');
    assert.equal(MODULE_SETTING_ANY_KEEPALIVE_MODEL, 'anyKeepAliveModel');
    assert.equal(MODULE_SETTING_ANY_KEEPALIVE_AGENT, 'anyKeepAliveAgent');
    assert.equal(MODULE_SETTING_CIALLO_LOGIN_METHOD, 'cialloLoginMethod');
    assert.equal(MODULE_SETTING_LINUXDO_LOGIN_METHOD, 'linuxDoLoginMethod');

    // Valid chatflows config
    assert.doesNotThrow(() =>
      publicWelfarePlugin.validateConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_CHATFLOWS_CHECKIN },
          module: {
            [MODULE_SETTING_CHATFLOWS_USERNAME]: 'user@example.com',
            [MODULE_SETTING_CHATFLOWS_PASSWORD]: 'pass',
          },
        },
      }),
    );

    const vals = publicWelfarePlugin.settingConfigValues?.({
      config: def,
      key: `module.${MODULE_SETTING_CHECKIN_PLAN_MODE}`,
    }) as { values: string[]; handled: boolean };
    assert.equal(vals.handled, true);
    assert.deepEqual(vals.values, ['true']);

    const reqCheckIn = publicWelfarePlugin.runtimeRequirements?.({
      config: {
        runtime: { workflow: WORKFLOW_PUBLIC_WELFARE_CHECKIN },
        module: {},
      },
    }) as { requirements: { browser?: boolean; protocol?: boolean; proxy?: boolean; hcaptchaSolver?: boolean }; handled: boolean };
    assert.equal(reqCheckIn.requirements.browser, true);
    assert.equal(reqCheckIn.requirements.protocol, undefined);
    assert.equal(reqCheckIn.requirements.proxy, true);
    assert.equal(reqCheckIn.requirements.hcaptchaSolver, true);

    const normalizedCasa = (
      publicWelfarePlugin.normalizeConfig?.({
        module: MODULE_PUBLIC_WELFARE_AUTOMATION,
        config: {
          runtime: { workflow: WORKFLOW_CASA_CHECKIN },
          module: {
            [MODULE_SETTING_CASA_EMAIL]: '  user@example.com  ',
            [MODULE_SETTING_CASA_PASSWORD]: '  secret-pass  ',
          },
        },
      }) as { config: ReturnType<typeof defaultConfig> }
    ).config;
    assert.equal(normalizedCasa.runtime.workflow, WORKFLOW_CASA_CHECKIN);
    assert.equal(normalizedCasa.module[MODULE_SETTING_CASA_EMAIL], 'user@example.com');
    assert.equal(normalizedCasa.module[MODULE_SETTING_CASA_PASSWORD], 'secret-pass');

    const reqCasa = publicWelfarePlugin.runtimeRequirements?.({
      config: {
        runtime: { workflow: WORKFLOW_CASA_CHECKIN },
        module: {},
      },
    }) as { requirements: { browser?: boolean; proxy?: boolean }; handled: boolean };
    assert.equal(reqCasa.handled, true);
    assert.ok(!reqCasa.requirements.browser);
    assert.equal(reqCasa.requirements.proxy, true);
  });

  it('infers keepalive client profile and normalizes API keys/endpoints', () => {
    assert.equal(normalizeAnyKeepAliveAPIKey(' Bearer  sk-abc  '), 'sk-abc');
    assert.equal(
      anyKeepAliveModelsEndpoint('https://api.example.com/v1/responses'),
      'https://api.example.com/v1/models',
    );
    assert.equal(
      anyKeepAliveModelsEndpoint('relay.example.com'),
      'https://relay.example.com/v1/models',
    );
    assert.equal(codexVersionFromAgent('codex_cli_rs/0.116.0 (Windows)'), '0.116.0');

    const codexProfile = resolveAnyKeepAliveProfile({
      platformUrl: 'https://relay.example.com',
      model: 'gpt-5.4',
      agent: '',
      claude1M: false,
    });
    assert.equal(codexProfile.client, 'codex');
    assert.equal(codexProfile.endpoint, 'https://relay.example.com/v1/responses');
    assert.match(codexProfile.agent, /^codex-tui\//);

    const claudeProfile = resolveAnyKeepAliveProfile({
      platformUrl: 'https://relay.example.com/v1',
      model: 'claude-sonnet-4-6',
      agent: '',
      claude1M: true,
    });
    assert.equal(claudeProfile.client, 'claude_code');
    assert.equal(claudeProfile.endpoint, 'https://relay.example.com/v1/messages?beta=true');
  });

  it('resolves dynamic settingOptions for models with temp proxy release', async () => {
    await withMockAm(
      {
        'crypto.randomBytes': () => ({ data: 'deadbeefcafebabe00112233', encoding: 'hex', size: 12 }),
        'proxy.resolveBrowser': () => ({ enabled: true, url: 'http://proxy.example.com:8080' }),
        'proxy.releaseLease': () => ({ released: true }),
        'proxy.releaseTask': () => ({ released: true }),
        'http.request': (p) => {
          const params = p as { url?: string; proxy?: string };
          assert.equal(params.url, 'https://api.example.com/v1/models');
          assert.equal(params.proxy, 'http://proxy.example.com:8080');
          return {
            status: 200,
            headers: {},
            finalUrl: 'https://api.example.com/v1/models',
            bodyBase64: Buffer.from(
              JSON.stringify({ data: [{ id: 'gpt-5.4' }, { id: 'claude-sonnet-4-6' }, { id: 'gpt-5.4' }] }),
            ).toString('base64'),
          };
        },
      },
      (ctrl) => {
        const modelsRes = publicWelfarePlugin.settingOptions?.({
          module: MODULE_PUBLIC_WELFARE_AUTOMATION,
          config: {
            runtime: { workflow: WORKFLOW_ANY_KEEPALIVE },
            proxy: { source: 'manual', manualProxy: 'http://proxy.example.com:8080' },
            module: {
              [MODULE_SETTING_ANY_KEEPALIVE_PLATFORM_URL]: 'https://api.example.com',
              [MODULE_SETTING_ANY_KEEPALIVE_API_KEY]: 'sk-1',
            },
          },
          item: {
            key: `module.${MODULE_SETTING_ANY_KEEPALIVE_MODEL}`,
            label: '模型',
            controlType: 'select',
            optionsSource: MODEL_OPTIONS_SOURCE,
          },
        }) as { options: Array<{ value: string; label: string }>; handled: boolean };
        assert.equal(modelsRes.handled, true);
        assert.deepEqual(
          modelsRes.options.map((o) => o.value),
          ['claude-sonnet-4-6', 'gpt-5.4'],
        );
        assert.ok(ctrl.calls.some((c) => c.cap === 'proxy.releaseLease'));
        assert.ok(ctrl.calls.some((c) => c.cap === 'proxy.releaseTask'));

        // Also validate LinuxDo constants remain reachable
        assert.equal(LINUXDO_LOGIN_PASSWORD, 'password');
        assert.ok(MODULE_SETTING_LINUXDO_USERNAME && MODULE_SETTING_LINUXDO_PASSWORD);
      },
    );
  });
});
