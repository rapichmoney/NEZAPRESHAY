'use strict';
const fs = require('./fs.cjs');
const path = require('node:path');
const os = require('node:os');
const cp = require('node:child_process');
const { readArchive, rewriteArchive, hash } = require('./asar.cjs');
const { plan, MARKER, SUPPORTED, VERSION } = require('./plan.cjs');
const catalogTools = require('./catalog.cjs');
const { updateIntegrity } = require('./pe-integrity.cjs');
const ROOT = path.resolve(__dirname, '..');
function locations(appDirectory) {
  const app = path.resolve(appDirectory || path.join(process.env.LOCALAPPDATA || '', 'Programs/YandexMusic'));
  const archive = path.join(app, 'resources/app.asar');
  const base = path.join(process.env.LOCALAPPDATA || os.homedir(), 'YandexMusicSongPatch', hash(Buffer.from(app.toLowerCase())).slice(0, 16));
  return { app, archive, executable: path.join(app, 'Яндекс Музыка.exe'), base, receipt: path.join(base, 'receipt.json') };
}
function running(app) {
  if (process.platform !== 'win32') return false;
  // Match executable paths, including child processes. Do not stop or inspect unrelated apps.
  const script = "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); @(Get-Process | Where-Object { $_.Id -ne " + process.pid + " -and ($_.ProcessName -eq 'Яндекс Музыка' -or $_.ProcessName -eq 'YandexMusic') } | ForEach-Object { try { $_.Path } catch {} }) | ConvertTo-Json -Compress";
  const output = cp.execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true }).trim();
  const paths = output ? JSON.parse(output) : [];
  return [paths].flat().filter(Boolean).some(value => path.dirname(value).toLowerCase() === app.toLowerCase());
}
function receiptAt(loc) { return fs.existsSync(loc.receipt) ? JSON.parse(fs.readFileSync(loc.receipt, 'utf8')) : null; }
function assetsOf(loc, receipt) {
  if (!receipt) return [];
  return receipt.assets || [{ path: loc.archive, backup: receipt.backup, before: receipt.originalSha256, after: receipt.patchedSha256, kind: 'archive' }];
}
function status(loc) {
  const archive = readArchive(loc.archive), receipt = receiptAt(loc);
  const packageInfo = JSON.parse(archive.read('package.json'));
  const knownFiles = new Set(Object.values(SUPPORTED).flatMap(profile => [profile.resource, profile.player]));
  const patched = [...knownFiles].map(name => archive.entries.has(name) && archive.read(name).includes(Buffer.from(MARKER)));
  const assets = assetsOf(loc, receipt), states = assets.map(asset => {
    const current = fs.existsSync(asset.path) ? hash(fs.readFileSync(asset.path)) : null;
    return { kind: asset.kind, state: current === asset.before ? 'original' : current === asset.after ? 'patched' : 'changed', sha256: current };
  });
  let state = patched.some(Boolean) ? 'modified' : 'original';
  if (receipt?.schemaVersion === 2 && states.every(asset => asset.state === 'patched')) state = 'installed';
  else if (states.some(asset => asset.state === 'patched')) state = 'incomplete';
  return { app: loc.app, version: packageInfo.version, state,
    sha256: hash(archive.data), backup: assets.find(asset => asset.kind === 'archive')?.backup || null,
    receiptValid: assets.length > 0 && assets.every(asset => fs.existsSync(asset.backup) && hash(fs.readFileSync(asset.backup)) === asset.before), assets: states };
}
function verifyChanges(before, after, allowed) {
  if (before.entries.size !== after.entries.size) throw Error('Изменился список файлов архива');
  for (const [name, entry] of before.entries) {
    const next = after.entries.get(name);
    if (!next || entry.unpacked !== next.unpacked || entry.link !== next.link) throw Error('Изменилась структура архива');
    if (!entry.unpacked && !entry.link && !allowed.has(name) && !before.read(name).equals(after.read(name))) throw Error('Изменён посторонний файл: ' + name);
    if (allowed.has(name) && !after.read(name).equals(allowed.get(name))) throw Error('Патч записан неверно: ' + name);
    if (!entry.unpacked && !entry.link && next.integrity) {
      const bytes = after.read(name), integrity = next.integrity;
      if (integrity.algorithm !== 'SHA256' || hash(bytes) !== integrity.hash) throw Error('Неверная контрольная сумма: ' + name);
      for (let i = 0; i < bytes.length; i += integrity.blockSize) if (hash(bytes.subarray(i, i + integrity.blockSize)) !== integrity.blocks[i / integrity.blockSize]) throw Error('Неверная контрольная сумма блока: ' + name);
    }
  }
}
function writeJson(file, data) {
  const temp = file + '.tmp-' + process.pid;
  fs.writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  fs.renameSync(temp, file);
}
function prepare(loc, catalog) {
  const archive = readArchive(loc.archive), result = plan(archive, catalog);
  const bytes = rewriteArchive(archive, result.changes);
  const executable = fs.readFileSync(loc.executable), integrity = updateIntegrity(executable, archive, { data: bytes });
  return { archive, result, bytes, executable, integrity };
}
function install(loc, catalog) {
  if (running(loc.app)) throw Error('Закрой Яндекс Музыку, включая значок в трее, и запусти установку ещё раз.');
  const current = status(loc);
  if (current.state === 'installed') return { ...current, message: 'Эта версия патча уже установлена. Для обновления сначала выполни откат.' };
  if (current.state !== 'original') throw Error('Обнаружен неизвестный патч. Автоматическая перезапись отменена.');
  const { archive, result, bytes, executable, integrity } = prepare(loc, catalog);
  fs.mkdirSync(loc.base, { recursive: true });
  const payloads = [
    { path: loc.archive, beforeBytes: archive.data, afterBytes: bytes, kind: 'archive', suffix: 'asar' },
    { path: loc.executable, beforeBytes: executable, afterBytes: integrity.data, kind: 'executable-integrity', suffix: 'exe' }
  ];
  const assets = payloads.map(asset => ({ path: asset.path, kind: asset.kind, before: hash(asset.beforeBytes), after: hash(asset.afterBytes), backup: path.join(loc.base, hash(asset.beforeBytes) + '.original.' + asset.suffix) }));
  const temporaries = payloads.map(asset => asset.path + '.songpatch-' + process.pid);
  let mutationStarted = false;
  try {
    for (let i = 0; i < assets.length; i++) {
      if (!fs.existsSync(assets[i].backup)) fs.writeFileSync(assets[i].backup, payloads[i].beforeBytes, { flag: 'wx' });
      if (hash(fs.readFileSync(assets[i].backup)) !== assets[i].before) throw Error('Резервная копия не прошла проверку');
      fs.writeFileSync(temporaries[i], payloads[i].afterBytes, { flag: 'wx' });
    }
    verifyChanges(archive, readArchive(temporaries[0]), result.changes);
    if (running(loc.app) || assets.some(asset => hash(fs.readFileSync(asset.path)) !== asset.before)) throw Error('Клиент запущен или обновлён во время установки. Установка отменена.');
    // Persist recovery information before replacing anything. A failed rename leaves the original intact.
    const receipt = { schemaVersion: 2, patchVersion: VERSION, installedAt: new Date().toISOString(), app: loc.app,
      clientVersion: result.version, assets, catalogIds: catalog.tracks.length, files: result.files,
      executableChange: { offset: integrity.offset, size: 64, before: integrity.before, after: integrity.after } };
    writeJson(loc.receipt, receipt);
    mutationStarted = true;
    for (let i = 0; i < assets.length; i++) fs.renameSync(temporaries[i], assets[i].path);
    if (assets.some(asset => hash(fs.readFileSync(asset.path)) !== asset.after)) throw Error('Проверка установленного патча не пройдена');
    return { ...status(loc), changedFiles: result.files.map(file => file.name), catalogIds: catalog.tracks.length };
  } catch (error) {
    if (mutationStarted) {
      try { restore(loc); } catch (recovery) { error.message += '\nДля восстановления запусти Restore.cmd. ' + recovery.message; }
    }
    throw error;
  } finally { for (const temporary of temporaries) if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}
function restore(loc) {
  if (running(loc.app)) throw Error('Закрой Яндекс Музыку, включая значок в трее, и повтори откат.');
  const receipt = receiptAt(loc);
  if (!receipt || receipt.app !== loc.app) throw Error('Не найдена запись установки для этого приложения');
  const assets = assetsOf(loc, receipt), allowedPaths = new Set([loc.archive, loc.executable]);
  if (assets.some(asset => !allowedPaths.has(asset.path))) throw Error('Неверные пути в записи установки');
  const currentHashes = assets.map(asset => hash(fs.readFileSync(asset.path)));
  if (assets.every((asset, i) => currentHashes[i] === asset.before)) return { state: 'original', message: 'Исходные файлы уже восстановлены.' };
  if (assets.some((asset, i) => ![asset.before, asset.after].includes(currentHashes[i]))) throw Error('Файлы изменились после установки. Откат отменён, чтобы не затронуть обновление или другой патч.');
  const backups = assets.map(asset => fs.readFileSync(asset.backup));
  if (assets.some((asset, i) => hash(backups[i]) !== asset.before)) throw Error('Резервная копия не прошла проверку');
  const temporaries = assets.map(asset => asset.path + '.restore-' + process.pid);
  try {
    for (let i = 0; i < assets.length; i++) fs.writeFileSync(temporaries[i], backups[i], { flag: 'wx' });
    if (running(loc.app) || assets.some((asset, i) => hash(fs.readFileSync(asset.path)) !== currentHashes[i])) throw Error('Клиент запущен или изменился во время отката');
    for (let i = 0; i < assets.length; i++) fs.renameSync(temporaries[i], assets[i].path);
    if (assets.some(asset => hash(fs.readFileSync(asset.path)) !== asset.before)) throw Error('Ошибка проверки отката');
    return status(loc);
  } finally { for (const temporary of temporaries) if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}
async function main() {
  const [action = 'status', app] = process.argv.slice(2), loc = locations(app);
  if (action === 'refresh') { const data = await catalogTools.refresh(path.join(ROOT, 'data/catalog.json')); console.log(JSON.stringify({ catalogIds: data.tracks.length, sources: data.sources }, null, 2)); return; }
  if (action === 'status') { console.log(JSON.stringify(status(loc), null, 2)); return; }
  if (action === 'restore') { console.log(JSON.stringify(restore(loc), null, 2)); return; }
  const catalog = catalogTools.load(path.join(ROOT, 'data/catalog.json'));
  if (action === 'check') {
    const { archive, result, bytes, integrity } = prepare(loc, catalog);
    const output = path.join(ROOT, 'artifacts'); fs.mkdirSync(output, { recursive: true });
    const candidate = path.join(output, 'app.asar.candidate'); fs.writeFileSync(candidate, bytes);
    verifyChanges(archive, readArchive(candidate), result.changes);
    console.log(JSON.stringify({ version: result.version, catalogIds: catalog.tracks.length, files: result.files, unchangedFiles: archive.entries.size - result.files.length, candidateSha256: hash(bytes), executableChange: { offset: integrity.offset, size: 64, before: integrity.before, after: integrity.after, integrityFuseEnabled: true } }, null, 2)); return;
  }
  if (action === 'install') { console.log(JSON.stringify(install(loc, catalog), null, 2)); return; }
  throw Error('Действия: status, check, install, restore, refresh');
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { locations, status, prepare, install, restore, verifyChanges, running };
