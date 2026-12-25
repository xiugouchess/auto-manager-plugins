import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { withMockAm } from '@am/sdk/testing';
import {
  ACCOUNT_FIELD_PROXY_IDENTITY,
  ACCOUNT_FIELD_PROXY_SOURCE,
  ACCOUNT_SELECTION_GENERATE,
  ANYROUTER_LOGIN_DISABLED,
  ANYROUTER_LOGIN_PASSWORD,
  BORING_CLOUD_DEFAULT_PANEL_URL,
  CHECKIN_SIGNAL_SITE_EXCEPTION,
  CIALLO_LOGIN_DISABLED,
  CIALLO_LOGIN_LINUXDO,
  KEYRUO_ACCOUNT_FIELD_CLAUDE_KEY,
  KEYRUO_ACCOUNT_FIELD_OPENAI_KEY,
  KEYRUO_ACCOUNT_FIELD_PASSWORD,
  KEYRUO_ACCOUNT_FIELD_REGISTRATION_STATUS,
  KEYRUO_REGISTRATION_PENDING,
  KEYRUO_SUB2API_PROXY_OPTIONS_SOURCE,
  LINUXDO_LOGIN_DISABLED,
  LINUXDO_LOGIN_PASSWORD,
  MODEL_OPTIONS_SOURCE,
  MODULE_PUBLIC_WELFARE_AUTOMATION,
  MODULE_SETTING_ANY_KEEPALIVE_AGENT,
  MODULE_SETTING_ANY_KEEPALIVE_API_KEY,
  MODULE_SETTING_ANY_KEEPALIVE_MODEL,
  MODULE_SETTING_ANY_KEEPALIVE_PLATFORM_URL,
  MODULE_SETTING_ANYROUTER_LOGIN_METHOD,
  MODULE_SETTING_BORING_CLOUD_ACCESS_HASH,
  MODULE_SETTING_BORING_CLOUD_SITE_DOMAIN,
  MODULE_SETTING_CASA_EMAIL,
  MODULE_SETTING_CASA_PASSWORD,
  MODULE_SETTING_CHATFLOWS_PASSWORD,
  MODULE_SETTING_CHATFLOWS_USERNAME,
  MODULE_SETTING_CIALLO_LOGIN_METHOD,
  MODULE_SETTING_KEYRUO_SUB2API_ENABLED,
  MODULE_SETTING_KEYRUO_SUB2API_PROXY_ID,
  MODULE_SETTING_KEYRUO_SUB2API_URL,
  MODULE_SETTING_KEYRUO_SUB2API_ADMIN_KEY,
  MODULE_SETTING_LINUXDO_LOGIN_METHOD,
  MODULE_SETTING_LINUXDO_PASSWORD,
  MODULE_SETTING_LINUXDO_USERNAME,
  MODULE_SETTING_TELEAGENT_PASSWORD,
  MODULE_SETTING_TELEAGENT_USERNAME,
  NODE_CHECKIN,
  NODE_COMPLETE,
  NODE_HOTARU_CHECKIN,
  NODE_INITIALIZE,
  WORKFLOW_ANY_KEEPALIVE,
  WORKFLOW_BORING_CLOUD_CHECK,
  WORKFLOW_CASA_CHECKIN,
  WORKFLOW_CHATFLOWS_CHECKIN,
  WORKFLOW_KEYRUO_REGISTRATION,
  WORKFLOW_PUBLIC_WELFARE_CHECKIN,
  WORKFLOW_TELEAGENT_KEEPALIVE,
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
  it('uses js runtime with all required capabilities and pure ES2020 src', () => {
    const manifestPath = path.resolve(import.meta.dirname, '../manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      id: string;
      runtime: string;
      entry: string;
      audience: string;
      capabilities: string[];
    };
    assert.equal(manifest.id, MODULE_PUBLIC_WELFARE_AUTOMATION);
    assert.equal(manifest.runtime, 'js');
    assert.equal(manifest.entry, 'plugin.js');
    assert.equal(manifest.audience, 'all');
    for (const cap of [
      'http',
      'browser',
      'controlNodes',
      'proxy',
      'protocol',
      'accountPool',
      'persistentData',
      'webSession',
      'runtime',
    ]) {
      assert.ok(manifest.capabilities.includes(cap), `missing capability ${cap}`);
    }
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

  it('describes 1 module, 7 workflows, 26 nodes, keyruo account fields, and result_code stats', () => {
    const desc = publicWelfarePlugin.describe();
    assert.equal(desc.modules?.length, 1);
    assert.equal(desc.modules?.[0].id, MODULE_PUBLIC_WELFARE_AUTOMATION);
    assert.equal(desc.modules?.[0].defaultWorkflow, WORKFLOW_PUBLIC_WELFARE_CHECKIN);
    assert.equal(desc.workflows?.length, 7);
    assert.equal(desc.nodes?.length, 26);
    assert.deepEqual(
      desc.workflows?.map((w) => w.id),
      [
        WORKFLOW_PUBLIC_WELFARE_CHECKIN,
        WORKFLOW_CHATFLOWS_CHECKIN,
        WORKFLOW_ANY_KEEPALIVE,
        WORKFLOW_TELEAGENT_KEEPALIVE,
        WORKFLOW_KEYRUO_REGISTRATION,
        WORKFLOW_BORING_CLOUD_CHECK,
        WORKFLOW_CASA_CHECKIN,
      ],
    );
    const byId = new Map((desc.workflows ?? []).map((wf) => [wf.id, wf]));
    for (const id of [WORKFLOW_PUBLIC_WELFARE_CHECKIN, WORKFLOW_CHATFLOWS_CHECKIN, WORKFLOW_TELEAGENT_KEEPALIVE]) {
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

    assert.deepEqual(
      desc.accountFields?.map((f) => f.key),
      [
        KEYRUO_ACCOUNT_FIELD_REGISTRATION_STATUS,
        KEYRUO_ACCOUNT_FIELD_PASSWORD,
        KEYRUO_ACCOUNT_FIELD_OPENAI_KEY,
        KEYRUO_ACCOUNT_FIELD_CLAUDE_KEY,
        ACCOUNT_FIELD_PROXY_SOURCE,
        ACCOUNT_FIELD_PROXY_IDENTITY,
      ],
    );
  });

  it('normalizes and validates each workflow configuration', () => {
    const def = defaultConfig();
    assert.equal(def.runtime.workflow, WORKFLOW_PUBLIC_WELFARE_CHECKIN);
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

    // validateConfig checks Keyruo structural constraints cleanly
    assert.throws(() =>
      publicWelfarePlugin.validateConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_KEYRUO_REGISTRATION },
          account: { source: 'outlook' },
          module: {},
        },
      }),
    );
    assert.throws(() =>
      publicWelfarePlugin.validateConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_KEYRUO_REGISTRATION },
          account: { source: 'google' },
          module: { [MODULE_SETTING_KEYRUO_SUB2API_ENABLED]: true },
        },
      }),
    );
    assert.throws(() =>
      publicWelfarePlugin.validateConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_KEYRUO_REGISTRATION },
          account: { source: 'google' },
          module: { [MODULE_SETTING_KEYRUO_SUB2API_PROXY_ID]: 'not-a-number' },
        },
      }),
    );

    assert.equal(CIALLO_LOGIN_LINUXDO, 'linuxdo');
    assert.equal(CIALLO_LOGIN_DISABLED, 'disabled');
    assert.equal(LINUXDO_LOGIN_DISABLED, 'disabled');
    assert.equal(MODULE_SETTING_ANY_KEEPALIVE_MODEL, 'anyKeepAliveModel');
    assert.equal(MODULE_SETTING_ANY_KEEPALIVE_AGENT, 'anyKeepAliveAgent');
    assert.equal(MODULE_SETTING_CIALLO_LOGIN_METHOD, 'cialloLoginMethod');
    assert.equal(MODULE_SETTING_LINUXDO_LOGIN_METHOD, 'linuxDoLoginMethod');

    // Valid teleagent & chatflows & boring_cloud configs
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
    assert.doesNotThrow(() =>
      publicWelfarePlugin.validateConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_TELEAGENT_KEEPALIVE },
          module: {
            [MODULE_SETTING_TELEAGENT_USERNAME]: 'user',
            [MODULE_SETTING_TELEAGENT_PASSWORD]: 'pass',
          },
        },
      }),
    );
    assert.doesNotThrow(() =>
      publicWelfarePlugin.validateConfig?.({
        config: {
          runtime: { workflow: WORKFLOW_BORING_CLOUD_CHECK },
          module: {
            [MODULE_SETTING_BORING_CLOUD_SITE_DOMAIN]: 'example.com',
            [MODULE_SETTING_BORING_CLOUD_ACCESS_HASH]: 'hash-123',
          },
        },
      }),
    );

    // Dynamic settingConfigValues & runtimeRequirements
    const normalizedKeyruo = (
      publicWelfarePlugin.normalizeConfig?.({
        module: MODULE_PUBLIC_WELFARE_AUTOMATION,
        config: {
          runtime: { workflow: WORKFLOW_KEYRUO_REGISTRATION },
          module: {
            [MODULE_SETTING_KEYRUO_SUB2API_URL]: ' https://sub2api.example.com/// ',
            [MODULE_SETTING_KEYRUO_SUB2API_ADMIN_KEY]: ' admin-key ',
          },
        },
      }) as { config: ReturnType<typeof defaultConfig> }
    ).config;
    assert.equal(normalizedKeyruo.module[MODULE_SETTING_KEYRUO_SUB2API_URL], 'https://sub2api.example.com');
    assert.equal(normalizedKeyruo.module[MODULE_SETTING_KEYRUO_SUB2API_ADMIN_KEY], 'admin-key');
    const vals = publicWelfarePlugin.settingConfigValues?.({
      config: normalizedKeyruo,
      key: `module.${MODULE_SETTING_KEYRUO_SUB2API_ENABLED}`,
    }) as { values: string[]; handled: boolean };
    assert.equal(vals.handled, true);
    assert.deepEqual(vals.values, ['false']);

    const reqGen = publicWelfarePlugin.runtimeRequirements?.({
      config: {
        runtime: { workflow: WORKFLOW_KEYRUO_REGISTRATION },
        account: { accountSelectionMode: ACCOUNT_SELECTION_GENERATE },
        module: { [MODULE_SETTING_KEYRUO_SUB2API_ENABLED]: 'true' },
      },
    }) as { requirements: { accountPool?: boolean }; handled: boolean };
    assert.equal(reqGen.handled, true);
    assert.equal(reqGen.requirements.accountPool, false);

    const reqPool = publicWelfarePlugin.runtimeRequirements?.({
      config: {
        runtime: { workflow: WORKFLOW_KEYRUO_REGISTRATION },
        account: { accountSelectionMode: 'auto' },
        module: { [MODULE_SETTING_KEYRUO_SUB2API_ENABLED]: 'true' },
      },
    }) as { requirements: { accountPool?: boolean }; handled: boolean };
    assert.equal(reqPool.requirements.accountPool, true);

    const reqCheckIn = publicWelfarePlugin.runtimeRequirements?.({
      config: {
        runtime: { workflow: WORKFLOW_PUBLIC_WELFARE_CHECKIN },
        module: {},
      },
    }) as { requirements: { browser?: boolean; hcaptchaSolver?: boolean }; handled: boolean };
    assert.equal(reqCheckIn.requirements.browser, true);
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

    assert.equal(BORING_CLOUD_DEFAULT_PANEL_URL, 'https://la2-cp.lxd.pp.ua');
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

  it('resolves dynamic settingOptions for models (with temp proxy release) and Sub2API proxies', async () => {
    await withMockAm(
      {
        'crypto.randomBytes': () => ({ data: 'deadbeefcafebabe00112233', encoding: 'hex', size: 12 }),
        'proxy.resolveBrowser': () => ({ enabled: true, url: 'http://proxy.example.com:8080' }),
        'proxy.releaseLease': () => ({ released: true }),
        'proxy.releaseTask': () => ({ released: true }),
        'http.request': (p) => {
          const params = p as { url?: string; proxy?: string };
          if (params.url?.endsWith('/api/v1/admin/proxies/all')) {
            const request = p as { headers?: Record<string, string> };
            assert.equal(request.headers?.['x-api-key'], 'admin-key');
            return { status: 200, headers: {}, finalUrl: params.url, bodyBase64: Buffer.from(JSON.stringify({ code: 0, data: [{ id: 12, name: 'HK-Relay' }, { id: 34, name: 'US-Resin' }] })).toString('base64') };
          }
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

        assert.throws(() => publicWelfarePlugin.settingOptions?.({
          module: MODULE_PUBLIC_WELFARE_AUTOMATION,
          config: { runtime: { workflow: WORKFLOW_KEYRUO_REGISTRATION }, module: {} },
          item: { key: `module.${MODULE_SETTING_KEYRUO_SUB2API_PROXY_ID}`, label: 'Sub2API代理', controlType: 'select', optionsSource: KEYRUO_SUB2API_PROXY_OPTIONS_SOURCE },
        }));

        const proxyRes = publicWelfarePlugin.settingOptions?.({
          module: MODULE_PUBLIC_WELFARE_AUTOMATION,
          config: {
            runtime: { workflow: WORKFLOW_KEYRUO_REGISTRATION },
            module: {
              [MODULE_SETTING_KEYRUO_SUB2API_URL]: 'https://sub2api.example.com',
              [MODULE_SETTING_KEYRUO_SUB2API_ADMIN_KEY]: 'admin-key',
            },
          },
          item: {
            key: `module.${MODULE_SETTING_KEYRUO_SUB2API_PROXY_ID}`,
            label: 'Sub2API代理',
            controlType: 'select',
            optionsSource: KEYRUO_SUB2API_PROXY_OPTIONS_SOURCE,
          },
        }) as { options: Array<{ value: string; label: string }>; handled: boolean };
        assert.equal(proxyRes.handled, true);
        assert.deepEqual(proxyRes.options, [
          { value: '', label: '不使用代理' },
          { value: '12', label: 'HK-Relay' },
          { value: '34', label: 'US-Resin' },
        ]);

        // Also validate LinuxDo + Keyruo constants remain reachable
        assert.equal(KEYRUO_REGISTRATION_PENDING, 'pending');
        assert.equal(LINUXDO_LOGIN_PASSWORD, 'password');
        assert.ok(MODULE_SETTING_LINUXDO_USERNAME && MODULE_SETTING_LINUXDO_PASSWORD);
      },
    );
  });

  it('marks sensitive Keyruo account fields hidden and password-masked', async () => {
    const { accountPluginFieldDefinitions } = await import('../src/config.ts');
    const fields = accountPluginFieldDefinitions();
    const byKey = new Map(fields.map((f) => [f.key, f]));
    for (const key of [
      KEYRUO_ACCOUNT_FIELD_PASSWORD,
      KEYRUO_ACCOUNT_FIELD_OPENAI_KEY,
      KEYRUO_ACCOUNT_FIELD_CLAUDE_KEY,
    ]) {
      assert.equal(byKey.get(key)?.defaultVisible, false, `${key} should default hidden`);
      assert.equal((byKey.get(key)?.display as { type?: string } | undefined)?.type, 'password', `${key} should use password display`);
    }
    for (const key of [ACCOUNT_FIELD_PROXY_SOURCE, ACCOUNT_FIELD_PROXY_IDENTITY]) {
      assert.equal(byKey.get(key)?.defaultVisible, false, `${key} should default hidden`);
    }
  });
});
