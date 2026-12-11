// 操作日志由审计中间件自动记录，登录日志（含失败）由登录处理器记录。
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Icons } from '../icons.jsx';
import { Select, SearchBox, TableState, Pager } from '../primitives.jsx';
import { api } from '../../lib/api.js';
import { useResource, usePageState } from '../../lib/hooks.js';
import { fmtDateTimeSec as fmtDateTime } from '../../lib/format.js';
const { useState } = React;

// 模块名是审计记录里的原文，筛选值必须原样交给后端；下拉只翻译显示。
const MODULES = [
  ["image", "镜像"],
  ["terminal", "终端"],
  ["group", "分组"],
  ["storage", "存储"],
  ["user", "用户"],
  ["server", "服务器"],
  ["backup", "备份"],
  ["driver", "驱动"],
  ["adapt", "适配"],
  ["log", "日志"],
  ["settings", "系统参数"],
  ["alarm", "告警"],
  ["system", "系统"],
];
const MODULE_LABEL = {
  "镜像": "image",
  "终端": "terminal",
  "分组": "group",
  "存储": "storage",
  "用户": "user",
  "服务器": "server",
  "备份": "backup",
  "系统参数": "settings",
  "驱动": "driver",
  "日志": "log",
  "告警": "alarm",
  "登录": "login",
  "系统": "system",
  "适配": "adapt",
};
const ACTION_LABEL = {
  "导入": "import",
  "导出": "export",
  "导出下载": "exportTicket",
  "移动": "move",
  "合并": "merge",
  "派生": "fork",
  "设为默认": "default",
  "改密码": "password",
  "执行": "run",
  "体检": "health",
  "推荐": "recommend",
  "状态变更": "status",
  "替换": "replace",
  "移除": "remove",
  "刷新": "flush",
  "服务操作": "action",
  "超管": "super",
  "超管停机": "stop",
  "确认告警": "ack",
  "读缓存": "readCache",
  "写缓存": "writeCache",
  "磁盘变更": "disks",
  "新建": "create",
  "更新": "update",
  "删除": "delete",
  "登录": "login",
  "登录成功": "loginOk",
  "登录失败": "loginFail",
  "登录失败：用户名或密码错误": "loginBadCreds",
};

function auditText(raw, table, prefix, t) {
  if (!raw) return "—";
  const id = table[raw];
  if (!id) return raw;
  return t(`${prefix}.${id}`);
}

const fmtCost = (ms) => {
  ms = Number(ms || 0);
  if (ms <= 0) return "—";
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
};


function PageLogs() {
  const { t } = useTranslation();
  const [tab, setTab] = useState("operation");
  const [q, setQ] = useState("");
  const [appliedQ, setAppliedQ] = useState("");
  const [moduleF, setModuleF] = useState("");
  const [statusF, setStatusF] = useState("");
  const { page, size, setPage, pager } = usePageState();

  const { data, loading, error, reload: load } = useResource(() => api.listLogs({
    type: tab,
    q: appliedQ,
    module: tab === "operation" ? moduleF : "",
    status: statusF,
    page, size,
  }), [tab, appliedQ, moduleF, statusF, page, size]);
  const items = (data && data.items) || [];
  const total = (data && data.total) || 0;

  const apply = () => { setPage(1); if (appliedQ === q) load(); else setAppliedQ(q); };
  const switchTab = (next) => { setTab(next); setModuleF(""); setPage(1); };
  const isOp = tab === "operation";

  return (
    <div className="fade-in" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="tabs">
        <div className={`tab ${isOp ? "active" : ""}`} onClick={() => switchTab("operation")}>{t("logs.operation")}</div>
        <div className={`tab ${!isOp ? "active" : ""}`} onClick={() => switchTab("login")}>{t("logs.signIn")}</div>
        <div style={{ flex: 1 }}/>
      </div>

      <div className="card" style={{ padding: "10px 14px", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <SearchBox value={q} onChange={setQ} onSubmit={apply} placeholder={isOp ? t("logs.opPlaceholder") : t("logs.loginPlaceholder")}/>
        {isOp && <Select value={moduleF} onChange={v => { setModuleF(v); setPage(1); }} options={[{ value: "", label: t("logs.allModules") }, ...MODULES.map(([id, value]) => ({ value, label: t(`logs.moduleName.${id}`) }))]} style={{ width: "auto", minWidth: 130 }}/>}
        <Select value={statusF} onChange={v => { setStatusF(v); setPage(1); }} options={[{ value: "", label: t("logs.allStatus") }, { value: "ok", label: t("logs.ok") }, { value: "err", label: t("logs.failed") }]} style={{ width: "auto", minWidth: 110 }}/>
        <button className="btn" onClick={() => apply()}><Icons.Search size={12}/> {t("logs.query")}</button>
        <div style={{ flex: 1 }}/>
        <span className="meta">{t("logs.total", { n: total })}</span>
        <button className="btn ghost icon" onClick={() => load()}><Icons.Refresh size={14}/></button>
      </div>

      <div className="card" style={{ padding: 0 }}>
        <table className="t">
          {isOp ? (
            <thead><tr><th>{t("logs.time")}</th><th>{t("logs.user")}</th><th>{t("logs.module")}</th><th>{t("logs.actionHeading")}</th><th>{t("logs.detail")}</th><th>IP</th><th>{t("logs.cost")}</th><th>{t("logs.status")}</th></tr></thead>
          ) : (
            <thead><tr><th>{t("logs.time")}</th><th>{t("logs.user")}</th><th>IP</th><th>{t("logs.client")}</th><th>{t("logs.result")}</th><th>{t("logs.status")}</th></tr></thead>
          )}
          <tbody>
            {items.map(l => isOp ? (
              <tr key={l.ID}>
                <td className="mono muted" style={{ fontSize: 12 }}>{fmtDateTime(l.CreatedAt)}</td>
                <td><div className="row" style={{ gap: 6 }}><div style={{ width: 22, height: 22, borderRadius: "50%", background: "var(--bg-3)", display: "grid", placeItems: "center", fontSize: 11, fontWeight: 600 }}>{(l.Username || "?").charAt(0).toUpperCase()}</div>{l.Username || "—"}</div></td>
                <td><span className="chip">{auditText(l.Module, MODULE_LABEL, "logs.moduleName", t)}</span></td>
                <td>{auditText(l.Action, ACTION_LABEL, "logs.action", t)}</td>
                <td className="mono muted ellip" style={{ fontSize: 12, maxWidth: 280 }} title={l.Detail || ""}>{l.Detail || "—"}</td>
                <td className="mono muted" style={{ fontSize: 12 }}>{l.IP || "—"}</td>
                <td className="mono muted" style={{ fontSize: 12 }}>{fmtCost(l.CostMs)}</td>
                <td>{l.Status === "ok" ? <span className="chip emerald">{t("logs.ok")}</span> : <span className="chip rose">{l.HTTPStatus ? t("logs.failedCode", { status: l.HTTPStatus }) : t("logs.failed")}</span>}</td>
              </tr>
            ) : (
              <tr key={l.ID}>
                <td className="mono muted" style={{ fontSize: 12 }}>{fmtDateTime(l.CreatedAt)}</td>
                <td><div className="row" style={{ gap: 6 }}><div style={{ width: 22, height: 22, borderRadius: "50%", background: "var(--bg-3)", display: "grid", placeItems: "center", fontSize: 11, fontWeight: 600 }}>{(l.Username || "?").charAt(0).toUpperCase()}</div>{l.Username || "—"}</div></td>
                <td className="mono">{l.IP || "—"}</td>
                <td className="muted ellip" style={{ fontSize: 12, maxWidth: 320 }} title={l.UserAgent || ""}>{l.UserAgent || "—"}</td>
                <td>{auditText(l.Action, ACTION_LABEL, "logs.action", t)}</td>
                <td>{l.Status === "ok" ? <span className="chip emerald">{t("logs.ok")}</span> : <span className="chip rose">{t("logs.failed")}</span>}</td>
              </tr>
            ))}
            <TableState colSpan={isOp ? 8 : 6} loading={loading} error={error} empty={!items.length} hint={t("logs.empty")}/>
          </tbody>
        </table>
        <Pager {...pager(total)}/>
      </div>
    </div>
  );
}

window.PageLogs = PageLogs;

export { PageLogs };
