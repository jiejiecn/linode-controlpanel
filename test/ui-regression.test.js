import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web');
const read = name => fs.readFileSync(path.join(web, name), 'utf8');
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rule = (css, selector) => {
  const match = css.match(new RegExp(`(?:^|\\n)${escapeRegExp(selector)}\\s*\\{([^{}]*)\\}`));
  assert.ok(match, `找不到 CSS 规则 ${selector}`);
  return match[1];
};

test('compact interactive labels in Reserved IP and Domains use the label token, not caption', () => {
  const checks = [
    ['domains.css', '.dom-nsguide'],
    ['domains.css', '.dom-rchip'],
    ['domains.css', '.dom-axfr-link'],
    ['reserved-ips.css', '.rsv-suggest'],
  ];
  for (const [file, selector] of checks) {
    const body = rule(read(file), selector);
    assert.match(body, /var\(--fs-label\)/, `${file} ${selector} 应使用 13px 的 label 字号`);
    assert.doesNotMatch(body, /var\(--fs-caption\)/, `${file} ${selector} 不应把 caption 用在可交互文字上`);
  }
});

test('Reserved IP modal keeps account email, region subtitle and public IP addresses visible', () => {
  const reserved = read('reserved-ips.css');
  for (const selector of ['.rsv-acct-copy small', '.rsv-lright .mono']) {
    const body = rule(reserved, selector);
    assert.match(body, /white-space:\s*normal/, `${selector} 应允许换行`);
    assert.doesNotMatch(body, /text-overflow:\s*ellipsis/, `${selector} 不应省略关键信息`);
  }
  const region = read('region-picker.css');
  assert.match(rule(region, '.region-v2 .rp-tile-sub'), /white-space:\s*normal/, '区域副标题应可换行而不是截断');
  assert.match(rule(region, '.region-v2 .rp-country'), /min-height:\s*18px/, '国家徽标高度应容纳 caption 行盒');
});

test('Reserved IP assignment never auto-selects the first Linode', () => {
  const source = read('views/reserved-ips.js');
  const start = source.indexOf('watch(assignTargets');
  assert.ok(start >= 0, '应保留 assignTargets 选择校验 watcher');
  const end = source.indexOf('});', start);
  assert.ok(end > start);
  const block = source.slice(start, end + 3);
  assert.doesNotMatch(block, /list\s*\[\s*0\s*\]/, '加载目标列表后不得静默选中第一项');
  assert.match(block, /assign\.selectedId\s*=\s*null/, '只有已失效的选择才应被清空');
});

test('cloning a disabled domain warns before and after the clone request', () => {
  const source = read('views/domains.js');
  assert.ok(source.includes("d && d.status === 'disabled'"));
  assert.ok(source.includes('克隆会保留停用状态'));
  assert.ok(source.includes("const cloneDisabled = made.status === 'disabled'"));
  assert.ok(source.includes("cloneDisabled ? 'warn' : 'success'"));
});

test('top module navigation uses short Host and LKE labels without changing page titles', () => {
  const source = read('app.js');
  assert.ok(source.includes("{ name: 'lke', label: 'Kubernetes', navLabel: 'LKE'"), 'LKE 顶部导航应使用独立短标签');
  assert.ok(source.includes("{ type: 'split', key: 'compute', name: 'instances', label: '主机'"), '主机顶部入口应使用短标签');
  assert.ok(source.includes('label: t.navLabel || t.label'), '导航渲染应优先使用 navLabel');
});

test('boot template library exposes an account filter and groups templates under account headings', () => {
  const source = read('views/boot.js');
  assert.match(source, /class="bv-filter-label">按账号<\/span>/, '模板库应显式展示“按账号”筛选标签');
  assert.match(source, /v-model="libAccount"[^>]+aria-label="按账号筛选模板"/, '账号筛选应绑定 libAccount');
  assert.ok(source.includes('const templateGroups = computed('), '模板库应计算按账号分组');
  assert.ok(source.includes('v-for="g in templateGroups"'), '模板库应遍历账号分组');
  assert.ok(source.includes('v-for="t in g.items"'), '分组内应渲染各自账号的模板卡片');
  assert.ok(source.includes('{{ g.items.length }}'), '组头应显示该账号的模板数量');
  assert.ok(source.includes('templateGroups, presetPct'), '账号分组应暴露给模板视图');
});
