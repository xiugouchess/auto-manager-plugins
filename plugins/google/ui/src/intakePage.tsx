import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { formatTime } from '../api';
import { ModalTitleBar } from '../modalTitleBar';
import { notify } from '../notifications';
import { ThemedSelect } from '../themedSelect';
import { googleAction } from './api';

export type IntakePushRecord = {
  email: string;
  status?: string;
  requestId?: string;
  jobId?: string;
  pushId?: string;
  proxyId?: string;
  lastError?: string;
  updatedAt?: number;
  assigned?: boolean;
};

export type IntakeSiteAccount = {
  id: string;
  name: string;
  username: string;
  enabled: boolean;
  hasSession?: boolean;
  status?: string;
  lastError?: string;
  lastCheckAt?: number;
  lastGap?: number;
  lastInflightUsed?: number;
  lastInflightLimit?: number;
  lastSummary?: string;
  boundTotal?: number;
  pushedTotal?: number;
  unpushedTotal?: number;
  pushCounts?: Partial<Record<'pending' | 'queued' | 'pushed' | 'failed', number>>;
  pendingPushes?: Array<{ email: string; requestId?: string; jobId?: string; lastError?: string; updatedAt?: number }>;
  pushes?: IntakePushRecord[];
};

export type IntakeProxy = {
  id: string;
  name?: string;
  protocol: 'socks5' | 'http';
  host: string;
  port: number;
  endpoint: string;
  username?: string;
  hasPassword?: boolean;
  enabled: boolean;
  status?: 'available' | 'occupied';
  statusReason?: string;
  boundEmails?: string[];
  createdAt?: number;
  updatedAt?: number;
};

export type IntakeState = {
  running?: boolean;
  autoPollEnabled?: boolean;
  lastRunAt?: number;
  lastTickAt?: number;
  lastSummary?: string;
  lastError?: string;
};

type IntakeEditor = { kind: 'create' } | { kind: 'edit'; site: IntakeSiteAccount };
type ProxyEditor =
  | { kind: 'create' }
  | { kind: 'edit'; proxy: IntakeProxy }
  | { kind: 'batch' };

const PROXY_PROTOCOL_OPTIONS = [
  { value: 'socks5', label: 'SOCKS5' },
  { value: 'http', label: 'HTTP' },
];

const PROXY_STATUS_OPTIONS = [
  { value: 'available', label: '可用' },
  { value: 'occupied', label: '已占用' },
];

function intakeProxyStatusMeta(proxy: IntakeProxy): { label: string; className: string } {
  if (!proxy.enabled) {
    return { label: '停用', className: 'status-badge' };
  }
  if ((proxy.status || '').toLowerCase() === 'occupied') {
    return { label: '已占用', className: 'plugin-field-badge tone-warning' };
  }
  return { label: '可用', className: 'plugin-field-badge tone-success' };
}

export function intakeStatusLabel(status?: string): string {
  switch ((status || '').toLowerCase()) {
    case 'ready':
    case 'ok':
    case 'online':
      return '登录正常';
    case 'cookie_expired':
    case 'cookie_invalid':
      return 'Cookie 失效';
    case 'blocked_challenge':
      return '等待人机验证';
    case 'error':
      return '巡检异常';
    default:
      return status === 'unchecked' || !status ? '未检查' : status;
  }
}

function intakeStatusClass(status?: string): string {
  switch ((status || '').toLowerCase()) {
    case 'ready':
    case 'ok':
    case 'online':
      return 'plugin-field-badge tone-success';
    case 'blocked_challenge':
      return 'plugin-field-badge tone-warning';
    case 'cookie_expired':
    case 'cookie_invalid':
    case 'error':
      return 'plugin-field-badge tone-danger';
    default:
      return 'status-badge';
  }
}

function intakePushStatusMeta(status?: string): { label: string; className: string } {
  switch ((status || '').toLowerCase()) {
    case 'pushed':
      return { label: '已上号', className: 'plugin-field-badge tone-success' };
    case 'queued':
      return { label: '上号中', className: 'plugin-field-badge tone-info' };
    case 'pending':
      return { label: '待确认', className: 'plugin-field-badge tone-warning' };
    case 'failed':
    case 'skipped_no_rt':
      return { label: '失败', className: 'plugin-field-badge tone-danger' };
    default:
      return { label: '待上号', className: 'status-badge' };
  }
}

export function GoogleAccountIntakePage() {
  const [items, setItems] = useState<IntakeSiteAccount[]>([]);
  const [proxies, setProxies] = useState<IntakeProxy[]>([]);
  const [state, setState] = useState<IntakeState>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [runBusy, setRunBusy] = useState(false);
  const [autoPollSaving, setAutoPollSaving] = useState(false);

  const [editor, setEditor] = useState<IntakeEditor | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<IntakeSiteAccount | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [editorError, setEditorError] = useState('');

  const [proxyEditor, setProxyEditor] = useState<ProxyEditor | null>(null);
  const [proxyDeleteTarget, setProxyDeleteTarget] = useState<IntakeProxy | null>(null);
  const [proxySaving, setProxySaving] = useState(false);
  const [proxyDeleting, setProxyDeleting] = useState(false);
  const [proxyName, setProxyName] = useState('');
  const [proxyProtocol, setProxyProtocol] = useState<'socks5' | 'http'>('socks5');
  const [proxyHost, setProxyHost] = useState('');
  const [proxyPort, setProxyPort] = useState('');
  const [proxyUsername, setProxyUsername] = useState('');
  const [proxyPassword, setProxyPassword] = useState('');
  const [proxyLine, setProxyLine] = useState('');
  const [proxyLines, setProxyLines] = useState('');
  const [proxyEnabled, setProxyEnabled] = useState(true);
  const [proxyStatus, setProxyStatus] = useState<'available' | 'occupied'>('available');
  const [proxyStatusBusyId, setProxyStatusBusyId] = useState('');
  const [proxyError, setProxyError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const [sitePayload, proxyPayload] = await Promise.all([
        googleAction<{ items?: IntakeSiteAccount[]; state?: IntakeState }>('account-intake/sites/list', {}),
        googleAction<{ items?: IntakeProxy[] }>('account-intake/proxies/list', {}),
      ]);
      setItems(sitePayload.items || []);
      setState(sitePayload.state || {});
      setProxies(proxyPayload.items || []);
      setLoadError('');
    } catch (err) {
      setLoadError((err as Error).message || '加载上号管理数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const openCreate = () => {
    setName('');
    setUsername('');
    setPassword('');
    setEnabled(true);
    setEditorError('');
    setEditor({ kind: 'create' });
  };

  const openEdit = (site: IntakeSiteAccount) => {
    setName(site.name || '');
    setUsername(site.username || '');
    setPassword('');
    setEnabled(Boolean(site.enabled));
    setEditorError('');
    setEditor({ kind: 'edit', site });
  };

  const openProxyCreate = () => {
    setProxyName('');
    setProxyProtocol('socks5');
    setProxyHost('');
    setProxyPort('');
    setProxyUsername('');
    setProxyPassword('');
    setProxyLine('');
    setProxyEnabled(true);
    setProxyStatus('available');
    setProxyError('');
    setProxyEditor({ kind: 'create' });
  };

  const openProxyEdit = (proxy: IntakeProxy) => {
    setProxyName(proxy.name || '');
    setProxyProtocol(proxy.protocol === 'http' ? 'http' : 'socks5');
    setProxyHost(proxy.host || '');
    setProxyPort(proxy.port ? String(proxy.port) : '');
    setProxyUsername(proxy.username || '');
    setProxyPassword('');
    setProxyLine('');
    setProxyEnabled(Boolean(proxy.enabled));
    setProxyStatus(proxy.status === 'occupied' ? 'occupied' : 'available');
    setProxyError('');
    setProxyEditor({ kind: 'edit', proxy });
  };

  const openProxyBatch = () => {
    setProxyProtocol('socks5');
    setProxyLines('');
    setProxyEnabled(true);
    setProxyError('');
    setProxyEditor({ kind: 'batch' });
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!editor) {
      return;
    }
    if (!username.trim()) {
      setEditorError('请输入站点用户名');
      return;
    }
    if (editor.kind === 'create' && !password) {
      setEditorError('请输入站点口令');
      return;
    }
    setSaving(true);
    setEditorError('');
    try {
      const payload: Record<string, unknown> = {
        id: editor.kind === 'edit' ? editor.site.id : '',
        name: name.trim(),
        username: username.trim(),
        enabled,
      };
      if (password) {
        payload.password = password;
      }
      const result = await googleAction<{ item: IntakeSiteAccount; loginError?: string }>('account-intake/sites/save', payload);
      setEditor(null);
      setPassword('');
      if (result.loginError) {
        notify.error(`站点账号已保存，但登录未完成：${result.loginError}`);
      } else {
        notify.success(editor.kind === 'create' ? '站点账号已添加并登录' : '站点账号已保存并登录');
      }
      await refresh();
    } catch (err) {
      setEditorError((err as Error).message || '保存站点账号失败');
    } finally {
      setSaving(false);
    }
  };

  const handleProxySave = async (event: FormEvent) => {
    event.preventDefault();
    if (!proxyEditor) {
      return;
    }
    setProxySaving(true);
    setProxyError('');
    try {
      if (proxyEditor.kind === 'batch') {
        if (!proxyLines.trim()) {
          setProxyError('请输入至少一条代理');
          setProxySaving(false);
          return;
        }
        const res = await googleAction<{ created?: number; updated?: number }>('account-intake/proxies/save', {
          protocol: proxyProtocol,
          lines: proxyLines,
          enabled: proxyEnabled,
        });
        notify.success(`代理导入完成：新增 ${res.created || 0}，更新 ${res.updated || 0}`);
        setProxyEditor(null);
        await refresh();
        return;
      }

      const payload: Record<string, unknown> = {
        id: proxyEditor.kind === 'edit' ? proxyEditor.proxy.id : '',
        name: proxyName.trim(),
        protocol: proxyProtocol,
        enabled: proxyEnabled,
        status: proxyStatus,
      };
      if (proxyLine.trim()) {
        payload.line = proxyLine.trim();
      } else {
        const portNum = Number(proxyPort.trim());
        if (!proxyHost.trim() || !Number.isInteger(portNum) || portNum <= 0 || portNum > 65535) {
          setProxyError('请填写有效的主机和端口，或直接粘贴代理行');
          setProxySaving(false);
          return;
        }
        payload.host = proxyHost.trim();
        payload.port = portNum;
        payload.username = proxyUsername.trim();
        if (proxyPassword) {
          payload.password = proxyPassword;
        }
      }
      await googleAction('account-intake/proxies/save', payload);
      notify.success(proxyEditor.kind === 'create' ? '代理已添加' : '代理已更新');
      setProxyEditor(null);
      await refresh();
    } catch (err) {
      setProxyError((err as Error).message || '保存代理失败');
    } finally {
      setProxySaving(false);
    }
  };

  const handleProxyDelete = async () => {
    if (!proxyDeleteTarget) {
      return;
    }
    setProxyDeleting(true);
    try {
      await googleAction('account-intake/proxies/delete', { id: proxyDeleteTarget.id });
      notify.success('代理已删除');
      setProxyDeleteTarget(null);
      await refresh();
    } catch (err) {
      notify.error((err as Error).message || '删除代理失败');
    } finally {
      setProxyDeleting(false);
    }
  };

  const handleProxyStatusToggle = async (proxy: IntakeProxy) => {
    const nextStatus = proxy.status === 'occupied' ? 'available' : 'occupied';
    setProxyStatusBusyId(proxy.id);
    try {
      await googleAction('account-intake/proxies/status', { id: proxy.id, status: nextStatus });
      notify.success(nextStatus === 'occupied' ? '代理已标记为已占用' : '代理已设为可用');
      await refresh();
    } catch (err) {
      notify.error((err as Error).message || '更新代理状态失败');
    } finally {
      setProxyStatusBusyId('');
    }
  };

  const proxyCounts = useMemo(() => {
    let available = 0;
    let occupied = 0;
    for (const proxy of proxies) {
      if (!proxy.enabled) {
        continue;
      }
      if (proxy.status === 'occupied') {
        occupied++;
      } else {
        available++;
      }
    }
    return { available, occupied };
  }, [proxies]);

  const handleCheck = async (site: IntakeSiteAccount) => {
    setBusyId(site.id);
    try {
      const result = await googleAction<{ item?: IntakeSiteAccount; message?: string }>('account-intake/sites/check', { id: site.id });
      notify.success(result.message || `已检查 ${site.name || site.username}`);
      await refresh();
    } catch (err) {
      notify.error((err as Error).message || '检查站点账号失败');
      await refresh();
    } finally {
      setBusyId('');
    }
  };

  const handleRun = async () => {
    setRunBusy(true);
    try {
      await googleAction('account-intake/run', {});
      notify.success('已执行一次上号巡检');
      await refresh();
    } catch (err) {
      notify.error((err as Error).message || '执行上号巡检失败');
    } finally {
      setRunBusy(false);
    }
  };

  const handleAutoPollChange = async (autoPollEnabled: boolean) => {
    setAutoPollSaving(true);
    try {
      const result = await googleAction<{ state: IntakeState }>('account-intake/auto-poll/save', { enabled: autoPollEnabled });
      setState(result.state);
      notify.success(autoPollEnabled ? '已开启 5 秒自动轮询' : '已关闭自动轮询');
      await refresh();
    } catch (err) {
      notify.error((err as Error).message || '保存自动轮询设置失败');
    } finally {
      setAutoPollSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) {
      return;
    }
    setDeleting(true);
    try {
      await googleAction('account-intake/sites/delete', { id: deleteTarget.id });
      notify.success('站点账号已删除');
      setDeleteTarget(null);
      await refresh();
    } catch (err) {
      notify.error((err as Error).message || '删除站点账号失败');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="account-pool-wrap compact-page-wrap">
      <section className="card account-pool-table-card" style={{ flex: '1 1 0', minHeight: 0 }}>
        <div className="account-pool-toolbar">
          <div className="pool-toolbar-row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <h3>上号管理</h3>
            <div className="pool-action-buttons" style={{ marginLeft: 'auto', gap: 10, alignItems: 'center' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <input
                  type="checkbox"
                  checked={Boolean(state.autoPollEnabled)}
                  disabled={loading || autoPollSaving}
                  onChange={(event) => void handleAutoPollChange(event.target.checked)}
                />
                <span>{autoPollSaving ? '保存中…' : '5 秒自动轮询'}</span>
              </label>
              <button type="button" className="pill-btn ghost-pill-btn" disabled={runBusy} onClick={() => void handleRun()}>
                {runBusy ? '巡检中…' : '立即巡检'}
              </button>
              <button type="button" className="pill-btn brand-pill-btn" onClick={openCreate}>
                + 添加站点账号
              </button>
            </div>
          </div>
          <p className="pool-muted" style={{ marginBottom: 0 }}>
            巡检：{state.running ? '当前运行中' : !state.autoPollEnabled ? '自动轮询已关闭' : '等待下一轮'}
            {state.lastRunAt ? ` · 上次运行 ${formatTime(state.lastRunAt)}` : ''}
            {state.lastSummary ? ` · ${state.lastSummary}` : ''}
            {state.lastError ? ` · ${state.lastError}` : ''}
          </p>
        </div>

        {loadError ? <p role="alert" className="pool-muted">{loadError}</p> : null}

        <div className="pool-table-shell">
          <table className="pool-table">
            <thead>
              <tr>
                <th style={{ minWidth: 170 }}>站点账号</th>
                <th style={{ width: 150 }}>用户名</th>
                <th style={{ width: 115 }}>状态</th>
                <th style={{ width: 145 }}>巡检时间</th>
                <th style={{ width: 190 }}>最近缺口 / 槽位</th>
                <th style={{ minWidth: 160 }}>最近结果</th>
                <th style={{ width: 245 }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {items.map((site) => (
                <tr key={site.id}>
                  <td>
                    <strong>{site.name || '未命名站点账号'}</strong>
                    <div className="pool-muted" style={{ marginTop: 3 }}>agy.bykey.ai</div>
                  </td>
                  <td>{site.username}</td>
                  <td>
                    <span className={intakeStatusClass(site.status)}>{intakeStatusLabel(site.status)}</span>
                    {!site.enabled ? <span className="status-badge" style={{ marginLeft: 5 }}>停用</span> : null}
                  </td>
                  <td>{site.lastCheckAt ? formatTime(site.lastCheckAt) : '—'}</td>
                  <td>
                    {typeof site.lastGap === 'number' ? (
                      <span className={site.lastGap > 0 ? 'plugin-field-badge tone-success' : 'status-badge'}>
                        缺口 {site.lastGap}
                      </span>
                    ) : '—'}
                    {typeof site.lastInflightLimit === 'number' && site.lastInflightLimit > 0 ? (
                      <span className="pool-muted" style={{ marginLeft: 6 }}>
                        槽位 {site.lastInflightUsed || 0}/{site.lastInflightLimit}
                      </span>
                    ) : null}
                  </td>
                  <td title={site.lastError || ''}>
                    {site.lastError ? <span style={{ color: '#b42334' }}>{site.lastError}</span> : site.lastSummary || '—'}
                    {site.pushCounts ? (
                      <div className="pool-muted" style={{ marginTop: 4 }}>
                        已上号 {site.pushCounts.pushed || 0} · 处理中 {site.pushCounts.queued || 0} · 待确认 {site.pushCounts.pending || 0} · 失败 {site.pushCounts.failed || 0}
                      </div>
                    ) : null}
                    {site.pushes?.length ? (
                      <details style={{ marginTop: 5 }}>
                        <summary>账号状态（{site.pushes.length}）</summary>
                        {site.pushes.map((push) => {
                          const meta = intakePushStatusMeta(push.status);
                          return (
                            <div key={`${site.id}:${push.email}`} className="pool-muted" style={{ marginTop: 4 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <span>{push.email}</span>
                                <span className={meta.className}>{meta.label}</span>
                              </div>
                              {push.lastError ? <div style={{ color: '#b42334' }}>{push.lastError}</div> : null}
                            </div>
                          );
                        })}
                      </details>
                    ) : null}
                  </td>
                  <td>
                    <div className="pool-action-buttons" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="text-btn"
                        disabled={busyId === site.id}
                        title="登录并检查缺口"
                        onClick={() => void handleCheck(site)}
                      >
                        {busyId === site.id ? '检查中…' : '登录检查'}
                      </button>
                      <button type="button" className="text-btn" onClick={() => openEdit(site)}>编辑</button>
                      <button type="button" className="text-btn danger-text-btn" onClick={() => setDeleteTarget(site)}>删除</button>
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="pool-muted">暂无站点账号</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card account-pool-table-card" style={{ flex: '1 1 0', minHeight: 0 }}>
        <div className="account-pool-toolbar">
          <div className="pool-toolbar-row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <h3>代理池配置</h3>
            <span className="status-badge">{proxies.length} 条</span>
            <span className="plugin-field-badge tone-success">可用 {proxyCounts.available}</span>
            <span className="plugin-field-badge tone-warning">已占用 {proxyCounts.occupied}</span>
            <div className="pool-action-buttons" style={{ marginLeft: 'auto', gap: 8, alignItems: 'center' }}>
              <button type="button" className="pill-btn ghost-pill-btn" onClick={openProxyBatch}>
                + 批量导入代理
              </button>
              <button type="button" className="pill-btn brand-pill-btn" onClick={openProxyCreate}>
                + 添加代理
              </button>
            </div>
          </div>
        </div>

        <div className="pool-table-shell">
          <table className="pool-table">
            <thead>
              <tr>
                <th style={{ minWidth: 140 }}>名称</th>
                <th style={{ width: 95 }}>协议</th>
                <th style={{ width: 190 }}>地址</th>
                <th style={{ width: 150 }}>认证用户</th>
                <th style={{ minWidth: 200 }}>绑定账号</th>
                <th style={{ width: 120 }}>状态</th>
                <th style={{ width: 200 }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {proxies.map((proxy) => {
                const statusMeta = intakeProxyStatusMeta(proxy);
                const isOccupied = proxy.status === 'occupied';
                return (
                  <tr key={proxy.id}>
                    <td><strong>{proxy.name || proxy.endpoint}</strong></td>
                    <td>
                      <span className="status-badge">{(proxy.protocol || 'socks5').toUpperCase()}</span>
                    </td>
                    <td>{proxy.endpoint}</td>
                    <td>{proxy.username || '—'}</td>
                    <td>
                      {proxy.boundEmails && proxy.boundEmails.length > 0 ? (
                        <span>{proxy.boundEmails.join(', ')}</span>
                      ) : (
                        <span className="pool-muted">未绑定</span>
                      )}
                    </td>
                    <td title={proxy.statusReason || ''}>
                      <span className={statusMeta.className}>{statusMeta.label}</span>
                      {proxy.statusReason ? (
                        <div className="pool-muted" style={{ marginTop: 3, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {proxy.statusReason}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <div className="pool-action-buttons" style={{ gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="text-btn"
                          disabled={proxyStatusBusyId === proxy.id}
                          onClick={() => void handleProxyStatusToggle(proxy)}
                        >
                          {isOccupied ? '设为可用' : '标已占用'}
                        </button>
                        <button type="button" className="text-btn" onClick={() => openProxyEdit(proxy)}>编辑</button>
                        <button type="button" className="text-btn danger-text-btn" onClick={() => setProxyDeleteTarget(proxy)}>删除</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!loading && proxies.length === 0 ? (
                <tr>
                  <td colSpan={7} className="pool-muted">暂无上号代理</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      {editor ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setEditor(null)}>
          <form
            className="pool-modal pool-modal-compact"
            role="dialog"
            aria-modal="true"
            autoComplete="off"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => void handleSave(event)}
          >
            <ModalTitleBar title={editor.kind === 'create' ? '添加站点账号' : '编辑站点账号'} onClose={() => setEditor(null)} />
            {editorError ? <div role="alert" className="google-family-banner tone-error">{editorError}</div> : null}
            <label className="task-form-field">
              <span>名称</span>
              <input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：主站点账号" autoComplete="off" />
            </label>
            <label className="task-form-field">
              <span>站点</span>
              <input value="agy.bykey.ai（量序·氢）" disabled />
            </label>
            <label className="task-form-field">
              <span>用户名</span>
              <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="off" required />
            </label>
            <label className="task-form-field">
              <span>口令</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={editor.kind === 'edit' ? '留空沿用已保存口令' : ''}
                autoComplete="new-password"
                required={editor.kind === 'create'}
              />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
              <span>启用此站点账号</span>
            </label>
            <div className="modal-actions">
              <button type="button" onClick={() => setEditor(null)} disabled={saving}>取消</button>
              <button type="submit" className="modal-primary-btn" disabled={saving}>{saving ? '检查登录中…' : '保存并检查登录'}</button>
            </div>
          </form>
        </div>
      ) : null}

      {proxyEditor ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setProxyEditor(null)}>
          <form
            className="pool-modal pool-modal-compact"
            role="dialog"
            aria-modal="true"
            autoComplete="off"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => void handleProxySave(event)}
          >
            <ModalTitleBar
              title={
                proxyEditor.kind === 'batch'
                  ? '批量导入上号代理'
                  : proxyEditor.kind === 'create'
                    ? '添加上号代理'
                    : '编辑上号代理'
              }
              onClose={() => setProxyEditor(null)}
            />
            {proxyError ? <div role="alert" className="google-family-banner tone-error">{proxyError}</div> : null}

            <label className="task-form-field">
              <span>{proxyEditor.kind === 'batch' ? '默认协议' : '协议'}</span>
              <ThemedSelect
                value={proxyProtocol}
                options={PROXY_PROTOCOL_OPTIONS}
                onChange={(value) => setProxyProtocol(value === 'http' ? 'http' : 'socks5')}
              />
            </label>

            {proxyEditor.kind === 'batch' ? (
              <label className="task-form-field">
                <span>代理列表（每行一条）</span>
                <textarea
                  rows={7}
                  value={proxyLines}
                  onChange={(event) => setProxyLines(event.target.value)}
                  placeholder={'socks5://user:pass@host:port\nhttp://user:pass@host:port\nhost:port:user:pass\nhost/port/user/pass'}
                />
              </label>
            ) : (
              <>
                <label className="task-form-field">
                  <span>名称（选填）</span>
                  <input value={proxyName} onChange={(event) => setProxyName(event.target.value)} placeholder="留空自动使用主机:端口" autoComplete="off" />
                </label>
                <label className="task-form-field">
                  <span>快捷粘贴（选填，填写后优先解析）</span>
                  <input
                    value={proxyLine}
                    onChange={(event) => setProxyLine(event.target.value)}
                    placeholder="socks5://user:pass@host:port 或 host:port:user:pass"
                    autoComplete="off"
                  />
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8 }}>
                  <label className="task-form-field">
                    <span>主机</span>
                    <input value={proxyHost} onChange={(event) => setProxyHost(event.target.value)} placeholder="127.0.0.1" autoComplete="off" />
                  </label>
                  <label className="task-form-field">
                    <span>端口</span>
                    <input value={proxyPort} onChange={(event) => setProxyPort(event.target.value)} placeholder="1080" autoComplete="off" />
                  </label>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <label className="task-form-field">
                    <span>用户名（选填）</span>
                    <input value={proxyUsername} onChange={(event) => setProxyUsername(event.target.value)} autoComplete="off" />
                  </label>
                  <label className="task-form-field">
                    <span>密码（选填）</span>
                    <input
                      type="password"
                      value={proxyPassword}
                      onChange={(event) => setProxyPassword(event.target.value)}
                      placeholder={proxyEditor.kind === 'edit' ? '留空沿用已保存密码' : ''}
                      autoComplete="new-password"
                    />
                  </label>
                </div>
              </>
            )}

            {proxyEditor.kind !== 'batch' ? (
              <label className="task-form-field">
                <span>占用状态</span>
                <ThemedSelect
                  value={proxyStatus}
                  options={PROXY_STATUS_OPTIONS}
                  onChange={(value) => setProxyStatus(value === 'occupied' ? 'occupied' : 'available')}
                />
              </label>
            ) : null}

            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" checked={proxyEnabled} onChange={(event) => setProxyEnabled(event.target.checked)} />
              <span>启用</span>
            </label>
            <div className="modal-actions">
              <button type="button" onClick={() => setProxyEditor(null)} disabled={proxySaving}>取消</button>
              <button type="submit" className="modal-primary-btn" disabled={proxySaving}>{proxySaving ? '保存中…' : '保存'}</button>
            </div>
          </form>
        </div>
      ) : null}

      {deleteTarget ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setDeleteTarget(null)}>
          <div className="pool-modal pool-modal-compact" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
            <ModalTitleBar title="删除站点账号" onClose={() => setDeleteTarget(null)} />
            <p className="task-group-delete-text">确认删除站点账号「{deleteTarget.name || deleteTarget.username}」？</p>
            <div className="modal-actions">
              <button type="button" onClick={() => setDeleteTarget(null)} disabled={deleting}>取消</button>
              <button type="button" className="modal-danger-btn" disabled={deleting} onClick={() => void handleDelete()}>
                {deleting ? '删除中…' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {proxyDeleteTarget ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setProxyDeleteTarget(null)}>
          <div className="pool-modal pool-modal-compact" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
            <ModalTitleBar title="删除上号代理" onClose={() => setProxyDeleteTarget(null)} />
            <p className="task-group-delete-text">确认删除代理「{proxyDeleteTarget.name || proxyDeleteTarget.endpoint}」？</p>
            <div className="modal-actions">
              <button type="button" onClick={() => setProxyDeleteTarget(null)} disabled={proxyDeleting}>取消</button>
              <button type="button" className="modal-danger-btn" disabled={proxyDeleting} onClick={() => void handleProxyDelete()}>
                {proxyDeleting ? '删除中…' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
