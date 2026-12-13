'use strict';
const fs = require('./fs.cjs');
const path = require('node:path');
const { hash } = require('./asar.cjs');
const SOURCES = [
  ['legacy', 'https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/list.json'],
  ['v2', 'https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/list_v2.json'],
  ['project', 'https://raw.githubusercontent.com/Iakovyt/Yandex-Music-UnCensored-Data/refs/heads/main/catalog.json']
];
const validId = id => /^\d{1,20}$/.test(id) && !/^6000000\d{8}$/.test(id);
function audioUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const u = new URL(value);
    return u.href === value && !u.username && !u.password && !u.port && !u.search && !u.hash &&
      /^https:\/\/raw\.githubusercontent\.com\/(?:Hazzz895\/FckCensorData|fcensor-data\/FkCensorData_(?:0[1-9]|[1-9][0-9])|seuyh\/FckCensorDataAdditional|kotzillac\/FckCensorData|d1343243423234\/FckCensorData|S4YN3X\/FkCensorData|artikl95-source\/FckCensorData|Iakovyt\/Yandex-Music-UnCensored-Data)\/(?:refs\/heads\/)?main\/tracks\/\d{1,20}(?:\.mp3)?$/.test(value);
  } catch { return false; }
}
function parse(kind, value) {
  const out = new Map();
  function add(rawId, url) {
    const id = String(rawId);
    if (validId(id) && audioUrl(url)) out.set(id, url);
  }
  if (kind === 'legacy') {
    if (!value?.tracks || Array.isArray(value.tracks) || typeof value.tracks !== 'object') throw Error('Неверный каталог legacy');
    for (const [id, record] of Object.entries(value.tracks)) add(id, typeof record === 'string' ? record : record?.url);
  } else if (kind === 'v2') {
    if (!Array.isArray(value?.sources)) throw Error('Неверный каталог v2');
    for (const source of value.sources) for (const store of source.tracksStorages || []) {
      if (typeof store.urlTemplate !== 'string' || (store.urlTemplate.match(/%%/g) || []).length !== 1) continue;
      function put(id, target) {
        if (!/^\d{1,20}$/.test(String(target))) return;
        let url = store.urlTemplate.replace('%%', String(target));
        if (!url.startsWith('https://')) url = 'https://' + url;
        add(id, url);
      }
      for (const item of store.trackIds || []) put(typeof item === 'object' ? item?.id : item, typeof item === 'object' ? item?.id : item);
      for (const [id, item] of Object.entries(store.tracks || {})) put(id, typeof item === 'object' ? item?.id : item);
    }
  } else if (kind === 'project') {
    if (value?.schemaVersion !== 1 || !Array.isArray(value.tracks) || value.count !== value.tracks.length) throw Error('Неверный каталог проекта');
    const bases = new Set(['artist_permission', 'rightsholder_permission', 'permissive_license', 'public_domain']);
    for (const record of value.tracks) {
      if (record.status !== 'verified' || !bases.has(record.provenance?.basis) || !record.provenance?.evidenceUrl || !record.provenance?.verifiedAt ||
          ![`${SOURCES[2][1].replace('catalog.json', '')}tracks/${record.id}`, `${SOURCES[2][1].replace('catalog.json', '')}tracks/${record.id}.mp3`].includes(record.url)) throw Error('Неверная запись проекта');
      add(record.id, record.url);
    }
  } else throw Error('Unknown source');
  if (out.size > 30000 || (kind !== 'project' && !out.size)) throw Error('Неверное число записей');
  return out;
}
async function bounded(url, timeout = 15000) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout), credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
  if (response.status === 404 && url === SOURCES[2][1]) return null;
  if (!response.ok || response.url !== url) throw Error('Не загружен каталог: ' + url);
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw Error('Каталог превышает 2 МБ');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function refresh(destination) {
  const responses = (await Promise.all(SOURCES.map(async ([kind, url]) => {
    const bytes = await bounded(url);
    if (!bytes) return null;
    const map = parse(kind, JSON.parse(bytes));
    return { kind, url, sha256: hash(bytes), map };
  }))).filter(Boolean);
  const map = new Map();
  for (const source of responses) for (const pair of source.map) map.set(...pair);
  const supplemental = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/supplemental.json'), 'utf8'));
  for (const entry of supplemental.tracks) {
    const url = `https://raw.githubusercontent.com/${entry.repo}/refs/heads/main/tracks/${entry.id}`;
    if (!map.has(entry.id) && validId(entry.id) && audioUrl(url)) map.set(entry.id, url);
  }
  const data = { schemaVersion: 1, fetchedAt: new Date().toISOString(),
    sources: responses.map(({ kind, url, sha256, map }) => ({ kind, url, sha256, playableIds: map.size })),
    supplementalSource: supplemental.source,
    tracks: [...map].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })) };
  const temporary = destination + '.tmp-' + process.pid;
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  fs.renameSync(temporary, destination);
  return data;
}
function load(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (data.schemaVersion !== 1 || !Array.isArray(data.tracks) || data.tracks.length < 1 || data.tracks.length > 30000) throw Error('Неверный каталог подмены');
  const seen = new Set();
  for (const entry of data.tracks) {
    if (!Array.isArray(entry) || entry.length !== 2 || !validId(entry[0]) || !audioUrl(entry[1]) || seen.has(entry[0])) throw Error('Неверная запись подмены');
    seen.add(entry[0]);
  }
  return data;
}
// The cache contains only the upstream index. Revalidate it with the same
// URL allowlist on every launch and keep bundled independent sources.
async function syncCatalog(base, file, download = bounded) {
  const local = new Map(base.tracks);
  const external = url => url.startsWith('https://raw.githubusercontent.com/fcensor-data/');
  const bundled = [...local].filter(([,url]) => external(url));
  const other = [...local].filter(([,url]) => !external(url));
  function decode(bytes, previous) {
    if (bytes.length > 2 * 1024 * 1024) throw Error('size');
    const map = parse('v2', JSON.parse(bytes));
    if (map.size < previous * 0.95 || [...map.values()].some(url => !external(url))) throw Error('incomplete');
    return map;
  }
  let active = new Map(bundled), source = 'bundled';
  try {
    const stat = fs.statSync(file);
    if (stat.size <= 2 * 1024 * 1024 && stat.mtimeMs >= Date.parse(base.fetchedAt)) {
      active = decode(fs.readFileSync(file), active.size);
      source = 'cache';
    }
  } catch {}
  try {
    const bytes = await download(SOURCES[1][1], 3500);
    active = decode(bytes, active.size);
    source = 'github';
    const tmp = file + '.tmp-' + require('node:crypto').randomUUID();
    try {
      fs.mkdirSync(path.dirname(file), {recursive:true});
      fs.writeFileSync(tmp, bytes, {flag:'wx'});
      fs.renameSync(tmp, file);
    } catch {
      try { fs.unlinkSync(tmp); } catch {}
      source = 'github-memory';
    }
  } catch {}
  return { tracks: [...new Map([...other, ...active])], source };
}
module.exports = { syncCatalog, refresh, load, parse, audioUrl, validId, SOURCES };
