import { z } from 'zod';

const uuid = z.uuid();
const expected = z.iso.datetime({ offset: true });
export const articleListSchema = z.object({
  q: z.string().trim().max(200).optional(), categoryId: uuid.optional(), tag: z.string().trim().min(1).max(80).optional(),
  favorite: z.enum(['true', 'false']).optional(), archived: z.enum(['true', 'false']).default('false'),
  cursor: z.string().min(1).max(1000).optional(), limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict();
const articleFieldsSchema = z.object({
  title: z.string().trim().min(1).max(240), summary: z.string().max(1000).nullable().optional(), markdownBody: z.string().max(500_000).default(''),
  categoryId: uuid.nullable().optional(), tags: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
}).strict();
export const articleCreateSchema = articleFieldsSchema.refine((value) => new Set(value.tags.map((tag) => tag.normalize('NFC').toLowerCase())).size === value.tags.length, 'Tags must be unique.');
export const articleUpdateSchema = articleFieldsSchema.partial().extend({ expectedUpdatedAt: expected, changeNote: z.string().trim().max(500).nullable().optional(), isFavorite: z.boolean().optional() }).strict()
  .refine((value) => Object.keys(value).some((key) => key !== 'expectedUpdatedAt'), 'At least one article field is required.')
  .refine((value) => value.tags === undefined || new Set(value.tags.map((tag) => tag.normalize('NFC').toLowerCase())).size === value.tags.length, 'Tags must be unique.');
export const articleStateSchema = z.object({ expectedUpdatedAt: expected }).strict();
export const favoriteSchema = articleStateSchema.extend({ isFavorite: z.boolean() });
export const resolveLinkSchema = articleStateSchema.extend({ targetArticleId: uuid, confirm: z.literal(true) });
export const categoryCreateSchema = z.object({ name: z.string().trim().min(1).max(120), parentId: uuid.nullable().optional(), sortOrder: z.number().int().min(0).max(10000).default(0) }).strict();
export const categoryUpdateSchema = z.object({ expectedUpdatedAt: expected, name: z.string().trim().min(1).max(120).optional(), parentId: uuid.nullable().optional(), sortOrder: z.number().int().min(0).max(10000).optional() }).strict().refine((value) => Object.keys(value).some((key) => key !== 'expectedUpdatedAt'), 'At least one category field is required.');
export const tagCreateSchema = z.object({ name: z.string().trim().min(1).max(80) }).strict();
export const importItemSchema = z.object({ path: z.string().min(1).max(1024), content: z.string().max(500_000) }).strict();
export const importImageSchema = z.object({ path: z.string().min(1).max(1024), base64: z.string().min(1).max(7_000_000), mediaType: z.enum(['image/jpeg', 'image/png', 'image/webp']) }).strict();
export const importFilesSchema = z.object({ files: z.array(importItemSchema).min(1).max(500), images: z.array(importImageSchema).max(500).default([]) }).strict()
  .refine((value) => value.files.reduce((sum, file) => sum + Buffer.byteLength(file.content, 'utf8'), 0) + value.images.reduce((sum, image) => sum + Buffer.from(image.base64, 'base64').byteLength, 0) <= 20_000_000, 'Import is larger than 20 MB.');
export const importPreviewSchema = importFilesSchema;
export const importCommitSchema = importFilesSchema.extend({ expectedPlanHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export const exportSchema = z.object({ articleIds: z.array(uuid).max(500).optional(), categoryId: uuid.optional(), includeArchived: z.enum(['true', 'false']).default('false') }).strict();
