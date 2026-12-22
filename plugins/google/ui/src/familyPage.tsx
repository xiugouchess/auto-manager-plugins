import { useCurrentUser } from '../authSession';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { formatTime } from '../api';
import { ModalTitleBar } from '../modalTitleBar';
import { notify } from '../notifications';
import { ThemedSelect } from '../themedSelect';
import { googleAction, ModuleActionError } from './api';
import type { IntakeProxy, IntakeSiteAccount } from './intakePage';
import { TaskLogModal } from './taskLogModal';
import {
  antigravityStatusBadgeClass,
  antigravityStatusLabel,
  AUTO_MEMBER_PROXY_MODE_OPTIONS,
  familyPlanBadgeClass,
  familyPlanLabel,
  familyStatusLabel,
  memberStatusLabel,
  PROXY_MODE_OPTIONS,
  type FamilyAutoMemberProxyConfig,
  type FamilyAutoMemberProxyMode,
  type FamilyCountryOption,
  type FamilyGroupDoc,
  type FamilyMemberDoc,
} from './types';

type FamilyEditor =
  | { kind: 'create' }
  | { kind: 'manager'; groupId: string; reason?: string }
  | { kind: 'member'; groupId: string; email: string; memberId?: string; reason?: string }
  | { kind: 'confirm'; groupId: string; email: string; reason: string };

type NoticeBanner = {
  message: string;
  authRequired: boolean;
  operation: string;
  targetEmail?: string;
  memberEmails?: string[];
  membersText?: string;
};

type ProtocolInviteResponse = {
  group: FamilyGroupDoc;
  sent?: string[];
  rejected?: Record<string, string>;
};

type ConfirmInviteResponse = {
  group: FamilyGroupDoc;
  joined?: boolean;
  acceptedViaProtocol?: boolean;
  usedAutoProxy?: boolean;
  taskId?: string;
  sessionId?: string;
};

type AutoPayAssignment = {
  groupId: string;
  groupKey?: string;
  email: string;
  siteAccountId: string;
  proxyId?: string;
  enabled: boolean;
  updatedAt: number;
  pushStatus?: string;
  jobId?: string;
  pushId?: string;
  lastError?: string;
  pushUpdatedAt?: number;
};

function autoPayPushMeta(pushStatus?: string): { label: string; className: string } {
  switch ((pushStatus || '').toLowerCase()) {
    case 'pushed':
      return { label: '已上号', className: 'plugin-field-badge tone-success' };
    case 'queued':
      return { label: '上号中', className: 'plugin-field-badge tone-info' };
    case 'pending':
      return { label: '待确认', className: 'plugin-field-badge tone-warning' };
    case 'failed':
    case 'skipped_no_rt':
      return { label: '上号失败', className: 'plugin-field-badge tone-danger' };
    default:
      return { label: '待上号', className: 'plugin-field-badge tone-info' };
  }
}

type AutoPayEditor = { groupId: string; email: string; groupName: string };

function normalizeAccountEmail(email?: string): string {
  return (email || '').trim().toLowerCase();
}

function hasValidPlayRegion(group?: FamilyGroupDoc | null): boolean {
  const code = (group?.playRegion || '').trim().toLowerCase();
  return Boolean(code && code !== 'none' && code !== 'unknown');
}

function effectiveFamilyRegion(group?: FamilyGroupDoc | null): { code: string; label: string } | null {
  if (!group) {
    return null;
  }
  if (hasValidPlayRegion(group)) {
    const code = (group.playRegion || '').trim();
    return { code, label: group.playRegionLabel || code };
  }
  const manual = (group.region || '').trim();
  if (manual) {
    return { code: manual, label: group.regionLabel || manual };
  }
  return null;
}

function withWaitLabel(label: string, waiting: boolean): string {
  return waiting ? `${label}（等待）` : label;
}

const GROUP_STATUS_OPTIONS = [
  { value: 'pending', label: '未知' },
  { value: 'created', label: '已创建' },
];

const MEMBER_STATUS_OPTIONS = [
  { value: 'staged', label: '待邀请' },
  { value: 'invited', label: '待进入' },
  { value: 'joined', label: '已入组' },
];

function normalizedMemberStatus(member: FamilyMemberDoc): 'staged' | 'invited' | 'joined' {
  const s = (member.status || '').toLowerCase();
  if (s === 'joined') {
    return 'joined';
  }
  if (s === 'invited') {
    return 'invited';
  }
  return 'staged';
}

function isRealGoogleId(id?: string): boolean {
  const trimmed = (id || '').trim();
  return Boolean(trimmed && !trimmed.startsWith('fm_') && !trimmed.startsWith('mgr_'));
}

export function GoogleFamilyPage() {
  const currentUser = useCurrentUser();
  const isAdmin = currentUser.role === 'admin';
  const canUseResin = isAdmin || Boolean(currentUser.resinAvailable);
  const defaultOutboundProxy = currentUser.defaultOutboundProxy;
  const defaultProxyRegion = defaultOutboundProxy?.regionLabel || defaultOutboundProxy?.regionCode || '';
  const [groups, setGroups] = useState<FamilyGroupDoc[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [localBusyAccounts, setLocalBusyAccounts] = useState<Record<string, number>>({});
  const [serverBusyAccounts, setServerBusyAccounts] = useState<string[]>([]);
  const [editorSaving, setEditorSaving] = useState(false);
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorError, setEditorError] = useState('');
  const [autoProxySaving, setAutoProxySaving] = useState(false);
  const [deleteSaving, setDeleteSaving] = useState(false);
  const [dissolveSaving, setDissolveSaving] = useState(false);
  const [stagingGroupIds, setStagingGroupIds] = useState<Record<string, boolean>>({});
  const [stoppingTaskIds, setStoppingTaskIds] = useState<Record<string, boolean>>({});
  const [loadError, setLoadError] = useState('');
  const [errorByGroup, setErrorByGroup] = useState<Record<string, string>>({});
  const [noticeByGroup, setNoticeByGroup] = useState<Record<string, NoticeBanner | null>>({});
  const [rejectedByGroup, setRejectedByGroup] = useState<Record<string, Record<string, string> | null>>({});

  const [inlineMembersText, setInlineMembersText] = useState('');
  const [inlineMemberProxyText, setInlineMemberProxyText] = useState('');

  const [editor, setEditor] = useState<FamilyEditor | null>(null);
  const [groupName, setGroupName] = useState('');
  const [editStatus, setEditStatus] = useState('pending');
  const [groupRegion, setGroupRegion] = useState('');
  const [editorManagerPlayRegionLabel, setEditorManagerPlayRegionLabel] = useState('');
  const [countryOptions, setCountryOptions] = useState<FamilyCountryOption[]>([]);
  const [rawCreds, setRawCreds] = useState('');
  const [createMembersText, setCreateMembersText] = useState('');
  const [memberProxyText, setMemberProxyText] = useState('');
  const [cardLine, setCardLine] = useState('');
  const [proxyMode, setProxyMode] = useState(isAdmin ? 'none' : 'manual');
  const [proxyLine, setProxyLine] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<FamilyGroupDoc | null>(null);
  const [dissolveTarget, setDissolveTarget] = useState<FamilyGroupDoc | null>(null);
  const [logTarget, setLogTarget] = useState<{ taskId: string; sessionId?: string; title?: string } | null>(null);

  const [autoMemberProxy, setAutoMemberProxy] = useState<FamilyAutoMemberProxyConfig>({
    mode: 'off',
    resinResidentialOnly: false,
    manualProxy: '',
  });
  const [autoProxyOpen, setAutoProxyOpen] = useState(false);
  const [autoProxyMode, setAutoProxyMode] = useState<FamilyAutoMemberProxyMode>('off');
  const [autoProxyResidentialOnly, setAutoProxyResidentialOnly] = useState(false);
  const [autoProxyManualLine, setAutoProxyManualLine] = useState('');
  const [autoPayAssignments, setAutoPayAssignments] = useState<AutoPayAssignment[]>([]);
  const [autoPaySites, setAutoPaySites] = useState<IntakeSiteAccount[]>([]);
  const [autoPayProxies, setAutoPayProxies] = useState<IntakeProxy[]>([]);
  const [autoPayEditor, setAutoPayEditor] = useState<AutoPayEditor | null>(null);
  const [autoPaySiteId, setAutoPaySiteId] = useState('');
  const [autoPayProxyId, setAutoPayProxyId] = useState('');
  const [autoPayEnabled, setAutoPayEnabled] = useState(true);
  const [autoPaySaving, setAutoPaySaving] = useState(false);
  const [autoPayError, setAutoPayError] = useState('');

  const refresh = useCallback(async () => {
    const payload = await googleAction<{
      items: FamilyGroupDoc[];
      autoMemberProxy?: FamilyAutoMemberProxyConfig;
      busyAccounts?: string[];
      countryOptions?: FamilyCountryOption[];
    }>('family-groups/list');
    const items = payload.items || [];
    setGroups(items);
    setServerBusyAccounts(payload.busyAccounts || []);
    if (payload.autoMemberProxy) {
      setAutoMemberProxy(payload.autoMemberProxy);
    }
    if (Array.isArray(payload.countryOptions) && payload.countryOptions.length > 0) {
      setCountryOptions(payload.countryOptions);
    }
    setSelectedId((current) => (items.some((item) => item.id === current) ? current : items[0]?.id || ''));
  }, []);

  const refreshAutoPay = useCallback(async () => {
    try {
      const payload = await googleAction<{ items?: AutoPayAssignment[]; sites?: IntakeSiteAccount[]; proxies?: IntakeProxy[] }>('account-intake/assignments/list', {});
      setAutoPayAssignments(payload.items || []);
      setAutoPaySites(payload.sites || []);
      setAutoPayProxies(payload.proxies || []);
    } catch {
      setAutoPayAssignments([]);
      setAutoPaySites([]);
      setAutoPayProxies([]);
    }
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
          setLoadError((err as Error).message || '加载家庭组失败');
        }
      } finally {
        if (!disposed) {
          setLoading(false);
          timer = window.setTimeout(() => void poll(), 3000);
        }
      }
    };
    void poll();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [refresh]);

  useEffect(() => {
    void refreshAutoPay();
    const timer = window.setInterval(() => void refreshAutoPay(), 5000);
    return () => window.clearInterval(timer);
  }, [refreshAutoPay]);

  const autoPayKey = (groupId: string, email: string) => `${groupId}:${normalizeAccountEmail(email)}`;

  const autoPayByAccount = useMemo(() => {
    const map = new Map<string, AutoPayAssignment>();
    for (const item of autoPayAssignments) {
      if (item.enabled && item.siteAccountId) {
        map.set(autoPayKey(item.groupId, item.email), item);
      }
    }
    return map;
  }, [autoPayAssignments]);

  const autoPaySiteName = useCallback(
    (assignment?: AutoPayAssignment): string => {
      if (!assignment) {
        return '';
      }
      const site = autoPaySites.find((item) => item.id === assignment.siteAccountId);
      return site ? site.name || site.username : '站点账号已删除';
    },
    [autoPaySites],
  );

  const openAutoPay = async (groupId: string, email: string, groupName: string) => {
    setAutoPayError('');
    setAutoPayEditor({ groupId, email, groupName });
    try {
      const payload = await googleAction<{ items?: AutoPayAssignment[]; sites?: IntakeSiteAccount[]; proxies?: IntakeProxy[] }>('account-intake/assignments/list', {});
      const assignments = payload.items || [];
      const sites = payload.sites || [];
      const proxies = payload.proxies || [];
      setAutoPayAssignments(assignments);
      setAutoPaySites(sites);
      setAutoPayProxies(proxies);
      const current = assignments.find((item) => item.groupId === groupId && normalizeAccountEmail(item.email) === normalizeAccountEmail(email));
      setAutoPaySiteId(current?.siteAccountId || '');
      setAutoPayProxyId(current?.proxyId || '');
      setAutoPayEnabled(current ? Boolean(current.enabled) : true);
    } catch (err) {
      setAutoPayError((err as Error).message || '读取自动跑付设置失败');
    }
  };

  const saveAutoPay = async (event: FormEvent) => {
    event.preventDefault();
    if (!autoPayEditor || !autoPaySiteId) {
      setAutoPayError('请选择一个站点账号');
      return;
    }
    setAutoPaySaving(true);
    setAutoPayError('');
    try {
      await googleAction('account-intake/assignments/save', {
        groupId: autoPayEditor.groupId,
        groupName: autoPayEditor.groupName,
        email: autoPayEditor.email,
        siteAccountId: autoPaySiteId,
        proxyId: autoPayProxyId,
        enabled: autoPayEnabled,
      });
      notify.success('自动跑付设置已保存');
      setAutoPayEditor(null);
      await refreshAutoPay();
    } catch (err) {
      setAutoPayError((err as Error).message || '保存自动跑付设置失败');
    } finally {
      setAutoPaySaving(false);
    }
  };

  const clearAutoPay = async () => {
    if (!autoPayEditor) {
      return;
    }
    setAutoPaySaving(true);
    setAutoPayError('');
    try {
      await googleAction('account-intake/assignments/delete', { groupId: autoPayEditor.groupId, email: autoPayEditor.email });
      notify.success('已清除自动跑付设置');
      setAutoPayEditor(null);
      await refreshAutoPay();
    } catch (err) {
      setAutoPayError((err as Error).message || '清除自动跑付设置失败');
    } finally {
      setAutoPaySaving(false);
    }
  };

  const editingAutoPayAssignment = useMemo(() => {
    if (!autoPayEditor) {
      return undefined;
    }
    return autoPayAssignments.find(
      (item) =>
        item.groupId === autoPayEditor.groupId &&
        normalizeAccountEmail(item.email) === normalizeAccountEmail(autoPayEditor.email),
    );
  }, [autoPayAssignments, autoPayEditor]);

  const updateAutoPayPushStatus = async (status: 'pushed' | '') => {
    if (!autoPayEditor || !autoPaySiteId) {
      return;
    }
    setAutoPaySaving(true);
    setAutoPayError('');
    try {
      await googleAction('account-intake/pushes/update', {
        siteAccountId: autoPaySiteId,
        email: autoPayEditor.email,
        status,
      });
      notify.success(status === 'pushed' ? '已标记为已上号' : '已重置为待上号');
      await refreshAutoPay();
    } catch (err) {
      setAutoPayError((err as Error).message || '更新上号状态失败');
    } finally {
      setAutoPaySaving(false);
    }
  };

  const busyAccountSet = useMemo(() => {
    const set = new Set<string>();
    for (const [email, count] of Object.entries(localBusyAccounts)) {
      if (count > 0) {
        set.add(email);
      }
    }
    for (const email of serverBusyAccounts) {
      const norm = normalizeAccountEmail(email);
      if (norm) {
        set.add(norm);
      }
    }
    for (const g of groups) {
      for (const m of g.members || []) {
        if (m.activeTaskId) {
          const norm = normalizeAccountEmail(m.email);
          if (norm) {
            set.add(norm);
          }
        }
      }
    }
    return set;
  }, [groups, localBusyAccounts, serverBusyAccounts]);

  const isAccountWaiting = useCallback(
    (email?: string): boolean => {
      const norm = normalizeAccountEmail(email);
      return Boolean(norm && busyAccountSet.has(norm));
    },
    [busyAccountSet],
  );

  const isGroupWaiting = useCallback(
    (group: FamilyGroupDoc): boolean => {
      if (isAccountWaiting(group.managerEmail)) {
        return true;
      }
      return (group.members || []).some((m) => isAccountWaiting(m.email));
    },
    [isAccountWaiting],
  );

  const withAccountsLock = useCallback(async <T,>(emails: Array<string | undefined>, fn: () => Promise<T>): Promise<T> => {
    const keys = Array.from(new Set(emails.map(normalizeAccountEmail).filter(Boolean)));
    if (keys.length > 0) {
      setLocalBusyAccounts((prev) => {
        const next = { ...prev };
        for (const key of keys) {
          next[key] = (next[key] || 0) + 1;
        }
        return next;
      });
    }
    try {
      return await fn();
    } finally {
      if (keys.length > 0) {
        setLocalBusyAccounts((prev) => {
          const next = { ...prev };
          for (const key of keys) {
            const remaining = (next[key] || 0) - 1;
            if (remaining <= 0) {
              delete next[key];
            } else {
              next[key] = remaining;
            }
          }
          return next;
        });
      }
    }
  }, []);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) {
      return groups;
    }
    return groups.filter((group) => {
      const eff = effectiveFamilyRegion(group);
      const noRegionText = !eff && (group.status === 'created' || (group.playRegion || '').toLowerCase() === 'none') ? '无地区' : '';
      return (
        group.managerEmail.toLowerCase().includes(q) ||
        group.name.toLowerCase().includes(q) ||
        (eff?.code || '').toLowerCase().includes(q) ||
        (eff?.label || '').toLowerCase().includes(q) ||
        (group.region || '').toLowerCase().includes(q) ||
        (group.regionLabel || '').toLowerCase().includes(q) ||
        (group.playRegion || '').toLowerCase().includes(q) ||
        (group.playRegionLabel || '').toLowerCase().includes(q) ||
        noRegionText.includes(q) ||
        (group.members || []).some((m) => m.email.toLowerCase().includes(q))
      );
    });
  }, [groups, search]);

  const activeGroup = useMemo(
    () => groups.find((item) => item.id === selectedId) || filteredGroups[0] || null,
    [groups, filteredGroups, selectedId],
  );

  const activeGroupId = activeGroup?.id || '';
  const activeNotice = activeGroupId ? noticeByGroup[activeGroupId] || null : null;
  const activeRejectedMap = activeGroupId ? rejectedByGroup[activeGroupId] || null : null;
  const activeError = (activeGroupId ? errorByGroup[activeGroupId] : '') || loadError;

  const setGroupError = (groupId: string, msg: string) => {
    if (!groupId) {
      setLoadError(msg);
      return;
    }
    setErrorByGroup((prev) => ({ ...prev, [groupId]: msg }));
  };

  const setGroupNotice = (groupId: string, next: NoticeBanner | null) => {
    if (!groupId) {
      return;
    }
    setNoticeByGroup((prev) => ({ ...prev, [groupId]: next }));
  };

  const setGroupRejected = (groupId: string, next: Record<string, string> | null) => {
    if (!groupId) {
      return;
    }
    setRejectedByGroup((prev) => ({ ...prev, [groupId]: next }));
  };

  const openAutoProxyModal = () => {
    setAutoProxyMode(autoMemberProxy.mode || 'off');
    setAutoProxyResidentialOnly(Boolean(autoMemberProxy.resinResidentialOnly));
    setAutoProxyManualLine(autoMemberProxy.manualProxy || '');
    setAutoProxyOpen(true);
  };

  const handleSaveAutoMemberProxy = async (event: FormEvent) => {
    event.preventDefault();
    const effectiveMode: FamilyAutoMemberProxyMode =
      autoProxyMode === 'resin' ? (canUseResin ? 'resin' : 'off') : autoProxyMode === 'manual' ? 'manual' : 'off';
    if (isAdmin && effectiveMode === 'manual' && !autoProxyManualLine.trim()) {
      notify.error('手动填写模式下请输入代理地址');
      return;
    }
    setAutoProxySaving(true);
    try {
      const res = await googleAction<{ config: FamilyAutoMemberProxyConfig }>('family-groups/auto-member-proxy/save', {
        mode: effectiveMode,
        resinResidentialOnly: canUseResin && effectiveMode === 'resin' ? autoProxyResidentialOnly : false,
        manualProxy: effectiveMode === 'manual' ? autoProxyManualLine.trim() : '',
      });
      if (res.config) {
        setAutoMemberProxy(res.config);
      }
      setAutoProxyOpen(false);
      notify.success('自动子号代理设置已保存');
    } catch (err) {
      notify.error((err as Error).message || '保存自动子号代理设置失败');
    } finally {
      setAutoProxySaving(false);
    }
  };

  const autoProxyButtonLabel =
    canUseResin && autoMemberProxy.mode === 'resin'
      ? autoMemberProxy.resinResidentialOnly
        ? '自动子号代理 · Resin 家宽'
        : '自动子号代理 · Resin'
      : autoMemberProxy.mode === 'manual'
        ? '自动子号代理 · 手动'
        : '自动子号代理';

  const regionSelectOptions = useMemo(
    () => [
      {
        value: '',
        label: editorManagerPlayRegionLabel ? `跟随母号地区（${editorManagerPlayRegionLabel}）` : '无地区（未设置）',
        searchText: '无地区 未设置 自动 跟随 母号 play default none clear',
      },
      ...countryOptions,
    ],
    [countryOptions, editorManagerPlayRegionLabel],
  );

  const openEditor = async (target: FamilyEditor) => {
    setEditorError('');
    setGroupName('');
    setEditStatus('pending');
    setGroupRegion('');
    setEditorManagerPlayRegionLabel('');
    setRawCreds('');
    setCreateMembersText('');
    setMemberProxyText('');
    setCardLine('');
    setProxyMode(isAdmin ? 'none' : 'manual');
    setProxyLine('');
    if (target.kind === 'create') {
      setEditor(target);
      return;
    }
    if (target.kind === 'confirm') {
      setEditorLoading(true);
      try {
        const res = await googleAction<{ member: FamilyMemberDoc }>('family-groups/member-detail', {
          groupId: target.groupId,
          email: target.email,
        });
        const m = res.member;
        const parts = [m.email, m.password, m.recoveryEmail, m.twoFactor].filter(Boolean);
        setRawCreds(parts.join('----'));
        setMemberProxyText(m.proxyLine || '');
      } catch {
        setRawCreds(target.email);
      } finally {
        setEditorLoading(false);
      }
      setEditor(target);
      return;
    }
    setEditorLoading(true);
    try {
      if (target.kind === 'manager') {
        const res = await googleAction<{ group: FamilyGroupDoc }>('family-groups/detail', { groupId: target.groupId });
        const g = res.group;
        setGroupName(g.name || '');
        setEditStatus(g.status === 'created' ? 'created' : 'pending');
        setGroupRegion(g.region || '');
        setEditorManagerPlayRegionLabel(hasValidPlayRegion(g) ? g.playRegionLabel || g.playRegion || '' : '');
        const parts = [g.managerEmail, g.managerPassword, g.managerRecovery, g.managerTwoFactor].filter(Boolean);
        setRawCreds(parts.join('----'));
        setCardLine(g.cardLine || '');
        setProxyMode(isAdmin ? g.proxyMode || 'none' : 'manual');
        setProxyLine(g.proxyLine || '');
      } else if (target.kind === 'member') {
        const res = await googleAction<{ member: FamilyMemberDoc }>('family-groups/member-detail', {
          groupId: target.groupId,
          memberId: target.memberId,
          email: target.email,
        });
        const m = res.member;
        setEditStatus(normalizedMemberStatus(m));
        const parts = [m.email, m.password, m.recoveryEmail, m.twoFactor].filter(Boolean);
        setRawCreds(parts.join('----'));
        setMemberProxyText(m.proxyLine || '');
      }
      setEditor(target);
    } catch (err) {
      notify.error((err as Error).message || '加载凭据失败');
    } finally {
      setEditorLoading(false);
    }
  };

  const runGroupAction = async <T = Record<string, unknown>>(
    action: string,
    payload: Record<string, unknown> = {},
    fallbackOp = 'full',
    lockEmails: Array<string | undefined> = [],
    targetGroup?: FamilyGroupDoc | null,
  ): Promise<T | null> => {
    const groupObj = targetGroup ?? activeGroup;
    const targetGroupId = String(payload.groupId || groupObj?.id || '');
    const targetManagerEmail = groupObj?.managerEmail || '';
    if (!targetGroupId) {
      return null;
    }
    return withAccountsLock(lockEmails, async () => {
      setGroupError(targetGroupId, '');
      try {
        const res = await googleAction<T>(`family-groups/${action}`, {
          groupId: targetGroupId,
          ...payload,
        });
        await refresh();
        setGroupNotice(targetGroupId, null);
        return res;
      } catch (err) {
        if (err instanceof ModuleActionError) {
          if (err.code === 'AUTH_REQUIRED') {
            const details =
              (err.details as { email?: string; memberEmails?: string[]; operation?: string } | undefined) || {};
            const payloadEmails = Array.isArray(payload.memberEmails)
              ? (payload.memberEmails as string[])
              : payload.memberEmail
                ? [String(payload.memberEmail)]
                : undefined;
            const resolvedMemberEmails = details.memberEmails?.length ? details.memberEmails : payloadEmails;
            setGroupNotice(targetGroupId, {
              message: err.message,
              authRequired: true,
              operation: details.operation || fallbackOp,
              targetEmail: details.email || (payload.email as string | undefined) || targetManagerEmail,
              memberEmails: resolvedMemberEmails,
              membersText: resolvedMemberEmails?.length ? undefined : (payload.membersText as string | undefined),
            });
            void refresh();
            return null;
          }
          if (err.code === 'CREDENTIALS_REQUIRED') {
            const details = (err.details as { email?: string } | undefined) || {};
            const email = (
              details.email ||
              (payload.memberEmail as string | undefined) ||
              (payload.email as string | undefined) ||
              ''
            ).trim();
            if (action === 'confirm-invite' && email) {
              await openEditor({ kind: 'confirm', groupId: targetGroupId, email, reason: err.message });
              return null;
            }
            if (targetManagerEmail && email.toLowerCase() === targetManagerEmail.toLowerCase()) {
              await openEditor({ kind: 'manager', groupId: targetGroupId, reason: err.message });
              return null;
            }
            if (action === 'check-antigravity' && email) {
              await openEditor({
                kind: 'member',
                groupId: targetGroupId,
                email,
                memberId: payload.memberId as string | undefined,
                reason: err.message,
              });
              return null;
            }
          }
        }
        const msg = (err as Error).message || '操作失败';
        setGroupError(targetGroupId, msg);
        notify.error(msg);
        return null;
      }
    });
  };

  const handleFetchGroupStatus = async (group: FamilyGroupDoc) => {
    const res = await runGroupAction<{ group: FamilyGroupDoc }>('refresh', { groupId: group.id }, 'login_refresh', [group.managerEmail], group);
    if (res?.group) {
      if (res.group.status === 'created') {
        const eff = effectiveFamilyRegion(res.group);
        const suffix = eff ? ` · 地区：${eff.label}` : ' · 无地区';
        notify.success(`获取组状态成功：已创建${suffix}，已同步成员列表`);
      } else {
        notify.success(`获取组状态成功：${familyStatusLabel(res.group.status)}`);
      }
    }
  };

  const handleCheckAntigravity = async (group: FamilyGroupDoc, member: FamilyMemberDoc) => {
    if (!member.email) {
      return;
    }
    const res = await runGroupAction<{
      group: FamilyGroupDoc;
      antigravityStatus?: string;
      banned?: boolean;
    }>(
      'check-antigravity',
      { groupId: group.id, memberId: member.id, memberEmail: member.email },
      'check_antigravity',
      [member.email],
      group,
    );
    if (res) {
      const label = antigravityStatusLabel(res.antigravityStatus);
      if (res.banned) {
        notify.error(`反重力检查：${member.email} · ${label}`);
      } else {
        notify.success(`反重力检查：${member.email} · ${label}`);
      }
    }
  };

  const handleDissolveFamily = async (target: FamilyGroupDoc) => {
    setDissolveSaving(true);
    try {
      const res = await runGroupAction<{
        group: FamilyGroupDoc;
        taskId?: string;
        sessionId?: string;
      }>('dissolve', { groupId: target.id }, 'delete', [target.managerEmail], target);
      setDissolveTarget(null);
      if (res?.taskId) {
        notify.success(`已在「谷歌工作台」启动解散家庭组任务：${target.managerEmail}`);
        setLogTarget({
          taskId: res.taskId,
          sessionId: res.sessionId,
          title: `解散家庭组 · ${target.managerEmail}`,
        });
      }
    } finally {
      setDissolveSaving(false);
    }
  };

  const handleProtocolInvite = async (
    group: FamilyGroupDoc,
    payload: { memberEmails?: string[]; membersText?: string; memberProxyText?: string; includeStaged?: boolean },
    clearInline = false,
  ) => {
    setGroupRejected(group.id, null);
    const res = await runGroupAction<ProtocolInviteResponse>(
      'protocol-invite',
      { groupId: group.id, ...payload },
      'invite',
      [group.managerEmail],
      group,
    );
    if (!res) {
      return;
    }
    const sentCount = (res.sent || []).length;
    const rejected = res.rejected && Object.keys(res.rejected).length > 0 ? res.rejected : null;
    if (rejected) {
      setGroupRejected(group.id, rejected);
    }
    if (clearInline && sentCount > 0) {
      setInlineMembersText('');
      setInlineMemberProxyText('');
    }
    if (sentCount > 0 && rejected) {
      notify.info(`已发送 ${sentCount} 个邀请，${Object.keys(rejected).length} 个被拒绝`);
    } else if (sentCount > 0) {
      notify.success(`已发送 ${sentCount} 个家庭邀请`);
    } else if (rejected) {
      notify.error('邀请被拒绝，请查看提示原因');
    }
  };

  const handleInlineStage = async (group: FamilyGroupDoc) => {
    if (!inlineMembersText.trim()) {
      notify.error('请输入至少一个子号邮箱或账号信息');
      return;
    }
    setStagingGroupIds((prev) => ({ ...prev, [group.id]: true }));
    try {
      const res = await runGroupAction(
        'stage-members',
        {
          groupId: group.id,
          membersText: inlineMembersText,
          memberProxyText: inlineMemberProxyText,
        },
        'full',
        [],
        group,
      );
      if (res) {
        setInlineMembersText('');
        setInlineMemberProxyText('');
        notify.success('已添加到家庭组成员列表');
      }
    } finally {
      setStagingGroupIds((prev) => ({ ...prev, [group.id]: false }));
    }
  };

  const handleConfirmInvite = async (group: FamilyGroupDoc, email: string) => {
    const res = await runGroupAction<ConfirmInviteResponse>(
      'confirm-invite',
      { groupId: group.id, email },
      'accept',
      [email],
      group,
    );
    if (!res) {
      return;
    }
    if (res.acceptedViaProtocol) {
      notify.success(
        res.usedAutoProxy
          ? `子号 ${email} 已通过自动子号代理确认加入家庭组`
          : `子号 ${email} 已通过协议直接确认加入家庭组`,
      );
      return;
    }
    if (res.taskId) {
      notify.success(`已在「谷歌工作台」启动子号 ${email} 的确认邀请任务`);
      setLogTarget({
        taskId: res.taskId,
        sessionId: res.sessionId,
        title: `确认邀请日志 · ${email}`,
      });
    }
  };

  const handleStopMemberTask = async (taskId: string) => {
    setStoppingTaskIds((prev) => ({ ...prev, [taskId]: true }));
    try {
      await googleAction('jobs/stop', { id: taskId });
      await refresh();
      notify.success('已发送停止请求');
    } catch (err) {
      notify.error((err as Error).message || '停止任务失败');
    } finally {
      setStoppingTaskIds((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
    }
  };

  const submitEditor = async (event: FormEvent) => {
    event.preventDefault();
    if (!editor) {
      return;
    }
    setEditorSaving(true);
    setEditorError('');
    try {
      if (editor.kind === 'create') {
        const created = await googleAction<{ group: FamilyGroupDoc }>('family-groups/create', {
          name: groupName,
          region: groupRegion,
          managerLine: rawCreds,
          membersText: createMembersText,
          memberProxyText,
          cardLine,
          proxyMode: isAdmin ? proxyMode : 'manual',
          proxyLine,
        });
        setEditor(null);
        await refresh();
        if (created.group?.id) {
          setSelectedId(created.group.id);
        }
        notify.success('家庭组已创建');
      } else if (editor.kind === 'manager') {
        await googleAction('family-groups/update', {
          id: editor.groupId,
          name: groupName,
          status: editStatus,
          region: groupRegion,
          managerLine: rawCreds,
          cardLine,
          proxyMode: isAdmin ? proxyMode : 'manual',
          proxyLine,
        });
        setEditor(null);
        await refresh();
        notify.success('母号信息与状态已更新');
      } else if (editor.kind === 'member') {
        await googleAction('family-groups/update-member', {
          groupId: editor.groupId,
          memberId: editor.memberId,
          email: editor.email,
          status: editStatus,
          memberLine: rawCreds,
          memberProxyText,
        });
        setEditor(null);
        await refresh();
        notify.success('成员信息与状态已更新');
      } else if (editor.kind === 'confirm') {
        const res = await withAccountsLock([editor.email], () =>
          googleAction<ConfirmInviteResponse>('family-groups/confirm-invite', {
            groupId: editor.groupId,
            email: editor.email,
            memberLine: rawCreds,
            memberProxyText,
          }),
        );
        setEditor(null);
        await refresh();
        if (res.acceptedViaProtocol) {
          notify.success(`子号 ${editor.email} 已通过协议直接确认加入家庭组`);
        } else if (res.taskId) {
          notify.success(`已在「谷歌工作台」启动子号 ${editor.email} 的确认邀请任务`);
          setLogTarget({
            taskId: res.taskId,
            sessionId: res.sessionId,
            title: `确认邀请日志 · ${editor.email}`,
          });
        }
      }
    } catch (err) {
      setEditorError((err as Error).message || '保存失败');
    } finally {
      setEditorSaving(false);
    }
  };

  const queueTaskFromNotice = async (group: FamilyGroupDoc, notice: NoticeBanner) => {
    const lockTarget = notice.targetEmail || group.managerEmail;
    await withAccountsLock([lockTarget], async () => {
      try {
        const res = await googleAction<{ taskId: string; sessionId: string }>('family-groups/queue-task', {
          groupId: group.id,
          operation: notice.operation || 'login_refresh',
          targetEmail: notice.targetEmail,
          memberEmails: notice.memberEmails,
          membersText: notice.membersText,
        });
        setGroupNotice(group.id, null);
        notify.success('已在「谷歌工作台」分组启动任务');
        await refresh();
        if (res.taskId) {
          setLogTarget({ taskId: res.taskId, sessionId: res.sessionId, title: `家庭任务日志 · ${lockTarget}` });
        }
      } catch (err) {
        notify.error((err as Error).message || '转任务失败');
      }
    });
  };

  const copyEmail = async (email: string) => {
    try {
      await navigator.clipboard.writeText(email);
      notify.success('邮箱已复制');
    } catch (err) {
      notify.error((err as Error).message || '复制失败');
    }
  };

  const isCreated = activeGroup?.status === 'created';
  const managerWaiting = isAccountWaiting(activeGroup?.managerEmail);
  const noticeTargetWaiting = activeNotice
    ? isAccountWaiting(activeNotice.targetEmail || activeGroup?.managerEmail)
    : false;
  const stagingActive = Boolean(activeGroup && stagingGroupIds[activeGroup.id]);
  const stagedMemberCount = useMemo(
    () =>
      (activeGroup?.members || []).filter(
        (m) => !m.isManager && Boolean(m.email) && normalizedMemberStatus(m) === 'staged',
      ).length,
    [activeGroup],
  );

  return (
    <div className="mail-service-wrap compact-page-wrap">
      <section className="card inbox-shell-card">
        <div className="google-family-layout">
          <aside className="inbox-account-panel google-family-sidebar">
            <div className="inbox-panel-head">
              <strong>家庭组列表</strong>
              <button type="button" className="pill-btn brand-pill-btn" onClick={() => void openEditor({ kind: 'create' })}>
                + 新建家庭组
              </button>
            </div>

            <label className="search-pill inbox-search" htmlFor="google-family-search">
              <input
                id="google-family-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="搜索母号、成员邮箱或地区"
                aria-label="搜索家庭组或成员"
                autoComplete="off"
              />
            </label>

            <div className={`inbox-account-list ${filteredGroups.length === 0 ? 'is-empty' : ''}`}>
              {loading ? (
                <div className="inbox-state">
                  <span className="mail-spinner" />
                  <strong>加载家庭组中...</strong>
                </div>
              ) : filteredGroups.length === 0 ? (
                <div className="inbox-state">
                  <strong>{search.trim() ? '未匹配到家庭组' : '暂无家庭组'}</strong>
                </div>
              ) : (
                filteredGroups.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`inbox-account-item ${activeGroup?.id === item.id ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedId(item.id);
                      setInlineMembersText('');
                      setInlineMemberProxyText('');
                    }}
                  >
                    <span className="google-family-item-title">{item.name || item.managerEmail}</span>
                    <div className="google-family-list-badges">
                      {isGroupWaiting(item) ? (
                        <span className="status-badge">等待中</span>
                      ) : null}
                      {(() => {
                        const eff = effectiveFamilyRegion(item);
                        if (eff) {
                          return <span className="plugin-field-badge tone-info">{eff.label}</span>;
                        }
                        if (item.status === 'created' || (item.playRegion || '').toLowerCase() === 'none') {
                          return <span className="status-badge">无地区</span>;
                        }
                        return null;
                      })()}
                      <span className={familyPlanBadgeClass(item.familyPlan)}>
                        {familyPlanLabel(item.familyPlan)}
                      </span>
                      <span className={antigravityStatusBadgeClass(item.antigravityStatus)}>
                        {antigravityStatusLabel(item.antigravityStatus)}
                      </span>
                      {item.managerCookieExpired ? (
                        <span className="plugin-field-badge tone-danger">失效</span>
                      ) : null}
                    </div>
                  </button>
                ))
              )}
            </div>
          </aside>

          <section className="inbox-detail-panel google-family-detail">
            {activeGroup ? (
              <>
                <div className="google-family-section">
                  <div className="pool-toolbar-row" style={{ flexWrap: 'wrap', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="text-btn"
                        style={{ padding: '4px 6px', fontSize: 15, color: '#24346b' }}
                        title="点击复制母号邮箱"
                        onClick={() => void copyEmail(activeGroup.managerEmail)}
                      >
                        <strong>{activeGroup.managerEmail}</strong>
                      </button>
                      <span className={isCreated ? 'plugin-field-badge tone-success' : 'status-badge'}>
                        {isCreated ? '已创建' : '未知'}
                      </span>
                      {(() => {
                        const eff = effectiveFamilyRegion(activeGroup);
                        if (eff) {
                          return <span className="plugin-field-badge tone-info">{eff.label}</span>;
                        }
                        if (isCreated || (activeGroup.playRegion || '').toLowerCase() === 'none') {
                          return <span className="status-badge">无地区</span>;
                        }
                        return null;
                      })()}
                      <span className={familyPlanBadgeClass(activeGroup.familyPlan)}>
                        {familyPlanLabel(activeGroup.familyPlan)}
                      </span>
                      <span className={antigravityStatusBadgeClass(activeGroup.antigravityStatus)}>
                        {antigravityStatusLabel(activeGroup.antigravityStatus)}
                      </span>
                      {activeGroup.managerCookieExpired ? (
                        <span className="plugin-field-badge tone-danger">失效</span>
                      ) : null}
                      <span className="status-badge">
                        席位 {activeGroup.usedSlots || 0}/6 · 剩余 {activeGroup.remainingSlots}
                      </span>
                      {activeGroup.proxyLine ? (
                        <span className="pool-muted" style={{ marginTop: 0 }} title={activeGroup.proxyLine}>
                          代理：{activeGroup.proxyLine}
                        </span>
                      ) : null}
                      {activeGroup.familyJoinedAt ? (
                        <span className="pool-muted" style={{ marginTop: 0 }}>
                          入组时间：{activeGroup.familyJoinedAt}
                        </span>
                      ) : null}
                      {activeGroup.familyHistory ? (
                        <span className="pool-muted" style={{ marginTop: 0 }}>
                          历史：{activeGroup.familyHistory}
                        </span>
                      ) : null}
                    </div>
                    {activeGroup.lastRefreshedAt ? (
                      <span className="pool-muted" style={{ marginTop: 0 }}>
                        最近刷新：{formatTime(activeGroup.lastRefreshedAt)}
                      </span>
                    ) : null}
                  </div>

                  <div className="pool-toolbar-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <div className="pool-tab-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                      {!isCreated ? (
                        <button
                          type="button"
                          className="pill-btn brand-pill-btn"
                          disabled={managerWaiting}
                          onClick={() =>
                            void runGroupAction(
                              'protocol-create',
                              { groupId: activeGroup.id },
                              'create',
                              [activeGroup.managerEmail],
                              activeGroup,
                            )
                          }
                        >
                          {withWaitLabel('创建家庭组', managerWaiting)}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="pill-btn"
                        disabled={managerWaiting}
                        onClick={() => void handleFetchGroupStatus(activeGroup)}
                      >
                        {withWaitLabel('获取组状态', managerWaiting)}
                      </button>
                      <button
                        type="button"
                        className="pill-btn ghost-pill-btn"
                        disabled={!activeGroup.lastTaskId}
                        onClick={() =>
                          activeGroup.lastTaskId &&
                          setLogTarget({
                            taskId: activeGroup.lastTaskId,
                            sessionId: activeGroup.lastSessionId,
                            title: `任务日志 · ${activeGroup.managerEmail}`,
                          })
                        }
                      >
                        任务日志
                      </button>
                      <button
                        type="button"
                        className={autoMemberProxy.mode !== 'off' ? 'pill-btn brand-pill-btn' : 'pill-btn'}
                        onClick={openAutoProxyModal}
                        title={canUseResin ? '子号接受邀请时先使用子号代理，无代理或加入失败时自动尝试此代理（Resin 自动跟随家庭组地区）' : '子号接受邀请时先使用子号代理，无代理或加入失败时自动尝试此代理'}
                      >
                        {autoProxyButtonLabel}
                      </button>
                      <button
                        type="button"
                        className="pill-btn danger-pill-btn"
                        onClick={() => setDeleteTarget(activeGroup)}
                      >
                        删除家庭组
                      </button>
                      {activeNotice?.authRequired ? (
                        <div className="google-family-auth-inline">
                          <span>
                            {!activeNotice.targetEmail ||
                            activeNotice.targetEmail.toLowerCase() === activeGroup.managerEmail.toLowerCase()
                              ? '母号 Cookie 已失效，是否使用任务运行？'
                              : `子号（${activeNotice.targetEmail}）Cookie 已失效，是否使用任务运行？`}
                          </span>
                          <button
                            type="button"
                            className="pill-btn brand-pill-btn"
                            disabled={noticeTargetWaiting}
                            onClick={() => void queueTaskFromNotice(activeGroup, activeNotice)}
                          >
                            {withWaitLabel('使用任务运行', noticeTargetWaiting)}
                          </button>
                          <button
                            type="button"
                            className="text-btn"
                            onClick={() => setGroupNotice(activeGroup.id, null)}
                          >
                            取消
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>

                {activeRejectedMap ? (
                  <div className="google-family-banner tone-error" style={{ alignItems: 'flex-start' }}>
                    <div>
                      <strong>部分成员邀请被拒绝：</strong>
                      {Object.entries(activeRejectedMap).map(([em, reason]) => (
                        <div key={em}>
                          {em}：{reason}
                        </div>
                      ))}
                    </div>
                    <button type="button" className="text-btn danger-text-btn" onClick={() => setGroupRejected(activeGroup.id, null)}>
                      关闭
                    </button>
                  </div>
                ) : null}

                {activeError ? (
                  <div role="alert" className="google-family-banner tone-error">
                    <span>{activeError}</span>
                  </div>
                ) : null}

                <div className="google-family-section">
                  <div className="pool-table-shell">
                    <table className="pool-table">
                      <thead>
                        <tr>
                          <th style={{ width: 280 }}>账号</th>
                          <th style={{ width: 84 }}>角色</th>
                          <th style={{ width: 96 }}>状态</th>
                          <th style={{ width: 104 }}>反重力状态</th>
                          <th style={{ minWidth: 240, textAlign: 'right' }}>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(activeGroup.members || []).map((member) => {
                          const status = normalizedMemberStatus(member);
                          const runningTaskId = member.activeTaskId || '';
                          const displayAccount = member.email || member.id;
                          const memberWaiting = isAccountWaiting(member.email);
                          const stoppingThis = Boolean(runningTaskId && stoppingTaskIds[runningTaskId]);
                          const autoPay = autoPayByAccount.get(autoPayKey(activeGroup.id, member.email));
                          return (
                            <tr key={member.id || member.email}>
                              <td>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                  <button
                                    type="button"
                                    className="text-btn"
                                    style={{ padding: 0, color: '#24346b' }}
                                    title="点击复制账号"
                                    onClick={() => void copyEmail(displayAccount)}
                                  >
                                    {member.isManager ? <strong>{displayAccount}</strong> : displayAccount}
                                  </button>
                                  {member.proxyLine ? (
                                    <span className="status-badge" title={member.proxyLine}>
                                      {member.isManager ? '组代理' : '独立代理'}
                                    </span>
                                  ) : null}
                                  {autoPay ? (() => {
                                    const pushMeta = autoPayPushMeta(autoPay.pushStatus);
                                    const siteLabel = autoPaySiteName(autoPay);
                                    const titleParts = [`${pushMeta.label} → ${siteLabel}`];
                                    if (autoPay.lastError) {
                                      titleParts.push(autoPay.lastError);
                                    }
                                    return (
                                      <span className={pushMeta.className} title={titleParts.join(' · ')}>
                                        {pushMeta.label} · {siteLabel}
                                      </span>
                                    );
                                  })() : null}
                                </div>
                                {member.lastError ? (
                                  <div className="pool-muted" style={{ color: '#b42334' }}>
                                    {member.lastError}
                                  </div>
                                ) : null}
                              </td>
                              <td>
                                <span className={member.isManager ? 'plugin-field-badge tone-success' : 'status-badge'}>
                                  {member.isManager ? '母号' : '子成员'}
                                </span>
                              </td>
                              <td>
                                {member.isManager ? (
                                  <span className={isCreated ? 'plugin-field-badge tone-success' : 'status-badge'}>
                                    {isCreated ? '已创建' : '未知'}
                                  </span>
                                ) : (
                                  <span className={status === 'joined' ? 'plugin-field-badge tone-success' : 'status-badge'}>
                                    {memberStatusLabel(status)}
                                  </span>
                                )}
                              </td>
                              <td>
                                <span
                                  className={antigravityStatusBadgeClass(
                                    member.isManager
                                      ? member.antigravityStatus || activeGroup.antigravityStatus
                                      : member.antigravityStatus,
                                  )}
                                >
                                  {antigravityStatusLabel(
                                    member.isManager
                                      ? member.antigravityStatus || activeGroup.antigravityStatus
                                      : member.antigravityStatus,
                                  )}
                                </span>
                              </td>
                              <td>
                                <div className="pool-action-buttons" style={{ gap: 6, flexWrap: 'wrap' }}>
                                  {member.isManager ? (
                                    <>
                                      <button
                                        type="button"
                                        className="text-btn"
                                        disabled={!member.email}
                                        onClick={() => void openAutoPay(activeGroup.id, member.email, activeGroup.name || activeGroup.managerEmail)}
                                      >
                                        自动跑付
                                      </button>
                                      {runningTaskId ? (
                                        <>
                                          <span className="status-badge">执行中</span>
                                          <button
                                            type="button"
                                            className="text-btn danger-text-btn"
                                            disabled={stoppingThis}
                                            onClick={() => void handleStopMemberTask(runningTaskId)}
                                          >
                                            停止
                                          </button>
                                        </>
                                      ) : null}
                                      <button
                                        type="button"
                                        className="text-btn"
                                        disabled={managerWaiting || !member.email}
                                        onClick={() => void handleCheckAntigravity(activeGroup, member)}
                                      >
                                        {withWaitLabel('检查反重力', managerWaiting)}
                                      </button>
                                      <button
                                        type="button"
                                        className="text-btn"
                                        disabled={editorLoading}
                                        onClick={() => void openEditor({ kind: 'manager', groupId: activeGroup.id })}
                                      >
                                        编辑
                                      </button>
                                      {activeGroup.lastTaskId ? (
                                        <button
                                          type="button"
                                          className="text-btn"
                                          onClick={() =>
                                            setLogTarget({
                                              taskId: activeGroup.lastTaskId!,
                                              sessionId: activeGroup.lastSessionId,
                                              title: `任务日志 · ${member.email}`,
                                            })
                                          }
                                        >
                                          日志
                                        </button>
                                      ) : null}
                                      {isCreated && !runningTaskId ? (
                                        <button
                                          type="button"
                                          className="text-btn danger-text-btn"
                                          disabled={managerWaiting}
                                          onClick={() => setDissolveTarget(activeGroup)}
                                        >
                                          {withWaitLabel('解散家庭组', managerWaiting)}
                                        </button>
                                      ) : null}
                                    </>
                                  ) : runningTaskId ? (
                                    <>
                                      <span className="status-badge">执行中</span>
                                      <button
                                        type="button"
                                        className="text-btn danger-text-btn"
                                        disabled={stoppingThis}
                                        onClick={() => void handleStopMemberTask(runningTaskId)}
                                      >
                                        停止
                                      </button>
                                      <button
                                        type="button"
                                        className="text-btn"
                                        onClick={() =>
                                          setLogTarget({
                                            taskId: runningTaskId,
                                            sessionId: member.lastSessionId,
                                            title: `成员日志 · ${displayAccount}`,
                                          })
                                        }
                                      >
                                        日志
                                      </button>
                                    </>
                                  ) : status === 'staged' ? (
                                    <>
                                      <button
                                        type="button"
                                        className="text-btn"
                                        disabled={!member.email}
                                        onClick={() => void openAutoPay(activeGroup.id, member.email, activeGroup.name || activeGroup.managerEmail)}
                                      >
                                        自动跑付
                                      </button>
                                      <button
                                        type="button"
                                        className="pill-btn"
                                        disabled={managerWaiting}
                                        onClick={() => void handleProtocolInvite(activeGroup, { memberEmails: [member.email] })}
                                      >
                                        {withWaitLabel('邀请', managerWaiting)}
                                      </button>
                                      <button
                                        type="button"
                                        className="text-btn"
                                        disabled={memberWaiting || !member.email}
                                        onClick={() => void handleCheckAntigravity(activeGroup, member)}
                                      >
                                        {withWaitLabel('检查反重力', memberWaiting)}
                                      </button>
                                      <button
                                        type="button"
                                        className="text-btn"
                                        disabled={editorLoading}
                                        onClick={() =>
                                          void openEditor({
                                            kind: 'member',
                                            groupId: activeGroup.id,
                                            email: member.email,
                                            memberId: member.id,
                                          })
                                        }
                                      >
                                        编辑
                                      </button>
                                      <button
                                        type="button"
                                        className="text-btn danger-text-btn"
                                        onClick={() =>
                                          void runGroupAction(
                                            'remove-member',
                                            { groupId: activeGroup.id, memberId: member.id, email: member.email },
                                            'full',
                                            [],
                                            activeGroup,
                                          )
                                        }
                                      >
                                        移除
                                      </button>
                                    </>
                                  ) : status === 'invited' ? (
                                    <>
                                      <button
                                        type="button"
                                        className="text-btn"
                                        disabled={!member.email}
                                        onClick={() => void openAutoPay(activeGroup.id, member.email, activeGroup.name || activeGroup.managerEmail)}
                                      >
                                        自动跑付
                                      </button>
                                      <button
                                        type="button"
                                        className="pill-btn"
                                        disabled={memberWaiting || !member.email}
                                        onClick={() => void handleConfirmInvite(activeGroup, member.email)}
                                      >
                                        {withWaitLabel('确认邀请', memberWaiting)}
                                      </button>
                                      <button
                                        type="button"
                                        className="text-btn"
                                        disabled={memberWaiting || !member.email}
                                        onClick={() => void handleCheckAntigravity(activeGroup, member)}
                                      >
                                        {withWaitLabel('检查反重力', memberWaiting)}
                                      </button>
                                      <button
                                        type="button"
                                        className="text-btn"
                                        disabled={editorLoading}
                                        onClick={() =>
                                          void openEditor({
                                            kind: 'member',
                                            groupId: activeGroup.id,
                                            email: member.email,
                                            memberId: member.id,
                                          })
                                        }
                                      >
                                        编辑
                                      </button>
                                      {member.lastTaskId ? (
                                        <button
                                          type="button"
                                          className="text-btn"
                                          onClick={() =>
                                            setLogTarget({
                                              taskId: member.lastTaskId!,
                                              sessionId: member.lastSessionId,
                                              title: `成员日志 · ${displayAccount}`,
                                            })
                                          }
                                        >
                                          日志
                                        </button>
                                      ) : null}
                                      <button
                                        type="button"
                                        className="text-btn danger-text-btn"
                                        disabled={managerWaiting}
                                        onClick={() =>
                                          void runGroupAction(
                                            'protocol-remove',
                                            {
                                              groupId: activeGroup.id,
                                              memberId: member.id,
                                              memberKind: member.kind || 'invitation',
                                              memberEmail: member.email,
                                            },
                                            'remove',
                                            [activeGroup.managerEmail],
                                            activeGroup,
                                          )
                                        }
                                      >
                                        {withWaitLabel(isRealGoogleId(member.id) ? '撤回邀请' : '移除', managerWaiting)}
                                      </button>
                                    </>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        className="text-btn"
                                        disabled={!member.email}
                                        onClick={() => void openAutoPay(activeGroup.id, member.email, activeGroup.name || activeGroup.managerEmail)}
                                      >
                                        自动跑付
                                      </button>
                                      <button
                                        type="button"
                                        className="text-btn"
                                        disabled={memberWaiting || !member.email}
                                        onClick={() => void handleCheckAntigravity(activeGroup, member)}
                                      >
                                        {withWaitLabel('检查反重力', memberWaiting)}
                                      </button>
                                      <button
                                        type="button"
                                        className="text-btn"
                                        disabled={editorLoading}
                                        onClick={() =>
                                          void openEditor({
                                            kind: 'member',
                                            groupId: activeGroup.id,
                                            email: member.email,
                                            memberId: member.id,
                                          })
                                        }
                                      >
                                        编辑
                                      </button>
                                      {member.lastTaskId ? (
                                        <button
                                          type="button"
                                          className="text-btn"
                                          onClick={() =>
                                            setLogTarget({
                                              taskId: member.lastTaskId!,
                                              sessionId: member.lastSessionId,
                                              title: `成员日志 · ${displayAccount}`,
                                            })
                                          }
                                        >
                                          日志
                                        </button>
                                      ) : null}
                                      <button
                                        type="button"
                                        className="text-btn danger-text-btn"
                                        disabled={managerWaiting}
                                        onClick={() =>
                                          void runGroupAction(
                                            'protocol-remove',
                                            {
                                              groupId: activeGroup.id,
                                              memberId: member.id,
                                              memberKind: member.kind || 'member',
                                              memberEmail: member.email,
                                            },
                                            'remove',
                                            [activeGroup.managerEmail],
                                            activeGroup,
                                          )
                                        }
                                      >
                                        {withWaitLabel('踢出', managerWaiting)}
                                      </button>
                                    </>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        {(activeGroup.members || []).length === 0 ? (
                          <tr>
                            <td colSpan={5} className="pool-muted">
                              暂无成员，可先创建家庭组，或在下方随时添加 / 邀请子号
                            </td>
                          </tr>
                        ) : null}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="google-family-section">
                  <div className="pool-toolbar-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <strong style={{ color: '#25345f', fontSize: 14 }}>+ 添加 / 邀请新成员</strong>
                    <span className="pool-muted" style={{ marginTop: 0 }}>
                      支持纯邮箱或完整账号（邮箱----密码----辅助邮箱----2FA）
                    </span>
                  </div>
                  <div className="account-single-grid">
                    <label className="task-form-field">
                      <span>新成员账号（每行一个）</span>
                      <textarea
                        rows={3}
                        value={inlineMembersText}
                        onChange={(event) => setInlineMembersText(event.target.value)}
                        placeholder={'member1@gmail.com\nmember2@gmail.com----password----recovery@example.com----2FA'}
                        autoComplete="off"
                      />
                    </label>
                    <label className="task-form-field">
                      <span>子号代理（可选，留空继承家庭组代理）</span>
                      <textarea
                        rows={3}
                        value={inlineMemberProxyText}
                        onChange={(event) => setInlineMemberProxyText(event.target.value)}
                        placeholder="留空继承家庭组代理；填 1 条共用或与子号行数一致"
                        autoComplete="off"
                      />
                    </label>
                  </div>
                  <div className="account-editor-actions" style={{ justifyContent: 'flex-end', gap: 8 }}>
                    <button
                      type="button"
                      className="pill-btn ghost-pill-btn"
                      disabled={stagingActive || !inlineMembersText.trim()}
                      onClick={() => void handleInlineStage(activeGroup)}
                    >
                      仅入组
                    </button>
                    <button
                      type="button"
                      className="pill-btn brand-pill-btn"
                      disabled={managerWaiting || (!inlineMembersText.trim() && stagedMemberCount === 0)}
                      onClick={() =>
                        void handleProtocolInvite(
                          activeGroup,
                          {
                            membersText: inlineMembersText,
                            memberProxyText: inlineMemberProxyText,
                            includeStaged: true,
                          },
                          true,
                        )
                      }
                    >
                      {withWaitLabel(
                        stagedMemberCount > 0 && !inlineMembersText.trim()
                          ? `批量发送邀请（${stagedMemberCount}）`
                          : '批量发送邀请',
                        managerWaiting,
                      )}
                    </button>
                  </div>
                </div>

                <div className="google-family-section">
                  <div className="pool-toolbar-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <strong style={{ color: '#25345f', fontSize: 14 }}>踢出历史</strong>
                      <span className="status-badge">{(activeGroup.removedMembers || []).length} 条</span>
                    </div>
                    {(activeGroup.removedMembers || []).length > 0 ? (
                      <button
                        type="button"
                        className="text-btn danger-text-btn"
                        onClick={() =>
                          void runGroupAction(
                            'remove-history',
                            { groupId: activeGroup.id, status: 'clear_all' },
                            'full',
                            [],
                            activeGroup,
                          )
                        }
                      >
                        清空历史
                      </button>
                    ) : null}
                  </div>
                  <div className="pool-table-shell">
                    <table className="pool-table">
                      <thead>
                        <tr>
                          <th>账号</th>
                          <th style={{ width: 108 }}>类型</th>
                          <th style={{ width: 170 }}>时间</th>
                          <th style={{ width: 96, textAlign: 'right' }}>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(activeGroup.removedMembers || []).map((item) => (
                          <tr key={item.id}>
                            <td>
                              <button
                                type="button"
                                className="text-btn"
                                style={{ padding: 0, color: '#24346b' }}
                                title="点击复制账号"
                                onClick={() => void copyEmail(item.email)}
                              >
                                {item.email}
                              </button>
                            </td>
                            <td>
                              <span className="status-badge">{item.reason || '踢出'}</span>
                            </td>
                            <td className="pool-muted" style={{ marginTop: 0 }}>
                              {item.removedAt ? formatTime(item.removedAt) : '—'}
                            </td>
                            <td>
                              <div className="pool-action-buttons">
                                <button
                                  type="button"
                                  className="text-btn danger-text-btn"
                                  onClick={() =>
                                    void runGroupAction(
                                      'remove-history',
                                      { groupId: activeGroup.id, memberId: item.id },
                                      'full',
                                      [],
                                      activeGroup,
                                    )
                                  }
                                >
                                  删除
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                        {(activeGroup.removedMembers || []).length === 0 ? (
                          <tr>
                            <td colSpan={4} className="pool-muted">
                              暂无踢出历史
                            </td>
                          </tr>
                        ) : null}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ) : (
              <div className="inbox-state">
                <strong>选择或新建家庭组以管理成员</strong>
              </div>
            )}
          </section>
        </div>
      </section>

      {editor ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setEditor(null)}>
          <form
            autoComplete="off"
            className="pool-modal task-create-modal"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => void submitEditor(event)}
          >
            <ModalTitleBar
              title={
                editor.kind === 'create'
                  ? '新建家庭组'
                  : editor.kind === 'manager'
                    ? '编辑母号信息与状态'
                    : editor.kind === 'confirm'
                      ? `补录凭据并确认邀请 · ${editor.email}`
                      : `编辑子成员 · ${editor.email || editor.memberId || ''}`
              }
              onClose={() => setEditor(null)}
            />
            {editor.kind === 'confirm' ||
            ((editor.kind === 'manager' || editor.kind === 'member') && editor.reason) ? (
              <div className="google-family-banner tone-warn">{editor.reason}</div>
            ) : null}
            {editorError ? (
              <div role="alert" className="google-family-banner tone-error">
                {editorError}
              </div>
            ) : null}
            {editor.kind === 'manager' ? (
              <label className="task-form-field">
                <span>家庭组状态</span>
                <ThemedSelect value={editStatus} options={GROUP_STATUS_OPTIONS} onChange={setEditStatus} />
              </label>
            ) : null}
            {editor.kind === 'member' ? (
              <label className="task-form-field">
                <span>成员状态</span>
                <ThemedSelect value={editStatus} options={MEMBER_STATUS_OPTIONS} onChange={setEditStatus} />
              </label>
            ) : null}
            {editor.kind === 'create' || editor.kind === 'manager' ? (
              <>
                <label className="task-form-field">
                  <span>家庭组名称（可选）</span>
                  <input
                    value={groupName}
                    onChange={(event) => setGroupName(event.target.value)}
                    placeholder="默认使用母号邮箱"
                    autoComplete="off"
                  />
                </label>
                <label className="task-form-field">
                  <span>地区设置（母号无地区时生效，可选）</span>
                  <ThemedSelect
                    value={groupRegion}
                    options={regionSelectOptions}
                    onChange={setGroupRegion}
                    searchable
                    placeholder={editorManagerPlayRegionLabel ? `跟随母号地区（${editorManagerPlayRegionLabel}）` : '无地区（未设置）'}
                    searchPlaceholder="搜索国家"
                  />
                </label>
              </>
            ) : null}
            <label className="task-form-field">
              <span>
                {editor.kind === 'confirm'
                  ? '子号完整凭据（邮箱----密码----辅助邮箱----2FA）'
                  : editor.kind === 'member'
                    ? '子号邮箱或完整凭据（支持纯邮箱或 邮箱----密码----辅助邮箱----2FA）'
                    : '母号邮箱或完整凭据（支持纯邮箱或 邮箱----密码----辅助邮箱----2FA）'}
              </span>
              <textarea
                required={editor.kind !== 'member'}
                rows={3}
                value={rawCreds}
                onChange={(event) => setRawCreds(event.target.value)}
                placeholder={
                  editor.kind === 'confirm'
                    ? 'member@gmail.com----password----recovery@example.com----2FA'
                    : 'user@gmail.com 或 user@gmail.com----password----recovery@example.com----2FA'
                }
                autoComplete="off"
              />
            </label>
            {editor.kind === 'create' ? (
              <>
                <label className="task-form-field">
                  <span>预存子号账号（可选，最多 5 个，每行一个，支持纯邮箱或完整凭据）</span>
                  <textarea
                    rows={3}
                    value={createMembersText}
                    onChange={(event) => setCreateMembersText(event.target.value)}
                    placeholder={'member1@gmail.com\nmember2@gmail.com----password----recovery@example.com----2FA'}
                    autoComplete="off"
                  />
                </label>
                <label className="task-form-field">
                  <span>预存子号代理（可选，留空继承家庭组代理）</span>
                  <textarea
                    rows={2}
                    value={memberProxyText}
                    onChange={(event) => setMemberProxyText(event.target.value)}
                    placeholder="填 1 条共用或与预存子号行数一致"
                    autoComplete="off"
                  />
                </label>
              </>
            ) : null}
            {editor.kind === 'member' || editor.kind === 'confirm' ? (
              <label className="task-form-field">
                <span>子号代理（可选，留空继承家庭组代理）</span>
                <input
                  value={memberProxyText}
                  onChange={(event) => setMemberProxyText(event.target.value)}
                  placeholder="http://user:pass@host:port 或留空继承家庭组代理"
                  autoComplete="off"
                />
              </label>
            ) : null}
            {editor.kind === 'create' || editor.kind === 'manager' ? (
              <>
                <label className="task-form-field">
                  <span>绑卡信息（可选）</span>
                  <input type="password" value={cardLine} onChange={(event) => setCardLine(event.target.value)} autoComplete="off" />
                </label>
                <label className="task-form-field">
                  <span>代理模式</span>
                  <ThemedSelect
                    value={isAdmin ? proxyMode : 'manual'}
                    options={isAdmin ? PROXY_MODE_OPTIONS.filter((o) => o.value !== 'resin') : PROXY_MODE_OPTIONS.filter((o) => o.value === 'manual')}
                    onChange={setProxyMode}
                  />
                </label>
                {(isAdmin ? proxyMode : 'manual') === 'manual' ? (
                  <label className="task-form-field">
                    <span>代理地址</span>
                    <input value={proxyLine} onChange={(event) => setProxyLine(event.target.value)} placeholder="http://user:pass@host:port" autoComplete="off" />
                    {!isAdmin && !proxyLine.trim() ? (
                      <em className="pool-muted" role="status">
                        {defaultOutboundProxy?.available && defaultProxyRegion
                          ? `未填写时将回退系统默认代理（地区：${defaultProxyRegion}）`
                          : '系统未配置默认代理，请填写手动代理'}
                      </em>
                    ) : null}
                  </label>
                ) : null}
              </>
            ) : null}
            <div className="modal-actions">
              <button type="button" onClick={() => setEditor(null)}>
                取消
              </button>
              <button type="submit" className="modal-primary-btn" disabled={editorSaving}>
                {editorSaving ? '处理中…' : editor.kind === 'confirm' ? '保存并确认邀请' : '保存'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {deleteTarget ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setDeleteTarget(null)}>
          <div className="pool-modal pool-modal-compact" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
            <ModalTitleBar title="删除家庭组" onClose={() => setDeleteTarget(null)} />
            <p className="task-group-delete-text">确认删除家庭组「{deleteTarget.managerEmail}」？</p>
            <div className="modal-actions">
              <button type="button" onClick={() => setDeleteTarget(null)} disabled={deleteSaving}>
                取消
              </button>
              <button
                type="button"
                className="modal-danger-btn"
                disabled={deleteSaving}
                onClick={() => {
                  setDeleteSaving(true);
                  void runGroupAction('delete', { groupId: deleteTarget.id }, 'full', [], deleteTarget)
                    .then((res) => {
                      if (res) {
                        setDeleteTarget(null);
                        notify.success('家庭组已删除');
                      }
                    })
                    .finally(() => setDeleteSaving(false));
                }}
              >
                {deleteSaving ? '删除中…' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {dissolveTarget ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setDissolveTarget(null)}>
          <div className="pool-modal pool-modal-compact" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
            <ModalTitleBar title="解散家庭组" onClose={() => setDissolveTarget(null)} />
            <p className="task-group-delete-text">
              确认解散「{dissolveTarget.managerEmail}」的 Google 家庭组？该操作需要 Google 二次验证，将通过「谷歌工作台」任务执行，解散后所有成员会被移出并同步重置账号池状态。
            </p>
            <div className="modal-actions">
              <button type="button" onClick={() => setDissolveTarget(null)} disabled={dissolveSaving}>
                取消
              </button>
              <button
                type="button"
                className="modal-danger-btn"
                disabled={dissolveSaving || isAccountWaiting(dissolveTarget.managerEmail)}
                onClick={() => void handleDissolveFamily(dissolveTarget)}
              >
                {dissolveSaving
                  ? '启动中…'
                  : withWaitLabel('确认解散', isAccountWaiting(dissolveTarget.managerEmail))}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {autoProxyOpen ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setAutoProxyOpen(false)}>
          <form
            className="pool-modal pool-modal-compact"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => void handleSaveAutoMemberProxy(event)}
          >
            <ModalTitleBar title="自动子号代理设置" onClose={() => setAutoProxyOpen(false)} />
            <label className="task-form-field">
              <span>代理来源（选择非关闭即开启）</span>
              <ThemedSelect
                value={canUseResin ? autoProxyMode : autoProxyMode === 'resin' ? 'off' : autoProxyMode}
                options={canUseResin ? AUTO_MEMBER_PROXY_MODE_OPTIONS : AUTO_MEMBER_PROXY_MODE_OPTIONS.filter((option) => option.value !== 'resin')}
                onChange={(value) => setAutoProxyMode(value as FamilyAutoMemberProxyMode)}
              />
            </label>
            {canUseResin && autoProxyMode === 'resin' ? (
              <label className="task-checkbox-field" style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
                <input
                  type="checkbox"
                  checked={autoProxyResidentialOnly}
                  onChange={(event) => setAutoProxyResidentialOnly(event.target.checked)}
                />
                <span>仅选择家宽出口</span>
              </label>
            ) : null}
            {autoProxyMode === 'manual' ? (
              <label className="task-form-field">
                <span>{isAdmin ? '代理地址' : '代理地址（留空回退默认代理）'}</span>
                <input
                  value={autoProxyManualLine}
                  onChange={(event) => setAutoProxyManualLine(event.target.value)}
                  placeholder="http://user:pass@host:port 或 socks5://host:port"
                  autoComplete="off"
                />
                {!isAdmin && !autoProxyManualLine.trim() ? (
                  <em className="pool-muted" role="status">
                    {defaultOutboundProxy?.available && defaultProxyRegion
                      ? `未填写时将回退系统默认代理（地区：${defaultProxyRegion}）`
                      : '系统未配置默认代理，请填写手动代理'}
                  </em>
                ) : null}
              </label>
            ) : null}
            <p className="pool-muted" style={{ marginTop: 8, marginBottom: 0 }}>
              {canUseResin && autoProxyMode === 'resin'
                ? '开启后，子号接受邀请先使用子号代理；无代理或加入失败时，自动按当前家庭组地区获取 Resin 代理重试。'
                : autoProxyMode === 'manual'
                  ? '开启后，子号接受邀请先使用子号代理；无代理或加入失败时，自动使用此手动代理重试。'
                  : '关闭时仅按子号/家庭组已配置代理执行确认邀请。'}
            </p>
            <div className="modal-actions">
              <button type="button" onClick={() => setAutoProxyOpen(false)} disabled={autoProxySaving}>
                取消
              </button>
              <button type="submit" className="modal-primary-btn" disabled={autoProxySaving}>
                {autoProxySaving ? '保存中…' : '保存'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {autoPayEditor ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setAutoPayEditor(null)}>
          <form
            className="pool-modal pool-modal-compact"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => void saveAutoPay(event)}
          >
            <ModalTitleBar title={`自动跑付 · ${autoPayEditor.email}`} onClose={() => setAutoPayEditor(null)} />
            {autoPayError ? <div role="alert" className="google-family-banner tone-error">{autoPayError}</div> : null}
            <label className="task-form-field">
              <span>上到哪个站点账号</span>
              <ThemedSelect
                value={autoPaySiteId}
                options={[
                  { value: '', label: '请选择站点账号', disabled: true },
                  ...autoPaySites.map((site) => ({
                    value: site.id,
                    label: `${site.name || site.username} · ${site.username}${site.enabled ? '' : '（已停用）'}`,
                    disabled: !site.enabled || !site.hasSession,
                  })),
                ]}
                onChange={setAutoPaySiteId}
              />
            </label>
            <label className="task-form-field">
              <span>上号代理</span>
              <ThemedSelect
                value={autoPayProxyId}
                options={[
                  { value: '', label: '不使用代理（站点随机分配）' },
                  ...autoPayProxies.map((proxy) => {
                    const currentEmail = normalizeAccountEmail(autoPayEditor.email);
                    const otherBound = (proxy.boundEmails || []).filter((email) => normalizeAccountEmail(email) !== currentEmail);
                    const isOccupied = proxy.status === 'occupied';
                    const isCurrentProxy = proxy.id === autoPayProxyId;
                    const suffixParts: string[] = [];
                    if (isOccupied) {
                      suffixParts.push('已占用');
                    }
                    if (otherBound.length > 0) {
                      suffixParts.push(`已绑 ${otherBound.join(', ')}`);
                    }
                    if (!proxy.enabled) {
                      suffixParts.push('已停用');
                    }
                    const suffix = suffixParts.length > 0 ? `（${suffixParts.join(' · ')}）` : '';
                    const labelBase = proxy.name && proxy.name !== proxy.endpoint ? `${proxy.name} · ${proxy.endpoint}` : proxy.endpoint;
                    return {
                      value: proxy.id,
                      label: `[${(proxy.protocol || 'socks5').toUpperCase()}] ${labelBase}${suffix}`,
                      disabled: (!proxy.enabled || isOccupied) && !isCurrentProxy,
                    };
                  }),
                ]}
                onChange={setAutoPayProxyId}
              />
            </label>
            {autoPaySites.length === 0 ? (
              <p role="alert" className="pool-muted" style={{ color: '#b42334' }}>
                尚无站点账号，请先到左侧「上号管理」添加。
              </p>
            ) : null}
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" checked={autoPayEnabled} onChange={(event) => setAutoPayEnabled(event.target.checked)} />
              <span>参与自动跑付</span>
            </label>
            {editingAutoPayAssignment && editingAutoPayAssignment.siteAccountId === autoPaySiteId ? (() => {
              const pushStatus = (editingAutoPayAssignment.pushStatus || '').toLowerCase();
              const pushMeta = autoPayPushMeta(pushStatus);
              return (
                <div className="task-form-field">
                  <span>上号状态</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className={pushMeta.className}>{pushMeta.label}</span>
                    {editingAutoPayAssignment.pushUpdatedAt ? (
                      <span className="pool-muted">{formatTime(editingAutoPayAssignment.pushUpdatedAt)}</span>
                    ) : null}
                    <div style={{ marginLeft: 'auto', display: 'inline-flex', gap: 8 }}>
                      {pushStatus !== 'pushed' && pushStatus !== 'queued' ? (
                        <button
                          type="button"
                          className="text-btn"
                          disabled={autoPaySaving}
                          onClick={() => void updateAutoPayPushStatus('pushed')}
                        >
                          标记已上号
                        </button>
                      ) : null}
                      {pushStatus && pushStatus !== 'queued' ? (
                        <button
                          type="button"
                          className="text-btn danger-text-btn"
                          disabled={autoPaySaving}
                          onClick={() => void updateAutoPayPushStatus('')}
                        >
                          重置为待上号
                        </button>
                      ) : null}
                    </div>
                  </div>
                  {editingAutoPayAssignment.lastError ? (
                    <div className="pool-muted" style={{ color: '#b42334' }}>
                      {editingAutoPayAssignment.lastError}
                    </div>
                  ) : null}
                </div>
              );
            })() : null}
            <div className="modal-actions">
              {autoPaySiteId ? (
                <button type="button" className="text-btn danger-text-btn" disabled={autoPaySaving} onClick={() => void clearAutoPay()}>
                  清除
                </button>
              ) : null}
              <button type="button" onClick={() => setAutoPayEditor(null)} disabled={autoPaySaving}>
                取消
              </button>
              <button type="submit" className="modal-primary-btn" disabled={autoPaySaving || !autoPaySiteId}>
                {autoPaySaving ? '保存中…' : '保存'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {logTarget ? (
        <TaskLogModal
          taskId={logTarget.taskId}
          initialSessionId={logTarget.sessionId}
          title={logTarget.title}
          onClose={() => setLogTarget(null)}
        />
      ) : null}
    </div>
  );
}
