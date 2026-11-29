// Shelf import / export — parsers for Pocket, Omnivore, Instapaper, bookmarks, Shelf backups.
// Pure functions (except those taking a DOMParser), so they're easy to test.

// ---------------- CSV ----------------
export function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

function csvEscape(v) {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toMillis(v) {
  if (v == null || v === '') return Date.now();
  if (typeof v === 'number' || /^\d+$/.test(String(v))) {
    const n = Number(v);
    return n < 1e12 ? n * 1000 : n; // seconds → ms
  }
  const t = Date.parse(v);
  return Number.isNaN(t) ? Date.now() : t;
}

function splitTags(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v.map((t) => (typeof t === 'string' ? t : t && t.name)).filter(Boolean).map((t) => t.trim().toLowerCase());
  return String(v)
    .split(/[|,]/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
}

/** Pocket CSV (title,url,time_added,tags,status), Instapaper CSV (URL,Title,Selection,Folder,Timestamp), or any CSV with a url column. */
export function fromCSV(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names) => names.map((n) => header.indexOf(n)).find((i) => i >= 0) ?? -1;
  const iUrl = col('url', 'link', 'href', 'given_url', 'resolved_url');
  if (iUrl < 0) throw new Error('No “url” column found in this CSV.');
  const iTitle = col('title', 'name', 'resolved_title', 'given_title');
  const iTime = col('time_added', 'timestamp', 'saved_at', 'savedat', 'date', 'created');
  const iTags = col('tags', 'labels');
  const iStatus = col('status', 'state');
  const iFolder = col('folder');
  const iSel = col('selection');
  const iFav = col('favorite', 'starred');
  return rows.slice(1).map((r) => {
    const status = (iStatus >= 0 ? r[iStatus] : '').toLowerCase();
    const folder = (iFolder >= 0 ? r[iFolder] : '').toLowerCase();
    const tags = iTags >= 0 ? splitTags(r[iTags]) : [];
    if (folder && !['unread', 'archive', 'starred'].includes(folder)) tags.push(folder);
    return {
      url: (r[iUrl] || '').trim(),
      title: iTitle >= 0 ? r[iTitle] : '',
      savedAt: toMillis(iTime >= 0 ? r[iTime] : ''),
      tags,
      status: /^(archive|archived|read)$/.test(status) || folder === 'archive' ? 'archived' : 'unread',
      favorite: folder === 'starred' || (iFav >= 0 && /^(1|true|yes)$/i.test(r[iFav] || '')),
      excerpt: iSel >= 0 ? r[iSel] || '' : '',
    };
  });
}

/** Pocket ril_export.html or any Netscape bookmarks file. Needs a DOMParser. */
export function fromHTML(text, parser = new DOMParser()) {
  const doc = parser.parseFromString(text, 'text/html');
  const items = [];
  // Pocket groups links under <h1>Unread</h1> / <h1>Read Archive</h1>
  let archived = false;
  const walker = doc.querySelectorAll('h1, h3, a[href]');
  for (const el of walker) {
    if (el.tagName === 'H1') {
      archived = /archive|read/i.test(el.textContent) && !/unread/i.test(el.textContent);
      continue;
    }
    if (el.tagName === 'H3') continue;
    const href = el.getAttribute('href');
    if (!/^https?:/i.test(href || '')) continue;
    items.push({
      url: href,
      title: (el.textContent || '').trim(),
      savedAt: toMillis(el.getAttribute('time_added') || el.getAttribute('add_date')),
      tags: splitTags(el.getAttribute('tags')),
      status: archived ? 'archived' : 'unread',
    });
  }
  return items;
}

/** Shelf backup, Omnivore export, Raindrop/Readwise-style JSON, or a plain array of URLs. */
export function fromJSON(text) {
  const data = JSON.parse(text.replace(/^﻿/, ''));
  if (data && data.app === 'shelf' && Array.isArray(data.articles)) {
    return { backup: true, items: data.articles };
  }
  let arr = Array.isArray(data) ? data : data.items || data.articles || data.bookmarks || data.list;
  if (arr && !Array.isArray(arr) && typeof arr === 'object') arr = Object.values(arr); // Pocket API style { list: { id: {...} } }
  if (!Array.isArray(arr)) throw new Error('Unrecognised JSON format.');
  const items = arr
    .map((o) => {
      if (typeof o === 'string') return { url: o };
      const url = o.url || o.originalArticleUrl || o.link || o.href || o.given_url || o.resolved_url || o.source_url;
      const state = String(o.state || o.status || '').toLowerCase();
      return {
        url,
        title: o.title || o.resolved_title || o.given_title || '',
        excerpt: o.description || o.excerpt || o.summary || '',
        byline: o.author || '',
        image: o.thumbnail || o.image || o.cover || o.top_image_url || '',
        savedAt: toMillis(o.savedAt || o.saved_at || o.time_added || o.created || o.createdAt),
        tags: splitTags(o.labels || o.tags),
        status: /archiv/.test(state) || o.archived === true || o.isArchived === true ? 'archived' : 'unread',
        favorite: !!(o.favorite || o.starred || o.important),
      };
    })
    .filter((o) => o.url);
  return { backup: false, items };
}

export function parseImport(name, text, parser) {
  const lower = name.toLowerCase();
  const trimmed = text.trim();
  if (lower.endsWith('.json') || /^[[{]/.test(trimmed)) return fromJSON(text);
  if (lower.endsWith('.html') || lower.endsWith('.htm') || /^<!doctype|^<html|<a\s/i.test(trimmed)) {
    return { backup: false, items: fromHTML(text, parser) };
  }
  if (lower.endsWith('.csv')) return { backup: false, items: fromCSV(text) };
  // plain text: one URL per line
  const urls = trimmed.split(/\s+/).filter((u) => /^https?:\/\//i.test(u));
  return { backup: false, items: urls.map((url) => ({ url })) };
}

// ---------------- exports ----------------
export function toBackupJSON(articles) {
  return JSON.stringify({ app: 'shelf', version: 1, exportedAt: new Date().toISOString(), articles }, null, 2);
}

export function toCSV(articles) {
  const lines = ['title,url,time_added,tags,status,favorite'];
  for (const a of articles) {
    lines.push(
      [a.title, a.url, Math.floor(a.savedAt / 1000), a.tags.join('|'), a.status === 'archived' ? 'archive' : 'unread', a.favorite ? 1 : 0]
        .map(csvEscape)
        .join(',')
    );
  }
  return lines.join('\n');
}

const escHtml = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function toBookmarksHTML(articles) {
  const out = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Shelf</TITLE>',
    '<H1>Shelf</H1>',
    '<DL><p>',
  ];
  for (const a of articles) {
    out.push(
      `  <DT><A HREF="${escHtml(a.url)}" ADD_DATE="${Math.floor(a.savedAt / 1000)}" TAGS="${escHtml(a.tags.join(','))}">${escHtml(a.title)}</A>`
    );
  }
  out.push('</DL><p>');
  return out.join('\n');
}

/** Minimal HTML → Markdown for the allow-listed tags the extractor produces. */
export function htmlToMarkdown(html, parser = new DOMParser()) {
  const doc = parser.parseFromString(`<div>${html}</div>`, 'text/html');
  const root = doc.body.firstElementChild;
  const inline = (node) => [...node.childNodes].map(conv).join('');
  function conv(node) {
    if (node.nodeType === 3) return node.textContent.replace(/\s+/g, ' ');
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toLowerCase();
    const inner = () => inline(node).trim();
    switch (tag) {
      case 'h2': return `\n\n## ${inner()}\n\n`;
      case 'h3': return `\n\n### ${inner()}\n\n`;
      case 'h4': case 'h5': case 'h6': return `\n\n#### ${inner()}\n\n`;
      case 'p': return `\n\n${inner()}\n\n`;
      case 'br': return '  \n';
      case 'hr': return '\n\n---\n\n';
      case 'strong': case 'b': { const t = inner(); return t ? `**${t}**` : ''; }
      case 'em': case 'i': { const t = inner(); return t ? `*${t}*` : ''; }
      case 'del': case 's': return `~~${inner()}~~`;
      case 'code': return node.closest('pre') ? node.textContent : '`' + node.textContent + '`';
      case 'pre': return '\n\n```\n' + node.textContent.replace(/\n+$/, '') + '\n```\n\n';
      case 'a': { const t = inner(); const h = node.getAttribute('href'); return h ? `[${t || h}](${h})` : t; }
      case 'img': return `\n\n![${node.getAttribute('alt') || ''}](${node.getAttribute('src')})\n\n`;
      case 'blockquote': return '\n\n' + inner().split('\n').map((l) => '> ' + l).join('\n') + '\n\n';
      case 'ul': case 'ol': {
        const items = [...node.children].filter((c) => c.tagName === 'LI');
        return '\n\n' + items.map((li, i) => (tag === 'ol' ? `${i + 1}. ` : '- ') + inline(li).trim().replace(/\n+/g, ' ')).join('\n') + '\n\n';
      }
      case 'figcaption': return `\n*${inner()}*\n`;
      case 'mark': return `==${inner()}==`;
      case 'table': {
        const rows = [...node.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => inline(c).trim().replace(/\|/g, '\\|')));
        if (!rows.length) return '';
        const w = Math.max(...rows.map((r) => r.length));
        const line = (r) => '| ' + Array.from({ length: w }, (_, i) => r[i] || '').join(' | ') + ' |';
        return '\n\n' + [line(rows[0]), '| ' + Array(w).fill('---').join(' | ') + ' |', ...rows.slice(1).map(line)].join('\n') + '\n\n';
      }
      default: return inline(node);
    }
  }
  return conv(root).replace(/^[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

export function articleToMarkdown(a, parser) {
  const fm = [
    '---',
    `title: ${JSON.stringify(a.title)}`,
    `url: ${a.url}`,
    a.byline ? `author: ${JSON.stringify(a.byline)}` : null,
    `saved: ${new Date(a.savedAt).toISOString()}`,
    a.tags.length ? `tags: [${a.tags.map((t) => JSON.stringify(t)).join(', ')}]` : null,
    '---',
  ].filter(Boolean);
  const parts = [fm.join('\n'), `# ${a.title}`];
  if (a.highlights && a.highlights.length) {
    parts.push('## Highlights\n\n' + a.highlights.map((h) => '> ' + h.quote.replace(/\s+/g, ' ') + (h.note ? `\n\n${h.note}` : '')).join('\n\n'));
  }
  if (a.summary) parts.push('## Summary\n\n' + a.summary);
  parts.push(a.contentHtml ? htmlToMarkdown(a.contentHtml, parser) : `[Read the original](${a.url})`);
  return parts.join('\n\n') + '\n';
}

export function download(filename, text, type = 'text/plain') {
  const blob = new Blob([text], { type: type + ';charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function slugify(s) {
  return String(s || 'article').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'article';
}
