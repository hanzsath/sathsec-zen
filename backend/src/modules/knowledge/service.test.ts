import { describe, expect, it } from 'vitest';
import { buildImportPlan } from './service.js';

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
