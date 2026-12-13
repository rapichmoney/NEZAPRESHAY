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
    const status = matches.length ? 'Найдено треков · ' + matches.length : 'В списке удалённых совпадений нет';
    fragment.append(make('p',status + (v.data.failed ? ' · Не проверено ' + v.data.failed : ''),'color:#aaa;margin:12px 0;font-size:14px'));
    for (const {track,liked} of matches) {
      const playable = patch.hasTrack(track.id);
      const row = make('button',null,'display:flex;width:100%;height:56px;align-items:center;gap:12px;background:transparent;border:0;border-radius:6px;color:inherit;text-align:left;font:inherit;padding:8px;cursor:'+(playable?'pointer':'default'));
      row.type = 'button'; row.disabled = !playable;
      const cover = make('span',playable?'▷':'—','display:grid;place-items:center;flex:none;width:40px;height:40px;background:#282828;border-radius:4px;overflow:hidden');
      const uri = track.coverUri || track.albums?.[0]?.coverUri;
      if (uri && /^(https:\/\/)?[a-z0-9.-]+\.yandex\.net\//i.test(uri)) {
        const img = make('img'); img.alt=''; img.width=img.height=40; img.loading='lazy';
        img.src = ('https://' + uri.replace(/^https:\/\//,'')).replace('%%','100x100');
        img.onerror = () => cover.textContent = playable?'▷':'—';
        cover.replaceChildren(img);
      }
      const text = make('span',null,'flex:1;min-width:0;font-size:14px');
      const line = 'display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      text.append(make('strong',track.title,line),make('span',track.artists?.map(a=>a.name).join(', '),line+'color:#aaa'));
      row.append(cover,text);
      if (liked) row.append(make('span','В «Мне нравится»','color:#aaa;font-size:12px'));
      const seconds = Math.floor(track.durationMs/1000);
      row.append(make('span',playable?'НЕЗАПРЕЩАЙ':'Нет записи','font-size:11px;color:#aaa'),make('span',seconds?Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'):'','color:#aaa;font-size:14px'));
      if (playable) row.onclick = () => play(row,track,tracks);
      fragment.append(row);
    }
    v.panel.replaceChildren(fragment);
    v.panel.scrollTop = 0;
  }
  async function open(page,input,tab) {
    if (view) return close();
    const panel = make('section',null,'position:absolute;inset:var(--nz-top) 0 0;overflow:auto;padding:0 24px 12px;z-index:2');
    panel.dataset.nzResults = '';
    panel.setAttribute('aria-label','Удалённые треки');
    const v = view = {page,input,panel,tab,abort:new AbortController()};
    page.setAttribute('data-nz-open','');
    tab.setAttribute(tab.hasAttribute('data-nz-standalone')?'aria-pressed':'aria-selected','true');
    page.append(panel);
    position(v);
    try {
      const {root} = inspect(input);
      const resource = root.playlist.$treenode.root.environment.tracksResource;
      const likedItems = Array.from(root.library?.tracks?.items || []).filter(([,value])=>value==='1').map(([id])=>({id}));
      const result = await library.scan({resource,catalogIds:patch.catalogIds(),likedItems,signal:v.abort.signal,
        progress:({checked,total})=>{panel.textContent='Проверено '+checked+' из '+total;}});
      if (v !== view) return;
      for (const [alias,id] of result.aliases) patch.registerAlias(alias,id);
      v.data = result;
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
    if (template) header.querySelector('[data-nz-standalone]')?.remove();
    let tab = template ? list.querySelector('[data-nz-tab]') : header.querySelector('[data-nz-standalone]');
    if (!tab) {
      tab = template ? template.cloneNode(false) : make('button');
      for (const attr of ['id','aria-controls','data-test-id','tabindex']) tab.removeAttribute(attr);
      tab.className = tab.className.split(' ').filter(c=>!/_active_|_selected_/.test(c)).join(' ');
      tab.type = 'button';
      tab.textContent = 'Удалённые';
      tab.dataset.nzTab = '';
      tab.onclick = event => {
        event.stopPropagation();
        open(page,page.querySelector('[data-test-id="SEARCH_PAGE_SEARCH_INPUT"]'),tab);
      };
      if (template) {
        const item = ref.cloneNode(false);
        item.append(tab);
        ref.after(item);
      } else {
        tab.dataset.nzStandalone = '';
        header.append(tab);
      }
    }
    const attr = template ? 'aria-selected' : 'aria-pressed';
    if (tab.getAttribute(attr) !== String(!!view)) tab.setAttribute(attr,String(!!view));
    if (view) {
      view.input = input;
      view.tab = tab;
      position(view);
      draw(view);
    }
  }
  const style = make('style',`
    [data-nz-standalone]{align-self:flex-start;margin-inline:24px;padding:0 18px;height:36px;flex-shrink:0;border:0;border-radius:18px;background:#333;color:inherit;font:inherit;font-size:14px;font-weight:600;cursor:pointer}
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