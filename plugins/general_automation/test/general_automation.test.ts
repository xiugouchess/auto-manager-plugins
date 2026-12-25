import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { withMockAm } from '@am/sdk/testing';
import type { TaskConfig } from '@am/compat';
import {
  HANDLER_CAPTCHA_DIAGNOSTIC,
  HANDLER_RECAPTCHA_QUEUE,
  MODULE_BROWSER_PROBE,
  MODULE_GENERAL_AUTOMATION,
  MODULE_SETTING_CAPTCHA_MODE,
  MODULE_SETTING_CAPTCHA_SAMPLES,
  MODULE_SETTING_CAPTCHA_TYPE,
  MODULE_SETTING_CAPTCHA_URL,
  MODULE_SETTING_RESIN_IPINFO_API_KEY,
  MODULE_SETTING_RESIN_IPINFO_BASE_URL,
  MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT,
  MODULE_SETTING_HCAPTCHA_DATASET_PAGE_URL,
  MODULE_SETTING_HCAPTCHA_DATASET_SITE_KEY,
  MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR,
  MODULE_SETTING_HCAPTCHA_DATASET_LOOPS,
  MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS,
  MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES,
  RECAPTCHA_QUEUE_COMMAND_COUNT,
  RESIN_IPINFO_RANGE_ALL,
  WORKFLOW_CAPTCHA_DIAGNOSTIC,
  WORKFLOW_RESIN_IPINFO_COLLECTION,
  WORKFLOW_HCAPTCHA_DATASET_COLLECTION,
  normalizeRequesterExamples,
  normalizeHcaptchaPrompt,
  executeHcaptchaDatasetCollection,
  generalAutomationPlugin,
  isTurnstileDiagnosticPageURL,
  normalizeResinIPInfoSources,
  parseResinIPInfoRecord,
  recaptchaDiagnosticImageDataURL,
  recaptchaSolveOptions,
  resinIPInfoHTMLToText,
  summarizeRecaptchaGridBatch,
} from '../src/index.ts';

function encodeUTF8Base64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAADklEQVR42mP4DwMMWFgAk5ga5mMSp/oAAAAASUVORK5CYII=';

describe('general_automation manifest, describe & config', () => {
  it('exposes manifest with audience=all, js runtime and clean description', () => {
    const manifestPath = path.resolve(import.meta.dirname, '../manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      id: string;
      runtime: string;
      entry: string;
      audience: string;
      description: string;
      capabilities: string[];
    };
    assert.equal(manifest.id, 'general_automation');
    assert.equal(manifest.runtime, 'js');
    assert.equal(manifest.entry, 'plugin.js');
    assert.equal(manifest.audience, 'all');
    assert.ok(!manifest.description.includes('管理员专属'));
    assert.ok(manifest.capabilities.includes('controlNodes'));
    assert.ok(manifest.capabilities.includes('fs'));
    assert.ok(manifest.capabilities.includes('protocol'));
  });

  it('describes 2 modules, 12 workflows, and 19 nodes', () => {
    const desc = generalAutomationPlugin.describe();
    assert.equal(desc.modules?.length, 2);
    assert.deepEqual(
      desc.modules?.map((m) => m.id),
      [MODULE_GENERAL_AUTOMATION, MODULE_BROWSER_PROBE],
    );
    assert.equal(desc.workflows?.length, 12);
    assert.deepEqual(desc.workflows?.map((workflow) => workflow.moduleId), [MODULE_GENERAL_AUTOMATION, MODULE_GENERAL_AUTOMATION, ...Array(10).fill(MODULE_BROWSER_PROBE)]);
    assert.equal(desc.workflows?.find((workflow) => workflow.id === WORKFLOW_HCAPTCHA_DATASET_COLLECTION)?.adminOnly, true);
    assert.equal(desc.nodes?.length, 19);

    const resinWf = desc.modules?.[0].workflows?.[0] as {
      id?: string;
      executionRanges?: Array<{ id?: string }>;
    };
    assert.equal(resinWf?.id, WORKFLOW_RESIN_IPINFO_COLLECTION);
    assert.equal(resinWf?.executionRanges?.[1]?.id, RESIN_IPINFO_RANGE_ALL);
  });

  it('normalizes hCaptcha dataset workflow settings and preserves example semantics', () => {
    const normalized = generalAutomationPlugin.normalizeConfig!({
      moduleId: MODULE_GENERAL_AUTOMATION,
      config: {
        runtime: { workflow: WORKFLOW_HCAPTCHA_DATASET_COLLECTION, executionRange: 'full' },
        module: {
          [MODULE_SETTING_HCAPTCHA_DATASET_PAGE_URL]: ' https://example.test/page ',
          [MODULE_SETTING_HCAPTCHA_DATASET_SITE_KEY]: ' key ',
          [MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR]: ' C:/dataset ',
          [MODULE_SETTING_HCAPTCHA_DATASET_LOOPS]: '3',
          [MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS]: '90',
          [MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES]: ['image_label_binary', ' image_drag_drop '],
        },
      },
    }) as { config: TaskConfig };
    assert.equal(normalized.config.module[MODULE_SETTING_HCAPTCHA_DATASET_PAGE_URL], 'https://example.test/page');
    assert.equal(normalized.config.module[MODULE_SETTING_HCAPTCHA_DATASET_SITE_KEY], 'key');
    assert.equal(normalized.config.module[MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR], 'C:/dataset');
    assert.equal(normalized.config.module[MODULE_SETTING_HCAPTCHA_DATASET_LOOPS], 3);
    assert.equal(normalized.config.module[MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS], 90);
    assert.deepEqual(normalized.config.module[MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES], ['image_drag_drop', 'image_label_binary']);
    assert.deepEqual(generalAutomationPlugin.runtimeRequirements!({ moduleId: MODULE_GENERAL_AUTOMATION, config: normalized.config }), { requirements: { browser: true, proxy: true }, handled: true });
    assert.deepEqual(normalizeRequesterExamples(null), []);
    assert.deepEqual(normalizeRequesterExamples('https://imgs.test/example.png'), ['https://imgs.test/example.png']);
    assert.deepEqual(normalizeRequesterExamples(['a', 'b']), ['a', 'b']);
    assert.equal(normalizeHcaptchaPrompt({ requester_question: { en: ' Choose all ' } }), 'Choose all');
  });

  it('collects 2-page hCaptcha dataset with examples and verifies 1:1 fs.writeFile vs meta.json paths and missing .result rejection', async () => {
    const req = {
      task: {
        id: 't-hc-1',
        config: {
          runtime: { workflow: WORKFLOW_HCAPTCHA_DATASET_COLLECTION },
          module: {
            [MODULE_SETTING_HCAPTCHA_DATASET_PAGE_URL]: 'https://example.test/hc',
            [MODULE_SETTING_HCAPTCHA_DATASET_SITE_KEY]: 'site-key-1',
            [MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR]: '/tmp/hc-out',
            [MODULE_SETTING_HCAPTCHA_DATASET_LOOPS]: 1,
            [MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS]: 60,
            [MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES]: ['image_label_binary'],
          },
        },
      },
      nodeId: 'hcaptcha-dataset-collect',
      handler: 'general_automation.hcaptcha_dataset.collect',
    };

    // Missing .result envelope must fail explicitly
    await withMockAm(
      {
        'runtime.stateGet': (p) =>
          (p as { key?: string }).key === 'general_automation.runtime.browser_node'
            ? { exists: true, value: JSON.stringify({ id: 'bn-hc-1' }) }
            : { exists: false, value: '' },
        'runtime.now': () => ({ unixMs: 1_000 }),
        'browser.executeAction': () => ({ captureId: 'flat-invalid' }),
      },
      () => {
        const out = executeHcaptchaDatasetCollection(req);
        assert.equal(out.status, 'failed');
        assert.match(out.resultMessage ?? '', /result envelope missing/);
      },
    );

    const payloadObj = {
      requester_question: { en: 'Click each bus' },
      requester_question_example: ['https://imgs.test/example1.png'],
      tasklist: [
        { datapoint_uri: 'https://imgs.test/p1.png' },
        { datapoint_uri: 'https://imgs.test/p2.png' },
      ],
    };
    const manifestObj = {
      requestType: 'image_label_binary',
      payloadResourceId: 'res-payload',
      captureMetadata: { source: 'mock' },
      pages: [
        { index: 0, questionResourceId: 'res-q1', media: [{ role: 'tile', order: 0, uri: 'https://imgs.test/p1.png' }] },
        { index: 1, questionResourceId: 'res-q2', media: [{ role: 'tile', order: 0, uri: 'https://imgs.test/p2.png' }] },
      ],
      resources: [
        { resourceId: 'res-q1', url: 'https://imgs.test/q1.png', mimeType: 'image/png' },
        { resourceId: 'res-q2', url: 'https://imgs.test/q2.png', mimeType: 'image/png' },
        { resourceId: 'res-p1', url: 'https://imgs.test/p1.png', mimeType: 'image/png' },
        { resourceId: 'res-p2', url: 'https://imgs.test/p2.png', mimeType: 'image/png' },
        { resourceId: 'res-ex1', url: 'https://imgs.test/example1.png', mimeType: 'image/png' },
      ],
    };
    const blobs = new Map<string, string>([
      ['res-manifest', JSON.stringify(manifestObj)],
      ['res-payload', JSON.stringify(payloadObj)],
      ['res-q1', 'PNGQ1'],
      ['res-q2', 'PNGQ2'],
      ['res-p1', 'PNGP1'],
      ['res-p2', 'PNGP2'],
      ['res-ex1', 'PNGEX1'],
    ]);
    const written = new Map<string, string>();
    await withMockAm(
      {
        'runtime.stateGet': (p) =>
          (p as { key?: string }).key === 'general_automation.runtime.browser_node'
            ? { exists: true, value: JSON.stringify({ id: 'bn-hc-1' }) }
            : { exists: false, value: '' },
        'runtime.now': () => ({ unixMs: 1_000 }),
        'crypto.randomBytes': () => ({ data: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4' }),
        'crypto.hash': (p) => {
          const data = String((p as { dataBase64?: string }).dataBase64 ?? '');
          return { digest: `h_${data.slice(0, 8)}` };
        },
        'browser.executeAction': (p) => {
          const action = (p as { commandType?: string }).commandType;
          const params = (p as { params?: { captureId?: string; resourceId?: string } }).params ?? {};
          if (action === 'capture_hcaptcha_dataset') {
            return { result: { captureId: 'cap-1', manifestResourceId: 'res-manifest' } };
          }
          if (action === 'read_hcaptcha_dataset_chunk') {
            const data = Buffer.from(blobs.get(String(params.resourceId ?? '')) ?? '', 'utf8');
            return {
              result: {
                captureId: 'cap-1',
                resourceId: params.resourceId,
                offset: 0,
                nextOffset: data.length,
                totalBytes: data.length,
                done: true,
                data: data.toString('base64'),
              },
            };
          }
          return { result: { released: true } };
        },
        'fs.writeFile': (p) => {
          const fp = String((p as { path?: string }).path ?? '');
          const b64 = String((p as { dataBase64?: string }).dataBase64 ?? '');
          written.set(fp, b64);
          return { path: fp, bytesWritten: Buffer.from(b64, 'base64').length, sha256: 'ok' };
        },
      },
      () => {
        const out = executeHcaptchaDatasetCollection(req);
        assert.equal(out.status, 'complete', out.resultMessage);
      },
    );

    const expectedPrefix = '/tmp/hc-out/image_label_binary/Click each bus/a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4/';
    for (const fullPath of written.keys()) {
      assert.ok(fullPath.startsWith(expectedPrefix), `unexpected prompt path: ${fullPath}`);
    }
    const relWritten = new Set([...written.keys()].map((k) => k.slice(expectedPrefix.length)));
    assert.ok(relWritten.has('meta.json'));
    const meta = JSON.parse(Buffer.from(written.get(expectedPrefix + 'meta.json')!, 'base64').toString('utf8')) as {
      retained_unit_count: number;
      capture_metadata: Array<{ path: string }>;
      tasks: Array<{
        resources: Array<{ path: string }>;
        question_pages: Array<{ path: string }>;
        captcha_sources: Array<{ path: string }>;
        examples: Array<{ path: string }>;
      }>;
    };
    assert.equal(meta.retained_unit_count, 2);
    const metaRefs = new Set<string>(['meta.json']);
    for (const cm of meta.capture_metadata) metaRefs.add(cm.path);
    for (const task of meta.tasks) {
      for (const r of task.resources) metaRefs.add(r.path);
      for (const q of task.question_pages) metaRefs.add(q.path);
      for (const c of task.captcha_sources) metaRefs.add(c.path);
      for (const ex of task.examples) metaRefs.add(ex.path);
    }
    assert.deepEqual([...relWritten].sort(), [...metaRefs].sort());
    assert.ok(relWritten.has('tasks/01/question.png'));
    assert.ok(relWritten.has('tasks/02/question.png'));
    assert.ok(relWritten.has('tasks/01/examples/01.png'));
    assert.ok(relWritten.has('tasks/02/examples/01.png'));
  });

  it('normalizes resin & browser_probe configs and computes dynamic captcha requirements', () => {
    const normResin = generalAutomationPlugin.normalizeConfig!({
      moduleId: MODULE_GENERAL_AUTOMATION,
      config: {
        runtime: { workflow: WORKFLOW_RESIN_IPINFO_COLLECTION, executionRange: RESIN_IPINFO_RANGE_ALL },
        module: {
          [MODULE_SETTING_RESIN_IPINFO_BASE_URL]: ' resin.example.com ',
          [MODULE_SETTING_RESIN_IPINFO_API_KEY]: '  key-one  ',
          [MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT]: '3',
        },
      },
    }) as { config: TaskConfig };
    assert.equal(normResin.config.module[MODULE_SETTING_RESIN_IPINFO_BASE_URL], 'resin.example.com');
    assert.equal(normResin.config.module[MODULE_SETTING_RESIN_IPINFO_API_KEY], 'key-one');
    assert.equal(normResin.config.module[MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT], 3);

    const reqSolveHcaptcha = generalAutomationPlugin.runtimeRequirements!({
      moduleId: MODULE_BROWSER_PROBE,
      config: {
        runtime: { workflow: WORKFLOW_CAPTCHA_DIAGNOSTIC, executionRange: 'full' },
        module: {
          [MODULE_SETTING_CAPTCHA_MODE]: 'solve',
          [MODULE_SETTING_CAPTCHA_TYPE]: 'hcaptcha',
        },
      },
    }) as { requirements: Record<string, unknown> };
    assert.deepEqual(reqSolveHcaptcha.requirements, {
      browser: true,
      proxy: true,
      hcaptchaSolver: true,
      recaptchaSolver: false,
    });

    const reqSolveRecaptcha = generalAutomationPlugin.runtimeRequirements!({
      moduleId: MODULE_BROWSER_PROBE,
      config: {
        runtime: { workflow: WORKFLOW_CAPTCHA_DIAGNOSTIC, executionRange: 'full' },
        module: {
          [MODULE_SETTING_CAPTCHA_MODE]: 'solve',
          [MODULE_SETTING_CAPTCHA_TYPE]: 'recaptcha_v2',
        },
      },
    }) as { requirements: Record<string, unknown> };
    assert.deepEqual(reqSolveRecaptcha.requirements, {
      browser: true,
      proxy: true,
      hcaptchaSolver: false,
      recaptchaSolver: true,
    });
  });

  it('accepts host-wire { module } payload key across defaultConfig, normalizeConfig and runtimeRequirements', () => {
    const defProbe = generalAutomationPlugin.defaultConfig!({
      module: MODULE_BROWSER_PROBE,
    } as unknown as Parameters<NonNullable<typeof generalAutomationPlugin.defaultConfig>>[0]) as {
      config: TaskConfig;
    };
    assert.equal(defProbe.config.runtime.workflow, 'browser_probe');

    const normProbe = generalAutomationPlugin.normalizeConfig!({
      module: MODULE_BROWSER_PROBE,
      config: {
        runtime: { workflow: 'browser_probe', executionRange: 'full' },
        module: {},
      },
    } as unknown as Parameters<NonNullable<typeof generalAutomationPlugin.normalizeConfig>>[0]) as {
      config: TaskConfig;
    };
    assert.equal(normProbe.config.runtime.workflow, 'browser_probe');

    const reqProbe = generalAutomationPlugin.runtimeRequirements!({
      module: MODULE_BROWSER_PROBE,
      config: normProbe.config,
    } as unknown as Parameters<NonNullable<typeof generalAutomationPlugin.runtimeRequirements>>[0]) as {
      requirements: Record<string, unknown>;
      handled: boolean;
    };
    assert.equal(reqProbe.handled, false);
    assert.deepEqual(reqProbe.requirements, {});

    const reqDiag = generalAutomationPlugin.runtimeRequirements!({
      module: MODULE_BROWSER_PROBE,
      config: {
        runtime: { workflow: WORKFLOW_CAPTCHA_DIAGNOSTIC, executionRange: 'full' },
        module: {
          [MODULE_SETTING_CAPTCHA_MODE]: 'solve',
          [MODULE_SETTING_CAPTCHA_TYPE]: 'hcaptcha',
        },
      },
    } as unknown as Parameters<NonNullable<typeof generalAutomationPlugin.runtimeRequirements>>[0]) as {
      requirements: Record<string, unknown>;
      handled: boolean;
    };
    assert.equal(reqDiag.handled, true);
    assert.deepEqual(reqDiag.requirements, {
      browser: true,
      proxy: true,
      hcaptchaSolver: true,
      recaptchaSolver: false,
    });
  });
});

it('task identity helpers require worker, execution, and parent identities', async () => {
  const runtime = await import('../src/runtime.ts');
  const request = {} as Parameters<typeof runtime.taskWorkerID>[0];
  assert.throws(() => runtime.taskWorkerID(request), /missing required task identity: workerId/);
  assert.throws(() => runtime.taskExecutionID(request), /missing required task identity: executionId/);
  assert.throws(() => runtime.parentTaskID(request), /missing required task identity: parentTaskId/);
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
describe('recaptcha_queue via controlNodes.recognizeRecaptchaGridBatch & diagnostics', () => {
  it('summarizes batch results across mixed workers and rejects invalid/zero-queue metadata', () => {
    const validItems = Array.from({ length: 6 }, (_, i) => ({
      index: i,
      result: {
        status: 'completed',
        agentId: i % 2 === 0 ? 'gpu-dual' : 'gpu-single',
        workerCount: i % 2 === 0 ? 2 : 1,
        pendingAtSubmit: i + 1,
        runningAtSubmit: i % 2 === 0 ? Math.min(i, 2) : 1,
        pendingAtStart: 4,
        runningAtStart: i % 2 === 0 ? 2 : 1,
        queueWaitMs: (i + 1) * 10,
        commandState: 'completed',
        device: 'cuda',
      },
    }));
    const ok = summarizeRecaptchaGridBatch({ durationMs: 120, results: validItems });
    assert.equal(ok.errors.length, 0);
    assert.equal(ok.summary.agents.length, 2);
    assert.equal(ok.summary.maxPendingAtSubmit, 6);
    assert.equal(ok.summary.maxPendingAtStart, 4);
    assert.equal(ok.summary.maxQueueWaitMs, 60);

    const noQueue = summarizeRecaptchaGridBatch({
      durationMs: 10,
      results: [
        {
          index: 0,
          result: {
            agentId: 'a1',
            workerCount: 2,
            runningAtSubmit: 1,
            runningAtStart: 1,
            pendingAtSubmit: 0,
            pendingAtStart: 0,
            queueWaitMs: 0,
          },
        },
      ],
    });
    assert.match(noQueue.errors[0], /未形成 GPU 队列/);

    const overflow = summarizeRecaptchaGridBatch({
      durationMs: 10,
      results: [
        {
          index: 0,
          result: {
            agentId: 'a1',
            workerCount: 2,
            runningAtSubmit: 3,
            runningAtStart: 2,
            pendingAtSubmit: 1,
            pendingAtStart: 1,
            queueWaitMs: 5,
          },
        },
      ],
    });
    assert.match(overflow.errors[0], /无效的 Agent\/workerCount\/running 元数据/);
  });

  it('invokes am.controlNodes.recognizeRecaptchaGridBatch with 6 requests from recaptcha-queue node', async () => {
    let capturedRequests: Array<Record<string, unknown>> = [];
    await withMockAm(
      {
        'runtime.stateGet': (params) => {
          const key = String((params as { key?: string }).key ?? '');
          if (key === 'general_automation.runtime.browser_node') {
            return { value: JSON.stringify({ id: 'bn-1', agentId: 'ag-1' }), exists: true };
          }
          return { value: '', exists: false };
        },
        'http.request': () => ({
          status: 200,
          headers: {},
          bodyBase64: encodeUTF8Base64(JSON.stringify({ siteKey: 'site-key-diag' })),
        }),
        'browser.solveRecaptchaV2': () => ({
          recaptcha: {
            checkboxOnly: false,
            prompt: 'Select all squares with bicycles',
            rows: 3,
            cols: 3,
            imageBase64: PNG_1X1_BASE64,
            imageSource: 'image_url',
            imageWidth: 300,
            imageHeight: 300,
          },
        }),
        'controlNodes.recognizeRecaptchaGridBatch': (params) => {
          const { profile, requests } = params as {
            profile?: Record<string, unknown>;
            requests: Array<Record<string, unknown>>;
          };
          assert.deepEqual(profile, {
            provider: 'vision_ai_recaptcha_solver',
            device: 'cuda',
          });
          capturedRequests = requests;
          return {
            durationMs: 220,
            results: requests.map((_: Record<string, unknown>, idx: number) => ({
              index: idx,
              result: {
                status: 'recognized',
                agentId: 'gpu-1',
                workerCount: 2,
                pendingAtSubmit: idx + 1,
                runningAtSubmit: Math.min(idx, 2),
                pendingAtStart: 4,
                runningAtStart: 2,
                queueWaitMs: (idx + 1) * 15,
                commandState: 'completed',
                device: 'cuda',
              },
            })),
          };
        },
      },
      () => {
        const outcome = generalAutomationPlugin.executeNode!({
          task: {
            id: 't-queue',
            moduleId: MODULE_BROWSER_PROBE,
            config: { runtime: { workflow: 'recaptcha_queue', executionRange: 'full' }, module: {} },
          },
          nodeId: 'recaptcha-queue',
          handler: HANDLER_RECAPTCHA_QUEUE,
          input: {},
          stepOutputs: {},
        });
        assert.equal(outcome.status, 'complete');
        assert.equal(outcome.resultCode, 'success');
        assert.equal(capturedRequests.length, RECAPTCHA_QUEUE_COMMAND_COUNT);
        assert.match(outcome.resultMessage ?? '', /6 条命令，最大并发 2，pending 峰值 4，最长排队 90ms/);
      },
    );
  });

  it('strips transient tokens before saving captcha diagnostic artifacts and detects png mime', async () => {
    assert.ok(recaptchaDiagnosticImageDataURL(PNG_1X1_BASE64).startsWith('data:image/png;base64,'));
    assert.deepEqual(
      recaptchaSolveOptions({
        recaptchaSolveCompletionMode: 'fixed_rounds',
        recaptchaSolveRoundLimit: 3,
      }),
      { mode: 'fixed_rounds', roundLimit: 3 },
    );
    assert.equal(isTurnstileDiagnosticPageURL('https://seekai.cc/sign-up'), true);
    assert.equal(isTurnstileDiagnosticPageURL('https://seekai.cc/other'), false);

    const savedArtifacts: Array<{ name: string; content: string }> = [];
    await withMockAm(
      {
        'runtime.stateGet': (params) =>
          (params as { key?: string }).key === 'general_automation.runtime.browser_node'
            ? { value: JSON.stringify({ id: 'bn-1' }), exists: true }
            : { value: '', exists: false },
        'runtime.saveDebugArtifact': (params) => {
          const { name, extension, payloadBase64 } = params as {
            name?: string;
            extension?: string;
            payloadBase64?: string;
          };
          const decoded = Buffer.from(String(payloadBase64 ?? ''), 'base64').toString('utf8');
          savedArtifacts.push({ name: String(name), content: decoded });
          const fileName = `${String(name)}${String(extension ?? '.json')}`;
          return {
            fileName,
            scopeId: 'test-scope',
            url: `/api/debug-artifacts/file?scopeId=test-scope&file=${encodeURIComponent(fileName)}`,
          };
        },
        'browser.solveHcaptcha': () => ({
          type: 'hcaptcha',
          phase: 'passed',
          token: 'transient-secret-token',
          rounds: 2,
        }),
      },
      () => {
      const outcome = generalAutomationPlugin.executeNode!({
        task: {
          id: 't-cap',
          moduleId: MODULE_BROWSER_PROBE,
          config: {
            runtime: { workflow: WORKFLOW_CAPTCHA_DIAGNOSTIC, executionRange: 'full' },
            module: {
              [MODULE_SETTING_CAPTCHA_TYPE]: 'hcaptcha',
              [MODULE_SETTING_CAPTCHA_MODE]: 'solve',
              [MODULE_SETTING_CAPTCHA_URL]: 'https://example.test/fixture',
              [MODULE_SETTING_CAPTCHA_SAMPLES]: 1,
            },
          },
        },
        nodeId: 'captcha-diagnostic',
        handler: HANDLER_CAPTCHA_DIAGNOSTIC,
        input: {},
        stepOutputs: {},
      });
      assert.equal(outcome.status, 'complete');
      assert.equal(savedArtifacts.length, 2);
      for (const art of savedArtifacts) {
        assert.ok(!art.content.includes('transient-secret-token'));
      }
    });
  });

  it('fails recaptcha token mode when solver completes without a token', async () => {
    const { executeRecaptchaSolve } = await import('../src/recaptcha.ts');
    await withMockAm(
      {
        'runtime.stateGet': (params) =>
          (params as { key?: string }).key === 'general_automation.runtime.browser_node'
            ? { value: JSON.stringify({ id: 'bn-1' }), exists: true }
            : { value: '', exists: false },
        'runtime.now': () => ({ unixMs: 1_700_000_000_000 }),
        'http.request': () => ({
          status: 200,
          headers: {},
          bodyBase64: encodeUTF8Base64(JSON.stringify({ siteKey: 'site-key-diag' })),
        }),
        'browser.solveRecaptchaV2': () => ({
          type: 'recaptcha_v2',
          phase: 'round_limit',
          completionReason: 'round_limit',
          token: '',
          rounds: 2,
        }),
      },
      () => {
        const outcome = executeRecaptchaSolve({
          task: {
            id: 't-cap-token',
            moduleId: MODULE_BROWSER_PROBE,
            config: {
              runtime: { workflow: WORKFLOW_CAPTCHA_DIAGNOSTIC, executionRange: 'full' },
              module: {
                recaptchaSolveCompletionMode: 'token',
              },
            },
          },
          nodeId: 'solve-recaptcha',
          handler: 'general_automation.browser_probe.solve_recaptcha',
          workerId: 'w-cap-token',
          executionId: 'e-cap-token',
          parentTaskId: 't-cap-token',
          input: {},
          stepOutputs: {},
        });
        assert.equal(outcome.status, 'failed');
        assert.match(outcome.resultMessage ?? '', /未获得 token/);
      },
    );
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
            moduleId: MODULE_BROWSER_PROBE,
            nodes: [
              { id: 'prev-node', order: 1, status: 'failed', resultCode: 'failure', resultMessage: 'upstream failed' },
              { id: 'browser-probe-complete', order: 2, status: 'pending' },
            ],
          },
          nodeId: 'browser-probe-complete',
          handler: 'general_automation.browser_probe.complete',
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
