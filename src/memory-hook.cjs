/* Evaluated once in the official main process, before its first statement. */
(function installMemoryPatch(config) {
  'use strict';
  const { app } = require('electron');
  const inspector = require('node:inspector');
  const assets = new Map(config.assets.map(asset => [asset.pathname, asset]));
  const fulfilled = new Set(), attached = new Set();
  const status = { version: config.version, fulfilled: 0, expected: assets.size, error: null };
  function install(contents) {
    let supplied = new Set();
    let observing = false;
    function navigation(event, url, inPlace, mainFrame) {
      if (!mainFrame || inPlace || !/^music-application:\/\/desktop(?:\/|$)/.test(url)) return;
      supplied = new Set();
      try {
        if (contents.debugger.isAttached() && !attached.has(contents)) throw Error('A debugger is already attached');
        if (!contents.debugger.isAttached()) { contents.debugger.attach('1.3'); attached.add(contents); }
        if (!observing) { observing = true; contents.debugger.on('message', async (event, method, params) => {
          if (method !== 'Fetch.requestPaused') return;
          try {
            const requestUrl = new URL(params.request.url), pathname = decodeURIComponent(requestUrl.pathname), asset = assets.get(pathname);
            if (!asset || requestUrl.protocol !== 'music-application:' || requestUrl.host !== 'desktop' || requestUrl.username || requestUrl.password || params.request.method !== 'GET') {
              await contents.debugger.sendCommand('Fetch.continueRequest', { requestId: params.requestId }); return;
            }
            await contents.debugger.sendCommand('Fetch.fulfillRequest', {
              requestId: params.requestId, responseCode: 200,
              responseHeaders: [{ name: 'Content-Type', value: 'application/javascript; charset=utf-8' }, { name: 'Cache-Control', value: 'no-store' }],
              body: asset.body
            });
            fulfilled.add(pathname); status.fulfilled = fulfilled.size;
            supplied.add(pathname);
            if (supplied.size === assets.size) {
              // No debugger connection remains attached during normal listening.
              if (!contents.isDestroyed() && contents.debugger.isAttached()) contents.debugger.detach();
              attached.delete(contents);
            }
          } catch (error) {
            status.error = error.message;
            try { await contents.debugger.sendCommand('Fetch.continueRequest', { requestId: params.requestId }); } catch {}
          }
        }); }
        const patterns = config.assets.map(asset => ({ urlPattern: 'music-application://desktop' + asset.pathname, resourceType: 'Script', requestStage: 'Request' }));
        contents.debugger.sendCommand('Fetch.enable', { patterns }).catch(error => { status.error = error.message; });
      } catch (error) { status.error = error.message; }
    }
    contents.on('did-start-navigation', navigation);
    contents.once('destroyed', () => attached.delete(contents));
  }
  function created(event, contents) { install(contents); }
  app.on('web-contents-created', created);
  let shown = false;
  app.on('browser-window-created', (_, win) => {
    const reveal = () => {
      if (shown || win.isDestroyed() || !/^music-application:\/\/desktop(?:\/|$)/.test(win.webContents.getURL())) return;
      shown = true;
      if (win.isMinimized()) win.restore();
      win.show();
      win.moveTop();
      win.focus();
    };
    win.once('ready-to-show', reveal);
    win.webContents.once('did-finish-load', reveal);
  });
  Object.defineProperty(globalThis, '__ymspMemoryControl', { configurable: true, value: {
    snapshot: () => ({ ...status }),
    closeInspector: () => { setTimeout(() => { delete globalThis.__ymspMemoryControl; inspector.close(); }, 150); }
  } });
  return { installed: true, expected: assets.size };
})
