import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadPluginForTest, withMockAm } from '@am/sdk/testing';
import type { TaskConfig } from '@am/compat';
import {
  ALL_RUNTIME_DIAGNOSTICS_WORKFLOWS,
  HANDLER_BROWSER_PROBE_COMPLETE,
  HANDLER_BROWSER_PROBE_OPEN,
  HANDLER_CAPTCHA_DIAGNOSTIC,
  HANDLER_HCAPTCHA_3X3_COMPLETE,
  HANDLER_HCAPTCHA_3X3_FILL_IDENTITY,
  HANDLER_HCAPTCHA_3X3_INIT,
  HANDLER_HCAPTCHA_3X3_OPEN_SIGNUP,
  HANDLER_HCAPTCHA_3X3_SOLVE_CAPTCHA,
  HANDLER_HCAPTCHA_DATASET_COMPLETE,
  HANDLER_HCAPTCHA_DATASET_LOGIN,
  HANDLER_HCAPTCHA_DATASET_RUN,
  HANDLER_RECAPTCHA_QUEUE,
  HANDLER_RECAPTCHA_SOLVE,
  HCAPTCHA_DATASET_DEMO_A_URL,
  HCAPTCHA_DATASET_TARGET_DEMO_A,
  HCAPTCHA_DATASET_TARGET_LINUXDO,
  LINUXDO_LOGIN_PASSWORD,
  MODULE_RUNTIME_DIAGNOSTICS,
  MODULE_SETTING_BILLING_COUNTRY,
  MODULE_SETTING_BROWSER_PROBE_FAIL_ON_OPEN,
  MODULE_SETTING_BROWSER_PROBE_URLS,
  MODULE_SETTING_BROWSER_PROBE_WAIT_SECONDS,
  MODULE_SETTING_CAPTCHA_MODE,
  MODULE_SETTING_CAPTCHA_SAMPLES,
  MODULE_SETTING_CAPTCHA_TYPE,
  MODULE_SETTING_CAPTCHA_URL,
  MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_LOGIN_METHOD,
  MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_PASSWORD,
  MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_USERNAME,
  MODULE_SETTING_HCAPTCHA_DATASET_LOOPS,
  MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES,
  MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS,
  MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR,
  MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE,
  NODE_BROWSER_PROBE_COMPLETE,
  NODE_HCAPTCHA_3X3_COMPLETE,
  NODE_HCAPTCHA_3X3_FILL_IDENTITY,
  NODE_HCAPTCHA_3X3_INIT,
  NODE_HCAPTCHA_3X3_OPEN_SIGNUP,
  NODE_HCAPTCHA_3X3_SOLVE_CAPTCHA,
  NODE_HCAPTCHA_DATASET_COMPLETE,
  NODE_HCAPTCHA_DATASET_LOGIN,
  NODE_HCAPTCHA_DATASET_RUN,
  RECAPTCHA_QUEUE_COMMAND_COUNT,
  STATE_ACCOUNT,
  STATE_BROWSER_NODE,
  STATE_FAILURE,
  STATE_HCAPTCHA_CAPTURE_ID,
  STATE_PROXY_BINDING,
  TASK_TYPE_RUNTIME_DIAGNOSTICS,
  WORKFLOW_BROWSER_PROBE,
  WORKFLOW_CAPTCHA_DIAGNOSTIC,
  WORKFLOW_GPU_CONTROL_NODE_PROBE,
  WORKFLOW_HCAPTCHA_3X3_TEST,
  WORKFLOW_HCAPTCHA_DATASET_COLLECTION,
  WORKFLOW_RECAPTCHA_QUEUE,
  WORKFLOW_RECAPTCHA_SOLVE,
  billingCountryOptions,
  buildHcaptcha3x3AccountPoolRequest,
  buildSampleFiles,
  defaultHcaptcha3x3Config,
  executeHcaptchaDatasetCollection,
  executeHcaptchaDatasetLinuxDoLogin,
  executeRecaptchaSolve,
  hcaptcha3x3TestWorkflow,
  imageSize,
  isTurnstileDiagnosticPageURL,
  normalizeHcaptchaPrompt,
  normalizeHcaptchaPromptDir,
  normalizeRequesterExamples,
  parseExampleDomObservation,
  recaptchaDiagnosticImageDataURL,
  recaptchaSolveOptions,
  runtimeDiagnosticsPlugin,
  summarizeRecaptchaGridBatch,
} from '../src/index.ts';

function encodeUTF8Base64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

function makeMinimalJpeg(width: number, height: number, marker = 0xc0): Buffer {
  const buf = Buffer.alloc(17);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = marker;
  buf.writeUInt16BE(11, 4);
  buf[6] = 8;
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[11] = 1;
  buf[12] = 1;
  buf[13] = 0x11;
  buf[14] = 0;
  buf[15] = 0xff;
  buf[16] = 0xd9;
  return buf;
}

function encodeSimpleMsgpack(value: unknown): Buffer {
  const chunks: Buffer[] = [];
  const write = (v: unknown): void => {
    if (v === null || v === undefined) {
      chunks.push(Buffer.from([0xc0]));
    } else if (typeof v === 'boolean') {
      chunks.push(Buffer.from([v ? 0xc3 : 0xc2]));
    } else if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0x7f) {
      chunks.push(Buffer.from([v]));
    } else if (typeof v === 'string') {
      const b = Buffer.from(v, 'utf8');
      if (b.length <= 31) chunks.push(Buffer.from([0xa0 | b.length]), b);
      else if (b.length <= 0xff) chunks.push(Buffer.from([0xd9, b.length]), b);
      else {
        const hdr = Buffer.alloc(3);
        hdr[0] = 0xda;
        hdr.writeUInt16BE(b.length, 1);
        chunks.push(hdr, b);
      }
    } else if (Array.isArray(v)) {
      chunks.push(Buffer.from([0x90 | v.length]));
      for (const item of v) write(item);
    } else if (typeof v === 'object') {
      const entries = Object.entries(v as Record<string, unknown>);
      chunks.push(Buffer.from([0x80 | entries.length]));
      for (const [k, val] of entries) {
        write(k);
        write(val);
      }
    } else {
      throw new Error('unsupported test msgpack value: ' + typeof v);
    }
  };
  write(value);
  return Buffer.concat(chunks);
}

const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAADklEQVR42mP4DwMMWFgAk5ga5mMSp/oAAAAASUVORK5CYII=';

describe('runtime_diagnostics manifest, describe & config', () => {
  it('exposes manifest with id=runtime_diagnostics, audience=all and 9 capabilities', () => {
    const manifestPath = path.resolve(import.meta.dirname, '../manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      schemaVersion: number;
      id: string;
      name: string;
      version: string;
      runtime: string;
      entry: string;
      audience: string;
      description: string;
      capabilities: string[];
      hooks: { tickIntervalSeconds: number; onTaskFinished: boolean };
    };
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.id, 'runtime_diagnostics');
    assert.equal(manifest.name, '运行诊断');
    assert.equal(manifest.version, '1.0.0');
    assert.equal(manifest.runtime, 'js');
    assert.equal(manifest.entry, 'plugin.js');
    assert.equal(manifest.audience, 'all');
    assert.deepEqual(manifest.capabilities, [
      'http',
      'protocol',
      'browser',
      'controlNodes',
      'accountPool',
      'fs',
      'proxy',
      'webSession',
      'runtime',
    ]);
    assert.deepEqual(manifest.hooks, { tickIntervalSeconds: 0, onTaskFinished: false });
  });

  it('describes 1 module, 1 taskType, 12 workflows, 22 nodes, consistent adminOnly and 1:1 handlers', () => {
    const desc = runtimeDiagnosticsPlugin.describe();
    assert.equal(desc.taskTypes?.length, 1);
    const taskType = desc.taskTypes![0];
    assert.equal(taskType.id, TASK_TYPE_RUNTIME_DIAGNOSTICS);
    assert.equal(taskType.label, '运行诊断');
    assert.equal(taskType.accountPluginId, TASK_TYPE_RUNTIME_DIAGNOSTICS);
    assert.equal(taskType.persistenceNamespace, TASK_TYPE_RUNTIME_DIAGNOSTICS);
    assert.equal(taskType.accountPluginPools?.length, 7);
    assert.equal((taskType.runtimePolicy as { supportsConcurrency?: boolean })?.supportsConcurrency, true);
    assert.equal(desc.accountFields, undefined);

    assert.equal(desc.modules?.length, 1);
    const mod = desc.modules![0];
    assert.equal(mod.id, MODULE_RUNTIME_DIAGNOSTICS);
    assert.equal(mod.name, '运行诊断');
    assert.equal(mod.defaultWorkflow, WORKFLOW_BROWSER_PROBE);
    assert.equal(mod.workflows?.length, 12);

    assert.equal(desc.workflows?.length, 12);
    assert.equal(desc.nodes?.length, 22);
    assert.deepEqual(
      desc.workflows?.map((w) => w.id),
      ALL_RUNTIME_DIAGNOSTICS_WORKFLOWS,
    );

    const nodeById = new Map(desc.nodes!.map((n) => [n.id, n]));
    assert.equal(nodeById.size, 22);
    const handlerSet = new Set<string>();
    for (const n of desc.nodes!) {
      assert.equal(n.taskType, TASK_TYPE_RUNTIME_DIAGNOSTICS);
      assert.equal(n.group, '运行诊断');
      const handler = String(n.handler ?? '');
      assert.ok(handler.startsWith('runtime_diagnostics.'), `unexpected handler prefix: ${handler}`);
      assert.ok(!handlerSet.has(handler), `duplicate handler: ${handler}`);
      handlerSet.add(handler);
    }

    const modWorkflows = (mod.workflows ?? []) as Array<{ id: string; adminOnly?: boolean }>;
    for (const wf of desc.workflows!) {
      assert.equal(wf.moduleId, MODULE_RUNTIME_DIAGNOSTICS);
      assert.equal(wf.executionKind, 'browser');
      const modWf = modWorkflows.find((w) => w.id === wf.id);
      assert.ok(modWf, `workflow ${wf.id} missing in modules[0].workflows`);
      assert.equal(Boolean(modWf.adminOnly), Boolean(wf.adminOnly));
      if (wf.id === WORKFLOW_HCAPTCHA_DATASET_COLLECTION) {
        assert.equal(wf.adminOnly, true);
        assert.equal(modWf.adminOnly, true);
      } else {
        assert.equal(Boolean(wf.adminOnly), false);
      }
      const lifecycle = wf.lifecycle as { initializeNodeId?: string; finalizeNodeId?: string } | undefined;
      assert.ok(lifecycle?.initializeNodeId);
      assert.ok(lifecycle?.finalizeNodeId);
      const stepNodes = wf.nodes ?? [];
      assert.equal(stepNodes[0]?.id, lifecycle?.initializeNodeId);
      assert.equal(stepNodes[stepNodes.length - 1]?.id, lifecycle?.finalizeNodeId);
      for (const s of stepNodes) {
        assert.ok(s.handler, `step ${s.id} in ${wf.id} missing handler`);
        const def = nodeById.get(s.id);
        assert.ok(def, `step ${s.id} in ${wf.id} missing in desc.nodes`);
        assert.equal(def.handler, s.handler);
      }
      assert.ok(
        !(wf.webSessionPersistenceModes ?? []).includes('temporary'),
        `${wf.id} must not list 'temporary' in webSessionPersistenceModes`,
      );
    }
  });

  it('aligns settingsSchema keys with normalizeConfig across all 12 workflows', () => {
    const desc = runtimeDiagnosticsPlugin.describe();
    const def = (runtimeDiagnosticsPlugin.defaultConfig!({
      module: MODULE_RUNTIME_DIAGNOSTICS,
    }) as { config: TaskConfig }).config;

    const collectKeys = (schema: unknown): string[] => {
      const keys: string[] = [];
      const visit = (item: unknown) => {
        if (!item || typeof item !== 'object') return;
        const obj = item as Record<string, unknown>;
        if (typeof obj.key === 'string') keys.push(obj.key);
        for (const childKey of ['fields', 'items', 'sections', 'children']) {
          if (Array.isArray(obj[childKey])) {
            for (const c of obj[childKey] as unknown[]) visit(c);
          }
        }
      };
      if (Array.isArray(schema)) {
        for (const s of schema) visit(s);
      }
      return keys;
    };

    for (const wf of desc.workflows!) {
      const norm = (runtimeDiagnosticsPlugin.normalizeConfig!({
        module: MODULE_RUNTIME_DIAGNOSTICS,
        config: { ...def, runtime: { ...def.runtime, workflow: wf.id } },
      }) as { config: TaskConfig }).config;
      const normMod = norm.module ?? {};
      for (const key of collectKeys(wf.settingsSchema)) {
        assert.ok(!key.includes('${'), `unexpanded key in ${wf.id}: ${key}`);
        if (key.startsWith('module.')) {
          const mk = key.slice('module.'.length);
          assert.ok(
            Object.prototype.hasOwnProperty.call(normMod, mk),
            `[${wf.id}] settingsSchema key "${key}" missing from normalizeConfig().module`,
          );
        }
      }
    }
  });

  it('validates hcaptcha_dataset_collection and hcaptcha_3x3_test with both { module } and { moduleId }', () => {
    const normalized = runtimeDiagnosticsPlugin.normalizeConfig!({
      module: MODULE_RUNTIME_DIAGNOSTICS,
      config: {
        runtime: { workflow: WORKFLOW_HCAPTCHA_DATASET_COLLECTION, executionRange: 'full' },
        module: {
          [MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE]: ' linuxdo ',
          [MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR]: ' C:/dataset ',
          [MODULE_SETTING_HCAPTCHA_DATASET_LOOPS]: '3',
          [MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS]: '90',
          [MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES]: ['image_label_binary', ' image_drag_drop '],
          [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_LOGIN_METHOD]: ' password ',
          [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_USERNAME]: ' linux-user ',
          [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_PASSWORD]: ' linux-pass ',
        },
      },
    }) as { config: TaskConfig };
    assert.equal(normalized.config.module[MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE], HCAPTCHA_DATASET_TARGET_LINUXDO);
    assert.equal(normalized.config.module[MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR], 'C:/dataset');
    assert.equal(normalized.config.module[MODULE_SETTING_HCAPTCHA_DATASET_LOOPS], 3);
    assert.equal(normalized.config.module[MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS], 90);
    assert.deepEqual(normalized.config.module[MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES], [
      'image_drag_drop',
      'image_label_binary',
    ]);
    assert.equal(normalized.config.module[MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_LOGIN_METHOD], 'password');
    assert.equal(normalized.config.module[MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_USERNAME], 'linux-user');
    assert.equal(normalized.config.module[MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_PASSWORD], 'linux-pass');

    runtimeDiagnosticsPlugin.validateConfig!({ module: MODULE_RUNTIME_DIAGNOSTICS, config: normalized.config });
    runtimeDiagnosticsPlugin.validateConfig!({ moduleId: MODULE_RUNTIME_DIAGNOSTICS, config: normalized.config });

    // Must NOT skip validation when module === 'runtime_diagnostics'
    assert.throws(
      () =>
        runtimeDiagnosticsPlugin.validateConfig!({
          module: MODULE_RUNTIME_DIAGNOSTICS,
          config: {
            runtime: { workflow: WORKFLOW_HCAPTCHA_DATASET_COLLECTION, executionRange: 'full' },
            module: {
              [MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE]: HCAPTCHA_DATASET_TARGET_DEMO_A,
              [MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR]: 'relative/path',
              [MODULE_SETTING_HCAPTCHA_DATASET_LOOPS]: 1,
              [MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS]: 10,
              [MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES]: [],
            },
          },
        }),
      /must be absolute/,
    );

    const defaultSite = runtimeDiagnosticsPlugin.normalizeConfig!({
      moduleId: MODULE_RUNTIME_DIAGNOSTICS,
      config: {
        runtime: { workflow: WORKFLOW_HCAPTCHA_DATASET_COLLECTION, executionRange: 'full' },
        module: { [MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR]: '/tmp/demo-a' },
      },
    }) as { config: TaskConfig };
    assert.equal(defaultSite.config.module[MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE], HCAPTCHA_DATASET_TARGET_DEMO_A);
    runtimeDiagnosticsPlugin.validateConfig!({ moduleId: MODULE_RUNTIME_DIAGNOSTICS, config: defaultSite.config });

    const skippedLogin = executeHcaptchaDatasetLinuxDoLogin({
      task: { id: 't-demo-a-skip', config: defaultSite.config },
      nodeId: NODE_HCAPTCHA_DATASET_LOGIN,
      handler: HANDLER_HCAPTCHA_DATASET_LOGIN,
    });
    assert.equal(skippedLogin.status, 'complete');
    assert.match(String(skippedLogin.resultMessage ?? ''), /demo-A/);

    assert.deepEqual(
      runtimeDiagnosticsPlugin.runtimeRequirements!({
        moduleId: MODULE_RUNTIME_DIAGNOSTICS,
        config: normalized.config,
      }),
      { requirements: { browser: true, proxy: true }, handled: true },
    );
    assert.deepEqual(normalizeRequesterExamples(null), []);
    assert.deepEqual(normalizeRequesterExamples('https://imgs.test/example.png'), ['https://imgs.test/example.png']);
    assert.deepEqual(normalizeRequesterExamples(['a', 'b']), ['a', 'b']);
    assert.equal(normalizeHcaptchaPrompt({ requester_question: { en: ' Choose all ' } }), 'Choose all');
    assert.equal(
      normalizeHcaptchaPromptDir('Ρlace the correct animal icon: 2x2'),
      'place the correct animal icon_ 2x2',
    );
    assert.equal(normalizeHcaptchaPromptDir('Ѕеlесt  TWO  shapes?'), 'select two shapes_');
  });

  it('computes dynamic runtimeRequirements for all special workflows and accepts { module } wire format', () => {
    const defProbe = runtimeDiagnosticsPlugin.defaultConfig!({
      module: MODULE_RUNTIME_DIAGNOSTICS,
    }) as { config: TaskConfig };
    assert.equal(defProbe.config.runtime.workflow, WORKFLOW_BROWSER_PROBE);

    const reqProbe = runtimeDiagnosticsPlugin.runtimeRequirements!({
      module: MODULE_RUNTIME_DIAGNOSTICS,
      config: defProbe.config,
    }) as { requirements: Record<string, unknown>; handled: boolean };
    assert.equal(reqProbe.handled, false);
    assert.deepEqual(reqProbe.requirements, {});

    const reqSolveHcaptcha = runtimeDiagnosticsPlugin.runtimeRequirements!({
      module: MODULE_RUNTIME_DIAGNOSTICS,
      config: {
        runtime: { workflow: WORKFLOW_CAPTCHA_DIAGNOSTIC, executionRange: 'full' },
        module: {
          [MODULE_SETTING_CAPTCHA_MODE]: 'solve',
          [MODULE_SETTING_CAPTCHA_TYPE]: 'hcaptcha',
        },
      },
    }) as { requirements: Record<string, unknown>; handled: boolean };
    assert.equal(reqSolveHcaptcha.handled, true);
    assert.deepEqual(reqSolveHcaptcha.requirements, {
      browser: true,
      proxy: true,
      hcaptchaSolver: true,
      recaptchaSolver: false,
    });

    const reqSolveRecaptcha = runtimeDiagnosticsPlugin.runtimeRequirements!({
      moduleId: MODULE_RUNTIME_DIAGNOSTICS,
      config: {
        runtime: { workflow: WORKFLOW_CAPTCHA_DIAGNOSTIC, executionRange: 'full' },
        module: {
          [MODULE_SETTING_CAPTCHA_MODE]: 'solve',
          [MODULE_SETTING_CAPTCHA_TYPE]: 'recaptcha_v2',
        },
      },
    }) as { requirements: Record<string, unknown>; handled: boolean };
    assert.deepEqual(reqSolveRecaptcha.requirements, {
      browser: true,
      proxy: true,
      hcaptchaSolver: false,
      recaptchaSolver: true,
    });

    for (const gpuWf of [WORKFLOW_GPU_CONTROL_NODE_PROBE, WORKFLOW_RECAPTCHA_QUEUE]) {
      assert.deepEqual(
        runtimeDiagnosticsPlugin.runtimeRequirements!({
          module: MODULE_RUNTIME_DIAGNOSTICS,
          config: { runtime: { workflow: gpuWf, executionRange: 'full' }, module: {} },
        }),
        {
          requirements: {
            browser: true,
            proxy: true,
            recaptchaSolver: true,
            recaptchaGPUOnly: true,
          },
          handled: true,
        },
      );
    }

    assert.deepEqual(
      runtimeDiagnosticsPlugin.runtimeRequirements!({
        module: MODULE_RUNTIME_DIAGNOSTICS,
        config: { runtime: { workflow: WORKFLOW_RECAPTCHA_SOLVE, executionRange: 'full' }, module: {} },
      }),
      {
        requirements: {
          browser: true,
          proxy: true,
          recaptchaSolver: true,
        },
        handled: true,
      },
    );

    assert.deepEqual(
      runtimeDiagnosticsPlugin.runtimeRequirements!({
        module: MODULE_RUNTIME_DIAGNOSTICS,
        config: { runtime: { workflow: WORKFLOW_HCAPTCHA_3X3_TEST, executionRange: 'full' }, module: {} },
      }),
      {
        requirements: {
          accountPool: true,
          browser: true,
          hcaptchaSolver: true,
          proxy: true,
        },
        handled: true,
      },
    );
  });
});

describe('hcaptcha_dataset collection & Linux.do wake', () => {
  it('logs in directly at linux.do/login with copied credentials flow and stops before collection', async () => {
    const events: string[] = [];
    let state: Record<string, unknown> = {
      url: 'https://linux.do/login',
      title: 'LinuxDo',
      text: 'Log in',
      readyState: 'complete',
      loading: false,
      pendingUrl: '',
      lastNavigationError: '',
    };
    let filledUser = '';
    let filledPass = '';
    let solvedTurnstile = 0;
    let solvedHcaptcha = 0;
    let loginClicked = 0;
    let openedUrl = '';
    let nowMs = 1_700_000_000_000;
    let modalVisible = false;
    let captureStarted = 0;
    let captureReleased = 0;
    const runtimeState = new Map<string, string>();

    const req = {
      task: {
        id: 't-hc-login',
        config: {
          runtime: { workflow: WORKFLOW_HCAPTCHA_DATASET_COLLECTION },
          module: {
            [MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE]: HCAPTCHA_DATASET_TARGET_LINUXDO,
            [MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR]: '/tmp/hc-do',
            [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_LOGIN_METHOD]: LINUXDO_LOGIN_PASSWORD,
            [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_USERNAME]: 'linux-user',
            [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_PASSWORD]: 'linux-pass',
          },
        },
      },
      nodeId: NODE_HCAPTCHA_DATASET_LOGIN,
      handler: HANDLER_HCAPTCHA_DATASET_LOGIN,
    };

    await withMockAm(
      {
        'runtime.stateGet': (p) => {
          const key = String((p as { key?: string }).key ?? '');
          if (key === STATE_BROWSER_NODE) {
            return { exists: true, value: JSON.stringify({ id: 'bn-login-1' }) };
          }
          return runtimeState.has(key)
            ? { exists: true, value: runtimeState.get(key)! }
            : { exists: false, value: '' };
        },
        'runtime.stateSet': (p) => {
          const params = p as { key?: string; value?: string };
          runtimeState.set(String(params.key ?? ''), String(params.value ?? ''));
          return {};
        },
        'browser.networkCapture.start': () => {
          captureStarted += 1;
          return { captureId: 'cap-login' };
        },
        'browser.networkCapture.release': () => {
          captureReleased += 1;
          return { released: true };
        },
        'runtime.log': () => ({}),
        'runtime.now': () => ({ unixMs: nowMs }),
        'runtime.sleep': (p) => {
          nowMs += Math.max(1, Number((p as { ms?: number }).ms ?? 0));
          return { sleptMs: 0 };
        },
        'browser.openURL': (p) => {
          openedUrl = String((p as { url?: string }).url ?? '');
          events.push(`open:${openedUrl}`);
          state = { ...state, url: openedUrl, readyState: 'complete', text: 'Log in' };
          return { result: { url: openedUrl } };
        },
        'browser.getState': () => state,
        'browser.queryElements': (p) => {
          const query = (p as { query?: { selector?: string; selectors?: string[] } }).query ?? {};
          const selectors = [...(query.selectors ?? []), ...(query.selector ? [query.selector] : [])];
          const selector = selectors.join(',');
          if (selectors.some((item) => item.includes('#discourse-modal-title'))) {
            return modalVisible ? [{ tag: 'button', selector: '.d-modal .modal-close' }] : [];
          }
          if (selector.includes('challenges.cloudflare.com')) {
            return [{ tag: 'iframe', selector: 'iframe[src*="challenges.cloudflare.com"]' }];
          }
          if (selector.includes('#login-account-name')) {
            if (state.url === 'https://linux.do/') return [];
            return [
              { tag: 'input', selector: '#login-account-name' },
              { tag: 'input', selector: '#login-account-password' },
            ];
          }
          return [];
        },
        'browser.locateElement': (p) => {
          const query = (p as { query?: { selector?: string } }).query ?? {};
          return { found: true, clickable: true, x: 10, y: 20, width: 120, height: 30, selector: query.selector };
        },
        'browser.fill': (p) => {
          const outer = p as Record<string, unknown>;
          const params = (outer.request ?? outer) as { selector?: string; value?: string };
          if (params.selector === '#login-account-name') filledUser = String(params.value ?? '');
          if (params.selector === '#login-account-password') filledPass = String(params.value ?? '');
          return { value: params.value ?? '', valueLength: String(params.value ?? '').length };
        },
        'browser.getElement': (p) => {
          const outer = p as { selector?: string; request?: { selector?: string } };
          const selector = String(outer.request?.selector ?? outer.selector ?? '');
          return selector === '#login-account-name'
            ? { value: filledUser, valueLength: filledUser.length }
            : { value: '', valueLength: filledPass.length };
        },
        'browser.executeAction': (p) => {
          const commandType = String((p as { commandType?: string }).commandType ?? '');
          if (commandType === 'click_hcaptcha_checkbox') {
            events.push('checkbox-clicked');
            modalVisible = true;
            return { result: {} };
          }
          return { result: {} };
        },
        'browser.frames.inspect': () => ({
          frames: modalVisible
            ? [
                {
                  readable: true,
                  targetFound: true,
                  targetSelector: '.challenge-view',
                  matchedSelectors: ['.challenge-view', '.prompt-text'],
                  text: 'Pick the animal that can fly Skip EN',
                  url: 'https://newassets.hcaptcha.com/frame=challenge',
                  targetId: 'frame-challenge',
                  viewportWidth: 400,
                  viewportHeight: 600,
                },
              ]
            : [],
        }),
        'browser.click': (p) => {
          const outer = p as Record<string, unknown>;
          const request = (outer.request ?? outer) as { selector?: string; pattern?: string };
          events.push('click:' + JSON.stringify(request));
          if (request.selector === '#login-button' || String(request.pattern ?? '').length > 0) {
            loginClicked += 1;
            events.push('submit');
            modalVisible = true;
            state = { ...state, url: 'https://linux.do/login', text: 'Human Verification', readyState: 'complete' };
          }
          return { clicked: true, url: String(state.url) };
        },
        'browser.hcaptchaStatus': () => {
          events.push('token-check');
          return {
            present: true,
            checked: false,
            token: '',
            challengeVisible: modalVisible,
            status: modalVisible ? 'loading' : 'pending_click',
          };
        },
        'browser.solveTurnstile': () => {
          solvedTurnstile += 1;
          return { phase: 'not_present' };
        },
        'browser.solveHcaptcha': () => {
          solvedHcaptcha += 1;
          return { phase: 'passed' };
        },
      },
      () => {
        const out = executeHcaptchaDatasetLinuxDoLogin(req);
        assert.equal(out.status, 'complete', `${out.resultMessage}`);
        assert.equal(out.resultCode, 'success');
      },
    );

    assert.equal(openedUrl, 'https://linux.do/login');
    assert.equal(filledUser, 'linux-user');
    assert.equal(filledPass, 'linux-pass');
    assert.equal(loginClicked, 1);
    assert.equal(solvedTurnstile, 1);
    assert.equal(solvedHcaptcha, 0);
    assert.equal(captureStarted, 1);
    assert.equal(captureReleased, 0);
    assert.equal(runtimeState.get(STATE_HCAPTCHA_CAPTURE_ID), 'cap-login');
  });

  it('clicks hCaptcha checkbox during Linux.do wake when status is pending_click', async () => {
    let nowMs = 1_700_000_000_000;
    let challengeVisible = false;
    let checkboxClicked = 0;
    let filledUser = '';
    let filledPass = '';
    const runtimeState = new Map<string, string>();
    let state: Record<string, unknown> = {
      url: 'about:blank',
      title: '',
      text: '',
      readyState: 'complete',
      loading: false,
      pendingUrl: '',
      lastNavigationError: '',
    };
    const req = {
      task: {
        id: 't-hc-login-checkbox',
        config: {
          runtime: { workflow: WORKFLOW_HCAPTCHA_DATASET_COLLECTION },
          module: {
            [MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE]: HCAPTCHA_DATASET_TARGET_LINUXDO,
            [MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR]: '/tmp/hc-login-checkbox',
            [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_LOGIN_METHOD]: LINUXDO_LOGIN_PASSWORD,
            [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_USERNAME]: 'linux-user',
            [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_PASSWORD]: 'linux-pass',
          },
        },
      },
      nodeId: NODE_HCAPTCHA_DATASET_LOGIN,
      handler: HANDLER_HCAPTCHA_DATASET_LOGIN,
    };

    await withMockAm(
      {
        'runtime.now': () => ({ unixMs: nowMs, rfc3339: new Date(nowMs).toISOString() }),
        'runtime.sleep': (p) => {
          nowMs += Number((p as { durationMs?: number }).durationMs ?? 0);
          return {};
        },
        'runtime.stateGet': (p) => {
          const key = String((p as { key?: string }).key ?? '');
          if (key === STATE_BROWSER_NODE) {
            return { exists: true, value: JSON.stringify({ id: 'bn-login-checkbox' }) };
          }
          return runtimeState.has(key)
            ? { exists: true, value: runtimeState.get(key)! }
            : { exists: false, value: '' };
        },
        'runtime.stateSet': (p) => {
          const reqState = p as { key?: string; value?: string };
          runtimeState.set(String(reqState.key ?? ''), String(reqState.value ?? ''));
          return {};
        },
        'browser.networkCapture.start': () => ({ captureId: 'cap-checkbox' }),
        'browser.openURL': (p) => {
          const url = String((p as { url?: string }).url ?? '');
          state = { ...state, url, title: 'Login', text: 'Log In', readyState: 'complete' };
          return { url };
        },
        'browser.getState': () => state,
        'browser.queryElements': (p) => {
          const reqQ = ((p as { request?: Record<string, unknown> }).request ?? p) as { selector?: string };
          const sel = String(reqQ.selector ?? '');
          if (sel.includes('#login-account-name')) return { elements: [{ tag: 'input' }] };
          return { elements: [] };
        },
        'browser.fill': (p) => {
          const outer = p as Record<string, unknown>;
          const params = (outer.request ?? outer) as { selector?: string; value?: string };
          if (params.selector === '#login-account-name') filledUser = String(params.value ?? '');
          if (params.selector === '#login-account-password') filledPass = String(params.value ?? '');
          return { value: params.value ?? '', valueLength: String(params.value ?? '').length };
        },
        'browser.getElement': (p) => {
          const outer = p as { selector?: string; request?: { selector?: string } };
          const selector = String(outer.request?.selector ?? outer.selector ?? '');
          return selector === '#login-account-name'
            ? { value: filledUser, valueLength: filledUser.length }
            : { value: '', valueLength: filledPass.length };
        },
        'browser.click': () => ({ clicked: true, url: String(state.url) }),
        'browser.executeAction': (p) => {
          const commandType = String((p as { commandType?: string }).commandType ?? '');
          if (commandType === 'click_hcaptcha_checkbox') {
            checkboxClicked += 1;
            challengeVisible = true;
          }
          return { result: {} };
        },
        'browser.hcaptchaStatus': () => ({
          present: true,
          checked: false,
          token: '',
          challengeVisible,
          status: challengeVisible ? 'loading' : 'pending_click',
        }),
        'browser.frames.inspect': () => ({
          frames: challengeVisible
            ? [
                {
                  readable: true,
                  targetFound: true,
                  targetSelector: '.challenge-view',
                  matchedSelectors: ['.challenge-view', '.prompt-text'],
                  text: 'Click the animal with feathers Skip EN',
                  url: 'https://newassets.hcaptcha.com/frame=challenge',
                  targetId: 'frame-challenge',
                  viewportWidth: 400,
                  viewportHeight: 600,
                },
              ]
            : [],
        }),
      },
      () => {
        const out = executeHcaptchaDatasetLinuxDoLogin(req);
        assert.equal(out.status, 'complete', out.resultMessage);
      },
    );

    assert.equal(checkboxClicked, 1);
    assert.equal(runtimeState.get(STATE_HCAPTCHA_CAPTURE_ID), 'cap-checkbox');
  });

  it('releases capture and clears runtime state when Linux.do wake fails before handoff', async () => {
    let captureStarted = 0;
    const releasedIds: string[] = [];
    const runtimeState = new Map<string, string>();
    const req = {
      task: {
        id: 't-hc-login-fail',
        config: {
          runtime: { workflow: WORKFLOW_HCAPTCHA_DATASET_COLLECTION },
          module: {
            [MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE]: HCAPTCHA_DATASET_TARGET_LINUXDO,
            [MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR]: '/tmp/hc-login-fail',
            [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_LOGIN_METHOD]: LINUXDO_LOGIN_PASSWORD,
            [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_USERNAME]: 'linux-user',
            [MODULE_SETTING_HCAPTCHA_DATASET_LINUXDO_PASSWORD]: 'linux-pass',
          },
        },
      },
      nodeId: NODE_HCAPTCHA_DATASET_LOGIN,
      handler: HANDLER_HCAPTCHA_DATASET_LOGIN,
    };

    await withMockAm(
      {
        'runtime.stateGet': (p) => {
          const key = String((p as { key?: string }).key ?? '');
          if (key === STATE_BROWSER_NODE) {
            return { exists: true, value: JSON.stringify({ id: 'bn-login-fail' }) };
          }
          return runtimeState.has(key)
            ? { exists: true, value: runtimeState.get(key)! }
            : { exists: false, value: '' };
        },
        'runtime.stateSet': (p) => {
          const params = p as { key?: string; value?: string };
          runtimeState.set(String(params.key ?? ''), String(params.value ?? ''));
          return {};
        },
        'runtime.log': () => ({}),
        'runtime.now': () => ({ unixMs: 1_700_000_000_000 }),
        'browser.networkCapture.start': () => {
          captureStarted += 1;
          return { captureId: 'cap-login-fail' };
        },
        'browser.networkCapture.release': (p) => {
          releasedIds.push(String((p as { captureId?: string }).captureId ?? ''));
          return { released: true };
        },
        'browser.openURL': () => ({ result: { url: 'https://linux.do/' } }),
        'browser.getState': () => ({
          url: 'https://linux.do/',
          title: 'LINUX DO',
          text: 'Home feed',
          readyState: 'complete',
          loading: false,
          pendingUrl: '',
          lastNavigationError: '',
        }),
        'browser.hcaptchaStatus': () => ({
          url: 'https://linux.do/',
          present: false,
          checked: false,
          token: '',
          challengeVisible: false,
          status: 'not_present',
        }),
        'browser.queryElements': () => [],
      },
      () => {
        const out = executeHcaptchaDatasetLinuxDoLogin(req);
        assert.equal(out.status, 'failed');
        assert.equal(out.resultCode, 'failure');
        assert.match(String(out.resultMessage ?? ''), /未出现 hCAPTCHA 题目/);
      },
    );

    assert.equal(captureStarted, 1);
    assert.deepEqual(releasedIds, ['cap-login-fail']);
    assert.equal(runtimeState.get(STATE_HCAPTCHA_CAPTURE_ID), '');
  });

  it('reuses handed-off challenge and network capture without reopening page or clicking checkbox', async () => {
    const runHandoff = async (mode: 'success' | 'failure') => {
      const handoffCaptureId = mode === 'success' ? 'cap-handoff-ok' : 'cap-handoff-fail';
      const runtimeState = new Map<string, string>([[STATE_HCAPTCHA_CAPTURE_ID, handoffCaptureId]]);
      const payload = {
        request_type: mode === 'success' ? 'image_drag_drop' : 'unsupported_type',
        requester_question: { en: 'Drag the shape to the matching slot' },
        requester_question_example: null,
        request_config: { version: 0 },
        tasklist: [
          {
            datapoint_uri: 'https://imgs.test/handoff/bg.jpg',
            task_key: 'tk-handoff-1',
            entities: [
              { entity_id: 'eh1', entity_uri: 'https://imgs.test/handoff/e1.png', coords: [1, 2], size: [3, 4] },
            ],
          },
        ],
      };
      const blobs: Record<string, Buffer> = {
        'payload-h': Buffer.from(JSON.stringify(payload), 'utf8'),
        'bg-h': Buffer.from('JPEG-HANDOFF', 'utf8'),
        'e1-h': Buffer.from('PNG-HANDOFF', 'utf8'),
      };
      let captureStarted = 0;
      let opens = 0;
      let frameClicks = 0;
      const releasedIds: string[] = [];
      const written: string[] = [];
      let nowMs = 50_000;

      const req = {
        task: {
          id: `t-hc-handoff-${mode}`,
          config: {
            runtime: { workflow: WORKFLOW_HCAPTCHA_DATASET_COLLECTION },
            module: {
              [MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE]: HCAPTCHA_DATASET_TARGET_LINUXDO,
              [MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR]: '/tmp/hc-handoff/',
              [MODULE_SETTING_HCAPTCHA_DATASET_LOOPS]: 1,
              [MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS]: 60,
              [MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES]: [],
            },
          },
        },
        nodeId: NODE_HCAPTCHA_DATASET_RUN,
        handler: HANDLER_HCAPTCHA_DATASET_RUN,
      };

      const out = await withMockAm(
        {
          'runtime.stateGet': (p) => {
            const key = String((p as { key?: string }).key ?? '');
            if (key === STATE_BROWSER_NODE) {
              return { exists: true, value: JSON.stringify({ id: 'bn-handoff' }) };
            }
            return runtimeState.has(key)
              ? { exists: true, value: runtimeState.get(key)! }
              : { exists: false, value: '' };
          },
          'runtime.stateSet': (p) => {
            const params = p as { key?: string; value?: string };
            runtimeState.set(String(params.key ?? ''), String(params.value ?? ''));
            return {};
          },
          'runtime.log': () => ({}),
          'runtime.now': () => ({ unixMs: nowMs }),
          'runtime.sleep': (p) => {
            nowMs += Number((p as { ms?: number }).ms ?? 0);
            return { sleptMs: 0 };
          },
          'crypto.hash': (p) => ({
            digest: crypto
              .createHash('sha256')
              .update(Buffer.from(String((p as { dataBase64?: string }).dataBase64 ?? ''), 'base64'))
              .digest('hex'),
          }),
          'browser.networkCapture.start': () => {
            captureStarted += 1;
            return { captureId: 'cap-should-not-start' };
          },
          'browser.networkCapture.list': (p) => {
            assert.equal((p as { request?: { captureId?: string } }).request?.captureId, handoffCaptureId);
            return {
              captureId: handoffCaptureId,
              active: true,
              resources: [
                {
                  resourceId: 'payload-h',
                  requestId: 'req-p',
                  contextId: 'tab-1',
                  url: 'https://api.hcaptcha.com/getcaptcha/handoff',
                  method: 'POST',
                  status: 200,
                  completed: true,
                  mimeType: 'application/json',
                  bytes: blobs['payload-h'].length,
                },
                {
                  resourceId: 'bg-h',
                  requestId: 'req-bg',
                  contextId: 'tab-1',
                  url: 'https://imgs.test/handoff/bg.jpg',
                  method: 'GET',
                  status: 200,
                  completed: true,
                  mimeType: 'image/jpeg',
                  bytes: blobs['bg-h'].length,
                },
                {
                  resourceId: 'e1-h',
                  requestId: 'req-e1',
                  contextId: 'tab-1',
                  url: 'https://imgs.test/handoff/e1.png',
                  method: 'GET',
                  status: 200,
                  completed: true,
                  mimeType: 'image/png',
                  bytes: blobs['e1-h'].length,
                },
              ],
            };
          },
          'browser.networkCapture.readChunk': (p) => {
            const req2 = (p as { request?: { captureId?: string; resourceId?: string; offset?: number } }).request ?? {};
            assert.equal(req2.captureId, handoffCaptureId);
            const id = String(req2.resourceId ?? '');
            const bytes = blobs[id] ?? Buffer.alloc(0);
            const offset = Number(req2.offset ?? 0);
            const slice = bytes.subarray(offset, offset + 32768);
            return {
              captureId: handoffCaptureId,
              resourceId: id,
              offset,
              nextOffset: offset + slice.length,
              totalBytes: bytes.length,
              done: offset + slice.length >= bytes.length,
              data: slice.toString('base64'),
            };
          },
          'browser.networkCapture.release': (p) => {
            releasedIds.push(String((p as { captureId?: string }).captureId ?? ''));
            return { released: true };
          },
          'browser.openURL': () => {
            opens += 1;
            return { result: { url: 'https://example.test/demo' } };
          },
          'browser.frames.inspect': () => ({
            frames: [
              {
                readable: true,
                targetFound: true,
                targetSelector: '.challenge-view',
                matchedSelectors: ['.challenge-view', '.prompt-text'],
                text: 'Drag the shape to the matching slot Skip EN',
                url: 'https://newassets.hcaptcha.com/frame=challenge',
                targetId: 'frame-handoff',
                viewportWidth: 400,
                viewportHeight: 600,
              },
            ],
          }),
          'browser.frames.click': () => {
            frameClicks += 1;
            return { clicked: true, targetFound: true };
          },
          'browser.frames.query': () => ({
            targetId: 'frame-handoff',
            found: true,
            url: 'https://newassets.hcaptcha.com/frame=challenge',
            baseUri: 'https://newassets.hcaptcha.com/frame=challenge',
            rect: { x: 0, y: 0, width: 400, height: 600 },
            text: 'Drag the shape to the matching slot',
            selectorCounts: { '.prompt-text': 1, '.task-image': 1, canvas: 0 },
            selectorTexts: { '.prompt-text': 'Drag the shape to the matching slot' },
            media: [],
            resourceUrls: [],
          }),
          'browser.frames.screenshot': () => ({
            targetId: 'frame-handoff',
            format: 'png',
            data: PNG_1X1_BASE64,
            width: 3,
            height: 3,
            bytes: Buffer.from(PNG_1X1_BASE64, 'base64').length,
          }),
          'fs.writeFile': (p) => {
            const fp = String((p as { path?: string }).path ?? '');
            written.push(fp);
            return { path: fp, bytesWritten: 1, sha256: 'ok' };
          },
        },
        () => executeHcaptchaDatasetCollection(req),
      );
      return { out, captureStarted, opens, frameClicks, releasedIds, written, runtimeState };
    };

    const ok = await runHandoff('success');
    assert.equal(ok.out.status, 'complete', ok.out.resultMessage);
    assert.equal(ok.captureStarted, 0);
    assert.equal(ok.opens, 0);
    assert.equal(ok.frameClicks, 0);
    assert.deepEqual(ok.releasedIds, ['cap-handoff-ok']);
    assert.equal(ok.runtimeState.get(STATE_HCAPTCHA_CAPTURE_ID), '');
    assert.ok(ok.written.some((p) => p.endsWith('/question.png')));
    assert.ok(ok.written.some((p) => p.endsWith('/captcha.json')));
    assert.ok(ok.written.some((p) => p.endsWith('/meta.json')));

    const fail = await runHandoff('failure');
    assert.equal(fail.out.status, 'failed');
    assert.match(String(fail.out.resultMessage ?? ''), /unsupported hcaptcha request_type/);
    assert.equal(fail.captureStarted, 0);
    assert.equal(fail.opens, 0);
    assert.equal(fail.frameClicks, 0);
    assert.deepEqual(fail.releasedIds, ['cap-handoff-fail']);
    assert.equal(fail.runtimeState.get(STATE_HCAPTCHA_CAPTURE_ID), '');
  });

  it('collects flat dataset samples under <type>/<normalized_prompt>/<payload_sha256_16>', async () => {
    const req = {
      task: {
        id: 't-hc-1',
        config: {
          runtime: { workflow: WORKFLOW_HCAPTCHA_DATASET_COLLECTION },
          module: {
            [MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE]: HCAPTCHA_DATASET_TARGET_DEMO_A,
            [MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR]: '/tmp/hc-out/',
            [MODULE_SETTING_HCAPTCHA_DATASET_LOOPS]: 5,
            [MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS]: 60,
            [MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES]: [],
          },
        },
      },
      nodeId: NODE_HCAPTCHA_DATASET_RUN,
      handler: HANDLER_HCAPTCHA_DATASET_RUN,
    };

    const specs: Array<{
      kind: 'image_drag_drop' | 'image_label_area_select' | 'image_label_binary';
      prompt: string;
      dynamic?: boolean;
    }> = [
      { kind: 'image_drag_drop', prompt: 'Drag the TWO shapes to their matching outlines' },
      { kind: 'image_drag_drop', prompt: 'Ρlace the correct animal icon that fits the grid pattern' },
      { kind: 'image_label_area_select', prompt: 'Click on the place where the dots are coming from', dynamic: true },
      { kind: 'image_label_area_select', prompt: 'Please click on the TWO points where the line breaks', dynamic: false },
      { kind: 'image_label_binary', prompt: 'Pick all items with the same number of wheels as the example' },
    ];
    let nowMs = 10_000;
    let opens = 0;
    let checkboxClicks = 0;
    let refreshClicks = 0;
    let promptIndex = 0;
    let captureStarted = 0;
    let captureReleased = 0;
    let fetchCalls = 0;
    let screenshotCalls = 0;
    let evals = 0;
    let exampleDomPolls = 0;
    const callOrder: string[] = [];
    const written: Array<{ path: string; content: string; bytes: Buffer }> = [];
    const captured: Record<number, Array<Record<string, unknown>>> = {};
    const blobs: Record<string, Buffer> = {};
    const expectedHashes: string[] = [];

    const register = (index: number) => {
      const spec = specs[index];
      let payload: Record<string, unknown>;
      const list: Array<Record<string, unknown>> = [];
      if (spec.kind === 'image_drag_drop') {
        payload = {
          request_type: 'image_drag_drop',
          requester_question: { en: spec.prompt },
          requester_question_example: null,
          request_config: { version: 0 },
          tasklist: [
            {
              datapoint_uri: 'https://imgs.test/tip/bg-' + index + '.jpg',
              task_key: 'tk-' + index,
              entities: [
                { entity_id: 'e' + index + 'a', entity_uri: 'https://imgs.test/tip/e' + index + 'a.png', coords: [1, 2], size: [3, 4] },
                { entity_id: 'e' + index + 'b', entity_uri: 'https://imgs.test/tip/e' + index + 'b.png', coords: [5, 6], size: [7, 8] },
              ],
            },
          ],
        };
        blobs['bg-' + index] = Buffer.from('JPEG-' + index, 'utf8');
        blobs['ea-' + index] = Buffer.from('PNG-A-' + index, 'utf8');
        blobs['eb-' + index] = Buffer.from('PNG-B-' + index, 'utf8');
        list.push(
          { resourceId: 'bg-' + index, requestId: 'req-bg-' + index, contextId: 'tab-1', url: 'https://imgs.test/tip/bg-' + index + '.jpg', method: 'GET', status: 200, completed: true, mimeType: 'image/jpeg', bytes: blobs['bg-' + index].length },
          { resourceId: 'ea-' + index, requestId: 'req-ea-' + index, contextId: 'tab-1', url: 'https://imgs.test/tip/e' + index + 'a.png', method: 'GET', status: 200, completed: true, mimeType: 'image/png', bytes: blobs['ea-' + index].length },
        );
        if (index !== 1) {
          list.push({ resourceId: 'eb-' + index, requestId: 'req-eb-' + index, contextId: 'tab-1', url: 'https://imgs.test/tip/e' + index + 'b.png', method: 'GET', status: 200, completed: true, mimeType: 'image/png', bytes: blobs['eb-' + index].length });
        }
      } else if (spec.kind === 'image_label_area_select') {
        const mediaUrl = spec.dynamic ? 'https://imgs.test/tip/vid-' + index : 'https://imgs.test/tip/static-' + index + '.jpg';
        payload = {
          request_type: 'image_label_area_select',
          requester_question: { en: spec.prompt },
          requester_question_example: null,
          request_config: { version: 0 },
          tasklist: [{ datapoint_uri: mediaUrl, task_key: 'tk-' + index }],
        };
        if (spec.dynamic) {
          blobs['vid-' + index] = Buffer.from('WEBM-' + index, 'utf8');
          list.push({ resourceId: 'vid-' + index, requestId: 'req-vid-' + index, contextId: 'tab-1', url: mediaUrl + '.webm', method: 'GET', status: 206, completed: true, mimeType: 'video/webm', bytes: blobs['vid-' + index].length });
        } else {
          blobs['static-' + index] = Buffer.from('STATIC-JPG-' + index, 'utf8');
        }
      } else {
        payload = {
          request_type: 'image_label_binary',
          requester_question: { en: spec.prompt },
          requester_question_example: ['https://imgs.test/tip/example-' + index + '.jpg'],
          request_config: { version: 0 },
          tasklist: [
            { datapoint_uri: 'https://imgs.test/tip/tile-' + index + '-1.jpg', task_key: 'tk-' + index + '-1' },
            { datapoint_uri: 'https://imgs.test/tip/tile-' + index + '-2.jpg', task_key: 'tk-' + index + '-2' },
          ],
        };
        blobs['tile1-' + index] = makeMinimalJpeg(128, 128);
        blobs['tile2-' + index] = makeMinimalJpeg(128, 128);
        blobs['ex-' + index] = makeMinimalJpeg(110, 440);
        list.push(
          { resourceId: 'tile1-' + index, requestId: 'req-t1-' + index, contextId: 'tab-1', url: 'https://imgs.test/tip/tile-' + index + '-1.jpg', method: 'GET', status: 200, completed: true, mimeType: 'image/jpeg', bytes: blobs['tile1-' + index].length },
          { resourceId: 'tile2-' + index, requestId: 'req-t2-' + index, contextId: 'tab-1', url: 'https://imgs.test/tip/tile-' + index + '-2.jpg', method: 'GET', status: 200, completed: true, mimeType: 'image/jpeg', bytes: blobs['tile2-' + index].length },
          { resourceId: 'ex-' + index, requestId: 'req-ex-' + index, contextId: 'tab-1', url: 'https://imgs.test/tip/example-' + index + '.jpg', method: 'GET', status: 200, completed: true, mimeType: 'image/jpeg', bytes: blobs['ex-' + index].length },
        );
      }

      const payloadBytes = Buffer.from(JSON.stringify(payload), 'utf8');
      const canonicalBytes = Buffer.from(JSON.stringify(payload, null, 2), 'utf8');
      expectedHashes.push(crypto.createHash('sha256').update(canonicalBytes).digest('hex').slice(0, 16));
      blobs['payload-' + index] = payloadBytes;
      list.unshift({
        resourceId: 'payload-' + index,
        requestId: 'req-p-' + index,
        contextId: 'tab-1',
        url: 'https://api.test/getcaptcha/1/' + index,
        method: 'POST',
        status: 200,
        completed: true,
        mimeType: 'application/json',
        bytes: payloadBytes.length,
      });
      captured[index] = list;
    };
    for (let i = 0; i < specs.length; i += 1) register(i);

    await withMockAm(
      {
        'runtime.stateGet': (p) =>
          (p as { key?: string }).key === STATE_BROWSER_NODE
            ? { exists: true, value: JSON.stringify({ id: 'bn-hc-1' }) }
            : { exists: false, value: '' },
        'runtime.now': () => ({ unixMs: nowMs }),
        'runtime.sleep': (p) => {
          nowMs += Number((p as { ms?: number }).ms ?? 0);
          return { sleptMs: 0 };
        },
        'crypto.hash': (p) => {
          const data = String((p as { dataBase64?: string }).dataBase64 ?? '');
          return { digest: crypto.createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex') };
        },
        'browser.openURL': (p) => {
          opens += 1;
          callOrder.push('openURL');
          const opened = String((p as { url?: string }).url ?? '');
          assert.equal(opened, HCAPTCHA_DATASET_DEMO_A_URL);
          return { result: { url: opened } };
        },
        'browser.frames.inspect': (p) => {
          const selectors = (p as { request?: { selectors?: string[] } }).request?.selectors ?? [];
          const prompt = specs[promptIndex % specs.length].prompt;
          const frames: Array<Record<string, unknown>> = [
            { readable: true, targetFound: true, targetSelector: '#checkbox', matchedSelectors: ['#checkbox'], text: 'I am human', targetId: 'frame-checkbox', viewportWidth: 302, viewportHeight: 76 },
          ];
          if (checkboxClicks > 0) {
            frames.push({
              readable: true,
              targetFound: true,
              targetSelector: selectors.includes('.refresh.button') ? '.refresh.button' : '.challenge-view',
              matchedSelectors: ['.challenge-view', '.prompt-text', '.refresh.button', ...(selectors.includes('canvas') ? ['canvas'] : [])],
              text: prompt + ' Please try again. Skip EN',
              url: 'https://newassets.hcaptcha.com/frame=challenge',
              targetId: 'frame-challenge',
              viewportWidth: 400,
              viewportHeight: 600,
            });
          }
          return { frames };
        },
        'browser.frames.click': (p) => {
          const request = (p as { request?: { selectors?: string[]; targetIds?: string[] } }).request ?? {};
          const selector = (request.selectors ?? [])[0];
          const targetId = (request.targetIds ?? [])[0];
          if (selector === '#checkbox' && targetId === 'frame-checkbox') {
            checkboxClicks += 1;
            return { clicked: true, targetFound: true, targetSelector: selector, frameUrl: 'https://newassets.hcaptcha.com/frame=checkbox', frameWidth: 302, frameHeight: 76 };
          }
          if (selector === '.refresh.button' && targetId === 'frame-challenge') {
            refreshClicks += 1;
            promptIndex += 1;
            return { clicked: true, targetFound: true, targetSelector: selector, frameUrl: 'https://newassets.hcaptcha.com/frame=challenge', frameWidth: 400, frameHeight: 600 };
          }
          return { clicked: false, targetFound: false };
        },
        'browser.networkCapture.start': () => {
          captureStarted += 1;
          callOrder.push('captureStart');
          return { captureId: 'cap-1' };
        },
        'browser.networkCapture.list': () => {
          if (captureStarted === 0 || checkboxClicks === 0) return { captureId: 'cap-1', active: true, resources: [] };
          const all: Array<Record<string, unknown>> = [];
          for (let i = 0; i <= promptIndex; i += 1) for (const r of captured[i] ?? []) all.push(r);
          return { captureId: 'cap-1', active: true, resources: all };
        },
        'browser.networkCapture.readChunk': (p) => {
          const req2 = (p as { request?: { resourceId?: string; offset?: number } }).request ?? {};
          const id = String(req2.resourceId);
          const bytes = blobs[id] ?? Buffer.alloc(0);
          const offset = Number(req2.offset ?? 0);
          const slice = bytes.subarray(offset, offset + 32768);
          return { captureId: 'cap-1', resourceId: id, offset, nextOffset: offset + slice.length, totalBytes: bytes.length, done: offset + slice.length >= bytes.length, data: slice.toString('base64') };
        },
        'browser.networkCapture.release': () => {
          captureReleased += 1;
          return { released: true };
        },
        'browser.frames.query': () => {
          const prompt = specs[promptIndex % specs.length].prompt;
          return {
            targetId: 'frame-challenge',
            found: true,
            url: 'https://newassets.hcaptcha.com/frame=challenge',
            baseUri: 'https://newassets.hcaptcha.com/frame=challenge',
            rect: { x: 0, y: 0, width: 400, height: 600 },
            text: prompt,
            selectorCounts: { '.prompt-text': 1, '.task-image': 2, canvas: 0 },
            selectorTexts: { '.prompt-text': prompt },
            media: [],
            resourceUrls: [],
          };
        },
        'browser.frames.screenshot': () => {
          screenshotCalls += 1;
          const png = Buffer.from('PNG-THUMB-' + promptIndex, 'utf8');
          return { targetId: 'frame-challenge', format: 'png', data: png.toString('base64'), width: 400, height: 600, bytes: png.length };
        },
        'browser.frames.fetch': (p) => {
          fetchCalls += 1;
          const request = (p as { request?: { url?: string; credentials?: string } }).request ?? {};
          assert.equal(request.credentials, 'omit');
          const url = String(request.url ?? '');
          const i = promptIndex % specs.length;
          captured[i].push({ resourceId: 'static-' + i, requestId: 'req-static-' + i, contextId: 'tab-1', url, method: 'GET', status: 200, completed: true, mimeType: 'image/jpeg', bytes: blobs['static-' + i].length });
          return { targetId: 'frame-challenge', url, status: 200, ok: true, contentType: 'image/jpeg' };
        },
        'browser.executeAction': (p) => {
          const commandType = String((p as { commandType?: string }).commandType ?? '');
          const params = (p as { params?: { url?: string } }).params ?? {};
          if (commandType === 'get_loaded_resource' && String(params.url ?? '').includes('/tip/e1b.png')) {
            return { result: { status: 'ready', data: Buffer.from('PNG-B-1', 'utf8').toString('base64'), mimeType: 'image/png', source: 'network', url: params.url } };
          }
          throw new Error('loaded resource not found');
        },
        'browser.evalMainWorld': () => {
          evals += 1;
          exampleDomPolls += 1;
          if (exampleDomPolls === 1) {
            return {
              value: [
                {
                  index: 0,
                  url: 'https://imgs.test/tip/example-4.jpg',
                  boxWidth: 90,
                  boxHeight: 90,
                  imgWidth: 90,
                  imgHeight: 360,
                  boxTop: 20,
                  imgTop: -115,
                  marginTopPx: -180,
                  loadingHidden: false,
                },
              ],
            };
          }
          return {
            value: [
              {
                index: 0,
                url: 'https://imgs.test/tip/example-4.jpg',
                boxWidth: 90,
                boxHeight: 90,
                imgWidth: 90,
                imgHeight: 360,
                boxTop: 20,
                imgTop: -160,
                marginTopPx: -225,
                loadingHidden: true,
              },
            ],
          };
        },
        'fs.writeFile': (p) => {
          const fp = String((p as { path?: string }).path ?? '');
          const b64 = String((p as { dataBase64?: string }).dataBase64 ?? '');
          const buf = Buffer.from(b64, 'base64');
          written.push({ path: fp, content: buf.toString('utf8'), bytes: buf });
          return { path: fp, bytesWritten: buf.length, sha256: 'ok' };
        },
      },
      () => {
        const out = executeHcaptchaDatasetCollection(req);
        assert.equal(out.status, 'complete', out.resultMessage);
        assert.equal(opens, 1);
        assert.equal(checkboxClicks, 1);
        assert.equal(refreshClicks, 4);
        assert.equal(captureStarted, 1);
        assert.equal(captureReleased, 1);
        assert.equal(fetchCalls, 1);
        assert.equal(screenshotCalls, 5);
        assert.equal(evals, 2);
        assert.deepEqual(callOrder, ['captureStart', 'openURL']);
      },
    );
  });

  it('parses PNG/JPEG/WebP dimensions and computes sprite frame index from DOM observations', () => {
    assert.deepEqual(imageSize(Buffer.from(PNG_1X1_BASE64, 'base64')), { width: 3, height: 3 });
    assert.deepEqual(imageSize(makeMinimalJpeg(110, 440, 0xc0)), { width: 110, height: 440 });
    assert.deepEqual(imageSize(makeMinimalJpeg(128, 128, 0xc2)), { width: 128, height: 128 });
    const vp8x = Buffer.alloc(30);
    vp8x.write('RIFF', 0, 'ascii');
    vp8x.write('WEBP', 8, 'ascii');
    vp8x.write('VP8X', 12, 'ascii');
    vp8x[24] = 109;
    vp8x[27] = 183;
    vp8x[28] = 1;
    assert.deepEqual(imageSize(vp8x), { width: 110, height: 440 });
    assert.equal(imageSize(Buffer.from('not-an-image', 'utf8')), undefined);

    const settled = parseExampleDomObservation(
      {
        index: 0,
        url: 'https://imgs.hcaptcha.com/abc',
        boxWidth: 90,
        boxHeight: 90,
        imgWidth: 90,
        imgHeight: 360,
        boxTop: 20,
        imgTop: -160,
        marginTopPx: -225,
        loadingHidden: true,
      },
      0,
    );
    assert.equal(settled.frameCount, 4);
    assert.equal(settled.spriteFrameIndex, 2);
    assert.equal(settled.aligned, true);
  });

  it('formats multi-round samples with -1/-2 suffixes and single captcha.json/meta.json', async () => {
    await withMockAm(
      {
        'crypto.hash': (p) => ({
          digest: crypto
            .createHash('sha256')
            .update(Buffer.from(String((p as { dataBase64?: string }).dataBase64 ?? ''), 'base64'))
            .digest('hex'),
        }),
      },
      () => {
        const tileBytes = makeMinimalJpeg(128, 128);
        const exBytes = makeMinimalJpeg(110, 440);
        const qBytes = Buffer.from(PNG_1X1_BASE64, 'base64');
        const tasklist = Array.from({ length: 18 }, (_, i) => ({
          datapoint_uri: `https://imgs.test/tile-${i}.jpg`,
          task_key: `tk-${i}`,
        }));
        const binaryPayload = {
          request_type: 'image_label_binary',
          requester_question: { en: 'Click on items with the same number of wheels as the example' },
          requester_question_example: 'https://imgs.test/ex.jpg',
          tasklist,
        };
        const mediaBin = new Map<string, { bytes: Uint8Array; mimeType: string }>();
        for (let i = 0; i < 18; i += 1) {
          mediaBin.set(`https://imgs.test/tile-${i}.jpg`, { bytes: tileBytes, mimeType: 'image/jpeg' });
        }
        mediaBin.set('https://imgs.test/ex.jpg', { bytes: exBytes, mimeType: 'image/jpeg' });
        const binBuilt = buildSampleFiles(
          binaryPayload,
          Buffer.from(JSON.stringify(binaryPayload, null, 2)),
          qBytes,
          mediaBin,
          {},
          '',
          [
            parseExampleDomObservation(
              {
                index: 0,
                url: 'https://imgs.test/ex.jpg',
                boxWidth: 90,
                boxHeight: 90,
                imgWidth: 90,
                imgHeight: 360,
                boxTop: 20,
                imgTop: -70,
                marginTopPx: -135,
                loadingHidden: true,
              },
              0,
            ),
          ],
        );
        const binRelPaths = new Set(binBuilt.files.map((f) => f.relPath));
        assert.ok(binRelPaths.has('captcha.json'));
        assert.ok(binRelPaths.has('meta.json'));
        assert.ok(binRelPaths.has('question-1.png'));
        assert.ok(binRelPaths.has('example-1.jpg'));
        assert.ok(binRelPaths.has('entities-1/01.jpg'));
        assert.ok(binRelPaths.has('entities-2/09.jpg'));
        assert.equal(binBuilt.meta.schema_version, 2);
        assert.equal(binBuilt.meta.round_count, 2);
      },
    );
  });

  it('decodes encrypted getcaptcha payloads via live globalThis.hsw first and falls back to preloadCapture', async () => {
    const runEncrypted = async (directHasHsw: boolean) => {
      const payloadObj = {
        request_type: 'image_label_binary',
        requester_question: { en: 'Find all things that belong in the setting' },
        requester_question_example: ['https://imgs.hcaptcha.com/exampleSpriteToken'],
        request_config: { new_translation: true, cr: true, cr_ss: ['e72c54fc'] },
        tasklist: [{ datapoint_uri: 'https://imgs.hcaptcha.com/tileToken1', task_key: 'tk-1' }],
      };
      const decodedMsgpackB64 = encodeSimpleMsgpack(payloadObj).toString('base64');
      const encryptedRaw = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
      const tileJpeg = makeMinimalJpeg(128, 128);
      const exJpeg = makeMinimalJpeg(110, 440);
      const blobs: Record<string, Buffer> = {
        'enc-1': encryptedRaw,
        'hsw-1': Buffer.from('globalThis.hsw = () => {};', 'utf8'),
        'tile-1': tileJpeg,
        'ex-1': exJpeg,
      };
      const evalCalls: Array<{ targetId?: string; preloadCapture?: Record<string, unknown>; script?: string }> = [];
      let checkboxClicked = false;
      let nowMs = 20_000;

      const req = {
        task: {
          id: 't-hc-enc',
          config: {
            runtime: { workflow: WORKFLOW_HCAPTCHA_DATASET_COLLECTION },
            module: {
              [MODULE_SETTING_HCAPTCHA_DATASET_TARGET_SITE]: HCAPTCHA_DATASET_TARGET_DEMO_A,
              [MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR]: '/tmp/hc-enc/',
              [MODULE_SETTING_HCAPTCHA_DATASET_LOOPS]: 1,
              [MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS]: 60,
              [MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES]: ['image_label_binary'],
            },
          },
        },
        nodeId: NODE_HCAPTCHA_DATASET_RUN,
        handler: HANDLER_HCAPTCHA_DATASET_RUN,
      };

      const out = await withMockAm(
        {
          'runtime.stateGet': (p) =>
            (p as { key?: string }).key === STATE_BROWSER_NODE
              ? { exists: true, value: JSON.stringify({ id: 'bn-enc' }) }
              : { exists: false, value: '' },
          'runtime.now': () => ({ unixMs: nowMs }),
          'runtime.sleep': (p) => {
            nowMs += Number((p as { ms?: number }).ms ?? 0);
            return { sleptMs: 0 };
          },
          'runtime.log': () => ({}),
          'crypto.hash': (p) => ({
            digest: crypto
              .createHash('sha256')
              .update(Buffer.from(String((p as { dataBase64?: string }).dataBase64 ?? ''), 'base64'))
              .digest('hex'),
          }),
          'browser.networkCapture.start': () => ({ captureId: 'cap-enc' }),
          'browser.networkCapture.release': () => ({ released: true }),
          'browser.openURL': () => ({ result: { url: 'https://example.test/enc' } }),
          'browser.frames.inspect': () => ({
            frames: [
              { readable: true, targetFound: true, targetSelector: '#checkbox', matchedSelectors: ['#checkbox'], text: 'I am human', targetId: 'f-cb', viewportWidth: 302, viewportHeight: 76 },
              ...(checkboxClicked
                ? [
                    {
                      readable: true,
                      targetFound: true,
                      targetSelector: '.challenge-view',
                      matchedSelectors: ['.challenge-view', '.prompt-text'],
                      text: 'Find all things that belong in the setting Skip EN',
                      url: 'https://newassets.hcaptcha.com/frame=challenge',
                      targetId: 'f-ch',
                      viewportWidth: 400,
                      viewportHeight: 600,
                    },
                  ]
                : []),
            ],
          }),
          'browser.frames.click': () => {
            checkboxClicked = true;
            return { clicked: true, targetFound: true, targetSelector: '#checkbox', frameUrl: 'https://newassets.hcaptcha.com/frame=checkbox', frameWidth: 302, frameHeight: 76 };
          },
          'browser.frames.query': () => ({
            targetId: 'f-ch',
            found: true,
            url: 'https://newassets.hcaptcha.com/frame=challenge',
            baseUri: 'https://newassets.hcaptcha.com/frame=challenge',
            text: 'Find all things that belong in the setting',
            selectorCounts: { '.prompt-text': 1, '.task-image': 1 },
            selectorTexts: { '.prompt-text': 'Find all things that belong in the setting' },
            media: [],
          }),
          'browser.networkCapture.list': () => ({
            captureId: 'cap-enc',
            active: true,
            resources: [
              ...(directHasHsw
                ? []
                : [{ resourceId: 'hsw-1', requestId: 'r-hsw', contextId: 'tab-1', url: 'https://newassets.hcaptcha.com/c/abc/hsw.js', method: 'GET', status: 200, completed: true, mimeType: 'application/javascript', bytes: blobs['hsw-1'].length }]),
              { resourceId: 'enc-1', requestId: 'r-enc', contextId: 'tab-1', url: 'https://api.hcaptcha.com/getcaptcha/site-key-enc', method: 'POST', status: 200, completed: true, mimeType: 'application/octet-stream', bytes: encryptedRaw.length },
              { resourceId: 'tile-1', requestId: 'r-t1', contextId: 'tab-1', url: 'https://imgs.hcaptcha.com/tileToken1', method: 'GET', status: 200, completed: true, mimeType: 'image/jpeg', bytes: tileJpeg.length },
              { resourceId: 'ex-1', requestId: 'r-ex', contextId: 'tab-1', url: 'https://imgs.hcaptcha.com/exampleSpriteToken', method: 'GET', status: 200, completed: true, mimeType: 'image/jpeg', bytes: exJpeg.length },
            ],
          }),
          'browser.networkCapture.readChunk': (p) => {
            const r = (p as { request?: { resourceId?: string; offset?: number } }).request ?? {};
            const id = String(r.resourceId);
            const buf = blobs[id] ?? Buffer.alloc(0);
            const off = Number(r.offset ?? 0);
            const slice = buf.subarray(off, off + 32768);
            return { captureId: 'cap-enc', resourceId: id, offset: off, nextOffset: off + slice.length, totalBytes: buf.length, done: off + slice.length >= buf.length, data: slice.toString('base64') };
          },
          'browser.evalMainWorld': (p) => {
            const r = (p as { request?: { targetId?: string; preloadCapture?: Record<string, unknown>; script?: string } }).request ?? {};
            evalCalls.push({ targetId: r.targetId, preloadCapture: r.preloadCapture, script: r.script });
            if (String(r.script ?? '').includes('.challenge-example')) {
              return {
                value: [
                  {
                    index: 0,
                    url: 'https://imgs.hcaptcha.com/exampleSpriteToken',
                    boxWidth: 90,
                    boxHeight: 90,
                    imgWidth: 90,
                    imgHeight: 360,
                    boxTop: 20,
                    imgTop: -250,
                    marginTopPx: -315,
                    loadingHidden: true,
                  },
                ],
              };
            }
            if (!directHasHsw && !r.preloadCapture) {
              return { value: { ok: false, reason: 'no_hsw' } };
            }
            return { value: { ok: true, data: decodedMsgpackB64 } };
          },
          'browser.frames.screenshot': () => {
            const png = Buffer.from(PNG_1X1_BASE64, 'base64');
            return { targetId: 'f-ch', format: 'png', data: png.toString('base64'), width: 3, height: 3, bytes: png.length };
          },
          'fs.writeFile': (p) => ({ path: String((p as { path?: string }).path ?? ''), bytesWritten: 1, sha256: 'ok' }),
        },
        () => executeHcaptchaDatasetCollection(req),
      );
      return { out, evalCalls };
    };

    const direct = await runEncrypted(true);
    assert.equal(direct.out.status, 'complete', direct.out.resultMessage);
    const hswDirect = direct.evalCalls.filter((c) => !String(c.script ?? '').includes('.challenge-example'));
    assert.equal(hswDirect.length, 1);
    assert.equal(hswDirect[0].preloadCapture, undefined);

    const fallback = await runEncrypted(false);
    assert.equal(fallback.out.status, 'complete', fallback.out.resultMessage);
    const hswFallback = fallback.evalCalls.filter((c) => !String(c.script ?? '').includes('.challenge-example'));
    assert.equal(hswFallback.length, 2);
    assert.deepEqual(hswFallback[1].preloadCapture, { captureId: 'cap-enc', resourceId: 'hsw-1' });
  });
});

describe('browser_probe, recaptcha, turnstile & captcha_diagnostic', () => {
  it('task identity helpers require worker, execution, and parent identities', async () => {
    const runtime = await import('../src/runtime.ts');
    const request = {} as Parameters<typeof runtime.taskWorkerID>[0];
    assert.throws(() => runtime.taskWorkerID(request), /missing required task identity: workerId/);
    assert.throws(() => runtime.taskExecutionID(request), /missing required task identity: executionId/);
    assert.throws(() => runtime.parentTaskID(request), /missing required task identity: parentTaskId/);
  });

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
          if (key === STATE_BROWSER_NODE) {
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
        const outcome = runtimeDiagnosticsPlugin.executeNode!({
          task: {
            id: 't-queue',
            moduleId: MODULE_RUNTIME_DIAGNOSTICS,
            config: { runtime: { workflow: WORKFLOW_RECAPTCHA_QUEUE, executionRange: 'full' }, module: {} },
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
          (params as { key?: string }).key === STATE_BROWSER_NODE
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
        const outcome = runtimeDiagnosticsPlugin.executeNode!({
          task: {
            id: 't-cap',
            moduleId: MODULE_RUNTIME_DIAGNOSTICS,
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
      },
    );
  });

  it('fails recaptcha token mode when solver completes without a token', async () => {
    await withMockAm(
      {
        'runtime.stateGet': (params) =>
          (params as { key?: string }).key === STATE_BROWSER_NODE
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
            moduleId: MODULE_RUNTIME_DIAGNOSTICS,
            config: {
              runtime: { workflow: WORKFLOW_RECAPTCHA_SOLVE, executionRange: 'full' },
              module: {
                recaptchaSolveCompletionMode: 'token',
              },
            },
          },
          nodeId: 'recaptcha-solve',
          handler: HANDLER_RECAPTCHA_SOLVE,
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
      [STATE_BROWSER_NODE, JSON.stringify({ id: 'bn-1' })],
      [STATE_PROXY_BINDING, JSON.stringify({ enabled: true, key: 'p-1' })],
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
        const out = runtimeDiagnosticsPlugin.executeNode!({
          task: {
            id: 't-rd-1',
            moduleId: MODULE_RUNTIME_DIAGNOSTICS,
            nodes: [
              { id: 'prev-node', order: 1, status: 'failed', resultCode: 'failure', resultMessage: 'upstream failed' },
              { id: NODE_BROWSER_PROBE_COMPLETE, order: 2, status: 'pending' },
            ],
          },
          nodeId: NODE_BROWSER_PROBE_COMPLETE,
          handler: HANDLER_BROWSER_PROBE_COMPLETE,
          workerId: 'w-rd-1',
          executionId: 't-rd-1',
          parentTaskId: 't-rd-1',
        });
        assert.equal(out.status, 'failed');
        assert.match(String(out.resultMessage ?? ''), /upstream failed/);
        assert.match(String(out.resultMessage ?? ''), /browser release boom/);
      },
    );
  });

  it('releases lingering hcaptcha network capture in executeCompleteNode before releasing browser node', async () => {
    const order: string[] = [];
    const state = new Map<string, string>([
      [STATE_BROWSER_NODE, JSON.stringify({ id: 'bn-hc-complete' })],
      [STATE_HCAPTCHA_CAPTURE_ID, 'cap-leftover'],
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
        'browser.networkCapture.release': (p) => {
          order.push(`capture.release:${String((p as { captureId?: string }).captureId ?? '')}`);
          return { released: true };
        },
        'controlNodes.releaseBrowser': () => {
          order.push('browser.release');
          return {};
        },
        'runtime.log': () => ({}),
      },
      () => {
        const out = runtimeDiagnosticsPlugin.executeNode!({
          task: {
            id: 't-hc-complete',
            moduleId: MODULE_RUNTIME_DIAGNOSTICS,
            nodes: [
              { id: NODE_HCAPTCHA_DATASET_LOGIN, order: 1, status: 'complete', resultCode: 'success' },
              { id: NODE_HCAPTCHA_DATASET_RUN, order: 2, status: 'failed', resultCode: 'failure', resultMessage: 'bad config' },
              { id: NODE_HCAPTCHA_DATASET_COMPLETE, order: 3, status: 'pending' },
            ],
          },
          nodeId: NODE_HCAPTCHA_DATASET_COMPLETE,
          handler: HANDLER_HCAPTCHA_DATASET_COMPLETE,
          workerId: 'w-hc-complete',
          executionId: 't-hc-complete',
          parentTaskId: 't-hc-complete',
        });
        assert.equal(out.status, 'complete');
        assert.equal(out.resultCode, 'failure');
        assert.equal(out.resultMessage, 'bad config');
      },
    );
    assert.deepEqual(order, ['capture.release:cap-leftover', 'browser.release']);
    assert.equal(state.get(STATE_HCAPTCHA_CAPTURE_ID), '');
  });

  it('normalizes browserProbeFailOnOpen and fails immediately after opening URL when enabled', async () => {
    const def = runtimeDiagnosticsPlugin.defaultConfig!({ moduleId: MODULE_RUNTIME_DIAGNOSTICS }) as {
      config: TaskConfig;
    };
    assert.equal(def.config.module[MODULE_SETTING_BROWSER_PROBE_FAIL_ON_OPEN], false);

    const normTrue = runtimeDiagnosticsPlugin.normalizeConfig!({
      moduleId: MODULE_RUNTIME_DIAGNOSTICS,
      config: {
        runtime: { workflow: WORKFLOW_BROWSER_PROBE, executionRange: 'full' },
        module: {
          [MODULE_SETTING_BROWSER_PROBE_URLS]: 'https://example.test/a',
          [MODULE_SETTING_BROWSER_PROBE_WAIT_SECONDS]: '30',
          [MODULE_SETTING_BROWSER_PROBE_FAIL_ON_OPEN]: 'true',
        },
      },
    }) as { config: TaskConfig };
    assert.equal(normTrue.config.module[MODULE_SETTING_BROWSER_PROBE_FAIL_ON_OPEN], true);

    const runOpen = async (failOnOpen: boolean) => {
      let openedURL = '';
      let sleepCalls = 0;
      return withMockAm(
        {
          'runtime.stateGet': (p) =>
            (p as { key?: string }).key === STATE_BROWSER_NODE
              ? { exists: true, value: JSON.stringify({ id: 'bn-probe-1' }) }
              : { exists: false, value: '' },
          'runtime.log': () => ({}),
          'runtime.sleep': () => {
            sleepCalls += 1;
            return { sleptMs: 0 };
          },
          'browser.openURL': (p) => {
            openedURL = String((p as { url?: string }).url ?? '');
            return { result: { url: openedURL } };
          },
          'browser.getState': () => ({ url: openedURL, text: 'Example page body' }),
        },
        () => {
          const out = runtimeDiagnosticsPlugin.executeNode!({
            task: {
              id: 't-bp-1',
              runIndex: 1,
              config: {
                runtime: { workflow: WORKFLOW_BROWSER_PROBE },
                module: {
                  [MODULE_SETTING_BROWSER_PROBE_URLS]: ['https://example.test/probe'],
                  [MODULE_SETTING_BROWSER_PROBE_WAIT_SECONDS]: 15,
                  [MODULE_SETTING_BROWSER_PROBE_FAIL_ON_OPEN]: failOnOpen,
                },
              },
            },
            nodeId: 'browser-probe-open-url',
            handler: HANDLER_BROWSER_PROBE_OPEN,
            workerId: 'w-bp-1',
            executionId: 't-bp-1',
            parentTaskId: 't-bp-1',
          });
          return { out, openedURL, sleepCalls };
        },
      );
    };

    const failed = await runOpen(true);
    assert.equal(failed.openedURL, 'https://example.test/probe');
    assert.equal(failed.sleepCalls, 0);
    assert.equal(failed.out.status, 'failed');
    assert.equal(failed.out.signal, 'failed');
    assert.equal(failed.out.resultCode, 'failure');
    assert.match(String(failed.out.resultMessage ?? ''), /打开即失败/);

    const ok = await runOpen(false);
    assert.equal(ok.openedURL, 'https://example.test/probe');
    assert.equal(ok.sleepCalls, 1);
    assert.equal(ok.out.status, 'complete');
    assert.equal(ok.out.resultCode, 'success');
  });
});

describe('hcaptcha_3x3_test workflow & handlers', () => {
  it('defines hcaptcha_3x3_test with 5 nodes, 205 billing countries, replace_by_slot policy and no temporary mode', () => {
    const workflow = hcaptcha3x3TestWorkflow();
    assert.equal(workflow.id, WORKFLOW_HCAPTCHA_3X3_TEST);
    assert.equal(workflow.moduleId, MODULE_RUNTIME_DIAGNOSTICS);
    assert.equal(workflow.name, 'hCaptcha测试3X3');
    assert.equal(workflow.label, 'hCaptcha测试3X3');
    assert.equal(workflow.nodes?.length, 5);
    assert.equal(workflow.runtimeRequirements?.mail, undefined);
    assert.equal(workflow.runtimeRequirements?.hcaptchaSolver, true);
    assert.equal(workflow.webSessionPersistenceModes, undefined);
    assert.equal(
      (workflow.runPolicy as { progressLogProjectionStrategy?: string })?.progressLogProjectionStrategy,
      'replace_by_slot',
    );
    assert.equal((workflow.runPolicy as { progressLogScope?: string })?.progressLogScope, 'task_run');
    const ids = (workflow.nodes ?? []).map((n) => n.id);
    assert.deepEqual(ids, [
      NODE_HCAPTCHA_3X3_INIT,
      NODE_HCAPTCHA_3X3_OPEN_SIGNUP,
      NODE_HCAPTCHA_3X3_FILL_IDENTITY,
      NODE_HCAPTCHA_3X3_SOLVE_CAPTCHA,
      NODE_HCAPTCHA_3X3_COMPLETE,
    ]);
    assert.ok(!ids.some((id) => id.includes('payment') || id.includes('verification')));

    assert.equal(billingCountryOptions().length, 205);
    assert.deepEqual(
      billingCountryOptions().find((o) => o.value === 'Japan'),
      { value: 'Japan', label: '日本', searchText: 'JP JPN' },
    );

    const cfg = defaultHcaptcha3x3Config();
    assert.equal(cfg.runtime?.workflow, WORKFLOW_HCAPTCHA_3X3_TEST);
    assert.equal(Object.keys(cfg.module as Record<string, unknown>).length, 3);
    assert.equal((cfg.webSession as { persistenceMode?: string })?.persistenceMode, 'temporary');

    const normalized = runtimeDiagnosticsPlugin.normalizeConfig!({
      module: MODULE_RUNTIME_DIAGNOSTICS,
      config: {
        runtime: { workflow: WORKFLOW_HCAPTCHA_3X3_TEST, executionRange: 'full' },
        module: {
          [MODULE_SETTING_BILLING_COUNTRY]: ' United States ',
          firstName: ' Alice ',
          lastName: ' Chen ',
          extraUnknownKey: 'drop-me',
        },
      },
    }) as { config: TaskConfig };
    assert.equal(normalized.config.module[MODULE_SETTING_BILLING_COUNTRY], 'United States');
    assert.equal(normalized.config.module.firstName, 'Alice');
    assert.equal(normalized.config.module.lastName, 'Chen');
    assert.equal(normalized.config.module.extraUnknownKey, undefined);
    assert.equal((normalized.config.webSession as { persistenceMode?: string })?.persistenceMode, 'temporary');
    runtimeDiagnosticsPlugin.validateConfig!({ module: MODULE_RUNTIME_DIAGNOSTICS, config: normalized.config });
  });

  it('hcaptcha-3x3-initialize requires only identity fields and forwards identity + batchAccount', async () => {
    const { plugin } = loadPluginForTest(runtimeDiagnosticsPlugin);
    const state = new Map<string, string>();
    let capturedPoolReq: Record<string, unknown> = {};
    let capturedProxyReq: Record<string, unknown> = {};
    let initCalls = 0;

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
        'runtime.log': () => null,
        'runtime.setRunAccount': () => ({}),
        'runtime.setRunProxy': () => ({}),
        'accountPool.resolvePool': (p) => {
          capturedPoolReq = (p as { request?: Record<string, unknown> }).request ?? {};
          return {
            pool: 'outlook',
            account: { id: 'acc-1', pool: 'outlook', email: 'taro@outlook.com' },
          };
        },
        'proxy.resolveBrowser': (p) => {
          capturedProxyReq = (p as { request?: Record<string, unknown> }).request ?? {};
          return { enabled: true, scheme: 'http', host: '127.0.0.1', port: 7890 };
        },
        'controlNodes.initBrowser': () => {
          initCalls += 1;
          return { node: { id: 'bn-3x3-init' }, meta: {} };
        },
      },
      () => {
        const out = plugin.executeNode!({
          task: {
            id: 'diag-init-task',
            moduleId: MODULE_RUNTIME_DIAGNOSTICS,
            config: {
              runtime: { workflow: WORKFLOW_HCAPTCHA_3X3_TEST },
              account: { source: 'manual' },
              proxy: { source: 'manual', manualProxy: 'http://127.0.0.1:7890' },
              module: { billingCountry: 'United States', firstName: 'Alice', lastName: 'Chen' },
            },
          },
          nodeId: NODE_HCAPTCHA_3X3_INIT,
          handler: HANDLER_HCAPTCHA_3X3_INIT,
          workerId: 'diag-init-worker',
          executionId: 'diag-exec-1',
          parentTaskId: 'diag-parent-1',
          runIndex: 3,
          batchAccount: { pool: 'outlook', id: 'batch-acc-1', email: 'taro@outlook.com' },
        });
        assert.equal(out.status, 'complete');
        assert.equal(initCalls, 1);
        assert.ok(state.get(STATE_BROWSER_NODE)?.includes('bn-3x3-init'));
        assert.equal(capturedPoolReq.taskId, 'diag-init-worker');
        assert.equal(capturedPoolReq.leaseScope, 'diag-parent-1');
        assert.equal(capturedPoolReq.taskType, MODULE_RUNTIME_DIAGNOSTICS);
        assert.deepEqual(capturedPoolReq.manualAccountRef, {
          pool: 'outlook',
          id: 'batch-acc-1',
        });
        assert.equal(capturedPoolReq.manualAccountEmail, 'taro@outlook.com');
        assert.equal(capturedProxyReq.workerId, 'diag-init-worker');
        assert.equal(capturedProxyReq.parentTaskId, 'diag-parent-1');
        assert.equal(capturedProxyReq.runId, 'diag-exec-1');

        const indexedPoolReq = buildHcaptcha3x3AccountPoolRequest({
          task: {
            id: 'diag-init-task',
            moduleId: MODULE_RUNTIME_DIAGNOSTICS,
            config: {
              account: { source: 'manual', manualAccounts: ['a@test.com', 'b@test.com', 'c@test.com'] },
            },
          },
          nodeId: NODE_HCAPTCHA_3X3_INIT,
          handler: HANDLER_HCAPTCHA_3X3_INIT,
          workerId: 'diag-init-worker',
          executionId: 'diag-exec-2',
          parentTaskId: 'diag-parent-1',
          runIndex: 3,
        });
        assert.equal(indexedPoolReq.manualAccountEmail, 'c@test.com');
      },
    );
  });

  it('hcaptcha-3x3-open-signup, fill-identity and solve-captcha complete cleanly and persist failure on error', async () => {
    const { plugin } = loadPluginForTest(runtimeDiagnosticsPlugin);
    const state = new Map<string, string>([
      [STATE_BROWSER_NODE, JSON.stringify({ id: 'bn-3x3-1' })],
      [
        STATE_ACCOUNT,
        JSON.stringify({ pool: 'outlook', account: { id: 'acc-1', pool: 'outlook', email: 'alice@outlook.com' } }),
      ],
    ]);
    let openedUrl = '';
    const filled: Array<{ selector: string; value: string }> = [];
    const clicked: string[] = [];
    let currentUrl = 'https://signup.cloud.oracle.com/';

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
        'runtime.now': () => ({ unixMs: 1_700_000_000_000 }),
        'browser.openURL': (p) => {
          openedUrl = String((p as { url?: string }).url ?? '');
          return { url: openedUrl, status: 'complete' };
        },
        'browser.queryElements': (p) => {
          const q = (p as { query?: { selector?: string; selectors?: string[] } }).query ?? {};
          if (q.selectors) {
            return {
              url: currentUrl,
              elements: [
                { id: 'firstName', visible: true },
                { id: 'lastName', visible: true },
                { id: 'email', visible: true },
              ],
            };
          }
          return {
            url: currentUrl,
            elements: [{ id: 'react-select-2-option-84', text: 'Japan', visible: true }],
          };
        },
        'browser.getState': () => ({ url: currentUrl, text: '' }),
        'browser.click': (p) => {
          const req = ((p as { request?: { selector?: string } }).request ?? p) as { selector?: string };
          clicked.push(String(req.selector ?? ''));
          return { clicked: true };
        },
        'browser.fill': (p) => {
          const req = ((p as { request?: { selector?: string; value?: string } }).request ?? p) as {
            selector?: string;
            value?: string;
          };
          filled.push({ selector: String(req.selector ?? ''), value: String(req.value ?? '') });
          return { valueLength: String(req.value ?? '').length };
        },
        'browser.solveHcaptcha': () => ({
          phase: 'passed',
          token: 'diagnostic-token-abc',
          rounds: 1,
          attempts: 1,
          durationMs: 1234,
          type: 'hcaptcha',
        }),
      },
      () => {
        const openOut = plugin.executeNode!({
          task: { id: 'diag-task', moduleId: MODULE_RUNTIME_DIAGNOSTICS, config: {} },
          nodeId: NODE_HCAPTCHA_3X3_OPEN_SIGNUP,
          handler: HANDLER_HCAPTCHA_3X3_OPEN_SIGNUP,
          workerId: 'diag-worker',
          executionId: 'diag-task',
          parentTaskId: 'diag-task',
        });
        assert.equal(openOut.status, 'complete');
        assert.equal(openedUrl, 'https://signup.cloud.oracle.com/');

        const fillOut = plugin.executeNode!({
          task: {
            id: 'diag-task',
            moduleId: MODULE_RUNTIME_DIAGNOSTICS,
            config: { module: { billingCountry: 'Japan', firstName: 'Alice', lastName: 'Chen' } },
          },
          nodeId: NODE_HCAPTCHA_3X3_FILL_IDENTITY,
          handler: HANDLER_HCAPTCHA_3X3_FILL_IDENTITY,
          workerId: 'diag-worker',
          executionId: 'diag-task',
          parentTaskId: 'diag-task',
        });
        assert.equal(fillOut.status, 'complete');
        assert.deepEqual(clicked, ['label.redwoodSelect', '#react-select-2-option-84', 'h2.title6']);
        assert.deepEqual(filled, [
          { selector: '#firstName', value: 'Alice' },
          { selector: '#lastName', value: 'Chen' },
          { selector: '#email', value: 'alice@outlook.com' },
        ]);

        const solveOut = plugin.executeNode!({
          task: { id: 'diag-task', moduleId: MODULE_RUNTIME_DIAGNOSTICS, config: {} },
          nodeId: NODE_HCAPTCHA_3X3_SOLVE_CAPTCHA,
          handler: HANDLER_HCAPTCHA_3X3_SOLVE_CAPTCHA,
          workerId: 'diag-worker',
          executionId: 'diag-task',
          parentTaskId: 'diag-task',
        });
        assert.equal(solveOut.status, 'complete');
        assert.equal(solveOut.resultCode, 'success');
        assert.equal(solveOut.data?.tokenLength, 'diagnostic-token-abc'.length);
        assert.equal(solveOut.data?.phase, 'passed');
        assert.match(String(solveOut.resultMessage ?? ''), /hCaptcha测试3X3.*token/);
        assert.equal(solveOut.signal, undefined);

        // Origin error should persist to STATE_FAILURE
        currentUrl = 'https://evil.example.com/';
        const badSolve = plugin.executeNode!({
          task: { id: 'diag-task', moduleId: MODULE_RUNTIME_DIAGNOSTICS, config: {} },
          nodeId: NODE_HCAPTCHA_3X3_SOLVE_CAPTCHA,
          handler: HANDLER_HCAPTCHA_3X3_SOLVE_CAPTCHA,
          workerId: 'diag-worker',
          executionId: 'diag-task',
          parentTaskId: 'diag-task',
        });
        assert.equal(badSolve.status, 'failed');
        assert.match(state.get(STATE_FAILURE) ?? '', /Oracle 注册站点/);
      },
    );
  });

  it('hcaptcha-3x3-complete releases browser, account pool and proxy (recording lastProxy on success)', async () => {
    const { plugin } = loadPluginForTest(runtimeDiagnosticsPlugin);
    const state = new Map<string, string>([
      [STATE_BROWSER_NODE, JSON.stringify({ id: 'bn-3x3-done' })],
      [
        STATE_ACCOUNT,
        JSON.stringify({ pool: 'outlook', account: { id: 'acc-9', pool: 'outlook', email: 'ok@outlook.com' } }),
      ],
      [STATE_PROXY_BINDING, JSON.stringify({ enabled: true, scheme: 'http', host: '127.0.0.1', port: 8080 })],
      [STATE_FAILURE, ''],
    ]);
    const callOrder: string[] = [];
    const releasedAccountTaskIds: string[] = [];

    await withMockAm(
      {
        'runtime.stateGet': (raw) => {
          const key = String((raw as { key?: string }).key ?? '');
          return { exists: state.has(key), value: state.get(key) ?? '' };
        },
        'runtime.stateSet': (raw) => {
          const payload = (raw as { key?: string; value?: string }) ?? {};
          state.set(String(payload.key ?? ''), String(payload.value ?? ''));
          return {};
        },
        'controlNodes.releaseBrowser': () => {
          callOrder.push('releaseBrowser');
          return { released: true };
        },
        'accountPool.releaseTaskAccounts': (raw) => {
          callOrder.push('releaseTaskAccounts');
          releasedAccountTaskIds.push(String((raw as { taskId?: string }).taskId ?? ''));
          return {};
        },
        'runtime.setLastProxy': () => {
          callOrder.push('setLastProxy');
          return {};
        },
        'proxy.releaseLease': () => {
          callOrder.push('releaseLease');
          return {};
        },
        'proxy.releaseTask': () => {
          callOrder.push('releaseTask');
          return {};
        },
      },
      () => {
        const out = plugin.executeNode!({
          task: { id: 'task-3x3-root', moduleId: MODULE_RUNTIME_DIAGNOSTICS, config: {} },
          nodeId: NODE_HCAPTCHA_3X3_COMPLETE,
          handler: HANDLER_HCAPTCHA_3X3_COMPLETE,
          workerId: 'worker-3x3-root',
          executionId: 'task-3x3-root',
          parentTaskId: 'task-3x3-root',
        });
        assert.equal(out.status, 'complete');
        assert.equal(out.resultCode, 'success');
      },
    );

    assert.deepEqual(callOrder, [
      'releaseBrowser',
      'releaseTaskAccounts',
      'setLastProxy',
      'releaseLease',
      'releaseTask',
    ]);
    assert.deepEqual(releasedAccountTaskIds, ['worker-3x3-root']);
    assert.equal(state.get(STATE_BROWSER_NODE), '');
    assert.equal(state.get(STATE_ACCOUNT), '');
    assert.equal(state.get(STATE_PROXY_BINDING), '');
  });

  it('hcaptcha-3x3-complete merges STATE_FAILURE or task.nodes failure with cleanup errors and clears state', async () => {
    const { plugin } = loadPluginForTest(runtimeDiagnosticsPlugin);

    // Case 1: STATE_FAILURE + cleanup error -> merged and failed, setLastProxy NOT called
    const state1 = new Map<string, string>([
      [STATE_PROXY_BINDING, JSON.stringify({ enabled: true, key: 'k-3x3' })],
      [STATE_FAILURE, 'primary captcha failure'],
    ]);
    let setLastProxyCalls = 0;

    await withMockAm(
      {
        'runtime.stateGet': (p) => {
          const key = String((p as { key?: string }).key ?? '');
          return state1.has(key) ? { exists: true, value: state1.get(key)! } : { exists: false, value: '' };
        },
        'runtime.stateSet': (p) => {
          const { key, value } = p as { key: string; value: string };
          state1.set(key, value);
          return {};
        },
        'runtime.setLastProxy': () => {
          setLastProxyCalls += 1;
          return {};
        },
        'proxy.releaseLease': () => {
          throw new Error('lease release failed');
        },
        'proxy.releaseTask': () => ({}),
      },
      () => {
        const out = plugin.executeNode!({
          task: { id: 'task-3x3-err', moduleId: MODULE_RUNTIME_DIAGNOSTICS, config: {} },
          nodeId: NODE_HCAPTCHA_3X3_COMPLETE,
          handler: HANDLER_HCAPTCHA_3X3_COMPLETE,
          workerId: 'worker-3x3-err',
          executionId: 'task-3x3-err',
          parentTaskId: 'task-3x3-err',
        });
        assert.equal(out.status, 'failed');
        assert.match(String(out.resultMessage ?? ''), /primary captcha failure/);
        assert.match(String(out.resultMessage ?? ''), /lease release failed/);
        assert.equal(state1.get(STATE_PROXY_BINDING), '');
        assert.equal(state1.get(STATE_FAILURE), '');
        assert.equal(setLastProxyCalls, 0);
      },
    );

    // Case 2: empty STATE_FAILURE but upstream node failed in task.nodes -> fallback reports failure cleanly
    const state2 = new Map<string, string>();
    await withMockAm(
      {
        'runtime.stateGet': (p) => {
          const key = String((p as { key?: string }).key ?? '');
          return state2.has(key) ? { exists: true, value: state2.get(key)! } : { exists: false, value: '' };
        },
        'runtime.stateSet': (p) => {
          const { key, value } = p as { key: string; value: string };
          state2.set(key, value);
          return {};
        },
      },
      () => {
        const out = plugin.executeNode!({
          task: {
            id: 'task-3x3-fallback',
            moduleId: MODULE_RUNTIME_DIAGNOSTICS,
            nodes: [
              { id: NODE_HCAPTCHA_3X3_SOLVE_CAPTCHA, order: 4, status: 'failed', resultCode: 'failure', resultMessage: 'upstream node boom' },
              { id: NODE_HCAPTCHA_3X3_COMPLETE, order: 5, status: 'pending' },
            ],
            config: {},
          },
          nodeId: NODE_HCAPTCHA_3X3_COMPLETE,
          handler: HANDLER_HCAPTCHA_3X3_COMPLETE,
          workerId: 'worker-3x3-fallback',
          executionId: 'task-3x3-fallback',
          parentTaskId: 'task-3x3-fallback',
        });
        assert.equal(out.status, 'complete');
        assert.equal(out.resultCode, 'failure');
        assert.equal(out.resultMessage, 'upstream node boom');
      },
    );
  });
});
