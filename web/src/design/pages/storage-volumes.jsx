// 存储池详情：这个池里有什么、属于谁。只给 storage.jsx 用。
import React from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n.js';
import { Icons } from '../icons.jsx';
import { useStore } from '../store.jsx';
import { useConfirm } from '../overlay.jsx';
import { TableState } from '../primitives.jsx';
import { api } from '../../lib/api.js';
import { useResource, useMutation } from '../../lib/hooks.js';
import { fmtCap, fmtDateTime, fmtMac } from '../../lib/format.js';
import { textFromCode } from '../../lib/text.js';
const { useState } = React;

function st(key, opts) {
  return i18n.t(`volumes.${key}`, opts);
}

// 类别按钮兼任图例：颜色和色条一一对应，数字只出现一次。
const CATEGORY_COLOR = {
  images: "var(--cyan)",
  imports: "var(--violet)",
  client: "var(--emerald)",
  residue: "var(--amber)",
  system: "var(--fg-faint)",
  backup: "var(--violet)",
};
function categoryLabel(id) {
  return CATEGORY_COLOR[id] ? st(`category.${id}`) : id;
}

const IMAGE_CLS = {
  pending_delete: "amber",
  pending_copy: "cyan",
  behind: "amber",
  missing: "rose",
  importing: "cyan",
};
const IMAGE_WHO = {
  pending_delete: "imageState.pendingDeleteWho",
  pending_copy: "imageState.pendingCopyWho",
  missing: "imageState.missingWho",
  importing: "imageState.importingWho",
};
function imageState(state) {
  if (!IMAGE_CLS[state]) return null;
  const whoKey = IMAGE_WHO[state];
  return { cls: IMAGE_CLS[state], text: st(`imageState.${state}`), who: whoKey ? st(whoKey) : undefined };
}
// 这些状态库里没有这个镜像，也就不知道它的类型。
const NOT_IN_CATALOGUE = new Set(["pending_delete", "importing"]);

// 颜色和镜像管理一致：系统盘青、数据盘紫。
const PURPOSE_CLS = { system: "cyan", data: "violet" };
function purposeMeta(purpose) {
  const key = purpose === "data" ? "data" : "system";
  return { text: st(`purpose.${key}`), cls: PURPOSE_CLS[key] };
}

// 界面上把身份层叫「网卡层」：里面是这台机器的网卡信息，操作者不认「身份层」这个内部叫法。
const DISK_KINDS = new Set(["identity", "adapt", "installation", "inspect", "export"]);

// 客户机克隆按 LUN 分系统盘和数据盘：LUN 0 是系统盘。
const isClone = (d) => d.kind === "client" || d.kind === "super";
function diskName(d) {
  if (isClone(d)) return d.lun ? st("purpose.data") : st("purpose.system");
  return DISK_KINDS.has(d.kind) ? st(`diskKind.${d.kind}`) : d.kind;
}

// 每台一句：有超管盘说超管盘，有临时盘说临时盘，都没有才说网卡层等其他盘。
function diskPhrase(oneKey, manyKey, n) {
  return n > 1 ? st(manyKey, { n }) : st(oneKey);
}
function diskSummary(disks) {
  const count = (kind) => disks.filter(d => d.kind === kind).length;
  if (count("super")) return diskPhrase("superDisk", "superDiskMany", count("super"));
  if (count("client")) return diskPhrase("tempDisk", "tempDiskMany", count("client"));
  return [...new Set(disks.map(diskName))].join(st("enumSep"));
}

// 悬停看每块盘：系统盘在前，网卡层在后。
function diskDetail(disks) {
  const rank = (d) => (isClone(d) ? d.lun : 100);
  return [...disks].sort((a, b) => rank(a) - rank(b)).map(d => st("diskItem", { name: diskName(d), size: fmtBytes(d.used) })).join(st("enumSep"));
}

// 状态里的来源以系统盘为准，没有系统盘时取第一块说得出来源的盘。
function clientSource(disks) {
  const system = disks.find(d => isClone(d) && !d.lun && d.source);
  const raw = (system || disks.find(d => d.source))?.source;
  return raw === "网卡层" ? st("diskKind.identity") : raw;
}

const SYSTEM_DIR_KEY = {
  winpe: "winpe",
  drivers: "drivers",
  installations: "installations",
  "pe-sessions": "peSessions",
  "imports/.uploads": "partialUploads",
};
function systemDirName(name) {
  const key = SYSTEM_DIR_KEY[name];
  return key ? st(`systemDir.${key}`) : name;
}

function backupState(state) {
  const key = state === "removed" || state === "newer" ? state : "same";
  return { text: st(`backupState.${key}`), warn: key !== "same" };
}

// 这一页要看清小占用（网卡层只有几 MiB），fmtCap 的精度不够。
function fmtBytes(b) {
  b = Number(b || 0);
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GiB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} MiB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KiB`;
  return `${b} B`;
}

const daysSince = (iso) => Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86400000));

function clientStatus(c) {
  if (!c.mac) return st("scratchCleanup");
  if (!c.known) return st("unknownMachine");
  if (c.state === "online") return st("online");
  return c.offline_at ? st("offDays", { n: daysSince(c.offline_at) }) : st("off");
}

const RESIDUE_KINDS = new Set(["diverged", "rebuilding", "held", "unregistered", "superseded", "recv_temp"]);
function residueLabel(kind) {
  return RESIDUE_KINDS.has(kind) ? st(`residue.${kind}`) : kind;
}
function residueNote(r) {
  const names = (r.dependents || []).join(st("enumSep"));
  const users = names ? st("stillUsed", { names }) : "";
  switch (r.kind) {
    case "diverged":
    case "rebuilding": {
      const unique = (r.unique || []).length;
      const what = unique ? st("uniquePoints", { n: unique }) : st("sameContent");
      return users ? `${what} · ${users}` : what;
    }
    case "held": return users ? st("heldUsed", { users }) : st("heldWait");
    case "unregistered": return r.has_baseline ? st("unregBaseline") : st("unreg");
    case "superseded": return st("supersededNote");
    case "recv_temp": return st("recvTempNote");
    default: return "";
  }
}

function systemName(item) {
  switch (item.kind) {
    case "files_dir": return systemDirName(item.name);
    case "files": return st("filesUnmounted");
    case "db": return st("dbCopy");
    case "rep_markers": return st("repMarkers");
    case "deleted_files": return st("deletedFiles");
    case "backup_markers": return st("backupMarkers", { n: item.count });
    case "legacy_imports": return st("legacyImports");
    default: return st("unknownDataset");
  }
}

function systemNote(item) {
  switch (item.kind) {
    case "rep_markers": return st("repNote");
    case "deleted_files": return st("deletedNote");
    case "backup_markers": return st("backupNote");
    case "unknown": return st("unknownNote");
    default: return st("maintained");
  }
}

function Table({ head, colSpan, state, children }) {
  return (
    <div className="card" style={{ padding: 0, overflowX: "auto" }}>
      <table className="t">
        <thead><tr>{head}</tr></thead>
        <tbody>
          {children}
          <TableState colSpan={colSpan} {...state}/>
        </tbody>
      </table>
    </div>
  );
}

const usedCell = (used, size) => (
  <td className="mono" style={{ textAlign: "right", whiteSpace: "nowrap" }}>
    {fmtBytes(used)}{size ? <span className="meta"> / {fmtCap(size)}</span> : null}
  </td>
);
const parts = (r) => st("parts", { n: r.configs, points: r.points });

function ImagesTable({ rows, state }) {
  useTranslation();
  return (
    <Table colSpan={5} state={state} head={<>
      <th>{st("colImage")}</th><th>{st("colImageType")}</th><th>{st("colContains")}</th><th style={{ textAlign: "right" }}>{st("colUsedSize")}</th><th>{st("colCreated")}</th>
    </>}>
      {rows.map(r => {
        const meta = imageState(r.state);
        const purpose = NOT_IN_CATALOGUE.has(r.state) ? null : purposeMeta(r.purpose === "data" ? "data" : "system");
        return (
          <tr key={r.id}>
            <td>
              <span className="row" style={{ gap: 8 }}>
                <span className="ellip" style={{ fontWeight: 500 }} title={st("nameDataset", { name: r.name, dataset: r.dataset })}>{r.name}</span>
                {meta && <span className={`chip ${meta.cls}`} title={meta.who}>{meta.text}</span>}
              </span>
              {(r.user_refs || []).length > 0 && <div className="meta" style={{ marginTop: 2 }}>{r.user_refs.map(u => textFromCode(u.code, { name: u.name, mount: u.mount }, u.name)).join(textFromCode('common.listSep', {}, '、'))}</div>}
            </td>
            <td>{purpose ? <span className={`chip ${purpose.cls}`}>{purpose.text}</span> : <span className="muted">—</span>}</td>
            <td className="muted meta" style={{ whiteSpace: "nowrap" }}>{parts(r)}</td>
            {usedCell(r.used, r.size)}
            <td className="mono meta" style={{ whiteSpace: "nowrap" }}>{fmtDateTime(r.created_at)}</td>
          </tr>
        );
      })}
    </Table>
  );
}

function ImportsTable({ rows, readable, state, onDelete, busy }) {
  useTranslation();
  return (
    <Table colSpan={onDelete ? 4 : 3} state={{ ...state, hint: readable ? st("noImports") : st("importsUnreadable") }} head={<>
      <th>{st("colFile")}</th><th style={{ textAlign: "right" }}>{st("colUsedSize")}</th><th>{st("colUploaded")}</th>{onDelete && <th className="t-actions"></th>}
    </>}>
      {rows.map(f => {
        // 主机已经删了，这台下一轮同步才跟上；再删一次什么也不会发生。
        const following = f.state === "pending_delete";
        return (
          <tr key={f.name}>
            <td>
              <span className="row" style={{ gap: 8 }}>
                <span className="ellip" title={f.name} style={{ fontWeight: 500 }}>{f.name}</span>
                {following && <span className="chip amber" title={st("imageState.importPendingWho")}>{st("imageState.pending_delete")}</span>}
              </span>
            </td>
            {usedCell(f.used, f.size)}
            <td className="mono meta" style={{ whiteSpace: "nowrap" }}>{fmtDateTime(f.modified_at)}</td>
            {onDelete && (
              <td className="t-actions"><div>
                {!following && <button className="btn ghost danger" style={{ padding: "3px 8px" }} disabled={busy} aria-label={st("deleteNamed", { name: f.name })} onClick={() => onDelete(f)}>{st("delete")}</button>}
              </div></td>
            )}
          </tr>
        );
      })}
    </Table>
  );
}

// 文件随复制到每台，空间要等旧同步记录轮转才回来，确认前逐台说清楚。
function deleteImportMessage(file, data, nodes) {
  const lines = [st("deleteAsk", { name: file.name })];
  const writer = nodes.find(n => n.role === "active");
  const peers = nodes.filter(n => n !== writer);
  const follow = peers.filter(n => n.online).map(n => n.ip);
  const offline = peers.filter(n => !n.online).map(n => n.ip);
  if (writer) lines.push("", st("deleteNow", { ip: writer.ip }));
  if (follow.length) lines.push(st("deleteFollow", { ips: follow.join(st("enumSep")) }));
  if (offline.length) lines.push(st("deleteOffline", { ips: offline.join(st("enumSep")) }));
  lines.push("");
  if ((data.system || []).some(s => s.kind === "backup_markers")) {
    lines.push(st("deleteBackupSpace"));
  } else if (data.node_role === "single") {
    lines.push(st("deleteSpaceNow"));
  } else {
    lines.push(offline.length ? st("deleteSpaceLaterOffline") : st("deleteSpaceLater"));
  }
  return lines.join("\n");
}

function ClientsTable({ rows, state }) {
  useTranslation();
  return (
    <Table colSpan={5} state={{ ...state, hint: st("noClients") }} head={<>
      <th>{st("colClient")}</th><th>MAC</th><th>{st("colDisk")}</th><th style={{ textAlign: "right" }}>{st("colUsed")}</th><th>{st("colStatus")}</th>
    </>}>
      {rows.map(c => {
        const source = clientSource(c.disks || []);
        return (
          <tr key={c.mac || "scratch"}>
            <td style={{ fontWeight: 500 }}>{c.mac ? (c.name || st("unnamed")) : st("scratchClone")}</td>
            <td className="mono meta">{c.mac ? fmtMac(c.mac) : "—"}</td>
            <td style={{ whiteSpace: "nowrap" }}><span title={diskDetail(c.disks || [])} style={{ cursor: "help" }}>{diskSummary(c.disks || [])}</span></td>
            {usedCell(c.used)}
            <td className="muted">{clientStatus(c)}{source ? st("fromSource", { source }) : ""}</td>
          </tr>
        );
      })}
    </Table>
  );
}

function ResiduesTable({ rows, state }) {
  useTranslation();
  return (
    <Table colSpan={5} state={{ ...state, hint: st("noResidue") }} head={<>
      <th>{st("colObject")}</th><th>{st("colDataset")}</th><th style={{ textAlign: "right" }}>{st("colUsed")}</th><th>{st("colWhen")}</th><th>{st("colNote")}</th>
    </>}>
      {rows.map(r => (
        <tr key={r.dataset}>
          <td style={{ fontWeight: 500 }}>{residueLabel(r.kind)}</td>
          <td className="mono meta ellip" style={{ maxWidth: 280 }} title={r.dataset}>{r.dataset}</td>
          {usedCell(r.used)}
          <td className="mono meta" style={{ whiteSpace: "nowrap" }}>{fmtDateTime(r.created_at)}</td>
          <td className="muted" title={(r.unique || []).join(st("enumSep")) || undefined}>{residueNote(r)}</td>
        </tr>
      ))}
    </Table>
  );
}

function SystemTable({ rows, state }) {
  useTranslation();
  return (
    <Table colSpan={4} state={{ ...state, hint: st("noSystem") }} head={<>
      <th>{st("colObject")}</th><th>{st("colPath")}</th><th style={{ textAlign: "right" }}>{st("colUsed")}</th><th>{st("colNote")}</th>
    </>}>
      {rows.map(item => (
        <tr key={item.path}>
          <td style={{ fontWeight: 500 }}>{systemName(item)}</td>
          <td className="mono meta">{item.path}</td>
          {usedCell(item.used)}
          <td className="muted">{systemNote(item)}</td>
        </tr>
      ))}
    </Table>
  );
}

function BackupTable({ backup, state }) {
  useTranslation();
  const items = backup?.items || [];
  return (
    <Table colSpan={5} state={{ ...state, empty: !items.length, hint: st("noBackups") }} head={<>
      <th>{st("colImage")}</th><th>{st("colContains")}</th><th style={{ textAlign: "right" }}>{st("colUsedSize")}</th><th>{st("colCreated")}</th><th>{st("colCompare")}</th>
    </>}>
      {items.map(r => {
        const meta = backupState(r.state);
        return (
          <tr key={r.id}>
            <td className="ellip" style={{ fontWeight: 500 }} title={r.dataset}>{r.name}</td>
            <td className="muted meta" style={{ whiteSpace: "nowrap" }}>{parts(r)}</td>
            {usedCell(r.used, r.size)}
            <td className="mono meta" style={{ whiteSpace: "nowrap" }}>{fmtDateTime(r.created_at)}</td>
            <td className="muted" style={meta.warn ? { color: "var(--amber)" } : undefined}>{meta.text}</td>
          </tr>
        );
      })}
      {items.length > 0 && backup.system_used > 0 && (
        <tr>
          <td className="muted">{st("backupSystem")}</td><td className="mono meta">{st("backupPaths")}</td>
          {usedCell(backup.system_used)}<td></td><td className="muted">{st("maintained")}</td>
        </tr>
      )}
    </Table>
  );
}

function syncClauseText(part) {
  const args = { ...(part?.args || {}) };
  if (part?.list?.length) args.names = part.list.join(textFromCode("common.listSep", {}, "、"));
  return textFromCode(part?.code, args, "");
}

function syncMessage(sync) {
  if (!sync) return "";
  if (sync.message_parts?.length) {
    const lines = sync.message_parts.map(syncClauseText);
    if (lines.every(Boolean)) return lines.join(textFromCode("common.clauseSep", {}, "；"));
  }
  return textFromCode(sync.message_code, sync.message_args, sync.message || "");
}

function syncLine(data) {
  if (data.role === "backup") {
    const b = data.backup;
    if (!b?.present) return { text: st("noBackupYet") };
    if (b.pending) return { text: st("backupPending"), level: "warn" };
    return { text: b.last_backup_at ? st("lastBackup", { time: fmtDateTime(b.last_backup_at) }) : "" };
  }
  const { level, pending } = data.sync || {};
  const message = syncMessage(data.sync);
  const more = pending ? st("syncPending", { n: pending }) : "";
  return { text: [message, more].filter(Boolean).join(st("comma")), level: level === "ok" && pending ? "warn" : level };
}

const LEVEL_COLOR = { warn: "var(--amber)", error: "var(--rose)" };

function hintOf(cat, data) {
  const single = data.node_role === "single";
  switch (cat) {
    case "imports": return single ? "" : st("hintImports");
    case "client": return st("hintClient");
    case "residue": return st("hintResidue");
    case "system": return st("hintSystem");
    case "backup": return st("hintBackup");
    default: return "";
  }
}

function PoolVolumes({ pool, node, nodes = [], serverLabel, roleChip, statusChip, missing, disksPanel }) {
  useTranslation();
  const store = useStore();
  const conf = useConfirm();
  const { busy, run } = useMutation(store.toast);
  const { data, loading, error, reload } = useResource(
    async () => (missing ? null : api.listVolumes(node, pool.Name)),
    [missing, node, pool.Name],
  );
  const [picked, setPicked] = useState(null);

  const reachable = !!data?.reachable;
  // 空的类别不占地方；文件库读不到时导入文件要留着，好说明原因。
  const categories = ((reachable && data.categories) || []).filter(c =>
    c.bytes > 0 || c.count > 0 || c.id === "images" || (c.id === "imports" && !data.files_readable));
  const fallback = categories[0]?.id || "disks";
  const cat = missing ? "disks" : (picked === "disks" || categories.some(c => c.id === picked) ? picked : fallback);

  const used = reachable ? data.used : Number(pool.Used || 0);
  const cap = reachable ? data.used + data.available : Number(pool.Capacity || 0);
  const line = reachable ? syncLine(data) : { text: "" };

  const images = data?.images || [];
  const state = { loading: loading && !data, error, empty: false, hint: "" };

  const deleteImport = async (file) => {
    const ok = await conf.ask({ title: st("deleteImportTitle"), message: deleteImportMessage(file, data, nodes), danger: true, confirmText: st("delete") });
    if (ok) await run(() => api.deleteImportFile(file.name), st("deleted", { name: file.name }), { reload, errMsg: st("deleteFailed") });
  };

  return (
    <>
      <div data-testid="pool-header">
        <div className="row" style={{ flexWrap: "wrap", gap: "6px 10px", marginBottom: 10 }}>
          <span className="mono" style={{ fontSize: 18, fontWeight: 600 }}>{pool.Name}</span>
          {roleChip}
          <span className="mono muted">{data?.ip || serverLabel}</span>
          {data?.node_role && data.node_role !== "single" && (
            <span className={`chip ${data.node_role === "writer" ? "cyan" : ""}`}>{data.node_role === "writer" ? st("writer") : st("standby")}</span>
          )}
          {statusChip}
          {line.text && <span className="meta" style={{ color: LEVEL_COLOR[line.level] }}>{line.text}</span>}
          {!missing && (
            <span className="mono meta" style={{ marginLeft: "auto" }}>
              {st("usedLine", { used: fmtCap(used), cap: fmtCap(cap), free: fmtCap(cap - used) })}
              {data?.freeing > 0 ? st("freeing", { size: fmtCap(data.freeing) }) : ""}
            </span>
          )}
        </div>
        {!missing && (
          <div className="bar" style={{ display: "flex", gap: 1, height: 8 }} role="img"
            aria-label={categories.map(c => st("catBytes", { label: categoryLabel(c.id), size: fmtBytes(c.bytes) })).join(st("comma"))}>
            {categories.filter(c => c.bytes > 0 && cap > 0).map(c => (
              <span key={c.id} style={{ width: `${c.bytes / cap * 100}%`, background: CATEGORY_COLOR[c.id], borderRadius: 0, transition: "none" }}/>
            ))}
          </div>
        )}
      </div>

      {!missing && (
        <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
          {categories.map(c => (
            <button key={c.id} type="button" className={`vol-cat ${cat === c.id ? "on" : ""}`} aria-pressed={cat === c.id} onClick={() => setPicked(c.id)}>
              <i style={{ background: CATEGORY_COLOR[c.id] }}/>{categoryLabel(c.id)}<b>{fmtBytes(c.bytes)}</b>
            </button>
          ))}
          {categories.length > 0 && <span className="vol-cat-sep"/>}
          <button type="button" className={`vol-cat ${cat === "disks" ? "on" : ""}`} aria-pressed={cat === "disks"} onClick={() => setPicked("disks")}>{st("disksCache")}</button>
          <div style={{ flex: 1 }}/>
          <button className="btn ghost icon" onClick={() => reload()} title={st("refreshNow")} aria-label={st("refreshPool")}><Icons.Refresh size={13}/></button>
        </div>
      )}

      {data && !reachable && <div className="vol-error">{textFromCode(data.error_code, data.error_args, data.error)}</div>}

      {cat !== "disks" && reachable && hintOf(cat, data) && <div className="hint">{hintOf(cat, data)}</div>}

      {cat === "disks" && (reachable || missing || data || error) && disksPanel}
      {cat === "disks" && !missing && !data && !error && <div className="hint">{st("reading")}</div>}
      {reachable && cat === "images" && <ImagesTable rows={images} state={{ ...state, empty: !images.length, hint: st("noImages") }}/>}
      {reachable && cat === "imports" && <ImportsTable rows={data.imports || []} readable={data.files_readable} busy={busy}
        onDelete={data.authoritative ? deleteImport : null} state={{ ...state, empty: !(data.imports || []).length }}/>}
      {reachable && cat === "client" && <ClientsTable rows={data.clients || []} state={{ ...state, empty: !(data.clients || []).length }}/>}
      {reachable && cat === "residue" && <ResiduesTable rows={data.residues || []} state={{ ...state, empty: !(data.residues || []).length }}/>}
      {reachable && cat === "system" && <SystemTable rows={data.system || []} state={{ ...state, empty: !(data.system || []).length }}/>}
      {reachable && cat === "backup" && <BackupTable backup={data.backup} state={state}/>}
    </>
  );
}

export { PoolVolumes };
