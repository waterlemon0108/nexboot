// 服务器页：集群节点、选中节点的 systemd 服务管理与数据备份。
import React from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n.js';
import { Icons } from '../icons.jsx';
import { useStore } from '../store.jsx';
import { Modal, useConfirm } from '../overlay.jsx';
import { Field, Select, TableState, Toggle, Tip } from '../primitives.jsx';
import { api } from '../../lib/api.js';
import { useResource, useMutation, usePolling } from '../../lib/hooks.js';
import { fmtDateTime, fmtVersion } from '../../lib/format.js';
import { textFromCode } from '../../lib/text.js';
const { useState } = React;

function st(key, opts) {
  return i18n.t(`servers.${key}`, opts);
}

const SVC_STATUS = {
  running:        { c: "emerald", dot: "live" },
  stopped:        { c: "",        dot: "idle" },
  failed:         { c: "rose",    dot: "err" },
  "not-installed":{ c: "amber",   dot: "warn" },
  activating:     { c: "cyan",    dot: "cyan" },
  deactivating:   { c: "cyan",    dot: "cyan" },
  reloading:      { c: "cyan",    dot: "cyan" },
  unknown:        { c: "",        dot: "idle" },
};
function svcStatusText(status) {
  return st(`svcStatus.${SVC_STATUS[status] ? status : "unknown"}`);
}
const fmtUptime = (sec) => {
  sec = Number(sec || 0);
  if (sec <= 0) return "—";
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d > 0 ? st("uptimeDays", { d, h }) : h > 0 ? st("uptimeHours", { h, m }) : st("uptimeMinutes", { m });
};
const sinceNow = (iso) => {
  if (!iso) return "—";
  const t = new Date(iso);
  if (isNaN(t)) return "—";
  return fmtUptime((Date.now() - t.getTime()) / 1000);
};

// 与高可用卡片同一套说法：同一个状态在两个页面必须叫同一个名字。
const NODE_ROLE = {
  active: { chip: "emerald" },
  standby: { chip: "amber" },
};
function roleText(role) {
  return NODE_ROLE[role] ? st(`role.${role}`) : "";
}
// 离线节点报不出当前角色，最后一次上报的「主机」已经过时，照显会和接任的主机重复。
const roleOf = (n) => (n.online ? n.ha_state : "");
const isPrimary = (n) => roleOf(n) === "active";

function fmtSeen(iso) {
  if (!iso) return "—";
  const sec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(sec) || sec < 0) return "—";
  if (sec < 60) return st("seenSec", { n: sec });
  if (sec < 3600) return st("seenMin", { n: Math.floor(sec / 60) });
  return st("seenHr", { n: Math.floor(sec / 3600) });
}

function PageServers() {
  const { t } = useTranslation();
  const store = useStore();
  const conf = useConfirm();
  const [busyKey, setBusyKey] = useState(null);
  const [logs, setLogs] = useState(null); // { key, label, note, text }
  const [selectedId, setSelectedId] = useState(null);


  const nodesRes = useResource(() => api.listClusterNodes().catch(() => null), []);
  const matrixRes = useResource(() => api.listClusterServices().catch(() => null), []);
  const matrix = (matrixRes.data && matrixRes.data.nodes) || [];
  // 矩阵未返回时不能把节点画成「读取不到」：那和真故障长得一样。
  const matrixReady = matrixRes.data != null;
  // 花名册给心跳，矩阵给角色、主机信息和服务。取并集：花名册读不到时仍能显示矩阵里的节点。
  const roster = (nodesRes.data && nodesRes.data.items) || [];
  const nodes = mergeNodes(roster, matrix);
  const clustered = nodes.length > 1;
  const load = () => { nodesRes.reload(); matrixRes.reload(); };

  // 只在首次或选中节点消失时才默认选主机；切换时把选中拽走会让人以为看错了机器。
  const known = nodes.some(n => n.id === selectedId);
  const fallbackId = (nodes.find(n => n.ha_state === "active" && n.online)
    || nodes.find(n => n.online) || nodes[0] || {}).id || null;
  const activeId = known ? selectedId : fallbackId;
  const selectedNode = nodes.find(n => n.id === activeId) || null;
  const selectedView = matrix.find(m => m.node_id === activeId) || null;

  // 有服务正在启停时自动刷新，让状态自己走完而不是让人手点。
  const transitioning = (selectedView?.services || [])
    .some(s => ["activating", "deactivating", "reloading"].includes(s.status));
  usePolling(matrixRes.reload, { intervalMs: 2500, active: transitioning });

  // 确认框写明是哪台机器：集群里点错节点，影响的是另一批客户机。
  const actOnNode = async (node, svc, action) => {
    const where = node.ip || node.id;
    const actKey = action === "restart" || action === "stop" ? action : "start";
    const name = serviceCapability(svc);
    const ok = await conf.ask({
      title: st("actTitle", { action: st(`act.${actKey}`) }),
      message: st(`actMsg.${actKey}`, { where, name, unit: svc.unit })
        + (svc.critical || action === "stop" ? st("actCritical") : ""),
      danger: action === "stop", confirmText: action === "restart" ? st("act.restart") : st("act.ok"),
    });
    if (!ok) return;
    setBusyKey(`${node.id}/${svc.key}`);
    try {
      await api.clusterServiceAction(node.id, svc.key, action);
      store.toast(st("actSent", { where, name }), "ok");
      setTimeout(() => matrixRes.reload(), 800);
    } catch (e) { store.toast(e.message || t("common.actionFailed"), "err"); }
    finally { setBusyKey(null); }
  };
  // 移出不可逆，要求照地址输入确认；只对离线节点提供，移除在线节点几乎总是误操作。
  const forgetNode = async (node) => {
    const where = node.ip || node.id;
    const ok = await conf.ask({
      title: st("forgetTitle"),
      message: st("forgetMessage", { where }),
      danger: true, confirmText: st("remove"), typeToConfirm: where,
    });
    if (!ok) return;
    try {
      await api.forgetClusterNode(node.id);
      store.toast(st("forgot", { where }), "ok");
      nodesRes.reload();
      matrixRes.reload();
    } catch (e) { store.toast(e.message || st("removeFailed"), "err"); }
  };
  const openNodeLogs = async (node, svc) => {
    const label = `${node.ip || node.id} · ${serviceCapability(svc)}`;
    const key = `${node.id}/${svc.key}`;
    setLogs({ key, label, note: "loading", text: "" });
    try {
      const r = await api.clusterServiceLogs(node.id, svc.key, 200);
      setLogs({ key, label, note: r.logs ? "raw" : "empty", text: r.logs || "" });
    } catch (e) { setLogs({ key, label, note: e.message ? "raw" : "failed", text: e.message || "" }); }
  };
  return (
    <div className="fade-in" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* 「本机」只是此刻持有虚 IP 的机器，所以不单列本机信息：表里选一台，下面显示它。 */}
      <ClusterNodes nodes={nodes} matrix={matrix} matrixReady={matrixReady} selected={selectedId} onSelect={setSelectedId}
        onRefresh={load} onForget={clustered ? forgetNode : null}/>

      <NodeServices node={selectedNode} view={selectedView} matrixReady={matrixReady}
        onAct={actOnNode} onLogs={openNodeLogs} busyKey={busyKey}/>

      <BackupSection/>

      {logs && (
        <Modal open onClose={() => setLogs(null)} title={st("logs.title", { label: logs.label })} size="xl"
          footer={<button className="btn" onClick={() => setLogs(null)}>{st("close")}</button>}>
          <pre style={{ margin: 0, maxHeight: "60vh", overflow: "auto", background: "var(--bg-0)", border: "1px solid var(--line)", borderRadius: 6, padding: 12, fontSize: 12, fontFamily: "var(--font-mono)", whiteSpace: "pre-wrap", wordBreak: "break-all" }}>{logBody(logs)}</pre>
        </Modal>
      )}
      {conf.node}
    </div>
  );
}

function logBody(entry) {
  if (entry.note === "loading") return st("logs.loading");
  if (entry.note === "empty") return st("logs.empty");
  if (entry.note === "failed") return st("logs.failed");
  return entry.text;
}

// 没有 error 只代表没有失败记录；有快照才算「正常」，否则从没备份过的机器也会满屏绿色。
function backupChip(item, cfg) {
  if (item.error || item.error_code) return <span className="chip rose">{textFromCode(item.error_code, item.error_args, item.error)}</span>;
  if (item.last_snapshot) return <span className="chip emerald">{st("ok")}</span>;
  if (!cfg?.backup_pool) return <span className="chip">{st("unconfigured")}</span>;
  return <span className="chip amber">{st("pendingBackup")}</span>;
}

function BackupSection() {
  useTranslation();
  const store = useStore();
  const [form, setForm] = useState(null);

  const { data: status, reload: load } = useResource(async () => {
    try {
      const s = await api.getBackupStatus();
      setForm(formOf(s.config));
      return s;
    } catch { return null; }
  }, []);
  const nodesRes = useResource(() => api.listClusterBackups().catch(() => null), []);
  const { busy, run: runMut } = useMutation(store.toast);

  // 改动按保存才生效；与已存配置相同时按钮置灰。
  const save = () => runMut(() => api.saveBackupConfig({ enabled: form.enabled, schedule: scheduleOf(form) }),
    st("saved"), { reload: () => { load(); nodesRes.reload(); }, errMsg: st("saveFailed") });
  const run = () => runMut(() => api.runBackup(), st("backupStarted"),
    { reload: () => { load(); nodesRes.reload(); }, errMsg: st("startFailed") });

  const cfg = status?.config;
  // dirty 由表单与已存配置比较得出而非标志位，改回原样后按钮才能重新变灰。
  const dirty = !!form && !!cfg
    && (form.enabled !== !!cfg.enabled || (form.enabled && scheduleOf(form) !== (cfg.schedule || "")));
  const running = !!status?.task && (status.task.Status === "running" || status.task.Status === "pending");
  const rows = (nodesRes.data && nodesRes.data.nodes) || [];

  return (
    <div className="card" style={{ padding: 0 }}>
      <div className="card-h">
        <div className="card-title"><Icons.Database size={14}/> {st("backupTitle")}</div>
        <div className="row" style={{ gap: 6 }}>
          {running && <span className="chip cyan"><span className="dot cyan"/> {st("backingUp")}</span>}
          <button className="btn" disabled={busy || running} onClick={run}><Icons.Backup size={12}/> {st("backupNow")}</button>
        </div>
      </div>
      <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
        {/* 备份池不让手填：每台最多两个池，非数据池的那个就是备份池。计划只选时刻，不暴露 cron。 */}
        {/* 当前计划跟在保存按钮后面，它是这排控件的结果。 */}
        {form && (
          <div data-testid="backup-controls" className="row" style={{ gap: 10, alignItems: "center" }}>
            {/* 启用开关并进频率下拉：未保存时显示「已启用」会误导。
                下拉默认 width:100%，必须给宽度，否则一个就占满整行。 */}
            <Select value={form.enabled ? form.every : "off"} aria-label={st("scheduleLabel")} style={{ width: "auto", minWidth: 104 }}
              onChange={v => setForm(v === "off" ? { ...form, enabled: false }
                : { ...form, enabled: true, every: v })}
              options={[
                { value: "off", label: st("schedule.off") },
                { value: "daily", label: st("schedule.daily") },
                { value: "weekly", label: st("schedule.weekly") },
              ]}/>
            {form.enabled && form.every === "weekly" && (
              <Select value={String(form.weekday)} aria-label={st("weekdayLabel")} style={{ width: "auto", minWidth: 92 }}
                onChange={v => setForm({ ...form, weekday: Number(v) })} options={[
                  { value: "1", label: st("weekday.mon") }, { value: "2", label: st("weekday.tue") }, { value: "3", label: st("weekday.wed") },
                  { value: "4", label: st("weekday.thu") }, { value: "5", label: st("weekday.fri") }, { value: "6", label: st("weekday.sat") },
                  { value: "0", label: st("weekday.sun") },
                ]}/>
            )}
            {/* 禁用时隐藏时刻；值保留在表单里，重新启用仍是原时刻。 */}
            {form.enabled && (
              <input className="input mono" type="time" style={{ width: 110 }} aria-label={st("timeLabel")}
                value={form.time} onChange={e => setForm({ ...form, time: e.target.value })}/>
            )}
            <button className="btn primary" disabled={busy || !dirty} onClick={save}>
              <Icons.Check size={12}/> {busy ? st("saving") : st("save")}
            </button>
            {cfg?.enabled && cfg?.next_run_at && (
              <span className="meta">{st("next")} <span className="mono">{cfg.next_run_text || fmtDateTime(cfg.next_run_at)}</span></span>
            )}
          </div>
        )}

        {/* 集群里每台各自把副本推到本机备份池，所以按节点列出，回答「几台手上有副本」。 */}
        <div data-testid="backup-nodes" style={{ background: "var(--bg-0)", border: "1px solid var(--line-soft)", borderRadius: 6, overflow: "hidden" }}>
          <table className="t" style={{ margin: 0 }}>
            <thead><tr><th>{st("col.node")}</th><th>{st("col.role")}</th><th>{st("col.backupPool")}</th><th>{st("col.copyTime")}</th><th>{st("col.status")}</th></tr></thead>
            <tbody>
              {rows.length === 0 && (
                <tr><td colSpan={5} className="meta" style={{ padding: 12 }}>{st("backupUnread")}</td></tr>
              )}
              {rows.map(n => (
                <tr key={n.node_id}>
                  <td className="mono">{n.ip || n.node_id}</td>
                  <td><span className={`chip ${NODE_ROLE[n.role]?.chip || ""}`}>{roleText(n.role) || n.role || "—"}</span></td>
                  <td className="mono muted" style={{ fontSize: 12 }}>{n.backup_pool || "—"}</td>
                  <td className="mono muted" style={{ fontSize: 12 }}>{n.last_backup_at ? fmtDateTime(n.last_backup_at) : "—"}</td>
                  <td>{nodeBackupChip(n)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!status && <div style={{ fontSize: 13, color: "var(--fg-faint)" }}>{st("noBackupStatus")}</div>}
      </div>
    </div>
  );
}

// formOf / scheduleOf 在存储形态（daily@03:00）和界面形态（频率 + 时刻）之间互转。
function formOf(cfg) {
  const raw = (cfg?.schedule || "").trim();
  const base = { enabled: !!cfg?.enabled, every: "daily", weekday: 0, time: "03:00" };
  const parts = raw.split("@");
  if (parts[0] === "daily" && parts[1]) return { ...base, every: "daily", time: parts[1] };
  if (parts[0] === "weekly" && parts[2]) return { ...base, every: "weekly", weekday: Number(parts[1]) || 0, time: parts[2] };
  return base;
}

function scheduleOf(form) {
  const time = (form.time || "03:00").slice(0, 5);
  return form.every === "weekly" ? `weekly@${form.weekday}@${time}` : `daily@${time}`;
}

// 状态回答「这台有没有可用于恢复的副本」；没有备份池单独标出，不算正常也不算故障。
function nodeBackupChip(n) {
  if (!n.reachable) return <span className="chip rose">{textFromCode(n.error_code, n.error_args, n.error) || st("unreadable")}</span>;
  if (!n.backup_pool) return <span className="chip">{st("noBackupPool")}</span>;
  if (n.copying) return <span className="chip cyan"><span className="dot cyan"/>{st("backingUp")}</span>;
  if (!n.last_backup_at) return <span className="chip amber">{st("pendingBackup")}</span>;
  if (n.pending) return <span className="chip amber">{st("pendingSync")}</span>;
  return <span className="chip emerald"><span className="dot live"/>{st("ok")}</span>;
}

function mergeNodes(roster, matrix) {
  const out = roster.map(n => ({ ...n }));
  const byId = {};
  for (const n of out) byId[n.id] = n;
  for (const m of matrix) {
    const hit = byId[m.node_id];
    if (hit) {
      // 节点自己上报的角色优先：花名册是复制来的，会落后一拍。
      if (m.role) hit.ha_state = m.role;
      continue;
    }
    out.push({ id: m.node_id, ip: m.ip, ha_state: m.role, online: m.online });
  }
  return out.sort((a, b) => (b.ha_state === "active") - (a.ha_state === "active")
    || String(a.ip || "").localeCompare(String(b.ip || "")));
}

// 主机名和操作系统不参与决策，只放在悬停里。
function nodeHint(node, view) {
  const h = (view && view.host) || {};
  const parts = [node.ip || node.id];
  if (h.hostname) parts.push(st("hostname", { name: h.hostname }));
  if (h.os) parts.push(h.os);
  return parts.join(" · ");
}

function ClusterNodes({ nodes, matrix, matrixReady, selected, onSelect, onRefresh, onForget }) {
  useTranslation();
  const [adopting, setAdopting] = useState(false);
  const adoptions = React.useRef(new Map());
  React.useEffect(() => {
    for (const [address, entry] of adoptions.current) {
      if (entry.state === "accepted" && candidateJoined(entry.candidate, nodes)) adoptions.current.delete(address);
    }
  }, [nodes]);
  // 虚 IP 只有主机报得准：它是「此刻谁在服务」的那个地址。
  const vip = (nodes.find(isPrimary) || nodes.find(n => n.ha_state === "active") || {}).portal_ip || "";
  const byId = {};
  for (const m of matrix) byId[m.node_id] = m;
  const ordered = [...nodes].sort((a, b) => isPrimary(b) - isPrimary(a));
  const faults = matrix.reduce((n, m) => n + (m.reachable ? (m.services || []).filter(s => !s.ok).length : 0), 0);
  const offline = nodes.filter(n => !n.online).length;

  // 服务列的顺序与表头缩写，取自任意一台可达节点——受管单元是固定的一组。
  const sample = matrix.find(m => m.reachable && (m.services || []).length) || {};
  const columns = (sample.services || []).map(s => ({ key: s.key, label: serviceCapability(s) }));

  return (
    <div className="card" style={{ padding: 0 }} data-testid="cluster-nodes">
      <div className="card-h">
        <div className="card-title">
          <Icons.Server size={14}/> {st("clusterTitle")}
          {/* 虚 IP 是集群入口，放在卡片标题上，不挂在主机行下重复说明谁是主机。 */}
          {vip && <span className="mono meta" style={{ marginLeft: 10, fontWeight: 400 }}>{st("vip", { ip: vip })}</span>}
        </div>
        <div className="row" style={{ gap: 6 }}>
          <span className="chip">{st("nodeCount", { n: nodes.length })}</span>
          {offline > 0 && <span className="chip rose">{st("offlineCount", { n: offline })}</span>}
          <span className={`chip ${faults ? "amber" : "emerald"}`}>
            {faults ? st("faults", { n: faults }) : st("allReady")}
          </span>
          <button className="btn" onClick={() => setAdopting(true)}>{st("addNode")}</button>
          <button className="btn ghost icon" onClick={onRefresh} title={st("refresh")} aria-label={st("refresh")}><Icons.Refresh size={14}/></button>
        </div>
      </div>
      {adopting && <AdoptNodes clustered={!!vip} nodes={nodes} adoptions={adoptions} onRefresh={onRefresh} onClose={() => { setAdopting(false); onRefresh && onRefresh(); }}/>}
      <div style={{ overflowX: "auto" }}>
        <table className="t">
          <thead>
            <tr>
              <th>{st("col.node")}</th>
              <th>{st("col.role")}</th>
              {/* 每个服务单独一列，不要挤进一个单元格靠固定宽度对齐：文案长度一变就错位。 */}
              {columns.map(c => <th key={c.key}>{c.label}</th>)}
              <th>{st("col.status")}</th>
              <th>{st("col.heartbeat")}</th>
              {/* 滚动升级时各节点版本不同，复制和协议可能对不上，要能横向一眼看出。 */}
              <th>{st("col.version")}</th>
              {/* 已运行横着比才有意义：一台刚起来而别人没动过，说明它自己重启了。 */}
              <th>{st("col.uptime")}</th>
              <th className="t-actions"></th>
            </tr>
          </thead>
          <tbody>
            {ordered.map(n => {
              const m = byId[n.id] || {};
              const services = m.services || [];
              const bad = services.filter(s => !s.ok).length;
              const primary = isPrimary(n);
              const picked = n.id === selected;
              return (
                <React.Fragment key={n.id}>
                <tr onClick={() => onSelect(n.id)} aria-selected={picked} title={nodeHint(n, m)}
                  style={{ cursor: "pointer", background: picked ? "var(--bg-0)" : undefined,
                    boxShadow: picked ? "inset 2px 0 0 var(--accent)" : undefined }}>
                  <td className="mono">{n.ip || n.id}</td>
                  <td>
                    {n.online
                      ? <span className={`chip ${NODE_ROLE[n.ha_state]?.chip || ""}`}>{roleText(n.ha_state) || n.ha_state || "—"}</span>
                      : <span className="meta" title={NODE_ROLE[n.ha_state] ? st("offlineWas", { role: roleText(n.ha_state) }) : st("offline")}>—</span>}

                  </td>
                  {!n.online || !m.reachable
                    ? <td colSpan={Math.max(1, columns.length)}><span className="meta">
                        {!n.online ? st("unreachable") : !matrixReady ? st("reading") : (textFromCode(m.error_code, m.error_args, m.error) || st("statusUnreadable"))}
                      </span></td>
                    : columns.map(c => {
                      const s = services.find(x => x.key === c.key);
                      if (!s) return <td key={c.key} className="meta">—</td>;
                      const verdict = capabilityState(s);
                      return (
                        <td key={c.key} title={cellHint(s, n)}>
                          <span className={`chip ${verdict.chip}`} style={{ padding: "1px 7px" }}>
                            {verdict.chip === "emerald" && <span className="dot live"/>}{verdict.text}
                          </span>
                        </td>
                      );
                    })}
                  <td>
                    {!n.online
                      ? <span className="chip rose">{st("offline")}</span>
                      : bad
                        ? <span className="chip amber">{st("faults", { n: bad })}</span>
                        : <span className="chip emerald"><span className="dot live"/>{st("ok")}</span>}
                  </td>
                  <td className="meta">{fmtSeen(n.last_seen_at)}</td>
                  <td className="mono meta" title={m.host?.version || undefined}>{fmtVersion(m.host?.version)}</td>
                  <td className="meta">{m.host?.uptime_sec ? fmtUptime(m.host.uptime_sec) : "—"}</td>
                  <td className="t-actions"><div>
                    {onForget && !n.online && (
                      <button className="btn ghost icon danger" title={st("forgetThis")}
                        aria-label={st("removeNode", { name: n.ip || n.id })}
                        onClick={e => { e.stopPropagation(); onForget(n); }}><Icons.Trash size={12}/></button>
                    )}
                  </div></td>
                </tr>
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// 只给两处易困惑的格子加说明：备机 DHCP 停着是对的（两个 authoritative 的 dnsmasq
// 会互相拒绝客户机）；iSCSI 单元加载完就退出，真正在跑的是内核态。
function cellHint(svc, node) {
  const name = serviceCapability(svc);
  const base = st("cellBase", { name, state: capabilityState(svc).text, unit: svc.unit });
  if (svc.expected === "stopped" && node.ha_state !== "active") {
    return `${base}\n${st("cellDhcp")}`;
  }
  if (svc.expected === "ready") {
    return `${base}\n${st("cellKernel")}`;
  }
  return base;
}

// AdoptNodes 把同网段里尚未配置的机器拉进集群。不需要填任何字段：虚 IP 和集群令牌
// 集群自己知道。可列出的节点没有数据池，拉错也不会毁掉数据。
function candidateJoined(candidate, nodes) {
  let host = "";
  try { host = new URL(`http://${candidate.address}`).hostname; } catch { /* keep the node ID check */ }
  return nodes.some(n => (candidate.node_id && n.id === candidate.node_id) || (host && n.ip === host));
}

function AdoptNodes({ clustered, nodes, adoptions, onRefresh, onClose }) {
  useTranslation();
  const store = useStore();
  const { busy, run } = useMutation(store.toast);
  const { data, loading, error, reload } = useResource(() => api.discoverNodes(), []);
  const [, redraw] = useState(0);
  const entryOf = c => [...adoptions.current.values()].find(e => e.candidate.address === c.address
    || (c.node_id && e.candidate.node_id === c.node_id));
  const candidates = [...((data && data.items) || [])];
  for (const { candidate } of adoptions.current.values()) {
    if (!candidates.some(c => c.address === candidate.address || (c.node_id && c.node_id === candidate.node_id))) candidates.push(candidate);
  }
  const items = candidates.filter(c => !candidateJoined(c, nodes));
  const scan = () => { reload(); onRefresh?.(); };
  usePolling(scan, { intervalMs: 2500, active: adoptions.current.size > 0 });

  const adopt = async (c) => {
    if (entryOf(c) || candidateJoined(c, nodes)) return;
    adoptions.current.set(c.address, { candidate: c, state: "pending" });
    redraw(v => v + 1);
    const accepted = await run(() => api.adoptNode({ address: c.address }),
      st("adopted", { address: c.address }));
    if (accepted) adoptions.current.set(c.address, { candidate: c, state: "accepted" });
    else adoptions.current.delete(c.address);
    redraw(v => v + 1);
    if (accepted) scan();
  };

  return (
    <Modal open onClose={onClose} title={st("addNodeTitle")} size="lg"
      footer={<>
        <button className="btn" onClick={scan} disabled={busy || loading}>{st("rescan")}</button>
        <button className="btn primary" onClick={onClose}>{st("done")}</button>
      </>}>
      <div data-testid="adopt-nodes" style={{ display: "grid", gap: 12 }}>
        <div className="hint">
          {st("adopt.leadBefore")}<b>{st("adopt.leadBold")}</b>{st("adopt.leadMid")}
          {st("adopt.leadAfter")}
        </div>
        {/* 单机没有虚 IP 和令牌可下发，点了也只会失败，先把出路说清楚。 */}
        {!clustered && (
          <div className="row" style={{ gap: 12, padding: "10px 12px", borderRadius: 6, background: "var(--amber-soft)", border: "1px solid var(--amber)", fontSize: 13 }}>
            <span style={{ flex: 1 }}>{st("notClustered")}</span>
            <button className="btn primary" onClick={() => { onClose(); store.goto("system-params"); }}>{st("goSettings")}</button>
          </div>
        )}
        {loading && <div className="hint">{st("scanning")}</div>}
        {error && <div style={{ fontSize: 13, color: "var(--rose)" }}>{st("scanFailed")}{error}</div>}
        {!loading && !error && items.length === 0 && (
          <div className="hint">
            {st("noneFound")}
          </div>
        )}
        {items.length > 0 && (
          <table className="t">
            <thead><tr><th>{st("col.address")}</th><th>{st("col.nodeId")}</th><th>{st("col.version")}</th><th></th></tr></thead>
            <tbody>
              {items.map(c => (
                <tr key={c.address}>
                  <td className="mono">{c.address}</td>
                  <td className="mono meta">{c.node_id}</td>
                  <td className="meta" title={c.version || undefined}>{fmtVersion(c.version)}</td>
                  <td style={{ textAlign: "right" }}>
                    {clustered && <button className="btn" disabled={busy || !!entryOf(c)} title={entryOf(c)?.state === "pending" ? st("joinPending") : entryOf(c) ? st("joinAccepted") : undefined} onClick={() => adopt(c)}>{entryOf(c) ? st("joining") : st("join")}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Modal>
  );
}

// NodeServices 显示选中节点的服务；标题写明是哪台，原因同 actOnNode 的确认框。
function NodeServices({ node, view, matrixReady, onAct, onLogs, busyKey }) {
  useTranslation();
  const [expanded, setExpanded] = useState(null);
  if (!node) {
    return (
      <div className="card" style={{ padding: 16 }}>
        <span className="meta">{st("noNode")}</span>
      </div>
    );
  }
  const where = node.ip || node.id;
  const role = roleText(roleOf(node)) || roleOf(node) || "";
  const services = (view && view.services) || [];
  const bad = services.filter(s => s.ok === false).length;
  const unreachable = !node.online || !view || !view.reachable;
  const pending = node.online && !matrixReady;
  return (
    <div className="card" style={{ padding: 0 }} data-testid="node-services">
      <div className="card-h">
        <div className="card-title">
          <Icons.Cog size={14}/> {st("diskless")} <span className="mono">{where}</span>
          {role && <span className={`chip ${NODE_ROLE[roleOf(node)]?.chip || ""}`} style={{ marginLeft: 8 }}>{role}</span>}
        </div>
        <span className={`chip ${pending ? "" : unreachable ? "rose" : bad ? "amber" : "emerald"}`}>
          {pending ? st("reading") : unreachable ? (node.online ? st("statusUnreadable") : st("unreachable")) : bad ? st("faults", { n: bad }) : st("allRunning")}
        </span>
      </div>
      {unreachable ? (
        <div style={{ padding: 16 }}>
          <span className="meta">
            {pending ? st("readingServices") : node.online ? st("cannotOperate") : st("unreachableOperate")}
          </span>
        </div>
      ) : (
      <>
      <table className="t" style={{ background: "transparent" }}>
        {/* 版面上只回答「能否提供这项能力」；systemd 单元、开机自启、PID 放进详情。 */}
        <thead><tr><th>{st("col.service")}</th><th>{st("col.status")}</th><th className="t-actions">{st("col.actions")}</th></tr></thead>
        <tbody>
          {services.map(svc => {
            const verdict = capabilityState(svc);
            const busy = busyKey === `${node.id}/${svc.key}`;
            const open = expanded === svc.key;
            return (
              <React.Fragment key={svc.key}>
              <tr>
                <td>
                  <div className="row" style={{ gap: 8 }}>
                    <span style={{ fontWeight: 600 }}>{serviceLabel(svc)}</span>
                    {svc.critical && <span className="chip amber">{st("critical")}</span>}
                    {/* 只对这一行成立的说明挂在这一行上，不放到表格底部。 */}
                    {svc.read_only && (
                      <Tip label={st("explain", { name: serviceLabel(svc) })} text={st("readOnlyTip")}/>
                    )}
                  </div>
                </td>
                <td>
                  <span className={`chip ${verdict.chip}`}>
                    {verdict.chip === "emerald" && <span className="dot live"/>}{verdict.text}
                  </span>
                </td>
                <td className="t-actions"><div>
                  {/* 应停着的服务不给「重启」：systemctl restart 会把它拉起来，备机上的 dnsmasq
                      会和主机互相拒绝客户机。只有它确实在跑时才给「停止」。 */}
                  {!svc.read_only && svc.installed !== false && (
                    svc.expected === "stopped"
                      ? svc.status === "running" && (
                        <button className="btn" disabled={busy} style={{ padding: "3px 8px" }}
                          onClick={() => onAct(node, svc, "stop")}>{st("act.stop")}</button>
                      )
                      : <button className="btn" disabled={busy} style={{ padding: "3px 8px" }}
                        onClick={() => onAct(node, svc, "restart")}>{st("act.restart")}</button>
                  )}
                  <button className="btn ghost" style={{ padding: "3px 8px" }}
                    onClick={() => onLogs(node, svc)}><Icons.Log size={11}/> {st("logs.button")}</button>
                  {/* 单元状态、运行时长、PID 放进详情，不常驻版面。 */}
                  <button className="btn ghost" aria-label={st("expand")} style={{ padding: "3px 8px" }}
                    onClick={() => setExpanded(open ? null : svc.key)}>{open ? st("collapse") : st("details")}</button>
                </div></td>
              </tr>
              {open && (
                <tr>
                  <td colSpan={3} style={{ background: "var(--bg-0)" }}>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10, padding: "4px 2px" }}>
                      <Info label={st("col.unit")} value={svc.unit}/>
                      <Info label={st("col.boot")} value={bootText(svc)}/>
                      <Info label={st("col.unitStatus")} value={svc.expected === "ready"
                        ? st("kernelExit", { status: svcStatusText(svc.status) })
                        : svcStatusText(svc.status)}/>
                      <Info label={st("col.runtime")} value={sinceNow(svc.active_since)}/>
                      <Info label="PID" value={svc.main_pid > 0 ? String(svc.main_pid) : "—"}/>
                    </div>
                    {!svc.read_only && svc.installed !== false && svc.expected !== "stopped" && (
                      <div className="row" style={{ gap: 6, marginTop: 8 }}>
                        {svc.status !== "running" && (
                          <button className="btn" disabled={busy} style={{ padding: "3px 8px" }}
                            onClick={() => onAct(node, svc, "start")}>{st("startUnit")}</button>
                        )}
                        {svc.status === "running" && (
                          <button className="btn ghost danger" disabled={busy} style={{ padding: "3px 8px" }}
                            onClick={() => onAct(node, svc, "stop")}>{st("stopUnit")}</button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
      </>
      )}
    </div>
  );
}

// 表头已写服务名，格子里不再重复；副名（"· DHCP/TFTP/PXE"）进悬停。
function shortLabel(label) {
  return String(label || "").split(" · ")[0];
}

function serviceCapability(svc) {
  return textFromCode(`servers.svc.${svc?.key}`, {}, svc?.capability || shortLabel(svc?.label) || svc?.key || '');
}

function serviceLabel(svc) {
  return textFromCode(`servers.svcLabel.${svc?.key}`, {}, svc?.label || svc?.capability || '');
}

function serviceDetail(svc) {
  return textFromCode(svc?.detail_code, {}, svc?.detail || '');
}

// capabilityState 只给三种结论：本机在提供、由主机提供、异常。
function capabilityState(svc) {
  if (svc.ok === false) return { chip: "rose", text: st("abnormal") };
  if (svc.provided === false) return { chip: "", text: st("providedByActive") };
  // iSCSI 内核态就绪与 dnsmasq 进程在跑功能上相同，统一叫「运行中」。
  return { chip: "emerald", text: st("svcStatus.running") };
}

// oneshot 单元的开机自启无意义（内核模块由 modules-load.d 装载，导出按需创建），
// 显示「不需要」而不是让人误以为漏配的「已禁用」。
function bootText(svc) {
  if (!svc.installed) return "—";
  if (svc.expected === "ready") return st("bootUnneeded");
  return svc.enabled ? st("enabled") : st("disabled");
}

// localVerdict 把结论（上版面，与集群列表同一说法）和 systemd 实况（进悬停）分开。
// ok 缺席时（旧后端）按原状态着色。
function localVerdict(svc, meta) {
  const unitState = svcStatusText(svc.status);
  if (svc.ok === undefined) return { c: meta.c, dot: meta.dot, t: unitState, title: svc.unit };
  return {
    c: svc.ok ? "emerald" : "rose",
    dot: svc.ok ? "live" : "",
    t: stateText(svc),
    title: serviceDetail(svc) ? st("systemdDetail", { detail: serviceDetail(svc), status: unitState }) : st("systemdUnit", { status: unitState }),
  };
}

// stateText 给结论而不是 systemd 术语。
function stateText(s) {
  if (s.expected === "ready") return s.ok ? st("ready") : st("missing");
  if (s.expected === "stopped") return s.ok ? st("svcStatus.stopped") : st("shouldNotRun");
  if (s.ok) return st("svcStatus.running");
  return s.status === "not-installed" ? st("svcStatus.not-installed") : st("svcStatus.stopped");
}

function Info({ label, value }) {
  return (
    <div>
      <div className="lbl" style={{ marginBottom: 4 }}>{label}</div>
      <div className="mono ellip" style={{ fontSize: 14, fontWeight: 500 }}>{value}</div>
    </div>
  );
}

window.PageServers = PageServers;

export { PageServers };
