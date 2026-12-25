import { useCurrentUser } from '../authSession';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { formatTime } from '../api';
import { ModalTitleBar } from '../modalTitleBar';
import { notify } from '../notifications';
import { ThemedSelect } from '../themedSelect';
import { googleAction } from './api';
import { useOpenTaskLog } from './taskLogModal';
import {
  antigravityStatusBadgeClass,
  antigravityStatusLabel,
  PROXY_MODE_OPTIONS,
  type WorkspaceTeamDoc,
  type WorkspaceTeamMemberDoc,
} from './types';
import {
  parseDeleteBooleanResponse,
  parseResinSubscriptionsResponse,
  parseTeamCreateUsersResponse,
  parseTeamDeleteUsersResponse,
  parseTeamQueueLoginResponse,
  parseTeamResponse,
  parseTeamsListResponse,
} from './viewData';

type ResinSubscriptionOption = {
  id: string;
  name: string;
};

type CreateUsersMode = 'prefix' | 'manual';

type TeamEditor =
  | { mode: 'create'; session: number }
  | { mode: 'edit'; team: WorkspaceTeamDoc; session: number };

type TeamDraft = {
  createMode: CreateUsersMode;
  userPrefix: string;
  userCount: string;
  userCountEdited: boolean;
  userPassword: string;
  manualUsersText: string;
  changePwdAtNextLogin: boolean;
  syncToPool: boolean;
};

type RemoveTeamTarget = { team: WorkspaceTeamDoc; session: number };
type DeleteMemberTarget = { team: WorkspaceTeamDoc; member: WorkspaceTeamMemberDoc; session: number };
type LoginModalTarget = { team: WorkspaceTeamDoc; emails: string[]; session: number };

function defaultUserCountForTeam(team: WorkspaceTeamDoc): string {
  const remaining = team.maxSeats > 0 ? Math.max(0, team.maxSeats - team.usedSeats) : 4;
  return String(Math.min(4, Math.max(1, remaining || 1)));
}

function createDefaultDraft(team?: WorkspaceTeamDoc): TeamDraft {
  return {
    createMode: 'prefix',
    userPrefix: 'team',
    userCount: team ? defaultUserCountForTeam(team) : '4',
    userCountEdited: false,
    userPassword: '',
    manualUsersText: '',
    changePwdAtNextLogin: false,
    syncToPool: true,
  };
}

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
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [errorByTeam, setErrorByTeam] = useState<Record<string, string>>({});
  const [draftByTeam, setDraftByTeam] = useState<Record<string, TeamDraft>>({});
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

  // Confirm modals
  const [removeTeamTarget, setRemoveTeamTarget] = useState<RemoveTeamTarget | null>(null);
  const [deleteMemberTarget, setDeleteMemberTarget] = useState<DeleteMemberTarget | null>(null);

  // Queue login + RT modal
  const [loginModal, setLoginModal] = useState<LoginModalTarget | null>(null);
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

  const mountedRef = useRef(true);
  const refreshSeqRef = useRef(0);
  const hasLoadedRef = useRef(false);
  const selectedIdRef = useRef('');
  const prevTeamIdsRef = useRef<Set<string>>(new Set());
  const resinSeqRef = useRef(0);
  const editorSessionRef = useRef(0);
  const removeSessionRef = useRef(0);
  const deleteMemberSessionRef = useRef(0);
  const loginSessionRef = useRef(0);

  const { openTaskLog, logOpenError, clearLogOpenError, retryOpenTaskLog } = useOpenTaskLog();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  const refresh = useCallback(async (): Promise<boolean> => {
    const seq = ++refreshSeqRef.current;
    try {
      const raw = await googleAction<unknown>('teams/list', {});
      const res = parseTeamsListResponse(raw);
      if (!mountedRef.current || seq !== refreshSeqRef.current) {
        return true;
      }
      const items = res.teams;
      const nextIds = new Set(items.map((item) => item.id));
      const removedIds: string[] = [];
      for (const prevId of prevTeamIdsRef.current) {
        if (!nextIds.has(prevId)) {
          removedIds.push(prevId);
        }
      }
      prevTeamIdsRef.current = nextIds;

      setTeams(items);
      if (removedIds.length > 0) {
        setDraftByTeam((prev) => {
          const next = { ...prev };
          for (const id of removedIds) {
            delete next[id];
          }
          return next;
        });
        setErrorByTeam((prev) => {
          const next = { ...prev };
          for (const id of removedIds) {
            delete next[id];
          }
          return next;
        });
      }

      const curSelected = selectedIdRef.current;
      if (curSelected && !nextIds.has(curSelected)) {
        setSelectedId('');
        notify.warning('当前选中的团队已不存在，请重新选择');
      } else if (!curSelected && items.length > 0 && !hasLoadedRef.current) {
        setSelectedId(items[0].id);
      }

      hasLoadedRef.current = true;
      setLoadError('');
      setHasLoaded(true);
      return true;
    } catch (err) {
      if (!mountedRef.current || seq !== refreshSeqRef.current) {
        return false;
      }
      setLoadError((err as Error).message || '加载 Teams 列表失败');
      return false;
    } finally {
      if (mountedRef.current && seq === refreshSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  const refreshAfterWrite = useCallback(
    async (actionLabel: string) => {
      const ok = await refresh();
      if (!mountedRef.current) { return; }
      if (!ok) {
        notify.warning(`${actionLabel}，但刷新列表失败，请稍后重试`);
      }
    },
    [refresh],
  );

  useEffect(() => {
    let disposed = false;
    let timer = 0;
    const poll = async () => {
      await refresh();
      if (!disposed && mountedRef.current) {
        timer = window.setTimeout(() => void poll(), 5000);
      }
    };
    void poll();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [refresh]);

  const loadResinSubscriptions = useCallback(async () => {
    const seq = ++resinSeqRef.current;
    try {
      const raw = await googleAction<unknown>('teams/resin-subscriptions');
      const res = parseResinSubscriptionsResponse(raw);
      if (mountedRef.current && seq === resinSeqRef.current) {
        setResinSubOptions(res.subscriptions);
      }
    } catch {
      if (mountedRef.current && seq === resinSeqRef.current) {
        setResinSubOptions([]);
      }
    }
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

  // G01: strictly derive activeTeam from filteredTeams
  const activeTeam = useMemo(
    () => (selectedId ? filteredTeams.find((item) => item.id === selectedId) || null : null),
    [filteredTeams, selectedId],
  );
  const selectedHiddenByFilter = Boolean(
    selectedId && !activeTeam && teams.some((item) => item.id === selectedId),
  );

  const activeTeamId = activeTeam?.id || '';
  const activeError = activeTeamId ? errorByTeam[activeTeamId] || '' : '';

  const setTeamError = (teamId: string, msg: string) => {
    if (!teamId) {
      setLoadError(msg);
      return;
    }
    setErrorByTeam((prev) => ({ ...prev, [teamId]: msg }));
  };

  const getTeamDraft = useCallback(
    (team: WorkspaceTeamDoc): TeamDraft => {
      const existing = draftByTeam[team.id];
      if (!existing) {
        return createDefaultDraft(team);
      }
      if (!existing.userCountEdited) {
        return { ...existing, userCount: defaultUserCountForTeam(team) };
      }
      return existing;
    },
    [draftByTeam],
  );

  const updateTeamDraft = useCallback((team: WorkspaceTeamDoc, patch: Partial<TeamDraft>) => {
    setDraftByTeam((prev) => {
      const base = prev[team.id] ?? createDefaultDraft(team);
      return { ...prev, [team.id]: { ...base, ...patch } };
    });
  }, []);

  const activeDraft = useMemo(
    () => (activeTeam ? getTeamDraft(activeTeam) : createDefaultDraft()),
    [activeTeam, getTeamDraft],
  );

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
    const session = ++editorSessionRef.current;
    setEditorError('');
    setTeamName('');
    setAdminEmail('');
    setTeamProxyMode(isAdmin ? 'none' : 'manual');
    setTeamProxyLine('');
    setTeamEditor({ mode: 'create', session });
  };

  const openEditTeamModal = (team: WorkspaceTeamDoc) => {
    const session = ++editorSessionRef.current;
    setEditorError('');
    setTeamName(team.name || '');
    setAdminEmail(team.adminEmail || '');
    setTeamProxyMode(isAdmin ? team.proxyMode || 'none' : canUseResin && team.proxyMode === 'resin' ? 'resin' : 'manual');
    setTeamProxyLine(team.proxyLine || '');
    setTeamEditor({ mode: 'edit', team, session });
  };

  const handleSaveTeam = async (event: FormEvent) => {
    event.preventDefault();
    if (!teamEditor || editorSaving) {
      return;
    }
    const activeEditor = teamEditor;
    setEditorSaving(true);
    setEditorError('');
    if (activeEditor.mode === 'create') {
      let res: { team: WorkspaceTeamDoc; refreshed?: boolean; warning?: string };
      try {
        const raw = await googleAction<unknown>('teams/create', {
          name: teamName.trim(),
          adminEmail: adminEmail.trim(),
          proxyMode: effectiveTeamProxyMode,
          proxyLine: teamProxyLine.trim(),
        });
        res = parseTeamResponse(raw, 'teams/create');
      } catch (err) {
        if (!mountedRef.current) {
          return;
        }
        if (editorSessionRef.current === activeEditor.session) {
          setEditorError((err as Error).message || '保存团队失败');
        }
        setEditorSaving(false);
        return;
      }
      if (!mountedRef.current) {
        return;
      }
      if (editorSessionRef.current === activeEditor.session) {
        setTeamEditor(null);
      }
      setTeams((prev) => {
        const exists = prev.some((item) => item.id === res.team.id);
        return exists ? prev.map((item) => (item.id === res.team.id ? res.team : item)) : [...prev, res.team];
      });
      prevTeamIdsRef.current.add(res.team.id);
      setSelectedId(res.team.id);
      setEditorSaving(false);
      if (res.warning) {
        notify.warning(`团队已添加，但初次协议拉取失败：${res.warning}`);
      } else {
        notify.success(`团队 ${res.team.name} 已添加并完成成员/席位同步`);
      }
      await refreshAfterWrite('团队已添加');
      return;
    }

    try {
      const raw = await googleAction<unknown>('teams/update', {
        id: activeEditor.team.id,
        name: teamName.trim(),
        proxyMode: effectiveTeamProxyMode,
        proxyLine: teamProxyLine.trim(),
      });
      const res = parseTeamResponse(raw, 'teams/update');
      if (!mountedRef.current) {
        return;
      }
      setTeams((prev) => prev.map((item) => (item.id === res.team.id ? res.team : item)));
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      if (editorSessionRef.current === activeEditor.session) {
        setEditorError((err as Error).message || '保存团队失败');
      }
      setEditorSaving(false);
      return;
    }
    if (!mountedRef.current) {
      return;
    }
    if (editorSessionRef.current === activeEditor.session) {
      setTeamEditor(null);
    }
    setEditorSaving(false);
    notify.success('团队配置已更新');
    await refreshAfterWrite('团队配置已更新');
  };

  const handleRefreshTeam = async (team: WorkspaceTeamDoc) => {
    if (busyKey) {
      return;
    }
    setBusyKey(`refresh:${team.id}`);
    setTeamError(team.id, '');
    try {
      const raw = await googleAction<unknown>('teams/refresh', { teamId: team.id });
      const res = parseTeamResponse(raw, 'teams/refresh');
      if (!mountedRef.current) {
        return;
      }
      setTeams((prev) => prev.map((item) => (item.id === team.id ? res.team : item)));
      notify.success(`已刷新 ${res.team.name}（席位 ${res.team.usedSeats}/${res.team.maxSeats || '?'}）`);
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      const msg = (err as Error).message || '刷新团队失败';
      setTeamError(team.id, msg);
      notify.error(msg);
    } finally {
      if (mountedRef.current) {
        setBusyKey('');
      }
    }
  };

  const openRemoveTeam = (team: WorkspaceTeamDoc) => {
    const session = ++removeSessionRef.current;
    setRemoveTeamTarget({ team, session });
  };

  const confirmRemoveTeamRecord = async () => {
    if (!removeTeamTarget || busyKey) {
      return;
    }
    const target = removeTeamTarget;
    setBusyKey(`remove:${target.team.id}`);
    setTeamError(target.team.id, '');
    let deleted = false;
    try {
      const raw = await googleAction<unknown>('teams/delete', { teamId: target.team.id });
      deleted = parseDeleteBooleanResponse(raw).deleted;
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      const msg = (err as Error).message || '移除记录失败';
      setTeamError(target.team.id, msg);
      setBusyKey('');
      notify.error(msg);
      return;
    }
    if (!mountedRef.current) {
      return;
    }
    if (removeSessionRef.current === target.session) {
      setRemoveTeamTarget(null);
    }
    setDraftByTeam((prev) => {
      const next = { ...prev };
      delete next[target.team.id];
      return next;
    });
    if (deleted && selectedIdRef.current === target.team.id) {
      selectedIdRef.current = '';
      setSelectedId('');
    }
    setBusyKey('');
    if (deleted) {
      notify.success('已移除团队记录');
    } else {
      notify.warning('目标记录未删除或已不存在，请刷新确认');
    }
    await refreshAfterWrite(deleted ? '团队记录已移除' : '删除状态已确认');
  };

  const handleCreateUsers = async (event: FormEvent) => {
    event.preventDefault();
    if (!activeTeam || busyKey) {
      return;
    }
    const team = activeTeam;
    const draft = getTeamDraft(team);
    setBusyKey(`create-users:${team.id}`);
    setTeamError(team.id, '');
    try {
      const payload: Record<string, unknown> = {
        teamId: team.id,
        password: draft.userPassword.trim(),
        changePasswordAtNextLogin: draft.changePwdAtNextLogin,
        syncToPool: draft.syncToPool,
      };
      if (draft.createMode === 'prefix') {
        payload.prefix = draft.userPrefix.trim();
        payload.count = Number.parseInt(draft.userCount, 10) || 1;
      } else {
        const rows = draft.manualUsersText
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
      const raw = await googleAction<unknown>('teams/create-users', payload);
      const res = parseTeamCreateUsersResponse(raw);
      if (!mountedRef.current) {
        return;
      }
      setTeams((prev) => prev.map((item) => (item.id === team.id ? res.team : item)));
      if (draft.createMode === 'manual') {
        setDraftByTeam((prev) => {
          const existing = prev[team.id];
          if (!existing) {
            return prev;
          }
          return { ...prev, [team.id]: { ...existing, manualUsersText: '' } };
        });
      }

      const poolSyncErrors = res.created
        .filter((item) => Boolean(item.poolSyncError))
        .map((item) => `${item.email}: ${item.poolSyncError}`);
      const allErrors = [...(res.errors || []), ...poolSyncErrors];

      if (allErrors.length > 0) {
        notify.warning(
          `已创建 ${res.created.length} 个子号，异常 ${allErrors.length} 项：${allErrors[0]}`,
        );
      } else if (draft.syncToPool) {
        notify.success(
          `成功创建 ${res.created.length} 个子号并同步账号池（当前席位 ${res.team.usedSeats}/${res.team.maxSeats || '?'}）`,
        );
      } else {
        notify.success(
          `成功创建 ${res.created.length} 个子号（未同步账号池，当前席位 ${res.team.usedSeats}/${res.team.maxSeats || '?'}）`,
        );
      }
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      const msg = (err as Error).message || '创建子号失败';
      setTeamError(team.id, msg);
      notify.error(msg);
    } finally {
      if (mountedRef.current) {
        setBusyKey('');
      }
    }
  };

  const openDeleteMember = (team: WorkspaceTeamDoc, member: WorkspaceTeamMemberDoc) => {
    const session = ++deleteMemberSessionRef.current;
    setDeleteMemberTarget({ team, member, session });
  };

  const confirmDeleteMember = async () => {
    if (!deleteMemberTarget || busyKey) {
      return;
    }
    const { team, member, session } = deleteMemberTarget;
    setBusyKey(`delete-member:${team.id}:${member.uid}`);
    setTeamError(team.id, '');
    try {
      const raw = await googleAction<unknown>('teams/delete-users', {
        teamId: team.id,
        uids: [member.uid],
        waitSeatRelease: true,
      });
      const res = parseTeamDeleteUsersResponse(raw);
      if (!mountedRef.current) {
        return;
      }
      setTeams((prev) => prev.map((item) => (item.id === team.id ? res.team : item)));
      if (deleteMemberSessionRef.current === session) {
        setDeleteMemberTarget(null);
      }
      if (res.deleted.length === 0) {
        notify.warning(`未删除子号 ${member.email}，请刷新确认`);
      } else if (res.seatReleased) {
        notify.success(`已删除 ${member.email} 且席位已释放（当前 ${res.team.usedSeats}/${res.team.maxSeats || '?'}）`);
      } else {
        notify.warning(`已提交删除 ${member.email}，但席位释放仍在异步同步中，请稍后点「刷新成员与席位」确认`);
      }
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      const msg = (err as Error).message || '删除子号失败';
      setTeamError(team.id, msg);
      notify.error(msg);
    } finally {
      if (mountedRef.current) {
        setBusyKey('');
      }
    }
  };

  const openLoginModal = (team: WorkspaceTeamDoc, emails: string[]) => {
    const session = ++loginSessionRef.current;
    if (canUseResin) {
      void loadResinSubscriptions();
    }
    setLoginModal({ team, emails, session });
    setAntigravityAuth(true);
    setLoginAllowSMS(true);
    setLoginProxyMode(canUseResin ? 'resin' : 'manual');
    setResinCountryCode('JP');
    setConcurrency(String(Math.min(2, Math.max(1, emails.length))));
  };

  const handleQueueLogin = async (event: FormEvent) => {
    event.preventDefault();
    if (!loginModal || busyKey) {
      return;
    }
    const { team: targetTeam, emails, session } = loginModal;
    setBusyKey(`queue-login:${targetTeam.id}`);
    setTeamError(targetTeam.id, '');
    let res: { taskId: string; sessionId?: string; emails: string[] };
    try {
      const raw = await googleAction<unknown>('teams/queue-login', {
        teamId: targetTeam.id,
        emails,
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
      res = parseTeamQueueLoginResponse(raw);
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      const msg = (err as Error).message || '启动子号登录任务失败';
      setTeamError(targetTeam.id, msg);
      setBusyKey('');
      notify.error(msg);
      return;
    }
    if (!mountedRef.current) {
      return;
    }
    if (loginSessionRef.current === session) {
      setLoginModal(null);
    }
    setBusyKey('');
    notify.success(`已创建并启动 ${res.emails.length} 个子号的登录取 RT 任务`);
    if (res.taskId) {
      void openTaskLog(res.taskId, 0);
    }
    await refreshAfterWrite('登录取 RT 任务已启动');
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
              ) : loadError && teams.length === 0 ? (
                <div className="inbox-state">
                  <strong>加载 Teams 失败</strong>
                </div>
              ) : !hasLoaded ? (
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
            {loadError ? (
              <div role="alert" className="google-family-banner tone-error">
                <span>{loadError}</span>
                <button type="button" className="text-btn" onClick={() => void refresh()}>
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
                        onClick={() => openRemoveTeam(activeTeam)}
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
                                        onClick={() => openDeleteMember(activeTeam, member)}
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
                        className={`pill-btn ${activeDraft.createMode === 'prefix' ? 'brand-pill-btn' : 'ghost-pill-btn'}`}
                        onClick={() => updateTeamDraft(activeTeam, { createMode: 'prefix' })}
                      >
                        按前缀批量生成
                      </button>
                      <button
                        type="button"
                        className={`pill-btn ${activeDraft.createMode === 'manual' ? 'brand-pill-btn' : 'ghost-pill-btn'}`}
                        onClick={() => updateTeamDraft(activeTeam, { createMode: 'manual' })}
                      >
                        手动指定列表
                      </button>
                    </div>
                  </div>

                  {activeDraft.createMode === 'prefix' ? (
                    <div className="account-single-grid">
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 10 }}>
                        <label className="task-form-field">
                          <span>邮箱前缀</span>
                          <input
                            value={activeDraft.userPrefix}
                            onChange={(e) => updateTeamDraft(activeTeam, { userPrefix: e.target.value })}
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
                            value={activeDraft.userCount}
                            onChange={(e) =>
                              updateTeamDraft(activeTeam, { userCount: e.target.value, userCountEdited: true })
                            }
                            required
                          />
                        </label>
                      </div>
                      <label className="task-form-field">
                        <span>统一初始密码（可选，留空自动生成 16 位强密码）</span>
                        <input
                          value={activeDraft.userPassword}
                          onChange={(e) => updateTeamDraft(activeTeam, { userPassword: e.target.value })}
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
                          value={activeDraft.manualUsersText}
                          onChange={(e) => updateTeamDraft(activeTeam, { manualUsersText: e.target.value })}
                          placeholder={'team1,Team,One\nteam2,Team,Two'}
                          required
                          autoComplete="off"
                        />
                      </label>
                      <label className="task-form-field">
                        <span>统一初始密码（可选，留空自动生成 16 位强密码）</span>
                        <input
                          value={activeDraft.userPassword}
                          onChange={(e) => updateTeamDraft(activeTeam, { userPassword: e.target.value })}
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
                          checked={!activeDraft.changePwdAtNextLogin}
                          onChange={(e) => updateTeamDraft(activeTeam, { changePwdAtNextLogin: !e.target.checked })}
                        />
                        <span>首次登录无需强制改密</span>
                      </label>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <input
                          type="checkbox"
                          checked={activeDraft.syncToPool}
                          onChange={(e) => updateTeamDraft(activeTeam, { syncToPool: e.target.checked })}
                        />
                        <span>自动同步写入账号池</span>
                      </label>
                    </div>
                    <button
                      type="submit"
                      className="pill-btn brand-pill-btn"
                      disabled={anyBusy || activeSeatsFull || (activeDraft.createMode === 'manual' && !activeDraft.manualUsersText.trim())}
                      title={activeSeatsFull ? '席位已满，请先删除旧子号并确认席位释放' : undefined}
                    >
                      {activeCreating ? '创建中…' : '确认创建'}
                    </button>
                  </div>
                </form>
              </>
            ) : selectedHiddenByFilter ? (
              <div className="inbox-state">
                <strong>当前选中项不在筛选结果中，请从左侧重新选择</strong>
              </div>
            ) : (
              <div className="inbox-state">
                <strong>选择或新建 Workspace Team 以管理席位与子号</strong>
              </div>
            )}
          </section>
        </div>
      </section>

      {teamEditor ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={() => {
            if (!editorSaving) {
              setTeamEditor(null);
            }
          }}
        >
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
              disabled={editorSaving}
              onClose={() => {
                if (!editorSaving) {
                  setTeamEditor(null);
                }
              }}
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
              <button
                type="button"
                disabled={editorSaving}
                onClick={() => {
                  if (!editorSaving) {
                    setTeamEditor(null);
                  }
                }}
              >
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
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={() => {
            if (!anyBusy) {
              setRemoveTeamTarget(null);
            }
          }}
        >
          <div
            className="pool-modal pool-modal-compact"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <ModalTitleBar
              title="移除 Team 记录"
              disabled={anyBusy}
              onClose={() => {
                if (!anyBusy) {
                  setRemoveTeamTarget(null);
                }
              }}
            />
            <p className="task-group-delete-text">
              确认从工作台移除团队记录「{removeTeamTarget.team.name || removeTeamTarget.team.adminEmail}」？（仅移除本地工作台记录，不会删除 Google Workspace 中的任何成员）
            </p>
            <div className="modal-actions">
              <button
                type="button"
                disabled={anyBusy}
                onClick={() => {
                  if (!anyBusy) {
                    setRemoveTeamTarget(null);
                  }
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="modal-danger-btn"
                disabled={anyBusy}
                onClick={() => void confirmRemoveTeamRecord()}
              >
                {busyKey === `remove:${removeTeamTarget.team.id}` ? '移除中…' : '确认移除'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {deleteMemberTarget ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={() => {
            if (!anyBusy) {
              setDeleteMemberTarget(null);
            }
          }}
        >
          <div
            className="pool-modal pool-modal-compact"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <ModalTitleBar
              title="删除 Workspace 子号"
              disabled={anyBusy}
              onClose={() => {
                if (!anyBusy) {
                  setDeleteMemberTarget(null);
                }
              }}
            />
            <p className="task-group-delete-text">
              确认删除子号「{deleteMemberTarget.member.email}」？删除后系统会自动轮询等待 Google 释放该许可证席位（约 10–25 秒），确认席位释放后才会返回。
            </p>
            <div className="modal-actions">
              <button
                type="button"
                disabled={anyBusy}
                onClick={() => {
                  if (!anyBusy) {
                    setDeleteMemberTarget(null);
                  }
                }}
              >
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
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={() => {
            if (!anyBusy) {
              setLoginModal(null);
            }
          }}
        >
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
              disabled={anyBusy}
              onClose={() => {
                if (!anyBusy) {
                  setLoginModal(null);
                }
              }}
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
              <button
                type="button"
                disabled={anyBusy}
                onClick={() => {
                  if (!anyBusy) {
                    setLoginModal(null);
                  }
                }}
              >
                取消
              </button>
              <button type="submit" className="modal-primary-btn" disabled={anyBusy}>
                {busyKey.startsWith('queue-login:') ? '启动中…' : '启动任务'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
