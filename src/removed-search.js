(function installRemovedSearch(api) {
  'use strict';
  const { inspect, connect } = api;
  const patch = globalThis.__ymSongPatch, library = globalThis.__ymspRemovedLibrary;
  if (!patch || !library || window.__nzSearch) return;
  window.__nzSearch = true;
  let view, pending, playing = null;
  const make = (tag, text, css) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (css) node.style.cssText = css;
    return node;
  };
  function close() {
    if (!view) return;
    playing?.abort();
    view.abort.abort();
    view.panel.remove();
    view.page.removeAttribute('data-nz-open');
    view.tab.setAttribute('aria-pressed','false');
    document.documentElement.removeAttribute('data-nz-active');
    view = null;
  }
  async function play(button, track, tracks) {
    if (button.hasAttribute("aria-busy")) return;
    playing?.abort();
    const selection = playing = new AbortController();
    const status = button.lastChild;
    status.dataset.duration ??= status.textContent;
    status.textContent = 'Загрузка…';
    button.setAttribute('aria-busy','true');
    try {
      const url = await patch.externalAudio(track.id, selection.signal);
      if (selection.signal.aborted || !button.isConnected) return;
      if (!url) throw Error('audio');
      const {controller} = inspect(document.querySelector('[data-test-id="PLAYERBAR_DESKTOP"] button'));
      const playback = connect(controller);
      const queue = tracks.filter(t => patch.hasTrack(t.id));
      const entitiesData = queue.map(t => {
        const meta = {...JSON.parse(JSON.stringify(t)), available:true};
        delete meta.error;
        return {type:'music', meta, __ymspExternal:true, __ymspCatalogAvailable:!!t.available};
      });
      const context = controller.factory.createContext({data:{type:'various',meta:{id:String(track.id)},from:'desktop-search-search-default',overrideContextType:'search'}});
      await playback.playContext({context,entitiesData,queueParams:{index:queue.indexOf(track)},loadContextMeta:false});
    } catch {
      if (!selection.signal.aborted) status.textContent = 'Не удалось загрузить. Повторить';
    } finally {
      if (playing === selection) playing = null;
      if (status.textContent === 'Загрузка…') status.textContent = status.dataset.duration;
      button.removeAttribute('aria-busy');
    }
  }
  function draw(v) {
    const query = v.input.value;
    if (!v.data || query === v.query) return;
    v.query = query;
    const matches = library.search(v.data.tracks,query);
    const tracks = matches.map(item => item.track);
    const fragment = document.createDocumentFragment();
    const status = matches.length ? 'Найдено треков · ' + matches.length : 'Совпадений нет';
    fragment.append(make('p',status + (v.data.failed ? ' · Не проверено ' + v.data.failed : ''),'color:#aaa;margin:12px 0;font-size:14px'));
    function makeRow({track,liked}) {
      const row = make('button',null,'display:flex;width:100%;height:56px;align-items:center;gap:12px;background:transparent;border:0;border-radius:6px;color:inherit;text-align:left;font:inherit;padding:8px;cursor:pointer');
      row.type = 'button';
      const cover = make('span','▷','display:grid;place-items:center;flex:none;width:40px;height:40px;background:#282828;border-radius:4px;overflow:hidden');
      const uri = track.coverUri || track.albums?.[0]?.coverUri;
      if (uri && /^(https:\/\/)?[a-z0-9.-]+\.yandex\.net\//i.test(uri)) {
        const img = make('img'); img.alt=''; img.width=img.height=40; img.loading='lazy';
        img.src = ('https://' + uri.replace(/^https:\/\//,'')).replace('%%','100x100');
        img.onerror = () => cover.textContent = '▷';
        cover.replaceChildren(img);
      }
      const text = make('span',null,'flex:1;min-width:0;font-size:14px');
      const line = 'display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      text.append(make('strong',track.title,line),make('span',track.artists?.map(a=>a.name).join(', '),line+'color:#aaa'));
      row.append(cover,text);
      if (liked) row.append(make('span','В «Мне нравится»','color:#aaa;font-size:12px'));
      const seconds = Math.floor(track.durationMs/1000);
      row.append(make('span','Без цензуры','font-size:11px;color:#aaa;white-space:nowrap'),make('span',seconds?Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'):'','color:#aaa;font-size:14px'));
      row.onclick = () => play(row,track,tracks);
      return row;
    }
    v.panel.replaceChildren(fragment);
    v.panel.scrollTop = 0;
    // Keep only visible rows and a buffer mounted, even for the full catalog.
    const list = make('div',null,'height:' + matches.length * 56 + 'px;position:relative');
    v.panel.append(list);
    let first = -1, last = -1;
    const render = () => {
      const start = Math.max(0, Math.floor(v.panel.scrollTop / 56) - 10);
      const end = Math.min(matches.length, start + Math.ceil(v.panel.clientHeight / 56) + 22);
      if (first === start && last === end) return;
      first = start; last = end;
      for (const row of [...list.children]) {
        const i = Number(row.dataset.index);
        if (i < start || i >= end) row.remove();
      }
      for (let i=start;i<end;i++) {
        if (list.children[i-start]?.dataset.index === String(i)) continue;
        const row = makeRow(matches[i]);
        row.dataset.index = String(i);
        row.style.position = 'absolute';
        row.style.top = i * 56 + 'px';
        list.insertBefore(row,list.children[i-start] || null);
      }
    };
    v.render = render;
    v.panel.onscroll = render;
    render();
  }
  async function open(page,input,tab) {
    const mode = tab.dataset.nzTab;
    if (view?.mode === mode) return close();
    if (view) close();
    const panel = make('section',null,'position:absolute;inset:var(--nz-top) 0 0;overflow:auto;padding:0 24px 12px;z-index:2');
    panel.dataset.nzResults = '';
    panel.setAttribute('aria-label',tab.title);
    const v = view = {page,input,panel,tab,mode,abort:new AbortController()};
    page.setAttribute('data-nz-open','');
    tab.setAttribute('aria-pressed','true');
    document.documentElement.dataset.nzActive = mode;
    page.append(panel);
    position(v);
    try {
      const {root} = inspect(input);
      const resource = root.playlist.$treenode.root.environment.tracksResource;
      const likedItems = Array.from(root.library?.tracks?.items || []).filter(([,value])=>value==='1').map(([id])=>({id}));
      const result = await library.scan({resource,catalogIds:patch.catalogIds(),likedItems,includeAvailable:mode === 'catalog',signal:v.abort.signal,
        progress:({checked,total})=>{panel.textContent='Проверено '+checked+' из '+total;}});
      if (v !== view) return;
      v.data = library.playable(result, patch);
      draw(v);
    } catch { panel.textContent = 'Не удалось проверить треки. Откройте вкладку ещё раз.'; }
  }
  function position(v) {
    const header = v.page.querySelector('[data-test-id="SEARCH_PAGE_HEADER_CONTAINER"]');
    if (header) v.panel.style.setProperty('--nz-top',header.getBoundingClientRect().bottom-v.page.getBoundingClientRect().top+'px');
  }
  const searchSelector = '[data-test-id="NAVBAR_NAVIGATION_ITEM_SEARCH"]';
  const pageSelector = '[data-test-id="SEARCH_PAGE"]';
  function mountMenu() {
    const scroll = document.querySelector('[data-test-id="NAVBAR"] [class*="NavbarDesktop_scrollableContainer__"]');
    if (!scroll) return null;
    const existing = scroll.parentElement.querySelector('[data-nz-menu]');
    if (existing) return existing;
    const menu = make('div');
    menu.dataset.nzMenu = '';
    for (const [mode,label,path] of [
      ['catalog','НЕЗАПРЕЩАЙ','M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4'],
      ['removed','Удалённые','M3 4h18v5H3z M5 9v11h14V9 M10 13h4']
    ]) {
      const button = make('button');
      button.type = 'button';
      button.dataset.nzTab = mode;
      button.title = label;
      button.setAttribute('aria-label',label);
      button.setAttribute('aria-pressed','false');
      button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>';
      button.append(make('span',label));
      button.onclick = () => {
        if (!document.querySelector(pageSelector)) document.querySelector(searchSelector)?.click();
        pending = {mode,expires:Date.now()+10000};
        refresh();
      };
      menu.append(button);
    }
    scroll.after(menu);
    return menu;
  }
  function refresh() {
    const menu = mountMenu();
    const page = document.querySelector(pageSelector);
    const input = page?.querySelector('[data-test-id="SEARCH_PAGE_SEARCH_INPUT"]');
    const header = page?.querySelector('[data-test-id="SEARCH_PAGE_HEADER_CONTAINER"]');
    if (view && (view.page !== page || !input || !header || !view.panel.isConnected || !menu)) close();
    if (pending && Date.now()>pending.expires) pending = null;
    if (!menu || !input || !header) return;
    if (pending) {
      const tab = menu.querySelector('[data-nz-tab="'+pending.mode+'"]');
      pending = null;
      open(page,input,tab);
    }
    if (view) {
      view.input = input;
      view.tab = menu.querySelector('[data-nz-tab="'+view.mode+'"]');
      if (view.tab.getAttribute('aria-pressed') !== 'true') view.tab.setAttribute('aria-pressed','true');
      position(view);
      draw(view);
      view.render?.();
    }
  }
  const style = make('style',`
    [data-nz-menu]{width:100%;flex:none;padding:4px 0 8px;overflow:hidden}
    [data-nz-menu] button{display:flex;align-items:center;width:100%;gap:12px;padding:0 12px;height:48px;background:none;border:0;color:#929292;font:inherit;font-weight:600;font-size:14px;cursor:pointer}
    [data-nz-menu] svg{width:24px;height:24px;flex:none}
    [class*="Navbar_root_collapsed__"] [data-nz-menu] button{justify-content:center}
    [class*="Navbar_root_collapsed__"] [data-nz-menu] span{display:none}
    [data-nz-menu] button:hover{color:#fff}
    [data-nz-menu] button[aria-pressed=true]{color:#fff}
    [data-nz-menu] button[aria-pressed=true] svg{color:#ffdb4d}
    [data-nz-active] [data-test-id="NAVBAR_NAVIGATION_ITEM_SEARCH"]:not(:hover){opacity:.55}
    [data-nz-open]{position:relative!important}
    [data-nz-open] [data-test-id="SEARCH_PAGE_HEADER_CONTAINER"] [data-test-id="CAROUSEL_WITH_ARROWS"]{display:none!important}
    [data-nz-open] > [class*="SearchPage_content"]{visibility:hidden!important}
    [data-nz-results] button:enabled:hover{background:#ffffff12!important}
  `);
  document.head.append(style);
  document.addEventListener('click',e=>{
    if (e.target.closest('[data-nz-menu]')) return;
    if (e.target.closest('[data-test-id="NAVBAR"] a,[data-test-id="NAVBAR"] [role="link"],[data-test-id^="NAVBAR_NAVIGATION_ITEM_"]')) {
      pending = null;
      close();
    }
  },true);
  setInterval(refresh,350);
  refresh();
})
