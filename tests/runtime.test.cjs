'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../src/runtime.js'), 'utf8');
const factory = vm.runInNewContext(source, { URL, Blob, Uint8Array, AbortController, setTimeout, clearTimeout, Date });
const url = id => `https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/tracks/${id}`;
function nativeInfo(id = '123') { return { trackId: id, urls: ['https://official.invalid/audio'], codec: 'aac', transport: 'encraw', key: 'dummy-key', gain: -3, bitrate: 192, quality: 'hq', custom: 'preserved' }; }
function harness({ tracks = [['123', url('123')]], fetcher, timeoutMs = 100, result, error, audio, clock } = {}) {
  const calls = [], original = result || { downloadInfo: nativeInfo(), responseTime: 9, url: 'https://official.invalid/get-file-info' };
  const revoked = [];
  const environment = { Date: clock ? { now: clock } : Date, URL: { createObjectURL: () => 'blob:music-application://desktop/test', revokeObjectURL(value) { revoked.push(value); } }, document: { querySelectorAll: () => [] },
    crypto: require('node:crypto').webcrypto, Audio: audio, fetch: async (...args) => {
      calls.push(args);
      if (fetcher) return fetcher(...args);
      const bytes = Buffer.alloc(512); bytes.write('ID3');
      const response = new Response(bytes); Object.defineProperty(response, 'url', { value: args[0] }); return response;
    } };
  const nativeCalls = [];
  class Resource {
    async getFileInfo(...args) { nativeCalls.push({ receiver: this, args }); if (error) throw error; return original; }
    async getFileInfoBatch(...args) { nativeCalls.push({ receiver: this, args }); if (error) throw error; return original; }
  }
  const runtime = factory({ version: 'test', tracks, timeoutMs }, environment); runtime.install(Resource);
  return { runtime, resource: new Resource(), calls, nativeCalls, original, revoked };
}
test('native request, this, options and metadata survive; only audio source is replaced', async () => {
  const h = harness();
  const params = { trackId: '123:456', sign: 'dummy-sign', common: { oauth: 'fixture-secret' } }, options = { signal: new AbortController().signal };
  const result = await h.resource.getFileInfo(params, options);
  assert.equal(h.nativeCalls.length, 1); assert.equal(h.nativeCalls[0].receiver, h.resource);
  assert.equal(h.nativeCalls[0].args[0], params); assert.equal(h.nativeCalls[0].args[1], options);
  assert.equal(result.downloadInfo.codec, 'mp3'); assert.equal(result.downloadInfo.transport, 'raw');
  assert.equal(result.downloadInfo.urls[0], 'blob:music-application://desktop/test'); assert.equal(result.downloadInfo.key, undefined);
  assert.equal(result.downloadInfo.gain, -3); assert.equal(result.downloadInfo.custom, 'preserved');
  assert.equal(result.responseTime, 9); assert.equal(result.url, h.original.url);
  assert.equal(h.original.downloadInfo.codec, 'aac');
  assert.equal(h.calls[0][1].credentials, 'omit'); assert.equal(h.calls[0][1].referrerPolicy, 'no-referrer');
  assert.equal(h.calls[0][1].redirect, 'error'); assert.equal(JSON.stringify(h.calls).includes('fixture-secret'), false);
});
test('uncatalogued tracks do not cause any extra network requests and preserve object identity', async () => {
  const h = harness(); assert.equal(await h.resource.getFileInfo({ trackId: '999' }), h.original); assert.equal(h.calls.length, 0);
});

test('timing source is exposed only for the exact decoded blob and carries its content checksum', async () => {
  class Audio {
    duration = 106.527325;
    set src(value) { queueMicrotask(() => this.onloadedmetadata?.()); }
    load() {} removeAttribute() {}
  }
  const h = harness({ audio: Audio });
  await h.runtime.externalAudio('123');
  assert.equal(h.runtime.sourceInfo('123', 'blob:other'), null);
  const source = h.runtime.sourceInfo('123', 'blob:music-application://desktop/test#t=0');
  const bytes = Buffer.alloc(512); bytes.write('ID3');
  assert.equal(source.sha256, require('node:crypto').createHash('sha256').update(bytes).digest('hex'));
  assert.equal(source.duration, 106.527325); assert.equal(source.id, '123');
  assert.equal('url' in source, false);
});

test('confirmed native aliases use only an existing catalog source and cannot overwrite exact IDs', async () => {
  const h = harness();
  assert.equal(h.runtime.registerAlias('456', '999'), false);
  assert.equal(h.runtime.registerAlias('600000001000000', '123'), false);
  assert.equal(h.runtime.registerAlias('123', '123'), false);
  assert.equal(h.runtime.registerAlias('456', '123'), true);
  assert.equal(h.runtime.hasTrack('456:789'), true);
  const result = await h.runtime.externalAudio('456');
  assert.equal(result, 'blob:music-application://desktop/test');
  assert.equal(h.calls[0][0], url('123'));
});
test('native errors, including authorization failures, propagate as the same error', async () => {
  const error = Error('official authorization failure'), h = harness({ error });
  await assert.rejects(h.resource.getFileInfo({ trackId: '123' }), value => value === error); assert.equal(h.calls.length, 0);
});

test('explicit external playback uses the public catalog without invoking or rewriting native authorization', async () => {
  const h = harness({ error: Error('official unavailable') });
  assert.equal(await h.runtime.externalAudio('123'), 'blob:music-application://desktop/test');
  assert.equal(h.nativeCalls.length, 0);
  assert.equal(h.calls[0][1].credentials, 'omit');
  assert.equal(h.runtime.trackStatus('123'), null);
  assert.equal(h.runtime.snapshot().replacements, 0);
  assert.equal(h.runtime.markExternal('123', 'blob:unrelated'), false);
  assert.equal(h.runtime.trackStatus('123'), null);
  assert.equal(h.runtime.markExternal('123', 'blob:music-application://desktop/test'), true);
  assert.equal(h.runtime.trackStatus('123'), 'replace');
  await assert.rejects(h.resource.getFileInfo({ trackId: '123' }), /official unavailable/);
});

test('M4A audio is detected from its container and keeps the native AAC-MP4 codec', async () => {
  const h = harness({ fetcher: async target => {
    const bytes = Buffer.alloc(512); bytes.writeUInt32BE(28, 0); bytes.write('ftypM4A ', 4);
    const response = new Response(bytes); Object.defineProperty(response, 'url', { value: target }); return response;
  } });
  const result = await h.resource.getFileInfo({ trackId: '123' });
  assert.equal(result.downloadInfo.codec, 'aac-mp4');
  assert.equal(h.runtime.audioInfo('123').mime, 'audio/mp4');
  assert.equal(result.downloadInfo.transport, 'raw');
});

test('external playback rejects unknown IDs, cancellation and non-audio sources', async () => {
  const h = harness();
  assert.equal(await h.runtime.externalAudio('999'), null);
  const controller = new AbortController(); controller.abort();
  assert.equal(await h.runtime.externalAudio('123', controller.signal), null);
  assert.equal(h.calls.length, 0);
  const invalid = harness({ fetcher: async target => {
    const response = new Response('<html>unavailable</html>');
    Object.defineProperty(response, 'url', { value: target }); return response;
  } });
  assert.equal(await invalid.runtime.externalAudio('123'), null);
});
for (const result of [{ error: 'subscription' }, { downloadInfo: { ...nativeInfo(), error: 'unavailable' } }, { downloadInfo: nativeInfo('999') }, { downloadInfo: { ...nativeInfo(), urls: [] } }, { downloadInfo: { ...nativeInfo(), transport: 'other' } }, null]) {
  test('unplayable or incompatible official response stays unchanged: ' + JSON.stringify(result), async () => {
    const h = harness({ result: result || { unsupported: true } }); assert.equal(await h.resource.getFileInfo({ trackId: '123' }), h.original); assert.equal(h.calls.length, 0);
  });
}
for (const kind of ['network', 'redirect', 'html', 'oversize', 'timeout']) {
  test('source failure falls back to the exact official response: ' + kind, async () => {
    const h = harness({ timeoutMs: 20, fetcher: async (target, options) => {
      if (kind === 'network') throw Error('offline');
      if (kind === 'timeout') return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(Error('timeout')), { once: true }));
      const response = new Response(kind === 'html' ? '<html>not an audio file</html>' : Buffer.alloc(512), { headers: kind === 'oversize' ? { 'content-length': 30 * 1024 * 1024 } : {} });
      Object.defineProperty(response, 'url', { value: kind === 'redirect' ? 'https://other.invalid/file' : target }); return response;
    } });
    assert.equal(await h.resource.getFileInfo({ trackId: '123' }), h.original);
    assert.equal(h.runtime.snapshot().replacements, 0);
  });
}
test('cancelled official request never starts replacement download', async () => {
  const h = harness(), controller = new AbortController(); controller.abort();
  assert.equal(await h.resource.getFileInfo({ trackId: '123' }, { signal: controller.signal }), h.original); assert.equal(h.calls.length, 0);
});
test('decoder rejection falls back before handing data to the player', async () => {
  class Audio { set src(value) { queueMicrotask(() => this.onerror?.()); } load() {} removeAttribute() {} }
  const h = harness({ audio: Audio }); assert.equal(await h.resource.getFileInfo({ trackId: '123' }), h.original); assert.equal(h.runtime.snapshot().replacements, 0);
});
test('file-info v2 and mixed batches preserve unrelated entries and error objects', async () => {
  const first = nativeInfo(), other = nativeInfo('999'), error = { trackId: '456', error: 'not available' };
  const h = harness({ result: { fileInfos: [first, other, error], metadata: 'keep' } });
  const result = await h.resource.getFileInfoBatch({ trackIds: '123,456' });
  assert.equal(result.fileInfos[0].__ymsp, 1); assert.equal(result.fileInfos[1], other); assert.equal(result.fileInfos[2], error);
  assert.equal(result.metadata, 'keep'); assert.equal(h.original.fileInfos[0], first);
});
test('synthetic IDs and unapproved hosts never become playable', async () => {
  for (const [id, target] of [['600000001000000', url('600000001000000')], ['123', 'https://evil.invalid/tracks/123']]) {
    const h = harness({ tracks: [[id, target]], result: { fileInfo: nativeInfo(id) } });
    assert.equal(await h.resource.getFileInfo({ trackId: id }), h.original); assert.equal(h.calls.length, 0);
  }
});
test('two simultaneous requests share one audio download', async () => {
  const h = harness(); const results = await Promise.all([h.resource.getFileInfo({ trackId: '123' }), h.resource.getFileInfo({ trackId: '123' })]);
  assert.equal(h.calls.length, 1); assert.equal(results[0].downloadInfo.urls[0], results[1].downloadInfo.urls[0]);
});
test('a batch has one timeout budget, not one full timeout per track', async () => {
  const ids = ['123', '124', '125', '126', '127', '128'];
  const h = harness({ timeoutMs: 30, tracks: ids.map(id => [id, url(id)]), result: { downloadInfos: ids.map(nativeInfo) }, fetcher: (url, options) => new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(Error('timeout')), { once: true })) });
  const start = Date.now(); assert.equal(await h.resource.getFileInfoBatch({ trackIds: ids.join(',') }), h.original);
  assert.ok(Date.now() - start < 150); assert.equal(h.calls.length, 2);
});
test('a detached native source keeps its blob alive after a long pause', async () => {
  let timestamp = 1_000_000;
  const h = harness({ tracks: [['123', url('123')], ['124', url('124')]], clock: () => timestamp });
  const result = await h.resource.getFileInfo({ trackId: '123' });
  const nativeSource = { data: result.downloadInfo };
  h.runtime.retain(nativeSource);
  timestamp += 31 * 60 * 1000;
  await h.resource.getFileInfo({ trackId: '124' });
  assert.equal(h.revoked.length, 0); assert.equal(nativeSource.data.urls[0], result.downloadInfo.urls[0]);
});

for (const brand of ['iso5', 'iso6', 'dash']) test(`fragmented MP4 ${brand} with mp41 compatibility uses native AAC-MP4`, async () => {
  const h = harness({ fetcher: async target => {
    const bytes = Buffer.alloc(512); bytes.writeUInt32BE(28, 0); bytes.write('ftyp', 4); bytes.write(brand, 8); bytes.write('iso6mp41', 16);
    const response = new Response(bytes); Object.defineProperty(response, 'url', { value: target }); return response;
  } });
  const result = await h.resource.getFileInfo({ trackId: '123' });
  assert.equal(result.downloadInfo.codec, 'aac-mp4');
  assert.equal(h.runtime.audioInfo('123').mime, 'audio/mp4');
});
test('truncated MP4 brand declaration is rejected', async () => {
  const h = harness({ fetcher: async target => {
    const bytes = Buffer.alloc(512); bytes.writeUInt32BE(4096, 0); bytes.write('ftypiso5', 4);
    const response = new Response(bytes); Object.defineProperty(response, 'url', { value: target }); return response;
  } });
  assert.equal(await h.runtime.externalAudio('123'), null);
});
test('catalog playback retries after the official file-info request failed', async () => {
  let attempts = 0;
  const h = harness({fetcher: async target => {
    if (++attempts === 1) throw Error('timeout');
    const bytes = Buffer.alloc(512); bytes.write('ID3');
    const response = new Response(bytes);
    Object.defineProperty(response, 'url', { value: target });
    return response;
  }});
  assert.equal(await h.resource.getFileInfo({trackId:'123'}), h.original);
  assert.match(await h.runtime.externalAudio('123'), /^blob:/);
  assert.equal(attempts, 2);
});
test('catalog selection waits for a slot when both preload slots are occupied', async () => {
  const ids = ['123','124','125'];
  const h = harness({tracks: ids.map(id => [id, url(id)])});
  const urls = await Promise.all(ids.map(id => h.runtime.externalAudio(id)));
  assert.ok(urls.every(value => value?.startsWith('blob:')));
  assert.equal(h.calls.length, 3);
});
