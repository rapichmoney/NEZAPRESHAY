'use strict';
const fs = require('./fs.cjs');
const path = require('node:path');
const cp = require('node:child_process');
const net = require('node:net');
const { readArchive, hash } = require('./asar.cjs');
const { plan, VERSION, SUPPORTED } = require('./plan.cjs');
const { locations, running } = require('./patch.cjs');
const { load, syncCatalog } = require('./catalog.cjs');
const ROOT = path.resolve(__dirname, '..');
async function main() {
  const appArg = process.argv.slice(2).find(arg => !arg.startsWith('--'));
  const qaPort = process.argv.slice(2).find(arg => arg.startsWith('--qa-port='))?.split('=')[1];
  const deepLink = process.argv.slice(2).find(arg => arg.startsWith('--deeplink='))?.slice(11);
  if (deepLink && (!/^yandexmusic:\/\//i.test(deepLink) || deepLink.length > 4096 || /[\r\n\0]/.test(deepLink))) throw Error('Неверная ссылка Яндекс Музыки');
  if (qaPort && (!/^\d+$/.test(qaPort) || Number(qaPort) < 1024 || Number(qaPort) > 65535)) throw Error('Invalid QA port');
  const loc = locations(appArg);
  const archive = readArchive(loc.archive);
  const pkg = JSON.parse(archive.read('package.json'));
  if (pkg.name === 'YandexMusic' && !Object.hasOwn(SUPPORTED, pkg.version)) {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const music = cp.spawn(loc.executable, deepLink ? [deepLink] : [], {
      cwd: loc.app, env, detached: true, stdio: 'ignore'
    });
    await new Promise((resolve, reject) => music.once('spawn', resolve).once('error', reject));
    music.unref();
    console.log(JSON.stringify({state:'original', reason:'unsupported-version', version:pkg.version}));
    return;
  }
  const base = load(path.join(ROOT, 'data/catalog.json'));
  const cache = path.join(process.env.LOCALAPPDATA || ROOT, 'YandexMusicSongPatch', 'catalog-v2.json');
  const syncing = syncCatalog(base, cache);
  if (running(loc.app)) {
    const script = "$found = @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and [IO.Path]::GetDirectoryName($_.ExecutablePath) -eq $env:YMSP_APP_DIRECTORY -and $_.CommandLine -match '--inspect-brk=127\\.0\\.0\\.1:\\d+' -and $_.CommandLine -notmatch '--type=' }); if ($found.Count -gt 0) { 'found' }";
    const found = cp.execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, env: { ...process.env, YMSP_APP_DIRECTORY: loc.app } }).trim();
    if (found === 'found') {
      const environment = { ...process.env }; delete environment.ELECTRON_RUN_AS_NODE;
      cp.spawn(loc.executable, deepLink ? [deepLink] : [], { cwd: loc.app, env: environment, windowsHide: true, detached: true, stdio: 'ignore' }).unref();
      console.log(JSON.stringify({ state: 'already-running', action: 'focused', nextCatalogSource: (await syncing).source })); return;
    }
    throw Error('Музыка открыта без подмены. Закрой её, включая значок в трее, и запусти этот ярлык ещё раз.');
  }
  const catalog = await syncing;
  const planned = plan(archive, catalog);
  const config = { version: VERSION, assets: [...planned.changes].map(([name, bytes]) => ({ pathname: '/' + name.slice(4), body: bytes.toString('base64') })) };
  const hook = fs.readFileSync(path.join(ROOT, 'src/memory-hook.cjs'), 'utf8');
  const originalArchiveHash = hash(archive.data), originalExeHash = hash(fs.readFileSync(loc.executable));
  const environment = { ...process.env }; delete environment.ELECTRON_RUN_AS_NODE;
  const reservation = net.createServer();
  await new Promise((resolve, reject) => { reservation.once('error', reject); reservation.listen(0, '127.0.0.1', resolve); });
  const reservedPort = reservation.address().port;
  await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  const launchArgs = ['--inspect-brk=127.0.0.1:' + reservedPort];
  if (qaPort) launchArgs.push('--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + qaPort);
  // All handles point to NUL, never to the short-lived launcher's pipes.
  const child = cp.spawn(loc.executable, launchArgs, { cwd: loc.app, env: environment, windowsHide: true, detached: true, stdio: 'ignore' });
  let childError;
  child.once('error', error => { childError = error; });
  let socket, success = false;
  try {
    let endpoint;
    const discoveryDeadline = Date.now() + 15000;
    while (Date.now() < discoveryDeadline) {
      if (childError) throw childError;
      if (child.exitCode !== null) throw Error('Клиент завершился до подключения: ' + child.exitCode);
      try {
        const targets = await (await fetch(`http://127.0.0.1:${reservedPort}/json/list`, { signal: AbortSignal.timeout(500) })).json();
        endpoint = targets.find(target => target.type === 'node')?.webSocketDebuggerUrl;
        if (endpoint) break;
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!endpoint || !endpoint.startsWith(`ws://127.0.0.1:${reservedPort}/`)) throw Error('Не запустилось локальное подключение к клиенту');
    if (process.platform === 'win32') {
      const ownerCheck = "$ErrorActionPreference='Stop'; $match = @(Get-NetTCPConnection -LocalPort " + reservedPort + " -State Listen | Where-Object { $_.OwningProcess -eq " + child.pid + " }); if ($match.Count -gt 0) { 'owned' }";
      const owner = cp.execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ownerCheck], { encoding: 'utf8', windowsHide: true }).trim();
      if (owner !== 'owned') throw Error('Локальное подключение принадлежит другому процессу');
    }
    socket = new WebSocket(endpoint);
    const waiting = new Map(); let seq = 0, pausedResolve;
    const paused = new Promise(resolve => { pausedResolve = resolve; });
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.method === 'Debugger.paused') pausedResolve(message.params);
      if (waiting.has(message.id)) {
        const task = waiting.get(message.id); waiting.delete(message.id); clearTimeout(task.timer);
        message.error ? task.reject(Error(message.error.message)) : task.resolve(message.result);
      }
    });
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++seq, timer = setTimeout(() => { waiting.delete(id); reject(Error('Истекло время подключения: ' + method)); }, 15000);
      waiting.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
    });
    await send('Debugger.enable'); await send('Runtime.enable'); await send('Runtime.runIfWaitingForDebugger');
    const pauseTimer = setTimeout(() => pausedResolve(null), 15000);
    const frame = await paused; clearTimeout(pauseTimer);
    if (!frame?.callFrames?.[0]) throw Error('Не найдена точка запуска приложения');
    const installed = await send('Debugger.evaluateOnCallFrame', { callFrameId: frame.callFrames[0].callFrameId,
      expression: hook + '(' + JSON.stringify(config) + ')', returnByValue: true });
    if (installed.exceptionDetails || !installed.result?.value?.installed) throw Error(installed.exceptionDetails?.exception?.description || 'Не удалось подключить подмену');
    await send('Debugger.resume');
    let result;
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
      const response = await send('Runtime.evaluate', { expression: 'globalThis.__ymspMemoryControl.snapshot()', returnByValue: true });
      result = response.result?.value;
      if (result?.error) throw Error('Не удалось передать файлы плееру: ' + result.error);
      if (result?.fulfilled === result?.expected) break;
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    if (result?.fulfilled !== config.assets.length) throw Error('Не все файлы плеера загружены. Закрой клиент и повтори запуск.');
    await send('Runtime.evaluate', { expression: 'globalThis.__ymspMemoryControl.closeInspector();true', returnByValue: true });
    socket.close();
    const inspectorPort = new URL(endpoint).port;
    let inspectorClosed = false;
    for (let attempt = 0; attempt < 20; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      try { await fetch(`http://127.0.0.1:${inspectorPort}/json/list`, { signal: AbortSignal.timeout(300) }); }
      catch (error) { if (error.cause?.code === 'ECONNREFUSED') { inspectorClosed = true; break; } }
    }
    if (!inspectorClosed) throw Error('Локальное подключение не закрылось после запуска');
    const unchanged = originalArchiveHash === hash(fs.readFileSync(loc.archive)) && originalExeHash === hash(fs.readFileSync(loc.executable));
    if (!unchanged) throw Error('Файлы клиента изменились во время запуска');
    success = true;
    if (deepLink) cp.spawn(loc.executable, [deepLink], { cwd: loc.app, env: environment, windowsHide: true, detached: true, stdio: 'ignore' }).unref();
    console.log(JSON.stringify({ state: 'connected', clientVersion: planned.version, patchVersion: VERSION, catalogIds: catalog.tracks.length, catalogSource: catalog.source, filesSuppliedInMemory: result.fulfilled,
      installedFilesUnchanged: true, externalInspectorClosed: true, rendererDebugPortForQA: qaPort ? Number(qaPort) : null }, null, 2));
  } finally {
    socket?.close();
    if (!success && child.exitCode === null) child.kill();
    child.unref();
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
