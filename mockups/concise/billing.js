/* LUMEN / concise — billing chart + heat table (static mockup data mirrors the demo account) */
(function () {
  const root = document.getElementById('bill-chart');
  if (!root) return;

  const accounts = {
    prod: { name: '生产账号', values: [1582.40, 1611.90, 1640.35, 1702.80, 1688.12, 1745.60, 1798.44, 1812.00, 1876.30, 1950.72, 2033.18, 2105.64], unpaid: 186.42 },
    test: { name: '测试账号', values: [64.20, 71.80, 0, 88.40, 96.15, 92.70, 101.32, 118.06, 112.40, 127.90, 131.25, 124.60], unpaid: 12.80 },
    overseas: { name: '海外业务', values: [null, 420.50, 455.10, 498.75, 530.20, 612.40, 688.90, 702.35, 765.80, 842.10, 911.47, 978.30], unpaid: 97.15 },
  };
  const keys = ['prod', 'test', 'overseas'];
  const money = v => v == null ? '—' : '$' + Math.round(v).toLocaleString('en-US');
  const money2 = v => '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const totals = Array.from({ length: 12 }, (_, i) => keys.reduce((n, k) => n + (accounts[k].values[i] || 0), 0));
  const grand = totals.reduce((a, b) => a + b, 0);
  const max = 4000;
  const pct = v => (v / max * 100).toFixed(3) + '%';

  // y-axis + horizontal guides
  document.getElementById('y-inner').innerHTML = [0, 1000, 2000, 3000, 4000].map(v => `<span class="y-tick" style="bottom:${pct(v)}">$${v.toLocaleString('en-US')}</span>`).join('');
  let plot = [0, 1000, 2000, 3000, 4000].map(v => `<span class="gridline${v === 0 ? ' zero' : ''}" style="bottom:${pct(v)}"></span>`).join('');
  const avg = grand / 12;
  plot += `<span class="avg-line" style="bottom:${pct(avg)}"><span class="avg-tag">月均 $${Math.round(avg).toLocaleString('en-US')}</span></span>`;

  const bar = (monthIndex, total, extraClass, label, displayValue, valueLabel) => {
    const segs = keys.map(k => {
      const v = accounts[k].values[monthIndex];
      if (!v) return '';
      return `<i class="bar-seg ${k}" style="flex:${v}"></i>`;
    }).join('');
    const tipRows = keys.map(k => {
      const v = accounts[k].values[monthIndex];
      return `<span class="tip-row"><span><i class="tdot" style="background:${k === 'prod' ? '#527963' : k === 'test' ? '#7da3ba' : '#ff8158'}"></i>${accounts[k].name}</span><b>${v == null ? '—' : money(v)}</b></span>`;
    }).join('');
    const tip = `<span class="tip"><span class="tip-head">${label}账单 · ${money(total)}</span>${tipRows}<span class="tip-total">合计<b>${money(total)}</b></span></span>`;
    return `<div class="bcol hoverable ${extraClass || ''}" style="--h:${pct(total)}">${tip}${valueLabel ? `<span class="bar-value ${extraClass || ''}">${valueLabel}</span>` : ''}<div class="bar-stack ${extraClass || ''}" role="img" aria-label="${label}账单 ${money(total)}">${segs}</div><span class="xlabel">${displayValue}</span></div>`;
  };

  plot += '<div class="bars">';
  totals.forEach((t, i) => {
    plot += bar(i, t, '', '2026 年 ' + (i + 1) + ' 月', (i + 1) + '月', i === 11 ? money(t) : '');
  });
  const unpaidTotal = keys.reduce((n, k) => n + accounts[k].unpaid, 0);
  // the unpaid bar is hatched instead of stacked
  const unpaidTip = keys.map(k => `<span class="tip-row"><span><i class="tdot" style="background:${k === 'prod' ? '#527963' : k === 'test' ? '#7da3ba' : '#ff8158'}"></i>${accounts[k].name}</span><b>$${accounts[k].unpaid.toFixed(2)}</b></span>`).join('');
  plot += `<div class="bcol unpaid" style="--h:${pct(unpaidTotal)}"><span class="tip"><span class="tip-head">本期未出账</span>${unpaidTip}<span class="tip-total">合计<b>${money2(unpaidTotal)}</b></span></span><span class="bar-value unpaid">${money(unpaidTotal)}</span><div class="bar-stack unpaid" role="img" aria-label="本期未出账 ${money2(unpaidTotal)}"></div><span class="xlabel">本期</span></div>`;
  plot += '</div>';
  root.innerHTML = plot;

  // heat table
  const table = document.getElementById('bill-table');
  if (!table) return;
  const months = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
  const rowMax = { prod: Math.max(...accounts.prod.values), test: Math.max(...accounts.test.values), overseas: Math.max(...accounts.overseas.values) };
  const cell = (key, v) => {
    if (v == null) return `<td><span class="amt empty">—</span></td>`;
    if (v === 0) return `<td><span class="amt empty" title="$${v.toFixed(2)}">$0</span></td>`;
    const a = (0.055 + 0.165 * (v / rowMax[key])).toFixed(3);
    return `<td><span class="amt cell-${key}" style="--a:${a}" title="$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}">${money(v)}</span></td>`;
  };
  let html = '';
  keys.forEach(k => {
    const a = accounts[k];
    const rowTotal = a.values.reduce((n, v) => n + (v || 0), 0);
    html += `<tr><td><i class="row-dot dot ${k}"></i>${a.name}</td>`;
    a.values.forEach(v => { html += cell(k, v); });
    html += `<td class="unpaid-col"><span class="amt" style="color:#4e7892" title="${money2(a.unpaid)}">${money(a.unpaid)}</span></td><td class="total">${money(rowTotal)}</td></tr>`;
  });
  table.querySelector('tbody').innerHTML = html;
  const monthTotalCells = totals.map(t => `<td><span class="tf-month">${money(t)}</span></td>`).join('');
  table.querySelector('tfoot').innerHTML = `<tr><td>合计</td>${monthTotalCells}<td class="unpaid-col"><span class="grand unpaid">${money(unpaidTotal)}</span></td><td class="total"><span class="grand">${money(grand)}</span></td></tr>`;
})();
