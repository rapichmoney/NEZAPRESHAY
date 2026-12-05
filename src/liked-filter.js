(function installLikedFilter() {
  'use strict';
  if (!/^music-application:\/\/desktop(?:\/|$)/.test(location.href) || window.__ymspLikedFilterInstalled) return;
  window.__ymspLikedFilterInstalled = true;
  const library = globalThis.__ymspRemovedLibrary;
  const boundLists = new WeakSet();
  let active = null, loading = null, request = 0, pending = null, progress = null, error = '';
  function model() {
    const element = document.querySelector('[data-test-id="PLAYLIST_PAGE"]');
    const key = element && Object.keys(element).find(key => key.startsWith('__reactFiber'));
    let playlist, root;
    for (let fiber = key && element[key], depth = 0; fiber && depth < 100; fiber = fiber.return, depth++) {
      const candidate = fiber.memoizedProps?.playlist;
      if (candidate?.initialItems && candidate?.filters) playlist = candidate;
      for (let context = fiber.dependencies?.firstContext; context; context = context.next) {
        if (context.memoizedValue?.playlist?.initialItems && context.memoizedValue?.sonataState) root = context.memoizedValue;
      }
    }
    playlist ||= root?.playlist;
    return playlist?.isFavouritePlaylist && root && typeof playlist.setItems === 'function' ? { playlist, root } : null;
  }
  function rowId(row) {
    const title = row.querySelector('[data-test-id="TRACK_TITLE"]');
    if (title?.href) return new URL(title.href).searchParams.get('trackId');
    const key = Object.keys(row).find(key => key.startsWith('__reactFiber'));
    for (let fiber = key && row[key], depth = 0; fiber && depth < 12; fiber = fiber.return, depth++) {
      if (fiber.memoizedProps?.track?.id) return String(fiber.memoizedProps.track.id);
    }
    return null;
  }
  function apply(current, items) {
    current.playlist.setItems(JSON.parse(JSON.stringify(items)));
    current.root.sonataState.setUnloadedEntitiesData(current.playlist.playbackEntitiesData);
    document.querySelector('[data-test-id="PLAYLIST_PAGE"] [data-virtuoso-scroller]')?.scrollTo({ top: 0 });
  }
  function restoreSearch() {
    document.querySelectorAll('[data-ymsp-removed-search]').forEach(element => element.remove());
    for (const element of document.querySelectorAll('[data-ymsp-hidden-search]')) {
      element.style.display = element.dataset.ymspHiddenSearch; delete element.dataset.ymspHiddenSearch;
    }
  }
  function disable(restore = true) {
    request++; pending?.abort(); pending = null; loading = null; progress = null; error = '';
    restoreSearch();
    const previous = active; active = null;
    if (previous && restore) {
      try { if (previous.playlist.uuid === previous.uuid) apply(previous, previous.playlist.initialItems); } catch {}
    }
  }
  function globalItems(result, query = '') {
    const text = query.trim().toLocaleLowerCase('ru-RU');
    return result.tracks.filter(({ track }) => !text || (track.title + ' ' + (track.artists || []).map(artist => artist.name).join(' ')).toLocaleLowerCase('ru-RU').includes(text))
      .map(({ track }, index) => ({ id: String(track.id), albumId: track.albums?.[0]?.id || null, key: 'ymsp-global-' + track.id + '-' + index, data: null, loadingState: 'IDLE' }));
  }
  async function toggle(mode, retry = false) {
    if (active?.mode === mode && !retry) { disable(); refresh(); return; }
    const current = model(), patch = globalThis.__ymSongPatch;
    if (!current || !patch?.hasTrack) return;
    const token = ++request, uuid = current.playlist.uuid;
    pending?.abort(); pending = new AbortController(); error = '';
    let result, items;
    if (mode === 'removed') {
      const resource = current.playlist.$treenode?.root?.environment?.tracksResource;
      if (!resource?.getTracksMeta || !patch.catalogIds || !library) return;
      loading = mode; progress = null; refresh();
      try {
        result = await library.scan({ resource, catalogIds: patch.catalogIds(), likedItems: current.playlist.initialItems,
          signal: pending.signal, progress: value => { if (token === request) { progress = value; refresh(); } } });
        if (token !== request || current.playlist.uuid !== uuid || model()?.playlist !== current.playlist) return;
        for (const [alias, canonical] of result.aliases) patch.registerAlias(alias, canonical);
        items = globalItems(result);
      } catch {
        if (token === request) { loading = null; error = 'Не удалось проверить список. Нажми «Удалённые» ещё раз.'; refresh(); }
        return;
      }
    } else items = current.playlist.initialItems.filter(item => patch.hasTrack(item.id));
    if (token !== request) return;
    loading = null; pending = null; progress = null; restoreSearch();
    current.playlist.filters.setActiveFilter('all'); current.playlist.search.setText('');
    apply(current, items);
    active = { ...current, uuid, mode, result, query: '', liked: new Set(result?.tracks.filter(item => item.liked).map(item => String(item.track.id)) || []) };
    refresh();
  }
  function syncSearch() {
    if (active?.mode !== 'removed') return;
    const original = document.querySelector('[data-test-id="SEARCH_PLAYLIST_INPUT"]');
    if (!original || original.parentElement.querySelector('[data-ymsp-removed-search]')) return;
    const input = original.cloneNode(false);
    input.removeAttribute('data-test-id'); input.removeAttribute('id'); input.dataset.ymspRemovedSearch = '';
    input.spellcheck = false;
    input.placeholder = 'Поиск по удалённым трекам'; input.setAttribute('aria-label', input.placeholder); input.value = active.query;
    original.dataset.ymspHiddenSearch = original.style.display; original.style.display = 'none';
    input.addEventListener('input', () => {
      if (active?.mode !== 'removed') return;
      active.query = input.value; apply(active, globalItems(active.result, active.query));
    });
    original.after(input);
  }
  function syncRows() {
    const global = active?.mode === 'removed';
    for (const row of document.querySelectorAll('[data-test-id="TRACK_PLAYLIST"]')) {
      const container = row.querySelector('[class*="Meta_titleContainer"]');
      if (!container) continue;
      const id = rowId(row), liked = global && active.liked.has(id);
      const missing = global && !globalThis.__ymSongPatch.hasTrack(id);
      let mark = container.querySelector('[data-ymsp-library-mark]');
      const label = [liked ? 'Мне нравится' : '', missing ? 'Нет внешней записи' : ''].filter(Boolean).join(' · ');
      if (!label) mark?.remove();
      else {
        if (!mark) { mark = document.createElement('span'); mark.dataset.ymspLibraryMark = ''; container.append(mark); }
        mark.textContent = label;
        mark.style.cssText = 'flex:none;margin-inline:6px;color:#a6a6ab;font-size:11px;line-height:16px;white-space:nowrap';
      }
      for (const button of row.querySelectorAll('[data-test-id="LIKE_BUTTON"]')) {
        if (global) {
          if (!button.hasAttribute('data-ymsp-global-like')) {
            button.dataset.ymspGlobalLike = String(button.disabled);
            button.dataset.ymspGlobalPressed = button.getAttribute('aria-pressed') || 'false';
          }
          button.disabled = true; button.setAttribute('aria-pressed', String(liked));
        } else if (button.hasAttribute('data-ymsp-global-like')) {
          button.disabled = button.dataset.ymspGlobalLike === 'true'; button.setAttribute('aria-pressed', button.dataset.ymspGlobalPressed);
          delete button.dataset.ymspGlobalLike; delete button.dataset.ymspGlobalPressed;
        }
      }
    }
  }
  function summary(list) {
    if (!list.closest('[data-test-id="PLAYLIST_PAGE"]')) return;
    let host = document.querySelector('[data-ymsp-global-summary]');
    const visible = !!loading || active?.mode === 'removed' || !!error;
    if (!visible) { host?.remove(); return; }
    if (!host) {
      host = document.createElement('div'); host.dataset.ymspGlobalSummary = '';
      host.style.cssText = 'margin:0 24px;padding:10px 0 0;font:inherit;font-size:12px;line-height:18px;color:#99999f';
      host.setAttribute('role', 'status');
      (list.closest('[class*="PlaylistPageFilters_staticFilters__"]') || list.parentElement).after(host);
    }
    if (error) { delete host.dataset.resultKey; host.textContent = error; }
    else if (loading) { delete host.dataset.resultKey; host.textContent = progress ? 'Проверено ' + progress.checked + ' из ' + progress.total + ' записей' : 'Проверяем доступность записей…'; }
    else {
      const result = active.result;
      const key = JSON.stringify([result.tracks.length, result.tracks.filter(item => item.liked).length, result.failed, active.query]);
      if (host.dataset.resultKey === key) return;
      host.dataset.resultKey = key;
      host.textContent = 'Недоступно: ' + result.tracks.length + ' · В «Мне нравится»: ' + result.tracks.filter(item => item.liked).length;
      if (active.query.trim()) host.append(' · Найдено: ' + globalItems(result, active.query).length);
      if (result.failed) {
        host.append(' · Не проверено: ' + result.failed + ' ');
        const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = 'Повторить';
        retry.style.cssText = 'border:0;background:transparent;color:inherit;font:inherit;text-decoration:underline;cursor:pointer';
        retry.addEventListener('click', () => toggle('removed', true)); host.append(retry);
      }
    }
  }
  function refresh() {
    const current = model();
    if (!current) {
      disable(); document.querySelectorAll('[data-ymsp-liked-filter-item],[data-ymsp-global-summary]').forEach(item => item.remove()); return;
    }
    if (active && (active.playlist !== current.playlist || active.uuid !== current.playlist.uuid)) disable(false);
    for (const list of document.querySelectorAll('[role="tablist"][class*="PlaylistFilters_"]')) {
      const sample = list.querySelector('[role="tab"]');
      if (!sample || !sample.className.includes('PlaylistFilter_')) continue;
      if (!boundLists.has(list)) {
        list.addEventListener('click', event => { if (event.target.closest('[role="tab"]')) { disable(); refresh(); } }, true);
        boundLists.add(list);
      }
      for (const [mode, label] of [['catalog', 'НЕЗАПРЕЩАЙ'], ['removed', 'Удалённые']]) {
        let button = list.querySelector('[data-ymsp-liked-filter="' + mode + '"]');
        if (!button) {
          const item = document.createElement('li'); item.dataset.ymspLikedFilterItem = ''; item.className = sample.parentElement.className;
          button = document.createElement('button'); button.type = 'button'; button.dataset.ymspLikedFilter = mode;
          button.title = mode === 'removed' ? 'Общий список недоступных записей из каталога и «Мне нравится»' : 'Понравившиеся треки из каталога НЕЗАПРЕЩАЙ';
          button.addEventListener('click', () => toggle(mode));
          const after = mode === 'catalog' ? sample.parentElement : list.querySelector('[data-ymsp-liked-filter="catalog"]').parentElement;
          item.append(button); after.after(item);
        }
        const neutral = list.querySelector('[role="tab"][aria-selected="false"]') || sample;
        button.className = neutral.className.split(' ').filter(name => !name.includes('_selected__')).join(' ');
        button.textContent = label + (loading === mode ? '…' : ''); button.disabled = !!loading;
        button.style.cssText = 'flex-shrink:0;white-space:nowrap;border:2px solid ' + (active?.mode === mode ? '#ffdb00' : 'transparent');
        button.setAttribute('aria-pressed', String(active?.mode === mode));
      }
      for (const tab of list.querySelectorAll('[role="tab"]')) {
        if (active) tab.style.setProperty('border-color', 'transparent'); else tab.style.removeProperty('border-color');
      }
      summary(list);
    }
    syncSearch(); syncRows();
  }
  function start() {
    setInterval(refresh, 750); refresh();
    document.addEventListener('click', event => {
      if (event.target.closest('[data-ymsp-global-like]')) { event.preventDefault(); event.stopImmediatePropagation(); }
      if (active?.mode === 'removed' && event.target.closest('[data-test-id="SEARCH_PLAYLIST_INPUT_RESET_BUTTON"]')) {
        event.preventDefault(); event.stopImmediatePropagation(); active.query = '';
        const input = document.querySelector('[data-ymsp-removed-search]'); if (input) input.value = '';
        apply(active, globalItems(active.result));
      }
    }, true);
    document.addEventListener('input', event => {
      if (active && event.target.matches('[data-test-id="SEARCH_PLAYLIST_INPUT"]')) disable();
    }, true);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
})
