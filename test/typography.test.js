import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web');
const tokenFile = 'typography.css';
const sourceFiles = name => !name.startsWith('vendor') && /\.(?:css|html|js)$/.test(name);
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  if (entry.name === 'vendor' || entry.name === 'fonts') return [];
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? walk(full) : [full];
});
const files = walk(web).filter(file => sourceFiles(path.basename(file)));
const rel = file => path.relative(web, file).replaceAll('\\', '/');

test('typography tokens are defined once and every token reference resolves', () => {
  const tokens = fs.readFileSync(path.join(web, tokenFile), 'utf8');
  const defined = new Set([...tokens.matchAll(/(--fs-[a-z0-9-]+)\s*:/g)].map(match => match[1]));
  for (const required of ['--fs-caption', '--fs-label', '--fs-body', '--fs-control', '--fs-code', '--fs-section', '--fs-detail', '--fs-page']) {
    assert.ok(defined.has(required), `缺少排版 Token ${required}`);
  }
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(/var\((--fs-[a-z0-9-]+)\)/g)) {
      assert.ok(defined.has(match[1]), `${rel(file)} 引用了未定义的字号 Token ${match[1]}`);
    }
  }
});

test('no literal font sizes remain outside the central typography stylesheet', () => {
  const violations = [];
  for (const file of files) {
    const name = rel(file);
    if (name === tokenFile) continue;
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, index) => {
      // CSS/JS/HTML font sizes and font shorthands must all consume --fs-* tokens.
      const literal = /(?:font-size\s*:\s*|font-size\s*=\s*["']|font(?:-size)?\s*:\s*[^;"'`}]*?)\b\d+(?:\.\d+)?(?:px|rem|em)\b|fontSize\s*:\s*['"]?\d+(?:\.\d+)?(?:px|rem|em)/i;
      if (literal.test(line)) violations.push(`${name}:${index + 1}`);
    });
  }
  assert.deepEqual(violations, [], `发现未使用排版 Token 的字号：${violations.slice(0, 20).join(', ')}`);
});

test('body copy, table cells and primary form controls use the compact 12px base', () => {
  const tokens = fs.readFileSync(path.join(web, tokenFile), 'utf8');
  assert.match(tokens, /--fs-body:\s*0\.75rem;/);
  assert.match(tokens, /--lh-body:\s*1\.5;/);
  assert.match(tokens, /--fs-control:\s*var\(--fs-body\);/);
});
