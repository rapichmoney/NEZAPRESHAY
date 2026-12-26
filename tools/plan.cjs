'use strict';
const fs = require('./fs.cjs');
const path = require('node:path');
const vm = require('node:vm');
const { hash } = require('./asar.cjs');
const SUPPORTED = require('../data/supported.json');
const RESOURCE = 'app/_next/static/chunks/6820-4385b9c887bedd61.js';
const PLAYER = 'app/_next/static/chunks/app/(product)/layout-a619f704cb56c802.js';
const VERSION = require('../package.json').version;
const MARKER = '/* YandexMusic-SongPatch ' + VERSION + ' */';
const { discover, insert } = require('./discover.cjs');
function plan(archive, catalog, { auto = false } = {}) {
  const pkg = JSON.parse(archive.read('package.json'));
  const known = Object.hasOwn(SUPPORTED, pkg.version) && SUPPORTED[pkg.version];
  const legacy = ['5.129.0','5.130.1','5.131.0','5.132.0'].includes(pkg.version);
  const detect = !legacy && (known || auto) && pkg.name === 'YandexMusic' && /^\d+\.\d+\.\d+$/.test(pkg.version);
  const supported = detect ? discover(archive) : known;
  if (pkg.name !== 'YandexMusic' || !supported) throw Error('Поддерживается Яндекс Музыка ' + Object.keys(SUPPORTED).join(', ') + '. Установка отменена.');
  const RESOURCE = supported.resource, PLAYER = supported.player;
  const runtime = fs.readFileSync(path.join(__dirname, '../src/runtime.js'), 'utf8');
  const project = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/project.json'), 'utf8'));
  const badge = fs.readFileSync(path.join(__dirname, '../src/badge.js'), 'utf8');
  const likedFilter = fs.readFileSync(path.join(__dirname, '../src/liked-filter.js'), 'utf8');
  const removedLibrary = fs.readFileSync(path.join(__dirname, '../src/removed-library.js'), 'utf8');
  const removedSearch = fs.readFileSync(path.join(__dirname, '../src/removed-search.js'), 'utf8');
  const externalPlayer = fs.readFileSync(path.join(__dirname, '../src/external-player.js'), 'utf8');
  if (project.url !== null && !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(project.url)) throw Error('Неверная ссылка проекта на GitHub');
  const changes = new Map();
  let resources = archive.read(RESOURCE).toString('utf8');
  let player = archive.read(PLAYER).toString('utf8');
  if (resources.includes(MARKER) || player.includes(MARKER)) throw Error('Патч уже установлен.');
  for (const [name, expected] of Object.entries(known?.files || {})) if (hash(archive.read(name)) !== expected) throw Error('Файл клиента отличается от проверенного: ' + name);
  if (detect) {
    resources = insert(resources, supported.edits);
    player = MARKER + '\n' + insert(player, [
      {at:supported.source.src, code:'if(this.data.__ymsp===1)globalThis.__ymSongPatch?.retain?.(this);'},
      {at:supported.source.query, code:'if(this.data.__ymsp===1)return;'}
    ]);
  } else {
    // Anchors pin both modules, methods and native HTTP endpoints. No runtime-wide scanning.
    const modern = pkg.version === '5.132.0';
    const ids = modern ? ['70123','23793'] : ['39968','72882'];
    const signature = modern ? 'class i extends o.X{httpClient;config;' : 'class s extends n.X{async getFileInfo(t,e){';
    for (const [moduleId, endpoint] of [[ids[0], 'get-file-info'], [ids[1], 'resources/v2/file-info']]) {
      const start = resources.indexOf(moduleId + ':(t,e,r)=>{');
      const next = resources.indexOf('}},', start + 1);
      if (start < 0 || next < start) throw Error('Не найдена граница модуля ' + moduleId);
      const module = resources.slice(start, next + 1);
      if (!module.includes(signature) || !module.includes('async getFileInfo(t,e){') || !module.includes('async getFileInfoBatch(t,e){') || !module.includes('this.httpClient.get("' + endpoint + '"')) throw Error('Изменился формат модуля ' + moduleId);
      resources = resources.slice(0, next + 1) + (modern ? ';__ymspRuntime.install(i)' : ';__ymspRuntime.install(s)') + resources.slice(next + 1);
    }
    const needle = 'getQueryParamsString(){if("error"in this.data)';
    if (player.split(needle).length !== 2) throw Error('Изменился формат источника аудио.');
    player = MARKER + '\n' + player.replace(needle, 'getQueryParamsString(){if(this.data.__ymsp===1)return;if("error"in this.data)');
    const sourceGetter = 'get src(){var e,t;if("error"in this.data)';
    if (player.split(sourceGetter).length !== 2) throw Error('Изменился формат жизненного цикла источника аудио.');
    player = player.replace(sourceGetter, 'get src(){if(this.data.__ymsp===1)globalThis.__ymSongPatch?.retain?.(this);var e,t;if("error"in this.data)');
  }
  const config = { version: VERSION, timeoutMs: 4500, tracks: catalog.tracks };
  resources = MARKER + '\n(()=>{"use strict";const __ymspRuntime=' + runtime + '(' + JSON.stringify(config) + ');' +
    'try{Object.defineProperty(globalThis,"__ymSongPatch",{value:Object.freeze({snapshot:__ymspRuntime.snapshot,retain:__ymspRuntime.retain,externalAudio:__ymspRuntime.externalAudio,audioInfo:__ymspRuntime.audioInfo,sourceInfo:__ymspRuntime.sourceInfo,markExternal:__ymspRuntime.markExternal,trackStatus:__ymspRuntime.trackStatus,hasTrack:__ymspRuntime.hasTrack,catalogIds:__ymspRuntime.catalogIds,registerAlias:__ymspRuntime.registerAlias}),configurable:true})}catch{}\n' +
    'try{Object.defineProperty(globalThis,"__ymspRemovedLibrary",{value:' + removedLibrary + '(),configurable:true})}catch{}\n' +
    (project.url ? 'try{' + badge + '(' + JSON.stringify(project.url) + ')}catch{}\n' : '') + 'try{' + likedFilter + '();' + externalPlayer + '(' + removedSearch + ')}catch{}\n' + resources + '\n})();';
  new vm.Script(resources, { filename: RESOURCE }); new vm.Script(player, { filename: PLAYER });
  changes.set(RESOURCE, Buffer.from(resources)); changes.set(PLAYER, Buffer.from(player));
  return { changes, detection: detect ? 'structure' : 'profile', version: pkg.version, files: [...changes].map(([name, bytes]) => ({ name, before: hash(archive.read(name)), after: hash(bytes) })) };
}
module.exports = { plan, RESOURCE, PLAYER, MARKER, SUPPORTED, VERSION };
