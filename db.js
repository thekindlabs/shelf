// Shelf storage layer — IndexedDB, everything stays on this device.
// Shared by the service worker, popup and library pages (ES module).

const DB_NAME = 'shelf';
const DB_VERSION = 1;
const STORE = 'articles';

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('url', 'normUrl', { unique: false });
        store.createIndex('savedAt', 'savedAt', { unique: false });
        store.createIndex('status', 'status', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(mode, fn) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const store = t.objectStore(STORE);
        let result;
        Promise.resolve(fn(store)).then((r) => (result = r));
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      })
  );
}

function reqP(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const TRACKING_PARAMS = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ref$|ref_src$|igshid$|si$)/i;

export function normalizeUrl(url) {
  try {
    const u = new URL(url);
    u.hash = '';
    for (const key of [...u.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(key)) u.searchParams.delete(key);
    }
    let s = u.toString();
    if (s.endsWith('/')) s = s.slice(0, -1);
    return s.replace(/^http:/, 'https:');
  } catch {
    return url;
  }
}

/** True for links that point at a PDF (by extension or well-known PDF paths like arxiv.org/pdf/). */
export function isPdfUrl(url) {
  try {
    const u = new URL(url);
    return /\.pdf$/i.test(u.pathname) || /(^|\.)arxiv\.org$/i.test(u.hostname) && /^\/pdf\//.test(u.pathname);
  } catch {
    return false;
  }
}

/** Readable title for a PDF link: "1706.03762v7.pdf" → "1706.03762v7", "my-report_2024.pdf" → "my report 2024". */
export function pdfTitle(url, tabTitle) {
  if (tabTitle && !/^https?:\/\//i.test(tabTitle)) return tabTitle.replace(/\.pdf$/i, '');
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || '');
    return last.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() || url;
  } catch {
    return url;
  }
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function makeArticle(data) {
  const now = Date.now();
  return {
    id: newId(),
    url: data.url,
    normUrl: normalizeUrl(data.url),
    title: data.title || data.url,
    excerpt: data.excerpt || '',
    byline: data.byline || '',
    siteName: data.siteName || hostOf(data.url),
    image: data.image || '',
    contentHtml: data.contentHtml || '',
    textContent: data.textContent || '',
    wordCount: data.wordCount || 0,
    lang: data.lang || '',
    tags: data.tags || [],
    status: data.status || 'unread', // unread | archived
    favorite: !!data.favorite,
    savedAt: data.savedAt || now,
    updatedAt: now,
    readAt: null,
    progress: 0,
    summary: '',
    highlights: [], // { id, quote, note, createdAt }
    kind: data.kind || (isPdfUrl(data.url) ? 'pdf' : 'article'), // article | pdf
    needsFetch: !data.contentHtml && !(data.kind === 'pdf' || isPdfUrl(data.url)),
  };
}

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export async function getAll() {
  const items = await tx('readonly', (s) => reqP(s.getAll()));
  return items.sort((a, b) => b.savedAt - a.savedAt);
}

export function get(id) {
  return tx('readonly', (s) => reqP(s.get(id)));
}

export function findByUrl(url) {
  const norm = normalizeUrl(url);
  return tx('readonly', (s) => reqP(s.index('url').get(norm)));
}

export function put(article) {
  article.updatedAt = Date.now();
  return tx('readwrite', (s) => reqP(s.put(article))).then(() => article);
}

export async function update(id, patch) {
  const a = await get(id);
  if (!a) return null;
  Object.assign(a, patch);
  return put(a);
}

export function remove(id) {
  return tx('readwrite', (s) => reqP(s.delete(id)));
}

export function clearAll() {
  return tx('readwrite', (s) => reqP(s.clear()));
}

/** Save extracted page data. If the URL already exists, refresh its content instead of duplicating. */
export async function saveExtracted(data, extra = {}) {
  const existing = await findByUrl(data.url);
  if (existing) {
    if (data.contentHtml) {
      Object.assign(existing, {
        title: data.title || existing.title,
        excerpt: data.excerpt || existing.excerpt,
        byline: data.byline || existing.byline,
        siteName: data.siteName || existing.siteName,
        image: data.image || existing.image,
        contentHtml: data.contentHtml,
        textContent: data.textContent,
        wordCount: data.wordCount,
        needsFetch: false,
      });
    }
    // Upgrade link-only saves: better title (instead of the raw URL) and PDF detection.
    if (data.title && (!existing.title || existing.title === existing.url)) existing.title = data.title;
    if (data.kind === 'pdf' || (!existing.contentHtml && isPdfUrl(existing.url))) {
      existing.kind = 'pdf';
      existing.needsFetch = false;
    }
    if (existing.status === 'archived' && !extra.keepStatus) existing.status = 'unread';
    await put(existing);
    return { article: existing, duplicate: true };
  }
  const article = makeArticle({ ...data, ...extra });
  await put(article);
  return { article, duplicate: false };
}

/** Bulk insert for imports; skips URLs already saved. Returns count added. */
export async function bulkImport(items) {
  const existing = await getAll();
  const seen = new Set(existing.map((a) => a.normUrl));
  const toAdd = [];
  for (const item of items) {
    if (!item.url || !/^https?:/i.test(item.url)) continue;
    const norm = normalizeUrl(item.url);
    if (seen.has(norm)) continue;
    seen.add(norm);
    toAdd.push(makeArticle(item));
  }
  await tx('readwrite', (s) => {
    for (const a of toAdd) s.put(a);
  });
  return toAdd.length;
}

export async function unreadCount() {
  const all = await tx('readonly', (s) => reqP(s.index('status').count('unread')));
  return all;
}
