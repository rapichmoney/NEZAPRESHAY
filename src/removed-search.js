(function installRemovedSearch(api) {
  'use strict';
  const { inspect, connect } = api;
  const patch = globalThis.__ymSongPatch, library = globalThis.__ymspRemovedLibrary;
  if (!patch || !library || window.__nzSearch) return;
  window.__nzSearch = true;
  let view, playing = false;
  const make = (tag, text, css) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (css) node.style.cssText = css;
    return node;
  };
  function close() {
    if (!view) return;
    view.abort.abort();
    view.panel.remove();
    view.page.removeAttribute('data-nz-open');
    view.tab.setAttribute(view.tab.hasAttribute('data-nz-standalone')?'aria-pressed':'aria-selected','false');
    view = null;
  }
  async function play(button, track, tracks) {
    if (playing) return;
    playing = true;
    button.setAttribute('aria-busy','true');
    try {
      const {controller} = inspect(document.querySelector('[data-test-id="PLAYERBAR_DESKTOP"] button'));
      const playback = connect(controller);
      const queue = tracks.filter(t => patch.hasTrack(t.id));
      const entitiesData = queue.map(t => {
        if (t.available) return {type:'music', meta:JSON.parse(JSON.stringify(t))};
        const meta = {...JSON.parse(JSON.stringify(t)), available:true};
        delete meta.error;
        return {type:'music', meta, __ymspExternal:true};
      });
      const context = controller.factory.createContext({data:{type:'various',meta:{id:String(track.id)},from:'desktop-search-search-default',overrideContextType:'search'}});
      await playback.playContext({context,entitiesData,queueParams:{index:queue.indexOf(track)},loadContextMeta:false});
    } catch { button.lastChild.textContent = 'Ошибка воспроизведения'; }
    finally { playing = false; button.removeAttribute('aria-busy'); }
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
      row.append(make('span','НЕЗАПРЕЩАЙ','font-size:11px;color:#aaa'),make('span',seconds?Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'):'','color:#aaa;font-size:14px'));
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
    panel.setAttribute('aria-label',tab.textContent);
    const v = view = {page,input,panel,tab,mode,abort:new AbortController()};
    page.setAttribute('data-nz-open','');
    tab.setAttribute(tab.hasAttribute('data-nz-standalone')?'aria-pressed':'aria-selected','true');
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
  function refresh() {
    const page = document.querySelector('[data-test-id="SEARCH_PAGE"]');
    const input = page?.querySelector('[data-test-id="SEARCH_PAGE_SEARCH_INPUT"]');
    const header = page?.querySelector('[data-test-id="SEARCH_PAGE_HEADER_CONTAINER"]');
    if (view && (view.page !== page || !input || !header || !view.panel.isConnected)) close();
    if (!input || !header) return;
    const list = header.querySelector('[role=tablist]');
    const ref = list?.children[1];
    const template = ref?.querySelector('button');
    let group = header.querySelector('[data-nz-group]');
    if (template) group?.remove();
    else if (!group) {
      group = make('div',null,'display:flex;gap:8px;margin-inline:24px');
      group.dataset.nzGroup = '';
      header.append(group);
    }
    const host = template ? list : group;
    let previous = ref;
    for (const [mode,label] of [['catalog','НЕЗАПРЕЩАЙ'],['removed','Удалённые']]) {
      let tab = host.querySelector('[data-nz-tab="' + mode + '"]');
      if (!tab) {
        tab = template ? template.cloneNode(false) : make('button');
        for (const attr of ['id','aria-controls','data-test-id','tabindex']) tab.removeAttribute(attr);
        tab.className = tab.className.split(' ').filter(c=>!/_active_|_selected_/.test(c)).join(' ');
        tab.type = 'button';
        tab.textContent = label;
        tab.dataset.nzTab = mode;
        tab.onclick = event => {
          event.stopPropagation();
          open(page,page.querySelector('[data-test-id="SEARCH_PAGE_SEARCH_INPUT"]'),tab);
        };
        if (template) {
          const item = ref.cloneNode(false);
          item.append(tab);
          previous.after(item);
        } else {
          tab.dataset.nzStandalone = '';
          group.append(tab);
        }
      }
      previous = tab.parentElement;
      const attr = template ? 'aria-selected' : 'aria-pressed';
      const active = view?.mode === mode;
      if (tab.getAttribute(attr) !== String(active)) tab.setAttribute(attr,String(active));
      if (active) view.tab = tab;
    }
    if (view) {
      view.input = input;
      position(view);
      draw(view);
      view.render?.();
    }
  }
  const style = make('style',`
    [data-nz-standalone]{align-self:flex-start;padding:0 18px;height:36px;flex-shrink:0;border:0;border-radius:18px;background:#333;color:inherit;font:inherit;font-size:14px;font-weight:600;cursor:pointer}
    [data-nz-standalone]:hover{background:#444}
    [data-nz-open] [data-nz-tab]{outline:2px solid #ffdb4d;outline-offset:-2px}
    [data-nz-open]{position:relative!important}
    [data-nz-open] > [class*="SearchPage_content"]{visibility:hidden!important}
    [data-nz-open] [role=tab][data-test-id=TAB]{border-color:transparent!important;outline:none!important;box-shadow:none!important}
    [data-nz-open] [role=tab][data-test-id=TAB]::before,[data-nz-open] [role=tab][data-test-id=TAB]::after{display:none!important}
    [data-nz-results] button:enabled:hover{background:#ffffff12!important}
  `);
  document.head.append(style);
  document.addEventListener('click',e=>{if(view && e.target.closest('[role=tablist] [data-test-id=TAB]'))close();},true);
  setInterval(refresh,350);
  refresh();
})