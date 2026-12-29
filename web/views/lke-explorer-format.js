// Pure number formatting shared by LKE Explorer KPI summaries and node tables.
// Keep units in exactly one place: callers should not append "核" / "GiB" again.
export function cpuAmount(m) {
  const n = Number(m) || 0;
  return (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1);
}

export function fmtCpu(m) {
  return cpuAmount(m) + ' 核';
}

export function fmtMem(mi) {
  const n = Number(mi) || 0;
  return n >= 1024 ? (n / 1024).toFixed(1) + ' GiB' : Math.round(n) + ' Mi';
}

export function fmtCpuPair(req, alloc) {
  return `${cpuAmount(req)} / ${cpuAmount(alloc)} 核`;
}

export function fmtMemPair(req, alloc) {
  return `${fmtMem(req)} / ${fmtMem(alloc)}`;
}
