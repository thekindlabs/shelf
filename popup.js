import * as db from './db.js';

const $ = (id) => document.getElementById(id);
let article = null;

function show(state) {
  for (const s of ['saving', 'saved', 'error']) $('state-' + s).hidden = s !== state;
}

function libraryUrl(hash = '') {
  return chrome.runtime.getURL('library.html' + hash);
}

async function openTab(url) {
  await chrome.tabs.create({ url });
  window.close();
}

$('openLibrary').addEventListener('click', () => openTab(libraryUrl()));

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return fail('No active tab.');
  // Saving the library page itself makes no sense — just open it.
  if ((tab.url || '').startsWith(chrome.runtime.getURL(''))) return openTab(libraryUrl());

  const res = await chrome.runtime.sendMessage({ type: 'save-tab', tabId: tab.id });
  if (!res || !res.ok) return fail(res && res.error);

  article = await db.get(res.id);
  $('title').textContent = article.title;
  $('statusText').textContent = res.duplicate ? 'Already on your Shelf — refreshed' : 'Saved to Shelf';
  if (!res.hasContent) {
    $('note').hidden = false;
    $('note').textContent =
      res.kind === 'pdf'
        ? '📄 Saved as a PDF link — open it from your library anytime.'
        : 'Saved as a link — this page couldn’t be converted to an article.';
    $('readNow').textContent = 'Open in library';
  }
  $('favorite').setAttribute('aria-pressed', String(article.favorite));
  $('favorite').textContent = article.favorite ? '★' : '☆';
  renderTags();
  loadSuggestions();
  show('saved');
  $('tagInput').focus();
}

function fail(msg) {
  $('errorText').textContent = msg || 'Unknown error.';
  show('error');
}

function renderTags() {
  const box = $('tagBox');
  box.querySelectorAll('.chip').forEach((c) => c.remove());
  for (const t of article.tags) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = t;
    const x = document.createElement('button');
    x.type = 'button';
    x.setAttribute('aria-label', 'Remove tag ' + t);
    x.textContent = '×';
    x.addEventListener('click', async () => {
      article.tags = article.tags.filter((v) => v !== t);
      await db.put(article);
      renderTags();
    });
    chip.appendChild(x);
    box.insertBefore(chip, $('tagInput'));
  }
}

async function loadSuggestions() {
  const all = await db.getAll();
  const counts = new Map();
  for (const a of all) for (const t of a.tags) counts.set(t, (counts.get(t) || 0) + 1);
  const list = $('tagSuggestions');
  list.innerHTML = '';
  [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 30)
    .forEach(([t]) => {
      const o = document.createElement('option');
      o.value = t;
      list.appendChild(o);
    });
}

async function addTagsFromInput() {
  const input = $('tagInput');
  const parts = input.value
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!parts.length) return;
  for (const p of parts) if (!article.tags.includes(p)) article.tags.push(p);
  input.value = '';
  await db.put(article);
  renderTags();
}

$('tagInput').addEventListener('keydown', async (e) => {
  if (e.key === 'Enter' || e.key === ',') {
    e.preventDefault();
    await addTagsFromInput();
  } else if (e.key === 'Backspace' && !e.target.value && article.tags.length) {
    article.tags.pop();
    await db.put(article);
    renderTags();
  }
});
$('tagInput').addEventListener('blur', addTagsFromInput);

$('readNow').addEventListener('click', async () => {
  await addTagsFromInput();
  openTab(libraryUrl('#/read/' + article.id));
});

$('favorite').addEventListener('click', async () => {
  article.favorite = !article.favorite;
  await db.put(article);
  $('favorite').setAttribute('aria-pressed', String(article.favorite));
  $('favorite').textContent = article.favorite ? '★' : '☆';
});

$('remove').addEventListener('click', async () => {
  await db.remove(article.id);
  chrome.runtime.sendMessage({ type: 'refresh-badge' });
  $('statusText').textContent = 'Removed';
  $('title').style.textDecoration = 'line-through';
  setTimeout(() => window.close(), 700);
});

init().catch((e) => fail(String(e && e.message ? e.message : e)));
