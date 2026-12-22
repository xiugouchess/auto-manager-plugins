import { base64ToBytes, bytesToUtf8 } from '@am/compat';

const GROK_SCRIPT_SOURCE_PATTERN = /<script[^>]+src=["']([^"']+\.js(?:\?[^"']*)?)["']/gi;
const GROK_SITE_KEY_PATTERNS: RegExp[] = [
  /sitekey["']?\s*[:=]\s*["'](0x4[0-9A-Za-z_-]{10,})["']/i,
  /data-sitekey=["'](0x4[0-9A-Za-z_-]{10,})["']/i,
  /(0x4AAAAA[0-9A-Za-z_-]{8,})/,
];

const HTML_ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
};

function unescapeHTML(input: string): string {
  return input.replace(/&(amp|lt|gt|quot|#39|apos);/g, (full) => HTML_ENTITY_MAP[full] ?? full);
}

export function grokExtractTurnstileSiteKey(source: string): string {
  for (const pattern of GROK_SITE_KEY_PATTERNS) {
    const match = pattern.exec(source);
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  return '';
}

function decodeProtocolBody(resp: Record<string, unknown>): string {
  if (typeof resp?.bodyBase64 === 'string' && resp.bodyBase64.length > 0) {
    return bytesToUtf8(base64ToBytes(resp.bodyBase64));
  }
  if (typeof resp?.body === 'string') {
    return resp.body;
  }
  return '';
}

export function grokLoadTurnstileSiteKey(
  protocolHandle: string,
  response: { statusCode: number; url: string; body: string },
): string {
  if (response.statusCode !== 200) {
    throw new Error(`读取 xAI 注册页返回 HTTP ${response.statusCode}`);
  }
  const direct = grokExtractTurnstileSiteKey(response.body);
  if (direct) {
    return direct;
  }
  let page: URL;
  try {
    page = new URL(response.url);
  } catch (err) {
    throw new Error(
      `解析 xAI 注册页地址失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const seen = new Set<string>();
  GROK_SCRIPT_SOURCE_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = GROK_SCRIPT_SOURCE_PATTERN.exec(response.body)) !== null) {
    let chunk: URL;
    try {
      chunk = new URL(unescapeHTML(match[1]), page);
    } catch (err) {
      throw new Error(
        `解析 xAI 注册 chunk 地址失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (
      chunk.protocol.toLowerCase() !== page.protocol.toLowerCase() ||
      chunk.host.toLowerCase() !== page.host.toLowerCase() ||
      chunk.username ||
      chunk.password ||
      !chunk.pathname.startsWith('/_next/static/chunks/')
    ) {
      continue;
    }
    const chunkUrl = chunk.toString();
    if (seen.has(chunkUrl)) {
      continue;
    }
    seen.add(chunkUrl);

    let scriptResp: Record<string, unknown>;
    try {
      scriptResp = am.protocol.request({
        handle: protocolHandle,
        method: 'GET',
        url: chunkUrl,
        headers: { Accept: 'application/javascript,*/*' },
      }) as Record<string, unknown>;
    } catch (err) {
      throw new Error(
        `读取 xAI 注册 chunk 失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const status = Number(scriptResp?.status ?? scriptResp?.statusCode ?? 0);
    if (status !== 200) {
      throw new Error(`读取 xAI 注册 chunk 返回 HTTP ${status}`);
    }
    const scriptBody = decodeProtocolBody(scriptResp);
    const siteKey = grokExtractTurnstileSiteKey(scriptBody);
    if (siteKey) {
      return siteKey;
    }
  }
  throw new Error('未能从实时注册页或 Next.js chunks 解析 Turnstile sitekey');
}
