// 分组绑定系统镜像 + 配置 + 还原点及 DHCP 网络参数；数据盘（挂载点 + 镜像 + 配置）在同一弹窗里一起设置。
import React from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n.js';
import { Icons } from '../icons.jsx';
import { useStore } from '../store.jsx';
import { Modal, useConfirm } from '../overlay.jsx';
import { Field, Select, SearchBox, TableState, Toggle } from '../primitives.jsx';
import { api } from '../../lib/api.js';
import { useResource, useMutation } from '../../lib/hooks.js';
import { classifyGroupNetwork, groupWindow, intToIp4, relaySnippet } from '../../lib/network.js';

// 新建分组预填的公共 DNS，放在输入框里，有内网 DNS 的现场可直接改。
// 国内的放第一位：Windows 先问 DNS1、超时才问 DNS2，8.8.8.8 在国内常超时。
// 不能留空：dnsmasq 这里 port=0 不做解析，客户机拿不到 DNS 就解析不了任何域名。
const DEFAULT_DNS1 = "114.114.114.114";
const DEFAULT_DNS2 = "223.5.5.5";
const { useState, useEffect } = React;

function st(key, opts) {
  return i18n.t(`groups.${key}`, opts);
}

// 各种网络状态在卡片和表单里的叫法。颜色在这里，文案调用时再译。
const NET_CHIP = {
  same: "emerald",
  relay: "amber",
  blocked: "rose",
};
function netMeta(status) {
  const chip = NET_CHIP[status];
  if (!chip) return { chip: "", text: "" };
  return { chip, text: st(`net.${status}`) };
}
const rangeText = (startIP, max) => { const w = groupWindow(startIP, max); return w ? `${intToIp4(w.start)}–${intToIp4(w.end)}` : startIP || "—"; };

const ipRangeEnd = (startIP, max) => {
  const m = /^(.*\.)(\d+)$/.exec(String(startIP || ""));
  if (!m || !max) return startIP || "—";
  return m[1] + (parseInt(m[2], 10) + Math.max(0, max - 1));
};
const asItems = (r) => (Array.isArray(r) ? r : (r && Array.isArray(r.items) ? r.items : []));

function PageGroups() {
  const { t } = useTranslation();
  const store = useStore();
  const conf = useConfirm();
  const { route, goto } = store;

  const [search, setSearch] = useState("");
  const [modal, setModal] = useState(null); // add | edit | fixnet
  const [form, setForm] = useState({});
  const [fix, setFix] = useState(null); // { group, target, preview }
  // 服务器的客户机网段：默认值取自它，所有地址区间都对照它判断。单独获取，失败只影响判断，不影响页面。
  const { data: network, reload: reloadNetwork } = useResource(() => api.getNetwork(30).catch(() => null), []);
  const { data: failingModels } = useResource(() => api.failingModels(), []);
  // 存储节点下拉用的集群名单；单机或获取失败时整个下拉隐藏。
  const { data: nodesData } = useResource(() => api.listClusterNodes().catch(() => null), []);
  const clusterNodes = (nodesData && nodesData.items) || [];

  // 分开 settle：镜像、客户机信息获取失败不能清空分组列表。
  const { data, loading, error, reload: load } = useResource(async () => {
    const [gr, ir, tr] = await Promise.allSettled([api.listGroups(), api.listImages(), api.listTerminals()]);
    if (gr.status === "rejected") throw gr.reason;
    const groups = (gr.value && gr.value.items) || [];
    const diskResults = await Promise.allSettled(groups.map(g => api.listGroupDisks(g.ID)));
    const disks = Object.fromEntries(groups.map((g, i) => [g.ID, diskResults[i].status === "fulfilled" ? asItems(diskResults[i].value) : []]));
    // 把配置、还原点的原始 ID（带纳秒后缀，操作者看不懂）换成名称，查不到就显示 ID。
    const imageIds = [...new Set([...groups.map(g => g.SystemImageID), ...Object.values(disks).flat().map(d => d.ImageID)].filter(Boolean))];
    const configIds = [...new Set(groups.map(g => g.SystemConfigID).filter(Boolean))];
    const [cfgResults, redResults] = await Promise.all([
      Promise.allSettled(imageIds.map(id => api.listConfigs(id))),
      Promise.allSettled(configIds.map(id => api.listReductions(id))),
    ]);
    const names = {};
    for (const r of [...cfgResults, ...redResults]) {
      if (r.status !== "fulfilled") continue;
      for (const item of (r.value && r.value.items) || []) names[item.ID] = item.DisplayName || item.Name;
    }
    return {
      groups,
      disks,
      images: ir.status === "fulfilled" ? (ir.value && ir.value.items) || [] : [],
      terminals: tr.status === "fulfilled" ? (tr.value && tr.value.items) || [] : [],
      names,
    };
  }, []);
  const groups = (data && data.groups) || [];
  const images = (data && data.images) || [];
  const terminals = (data && data.terminals) || [];
  const disksOf = (gid) => (data && data.disks && data.disks[gid]) || [];
  const nameOf = (id) => (data && data.names && data.names[id]) || id || "—";
  const { busy, run } = useMutation(store.toast);

  const imageById = Object.fromEntries(images.map(i => [i.ID, i]));
  const filtered = groups.filter(g => !search ||
    g.Name.toLowerCase().includes(search.toLowerCase()) || (g.StartIP || "").includes(search));

  const termsOf = (gid) => terminals.filter(term => term.GroupID === gid);
  const onlineOf = (gid) => termsOf(gid).filter(term => term.State === "online").length;

  const openAdd = () => {
    // 默认值取自服务器的客户机网段，不能写死在代码里，否则分组会落到没人服务的网段。
    const sug = network?.suggest;
    setForm({ name: "", start_ip: sug?.start_ip || "", client_max: sug?.client_max || 30, gateway: sug?.gateway || "", netmask: sug?.netmask || "255.255.255.0", dns1: DEFAULT_DNS1, dns2: DEFAULT_DNS2, is_default: false, system_image_id: "", system_config_id: "", storage_server_id: "", disks: [], newDisks: [], removedDisks: [] });
    setModal("add");
  };
  // fillSuggested 按表单要的台数，在客户机网段内换一个可用区间。
  const fillSuggested = async () => {
    try {
      const view = await api.getNetwork(Number(form.client_max) || 30);
      if (!view?.suggest) { store.toast(st("toast.noRoom"), "err"); return; }
      setForm(f => ({ ...f, start_ip: view.suggest.start_ip, netmask: view.suggest.netmask, gateway: view.suggest.gateway || "" }));
    } catch (e) { store.toast(e.message || st("toast.readNetworkFailed"), "err"); }
  };
  const netStatus = classifyGroupNetwork(form, network);
  const openEdit = (g) => {
    setForm({ id: g.ID, name: g.Name, start_ip: g.StartIP, client_max: g.ClientMax, gateway: g.Gateway, netmask: g.Netmask, dns1: g.DNS1, dns2: g.DNS2, is_default: g.IsDefault, system_image_id: g.SystemImageID, system_config_id: g.SystemConfigID, storage_server_id: g.StorageServerID || "",
      disks: disksOf(g.ID), newDisks: [], removedDisks: [] });
    setModal("edit");
  };
  const save = async () => {
    if (!form.name?.trim()) { store.toast(st("toast.needName"), "err"); return; }
    if (netStatus === "blocked") { store.toast(st("toast.blocked"), "err"); return; }
    if (!form.system_image_id || !form.system_config_id) { store.toast(st("toast.needImage"), "err"); return; }
    const diskProblem = checkNewDisks(form);
    if (diskProblem) { store.toast(diskProblem, "err"); return; }
    const body = {
      name: form.name.trim(), is_default: !!form.is_default,
      start_ip: form.start_ip?.trim(), client_max: +form.client_max || 0,
      gateway: form.gateway?.trim(), netmask: form.netmask?.trim(), dns1: form.dns1?.trim() || "", dns2: form.dns2?.trim() || "",
      system_image_id: form.system_image_id, system_config_id: form.system_config_id,
      storage_server_id: form.storage_server_id || "",
    };
    if (modal === "add") {
      const ok = await run(async () => {
        const g = await api.createGroup(body);
        // 分组已建好：之后数据盘再失败，弹窗也要转为编辑，重新保存只补数据盘，不再建一次分组。
        setForm(f => ({ ...f, id: g.ID }));
        setModal("edit");
        await applyDisks(g.ID, form, st("toast.created"));
      }, st("toast.created"), { reload: load, errMsg: st("toast.saveFailed") });
      if (ok) setModal(null);
      return;
    }
    // 改网络参数前先预览影响：区间一挪，组内机器地址跟着换，运行中的机器续租时
    // dnsmasq 不再给原地址，Windows 的 IP 一变 iSCSI 就断，要在保存前告诉运维。
    const before = groups.find(g => g.ID === form.id);
    // 运行中的机器仍在用开机时的系统盘，组内有机器运行时不能换系统镜像 / 配置（后端同样拒绝）。
    const running = termsOf(form.id).filter(term => term.State === "online");
    if (before && running.length && (before.SystemImageID !== body.system_image_id || before.SystemConfigID !== body.system_config_id)) {
      store.toast(st("toast.running", { n: running.length, names: running.map(term => term.Name || term.MAC).join(st("enumSep")) }), "err");
      return;
    }
    const moved = before && (before.StartIP !== body.start_ip || before.ClientMax !== body.client_max
      || (before.Netmask || "") !== (body.netmask || "") || (before.Gateway || "") !== (body.gateway || ""));
    if (moved) {
      try {
        const preview = await api.previewGroupNetwork(form.id, {
          start_ip: body.start_ip, client_max: body.client_max, netmask: body.netmask, gateway: body.gateway,
        });
        if ((preview.terminals || []).length) {
          setFix({ group: before, target: body, preview, body });
          setModal("fixnet");
          return;
        }
      } catch (e) {
        // e.message 是后端原文。
        store.toast(e.message || st("toast.previewFailed"), "err");
        return;
      }
    }
    if (await run(() => saveEdit(form.id, body, form), st("toast.updated"), { reload: load, errMsg: st("toast.saveFailed") })) setModal(null);
  };
  const saveEdit = async (id, body, f) => {
    await api.updateGroup(id, body);
    await applyDisks(id, f, st("toast.saved"));
  };
  // applyDisks 先移除再添加，逐块成功就从表单里划掉，失败时重新保存只做剩下的。
  const applyDisks = async (groupId, f, saved) => {
    for (const d of f.removedDisks || []) {
      try { await api.deleteGroupDisk(d.ID); } catch (e) { throw new Error(st("diskNotRemoved", { saved, mount: d.MountTarget, reason: e.message })); }
      setForm(cur => ({ ...cur, removedDisks: cur.removedDisks.filter(x => x.ID !== d.ID) }));
    }
    for (const row of f.newDisks || []) {
      const mount = row.mount_target.trim();
      let created;
      try {
        created = await api.createGroupDisk(groupId, { mount_target: mount, image_id: row.image_id, config_id: row.config_id });
      } catch (e) { throw new Error(st("diskNotAdded", { saved, mount, reason: e.message })); }
      setForm(cur => ({ ...cur, newDisks: cur.newDisks.filter(x => x.key !== row.key),
        disks: [...cur.disks, created && created.ID ? created : { ID: row.key, MountTarget: mount, ImageID: row.image_id, ConfigID: row.config_id }] }));
    }
  };
  const onDelete = async (g) => {
    const n = termsOf(g.ID).length;
    if (n > 0) {
      await conf.ask({ title: st("cannotDeleteTitle"), notice: true,
        message: st("cannotDelete", { name: g.Name, n }) });
      return;
    }
    const ok = await conf.ask({ title: st("deleteTitle"), message: st("deleteAsk", { name: g.Name }), danger: true });
    if (!ok) return;
    await run(() => api.deleteGroup(g.ID), st("toast.deleted"), { reload: load, errMsg: st("toast.deleteFailed") });
  };
  const onSetDefault = (g) => run(() => api.setDefaultGroup(g.ID), st("toast.defaultSet", { name: g.Name }), { reload: load });
  const netStatusOf = (g) => (network?.groups || []).find(x => x.id === g.ID)?.status || classifyGroupNetwork({ start_ip: g.StartIP, client_max: g.ClientMax }, network);
  // openFix 算出分组要挪到的区间及对组内机器的影响，写入前先展示。
  const openFix = async (g) => {
    try {
      const view = await api.getNetwork(g.ClientMax || 30);
      if (!view?.suggest) { store.toast(st("toast.noRoomShrink"), "err"); return; }
      const target = { start_ip: view.suggest.start_ip, client_max: g.ClientMax, netmask: view.suggest.netmask, gateway: view.suggest.gateway || "" };
      const preview = await api.previewGroupNetwork(g.ID, target);
      setFix({ group: g, target, preview });
      setModal("fixnet");
    } catch (e) { store.toast(e.message || st("toast.previewFailedShort"), "err"); }
  };
  const applyFix = async () => {
    const g = fix.group, target = fix.target;
    // 表单来的改动带完整 body（名称、镜像可能一起改了）；「改到服务器网段」只改网络部分，其余照旧。
    const body = fix.body || { name: g.Name, is_default: !!g.IsDefault, start_ip: target.start_ip, client_max: target.client_max, gateway: target.gateway, netmask: target.netmask, dns1: g.DNS1 || "", dns2: g.DNS2 || "", system_image_id: g.SystemImageID, system_config_id: g.SystemConfigID };
    const commit = fix.body ? () => saveEdit(g.ID, body, form) : () => api.updateGroup(g.ID, body);
    if (await run(commit, st("toast.moved", { name: g.Name, range: rangeText(target.start_ip, target.client_max) }), { reload: () => { load(); reloadNetwork(); }, errMsg: st("toast.modifyFailed") })) { setModal(null); setFix(null); }
  };
  const gwLabel = netStatus === "relay" ? st("gatewayRelay") : st("gateway");
  const gwHelp = netStatus === "relay" ? st("gatewayRelayHelp") : st("gatewayHelp");

  return (
    <div className="fade-in" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="card" style={{ padding: 14, display: "flex", alignItems: "center", gap: 12 }}>
        <SearchBox value={search} onChange={setSearch} placeholder={st("searchPlaceholder")} width={280}/>
        <span className="chip">{st("chipGroups", { n: groups.length, count: groups.length })}</span>
        <span className="chip emerald">{st("chipOnline", { n: groups.reduce((s, g) => s + onlineOf(g.ID), 0) })}</span>
        <span className="chip">{st("chipCapacity", { n: groups.reduce((s, g) => s + (g.ClientMax || 0), 0) })}</span>
        <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
          <button className="btn ghost icon" onClick={() => load()} title={st("refresh")} aria-label={st("refresh")}><Icons.Refresh size={13}/></button>
          <button className="btn primary" onClick={openAdd}><Icons.Plus size={12}/> {st("newGroup")}</button>
        </div>
      </div>

      {!filtered.length && (
        <div className="card" style={{ padding: 40, textAlign: "center", color: "var(--fg-faint)", fontSize: 13 }}>
          {loading ? st("loading") : error ? st("loadFailed", { error }) : st("empty")}
        </div>
      )}

      {/* 用 auto-fill 不用 auto-fit：auto-fit 会折叠空轨道，只有一个分组时卡片会撑满整行。 */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(430px, 1fr))", gap: 14 }}>
        {filtered.map(g => {
          const online = onlineOf(g.ID), registered = termsOf(g.ID).length, cap = g.ClientMax || 0;
          const full = cap > 0 && registered >= cap;
          const focused = route.params.groupId === g.ID;
          const img = imageById[g.SystemImageID];
          return (
            <div key={g.ID} className="card" style={{ padding: 0, overflow: "hidden", borderColor: focused ? "var(--cyan)" : undefined }}>
              <div style={{ padding: 16, borderBottom: "1px solid var(--line-soft)", display: "flex", alignItems: "center", gap: 12 }}>
                <div style={{ width: 40, height: 40, borderRadius: 8, background: "var(--cyan-soft)", border: "1px solid oklch(0.55 0.1 200 / 0.4)", display: "grid", placeItems: "center", color: "var(--cyan)", flexShrink: 0 }}>
                  <Icons.Group size={20}/>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "4px 8px", flexWrap: "wrap" }}>
                    <span className="ellip" style={{ fontSize: 14, fontWeight: 600, maxWidth: "100%" }}>{g.Name}</span>
                    {g.IsDefault && <span className="chip cyan">{st("defaultChip")}</span>}
                    {/* 不显示分组 ID：机器生成，操作者用不上，名称已能区分。 */}
                  </div>
                  {/* IP 区间自身不断行；放不下时网络状态标签整枚换到下一行，避免腰斩胶囊边框。 */}
                  <div style={{ marginTop: 4, display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 6px" }}>
                    <span className="mono meta" style={{ whiteSpace: "nowrap" }}>{g.StartIP} → {ipRangeEnd(g.StartIP, g.ClientMax)}</span>
                    {(() => { const net = netMeta(netStatusOf(g)); return net?.text ? <span className={`chip ${net.chip}`} title={net.chip === "rose" ? st("net.blockedCardTitle") : ""}>{net.text}</span> : null; })()}
                  </div>
                </div>
                {/* 三个数各自带标签，竖向对齐，免得「0 / 40 / 40」里分不清哪个是哪个。 */}
                <div style={{ display: "flex", alignItems: "flex-start", flexShrink: 0 }}>
                  <GroupStat value={online} label={st("online")} color={online ? "var(--emerald)" : "var(--cyan)"}/>
                  <StatSep/>
                  <GroupStat value={registered} label={st("assigned")} color="var(--fg)"/>
                  <StatSep/>
                  <GroupStat value={cap} label={st("capacity")} color={full ? "var(--amber)" : "var(--fg-mute)"}
                    title={full ? st("fullTitle") : st("capacityTitle")}/>
                </div>
              </div>

              {/* 卡片只放日常要看的：系统盘和数据盘；网关、掩码、DNS 在编辑弹窗里。 */}
              <div style={{ padding: "12px 16px", display: "grid", gridTemplateColumns: "max-content 1fr", gap: "8px 14px", alignItems: "center", fontSize: 13 }}>
                <span className="meta">{st("systemDisk")}</span>
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {img?.Name || "—"}<span className="meta"> / </span>{nameOf(g.SystemConfigID)}
                  {g.SystemReductionID && <span className="meta"> · {nameOf(g.SystemReductionID)}</span>}
                </span>
                <span className="meta">{st("dataDisk")}</span>
                <span style={{ display: "flex", gap: 6, flexWrap: "wrap", minWidth: 0 }}>
                  {disksOf(g.ID).length
                    ? disksOf(g.ID).map(d => (
                      <span key={d.ID} className="chip" title={`${imageById[d.ImageID]?.Name || d.ImageID} / ${nameOf(d.ConfigID)}`}>
                        <span className="mono">{d.MountTarget}</span> {imageById[d.ImageID]?.Name || d.ImageID}
                      </span>))
                    : <span className="meta">—</span>}
                </span>
              </div>

              <div style={{ padding: "10px 16px", borderTop: "1px solid var(--line-soft)", display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
                {!!failingModels?.[g.ID]?.length && <button className="btn" onClick={() => goto("models", { profileId: failingModels[g.ID][0].profile_id })}><span className="dot err"/>{st("modelsFailed", { n: failingModels[g.ID].length, count: failingModels[g.ID].length })}</button>}
                <button className="btn" onClick={() => goto("terminals", { groupId: g.ID })}><Icons.Eye size={12}/> {st("viewClients")}</button>
                {netStatusOf(g) === "blocked" && <button className="btn primary" onClick={() => openFix(g)}>{st("fixNetwork")}</button>}
                {!g.IsDefault && <button className="btn" onClick={() => onSetDefault(g)}>{st("setDefault")}</button>}
                <button className="btn" onClick={() => openEdit(g)}><Icons.Cog size={12}/> {st("edit")}</button>
                <button className="btn ghost icon danger" onClick={() => onDelete(g)} title={st("deleteGroup")} aria-label={st("deleteGroupAria", { name: g.Name })}><Icons.Trash size={12}/></button>
              </div>
            </div>
          );
        })}
      </div>

      {/* 新建 / 编辑 */}
      <Modal open={modal === "add" || modal === "edit"} onClose={() => !busy && setModal(null)} size="md"
        title={modal === "add" ? st("modalCreate") : st("modalEdit")}
        footer={<><button className="btn" disabled={busy} onClick={() => setModal(null)}>{t("common.cancel")}</button><button className="btn primary" disabled={busy || netStatus === "blocked"} title={netStatus === "blocked" ? st("toast.blocked") : ""} onClick={save}>{busy ? st("saving") : st("save")}</button></>}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
          <Field label={st("name")} required><input className="input" aria-label={st("name")} style={{ width: "100%" }} value={form.name || ""} onChange={e => setForm({ ...form, name: e.target.value })}/></Field>
          <Field label={st("defaultToggle")}><Toggle checked={!!form.is_default} onChange={v => setForm({ ...form, is_default: v })} onLabel={st("yes")} offLabel={st("no")}/></Field>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
          <Field label={st("startIp")} required><input className="input mono" aria-label={st("startIp")} style={{ width: "100%" }} value={form.start_ip || ""} onChange={e => setForm({ ...form, start_ip: e.target.value })}/></Field>
          <Field label={st("maxClients")} required><input className="input mono" type="number" aria-label={st("maxClients")} style={{ width: "100%" }} value={form.client_max || 0} onChange={e => setForm({ ...form, client_max: +e.target.value })}/></Field>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
          <Field label={gwLabel} required={netStatus === "relay"} help={gwHelp}>
            <input className="input mono" aria-label={gwLabel} style={{ width: "100%" }} value={form.gateway || ""} onChange={e => setForm({ ...form, gateway: e.target.value })}/>
          </Field>
          <Field label={st("netmask")} required><input className="input mono" aria-label={st("netmask")} style={{ width: "100%" }} value={form.netmask || ""} onChange={e => setForm({ ...form, netmask: e.target.value })}/></Field>
        </div>
        <NetworkStatusLine status={netStatus} form={form} network={network} onFill={fillSuggested} toast={store.toast}/>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
          <Field label="DNS1"><input className="input mono" aria-label="DNS1" style={{ width: "100%" }} value={form.dns1 || ""} onChange={e => setForm({ ...form, dns1: e.target.value })}/></Field>
          <Field label="DNS2"><input className="input mono" aria-label="DNS2" style={{ width: "100%" }} value={form.dns2 || ""} onChange={e => setForm({ ...form, dns2: e.target.value })}/></Field>
        </div>
        <ImageBindingPicker images={images.filter(i => i.Purpose !== "data")} imageLabel={st("systemImage")}
          configHelp={st("configHelp")}
          imageId={form.system_image_id} configId={form.system_config_id}
          onChange={({ image_id, config_id }) => setForm({ ...form, system_image_id: image_id, system_config_id: config_id })}/>
        <DataDisksEditor images={images} systemImageId={form.system_image_id} form={form} setForm={setForm}
          imageName={(id) => imageById[id]?.Name || id} configName={nameOf} onCreateImage={() => goto("images")}/>
        {clusterNodes.length > 1 && (
          <Field label={st("storageNode")} help={st("storageNodeHelp")}>
            <select className="input" aria-label={st("storageNode")} style={{ width: "100%" }} value={form.storage_server_id || ""}
              onChange={e => setForm({ ...form, storage_server_id: e.target.value })}>
              <option value="">{st("autoBalance")}</option>
              {clusterNodes.map(n => (
                <option key={n.id} value={n.id} disabled={!n.online}>
                  {st("pinTo", { name: n.ip || n.name || n.id })}{n.ha_state === "active" ? st("hostSuffix") : ""}{n.online ? "" : st("offlineSuffix")}
                </option>
              ))}
            </select>
          </Field>
        )}
      </Modal>

      {/* 把落在网段外的分组挪回客户机网段 */}
      <Modal open={modal === "fixnet" && !!fix} onClose={() => !busy && setModal(null)} size="md" title={fix ? st("fixTitle", { name: fix.group.Name }) : ""}
        footer={<><button className="btn" disabled={busy} onClick={() => setModal(null)}>{t("common.cancel")}</button><button className="btn primary" disabled={busy} onClick={applyFix}>{busy ? st("modifying") : st("confirmFix")}</button></>}>
        {fix && <>
          <div style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "4px 12px", fontSize: 14, marginBottom: 10 }}>
            <span className="meta">{st("now")}</span><span className="mono">{st("nowLine", { range: rangeText(fix.group.StartIP, fix.group.ClientMax), gateway: fix.group.Gateway || st("none") })}</span>
            <span className="meta">{st("changeTo")}</span><span className="mono">{st("nextLine", { range: rangeText(fix.target.start_ip, fix.target.client_max), netmask: fix.target.netmask, gateway: fix.target.gateway || st("none") })}</span>
          </div>
          {fix.preview.terminals.length
            ? <>
                <div className="hint" style={{ marginBottom: 6 }}>{st("moveClients", { n: fix.preview.terminals.length })}</div>
                {/* 运行中的机器续租时才换地址，Windows 的 IP 一变 iSCSI 就断，所以要单独提示。 */}
                {fix.preview.online_count > 0 && (
                  <div className="hint" style={{ marginBottom: 6, color: "var(--amber)" }}>
                    {st("onlineWarning", { n: fix.preview.online_count })}
                    {st("onlineWarningWait")}
                  </div>
                )}
                <div style={{ overflowX: "auto" }}><table className="t">
                  <thead><tr><th>{st("colClient")}</th><th>MAC</th><th>{st("now")}</th><th>{st("changeTo")}</th><th>{st("colStatus")}</th></tr></thead>
                  <tbody>{fix.preview.terminals.map(term => <tr key={term.id}><td>{term.name || term.id}</td><td className="mono">{term.mac}</td><td className="mono">{term.old_ip}</td><td className="mono">{term.new_ip}</td>
                    <td>{term.online ? <span className="chip amber">{st("running")}</span> : <span className="meta">{st("poweredOff")}</span>}</td></tr>)}</tbody>
                </table></div>
              </>
            : <div className="hint">{st("noAddressChange")}</div>}
        </>}
      </Modal>

      {conf.node}
    </div>
  );
}

// GroupStat 是卡片右上角的一个计数：数字在上，标签在下，居中对齐。
function GroupStat({ value, label, color, title }) {
  return (
    <div title={title} style={{ display: "flex", flexDirection: "column", alignItems: "center", minWidth: 36 }}>
      <span className="mono" style={{ fontSize: 18, fontWeight: 600, lineHeight: 1.1, color }}>{value}</span>
      <span style={{ fontSize: 11, color: "var(--fg-faint)", marginTop: 4, whiteSpace: "nowrap" }}>{label}</span>
    </div>
  );
}
const StatSep = () => <span className="mono" style={{ fontSize: 16, lineHeight: 1.25, color: "var(--line)", padding: "0 6px" }}>/</span>;

// useImageConfigs 维持「镜像 → 配置」级联：镜像为空或不在可选列表里时落到第一项，配置同理。
// <select> 的值不匹配任何选项时仍显示第一项，下一级却按空值查成「无可用配置」，所以要把值落到实际显示的那项上。
function useImageConfigs(images, imageId, configId, onChange) {
  const [configs, setConfigs] = useState([]);
  useEffect(() => {
    if (!images.length || images.some(i => i.ID === imageId)) return;
    onChange({ image_id: images[0].ID, config_id: "" });
  }, [imageId, images, onChange]);
  useEffect(() => {
    if (!imageId) { setConfigs([]); return; }
    let c = false;
    api.listConfigs(imageId).then(r => { if (!c) setConfigs(asItems(r)); }).catch(() => { if (!c) setConfigs([]); });
    return () => { c = true; };
  }, [imageId]);
  useEffect(() => {
    if (!imageId || !configs.length) return;
    if (configs.some(c => c.ID === configId)) return;
    onChange({ image_id: imageId, config_id: configs[0].ID });
  }, [imageId, configId, configs, onChange]);
  return configs;
}

const imageOptions = (images) => (images.length ? images.map(i => ({ value: i.ID, label: `${i.Name} · ${i.OSType}` })) : [{ value: "", label: st("noImage") }]);
const configOptions = (configs) => (configs.length ? configs.map(c => ({ value: c.ID, label: c.Name })) : [{ value: "", label: st("noConfig") }]);

function ImageBindingPicker({ images, imageId, configId, onChange, imageLabel, configLabel, configHelp }) {
  useTranslation();
  const imgLabel = imageLabel || st("systemImage");
  const cfgLabel = configLabel || st("bootConfig");
  const configs = useImageConfigs(images, imageId, configId, onChange);
  return (
    <>
      <Field label={imgLabel} required>
        <Select value={imageId || ""} aria-label={imgLabel} onChange={v => onChange({ image_id: v, config_id: "" })} options={imageOptions(images)}/>
      </Field>
      <Field label={cfgLabel} required help={configHelp}>
        <Select value={configId || ""} onChange={v => onChange({ image_id: imageId, config_id: v })} options={configOptions(configs)}/>
      </Field>
    </>
  );
}

// 新加的数据盘必须填全，挂载目标不能和本组其它盘重复。
function checkNewDisks(form) {
  const taken = new Set((form.disks || []).map(d => d.MountTarget.toUpperCase()));
  for (const row of form.newDisks || []) {
    const mount = row.mount_target.trim();
    if (!mount) return st("needMount");
    if (!row.image_id || !row.config_id) return st("needDiskImage", { mount });
    if (taken.has(mount.toUpperCase())) return st("dupMount", { mount });
    taken.add(mount.toUpperCase());
  }
  return "";
}

// nextDriveLetter 取 D: 起第一个没被本组占用的盘符；都占满时留空让操作者填。
function nextDriveLetter(form) {
  const used = new Set([...(form.disks || []).map(d => d.MountTarget), ...(form.newDisks || []).map(r => r.mount_target)].map(m => m.trim().toUpperCase()));
  for (let c = 68; c <= 90; c++) {
    const letter = String.fromCharCode(c) + ":";
    if (!used.has(letter)) return letter;
  }
  return "";
}

let diskKeySeq = 0;

// 分组的数据盘（开机随系统盘一起挂载的镜像 + 配置），在新建 / 编辑弹窗里和分组一起保存。
// 已有的盘只读：后端没有修改接口，要换就移除后重新添加。
function DataDisksEditor({ images, systemImageId, form, setForm, imageName, configName, onCreateImage }) {
  useTranslation();
  const [showHelp, setShowHelp] = useState(false);
  const sysOS = images.find(i => i.ID === systemImageId)?.OSType;
  const dataImages = images.filter(i => i.Purpose === "data" && (!sysOS || i.OSType === sysOS));
  const existing = form.disks || [];
  const added = form.newDisks || [];
  const add = () => setForm(f => ({ ...f, newDisks: [...(f.newDisks || []),
    { key: `new-${++diskKeySeq}`, mount_target: sysOS === "linux" ? "" : nextDriveLetter(f), image_id: "", config_id: "" }] }));
  const removeExisting = (d) => setForm(f => ({ ...f, disks: f.disks.filter(x => x.ID !== d.ID), removedDisks: [...(f.removedDisks || []), d] }));
  const updateRow = (key, patch) => setForm(f => ({ ...f, newDisks: f.newDisks.map(r => (r.key === key ? { ...r, ...patch } : r)) }));
  const removeRow = (key) => setForm(f => ({ ...f, newDisks: f.newDisks.filter(r => r.key !== key) }));
  return (
    <div style={{ marginTop: 4 }}>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
        <div className="card-title">
          <Icons.Disk size={12}/> {st("dataDisk")}
          <button type="button" className="field-help" aria-label={st("dataDiskHelpAria")} aria-expanded={showHelp} onClick={() => setShowHelp(v => !v)}>?</button>
        </div>
        <button className="btn ghost" style={{ padding: "3px 8px" }} disabled={!dataImages.length} onClick={add}><Icons.Plus size={11}/> {st("addDataDisk")}</button>
      </div>
      {showHelp && (
        <div className="hint" style={{ marginBottom: 8 }}>
          {st("dataDiskHelp")}
        </div>
      )}
      <div style={{ background: "var(--bg-0)", border: "1px solid var(--line-soft)", borderRadius: 6, overflow: "hidden" }}>
        <table className="t" style={{ margin: 0 }}>
          <thead><tr><th style={{ width: 96 }}>{st("colMount")}</th><th>{st("colImage")}</th><th>{st("colConfig")}</th><th className="t-actions"></th></tr></thead>
          <tbody>
            {existing.map(d => (
              <tr key={d.ID}>
                <td className="mono" style={{ fontWeight: 600 }}>{d.MountTarget}</td>
                <td className="muted">{imageName(d.ImageID)}</td>
                <td className="muted">{configName(d.ConfigID)}</td>
                <td className="t-actions"><div><button className="btn ghost icon danger" onClick={() => removeExisting(d)} title={st("removeDisk")} aria-label={st("removeDiskAria", { mount: d.MountTarget })}><Icons.Trash size={12}/></button></div></td>
              </tr>
            ))}
            {added.map((row, i) => (
              <NewDiskRow key={row.key} index={i + 1} row={row} images={dataImages} linux={sysOS === "linux"}
                onChange={(patch) => updateRow(row.key, patch)} onRemove={() => removeRow(row.key)}/>
            ))}
            <TableState colSpan={4} empty={!existing.length && !added.length} hint={st("noDataDisks")}/>
          </tbody>
        </table>
      </div>
      {!dataImages.length && (
        <div className="hint" style={{ marginTop: 6 }}>
          {sysOS === "linux" ? st("noDataLinux") : st("noDataWindows")}
          <span style={{ color: "var(--cyan)", cursor: "pointer" }} onClick={onCreateImage}>{st("goImages")}</span>
          {st("sentenceEnd")}
        </div>
      )}
    </div>
  );
}

function NewDiskRow({ index, row, images, linux, onChange, onRemove }) {
  useTranslation();
  const pick = React.useCallback(({ image_id, config_id }) => onChange({ image_id, config_id }), [onChange]);
  const configs = useImageConfigs(images, row.image_id, row.config_id, pick);
  const label = st("newDisk", { n: index });
  return (
    <tr>
      <td><input className="input mono" style={{ width: "100%" }} aria-label={st("newDiskMount", { label })} placeholder={linux ? st("mountLinux") : st("mountWindows")}
        value={row.mount_target} onChange={e => onChange({ mount_target: e.target.value })}/></td>
      <td><Select aria-label={st("newDiskImage", { label })} value={row.image_id || ""} onChange={v => onChange({ image_id: v, config_id: "" })} options={imageOptions(images)}/></td>
      <td><Select aria-label={st("newDiskConfig", { label })} value={row.config_id || ""} onChange={v => onChange({ config_id: v })} options={configOptions(configs)}/></td>
      <td className="t-actions"><div><button className="btn ghost icon danger" onClick={onRemove} title={st("remove")} aria-label={st("removeNewAria", { label })}><Icons.Trash size={12}/></button></div></td>
    </tr>
  );
}

// NetworkStatusLine 在输入时就给出与服务端保存时相同的网络判定。
function NetworkStatusLine({ status, form, network, onFill, toast }) {
  useTranslation();
  const [probe, setProbe] = useState(null); // { ip, reachable, rtt_ms } | { ip, error }
  const [showSnippet, setShowSnippet] = useState(false);
  useEffect(() => { setProbe(null); }, [form.gateway]);
  if (status === "unknown" || !network) return null;
  const range = rangeText(form.start_ip, form.client_max);
  const nets = (network.client_networks || []).join(st("enumSep"));
  const iface = network.client_iface || "?";
  const box = (color, bg, children) => (
    <div style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: "8px 10px", borderRadius: 6, background: bg, color, fontSize: 13, lineHeight: 1.6, marginBottom: 12 }}>
      <span className="dot" style={{ background: color, marginTop: 6, flexShrink: 0 }}/>
      <span style={{ minWidth: 0 }}>{children}</span>
    </div>
  );
  if (status === "same") {
    // 正常只给一行短提示，有问题才给处理说明。
    return box("var(--emerald)", "var(--emerald-soft)", <><b>{st("sameTitle")}</b>{st("sameBody")}</>);
  }
  if (status === "blocked") {
    const sug = network.suggest;
    return box("var(--rose)", "var(--rose-soft)", <>
      <b>{st("blockedTitle")}</b>{st("blockedBody", { iface, nets, range })}<br/>
      {st("blockedFix")}{sug ? <>{st("fillOpen")}<button type="button" className="btn" style={{ padding: "1px 8px", marginLeft: 2 }} onClick={onFill}>{st("fillRange", { range: rangeText(sug.start_ip, Number(form.client_max) || sug.client_max) })}</button>{st("fillClose")}</> : ""}{st("blockedOr")}
    </>);
  }
  const doProbe = async () => {
    const ip = (form.gateway || "").trim();
    if (!ip) { toast(st("toast.needGateway"), "err"); return; }
    try { setProbe(await api.probeNetwork(ip)); } catch (e) { setProbe({ ip, error: e.message || st("toast.probeFailedShort") }); }
  };
  const server = network.boot_host || nets;
  return box("var(--amber)", "var(--amber-soft)", <>
    <b>{st("relayTitle")}</b>{st("relayBody", { range, server })}
    <span style={{ display: "inline-flex", gap: 8, marginLeft: 6 }}>
      <button type="button" className="btn" style={{ padding: "1px 8px" }} onClick={doProbe}>{st("probe")}</button>
      <button type="button" className="btn" style={{ padding: "1px 8px" }} onClick={() => setShowSnippet(v => !v)}>{showSnippet ? st("hideSwitch") : st("showSwitch")}</button>
    </span>
    {probe && (probe.error
      ? <div>{st("probeFailed", { error: probe.error })}</div>
      : probe.reachable
        ? <div>{st("pingOk", { ip: probe.ip, rtt: probe.rtt_ms ? st("pingRtt", { ms: probe.rtt_ms }) : "" })}</div>
        : <div>{st("pingBad", { ip: probe.ip, host: network.boot_host })}</div>)}
    {showSnippet && <pre className="mono" style={{ marginTop: 6, whiteSpace: "pre-wrap", fontSize: 12, color: "var(--fg)" }}>{relaySnippet(network.boot_host || nets)}</pre>}
  </>);
}

window.PageGroups = PageGroups;

export { PageGroups };
