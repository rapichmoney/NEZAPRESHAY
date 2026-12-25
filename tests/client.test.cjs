'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('../tools/fs.cjs');
const path = require('node:path');
const vm = require('node:vm');
const { readArchive } = require('../tools/asar.cjs');
const { plan } = require('../tools/plan.cjs');
const { updateIntegrity, integrityResource, headerHash } = require('../tools/pe-integrity.cjs');
const archivePath = process.env.YMSP_TEST_ARCHIVE;
test('actual supported client modules: both official endpoints execute before replacement', { skip: !archivePath }, async () => {
  const archive = readArchive(archivePath);
  const target = 'https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/tracks/123';
  const result = plan(archive, { tracks: [['123', target]] });
  const [RESOURCE, PLAYER] = result.files.map(file => file.name);
  const context = { self: {}, URL, Blob, Uint8Array, AbortController, setTimeout, clearTimeout, Date,
    fetch: async url => { const bytes = Buffer.alloc(512); bytes.write('ID3'); const response = new Response(bytes); Object.defineProperty(response, 'url', { value: url }); return response; } };
  vm.runInNewContext(result.changes.get(RESOURCE).toString(), context);
  const modules = context.self.webpackChunk_N_E[0][1];
  const baseline = { self: {} }; vm.runInNewContext(archive.read(RESOURCE).toString(), baseline);
  const nativeModules = baseline.self.webpackChunk_N_E[0][1];
  assert.deepEqual(Object.keys(modules), Object.keys(nativeModules));
  const ids = result.version === '5.133.2' ? ['98594','85772'] : result.version === '5.132.0' ? ['70123','23793'] : ['39968','72882'];
  for (const id of Object.keys(nativeModules)) if (!ids.includes(id)) assert.equal(String(modules[id]), String(nativeModules[id]), 'unrelated module ' + id);
  for (const [moduleId, field, endpoint] of [[ids[0], 'downloadInfo', 'get-file-info'], [ids[1], 'fileInfo', 'resources/v2/file-info']]) {
    const exports = {}, calls = [];
    class Base { createHttpOptions(options) { return options; } }
    const require = id => ({ 91426:{P:v=>v},9666:{X:Base},27633:{P:v=>v},25759:{X:Base},9519: { _: (target, key, value) => { target[key] = value; } }, 13964: { P: value => value }, 55532: { X: Base } })[id];
    require.d = (target, getters) => { for (const [key, get] of Object.entries(getters)) Object.defineProperty(target, key, { get }); };
    modules[moduleId]({}, exports, require);
    const info = { trackId: '123', transport: 'raw', codec: 'aac', urls: ['https://official.invalid/audio'] };
    const http = { get: async (url, options) => { calls.push({ url, options }); return { url: 'https://official.invalid/' + url, timings: { response: 8 }, json: async () => endpoint === 'get-file-info' ? { downloadInfo: info } : info }; } };
    const Resource = exports.v || exports.K, resource = new Resource(http, {});
    const signal = new AbortController().signal;
    const response = await resource.getFileInfo({ trackId: '123', tsInSeconds: 100, quality: 'hq', codecs: ['aac'], transports: ['raw'], sign: 'fixture-sign' }, { signal });
    assert.equal(calls.length, 1); assert.equal(calls[0].url, endpoint); assert.equal(calls[0].options.searchParams.sign, 'fixture-sign'); assert.equal(calls[0].options.signal, signal);
    assert.equal(response[field].__ymsp, 1); assert.ok(response[field].urls[0].startsWith('blob:'));
    assert.equal(response.responseTime, 8);
  }
  const before = archive.read(PLAYER).toString(), after = result.changes.get(PLAYER).toString();
  const start = after.search(/class \w+\{get src\(\)\{if\(this.data.__ymsp/), end = after.indexOf('!function(e){e.TRACK=', start);
  assert.ok(start >= 0 && end > start);
  const Source = vm.runInNewContext('(' + after.slice(start, end) + ')', { x:{_:(obj,k,v)=>{obj[k]=v;}}, tY:{U:{}}, T:{_:(obj,k,v)=>{obj[k]=v;}}, tj:{U:{}}, tG: {}, L: { _: (obj,k,v) => {obj[k]=v;} }, Q: { t: Error }, tw: { o: { ENCRAW: 'encraw' } }, tM: { N: {} }, tO: {}, F: { _: (object, key, value) => { object[key] = value; } }, URLSearchParams, performance });
  const replaced = new Source({ data: { __ymsp: 1, urls: ['blob:music-application://desktop/123'], codec: 'mp3', transport: 'raw' }, vsid: 'official-session' });
  assert.equal(replaced.src, 'blob:music-application://desktop/123#t=0');
  replaced.positionSec = 20; assert.equal(replaced.src, 'blob:music-application://desktop/123#t=20');
  const native = new Source({ data: { urls: ['https://official.invalid/audio'], codec: 'aac', transport: 'raw' }, vsid: 'official-session' });
  assert.equal(native.src, 'https://official.invalid/audio?vsid=official-session#t=0');
  assert.ok(before.includes('getQueryParamsString(){if("error"in this.data)'));
});
test('executable patch changes only the 64-byte resource digest and preserves all fuse flags', { skip: !archivePath || !process.env.YMSP_TEST_EXECUTABLE }, () => {
  const archive = readArchive(archivePath), executable = fs.readFileSync(process.env.YMSP_TEST_EXECUTABLE);
  const { rewriteArchive } = require('../tools/asar.cjs');
  const result = plan(archive, { tracks: [['123', 'https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/tracks/123']] });
  const patched = { data: rewriteArchive(archive, result.changes) }, output = updateIntegrity(executable, archive, patched);
  assert.equal(output.data.length, executable.length);
  assert.ok(output.data.subarray(0, output.offset).equals(executable.subarray(0, output.offset)));
  assert.ok(output.data.subarray(output.offset + 64).equals(executable.subarray(output.offset + 64)));
  assert.equal(integrityResource(output.data).digest, headerHash(patched));
  assert.throws(() => updateIntegrity(output.data, archive, patched), /не соответствует/);
});
