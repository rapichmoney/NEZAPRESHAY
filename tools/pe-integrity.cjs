'use strict';
const { hash } = require('./asar.cjs');
function headerHash(archive) { return hash(archive.data.subarray(16, 16 + archive.data.readUInt32LE(12))); }
function integrityResource(data) {
  if (data.toString('ascii', 0, 2) !== 'MZ') throw Error('Not a PE executable');
  const pe = data.readUInt32LE(0x3c);
  if (data.toString('ascii', pe, pe + 4) !== 'PE\0\0') throw Error('Invalid PE signature');
  const sections = data.readUInt16LE(pe + 6), optionalSize = data.readUInt16LE(pe + 20), optional = pe + 24;
  const magic = data.readUInt16LE(optional), directories = optional + (magic === 0x20b ? 112 : magic === 0x10b ? 96 : 0);
  if (directories === optional) throw Error('Unsupported PE format');
  const resourceRva = data.readUInt32LE(directories + 16);
  function offset(rva, size = 1) {
    for (let i = 0; i < sections; i++) {
      const section = optional + optionalSize + i * 40, va = data.readUInt32LE(section + 12), rawSize = data.readUInt32LE(section + 16), raw = data.readUInt32LE(section + 20);
      if (rva >= va && rva + size <= va + rawSize && raw + rva - va + size <= data.length) return raw + rva - va;
    }
    throw Error('PE resource points outside a section');
  }
  const base = offset(resourceRva);
  function entries(relative) {
    const dir = base + relative, count = data.readUInt16LE(dir + 12) + data.readUInt16LE(dir + 14);
    if (count > 4096) throw Error('Invalid PE resource directory');
    return Array.from({ length: count }, (_, i) => {
      const nameValue = data.readUInt32LE(dir + 16 + i * 8), target = data.readUInt32LE(dir + 20 + i * 8);
      let name = nameValue;
      if (nameValue & 0x80000000) {
        const str = base + (nameValue & 0x7fffffff), length = data.readUInt16LE(str);
        name = data.toString('utf16le', str + 2, str + 2 + length * 2);
      }
      return { name, directory: !!(target & 0x80000000), target: target & 0x7fffffff };
    });
  }
  const type = entries(0).find(entry => entry.name === 'INTEGRITY');
  if (!type?.directory) throw Error('Electron integrity resource not found');
  const named = entries(type.target).find(entry => entry.name === 'ELECTRONASAR');
  if (!named?.directory) throw Error('Electron ASAR resource not found');
  const languages = entries(named.target);
  if (languages.length !== 1 || languages[0].directory) throw Error('Unsupported integrity resource languages');
  const entry = base + languages[0].target, size = data.readUInt32LE(entry + 4), start = offset(data.readUInt32LE(entry), size);
  const raw = data.subarray(start, start + size), text = raw.toString('utf8');
  const records = JSON.parse(text);
  if (!Array.isArray(records) || records.length !== 1 || records[0].file !== 'resources\\app.asar' || records[0].alg.toLowerCase() !== 'sha256' || !/^[a-f0-9]{64}$/.test(records[0].value)) throw Error('Unsupported Electron integrity metadata');
  const digest = records[0].value, relative = raw.indexOf(Buffer.from(digest));
  if (relative < 0 || raw.lastIndexOf(Buffer.from(digest)) !== relative) throw Error('Ambiguous integrity checksum');
  const fuseSentinel = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'), fuse = data.indexOf(fuseSentinel);
  if (fuse < 0 || data[fuse + 32] !== 1 || data[fuse + 33] < 6 || data[fuse + 34 + 4] !== 49) throw Error('ASAR integrity fuse is not enabled');
  return { offset: start + relative, digest, fuseOffset: fuse };
}
function updateIntegrity(executable, original, patched) {
  const resource = integrityResource(executable), expected = headerHash(original), replacement = headerHash(patched);
  if (resource.digest !== expected) throw Error('Контрольная сумма EXE не соответствует исходному архиву. Установка отменена.');
  const output = Buffer.from(executable); output.write(replacement, resource.offset, 64, 'ascii');
  if (!output.subarray(0, resource.offset).equals(executable.subarray(0, resource.offset)) || !output.subarray(resource.offset + 64).equals(executable.subarray(resource.offset + 64))) throw Error('Изменились байты вне контрольной суммы');
  if (integrityResource(output).digest !== replacement) throw Error('Не удалось записать контрольную сумму');
  return { data: output, offset: resource.offset, before: expected, after: replacement };
}
module.exports = { integrityResource, headerHash, updateIntegrity };
