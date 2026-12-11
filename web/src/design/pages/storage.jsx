// 存储池管理页。后端不提供的指标（吞吐、L2ARC 命中率等）直接不显示，不编造。
import React from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n.js';
import { Icons } from '../icons.jsx';
import { useStore } from '../store.jsx';
import { Modal, useConfirm } from '../overlay.jsx';
import { Field, Select, TableState, StatCard, SegFilter } from '../primitives.jsx';
import { api } from '../../lib/api.js';
import { useResource, useMutation } from '../../lib/hooks.js';
import { fmtCap } from '../../lib/format.js';
import { textFromCode } from '../../lib/text.js';
import { PoolVolumes } from './storage-volumes.jsx';
const { useState, useEffect } = React;

function st(key, opts) {
  return i18n.t(`storage.${key}`, opts);
}

function raidzLimitNote(pool) {
  if (pool.RaidzExpandable) return st("raidzNoRemove") + st("raidzCanExpand");
  const note = textFromCode(pool.RaidzExpandCode, pool.RaidzExpandArgs, pool.RaidzExpandNote);
  return st("raidzNoRemove") + (note ? st("sentenceStop") + note : "");
}

function roleLabel(role) {
  return i18n.exists(`storage.role.${role}`) ? st(`role.${role}`) : (role || "");
}

function opLabel(op) {
  return i18n.exists(`storage.op.${op}`) ? st(`op.${op}`) : (op || "");
}

// 池的用途：数据池存放全部镜像、配置和客户机克隆；备份池是本地备份的目标；
// 两者都不是的池等待在备份设置里指定。
function poolRole(role) {
  if (role !== "data" && role !== "backup") return null;
  return { cls: role === "data" ? "cyan" : "violet", text: st(`poolRole.${role}`), hint: st(`poolRole.${role}Hint`) };
}
const roleRank = (p) => (p.Role === "data" ? 0 : p.Role === "backup" ? 1 : 2);

// 布局建池后无法更改（除非重建），所以每个选项在选之前就说明代价。
function layoutMeta(id) {
  if (!i18n.exists(`storage.layout.${id}`)) return null;
  return { label: st(`layout.${id}`), desc: st(`layout.${id}Desc`) };
}
const LAYOUT_ORDER = ["mirror", "stripe", "raidz1", "raidz2", "raidz3"];
const RAIDZ_PARITY = { raidz1: 1, raidz2: 2, raidz3: 3 };

// 提交前按 zpool 的命名规则检查：字母开头，之后只能是字母、数字、_ - . :；
// 不能是 vdev 关键字（如 mirrors 会被 ZFS 以 name is reserved 拒绝），也不能是 c<数字> 形式的设备名。
function poolNameProblem(name) {
  if (!/^[A-Za-z]/.test(name)) return st("nameStart");
  if (!/^[A-Za-z0-9_.:-]+$/.test(name)) return st("nameChars");
  const lower = name.toLowerCase();
  if (/^(mirror|raidz|draid|spare)/.test(lower) || lower === "log") return st("nameReserved", { name });
  if (/^c[0-9]/.test(lower)) return st("nameDevice", { name });
  return "";
}

// layoutLabel 给出表格和详情里的布局说法：「镜像（RAID1）×3」「raidz2」「条带」。读到池后组数取自池本身。
// 本产品的「镜像」指系统镜像，磁盘镜像都带上 RAID1，免得混淆。
function layoutLabel(pool) {
  const layout = pool.Layout || "stripe";
  if (layout === "mirror") {
    const groups = (pool.Groups || []).filter(g => g.Role === "data" && g.Kind === "mirror").length;
    return groups ? st("layout.mirrorGroups", { n: groups }) : st("layout.mirrorWays", { width: pool.GroupWidth || 2 });
  }
  return layoutMeta(layout)?.label || layout;
}

// poolPlan 按后端的规则校验所选磁盘与布局，写明还差几块，并预估容量
//（镜像：按选择顺序每组最小盘之和；raidz：数据盘数 × 最小盘 × 0.9，扣除填充与预留）。
// 只是预估，建成后以池上报的 used + available 为准。
function poolPlan(layout, width, disks) {
  const n = disks.length;
  if (!n) return { ok: false, message: "" };
  const sizes = disks.map(d => Number(d.Size || 0));
  const min = (arr) => arr.reduce((m, v) => (m == null || v < m ? v : m), null) || 0;
  if (layout === "stripe") {
    return { ok: true, message: st("planStripe", { n, size: fmtCap(sizes.reduce((a, b) => a + b, 0)) }) };
  }
  if (layout === "mirror") {
    if (n < width || n % width !== 0) {
      return { ok: false, message: st("planMirrorNeed", { width, more: width - (n % width), n }) };
    }
    let total = 0;
    for (let i = 0; i < n; i += width) total += min(sizes.slice(i, i + width));
    return { ok: true, message: st("planMirrorOk", { groups: n / width, size: fmtCap(total), bad: width - 1 }) };
  }
  const parity = RAIDZ_PARITY[layout] || 0;
  const need = parity + 2;
  if (n < need) return { ok: false, message: st("planRaidzNeed", { layout, need, more: need - n, n }) };
  return { ok: true, message: st("planRaidzOk", { layout, size: fmtCap((n - parity) * min(sizes) * 0.9), parity }) };
}

function healthMeta(h) {
  const up = String(h || "").toUpperCase();
  if (up === "ONLINE") return { cls: "emerald", dot: "live", text: st("health.online") };
  if (up === "DEGRADED") return { cls: "amber", dot: "warn", text: st("health.degraded") };
  if (up === "AVAIL") return { cls: "emerald", dot: "live", text: st("health.avail") }; // 热备盘，待命
  if (up === "INUSE") return { cls: "amber", dot: "warn", text: st("health.inuse") }; // 热备盘，正在顶替故障盘
  if (up === "" || up === "PENDING") return { cls: "", dot: "cyan", text: st("health.pending") };
  if (up === "MISSING") return { cls: "rose", dot: "err", text: st("health.missing"), title: st("health.missingTitle") };
  // 其余都是故障；ZFS 原词留在悬停里，便于搜索。
  if (up === "FAULTED") return { cls: "rose", dot: "err", text: st("health.faulted"), title: h };
  if (up === "OFFLINE") return { cls: "rose", dot: "err", text: st("health.offline"), title: h };
  if (up === "UNAVAIL") return { cls: "rose", dot: "err", text: st("health.unavail"), title: h };
  if (up === "REMOVED") return { cls: "rose", dot: "err", text: st("health.removed"), title: h };
  if (up === "SUSPENDED") return { cls: "rose", dot: "err", text: st("health.suspended"), title: h };
  return { cls: "rose", dot: "err", text: h };
}

// 节点回答「没有这个池」：只剩这条记录。
const isMissing = (p) => String(p?.Health || "").toUpperCase() === "MISSING";

// 按角色取池的磁盘，优先用带状态的 DiskItems，没有状态时退回扁平路径数组。
function disksByRole(pool, role, fallbackKey) {
  const items = (pool.DiskItems || []).filter(d => d.Role === role);
  if (items.length) return items;
  return (pool[fallbackKey] || []).map(path => ({ Path: path, Role: role, Status: "" }));
}

// 池的写操作必须在盘所在的节点上执行；本机的池仍走本地调用，别的节点的池按名字路由过去。
// 返回的对象与 api 同形，调用点不用改写法。
function poolWriter(node) {
  if (!node) return api;
  const at = (suffix) => (id, body) => api.clusterPoolAction(node, id, suffix, body);
  return {
    ...api,
    deletePool: (id) => api.clusterDestroyPool(node, id),
    addPoolDisk: at("/disks"),
    removePoolDisk: at("/disks/remove"),
    replacePoolDisk: at("/disks/replace"),
    mirrorUpgradePool: at("/mirror-upgrade"),
    addSpecial: at("/special"),
    removeSpecial: at("/special/remove"),
    addSpare: at("/spares"),
    removeSpare: at("/spares/remove"),
    addReadCache: at("/read-cache"),
    removeReadCache: at("/read-cache/remove"),
    addWriteCache: at("/write-cache"),
    removeWriteCache: at("/write-cache/remove"),
    flushWriteCache: (id) => api.clusterPoolAction(node, id, "/write-cache/flush"),
  };
}

function PageStorage() {
  const { t } = useTranslation();
  const store = useStore();
  const conf = useConfirm();
  const [tab, setTab] = useState("pools"); // pools | detail
  const [selectedId, setSelectedId] = useState(null);
  const [filterHealth, setFilterHealth] = useState("all");
  const [filterRole, setFilterRole] = useState("all");
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState({ name: "", disks: [], layout: "mirror", group_width: 2 });

  // 各请求独立结算：磁盘探测失败（如 lsblk 不可用）不能让池列表变空，反之亦然。
  const { data, loading, error, reload: load } = useResource(async () => {
    const [pr, dr, nr, cr] = await Promise.allSettled([
      api.listPools(), api.listDisks(), api.listClusterNodes(), api.listClusterPools(),
    ]);
    if (pr.status === "rejected") throw pr.reason;
    return {
      localPools: (pr.value && pr.value.items) || [],
      disks: dr.status === "fulfilled" ? (dr.value && dr.value.items) || [] : [],
      nodes: nr.status === "fulfilled" ? (nr.value && nr.value.items) || [] : [],
      cluster: cr.status === "fulfilled" ? cr.value : null,
    };
  }, []);
  const localPools = (data && data.localPools) || [];
  const disks = (data && data.disks) || [];
  const nodes = (data && data.nodes) || [];
  const cluster = (data && data.cluster) || null;
  const clustered = nodes.length > 1;
  // 池记录会复制，本地列表包含各节点的池，但只有本机的有容量数字；
  // 其余节点的容量和健康只能取自按节点汇总的结果。
  const nodeOf = (id) => nodes.find(n => n.id === id) || null;
  const selfNodeID = ((cluster && cluster.nodes) || []).find(n => n.is_self)?.node_id || "";
  const nodeLabel = (id) => (nodeOf(id)?.ip) || id || "—";
  const pools = clustered && cluster
    ? (cluster.nodes || []).flatMap(n => (n.pools || []).map(p => ({ ...p, ServerID: p.ServerID || n.node_id, __node: n })))
    : localPools;
  // 没有应答的节点要单独点出，不能直接略去：少一行读起来像「那台没有存储」。
  const unreachableNodes = clustered && cluster ? (cluster.nodes || []).filter(n => !n.reachable) : [];
  // 本机的池返回 null，走本地调用。
  const remoteNodeOf = (p) => (clustered && p && p.__node && !p.__node.is_self ? p.__node.node_id : null);
  const { busy, run } = useMutation(store.toast);

  const selected = pools.find(p => p.ID === selectedId) || null;

  const filtered = pools.filter(p => {
    if (filterRole !== "all" && p.Role !== filterRole) return false;
    if (filterHealth === "all") return true;
    const up = String(p.Health || "").toUpperCase();
    if (filterHealth === "online") return up === "ONLINE";
    if (filterHealth === "abnormal") return up !== "ONLINE" && up !== "PENDING" && up !== "";
    return true;
  }).sort((a, b) => roleRank(a) - roleRank(b)); // 数据池在前；同类保持接口给的节点顺序

  const totalCap = clustered && cluster ? Number(cluster.total_capacity || 0) : pools.reduce((s, p) => s + Number(p.Capacity || 0), 0);
  const totalUsed = clustered && cluster ? Number(cluster.total_used || 0) : pools.reduce((s, p) => s + Number(p.Used || 0), 0);
  const onlineN = pools.filter(p => String(p.Health).toUpperCase() === "ONLINE").length;
  // 每台最多两个池（数据 + 备份）。只有所有已列出节点都满了才锁按钮；
  // 部分节点满的情况交给后端拒绝。
  const poolsByServer = pools.reduce((m, p) => { const k = p.ServerID || ""; m[k] = (m[k] || 0) + 1; return m; }, {});
  const atPoolLimit = pools.length > 0 && Object.values(poolsByServer).every(n => n >= 2);
  const present = pools.filter(p => !isMissing(p));
  const dataDiskN = present.reduce((s, p) => s + ((p.Disks || []).length), 0);
  const rcN = present.reduce((s, p) => s + ((p.ReadCacheDisks || []).length), 0);
  const wcN = present.reduce((s, p) => s + ((p.WriteCacheDisks || []).length), 0);
  const usePct = totalCap ? Math.round(totalUsed / totalCap * 100) : 0;

  const openCreate = () => { setForm({ name: "", disks: [], layout: "mirror", group_width: 2, node: "", role: "" }); setModal("create"); };

  // 每台一个数据池、一个备份池：按所选节点已有的，算出还能建哪种
  const createNodeID = form.node || selfNodeID;
  const nodePools = clustered ? pools.filter(p => (p.ServerID || "") === createNodeID) : pools;
  const hasData = nodePools.find(p => p.Role === "data");
  const hasBackup = nodePools.find(p => p.Role !== "data");
  const roleChoices = [
    !hasData && { value: "data", label: poolRole("data").text },
    !hasBackup && { value: "backup", label: poolRole("backup").text },
  ].filter(Boolean);
  const createRole = roleChoices.length === 1 ? roleChoices[0].value
    : roleChoices.some(o => o.value === form.role) ? form.role : "";
  const roleHint = hasData && hasBackup ? st("roleHintBoth", { data: hasData.Name, backup: hasBackup.Name })
    : hasData ? st("roleHintData", { name: hasData.Name })
    : hasBackup ? st("roleHintBackup", { name: hasBackup.Name })
    : st("roleHintNone");

  const pickedDisks = form.disks.map(path => disks.find(d => d.Path === path) || { Path: path, Size: 0 });
  const groupWidth = form.layout === "mirror" ? (form.group_width || 2) : 1;
  const plan = poolPlan(form.layout, groupWidth, pickedDisks);

  const doCreate = async () => {
    const name = form.name.trim();
    if (!createRole) { store.toast(st("pickRole"), "err"); return; }
    if (!name) { store.toast(st("pickName"), "err"); return; }
    if (/\s/.test(name)) { store.toast(st("nameSpace"), "err"); return; }
    const nameProblem = poolNameProblem(name);
    if (nameProblem) { store.toast(nameProblem, "err"); return; }
    if (!form.disks.length) { store.toast(st("pickDisk"), "err"); return; }
    if (!plan.ok) { store.toast(plan.message, "err"); return; }
    const body = { name, disks: form.disks, layout: form.layout, group_width: groupWidth, role: createRole };
    const target = clustered && form.node && form.node !== selfNodeID ? form.node : "";
    // 最后确认一次：条带没有冗余；建在别的机器上不容易察觉。
    const stripe = form.layout === "stripe";
    if (stripe || target) {
      const where = target ? st("createWhere", { where: nodeLabel(target), name, disks: form.disks.join("、") }) : "";
      const risk = stripe ? st("createRisk", { name }) : "";
      const sure = await conf.ask({
        title: stripe ? st("stripeTitle") : st("remoteTitle"),
        message: [where, risk].filter(Boolean).join("\n"),
        danger: stripe, confirmText: stripe ? st("createAnyway") : st("create"),
      });
      if (!sure) return;
    }
    const ok = await run(
      () => (target ? api.clusterCreatePool(target, body) : api.createPool(body)),
      (target ? st("submittedRemote", { name, where: nodeLabel(target) }) : st("submittedLocal", { name }))
        + (createRole === "data" ? st("dataRestart") : ""),
      { reload: load, errMsg: st("createFailed") });
    if (ok) setModal(null);
  };

  const doDestroy = async (pool) => {
    const node = remoteNodeOf(pool);
    const where = node ? nodeLabel(node) : "";
    // 集群里池名不唯一（几台都叫 tank），确认时输入的是目标节点地址而不是池名。
    const ok = isMissing(pool) ? await conf.ask({
      title: st("deleteRecordTitle"),
      message: st("deleteRecord", { where: where || st("localMachine"), name: pool.Name }),
      confirmText: st("delete"),
    }) : await conf.ask({
      title: st("destroyTitle"),
      message: node
        ? st("destroyRemote", { where, name: pool.Name })
        : st("destroyLocal", { name: pool.Name }),
      danger: true, confirmText: st("destroy"), typeToConfirm: node ? where : pool.Name,
    });
    if (!ok) return;
    if (await run(() => poolWriter(node).deletePool(pool.ID), st("destroySubmitted", { name: pool.Name }), { reload: load, errMsg: st("destroyFailed") })) {
      setSelectedId(null);
      setTab("pools");
    }
  };

  // 建池要列目标节点自己的盘：本机的 /dev/sdb 在那台上可能是系统盘、不存在或已属于别的池。
  const createNode = (form && form.node) || "";
  const { data: nodeDiskData, loading: nodeDisksLoading } = useResource(
    async () => (clustered && createNode ? api.listClusterDisks(createNode) : null),
    [clustered, createNode],
  );
  const createDisks = clustered && createNode
    ? ((nodeDiskData && nodeDiskData.items) || [])
    : disks;
  // 读不到的节点的池容量无从得知，总量不完整；这条注解跟在总量数字后面，不单开横幅。
  const missing = unreachableNodes.length;
  const partial = missing ? st("partial", { n: missing }) : "";
  // 别的节点的池，加盘、换盘、加缓存都发往那台，选盘也要列那台自己的盘。
  const detailNode = remoteNodeOf(selected);
  const { data: detailDiskData, reload: reloadDetailDisks } = useResource(
    async () => (detailNode ? api.listClusterDisks(detailNode) : null),
    [detailNode],
  );
  const detailDisks = detailNode ? ((detailDiskData && detailDiskData.items) || []) : disks;
  const freeDisks = detailDisks.filter(d => !d.InUse);
  const onDetailChanged = () => { if (detailNode) reloadDetailDisks(); return load(); };
  const createFreeDisks = createDisks.filter(d => !d.InUse);

  const openPool = (p) => { setSelectedId(p.ID); setTab("detail"); };
  const tabKey = (next) => (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setTab(next); } };

  return (
    <div className="fade-in" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="tabs" style={{ marginBottom: 0 }}>
        <div role="button" tabIndex={0} className={`tab ${tab === "pools" ? "active" : ""}`} onClick={() => setTab("pools")} onKeyDown={tabKey("pools")}>
          {st("tabPools")}<span className="count">{pools.length}</span>
        </div>
        <div role="button" tabIndex={0} className={`tab ${tab === "detail" ? "active" : ""}`} onClick={() => setTab("detail")} onKeyDown={tabKey("detail")}>{st("tabDetail")}</div>
      </div>

      {tab === "detail" && !selected && (
        <div className="card" style={{ padding: 36, textAlign: "center", fontSize: 13, color: "var(--fg-mute)" }}>
          {st("pickPoolFirst")}
          <button className="btn ghost" style={{ marginLeft: 8, padding: "3px 8px" }} onClick={() => setTab("pools")}>{st("goSelect")}</button>
        </div>
      )}

      {tab === "detail" && selected && (
        <PoolVolumes key={selected.ID} pool={selected} node={selected.__node?.node_id || ""}
          nodes={clustered ? (cluster?.nodes || []) : []}
          serverLabel={clustered ? nodeLabel(selected.ServerID) : (selected.ServerID || "—")}
          missing={isMissing(selected)}
          roleChip={poolRole(selected.Role) ? <span className={`chip ${poolRole(selected.Role).cls}`}>{poolRole(selected.Role).text}</span> : <span className="chip">{st("unspecified")}</span>}
          statusChip={String(selected.Health).toUpperCase() !== "ONLINE" ? <span className={`chip ${healthMeta(selected.Health).cls}`}>{healthMeta(selected.Health).text}</span> : null}
          disksPanel={<PoolDisks pool={selected} freeDisks={freeDisks} onChanged={onDetailChanged}
            onDestroy={() => doDestroy(selected)} remoteNode={detailNode}/>}/>
      )}

      {tab === "pools" && <>
      {/* 汇总统计，全部由池数据算出 */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
        <StatCard label={st("tabPools")} value={pools.length} unit={st("unitPool")} accent="cyan"
          sub={clustered
            ? `${st("subCluster", { online: onlineN, nodes: nodes.length })}${missing ? st("subUnread", { n: missing }) : ""}`
            : st("subOnline", { online: onlineN })}/>
        <StatCard label={st("totalCapacity")} value={fmtCap(totalCap).split(" ")[0]} unit={fmtCap(totalCap).split(" ")[1] || ""} accent="violet"
          sub={`${st("dataDisks", { n: dataDiskN })}${partial}`}/>
        <StatCard label={st("used")} value={fmtCap(totalUsed).split(" ")[0]} unit={fmtCap(totalUsed).split(" ")[1] || ""} accent="amber"
          sub={`${st("usedSub", { free: fmtCap(totalCap - totalUsed), pct: usePct })}${partial}`} pct={usePct}/>
        <StatCard label={st("cacheDisks")} value={rcN + wcN} unit={st("unitDisk")} accent="emerald" sub={st("cacheSub", { read: rcN, write: wcN })}/>
      </div>

      {/* 筛选栏 */}
      <div className="card" style={{ padding: "10px 14px", display: "flex", alignItems: "center", gap: 12 }}>
        <span className="lbl">{st("status")}</span>
        <Select value={filterHealth} onChange={setFilterHealth} aria-label={st("filterStatus")} options={[
          { value: "all", label: st("all") },
          { value: "online", label: st("health.online") },
          { value: "abnormal", label: st("abnormal") },
        ]} style={{ width: "auto", minWidth: 120 }}/>
        <span className="lbl">{st("type")}</span>
        <Select value={filterRole} onChange={setFilterRole} aria-label={st("filterType")} options={[
          { value: "all", label: st("all") },
          { value: "data", label: st("poolRole.data") },
          { value: "backup", label: st("poolRole.backup") },
        ]} style={{ width: "auto", minWidth: 120 }}/>
        <div style={{ flex: 1 }}/>
        <button className="btn ghost icon" onClick={() => load()} title={st("refresh")} aria-label={st("refresh")}><Icons.Refresh size={13}/></button>
        {atPoolLimit && <span className="hint">{st("poolLimitHint")}</span>}
        <button className="btn primary" onClick={openCreate} disabled={atPoolLimit}
          title={atPoolLimit ? st("poolLimitTitle") : undefined}>
          <Icons.Plus size={12}/> {st("createPool")}
        </button>
      </div>

      {/* 池列表 */}
      <div className="card" style={{ padding: 0 }}>
        <table className="t">
          <thead><tr>
            <th>{st("colName")}</th><th>{st("colServer")}</th><th>{st("colLayout")}</th><th>{st("colCapacity")}</th><th>{st("colData")}</th>
            <th>{st("colCache")}</th><th>{st("status")}</th><th className="t-actions"></th>
          </tr></thead>
          <tbody>
            {filtered.map((p) => {
              const cap = Number(p.Capacity || 0), used = Number(p.Used || 0);
              const pct = cap ? Math.round(used / cap * 100) : 0;
              const hm = healthMeta(p.Health);
              return (
                <tr key={p.ID} style={{ cursor: "pointer" }} onClick={() => openPool(p)}>
                  <td><div className="row"><Icons.Database size={14} style={{ color: "var(--cyan)" }}/><span className="mono" style={{ fontWeight: 600 }}>{p.Name}</span>{(() => {
                    const role = poolRole(p.Role);
                    return role
                      ? <span className={`chip ${role.cls}`} title={role.hint}>{role.text}</span>
                      : <span className="chip" title={st("unspecifiedHint")}>{st("unspecified")}</span>;
                  })()}</div></td>
                  {/* 节点 ID 是 machine-id 的哈希，运维认不出；显示 IP。 */}
                  <td className="muted mono">{clustered ? nodeLabel(p.ServerID) : (p.ServerID || "—")}</td>
                  <td><span className={`chip ${(p.Layout || "stripe") === "stripe" ? "" : "cyan"}`}>{layoutLabel(p)}</span></td>
                  <td style={{ minWidth: 250 }}>
                    {isMissing(p) ? <span className="muted">{st("missingHere")}</span> : <div className="row" style={{ gap: 8 }}>
                      {/* 限制最大宽度：自动表格布局会把窄列让出的空间都给这一列，不限宽时条会拉到约 450px。 */}
                      <div className={`bar ${pct > 85 ? "rose" : pct > 70 ? "amber" : ""}`} style={{ flex: 1, minWidth: 60, maxWidth: 180 }}><span style={{ width: `${pct}%` }}/></div>
                      {/* 按内容定宽且不换行，条占剩余空间。可用量单独写出：ZFS 按它判定 `out of space`。 */}
                      <span className="mono" style={{ fontSize: 12, whiteSpace: "nowrap", flexShrink: 0 }}>{st("usedFree", { used: fmtCap(used), free: fmtCap(cap - used) })}</span>
                    </div>}
                  </td>
                  <td className="mono">{isMissing(p) ? "—" : (p.Disks || []).length}</td>
                  <td className="mono" style={{ fontSize: 12 }}>
                    <span style={{ color: "var(--emerald)" }}>{(p.ReadCacheDisks || []).length}</span> / <span style={{ color: "var(--violet)" }}>{(p.WriteCacheDisks || []).length}</span>
                  </td>
                  <td>
                    <span className={`chip ${hm.cls}`}>{hm.dot && <span className={`dot ${hm.dot}`}/>}{hm.text}</span>
                    {p.Operation && <span className="mono meta" style={{ marginLeft: 6 }}>{opLabel(p.Operation)} {p.Progress}</span>}
                  </td>
                  <td className="t-actions"><div><button className="btn ghost icon" title={st("viewDetail")} aria-label={st("viewNamed", { name: p.Name })}><Icons.Chevron size={12}/></button></div></td>
                </tr>
              );
            })}
            <TableState colSpan={8} loading={loading} error={error} empty={!filtered.length} hint={pools.length ? st("noMatch") : st("noneYet")}/>
          </tbody>
        </table>
      </div>

      </>}

      <Modal open={modal === "create"} onClose={() => !busy && setModal(null)} title={st("createPool")} size="md"
        footer={<><button className="btn" disabled={busy} onClick={() => setModal(null)}>{t("common.cancel")}</button>
          <button className="btn primary" disabled={busy || !createRole || (form.disks.length > 0 && !plan.ok)} onClick={doCreate}>{busy ? st("creating") : st("create")}</button></>}>
        {clustered && (
          <Field label={st("whereLabel")} required hint={st("whereHint")}>
            <Select value={form.node || selfNodeID} aria-label={st("whereLabel")}
              onChange={v => setForm({ ...form, node: v, disks: [] })}
              options={nodes.map(n => ({
                value: n.id,
                label: `${n.ip}${n.ha_state === "active" ? st("activeHost") : ""}${n.online ? "" : st("offlineNode")}`,
              }))} style={{ width: "100%" }}/>
          </Field>
        )}
        <Field label={st("poolType")} required hint={roleHint}>
          <Select value={createRole} aria-label={st("poolType")} disabled={!roleChoices.length}
            onChange={v => setForm({ ...form, role: v })}
            options={!roleChoices.length ? [{ value: "", label: st("cannotCreate") }]
              : roleChoices.length > 1 ? [{ value: "", label: st("pleaseChoose") }, ...roleChoices] : roleChoices}/>
        </Field>
        <Field label={st("poolName")} required hint={st("poolNameHint")}>
          <input className="input mono" style={{ width: "100%" }} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="tank2"/>
        </Field>
        <Field label={st("colLayout")} required hint={layoutMeta(form.layout).desc}>
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
            <SegFilter value={form.layout} onChange={v => setForm({ ...form, layout: v })}
              options={LAYOUT_ORDER.map(id => ({ id, label: layoutMeta(id).label }))}/>
            {form.layout === "mirror" && (
              <div className="row" style={{ gap: 6 }}>
                <span className="lbl">{st("perGroup")}</span>
                <Select value={String(form.group_width || 2)} onChange={v => setForm({ ...form, group_width: Number(v) })}
                  options={[{ value: "2", label: st("ways2") }, { value: "3", label: st("ways3") }]} style={{ width: 80 }}/>
              </div>
            )}
          </div>
        </Field>
        <Field label={st("pickDisks", { n: form.disks.length })} required
          hint={plan.message ? <span className={plan.ok ? "mono" : ""} style={{ color: plan.ok ? "var(--fg-mute)" : "var(--amber)" }}>{plan.message}</span> : st("diskOrderHint")}>
          <DiskPicker disks={createDisks} selected={form.disks} onToggle={(path, on) => {
            const set = new Set(form.disks);
            on ? set.add(path) : set.delete(path);
            setForm({ ...form, disks: [...set] });
          }}/>
        </Field>
        <div style={{ background: "var(--amber-soft)", border: "1px solid oklch(0.55 0.10 80 / 0.3)", borderRadius: 6, padding: "10px 12px", fontSize: 12, color: "var(--amber)", display: "flex", alignItems: "center", gap: 8 }}>
          <Icons.Shield size={14} style={{ flexShrink: 0 }}/> {st("formatWarn")}
        </div>
      </Modal>
      {conf.node}
    </div>
  );
}

// DiskPicker 列出物理磁盘，已占用的禁选。
function DiskPicker({ disks, selected, onToggle }) {
  useTranslation();
  if (!disks.length) {
    return <div style={{ background: "var(--bg-0)", border: "1px solid var(--line)", borderRadius: 6, padding: 14, fontSize: 12, color: "var(--fg-faint)", textAlign: "center" }}>{st("noDisks")}</div>;
  }
  return (
    <div style={{ background: "var(--bg-0)", borderRadius: 6, border: "1px solid var(--line)", padding: 10, display: "flex", flexDirection: "column", gap: 6, maxHeight: 220, overflowY: "auto" }}>
      {disks.map(d => {
        const checked = selected.includes(d.Path);
        const disabled = d.InUse;
        return (
          <label key={d.Path} style={{ display: "flex", alignItems: "center", gap: 10, padding: "5px 6px", borderRadius: 4, cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.45 : 1 }}>
            <input type="checkbox" disabled={disabled} checked={!!checked} onChange={e => onToggle(d.Path, e.target.checked)}/>
            <span className="mono" style={{ fontSize: 12, fontWeight: 600 }}>{d.Path}</span>
            {d.Type && <span className="chip">{d.Type}</span>}
            <span className="mono muted meta">{fmtCap(d.Size)}</span>
            {d.Model && <span className="muted meta ellip" style={{ maxWidth: 140 }}>{d.Model}</span>}
            <span style={{ marginLeft: "auto", fontSize: 12, color: disabled ? "var(--amber)" : "var(--emerald)" }}>{disabled ? st("inUse", { extra: d.UsedBy ? st("inUseBy", { by: d.UsedBy }) : "" }) : st("free")}</span>
          </label>
        );
      })}
    </div>
  );
}

// DiskPickModal 为加盘、加缓存挑空闲盘。validate(picked) 返回 { ok, message }，
// 所选不符合池布局时（镜像须整组、raidz 须整组、镜像附加须恰好一块）禁用确认按钮。
function DiskPickModal({ open, title, freeDisks, busy, onClose, onConfirm, validate, hint }) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState([]);
  useEffect(() => { if (open) setPicked([]); }, [open]);
  const check = picked.length && validate ? validate(picked) : { ok: picked.length > 0, message: "" };
  return (
    <Modal open={open} onClose={() => !busy && onClose()} title={title} size="md"
      footer={<><button className="btn" disabled={busy} onClick={onClose}>{t("common.cancel")}</button>
        <button className="btn primary" disabled={busy || !picked.length || !check.ok} onClick={() => onConfirm(picked)}>{busy ? st("submitting") : t("common.confirm")}</button></>}>
      {hint && <div className="hint" style={{ marginBottom: 8 }}>{hint}</div>}
      <DiskPicker disks={freeDisks} selected={picked} onToggle={(path, on) => {
        setPicked(prev => on ? [...new Set([...prev, path])] : prev.filter(p => p !== path));
      }}/>
      {check.message && <div className={`hint${check.ok ? " mono" : ""}`} style={{ marginTop: 6, color: check.ok ? "var(--fg-mute)" : "var(--amber)" }}>{check.message}</div>}
    </Modal>
  );
}

// 存储池详情的「磁盘与缓存」：成员磁盘、元数据盘、热备盘和读写缓存。
function PoolDisks({ pool, freeDisks, onChanged, onDestroy, remoteNode = null }) {
  const { t } = useTranslation();
  // 这一屏的写操作都发往池所在的节点。
  const api = poolWriter(remoteNode);
  const store = useStore();
  const conf = useConfirm();
  const [picker, setPicker] = useState(null); // "data" | "read" | "write" | "special" | "spare" | { attach: "/dev/sdX" } | { replace: "/dev/sdX" } | { expand: "raidz2-0" }
  const [upgrade, setUpgrade] = useState(null); // 升级 RAID1 向导打开期间为 { [dataDiskPath]: freeDiskPath }
  const { busy, run: runMut } = useMutation(store.toast);
  const run = (fn, okMsg) => runMut(fn, okMsg, { reload: onChanged });

  const hm = healthMeta(pool.Health);
  const missing = isMissing(pool);
  const dataDisks = disksByRole(pool, "data", "Disks");
  const readCache = disksByRole(pool, "read_cache", "ReadCacheDisks");
  const writeCache = disksByRole(pool, "write_cache", "WriteCacheDisks");
  // vdev 树取自池本身。有数据组时按组渲染；条带的「组」就是单盘，保持扁平。
  const groups = pool.Groups || [];
  const dataGroups = groups.filter(g => g.Role === "data");
  const specialGroups = groups.filter(g => g.Role === "special");
  const spareDisks = groups.filter(g => g.Role === "spare").flatMap(g => g.Disks || []);

  const layout = pool.Layout || "stripe";
  const width = pool.GroupWidth || 1;
  const parity = RAIDZ_PARITY[layout] || 0;
  // 按后端的规则校验「加数据盘」在当前布局下是否成立。
  const validateExpand = (picked) => {
    const n = picked.length;
    if (layout === "mirror") {
      if (n < width || n % width !== 0) return { ok: false, message: st("expandMirrorNeed", { width, more: width - (n % width), n }) };
      return { ok: true, message: st("expandMirrorOk", { groups: n / width }) };
    }
    if (parity) {
      if (n !== width) return { ok: false, message: n < width ? st("expandRaidzNeed", { layout, width, more: width - n, n }) : st("expandRaidzExtra", { layout, width, extra: n - width }) };
      return { ok: true, message: st("expandRaidzOk", { layout }) };
    }
    return { ok: true, message: st("expandStripe", { n }) };
  };
  const validateAttach = (picked) => picked.length === 1
    ? { ok: true, message: st("attachOk", { disk: picked[0], target: picker?.attach }) }
    : { ok: false, message: st("attachBad") };
  const validateReplace = (picked) => picked.length === 1
    ? { ok: true, message: st("replaceOk", { disk: picked[0], target: picker?.replace }) }
    : { ok: false, message: st("replaceBad") };
  const attaching = picker && typeof picker === "object" && picker.attach;
  const replacing = picker && typeof picker === "object" && picker.replace;
  const expanding = picker && typeof picker === "object" && picker.expand;
  const validateSpecial = (picked) => picked.length === 2 || picked.length === 3
    ? { ok: true, message: st("specialOk", { n: picked.length }) }
    : { ok: false, message: st("specialBad", { n: picked.length }) };
  const validateRaidzExpand = (picked) => picked.length === 1
    ? { ok: true, message: st("raidzExpandOk", { disk: picked[0], target: picker?.expand }) }
    : { ok: false, message: st("raidzExpandBad") };

  const addFor = async (paths) => {
    const kind = picker;
    setPicker(null);
    if (attaching) await run(() => api.addPoolDisk(pool.ID, { disks: paths, mode: "attach", target: kind.attach }), st("taskAttach", { path: kind.attach }));
    else if (expanding) await run(() => api.addPoolDisk(pool.ID, { disks: paths, mode: "attach", target: kind.expand }), st("taskExpand", { name: kind.expand }));
    else if (replacing) await run(() => api.replacePoolDisk(pool.ID, { old_disk: kind.replace, new_disk: paths[0] }), st("taskReplace", { disk: paths[0], old: kind.replace }));
    else if (kind === "special") await run(() => api.addSpecial(pool.ID, { disks: paths }), st("taskSpecial"));
    else if (kind === "spare") await run(() => api.addSpare(pool.ID, { disks: paths }), st("taskSpare"));
    else if (kind === "data") await run(() => api.addPoolDisk(pool.ID, { disks: paths }), st("taskData"));
    else if (kind === "read") await run(() => api.addReadCache(pool.ID, { disks: paths }), st("taskRead"));
    else if (kind === "write") await run(() => api.addWriteCache(pool.ID, { disks: paths }), st("taskWrite"));
  };

  // 移除方式取决于池的结构：镜像成员是 detach（组变窄，不复制数据）；
  // 条带成员或整组是 remove，先把数据迁走。
  const removeDataDisk = async (path) => {
    const group = dataGroups.find(g => g.Kind === "mirror" && (g.Disks || []).some(d => d.Path === path));
    if (group) {
      const left = (group.Disks || []).length - 1;
      const ok = await conf.ask({
        title: st("detachTitle"),
        message: st("detachMessage", { path, group: group.Name, left, suffix: left === 1 ? st("noRedundancy") : "" }),
        danger: true, confirmText: st("detach"),
      });
      if (ok) await run(() => api.removePoolDisk(pool.ID, { disk: path }), st("detachSubmitted"));
      return;
    }
    const ok = await conf.ask({ title: st("removeDiskTitle"), message: st("removeDiskMessage", { pool: pool.Name, path }), danger: true });
    if (ok) await run(() => api.removePoolDisk(pool.ID, { disk: path }), st("removeDiskSubmitted"));
  };
  // 每块数据盘都配好空闲盘才能开始：只镜像一半的池，风险上仍等同条带。
  const upgradePairs = dataDisks.map(d => ({ target: d.Path, disk: (upgrade || {})[d.Path] || "" }));
  const upgradePlan = (() => {
    if (!upgrade) return { ok: false, message: "" };
    const missing = upgradePairs.filter(p => !p.disk).length;
    if (freeDisks.length < dataDisks.length) return { ok: false, message: st("upgradeShort", { need: dataDisks.length, have: freeDisks.length }) };
    if (missing) return { ok: false, message: st("upgradeMissing", { n: missing }) };
    return { ok: true, message: st("upgradeOk", { n: upgradePairs.length }) };
  })();
  const doUpgrade = async () => {
    if (!upgradePlan.ok) return;
    const ok = await run(() => api.mirrorUpgradePool(pool.ID, { pairs: upgradePairs }), st("upgradeSubmitted", { n: upgradePairs.length }));
    if (ok) setUpgrade(null);
  };
  const removeSpecialGroup = async (group) => {
    const ok = await conf.ask({
      title: st("removeSpecialTitle"),
      message: st("removeSpecialMessage", { name: group.Name, disks: (group.Disks || []).map(d => d.Path).join("、") }),
      danger: true, confirmText: st("remove"),
    });
    if (ok) await run(() => api.removeSpecial(pool.ID, { disk: group.Name }), st("removeSubmitted", { name: group.Name }));
  };
  const removeSpareDisk = async (path) => {
    const ok = await conf.ask({ title: st("removeSpareTitle"), message: st("removeSpareMessage", { path, pool: pool.Name }), danger: true, confirmText: st("remove") });
    if (ok) await run(() => api.removeSpare(pool.ID, { disk: path }), st("removeSpareSubmitted"));
  };
  const removeGroup = async (group) => {
    const ok = await conf.ask({
      title: st("removeGroupTitle"),
      message: st("removeGroupMessage", { name: group.Name, disks: (group.Disks || []).map(d => d.Path).join("、") }),
      danger: true, confirmText: st("removeGroup"),
    });
    if (ok) await run(() => api.removePoolDisk(pool.ID, { disk: group.Name }), st("removeSubmitted", { name: group.Name }));
  };
  const removeReadCache = async (path) => run(() => api.removeReadCache(pool.ID, { disk: path }), st("removedRead"));
  const removeWriteCache = async (path) => run(() => api.removeWriteCache(pool.ID, { disk: path }), st("removedWrite"));
  const flushWrite = async () => run(() => api.flushWriteCache(pool.ID), st("flushSubmitted"));

  return (
    <div className="card" style={{ padding: 18 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <KVGrid items={[
            [st("colLayout"), layoutLabel(pool), false],
            // 正在进行的重建或迁移跟在状态后面显示；没有就不占一格。
            [st("status"), <span className="row" style={{ gap: 6 }}><span className={`chip ${hm.cls}`}>{hm.dot && <span className={`dot ${hm.dot}`}/>}{hm.text}</span>{pool.Operation && <span className="mono meta">{opLabel(pool.Operation)} {pool.Progress}</span>}</span>, false],
          ]}/>

          {missing ? <div className="hint">
            {st("missingRecord", { members: (pool.Disks || []).length ? st("formerMembers", { disks: pool.Disks.join("、") }) : "" })}
          </div> : <>
          <DiskSection title={st("members")} disks={dataDisks} groups={dataGroups} busy={busy}
            onAdd={() => setPicker("data")} onRemove={removeDataDisk}
            removable={!parity && dataDisks.length > 1}
            note={parity ? raidzLimitNote(pool) : null}
            extraAction={layout === "stripe" && dataDisks.length > 1 // 单盘时和这块盘的「加 RAID1 盘」是同一件事
              ? <button className="btn" disabled={busy} style={{ padding: "3px 10px" }} onClick={() => setUpgrade({})}><Icons.Shield size={11}/> {st("upgradeRaid")}</button>
              : null}
            groupAction={parity
              ? (pool.RaidzExpandable ? (g) => (
                <button className="btn ghost icon" disabled={busy} onClick={() => setPicker({ expand: g.Name })} title={st("expandOneTitle")} aria-label={st("expandOne", { name: g.Name })}><Icons.Plus size={12}/></button>
              ) : null)
              : dataGroups.filter(g => g.Kind === "mirror").length > 1 ? (g) => (
                <button className="btn ghost icon danger" disabled={busy} onClick={() => removeGroup(g)} title={st("removeGroup")} aria-label={st("removeGroupNamed", { name: g.Name })}><Icons.Trash size={12}/></button>
              ) : null}
            rowAction={(d) => (<>
              {/* 条带成员可变镜像、镜像可加一路；raidz 没有可附加的对象。换盘适用于所有布局。
                  按钮带文字，只有图标时运维找不到「换盘」。 */}
              {!parity && <button className="btn ghost" disabled={busy} style={{ padding: "3px 8px" }} onClick={() => setPicker({ attach: d.Path })} title={st("addRaidTitle")} aria-label={st("addRaidNamed", { path: d.Path })}><Icons.Plus size={11}/> {st("addRaid")}</button>}
              <button className="btn ghost" disabled={busy} style={{ padding: "3px 8px" }} onClick={() => setPicker({ replace: d.Path })} title={st("replaceTitle")} aria-label={st("replaceNamed", { path: d.Path })}><Icons.Refresh size={11}/> {st("replace")}</button>
            </>)}/>

          <DiskSection title={st("specialTitle")} groups={specialGroups} disks={[]} busy={busy}
            onAdd={() => setPicker("special")}
            groupAction={(g) => <button className="btn ghost icon danger" disabled={busy} onClick={() => removeSpecialGroup(g)} title={st("removeSpecialGroupTitle")} aria-label={st("removeSpecialNamed", { name: g.Name })}><Icons.Trash size={12}/></button>}
            note={st("specialNote")}/>
          <DiskSection title={st("spareTitle")} disks={spareDisks} busy={busy}
            onAdd={() => setPicker("spare")} onRemove={removeSpareDisk} removable removeLabel={st("removeSpareTitle")}
            note={st("spareNote")}/>

          <DiskSection title={st("readTitle")} disks={readCache} busy={busy}
            onAdd={() => setPicker("read")} onRemove={removeReadCache} removable
            note={st("readNote")}/>

          <DiskSection title={st("writeTitle")} disks={writeCache} busy={busy}
            onAdd={() => setPicker("write")} onRemove={removeWriteCache} removable
            note={st("writeNote")}
            extraAction={writeCache.length ? <button className="btn" disabled={busy} style={{ padding: "3px 10px" }} onClick={flushWrite}><Icons.Refresh size={11}/> {st("flush")}</button> : null}/>
          </>}
          <div><button className="btn danger" disabled={busy} onClick={onDestroy}><Icons.Trash size={12}/> {missing ? st("deleteRecord") : st("destroyTitle")}</button></div>
        </div>

        {/* 条带升级为 RAID1：每块数据盘配一块空闲盘，一个任务完成。在线进行，ZFS 只在后台复制已用块。 */}
        <Modal open={!!upgrade} onClose={() => !busy && setUpgrade(null)} title={st("upgradeTitle", { name: pool.Name })} size="md"
          footer={<><button className="btn" disabled={busy} onClick={() => setUpgrade(null)}>{t("common.cancel")}</button>
            <button className="btn primary" disabled={busy || !upgradePlan.ok} onClick={doUpgrade}>{busy ? st("submitting") : st("startUpgrade")}</button></>}>
          <div className="hint" style={{ marginBottom: 10 }}>{st("upgradeHint")}</div>
          <div style={{ background: "var(--bg-0)", border: "1px solid var(--line-soft)", borderRadius: 6, overflow: "hidden" }}>
            <table className="t" style={{ margin: 0 }}>
              <thead><tr><th>{st("colData")}</th><th>{st("raidDisk")}</th></tr></thead>
              <tbody>
                {dataDisks.map(d => {
                  const takenElsewhere = Object.entries(upgrade || {}).filter(([k]) => k !== d.Path).map(([, v]) => v);
                  const options = freeDisks.filter(f => !takenElsewhere.includes(f.Path)).map(f => ({ value: f.Path, label: `${f.Path} · ${fmtCap(f.Size)}` }));
                  return (
                    <tr key={d.Path}>
                      <td className="mono" style={{ fontWeight: 600 }}>{d.Path}</td>
                      <td>
                        <Select value={(upgrade || {})[d.Path] || ""} onChange={v => setUpgrade(prev => ({ ...(prev || {}), [d.Path]: v }))}
                          aria-label={st("raidFor", { path: d.Path })}
                          options={[{ value: "", label: st("chooseFree") }, ...options]}/>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {upgradePlan.message && <div className="hint" style={{ marginTop: 6, color: upgradePlan.ok ? "var(--fg-mute)" : "var(--amber)" }}>{upgradePlan.message}</div>}
        </Modal>

        <DiskPickModal open={!!picker} busy={busy} freeDisks={freeDisks}
          title={attaching ? st("addRaidNamed", { path: picker.attach }) : expanding ? st("expandOne", { name: picker.expand }) : replacing ? st("replaceNamed", { path: picker.replace }) : picker === "data" ? st("addData") : picker === "special" ? st("addSpecial") : picker === "spare" ? st("addSpare") : picker === "read" ? st("addRead") : st("addWrite")}
          hint={picker === "data" ? (layout === "mirror" ? st("hintMirrorAdd", { width }) : parity ? st("hintRaidzAdd", { layout, width }) : null) : replacing ? st("hintReplace") : picker === "special" ? st("hintSpecial") : null}
          validate={attaching ? validateAttach : expanding ? validateRaidzExpand : replacing ? validateReplace : picker === "data" ? validateExpand : picker === "special" ? validateSpecial : null}
          onClose={() => setPicker(null)} onConfirm={addFor}/>
        {conf.node}
    </div>
  );
}

// DiskSection 是池成员的一个分区。传入 groups（该角色的 vdev 树）时，镜像或 raidz 组
// 有一行组标题，降级的组和掉线的成员放在一起看；单盘组（条带）保持扁平。
// readOnly 分区没有加减操作。
function DiskSection({ title, disks, groups, onAdd, onRemove, removable, busy, extraAction, readOnly, rowAction, groupAction, note, removeLabel }) {
  useTranslation();
  const removeText = removeLabel || st("remove");
  const grouped = (groups || []).some(g => g.Kind !== "disk");
  const rows = grouped
    ? groups.flatMap(g => g.Kind === "disk"
      ? (g.Disks || []).map(d => ({ type: "disk", d }))
      : [{ type: "group", g }, ...(g.Disks || []).map(d => ({ type: "disk", d, inGroup: true }))])
    : disks.map(d => ({ type: "disk", d }));
  const memberRow = (d, inGroup) => {
    const sm = healthMeta(d.Status);
    return (
      <tr key={d.Path}>
        <td className="mono" style={{ fontWeight: 600, paddingLeft: inGroup ? 28 : undefined }}>{d.Path}</td>
        <td className="muted meta">{roleLabel(d.Role)}</td>
        <td>{d.Status ? <span className={`chip ${sm.cls}`}>{sm.text}</span> : <span className="muted meta">—</span>}</td>
        <td className="t-actions"><div>
          {rowAction && !readOnly && rowAction(d)}
          {removable && !readOnly && <button className="btn ghost icon danger" disabled={busy} onClick={() => onRemove(d.Path)} title={removeText} aria-label={`${removeText} ${d.Path}`}><Icons.Trash size={12}/></button>}
        </div></td>
      </tr>
    );
  };
  return (
    <Section title={title} actions={readOnly ? null : <div className="row" style={{ gap: 6 }}>
      {extraAction}
      <button className="btn" disabled={busy} style={{ padding: "3px 10px" }} onClick={onAdd}><Icons.Plus size={11}/> {st("add")}</button>
    </div>}>
      <div style={{ background: "var(--bg-0)", border: "1px solid var(--line-soft)", borderRadius: 6, overflow: "hidden" }}>
        {rows.length ? (
          <table className="t" style={{ margin: 0 }}>
            <thead><tr><th>{st("device")}</th><th>{st("diskRole")}</th><th>{st("status")}</th><th className="t-actions"></th></tr></thead>
            <tbody>
              {rows.map(r => {
                if (r.type === "disk") return memberRow(r.d, r.inGroup);
                const gm = healthMeta(r.g.Status);
                return (
                  <tr key={r.g.Name} style={{ background: "var(--bg-1)" }}>
                    <td className="mono" style={{ fontWeight: 600 }}><span>{r.g.Name}</span> <span className="muted meta">{st("groupBits", { label: layoutMeta(r.g.Kind)?.label || r.g.Kind, n: (r.g.Disks || []).length })}</span></td>
                    <td className="muted meta">{roleLabel(r.g.Role)}</td>
                    <td>{r.g.Status ? <span className={`chip ${gm.cls}`}>{gm.text}</span> : <span className="muted meta">—</span>}</td>
                    <td className="t-actions"><div>{groupAction && !readOnly && groupAction(r.g)}</div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="hint" style={{ padding: 12, textAlign: "center" }}>{st("none")}</div>
        )}
      </div>
      {note && <div className="hint" style={{ marginTop: 6 }}>{note}</div>}
    </Section>
  );
}

function Section({ title, children, actions }) {
  return (
    <div>
      <div className="row" style={{ marginBottom: 8 }}>
        <div className="lbl">{title}</div>
        <div style={{ flex: 1 }}/>
        {actions}
      </div>
      {children}
    </div>
  );
}

function KVGrid({ items }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 1, background: "var(--line-soft)", border: "1px solid var(--line-soft)", borderRadius: 6, overflow: "hidden" }}>
      {items.map(([k, v, mono], i) => (
        <div key={i} style={{ background: "var(--bg-1)", padding: "10px 12px" }}>
          <div className="meta" style={{ marginBottom: 3 }}>{k}</div>
          <div className={mono ? "mono" : ""} style={{ fontSize: 13, fontWeight: 500 }}>{v}</div>
        </div>
      ))}
    </div>
  );
}

window.PageStorage = PageStorage;

export { PageStorage };
