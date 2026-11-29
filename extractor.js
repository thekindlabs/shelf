// Shelf article extractor — a small, dependency-free "readability" pass.
// Works on a live page (injected via chrome.scripting) or on a parsed Document
// (DOMParser in the library page). Output HTML is rebuilt from an allow-list,
// so no scripts, styles, event handlers or iframes ever reach the reader.

// eslint-disable-next-line no-unused-vars
var shelfExtract = function shelfExtract(doc, baseUrl) {
  doc = doc || document;
  baseUrl = baseUrl || doc.location?.href || '';

  const meta = (sel) => {
    const el = doc.querySelector(sel);
    return el ? (el.getAttribute('content') || '').trim() : '';
  };
  const text = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '');
  // Loose comparison: "Spotify — Song" == "Spotify—Song"
  const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const abs = (u) => {
    if (!u) return '';
    try {
      return new URL(u, baseUrl).href;
    } catch {
      return '';
    }
  };

  // ---------- metadata ----------
  const ogTitle = meta('meta[property="og:title"]') || meta('meta[name="twitter:title"]');
  const h1 = text(doc.querySelector('article h1, main h1, h1'));
  let title = ogTitle || h1 || text(doc.querySelector('title')) || baseUrl;
  const siteName = meta('meta[property="og:site_name"]') || meta('meta[name="application-name"]');
  if (siteName && title.endsWith(siteName)) title = title.slice(0, -siteName.length).replace(/[\s|–—\-:·]+$/, '');
  // "Article - Site" / "Article | Site": if the on-page <h1> is the start of the title, drop the site suffix.
  if (h1 && title !== h1 && title.startsWith(h1) && /^\s*[|–—\-:·]\s*.{1,60}$/.test(title.slice(h1.length))) title = h1;
  // Otherwise strip a trailing " - Hostname" style suffix (e.g. " - Wikipedia", " | BBC News").
  else {
    const host = (() => { try { return new URL(baseUrl).hostname.replace(/^www\./, '').split('.')[0]; } catch { return ''; } })();
    const m = title.match(/^(.{12,}?)\s+[|–—\-·]\s+([^|–—\-·]{2,40})$/);
    if (m && host && m[2].toLowerCase().replace(/\s+/g, '').includes(host.toLowerCase().slice(0, 5))) title = m[1];
  }

  const byline =
    meta('meta[name="author"]') ||
    meta('meta[property="article:author"]').replace(/^https?:\/\/\S+$/, '') ||
    text(doc.querySelector('[rel="author"], .byline, .author-name, [itemprop="author"]')).slice(0, 80);

  const excerpt =
    meta('meta[name="description"]') || meta('meta[property="og:description"]') || meta('meta[name="twitter:description"]');
  const image = abs(meta('meta[property="og:image"]') || meta('meta[name="twitter:image"]'));
  const published = meta('meta[property="article:published_time"]') || meta('meta[name="date"]');
  const lang = (doc.documentElement && doc.documentElement.getAttribute('lang')) || '';

  // ---------- find the main content container ----------
  const JUNK =
    /(^|[\s_-])(ad|ads|advert|banner|breadcrumb|comment|comments|cookie|consent|footer|header|menu|modal|nav|newsletter|outbrain|paywall|popup|promo|related|share|sharing|sidebar|social|sponsor|subscribe|taboola|toolbar|widget)([\s_-]|$)/i;
  // Always removed, whatever their size: citation lists, nav boxes, infoboxes, comment threads, edit links.
  const HARD_JUNK =
    /(^|[\s_-])(references|reflist|reference|refbegin|navbox|vertical-navbox|infobox|sidebar|hatnote|editsection|noprint|catlinks|printfooter|toc|ambox|metadata|sistersitebox|comments|comment-list|related-posts|related-articles|share-buttons|newsletter-signup)([\s_-]|$)/i;
  const POSITIVE = /(article|body|content|entry|main|post|story|text|blog)/i;
  // UI hints sites attach to images; never part of the article.
  const READTIME = /^\d+\s*min(ute)?s?\s*read/i;
  const HINT = /^(press enter or click to view image in full size|click to enlarge|tap to expand|click to expand)\.?$/i;

  const isJunk = (el) => {
    const sig = ((el.getAttribute('class') || '') + ' ' + (el.getAttribute('id') || '') + ' ' + (el.getAttribute('role') || '')).toLowerCase();
    return JUNK.test(sig) && !/(article|post-body|entry-content|story-body)/.test(sig);
  };

  const isHardJunk = (el) =>
    HARD_JUNK.test((el.getAttribute('class') || '') + ' ' + (el.getAttribute('id') || '') + ' ' + (el.getAttribute('role') || ''));

  // Well-known article containers first (Wikipedia/MediaWiki, WordPress, schema.org, common CMSs).
  const KNOWN = [
    '#mw-content-text > .mw-parser-output',
    'article [itemprop="articleBody"]',
    '[itemprop="articleBody"]',
    '.entry-content',
    '.post-content',
    '.article-body',
    '.article__body',
    '.story-body',
    '.post-body',
    '#article-body',
  ];
  let root = null;
  for (const sel of KNOWN) {
    const el = doc.querySelector(sel);
    if (el && el.querySelectorAll('p').length >= 2 && text(el).length > 400) {
      root = el;
      break;
    }
  }

  if (!root) {
    const articles = [...doc.querySelectorAll('article')];
    if (articles.length) {
      root = articles.sort((a, b) => text(b).length - text(a).length)[0];
      if (text(root).length < 400) root = null;
    }
  }

  if (!root) {
    // Score parents of paragraphs, readability-style.
    const scores = new Map();
    for (const p of doc.querySelectorAll('p, pre, blockquote')) {
      if (p.closest('li, aside, nav, footer')) continue;
      const t = text(p);
      if (t.length < 40) continue;
      let score = 1 + Math.min(Math.floor(t.length / 100), 3) + (t.split(',').length - 1);
      let node = p.parentElement;
      let level = 0;
      while (node && level < 3 && node !== doc.body) {
        const sig = (node.getAttribute('class') || '') + ' ' + (node.getAttribute('id') || '');
        let bonus = POSITIVE.test(sig) ? 5 : 0;
        if (isJunk(node)) bonus -= 15;
        scores.set(node, (scores.get(node) || 0) + score / (level + 1) + (level === 0 ? bonus : 0));
        node = node.parentElement;
        level++;
      }
    }
    let best = null;
    let bestScore = 0;
    for (const [node, score] of scores) {
      // penalise link-heavy containers
      const all = text(node).length || 1;
      const linkText = [...node.querySelectorAll('a')].reduce((n, a) => n + text(a).length, 0);
      const adjusted = score * (1 - linkText / all);
      if (adjusted > bestScore) {
        bestScore = adjusted;
        best = node;
      }
    }
    root = best || doc.querySelector('main, [role="main"]') || doc.body;
  }

  // ---------- rebuild clean HTML from an allow-list ----------
  const ALLOWED = new Set([
    'p', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code',
    'em', 'i', 'strong', 'b', 'a', 'img', 'figure', 'figcaption', 'br', 'hr',
    'table', 'thead', 'tbody', 'tr', 'th', 'td', 'sup', 'sub', 'mark', 'del', 's', 'u', 'small', 'dl', 'dt', 'dd',
  ]);
  const UNWRAP = new Set(['div', 'section', 'span', 'main', 'article', 'header', 'center', 'font', 'picture', 'abbr', 'time', 'cite', 'q', 'label', 'details', 'summary']);
  const DROP = new Set([
    'script', 'style', 'noscript', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'select', 'textarea',
    'nav', 'aside', 'footer', 'svg', 'canvas', 'video', 'audio', 'source', 'link', 'meta', 'template', 'dialog',
  ]);

  // Build output in an inert document so images don't load / nothing executes.
  const outDoc = doc.implementation.createHTMLDocument('');
  const out = outDoc.createElement('div');

  function pickImgSrc(img) {
    let src = img.getAttribute('src') || '';
    const lazy = img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.getAttribute('data-original');
    if ((!src || src.startsWith('data:')) && lazy) src = lazy;
    const srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset');
    if ((!src || src.startsWith('data:')) && srcset) src = srcset.split(',').pop().trim().split(/\s+/)[0];
    if (!src) {
      const pic = img.closest('picture');
      const s = pic && pic.querySelector('source[srcset]');
      if (s) src = s.getAttribute('srcset').split(',').pop().trim().split(/\s+/)[0];
    }
    return abs(src);
  }

  function walk(src, dest) {
    for (const child of src.childNodes) {
      if (child.nodeType === 3) {
        dest.appendChild(outDoc.createTextNode(child.textContent));
        continue;
      }
      if (child.nodeType !== 1) continue;
      const tag = child.tagName.toLowerCase();
      if (DROP.has(tag)) continue;
      if (child.getAttribute('aria-hidden') === 'true' || child.hidden) continue;
      const style = child.getAttribute('style') || '';
      if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(style)) continue;
      if (isHardJunk(child)) continue;
      // "Press enter or click to view image…" hints — skip the hint, never the image next to it.
      if (HINT.test(text(child)) && !child.querySelector('img')) continue;
      // Read-time / date lines like "9 min read · Feb 3, 2021", wherever they sit.
      if (READTIME.test(text(child)) && text(child).length < 60 && !child.querySelector('img')) continue;
      if (tag !== 'a' && tag !== 'img' && isJunk(child) && text(child).length < 1500) continue;

      if (tag === 'h1') {
        // the page title is shown separately; skip duplicate h1, demote others
        if (norm(text(child)) === norm(title)) continue;
        const h = outDoc.createElement('h2');
        walk(child, h);
        dest.appendChild(h);
        continue;
      }
      if (tag === 'img') {
        const s = pickImgSrc(child);
        if (!s || /^data:/.test(s)) continue;
        const w = parseInt(child.getAttribute('width') || '0', 10);
        if (w && w < 40) continue; // tracking pixels / icons
        const img = outDoc.createElement('img');
        img.setAttribute('src', s);
        img.setAttribute('alt', child.getAttribute('alt') || '');
        img.setAttribute('loading', 'lazy');
        dest.appendChild(img);
        continue;
      }
      if (ALLOWED.has(tag)) {
        const el = outDoc.createElement(tag);
        if (tag === 'a') {
          const href = abs(child.getAttribute('href'));
          if (href && /^https?:/i.test(href)) {
            el.setAttribute('href', href);
            el.setAttribute('target', '_blank');
            el.setAttribute('rel', 'noopener noreferrer');
          }
        }
        if ((tag === 'td' || tag === 'th') && child.getAttribute('colspan')) {
          el.setAttribute('colspan', String(parseInt(child.getAttribute('colspan'), 10) || 1));
        }
        walk(child, el);
        // drop empty blocks (but keep br/hr)
        if (!['br', 'hr'].includes(tag) && !el.textContent.trim() && !el.querySelector('img')) continue;
        dest.appendChild(el);
        continue;
      }
      if (UNWRAP.has(tag) || !ALLOWED.has(tag)) {
        // block-level wrappers: keep their content; turn text-only divs into paragraphs
        const isBlock = tag === 'div' || tag === 'section';
        const hasBlockChildren = child.querySelector && child.querySelector('p, div, ul, ol, h2, h3, h4, blockquote, pre, figure, table, img');
        if (isBlock && !hasBlockChildren && text(child).length > 0) {
          const p = outDoc.createElement('p');
          walk(child, p);
          if (p.textContent.trim()) dest.appendChild(p);
        } else {
          walk(child, dest);
        }
      }
    }
  }

  walk(root, out);
  cleanLeadingClutter(out);

  /** Remove header clutter before the first real paragraph: repeated title, topic-tag links,
   *  author links, "9 min read · Feb 3", "Follow", "Listen", "Share"… Images are kept. */
  function cleanLeadingClutter(container) {
    const tNorm = norm(title);
    const bNorm = norm(byline);
    // UI hint text some sites put next to every image — remove it anywhere in the article.
    for (const el of [...container.querySelectorAll('p, figcaption, span, div')]) {
      if (/^(press enter or click to view image in full size|click to enlarge|tap to expand)\.?$/i.test(text(el))) el.remove();
    }
    // Read-time lines ("9 min read · Feb 3, 2021") anywhere — as elements or loose text.
    for (const el of [...container.querySelectorAll('p, li, small, figcaption, h2, h3, h4, h5, h6, em, strong, b, i')]) {
      if (el.parentNode && READTIME.test(text(el)) && text(el).length < 60 && !el.querySelector('img')) el.remove();
    }
    const tw = outDoc.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const loose = [];
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      const v = n.textContent.replace(/\s+/g, ' ').trim();
      if (READTIME.test(v) && v.length < 60) loose.push(n);
    }
    loose.forEach((n) => {
      const parent = n.parentNode;
      n.remove();
      if (parent && parent !== container && !text(parent) && !parent.querySelector('img')) parent.remove();
    });

    let kept = 0;
    for (const el of [...container.children]) {
      const t = text(el);
      const tag = el.tagName.toLowerCase();
      if (tag === 'img' || tag === 'figure' || (!t && el.querySelector('img'))) continue;
      const linkLen = [...el.querySelectorAll('a')].reduce((n, a) => n + text(a).length, 0);
      const linkOnly = t && linkLen >= t.length * 0.9;
      const isMeta =
        t.length < 90 &&
        (/\d+\s*min(ute)?s?\s*read/i.test(t) ||
          /^[\d\s.,·•|kKmM+\-–—]+$/.test(t) || // clap / response counts, separators
          (bNorm && norm(t) === bNorm) ||
          /^(follow|listen|share|published in|member-only story|sign up|sign in|open in app)\b/i.test(t));
      if (!t || norm(t) === tNorm || (linkOnly && t.length < 90) || isMeta) {
        el.remove(); // removed items don't count toward the scan limit
        continue;
      }
      if (t.length >= 80 || /^h[2-6]$/.test(tag) || ++kept >= 6) break;
    }
  }

  // If the page title's lead image isn't in the body, keep it as cover only (handled by reader).
  const contentHtml = out.innerHTML.replace(/\n{3,}/g, '\n\n').trim();
  const textContent = text(out);
  const wordCount = textContent ? textContent.split(/\s+/).length : 0;

  return {
    url: baseUrl,
    title: title.slice(0, 300),
    byline: byline.slice(0, 120),
    siteName,
    excerpt: (excerpt || textContent.slice(0, 220)).slice(0, 400),
    image,
    published,
    lang,
    contentHtml,
    textContent,
    wordCount,
  };
};
