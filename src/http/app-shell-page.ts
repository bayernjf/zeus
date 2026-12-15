import { ZEUS_FAVICON_DATA_URI, ZEUS_FAVICON_LINK } from './page-icon.js';

/**
 * zeus' control panel: one left rail with the product's own brand and a menu,
 * one content area that swaps between the faces.
 *
 * The faces themselves (board, scheduled console) are single-file HTML
 * documents with inline CSS and inline scripts, written for a full tab — each
 * bringing its own `<header>`, design tokens and boot code, with class names
 * that already collide (`.nav`, `.toast`, `.card`). Merging them into one DOM
 * would mean rewriting ~2,200 lines of template. So the panel frames them
 * instead: same origin, so `localStorage` (the operator token) is shared with
 * no plumbing, and each frame stays mounted after first load — switching menu
 * items no longer throws away the board's org scope, search or scroll.
 *
 * The faces take `?embed=1`, which drops their own nav *and* their own title
 * block: inside the panel the brand is zeus, and a frame announcing "Apollo"
 * at the top of the content area reads like a different product.
 */
export const APP_SHELL_PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>zeus</title>
${ZEUS_FAVICON_LINK}
<style>
  :root {
    --bg: #070b16;
    --rail: #0b1220;
    --panel: #0f1626;
    --line: #1f2b42;
    --text: #e8eefc;
    --muted: #8595b4;
    --accent: #60a5fa;
    --gold: #e2a336;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    background: var(--bg);
    color: var(--text);
    font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    display: flex;
    min-height: 0;
  }
  .rail {
    flex: 0 0 180px;
    background: var(--rail);
    border-right: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    padding: 16px 12px 12px;
    gap: 20px;
  }
  .rail-brand { display: flex; align-items: center; gap: 10px; padding: 0 8px; }
  .rail-brand img { width: 26px; height: 26px; display: block; }
  .rail-brand .name { font-size: 17px; font-weight: 650; letter-spacing: .5px; color: var(--gold); line-height: 1.1; }
  .rail-brand .sub { font-size: 11px; color: var(--muted); letter-spacing: .2px; }
  .menu { display: flex; flex-direction: column; gap: 2px; }
  .menu-label {
    font-size: 11px;
    letter-spacing: .8px;
    color: #5d6d8c;
    padding: 4px 10px 6px;
    text-transform: uppercase;
  }
  .menu-item {
    appearance: none;
    border: 0;
    background: transparent;
    color: var(--muted);
    font: inherit;
    text-align: left;
    padding: 9px 10px;
    border-radius: 8px;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 9px;
  }
  .menu-item:hover { color: var(--text); background: rgba(96, 165, 250, .08); }
  .menu-item[aria-current="page"] {
    color: var(--text);
    background: rgba(96, 165, 250, .15);
    box-shadow: inset 2px 0 0 var(--accent);
  }
  .menu-item .glyph { width: 16px; text-align: center; opacity: .85; }
  .rail-foot { margin-top: auto; display: flex; flex-direction: column; gap: 8px; }
  .rail-foot a {
    color: var(--muted);
    text-decoration: none;
    font-size: 12px;
    padding: 8px 10px;
    border: 1px solid var(--line);
    border-radius: 8px;
    text-align: center;
  }
  .rail-foot a:hover { color: var(--text); border-color: var(--accent); }
  main { flex: 1 1 auto; position: relative; min-width: 0; }
  iframe {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    border: 0;
    background: var(--bg);
  }
  iframe[hidden] { display: none; }
</style>
</head>
<body>
<aside class="rail">
  <div class="rail-brand">
    <img src="${ZEUS_FAVICON_DATA_URI}" alt="">
    <div>
      <div class="name">zeus</div>
      <div class="sub">Tier 0 工作台</div>
    </div>
  </div>
  <nav class="menu" aria-label="zeus 面板">
    <div class="menu-label">工作台</div>
    <button class="menu-item" data-view="board" aria-current="page"><span class="glyph">▦</span>项目看板</button>
    <button class="menu-item" data-view="scheduled"><span class="glyph">◷</span>定时任务</button>
  </nav>
  <div class="rail-foot">
    <a id="open-direct" href="/board" target="_blank" rel="noopener">在新标签打开 ↗</a>
  </div>
</aside>
<main>
  <iframe id="frame-board" title="项目看板" hidden></iframe>
  <iframe id="frame-scheduled" title="定时任务" hidden></iframe>
</main>
<script>
(function () {
  var VIEWS = {
    board: { frame: document.getElementById('frame-board'), src: '/board?embed=1', direct: '/board', title: 'zeus · 项目看板' },
    scheduled: { frame: document.getElementById('frame-scheduled'), src: '/scheduled?embed=1', direct: '/scheduled', title: 'zeus · 定时任务' }
  };
  var items = Array.prototype.slice.call(document.querySelectorAll('.menu-item'));
  var openDirect = document.getElementById('open-direct');

  function wanted() {
    var fromUrl = new URLSearchParams(location.search).get('tab');
    return VIEWS[fromUrl] ? fromUrl : 'board';
  }

  function show(name, push) {
    Object.keys(VIEWS).forEach(function (key) {
      var view = VIEWS[key];
      var active = key === name;
      // First activation is where a frame earns its src: a view that is not
      // open yet costs nothing at boot, and once mounted it never reloads.
      if (active && !view.frame.getAttribute('src')) view.frame.setAttribute('src', view.src);
      view.frame.hidden = !active;
    });
    items.forEach(function (item) {
      item.setAttribute('aria-current', item.dataset.view === name ? 'page' : 'false');
    });
    openDirect.href = VIEWS[name].direct;
    document.title = VIEWS[name].title;
    if (push) {
      var url = name === 'board' ? location.pathname : location.pathname + '?tab=' + name;
      history.replaceState({ tab: name }, '', url);
    }
  }

  items.forEach(function (item) {
    item.addEventListener('click', function () { show(item.dataset.view, true); });
  });
  window.addEventListener('popstate', function () { show(wanted(), false); });
  show(wanted(), false);
})();
</script>
</body>
</html>`;