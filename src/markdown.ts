// Task descriptions and comments are stored as HTML (the admin's rich editor
// writes HTML, and the panels render it). Agents write Markdown, so tools
// convert it here. Everything is escaped first, so only the markup produced
// below can reach the stored HTML.

/** Text that is already HTML starts with a block tag, as the admin's editor writes it. */
const HTML_START = /^\s*<(p|h[1-6]|ul|ol|div|pre|blockquote|table)\b[^>]*>/i;

const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const SAFE_URL = /^(https?:\/\/|mailto:)/i;

/** Inline Markdown (code, links, bold, italic, strikethrough) on one escaped line. */
function inline(text: string): string {
  const codes: string[] = [];
  let out = escape(text).replace(/`([^`]+)`/g, (_m, code: string) => {
    codes.push(`<code>${code}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  out = out
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label: string, url: string) =>
      (SAFE_URL.test(url) ? `<a href="${url}">${label}</a>` : m))
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__(.+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_(?!\s)(.+?)(?<!\s)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(.+?)~~/g, '<s>$1</s>');
  return out.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => codes[Number(i)]);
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
 * Markdown to HTML. Text that already contains HTML markup is returned as is,
 * so callers can pass either; blank text becomes "".
 */
export function markdownToHtml(text: string): string {
  if (!text?.trim()) return '';
  if (HTML_START.test(text)) return text;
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
