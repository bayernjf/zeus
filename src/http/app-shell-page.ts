import { ZEUS_FAVICON_DATA_URI, ZEUS_FAVICON_LINK } from './page-icon.js';

/**
 * The shell that puts the board and the scheduled console under one URL.
 *
 * Both pages are single-file HTML documents with inline CSS and inline
 * scripts, written for a full tab: each brings its own `<header>` with its own
 * nav, its own design tokens and its own boot code. Merging them into one DOM
 * would mean rewriting ~2,200 lines of template string and untangling roughly
 * a thousand class names that already collide (`.nav`, `.toast`, `.card`).
 *
 * So the shell does the cheap, reversible thing: one top bar with two tabs,
 * and each page keeps living in its own document inside an iframe. Same
 * origin, so `localStorage` — the operator token — is shared with no extra
 * plumbing. Both frames stay mounted after first load, which is the point:
 * switching tabs no longer throws away the board's org scope, search box or
 * scroll position.
 *
 * The pages take `?embed=1`; that only removes their own nav, since the shell
 * is the navigation now.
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
    --panel: #0f1626;
    --line: #22304a;
    --text: #e8eefc;
    --muted: #8ea0bf;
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
    flex-direction: column;
  }
  .shell-top {
    display: flex;
    align-items: center;
    gap: 18px;
    padding: 0 16px;
    height: 48px;
    background: var(--panel);
    border-bottom: 1px solid var(--line);
    flex: 0 0 auto;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 9px;
    font-weight: 650;
    letter-spacing: .3px;
    color: var(--gold);
  }
  .brand img { width: 20px; height: 20px; display: block; }
  .brand .sub { color: var(--muted); font-weight: 400; font-size: 12px; letter-spacing: 0; }
  .tabs { display: flex; gap: 2px; }
  .tab {
    appearance: none;
    border: 0;
    background: transparent;
    color: var(--muted);
    font: inherit;
    padding: 7px 14px;
    border-radius: 8px;
    cursor: pointer;
  }
  .tab:hover { color: var(--text); background: rgba(96, 165, 250, .09); }
  .tab[aria-selected="true"] {
    color: var(--text);
    background: rgba(96, 165, 250, .16);
    box-shadow: inset 0 0 0 1px rgba(96, 165, 250, .3);
  }
  .spacer { flex: 1 1 auto; }
  .open-link {
    color: var(--muted);
    text-decoration: none;
    font-size: 12px;
    padding: 6px 10px;
    border: 1px solid var(--line);
    border-radius: 8px;
  }
  .open-link:hover { color: var(--text); border-color: var(--accent); }
  main { flex: 1 1 auto; position: relative; min-height: 0; }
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
<header class="shell-top">
  <div class="brand"><img src="${ZEUS_FAVICON_DATA_URI}" alt="">zeus<span class="sub">Tier 0 工作台</span></div>
  <div class="tabs" role="tablist">
    <button class="tab" role="tab" data-tab="board" aria-selected="true">项目看板</button>
    <button class="tab" role="tab" data-tab="scheduled" aria-selected="false">定时任务</button>
  </div>
  <div class="spacer"></div>
  <a class="open-link" id="open-direct" href="/board" target="_blank" rel="noopener">在新标签打开 ↗</a>
</header>
<main>
  <iframe id="frame-board" title="项目看板" hidden></iframe>
  <iframe id="frame-scheduled" title="定时任务" hidden></iframe>
</main>
<script>
(function () {
  var PANES = {
    board: { frame: document.getElementById('frame-board'), src: '/board?embed=1', direct: '/board' },
    scheduled: { frame: document.getElementById('frame-scheduled'), src: '/scheduled?embed=1', direct: '/scheduled' }
  };
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.tab'));
  var openDirect = document.getElementById('open-direct');

  function wanted() {
    var fromUrl = new URLSearchParams(location.search).get('tab');
    return PANES[fromUrl] ? fromUrl : 'board';
  }

  function show(name, push) {
    Object.keys(PANES).forEach(function (key) {
      var pane = PANES[key];
      var active = key === name;
      // First activation is where the frame earns its src: the page that is not
      // open yet costs nothing at boot, and once mounted it never reloads.
      if (active && !pane.frame.getAttribute('src')) pane.frame.setAttribute('src', pane.src);
      pane.frame.hidden = !active;
    });
    tabs.forEach(function (tab) {
      tab.setAttribute('aria-selected', String(tab.dataset.tab === name));
    });
    openDirect.href = PANES[name].direct;
    var url = name === 'board' ? location.pathname : location.pathname + '?tab=' + name;
    if (push) history.replaceState({ tab: name }, '', url);
    document.title = name === 'board' ? 'zeus · 项目看板' : 'zeus · 定时任务';
  }

  tabs.forEach(function (tab) {
    tab.addEventListener('click', function () { show(tab.dataset.tab, true); });
  });
  window.addEventListener('popstate', function () { show(wanted(), false); });
  show(wanted(), false);
})();
</script>
</body>
</html>`;