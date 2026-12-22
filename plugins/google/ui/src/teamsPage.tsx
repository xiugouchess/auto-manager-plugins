import { useCurrentUser } from '../authSession';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { formatTime } from '../api';
import { ModalTitleBar } from '../modalTitleBar';
import { notify } from '../notifications';
import { ThemedSelect } from '../themedSelect';
import { googleAction } from './api';
import { TaskLogModal } from './taskLogModal';
import {
  antigravityStatusBadgeClass,
  antigravityStatusLabel,
  PROXY_MODE_OPTIONS,
  type WorkspaceTeamDoc,
  type WorkspaceTeamMemberDoc,
} from './types';

type ResinSubscriptionOption = {
  id: string;
  name: string;
};

type CreateUsersMode = 'prefix' | 'manual';

type TeamEditor = { mode: 'create' } | { mode: 'edit'; team: WorkspaceTeamDoc };

function withWaitLabel(label: string, waiting: boolean): string {
  return waiting ? `${label}（等待）` : label;
}

export function GoogleTeamsPage() {
  const currentUser = useCurrentUser();
  const isAdmin = currentUser.role === 'admin';
  const canUseResin = isAdmin || Boolean(currentUser.resinAvailable);
  const defaultOutboundProxy = currentUser.defaultOutboundProxy;
  const defaultProxyRegion = defaultOutboundProxy?.regionLabel || defaultOutboundProxy?.regionCode || '';
  const proxyModeOptions = isAdmin
    ? PROXY_MODE_OPTIONS
    : PROXY_MODE_OPTIONS.filter((option) => option.value === 'manual' || (canUseResin && option.value === 'resin'));
  const [teams, setTeams] = useState<WorkspaceTeamDoc[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [errorByTeam, setErrorByTeam] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [busyKey, setBusyKey] = useState('');

  // Add / Edit team modal
  const [teamEditor, setTeamEditor] = useState<TeamEditor | null>(null);
  const [editorSaving, setEditorSaving] = useState(false);
  const [editorError, setEditorError] = useState('');
  const [teamName, setTeamName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [teamProxyMode, setTeamProxyMode] = useState('none');
  const [teamProxyLine, setTeamProxyLine] = useState('');

  // Inline create child users state (reuses familyPage inline section structure)
  const [createMode, setCreateMode] = useState<CreateUsersMode>('prefix');
  const [userPrefix, setUserPrefix] = useState('team');
  const [userCount, setUserCount] = useState('4');
  const [userPassword, setUserPassword] = useState('');
  const [manualUsersText, setManualUsersText] = useState('');
  const [changePwdAtNextLogin, setChangePwdAtNextLogin] = useState(false);
  const [syncToPool, setSyncToPool] = useState(true);

  // Confirm modals (matching familyPage pool-modal-compact)
  const [removeTeamTarget, setRemoveTeamTarget] = useState<WorkspaceTeamDoc | null>(null);
  const [deleteMemberTarget, setDeleteMemberTarget] = useState<{
    team: WorkspaceTeamDoc;
    member: WorkspaceTeamMemberDoc;
  } | null>(null);

  // Queue login + RT modal
  const [loginModal, setLoginModal] = useState<{ team: WorkspaceTeamDoc; emails: string[] } | null>(null);
  const [antigravityAuth, setAntigravityAuth] = useState(true);
  const [loginAllowSMS, setLoginAllowSMS] = useState(true);
  const [loginProxyMode, setLoginProxyMode] = useState(canUseResin ? 'resin' : 'manual');
  const [loginProxyLine, setLoginProxyLine] = useState('');
  const [resinCountryCode, setResinCountryCode] = useState('JP');
  const [resinSubIDs, setResinSubIDs] = useState<string[]>([]);
  const [resinSubOptions, setResinSubOptions] = useState<ResinSubscriptionOption[]>([]);
  const [smsProvider, setSmsProvider] = useState('smsbower');
  const [smsCountry, setSmsCountry] = useState('BR');
  const [smsMaxPrice, setSmsMaxPrice] = useState('0.05');
  const [concurrency, setConcurrency] = useState('2');

  // Task log modal
  const [logModal, setLogModal] = useState<{ taskId: string; sessionId?: string; title?: string } | null>(null);

  const refresh = useCallback(async () => {
    const res = await googleAction<{ teams: WorkspaceTeamDoc[] }>('teams/list', {});
    const items = res.teams || [];
    setTeams(items);
    setSelectedId((current) => (items.some((item) => item.id === current) ? current : items[0]?.id || ''));
  }, []);

  useEffect(() => {
    let disposed = false;
    let timer = 0;
    const poll = async () => {
      try {
        await refresh();
        if (!disposed) {
          setLoadError('');
        }
      } catch (err) {
        if (!disposed) {
          setLoadError((err as Error).message || '加载 Teams 列表失败');
        }
      } finally {
        if (!disposed) {
          setLoading(false);
          timer = window.setTimeout(() => void poll(), 5000);
        }
      }
    };
    void poll();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [refresh]);

  const loadResinSubscriptions = useCallback(async () => {
    const res = await googleAction<{ subscriptions?: Array<{ id?: string; name?: string }> }>('teams/resin-subscriptions');
    const list = (res.subscriptions || [])
      .map((item) => ({ id: (item.id || '').trim(), name: (item.name || item.id || '').trim() }))
      .filter((item) => item.id);
    setResinSubOptions(list);
  }, []);

  const filteredTeams = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) {
      return teams;
    }
    return teams.filter(
      (team) =>
        team.name.toLowerCase().includes(q) ||
        team.adminEmail.toLowerCase().includes(q) ||
        (team.domain || '').toLowerCase().includes(q) ||
        (team.planName || '').toLowerCase().includes(q) ||
        (team.members || []).some((m) => m.email.toLowerCase().includes(q)),
    );
  }, [teams, search]);

  const activeTeam = useMemo(
    () => teams.find((item) => item.id === selectedId) || filteredTeams[0] || null,
    [teams, filteredTeams, selectedId],
  );

  const activeTeamId = activeTeam?.id || '';
  const activeError = (activeTeamId ? errorByTeam[activeTeamId] : '') || loadError;

  const setTeamError = (teamId: string, msg: string) => {
    if (!teamId) {
      setLoadError(msg);
      return;
    }
    setErrorByTeam((prev) => ({ ...prev, [teamId]: msg }));
  };

  useEffect(() => {
    if (!activeTeam) {
      return;
    }
    const remaining = activeTeam.maxSeats > 0 ? Math.max(0, activeTeam.maxSeats - activeTeam.usedSeats) : 4;
    setUserCount(String(Math.min(4, Math.max(1, remaining || 1))));
  }, [activeTeam?.id, activeTeam?.usedSeats, activeTeam?.maxSeats]);

  const copyEmail = async (email: string) => {
    try {
      await navigator.clipboard.writeText(email);
      notify.success('邮箱已复制');
    } catch (err) {
      notify.error((err as Error).message || '复制失败');
    }
  };

  const effectiveTeamProxyMode = isAdmin ? teamProxyMode : canUseResin && teamProxyMode === 'resin' ? 'resin' : 'manual';
  const effectiveLoginProxyMode = isAdmin ? loginProxyMode : canUseResin && loginProxyMode === 'resin' ? 'resin' : 'manual';

  const openCreateTeamModal = () => {
    setEditorError('');
    setTeamName('');
    setAdminEmail('');
    setTeamProxyMode(isAdmin ? 'none' : 'manual');
    setTeamProxyLine('');
    setTeamEditor({ mode: 'create' });
  };

  const openEditTeamModal = (team: WorkspaceTeamDoc) => {
    setEditorError('');
    setTeamName(team.name || '');
    setAdminEmail(team.adminEmail || '');
    setTeamProxyMode(isAdmin ? team.proxyMode || 'none' : canUseResin && team.proxyMode === 'resin' ? 'resin' : 'manual');
    setTeamProxyLine(team.proxyLine || '');
    setTeamEditor({ mode: 'edit', team });
  };

  const handleSaveTeam = async (event: FormEvent) => {
    event.preventDefault();
    if (!teamEditor) {
      return;
    }
    setEditorSaving(true);
    setEditorError('');
    try {
      if (teamEditor.mode === 'create') {
        const proxyMode = effectiveTeamProxyMode;
        const res = await googleAction<{ team: WorkspaceTeamDoc; refreshed?: boolean; warning?: string }>('teams/create', {
          name: teamName.trim(),
          adminEmail: adminEmail.trim(),
          proxyMode,
          proxyLine: teamProxyLine.trim(),
        });
        setTeamEditor(null);
        await refresh();
        if (res.team?.id) {
          setSelectedId(res.team.id);
        }
        if (res.warning) {
          notify.warning(`团队已添加，但初次协议拉取失败：${res.warning}`);
        } else {
          notify.success(`团队 ${res.team.name} 已添加并完成成员/席位同步`);
        }
      } else {
        const proxyMode = effectiveTeamProxyMode;
        await googleAction('teams/update', {
          id: teamEditor.team.id,
          name: teamName.trim(),
          proxyMode,
          proxyLine: teamProxyLine.trim(),
        });
        setTeamEditor(null);
        await refresh();
        notify.success('团队配置已更新');
      }
    } catch (err) {
      setEditorError((err as Error).message || '保存团队失败');
    } finally {
      setEditorSaving(false);
    }
  };

  const handleRefreshTeam = async (team: WorkspaceTeamDoc) => {
    setBusyKey(`refresh:${team.id}`);
    setTeamError(team.id, '');
    try {
      const res = await googleAction<{ team: WorkspaceTeamDoc }>('teams/refresh', { teamId: team.id });
      setTeams((prev) => prev.map((item) => (item.id === team.id ? res.team : item)));
      notify.success(`已刷新 ${res.team.name}（席位 ${res.team.usedSeats}/${res.team.maxSeats || '?'}）`);
    } catch (err) {
      const msg = (err as Error).message || '刷新团队失败';
      setTeamError(team.id, msg);
      notify.error(msg);
    } finally {
      setBusyKey('');
    }
  };

  const confirmRemoveTeamRecord = async () => {
    if (!removeTeamTarget) {
      return;
    }
    const target = removeTeamTarget;
    setBusyKey(`remove:${target.id}`);
    setTeamError(target.id, '');
    try {
      await googleAction('teams/delete', { teamId: target.id });
      setRemoveTeamTarget(null);
      await refresh();
      notify.success('已移除团队记录');
    } catch (err) {
      const msg = (err as Error).message || '移除记录失败';
      setTeamError(target.id, msg);
      notify.error(msg);
    } finally {
      setBusyKey('');
    }
  };

  const handleCreateUsers = async (event: FormEvent) => {
    event.preventDefault();
    if (!activeTeam) {
      return;
    }
    const team = activeTeam;
    setBusyKey(`create-users:${team.id}`);
    setTeamError(team.id, '');
    try {
      const payload: Record<string, unknown> = {
        teamId: team.id,
        password: userPassword.trim(),
        changePasswordAtNextLogin: changePwdAtNextLogin,
        syncToPool,
      };
      if (createMode === 'prefix') {
        payload.prefix = userPrefix.trim();
        payload.count = Number.parseInt(userCount, 10) || 1;
      } else {
        const rows = manualUsersText
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => {
            const parts = line.split(/[,\t]+/).map((p) => p.trim());
            return {
              email: parts[0] || '',
              firstName: parts[1] || '',
              lastName: parts[2] || '',
              password: parts[3] || '',
            };
          });
        payload.users = rows;
      }
      const res = await googleAction<{
        team: WorkspaceTeamDoc;
        created: Array<{ email: string }>;
        errors?: string[];
      }>('teams/create-users', payload);
      setTeams((prev) => prev.map((item) => (item.id === team.id ? res.team : item)));
      if (res.errors && res.errors.length > 0) {
        notify.warning(`已创建 ${res.created.length} 个子号，失败 ${res.errors.length} 个：${res.errors[0]}`);
      } else {
        notify.success(
          `成功创建 ${res.created.length} 个子号并同步账号池（当前席位 ${res.team.usedSeats}/${res.team.maxSeats || '?'}）`,
        );
      }
      if (createMode === 'manual') {
        setManualUsersText('');
      }
    } catch (err) {
      const msg = (err as Error).message || '创建子号失败';
      setTeamError(team.id, msg);
      notify.error(msg);
    } finally {
      setBusyKey('');
    }
  };

  const confirmDeleteMember = async () => {
    if (!deleteMemberTarget) {
      return;
    }
    const { team, member } = deleteMemberTarget;
    setBusyKey(`delete-member:${team.id}:${member.uid}`);
    setTeamError(team.id, '');
    try {
      const res = await googleAction<{ team: WorkspaceTeamDoc; deleted: string[]; seatReleased: boolean }>(
        'teams/delete-users',
        {
          teamId: team.id,
          uids: [member.uid],
          waitSeatRelease: true,
        },
      );
      setTeams((prev) => prev.map((item) => (item.id === team.id ? res.team : item)));
      setDeleteMemberTarget(null);
      if (res.seatReleased) {
        notify.success(`已删除 ${member.email} 且席位已释放（当前 ${res.team.usedSeats}/${res.team.maxSeats || '?'}）`);
      } else {
        notify.warning(`已提交删除 ${member.email}，但席位释放仍在异步同步中，请稍后点「刷新成员与席位」确认`);
      }
    } catch (err) {
      const msg = (err as Error).message || '删除子号失败';
      setTeamError(team.id, msg);
      notify.error(msg);
    } finally {
      setBusyKey('');
    }
  };

  const openLoginModal = (team: WorkspaceTeamDoc, emails: string[]) => {
    if (canUseResin) {
      void loadResinSubscriptions();
    }
    setLoginModal({ team, emails });
    setAntigravityAuth(true);
    setLoginAllowSMS(true);
    setLoginProxyMode(canUseResin ? 'resin' : 'manual');
    setResinCountryCode('JP');
    setConcurrency(String(Math.min(2, Math.max(1, emails.length))));
  };

  const handleQueueLogin = async (event: FormEvent) => {
    event.preventDefault();
    if (!loginModal) {
      return;
    }
    const targetTeam = loginModal.team;
    setBusyKey(`queue-login:${targetTeam.id}`);
    setTeamError(targetTeam.id, '');
    try {
      const res = await googleAction<{ taskId: string; sessionId?: string; emails: string[] }>('teams/queue-login', {
        teamId: targetTeam.id,
        emails: loginModal.emails,
        antigravityAuth,
        loginAllowSms: loginAllowSMS,
        proxyMode: effectiveLoginProxyMode,
        proxyLine: loginProxyLine.trim(),
        resinCountryCode: resinCountryCode.trim().toUpperCase(),
        resinSubscriptionIds: resinSubIDs,
        smsProvider: smsProvider.trim(),
        smsCountry: smsCountry.trim().toUpperCase(),
        smsMaxPrice: smsMaxPrice.trim(),
        concurrency: Number.parseInt(concurrency, 10) || 2,
      });
      notify.success(`已创建并启动 ${res.emails.length} 个子号的登录取 RT 任务`);
      setLogModal({
        taskId: res.taskId,
        sessionId: res.sessionId,
        title: `Teams 子号登录取 RT · ${targetTeam.name}`,
      });
      setLoginModal(null);
    } catch (err) {
      const msg = (err as Error).message || '启动子号登录任务失败';
      setTeamError(targetTeam.id, msg);
      notify.error(msg);
    } finally {
      setBusyKey('');
    }
  };

  const toggleResinSub = (id: string) => {
    setResinSubIDs((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const isTeamBusy = (teamId: string): boolean => Boolean(busyKey && busyKey.includes(`:${teamId}`));

  const activeChildMembers = useMemo(
    () => (activeTeam?.members || []).filter((m) => !m.isAdmin),
    [activeTeam],
  );
  const activeSeatsFull = Boolean(activeTeam && activeTeam.maxSeats > 0 && activeTeam.usedSeats >= activeTeam.maxSeats);
  const activeRemainingSeats = activeTeam && activeTeam.maxSeats > 0 ? Math.max(0, activeTeam.maxSeats - activeTeam.usedSeats) : 0;
  const activeRefreshing = Boolean(activeTeam && busyKey === `refresh:${activeTeam.id}`);
  const activeCreating = Boolean(activeTeam && busyKey === `create-users:${activeTeam.id}`);
  const anyBusy = Boolean(busyKey);

  return (
    <div className="mail-service-wrap compact-page-wrap">
      <section className="card inbox-shell-card">
        <div className="google-family-layout">
          <aside className="inbox-account-panel google-family-sidebar">
            <div className="inbox-panel-head">
              <strong>Teams 列表</strong>
              <button type="button" className="pill-btn brand-pill-btn" onClick={openCreateTeamModal}>
                + 新建 Team
              </button>
            </div>

            <label className="search-pill inbox-search" htmlFor="google-teams-search">
              <input
                id="google-teams-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="搜索团队名、域名、管理员或子号"
                aria-label="搜索 Teams 或子号"
                autoComplete="off"
              />
            </label>

            <div className={`inbox-account-list ${filteredTeams.length === 0 ? 'is-empty' : ''}`}>
              {loading ? (
                <div className="inbox-state">
                  <span className="mail-spinner" />
                  <strong>加载 Teams 中...</strong>
                </div>
              ) : filteredTeams.length === 0 ? (
                <div className="inbox-state">
                  <strong>{search.trim() ? '未匹配到团队' : '暂无 Workspace Teams'}</strong>
                </div>
              ) : (
                filteredTeams.map((item) => {
                  const full = item.maxSeats > 0 && item.usedSeats >= item.maxSeats;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`inbox-account-item ${activeTeam?.id === item.id ? 'active' : ''}`}
                      onClick={() => {
                        setSelectedId(item.id);
                        setManualUsersText('');
                      }}
                    >
                      <span className="google-family-item-title">{item.name || item.adminEmail}</span>
                      <div className="google-family-list-badges">
                        {isTeamBusy(item.id) ? <span className="status-badge">等待中</span> : null}
                        {item.planName ? <span className="plugin-field-badge tone-info">{item.planName}</span> : null}
                        <span className={`plugin-field-badge ${full ? 'tone-warning' : 'tone-success'}`}>
                          席位 {item.usedSeats}/{item.maxSeats || '?'}
                        </span>
                        {item.adminCookieExpired ? <span className="plugin-field-badge tone-danger">失效</span> : null}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          <section className="inbox-detail-panel google-family-detail">
            {activeTeam ? (
              <>
                <div className="google-family-section">
                  <div className="pool-toolbar-row" style={{ flexWrap: 'wrap', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="text-btn"
                        style={{ padding: '4px 6px', fontSize: 15, color: '#24346b' }}
                        title="点击复制管理员邮箱"
                        onClick={() => void copyEmail(activeTeam.adminEmail)}
                      >
                        <strong>{activeTeam.adminEmail}</strong>
                      </button>
                      {activeTeam.domain ? <span className="status-badge">{activeTeam.domain}</span> : null}
                      {activeTeam.planName ? (
                        <span className="plugin-field-badge tone-info">{activeTeam.planName}</span>
                      ) : null}
                      <span className={`plugin-field-badge ${activeSeatsFull ? 'tone-warning' : 'tone-success'}`}>
                        席位 {activeTeam.usedSeats}/{activeTeam.maxSeats || '?'}
                        {activeTeam.maxSeats > 0 ? ` · 剩余 ${activeRemainingSeats}` : ''}
                      </span>
                      {activeTeam.adminCookieExpired ? (
                        <span className="plugin-field-badge tone-danger">失效</span>
                      ) : null}
                      {activeTeam.customerId ? (
                        <span className="pool-muted" style={{ marginTop: 0 }}>
                          CustomerID：{activeTeam.customerId}
                        </span>
                      ) : null}
                      {activeTeam.proxyLine ? (
                        <span className="pool-muted" style={{ marginTop: 0 }} title={activeTeam.proxyLine}>
                          代理：{activeTeam.proxyLine}
                        </span>
                      ) : null}
                    </div>
                    {activeTeam.lastRefreshedAt ? (
                      <span className="pool-muted" style={{ marginTop: 0 }}>
                        最近刷新：{formatTime(activeTeam.lastRefreshedAt)}
                      </span>
                    ) : null}
                  </div>

                  <div className="pool-toolbar-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <div className="pool-tab-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                      <button
                        type="button"
                        className="pill-btn"
                        disabled={anyBusy}
                        onClick={() => void handleRefreshTeam(activeTeam)}
                      >
                        {withWaitLabel('刷新成员与席位', activeRefreshing)}
                      </button>
                      <button
                        type="button"
                        className="pill-btn brand-pill-btn"
                        disabled={anyBusy || activeChildMembers.length === 0}
                        onClick={() => openLoginModal(activeTeam, activeChildMembers.map((m) => m.email))}
                      >
                        子号批量登录取 RT（{activeChildMembers.length}）
                      </button>
                      <button
                        type="button"
                        className="pill-btn ghost-pill-btn"
                        disabled={anyBusy}
                        onClick={() => openEditTeamModal(activeTeam)}
                      >
                        编辑配置
                      </button>
                      <button
                        type="button"
                        className="pill-btn danger-pill-btn"
                        disabled={anyBusy}
                        onClick={() => setRemoveTeamTarget(activeTeam)}
                      >
                        移除记录
                      </button>
                    </div>
                  </div>
                </div>

                {activeError ? (
                  <div role="alert" className="google-family-banner tone-error">
                    <span>{activeError}</span>
                    <button
                      type="button"
                      className="text-btn danger-text-btn"
                      onClick={() => setTeamError(activeTeam.id, '')}
                    >
                      关闭
                    </button>
                  </div>
                ) : null}

                <div className="google-family-section">
                  <div className="pool-table-shell">
                    <table className="pool-table">
                      <thead>
                        <tr>
                          <th style={{ width: 270 }}>账号</th>
                          <th style={{ width: 84 }}>角色</th>
                          <th style={{ width: 170 }}>Workspace 状态</th>
                          <th style={{ width: 140 }}>反重力 / RT</th>
                          <th style={{ minWidth: 180, textAlign: 'right' }}>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(activeTeam.members || []).map((member) => {
                          const fullName = [member.firstName, member.lastName].filter(Boolean).join(' ');
                          const deleting = busyKey === `delete-member:${activeTeam.id}:${member.uid}`;
                          return (
                            <tr key={member.uid || member.email}>
                              <td>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                  <button
                                    type="button"
                                    className="text-btn"
                                    style={{ padding: 0, color: '#24346b' }}
                                    title="点击复制账号"
                                    onClick={() => void copyEmail(member.email)}
                                  >
                                    {member.isAdmin ? <strong>{member.email}</strong> : member.email}
                                  </button>
                                </div>
                                {fullName ? (
                                  <div className="pool-muted" style={{ marginTop: 2 }}>
                                    {fullName}
                                  </div>
                                ) : null}
                              </td>
                              <td>
                                <span className={member.isAdmin ? 'plugin-field-badge tone-success' : 'status-badge'}>
                                  {member.isAdmin ? '母号' : '子成员'}
                                </span>
                              </td>
                              <td>
                                <div>{member.status || '—'}</div>
                                {member.lastSignIn ? (
                                  <div className="pool-muted" style={{ marginTop: 2 }}>
                                    {member.lastSignIn}
                                  </div>
                                ) : null}
                              </td>
                              <td>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                  {member.accountId ? (
                                    <span className={antigravityStatusBadgeClass(member.antigravityStatus)}>
                                      {antigravityStatusLabel(member.antigravityStatus)}
                                    </span>
                                  ) : (
                                    <span className="status-badge">未入池</span>
                                  )}
                                  {member.hasRefreshToken ? (
                                    <span className="plugin-field-badge tone-success">已获 RT</span>
                                  ) : null}
                                </div>
                              </td>
                              <td>
                                <div className="pool-action-buttons" style={{ gap: 6, flexWrap: 'wrap' }}>
                                  {member.isAdmin ? (
                                    <button
                                      type="button"
                                      className="text-btn"
                                      disabled={anyBusy}
                                      onClick={() => openEditTeamModal(activeTeam)}
                                    >
                                      编辑
                                    </button>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        className="text-btn"
                                        disabled={anyBusy}
                                        onClick={() => openLoginModal(activeTeam, [member.email])}
                                      >
                                        登录取 RT
                                      </button>
                                      <button
                                        type="button"
                                        className="text-btn danger-text-btn"
                                        disabled={anyBusy}
                                        onClick={() => setDeleteMemberTarget({ team: activeTeam, member })}
                                      >
                                        {deleting ? '释放中…' : '删除子号'}
                                      </button>
                                    </>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        {(activeTeam.members || []).length === 0 ? (
                          <tr>
                            <td colSpan={5} className="pool-muted">
                              暂无成员记录，请点击上方「刷新成员与席位」拉取，或在下方直接创建子号
                            </td>
                          </tr>
                        ) : null}
                      </tbody>
                    </table>
                  </div>
                </div>

                <form className="google-family-section" onSubmit={(event) => void handleCreateUsers(event)}>
                  <div className="pool-toolbar-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ color: '#25345f', fontSize: 14 }}>+ 创建子号</strong>
                      <span className="pool-muted" style={{ marginTop: 0 }}>
                        {activeTeam.maxSeats > 0
                          ? activeSeatsFull
                            ? `席位已满（${activeTeam.usedSeats}/${activeTeam.maxSeats}），需先删除旧子号并确认席位释放`
                            : `当前席位 ${activeTeam.usedSeats}/${activeTeam.maxSeats} · 剩余可安全创建 ${activeRemainingSeats} 个（严禁超席位）`
                          : '支持按前缀批量生成或手动指定列表，默认自动生成 16 位强密码'}
                      </span>
                    </div>
                    <div className="pool-tab-row" style={{ gap: 6 }}>
                      <button
                        type="button"
                        className={`pill-btn ${createMode === 'prefix' ? 'brand-pill-btn' : 'ghost-pill-btn'}`}
                        onClick={() => setCreateMode('prefix')}
                      >
                        按前缀批量生成
                      </button>
                      <button
                        type="button"
                        className={`pill-btn ${createMode === 'manual' ? 'brand-pill-btn' : 'ghost-pill-btn'}`}
                        onClick={() => setCreateMode('manual')}
                      >
                        手动指定列表
                      </button>
                    </div>
                  </div>

                  {createMode === 'prefix' ? (
                    <div className="account-single-grid">
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 10 }}>
                        <label className="task-form-field">
                          <span>邮箱前缀</span>
                          <input
                            value={userPrefix}
                            onChange={(e) => setUserPrefix(e.target.value)}
                            placeholder="team"
                            required
                            autoComplete="off"
                          />
                        </label>
                        <label className="task-form-field">
                          <span>数量</span>
                          <input
                            type="number"
                            min={1}
                            max={activeTeam.maxSeats > 0 ? Math.max(1, activeRemainingSeats) : 10}
                            value={userCount}
                            onChange={(e) => setUserCount(e.target.value)}
                            required
                          />
                        </label>
                      </div>
                      <label className="task-form-field">
                        <span>统一初始密码（可选，留空自动生成 16 位强密码）</span>
                        <input
                          value={userPassword}
                          onChange={(e) => setUserPassword(e.target.value)}
                          placeholder="留空自动生成强密码"
                          autoComplete="off"
                        />
                      </label>
                    </div>
                  ) : (
                    <div className="account-single-grid">
                      <label className="task-form-field">
                        <span>子号列表（每行：邮箱或前缀,名,姓,密码；后三项可省略）</span>
                        <textarea
                          rows={3}
                          value={manualUsersText}
                          onChange={(e) => setManualUsersText(e.target.value)}
                          placeholder={'team1,Team,One\nteam2,Team,Two'}
                          required
                          autoComplete="off"
                        />
                      </label>
                      <label className="task-form-field">
                        <span>统一初始密码（可选，留空自动生成 16 位强密码）</span>
                        <input
                          value={userPassword}
                          onChange={(e) => setUserPassword(e.target.value)}
                          placeholder="行内未指定密码时使用此密码或自动生成"
                          autoComplete="off"
                        />
                      </label>
                    </div>
                  )}

                  <div className="account-editor-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', fontSize: 13 }}>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <input
                          type="checkbox"
                          checked={!changePwdAtNextLogin}
                          onChange={(e) => setChangePwdAtNextLogin(!e.target.checked)}
                        />
                        <span>首次登录无需强制改密</span>
                      </label>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <input
                          type="checkbox"
                          checked={syncToPool}
                          onChange={(e) => setSyncToPool(e.target.checked)}
                        />
                        <span>自动同步写入账号池</span>
                      </label>
                    </div>
                    <button
                      type="submit"
                      className="pill-btn brand-pill-btn"
                      disabled={anyBusy || activeSeatsFull || (createMode === 'manual' && !manualUsersText.trim())}
                      title={activeSeatsFull ? '席位已满，请先删除旧子号并确认席位释放' : undefined}
                    >
                      {activeCreating ? '创建中…' : '确认创建'}
                    </button>
                  </div>
                </form>
              </>
            ) : (
              <div className="inbox-state">
                <strong>选择或新建 Workspace Team 以管理席位与子号</strong>
              </div>
            )}
          </section>
        </div>
      </section>

      {teamEditor ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setTeamEditor(null)}>
          <form
            autoComplete="off"
            className="pool-modal task-create-modal"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => void handleSaveTeam(event)}
          >
            <ModalTitleBar
              title={teamEditor.mode === 'create' ? '新建 Workspace Team' : `编辑 Team 配置 · ${teamEditor.team.name}`}
              onClose={() => setTeamEditor(null)}
            />
            {editorError ? (
              <div role="alert" className="google-family-banner tone-error">
                {editorError}
              </div>
            ) : null}
            <label className="task-form-field">
              <span>团队名称（可选，留空默认使用主域名）</span>
              <input
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                placeholder="例如：example.com"
                autoComplete="off"
              />
            </label>
            {teamEditor.mode === 'create' ? (
              <label className="task-form-field">
                <span>管理员邮箱（须已在 Google 账号池且保存管理员 Cookie）</span>
                <input
                  required
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="例如：admin@example.com"
                  autoComplete="off"
                />
              </label>
            ) : null}
            <label className="task-form-field">
              <span>管理员 HTTP 协议代理</span>
              <ThemedSelect value={effectiveTeamProxyMode} options={proxyModeOptions} onChange={setTeamProxyMode} />
            </label>
            {effectiveTeamProxyMode === 'manual' ? (
              <label className="task-form-field">
                <span>{isAdmin ? '手动代理地址' : '手动代理地址（留空回退默认代理）'}</span>
                <input
                  value={teamProxyLine}
                  onChange={(e) => setTeamProxyLine(e.target.value)}
                  placeholder="socks5://user:pass@host:port"
                  autoComplete="off"
                />
                {!isAdmin && !teamProxyLine.trim() ? (
                  <em className="pool-muted" role="status">
                    {defaultOutboundProxy?.available && defaultProxyRegion
                      ? `未填写时将回退系统默认代理（地区：${defaultProxyRegion}）`
                      : '系统未配置默认代理，请填写手动代理'}
                  </em>
                ) : null}
              </label>
            ) : null}
            <div className="modal-actions">
              <button type="button" onClick={() => setTeamEditor(null)} disabled={editorSaving}>
                取消
              </button>
              <button type="submit" className="modal-primary-btn" disabled={editorSaving}>
                {editorSaving ? '保存中…' : '保存'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {removeTeamTarget ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setRemoveTeamTarget(null)}>
          <div
            className="pool-modal pool-modal-compact"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <ModalTitleBar title="移除 Team 记录" onClose={() => setRemoveTeamTarget(null)} />
            <p className="task-group-delete-text">
              确认从工作台移除团队记录「{removeTeamTarget.name || removeTeamTarget.adminEmail}」？（仅移除本地工作台记录，不会删除 Google Workspace 中的任何成员）
            </p>
            <div className="modal-actions">
              <button type="button" onClick={() => setRemoveTeamTarget(null)} disabled={anyBusy}>
                取消
              </button>
              <button
                type="button"
                className="modal-danger-btn"
                disabled={anyBusy}
                onClick={() => void confirmRemoveTeamRecord()}
              >
                {busyKey === `remove:${removeTeamTarget.id}` ? '移除中…' : '确认移除'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {deleteMemberTarget ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setDeleteMemberTarget(null)}>
          <div
            className="pool-modal pool-modal-compact"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <ModalTitleBar title="删除 Workspace 子号" onClose={() => setDeleteMemberTarget(null)} />
            <p className="task-group-delete-text">
              确认删除子号「{deleteMemberTarget.member.email}」？删除后系统会自动轮询等待 Google 释放该许可证席位（约 10–25 秒），确认席位释放后才会返回。
            </p>
            <div className="modal-actions">
              <button type="button" onClick={() => setDeleteMemberTarget(null)} disabled={anyBusy}>
                取消
              </button>
              <button
                type="button"
                className="modal-danger-btn"
                disabled={anyBusy}
                onClick={() => void confirmDeleteMember()}
              >
                {busyKey.startsWith('delete-member:') ? '删除并等待席位释放…' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {loginModal ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setLoginModal(null)}>
          <form
            autoComplete="off"
            className="pool-modal task-create-modal"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => void handleQueueLogin(event)}
          >
            <ModalTitleBar
              title={`子号登录取 RT · ${loginModal.team.name}（${loginModal.emails.length} 个）`}
              onClose={() => setLoginModal(null)}
            />
            <div className="pool-muted" style={{ marginTop: 0, wordBreak: 'break-all' }}>
              目标子号：{loginModal.emails.join('、')}
            </div>

            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13 }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={antigravityAuth}
                  onChange={(e) => setAntigravityAuth(e.target.checked)}
                />
                <span>自动授权反重力（获取 RT）</span>
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={loginAllowSMS}
                  onChange={(e) => setLoginAllowSMS(e.target.checked)}
                />
                <span>登录允许短信接码</span>
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 10 }}>
              <label className="task-form-field">
                <span>代理模式</span>
                <ThemedSelect value={effectiveLoginProxyMode} options={proxyModeOptions} onChange={setLoginProxyMode} />
              </label>
              <label className="task-form-field">
                <span>并发线程</span>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={concurrency}
                  onChange={(e) => setConcurrency(e.target.value)}
                />
              </label>
            </div>

            {canUseResin && effectiveLoginProxyMode === 'resin' ? (
              <>
                <label className="task-form-field">
                  <span>Resin 国家代码</span>
                  <input
                    value={resinCountryCode}
                    onChange={(e) => setResinCountryCode(e.target.value)}
                    placeholder="JP"
                  />
                </label>
                {resinSubOptions.length > 0 ? (
                  <div className="task-form-field">
                    <span>Resin 订阅（可多选，例如选择家宽）</span>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 4 }}>
                      {resinSubOptions.map((sub) => (
                        <label key={sub.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                          <input
                            type="checkbox"
                            checked={resinSubIDs.includes(sub.id)}
                            onChange={() => toggleResinSub(sub.id)}
                          />
                          <span>{sub.name}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}

            {effectiveLoginProxyMode === 'manual' ? (
              <label className="task-form-field">
                <span>{isAdmin ? '手动代理地址' : '手动代理地址（留空回退默认代理）'}</span>
                <input
                  value={loginProxyLine}
                  onChange={(e) => setLoginProxyLine(e.target.value)}
                  placeholder="socks5://user:pass@host:port"
                />
                {!isAdmin && !loginProxyLine.trim() ? (
                  <em className="pool-muted" role="status">
                    {defaultOutboundProxy?.available && defaultProxyRegion
                      ? `未填写时将回退系统默认代理（地区：${defaultProxyRegion}）`
                      : '系统未配置默认代理，请填写手动代理'}
                  </em>
                ) : null}
              </label>
            ) : null}

            {loginAllowSMS ? (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 100px', gap: 10 }}>
                <label className="task-form-field">
                  <span>接码平台</span>
                  <input value={smsProvider} onChange={(e) => setSmsProvider(e.target.value)} placeholder="smsbower" />
                </label>
                <label className="task-form-field">
                  <span>国家</span>
                  <input value={smsCountry} onChange={(e) => setSmsCountry(e.target.value)} placeholder="BR" />
                </label>
                <label className="task-form-field">
                  <span>最高价</span>
                  <input value={smsMaxPrice} onChange={(e) => setSmsMaxPrice(e.target.value)} placeholder="0.05" />
                </label>
              </div>
            ) : null}

            <div className="modal-actions">
              <button type="button" onClick={() => setLoginModal(null)} disabled={anyBusy}>
                取消
              </button>
              <button type="submit" className="modal-primary-btn" disabled={anyBusy}>
                {busyKey.startsWith('queue-login:') ? '启动中…' : '启动任务'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {logModal ? (
        <TaskLogModal
          taskId={logModal.taskId}
          initialSessionId={logModal.sessionId}
          title={logModal.title}
          onClose={() => {
            setLogModal(null);
            void refresh();
          }}
        />
      ) : null}
    </div>
  );
}
