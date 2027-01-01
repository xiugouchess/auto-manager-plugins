import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { OFFICIAL_PLUGINS, REPO_ROOT } from './build-plugins.mjs';

const VALID_EXECUTION_KINDS = new Set(['browser', 'protocol', 'api', 'emulator']);

const MAX_CONTROL_NODE_CAPACITY_UNITS = 16;

const VALID_RUNTIME_REQUIREMENT_KEYS = new Set([
  'capabilities',
  'accountPool',
  'workspaceInvite',
  'browser',
  'emulator',
  'recaptchaSolver',
  'recaptchaGPUOnly',
  'hcaptchaSolver',
  'mail',
  'sms',
  'captchaVlm',
  'proxy',
  'protocol',
  'webSession',
  'nexbrowser',
  'whatsapp',
  'controlNodes',
  'controlNodeCapacityUnits',
]);

function validateRuntimeRequirements(label, reqs, fail) {
  if (reqs === undefined || reqs === null) return;
  if (typeof reqs !== 'object' || Array.isArray(reqs)) {
    fail(`${label} runtimeRequirements must be an object`);
    return;
  }
  for (const [key, val] of Object.entries(reqs)) {
    if (!VALID_RUNTIME_REQUIREMENT_KEYS.has(key)) {
      fail(`${label} runtimeRequirements contains unknown field "${key}"`);
      continue;
    }
    if (val === undefined) continue;
    if (key === 'controlNodeCapacityUnits') {
      if (
        typeof val !== 'number' ||
        !Number.isInteger(val) ||
        val < 1 ||
        val > MAX_CONTROL_NODE_CAPACITY_UNITS
      ) {
        fail(
          `${label} runtimeRequirements.controlNodeCapacityUnits must be an integer in 1..${MAX_CONTROL_NODE_CAPACITY_UNITS}, got ${JSON.stringify(val)}`,
        );
      }
    } else if (key === 'capabilities') {
      if (!Array.isArray(val) || !val.every((item) => typeof item === 'string')) {
        fail(`${label} runtimeRequirements.capabilities must be a string array`);
      }
    } else if (typeof val !== 'boolean') {
      fail(`${label} runtimeRequirements.${key} must be a boolean, got ${typeof val}`);
    }
  }
}

const OPEN_AM_NAMESPACES = new Set([
  'crypto',
  'compress',
  'blob',
  'html',
  'domain',
  'sandbox',
]);

const OPEN_AM_CAPABILITIES = new Set([
  'runtime.now',
  'runtime.sleep',
  'runtime.readAsset',
]);

const DEFAULT_BROWSER_ACTIONS = new Set([
  'open_url',
  'go_back',
  'get_network_state',
  'get_environment_diagnostics',
  'export_web_session',
  'import_web_session',
  'clear_web_session',
  'fetch_json',
  'clear_cookies',
  'remove_local_storage_item',
  'capture_follow_context',
  'restore_follow_context',
  'wait_follow',
  'press_key',
  'type_text',
  'native_type',
  'human_type',
  'key_combo',
  'prepare_turnstile',
  'inspect_matching_frames',
  'click_matching_frame',
  'prepare_recaptcha_v2',
  'reset_recaptcha_grid_cache',
  'ensure_loopback_page',
  'get_recaptcha_token',
  'click_recaptcha_checkbox',
  'capture_recaptcha_grid',
  'click_recaptcha_grid_cells',
  'get_hcaptcha_token',
  'click_hcaptcha_checkbox',
  'capture_hcaptcha_challenge',
  'capture_hcaptcha_dataset',
  'read_hcaptcha_dataset_chunk',
  'release_hcaptcha_dataset_capture',
  'start_network_capture',
  'list_network_capture',
  'read_network_capture_chunk',
  'release_network_capture',
  'query_frame_dom',
  'capture_frame_screenshot',
  'fetch_in_frame',
  'eval_main_world',
  'get_loaded_resource',
  'submit_hcaptcha_answer',
  'refresh_hcaptcha_challenge',
  'click_point_native',
  'click_point_human',
  'double_click',
  'right_click',
  'middle_click',
  'hover',
  'screenshot',
]);

function loadBrowserActionWhitelist() {
  const candidates = [];
  if (process.env.AM_MAIN_REPO) {
    const envRoot = path.resolve(process.env.AM_MAIN_REPO);
    candidates.push(
      path.join(envRoot, 'agent', 'firefox_runtime.go'),
      path.join(envRoot, 'optimization', 'agent', 'firefox_runtime.go'),
    );
  }
  candidates.push(
    path.resolve(REPO_ROOT, '../auto-manager/optimization/agent/firefox_runtime.go'),
    path.resolve(REPO_ROOT, '../../auto-manager/optimization/agent/firefox_runtime.go'),
    path.resolve(REPO_ROOT, '../auto-manager/agent/firefox_runtime.go'),
    path.resolve(REPO_ROOT, '../../auto-manager/agent/firefox_runtime.go'),
  );
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    const actions = new Set();
    for (const m of text.matchAll(/\bcase\s+([^:\n]+):/g)) {
      for (const sm of m[1].matchAll(/"([a-z0-9_]+)"/g)) {
        actions.add(sm[1]);
      }
    }
    if (actions.size > 0) return new Set([...DEFAULT_BROWSER_ACTIONS, ...actions]);
  }
  return DEFAULT_BROWSER_ACTIONS;
}

function collectTsFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTsFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx|js|mjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function collectSettingsKeys(schema) {
  const keys = [];
  const visit = (item) => {
    if (!item || typeof item !== 'object') return;
    if (typeof item.key === 'string') keys.push(item.key);
    for (const childKey of ['fields', 'items', 'sections', 'children']) {
      if (Array.isArray(item[childKey])) {
        for (const child of item[childKey]) visit(child);
      }
    }
  };
  if (Array.isArray(schema)) {
    for (const item of schema) visit(item);
  }
  return keys;
}

async function loadPluginDefinition(pluginDir) {
  const entryPath = path.join(REPO_ROOT, 'plugins', pluginDir, 'src', 'index.ts');
  const prevRegister = globalThis.amRegisterPlugin;
  let captured = null;
  globalThis.amRegisterPlugin = (def) => {
    captured = def;
  };
  try {
    const mod = await import(pathToFileURL(entryPath).href);
    if (captured && typeof captured.describe === 'function') return captured;
    if (mod.default && typeof mod.default.describe === 'function') return mod.default;
    for (const val of Object.values(mod)) {
      if (val && typeof val === 'object' && typeof val.describe === 'function') return val;
    }
    throw new Error(`Could not locate PluginDefinition export in ${entryPath}`);
  } finally {
    if (prevRegister === undefined) delete globalThis.amRegisterPlugin;
    else globalThis.amRegisterPlugin = prevRegister;
  }
}

function unwrapTaskConfig(raw) {
  if (raw && typeof raw === 'object' && raw.config && typeof raw.config === 'object') {
    return raw.config;
  }
  return raw && typeof raw === 'object' ? raw : {};
}

function nodeOutputFields(nodeDef) {
  const fields = new Set();
  for (const outcome of nodeDef?.outcomes ?? []) {
    for (const f of outcome?.outputFields ?? []) {
      if (typeof f === 'string' && f) fields.add(f);
    }
  }
  for (const df of nodeDef?.dataContract?.dataFields ?? []) {
    if (typeof df === 'string' && df) fields.add(df);
    else if (df && typeof df.key === 'string' && df.key) fields.add(df.key);
  }
  return fields;
}

async function main() {
  const errors = [];
  const fail = (msg) => errors.push(msg);

  const browserActionWhitelist = loadBrowserActionWhitelist();
  const seenModules = new Map();
  const seenTaskTypes = new Map();
  const seenAccountPluginIds = new Map();
  const seenModuleWorkflows = new Map();
  const seenPublicIds = new Map();
  const seenAccountFields = new Map();

  const exportedNodesByPublicId = new Map();
  const loadedPlugins = [];

  // Phase 1: Load all plugins and check uniqueness
  for (const meta of OFFICIAL_PLUGINS) {
    const manifestPath = path.join(REPO_ROOT, 'plugins', meta.dir, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const plugin = await loadPluginDefinition(meta.dir);
    const desc = plugin.describe();
    const modules = desc.modules ?? [];
    const taskTypes = desc.taskTypes ?? [];
    const workflows = desc.workflows ?? [];
    const nodes = desc.nodes ?? [];
    const accountFields = desc.accountFields ?? [];

    const defaultConfigsByModule = new Map();
    if (typeof plugin.defaultConfig === 'function') {
      for (const m of modules) {
        const cfg = unwrapTaskConfig(plugin.defaultConfig({ module: m.id, moduleId: m.id }));
        defaultConfigsByModule.set(m.id, cfg);
      }
      if (modules.length === 0) {
        const cfg = unwrapTaskConfig(plugin.defaultConfig({}));
        defaultConfigsByModule.set('', cfg);
      }
    }

    loadedPlugins.push({
      meta,
      manifest,
      plugin,
      desc,
      modules,
      taskTypes,
      workflows,
      nodes,
      accountFields,
      defaultConfigsByModule,
    });

    // Global module IDs
    for (const m of modules) {
      if (!m.id) fail(`[${meta.id}] module missing id`);
      else if (seenModules.has(m.id)) fail(`duplicate module.id "${m.id}" in ${seenModules.get(m.id)} and ${meta.id}`);
      else seenModules.set(m.id, meta.id);
    }

    // Global taskType IDs & accountPluginIds
    const allowedPluginIds = new Set([manifest.id]);
    for (const tt of taskTypes) {
      if (!tt.id) fail(`[${meta.id}] taskType missing id`);
      else if (seenTaskTypes.has(tt.id)) fail(`duplicate taskType.id "${tt.id}" in ${seenTaskTypes.get(tt.id)} and ${meta.id}`);
      else seenTaskTypes.set(tt.id, meta.id);

      const apId = typeof tt.accountPluginId === 'string' ? tt.accountPluginId.trim() : '';
      if (apId) {
        allowedPluginIds.add(apId);
        if (seenAccountPluginIds.has(apId)) {
          fail(`duplicate accountPluginId "${apId}" in ${seenAccountPluginIds.get(apId)} and ${meta.id}`);
        } else {
          seenAccountPluginIds.set(apId, meta.id);
        }
      }
    }

    // Intra-plugin node IDs, handlers, and exported publicIds
    const localNodeIds = new Map();
    const localHandlers = new Map();
    for (const n of nodes) {
      if (!n.id) fail(`[${meta.id}] node missing id`);
      else if (localNodeIds.has(n.id)) fail(`[${meta.id}] duplicate node.id "${n.id}"`);
      else localNodeIds.set(n.id, n);

      if (!n.handler) fail(`[${meta.id}] node "${n.id}" missing handler`);
      else if (localHandlers.has(n.handler)) fail(`[${meta.id}] duplicate node.handler "${n.handler}"`);
      else localHandlers.set(n.handler, n);

      if (n.exported === true) {
        const pubId = typeof n.publicId === 'string' && n.publicId.trim() ? n.publicId.trim() : `${manifest.id}:${n.id}`;
        if (seenPublicIds.has(pubId)) {
          fail(`duplicate exported publicId "${pubId}" in ${seenPublicIds.get(pubId)} and ${meta.id}`);
        } else {
          seenPublicIds.set(pubId, meta.id);
          exportedNodesByPublicId.set(pubId, { pluginId: meta.id, node: n });
        }
      }
    }

    // accountFields ownership & uniqueness
    for (const f of accountFields) {
      const fPluginId = String(f.pluginId ?? '').trim();
      const fKey = String(f.key ?? '').trim();
      if (!fPluginId || !allowedPluginIds.has(fPluginId)) {
        fail(`[${meta.id}] accountField "${fKey}" has foreign/invalid pluginId "${fPluginId}"`);
      }
      const pools = Array.isArray(f.pools) && f.pools.length > 0 ? f.pools : [f.pool ?? ''];
      for (const pool of pools) {
        const triple = `${fPluginId}|${String(pool).trim()}|${fKey}`;
        if (seenAccountFields.has(triple)) {
          fail(`[${meta.id}] duplicate accountField (${triple}) already declared by ${seenAccountFields.get(triple)}`);
        } else {
          seenAccountFields.set(triple, meta.id);
        }
      }
    }
  }

  // Phase 2: Workflows, transitions, settingsSchema, inputMapping, cross-plugin nodeRef, capabilities, browser actions
  let totalWorkflows = 0;
  for (const ctx of loadedPlugins) {
    const { meta, manifest, plugin, modules, workflows, nodes, defaultConfigsByModule } = ctx;
    const moduleIds = new Set(modules.map((m) => m.id));
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const topWorkflowById = new Map(workflows.map((w) => [w.id, w]));

    // Check desc.modules[].workflows adminOnly consistency with top-level desc.workflows
    for (const m of modules) {
      for (const mw of m.workflows ?? []) {
        const topWf = topWorkflowById.get(mw.id);
        if (topWf && 'adminOnly' in mw && Boolean(mw.adminOnly) !== Boolean(topWf.adminOnly)) {
          fail(`[${meta.id}/${mw.id}] module "${m.id}" workflow summary adminOnly=${Boolean(mw.adminOnly)} !== top-level adminOnly=${Boolean(topWf.adminOnly)}`);
        }
        validateRuntimeRequirements(`[${meta.id}/${mw.id}] module "${m.id}"`, mw.runtimeRequirements, fail);
      }
    }

    for (const wf of workflows) {
      totalWorkflows += 1;
      const wfLabel = `[${meta.id}/${wf.id}]`;

      // moduleId
      if (!wf.moduleId || !moduleIds.has(wf.moduleId)) {
        fail(`${wfLabel} missing or undeclared moduleId "${wf.moduleId}"`);
      } else {
        const mwKey = `${wf.moduleId}:${wf.id}`;
        if (seenModuleWorkflows.has(mwKey)) {
          fail(`duplicate (moduleId, workflow.id) "${mwKey}"`);
        } else {
          seenModuleWorkflows.set(mwKey, meta.id);
        }
      }

      // executionKind
      if (!wf.executionKind || !VALID_EXECUTION_KINDS.has(wf.executionKind)) {
        fail(`${wfLabel} invalid or missing executionKind "${wf.executionKind}"`);
      }

      // static runtimeRequirements
      validateRuntimeRequirements(wfLabel, wf.runtimeRequirements, fail);

      // nodes & step matching
      const stepNodes = wf.nodes ?? [];
      const stepIds = new Set(stepNodes.map((s) => s.id));
      for (const s of stepNodes) {
        if (s.nodeRef) {
          if (!exportedNodesByPublicId.has(s.nodeRef)) {
            fail(`${wfLabel} step "${s.id}" references non-exported/missing nodeRef "${s.nodeRef}"`);
          }
          continue;
        }
        if (!s.handler) {
          fail(`${wfLabel} step "${s.id}" missing handler`);
        }
        const def = nodeById.get(s.id);
        if (!def) {
          fail(`${wfLabel} step "${s.id}" has no matching node definition with same id`);
        } else if (def.handler !== s.handler) {
          fail(`${wfLabel} step "${s.id}" handler "${s.handler}" !== node def handler "${def.handler}"`);
        }
      }

      // lifecycle
      const lc = wf.lifecycle;
      if (!lc || !lc.initializeNodeId || !lc.finalizeNodeId) {
        fail(`${wfLabel} missing explicit lifecycle.{initializeNodeId,finalizeNodeId}`);
      } else {
        if (!stepIds.has(lc.initializeNodeId)) fail(`${wfLabel} lifecycle.initializeNodeId "${lc.initializeNodeId}" not in workflow.nodes`);
        if (!stepIds.has(lc.finalizeNodeId)) fail(`${wfLabel} lifecycle.finalizeNodeId "${lc.finalizeNodeId}" not in workflow.nodes`);
      }

      // transitions
      const seenEdges = new Set();
      for (const edge of wf.transitions ?? []) {
        if (!edge.from || !stepIds.has(edge.from)) {
          fail(`${wfLabel} transition.from "${edge.from}" not in workflow.nodes`);
        }
        if (edge.to !== undefined && !stepIds.has(edge.to)) {
          fail(`${wfLabel} transition.to "${edge.to}" not in workflow.nodes`);
        }
        for (const sid of edge.skipNodeIds ?? []) {
          if (!stepIds.has(sid)) fail(`${wfLabel} transition.skipNodeIds contains unknown "${sid}"`);
        }
        for (const rid of edge.resetNodeIds ?? []) {
          if (!stepIds.has(rid)) fail(`${wfLabel} transition.resetNodeIds contains unknown "${rid}"`);
        }
        const edgeKey = `${edge.from}|${edge.signal}`;
        if (seenEdges.has(edgeKey)) {
          fail(`${wfLabel} duplicate transition (${edge.from}, ${edge.signal})`);
        } else {
          seenEdges.add(edgeKey);
        }
      }

      // settingsSchema vs defaultConfig().module / normalizeConfig()
      const baseCfg = defaultConfigsByModule.get(wf.moduleId) ?? defaultConfigsByModule.get('') ?? {};
      const baseMod = baseCfg?.module && typeof baseCfg.module === 'object' ? baseCfg.module : {};
      const baseRuntime = baseCfg?.runtime && typeof baseCfg.runtime === 'object' ? baseCfg.runtime : {};
      const normCfg =
        typeof plugin.normalizeConfig === 'function'
          ? unwrapTaskConfig(
              plugin.normalizeConfig({
                module: wf.moduleId,
                moduleId: wf.moduleId,
                config: { ...baseCfg, runtime: { ...baseRuntime, workflow: wf.id } },
              }),
            )
          : baseCfg;
      const normMod = normCfg?.module && typeof normCfg.module === 'object' ? normCfg.module : {};
      const baseModKeys = new Set([...Object.keys(baseMod), ...Object.keys(normMod)]);

      if (typeof plugin.runtimeRequirements === 'function') {
        const dynRes = plugin.runtimeRequirements({
          module: wf.moduleId,
          moduleId: wf.moduleId,
          config: normCfg,
        });
        if (dynRes && typeof dynRes === 'object' && 'requirements' in dynRes) {
          validateRuntimeRequirements(`${wfLabel} dynamic`, dynRes.requirements, fail);
        }
      }

      for (const sk of collectSettingsKeys(wf.settingsSchema)) {
        if (sk.includes('${')) {
          fail(`${wfLabel} settingsSchema key contains unexpanded template syntax: "${sk}"`);
          continue;
        }
        if (sk.startsWith('module.')) {
          const mk = sk.slice('module.'.length);
          if (!baseModKeys.has(mk)) {
            let acceptedByNormalize = false;
            if (typeof plugin.normalizeConfig === 'function') {
              const probeCfg = unwrapTaskConfig(
                plugin.normalizeConfig({
                  module: wf.moduleId,
                  moduleId: wf.moduleId,
                  config: {
                    ...baseCfg,
                    runtime: { ...baseRuntime, workflow: wf.id },
                    module: { ...baseMod, [mk]: '__probe__' },
                  },
                }),
              );
              const probeMod = probeCfg?.module && typeof probeCfg.module === 'object' ? probeCfg.module : {};
              acceptedByNormalize = Object.prototype.hasOwnProperty.call(probeMod, mk);
            }
            if (!acceptedByNormalize) {
              fail(`${wfLabel} settingsSchema key "${sk}" missing in defaultConfig().module and dropped by normalizeConfig()`);
            }
          }
        }
      }

      const seenQuickFillIds = new Set();
      for (const sec of Array.isArray(wf.settingsSchema) ? wf.settingsSchema : []) {
        for (const qf of Array.isArray(sec?.quickFills) ? sec.quickFills : []) {
          const qfId = typeof qf?.id === 'string' ? qf.id.trim() : '';
          const qfLabel = typeof qf?.label === 'string' ? qf.label.trim() : '';
          if (!qfId) fail(`${wfLabel} settingsSchema section "${sec?.id ?? ''}" declares quickFill without id`);
          else if (seenQuickFillIds.has(qfId)) fail(`${wfLabel} duplicate quickFill id "${qfId}"`);
          else seenQuickFillIds.add(qfId);
          if (!qfLabel) fail(`${wfLabel} quickFill "${qfId}" missing label`);
        }
      }
      if (seenQuickFillIds.size > 0 && typeof plugin.quickFill !== 'function') {
        fail(`${wfLabel} declares quickFills but plugin does not implement quickFill()`);
      }

      // inputMapping
      for (const s of stepNodes) {
        if (!s.inputMapping || typeof s.inputMapping !== 'object') continue;
        for (const [param, ref] of Object.entries(s.inputMapping)) {
          if (typeof ref !== 'string') continue;
          if (ref.startsWith('config.module.')) {
            const mk = ref.slice('config.module.'.length);
            if (!baseModKeys.has(mk)) {
              fail(`${wfLabel} step "${s.id}" inputMapping.${param} references unknown "${ref}"`);
            }
          } else if (ref.startsWith('step.')) {
            const m = /^step\.([^.]+)\.([^.]+)$/.exec(ref);
            if (!m) continue;
            const [, upId, upField] = m;
            const upStep = stepNodes.find((n) => n.id === upId);
            if (!upStep) {
              fail(`${wfLabel} step "${s.id}" inputMapping.${param} references unknown upstream step "${upId}"`);
              continue;
            }
            const upDef = upStep.nodeRef
              ? exportedNodesByPublicId.get(upStep.nodeRef)?.node
              : nodeById.get(upStep.id);
            if (upDef) {
              const outputs = nodeOutputFields(upDef);
              if (outputs.size > 0 && !outputs.has(upField)) {
                fail(`${wfLabel} step "${s.id}" inputMapping.${param} references "${ref}", missing from ${upId} outputFields/dataFields`);
              }
            }
          }
        }
      }
    }

    // Source scan: am.<cap>.* and browserExecuteAction('<literal>', ...)
    const declaredCaps = new Set(manifest.capabilities ?? []);
    const srcFiles = collectTsFiles(path.join(REPO_ROOT, 'plugins', meta.dir, 'src'));
    for (const file of srcFiles) {
      const text = fs.readFileSync(file, 'utf8');
      const rel = path.relative(REPO_ROOT, file);

      for (const m of text.matchAll(/\bam\.([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]+)/g)) {
        const [, ns, method] = m;
        if (OPEN_AM_NAMESPACES.has(ns)) continue;
        if (OPEN_AM_CAPABILITIES.has(`${ns}.${method}`)) continue;
        const requiredCap = ns === 'log' ? 'runtime' : ns;
        if (!declaredCaps.has(requiredCap)) {
          fail(`[${meta.id}] ${rel} calls am.${ns}.${method} but "${requiredCap}" is missing from manifest.capabilities`);
        }
      }

      for (const m of text.matchAll(/\bbrowserExecuteAction\s*\(\s*['"]([a-z0-9_]+)['"]/g)) {
        const action = m[1];
        if (!browserActionWhitelist.has(action)) {
          fail(`[${meta.id}] ${rel} calls unknown browserExecuteAction("${action}") not in firefox_runtime.go whitelist`);
        }
      }
    }
  }

  assert.equal(loadedPlugins.length, 15, `expected 15 official plugins, got ${loadedPlugins.length}`);
  if (errors.length > 0) {
    console.error(`Contract verification FAILED (${errors.length} errors):`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log(
    `verify-contracts OK: ${loadedPlugins.length} plugins, ${totalWorkflows} workflows, ${exportedNodesByPublicId.size} exported nodes, ${browserActionWhitelist.size} allowed browser actions.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
