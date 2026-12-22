export interface HtmlElementNode {
  type: 'element';
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
  parent: HtmlElementNode | null;
}

export interface HtmlTextNode {
  type: 'text';
  text: string;
  parent: HtmlElementNode | null;
}

export type HtmlNode = HtmlElementNode | HtmlTextNode;

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
  'meta', 'param', 'source', 'track', 'wbr',
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  '#39': "'",
};

export function decodeHtmlEntities(input: string): string {
  if (!input || !input.includes('&')) {
    return input;
  }
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z0-9]+);/g, (full, entity: string) => {
    if (entity in NAMED_ENTITIES) {
      return NAMED_ENTITIES[entity];
    }
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const cp = Number.parseInt(entity.slice(2), 16);
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        return String.fromCodePoint(cp);
      }
      return full;
    }
    if (entity.startsWith('#')) {
      const cp = Number.parseInt(entity.slice(1), 10);
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        return String.fromCodePoint(cp);
      }
      return full;
    }
    return full;
  });
}

function parseAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rawAttrs)) !== null) {
    const key = m[1].toLowerCase();
    const rawVal = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[key] = decodeHtmlEntities(rawVal).trim();
  }
  return attrs;
}

export function parseHtmlDocument(htmlText: string): HtmlElementNode {
  const root: HtmlElementNode = {
    type: 'element',
    tag: '#document',
    attrs: {},
    children: [],
    parent: null,
  };
  const stack: HtmlElementNode[] = [root];
  const src = htmlText ?? '';
  let i = 0;

  while (i < src.length) {
    const current = stack[stack.length - 1];
    if (current.tag === 'script' || current.tag === 'style') {
      const closeRe = new RegExp(`</${current.tag}\\b[^>]*>`, 'i');
      const rest = src.slice(i);
      const closeMatch = closeRe.exec(rest);
      if (!closeMatch) {
        current.children.push({ type: 'text', text: rest, parent: current });
        break;
      }
      if (closeMatch.index > 0) {
        current.children.push({
          type: 'text',
          text: rest.slice(0, closeMatch.index),
          parent: current,
        });
      }
      stack.pop();
      i += closeMatch.index + closeMatch[0].length;
      continue;
    }

    const lt = src.indexOf('<', i);
    if (lt < 0) {
      const tail = src.slice(i);
      if (tail) current.children.push({ type: 'text', text: tail, parent: current });
      break;
    }
    if (lt > i) {
      current.children.push({ type: 'text', text: src.slice(i, lt), parent: current });
    }
    if (src.startsWith('<!--', lt)) {
      const endComment = src.indexOf('-->', lt + 4);
      i = endComment < 0 ? src.length : endComment + 3;
      continue;
    }
    if (src.startsWith('<!', lt) || src.startsWith('<?', lt)) {
      const gt = src.indexOf('>', lt + 2);
      i = gt < 0 ? src.length : gt + 1;
      continue;
    }

    // Find closing '>' honoring quotes
    let j = lt + 1;
    let quote: string | null = null;
    while (j < src.length) {
      const ch = src[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j += 1;
    }
    if (j >= src.length) {
      break;
    }

    const inner = src.slice(lt + 1, j).trim();
    i = j + 1;
    if (!inner) continue;

    if (inner.startsWith('/')) {
      const closeTag = inner.slice(1).trim().toLowerCase().split(/\s+/)[0];
      for (let k = stack.length - 1; k >= 1; k -= 1) {
        if (stack[k].tag === closeTag) {
          stack.length = k;
          break;
        }
      }
      continue;
    }

    const selfClosing = inner.endsWith('/');
    const cleanInner = selfClosing ? inner.slice(0, -1).trim() : inner;
    const spIdx = cleanInner.search(/[\s/]/);
    const tag = (spIdx < 0 ? cleanInner : cleanInner.slice(0, spIdx)).toLowerCase();
    if (!tag || !/^[a-zA-Z][a-zA-Z0-9:-]*$/.test(tag)) {
      continue;
    }
    const rawAttrs = spIdx < 0 ? '' : cleanInner.slice(spIdx + 1);
    const el: HtmlElementNode = {
      type: 'element',
      tag,
      attrs: parseAttributes(rawAttrs),
      children: [],
      parent: current,
    };
    current.children.push(el);
    if (!selfClosing && !VOID_TAGS.has(tag)) {
      stack.push(el);
    }
  }

  return root;
}

export function htmlAttr(node: HtmlElementNode, key: string): string {
  return (node.attrs[key.trim().toLowerCase()] ?? '').trim();
}

export function htmlRawText(node: HtmlElementNode): string {
  const parts: string[] = [];
  const walk = (cur: HtmlNode): void => {
    if (cur.type === 'text') {
      parts.push(cur.text);
      return;
    }
    for (const child of cur.children) {
      walk(child);
    }
  };
  walk(node);
  return parts.join('');
}

export function htmlNormalizeText(value: string): string {
  return decodeHtmlEntities(value.trim()).replace(/\s+/g, ' ').trim();
}

export function htmlText(node: HtmlNode): string {
  const parts: string[] = [];
  const walk = (cur: HtmlNode): void => {
    if (cur.type === 'text') {
      parts.push(cur.text);
      return;
    }
    if (cur.tag === 'script' || cur.tag === 'style') {
      return;
    }
    for (const child of cur.children) {
      walk(child);
    }
  };
  walk(node);
  return htmlNormalizeText(parts.join(' '));
}

export interface ProtocolHTMLInput {
  name: string;
  type: string;
  id: string;
  value: string;
}

export interface ProtocolHTMLForm {
  action: string;
  method: string;
  values: URLSearchParams;
  inputs: ProtocolHTMLInput[];
  node: HtmlElementNode;
}

function inputSubmittable(node: HtmlElementNode, inputType: string): boolean {
  switch (inputType) {
    case 'checkbox':
    case 'radio':
      return Object.prototype.hasOwnProperty.call(node.attrs, 'checked');
    case 'button':
    case 'submit':
    case 'reset':
    case 'image':
      return false;
    default:
      return true;
  }
}

export function htmlFormFromNode(form: HtmlElementNode): ProtocolHTMLForm {
  const result: ProtocolHTMLForm = {
    action: htmlAttr(form, 'action'),
    method: htmlAttr(form, 'method'),
    values: new URLSearchParams(),
    inputs: [],
    node: form,
  };
  const walk = (node: HtmlNode): void => {
    if (node.type !== 'element') return;
    const name = htmlAttr(node, 'name');
    if (node.tag === 'input') {
      const inputType = htmlAttr(node, 'type').toLowerCase();
      const value = htmlAttr(node, 'value');
      result.inputs.push({ name, type: inputType, id: htmlAttr(node, 'id'), value });
      if (name && inputSubmittable(node, inputType)) {
        result.values.append(name, value);
      }
    } else if (node.tag === 'button') {
      if (name) {
        result.values.set(name, htmlAttr(node, 'value'));
      }
    }
    for (const child of node.children) {
      walk(child);
    }
  };
  walk(form);
  return result;
}

export function protocolHtmlForms(htmlTextStr: string): ProtocolHTMLForm[] {
  const root = parseHtmlDocument(htmlTextStr);
  const forms: ProtocolHTMLForm[] = [];
  const walk = (node: HtmlNode): void => {
    if (node.type !== 'element') return;
    if (node.tag === 'form') {
      forms.push(htmlFormFromNode(node));
      return;
    }
    for (const child of node.children) {
      walk(child);
    }
  };
  walk(root);
  return forms;
}

export function firstProtocolHtmlForm(htmlTextStr: string): ProtocolHTMLForm | null {
  const forms = protocolHtmlForms(htmlTextStr);
  return forms.length > 0 ? forms[0] : null;
}

function accountChoiceSearchText(node: HtmlElementNode): string {
  const parts: string[] = [];
  let cur: HtmlElementNode | null = node;
  let depth = 0;
  while (cur && depth < 6) {
    parts.push(htmlText(cur));
    for (const attrKey of ['value', 'aria-label', 'title']) {
      if (cur.attrs[attrKey]) {
        parts.push(cur.attrs[attrKey]);
      }
    }
    if (cur.tag === 'form') break;
    cur = cur.parent;
    depth += 1;
  }
  return parts.join(' ');
}

export function protocolAccountChoiceSessionId(htmlTextStr: string, targetEmail: string): string | null {
  const target = targetEmail.trim().toLowerCase();
  const root = parseHtmlDocument(htmlTextStr);
  let firstSessionId = '';
  let matchedSessionId = '';
  const walk = (node: HtmlNode): void => {
    if (matchedSessionId || node.type !== 'element') return;
    const name = htmlAttr(node, 'name').toLowerCase();
    if (name === 'session_id' && (node.tag === 'button' || node.tag === 'input')) {
      const sessionId = htmlAttr(node, 'value');
      if (sessionId) {
        if (!firstSessionId) firstSessionId = sessionId;
        if (!target || accountChoiceSearchText(node).toLowerCase().includes(target)) {
          matchedSessionId = sessionId;
          return;
        }
      }
    }
    for (const child of node.children) {
      walk(child);
      if (matchedSessionId) return;
    }
  };
  walk(root);
  if (matchedSessionId) return matchedSessionId;
  if (!target && firstSessionId) return firstSessionId;
  return null;
}

export function htmlScriptTextById(htmlTextStr: string, id: string): string | null {
  if (!htmlTextStr.trim() || !id.trim()) return null;
  const targetId = id.trim().toLowerCase();
  const root = parseHtmlDocument(htmlTextStr);
  let result: string | null = null;
  const walk = (node: HtmlNode): boolean => {
    if (node.type !== 'element') return false;
    if (node.tag === 'script' && htmlAttr(node, 'id').toLowerCase() === targetId) {
      result = htmlRawText(node).trim();
      return true;
    }
    for (const child of node.children) {
      if (walk(child)) return true;
    }
    return false;
  };
  return walk(root) ? result : null;
}

export interface ClientBootstrapState {
  authStatus: string;
  email: string;
  session: Record<string, unknown>;
}

const BOOTSTRAP_AUTH_STATUS_RE = /"authStatus"\s*:\s*"([^"]*)"/;
const BOOTSTRAP_EMAIL_RE = /"email"\s*:\s*"([^"]*)"/;

function unquoteJsonFragment(val: string): string {
  try {
    return JSON.parse(`"${val}"`) as string;
  } catch {
    return val;
  }
}

export function clientBootstrapStateFromHtml(htmlTextStr: string): ClientBootstrapState | null {
  const script = htmlScriptTextById(htmlTextStr, 'client-bootstrap');
  if (script === null) return null;
  try {
    const payload = JSON.parse(script.trim()) as Record<string, unknown>;
    const session =
      payload.session && typeof payload.session === 'object' && !Array.isArray(payload.session)
        ? (payload.session as Record<string, unknown>)
        : {};
    const sessUser =
      session.user && typeof session.user === 'object' ? (session.user as Record<string, unknown>) : {};
    const topUser =
      payload.user && typeof payload.user === 'object' ? (payload.user as Record<string, unknown>) : {};
    const email = String(sessUser.email ?? topUser.email ?? '').trim().toLowerCase();
    return {
      authStatus: String(payload.authStatus ?? '').trim().toLowerCase(),
      email,
      session,
    };
  } catch (err) {
    const authMatch = BOOTSTRAP_AUTH_STATUS_RE.exec(script);
    const emailMatch = BOOTSTRAP_EMAIL_RE.exec(script);
    const authStatus = authMatch?.[1] ? unquoteJsonFragment(authMatch[1]).trim().toLowerCase() : '';
    const email = emailMatch?.[1] ? unquoteJsonFragment(emailMatch[1]).trim().toLowerCase() : '';
    if (!authStatus) {
      throw new Error(`解析 client-bootstrap 数据失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    return { authStatus, email, session: {} };
  }
}

export function sentinelDocumentContextFromHtml(
  pageUrl: string,
  htmlTextStr: string,
): { scripts: Array<{ src: string; dataBuild?: string }>; documentBuild: string } {
  if (!htmlTextStr.trim()) {
    return { scripts: [], documentBuild: '' };
  }
  const root = parseHtmlDocument(htmlTextStr);
  const scripts: Array<{ src: string; dataBuild?: string }> = [];
  let documentBuild = '';
  const walk = (node: HtmlNode): void => {
    if (node.type !== 'element') return;
    if (node.tag === 'html' && !documentBuild) {
      documentBuild = htmlAttr(node, 'data-build');
    }
    if (node.tag === 'script') {
      let src = htmlAttr(node, 'src');
      if (src) {
        try {
          src = new URL(src, pageUrl).toString();
        } catch {
          // keep original
        }
      }
      const dataBuild = htmlAttr(node, 'data-build');
      scripts.push(dataBuild ? { src, dataBuild } : { src });
    }
    for (const child of node.children) {
      walk(child);
    }
  };
  walk(root);
  return { scripts, documentBuild };
}
