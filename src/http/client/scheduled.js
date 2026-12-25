// @ts-check
/**
 * @typedef {object} ScheduledPromptShape
 * @property {string} id
 * @property {string} name
 * @property {string} prompt
 * @property {boolean} enabled
 * @property {string} [lastFiredAt]
 * @property {string} [triggerKind]
 * @property {string} eventName
 * @property {number} [hourLocal]
 * @property {number} [minuteLocal]
 * @property {number[]} [weekdays]
 * @property {number} [dayOfMonth]
 * @property {number} [intervalMinutes]
 * @property {string} [cronExpression]
 * @property {string} timezone
 * @property {boolean} [skipHolidays]
 * @property {string} [group]
 * @property {string[]} [tags]
 * @property {string} [runningSince]
 * @property {number} [pendingDeliveries]
 * @property {number} [consecutiveFailures]
 * @property {string} [runtime]
 */
/** @typedef {Record<string, any> & ScheduledPromptShape} ScheduledPrompt */
/**
 * @typedef {object} ScheduledRunShape
 * @property {string} id
 * @property {string} promptId
 * @property {string} firedAt
 * @property {string} [trigger]
 * @property {string} [status]
 * @property {string} [output]
 * @property {string} [error]
 * @property {string} [failureLabel]
 * @property {string} [failureHint]
 * @property {string} [runtime]
 * @property {number} [durationMs]
 */
/** @typedef {Record<string, any> & ScheduledRunShape} ScheduledRun */
/**
 * One event-delivery row as `GET /api/v1/scheduled-prompts/:id/runs` ships it
 * (6.4): newest first, capped at the same window as the runs list.
 * @typedef {object} ScheduledDeliveryShape
 * @property {string} id
 * @property {string} eventKey
 * @property {string} eventName
 * @property {string} [summary]
 * @property {string} status
 * @property {number} attempts
 * @property {string} enqueuedAt
 * @property {string} notBefore
 * @property {string} [settledAt]
 * @property {string} [lastError]
 */
/** @typedef {Record<string, any> & ScheduledDeliveryShape} ScheduledDelivery */

(function () {
  /**
   * @param {string | null | undefined} th
   */
  function applyTheme(th) { if (th === 'light' || th === 'dark') document.documentElement.dataset.theme = th; }
  try { applyTheme(new URLSearchParams(location.search).get('theme')); } catch (e) {}
  try { if (window.parent && window.parent !== window) applyTheme(window.parent.document.documentElement.dataset.theme); } catch (e) {}
  /**
   * @param {string} lang
   */
  function setPageLang(lang) {
    var next = lang === 'en' ? 'en' : 'zh-CN';
    window.__ZEUS_PAGE_LANG__ = next;
    document.documentElement.lang = next;
    if (window.__ZEUS_ON_LANG__) window.__ZEUS_ON_LANG__(next);
  }
  window.addEventListener('message', function (ev) {
    if (ev.origin !== location.origin || !ev.data) return;
    if (ev.data.type === 'zeus-theme') applyTheme(ev.data.theme);
    if (ev.data.type === 'zeus-lang') setPageLang(ev.data.lang);
  });
  try {
    if (window.parent && window.parent !== window) {
      applyTheme(window.parent.document.documentElement.dataset.theme);
      setPageLang(window.parent.document.documentElement.lang === 'en' ? 'en' : 'zh-CN');
    }
  } catch (e) {}
})();
(function () {
  /* 被看板以 ?embed=1 嵌进“定时任务”视图时，收掉自己的页头与菜单——
     标题与切换由宿主面板提供，这里只留内容，避免两层导航。
     当宿主用 ?embed=1&hostToolbar=1 接管工具条时，整条 iframe 页头都隐藏，
     组织选择与新建按钮由宿主 Topbar 通过 postMessage 双向同步。 */
  var bootParams = new URLSearchParams(location.search);
  var hostToolbar = bootParams.has('embed') && bootParams.has('hostToolbar');
  if (bootParams.has('embed')) {
    var top = document.querySelector('header.top');
    if (top) top.classList.add(hostToolbar ? 'host-toolbar' : 'embedded');
  }
  var WEEK = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  /**
   * @type {{ prompts: ScheduledPrompt[]; runtimes: string[]; events: Array<{ name: string; label: string; description?: string }>; runs: ScheduledRun[]; orgs: Array<{ id: string; name?: string; code?: string }>; orgId: string; editingId: string | null; days: number[]; daily: boolean; monthly: boolean; interval: boolean; cron: boolean; groupFilter: string; tagFilter: string; seen: Record<string, string>; failureEscalationThreshold: number; historyId: string | null; currentOutput: string; currentPromptId: string | null; currentRunId: string | null }}
   */
var state = {
    prompts: [],
    runtimes: [],
    events: [],
    runs: [],
    orgs: Array.isArray(window.__ZEUS_BOARD_ORGS__) ? window.__ZEUS_BOARD_ORGS__ : [],
    orgId: '',
    editingId: null,
    days: [],
    daily: true,
    monthly: false,
    interval: false,
    cron: false,
    groupFilter: '',
    tagFilter: '',
    seen: {},
    failureEscalationThreshold: 3,
    historyId: null,
    currentOutput: '',
    currentPromptId: null,
    currentRunId: null
  };
  var hubAuth = !!window.__ZEUS_HUB_AUTH__;
  /**
   * @type {HTMLElement | null}
   */
var editorReturnFocus = null;
  /**
   * @type {HTMLElement | null}
   */
var historyReturnFocus = null;
  /**
   * @type {string | null}
   */
var historyReturnId = null;
  /**
   * @type {HTMLElement | null}
   */
var resultReturnFocus = null;
  /**
   * @type {string | null}
   */
var resultReturnId = null;
  var hubCsrf = '';
  /**
   * @type {number | null}
   */
var toastTimer = null;
  var pageLang = window.__ZEUS_PAGE_LANG__ === 'en' ? 'en' : 'zh-CN';
  /**
   * @param {string} zh
   * @param {string} en
   */
  function T(zh, en) { return pageLang === 'en' ? en : zh; }
  function translateStatic() {
    var en = pageLang === 'en';
    document.querySelectorAll('[data-en]').forEach(function (el) {
      if (!el.hasAttribute('data-zh')) el.setAttribute('data-zh', el.textContent);
      el.textContent = en ? (el.getAttribute('data-en') || '') : (el.getAttribute('data-zh') || '');
    });
    document.querySelectorAll('[data-en-ph]').forEach(function (el) {
      if (!el.hasAttribute('data-zh-ph')) el.setAttribute('data-zh-ph', el.getAttribute('placeholder') || '');
      el.setAttribute('placeholder', en ? (el.getAttribute('data-en-ph') || '') : (el.getAttribute('data-zh-ph') || ''));
    });
    document.querySelectorAll('[data-en-aria]').forEach(function (el) {
      if (!el.hasAttribute('data-zh-aria')) el.setAttribute('data-zh-aria', el.getAttribute('aria-label') || '');
      el.setAttribute('aria-label', en ? (el.getAttribute('data-en-aria') || '') : (el.getAttribute('data-zh-aria') || ''));
    });
    document.querySelectorAll('[data-en-html]').forEach(function (el) {
      if (!el.hasAttribute('data-zh-html')) el.setAttribute('data-zh-html', el.innerHTML);
      el.innerHTML = en ? (el.getAttribute('data-en-html') || '') : (el.getAttribute('data-zh-html') || '');
    });
    document.title = T('定时任务 · zeus', 'Scheduled · zeus');
  }
  /**
   * @param {string} next
   */
  function applyPageLanguage(next) {
    pageLang = next === 'en' ? 'en' : 'zh-CN';
    document.documentElement.lang = pageLang;
    translateStatic();
    var heading = document.getElementById('e-heading');
    if (heading) heading.textContent = state.editingId ? T('编辑定时任务', 'Edit scheduled task') : T('新建定时任务', 'New scheduled task');
    if (state.prompts.length) render();
    postHostToolbar();
  }
  window.__ZEUS_ON_LANG__ = applyPageLanguage;

  var SEEN_KEY = 'zeus_sched_seen';
  function loadSeen() {
    try {
      var raw = localStorage.getItem(SEEN_KEY);
      state.seen = raw ? (JSON.parse(raw) || {}) : {};
    } catch (e) { state.seen = {}; }
  }
  /**
   * @param {ScheduledPrompt} prompt
   */
  function markSeen(prompt) {
    if (!prompt || !prompt.lastFiredAt) return;
    if (state.seen[prompt.id] === prompt.lastFiredAt) return;
    state.seen[prompt.id] = prompt.lastFiredAt;
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(state.seen)); } catch (e) { /* private mode */ }
  }
  /**
   * @param {ScheduledPrompt} prompt
   */
  function hasUnread(prompt) {
    return !!(prompt.lastFiredAt && state.seen[prompt.id] !== prompt.lastFiredAt);
  }

  function token() { return window.__ZEUS_PAGE_TOKEN__ || localStorage.getItem('zeus_board_token') || ''; }
  function loginUrl() { return '/auth/model-hub/login?return_to=' + encodeURIComponent('/scheduled'); }
  function orgQuery() { return state.orgId ? '?organizationId=' + encodeURIComponent(state.orgId) : ''; }
  /**
   * @param {unknown} value
   */
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c;
    });
  }
  /**
   * @param {string} message
   * @param {boolean} [isError]
   */
  function toast(message, isError) {
    var el = document.getElementById('toast');
    el.textContent = message;
    el.className = 'toast show' + (isError ? ' err' : '');
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () { el.className = 'toast'; }, 3800);
  }
  /**
   * @type {((value: boolean) => void) | null}
   */
var confirmResolve = null;
  /**
   * @param {string} message
   * @param {Record<string, any>} [options]
   * @return {Promise<boolean>}
   */
  function confirmDialog(message, options) {
    var o = options || {};
    return new Promise(function (resolve) {
      confirmResolve = resolve;
      document.getElementById('confirm-title').textContent = o.title || T('删除定时任务', 'Delete scheduled task');
      document.getElementById('confirm-ok').textContent = o.confirmLabel || T('删除', 'Delete');
      document.getElementById('confirm-body').textContent = message;
      document.getElementById('confirm').classList.remove('hidden');
      document.getElementById('confirm-cancel').focus();
    });
  }
  /**
   * @param {boolean} result
   */
  function closeConfirm(result) {
    var box = document.getElementById('confirm');
    if (box.classList.contains('hidden')) return;
    box.classList.add('hidden');
    var resolve = confirmResolve;
    confirmResolve = null;
    if (resolve) resolve(result);
  }

  function showAuth() {
    document.getElementById('auth-token').value = token();
    document.getElementById('auth').classList.remove('hidden');
  }
  function hideAuth() { document.getElementById('auth').classList.add('hidden'); }

  /**
   * @param {string} path
   * @param {Record<string, any>} [options]
   * @return {Promise<Record<string, any>>}
   */
  function api(path, options) {
    options = options || {};
    var headers = /** @type {Record<string, string>} */ ({ 'content-type': 'application/json' });
    if (hubAuth) {
      if (hubCsrf) headers['x-zeus-csrf'] = hubCsrf;
    } else {
      headers.authorization = 'Bearer ' + token();
    }
    return fetch(path, /** @type {RequestInit} */ ({
      method: options.method || 'GET',
      headers: headers,
      body: (options.method && options.method !== 'GET') ? JSON.stringify(options.body || {}) : undefined
    })).then(function (res) {
      if (res.status === 401) {
        if (hubAuth) { window.location.href = loginUrl(); throw new Error('unauthorized'); }
        showAuth(); throw new Error('unauthorized');
      }
      if (res.status === 204) return {};
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (!res.ok) throw new Error(body.message || ('HTTP ' + res.status));
        return body;
      });
    });
  }

  // Wall clock in the prompt's own zone: "20:00" means the zone the operator
  // picked, not whatever this browser happens to be set to.
  /**
   * @param {string} [iso]
   * @param {string} [timezone]
   */
  function fmtInZone(iso, timezone) {
    if (!iso) return '';
    try {
      return new Intl.DateTimeFormat(pageLang === 'en' ? 'en-US' : 'zh-CN', {
        timeZone: timezone || 'Asia/Shanghai',
        month: '2-digit', day: '2-digit', weekday: 'short',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      }).format(new Date(iso));
    } catch (error) {
      return new Date(iso).toLocaleString();
    }
  }
  /**
   * Human cadence for an interval: 30 -> 每 30 分钟, 120 -> 每 2 小时.
   * @param {number} minutes
   */
  function intervalLabel(minutes) {
    return minutes % 60 === 0
      ? T('每 ' + (minutes / 60) + ' 小时', 'Every ' + (minutes / 60) + ' h')
      : T('每 ' + minutes + ' 分钟', 'Every ' + minutes + ' min');
  }
  /**
   * A parsed sentence can name a valid cadence the short list does not offer;
   * add it so the select can show what was parsed.
   * @param {HTMLSelectElement} select
   * @param {number} minutes
   */
  function ensureIntervalOption(select, minutes) {
    if (Array.prototype.some.call(select.options, function (opt) { return opt.value === String(minutes); })) return;
    var option = document.createElement('option');
    option.value = String(minutes);
    option.textContent = intervalLabel(minutes);
    select.append(option);
  }
  /**
   * @param {ScheduledPrompt} p
   */
  function timeLabel(p) {
    // An event prompt has no wall clock; its label is the event it waits for.
    if (p.triggerKind === 'event') return T('事件 · ', 'Event · ') + eventLabel(p.eventName);
    if (p.triggerKind === 'webhook') return T('Webhook', 'Webhook');
    if (p.intervalMinutes) return intervalLabel(p.intervalMinutes);
    if (p.cronExpression) return 'Cron ' + p.cronExpression;
    var hh = String(p.hourLocal).padStart(2, '0');
    var mm = String(p.minuteLocal).padStart(2, '0');
    var days = p.weekdays || [];
    var weekdays = pageLang === 'en' ? ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] : WEEK;
    var base;
    if (p.dayOfMonth) {
      base = T('每月 ', 'Monthly ') + p.dayOfMonth + T(' 号 ', ' ') + hh + ':' + mm;
    } else {
      base = !days.length
        ? T('每天 ', 'Daily ') + hh + ':' + mm
        : days.map(function (d) { return weekdays[d]; }).join('/') + ' ' + hh + ':' + mm;
    }
    return p.skipHolidays ? base + T(' · 跳过法定节假日', ' · skips public holidays') : base;
  }
  /**
   * @param {string} raw
   */
  function parseTagsInput(raw) {
    return String(raw || '').split(/[,，]/).map(function (item) { return item.trim(); })
      .filter(function (item) { return item.length > 0; });
  }
  // The catalog is server-owned; the page only remembers which name is which.
  /**
   * @param {string} name
   */
  function eventLabel(name) {
    var found = state.events.filter(function (event) { return event.name === name; })[0];
    if (found) return found.label;
    return name || T('事件', 'event');
  }
  /**
   * @param {string} selected
   */
  function fillEventOptions(selected) {
    var select = document.getElementById('e-event');
    select.textContent = '';
    state.events.forEach(function (event) {
      var option = document.createElement('option');
      option.value = event.name;
      option.textContent = event.label;
      select.append(option);
    });
    if (selected && Array.prototype.some.call(select.options, function (opt) { return opt.value === selected; })) {
      select.value = selected;
    }
    updateEventHint();
  }
  function updateEventHint() {
    var select = document.getElementById('e-event');
    var hint = document.getElementById('e-event-hint');
    if (!hint) return;
    var found = state.events.filter(function (event) { return event.name === select.value; })[0];
    hint.textContent = found ? (found.description || '') : '';
  }
  // Time fields, the event picker and the webhook URL are mutually exclusive:
  // a prompt waits either for a moment, for an event or for an inbound call.
  /**
   * @param {ScheduledPrompt | null} [prompt]
   */
  function updateWebhookUrl(prompt) {
    var input = document.getElementById('e-webhook-url');
    if (!input) return;
    input.value = prompt && prompt.id
      ? location.origin + '/api/v1/scheduled-webhooks/' + encodeURIComponent(prompt.id)
      : T('保存后生成', 'Generated after saving');
  }
  function applyTriggerVisibility() {
    var kind = document.getElementById('e-trigger').value;
    var when = document.getElementById('e-when');
    var eventField = document.getElementById('e-event-field');
    var webhookField = document.getElementById('e-webhook-field');
    if (when) when.hidden = kind !== 'schedule';
    if (eventField) eventField.hidden = kind !== 'event';
    if (webhookField) webhookField.hidden = kind !== 'webhook';
    if (kind === 'event') updateEventHint();
    if (kind === 'webhook') updateWebhookUrl(state.editingId ? findPrompt(state.editingId) : null);
  }
  /**
   * @param {string} hostId
   * @param {string} kind
   * @param {string[]} all
   * @param {string} current
   */
  function renderFilterChips(hostId, kind, all, current) {
    var host = /** @type {HTMLElement} */ (document.getElementById(hostId));
    host.textContent = '';
    var values = [{ value: '', label: T('全部', 'All') }].concat(all.map(function (name) {
      return { value: name, label: name };
    }));
    values.forEach(function (item) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.setAttribute('data-filter-kind', kind);
      chip.setAttribute('data-filter-val', item.value);
      chip.setAttribute('aria-pressed', current === item.value ? 'true' : 'false');
      chip.textContent = item.label;
      host.append(chip);
    });
  }
  function renderFilters() {
    var box = document.getElementById('filters');
    if (!state.prompts.length) { box.classList.add('hidden'); return; }
    /**
     * @type {Record<string, boolean>}
     */
var groups = {};
    /**
     * @type {Record<string, boolean>}
     */
var tags = {};
    state.prompts.forEach(function (p) {
      if (p.group) groups[p.group] = true;
      (p.tags || []).forEach(function (tag) { tags[tag] = true; });
    });
    var groupList = Object.keys(groups).sort(function (a, b) { return a.localeCompare(b, 'zh'); });
    var tagList = Object.keys(tags).sort(function (a, b) { return a.localeCompare(b, 'zh'); });
    if (!groupList.length && !tagList.length) { box.classList.add('hidden'); return; }
    if (state.groupFilter && groupList.indexOf(state.groupFilter) < 0) state.groupFilter = '';
    if (state.tagFilter && tagList.indexOf(state.tagFilter) < 0) state.tagFilter = '';
    renderFilterChips('group-chips', 'group', groupList, state.groupFilter);
    renderFilterChips('tag-chips', 'tag', tagList, state.tagFilter);
    /** @type {HTMLElement} */ (document.getElementById('group-chips').parentNode).style.display = groupList.length ? '' : 'none';
    /** @type {HTMLElement} */ (document.getElementById('tag-chips').parentNode).style.display = tagList.length ? '' : 'none';
    box.classList.remove('hidden');
  }

  function postHostToolbar() {
    if (!hostToolbar || !window.parent || window.parent === window) return;
    var select = document.getElementById('org-select');
    var orgs = select ? Array.prototype.map.call(select.options, function (option) {
      return { value: option.value, text: option.textContent };
    }) : [];
    window.parent.postMessage({ type: 'zeus-scheduled-toolbar', orgs: orgs, orgId: state.orgId }, location.origin);
  }
  /**
   * @param {string} next
   */
  function setOrgId(next) {
    if (!next || next === state.orgId) return;
    var select = document.getElementById('org-select');
    state.orgId = next;
    if (select) select.value = next;
    localStorage.setItem('zeus_board_org', state.orgId);
    var target = new URL(location.href);
    target.searchParams.set('organizationId', state.orgId);
    history.replaceState(null, '', target);
    postHostToolbar();
    boot().catch(function (error) {
      if (error.message !== 'unauthorized') toast(error.message, true);
    });
  }
  function initOrgScope() {
    var select = document.getElementById('org-select');
    if (!state.orgs.length) { select.hidden = true; postHostToolbar(); return; }
    var params = new URLSearchParams(location.search);
    var asked = params.get('organizationId') || '';
    var remembered = localStorage.getItem('zeus_board_org') || '';
    var known = state.orgs.some(function (org) { return org.id === asked; });
    var valid = state.orgs.some(function (org) { return org.id === remembered; });
    state.orgId = known ? asked : (valid ? remembered : /** @type {{ id: string }} */ (state.orgs[0]).id);
    state.orgs.forEach(function (org) {
      var option = document.createElement('option');
      option.value = org.id;
      option.textContent = org.name + (org.code ? ' · ' + org.code : '');
      select.append(option);
    });
    select.value = state.orgId;
    select.hidden = false;
    select.addEventListener('change', function () {
      setOrgId(select.value);
    });
    postHostToolbar();
  }

  function render() {
    renderFilters();
    var list = document.getElementById('list');
    var empty = document.getElementById('empty');
    var noMatch = document.getElementById('no-match');
    list.textContent = '';
    empty.classList.toggle('hidden', state.prompts.length > 0);
    var visible = state.prompts.filter(function (p) {
      if (state.groupFilter && (p.group || '') !== state.groupFilter) return false;
      if (state.tagFilter && (p.tags || []).indexOf(state.tagFilter) < 0) return false;
      return true;
    });
    noMatch.classList.toggle('hidden', !(state.prompts.length > 0 && visible.length === 0));
    var grouping = !state.groupFilter && !state.tagFilter;
    if (!grouping) {
      visible.forEach(function (p) { list.append(buildRow(p)); });
      return;
    }
    /** @type {Map<string, ScheduledPrompt[]>} */
    var buckets = new Map();
    /** @type {string[]} */
    var order = [];
    visible.forEach(function (p) {
      var key = p.group || '';
      if (!buckets.has(key)) { buckets.set(key, []); order.push(key); }
      /** @type {ScheduledPrompt[]} */ (buckets.get(key)).push(p);
    });
    var named = order.filter(function (key) { return key !== ''; }).sort(function (a, b) { return a.localeCompare(b, 'zh'); });
    if (buckets.has('')) named.push('');
    named.forEach(function (key) {
      var group = /** @type {ScheduledPrompt[]} */ (buckets.get(key));
      var head = document.createElement('div');
      head.className = 'group-head';
      head.innerHTML = '<b>' + esc(key || T('未分组', 'Ungrouped')) + '</b><span>' + group.length + T(' 条', group.length === 1 ? ' item' : ' items') + '</span>';
      list.append(head);
      group.forEach(function (p) { list.append(buildRow(p)); });
    });
  }

  /**
   * @param {ScheduledPrompt} p
   */
  function buildRow(p) {
      var row = document.createElement('div');
      row.className = 'row' + (p.enabled ? '' : ' off');
      row.dataset.id = p.id;
      var last = '';
      if (p.runningSince) {
        // A fire is in flight: say so instead of showing the previous run.
        last = '<span class="running">' + T('运行中 · ', 'Running · ') +
          esc(fmtInZone(p.runningSince, p.timezone)) + '</span>';
      } else if (p.lastError) {
        last = '<span class="err">' + T('上次触发失败：', 'Last run failed: ') + esc(p.lastError) + '</span>';
      } else if (p.lastFiredAt || p.lastCardId) {
        var when = p.lastFiredAt ? fmtInZone(p.lastFiredAt, p.timezone) : (p.lastFiredKey || '').replace('T', ' ');
        last = T('上次 ', 'Last ') + esc(when) + ' · <a data-open="' + esc(p.id) + '">' + T('查看结果', 'View result') + '</a>';
      } else {
        last = T('还没跑过', 'Never run');
      }
      var tagsHtml = (p.tags || []).map(function (tag) { return '<span class="tag">#' + esc(tag) + '</span>'; }).join('');
      row.innerHTML =
        '<div class="row-main">' +
          '<div class="row-head">' + (hasUnread(p) ? '<span class="unread" title="' + T('上次跑完还没看', 'Finished since last viewed') + '"></span>' : '') +
            '<span class="row-title">' + esc(p.name) + '</span>' +
            (p.group ? '<span class="group-badge">' + esc(p.group) + '</span>' : '') +
            '<span class="badge ' + (p.enabled ? 'on' : 'pause') + '">' + (p.enabled ? T('已启用', 'Enabled') : T('已暂停', 'Paused')) + '</span>' +
            ((p.pendingDeliveries || 0) > 0 ? '<span class="badge pending" title="' + T('还有事件投递在排队或运行', 'Event deliveries still queued or running') + '">' + T('待投递 ', 'Pending ') + p.pendingDeliveries + '</span>' : '') +
            ((p.consecutiveFailures || 0) >= state.failureEscalationThreshold ? '<span class="badge failing" title="' + T('最近连续失败的运行次数已达升级阈值，详见历史', 'Consecutive failed runs reached the escalation threshold; see history') + '">' + T('连续失败 ', 'Failed ×') + p.consecutiveFailures + '</span>' : '') +
          '</div>' +
          '<div class="row-prompt">' + esc(p.prompt.length > 180 ? p.prompt.slice(0, 180) + '…' : p.prompt) + '</div>' +
          '<div class="row-meta">' +
            '<span><b>' + esc(timeLabel(p)) + '</b></span>' +
            (p.triggerKind === 'event'
              ? '<span>' + T('事件触发，无下次时间', 'Event trigger, no next time') + '</span>'
              : p.triggerKind === 'webhook'
                ? '<span>' + T('Webhook 触发，无下次时间', 'Webhook trigger, no next time') + '</span>'
                : '<span>' + esc(p.timezone) + '</span>' +
                  '<span>' + (p.nextRunAt ? T('下次 ', 'Next ') + '<b>' + esc(fmtInZone(p.nextRunAt, p.timezone)) + '</b>' : T('已暂停', 'Paused')) + '</span>') +
            '<span>' + T('运行时 ', 'Runtime ') + esc(p.runtime || T('默认', 'default')) + '</span>' +
            tagsHtml +
          '</div>' +
          '<div class="row-last">' + last + '</div>' +
        '</div>' +
        '<div class="row-actions">' +
          '<button class="primary" data-act="run" data-id="' + esc(p.id) + '">' + T('立即运行', 'Run now') + '</button>' +
          '<button data-act="edit" data-id="' + esc(p.id) + '">' + T('编辑', 'Edit') + '</button>' +
          '<details class="row-more"><summary aria-label="' + T('更多操作', 'More actions') + '">' + T('更多', 'More') + '</summary>' +
            '<div class="row-more-menu">' +
              '<button data-act="toggle" data-id="' + esc(p.id) + '"' + (state.editingId === p.id ? ' disabled' : '') + '>' + (p.enabled ? T('暂停', 'Pause') : T('启用', 'Enable')) + '</button>' +
              '<button data-act="history" data-id="' + esc(p.id) + '">' + T('历史', 'History') + '</button>' +
              '<button data-act="delete" data-id="' + esc(p.id) + '" class="danger">' + T('删除', 'Delete') + '</button>' +
            '</div>' +
          '</details>' +
        '</div>';
      return row;
  }

  /**
   * @param {string} id
   */
  function findPrompt(id) {
    return state.prompts.filter(function (p) { return p.id === id; })[0];
  }

  function loadPrompts() {
    return api('/api/v1/scheduled-prompts' + orgQuery()).then(function (body) {
      state.prompts = (body && body.prompts) || [];
      if (body && body.runtimes && body.runtimes.length) state.runtimes = body.runtimes;
      // The event catalog ships with the list, so the editor offers the events
      // the server actually knows instead of names hard-coded in the page.
      if (body && body.events) state.events = body.events;
      if (body && typeof body.failureEscalationThreshold === 'number') state.failureEscalationThreshold = body.failureEscalationThreshold;
      render();
      syncRunningPoll();
    });
  }
  function boot() { return loadPrompts(); }

  // A run that is working is only interesting while it works. The page polls
  // the list while some prompt is running or still has queued deliveries, so
  // the answer and the pending badge clear without the operator reloading,
  // and stop polling as soon as nothing is in flight.
  /**
   * @type {number | null}
   */
var runningPoll = null;
  function syncRunningPoll() {
    var busy = state.prompts.some(function (p) { return !!p.runningSince || Number(p.pendingDeliveries || 0) > 0; });
    if (busy && runningPoll === null) {
      runningPoll = window.setTimeout(function () {
        runningPoll = null;
        loadPrompts().then(syncRunningPoll);
      }, 3000);
    }
    if (!busy && runningPoll !== null) {
      window.clearTimeout(runningPoll);
      runningPoll = null;
    }
  }

  // The registry is the source of truth for what can answer; the list route
  // ships its ids so the editor never invents a runtime the server cannot spawn.
  /**
   * @param {string} selected
   */
  function fillRuntimeOptions(selected) {
    var select = document.getElementById('e-runtime');
    select.textContent = '';
    if (!state.runtimes.length) {
      var none = document.createElement('option');
      none.value = '';
      none.textContent = T('（还没读到运行时列表）', '(No runtimes loaded yet)');
      select.append(none);
      return;
    }
    state.runtimes.forEach(function (id) {
      var option = document.createElement('option');
      option.value = id;
      option.textContent = id;
      select.append(option);
    });
    // doubao is the cheapest everyday answerer; keep it the default pick.
    var fallback = state.runtimes.indexOf('doubao') >= 0 ? 'doubao' : /** @type {string} */ (state.runtimes[0]);
    select.value = selected && state.runtimes.indexOf(selected) >= 0 ? selected : fallback;
  }

  function syncDayButtons() {
    var daily = document.getElementById('e-daily');
    daily.setAttribute('aria-pressed', state.daily ? 'true' : 'false');
    var monthly = document.getElementById('e-monthly');
    monthly.setAttribute('aria-pressed', state.monthly ? 'true' : 'false');
    var interval = document.getElementById('e-interval');
    interval.setAttribute('aria-pressed', state.interval ? 'true' : 'false');
    var cron = document.getElementById('e-cron');
    cron.setAttribute('aria-pressed', state.cron ? 'true' : 'false');
    var domField = document.getElementById('e-dom-field');
    if (domField) domField.hidden = !state.monthly;
    var intervalField = document.getElementById('e-interval-field');
    if (intervalField) intervalField.hidden = !state.interval;
    var cronField = document.getElementById('e-cron-field');
    if (cronField) cronField.hidden = !state.cron;
    // An interval or a cron expression is a pure cadence: the clock and the
    // holiday calendar drop out of the picture while either is selected.
    var timeField = document.getElementById('e-time-field');
    if (timeField) timeField.hidden = state.interval || state.cron;
    var holidaysField = document.getElementById('e-holidays-field');
    if (holidaysField) holidaysField.hidden = state.interval || state.cron;
    var chips = document.querySelectorAll('.day[data-day]');
    for (var i = 0; i < chips.length; i++) {
      var chip = /** @type {Element} */ (chips[i]);
      var day = Number(chip.getAttribute('data-day'));
      chip.setAttribute('aria-pressed', (!state.daily && !state.monthly && !state.interval && !state.cron && state.days.indexOf(day) >= 0) ? 'true' : 'false');
    }
  }

  var editorSnapshot = '';
  function serializeEditor() {
    return JSON.stringify({
      name: document.getElementById('e-name').value,
      prompt: document.getElementById('e-prompt').value,
      group: document.getElementById('e-group').value,
      tags: document.getElementById('e-tags').value,
      time: document.getElementById('e-time').value,
      tz: document.getElementById('e-tz').value,
      days: state.daily ? [] : state.days.slice(),
      monthly: state.monthly,
      dom: document.getElementById('e-dom').value,
      interval: state.interval,
      intervalMinutes: document.getElementById('e-interval-minutes').value,
      cron: state.cron,
      cronExpr: document.getElementById('e-cron-expr').value,
      holidays: document.getElementById('e-holidays').checked,
      trigger: document.getElementById('e-trigger').value,
      event: document.getElementById('e-event').value,
      runtime: document.getElementById('e-runtime').value,
      nl: document.getElementById('e-nl').value
    });
  }
  /**
   * @param {string} message
   * @param {string | null} [fieldId]
   */
  function setEditorError(message, fieldId) {
    var error = document.getElementById('e-error');
    error.textContent = message || '';
    ['e-name', 'e-prompt'].forEach(function (id) {
      const field = document.getElementById(id);
      if (!field) return;
      if (id === fieldId) field.setAttribute('aria-invalid', 'true');
      else field.removeAttribute('aria-invalid');
    });
    if (fieldId) {
      var target = document.getElementById(fieldId);
      if (target) target.focus();
    }
  }
  /**
   * @param {ScheduledPrompt | null} [prompt]
   * @param {HTMLElement | null} [trigger]
   */
  function openEditor(prompt, trigger) {
    if (document.getElementById('editor').classList.contains('hidden')) {
      var opener = trigger || (/** @type {HTMLElement | null} */ (document.activeElement) && /** @type {HTMLElement | null} */ (document.activeElement) !== document.body ? /** @type {HTMLElement | null} */ (document.activeElement) : null);
      editorReturnFocus = opener || document.getElementById('new-btn');
    }
    state.editingId = prompt ? prompt.id : null;
    document.getElementById('e-heading').textContent = prompt ? T('编辑定时任务', 'Edit scheduled task') : T('新建定时任务', 'New scheduled task');
    document.getElementById('e-name').value = prompt ? prompt.name : '';
    document.getElementById('e-prompt').value = prompt ? prompt.prompt : '';
    var hh = prompt ? prompt.hourLocal : 20;
    var mm = prompt ? prompt.minuteLocal : 0;
    document.getElementById('e-time').value = String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
    var tzSel = document.getElementById('e-tz');
    var wantedTz = prompt && prompt.timezone ? prompt.timezone : 'Asia/Shanghai';
    if (!Array.prototype.some.call(tzSel.options, function (opt) { return opt.value === wantedTz; })) {
      var extra = document.createElement('option');
      extra.value = wantedTz;
      extra.textContent = wantedTz;
      tzSel.append(extra);
    }
    tzSel.value = wantedTz;
    document.getElementById('e-group').value = prompt && prompt.group ? prompt.group : '';
    document.getElementById('e-tags').value = prompt && prompt.tags ? prompt.tags.join(', ') : '';
    document.getElementById('e-holidays').checked = !!(prompt && prompt.skipHolidays);
    state.cron = !!(prompt && prompt.cronExpression);
    document.getElementById('e-cron-expr').value = prompt && prompt.cronExpression ? prompt.cronExpression : '';
    state.interval = !state.cron && !!(prompt && prompt.intervalMinutes);
    if (state.interval && prompt && prompt.intervalMinutes) {
      var intervalSelect = document.getElementById('e-interval-minutes');
      ensureIntervalOption(intervalSelect, prompt.intervalMinutes);
      intervalSelect.value = String(prompt.intervalMinutes);
    }
    state.monthly = !state.interval && !state.cron && !!(prompt && prompt.dayOfMonth);
    document.getElementById('e-dom').value = String((prompt && prompt.dayOfMonth) || 1);
    state.days = prompt && prompt.weekdays ? prompt.weekdays.slice() : [];
    state.daily = !state.monthly && !state.interval && !state.cron && state.days.length === 0;
    syncDayButtons();
    // Trigger model v2: schedule keeps the clock, event waits for an event,
    // webhook waits for an inbound authenticated request.
    var kind = prompt && prompt.triggerKind === 'webhook'
      ? 'webhook'
      : prompt && prompt.triggerKind === 'event' ? 'event' : 'schedule';
    document.getElementById('e-trigger').value = kind;
    fillEventOptions(prompt && prompt.eventName ? prompt.eventName : '');
    updateWebhookUrl(prompt);
    applyTriggerVisibility();
    fillRuntimeOptions(prompt && prompt.runtime ? prompt.runtime : '');
    document.getElementById('e-nl').value = '';
    setEditorError('', null);
    document.getElementById('editor').classList.remove('hidden');
    var scroll = document.querySelector('#editor .editor-scroll');
    if (scroll) scroll.scrollTop = 0;
    editorSnapshot = serializeEditor();
    document.getElementById('e-name').focus();
  }
  function restoreEditorFocus() {
    var returnTo = editorReturnFocus;
    editorReturnFocus = null;
    if (returnTo && returnTo.isConnected && returnTo.offsetParent !== null) {
      returnTo.focus();
      return;
    }
    if (hostToolbar && window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'zeus-scheduled-focus' }, location.origin);
      return;
    }
    var newBtn = document.getElementById('new-btn');
    if (newBtn && newBtn.offsetParent !== null) newBtn.focus();
  }
  function closeEditor() {
    document.getElementById('editor').classList.add('hidden');
    editorSnapshot = '';
    restoreEditorFocus();
  }
  function requestCloseEditor() {
    if (document.getElementById('editor').classList.contains('hidden')) return;
    if (editorSnapshot && serializeEditor() !== editorSnapshot) {
      confirmDialog(T('有未保存的修改，确定放弃吗？', 'Discard unsaved changes?'), { title: T('放弃修改', 'Discard changes'), confirmLabel: T('放弃', 'Discard') }).then(function (ok) {
        if (ok) closeEditor();
      });
      return;
    }
    closeEditor();
  }

  function save() {
    var name = document.getElementById('e-name').value.trim();
    var prompt = document.getElementById('e-prompt').value.trim();
    var triggerValue = document.getElementById('e-trigger').value;
    var kind = triggerValue === 'event' ? 'event' : triggerValue === 'webhook' ? 'webhook' : 'schedule';
    var time = document.getElementById('e-time').value || '20:00';
    var parts = time.split(':');
    var domValue = Number(document.getElementById('e-dom').value);
    var intervalValue = Number(document.getElementById('e-interval-minutes').value);
    var cronValue = document.getElementById('e-cron-expr').value.trim();
    var body = {
      organizationId: state.orgId || undefined,
      name: name,
      prompt: prompt,
      runtime: document.getElementById('e-runtime').value || undefined,
      triggerKind: kind,
      // An event prompt names its event; a schedule prompt must not (the
      // server rejects an event name on a clock prompt).
      eventName: kind === 'event' ? document.getElementById('e-event').value : null,
      hourLocal: Number(parts[0]),
      minuteLocal: Number(parts[1]),
      timezone: document.getElementById('e-tz').value,
      weekdays: state.daily || state.monthly || state.interval || state.cron ? [] : state.days.slice(),
      dayOfMonth: state.monthly ? domValue : null,
      intervalMinutes: state.interval ? intervalValue : null,
      cronExpression: state.cron ? cronValue : null,
      group: document.getElementById('e-group').value.trim(),
      tags: parseTagsInput(document.getElementById('e-tags').value),
      skipHolidays: document.getElementById('e-holidays').checked
    };
    setEditorError('', null);
    if (!name) { setEditorError(T('名称不能为空', 'Name is required'), 'e-name'); return; }
    if (!prompt) { setEditorError(T('指令不能为空', 'Instruction is required'), 'e-prompt'); return; }
    if (kind === 'event' && !body.eventName) { setEditorError(T('请选择事件', 'Pick an event'), 'e-event'); return; }
    if (kind === 'schedule' && !state.daily && !state.monthly && !state.interval && !state.cron && !body.weekdays.length) { setEditorError(T('选了「指定星期」就至少选一天', 'Select at least one day when using specific weekdays'), null); return; }
    if (kind === 'schedule' && state.monthly && !(domValue >= 1 && domValue <= 31)) { setEditorError(T('每月几号要在 1–31 之间', 'Day of month must be between 1 and 31'), 'e-dom'); return; }
    if (kind === 'schedule' && state.interval && !(intervalValue >= 1)) { setEditorError(T('请选择间隔', 'Pick an interval'), 'e-interval-minutes'); return; }
    if (kind === 'schedule' && state.cron && !cronValue) { setEditorError(T('请填写 Cron 表达式', 'Enter a cron expression'), 'e-cron-expr'); return; }
    var saveBtn = document.getElementById('e-save');
    saveBtn.disabled = true;
    var request = state.editingId
      ? api('/api/v1/scheduled-prompts/' + encodeURIComponent(state.editingId), { method: 'PATCH', body: body })
      : api('/api/v1/scheduled-prompts', { method: 'POST', body: body });
    request.then(function () {
      closeEditor();
      toast(state.editingId ? T('已保存', 'Saved') : T('已创建', 'Created'));
      return boot();
    }).catch(function (thrown) {
      setEditorError(thrown.message, null);
    }).then(function () { saveBtn.disabled = false; });
  }

  /**
   * @param {string} id
   */
  function toggle(id) {
    const prompt = findPrompt(id);
    if (!prompt) return;
    state.editingId = id;
    render();
    api('/api/v1/scheduled-prompts/' + encodeURIComponent(id), { method: 'PATCH', body: { enabled: !prompt.enabled } })
      .then(function () {
        toast(prompt.enabled ? T('已暂停', 'Paused') : T('已启用', 'Enabled'));
        return loadPrompts();
      })
      .catch(function (error) { toast(error.message, true); })
      .then(function () { state.editingId = null; render(); });
  }

  // The route answers 202 immediately; a runtime may think for minutes, and a
  // closed tab must not lose the answer. Poll the run history, then open it.
  /**
   * @param {string} id
   * @param {number} clickedAt
   * @param {HTMLButtonElement | null} [button]
   */
  function waitForRun(id, clickedAt, button) {
    var deadline = Date.now() + 11 * 60 * 1000;
    /**
     * @return {Promise<any>}
     */
  function tick() {
      return api('/api/v1/scheduled-prompts/' + encodeURIComponent(id) + '/runs').then(function (body) {
        var runs = /** @type {ScheduledRun[]} */ ((body && body.runs) || []);
        var fresh = /** @type {ScheduledRun} */ (runs.filter(function (run) { return Date.parse(run.firedAt) >= clickedAt - 2000; })[0]);
        if (!fresh) {
          if (Date.now() > deadline) {
            toast(T('超过 11 分钟还没结果，去历史里看看', 'No result after 11 minutes — check the history'), true);
            if (button) { button.disabled = false; button.textContent = T('立即运行', 'Run now'); }
            return null;
          }
          return new Promise(function (resolve) { setTimeout(resolve, 2000); }).then(tick);
        }
        state.runs = runs;
        if (button) { button.disabled = false; button.textContent = T('立即运行', 'Run now'); }
        return boot().then(function () {
          if (fresh.error) toast(T('运行失败', 'Run failed') + (fresh.failureLabel ? ' (' + fresh.failureLabel + ')' : '') + T('：', ': ') + fresh.error, true);
          else toast(T('已生成 ', 'Generated ') + (fresh.output || '').length + T(' 字', ' chars'));
          openRunOutput(id, fresh.id);
          return null;
        });
      });
    }
    return tick();
  }

  /**
   * @param {string} id
   * @param {HTMLButtonElement | null} [button]
   */
  function runNow(id, button) {
    var clickedAt = Date.now();
    if (button) { button.disabled = true; button.textContent = T('运行中…', 'Running…'); }
    api('/api/v1/scheduled-prompts/' + encodeURIComponent(id) + '/run', { method: 'POST', body: {} })
      .then(function () {
        toast(T('已开始运行，完成后自动打开', 'Run started — result opens automatically when done'));
        return waitForRun(id, clickedAt, button);
      })
      .catch(function (error) {
        toast(T('触发失败：', 'Trigger failed: ') + error.message, true);
        if (button) { button.disabled = false; button.textContent = T('立即运行', 'Run now'); }
      });
  }

  /**
   * @param {string} id
   */
  function remove(id) {
    const prompt = findPrompt(id);
    if (!prompt) return;
    confirmDialog(T('删除「' + prompt.name + '」？它的运行历史会一起删掉。', 'Delete "' + prompt.name + '"? Its run history will be removed too.')).then(function (ok) {
      if (!ok) return;
      return api('/api/v1/scheduled-prompts/' + encodeURIComponent(id), { method: 'DELETE' })
        .then(function () { toast(T('已删除', 'Deleted')); return boot(); })
        .catch(function (error) { toast(error.message, true); });
    });
  }

  /**
   * @param {string} status
   */
  function deliveryStatusLabel(status) {
    if (status === 'queued') return T('排队中', 'Queued');
    if (status === 'running') return T('运行中', 'Running');
    if (status === 'done') return T('已完成', 'Done');
    if (status === 'failed') return T('失败', 'Failed');
    if (status === 'dropped') return T('已丢弃', 'Dropped');
    if (status === 'cancelled') return T('已取消', 'Cancelled');
    return status;
  }

  /**
   * Event delivery queue snapshot (6.4). Only event prompts have rows; without
   * it an operator staring at "no runs yet" cannot tell a throttled queue from
   * a failed fire or a delivery dropped at the queue cap.
   *
   * 6.5: a queued row carries a cancel button, and the header offers a bulk
   * cancel for everything still queued — the way out of an event burst
   * without disabling the prompt.
   * @param {HTMLElement} host
   * @param {ScheduledDelivery[]} deliveries
   * @param {string} timezone
   * @param {number} pending
   */
  function renderDeliveries(host, deliveries, timezone, pending) {
    if (!deliveries.length) return;
    var head = document.createElement('div');
    head.className = 'deliveries-head';
    var headText = document.createElement('span');
    headText.textContent = T('事件投递', 'Event deliveries') + (pending > 0 ? T(' · 未完成 ', ' · pending ') + pending : '');
    head.append(headText);
    var queuedCount = deliveries.filter(function (d) { return d.status === 'queued'; }).length;
    if (queuedCount > 0) {
      var cancelAll = document.createElement('button');
      cancelAll.type = 'button';
      cancelAll.className = 'd-cancel-all';
      cancelAll.setAttribute('data-cancel-all', '1');
      cancelAll.textContent = T('取消全部排队', 'Cancel all queued');
      head.append(cancelAll);
    }
    host.append(head);
    deliveries.forEach(function (delivery) {
      var row = document.createElement('div');
      row.className = 'run delivery';
      var when = document.createElement('span');
      when.className = 'when';
      when.textContent = fmtInZone(delivery.enqueuedAt, timezone);
      var tag = document.createElement('span');
      tag.className = 'tag d-' + delivery.status;
      tag.textContent = deliveryStatusLabel(delivery.status);
      row.append(when, tag);
      var name = document.createElement('span');
      name.className = 'd-name';
      name.textContent = eventLabel(delivery.eventName) + (delivery.summary ? ' · ' + delivery.summary : '');
      row.append(name);
      if (delivery.status === 'queued' && delivery.notBefore) {
        var due = document.createElement('span');
        due.className = 'd-due';
        due.textContent = T('最早 ', 'not before ') + fmtInZone(delivery.notBefore, timezone);
        row.append(due);
      }
      if (delivery.attempts > 0) {
        var tries = document.createElement('span');
        tries.className = 'd-attempts';
        tries.textContent = T('尝试 ', 'attempts ') + delivery.attempts;
        row.append(tries);
      }
      if (delivery.lastError) {
        var err = document.createElement('span');
        err.className = 'err';
        err.textContent = delivery.lastError;
        row.append(err);
      }
      if (delivery.status === 'queued') {
        var cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'd-cancel';
        cancel.setAttribute('data-cancel-delivery', delivery.id);
        cancel.setAttribute('aria-label', T('取消这条排队投递', 'Cancel this queued delivery'));
        cancel.textContent = T('取消', 'Cancel');
        row.append(cancel);
      }
      host.append(row);
    });
  }

  /**
   * @param {string} promptId
   * @param {string} deliveryId
   */
  function cancelDelivery(promptId, deliveryId) {
    api('/api/v1/scheduled-prompts/' + encodeURIComponent(promptId) + '/deliveries/' + encodeURIComponent(deliveryId) + '/cancel', { method: 'POST', body: {} })
      .then(function () {
        toast(T('已取消这条排队投递', 'Queued delivery cancelled'));
        return loadHistory(promptId);
      })
      .catch(function (error) {
        toast(error.message, true);
        return loadHistory(promptId);
      });
  }

  /**
   * @param {string} promptId
   */
  function cancelQueuedDeliveries(promptId) {
    api('/api/v1/scheduled-prompts/' + encodeURIComponent(promptId) + '/deliveries/cancel', { method: 'POST', body: {} })
      .then(function (body) {
        toast(T('已取消 ', 'Cancelled ') + Number((body && body.cancelled) || 0) + T(' 条排队投递', ' queued deliveries'));
        return loadHistory(promptId);
      })
      .catch(function (error) {
        toast(error.message, true);
        return loadHistory(promptId);
      });
  }

  /**
   * Fetch and paint one prompt's run history and delivery queue into the
   * open drawer. Split out of openHistory so a cancel can refresh in place.
   * @param {string} id
   */
  function loadHistory(id) {
    const prompt = findPrompt(id);
    if (!prompt) return Promise.resolve();
    return api('/api/v1/scheduled-prompts/' + encodeURIComponent(id) + '/runs')
      .then(function (body) {
        if (state.historyId !== id) return;
        var runs = /** @type {ScheduledRun[]} */ ((body && body.runs) || []);
        state.runs = runs;
        var host = document.getElementById('h-body');
        host.textContent = '';
        var deliveries = /** @type {ScheduledDelivery[]} */ ((body && body.deliveries) || []);
        renderDeliveries(host, deliveries, prompt.timezone, Number((body && body.pendingDeliveries) || 0));
        if (!runs.length) {
          var none = document.createElement('div');
          none.className = 'none';
          none.textContent = T('还没有跑过。', 'No runs yet.');
          host.append(none);
          return;
        }
        runs.forEach(function (run) {
          var row = document.createElement('div');
          row.className = 'run';
          var when = document.createElement('span');
          when.className = 'when';
          when.textContent = fmtInZone(run.firedAt, prompt.timezone);
          var tag = document.createElement('span');
          tag.className = 'tag' + (run.trigger === 'manual' ? ' manual' : run.trigger === 'webhook' ? ' webhook' : '');
          tag.textContent = run.trigger === 'manual'
            ? T('手动', 'Manual')
            : run.trigger === 'event' ? T('事件', 'Event') : run.trigger === 'webhook' ? T('Webhook', 'Webhook') : T('定时', 'Scheduled');
          row.append(when, tag);
          if (run.status === 'running') {
            var live = document.createElement('span');
            live.className = 'running';
            live.textContent = T('运行中', 'Running');
            row.append(live);
          }
          if (run.output || run.error) {
            var link = document.createElement('a');
            // A failed run used to be dead text: the hint lived only in the
            // hover title, and the dialog's failure branch was unreachable from
            // history. Both kinds open the same pane now.
            link.textContent = run.output
              ? T('查看 ', 'View ') + run.output.length + T(' 字', ' chars') + (run.runtime ? ' · ' + run.runtime : '')
              : T('查看失败详情', 'View failure details') + (run.failureLabel ? ' (' + run.failureLabel + ')' : '');
            link.setAttribute('data-run', run.id);
            row.append(link);
          }
          if (run.error) {
            var err = document.createElement('span');
            err.className = 'err';
            // The kind is the part the reader acts on; the raw message is the
            // evidence. Both live in the row, the hint on hover.
            if (run.failureHint) err.title = run.failureHint;
            err.textContent = (run.failureLabel ? '[' + run.failureLabel + '] ' : '') + run.error;
            row.append(err);
          }
          if (!run.output && !run.error && run.status !== 'running') {
            var blank = document.createElement('span');
            blank.className = 'none';
            // Rows written before 0029 only carry the card they used to create.
            blank.textContent = run.cardId ? T('旧版卡片运行 · ', 'Legacy card run · ') + run.cardId : T('无输出', 'No output');
            row.append(blank);
          }
          host.append(row);
        });
      })
      .catch(function (error) {
        if (state.historyId !== id) return;
        document.getElementById('h-body').textContent = T('读取失败：', 'Failed to load: ') + error.message;
      })
      .then(function () {
        // Re-rendering removed the button the operator just pressed; hand
        // focus back to the drawer instead of dropping it on <body>.
        if (state.historyId !== id || document.activeElement !== document.body) return;
        var hClose = document.getElementById('h-close');
        if (hClose) hClose.focus();
      });
  }

  /**
   * @param {string} id
   * @param {HTMLElement | null} [trigger]
   */
  function openHistory(id, trigger) {
    const prompt = findPrompt(id);
    if (!prompt) return;
    state.historyId = id;
    historyReturnFocus = trigger || (/** @type {HTMLElement | null} */ (document.activeElement) && /** @type {HTMLElement | null} */ (document.activeElement) !== document.body ? /** @type {HTMLElement | null} */ (document.activeElement) : null) || document.getElementById('new-btn');
    historyReturnId = id;
    document.getElementById('history').classList.remove('hidden');
    document.getElementById('h-heading').textContent = prompt.name + T(' · 运行历史', ' · Run history');
    document.getElementById('h-body').textContent = T('加载中…', 'Loading…');
    markSeen(prompt);
    render();
    var hClose = document.getElementById('h-close');
    if (hClose) hClose.focus();
    loadHistory(id);
  }
  /**
   * @param {HTMLElement | null} trigger
   * @param {string | null} id
   */
  function restoreRowFocus(trigger, id) {
    if (trigger && trigger.isConnected && trigger.offsetParent !== null) {
      trigger.focus();
      return true;
    }
    var row = trigger && trigger.closest ? /** @type {HTMLElement | null} */ (trigger.closest('.row')) : null;
    if ((!row || !row.isConnected) && id) {
      var rows = document.querySelectorAll('.row[data-id]');
      for (var ri = 0; ri < rows.length; ri++) {
        var candidate = /** @type {HTMLElement} */ (rows[ri]);
        if (candidate.getAttribute('data-id') === String(id)) { row = candidate; break; }
      }
    }
    var summary = row ? /** @type {HTMLElement | null} */ (row.querySelector('.row-more summary')) : null;
    if (summary && summary.offsetParent !== null) {
      summary.focus();
      return true;
    }
    var newBtn = document.getElementById('new-btn');
    if (newBtn && newBtn.offsetParent !== null) { newBtn.focus(); return true; }
    return false;
  }
  function closeHistory() {
    var el = document.getElementById('history');
    if (!el || el.classList.contains('hidden')) return;
    el.classList.add('hidden');
    state.historyId = null;
    var returnTo = historyReturnFocus;
    var returnId = historyReturnId;
    historyReturnFocus = null;
    historyReturnId = null;
    restoreRowFocus(returnTo, returnId);
  }

  // Runtimes answer in Markdown. Rendering headings and tables makes the text
  // readable at a glance; every cell is escaped first, so an answer can never
  // inject markup into this console.
  /**
   * @param {string} line
   */
  function splitRow(line) {
    var text = String(line).trim();
    if (!text || text.charAt(0) !== '|') return null;
    var cells = text.replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (cell) { return cell.trim(); });
    return cells.length > 1 ? cells : null;
  }
  /**
   * @param {string} line
   */
  function isDivider(line) {
    return /^\s*\|?[\s:-]*-[\s|:-]*\|?\s*$/.test(String(line));
  }
  /**
   * @param {string} text
   */
  function inlineMd(text) {
    return esc(text)
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  }
  /**
   * @param {string} text
   */
  function renderMarkdownLite(text) {
    var lines = String(text).split('\n');
    var html = '';
    /**
     * @type {string[]}
     */
var para = [];
    function flush() {
      if (!para.length) return;
      html += '<p>' + para.map(inlineMd).join('<br>') + '</p>';
      para = [];
    }
    for (var i = 0; i < lines.length; i++) {
      var cells = splitRow((lines[i] || ''));
      if (cells && i + 1 < lines.length && isDivider((lines[i + 1] || ''))) {
        flush();
        html += '<table><thead><tr>' + cells.map(function (cell) {
          return '<th>' + inlineMd(cell) + '</th>';
        }).join('') + '</tr></thead><tbody>';
        i += 2;
        while (i < lines.length) {
          var row = splitRow((lines[i] || ''));
          if (!row) break;
          html += '<tr>' + row.map(function (cell) { return '<td>' + inlineMd(cell) + '</td>'; }).join('') + '</tr>';
          i += 1;
        }
        html += '</tbody></table>';
        i -= 1;
        continue;
      }
      var head = /^(#{1,6})\s+(.*)$/.exec(String((lines[i] || '')).trim());
      if (head) { flush(); html += '<h3>' + inlineMd((head[2] || '')) + '</h3>'; continue; }
      if (!String((lines[i] || '')).trim()) { flush(); continue; }
      var bullet = /^\s*[-*]\s+(.*)$/.exec((lines[i] || ''));
      if (bullet) {
        flush();
        var items = [];
        while (i < lines.length) {
          var hit = /^\s*[-*]\s+(.*)$/.exec((lines[i] || ''));
          if (!hit) break;
          items.push('<li>' + inlineMd((hit[1] || '')) + '</li>');
          i += 1;
        }
        html += '<ul>' + items.join('') + '</ul>';
        i -= 1;
        continue;
      }
      para.push((lines[i] || ''));
    }
    flush();
    return html || '<p>' + T('（无输出）', '(No output)') + '</p>';
  }

  // A run's answer lives on the run row, so reading it needs no board round-trip:
  // open the newest run, or the one the history row named.
  /**
   * @param {string} promptId
   * @param {string | null} [runId]
   * @param {HTMLElement | null} [trigger]
   */
  function openRunOutput(promptId, runId, trigger) {
    const prompt = findPrompt(promptId);
    if (!prompt) return;
    if (document.getElementById('result').classList.contains('hidden')) {
      resultReturnFocus = trigger || (/** @type {HTMLElement | null} */ (document.activeElement) && /** @type {HTMLElement | null} */ (document.activeElement) !== document.body ? /** @type {HTMLElement | null} */ (document.activeElement) : null) || document.getElementById('new-btn');
      resultReturnId = promptId;
    }
    markSeen(prompt);
    var promptZone = prompt.timezone;
    var promptRuntime = prompt.runtime || 'doubao';
    render();
    document.getElementById('result').classList.remove('hidden');
    var rClose = document.getElementById('r-close');
    if (rClose) rClose.focus();
    document.getElementById('r-heading').textContent = prompt.name;
    document.getElementById('r-meta').textContent = '';
    document.getElementById('r-body').textContent = T('加载中…', 'Loading…');
    /** @param {ScheduledRun[]} runs */
    function pick(runs) {
      var run = runId
        ? runs.filter(function (r) { return r.id === runId; })[0]
        : runs[0];
      if (!run) {
        document.getElementById('r-body').textContent = T('还没有跑过。', 'No runs yet.');
        state.currentRunId = null;
        document.getElementById('r-export').disabled = true;
        return;
      }
      state.currentRunId = run.id;
      // A run that is still working has no answer to download yet.
      document.getElementById('r-export').disabled = run.status === 'running';
      document.getElementById('r-meta').textContent =
        fmtInZone(run.firedAt, promptZone) + ' · ' + (run.trigger === 'manual' ? T('手动', 'Manual') : run.trigger === 'event' ? T('事件', 'Event') : run.trigger === 'webhook' ? T('Webhook', 'Webhook') : T('定时', 'Scheduled')) +
        (run.runtime ? ' · ' + run.runtime : '') +
        (run.durationMs != null ? ' · ' + Math.round(run.durationMs / 1000) + T(' 秒', 's') : '');
      state.currentOutput = run.output || '';
      state.currentPromptId = promptId;
      document.getElementById('r-body').innerHTML = run.status === 'running'
        ? '<p>' + T('这次运行还在进行中，运行时回答完就会出现。', 'This run is still working; the answer appears when the runtime finishes.') + '</p>'
        : run.error
          ? '<p>' + T('运行失败', 'Run failed') + (run.failureLabel ? ' (' + esc(run.failureLabel) + ')' : '') +
            T('：', ': ') + esc(run.error) + '</p>' +
            (run.failureHint ? '<p class="hint">' + T('怎么处理：', 'How to fix: ') + esc(run.failureHint) + '</p>' : '')
          : renderMarkdownLite(state.currentOutput);
      var retry = document.getElementById('r-retry');
      var canSwap = !!run.error && promptRuntime !== 'doubao';
      retry.hidden = !canSwap;
      retry.textContent = T('换 doubao 重跑', 'Retry with doubao');
    }
    var cached = state.runs.filter(function (r) { return r.promptId === promptId; });
    if (cached.length) { pick(cached); return; }
    api('/api/v1/scheduled-prompts/' + encodeURIComponent(promptId) + '/runs')
      .then(function (body) {
        var runs = /** @type {ScheduledRun[]} */ ((body && body.runs) || []);
        state.runs = runs;
        pick(runs);
      })
      .catch(function (error) {
        document.getElementById('r-body').textContent = T('读取失败：', 'Failed to load: ') + error.message;
      });
  }

  /**
   * @param {boolean} [restoreFocus]
   */
  function closeResult(restoreFocus) {
    var el = document.getElementById('result');
    if (!el || el.classList.contains('hidden')) return;
    el.classList.add('hidden');
    var returnTo = resultReturnFocus;
    var returnId = resultReturnId;
    resultReturnFocus = null;
    resultReturnId = null;
    if (restoreFocus !== false) restoreRowFocus(returnTo, returnId);
  }

  function wire() {
    document.getElementById('new-btn').addEventListener('click', /** @this {HTMLElement} */ function () { openEditor(null, this); });
    document.getElementById('e-cancel').addEventListener('click', requestCloseEditor);
    document.getElementById('e-save').addEventListener('click', save);
    document.getElementById('e-trigger').addEventListener('change', applyTriggerVisibility);
    document.getElementById('e-event').addEventListener('change', updateEventHint);
    ['e-name', 'e-prompt'].forEach(function (id) {
      const field = document.getElementById(id);
      if (!field) return;
      field.addEventListener('input', function () {
        field.removeAttribute('aria-invalid');
        if (document.getElementById('e-error').textContent) setEditorError('', null);
      });
    });
    document.getElementById('editor').addEventListener('click', function (event) {
      if (event.target === this) requestCloseEditor();
    });
    document.getElementById('r-close').addEventListener('click', function () {
      closeResult();
    });
    document.getElementById('r-retry').addEventListener('click', function () {
      const id = state.currentPromptId;
      if (!id) return;
      closeResult(false);
      api('/api/v1/scheduled-prompts/' + encodeURIComponent(id), { method: 'PATCH', body: { runtime: 'doubao' } })
        .then(function () { toast(T('已切到 doubao，开始重跑', 'Switched to doubao — retrying')); return loadPrompts(); })
        .then(function () { runNow(id, null); })
        .catch(function (error) { toast(error.message, true); });
    });
    document.getElementById('r-copy').addEventListener('click', function () {
      var text = state.currentOutput || '';
      if (!text) return;
      var done = function () { toast(T('已复制 ', 'Copied ') + text.length + T(' 字', ' chars')); };
      // 三层兜底：clipboard API → execCommand → 选中正文等用户自己按 ⌘C。
      var fallback = function () {
        try {
          var box = document.createElement('textarea');
          box.value = text;
          box.setAttribute('readonly', 'readonly');
          box.style.position = 'fixed';
          box.style.top = '-1000px';
          box.style.opacity = '0';
          document.body.appendChild(box);
          box.focus();
          box.select();
          var ok = document.execCommand && document.execCommand('copy');
          document.body.removeChild(box);
          if (ok) { done(); return; }
        } catch (error) { /* fall through to selection */ }
        try {
          var range = document.createRange();
          range.selectNodeContents(document.getElementById('r-body'));
          var sel = window.getSelection();
          if (sel) { sel.removeAllRanges(); sel.addRange(range); }
        } catch (error) { /* nothing else to try */ }
        toast(T('已选中正文，按 ⌘/Ctrl+C 复制', 'Body text selected — press ⌘/Ctrl+C to copy'), true);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, fallback);
      } else {
        fallback();
      }
    });
    // The file comes from the server so the name and the header travel with it:
    // a markdown body the browser re-encodes would be a second implementation.
    document.getElementById('r-export').addEventListener('click', function () {
      var promptId = state.currentPromptId;
      var runId = state.currentRunId;
      if (!promptId || !runId) return;
      var headers = /** @type {Record<string, string>} */ ({});
      if (hubAuth) {
        if (hubCsrf) headers['x-zeus-csrf'] = hubCsrf;
      } else {
        headers.authorization = 'Bearer ' + token();
      }
      fetch('/api/v1/scheduled-prompts/' + encodeURIComponent(promptId) + '/runs/' + encodeURIComponent(runId) + '/export', /** @type {RequestInit} */ ({ headers: headers }))
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          var name = 'scheduled-run.md';
          var disposition = res.headers.get('content-disposition') || '';
          var star = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
          if (star) {
            try { name = decodeURIComponent(star[1] || ''); } catch (error) { /* keep fallback */ }
          }
          return res.blob().then(function (blob) { return { blob: blob, name: name }; });
        })
        .then(function (file) {
          var url = URL.createObjectURL(file.blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = file.name;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
          toast(T('已下载 ', 'Downloaded ') + file.name);
        })
        .catch(function (error) { toast(T('下载失败：', 'Download failed: ') + error.message, true); });
    });
    document.getElementById('h-close').addEventListener('click', closeHistory);
    // A history row opens that exact run's answer. 6.5 adds the cancel
    // controls riding the event delivery rows and their header.
    document.getElementById('h-body').addEventListener('click', function (event) {
      var eventTarget = /** @type {HTMLElement | null} */ (event.target);
      if (!eventTarget || !state.historyId) return;
      var cancelAll = eventTarget.getAttribute('data-cancel-all');
      if (cancelAll) {
        var allBtn = /** @type {HTMLButtonElement} */ (eventTarget);
        allBtn.disabled = true;
        cancelQueuedDeliveries(state.historyId);
        return;
      }
      var cancelId = eventTarget.getAttribute('data-cancel-delivery');
      if (cancelId) {
        var oneBtn = /** @type {HTMLButtonElement} */ (eventTarget);
        oneBtn.disabled = true;
        cancelDelivery(state.historyId, cancelId);
        return;
      }
      var run = eventTarget.getAttribute('data-run');
      if (run) openRunOutput(state.historyId, run, eventTarget);
    });
    document.getElementById('e-nl-parse').addEventListener('click', function () {
      var text = document.getElementById('e-nl').value.trim();
      if (!text) return;
      api('/api/v1/scheduled-prompts/parse', { method: 'POST', body: { text: text } })
        .then(function (parsed) {
          var hh = String(parsed.hourLocal).padStart(2, '0');
          var mm = String(parsed.minuteLocal).padStart(2, '0');
          document.getElementById('e-time').value = hh + ':' + mm;
          state.cron = false;
          state.interval = !!parsed.intervalMinutes;
          state.monthly = !state.interval && !!parsed.dayOfMonth;
          if (parsed.intervalMinutes) {
            var intervalPick = document.getElementById('e-interval-minutes');
            ensureIntervalOption(intervalPick, parsed.intervalMinutes);
            intervalPick.value = String(parsed.intervalMinutes);
            state.daily = false;
            state.days = [];
          } else if (parsed.dayOfMonth) {
            document.getElementById('e-dom').value = String(parsed.dayOfMonth);
            state.daily = false;
            state.days = [];
          } else if (parsed.weekdays && parsed.weekdays.length) {
            state.daily = false;
            state.days = parsed.weekdays.slice();
          } else {
            state.daily = true;
            state.days = [];
          }
          syncDayButtons();
          if (parsed.timezone) {
            var tzSel = document.getElementById('e-tz');
            if (!Array.prototype.some.call(tzSel.options, /** @param {HTMLOptionElement} opt */ function (opt) { return opt.value === parsed.timezone; })) {
              var tzOption = document.createElement('option');
              tzOption.value = parsed.timezone;
              tzOption.textContent = parsed.timezone;
              tzSel.append(tzOption);
            }
            tzSel.value = parsed.timezone;
          }
          document.getElementById('e-holidays').checked = !!parsed.skipHolidays;
          toast(T('已识别：', 'Parsed: ') + (parsed.intervalMinutes
            ? intervalLabel(parsed.intervalMinutes)
            : parsed.dayOfMonth
              ? T('每月 ', 'Monthly ') + parsed.dayOfMonth + T(' 号', '')
              : parsed.weekdays && parsed.weekdays.length
                ? parsed.weekdays.map(/** @param {number} d */ function (d) { return WEEK[d]; }).join('/')
                : T('每天', 'Daily')) + ' ' + hh + ':' + mm +
            (parsed.timezone ? ' · ' + parsed.timezone : '') +
            (parsed.skipHolidays ? T(' · 跳过法定节假日', ' · skips public holidays') : ''));
        })
        .catch(function (error) { toast(error.message, true); });
    });
    document.getElementById('e-daily').addEventListener('click', function () {
      state.daily = true; state.monthly = false; state.interval = false; state.cron = false; state.days = []; syncDayButtons();
    });
    document.getElementById('e-monthly').addEventListener('click', function () {
      state.monthly = true; state.daily = false; state.interval = false; state.cron = false; state.days = []; syncDayButtons();
    });
    document.getElementById('e-interval').addEventListener('click', function () {
      state.interval = true; state.daily = false; state.monthly = false; state.cron = false; state.days = []; syncDayButtons();
    });
    document.getElementById('e-cron').addEventListener('click', function () {
      state.cron = true; state.daily = false; state.monthly = false; state.interval = false; state.days = []; syncDayButtons();
    });
    var chips = document.querySelectorAll('.day[data-day]');
    for (var i = 0; i < chips.length; i++) {
      /** @type {Element} */ (chips[i]).addEventListener('click', /** @this {Element} */ function () {
        var day = Number(this.getAttribute('data-day'));
        if (state.daily || state.monthly || state.interval || state.cron) { state.daily = false; state.monthly = false; state.interval = false; state.cron = false; state.days = []; }
        var at = state.days.indexOf(day);
        if (at >= 0) state.days.splice(at, 1); else state.days.push(day);
        state.days.sort(function (a, b) { return a - b; });
        if (!state.days.length) state.daily = true;
        syncDayButtons();
      });
    }
    document.getElementById('filters').addEventListener('click', function (event) {
      var target = /** @type {HTMLElement} */ (event.target);
      var kind = target && target.getAttribute && target.getAttribute('data-filter-kind');
      if (!kind) return;
      var val = target.getAttribute('data-filter-val') || '';
      if (kind === 'group') state.groupFilter = state.groupFilter === val ? '' : val;
      if (kind === 'tag') state.tagFilter = state.tagFilter === val ? '' : val;
      render();
    });
    document.getElementById('list').addEventListener('click', function (event) {
      var target = /** @type {HTMLElement | null} */ (event.target);
      if (!target) return;
      var open = target.getAttribute && target.getAttribute('data-open');
      if (open) { openRunOutput(open, null, target); return; }
      var act = target.getAttribute && target.getAttribute('data-act');
      if (!act) return;
      var id = /** @type {string} */ (target.getAttribute('data-id'));
      var details = target.closest ? target.closest('details.row-more') : null;
      if (details) details.removeAttribute('open');
      if (act === 'run') runNow(id, /** @type {HTMLButtonElement} */ (target));
      else if (act === 'history') openHistory(id, target);
      else if (act === 'toggle') toggle(id);
      else if (act === 'edit') openEditor(findPrompt(id) || null, target);
      else if (act === 'delete') remove(id);
    });
    document.getElementById('auth-save').addEventListener('click', function () {
      localStorage.setItem('zeus_board_token', document.getElementById('auth-token').value.trim());
      hideAuth();
      boot().catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
    });
    document.getElementById('token-btn').addEventListener('click', showAuth);
    document.addEventListener('click', function (event) {
      Array.prototype.forEach.call(document.querySelectorAll('details.row-more[open]'), function (details) {
        if (!details.contains(event.target)) details.removeAttribute('open');
      });
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Tab') {
        var openOverlays = Array.prototype.slice.call(document.querySelectorAll('.overlay:not(.hidden)'));
        if (!openOverlays.length) return;
        var topOverlay = openOverlays[openOverlays.length - 1];
        var focusItems = Array.prototype.slice.call(topOverlay.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(function (el) { return el.offsetParent !== null; });
        if (!focusItems.length) return;
        var firstItem = focusItems[0], lastItem = focusItems[focusItems.length - 1];
        if (event.shiftKey && (/** @type {HTMLElement | null} */ (document.activeElement) === firstItem || !topOverlay.contains(/** @type {HTMLElement | null} */ (document.activeElement)))) { event.preventDefault(); lastItem.focus(); }
        else if (!event.shiftKey && (/** @type {HTMLElement | null} */ (document.activeElement) === lastItem || !topOverlay.contains(/** @type {HTMLElement | null} */ (document.activeElement)))) { event.preventDefault(); firstItem.focus(); }
        return;
      }
      if (event.key !== 'Escape') return;
      if (!document.getElementById('confirm').classList.contains('hidden')) { closeConfirm(false); return; }
      if (!document.getElementById('editor').classList.contains('hidden')) { requestCloseEditor(); return; }
      closeHistory();
      closeResult();
    });
  }

  document.getElementById('confirm-cancel').addEventListener('click', function () { closeConfirm(false); });
  document.getElementById('confirm-ok').addEventListener('click', function () { closeConfirm(true); });
  document.getElementById('confirm').addEventListener('click', function (event) { if (event.target === document.getElementById('confirm')) closeConfirm(false); });
  window.addEventListener('message', function (ev) {
    if (ev.origin !== location.origin || !ev.data) return;
    if (ev.data.type === 'zeus-refresh') boot().catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
    else if (ev.data.type === 'zeus-scheduled-org') setOrgId(ev.data.orgId);
    else if (ev.data.type === 'zeus-scheduled-new') {
      var newBtn = document.getElementById('new-btn');
      if (newBtn) newBtn.click();
    }
  });
  document.addEventListener('keydown', function (ev) {
    if ((ev.metaKey || ev.ctrlKey) && String(ev.key).toLowerCase() === 'k' && window.parent && window.parent !== window) {
      ev.preventDefault();
      window.parent.postMessage({ type: 'zeus-command-open' }, location.origin);
    }
  });
  loadSeen();
  wire();
  applyPageLanguage(window.__ZEUS_PAGE_LANG__ || (document.documentElement.lang === 'en' ? 'en' : 'zh-CN'));
  initOrgScope();
  if (hubAuth) {
    document.getElementById('token-btn').style.display = 'none';
    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (body) {
        if (!body || !body.csrf) { window.location.href = loginUrl(); return; }
        hubCsrf = body.csrf;
        hideAuth();
        boot().catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
      })
      .catch(function () { showAuth(); });
  } else if (!token()) {
    showAuth();
  } else {
    boot().catch(function (error) { if (error.message !== 'unauthorized') toast(error.message, true); });
  }
})();
