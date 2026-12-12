const fs = require('node:fs');
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const tracks = JSON.parse(read('data/catalog.json')).tracks;
const code = read('safari/adapter.js')
  .replace('CATALOG_DATA', () => JSON.stringify(tracks))
  .replace('RUNTIME_CODE', () => read('src/runtime.js').trim()
    .replace('30 * 60 * 1000', '10 * 60 * 1000')
    .replace('probe.onerror = () => finish(false)', "probe.onerror = () => { errors.set(id, 'Ошибка декодирования · код ' + probe.error?.code); finish(false); }")
    .replace('failures.set(id, now());', "if (!errors.has(id)) errors.set(id, 'Не удалось получить аудио. Проверьте доступ к raw.githubusercontent.com'); failures.set(id, now());")
    .replace('const controller = new AbortController();', 'errors.delete(id); const controller = new AbortController();'));
fs.writeFileSync('safari/NEZAPRESHAY.user.js', code);
