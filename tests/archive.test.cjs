'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('../tools/fs.cjs');
const path = require('node:path');
const os = require('node:os');
const { readArchive, rewriteArchive, hash } = require('../tools/asar.cjs');
const { verifyChanges } = require('../tools/patch.cjs');
const { parse, load, audioUrl } = require('../tools/catalog.cjs');
function removeFixture(dir) {
  const resolved = path.resolve(dir), parent = path.resolve(os.tmpdir());
  if (path.dirname(resolved).toLowerCase() !== parent.toLowerCase() || !/^ymsp-(asar|invalid)-/.test(path.basename(resolved))) throw Error('Unsafe test cleanup path');
  fs.rmSync(resolved, { recursive: true, force: true });
}
function fixture(file) {
  const contents = new Map([['index.js', Buffer.from('official login code')], ['audio.js', Buffer.from('official audio code')]]);
  let offset = 0; const files = {};
  for (const [name, bytes] of contents) { files[name] = { size: bytes.length, offset: String(offset), integrity: { algorithm: 'SHA256', hash: hash(bytes), blockSize: 4, blocks: Array.from({ length: Math.ceil(bytes.length / 4) }, (_, i) => hash(bytes.subarray(i * 4, i * 4 + 4))) } }; offset += bytes.length; }
  const json = Buffer.from(JSON.stringify({ files })), padding = (4 - json.length % 4) % 4;
  const header = Buffer.alloc(16); header.writeUInt32LE(4, 0); header.writeUInt32LE(8 + json.length + padding, 4); header.writeUInt32LE(4 + json.length + padding, 8); header.writeUInt32LE(json.length, 12);
  fs.writeFileSync(file, Buffer.concat([header, json, Buffer.alloc(padding), ...contents.values()]));
}
test('archive rewrite changes only allowed file and rebuilds block integrity', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ymsp-asar-'));
  try {
    const original = path.join(dir, 'original.asar'), patched = path.join(dir, 'patched.asar'); fixture(original);
    const archive = readArchive(original), changes = new Map([['audio.js', Buffer.from('new audio adapter with a longer body')]]);
    fs.writeFileSync(patched, rewriteArchive(archive, changes)); const after = readArchive(patched);
    verifyChanges(archive, after, changes); assert.equal(after.read('index.js').toString(), 'official login code');
    assert.equal(after.read('audio.js').toString(), 'new audio adapter with a longer body');
    assert.throws(() => verifyChanges(archive, after, new Map()), /посторонний/);
  } finally { removeFixture(dir); }
});
test('archive reader rejects invalid files and unknown replacement entries', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ymsp-invalid-'));
  try { const file = path.join(dir, 'app.asar'); fs.writeFileSync(file, 'invalid'); assert.throws(() => readArchive(file), /Invalid/); fixture(file); assert.throws(() => rewriteArchive(readArchive(file), new Map([['absent.js', 'data']])), /Unknown/); }
  finally { removeFixture(dir); }
});
test('catalog rejects external URLs, fake ID index entries, duplicate IDs and invalid schema', () => {
  const base = 'https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/tracks/';
  assert.equal(audioUrl('https://raw.githubusercontent.com.evil.invalid/tracks/1'), false);
  assert.equal(audioUrl(base + '123?token=x'), false);
  assert.equal(audioUrl(base + '123'), true);
  const parsed = parse('legacy', { tracks: { 123: base + '123', 600000001000000: base + '600000001000000' } });
  assert.equal(parsed.size, 1); assert.throws(() => parse('legacy', { tracks: [123] }));
  const loaded = load(path.join(__dirname, '../data/catalog.json')); assert.ok(loaded.tracks.length > 2000);
  assert.ok(loaded.tracks.every(([id]) => !id.startsWith('6000000')));
});
test('v2 exact ID mapping and empty approved project catalog', () => {
  const map = parse('v2', { sources: [{ tracksStorages: [{ urlTemplate: 'raw.githubusercontent.com/fcensor-data/FkCensorData_01/refs/heads/main/tracks/%%', trackIds: [123], tracks: { 456: { id: 789 } } }] }] });
  assert.ok(map.get('123').endsWith('/123')); assert.ok(map.get('456').endsWith('/789'));
  assert.equal(parse('project', { schemaVersion: 1, count: 0, tracks: [] }).size, 0);
  assert.throws(() => parse('project', { schemaVersion: 1, count: 1, tracks: [{ id: '123', url: map.get('123') }] }));
});
