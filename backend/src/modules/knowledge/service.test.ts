import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildImportPlan, exportArticles } from './service.js';

const { articleFindMany } = vi.hoisted(() => ({ articleFindMany: vi.fn() }));
vi.mock('../../db/prisma.js', () => ({ prisma: { knowledgeArticle: { findMany: articleFindMany }, knowledgeCategory: { findMany: vi.fn() } } }));

describe('Knowledge import planning', () => {
  it('preserves Unicode paths, creates folder categories, parses simple tags, and hashes input', () => {
    const files = [{ path: 'Learning/සිංහල.md', content: '---\ntags: [reading, Sinhala]\n---\n\n[[Topic|alias]]' }];
    const plan = buildImportPlan(files);
    expect(plan.files[0]).toMatchObject({ path: 'Learning/සිංහල.md', title: 'සිංහල' });
    expect(plan.categories).toEqual(['Learning']);
    expect(plan.tags).toEqual(['Sinhala', 'reading']);
    expect(plan.planHash).toMatch(/^[a-f0-9]{64}$/);
  });
  it('rejects duplicate paths, traversal, oversized link sets, and invalid image bytes', () => {
    expect(() => buildImportPlan([{ path: 'same.md', content: 'a' }, { path: 'same.md', content: 'b' }])).toThrow(/duplicate/i);
    expect(() => buildImportPlan([{ path: '../escape.md', content: 'a' }])).toThrow(/unsupported or unsafe/i);
    const manyLinks = Array.from({ length: 10_001 }, () => '[[Note]]').join('\n');
    expect(() => buildImportPlan([{ path: 'links.md', content: manyLinks }])).toThrow(/too many internal links/i);
    expect(() => buildImportPlan([{ path: 'note.md', content: '' }], [{ path: 'image.png', base64: Buffer.from('not image').toString('base64'), mediaType: 'image/png' }])).toThrow(/invalid/i);
  });
});

describe('Knowledge export query bounds', () => {
  beforeEach(() => articleFindMany.mockReset());

  it('fetches export article relations in small cursor batches without loading link history', async () => {
    const batch = (start: number) => Array.from({ length: 20 }, (_, offset) => ({ id: String(start + offset), title: 'note', markdownBody: 'x', attachments: [] }));
    articleFindMany.mockResolvedValueOnce(batch(0)).mockResolvedValueOnce(batch(20)).mockResolvedValueOnce([]);
    const result = await exportArticles('owner-id', { includeArchived: 'false' });
    expect(result).toHaveLength(40);
    expect(articleFindMany).toHaveBeenCalledTimes(3);
    expect(articleFindMany.mock.calls[0]?.[0]).toMatchObject({ take: 20, where: { accountId: 'owner-id' } });
    expect(articleFindMany.mock.calls[1]?.[0]).toMatchObject({ take: 20, cursor: { id: '19' }, skip: 1 });
    expect(articleFindMany.mock.calls[0]?.[0].include).not.toHaveProperty('incomingLinks');
    expect(articleFindMany.mock.calls[0]?.[0].include).not.toHaveProperty('outgoingLinks');
  });

  it('stops paginating when the expanded export size exceeds its cap', async () => {
    const batch = (start: number) => Array.from({ length: 20 }, (_, offset) => ({ id: String(start + offset), title: 'note', markdownBody: 'x'.repeat(500_000), attachments: [] }));
    articleFindMany.mockResolvedValueOnce(batch(0)).mockResolvedValueOnce(batch(20)).mockResolvedValueOnce(batch(40));
    await expect(exportArticles('owner-id', { includeArchived: 'false' })).rejects.toMatchObject({ code: 'KNOWLEDGE_EXPORT_SIZE' });
    expect(articleFindMany).toHaveBeenCalledTimes(3);
  });
});
