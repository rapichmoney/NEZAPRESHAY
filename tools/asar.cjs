'use strict';
const fs = require('./fs.cjs');
const crypto = require('node:crypto');
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
function readArchive(file) {
  const data = fs.readFileSync(file);
  if (data.length < 16 || data.readUInt32LE(0) !== 4) throw Error('Invalid ASAR header');
  const headerSize = data.readUInt32LE(4), jsonSize = data.readUInt32LE(12);
  if (jsonSize > headerSize - 8 || headerSize + 8 > data.length) throw Error('Invalid ASAR size');
  const header = JSON.parse(data.subarray(16, 16 + jsonSize).toString('utf8'));
  const entries = new Map();
  function walk(dir, prefix = '') {
    for (const [name, entry] of Object.entries(dir.files || {})) {
      const path = prefix + name;
      if (entry.files) walk(entry, path + '/');
      else entries.set(path, entry);
    }
  }
  walk(header);
  function read(name) {
    const entry = entries.get(name);
    if (!entry || entry.unpacked || entry.link) throw Error('Not a packed file: ' + name);
    const start = 8 + headerSize + Number(entry.offset);
    if (!Number.isSafeInteger(start) || start < 8 + headerSize || start + entry.size > data.length) throw Error('Invalid ASAR entry');
    return data.subarray(start, start + entry.size);
  }
  return { data, header, entries, read };
}
function rewriteArchive(archive, changes) {
  const header = structuredClone(archive.header), buffers = [];
  let offset = 0;
  function walk(dir, prefix = '') {
    for (const [name, entry] of Object.entries(dir.files || {})) {
      const path = prefix + name;
      if (entry.files) { walk(entry, path + '/'); continue; }
      if (entry.unpacked || entry.link) continue;
      const bytes = changes.has(path) ? Buffer.from(changes.get(path)) : archive.read(path);
      entry.offset = String(offset); entry.size = bytes.length;
      if (changes.has(path) && entry.integrity) {
        const blockSize = entry.integrity.blockSize;
        if (entry.integrity.algorithm !== 'SHA256' || !Number.isSafeInteger(blockSize) || blockSize <= 0) throw Error('Unsupported integrity');
        entry.integrity.hash = hash(bytes);
        entry.integrity.blocks = [];
        for (let i = 0; i < bytes.length; i += blockSize) entry.integrity.blocks.push(hash(bytes.subarray(i, i + blockSize)));
      }
      buffers.push(bytes); offset += bytes.length;
    }
  }
  for (const name of changes.keys()) if (!archive.entries.has(name)) throw Error('Unknown ASAR file: ' + name);
  walk(header);
  const json = Buffer.from(JSON.stringify(header)), padding = (4 - json.length % 4) % 4;
  const pickle = Buffer.alloc(8 + json.length + padding);
  pickle.writeUInt32LE(4 + json.length + padding, 0); pickle.writeUInt32LE(json.length, 4); json.copy(pickle, 8);
  const size = Buffer.alloc(8); size.writeUInt32LE(4, 0); size.writeUInt32LE(pickle.length, 4);
  return Buffer.concat([size, pickle, ...buffers]);
}
module.exports = { readArchive, rewriteArchive, hash };
