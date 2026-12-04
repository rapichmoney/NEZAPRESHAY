(function installLikedFilter() {
  'use strict';
  if (!/^music-application:\/\/desktop(?:\/|$)/.test(location.href) || window.__ymspLikedFilterInstalled) return;
  window.__ymspLikedFilterInstalled = true;
  let active = null;
  let loading = null, request = 0;
  const metadata = new Map();
  const boundLists = new WeakSet();
  // Use native playlist models and metadata requests without editing saved playlists.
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
    if (!playlist?.isFavouritePlaylist || !root || typeof playlist.setItems !== 'function') return null;
    return { playlist, root };
  }
  function apply(current, items) {
    current.playlist.setItems(JSON.parse(JSON.stringify(items)));
    current.root.sonataState.setUnloadedEntitiesData(current.playlist.playbackEntitiesData);
    const scroller = document.querySelector('[data-test-id="PLAYLIST_PAGE"] [data-virtuoso-scroller]');
    scroller?.scrollTo({ top: 0 });
  }
  function disable(restore = true) {
    request++; loading = null;
    if (!active) return;
    const previous = active; active = null;
    if (restore) {
      try { if (previous.playlist.uuid === previous.uuid) apply(previous, previous.playlist.initialItems); } catch { /* The route may already have disposed its model. */ }
    }
  }
  async function toggle(mode) {
    if (active?.mode === mode) disable();
    else {
      const current = model(), patch = globalThis.__ymSongPatch;
      if (!current || !patch?.hasTrack) return;
      const token = ++request, uuid = current.playlist.uuid;
      let items = current.playlist.initialItems.filter(item => patch.hasTrack(item.id));
      if (mode === 'removed') {
        const resource = current.playlist.$treenode?.root?.environment?.tracksResource;
        if (!resource?.getTracksMeta) return;
        loading = mode; refresh();
        try {
          const missing = items.filter(item => !metadata.has(item.id));
          for (let offset = 0; offset < missing.length; offset += 50) {
            const batch = missing.slice(offset, offset + 50);
            const tracks = await resource.getTracksMeta({ trackIds: batch.map(item => item.albumId ? item.id + ':' + item.albumId : item.id), withProgress: false });
            if (token !== request || current.playlist.uuid !== uuid || model()?.playlist !== current.playlist) return;
            for (const track of tracks) metadata.set(String(track.id), track);
          }
          items = items.filter(item => metadata.get(item.id)?.available === false);
        } catch { loading = null; refresh(); return; }
      }
      if (token !== request) return;
      loading = null;
      current.playlist.filters.setActiveFilter('all');
      current.playlist.search.setText('');
      apply(current, items);
      active = { ...current, uuid, mode };
    }
    refresh();
  }
  function refresh() {
    const current = model();
    if (!current) {
      disable();
      document.querySelectorAll('[data-ymsp-liked-filter-item]').forEach(item => item.remove());
      return;
    }
    if (active && (active.playlist !== current.playlist || active.uuid !== current.playlist.uuid)) disable(false);
    for (const list of document.querySelectorAll('[role="tablist"][class*="PlaylistFilters_"]')) {
      const sample = list.querySelector('[role="tab"]');
      if (!sample || !sample.className.includes('PlaylistFilter_')) continue;
      if (!boundLists.has(list)) {
        list.addEventListener('click', event => {
          if (event.target.closest('[role="tab"]')) { disable(); refresh(); }
        }, true);
        boundLists.add(list);
      }
      for (const [mode, label] of [['catalog', 'UNCENSORED'], ['removed', 'Удалённые']]) {
      let button = list.querySelector('[data-ymsp-liked-filter="' + mode + '"]');
      if (!button) {
        const item = document.createElement('li');
        item.dataset.ymspLikedFilterItem = '';
        item.className = sample.parentElement.className;
        button = document.createElement('button');
        button.type = 'button'; button.dataset.ymspLikedFilter = mode;
        button.title = mode === 'removed' ? 'Недоступные в Яндексе понравившиеся треки с внешней записью' : 'Только понравившиеся треки из каталога UNCENSORED';
        button.addEventListener('click', () => toggle(mode));
        const after = mode === 'catalog' ? sample.parentElement : list.querySelector('[data-ymsp-liked-filter="catalog"]').parentElement;
        item.append(button); after.after(item);
      }
      const neutral = list.querySelector('[role="tab"][aria-selected="false"]') || sample;
      button.className = neutral.className.split(' ').filter(name => !name.includes('_selected__')).join(' ');
      button.textContent = label + (loading === mode ? '…' : '');
      button.disabled = !!loading;
      button.style.cssText = 'flex-shrink:0;white-space:nowrap;border:2px solid ' + (active?.mode === mode ? '#ffdb00' : 'transparent');
      button.setAttribute('aria-pressed', String(active?.mode === mode));
      }
      if (active) {
        // Keep the native filter's data intact; only its selected appearance is suspended.
        for (const tab of list.querySelectorAll('[role="tab"]')) {
          tab.dataset.ymspWasSelected ||= tab.getAttribute('aria-selected') || 'false';
          tab.style.setProperty('border-color', 'transparent');
        }
      } else {
        for (const tab of list.querySelectorAll('[data-ymsp-was-selected]')) {
          tab.style.removeProperty('border-color'); delete tab.dataset.ymspWasSelected;
        }
      }
    }
  }
  function start() {
    refresh(); setInterval(refresh, 750);
    document.addEventListener('input', event => {
      if (active && event.target.matches('[data-test-id="SEARCH_PLAYLIST_INPUT"]')) disable();
    }, true);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
})
