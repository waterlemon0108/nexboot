// 后端客户机状态只有在线、离线（旧数据的 unknown 按离线），没有电源和负载字段，页面不做这些显示。
import React from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n.js';
import { Icons } from '../icons.jsx';
import { useStore } from '../store.jsx';
import { Modal, useConfirm } from '../overlay.jsx';
import { Field, Select, TableState, SearchBox, SegFilter, Pager } from '../primitives.jsx';
import { api, downloadRaw } from '../../lib/api.js';
import { redName, fmtCap, normMac, fmtMac } from '../../lib/format.js';
import { textFromCode } from '../../lib/text.js';
import { useResource, useMutation, usePolling, usePaged } from '../../lib/hooks.js';
import { InstallationDetails, InstallationPhase } from '../installation.jsx';
const { useState, useEffect, useRef } = React;

function tr(key, opts) {
  return i18n.t(`terminals.${key}`, opts);
}

const STATE_STYLE = {
  online:  { c: "emerald", dot: "live" },
  offline: { c: "",        dot: "idle" },
  // ISO 安装借用期间开机走安装，在线离线会随安装阶段来回跳，统一显示安装中。
  installing: { c: "cyan", dot: "cyan" },
};
function stateView(key) {
  const style = STATE_STYLE[key] || STATE_STYLE.offline;
  return { ...style, label: tr(`state.${STATE_STYLE[key] ? key : "offline"}`) };
}
// 只有在线、离线两种：没连过的（旧数据里的 unknown）就是离线。
const stateOf = (t) => (t?.State === "online" ? "online" : "offline");
const terminalName = (t) => String(t?.Name || t?.name || "").trim();
const terminalTitle = (t) => terminalName(t) || t?.ID || "—";
const terminalForm = (t) => ({
  id: t.ID,
  name: terminalName(t),
  // 和别处一样按冒号分隔显示，保存时由后端规范化。
  mac: fmtMac(t.MAC),
  ip: t.IP,
  group_id: t.GroupID,
  is_super: t.IsSuper,
  state: t.State || "offline",
});
// 分组地址区间是 [StartIP, StartIP + ClientMax - 1]，与后端（assets/addresspool.go）一样按 uint32 算，
// 要跨字节进位，不能只加最后一段。
const ipToInt = (value) => {
  const parts = String(value || "").trim().split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const v = Number(part);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
};
const intToIp = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
const ipRangeEnd = (startIP, max) => {
  const start = ipToInt(startIP);
  if (start === null || !max) return startIP || "—";
  return intToIp(start + Math.max(0, max - 1));
};
// 解析不了的输入不提示：合法性以后端为准，输入一半就报警只是噪音。
const ipInGroupPool = (ip, group) => {
  const n = ipToInt(ip);
  const start = ipToInt(group && group.StartIP);
  if (n === null || start === null || !(group && group.ClientMax)) return true;
  return n >= start && n <= start + group.ClientMax - 1;
};
const pad2 = (n) => String(n).padStart(2, "0");
const fmtTime = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d)) return "—";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

function PageTerminals() {
  const { t } = useTranslation();
  const store = useStore();
  const conf = useConfirm();
  const { route, goto } = store;

  const [view, setView] = useState("table");
  const [groupFilter, setGroupFilter] = useState(route.params.groupId || "all");
  const [stateFilter, setStateFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState([]);
  const [detailId, setDetailId] = useState(null);
  const [editId, setEditId] = useState(null);
  const [modal, setModal] = useState(null); // add | bulk-group | stopSuper
  const [form, setForm] = useState({});
  const fileRef = useRef(null);

  // 分开 settle：分组、镜像信息获取失败不能清空客户机列表。
  const { data, loading, error, reload: load } = useResource(async () => {
    const [tr, gr, ir, nr, sr] = await Promise.allSettled([api.listTerminals(), api.listGroups(), api.listImages(), api.listClusterNodes(), api.listInstallations()]);
    if (tr.status === "rejected") throw tr.reason;
    return {
      terminals: (tr.value && tr.value.items) || [],
      groups: gr.status === "fulfilled" ? (gr.value && gr.value.items) || [] : [],
      images: ir.status === "fulfilled" ? (ir.value && ir.value.items) || [] : [],
      nodes: nr.status === "fulfilled" ? (nr.value && nr.value.items) || [] : [],
      installs: sr.status === "fulfilled" ? ((sr.value && sr.value.items) || []).filter(v => !["ready", "cancelled"].includes(v.phase)) : [],
    };
  }, []);
  const terminals = (data && data.terminals) || [];
  const installByMac = Object.fromEntries(((data && data.installs) || []).map(v => [normMac(v.mac), v]));
  const installOf = (t) => installByMac[normMac(t.MAC)] || null;
  const stateKey = (t) => (installOf(t) ? "installing" : stateOf(t));
  const installLock = (t) => installOf(t) && tr("installLock", { name: installOf(t).name });
  const groups = (data && data.groups) || [];
  const images = (data && data.images) || [];
  const nodes = (data && data.nodes) || [];
  // 机器慢时先看盘在哪台；放置自动分摊后猜不出来，所以多节点才显示这一列。
  const clustered = nodes.length > 1;
  const nodeLabel = (t) => {
    const id = t.StorageServerID;
    // 没记落点的是放置功能之前开过机的客户机；运维面对的是 VIP，不能显示成「本机」。
    if (!id) return tr("nodeUnrecorded");
    return (nodes.find(n => n.id === id) || {}).ip || id;
  };
  const { busy, run } = useMutation(store.toast);

  // 在线状态由服务端按 iSCSI 会话推出，需定时刷新；详情和编辑表单以 [t.ID, mode] 为 key，
  // 后台刷新不会冲掉正在编辑的内容。
  usePolling(load, { intervalMs: 15000 });

  useEffect(() => { if (route.params.groupId) setGroupFilter(route.params.groupId); }, [route.params.groupId]);

  const groupById = Object.fromEntries(groups.map(g => [g.ID, g]));
  const imageById = Object.fromEntries(images.map(i => [i.ID, i]));
  const imageNameOf = (groupId) => {
    const g = groupById[groupId];
    return (g && imageById[g.SystemImageID] && imageById[g.SystemImageID].Name) || "—";
  };

  const filtered = terminals.filter(t =>
    (groupFilter === "all" || t.GroupID === groupFilter) &&
    (stateFilter === "all" || stateKey(t) === stateFilter) &&
    (!search ||
      terminalTitle(t).toLowerCase().includes(search.toLowerCase()) ||
      t.ID.toLowerCase().includes(search.toLowerCase()) ||
      normMac(t.MAC).includes(normMac(search)) ||
      (t.IP || "").includes(search))
  );
  const stateCount = terminals.reduce((m, t) => ({ ...m, [stateKey(t)]: (m[stateKey(t)] || 0) + 1 }), {});
  useEffect(() => { if (route.params.terminalId) setDetailId(route.params.terminalId); }, [route.params.terminalId]);
  const detail = terminals.find(t => t.ID === detailId) || null;
  const editing = terminals.find(t => t.ID === editId) || null;

  // 「全选」只选当前页，批量操作不会碰到用户没看见的行。
  const paged = usePaged(filtered);
  const visible = view === "table" ? paged.rows : filtered;

  const toggleSel = (id) => setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  const selectAll = () => setSelectedIds(visible.map(t => t.ID));
  const clearSel = () => setSelectedIds([]);
  // 筛选、翻页、换条数或换视图后清空勾选，否则批量操作会碰到看不见的行。
  useEffect(() => { setSelectedIds([]); }, [groupFilter, stateFilter, search, paged.page, paged.size, view]);

  // ── 写操作 ────────────────────────────────────────────────────────────────
  const openDetail = (t) => setDetailId(t.ID);
  const openEdit = (t) => setEditId(t.ID);
  const openAdd = () => { setForm({ name: "", mac: "", ip: "", group_id: groups[0]?.ID || "" }); setModal("add"); };
  const saveAdd = async () => {
    if (!form.mac?.trim()) { store.toast(tr("needMac"), "err"); return; }
    if (!form.group_id) { store.toast(tr("needGroup"), "err"); return; }
    const ok = await run(() => api.createTerminal({
      name: form.name?.trim() || "",
      mac: form.mac.trim(),
      ip: form.ip?.trim() || "",
      group_id: form.group_id,
      is_super: false,
      state: "offline",
    }), tr("added"), { reload: load, errMsg: tr("saveFailed") });
    if (ok) setModal(null);
  };
  // 取消超管会当场删掉超管盘。按钮和编辑表单里改回普通是同一件事。
  const confirmDropSuper = (t) => conf.ask({ title: tr("dropSuperTitle"), danger: true, confirmText: tr("discard"),
    message: tr("dropSuper", { name: terminalTitle(t) }) });
  const saveEdit = async (next) => {
    if (!next.mac?.trim()) { store.toast(tr("needMac"), "err"); return; }
    if (!next.group_id) { store.toast(tr("needGroup"), "err"); return; }
    const before = terminals.find(x => x.ID === next.id);
    if (before?.IsSuper && !next.is_super && !(await confirmDropSuper(before))) return;
    const ok = await run(() => api.updateTerminal(next.id, {
      name: next.name?.trim() || "",
      mac: next.mac.trim(),
      ip: next.ip?.trim() || "",
      group_id: next.group_id,
      is_super: !!next.is_super,
      state: next.state || "offline",
    }), tr("updated"), { reload: load, errMsg: tr("saveFailed") });
    if (ok) setEditId(null);
  };

  const deleteOne = async (t) => {
    const ok = await conf.ask({ title: tr("deleteTitle"), message: tr("deleteOne", { name: terminalTitle(t), mac: fmtMac(t.MAC) }), danger: true });
    if (!ok) return;
    if (await run(() => api.deleteTerminal(t.ID), tr("deleted"), { reload: load, errMsg: tr("deleteFailed") })) {
      if (detailId === t.ID) setDetailId(null);
      if (editId === t.ID) setEditId(null);
    }
  };
  const bulkDelete = async () => {
    const ok = await conf.ask({ title: tr("bulkDeleteTitle"), message: tr("bulkDeleteMsg", { n: selectedIds.length }), danger: true, confirmText: tr("delete") });
    if (!ok) return;
    const errs = [];
    for (const id of selectedIds) { try { await api.deleteTerminal(id); } catch (e) { errs.push(id); } }
    store.toast(errs.length ? tr("bulkDeletePartial", { n: errs.length }) : tr("bulkDeleted", { n: selectedIds.length }), errs.length ? "err" : "ok");
    clearSel(); await load();
  };
  const applyBulkGroup = async () => {
    if (!form.group_id) { store.toast(tr("needTargetGroup"), "err"); return; }
    if (await run(() => api.moveTerminals({ terminal_ids: selectedIds, group_id: form.group_id }),
      tr("moved", { n: selectedIds.length }), { reload: load, errMsg: tr("moveFailed") })) {
      setModal(null); clearSel();
    }
  };

  const setSuper = async (t, enable) => {
    if (!enable && !(await confirmDropSuper(t))) return;
    return run(() => (enable ? api.enableSuper(t.ID) : api.disableSuper(t.ID)),
      enable ? tr("superOn") : tr("superOff"), { reload: load });
  };
  // 发布一块数据盘：只要一个名字。说明放在弹窗里，别塞进按钮或错误里。
  const openPublish = (t, disk) => {
    setForm({ id: t.ID, name: t.Name || t.MAC, disk_id: disk.disk_id, mount: disk.mount_target, written: disk.written, publish_name: "" });
    setModal("publish"); setDetailId(null);
  };
  const doPublish = async () => {
    if (!form.publish_name?.trim()) { store.toast(tr("needPoint"), "err"); return; }
    if (await run(() => api.publishDataDisk(form.id, { disk_id: form.disk_id, name: form.publish_name.trim() }),
      tr("publishOk"), { reload: load, errMsg: tr("publishFailed") })) setModal(null);
  };
  const openStopSuper = (t) => {
    // 系统盘默认保存；分组数据盘加载后逐个列出，需单独勾选并填还原点名。
    setForm({ id: t.ID, name: t.Name || t.MAC, save_system: true, reduction_name: "", disks: [], saves: {} });
    setModal("stopSuper"); setDetailId(null);
    api.listGroupDisks(t.GroupID)
      .then(r => setForm(f => (f.id === t.ID ? { ...f, disks: (r && r.items) || [] } : f)))
      .catch(() => {});
  };
  const doStopSuper = async () => {
    // 机器还在线就别提交，否则后端等满两分钟才失败。读当前列表而不是打开弹窗时的快照，
    // 填名字期间机器可能已经关了。
    const live = terminals.find(t => t.ID === form.id);
    if (live && live.State === "online") {
      store.toast(tr("superRunning", { name: form.name || tr("thisSuper") }), "err");
      return;
    }
    const saveSystem = form.save_system !== false;
    const systemName = (form.reduction_name || "").trim();
    if (saveSystem && !systemName) { store.toast(tr("needSystemPoint"), "err"); return; }
    const dataDisks = [];
    for (const d of form.disks || []) {
      const save = form.saves?.[d.ID];
      if (!save?.on) continue;
      const name = (save.name || "").trim();
      if (!name) { store.toast(tr("needDataPoint", { mount: d.MountTarget }), "err"); return; }
      dataDisks.push({ disk_id: d.ID, reduction_name: name });
    }
    if (!saveSystem && !dataDisks.length) { store.toast(tr("needOneDisk"), "err"); return; }
    const body = { reduction_name: saveSystem ? systemName : "" };
    if (dataDisks.length) body.data_disks = dataDisks;
    if (await run(() => api.stopSuper(form.id, body), tr("stopOk"), { reload: load })) setModal(null);
  };
  const setDiskSave = (id, patch) => setForm(f => ({ ...f, saves: { ...(f.saves || {}), [id]: { ...((f.saves || {})[id] || {}), ...patch } } }));

  const doExport = async () => {
    try { await downloadRaw(await api.exportTerminals(groupFilter === "all" ? "" : groupFilter), "terminals.xlsx"); }
    catch (e) { store.toast(e.message || tr("exportFailed"), "err"); }
  };
  const doTemplate = async () => {
    try { await downloadRaw(await api.terminalTemplate(), "terminals-template.xlsx"); }
    catch (e) { store.toast(e.message || tr("downloadFailed"), "err"); }
  };
  const doImport = async (file) => {
    const fd = new FormData(); fd.append("file", file);
    try {
      const r = await api.importTerminals(fd);
      const errN = (r.errors || []).length;
      store.toast(errN ? tr("importDoneErr", { created: r.created || 0, n: errN }) : tr("importDone", { created: r.created || 0 }), errN ? "err" : "ok");
      await load();
    } catch (e) { store.toast(e.message || tr("importFailed"), "err"); }
  };

  // 计数只放在筛选下拉里，不再另起一排看似可点的标签重复同样的数字。
  const stateOptions = [
    { id: "all", label: tr("all"), n: terminals.length },
    { id: "online", label: tr("state.online"), n: stateCount.online || 0 },
    { id: "offline", label: tr("state.offline"), n: stateCount.offline || 0 },
    ...(stateCount.installing || stateFilter === "installing" ? [{ id: "installing", label: tr("state.installing"), n: stateCount.installing || 0 }] : []),
  ];
  const filterActive = filtered.length !== terminals.length;

  return (
    <div className="fade-in">
      {selectedIds.length > 0 && (
        <div className="card" style={{ padding: 10, marginBottom: 14, display: "flex", alignItems: "center", gap: 10, background: "var(--cyan-soft)", borderColor: "oklch(0.55 0.1 200 / 0.4)" }}>
          <span className="chip cyan">{tr("selected", { n: selectedIds.length })}</span>
          <button className="btn" onClick={() => { setForm({ group_id: groups[0]?.ID || "" }); setModal("bulk-group"); }}>{tr("switchGroup")}</button>
          <button className="btn danger" onClick={bulkDelete}><Icons.Trash size={12}/> {tr("delete")}</button>
          <button className="btn ghost" onClick={clearSel} style={{ marginLeft: "auto" }}>{tr("clearSelection")}</button>
        </div>
      )}

      <div className="card" style={{ padding: 12, marginBottom: 14, display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <SegFilter value={stateFilter} onChange={setStateFilter} options={stateOptions}/>
          <select className="input" value={groupFilter} onChange={e => setGroupFilter(e.target.value)} style={{ width: 180 }}>
            <option value="all">{tr("allGroups")}</option>
            {groups.map(g => <option key={g.ID} value={g.ID}>{g.Name}</option>)}
          </select>
          <SearchBox value={search} onChange={setSearch} placeholder={tr("searchPh")} width={260}/>
          {/* 只在有筛选时显示，否则没有新信息。 */}
          {filterActive && <span className="chip cyan">{tr("shown", { n: filtered.length, total: terminals.length })}</span>}
          <div style={{ marginLeft: "auto" }} className="seg">
            <button className={view === "grid" ? "on" : ""} onClick={() => setView("grid")}>{tr("viewGrid")}</button>
            <button className={view === "table" ? "on" : ""} onClick={() => setView("table")}>{tr("viewList")}</button>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--line-soft)", paddingTop: 10 }}>
          {/* 已有 15 秒轮询，手动刷新只留图标按钮，免得让人以为不点就不更新。 */}
          <button className="btn ghost icon" onClick={() => load()} title={tr("refresh")} aria-label={tr("refresh")}><Icons.Refresh size={13}/></button>
          <span style={{ fontSize: 12, color: "var(--fg-faint)" }}>{tr("refreshHint")}</span>
          <div style={{ flex: 1 }}/>
          <input ref={fileRef} type="file" accept=".xlsx" style={{ display: "none" }} onChange={e => { const f = e.target.files?.[0]; if (f) doImport(f); e.target.value = ""; }}/>
          <div className="btn-group">
            <button className="btn" onClick={() => fileRef.current?.click()}><Icons.ArrowDn size={12}/> {tr("import")}</button>
            <button className="btn" onClick={doExport}><Icons.ArrowUp size={12}/> {tr("export")}</button>
            <button className="btn" onClick={doTemplate} title={tr("templateTitle")}>{tr("template")}</button>
          </div>
          <button className="btn primary" onClick={openAdd}><Icons.Plus size={12}/> {tr("add")}</button>
        </div>
      </div>

      {view === "grid" ? (
        <div className="card" style={{ padding: 16 }}>
            {groups.filter(g => groupFilter === "all" || g.ID === groupFilter).map(g => {
              const cells = filtered.filter(t => t.GroupID === g.ID);
              if (cells.length === 0) return null;
              return (
                <div key={g.ID} style={{ marginBottom: 22 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                    {/* 不转大写：分组名是运维输入的数据，要原样显示。 */}
                    <span className="row" style={{ fontSize: 13, color: "var(--fg-mute)", fontWeight: 600, cursor: "pointer", gap: 2 }} onClick={() => goto("groups", { groupId: g.ID })} title={tr("viewGroup")}>{g.Name}<Icons.Chevron size={11}/></span>
                    <span className="chip">{tr("gridOnline", { online: cells.filter(c => c.State === "online").length, total: cells.length })}</span>
                    <div style={{ flex: 1, height: 1, background: "var(--line-soft)" }}/>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 8 }}>
                    {cells.map(t => {
                      const status = stateView(stateKey(t));
                      return (
                        <div key={t.ID} className={`tmcell s-${installOf(t) ? "installing" : t.State}`}
                             onClick={(e) => { if (e.shiftKey) toggleSel(t.ID); else openDetail(t); }}
                             style={{ borderColor: detailId === t.ID ? "var(--cyan)" : selectedIds.includes(t.ID) ? "var(--violet)" : undefined,
                                      boxShadow: (detailId === t.ID || selectedIds.includes(t.ID)) ? `0 0 0 1px ${selectedIds.includes(t.ID) ? "var(--violet)" : "var(--cyan)"}` : undefined }}>
                          <div className="tmh">
                            <span className={`dot ${status.dot}`}/>
                            <span className="tmname" title={terminalTitle(t)}>{terminalTitle(t)}</span>
                            {t.IsSuper && <span className="chip violet" style={{ padding: "0 6px" }} title={tr("superClient")}>SU</span>}
                          </div>
                          <div className="tmip">{t.IP || "—"}</div>
                          <div className="tmfoot">
                            <span>{fmtMac(t.MAC).split(":").slice(-3).join(":")}</span>
                            <span className="tmstate">{status.label}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {!filtered.length && <div style={{ fontSize: 13, color: "var(--fg-faint)", textAlign: "center", padding: 24 }}>{loading ? tr("loading") : error ? tr("loadFailed", { error }) : tr("empty")}</div>}
            <div className="hint" style={{ marginTop: 8 }}>{tr("gridHint")}</div>
        </div>
      ) : (
        <div className="card" style={{ padding: 0, overflow: "hidden" }}>
          <table className="t">
            <thead><tr>
              <th style={{ width: 36 }}><input type="checkbox" checked={visible.length > 0 && visible.every(t => selectedIds.includes(t.ID))} onChange={e => e.target.checked ? selectAll() : clearSel()}/></th>
              <th>{tr("colClient")}</th><th>MAC</th><th>IP</th><th>{tr("colGroup")}</th><th>{tr("systemImage")}</th>{clustered && <th>{tr("colNode")}</th>}<th>{tr("status")}</th><th>{tr("heartbeat")}</th><th className="t-actions"></th>
            </tr></thead>
            <tbody>
              {visible.map(t => {
                const status = stateView(stateKey(t));
                const locked = installLock(t);
                return (
                  <tr key={t.ID}>
                    <td><input type="checkbox" checked={selectedIds.includes(t.ID)} onChange={() => toggleSel(t.ID)} onClick={e => e.stopPropagation()}/></td>
                    {/* 不显示 t.ID：它就是 "terminal-" + 旁边一列的 MAC。 */}
                    <td onClick={() => openDetail(t)} style={{ cursor: "pointer" }} title={tr("viewDetail")}><div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontWeight: 600 }}>{terminalTitle(t)}</span>
                      {t.IsSuper && <span className="chip violet" style={{ padding: "0 6px" }}>{tr("superShort")}</span>}
                    </div></td>
                    <td className="mono muted" style={{ fontSize: 12 }}>{fmtMac(t.MAC)}</td>
                    <td className="mono">{t.IP || "—"}</td>
                    <td className="muted" style={{ cursor: "pointer" }} onClick={() => goto("groups", { groupId: t.GroupID })} title={tr("gotoGroup")}>{groupById[t.GroupID]?.Name || "—"}</td>
                    <td className="muted">{imageNameOf(t.GroupID)}</td>
                    {clustered && <td className="mono muted" style={{ fontSize: 12 }}>{nodeLabel(t)}</td>}
                    {/* 状态只表示一次：圆点放在状态标签里，不在名称前重复。 */}
                    <td><span className={`chip ${status.c}`}><span className={`dot ${status.dot}`}/>{status.label}</span></td>
                    <td className="mono muted" style={{ fontSize: 12 }}>{fmtTime(t.LastHeartbeatAt)}</td>
                    <td className="t-actions"><div>
                      <button className="btn" style={{ padding: "3px 8px" }} onClick={() => openDetail(t)}>{tr("details")}</button>
                      <button className="btn" style={{ padding: "3px 8px" }} disabled={!!locked} title={locked || undefined} onClick={() => openEdit(t)}>{tr("edit")}</button>
                      <button className="btn ghost icon danger" disabled={!!locked} onClick={() => deleteOne(t)} title={locked || tr("deleteTitle")} aria-label={tr("deleteNamed", { name: terminalTitle(t) })}><Icons.Trash size={12}/></button>
                    </div></td>
                  </tr>
                );
              })}
              <TableState colSpan={clustered ? 10 : 9} loading={loading && !terminals.length} error={error}
                empty={!visible.length}
                hint={terminals.length ? tr("emptyFilter") : tr("emptyAdd")}/>
            </tbody>
          </table>
          <Pager {...paged.pager}/>
        </div>
      )}

      {detail && <TerminalDetail key={detail.ID} t={detail} group={groupById[detail.GroupID]} images={images}
        install={installOf(detail)} onInstallChanged={load}
        imageName={imageNameOf(detail.GroupID)} onClose={() => setDetailId(null)} onDelete={() => deleteOne(detail)}
        onSuper={(en) => setSuper(detail, en)} onStopSuper={() => openStopSuper(detail)} onPublish={(d) => openPublish(detail, d)}/>}

      {editing && <TerminalEdit t={editing} groups={groups} busy={busy} onClose={() => setEditId(null)} onSave={saveEdit}/>}

      {/* 新增 / 编辑 */}
      <Modal open={modal === "add"} onClose={() => !busy && setModal(null)}
        title={tr("add")}
        footer={<><button className="btn" disabled={busy} onClick={() => setModal(null)}>{t("common.cancel")}</button><button className="btn primary" disabled={busy} onClick={saveAdd}>{busy ? tr("saving") : tr("save")}</button></>}>
        <Field label={tr("clientName")}><input className="input" style={{ width: "100%" }} value={form.name || ""} onChange={e => setForm({ ...form, name: e.target.value })} placeholder={tr("namePh")}/></Field>
        <Field label={tr("mac")} required><input className="input mono" style={{ width: "100%" }} value={form.mac || ""} onChange={e => setForm({ ...form, mac: e.target.value })} placeholder="52:54:00:..."/></Field>
        <Field label={tr("ip")} hint={tr("ipHintDhcp")}><input className="input mono" style={{ width: "100%" }} value={form.ip || ""} onChange={e => setForm({ ...form, ip: e.target.value })} placeholder="192.168.10.x"/></Field>
        <Field label={tr("group")} required>
          <Select value={form.group_id || ""} onChange={v => setForm({ ...form, group_id: v })} options={groups.length ? groups.map(g => ({ value: g.ID, label: g.Name })) : [{ value: "", label: tr("noGroup") }]}/>
        </Field>
      </Modal>

      {/* 批量换组 */}
      <Modal open={modal === "bulk-group"} onClose={() => !busy && setModal(null)} title={tr("moveTitle", { n: selectedIds.length })}
        footer={<><button className="btn" disabled={busy} onClick={() => setModal(null)}>{t("common.cancel")}</button><button className="btn primary" disabled={busy} onClick={applyBulkGroup}>{busy ? tr("moving") : tr("apply")}</button></>}>
        <Field label={tr("targetGroup")} required hint={tr("moveHint")}>
          <Select value={form.group_id || ""} onChange={v => setForm({ ...form, group_id: v })} options={groups.map(g => ({ value: g.ID, label: g.Name }))}/>
        </Field>
      </Modal>

      {/* 数据盘在线发布 */}
      <Modal open={modal === "publish"} onClose={() => !busy && setModal(null)} title={tr("publishTitle", { mount: form.mount || "" })}
        footer={<><button className="btn" disabled={busy} onClick={() => setModal(null)}>{t("common.cancel")}</button><button className="btn primary" disabled={busy} onClick={doPublish}>{busy ? tr("publishing") : tr("publish")}</button></>}>
        <div className="hint" style={{ marginBottom: 10 }}>
          {tr("publishHint")}
        </div>
        <Field label={tr("pointName")} required hint={form.written ? tr("unpublished", { size: fmtCap(form.written) }) : ""}>
          <input className="input" style={{ width: "100%" }} autoFocus placeholder={tr("pointPh")}
            value={form.publish_name || ""} onChange={e => setForm({ ...form, publish_name: e.target.value })}/>
        </Field>
      </Modal>

      {/* 停止超管并存还原点 */}
      <Modal open={modal === "stopSuper"} onClose={() => !busy && setModal(null)} title={tr("stopTitle")}
        footer={<><button className="btn" disabled={busy} onClick={() => setModal(null)}>{t("common.cancel")}</button><button className="btn primary" disabled={busy} onClick={doStopSuper}>{busy ? tr("submitting") : tr("savePoint")}</button></>}>
        {(terminals.find(t => t.ID === form.id) || {}).State === "online" && (
          <div className="hint" style={{ marginBottom: 10, color: "var(--amber)" }}>
            {tr("stopOnline")}
          </div>
        )}
        {/* 一行说会发生什么，一行说会失去什么。 */}
        <div className="hint" style={{ marginBottom: 4 }}>{tr("stopKeep")}</div>
        <div className="hint" style={{ marginBottom: 10, color: "var(--amber)" }}>{tr("stopDrop")}</div>
        <div className="row" style={{ gap: 8, alignItems: "center", marginBottom: 8 }}>
          <label className="row" style={{ gap: 6, width: 150, fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" checked={form.save_system !== false} onChange={e => setForm({ ...form, save_system: e.target.checked })} aria-label={tr("saveSystem")}/>
            {tr("systemDisk")}
          </label>
          <input className="input" style={{ flex: 1 }} disabled={form.save_system === false} value={form.reduction_name || ""} onChange={e => setForm({ ...form, reduction_name: e.target.value })} placeholder="2026Q2-update" aria-label={tr("systemPointAria")}/>
        </div>
        {(form.disks || []).map(d => {
          const save = form.saves?.[d.ID] || {};
          return (
            <div key={d.ID} className="row" style={{ gap: 8, alignItems: "center", marginBottom: 8 }}>
              <label className="row" style={{ gap: 6, width: 150, fontSize: 13, cursor: "pointer" }}>
                <input type="checkbox" checked={!!save.on} onChange={e => setDiskSave(d.ID, { on: e.target.checked })} aria-label={tr("saveData", { mount: d.MountTarget })}/>
                {tr("dataDiskLabel", { mount: d.MountTarget })}
                <span className="meta" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{images.find(i => i.ID === d.ImageID)?.Name || d.ImageID}</span>
              </label>
              <input className="input" style={{ flex: 1 }} disabled={!save.on} value={save.name || ""} onChange={e => setDiskSave(d.ID, { name: e.target.value })} placeholder={tr("pointName")} aria-label={tr("dataPointAria", { mount: d.MountTarget })}/>
            </div>
          );
        })}
      </Modal>

      {conf.node}
    </div>
  );
}

// 详情和编辑是两个独立弹窗，互不切换，弹窗内容不会在用户眼前整体替换。
function TerminalModalTitle({ t, installing }) {
  useTranslation();
  const status = stateView(installing ? "installing" : stateOf(t));
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <span className={`dot ${status.dot}`}/>
      <span>{terminalTitle(t)}</span>
      {/* 不显示 ID：t.ID 就是 "terminal-" + MAC，弹窗里已有 MAC。 */}
      {t.IsSuper && <span className="chip violet">{tr("superClient")}</span>}
    </div>
  );
}

function TerminalEdit({ t: term, groups, busy, onClose, onSave }) {
  const { t } = useTranslation();
  const [form, setForm] = useState(terminalForm(term));
  // 只以 ID 为依赖：15 秒后台刷新不能冲掉正在编辑的内容。
  useEffect(() => { setForm(terminalForm(term)); }, [term.ID]);

  // 留空：同组保持原 IP，换组由后端在新组分配。原 IP 不在新组网段内就清空，回到原组再填回。
  const changeGroup = (groupID) => {
    let ip = form.ip;
    if (!ip?.trim() || ip === term.IP) {
      const g = groups.find(x => x.ID === groupID);
      ip = groupID === term.GroupID || (term.IP && ipInGroupPool(term.IP, g)) ? term.IP : "";
    }
    setForm({ ...form, group_id: groupID, ip });
  };
  const formGroup = groups.find(g => g.ID === form.group_id) || null;
  const ipOutOfPool = !!form.ip?.trim() && formGroup && !ipInGroupPool(form.ip, formGroup);
  const ipHint = ipOutOfPool ? (
    <span style={{ color: "var(--amber)" }}>
      {tr("ipOut", { name: formGroup.Name, start: formGroup.StartIP, end: ipRangeEnd(formGroup.StartIP, formGroup.ClientMax) })}
    </span>
  ) : form.group_id !== term.GroupID
    ? tr("ipNew")
    : tr("ipSame");

  return (
    <Modal open onClose={() => !busy && onClose()} size="lg" title={<TerminalModalTitle t={term}/>}
      footer={<>
        <button className="btn" disabled={busy} onClick={onClose}>{t("common.cancel")}</button>
        <button className="btn primary" disabled={busy} onClick={() => onSave(form)}>{busy ? tr("saving") : tr("save")}</button>
      </>}>
      <Field label={tr("clientName")}><input className="input" style={{ width: "100%" }} value={form.name || ""} onChange={e => setForm({ ...form, name: e.target.value })} placeholder={tr("namePh")}/></Field>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
        <Field label={tr("mac")} required><input className="input mono" style={{ width: "100%" }} value={form.mac || ""} onChange={e => setForm({ ...form, mac: e.target.value })}/></Field>
        <Field label={tr("ip")} hint={ipHint}><input className="input mono" style={{ width: "100%" }} value={form.ip || ""} onChange={e => setForm({ ...form, ip: e.target.value })} placeholder={term.IP || "192.168.10.x"}/></Field>
      </div>
      <Field label={tr("group")} required>
        <Select value={form.group_id || ""} onChange={changeGroup} options={groups.map(g => ({ value: g.ID, label: g.Name }))}/>
      </Field>
      <Field label={tr("clientType")} helpInline
        help={tr("typeHelp")}
        hint={term.State === "online" ? tr("typeOnline") : tr("typeOne")}>
        <div className="seg" style={{ width: "fit-content" }}>
          <button type="button" disabled={term.State === "online"} className={!form.is_super ? "on" : ""} onClick={() => setForm({ ...form, is_super: false })}>{tr("normalClient")}</button>
          <button type="button" disabled={term.State === "online"} className={form.is_super ? "on" : ""} onClick={() => setForm({ ...form, is_super: true })}>{tr("superClient")}</button>
        </div>
      </Field>
    </Modal>
  );
}

function TerminalDetail({ t, group, images, imageName, install, onInstallChanged, onClose, onDelete, onSuper, onStopSuper, onPublish }) {
  useTranslation();
  const modelRes = useResource(() => api.terminalModel(t.ID), [t.ID]);
  const identityRes = useResource(() => api.terminalIdentity(t.ID), [t.ID]);
  usePolling(modelRes.reload, { intervalMs: 5000 });
  usePolling(identityRes.reload, { intervalMs: 5000 });
  const next = identityRes.data?.next_boot;
  // 安装列表读不到时仍以启动预期为准，冲突操作照样锁住。
  const installID = install?.id || (next?.kind === 'install' ? next.install_id : '');
  const installing = !!installID;
  const [installOpen, setInstallOpen] = useState(false);
  const status = stateView(installing ? "installing" : stateOf(t));
  const hasWindowsPoint = !t.IsSuper && !['linux', 'super', 'unconfigured'].includes(next?.reason) && !!modelRes.data?.config_id && !!modelRes.data?.reduction_id;
  const maintenanceTarget = ['winpe', 'wait'].includes(next?.kind) && (next.mode === 'adapt' || next.reason === 'pending_adapt');
  const systemImageID = next?.image_id || (maintenanceTarget ? '' : group?.SystemImageID);
  const systemConfigID = next?.config_id || (maintenanceTarget ? '' : group?.SystemConfigID);
  const { data: diskData, loading: disksLoading } = useResource(
    () => (group?.ID ? api.listGroupDisks(group.ID) : Promise.resolve({ items: [] })),
    [group?.ID],
  );
  const disks = (diskData && diskData.items) || [];
  // 超管机的数据盘要显示：当前发布点、还有多少改动没发布。
  const { data: superDiskData } = useResource(
    () => (t.IsSuper ? api.superDisks(t.ID) : Promise.resolve({ items: [] })),
    [t.IsSuper, t.ID],
  );
  const superDisks = (superDiskData && superDiskData.items) || [];
  const imageNameById = (id) => images.find(i => i.ID === id)?.Name || id || "—";
  // 以实际启动目标取业务名称；维护目标缺失时不冒用分组配置。
  const { data: nameData } = useResource(async () => {
    if (!systemImageID) return null;
    const [cfgs, reds] = await Promise.allSettled([
      api.listConfigs(systemImageID),
      systemConfigID ? api.listReductions(systemConfigID) : Promise.resolve(null),
    ]);
    const items = (r) => (r.status === "fulfilled" && r.value && r.value.items) || [];
    return {
      configs: Object.fromEntries(items(cfgs).map(c => [c.ID, c.Name])),
      reductions: Object.fromEntries(items(reds).map(rp => [rp.ID, redName(rp)])),
      current: items(cfgs).find(c => c.ID === systemConfigID)?.DefaultReductionID,
      latest: items(reds).filter(r => r.Status === 'ready').sort((a, b) => (Date.parse(b.CreatedAt) || 0) - (Date.parse(a.CreatedAt) || 0))[0]?.ID,
    };
  }, [systemImageID, systemConfigID, next?.reduction_id]);
  const running = t.State === "online";
  const configLabel = (nameData?.configs || {})[systemConfigID] || (systemConfigID ? tr("configMissing") : "—");
  const reductionID = next?.reduction_id || (!maintenanceTarget && ((t.IsSuper ? nameData?.latest : nameData?.current) || group?.SystemReductionID));
  const reductionLabel = (nameData?.reductions || {})[reductionID] || (reductionID ? tr("pointMissing") : "—");

  const locked = running || installing;

  return <Modal open onClose={onClose} size="xl" title={<TerminalModalTitle t={t} installing={installing}/>}
      footer={<>
        {/* 机器在跑的时候这些都做不了，直接禁用并说明什么时候能做。 */}
        {installing ? <span className="hint" style={{ marginRight: "auto" }}>{tr("installFooter")}</span>
          : running && <span className="hint" style={{ marginRight: "auto" }}>{t.IsSuper ? tr("runningSuper") : tr("runningNormal")}</span>}
        {t.IsSuper
          ? <>
              <button className="btn" disabled={locked} onClick={() => onSuper(false)}>{tr("dropSuperTitle")}</button>
              <button className="btn primary" disabled={locked} onClick={onStopSuper}><Icons.Snapshot size={12}/> {tr("saveAfterShutdown")}</button>
            </>
          : <button className="btn" disabled={locked} onClick={() => onSuper(true)}>{tr("makeSuper")}</button>}
        <button className="btn danger" disabled={installing} onClick={onDelete}>{tr("delete")}</button>
      </>}>
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {installing && (
            <div className="card" style={{ padding: 10, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", background: "var(--cyan-soft)", borderColor: "oklch(0.55 0.1 200 / 0.4)" }}>
              <span style={{ fontWeight: 600, minWidth: 0, overflowWrap: "anywhere" }}>{install ? tr("installingImage", { name: install.name }) : tr("installingIso")}</span>
              {install && <InstallationPhase session={install}/>}
              {install?.message && <span className="meta" style={{ minWidth: 0, overflowWrap: "anywhere" }}>{textFromCode(install.message_code, install.message_args, install.message)}</span>}
              <button className="btn" style={{ marginLeft: "auto" }} onClick={() => setInstallOpen(true)}>{tr("viewInstall")}</button>
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14 }}>
            <DetailSection title={tr("basic")} icon={<Icons.Monitor size={12}/>}>
              <DetailKV k={tr("clientName")} v={terminalTitle(t)}/>
              <DetailKV k={tr("mac")} v={fmtMac(t.MAC)}/>
              <DetailKV k={tr("ip")} v={t.IP || "—"}/>
              <DetailKV k={tr("status")} v={status.label}/>
              <DetailKV k={tr("heartbeat")} v={fmtTime(t.LastHeartbeatAt)}/>
            </DetailSection>
            <DetailSection title={tr("network")} icon={<Icons.Network size={12}/>}>
              <DetailKV k={tr("group")} v={group?.Name || "—"}/>
              <DetailKV k={tr("ipRange")} v={group ? `${group.StartIP} → ${ipRangeEnd(group.StartIP, group.ClientMax)}` : "—"}/>
              <DetailKV k={tr("gateway")} v={group?.Gateway || "—"}/>
              <DetailKV k={tr("netmask")} v={group?.Netmask || "—"}/>
              <DetailKV k="DNS" v={group ? [group.DNS1, group.DNS2].filter(Boolean).join(" / ") || "—" : "—"}/>
            </DetailSection>
          </div>
          <DetailSection title={tr("systemDisk")} icon={<Icons.Layers size={12}/>}>
            {installing && <div className="hint" style={{ marginBottom: 4 }}>{tr("installDiskHint")}</div>}
            <DetailKV k={maintenanceTarget ? tr("adaptImage") : tr("systemImage")} v={images.find(i => i.ID === systemImageID)?.Name || (maintenanceTarget ? tr("nameMissing") : imageName || "—")}/>
            <DetailKV k={tr("bootConfig")} v={configLabel}/>
            <DetailKV k={tr("defaultPoint")} v={reductionLabel}/>
            <TerminalModelInfo t={t} modelRes={modelRes} identityRes={identityRes} hasWindowsPoint={hasWindowsPoint} maintenanceTarget={maintenanceTarget}/>
          </DetailSection>
          <DetailSection title={tr("dataDisks")} icon={<Icons.Disk size={12}/>}>
            {t.IsSuper && <div className="hint" style={{ marginBottom: 8 }}>{tr("dataPublishHint")}</div>}
            <div style={{ background: "var(--bg-0)", border: "1px solid var(--line-soft)", borderRadius: 6, overflow: "hidden" }}>
              <table className="t" style={{ margin: 0 }}>
                <thead><tr><th>{tr("colMount")}</th>{t.IsSuper ? <><th>{tr("colUse")}</th><th>{tr("colPublished")}</th><th>{tr("colUnpublished")}</th><th/></> : <><th>{tr("colDiskImage")}</th><th>{tr("colConfig")}</th></>}</tr></thead>
                <tbody>
                  {t.IsSuper ? superDisks.map(d => {
                    // 不能发布时说清是哪种情况，而不是只给个灰按钮。
                    const why = !d.ready ? tr("publishAfterBoot") : (d.written > 0 ? null : tr("noChanges"));
                    return (
                      <tr key={d.disk_id}>
                        <td className="mono" style={{ fontWeight: 600 }}>{d.mount_target}</td>
                        <td>{d.config_name || "—"}</td>
                        <td className="muted">{d.current_name || "—"}</td>
                        <td className={why ? "muted" : "mono"}>{why || fmtCap(d.written)}</td>
                        <td style={{ textAlign: "right" }}>
                          <button className="btn" style={{ padding: "3px 8px" }} disabled={!!why} onClick={() => onPublish(d)}>{tr("savePublish")}</button>
                        </td>
                      </tr>
                    );
                  }) : disks.map(d => (
                    <tr key={d.ID}>
                      <td className="mono" style={{ fontWeight: 600 }}>{d.MountTarget}</td>
                      <td className="muted">{imageNameById(d.ImageID)}</td>
                      <td className="mono muted" style={{ fontSize: 12 }}>{d.ConfigID}</td>
                    </tr>
                  ))}
                  {!(t.IsSuper ? superDisks : disks).length && <tr><td colSpan={5} style={{ textAlign: "center", padding: 14, color: "var(--fg-faint)", fontSize: 12 }}>{disksLoading ? tr("loading") : tr("emptyDisks")}</td></tr>}
                </tbody>
              </table>
            </div>
          </DetailSection>
        </div>
        {installOpen && <InstallationDetails id={installID} onClose={() => setInstallOpen(false)} onChanged={onInstallChanged}/>}
    </Modal>;
}

// 与安装服务按阶段下发的开机脚本一一对应。
const INSTALL_BOOT_REASONS = ["preparing", "waiting", "installing", "initializing", "installed", "saving", "verifying", "cancelling", "failed"];

function nextBootText(next) {
  if (next?.kind === "install") return tr(`next.install.${INSTALL_BOOT_REASONS.includes(next.reason) ? next.reason : "other"}`);
  if (next?.kind === "wait") return tr(next.reason === "finalizing" ? "next.wait.finalizing" : "next.wait.preparing");
  if (next?.kind === "winpe") {
    if (next.state === "booted") return tr("next.winpe.booted");
    if (next.reason === "automatic_identity") return tr("next.winpe.identity");
    if (next.mode === "probe" || next.reason === "pending_probe") return tr("next.winpe.probe");
    return tr(next.mode === "adapt" || next.reason === "pending_adapt" ? "next.winpe.adapt" : "next.winpe.prep");
  }
  if (next?.kind === "system") {
    if (next.reason === "unverified") return tr("next.system.unverified");
    if (next.reason === "linux") return tr("next.system.linux");
    if (next.reason === "automatic_template") return tr("next.system.template");
    if (next.reason === "super") return tr("next.system.super");
    return tr("next.system.direct");
  }
  if (next?.reason === "unconfigured") return tr("next.unconfigured");
  if (next?.reason === "unverified") return tr("next.unverified");
  return tr("next.unknown");
}

function TerminalModelInfo({ t, modelRes, identityRes, hasWindowsPoint, maintenanceTarget }) {
  useTranslation();
  const store = useStore();
  const model = modelRes.data;
  const next = identityRes.data?.next_boot;
  const maintenance = ['wait', 'winpe'].includes(next?.kind) || !!next?.task_id || model?.status === 'adapting';
  const samePoint = hasWindowsPoint && (!maintenanceTarget || (next?.config_id && next?.reduction_id))
    && !(next?.config_id && model?.config_id && next.config_id !== model.config_id)
    && !(next?.reduction_id && model?.reduction_id && next.reduction_id !== model.reduction_id);
  // 只说本机在当前点上的开机结果；适配记录、沿用记录都不代表本机开过机。
  const evidence = model?.boot_verified_at ? tr("evidence.ok")
    : model?.failure ? tr(`evidence.${["windows", "template", "sanhook", "sanboot", "boot_mode"].includes(model.failure.stage) ? model.failure.stage : "fail"}`)
    : tr("evidence.waiting");
  return <>
    <DetailKV k={tr("model")} v={modelRes.error ? <span role="alert" className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>{modelRes.error} <button className="btn" onClick={modelRes.reload}>{tr("retryModel")}</button></span> : model?.profile_id ? <span className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end', fontFamily: 'var(--font-ui)' }}><span>{model.profile_name}</span>{samePoint && <span className="meta" title={model.failure ? `${model.failure.code || ''} ${fmtTime(model.failure.at)}` : undefined}>{evidence}</span>}{hasWindowsPoint && model.status === 'failed' && <button className="btn primary" disabled={maintenance || identityRes.loading || !!identityRes.error} title={maintenance ? tr("maintenanceBusy") : undefined} onClick={() => store.goto('models', { filterProfileId: model.profile_id, filterProfileName: model.profile_name, sourceConfigId: model.config_id, sourceTerminalId: t.ID })}>{tr("fullAdapt")}</button>}</span> : modelRes.loading ? tr("reading") : tr("modelLater")}/>
    <DetailKV k={tr("nextBoot")} v={identityRes.error ? <span role="alert" className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>{tr("readFailed", { error: identityRes.error })} <button className="btn" onClick={identityRes.reload}>{tr("retryBoot")}</button></span> : <span className="row" style={{ fontFamily: 'var(--font-ui)', flexWrap: 'wrap', justifyContent: 'flex-end' }}><span>{identityRes.loading ? tr("reading") : nextBootText(next)}</span>{next?.task_id && <button className="btn ghost" onClick={() => store.goto('tasks', { taskId: next.task_id })}>{tr("viewTask")}</button>}</span>}/>
  </>;
}

function DetailSection({ title, icon, children }) {
  return (
    <div style={{ background: "var(--bg-0)", border: "1px solid var(--line-soft)", borderRadius: 8, padding: 12 }}>
      <div className="card-title-zh" style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>{icon}{title}</div>
      {children}
    </div>
  );
}

function DetailKV({ k, v }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, minWidth: 0, padding: "7px 0", borderBottom: "1px solid var(--line-soft)", fontSize: 13 }}>
      <span style={{ color: "var(--fg-faint)", flexShrink: 0 }}>{k}</span>
      <span className="mono" style={{ fontWeight: 500, minWidth: 0, overflowWrap: "anywhere" }}>{v}</span>
    </div>
  );
}


window.PageTerminals = PageTerminals;

export { PageTerminals };
