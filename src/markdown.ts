// Task descriptions and comments are stored as HTML (the admin's rich editor
// writes HTML, and the panels render it). Agents write Markdown, so tools
// convert it here. Everything is escaped first, so only the markup produced
// below can reach the stored HTML.

/** Text that is already HTML starts with a block tag, as the admin's editor writes it. */
const HTML_START = /^\s*<(p|h[1-6]|ul|ol|div|pre|blockquote|table)\b[^>]*>/i;

const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const SAFE_URL = /^(https?:\/\/|mailto:)/i;

/** Bold, italic and strikethrough on escaped text. */
function emphasis(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__(.+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_(?!\s)(.+?)(?<!\s)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(.+?)~~/g, '<s>$1</s>');
}

/**
 * Inline Markdown on one line. Code, links and bare URLs are set aside before
 * emphasis runs, so a `_` or `*` inside them never becomes markup.
 */
function inline(text: string): string {
  const held: string[] = [];
  const hold = (html: string) => `\u0000${held.push(html) - 1}\u0000`;
  let out = escape(text)
    .replace(/`([^`]+)`/g, (_m, code: string) => hold(`<code>${code}</code>`))
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label: string, url: string) =>
      (SAFE_URL.test(url) ? hold(`<a href="${url}">${emphasis(label)}</a>`) : m))
    .replace(/\bhttps?:\/\/[^\s<]+/g, (url) => hold(url));
  out = emphasis(out);
  while (/\u0000\d+\u0000/.test(out)) out = out.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => held[Number(i)]);
  return out;
}

const ALLOWED_TAGS = new Set(['p', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'strong', 'em', 'b', 'i',
  'u', 's', 'a', 'code', 'pre', 'blockquote', 'hr', 'span', 'div', 'table', 'thead', 'tbody', 'tr', 'th', 'td']);
const DROPPED_WITH_CONTENT = /<(script|style|iframe|object|embed|svg|math|template|noscript)\b[\s\S]*?<\/\1\s*>/gi;
const TAG = /<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>/g;

/**
 * HTML given as is, reduced to formatting tags: no scripts, styles, event
 * handlers or attributes, except an http(s)/mailto href on links. Anything
 * that is not a recognised tag is escaped.
 */
export function sanitizeHtml(html: string): string {
  const held: string[] = [];
  const hold = (tag: string) => `\u0000${held.push(tag) - 1}\u0000`;
  const out = html.replace(DROPPED_WITH_CONTENT, '').replace(TAG, (_m, closing: string, name: string, attrs: string) => {
    const tag = name.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return '';
    if (closing) return hold(`</${tag}>`);
    if (tag === 'a') {
      const href = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
      const url = href ? (href[1] ?? href[2] ?? href[3]).trim() : '';
      return hold(SAFE_URL.test(url) ? `<a href="${url.replace(/"/g, '&quot;')}">` : '<a>');
    }
    return hold(`<${tag}>`);
  });
  return out.replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\u0000(\d+)\u0000/g, (_m, i: string) => held[Number(i)]);
}

const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const QUOTE = /^>\s?(.*)$/;

function listItem(text: string): string {
  const task = /^\[([ xX])\]\s+(.*)$/.exec(text);
  return task ? `<li>${task[1] === ' ' ? '☐' : '☑'} ${inline(task[2])}</li>` : `<li>${inline(text)}</li>`;
}

/**
 * Markdown to HTML. Text that already starts with an HTML block tag is only
 * sanitized, so callers can pass either; blank text becomes "".
 */
export function markdownToHtml(text: string): string {
  if (!text?.trim()) return '';
  if (HTML_START.test(text)) return sanitizeHtml(text);
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const html: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }
    if (/^```/.test(line.trim())) {
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i].trim())) code.push(lines[i++]);
      i += 1;
      html.push(`<pre><code>${escape(code.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const level = heading[1].length;
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      i += 1;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { html.push('<hr>'); i += 1; continue; }
    for (const [pattern, tag] of [[BULLET, 'ul'], [NUMBERED, 'ol']] as const) {
      if (pattern.test(line)) {
        const items: string[] = [];
        while (i < lines.length && pattern.test(lines[i])) items.push(listItem(pattern.exec(lines[i++])![1]));
        html.push(`<${tag}>${items.join('')}</${tag}>`);
        break;
      }
    }
    if (i < lines.length && lines[i] === line && QUOTE.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) quote.push(inline(QUOTE.exec(lines[i++])![1]));
      html.push(`<blockquote><p>${quote.join('<br>')}</p></blockquote>`);
      continue;
    }
    if (i < lines.length && lines[i] === line) {
      const para: string[] = [];
      while (i < lines.length && lines[i].trim() && !HEADING.test(lines[i]) && !BULLET.test(lines[i])
        && !NUMBERED.test(lines[i]) && !QUOTE.test(lines[i]) && !/^```/.test(lines[i].trim())) {
        para.push(inline(lines[i++].trim()));
      }
      html.push(`<p>${para.join('<br>')}</p>`);
    }
  }
  return html.join('');
}

/** Stored HTML as short plain text, for tool output. */
export function htmlToPlain(html: string): string {
  return html
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>|<\/(p|h[1-6]|div|blockquote|pre|ul|ol)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{2,}/g, '\n')
    .trim();
}
