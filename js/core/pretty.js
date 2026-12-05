// Dec 6 — Pretty text: pasted notes look the way they did where you copied them.
//
// 1. Paste: copying from ChatGPT, Claude, Docs, Notion or a web page keeps its shape. Lists keep their
//    bullets and numbers, nested steps keep their indent, headings and **bold** survive, as plain
//    markdown-style text. Applies to every textarea and editable note in Architect.
// 2. Display: every place that shows written text (chats, notes, cards, task notes, board text, comments…)
//    shows that text formatted: bullets, numbered and nested lists with hanging indents, headings, quotes,
//    bold / italic / `code`, ~~strike~~, links and line breaks. The saved text is never changed, and
//    clicking into an editable note gives you the raw text back to edit.
//
// Everything is built with DOM nodes and textContent, so nothing pasted can run.

/* --------------------------------------------------------------------------------------------- */
/* Where formatted text is shown. Elements must hold the text directly (buttons / icons beside it are fine). */
export const PRETTY_TARGETS = [
  '.sc-text',            // Side Chat + Variables notes (bubbleRow)
  '.ch-bubble',          // Space chat / object chats
  '.vr-msg-text',
  '.vr-fv-note-text',    // Free View note cards
  '.fi-frag-text',       // Fleeting Moments story cards
  '.ptask-note', '.ppr-note',                            // Path task notes
  '.px-card-detail > p', '.px-text', '.px-msg-body > p', '.px-attempt > p', // Parasites
  '.tk-note-text', '.tk-msg-body > p',                   // Tracker
  '.tw-att-body',
  '.uf-note-text', '.uf-res',                            // Updates canvas
  '.zn-text',                                            // Zones
  '.lbx-cap', '.vc-bubble', '.km-bubble',
  '.el-txt',                                             // Blueprint text, stickies, shapes
].join(',');

const ALLOWED_KIDS = new Set(['BUTTON', 'svg', 'IMG', 'TIME', 'INPUT']); // decorations that may sit next to the text

/* --------------------------------------------------------------------------------------------- */
/* Line grammar */
const RX_BULLET = /^([*+\-•·▪◦‣●○■□–])[ \t ]+(.*)$/;
const RX_NUM = /^(\d{1,3}[.)]|[a-zA-Z][.)])[ \t ]+(.*)$/;
const RX_HEAD = /^(#{1,6})[ \t]+(.*?)[ \t#]*$/;
const RX_QUOTE = /^>[ \t]?(.*)$/;
const RX_HR = /^([-*_])([ \t]*\1){2,}[ \t]*$/;
const RX_FENCE = /^(```|~~~)/;
const RX_TASK = /^\[([ xX])\][ \t]+(.*)$/;

const LOOKS = [
  /^[ \t]*([*+\-•·▪◦‣●○■–]|\d{1,3}[.)])[ \t ]+\S/m,
  /^[ \t]*#{1,6}[ \t]+\S/m,
  /^[ \t]*>[ \t]?\S/m,
  /^```/m,
  /\*\*\S(?:[^\n]*?\S)?\*\*/,
  /__\S(?:[^\n]*?\S)?__/,
  /(?:^|[^\w*])\*[^\s*][^*\n]*?[^\s*]?\*(?!\w)/,
  /`[^`\n]+`/,
  /~~\S[^\n]*?~~/,
  /\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)/,
  /https?:\/\/\S/,
];

/** True when text has line breaks or markdown-style structure worth formatting. */
export function looksPretty(text) {
  const t = String(text || '');
  if (!t.trim()) return false;
  if (/\n\s*\S/.test(t.trim())) return true;
  return LOOKS.some((r) => r.test(t));
}

const indentOf = (s) => {
  let n = 0;
  for (const c of s) { if (c === ' ' || c === ' ') n++; else if (c === '\t') n += 4; else break; }
  return n;
};

/* --------------------------------------------------------------------------------------------- */
/* Inline: **bold**, __bold__, *italic*, _italic_, `code`, ~~strike~~, [text](url), bare links */
const RX_INLINE = new RegExp([
  '(`+)([^`\\n]+?)\\1',                                                  // 1,2 code
  '\\*\\*(?=\\S)([^\\n]+?)(?<=\\S)\\*\\*',                                 // 3 bold
  '(?<![\\w])__(?=\\S)([^\\n]+?)(?<=\\S)__(?![\\w])',                       // 4 bold
  '~~(?=\\S)([^\\n]+?)(?<=\\S)~~',                                         // 5 strike
  '(?<![\\w*])\\*(?=[^\\s*])([^*\\n]+?)(?<=[^\\s*])\\*(?![\\w*])',          // 6 italic
  '(?<![\\w_])_(?=[^\\s_])([^_\\n]+?)(?<=[^\\s_])_(?![\\w_])',              // 7 italic
  '\\[([^\\]\\n]+)\\]\\((https?:\\/\\/[^\\s)]+)\\)',                       // 8,9 link
  '(https?:\\/\\/[^\\s<>"\']*[^\\s<>"\'.,;:!?)\\]}])',                      // 10 bare url
].join('|'), 'g');

function link(href, label) {
  const a = document.createElement('a');
  a.className = 'pt-a';
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = label;
  a.addEventListener('pointerdown', (e) => e.stopPropagation());
  a.addEventListener('click', (e) => e.stopPropagation()); // open the link, not the card/editor under it
  return a;
}

function inline(text, into, depth = 0) {
  const s = String(text);
  if (depth > 4) { into.append(s); return into; }
  let last = 0;
  RX_INLINE.lastIndex = 0;
  for (let m; (m = RX_INLINE.exec(s));) {
    if (m.index > last) into.append(s.slice(last, m.index));
    last = m.index + m[0].length;
    let el;
    if (m[2] != null) { el = document.createElement('code'); el.className = 'pt-code'; el.textContent = m[2]; }
    else if (m[3] != null || m[4] != null) { el = document.createElement('strong'); inline(m[3] ?? m[4], el, depth + 1); }
    else if (m[5] != null) { el = document.createElement('s'); inline(m[5], el, depth + 1); }
    else if (m[6] != null || m[7] != null) { el = document.createElement('em'); inline(m[6] ?? m[7], el, depth + 1); }
    else if (m[8] != null) el = link(m[9], m[8]);
    else if (m[10] != null) el = link(m[10], m[10]);
    into.append(el);
    RX_INLINE.lastIndex = last; // nested calls share the regex
  }
  if (last < s.length) into.append(s.slice(last));
  return into;
}

const div = (cls, style) => { const d = document.createElement('div'); d.className = cls; if (style) d.setAttribute('style', style); return d; };
const MARKS = ['•', '◦', '▪'];

/** Build the formatted DOM for a piece of text. Returns a <span class="pt-md"> (display: block). */
export function prettyNode(text) {
  const root = document.createElement('span');
  root.className = 'pt-md';
  const lines = String(text || '').replace(/\r\n?/g, '\n').replace(/\u2028|\u2029/g, '\n').split('\n');
  // trim leading / trailing blank lines
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();

  let stack = [];          // open list indents
  let listDepth = -1;      // depth of the last list item (for continuation lines)
  let blank = 0;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const ind = indentOf(raw);
    const line = raw.trim();

    if (RX_FENCE.test(line)) { // code block: keep exactly as written
      const fence = line.slice(0, 3);
      const body = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence); i++) body.push(lines[i]);
      const pre = document.createElement('pre');
      pre.className = 'pt-pre';
      pre.textContent = body.join('\n');
      root.append(pre);
      stack = []; listDepth = -1; blank = 0;
      continue;
    }
    if (!line) { blank++; if (blank === 1) root.append(div('pt-gap')); continue; }
    blank = 0;

    let m;
    if (RX_HR.test(line) && !(RX_BULLET.test(line) && /\w/.test(line))) { root.append(div('pt-hr')); stack = []; listDepth = -1; continue; }
    if ((m = line.match(RX_HEAD))) {
      const d = div(`pt-h pt-h${Math.min(m[1].length, 3)}`);
      root.append(inline(m[2], d));
      stack = []; listDepth = -1;
      continue;
    }
    if ((m = line.match(RX_QUOTE))) {
      root.append(inline(m[1], div('pt-q')));
      continue;
    }

    const b = line.match(RX_BULLET);
    const n = b ? null : line.match(RX_NUM);
    // Single-letter markers ("a.") only count inside a list, so "I. think" stays a sentence.
    const isLetter = n && /^[a-zA-Z]/.test(n[1]);
    if (b || (n && (!isLetter || stack.length))) {
      while (stack.length && stack[stack.length - 1] > ind) stack.pop();
      if (!stack.length || ind - stack[stack.length - 1] >= 2) stack.push(ind);
      const depth = Math.min(stack.length - 1, 6);
      listDepth = depth;
      let body = (b || n)[2];
      let mark = b ? MARKS[depth % 3] : n[1];
      let done = null;
      const t = b && body.match(RX_TASK);
      if (t) { done = t[1] !== ' '; mark = done ? '☑' : '☐'; body = t[2]; }
      const w = b ? 1.25 : Math.max(1.5, mark.length * 0.6 + 0.45);
      const row = div(['pt-li', b ? 'is-ul' : 'is-ol', done && 'is-done'].filter(Boolean).join(' '), `--d:${depth};--w:${w}em`);
      const mk = document.createElement('span'); mk.className = 'pt-mk'; mk.textContent = mark; mk.setAttribute('aria-hidden', 'true');
      const tx = document.createElement('span'); tx.className = 'pt-tx';
      row.append(mk, inline(body, tx));
      root.append(row);
      continue;
    }

    if (ind > 0 && listDepth >= 0) { // a line written under a list item lines up with that item's text
      root.append(inline(line, div('pt-p pt-cont', `--d:${listDepth + 1}`)));
      continue;
    }
    stack = []; listDepth = -1;
    root.append(inline(line, div('pt-p', ind ? `padding-left:${Math.min(ind, 24) * 0.5}ch` : null)));
  }
  return root;
}

/* --------------------------------------------------------------------------------------------- */
/* Paste: clipboard HTML → markdown-style text that keeps its shape */
const STRUCTURE = /<(li|h[1-6]|blockquote|pre|strong|b|em|i|table|ol|ul|del|s|code)[\s>]|class="?[^"]*\bpt-(li|h|q|p)\b/i;

function htmlToText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, meta, link, title, head, noscript, template, svg').forEach((n) => n.remove());
  const out = [];   // finished lines
  let cur = '';     // the line being built
  let head = '';    // what the next line starts with (a list marker, "# ", "> ")
  const pad = (n) => ' '.repeat(n);
  const flush = () => { out.push(cur.replace(/[ \t]+$/, '')); cur = ''; };
  const newline = () => { if (cur.trim()) flush(); else cur = ''; };
  const blankLine = () => { newline(); head = ''; if (out.length && out[out.length - 1] !== '') out.push(''); };
  const put = (s, ctx) => { if (!cur) { cur = head || ctx.cont || ''; head = ''; } cur += s; };
  const start = (s) => { newline(); head = s; };
  const weight = (el) => { const w = el.style?.fontWeight; return w === 'bold' || +w >= 600; };
  const italic = (el) => el.style?.fontStyle === 'italic';
  const cssVar = (el, k, d) => +(el.style.getPropertyValue(k) || d);

  function walk(node, ctx) {
    for (const ch of node.childNodes) {
      if (ch.nodeType === 3) {
        let t = ch.nodeValue;
        if (ctx.pre) { put(t, ctx); continue; }
        t = t.replace(/[\s ]+/g, ' ');
        if (!cur) t = t.replace(/^ /, '');
        if (t) put(t, ctx);
        continue;
      }
      if (ch.nodeType !== 1) continue;
      const tag = ch.tagName;
      const cls = typeof ch.className === 'string' ? ch.className : '';
      // Architect's own formatted text, copied and pasted back in.
      if (/\bpt-li\b/.test(cls)) {
        const d = cssVar(ch, '--d', 0);
        const mk = ch.querySelector('.pt-mk')?.textContent || '•';
        const mark = /^[•◦▪]$/.test(mk) ? '-' : mk === '☐' ? '- [ ]' : mk === '☑' ? '- [x]' : mk;
        start(`${ctx.cont || ''}${pad(d * 3)}${mark} `);
        walk(ch.querySelector('.pt-tx') || ch, ctx);
        newline(); head = '';
        continue;
      }
      if (/\bpt-mk\b/.test(cls)) continue;
      if (/\bpt-gap\b/.test(cls)) { blankLine(); continue; }
      if (/\bpt-hr\b/.test(cls)) { newline(); out.push('---'); continue; }
      if (/\bpt-h\d\b/.test(cls)) { start(`${'#'.repeat(+cls.match(/pt-h(\d)/)[1])} `); walk(ch, ctx); newline(); head = ''; continue; }
      if (/\bpt-q\b/.test(cls)) { start('> '); walk(ch, ctx); newline(); head = ''; continue; }
      if (/\bpt-cont\b/.test(cls)) { start(pad(cssVar(ch, '--d', 1) * 3)); walk(ch, ctx); newline(); head = ''; continue; }

      switch (tag) {
        case 'BR': if (cur) flush(); else out.push(''); break;
        case 'HR': newline(); out.push('---'); break;
        case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6':
          blankLine(); head = `${ctx.cont || ''}${'#'.repeat(+tag[1])} `; walk(ch, ctx); blankLine(); break;
        case 'P':
          if (ctx.li) { if (cur.trim()) flush(); walk(ch, ctx); newline(); }
          else { blankLine(); walk(ch, ctx); blankLine(); }
          break;
        case 'DIV': case 'SECTION': case 'ARTICLE': case 'HEADER': case 'FOOTER': case 'MAIN': case 'ASIDE':
        case 'FIGURE': case 'FIGCAPTION': case 'DT': case 'DD': case 'TR':
          if (cur.trim()) flush();
          walk(ch, ctx); newline(); break;
        case 'UL': case 'OL': {
          if (ctx.li) newline(); else blankLine();
          let n = +(ch.getAttribute('start') || 1);
          const ind = pad(ctx.depth * 3);
          for (const li of ch.children) {
            if (li.tagName !== 'LI') { walk({ childNodes: [li] }, ctx); continue; }
            const box = li.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]');
            const mark = tag === 'OL' ? `${n++}.` : box ? (box.checked ? '- [x]' : '- [ ]') : '-';
            const base = ctx.li ? ctx.base : (ctx.cont || '');
            start(`${base}${ind}${mark} `);
            walk(li, { ...ctx, li: true, depth: ctx.depth + 1, base, cont: `${base}${ind}${pad(Math.max(3, mark.length + 1))}` });
            newline(); head = '';
          }
          if (!ctx.li) blankLine();
          break;
        }
        case 'LI': start(`${pad(ctx.depth * 3)}- `); walk(ch, { ...ctx, li: true, depth: ctx.depth + 1, base: ctx.cont || '', cont: pad(ctx.depth * 3 + 3) }); newline(); head = ''; break;
        case 'BLOCKQUOTE': blankLine(); walk(ch, { ...ctx, cont: `${ctx.cont || ''}> ` }); blankLine(); break;
        case 'PRE': blankLine(); out.push('```', ...ch.textContent.replace(/\n$/, '').split('\n'), '```', ''); break;
        case 'TABLE':
          blankLine();
          for (const tr of ch.querySelectorAll('tr')) out.push([...tr.children].map((c) => c.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
          out.push('');
          break;
        case 'B': case 'STRONG': case 'EM': case 'I': case 'S': case 'DEL': case 'STRIKE': case 'CODE':
        case 'SPAN': case 'MARK': case 'U': case 'FONT': case 'A': case 'SUP': case 'SUB': case 'SMALL': case 'LABEL': {
          if (ctx.pre) { walk(ch, ctx); break; }
          const txt = ch.textContent;
          if (!txt.trim()) { walk(ch, ctx); break; }
          if (tag === 'A') {
            const href = ch.getAttribute('href') || '';
            const label = txt.replace(/\s+/g, ' ').trim();
            if (/^https?:\/\//i.test(href) && label !== href && !ch.querySelector('p, div, li')) {
              put(`${/^\s/.test(txt) && cur ? ' ' : ''}[${label}](${href})${/\s$/.test(txt) ? ' ' : ''}`, ctx);
              break;
            }
            walk(ch, ctx); break;
          }
          let w = '';
          if ((tag === 'B' || tag === 'STRONG') && ch.style.fontWeight !== 'normal' && !(+ch.style.fontWeight && +ch.style.fontWeight < 600)) w = '**';
          else if (tag === 'SPAN' && weight(ch)) w = '**';
          else if (tag === 'EM' || tag === 'I' || (tag === 'SPAN' && italic(ch))) w = '*';
          else if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE') w = '~~';
          else if (tag === 'CODE') w = '`';
          if ((w === '**' && ctx.bold) || (w === '*' && ctx.ital) || ch.querySelector('p, div, li, br, h1, h2, h3, h4, h5, h6')) w = '';
          if (!w) { walk(ch, ctx); break; }
          if (w === '`') { put(`\`${txt.replace(/\n/g, ' ')}\``, ctx); break; }
          // markers hug the words: "**bold** text", not "**bold **text"
          if (/^\s/.test(txt) && cur) put(' ', ctx);
          put(w, ctx);
          const at = cur.length;
          walk(ch, { ...ctx, bold: ctx.bold || w === '**', ital: ctx.ital || w === '*' });
          cur = cur.slice(0, at) + cur.slice(at).trim();
          cur += w;
          if (/\s$/.test(txt)) cur += ' ';
          break;
        }
        case 'INPUT': case 'IMG': case 'BUTTON': break;
        default: walk(ch, ctx);
      }
    }
  }
  walk(doc.body, { depth: 0, li: false, pre: false, cont: '', base: '' });
  newline();
  return out.join('\n');
}

/** Clean plain text: Windows line ends, nbsp, Word / PDF bullets ("·\t") → "- ", tabs after markers. */
export function tidyText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u2028|\u2029/g, '\n')
    .replace(/ /g, ' ')
    .replace(/^([ \t]*)[·▪‣●○■□][ \t]+/gm, '$1• ')
    .replace(/^([ \t]*)([*+\-•–]|\d{1,3}[.)]|[a-zA-Z][.)])\t+/gm, '$1$2 ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{4,}/g, '\n\n\n');
}

/** What a paste should insert, or null to let the browser paste as usual. */
export function pasteText(dt, { rich = false } = {}) {
  if (!dt) return null;
  if ([...(dt.files || [])].length) return null; // files belong to the media handlers
  const plain = dt.getData('text/plain') || '';
  const html = dt.getData('text/html') || '';
  let text = plain;
  if (html && STRUCTURE.test(html) && !/mso-list|MsoListParagraph/i.test(html)) {
    try {
      const md = htmlToText(html).replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
      if (md.trim()) text = md;
    } catch { /* fall back to the plain text */ }
  }
  text = tidyText(text).replace(/^\n+|\n+$/g, '');
  if (!text) return null;
  if (!rich && text === plain) return null; // nothing to improve: native paste
  return text;
}

function insertInto(target, text) {
  // execCommand keeps undo and fires input. Fallback for browsers that dropped it.
  let ok = false;
  try { ok = document.execCommand('insertText', false, text); } catch {}
  if (ok) return;
  if (target instanceof HTMLTextAreaElement) {
    const { selectionStart: a, selectionEnd: b } = target;
    target.setRangeText(text, a, b, 'end');
    target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: text }));
  } else {
    const sel = window.getSelection();
    if (!sel?.rangeCount) return;
    const r = sel.getRangeAt(0);
    r.deleteContents();
    const node = document.createTextNode(text);
    r.insertNode(node);
    r.setStartAfter(node); r.collapse(true);
    sel.removeAllRanges(); sel.addRange(r);
    target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: text }));
  }
}

function onPaste(e) {
  if (e.defaultPrevented) return;
  const t = e.target instanceof Element ? e.target : e.target?.parentElement;
  if (!t) return;
  let target = null, rich = false;
  if (t instanceof HTMLTextAreaElement) { if (t.readOnly || t.disabled || t.classList.contains('code-input')) return; target = t; }
  else if (t.isContentEditable) {
    target = t.closest('[contenteditable]:not([contenteditable="false"])') || t;
    rich = target.getAttribute('contenteditable') !== 'plaintext-only'; // rich editors would paste raw HTML
  } else return; // single-line inputs and everything else: browser default
  const text = pasteText(e.clipboardData, { rich });
  if (text == null) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  insertInto(target, text);
}

/* --------------------------------------------------------------------------------------------- */
/* Display: format matching elements as they appear; give editors the raw text back on focus. */
const state = new WeakMap(); // el → { raw, wrap }

function textKids(el) {
  const texts = [];
  for (const ch of el.childNodes) {
    if (ch.nodeType === 3) { texts.push(ch); continue; }
    if (ch.nodeType !== 1) continue;
    if (ch.classList?.contains('pt-md')) return null; // already formatted
    if (!ALLOWED_KIDS.has(ch.tagName)) return null;    // rich content of its own: leave it alone
  }
  // the text must be one run (decorations before or after it, not in between)
  if (texts.length > 1) {
    const kids = [...el.childNodes];
    const a = kids.indexOf(texts[0]), b = kids.indexOf(texts[texts.length - 1]);
    if (kids.slice(a, b + 1).some((k) => k.nodeType === 1)) return null;
  }
  return texts;
}

function busy(el) {
  const ae = document.activeElement;
  if (ae && (ae === el || el.contains(ae))) return true;
  if (el.isContentEditable && el.getAttribute('contenteditable') !== 'plaintext-only') return true; // being edited
  return false;
}

function format(el) {
  if (!el.isConnected || busy(el)) return;
  const st = state.get(el);
  if (st && st.wrap.parentNode === el) return;
  const texts = textKids(el);
  if (!texts || !texts.length) return;
  const raw = texts.map((t) => t.nodeValue).join('');
  if (!looksPretty(raw)) return;
  const wrap = prettyNode(raw);
  texts[0].replaceWith(wrap);
  texts.slice(1).forEach((t) => t.remove());
  el.classList.add('pt-on');
  state.set(el, { raw, wrap });
}

/** Put the raw text back (for editing). */
export function unformat(el) {
  const st = state.get(el);
  if (!st) return false;
  state.delete(el);
  el.classList.remove('pt-on');
  if (st.wrap.parentNode === el) { st.wrap.replaceWith(document.createTextNode(st.raw)); return true; }
  return false;
}

/** Format one element (or everything inside root) right now. */
export function prettify(root = document.body) {
  if (!(root instanceof Element)) return;
  if (root.matches(PRETTY_TARGETS)) format(root);
  root.querySelectorAll(PRETTY_TARGETS).forEach(format);
}

let queued = new Set(), raf = 0;
const queue = (el) => {
  queued.add(el);
  if (!raf) raf = requestAnimationFrame(() => { raf = 0; const q = queued; queued = new Set(); q.forEach((x) => (x === document.body ? prettify(x) : format(x))); });
};
const scan = (node) => {
  if (!(node instanceof Element)) return;
  if (node.matches(PRETTY_TARGETS)) queue(node);
  if (node.firstElementChild) node.querySelectorAll(PRETTY_TARGETS).forEach(queue);
};

function placeCaretEnd(el) {
  const sel = window.getSelection();
  if (!sel || (sel.rangeCount && el.contains(sel.anchorNode))) return;
  const r = document.createRange();
  r.selectNodeContents(el); r.collapse(false);
  sel.removeAllRanges(); sel.addRange(r);
}

let installed = false;
export function installPretty() {
  if (installed) return;
  installed = true;
  // Paste runs before every other handler (capture on window) and only acts on typing targets.
  window.addEventListener('paste', onPaste, true);

  // Focus is synchronous inside element.focus(), so editors read the raw text, never the formatted copy.
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const host = t.matches(PRETTY_TARGETS) ? t : t.closest(PRETTY_TARGETS);
    if (host && host.isContentEditable && unformat(host)) setTimeout(() => placeCaretEnd(host), 0); // only editors need the raw text
  }, true);
  document.addEventListener('focusout', (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const host = t.matches(PRETTY_TARGETS) ? t : t.closest(PRETTY_TARGETS);
    if (host) setTimeout(() => queue(host), 0); // after the editor's own blur handler has saved
  }, true);

  new MutationObserver((recs) => {
    for (const r of recs) {
      if (r.type === 'attributes') {
        const el = r.target;
        if (!el.matches?.(PRETTY_TARGETS)) continue;
        if (el.isContentEditable && el.getAttribute('contenteditable') !== 'plaintext-only') unformat(el);
        else queue(el);
        continue;
      }
      if (r.type === 'characterData') {
        const host = r.target.parentElement?.closest(PRETTY_TARGETS);
        if (host && !host.querySelector(':scope > .pt-md')) queue(host);
        continue;
      }
      const host = r.target instanceof Element ? (r.target.matches(PRETTY_TARGETS) ? r.target : null) : null;
      if (host) {
        const st = state.get(host);
        if (st && st.wrap.parentNode !== host) { state.delete(host); host.classList.remove('pt-on'); }
        if (!st || st.wrap.parentNode !== host) queue(host);
      }
      r.addedNodes.forEach(scan);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['contenteditable'] });
  queue(document.body);
}
