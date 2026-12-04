(function mountProjectBadge(projectUrl) {
  'use strict';
  if (!/^music-application:\/\/desktop(?:\/|$)/.test(location.href)) return;
  function mount() {
    if (document.getElementById('ymsp-project-badge') || !document.body) return;
    const host = document.createElement('div');
    host.id = 'ymsp-project-badge';
    host.style.cssText = 'position:fixed;right:16px;bottom:104px;z-index:1000;';
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = ':host{color-scheme:dark}a{display:flex;align-items:center;gap:12px;padding:9px 12px;background:#202020;border:1px solid #494949;border-radius:6px;color:#ededed;font:12px/16px Segoe UI,Arial,sans-serif;text-decoration:none}strong{font-weight:600}span{color:#bdbdbd}a:hover{background:#292929;border-color:#777}a:focus-visible{outline:2px solid #eee;outline-offset:3px}';
    const link = document.createElement('a');
    link.href = projectUrl;
    link.target = '_blank'; link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', 'UNCENSORED — проект на GitHub');
    const title = document.createElement('strong'); title.textContent = 'UNCENSORED';
    const label = document.createElement('span'); label.textContent = 'GitHub';
    link.append(title, label); root.append(style, link); document.body.append(host);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
})
