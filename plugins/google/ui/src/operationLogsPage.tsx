import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatTime } from '../api';
import { ListPagination } from '../listPagination';
import { ThemedSelect } from '../themedSelect';
import { googleAction } from './api';
import { useOpenTaskLog } from './taskLogModal';
import type { OperationLogDoc } from './types';
import { parseOperationLogsListResponse } from './viewData';

const CANONICAL_ACTIONS = [
  'jobs/submit',
  'jobs/stop',
  'family-groups/create',
  'family-groups/refresh',
  'family-groups/protocol-create',
  'family-groups/protocol-invite',
  'family-groups/confirm-invite',
  'family-groups/queue-task',
];

function logStatusBadgeClass(status?: string): string {
  switch ((status || '').trim().toLowerCase()) {
    case 'ok':
      return 'plugin-field-badge tone-success';
    case 'warn':
    case 'warning':
      return 'plugin-field-badge tone-warning';
    case 'error':
    case 'failed':
      return 'plugin-field-badge tone-danger';
    default:
      return 'status-badge';
  }
}

export function GoogleOperationLogsPage() {
  const [items, setItems] = useState<OperationLogDoc[]>([]);
  const [serverActions, setServerActions] = useState<string[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState('');
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const skipFetchRef = useRef(false);

  const { openTaskLog, openingTaskId, logOpenError, clearLogOpenError, retryOpenTaskLog } = useOpenTaskLog();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const actionOptions = useMemo(() => {
    const set = new Set<string>(CANONICAL_ACTIONS);
    for (const action of serverActions) {
      const trimmed = action.trim();
      if (trimmed) {
        set.add(trimmed);
      }
    }
    if (actionFilter.trim()) {
      set.add(actionFilter.trim());
    }
    return [
      { value: '', label: '全部动作' },
      ...Array.from(set)
        .sort((a, b) => a.localeCompare(b))
        .map((action) => ({ value: action, label: action })),
    ];
  }, [actionFilter, serverActions]);

  const loadLogs = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    try {
      const raw = await googleAction<unknown>('operation-logs/list', {
        search: appliedSearch,
        action: actionFilter,
        page,
        pageSize,
      });
      const payload = parseOperationLogsListResponse(raw);
      if (!mountedRef.current || seq !== requestSeqRef.current) {
        return;
      }
      setItems(payload.items);
      setTotal(payload.total);
      setTotalPages(Math.max(1, payload.totalPages));
      if (payload.actions) {
        setServerActions(payload.actions);
      }
      if (payload.page >= 1 && payload.page !== page) {
        skipFetchRef.current = true;
        setPage(payload.page);
      }
      setError('');
      setHasLoaded(true);
    } catch (err) {
      if (!mountedRef.current || seq !== requestSeqRef.current) {
        return;
      }
      setError((err as Error).message || '加载操作日志失败');
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [appliedSearch, actionFilter, page, pageSize]);

  useEffect(() => {
    if (skipFetchRef.current) {
      skipFetchRef.current = false;
      return;
    }
    void loadLogs();
  }, [loadLogs]);

  return (
    <div className="account-pool-wrap compact-page-wrap">
      <section className="card account-pool-table-card">
        <div className="account-pool-toolbar">
          <form
            autoComplete="off"
            className="pool-tab-row"
            onSubmit={(event) => {
              event.preventDefault();
              clearLogOpenError();
              setPage(1);
              setAppliedSearch(searchInput);
            }}
          >
            <label className="search-pill">
              <input
                autoComplete="off"
                aria-label="搜索操作日志"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="搜索目标、摘要或任务 ID"
              />
            </label>
            <div style={{ minWidth: 200 }}>
              <ThemedSelect
                value={actionFilter}
                ariaLabel="动作筛选"
                options={actionOptions}
                onChange={(value) => {
                  clearLogOpenError();
                  setPage(1);
                  setActionFilter(value);
                }}
              />
            </div>
            <button type="submit" className="text-btn">搜索</button>
            <button
              type="button"
              className="text-btn"
              onClick={() => {
                clearLogOpenError();
                void loadLogs();
              }}
            >
              刷新
            </button>
          </form>
        </div>

        {error ? (
          <div role="alert" className="google-family-banner tone-error">
            <span>{error}</span>
            <button
              type="button"
              className="text-btn"
              onClick={() => {
                clearLogOpenError();
                void loadLogs();
              }}
            >
              重试
            </button>
          </div>
        ) : null}

        {logOpenError ? (
          <div role="alert" className="google-family-banner tone-error">
            <span>打开任务日志失败（{logOpenError.taskId}）：{logOpenError.message}</span>
            <div style={{ display: 'inline-flex', gap: 8 }}>
              <button type="button" className="text-btn" onClick={retryOpenTaskLog}>
                重试
              </button>
              <button type="button" className="text-btn danger-text-btn" onClick={clearLogOpenError}>
                关闭
              </button>
            </div>
          </div>
        ) : null}

        <div className="pool-table-shell">
          <table className="pool-table">
            <thead>
              <tr>
                <th style={{ width: 170 }}>时间</th>
                <th style={{ width: 190 }}>动作</th>
                <th style={{ width: 200 }}>目标</th>
                <th>摘要</th>
                <th style={{ width: 80 }}>状态</th>
                <th style={{ width: 120 }}>日志</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>{formatTime(item.createdAt)}</td>
                  <td><code>{item.action}</code></td>
                  <td title={item.target}>{item.target || '—'}</td>
                  <td title={item.summary}>{item.summary || '—'}</td>
                  <td>
                    <span className={logStatusBadgeClass(item.status)}>
                      {item.status || '—'}
                    </span>
                  </td>
                  <td>
                    {item.taskId ? (
                      <button
                        type="button"
                        className="text-btn"
                        disabled={openingTaskId === item.taskId}
                        onClick={() => void openTaskLog(item.taskId!, 0)}
                      >
                        {openingTaskId === item.taskId ? '打开中…' : '查看运行日志'}
                      </button>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
              {!loading && !error && hasLoaded && items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="pool-muted">暂无操作日志</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <ListPagination
          total={total}
          itemLabel="条日志"
          page={page}
          pageSize={pageSize}
          totalPages={totalPages}
          loading={loading}
          onPageChange={(nextPage) => {
            clearLogOpenError();
            setPage(nextPage);
          }}
          onPageSizeChange={(value) => {
            clearLogOpenError();
            setPage(1);
            setPageSize(value);
          }}
        />
      </section>
    </div>
  );
}
