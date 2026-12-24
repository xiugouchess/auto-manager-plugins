import type { NodeOutcome, NodeRequest } from '@am/sdk';
import {
  browserAppend,
  browserClearCookies,
  browserClick,
  browserClickPoint,
  browserExecuteAction,
  browserExportWebSession,
  browserFetchJSON,
  browserFill,
  browserFillCode,
  browserFillFirst,
  browserFramesClick,
  browserFramesInspect,
  browserGetElement,
  browserGetHTML,
  browserGetNetworkState,
  browserGetState,
  browserGoBack,
  browserImportWebSession,
  browserLocateElement,
  browserOpenURL,
  browserOpenURLNoWait,
  browserPageFetch,
  browserQueryElements,
  browserRemoveLocalStorage,
  browserScreenshot,
  browserSelectOption,
  browserSetCookie,
  browserSubmitForm,
  controlNodesBorrowBrowserForProtocol,
  controlNodesInitBrowserProtocol,
  openProtocolClient,
  runtimeNow,
  runtimeSleep,
  webSessionLoad,
  type ControlNode,
} from '@am/compat';
import {
  STATE_PERSISTENCE_MODE,
  STATE_PROTOCOL_SESSION_KEY,
  STATE_PROTOCOL_SNAPSHOT,
  STATE_PROXY_BINDING,
  appendLog,
  asTaskObj,
  clearRuntimeState,
  failedOutcome,
  getBrowserEnvironmentDiagnostics,
  getStateJSON,
  getStateString,
  getStoredBrowserNode,
  getStoredProxyBinding,
  proxyBindingLabel,
  resolveTaskProxy,
  saveDebugArtifactJSON,
  setStateJSON,
  setStateString,
  setStoredBrowserNode,
  setStoredProxyBinding,
} from './runtime.ts';

const CAPABILITY_FIXTURE_PATH = '/api/v1/diagnostics/browser-capability/';
const CAPABILITY_HUNG_PAGE = 'delayed?ms=30000';

export interface CapabilityCheckResult {
  name: string;
  passed: boolean;
  error?: string;
  durationMs: number;
}

function normalizeOrigin(raw: string): string {
  try {
    const u = new URL(raw.trim());
    return `${u.protocol}//${u.host}`.toLowerCase();
  } catch {
    return '';
  }
}

function otherFixtureHost(hostname: string): string {
  const lower = hostname.trim().toLowerCase();
  if (lower === '127.0.0.1') return 'localhost';
  if (lower === 'localhost') return '127.0.0.1';
  return '';
}

function firstLineContaining(text: string, marker: string): string {
  for (const line of text.split('\n')) {
    if (line.includes(marker)) return line.trim();
  }
  return `${marker}未找到`;
}

function decodeFixtureEcho(text: string): Record<string, string> {
  try {
    return JSON.parse(text) as Record<string, string>;
  } catch (err) {
    throw new Error(`回显响应无效: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function createCheckerContext(node: ControlNode) {
  const rawServer = String(node.serverUrl ?? '').trim().replace(/\/+$/, '');
  let server: URL;
  try {
    server = new URL(rawServer);
  } catch {
    throw new Error('控制节点缺少可用的主程序地址，无法打开能力验证页面');
  }
  if (!server.host || (server.protocol !== 'http:' && server.protocol !== 'https:')) {
    throw new Error('控制节点缺少可用的主程序地址，无法打开能力验证页面');
  }
  const base = `${server.toString().replace(/\/+$/, '')}${CAPABILITY_FIXTURE_PATH}`;
  const origin = normalizeOrigin(base);
  const host = server.hostname;
  const other = otherFixtureHost(host);
  let otherBase = '';
  if (other) {
    const alt = new URL(server.toString());
    alt.hostname = other;
    otherBase = `${alt.toString().replace(/\/+$/, '')}${CAPABILITY_FIXTURE_PATH}`;
  }

  const open = (page: string): Record<string, unknown> => {
    try {
      return browserOpenURL(`${base}${page}`, node) as unknown as Record<string, unknown>;
    } catch (err) {
      throw new Error(`打开 ${page} 失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const waitState = (
    what: string,
    matched: (state: Record<string, unknown>) => boolean,
    timeoutMs = 15_000,
  ): Record<string, unknown> => {
    const start = runtimeNow().unixMs;
    let last: Record<string, unknown> = {};
    while (true) {
      try {
        last = browserGetState(node) as unknown as Record<string, unknown>;
      } catch (err) {
        throw new Error(
          `等待${what}时读取页面失败: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (matched(last)) {
        return last;
      }
      if (runtimeNow().unixMs - start >= timeoutMs) {
        throw new Error(`等待${what}超时：URL=${String(last.url ?? '')} 标题=${JSON.stringify(String(last.title ?? ''))}`);
      }
      runtimeSleep(250);
    }
  };

  const waitText = (text: string): void => {
    waitState(`页面文本 ${text}`, (s) => String(s.text ?? '').includes(text));
  };

  const waitTitle = (title: string): void => {
    waitState(`标题 ${title}`, (s) => s.title === title && s.readyState === 'complete');
  };

  const clickAndFollowWithin = (clickReq: Record<string, unknown>, timeoutMs: number): Record<string, unknown> => {
    const topNode: ControlNode = { ...node };
    delete (topNode as Record<string, unknown>).frameOrigin;
    delete (topNode as Record<string, unknown>).frameSelector;
    const capRes = browserExecuteAction('capture_follow_context', {}, 60_000, topNode) as Record<
      string,
      unknown
    >;
    const clickRes = browserClick(clickReq, node) as unknown as Record<string, unknown>;
    const ctxParams =
      capRes && typeof capRes.result === 'object' && capRes.result !== null
        ? { ...(capRes.result as Record<string, unknown>), timeoutMs }
        : { timeoutMs };
    const followRes = browserExecuteAction(
      'follow_click_context',
      ctxParams,
      timeoutMs + 5000,
      topNode,
    ) as Record<string, unknown>;
    return {
      ...clickRes,
      ...(followRes && typeof followRes.result === 'object' && followRes.result !== null
        ? (followRes.result as Record<string, unknown>)
        : followRes),
    };
  };

  const clearWebSession = (): void => {
    browserClearCookies(base, node);
    browserRemoveLocalStorage(origin, 'diag_keep', node);
    browserRemoveLocalStorage(origin, 'diag_remove', node);
  };

  return {
    node,
    base,
    origin,
    host,
    otherBase,
    open,
    waitState,
    waitText,
    waitTitle,
    clickAndFollowWithin,
    clearWebSession,
  };
}

type CheckerCtx = ReturnType<typeof createCheckerContext>;

function buildCapabilityChecks(c: CheckerCtx): Array<{ name: string; run: () => void }> {
  const checks: Array<{ name: string; run: () => void }> = [];

  checks.push({
    name: 'open_and_read',
    run: () => {
      c.open('page');
      const state = browserGetState(c.node);
      if (state.title !== 'Fixture Main' || !String(state.text ?? '').includes('Browser capability fixture')) {
        throw new Error(`页面状态不符：标题=${JSON.stringify(state.title ?? '')}`);
      }
      if (!String(state.text ?? '').includes('webdriver:false')) {
        throw new Error(`页面检测到自动化标记：${firstLineContaining(String(state.text ?? ''), 'webdriver:')}`);
      }
      const html = browserGetHTML(0, c.node);
      if (!html.includes('id="heading"')) {
        throw new Error('HTML 缺少页面内容');
      }
      const options = browserQueryElements({ selector: '#choice option' }, c.node);
      if (options.length !== 2) {
        throw new Error(`查询元素数量 = ${options.length}，应为 2`);
      }
    },
  });

  checks.push({
    name: 'environment',
    run: () => {
      const diag = getBrowserEnvironmentDiagnostics(c.node);
      const userAgent = String(diag.userAgent ?? '').trim();
      const webDriver = Boolean(diag.webDriver);
      const webglVersion = String(diag.webglVersion ?? '');
      if (webDriver || !userAgent) {
        throw new Error(`环境异常：webdriver=${webDriver} userAgent=${JSON.stringify(userAgent)}`);
      }
      if (!webglVersion.startsWith('WebGL 2')) {
        throw new Error(`WebGL 2 不可用：webglVersion=${JSON.stringify(webglVersion)}`);
      }
    },
  });

  for (const method of ['dom', 'native', 'human', 'vnc'] as const) {
    checks.push({
      name: `click_${method}`,
      run: () => {
        c.open('page');
        browserClick({ selector: '#click-target', method }, c.node);
        c.waitText('clicks:1');
      },
    });
  }

  for (const method of ['dom', 'native'] as const) {
    checks.push({
      name: `click_point_${method}`,
      run: () => {
        c.open('page');
        browserClickPoint({ x: 8, y: 8, coordinateSpace: 'viewport', method }, c.node);
        c.waitText('point:hit');
      },
    });
  }

  for (const method of ['dom', 'native', 'human'] as const) {
    checks.push({
      name: `form_${method}`,
      run: () => {
        c.open('interaction');
        browserSelectOption({ selector: '#method-choice', value: 'c', method }, c.node);
        const isNative = method !== 'dom';
        let expected = `selection:c;events=true;controlMouse=${isNative}`;
        if (isNative) expected += ';trusted=true';
        c.waitText(expected);
        const state = browserGetState(c.node);
        if (String(state.text ?? '').includes('submitter:')) {
          throw new Error('选择下拉框不应提前提交表单');
        }
        browserSubmitForm({ selector: '#method-form', method }, c.node);
        c.waitText(`submitter:${method === 'dom' ? 'none' : 'method-submit'}`);
        browserSubmitForm({ selector: '#implicit-form', method }, c.node);
        c.waitText('implicit:submitted');
        for (const pg of ['interaction', 'interaction?multiple=1']) {
          c.open(pg);
          browserSelectOption({ selector: '#list-choice', value: 'd', method }, c.node);
          c.waitText('list:selected=d');
        }
      },
    });
  }

  for (const method of ['native', 'human'] as const) {
    checks.push({
      name: `frame_scrolling_${method}`,
      run: () => {
        const origins = [c.origin];
        if (c.otherBase) origins.push(normalizeOrigin(c.otherBase));
        for (let idx = 0; idx < origins.length; idx += 1) {
          for (const placement of ['below', 'partial']) {
            c.open(`frame-scroll?placement=${placement}&cross=${idx}`);
            const scoped = { ...c.node, frameOrigin: origins[idx], frameSelector: '#frame' };
            browserClick({ selector: '#frame-target', method }, scoped);
            c.waitText(`frame:clicked;trusted=true;topScrolled=${placement === 'below'}`);
          }
        }
      },
    });
  }

  if (c.otherBase) {
    checks.push({
      name: 'fetch_json_other_origin',
      run: () => {
        for (const start of ['slow?ms=3000', 'spa']) {
          browserOpenURLNoWait(`${c.base}${start}`, c.node);
          if (start === 'spa') c.waitTitle('Fixture SPA');
          const fetched = browserFetchJSON(
            { url: `${c.otherBase}echo`, method: 'POST', body: '{}', timeoutMs: 20_000 },
            c.node,
          ) as Record<string, unknown>;
          const echo = decodeFixtureEcho(String(fetched.text ?? ''));
          if (echo.method !== 'POST') {
            throw new Error(`回显方法 = ${JSON.stringify(echo.method)}`);
          }
          const want = `${normalizeOrigin(c.otherBase)}/`;
          if (echo.referer !== want) {
            throw new Error(`站点收到的 Referer = ${JSON.stringify(echo.referer)}，应为 ${JSON.stringify(want)}`);
          }
        }
      },
    });
  }

  checks.push({
    name: 'form_fill_submit',
    run: () => {
      c.open('page');
      browserFill('#name', 'alice', c.node);
      browserFillFirst(['#missing-field', '#name'], 'bob', c.node);
      browserFillCode('123456', c.node);
      browserSelectOption({ selector: '#choice', value: 'b', method: 'native' }, c.node);
      browserSubmitForm({ selector: '#form', method: 'native' }, c.node);
      c.waitText('name=bob;code=123456;choice=b');
    },
  });

  checks.push({
    name: 'fill_focus_order',
    run: () => {
      c.open('interaction');
      browserFill('#kept-focus', 'kept', c.node);
      let threw = false;
      try {
        browserFill('#cancel-focus', 'must not arrive', c.node);
      } catch {
        threw = true;
      }
      if (!threw) throw new Error('网页取消点击聚焦时不应继续输入');
      const kept = browserGetElement('#kept-focus', c.node);
      if (!kept || kept.value !== 'kept') {
        throw new Error(`聚焦失败不应覆盖上一个输入框：${JSON.stringify(kept?.value ?? '')}`);
      }
      browserFill('#normal-fill', 'native', c.node);
      c.waitText('fill:downBeforeFocus=true;trusted=true');
    },
  });

  checks.push({
    name: 'split_code_scrolling',
    run: () => {
      c.open('interaction');
      let tooLongFailed = false;
      try {
        browserFillCode('73920188', c.node);
      } catch {
        tooLongFailed = true;
      }
      if (!tooLongFailed) throw new Error('验证码位数超过分格数量时不应截断成功');
      browserFillCode('739201', c.node);
      c.waitText('split:739201');
    },
  });

  checks.push({
    name: 'locate_only_scrolls_when_needed',
    run: () => {
      c.open('interaction');
      browserLocateElement({ selector: '#visible-target', requireClickable: true, timeoutMs: 3000 }, c.node);
      runtimeSleep(100);
      c.waitText('scroll-count:0');

      const locateWithoutMoving = (selector: string) => {
        const query = { selector, requireClickable: true, timeoutMs: 3000 };
        browserLocateElement(query, c.node);
        c.waitText('scroll-state:idle');
        const before = browserGetElement('#scroll-count', c.node);
        const first = browserLocateElement(query, c.node);
        const second = browserLocateElement(query, c.node);
        const after = browserGetElement('#scroll-count', c.node);
        if (
          first.viewportX !== second.viewportX ||
          first.viewportY !== second.viewportY ||
          before?.text !== after?.text
        ) {
          throw new Error(`${selector} 已可见，重复定位不应滚动`);
        }
      };

      for (const sel of ['#nested-target', '#axis-target', '#scaled-target', '#fixed-target', '#partial-target']) {
        locateWithoutMoving(sel);
        browserClick({ selector: sel, method: 'native' }, c.node);
        c.waitText(`${sel.slice(1)}:clicked`);
      }
    },
  });

  checks.push({
    name: 'text_and_pattern_clicks',
    run: () => {
      c.open('page');
      browserClick({ text: 'Count', method: 'native' }, c.node);
      c.waitText('clicks:1');
      browserClick({ pattern: '^Cou.t$', method: 'dom' }, c.node);
      c.waitText('clicks:2');
    },
  });

  checks.push({
    name: 'covered_click',
    run: () => {
      c.open('covered');
      let errMsg = '';
      try {
        browserClick({ selector: '#covered-target', method: 'native' }, c.node);
      } catch (err) {
        errMsg = err instanceof Error ? err.message : String(err);
      }
      if (!errMsg.includes('not clickable, covered by div (id=overlay')) {
        throw new Error(`被遮挡的点击应报告遮挡元素，实际：${errMsg}`);
      }
      browserClick({ selector: '#uncover', method: 'native' }, c.node);
      browserClick({ selector: '#covered-target', method: 'native' }, c.node);
      c.waitText('covered:clicked');
    },
  });

  checks.push({
    name: 'auto_submitting_code',
    run: () => {
      c.open('code');
      browserFillCode('654321', c.node);
      c.waitText('code=654321');
    },
  });

  checks.push({
    name: 'input_document_binding',
    run: () => {
      for (const mode of ['clear', 'first', 'batch', 'last']) {
        c.open(`input-document?mode=${mode}`);
        const value = mode === 'batch' ? 'x'.repeat(334) : 'ABCDEFG';
        let err: unknown = null;
        try {
          browserFill('#field', value, c.node);
        } catch (e) {
          err = e;
        }
        if ((err === null) !== (mode === 'last')) {
          throw new Error(`输入后导航 ${mode} 的结果不符`);
        }
        c.waitTitle('Input arrived');
        const field = browserGetElement('#field', c.node);
        if (!field || field.value !== '') {
          throw new Error(`输入后导航 ${mode} 把剩余文字发到了新文档: ${field?.value ?? ''}`);
        }
      }
    },
  });

  checks.push({
    name: 'session_page_navigation',
    run: () => {
      c.open('session-depart');
      browserClick({ selector: '#depart', method: 'dom' }, c.node);
      c.waitTitle('Input arrived');
      const before = browserGetState(c.node);
      const snapshot = browserExportWebSession(c.node);
      const after = browserGetState(c.node);
      const ss = (snapshot.sessionStorage as Record<string, Record<string, string>> | undefined)?.[c.origin];
      if (before.url !== after.url || ss?.diag_depart !== 'kept') {
        throw new Error('导出改变了页面或遗漏网页自行导航前写入的 sessionStorage');
      }
    },
  });

  checks.push({
    name: 'dom_frame_closure',
    run: () => {
      c.open('frame-close');
      c.waitText('frame:ready');
      const res = browserFramesClick({ hostname: c.host, selectors: ['#close'], method: 'dom' }, c.node);
      if (!res.clicked) {
        throw new Error('DOM 点击关闭 iframe 后未返回成功');
      }
      c.waitText('frame:closed');
    },
  });

  checks.push({
    name: 'same_document_code_replacement',
    run: () => {
      for (const early of [false, true]) {
        const page = early ? 'code-replacement?early=1' : 'code-replacement';
        const code = '654321';
        c.open(page);
        let err: unknown = null;
        try {
          browserFillCode(code, c.node);
        } catch (e) {
          err = e;
        }
        if (early && !err) throw new Error('原验证码框提前移除后不应继续填写新表单');
        if (!early && err) throw new Error(`同文档换表单后的输入校验: ${String(err)}`);
        c.waitText(`code:${early ? code.slice(0, 1) : code};trusted=true;pageState=false`);
        browserFill('#fresh', 'next', c.node);
      }
    },
  });

  checks.push({
    name: 'fill_page_formatting',
    run: () => {
      c.open('fill-values');
      browserFill('#phone', '5594949282', c.node);
      const phone = browserGetElement('#phone', c.node);
      if (!phone || phone.value !== '559-494-9282') {
        throw new Error(`电话格式化夹具未生效: value=${phone?.value ?? ''}`);
      }
      browserAppend('#prefixed-phone', '234567890', c.node);
      const prefixed = browserGetElement('#prefixed-phone', c.node);
      if (!prefixed || prefixed.value !== '+81 23 4567 890') {
        throw new Error(`追加输入未保留电话区号: value=${prefixed?.value ?? ''}`);
      }
      for (const [selector, val, formatted] of [
        ['#case', 'MixedCase', 'mixedcase'],
        ['#unicode', '中文abc', '别字abc'],
        ['#sign', '-12', '12'],
        ['#decimal', '1.2', '12'],
        ['#limited', '123456', '123'],
      ]) {
        browserFill(selector, val, c.node);
        const el = browserGetElement(selector, c.node);
        if (!el || el.value !== formatted) {
          throw new Error(`${selector} 页面格式化夹具未生效: value=${el?.value ?? ''}`);
        }
      }
      browserFill('#password', 'Secret1!', c.node);
      browserFill('#fresh', '中文🙂Ab!', c.node);
    },
  });

  checks.push({
    name: 'frame_scoped_input',
    run: () => {
      c.open('page');
      const scoped = { ...c.node, frameOrigin: c.origin, frameSelector: '#frame' };
      browserFill('#frame-name', 'inside', scoped);
      browserSelectOption({ selector: '#frame-choice', value: 'y', method: 'native' }, scoped);
      const state = browserGetState(scoped);
      if (!String(state.text ?? '').includes('frame-values:inside/y')) {
        throw new Error(`iframe 内填写与选择没有生效：${firstLineContaining(String(state.text ?? ''), 'frame-values:')}`);
      }
    },
  });

  checks.push({
    name: 'long_non_ascii_text',
    run: () => {
      c.open('page');
      const value = '中文 emoji 🙂 text '.repeat(24);
      const res = browserFill('#free-text', value, c.node);
      if (Number(res.valueLength ?? 0) !== value.length) {
        throw new Error(`长文本长度 = ${res.valueLength}，应为 ${value.length}`);
      }
    },
  });

  checks.push({
    name: 'history_back',
    run: () => {
      c.open('page');
      c.open('second');
      browserGoBack(c.node);
      c.waitTitle('Fixture Main');
    },
  });

  checks.push({
    name: 'history_back_without_wait',
    run: () => {
      c.open('delayed?ms=4000');
      c.open('second');
      browserGoBack(c.node);
      c.waitTitle('Fixture Delayed');
    },
  });

  checks.push({
    name: 'redirect_chain',
    run: () => {
      c.open('redirect?n=3');
      const state = browserGetState(c.node);
      if (state.url !== `${c.base}second`) {
        throw new Error(`重定向终点 = ${state.url}`);
      }
    },
  });

  checks.push({
    name: 'cross_origin_opener_policy',
    run: () => {
      for (const [pg, title] of [
        ['page', 'Fixture Main'],
        ['coop', 'Fixture COOP'],
        ['second', 'Fixture Second'],
      ]) {
        c.open(pg);
        c.waitTitle(title);
      }
    },
  });

  checks.push({
    name: 'leave_page_that_changes_its_url',
    run: () => {
      c.open('spa');
      const res = c.open('delayed?ms=1500');
      if (res.title !== 'Fixture Delayed') {
        throw new Error(`打开新页面返回了旧页面：URL=${String(res.url ?? '')} 标题=${String(res.title ?? '')}`);
      }
    },
  });

  checks.push({
    name: 'same_document_navigation',
    run: () => {
      c.open('page');
      browserOpenURL(`${c.base}page#part`, c.node);
      c.waitState('页内锚点', (s) => String(s.url ?? '').endsWith('#part'));
      c.open('pushed');
      c.waitState('pushState 条目', (s) => String(s.url ?? '').endsWith('pushed?step=2'));
      browserGoBack(c.node);
      c.waitState(
        '同文档后退',
        (s) => String(s.url ?? '').endsWith('/pushed') && s.title === 'Fixture Pushed',
      );
    },
  });

  checks.push({
    name: 'error_page',
    run: () => {
      c.open('status?code=404');
      c.waitText('fixture status 404');
      const unreachable = `http://${c.host}:1/`;
      let navFailed = false;
      try {
        browserOpenURL(unreachable, c.node);
      } catch {
        navFailed = true;
      }
      if (!navFailed) {
        const state = browserGetState(c.node);
        if (!state.lastNavigationError) {
          throw new Error(`连接失败没有报告导航错误：URL=${state.url}`);
        }
      }
      c.open('page');
      c.waitTitle('Fixture Main');
    },
  });

  checks.push({
    name: 'slow_page',
    run: () => {
      c.open('slow?ms=3000');
      c.waitText('slow:done');
    },
  });

  checks.push({
    name: 'open_without_wait',
    run: () => {
      browserOpenURLNoWait(`${c.base}second`, c.node);
      c.waitTitle('Fixture Second');
    },
  });

  checks.push({
    name: 'popup_follow',
    run: () => {
      c.open('page');
      const res = c.clickAndFollowWithin({ selector: '#popup', method: 'human' }, 20_000);
      if (!res.followedContext) {
        throw new Error(`点击后没有跟随到新标签页：${String(res.url ?? '')}`);
      }
      c.waitTitle('Fixture Popup');
    },
  });

  checks.push({
    name: 'dialogs',
    run: () => {
      c.open('page');
      browserClick({ selector: '#confirm', method: 'native' }, c.node);
      c.waitText('confirm:false');
      browserClick({ selector: '#arm-unload', method: 'native' }, c.node);
      c.waitText('armed');
      c.open('second');
      c.waitTitle('Fixture Second');
    },
  });

  checks.push({
    name: 'alert_and_prompt',
    run: () => {
      c.open('page');
      browserClick({ selector: '#alert', method: 'native' }, c.node);
      c.waitText('alert:closed');
      browserClick({ selector: '#prompt', method: 'native' }, c.node);
      c.waitText('prompt:null');
    },
  });

  checks.push({
    name: 'frames',
    run: () => {
      c.open('page');
      const inspect = () =>
        browserFramesInspect(
          { hostname: c.host, selectors: ['#frame-button'], maxTextLength: 500 },
          c.node,
        );
      const start = runtimeNow().unixMs;
      while (true) {
        const res = inspect() as { frames?: Array<Record<string, unknown>> };
        const matched = (res.frames ?? []).some(
          (f) => f.readable && Array.isArray(f.matchedSelectors) && f.matchedSelectors.includes('#frame-button'),
        );
        if (matched) break;
        if (runtimeNow().unixMs - start >= 15_000) {
          throw new Error('没有找到可读的 iframe');
        }
        runtimeSleep(250);
      }
      const scoped = { ...c.node, frameOrigin: c.origin, frameSelector: '#frame' };
      browserClick({ selector: '#frame-button', method: 'native' }, scoped);
      const clicked = browserFramesClick(
        { hostname: c.host, selectors: ['#frame-button-2'], method: 'native' },
        c.node,
      );
      if (!clicked.clicked) {
        throw new Error('iframe 匹配点击没有点到目标');
      }
    },
  });

  checks.push({
    name: 'cookies_storage_session',
    run: () => {
      c.clearWebSession();
      c.open('storage');
      c.waitText('storage:ready');
      browserSetCookie('diag_page', 'page-value', 3600, c.node);
      c.open('set-cookie');
      c.open('page');
      const fetched = browserFetchJSON(
        { url: `${c.base}echo`, method: 'POST', body: '{}', requireSameOrigin: true, timeoutMs: 10_000 },
        c.node,
      ) as Record<string, unknown>;
      const echo = decodeFixtureEcho(String(fetched.text ?? ''));
      for (const pair of ['diag_page=page-value', 'diag_server=http-only', 'cart[id]=42']) {
        if (!String(echo.cookie ?? '').includes(pair)) {
          throw new Error(`页面请求没有携带 ${pair}`);
        }
      }
      const pageFetchRes = browserPageFetch(
        { url: `${c.base}echo`, method: 'POST', body: 'page-fetch-body' },
        c.node,
      );
      if (Number(pageFetchRes.status ?? 0) !== 200 || !String(pageFetchRes.text ?? '').includes('page-fetch-body')) {
        throw new Error(`PageFetch 响应不符：HTTP ${String(pageFetchRes.status ?? '')}`);
      }
      browserRemoveLocalStorage(c.origin, 'diag_remove', c.node);
      const saved = browserExportWebSession(c.node);
      c.clearWebSession();
      browserImportWebSession(saved, c.node);
      const restored = browserExportWebSession(c.node);
      const ls = (restored.localStorage as Record<string, Record<string, string>> | undefined)?.[c.origin];
      if (ls?.diag_keep !== 'kept' || ls?.diag_remove !== undefined) {
        throw new Error('导入后 localStorage 状态不符');
      }
    },
  });

  checks.push({
    name: 'screenshot',
    run: () => {
      c.open('page');
      const shot = browserScreenshot(c.node) as Record<string, unknown>;
      const data = String(shot.Data ?? shot.data ?? shot.imageBase64 ?? shot.base64 ?? '');
      if (data.length < 100) {
        throw new Error('截图为空');
      }
    },
  });

  checks.push({
    name: 'network_state',
    run: () => {
      c.open('page');
      browserGetNetworkState(500, c.node);
    },
  });

  return checks;
}

function runChecks(
  checks: Array<{ name: string; run: () => void }>,
): { results: CapabilityCheckResult[]; failed: string[] } {
  const results: CapabilityCheckResult[] = [];
  const failed: string[] = [];
  for (const check of checks) {
    const started = runtimeNow().unixMs;
    try {
      check.run();
      const durationMs = runtimeNow().unixMs - started;
      appendLog('info', `能力验证 ${check.name} 通过（${durationMs}ms）。`);
      results.push({ name: check.name, passed: true, durationMs });
    } catch (err) {
      const durationMs = runtimeNow().unixMs - started;
      const msg = err instanceof Error ? err.message : String(err);
      failed.push(check.name);
      appendLog('error', `能力验证 ${check.name} 失败（${durationMs}ms）：${msg}`);
      results.push({ name: check.name, passed: false, error: msg, durationMs });
    }
  }
  return { results, failed };
}

function capabilityOutcome(results: CapabilityCheckResult[], failed: string[]): NodeOutcome {
  if (failed.length > 0) {
    return failedOutcome(
      new Error(`能力验证 ${failed.length}/${results.length} 项失败：${failed.join(', ')}`),
    );
  }
  return {
    status: 'complete',
    resultCode: 'success',
    resultMessage: `能力验证 ${results.length} 项全部通过`,
  };
}

export function executeCapabilityCheck(_req: NodeRequest): NodeOutcome {
  try {
    const node = getStoredBrowserNode();
    const checker = createCheckerContext(node);
    const { results, failed } = runChecks(buildCapabilityChecks(checker));
    try {
      const path = saveDebugArtifactJSON('browser-capability', results);
      appendLog('info', `能力验证结果:${path}`);
    } catch {
      // non-fatal artifact save
    }
    return capabilityOutcome(results, failed);
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeProtocolSessionInit(req: NodeRequest): NodeOutcome {
  try {
    clearRuntimeState();
    const proxyBinding = resolveTaskProxy(req);
    if (proxyBinding.enabled) {
      setStoredProxyBinding(proxyBinding);
      appendLog('info', `代理已准备:${proxyBindingLabel(proxyBinding)}。`);
    }
    const mode = String(asTaskObj(req).config?.webSession?.persistenceMode ?? 'temporary').trim() || 'temporary';
    setStateString(STATE_PERSISTENCE_MODE, mode);
    const initRes = controlNodesInitBrowserProtocol({
      persistenceMode: mode,
      ...(proxyBinding.enabled ? { proxy: proxyBinding } : {}),
    });
    setStoredBrowserNode(initRes.node);
    setStateString(
      STATE_PROTOCOL_SESSION_KEY,
      String(initRes.webSessionKey ?? initRes.session?.sessionId ?? 'protocol'),
    );
    if (initRes.snapshot && typeof initRes.snapshot === 'object') {
      setStateJSON(STATE_PROTOCOL_SNAPSHOT, initRes.snapshot);
    }
    return { status: 'complete' };
  } catch (err) {
    return failedOutcome(err);
  }
}

export function executeProtocolSessionCheck(_req: NodeRequest): NodeOutcome {
  try {
    const node = getStoredBrowserNode();
    const checker = createCheckerContext(node);
    const protocolKey = getStateString(STATE_PROTOCOL_SESSION_KEY).trim();
    const proxyBinding = getStoredProxyBinding();
    const baseSnapshot = getStateJSON<Record<string, unknown>>(STATE_PROTOCOL_SNAPSHOT) ?? {};

    const checkRoundTrip = () => {
      const client = openProtocolClient({
        baseUrl: checker.origin,
        ...(proxyBinding?.enabled ? { proxy: proxyBinding } : {}),
        snapshot: {
          ...baseSnapshot,
          origin: checker.origin,
          cookies: { [checker.origin]: [{ name: 'diag_protocol', value: 'from-protocol' }] },
        },
      });
      try {
        const borrowed = controlNodesBorrowBrowserForProtocol();
        const targetNode = borrowed && borrowed.id ? borrowed : node;
        browserOpenURL(`${checker.base}page`, targetNode);
        const fetched = browserFetchJSON(
          {
            url: `${checker.base}echo`,
            method: 'POST',
            body: '{}',
            requireSameOrigin: true,
            timeoutMs: 10_000,
          },
          targetNode,
        ) as Record<string, unknown>;
        const echo = decodeFixtureEcho(String(fetched.text ?? ''));
        if (!String(echo.cookie ?? '').includes('diag_protocol=from-protocol')) {
          throw new Error(`浏览器没有继承协议登录态：${String(echo.cookie ?? '')}`);
        }
        browserOpenURL(`${checker.base}set-cookie`, targetNode);
        browserSetCookie('diag_browser', 'from-browser', 3600, targetNode);

        if (protocolKey) {
          const saved = webSessionLoad(protocolKey);
          if (saved.found && saved.snapshot) {
            client.replaceWebSession(saved.snapshot);
          }
        }
        const protoResp = client.request({
          method: 'GET',
          url: `${checker.base}echo`,
        });
        const protoEcho = decodeFixtureEcho(protoResp.text());
        for (const pair of [
          'diag_protocol=from-protocol',
          'diag_browser=from-browser',
          'diag_server=http-only',
        ]) {
          if (!String(protoEcho.cookie ?? '').includes(pair)) {
            throw new Error(`协议端没有继承浏览器登录态 ${pair}：${String(protoEcho.cookie ?? '')}`);
          }
        }
      } finally {
        client.close();
      }
    };

    const checkFailedStep = () => {
      const borrowed = controlNodesBorrowBrowserForProtocol();
      const targetNode = borrowed && borrowed.id ? borrowed : node;
      browserOpenURL(`${checker.base}page`, targetNode);
      browserSetCookie('diag_failed_step', 'kept', 3600, targetNode);
      const exported = browserExportWebSession(targetNode);
      const cookiesMap = exported.cookies as Record<string, Array<{ name: string; value: string }>> | undefined;
      const found = Object.values(cookiesMap ?? {})
        .flat()
        .find((item) => item.name === 'diag_failed_step');
      if (!found || found.value !== 'kept') {
        throw new Error(`失败步骤写入的登录态没有保留：${JSON.stringify(found)}`);
      }
    };

    const { results, failed } = runChecks([
      { name: 'protocol_browser_protocol', run: checkRoundTrip },
      { name: 'failed_browser_step_hands_back', run: checkFailedStep },
    ]);
    try {
      const path = saveDebugArtifactJSON('protocol-session', results);
      appendLog('info', `能力验证结果:${path}`);
    } catch {
      // non-fatal
    }
    return capabilityOutcome(results, failed);
  } catch (err) {
    return failedOutcome(err);
  }
}
