// Small, dependency-free YAML helpers for Kubernetes manifests in the Explorer.
// Reading uses a deliberately limited YAML subset; the editor always writes the same subset.
const pad = n => ' '.repeat(n);
const scalar = v => {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  const s = String(v);
  if (s === '') return '""';
  if (/^[A-Za-z0-9_.\/:@-]+$/.test(s) && !/^(true|false|null|yes|no|on|off|~)$/i.test(s) && !/^[+-]?\d+(\.\d+)?$/.test(s) && !/^\d/.test(s)) return s;
  if (/^[A-Za-z0-9_.\/:@-]+$/.test(s) && /[a-zA-Z_\/]/.test(s) && !/^(true|false|null|yes|no|on|off|~)$/i.test(s)) return s;
  return JSON.stringify(s);
};
export function toYaml(value, indent = 0) {
  const lines = [];
  const emit = (v, ind) => {
    if (Array.isArray(v)) {
      if (!v.length) { lines.push(pad(ind) + '[]'); return; }
      for (const item of v) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const sub = toYaml(item, ind + 2).split('\n');
          lines.push(pad(ind) + '- ' + sub[0].slice(ind + 2));
          for (let i = 1; i < sub.length; i++) lines.push(sub[i]);
        } else if (Array.isArray(item)) {
          lines.push(pad(ind) + '-'); lines.push(toYaml(item, ind + 2));
        } else lines.push(pad(ind) + '- ' + scalar(item));
      }
    } else if (v && typeof v === 'object') {
      const keys = Object.keys(v).filter(k => v[k] !== undefined);
      if (!keys.length) { lines.push(pad(ind) + '{}'); return; }
      for (const k of keys) {
        const val = v[k];
        if (val && typeof val === 'object' && ((Array.isArray(val) && val.length) || (!Array.isArray(val) && Object.keys(val).length))) {
          lines.push(pad(ind) + k + ':');
          emit(val, ind + 2);
        } else if (Array.isArray(val)) lines.push(pad(ind) + k + ': []');
        else if (val && typeof val === 'object') lines.push(pad(ind) + k + ': {}');
        else lines.push(pad(ind) + k + ': ' + scalar(val));
      }
    } else lines.push(pad(ind) + scalar(v));
  };
  emit(value, indent);
  return lines.join('\n');
}

export function parseYaml(text) {
  const lines = [];
  for (const raw of String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!raw.trim() || raw.trimStart().startsWith('#')) continue;
    const ind = raw.match(/^ */)[0].length;
    lines.push({ ind, s: raw.slice(ind).trimEnd() });
  }
  let i = 0;
  const pair = s => {
    const m = /^("[^"]*"|'[^']*'|[^:]+):(?:\s+(.*))?$/.exec(s);
    if (!m) return null;
    let key = m[1].trim(); if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) key = key.slice(1, -1);
    return [key, m[2] === undefined ? '' : m[2]];
  };
  const scalar = v => {
    const s = v.trim();
    if (s === '{}') return {};
    if (s === '[]') return [];
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (s === 'null' || s === '~') return null;
    if (s.startsWith('"') && s.endsWith('"')) { try { return JSON.parse(s); } catch { return s.slice(1, -1); } }
    if (s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
    return s;
  };
  function block(ind) {
    if (i >= lines.length) return null;
    if (lines[i].s.startsWith('- ')) return seq(ind);
    const obj = {};
    while (i < lines.length && lines[i].ind === ind && !lines[i].s.startsWith('- ')) {
      const p = pair(lines[i].s); if (!p) throw new Error('YAML 第 ' + (i + 1) + ' 行缺少冒号分隔的键值');
      i++;
      if (p[1] !== '') obj[p[0]] = scalar(p[1]);
      else if (i < lines.length && (lines[i].ind > ind || (lines[i].ind === ind && lines[i].s.startsWith('- ')))) obj[p[0]] = block(lines[i].ind);
      else obj[p[0]] = null;
    }
    return obj;
  }
  function seq(ind) {
    const arr = [];
    while (i < lines.length && lines[i].ind === ind && lines[i].s.startsWith('- ')) {
      const rest = lines[i].s.slice(2).trim(); i++;
      if (!rest) { arr.push(i < lines.length && lines[i].ind > ind ? block(lines[i].ind) : null); continue; }
      const p = pair(rest);
      if (!p) { arr.push(scalar(rest)); continue; }
      const itemInd = ind + 2, obj = {};
      if (p[1] !== '') obj[p[0]] = scalar(p[1]);
      else if (i < lines.length && lines[i].ind > itemInd) obj[p[0]] = block(lines[i].ind);
      else obj[p[0]] = null;
      while (i < lines.length && lines[i].ind === itemInd && !lines[i].s.startsWith('- ')) {
        const q = pair(lines[i].s); if (!q) throw new Error('YAML 第 ' + (i + 1) + ' 行格式不正确'); i++;
        if (q[1] !== '') obj[q[0]] = scalar(q[1]);
        else if (i < lines.length && lines[i].ind > itemInd) obj[q[0]] = block(lines[i].ind);
        else obj[q[0]] = null;
      }
      arr.push(obj);
    }
    return arr;
  }
  if (!lines.length) throw new Error('YAML 内容为空');
  const value = block(lines[0].ind);
  if (i < lines.length) throw new Error('YAML 缩进或结构不正确（第 ' + (i + 1) + ' 行附近）');
  return value;
}

export function ageText(ts) {
  if (!ts) return '—';
  const t = new Date(ts).getTime(); if (!Number.isFinite(t)) return '—';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return s < 5 ? '刚刚' : Math.floor(s) + 's';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  if (s < 86400 * 30) return Math.floor(s / 86400) + 'd';
  if (s < 86400 * 365) return Math.floor(s / 86400 / 30) + 'mo';
  return Math.floor(s / 86400 / 365) + 'y';
}

