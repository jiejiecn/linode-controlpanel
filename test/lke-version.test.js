import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseK8sVersion, k8sMinor, compareK8sMinor, isPoolVersionOutdated, formatPoolVersion, normalizeDashboardUrl,
} from '../web/lke-version.js';

const read = rel => readFileSync(new URL('../' + rel, import.meta.url), 'utf8');

test('D-04: node pool 1.37.1 is synced with control plane 1.37 (patch difference only)', () => {
  // Real report evidence: cluster k8s_version=1.37, node image linode/debian13-kube-v1.37.1.
  assert.equal(k8sMinor('1.37.1'), '1.37');
  assert.equal(compareK8sMinor('1.37.1', '1.37'), 0);
  assert.equal(isPoolVersionOutdated('1.37.1', '1.37'), false);
  assert.equal(isPoolVersionOutdated('1.37.6', '1.37.1'), false);
  assert.equal(isPoolVersionOutdated('1.37.0', '1.37'), false);
});

test('D-04: a pool on an older minor is still reported as outdated', () => {
  assert.equal(isPoolVersionOutdated('1.36.4', '1.37'), true);
  assert.equal(isPoolVersionOutdated('1.36', '1.37.0'), true);
  assert.equal(isPoolVersionOutdated('1.9', '1.10'), true);
  assert.equal(compareK8sMinor('1.36.4', '1.37'), -1);
});

test('D-04: mixed, missing and unparseable versions never produce a false recycle warning', () => {
  const cases = [
    ['mixed', '1.37'], ['MIXED', '1.37'], ['', '1.37'], [null, '1.37'], [undefined, '1.37'],
    ['1.37', ''], ['1.37', undefined], ['1.37', 'mixed'], ['unknown', '1.37'], ['1.37.1.2', '1.37'],
    ['1.38', '1.37'], // a pool ahead of the control plane is not something to recycle
  ];
  for (const [pool, control] of cases) {
    assert.equal(isPoolVersionOutdated(pool, control), false, `${String(pool)} vs ${String(control)}`);
  }
});

test('D-04: version parsing uses numeric major.minor, tolerates a v prefix, and rejects junk', () => {
  assert.deepEqual(parseK8sVersion('1.37'), { major: 1, minor: 37, patch: null });
  assert.deepEqual(parseK8sVersion('v1.37.1'), { major: 1, minor: 37, patch: 1 });
  assert.deepEqual(parseK8sVersion(' 1.37.1-rc.1 '), { major: 1, minor: 37, patch: 1 });
  assert.equal(parseK8sVersion('mixed'), null);
  assert.equal(parseK8sVersion(''), null);
  assert.equal(parseK8sVersion('1'), null);
  assert.equal(parseK8sVersion('1.37.1.2'), null);
  assert.equal(k8sMinor('nope'), '');
  assert.equal(formatPoolVersion('1.37.1', '1.37'), 'v1.37.1');
  assert.equal(formatPoolVersion('', '1.37'), 'v1.37');
  assert.equal(formatPoolVersion('mixed', '1.37'), 'mixed');
  assert.equal(formatPoolVersion(null, null), 'v—');
});

test('D-04: lke view delegates both pool version checks to the shared minor-version helper', () => {
  const src = read('web/views/lke.js');
  assert.match(src, /import \{[^}]*isPoolVersionOutdated[^}]*\} from '\.\.\/lke-version\.js'/);
  assert.match(src, /const poolOutdated = \(p, controlVersion\) => isPoolVersionOutdated\(p\?\.k8sVersion, controlVersion\)/);
  assert.match(src, /const isPoolOutdated = p => poolOutdated\(p, d\.value\?\.k8s_version\)/);
  assert.match(src, /const poolVersionBadge = c => \(c\.pools \|\| \[\]\)\.some\(p => poolOutdated\(p, c\.k8s_version\)\) \? '节点池待回收' : ''/);
  // The old strict string comparisons (which flagged 1.37 vs 1.37.1) must be gone.
  assert.doesNotMatch(src, /p\.k8sVersion !== d\.value\.k8s_version/);
  assert.doesNotMatch(src, /p\.k8sVersion !== c\.k8s_version/);
  assert.doesNotMatch(src, /p\.k8sVersion !== 'mixed'/);
});

test('D-09: only absolute http(s) dashboard URLs are accepted', () => {
  assert.equal(normalizeDashboardUrl('https://dashboard.791334.linodelke.net'), 'https://dashboard.791334.linodelke.net');
  assert.equal(normalizeDashboardUrl('  https://example.com/path?x=1  '), 'https://example.com/path?x=1');
  assert.equal(normalizeDashboardUrl('http://127.0.0.1:8080/'), 'http://127.0.0.1:8080/');
  const bad = ['', '   ', null, undefined, 0, {}, [], 'javascript:alert(1)', 'data:text/html,x', '//evil.example', '/relative', 'dashboard.example.com', 'ftp://example.com'];
  for (const value of bad) assert.equal(normalizeDashboardUrl(value), '', String(value));
});

test('D-09: lke view prefetches, gates and disables Dashboard when the URL is empty/invalid', () => {
  const src = read('web/views/lke.js');
  assert.match(src, /normalizeDashboardUrl\(r\?\.url\)/);
  assert.match(src, /loadDashboard\(sel, \{ force: true \}\)/);
  assert.match(src, /:disabled="!dashboardUrl\(d\)"/);
  assert.match(src, /:title="dashboardHint\(d\)"/);
  assert.match(src, /:disabled="dashboardBlocked\(c\)"/);
  assert.match(src, /window\.open\(known, '_blank', 'noopener'\)/);
  // Never navigate a tab straight to an unvalidated API value; close a blank tab on failure.
  assert.doesNotMatch(src, /w\.location\.href = r\.url/);
  assert.doesNotMatch(src, /window\.open\(r\.url/);
  assert.match(src, /w\?\.close\(\)/);
  assert.match(src, /当前集群未返回 Dashboard 地址/);
});

test('D-08: firewall editor reads options from the current account API without local Mock demo copy', () => {
  const src = read('web/views/firewall-editor.js');
  assert.doesNotMatch(src, /Mock 演示/);
  assert.match(src, /api\('\/firewall-options'\)/);
});
