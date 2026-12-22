import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserGetHTML,
  browserGetState,
  browserOpenURL,
  browserSolveTurnstile,
  httpRequest,
  runtimeNow,
  runtimeSleep,
} from '@am/compat';
import {
  MODULE_SETTING_RESIN_IPINFO_API_KEY,
  MODULE_SETTING_RESIN_IPINFO_BASE_URL,
  MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT,
  RESIN_IPINFO_DEFAULT_LEASE_LIMIT,
  RESIN_IPINFO_RANGE_ALL,
} from './contract.ts';
import {
  appendLog,
  asTaskObj,
  failedOutcome,
  getStoredBrowserNode,
  initializeBrowserRuntime,
} from './runtime.ts';

export const RESIN_IPINFO_SOURCE_IPPURE = 'ippure';
export const RESIN_IPINFO_SOURCE_PING0 = 'ping0';

const MAX_HTML_BYTES = 2 * 1024 * 1024;
const CHALLENGE_TIMEOUT_MS = 90_000;
const CHALLENGE_APPEARANCE_MS = 8_000;
const PAGE_READY_TIMEOUT_MS = 45_000;
const PAGE_READY_POLL_MS = 2_000;

export interface ResinIPInfoRecord {
  score?: number;
  country?: string;
  countryCode?: string;
  region?: string;
  regionCode?: string;
  city?: string;
  asn?: string;
  asnOwner?: string;
  ipType?: string;
}

function isEmptyRecord(r: ResinIPInfoRecord): boolean {
  return (
    r.score === undefined &&
    !r.country &&
    !r.countryCode &&
    !r.region &&
    !r.city &&
    !r.asn &&
    !r.asnOwner &&
    !r.ipType
  );
}

export function resinIPInfoHTMLToText(raw: string): string {
  const withoutScripts = raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, '\n');
  return withoutScripts
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export function normalizeResinIPInfoPageText(text: string): string {
  return text
    .replace(/[\u00a0\u2007\u202f\u3000]/g, ' ')
    .replace(/[\u2013\u2015\u2212]/g, '—');
}

export function resinIPInfoPageReady(source: string, text: string): boolean {
  const norm = normalizeResinIPInfoPageText(text).trim();
  if (!norm) return false;
  if (source === RESIN_IPINFO_SOURCE_IPPURE) {
    return norm.includes('IPPure系数') || norm.includes('IP属性');
  }
  if (source === RESIN_IPINFO_SOURCE_PING0) {
    return norm.includes('风控值');
  }
  return false;
}

export function splitResinIPInfoLocation(
  raw: string,
  separator: string,
): { country: string; region: string; city: string } {
  const parts = raw
    .trim()
    .split(separator)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return { country: '', region: '', city: '' };
  if (parts.length === 1) return { country: parts[0], region: '', city: '' };
  if (parts.length === 2) return { country: parts[0], region: parts[1], city: '' };
  return { country: parts[0], region: parts[1], city: parts.slice(2).join(' ') };
}

export function parsePing0Location(raw: string): {
  country: string;
  region: string;
  city: string;
} {
  const clean = raw.trim();
  if (!clean || clean.includes('Anycast') || clean.includes('泛播')) {
    return { country: '', region: '', city: '' };
  }
  return splitResinIPInfoLocation(clean, ' ');
}

function parseIPPureRecord(text: string): ResinIPInfoRecord {
  const record: ResinIPInfoRecord = {};
  const scoreMatch = /^IPPure系数\s*\n\s*(\d{1,3})%/m.exec(text);
  if (scoreMatch) {
    const score = Number.parseInt(scoreMatch[1], 10);
    if (score >= 0 && score <= 100) record.score = score;
  }
  const asnMatch = /^ASN\s*\n\s*(AS\d+)(?:\s*-\s*(.+))?$/m.exec(text);
  if (asnMatch) {
    record.asn = asnMatch[1].trim();
    if (asnMatch[2]?.trim()) record.asnOwner = asnMatch[2].trim();
  }
  const locRe = /^(?:IP2Location|DB-IP|MaxMind)\s*\n\s*(.+)$/gm;
  let m: RegExpExecArray | null;
  while ((m = locRe.exec(text)) !== null) {
    const { country, region, city } = splitResinIPInfoLocation(m[1], ',');
    if (country) {
      record.country = country;
      if (region) record.region = region;
      if (city) record.city = city;
      break;
    }
  }
  const typeMatch = /^IP属性\s*\n\s*(\S+)$/m.exec(text);
  if (typeMatch) {
    record.ipType = typeMatch[1].trim();
  }
  return record;
}

function parsePing0Record(text: string): ResinIPInfoRecord {
  const record: ResinIPInfoRecord = {};
  const scoreMatch = /风控值\s*(?:\([^)]*\)\s*)?(\d{1,3})%/s.exec(text);
  if (scoreMatch) {
    const score = Number.parseInt(scoreMatch[1], 10);
    if (score >= 0 && score <= 100) record.score = score;
  }
  const locMatch =
    /IP\s*位置\s*(?:\([^)]*\)\s*)?(.+?)\s*(?:—|错误提交|探测时间|ASN|经度|纬度|原生|IP\s*类型)/s.exec(
      text,
    );
  if (locMatch) {
    const { country, region, city } = parsePing0Location(locMatch[1]);
    if (country) record.country = country;
    if (region) record.region = region;
    if (city) record.city = city;
  }
  const asnMatch = /ASN\s+(AS\d+)/.exec(text);
  if (asnMatch) {
    record.asn = asnMatch[1].trim();
  }
  const ownerMatch =
    /ASN\s*所有者\s*(?:IDC|ISP)?\s*(.+?)\s*(?:—|企业|经度|纬度|IP\s*类型|IP\s*代理|原生)/s.exec(
      text,
    );
  if (ownerMatch) {
    let owner = ownerMatch[1].trim();
    const dashIdx = owner.indexOf(' — ');
    if (dashIdx > 0) owner = owner.slice(0, dashIdx);
    if (owner.trim()) record.asnOwner = owner.trim();
  }
  const typeMatch = /IP\s*类型\s*(?:\([^)]*\)\s*)?([^\s]+)/s.exec(text);
  if (typeMatch) {
    record.ipType = typeMatch[1].trim();
  }
  return record;
}

export function parseResinIPInfoRecord(
  source: string,
  text: string,
): { record: ResinIPInfoRecord; ok: boolean } {
  const norm = normalizeResinIPInfoPageText(text);
  let record: ResinIPInfoRecord;
  if (source === RESIN_IPINFO_SOURCE_IPPURE) {
    record = parseIPPureRecord(norm);
  } else if (source === RESIN_IPINFO_SOURCE_PING0) {
    record = parsePing0Record(norm);
  } else {
    return { record: {}, ok: false };
  }
  if (isEmptyRecord(record)) {
    return { record: {}, ok: false };
  }
  return { record, ok: true };
}

export function normalizeResinIPInfoSources(input: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    const src = raw.trim().toLowerCase();
    if (src !== RESIN_IPINFO_SOURCE_IPPURE && src !== RESIN_IPINFO_SOURCE_PING0) {
      continue;
    }
    if (!seen.has(src)) {
      seen.add(src);
      out.push(src);
    }
  }
  return out;
}

function normalizeResinBaseURL(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withScheme = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
  return withScheme.replace(/\/+$/, '');
}

function resinRequestJSON<T>(
  baseUrl: string,
  apiKey: string,
  method: string,
  path: string,
  payload?: unknown,
): T {
  const resp = httpRequest({
    method,
    url: `${baseUrl}${path}`,
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    ...(payload !== undefined ? { json: payload } : {}),
    timeoutMs: 30_000,
  });
  const text = resp.text().trim();
  if (resp.status < 200 || resp.status >= 300) {
    if (text) {
      try {
        const parsed = JSON.parse(text) as { error?: { message?: string } };
        const msg = parsed?.error?.message?.trim();
        if (msg) throw new Error(msg);
      } catch (err) {
        if (err instanceof Error && !err.message.startsWith('Unexpected')) {
          throw err;
        }
      }
    }
    throw new Error(`HTTP ${resp.status}: ${text}`);
  }
  if (!text) return {} as T;
  return JSON.parse(text) as T;
}

export function executeResinIPInfoInitialize(req: NodeRequest): NodeOutcome {
  return initializeBrowserRuntime(req, true);
}

export function executeResinIPInfoCollection(req: NodeRequest): NodeOutcome {
  try {
    const node = getStoredBrowserNode();
    const task = asTaskObj(req);
    const mod = task.config?.module ?? {};
    const rawBase = String(mod[MODULE_SETTING_RESIN_IPINFO_BASE_URL] ?? '').trim();
    const apiKey = String(mod[MODULE_SETTING_RESIN_IPINFO_API_KEY] ?? '').trim();
    if (!rawBase) {
      throw new Error('Resin 地址不能为空');
    }
    if (!apiKey) {
      throw new Error('Resin 管理员令牌不能为空');
    }
    const rawLimit = Number(mod[MODULE_SETTING_RESIN_IPINFO_LEASE_LIMIT] ?? RESIN_IPINFO_DEFAULT_LEASE_LIMIT);
    const leaseLimit =
      Number.isInteger(rawLimit) && rawLimit >= 1 && rawLimit <= 100
        ? rawLimit
        : RESIN_IPINFO_DEFAULT_LEASE_LIMIT;
    const baseUrl = normalizeResinBaseURL(rawBase);

    const execRange = String(task.config?.runtime?.executionRange ?? '').trim().toLowerCase();
    const mode = execRange === RESIN_IPINFO_RANGE_ALL ? 'all' : 'missing';
    const modeLabel = mode === 'all' ? '全量重采' : '补缺模式';
    appendLog('info', `IP信息采集：模式=${modeLabel}，领取数量=${leaseLimit}。`);

    const lease = resinRequestJSON<{
      leaseId?: string;
      items?: Array<{ ip?: string; sources?: string[] }>;
    }>(baseUrl, apiKey, 'POST', '/api/v1/ip-info/leases', {
      mode,
      limit: leaseLimit,
      sources: [RESIN_IPINFO_SOURCE_IPPURE, RESIN_IPINFO_SOURCE_PING0],
    });

    const leaseId = String(lease.leaseId ?? '').trim();
    try {
      const items = Array.isArray(lease.items) ? lease.items : [];
      if (items.length === 0) {
        appendLog('info', 'IP信息采集：没有待采集的 IP。');
        return { status: 'complete', resultCode: 'success', resultMessage: '无待采集 IP' };
      }

      let delivered = 0;
      let failures = 0;
      for (const item of items) {
        const ip = String(item.ip ?? '').trim();
        if (!ip) continue;
        for (const source of normalizeResinIPInfoSources(item.sources ?? [])) {
          const payload: { ip: string; error?: string; record?: ResinIPInfoRecord } = { ip };
          try {
            const targetURL =
              source === RESIN_IPINFO_SOURCE_IPPURE
                ? `https://ippure.com/?ip=${encodeURIComponent(ip)}`
                : `https://ping0.cc/ip/${encodeURIComponent(ip)}`;
            appendLog('info', `IP信息采集：打开 ${targetURL}。`);
            browserOpenURL(targetURL, node);

            const turnstile = browserSolveTurnstile(
              {
                mode: 'existing_page',
                clickMethod: 'native',
                allowNotPresent: true,
                appearanceTimeoutMs: CHALLENGE_APPEARANCE_MS,
                timeoutMs: CHALLENGE_TIMEOUT_MS,
              },
              node,
            );
            if (typeof turnstile.error === 'string' && turnstile.error.trim()) {
              throw new Error(`${source} Cloudflare 验证失败: ${turnstile.error.trim()}`);
            }
            if (turnstile.phase === 'token_ready' || String(turnstile.token ?? '').trim()) {
              appendLog('info', `IP信息采集：${source} 已通过 Cloudflare 验证。`);
            }

            const deadline = runtimeNow().unixMs + PAGE_READY_TIMEOUT_MS;
            let pageText = '';
            while (true) {
              const state = browserGetState(node);
              let text = String(state.text ?? '').trim();
              if (!text) {
                text = resinIPInfoHTMLToText(browserGetHTML(MAX_HTML_BYTES, node));
              }
              if (text) pageText = text;
              if (pageText && resinIPInfoPageReady(source, pageText)) {
                break;
              }
              if (runtimeNow().unixMs >= deadline) {
                throw new Error('页面未加载出可识别的数据');
              }
              runtimeSleep(PAGE_READY_POLL_MS);
            }

            const { record, ok } = parseResinIPInfoRecord(source, pageText);
            if (!ok) {
              throw new Error('页面未包含可解析的数据');
            }
            if (!record.asnOwner || !record.asn) {
              const idx = pageText.indexOf('所有者');
              const slice = idx > 0 ? pageText.slice(Math.max(0, idx - 120)) : pageText;
              const trimmed = slice.slice(0, 700).replace(/\s+/g, ' ').trim();
              appendLog('warn', `IP信息采集：${ip} ${source} 未解析出 ASN 或运营商，页面文本 ${JSON.stringify(trimmed)}。`);
            }
            appendLog(
              'info',
              `IP信息采集：${ip} ${source} 解析结果 分数=${record.score ?? '无'} 位置=${JSON.stringify(record.country ?? '')}/${JSON.stringify(record.region ?? '')}/${JSON.stringify(record.city ?? '')} ASN=${JSON.stringify(record.asn ?? '')} 运营商=${JSON.stringify(record.asnOwner ?? '')} 类型=${JSON.stringify(record.ipType ?? '')}。`,
            );
            payload.record = record;
          } catch (captureErr) {
            payload.error = captureErr instanceof Error ? captureErr.message : String(captureErr);
            failures += 1;
            appendLog('warn', `IP信息采集：${ip} ${source} 采集失败: ${payload.error}。`);
          }

          resinRequestJSON(
            baseUrl,
            apiKey,
            'POST',
            `/api/v1/ip-info/leases/${encodeURIComponent(leaseId)}/results/${encodeURIComponent(source)}`,
            payload,
          );
          delivered += 1;
        }
      }

      let message = `回传 ${delivered} 个数据源结果`;
      if (failures > 0) {
        message = `${message}，采集失败 ${failures} 个`;
      }
      appendLog('info', `IP信息采集完成：${message}。`);
      return { status: 'complete', resultCode: 'success', resultMessage: message };
    } finally {
      if (leaseId) {
        try {
          resinRequestJSON(
            baseUrl,
            apiKey,
            'DELETE',
            `/api/v1/ip-info/leases/${encodeURIComponent(leaseId)}`,
          );
        } catch (relErr) {
          appendLog(
            'warn',
            `释放采集任务失败: ${relErr instanceof Error ? relErr.message : String(relErr)}。`,
          );
        }
      }
    }
  } catch (err) {
    return failedOutcome(err);
  }
}
