import * as db from './db.js';
import * as io from './io.js';
import { openReader, closeReader, sanitizeHtml } from './reader.js';

const $ = (id) => document.getElementById(id);
const state = {
  articles: [],
  search: '',
  sort: 'new',
  view: 'unread',
  tag: null,
};

// ---------------- utils ----------------
export function toast(msg, action, onAction, ms = 4000) {
  const t = $('toast');
  t.innerHTML = '';
  const span = document.createElement('span');
  span.textContent = msg;
  t.appendChild(span);
  if (action) {
    const b = document.createElement('button');
    b.textContent = action;
    b.addEventListener('click', () => {
      t.hidden = true;
      onAction();
    });
    t.appendChild(b);
  }
  t.hidden = false;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => (t.hidden = true), ms);
}

export function readingMinutes(a) {
  return a.wordCount ? Math.max(1, Math.round(a.wordCount / 230)) : 0;
}

export function timeAgo(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  const units = [
    ['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60],
  ];
  for (const [name, secs] of units) {
    const n = Math.floor(s / secs);
    if (n >= 1) return `${n} ${name}${n > 1 ? 's' : ''} ago`;
  }
  return '';
}

function notifyChanged() {
  chrome.runtime.sendMessage({ type: 'refresh-badge' }).catch(() => {});
}

export async function reload() {
  state.articles = await db.getAll();
  renderSidebar();
  if (!$('listView').hidden) renderList();
  if (!$('highlightsView').hidden) renderHighlights();
  if (!$('settingsView').hidden) renderSettings();
}

// ---------------- sidebar ----------------
function renderSidebar() {
  const a = state.articles;
  $('countUnread').textContent = a.filter((x) => x.status === 'unread').length || '';
  $('countFav').textContent = a.filter((x) => x.favorite).length || '';
  $('countArchive').textContent = a.filter((x) => x.status === 'archived').length || '';
  $('countHl').textContent = a.reduce((n, x) => n + (x.highlights?.length || 0), 0) || '';

  const counts = new Map();
  for (const x of a) for (const t of x.tags) counts.set(t, (counts.get(t) || 0) + 1);
  const nav = $('tagNav');
  nav.innerHTML = '';
  const tags = [...counts.entries()].sort((p, q) => p[0].localeCompare(q[0]));
  if (!tags.length) {
    const p = document.createElement('p');
    p.className = 'muted tiny';
    p.style.padding = '0 10px';
    p.textContent = 'No tags yet.';
    nav.appendChild(p);
  }
  for (const [t, n] of tags) {
    const link = document.createElement('a');
    link.href = '#/tag/' + encodeURIComponent(t);
    link.dataset.tag = t;
    const name = document.createElement('span');
    name.textContent = t;
    const c = document.createElement('span');
    c.className = 'count';
    c.textContent = n;
    link.append(name, c);
    nav.appendChild(link);
  }
  highlightNav();
}

function highlightNav() {
  document.querySelectorAll('.sidebar a').forEach((link) => {
    const active =
      (link.dataset.view && link.dataset.view === state.view && !state.tag) ||
      (link.dataset.tag && link.dataset.tag === state.tag);
    link.classList.toggle('active', !!active);
  });
}

// ---------------- list ----------------
function filtered() {
  let items = state.articles;
  if (state.tag) items = items.filter((a) => a.tags.includes(state.tag));
  else if (state.view === 'unread') items = items.filter((a) => a.status === 'unread');
  else if (state.view === 'archive') items = items.filter((a) => a.status === 'archived');
  else if (state.view === 'favorites') items = items.filter((a) => a.favorite);

  const q = state.search.trim().toLowerCase();
  if (q) {
    const terms = q.split(/\s+/);
    items = items.filter((a) => {
      const hay = (a.title + ' ' + a.siteName + ' ' + a.excerpt + ' ' + a.tags.join(' ') + ' ' + a.url + ' ' + (a.textContent || '')).toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }
  const sorters = {
    new: (x, y) => y.savedAt - x.savedAt,
    old: (x, y) => x.savedAt - y.savedAt,
    short: (x, y) => (x.wordCount || 1e9) - (y.wordCount || 1e9),
    long: (x, y) => (y.wordCount || 0) - (x.wordCount || 0),
  };
  return [...items].sort(sorters[state.sort]);
}

function renderList() {
  const titles = { unread: 'My List', archive: 'Archive', favorites: 'Favorites' };
  $('listTitle').textContent = state.tag ? '#' + state.tag : titles[state.view] || 'My List';
  const items = filtered();
  const cards = $('cards');
  cards.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (const a of items) frag.appendChild(card(a));
  cards.appendChild(frag);

  const empty = $('empty');
  empty.hidden = items.length > 0;
  if (!items.length) {
    empty.innerHTML = '';
    const s = document.createElement('strong');
    const p = document.createElement('p');
    if (state.search) {
      s.textContent = 'Nothing matches your search';
      p.textContent = 'Try different words.';
    } else if (state.view === 'archive') {
      s.textContent = 'Nothing archived yet';
      p.textContent = 'Finished articles land here.';
    } else if (state.view === 'favorites') {
      s.textContent = 'No favorites yet';
      p.textContent = 'Tap ☆ on anything worth keeping.';
    } else if (!state.articles.length) {
      s.textContent = 'Your Shelf is empty';
      p.textContent = 'Save an article with the toolbar button or Alt+Shift+S.';
    } else {
      s.textContent = 'All caught up 🎉';
      p.textContent = 'You’ve read everything on your list.';
    }
    empty.append(s, p);
  }

  const dismissed = localStorage.getItem('shelf.welcomeDismissed');
  $('welcome').hidden = !(location.hash === '#/welcome' || (!state.articles.length && !dismissed));
}

function card(a) {
  const el = document.createElement('article');
  el.className = 'card';

  const link = document.createElement('a');
  link.className = 'card-link';
  link.href = '#/read/' + a.id;

  const thumb = document.createElement('div');
  if (a.image && /^https?:/.test(a.image)) {
    thumb.className = 'thumb';
    thumb.style.backgroundImage = `url("${a.image.replace(/"/g, '%22')}")`;
  } else {
    thumb.className = 'thumb placeholder';
    thumb.textContent = ((a.title || a.siteName || '?').trim().match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase();
  }
  link.appendChild(thumb);

  const body = document.createElement('div');
  body.className = 'card-body';
  const h = document.createElement('h3');
  h.textContent = a.title;
  body.appendChild(h);
  if (a.excerpt) {
    const ex = document.createElement('p');
    ex.className = 'excerpt';
    ex.textContent = a.excerpt;
    body.appendChild(ex);
  }
  const meta = document.createElement('div');
  meta.className = 'card-meta';
  const site = document.createElement('span');
  site.textContent = a.siteName || db.hostOf(a.url);
  meta.appendChild(site);
  const mins = readingMinutes(a);
  if (mins) {
    const m = document.createElement('span');
    m.className = 'dot';
    m.textContent = ` ${mins} min`;
    meta.appendChild(m);
  }
  if (a.kind === 'pdf' || (!a.contentHtml && db.isPdfUrl(a.url))) {
    const p = document.createElement('span');
    p.className = 'pill';
    p.textContent = '📄 PDF';
    meta.appendChild(p);
  } else if (a.needsFetch) {
    const p = document.createElement('span');
    p.className = 'pill warn';
    p.textContent = 'link only';
    p.title = 'Article text not downloaded yet';
    meta.appendChild(p);
  }
  if (a.highlights?.length) {
    const p = document.createElement('span');
    p.className = 'pill';
    p.textContent = `${a.highlights.length} highlight${a.highlights.length > 1 ? 's' : ''}`;
    meta.appendChild(p);
  }
  body.appendChild(meta);
  if (a.tags.length) {
    const tags = document.createElement('div');
    tags.className = 'card-tags';
    for (const t of a.tags.slice(0, 5)) {
      const p = document.createElement('span');
      p.className = 'pill';
      p.textContent = '#' + t;
      tags.appendChild(p);
    }
    body.appendChild(tags);
  }
  link.appendChild(body);
  el.appendChild(link);

  const actions = document.createElement('div');
  actions.className = 'card-actions';
  actions.append(
    iconBtn(a.favorite ? '★' : '☆', a.favorite ? 'Unfavorite' : 'Favorite', () => toggleFavorite(a), a.favorite),
    iconBtn(a.status === 'archived' ? '↩' : '✓', a.status === 'archived' ? 'Move to My List' : 'Archive', () => toggleArchive(a)),
    iconBtn('#', 'Edit tags', () => editTags(a)),
    iconBtn('🗑', 'Delete', () => deleteArticle(a))
  );
  const spacer = document.createElement('span');
  spacer.style.flex = '1';
  actions.insertBefore(spacer, actions.firstChild);
  const time = document.createElement('span');
  time.className = 'muted tiny';
  time.style.alignSelf = 'center';
  time.style.marginLeft = '6px';
  time.textContent = timeAgo(a.savedAt);
  actions.insertBefore(time, actions.firstChild);
  el.appendChild(actions);

  if (a.progress > 0.02 && a.status === 'unread') {
    const pr = document.createElement('div');
    pr.className = 'card-progress';
    const bar = document.createElement('div');
    bar.style.width = Math.round(a.progress * 100) + '%';
    pr.appendChild(bar);
    el.appendChild(pr);
  }
  return el;
}

function iconBtn(label, title, onClick, pressed) {
  const b = document.createElement('button');
  b.className = 'icon-btn';
  b.type = 'button';
  b.textContent = label;
  b.title = title;
  b.setAttribute('aria-label', title);
  if (pressed !== undefined) b.setAttribute('aria-pressed', String(!!pressed));
  b.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  return b;
}

// ---------------- actions (shared with reader) ----------------
export async function toggleFavorite(a) {
  a.favorite = !a.favorite;
  await db.put(a);
  await reload();
  return a;
}

export async function toggleArchive(a, silent) {
  const wasArchived = a.status === 'archived';
  a.status = wasArchived ? 'unread' : 'archived';
  if (!wasArchived) a.readAt = Date.now();
  await db.put(a);
  notifyChanged();
  await reload();
  if (!silent) {
    toast(wasArchived ? 'Moved to My List' : 'Archived', 'Undo', async () => {
      a.status = wasArchived ? 'archived' : 'unread';
      await db.put(a);
      notifyChanged();
      reload();
    });
  }
  return a;
}

export async function deleteArticle(a, after) {
  await db.remove(a.id);
  notifyChanged();
  await reload();
  if (after) after();
  toast('Deleted', 'Undo', async () => {
    await db.put(a);
    notifyChanged();
    reload();
  });
}

export function editTags(a) {
  return new Promise((resolve) => {
    const dlg = $('tagDialog');
    const input = $('tagDialogInput');
    input.value = a.tags.join(', ');
    dlg.returnValue = '';
    dlg.showModal();
    input.focus();
    dlg.addEventListener(
      'close',
      async () => {
        if (dlg.returnValue === 'ok') {
          a.tags = [...new Set(input.value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))];
          await db.put(a);
          await reload();
        }
        resolve(a);
      },
      { once: true }
    );
  });
}

// ---------------- fetching article text for link-only saves ----------------
export async function fetchArticle(a) {
  const res = await fetch(a.url, { credentials: 'omit', redirect: 'follow' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const type = res.headers.get('content-type') || '';
  if (/pdf/i.test(type)) {
    a.kind = 'pdf';
    a.needsFetch = false;
    await db.put(a);
    throw new Error('This is a PDF');
  }
  if (!/html/i.test(type)) throw new Error('Not an HTML page');
  const html = await res.text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  // eslint-disable-next-line no-undef
  const data = shelfExtract(doc, res.url || a.url);
  if (!data.contentHtml || data.wordCount < 30) throw new Error('No readable text found');
  Object.assign(a, {
    title: a.title && a.title !== a.url ? a.title : data.title,
    excerpt: a.excerpt || data.excerpt,
    byline: a.byline || data.byline,
    siteName: data.siteName || a.siteName,
    image: a.image || data.image,
    contentHtml: data.contentHtml,
    textContent: data.textContent,
    wordCount: data.wordCount,
    needsFetch: false,
  });
  await db.put(a);
  return a;
}

export async function requestOrigin(url) {
  try {
    const origin = new URL(url).origin + '/*';
    return await chrome.permissions.request({ origins: [origin] });
  } catch {
    return false;
  }
}

// ---------------- highlights view ----------------
function renderHighlights() {
  const list = $('hlList');
  list.innerHTML = '';
  const withHl = state.articles.filter((a) => a.highlights?.length);
  if (!withHl.length) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.innerHTML = '<strong>No highlights yet</strong><p>Select text while reading and press “Highlight”.</p>';
    list.appendChild(e);
    return;
  }
  for (const a of withHl) {
    const g = document.createElement('section');
    g.className = 'hl-group';
    const h = document.createElement('h3');
    const link = document.createElement('a');
    link.href = '#/read/' + a.id;
    link.textContent = a.title;
    h.appendChild(link);
    g.appendChild(h);
    for (const hl of a.highlights) {
      const q = document.createElement('blockquote');
      q.className = 'hl-item';
      const span = document.createElement('span');
      span.textContent = hl.quote;
      const del = document.createElement('button');
      del.title = 'Remove highlight';
      del.textContent = '×';
      del.addEventListener('click', async () => {
        a.highlights = a.highlights.filter((x) => x.id !== hl.id);
        await db.put(a);
        reload();
      });
      q.append(span, del);
      g.appendChild(q);
    }
    list.appendChild(g);
  }
}

$('exportHl').addEventListener('click', () => {
  const parts = ['# Shelf highlights\n'];
  for (const a of state.articles.filter((x) => x.highlights?.length)) {
    parts.push(`## [${a.title}](${a.url})\n\n` + a.highlights.map((h) => '> ' + h.quote.replace(/\n+/g, ' ')).join('\n\n'));
  }
  io.download('shelf-highlights.md', parts.join('\n\n') + '\n', 'text/markdown');
});

// ---------------- settings: import / export ----------------
async function renderSettings() {
  const pending = state.articles.filter((a) => a.needsFetch);
  $('fetchBox').hidden = pending.length === 0;
  $('pendingCount').textContent = pending.length;
  const { showBadge = true, autoArchive = false } = await chrome.storage.local.get(['showBadge', 'autoArchive']);
  $('prefBadge').checked = showBadge;
  $('prefAutoArchive').checked = autoArchive;
  $('version').textContent = 'Version ' + chrome.runtime.getManifest().version;
}

async function handleFiles(files) {
  const status = $('importStatus');
  let added = 0;
  let restored = 0;
  for (const file of files) {
    try {
      const text = await file.text();
      const { backup, items } = io.parseImport(file.name, text);
      if (backup) {
        for (const a of items) {
          if (a.contentHtml) a.contentHtml = sanitizeHtml(a.contentHtml);
          if (!a.id || !a.url) continue;
          a.normUrl = db.normalizeUrl(a.url);
          await db.put(a);
          restored++;
        }
      } else {
        added += await db.bulkImport(items);
      }
    } catch (e) {
      status.textContent = `Couldn’t read ${file.name}: ${e.message}`;
      return;
    }
  }
  status.textContent = restored
    ? `Restored ${restored} article${restored === 1 ? '' : 's'} from backup.`
    : added
      ? `Imported ${added} new link${added === 1 ? '' : 's'}. Duplicates were skipped.`
      : 'Nothing new to import — everything was already on your Shelf.';
  notifyChanged();
  await reload();
}

$('importFile').addEventListener('change', (e) => handleFiles([...e.target.files]).then(() => (e.target.value = '')));
const drop = $('drop');
drop.addEventListener('dragover', (e) => {
  e.preventDefault();
  drop.classList.add('over');
});
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  handleFiles([...e.dataTransfer.files]);
});

$('fetchAll').addEventListener('click', async () => {
  const granted = await chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => false);
  if (!granted) {
    $('importStatus').textContent = 'Permission was not granted — links stay as links. You can still open them individually.';
    return;
  }
  const btn = $('fetchAll');
  btn.disabled = true;
  const pending = state.articles.filter((a) => a.needsFetch);
  let done = 0;
  let failed = 0;
  const queue = [...pending];
  const worker = async () => {
    while (queue.length) {
      const a = queue.shift();
      try {
        await fetchArticle(a);
      } catch {
        failed++;
      }
      done++;
      btn.textContent = `Downloading… ${done}/${pending.length}`;
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  btn.disabled = false;
  btn.textContent = 'Download article text';
  $('importStatus').textContent = `Downloaded ${done - failed} article${done - failed === 1 ? '' : 's'}.` + (failed ? ` ${failed} couldn’t be converted (they stay as links).` : '');
  await reload();
});

const stamp = () => new Date().toISOString().slice(0, 10);
$('exportJson').addEventListener('click', () => io.download(`shelf-backup-${stamp()}.json`, io.toBackupJSON(state.articles), 'application/json'));
$('exportCsv').addEventListener('click', () => io.download(`shelf-links-${stamp()}.csv`, io.toCSV(state.articles), 'text/csv'));
$('exportHtml').addEventListener('click', () => io.download(`shelf-bookmarks-${stamp()}.html`, io.toBookmarksHTML(state.articles), 'text/html'));
$('exportMd').addEventListener('click', () => {
  const md = state.articles.map((a) => io.articleToMarkdown(a)).join('\n\n---\n\n');
  io.download(`shelf-articles-${stamp()}.md`, md, 'text/markdown');
});

$('prefBadge').addEventListener('change', async (e) => {
  await chrome.storage.local.set({ showBadge: e.target.checked });
  notifyChanged();
});
$('prefAutoArchive').addEventListener('change', (e) => chrome.storage.local.set({ autoArchive: e.target.checked }));

$('wipe').addEventListener('click', async () => {
  const n = state.articles.length;
  if (!n) return toast('Your Shelf is already empty.');
  const ok = confirm(`Permanently delete all ${n} saved articles, tags and highlights from this device?\n\nThis cannot be undone. Consider exporting a backup first.`);
  if (!ok) return;
  await db.clearAll();
  notifyChanged();
  await reload();
  toast('Everything deleted.');
});

// ---------------- routing ----------------
function showView(id) {
  for (const v of ['listView', 'readerView', 'highlightsView', 'settingsView']) $(v).hidden = v !== id;
  $('sidebar').classList.remove('open');
}

async function route() {
  const hash = location.hash || '#/';
  const [, path, arg] = hash.match(/^#\/([^/]*)\/?(.*)$/) || [];
  state.tag = null;
  if (path === 'read' && arg) {
    showView('readerView');
    state.view = 'reader';
    highlightNav();
    const ok = await openReader(arg);
    if (!ok) location.hash = '#/';
    return;
  }
  closeReader();
  if (path === 'settings') {
    state.view = 'settings';
    showView('settingsView');
    renderSettings();
  } else if (path === 'highlights') {
    state.view = 'highlights';
    showView('highlightsView');
    renderHighlights();
  } else {
    showView('listView');
    if (path === 'tag') {
      state.view = 'tag';
      state.tag = decodeURIComponent(arg);
    } else state.view = { archive: 'archive', favorites: 'favorites' }[path] || 'unread';
    renderList();
    window.scrollTo(0, 0);
  }
  highlightNav();
}

window.addEventListener('hashchange', route);

$('search').addEventListener('input', (e) => {
  state.search = e.target.value;
  renderList();
});
$('sort').addEventListener('change', (e) => {
  state.sort = e.target.value;
  localStorage.setItem('shelf.sort', state.sort);
  renderList();
});
$('dismissWelcome').addEventListener('click', () => {
  localStorage.setItem('shelf.welcomeDismissed', '1');
  if (location.hash === '#/welcome') location.hash = '#/';
  else $('welcome').hidden = true;
});
document.querySelectorAll('.menu-btn').forEach((b) => b.addEventListener('click', () => $('sidebar').classList.toggle('open')));

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select, dialog')) return;
  if (e.key === '/' && !$('listView').hidden) {
    e.preventDefault();
    $('search').focus();
  }
});

// Refresh when something is saved from another tab / the popup.
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'articles-changed') reload();
});
window.addEventListener('focus', () => {
  if ($('readerView').hidden) reload();
});

(async function init() {
  state.sort = localStorage.getItem('shelf.sort') || 'new';
  $('sort').value = state.sort;
  state.articles = await db.getAll();
  renderSidebar();
  await route();
})();
