// Shelf reader view: clean article, display settings, highlights, listen, on-device summary.
import * as db from './db.js';
import * as io from './io.js';
import { toggleFavorite, toggleArchive, deleteArticle, editTags, fetchArticle, requestOrigin, readingMinutes, toast } from './library.js';

const $ = (id) => document.getElementById(id);
let current = null;
let saveTimer = null;
let finished = false;

// ---------------- sanitising (defence in depth for imported backups) ----------------
const ALLOWED = new Set([
  'p', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'em', 'i', 'strong', 'b', 'a', 'img',
  'figure', 'figcaption', 'br', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'sup', 'sub', 'mark', 'del', 's', 'u',
  'small', 'dl', 'dt', 'dd',
]);
export function sanitizeHtml(html) {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const root = doc.body.firstElementChild;
  const clean = (node) => {
    for (const child of [...node.children]) {
      const tag = child.tagName.toLowerCase();
      if (!ALLOWED.has(tag)) {
        if (['script', 'style', 'iframe', 'object', 'embed', 'form', 'svg', 'math', 'template', 'link', 'meta', 'base'].includes(tag)) {
          child.remove();
        } else {
          clean(child);
          child.replaceWith(...child.childNodes);
        }
        continue;
      }
      for (const attr of [...child.attributes]) {
        const name = attr.name.toLowerCase();
        const keep =
          (tag === 'a' && name === 'href' && /^https?:/i.test(attr.value)) ||
          (tag === 'img' && name === 'src' && /^https?:/i.test(attr.value)) ||
          (tag === 'img' && name === 'alt') ||
          ((tag === 'td' || tag === 'th') && name === 'colspan');
        if (!keep) child.removeAttribute(attr.name);
      }
      if (tag === 'a') {
        child.setAttribute('target', '_blank');
        child.setAttribute('rel', 'noopener noreferrer');
      }
      if (tag === 'img') child.setAttribute('loading', 'lazy');
      clean(child);
    }
  };
  clean(root);
  return root.innerHTML;
}

// ---------------- display settings ----------------
const DEFAULT_DISPLAY = { size: 20, font: 'serif', theme: 'auto', width: 680 };
let display = { ...DEFAULT_DISPLAY };

async function loadDisplay() {
  const { reader } = await chrome.storage.local.get('reader');
  display = { ...DEFAULT_DISPLAY, ...(reader || {}) };
  applyDisplay();
}
function applyDisplay() {
  const v = $('readerView');
  v.style.setProperty('--r-size', display.size + 'px');
  v.style.setProperty('--r-width', display.width + 'px');
  v.classList.remove('theme-light', 'theme-sepia', 'theme-dark', 'font-sans', 'font-dyslexic');
  if (display.theme !== 'auto') v.classList.add('theme-' + display.theme);
  if (display.font !== 'serif') v.classList.add('font-' + display.font);
  document.querySelectorAll('[data-theme]').forEach((b) => b.classList.toggle('active', b.dataset.theme === display.theme));
  document.querySelectorAll('[data-font]').forEach((b) => b.classList.toggle('active', b.dataset.font === display.font));
}
function saveDisplay() {
  applyDisplay();
  chrome.storage.local.set({ reader: display });
}
$('rDisplay').addEventListener('click', () => ($('displayPanel').hidden = !$('displayPanel').hidden));
document.querySelectorAll('[data-size]').forEach((b) =>
  b.addEventListener('click', () => {
    display.size = Math.min(30, Math.max(14, display.size + Number(b.dataset.size)));
    saveDisplay();
  })
);
document.querySelectorAll('[data-width]').forEach((b) =>
  b.addEventListener('click', () => {
    display.width = Math.min(1000, Math.max(520, display.width + Number(b.dataset.width) * 60));
    saveDisplay();
  })
);
document.querySelectorAll('[data-font]').forEach((b) => b.addEventListener('click', () => ((display.font = b.dataset.font), saveDisplay())));
document.querySelectorAll('[data-theme]').forEach((b) =>
  b.addEventListener('click', () => {
    display.theme = display.theme === b.dataset.theme ? 'auto' : b.dataset.theme;
    saveDisplay();
  })
);

// ---------------- open / close ----------------
export async function openReader(id) {
  stopSpeaking();
  const a = await db.get(id);
  if (!a) return false;
  current = a;
  finished = false;
  await loadDisplay();
  $('displayPanel').hidden = true;
  render();
  // restore position
  requestAnimationFrame(() => {
    const max = document.documentElement.scrollHeight - innerHeight;
    window.scrollTo(0, a.progress > 0.02 && a.progress < 0.98 ? a.progress * max : 0);
  });
  return true;
}

export function closeReader() {
  stopSpeaking();
  if (current) persistProgress();
  current = null;
  $('hlBtn').hidden = true;
}

function render() {
  const a = current;
  document.title = a.title + ' · Shelf';
  const site = $('rSite');
  site.textContent = a.siteName || db.hostOf(a.url);
  site.href = a.url;
  $('rTitle').textContent = a.title;
  const bits = [];
  if (a.byline) bits.push(a.byline);
  const mins = readingMinutes(a);
  if (mins) bits.push(`${mins} min read`);
  bits.push('Saved ' + new Date(a.savedAt).toLocaleDateString());
  $('rMeta').textContent = bits.join(' · ');
  renderTagList();
  updateButtons();

  const body = $('rBody');
  body.innerHTML = '';
  if (a.contentHtml) {
    body.innerHTML = sanitizeHtml(a.contentHtml);
    // Hide images that fail to load (offline, moved, hot-link protected).
    body.querySelectorAll('img').forEach((img) => img.addEventListener('error', () => img.remove(), { once: true }));
    for (const hl of a.highlights || []) applyHighlight(body, hl);
  } else {
    body.appendChild(linkOnlyBlock());
  }
  $('rOriginal').href = a.url;
  $('rSummaryBox').hidden = !a.summary;
  if (a.summary) renderSummary(a.summary);
  setupSummaryButton();
}

function pdfBlock() {
  const box = document.createElement('div');
  box.className = 'link-only';
  const p = document.createElement('p');
  p.textContent = '📄 This is a PDF. Shelf keeps the link so you can find it again — it opens in Chrome’s PDF viewer.';
  const open = document.createElement('a');
  open.className = 'primary';
  open.href = current.url;
  open.target = '_blank';
  open.rel = 'noopener noreferrer';
  open.textContent = 'Open PDF';
  open.style.textDecoration = 'none';
  box.append(p, open);
  return box;
}

function linkOnlyBlock() {
  if (current.kind === 'pdf' || db.isPdfUrl(current.url)) return pdfBlock();
  const box = document.createElement('div');
  box.className = 'link-only';
  const p = document.createElement('p');
  p.textContent = 'This item was saved as a link, so there’s no article text yet.';
  const btn = document.createElement('button');
  btn.className = 'primary';
  btn.textContent = 'Download article text';
  btn.addEventListener('click', async () => {
    if (!(await requestOrigin(current.url))) {
      toast('Permission not granted — open the original instead.');
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Downloading…';
    try {
      await fetchArticle(current);
      render();
    } catch (e) {
      btn.disabled = false;
      btn.textContent = 'Try again';
      p.textContent = `Couldn’t convert this page (${e.message}). Some sites only work in the original.`;
    }
  });
  const open = document.createElement('a');
  open.className = 'ghost';
  open.href = current.url;
  open.target = '_blank';
  open.rel = 'noopener noreferrer';
  open.textContent = 'Open original';
  open.style.marginLeft = '8px';
  box.append(p, btn, open);
  return box;
}

function renderTagList() {
  const list = $('rTagList');
  list.innerHTML = '';
  for (const t of current.tags) {
    const link = document.createElement('a');
    link.className = 'pill';
    link.href = '#/tag/' + encodeURIComponent(t);
    link.textContent = '#' + t;
    list.appendChild(link);
  }
}

function updateButtons() {
  $('rFav').textContent = current.favorite ? '★' : '☆';
  $('rFav').setAttribute('aria-pressed', String(current.favorite));
  $('rArchive').textContent = current.status === 'archived' ? '↩' : '✓';
  $('rArchive').title = current.status === 'archived' ? 'Move back to My List' : 'Archive';
  $('rDone').textContent = current.status === 'archived' ? 'Move back to My List' : 'Done — archive it';
}

// ---------------- toolbar actions ----------------
$('rFav').addEventListener('click', async () => {
  if (!current) return;
  await toggleFavorite(current);
  updateButtons();
});
const archiveAndBack = async () => {
  if (!current) return;
  const wasArchived = current.status === 'archived';
  await toggleArchive(current);
  if (!wasArchived) location.hash = '#/';
  else updateButtons();
};
$('rArchive').addEventListener('click', archiveAndBack);
$('rDone').addEventListener('click', archiveAndBack);
$('rTags').addEventListener('click', async () => {
  if (!current) return;
  await editTags(current);
  renderTagList();
});
$('rDelete').addEventListener('click', () => current && deleteArticle(current, () => (location.hash = '#/')));
$('rMd').addEventListener('click', () => {
  if (!current) return;
  io.download(io.slugify(current.title) + '.md', io.articleToMarkdown(current), 'text/markdown');
});

document.addEventListener('keydown', (e) => {
  if ($('readerView').hidden || !current) return;
  if (e.target.closest('input, textarea, select, dialog') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape' || e.key === 'u') location.hash = '#/';
  else if (e.key === 'a') archiveAndBack();
  else if (e.key === 'f') $('rFav').click();
  else if (e.key === 'h' && pendingQuote) $('hlBtn').click();
});

// ---------------- reading progress ----------------
function persistProgress() {
  if (!current) return;
  const max = document.documentElement.scrollHeight - innerHeight;
  const p = max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 1;
  current.progress = p;
  db.update(current.id, { progress: p }).catch(() => {});
}
window.addEventListener(
  'scroll',
  () => {
    if (!current || $('readerView').hidden) return;
    const max = document.documentElement.scrollHeight - innerHeight;
    const p = max > 0 ? Math.min(1, scrollY / max) : 1;
    $('progressBar').style.width = p * 100 + '%';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistProgress, 400);
    if (p > 0.985 && !finished && current.contentHtml) {
      finished = true;
      chrome.storage.local.get('autoArchive').then(({ autoArchive }) => {
        if (autoArchive && current && current.status === 'unread') {
          toggleArchive(current).then(updateButtons);
        }
      });
    }
  },
  { passive: true }
);

// ---------------- highlights ----------------
let pendingQuote = '';

document.addEventListener('selectionchange', () => {
  if (!current || $('readerView').hidden) return;
  const sel = getSelection();
  const btn = $('hlBtn');
  if (!sel.rangeCount || sel.isCollapsed) {
    btn.hidden = true;
    pendingQuote = '';
    return;
  }
  const range = sel.getRangeAt(0);
  if (!$('rBody').contains(range.commonAncestorContainer)) {
    btn.hidden = true;
    return;
  }
  const text = sel.toString().trim();
  if (text.length < 3) {
    btn.hidden = true;
    return;
  }
  pendingQuote = text;
  const rect = range.getBoundingClientRect();
  btn.style.left = Math.max(8, rect.left + rect.width / 2 - 45 + scrollX) + 'px';
  btn.style.top = rect.top + scrollY - 42 + 'px';
  btn.hidden = false;
});

$('hlBtn').addEventListener('mousedown', (e) => e.preventDefault()); // keep selection
$('hlBtn').addEventListener('click', async () => {
  if (!current || !pendingQuote) return;
  const hl = { id: db.newId(), quote: pendingQuote, note: '', createdAt: Date.now() };
  current.highlights = [...(current.highlights || []), hl];
  await db.put(current);
  getSelection().removeAllRanges();
  $('hlBtn').hidden = true;
  if (!applyHighlight($('rBody'), hl)) toast('Saved highlight (couldn’t mark it in place).');
  pendingQuote = '';
});

$('rBody').addEventListener('click', async (e) => {
  const mark = e.target.closest('mark.shelf-hl');
  if (!mark || !current) return;
  if (!getSelection().isCollapsed) return;
  if (!confirm('Remove this highlight?')) return;
  const id = mark.dataset.hl;
  current.highlights = current.highlights.filter((h) => h.id !== id);
  await db.put(current);
  $('rBody').querySelectorAll(`mark[data-hl="${CSS.escape(id)}"]`).forEach((m) => m.replaceWith(...m.childNodes));
  $('rBody').normalize();
});

/** Wrap the text matching hl.quote in <mark> elements. Matching ignores whitespace, so it works across paragraphs. */
export function applyHighlight(root, hl) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  const map = []; // index in squashed string → [nodeIdx, offset]
  let squashed = '';
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const idx = nodes.push(n) - 1;
    const t = n.textContent;
    for (let i = 0; i < t.length; i++) {
      if (!/\s/.test(t[i])) {
        squashed += t[i];
        map.push([idx, i]);
      }
    }
  }
  const needle = hl.quote.replace(/\s+/g, '');
  if (!needle) return false;
  const start = squashed.indexOf(needle);
  if (start < 0) return false;
  const end = start + needle.length - 1;
  const [sNode, sOff] = map[start];
  const [eNode, eOff] = map[end];
  for (let i = eNode; i >= sNode; i--) {
    const node = nodes[i];
    const from = i === sNode ? sOff : 0;
    const to = i === eNode ? eOff + 1 : node.textContent.length;
    if (!node.textContent.slice(from, to).trim()) continue;
    const range = document.createRange();
    range.setStart(node, from);
    range.setEnd(node, to);
    const mark = document.createElement('mark');
    mark.className = 'shelf-hl';
    mark.dataset.hl = hl.id;
    mark.title = 'Click to remove highlight';
    range.surroundContents(mark);
  }
  return true;
}

// ---------------- listen (text to speech) ----------------
let speaking = false;
function stopSpeaking() {
  speaking = false;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  document.querySelectorAll('.speaking').forEach((el) => el.classList.remove('speaking'));
  $('rListen').textContent = '🔊';
  $('rListen').title = 'Listen (text to speech)';
}
$('rListen').addEventListener('click', () => {
  if (!('speechSynthesis' in window)) return toast('Text to speech isn’t available in this browser.');
  if (speaking) return stopSpeaking();
  if (!current || !current.contentHtml) return toast('Nothing to read aloud yet.');
  const blocks = [$('rTitle'), ...$('rBody').querySelectorAll('p, h2, h3, h4, li, blockquote, figcaption')].filter(
    (el) => el.textContent.trim() && !el.querySelector('p, li')
  );
  // start from the first block visible on screen
  let i = Math.max(0, blocks.findIndex((el) => el.getBoundingClientRect().bottom > 80));
  speaking = true;
  $('rListen').textContent = '⏹';
  $('rListen').title = 'Stop listening';
  const next = () => {
    if (!speaking || i >= blocks.length) return stopSpeaking();
    const el = blocks[i++];
    document.querySelectorAll('.speaking').forEach((x) => x.classList.remove('speaking'));
    el.classList.add('speaking');
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const u = new SpeechSynthesisUtterance(el.textContent.trim());
    if (current.lang) u.lang = current.lang;
    u.rate = 1.05;
    u.onend = next;
    u.onerror = () => stopSpeaking();
    speechSynthesis.speak(u);
  };
  speechSynthesis.cancel();
  next();
});

// ---------------- on-device summary (Chrome built-in AI) ----------------
async function setupSummaryButton() {
  const btn = $('rSummary');
  btn.hidden = true;
  if (!current || !current.contentHtml || current.summary) return;
  if (!('Summarizer' in self)) return;
  try {
    const avail = await self.Summarizer.availability();
    btn.hidden = avail === 'unavailable';
  } catch {
    btn.hidden = true;
  }
}

let summaryRun = 0;
$('rSummary').addEventListener('click', async () => {
  if (!current) return;
  const article = current; // the reader may switch articles while we wait
  const run = ++summaryRun;
  const btn = $('rSummary');
  const say = (msg) => {
    if (current === article && run === summaryRun) $('rSummaryText').textContent = msg;
  };
  $('rSummaryBox').hidden = false;
  say('Preparing the on-device model…');
  btn.disabled = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    const summarizer = await self.Summarizer.create({
      type: 'key-points',
      format: 'markdown',
      length: 'medium',
      sharedContext: 'An article saved to read later.',
      signal: controller.signal,
      monitor(m) {
        m.addEventListener('downloadprogress', (e) => {
          const pct = Math.round(e.loaded * 100);
          say(pct >= 100 ? 'Model downloaded — getting it ready…' : `Downloading the on-device model… ${pct}% (one time only)`);
        });
      },
    });
    say('Summarizing…');
    // Keep the input inside the model's limit (long articles can exceed it and stall).
    let text = article.textContent.slice(0, 12000);
    if (summarizer.inputQuota && summarizer.measureInputUsage) {
      while (text.length > 1500 && (await summarizer.measureInputUsage(text)) > summarizer.inputQuota * 0.9) {
        text = text.slice(0, Math.floor(text.length * 0.75));
      }
    }
    const summary = await summarizer.summarize(text, { context: `Title: ${article.title}`, signal: controller.signal });
    summarizer.destroy?.();
    article.summary = summary.trim();
    await db.update(article.id, { summary: article.summary });
    if (current === article) {
      renderSummary(article.summary);
      btn.hidden = true;
    }
  } catch (e) {
    say(
      controller.signal.aborted
        ? 'This is taking too long. Click ✨ to try again — the first run after the download is often slow.'
        : 'Couldn’t summarize on this device: ' + (e.message || e)
    );
  } finally {
    clearTimeout(timer);
    btn.disabled = false;
  }
});

function renderSummary(md) {
  const box = $('rSummaryText');
  box.innerHTML = '';
  const lines = md.split('\n').map((l) => l.trim()).filter(Boolean);
  const bullets = lines.filter((l) => /^[-*•]\s+/.test(l));
  const inline = (s) => {
    const frag = document.createDocumentFragment();
    s.split(/(\*\*[^*]+\*\*)/).forEach((part) => {
      if (/^\*\*[^*]+\*\*$/.test(part)) {
        const b = document.createElement('strong');
        b.textContent = part.slice(2, -2);
        frag.appendChild(b);
      } else frag.appendChild(document.createTextNode(part));
    });
    return frag;
  };
  if (bullets.length) {
    const ul = document.createElement('ul');
    for (const l of bullets) {
      const li = document.createElement('li');
      li.appendChild(inline(l.replace(/^[-*•]\s+/, '')));
      ul.appendChild(li);
    }
    box.appendChild(ul);
  } else {
    for (const l of lines) {
      const p = document.createElement('p');
      p.style.margin = '0 0 .5em';
      p.appendChild(inline(l));
      box.appendChild(p);
    }
  }
  $('rSummaryBox').hidden = false;
}
