import { useCallback, useEffect, useState } from 'react';
import { formatTime } from '../api';
import { ListPagination } from '../listPagination';
import { ThemedSelect } from '../themedSelect';
import { googleAction } from './api';
import { TaskLogModal } from './taskLogModal';
import type { OperationLogDoc, OperationLogListResponse } from './types';

const ACTION_FILTER_OPTIONS = [
  { value: '', label: '全部动作' },
  { value: 'jobs/submit', label: 'jobs/submit' },
  { value: 'jobs/stop', label: 'jobs/stop' },
  { value: 'family-groups/create', label: 'family-groups/create' },
  { value: 'family-groups/refresh', label: 'family-groups/refresh' },
  { value: 'family-groups/protocol-create', label: 'family-groups/protocol-create' },
  { value: 'family-groups/protocol-invite', label: 'family-groups/protocol-invite' },
  { value: 'family-groups/confirm-invite', label: 'family-groups/confirm-invite' },
  { value: 'family-groups/queue-task', label: 'family-groups/queue-task' },
];

export function GoogleOperationLogsPage() {
  const [items, setItems] = useState<OperationLogDoc[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [logTarget, setLogTarget] = useState<OperationLogDoc | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const payload = await googleAction<OperationLogListResponse>('operation-logs/list', {
        search: appliedSearch,
        action: actionFilter,
        page,
        pageSize,
      });
      setItems(payload.items || []);
      setTotal(payload.total || 0);
      setTotalPages(payload.totalPages || 1);
      setError('');
    } catch (err) {
      setError((err as Error).message || '加载操作日志失败');
    } finally {
      setLoading(false);
    }
  }, [appliedSearch, actionFilter, page, pageSize]);

  useEffect(() => {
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
                options={ACTION_FILTER_OPTIONS}
                onChange={(value) => {
                  setPage(1);
                  setActionFilter(value);
                }}
              />
            </div>
            <button type="submit" className="text-btn">搜索</button>
            <button type="button" className="text-btn" onClick={() => void loadLogs()}>刷新</button>
          </form>
        </div>

        {error ? <p role="alert" className="pool-muted">{error}</p> : null}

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
                    <span className={`status-badge ${item.status === 'ok' ? 'approved' : 'error'}`}>
                      {item.status}
                    </span>
                  </td>
                  <td>
                    {item.taskId ? (
                      <button type="button" className="text-btn" onClick={() => setLogTarget(item)}>
                        查看运行日志
                      </button>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
              {!loading && items.length === 0 ? (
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
          onPageChange={setPage}
          onPageSizeChange={(value) => {
            setPage(1);
            setPageSize(value);
          }}
        />
      </section>

      {logTarget?.taskId ? (
        <TaskLogModal
          taskId={logTarget.taskId}
          initialSessionId={logTarget.sessionId}
          title={`关联任务日志 · ${logTarget.target || logTarget.taskId}`}
          onClose={() => setLogTarget(null)}
        />
      ) : null}
    </div>
  );
}
