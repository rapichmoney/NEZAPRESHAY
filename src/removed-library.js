(function createRemovedLibrary() {
  'use strict';
  const cache = new Map();
  const idOf = value => /^(\d{1,20})(?::\d{1,20})?$/.exec(String(value ?? ''))?.[1] || '';
  async function scan({ resource, catalogIds, likedItems, signal, progress, includeAvailable = false }) {
    const liked = new Set(likedItems.map(item => idOf(item.id)).filter(Boolean));
    const requested = new Map(catalogIds.map(id => [idOf(id), { id: idOf(id) }]));
    for (const item of likedItems) {
      const id = idOf(item.id); if (requested.has(id)) requested.set(id, { id, albumId: item.albumId });
    }
    requested.delete('');
    const items = [...requested.values()], failures = new Set(), aliases = [];
    const cancelled = () => { if (signal?.aborted) throw Error('cancelled'); };
    let checked = 0;
    for (let offset = 0; offset < items.length; offset += 50) {
      cancelled();
      const batch = items.slice(offset, offset + 50);
      const missing = batch.filter(item => !cache.has(item.id) || Date.now() - cache.get(item.id).at > 10 * 60 * 1000);
      if (missing.length) {
        try {
          const response = await resource.getTracksMeta({ trackIds: missing.map(item => item.albumId ? item.id + ':' + item.albumId : item.id), withProgress: false }, { signal });
          cancelled();
          if (!Array.isArray(response)) throw Error('metadata');
          const byId = new Map();
          for (const track of response) {
            if (idOf(track?.id)) byId.set(idOf(track.id), track);
            if (idOf(track?.realId)) byId.set(idOf(track.realId), track);
          }
          for (let index = 0; index < missing.length; index++) {
            const track = byId.get(missing[index].id);
            if (!track || !idOf(track.id) || typeof track.available !== 'boolean') { failures.add(missing[index].id); continue; }
            cache.set(missing[index].id, { track, at: Date.now() });
          }
        } catch (error) {
          cancelled();
          for (const item of missing) failures.add(item.id);
        }
      }
      checked += batch.length;
      progress?.({ checked, total: items.length, failed: failures.size });
    }
    cancelled();
    const result = new Map();
    for (const item of items) {
      if (failures.has(item.id)) continue;
      const track = cache.get(item.id)?.track;
      if (!track) continue;
      const id = idOf(track.id), realId = idOf(track.realId);
      if (id !== item.id) aliases.push([id, item.id]);
      if (realId && realId !== item.id) aliases.push([realId, item.id]);
      if (!includeAvailable && track.available !== false) continue;
      const existing = result.get(id);
      result.set(id, { track, liked: !!existing?.liked || liked.has(item.id) || liked.has(id) || liked.has(realId) });
    }
    return { tracks: [...result.values()], aliases, checked, total: items.length, failed: failures.size };
  }
  function playable(result, patch) {
    for (const [alias,id] of result.aliases) patch.registerAlias(alias,id);
    return {...result, tracks:result.tracks.filter(({track}) => patch.hasTrack(track.id))};
  }
  function search(rows, query) {
    const normalize = value => String(value).toLowerCase().replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
    const words = normalize(query).split(' ');
    return rows.filter(({track}) => {
      const text = normalize([track.title,track.version,...(track.artists||[]).map(a=>a.name)].join(' '));
      return words.every(word => text.includes(word));
    });
  }
  return Object.freeze({ scan, search, playable });
})
