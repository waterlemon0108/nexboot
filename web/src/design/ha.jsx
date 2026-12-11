// 操作者视角的高可用：本节点角色、对端是否跟随，以及唯一的主动操作——计划切换。
// 危险操作已由后端闸门拦住（备机上的写入返回 503 并给出指引），这里只负责指路。
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Icons } from './icons.jsx';
import { useStore } from './store.jsx';
import { Modal } from './overlay.jsx';
import { Tip } from './primitives.jsx';
import { api } from '../lib/api.js';
import { useResource, useMutation } from '../lib/hooks.js';
import { textFromCode } from '../lib/text.js';
const { useState, useEffect, useRef } = React;

function roleOf(role, t, fallback = '') {
  if (role === 'active') return { chip: 'emerald', text: t('ha.role.active') };
  if (role === 'standby') return { chip: 'amber', text: t('ha.role.standby') };
  return { chip: '', text: role || fallback };
}

function replSummary(targets, t) {
  if (!targets.length) return <span className="meta">{t('ha.noSync')}</span>;
  const target = targets[0];
  if (target.last_error) return <span style={{ color: 'var(--rose)' }}>{t('ha.syncError', { error: target.last_error })}</span>;
  if (!target.last_snapshot) return <span className="meta">{t('ha.notSynced')}</span>;
  return <span>{t('ha.ago', { n: target.lag_seconds })} <span className="mono meta">({target.last_snapshot})</span></span>;
}

// HACard 在系统设置页上。单节点（无对端）时直接说明，不把未配对当成问题。
export function HACard() {
  const { t } = useTranslation();
  const store = useStore();
  const { data, loading, error, reload } = useResource(() => api.getHA(), []);
  const repl = useResource(() => api.getReplication(), []);
  // 主机上的 peer_url 是 VIP（即它自己），其余节点从节点表列出。
  const roster = useResource(() => api.listClusterNodes(), []);
  const { busy, run } = useMutation(store.toast);
  const [confirmOn, setConfirmOn] = useState(false);
  const [rate, setRate] = useState(null); // null 表示未改动
  const settle = useRef(null);
  useEffect(() => () => clearTimeout(settle.current), []);

  const ha = data || {};
  const paired = !!ha.peer_url;
  const role = roleOf(ha.role, t, '…');
  const targets = (repl.data && repl.data.targets) || [];
  const nodes = (roster.data && roster.data.items) || [];
  const others = nodes.filter(n => n.id !== ha.node_id);
  const selfIP = (nodes.find(n => n.id === ha.node_id) || {}).ip;

  const doSwitch = async () => {
    if (await run(() => api.plannedSwitch(),
      t('ha.switchStarted'), { errMsg: t('ha.switchNotRun') })) {
      setConfirmOn(false);
      // 服务会在底下重启，页面下次读取时显示新角色；等稳定后重载能重载的数据。
      settle.current = setTimeout(() => { reload(); repl.reload(); roster.reload(); }, 4000);
    }
  };

  return (
    <div className="card" style={{ padding: 0 }}>
      <div className="card-h">
        <div className="card-title"><Icons.Server size={14}/> {t('ha.title')}</div>
      </div>
      <div style={{ padding: 16 }}>
        {loading && <div className="hint">{t('ha.reading')}</div>}
        {error && <div style={{ fontSize: 13, color: 'var(--rose)' }}>{t('ha.readFailed', { error })}</div>}
        {!loading && !error && !paired && <StandaloneCluster />}
        {!loading && !error && paired && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16, fontSize: 14 }}>
              <div data-testid="ha-self">
                <div className="row meta" style={{ gap: 6, minHeight: 22 }}>
                  {t('ha.self')} <span className={`chip ${role.chip}`}>{role.text}</span>
                </div>
                <div className="row" style={{ gap: 6, marginTop: 6, minHeight: 32 }}>
                  <span className="mono" title={t('ha.epochTitle', { epoch: ha.epoch, id: ha.node_id })}>{selfIP || ha.node_id}</span>
                  {ha.role === 'active' && (
                    <>
                      <button className="btn" style={{ padding: '2px 10px', marginLeft: 4 }} disabled={busy} onClick={() => setConfirmOn(true)}>{t('ha.switch')}</button>
                      <Tip label={t('ha.switchHelpLabel')} text={t('ha.switchHelp')}/>
                    </>
                  )}
                </div>
              </div>
              {ha.role === 'active' ? (
                <div>
                  <div className="row meta" style={{ gap: 6, minHeight: 22 }}>
                    {t('ha.others')} {!roster.error && others.some(n => n.online && (!n.ha_state || n.ha_state === 'standby')) && <span className="chip amber">{t('ha.role.standby')}</span>}
                  </div>
                  <div data-testid="ha-others" className="row" style={{ flexWrap: 'wrap', gap: 12, marginTop: 6, minHeight: 32 }}>
                    {roster.loading && <span className="meta">{t('ha.reading')}</span>}
                    {!roster.loading && roster.error && <span style={{ color: 'var(--rose)' }}>{t('ha.rosterFailed', { error: roster.error })}</span>}
                    {!roster.loading && !roster.error && others.length === 0 && <span className="meta">{t('ha.none')}</span>}
                    {!roster.error && others.map(n => {
                      const nodeRole = roleOf(n.ha_state, t);
                      return (
                        <span key={n.id} className="row" style={{ gap: 4 }}>
                          <span className="mono">{n.ip || n.id}</span>
                          {!n.online
                            ? <span className="chip rose">{t('ha.offline')}</span>
                            : n.ha_state && n.ha_state !== 'standby' && <span className={`chip ${nodeRole.chip}`}>{nodeRole.text}</span>}
                        </span>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div>
                  <div className="row meta" style={{ gap: 6, minHeight: 22 }}>
                    {t('ha.activeLabel')} {ha.peer_reachable
                      ? <span className={`chip ${roleOf(ha.peer_role, t).chip}`}>{roleOf(ha.peer_role, t).text}</span>
                      : <span className="chip rose">{t('ha.unreachable')}</span>}
                  </div>
                  <div className="mono" style={{ marginTop: 6, minHeight: 32, display: 'flex', alignItems: 'center' }}>{ha.peer_url}</div>
                </div>
              )}
              <div>
                <div className="row meta" style={{ gap: 6, minHeight: 22 }}>
                  {t('ha.sync')} <span style={{ color: 'var(--fg)' }}>{replSummary(targets, t)}</span>
                </div>
                {ha.role === 'active' && (
                  <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginTop: 6, minHeight: 32 }}>
                    <label className="meta" htmlFor="ha-rate">{t('ha.rate')}</label>
                    <input id="ha-rate" aria-label={t('ha.rate')} className="input" style={{ width: 90 }} type="number" min="0"
                      value={rate === null ? String(ha.rate_mbps ?? '') : rate}
                      onChange={e => setRate(e.target.value)}/>
                    <span className="meta">MB/s{ha.rate_source === 'default' ? t('ha.rateDefault') : ''}</span>
                    {rate !== null && rate !== String(ha.rate_mbps) && (
                      <button className="btn" disabled={busy} onClick={async () => {
                        const n = parseInt(rate, 10);
                        if (Number.isNaN(n) || n < 0) { store.toast(t('ha.rateInvalid'), 'err'); return; }
                        if (await run(() => api.setHARate(n),
                          n === 0 ? t('ha.rateUnlimited') : t('ha.rateSet', { n }),
                          { errMsg: t('ha.saveFailed') })) { setRate(null); reload(); }
                      }}>{t('ha.saveRate')}</button>
                    )}
                    <Tip label={t('ha.rateHelpLabel')} text={t('ha.rateHelp')}/>
                  </div>
                )}
              </div>
            </div>
            {ha.role === 'standby' && (
              <div className="hint" style={{ marginTop: 12 }}>
                {t('ha.standbyBefore')}<a className="mono" href={ha.peer_url} style={{ color: 'var(--cyan)' }}>{ha.peer_url}</a>{t('ha.standbyAfter')}
              </div>
            )}
          </>
        )}
      </div>

      <Modal open={confirmOn} onClose={() => !busy && setConfirmOn(false)} title={t('ha.switch')} size="md"
        footer={<>
          <button className="btn" disabled={busy} onClick={() => setConfirmOn(false)}>{t('common.cancel')}</button>
          <button className="btn primary" disabled={busy} onClick={doSwitch}>{busy ? t('ha.switching') : t('ha.switchVerb')}</button>
        </>}>
        <div className="hint">
          {t('ha.switchBefore')}
          <b>{t('ha.switchBold')}</b>{t('ha.switchAfter')}
        </div>
      </Modal>
    </div>
  );
}

// StandaloneCluster 是单机节点唯一的 HA 操作：成为集群的第一个节点。其它机器从集群的「添加节点」加入。
function StandaloneCluster() {
  const { t } = useTranslation();
  const store = useStore();
  const { busy, run } = useMutation(store.toast);
  const [creating, setCreating] = useState(false);
  const [vip, setVip] = useState('');

  const submitCreate = async () => {
    if (!vip.trim()) { store.toast(t('ha.needVip'), 'err'); return; }
    if (await run(() => api.createCluster({ vip: vip.trim() }),
      t('ha.creatingToast'))) {
      setCreating(false);
    }
  };

  return (
    <>
      <div className="hint">{t('ha.standalone')}</div>
      <div style={{ marginTop: 12, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn primary" onClick={() => setCreating(true)}>{t('ha.createCluster')}</button>
        <span className="hint">{t('ha.createHint')}</span>
      </div>

      <Modal open={creating} onClose={() => !busy && setCreating(false)} title={t('ha.createTitle')} size="md"
        footer={<>
          <button className="btn" disabled={busy} onClick={() => setCreating(false)}>{t('common.cancel')}</button>
          <button className="btn primary" disabled={busy} onClick={submitCreate}>{busy ? t('ha.creating') : t('ha.create')}</button>
        </>}>
        <div style={{ display: 'grid', gap: 12 }} data-testid="create-cluster-form">
          <div className="hint">
            {t('ha.createLead')}<b>{t('ha.role.active')}</b>{t('ha.createMid')}
            {t('ha.createTail')}
          </div>
          <label style={{ display: 'grid', gap: 4 }}>
            <span className="meta">{t('ha.vip')}</span>
            <input className="input" placeholder={t('ha.vipPlaceholder')} value={vip}
              autoFocus onChange={e => setVip(e.target.value)} />
            <span className="hint">{t('ha.vipHint')}</span>
          </label>
        </div>
      </Modal>

    </>
  );
}

// StandbyBanner 在外壳中：备机上每个页面先给出去主机的入口，免得第一次写入就被闸门弹回。
// 持有 VIP 的备机例外：操作者本就经 VIP 进来，此时要说明为何还不是写入者、接下来会怎样。
export function StandbyBanner() {
  const { t } = useTranslation();
  const { data, reload } = useResource(() => api.getHA(), []);
  const ha = data || {};
  const takingOver = ha.role === 'standby' && !!ha.holds_vip;
  React.useEffect(() => {
    if (!takingOver) return undefined;
    const timer = setInterval(reload, 10000); // 过渡状态，及时刷新避免显示旧信息
    return () => clearInterval(timer);
  }, [takingOver, reload]);
  if (ha.role !== 'standby') return null;
  const bar = {
    padding: '6px 14px', fontSize: 14, background: 'rgba(245,158,11,.12)',
    borderBottom: '1px solid var(--line)', display: 'flex', gap: 8, alignItems: 'center',
  };
  if (takingOver) {
    const takeover = ha.takeover || {};
    const reason = textFromCode(takeover.reason_code, takeover.reason_args, takeover.reason);
    return (
      <div role="status" style={{ ...bar, flexWrap: 'wrap' }}>
        <Icons.Shield size={14}/>
        {takeover.phase === 'refused' ? (
          <>
            <span>{t('ha.notYet', { reason })}</span>
            <span className="hint">{t('ha.notYetHint')}</span>
          </>
        ) : (
          <span>{reason ? t('ha.takingOverReason', { reason }) : t('ha.takingOverSoon')}</span>
        )}
      </div>
    );
  }
  return (
    <div role="status" style={bar}>
      <Icons.Shield size={14}/>
      <span>{t('ha.bannerStandby')}</span>
      <a className="mono" href={ha.peer_url} style={{ color: 'var(--cyan)' }}>{ha.peer_url}</a>
      <span>{t('ha.bannerGo')}</span>
    </div>
  );
}
