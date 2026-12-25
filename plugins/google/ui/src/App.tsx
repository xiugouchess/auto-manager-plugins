import { useCallback, useEffect, useRef, useState } from 'react';
import { bridge, type PluginContext } from './bridge';
import { HostContext } from './context';
import { GoogleFamilyPage } from './familyPage';
import { GoogleAccountIntakePage } from './intakePage';
import { GoogleOperationLogsPage } from './operationLogsPage';
import { GoogleTeamsPage } from './teamsPage';
import { GoogleWorkbenchPage } from './workbenchPage';

const initialContext: PluginContext = { role: '', pageId: '', pluginId: 'google', moduleId: 'google' };

type AppStatus = 'loading' | 'ready' | 'error';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function resolvePageId(data: unknown): string {
  if (typeof data === 'string') {
    return data.trim();
  }
  if (isPlainObject(data) && typeof data.pageId === 'string') {
    return data.pageId.trim();
  }
  return '';
}

function normalizeContext(raw: unknown): PluginContext | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (typeof raw.pluginId !== 'string' || typeof raw.moduleId !== 'string' || typeof raw.role !== 'string') {
    return null;
  }
  return {
    role: raw.role,
    ownerScope: typeof raw.ownerScope === 'string' ? raw.ownerScope : undefined,
    username: typeof raw.username === 'string' ? raw.username : undefined,
    resinAvailable: typeof raw.resinAvailable === 'boolean' ? raw.resinAvailable : undefined,
    defaultOutboundProxy: isPlainObject(raw.defaultOutboundProxy)
      ? {
          regionLabel:
            typeof raw.defaultOutboundProxy.regionLabel === 'string'
              ? raw.defaultOutboundProxy.regionLabel
              : undefined,
          regionCode:
            typeof raw.defaultOutboundProxy.regionCode === 'string'
              ? raw.defaultOutboundProxy.regionCode
              : undefined,
          available:
            typeof raw.defaultOutboundProxy.available === 'boolean'
              ? raw.defaultOutboundProxy.available
              : undefined,
          applyToAdminWhenProxyOff:
            typeof raw.defaultOutboundProxy.applyToAdminWhenProxyOff === 'boolean'
              ? raw.defaultOutboundProxy.applyToAdminWhenProxyOff
              : undefined,
        }
      : undefined,
    pageId: typeof raw.pageId === 'string' ? raw.pageId.trim() : '',
    pluginId: raw.pluginId,
    moduleId: raw.moduleId,
    themeTokens: isPlainObject(raw.themeTokens)
      ? (raw.themeTokens as PluginContext['themeTokens'])
      : undefined,
  };
}

export function App() {
  const [context, setContext] = useState<PluginContext>(initialContext);
  const [status, setStatus] = useState<AppStatus>('loading');
  const [loadError, setLoadError] = useState('');
  const latestPageId = useRef('');
  const contextSeqRef = useRef(0);
  const aliveRef = useRef(true);
  const originalThemeVarsRef = useRef<Map<string, string>>(new Map());

  const restoreThemeVar = useCallback((variable: string, original: string) => {
    const style = document.documentElement.style;
    if (original) {
      style.setProperty(variable, original);
    } else {
      style.removeProperty(variable);
    }
  }, []);

  const applyTheme = useCallback(
    (tokens: PluginContext['themeTokens'] = {}) => {
      const style = document.documentElement.style;
      const originals = originalThemeVarsRef.current;
      const nextVars = new Set<string>();

      for (const [key, value] of Object.entries(tokens || {})) {
        if (value === undefined || value === null || String(value).trim() === '') {
          continue;
        }
        const variable = key.startsWith('--') ? key : '--' + key;
        nextVars.add(variable);
        if (!originals.has(variable)) {
          originals.set(variable, style.getPropertyValue(variable));
        }
        style.setProperty(variable, String(value));
      }

      for (const [variable, original] of Array.from(originals.entries())) {
        if (!nextVars.has(variable)) {
          restoreThemeVar(variable, original);
          originals.delete(variable);
        }
      }
    },
    [restoreThemeVar],
  );

  const restoreAllThemeVars = useCallback(() => {
    const originals = originalThemeVarsRef.current;
    for (const [variable, original] of originals.entries()) {
      restoreThemeVar(variable, original);
    }
    originals.clear();
  }, [restoreThemeVar]);

  const loadContext = useCallback(async () => {
    const seq = ++contextSeqRef.current;
    setStatus('loading');
    setLoadError('');
    try {
      const raw = await bridge.getContext();
      if (!aliveRef.current || seq !== contextSeqRef.current) {
        return;
      }
      const next = normalizeContext(raw);
      if (!next) {
        throw new Error('宿主上下文格式无效');
      }
      setContext((current) => ({
        ...next,
        pageId: latestPageId.current || next.pageId || current.pageId,
      }));
      applyTheme(next.themeTokens);
      setStatus('ready');
    } catch (err) {
      if (!aliveRef.current || seq !== contextSeqRef.current) {
        return;
      }
      setLoadError((err as Error).message || '加载宿主上下文失败');
      setStatus('error');
    }
  }, [applyTheme]);

  useEffect(() => {
    aliveRef.current = true;
    const unsubscribe = bridge.onEvent((event, data) => {
      if (event === 'contextChanged') {
        const next = normalizeContext(data);
        if (!next) {
          return;
        }
        contextSeqRef.current += 1;
        if (aliveRef.current) {
          setContext((current) => ({
            ...next,
            pageId: latestPageId.current || current.pageId || next.pageId,
          }));
          applyTheme(next.themeTokens);
          setLoadError('');
          setStatus('ready');
        }
      } else if (event === 'pageChanged') {
        const pageId = resolvePageId(data);
        if (!pageId) {
          return;
        }
        latestPageId.current = pageId;
        if (aliveRef.current) {
          setContext((current) => ({ ...current, pageId }));
        }
      }
    });
    void loadContext();
    return () => {
      aliveRef.current = false;
      unsubscribe();
      restoreAllThemeVars();
    };
  }, [applyTheme, loadContext, restoreAllThemeVars]);

  const identityKey = [
    context.pluginId,
    context.moduleId,
    context.ownerScope || '',
    context.username || '',
    context.role || '',
  ].join('\0');

  let page;
  if (status === 'error') {
    page = (
      <div className="page-loading" role="alert">
        <p>{loadError || '加载工作台上下文失败'}</p>
        <button type="button" className="pill-btn brand-pill-btn" onClick={() => void loadContext()}>
          重试
        </button>
      </div>
    );
  } else if (status === 'loading') {
    page = <div className="page-loading">正在载入工作台…</div>;
  } else {
    switch (context.pageId) {
      case 'workbench':
        page = <GoogleWorkbenchPage key={identityKey} />;
        break;
      case 'intake':
      case 'account-intake':
        page = <GoogleAccountIntakePage key={identityKey} />;
        break;
      case 'family':
      case 'families':
      case 'family-groups':
        page = <GoogleFamilyPage key={identityKey} />;
        break;
      case 'teams':
      case 'workspace-teams':
        page = <GoogleTeamsPage key={identityKey} />;
        break;
      case 'logs':
      case 'operation-logs':
      case 'operationLogs':
        page = <GoogleOperationLogsPage key={identityKey} />;
        break;
      case '':
        page = <div className="page-loading">正在载入工作台…</div>;
        break;
      default:
        page = (
          <div className="page-loading" role="alert">
            不支持的工作台页面：{context.pageId}
          </div>
        );
    }
  }

  const isSlotted = context.pageId === 'workbench';
  return (
    <HostContext.Provider value={context}>
      <main className={`plugin-page ${isSlotted ? 'is-slotted' : 'is-standalone'}`}>{page}</main>
    </HostContext.Provider>
  );
}
