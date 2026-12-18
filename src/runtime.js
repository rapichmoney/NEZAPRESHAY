/* Runs only in the two file-info resource classes. No login or global media hooks. */
(function createSongPatch(config, environment) {
  'use strict';
  environment = environment || globalThis;
  const catalog = new Map(config.tracks);
  const aliases = new Map();
  const blobs = new Map(), pending = new Map(), failures = new Map();
  const owners = new WeakMap();
  const stats = { requests: 0, replacements: 0, fallbacks: 0, downloadedBytes: 0 };
  const events = [];
  const trackStates = new Map();
  const maxBytes = 128 * 1024 * 1024, lifetime = 30 * 60 * 1000;
  let retainedBytes = 0;
  const now = () => (environment.Date || Date).now();
  function record(type, id) {
    if (type === 'replace' || type === 'fallback') {
      trackStates.delete(id); trackStates.set(id, type);
      if (trackStates.size > 256) trackStates.delete(trackStates.keys().next().value);
    }
    events.push({ type, id, at: now() });
    if (events.length > 40) events.shift();
  }
  function idOf(value) { return /^(\d{1,20})(?::\d{1,20})?$/.exec(String(value ?? ''))?.[1] || ''; }
  function hasTrack(value) { const id = idOf(value); return catalog.has(id) || aliases.has(id); }
  function registerAlias(value, source) {
    const id = idOf(value), canonical = idOf(source);
    if (!id || /^6000000\d{8}$/.test(id) || !catalog.has(canonical) || catalog.has(id)) return false;
    if (aliases.has(id) && aliases.get(id) !== canonical) return false;
    aliases.set(id, canonical); return true;
  }
  function validUrl(value) {
    try {
      const u = new URL(value);
      return u.protocol === 'https:' && u.hostname === 'raw.githubusercontent.com' && !u.username && !u.password && !u.port && !u.search && !u.hash &&
        /^\/(?:Hazzz895\/FckCensorData|fcensor-data\/FkCensorData(?:_0[1-9]|_[1-9][0-9])?|seuyh\/FckCensorDataAdditional|kotzillac\/FckCensorData|d1343243423234\/FckCensorData|S4YN3X\/FkCensorData|artikl95-source\/FckCensorData|Iakovyt\/Yandex-Music-UnCensored-Data)\/(?:refs\/heads\/)?main\/tracks\/\d{1,20}(?:\.mp3)?$/.test(u.pathname);
    } catch { return false; }
  }
  function playable(info, id) {
    return info && typeof info === 'object' && !('error' in info) && (!info.trackId || idOf(info.trackId) === id) &&
      Array.isArray(info.urls) && info.urls.length > 0 && info.urls.every(url => typeof url === 'string') &&
      ['raw', 'encraw'].includes(info.transport) && typeof info.codec === 'string';
  }
  function active(url) {
    // Protect DOM media; the TTL also protects detached native-player audio and preloads.
    try { return [...environment.document.querySelectorAll('audio,video')].some(media => [media.src, media.currentSrc].some(src => src?.split(/[?#]/)[0] === url)); }
    catch { return false; }
  }
  function prune() {
    for (const [id, item] of blobs) {
      for (const owner of item.owners) if (!owner.deref()) item.owners.delete(owner);
      if (now() - item.used > lifetime && item.owners.size === 0 && !active(item.url)) {
        environment.URL.revokeObjectURL(item.url); blobs.delete(id); retainedBytes -= item.size;
      }
    }
  }
  function retain(source) {
    if (!source || typeof source !== 'object') return;
    const url = source.data?.urls?.[0];
    for (const item of blobs.values()) if (item.url === url) {
      item.used = now();
      if (!owners.has(source)) { owners.set(source, url); item.owners.add(new WeakRef(source)); }
      return;
    }
  }
  async function download(id, deadline, signal, explicit = false) {
    const url = catalog.get(aliases.get(id) || id);
    if (!validUrl(url)) return null;
    if (!explicit && now() - (failures.get(id) || 0) < 60_000) return null;
    prune();
    const cached = blobs.get(id);
    if (cached) { cached.used = now(); return cached.url; }
    if (explicit && (pending.has(id) || pending.size >= 2)) {
      await (pending.get(id) || Promise.race(pending.values()));
      if (signal?.aborted || now() >= deadline) return null;
      return download(id, deadline, signal, true);
    }
    if (pending.has(id)) return pending.get(id);
    if (pending.size >= 2 || retainedBytes >= maxBytes || now() >= deadline || signal?.aborted) return null;
    const work = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.max(1, deadline - now()));
      const onAbort = () => controller.abort();
      signal?.addEventListener('abort', onAbort, { once: true });
      let reader;
      try {
        const response = await environment.fetch(url, {
          credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: controller.signal,
          headers: {}, cache: 'default'
        });
        if (!response.ok || response.url !== url || !response.body) throw Error('source');
        const limit = 24 * 1024 * 1024;
        if (Number(response.headers.get('content-length')) > limit) throw Error('size');
        const chunks = []; let size = 0;
        reader = response.body.getReader();
        for (;;) {
          const item = await reader.read();
          if (item.done) break;
          size += item.value.byteLength;
          if (size > limit || retainedBytes + size > maxBytes) throw Error('size');
          chunks.push(item.value);
        }
        const bytes = new Uint8Array(size); let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        const mp3 = (bytes[0] === 73 && bytes[1] === 68 && bytes[2] === 51) || (bytes[0] === 255 && (bytes[1] & 224) === 224 && (bytes[1] & 6) !== 0);
        const boxSize = bytes.length >= 16 ? ((bytes[0] * 16777216) + (bytes[1] << 16) + (bytes[2] << 8) + bytes[3]) : 0;
        const brands = [];
        if (boxSize >= 16 && boxSize <= Math.min(bytes.length, 4096) && boxSize % 4 === 0 && String.fromCharCode(...bytes.subarray(4, 8)) === 'ftyp') {
          brands.push(String.fromCharCode(...bytes.subarray(8, 12)));
          for (let at = 16; at < boxSize; at += 4) brands.push(String.fromCharCode(...bytes.subarray(at, at + 4)));
        }
        const mp4 = brands.some(brand => /^(?:M4[AB] |isom|iso[2-9]|mp4[12])$/.test(brand));
        if (size < 128 || (!mp3 && !mp4)) throw Error('format');
        const mime = mp4 ? 'audio/mp4' : 'audio/mpeg', codec = mp4 ? 'aac-mp4' : 'mp3';
        const digest = environment.crypto?.subtle ? new Uint8Array(await environment.crypto.subtle.digest('SHA-256', bytes)) : null;
        const sha256 = digest ? [...digest].map(value => value.toString(16).padStart(2, '0')).join('') : null;
        let duration = null;
        const blob = environment.URL.createObjectURL(new Blob([bytes], { type: mime }));
        // Decode metadata before handing the URL to the native player. Never play a second audio.
        if (typeof environment.Audio === 'function' && !await new Promise(resolve => {
          const probe = new environment.Audio();
          let settled = false;
          const finish = ok => {
            if (settled) return; settled = true;
            controller.signal.removeEventListener('abort', aborted);
            probe.onloadedmetadata = null; probe.onerror = null;
            probe.removeAttribute('src'); probe.load(); resolve(ok);
          };
          const aborted = () => finish(false);
          probe.preload = 'metadata'; probe.muted = true;
          probe.onloadedmetadata = () => { duration = probe.duration; finish(Number.isFinite(duration) && duration > 0); };
          probe.onerror = () => finish(false);
          controller.signal.addEventListener('abort', aborted, { once: true });
          if (controller.signal.aborted) finish(false);
          else { probe.src = blob; probe.load(); }
        })) { environment.URL.revokeObjectURL(blob); throw Error('decode'); }
        blobs.set(id, { url: blob, codec, mime, sha256, duration, used: now(), size, owners: new Set() }); retainedBytes += size; stats.downloadedBytes += size;
        record('download', id);
        return blob;
      } catch {
        failures.set(id, now());
        if (failures.size > 200) failures.delete(failures.keys().next().value);
        record('fallback', id); return null;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        try { await reader?.cancel(); } catch {}
        reader?.releaseLock();
      }
    })().finally(() => pending.delete(id));
    pending.set(id, work); return work;
  }
  async function replaceInfo(info, requestedId, signal, deadline) {
    const id = idOf(requestedId);
    if (!id || /^6000000\d{8}$/.test(id) || !hasTrack(id) || !playable(info, id) || signal?.aborted) return info;
    const url = await download(id, deadline, signal);
    if (!url || signal?.aborted) { stats.fallbacks++; return info; }
    const result = { ...info, codec: blobs.get(id)?.codec || 'mp3', transport: 'raw', urls: [url], __ymsp: 1 };
    // An encryption key and hash for the official file do not describe the replacement.
    for (const key of ['key', 'url', 'hash', 'md5']) delete result[key];
    stats.replacements++; record('replace', id); return result;
  }
  async function externalAudio(requestedId, signal) {
    const id = idOf(requestedId);
    if (!id || !hasTrack(id) || /^6000000\d{8}$/.test(id)) return null;
    return download(id, now() + 30000, signal, true);
  }
  function markExternal(requestedId, url) {
    const id = idOf(requestedId);
    if (blobs.get(id)?.url !== url) return false;
    stats.replacements++; record('replace', id); return true;
  }
  function audioInfo(requestedId) {
    const item = blobs.get(idOf(requestedId));
    return item ? { codec: item.codec, mime: item.mime } : null;
  }
  function sourceInfo(requestedId, currentUrl) {
    const id = idOf(requestedId), item = blobs.get(id);
    if (!item || String(currentUrl || '').split(/[?#]/)[0] !== item.url || !item.sha256 || !Number.isFinite(item.duration) || item.duration <= 0) return null;
    return { provider: 'uncensored', id: aliases.get(id) || id, sha256: item.sha256, duration: item.duration };
  }
  async function transform(result, params, signal, batch) {
    try {
      const deadline = now() + (config.timeoutMs || 4500);
      if (!result || typeof result !== 'object' || 'error' in result || signal?.aborted) return result;
      if (!batch) {
        const field = ['fileInfo', 'downloadInfo'].find(key => result[key] && typeof result[key] === 'object');
        if (!field) return result;
        const info = await replaceInfo(result[field], params?.trackId, signal, deadline);
        return info === result[field] ? result : { ...result, [field]: info };
      }
      const field = ['fileInfos', 'downloadInfos'].find(key => Array.isArray(result[key]));
      if (!field) return result;
      const requested = new Set(String(params?.trackIds || '').split(',').map(idOf).filter(Boolean));
      const list = [];
      // Pairwise work keeps batch requests within the same two-download limit.
      for (let i = 0; i < result[field].length; i += 2) list.push(...await Promise.all(result[field].slice(i, i + 2).map(info => {
        const id = idOf(info?.trackId);
        return requested.has(id) ? replaceInfo(info, id, signal, deadline) : info;
      })));
      return list.some((info, i) => info !== result[field][i]) ? { ...result, [field]: list } : result;
    } catch { return result; }
  }
  function install(Resource) {
    for (const [name, batch] of [['getFileInfo', false], ['getFileInfoBatch', true]]) {
      const original = Resource.prototype[name];
      if (typeof original !== 'function') throw Error('Unsupported file-info resource');
      Resource.prototype[name] = async function (...args) {
        // Authentication, signing, permissions and native failures remain in the official method.
        const result = await Reflect.apply(original, this, args);
        stats.requests++;
        return transform(result, args[0], args[1]?.signal, batch);
      };
    }
  }
  return Object.freeze({ install, retain, externalAudio, audioInfo, sourceInfo, markExternal, hasTrack, registerAlias, catalogIds: () => [...catalog.keys()], trackStatus: id => trackStates.get(idOf(id)) || null, snapshot: () => ({ version: config.version, catalogCount: catalog.size, ...stats, retainedBytes, inFlight: pending.size, events: events.map(event => ({ ...event })) }) });
})
