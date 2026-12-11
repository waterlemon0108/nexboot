// 三级模型：镜像 → 配置 → 还原点。镜像靠导入（或新建空数据盘）得到；后端没有发布、回滚、
// 设默认的接口，页面也不提供这些操作。
import React from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n.js';
import { Icons } from '../icons.jsx';
import { useStore } from '../store.jsx';
import { Modal, useConfirm } from '../overlay.jsx';
import { Field, Select, SearchBox, Tip } from '../primitives.jsx';
import { ConfigsTab, RestorePointsTab, ExportModal, loadConfigUsers, UsageCell } from './image-configs.jsx';
import { api } from '../../lib/api.js';
import { fmtDateTime, redName, normMac, fmtMac } from '../../lib/format.js';
import { textFromCode } from '../../lib/text.js';
import { useResource, useMutation, usePolling, onMutation } from '../../lib/hooks.js';
import { InstallationDetails, InstallationPhase, installationOSLabel, installationPhaseLabel, installationShowsProgress } from '../installation.jsx';
const { useState, useEffect, useRef } = React;

function im(key, opts) {
  return i18n.t(`images.${key}`, opts);
}

// 尽力列出引用该对象的分组，删除确认时直接点名；查询失败返回空列表，最终以后端判定为准。
async function groupsReferencing(pick) {
  try {
    const r = await api.listGroups();
    return ((r && r.items) || []).filter(pick).map(g => g.Name);
  } catch {
    return [];
  }
}
function namesClause(names) {
  const list = names.slice(0, 5).join(im("nameSep"));
  return names.length > 5 ? im("nameMore", { list, n: names.length }) : list;
}

const GiB = 1024 ** 3;
const fmtGiB = (b) => `${(Number(b || 0) / GiB).toFixed(1)} GiB`;
// 默认选带图形界面的版本：Server Core 没有桌面，要运维主动选。
const defaultEdition = (editions) => (editions?.find(e => !e.core) || editions?.[0])?.index || 0;

const normalizeImageName = (v) => {
  v = (v || "").trim().toLowerCase();
  let out = "";
  for (const ch of v) {
    if ((ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9") || ch === "_" || ch === "-") {
      out += ch;
    } else if (/\s/.test(ch)) {
      if (out && !out.endsWith("-")) out += "-";
    } else if (out && !out.endsWith("_")) {
      out += "_";
    }
  }
  return out.replace(/^[-_]+|[-_]+$/g, "");
};
const IMAGE_STATE_COLOR = { normal: "emerald", importing: "cyan", error: "rose" };
// 颜色只表示用途（系统盘青、数据盘紫）；系统靠图标形状区分，标签保持中性。
const OS_LABEL = { windows: "Windows", linux: "Linux" };
// 镜像用途：系统盘用来启动，数据盘是挂在旁边的已格式化卷，两者在不同地方选用。
const PURPOSE_COLOR = { system: "cyan", data: "violet" };
const purposeOf = (img) => (img.Purpose === "data" ? "data" : "system");
const HEALTH_CHIP = { ok: "emerald", warn: "amber", block: "rose", unknown: "" };

function imageState(state) {
  if (!IMAGE_STATE_COLOR[state]) return { t: state || "—", c: "" };
  return { t: im(`state.${state}`), c: IMAGE_STATE_COLOR[state] };
}
function purposeText(purpose) {
  return im(purpose === "data" ? "purpose.data" : "purpose.system");
}
function healthMeta(level) {
  const key = Object.prototype.hasOwnProperty.call(HEALTH_CHIP, level) ? level : "unknown";
  return { label: im(`health.${key}`), chip: HEALTH_CHIP[key] };
}

function ImageIcon({ purpose, os }) {
  useTranslation();
  const accent = PURPOSE_COLOR[purpose];
  const osText = OS_LABEL[os] || os || "";
  return (
    <div style={{ width: 44, height: 44, borderRadius: 8, background: `var(--${accent}-soft)`, border: `1px solid oklch(0.55 0.1 ${accent === "violet" ? 290 : 200} / 0.4)`, display: "grid", placeItems: "center", color: `var(--${accent})`, flexShrink: 0 }}
      role="img" aria-label={purpose === "data" ? purposeText("data") : `${osText} ${purposeText("system")}`}>
      {purpose === "data" ? <Icons.Disk size={22}/> : os === "linux" ? <Icons.Linux size={22}/> : os === "windows" ? <Icons.Windows size={20}/> : <Icons.Layers size={22}/>}
    </div>
  );
}

const linkStyle = { background: "none", border: 0, padding: 0, color: "var(--cyan)", font: "inherit", cursor: "pointer" };

// 安装中的镜像在列表里就是一张卡片；失败时直接在卡片上重试或放弃。
// 用的是已登记的客户机时点名称可跳到客户机详情，手填 MAC 的没有详情可看。
function InstallationCard({ session: s, terminal, onOpen, onOpenTerminal, onRetry, onAbandon }) {
  useTranslation();
  const failed = s.phase === "failed";
  const terminalName = String(terminal?.Name || "").trim();
  const errText = textFromCode(s.error_code, s.error_args, s.error);
  const progressText = textFromCode(s.message_code, s.message_args, s.message);
  return (
    <div data-install-card onClick={onOpen} className="card" style={{ padding: 16, cursor: "pointer", borderColor: failed ? "oklch(0.55 0.14 18 / 0.5)" : undefined }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
        <ImageIcon purpose="system" os={s.os_type}/>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="ellip" style={{ fontSize: 14, fontWeight: 600 }} title={s.name}>{s.name}</div>
          <div className="mono meta ellip" style={{ marginTop: 2 }}>
            {im("isoInstall")}{terminal
              ? <><button style={linkStyle} title={im("viewClient")} onClick={e => { e.stopPropagation(); onOpenTerminal(); }}>{im("clientNamed", { name: terminalName || fmtMac(s.mac) })}</button>{terminalName && ` · ${fmtMac(s.mac)}`}</>
              : im("clientNamed", { name: fmtMac(s.mac) })}
          </div>
        </div>
        <InstallationPhase session={s}/>
      </div>
      {failed ? (
        <div style={{ marginTop: 10, color: "var(--rose)", fontSize: 13, overflowWrap: "anywhere", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }} title={errText}>
          {errText || im("installIncomplete")}
        </div>
      ) : (
        <div style={{ marginTop: 10 }}>
          {installationShowsProgress(s) && <div className="bar cyan" style={{ marginBottom: 4 }}><span style={{ width: `${s.progress}%` }}/></div>}
          <div className="meta">{progressText || installationPhaseLabel(s.phase)}</div>
        </div>
      )}
      {failed && (
        <div className="row" style={{ marginTop: 12, justifyContent: "flex-end", gap: 8 }}>
          <button className="btn ghost" onClick={e => { e.stopPropagation(); onAbandon(); }}>{im("abandon")}</button>
          <button className="btn primary" onClick={e => { e.stopPropagation(); onRetry(); }}>{im("retry")}</button>
        </div>
      )}
    </div>
  );
}

function PageImages() {
  const { t } = useTranslation();
  const store = useStore();
  const conf = useConfirm();
  const { route, goto } = store;

  const [tab, setTab] = useState("images"); // images | configs | reductions
  const [purposeF, setPurposeF] = useState("all");
  const [osF, setOsF] = useState("all");
  const [q, setQ] = useState("");
  const [redPick, setRedPick] = useState({ imageId: "", configId: "" });
  const [selImageId, setSelImageId] = useState(null);

  const [modal, setModal] = useState(null); // import | image | export | blank
  // 两条进出路径并存：浏览器受运维上行带宽限制；服务器目录快得多，文件要放到写入节点（VIP 所在）的导入目录。
  const [importMode, setImportMode] = useState("upload");
  const [sources, setSources] = useState(null);
  const [form, setForm] = useState({});
  const [isoStep, setIsoStep] = useState(0);
  const [isoMeta, setIsoMeta] = useState(null);
  const selectedIsoEdition = isoMeta?.editions?.find(e => e.index === Number(form.edition_index));
  const isoWarning = selectedIsoEdition ? textFromCode(selectedIsoEdition.warning_code, selectedIsoEdition.warning_args, selectedIsoEdition.warning) : "";
  const [isoError, setIsoError] = useState("");
  // 第 3 步表单很长，报错放在正文末尾并滚到可见，否则点了按钮像没反应。
  const isoErrorRef = useRef(null);
  useEffect(() => { if (isoError) isoErrorRef.current?.scrollIntoView?.({ block: "nearest" }); }, [isoError]);
  const [isoBusy, setIsoBusy] = useState(false);
  const [isoPools, setIsoPools] = useState([]);
  const [isoClients, setIsoClients] = useState([]);
  const [installDetail, setInstallDetail] = useState(null); // { id, intent }
  // 从一次已有安装「修改设置」时是那次安装；创建前要先清理它。
  const [recreating, setRecreating] = useState(null);
  const [installConflict, setInstallConflict] = useState(null);
  const [importDir, setImportDir] = useState("");
  const [importPoolAvail, setImportPoolAvail] = useState(null); // 字节；null 表示取不到池空间
  // 导入目录在存储池上（<池>/nd/files/imports），剩余空间按它所在的池算。null 表示读不到。
  const [importDirFree, setImportDirFree] = useState(null);
  const [up, setUp] = useState(null); // { name, size, sent, state, error }
  const uploadIdRef = React.useRef("");
  // 当前这次上传的 AbortController 兼作令牌：放弃、关弹窗或重选文件后旧循环立刻失效，不再发片、不再改进度。
  const uploadCtlRef = React.useRef(null);
  const stopUpload = () => { if (uploadCtlRef.current) uploadCtlRef.current.abort(); uploadCtlRef.current = null; };
  useEffect(() => stopUpload, []);
  // 集群下要说清文件传到哪台：上传只能落在当前主机（备机写闸门关闭），运维只看得到 VIP。
  const nodesRes = useResource(() => api.listClusterNodes().catch(() => null), []);
  const nodes = (nodesRes.data && nodesRes.data.items) || [];
  const importPlaceholder = `${importDir || "/tank/imports"}/win11.vmdk`;

  const { data: imgData, loading, error, reload: loadImages } = useResource(() => api.listImages(), []);
  // 后端按 ID（取自名称）排；这里系统盘在前、数据盘在后，各自按创建时间先后。
  const images = [...((imgData && imgData.items) || [])].sort((a, b) =>
    (purposeOf(a) === purposeOf(b) ? 0 : purposeOf(a) === "system" ? -1 : 1)
    || ((Date.parse(a.CreatedAt) || 0) - (Date.parse(b.CreatedAt) || 0))
    || String(a.Name || "").localeCompare(String(b.Name || "")));
  const { busy, run } = useMutation(store.toast);
  const installationsRes = useResource(() => api.listInstallations(), []);
  const installations = installationsRes.data?.items || [];
  const pendingInstalls = installations.filter(s => !["ready", "cancelled"].includes(s.phase));
  const installMacs = pendingInstalls.map(s => normMac(s.mac)).join(",");
  const installTerminalsRes = useResource(() => (installMacs ? api.listTerminals() : Promise.resolve(null)), [installMacs]);
  const terminalByMac = Object.fromEntries((installTerminalsRes.data?.items || []).map(t => [normMac(t.MAC), t]));
  // 后端会拒绝这些客户机，向导里提前置灰；修改原安装的设置时，原来那台仍可选。
  const isoClientBlocked = (client) => {
    const busy = pendingInstalls.find(s => s.id !== recreating?.id && normMac(s.mac) === normMac(client.MAC));
    return busy ? im("installingNamed", { name: busy.name }) : client.State === "online" ? im("running") : client.IsSuper ? im("superClient") : "";
  };
  usePolling(installationsRes.reload, { intervalMs: 3000, active: pendingInstalls.some(s => s.phase !== "failed") });
  const published = installations.filter(s => s.phase === "ready").map(s => s.id).join(",");
  useEffect(() => { if (published) loadImages(); }, [published, loadImages]);

  const filtered = images.filter(i => (purposeF === "all" || purposeOf(i) === purposeF)
    && (osF === "all" || i.OSType === osF)
    && (!q || String(i.Name || "").toLowerCase().includes(q.toLowerCase())));
  const installCards = pendingInstalls.filter(s => purposeF !== "data"
    && (osF === "all" || s.os_type === osF)
    && (!q || String(s.name || "").toLowerCase().includes(q.toLowerCase())));
  const showReductions = (imageId, configId) => { setRedPick({ imageId, configId }); setModal(null); setTab("reductions"); };
  const selImage = images.find(i => i.ID === selImageId) || null;

  // 有镜像在导入时轮询列表，让卡片自动变成就绪；卡片进度条用 store.tasks（已 3 秒轮询）。
  usePolling(loadImages, { intervalMs: 3000, active: images.some(i => i.State === "importing") });
  const importTaskOf = (imageId) =>
    store.tasks.find(k => k.target === imageId && (k.status === "running" || k.status === "waiting"));

  // 筛选结果变化时保持选中项有效
  useEffect(() => {
    if (!filtered.length) { if (selImageId) setSelImageId(null); return; }
    if (!filtered.some(i => i.ID === selImageId)) setSelImageId(filtered[0].ID);
  }, [images, purposeF, osF, q]); // eslint-disable-line

  // 来自全局搜索或分组页的深链，每次跳转只消费一次；按 params 对象认，再跳同一镜像仍会打开。
  // images 每次渲染都是新数组，不能当依赖，否则详情关掉马上又被弹开。
  const imagesLoaded = !!imgData;
  const deepLinkSeen = useRef(null);
  useEffect(() => {
    if (!route.params.imageId || !imagesLoaded || deepLinkSeen.current === route.params) return;
    deepLinkSeen.current = route.params;
    if (images.some(i => i.ID === route.params.imageId)) {
      setSelImageId(route.params.imageId);
      if (route.params.tab === "reductions") {
        showReductions(route.params.imageId, route.params.configId || "");
      } else {
        setModal("image");
      }
    }
  }, [route.params, imagesLoaded]); // eslint-disable-line

  // ── 镜像操作 ──────────────────────────────────────────────────────────────
  const baseName = (n) => (n || "").split("/").pop().replace(/\.(zfs\.gz|zfs|gzip|vmdk|vhdx|vhd|qcow2|qcow|vdi|raw|img|iso)$/i, "");
  const openImageDetail = (imageId) => {
    setSelImageId(imageId);
    setModal("image");
  };
  const setPurpose = async (purpose) => {
    if (!selImage || purpose === purposeOf(selImage)) return;
    await run(() => api.setImagePurpose(selImage.ID, { purpose }), im("purposeChanged", { name: selImage.Name, purpose: purposeText(purpose) }), { reload: loadImages, errMsg: im("purposeChangeFailed") });
  };
  const openBlank = () => { setForm({ name: "", size_gib: 100, filesystem: "ntfs", label: "" }); setModal("blank"); };
  const doCreateBlank = async () => {
    const name = (form.name || "").trim();
    if (!name) { store.toast(im("needDataName"), "err"); return; }
    const gib = Number(form.size_gib);
    if (!(gib >= 1)) { store.toast(im("sizeMin"), "err"); return; }
    // 名称原样提交，服务端折成 ASCII 数据集 ID；卷标只在填写时提交，留空即同名称。
    const body = { name, size_bytes: Math.round(gib * GiB), filesystem: form.filesystem || "ntfs" };
    const label = (form.label || "").trim();
    if (label) body.label = label;
    if (await run(() => api.createBlankImage(body),
      im("blankSubmitted", { name }), { reload: loadImages, errMsg: im("createFailed") })) setModal(null);
  };
  const openImport = async (kind = "import", original = null) => {
    setRecreating(original); setInstallConflict(null);
    setForm(original ? {name:original.name, source_path:original.source_path, edition_index:original.edition_index, size_gib:original.size_gib, mac:original.mac, ip:original.ip, netmask:original.netmask, gateway:original.gateway, dns1:original.dns1, username:original.username, password:''} : { name: "", source_path: "", os_type: "windows", purpose: "system", username: "nexboot", password: "", netmask: "255.255.255.0" });
    setIsoStep(0); setIsoMeta(null); setIsoError("");
    setImportMode(original ? "server" : "upload"); setSources(null);
    setUp(null); uploadIdRef.current = "";
    setImportDir(""); setImportPoolAvail(null); setImportDirFree(null);
    setModal(kind);
    if (kind === "iso") {
      try {
        const [p, t, roster] = await Promise.all([api.listPools(), api.listTerminals(), api.listClusterNodes().catch(() => null)]);
        // 安装文件和安装盘都在应答这台上，只能选它的池；单机没有名册，不用筛。
        const localNode = (roster?.items || []).find(n => n.is_self)?.id;
        const pools = (p?.items || []).filter(p => p.Role === 'data' && (!localNode || p.ServerID === localNode));
        setIsoPools(pools); setIsoClients(t?.items || []);
      } catch (e) { setIsoError(e.message || im("poolsClientsFailed")); }
    }
    if (original) {
      try { const r = await api.listInstallationSources(); setSources({...r, items:(r.items || []).map(f => ({...f,size:f.size_bytes,format:'ISO'}))}); }
      catch (e) { setSources({items:[],error:e.message}); }
      // 直接停在「设置系统」：识别大文件要半分钟左右，期间说明在做什么；识别不了再退回第 1 步。
      setIsoBusy(true); setIsoStep(1);
      try {
        const meta = await api.inspectInstallationISO(original.source_path);
        setIsoMeta(meta);
        setForm(f => ({...f, size_gib: Math.max(Number(f.size_gib) || 0, meta.recommended_size_gib), edition_index: meta.editions?.some(e => e.index === Number(f.edition_index)) ? Number(f.edition_index) : defaultEdition(meta.editions)}));
      } catch (e) { setIsoStep(0); setIsoError(im("originalIsoBad", { detail: e.message || im("reselectIso") })); }
      finally { setIsoBusy(false); }
    }
    try {
      const r = await api.listImportSources();
      setImportDir((r && r.import_dir) || "");
      setImportPoolAvail(r && typeof r.pool_available === "number" ? r.pool_available : null);
      setImportDirFree(r && typeof r.import_dir_free === "number" ? r.import_dir_free : null);
    } catch {
      // 取不到池空间时照常上传，只是少了提前拦截。
    }
  };
  // 分片 8 MiB：太小则往返开销盖过传输，太大则每次失败重传量大，几十 G 的传输里失败是常态。
  const CHUNK = 8 * 1024 * 1024;

  // 从本机分片上传镜像文件，支持断点续传：每片声明起点，断开后先问服务器已收到多少再接着传。
  const uploadFile = async (file) => {
    if (!file) return;
    if ((modal === "iso") !== /\.iso$/i.test(file.name)) {
      setUp({name: file.name, size: file.size, sent: 0, state: "error", error: modal === "iso" ? im("needIso") : im("isoUseWizard")});
      return;
    }
    // 池装不下就当场拒绝，否则传完几十 G 才在导入时被拒。
    if (importPoolAvail != null && file.size > importPoolAvail) {
      setUp({ name: file.name, size: file.size, sent: 0, state: "error",
        error: im("poolTooSmall", { file: fmtGiB(file.size), free: fmtGiB(importPoolAvail) }) });
      return;
    }
    if (importDirFree != null && file.size > importDirFree) {
      setUp({ name: file.name, size: file.size, sent: 0, state: "error",
        error: im("importDirFull", { dir: importDir, free: fmtGiB(importDirFree), file: fmtGiB(file.size) }) });
      return;
    }
    stopUpload();
    const ctl = new AbortController();
    uploadCtlRef.current = ctl;
    const live = () => uploadCtlRef.current === ctl;
    setUp({ name: file.name, size: file.size, sent: 0, state: "uploading", error: "" });
    let session;
    try {
      // 带上修改时间，服务端据此区分「同一个文件重选」和「同名同大小的另一个文件」，续错会拼出坏文件。
      session = await api.beginUpload({ file_name: file.name, size_bytes: file.size, last_modified: file.lastModified });
    } catch (e) {
      if (live()) setUp(u => ({ ...u, state: "error", error: e.message || im("uploadStartFailed") }));
      return;
    }
    if (!live()) return;
    uploadIdRef.current = session.upload_id;
    let offset = session.received || 0;
    // 续传时进度条从断点起画，不先显示 0%。
    if (offset > 0) setUp(u => ({ ...u, sent: offset }));
    let retriesLeft = 5;
    while (offset < file.size && live()) {
      const blob = file.slice(offset, Math.min(offset + CHUNK, file.size));
      try {
        const r = await api.uploadChunk(session.upload_id, offset, blob, ctl.signal);
        if (!live()) return;
        offset = typeof r.received === "number" ? r.received : offset + blob.size;
        setUp(u => ({ ...u, sent: offset }));
        if (r.complete) {
          // 上传完成后就是普通的导入源路径，后续照常导入。
          setForm(prev => ({ ...prev, source_path: r.path || "",
            name: prev.name || normalizeImageName(baseName(file.name)) }));
          setUp(u => ({ ...u, sent: file.size, state: "done" }));
          return;
        }
      } catch (e) {
        if (!live()) return;
        if (retriesLeft-- <= 0) {
          setUp(u => ({ ...u, state: "error", error: e.message || im("uploadInterrupted") }));
          return;
        }
        // 断开后先问服务器已收到多少再续，否则可能重写或跳过一段，留下长度正确但内容损坏的文件。
        try {
          const st = await api.uploadStatus(session.upload_id);
          if (!live()) return;
          offset = typeof st.received === "number" ? st.received : offset;
          setUp(u => ({ ...u, sent: offset }));
        } catch (e2) {
          if (!live()) return;
          setUp(u => ({ ...u, state: "error", error: e2.message || im("uploadSessionDead") }));
          return;
        }
      }
    }
  };

  const cancelUpload = async () => {
    const id = uploadIdRef.current;
    uploadIdRef.current = "";
    stopUpload();
    setUp(null);
    if (id) { try { await api.abortUpload(id); } catch { /* 放弃即可，不必打扰用户 */ } }
  };

  // 关弹窗只停本地循环、保留服务端会话，重选同一个文件还能续传；「放弃」才作废会话。
  const closeImport = () => { stopUpload(); setModal(null); };
  // Esc、点遮罩、取消都走这里：截图工具常用 Esc 退出，上传中先问一句，免得几 G 的上传悄悄停掉。
  const requestCloseImport = async () => {
    if (up && up.state === "uploading" && !(await conf.ask({ title: im("interruptTitle"), confirmText: im("interrupt"),
      message: im("interruptMessage", { sent: fmtGiB(up.sent), size: fmtGiB(up.size) }) }))) return;
    closeImport();
  };

  const loadImportSources = async () => {
    try {
      const r = await (modal === "iso" ? api.listInstallationSources() : api.listImportSources());
      setSources(modal === "iso" ? {...r, items: (r.items || []).map(f => ({...f, size: f.size_bytes, format: "ISO"}))} : {...r, items: (r.items || []).filter(f => !/\.iso$/i.test(f.name))});
    }
    catch (e) { setSources({ items: [], import_dir: "", node: "", error: e.message }); }
  };

  const advanceISO = async () => {
    setIsoError("");
    if (isoStep === 0) {
      setIsoBusy(true);
      try {
        const meta = await api.inspectInstallationISO(form.source_path);
        setIsoMeta(meta);
        setForm(f => ({...f, name: f.name || normalizeImageName(baseName(f.source_path)), size_gib: Math.max(Number(f.size_gib) || 0, meta.recommended_size_gib), edition_index: meta.editions?.some(e => e.index === Number(f.edition_index)) ? Number(f.edition_index) : defaultEdition(meta.editions)}));
        setIsoStep(1);
      } catch (e) { setIsoError(e.message || im("isoUnrecognized")); }
      finally { setIsoBusy(false); }
      return;
    }
    if (!isoPools.length) { setIsoError(im("noDataPool")); return; }
    const passwordLen = (form.password || "").length;
    const missing = !form.name?.trim() ? im("needImageName")
      : !form.username?.trim() ? im("needAccount")
      : passwordLen < 8 ? im("passwordMin", { n: passwordLen })
      : !(Number(form.size_gib) >= isoMeta.recommended_size_gib) ? im("diskMin", { n: isoMeta.recommended_size_gib }) : "";
    if (missing) { setIsoError(missing); return; }
    if (isoStep === 1) { setIsoStep(2); return; }
    if (!form.mac?.trim() || !form.ip?.trim()) { setIsoError(im("needMacIp")); return; }
    setIsoBusy(true);
    try {
      if (recreating && recreating.phase !== "cancelled") {
        const next = await api.cancelInstallation(recreating.id);
        if (next.phase !== "cancelled") { setIsoError(im("closeClient", { mac: fmtMac(recreating.mac) })); return; }
        setRecreating(next);
      }
      await api.createInstallation({source_path: form.source_path, source_fingerprint: isoMeta.fingerprint, edition_index: Number(form.edition_index), name: form.name.trim(), size_gib: Number(form.size_gib), mac: form.mac.trim(), ip: form.ip.trim(), netmask: form.netmask, gateway: form.gateway || "", dns1: form.dns1 || "", username: form.username.trim(), password: form.password});
      onMutation.emit();
      await installationsRes.reload();
      setModal(null); setForm({}); setRecreating(null);
      store.toast(im("installStarted", { mac: form.mac.trim() }), "ok");
    } catch (e) {
      setIsoError(e.message || im("installCreateFailed"));
      const current = await api.listInstallations().catch(() => null);
      const mac = String(form.mac || '').replace(/[^a-z0-9]/gi,'').toUpperCase();
      setInstallConflict(current?.items?.find(s => !['ready','cancelled'].includes(s.phase) && (s.mac === mac || s.name === form.name.trim())) || null);
    }
    finally { setIsoBusy(false); }
  };

  const recreateSeen = useRef(null);
  useEffect(() => {
    const id = route.params.recreateInstallationId;
    if (!id || recreateSeen.current === route.params) return;
    recreateSeen.current = route.params;
    api.getInstallation(id).then(s => { setTab('images'); openImport('iso', s); }).catch(e => store.toast(e.message,'err'));
  }, [route.params]); // eslint-disable-line

  const doImport = async () => {
    const name = (form.name || "").trim(), source = (form.source_path || "").trim();
    if (!name) { store.toast(im("needImportName"), "err"); return; }
    if (!source) {
      store.toast(importMode === "server" ? im("pickServerFile")
        : up && up.state === "uploading" ? im("stillUploading")
        : up && up.state === "error" ? im("uploadFailedPick")
          : im("pickImageFile"), "err");
      return;
    }
    const normalizedName = normalizeImageName(name);
    if (!normalizedName) { store.toast(im("nameChars"), "err"); return; }
    // 机器算出的名称直接规范化，不退回让用户重填。
    if (normalizedName !== name) {
      setForm(prev => ({ ...prev, name: normalizedName }));
      store.toast(im("nameNormalized", { name: normalizedName }), "info");
    }
    // 刚上传的源文件导完就删，留着白占几十 G；运维自己放的文件不走这条路，不会被误删。
    if (await run(() => api.importImage({ name: normalizedName, source_path: source, os_type: form.os_type,
      purpose: form.purpose || "system", delete_source_after: importMode === "upload" }),
      im("importSubmitted", { name: normalizedName }), { reload: loadImages, errMsg: im("importFailed") })) setModal(null);
  };
  const doDeleteImage = async () => {
    if (!selImage) return;
    const refs = await groupsReferencing(g => g.SystemImageID === selImage.ID);
    if (refs.length) {
      await conf.ask({ title: im("cannotDeleteImage"), notice: true,
        message: im("imageInUse", { name: selImage.Name, groups: namesClause(refs) }) });
      return;
    }
    const ok = await conf.ask({ title: im("deleteImage"), danger: true,
      message: im("deleteImageMessage", { name: selImage.Name }) });
    if (!ok) return;
    // 删除后选中会落到列表里下一个镜像，不关弹窗就变成了别的镜像的详情。
    if (await run(() => api.deleteImage(selImage.ID), im("imageDeleted"), { reload: loadImages, errMsg: im("deleteFailed") })) setModal(null);
  };

  const serverDirHint = () => {
    if (!sources) return im("serverReading");
    const head = sources.node
      ? im("serverHintNode", { node: sources.node, dir: sources.import_dir })
      : im("serverHintHost", { dir: sources.import_dir });
    return head
      + (modal === "iso" ? im("serverIsoKeep") : im("serverHaFail"))
      + (sources.pool_available != null ? im("poolFree", { size: fmtGiB(sources.pool_available) }) : "");
  };
  const localUploadHint = () => {
    const head = nodes.length > 1 ? im("uploadCluster") : (modal === "iso" ? im("uploadIsoReady") : im("uploadReady"));
    return head + im("uploadResume")
      + (importDirFree != null ? im("importDirFree", { dir: importDir, size: fmtGiB(importDirFree) }) : "")
      + (importPoolAvail != null ? im("poolFree", { size: fmtGiB(importPoolAvail) }) : "");
  };

  return (
    <div className="fade-in" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="tabs" style={{flexWrap:'wrap'}}>
        {[["images", im("tabImages"), images.length], ["configs", im("tabConfigs")], ["reductions", im("tabRestore")]].map(([v, label, n]) => (
          <div key={v} role="button" className={`tab ${tab === v ? "active" : ""}`} onClick={() => setTab(v)}>
            {label}{n != null && <span className="count">{n}</span>}
          </div>
        ))}
        <div style={{ flex: 1 }}/>
        {tab === "images" && <>
          <button className="btn" style={{ marginBottom: 6 }} onClick={openBlank}><Icons.Disk size={12}/> {im("newDataDisk")}</button>
          <button className="btn" style={{ marginBottom: 6, marginLeft: 6 }} onClick={() => openImport("iso")}>{im("createFromIso")}</button>
          <button className="btn primary" style={{ marginBottom: 6, marginLeft: 6 }} onClick={() => openImport()}><Icons.Plus size={12}/> {im("importImage")}</button>
        </>}
      </div>

      {tab === "configs" && <ConfigsTab images={images} onShowReductions={showReductions}/>}
      {tab === "reductions" && <RestorePointsTab images={images} imageId={redPick.imageId} configId={redPick.configId}
        onPick={(imageId, configId) => setRedPick({ imageId, configId })}/>}

      {tab === "images" && <div className="row" style={{ gap: 8 }}>
        <Select aria-label={im("filterPurpose")} value={purposeF} onChange={setPurposeF} style={{ width: "auto", minWidth: 140 }}
          options={[{ value: "all", label: im("allPurposes") }, { value: "system", label: purposeText("system") }, { value: "data", label: purposeText("data") }]}/>
        <Select aria-label={im("filterOs")} value={osF} onChange={setOsF} style={{ width: "auto", minWidth: 130 }}
          options={[{ value: "all", label: im("allSystems") }, { value: "windows", label: "Windows" }, { value: "linux", label: "Linux" }]}/>
        <SearchBox value={q} onChange={setQ} placeholder={im("searchImages")}/>
      </div>}

      {tab === "images" && installationsRes.error && (
        <div role="alert" aria-label={im("installProgressFailed")} className="hint">
          {im("installProgressDetail", { error: installationsRes.error })} <button className="btn" onClick={installationsRes.reload}>{im("retry")}</button>
        </div>
      )}
      {installDetail && <InstallationDetails key={installDetail.id} id={installDetail.id} intent={installDetail.intent}
        onClose={() => setInstallDetail(null)} onChanged={installationsRes.reload}
        onEditSettings={sess => { setInstallDetail(null); openImport("iso", sess); }}/>}
      {tab === "images" &&       <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(330px, 1fr))", gap: 12, alignContent: "start" }}>
        {installCards.map(sess => (
          <InstallationCard key={sess.id} session={sess} terminal={terminalByMac[normMac(sess.mac)]} onOpenTerminal={() => goto("terminals", { terminalId: terminalByMac[normMac(sess.mac)].ID })}
            onOpen={() => setInstallDetail({ id: sess.id })}
            onRetry={() => setInstallDetail({ id: sess.id, intent: "retry" })} onAbandon={() => setInstallDetail({ id: sess.id, intent: "abandon" })}/>
        ))}
        {filtered.map(img => {
          const active = selImageId === img.ID;
          const osName = OS_LABEL[img.OSType] || img.OSType || "—";
          const st = imageState(img.State);
          return (
            <div key={img.ID} onClick={() => openImageDetail(img.ID)} className="card" style={{
              padding: 16, cursor: "pointer",
              borderColor: active ? "oklch(0.55 0.10 200 / 0.5)" : undefined,
              boxShadow: active ? "0 0 0 1px var(--cyan)" : undefined,
            }}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                <ImageIcon purpose={purposeOf(img)} os={img.OSType}/>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="ellip" style={{ fontSize: 14, fontWeight: 600 }}>{img.Name}</div>
                  {/* 同时给逻辑大小和实占：只给一个数会被读成「这个镜像占了池这么多」。 */}
                  <div className="mono meta" style={{ marginTop: 2 }}>{im("logicalUsed", { size: fmtGiB(img.Size), used: img.Used == null ? "—" : fmtGiB(img.Used) })}</div>
                </div>
                <span className={`chip ${st.c}`}>{img.State === "importing" && <span className="dot cyan"/>}{st.t}</span>
              </div>
              {img.State === "importing" && (() => {
                const task = importTaskOf(img.ID);
                return (
                  <div style={{ marginTop: 10 }} onClick={e => { e.stopPropagation(); goto("tasks"); }} title={im("viewTaskTitle")}>
                    <div className="bar cyan"><span style={{ width: `${task?.progress || 0}%` }}/></div>
                    <div className="meta" style={{ marginTop: 4 }}>{task ? im("importingProgress", { n: task.progress }) : im("importQueued")}{im("viewTaskSuffix")}</div>
                  </div>
                );
              })()}
              <div style={{ marginTop: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }} className="meta">
                <span className="row" style={{ gap: 6 }}>
                  <span className="chip">{osName}</span>
                  <span className={`chip ${PURPOSE_COLOR[purposeOf(img)]}`}>{purposeText(purposeOf(img))}</span>
                </span>
                <span className="mono">{fmtDateTime(img.CreatedAt)}</span>
              </div>
            </div>
          );
        })}
        {!filtered.length && !installCards.length && (
          <div className="card" style={{ padding: 40, textAlign: "center", color: "var(--fg-faint)", fontSize: 13, gridColumn: "1 / -1" }}>
            {loading ? im("loading") : error ? im("loadFailed", { error }) : images.length ? im("noMatch") : im("noImages")}
          </div>
        )}
      </div>}

      <Modal open={modal === "image"} onClose={() => setModal(null)} title={selImage ? selImage.Name : im("imageDetail")} size="lg"
        footer={selImage && <>
          <button className="btn" onClick={() => setModal("export")}><Icons.Download size={12}/> {im("exportImage")}</button>
          <button className="btn danger" onClick={doDeleteImage}><Icons.Trash size={12}/> {im("deleteImage")}</button>
        </>}>
        {!selImage ? (
          <div style={{ padding: "4px 0", fontSize: 13, color: "var(--fg-faint)" }}>{im("noneSelected")}</div>
        ) : (
          <>
            <div className="row" style={{ gap: 10, marginBottom: 12, fontSize: 13 }}>
              <span className="lbl">{im("purposeLabel")}</span>
              <Select value={purposeOf(selImage)} aria-label={im("purposeAria")} onChange={setPurpose} style={{ width: "auto", minWidth: 160 }}
                options={[{ value: "system", label: purposeText("system") }, { value: "data", label: purposeText("data") }]}/>
              <span className="hint">{im("purposeLocked", { origin: selImage.Origin === "blank" ? im("originBlank") : im("originImported") })}</span>
            </div>
            {purposeOf(selImage) === "system" && <ImageHealthCard imageId={selImage.ID}/>}
            {purposeOf(selImage) === "system" && selImage.OSType === "windows" && <RecoveryEnvironment imageId={selImage.ID}/>}

            <ConfigOverview image={selImage} onManage={(cfg) => showReductions(selImage.ID, cfg.ID)}/>
          </>
        )}
      </Modal>

      {/* 导入镜像 */}
      {modal === "export" && selImage && <ExportModal busy={busy} run={run} onClose={() => setModal("image")}
        title={im("exportTitle", { name: selImage.Name })}
        source={im("exportSource")}
        ticket={(gzip) => api.exportImageTicket(selImage.ID, gzip)}
        toDir={() => api.exportImage(selImage.ID)}/>}

      <Modal open={modal === "import" || modal === "iso"} onClose={() => !busy && !isoBusy && requestCloseImport()} title={modal === "iso" ? im("isoTitle") : im("importTitle")}
        footer={<><button className="btn" disabled={busy || isoBusy} onClick={requestCloseImport}>{t("common.cancel")}</button>
          {modal === "iso" && isoStep > 0 && <button className="btn" disabled={isoBusy} onClick={() => {setIsoError("");setIsoStep(isoStep-1);}}>{im("previous")}</button>}
          {/* 源路径要上传完成才有，传完之前按钮禁用并说明在等什么。 */}
          <button className="btn primary" onClick={modal === "iso" ? advanceISO : doImport}
            disabled={busy || isoBusy || (isoStep === 0 && (importMode === "server" ? !form.source_path : (!up || up.state !== "done")))}>
            {isoBusy ? im("working") : modal === "iso" ? [im("isoRecognize"), im("next"), im("createInstall")][isoStep] : busy ? im("submitting") : importMode === "upload" && up && up.state === "uploading" ? im("uploading") : im("import")}
          </button></>}>
        {modal === "iso" && <>
          <ol aria-label={im("stepsLabel")} className="row" style={{ listStyle: "none", margin: "0 0 12px", padding: 0, gap: 6, flexWrap: "wrap" }}>
            {[im("stepFile"), im("stepSystem"), im("stepClient")].map((label, i) => (
              <li key={label} aria-current={i === isoStep ? "step" : undefined} className={`chip ${i === isoStep ? "cyan" : i < isoStep ? "emerald" : ""}`}>{i + 1} {label}</li>
            ))}
          </ol>
          {recreating && <p className="hint">{im("reusedSettings")}{recreating.phase !== "cancelled" ? im("reusedCleanup") : ""}{im("reusedEnd")}</p>}
          {isoStep === 0 && <p className="hint row" style={{ gap: 6 }}>{im("supported")}
            <Tip label={im("requirementsLabel")} text={im("requirements")}/></p>}
        </>}
        {modal !== "iso" && <Field label={im("imageName")} required><input className="input" style={{ width: "100%" }} value={form.name || ""} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Win11-Pro-2026Q1"/></Field>}
        {(modal !== "iso" || isoStep === 0) && <>
        {recreating && form.source_path && <p className="hint mono" style={{overflowWrap:'anywhere'}}>{im("originalFile", { path: form.source_path })}</p>}
        {/* 两条路的取舍见 importMode 处注释；服务器目录这条必须写明是哪台。 */}
        <div className="row" style={{ gap: 0, marginBottom: 10 }}>
          <div className="btn-group">
            <button type="button" className={`btn ${importMode === "upload" ? "primary" : ""}`}
              onClick={() => setImportMode("upload")}>{im("fromLocal")}</button>
            <button type="button" className={`btn ${importMode === "server" ? "primary" : ""}`}
              onClick={() => { setImportMode("server"); loadImportSources(); }}>{im("fromServer")}</button>
          </div>
        </div>
        {importMode === "server" ? (
          <Field label={im("serverFile")} required hint={serverDirHint()}>
            <div role="radiogroup" aria-label={im("serverFiles")} style={{ border: "1px solid var(--line)", borderRadius: 6, maxHeight: 220, overflowY: "auto" }}>
              {(sources?.items || []).length === 0 && (
                <div className="hint" style={{ padding: 12 }}>
                  {sources?.error || (sources ? im("serverEmpty") : im("serverLoading"))}
                </div>
              )}
              {(sources?.items || []).map(f => {
                const picked = form.source_path === f.path;
                return (
                  <button type="button" role="radio" aria-checked={picked} className="btn ghost" key={f.path} onClick={() => setForm({ ...form, source_path: f.path })}
                    style={{ padding: "8px 12px", cursor: "pointer", display: "flex", gap: 10, alignItems: "center",
                      width:"100%", textAlign:"left",
                      background: picked ? "var(--cyan-soft)" : undefined,
                      boxShadow: picked ? "inset 3px 0 0 var(--cyan)" : undefined }}>
                    <span aria-hidden="true" style={{ width: 14, display: "inline-grid", placeItems: "center", color: "var(--cyan)" }}>{picked && <Icons.Check size={14}/>}</span>
                    <span className="mono" style={{ flex: 1, color: picked ? "var(--cyan)" : undefined }}>{f.name}</span>
                    <span className="chip">{f.format}</span>
                    <span className="meta mono">{fmtGiB(f.size)}</span>
                  </button>
                );
              })}
            </div>
          </Field>
        ) : (
          <Field label={im("localFile")} required hint={localUploadHint()}>
            <input className="input" type="file" style={{ width: "100%" }} disabled={up && up.state === "uploading"}
              accept={modal === "iso" ? ".iso" : undefined} onChange={e => uploadFile(e.target.files && e.target.files[0])}/>
            {up && (
              <div style={{ marginTop: 10 }}>
                <div className="row" style={{ justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}>
                  <span className="mono muted" title={up.name} style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{up.name}</span>
                  <span className="mono" style={{ flexShrink: 0 }}>{up.size ? Math.floor((up.sent / up.size) * 100) : 0}%</span>
                </div>
                <div className={`bar ${up.state === "error" ? "rose" : up.state === "done" ? "emerald" : "cyan"}`}>
                  <span style={{ width: `${up.size ? (up.sent / up.size) * 100 : 0}%` }}/>
                </div>
                <div className="row" style={{ justifyContent: "space-between", marginTop: 6 }}>
                  <span className={up.state === "error" ? "" : "meta"} style={up.state === "error" ? { color: "var(--rose)", fontSize: 13 } : undefined}>
                    {up.state === "done" ? (modal === "iso" ? im("uploadDoneIso") : im("uploadDone"))
                      : up.state === "error" ? up.error
                        : `${fmtGiB(up.sent)} / ${fmtGiB(up.size)}`}
                  </span>
                  {up.state === "uploading" && (
                    <button className="btn ghost" style={{ padding: "2px 8px" }} onClick={cancelUpload}>{im("abandon")}</button>
                  )}
                </div>
              </div>
            )}
          </Field>
        )}

        </>}
        {modal === "iso" && isoStep > 0 && <p><strong>{installationOSLabel(isoMeta || {})}{isoMeta?.distribution === "ubuntu-desktop" ? im("desktopEdition") : isoMeta?.distribution === "ubuntu-server" ? im("serverEdition") : ""} · x64</strong></p>}
        {modal === "iso" && isoStep > 0 && isoWarning && <p className="hint" role="status" aria-label={im("isoCompat")} style={{color:"var(--amber)"}}>{im("isoCompatPrefix")}{isoWarning}</p>}
        {modal === "iso" && isoStep === 1 && !isoMeta && <p className="hint" role="status">{im("reinspecting", { file: baseName(form.source_path) })}</p>}
        {modal === "iso" && isoStep === 1 && isoMeta && <>
          {isoMeta?.editions?.length > 0 && <Field label={im("edition")} required><Select aria-label={im("edition")} value={String(form.edition_index)} onChange={v => setForm({...form,edition_index:v})} options={isoMeta.editions.map(e => ({value:String(e.index), label:e.core ? im("editionCore", { name: e.name }) : e.name}))}/></Field>}
          <Field label={im("imageName")} required><input style={{width:"100%"}} className="input" aria-label={im("imageName")} value={form.name || ""} onChange={e => setForm({...form,name:e.target.value})}/></Field>
          {/* 安装文件和安装盘都在当前主机上，池由主机唯一确定，只做说明不让选。 */}
          <p className="hint">{isoPools[0] ? im("installPool", { name: isoPools[0].Name }) + (isoPools[0].Capacity ? im("installPoolFree", { size: fmtGiB(Math.max(0, isoPools[0].Capacity - (isoPools[0].Used || 0))) }) : "") : im("noDataPool")}</p>
          <Field label={im("systemDisk")} required><input style={{width:"100%"}} className="input mono" type="number" aria-label={im("systemDiskAria")} min={isoMeta.recommended_size_gib} value={form.size_gib || ""} onChange={e => setForm({...form,size_gib:e.target.value})}/></Field>
          <Field label={im("account")} required><input style={{width:"100%"}} className="input" autoComplete="off" aria-label={im("account")} value={form.username || ""} onChange={e => setForm({...form,username:e.target.value})}/></Field>
          <Field label={im("password")} required hint={form.password && form.password.length < 8
            ? <span style={{color:"var(--rose)"}}>{im("passwordShort", { n: form.password.length })}</span>
            : im("passwordHint")}><input style={{width:"100%"}} className="input" type="password" autoComplete="new-password" aria-label={im("password")} value={form.password || ""} onChange={e => setForm({...form,password:e.target.value})}/></Field>
        </>}
        {modal === "iso" && isoStep === 2 && <>
          <Field label={im("installClient")} hint={im("installClientHint")}><Select aria-label={im("installClient")} value={form.terminal_id || ""} onChange={v => {const client=isoClients.find(c => c.ID === v);setForm({...form,terminal_id:v,mac:client?.MAC || "",ip:client?.IP || ""});}} options={[{value:"",label:im("manualMacIp")},...isoClients.map(client => {const why = isoClientBlocked(client); const name = client.Name || im("unnamed"); return {value:client.ID,label:why ? im("clientOptionBlocked", { name, mac: fmtMac(client.MAC), why }) : im("clientOption", { name, mac: fmtMac(client.MAC) }),disabled:!!why};})]}/></Field>
          <Field label={im("clientMac")} required><input style={{width:"100%"}} className="input mono" aria-label={im("clientMac")} placeholder="70:70:FC:05:87:A2" value={form.mac || ""} onChange={e => setForm({...form,mac:e.target.value})}/></Field>
          <Field label={im("installIp")} required hint={im("installIpHint")}><input style={{width:"100%"}} className="input mono" aria-label={im("installIp")} value={form.ip || ""} onChange={e => setForm({...form,ip:e.target.value})}/></Field>
          <Field label={im("netmask")} required><input style={{width:"100%"}} className="input mono" aria-label={im("netmaskAria")} value={form.netmask || ""} onChange={e => setForm({...form,netmask:e.target.value})}/></Field>
          <Field label={im("gateway")} hint={im("gatewayHint")}><input style={{width:"100%"}} className="input mono" aria-label={im("gatewayAria")} value={form.gateway || ""} onChange={e => setForm({...form,gateway:e.target.value})}/></Field>
          <Field label="DNS"><input style={{width:"100%"}} className="input mono" aria-label={im("dnsAria")} value={form.dns1 || ""} onChange={e => setForm({...form,dns1:e.target.value})}/></Field>
          <p className="hint">{im("localDiskNote")}</p>
        </>}
        {modal === "iso" && (isoError || installConflict) && <div ref={isoErrorRef}>
          {isoError && <p role="alert" style={{color:"var(--rose)", overflowWrap:"anywhere"}}>{isoError}</p>}
          {installConflict && <button className="btn" onClick={() => {closeImport();setInstallDetail({ id: installConflict.id });}}>{im("existingInstall", { name: installConflict.name })}</button>}
        </div>}
        {modal !== "iso" && <><Field label={im("os")} required><Select value={form.os_type || "windows"} onChange={v => setForm({ ...form, os_type: v })} options={[{ value: "windows", label: "Windows" }, { value: "linux", label: "Linux" }]}/></Field>
        <Field label={im("purposeLabel")} required hint={form.purpose === "data" ? im("purposeDataHint") : im("purposeSystemHint")}>
          <Select value={form.purpose || "system"} aria-label={im("purposeLabel")} onChange={v => setForm({ ...form, purpose: v })} options={[{ value: "system", label: purposeText("system") }, { value: "data", label: purposeText("data") }]}/>
        </Field></>}
      </Modal>

      {/* 新建空数据盘 */}
      <Modal open={modal === "blank"} onClose={() => !busy && setModal(null)} title={im("blankTitle")}
        footer={<><button className="btn" disabled={busy} onClick={() => setModal(null)}>{t("common.cancel")}</button><button className="btn primary" disabled={busy} onClick={doCreateBlank}>{busy ? im("submitting") : im("create")}</button></>}>
        <Field label={im("dataDiskName")} required><input className="input" aria-label={im("dataDiskName")} style={{ width: "100%" }} value={form.name || ""} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="games-d"/></Field>
        <Field label={im("size")} required hint={im("sizeHint")}>
          <div className="row" style={{ gap: 8 }}>
            <input className="input mono" type="number" min="1" step="1" aria-label={im("size")} style={{ width: 120 }} value={form.size_gib ?? 100} onChange={e => setForm({ ...form, size_gib: e.target.value })}/>
            <span className="mono meta">GiB</span>
            <span style={{ flex: 1 }}/>
            {[100, 200, 500, 1000].map(g => <button key={g} type="button" className={`btn ${Number(form.size_gib) === g ? "primary" : ""}`} style={{ padding: "3px 8px" }} onClick={() => setForm({ ...form, size_gib: g })}>{g}</button>)}
          </div>
        </Field>
        <Field label={im("filesystem")} required hint={form.filesystem === "ext4" ? im("fsLinux") : im("fsWindows")}>
          <Select value={form.filesystem || "ntfs"} aria-label={im("filesystem")} onChange={v => setForm({ ...form, filesystem: v })} options={["ntfs", "ext4"].map(value => ({ value, label: im(`fs.${value}`) }))}/>
        </Field>
        <Field label={im("volumeLabel")} hint={im("labelHint", { name: (form.label || form.name || im("sampleVolume")).trim() || im("sampleVolume") })}>
          <input className="input" aria-label={im("volumeLabel")} style={{ width: "100%" }} value={form.label || ""} onChange={e => setForm({ ...form, label: e.target.value })} placeholder={im("labelPlaceholder")}/>
        </Field>
      </Modal>

      {conf.node}
    </div>
  );
}

// 镜像健康卡片（GET /api/images/{id}/health，POST .../health-check）。
function ImageHealthCard({ imageId }) {
  useTranslation();
  const store = useStore();
  const [report, setReport] = useState(null);
  const [missing, setMissing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const { busy: running, run } = useMutation(store.toast);

  const idRef = useRef(imageId);
  const load = async () => {
    try {
      setReport(await api.getImageHealth(imageId));
      setMissing(false);
    } catch {
      setReport(null);
      setMissing(true);
    }
  };
  useEffect(() => { idRef.current = imageId; setReport(null); setMissing(false); setExpanded(false); load(); }, [imageId]);

  // 检查以任务运行，useMutation 跟到结束再回调，避免慢检查时显示旧报告，失败时能说明原因。
  const rerun = () => run(
    () => api.runImageHealthCheck(imageId),
    im("checkStarted"),
    {
      errMsg: im("checkFailed"),
      reload: async () => {
        if (idRef.current !== imageId) return; // 检查期间已切换镜像
        await load();
      },
    },
  );

  const meta = report ? healthMeta(report.Level) : null;
  return (
    <div style={{ background: "var(--bg-0)", border: "1px solid var(--line-soft)", borderRadius: 8, padding: "10px 12px", marginBottom: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span className="lbl">{im("healthTitle")}</span>
        {report && <span className={`chip ${meta.chip}`}>{meta.label}</span>}
        {report?.PartitionStyle && <span className="chip mono">{report.PartitionStyle.toUpperCase()}</span>}
        {missing && <span className="chip">{im("noReport")}</span>}
        <div style={{ flex: 1 }}/>
        {report && (report.Items || []).length > 0 && (
          <button className="btn ghost" style={{ padding: "2px 8px" }} onClick={() => setExpanded(!expanded)}>
            {expanded ? im("collapse") : im("details", { n: (report.Items || []).length })}
          </button>
        )}
        <button className="btn" style={{ padding: "2px 8px" }} disabled={running} onClick={rerun}>
          <Icons.Refresh size={11}/> {running ? im("checking") : im("rerunCheck")}
        </button>
      </div>
      {expanded && report && (
        <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
          {(report.Items || []).map(item => {
            const m = healthMeta(item.level);
            return (
              <div key={item.name} style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                <span className={`chip ${m.chip}`} style={{ flexShrink: 0 }}>{m.label}</span>
                <div>
                  <span className="mono" style={{ fontSize: 12, color: "var(--fg-mute)" }}>{item.name}</span>
                  <div className="hint">{textFromCode(item.detail_code, item.detail_args, item.detail)}</div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// 详情里只读地概括每个配置：当前用哪个还原点、哪些分组在用；管理去还原点页。
function ConfigOverview({ image, onManage }) {
  useTranslation();
  const { data } = useResource(async () => {
    const configs = ((await api.listConfigs(image.ID).catch(() => null)) || {}).items || [];
    const reds = await Promise.all(configs.map(c => api.listReductions(c.ID).then(r => r.items || []).catch(() => [])));
    const usersOf = await loadConfigUsers();
    return configs.map((c, i) => {
      return { ...c, current: reds[i].find(r => r.ID === c.DefaultReductionID), count: reds[i].length, users: usersOf(c.ID) };
    });
  }, [image.ID]);
  const rows = data || [];
  return (
    <div style={{ marginTop: 14 }}>
      <div className="lbl" style={{ marginBottom: 8 }}>{im("overview")}</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {rows.map(c => (
          <div key={c.ID} className="row" style={{ gap: 10, border: "1px solid var(--line-soft)", borderRadius: 6, padding: "8px 10px", background: "var(--bg-0)", fontSize: 13 }}>
            <Icons.Cog size={12} style={{ color: "var(--fg-mute)" }}/>
            <span style={{ fontWeight: 600 }}>{c.Name}</span>
            <span className="meta">{im("currentPoint", { name: c.current ? redName(c.current) : "—", n: c.count })}</span>
            <span className="meta ellip" style={{ flex: 1 }}><UsageCell users={c.users} empty={im("noGroups")}/></span>
            <button className="btn ghost" style={{ padding: "2px 8px" }} onClick={() => onManage(c)} aria-label={im("manageAria", { name: c.Name })}>{im("manage")}<Icons.Chevron size={11}/></button>
          </div>
        ))}
        {data && !rows.length && <div className="hint">{im("noConfigs")}</div>}
      </div>
    </div>
  );
}

window.PageImages = PageImages;

export { PageImages };

function RecoveryEnvironment({ imageId }) {
  useTranslation();
  const store = useStore();
  const peFile = useRef(null);
  const bcdFile = useRef(null);
  const { data, error, reload } = useResource(async () => {
    const [envs, tasks] = await Promise.all([api.listWinPE(), api.listTaskHistory({ status: 'failed', size: 100 })]);
    return { envs, failed: (tasks.items || []).some(t => t.Type === 'winpe_extract' && t.TargetRef === imageId && t.Status === 'failed') };
  }, [imageId]);
  const { busy, run } = useMutation(store.toast);
  const winre = data?.envs.images.find(i => i.image_id === imageId)?.winre;
  const available = winre || data?.envs.adk.length;
  const missingBCD = winre && !Object.keys(winre.Files || {}).some(f => /^BCD/i.test(f)) && !data.envs.bcd;
  const upload = async (file, bcd) => {
    if (!file) return;
    const fd = new FormData(); fd.append('file', file);
    await run(() => bcd ? api.uploadPEBCD(fd) : api.uploadWinPE(fd), im("recoveryUploaded"), { reload });
  };
  return <div className="row" style={{ marginBottom: 12 }}>
    <span className="lbl">{im("recovery")}</span>
    <span className="hint">{error || (!data ? im("loading") : available ? (winre ? im("recoveryBundled") : im("recoveryUsingUpload")) : data.failed ? im("recoveryMissing") : im("recoveryAuto"))}</span>
    {data && !available && data.failed && <><button className="btn" disabled={busy} onClick={() => peFile.current.click()}>{im("uploadWinPE")}</button><input ref={peFile} aria-label={im("uploadWinPE")} type="file" accept=".zip" hidden onChange={e => upload(e.target.files[0], false)}/></>}
    {missingBCD && <><button className="btn" disabled={busy} onClick={() => bcdFile.current.click()}>{im("uploadBcd")}</button><input ref={bcdFile} aria-label={im("uploadBcd")} type="file" hidden onChange={e => upload(e.target.files[0], true)}/></>}
  </div>;
}
