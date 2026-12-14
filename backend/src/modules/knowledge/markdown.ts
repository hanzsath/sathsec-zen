export interface WikiLink { targetTitle: string; displayText: string | null; sourcePosition: number; }
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function replaceMarkdownImageReference(markdown: string, source: string, destination: string, displayName: string) {
  const wiki = new RegExp(`!\\[\\[${escapeRegex(source)}(?:\\|([^\\]]*))?\\]\\]`, 'g');
  const link = new RegExp(`!\\[([^\\]]*)\\]\\(${escapeRegex(source)}(?:\\s+[^)]*)?\\)`, 'g');
  let inFence: { marker: string; length: number } | null = null;
  return markdown.split(/\r?\n/).map((line) => {
    const fence = line.match(/^\s{0,3}(```+|~~~+)/);
    if (fence) {
      const marker = fence[1]![0]!;
      if (!inFence) inFence = { marker, length: fence[1]!.length };
      else if (inFence.marker === marker && fence[1]!.length >= inFence.length) inFence = null;
      return line;
    }
    if (inFence) return line;
    return line.split(/(`+[^`]*`+)/g).map((part, index) => {
      if (index % 2 === 1) return part;
      return part.replace(wiki, (_whole, alias: string | undefined) => `![${alias || displayName}](${destination})`)
        .replace(link, (_whole, alt: string) => `![${alt || displayName}](${destination})`);
    }).join('');
  }).join('\n');
}

const FENCE = /^\s{0,3}(```+|~~~+)/;

/** Extract Obsidian wikilinks only from prose; fenced and inline code stay inert. */
export function extractWikiLinks(markdown: string): WikiLink[] {
  const links: WikiLink[] = [];
  let fence: { marker: string; length: number } | null = null;
  let sourcePosition = 0;
  for (const line of markdown.split(/\r?\n/)) {
    const fenceMatch = line.match(FENCE);
    if (fenceMatch) {
      const marker = fenceMatch[1]![0]!;
      if (!fence) fence = { marker, length: fenceMatch[1]!.length };
      else if (fence.marker === marker && fenceMatch[1]!.length >= fence.length) fence = null;
      sourcePosition += line.length + 1;
      continue;
    }
    if (!fence) {
      const withoutInline = line.replace(/(`+)(.*?)\1/g, (whole) => ' '.repeat(whole.length));
      const expression = /!?\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g;
      for (const match of withoutInline.matchAll(expression)) {
        if (withoutInline[match.index! - 1] === '!') continue;
        const raw = match[1]!.trim();
        const targetTitle = raw.split('#', 1)[0]!.trim();
        if (!targetTitle) continue;
        links.push({ targetTitle, displayText: match[2]?.trim() || null, sourcePosition: sourcePosition + match.index! });
      }
    }
    sourcePosition += line.length + 1;
  }
  return links;
}

export function extractRelativeMarkdownLinks(markdown: string): Array<{ source: string; displayText: string | null; sourcePosition: number }> {
  const links: Array<{ source: string; displayText: string | null; sourcePosition: number }> = [];
  let fence: { marker: string; length: number } | null = null;
  let sourcePosition = 0;
  for (const line of markdown.split(/\r?\n/)) {
    const fenceMatch = line.match(FENCE);
    if (fenceMatch) {
      const marker = fenceMatch[1]![0]!;
      if (!fence) fence = { marker, length: fenceMatch[1]!.length };
      else if (fence.marker === marker && fenceMatch[1]!.length >= fence.length) fence = null;
      sourcePosition += line.length + 1; continue;
    }
    if (!fence) {
      const safeLine = line.replace(/(`+)(.*?)\1/g, (whole) => ' '.repeat(whole.length));
      const pattern = /(?<!!)\[([^\]]+)\]\(([^\s)]+)(?:\s+[^)]*)?\)/g;
      for (const match of safeLine.matchAll(pattern)) {
        const source = match[2]!.trim();
        if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(source)) continue;
        if (!/\.md(?:[?#].*)?$/i.test(source)) continue;
        links.push({ source, displayText: match[1]!.trim() || null, sourcePosition: sourcePosition + match.index! });
      }
    }
    sourcePosition += line.length + 1;
  }
  return links;
}

export function normalizeImportPath(path: string): string | null {
  if (!path || path.startsWith('/') || path.startsWith('\\') || /^[a-zA-Z]:/.test(path) || path.includes('\\')) return null;
  const pieces = path.split('/');
  if (pieces.some((piece) => !piece || piece === '.' || piece === '..' || piece.startsWith('.'))) return null;
  if (!/\.md$/i.test(path)) return null;
  return pieces.join('/');
}

export function articleTitleFromPath(path: string): string {
  const name = path.split('/').at(-1) ?? path;
  return name.replace(/\.md$/i, '').replace(/[_-]+/g, ' ').trim() || 'Untitled';
}

/** Reads only simple string-valued Obsidian tag forms; all other YAML stays source text. */
export function extractFrontmatterTags(markdown: string): string[] {
  const frontmatter = markdown.match(/^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  if (!frontmatter) return [];
  const lines = frontmatter.split(/\r?\n/);
  const index = lines.findIndex((line) => /^tags\s*:/i.test(line));
  if (index < 0) return [];
  const value = lines[index]!.replace(/^tags\s*:\s*/i, '').trim();
  let candidates: string[];
  if (value.startsWith('[') && value.endsWith(']')) candidates = value.slice(1, -1).split(',');
  else if (!value) {
    candidates = [];
    for (const line of lines.slice(index + 1)) {
      const item = line.match(/^\s+-\s+(.+)$/);
      if (!item) { if (line.trim() && !/^\s/.test(line)) break; continue; }
      candidates.push(item[1]!);
    }
  } else candidates = value.split(',');
  return [...new Map(candidates.map((item) => item.trim().replace(/^['"]|['"]$/g, '').slice(0, 80)).filter(Boolean).map((tag) => [tag.normalize('NFC').toLowerCase(), tag])).values()];
}

export function normalizeVaultPath(path: string): string | null {
  if (!path || path.startsWith('/') || path.startsWith('\\') || /^[a-zA-Z]:/.test(path) || path.includes('\\')) return null;
  const pieces = path.split('/');
  if (pieces.some((piece) => !piece || piece === '.' || piece === '..')) return null;
  if (pieces.some((piece) => piece === '.obsidian' || piece === '.git' || piece.startsWith('.'))) return null;
  return pieces.join('/');
}

export function extractImageReferences(markdown: string): Array<{ source: string; kind: 'wiki' | 'markdown' }> {
  const references: Array<{ source: string; kind: 'wiki' | 'markdown' }> = [];
  const lines = markdown.split(/\r?\n/);
  let fence: { marker: string; length: number } | null = null;
  for (const line of lines) {
    const fenceMatch = line.match(FENCE);
    if (fenceMatch) {
      const marker = fenceMatch[1]![0]!;
      if (!fence) fence = { marker, length: fenceMatch[1]!.length };
      else if (fence.marker === marker && fenceMatch[1]!.length >= fence.length) fence = null;
      continue;
    }
    if (fence) continue;
    const safeLine = line.replace(/(`+)(.*?)\1/g, (whole) => ' '.repeat(whole.length));
    for (const match of safeLine.matchAll(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) references.push({ source: match[1]!.trim(), kind: 'wiki' });
    for (const match of safeLine.matchAll(/!\[[^\]]*\]\(([^\s)]+)(?:\s+[^)]*)?\)/g)) references.push({ source: match[1]!.trim(), kind: 'markdown' });
  }
  return references;
}

export function resolveVaultImagePath(articlePath: string, reference: string, kind: 'wiki' | 'markdown'): string | null {
  if (/^(?:https?:|data:|\/\/|\/)/i.test(reference)) return null;
  let decoded: string;
  try { decoded = decodeURIComponent(reference.split(/[?#]/, 1)[0]!); } catch { return null; }
  const raw = decoded.replace(/\\/g, '/');
  if (/^[a-zA-Z]:/.test(raw)) return null;
  const base = kind === 'wiki' ? [] : articlePath.split('/').slice(0, -1);
  const parts = [...base];
  for (const part of raw.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (!parts.length) return null; parts.pop(); }
    else parts.push(part);
  }
  const candidate = parts.join('/');
  return normalizeVaultPath(candidate) ? candidate : null;
}

export function resolveVaultArticlePath(articlePath: string, reference: string): string | null {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(reference)) return null;
  let decoded: string;
  try { decoded = decodeURIComponent(reference.split(/[?#]/, 1)[0]!); } catch { return null; }
  const parts = articlePath.split('/').slice(0, -1);
  for (const part of decoded.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (!parts.length) return null; parts.pop(); } else parts.push(part);
  }
  const target = parts.join('/');
  return normalizeImportPath(target) ? target : null;
}
