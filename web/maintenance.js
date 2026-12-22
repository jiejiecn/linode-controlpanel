// Account maintenance vocabulary and grouping (pure, no Vue)

export const MSTATUS = {
  pending: ['info', '待安排'], scheduled: ['info', '已排期'], started: ['warn', '已开始'], in_progress: ['warn', '进行中'], 'in-progress': ['warn', '进行中'],
  completed: ['ok', '已完成'], canceled: ['off', '已取消'], cancelled: ['off', '已取消'],
};
export const MTYPE = { reboot: '重启', cold_migration: '冷迁移', live_migration: '在线迁移', migrate: '迁移', auto: '自动维护', power_off_on: '关机后重启' };
export const MPOLICY = { 'linode/power_off_on': '关机后重启', 'linode/migrate': '自动迁移' };
export const MGROUPS = [
  { key: 'active', label: '进行中', icon: 'refresh', desc: '主机正在维护，可能会短暂不可用' },
  { key: 'upcoming', label: '待执行', icon: 'calendar', desc: '按计划时间先后排列，请提前安排业务' },
  { key: 'done', label: '已完成', icon: 'check', desc: '按完成时间倒序，包含已取消的记录' },
];

export function maintenanceGroup(m) {
  const s = String(m.status || '').toLowerCase();
  if (['started', 'in_progress', 'in-progress'].includes(s)) return 'active';
  if (['completed', 'canceled', 'cancelled'].includes(s)) return 'done';
  if (['pending', 'scheduled'].includes(s)) return 'upcoming';
  // unknown status: infer from timestamps
  if (m.complete_time) return 'done';
  if (m.start_time) return 'active';
  return 'upcoming';
}
// Sort within a group: upcoming by planned time asc, active by start asc, done by completion desc
export function sortMaintenance(list, group) {
  const t = v => v || '';
  const out = [...list];
  if (group === 'upcoming') out.sort((a, b) => t(a.when).localeCompare(t(b.when)));
  else if (group === 'active') out.sort((a, b) => t(a.start_time || a.when).localeCompare(t(b.start_time || b.when)));
  else out.sort((a, b) => t(b.complete_time || b.when).localeCompare(t(a.complete_time || a.when)));
  return out;
}
