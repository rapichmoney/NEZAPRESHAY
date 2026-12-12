// ==UserScript==
// @name         НЕЗАПРЕЩАЙ
// @namespace    https://github.com/rapichmoney/NEZAPRESHAY
// @version      0.1.0
// @description  Внешние записи для веб-плеера Яндекс Музыки
// @match        https://music.yandex.ru/*
// @noframes
// @run-at       document-start
// @inject-into  content
// @grant        GM.xmlHttpRequest
// @connect      raw.githubusercontent.com
// @updateURL    https://raw.githubusercontent.com/rapichmoney/NEZAPRESHAY/main/safari/NEZAPRESHAY.user.js
// @downloadURL  https://raw.githubusercontent.com/rapichmoney/NEZAPRESHAY/main/safari/NEZAPRESHAY.user.js
// ==/UserScript==
(() => {
  'use strict';
  if (window !== top || location.origin !== 'https://music.yandex.ru') return;
  const tracks = CATALOG_DATA;
  const createRuntime = RUNTIME_CODE;
  const channel = 'nz-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
  let status = 'Ожидаю плеер', label;
  function show(text) {
    status = text;
    if (label) label.textContent = text;
  }
  const errors = new Map();
  async function fetchAudio(url, { signal }) {
    if (typeof GM === 'undefined' || !GM.xmlHttpRequest) throw Error('Нет доступа к Userscripts');
    const req = GM.xmlHttpRequest({
      url, method: 'GET', responseType: 'arraybuffer', timeout: 9500,
      onprogress(e) { if (e.loaded > 24 * 1024 * 1024) req.abort?.(); }
    });
    const abort = () => req.abort?.();
    signal.addEventListener('abort', abort, { once: true });
    try {
      const r = await req;
      if (signal.aborted || r.status !== 200 || (r.finalUrl && r.finalUrl !== url)) throw Error('source');
      const response = new Response(r.response);
      return { ok: true, url, headers: response.headers, body: response.body };
    } finally { signal.removeEventListener('abort', abort); }
  }
  const runtime = createRuntime({ tracks, timeoutMs: 10000 }, {
    fetch: fetchAudio, Audio, URL, crypto, document
  });
  const send = (name, data) => document.dispatchEvent(new CustomEvent(channel + name, {detail: JSON.stringify(data)}));
  document.addEventListener(channel + 'status', e => show(String(e.detail).slice(0, 80)));
  document.addEventListener(channel + 'get', async e => {
    const { id, key } = JSON.parse(e.detail);
    if (!Number.isSafeInteger(key) || !/^\d{1,20}$/.test(id)) return;
    if (!runtime.hasTrack(id)) return send('reply', {key});
    show('Загружаю запись ' + id);
    const url = await runtime.externalAudio(id);
    if (!url) show((errors.get(id) || 'Ошибка загрузки') + ' · оставлен оригинал');
    send('reply', { key, url, codec: runtime.audioInfo(id)?.codec });
  });

  // Runs in the page world. Only numeric track IDs cross into the download handler.
  function connect(channel) {
    const report = detail => document.dispatchEvent(new CustomEvent(channel + 'status', { detail }));
    if (window.__nzSafari) return;
    window.__nzSafari = true;
    const pending = new Map(), files = new Map();
    let serial = 0;
    document.addEventListener(channel + 'reply', e => {
      const reply = JSON.parse(e.detail);
      pending.get(reply.key)?.(reply);
    });
    function request(id) {
      return new Promise(resolve => {
        const key = ++serial;
        const timer = setTimeout(() => finish({}), 10500);
        function finish(data) { clearTimeout(timer); pending.delete(key); resolve(data); }
        pending.set(key, finish);
        document.dispatchEvent(new CustomEvent(channel + 'get', {detail: JSON.stringify({id, key})}));
      });
    }
    const clean = url => String(url).split(/[?#]/)[0];
    const proto = HTMLMediaElement.prototype;
    const src = Object.getOwnPropertyDescriptor(proto, 'src');
    if (src?.configurable && src.set) Object.defineProperty(proto, 'src', {
      ...src, set(value) {
        const url = clean(value);
        if (!files.has(url)) return src.set.call(this, value);
        this.addEventListener('playing', () => {
          if (files.has(clean(this.currentSrc))) report('Играет замена · ' + files.get(clean(this.currentSrc)));
        }, {once:true});
        return src.set.call(this, url);
      }
    });
    const idOf = value => /^(\d{1,20})(?::\d+)?$/.exec(value)?.[1];
    async function replace(info, id) {
      if (!id || !info || info.error || (info.trackId && idOf(info.trackId) !== id) ||
          !Array.isArray(info.urls) || !info.urls.length || !['raw','encraw'].includes(info.transport)) return info;
      const {url, codec} = await request(id);
      if (!url?.startsWith('blob:' + location.origin + '/') || !['mp3','aac-mp4'].includes(codec)) return info;
      files.set(url, id);
      const copy = {...info, urls:[url], codec, transport:'raw'};
      for (const k of ['key','url','hash','md5']) delete copy[k];
      report('Запись передана плееру · ' + id);
      return copy;
    }
    const json = Response.prototype.json;
    Response.prototype.json = async function (...args) {
      const data = await json.apply(this, args);
      try {
        if (!this.ok || !this.url || !data || data.error) return data;
        const u = new URL(this.url);
        if (!/^(?:[\w-]+\.)*yandex\.(?:ru|net|com)$/.test(u.hostname) ||
            !/\/(get-file-info|resources\/v2\/file-info)(\/batch)?$/.test(u.pathname)) return data;
        if (u.pathname.endsWith('/batch')) {
          const key = ['fileInfos','downloadInfos'].find(k => Array.isArray(data[k]));
          const list = key ? data[key] : data;
          if (!Array.isArray(list)) return data;
          const ids = new Set(u.searchParams.getAll('trackIds').flatMap(s => s.split(',')).map(idOf));
          const result = await Promise.all(list.map(item => {
            const id = idOf(item?.trackId);
            return ids.has(id) ? replace(item,id) : item;
          }));
          return key ? {...data, [key]:result} : result;
        }
        const id = idOf(u.searchParams.get('trackId'));
        const key = ['fileInfo','downloadInfo'].find(k => data[k]);
        return key ? {...data, [key]:await replace(data[key],id)} : await replace(data,id);
      } catch { return data; }
    };
    report('Скрипт загружен · выберите трек');
  }
  function inject() {
    const nonce = document.querySelector('script[nonce]')?.nonce;
    if (!nonce && document.readyState === 'loading') return false;
    const script = document.createElement('script');
    if (nonce) script.nonce = nonce;
    script.textContent = '(' + connect.toString() + ')(' + JSON.stringify(channel) + ')';
    document.documentElement.append(script);
    script.remove();
    if (status === 'Ожидаю плеер') show('Плеер не подключён');
    return true;
  }
  if (!inject()) {
    const observer = new MutationObserver(() => { if (inject()) observer.disconnect(); });
    observer.observe(document, {subtree:true, childList:true});
    document.addEventListener('DOMContentLoaded', () => {
      if (status === 'Ожидаю плеер') { observer.disconnect(); inject(); }
    }, {once:true});
  }
  function panel() {
    const host = document.createElement('div');
    host.id = 'nz-safari';
    const root = host.attachShadow({mode:'open'});
    root.innerHTML = `<style>
      :host{position:fixed;right:10px;top:calc(env(safe-area-inset-top) + 8px);z-index:2147483646;color:#eee;font:14px -apple-system,sans-serif}
      details{background:#202020;border:1px solid #494949;border-radius:10px;max-width: min(310px,90vw)}
      summary{padding:10px;cursor:pointer;list-style:none;font-size:12px;font-weight:600}
      summary::-webkit-details-marker{display:none}
      section{padding:0 12px 12px}p{margin:8px 0;line-height:1.4}
      button{display:block;color:#ffdf36;background:none;border:0;border-top:1px solid #444;text-align:left;padding:12px 0;width:100%;font:inherit}
      audio{width:100%}small{color:#bbb}
    </style><details><summary>НЕЗАПРЕЩАЙ</summary><section>
      <small>Safari · 0.1.0 · ${tracks.length} треков</small><p role="status"></p>
      <p>Проверка звука</p><small>Поставьте Музыку на паузу. Выберите трек и нажмите кнопку воспроизведения ниже.</small>
      <div></div><audio controls hidden></audio><p id="result"></p>
    </section></details>`;
    label = root.querySelector('[role=status]');
    show(status);
    const audio = root.querySelector('audio'), result = root.querySelector('#result');
    let current = 0;
    for (const [id,title] of [['25319594','Anacondaz · Мама, я люблю'],['91715693','Кишлак · Я уёбываю в джаз'],['93012515','Кишлак · Толер']]) {
      const button = document.createElement('button');
      button.textContent = title;
      button.onclick = async () => {
        const token = ++current;
        audio.pause(); audio.hidden = true;
        result.textContent = 'Загрузка…';
        const url = await runtime.externalAudio(id);
        if (token !== current) return;
        if (!url) { result.textContent = errors.get(id) || 'Загрузка не удалась. Повторите через минуту.'; return; }
        audio.src = url; audio.hidden = false;
        result.textContent = title;
      };
      root.querySelector('div').append(button);
    }
    root.querySelector('details').ontoggle = e => { if (!e.target.open) audio.pause(); };
    document.body.append(host);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',panel,{once:true});
  else panel();
})();