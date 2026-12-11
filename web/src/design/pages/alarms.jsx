// 告警由后端巡检按 key 去重、条件消失时自动恢复。「确认」只静音活动告警，仍会自动恢复；删除清的是历史。
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Icons } from '../icons.jsx';
import { useStore } from '../store.jsx';
import { useConfirm } from '../overlay.jsx';
import { Select, TableState, SegFilter, StatCard, Pager } from '../primitives.jsx';
import { api } from '../../lib/api.js';
import { useResource, useMutation, usePolling, usePageState } from '../../lib/hooks.js';
import { fmtDateTimeSec as fmtDateTime } from '../../lib/format.js';
import { alarmTypeLabel, textFromCode } from '../../lib/text.js';
const { useState, useEffect } = React;

const SEV = {
  error: { c: "rose", dot: "err" },
  warn:  { c: "amber", dot: "warn" },
  info:  { c: "cyan", dot: "cyan" },
};
const ST = {
  active:       { c: "rose" },
  acknowledged: { c: "cyan" },
  recovered:    { c: "emerald" },
};

function PageAlarms() {
  const { t } = useTranslation();
  const store = useStore();
  const conf = useConfirm();
  const [statusF, setStatusFState] = useState("");
  const [sevF, setSevFState] = useState("");
  const { page, size, setPage, pager } = usePageState();
  const setStatusF = (v) => { setStatusFState(v); setPage(1); };
  const setSevF = (v) => { setSevFState(v); setPage(1); };

  const { data, loading, error, reload: load } = useResource(
    () => api.listAlarms({ status: statusF, severity: sevF, page, size }), [statusF, sevF, page, size]);
  const items = (data && data.items) || [];
  const total = (data && data.total) || 0;
  const summary = (data && data.summary) || { active: 0, error: 0, warn: 0, info: 0 };
  const { run } = useMutation(store.toast);

  // 告警由后端巡检改写，需定时刷新。
  usePolling(load, { intervalMs: 15000 });

  const ack = (a) => run(() => api.ackAlarm(a.ID), t("alarmsPage.acked"), { reload: load });
  // 勾选只作用于当前页：翻页、换条数或筛选后清空，免得删掉看不见的行。
  const [selected, setSelected] = useState([]);
  useEffect(() => { setSelected([]); }, [page, size, statusF, sevF]);
  const toggle = (id) => setSelected(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  const allOnPage = items.length > 0 && items.every(a => selected.includes(a.ID));
  const delSelected = async () => {
    const ok = await conf.ask({ title: t("alarmsPage.deleteTitle"), message: t("alarmsPage.deleteAsk", { n: selected.length }), danger: true, confirmText: t("alarmsPage.delete") });
    if (!ok) return;
    let failed = 0;
    for (const id of selected) { try { await api.deleteAlarm(id); } catch { failed++; } }
    store.toast(failed ? t("alarmsPage.deleteFailed", { n: failed }) : t("alarmsPage.deleted", { n: selected.length }), failed ? "err" : "ok");
    setSelected([]);
    load();
  };
  // 不限当前页：反复取活动告警，确认过的会移出活动列表，取空为止。
  const ackAll = async () => {
    let acked = 0;
    await run(async () => {
      for (let round = 0; round < 20; round++) {
        const res = await api.listAlarms({ status: "active", page: 1, size: 200 });
        const active = (res && res.items) || [];
        const before = acked;
        for (const a of active) { try { await api.ackAlarm(a.ID); acked++; } catch { /* ignore */ } }
        if (!active.length || acked === before) break;
      }
    }, null, { reload: load });
    if (acked) store.toast(t("alarmsPage.ackedN", { n: acked }), "ok");
  };

  const statusFilters = [
    { id: "", label: t("alarmsPage.all") },
    { id: "active", label: t("alarmsPage.active"), n: summary.active, color: "rose" },
    { id: "acknowledged", label: t("alarmsPage.acknowledged") },
    { id: "recovered", label: t("alarmsPage.recovered") },
  ];

  return (
    <div className="fade-in" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>
        <StatCard label={t("alarmsPage.activeAlarms")} value={summary.active} accent="rose"/>
        <StatCard label={t("alarmsPage.errors")} value={summary.error} accent="rose"/>
        <StatCard label={t("alarmsPage.warnings")} value={summary.warn} accent="amber"/>
        <StatCard label={t("alarmsPage.info")} value={summary.info} accent="cyan"/>
      </div>

      <div className="card" style={{ padding: 0 }}>
        <div className="card-h">
          <SegFilter value={statusF} onChange={setStatusF} options={statusFilters}/>
          <div className="row" style={{ gap: 8 }}>
            <Select value={sevF} onChange={setSevF} options={[{ value: "", label: t("alarmsPage.allSeverities") }, { value: "error", label: t("alarmsPage.sevError") }, { value: "warn", label: t("alarmsPage.sevWarn") }, { value: "info", label: t("alarmsPage.sevInfo") }]} style={{ width: "auto", minWidth: 110 }}/>
            <button className="btn" disabled={!summary.active} onClick={ackAll}><Icons.Check size={12}/> {t("alarmsPage.ackAll")}</button>
            <button className="btn danger" disabled={!selected.length} onClick={delSelected}><Icons.Trash size={12}/> {t("alarmsPage.deleteSelected")}{selected.length ? t("alarmsPage.deleteCount", { n: selected.length }) : ""}</button>
            <button className="btn ghost icon" onClick={() => load()}><Icons.Refresh size={14}/></button>
          </div>
        </div>
        <div style={{ overflowX: "auto" }}><table className="t">
          <thead><tr><th style={{ width: 36 }}><input type="checkbox" aria-label={t("alarmsPage.selectPage")} checked={allOnPage} onChange={e => setSelected(e.target.checked ? items.map(a => a.ID) : [])}/></th><th>{t("alarmsPage.severity")}</th><th>{t("alarmsPage.type")}</th><th>{t("alarmsPage.resource")}</th><th>{t("alarmsPage.message")}</th><th>{t("alarmsPage.firstSeen")}</th><th>{t("alarmsPage.status")}</th><th className="t-actions"></th></tr></thead>
          <tbody>
            {items.map(a => {
              const sev = SEV[a.Severity] || SEV.info;
              const st = ST[a.Status] || ST.active;
              return (
                <tr key={a.ID}>
                  <td><input type="checkbox" aria-label={t("alarmsPage.selectOne", { name: a.Resource || a.Type })} checked={selected.includes(a.ID)} onChange={() => toggle(a.ID)}/></td>
                  <td><span className={`chip ${sev.c}`}><span className={`dot ${sev.dot}`}/>{t(`alarm.severity.${SEV[a.Severity] ? a.Severity : "info"}`)}</span></td>
                  <td style={{ whiteSpace: "nowrap" }}>{alarmTypeLabel(a.Type)}</td>
                  <td className="mono ellip" style={{ fontSize: 12, maxWidth: 130 }} title={a.Resource || ""}>{a.Resource || "—"}</td>
                  {/* 消息可换行、最多两行：窄时靠换行收缩，不把表格撑出卡片 */}
                  <td className="muted" style={{ fontSize: 12, minWidth: 160 }} title={textFromCode(a.MessageCode, a.MessageArgs, a.Message) || ""}>
                    <div style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{textFromCode(a.MessageCode, a.MessageArgs, a.Message) || "—"}</div>
                  </td>
                  <td className="mono muted" style={{ fontSize: 12 }}>{fmtDateTime(a.CreatedAt || a.UpdatedAt)}</td>
                  <td><span className={`chip ${st.c}`}>{a.Status !== "active" && <Icons.Check size={10}/>}{t(`alarm.status.${ST[a.Status] ? a.Status : "active"}`)}</span></td>
                  <td className="t-actions"><div>
                    {a.Status !== "recovered" && a.ModelAdapt && <button className="btn" onClick={() => store.goto('models', { profileId: a.ModelAdapt.ProfileID, adapt: true, sourceConfigId: a.ModelAdapt.ConfigID, sourceTerminalId: a.ModelAdapt.TerminalID })}>{t("alarmsPage.adapt")}</button>}
                    {a.Status === "active" && <button className="btn" style={{ padding: "3px 8px" }} onClick={() => ack(a)}>{t("common.confirm")}</button>}
                  </div></td>
                </tr>
              );
            })}
            <TableState colSpan={8} loading={loading} error={error} empty={!items.length} hint={t("alarmsPage.empty")}/>
          </tbody>
        </table></div>
        <Pager {...pager(total)}/>
      </div>
      {conf.node}
    </div>
  );
}

window.PageAlarms = PageAlarms;

export { PageAlarms };
