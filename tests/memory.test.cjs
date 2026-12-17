'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('../tools/fs.cjs');
const path = require('node:path');
const vm = require('node:vm');
function harness() {
  const app = new EventEmitter(); let closed = 0;
  const context = { require: name => name === 'electron' ? { app } : { close: () => { closed++; } }, URL, Map, Set, setTimeout: fn => fn() };
  const factory = vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/memory-hook.cjs'), 'utf8'), context);
  const assets = [{ pathname: '/_next/static/chunks/resource.js', body: 'cmVzb3VyY2U=' }, { pathname: '/_next/static/chunks/app/(product)/layout.js', body: 'cGxheWVy' }];
  const result = factory({ version: 'test', assets }); assert.equal(result.installed, true);
  function contents() {
    const window = new EventEmitter(), debug = new EventEmitter(); let attached = false;
    const calls = [];
    debug.isAttached = () => attached; debug.attach = () => { attached = true; }; debug.detach = () => { attached = false; };
    debug.sendCommand = async (method, params) => { calls.push({ method, params }); };
    window.debugger = debug; window.isDestroyed = () => false;
    app.emit('web-contents-created', {}, window);
    return { window, debug, calls };
  }
  return { app, context, assets, contents, closed: () => closed };
}
test('memory hook never attaches to the official login window or lookalike origins', () => {
  const h = harness();
  for (const url of ['https://passport.yandex.ru/auth', 'https://oauth.yandex.ru/', 'music-application://desktop.evil/']) {
    const c = h.contents(); c.window.emit('did-start-navigation', {}, url, false, true);
    assert.equal(c.debug.isAttached(), false); assert.equal(c.calls.length, 0);
  }
});
test('only two exact local scripts are fulfilled; unrelated requests continue unchanged', async () => {
  const h = harness(), c = h.contents();
  c.window.emit('did-start-navigation', {}, 'music-application://desktop/', false, true);
  assert.equal(c.debug.isAttached(), true);
  assert.equal(c.calls[0].method, 'Fetch.enable'); assert.equal(c.calls[0].params.patterns.length, 2);
  assert.ok(c.calls[0].params.patterns.every(item => item.resourceType === 'Script' && item.urlPattern.startsWith('music-application://desktop/')));
  await c.debug.listeners('message')[0]({}, 'Fetch.requestPaused', { requestId: 'unrelated', request: { url: 'https://api.music.yandex.net/account/status', method: 'GET' } });
  assert.equal(c.calls.at(-1).method, 'Fetch.continueRequest');
  await c.debug.listeners('message')[0]({}, 'Fetch.requestPaused', { requestId: 'external-script', request: { url: 'https://other.invalid' + h.assets[0].pathname, method: 'GET' } });
  assert.equal(c.calls.at(-1).method, 'Fetch.continueRequest');
  for (const [i, asset] of h.assets.entries()) {
    await c.debug.listeners('message')[0]({}, 'Fetch.requestPaused', { requestId: String(i), request: { url: 'music-application://desktop' + asset.pathname, method: 'GET' } });
    assert.equal(c.calls.at(-1).method, 'Fetch.fulfillRequest'); assert.equal(c.calls.at(-1).params.body, asset.body);
  }
  assert.equal(c.debug.isAttached(), false); assert.equal(h.context.__ymspMemoryControl.snapshot().fulfilled, 2);
  c.window.emit('did-start-navigation', {}, 'music-application://desktop/search', true, true);
  assert.equal(c.debug.isAttached(), false);
  c.window.emit('did-start-navigation', {}, 'music-application://desktop/search', false, true);
  assert.equal(c.debug.isAttached(), true); assert.equal(c.calls.at(-1).method, 'Fetch.enable');
  assert.equal(c.debug.listenerCount('message'), 1);
  h.context.__ymspMemoryControl.closeInspector(); assert.equal(h.closed(), 1); assert.equal(h.context.__ymspMemoryControl, undefined);
});

test('startup restores the desktop window once and leaves login alone', () => {
  const {app} = harness(), calls = [];
  function create(url) {
    const win = new EventEmitter();
    win.webContents = new EventEmitter();
    win.webContents.getURL = () => url;
    win.isDestroyed = () => false;
    win.isMinimized = () => true;
    for (const action of ['restore','show','moveTop','focus']) win[action] = () => calls.push(action);
    app.emit('browser-window-created', {}, win);
    win.emit('ready-to-show');
    win.webContents.emit('did-finish-load');
  }
  create('https://passport.yandex.ru/');
  assert.deepEqual(calls, []);
  create('music-application://desktop/');
  create('music-application://desktop/');
  assert.deepEqual(calls, ['restore','show','moveTop','focus']);
});
