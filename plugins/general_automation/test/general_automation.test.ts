import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { withMockAm } from '@am/sdk/testing';
import type { TaskConfig } from '@am/compat';
import {
  HANDLER_RESIN_IPINFO_COMPLETE,
  MODULE_GENERAL_AUTOMATION,
  MODULE_SETTING_RESIN_IPINFO_API_KEY,
  MODULE_SETTING_RESIN_IPINFO_BASE_URL,
  MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT,
  NODE_RESIN_IPINFO_COMPLETE,
  NODE_RESIN_IPINFO_INIT,
  NODE_RESIN_IPINFO_RUN,
  RESIN_IPINFO_DEFAULT_LEASE_LIMIT,
  RESIN_IPINFO_RANGE_ALL,
  TASK_TYPE_GENERAL_AUTOMATION,
  WORKFLOW_RESIN_IPINFO_COLLECTION,
  generalAutomationPlugin,
  normalizeResinIPInfoSources,
  parseResinIPInfoRecord,
  resinIPInfoHTMLToText,
} from '../src/index.ts';

describe('general_automation manifest, describe & config', () => {
  it('exposes manifest with audience=all, js runtime and 5 minimal capabilities', () => {
    const manifestPath = path.resolve(import.meta.dirname, '../manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      id: string;
      name: string;
      runtime: string;
      entry: string;
      audience: string;
      description: string;
      capabilities: string[];
    };
    assert.equal(manifest.id, 'general_automation');
    assert.equal(manifest.name, '通用自动化');
    assert.equal(manifest.runtime, 'js');
    assert.equal(manifest.entry, 'plugin.js');
    assert.equal(manifest.audience, 'all');
    assert.equal(manifest.description, '通用自动化插件：包含 Resin IP 信息采集。');
    assert.deepEqual(manifest.capabilities, ['http', 'browser', 'controlNodes', 'proxy', 'runtime']);
  });

  it('describes 1 taskType, 1 module, 1 workflow, and 3 nodes', () => {
    const desc = generalAutomationPlugin.describe();
    assert.equal(desc.taskTypes?.length, 1);
    assert.equal(desc.taskTypes?.[0].id, TASK_TYPE_GENERAL_AUTOMATION);
    assert.equal(desc.modules?.length, 1);
    assert.deepEqual(
      desc.modules?.map((m) => m.id),
      [MODULE_GENERAL_AUTOMATION],
    );
    assert.equal(desc.workflows?.length, 1);
    assert.equal(desc.workflows?.[0].id, WORKFLOW_RESIN_IPINFO_COLLECTION);
    assert.equal(desc.workflows?.[0].moduleId, MODULE_GENERAL_AUTOMATION);
    assert.equal(
      (desc.workflows?.[0].runtimePolicy as { supportsConcurrency?: boolean } | undefined)
        ?.supportsConcurrency,
      true,
    );
    assert.deepEqual(desc.workflows?.[0].runtimeRequirements, { browser: true, proxy: true });
    assert.equal(desc.nodes?.length, 3);
    assert.deepEqual(
      desc.nodes?.map((n) => n.id),
      [NODE_RESIN_IPINFO_INIT, NODE_RESIN_IPINFO_RUN, NODE_RESIN_IPINFO_COMPLETE],
    );

    const resinWf = desc.modules?.[0].workflows?.[0] as {
      id?: string;
      executionRanges?: Array<{ id?: string }>;
    };
    assert.equal(resinWf?.id, WORKFLOW_RESIN_IPINFO_COLLECTION);
    assert.deepEqual(
      resinWf?.executionRanges?.map((r) => r.id),
      ['full', RESIN_IPINFO_RANGE_ALL],
    );
  });

  it('normalizes resin config and accepts host-wire { module } payload key', () => {
    const def = generalAutomationPlugin.defaultConfig!({
      module: MODULE_GENERAL_AUTOMATION,
    } as unknown as Parameters<NonNullable<typeof generalAutomationPlugin.defaultConfig>>[0]) as {
      config: TaskConfig;
    };
    assert.equal(def.config.runtime.workflow, WORKFLOW_RESIN_IPINFO_COLLECTION);
    assert.equal(def.config.module[MODULE_SETTING_RESIN_IPINFO_BASE_URL], '');
    assert.equal(def.config.module[MODULE_SETTING_RESIN_IPINFO_API_KEY], '');
    assert.equal(
      def.config.module[MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT],
      RESIN_IPINFO_DEFAULT_LEASE_LIMIT,
    );

    const normResin = generalAutomationPlugin.normalizeConfig!({
      module: MODULE_GENERAL_AUTOMATION,
      config: {
        runtime: { workflow: WORKFLOW_RESIN_IPINFO_COLLECTION, executionRange: RESIN_IPINFO_RANGE_ALL },
        module: {
          [MODULE_SETTING_RESIN_IPINFO_BASE_URL]: ' resin.example.com ',
          [MODULE_SETTING_RESIN_IPINFO_API_KEY]: '  key-one  ',
          [MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT]: '3',
        },
      },
    } as unknown as Parameters<NonNullable<typeof generalAutomationPlugin.normalizeConfig>>[0]) as {
      config: TaskConfig;
    };
    assert.equal(normResin.config.module[MODULE_SETTING_RESIN_IPINFO_BASE_URL], 'resin.example.com');
    assert.equal(normResin.config.module[MODULE_SETTING_RESIN_IPINFO_API_KEY], 'key-one');
    assert.equal(normResin.config.module[MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT], 3);

    const clamped = generalAutomationPlugin.normalizeConfig!({
      moduleId: MODULE_GENERAL_AUTOMATION,
      config: {
        runtime: { workflow: WORKFLOW_RESIN_IPINFO_COLLECTION, executionRange: 'full' },
        module: {
          [MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT]: 999,
        },
      },
    }) as { config: TaskConfig };
    assert.equal(
      clamped.config.module[MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT],
      RESIN_IPINFO_DEFAULT_LEASE_LIMIT,
    );

    const val = generalAutomationPlugin.settingConfigValues!({
      config: normResin.config,
      key: `module.${MODULE_SETTING_RESIN_IPINFO_BASE_URL}`,
    });
    assert.deepEqual(val, { values: ['resin.example.com'], handled: true });
  });

  it('task identity helpers require worker, execution, and parent identities', async () => {
    const runtime = await import('../src/runtime.ts');
    const request = {} as Parameters<typeof runtime.taskWorkerID>[0];
    assert.throws(() => runtime.taskWorkerID(request), /missing required task identity: workerId/);
    assert.throws(() => runtime.taskExecutionID(request), /missing required task identity: executionId/);
    assert.throws(() => runtime.parentTaskID(request), /missing required task identity: parentTaskId/);
  });

  it('preserves upstream failure message alongside cleanup errors in executeCompleteNode', async () => {
    const state = new Map<string, string>([
      ['general_automation.runtime.browser_node', JSON.stringify({ id: 'bn-1' })],
      ['general_automation.runtime.proxy_binding', JSON.stringify({ enabled: true, key: 'p-1' })],
    ]);
    await withMockAm(
      {
        'runtime.stateGet': (p) => {
          const key = String((p as { key?: string }).key ?? '');
          return state.has(key) ? { exists: true, value: state.get(key)! } : { exists: false, value: '' };
        },
        'runtime.stateSet': (p) => {
          const { key, value } = p as { key: string; value: string };
          state.set(key, value);
          return {};
        },
        'controlNodes.releaseBrowser': () => {
          throw new Error('browser release boom');
        },
        'proxy.releaseLease': () => ({}),
        'proxy.releaseTask': () => ({}),
        'runtime.log': () => ({}),
      },
      () => {
        const out = generalAutomationPlugin.executeNode!({
          task: {
            id: 't-ga-1',
            moduleId: MODULE_GENERAL_AUTOMATION,
            nodes: [
              { id: NODE_RESIN_IPINFO_RUN, order: 2, status: 'failed', resultCode: 'failure', resultMessage: 'upstream failed' },
              { id: NODE_RESIN_IPINFO_COMPLETE, order: 3, status: 'pending' },
            ],
          },
          nodeId: NODE_RESIN_IPINFO_COMPLETE,
          handler: HANDLER_RESIN_IPINFO_COMPLETE,
          workerId: 'w-ga-1',
          executionId: 't-ga-1',
          parentTaskId: 't-ga-1',
        });
        assert.equal(out.status, 'failed');
        assert.match(String(out.resultMessage ?? ''), /upstream failed/);
        assert.match(String(out.resultMessage ?? ''), /browser release boom/);
      },
    );
  });
});

describe('resin ipinfo parsers', () => {
  it('parses IPPure and ping0 samples accurately and rejects empty/anycast/challenge pages', () => {
    const ipPureText = [
      'IP',
      '8.8.8.8',
      'ASN',
      'AS15169 - Google LLC',
      'IP2Location',
      ' United States, California, Mountain View',
      'IP属性',
      '机房IP',
      'IPPure系数',
      '7% 极度纯净',
    ].join('\n');
    const ipPureRes = parseResinIPInfoRecord('ippure', ipPureText);
    assert.equal(ipPureRes.ok, true);
    assert.deepEqual(ipPureRes.record, {
      score: 7,
      asn: 'AS15169',
      asnOwner: 'Google LLC',
      country: 'United States',
      region: 'California',
      city: 'Mountain View',
      ipType: '机房IP',
    });

    const ping0Text =
      'IP 位置 (说明?) 印度尼西亚 西加里曼丹 新当 错误提交 ASN AS150232 ASN 所有者 PT Disafa Cahaya Utama — disafacahayautama.id 企业 PT Disafa IP 类型 IDC机房 IP 风控值 78% 极度风险';
    const ping0Res = parseResinIPInfoRecord('ping0', ping0Text);
    assert.equal(ping0Res.ok, true);
    assert.deepEqual(ping0Res.record, {
      score: 78,
      country: '印度尼西亚',
      region: '西加里曼丹',
      city: '新当',
      asn: 'AS150232',
      asnOwner: 'PT Disafa Cahaya Utama',
      ipType: 'IDC机房',
    });

    const anycastPing0 = 'IP 位置 Anycast / 泛播 IP 错误提交 ASN AS13335 IP 类型 IDC IP 风控值 12%';
    const anycastRes = parseResinIPInfoRecord('ping0', anycastPing0);
    assert.equal(anycastRes.ok, true);
    assert.equal(anycastRes.record.country, undefined);

    assert.equal(parseResinIPInfoRecord('ippure', 'Just a moment...').ok, false);
    assert.equal(parseResinIPInfoRecord('ping0', 'Just a moment...').ok, false);
    assert.deepEqual(
      normalizeResinIPInfoSources(['ippure', 'IPPure', 'scamalytics', 'ping0', 'other']),
      ['ippure', 'ping0'],
    );
    const cleanedHtml = resinIPInfoHTMLToText(
      '<html><style>a{}</style><script>1</script><div>ASN</div><div>AS15169 - Google LLC</div></html>',
    );
    assert.ok(cleanedHtml.includes('AS15169 - Google LLC'));
    assert.ok(!cleanedHtml.includes('style'));
  });
});
