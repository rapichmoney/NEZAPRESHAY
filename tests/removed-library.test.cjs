'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const factory = vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/removed-library.js'), 'utf8'), { Date });
const track = (id, available = false) => ({ id, title: 'Track ' + id, available, artists: [] });

test('global removed library keeps unliked catalog tracks and skips likes without a recording', async () => {
  const likedItems = [{ id: '2', albumId: 20 }, { id: '4', albumId: 40 }];
  const original = JSON.stringify(likedItems), calls = [];
  const result = await factory().scan({ catalogIds: ['1', '2', '3'], likedItems,
    resource: { async getTracksMeta(params) { calls.push(params); return [track('4'), track('3', true), track('2'), track('1')]; } } });
  assert.deepEqual(Array.from(result.tracks, item => [item.track.id, item.liked]), [['1', false], ['2', true]]);
  assert.equal(result.failed, 0); assert.equal(result.total, 3);
  assert.equal(JSON.stringify(likedItems), original);
  assert.ok(!calls[0].trackIds.includes('4:40'));
});

test('scan paginates all IDs and reports real progress rather than only visible rows', async () => {
  const catalogIds = Array.from({ length: 121 }, (_, i) => String(i + 1)), batches = [], progress = [];
  const result = await factory().scan({ catalogIds, likedItems: [], progress: value => progress.push(value.checked),
    resource: { async getTracksMeta({ trackIds }) { batches.push(trackIds.length); return trackIds.map(id => track(id)); } } });
  assert.deepEqual(batches, [50, 50, 21]); assert.deepEqual(progress, [50, 100, 121]);
  assert.equal(result.tracks.length, 121); assert.equal(result.failed, 0);
});

test('partial source failure stays visible and retry rechecks failed metadata only', async () => {
  const library = factory(); let attempt = 0;
  const resource = { async getTracksMeta({ trackIds }) { attempt++; return trackIds.filter(id => attempt > 1 || id !== '2').map(id => track(id)); } };
  const first = await library.scan({ catalogIds: ['1', '2'], likedItems: [], resource });
  assert.equal(first.failed, 1); assert.equal(first.tracks.length, 1);
  const second = await library.scan({ catalogIds: ['1', '2'], likedItems: [], resource });
  assert.equal(second.failed, 0); assert.equal(second.tracks.length, 2);
});

test('cancellation stops subsequent requests and does not apply incomplete results', async () => {
  const controller = new AbortController(); let calls = 0;
  await assert.rejects(factory().scan({ catalogIds: Array.from({ length: 80 }, (_, i) => String(i + 1)), likedItems: [], signal: controller.signal,
    resource: { async getTracksMeta({ trackIds }) { calls++; controller.abort(); return trackIds.map(id => track(id)); } } }), /cancelled/);
  assert.equal(calls, 1);
});

test('realId links an alternate native ID to its known recording and deduplicates results', async () => {
  const result = await factory().scan({ catalogIds: ['1'], likedItems: [{ id: '2' }],
    resource: { async getTracksMeta() { return [{ ...track('2'), realId: '1' }]; } } });
  assert.equal(result.tracks.length, 1); assert.equal(result.tracks[0].liked, true);
  assert.deepEqual(Array.from(result.aliases, pair => Array.from(pair)), [['2', '1']]);
});

test('only registered aliases reach removed lists and counts', () => {
  const lib = factory(), ids = new Set(['1']);
  const patch = {registerAlias: (id,source) => ids.has(source) && ids.add(id), hasTrack:id=>ids.has(id)};
  const result = lib.playable({aliases:[['2','1']],tracks:[{track:track('2')},{track:track('3'),liked:true}]},patch);
  assert.deepEqual(result.tracks.map(item=>item.track.id),['2']);
});

test('removed search matches title, artist and version in any order', () => {
  const rows = [{ track: {title:'Монетка',artists:[{name:'ЛСП'}]} },
    {track:{title:'Ёж',version:'Live',artists:[{name:'Тест'}]}}];
  const {search} = factory();
  for (const q of ['лсп монетка','Монетка — ЛСП', '  ЛСП   мон ']) assert.equal(search(rows,q)[0], rows[0]);
  assert.equal(search(rows,'live еж')[0],rows[1]);
  assert.equal(search(rows,'ЛСП номера').length,0);
  assert.equal(search(rows,'').length,2);
});

test('catalog includes available songs and shares cached metadata with removed search', async () => {
  const lib = factory();
  let requests = 0;
  const args = { catalogIds:['1','2'], likedItems:[{id:'1'},{id:'3'}],
    resource:{async getTracksMeta(){requests++;return [track('1',true),track('2')];}} };
  const full = await lib.scan({...args,includeAvailable:true});
  assert.deepEqual(Array.from(full.tracks,r=>[r.track.id,r.liked]),[['1',true],['2',false]]);
  assert.deepEqual(Array.from((await lib.scan(args)).tracks,r=>r.track.id),['2']);
  assert.equal(requests,1);
});
