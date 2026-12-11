// 有代码就按当前语言取句子；没有代码或语言包还不认识时，用调用方给的原文。
import i18n from '../i18n.js';

// 参数里可以再套一层翻译键（如 value_code、detail_code + detail_args）以及体检明细的 clauses。
// 旧记录没有这些字段，仍用原来的中文。
function expandArgs(args) {
  if (!args) return {};
  const out = { ...args };
  for (const k of Object.keys(out)) {
    if (!k.endsWith('_code') || !out[k]) continue;
    const target = k.slice(0, -5);
    if (!target) continue;
    const argsKey = `${target}_args`;
    let subArgs = null;
    if (out[argsKey]) {
      if (typeof out[argsKey] === 'string') {
        try { subArgs = JSON.parse(out[argsKey]); } catch { subArgs = null; }
      } else if (typeof out[argsKey] === 'object') {
        subArgs = out[argsKey];
      }
    }
    if (!subArgs) {
      subArgs = { ...out };
      delete subArgs[k];
      delete subArgs[argsKey];
    }
    out[target] = textFromCode(out[k], subArgs, out[target] || '');
  }
  for (const k of Object.keys(out)) {
    if (!k.endsWith('_items') || !out[k]) continue;
    const target = k.slice(0, -6);
    if (!target) continue;
    let items = out[k];
    if (typeof items === 'string') {
      try { items = JSON.parse(items); } catch { items = null; }
    }
    if (Array.isArray(items) && items.length) {
      const labels = items.map((item) => textFromCode(item && item.code, item && item.args, (item && item.text) || ''));
      if (labels.every(Boolean)) out[target] = labels.join(textFromCode('common.listSep', {}, '、'));
    }
  }
  if (out.clauses) {
    let parts = out.clauses;
    if (typeof parts === 'string') {
      try { parts = JSON.parse(parts); } catch { parts = null; }
    }
    if (Array.isArray(parts) && parts.length) {
      const lines = parts.map((part) => textFromCode(part && part.code, part && part.args, (part && part.text) || ''));
      if (lines.every(Boolean)) out.problems = lines.join(textFromCode('common.clauseSep', {}, '；'));
    }
  }
  return out;
}

export function textFromCode(code, args, fallback) {
  const expanded = expandArgs(args);
  if (code && i18n.exists(code)) return i18n.t(code, expanded);
  return fallback || '';
}

export function alarmTypeLabel(type) {
  if (!type) return '';
  return textFromCode(`alarmType.${type}`, {}, type);
}
