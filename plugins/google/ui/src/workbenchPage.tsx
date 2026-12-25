import { useEffect, useRef, useState, type FormEvent } from 'react';
import { notify } from '../notifications';
import { ThemedSelect } from '../themedSelect';
import { googleAction } from './api';
import { bridge } from './bridge';
import { useHostContext } from './context';
import {
  FAILURE_MODE_OPTIONS,
  FAMILY_MODES,
  PROXY_MODE_OPTIONS,
  type FamilyMode,
  type WorkbenchMode,
} from './types';

export function GoogleWorkbenchPage() {
  const currentUser = useHostContext();
  const isAdmin = currentUser.role === 'admin';
  const canUseResin = isAdmin || Boolean(currentUser.resinAvailable);
  const defaultOutboundProxy = currentUser.defaultOutboundProxy;
  const defaultProxyRegion = defaultOutboundProxy?.regionLabel || defaultOutboundProxy?.regionCode || '';
  const proxyModeOptions = isAdmin
    ? PROXY_MODE_OPTIONS
    : PROXY_MODE_OPTIONS.filter((option) => option.value === 'manual' || (canUseResin && option.value === 'resin'));
  const [mode, setMode] = useState<WorkbenchMode>('antigravity_rt');
  const [accountsText, setAccountsText] = useState('');
  const [checkRegion, setCheckRegion] = useState(false);
  const [checkGcp, setCheckGcp] = useState(false);
  const [checkFamily, setCheckFamily] = useState(false);
  const [skipVerification, setSkipVerification] = useState(false);

  const [familyMode, setFamilyMode] = useState<FamilyMode>('full');
  const [managerLine, setManagerLine] = useState('');
  const [membersText, setMembersText] = useState('');
  const [failureMode, setFailureMode] = useState('off');
  const [paymentCard, setPaymentCard] = useState('');

  const [proxyMode, setProxyMode] = useState(isAdmin ? 'none' : 'manual');
  const [proxyLinesText, setProxyLinesText] = useState('');
  const [proxyUseLimit, setProxyUseLimit] = useState('1');
  const [resinCountry, setResinCountry] = useState('');
  const [resinRegion, setResinRegion] = useState('');
  const [resinCity, setResinCity] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const effectiveProxyMode = isAdmin ? proxyMode : canUseResin && proxyMode === 'resin' ? 'resin' : 'manual';

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    const submittedMode = mode;
    setBusy(true);
    setError('');
    try {
      await googleAction('jobs/submit', {
        mode: submittedMode,
        accountsText,
        checkRegion,
        checkGcp,
        checkFamily,
        skipAccountVerification: skipVerification,
        familyMode,
        managerLine,
        membersText,
        familyJoinFailureMode: failureMode,
        familyPaymentCard: paymentCard,
        proxyMode: effectiveProxyMode,
        proxyLinesText,
        proxyUseLimit: Number.parseInt(proxyUseLimit, 10) || 1,
        resinCountry,
        resinRegion,
        resinCity,
      });
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      const msg = (err as Error).message || '操作失败';
      setError(msg);
      setBusy(false);
      notify.error(msg);
      return;
    }

    if (!mountedRef.current) {
      return;
    }
    if (submittedMode === 'antigravity_rt') {
      setAccountsText('');
    } else {
      setManagerLine('');
      setMembersText('');
    }
    notify.success('已在「谷歌工作台」分组创建并启动任务');

    try {
      await bridge.refreshAccountPool();
    } catch (refreshErr) {
      if (!mountedRef.current) {
        return;
      }
      notify.warning(`任务已创建，但账号池刷新失败：${(refreshErr as Error).message || '未知错误'}`);
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  return (
    <div className="account-pool-wrap compact-page-wrap service-settings-scroll">
      <section className="card service-module-editor">
        <div className="pool-tab-row">
          <button
            type="button"
            className={`pool-tab ${mode === 'antigravity_rt' ? 'active' : ''}`}
            onClick={() => setMode('antigravity_rt')}
          >
            Google 登录与反重力授权（提 RT）
          </button>
          <button
            type="button"
            className={`pool-tab ${mode === 'family' ? 'active' : ''}`}
            onClick={() => setMode('family')}
          >
            家庭组批量作业
          </button>
        </div>

        <form autoComplete="off" className="pool-form-col" onSubmit={(event) => void handleSubmit(event)}>
          {mode === 'antigravity_rt' ? (
            <>
              <label className="task-form-field">
                <span>Google 账号列表（每行一条：纯邮箱复用账号池，或 邮箱----密码----辅助邮箱----2FA）</span>
                <textarea
                  rows={4}
                  value={accountsText}
                  onChange={(event) => setAccountsText(event.target.value)}
                  placeholder={'user1@gmail.com\nuser2@gmail.com----password----recovery@example.com----2FA'}
                  autoComplete="off"
                />
              </label>
              <div className="pool-tab-row" style={{ flexWrap: 'wrap' }}>
                <label className="pool-column-check">
                  <input type="checkbox" checked={checkRegion} onChange={(event) => setCheckRegion(event.target.checked)} />
                  <span>检测地区</span>
                </label>
                <label className="pool-column-check">
                  <input type="checkbox" checked={checkGcp} onChange={(event) => setCheckGcp(event.target.checked)} />
                  <span>检测 GCP</span>
                </label>
                <label className="pool-column-check">
                  <input type="checkbox" checked={checkFamily} onChange={(event) => setCheckFamily(event.target.checked)} />
                  <span>检测家庭状态</span>
                </label>
                <label className="pool-column-check">
                  <input type="checkbox" checked={skipVerification} onChange={(event) => setSkipVerification(event.target.checked)} />
                  <span>跳过资格验证</span>
                </label>
              </div>
            </>
          ) : (
            <>
              <div className="account-single-grid">
                <label className="task-form-field">
                  <span>作业模式</span>
                  <ThemedSelect value={familyMode} options={FAMILY_MODES} onChange={(value) => setFamilyMode(value as FamilyMode)} />
                </label>
                <label className="task-form-field">
                  <span>加入失败处理</span>
                  <ThemedSelect value={failureMode} options={FAILURE_MODE_OPTIONS} onChange={setFailureMode} />
                </label>
              </div>
              <label className="task-form-field">
                <span>
                  {familyMode === 'member'
                    ? '母号邮箱（仅子号接邀只需纯邮箱）'
                    : '母号账号（支持纯邮箱复用账号池，或 邮箱----密码----辅助邮箱----2FA）'}
                </span>
                <input
                  value={managerLine}
                  onChange={(event) => setManagerLine(event.target.value)}
                  placeholder={
                    familyMode === 'member'
                      ? 'manager@gmail.com'
                      : 'manager@gmail.com 或 manager@gmail.com----password----recovery@example.com----2FA'
                  }
                  autoComplete="off"
                />
              </label>
              {familyMode !== 'delete' ? (
                <>
                  <label className="task-form-field">
                    <span>
                      {familyMode === 'manager' || familyMode === 'remove'
                        ? '子号列表（每行一条：只需纯邮箱，或完整凭据）'
                        : '子号列表（每行一条：支持纯邮箱复用账号池，或 邮箱----密码----辅助邮箱----2FA）'}
                    </span>
                    <textarea
                      rows={3}
                      value={membersText}
                      onChange={(event) => setMembersText(event.target.value)}
                      placeholder={'member1@gmail.com\nmember2@gmail.com----password----recovery@example.com----2FA'}
                      autoComplete="off"
                    />
                  </label>
                  <label className="task-form-field">
                    <span>绑卡信息（可选）</span>
                    <input
                      type="password"
                      value={paymentCard}
                      onChange={(event) => setPaymentCard(event.target.value)}
                      placeholder="卡号|月|年|CVC|邮编"
                      autoComplete="off"
                    />
                  </label>
                </>
              ) : null}
            </>
          )}

          <div className="account-single-grid">
            <label className="task-form-field">
              <span>代理模式</span>
              <ThemedSelect value={effectiveProxyMode} options={proxyModeOptions} onChange={setProxyMode} />
            </label>
            {effectiveProxyMode === 'manual' && mode === 'antigravity_rt' ? (
              <label className="task-form-field">
                <span>单代理复用上限</span>
                <input
                  type="number"
                  min={1}
                  value={proxyUseLimit}
                  onChange={(event) => setProxyUseLimit(event.target.value)}
                  autoComplete="off"
                />
              </label>
            ) : null}
          </div>
          {effectiveProxyMode === 'manual' ? (
            <label className="task-form-field">
              <span>手动代理列表（{mode === 'antigravity_rt' ? '每行一条，按顺序分配' : '单条代理'}）</span>
              <textarea
                rows={2}
                value={proxyLinesText}
                onChange={(event) => setProxyLinesText(event.target.value)}
                placeholder="http://user:pass@host:port 或 socks5://..."
                autoComplete="off"
              />
              {!isAdmin && !proxyLinesText.trim() ? (
                <em className="pool-muted" role="status">
                  {defaultOutboundProxy?.available && defaultProxyRegion
                    ? `未填写时将回退系统默认代理（地区：${defaultProxyRegion}）`
                    : '系统未配置默认代理，请填写手动代理'}
                </em>
              ) : null}
            </label>
          ) : null}
          {canUseResin && effectiveProxyMode === 'resin' ? (
            <div className="account-single-grid">
              <label className="task-form-field">
                <span>Resin 国家代码</span>
                <input value={resinCountry} onChange={(event) => setResinCountry(event.target.value)} placeholder="US" autoComplete="off" />
              </label>
              <label className="task-form-field">
                <span>地区 ID / 城市 ID</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input value={resinRegion} onChange={(event) => setResinRegion(event.target.value)} placeholder="地区 ID（可选）" autoComplete="off" />
                  <input value={resinCity} onChange={(event) => setResinCity(event.target.value)} placeholder="城市 ID（可选）" autoComplete="off" />
                </div>
              </label>
            </div>
          ) : null}

          <div className="account-editor-actions">
            <button className="pill-btn" type="submit" disabled={busy}>
              {busy ? '提交中…' : '提交并启动任务'}
            </button>
          </div>
        </form>
      </section>

      {error ? <p role="alert" className="pool-muted">{error}</p> : null}

    </div>
  );
}
