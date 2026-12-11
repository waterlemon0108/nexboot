// 镜像管理的「配置」「还原点」两个标签页，以及它们的弹窗。只给 images.jsx 用。
import React from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n.js';
import { Icons } from '../icons.jsx';
import { useStore } from '../store.jsx';
import { Modal, useConfirm } from '../overlay.jsx';
import { Field, Select, TableState, SearchBox, Pager } from '../primitives.jsx';
import { api } from '../../lib/api.js';
import { redName, fmtDateTime, modelSource } from '../../lib/format.js';
import { useResource, useMutation, usePaged } from '../../lib/hooks.js';
const { useState, useEffect } = React;

function ic(key, opts) {
  return i18n.t(`imageConfigs.${key}`, opts);
}

const RED_COLOR = { ready: "emerald", creating: "cyan", error: "rose" };
function redState(status) {
  if (!RED_COLOR[status]) return { t: status || "—", c: "" };
  return { t: ic(`state.${status}`), c: RED_COLOR[status] };
}
function namesClause(names) {
  const list = names.slice(0, 5).join(ic("nameSep"));
  return names.length > 5 ? ic("nameMore", { list, n: names.length }) : list;
}
const byTime = (a, b) => (Date.parse(a.CreatedAt) || 0) - (Date.parse(b.CreatedAt) || 0);
// 与后端同一条规则：配置正在用的、或只剩的那个还原点删不得。快照已坏的不在此列，交给后端判。
const deleteLock = (rp) => {
  if (rp.Status !== "ready") return "";
  if (rp.cfg.reductions.length <= 1) return ic("lockOnly", { name: rp.cfg.Name });
  if (rp.cfg.DefaultReductionID === rp.ID) return ic("lockCurrent", { name: rp.cfg.Name });
  return "";
};
const latestOf = (reds) => reds.filter(r => r.Status === "ready").sort(byTime).pop() || null;
const items = (r) => (r && r.items) || [];

async function listGroups() {
  try { return items(await api.listGroups()); } catch { return []; }
}

// loadConfigUsers 按配置列出使用者：用作系统盘的分组（{ group }）和挂成数据盘的分组（{ group, mount }）。
export async function loadConfigUsers() {
  const groups = await listGroups();
  const disks = await Promise.all(groups.map(g => api.listGroupDisks(g.ID).then(items).catch(() => [])));
  return (configId) => [
    ...groups.filter(g => g.SystemConfigID === configId).map(g => ({ group: g.Name })),
    ...disks.flatMap((ds, i) => ds.filter(d => d.ConfigID === configId).map(d => ({ group: groups[i].Name, mount: d.MountTarget }))),
  ];
}

export const usageLabel = (u) => (u.mount ? ic("usageWithMount", { group: u.group, mount: u.mount }) : u.group);

// 只列前两个，其余收成 +N；整格悬停看完整名单。
export function UsageCell({ users, empty = "—" }) {
  useTranslation();
  if (!users.length) return <span className="muted">{empty}</span>;
  const shown = users.slice(0, 2);
  return (
    <span className="row" style={{ gap: 6, whiteSpace: "nowrap" }} title={users.map(usageLabel).join("\n")}>
      <span>{shown.map((u, i) => (
        <React.Fragment key={i}>{i > 0 && ic("nameSep")}{u.group}{u.mount && <span className="meta">{ic("usageMount", { mount: u.mount })}</span>}</React.Fragment>
      ))}</span>
      {users.length > 2 && <span className="chip">+{users.length - 2}</span>}
    </span>
  );
}

// 两个标签页的全部数据：每个镜像的配置及其还原点，加上使用它们的分组。镜像不多，一次取完。
function useCatalogue(images) {
  const key = images.map(i => i.ID).join(",");
  return useResource(async () => {
    const configs = (await Promise.all(images.map(img => api.listConfigs(img.ID).then(items).catch(() => []))))
      .flat();
    const reds = await Promise.all(configs.map(c => api.listReductions(c.ID).then(items).catch(() => [])));
    const usersOf = await loadConfigUsers();
    return configs.map((c, i) => {
      const users = usersOf(c.ID);
      return { ...c, reductions: reds[i].sort(byTime), users };
    });
  }, [key]);
}

// ── 配置页 ────────────────────────────────────────────────────────────────────
export function ConfigsTab({ images, onShowReductions }) {
  useTranslation();
  const store = useStore();
  const conf = useConfirm();
  const { busy, run } = useMutation(store.toast);
  const [imageF, setImageF] = useState("");
  const [q, setQ] = useState("");
  const [modal, setModal] = useState(null);
  const { data, loading, error, reload } = useCatalogue(images);
  const all = data || [];
  const imageName = (id) => images.find(i => i.ID === id)?.Name || id;
  const rows = all.filter(c => (!imageF || c.ImageID === imageF) && (!q || c.Name.toLowerCase().includes(q.toLowerCase())));
  const paged = usePaged(rows);

  const doDelete = async (cfg) => {
    const labels = cfg.users.map(usageLabel);
    if (labels.length) {
      await conf.ask({ title: ic("cannotDeleteConfig"), notice: true,
        message: ic("configInUse", { name: cfg.Name, groups: namesClause(labels) }) });
      return;
    }
    if (!(await conf.ask({ title: ic("deleteConfig"), danger: true,
      message: ic("deleteConfigMessage", { name: cfg.Name, n: cfg.reductions.length }) }))) return;
    await run(() => api.deleteConfig(cfg.ID), ic("configDeleteSubmitted"), { reload, errMsg: ic("deleteFailed") });
  };

  return (
    <>
      <div className="row" style={{ gap: 8 }}>
        <Select aria-label={ic("filterImage")} value={imageF} onChange={setImageF} style={{ width: 180 }}
          options={[{ value: "", label: ic("allImages") }, ...images.map(i => ({ value: i.ID, label: i.Name }))]}/>
        <SearchBox value={q} onChange={setQ} placeholder={ic("searchConfigs")}/>
        <div style={{ flex: 1 }}/>
        <button className="btn primary" onClick={() => setModal({ kind: "config" })}><Icons.Plus size={12}/> {ic("newConfig")}</button>
      </div>
      <div className="card" style={{ padding: 0 }}>
        <div style={{ overflowX: "auto" }}><table className="t">
          <thead><tr><th>{ic("colConfig")}</th><th>{ic("colImageOf")}</th><th>{ic("colCurrent")}</th><th>{ic("colPoints")}</th><th>{ic("colGroups")}</th><th>{ic("colCreated")}</th><th className="t-actions"></th></tr></thead>
          <tbody>
            {paged.rows.map(cfg => {
              const current = cfg.reductions.find(r => r.ID === cfg.DefaultReductionID);
              const latest = latestOf(cfg.reductions);
              const onlyConfig = !all.some(c => c.ImageID === cfg.ImageID && c.ID !== cfg.ID);
              return (
                <tr key={cfg.ID}>
                  <td style={{ fontWeight: 600 }}>{cfg.Name}</td>
                  <td>{imageName(cfg.ImageID)}</td>
                  <td>
                    <span className="row" style={{ gap: 6 }}>
                      {current ? redName(current) : "—"}
                      {current && latest && current.ID !== latest.ID && <span className="chip amber" title={ic("latestIs", { name: redName(latest) })}>{ic("notLatest")}</span>}
                    </span>
                  </td>
                  <td><button className="btn ghost" style={{ padding: "2px 6px" }} onClick={() => onShowReductions(cfg.ImageID, cfg.ID)}>{ic("pointCount", { n: cfg.reductions.length })}</button></td>
                  <td style={{ maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis" }}><UsageCell users={cfg.users}/></td>
                  <td className="mono muted" style={{ fontSize: 12 }}>{fmtDateTime(cfg.CreatedAt)}</td>
                  <td className="t-actions"><div>
                    <button className="btn ghost icon danger" disabled={onlyConfig} onClick={() => doDelete(cfg)} aria-label={ic("deleteConfigNamed", { name: cfg.Name })}
                      title={onlyConfig ? ic("lastConfig", { name: imageName(cfg.ImageID) }) : ic("deleteConfig")}><Icons.Trash size={12}/></button>
                  </div></td>
                </tr>
              );
            })}
            <TableState colSpan={7} loading={loading && !data} error={error} empty={!rows.length} hint={ic("noConfigs")}/>
          </tbody>
        </table></div>
        <Pager {...paged.pager}/>
      </div>
      {modal?.kind === "config" && <NewConfigModal images={images} catalogue={all} defaultImage={imageF} busy={busy} run={run} onClose={() => setModal(null)} onDone={reload}/>}
      {conf.node}
    </>
  );
}

// 新建配置：起点二选一。选已有配置的还原点时，那个还原点就不能再删，这里说一次。
function NewConfigModal({ images, catalogue, defaultImage, busy, run, onClose, onDone }) {
  const { t } = useTranslation();
  const store = useStore();
  const [form, setForm] = useState({ name: "", imageId: defaultImage || images[0]?.ID || "", from: "image", configId: "", reductionId: "" });
  const configsOf = catalogue.filter(c => c.ImageID === form.imageId);
  const src = configsOf.find(c => c.ID === form.configId) || configsOf[0];
  const reds = src ? src.reductions : [];
  useEffect(() => {
    if (form.from !== "config" || !src) return;
    if (form.configId !== src.ID || !reds.some(r => r.ID === form.reductionId)) {
      setForm(f => ({ ...f, configId: src.ID, reductionId: src.DefaultReductionID || reds[reds.length - 1]?.ID || "" }));
    }
  }, [form.from, form.imageId, form.configId]); // eslint-disable-line

  const submit = async () => {
    const name = form.name.trim();
    if (!name) { store.toast(ic("needConfigName"), "err"); return; }
    if (!form.imageId) { store.toast(ic("needImage"), "err"); return; }
    const ok = form.from === "image"
      ? await run(() => api.createConfigFromImage(form.imageId, { name }), ic("configSubmitted"), { reload: onDone, errMsg: ic("createFailed") })
      : form.reductionId
        ? await run(() => api.forkConfig(form.configId, { name, reduction_id: form.reductionId }), ic("configSubmitted"), { reload: onDone, errMsg: ic("createFailed") })
        : (store.toast(ic("needStartPoint"), "err"), false);
    if (ok) onClose();
  };

  return (
    <Modal open onClose={() => !busy && onClose()} title={ic("newConfig")}
      footer={<><button className="btn" disabled={busy} onClick={onClose}>{t("common.cancel")}</button><button className="btn primary" disabled={busy} onClick={submit}>{busy ? ic("submitting") : ic("create")}</button></>}>
      <Field label={ic("configName")} required>
        <input className="input" aria-label={ic("configName")} style={{ width: "100%" }} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder={ic("configNamePlaceholder")}/>
      </Field>
      <Field label={ic("colImageOf")} required>
        <Select aria-label={ic("colImageOf")} value={form.imageId} onChange={v => setForm({ ...form, imageId: v, configId: "", reductionId: "" })}
          options={images.map(i => ({ value: i.ID, label: i.Name }))}/>
      </Field>
      <Field label={ic("start")} required>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13 }}>
          <label className="row" style={{ gap: 8, cursor: "pointer" }}>
            <input type="radio" name="from" checked={form.from === "image"} onChange={() => setForm({ ...form, from: "image" })}/>
            {ic("fromImage")}
          </label>
          <label className="row" style={{ gap: 8, cursor: "pointer" }}>
            <input type="radio" name="from" checked={form.from === "config"} disabled={!configsOf.length} onChange={() => setForm({ ...form, from: "config" })}/>
            {ic("fromConfig")}
          </label>
          {form.from === "config" && src && (
            <div className="row" style={{ gap: 8, paddingLeft: 22 }}>
              <Select aria-label={ic("startConfig")} value={src.ID} onChange={v => setForm({ ...form, configId: v, reductionId: "" })} style={{ width: 160 }}
                options={configsOf.map(c => ({ value: c.ID, label: c.Name }))}/>
              <Select aria-label={ic("startPoint")} value={form.reductionId} onChange={v => setForm({ ...form, reductionId: v })} style={{ width: 200 }}
                options={reds.map(r => ({ value: r.ID, label: redName(r) + (r.ID === src.DefaultReductionID ? ic("currentSuffix") : "") }))}/>
            </div>
          )}
        </div>
      </Field>
      <div className="hint">{ic("forkHint")}{form.from === "config" && ic("forkLocked")}</div>
    </Modal>
  );
}

// ── 还原点页 ──────────────────────────────────────────────────────────────────
// 默认列出全部镜像、全部配置的还原点；镜像 / 配置两个筛选从配置页或详情跳来时带上。
export function RestorePointsTab({ images, imageId, configId, onPick }) {
  useTranslation();
  const store = useStore();
  const conf = useConfirm();
  const { busy, run } = useMutation(store.toast);
  const [modal, setModal] = useState(null);
  const [selected, setSelected] = useState([]);
  const [q, setQ] = useState("");
  const { data, loading, error, reload } = useCatalogue(images);
  const catalogue = data || [];
  const imageOrder = (id) => images.findIndex(i => i.ID === id);
  const imageOf = (id) => images.find(i => i.ID === id) || null;
  const cfgOf = (id) => catalogue.find(c => c.ID === id) || null;
  const configChoices = catalogue.filter(c => !imageId || c.ImageID === imageId);
  const rows = catalogue
    .filter(c => (!imageId || c.ImageID === imageId) && (!configId || c.ID === configId))
    .sort((a, b) => imageOrder(a.ImageID) - imageOrder(b.ImageID) || byTime(a, b))
    .flatMap(c => c.reductions.map(r => ({ ...r, cfg: c })))
    .filter(r => !q || redName(r).toLowerCase().includes(q.toLowerCase()));
  const paged = usePaged(rows);
  useEffect(() => { setSelected([]); }, [imageId, configId, q, paged.page, paged.size]);
  // 已勾选的还原点若被应用或删除就移出勾选，免得解锁后又带着勾回来。
  const chosen = rows.filter(r => selected.includes(r.ID) && !deleteLock(r));
  useEffect(() => {
    if (chosen.length !== selected.length) setSelected(chosen.map(r => r.ID));
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = (rp) => run(() => api.applyReduction(rp.ID), ic("applied", { name: redName(rp) }), { reload, errMsg: ic("applyFailed") });

  const confirmDelete = async (rp) => {
    const refs = (await listGroups()).filter(g => g.SystemReductionID === rp.ID).map(g => g.Name);
    if (refs.length) {
      await conf.ask({ title: ic("cannotDeletePoint"), notice: true,
        message: ic("pointInUse", { name: redName(rp), groups: namesClause(refs) }) });
      return;
    }
    if (!(await conf.ask({ title: ic("deletePoint"), message: ic("deletePointMessage", { name: redName(rp) }), danger: true, confirmText: ic("delete") }))) return;
    await run(() => api.deleteReduction(rp.ID), ic("pointDeleteSubmitted"), { reload, errMsg: ic("deleteFailed") });
  };

  const deleteSelected = async () => {
    const picked = chosen;
    if (!(await conf.ask({ title: ic("deletePoint"), message: ic("deleteBatch", { n: picked.length, names: namesClause(picked.map(r => `${r.cfg.Name}/${redName(r)}`)) }), danger: true, confirmText: ic("delete") }))) return;
    const failed = [];
    for (const rp of picked) {
      try { await api.deleteReduction(rp.ID); } catch (e) { failed.push(ic("deleteFailedItem", { name: redName(rp), detail: e.message || ic("deleteFailed") })); }
    }
    if (failed.length) store.toast(failed.join("\n"), "err");
    else store.toast(ic("deleteBatchSubmitted", { n: picked.length }), "ok");
    setSelected([]);
    reload();
  };

  const overwrite = async (rp) => {
    const image = imageOf(rp.cfg.ImageID);
    const siblings = catalogue.filter(c => c.ImageID === rp.cfg.ImageID && c.ID !== rp.cfg.ID).map(c => c.Name);
    const later = rp.cfg.reductions.filter(r => byTime(r, rp) > 0).map(redName);
    const laterNote = later.length ? ic("overwriteLater", { names: namesClause(later) }) : "";
    const message = [
      ic("overwriteBody", { name: redName(rp), image: image?.Name || rp.cfg.ImageID }),
      siblings.length ? ic("overwriteSiblings", { names: namesClause(siblings) }) : null,
      ic("overwriteKeep", { config: rp.cfg.Name, later: laterNote }),
      ic("overwriteTail"),
    ].filter(Boolean).join("\n");
    if (!(await conf.ask({ title: ic("overwrite"), message, danger: true, confirmText: ic("overwriteConfirm") }))) return;
    await run(() => api.overwriteImage(rp.ID), ic("overwriteSubmitted"), { reload, errMsg: ic("overwriteFailed") });
  };

  const pageIds = paged.rows.filter(r => !deleteLock(r)).map(r => r.ID);
  const allOnPage = pageIds.length > 0 && pageIds.every(id => chosen.some(r => r.ID === id));
  return (
    <>
      <div className="row" style={{ gap: 8 }}>
        <Select aria-label={ic("filterImage")} value={imageId || ""} onChange={v => onPick(v, "")} style={{ width: 170 }}
          options={[{ value: "", label: ic("allImages") }, ...images.map(i => ({ value: i.ID, label: i.Name }))]}/>
        <Select aria-label={ic("filterConfig")} value={configId || ""} onChange={v => onPick(imageId, v)} style={{ width: 170 }}
          options={[{ value: "", label: ic("allConfigs") }, ...configChoices.map(c => ({ value: c.ID, label: imageId ? c.Name : `${imageOf(c.ImageID)?.Name || c.ImageID} / ${c.Name}` }))]}/>
        <SearchBox value={q} onChange={setQ} placeholder={ic("searchPoints")} width={200}/>
        <div style={{ flex: 1 }}/>
        <button className="btn danger" disabled={!chosen.length} onClick={deleteSelected}><Icons.Trash size={12}/> {ic("deleteSelected")}{chosen.length ? ` (${chosen.length})` : ""}</button>
      </div>
      <div className="card" style={{ padding: 0 }}>
        <div style={{ overflowX: "auto" }}><table className="t">
          <thead><tr>
            <th style={{ width: 36 }}><input type="checkbox" aria-label={ic("selectPage")} checked={allOnPage} disabled={!pageIds.length} onChange={e => setSelected(e.target.checked ? pageIds : [])}/></th>
            <th>{ic("colPoint")}</th><th>{ic("colImage")}</th><th>{ic("colConfig")}</th><th>{ic("colStatus")}</th><th>{ic("colCreated")}</th><th className="t-actions"></th>
          </tr></thead>
          <tbody>
            {paged.rows.map(rp => {
              const current = rp.cfg.DefaultReductionID === rp.ID;
              const latest = latestOf(rp.cfg.reductions);
              const rs = redState(rp.Status);
              const ready = rp.Status === "ready";
              const name = redName(rp);
              const lock = deleteLock(rp);
              return (
                <tr key={rp.ID}>
                  <td><input type="checkbox" aria-label={ic("selectPoint", { name })} checked={!lock && selected.includes(rp.ID)} disabled={!!lock} title={lock || undefined}
                    onChange={() => setSelected(s => s.includes(rp.ID) ? s.filter(x => x !== rp.ID) : [...s, rp.ID])}/></td>
                  <td>
                    <span className="row" style={{ gap: 6, whiteSpace: "nowrap" }}>
                      <span className="ellip" style={{ fontWeight: 600, maxWidth: 140 }} title={name}>{name}</span>
                      {current && <span className="chip cyan" title={ic("appliedTitle")}>{ic("appliedChip")}</span>}
                      {latest?.ID === rp.ID && <span className="meta">{ic("latest")}</span>}
                    </span>
                    {rp.Remark && <div className="hint">{rp.Remark}</div>}
                  </td>
                  <td>{imageOf(rp.cfg.ImageID)?.Name || rp.cfg.ImageID}</td>
                  <td>{rp.cfg.Name}</td>
                  <td><span className={`chip ${rs.c}`}>{rs.t}</span></td>
                  <td className="mono muted" style={{ fontSize: 12 }}>{fmtDateTime(rp.CreatedAt)}</td>
                  <td className="t-actions"><div>
                    {!current && ready && <button className="btn" style={{ padding: "3px 8px" }} disabled={busy} onClick={() => apply(rp)} aria-label={ic("applyNamed", { name })}>{ic("apply")}</button>}
                    <button className="btn" style={{ padding: "3px 8px" }} onClick={() => setModal({ kind: "detail", rp })}>{ic("detail")}</button>
                    <MoreMenu label={ic("moreNamed", { name })} items={[
                      { label: ic("saveAs"), disabled: !ready, onClick: () => setModal({ kind: "saveAs", rp }) },
                      { label: ic("exportAsFile"), disabled: !ready, onClick: () => setModal({ kind: "export", rp }) },
                      { label: ic("overwrite"), danger: true, disabled: !ready, onClick: () => overwrite(rp) },
                      { label: ic("delete"), danger: true, disabled: !!lock, title: lock, onClick: () => confirmDelete(rp) },
                    ]}/>
                  </div></td>
                </tr>
              );
            })}
            <TableState colSpan={7} loading={loading && !data} error={error} empty={!rows.length} hint={catalogue.length ? ic("noPointMatch") : ic("noPoints")}/>
          </tbody>
        </table></div>
        <Pager {...paged.pager}/>
      </div>
      {modal?.kind === "detail" && <ReductionDetail rp={modal.rp} onClose={() => setModal(null)}/>}
      {modal?.kind === "saveAs" && <SaveAsImageModal rp={modal.rp} image={imageOf(modal.rp.cfg.ImageID)} busy={busy} run={run} onClose={() => setModal(null)}/>}
      {modal?.kind === "export" && <ExportModal busy={busy} run={run} onClose={() => setModal(null)}
        title={ic("exportPointTitle", { image: imageOf(modal.rp.cfg.ImageID)?.Name || modal.rp.cfg.ImageID, name: redName(modal.rp) })}
        source={ic("exportPointSource")}
        ticket={(gzip) => api.exportReductionTicket(modal.rp.ID, gzip)}
        toDir={() => api.exportReduction(modal.rp.ID)}/>}
      {conf.node}
    </>
  );
}

// 页内的「更多」下拉，与 primitives.jsx 的 Tip 同一种浮层写法：挂在 body 上按视口坐标放，表格的滚动框裁不到它。
function MoreMenu({ label, items: entries }) {
  useTranslation();
  const [box, setBox] = useState(null); // 展开时的视口坐标
  useEffect(() => {
    if (!box) return undefined;
    const close = () => setBox(null);
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", close, true); // fixed 弹层滚动时会偏离按钮
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", close, true);
    };
  }, [box]);
  const toggle = (e) => {
    if (box) { setBox(null); return; }
    // 右边与按钮对齐；按钮下方放不下（约 40px 一项）就向上展开。
    const r = e.currentTarget.getBoundingClientRect();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const right = Math.max(16, vw - r.right);
    const up = window.innerHeight - r.bottom < entries.length * 40 + 16;
    setBox(up ? { right, bottom: window.innerHeight - r.top + 4 } : { right, top: r.bottom + 4 });
  };
  return (
    <span style={{ display: "inline-flex" }}>
      <button className="btn ghost" style={{ padding: "3px 8px" }} aria-label={label} aria-expanded={!!box} onClick={toggle}>{ic("more")}</button>
      {box && createPortal(
        <>
          <span onClick={() => setBox(null)} style={{ position: "fixed", inset: 0, zIndex: "var(--z-popover)" }}/>
          <span className="card" style={{ position: "fixed", ...box, zIndex: "var(--z-popover)", padding: 4, minWidth: 120,
            display: "flex", flexDirection: "column", boxShadow: "0 8px 24px oklch(0 0 0 / 0.45)" }}>
            {entries.map(e => (
              <button key={e.label} className={`btn ghost${e.danger ? " danger" : ""}`} disabled={e.disabled} title={e.title || undefined} style={{ justifyContent: "flex-start" }}
                onClick={() => { setBox(null); e.onClick(); }}>{e.label}</button>
            ))}
          </span>
        </>,
        document.body,
      )}
    </span>
  );
}

function SaveAsImageModal({ rp, image, busy, run, onClose }) {
  const { t } = useTranslation();
  const [name, setName] = useState(`${image?.Name || ic("imageFallback")}-${redName(rp)}`);
  const submit = async () => {
    if (!name.trim()) return;
    if (await run(() => api.saveReductionAsImage(rp.ID, { name: name.trim() }), ic("saveAsSubmitted"), { errMsg: ic("saveAsFailed") })) onClose();
  };
  return (
    <Modal open onClose={() => !busy && onClose()} title={ic("saveAsTitle", { name: redName(rp) })} size="sm"
      footer={<><button className="btn" disabled={busy} onClick={onClose}>{t("common.cancel")}</button><button className="btn primary" disabled={busy || !name.trim()} onClick={submit}>{busy ? ic("submitting") : ic("save")}</button></>}>
      <Field label={ic("newImageName")} required>
        <input className="input" aria-label={ic("newImageName")} style={{ width: "100%" }} value={name} onChange={e => setName(e.target.value)}/>
      </Field>
      <div className="hint">{ic("saveAsHint")}</div>
    </Modal>
  );
}

// ExportModal 是镜像与还原点共用的导出弹窗：两者导出的都是可再导入的 ZFS 数据流，差别只在来源。
// ticket(gzip) 换取一次性下载地址；toDir 可选，提供时显示「导出到服务器目录」。
export function ExportModal({ title, source, ticket, toDir, busy, run, onClose }) {
  useTranslation();
  const store = useStore();
  const [gzip, setGzip] = useState(false);
  // 用票据换普通 URL 交给浏览器下载；fetch+blob 会把整个镜像读进内存。
  const download = async () => {
    const ok = await run(async () => {
      const t = await ticket(gzip);
      const a = document.createElement("a");
      a.href = t.url;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return t;
    }, ic("downloadStarted"), { errMsg: ic("exportFailed") });
    if (ok) onClose();
  };
  const exportToDir = async () => {
    let r;
    const ok = await run(async () => (r = await toDir()), null, { errMsg: ic("exportFailed") });
    if (ok) {
      store.toast(ic("exportSubmitted", { node: r.node || ic("thisServer"), path: r.path }), "ok");
      onClose();
    }
  };
  return (
    <Modal open onClose={() => !busy && onClose()} title={title} size="sm">
      <div className="hint" style={{ marginBottom: 12 }}>
        {source}{ic("exportFormat")}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
          <input type="checkbox" checked={gzip} disabled={busy} onChange={e => setGzip(e.target.checked)} aria-label={ic("gzip")}/>
          {ic("gzip")}
        </label>
        <span className="hint" style={{ marginTop: -4 }}>
          {ic("gzipHint")}
        </span>
        <div className="row" style={{ gap: 10, alignItems: "flex-start" }}>
          <button className="btn primary" style={{ flexShrink: 0, minWidth: 128 }} disabled={busy} onClick={download}>
            <Icons.Download size={12}/> {ic("downloadLocal")}
          </button>
          <span className="hint" style={{ paddingTop: 4 }}>{ic("downloadHint")}</span>
        </div>
        {toDir && (
          <div className="row" style={{ gap: 10, alignItems: "flex-start" }}>
            <button className="btn" style={{ flexShrink: 0, minWidth: 128 }} disabled={busy} onClick={exportToDir}>
              <Icons.Server size={12}/> {ic("exportToDir")}
            </button>
            <span className="hint" style={{ paddingTop: 4 }}>
              {ic("exportToDirHint")}
            </span>
          </div>
        )}
      </div>
    </Modal>
  );
}

function ReductionDetail({ rp, onClose }) {
  useTranslation();
  const store = useStore();
  const { data, loading, error } = useResource(() => api.reductionModels(rp.ID), [rp.ID]);
  return <Modal open onClose={onClose} title={ic("pointTitle", { name: redName(rp) })}>
    <p className="card-title">{ic("modelsTitle")}</p>
    <p className="hint">{ic("modelsHint")}</p>
    {loading ? <div className="hint">{ic("loading")}</div> : error ? <div role="alert" className="hint">{error}</div> : !data?.length ? <div className="hint">{ic("noRecords")}</div> : data.map(m =>
      <p key={m.id}><button className="btn" onClick={() => store.goto('models', { profileId: m.id })}>{m.name}</button> <span className="mono">{m.nic_label}</span> <span className="meta">{modelSource(m.source)}</span></p>)}
  </Modal>;
}
