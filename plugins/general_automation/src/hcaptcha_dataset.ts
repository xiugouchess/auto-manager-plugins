import type { NodeOutcome, NodeRequest } from '@am/sdk';
import { browserExecuteAction, base64ToBytes, bytesToBase64, randomHex, runtimeNow, type ControlNode } from '@am/compat';
import { HCAPTCHA_DATASET_DEFAULT_LOOPS, HCAPTCHA_DATASET_DEFAULT_RUNNING_TIME_SECONDS, MODULE_SETTING_HCAPTCHA_DATASET_LOOPS, MODULE_SETTING_HCAPTCHA_DATASET_PAGE_URL, MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES, MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS, MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR, MODULE_SETTING_HCAPTCHA_DATASET_SITE_KEY } from './contract.ts';
import { appendLog, asTaskObj, failedOutcome, getStoredBrowserNode, initializeBrowserRuntime } from './runtime.ts';

export const HCAPTCHA_DATASET_CHUNK_BYTES = 32 * 1024;
export const HCAPTCHA_DATASET_TYPES = ['image_drag_drop', 'image_label_area_select', 'image_label_binary'] as const;
type CaptureDescriptor = { captureId: string; manifestResourceId: string; status?: string; reason?: string };
type Chunk = { captureId: string; resourceId: string; offset: number; nextOffset: number; totalBytes: number; done: boolean; data?: string };
type Resource = { resourceId: string; url?: string; mimeType?: string };
type Manifest = { requestType: (typeof HCAPTCHA_DATASET_TYPES)[number]; payloadResourceId: string; prompt?: string; captureMetadata?: Record<string, unknown>; pages: Array<{ index: number; questionResourceId: string; media?: Array<{ role: string; order?: number; uri: string }> }>; resources: Resource[] };
type Payload = { requester_question?: Record<string, unknown>; tasklist?: Array<{ datapoint_uri?: string }>; requester_question_example?: null | string | string[]; [key: string]: unknown };

function moduleSettings(req: NodeRequest): Record<string, unknown> { return (asTaskObj(req).config?.module ?? {}) as Record<string, unknown>; }
function text(value: unknown): string { return String(value ?? '').trim(); }
function intSetting(value: unknown, fallback: number): number { const n = typeof value === 'number' ? value : Number(text(value)); return Number.isInteger(n) && n > 0 ? n : fallback; }
export function normalizeRequesterExamples(value: Payload['requester_question_example']): string[] { if (value == null) return []; if (typeof value === 'string') return value.trim() ? [value] : []; if (Array.isArray(value)) return value.map(String); throw new Error('requester_question_example must be null, scalar, or list'); }
export function normalizeHcaptchaPrompt(payload: Payload): string { const value = payload.requester_question?.en; return typeof value === 'string' && value.trim() ? value.trim() : 'unknown'; }
function urlKey(value: string): string { try { const parsed = new URL(value); parsed.hash = ''; return parsed.toString(); } catch { return value; } }
function hash(bytes: Uint8Array): string { return am.crypto.hash({ algorithm: 'sha256', dataBase64: bytesToBase64(bytes), outputEncoding: 'hex' }).digest; }
function jsonBytes(value: unknown): Uint8Array { return new TextEncoder().encode(JSON.stringify(value, null, 2)); }
function extension(resource: Resource): string { const mime = text(resource.mimeType).toLowerCase().split(';')[0]; if (mime.includes('png')) return '.png'; if (mime.includes('jpeg') || mime.includes('jpg')) return '.jpg'; if (mime.includes('webp')) return '.webp'; if (mime.includes('webm')) return '.webm'; if (mime.includes('mp4')) return '.mp4'; return '.bin'; }
function pngSize(bytes: Uint8Array): { width: number; height: number } | undefined { if (bytes.length < 24 || bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 || bytes[3] !== 71) return undefined; const view = new DataView(bytes.buffer, bytes.byteOffset); return { width: view.getUint32(16), height: view.getUint32(20) }; }
function commandResult<T>(value: unknown): T { if (!value || typeof value !== 'object' || !('result' in value)) throw new Error('browser command result envelope missing'); return (value as { result: T }).result; }
function readChunk(node: ControlNode, captureId: string, resourceId: string): Uint8Array { const parts: Uint8Array[] = []; let offset = 0; let total = -1; for (;;) { const chunk = commandResult<Chunk>(browserExecuteAction('read_hcaptcha_dataset_chunk', { captureId, resourceId, offset }, 60000, node)); const bytes = base64ToBytes(String(chunk.data ?? '')); if (chunk.captureId !== captureId || chunk.resourceId !== resourceId || chunk.offset !== offset || chunk.nextOffset !== offset + bytes.length || chunk.nextOffset > chunk.totalBytes || bytes.length > HCAPTCHA_DATASET_CHUNK_BYTES || (total >= 0 && total !== chunk.totalBytes)) throw new Error('invalid hCaptcha chunk envelope'); total = chunk.totalBytes; parts.push(bytes); offset = chunk.nextOffset; if (chunk.done) { if (offset !== total) throw new Error('hCaptcha chunk done before total'); const result = new Uint8Array(offset); let cursor = 0; for (const part of parts) { result.set(part, cursor); cursor += part.length; } return result; } if (!bytes.length) throw new Error('hCaptcha chunk made no progress'); } }
function save(path: string, bytes: Uint8Array): void { am.fs.writeFile({ path, dataBase64: bytesToBase64(bytes), createParents: true, atomic: true }); }
function safePathSegment(value: string): string {
  const cleaned = value
    .replace(/[\\/]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/[^\p{L}\p{N}._ -]/gu, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  return cleaned || 'unknown';
}
function resourceForURL(manifest: Manifest, uri: string): Resource { const matches = manifest.resources.filter((resource) => urlKey(text(resource.url)) === urlKey(uri)); if (matches.length !== 1) throw new Error('resource URI matched ' + matches.length + ' response bodies: ' + uri); return matches[0]; }
function collectSampleOutput(
  manifest: Manifest,
  payload: Payload,
  sampleId: string,
  hashes: Map<string, string>,
  sizes: Map<string, { width: number; height: number } | undefined>,
  resourceBytes: Map<string, Uint8Array>,
): { meta: Record<string, unknown>; files: Array<{ relPath: string; bytes: Uint8Array }> } {
  const examples = normalizeRequesterExamples(payload.requester_question_example);
  const retainedPages = manifest.pages.filter((page) =>
    manifest.resources.some((resource) => resource.resourceId === page.questionResourceId),
  );
  const payloadHash = hashes.get(manifest.payloadResourceId) ?? '';
  const captchaRelPath = `captcha/${payloadHash}.json`;
  const captureMetaRelPath = 'capture-metadata/metadata.json';
  const filesByPath = new Map<string, Uint8Array>();

  const tasks = retainedPages.map((page, unitIndex) => {
    const nn = String(unitIndex + 1).padStart(2, '0');
    const questionRelPath = `tasks/${nn}/question.png`;
    const qBytes = resourceBytes.get(page.questionResourceId);
    if (qBytes) filesByPath.set(questionRelPath, qBytes);

    const media = (page.media ?? []).map((item) => {
      const resource = resourceForURL(manifest, item.uri);
      const size = sizes.get(resource.resourceId);
      const relPath = `tasks/${nn}/${item.role}${extension(resource)}`;
      const mBytes = resourceBytes.get(resource.resourceId);
      if (mBytes) filesByPath.set(relPath, mBytes);
      return {
        role: item.role,
        order: item.order ?? 0,
        original_resource: true,
        path: relPath,
        sha256: hashes.get(resource.resourceId) ?? '',
        ...(size ? { image_size: size } : {}),
      };
    });

    const exampleRefs = examples.map((uri, idx) => {
      const resource = resourceForURL(manifest, uri);
      const mm = String(idx + 1).padStart(2, '0');
      const relPath = `tasks/${nn}/examples/${mm}${extension(resource)}`;
      const eBytes = resourceBytes.get(resource.resourceId);
      if (eBytes) filesByPath.set(relPath, eBytes);
      return { path: relPath, sha256: hashes.get(resource.resourceId) ?? '' };
    });

    const matches = (payload.tasklist ?? []).filter(
      (task) =>
        task.datapoint_uri &&
        page.media?.some((mediaItem) => urlKey(mediaItem.uri) === urlKey(String(task.datapoint_uri))),
    );
    return {
      original_task_index: matches.length === 1 ? (payload.tasklist ?? []).indexOf(matches[0]) : null,
      resources: media,
      question_pages: [{ path: questionRelPath, sha256: hashes.get(page.questionResourceId) ?? '' }],
      captcha_sources: [{ path: captchaRelPath, sha256: payloadHash }],
      examples: exampleRefs,
      ...(matches.length === 1 ? {} : { task_mapping_status: 'capture_unit_original_task_index_unresolved' }),
    };
  });

  const captureMetadataBytes = jsonBytes(manifest.captureMetadata ?? {});
  const meta: Record<string, unknown> = {
    schema_version: 2,
    sample_id: sampleId,
    kind: manifest.requestType,
    prompt: normalizeHcaptchaPrompt(payload),
    layout: manifest.requestType === 'image_label_binary' ? 'grid_3x3' : 'unclassified',
    original_task_count: payload.tasklist?.length ?? 0,
    retained_unit_count: tasks.length,
    capture_metadata: [
      {
        path: captureMetaRelPath,
        sha256: hash(captureMetadataBytes),
        document_types: ['collection_metadata'],
        source_paths: [],
      },
    ],
    tasks,
  };

  const payloadBytes = resourceBytes.get(manifest.payloadResourceId);
  const files: Array<{ relPath: string; bytes: Uint8Array }> = [];
  if (payloadBytes) files.push({ relPath: captchaRelPath, bytes: payloadBytes });
  files.push({ relPath: captureMetaRelPath, bytes: captureMetadataBytes });
  for (const [relPath, bytes] of filesByPath) {
    files.push({ relPath, bytes });
  }
  files.push({ relPath: 'meta.json', bytes: jsonBytes(meta) });
  return { meta, files };
}
export function executeHcaptchaDatasetInitialize(req: NodeRequest): NodeOutcome { return initializeBrowserRuntime(req, false); }
export function executeHcaptchaDatasetCollection(req: NodeRequest): NodeOutcome { try { const config = moduleSettings(req); const pageUrl = text(config[MODULE_SETTING_HCAPTCHA_DATASET_PAGE_URL]); const sitekey = text(config[MODULE_SETTING_HCAPTCHA_DATASET_SITE_KEY]); const saveDir = text(config[MODULE_SETTING_HCAPTCHA_DATASET_SAVE_DIR]); if (!/^https?:\/\/[^\s/]+/i.test(pageUrl) || !sitekey || !saveDir) throw new Error('hCaptcha 数据集采集设置无效'); const loops = intSetting(config[MODULE_SETTING_HCAPTCHA_DATASET_LOOPS], HCAPTCHA_DATASET_DEFAULT_LOOPS); const deadline = runtimeNow().unixMs + intSetting(config[MODULE_SETTING_HCAPTCHA_DATASET_RUNNING_TIME_SECONDS], HCAPTCHA_DATASET_DEFAULT_RUNNING_TIME_SECONDS) * 1000; const selected = Array.isArray(config[MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES]) ? (config[MODULE_SETTING_HCAPTCHA_DATASET_REQUEST_TYPES] as unknown[]).map(String) : []; const accepted = selected.length ? selected : [...HCAPTCHA_DATASET_TYPES]; const node = getStoredBrowserNode(); let written = 0; while (written < loops && runtimeNow().unixMs < deadline) { const descriptor = commandResult<CaptureDescriptor>(browserExecuteAction('capture_hcaptcha_dataset', { pageUrl, sitekey }, Math.max(1, deadline - runtimeNow().unixMs), node)); if (descriptor.status === 'skipped') { appendLog('info', 'hCaptcha capture skipped: ' + text(descriptor.reason)); continue; } if (!descriptor.captureId || !descriptor.manifestResourceId) throw new Error('hCaptcha capture descriptor is incomplete'); try { const manifest = JSON.parse(new TextDecoder().decode(readChunk(node, descriptor.captureId, descriptor.manifestResourceId))) as Manifest; if (!accepted.includes(manifest.requestType)) continue; const payloadBytes = readChunk(node, descriptor.captureId, manifest.payloadResourceId); const payload = JSON.parse(new TextDecoder().decode(payloadBytes)) as Payload; const hashes = new Map<string, string>([[manifest.payloadResourceId, hash(payloadBytes)]]); const sizes = new Map<string, { width: number; height: number } | undefined>(); const resourceBytes = new Map<string, Uint8Array>([[manifest.payloadResourceId, payloadBytes]]); for (const resource of manifest.resources) { const bytes = readChunk(node, descriptor.captureId, resource.resourceId); resourceBytes.set(resource.resourceId, bytes); hashes.set(resource.resourceId, hash(bytes)); sizes.set(resource.resourceId, pngSize(bytes)); } const sampleId = randomHex(16); const prefix = saveDir + '/' + manifest.requestType + '/' + safePathSegment(normalizeHcaptchaPrompt(payload)) + '/' + sampleId; const { meta, files } = collectSampleOutput(manifest, payload, sampleId, hashes, sizes, resourceBytes); if (Number(meta.retained_unit_count ?? 0) === 0) { appendLog('info', 'hCaptcha capture has no complete task units; skipped.'); continue; } for (const file of files) { save(prefix + '/' + file.relPath, file.bytes); } written += 1; appendLog('info', 'hCaptcha 数据集样本已发布: ' + sampleId); } finally { browserExecuteAction('release_hcaptcha_dataset_capture', { captureId: descriptor.captureId }, 60000, node); } } return { status: 'complete', resultCode: 'success', resultMessage: '已写入 ' + written + ' 个 hCaptcha 样本。' }; } catch (err) { return failedOutcome(err); } }
