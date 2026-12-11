// 公共格式化函数和标签表，各页面统一从这里取。
import { textFromCode } from './text.js';

export const pad2 = (n) => String(n).padStart(2, "0");

// 只缩短界面显示；API、版本比较和悬停提示仍使用完整构建号。
export const fmtVersion = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "—";
  if (raw === "dev") return textFromCode("version.dev", {}, "开发版");
  const build = raw.match(/^[0-9a-f]{7,40}(-dirty)?-.*?(\d{4})(\d{2})(\d{2})-(r\d+)$/i);
  if (build) return `${build[1] ? textFromCode("version.testPrefix", {}, "测试版 ") : ""}${build[2]}.${build[3]}.${build[4]}-${build[5]}`;
  const dirty = raw.match(/^([0-9a-f]{7,40})-dirty$/i);
  return dirty ? `${textFromCode("version.dev", {}, "开发版")} ${dirty[1].slice(0, 7)}` : raw;
};

// null（new Date(null) 是 1970 年）和 Go 零值时间都表示「尚未」。
const toDate = (iso) => {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d) || d.getFullYear() < 1971 ? null : d;
};

export const fmtDateTime = (iso) => {
  const d = toDate(iso);
  if (!d) return "—";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

export const fmtDateTimeSec = (iso) => {
  const d = toDate(iso);
  if (!d) return "—";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
};

export const fmtTime = (iso) => {
  const d = new Date(iso);
  if (isNaN(d)) return "—";
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
};

export const GiB = 1024 ** 3;
export const TiB = 1024 ** 4;

export const fmtCap = (b) => {
  b = Number(b || 0);
  if (b >= TiB) return `${(b / TiB).toFixed(2)} TiB`;
  if (b >= GiB) return `${(b / GiB).toFixed(1)} GiB`;
  return `${(b / (1024 ** 2)).toFixed(0)} MiB`;
};

// 任务名用界面上按钮的说法而非内部动作名，否则操作者对不上自己点的是哪件事。
// 语言包没有这个动作时退回后端的类型名，避免界面露出键名。
export function taskLabel(type) {
  if (!type) return "";
  return textFromCode(`taskType.${type}`, {}, type);
}

// redName 返回还原点的显示名：优先用操作者输入的名称，没有显示名的旧记录退回 ASCII 快照名。
// 机型在某还原点上的记录从哪来：只有开机成功是开过机。
export function modelSource(source) {
  if (!source) return "";
  return textFromCode(`modelSource.${source}`, {}, "");
}

export const redName = (r) => (r && (r.DisplayName || r.Name)) || "";
// 后端存规范化 MAC（无分隔符、大写，如 525400AABBCC）；显示时插回冒号，比较时去掉。
export const normMac = (s) => String(s || "").replace(/[:\-.\s]/g, "").toUpperCase();
export const fmtMac = (s) => normMac(s).match(/.{1,2}/g)?.join(":") || (s || "");
