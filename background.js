// Shelf service worker: context menus, keyboard shortcut, saving, badge.
import * as db from './db.js';

const MENU_PAGE = 'shelf-save-page';
const MENU_LINK = 'shelf-save-link';
const MENU_LIBRARY = 'shelf-open-library';

chrome.runtime.onInstalled.addListener(async (details) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU_PAGE, title: 'Save page to Shelf', contexts: ['page', 'selection'] });
    chrome.contextMenus.create({ id: MENU_LINK, title: 'Save link to Shelf', contexts: ['link'] });
    chrome.contextMenus.create({ id: MENU_LIBRARY, title: 'Open Shelf library', contexts: ['action'] });
  });
  chrome.action.setBadgeBackgroundColor({ color: '#E2553D' });
  refreshBadge();
  if (details.reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('library.html#/welcome') });
  }
});

chrome.runtime.onStartup.addListener(refreshBadge);

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === MENU_PAGE && tab) {
    const res = await savePage(tab);
    flash(tab.id, res.ok ? '✓' : '!');
  } else if (info.menuItemId === MENU_LINK && info.linkUrl) {
    const res = await saveLink(info.linkUrl, info.selectionText);
    if (tab) flash(tab.id, res.ok ? '✓' : '!');
  } else if (info.menuItemId === MENU_LIBRARY) {
    openLibrary();
  }
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'save-page') return;
  if (!tab) [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  const res = await savePage(tab);
  flash(tab.id, res.ok ? '✓' : '!');
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg && msg.type) {
      case 'save-tab': {
        const tab = await chrome.tabs.get(msg.tabId);
        sendResponse(await savePage(tab));
        break;
      }
      case 'refresh-badge':
        await refreshBadge();
        sendResponse({ ok: true });
        break;
      default:
        sendResponse({ ok: false, error: 'unknown message' });
    }
  })();
  return true; // async response
});

/** Extract the readable article from a tab and store it. Falls back to a link-only save. */
export async function savePage(tab) {
  if (!tab || !/^https?:/i.test(tab.url || '')) {
    return { ok: false, error: 'Shelf can only save regular web pages (http/https).' };
  }
  let data = null;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['extractor.js'] });
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      // eslint-disable-next-line no-undef
      func: () => shelfExtract(document, location.href),
    });
    data = res && res.result;
  } catch (e) {
    // Restricted pages (Web Store, PDFs, some sites) — save the link only.
    data = null;
  }
  if (!data || !data.contentHtml || data.wordCount < 30) {
    const pdf = db.isPdfUrl(tab.url) || /\.pdf$/i.test(tab.title || '');
    data = {
      ...(data || {}),
      url: tab.url,
      title: pdf ? db.pdfTitle(tab.url, tab.title) : (data && data.title) || tab.title || tab.url,
      kind: pdf ? 'pdf' : 'article',
      contentHtml: '',
      textContent: '',
    };
  }
  data.url = tab.url;
  try {
    const { article, duplicate } = await db.saveExtracted(data);
    await refreshBadge();
    return { ok: true, id: article.id, duplicate, title: article.title, hasContent: !!article.contentHtml, kind: article.kind, tags: article.tags };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

async function saveLink(url, title) {
  if (!/^https?:/i.test(url)) return { ok: false };
  const { article, duplicate } = await db.saveExtracted({ url, title: title || url, contentHtml: '' }, { keepStatus: true });
  await refreshBadge();
  return { ok: true, id: article.id, duplicate };
}

export async function refreshBadge() {
  // Let any open library tab know the data changed.
  chrome.runtime.sendMessage({ type: 'articles-changed' }).catch(() => {});
  try {
    const { showBadge = true } = await chrome.storage.local.get('showBadge');
    const n = showBadge ? await db.unreadCount() : 0;
    await chrome.action.setBadgeText({ text: n ? (n > 999 ? '999+' : String(n)) : '' });
  } catch {
    /* ignore */
  }
}

function flash(_tabId, text) {
  // Briefly show ✓ / ! on the toolbar icon, then go back to the unread count.
  chrome.action.setBadgeText({ text });
  setTimeout(refreshBadge, 1500);
}

function openLibrary() {
  chrome.tabs.create({ url: chrome.runtime.getURL('library.html') });
}
