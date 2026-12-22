// Markdown <-> HTML conversion for the WYSIWYG editor.
// Note.content is always stored as Markdown so .md/.txt files and localStorage stay portable.

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInline(text: string): string {
  let html = escapeHtml(text);
  // Inline code first so markers inside code aren't processed.
  const codeSpans: string[] = [];
  html = html.replace(/`([^`]+)`/g, (_m, code: string) => {
    codeSpans.push(`<code>${code}</code>`);
    return `\u0000CODE${codeSpans.length - 1}\u0000`;
  });
  html = html
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_]+)__/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/(^|[^_])_([^_\n]+)_/g, "$1<em>$2</em>")
    .replace(/~~([^~]+)~~/g, "<s>$1</s>");
  return html.replace(/\u0000CODE(\d+)\u0000/g, (_m, i: string) => codeSpans[Number(i)]);
}

export function markdownToHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fence = line.match(/^```(.*)$/);
    if (fence) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) code.push(lines[i++]);
      if (i < lines.length) i++;
      out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Heading
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      i++;
      continue;
    }

    // Lists (unordered / ordered)
    const ulMatch = line.match(/^\s*[-*+]\s+(.*)$/);
    const olMatch = line.match(/^\s*\d+\.\s+(.*)$/);
    if (ulMatch || olMatch) {
      const tag = ulMatch ? "ul" : "ol";
      const itemRe = ulMatch ? /^\s*[-*+]\s+(.*)$/ : /^\s*\d+\.\s+(.*)$/;
      const items: string[] = [];
      while (i < lines.length) {
        const m = lines[i].match(itemRe);
        if (!m) break;
        items.push(`<li>${renderInline(m[1])}</li>`);
        i++;
      }
      out.push(`<${tag}>${items.join("")}</${tag}>`);
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(renderInline(lines[i].replace(/^>\s?/, "")));
        i++;
      }
      out.push(`<blockquote>${quoteLines.join("<br>")}</blockquote>`);
      continue;
    }

    // Image: ![alt](path) — allow leading whitespace
    const image = line.match(/^\s*!\[(.+?)\]\((.+?)\)\s*$/);
    if (image) {
      out.push(`<img src="${image[2]}" alt="${image[1]}" />`);
      i++;
      continue;
    }

    // Paragraph: collect consecutive plain lines into one block
    const para: string[] = [];
    while (i < lines.length) {
      const l = lines[i];
      if (
        !l.trim() ||
        /^```/.test(l) ||
        /^#{1,6}\s+/.test(l) ||
        /^\s*[-*+]\s+/.test(l) ||
        /^\s*\d+\.\s+/.test(l) ||
        /^>\s?/.test(l)
      ) break;
      para.push(renderInline(l));
      i++;
    }
    out.push(`<div>${para.join("<br>")}</div>`);
  }

  return out.length ? out.join("") : "<div><br></div>";
}

function nodeToMarkdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent || "";
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  const children = Array.from(el.childNodes).map(nodeToMarkdown).join("");

  switch (tag) {
    case "br":
      return "\n";
    case "strong":
    case "b":
      return children.trim() ? `**${children}**` : children;
    case "em":
    case "i":
      return children.trim() ? `*${children}*` : children;
    case "s":
    case "strike":
    case "del":
      return children.trim() ? `~~${children}~~` : children;
    case "code": {
      if (el.parentElement?.tagName.toLowerCase() === "pre") return children;
      return children.trim() ? `\`${children.replace(/`/g, "")}\`` : children;
    }
    case "pre":
      return `\n\`\`\`\n${children.replace(/\n$/, "")}\n\`\`\`\n`;
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6": {
      const level = Number(tag[1]);
      return `${"#".repeat(level)} ${children.replace(/\n+$/, "")}\n`;
    }
    case "blockquote":
      return `${children
        .split("\n")
        .filter((l, idx, arr) => l.length > 0 || idx < arr.length - 1)
        .map((l) => `> ${l}`)
        .join("\n")}\n`;
    case "ul":
      return `${Array.from(el.children)
        .filter((c) => c.tagName.toLowerCase() === "li")
        .map((li) => `- ${nodeToMarkdown(li).replace(/\n+$/, "")}`)
        .join("\n")}\n`;
    case "ol":
      return `${Array.from(el.children)
        .filter((c) => c.tagName.toLowerCase() === "li")
        .map((li, idx) => `${idx + 1}. ${nodeToMarkdown(li).replace(/\n+$/, "")}`)
        .join("\n")}\n`;
    case "li": {
      // Standalone li (should normally be handled by ul/ol)
      return children;
    }
    case "div":
    case "p":
    case "section":
      return `${children}\n`;
    default:
      return children;
  }
}

export function htmlToMarkdown(root: HTMLElement): string {
  const raw = Array.from(root.childNodes).map(nodeToMarkdown).join("");
  return raw
    .replace(/\u00a0/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

// Returns a DOM Range spanning the nth case-insensitive match of `query` in `root`.
export function findTextRange(root: HTMLElement, query: string, occurrence: number): Range | null {
  const q = query.toLowerCase();
  if (!q) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let n: Node | null;
  while ((n = walker.nextNode())) nodes.push(n as Text);

  const haystack = nodes.map((t) => t.nodeValue || "").join("").toLowerCase();
  let pos = -1;
  let found = -1;
  for (let i = 0; i <= occurrence; i++) {
    pos = haystack.indexOf(q, pos + 1);
    if (pos === -1) return null;
    found = pos;
  }

  let remaining = found;
  for (const textNode of nodes) {
    const len = textNode.nodeValue?.length || 0;
    if (remaining < len) {
      const range = document.createRange();
      range.setStart(textNode, remaining);
      range.setEnd(textNode, Math.min(remaining + q.length, len));
      return range;
    }
    remaining -= len;
  }
  return null;
}

export function countTextMatches(root: HTMLElement, query: string): number {
  const q = query.toLowerCase();
  if (!q) return 0;
  const text = (root.textContent || "").toLowerCase();
  let count = 0;
  let pos = text.indexOf(q);
  while (pos !== -1) {
    count++;
    pos = text.indexOf(q, pos + q.length);
  }
  return count;
}
