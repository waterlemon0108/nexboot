// 后端 User 只有 { ID, Username, CreatedAt }，没有后端支撑的列和页签一律不做。
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Icons } from '../icons.jsx';
import { useStore } from '../store.jsx';
import { Modal, useConfirm } from '../overlay.jsx';
import { Field, SearchBox, Select, TableState, Pager } from '../primitives.jsx';
import { api } from '../../lib/api.js';
import { useResource, useMutation, usePaged } from '../../lib/hooks.js';
import { textFromCode } from '../../lib/text.js';
import { HACard } from '../ha.jsx';
const { useState, useEffect } = React;

const NET_CHIP = {
  same: "emerald",
  relay: "amber",
  blocked: "rose",
  unknown: "",
};

const getImportDir = (settings) => (settings && (settings.import_dir || settings.ImportDir)) || "";
const GiB = 1024 ** 3;
const fmtGiB = (b) => `${(Number(b || 0) / GiB).toFixed(1)} GiB`;

function PageSettings() {
  const { t } = useTranslation();
  const store = useStore();
  const conf = useConfirm();
  const [q, setQ] = useState("");
  const [modal, setModal] = useState(null); // add | rename | password
  const [form, setForm] = useState({});

  let currentUsername = null;
  try { currentUsername = JSON.parse(localStorage.getItem("nd_user") || "null")?.username; } catch { /* ignore */ }

  const { data, loading, error, reload: load } = useResource(() => api.listUsers(), []);
  const users = (data && data.items) || (Array.isArray(data) ? data : []);
  const { busy, run } = useMutation(store.toast);

  const filtered = users.filter(u => !q || u.username.toLowerCase().includes(q.toLowerCase()));
  const paged = usePaged(filtered);

  const openAdd = () => { setForm({ username: "", password: "" }); setModal("add"); };
  const openRename = (u) => { setForm({ id: u.id, username: u.username }); setModal("rename"); };
  const openPassword = (u) => { setForm({ id: u.id, username: u.username, old_password: "", new_password: "" }); setModal("password"); };

  const doAdd = async () => {
    if (!form.username?.trim()) { store.toast(t("settings.needUsername"), "err"); return; }
    if (!form.password || form.password.length < 6) { store.toast(t("settings.passwordMin6"), "err"); return; }
    if (await run(() => api.createUser({ username: form.username.trim(), password: form.password }),
      t("settings.userCreated", { name: form.username.trim() }), { reload: load, errMsg: t("settings.createFailed") })) setModal(null);
  };
  const doRename = async () => {
    if (!form.username?.trim()) { store.toast(t("settings.needUsername"), "err"); return; }
    if (await run(() => api.updateUser(form.id, { username: form.username.trim() }),
      t("settings.usernameUpdated"), { reload: load, errMsg: t("settings.updateFailed") })) setModal(null);
  };
  const doPassword = async () => {
    if (!form.old_password || !form.new_password) { store.toast(t("settings.needBothPasswords"), "err"); return; }
    if (form.new_password.length < 6) { store.toast(t("settings.newPasswordMin6"), "err"); return; }
    if (await run(() => api.changeUserPassword(form.id, { old_password: form.old_password, new_password: form.new_password }),
      t("settings.passwordChanged", { name: form.username }), { errMsg: t("settings.changeFailed") })) setModal(null);
  };
  const del = async (u) => {
    const ok = await conf.ask({ title: t("settings.deleteUser"), message: t("settings.deleteUserAsk", { name: u.username }), danger: true });
    if (!ok) return;
    await run(() => api.deleteUser(u.id), t("settings.userDeleted"), { reload: load, errMsg: t("settings.deleteFailed") });
  };

  return (
    <div className="fade-in" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="card" style={{ padding: "10px 14px", display: "flex", alignItems: "center", gap: 12 }}>
        <SearchBox value={q} onChange={setQ} placeholder={t("settings.searchUsers")}/>
        <span className="chip">{t("settings.userCount", { n: users.length })}</span>
        <div style={{ flex: 1 }}/>
        <button className="btn ghost icon" onClick={() => load()} title={t("settings.refresh")} aria-label={t("settings.refresh")}><Icons.Refresh size={13}/></button>
        <button className="btn primary" onClick={openAdd}><Icons.Plus size={12}/> {t("settings.newUser")}</button>
      </div>

      <div className="card" style={{ padding: 0 }}>
        <table className="t">
          <thead><tr><th>{t("settings.userId")}</th><th>{t("settings.username")}</th><th className="t-actions">{t("settings.actions")}</th></tr></thead>
          <tbody>
            {paged.rows.map(u => (
              <tr key={u.id}>
                <td className="mono muted" style={{ fontSize: 12 }}>{u.id}</td>
                <td>
                  <div className="row" style={{ gap: 8 }}>
                    <div style={{ width: 24, height: 24, borderRadius: "50%", background: u.username === "admin" ? "linear-gradient(135deg,var(--cyan),var(--violet))" : "var(--bg-3)", display: "grid", placeItems: "center", fontSize: 11, fontWeight: 600, color: u.username === "admin" ? "oklch(0.18 0.014 250)" : "var(--fg)" }}>{u.username.charAt(0).toUpperCase()}</div>
                    <span className="mono" style={{ fontWeight: 500 }}>{u.username}</span>
                    {u.username === currentUsername && <span className="chip cyan">{t("settings.current")}</span>}
                  </div>
                </td>
                <td className="t-actions"><div>
                  <button className="btn" style={{ padding: "3px 8px" }} onClick={() => openRename(u)}>{t("settings.rename")}</button>
                  <button className="btn" style={{ padding: "3px 8px" }} onClick={() => openPassword(u)}><Icons.Key size={11}/> {t("settings.changePassword")}</button>
                  {u.username !== "admin" && <button className="btn ghost icon danger" onClick={() => del(u)} title={t("settings.deleteUser")} aria-label={t("settings.deleteUserNamed", { name: u.username })}><Icons.Trash size={12}/></button>}
                </div></td>
              </tr>
            ))}
            <TableState colSpan={3} loading={loading} error={error} empty={!filtered.length} hint={users.length ? t("settings.noMatchUsers") : t("settings.noUsers")}/>
          </tbody>
        </table>
        <Pager {...paged.pager}/>
      </div>

      <div className="hint" style={{ padding: "0 4px" }}>
        {t("settings.rolesLater")}
      </div>

      {/* 新建 */}
      <Modal open={modal === "add"} onClose={() => !busy && setModal(null)} title={t("settings.newUser")} size="sm"
        footer={<><button className="btn" disabled={busy} onClick={() => setModal(null)}>{t("common.cancel")}</button><button className="btn primary" disabled={busy} onClick={doAdd}>{busy ? t("settings.creating") : t("settings.create")}</button></>}>
        <Field label={t("settings.username")} required><input className="input mono" style={{ width: "100%" }} value={form.username || ""} onChange={e => setForm({ ...form, username: e.target.value })} placeholder="operator"/></Field>
        <Field label={t("settings.initialPassword")} required hint={t("settings.min6")}><input className="input mono" type="password" style={{ width: "100%" }} value={form.password || ""} onChange={e => setForm({ ...form, password: e.target.value })}/></Field>
      </Modal>

      {/* 改名 */}
      <Modal open={modal === "rename"} onClose={() => !busy && setModal(null)} title={t("settings.renameTitle")} size="sm"
        footer={<><button className="btn" disabled={busy} onClick={() => setModal(null)}>{t("common.cancel")}</button><button className="btn primary" disabled={busy} onClick={doRename}>{busy ? t("settings.saving") : t("settings.save")}</button></>}>
        <Field label={t("settings.username")} required><input className="input mono" style={{ width: "100%" }} value={form.username || ""} onChange={e => setForm({ ...form, username: e.target.value })}/></Field>
      </Modal>

      {/* 改密码 */}
      <Modal open={modal === "password"} onClose={() => !busy && setModal(null)} title={t("settings.passwordTitle", { name: form.username || "" })} size="sm"
        footer={<><button className="btn" disabled={busy} onClick={() => setModal(null)}>{t("common.cancel")}</button><button className="btn primary" disabled={busy} onClick={doPassword}>{busy ? t("settings.submitting") : t("common.confirm")}</button></>}>
        <Field label={t("settings.oldPassword")} required><input className="input mono" type="password" style={{ width: "100%" }} value={form.old_password || ""} onChange={e => setForm({ ...form, old_password: e.target.value })}/></Field>
        <Field label={t("settings.newPassword")} required hint={t("settings.min6")}><input className="input mono" type="password" style={{ width: "100%" }} value={form.new_password || ""} onChange={e => setForm({ ...form, new_password: e.target.value })}/></Field>
      </Modal>

      {conf.node}
    </div>
  );
}

function PageSystemParams() {
  const store = useStore();
  const { data, loading, error, reload } = useResource(() => api.getSettings(), []);

  return (
    <div className="fade-in" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <HACard/>
      <ClientNetworkSettings store={store}/>
      <WindowsClientSettings data={data} loading={loading} reload={reload} store={store}/>
      <ImageDirectorySettings data={data} loading={loading} error={error} store={store}/>
    </div>
  );
}

// WindowsClientSettings 控制 Windows 客户机开机脚本是否关闭自动更新、自动重启、睡眠和休眠。
// 普通客户机的更新不会保留，建议通过超管机更新并保存还原点。
function WindowsClientSettings({ data, loading, reload, store }) {
  const { t } = useTranslation();
  const { busy, run } = useMutation(store.toast);
  const enforce = !data || data.enforce_windows_policy !== false;
  const toggle = () => run(() => api.saveWindowsPolicy({ enforce: !enforce }),
    enforce ? t("settings.winOffToast") : t("settings.winOnToast"), { reload, errMsg: t("settings.saveFailed") });
  return (
    <div className="card" style={{ padding: 0, overflow: "hidden" }}>
      <div className="card-h">
        <div className="card-title"><Icons.Windows size={14}/> {t("settings.winTitle")}</div>
        <span className={`chip ${enforce ? "emerald" : ""}`}>{enforce ? t("settings.on") : t("settings.off")}</span>
      </div>
      <div style={{ padding: 16 }}>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, cursor: "pointer" }}>
          <input type="checkbox" checked={enforce} disabled={busy || loading} onChange={toggle} aria-label={t("settings.winAria")}/>
          {t("settings.winLabel")}
        </label>
        <div className="hint" style={{ marginTop: 6 }}>
          {t("settings.winHint")}
        </div>
      </div>
    </div>
  );
}

// ClientNetworkSettings 设置 dnsmasq 服务的网卡，以及分组能否跨网段（交换机做 DHCP 中继的现场）。
// 打开开关时的确认文案写给网管看；仍有分组依赖时服务端会拒绝关闭，原样显示拒绝信息。
function ClientNetworkSettings({ store }) {
  const { t } = useTranslation();
  const { data, loading, error, reload } = useResource(() => api.getNetwork(30), []);
  const { busy, run } = useMutation(store.toast);
  const [confirmOn, setConfirmOn] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [iface, setIface] = useState(null); // null 表示未改动
  const goto = store.goto;
  const view = data || {};
  const chosenIface = iface === null ? (view.client_iface_setting || "") : iface;
  const ifaceOptions = [{ value: "", label: view.client_iface ? t("settings.ifaceAutoCurrent", { name: view.client_iface }) : t("settings.ifaceAuto") }]
    .concat((view.interfaces || []).map(i => ({ value: i.name, label: t("settings.ifaceOption", { name: i.name, addrs: (i.addrs || []).join(", ") || t("settings.noAddress") }) })));
  const save = async (allow) => {
    setSaveError("");
    const ok = await run(() => api.saveNetwork({ client_iface: chosenIface, allow_cross_subnet: allow }), allow ? t("settings.allowedCross") : t("settings.saved"), {
      reload: () => { setIface(null); reload(); },
      errMsg: t("settings.saveFailed"),
    });
    if (!ok) {
      // 拒绝信息点名了相关分组，要留在卡片上，不能只放在三秒就消失的提示里。
      try { await api.saveNetwork({ client_iface: chosenIface, allow_cross_subnet: allow }); } catch (e) { setSaveError(e.message || t("settings.saveFailed")); }
    }
    return ok;
  };
  const onToggle = async () => {
    if (view.allow_cross_subnet) { await save(false); return; }
    setConfirmOn(true);
  };
  const stateChip = loading ? { cls: "", text: t("settings.reading") } : !view.known ? { cls: "rose", text: t("settings.noNicAddress") } : view.allow_cross_subnet ? { cls: "amber", text: t("settings.crossMode") } : { cls: "emerald", text: t("settings.sameMode") };
  return (
    <div className="card" style={{ padding: 0, overflow: "hidden" }}>
      <div className="card-h">
        <div className="card-title"><Icons.Network size={14}/> {t("settings.clientNetwork")}</div>
        <span className={`chip ${stateChip.cls}`}>{stateChip.text}</span>
      </div>
      <div style={{ padding: 16 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16, alignItems: "start" }}>
          <Field label={t("settings.clientIface")} helpAfterLabel help={t("settings.ifaceHelp")}>
            <div style={{ display: "flex", gap: 8 }}>
              <Select value={chosenIface} aria-label={t("settings.clientIface")} onChange={v => setIface(v)} options={ifaceOptions} style={{ flex: 1, minWidth: 0 }}/>
              {iface !== null && iface !== (view.client_iface_setting || "") && <button className="btn primary" disabled={busy} onClick={() => save(!!view.allow_cross_subnet)}>{t("settings.save")}</button>}
              <button className="btn" disabled={busy || loading} onClick={() => { setIface(null); reload(); }}>{t("settings.redetect")}</button>
            </div>
          </Field>
          <Field label={t("settings.clientSubnet")} helpAfterLabel help={view.allow_cross_subnet ? t("settings.subnetAll") : t("settings.subnetOne", { iface: view.client_iface || t("settings.clientIface") })}>
            <div className="mono" style={{ fontSize: 14, minHeight: 32, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              {(view.client_networks || []).length
                ? view.client_networks.map(n => <span key={n} className="chip">{n}</span>)
                : (loading ? t("settings.readingDots") : <span style={{ color: "var(--rose)" }}>{t("settings.noIpv4", { iface: view.client_iface || "" })}</span>)}
            </div>
          </Field>
          <Field label={t("settings.crossGroup")} helpAfterLabel help={t("settings.crossHelp", { host: view.boot_host || t("settings.server") })}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 32, fontSize: 14, cursor: "pointer" }}>
              <input type="checkbox" checked={!!view.allow_cross_subnet} disabled={busy || loading} onChange={onToggle} aria-label={t("settings.allowRelayAria")}/>
              {t("settings.allowRelay")}
            </label>
          </Field>
        </div>
        {saveError && <div style={{ fontSize: 13, color: "var(--rose)", marginBottom: 10 }}>{saveError}</div>}
        {error && <div style={{ fontSize: 13, color: "var(--rose)", marginBottom: 10 }}>{t("settings.readFailed", { error })}</div>}

        {(view.groups || []).length > 0 && (
          <div>
            <div style={{ border: "1px solid var(--line)", borderRadius: "var(--r-md)", overflow: "hidden" }}>
              <table className="t">
                <thead><tr><th>{t("settings.group")}</th><th>{t("settings.startIp")}</th><th>{t("settings.count")}</th><th>{t("settings.status")}</th></tr></thead>
                <tbody>
                  {view.groups.map(g => {
                    const key = g.status in NET_CHIP ? g.status : "unknown";
                    return (
                      <tr key={g.id}>
                        <td><button type="button" style={{ background: "none", border: 0, padding: 0, color: "var(--cyan)", cursor: "pointer", font: "inherit" }} onClick={() => goto("groups", { groupId: g.id })}>{g.name}</button></td>
                        <td className="mono">{g.start_ip}</td>
                        <td className="mono">{g.client_max}</td>
                        <td>
                          <span className={`chip ${NET_CHIP[key]}`}>{t(`settings.net.${key}`)}</span>
                          {g.status === "blocked" && <span className="meta" style={{ marginLeft: 8 }}>{t("settings.blockedHint")}</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <Modal open={confirmOn} onClose={() => !busy && setConfirmOn(false)} title={t("settings.openCross")} size="md"
        footer={<><button className="btn" disabled={busy} onClick={() => setConfirmOn(false)}>{t("common.cancel")}</button><button className="btn primary" disabled={busy} onClick={async () => { if (await save(true)) setConfirmOn(false); }}>{busy ? t("settings.saving") : t("settings.open")}</button></>}>
        <div className="hint" style={{ marginBottom: 8 }}>{t("settings.crossHint1")}</div>
        <div className="hint">{t("settings.crossHint2")}</div>
      </Modal>
    </div>
  );
}

// ImageDirectorySettings 只读展示导入目录：固定为本机存储池上的 imports，随目录库同步到备用节点，不再可设。
// 旧版本导入目录里留下的文件列在下面，由运维逐个移入；不会自动搬。
function ImageDirectorySettings({ data, loading, error, store }) {
  const { t } = useTranslation();
  const dir = getImportDir(data);
  const rawDirError = data && (data.import_dir_error || data.ImportDirError);
  const dirError = rawDirError
    ? textFromCode(data.import_dir_error_code || data.ImportDirErrorCode, data.import_dir_error_args || data.ImportDirErrorArgs, rawDirError)
    : "";
  const legacyDirs = (data && (data.legacy_import_dirs || data.LegacyImportDirs)) || [];
  const [legacy, setLegacy] = useState(null);
  const [moving, setMoving] = useState("");
  const loadLegacy = async () => {
    try { setLegacy(await api.listLegacyImports()); }
    catch (e) { setLegacy({ items: [], error: e.message }); }
  };
  useEffect(() => { if (legacyDirs.length) loadLegacy(); }, [legacyDirs.join("\n")]);
  const items = (legacy && legacy.items) || [];
  // 移入在后台进行（跨盘要复制几 GB），列表上有正在移入的就隔几秒再看。
  useEffect(() => {
    if (!items.some(f => f.moving)) return undefined;
    const timer = setTimeout(loadLegacy, 3000);
    return () => clearTimeout(timer);
  }, [legacy]);
  const move = async (f) => {
    setMoving(f.path);
    try {
      await api.moveLegacyImport(f.path);
      store.toast(t("settings.movingToast", { name: f.name }));
      await loadLegacy();
    } catch (e) { store.toast(e.message || t("settings.moveFailed"), "err"); }
    finally { setMoving(""); }
  };
  const stateChip = loading
    ? { cls: "", text: t("settings.reading") }
    : dirError ? { cls: "rose", text: t("settings.noPool") } : { cls: "emerald", text: t("settings.auto") };
  return (
    <div className="card" style={{ padding: 0, overflow: "hidden" }}>
      <div className="card-h">
        <div className="card-title"><Icons.Folder size={14}/> {t("settings.imageDir")}</div>
        <span className={`chip ${stateChip.cls}`}>{stateChip.text}</span>
      </div>
      <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
        {dir && <div className="mono" style={{ wordBreak: "break-all" }}>{dir}</div>}
        {dirError && <div className="chip rose" style={{ whiteSpace: "normal" }}>{dirError}</div>}
        {error && <span className="chip rose">{error}</span>}
        <div className="hint">{t("settings.dirHint")}</div>
        {legacyDirs.length > 0 && (
          <div style={{ marginTop: 6 }}>
            <div className="hint" style={{ marginBottom: 6 }}>{t("settings.legacyLine", { dirs: legacyDirs.join(t("settings.listSep")) })}</div>
            {legacy && legacy.error && <span className="chip rose">{legacy.error}</span>}
            {legacy && !legacy.error && items.length === 0 && <div className="hint">{t("settings.legacyEmpty")}</div>}
            {items.map(f => (
              <div key={f.path} className="row" style={{ gap: 10, alignItems: "center", padding: "4px 0" }}>
                <span className="mono" style={{ flex: 1, wordBreak: "break-all" }}>{f.path}</span>
                <span className="meta mono">{fmtGiB(f.size)}</span>
                {f.error && (() => {
                  const ferr = textFromCode(f.error_code, f.error_args, f.error);
                  return <span className="chip rose" title={ferr}>{t("settings.moveFail", { error: ferr })}</span>;
                })()}
                <button className="btn" disabled={f.moving || moving === f.path} onClick={() => move(f)}>
                  {f.moving || moving === f.path ? t("settings.moving") : t("settings.moveIn")}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

window.PageSettings = PageSettings;
window.PageSystemParams = PageSystemParams;

export { PageSettings, PageSystemParams };
