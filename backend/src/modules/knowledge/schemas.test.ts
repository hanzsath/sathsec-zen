import { describe, expect, it } from 'vitest';
import { articleCreateSchema, articleListSchema, importFilesSchema } from './schemas.js';

describe('Knowledge request schemas', () => {
  it('accepts Unicode Markdown, optional category, and bounded tags', () => {
    expect(articleCreateSchema.safeParse({ title: 'සිංහල සටහන්', markdownBody: '## ඉගෙනීම', tags: ['සිංහල'] }).success).toBe(true);
  });
  it('rejects duplicate normalized tags and unknown fields', () => {
    expect(articleCreateSchema.safeParse({ title: 'Note', tags: ['Study', 'study'] }).success).toBe(false);
    expect(articleCreateSchema.safeParse({ title: 'Note', unexpected: true }).success).toBe(false);
  });
  it('bounds pagination and total import payload size', () => {
    expect(articleListSchema.safeParse({ archived: 'false', limit: 51 }).success).toBe(false);
    expect(importFilesSchema.safeParse({ files: [{ path: '../escape.md', content: 'text' }] }).success).toBe(true); // path is checked by the import planner
    expect(importFilesSchema.safeParse({ files: [{ path: 'ok.md', content: 'x'.repeat(500_001) }] }).success).toBe(false);
  });
});
