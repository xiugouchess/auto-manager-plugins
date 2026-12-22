import { useEffect, useRef, useState } from 'react';
import { bridge, type PluginContext } from './bridge';
import { HostContext } from './context';
import { GoogleFamilyPage } from './familyPage';
import { GoogleAccountIntakePage } from './intakePage';
import { GoogleOperationLogsPage } from './operationLogsPage';
import { GoogleTeamsPage } from './teamsPage';
import { GoogleWorkbenchPage } from './workbenchPage';

const initialContext: PluginContext = { role: '', pageId: '', pluginId: 'google', moduleId: 'google' };

function applyTheme(tokens: PluginContext['themeTokens'] = {}) {
  for (const [key, value] of Object.entries(tokens)) {
    const variable = key.startsWith('--') ? key : '--' + key;
    document.documentElement.style.setProperty(variable, String(value));
  }
}

function resolvePageId(data: unknown): string {
  if (typeof data === 'string') return data;
  if (data && typeof data === 'object' && 'pageId' in data && typeof data.pageId === 'string') return data.pageId;
  throw new Error('Invalid pageChanged event');
}

export function App() {
  const [context, setContext] = useState(initialContext);
  const latestPageId = useRef('');
  useEffect(() => {
    let alive = true;
    const unsubscribe = bridge.onEvent((event, data) => {
      if (event === 'contextChanged') {
        const next = data as PluginContext;
        if (alive) setContext((current) => ({ ...next, pageId: latestPageId.current || current.pageId || next.pageId }));
        applyTheme(next.themeTokens);
      }
      if (event === 'pageChanged') {
        const pageId = resolvePageId(data);
        latestPageId.current = pageId;
        if (alive) setContext((current) => ({ ...current, pageId }));
      }
    });
    void bridge.getContext().then((next) => {
      if (alive) setContext((current) => ({ ...next, pageId: latestPageId.current || next.pageId || current.pageId }));
      applyTheme(next.themeTokens);
    });
    return () => { alive = false; unsubscribe(); };
  }, []);

  let page;
  switch (context.pageId) {
    case 'workbench': page = <GoogleWorkbenchPage />; break;
    case 'intake':
    case 'account-intake': page = <GoogleAccountIntakePage />; break;
    case 'family':
    case 'families':
    case 'family-groups': page = <GoogleFamilyPage />; break;
    case 'teams':
    case 'workspace-teams': page = <GoogleTeamsPage />; break;
    case 'logs':
    case 'operation-logs':
    case 'operationLogs': page = <GoogleOperationLogsPage />; break;
    default: page = <div className="page-loading">正在载入工作台…</div>;
  }
  const isSlotted = context.pageId === 'workbench';
  return (
    <HostContext.Provider value={context}>
      <main className={`plugin-page ${isSlotted ? 'is-slotted' : 'is-standalone'}`}>{page}</main>
    </HostContext.Provider>
  );
}
