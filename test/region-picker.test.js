import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONTINENTS, REGION_ROWS, REGION_META, enrichRegion, regionCity, inferContinent } from '../web/regions.js';

test('region metadata: all 33 LKE regions have a continent, country and Chinese city name', () => {
  assert.equal(REGION_ROWS.length, 33);
  const counts = Object.fromEntries(CONTINENTS.map(c => [c.id, REGION_ROWS.filter(r => r.continent === c.id).length]));
  assert.deepEqual(counts, { na: 11, sa: 1, eu: 10, asia: 9, af: 0, oceania: 2 });
  for (const r of REGION_ROWS) {
    assert.ok(r.id && r.city && r.country, `missing fields for ${r.id}`);
    assert.ok(CONTINENTS.some(c => c.id === r.continent), `unknown continent for ${r.id}`);
  }
  assert.equal(regionCity('ap-northeast'), '东京 2');
  assert.equal(REGION_META['us-east'].country, '美国');
  assert.equal(REGION_META['gb-lon'].city, '伦敦 2');
});

test('region metadata: unknown regions fall back gracefully and do not break continent inference', () => {
  assert.equal(inferContinent('us-xyz'), 'na');
  assert.equal(inferContinent('eu-xyz'), 'eu');
  assert.equal(inferContinent('ap-xyz'), 'asia');
  assert.equal(inferContinent('br-xyz'), 'sa');
  assert.equal(inferContinent('au-xyz'), 'oceania');
  const enriched = enrichRegion({ id: 'us-fake', label: 'Somewhere, US' });
  assert.equal(enriched.city, 'Somewhere, US');
  assert.equal(enriched.country, '');
  assert.equal(enriched.continent, 'na');
});

test('region picker is shared by LKE cluster creation and boot-template host creation', () => {
  const lke = readFileSync(new URL('../web/views/lke-create.js', import.meta.url), 'utf8');
  const boot = readFileSync(new URL('../web/views/boot.js', import.meta.url), 'utf8');
  const picker = readFileSync(new URL('../web/region-picker.js', import.meta.url), 'utf8');
  assert.match(lke, /import RegionPicker from '\.\.\/region-picker\.js'/);
  assert.match(lke, /<RegionPicker[^>]+:regions="regions"/);
  assert.match(boot, /import RegionPicker from '\.\.\/region-picker\.js'/);
  assert.match(boot, /<RegionPicker[^>]+:regions="createRegionChoices"/);
  assert.match(picker, /class="rp-country"/);
  assert.match(picker, /class="rp-tab"/);
  assert.match(picker, /class="rp-tablabel">区域大类/);
});
