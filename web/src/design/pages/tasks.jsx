// 通用任务只读，ISO 安装通过安装记录提供恢复操作。
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Icons } from '../icons.jsx';
import { api } from '../../lib/api.js';
import { useStore } from '../store.jsx';
import { useResource, usePolling, usePageState } from '../../lib/hooks.js';
import { TableState, SegFilter, Pager } from '../primitives.jsx';
import { taskLabel, fmtDateTimeSec as fmtDateTime, pad2 } from '../../lib/format.js';
import { textFromCode } from '../../lib/text.js';
import { InstallationDetails } from '../installation.jsx';
import { TaskLogs } from '../task-logs.jsx';
const { useState, useEffect } = React;

const STATUS_COLOR = {
  pending: "",
  running: "cyan",
  success: "emerald",
  failed: "rose",
};
const taskMessage = (task) => textFromCode(task?.MessageCode, task?.MessageArgs, task?.Message);
const taskResult = (task) => (task?.Result && task.Result === task.Message ? taskMessage(task) : task?.Result);
const taskError = (task) => textFromCode(task?.ErrorCode, task?.ErrorArgs, task?.Error);
const duration = (task) => {
  if (!task.FinishedAt || !task.CreatedAt) return "—";
  const ms = new Date(task.FinishedAt) - new Date(task.CreatedAt);
  if (isNaN(ms) || ms < 0) return "—";
  if (ms < 1000) return `${ms}ms`;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${pad2(s % 60)}s`;
};

// shortTaskID 去掉 "task-<类型>-" 前缀，只留那串纳秒时间戳。
const shortTaskID = (id) => String(id || "").replace(/^task-[a-z_]+-/, "");

function statusView(status, t) {
  if (!Object.prototype.hasOwnProperty.call(STATUS_COLOR, status)) return { text: status || "", c: "" };
  return { text: t(`tasksPage.status.${status}`), c: STATUS_COLOR[status] };
}

function PageTasks() {
  const { t } = useTranslation();
  const store = useStore();
  const taskId = store.route.params.taskId;
  const { page, size, setPage, setSize, pager } = usePageState();
  const [status, setStatus] = useState("");
  const [expanded, setExpanded] = useState(null);

  const { data, loading, error, reload } = useResource(
    () => taskId ? api.getTask(taskId).then(task => ({ items: [task], total: 1 })) : api.listTaskHistory({ page, size, status }), [page, size, status, taskId]);
  useEffect(() => setExpanded(taskId || null), [taskId]);
  const tasks = (data && data.items) || [];
  const total = (data && data.total) || 0;
  const unreachable = (data && data.unreachable) || [];

  // 尽力查出客户机、镜像名称给「对象」列用，查不到就显示原始 MAC 或 ID。
  const { data: refData } = useResource(async () => {
    const [tr, ir] = await Promise.allSettled([api.listTerminals(), api.listImages()]);
    const items = (r) => (r.status === "fulfilled" && r.value && r.value.items) || [];
    const byMac = {};
    for (const term of items(tr)) if (term.MAC && term.Name) byMac[term.MAC] = term.Name;
    const byImage = {};
    for (const im of items(ir)) if (im.Name && im.Name !== im.ID) byImage[im.ID] = im.Name;
    return { byMac, byImage };
  }, []);
  const refLabel = (ref) => {
    if (!ref) return "";
    // 池的 ID 是「pool-<节点>--<池名>」，服务器另有一列，这里只留池名
    const pool = /^pool-[0-9a-f]+--(.+)$/.exec(ref);
    if (pool) return pool[1];
    const norm = String(ref).replace(/[:\-.\s]/g, "").toUpperCase();
    if (refData?.byMac?.[norm]) return `${refData.byMac[norm]} · ${ref}`;
    if (refData?.byImage?.[ref]) return `${refData.byImage[ref]} · ${ref}`;
    return ref;
  };

  // 本页还有未结束的任务时自动刷新。
  const hasInflight = tasks.some(task => task.Status === "running" || task.Status === "pending");
  usePolling(reload, { intervalMs: 3000, active: hasInflight });

  const setFilter = (s) => { setStatus(s); setPage(1); setExpanded(null); };
  const goPage = (p) => { setPage(p); setExpanded(null); };

  const filters = [
    { id: "", label: t("tasksPage.all") },
    { id: "running", label: t("tasksPage.status.running"), color: "cyan" },
    { id: "pending", label: t("tasksPage.status.pending") },
    { id: "success", label: t("tasksPage.status.success"), color: "emerald" },
    { id: "failed", label: t("tasksPage.status.failed"), color: "rose" },
  ];

  return (
    <div className="fade-in card" style={{ padding: 0 }}>
      <div className="card-h">
        {taskId ? <button className="btn" onClick={() => store.goto('tasks')}>{t("tasksPage.allTasks")}</button> : <SegFilter value={status} onChange={setFilter} options={filters}/>}
        <div className="row" style={{ gap: 8 }}>
          {unreachable.length > 0 && <span className="meta" style={{ color: "var(--amber)" }}>{t("tasksPage.unreachable", { nodes: unreachable.join(t("tasksPage.nodeSep")) })}</span>}
          <span className="meta">{t("tasksPage.total", { n: total })}{hasInflight ? t("tasksPage.autoRefresh") : ""}</span>
          <button className="btn ghost icon" onClick={() => reload()} title={t("tasksPage.refresh")} aria-label={t("tasksPage.refresh")}><Icons.Refresh size={13}/></button>
        </div>
      </div>
      <div style={{ overflowX: "auto" }}>
      <table className="t" style={{ display: "table", tableLayout: "fixed", minWidth: 1180 }}>
        <colgroup>
          <col style={{ width: 166 }}/><col style={{ width: 128 }}/><col/>
          <col style={{ width: 136 }}/><col style={{ width: 240 }}/><col style={{ width: 88 }}/>
          <col style={{ width: 172 }}/><col style={{ width: 80 }}/>
        </colgroup>
        <thead><tr><th>{t("tasksPage.colId")}</th><th>{t("tasksPage.colType")}</th><th>{t("tasksPage.colTarget")}</th><th>{t("tasksPage.colServer")}</th><th>{t("tasksPage.colProgress")}</th><th>{t("tasksPage.colStatus")}</th><th>{t("tasksPage.colCreated")}</th><th>{t("tasksPage.colDuration")}</th></tr></thead>
        <tbody>
          {tasks.map(task => {
            const st = statusView(task.Status, t);
            const isOpen = expanded === task.ID;
            return (
              <React.Fragment key={task.ID}>
                <tr style={{ cursor: "pointer" }} onClick={() => setExpanded(isOpen ? null : task.ID)}>
                  {/* 类型自己有一列，ID 不必再带前缀；完整 ID 在 title 里。 */}
                  <td className="mono ellip" style={{ fontSize: 12 }} title={task.ID}>{shortTaskID(task.ID)}</td>
                  <td className="ellip" title={taskLabel(task.Type)}>{taskLabel(task.Type)}</td>
                  <td className="muted ellip" title={task.TargetRef || ""}>{task.TargetName || refLabel(task.TargetRef) || taskMessage(task) || "—"}</td>
                  <td className="mono muted ellip" title={task.Node || ""}>{task.Node || "—"}</td>
                  <td>
                    {!(task.Type === 'install_image' && !task.Progress && task.Status !== 'success') && <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <div className={`bar ${task.Status === "success" ? "emerald" : task.Status === "failed" ? "rose" : ""}`} style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ width: `${task.Status === "success" ? 100 : task.Progress || 0}%` }}/>
                      </div>
                      <span className="mono" style={{ fontSize: 12, width: 36, flexShrink: 0, textAlign: "right" }}>{task.Status === "success" ? 100 : task.Progress || 0}%</span>
                    </div>}
                    {task.Status === "running" && taskMessage(task) && (
                      <div className="meta ellip" style={{ marginTop: 3 }} title={taskMessage(task)}>{taskMessage(task)}</div>
                    )}
                    {/* 失败第一眼要看到的是「为什么」，不必点开。 */}
                    {task.Status === "failed" && taskError(task) && (
                      <div className="meta ellip" style={{ marginTop: 3, color: "var(--rose)" }} title={taskError(task)}>{taskError(task)}</div>
                    )}
                  </td>
                  <td><span className={`chip ${st.c}`}>{task.Status === "running" && <span className="dot cyan"/>}{st.text}</span></td>
                  <td className="mono muted" style={{ fontSize: 12 }}>{fmtDateTime(task.CreatedAt)}</td>
                  <td className="mono muted" style={{ fontSize: 12 }}>{duration(task)}</td>
                </tr>
                {isOpen && (
                  <tr>
                    <td colSpan={8} style={{ background: "var(--bg-0)", padding: "10px 16px" }}>
                      <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", gap: "4px 16px", fontSize: 12, whiteSpace: "normal", overflowWrap: "anywhere" }}>
                        <span style={{ color: "var(--fg-faint)" }}>{t("tasksPage.message")}</span><span>{taskMessage(task) || "—"}</span>
                        <span style={{ color: "var(--fg-faint)" }}>{t("tasksPage.result")}</span><span className="mono">{taskResult(task) || "—"}</span>
                        <span style={{ color: "var(--fg-faint)" }}>{t("tasksPage.finished")}</span><span className="mono">{fmtDateTime(task.FinishedAt)}</span>
                        {taskError(task) && <><span style={{ color: "var(--rose)" }}>{t("tasksPage.error")}</span><span style={{ color: "var(--rose)" }}>{taskError(task)}</span></>}
                      </div>
                      {task.Type === 'install_image' && <TaskInstallation taskId={task.ID} onChanged={reload}/>}
                      {['model_adapt', 'identity_capture', 'pe_probe', 'install_image'].includes(task.Type) && <TaskLogs taskId={task.ID} installation={task.Type === 'install_image'}/>}
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
          <TableState colSpan={8} loading={loading} error={error} empty={!tasks.length} hint={t("tasksPage.empty")}/>
        </tbody>
      </table>
      </div>
      {!taskId && <Pager {...pager(total)} onPage={goPage} onSize={(n) => { setSize(n); setExpanded(null); }}/>}
    </div>
  );
}

function TaskInstallation({taskId, onChanged}) {
  const { t } = useTranslation();
  const {data, loading, error, reload} = useResource(() => api.listInstallations(), [taskId]);
  const [open, setOpen] = useState(false);
  const session = data?.items?.find(s => s.task_id === taskId);
  return <div className="row" style={{marginTop:12}}>
    {error ? <span role="alert" className="hint">{t("tasksPage.installLoadFailed", { error })} <button className="btn" onClick={reload}>{t("tasksPage.retry")}</button></span>
      : session ? <button className={`btn ${session.phase === 'failed' ? 'primary' : ''}`} onClick={() => setOpen(true)}>{session.phase === 'failed' ? t("tasksPage.handleInstall") : t("tasksPage.viewInstall")}</button>
      : <span className="hint">{loading ? t("tasksPage.readingInstall") : t("tasksPage.installGone")}</span>}
    {open && session && <InstallationDetails id={session.id} onClose={() => setOpen(false)} onChanged={() => {reload();onChanged();}}/>}
  </div>;
}

window.PageTasks = PageTasks;

export { PageTasks };
