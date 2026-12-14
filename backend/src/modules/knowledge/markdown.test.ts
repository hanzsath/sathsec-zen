import { describe, expect, it } from 'vitest';
import { articleTitleFromPath, extractFrontmatterTags, extractRelativeMarkdownLinks, extractWikiLinks, normalizeImportPath, replaceMarkdownImageReference, resolveVaultArticlePath } from './markdown.js';

describe('Knowledge Markdown helpers', () => {
  it('extracts aliased and heading wikilinks outside fenced and inline code', () => {
    expect(extractWikiLinks('[[Sinhala Notes|සිංහල]] and `[[not a link]]`\n```md\n[[also not a link]]\n```\n[[Topic#Part]]')).toEqual([
      { targetTitle: 'Sinhala Notes', displayText: 'සිංහල', sourcePosition: 0 },
      { targetTitle: 'Topic', displayText: null, sourcePosition: 75 },
    ]);
  });
  it('rejects unsafe and hidden import paths while retaining Unicode paths', () => {
    expect(normalizeImportPath('Notes/සිංහල.md')).toBe('Notes/සිංහල.md');
    expect(normalizeImportPath('../secret.md')).toBeNull();
    expect(normalizeImportPath('.obsidian/config.md')).toBeNull();
    expect(normalizeImportPath('C:/vault/a.md')).toBeNull();
    expect(articleTitleFromPath('Notes/Push-ups.md')).toBe('Push ups');
  });
  it('resolves safe relative article links without interpreting code examples', () => {
    const markdown = '[Routine](../Training/Routine.md) and `[code](./hidden.md)`\n```md\n[example](../not-real.md)\n```';
    const links = extractRelativeMarkdownLinks(markdown);
    expect(links).toHaveLength(1);
    expect(links[0]?.source).toBe('../Training/Routine.md');
    expect(resolveVaultArticlePath('Notes/Day.md', links[0]!.source)).toBe('Training/Routine.md');
    expect(resolveVaultArticlePath('Day.md', '../escape.md')).toBeNull();
  });
  it('reads common Obsidian inline and block-list tags while preserving unsupported YAML as source', () => {
    expect(extractFrontmatterTags('---\ntags:\n  - study\n  - සිංහල\nother: value\n---\nbody')).toEqual(['study', 'සිංහල']);
    expect(extractFrontmatterTags('---\ntags: ["a", b]\n---\nbody')).toEqual(['a', 'b']);
    expect(extractFrontmatterTags('body only')).toEqual([]);
  });
  it('rewrites imported/exported image links without changing code examples', () => {
    const markdown = '![photo](../assets/photo.png)\n\n`![photo](../assets/photo.png)`\n\n```md\n![photo](../assets/photo.png)\n```';
    const result = replaceMarkdownImageReference(markdown, '../assets/photo.png', 'attachments/photo.png', 'photo.png');
    expect(result).toBe('![photo](attachments/photo.png)\n\n`![photo](../assets/photo.png)`\n\n```md\n![photo](../assets/photo.png)\n```');
  });
});
