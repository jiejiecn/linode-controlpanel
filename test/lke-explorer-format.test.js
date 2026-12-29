import test from 'node:test';
import assert from 'node:assert/strict';
import { cpuAmount, fmtCpu, fmtMem, fmtCpuPair, fmtMemPair } from '../web/views/lke-explorer-format.js';

test('LKE Explorer formatters emit each CPU and memory unit exactly once', () => {
  assert.equal(cpuAmount(1300), '1.3');
  assert.equal(cpuAmount(32000), '32');
  assert.equal(fmtCpu(1300), '1.3 核');
  assert.equal(fmtCpuPair(1300, 32000), '1.3 / 32 核');
  assert.equal(fmtCpuPair(0, 8000), '0 / 8 核');

  assert.equal(fmtMem(256), '256 Mi');
  assert.equal(fmtMem(1638.4), '1.6 GiB');
  assert.equal(fmtMem(106496), '104.0 GiB');
  assert.equal(fmtMemPair(1638.4, 106496), '1.6 GiB / 104.0 GiB');
  assert.equal(fmtMemPair(256, 8192), '256 Mi / 8.0 GiB');
});

test('LKE Explorer formatted pairs never contain duplicated units', () => {
  for (const value of [fmtCpuPair(1300, 32000), fmtMemPair(1638.4, 106496)]) {
    assert.doesNotMatch(value, /核\s*核|GiB\s*GiB|GB\s*GiB|GB\s*GB/);
  }
});
