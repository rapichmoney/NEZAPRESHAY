(function installExternalPlayer(installSearch) {
  'use strict';
  if (!/^music-application:\/\/desktop(?:\/|$)/.test(location.href) || window.__ymspExternalPlayerInstalled) return;
  window.__ymspExternalPlayerInstalled = true;
  const factories = new WeakSet(), providers = new WeakSet(), externalEntities = new WeakSet();
  let busy = false;
  function inspect(element) {
    const key = element && Object.keys(element).find(key => key.startsWith('__reactFiber'));
    let track, params, root, controller;
    for (let fiber = key && element[key], depth = 0; fiber && depth < 100; fiber = fiber.return, depth++) {
      track ||= fiber.memoizedProps?.track;
      params ||= fiber.memoizedProps?.playContextParams;
      for (let context = fiber.dependencies?.firstContext; context; context = context.next) {
        const value = context.memoizedValue;
        if (value?.sonataState && value?.playlist) root = value;
        if (value?.factory?.createEntity && value?.playbackController) controller ||= value;
      }
    }
    return { track, params, root, controller };
  }
  function prepare(entity) {
    const data = entity?.data;
    if (data?.type === 'music' && data.meta?.available === false && globalThis.__ymSongPatch?.hasTrack?.(data.meta.id)) {
      // Only the external entity copy is available; saved library and server responses stay intact.
      entity.entityData = { ...data, meta: { ...data.meta, available: true }, __ymspExternal: true };
      externalEntities.add(entity);
    } else if (data?.__ymspExternal) externalEntities.add(entity);
    return entity;
  }
  function patchProvider(provider) {
    if (!provider?.createMediaSource || providers.has(provider)) return;
    providers.add(provider);
    const single = provider.getMediaSource, batch = provider.getMediaSourceBatch;
    provider.getMediaSource = async function (request) {
      const entity = request.entity;
      if (!externalEntities.has(entity)) return Reflect.apply(single, this, arguments);
      const id = entity.data.meta.id;
      const url = await globalThis.__ymSongPatch.externalAudio(id, request.signal);
      if (!url) throw Error('НЕЗАПРЕЩАЙ: внешняя запись недоступна');
      const codec = globalThis.__ymSongPatch.audioInfo?.(id)?.codec || 'mp3';
      const source = this.createMediaSource({ downloadInfo: { trackId: id, codec, transport: 'raw', urls: [url], quality: 'hq', __ymsp: 1 }, trackId: id, quality: 'hq', codecs: [codec] });
      entity.mediaSourceData = source; entity.expectedQuality = 'hq';
      globalThis.__ymSongPatch.markExternal(id, url);
      return source;
    };
    if (typeof batch === 'function') provider.getMediaSourceBatch = async function (request) {
      const external = request.entities.filter(entity => externalEntities.has(entity));
      if (!external.length) return Reflect.apply(batch, this, arguments);
      const normal = request.entities.filter(entity => !externalEntities.has(entity));
      const result = normal.length ? await Reflect.apply(batch, this, [{ ...request, entities: normal }]) : [];
      for (const entity of external) {
        try { const source = await this.getMediaSource({ ...request, entity }); result.push(source.data); }
        catch { /* An unavailable preload must not break other entries in the native queue. */ }
      }
      return result;
    };
  }
  function connect(controller) {
    if (!controller) return null;
    const factory = controller.factory;
    if (!factories.has(factory)) {
      const create = factory.createEntity;
      factory.createEntity = function () { return prepare(Reflect.apply(create, this, arguments)); };
      factories.add(factory);
    }
    let playback;
    try { playback = controller.playbackController.getPlayback('MAIN'); } catch { return null; }
    if (!playback) return null;
    const media = playback.mediaController.currentMediaPlayer?.value;
    const registered = Object.values(playback.mediaController.mediaPlayersStore?.value || {});
    for (const item of [media, ...registered]) {
      for (const player of [item, item?.firstMediaPlayer, item?.secondMediaPlayer]) patchProvider(player?.mediaProvider?.getFileInfoProvider);
    }
    for (const pair of playback.state.queueState.entityList.value) prepare(pair.entity);
    return playback;
  }
  async function play(row) {
    if (busy) return;
    const { track, params, controller } = inspect(row);
    const playback = connect(controller);
    if (!playback || !track || !params?.entitiesData || !params.contextData) return;
    busy = true; row.setAttribute('aria-busy', 'true');
    try {
      const meta = { ...JSON.parse(JSON.stringify(track)), available: true };
      const entitiesData = params.entitiesData.map(data => String(data.meta.id).split(':')[0] === String(track.id)
        ? { type: 'music', meta, __ymspExternal: true } : data);
      const context = controller.factory.createContext({ data: params.contextData });
      await playback.playContext({ context, entitiesData, queueParams: params.queueParams, loadContextMeta: params.loadContextMeta });
    } catch { row.title = 'Не удалось загрузить внешнюю запись. Попробуй ещё раз.'; }
    finally { busy = false; row.removeAttribute('aria-busy'); }
  }
  function restoreCover(row, track) {
    const cover = row.querySelector('[data-test-id="PLAY_BUTTON_WITH_COVER"] > div');
    if (!cover || cover.querySelector('img')) return;
    const uri = track.coverUri || track.albums?.[0]?.coverUri;
    if (!uri) return;
    let url;
    try {
      url = new URL((uri.startsWith('https://') ? uri : 'https://' + uri).replace('%%', '100x100'));
      if (url.protocol !== 'https:' || !url.hostname.endsWith('.yandex.net') || url.username || url.password) return;
    } catch { return; }
    const image = document.createElement('img');
    image.dataset.ymspRestoredCover = ''; image.src = url.href; image.alt = track.title;
    image.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:4px;pointer-events:none';
    cover.style.position = 'relative'; cover.append(image);
  }
  function loadedLabel() {
    const label = document.createElement('span');
    label.setAttribute('aria-label','НЕЗАПРЕЩАЙ. Загружена версия без цензуры');
    label.innerHTML = '<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2 7v2m3-5v8m3-10v12m3-10v8m3-5v2"/></svg>Без цензуры';
    return label;
  }
  function barStatus(entity, fullscreen = false) {
    const title = document.querySelector(fullscreen
      ? '[data-test-id="FULLSCREEN_PLAYER_MODAL"] [class*="FullscreenPlayerDesktopContent_info"] [data-test-id="TRACK_TITLE"]'
      : '[data-test-id="PLAYERBAR_DESKTOP"] [data-test-id="TRACK_TITLE"]');
    const container = title?.closest(fullscreen ? '[class*="Meta_titleContainer"]' : '[class*="Meta_metaContainer"]');
    const mark = document.querySelector(fullscreen ? '[data-ymsp-fullscreen-mark]' : '[data-ymsp-track-mark]');
    const id = title?.href && new URL(title.href,location.href).searchParams.get('trackId');
    const meta = entity?.data?.meta;
    const url = entity?.mediaSourceData?.data?.urls?.[0];
    const source = url && globalThis.__ymSongPatch?.sourceInfo?.(meta?.id,url);
    if (!container || !id || !source || ![meta.id,meta.realId,source.id].some(value=>String(value).split(':')[0]===id)) {
      mark?.remove();
      return;
    }
    if (mark?.parentElement === container) return;
    mark?.remove();
    const label = loadedLabel();
    label.dataset[fullscreen ? 'ymspFullscreenMark' : 'ymspTrackMark'] = '';
    label.style.cssText = 'display:flex;align-items:center;gap:4px;font:inherit;font-size:12px;line-height:16px;font-weight:500;white-space:nowrap;color:inherit;opacity:.8;pointer-events:none';
    label.firstElementChild.style.cssText = 'width:14px;height:14px;flex:none';
    if (fullscreen) {
      label.style.marginInlineStart = '6px';
      label.style.flex = 'none';
    }
    container.append(label);
  }
  function waveStatus(title, entity) {
    const meta = entity?.data?.meta;
    const url = entity?.mediaSourceData?.data?.urls?.[0];
    const loaded = title && meta?.title && url && globalThis.__ymSongPatch?.sourceInfo?.(meta.id,url)
      && [...title.children].some(el => el.textContent.trim() === meta.title.trim());
    const mark = document.querySelector('[data-ymsp-wave]');
    if (mark && (!loaded || mark.parentElement !== title)) {
      mark.parentElement?.removeAttribute('data-ymsp-loaded');
      mark.remove();
    }
    if (!loaded || mark?.parentElement === title) return;
    if (!document.querySelector('style[data-ymsp-wave-style]')) {
      const style = document.createElement('style');
      style.dataset.ymspWaveStyle = '';
      style.textContent = `
        [data-test-id="VIBE_PLAYERBAR_TRACK_NAME"][data-ymsp-loaded]{padding-block-end:16px;animation:none}
        [data-ymsp-wave]{position:absolute;inset-inline:0;top:calc(50% + 5px);display:flex;align-items:center;justify-content:center;gap:4px;pointer-events:none;color:inherit;font-family:inherit;font-weight:500;font-size:12px;line-height:14px;white-space:nowrap}
        [data-ymsp-wave] svg{width:14px;height:14px}
      `;
      document.head.append(style);
    }
    const label = loadedLabel();
    label.dataset.ymspWave = '';
    title.dataset.ymspLoaded = '';
    title.append(label);
  }
  function refresh() {
    const patch = globalThis.__ymSongPatch;
    if (!patch?.externalAudio || !patch?.hasTrack) return;
    const info = inspect(document.querySelector('[data-test-id="VIBE_PLAYERBAR_TRACK_NAME"]') || document.querySelector('[data-test-id="PLAYERBAR_DESKTOP"] button'));
    const playback = connect(info.controller);
    const current = playback?.state.queueState.currentEntity.value?.entity;
    barStatus(current);
    barStatus(current, true);
    waveStatus(document.querySelector('[data-test-id="VIBE_PLAYERBAR_TRACK_NAME"]'), current);
    const external = !!current && externalEntities.has(current) && !current.data.__ymspCatalogAvailable;
    for (const button of document.querySelectorAll('[data-test-id="PLAYERBAR_DESKTOP"] [data-test-id="LIKE_BUTTON"], [data-test-id="PLAYERBAR_DESKTOP"] [data-test-id="DISLIKE_BUTTON"]')) {
      if (external) {
        if (!button.hasAttribute('data-ymsp-disabled-like')) button.dataset.ymspDisabledLike = String(button.disabled);
        button.disabled = true; button.title = 'Для внешней записи недоступно';
      } else if (button.hasAttribute('data-ymsp-disabled-like')) {
        button.disabled = button.dataset.ymspDisabledLike === 'true'; button.removeAttribute('title'); delete button.dataset.ymspDisabledLike;
      }
    }
    for (const row of document.querySelectorAll('[data-test-id="TRACK_PLAYLIST"]')) {
      const { track } = inspect(row);
      const container = row.querySelector('[class*="Meta_titleContainer"]');
      if (!container) continue;
      const existing = container.querySelector('[data-ymsp-external-mark]');
      if (!track || track.isAvailable !== false) { existing?.remove(); continue; }
      restoreCover(row, track);
      if (!patch.hasTrack(track.id)) { existing?.remove(); continue; }
      row.style.cursor = 'pointer';
      for (const element of [row, ...row.querySelectorAll('[class*="_disabled__"]')]) {
        for (const name of [...element.classList]) if (name.includes('_disabled__')) element.classList.remove(name);
      }
      for (const button of row.querySelectorAll('button[data-test-id="PLAY_BUTTON"]')) button.disabled = false;
      if (existing) continue;
      const mark = document.createElement('span'); mark.dataset.ymspExternalMark = '';
      mark.textContent = 'НЕЗАПРЕЩАЙ'; mark.title = 'Внешняя запись в штатном плеере';
      mark.style.cssText = 'display:inline-flex;flex:none;margin-inline:6px;padding:1px 4px;border:1px solid currentColor;border-radius:3px;font-size:9px;line-height:12px;color:#a6a6ab;cursor:pointer';
      container.append(mark);
    }
    if (external) {
      const mark = document.querySelector('[data-ymsp-track-mark]');
      if (mark) mark.title = 'НЕЗАПРЕЩАЙ · Внешняя запись';
    }
  }
  function start() {
    Object.defineProperty(globalThis, '__ymspPlaybackSource', { configurable: true, value: () => {
      const info = inspect(document.querySelector('[data-test-id="VIBE_PLAYERBAR_TRACK_NAME"]') || document.querySelector('[data-test-id="PLAYERBAR_DESKTOP"] button'));
      const playback = connect(info.controller);
      const entity = playback?.state.queueState.currentEntity.value?.entity;
      const source = globalThis.__ymSongPatch?.sourceInfo?.(entity?.data?.meta?.id, entity?.mediaSourceData?.data?.urls?.[0]);
      if (source) return source;
      const data = entity?.mediaSourceData?.data;
      return globalThis.__ymSongPatch?.hasTrack?.(entity?.data?.meta?.id) && (!data || data.__ymsp === 1) ? { pending: true } : null;
    } });
    document.addEventListener('click', event => {
      const control = event.target.closest('button');
      if (control?.hasAttribute('data-ymsp-disabled-like')) { event.preventDefault(); event.stopImmediatePropagation(); return; }
      const row = event.target.closest('[data-test-id="TRACK_PLAYLIST"]');
      if (!row || (control && control.dataset.testId !== 'PLAY_BUTTON')) return;
      if (event.target.closest('a') && !event.target.closest('[data-test-id="TRACK_TITLE"]')) return;
      const { track } = inspect(row), patch = globalThis.__ymSongPatch;
      if (track?.isAvailable === false && patch?.hasTrack?.(track.id) && patch?.externalAudio) {
        event.preventDefault(); event.stopImmediatePropagation(); play(row);
      }
    }, true);
    setInterval(refresh, 750); refresh();
    installSearch?.({inspect,connect});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
})
