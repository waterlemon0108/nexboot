import React from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n.js';
import { Icons } from '../icons.jsx';
import { useStore } from '../store.jsx';
import { Modal, useConfirm } from '../overlay.jsx';
import { Field, Select, TableState, Pager, SearchBox } from '../primitives.jsx';
import { api } from '../../lib/api.js';
import { fmtDateTime, modelSource } from '../../lib/format.js';
import { textFromCode } from '../../lib/text.js';
import { useResource, useMutation, usePolling, usePaged } from '../../lib/hooks.js';
const { useState, useEffect } = React;

function st(key, opts) {
  return i18n.t(`models.${key}`, opts);
}

const STATUS_META = { ok: ['emerald', 'status.ok'], waiting: ['', 'status.waiting'], failed: ['rose', 'status.failed'], adapting: ['amber', 'status.adapting'], idle: ['', 'status.idle'] };
const CATEGORY_IDS = ['boot_critical_nic', 'nic', 'gpu', 'audio', 'chipset', 'other'];
const CATEGORY_KEYS = { boot_critical_nic: 'category.bootNic', nic: 'category.nic', gpu: 'category.gpu', audio: 'category.audio', chipset: 'category.chipset', other: 'category.other' };
const RISK_KEYS = { unsigned: 'risk.unsigned', no_hwids: 'risk.noHwids', outdated: 'risk.outdated' };

function categoryLabel(id) {
  return CATEGORY_KEYS[id] ? st(CATEGORY_KEYS[id]) : (id || '');
}
function riskLabel(id) {
  return RISK_KEYS[id] ? st(RISK_KEYS[id]) : (id || '');
}
function categoryOptions() {
  return CATEGORY_IDS.map(value => ({ value, label: categoryLabel(value) }));
}

function PageModels() {
  useTranslation();
  const store = useStore();
  const [tab, setTab] = useState(store.route.params.tab || 'models');
  const [pick, setPick] = useState(null);
  const [adapt, setAdapt] = useState(null);
  const [q, setQ] = useState('');
  const [filterProfileID, setFilterProfileID] = useState('');
  const { data, loading, error, reload } = useResource(() => api.listModels(), []);
  const models = data || [];
  const pager = usePaged(models.filter(m => filterProfileID ? m.id === filterProfileID : !q || `${m.name} ${m.nic_name || ''} ${m.nic_label}`.toLowerCase().includes(q.toLowerCase())));
  usePolling(reload, { intervalMs: 5000, active: tab === 'models' });
  useEffect(() => {
    if (store.route.params.tab) setTab(store.route.params.tab);
    if (store.route.params.filterProfileId) {
      setTab('models');
      setQ(store.route.params.filterProfileName || '');
      setFilterProfileID(store.route.params.filterProfileId);
      setPick(null);
      setAdapt(null);
      pager.setPage(1);
    } else {
      setFilterProfileID('');
      if (store.route.params.profileId) {
        setPick({ id: store.route.params.profileId });
        if (store.route.params.adapt) setAdapt({ id: store.route.params.profileId, configId: store.route.params.sourceConfigId, terminalId: store.route.params.sourceTerminalId });
      }
    }
  }, [store.route.params]);
  const openAdapt = (id, configId) => {
    const source = store.route.params.filterProfileId === id ? store.route.params : null;
    setAdapt({ id, configId: configId || source?.sourceConfigId, terminalId: source?.sourceTerminalId });
  };
  return <div className="fade-in" style={{ minWidth: 0 }}>
      <div className="tabs">
        <button style={{ background: 'transparent', borderTop: 0, borderLeft: 0, borderRight: 0 }} className={`tab ${tab === 'models' ? 'active' : ''}`} onClick={() => setTab('models')}>{st('tab.models')} <span className="count">{models.length}</span></button>
        <button style={{ background: 'transparent', borderTop: 0, borderLeft: 0, borderRight: 0 }} className={`tab ${tab === 'packs' ? 'active' : ''}`} onClick={() => setTab('packs')}>{st('tab.packs')}</button>
      </div>
      {tab === 'models' && <>
        <p className="hint">{st('intro')}</p>
        <details className="hint" style={{ marginBottom: 14 }}>
          <summary style={{ cursor: 'pointer' }}>{st('guide.title')}</summary>
          <ol>
            <li>{st('guide.boot1')}</li>
            <li>{st('guide.boot2')}</li>
            <li>{st('guide.boot3')}</li>
          </ol>
        </details>
      </>}
      {tab === 'packs' ? <>{adapt && <p><button className="btn" onClick={() => setTab('models')}>{st('back')}</button></p>}<DriverPacks/></> : <div className="card" style={{ padding: 0 }}>
        <div className="card-h"><SearchBox placeholder={st('search')} value={q} onChange={q => { setQ(q); setFilterProfileID(''); pager.setPage(1); }}/></div>
        <div style={{ overflowX: 'auto' }}><table className="t"><thead><tr><th>{st('col.model')}</th><th>{st('col.nic')}</th><th>{st('col.firmware')}</th><th>{st('col.clients')}</th><th>{st('col.status')}</th><th className="t-actions"/></tr></thead>
          <tbody><TableState colSpan={6} loading={loading} error={error} empty={!pager.rows.length} hint={st('empty')}/>
            {pager.rows.map(m => <tr key={m.id}><td>{m.name}</td><td><div>{m.nic_name || m.nic_label}</div>{m.nic_name && <div className="mono meta">{m.nic_label}</div>}</td><td>{m.platform === 'efi' ? 'UEFI' : m.platform === 'pcbios' ? 'BIOS' : m.platform || '—'}</td><td>{m.terminals}</td><td><ModelStatus status={m.status}/>{bootSummary(m) && <div className="meta">{bootSummary(m)}</div>}</td>
              <td className="t-actions"><div>{m.status === 'failed' && <button className="btn" aria-label={st('action.adaptNamed', { name: m.name })} onClick={() => openAdapt(m.id)}>{st('action.adapt')}</button>}<button className="btn" onClick={() => setPick({ id: m.id })}>{st('action.detail')}</button></div></td></tr>)}
          </tbody></table></div><Pager {...pager.pager}/>
      </div>}
    {pick && <ModelDetail key={`detail-${pick.id}`} id={pick.id} open={tab === 'models' && !adapt}
      onClose={() => { setPick(null); if (!store.route.params.filterProfileId) store.goto('models'); }} onDone={reload}
      onAdapt={configId => openAdapt(pick.id, configId)}/>}
    {adapt && <ModelAdapt key={adapt.id} id={adapt.id} initialConfigID={adapt.configId} initialTerminalID={adapt.terminalId} open={tab === 'models'} onClose={() => setAdapt(null)} onDone={reload} onUpload={() => setTab('packs')}/ >}
  </div>;
}

function ModelStatus({ status }) {
  useTranslation();
  const [color, key] = STATUS_META[status] || STATUS_META.waiting;
  return <span className={`chip ${color}`}>{st(key)}</span>;
}

function bootLabel(boot) {
  const key = boot === 'ok' || boot === 'failed' ? boot : 'waiting';
  return st(`bootLabel.${key}`);
}

function bootCounts({ ok, failed, waiting }) {
  return [ok && st('boot.ok', { n: ok }), failed && st('boot.failed', { n: failed }), waiting && st('boot.waiting', { n: waiting })].filter(Boolean).join(' · ');
}

// 列表里状态下面那一行：失败只报失败台数，其余报已开机、未确认。
function bootSummary(m) {
  if (m.status === 'idle') return '';
  if (m.boot_failed) return st('boot.failed', { n: m.boot_failed });
  return bootCounts({ ok: m.boot_ok, waiting: m.boot_waiting });
}

// 先看进度代码，对不上再按中文 Message 匹配。旧任务没有代码。
function adaptNextStep(task) {
  const code = task?.MessageCode || '';
  if (task?.Status === 'success') return st('next.saved');
  if (task?.Status === 'failed') return st('next.failed');
  if (code === 'taskMsg.adapt.saving' || task?.Progress >= 90 || task?.Message?.includes('保存还原点')) return st('next.saving');
  if (code === 'taskMsg.adapt.booted' || code === 'taskMsg.adapt.generate' || task?.Progress >= 50 || task?.Message?.includes('已进入WinPE') || task?.Message?.includes('已进入 WinPE')) return st('next.inPe');
  if (code === 'taskMsg.adapt.guide' || code === 'taskMsg.adapt.waitBoot' || (task?.Status === 'running' && /引导客户机|等待客户机开机|请开启/.test(task.Message || ''))) return st('next.bootNow');
  if (task?.Status === 'pending' || /准备.*环境/.test(task?.Message || '')) return st('next.prepare');
  return st('next.reading');
}

function missingDriver(message, errorCode) {
  if (errorCode === 'taskErr.pe.driver' || errorCode === 'taskErr.pe.stage.driver' || errorCode === 'taskErr.pe.stage.identity') return true;
  return /找不到启动网卡.*(?:INF|驱动)|没有找到启动网卡|(?:没有匹配|未找到|缺少).*网卡驱动|请上传匹配的(?:已签名)?(?:网卡)?驱动(?:包)?|no published INF.*boot NIC|missing.*(?:boot )?NIC driver|no matching.*NIC driver|upload a matching(?: signed)?(?: NIC)? driver(?: pack)?/i.test(message || '');
}

function ModelAdapt({ id, initialConfigID, initialTerminalID, open = true, onClose, onDone, onUpload }) {
  const { t } = useTranslation();
  const store = useStore();
  const [form, setForm] = useState({ config_id: '', terminal_id: '', name: '' });
  const [result, setResult] = useState(null);
  const [submitError, setSubmitError] = useState('');
  const [submitErrorCode, setSubmitErrorCode] = useState('');
  const [incomplete, setIncomplete] = useState(false);
  const [returnToForm, setReturnToForm] = useState(false);
  const { busy, run } = useMutation(store.toast);
  const { data, loading, error } = useResource(async () => {
    const [model, images] = await Promise.all([api.getModel(id), api.listImages()]);
    const configs = (await Promise.all((images.items || []).filter(i => i.OSType === 'windows' && i.Purpose !== 'data').map(async i =>
      (await api.listConfigs(i.ID)).items.map(c => ({ ...c, label: `${i.Name} / ${c.Name}` }))))).flat();
    return { model, configs, terminals: (model.terminal_list || []).filter(t => t.state === 'offline') };
  }, [id]);
  useEffect(() => {
    if (data) {
      const preferred = initialConfigID || data.model.points?.find(p => p.failed && data.configs.some(c => c.ID === p.config_id))?.config_id;
      const terminal = initialTerminalID ? data.terminals.find(t => t.id === initialTerminalID)?.id : data.terminals[0]?.id;
      setForm(f => ({ ...f, config_id: f.config_id || (data.configs.some(c => c.ID === preferred) ? preferred : ''), terminal_id: f.terminal_id || terminal || '' }));
    }
  }, [data, initialConfigID, initialTerminalID]);
  const taskRes = useResource(() => result ? api.getTask(result.task_id) : Promise.resolve(null), [result?.task_id]);
  const sourceTerminal = data?.model.terminal_list?.find(t => t.id === initialTerminalID);
  const terminalHint = initialTerminalID && sourceTerminal?.state !== 'offline' && !form.terminal_id
    ? sourceTerminal?.state === 'online' ? st('hint.closeSource', { name: sourceTerminal.name || sourceTerminal.mac || initialTerminalID }) : st('hint.sourceMissing')
    : !data?.model.terminal_list?.length ? st('hint.noClients')
      : !data.terminals.length ? st('hint.shutdownOne') : st('hint.pickOffline');
  const task = taskRes.data;
  useEffect(() => { if (task?.Status === 'success') onDone?.(); }, [result?.task_id, task?.Status]);
  const failed = !!result && task?.Status === 'failed';
  const failureRes = useResource(async () => failed
    ? { ...(await api.terminalIdentity(form.terminal_id)), taskID: result.task_id }
    : null, [result?.task_id, task?.Status]);
  const next = failureRes.data?.next_boot;
  const checked = failureRes.data?.taskID === result?.task_id && !!next;
  const blocked = checked && (!!next.task_id || next.kind === 'wait');
  const canRetry = failed && checked && !failureRes.loading && !failureRes.error && !blocked;
  const retry = () => { setResult(null); taskRes.setData(null); failureRes.setData(null); };
  // 上传返程重新查占用；保存阶段失败的适配盘必须保留原任务。
  useEffect(() => {
    if (open) {
      if (returnToForm) failureRes.reload();
      setSubmitError('');
      setSubmitErrorCode('');
      setIncomplete(false);
    } else if (failed) {
      failureRes.setData(null);
      setReturnToForm(true);
    }
  }, [open]);
  useEffect(() => {
    if (open && returnToForm && canRetry) { retry(); setReturnToForm(false); }
  }, [open, returnToForm, canRetry]);
  usePolling(taskRes.reload, { intervalMs: 3000, active: !!result && !['success', 'failed'].includes(task?.Status) });
  const submit = async () => {
    if (!form.config_id || !form.terminal_id || !form.name.trim()) { setSubmitError(''); setSubmitErrorCode(''); setIncomplete(true); return; }
    setIncomplete(false);
    setSubmitError('');
    setSubmitErrorCode('');
    await run(async () => {
      try { setResult(await api.adaptModel(form.terminal_id, { config_id: form.config_id, name: form.name.trim() })); }
      catch (e) { setSubmitError(e.message); setSubmitErrorCode(e.code || ''); throw e; }
    }, st('adapt.submitted'), { reload: onDone });
  };
  return <Modal open={open} onClose={() => !busy && onClose()} title={st('adapt.title', { name: data?.model.name || '' })} footer={<>
    <button className="btn" disabled={busy} onClick={onClose}>{result ? st('adapt.close') : t('common.cancel')}</button>
    {canRetry && <button className="btn primary" onClick={retry}>{st('adapt.retry')}</button>}
    {!result && <button className="btn primary" disabled={busy || loading || !!error || !data?.terminals.length || !data?.configs.length} onClick={submit}>{busy ? st('adapt.submitting') : st('adapt.start')}</button>}
  </>}>
    {loading ? <div className="hint">{st('adapt.loading')}</div> : error ? <div className="hint" role="alert">{error}</div> : result ? <>
      <p style={{ fontSize: 13 }}>{adaptNextStep(task)}</p>
      {task?.Status === 'failed' && <div role="alert" className="hint">{textFromCode(task.ErrorCode, task.ErrorArgs, task.Error) || st('adapt.taskFailed')}</div>}
      <div className="col" style={{ marginTop: 14, gap: 8 }}>
        <div className="meta" style={{ color: 'var(--fg-mute)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{task?.Status === 'success' ? st('adapt.done') : task?.Status === 'failed' ? st('adapt.failed') : textFromCode(task?.MessageCode, task?.MessageArgs, task?.Message) || st('adapt.preparing')}</div>
        <div className="row">
          <div className={`bar ${task?.Status === 'success' ? 'emerald' : task?.Status === 'failed' ? 'rose' : ''}`} style={{ flex: 1, minWidth: 0 }} role="progressbar" aria-label={st('adapt.progress')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={task ? task.Progress || 0 : undefined}>
            <span style={{ width: `${task?.Progress || 0}%` }}/>
          </div>
          <span className="mono" style={{ fontSize: 12, flexShrink: 0 }}>{task ? `${task.Progress || 0}%` : taskRes.error ? '—' : st('adapt.reading')}</span>
        </div>
        <div><button className="btn" onClick={() => store.goto('tasks', { taskId: checked && next.task_id || result.task_id })}>{st('adapt.viewTask')}</button></div>
      </div>
      {failed && !failureRes.error && (!checked || failureRes.loading) && <p className="hint">{st('adapt.checking')}</p>}
      {failed && failureRes.error && <div role="alert" className="hint">{st('adapt.maintenanceFailed', { error: failureRes.error })} <button className="btn" onClick={failureRes.reload}>{st('adapt.retryMaintenance')}</button></div>}
      {failed && blocked && <p className="hint">{next.reason === 'finalizing' || next.state === 'finalizing' ? st('adapt.finalizing') : st('adapt.blocked')}</p>}
      {canRetry && missingDriver(task.Error, task.ErrorCode) && <p className="hint">{st('adapt.needDriver')} <button className="btn" onClick={onUpload}>{st('adapt.uploadPack')}</button></p>}
      {taskRes.error && <div role="alert" className="hint">{taskRes.error} <button className="btn" onClick={taskRes.reload}>{st('adapt.retryTask')}</button></div>}
    </> : <>
      <Field label={st('adapt.config')} required hint={st('adapt.configHint')}><Select aria-label={st('adapt.config')} value={form.config_id} onChange={config_id => setForm(f => ({ ...f, config_id }))} options={[{ value: '', label: st('adapt.pickConfig') }, ...data.configs.map(c => ({ value: c.ID, label: c.label }))]}/></Field>
      <Field label={st('adapt.terminal')} required hint={terminalHint}><Select aria-label={st('adapt.terminal')} value={form.terminal_id} onChange={terminal_id => setForm(f => ({ ...f, terminal_id }))} options={[{ value: '', label: st('adapt.pickTerminal') }, ...data.terminals.map(item => ({ value: item.id, label: `${item.name || item.mac} · ${item.mac || st('adapt.macMissing')}` }))]}/></Field>
      <Field label={st('adapt.point')} required><input className="input" aria-label={st('adapt.point')} style={{ width: '100%' }} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}/></Field>
      <p className="hint" style={{ color: 'var(--fg-mute)', fontSize: 13 }}>{form.config_id && <span>{st('adapt.target', { name: data.configs.find(c => c.ID === form.config_id)?.label })} </span>}{st('adapt.effect')}</p>
      <ol className="hint" style={{ paddingLeft: 20, color: 'var(--fg-mute)', fontSize: 13 }}><li>{st('adapt.step1')}</li><li>{st('adapt.step2')}</li><li>{st('adapt.step3')}</li></ol>
      {(incomplete || submitError) && <div role="alert" className="hint">{incomplete ? st('adapt.needFields') : submitError}{missingDriver(submitError, submitErrorCode) && <button className="btn" onClick={onUpload}>{st('adapt.uploadPack')}</button>}</div>}
    </>}
  </Modal>;
}

function ModelDetail({ id, open, onClose, onDone, onAdapt }) {
  const { t } = useTranslation();
  const store = useStore();
  const { data, error, reload } = useResource(() => api.getModel(id), [id]);
  usePolling(reload, { intervalMs: 5000 });
  const [name, setName] = useState('');
  const [rename, setRename] = useState(false);
  const [tab, setTab] = useState('points');
  const [clientQ, setClientQ] = useState('');
  const [pointQ, setPointQ] = useState('');
  const clients = usePaged((data?.terminal_list || []).filter(t => `${t.name || ''} ${t.mac || ''} ${t.group_name || ''}`.toLowerCase().includes(clientQ.toLowerCase())));
  const records = usePaged((data?.reduction_list || []).filter(a => `${a.image_name || ''} ${a.config_name || ''} ${a.reduction_name || ''}`.toLowerCase().includes(pointQ.toLowerCase())));
  const { busy, run } = useMutation(store.toast);
  useEffect(() => { if (data) setName(data.name); }, [data?.name]);
  const linkStyle = { background: 'none', border: 0, padding: 0, color: 'var(--cyan)', font: 'inherit', cursor: 'pointer', textAlign: 'left' };
  const saveName = async () => {
    if (await run(() => api.renameModel(id, { name: name.trim() }), st('detail.renamed'), { reload: () => { reload(); onDone(); } })) setRename(false);
  };
  return <><Modal open={open && !rename} onClose={onClose} size="xl" title={st('detail.title')} footer={<button className="btn" onClick={onClose}>{st('detail.close')}</button>}>
    <div className="row" style={{ flexWrap: 'wrap', marginBottom: 14 }}>
      <h2 className="card-title-zh" style={{ margin: 0 }}>{data?.name || st('detail.title')}</h2>
      {data && <ModelStatus status={data.status}/>}
      <div className="row" style={{ marginLeft: 'auto' }}>
        {data && <button className="btn" onClick={() => setRename(true)}>{st('detail.rename')}</button>}
      </div>
    </div>
    {error ? <div className="hint" role="alert">{st('detail.loadFailed', { error })} <button className="btn" onClick={reload}>{st('detail.retry')}</button></div> : !data ? <div className="hint" role="status" aria-label={st('detail.loadingState')}>{st('detail.loading')}</div> : <>
      {data.platform && <p className="meta" style={{ color: 'var(--fg-mute)' }}>{st('detail.bootMode', { mode: data.platform === 'efi' ? 'UEFI' : data.platform === 'pcbios' ? 'BIOS' : data.platform })}</p>}
      {data.status === 'adapting' && <p className="hint" style={{ color: 'var(--fg-mute)' }}>{st('detail.adapting')}</p>}
      {data.status === 'failed' && <p className="hint" style={{ color: 'var(--fg-mute)' }}>{st('detail.failedHint')}</p>}
      {(data.points || []).map((p, idx) => <div key={p.reduction_id || p.config_id || idx} className="row" style={{ flexWrap: 'wrap', marginBottom: 10 }}>
        <span className="hint" style={{ color: 'var(--fg-mute)' }}>{st('detail.pointLine', { config: p.config_name || st('detail.nameUnavailable'), point: p.reduction_name || st('detail.nameUnavailable'), summary: bootCounts(p) })}</span>
        {!!p.failed && <button className="btn" aria-label={st('action.adaptNamed', { name: p.config_name || st('detail.thisConfig') })} disabled={data.status === 'adapting'} onClick={() => onAdapt(p.config_id)}>{st('action.adapt')}</button>}
      </div>)}
      <div className="card" style={{ padding: 0, minWidth: 0 }}>
        <div className="tabs" style={{ padding: '0 14px', marginBottom: 0 }}>
          <button className={`tab ${tab === 'points' ? 'active' : ''}`} style={{ background: 'transparent', borderTop: 0, borderLeft: 0, borderRight: 0 }} aria-pressed={tab === 'points'} onClick={() => setTab('points')}>{st('detail.recordsTab', { n: (data.reduction_list || []).length })}</button>
          <button className={`tab ${tab === 'clients' ? 'active' : ''}`} style={{ background: 'transparent', borderTop: 0, borderLeft: 0, borderRight: 0 }} aria-pressed={tab === 'clients'} onClick={() => setTab('clients')}>{st('detail.clientsTab', { n: (data.terminal_list || []).length })}</button>
        </div>
        {tab === 'clients' ? <section aria-label={st('detail.clientsRegion')} style={{ minWidth: 0 }}>
          <div className="card-h"><SearchBox placeholder={st('detail.searchClients')} value={clientQ} onChange={q => { setClientQ(q); clients.setPage(1); }} width="100%"/></div>
          <div style={{ overflowX: 'auto' }}><table className="t"><thead><tr><th>{st('detail.colClient')}</th><th>{st('detail.colMac')}</th><th>{st('detail.colGroup')}</th><th>{st('detail.colBoot')}</th><th>{st('detail.colState')}</th></tr></thead><tbody>
            <TableState colSpan={5} empty={!clients.rows.length} hint={clientQ ? st('detail.noMatchClients') : st('detail.noClients')}/>
            {clients.rows.map(item => <tr key={item.id}><td><button style={linkStyle} onClick={() => store.goto('terminals', { terminalId: item.id })}>{item.name || item.mac}</button></td><td className="mono">{item.mac}</td><td>{item.group_name || '—'}</td><td>{bootLabel(item.boot)}</td><td>{item.state === 'online' ? st('detail.online') : item.state === 'offline' ? st('detail.offline') : st('detail.unknown')}</td></tr>)}
          </tbody></table></div><Pager {...clients.pager}/>
        </section> : <section aria-label={st('detail.recordsRegion')} style={{ minWidth: 0 }}>
          <div className="card-h"><SearchBox placeholder={st('detail.searchPoints')} value={pointQ} onChange={q => { setPointQ(q); records.setPage(1); }} width="100%"/></div>
          <div style={{ overflowX: 'auto' }}><table className="t" style={{ display: 'table', tableLayout: 'fixed', minWidth: 760 }}>
            <colgroup><col/><col style={{ width: 110 }}/><col style={{ width: 150 }}/><col style={{ width: 150 }}/><col style={{ width: 190 }}/></colgroup>
            <thead><tr><th>{st('detail.colPoint')}</th><th>{st('detail.colImage')}</th><th>{st('detail.colConfig')}</th><th>{st('detail.colTime')}</th><th className="t-actions">{st('detail.colActions')}</th></tr></thead><tbody>
            <TableState colSpan={5} empty={!records.rows.length} hint={pointQ ? st('detail.noMatchPoints') : st('detail.noRecords')}/>
            {records.rows.map(a => <tr key={a.id}>
              <td><div className="ellip" style={{ fontWeight: 500 }} title={a.reduction_name || st('detail.pointUnavailable')}>{a.reduction_name || st('detail.pointUnavailable')}</div>{modelSource(a.source) && <div className="meta">{modelSource(a.source)}</div>}{a.unavailable && <div className="hint">{textFromCode(a.unavailable_code, null, a.unavailable)}</div>}</td>
              <td className="ellip" title={a.image_name || st('detail.imageUnavailable')}>{a.unavailable ? a.image_name || st('detail.imageUnavailable') : <button className="ellip" style={{ ...linkStyle, maxWidth: '100%' }} onClick={() => store.goto('images', { imageId: a.image_id })}>{a.image_name || st('detail.imageUnavailable')}</button>}</td>
              <td className="ellip" title={a.config_name || st('detail.configUnavailable')}>{a.unavailable ? a.config_name || st('detail.configUnavailable') : <button className="ellip" style={{ ...linkStyle, maxWidth: '100%' }} onClick={() => store.goto('images', { tab: 'reductions', imageId: a.image_id, configId: a.config_id })}>{a.config_name || st('detail.configUnavailable')}</button>}</td>
              <td className="meta" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(a.created_at)}</td>
              <td className="t-actions"><div><button className="btn" disabled={!!a.unavailable} onClick={() => store.goto('images', { tab: 'reductions', imageId: a.image_id, configId: a.config_id })}>{st('detail.viewPoint')}</button>{a.task_id && <button className="btn ghost" onClick={() => store.goto('tasks', { taskId: a.task_id })}>{st('detail.viewTask')}</button>}</div></td>
            </tr>)}
          </tbody></table></div><Pager {...records.pager}/>
        </section>}
      </div>
      <div className="row" style={{ flexWrap: 'wrap', marginTop: 14 }}>
        <span className="hint" style={{ color: 'var(--fg-mute)' }}>{st('detail.stillFail')}</span>
        <button className="btn ghost" disabled={data.status === 'adapting'} onClick={() => onAdapt()}>{st('action.adapt')}</button>
      </div>
    </>}
    </Modal>
    <Modal open={open && rename} onClose={() => !busy && setRename(false)} size="sm" title={st('detail.renameTitle')} footer={<><button className="btn" disabled={busy} onClick={() => setRename(false)}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !name.trim()} onClick={saveName}>{st('detail.saveName')}</button></>}>
      <Field label={st('detail.name')}><input className="input" aria-label={st('detail.name')} value={name} onChange={e => setName(e.target.value)}/></Field>
    </Modal>
  </>;
}

function DriverPacks() {
  useTranslation();
  const store = useStore();
  const conf = useConfirm();
  const [uploadOpen, setUploadOpen] = useState(false);
  const [q, setQ] = useState('');
  const [catFilter, setCatFilter] = useState('all');

  const { data, loading, error, reload } = useResource(() => api.listDriverPacks(), []);
  const packs = data?.items || [];
  const { busy, run } = useMutation(store.toast);
  const filteredPacks = packs.filter(({ pack }) => (catFilter === 'all' || pack.Category === catFilter) &&
    (!q || pack.Name.toLowerCase().includes(q.toLowerCase()) || (pack.Vendor || '').toLowerCase().includes(q.toLowerCase())));
  const packPager = usePaged(filteredPacks);
  const toggleStatus = (pack) => {
    const next = pack.Status === 'enabled' ? 'disabled' : 'enabled';
    return run(() => api.setDriverPackStatus(pack.ID, next), next === 'enabled' ? st('pack.enabledToast') : st('pack.disabledToast'), { reload });
  };


  const removePack = async (pack) => {
    const ok = await conf.ask({ title: st('pack.deleteTitle'), message: st('pack.deleteMessage', { name: pack.Name }), danger: true });
    if (ok) await run(() => api.deleteDriverPack(pack.ID), st('pack.deleted'), { reload });
  };


  return <>
      <p className="hint">{st('pack.intro')}</p>
      <details className="hint" style={{ marginBottom: 14 }}>
        <summary style={{ cursor: 'pointer' }}>{st('pack.whenTitle')}</summary>
        <ol>
          <li>{st('pack.when1')}</li>
          <li>{st('pack.when2')}</li>
          <li>{st('pack.when3')}</li>
        </ol>
      </details>
      <div className="card" style={{ padding: 0 }}>
        <div className="card-h">
          <div className="row" style={{ gap: 10 }}>
            <input className="input" placeholder={st('pack.search')} style={{ width: 200 }} value={q}
              onChange={e => { setQ(e.target.value); packPager.setPage(1); }}/>
            <Select value={catFilter} onChange={v => { setCatFilter(v); packPager.setPage(1); }} style={{ width: "auto", minWidth: 130 }}
              options={[{ value: 'all', label: st('category.all') }, ...categoryOptions()]}/>
            {(q || catFilter !== 'all') && <span className="chip">{filteredPacks.length} / {packs.length}</span>}
          </div>
          <button className="btn primary" onClick={() => setUploadOpen(true)}><Icons.Upload size={12}/> {st('pack.upload')}</button>
        </div>
        <table className="t">
          <thead><tr><th>{st('pack.colName')}</th><th>{st('pack.colCategory')}</th><th>{st('pack.colVendor')}</th><th>{st('pack.colVersion')}</th><th>{st('pack.colDate')}</th><th>{st('pack.colHwid')}</th><th>{st('pack.colSigned')}</th><th>{st('pack.colRisk')}</th><th>{st('pack.colStatus')}</th><th className="t-actions"></th></tr></thead>
          <tbody>
            <TableState colSpan={10} loading={loading} error={error} empty={!filteredPacks.length}
              hint={packs.length ? st('pack.noMatch') : st('pack.empty')}/>
            {packPager.rows.map(({ pack, risks }) => (
              <tr key={pack.ID}>
                <td>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontWeight: 500 }}>{pack.Name}</span>
                  </div>
                </td>
                <td><span className={`chip ${pack.Category === 'boot_critical_nic' ? 'amber' : ''}`}>{categoryLabel(pack.Category)}</span></td>
                <td className="muted">{pack.Vendor || '—'}</td>
                <td className="mono" style={{ fontSize: 12 }}>{pack.Version || '—'}</td>
                <td className="mono muted" style={{ fontSize: 12 }}>{pack.ReleaseDate || '—'}</td>
                <td title={(pack.HWIDs || []).join('\n')} className="mono" style={{ fontSize: 12 }}>{(pack.HWIDs || []).length}</td>
                <td>{pack.Signed ? <span className="chip emerald">{st('pack.signed')}</span> : <span className="chip rose">{st('pack.unverified')}</span>}</td>
                <td>
                  {(risks || []).length === 0 ? <span className="muted">—</span> :
                    (risks || []).map(r => <span key={r} className="chip rose" style={{ marginRight: 4 }}>{riskLabel(r)}</span>)}
                </td>
                <td>{pack.Status === 'enabled' ? <span className="chip emerald">{st('pack.on')}</span> : <span className="chip">{st('pack.off')}</span>}</td>
                <td className="t-actions"><div>
                  <button className="btn" style={{ padding: '3px 8px' }} onClick={() => toggleStatus(pack)}>{pack.Status === 'enabled' ? st('pack.disable') : st('pack.enable')}</button>
                  <button className="btn ghost icon danger" onClick={() => removePack(pack)} title={st('pack.deleteTitle')} aria-label={st('pack.deleteAria', { name: pack.Name })}><Icons.Trash size={12}/></button>
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager {...packPager.pager}/>
      </div>
      <DriverPackUpload open={uploadOpen} onClose={() => setUploadOpen(false)} onDone={reload}/>
  </>;
}

function DriverPackUpload({ open, onClose, onDone }) {
  const { t } = useTranslation();
  const store = useStore();
  const [uploadForm, setUploadForm] = useState({ name: '', category: 'boot_critical_nic', os_type: 'windows', arch: 'x64', file: null });
  const { busy, run } = useMutation(store.toast);
  const doUpload = async () => {
    if (!uploadForm.file) { store.toast(st('upload.needFile'), 'err'); return; }
    const fd = new FormData();
    fd.append('file', uploadForm.file);
    fd.append('name', uploadForm.name);
    fd.append('category', uploadForm.category);
    fd.append('os_type', uploadForm.os_type);
    fd.append('arch', uploadForm.arch);
    if (await run(() => api.uploadDriverPack(fd), st('upload.done'), { reload: onDone })) {
      onClose();
      setUploadForm({ name: '', category: 'boot_critical_nic', os_type: 'windows', arch: 'x64', file: null });
    }
  };
  return <Modal open={open} onClose={() => !busy && onClose()} title={st('upload.title')}
        footer={<>
          <button className="btn" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn primary" disabled={busy} onClick={doUpload}>{busy ? st('upload.parsing') : st('upload.submit')}</button>
        </>}>
        <Field label={st('upload.file')} required hint={st('upload.fileHint')}>
          <input className="input" type="file" accept=".zip" style={{ width: '100%' }}
            onChange={e => setUploadForm({ ...uploadForm, file: e.target.files[0] || null })}/>
        </Field>
        <Field label={st('upload.name')} hint={st('upload.nameHint')}>
          <input className="input" style={{ width: '100%' }} value={uploadForm.name}
            onChange={e => setUploadForm({ ...uploadForm, name: e.target.value })} placeholder="Intel I219 v12.19"/>
        </Field>
        <Field label={st('upload.category')} required>
          <Select value={uploadForm.category} onChange={v => setUploadForm({ ...uploadForm, category: v })}
            options={categoryOptions()}/>
        </Field>
        <Field label={st('upload.os')}>
          <Select value={uploadForm.os_type} onChange={v => setUploadForm({ ...uploadForm, os_type: v })}
            options={[{ value: 'windows', label: 'Windows' }, { value: 'linux', label: 'Linux' }]}/>
        </Field>
      </Modal>;
}

export { PageModels, ModelAdapt };
