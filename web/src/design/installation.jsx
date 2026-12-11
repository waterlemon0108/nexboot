import React from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n.js';
import { api } from '../lib/api.js';
import { onMutation, usePolling, useResource } from '../lib/hooks.js';
import { Modal } from './overlay.jsx';
import { useStore } from './store.jsx';
import { Field } from './primitives.jsx';
import { TaskLogs } from './task-logs.jsx';
import { fmtMac } from '../lib/format.js';
import { textFromCode } from '../lib/text.js';

const PHASE_IDS = ['preparing', 'waiting', 'installing', 'initializing', 'installed', 'saving', 'verifying', 'cancelling', 'failed', 'cancelled', 'ready'];
// 「等待关机保存」并入「保存」一格，阶段条只给运维看大步骤。
const STEPS = [['prepare', ['preparing']], ['waitBoot', ['waiting']], ['install', ['installing']], ['firstBoot', ['initializing']], ['save', ['installed', 'saving']], ['verify', ['verifying']]];
const RUNNING = STEPS.flatMap(([, phases]) => phases);

export const installationPhaseLabel = (phase) => PHASE_IDS.includes(phase) ? i18n.t(`install.phase.${phase}`) : (phase || '');
export const installationRunning = (phase) => RUNNING.includes(phase);
export const installationShowsProgress = (s) => ['installing', 'initializing', 'saving'].includes(s.phase) && s.progress > 0;

export function InstallationPhase({session}) {
  useTranslation();
  return <span className={`chip ${session.phase === 'failed' ? 'rose' : session.phase === 'ready' ? 'emerald' : ['cancelled','cancelling'].includes(session.phase) ? '' : 'cyan'}`}>{installationPhaseLabel(session.phase)}</span>;
}

function Steps({phase}) {
  const { t } = useTranslation();
  const at = STEPS.findIndex(([, phases]) => phases.includes(phase));
  if (at < 0) return null;
  return <ol aria-label={t('install.stepsLabel')} className="row" style={{listStyle:'none', margin:0, padding:0, gap:6, flexWrap:'wrap'}}>
    {STEPS.map(([id], i) => <li key={id} aria-current={i === at ? 'step' : undefined}
      className={`chip ${i === at ? 'cyan' : i < at ? 'emerald' : ''}`}>{t(`install.step.${id}`)}</li>)}
  </ol>;
}

const fileName = (path) => (path || '').split('/').pop() || i18n.t('install.unrecorded');
export const installationOSLabel = (s) => {
  const distributions = {'anaconda-centos':'CentOS', 'anaconda-rhel':'RHEL', 'anaconda-rocky':'Rocky Linux', 'anaconda-alma':'AlmaLinux'};
  const os = s.os_type !== 'linux' ? 'Windows' : distributions[s.distribution] || (!s.distribution || s.distribution.startsWith('ubuntu') ? 'Ubuntu' : 'Linux');
  const v = String(s.version || '').trim();
  return v.toLowerCase().startsWith(os.toLowerCase()) ? v : `${os}${v ? ` ${v}` : ''}`;
};

// 一次 ISO 安装的唯一详情面：进度、日志、重试和放弃都在这里完成，不弹第二层。
// intent 为 retry / abandon 时打开即展开对应的确认区（镜像卡片上的按钮走这里）。
export function InstallationDetails({id, intent, onClose, onChanged, onEditSettings}) {
  const { t } = useTranslation();
  const store = useStore();
  const {data:s, loading, error, reload, setData} = useResource(() => api.getInstallation(id), [id]);
  const [mode, setMode] = React.useState(intent || null);
  const [password, setPassword] = React.useState('');
  const [logsOpen, setLogsOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState('');
  usePolling(reload, {intervalMs:3000, active:!!s && !busy && !['failed','ready','cancelled'].includes(s.phase)});

  const changed = (next) => { setData(next); onMutation.emit(); onChanged?.(); };
  const back = () => { setMode(null); setActionError(''); };
  const editSettings = () => {
    onClose();
    if (onEditSettings) onEditSettings(s);
    else store.goto('images', {recreateInstallationId:s.id});
  };
  const abandon = async () => {
    setBusy(true); setActionError('');
    try {
      const next = await api.cancelInstallation(id);
      changed(next);
      if (next.phase === 'cancelled') { store.toast(t('install.abandoned', { name: next.name }), 'ok'); onClose(); }
      else setMode(null);
    } catch (e) { setActionError(e.message || t('install.cleanupFailed')); }
    finally { setBusy(false); }
  };
  // 先确认原 ISO 还在再清理：文件没了就留着这次安装，让运维换文件而不是两头落空。
  const restart = async () => {
    setBusy(true); setActionError('');
    try {
      const src = await api.listInstallationSources();
      if (!(src?.items || []).some(f => f.path === s.source_path)) {
        const dir = src?.import_dir ? ` ${src.import_dir}` : '';
        throw new Error(t('install.sourceMissing', { path: s.source_path || '', dir }));
      }
      // 重新识别只读目录和几个小文件；原会话的校验值一并带上，复制 ISO 时核对文件没被换掉。
      const meta = await api.inspectInstallationISO(s.source_path);
      if (s.phase !== 'cancelled') {
        const next = await api.cancelInstallation(id);
        changed(next);
        if (next.phase !== 'cancelled') throw new Error(t('install.closeClientFirst', { mac: fmtMac(s.mac) }));
      }
      await api.createInstallation({source_path:s.source_path, source_fingerprint:meta.fingerprint, source_sha256:s.source_sha256, edition_index:s.edition_index,
        name:s.name, size_gib:s.size_gib, mac:s.mac, ip:s.ip, netmask:s.netmask, gateway:s.gateway, dns1:s.dns1,
        username:s.username, password});
      onMutation.emit(); onChanged?.();
      // 进度在镜像卡片上看，不再换成新安装的详情。
      store.toast(t('install.restarted', { phase: t('install.phase.waiting'), mac: fmtMac(s.mac) }), 'ok');
      onClose();
    } catch (e) { setActionError(e.message || t('install.restartFailed')); }
    finally { setBusy(false); }
  };
  const retrySave = async () => {
    setBusy(true); setActionError('');
    try { changed(await api.retryInstallation(id)); }
    catch (e) { setActionError(e.message || t('install.saveFailed')); }
    finally { setBusy(false); }
  };

  const locked = busy || loading || !!error;
  const running = !!s && installationRunning(s.phase);
  const canRetry = !!s && ['failed','cancelled'].includes(s.phase);
  const canAbandon = !!s && (running || s.phase === 'failed');
  const footer = !s ? null
    : mode === 'abandon' && canAbandon ? <>
      <button className="btn" disabled={busy} onClick={back}>{t('install.back')}</button>
      <button className="btn danger" disabled={busy} onClick={abandon}>{busy ? t('install.cleaning') : t('install.confirmAbandon')}</button>
    </> : mode === 'retry' && canRetry ? <>
      <button className="btn" disabled={busy} onClick={back}>{t('install.back')}</button>
      <button className="btn primary" disabled={busy || password.length < 8} onClick={restart}>{busy ? t('install.working') : t('install.start')}</button>
    </> : <>
      {canAbandon && <button className="btn ghost" disabled={locked} onClick={() => setMode('abandon')}>{t('install.abandon')}</button>}
      {s.phase === 'saving' && s.error && <button className="btn primary" disabled={locked} onClick={retrySave}>{busy ? t('install.working') : t('install.retrySave')}</button>}
      {canRetry && <button className="btn primary" disabled={locked} onClick={() => setMode('retry')}>{t('install.retry')}</button>}
    </>;

  return <Modal open title={t('install.title')} size="lg" onClose={() => !busy && onClose()} footer={footer}>
    {loading && !s && <p className="hint">{t('install.reading')}</p>}
    {error && <p role="alert" className="hint">{error} <button className="btn" onClick={reload}>{t('install.retry')}</button></p>}
    {s && <div className="col" style={{gap:14}}>
      <div className="row" style={{justifyContent:'space-between', flexWrap:'wrap'}}><strong className="ellip" title={s.name}>{s.name}</strong><InstallationPhase session={s}/></div>
      <div className="meta mono">{t('install.clientLine', { os: installationOSLabel(s), mac: fmtMac(s.mac), ip: s.ip })}</div>
      <Steps phase={s.phase}/>
      {s.phase === 'failed'
        ? <div style={{color:'var(--rose)', overflowWrap:'anywhere'}}>{textFromCode(s.error_code, s.error_args, s.error) || t('install.failedFallback')}</div>
        : <p className="hint" style={{margin:0}}>{s.phase === 'cancelling' ? t('install.cancellingClient', { mac: fmtMac(s.mac) }) : s.phase === 'cancelled' ? t('install.cleaned') : textFromCode(s.message_code, s.message_args, s.message)}</p>}
      {s.phase === 'saving' && s.error && <p style={{color:'var(--rose)', overflowWrap:'anywhere', margin:0}}>{textFromCode(s.error_code, s.error_args, s.error)}</p>}
      {installationShowsProgress(s) && <div className="bar cyan" role="progressbar" aria-label={t('install.progress')} aria-valuenow={s.progress} aria-valuemin={0} aria-valuemax={100}><span style={{width:`${s.progress}%`}}/></div>}
      {mode === 'abandon' && canAbandon && <p style={{margin:0, padding:12, borderRadius:6, background:'var(--rose-soft)', overflowWrap:'anywhere'}}>
        {t('install.abandonBody', { name: s.name })}{running && t('install.closeClientShort', { mac: fmtMac(s.mac) })}
      </p>}
      {mode === 'retry' && canRetry && <div style={{padding:12, borderRadius:6, background:'var(--bg-0)'}}>
        <p className="hint" style={{marginTop:0}}>{t('install.retryIntro')}</p>
        <p className="meta mono" style={{overflowWrap:'anywhere'}}>{t('install.fileLine', { file: fileName(s.source_path), size: s.size_gib || '—', user: s.username || '—' })}</p>
        <Field label={t('install.initialPassword')} required hint={password && password.length < 8
          ? <span style={{color:'var(--rose)'}}>{t('install.passwordShort', { n: password.length })}</span>
          : t('install.passwordHint')}>
          <input className="input" type="password" autoComplete="new-password" aria-label={t('install.initialPassword')} style={{width:'100%'}}
            value={password} onChange={e => setPassword(e.target.value)}/>
        </Field>
        <button className="btn ghost" disabled={busy} onClick={editSettings}>{t('install.editSettings')}</button>
      </div>}
      {actionError && <div role="alert" style={{color:'var(--rose)', overflowWrap:'anywhere'}}>{actionError}</div>}
      {s.task_id && <details onToggle={e => setLogsOpen(e.currentTarget.open)}>
        <summary className="hint" style={{cursor:'pointer'}}>{t('install.logs')}</summary>
        {logsOpen && <TaskLogs taskId={s.task_id} installation os={s.os_type} distribution={s.distribution} tail={40}/>}
      </details>}
    </div>}
  </Modal>;
}
