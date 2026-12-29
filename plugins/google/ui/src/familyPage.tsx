import { useCurrentUser } from '../authSession';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { formatTime } from '../api';
import { ModalTitleBar } from '../modalTitleBar';
import { notify } from '../notifications';
import { ThemedSelect } from '../themedSelect';
import { googleAction, ModuleActionError } from './api';
import { bridge } from './bridge';
import type { IntakeProxy, IntakeSiteAccount } from './intakePage';
import { useOpenTaskLog } from './taskLogModal';
import {
  antigravityStatusBadgeClass,
  antigravityStatusLabel,
  FAILURE_MODE_OPTIONS,
  FAMILY_MODES,
  FAMILY_PROXY_SOURCE_OPTIONS,
  familyPlanBadgeClass,
  familyPlanLabel,
  familyStatusBadgeClass,
  familyStatusLabel,
  formatDefaultProxyOffHint,
  memberStatusLabel,
  PROXY_MODE_OPTIONS,
  redactProxyLineForDisplay,
  REGION_CHANGE_PROXY_SOURCE_OPTIONS,
  REGION_MISMATCH_MODE_OPTIONS,
  type FamilyCountryOption,
  type FamilyGroupDoc,
  type FamilyJoinSettingsConfig,
  type FamilyMemberDoc,
  type FamilyMode,
  type FamilyProxySourceMode,
  type FamilyRegionMismatchMode,
} from './types';
import {
  parseCheckAntigravityResponse,
  parseConfirmInviteResponse,
  parseDeleteBooleanResponse,
  parseDissolveFamilyResponse,
  parseFamilyGroupResponse,
  parseFamilyGroupsListResponse,
  parseFamilyJoinSettingsSaveResponse,
  parseFamilyMemberResponse,
  parseIntakeAssignmentsListResponse,
  parseProtocolInviteResponse,
  parseQueueTaskResponse,
  type AutoPayAssignment,
} from './viewData';

type FamilyEditorTarget =
  | { kind: 'create' }
  | { kind: 'manager'; groupId: string; reason?: string }
  | { kind: 'member'; groupId: string; email: string; memberId?: string; reason?: string }
  | { kind: 'confirm'; groupId: string; email: string; reason: string };

type FamilyEditor = FamilyEditorTarget & { session: number };

type GroupModalTarget = { group: FamilyGroupDoc; session: number };

type InlineMemberDraft = {
  membersText: string;
  memberProxyText: string;
};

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
  regionChangeTriggered?: boolean;
  taskId?: string;
  sessionId?: string;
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

type AutoPayEditor = { groupId: string; email: string; groupName: string; session: number };

const EMPTY_INLINE_DRAFT: InlineMemberDraft = { membersText: '', memberProxyText: '' };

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
  const manual = (group.region || '').trim();
  if (manual) {
    return { code: manual, label: group.regionLabel || manual };
  }
  const proxyRegion = (group.proxyRegion || '').trim();
  if (proxyRegion) {
    return { code: proxyRegion, label: group.proxyRegionLabel || proxyRegion };
  }
  if (hasValidPlayRegion(group)) {
    const code = (group.playRegion || '').trim();
    return { code, label: group.playRegionLabel || code };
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

function isMemberFailed(member: FamilyMemberDoc, status: 'staged' | 'invited' | 'joined'): boolean {
  return (member.status || '').toLowerCase() === 'failed' || (status !== 'joined' && member.displayStatus === 'failed');
}

export function GoogleFamilyPage() {
  const currentUser = useCurrentUser();
  const isAdmin = currentUser.role === 'admin';
  const canUseResin = isAdmin || Boolean(currentUser.resinAvailable);
  const defaultOutboundProxy = currentUser.defaultOutboundProxy;
  const defaultOffHint = formatDefaultProxyOffHint(isAdmin, defaultOutboundProxy);
  const [groups, setGroups] = useState<FamilyGroupDoc[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [localBusyAccounts, setLocalBusyAccounts] = useState<Record<string, number>>({});
  const [serverBusyAccounts, setServerBusyAccounts] = useState<string[]>([]);
  const [editorSaving, setEditorSaving] = useState(false);
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorError, setEditorError] = useState('');
  const [joinSettingsSaving, setJoinSettingsSaving] = useState(false);
  const [deleteSaving, setDeleteSaving] = useState(false);
  const [dissolveSaving, setDissolveSaving] = useState(false);
  const [stagingGroupIds, setStagingGroupIds] = useState<Record<string, boolean>>({});
  const [stoppingTaskIds, setStoppingTaskIds] = useState<Record<string, boolean>>({});
  const [loadError, setLoadError] = useState('');
  const [autoPayLoadError, setAutoPayLoadError] = useState('');
  const [errorByGroup, setErrorByGroup] = useState<Record<string, string>>({});
  const [noticeByGroup, setNoticeByGroup] = useState<Record<string, NoticeBanner | null>>({});
  const [rejectedByGroup, setRejectedByGroup] = useState<Record<string, Record<string, string> | null>>({});
  const [inlineDraftByGroup, setInlineDraftByGroup] = useState<Record<string, InlineMemberDraft>>({});

  const [editor, setEditor] = useState<FamilyEditor | null>(null);
  const [groupName, setGroupName] = useState('');
  const [editStatus, setEditStatus] = useState('pending');
  const [groupRegion, setGroupRegion] = useState('');
  const [editorProxyRegionLabel, setEditorProxyRegionLabel] = useState('');
  const [countryOptions, setCountryOptions] = useState<FamilyCountryOption[]>([]);
  const [rawCreds, setRawCreds] = useState('');
  const [createMembersText, setCreateMembersText] = useState('');
  const [memberProxyText, setMemberProxyText] = useState('');
  const [cardLine, setCardLine] = useState('');
  const [proxyMode, setProxyMode] = useState('none');
  const [proxyLine, setProxyLine] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<GroupModalTarget | null>(null);
  const [dissolveTarget, setDissolveTarget] = useState<GroupModalTarget | null>(null);

  const [joinSettings, setJoinSettings] = useState<FamilyJoinSettingsConfig>({
    autoProxy: { mode: 'off', resinResidentialOnly: false, manualProxy: '' },
    regionMismatchMode: 'off',
    regionChangeProxy: { mode: 'off', resinResidentialOnly: false, manualProxy: '' },
    precheckAntigravity: false,
  });
  const [joinSettingsOpen, setJoinSettingsOpen] = useState(false);
  const [autoProxyMode, setAutoProxyMode] = useState<FamilyProxySourceMode>('off');
  const [autoProxyResidentialOnly, setAutoProxyResidentialOnly] = useState(false);
  const [autoProxyManualLine, setAutoProxyManualLine] = useState('');
  const [regionMismatchMode, setRegionMismatchMode] = useState<FamilyRegionMismatchMode>('off');
  const [regionChangeProxyMode, setRegionChangeProxyMode] = useState<FamilyProxySourceMode>('off');
  const [regionChangeProxyResidentialOnly, setRegionChangeProxyResidentialOnly] = useState(false);
  const [regionChangeProxyManualLine, setRegionChangeProxyManualLine] = useState('');
  const [precheckAntigravity, setPrecheckAntigravity] = useState(false);

  const [batchJobOpen, setBatchJobOpen] = useState(false);
  const [batchJobBusy, setBatchJobBusy] = useState(false);
  const [batchJobError, setBatchJobError] = useState('');
  const [batchFamilyMode, setBatchFamilyMode] = useState<FamilyMode>('full');
  const [batchManagerLine, setBatchManagerLine] = useState('');
  const [batchMembersText, setBatchMembersText] = useState('');
  const [batchFailureMode, setBatchFailureMode] = useState('off');
  const [batchPaymentCard, setBatchPaymentCard] = useState('');
  const [batchProxyMode, setBatchProxyMode] = useState('none');
  const [batchProxyLine, setBatchProxyLine] = useState('');
  const [batchResinCountry, setBatchResinCountry] = useState('');
  const [batchResinRegion, setBatchResinRegion] = useState('');
  const [batchResinCity, setBatchResinCity] = useState('');
  const [autoPayAssignments, setAutoPayAssignments] = useState<AutoPayAssignment[]>([]);
  const [autoPaySites, setAutoPaySites] = useState<IntakeSiteAccount[]>([]);
  const [autoPayProxies, setAutoPayProxies] = useState<IntakeProxy[]>([]);
  const [autoPayEditor, setAutoPayEditor] = useState<AutoPayEditor | null>(null);
  const [autoPaySiteId, setAutoPaySiteId] = useState('');
  const [autoPayProxyId, setAutoPayProxyId] = useState('');
  const [autoPayEnabled, setAutoPayEnabled] = useState(true);
  const [autoPayLoading, setAutoPayLoading] = useState(false);
  const [autoPayHasLoaded, setAutoPayHasLoaded] = useState(false);
  const [autoPaySaving, setAutoPaySaving] = useState(false);
  const [autoPayError, setAutoPayError] = useState('');

  const mountedRef = useRef(true);
  const refreshSeqRef = useRef(0);
  const autoPaySeqRef = useRef(0);
  const hasLoadedRef = useRef(false);
  const selectedIdRef = useRef('');
  const activeGroupIdRef = useRef('');
  const prevActiveGroupIdRef = useRef('');
  const prevGroupIdsRef = useRef<Set<string>>(new Set());
  const editorSessionRef = useRef(0);
  const deleteSessionRef = useRef(0);
  const dissolveSessionRef = useRef(0);
  const autoProxySessionRef = useRef(0);
  const autoPaySessionRef = useRef(0);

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
      const raw = await googleAction<unknown>('family-groups/list');
      const payload = parseFamilyGroupsListResponse(raw);
      if (!mountedRef.current || seq !== refreshSeqRef.current) {
        return true;
      }
      const items = payload.items;
      const nextIds = new Set(items.map((item) => item.id));
      const removedIds: string[] = [];
      for (const prevId of prevGroupIdsRef.current) {
        if (!nextIds.has(prevId)) {
          removedIds.push(prevId);
        }
      }
      prevGroupIdsRef.current = nextIds;

      setGroups(items);
      setServerBusyAccounts(payload.busyAccounts || []);
      if (payload.joinSettings) {
        setJoinSettings(payload.joinSettings);
      }
      if (Array.isArray(payload.countryOptions) && payload.countryOptions.length > 0) {
        setCountryOptions(payload.countryOptions);
      }
      if (removedIds.length > 0) {
        setInlineDraftByGroup((prev) => {
          const next = { ...prev };
          for (const id of removedIds) {
            delete next[id];
          }
          return next;
        });
        setErrorByGroup((prev) => {
          const next = { ...prev };
          for (const id of removedIds) {
            delete next[id];
          }
          return next;
        });
        setNoticeByGroup((prev) => {
          const next = { ...prev };
          for (const id of removedIds) {
            delete next[id];
          }
          return next;
        });
        setRejectedByGroup((prev) => {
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
        notify.warning('当前选中的家庭组已不存在，请重新选择');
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
      setLoadError((err as Error).message || '加载家庭组失败');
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

  const refreshAutoPay = useCallback(async (): Promise<boolean> => {
    const seq = ++autoPaySeqRef.current;
    try {
      const raw = await googleAction<unknown>('account-intake/assignments/list', {});
      const payload = parseIntakeAssignmentsListResponse(raw);
      if (!mountedRef.current || seq !== autoPaySeqRef.current) {
        return true;
      }
      setAutoPayAssignments(payload.items);
      setAutoPaySites(payload.sites);
      setAutoPayProxies(payload.proxies);
      setAutoPayLoadError('');
      setAutoPayHasLoaded(true);
      return true;
    } catch (err) {
      if (!mountedRef.current || seq !== autoPaySeqRef.current) {
        return false;
      }
      setAutoPayLoadError((err as Error).message || '加载自动跑付设置失败');
      return false;
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    let timer = 0;
    const poll = async () => {
      await refresh();
      if (!disposed && mountedRef.current) {
        timer = window.setTimeout(() => void poll(), 3000);
      }
    };
    void poll();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [refresh]);

  useEffect(() => {
    let disposed = false;
    let timer = 0;
    const poll = async () => {
      await refreshAutoPay();
      if (!disposed && mountedRef.current) {
        timer = window.setTimeout(() => void poll(), 5000);
      }
    };
    void poll();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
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
    const session = ++autoPaySessionRef.current;
    const cached = autoPayAssignments.find(
      (item) => item.groupId === groupId && normalizeAccountEmail(item.email) === normalizeAccountEmail(email),
    );
    setAutoPaySiteId(cached?.siteAccountId || '');
    setAutoPayProxyId(cached?.proxyId || '');
    setAutoPayEnabled(cached ? Boolean(cached.enabled) : true);
    setAutoPayLoading(true);
    setAutoPayError('');
    setAutoPayEditor({ groupId, email, groupName, session });
    try {
      const seq = ++autoPaySeqRef.current;
      const raw = await googleAction<unknown>('account-intake/assignments/list', {});
      const payload = parseIntakeAssignmentsListResponse(raw);
      if (!mountedRef.current || autoPaySessionRef.current !== session || activeGroupIdRef.current !== groupId) {
        return;
      }
      if (seq === autoPaySeqRef.current) {
        setAutoPayAssignments(payload.items);
        setAutoPaySites(payload.sites);
        setAutoPayProxies(payload.proxies);
        setAutoPayLoadError('');
      }
      setAutoPayHasLoaded(true);
      const current = payload.items.find(
        (item) => item.groupId === groupId && normalizeAccountEmail(item.email) === normalizeAccountEmail(email),
      );
      setAutoPaySiteId(current?.siteAccountId || '');
      setAutoPayProxyId(current?.proxyId || '');
      setAutoPayEnabled(current ? Boolean(current.enabled) : true);
    } catch (err) {
      if (mountedRef.current && autoPaySessionRef.current === session && activeGroupIdRef.current === groupId) {
        setAutoPayError((err as Error).message || '读取自动跑付设置失败');
      }
    } finally {
      if (mountedRef.current && autoPaySessionRef.current === session) {
        setAutoPayLoading(false);
      }
    }
  };

  const saveAutoPay = async (event: FormEvent) => {
    event.preventDefault();
    if (!autoPayEditor || autoPayLoading || autoPaySaving) {
      return;
    }
    if (!autoPaySiteId) {
      setAutoPayError('请选择一个站点账号');
      return;
    }
    const target = autoPayEditor;
    setAutoPaySaving(true);
    setAutoPayError('');
    try {
      await googleAction<unknown>('account-intake/assignments/save', {
        groupId: target.groupId,
        groupName: target.groupName,
        email: target.email,
        siteAccountId: autoPaySiteId,
        proxyId: autoPayProxyId,
        enabled: autoPayEnabled,
      });
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      if (autoPaySessionRef.current === target.session) {
        setAutoPayError((err as Error).message || '保存自动跑付设置失败');
      }
      setAutoPaySaving(false);
      return;
    }
    if (!mountedRef.current) {
      return;
    }
    if (autoPaySessionRef.current === target.session) {
      setAutoPayEditor(null);
    }
    setAutoPaySaving(false);
    notify.success('自动跑付设置已保存');
    const ok = await refreshAutoPay();
    if (!mountedRef.current) {
      return;
    }
    if (!ok) {
      notify.warning('自动跑付设置已保存，但刷新列表失败，请稍后重试');
    }
  };

  const clearAutoPay = async () => {
    if (!autoPayEditor || autoPayLoading || autoPaySaving) {
      return;
    }
    const target = autoPayEditor;
    setAutoPaySaving(true);
    setAutoPayError('');
    let deleted = false;
    try {
      const raw = await googleAction<unknown>('account-intake/assignments/delete', {
        groupId: target.groupId,
        email: target.email,
      });
      deleted = parseDeleteBooleanResponse(raw).deleted;
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      if (autoPaySessionRef.current === target.session) {
        setAutoPayError((err as Error).message || '清除自动跑付设置失败');
      }
      setAutoPaySaving(false);
      return;
    }
    if (!mountedRef.current) {
      return;
    }
    if (autoPaySessionRef.current === target.session) {
      setAutoPayEditor(null);
    }
    setAutoPaySaving(false);
    if (deleted) {
      notify.success('已清除自动跑付设置');
    } else {
      notify.warning('目标记录未删除或已不存在，请刷新确认');
    }
    const ok = await refreshAutoPay();
    if (!mountedRef.current) {
      return;
    }
    if (!ok) {
      notify.warning('已提交清除，但刷新列表失败，请稍后重试');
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
    if (!autoPayEditor || !autoPaySiteId || autoPayLoading || autoPaySaving) {
      return;
    }
    const target = autoPayEditor;
    setAutoPaySaving(true);
    setAutoPayError('');
    let resetDeleted: boolean | undefined;
    try {
      const raw = await googleAction<unknown>('account-intake/pushes/update', {
        siteAccountId: autoPaySiteId,
        email: target.email,
        status,
      });
      if (status === '') {
        resetDeleted = parseDeleteBooleanResponse(raw).deleted;
      }
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      if (autoPaySessionRef.current === target.session) {
        setAutoPayError((err as Error).message || '更新上号状态失败');
      }
      setAutoPaySaving(false);
      return;
    }
    if (!mountedRef.current) {
      return;
    }
    setAutoPaySaving(false);
    if (status === 'pushed') {
      notify.success('已标记为已上号');
    } else if (resetDeleted) {
      notify.success('已重置为待上号');
    } else {
      notify.warning('目标记录未删除或已不存在，请刷新确认');
    }
    const ok = await refreshAutoPay();
    if (!mountedRef.current) {
      return;
    }
    if (!ok) {
      notify.warning('状态已更新，但刷新列表失败，请稍后重试');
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
      if (keys.length > 0 && mountedRef.current) {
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

  // G01: strictly derive activeGroup from filteredGroups
  const activeGroup = useMemo(
    () => (selectedId ? filteredGroups.find((item) => item.id === selectedId) || null : null),
    [filteredGroups, selectedId],
  );
  const selectedHiddenByFilter = Boolean(
    selectedId && !activeGroup && groups.some((item) => item.id === selectedId),
  );

  const activeGroupId = activeGroup?.id || '';

  useEffect(() => {
    activeGroupIdRef.current = activeGroupId;
    if (prevActiveGroupIdRef.current !== activeGroupId) {
      prevActiveGroupIdRef.current = activeGroupId;
      if (!editorSaving && editor?.kind !== 'create') {
        editorSessionRef.current += 1;
        setEditorLoading(false);
      }
      if (!autoPaySaving) {
        autoPaySessionRef.current += 1;
        setAutoPayLoading(false);
      }
    }
    if (!editorSaving && editor && editor.kind !== 'create' && editor.groupId !== activeGroupId) {
      editorSessionRef.current += 1;
      setRawCreds('');
      setCardLine('');
      setEditor(null);
      setEditorLoading(false);
    }
    if (!autoPaySaving && autoPayEditor && autoPayEditor.groupId !== activeGroupId) {
      autoPaySessionRef.current += 1;
      setAutoPayEditor(null);
      setAutoPayLoading(false);
    }
  }, [activeGroupId, editor, autoPayEditor, editorSaving, autoPaySaving]);

  const activeNotice = activeGroupId ? noticeByGroup[activeGroupId] || null : null;
  const activeRejectedMap = activeGroupId ? rejectedByGroup[activeGroupId] || null : null;
  const activeError = activeGroupId ? errorByGroup[activeGroupId] || '' : '';
  const activeInlineDraft = activeGroupId ? inlineDraftByGroup[activeGroupId] || EMPTY_INLINE_DRAFT : EMPTY_INLINE_DRAFT;

  const updateInlineDraft = (groupId: string, patch: Partial<InlineMemberDraft>) => {
    if (!groupId) {
      return;
    }
    setInlineDraftByGroup((prev) => {
      const base = prev[groupId] || EMPTY_INLINE_DRAFT;
      return { ...prev, [groupId]: { ...base, ...patch } };
    });
  };

  const clearInlineDraft = (groupId: string) => {
    if (!groupId) {
      return;
    }
    setInlineDraftByGroup((prev) => {
      if (!(groupId in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[groupId];
      return next;
    });
  };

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

  const openJoinSettingsModal = () => {
    autoProxySessionRef.current += 1;
    setAutoProxyMode(joinSettings.autoProxy.mode || 'off');
    setAutoProxyResidentialOnly(Boolean(joinSettings.autoProxy.resinResidentialOnly));
    setAutoProxyManualLine(joinSettings.autoProxy.manualProxy || '');
    setRegionMismatchMode(joinSettings.regionMismatchMode || 'off');
    setRegionChangeProxyMode(joinSettings.regionChangeProxy.mode || 'off');
    setRegionChangeProxyResidentialOnly(Boolean(joinSettings.regionChangeProxy.resinResidentialOnly));
    setRegionChangeProxyManualLine(joinSettings.regionChangeProxy.manualProxy || '');
    setPrecheckAntigravity(Boolean(joinSettings.precheckAntigravity));
    setJoinSettingsOpen(true);
  };

  const handleSaveJoinSettings = async (event: FormEvent) => {
    event.preventDefault();
    if (joinSettingsSaving) {
      return;
    }
    const effectiveAutoMode: FamilyProxySourceMode =
      autoProxyMode === 'resin' ? (canUseResin ? 'resin' : 'off') : autoProxyMode === 'manual' ? 'manual' : 'off';
    const effectiveRegionProxyMode: FamilyProxySourceMode =
      regionChangeProxyMode === 'resin'
        ? canUseResin
          ? 'resin'
          : 'off'
        : regionChangeProxyMode === 'manual'
          ? 'manual'
          : 'off';
    if (effectiveAutoMode === 'manual' && !autoProxyManualLine.trim()) {
      notify.error('自动子号代理为手动填写时请输入代理地址');
      return;
    }
    if (regionMismatchMode !== 'off' && effectiveRegionProxyMode === 'manual' && !regionChangeProxyManualLine.trim()) {
      notify.error('地区代理为手动填写时请输入代理地址');
      return;
    }
    const session = autoProxySessionRef.current;
    setJoinSettingsSaving(true);
    try {
      const raw = await googleAction<unknown>('family-groups/join-settings/save', {
        autoProxy: {
          mode: effectiveAutoMode,
          resinResidentialOnly: canUseResin && effectiveAutoMode === 'resin' ? autoProxyResidentialOnly : false,
          manualProxy: effectiveAutoMode === 'manual' ? autoProxyManualLine.trim() : '',
        },
        regionMismatchMode,
        regionChangeProxy: {
          mode: regionMismatchMode !== 'off' ? effectiveRegionProxyMode : 'off',
          resinResidentialOnly:
            regionMismatchMode !== 'off' && canUseResin && effectiveRegionProxyMode === 'resin'
              ? regionChangeProxyResidentialOnly
              : false,
          manualProxy:
            regionMismatchMode !== 'off' && effectiveRegionProxyMode === 'manual'
              ? regionChangeProxyManualLine.trim()
              : '',
        },
        precheckAntigravity,
      });
      const res = parseFamilyJoinSettingsSaveResponse(raw);
      if (!mountedRef.current) {
        return;
      }
      setJoinSettings(res.config);
      if (autoProxySessionRef.current === session) {
        setJoinSettingsOpen(false);
      }
      notify.success('家庭加入设置已保存');
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      notify.error((err as Error).message || '保存家庭加入设置失败');
    } finally {
      if (mountedRef.current) {
        setJoinSettingsSaving(false);
      }
    }
  };

  const joinSettingsHasActive =
    (joinSettings.autoProxy.mode === 'resin' && canUseResin) ||
    joinSettings.autoProxy.mode === 'manual' ||
    joinSettings.regionMismatchMode !== 'off' ||
    joinSettings.precheckAntigravity;

  const joinSettingsButtonLabel = (() => {
    const tags: string[] = [];
    if (canUseResin && joinSettings.autoProxy.mode === 'resin') {
      tags.push(joinSettings.autoProxy.resinResidentialOnly ? 'Resin 家宽' : 'Resin');
    } else if (joinSettings.autoProxy.mode === 'manual') {
      tags.push('手动代理');
    }
    if (joinSettings.regionMismatchMode !== 'off') {
      tags.push('自动改区');
    }
    if (joinSettings.precheckAntigravity) {
      tags.push('反重力预检');
    }
    return tags.length > 0 ? `加入设置 · ${tags.join('/')}` : '加入设置';
  })();

  const batchProxyModeOptions = isAdmin
    ? PROXY_MODE_OPTIONS
    : PROXY_MODE_OPTIONS.filter((option) => option.value === 'none' || option.value === 'manual' || (canUseResin && option.value === 'resin'));
  const effectiveBatchProxyMode = batchProxyMode === 'resin' && !canUseResin ? 'none' : (batchProxyMode || 'none');

  const openBatchJobModal = () => {
    setBatchJobError('');
    setBatchJobOpen(true);
  };

  const handleSubmitBatchJob = async (event: FormEvent) => {
    event.preventDefault();
    if (batchJobBusy) {
      return;
    }
    setBatchJobBusy(true);
    setBatchJobError('');
    try {
      await googleAction('jobs/submit', {
        mode: 'family',
        familyMode: batchFamilyMode,
        managerLine: batchManagerLine,
        membersText: batchMembersText,
        familyJoinFailureMode: batchFailureMode,
        familyPaymentCard: batchPaymentCard,
        proxyMode: effectiveBatchProxyMode,
        proxyLinesText: effectiveBatchProxyMode === 'manual' ? batchProxyLine : '',
        resinCountry: batchResinCountry,
        resinRegion: batchResinRegion,
        resinCity: batchResinCity,
      });
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      const msg = (err as Error).message || '提交失败';
      setBatchJobError(msg);
      setBatchJobBusy(false);
      notify.error(msg);
      return;
    }
    if (!mountedRef.current) {
      return;
    }
    setBatchManagerLine('');
    setBatchMembersText('');
    setBatchJobOpen(false);
    setBatchJobBusy(false);
    notify.success('已在「谷歌工作台」分组创建并启动家庭组批量任务');
    void refresh();
    try {
      await bridge.refreshAccountPool();
    } catch {
      // ignore non-fatal pool refresh error
    }
  };

  const regionSelectOptions = useMemo(
    () => [
      {
        value: '',
        label: editorProxyRegionLabel ? `自动（当前代理国家：${editorProxyRegionLabel}）` : '自动（建组/刷新时按代理国家识别）',
        searchText: '无地区 未设置 自动 跟随 代理 国家 default none clear',
      },
      ...countryOptions,
    ],
    [countryOptions, editorProxyRegionLabel],
  );

  const openEditor = async (target: FamilyEditorTarget) => {
    const session = ++editorSessionRef.current;
    setEditorError('');
    setGroupName('');
    setEditStatus('pending');
    setGroupRegion('');
    setEditorProxyRegionLabel('');
    setRawCreds('');
    setCreateMembersText('');
    setMemberProxyText('');
    setCardLine('');
    setProxyMode('none');
    setProxyLine('');
    if (target.kind === 'create') {
      setEditor({ ...target, session });
      return;
    }
    if (target.kind === 'confirm') {
      setEditorLoading(true);
      try {
        const raw = await googleAction<unknown>('family-groups/member-detail', {
          groupId: target.groupId,
          email: target.email,
        });
        const res = parseFamilyMemberResponse(raw);
        if (!mountedRef.current || editorSessionRef.current !== session || activeGroupIdRef.current !== target.groupId) {
          return;
        }
        const m = res.member;
        const parts = [m.email, m.password, m.recoveryEmail, m.twoFactor].filter(Boolean);
        setRawCreds(parts.join('----'));
        setMemberProxyText(m.proxyLine || '');
      } catch {
        if (!mountedRef.current || editorSessionRef.current !== session || activeGroupIdRef.current !== target.groupId) {
          return;
        }
        setRawCreds(target.email);
      } finally {
        if (mountedRef.current && editorSessionRef.current === session) {
          setEditorLoading(false);
        }
      }
      if (mountedRef.current && editorSessionRef.current === session && activeGroupIdRef.current === target.groupId) {
        setEditor({ ...target, session });
      }
      return;
    }
    setEditorLoading(true);
    try {
      if (target.kind === 'manager') {
        const raw = await googleAction<unknown>('family-groups/detail', { groupId: target.groupId });
        const res = parseFamilyGroupResponse(raw, 'family-groups/detail');
        if (!mountedRef.current || editorSessionRef.current !== session || activeGroupIdRef.current !== target.groupId) {
          return;
        }
        const g = res.group;
        setGroupName(g.name || '');
        setEditStatus(g.status === 'created' ? 'created' : 'pending');
        setGroupRegion(g.region || '');
        setEditorProxyRegionLabel(g.proxyRegionLabel || g.proxyRegion || '');
        const parts = [g.managerEmail, g.managerPassword, g.managerRecovery, g.managerTwoFactor].filter(Boolean);
        setRawCreds(parts.join('----'));
        setCardLine(g.cardLine || '');
        setProxyMode(g.proxyMode || 'none');
        setProxyLine(g.proxyLine || '');
      } else if (target.kind === 'member') {
        const raw = await googleAction<unknown>('family-groups/member-detail', {
          groupId: target.groupId,
          memberId: target.memberId,
          email: target.email,
        });
        const res = parseFamilyMemberResponse(raw);
        if (!mountedRef.current || editorSessionRef.current !== session || activeGroupIdRef.current !== target.groupId) {
          return;
        }
        const m = res.member;
        setEditStatus(normalizedMemberStatus(m));
        const parts = [m.email, m.password, m.recoveryEmail, m.twoFactor].filter(Boolean);
        setRawCreds(parts.join('----'));
        setMemberProxyText(m.proxyLine || '');
      }
      if (mountedRef.current && editorSessionRef.current === session && activeGroupIdRef.current === target.groupId) {
        setEditor({ ...target, session } as FamilyEditor);
      }
    } catch (err) {
      if (mountedRef.current && editorSessionRef.current === session) {
        notify.error((err as Error).message || '加载凭据失败');
      }
    } finally {
      if (mountedRef.current && editorSessionRef.current === session) {
        setEditorLoading(false);
      }
    }
  };

  const runGroupAction = async <T = Record<string, unknown>>(
    action: string,
    payload: Record<string, unknown> = {},
    fallbackOp = 'full',
    lockEmails: Array<string | undefined> = [],
    targetGroup?: FamilyGroupDoc | null,
    parseResponse?: (raw: unknown) => T,
  ): Promise<T | null> => {
    const groupObj = targetGroup ?? activeGroup;
    const targetGroupId = String(payload.groupId || groupObj?.id || '');
    const targetManagerEmail = groupObj?.managerEmail || '';
    if (!targetGroupId) {
      return null;
    }
    return withAccountsLock(lockEmails, async () => {
      if (mountedRef.current) {
        setGroupError(targetGroupId, '');
      }
      let res: T;
      try {
        const raw = await googleAction<unknown>(`family-groups/${action}`, {
          groupId: targetGroupId,
          ...payload,
        });
        res = parseResponse ? parseResponse(raw) : (raw as T);
      } catch (err) {
        if (!mountedRef.current) {
          return null;
        }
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
            void refresh().catch(() => undefined);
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

      if (!mountedRef.current) {
        return null;
      }
      setGroupNotice(targetGroupId, null);
      if (action === 'delete' && (res as { deleted?: unknown } | null)?.deleted === true && selectedIdRef.current === targetGroupId) {
        selectedIdRef.current = '';
        setSelectedId('');
      }
      await refreshAfterWrite('操作已完成');
      if (!mountedRef.current) { return null; }
      return res;
    });
  };

  const handleFetchGroupStatus = async (group: FamilyGroupDoc) => {
    const res = await runGroupAction<{ group: FamilyGroupDoc }>(
      'refresh',
      { groupId: group.id },
      'login_refresh',
      [group.managerEmail],
      group,
      (raw) => parseFamilyGroupResponse(raw, 'family-groups/refresh'),
    );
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
      parseCheckAntigravityResponse,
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

  const handleDissolveFamily = async (target: GroupModalTarget) => {
    if (dissolveSaving) {
      return;
    }
    setDissolveSaving(true);
    try {
      const res = await runGroupAction<{
        group: FamilyGroupDoc;
        taskId?: string;
        sessionId?: string;
      }>(
        'dissolve',
        { groupId: target.group.id },
        'delete',
        [target.group.managerEmail],
        target.group,
        parseDissolveFamilyResponse,
      );
      if (res) {
        if (mountedRef.current && dissolveSessionRef.current === target.session) {
          setDissolveTarget(null);
        }
        if (res.taskId) {
          notify.success(`已在「谷歌工作台」启动解散家庭组任务：${target.group.managerEmail}`);
          void openTaskLog(res.taskId, 0);
        }
      }
    } finally {
      if (mountedRef.current) {
        setDissolveSaving(false);
      }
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
      parseProtocolInviteResponse,
    );
    if (!res) {
      return;
    }
    const sentCount = (res.sent || []).length;
    const rejected = res.rejected && Object.keys(res.rejected).length > 0 ? res.rejected : null;
    if (mountedRef.current && rejected) {
      setGroupRejected(group.id, rejected);
    }
    if (mountedRef.current && clearInline && sentCount > 0) {
      clearInlineDraft(group.id);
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
    const draft = inlineDraftByGroup[group.id] || EMPTY_INLINE_DRAFT;
    if (!draft.membersText.trim()) {
      notify.error('请输入至少一个子号邮箱或账号信息');
      return;
    }
    setStagingGroupIds((prev) => ({ ...prev, [group.id]: true }));
    try {
      const res = await runGroupAction(
        'stage-members',
        {
          groupId: group.id,
          membersText: draft.membersText,
          memberProxyText: draft.memberProxyText,
        },
        'full',
        [],
        group,
        (raw) => parseFamilyGroupResponse(raw, 'family-groups/stage-members'),
      );
      if (res) {
        if (mountedRef.current) {
          clearInlineDraft(group.id);
        }
        notify.success('已添加到家庭组成员列表');
      }
    } finally {
      if (mountedRef.current) {
        setStagingGroupIds((prev) => ({ ...prev, [group.id]: false }));
      }
    }
  };

  const handleConfirmInvite = async (group: FamilyGroupDoc, email: string) => {
    const res = await runGroupAction<ConfirmInviteResponse>(
      'confirm-invite',
      { groupId: group.id, email },
      'accept',
      [email],
      group,
      parseConfirmInviteResponse,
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
      notify.success(
        res.regionChangeTriggered
          ? `子号 ${email} Play 地区与家庭组不符，已在「谷歌工作台」启动自动改区加入任务`
          : `已在「谷歌工作台」启动子号 ${email} 的确认邀请任务`,
      );
      void openTaskLog(res.taskId, 0);
    }
  };

  const handleStopMemberTask = async (taskId: string) => {
    if (!taskId) {
      return;
    }
    setStoppingTaskIds((prev) => ({ ...prev, [taskId]: true }));
    try {
      await googleAction<unknown>('jobs/stop', { id: taskId });
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      setStoppingTaskIds((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
      notify.error((err as Error).message || '停止任务失败');
      return;
    }
    if (!mountedRef.current) {
      return;
    }
    setStoppingTaskIds((prev) => {
      const next = { ...prev };
      delete next[taskId];
      return next;
    });
    notify.success('已发送停止请求');
    await refreshAfterWrite('已发送停止请求');
  };

  const submitEditor = async (event: FormEvent) => {
    event.preventDefault();
    if (!editor || editorSaving) {
      return;
    }
    const activeEditor = editor;
    setEditorSaving(true);
    setEditorError('');

    if (activeEditor.kind === 'create') {
      let created: { group: FamilyGroupDoc };
      try {
        const raw = await googleAction<unknown>('family-groups/create', {
          name: groupName,
          region: groupRegion,
          managerLine: rawCreds,
          membersText: createMembersText,
          memberProxyText,
          cardLine,
          proxyMode: proxyMode || 'none',
          proxyLine: (proxyMode || 'none') === 'manual' ? proxyLine : '',
        });
        created = parseFamilyGroupResponse(raw, 'family-groups/create');
      } catch (err) {
        if (!mountedRef.current) {
          return;
        }
        if (editorSessionRef.current === activeEditor.session) {
          setEditorError((err as Error).message || '保存失败');
        }
        setEditorSaving(false);
        return;
      }
      if (!mountedRef.current) {
        return;
      }
      if (editorSessionRef.current === activeEditor.session) {
        setEditor(null);
      }
      setGroups((prev) => {
        const exists = prev.some((item) => item.id === created.group.id);
        return exists ? prev.map((item) => (item.id === created.group.id ? created.group : item)) : [...prev, created.group];
      });
      prevGroupIdsRef.current.add(created.group.id);
      setSelectedId(created.group.id);
      setEditorSaving(false);
      notify.success('家庭组已创建');
      await refreshAfterWrite('家庭组已创建');
      return;
    }

    if (activeEditor.kind === 'manager') {
      try {
        const raw = await googleAction<unknown>('family-groups/update', {
          id: activeEditor.groupId,
          name: groupName,
          status: editStatus,
          region: groupRegion,
          managerLine: rawCreds,
          cardLine,
          proxyMode: proxyMode || 'none',
          proxyLine: (proxyMode || 'none') === 'manual' ? proxyLine : '',
        });
        parseFamilyGroupResponse(raw, 'family-groups/update');
      } catch (err) {
        if (!mountedRef.current) {
          return;
        }
        if (editorSessionRef.current === activeEditor.session) {
          setEditorError((err as Error).message || '保存失败');
        }
        setEditorSaving(false);
        return;
      }
      if (!mountedRef.current) {
        return;
      }
      if (editorSessionRef.current === activeEditor.session) {
        setEditor(null);
      }
      setEditorSaving(false);
      notify.success('母号信息与状态已更新');
      await refreshAfterWrite('母号信息与状态已更新');
      return;
    }

    if (activeEditor.kind === 'member') {
      try {
        const raw = await googleAction<unknown>('family-groups/update-member', {
          groupId: activeEditor.groupId,
          memberId: activeEditor.memberId,
          email: activeEditor.email,
          status: editStatus,
          memberLine: rawCreds,
          memberProxyText,
        });
        parseFamilyGroupResponse(raw, 'family-groups/update-member');
      } catch (err) {
        if (!mountedRef.current) {
          return;
        }
        if (editorSessionRef.current === activeEditor.session) {
          setEditorError((err as Error).message || '保存失败');
        }
        setEditorSaving(false);
        return;
      }
      if (!mountedRef.current) {
        return;
      }
      if (editorSessionRef.current === activeEditor.session) {
        setEditor(null);
      }
      setEditorSaving(false);
      notify.success('成员信息与状态已更新');
      await refreshAfterWrite('成员信息与状态已更新');
      return;
    }

    let confirmRes: ConfirmInviteResponse;
    try {
      const raw = await withAccountsLock([activeEditor.email], () =>
        googleAction<unknown>('family-groups/confirm-invite', {
          groupId: activeEditor.groupId,
          email: activeEditor.email,
          memberLine: rawCreds,
          memberProxyText,
        }),
      );
      confirmRes = parseConfirmInviteResponse(raw);
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      if (editorSessionRef.current === activeEditor.session) {
        setEditorError((err as Error).message || '保存失败');
      }
      setEditorSaving(false);
      return;
    }
    if (!mountedRef.current) {
      return;
    }
    if (editorSessionRef.current === activeEditor.session) {
      setEditor(null);
    }
    setEditorSaving(false);
    if (confirmRes.acceptedViaProtocol) {
      notify.success(`子号 ${activeEditor.email} 已通过协议直接确认加入家庭组`);
    } else if (confirmRes.taskId) {
      notify.success(`已在「谷歌工作台」启动子号 ${activeEditor.email} 的确认邀请任务`);
      void openTaskLog(confirmRes.taskId, 0);
    }
    await refreshAfterWrite('确认邀请已处理');
  };

  const queueTaskFromNotice = async (group: FamilyGroupDoc, notice: NoticeBanner) => {
    const lockTarget = notice.targetEmail || group.managerEmail;
    await withAccountsLock([lockTarget], async () => {
      let res: { taskId: string; sessionId?: string };
      try {
        const raw = await googleAction<unknown>('family-groups/queue-task', {
          groupId: group.id,
          operation: notice.operation || 'login_refresh',
          targetEmail: notice.targetEmail,
          memberEmails: notice.memberEmails,
          membersText: notice.membersText,
        });
        res = parseQueueTaskResponse(raw, 'family-groups/queue-task');
      } catch (err) {
        if (!mountedRef.current) {
          return;
        }
        notify.error((err as Error).message || '转任务失败');
        return;
      }
      if (!mountedRef.current) {
        return;
      }
      setGroupNotice(group.id, null);
      notify.success('已在「谷歌工作台」分组启动任务');
      void openTaskLog(res.taskId, 0);
      await refreshAfterWrite('家庭任务已启动');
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
            <div className="inbox-panel-head" style={{ gap: 6 }}>
              <strong>家庭组列表</strong>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <button type="button" className="pill-btn" onClick={openBatchJobModal}>
                  批量作业
                </button>
                <button type="button" className="pill-btn brand-pill-btn" onClick={() => void openEditor({ kind: 'create' })}>
                  + 新建家庭组
                </button>
              </div>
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
              ) : loadError && groups.length === 0 ? (
                <div className="inbox-state">
                  <strong>加载家庭组失败</strong>
                </div>
              ) : !hasLoaded ? (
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
            {loadError ? (
              <div role="alert" className="google-family-banner tone-error">
                <span>{loadError}</span>
                <button type="button" className="text-btn" onClick={() => void refresh()}>
                  重试
                </button>
              </div>
            ) : null}

            {autoPayLoadError ? (
              <div role="alert" className="google-family-banner tone-warning">
                <span>自动跑付设置加载失败{autoPayHasLoaded ? '（已保留上次数据）' : ''}：{autoPayLoadError}</span>
                <button type="button" className="text-btn" onClick={() => void refreshAutoPay()}>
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
                      <span className={familyStatusBadgeClass(activeGroup.status)}>
                        {familyStatusLabel(activeGroup.status)}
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
                      {activeGroup.proxyLine ? (() => {
                        const maskedGroupProxy = redactProxyLineForDisplay(activeGroup.proxyLine);
                        return (
                          <span className="pool-muted" style={{ marginTop: 0 }} title={maskedGroupProxy}>
                            代理：{maskedGroupProxy}
                          </span>
                        );
                      })() : null}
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
                            void runGroupAction<{ group: FamilyGroupDoc }>(
                              'protocol-create',
                              { groupId: activeGroup.id },
                              'create',
                              [activeGroup.managerEmail],
                              activeGroup,
                              (raw) => parseFamilyGroupResponse(raw, 'family-groups/protocol-create'),
                            ).then((res) => {
                              if (!mountedRef.current) {
                                return;
                              }
                              if (res?.group) {
                                notify.success('已在 Google 创建家庭组');
                              }
                            })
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
                        onClick={() => {
                          if (activeGroup.lastTaskId) {
                            void openTaskLog(activeGroup.lastTaskId, 0);
                          }
                        }}
                      >
                        任务日志
                      </button>
                      <button
                        type="button"
                        className={joinSettingsHasActive ? 'pill-btn brand-pill-btn' : 'pill-btn'}
                        onClick={openJoinSettingsModal}
                        title="配置子号加入失败处理（自动子号代理、地区不符自动改地区与地区代理）及发邀前预检探测"
                      >
                        {joinSettingsButtonLabel}
                      </button>
                      <button
                        type="button"
                        className="pill-btn danger-pill-btn"
                        onClick={() => {
                          const session = ++deleteSessionRef.current;
                          setDeleteTarget({ group: activeGroup, session });
                        }}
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
                                  {member.proxyLine ? (() => {
                                    const maskedMemberProxy = redactProxyLineForDisplay(member.proxyLine);
                                    return (
                                      <span className="status-badge" title={maskedMemberProxy}>
                                        {member.isManager ? '组代理' : '独立代理'}
                                      </span>
                                    );
                                  })() : null}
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
                                  <span className={familyStatusBadgeClass(activeGroup.status)}>
                                    {familyStatusLabel(activeGroup.status)}
                                  </span>
                                ) : isMemberFailed(member, status) ? (
                                  <span className="plugin-field-badge tone-danger">失败</span>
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
                                          onClick={() => {
                                            if (activeGroup.lastTaskId) {
                                              void openTaskLog(activeGroup.lastTaskId, 0);
                                            }
                                          }}
                                        >
                                          日志
                                        </button>
                                      ) : null}
                                      {isCreated && !runningTaskId ? (
                                        <button
                                          type="button"
                                          className="text-btn danger-text-btn"
                                          disabled={managerWaiting}
                                          onClick={() => {
                                            const session = ++dissolveSessionRef.current;
                                            setDissolveTarget({ group: activeGroup, session });
                                          }}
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
                                        onClick={() => void openTaskLog(runningTaskId, 0)}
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
                                            (raw) => parseFamilyGroupResponse(raw, 'family-groups/remove-member'),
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
                                          onClick={() => {
                                            if (member.lastTaskId) {
                                              void openTaskLog(member.lastTaskId, 0);
                                            }
                                          }}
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
                                            (raw) => parseFamilyGroupResponse(raw, 'family-groups/protocol-remove'),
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
                                          onClick={() => {
                                            if (member.lastTaskId) {
                                              void openTaskLog(member.lastTaskId, 0);
                                            }
                                          }}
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
                                            (raw) => parseFamilyGroupResponse(raw, 'family-groups/protocol-remove'),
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
                        value={activeInlineDraft.membersText}
                        onChange={(event) => updateInlineDraft(activeGroup.id, { membersText: event.target.value })}
                        placeholder={'member1@gmail.com\nmember2@gmail.com----password----recovery@example.com----2FA'}
                        autoComplete="off"
                      />
                    </label>
                    <label className="task-form-field">
                      <span>子号代理（可选，留空继承家庭组代理）</span>
                      <textarea
                        rows={3}
                        value={activeInlineDraft.memberProxyText}
                        onChange={(event) => updateInlineDraft(activeGroup.id, { memberProxyText: event.target.value })}
                        placeholder="留空继承家庭组代理；填 1 条共用或与子号行数一致"
                        autoComplete="off"
                      />
                    </label>
                  </div>
                  <div className="account-editor-actions" style={{ justifyContent: 'flex-end', gap: 8 }}>
                    <button
                      type="button"
                      className="pill-btn ghost-pill-btn"
                      disabled={stagingActive || !activeInlineDraft.membersText.trim()}
                      onClick={() => void handleInlineStage(activeGroup)}
                    >
                      仅入组
                    </button>
                    <button
                      type="button"
                      className="pill-btn brand-pill-btn"
                      disabled={managerWaiting || (!activeInlineDraft.membersText.trim() && stagedMemberCount === 0)}
                      onClick={() =>
                        void handleProtocolInvite(
                          activeGroup,
                          {
                            membersText: activeInlineDraft.membersText,
                            memberProxyText: activeInlineDraft.memberProxyText,
                            includeStaged: true,
                          },
                          true,
                        )
                      }
                    >
                      {withWaitLabel(
                        stagedMemberCount > 0 && !activeInlineDraft.membersText.trim()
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
                            (raw) => parseFamilyGroupResponse(raw, 'family-groups/remove-history'),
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
                                      (raw) => parseFamilyGroupResponse(raw, 'family-groups/remove-history'),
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
            ) : selectedHiddenByFilter ? (
              <div className="inbox-state">
                <strong>当前选中项不在筛选结果中，请从左侧重新选择</strong>
              </div>
            ) : (
              <div className="inbox-state">
                <strong>选择或新建家庭组以管理成员</strong>
              </div>
            )}
          </section>
        </div>
      </section>

      {editor ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={() => {
            if (!editorSaving && !editorLoading) {
              editorSessionRef.current += 1;
              setEditor(null);
            }
          }}
        >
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
              disabled={editorSaving || editorLoading}
              onClose={() => {
                if (!editorSaving && !editorLoading) {
                  editorSessionRef.current += 1;
                  setEditor(null);
                }
              }}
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
                  <span>家庭组地区（可选，手动选择优先于代理国家）</span>
                  <ThemedSelect
                    value={groupRegion}
                    options={regionSelectOptions}
                    onChange={setGroupRegion}
                    searchable
                    placeholder={editorProxyRegionLabel ? `自动（当前代理国家：${editorProxyRegionLabel}）` : '自动（建组/刷新时按代理国家识别）'}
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
                    value={proxyMode || 'none'}
                    options={PROXY_MODE_OPTIONS.filter((o) => o.value !== 'resin')}
                    onChange={setProxyMode}
                  />
                </label>
                {(proxyMode || 'none') === 'none' && defaultOffHint ? (
                  <p className="pool-muted" role="status" style={{ marginTop: 0 }}>
                    {defaultOffHint}
                  </p>
                ) : null}
                {(proxyMode || 'none') === 'manual' ? (
                  <label className="task-form-field">
                    <span>代理地址</span>
                    <input value={proxyLine} onChange={(event) => setProxyLine(event.target.value)} placeholder="http://user:pass@host:port" autoComplete="off" />
                  </label>
                ) : null}
              </>
            ) : null}
            <div className="modal-actions">
              <button
                type="button"
                disabled={editorSaving || editorLoading}
                onClick={() => {
                  if (!editorSaving && !editorLoading) {
                    editorSessionRef.current += 1;
                    setEditor(null);
                  }
                }}
              >
                取消
              </button>
              <button type="submit" className="modal-primary-btn" disabled={editorSaving || editorLoading}>
                {editorSaving ? '处理中…' : editor.kind === 'confirm' ? '保存并确认邀请' : '保存'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {deleteTarget ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={() => {
            if (!deleteSaving) {
              setDeleteTarget(null);
            }
          }}
        >
          <div className="pool-modal pool-modal-compact" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
            <ModalTitleBar
              title="删除家庭组"
              disabled={deleteSaving}
              onClose={() => {
                if (!deleteSaving) {
                  setDeleteTarget(null);
                }
              }}
            />
            <p className="task-group-delete-text">确认删除家庭组「{deleteTarget.group.managerEmail}」？</p>
            <div className="modal-actions">
              <button
                type="button"
                disabled={deleteSaving}
                onClick={() => {
                  if (!deleteSaving) {
                    setDeleteTarget(null);
                  }
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="modal-danger-btn"
                disabled={deleteSaving}
                onClick={() => {
                  if (deleteSaving) {
                    return;
                  }
                  const target = deleteTarget;
                  setDeleteSaving(true);
                  void runGroupAction<{ deleted: boolean }>(
                    'delete',
                    { groupId: target.group.id },
                    'full',
                    [],
                    target.group,
                    parseDeleteBooleanResponse,
                  )
                    .then((res) => {
                      if (!res) {
                        return;
                      }
                      if (mountedRef.current && deleteSessionRef.current === target.session) {
                        setDeleteTarget(null);
                      }
                      if (res.deleted) {
                        notify.success('家庭组已删除');
                      } else {
                        notify.warning('目标记录未删除或已不存在，请刷新确认');
                      }
                    })
                    .finally(() => {
                      if (mountedRef.current) {
                        setDeleteSaving(false);
                      }
                    });
                }}
              >
                {deleteSaving ? '删除中…' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {dissolveTarget ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={() => {
            if (!dissolveSaving) {
              setDissolveTarget(null);
            }
          }}
        >
          <div className="pool-modal pool-modal-compact" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
            <ModalTitleBar
              title="解散家庭组"
              disabled={dissolveSaving}
              onClose={() => {
                if (!dissolveSaving) {
                  setDissolveTarget(null);
                }
              }}
            />
            <p className="task-group-delete-text">
              确认解散「{dissolveTarget.group.managerEmail}」的 Google 家庭组？该操作需要 Google 二次验证，将通过「谷歌工作台」任务执行，解散后所有成员会被移出并同步重置账号池状态。
            </p>
            <div className="modal-actions">
              <button
                type="button"
                disabled={dissolveSaving}
                onClick={() => {
                  if (!dissolveSaving) {
                    setDissolveTarget(null);
                  }
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="modal-danger-btn"
                disabled={dissolveSaving || isAccountWaiting(dissolveTarget.group.managerEmail)}
                onClick={() => void handleDissolveFamily(dissolveTarget)}
              >
                {dissolveSaving
                  ? '启动中…'
                  : withWaitLabel('确认解散', isAccountWaiting(dissolveTarget.group.managerEmail))}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {joinSettingsOpen ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={() => {
            if (!joinSettingsSaving) {
              setJoinSettingsOpen(false);
            }
          }}
        >
          <form
            className="pool-modal pool-modal-compact"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => void handleSaveJoinSettings(event)}
          >
            <ModalTitleBar
              title="加入设置"
              disabled={joinSettingsSaving}
              onClose={() => {
                if (!joinSettingsSaving) {
                  setJoinSettingsOpen(false);
                }
              }}
            />

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>失败处理 · 自动子号代理设置</div>
                <label className="task-form-field">
                  <span>自动代理来源</span>
                  <ThemedSelect
                    value={canUseResin ? autoProxyMode : autoProxyMode === 'resin' ? 'off' : autoProxyMode}
                    options={canUseResin ? FAMILY_PROXY_SOURCE_OPTIONS : FAMILY_PROXY_SOURCE_OPTIONS.filter((option) => option.value !== 'resin')}
                    onChange={(value) => setAutoProxyMode(value as FamilyProxySourceMode)}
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
                  <label className="task-form-field" style={{ marginTop: 8 }}>
                    <span>代理地址</span>
                    <input
                      value={autoProxyManualLine}
                      onChange={(event) => setAutoProxyManualLine(event.target.value)}
                      placeholder="http://user:pass@host:port 或 socks5://host:port"
                      autoComplete="off"
                    />
                  </label>
                ) : null}
                <p className="pool-muted" style={{ marginTop: 6, marginBottom: 0 }}>
                  子号未配置代理时默认走此代理；若子号已配置其他国家代理且 Play 地区为空，可切换按家庭组国家代理加入。
                </p>
              </div>

              <div style={{ borderTop: '1px solid rgba(148,163,184,0.22)', paddingTop: 12 }}>
                <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>失败处理 · 地区不符自动改地区</div>
                <label className="task-form-field">
                  <span>地区不一致处理方式</span>
                  <ThemedSelect
                    value={regionMismatchMode}
                    options={REGION_MISMATCH_MODE_OPTIONS}
                    onChange={(value) => setRegionMismatchMode(value as FamilyRegionMismatchMode)}
                  />
                </label>
                {regionMismatchMode !== 'off' ? (
                  <>
                    <label className="task-form-field" style={{ marginTop: 8 }}>
                      <span>地区代理设置</span>
                      <ThemedSelect
                        value={canUseResin ? regionChangeProxyMode : regionChangeProxyMode === 'resin' ? 'off' : regionChangeProxyMode}
                        options={
                          canUseResin
                            ? REGION_CHANGE_PROXY_SOURCE_OPTIONS
                            : REGION_CHANGE_PROXY_SOURCE_OPTIONS.filter((option) => option.value !== 'resin')
                        }
                        onChange={(value) => setRegionChangeProxyMode(value as FamilyProxySourceMode)}
                      />
                    </label>
                    {canUseResin && regionChangeProxyMode === 'resin' ? (
                      <label className="task-checkbox-field" style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
                        <input
                          type="checkbox"
                          checked={regionChangeProxyResidentialOnly}
                          onChange={(event) => setRegionChangeProxyResidentialOnly(event.target.checked)}
                        />
                        <span>仅选择家宽出口</span>
                      </label>
                    ) : null}
                    {regionChangeProxyMode === 'manual' ? (
                      <label className="task-form-field" style={{ marginTop: 8 }}>
                        <span>地区代理地址</span>
                        <input
                          value={regionChangeProxyManualLine}
                          onChange={(event) => setRegionChangeProxyManualLine(event.target.value)}
                          placeholder="http://user:pass@host:port 或 socks5://host:port"
                          autoComplete="off"
                        />
                      </label>
                    ) : null}
                  </>
                ) : null}
                <p className="pool-muted" style={{ marginTop: 6, marginBottom: 0 }}>
                  子号 Play 地区未知时会先本地探测；确认与家庭组地区不一致时，按此处设置与地区代理改区后重新加入。
                </p>
              </div>

              <div style={{ borderTop: '1px solid rgba(148,163,184,0.22)', paddingTop: 12 }}>
                <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>预检探测设置</div>
                <label className="task-checkbox-field" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={precheckAntigravity}
                    onChange={(event) => setPrecheckAntigravity(event.target.checked)}
                  />
                  <span>发出邀请前检查反重力状态</span>
                </label>
                <p className="pool-muted" style={{ marginTop: 6, marginBottom: 0 }}>
                  开启后，真正发出家庭组邀请前会先查验待邀子号的反重力是否正常，异常或检测失败则拦截发邀。
                </p>
              </div>
            </div>

            <div className="modal-actions">
              <button type="button" onClick={() => setJoinSettingsOpen(false)} disabled={joinSettingsSaving}>
                取消
              </button>
              <button type="submit" className="modal-primary-btn" disabled={joinSettingsSaving}>
                {joinSettingsSaving ? '保存中…' : '保存'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {batchJobOpen ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={() => {
            if (!batchJobBusy) {
              setBatchJobOpen(false);
            }
          }}
        >
          <form
            className="pool-modal"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => void handleSubmitBatchJob(event)}
          >
            <ModalTitleBar
              title="家庭组批量作业"
              disabled={batchJobBusy}
              onClose={() => {
                if (!batchJobBusy) {
                  setBatchJobOpen(false);
                }
              }}
            />
            {batchJobError ? (
              <div role="alert" className="google-family-banner tone-error">
                {batchJobError}
              </div>
            ) : null}
            <div className="account-single-grid">
              <label className="task-form-field">
                <span>作业模式</span>
                <ThemedSelect value={batchFamilyMode} options={FAMILY_MODES} onChange={(value) => setBatchFamilyMode(value as FamilyMode)} />
              </label>
              <label className="task-form-field">
                <span>加入失败处理</span>
                <ThemedSelect value={batchFailureMode} options={FAILURE_MODE_OPTIONS} onChange={setBatchFailureMode} />
              </label>
            </div>
            <label className="task-form-field">
              <span>
                {batchFamilyMode === 'member'
                  ? '母号邮箱（仅子号接邀只需纯邮箱）'
                  : '母号账号（支持纯邮箱复用账号池，或 邮箱----密码----辅助邮箱----2FA）'}
              </span>
              <input
                value={batchManagerLine}
                onChange={(event) => setBatchManagerLine(event.target.value)}
                placeholder={
                  batchFamilyMode === 'member'
                    ? 'manager@gmail.com'
                    : 'manager@gmail.com 或 manager@gmail.com----password----recovery@example.com----2FA'
                }
                autoComplete="off"
              />
            </label>
            {batchFamilyMode !== 'delete' ? (
              <>
                <label className="task-form-field">
                  <span>
                    {batchFamilyMode === 'manager' || batchFamilyMode === 'remove'
                      ? '子号列表（每行一条：只需纯邮箱，或完整凭据）'
                      : '子号列表（每行一条：支持纯邮箱复用账号池，或 邮箱----密码----辅助邮箱----2FA）'}
                  </span>
                  <textarea
                    rows={3}
                    value={batchMembersText}
                    onChange={(event) => setBatchMembersText(event.target.value)}
                    placeholder={'member1@gmail.com\nmember2@gmail.com----password----recovery@example.com----2FA'}
                    autoComplete="off"
                  />
                </label>
                <label className="task-form-field">
                  <span>绑卡信息（可选）</span>
                  <input
                    type="password"
                    value={batchPaymentCard}
                    onChange={(event) => setBatchPaymentCard(event.target.value)}
                    placeholder="卡号|月|年|CVC|邮编"
                    autoComplete="off"
                  />
                </label>
              </>
            ) : null}
            <label className="task-form-field">
              <span>代理模式</span>
              <ThemedSelect value={effectiveBatchProxyMode} options={batchProxyModeOptions} onChange={setBatchProxyMode} />
            </label>
            {effectiveBatchProxyMode === 'none' && defaultOffHint ? (
              <p className="pool-muted" role="status" style={{ marginTop: 0 }}>
                {defaultOffHint}
              </p>
            ) : null}
            {effectiveBatchProxyMode === 'manual' ? (
              <label className="task-form-field">
                <span>手动代理（单条代理）</span>
                <input
                  value={batchProxyLine}
                  onChange={(event) => setBatchProxyLine(event.target.value)}
                  placeholder="http://user:pass@host:port 或 socks5://..."
                  autoComplete="off"
                />
              </label>
            ) : null}
            {canUseResin && effectiveBatchProxyMode === 'resin' ? (
              <div className="account-single-grid">
                <label className="task-form-field">
                  <span>Resin 国家代码</span>
                  <input value={batchResinCountry} onChange={(event) => setBatchResinCountry(event.target.value)} placeholder="US" autoComplete="off" />
                </label>
                <label className="task-form-field">
                  <span>地区 ID / 城市 ID</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input value={batchResinRegion} onChange={(event) => setBatchResinRegion(event.target.value)} placeholder="地区 ID（可选）" autoComplete="off" />
                    <input value={batchResinCity} onChange={(event) => setBatchResinCity(event.target.value)} placeholder="城市 ID（可选）" autoComplete="off" />
                  </div>
                </label>
              </div>
            ) : null}
            <div className="modal-actions">
              <button type="button" onClick={() => setBatchJobOpen(false)} disabled={batchJobBusy}>
                取消
              </button>
              <button type="submit" className="modal-primary-btn" disabled={batchJobBusy}>
                {batchJobBusy ? '提交中…' : '提交并启动任务'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {autoPayEditor ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={() => {
            if (!autoPaySaving) {
              autoPaySessionRef.current += 1;
              setAutoPayEditor(null);
            }
          }}
        >
          <form
            className="pool-modal pool-modal-compact"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => void saveAutoPay(event)}
          >
            <ModalTitleBar
              title={`自动跑付 · ${autoPayEditor.email}`}
              disabled={autoPaySaving}
              onClose={() => {
                if (!autoPaySaving) {
                  autoPaySessionRef.current += 1;
                  setAutoPayEditor(null);
                }
              }}
            />
            {autoPayError ? <div role="alert" className="google-family-banner tone-error">{autoPayError}</div> : null}
            {!autoPayError && autoPayLoadError ? (
              <div role="alert" className="google-family-banner tone-warning">
                <span>上次刷新失败{autoPayHasLoaded ? '（已保留旧数据）' : ''}：{autoPayLoadError}</span>
              </div>
            ) : null}
            <label className="task-form-field">
              <span>上到哪个站点账号</span>
              <ThemedSelect
                value={autoPaySiteId}
                disabled={autoPayLoading || autoPaySaving}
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
                disabled={autoPayLoading || autoPaySaving}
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
            {!autoPayLoading && !autoPayError && !autoPayLoadError && autoPayHasLoaded && autoPaySites.length === 0 ? (
              <p role="alert" className="pool-muted" style={{ color: '#b42334' }}>
                尚无站点账号，请先到左侧「上号管理」添加。
              </p>
            ) : null}
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="checkbox"
                checked={autoPayEnabled}
                disabled={autoPayLoading || autoPaySaving}
                onChange={(event) => setAutoPayEnabled(event.target.checked)}
              />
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
                          disabled={autoPayLoading || autoPaySaving}
                          onClick={() => void updateAutoPayPushStatus('pushed')}
                        >
                          标记已上号
                        </button>
                      ) : null}
                      {pushStatus && pushStatus !== 'queued' ? (
                        <button
                          type="button"
                          className="text-btn danger-text-btn"
                          disabled={autoPayLoading || autoPaySaving}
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
                <button type="button" className="text-btn danger-text-btn" disabled={autoPayLoading || autoPaySaving} onClick={() => void clearAutoPay()}>
                  清除
                </button>
              ) : null}
              <button
                type="button"
                disabled={autoPaySaving}
                onClick={() => {
                  if (!autoPaySaving) {
                    autoPaySessionRef.current += 1;
                    setAutoPayEditor(null);
                  }
                }}
              >
                取消
              </button>
              <button type="submit" className="modal-primary-btn" disabled={autoPayLoading || autoPaySaving || !autoPaySiteId}>
                {autoPaySaving ? '保存中…' : '保存'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
