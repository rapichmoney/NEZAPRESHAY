(function mountProjectMenu(projectUrl) {
  'use strict';
  if (!/^music-application:\/\/desktop(?:\/|$)/.test(location.href) || window.__ymspMenuInstalled) return;
  window.__ymspMenuInstalled = true;
  const menuSelector = '.UserWidget-Dialog';
  const observed = new WeakSet();
  const sizeObserver = new ResizeObserver(() => { if (!scheduled) { scheduled = true; requestAnimationFrame(mount); } });
  let scheduled = false;
  function refreshListMarks() {
    const patch = globalThis.__ymSongPatch;
    if (!patch?.hasTrack) return;
    for (const title of document.querySelectorAll('[data-test-id="TRACK_TITLE"]')) {
      if (title.closest('[data-test-id="PLAYERBAR_DESKTOP"]')) continue;
      const container = title.closest('[class*="Meta_titleContainer"]');
      if (!container) continue;
      const id = new URL(title.href, location.href).searchParams.get('trackId');
      const existing = container.querySelector('[data-ymsp-list-mark]');
      if (!patch.hasTrack(id)) { existing?.remove(); continue; }
      if (existing) continue;
      const mark = document.createElement('span');
      mark.dataset.ymspListMark = '';
      mark.textContent = 'НЕЗАПРЕЩАЙ';
      mark.title = 'В каталоге есть версия без цензуры. Подмена проверяется при воспроизведении.';
      mark.style.cssText = 'display:inline-flex;align-items:center;flex:none;margin-inline:6px;padding:1px 4px;border:1px solid currentColor;border-radius:3px;font-family:inherit;font-size:9px;font-weight:500;line-height:12px;color:inherit;white-space:nowrap;opacity:.65';
      container.append(mark);
    }
  }
  function refreshTrackMark() {
    const player = document.querySelector('[data-test-id="PLAYERBAR_DESKTOP"]');
    const title = player?.querySelector('[data-test-id="TRACK_TITLE"]');
    const container = title?.closest('[class*="Meta_titleContainer"]');
    const id = title ? new URL(title.href, location.href).searchParams.get('trackId') : null;
    const patch = globalThis.__ymSongPatch;
    const state = id && (patch?.trackStatus ? patch.trackStatus(id) : patch?.snapshot?.().events?.filter(event => event.id === id && ['replace', 'fallback'].includes(event.type)).at(-1)?.type);
    const existing = document.querySelector('[data-ymsp-track-mark]');
    if (!container || state !== 'replace') { existing?.remove(); return; }
    if (existing?.parentElement === container) return;
    existing?.remove();
    const mark = document.createElement('span');
    mark.dataset.ymspTrackMark = '';
    mark.textContent = 'НЕЗАПРЕЩАЙ';
    mark.title = 'Для этого трека подключена версия без цензуры';
    mark.style.cssText = 'display:inline-flex;align-items:center;flex:none;margin-inline:6px;padding:1px 4px;border:1px solid currentColor;border-radius:3px;font:500 9px/12px inherit;font-family:inherit;font-size:9px;font-weight:500;line-height:12px;color:inherit;white-space:nowrap;opacity:.8';
    container.insertBefore(mark, container.querySelector('[data-test-id="PLAYERBAR_DESKTOP_CONTEXT_MENU_BUTTON"]')?.parentElement?.parentElement || null);
  }
  function mount() {
    scheduled = false;
    document.getElementById('ymsp-project-badge')?.remove();
    for (const dialog of document.querySelectorAll(menuSelector)) {
      if (dialog.querySelector('[data-ymsp-menu]')) continue;
      if (!observed.has(dialog)) { observed.add(dialog); sizeObserver.observe(dialog); }
      const content = dialog.querySelector('.UserWidget-Content');
      if (!content) continue;
      const bounds = dialog.getBoundingClientRect();
      if (bounds.width < 1 || bounds.height < 1) continue;
      const bottom = parseFloat(getComputedStyle(dialog).bottom) || 16;
      // Only the outer app container changes. Never inspect or modify the account iframe.
      const style = document.createElement('style');
      style.textContent = '.UserWidget-Dialog.UserWidget-Dialog_visible[data-ymsp-layout]{display:flex;flex-direction:column;width:var(--ymsp-width);height:min(var(--ymsp-height),calc(100dvh - var(--ymsp-bottom) - 16px));max-height:calc(100dvh - var(--ymsp-bottom) - 16px)}.UserWidget-Dialog[data-ymsp-layout]>.UserWidget-Content{position:relative;z-index:0;min-height:0;flex:1;overflow:hidden}.UserWidget-Dialog[data-ymsp-layout]>.UserID-CloseButton{z-index:2;pointer-events:auto}.UserWidget-Dialog[data-ymsp-layout] .UserWidget-Iframe{display:block;width:100%;height:100%}.UserWidget-Dialog[data-ymsp-layout]>[data-ymsp-menu]{flex:none}';
      const host = document.createElement('section');
      host.dataset.ymspMenu = '';
      const root = host.attachShadow({ mode: 'open' });
      const sheet = document.createElement('style');
      sheet.textContent = `
        :host{display:block;color:#f5f5f5;background:#212124;font-family:inherit;font-size:14px;line-height:20px}
        :host([data-light]){color:#161616;background:#fff}
        *{box-sizing:border-box}button,a{font:inherit;color:inherit;-webkit-tap-highlight-color:transparent}
        .section{margin:0 24px;border-top:1px solid #ffffff14;padding:8px 0}
        :host([data-light]) .section{border-color:#00000014}
        button{display:flex;align-items:center;width:calc(100% + 24px);margin:0 -12px;padding:12px;border:0;border-radius:8px;background:transparent;text-align:left;cursor:pointer;gap:12px}
        button:hover,a:hover{background:#ffffff0a}:host([data-light]) button:hover,:host([data-light]) a:hover{background:#00000008}
        button:focus-visible,a:focus-visible{outline:2px solid currentColor;outline-offset:-2px}
        svg{width:24px;height:24px;flex:none;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
        .name{flex:1;font-size:16px;line-height:20px;font-weight:400}.state{color:#99999f;font-size:12px;line-height:16px}
        .chevron{width:16px;height:16px;color:#99999f}button[aria-expanded=true] .chevron{transform:rotate(180deg)}
        .details{padding:0 0 8px 36px}.details[hidden]{display:none}
        .promo{padding-top:12px;margin-top:8px;border-top:1px solid #ffffff14}.promo strong{display:block;font-size:14px;line-height:20px;font-weight:500;margin-bottom:4px}.promo p{margin-bottom:4px}.promo a{margin-bottom:4px}:host([data-light]) .promo{border-color:#00000014}
        p{margin:0 0 8px;color:#99999f;font-size:12px;line-height:18px}
        a{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 -12px 8px;padding:8px 12px;border-radius:8px;text-decoration:none}
        a svg{width:16px;height:16px;color:#99999f}.meta{margin:0;font-size:11px;line-height:16px}
        :host([data-light]) .state,:host([data-light]) p,:host([data-light]) .chevron,:host([data-light]) a svg{color:#737378}
      `;
      const section = document.createElement('div'); section.className = 'section';
      const button = document.createElement('button'); button.type = 'button';
      button.setAttribute('aria-expanded', 'false'); button.setAttribute('aria-controls', 'ymsp-menu-details');
      button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 10v4m4-8v12m4-15v18m4-15v12m4-8v4"/></svg><span class="name">НЕЗАПРЕЩАЙ</span><span class="state">Подключено</span><svg class="chevron" aria-hidden="true" viewBox="0 0 24 24"><path d="m7 10 5 5 5-5"/></svg>';
      const details = document.createElement('div'); details.id = 'ymsp-menu-details'; details.className = 'details'; details.hidden = true;
      const summary = document.createElement('p');
      const link = document.createElement('a'); link.href = projectUrl; link.target = '_blank'; link.rel = 'noopener noreferrer';
      link.innerHTML = '<span>Проект на GitHub</span><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M14 4h6v6m0-6-10 10M10 4H4v16h16v-6"/></svg>';
      const meta = document.createElement('p'); meta.className = 'meta';
      const promo = document.createElement('div'); promo.className = 'promo';
      const promoTitle = document.createElement('strong'); promoTitle.textContent = 'Слова в такт с OSTROVOK';
      const promoText = document.createElement('p'); promoText.textContent = 'Скачай OSTROVOK, чтобы читать текст с подсветкой каждого слова.';
      const download = document.createElement('a'); download.href = 'https://github.com/rapichmoney/OSTROVOK'; download.target = '_blank'; download.rel = 'noopener noreferrer';
      download.innerHTML = '<span>Скачать OSTROVOK</span><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/></svg>';
      promo.append(promoTitle, promoText, download);
      function refresh() {
        const status = globalThis.__ymSongPatch?.snapshot?.();
        button.querySelector('.state').textContent = status ? 'Подключено' : 'Недоступно';
        summary.textContent = status ? 'Подмена по ID · ' + Number(status.catalogCount).toLocaleString('ru-RU') + ' трека' : 'Модуль подмены не подключён';
        meta.textContent = 'Сторонний модуль' + (status?.version ? ' · ' + status.version : '');
        host.toggleAttribute('data-light', dialog.classList.contains('UserWidget-Dialog_colorScheme_light'));
      }
      button.addEventListener('click', () => {
        refresh(); details.hidden = !details.hidden; button.setAttribute('aria-expanded', String(!details.hidden));
      });
      details.append(summary, link, meta, promo); section.append(button, details); root.append(sheet, section);
      dialog.style.setProperty('--ymsp-width', Math.max(280, bounds.width) + 'px');
      dialog.style.setProperty('--ymsp-height', Math.max(400, bounds.height + 65) + 'px');
      dialog.style.setProperty('--ymsp-bottom', bottom + 'px');
      dialog.setAttribute('data-ymsp-layout', ''); dialog.append(style, host); refresh();
      new MutationObserver(refresh).observe(dialog, { attributes: true, attributeFilter: ['class'] });
    }
  }
  function schedule(records) {
    if (scheduled || !records.some(record => record.target.matches?.(menuSelector) || (record.type === 'childList' && (record.target.closest?.(menuSelector) || [...record.addedNodes].some(node => node.nodeType === 1 && (node.matches?.(menuSelector) || node.querySelector?.(menuSelector))))))) return;
    scheduled = true; requestAnimationFrame(mount);
  }
  document.addEventListener('click', event => {
    const close = event.target.closest?.('.UserWidget-Dialog > .UserID-CloseButton');
    if (!close) return;
    const dialog = close.closest(menuSelector);
    // Let the widget process its native close first. If it stays open, use
    // the app's profile toggle so React state and focus remain consistent.
    setTimeout(() => {
      if (!dialog.isConnected || dialog.getBoundingClientRect().width < 1) return;
      const toggle = document.querySelector('button[aria-label="\u0412\u0430\u0448 \u043f\u0440\u043e\u0444\u0438\u043b\u044c"]');
      if (toggle?.getAttribute('aria-expanded') === 'true') toggle.click();
    }, 100);
  }, true);
  function start() { mount(); refreshTrackMark(); refreshListMarks(); setInterval(() => { refreshTrackMark(); refreshListMarks(); }, 1000); new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
})
