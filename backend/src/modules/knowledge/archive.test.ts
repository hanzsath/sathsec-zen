import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { readVaultZip, createPortableZip, portablePath, MAX_ARCHIVE_FILES, MAX_EXPANDED_BYTES } from './archive.js';

describe('Knowledge archive handling', () => {
  it('reads Unicode Markdown and ignores hidden Obsidian metadata', () => {
    const zip = zipSync({ 'Notes/සිංහල.md': strToU8('# සිංහල\n'), '.obsidian/app.json': strToU8('{}'), '.git/config': strToU8('secret') });
    const vault = readVaultZip(zip);
    expect(vault.articles).toEqual([{ path: 'Notes/සිංහල.md', content: '# සිංහල\n' }]);
    expect(vault.unsupported).toBe(0);
  });

  it('rejects traversal paths instead of extracting or silently importing them', () => {
    const zip = zipSync({ 'Notes/good.md': strToU8('ok'), '../outside.md': strToU8('no') });
    expect(() => readVaultZip(zip)).toThrow(/unsafe path/i);
  });

  it('creates portable archives with safe deterministic names', () => {
    expect(portablePath('../my note')).toBe('-my note');
    const exported = createPortableZip({ 'Notes/සිංහල.md': '# සිංහල', 'attachments/photo.png': new Uint8Array([1, 2]) });
    const result = readVaultZip(exported);
    expect(result.articles[0]?.content).toContain('සිංහල');
    expect(result.images.map((image) => image.path)).toEqual(['attachments/photo.png']);
  });

  it('rejects export input above the file-count and expanded-size limits before compression', () => {
    const tooManyFiles = Object.fromEntries(Array.from({ length: MAX_ARCHIVE_FILES + 1 }, (_, index) => [`${index}.md`, 'x']));
    expect(() => createPortableZip(tooManyFiles)).toThrow(/500-file limit/i);
    expect(() => createPortableZip({ 'large.bin': new Uint8Array(MAX_EXPANDED_BYTES + 1) })).toThrow(/20 MB expanded-size limit/i);
  });
});
