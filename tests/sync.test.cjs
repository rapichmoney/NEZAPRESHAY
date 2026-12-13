'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { syncCatalog, SOURCES } = require('../tools/catalog.cjs');
const urlTemplate = 'https://raw.githubusercontent.com/fcensor-data/FkCensorData_01/refs/heads/main/tracks/%%';
const url = id => urlTemplate.replace('%%', id);
const base = { fetchedAt:'2026-01-01', tracks:[['1',url(1)],['2',url(2)],['3','https://raw.githubusercontent.com/Hazzz895/FckCensorData/main/tracks/3']] };
const online = async target => {
  assert.equal(target, SOURCES[1][1]);
  return Buffer.from(JSON.stringify({sources:[{tracksStorages:[{urlTemplate,trackIds:[1,2,4],tracks:{1:5}}]}]}));
};
const offline = async () => { throw Error('offline'); };
function temp(t) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'nz-sync-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  return path.join(dir,'index.json');
}
test('new IDs and changed files persist offline, other providers survive', async t => {
  const file = temp(t);
  const first = await syncCatalog(base,file,online);
  assert.equal(first.source,'github');
  const map = new Map(first.tracks);
  assert.equal(map.get('1'),url(5));
  assert.equal(map.get('4'),url(4));
  assert.equal(map.get('3'),base.tracks[2][1]);
  for (const download of [offline,async()=>Buffer.from('bad'), async()=>Buffer.from(JSON.stringify({sources:[{tracksStorages:[{urlTemplate,trackIds:[1]}]}]}))]) {
    const next = await syncCatalog(base,file,download);
    assert.equal(next.source,'cache');
    assert.deepEqual(next.tracks,first.tracks);
  }
});
test('corrupt cache and offline first run use embedded tracks', async t => {
  const file = temp(t);
  fs.writeFileSync(file,'{}');
  const result = await syncCatalog(base,file,offline);
  assert.equal(result.source,'bundled');
  assert.deepEqual(new Map(result.tracks),new Map(base.tracks));
});
test('simultaneous launches leave one valid cache',async t=>{
  const file = temp(t);
  await Promise.all([1,2,3].map(()=>syncCatalog(base,file,online)));
  assert.equal((await syncCatalog(base,file,offline)).source,'cache');
  assert.equal(fs.readdirSync(path.dirname(file)).length,1);
});
