'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { EventEmitter } = require('node:events');

test('unrecognized desktop layout opens original client without patch or debug flags', async () => {
  const calls = [];
  const link = 'yandexmusic://album/123';
  const mocks = {
    './patch.cjs': { running:()=>false, locations: () => ({ app: 'music', executable: 'music.exe' }) },
    './catalog.cjs': {load:()=>({}),syncCatalog:async()=>({tracks:[]})},
    './asar.cjs': { readArchive: () => ({entries:new Map(),read: () => '{"name":"YandexMusic","version":"99.0.0"}'}) },
    'node:child_process': { spawn(...args) {
      calls.push(args);
      const child = new EventEmitter();
      child.unref = () => {};
      queueMicrotask(() => child.emit('spawn'));
      return child;
    }}
  };
  const script = fs.readFileSync(require.resolve('../tools/connect.cjs'), 'utf8');
  await vm.runInNewContext(script, {
    __dirname, require: name => mocks[name] || (name.startsWith('.') ? require('../tools/' + name) : require(name)),
    process: { argv: ['node','connect','--deeplink=' + link], env: { ELECTRON_RUN_AS_NODE: '1' } },
    console: { log(value) { assert.equal(JSON.parse(value).detail,'matches-0-0-0'); }, error(message) { throw Error(message); } }
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'music.exe');
  assert.deepEqual([...calls[0][1]], [link]);
  assert.equal(calls[0][2].env.ELECTRON_RUN_AS_NODE, undefined);
});
